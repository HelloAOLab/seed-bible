import { useCallback, useRef, useState } from "preact/hooks";

/**
 * Ref callback plus whether the element it's attached to is given at least
 * `minRem` of width for its contents (in the page's current rem, so UI scale
 * is accounted for): its parent's width, less the parent's padding and the
 * element's own.
 *
 * For layouts that depend on the room a component has rather than the
 * window's width: a side pane or a split view narrows the reader without the
 * window changing. It measures the room given rather than the element's own
 * width because the element may shrink to fit what's in it (the reader does,
 * with Discover below the text), and then choosing a narrower layout would
 * keep it narrow for good.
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
      const parent = element?.parentElement;
      if (!element || !parent || typeof ResizeObserver === "undefined") return;

      const measure = () => {
        const px = (value: string) => parseFloat(value) || 0;
        const rem =
          px(getComputedStyle(document.documentElement).fontSize) || 16;
        const parentStyle = getComputedStyle(parent);
        const ownStyle = getComputedStyle(element);
        const room =
          parent.clientWidth -
          px(parentStyle.paddingLeft) -
          px(parentStyle.paddingRight) -
          px(ownStyle.paddingLeft) -
          px(ownStyle.paddingRight);
        setWideEnough(room >= minRem * rem);
      };
      const observer = new ResizeObserver(measure);
      observer.observe(parent);
      measure();
      cleanupRef.current = () => observer.disconnect();
    },
    [minRem]
  );

  return [ref, wideEnough];
}
