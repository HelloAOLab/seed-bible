import "./CustomizationLiveView.css";
import { useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import {
  parseWebsiteUrl,
  type SeedBibleCustomization,
} from "../../managers/CustomizationsManager";
import {
  MAX_LIVE_SESSION_TITLE_LENGTH,
  type BrandingLiveSession,
} from "../../managers/BrandingLiveSessionsManager";
import { useI18n } from "../../i18n/I18nManager";
import { Button } from "../Button/Button";
import { IconButton } from "../IconButton/IconButton";
import { TextField } from "../TextField/TextField";
import { formatUpdated } from "./formatUpdated";

/**
 * Settles the editor's unsaved edits, runs `run`, and closes the editor if
 * it resolves true, so the session's tab shows.
 */
export type LeaveEditorFor = (run: () => Promise<boolean>) => void;

/** The link that joins `entry`, with the branding applied for whoever opens it. */
export function liveSessionLink(
  state: SeedBibleState,
  record: SeedBibleCustomization,
  entry: BrandingLiveSession
): string {
  const url = new URL(state.customizations.getShareLink(record));
  url.searchParams.set("sessionId", entry.sessionId);
  return url.toString();
}

/**
 * The editor's "Live" screen: the shared sessions the branding's members
 * have started, and a way to start one.
 */
export function CustomizationLiveView(props: {
  state: SeedBibleState;
  leaveEditorFor: LeaveEditorFor;
}) {
  const { state, leaveEditorFor } = props;
  const { t, language } = useI18n();
  const record = state.customizations.editingCustomization.value;
  const sessions = useSignal<BrandingLiveSession[] | null>(null);
  const loadFailed = useSignal(false);
  const removing = useSignal<string | null>(null);

  const reload = async (customization: SeedBibleCustomization) => {
    try {
      sessions.value = await state.brandingLiveSessions.list(customization);
      loadFailed.value = false;
    } catch (error) {
      console.error("Failed to list live sessions:", error);
      loadFailed.value = true;
    }
  };

  useEffect(() => {
    if (!record) {
      return;
    }
    sessions.value = null;
    void reload(record);
    // The list lives beside the branding, so only another branding or
    // studio needs a fresh one; edits to the draft don't.
  }, [record?.id, record?.studioId]);

  if (!record) {
    return null;
  }

  const join = (entry: BrandingLiveSession) =>
    leaveEditorFor(async () => {
      const open = state.tabs.tabs
        .peek()
        .find((tab) => tab.sharedSession?.id === entry.sessionId);
      if (open) {
        state.app.selectTab(open.id);
        return true;
      }
      try {
        await state.app.joinSharedSession(entry.sessionId);
        return true;
      } catch (error) {
        console.error("Failed to join a live session:", error);
        state.app.toast(
          t("session-join-failed", {
            defaultValue: "Couldn't join the shared session",
          })
        );
        return false;
      }
    });

  const copyLink = async (entry: BrandingLiveSession) => {
    try {
      await navigator.clipboard.writeText(
        liveSessionLink(state, record, entry)
      );
    } catch (error) {
      console.error("Failed to copy the live session link.", error);
      state.app.toast(
        t("customization-live-link-copy-failed", {
          defaultValue: "Couldn't copy the session link",
        })
      );
      return;
    }
    state.app.toast(
      t("customization-live-link-copied", {
        defaultValue: "Session link copied to clipboard",
      })
    );
  };

  const remove = async (entry: BrandingLiveSession) => {
    removing.value = entry.sessionId;
    try {
      await state.brandingLiveSessions.remove(record, entry.sessionId);
      sessions.value = (sessions.value ?? []).filter(
        (item) => item.sessionId !== entry.sessionId
      );
    } catch (error) {
      console.error("Failed to remove a live session:", error);
      state.app.toast(
        t("customization-live-remove-failed", {
          defaultValue: "Couldn't remove the session from the list",
        })
      );
    } finally {
      removing.value = null;
    }
  };

  const now = Date.now();
  const live = (sessions.value ?? []).filter((item) => item.endedAt === null);
  const past = (sessions.value ?? []).filter((item) => item.endedAt !== null);

  const renderSession = (entry: BrandingLiveSession) => {
    const started = formatUpdated(entry.startedAt, language, now);
    const isLive = entry.endedAt === null;
    return (
      <li key={entry.sessionId} className="sb-cz-sessions-session">
        <span className="sb-cz-row-text">
          <span className="sb-cz-row-label" dir="auto">
            {entry.title}
          </span>
          <span className="sb-cz-row-hint" dir="auto">
            {entry.startedByName
              ? t("customization-live-started-by", {
                  time: started,
                  name: entry.startedByName,
                  defaultValue: "Started {{time}} by {{name}}",
                })
              : t("customization-live-started", {
                  time: started,
                  defaultValue: "Started {{time}}",
                })}
          </span>
          {entry.streamUrl && (
            <a
              className="sb-cz-sessions-stream-link"
              href={entry.streamUrl}
              target="_blank"
              rel="noopener noreferrer"
              dir="auto"
            >
              {entry.streamUrl}
            </a>
          )}
        </span>
        <span className="sb-cz-sessions-actions">
          {isLive && (
            <>
              <IconButton
                icon="content_copy"
                label={t("customization-live-copy-link", {
                  defaultValue: "Copy session link",
                })}
                onClick={() => void copyLink(entry)}
              />
              <Button size="sm" onClick={() => join(entry)}>
                {t("customization-live-join", { defaultValue: "Join" })}
              </Button>
            </>
          )}
          <IconButton
            icon="delete"
            label={t("customization-live-remove", {
              title: entry.title,
              defaultValue: "Remove {{title}} from the list",
            })}
            disabled={removing.value !== null}
            onClick={() => void remove(entry)}
          />
        </span>
      </li>
    );
  };

  return (
    <div className="sb-settings-page sb-cz-page">
      <section className="sb-settings-section sb-cz-body">
        <div className="sb-cz-sessions-intro">
          <p>
            {t("customization-live-explainer", {
              defaultValue:
                "Lead a group through the Bible in a shared session. Only you move between passages, highlight and play audio, and everyone who joins sees this Custom Branding.",
            })}
          </p>
          <Button
            variant="primary"
            icon="podcasts"
            onClick={() => state.showCustomizationEditorSection("live-setup")}
          >
            {t("customization-live-start", {
              defaultValue: "Start a session",
            })}
          </Button>
        </div>

        {loadFailed.value ? (
          <p className="sb-cz-sessions-note" role="alert">
            {t("customization-live-load-failed", {
              defaultValue: "Couldn't load this Custom Branding's sessions.",
            })}
          </p>
        ) : sessions.value === null ? (
          <p className="sb-cz-row-hint">
            {t("customization-live-loading", {
              defaultValue: "Loading sessions…",
            })}
          </p>
        ) : (
          <>
            <h3 className="sb-cz-sessions-heading">
              {t("customization-live-now", { defaultValue: "Live now" })}
            </h3>
            {live.length === 0 ? (
              <p className="sb-cz-row-hint">
                {t("customization-live-none", {
                  defaultValue: "No sessions are running.",
                })}
              </p>
            ) : (
              <ul className="sb-cz-sessions-list">{live.map(renderSession)}</ul>
            )}
            {past.length > 0 && (
              <>
                <h3 className="sb-cz-sessions-heading">
                  {t("customization-live-past", {
                    defaultValue: "Past sessions",
                  })}
                </h3>
                <ul className="sb-cz-sessions-list">
                  {past.map(renderSession)}
                </ul>
              </>
            )}
          </>
        )}
      </section>
    </div>
  );
}

/**
 * The page a new live session is set up on: its title and stream link. Starts
 * the session, then leaves the editor for the session's tab.
 */
export function CustomizationLiveSetupView(props: {
  state: SeedBibleState;
  leaveEditorFor: LeaveEditorFor;
}) {
  const { state, leaveEditorFor } = props;
  const { t } = useI18n();
  const record = state.customizations.editingCustomization.value;
  const title = useSignal("");
  const streamLink = useSignal("");
  const submitted = useSignal(false);
  const starting = useSignal(false);

  if (!record) {
    return null;
  }

  const trimmedTitle = title.value.trim();
  const streamUrl = streamLink.value.trim()
    ? parseWebsiteUrl(streamLink.value)
    : null;
  const titleError =
    submitted.value && !trimmedTitle
      ? t("customization-live-title-required", {
          defaultValue: "Give the session a title.",
        })
      : undefined;
  const streamError =
    submitted.value && streamLink.value.trim() && !streamUrl
      ? t("customization-live-stream-invalid", {
          defaultValue: "Enter a link to a website, like https://youtube.com/…",
        })
      : undefined;

  const start = (event: Event) => {
    event.preventDefault();
    submitted.value = true;
    if (!trimmedTitle || (streamLink.value.trim() && !streamUrl)) {
      return;
    }
    leaveEditorFor(async () => {
      starting.value = true;
      try {
        await state.app.startBrandingLiveSession(record, {
          title: trimmedTitle,
          streamUrl,
        });
        return true;
      } catch (error) {
        console.error("Failed to start a live session:", error);
        state.app.toast(
          t("customization-live-start-failed", {
            defaultValue: "Couldn't start the session. Please try again.",
          })
        );
        return false;
      } finally {
        starting.value = false;
      }
    });
  };

  return (
    <div className="sb-settings-page sb-cz-page">
      <form className="sb-settings-section sb-cz-body" onSubmit={start}>
        <TextField
          label={t("customization-live-title", { defaultValue: "Title" })}
          placeholder={t("customization-live-title-placeholder", {
            defaultValue: "Sunday service",
          })}
          maxLength={MAX_LIVE_SESSION_TITLE_LENGTH}
          value={title.value}
          onValueInput={(value) => {
            title.value = value;
          }}
          error={titleError}
          invalid={!!titleError}
        />
        <TextField
          label={t("customization-live-stream-link", {
            defaultValue: "Stream link",
          })}
          optional
          type="url"
          inputMode="url"
          autoComplete="url"
          spellcheck={false}
          placeholder="https://"
          hint={t("customization-live-stream-hint", {
            defaultValue:
              "Where people can watch or listen along, like a YouTube or Facebook live stream.",
          })}
          value={streamLink.value}
          onValueInput={(value) => {
            streamLink.value = value;
          }}
          error={streamError}
          invalid={!!streamError}
        />
        <ul className="sb-cz-sessions-notes">
          <li>
            {t("customization-live-note-host", {
              defaultValue:
                "Only you can move between passages, highlight and play audio for everyone. You can make someone a co-host once the session starts.",
            })}
          </li>
          <li>
            {t("customization-live-note-follow", {
              defaultValue: "People who join follow along where you read.",
            })}
          </li>
        </ul>
        <div className="sb-cz-sessions-setup-actions">
          <Button
            variant="ghost"
            onClick={() => state.showCustomizationEditorSection("live")}
          >
            {t("cancel", { defaultValue: "Cancel" })}
          </Button>
          <Button
            type="submit"
            variant="primary"
            icon="podcasts"
            loading={starting.value}
          >
            {t("customization-live-start-button", {
              defaultValue: "Start session",
            })}
          </Button>
        </div>
      </form>
    </div>
  );
}
