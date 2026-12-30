import type { UploadedExtension } from "./ExtensionManager";
import type { SandboxStorage } from "./ExtensionSandboxStorage";
import type { ExtensionRegistry } from "./extensionRegistry";
import {
  isRegistrySource,
  parseRegistrySource,
  type RegistryPin,
  type createExtensionSources,
} from "./extensionSources";

interface InstallerOptions {
  registry?: ExtensionRegistry;
  sources: () => ReturnType<typeof createExtensionSources>;
  hidden: (id: string) => boolean;
  awaitProfileLoaded: () => void | Promise<void>;
  isPending: (id: string) => boolean;
  isInstalled: (id: string) => boolean;
  trackInstallation: (
    id: string,
    pending: Promise<boolean>
  ) => Promise<boolean>;
  isSatisfiedDependency: (id: string) => boolean;
  applyRelease: (
    uploaded: UploadedExtension,
    pin: RegistryPin
  ) => Promise<boolean>;
  onInstalled: (id: string) => void | Promise<void>;
}

interface ProvisionalSession {
  start: () => Promise<void> | undefined;
  isCurrent: () => boolean;
  rollback: () => void;
}

export function createRegistryInstaller({
  registry,
  sources,
  hidden,
  awaitProfileLoaded,
  isPending,
  isInstalled,
  trackInstallation,
  isSatisfiedDependency,
  applyRelease,
  onInstalled,
}: InstallerOptions) {
  const runningReleases = new Map<string, string>();
  // Recheck the offer after asynchronous consent and provisional startup.
  // A restore may still run the previously installed digest after unlisting.
  const installing = new Map<
    string,
    { allowed: () => boolean; persist: boolean }
  >();
  const canActivate = (id: string) => installing.get(id)?.allowed() ?? false;

  // A canceled session no longer owns its slot. Only the current session
  // may commit startup writes or bring back the previous frame.
  async function activate(
    extensionId: string,
    registryPin: RegistryPin,
    staged: ReturnType<SandboxStorage["stage"]>,
    { start, isCurrent, rollback }: ProvisionalSession
  ) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const ready = start();
      if (!ready) {
        throw new Error("The registry extension could not start.");
      }
      await Promise.race([
        ready,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error("Extension startup timed out.")),
            30_000
          );
        }),
      ]);
      const candidate = installing.get(extensionId);
      if (!candidate?.allowed() || !isCurrent()) {
        throw new Error("Registry installation canceled.");
      }
      sources().commitRegistryRelease(extensionId, registryPin, staged.commit);
      runningReleases.set(extensionId, registryPin.releaseId);
      // Write the installed ID in the same turn as the pin, before grant saving yields.
      // A fallback already belongs to the saved installation.
      if (candidate.persist) await onInstalled(extensionId);
    } catch (err) {
      staged.discard();
      if (isCurrent()) rollback();
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  // A new install must match a live listing. On restart only, a previously
  // installed immutable release can still run after an unlist or failed update.
  const runRegistryInstall = async (
    id: string,
    expectedReleaseId?: string,
    restore?: RegistryPin
  ) => {
    if (!registry?.baseUrl || isPending(id)) return false;
    const baseUrl = registry.baseUrl;
    const stillWanted = () => installing.has(id);
    const apply = async (
      extension: UploadedExtension,
      pin: RegistryPin,
      mode: "current" | "fallback"
    ) => {
      if (!stillWanted()) return false;
      installing.set(id, {
        persist: mode === "current",
        allowed: () => {
          if (restore?.releaseId === pin.releaseId) return true;
          if (!restore && hidden(id)) return false;
          const offer = registry.listings.peek().find((item) => item.id === id);
          return (
            offer?.kind === "hosted" &&
            offer.releaseId === pin.releaseId &&
            offer.publisherId === pin.publisherId &&
            offer.version === extension.meta.version
          );
        },
      });
      return (await applyRelease(extension, pin)) && stillWanted();
    };

    const install = async () => {
      await awaitProfileLoaded();
      const source = sources().read()[id];
      const pin = parseRegistrySource(source);
      if (isRegistrySource(source) && pin?.baseUrl !== baseUrl) return false;
      if (
        restore &&
        (restore.baseUrl !== baseUrl || restore.releaseId !== pin?.releaseId)
      )
        return false;
      if (!restore && hidden(id)) return false;
      const current = await registry.getCurrentRelease(id, expectedReleaseId);
      if (!stillWanted()) return false;
      if (current && (!pin || current.publisherId === pin.publisherId)) {
        if (
          runningReleases.get(id) === current.releaseId &&
          pin?.releaseId === current.releaseId &&
          isInstalled(id)
        ) {
          return true;
        }
        const nextPin = {
          baseUrl,
          releaseId: current.releaseId,
          publisherId: current.publisherId,
        };
        if (await apply(current.extension, nextPin, "current")) return true;
      }
      if (
        !stillWanted() ||
        !restore ||
        isSatisfiedDependency(id) ||
        current?.releaseId === restore.releaseId
      )
        return false;
      const prior = await registry.getRelease(id, restore.releaseId);
      if (!prior || prior.publisherId !== restore.publisherId) return false;
      return apply(prior.extension, restore, "fallback");
    };
    installing.set(id, { allowed: () => false, persist: false });
    return trackInstallation(
      id,
      install().finally(() => installing.delete(id))
    );
  };

  return {
    activate,
    install: (id: string, expectedReleaseId?: string) =>
      runRegistryInstall(id, expectedReleaseId),
    restore: (id: string, pin: RegistryPin) =>
      runRegistryInstall(id, undefined, pin),
    runningReleaseId: (id: string) => runningReleases.get(id),
    isRunning: (id: string) => runningReleases.has(id),
    canActivate,
    isInstalling: (id: string) => installing.has(id),
    protectsSource: (id: string) => installing.has(id) || sources().hasPin(id),
    cancelOutside(target: ReadonlySet<string>, onCancel: (id: string) => void) {
      for (const id of installing.keys()) {
        if (target.has(id)) continue;
        installing.delete(id);
        onCancel(id);
      }
    },
    unload(id: string) {
      installing.delete(id);
      return runningReleases.delete(id);
    },
  };
}
