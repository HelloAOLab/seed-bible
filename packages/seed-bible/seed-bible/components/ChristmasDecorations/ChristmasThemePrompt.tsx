import "./ChristmasThemePrompt.css";
import { useI18n } from "../../i18n/I18nManager";
import type { ToastOptions } from "../../managers/SeedBibleStateManager";
import { Button } from "../Button/Button";
import { PromptCard } from "../PromptCard/PromptCard";
import type { ChristmasThemeOffer } from "./christmasThemeOffer";

/**
 * The invitation to try the Christmas theme (see `christmasThemeOffer.ts`): a
 * small card in the corner that doesn't block the page. "Try it" switches
 * theme and offers an undo; "Not now" puts it away.
 */
export function ChristmasThemePrompt(props: {
  offer: ChristmasThemeOffer;
  toast: (message: string, options?: ToastOptions) => void;
}) {
  const { offer } = props;
  const { t } = useI18n();

  if (!offer.visible.value) {
    return null;
  }

  const tryIt = () => {
    const undo = offer.accept();
    props.toast(
      t("christmas-prompt-applied", {
        defaultValue: "Merry Christmas! The Christmas theme is on.",
      }),
      {
        hint: t("christmas-prompt-undo", { defaultValue: "Tap to undo" }),
        onClick: undo,
      }
    );
  };

  return (
    <PromptCard
      className="sb-christmas-prompt"
      decoration={
        <div className="sb-christmas-prompt-lights" aria-hidden="true">
          {Array.from({ length: 9 }, (_, index) => (
            <span key={index} className="sb-christmas-prompt-bulb" />
          ))}
        </div>
      }
      title={t("christmas-prompt-title", {
        defaultValue: "Celebrate the season",
      })}
      body={t("christmas-prompt-body", {
        defaultValue:
          "Try the Christmas theme: pine green and gold, with twinkling lights and gently falling snow. You can switch back anytime in Display & Theme.",
      })}
      actions={
        <>
          <Button variant="ghost" onClick={offer.decline}>
            {t("not-now", { defaultValue: "Not now" })}
          </Button>
          <Button
            variant="primary"
            className="sb-christmas-prompt-try"
            onClick={tryIt}
          >
            {t("christmas-prompt-try", { defaultValue: "Try it" })}
          </Button>
        </>
      }
    />
  );
}
