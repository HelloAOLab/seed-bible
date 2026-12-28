import "./QuietMode.inline.css";
import { useEffect, useLayoutEffect } from "preact/hooks";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import { BOTTOM_REVEAL_MARGIN, isReaderCovered } from "../TabsLayout";
import {
  createApproachDetector,
  msSinceUsed,
  QUIET_SIDEBAR_OPEN_MS,
  quietStage,
  settleQuiet,
  wakeQuiet,
} from "./quietModeState";

const SIDEBAR = ".sb-tabs-sidebar";
const INTERFACE = `${SIDEBAR}, .sb-reader-toolbar, .sb-reader-floating-nav`;
/** Drawn in the reader, so out of sight while Today covers it. */
const READER_INTERFACE =
  ".sb-bible-reader-mobile-header, .sb-bible-reader-translation, .sb-bible-reader-actions, .sb-bible-reader-discover-panel";

const interfaceSelector = (state: SeedBibleState) =>
  state.today.isOpen.value ? INTERFACE : `${INTERFACE}, ${READER_INTERFACE}`;

/** How close to a control, or to the top or bottom of the screen, counts as on it. */
const NEAR_PX = 32;
const TICK_MS = 250;
/** Measured, because hidden controls ignore the mouse and get no events. */
const isNearInterface = (state: SeedBibleState, x: number, y: number) =>
  y <= NEAR_PX ||
  y >= innerHeight - NEAR_PX ||
  [...document.querySelectorAll(interfaceSelector(state))].some((element) => {
    const box = element.getBoundingClientRect();
    return (
      box.width > 0 &&
      x >= box.left - NEAR_PX &&
      x <= box.right + NEAR_PX &&
      y >= box.top - NEAR_PX &&
      y <= box.bottom + NEAR_PX &&
      getComputedStyle(element).visibility !== "hidden"
    );
  });

const isWithinInterface = (state: SeedBibleState, target: EventTarget | null) =>
  target instanceof Element && !!target.closest(interfaceSelector(state));

function createSidebarApproachDetector() {
  const isApproaching = createApproachDetector();
  return (x: number) => {
    const box = document.querySelector(SIDEBAR)?.getBoundingClientRect();
    if (!box) {
      return false;
    }
    const isOnLeft = box.left < innerWidth / 2;
    const distance = isOnLeft ? x - box.right : box.left - x;
    return isApproaching(Math.max(0, distance), Date.now());
  };
}

/**
 * A first visit opens on the welcome page without the sidebar, so the verse has
 * the middle of the whole window. The sidebar arrives once the reader goes
 * somewhere: into the Bible, on the tour, or through the bottom bar. The
 * stylesheet keeps it away until `data-sb-started` is set, from first paint on.
 */
function useStart(state: SeedBibleState) {
  const hasLeftWelcome =
    !state.today.isOpen.value ||
    state.tutorial.running.value ||
    // A link can open Settings, which lives in the sidebar.
    state.sidebar.isSettingsOpen.value;
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (hasLeftWelcome) {
      root.setAttribute("data-sb-started", "");
      return;
    }
    const onClick = ({ target }: MouseEvent) => {
      if (target instanceof Element && target.closest(".sb-reader-toolbar")) {
        root.setAttribute("data-sb-started", "");
      }
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [hasLeftWelcome]);
}

/** Someone new, on the welcome page, needs to see where they can go. The last is an open note or list of answers, which rides on the chapter bar. */
const BUSY =
  '.sb-today-welcome-screen, [role="menu"], [aria-modal="true"], .sb-verse-selected, .sb-verse-toolbar, .sb-scripture-note-sheet-bar + *';

/** Whether the reader is part-way through something the interface is needed for. */
function isBusy(state: SeedBibleState) {
  const tab = state.tabs.tabs.value.find(
    (item) => item.id === state.tabs.selectedTabId.value
  );
  const session = tab?.sharedSession;
  return (
    state.tutorial.running.value ||
    state.tutorial.promptVisible.value ||
    state.selector.isOpen.value ||
    state.sidebar.isSettingsOpen.value ||
    state.sidebar.isMobileOpen.value ||
    state.modals.modals.value.length > 0 ||
    state.app.effectivePanes.value.some(
      (pane) => pane.placement === "fullscreen" && !state.today.isOpen.value
    ) ||
    // On a phone these stop where the bottom bar starts, so without the bar a
    // strip of the reader would show under them.
    (state.app.isMobile.value &&
      !state.today.isOpen.value &&
      !!tab &&
      isReaderCovered(state, tab)) ||
    // The host is waiting for an answer, and the question is in the bars.
    !!session?.incomingComeBackRequest.value ||
    !!session?.audioOffer.value ||
    !!document.querySelector(BUSY)
  );
}

/** Fades the interface away while nobody is using it, so the text stands out. */
export function QuietMode({ state }: { state: SeedBibleState }) {
  const isOn = state.settings.settings.value.quietMode;
  const isCollapsed = state.sidebar.isSidebarCollapsed.value;
  const hidesTranslation =
    state.settings.settings.value.quietModeHidesTranslation;
  useStart(state);

  useEffect(() => {
    if (!isCollapsed) {
      wakeQuiet();
    }
  }, [isCollapsed]);

  useEffect(() => {
    wakeQuiet();
    if (!isOn) {
      return;
    }
    let mouse: { x: number; y: number } | null = null;
    const isApproachingSidebar = createSidebarApproachDetector();
    const scrollTops = new WeakMap<Element, number>();

    const wakeUnderMouse = () => {
      if (mouse && isNearInterface(state, mouse.x, mouse.y)) {
        wakeQuiet();
      }
    };

    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") {
        return;
      }
      mouse = { x: event.clientX, y: event.clientY };
      wakeUnderMouse();
      if (isApproachingSidebar(mouse.x)) {
        wakeQuiet();
      }
    };
    const onPointerLeave = () => {
      mouse = null;
    };
    // Not every browser says on the click itself what made it.
    let pointerType = "";
    const onPointerDown = (event: PointerEvent) => {
      pointerType = event.pointerType;
    };
    // Touch has no hover, so a tap anywhere brings everything back. On the
    // Bible text that's all it does: the verse under the finger would otherwise
    // be selected, and its sheet would cover the bars that were asked for.
    const onClick = (event: MouseEvent) => {
      if (pointerType === "mouse") {
        return;
      }
      if (
        pointerType === "touch" &&
        quietStage.peek() === "hidden" &&
        event.target instanceof Element &&
        event.target.closest(".sb-chapter-content")
      ) {
        event.preventDefault();
        event.stopPropagation();
      }
      wakeQuiet();
    };
    const onFocus = (event: FocusEvent) => {
      if (isWithinInterface(state, event.target)) {
        wakeQuiet();
      }
    };
    // Scrolling back up is how phone readers ask for the controls, and the end
    // of a chapter is where they need the way to the next one.
    const onScroll = (event: Event) => {
      const scroller = event.target;
      // A finger scrolling the sidebar or Discover makes no mouse movement.
      if (isWithinInterface(state, scroller)) {
        wakeQuiet();
        return;
      }
      if (!(scroller instanceof Element) || !state.app.isMobile.value) {
        return;
      }
      const before = scrollTops.get(scroller) ?? scroller.scrollTop;
      scrollTops.set(scroller, scroller.scrollTop);
      const { scrollTop, scrollHeight, clientHeight } = scroller;
      const isAtEnd =
        scrollHeight - scrollTop - clientHeight <= BOTTOM_REVEAL_MARGIN;
      if (scrollTop < before - 4 || (isAtEnd && scrollTop > before)) {
        wakeQuiet();
      }
    };

    const timer = setInterval(() => {
      if (isBusy(state)) {
        wakeQuiet();
        return;
      }
      wakeUnderMouse();
      const focused = document.activeElement;
      if (
        focused?.matches(":focus-visible") &&
        isWithinInterface(state, focused)
      ) {
        wakeQuiet();
      }
      // A fully open sidebar holds everything back, then gets its own wait.
      if (
        !state.app.isMobile.value &&
        !state.sidebar.isSidebarCollapsed.value
      ) {
        if (msSinceUsed() >= QUIET_SIDEBAR_OPEN_MS) {
          state.sidebar.minimizeIdleSidebar();
          wakeQuiet();
        }
        return;
      }
      settleQuiet(state.app.isMobile.value);
    }, TICK_MS);

    document.addEventListener("pointermove", onPointerMove);
    document.documentElement.addEventListener("pointerleave", onPointerLeave);
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("click", onClick, true);
    document.addEventListener("focusin", onFocus);
    document.addEventListener("scroll", onScroll, true);
    return () => {
      clearInterval(timer);
      document.removeEventListener("pointermove", onPointerMove);
      document.documentElement.removeEventListener(
        "pointerleave",
        onPointerLeave
      );
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("scroll", onScroll, true);
    };
  }, [isOn]);

  const stage = quietStage.value;
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-sb-quiet", stage);
    root.toggleAttribute("data-sb-quiet-translation", hidesTranslation);
    return () => {
      root.removeAttribute("data-sb-quiet");
      root.removeAttribute("data-sb-quiet-translation");
    };
  }, [stage, hidesTranslation]);

  return null;
}
