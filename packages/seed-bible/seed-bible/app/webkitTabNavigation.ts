import { topModalContainer } from "../components/useModalFocus";
import { isWebKitUserAgent } from "./ssrEnv";

const TABBABLE_SELECTOR = [
  "a[href]",
  "button",
  'input:not([type="hidden"])',
  "select",
  "textarea",
  "summary",
  "[tabindex]",
  '[contenteditable]:not([contenteditable="false"])',
].join(", ");

function isTabbable(element: HTMLElement): boolean {
  if (element.matches(":disabled")) return false;
  if (element.closest("[inert]")) return false;
  const tabindex = element.getAttribute("tabindex");
  if (tabindex !== null && Number(tabindex) < 0) return false;
  if (element.getClientRects().length === 0) return false;
  return getComputedStyle(element).visibility !== "hidden";
}

/**
 * Safari's own Tab key skips buttons and links unless the person has turned on
 * "Press Tab to highlight each item" (or holds Option). That leaves a keyboard
 * user unable to reach most of the app, so on WebKit we move focus ourselves,
 * in page order, over everything that Chrome's Tab would stop on. Inside an
 * open modal it stays in that modal and wraps around.
 *
 * Anything that already handled the key (`preventDefault`) is left alone, and
 * Option/Ctrl/Cmd+Tab are left to the browser. At the end of the page, Tab
 * still goes on to the browser's own controls.
 */
export function installWebKitTabNavigation(): () => void {
  if (
    typeof document === "undefined" ||
    !isWebKitUserAgent(navigator.userAgent)
  ) {
    return () => {};
  }
  const root = document.documentElement;
  root.classList.add("sb-webkit-tab");

  const onKeyDown = (event: KeyboardEvent) => {
    if (
      event.key !== "Tab" ||
      event.defaultPrevented ||
      event.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    ) {
      return;
    }
    const modal = topModalContainer();
    const scope: ParentNode = modal ?? document;
    const tabbables = Array.from(
      scope.querySelectorAll<HTMLElement>(TABBABLE_SELECTOR)
    ).filter(isTabbable);
    const forward = !event.shiftKey;
    const active = document.activeElement;

    let next: HTMLElement | undefined;
    if (!active || active === document.body || active === root) {
      next = forward ? tabbables[0] : tabbables[tabbables.length - 1];
    } else if (modal && !modal.contains(active)) {
      next = forward ? tabbables[0] : tabbables[tabbables.length - 1];
    } else {
      // Where focus is now may not itself be a Tab stop (a window focused
      // with tabIndex -1), so look for the nearest stop after or before it.
      const after = Node.DOCUMENT_POSITION_FOLLOWING;
      const index = tabbables.indexOf(active as HTMLElement);
      if (index >= 0) {
        next = tabbables[index + (forward ? 1 : -1)];
      } else if (forward) {
        next = tabbables.find(
          (el) =>
            active.compareDocumentPosition(el) & after &&
            !el.contains(active) &&
            !active.contains(el)
        );
        next ??= tabbables.find((el) => active.contains(el));
      } else {
        next = [...tabbables]
          .reverse()
          .find(
            (el) =>
              el.compareDocumentPosition(active) & after && !el.contains(active)
          );
      }
    }

    if (!next && modal) {
      next = forward ? tabbables[0] : tabbables[tabbables.length - 1];
    }
    if (!next) return;
    event.preventDefault();
    next.focus();
  };

  document.addEventListener("keydown", onKeyDown);
  return () => {
    document.removeEventListener("keydown", onKeyDown);
    root.classList.remove("sb-webkit-tab");
  };
}
