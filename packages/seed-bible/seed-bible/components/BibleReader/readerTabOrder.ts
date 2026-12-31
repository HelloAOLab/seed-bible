import { hasShortcutModifier } from "../../app/keyboardNav";

const MAIN = ".sb-bible-reader-main-content";
const SIDE = ".sb-bible-reader-side-column";
const PILLS = ".sb-below-reader-toolbar";

const TABBABLE =
  'a[href], button, input, select, textarea, summary, [contenteditable="true"], [tabindex]';

function tabbablesIn(root: Element): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(TABBABLE)).filter(
    (el) => {
      if (el.hasAttribute("disabled")) return false;
      const tabindex = el.getAttribute("tabindex");
      if (tabindex !== null && Number(tabindex) < 0) return false;
      if (el.closest('[aria-hidden="true"], [inert]')) return false;
      return getComputedStyle(el).visibility !== "hidden";
    }
  );
}

/**
 * Puts the buttons under the chapter between the scripture and the Discover
 * column when Tab is used: scripture, then those buttons, then Discover. The
 * buttons sit after Discover in the page, so without this Tab reaches
 * Discover first and the buttons only after all of it.
 *
 * `scope` holds the reader and the buttons below it. Only the four crossings
 * between the three groups are handled; Tab inside a group is the browser's.
 */
export function handleReaderTabOrder(
  event: KeyboardEvent,
  scope: HTMLElement
): void {
  if (
    event.key !== "Tab" ||
    event.defaultPrevented ||
    event.isComposing ||
    hasShortcutModifier(event)
  ) {
    return;
  }
  const target = event.target as HTMLElement | null;
  const main = scope.querySelector(MAIN);
  const side = scope.querySelector(SIDE);
  const pills = scope.querySelector(PILLS);
  if (!target || !main || !side || !pills) return;

  const pillStops = tabbablesIn(pills);
  if (pillStops.length === 0) return;
  const sideStops = tabbablesIn(side);
  const mainStops = tabbablesIn(main);

  const go = (el: HTMLElement | undefined) => {
    if (!el) return;
    event.preventDefault();
    el.focus();
  };

  if (!event.shiftKey) {
    if (main.contains(target) && target === mainStops[mainStops.length - 1]) {
      go(pillStops[0]);
    } else if (
      pills.contains(target) &&
      target === pillStops[pillStops.length - 1]
    ) {
      go(sideStops[0]);
    }
  } else if (side.contains(target) && target === sideStops[0]) {
    go(pillStops[pillStops.length - 1]);
  } else if (pills.contains(target) && target === pillStops[0]) {
    go(mainStops[mainStops.length - 1]);
  }
}
