import "./WelcomeKit.css";
import { useI18n } from "../../i18n/I18nManager";
import type { SeedBibleCustomization } from "../../managers/CustomizationsManager";
import { ACCOUNT_MCP_URL } from "../../managers/GettingStartedManager";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import { namesABible } from "../../managers/ShowcaseManager";
import { Button } from "../Button/Button";
import { Dialog } from "../Dialog/Dialog";
import { MaterialIcon } from "../icons";
import { CopyField } from "./CopyField";
import { ContactAvatar } from "./ContactAvatar";
import { useBrandingContact } from "./gettingStarted";

/**
 * The welcome kit a ministry sees right after claiming its sample: what the
 * Bible is now theirs to do, how to connect an AI assistant, how to bring in
 * their team, and who to ask. The editor's Getting started screen keeps it.
 */
export function WelcomeKitDialog(props: {
  state: SeedBibleState;
  record: SeedBibleCustomization;
  /** Leaves the editor for the Bible itself. */
  onGoToBible: () => void;
}) {
  const { state, record } = props;
  const { t } = useI18n();
  const contact = useBrandingContact(state, record).value;
  const close = () => state.gettingStarted.closeWelcomeKit();
  const goTo = (section: "start" | "people") => {
    close();
    state.showCustomizationEditorSection(section);
  };

  const title = namesABible(record.name)
    ? t("welcome-kit-title-named-bible", {
        name: record.name,
        defaultValue: "The {{name}} is yours.",
      })
    : t("welcome-kit-title", {
        name: record.name,
        defaultValue: "The {{name}} Bible is yours.",
      });

  return (
    <Dialog
      className="sb-welcome-kit"
      title={title}
      onClose={close}
      footer={
        <div className="sb-welcome-kit-footer">
          <p className="sb-welcome-kit-footnote">
            {t("welcome-kit-find-later", {
              defaultValue:
                "You'll find this any time under Getting started in your Bible's editor.",
            })}
          </p>
          <Button
            variant="primary"
            shape="pill"
            onClick={() => {
              close();
              props.onGoToBible();
            }}
          >
            {t("welcome-kit-go-to-bible", { defaultValue: "Go to your Bible" })}
          </Button>
        </div>
      }
    >
      <p className="sb-welcome-kit-lead">
        {t("welcome-kit-lead", {
          defaultValue:
            "Your church's Bible is set up and ready to customize. You can place your sermons and teaching notes directly alongside Scripture, manage who has access, and share it with your congregation whenever you're ready.",
        })}
      </p>
      <ul className="sb-welcome-kit-items">
        <li className="sb-welcome-kit-item">
          <span className="sb-welcome-kit-icon" aria-hidden="true">
            <MaterialIcon>auto_awesome</MaterialIcon>
          </span>
          <div className="sb-welcome-kit-item-body">
            <h3 className="sb-welcome-kit-item-title">
              {t("getting-started-assistant-title", {
                defaultValue: "Let an AI assistant handle the setup",
              })}
            </h3>
            <p>
              {t("welcome-kit-assistant-text", {
                defaultValue:
                  'Connect Claude, ChatGPT, or another AI assistant to take care of repetitive tasks, like "Put each sermon beside the passage it teaches." Paste this link into your assistant to get started.',
              })}
            </p>
            <CopyField
              state={state}
              id="sb-welcome-kit-mcp-url"
              label={t("getting-started-assistant-address", {
                defaultValue: "Address for your AI assistant",
              })}
              value={ACCOUNT_MCP_URL}
            />
            <Button
              variant="ghost"
              size="sm"
              className="sb-welcome-kit-link"
              onClick={() => goTo("start")}
            >
              {t("welcome-kit-assistant-steps", {
                defaultValue: "Step-by-step: connect your AI assistant",
              })}
            </Button>
          </div>
        </li>
        <li className="sb-welcome-kit-item">
          <span className="sb-welcome-kit-icon" aria-hidden="true">
            <MaterialIcon>person_add</MaterialIcon>
          </span>
          <div className="sb-welcome-kit-item-body">
            <h3 className="sb-welcome-kit-item-title">
              {t("getting-started-team-title", {
                defaultValue: "Bring in your team",
              })}
            </h3>
            <p>
              {t("getting-started-team-text", {
                defaultValue:
                  "Add staff, elders, or volunteers who help manage your church's teaching. Editors can add and update content; Managers can also add and remove team members.",
              })}
            </p>
            <div>
              <Button shape="pill" onClick={() => goTo("people")}>
                {t("getting-started-team-invite", {
                  defaultValue: "Invite your team",
                })}
              </Button>
            </div>
          </div>
        </li>
        {contact && (
          <li className="sb-welcome-kit-item">
            <ContactAvatar name={contact.name} />
            <div className="sb-welcome-kit-item-body">
              <h3 className="sb-welcome-kit-item-title">
                {t("getting-started-contact-title", {
                  name: contact.name,
                  defaultValue: "Questions? Talk to {{name}}",
                })}
              </h3>
              <p>
                {t("getting-started-contact-text", {
                  name: contact.name,
                  ministry: contact.preparedFor,
                  defaultValue:
                    "{{name}} at AO Lab put together this initial setup for {{ministry}}. Reach out anytime if you hit a snag or want help tailoring it for your church.",
                })}
              </p>
              {contact.email && (
                <a href={`mailto:${contact.email}`} dir="ltr">
                  {contact.email}
                </a>
              )}
            </div>
          </li>
        )}
      </ul>
    </Dialog>
  );
}
