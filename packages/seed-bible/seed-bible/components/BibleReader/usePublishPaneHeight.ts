import { useCallback, useRef } from "preact/hooks";
import { findScrollContainer } from "./readerViewport";

/**
 * Ref callback for the inline video player's slot beside the text. Publishes
 * two heights on the reader, in px:
 *
 * - `--sb-reader-pane-height`: how tall the part of the reader's pane that's
 *   on screen is, so the player can be sized to leave room under it. The
 *   window's height isn't enough: a stacked split view gives each pane about
 *   half of it.
 * - `--sb-side-column-max-height`: how much of that the column holding the
 *   player can fill while it stays pinned to the top of the pane. Near the
 *   end of the chapter that's less: the column can't reach past the end of
 *   the row it's in, so it ends where the text does instead of being pushed
 *   up off the top of the pane.
 */
export function usePublishPaneHeight() {
  const cleanupRef = useRef<(() => void) | null>(null);

  return useCallback((element: HTMLElement | null) => {
    cleanupRef.current?.();
    cleanupRef.current = null;
    const reader = element?.closest<HTMLElement>(".sb-bible-reader");
    const row = element?.closest<HTMLElement>(".sb-bible-reader-content");
    if (!element || !reader || !row || typeof ResizeObserver === "undefined") {
      return;
    }

    const scroller = findScrollContainer(reader);
    let frame = 0;
    // Scrolling re-measures every frame, and writing a custom property
    // restyles the reader, so only write values that changed.
    const setPx = (name: string, px: number) => {
      const value = `${Math.floor(Math.max(px, 0))}px`;
      if (reader.style.getPropertyValue(name) !== value) {
        reader.style.setProperty(name, value);
      }
    };
    const measure = () => {
      const rect = scroller?.getBoundingClientRect();
      const top = rect ? Math.max(rect.top, 0) : 0;
      const bottom = rect
        ? Math.min(rect.bottom, window.innerHeight)
        : window.innerHeight;
      setPx("--sb-reader-pane-height", bottom - top);
      setPx(
        "--sb-side-column-max-height",
        Math.min(bottom, row.getBoundingClientRect().bottom) - top
      );
    };
    const scheduleMeasure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };

    measure();
    const observer = new ResizeObserver(scheduleMeasure);
    if (scroller) observer.observe(scroller);
    observer.observe(row);
    const scrollTarget: HTMLElement | Window = scroller ?? window;
    scrollTarget.addEventListener("scroll", scheduleMeasure, { passive: true });
    window.addEventListener("resize", scheduleMeasure);
    cleanupRef.current = () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      scrollTarget.removeEventListener("scroll", scheduleMeasure);
      window.removeEventListener("resize", scheduleMeasure);
      reader.style.removeProperty("--sb-reader-pane-height");
      reader.style.removeProperty("--sb-side-column-max-height");
    };
  }, []);
}
