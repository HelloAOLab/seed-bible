import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import { createDiscoverManager } from "@packages/seed-bible/seed-bible/managers/DiscoverManager";
import { createModalManager } from "@packages/seed-bible/seed-bible/managers/ModalManager";
import {
  setupExtensionContext,
  unregisterExtension,
} from "@packages/seed-bible/seed-bible/managers/ExtensionManager";
import { createFakeState } from "./referencesTestState";

vi.mock(
  "@packages/references-extension/references/manager/askToDownload",
  () => ({
    offerReferenceDownload: () => () => {},
  })
);

const { default: initReferencesExtension } =
  await import("@packages/references-extension/references/manager/init");

describe("initReferencesExtension", () => {
  afterEach(() => {
    unregisterExtension("ext_references");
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
});
