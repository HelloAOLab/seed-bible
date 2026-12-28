import "./FiveVerses.css";
import { CLOSENESS_POINTS, VERSE_POINTS } from "../../managers/fiveVerses/game";

/**
 * How each verse went, as a bar filled by its points, with a dot over an exact
 * one for its bonus.
 * Decorative, so show the score beside it for screen readers.
 */
export function ResultMarks(props: { points: readonly number[] }) {
  return (
    <span className="sb-five-verses-marks" aria-hidden="true">
      {props.points.map((points, index) => (
        <span
          key={index}
          className="sb-five-verses-mark"
          data-bonus={points === VERSE_POINTS ? "" : undefined}
        >
          <span
            style={{
              height: `${Math.min(points / CLOSENESS_POINTS, 1) * 100}%`,
            }}
          />
        </span>
      ))}
    </span>
  );
}
