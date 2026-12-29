import "./ImporterRemovedBanner.css";
import { useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { useI18n } from "../../i18n/I18nManager";
import type { SeedBibleCustomization } from "../../managers/CustomizationsManager";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import { Button } from "../Button/Button";

/**
 * Shown when the branding's team took the "Seed Bible importer" out of its
 * studio. Imports and feeds then run on people's own sign-ins and pause
 * when those end, so a Manager is offered to add it back.
 */
export function ImporterRemovedBanner(props: {
  state: SeedBibleState;
  record: SeedBibleCustomization;
  /** After the importer is back in the team. */
  onRestored?: () => void;
}) {
  const { state, record } = props;
  const { customContent, customizations } = state;
  const { t } = useI18n();
  const restoring = useSignal(false);
  const studioId = record.studioId;

  useEffect(() => {
    if (studioId) {
      void customContent.checkStudioImporter(studioId);
    }
  }, [studioId]);

  if (
    !studioId ||
    customContent.studioImporters.value.get(studioId) !== "removed"
  ) {
    return null;
  }
  const isManager = customizations.getStudioRole(record) === "admin";

  const restore = async () => {
    restoring.value = true;
    try {
      await customContent.restoreStudioImporter(studioId);
      state.app.toast(
        t("custom-content-importer-restored", {
          defaultValue:
            "The importer is back. Paused imports and feeds will carry on.",
        })
      );
      props.onRestored?.();
    } catch (error) {
      console.error("Couldn't add the importer back:", error);
      state.app.toast(
        t("custom-content-importer-restore-failed", {
          defaultValue: "Couldn't add the importer back. Please try again.",
        })
      );
    } finally {
      restoring.value = false;
    }
  };

  return (
    <div className="sb-importer-banner" role="alert">
      <span
        className="material-symbols-outlined sb-importer-banner-icon"
        aria-hidden="true"
      >
        warning
      </span>
      <div className="sb-importer-banner-body">
        <p className="sb-importer-banner-title">
          {t("custom-content-importer-removed", {
            defaultValue: "Seed Bible importer was removed from this team",
          })}
        </p>
        <p className="sb-importer-banner-text">
          {isManager
            ? t("custom-content-importer-removed-manager", {
                defaultValue:
                  "Imports and feeds now use the sign-in of whoever started them, and pause when that person is signed out. Add the importer back to let them run on their own.",
              })
            : t("custom-content-importer-removed-member", {
                defaultValue:
                  "Imports and feeds now use the sign-in of whoever started them, and pause when that person is signed out. Ask a Manager to add the importer back.",
              })}
        </p>
        {isManager && (
          <Button
            size="sm"
            icon="person_add"
            loading={restoring.value}
            onClick={() => void restore()}
          >
            {t("custom-content-importer-add-back", {
              defaultValue: "Add it back",
            })}
          </Button>
        )}
      </div>
    </div>
  );
}
