import { useEffect, useRef } from "preact/hooks";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";

/** How long the mouse rests on the rail before it opens, so crossing it on the way elsewhere doesn't. */
const OPEN_DELAY_MS = 120;
/** How long the mouse can be off the sidebar before it closes, so slipping off its edge doesn't. */
const CLOSE_DELAY_MS = 300;
/** The same after a tip closes: its button may be off the sidebar, and the reader needs time to reach what it pointed at. */
const CLOSE_AFTER_TIP_DELAY_MS = 3000;

/**
 * Whether something in the sidebar is still in use with the mouse off it: a
 * menu it opened (menus draw into `document.body`, outside the sidebar), or a
 * text box being typed in.
 */
function isInUse(sidebar: HTMLElement): boolean {
  if (sidebar.querySelector('[aria-haspopup][aria-expanded="true"]')) {
    return true;
  }
  const focused = document.activeElement;
  return (
    focused !== null &&
    sidebar.contains(focused) &&
    focused.matches("input, textarea")
  );
}

/**
 * Opens the collapsed sidebar over the reader while the mouse is on it. Only
 * for a mouse: a finger or the keyboard uses the dock button. Spread the
 * result on the sidebar's element.
 */
export function useSidebarPeek(state: SeedBibleState) {
  const { app, sidebar, tutorial } = state;
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const cancel = () => clearTimeout(timer.current);

  useEffect(
    () => () => {
      cancel();
      sidebar.setSidebarPeeking(false);
    },
    []
  );

  const closeSoon = (
    element: HTMLElement,
    delay = CLOSE_DELAY_MS,
    tipWasUp = false
  ) => {
    cancel();
    timer.current = setTimeout(() => {
      // Nothing reports the end of every use, so look again shortly.
      if (tutorial.running.peek()) {
        closeSoon(element, CLOSE_DELAY_MS, true);
      } else if (tipWasUp) {
        closeSoon(element, CLOSE_AFTER_TIP_DELAY_MS);
      } else if (isInUse(element)) {
        closeSoon(element);
      } else {
        sidebar.setSidebarPeeking(false);
      }
    }, delay);
  };

  const open = () => {
    if (sidebar.isSidebarPeeking.peek()) return;
    sidebar.setSidebarPeeking(true);
    // Not while settings fill the sidebar and hide the button, nor on top of
    // the card offering the introduction tour.
    if (
      sidebar.recordHoverOpen() &&
      !sidebar.isSettingsOpen.peek() &&
      !tutorial.promptVisible.peek()
    ) {
      tutorial.startContextual("dock-sidebar");
    }
  };

  return {
    onPointerEnter: (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      cancel();
      // A pressed button is a drag passing through, such as a text selection.
      if (event.buttons !== 0 || app.isMobile.peek()) return;
      timer.current = setTimeout(open, OPEN_DELAY_MS);
    },
    onPointerLeave: (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      cancel();
      if (sidebar.isSidebarPeeking.peek()) {
        closeSoon(event.currentTarget as HTMLElement);
      }
    },
    // A press on the rail is for what's there now. Opening under it would
    // swap the button out before the click lands.
    onPointerDown: () => {
      if (!sidebar.isSidebarPeeking.peek()) cancel();
    },
  };
}
