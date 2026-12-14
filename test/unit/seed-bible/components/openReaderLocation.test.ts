import { openReaderLocation } from "@packages/seed-bible/seed-bible/components/Tabs/openReaderLocation";
import { TABS_STORAGE_KEY } from "@packages/seed-bible/seed-bible/managers/TabsPersistence";
import { createTestSeedBibleState } from "../testUtils/createTestSeedBibleState";

const genesis1 = { translationId: "AAB", bookId: "GEN", chapterNumber: 1 };

describe("openReaderLocation", () => {
  // Open tabs are saved and restored on load, so one test's tabs would
  // otherwise come back in the next.
  beforeEach(() => {
    localStorage.removeItem(TABS_STORAGE_KEY);
    window.history.replaceState(null, "", "/en/AAB/genesis/1");
  });

  it("selects the tab already on that chapter", async () => {
    const state = await createTestSeedBibleState();
    const [readerTab] = state.tabs.tabs.value;

    openReaderLocation(state, genesis1);

    expect(state.tabs.tabs.value).toHaveLength(1);
    expect(state.tabs.selectedTabId.value).toBe(readerTab!.id);
  });

  it("opens a new tab rather than take over one playing a playlist", async () => {
    const state = await createTestSeedBibleState();
    const [playlistTab] = state.tabs.tabs.value;
    playlistTab!.readingState.enableExtension("playlist");

    openReaderLocation(state, genesis1);

    expect(state.tabs.tabs.value).toHaveLength(2);
    expect(state.tabs.selectedTabId.value).not.toBe(playlistTab!.id);
  });

  it("does not send the reader to a hidden pane-only copy of a tab", async () => {
    window.history.replaceState(null, "", "/en/AAB/exodus/2");
    const state = await createTestSeedBibleState();
    state.tabsLayout.setLayout("split-2v");
    const [, secondSlot] = state.tabsLayout.slots.value;
    const paneOnly = state.tabs.addTab(
      undefined,
      {
        initialTranslationId: "AAB",
        initialBookId: "GEN",
        initialChapterNumber: 1,
      },
      { slotOnly: true }
    );
    state.tabsLayout.openTabInSlot(secondSlot!.id, paneOnly.id);
    expect(state.tabs.tabs.value).toContain(paneOnly);

    openReaderLocation(state, genesis1);

    const selected = state.tabs.tabs.value.find(
      (tab) => tab.id === state.tabs.selectedTabId.value
    );
    expect(selected?.id).not.toBe(paneOnly.id);
    expect(selected?.slotOnly).toBeFalsy();
  });
});
