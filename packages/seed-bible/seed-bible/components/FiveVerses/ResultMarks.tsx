import "./FiveVerses.css";
import { percentOf } from "../../managers/fiveVerses/game";

/**
 * How each verse went, as a bar filled by how close the guess came.
 * Decorative, so show the score beside it for screen readers.
 */
export function ResultMarks(props: { points: readonly number[] }) {
  return (
    <span className="sb-five-verses-marks" aria-hidden="true">
      {props.points.map((points, index) => (
        <span key={index} className="sb-five-verses-mark">
          <span style={{ height: `${percentOf(points, index)}%` }} />
        </span>
      ))}
    </span>
  );
}
