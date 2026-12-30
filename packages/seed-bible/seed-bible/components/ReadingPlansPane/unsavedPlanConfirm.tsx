import { useI18n } from "../../i18n/I18nManager";
import type { ModalManager } from "../../managers/ModalManager";
import { Button } from "../Button/Button";

const UNSAVED_PLAN_CONFIRM_MODAL_ID = "reading-plan-unsaved-changes-confirm";

function UnsavedPlanConfirmModalContent(props: {
  title: string | null;
  onKeep: () => void;
  onDiscard: () => void;
}) {
  const { title, onKeep, onDiscard } = props;
  const { t } = useI18n();

  return (
    <div className="sb-confirm-delete">
      <p className="sb-confirm-delete-message">
        {t("unsaved-reading-plan-confirm-message", {
          title:
            title?.trim() ||
            t("untitled-reading-plan", { defaultValue: "Untitled plan" }),
          defaultValue:
            'You have unsaved changes to "{{title}}". Starting a new plan discards them.',
        })}
      </p>
      <div className="sb-confirm-delete-actions">
        <Button onClick={onKeep}>
          {t("keep-changes", { defaultValue: "Keep changes" })}
        </Button>
        <Button variant="ghost" tone="danger" onClick={onDiscard}>
          {t("discard-changes", { defaultValue: "Discard changes" })}
        </Button>
      </div>
    </div>
  );
}

/**
 * Asks before a new plan replaces unsaved edits to a published one, named
 * because its editor may be closed. Keep closes the modal and leaves the
 * edits alone; Discard runs `onDiscard`.
 */
export function openUnsavedPlanConfirm(
  modals: ModalManager,
  planTitle: string | null,
  onDiscard: () => void
): void {
  modals.openModal({
    id: UNSAVED_PLAN_CONFIRM_MODAL_ID,
    title: {
      key: "unsaved-reading-plan-confirm-title",
      defaultValue: "Discard your changes?",
    },
    content: () => (
      <UnsavedPlanConfirmModalContent
        title={planTitle}
        onKeep={() => modals.closeModal(UNSAVED_PLAN_CONFIRM_MODAL_ID)}
        onDiscard={() => {
          modals.closeModal(UNSAVED_PLAN_CONFIRM_MODAL_ID);
          onDiscard();
        }}
      />
    ),
  });
}
