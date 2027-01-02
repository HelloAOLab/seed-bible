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
      if (getComputedStyle(el).visibility === "hidden") return false;
      // Something in a hidden copy (a column that is not shown at this width)
      // can't take focus, and Tab must not be held back waiting for it.
      for (let node: Element | null = el; node; node = node.parentElement) {
        if (getComputedStyle(node).display === "none") return false;
      }
      return !el.checkVisibility || el.checkVisibility();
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
    } else if (
      side.contains(target) &&
      target === sideStops[sideStops.length - 1]
    ) {
      // Discover is done. The buttons come next in the page, so focus goes to
      // the last of them and the browser carries on from there, past them.
      // Not cancelled: that would send it round to the top of Discover again.
      pillStops[pillStops.length - 1]?.focus();
    }
  } else if (side.contains(target) && target === sideStops[0]) {
    go(pillStops[pillStops.length - 1]);
  } else if (pills.contains(target) && target === pillStops[0]) {
    go(mainStops[mainStops.length - 1]);
  }
}

/**
 * Shift+Tab from what follows the reader (another pane) goes back into
 * Discover, not onto the buttons under the chapter, which the browser would
 * pick first. Goes with `handleReaderTabOrder`, and listens on the document
 * because the key is pressed outside `scope`.
 */
export function handleTabBackIntoReader(
  event: KeyboardEvent,
  scope: HTMLElement
): void {
  if (
    event.key !== "Tab" ||
    !event.shiftKey ||
    event.defaultPrevented ||
    event.isComposing ||
    hasShortcutModifier(event)
  ) {
    return;
  }
  const target = event.target as HTMLElement | null;
  const side = scope.querySelector(SIDE);
  const pills = scope.querySelector(PILLS);
  if (!target || !side || !pills || scope.contains(target)) return;

  const pillStops = tabbablesIn(pills);
  const sideStops = tabbablesIn(side);
  const lastPill = pillStops[pillStops.length - 1];
  const lastSide = sideStops[sideStops.length - 1];
  if (!lastPill || !lastSide) return;

  const all = tabbablesIn(document.body);
  const at = all.indexOf(target);
  if (at > 0 && all[at - 1] === lastPill) {
    event.preventDefault();
    lastSide.focus();
  }
}
