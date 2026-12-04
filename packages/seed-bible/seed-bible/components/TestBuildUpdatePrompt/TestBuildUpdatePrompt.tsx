import { useI18n } from "../../i18n/I18nManager";
import type { TestBuildUpdateManager } from "../../managers/TestBuildUpdateManager";
import { OfflinePromptCard } from "../OfflineDownloadPrompt/OfflinePromptCard";

/**
 * Tells testers using a native test build that a newer one is ready, with a
 * button to the store they install it from. Only test builds of the apps ever
 * find one (see {@link TestBuildUpdateManager}).
 */
export function TestBuildUpdatePrompt({
  updates,
  isMobile,
  className,
}: {
  updates: TestBuildUpdateManager;
  /** Phone-sized screen, where it opens as a bottom sheet. */
  isMobile: boolean;
  className?: string;
}) {
  const { t } = useI18n();
  const update = updates.available.value;

  if (!update) {
    return null;
  }

  const fromPlay = update.store === "google-play";

  return (
    <OfflinePromptCard
      isMobile={isMobile}
      className={className}
      icon="system_update"
      title={t("testBuildUpdate.title", {
        defaultValue: "New test build available",
      })}
      body={
        fromPlay
          ? t("testBuildUpdate.bodyGooglePlay", {
              build: update.build,
              defaultValue:
                "Build {{build}} is ready to install from Google Play.",
            })
          : t("testBuildUpdate.bodyTestFlight", {
              build: update.build,
              defaultValue:
                "Build {{build}} is ready to install from TestFlight.",
            })
      }
      actionLabel={
        fromPlay
          ? t("testBuildUpdate.openGooglePlay", {
              defaultValue: "Open Google Play",
            })
          : t("testBuildUpdate.openTestFlight", {
              defaultValue: "Open TestFlight",
            })
      }
      onAction={() => void updates.openStore()}
      dismissLabel={t("testBuildUpdate.notNow", { defaultValue: "Not now" })}
      onDismiss={() => updates.dismiss()}
    />
  );
}
