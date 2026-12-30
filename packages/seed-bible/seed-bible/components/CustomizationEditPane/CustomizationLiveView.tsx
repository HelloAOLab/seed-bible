import "./CustomizationLiveView.css";
import { signal, useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import {
  parseWebsiteUrl,
  type SeedBibleCustomization,
} from "../../managers/CustomizationsManager";
import { v4 as uuid } from "uuid";
import {
  BrandingLiveSessionsError,
  isLiveSessionStale,
  MAX_LIVE_SESSION_DESCRIPTION_LENGTH,
  MAX_LIVE_SESSION_TITLE_LENGTH,
  type BrandingLiveSession,
  type BrandingLiveSessionDetails,
  liveSessionThumbnail,
} from "../../managers/BrandingLiveSessionsManager";
import { useI18n } from "../../i18n/I18nManager";
import { openConfirmDeleteModal } from "../ConfirmDeleteModal/ConfirmDeleteModal";
import { Button } from "../Button/Button";
import { IconButton } from "../IconButton/IconButton";
import { TextField } from "../TextField/TextField";
import {
  HeroImageField,
  HeroImageThumb,
} from "../HeroImageField/HeroImageField";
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
  sessionId: string
): string {
  const url = new URL(state.customizations.getShareLink(record));
  url.searchParams.set("sessionId", sessionId);
  return url.toString();
}

/**
 * The draft or running session the setup page opens with, or null for a new
 * session. Set just before showing the page, and cleared on leaving it.
 */
export const editingLiveSession = signal<BrandingLiveSession | null>(null);

/** Opens the setup page on `entry`, or on a blank session. */
function openLiveSetup(
  state: SeedBibleState,
  entry: BrandingLiveSession | null
): void {
  editingLiveSession.value = entry;
  state.showCustomizationEditorSection("live-setup");
}

/** The fields of `entry` the setup page edits. */
function detailsOf(entry: BrandingLiveSession): BrandingLiveSessionDetails {
  return {
    title: entry.title,
    description: entry.description,
    streamUrl: entry.streamUrl,
    thumbnailUrl: entry.thumbnailUrl,
  };
}

/**
 * Starts a session from what the setup page or a draft holds, then leaves the
 * editor for its tab. Stays, and says so, when it can't start. `onBusy` is
 * told when starting begins and ends, which is only once any unsaved edits
 * to the branding are settled; backing out of that question starts nothing.
 * `onDraftGone` runs when another member started or removed the draft first.
 */
function startLiveSession(
  state: SeedBibleState,
  leaveEditorFor: LeaveEditorFor,
  record: SeedBibleCustomization,
  details: BrandingLiveSessionDetails,
  draft: BrandingLiveSession | null,
  options: {
    t: Translate;
    onBusy: (busy: boolean) => void;
    onDraftGone: () => void;
  }
): void {
  const { t } = options;
  leaveEditorFor(async () => {
    options.onBusy(true);
    try {
      await state.app.startBrandingLiveSession(
        record,
        details,
        draft ?? undefined
      );
      editingLiveSession.value = null;
      return true;
    } catch (error) {
      if (
        error instanceof BrandingLiveSessionsError &&
        error.code === "draft_gone"
      ) {
        state.app.toast(draftGoneMessage(t));
        options.onDraftGone();
        return false;
      }
      console.error("Failed to start a live session:", error);
      state.app.toast(
        t("customization-live-start-failed", {
          defaultValue: "Couldn't start the session. Please try again.",
        })
      );
      return false;
    } finally {
      options.onBusy(false);
    }
  });
}

type Translate = ReturnType<typeof useI18n>["t"];

function draftGoneMessage(t: Translate): string {
  return t("customization-live-draft-gone", {
    defaultValue: "Someone else already started or removed this draft",
  });
}

/**
 * Joins a running session, or shows its tab if this device is in it
 * already, then leaves the editor for it.
 */
function joinLiveSession(
  state: SeedBibleState,
  leaveEditorFor: LeaveEditorFor,
  sessionId: string,
  onBusy: (busy: boolean) => void
): void {
  leaveEditorFor(async () => {
    onBusy(true);
    try {
      return await state.app.joinBrandingLiveSession(sessionId);
    } finally {
      onBusy(false);
    }
  });
}

/**
 * The editor's "Live" screen: the sessions the branding's members have
 * prepared or started, and a way to set up a new one.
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
  // The entry a Start or Join is under way for, so a second click doesn't
  // start or join it twice.
  const starting = useSignal<string | null>(null);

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

  const join = (entry: BrandingLiveSession, sessionId: string) =>
    joinLiveSession(state, leaveEditorFor, sessionId, (busy) => {
      starting.value = busy ? entry.id : null;
    });

  const copyLink = async (sessionId: string) => {
    try {
      await navigator.clipboard.writeText(
        liveSessionLink(state, record, sessionId)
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

  const remove = (entry: BrandingLiveSession) =>
    openConfirmDeleteModal(state.modals, {
      id: `remove-live-session-${entry.id}`,
      title: {
        key: "customization-live-remove-title",
        defaultValue: "Remove session?",
      },
      message: (translate) =>
        entry.status === "live" && !isLiveSessionStale(entry)
          ? translate("customization-live-remove-live-message", {
              title: entry.title,
              defaultValue:
                "{{title}} keeps running for the people in it, but it comes off this list and the Today screen, so nobody else can find it to join.",
            })
          : entry.status === "draft"
            ? translate("customization-live-remove-draft-message", {
                title: entry.title,
                defaultValue: "Delete the draft {{title}}?",
              })
            : translate("customization-live-remove-past-message", {
                title: entry.title,
                defaultValue: "Remove {{title}} from the list?",
              }),
      onConfirm: async () => {
        removing.value = entry.id;
        try {
          await state.brandingLiveSessions.remove(record, entry.id);
          sessions.value = (sessions.value ?? []).filter(
            (item) => item.id !== entry.id
          );
        } catch (error) {
          console.error("Failed to remove a live session:", error);
          throw error;
        } finally {
          removing.value = null;
        }
      },
      failedMessage: (translate) =>
        translate("customization-live-remove-failed", {
          defaultValue: "Couldn't remove the session from the list",
        }),
      toast: state.app.toast,
    });

  const startDraft = (draft: BrandingLiveSession) =>
    startLiveSession(state, leaveEditorFor, record, detailsOf(draft), draft, {
      t,
      onBusy: (busy) => {
        starting.value = busy ? draft.id : null;
      },
      onDraftGone: () => void reload(record),
    });

  const now = Date.now();
  const all = sessions.value ?? [];
  // One no member's device has said is running for a while has probably
  // ended without anyone able to mark it; it's no longer on the Today
  // screen either, so it's listed with the past ones.
  const quiet = (item: BrandingLiveSession) =>
    item.status === "live" && isLiveSessionStale(item, now);
  const live = all.filter((item) => item.status === "live" && !quiet(item));
  const drafts = all.filter((item) => item.status === "draft");
  const past = all.filter((item) => item.status === "ended" || quiet(item));

  const describe = (entry: BrandingLiveSession): string => {
    if (entry.status === "draft" || entry.startedAt === null) {
      return t("customization-live-draft-edited", {
        time: formatUpdated(entry.updatedAt, language, now),
        defaultValue: "Draft · edited {{time}}",
      });
    }
    if (quiet(entry)) {
      return t("customization-live-quiet", {
        time: formatUpdated(entry.lastSeenAt ?? entry.startedAt, language, now),
        defaultValue: "No one who can edit this has been in it since {{time}}",
      });
    }
    const started = formatUpdated(entry.startedAt, language, now);
    return entry.startedByName
      ? t("customization-live-started-by", {
          time: started,
          name: entry.startedByName,
          defaultValue: "Started {{time}} by {{name}}",
        })
      : t("customization-live-started", {
          time: started,
          defaultValue: "Started {{time}}",
        });
  };

  const busy = starting.value !== null || removing.value !== null;
  const renderSession = (entry: BrandingLiveSession) => {
    const sessionId = entry.status === "live" ? entry.sessionId : null;
    const thumbnail = liveSessionThumbnail(entry);
    return (
      <li key={entry.id} className="sb-cz-sessions-session">
        {thumbnail && (
          <HeroImageThumb url={thumbnail} className="sb-cz-sessions-thumb" />
        )}
        <span className="sb-cz-row-text">
          <span className="sb-cz-row-label" dir="auto">
            {entry.title}
          </span>
          {entry.description && (
            <span className="sb-cz-sessions-description" dir="auto">
              {entry.description}
            </span>
          )}
          <span className="sb-cz-row-hint" dir="auto">
            {describe(entry)}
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
          {sessionId && (
            <>
              <IconButton
                icon="edit"
                label={t("customization-live-edit", {
                  title: entry.title,
                  defaultValue: "Edit {{title}}",
                })}
                onClick={() => openLiveSetup(state, entry)}
              />
              <IconButton
                icon="content_copy"
                label={t("customization-live-copy-link", {
                  defaultValue: "Copy session link",
                })}
                onClick={() => void copyLink(sessionId)}
              />
              <Button
                size="sm"
                disabled={busy}
                loading={starting.value === entry.id}
                onClick={() => join(entry, sessionId)}
              >
                {t("customization-live-join", { defaultValue: "Join" })}
              </Button>
            </>
          )}
          {entry.status === "draft" && (
            <>
              <IconButton
                icon="edit"
                label={t("customization-live-edit", {
                  title: entry.title,
                  defaultValue: "Edit {{title}}",
                })}
                onClick={() => openLiveSetup(state, entry)}
              />
              <Button
                size="sm"
                disabled={busy}
                loading={starting.value === entry.id}
                onClick={() => startDraft(entry)}
              >
                {t("customization-live-start-draft", {
                  defaultValue: "Start",
                })}
              </Button>
            </>
          )}
          <IconButton
            icon="delete"
            label={t("customization-live-remove", {
              title: entry.title,
              defaultValue: "Remove {{title}} from the list",
            })}
            disabled={busy}
            onClick={() => remove(entry)}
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
                "Lead a group through the Bible in a shared session. Only you move between passages, highlight and play audio, and everyone who opens its link sees this Custom Branding.",
            })}
          </p>
          <Button
            variant="primary"
            icon="podcasts"
            onClick={() => openLiveSetup(state, null)}
          >
            {t("customization-live-new", { defaultValue: "New session" })}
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
            {drafts.length > 0 && (
              <>
                <h3 className="sb-cz-sessions-heading">
                  {t("customization-live-drafts", { defaultValue: "Drafts" })}
                </h3>
                <p className="sb-cz-row-hint">
                  {t("customization-live-drafts-hint", {
                    defaultValue:
                      "Only people who can edit this Custom Branding see drafts. They go live when you start them.",
                  })}
                </p>
                <ul className="sb-cz-sessions-list">
                  {drafts.map(renderSession)}
                </ul>
              </>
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
 * The page a session is set up on: its title, description, stream link and
 * thumbnail. A new session or a draft can be kept as a draft to finish and
 * start later, or started now, which leaves the editor for the session's
 * tab. A running session's details can be changed here too, for example to
 * add the stream link once the stream is up.
 */
export function CustomizationLiveSetupView(props: {
  state: SeedBibleState;
  leaveEditorFor: LeaveEditorFor;
}) {
  const { state, leaveEditorFor } = props;
  const { t } = useI18n();
  const record = state.customizations.editingCustomization.value;
  const opened = editingLiveSession.peek();
  // A session left over from another branding's editor isn't this one's.
  const entry =
    opened && record && opened.customizationId === record.id ? opened : null;
  const running = entry?.status === "live" ? entry : null;
  const draft = entry?.status === "draft" ? entry : null;
  const title = useSignal(entry?.title ?? "");
  const description = useSignal(entry?.description ?? "");
  const streamLink = useSignal(entry?.streamUrl ?? "");
  const thumbnailUrl = useSignal<string | null>(entry?.thumbnailUrl ?? null);
  const submitted = useSignal(false);
  const busy = useSignal<"draft" | "start" | "save" | null>(null);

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

  /** What was filled in, or null (showing why) when it isn't ready. */
  const readDetails = (): BrandingLiveSessionDetails | null => {
    submitted.value = true;
    if (!trimmedTitle || (streamLink.value.trim() && !streamUrl)) {
      return null;
    }
    return {
      title: trimmedTitle,
      description: description.value.trim() || null,
      streamUrl,
      thumbnailUrl: thumbnailUrl.value,
    };
  };

  const backToList = () => {
    editingLiveSession.value = null;
    state.showCustomizationEditorSection("live");
  };

  const saveDraft = async () => {
    const details = readDetails();
    if (!details) {
      return;
    }
    busy.value = "draft";
    const now = Date.now();
    try {
      if (draft) {
        // From the draft as stored now: another member may have started
        // it, and saving over that would take their session off the list.
        const saved = await state.brandingLiveSessions.update(
          record,
          draft.id,
          (current) =>
            current.status === "draft"
              ? { ...current, ...details, updatedAt: now }
              : null
        );
        if (!saved) {
          state.app.toast(draftGoneMessage(t));
          backToList();
          return;
        }
      } else {
        await state.brandingLiveSessions.save(record, {
          id: `live_${uuid()}`,
          customizationId: record.id,
          status: "draft",
          sessionId: null,
          ...details,
          createdAt: now,
          updatedAt: now,
          startedAt: null,
          startedBy: null,
          startedByName: null,
          endedAt: null,
        });
      }
      state.app.toast(
        t("customization-live-draft-saved", { defaultValue: "Draft saved" })
      );
      backToList();
    } catch (error) {
      console.error("Failed to save a live session draft:", error);
      state.app.toast(
        t("customization-live-draft-failed", {
          defaultValue: "Couldn't save the draft. Please try again.",
        })
      );
    } finally {
      busy.value = null;
    }
  };

  const saveChanges = async (session: BrandingLiveSession) => {
    const details = readDetails();
    if (!details) {
      return;
    }
    busy.value = "save";
    try {
      await state.app.updateBrandingLiveSession(record, session.id, details);
      backToList();
    } catch (error) {
      console.error("Failed to save a live session's changes:", error);
      const over =
        error instanceof BrandingLiveSessionsError && error.code === "not_live";
      state.app.toast(
        over
          ? t("customization-live-not-running", {
              defaultValue:
                "This session has ended, so its details can't be changed",
            })
          : t("customization-live-changes-failed", {
              defaultValue: "Couldn't save the changes. Please try again.",
            })
      );
      if (over) {
        backToList();
      }
    } finally {
      busy.value = null;
    }
  };

  const submit = (event: Event) => {
    event.preventDefault();
    if (running) {
      void saveChanges(running);
      return;
    }
    const details = readDetails();
    if (!details) {
      return;
    }
    startLiveSession(state, leaveEditorFor, record, details, draft, {
      t,
      onBusy: (isBusy) => {
        busy.value = isBusy ? "start" : null;
      },
      onDraftGone: backToList,
    });
  };

  return (
    <div className="sb-settings-page sb-cz-page">
      <form className="sb-settings-section sb-cz-body" onSubmit={submit}>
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
          multiline
          label={t("customization-live-description", {
            defaultValue: "Description",
          })}
          optional
          placeholder={t("customization-live-description-placeholder", {
            defaultValue: "What you'll read and talk about",
          })}
          hint={t("customization-live-description-hint", {
            defaultValue: "Shown with the session on the Today screen.",
          })}
          maxLength={MAX_LIVE_SESSION_DESCRIPTION_LENGTH}
          value={description.value}
          onValueInput={(value) => {
            description.value = value;
          }}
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
              "Where people can watch or listen along, like a YouTube or Facebook live stream. You can add it after the session starts.",
          })}
          value={streamLink.value}
          onValueInput={(value) => {
            streamLink.value = value;
          }}
          error={streamError}
          invalid={!!streamError}
        />
        <div className="sb-cz-sessions-field">
          <span className="sb-settings-field-label">
            {t("customization-live-thumbnail", { defaultValue: "Thumbnail" })}
          </span>
          <HeroImageField
            imageUrl={thumbnailUrl.value}
            modals={state.modals}
            gallery={state.gallery}
            onUpload={async (file) => {
              const url = await state.brandingLiveSessions.uploadThumbnail(
                record,
                file
              );
              thumbnailUrl.value = url;
              return url;
            }}
            onSelectPhoto={(url) => {
              thumbnailUrl.value = url;
              void state.gallery.rememberPhoto(url);
            }}
            onRemove={() => {
              thumbnailUrl.value = null;
            }}
          />
        </div>
        {running ? (
          <ul className="sb-cz-sessions-notes">
            <li>
              {t("customization-live-note-running", {
                defaultValue:
                  "This session is running. People already in it see the new title and stream link straight away, and the Today screen shows your changes within a minute.",
              })}
            </li>
          </ul>
        ) : (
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
            <li>
              {t("customization-live-note-draft", {
                defaultValue:
                  "Save it as a draft to finish later. Nobody else sees it until it starts.",
              })}
            </li>
          </ul>
        )}
        <div className="sb-cz-sessions-setup-actions">
          <Button variant="ghost" onClick={backToList}>
            {t("cancel", { defaultValue: "Cancel" })}
          </Button>
          {running ? (
            <Button
              type="submit"
              variant="primary"
              icon="check"
              loading={busy.value === "save"}
              disabled={busy.value !== null}
            >
              {t("customization-live-save-changes", {
                defaultValue: "Save changes",
              })}
            </Button>
          ) : (
            <>
              <Button
                variant="secondary"
                icon="draft"
                loading={busy.value === "draft"}
                disabled={busy.value !== null}
                onClick={() => void saveDraft()}
              >
                {t("customization-live-save-draft", {
                  defaultValue: "Save draft",
                })}
              </Button>
              <Button
                type="submit"
                variant="primary"
                icon="podcasts"
                loading={busy.value === "start"}
                disabled={busy.value !== null}
              >
                {t("customization-live-start-button", {
                  defaultValue: "Start session",
                })}
              </Button>
            </>
          )}
        </div>
      </form>
    </div>
  );
}
