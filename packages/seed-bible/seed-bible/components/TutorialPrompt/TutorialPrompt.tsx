import "./TutorialPrompt.css";
import { getBrandedAppText, useI18n } from "../../i18n/I18nManager";
import type { TutorialManager } from "../../managers/TutorialManager";
import { useAppConfig } from "../../app/appConfig";
import { Button } from "../Button/Button";
import { PromptCard } from "../PromptCard/PromptCard";
import { nameAfterThe, namesABible } from "../../managers/ShowcaseManager";

/**
 * First-run tutorial offer. A small card in the corner that invites the user to
 * take the guided tour, instead of launching it unannounced. Accepting starts
 * the tour; dismissing records it as seen (replayable from Settings).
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
    <PromptCard
      className={`sb-tutorial-prompt ${className}`}
      title={
        customizationName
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
            )
      }
      body={
        customizationName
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
            )
      }
      actions={
        <>
          <Button variant="ghost" onClick={tutorial.dismissPrompt}>
            {t("tutorial.promptDecline", { defaultValue: "No, thanks" })}
          </Button>
          <Button variant="primary" onClick={tutorial.acceptPrompt}>
            {t("tutorial.promptAccept", { defaultValue: "Take the tour" })}
            <span className="sb-tutorial-prompt-arrow" aria-hidden="true">
              →
            </span>
          </Button>
        </>
      }
    />
  );
}
