import type { SeedBibleState } from "./SeedBibleStateManager";
import type { ReaderTab } from "./TabsManager";
import { PLAYLIST_READING_EXTENSION_ID } from "./playlistReadingExtensionId";

/** The chapter a caller wants to show, for `findReusableTab`. */
export interface ReusableTabTarget {
  bookId: string;
  chapterNumber: number;
  /**
   * Only a tab in this translation matches. Left out, a tab on the chapter in
   * any translation does, and keeps the translation it is in.
   */
  translationId?: string;
  /**
   * With no `translationId`, a tab in this translation is picked over one in
   * another, so a card isn't sent into, say, a Greek tab beside an English
   * one on the same chapter.
   */
  preferredTranslationId?: string;
}

/**
 * The open tab already showing this chapter, if one can be reused for it.
 *
 * A tab in a shared session or playing a playlist is never reused, even on the
 * same chapter: the session or the playlist decides where that tab goes, and
 * sending it somewhere else would move everyone in the session or knock the
 * playlist off its step.
 *
 * When several tabs match, one in `preferredTranslationId` wins; then, among
 * equals, the one the reader is looking at, then one shown in a pane, so the
 * reader isn't moved off a copy they are already on.
 */
export function findReusableTab(
  state: Pick<SeedBibleState, "tabs" | "tabsLayout">,
  target: ReusableTabTarget
): ReaderTab | undefined {
  const shownTabIds = new Set(
    state.tabsLayout.slots.value.map((slot) => slot.tab?.id)
  );
  const matches = state.tabs.tabs.value.filter(
    (tab) =>
      // A pane-only copy hidden from the tab strip is thrown away once no pane
      // shows it, so it is only somewhere to send the reader while one does.
      (!tab.slotOnly || shownTabIds.has(tab.id)) &&
      !tab.sharedSession &&
      !tab.readingState.isExtensionEnabled(PLAYLIST_READING_EXTENSION_ID) &&
      (target.translationId === undefined ||
        tab.readingState.translationId.value === target.translationId) &&
      tab.readingState.bookId.value === target.bookId &&
      tab.readingState.chapterNumber.value === target.chapterNumber
  );
  const selectedTabId = state.tabs.selectedTabId.value;
  const pickFrom = (candidates: ReaderTab[]) =>
    candidates.find((tab) => tab.id === selectedTabId) ??
    candidates.find((tab) => shownTabIds.has(tab.id)) ??
    candidates[0];
  const { preferredTranslationId } = target;
  const preferred =
    preferredTranslationId === undefined
      ? undefined
      : pickFrom(
          matches.filter(
            (tab) =>
              tab.readingState.translationId.value === preferredTranslationId
          )
        );
  return preferred ?? pickFrom(matches);
}

/**
 * Brings forward a tab from `findReusableTab`, scrolling it to `scrollVerse`
 * if given. A tab a pane already shows gets that pane focused, rather than
 * being put into the focused pane over what the reader had there.
 */
export function showReusedTab(
  state: SeedBibleState,
  tab: ReaderTab,
  scrollVerse?: number
): void {
  // `app.selectTab` puts the tab in the focused pane. Selecting a tab does
  // focus the pane showing it, but only when the selection changes, so a tab
  // that is already selected would otherwise end up in both panes.
  const shownIn = state.tabsLayout.slots.value.find(
    (slot) => slot.tab?.id === tab.id
  );
  if (shownIn) {
    state.tabsLayout.selectSlot(shownIn.id);
  }
  state.app.selectTab(tab.id);
  if (scrollVerse === undefined) {
    return;
  }
  const { readingState } = tab;
  const translationId = readingState.translationId.peek();
  const bookId = readingState.bookId.peek();
  const chapterNumber = readingState.chapterNumber.peek();
  if (bookId === null) {
    return;
  }
  const chapter = readingState.chapterData.peek();
  if (
    chapter &&
    chapter.translation.id === translationId &&
    chapter.book.id === bookId &&
    chapter.chapter.number === chapterNumber
  ) {
    // Navigating again, even to the same chapter, clears the reader's verse
    // selection; the text is already here, so only the scroll is needed.
    // Cleared first: the reader only scrolls when the value changes, and one
    // it couldn't act on (its verse wasn't on screen yet) is left in place.
    readingState.scrollToVerse.value = null;
    readingState.scrollToVerse.value = scrollVerse;
    return;
  }
  // Still loading: a scroll set now would be overwritten when the text
  // arrives, so it rides along with the load instead.
  void readingState.selectTranslationAndChapter(
    translationId,
    bookId,
    chapterNumber,
    { scrollToVerse: scrollVerse }
  );
}
