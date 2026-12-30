import "./TutorialPrompt.css";
import { getBrandedAppText, useI18n } from "../../i18n/I18nManager";
import type { TutorialManager } from "../../managers/TutorialManager";
import { useAppConfig } from "../../app/appConfig";
import { Button } from "../Button/Button";
import { nameAfterThe, namesABible } from "../../managers/ShowcaseManager";

/**
 * First-run tutorial offer. A small card pinned to the top-right of the screen
 * that invites the user to take the guided tour, shown once onboarding is done
 * instead of launching the tour unannounced. Accepting starts the tour;
 * dismissing records the tour as seen (replayable from Settings).
 */
export function TutorialPrompt({
  tutorial,
  className = "",
  customizationName,
}: {
  tutorial: TutorialManager;
  className?: string;
  /** The active Customization's name, if any — overrides the branded app name. */
  customizationName?: string | null;
}) {
  const { t } = useI18n();
  const { branding } = useAppConfig();

  if (!tutorial.promptVisible.value) {
    return null;
  }

  return (
    <div
      className={`sb-tutorial-prompt ${className}`}
      role="dialog"
      aria-modal="false"
      aria-labelledby="sb-tutorial-prompt-title"
    >
      <h3 className="sb-tutorial-prompt-title" id="sb-tutorial-prompt-title">
        {customizationName
          ? namesABible(customizationName)
            ? t("tutorial.promptTitle-named-bible", {
                name: nameAfterThe(customizationName),
                defaultValue:
                  "Welcome to the {{name}}. Would you like a tutorial?",
              })
            : t("tutorial.promptTitle-ministry", {
                name: nameAfterThe(customizationName),
                defaultValue:
                  "Welcome to the {{name}} Bible. Would you like a tutorial?",
              })
          : getBrandedAppText(
              t("tutorial.promptTitle", {
                defaultValue:
                  "Welcome to Seed Bible. Would you like a tutorial?",
              }),
              t,
              branding,
              customizationName
            )}
      </h3>
      <p className="sb-tutorial-prompt-body">
        {customizationName
          ? namesABible(customizationName)
            ? t("tutorial.promptBody-named-bible", {
                name: nameAfterThe(customizationName),
                defaultValue:
                  "A guided tour is available to help you learn the ins and outs of the {{name}}.",
              })
            : t("tutorial.promptBody-ministry", {
                name: nameAfterThe(customizationName),
                defaultValue:
                  "A guided tour is available to help you learn the ins and outs of the {{name}} Bible.",
              })
          : getBrandedAppText(
              t("tutorial.promptBody", {
                defaultValue:
                  "A guided tour is available to help you learn the ins and outs of Seed Bible.",
              }),
              t,
              branding,
              customizationName
            )}
      </p>
      <div className="sb-tutorial-prompt-actions">
        <Button variant="ghost" onClick={tutorial.dismissPrompt}>
          {t("tutorial.promptDecline", { defaultValue: "No, thanks" })}
        </Button>
        <Button variant="primary" onClick={tutorial.acceptPrompt}>
          {t("tutorial.promptAccept", { defaultValue: "Take the tour" })}
          <span className="sb-tutorial-prompt-arrow" aria-hidden="true">
            →
          </span>
        </Button>
      </div>
    </div>
  );
}
