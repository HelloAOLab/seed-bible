/**
 * Things a finger works by moving across them, so a drag that starts on one is
 * never the sheet's. Buttons, links and labels aren't here: only a tap means
 * anything to them, so a drag can start there and still leave the tap alone.
 */
const OWN_DRAG_SELECTOR = [
  "textarea",
  "select",
  'input:not([type="checkbox"], [type="radio"], [type="button"], [type="submit"], [type="reset"])',
  '[contenteditable]:not([contenteditable="false"])',
  '[role="slider"]',
  '[draggable="true"]',
  "audio",
  "video",
].join(", ");

/**
 * Whether something between `target` and `boundary` (the sheet, or its handle
 * row) handles drags itself. `touch-action: none` counts: a reorder handle, a
 * scrubber or a map has to set it for its own drag to work on a touch screen.
 */
export function keepsOwnDrag(
  target: Element,
  boundary: Element,
  extraSelector?: string
): boolean {
  const selector = extraSelector
    ? `${OWN_DRAG_SELECTOR}, ${extraSelector}`
    : OWN_DRAG_SELECTOR;
  for (
    let el: Element | null = target;
    el && el !== boundary;
    el = el.parentElement
  ) {
    if (el.matches(selector)) return true;
    if (getComputedStyle(el).touchAction === "none") return true;
  }
  return false;
}

/**
 * Whether moving the finger by `dy` would scroll something between `target`
 * and `sheet`: down scrolls back towards the top, up scrolls further on.
 */
export function canScrollUnderFinger(
  target: Element,
  sheet: Element,
  dy: number
): boolean {
  for (
    let el: Element | null = target;
    el && el !== sheet;
    el = el.parentElement
  ) {
    // The 1px allows for heights that the browser rounds.
    const hidden = el.scrollHeight - el.clientHeight;
    if (hidden <= 1) continue;
    const hasRoom = dy > 0 ? el.scrollTop > 0 : el.scrollTop < hidden - 1;
    if (!hasRoom) continue;
    const { overflowY } = getComputedStyle(el);
    if (overflowY === "auto" || overflowY === "scroll") return true;
  }
  return false;
}

/** Whether some of the sheet's text is selected. */
export function hasSelectedText(sheet: Element): boolean {
  const selection = window.getSelection();
  return (
    !!selection &&
    !selection.isCollapsed &&
    sheet.contains(selection.anchorNode)
  );
}
