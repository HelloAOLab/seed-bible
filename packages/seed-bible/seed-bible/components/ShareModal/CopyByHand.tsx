import "./shareModal.css";
import { useEffect, useRef } from "preact/hooks";
import { useI18n } from "../../i18n/I18nManager";
import { TextInput } from "../TextField/TextField";

/** What was to be copied, selected and ready, where the browser won't copy. */
export function CopyByHand(props: { text: string }) {
  const { t } = useI18n();
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    field.current?.select();
  }, []);
  return (
    <div className="sb-share">
      <p className="sb-share-note">
        {t("share-copy-by-hand", {
          defaultValue:
            "This browser didn't let us copy it for you. Select the text and copy it from here.",
        })}
      </p>
      <TextInput
        multiline
        inputRef={field}
        readOnly
        rows={6}
        spellcheck={false}
        aria-label={t("share-copy-by-hand-title", {
          defaultValue: "Copy it from here",
        })}
        value={props.text}
      />
    </div>
  );
}
