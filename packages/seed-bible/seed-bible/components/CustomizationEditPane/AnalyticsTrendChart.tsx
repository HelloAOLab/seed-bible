import "./AnalyticsTrendChart.css";
import { useSignal } from "@preact/signals";
import { useRef } from "preact/hooks";

/** One point of a trend: a calendar date and its value, `null` where there's none. */
export interface TrendPoint {
  /** `YYYY-MM-DD`. */
  date: string;
  value: number | null;
}

// The plot is drawn in these units and stretched to the box; the line keeps
// its width through `vector-effect`, and the dots are HTML so they stay round.
const WIDTH = 300;
const HEIGHT = 100;

/** The smallest of 1, 2, 2.5 or 5 × a power of ten that is at least `max`. */
export function niceCeiling(max: number): number {
  if (max <= 0) {
    return 1;
  }
  const power = 10 ** Math.floor(Math.log10(max));
  const step = [1, 2, 2.5, 5, 10].find((m) => m * power >= max) ?? 10;
  return step * power;
}

/** Runs of consecutive points that have a value, so a missing day leaves a gap. */
function segments(points: TrendPoint[]): { index: number; value: number }[][] {
  const runs: { index: number; value: number }[][] = [];
  let run: { index: number; value: number }[] = [];
  points.forEach((point, index) => {
    if (point.value === null) {
      if (run.length) runs.push(run);
      run = [];
    } else {
      run.push({ index, value: point.value });
    }
  });
  if (run.length) runs.push(run);
  return runs;
}

/**
 * A single-series line chart of one number over the days of a period, with
 * a light fill beneath it, the period's high mark on the axis, and a
 * crosshair that reads out a day's value on hover, touch, or the arrow keys.
 * Every value is also in the screen's table view, so the readout never gates
 * a number.
 */
export function AnalyticsTrendChart(props: {
  points: TrendPoint[];
  /** Names the chart for screen readers, such as "Page views by day". */
  label: string;
  formatValue: (value: number) => string;
  /** Short axis numbers ("1.2K", "3m"). */
  formatTick: (value: number) => string;
  formatDate: (date: string) => string;
  /** What the readout says on a day with no value. */
  emptyValue: string;
}) {
  const { points, label, formatValue, formatTick, formatDate, emptyValue } =
    props;
  const active = useSignal<number | null>(null);
  const plotRef = useRef<HTMLDivElement>(null);

  if (points.length === 0) {
    return null;
  }
  const values = points.flatMap((point) =>
    point.value === null ? [] : [point.value]
  );
  const top = niceCeiling(Math.max(0, ...values));
  const x = (index: number) =>
    points.length === 1 ? WIDTH / 2 : (index / (points.length - 1)) * WIDTH;
  const y = (value: number) => HEIGHT - (value / top) * HEIGHT;
  const runs = segments(points);

  const linePath = runs
    .map((run) =>
      run
        .map(
          (point, i) =>
            `${i === 0 ? "M" : "L"}${x(point.index)},${y(point.value)}`
        )
        .join("")
    )
    .join("");
  // Runs are never empty, so a run's first and last points exist.
  const areaPath = runs
    .filter((run) => run.length > 1)
    .map(
      (run) =>
        `M${x(run[0]!.index)},${HEIGHT}` +
        run.map((point) => `L${x(point.index)},${y(point.value)}`).join("") +
        `L${x(run[run.length - 1]!.index)},${HEIGHT}Z`
    )
    .join("");
  // A day with a value but no neighbour to join gets a dot, or it wouldn't show.
  const lonePoints = runs
    .filter((run) => run.length === 1)
    .map((run) => run[0]!);
  const lastIndex = points.length - 1;
  const firstPoint = points[0]!;
  const lastPoint = points[lastIndex]!;
  const lastValue = lastPoint.value;

  const pickFromPointer = (clientX: number) => {
    const box = plotRef.current?.getBoundingClientRect();
    if (!box || box.width === 0) {
      return;
    }
    const share = Math.min(1, Math.max(0, (clientX - box.left) / box.width));
    const isRtl = getComputedStyle(plotRef.current!).direction === "rtl";
    active.value = Math.round((isRtl ? 1 - share : share) * lastIndex);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const current = active.value ?? lastIndex;
    const isRtl =
      plotRef.current && getComputedStyle(plotRef.current).direction === "rtl";
    const step = {
      ArrowLeft: isRtl ? 1 : -1,
      ArrowRight: isRtl ? -1 : 1,
      Home: -Infinity,
      End: Infinity,
    }[event.key];
    if (event.key === "Escape") {
      active.value = null;
      return;
    }
    if (step === undefined) {
      return;
    }
    event.preventDefault();
    active.value = Math.min(lastIndex, Math.max(0, current + step));
  };

  const shown = active.value;
  const shownPoint = shown === null ? null : (points[shown] ?? null);
  const percentX = (index: number) => `${(x(index) / WIDTH) * 100}%`;
  const percentY = (value: number) => `${(y(value) / HEIGHT) * 100}%`;

  return (
    <figure className="sb-trend">
      <div className="sb-trend-frame">
        <span className="sb-trend-tick" aria-hidden="true">
          {formatTick(top)}
        </span>
        <div
          ref={plotRef}
          className="sb-trend-plot"
          role="group"
          tabIndex={0}
          aria-label={label}
          aria-roledescription="chart"
          onPointerMove={(event) => pickFromPointer(event.clientX)}
          onPointerDown={(event) => pickFromPointer(event.clientX)}
          onPointerLeave={(event) => {
            if (event.pointerType === "mouse") active.value = null;
          }}
          onKeyDown={onKeyDown}
          onBlur={() => {
            active.value = null;
          }}
        >
          <svg
            className="sb-trend-svg"
            viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <line
              className="sb-trend-grid"
              x1={0}
              x2={WIDTH}
              y1={0}
              y2={0}
              vector-effect="non-scaling-stroke"
            />
            <line
              className="sb-trend-baseline"
              x1={0}
              x2={WIDTH}
              y1={HEIGHT}
              y2={HEIGHT}
              vector-effect="non-scaling-stroke"
            />
            <path className="sb-trend-area" d={areaPath} />
            <path
              className="sb-trend-line"
              d={linePath}
              vector-effect="non-scaling-stroke"
            />
          </svg>
          {lonePoints.map((point) => (
            <span
              key={point.index}
              className="sb-trend-dot sb-trend-dot-small"
              aria-hidden="true"
              style={{
                insetInlineStart: percentX(point.index),
                top: percentY(point.value),
              }}
            />
          ))}
          {lastValue !== null && shown === null && (
            <span
              className="sb-trend-dot"
              aria-hidden="true"
              style={{
                insetInlineStart: percentX(lastIndex),
                top: percentY(lastValue),
              }}
            />
          )}
          {shownPoint && shown !== null && (
            <>
              <span
                className="sb-trend-crosshair"
                aria-hidden="true"
                style={{ insetInlineStart: percentX(shown) }}
              />
              {shownPoint.value !== null && (
                <span
                  className="sb-trend-dot"
                  aria-hidden="true"
                  style={{
                    insetInlineStart: percentX(shown),
                    top: percentY(shownPoint.value),
                  }}
                />
              )}
              <span
                className={`sb-trend-readout${
                  shown > lastIndex / 2 ? " sb-trend-readout-end" : ""
                }`}
                role="status"
                style={{ insetInlineStart: percentX(shown) }}
              >
                <strong>
                  {shownPoint.value === null
                    ? emptyValue
                    : formatValue(shownPoint.value)}
                </strong>
                <span>{formatDate(shownPoint.date)}</span>
              </span>
            </>
          )}
        </div>
      </div>
      <div className="sb-trend-dates" aria-hidden="true">
        <span>{formatDate(firstPoint.date)}</span>
        <span>{formatDate(lastPoint.date)}</span>
      </div>
    </figure>
  );
}
