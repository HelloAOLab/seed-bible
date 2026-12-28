import "./FiveVerses.css";
import { Avatar } from "../Avatar/Avatar";
import { scoreOf, type Scoring } from "../../managers/fiveVerses/game";
import { getUserAnimalVisual } from "../../managers/SessionsManager";
import { ResultMarks } from "./ResultMarks";

/** Everyone's score on the same verses, in the order given. */
export function ScoreList(props: {
  scores: readonly {
    userId: string;
    name: string;
    pictureUrl: string | null;
    points: readonly number[];
  }[];
  selfUserId: string | null;
  scoring: Scoring;
}) {
  return (
    <ol className="sb-five-verses-scores">
      {props.scores.map(({ userId, name, pictureUrl, points }) => (
        <li key={userId} data-self={userId === props.selfUserId}>
          <Avatar
            imageUrl={pictureUrl}
            visual={getUserAnimalVisual(userId)}
            title={name}
          />
          <span className="sb-five-verses-scores-name" dir="auto">
            {name}
          </span>
          <ResultMarks points={points} scoring={props.scoring} />
          <strong>{scoreOf(points)}</strong>
        </li>
      ))}
    </ol>
  );
}
