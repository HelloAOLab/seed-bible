import {
  findScrollContainer,
  readBottomChromeCover,
  readerScrollBehavior,
} from "../BibleReader/readerViewport";

/** How many rows to bring into view under the timeline. */
export const FEED_ROWS_TO_REVEAL = 4;

/**
 * After a day is picked in the history timeline, scrolls the page down so the
 * top of that day's list is on screen: its first {@link FEED_ROWS_TO_REVEAL}
 * rows, or all of them if there are fewer. It never scrolls so far that the
 * timeline's top edge leaves the screen, so a short window shows less of the
 * list rather than losing the timeline. Does nothing when the rows are already
 * in view, and never scrolls back up.
 */
export function revealFeedList(card: HTMLElement | null) {
  if (!card) return;
  const timeline = card.querySelector<HTMLElement>(
    ".reading-history-timeline-container"
  );
  const scroller = findScrollContainer(card);
  if (!timeline || !scroller) return;

  const rows = card.querySelectorAll<HTMLElement>(".sb-today-feed-list > *");
  const target =
    rows[Math.min(FEED_ROWS_TO_REVEAL, rows.length) - 1] ??
    card.querySelector<HTMLElement>(
      ".sb-today-feed-empty, .sb-today-feed-skeleton"
    );
  if (!target) return;

  const scrollerRect = scroller.getBoundingClientRect();
  const visibleTop = Math.max(scrollerRect.top, 0);
  const visibleBottom = Math.min(
    scrollerRect.bottom,
    window.innerHeight - readBottomChromeCover()
  );
  const needed = target.getBoundingClientRect().bottom - visibleBottom;
  const room = timeline.getBoundingClientRect().top - visibleTop;
  const distance = Math.min(needed, Math.max(room, 0));
  if (distance < 1) return;

  scroller.scrollBy({ top: distance, behavior: readerScrollBehavior() });
}
