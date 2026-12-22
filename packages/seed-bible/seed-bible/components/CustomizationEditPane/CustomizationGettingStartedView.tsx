import "./CustomizationGettingStartedView.css";
import "../visuallyHidden.inline.css";
import { useSignal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { useI18n } from "../../i18n/I18nManager";
import type { SeedBibleCustomization } from "../../managers/CustomizationsManager";
import {
  ACCOUNT_MCP_URL,
  AI_ASSISTANT_GUIDE_URL,
} from "../../managers/GettingStartedManager";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import { Button } from "../Button/Button";
import { ContactAvatar } from "../GettingStarted/ContactAvatar";
import { ContactDetails } from "../GettingStarted/ContactDetails";
import { CopyField } from "../GettingStarted/CopyField";
import {
  copyWithToast,
  gettingStartedSteps,
  mailtoLink,
  useBrandingContact,
  useTeamSize,
  type GettingStartedStep,
  type GettingStartedStepId,
  type TeamSize,
} from "../GettingStarted/gettingStarted";
import { MaterialIcon } from "../icons";
import { canSetUpCustomDomain } from "./CustomizationDomainView";

type Translate = ReturnType<typeof useI18n>["t"];
type AssistantApp = "claude" | "chatgpt" | "other";

/**
 * The editor's Getting started screen: the welcome kit's steps, ticked off
 * as they're done, with the person who prepared the Bible beside them.
 */
export function CustomizationGettingStartedView(props: {
  state: SeedBibleState;
}) {
  const { state } = props;
  const record = state.customizations.editingCustomization.value;
  if (!record) {
    return null;
  }
  return <GettingStarted state={state} record={record} />;
}

function GettingStarted(props: {
  state: SeedBibleState;
  record: SeedBibleCustomization;
}) {
  const { state, record } = props;
  const { t } = useI18n();
  const teamSize = useTeamSize(state, record).value;
  const contact = useBrandingContact(state, record).value;
  const steps = gettingStartedSteps({
    assistantConnected: state.gettingStarted.isAssistantConnected(record.id),
    teamSize,
    customDomain: record.customDomain,
    offersDomain: canSetUpCustomDomain(state, record),
  });
  const doneCount = steps.filter((step) => step.done).length;
  const allDone = doneCount === steps.length;
  // The step opened by hand, "none" once the open one was closed by hand,
  // or else (null) the first one left to do.
  const chosen = useSignal<GettingStartedStepId | "none" | null>(null);
  const openStep =
    chosen.value === "none"
      ? null
      : (chosen.value ?? steps.find((step) => !step.done)?.id ?? null);

  return (
    <div className="sb-settings-page sb-cz-page">
      <div className="sb-settings-section sb-cz-body sb-gs">
        <p className="sb-cz-intro">
          {t("getting-started-intro", {
            defaultValue:
              "Your church's Bible is set up and ready to customize. These steps help you add your teaching, bring in your team, and share it with your congregation when you're ready.",
          })}
        </p>
        <div className="sb-gs-progress">
          <progress
            className="sb-gs-progress-bar"
            max={steps.length}
            value={doneCount}
            aria-label={t("getting-started-progress-label", {
              defaultValue: "Getting started progress",
            })}
          />
          <span>
            {t("getting-started-progress", {
              done: doneCount,
              total: steps.length,
              defaultValue: "{{done}} of {{total}} done",
            })}
          </span>
        </div>

        <div className="sb-gs-layout">
          <div className="sb-gs-steps">
            {allDone && <ReadyToShare state={state} record={record} />}
            {steps.map((step) => (
              <StepCard
                key={step.id}
                t={t}
                step={step}
                summary={stepSummary(t, step, record, teamSize)}
                open={openStep === step.id}
                onToggle={() => {
                  chosen.value = openStep === step.id ? "none" : step.id;
                }}
              >
                {step.id === "assistant" && (
                  <AssistantStep state={state} record={record} step={step} />
                )}
                {step.id === "team" && <TeamStep state={state} />}
                {step.id === "domain" && <DomainStep state={state} />}
              </StepCard>
            ))}
          </div>

          <aside className="sb-gs-aside">
            {contact && (
              <section
                className="sb-gs-card sb-gs-contact"
                aria-labelledby="sb-gs-contact-title"
              >
                <div className="sb-gs-contact-person">
                  <ContactAvatar name={contact.name} />
                  <h3 id="sb-gs-contact-title" className="sb-gs-card-title">
                    {t("getting-started-contact-title", {
                      name: contact.name,
                      defaultValue: "Questions? Talk to {{name}}",
                    })}
                  </h3>
                </div>
                <p className="sb-gs-text">
                  {t("getting-started-contact-text", {
                    name: contact.name,
                    ministry: contact.preparedFor,
                    defaultValue:
                      "{{name}} at AO Lab put together this initial setup for {{ministry}}. Reach out anytime if you hit a snag or want help tailoring it for your church.",
                  })}
                </p>
                <ContactDetails state={state} contact={contact} />
                {contact.email && (
                  <Button
                    variant="primary"
                    shape="pill"
                    icon="mail"
                    href={mailtoLink(contact.email)}
                  >
                    {t("getting-started-contact-email", {
                      name: contact.name,
                      defaultValue: "Email {{name}}",
                    })}
                  </Button>
                )}
              </section>
            )}
            <Button
              variant="secondary"
              size="sm"
              icon="redeem"
              onClick={() => state.gettingStarted.openWelcomeKit(record.id)}
            >
              {t("getting-started-open-welcome-kit", {
                defaultValue: "Open the welcome kit",
              })}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                state.gettingStarted.setHidden(record.id, true);
                state.showCustomizationEditorSection(null);
              }}
            >
              {t("getting-started-hide", {
                defaultValue: "Hide Getting started",
              })}
            </Button>
          </aside>
        </div>
      </div>
    </div>
  );
}

function stepTitle(t: Translate, id: GettingStartedStepId): string {
  switch (id) {
    case "assistant":
      return t("getting-started-assistant-title", {
        defaultValue: "Let an AI assistant handle the setup",
      });
    case "team":
      return t("getting-started-team-title", {
        defaultValue: "Bring in your team",
      });
    case "domain":
      return t("getting-started-domain-title", {
        defaultValue: "Use your own web address",
      });
  }
}

/** The line a step shows while it's closed. */
function stepSummary(
  t: Translate,
  step: GettingStartedStep,
  record: SeedBibleCustomization,
  teamSize: TeamSize
): string {
  switch (step.id) {
    case "assistant":
      return step.done
        ? t("getting-started-assistant-done", {
            defaultValue: "Connected",
          })
        : t("getting-started-assistant-summary", {
            defaultValue:
              "Let it add sermons, update details and more for you.",
          });
    case "team":
      return step.done && typeof teamSize === "number"
        ? t("getting-started-team-done", {
            size: teamSize,
            defaultValue: "{{size}} people on your team",
          })
        : t("getting-started-team-summary", {
            defaultValue: "Add the people who help with your teaching.",
          });
    case "domain":
      return step.done && record.customDomain
        ? t("getting-started-domain-done", {
            domain: record.customDomain,
            defaultValue: "{{domain}} is live",
          })
        : t("getting-started-domain-summary", {
            defaultValue:
              "Give your Bible an address that's easy to share with your congregation.",
          });
  }
}

function StepCard(props: {
  t: Translate;
  step: GettingStartedStep;
  summary: string;
  open: boolean;
  onToggle: () => void;
  children: ComponentChildren;
}) {
  const { t, step } = props;
  const bodyId = `sb-gs-step-${step.id}`;
  return (
    <section
      className={`sb-gs-card sb-gs-step${props.open ? " sb-gs-step-open" : ""}${
        step.done ? " sb-gs-step-done" : ""
      }`}
    >
      <button
        type="button"
        className="sb-gs-step-header"
        aria-expanded={props.open}
        aria-controls={bodyId}
        onClick={props.onToggle}
      >
        <span className="sb-gs-step-mark" aria-hidden="true">
          {step.done && <MaterialIcon>check</MaterialIcon>}
        </span>
        <span className="sb-visually-hidden">
          {step.done
            ? t("getting-started-step-done", { defaultValue: "Done:" })
            : t("getting-started-step-todo", { defaultValue: "To do:" })}
        </span>
        <span className="sb-gs-step-heading">
          <span className="sb-gs-step-title">{stepTitle(t, step.id)}</span>
          <span className="sb-gs-step-summary" dir="auto">
            {props.summary}
          </span>
        </span>
        <MaterialIcon className="sb-gs-step-chevron">
          {props.open ? "expand_less" : "expand_more"}
        </MaterialIcon>
      </button>
      {props.open && (
        <div id={bodyId} className="sb-gs-step-body">
          {props.children}
        </div>
      )}
    </section>
  );
}

function assistantSteps(t: Translate, app: AssistantApp): string[] {
  switch (app) {
    case "claude":
      return [
        t("getting-started-claude-1", {
          defaultValue:
            "In Claude, open Settings, then Connectors, and choose Add custom connector.",
        }),
        t("getting-started-claude-2", {
          defaultValue:
            "Name it Seed Bible, paste the address below, and choose Add.",
        }),
        t("getting-started-claude-3", {
          defaultValue:
            "Choose Connect and sign in with the email you use for Seed Bible.",
        }),
      ];
    case "chatgpt":
      return [
        t("getting-started-chatgpt-1", {
          defaultValue:
            "In ChatGPT, open Settings, then Apps, then Advanced settings, and turn on Developer mode.",
        }),
        t("getting-started-chatgpt-2", {
          defaultValue:
            "Back in Apps, choose Create. Name it Seed Bible, paste the address below, and choose OAuth for authentication.",
        }),
        t("getting-started-chatgpt-3", {
          defaultValue:
            "Choose Create, then sign in with the email you use for Seed Bible.",
        }),
      ];
    case "other":
      return [
        t("getting-started-other-1", {
          defaultValue:
            "In your AI app's settings, look for Connectors, Integrations, Tools or MCP servers, and add a new one.",
        }),
        t("getting-started-other-2", {
          defaultValue:
            "Name it Seed Bible and paste the address below. If it asks what kind of connection it is, choose Remote or HTTP.",
        }),
        t("getting-started-other-3", {
          defaultValue:
            "When the app asks, sign in with the email you use for Seed Bible.",
        }),
      ];
  }
}

function AssistantStep(props: {
  state: SeedBibleState;
  record: SeedBibleCustomization;
  step: GettingStartedStep;
}) {
  const { state, record, step } = props;
  const { t } = useI18n();
  const app = useSignal<AssistantApp>("claude");
  const apps: { id: AssistantApp; label: string }[] = [
    { id: "claude", label: "Claude" },
    { id: "chatgpt", label: "ChatGPT" },
    {
      id: "other",
      label: t("getting-started-other-app", { defaultValue: "Another app" }),
    },
  ];
  const prompts = [
    t("getting-started-prompt-series", {
      defaultValue:
        "Add our sermon series on Romans to my Seed Bible, with each sermon beside the passage it teaches.",
    }),
    t("getting-started-prompt-playlist", {
      defaultValue:
        "Add every video from our YouTube sermon playlist to my Seed Bible's content library.",
    }),
    t("getting-started-prompt-about", {
      defaultValue:
        "Update my Seed Bible's About card with our service times and address.",
    }),
    t("getting-started-prompt-look", {
      defaultValue:
        "Change my Seed Bible's colors and logo to match our church's website.",
    }),
  ];

  return (
    <>
      <p className="sb-gs-text">
        {t("getting-started-assistant-text", {
          defaultValue:
            "Connect Claude, ChatGPT, or another AI assistant to take care of repetitive tasks, like adding sermons beside the passages they teach, updating your About card, or setting up your web address. It signs in as you, so it can only change Bibles you manage.",
        })}
      </p>
      <div
        className="sb-gs-apps"
        role="group"
        aria-label={t("getting-started-which-app", {
          defaultValue: "Your AI app",
        })}
      >
        {apps.map((option) => (
          <Button
            key={option.id}
            size="sm"
            shape="pill"
            variant={app.value === option.id ? "primary" : "secondary"}
            aria-pressed={app.value === option.id}
            onClick={() => {
              app.value = option.id;
            }}
          >
            {option.label}
          </Button>
        ))}
      </div>
      <ol className="sb-gs-instructions">
        {assistantSteps(t, app.value).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ol>
      <CopyField
        state={state}
        id="sb-gs-mcp-url"
        label={t("getting-started-assistant-address", {
          defaultValue: "Address for your AI assistant",
        })}
        value={ACCOUNT_MCP_URL}
        primary
      />
      <h4 className="sb-gs-subheading">
        {t("getting-started-try-asking", { defaultValue: "Then try asking" })}
      </h4>
      <ul className="sb-gs-prompts">
        {prompts.map((prompt) => (
          <li key={prompt} className="sb-gs-prompt">
            <span>{prompt}</span>
            <Button
              variant="ghost"
              size="sm"
              icon="content_copy"
              onClick={() =>
                void copyWithToast(state, prompt, {
                  copied: t("copied", { defaultValue: "Copied" }),
                  failed: t("copy-failed", {
                    defaultValue: "Couldn't copy to your clipboard.",
                  }),
                })
              }
            >
              {t("copy", { defaultValue: "Copy" })}
            </Button>
          </li>
        ))}
      </ul>
      <div className="sb-gs-actions">
        <Button
          shape="pill"
          icon={step.done ? "undo" : "check"}
          onClick={() =>
            state.gettingStarted.setAssistantConnected(record.id, !step.done)
          }
        >
          {step.done
            ? t("getting-started-mark-not-done", {
                defaultValue: "Mark as not done",
              })
            : t("getting-started-mark-done", { defaultValue: "Mark as done" })}
        </Button>
        <Button
          variant="ghost"
          href={AI_ASSISTANT_GUIDE_URL}
          target="_blank"
          icon="open_in_new"
          iconPosition="end"
        >
          {t("getting-started-assistant-guide", {
            defaultValue: "Full guide: build a custom Bible with AI",
          })}
        </Button>
      </div>
    </>
  );
}

function TeamStep(props: { state: SeedBibleState }) {
  const { t } = useI18n();
  const roles = [
    {
      who: t("getting-started-role-pastors", {
        defaultValue: "Pastors and elders",
      }),
      role: t("customization-role-manager", { defaultValue: "Manager" }),
      why: t("getting-started-role-pastors-why", {
        defaultValue: "Shape the Bible with you and invite others.",
      }),
    },
    {
      who: t("getting-started-role-staff", {
        defaultValue: "Staff who prepare teaching",
      }),
      role: t("customization-role-editor", { defaultValue: "Editor" }),
      why: t("getting-started-role-staff-why", {
        defaultValue: "Add sermons, notes and series beside the text.",
      }),
    },
    {
      who: t("getting-started-role-media", {
        defaultValue: "Media volunteers",
      }),
      role: t("customization-role-editor", { defaultValue: "Editor" }),
      why: t("getting-started-role-media-why", {
        defaultValue: "Keep videos and links current each week.",
      }),
    },
  ];
  return (
    <>
      <p className="sb-gs-text">
        {t("getting-started-team-text", {
          defaultValue:
            "Add staff, elders, or volunteers who help manage your church's teaching. Editors can add and update content; Managers can also add and remove team members.",
        })}
      </p>
      <h4 className="sb-gs-subheading">
        {t("getting-started-who-to-invite", { defaultValue: "Who to invite" })}
      </h4>
      <ul className="sb-gs-roles">
        {roles.map((role) => (
          <li key={role.who} className="sb-gs-role">
            <span className="sb-gs-role-who">{role.who}</span>
            <span className="sb-gs-role-name">{role.role}</span>
            <span className="sb-gs-role-why">{role.why}</span>
          </li>
        ))}
      </ul>
      <div className="sb-gs-actions">
        <Button
          variant="primary"
          shape="pill"
          icon="group_add"
          onClick={() => props.state.showCustomizationEditorSection("people")}
        >
          {t("getting-started-team-invite", {
            defaultValue: "Invite your team",
          })}
        </Button>
      </div>
    </>
  );
}

function DomainStep(props: { state: SeedBibleState }) {
  const { state } = props;
  const { t } = useI18n();
  const prompt = t("getting-started-prompt-domain", {
    defaultValue:
      "Set up bible.yourchurch.org for my Seed Bible and tell me what to add to our DNS.",
  });
  return (
    <>
      <p className="sb-gs-text">
        {t("getting-started-domain-text", {
          defaultValue:
            "Give your Bible an address under your church's own website, like bible.yourchurch.org. It's easy to say from the pulpit and to print in a bulletin.",
        })}
      </p>
      <h4 className="sb-gs-subheading">
        {t("getting-started-domain-ask", {
          defaultValue: "Your AI assistant can set it up. Try asking:",
        })}
      </h4>
      <ul className="sb-gs-prompts">
        <li className="sb-gs-prompt">
          <span>{prompt}</span>
          <Button
            variant="ghost"
            size="sm"
            icon="content_copy"
            onClick={() =>
              void copyWithToast(state, prompt, {
                copied: t("copied", { defaultValue: "Copied" }),
                failed: t("copy-failed", {
                  defaultValue: "Couldn't copy to your clipboard.",
                }),
              })
            }
          >
            {t("copy", { defaultValue: "Copy" })}
          </Button>
        </li>
      </ul>
      <div className="sb-gs-actions">
        <Button
          variant="primary"
          shape="pill"
          icon="language"
          onClick={() => state.showCustomizationEditorSection("domain")}
        >
          {t("getting-started-domain-set-up", {
            defaultValue: "Set it up yourself",
          })}
        </Button>
      </div>
    </>
  );
}

function ReadyToShare(props: {
  state: SeedBibleState;
  record: SeedBibleCustomization;
}) {
  const { state, record } = props;
  const { t } = useI18n();
  const ideas = [
    {
      title: t("getting-started-idea-sunday", {
        defaultValue: "Read from it together on Sunday",
      }),
      text: t("getting-started-idea-sunday-text", {
        defaultValue:
          "Open a passage on screen and invite everyone to read along on their phones.",
      }),
    },
    {
      title: t("getting-started-idea-bulletin", {
        defaultValue: "Put the link in your bulletin and slides",
      }),
      text: t("getting-started-idea-bulletin-text", {
        defaultValue: "People can open it during the sermon and follow along.",
      }),
    },
    {
      title: t("getting-started-idea-recap", {
        defaultValue: "Send it with this week's sermon recap",
      }),
      text: t("getting-started-idea-recap-text", {
        defaultValue:
          "A link to the passage you preached helps people keep reading on Monday.",
      }),
    },
    {
      title: t("getting-started-idea-groups", {
        defaultValue: "Hand it to your small group leaders",
      }),
      text: t("getting-started-idea-groups-text", {
        defaultValue: "Groups can read and discuss from the same Bible.",
      }),
    },
  ];
  return (
    <section className="sb-gs-card sb-gs-ready" aria-labelledby="sb-gs-ready">
      <h3 id="sb-gs-ready" className="sb-gs-card-title">
        {t("getting-started-ready-title", {
          defaultValue: "Your Bible is ready to share",
        })}
      </h3>
      <p className="sb-gs-text">
        {t("getting-started-ready-text", {
          defaultValue:
            "Everything's set up. When you're ready, here are some ways to share it with your congregation.",
        })}
      </p>
      <CopyField
        state={state}
        id="sb-gs-share-link"
        label={t("getting-started-share-link", {
          defaultValue: "Your Bible's link",
        })}
        value={state.customizations.getShareLink(record)}
        primary
      />
      <h4 className="sb-gs-subheading">
        {t("getting-started-ideas", { defaultValue: "Ideas for sharing it" })}
      </h4>
      <ol className="sb-gs-ideas">
        {ideas.map((idea) => (
          <li key={idea.title}>
            <span className="sb-gs-idea-title">{idea.title}</span>
            <span className="sb-gs-idea-text">{idea.text}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
