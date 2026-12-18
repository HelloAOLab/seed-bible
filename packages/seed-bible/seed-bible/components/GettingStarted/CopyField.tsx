import "./CopyField.css";
import "../visuallyHidden.inline.css";
import { useI18n } from "../../i18n/I18nManager";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import { Button } from "../Button/Button";
import { copyWithToast } from "./gettingStarted";

/** A read-only address beside a Copy button, such as the AI assistant's. */
export function CopyField(props: {
  state: SeedBibleState;
  id: string;
  label: string;
  value: string;
  /** Whether Copy is the main action where the field shows. */
  primary?: boolean;
  className?: string;
}) {
  const { t } = useI18n();
  return (
    <div className={`sb-copy-field ${props.className ?? ""}`}>
      <label className="sb-visually-hidden" htmlFor={props.id}>
        {props.label}
      </label>
      <input
        id={props.id}
        className="sb-copy-field-input"
        readOnly
        value={props.value}
        dir="ltr"
        onFocus={(event) => event.currentTarget.select()}
      />
      <Button
        variant={props.primary ? "primary" : "secondary"}
        onClick={() =>
          void copyWithToast(props.state, props.value, {
            copied: t("copied", { defaultValue: "Copied" }),
            failed: t("copy-failed", {
              defaultValue: "Couldn't copy to your clipboard.",
            }),
          })
        }
      >
        {t("copy", { defaultValue: "Copy" })}
      </Button>
    </div>
  );
}
