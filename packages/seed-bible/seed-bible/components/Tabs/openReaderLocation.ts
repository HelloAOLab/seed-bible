import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import type { ReaderTab } from "../../managers/TabsManager";
import { PLAYLIST_READING_EXTENSION_ID } from "../../managers/playlistReadingExtensionId";

export interface ReaderLocation {
  translationId: string;
  bookId: string;
  chapterNumber: number;
  verse?: number | [number, number];
}

/**
 * The open tab already showing this chapter, if one can be reused for it.
 *
 * A tab in a shared session or playing a playlist is never reused, even on the
 * same chapter: the session or the playlist decides where that tab goes, and
 * sending it somewhere else would move everyone in the session or knock the
 * playlist off its step.
 */
export function findReusableTab(
  tabs: readonly ReaderTab[],
  location: Pick<ReaderLocation, "translationId" | "bookId" | "chapterNumber">
): ReaderTab | undefined {
  return tabs.find(
    (tab) =>
      // A pane-only copy is hidden from the tab strip and is thrown away once
      // its pane closes, so it is no place to send the reader.
      !tab.slotOnly &&
      !tab.sharedSession &&
      !tab.readingState.isExtensionEnabled(PLAYLIST_READING_EXTENSION_ID) &&
      tab.readingState.translationId.value === location.translationId &&
      tab.readingState.bookId.value === location.bookId &&
      tab.readingState.chapterNumber.value === location.chapterNumber
  );
}

/**
 * Brings forward a tab from `findReusableTab`, scrolling it to `scrollVerse`
 * if given.
 */
export function showReusedTab(
  state: SeedBibleState,
  tab: ReaderTab,
  location: Pick<ReaderLocation, "translationId" | "bookId" | "chapterNumber">,
  scrollVerse?: number
): void {
  state.app.selectTab(tab.id);
  if (scrollVerse !== undefined) {
    void tab.readingState.selectTranslationAndChapter(
      location.translationId,
      location.bookId,
      location.chapterNumber,
      { scrollToVerse: scrollVerse }
    );
  }
}

/**
 * Shows a location from a sidebar list (a save, a bookmark): selects the open
 * tab already on that chapter (see `findReusableTab`), scrolling to `verse`
 * if given, or opens a new tab there when none is.
 *
 * `beforeOpen` runs inside the same batch, for callers that also dismiss menus.
 */
export function openReaderLocation(
  state: SeedBibleState,
  location: ReaderLocation,
  beforeOpen?: () => void
): void {
  const { app, tabs: tabsManager } = state;
  const { translationId, bookId, chapterNumber, verse } = location;
  // Everything below changes some piece of state that mirrors to the URL:
  // the reading position of the tab being opened, and — on mobile — the
  // dismissal of the sidebar it was tapped in. Batched, they cost one history
  // entry; unbatched, the position write lands on the entry that opened the
  // sidebar and the dismissal adds a second entry for the same destination,
  // which leaves the back button looking dead.
  state.navigation.batchWrites(() => {
    beforeOpen?.();
    const scrollVerse = Array.isArray(verse) ? verse[0] : verse;
    const existing = findReusableTab(tabsManager.tabs.value, location);
    if (existing) {
      showReusedTab(state, existing, location, scrollVerse);
      return;
    }
    // Pass the location as the new tab's initial reading state so
    // `loadInitialData()` lands directly on it. Calling `addTab()` and then
    // `selectTranslationAndChapter()` would race the default GEN 1 load and
    // sometimes lose, leaving the user on Genesis 1 instead.
    const newTab = tabsManager.addTab(undefined, {
      initialTranslationId: translationId,
      initialBookId: bookId,
      initialChapterNumber: chapterNumber,
    });
    if (scrollVerse !== undefined) {
      newTab.readingState.scrollToVerse.value = scrollVerse;
    }
    // `addTab()` only marks the tab selected inside TabsManager — it doesn't
    // place it in a layout slot or dismiss the sidebar. Without this the mobile
    // sidebar screen stays on top of the reader, and the location is written
    // over the history entry that opened the sidebar instead of getting an
    // entry of its own.
    app.selectTab(newTab.id);
  });
}
