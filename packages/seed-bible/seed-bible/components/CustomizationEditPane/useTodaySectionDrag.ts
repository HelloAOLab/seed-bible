import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { RefObject } from "preact";
import {
  CHURCH_GROUP_ID,
  flattenTodayLayout,
  isChurchTodayGroup,
  isInsideGroup,
  todaySectionId,
  type TodayLayout,
  type TodayLayoutSlot,
} from "../../managers/todayLayout";

/** The element of each slot carries this, so a drag can measure the screen. */
export const DRAG_ID_ATTRIBUTE = "data-today-drag-id";
export const GROUP_START_DRAG_ID = `${CHURCH_GROUP_ID}:start`;
export const GROUP_END_DRAG_ID = `${CHURCH_GROUP_ID}:end`;

/** How far a mouse moves with its button down before it's a drag, not a click. */
const DRAG_THRESHOLD_PX = 5;
/** How long a finger rests on a section before it picks it up, so a swipe still scrolls. */
const LONG_PRESS_MS = 300;
/** How far a finger can wander during that wait before it counts as a scroll. */
const LONG_PRESS_SLOP_PX = 8;
/** Near this close to the top or bottom of the scrolling pane, a drag scrolls it. */
const AUTO_SCROLL_EDGE_PX = 56;
/** Wider for a finger, which can't reach the screen's very edge and covers what's under it. */
const AUTO_SCROLL_EDGE_TOUCH_PX = 96;
const AUTO_SCROLL_MAX_STEP_PX = 14;

export interface TodaySectionDrag {
  id: string;
  /** Where it would land: an index into the layout without it. */
  target: number;
  /** The grabbed section's size and where it started, for the copy that follows the pointer. */
  height: number;
  width: number;
  left: number;
  top: number;
}

interface Pending {
  id: string;
  pointerId: number;
  pointerType: string;
  startX: number;
  startY: number;
  element: HTMLElement;
  timer: number;
}

interface Active {
  id: string;
  pointerId: number;
  /** From the pointer to the top of the section, so it stays where it was grabbed. */
  grabOffset: number;
  height: number;
  width: number;
  left: number;
  /**
   * Each other slot's middle, measured from the top of the canvas as the
   * screen would be with the grabbed section taken out. Measured once, so
   * the landing spot opening up doesn't move what's being aimed at.
   */
  middles: number[];
  slots: TodayLayoutSlot[];
  movesBuiltIn: boolean;
  target: number;
  lastClientY: number;
  /** What scrolls when the section is held near its top or bottom. */
  scroller: HTMLElement | null;
  edge: number;
}

function slotDragId(slot: TodayLayoutSlot): string {
  switch (slot.kind) {
    case "groupStart":
      return GROUP_START_DRAG_ID;
    case "groupEnd":
      return GROUP_END_DRAG_ID;
    default:
      return todaySectionId(slot.section);
  }
}

function findDragElement(
  root: HTMLElement | null,
  id: string
): HTMLElement | undefined {
  return Array.from(
    root?.querySelectorAll<HTMLElement>(`[${DRAG_ID_ATTRIBUTE}]`) ?? []
  ).find((element) => element.getAttribute(DRAG_ID_ATTRIBUTE) === id);
}

function findScrollParent(element: HTMLElement): HTMLElement | null {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if (
      (overflowY === "auto" || overflowY === "scroll") &&
      node.scrollHeight > node.clientHeight
    ) {
      return node;
    }
  }
  return (document.scrollingElement as HTMLElement | null) ?? null;
}

const claimedPresses = new WeakSet<Event>();

/**
 * The click that ends a drag lands on whatever is under the pointer, which
 * isn't what was dragged; it's swallowed so it picks nothing.
 */
function swallowClick(event: MouseEvent) {
  event.stopPropagation();
  event.preventDefault();
}

/**
 * The part of `scroller` that's on screen: on a phone the browser's own bars
 * and the keyboard can cover its ends, which then can't be reached.
 */
function visibleBox(scroller: HTMLElement): { top: number; bottom: number } {
  const viewport = window.visualViewport;
  const screenTop = viewport?.offsetTop ?? 0;
  const screenBottom = screenTop + (viewport?.height ?? window.innerHeight);
  if (scroller === document.scrollingElement) {
    return { top: screenTop, bottom: screenBottom };
  }
  const box = scroller.getBoundingClientRect();
  return {
    top: Math.max(box.top, screenTop),
    bottom: Math.min(box.bottom, screenBottom),
  };
}

function prefersReducedMotion(): boolean {
  return (
    typeof matchMedia === "function" &&
    matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Drag-to-reorder for the Today editor's sections, which differ in height and
 * sit around (and inside) the church group, so the shared `useDragReorder`'s
 * equal rows don't fit. A section is grabbed anywhere on it: with a mouse
 * once it moves a little (a click still picks it), with a finger after a
 * short hold (a swipe still scrolls). While it's held, a copy follows the
 * pointer, the layout is drawn as it would be with the section dropped where
 * it's aimed, and the sections it passes slide out of its way.
 *
 * Like `useDragReorder`, the drag's own state is in refs and its listeners
 * are on `window`, as the pointer leaves the section it grabbed.
 */
export function useTodaySectionDrag(options: {
  layout: TodayLayout;
  canvasRef: RefObject<HTMLElement>;
  onDrop: (id: string, index: number) => void;
}) {
  const { canvasRef } = options;
  const layoutRef = useRef(options.layout);
  layoutRef.current = options.layout;
  const onDropRef = useRef(options.onDrop);
  onDropRef.current = options.onDrop;

  const pending = useRef<Pending | null>(null);
  const active = useRef<Active | null>(null);
  const [drag, setDrag] = useState<TodaySectionDrag | null>(null);
  /** The copy that follows the pointer, moved directly rather than re-rendered. */
  const floatingRef = useRef<HTMLDivElement>(null);
  /** Where each slot was last drawn, to slide it from there to its new place. */
  const lastTops = useRef<Map<string, number> | null>(null);

  /**
   * Where the canvas is on screen, and how much it's scaled there (the
   * editor zooms it out on a wide screen). Positions written back into the
   * canvas are in its own unscaled pixels, so screen distances are divided
   * by `scale` first.
   */
  const canvasBox = (): { top: number; left: number; scale: number } => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return { top: 0, left: 0, scale: 1 };
    }
    const rect = canvas.getBoundingClientRect();
    return {
      top: rect.top,
      left: rect.left,
      scale: canvas.offsetWidth > 0 ? rect.width / canvas.offsetWidth : 1,
    };
  };

  const measureTops = (): Map<string, number> => {
    const tops = new Map<string, number>();
    const canvas = canvasRef.current;
    if (!canvas) {
      return tops;
    }
    const { top: origin, scale } = canvasBox();
    for (const element of canvas.querySelectorAll<HTMLElement>(
      `[${DRAG_ID_ATTRIBUTE}]`
    )) {
      // Where it sits, not where a slide still running has it.
      element.style.transition = "";
      element.style.transform = "";
      tops.set(
        element.getAttribute(DRAG_ID_ATTRIBUTE)!,
        (element.getBoundingClientRect().top - origin) / scale
      );
    }
    return tops;
  };

  const aim = (clientY: number) => {
    const state = active.current;
    if (!state) {
      return;
    }
    state.lastClientY = clientY;
    const { top: origin, scale } = canvasBox();
    const top = (clientY - origin) / scale - state.grabOffset;
    const middle = top + state.height / 2;
    let target = state.middles.filter((m) => m < middle).length;
    if (state.movesBuiltIn && isInsideGroup(state.slots, target)) {
      // Built-in sections pass over the church group whole.
      const start = state.slots.findIndex((s) => s.kind === "groupStart");
      const end = state.slots.findIndex((s) => s.kind === "groupEnd");
      target =
        middle < (state.middles[start]! + state.middles[end]!) / 2
          ? start
          : end + 1;
    }
    if (floatingRef.current) {
      floatingRef.current.style.top = `${top}px`;
    }
    if (target !== state.target) {
      state.target = target;
      setDrag((previous) => (previous ? { ...previous, target } : previous));
    }
  };

  const begin = (state: Pending) => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }
    // What the held thing moves among, in page order. The church group moves
    // whole, among the sections outside it; a section moves among every
    // slot, the group's edges included.
    const movesGroup = state.id === CHURCH_GROUP_ID;
    const all = flattenTodayLayout(layoutRef.current);
    const ids = movesGroup
      ? layoutRef.current.map((entry) =>
          isChurchTodayGroup(entry) ? CHURCH_GROUP_ID : todaySectionId(entry)
        )
      : all.map(slotDragId);
    const from = ids.indexOf(state.id);
    if (from < 0) {
      return;
    }
    const origin = canvasBox();
    const { scale } = origin;
    const rect = state.element.getBoundingClientRect();
    const box = {
      top: (rect.top - origin.top) / scale,
      left: (rect.left - origin.left) / scale,
      width: rect.width / scale,
      height: rect.height / scale,
    };
    const tops = measureTops();
    // How much everything below closes up when the held thing is taken out:
    // its height and the gap after it.
    const after = ids[from + 1];
    const afterTop = after !== undefined ? tops.get(after) : undefined;
    const ownTop = box.top;
    const collapse = afterTop !== undefined ? afterTop - ownTop : box.height;
    const middles = ids
      .filter((_, i) => i !== from)
      .map((id) => {
        const element = findDragElement(canvas, id);
        const slotRect = element?.getBoundingClientRect();
        const top = ((slotRect?.top ?? origin.top) - origin.top) / scale;
        const middle = top + (slotRect?.height ?? 0) / scale / 2;
        return top > ownTop ? middle - collapse : middle;
      });
    active.current = {
      id: state.id,
      pointerId: state.pointerId,
      grabOffset: (state.startY - origin.top) / scale - box.top,
      height: box.height,
      width: box.width,
      left: box.left,
      middles,
      slots: movesGroup ? [] : all.filter((_, i) => i !== from),
      movesBuiltIn: !movesGroup && all[from]!.kind === "personal",
      target: from,
      lastClientY: state.startY,
      scroller: findScrollParent(state.element),
      edge:
        state.pointerType === "touch"
          ? AUTO_SCROLL_EDGE_TOUCH_PX
          : AUTO_SCROLL_EDGE_PX,
    };
    lastTops.current = tops;
    document.body.classList.add("sb-today-editor-dragging");
    setDrag({
      id: state.id,
      target: from,
      height: box.height,
      width: box.width,
      left: box.left,
      top: ownTop,
    });
  };

  const cancelPending = () => {
    if (pending.current) {
      clearTimeout(pending.current.timer);
      pending.current = null;
    }
  };

  useEffect(() => {
    let frame = 0;

    // Scrolls the pane while a held section is near its top or bottom edge,
    // faster the closer it gets, for as long as it's held there.
    const autoScroll = () => {
      frame = 0;
      const state = active.current;
      const scroller = state?.scroller;
      if (!state || !scroller) {
        return;
      }
      const box = visibleBox(scroller);
      const y = state.lastClientY;
      const { edge } = state;
      let step = 0;
      if (y < box.top + edge) {
        step = -Math.ceil(
          Math.min(1, (box.top + edge - y) / edge) * AUTO_SCROLL_MAX_STEP_PX
        );
      } else if (y > box.bottom - edge) {
        step = Math.ceil(
          Math.min(1, (y - (box.bottom - edge)) / edge) *
            AUTO_SCROLL_MAX_STEP_PX
        );
      }
      if (step !== 0) {
        const before = scroller.scrollTop;
        scroller.scrollTop += step;
        if (scroller.scrollTop !== before) {
          aim(y);
          frame = requestAnimationFrame(autoScroll);
        }
      }
    };

    const onPointerMove = (event: PointerEvent) => {
      const waiting = pending.current;
      if (waiting && waiting.pointerId === event.pointerId) {
        const distance = Math.hypot(
          event.clientX - waiting.startX,
          event.clientY - waiting.startY
        );
        if (waiting.pointerType === "touch") {
          if (distance > LONG_PRESS_SLOP_PX) {
            cancelPending();
          }
        } else if (distance > DRAG_THRESHOLD_PX) {
          cancelPending();
          begin(waiting);
        }
      }
      const state = active.current;
      if (!state || state.pointerId !== event.pointerId) {
        return;
      }
      event.preventDefault();
      aim(event.clientY);
      if (!frame) {
        frame = requestAnimationFrame(autoScroll);
      }
    };

    // Once a finger has picked a section up, the page mustn't scroll under it.
    const onTouchMove = (event: TouchEvent) => {
      if (active.current) {
        event.preventDefault();
      }
    };

    const end = (event: PointerEvent) => {
      if (pending.current?.pointerId === event.pointerId) {
        cancelPending();
      }
      const state = active.current;
      if (!state || state.pointerId !== event.pointerId) {
        return;
      }
      active.current = null;
      cancelAnimationFrame(frame);
      frame = 0;
      document.body.classList.remove("sb-today-editor-dragging");
      setDrag(null);
      if (event.type === "pointerup") {
        window.addEventListener("click", swallowClick, {
          capture: true,
          once: true,
        });
        // Not every drag ends in a click (the pointer left the window); the
        // next press clears it too, should this not have run by then.
        setTimeout(
          () => window.removeEventListener("click", swallowClick, true),
          0
        );
        onDropRef.current(state.id, state.target);
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && active.current) {
        // Puts the section back where it was.
        active.current = null;
        document.body.classList.remove("sb-today-editor-dragging");
        setDrag(null);
      }
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    window.addEventListener("touchmove", onTouchMove, { passive: false });
    window.addEventListener("keydown", onKeyDown);
    return () => {
      cancelPending();
      cancelAnimationFrame(frame);
      document.body.classList.remove("sb-today-editor-dragging");
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  // Slides each section from where it was drawn to where it's drawn now, so
  // the others visibly move out of the held section's way.
  useLayoutEffect(() => {
    const previous = lastTops.current;
    if (!previous) {
      return;
    }
    const now = measureTops();
    if (drag) {
      const canvas = canvasRef.current;
      const animate = !prefersReducedMotion();
      for (const [id, top] of now) {
        const before = previous.get(id);
        if (!animate || before === undefined || before === top) {
          continue;
        }
        const element = findDragElement(canvas, id);
        if (!element) {
          continue;
        }
        element.style.transform = `translateY(${before - top}px)`;
        // Lays it out where it was before letting it slide.
        void element.offsetHeight;
        element.style.transition = "transform var(--sb-duration-fast) ease";
        element.style.transform = "";
      }
      lastTops.current = now;
    } else {
      lastTops.current = null;
    }
  });

  const onPointerDown = (id: string, event: PointerEvent) => {
    // A press on a section inside the church group reaches the group too,
    // after the section has claimed it.
    if (event.button !== 0 || active.current || claimedPresses.has(event)) {
      return;
    }
    claimedPresses.add(event);
    window.removeEventListener("click", swallowClick, true);
    // A button inside (a hidden section's Show) keeps its own click.
    if ((event.target as Element | null)?.closest("button")) {
      return;
    }
    cancelPending();
    const element = event.currentTarget as HTMLElement;
    const waiting: Pending = {
      id,
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      startX: event.clientX,
      startY: event.clientY,
      element,
      timer: 0,
    };
    if (event.pointerType === "touch") {
      waiting.timer = window.setTimeout(() => {
        if (pending.current === waiting) {
          pending.current = null;
          begin(waiting);
        }
      }, LONG_PRESS_MS);
    }
    pending.current = waiting;
  };

  return { drag, floatingRef, onPointerDown };
}
