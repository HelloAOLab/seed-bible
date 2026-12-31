import "./Tutorial.css";
import { useSignal } from "@preact/signals";
import { useI18n } from "../../i18n/I18nManager";
import type {
  TutorialManager,
  TutorialPlacement,
  TutorialStep,
} from "../../managers/TutorialManager";
import { useEffect, useId, useLayoutEffect, useRef } from "preact/hooks";
import { useModalLayer } from "../useModalFocus";

// The picker and the page mount separate tips. Pass the requested action
// across that boundary once, scoped to the tour that initiated the move.
const pendingAction = new WeakMap<TutorialManager, "back" | "next">();

export function useTutorialFocus(
  tutorial: TutorialManager | undefined,
  step: TutorialStep | null,
  popover: { current: HTMLDivElement | null }
) {
  const initialFocus = useRef<HTMLElement | null>(null);
  // Resolve the new button before useModalLayer opens the dialog.
  useLayoutEffect(() => {
    const card = popover.current;
    const alreadyOpen = !!initialFocus.current;
    initialFocus.current = card;
    if (!tutorial || !step || !card) return;
    const action = pendingAction.get(tutorial);
    if (!action) return;
    pendingAction.delete(tutorial);
    const button =
      card.querySelector<HTMLButtonElement>(".sb-tour-btn-" + action) ??
      card.querySelector<HTMLButtonElement>(".sb-tour-btn-next");
    if (!button) return;
    initialFocus.current = button;
    // Back disappears on the first step even if the dialog stayed open.
    if (alreadyOpen) button.focus();
  }, [tutorial, step, popover]);
  return initialFocus;
}

export interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

const POPOVER_WIDTH = 300;
// Distance between the popover and the element it spotlights. Kept generous so
// the popover sits clearly off the target (with breathing room) rather than
// hugging it — important when the target is pinned to a screen edge (e.g. the
// bottom floating nav) and the popover would otherwise crowd it.
const GAP = 42;

/**
 * Guided coachmark tour overlay. Spotlights the current step's target element
 * (resolved from a live CSS selector) and shows a popover with prev/next/skip.
 * Re-measures on resize, scroll, and step changes. If a step's target isn't on
 * screen, the popover is centered with no spotlight.
 */
export function Tutorial({
  tutorial,
  className = "",
  groupFilter,
}: {
  tutorial: TutorialManager;
  className?: string;
  /**
   * Limits which steps this instance renders. Selector-group steps are drawn by
   * the selector itself (it owns the elements they spotlight); this instance
   * renders the rest.
   */
  groupFilter?: "selector" | "non-selector";
}) {
  const running = tutorial.running.value;
  const step = tutorial.currentStep.value;
  const canGoBack = tutorial.canGoBack.value;

  const matchesFilter =
    !groupFilter ||
    !step ||
    (groupFilter === "selector"
      ? step.group === "selector"
      : step.group !== "selector");

  // Target rect, expressed relative to the overlay element (not the viewport),
  // so positioning is correct even when the overlay lives inside a zoomed or
  // transformed ancestor (e.g. the book selector's portal). Null when missing.
  const rect = useSignal<Rect | null>(null);
  // The overlay's own size, used as the bounds for popover fit/clamping.
  const frame = useSignal<{ w: number; h: number } | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  // The popover's measured size. Positioning needs the real height (text wraps
  // and buttons reflow, especially on narrow mobile), so an estimate isn't
  // enough to guarantee the box never overlaps the highlighted element.
  const popSize = useSignal<{ w: number; h: number } | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  // The overlay blocks the page, so the keyboard belongs to the tip, even
  // over a sheet that keeps Tab inside itself.
  const tipId = useId();
  const initialFocusRef = useTutorialFocus(
    tutorial,
    running && matchesFilter ? step : null,
    popoverRef
  );
  useModalLayer(overlayRef, {
    enabled: running && !!step && matchesFilter,
    initialFocusRef,
  });

  useEffect(() => {
    if (!running || !step || !matchesFilter) {
      return;
    }

    // Scrolled into view (if needed) at most once per step — set the first
    // time the target is found, so the poll below doesn't keep re-triggering
    // `scrollIntoView` (fighting the user, or its own settling animation) on
    // every tick.
    let scrolledIntoView = false;

    const measure = () => {
      const el = document.querySelector(step.target);
      if (!el) {
        rect.value = null;
        return;
      }
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) {
        rect.value = null;
        return;
      }
      // A step's target can sit inside a scrollable panel (e.g. a theme
      // editor section further down the list) and not be on screen at all
      // when the step starts. Scroll it into view so both it and the
      // popover pinned next to it are visible, instead of spotlighting
      // something the user has to go hunting for. The 150ms poll below picks
      // up the settled position once the (possibly smooth) scroll finishes.
      if (!scrolledIntoView) {
        scrolledIntoView = true;
        const outOfView =
          r.top < 0 ||
          r.left < 0 ||
          r.bottom > window.innerHeight ||
          r.right > window.innerWidth;
        if (outOfView) {
          el.scrollIntoView({
            behavior: "smooth",
            block: "center",
            inline: "nearest",
          });
        }
      }
      // Subtract the overlay's own offset so coordinates are relative to it
      // (getBoundingClientRect is always viewport-relative for both).
      const base = overlayRef.current?.getBoundingClientRect();
      const baseX = base?.left ?? 0;
      const baseY = base?.top ?? 0;
      if (base) {
        frame.value = { w: base.width, h: base.height };
      }
      rect.value = {
        top: r.top - baseY,
        left: r.left - baseX,
        width: r.width,
        height: r.height,
      };
    };

    measure();
    // Poll while the step is active so the spotlight locks on as soon as its
    // target appears/settles — the book selector, for example, lives in its own
    // app portal and opens with an animation a beat after the step begins.
    const interval = window.setInterval(measure, 150);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [running, step?.id]);

  // Measure the popover after each render and feed its real height back into
  // positioning. Guarded so it settles (only updates on an actual size change)
  // and doesn't loop.
  useEffect(() => {
    const el = popoverRef.current;
    if (!el) {
      return;
    }
    const r = el.getBoundingClientRect();
    const w = Math.round(r.width);
    const h = Math.round(r.height);
    if (!w && !h) {
      return;
    }
    const prev = popSize.value;
    if (!prev || Math.abs(prev.w - w) > 1 || Math.abs(prev.h - h) > 1) {
      popSize.value = { w, h };
    }
  });

  if (!running || !step || !matchesFilter) {
    return null;
  }

  const r = rect.value;
  const isLast = tutorial.isLast.value;
  const pad = 6;

  const spotlight: Rect | null = r
    ? {
        top: r.top - pad,
        left: r.left - pad,
        width: r.width + pad * 2,
        height: r.height + pad * 2,
      }
    : null;

  const popover = computePopover(
    spotlight,
    step.placement,
    frame.value,
    popSize.value
  );

  return (
    <div
      ref={overlayRef}
      className={`sb-tour-overlay${
        step.elevated ? " sb-tour-overlay-raised" : ""
      } ${className}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby={tipId + "-title"}
      aria-describedby={tipId + "-body"}
    >
      {spotlight && (
        <div
          className="sb-tour-spotlight"
          style={{
            top: `${spotlight.top}px`,
            left: `${spotlight.left}px`,
            width: `${spotlight.width}px`,
            height: `${spotlight.height}px`,
          }}
        />
      )}

      <div
        ref={popoverRef}
        tabIndex={-1}
        className={`sb-tour-popover${spotlight ? "" : " sb-tour-popover-centered"}`}
        style={popover.style}
        onClick={(event: MouseEvent) => event.stopPropagation()}
      >
        {popover.side && (
          <span
            className={`sb-tour-arrow sb-tour-arrow-${popover.side}`}
            style={popover.arrowStyle}
            aria-hidden="true"
          />
        )}

        <TutorialPopoverContent
          tipId={tipId}
          step={step}
          tutorial={tutorial}
          isLastStep={isLast}
          canGoBack={canGoBack}
        />
      </div>
    </div>
  );
}

/**
 * Shared card body (title + skip, description, back/progress/next) for a tour
 * step's popover. Used both here and by the book selector's own popover: its
 * nodes live in a shadow-root portal this component can't reach, so it renders
 * the card itself but reuses this markup so the two layouts can't drift apart.
 */
export function TutorialPopoverContent({
  tipId,
  step,
  tutorial,
  isLastStep,
  canGoBack,
}: {
  tipId: string;
  step: TutorialStep;
  tutorial: TutorialManager;
  isLastStep: boolean;
  canGoBack: boolean;
}) {
  const { t } = useI18n();
  return (
    <>
      <div className="sb-tour-popover-header">
        <h3
          id={tipId + "-title"}
          aria-live="polite"
          className="sb-tour-popover-title"
        >
          {t(step.titleKey, { defaultValue: step.titleDefault })}
        </h3>
        <button
          type="button"
          className="sb-tour-btn sb-tour-btn-text sb-tour-btn-skip"
          onClick={tutorial.skip}
        >
          {t("tutorial.skip", { defaultValue: "Skip" })}
        </button>
      </div>
      <p
        id={tipId + "-body"}
        aria-live="polite"
        className="sb-tour-popover-body"
      >
        {t(step.bodyKey, { defaultValue: step.bodyDefault })}
      </p>

      <div
        className="sb-tour-popover-actions"
        onKeyDown={(event: KeyboardEvent) => {
          // Holding Enter on Back must not activate Next when focus moves
          // there on the first step, even if the picker replaced this card.
          if (event.key === "Enter" && event.repeat) event.preventDefault();
        }}
      >
        {canGoBack && (
          <button
            type="button"
            className="sb-tour-btn sb-tour-btn-back"
            onClick={() => {
              pendingAction.set(tutorial, "back");
              tutorial.prev();
            }}
          >
            {/* Mirrors next's arrow, so the dots between them look centered. */}
            <span className="sb-tour-back-arrow" dir="ltr" aria-hidden="true">
              ←
            </span>
            {t("tutorial.back", { defaultValue: "Back" })}
          </button>
        )}
        {tutorial.steps.length > 1 && (
          <div
            className="sb-tour-popover-dots"
            role="img"
            aria-label={t("tutorial.stepProgress", {
              current: tutorial.index.value + 1,
              total: tutorial.steps.length,
              defaultValue: "Step {{current}} of {{total}}",
            })}
          >
            {tutorial.steps.map((tourStep, position) => (
              <span
                key={tourStep.id}
                className={`sb-tour-dot${
                  position === tutorial.index.value ? " sb-tour-dot-active" : ""
                }`}
              />
            ))}
          </div>
        )}
        <button
          type="button"
          className="sb-tour-btn sb-tour-btn-next"
          onClick={() => {
            if (!isLastStep) pendingAction.set(tutorial, "next");
            tutorial.next();
          }}
        >
          {isLastStep
            ? t("tutorial.done", { defaultValue: "Done" })
            : t("tutorial.next", { defaultValue: "Next" })}
          {/* `dir="ltr"` isolates the glyph from the surrounding RTL run so
              Arabic-capable fallback fonts can't mirror it — the arrow points
              right in every language. */}
          <span className="sb-tour-next-arrow" dir="ltr" aria-hidden="true">
            →
          </span>
        </button>
      </div>
    </>
  );
}

interface PopoverLayout {
  style: Record<string, string>;
  /** Resolved side the popover sits on, or null when centered (no target). */
  side: TutorialPlacement | null;
  /** Inline position of the pointer arrow along the popover edge. */
  arrowStyle: Record<string, string>;
}

const clampValue = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(value, max));

/** Whether two rects overlap (touching edges don't count). */
function intersects(a: Rect, b: Rect): boolean {
  return (
    a.left < b.left + b.width &&
    a.left + a.width > b.left &&
    a.top < b.top + b.height &&
    a.top + a.height > b.top
  );
}

/**
 * Positions the popover next to the spotlight on the preferred side, flipping to
 * whichever side has room, and computes where the pointer arrow sits so it aims
 * at the target's center. Centers (no arrow) when there's no target on screen.
 *
 * Guarantees the popover box never overlaps the highlighted element: it places
 * the box in the gap on the chosen side and, as a last resort on cramped
 * screens (small mobile, large target), pushes it flush off the spotlight even
 * if that means clipping a viewport edge — covering the element is worse than
 * running off the edge. Uses the popover's measured size when available so a
 * tall, wrapped popover doesn't creep back over the target.
 *
 * Exported because the book selector positions its own popover with this: its
 * nodes live in a shadow root this component can't reach, so it renders the
 * card itself but wants the same placement behaviour.
 */
export function computePopover(
  spotlight: Rect | null,
  placement: TutorialPlacement = "bottom",
  frame: { w: number; h: number } | null = null,
  measured: { w: number; h: number } | null = null,
  /** Distance from the target. Tips on small controls want less than a tour. */
  gap: number = GAP
): PopoverLayout {
  if (typeof window === "undefined" || !spotlight) {
    return { style: {}, side: null, arrowStyle: {} };
  }

  // Coordinates are relative to the overlay, so bounds/clamping use the
  // overlay's size (falling back to the viewport).
  const vw = frame?.w || window.innerWidth;
  const vh = frame?.h || window.innerHeight;

  // Effective popover size. Width is capped to the viewport so it can't overflow
  // a narrow screen; height comes from the real measurement once we have it.
  const pw = Math.min(POPOVER_WIDTH, Math.max(0, vw - gap * 2));
  const ph = measured?.h || 180;

  // Free space in the gap on each side of the spotlight.
  const space: Record<TutorialPlacement, number> = {
    bottom: vh - (spotlight.top + spotlight.height) - gap,
    top: spotlight.top - gap,
    right: vw - (spotlight.left + spotlight.width) - gap,
    left: spotlight.left - gap,
  };
  const fits: Record<TutorialPlacement, boolean> = {
    bottom: space.bottom >= ph,
    top: space.top >= ph,
    right: space.right >= pw,
    left: space.left >= pw,
  };
  const order: TutorialPlacement[] = [
    placement,
    "bottom",
    "top",
    "right",
    "left",
  ];
  // Prefer a side the popover actually fits in; otherwise fall back to the side
  // with the most room so it overlaps the target as little as possible.
  const side =
    order.find((p) => fits[p]) ??
    (Object.keys(space) as TutorialPlacement[]).reduce((a, b) =>
      space[b] > space[a] ? b : a
    );

  const targetCenterX = spotlight.left + spotlight.width / 2;
  const targetCenterY = spotlight.top + spotlight.height / 2;

  const vertical = side === "bottom" || side === "top";
  let top: number;
  let left: number;

  if (vertical) {
    left = clampValue(
      targetCenterX - pw / 2,
      gap,
      Math.max(gap, vw - pw - gap)
    );
    // Flush against the gap on the chosen side — never clamped back toward the
    // spotlight, so the box can't ride over the target (it clips the viewport
    // edge instead, which only happens on cramped screens).
    top =
      side === "bottom"
        ? spotlight.top + spotlight.height + gap
        : spotlight.top - gap - ph;
  } else {
    top = clampValue(targetCenterY - ph / 2, gap, Math.max(gap, vh - ph - gap));
    left =
      side === "right"
        ? spotlight.left + spotlight.width + gap
        : spotlight.left - gap - pw;
  }

  // Final guard: if the box still intersects the spotlight (clamping pulled it
  // back over the target on a cramped screen), push it flush off the chosen side.
  if (intersects({ top, left, width: pw, height: ph }, spotlight)) {
    if (side === "bottom") top = spotlight.top + spotlight.height + gap;
    else if (side === "top") top = spotlight.top - gap - ph;
    else if (side === "right") left = spotlight.left + spotlight.width + gap;
    else left = spotlight.left - gap - pw;
  }

  // Point the arrow at the target's center along the facing edge.
  const arrowStyle: Record<string, string> = vertical
    ? { left: `${clampValue(targetCenterX - left, 18, pw - 18)}px` }
    : { top: `${clampValue(targetCenterY - top, 18, ph - 18)}px` };

  return {
    style: {
      top: `${top}px`,
      left: `${left}px`,
      width: `${pw}px`,
    },
    side,
    arrowStyle,
  };
}
