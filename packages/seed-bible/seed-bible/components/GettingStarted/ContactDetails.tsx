import "./ContactDetails.css";
import { useI18n } from "../../i18n/I18nManager";
import type { BrandingContact } from "../../managers/GettingStartedManager";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import { Button } from "../Button/Button";
import { copyWithToast, mailtoLink } from "./gettingStarted";

/** How to reach the person who prepared the Bible, spelled out to copy. */
export function ContactDetails(props: {
  state: SeedBibleState;
  contact: BrandingContact;
  className?: string;
}) {
  const { state, contact } = props;
  const { t } = useI18n();
  if (!contact.email) {
    return null;
  }
  const email = contact.email;
  return (
    <dl className={`sb-contact-details ${props.className ?? ""}`}>
      <div className="sb-contact-details-row">
        <dt className="sb-contact-details-label">
          {t("getting-started-contact-email-label", { defaultValue: "Email" })}
        </dt>
        <dd className="sb-contact-details-value">
          <a href={mailtoLink(email)} dir="ltr">
            {email}
          </a>
          <Button
            variant="ghost"
            size="sm"
            aria-label={t("getting-started-contact-copy-email", {
              name: contact.name,
              defaultValue: "Copy {{name}}'s email address",
            })}
            onClick={() =>
              void copyWithToast(state, email, {
                copied: t("copied", { defaultValue: "Copied" }),
                failed: t("copy-failed", {
                  defaultValue: "Couldn't copy to your clipboard.",
                }),
              })
            }
          >
            {t("copy", { defaultValue: "Copy" })}
          </Button>
        </dd>
      </div>
    </dl>
  );
}
