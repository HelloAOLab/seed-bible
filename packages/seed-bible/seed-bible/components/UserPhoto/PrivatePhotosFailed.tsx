import "./UserPhoto.css";
import { useI18n } from "../../i18n/I18nManager";
import { Button } from "../Button/Button";

/** Says the user's private photos couldn't be listed, and offers another try. */
export function PrivatePhotosFailed(props: { onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <div className="sb-private-photos-failed" role="alert">
      <span>
        {t("private-photos-load-failed", {
          defaultValue: "Couldn't load your private images.",
        })}
      </span>
      <Button size="sm" onClick={props.onRetry}>
        {t("try-again", { defaultValue: "Try again" })}
      </Button>
    </div>
  );
}
