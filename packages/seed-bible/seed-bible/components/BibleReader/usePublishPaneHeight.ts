import { useCallback, useRef } from "preact/hooks";
import { findScrollContainer } from "./readerViewport";

/**
 * Ref callback for an element inside the reader. Publishes how tall the part
 * of the reader's pane that's on screen is, as `--sb-reader-pane-height` on
 * the reader, so the inline video player beside the text can be sized to
 * leave room under it. The window's height isn't enough: a stacked split
 * view gives each pane about half of it.
 */
export function usePublishPaneHeight() {
  const cleanupRef = useRef<(() => void) | null>(null);

  return useCallback((element: HTMLElement | null) => {
    cleanupRef.current?.();
    cleanupRef.current = null;
    const reader = element?.closest<HTMLElement>(".sb-bible-reader");
    if (!element || !reader || typeof ResizeObserver === "undefined") return;

    const scroller = findScrollContainer(reader);
    const measure = () => {
      const rect = scroller?.getBoundingClientRect();
      const top = rect ? Math.max(rect.top, 0) : 0;
      const bottom = rect
        ? Math.min(rect.bottom, window.innerHeight)
        : window.innerHeight;
      const value = `${Math.floor(Math.max(bottom - top, 0))}px`;
      if (reader.style.getPropertyValue("--sb-reader-pane-height") !== value) {
        reader.style.setProperty("--sb-reader-pane-height", value);
      }
    };

    measure();
    const observer = new ResizeObserver(measure);
    if (scroller) observer.observe(scroller);
    window.addEventListener("resize", measure);
    cleanupRef.current = () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
      reader.style.removeProperty("--sb-reader-pane-height");
    };
  }, []);
}
