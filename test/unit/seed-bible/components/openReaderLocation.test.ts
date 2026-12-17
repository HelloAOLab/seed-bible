// @vitest-environment jsdom
import { openReaderLocation } from "@packages/seed-bible/seed-bible/components/Tabs/openReaderLocation";
import type { ReaderTab } from "@packages/seed-bible/seed-bible/managers/TabsManager";
import { TABS_STORAGE_KEY } from "@packages/seed-bible/seed-bible/managers/TabsPersistence";
import { signal } from "@preact/signals";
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

  it("opens a new tab rather than take over one in a shared session", async () => {
    const state = await createTestSeedBibleState();
    const [sessionTab] = state.tabs.tabs.value;
    // The session itself lives in CasualOS. Reuse only looks at whether the
    // tab has one; the rest is what the app's session effects read.
    sessionTab!.sharedSession = {
      id: "session-1",
      readingState: sessionTab!.readingState,
      options: signal({ endedAt: null, hostUserId: null }),
      connectedUsers: signal([]),
      allUsers: signal([]),
      dispose: () => undefined,
    } as unknown as ReaderTab["sharedSession"];

    openReaderLocation(state, genesis1);

    expect(state.tabs.tabs.value).toHaveLength(2);
    expect(state.tabs.selectedTabId.value).not.toBe(sessionTab!.id);
  });

  it("stays on the tab the reader is looking at when two tabs show the chapter", async () => {
    const state = await createTestSeedBibleState();
    const copy = state.tabs.addTab(undefined, {
      initialTranslationId: "AAB",
      initialBookId: "GEN",
      initialChapterNumber: 1,
    });
    state.app.selectTab(copy.id);

    openReaderLocation(state, genesis1);

    expect(state.tabs.tabs.value).toHaveLength(2);
    expect(state.tabs.selectedTabId.value).toBe(copy.id);
  });

  it("focuses the pane showing a pane-only copy of the chapter instead of replacing the focused pane", async () => {
    window.history.replaceState(null, "", "/en/AAB/exodus/2");
    const state = await createTestSeedBibleState();
    const [exodusTab] = state.tabs.tabs.value;
    state.tabsLayout.setLayout("split-2v");
    const [firstSlot, secondSlot] = state.tabsLayout.slots.value;
    const paneOnly = state.tabs.addTab(
      undefined,
      {
        initialTranslationId: "AAB",
        initialBookId: "GEN",
        initialChapterNumber: 1,
      },
      { slotOnly: true }
    );
    state.tabsLayout.openTabInSlot(firstSlot!.id, exodusTab!.id);
    state.tabsLayout.openTabInSlot(secondSlot!.id, paneOnly.id);
    state.tabsLayout.selectSlot(firstSlot!.id);

    openReaderLocation(state, genesis1);

    const tabIdIn = (slotId: string) =>
      state.tabsLayout.slots.value.find((slot) => slot.id === slotId)?.tab?.id;
    expect(tabIdIn(firstSlot!.id)).toBe(exodusTab!.id);
    expect(tabIdIn(secondSlot!.id)).toBe(paneOnly.id);
    expect(state.tabsLayout.selectedSlotId.value).toBe(secondSlot!.id);
  });
});
