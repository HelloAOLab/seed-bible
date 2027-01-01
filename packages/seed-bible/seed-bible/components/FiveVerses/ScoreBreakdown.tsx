import "./FiveVerses.css";
import { useI18n } from "../../i18n";
import {
  bonusIn,
  fullScore,
  scoreOf,
  type Scoring,
} from "../../managers/fiveVerses/game";

type Translate = ReturnType<typeof useI18n>["t"];

/** How a day's points came about, such as "876 of 1,000 + 40 bonus". */
export function scoreBreakdown(
  t: Translate,
  language: string,
  points: readonly number[],
  scoring: Scoring
): string {
  const bonus = bonusIn(points, scoring);
  const format = new Intl.NumberFormat(language);
  const parts = {
    score: format.format(scoreOf(points) - bonus),
    max: format.format(fullScore(scoring)),
  };
  return bonus
    ? t("five-verses-score-with-bonus", {
        ...parts,
        bonus: format.format(bonus),
        defaultValue: "{{score}} of {{max}} + {{bonus}} bonus",
      })
    : t("five-verses-score", {
        ...parts,
        defaultValue: "{{score}} of {{max}}",
      });
}

/** The breakdown, under a day's points. */
export function ScoreBreakdown(props: {
  points: readonly number[];
  scoring: Scoring;
}) {
  const { t, language } = useI18n();
  return (
    <span className="sb-five-verses-bonus-note">
      {scoreBreakdown(t, language, props.points, props.scoring)}
    </span>
  );
}
