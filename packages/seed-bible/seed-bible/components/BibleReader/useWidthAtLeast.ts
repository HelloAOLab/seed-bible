import { useCallback, useRef, useState } from "preact/hooks";

/**
 * Ref callback plus whether the element it's attached to is at least
 * `minRem` wide (in the page's current rem, so UI scale is accounted for).
 *
 * For layouts that depend on an element's own width rather than the window's:
 * a side pane or a split view narrows the reader without the window changing.
 * The measured element's width must come from its surroundings, not from how
 * its contents are laid out, or switching layouts could flip it back.
 */
export function useWidthAtLeast(
  minRem: number
): [(element: HTMLElement | null) => void, boolean] {
  const [wideEnough, setWideEnough] = useState(false);
  const cleanupRef = useRef<(() => void) | null>(null);

  const ref = useCallback(
    (element: HTMLElement | null) => {
      cleanupRef.current?.();
      cleanupRef.current = null;
      if (!element || typeof ResizeObserver === "undefined") return;

      const measure = () => {
        const rem =
          parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
        setWideEnough(element.getBoundingClientRect().width >= minRem * rem);
      };
      const observer = new ResizeObserver(measure);
      observer.observe(element);
      measure();
      cleanupRef.current = () => observer.disconnect();
    },
    [minRem]
  );

  return [ref, wideEnough];
}
