import { signal } from "@preact/signals";
import {
  defineExtension,
  type SandboxContext,
} from "@packages/seed-bible/seed-bible/extensions";
import type { ExtensionRegistry } from "@packages/seed-bible/seed-bible/managers/extensionRegistry";
import {
  parseRegistryRelease,
  registryBundlePath,
  type RegistryListing,
  registryReleaseId,
} from "@packages/seed-bible/seed-bible/managers/extensionRegistrySchema";
import { sha384, sourced, useSandboxHarness } from "./sandboxHarness";

vi.mock(
  "@packages/seed-bible/seed-bible/i18n/I18nManager",
  async (original) => ({
    ...(await original<object>()),
    addTranslations: vi.fn(),
    i18n: { language: "en", on: () => {} },
  })
);

describe("sandboxed registry updates", () => {
  const h = useSandboxHarness();
  const id = sourced("reader");

  async function setup() {
    const getCurrentRelease = vi.fn<ExtensionRegistry["getCurrentRelease"]>();
    const listings = signal<RegistryListing[]>([]);
    const registry: ExtensionRegistry = {
      hasCatalog: signal(true),
      baseUrl: "https://store.example.org/",
      listings,
      status: signal("ready"),
      refresh: vi.fn(),
      getRelease: vi.fn(),
      getCurrentRelease,
    };
    const manager = h.createManager({ registry });
    const install = async (
      version: string,
      main: (sb: SandboxContext) => void | Promise<void>,
      permissions: string[],
      corrupt = false
    ) => {
      const extension = await h.publish(defineExtension({ main }), {
        id: "reader",
        version,
        permissions,
        network: version === "1" ? [] : ["api.example.com"],
      });
      extension.meta.id = id;
      if (corrupt) extension.meta.integrity = await sha384("unexpected");
      const snapshot = parseRegistryRelease({
        schemaVersion: 1,
        id,
        publisherId: "publisher",
        releaseId: "0".repeat(64),
        extension,
      })!;
      snapshot.releaseId = registryReleaseId(snapshot);
      h.archiveBundle(
        extension.url,
        registry.baseUrl + registryBundlePath(snapshot.extension.meta.integrity)
      );
      listings.value = [
        {
          schemaVersion: 1,
          kind: "hosted",
          id,
          version,
          releaseId: snapshot.releaseId,
          publisherId: snapshot.publisherId,
          editorial: { category: "other" },
          translations: snapshot.extension.meta.translations,
        },
      ];
      getCurrentRelease.mockResolvedValueOnce(snapshot);
      return manager.installRegistryExtension(id, snapshot.releaseId);
    };

    const main = vi.fn();
    expect(await install("1", main, ["reading:position"])).toBe(true);
    expect(main).toHaveBeenCalledOnce();
    const grants = localStorage.getItem("sb-extension-grants");
    expect(grants).toBeTruthy();
    const expectOriginal = () => {
      expect(localStorage.getItem("sb-extension-grants")).toBe(grants);
      expect(manager.sandboxPermissions.value[id]).toMatchObject({
        version: "1",
        granted: ["reading:position"],
        network: [],
      });
      expect(h.frames).toHaveLength(1);
      expect(h.frames[0]!.init.granted).toEqual(["reading:position"]);
    };
    return { install, manager, main, expectOriginal };
  }

  const increased = ["reading:position", "reading:selection"];

  it("uses the proposed digest for consent but retains the installed digest until activation", async () => {
    const { install, manager } = await setup();
    const installed = () =>
      manager.getExtensions().find((entry) => entry.id === id)
        ?.registryReleaseId;
    const original = installed();
    expect(original).toMatch(/^[0-9a-f]{64}$/);
    expect(h.consent).toHaveBeenCalledWith(
      expect.objectContaining({ registryReleaseId: original })
    );
    h.consent.mockResolvedValueOnce(false);
    expect(await install("2", vi.fn(), increased)).toBe(false);
    expect(h.consent).toHaveBeenLastCalledWith(
      expect.objectContaining({
        registryReleaseId: expect.not.stringMatching(original!),
      })
    );
    expect(installed()).toBe(original);
    expect(await install("3", vi.fn(), increased)).toBe(true);
    expect(installed()).not.toBe(original);
    expect(h.consent).toHaveBeenLastCalledWith(
      expect.objectContaining({ registryReleaseId: installed() })
    );
  });

  it("discards storage migrations when replacement startup fails", async () => {
    const { install } = await setup();
    let initialized = false;
    expect(
      await install(
        "2",
        async (sb) => {
          if (!initialized) await sb.storage.set("state", "old");
          initialized = true;
        },
        increased
      )
    ).toBe(true);
    expect(
      await install(
        "3",
        async (sb) => {
          await sb.storage.set("state", "changed");
          throw new Error("rollback");
        },
        increased
      )
    ).toBe(false);
    let value: unknown;
    expect(
      await install(
        "4",
        async (sb) => {
          value = await sb.storage.get("state");
        },
        increased
      )
    ).toBe(true);
    expect(value).toBe("old");
  });

  it("leaves the running frame untouched when additional access is declined", async () => {
    const { install, expectOriginal } = await setup();
    const frame = h.frames[0];
    const update = vi.fn();
    h.consent.mockResolvedValue(false);
    expect(await install("2", update, increased)).toBe(false);
    expect(h.consent).toHaveBeenLastCalledWith(
      expect.objectContaining({
        reason: "update",
        newPermissions: ["reading:selection"],
        newNetwork: ["api.example.com"],
      })
    );
    expect(update).not.toHaveBeenCalled();
    expect(h.frames[0]).toBe(frame);
    expectOriginal();
  });

  it("does not resurrect an uninstalled extension when the user answers a pending prompt", async () => {
    const { install, manager } = await setup();
    const update = vi.fn();
    h.consent.mockImplementationOnce(async () => {
      manager.unloadExtension(id);
      return true;
    });
    expect(await install("2", update, increased)).toBe(false);
    expect(update).not.toHaveBeenCalled();
    expect(manager.sandboxPermissions.value[id]).toBeUndefined();
    expect(h.frames).toHaveLength(0);
  });

  it("requires consent to restore access dropped by a release with the same version", async () => {
    const { install } = await setup();
    expect(await install("1", vi.fn(), [])).toBe(true);
    expect(h.consent).toHaveBeenCalledOnce();
    h.consent.mockResolvedValue(false);
    expect(await install("1", vi.fn(), ["reading:position"])).toBe(false);
    expect(h.consent).toHaveBeenLastCalledWith(
      expect.objectContaining({
        reason: "update",
        newPermissions: ["reading:position"],
      })
    );
    expect(h.frames[0]!.init.granted).toEqual([]);
  });

  it("rejects changed bytes before asking for consent or replacing the frame", async () => {
    const { install, expectOriginal } = await setup();
    const frame = h.frames[0];
    const update = vi.fn();
    expect(await install("2", update, increased, true)).toBe(false);
    expect(h.consent).toHaveBeenCalledOnce();
    expect(update).not.toHaveBeenCalled();
    expect(h.frames[0]).toBe(frame);
    expectOriginal();
  });

  it.each(["timeout", "heartbeat"])(
    "rolls back a stalled provisional session on %s",
    async (reason) => {
      const { install, expectOriginal } = await setup();
      const started = Promise.withResolvers<void>();
      const gate = Promise.withResolvers<void>();
      vi.useFakeTimers({
        toFake:
          reason === "timeout"
            ? ["setTimeout", "clearTimeout"]
            : ["setInterval", "clearInterval"],
      });
      try {
        const pending = install(
          "2",
          () => {
            started.resolve();
            return gate.promise;
          },
          increased
        );
        await started.promise;
        vi.advanceTimersByTime(reason === "timeout" ? 30000 : 90000);
        expect(await pending).toBe(false);
        expectOriginal();
      } finally {
        gate.resolve();
        vi.useRealTimers();
      }
    }
  );

  it("restarts the prior code with its original grant if the new session fails to initialize", async () => {
    const { install, main, expectOriginal } = await setup();
    const broken = () => {
      throw new Error("Failed to initialize");
    };
    expect(await install("2", broken, increased)).toBe(false);
    expect(main).toHaveBeenCalledTimes(2);
    expectOriginal();
  });

  it("replaces the active frame once and persists new access on successful startup", async () => {
    const { install, manager } = await setup();
    const update = vi.fn();
    expect(await install("2", update, increased)).toBe(true);
    expect(update).toHaveBeenCalledOnce();
    expect(h.frames).toHaveLength(1);
    expect(h.frames[0]!.init.granted).toEqual(increased);
    const expected = { version: "2", network: ["api.example.com"] };
    expect(manager.sandboxPermissions.value[id]).toMatchObject({
      ...expected,
      granted: increased,
    });
    expect(
      JSON.parse(localStorage.getItem("sb-extension-grants")!)[id]
    ).toMatchObject({
      ...expected,
      permissions: increased,
    });
  });
});
