import type { MutableRef } from "preact/hooks";
import { useEffect } from "preact/hooks";

/**
 * Lets a horizontally-overflowing element be scrolled with the vertical mouse
 * wheel. Attaches a non-passive `wheel` listener that translates `deltaY` into
 * horizontal scroll towards the row's end, in either reading direction. Once
 * the row can't move any further, the wheel scrolls the page again.
 *
 * @param ref Ref to the scrollable container.
 */
export const useHorizontalScroll = (ref: MutableRef<HTMLElement | null>) => {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const handleWheel = (e: WheelEvent) => {
      // A mostly sideways swipe already scrolls the row by itself.
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;

      const towardsEnd = getComputedStyle(el).direction === "rtl" ? -1 : 1;
      const before = el.scrollLeft;
      // "instant" overrides a row's own `scroll-behavior: smooth`, under which
      // `scrollLeft` wouldn't have changed yet.
      el.scrollBy({ left: e.deltaY * towardsEnd, behavior: "instant" });
      if (el.scrollLeft !== before) e.preventDefault();
    };

    el.addEventListener("wheel", handleWheel, { passive: false });

    return () => {
      el.removeEventListener("wheel", handleWheel);
    };
  }, [ref]);
};

export type UseHorizontalScroll = typeof useHorizontalScroll;
