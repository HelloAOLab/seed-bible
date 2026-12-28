import { useEffect } from "preact/hooks";
import { useI18n } from "../../i18n/I18nManager";
import type { OfflineTranslationsManager } from "../../managers/OfflineTranslationsManager";
import { downloadTranslationWithToast } from "./downloadTranslationWithToast";
import { Button } from "../Button/Button";
import { PromptCard } from "../PromptCard/PromptCard";

/**
 * Suggests saving the translation for offline reading once a chapter that
 * failed to load has come back on a retry, so the next dropped connection
 * doesn't leave the reader stuck again.
 *
 * A small card pinned to a corner rather than a dialog: the reader has just
 * got their chapter back, and this shouldn't stand between them and it.
 * Whether there is anything to suggest is decided by
 * {@link OfflineTranslationsManager}.
 */
export function OfflineRecoveryToast({
  offline,
  toast,
  className = "",
}: {
  offline: OfflineTranslationsManager;
  toast: (message: string) => void;
  className?: string;
}) {
  const { t } = useI18n();
  const translation = offline.recoveryPrompt.value;

  useEffect(() => {
    if (!translation) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        offline.dismissRecoveryPrompt();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [translation]);

  if (!translation) {
    return null;
  }

  const save = async () => {
    offline.dismissRecoveryPrompt();
    await downloadTranslationWithToast(offline, translation, toast, t);
  };

  return (
    <PromptCard
      className={`sb-offline-recovery ${className}`}
      title={t("offlineRecovery.title", {
        abbreviation: translation.shortName,
        defaultValue: "Save {{abbreviation}} for offline reading?",
      })}
      body={t("offlineRecovery.body", {
        defaultValue:
          "That chapter didn't load the first time. With a download, you can keep reading even when your connection drops.",
      })}
      actions={
        <>
          <Button
            variant="ghost"
            className="sb-offline-recovery-btn-secondary"
            onClick={() => offline.dismissRecoveryPrompt()}
          >
            {t("offlineRecovery.notNow", { defaultValue: "Not now" })}
          </Button>
          <Button
            variant="primary"
            icon="download"
            className="sb-offline-recovery-btn-primary"
            onClick={() => void save()}
          >
            {t("offlineRecovery.download", { defaultValue: "Download" })}
          </Button>
        </>
      }
    />
  );
}
