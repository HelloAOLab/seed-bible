import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import { createDiscoverManager } from "@packages/seed-bible/seed-bible/managers/DiscoverManager";
import { createModalManager } from "@packages/seed-bible/seed-bible/managers/ModalManager";
import {
  setupExtensionContext,
  unregisterExtension,
} from "@packages/seed-bible/seed-bible/managers/ExtensionManager";
import { createFakeState } from "./referencesTestState";

const { default: initReferencesExtension } =
  await import("@packages/references-extension/references/manager/init");

function install() {
  const modals = createModalManager();
  const discover = createDiscoverManager({ modals });
  setupExtensionContext({ discover, modals } as unknown as SeedBibleState);
  initReferencesExtension();
  return discover;
}

describe("initReferencesExtension", () => {
  beforeEach(() => {
    // Already offered, so installing doesn't open the download offer.
    window.localStorage.setItem("sb-references-download-prompt", "1");
  });

  afterEach(() => {
    unregisterExtension("ext_references");
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  it("registers its discover provider", () => {
    const discover = install();

    expect(discover.providers.value.map((provider) => provider.id)).toEqual([
      "references-discover-provider",
    ]);
  });

  it("shows references under Discover's All, after every shared section", () => {
    const discover = createDiscoverManager({ modals: createModalManager() });
    discover.retainSharedContentTypes();
    setupExtensionContext({
      ...createFakeState().state,
      discover,
    } as SeedBibleState);

    initReferencesExtension();

    const last = discover.contentTypes.value.at(-1);
    expect(last?.id).toBe("cross_references");
    expect(last?.hiddenByDefault).toBeFalsy();
  });

  it("deletes the database it used before the app's shared dataset store", () => {
    const deleteDatabase = vi.fn(() => ({}));
    vi.stubGlobal("indexedDB", { deleteDatabase });

    install();

    expect(deleteDatabase).toHaveBeenCalledWith("seed-bible-references");
  });

  it("still installs where the browser blocks storage", () => {
    vi.stubGlobal("indexedDB", {
      deleteDatabase: () => {
        throw new DOMException("Storage blocked", "SecurityError");
      },
    });

    const discover = install();

    expect(discover.providers.value.map((provider) => provider.id)).toEqual([
      "references-discover-provider",
    ]);
  });

  describe("a device that saved cross-references with an earlier version", () => {
    /** IndexedDB holding `seed-bible-references` at `version` (0: absent). */
    function stubLegacyDatabase(version: number) {
      vi.stubGlobal("indexedDB", {
        deleteDatabase: () => {
          const request = {} as IDBOpenDBRequest;
          queueMicrotask(() =>
            request.onsuccess?.call(request, {
              oldVersion: version,
            } as IDBVersionChangeEvent)
          );
          return request;
        },
      });
    }

    function installOnline() {
      vi.stubGlobal("navigator", { ...navigator, onLine: true });
      const modals = createModalManager();
      const discover = createDiscoverManager({ modals });
      setupExtensionContext({
        discover,
        modals,
        app: { currentReadingState: { value: null } },
        bibleData: { offline: { supported: false } },
      } as unknown as SeedBibleState);
      initReferencesExtension();
      return modals;
    }

    const offerIsOpen = (modals: ReturnType<typeof createModalManager>) =>
      modals.modals.value.some(
        (modal) => modal.id === "ext_references-download"
      );

    it("is offered the download again, having lost it", async () => {
      stubLegacyDatabase(3);

      const modals = installOnline();

      await vi.waitFor(() => expect(offerIsOpen(modals)).toBe(true));
    });

    it("isn't offered again when there was nothing saved", async () => {
      stubLegacyDatabase(0);

      const modals = installOnline();
      // Let the deletion's answer land before checking nothing opened.
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(offerIsOpen(modals)).toBe(false);
    });
  });
});
