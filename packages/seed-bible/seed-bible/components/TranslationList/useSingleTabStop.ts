import { useEffect } from "preact/hooks";

/** Everything in the list that takes focus: headings, row buttons, load more. */
export const LIST_CONTROL_SELECTOR = [
  ".sb-translation-list-language",
  ".translation-option-row :is(button, a[href], [role='button']):not([disabled])",
  ".sb-translation-list-load-more",
].join(", ");

type ElementRef = { current: HTMLElement | null };

/**
 * Makes the whole list one Tab stop: a single control keeps `tabindex=0`
 * and the rest get `-1`, so Tab goes from the list to whatever follows it
 * (the custom translations) and the arrow keys do the moving inside.
 *
 * The stop is whichever control last had focus, else the chosen translation,
 * else the first control. Rows come and go as groups open and the list grows,
 * and row actions are rendered by the caller, so this watches the DOM instead
 * of asking each control to cooperate.
 */
export function useSingleTabStop(listRef: ElementRef, active: boolean): void {
  useEffect(() => {
    const list = listRef.current;
    if (!active || !list) return;
    let remembered: HTMLElement | null = null;

    const apply = () => {
      const controls = Array.from(
        list.querySelectorAll<HTMLElement>(LIST_CONTROL_SELECTOR)
      );
      if (controls.length === 0) return;
      const stop =
        (remembered && controls.includes(remembered) ? remembered : null) ??
        list.querySelector<HTMLElement>(
          ".sb-translation-pick[aria-pressed='true']"
        ) ??
        controls[0]!;
      for (const control of controls) {
        const value = control === stop ? "0" : "-1";
        if (control.getAttribute("tabindex") !== value) {
          control.setAttribute("tabindex", value);
        }
      }
    };

    const onFocusIn = (event: FocusEvent) => {
      const target = event.target as HTMLElement;
      if (target.matches(LIST_CONTROL_SELECTOR)) {
        remembered = target;
        apply();
      }
    };

    apply();
    // Only structure changes are watched, not the tabindex attributes set above.
    const observer = new MutationObserver(apply);
    observer.observe(list, { childList: true, subtree: true });
    list.addEventListener("focusin", onFocusIn);
    return () => {
      observer.disconnect();
      list.removeEventListener("focusin", onFocusIn);
    };
  }, [listRef, active]);
}
