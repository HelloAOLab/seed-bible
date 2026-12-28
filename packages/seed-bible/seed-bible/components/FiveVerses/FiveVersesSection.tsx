import { useI18n } from "../../i18n";
import type { FiveVersesManager } from "../../managers/fiveVerses/FiveVersesManager";
import {
  gameDateToday,
  fullScore,
  scoreOf,
  scoringOf,
} from "../../managers/fiveVerses/game";
import { VERSES_PER_DAY } from "../../managers/fiveVerses/puzzle";
import { Button } from "../Button/Button";
import { MaterialIcon } from "../icons";
import { TitledSection } from "../TodayPane/TitledSection";
import { useTimeContext } from "../TodayPane/TimeContext";
import { BonusNote } from "./BonusNote";
import { ResultMarks } from "./ResultMarks";

/** Today's card for the day's game: play it, carry on, or see how it went. */
export function FiveVersesSection(props: {
  fiveVerses: FiveVersesManager;
  onOpen: (date: string) => void;
}) {
  const { fiveVerses, onOpen } = props;
  const { t } = useI18n();
  // Re-renders with the shared tick, so the card turns over at midnight.
  useTimeContext();
  const date = gameDateToday();
  const scoring = scoringOf(date);
  const result = fiveVerses.results.value[date];
  const game = fiveVerses.getGame(date);
  const finished = game.guesses.length;
  const started = finished > 0;
  const streak = fiveVerses.streak(date);

  return (
    <TitledSection
      title={t("five-verses-heading", {
        defaultValue: "CHAPTER AND VERSE GUESSING GAME",
      })}
    >
      <div className="sb-five-verses-card">
        <div className="sb-five-verses-card-text">
          {result ? (
            <>
              <strong className="sb-five-verses-card-title">
                {t("five-verses-score", {
                  score: scoreOf(result.points),
                  max: fullScore(scoring),
                  defaultValue: "{{score}} of {{max}}",
                })}
              </strong>
              <ResultMarks points={result.points} scoring={scoring} />
              <BonusNote points={result.points} scoring={scoring} />
            </>
          ) : (
            <>
              <strong className="sb-five-verses-card-title">
                {started
                  ? t("five-verses-progress", {
                      current: finished + 1,
                      total: VERSES_PER_DAY,
                      defaultValue: "Verse {{current}} of {{total}}",
                    })
                  : t("five-verses-card-title", {
                      defaultValue: "Where is it written?",
                    })}
              </strong>
              <span className="sb-five-verses-card-hint">
                {t("five-verses-card-hint", {
                  defaultValue: "Find the book, chapter and verse.",
                })}
              </span>
            </>
          )}
          {streak > 1 && (
            <span className="sb-five-verses-streak">
              <MaterialIcon aria-hidden="true">
                local_fire_department
              </MaterialIcon>
              {t("five-verses-streak", {
                count: streak,
                defaultValue: "{{count}} days in a row",
              })}
            </span>
          )}
        </div>
        <Button
          variant={result ? "secondary" : "primary"}
          shape="pill"
          onClick={() => onOpen(date)}
        >
          {result
            ? t("five-verses-see-results", { defaultValue: "See results" })
            : started
              ? t("continue", { defaultValue: "Continue" })
              : t("five-verses-play", { defaultValue: "Play" })}
        </Button>
      </div>
    </TitledSection>
  );
}
