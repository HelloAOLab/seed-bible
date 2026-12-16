import type { RefObject } from "preact";
import { useEffect } from "preact/hooks";
import type { TodayManager } from "../../managers/TodayManager";

/**
 * How long scrolling has to stop before the position is saved, for leaving
 * with Back or Forward; every other way out saves it as it leaves. Saving is
 * a history write, which browsers limit, so not one per scroll event.
 */
export const TODAY_SCROLL_SAVE_DELAY_MS = 200;

/**
 * How long a return keeps trying to reach where the user was. Today's cards
 * fill in as their data arrives, so the page may not be that tall at first.
 */
export const TODAY_SCROLL_RESTORE_MS = 3000;

/**
 * Remembers how far down Today is scrolled on its history entry, and brings
 * the user back there when they return to that entry with Back. A fresh
 * visit starts at the top.
 */
export function useTodayScrollMemory(
  ref: RefObject<HTMLElement>,
  today: Pick<
    TodayManager,
    "rememberScrollPosition" | "returnScrollPosition" | "trackScrollPosition"
  >
): void {
  useEffect(() => {
    const element = ref.current;
    if (!element) return;

    let saveTimer: ReturnType<typeof setTimeout> | undefined;
    const onScroll = () => {
      if (!userScrolls) return;
      today.trackScrollPosition(element.scrollTop);
      if (saveTimer !== undefined) clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        saveTimer = undefined;
        today.rememberScrollPosition(element.scrollTop);
      }, TODAY_SCROLL_SAVE_DELAY_MS);
    };

    const target = today.returnScrollPosition();
    let restoring = target !== undefined && target > 0;
    // Until the user scrolls, the spot to keep is the one they came back to,
    // reached or not.
    today.trackScrollPosition(restoring ? target : element.scrollTop);
    // A return moves the page itself, and where it got to isn't where the
    // user was: on a page still too short to reach `target` it stops short,
    // and saving that would make every later Back stop short too. So after a
    // return, only scrolling the user does is saved, from when they take over.
    let userScrolls = !restoring;
    let frame: number | undefined;
    const stopRestoring = () => {
      restoring = false;
      userScrolls = true;
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
    const restoreBy = performance.now() + TODAY_SCROLL_RESTORE_MS;
    const restore = () => {
      frame = undefined;
      if (!restoring || target === undefined) return;
      element.scrollTop = target;
      if (Math.abs(element.scrollTop - target) < 1) {
        // Back where they were, so whatever moves the page from here on
        // (find-in-page, a screen reader) is theirs to save.
        restoring = false;
        userScrolls = true;
        return;
      }
      if (performance.now() > restoreBy) {
        // Stopped short: the spot it's saved at stays, until they take over.
        restoring = false;
        return;
      }
      frame = requestAnimationFrame(restore);
    };
    restore();

    // Any of these means the user has taken over, so a return still under
    // way stops pulling the page.
    element.addEventListener("scroll", onScroll, { passive: true });
    element.addEventListener("pointerdown", stopRestoring, { capture: true });
    element.addEventListener("keydown", stopRestoring, { capture: true });
    element.addEventListener("wheel", stopRestoring, { passive: true });
    element.addEventListener("touchstart", stopRestoring, { passive: true });

    return () => {
      element.removeEventListener("scroll", onScroll);
      element.removeEventListener("pointerdown", stopRestoring, {
        capture: true,
      });
      element.removeEventListener("keydown", stopRestoring, { capture: true });
      element.removeEventListener("wheel", stopRestoring);
      element.removeEventListener("touchstart", stopRestoring);
      stopRestoring();
      // Not saved here: by the time Today closes, the current history entry
      // is already the page it went to, and leaving saved it on the way out.
      if (saveTimer !== undefined) clearTimeout(saveTimer);
      today.trackScrollPosition(undefined);
    };
  }, []);
}
