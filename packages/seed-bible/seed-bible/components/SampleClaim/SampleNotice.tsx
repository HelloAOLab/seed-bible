import "./SampleNotice.css";
import { useI18n } from "../../i18n";
import type { SeedBibleCustomization } from "../../managers/CustomizationsManager";
import { Button } from "../Button/Button";

/**
 * The card on Today that says the branding is a sample AO Lab prepared, with
 * its "Make it yours" claim. `compact` is the one-line version for the Welcome
 * screen, where it sits above the greeting; `full` explains what claiming
 * does, above the personalized sections.
 */
export function SampleNotice({
  customization,
  variant,
  onClaim,
}: {
  customization: SeedBibleCustomization | null;
  variant: "compact" | "full";
  onClaim: () => void;
}) {
  const { t } = useI18n();
  const sample = customization?.sample;
  // Claiming needs the studio the branding lives in.
  if (!sample || !customization.studioId) {
    return null;
  }
  const ministry = sample.preparedFor;

  const tag = (
    <span className="sb-sample-notice-tag">
      {t("sample-banner-label", { defaultValue: "Sample" })}
    </span>
  );
  const claimButton = (
    <Button
      className="sb-sample-notice-claim"
      size="sm"
      variant="primary"
      shape="pill"
      onClick={onClaim}
    >
      {t("sample-make-it-yours", { defaultValue: "Make it yours" })}
    </Button>
  );

  return (
    <section
      className={`sb-sample-notice sb-sample-notice-${variant}`}
      aria-label={t("sample-banner-label", { defaultValue: "Sample" })}
    >
      {variant === "compact" ? (
        <>
          <div className="sb-sample-notice-text">
            {tag}
            <span>
              {t("sample-notice-prepared-for", {
                ministry,
                defaultValue: `Prepared for ${ministry} by AO Lab`,
              })}
            </span>
          </div>
          {claimButton}
        </>
      ) : (
        <>
          <div className="sb-sample-notice-text">
            {tag}
            <h2 className="sb-sample-notice-title">
              {t("sample-notice-title", {
                ministry,
                defaultValue: `A Bible made for ${ministry}`,
              })}
            </h2>
            <p className="sb-sample-notice-description">
              {t("sample-notice-description", {
                domain: sample.domain,
                defaultValue: `AO Lab set this up so your team can see it in action. Claim it with an email address at ${sample.domain} to edit it and share it with your church.`,
              })}
            </p>
          </div>
          {claimButton}
        </>
      )}
    </section>
  );
}
