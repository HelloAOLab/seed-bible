import "./FiveVerses.css";

/**
 * How each verse went, a row per verse and a square per step: filled for the
 * first try, tinted for a later one, outlined for a miss. Decorative, so show
 * the score beside it for screen readers.
 */
export function ResultMarks(props: {
  marks: readonly string[];
  /** Lays the verses side by side, for a line of text or a feed row. */
  inline?: boolean;
}) {
  return (
    <span
      className={`sb-five-verses-marks${props.inline ? " sb-five-verses-marks-inline" : ""}`}
      aria-hidden="true"
    >
      {props.marks.map((mark, index) => (
        <span key={index} className="sb-five-verses-marks-verse">
          {[...mark].map((tries, step) => (
            <span
              key={step}
              className="sb-five-verses-mark"
              data-tries={tries}
            />
          ))}
        </span>
      ))}
    </span>
  );
}
