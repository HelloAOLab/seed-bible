import { useComputed, useSignal, useSignalEffect } from "@preact/signals";
import type { ComponentChildren, JSX } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { useI18n } from "../../i18n/I18nManager";
import { CloseButton } from "../CloseButton/CloseButton";
import { MaterialIcon } from "../icons";
import { useModalLayer } from "../useModalFocus";

/** How far the enlarged view zooms in, past the size that fits the screen. */
const MAX_ZOOM_PAST_FIT = 4;
/** What a double tap zooms to, past the size that fits the screen. */
const DOUBLE_TAP_ZOOM = 2.5;
const DOUBLE_TAP_MS = 300;
/** A finger that moves less than this between down and up has tapped. */
const TAP_SLOP_PX = 10;
/**
 * Shrunk past this, the screen's text is too small to use where it is, so
 * it becomes a picture to tap and enlarge. Above it (a computer, whose page
 * is a little narrower than the screen) it's only a little smaller.
 */
const PICTURE_BELOW_SCALE = 0.75;

interface View {
  x: number;
  y: number;
  zoom: number;
}

interface Size {
  width: number;
  height: number;
}

/** Keeps the drawing on screen: centred while it fits, edge to edge once not. */
function clampView(view: View, stage: Size, screen: Size, fit: number): View {
  const zoom = Math.min(Math.max(view.zoom, fit), fit * MAX_ZOOM_PAST_FIT);
  const axis = (offset: number, content: number, room: number) =>
    content <= room
      ? (room - content) / 2
      : Math.min(0, Math.max(room - content, offset));
  return {
    zoom,
    x: axis(view.x, stage.width * zoom, screen.width),
    y: axis(view.y, stage.height * zoom, screen.height),
  };
}

/** Zooms by `factor`, keeping the point under (`x`, `y`) where it is. */
function zoomAround(view: View, factor: number, x: number, y: number): View {
  return {
    zoom: view.zoom * factor,
    x: x - (x - view.x) * factor,
    y: y - (y - view.y) * factor,
  };
}

function centroid(points: { x: number; y: number }[]) {
  const x = points.reduce((sum, point) => sum + point.x, 0) / points.length;
  const y = points.reduce((sum, point) => sum + point.y, 0) / points.length;
  return { x, y };
}

function spread(points: { x: number; y: number }[]) {
  const [first, second] = points;
  if (!first || !second) return 0;
  return Math.hypot(first.x - second.x, first.y - second.y);
}

/**
 * A computer's screen on the showcase page, always drawn at a computer's
 * width (so a frame inside lays out as it would on a computer) and shrunk
 * to fit the page. On a computer it's only a little smaller and works as
 * usual. Shrunk much further (a phone), it's like a picture of the screen:
 * tapping it opens it over the page, where it can be zoomed and moved
 * around until it's closed again.
 *
 * Opening it enlarges the same screen rather than drawing a second one, so a
 * frame inside doesn't load again. With `enabled` off it draws its children
 * as they are, so a section that switches to a phone keeps them mounted.
 */
export function ShowcaseDesktopPreview({
  label,
  enabled = true,
  children,
}: {
  /** What the screen shows, for the button that opens it and its view. */
  label: string;
  enabled?: boolean;
  children: ComponentChildren;
}) {
  const { t } = useI18n();
  const box = useRef<HTMLDivElement>(null);
  const viewer = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  /** The shrunken screen's scale and full height; null at full size. */
  const shrunk = useSignal<{ scale: number; height: number } | null>(null);
  /** Until the first measurement, the stylesheet works out the shrunken size. */
  const isMeasured = useSignal(false);
  const isOpen = useSignal(false);
  const view = useRef<View>({ x: 0, y: 0, zoom: 1 });
  const fitZoom = useRef(1);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const tap = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const lastTap = useRef<{ x: number; y: number; time: number } | null>(null);

  const close = () => {
    isOpen.value = false;
  };

  useModalLayer(viewer, {
    enabled: isOpen.value,
    initialFocusRef: closeButton,
    containFocus: true,
    onEscape: close,
  });

  useLayoutEffect(() => {
    const boxEl = box.current;
    const stageEl = stage.current;
    if (!enabled || !boxEl || !stageEl) {
      shrunk.value = null;
      return;
    }
    const measure = () => {
      // `offsetWidth`/`offsetHeight` are the stage's own size, unshrunk.
      const scale = boxEl.clientWidth / stageEl.offsetWidth;
      const height = stageEl.offsetHeight;
      const current = shrunk.peek();
      // Within a hair of full size (the window's border on the widest
      // page), shrinking would only blur the text.
      if (scale >= 0.99 || !Number.isFinite(scale)) {
        if (current) shrunk.value = null;
      } else if (current?.scale !== scale || current.height !== height) {
        shrunk.value = { scale, height };
      }
    };
    measure();
    isMeasured.value = true;
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(boxEl);
    observer.observe(stageEl);
    return () => observer.disconnect();
  }, [enabled]);

  const isPicture = useComputed(
    () => (shrunk.value?.scale ?? 1) < PICTURE_BELOW_SCALE
  );
  // Big enough to use where it is again (a window widened), it is.
  useSignalEffect(() => {
    if (!isPicture.value && isOpen.peek()) isOpen.value = false;
  });

  const stageSize = (): Size => ({
    width: stage.current?.offsetWidth ?? 0,
    height: stage.current?.offsetHeight ?? 0,
  });
  const screenSize = (): Size => ({
    width: viewer.current?.clientWidth ?? 0,
    height: viewer.current?.clientHeight ?? 0,
  });

  const showView = (next: View) => {
    view.current = clampView(next, stageSize(), screenSize(), fitZoom.current);
    const { x, y, zoom } = view.current;
    if (stage.current) {
      stage.current.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`;
    }
  };

  const fitToScreen = () => {
    const stageBox = stageSize();
    const screenBox = screenSize();
    if (!stageBox.width || !stageBox.height) return;
    fitZoom.current = Math.min(
      screenBox.width / stageBox.width,
      screenBox.height / stageBox.height
    );
    showView({ x: 0, y: 0, zoom: fitZoom.current });
  };

  useLayoutEffect(() => {
    const stageEl = stage.current;
    if (!stageEl) return;
    if (isOpen.value) {
      fitToScreen();
      window.addEventListener("resize", fitToScreen);
      return () => window.removeEventListener("resize", fitToScreen);
    }
    stageEl.style.transform = shrunk.value
      ? `scale(${shrunk.value.scale})`
      : "";
    return undefined;
  }, [isOpen.value, shrunk.value]);

  const pointerPoints = () => [...pointers.current.values()];
  const local = (event: PointerEvent | WheelEvent) => {
    const rect = viewer.current?.getBoundingClientRect();
    return {
      x: event.clientX - (rect?.left ?? 0),
      y: event.clientY - (rect?.top ?? 0),
    };
  };

  const onPointerDown = (event: JSX.TargetedPointerEvent<HTMLDivElement>) => {
    if (!isOpen.value || (event.target as Element).closest("button")) return;
    const point = local(event);
    pointers.current.set(event.pointerId, point);
    event.currentTarget.setPointerCapture?.(event.pointerId);
    tap.current =
      pointers.current.size === 1 ? { ...point, moved: false } : null;
  };

  const onPointerMove = (event: JSX.TargetedPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(event.pointerId)) return;
    const before = pointerPoints();
    const point = local(event);
    pointers.current.set(event.pointerId, point);
    const after = pointerPoints();
    if (
      tap.current &&
      Math.hypot(point.x - tap.current.x, point.y - tap.current.y) > TAP_SLOP_PX
    ) {
      tap.current.moved = true;
    }
    const from = centroid(before);
    const to = centroid(after);
    const pinch =
      before.length > 1 && spread(before) > 0
        ? spread(after) / spread(before)
        : 1;
    const moved = {
      ...view.current,
      x: view.current.x + to.x - from.x,
      y: view.current.y + to.y - from.y,
    };
    showView(zoomAround(moved, pinch, to.x, to.y));
  };

  const onPointerEnd = (event: JSX.TargetedPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.delete(event.pointerId)) return;
    const finished = tap.current;
    tap.current = null;
    if (!finished || finished.moved || event.type !== "pointerup") return;
    const previous = lastTap.current;
    const now = event.timeStamp;
    if (
      previous &&
      now - previous.time < DOUBLE_TAP_MS &&
      Math.hypot(finished.x - previous.x, finished.y - previous.y) <
        TAP_SLOP_PX * 3
    ) {
      lastTap.current = null;
      const zoomedIn = view.current.zoom > fitZoom.current * 1.05;
      showView(
        zoomedIn
          ? { x: 0, y: 0, zoom: fitZoom.current }
          : zoomAround(
              view.current,
              (fitZoom.current * DOUBLE_TAP_ZOOM) / view.current.zoom,
              finished.x,
              finished.y
            )
      );
    } else {
      lastTap.current = { x: finished.x, y: finished.y, time: now };
    }
  };

  const onWheel = (event: JSX.TargetedWheelEvent<HTMLDivElement>) => {
    if (!isOpen.value) return;
    event.preventDefault();
    const point = local(event);
    showView(
      zoomAround(
        view.current,
        Math.exp(-event.deltaY * 0.002),
        point.x,
        point.y
      )
    );
  };

  const isShrunk = shrunk.value !== null;
  const picture = isPicture.value;
  const open = isOpen.value;
  return (
    <div
      ref={box}
      className={[
        "sb-showcase-preview",
        enabled && "sb-showcase-preview-desktop",
        enabled && !isMeasured.value && "sb-showcase-preview-unmeasured",
        isShrunk && "sb-showcase-preview-shrunk",
        picture && "sb-showcase-preview-picture",
      ]
        .filter(Boolean)
        .join(" ")}
      style={
        shrunk.value
          ? { height: `${shrunk.value.height * shrunk.value.scale}px` }
          : undefined
      }
    >
      <div
        ref={viewer}
        className={`sb-showcase-preview-viewer${open ? " sb-showcase-preview-open" : ""}`}
        role={open ? "dialog" : undefined}
        aria-modal={open ? "true" : undefined}
        aria-label={open ? label : undefined}
        tabIndex={open ? -1 : undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onWheel={onWheel}
      >
        {open && (
          <div className="sb-showcase-preview-controls">
            <span className="sb-showcase-preview-hint">
              {t("showcase-preview-zoom-hint", {
                defaultValue: "Pinch or double-tap to zoom",
              })}
            </span>
            <CloseButton
              buttonRef={closeButton}
              size="lg"
              label={t("showcase-preview-close", {
                defaultValue: "Close the enlarged view",
              })}
              onClose={close}
            />
          </div>
        )}
        <div ref={stage} className="sb-showcase-preview-stage" inert={picture}>
          {children}
        </div>
      </div>
      {/* Kept while open, under the enlarged view, so focus can come back. */}
      {picture && (
        <button
          type="button"
          className="sb-showcase-preview-enlarge"
          aria-label={t("showcase-preview-enlarge-label", {
            preview: label,
            defaultValue: "Enlarge: {{preview}}",
          })}
          onClick={(event) => {
            // Safari doesn't focus a tapped button, and closing the view
            // hands focus back to whatever had it when it opened.
            event.currentTarget.focus({ preventScroll: true });
            isOpen.value = true;
          }}
        >
          <span className="sb-showcase-preview-enlarge-chip">
            <MaterialIcon aria-hidden="true">zoom_in</MaterialIcon>
            {t("showcase-preview-enlarge", { defaultValue: "Tap to enlarge" })}
          </span>
        </button>
      )}
    </div>
  );
}
