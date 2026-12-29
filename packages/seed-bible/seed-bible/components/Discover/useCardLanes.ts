import { useCallback, useRef } from "preact/hooks";

/** The cards laid out in lanes: a section's cards, or its groups of notes. */
const LANE_ITEMS =
  ".sb-dcp-sections > * > .sb-discover-list > *, .sb-annotation-groups > *";

/** The height of a lane's rows; matches `DiscoverContentPanel.css`. */
const LANE_ROW_PX = 4;

/**
 * The least space below a card, and below a group of notes: the same as
 * between them in a single column.
 */
const CARD_GAP_PX = 4;
const NOTES_GAP_PX = 8;

/**
 * Stacks the Discover popup's cards in two lanes that don't depend on each
 * other, so opening a card pushes down only the cards below it on its own
 * side. Plain grid rows would leave a hole beside the open card, and CSS
 * columns would move cards from one side to the other.
 *
 * `DiscoverContentPanel.css` gives a two-lane list short rows and sends its
 * cards left and right in turn; this tells each card how many of those rows it
 * takes up. Every card gets the count, since whether its list has lanes also
 * depends on the sections around it. Elsewhere the count has no effect.
 *
 * Returns the ref for the element that holds the sections.
 */
export function useCardLanes() {
  const cleanupRef = useRef<(() => void) | null>(null);

  return useCallback((container: HTMLElement | null) => {
    cleanupRef.current?.();
    cleanupRef.current = null;
    if (!container || typeof ResizeObserver === "undefined") return;

    const measure = (items: readonly HTMLElement[]) => {
      const heights = items.map((item) => item.getBoundingClientRect().height);
      items.forEach((item, index) => {
        const gap = item.classList.contains("sb-annotation-group")
          ? NOTES_GAP_PX
          : CARD_GAP_PX;
        const span = `span ${Math.ceil((heights[index]! + gap) / LANE_ROW_PX)}`;
        if (item.style.gridRowEnd !== span) item.style.gridRowEnd = span;
      });
    };

    const observed = new Set<HTMLElement>();
    const resizeObserver = new ResizeObserver((entries) =>
      measure(entries.map((entry) => entry.target as HTMLElement))
    );
    const syncItems = () => {
      const items = Array.from(
        container.querySelectorAll<HTMLElement>(LANE_ITEMS)
      );
      const current = new Set(items);
      for (const item of observed) {
        if (current.has(item)) continue;
        resizeObserver.unobserve(item);
        observed.delete(item);
      }
      const added = items.filter((item) => !observed.has(item));
      for (const item of added) {
        observed.add(item);
        resizeObserver.observe(item);
      }
      measure(added);
    };

    // Sections re-render on their own as results and notes arrive.
    const mutationObserver = new MutationObserver(syncItems);
    mutationObserver.observe(container, { childList: true, subtree: true });
    syncItems();

    cleanupRef.current = () => {
      mutationObserver.disconnect();
      resizeObserver.disconnect();
    };
  }, []);
}
