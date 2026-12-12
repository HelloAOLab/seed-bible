import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import { createDiscoverManager } from "@packages/seed-bible/seed-bible/managers/DiscoverManager";
import { createModalManager } from "@packages/seed-bible/seed-bible/managers/ModalManager";
import {
  setupExtensionContext,
  unregisterExtension,
} from "@packages/seed-bible/seed-bible/managers/ExtensionManager";

const { default: initTheographicExtension, openInSameTab } =
  await import("@packages/theographic-extension/ext_theographic/init");

function createContext() {
  const discover = createDiscoverManager({ modals: createModalManager() });
  const context = {
    discover,
    bibleData: { api: { endpoint: "https://bible.example/" } },
    app: { openVerseReference: vi.fn().mockResolvedValue(undefined) },
    panes: { openPane: vi.fn() },
  } as unknown as SeedBibleState;
  return { context, discover };
}

function install() {
  const { context, discover } = createContext();
  setupExtensionContext(context);
  initTheographicExtension();
  return discover;
}

describe("initTheographicExtension", () => {
  afterEach(() => {
    unregisterExtension("theographic-extension");
  });

  it("files people, places and events under core's shared sections", () => {
    const discover = install();

    expect(
      discover.contentTypes.value.map((type) => ({
        id: type.id,
        hiddenByDefault: type.hiddenByDefault,
      }))
    ).toEqual(
      expect.arrayContaining([
        { id: "person", hiddenByDefault: true },
        { id: "place", hiddenByDefault: true },
        { id: "event", hiddenByDefault: true },
      ])
    );
  });

  it("leaves the shared sections to another provider still using them when uninstalled", () => {
    const discover = install();
    const releaseOther = discover.retainSharedContentTypes();

    unregisterExtension("theographic-extension");

    expect(discover.contentTypes.value.map((type) => type.id)).toContain(
      "person"
    );
    releaseOther();
    expect(discover.contentTypes.value).toEqual([]);
  });

  it("registers its discover provider", () => {
    const discover = install();

    expect(discover.providers.value.map((provider) => provider.id)).toEqual([
      "theographic",
    ]);
  });

  it("deletes the database it used before the app's shared dataset store", () => {
    const deleteDatabase = vi.fn(() => ({}));
    vi.stubGlobal("indexedDB", { deleteDatabase });

    try {
      install();
    } finally {
      vi.unstubAllGlobals();
    }

    expect(deleteDatabase).toHaveBeenCalledWith("seed-bible-theographic");
  });

  it("still installs where the browser blocks storage", () => {
    vi.stubGlobal("indexedDB", {
      deleteDatabase: () => {
        throw new DOMException("Storage blocked", "SecurityError");
      },
    });

    try {
      const discover = install();

      expect(discover.providers.value.map((provider) => provider.id)).toEqual([
        "theographic",
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("takes its types and provider with it when uninstalled", () => {
    const discover = install();

    unregisterExtension("theographic-extension");

    // Nothing left behind: no chips for types nobody provides, and no provider
    // still feeding results into the panel.
    expect(discover.contentTypes.value).toEqual([]);
    expect(discover.providers.value).toEqual([]);
  });
});

describe("openInSameTab", () => {
  /** Two tabs side by side, e.g. a two-pane layout. */
  function twoTabs(selectedId: string) {
    const tab = (
      id: string,
      book: string,
      chapter: number,
      translation = "BSB"
    ) => ({
      id,
      readingState: {
        translationId: { value: translation },
        bookId: { value: book },
        chapterNumber: { value: chapter },
      },
    });
    const selectedTabId = { value: selectedId };
    const selectTab = vi.fn((id: string) => {
      selectedTabId.value = id;
    });
    const openVerseReference = vi.fn().mockResolvedValue(undefined);
    const context = {
      tabs: {
        tabs: {
          value: [
            tab("left", "EXO", 4),
            tab("right", "GEN", 10),
            // The same chapter as "right", in another translation.
            tab("parallel", "GEN", 10, "KJV"),
          ],
        },
        selectedTabId,
        selectTab,
      },
      app: { openVerseReference },
    } as unknown as SeedBibleState;
    return { context, selectTab, openVerseReference, selectedTabId };
  }

  const micah = { book: "MIC" as const, chapter: 5, verse: 6 };
  const fromGenesis10 = { translationId: "BSB", book: "GEN", chapter: 10 };

  it("navigates the tab whose panel was clicked, even when another is selected", () => {
    // The reader is focused on the left pane but clicks a mention in the
    // right pane's panel: the right pane is the one that should move.
    const { context, selectTab, openVerseReference, selectedTabId } =
      twoTabs("left");

    openInSameTab(context, micah, fromGenesis10);

    expect(selectTab).toHaveBeenCalledWith("right");
    expect(selectedTabId.value).toBe("right");
    expect(openVerseReference).toHaveBeenCalledWith(micah);
  });

  it("leaves the selection alone when the selected tab is already the one", () => {
    const { context, selectTab, openVerseReference } = twoTabs("right");

    openInSameTab(context, micah, fromGenesis10);

    expect(selectTab).not.toHaveBeenCalled();
    expect(openVerseReference).toHaveBeenCalledWith(micah);
  });

  it("falls back to the selected tab when no tab is showing that chapter", () => {
    const { context, selectTab, openVerseReference } = twoTabs("left");

    openInSameTab(context, micah, {
      translationId: "BSB",
      book: "PSA",
      chapter: 23,
    });

    expect(selectTab).not.toHaveBeenCalled();
    expect(openVerseReference).toHaveBeenCalledWith(micah);
  });

  it("tells apart two panes on the same chapter by their translation", () => {
    const { context, selectTab } = twoTabs("left");

    openInSameTab(context, micah, { ...fromGenesis10, translationId: "KJV" });

    expect(selectTab).toHaveBeenCalledWith("parallel");
  });

  it("never opens a new tab to do it", () => {
    const { context } = twoTabs("left");
    const addTab = vi.fn();
    (context.tabs as unknown as { addTab: typeof addTab }).addTab = addTab;

    openInSameTab(context, micah, fromGenesis10);

    expect(addTab).not.toHaveBeenCalled();
  });
});
