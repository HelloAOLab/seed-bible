import "./FiveVerses.css";
import { useI18n } from "../../i18n";
import { bonusIn } from "../../managers/fiveVerses/game";

/** Says how a day's score got its bonuses, since they can take it past 1,000. */
export function BonusNote(props: { points: readonly number[] }) {
  const { t } = useI18n();
  const bonus = bonusIn(props.points);
  if (!bonus) return null;
  return (
    <span className="sb-five-verses-bonus-note">
      {t("five-verses-bonus-total", {
        bonus,
        defaultValue: "Includes {{bonus}} bonus points",
      })}
    </span>
  );
}
