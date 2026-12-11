import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import { createDiscoverManager } from "@packages/seed-bible/seed-bible/managers/DiscoverManager";
import { createModalManager } from "@packages/seed-bible/seed-bible/managers/ModalManager";
import {
  setupExtensionContext,
  unregisterExtension,
} from "@packages/seed-bible/seed-bible/managers/ExtensionManager";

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

  it("deletes the database it used before the app's shared dataset store", () => {
    const deleteDatabase = vi.fn(() => ({}));
    vi.stubGlobal("indexedDB", { deleteDatabase });

    install();

    expect(deleteDatabase).toHaveBeenCalledWith("seed-bible-references");
  });
});
