import "./FiveVerses.css";
import { exactPoints, type Scoring } from "../../managers/fiveVerses/game";

/**
 * How each verse went, as a bar filled by its points, with a dot over an exact
 * one for its bonus.
 * Decorative, so show the score beside it for screen readers.
 */
export function ResultMarks(props: {
  points: readonly number[];
  scoring: Scoring;
}) {
  return (
    <span className="sb-five-verses-marks" aria-hidden="true">
      {props.points.map((points, index) => (
        <span
          key={index}
          className="sb-five-verses-mark"
          data-bonus={points === exactPoints(props.scoring) ? "" : undefined}
        >
          <span
            style={{
              height: `${Math.min(points / props.scoring.closeness, 1) * 100}%`,
            }}
          />
        </span>
      ))}
    </span>
  );
}
