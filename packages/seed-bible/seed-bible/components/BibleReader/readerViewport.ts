/** The nearest ancestor that scrolls, or null when the page itself does. */
export function findScrollContainer(element: HTMLElement): HTMLElement | null {
  for (
    let node = element.parentElement;
    node && node !== document.body;
    node = node.parentElement
  ) {
    const { overflowY } = getComputedStyle(node);
    if (overflowY === "auto" || overflowY === "scroll") {
      return node;
    }
  }
  return null;
}

/**
 * How much room to leave at the bottom of the reader for the fixed bottom
 * chrome, read from the variable BibleReaderToolbar keeps up to date: the
 * chrome itself plus a gap so the last content doesn't end flush against it.
 * Written in px at runtime; the stylesheet fallback is in rem.
 */
export function readBottomChromeInset(): number {
  return readRootLength("--sb-reader-bottom-inset");
}

/** Just the part of the reader the bottom chrome covers, without that gap. */
export function readBottomChromeCover(): number {
  return readRootLength("--sb-reader-bottom-chrome");
}

function readRootLength(name: string): number {
  return readLength(document.documentElement, name);
}

function readLength(element: Element, name: string): number {
  const raw = getComputedStyle(element).getPropertyValue(name).trim();
  const value = parseFloat(raw);
  if (!Number.isFinite(value)) return 0;
  if (raw.endsWith("rem")) {
    return (
      value * parseFloat(getComputedStyle(document.documentElement).fontSize)
    );
  }
  return raw.endsWith("px") ? value : 0;
}

/** The phone header floating over the top of the reader `within` sits in. */
function findMobileHeader(within: HTMLElement): Element | null {
  return (
    within
      .closest(".sb-bible-reader")
      ?.querySelector(".sb-bible-reader-mobile-header") ?? null
  );
}

/**
 * The box of the inline video player when it lies across `within`'s column
 * (floating over the top of a phone's chapter, or stuck above the text in a
 * narrow window), else null. A player docked beside the text covers none of
 * it.
 */
function playerAcross(within: HTMLElement): DOMRect | null {
  const slots = within
    .closest(".sb-bible-reader")
    ?.querySelectorAll(".sb-inline-video-slot");
  if (!slots?.length) return null;
  const column = within.getBoundingClientRect();
  for (const slot of slots) {
    if (slot.contains(within)) continue;
    const box = slot.getBoundingClientRect();
    if (box.height > 0 && box.left < column.right && box.right > column.left) {
      return box;
    }
  }
  return null;
}

/**
 * Where the reader's text can actually be seen, in viewport pixels: inside
 * `scroller` (or the window, when the page itself scrolls), below the mobile
 * header and the inline video player when they lie over its top, and above
 * the toolbar over its bottom. Text under any of them isn't really on screen.
 *
 * `within` is any element inside the reader, used to find that reader's
 * header and player. The player only counts when it lies across `within`.
 *
 * By default the bottom edge also leaves the gap kept above the toolbar. With
 * `toToolbar` it ends at the toolbar itself, for things that should sit right
 * against it.
 */
export function measureVisibleReaderBounds(
  within: HTMLElement,
  scroller: HTMLElement | null,
  { toToolbar = false }: { toToolbar?: boolean } = {}
): { top: number; bottom: number } {
  let top = 0;
  let bottom = window.innerHeight;
  if (scroller) {
    const rect = scroller.getBoundingClientRect();
    top = rect.top;
    bottom = rect.bottom;
  }
  const header = findMobileHeader(within);
  if (header) {
    top = Math.max(top, header.getBoundingClientRect().bottom);
  }
  const player = playerAcross(within);
  if (player && player.top < bottom) {
    top = Math.max(top, Math.min(player.bottom, bottom));
  }
  const cover = toToolbar ? readBottomChromeCover() : readBottomChromeInset();
  return { top, bottom: bottom - cover };
}

/**
 * Scrolls `scroller` so `verse` sits in the middle of the part of the reader
 * that can be seen (see `measureVisibleReaderBounds`), or at its top when the
 * verse is taller than that. Moves the reader alone: `scrollIntoView` would
 * also scroll every page around it, and a same-site frame's page (a showcase
 * page's reader frames) would jump to the frame on load.
 */
export function centreVerseInReader(
  verse: HTMLElement,
  scroller: HTMLElement
): void {
  const visible = measureVisibleReaderBounds(verse, scroller);
  const box = verse.getBoundingClientRect();
  const top = topOnArrival(box.top, visible.top, verse, scroller);
  const landing = top + Math.max(0, (visible.bottom - top - box.height) / 2);
  scroller.scrollTop += box.top - landing;
}

/**
 * `centreVerseInReader` for a phone, where the scroll itself can hide or show
 * the header, and the player over the chapter slides with it: centres the
 * verse in what can be seen once they settle, not in what can be seen now.
 *
 * `headerHiddenAt` says whether scrolling to an offset leaves the header
 * hidden. Near the end of a chapter neither place can agree with it: the one
 * for a hidden header reaches the end, which shows it, and the one for a
 * showing header stops short, which hides it. The second is used then, as it
 * leaves spare room above the verse where the first would cover its start.
 */
export function centreVerseForHeader(
  verse: HTMLElement,
  scroller: HTMLElement,
  headerHiddenAt: (scrollTop: number) => boolean
): void {
  const { bottom } = measureVisibleReaderBounds(verse, scroller);
  const box = verse.getBoundingClientRect();
  const end = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
  const offsetWith = (headerHidden: boolean) => {
    const top = settledReaderTop(verse, scroller, headerHidden);
    const landing = top + Math.max(0, (bottom - top - box.height) / 2);
    return Math.min(end, Math.max(0, scroller.scrollTop + box.top - landing));
  };
  const hiddenOffset = offsetWith(true);
  scroller.scrollTop = headerHiddenAt(hiddenOffset)
    ? hiddenOffset
    : offsetWith(false);
}

/**
 * Where the visible reader starts on a phone once its header has finished
 * hiding or showing. Worked out from sizes the slide doesn't change, since
 * measuring the header or the player catches them wherever they are now.
 */
function settledReaderTop(
  within: HTMLElement,
  scroller: HTMLElement,
  headerHidden: boolean
): number {
  const { top } = scroller.getBoundingClientRect();
  const header = findMobileHeader(within);
  const headerHeight =
    header && !headerHidden
      ? readLength(header, "--sb-mobile-header-height")
      : 0;
  const player = playerAcross(within);
  const slide =
    player && headerHidden
      ? readLength(scroller, "--sb-inline-video-slide")
      : 0;
  return top + Math.max(headerHeight, (player?.height ?? 0) - slide);
}

/** The part of the chapter content box that is on screen, in content px. */
export interface ReaderViewport {
  top: number;
  bottom: number;
}

/**
 * Where the screen is over the chapter content, in the content's own
 * coordinates. See `measureVisibleReaderBounds` for what counts as on screen.
 */
export function measureReaderViewport(
  content: HTMLElement,
  scroller: HTMLElement | null,
  options?: { toToolbar?: boolean }
): ReaderViewport {
  const contentRect = content.getBoundingClientRect();
  const { top, bottom } = measureVisibleReaderBounds(
    content,
    scroller,
    options
  );
  return { top: top - contentRect.top, bottom: bottom - contentRect.top };
}

/** Breathing room left above a verse scrolled to the top of the reader. */
const READ_ALONG_TOP_GAP_PX = 16;

/** Smooth, unless the user has asked their system for reduced motion. */
export function readerScrollBehavior(): ScrollBehavior {
  const reduceMotion =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  return reduceMotion ? "auto" : "smooth";
}

/**
 * Glides `verse` to the top of the visible reader, unless it is already
 * entirely on screen — so a listener following the narration never has to
 * scroll, and a reader who can already see the verse isn't moved at all.
 *
 * A heading directly above the verse counts as part of it, so a listener
 * jumping to the start of a section sees the section's title too. The
 * chapter's first verse goes to the very top instead, so the chapter's own
 * title shows above it rather than being left just off screen.
 */
export function revealReadAlongVerse(
  verse: HTMLElement,
  scroller: HTMLElement | null
): void {
  const { top, bottom } = measureVisibleReaderBounds(verse, scroller);
  const rect = {
    top: (headingAbove(verse) ?? verse).getBoundingClientRect().top,
    bottom: verse.getBoundingClientRect().bottom,
  };
  if (rect.top >= top && rect.bottom <= bottom) return;

  const behavior = readerScrollBehavior();
  const target = scroller ?? window;

  const isFirstVerse =
    verse
      .closest(".sb-chapter-content")
      ?.querySelector(".sb-verse[data-verse-number]") === verse;
  if (isFirstVerse) {
    target.scrollTo({ top: 0, behavior });
    return;
  }

  const landingTop = topOnArrival(rect.top, top, verse, scroller);
  target.scrollBy({
    top: rect.top - landingTop - READ_ALONG_TOP_GAP_PX,
    behavior,
  });
}

/**
 * Puts `verse` at the top of the visible reader, including when it is already
 * somewhere on screen. Follow uses this so a reader's view starts where the
 * view of the person they follow starts, instead of merely keeping that
 * verse in view.
 *
 * Smooth unless the user asks for reduced motion. A newer request retargets
 * a scroll still in flight rather than queueing behind it, and the scroll
 * events it fires don't count as the user leaving: follow only listens to
 * scrolls that start from a wheel, touch, key or pointer.
 */
export function alignVerseToReaderTop(
  verse: HTMLElement,
  scroller: HTMLElement | null
): void {
  const { top } = measureVisibleReaderBounds(verse, scroller);
  const isFirstVerse =
    verse
      .closest(".sb-chapter-content")
      ?.querySelector(".sb-verse[data-verse-number]") === verse;
  const target = scroller ?? document.scrollingElement;
  if (!(target instanceof HTMLElement)) {
    return;
  }
  const behavior = readerScrollBehavior();
  if (isFirstVerse) {
    if (target.scrollTop !== 0) {
      target.scrollTo({ top: 0, behavior });
    }
    return;
  }

  const rectTop = (headingAbove(verse) ?? verse).getBoundingClientRect().top;
  const landingTop = topOnArrival(rectTop, top, verse, scroller);
  const delta = rectTop - landingTop - READ_ALONG_TOP_GAP_PX;
  if (Math.abs(delta) < 2) {
    return;
  }
  target.scrollTo({ top: target.scrollTop + delta, behavior });
}

/**
 * The topmost of the headings directly above `verse` (a section can carry
 * more than one, and line breaks between them don't count), or null when the
 * verse doesn't start a section.
 *
 * A highlighted verse sits inside a `display: contents` wrapper, so when the
 * verse opens its wrapper the search continues from the wrapper instead.
 */
function headingAbove(verse: HTMLElement): HTMLElement | null {
  let node: Element = verse;
  while (
    !node.previousElementSibling &&
    node.parentElement &&
    !node.parentElement.classList.contains("sb-chapter-content")
  ) {
    node = node.parentElement;
  }

  let heading: HTMLElement | null = null;
  for (
    let sibling = node.previousElementSibling;
    sibling instanceof HTMLElement &&
    (sibling.classList.contains("sb-chapter-heading") ||
      sibling.classList.contains("sb-line-break"));
    sibling = sibling.previousElementSibling
  ) {
    if (sibling.classList.contains("sb-chapter-heading")) heading = sibling;
  }
  return heading;
}

/**
 * Where the visible reader will start once `scroller` brings something whose
 * top is at `elementTop` into view: at `top`, measured now, unless that means
 * scrolling up, which brings the phone header back.
 */
function topOnArrival(
  elementTop: number,
  top: number,
  within: HTMLElement,
  scroller: HTMLElement | null
): number {
  return elementTop < top
    ? Math.max(top, headerTopAfterScrollingUp(within, scroller))
    : top;
}

/**
 * Where the visible reader will start once a scroll *up* finishes.
 *
 * The phone header hides while the reader scrolls down and comes back as soon
 * as it scrolls up, so measuring it now — often hidden, with no height at all
 * — would land the verse right where the header is about to reappear. The
 * scroller keeps room for the header as its top padding, which holds whether
 * the header is showing or not.
 */
function headerTopAfterScrollingUp(
  within: HTMLElement,
  scroller: HTMLElement | null
): number {
  const header = findMobileHeader(within);
  if (!header || !scroller) return 0;
  const reserved = parseFloat(getComputedStyle(scroller).paddingTop) || 0;
  return Math.max(
    header.getBoundingClientRect().bottom,
    scroller.getBoundingClientRect().top + reserved
  );
}

/**
 * Scrolls a keyboard-focused element into the visible reader, but only when
 * part of it is hidden — off screen, under the phone header, or under the
 * toolbar. The browser's own focus scroll doesn't know about those bars, so
 * it can leave the element tucked behind them. Jumps instantly (no glide) so
 * focus and layout have settled by the time the next key press arrives.
 */
export function revealFocusedElement(
  element: HTMLElement,
  scroller: HTMLElement | null
): void {
  const { top, bottom } = measureVisibleReaderBounds(element, scroller);
  const rect = element.getBoundingClientRect();
  if (rect.top >= top && rect.bottom <= bottom) return;

  // Taller than the visible area: line its top up rather than hide the start.
  const delta =
    rect.top < top || rect.height > bottom - top
      ? rect.top - top - READ_ALONG_TOP_GAP_PX
      : rect.bottom - bottom + READ_ALONG_TOP_GAP_PX;
  (scroller ?? window).scrollBy({ top: delta, behavior: "auto" });
}
