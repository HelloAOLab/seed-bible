import "./DisplayNamePrompt.css";
import { useSignal } from "@preact/signals";
import { useRef } from "preact/hooks";
import { useI18n } from "../../i18n/I18nManager";
import type { LoginManager } from "../../managers/LoginManager";
import type { OnboardingManager } from "../../managers/OnboardingManager";
import { getUserAnimalVisual } from "../../managers/SessionsManager";
import { visualAnonymousLabel } from "../../managers/Utils";
import { Avatar } from "../Avatar/Avatar";
import { Button } from "../Button/Button";
import { Dialog } from "../Dialog/Dialog";
import { TextField } from "../TextField/TextField";

/**
 * First-login name prompt: shown once when a brand-new account gets a blank
 * profile. Offers the Color + Icon default (matching their avatar) or a name
 * they type. Kept behind onboarding so it doesn't stack on the install card.
 *
 * Keeping the default leaves `name` empty — display surfaces resolve the
 * Color + Icon at render time — so the label stays in sync with the avatar
 * key and the user's language.
 */
export function DisplayNamePrompt({
  login,
  onboarding,
  className = "",
}: {
  login: Pick<
    LoginManager,
    "userId" | "profile" | "needsDisplayNamePrompt" | "updateProfile"
  >;
  onboarding: Pick<OnboardingManager, "step">;
  className?: string;
}) {
  const { t } = useI18n();
  const draftName = useSignal("");
  const inputRef = useRef<HTMLInputElement>(null);

  const userId = login.userId.value;
  if (
    !userId ||
    !login.needsDisplayNamePrompt.value ||
    onboarding.step.value !== "done"
  ) {
    return null;
  }

  const visual = getUserAnimalVisual(userId);
  const defaultName = visualAnonymousLabel(visual, t);

  const keepDefault = () => {
    // Saving an empty name writes a profile record so the account is no longer
    // brand-new on the next load — without this, os.getData still finds no
    // record and arms the prompt again on every page reload.
    login.updateProfile({ name: "" });
  };

  const saveName = () => {
    const name = draftName.value.trim();
    if (!name) {
      keepDefault();
      return;
    }
    login.updateProfile({ name });
  };

  return (
    <Dialog
      className={`sb-display-name-prompt ${className}`}
      title={t("display-name-prompt-title", {
        defaultValue: "Choose a display name",
      })}
      showClose={false}
      // Closing answers for good, so a tap outside to put the keyboard away
      // mustn't count as an answer.
      closeOnOutsideClick={false}
      initialFocusRef={inputRef}
      onClose={keepDefault}
    >
      <form
        className="sb-display-name-prompt-form"
        onSubmit={(event: Event) => {
          event.preventDefault();
          saveName();
        }}
      >
        <p className="sb-display-name-prompt-body">
          {t("display-name-prompt-body", {
            defaultValue:
              "Others will see this name in sessions. You can keep the default from your avatar, or pick your own.",
          })}
        </p>

        <div className="sb-display-name-prompt-preview">
          <Avatar imageUrl={null} visual={visual} title={defaultName} />
          <span className="sb-display-name-prompt-default">{defaultName}</span>
        </div>

        <TextField
          label={t("display-name-prompt-input-label", {
            defaultValue: "Your name",
          })}
          inputRef={inputRef}
          maxLength={100}
          value={draftName.value}
          placeholder={defaultName}
          onValueInput={(value) => {
            draftName.value = value;
          }}
        />

        <div className="sb-display-name-prompt-actions">
          <Button variant="ghost" type="button" onClick={keepDefault}>
            {t("display-name-prompt-keep-default", {
              defaultValue: "Keep default",
            })}
          </Button>
          <Button variant="primary" type="submit">
            {t("display-name-prompt-save", {
              defaultValue: "Save name",
            })}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
