import "./TutorialPrompt.css";
import { getBrandedAppText, useI18n } from "../../i18n/I18nManager";
import type { TutorialManager } from "../../managers/TutorialManager";
import { useAppConfig } from "../../app/appConfig";
import { Button } from "../Button/Button";
import {
  namesABible,
  rememberedShowcase,
} from "../../managers/ShowcaseManager";
import { buildShowcasePath } from "../../managers/ShowcasePath";

/** The sample branding the prompt is shown in, when it's one. */
export interface TutorialPromptSample {
  /** The ministry it was prepared for. */
  ministry: string;
  brandingId: string;
}

/**
 * First-run tutorial offer. A small card pinned to the top-right of the screen
 * that invites the user to take the guided tour, shown once onboarding is done
 * instead of launching the tour unannounced. Accepting starts the tour;
 * dismissing records the tour as seen (replayable from Settings).
 *
 * In a sample branding it welcomes the visitor to "your Bible" and names the
 * ministry it was prepared for, and taking the tour opens the sample's
 * showcase page when this browser has seen it, since that page is the tour of
 * what was made for them; otherwise the usual tour starts.
 */
export function TutorialPrompt({
  tutorial,
  className = "",
  customizationName,
  sample,
}: {
  tutorial: TutorialManager;
  className?: string;
  /** The active Customization's name, if any — overrides the branded app name. */
  customizationName?: string | null;
  sample?: TutorialPromptSample | null;
}) {
  const { t, language } = useI18n();
  const { branding, basePath } = useAppConfig();

  if (!tutorial.promptVisible.value) {
    return null;
  }

  const showcaseToken = sample && rememberedShowcase(sample.brandingId);
  const showcaseUrl = showcaseToken
    ? `${basePath}${buildShowcasePath({ language, token: showcaseToken })}`
    : null;

  return (
    <div
      className={`sb-tutorial-prompt ${className}`}
      role="dialog"
      aria-modal="false"
      aria-labelledby="sb-tutorial-prompt-title"
    >
      <h3 className="sb-tutorial-prompt-title" id="sb-tutorial-prompt-title">
        {sample
          ? t("tutorial.samplePromptTitle", {
              defaultValue: "Welcome to your Bible. Would you like a tutorial?",
            })
          : customizationName
            ? namesABible(customizationName)
              ? t("tutorial.promptTitle-named-bible", {
                  name: customizationName,
                  defaultValue:
                    "Welcome to the {{name}}. Would you like a tutorial?",
                })
              : t("tutorial.promptTitle-ministry", {
                  name: customizationName,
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
        {sample
          ? t("tutorial.samplePromptBody", {
              ministry: sample.ministry,
              defaultValue: `This is a sample prepared for ${sample.ministry} by AO Lab`,
            })
          : customizationName
            ? namesABible(customizationName)
              ? t("tutorial.promptBody-named-bible", {
                  name: customizationName,
                  defaultValue:
                    "A guided tour is available to help you learn the ins and outs of the {{name}}.",
                })
              : t("tutorial.promptBody-ministry", {
                  name: customizationName,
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
        <Button
          variant="primary"
          {...(showcaseUrl
            ? {
                href: showcaseUrl,
                // Settles the offer as "No, thanks" does, so it isn't made
                // again when they come back from the showcase.
                onClick: tutorial.dismissPrompt,
              }
            : { onClick: tutorial.acceptPrompt })}
        >
          {t("tutorial.promptAccept", { defaultValue: "Take the tour" })}
          <span className="sb-tutorial-prompt-arrow" aria-hidden="true">
            →
          </span>
        </Button>
      </div>
    </div>
  );
}
