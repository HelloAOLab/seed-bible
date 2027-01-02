import { useCallback, useRef } from "preact/hooks";
import {
  hasShortcutModifier,
  MOUSE_FOCUS_ATTRIBUTE,
  noteFocusOrigin,
} from "../../app/keyboardNav";

/**
 * What counts as one card: a result card, a verse-range group of notes, or a
 * person, place or event from the Theographic extension.
 */
export const DISCOVER_CARD_SELECTOR =
  ".sb-discover-item, .sb-annotation-group, .sb-theographic-card";

const CONTROL_SELECTOR =
  'a[href], button, input, select, textarea, summary, iframe, [contenteditable="true"], [tabindex]';

/** Where a card's own Enter/Space goes: its main button, if it has one. */
const PRIMARY_CONTROL_SELECTOR =
  ".sb-discover-item-open, .sb-annotation-group-header, .sb-theographic-card-header";

/** Widgets that use the arrow keys themselves; the list leaves them alone. */
const OWN_ARROWS_SELECTOR =
  'input, textarea, select, [contenteditable="true"], [role="menu"], [role="listbox"], [role="slider"], [role="tablist"], [role="dialog"], [role="toolbar"]';

const STASH = "data-sb-dnav-tabindex";

function isTabbable(el: HTMLElement): boolean {
  if (el.hasAttribute("disabled")) return false;
  const tabindex = el.getAttribute("tabindex");
  return tabindex === null || Number(tabindex) >= 0;
}

/**
 * Makes a Discover list one Tab stop. Up/Down (and Home/End) move between
 * cards; Tab then walks only the focused card's own buttons and leaves the
 * list afterwards. Left/Right step through the focused card's own controls.
 * Every other card's controls stay out of the Tab order until that card is
 * reached, and are put back exactly as they were when it is.
 *
 * Works on the rendered DOM so it covers every kind of card (notes, cross
 * references, extension content) without each one knowing about it.
 *
 * Returns the ref for the element that holds the cards.
 */
export function useDiscoverListNav() {
  const cleanupRef = useRef<(() => void) | null>(null);

  return useCallback((container: HTMLElement | null) => {
    cleanupRef.current?.();
    cleanupRef.current = null;
    if (!container) return;

    let current: HTMLElement | null = null;
    let currentIndex = 0;
    // Until focus has been inside the list, the Tab stop is its first card, so
    // cards that load in above the first one aren't skipped by Tab.
    let engaged = false;
    // The card that had focus, kept so focus can be handed on if it's removed.
    let lastFocusedCard: HTMLElement | null = null;
    let lastFocusedIndex = 0;

    const cards = () =>
      Array.from(
        container.querySelectorAll<HTMLElement>(DISCOVER_CARD_SELECTOR)
      ).filter((el) => cardOf(el) === el);

    const controlsOf = (card: HTMLElement) =>
      Array.from(card.querySelectorAll<HTMLElement>(CONTROL_SELECTOR)).filter(
        (el) => el.hasAttribute(STASH) || isTabbable(el)
      );

    const cardOf = (node: EventTarget | null): HTMLElement | null => {
      if (!(node instanceof HTMLElement)) return null;
      const card = node.closest<HTMLElement>(DISCOVER_CARD_SELECTOR);
      if (!card || !container.contains(card)) return null;
      // A card nested in another (a group's own notes) belongs to the outer.
      const outer = card.parentElement?.closest<HTMLElement>(
        DISCOVER_CARD_SELECTOR
      );
      return outer && container.contains(outer) ? outer : card;
    };

    const setControlsTabbable = (card: HTMLElement, tabbable: boolean) => {
      for (const el of controlsOf(card)) {
        if (tabbable) {
          if (!el.hasAttribute(STASH)) continue;
          const original = el.getAttribute(STASH);
          if (original === "none") el.removeAttribute("tabindex");
          else el.setAttribute("tabindex", original ?? "0");
          el.removeAttribute(STASH);
        } else if (!el.hasAttribute(STASH)) {
          el.setAttribute(STASH, el.getAttribute("tabindex") ?? "none");
          el.setAttribute("tabindex", "-1");
        }
      }
    };

    const sync = () => {
      const all = cards();
      if (all.length === 0) {
        current = null;
        return;
      }
      if (!engaged) {
        current = all[0]!;
      } else if (!current || !all.includes(current)) {
        current = all[Math.min(currentIndex, all.length - 1)] ?? all[0]!;
      }
      currentIndex = all.indexOf(current);
      for (const card of all) {
        const isCurrent = card === current;
        card.setAttribute("tabindex", isCurrent ? "0" : "-1");
        setControlsTabbable(card, isCurrent);
      }
    };

    const makeCurrent = (card: HTMLElement) => {
      if (card === current) return;
      current = card;
      sync();
    };

    const focusCard = (card: HTMLElement) => {
      makeCurrent(card);
      card.focus();
    };

    const onFocusIn = (event: FocusEvent) => {
      const card = cardOf(event.target);
      if (!card) return;
      engaged = true;
      makeCurrent(card);
      // A click focuses the card too, but isn't a card the user is working
      // in, so focus isn't handed on from it if it goes away.
      if (!noteFocusOrigin(container, event.target as Element)) return;
      lastFocusedCard = card;
      lastFocusedIndex = cards().indexOf(card);
    };

    const onFocusOut = () => {
      // Removal also blurs; only a card that is still on the page means focus
      // really went elsewhere.
      queueMicrotask(() => {
        if (lastFocusedCard?.isConnected) lastFocusedCard = null;
        // Coming back in with Tab starts at the top again, not at whichever
        // card was left last.
        const active = document.activeElement;
        if (
          engaged &&
          !container.contains(active) &&
          !(active === document.body && lastFocusedCard)
        ) {
          engaged = false;
          currentIndex = 0;
          sync();
        }
      });
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || hasShortcutModifier(event)) return;
      const target = event.target as HTMLElement | null;
      const card = cardOf(target);
      if (!target || !card) return;
      // Only a widget inside the list counts: the list itself may sit in a
      // dialog (the Discover popup is one) that would otherwise match.
      const owner = target.closest(OWN_ARROWS_SELECTOR);
      if (owner && container.contains(owner)) return;

      const onCard = target === card;
      const { key } = event;

      if (onCard && (key === "Enter" || key === " ")) {
        const primary = card.querySelector<HTMLElement>(
          PRIMARY_CONTROL_SELECTOR
        );
        if (primary) {
          event.preventDefault();
          primary.click();
        }
        return;
      }

      if (event.shiftKey) return;

      if (
        key === "ArrowUp" ||
        key === "ArrowDown" ||
        key === "Home" ||
        key === "End"
      ) {
        // A card taller than the view scrolls first, the way the arrows
        // always did, and the key moves on only once its end is showing.
        const view = container.getBoundingClientRect();
        const box = card.getBoundingClientRect();
        const bottom = Math.min(view.bottom, window.innerHeight);
        const top = Math.max(view.top, 0);
        if (key === "ArrowDown" && box.bottom > bottom + 1) return;
        if (key === "ArrowUp" && box.top < top - 1) return;

        // Claimed even at the first and last card, so the page's own arrow
        // shortcuts and scrolling never run from inside the list.
        event.preventDefault();
        const all = cards();
        const index = all.indexOf(card);
        const next =
          key === "Home"
            ? 0
            : key === "End"
              ? all.length - 1
              : index + (key === "ArrowDown" ? 1 : -1);
        const nextCard = all[next];
        if (nextCard && nextCard !== card) focusCard(nextCard);
        return;
      }

      if (key === "ArrowLeft" || key === "ArrowRight") {
        // After a mouse click these still turn the chapter.
        if (container.hasAttribute(MOUSE_FOCUS_ATTRIBUTE)) return;
        event.preventDefault();
        const isRtl = getComputedStyle(container).direction === "rtl";
        const forward = (key === "ArrowRight") !== isRtl;
        // A control hidden until hover can't take focus, so stepping onto it
        // would leave the key doing nothing.
        const stops: HTMLElement[] = [
          card,
          ...controlsOf(card).filter(
            (el) => getComputedStyle(el).visibility !== "hidden"
          ),
        ];
        const index = stops.indexOf(target);
        const next = stops[index + (forward ? 1 : -1)];
        if (next) {
          // Its tabindex may be stashed at -1, which focus() still accepts.
          next.focus();
        }
      }
    };

    const visibleControlsOf = (card: HTMLElement) =>
      controlsOf(card).filter(
        (el) => getComputedStyle(el).visibility !== "hidden"
      );

    // Tab out of the end of a card goes to the next card, and never on to the
    // browser's own toolbar. Where the key goes after a menu closed on it is
    // read from the element that has focus, not the one the key hit.
    const onTabKey = (event: KeyboardEvent) => {
      if (
        event.key !== "Tab" ||
        event.shiftKey ||
        event.defaultPrevented ||
        event.isComposing ||
        hasShortcutModifier(event)
      ) {
        return;
      }
      const active = document.activeElement;
      if (!(active instanceof HTMLElement) || !container.contains(active)) {
        return;
      }
      const card = cardOf(active);
      if (!card) return;
      const stopsAfter = visibleControlsOf(card).some(
        (el) =>
          el !== active &&
          !el.contains(active) &&
          !!(
            active.compareDocumentPosition(el) &
            Node.DOCUMENT_POSITION_FOLLOWING
          )
      );
      if (stopsAfter) return;

      const all = cards();
      const next = all[all.indexOf(card) + 1];
      if (next) {
        event.preventDefault();
        focusCard(next);
        return;
      }
      const somethingFollows = Array.from(
        document.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).some(
        (el) =>
          !container.contains(el) &&
          !!(
            container.compareDocumentPosition(el) &
            Node.DOCUMENT_POSITION_FOLLOWING
          ) &&
          getComputedStyle(el).visibility !== "hidden"
      );
      if (!somethingFollows && all[0]) {
        event.preventDefault();
        focusCard(all[0]);
      }
    };

    const observer =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver(() => {
            const lost =
              lastFocusedCard &&
              !lastFocusedCard.isConnected &&
              (!document.activeElement ||
                document.activeElement === document.body);
            sync();
            if (lost) {
              const all = cards();
              const replacement =
                all[Math.min(lastFocusedIndex, all.length - 1)];
              lastFocusedCard = null;
              if (replacement) focusCard(replacement);
            }
          })
        : null;
    observer?.observe(container, { childList: true, subtree: true });

    container.addEventListener("focusin", onFocusIn);
    container.addEventListener("focusout", onFocusOut);
    container.addEventListener("keydown", onKeyDown);
    document.addEventListener("keydown", onTabKey, true);
    sync();

    cleanupRef.current = () => {
      observer?.disconnect();
      container.removeAttribute(MOUSE_FOCUS_ATTRIBUTE);
      container.removeEventListener("focusin", onFocusIn);
      container.removeEventListener("focusout", onFocusOut);
      container.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("keydown", onTabKey, true);
      for (const card of cards()) {
        card.removeAttribute("tabindex");
        setControlsTabbable(card, true);
      }
    };
  }, []);
}
