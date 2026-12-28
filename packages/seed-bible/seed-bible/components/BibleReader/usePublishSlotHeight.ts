import { useCallback, useRef } from "preact/hooks";

/**
 * Ref callback for the slot the inline video player sits in. Publishes the
 * slot's height as `--sb-inline-video-height` on the slot's parent, so the
 * elements laid out around it can make room: the compact Discover panel on
 * desktop sticks just below it, and on a phone the chapter text starts below
 * the player floating over it.
 */
export function usePublishSlotHeight() {
  const cleanupRef = useRef<(() => void) | null>(null);

  return useCallback((slot: HTMLElement | null) => {
    cleanupRef.current?.();
    cleanupRef.current = null;
    const parent = slot?.parentElement;
    if (!slot || !parent || typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver(() => {
      parent.style.setProperty(
        "--sb-inline-video-height",
        `${Math.ceil(slot.getBoundingClientRect().height)}px`
      );
    });
    observer.observe(slot);
    cleanupRef.current = () => {
      observer.disconnect();
      parent.style.removeProperty("--sb-inline-video-height");
    };
  }, []);
}
