import { useEffect } from "preact/hooks";
import type { RefObject } from "preact";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** How long to wait for a screen that is still loading to offer a control. */
const GIVE_UP_MS = 3000;

// Only a keyboard user needs focus handed on. After a click, Safari never
// focused the button in the first place, and a focus ring appearing on a
// control nobody tabbed to would only be noise.
let keyboardLastUsed = false;
let listening = false;
function trackInputKind() {
  if (listening || typeof document === "undefined") return;
  listening = true;
  document.addEventListener("keydown", () => (keyboardLastUsed = true), true);
  for (const type of ["pointerdown", "mousedown", "touchstart"]) {
    document.addEventListener(type, () => (keyboardLastUsed = false), true);
  }
}

function focusIsLost(): boolean {
  const active = document.activeElement;
  return (
    !active || active === document.body || active === document.documentElement
  );
}

function firstFocusable(scope: HTMLElement): HTMLElement | null {
  for (const el of scope.querySelectorAll<HTMLElement>(FOCUSABLE)) {
    if (!el.closest("[hidden], [inert]")) return el;
  }
  return null;
}

/**
 * When what you changes (a screen opens, or swaps for another) removes the
 * control that had focus, the browser drops focus on the page, and the next
 * Tab lands in the browser's own toolbar. This moves focus to the first
 * control inside `scopeRef` instead, waiting for it if the screen is still
 * loading. It does nothing when focus is already somewhere real, and gives up
 * as soon as the user focuses something themselves.
 *
 * Only acts when the keyboard was the last thing used. Runs on mount and
 * whenever `key` changes.
 */
export function useRestoreLostFocus(
  scopeRef: RefObject<HTMLElement>,
  key: unknown
) {
  useEffect(() => {
    const scope = scopeRef.current;
    if (!scope || !keyboardLastUsed || !focusIsLost()) return;

    let observer: MutationObserver | null = null;
    let timer = 0;
    const stop = () => {
      observer?.disconnect();
      window.clearTimeout(timer);
      document.removeEventListener("focusin", stop);
    };
    const attempt = () => {
      if (!focusIsLost()) {
        stop();
        return;
      }
      const target = firstFocusable(scope);
      if (!target) return;
      stop();
      target.focus();
    };

    attempt();
    if (!focusIsLost()) return;

    observer = new MutationObserver(attempt);
    observer.observe(scope, { childList: true, subtree: true });
    document.addEventListener("focusin", stop);
    timer = window.setTimeout(stop, GIVE_UP_MS);
    return stop;
  }, [key]);
}

// Listen from module load, so the keypress that opens the first screen counts.
trackInputKind();
