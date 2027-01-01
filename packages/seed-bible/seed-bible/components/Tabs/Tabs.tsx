import { Popover } from "../Popover/Popover";
import { BrandLogo } from "../BrandAbout/BrandLogo";
import { EmptyState } from "../EmptyState/EmptyState";
import { TooltipTrigger } from "../TooltipTrigger/TooltipTrigger";
import "./Tabs.inline.css";
import "./Tabs.css";
import { useSignal } from "@preact/signals";
import {
  comparePlaylistSaves,
  compareSaves,
  DEFAULT_SAVE_CATEGORY,
  formatSaveVerse,
  playlistOfSave,
  saveBelongsToCategory,
  type PlaylistSave,
  type PlaylistSaveTarget,
  type SaveVerse,
} from "../../managers/SavesManager";
import { translationShortName } from "../../managers/BibleDataManager";
import type { ReaderTab } from "../../managers/TabsManager";
import {
  TAB_SLOT_LAYOUT_OPTIONS,
  type TabSlotLayoutId,
} from "../../managers/TabsLayoutManager";
import {
  closeContextMenus,
  ContextMenuItem,
  ContextMenuWithButton,
} from "../../components/ContextMenu/ContextMenu";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import { MaterialIcon, StarIcon } from "../../components/icons";
import { CustomizableIcon } from "../CustomizableIcon/CustomizableIcon";
import { PaneLayoutPreview } from "../PaneLayoutPreview/PaneLayoutPreview";
import { SettingsPage } from "../../components/SettingsPage/SettingsPage";
import { ShareModal } from "../ShareModal/shareModal";
import {
  AskToComeBackButton,
  getParticipantLocation,
} from "../SessionParticipants/participantLocations";
import {
  TabSessionParticipants,
  isTabParticipantsListExpanded,
} from "../SessionParticipants/SessionParticipants";
import {
  getReaderShareLink,
  openShareModal,
} from "../../managers/BibleToolsManager";
import {
  isConnectedUserHost,
  VIEWING_AREA_HOSTS_ONLY_MIN_USERS,
  type BibleReadingSession,
  type ViewingAreaVisibility,
  getConnectedUserVisualKey,
  getUserAnimalVisual,
  getSessionUrl,
} from "../../managers/SessionsManager";
import { safeLocalStorage } from "../../app/localStorage";
import { shareViaDevice } from "../../app/shareViaDevice";
import { useI18n } from "../../i18n/I18nManager";
import { formatList } from "../../i18n/I18nContext";
import {
  handleGridKeyNav,
  handleHorizontalListKeyNav,
} from "../../app/keyboardNav";
import {
  Avatar,
  SessionUserAvatar,
  getUserDisplayName,
  getUserSessionRole,
  sessionRoleLabel,
  sortUsersByRole,
} from "../Avatar/Avatar";
import type { ComponentChildren } from "preact";
import { useEffect, useId, useRef } from "preact/hooks";
import { chatHasOtherPeople } from "../../managers/ChatsManager";
import {
  displayNameOf,
  trimmedOrNull,
  visualAnonymousLabel,
} from "../../managers/Utils";
import { useAppConfig } from "../../app/appConfig";
import { SessionQRCode } from "../SessionQRCode/SessionQRCode";
import {
  ParticipantFriendButton,
  ParticipantName,
  rowsWithFriendButton,
} from "../FriendsPane/ParticipantFriendButton";
import {
  ParticipantFollowButton,
  openSessionParticipantsModal,
} from "../FollowReading/ParticipantFollowButton";
import { openReaderLocation } from "./openReaderLocation";
import { openConfirmDeleteModal } from "../ConfirmDeleteModal/ConfirmDeleteModal";
import { useScrollEdgeFadeRef } from "../useScrollEdgeFade";
import { durationMs } from "../../app/styles/sharedTokens";
import {
  BookmarkGlyph,
  BookmarkStackIcon,
  BookmarksPanel,
  bookmarkButtonLabel,
  DASHED_OUTLINE_OPACITY,
  DASHED_OUTLINE_STROKE,
} from "../Bookmarks/Bookmarks";
import { CloseButton } from "../CloseButton/CloseButton";
import { Button } from "../Button/Button";
import { TextInput } from "../TextField/TextField";
import { IconButton } from "../IconButton/IconButton";
import { SettingRow } from "../SettingRow/SettingRow";
import { Checkbox } from "../Checkbox/Checkbox";
import { Switch, SwitchIndicator } from "../Switch/Switch";

interface SidebarProps {
  state: SeedBibleState;
}

interface TabsProps {
  state: SeedBibleState;
  closeLayoutMenu: () => void;
  effectivelyCollapsed: boolean;
}

interface TabsHeaderProps {
  state: SeedBibleState;
  effectivelyCollapsed: boolean;
  panelsEnabled: boolean;
  paneLayout: TabSlotLayoutId | "single";
  isLayoutMenuOpen: boolean;
  /** The tour step that points at the picker is holding it open. */
  layoutMenuHeldByTour: boolean;
  toggleLayoutMenu: () => void;
  closeLayoutMenu: () => void;
  setLayout: (layout: TabSlotLayoutId) => void;
}

interface SettingsProps {
  state: SeedBibleState;
}

const HIGHLIGHT_DURATION_OPTIONS: { label: string; value: number | null }[] = [
  { label: "∞", value: null },
  { label: "8s", value: 8 },
  { label: "16s", value: 16 },
  { label: "20s", value: 20 },
];

/**
 * Modal content: host-side controls for a shared session. Ported from
 * develop's "Scripture Navigation" panel.
 *
 * - "Only Host can navigate" toggles `allowedNavigators` between `null`
 *   (everyone) and `[hostUserId]` (host only).
 * - "Only Host can highlight" toggles `allowedDecorators` the same way.
 * - Highlight duration picker writes `highlightDurationSeconds`.
 * - "Viewing areas" writes `viewingAreaVisibility`: everyone, hosts only, or
 *   automatic (everyone below `VIEWING_AREA_HOSTS_ONLY_MIN_USERS`, hosts only
 *   from that many on).
 * - "End Session" removes the tab (which disposes the session and removes
 *   its registry entry automatically via `wrapSessionLifecycle`).
 *
 * Non-host participants see the current settings and who's there, but can't
 * change them. Everyone can add the other participants as friends.
 */
/**
 * localStorage flag: once the host ticks "Don't show this again" in the
 * close-confirmation dialog, subsequent host-closes skip the dialog and end
 * the session directly.
 */
const SESSION_CLOSE_CONFIRM_DISMISSED_KEY =
  "sb-session-close-confirm-dismissed";

function isSessionCloseConfirmDismissed(): boolean {
  return (
    safeLocalStorage.getItem(SESSION_CLOSE_CONFIRM_DISMISSED_KEY) === "true"
  );
}

/**
 * True when the local client is the host or a co-host of the given session.
 */
export function isLocalSessionHost(
  state: SeedBibleState,
  session: BibleReadingSession
): boolean {
  return isConnectedUserHost(session.options.value, {
    userId: state.login.userId.value,
    connectionId: state.os.connectionId,
  });
}

function SessionSettingsModalContent(props: {
  state: SeedBibleState;
  session: BibleReadingSession;
  onEndSession: () => void;
  onClose: () => void;
}) {
  const { state, session, onEndSession, onClose } = props;
  const { t } = useI18n();
  const options = session.options.value;
  const hostId = options.hostUserId;
  const isHost = isLocalSessionHost(state, session);

  const onlyHostNavigate =
    Array.isArray(options.allowedNavigators) &&
    options.allowedNavigators.length > 0;
  const onlyHostHighlight =
    Array.isArray(options.allowedDecorators) &&
    options.allowedDecorators.length > 0;
  const shareTranslation = options.shareTranslation;
  const sessionUrl = getSessionUrl(session);

  const urlCopied = useSignal(false);
  const copySessionUrl = () => {
    try {
      navigator.clipboard.writeText(sessionUrl.href);
      urlCopied.value = true;
      setTimeout(() => {
        urlCopied.value = false;
      }, 1200);
    } catch (error) {
      console.error("Failed to copy session URL.", error);
    }
  };

  const setNavigatorsOnlyHost = (onlyHost: boolean) => {
    if (!isHost || !hostId) return;
    session.updateOptions({
      allowedNavigators: onlyHost ? [hostId] : null,
    });
  };

  const setDecoratorsOnlyHost = (onlyHost: boolean) => {
    if (!isHost || !hostId) return;
    session.updateOptions({
      allowedDecorators: onlyHost ? [hostId] : null,
    });
  };

  const setHighlightDuration = (seconds: number | null) => {
    if (!isHost) return;
    session.updateOptions({ highlightDurationSeconds: seconds });
  };

  const setShareTranslation = (share: boolean) => {
    if (!isHost) return;
    session.updateOptions({ shareTranslation: share });
  };

  const viewingAreaVisibility = options.viewingAreaVisibility ?? "auto";
  const setViewingAreaVisibility = (visibility: ViewingAreaVisibility) => {
    if (!isHost) return;
    session.updateOptions({ viewingAreaVisibility: visibility });
  };

  const setCoHost = (coHostKey: string, makeCoHost: boolean) => {
    if (!isHost) return;
    const existing = options.coHostUserIds ?? [];
    const next = makeCoHost
      ? existing.includes(coHostKey)
        ? existing
        : [...existing, coHostKey]
      : existing.filter((id) => id !== coHostKey);
    session.updateOptions({ coHostUserIds: next });
  };

  // The host is listed like any other user, with a "Host" badge, but can't be
  // promoted, so their row shows no co-host action.
  const participants = sortUsersByRole(session.connectedUsers.value, options);
  const friendButtonRows = rowsWithFriendButton(participants);

  return (
    <div className="sb-session-settings">
      <div className="sb-session-settings-scroll">
        <div className="sb-session-settings-url">
          <span className="sb-session-settings-label">
            {t("session-url", { defaultValue: "Session URL" })}
          </span>
          <div className="sb-session-settings-url-row">
            <span
              className="sb-session-settings-url-value"
              title={sessionUrl.href}
            >
              {sessionUrl.href}
            </span>
            <IconButton
              className="sb-session-settings-copy-url"
              icon={urlCopied.value ? "check" : "content_copy"}
              label={
                urlCopied.value
                  ? t("copied", { defaultValue: "Copied" })
                  : t("copy", { defaultValue: "Copy" })
              }
              onClick={copySessionUrl}
            />
          </div>
        </div>

        <SessionQRCode url={sessionUrl.href} modals={state.modals} />

        {!isHost && (
          <p className="sb-session-settings-note">
            {t("session-settings-host-only_note", {
              defaultValue: "Only the session host can change these settings.",
            })}
          </p>
        )}

        <div className="sb-session-settings-section">
          <div className="sb-session-settings-section-title">
            {t("session-settings-section-navigation", {
              defaultValue: "Navigation",
            })}
          </div>

          <SettingRow
            label={t("session-settings-host-only_navigate", {
              defaultValue: "Only host can navigate",
            })}
            description={
              onlyHostNavigate
                ? t("session-settings-navigate-desc_host", {
                    defaultValue:
                      "Only the host can change the passage for everyone.",
                  })
                : t("session-settings-navigate-desc_all", {
                    defaultValue:
                      "Everyone in the session can change the passage.",
                  })
            }
          >
            <Switch
              checked={onlyHostNavigate}
              disabled={!isHost}
              onToggled={(checked) => {
                setNavigatorsOnlyHost(checked);
              }}
            />
          </SettingRow>

          <SettingRow
            label={t("session-settings-host-only_highlight", {
              defaultValue: "Only host can highlight",
            })}
            description={
              onlyHostHighlight
                ? t("session-settings-highlight-desc_host", {
                    defaultValue: "Only the host can highlight for everyone.",
                  })
                : t("session-settings-highlight-desc_all", {
                    defaultValue: "Everyone in the session can highlight.",
                  })
            }
          >
            <Switch
              checked={onlyHostHighlight}
              disabled={!isHost}
              onToggled={(checked) => {
                setDecoratorsOnlyHost(checked);
              }}
            />
          </SettingRow>

          <div className="sb-session-settings-duration">
            <div className="sb-session-settings-duration-title">
              {t("session-settings-highlight-duration", {
                defaultValue: "Highlight for",
              })}
            </div>
            <div
              className="sb-session-settings-duration-options"
              role="radiogroup"
              onKeyDown={(event) => {
                handleHorizontalListKeyNav(event, event.currentTarget);
              }}
            >
              {HIGHLIGHT_DURATION_OPTIONS.map((option) => {
                const selected =
                  options.highlightDurationSeconds === option.value;
                return (
                  <button
                    key={option.label}
                    type="button"
                    className={`sb-session-settings-duration-option${selected ? " sb-session-settings-duration-option-selected" : ""}`}
                    disabled={!isHost}
                    onClick={() => setHighlightDuration(option.value)}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="sb-session-settings-section">
            <div className="sb-session-settings-label">
              {t("session-settings-verse-effects", {
                defaultValue: "Verse selection effects",
              })}
            </div>

            <div
              className="sb-session-settings-duration-options"
              role="group"
              aria-label={t("session-settings-verse-effects", {
                defaultValue: "Verse selection effects",
              })}
            >
              {(
                [
                  {
                    value: "hosts-only",
                    label: t("session-settings-verse-effects-hosts-only"),
                  },
                  {
                    value: "everyone",
                    label: t("session-settings-verse-effects-everyone"),
                  },
                  {
                    value: "none",
                    label: t("session-settings-verse-effects-none"),
                  },
                ] as const
              ).map((option) => {
                const selected =
                  options.verseSelectionEffectVisibility === option.value;

                return (
                  <button
                    key={option.value}
                    type="button"
                    className={`sb-session-settings-duration-option${
                      selected
                        ? " sb-session-settings-duration-option-selected"
                        : ""
                    }`}
                    aria-pressed={selected}
                    onClick={() => {
                      session.updateOptions({
                        verseSelectionEffectVisibility: option.value,
                      });
                    }}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>

            <p className="sb-session-settings-description">
              {options.verseSelectionEffectVisibility === "hosts-only"
                ? t("session-settings-verse-effects-desc-hosts", {
                    defaultValue: "Show effects when a host selects a verse.",
                  })
                : options.verseSelectionEffectVisibility === "everyone"
                  ? t("session-settings-verse-effects-desc-everyone", {
                      defaultValue: "Show effects when anyone selects a verse.",
                    })
                  : t("session-settings-verse-effects-desc-none", {
                      defaultValue:
                        "Verse selection effects are turned off for everyone.",
                    })}
            </p>
          </div>
        </div>

        <div className="sb-session-settings-section">
          <div className="sb-session-settings-section-title">
            {t("session-settings-following", { defaultValue: "Following" })}
          </div>
          <div
            className="sb-session-settings-follow-options"
            role="radiogroup"
            aria-label={t("session-settings-following", {
              defaultValue: "Following",
            })}
          >
            {(
              [
                ["everyone", "session-settings-follow-everyone"],
                ["hosts-only", "session-settings-follow-hosts-only"],
                ["auto-host", "session-settings-follow-auto-host"],
                ["off", "session-settings-follow-off"],
              ] as const
            ).map(([value, labelKey]) => {
              const selected = (options.followMode ?? "everyone") === value;
              return (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  className={`sb-session-settings-follow-option${
                    selected
                      ? " sb-session-settings-follow-option-selected"
                      : ""
                  }`}
                  disabled={!isHost}
                  onClick={() => {
                    if (!isHost) return;
                    session.updateOptions({ followMode: value });
                  }}
                >
                  {t(labelKey)}
                </button>
              );
            })}
          </div>
          <p className="sb-session-settings-description">
            {(options.followMode ?? "everyone") === "hosts-only"
              ? t("session-settings-follow-hosts-only-desc", {
                  defaultValue:
                    "Anyone can follow a host. Nobody follows automatically.",
                })
              : (options.followMode ?? "everyone") === "auto-host"
                ? t("session-settings-follow-auto-host-desc", {
                    defaultValue:
                      "People follow the host when they join. They can still follow someone else.",
                  })
                : (options.followMode ?? "everyone") === "off"
                  ? t("session-settings-follow-off-desc", {
                      defaultValue: "Following is turned off for everyone.",
                    })
                  : t("session-settings-follow-everyone-desc", {
                      defaultValue:
                        "Anyone can follow anyone else. Nobody follows automatically.",
                    })}
          </p>
        </div>

        <div className="sb-session-settings-section">
          <div className="sb-session-settings-section-title">
            {t("session-settings-viewing-areas", {
              defaultValue: "Viewing areas",
            })}
          </div>

          <div
            className="sb-session-settings-duration-options"
            role="group"
            aria-label={t("session-settings-viewing-areas", {
              defaultValue: "Viewing areas",
            })}
          >
            {(
              [
                {
                  value: "auto",
                  label: t("session-settings-viewing-areas-auto", {
                    defaultValue: "Automatic",
                  }),
                },
                {
                  value: "everyone",
                  label: t("session-settings-viewing-areas-everyone", {
                    defaultValue: "Everyone",
                  }),
                },
                {
                  value: "hosts-only",
                  label: t("session-settings-viewing-areas-hosts-only", {
                    defaultValue: "Hosts only",
                  }),
                },
              ] as const
            ).map((option) => {
              const selected = viewingAreaVisibility === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  className={`sb-session-settings-duration-option${
                    selected
                      ? " sb-session-settings-duration-option-selected"
                      : ""
                  }`}
                  aria-pressed={selected}
                  disabled={!isHost}
                  onClick={() => setViewingAreaVisibility(option.value)}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
          <p className="sb-session-settings-description">
            {viewingAreaVisibility === "everyone"
              ? t("session-settings-viewing-areas-desc-everyone", {
                  defaultValue:
                    "Show where everyone is reading. Each person can still hide the other bars on their own screen.",
                })
              : viewingAreaVisibility === "hosts-only"
                ? t("session-settings-viewing-areas-desc-hosts", {
                    defaultValue: "Show where the hosts are reading.",
                  })
                : t("session-settings-viewing-areas-desc-auto", {
                    count: VIEWING_AREA_HOSTS_ONLY_MIN_USERS,
                    defaultValue:
                      "Show everyone's place when fewer than {{count}} people are here, and only hosts when there are {{count}} or more.",
                  })}
          </p>
        </div>

        <div className="sb-session-settings-section">
          <div className="sb-session-settings-section-title">
            {t("session-settings-section-sharing", { defaultValue: "Sharing" })}
          </div>

          <SettingRow
            label={t("session-settings-share-translation", {
              defaultValue: "Share translation",
            })}
            description={
              shareTranslation
                ? t("session-settings-share-translation-desc_shared", {
                    defaultValue:
                      "Everyone reads the same translation. Changing it updates it for everyone.",
                  })
                : t("session-settings-share-translation-desc_unique", {
                    defaultValue:
                      "Each person keeps their own translation. Changing yours won't affect others.",
                  })
            }
          >
            <Switch
              checked={shareTranslation}
              disabled={!isHost}
              onToggled={(checked) => {
                setShareTranslation(checked);
              }}
            />
          </SettingRow>
        </div>

        {participants.length > 0 && (
          <div className="sb-session-settings-section">
            <div className="sb-session-settings-section-title">
              {t("session-settings-section-participants", {
                defaultValue: "Participants",
              })}
            </div>
            <ul className="sb-session-participants">
              {participants.map((user) => {
                const coHostKey = getConnectedUserVisualKey(user);
                const role = getUserSessionRole(options, user);
                const isHostUser = role === "host";
                const isCoHost = role === "co-host";
                const visual = getUserAnimalVisual(coHostKey);
                const imageUrl = user.profile?.pictureUrl ?? null;
                const location = getParticipantLocation(session, user);
                return (
                  <li
                    key={user.connectionId}
                    className="sb-session-participant"
                  >
                    <span
                      className={`sb-session-participant-avatar${imageUrl ? " sb-session-participant-avatar-has-image" : ""}`}
                      style={
                        imageUrl
                          ? {
                              borderColor: visual.color,
                              backgroundImage: `url(${imageUrl})`,
                            }
                          : { backgroundColor: visual.color }
                      }
                      aria-hidden="true"
                    >
                      {!imageUrl && (
                        <MaterialIcon>{visual.defaultIcon}</MaterialIcon>
                      )}
                    </span>
                    <span
                      className="sb-session-participant-name"
                      title={getUserDisplayName(user, t)}
                    >
                      <ParticipantName
                        state={state}
                        userId={user.userId}
                        displayName={getUserDisplayName(user, t)}
                      />
                      {role && (
                        <span className="sb-session-participant-badge">
                          {sessionRoleLabel(role, t)}
                        </span>
                      )}
                      {location.isElsewhere && location.passage && (
                        <span className="sb-session-participant-location">
                          {location.passage}
                        </span>
                      )}
                    </span>
                    {isHost &&
                      location.isElsewhere &&
                      !isHostUser &&
                      !isCoHost &&
                      !user.isSelf && (
                        <AskToComeBackButton session={session} user={user} />
                      )}
                    {friendButtonRows.has(user.connectionId) && (
                      <ParticipantFriendButton
                        state={state}
                        userId={user.userId}
                        displayName={getUserDisplayName(user, t)}
                      />
                    )}
                    <ParticipantFollowButton session={session} user={user} />
                    {isHost && !isHostUser && (
                      <Button
                        variant="secondary"
                        size="sm"
                        className="sb-session-participant-action"
                        onClick={() => setCoHost(coHostKey, !isCoHost)}
                      >
                        {isCoHost
                          ? t("remove-co-host", {
                              defaultValue: "Remove co-host",
                            })
                          : t("make-co-host", { defaultValue: "Make co-host" })}
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>

      <div className="sb-session-settings-actions">
        <Button
          variant="primary"
          tone="danger"
          className="sb-session-settings-end"
          onClick={() => {
            onEndSession();
            onClose();
          }}
        >
          {t("end-session", { defaultValue: "End Session" })}
        </Button>
        <Button
          variant="secondary"
          className="sb-session-settings-cancel"
          onClick={onClose}
        >
          {t("close", { defaultValue: "Close" })}
        </Button>
      </div>
    </div>
  );
}

/**
 * Confirmation shown when a host closes a session that still has other
 * participants. The host can either end the session for everyone or appoint
 * a co-host to keep it running after they leave. "Don't show this again"
 * persists so future closes skip straight to ending.
 */
function SessionCloseConfirmModalContent(props: {
  state: SeedBibleState;
  session: BibleReadingSession;
  tabId: string;
  onClose: () => void;
}) {
  const { state, session, tabId, onClose } = props;
  const { t } = useI18n();
  const showCoHostPicker = useSignal(false);
  const dontShowAgain = useSignal(false);

  const persistDontShow = () => {
    if (dontShowAgain.value) {
      safeLocalStorage.setItem(SESSION_CLOSE_CONFIRM_DISMISSED_KEY, "true");
    }
  };

  const endForEveryone = () => {
    persistDontShow();
    try {
      session.updateOptions({ endedAt: Date.now() });
    } catch {
      // Best-effort — teardown below still ends the session locally.
    }
    state.app.closeTab(tabId);
    onClose();
  };

  const appointCoHost = (coHostKey: string) => {
    persistDontShow();
    const existing = session.options.value.coHostUserIds ?? [];
    if (!existing.includes(coHostKey)) {
      session.updateOptions({ coHostUserIds: [...existing, coHostKey] });
    }
    // Leave without setting `endedAt`; the new co-host keeps the session
    // alive (see wrapSessionLifecycle's last-host rule).
    state.app.closeTab(tabId);
    onClose();
  };

  const options = session.options.value;
  const candidates = session.connectedUsers.value.filter(
    (user) => !user.isSelf && !isConnectedUserHost(options, user)
  );

  return (
    <div className="sb-session-close-confirm">
      <p className="sb-session-close-confirm-message">
        {t("session-close-confirm-message", {
          defaultValue: "Closing this will end the session for everyone.",
        })}
      </p>

      {showCoHostPicker.value ? (
        <div className="sb-session-cohost-picker">
          <div className="sb-session-cohost-instructions">
            {t("appoint-co-host-instructions", {
              defaultValue: "Choose someone to keep the session running:",
            })}
          </div>
          {candidates.map((user) => {
            const coHostKey = getConnectedUserVisualKey(user);
            return (
              <button
                key={user.connectionId}
                type="button"
                className="sb-session-cohost-option"
                onClick={() => appointCoHost(coHostKey)}
              >
                {getUserDisplayName(user, t)}
              </button>
            );
          })}
        </div>
      ) : (
        <>
          {candidates.length > 0 && (
            <Checkbox
              className="sb-session-close-confirm-dontshow"
              label={t("dont-show-again", {
                defaultValue: "Don't show this again",
              })}
              checked={dontShowAgain.value}
              onToggled={(checked) => {
                dontShowAgain.value = checked;
              }}
            />
          )}
          <div className="sb-session-close-confirm-actions">
            {candidates.length > 0 && (
              <Button
                variant="secondary"
                className="sb-session-settings-cancel"
                onClick={() => {
                  showCoHostPicker.value = true;
                }}
              >
                {t("appoint-co-host", { defaultValue: "Appoint a co-host" })}
              </Button>
            )}
            <Button
              variant="primary"
              tone="danger"
              className="sb-session-settings-end"
              onClick={endForEveryone}
            >
              {t("end-session-for-everyone", { defaultValue: "End session" })}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * Opens the session settings modal for a shared session. Shared by the tab
 * kebab and the mobile reader participants sheet so both open the exact same
 * dialog. Ending the session from the modal removes whichever tab is backed by
 * this session.
 */
export function openSessionSettingsModal(
  state: SeedBibleState,
  session: BibleReadingSession
) {
  const modalId = `session-settings-${session.id}`;
  state.modals.openModal({
    id: modalId,
    title: {
      key: "session-settings",
      defaultValue: "Session settings",
    },
    mobileSheet: true,
    content: () => (
      <SessionSettingsModalContent
        state={state}
        session={session}
        onEndSession={() => {
          const tab = state.tabs.tabs.value.find(
            (t) => t.sharedSession === session
          );
          if (tab) state.app.closeTab(tab.id);
        }}
        onClose={() => {
          state.modals.closeModal(modalId);
        }}
      />
    ),
  });
}

export function openShareSessionModal(
  state: SeedBibleState,
  session: BibleReadingSession
) {
  const shareUrl = getSessionUrl(session);
  const modalId = `share-session-${session.id}`;
  state.modals.openModal({
    id: modalId,
    title: { key: "share-sheet-title", defaultValue: "Share" },
    mobileSheet: true,
    content: () => (
      <ShareModal
        app={state.app}
        modals={state.modals}
        session={session}
        hideShareLink
        onClose={() => state.modals.closeModal(modalId)}
        onShareVia={() => {
          void shareViaDevice({
            title: state.app.getSessionShareTitle(session),
            url: shareUrl.href,
          });
          state.modals.closeModal(modalId);
        }}
      />
    ),
  });
}

/**
 * Opens the same share sheet the reader uses, for whichever tab is currently
 * selected. Starting a live session stays an option inside the sheet instead
 * of happening the moment this control is tapped.
 */
function openShareSheetForCurrentTab(state: SeedBibleState) {
  const tab = state.app.selectedTab.value;
  if (!tab) return;
  const shareLink = getReaderShareLink(tab.readingState);
  openShareModal(
    {
      readingState: tab.readingState,
      modals: state.modals,
      app: state.app,
      toast: state.app.toast,
      sharedSession: tab.sharedSession,
      embedThemes: state.theme.themes,
      customizationLocator: state.customizations.activeCustomizationLocator,
    },
    shareLink.url,
    undefined,
    { embeddable: shareLink.embeddable, copyTitle: shareLink.copyTitle }
  );
}

/**
 * Entry point for closing a tab. A host closing a session that still has
 * other participants gets the end/hand-off confirmation; everyone else (and
 * hosts who dismissed the dialog) closes directly, which ends the session
 * for everyone when the last host leaves.
 */
function requestCloseTab(state: SeedBibleState, tab: ReaderTab) {
  const session = tab.sharedSession;
  if (session && isLocalSessionHost(state, session)) {
    const hasOtherParticipants = session.connectedUsers.value.some(
      (user) => !user.isSelf
    );
    if (hasOtherParticipants && !isSessionCloseConfirmDismissed()) {
      const modalId = `session-close-confirm-${session.id}`;
      state.modals.openModal({
        id: modalId,
        title: {
          key: "session-close-confirm-title",
          defaultValue: "End session?",
        },
        content: () => (
          <SessionCloseConfirmModalContent
            state={state}
            session={session}
            tabId={tab.id}
            onClose={() => state.modals.closeModal(modalId)}
          />
        ),
      });
      return;
    }
  }
  state.app.closeTab(tab.id);
}

export function TabsHeader(props: TabsHeaderProps) {
  const {
    state,
    effectivelyCollapsed,
    panelsEnabled,
    paneLayout,
    isLayoutMenuOpen,
    layoutMenuHeldByTour,
    toggleLayoutMenu,
    closeLayoutMenu,
    setLayout,
  } = props;
  const { branding } = useAppConfig();
  const { sidebar, settings, customizations } = state;
  const isAwake = settings.settings.value.keepScreenAwake;
  const activeCustomization = customizations.activeCustomization.value;
  const activeLogoUrl = customizations.activeLogoUrl.value;
  const { t } = useI18n();
  const layoutAnchorRef = useRef<HTMLDivElement | null>(null);
  const layoutTriggerRef = useRef<HTMLButtonElement | null>(null);
  const layoutMenuId = useId();

  return (
    <div className="sb-sidebar-top-row">
      <div className="sb-sidebar-top-start">
        <IconButton
          onClick={sidebar.toggleSidebarCollapsed}
          className="sb-sidebar-collapse-button"
          label={effectivelyCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          icon={
            // Mirrored in RTL, where the sidebar is on the right.
            <span className="material-symbols-outlined rtl-mirror">
              {effectivelyCollapsed ? "left_panel_open" : "left_panel_close"}
            </span>
          }
        />

        {activeCustomization && activeLogoUrl ? (
          <BrandLogo
            customization={activeCustomization}
            logoUrl={activeLogoUrl}
            isMobile={state.app.isMobile.value}
            className="sb-sidebar-logo sb-tab-user-icon sb-tab-user-icon-has-image"
            imageClassName="sb-tab-user-icon-image"
          />
        ) : (
          branding?.logo &&
          branding?.websiteUrl && (
            <a
              href={branding.websiteUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={branding.appName || "Brand logo"}
            >
              <img
                src={branding.logo}
                alt={branding.appName || ""}
                className="sb-sidebar-branding-logo"
              />
            </a>
          )
        )}
      </div>

      <div className="sb-sidebar-top-actions">
        {panelsEnabled && !effectivelyCollapsed && (
          <div className="sb-pane-layout-anchor" ref={layoutAnchorRef}>
            <IconButton
              buttonRef={layoutTriggerRef}
              onClick={toggleLayoutMenu}
              aria-haspopup="dialog"
              aria-expanded={isLayoutMenuOpen}
              aria-controls={isLayoutMenuOpen ? layoutMenuId : undefined}
              className="sb-sidebar-top-icon-button"
              icon="dashboard"
              label={t("select-pane-layout", {
                defaultValue: "Select pane layout",
              })}
            />

            <Popover
              id={layoutMenuId}
              open={isLayoutMenuOpen}
              onClose={closeLayoutMenu}
              // While the tour holds it open the tip has the keyboard: the
              // picker neither takes focus from it nor answers its keys.
              initialFocus={layoutMenuHeldByTour ? false : undefined}
              dismissible={!layoutMenuHeldByTour}
              anchorRef={layoutAnchorRef}
              returnFocusRef={layoutTriggerRef}
              role="dialog"
              aria-label={t("panels", { defaultValue: "Panels" })}
              className="sb-pane-layout-menu"
              gap={8}
            >
              <div>
                <div className="sb-pane-layout-menu-title">
                  {t("panels", { defaultValue: "Panels" })}
                </div>
                <div
                  className="sb-pane-layout-options"
                  role="radiogroup"
                  onKeyDown={(event) => {
                    handleGridKeyNav(event, event.currentTarget);
                  }}
                >
                  {TAB_SLOT_LAYOUT_OPTIONS.map((layout) => (
                    <TooltipTrigger key={layout.id}>
                      <button
                        onClick={() => setLayout(layout.id)}
                        className={`sb-pane-layout-option${
                          paneLayout === layout.id
                            ? " sb-pane-layout-option-selected"
                            : ""
                        }`}
                        role="radio"
                        aria-checked={paneLayout === layout.id}
                        aria-label={layout.label}
                      >
                        <PaneLayoutPreview layoutId={layout.id} />
                      </button>
                    </TooltipTrigger>
                  ))}
                </div>
              </div>
            </Popover>
          </div>
        )}

        {!effectivelyCollapsed && (
          <ContextMenuWithButton
            onClick={() => {
              closeContextMenus();
            }}
            buttonClassName="sb-sidebar-top-icon-button"
            size="md"
            label={t("more", { defaultValue: "More" })}
          >
            <ContextMenuItem
              onClick={() => {
                openShareSheetForCurrentTab(state);
              }}
            >
              <CustomizableIcon
                id="share"
                size={18}
                className="sb-context-menu-item-icon"
              >
                <MaterialIcon
                  className="sb-context-menu-item-icon"
                  aria-hidden="true"
                >
                  share
                </MaterialIcon>
              </CustomizableIcon>
              <span>
                {t("share", {
                  defaultValue: "Share",
                })}
              </span>
            </ContextMenuItem>
            <ContextMenuItem
              className="sb-context-menu-item"
              onClick={() => {
                window.open(
                  "https://docs.google.com/forms/d/e/1FAIpQLSejiuVM8xguEHKZ2Kv5DX-jE98zYwxFiPwpYrFSmvVgMejZzQ/viewform",
                  "_blank"
                );
              }}
            >
              <MaterialIcon
                className="sb-context-menu-item-icon"
                aria-hidden="true"
              >
                bug_report
              </MaterialIcon>
              <span>{t("report-a-bug", { defaultValue: "Report a bug" })}</span>
            </ContextMenuItem>
            <ContextMenuItem
              className="sb-context-menu-toggle-item"
              role="menuitemcheckbox"
              aria-checked={isAwake}
              onClick={(event: Event) => {
                event.preventDefault();
                settings.setKeepScreenAwake(!isAwake);
              }}
            >
              <span className="sb-context-menu-toggle-label">
                <MaterialIcon
                  className="sb-context-menu-item-icon"
                  aria-hidden="true"
                >
                  light_mode
                </MaterialIcon>
                <span>
                  {t("keep-screen-awake", {
                    defaultValue: "Keep screen awake",
                  })}
                </span>
              </span>
              <SwitchIndicator on={isAwake} />
            </ContextMenuItem>
            {/* <ContextMenuItem
              onClick={() => {
                sidebar.openSettings();
              }}
            >
              {t("go-to-all-settings", {
                defaultValue: "Go to all settings",
              })}
            </ContextMenuItem> */}
          </ContextMenuWithButton>
        )}
      </div>

      <CloseButton
        className="sb-sidebar-close-button"
        label={t("close-sidebar", { defaultValue: "Close sidebar" })}
        onClose={sidebar.closeSidebar}
      />
    </div>
  );
}

export function Settings(props: SettingsProps) {
  const { state } = props;
  const { sidebar } = state;
  const { t } = useI18n();

  return (
    <div className="sb-sidebar-settings-view">
      <div className="sb-sidebar-tabs-header">
        <h3 className="sb-sidebar-tabs-title">{t("settings")}</h3>
        <CloseButton
          label={t("close-settings", { defaultValue: "Close Settings" })}
          onClose={sidebar.closeSettings}
        />
      </div>

      <div className="sb-sidebar-settings-content">
        <SettingsPage state={state} />
      </div>
    </div>
  );
}

/**
 * The saves glyph: an outlined star, filled once the location is already
 * filed. Both states are one path with a different `fill`, so the two line up
 * exactly rather than shifting between glyphs.
 */
export function SaveStarIcon(props: {
  isSaved: boolean;
  size?: number;
  className?: string;
  /**
   * Dashes the unsaved outline, for a button that shows whether something is
   * saved (rather than one that opens the saves list). A dashed outline means
   * "not saved or bookmarked yet" wherever it appears, as on the reader's
   * bookmark button.
   */
  dashedWhenEmpty?: boolean;
}) {
  const size = props.size ?? 22;
  // `pathLength` makes each of the star's ten edges 2 units long, so the
  // offset puts a dash on every point and inner corner and halfway along each
  // edge. The dash ends stay flat, and the line's width and strength match,
  // for the same reasons as the bookmark's (`dashedOutlinePaint` and
  // `DASHED_OUTLINE_OPACITY` in Bookmarks.tsx).
  const dash =
    props.dashedWhenEmpty && !props.isSaved
      ? {
          "stroke-width": DASHED_OUTLINE_STROKE,
          "stroke-opacity": DASHED_OUTLINE_OPACITY,
          pathLength: 20,
          "stroke-dasharray": "0.65 0.35",
          "stroke-dashoffset": 0.325,
        }
      : {};
  return (
    <StarIcon
      width={size}
      height={size}
      fill={props.isSaved ? "currentColor" : "none"}
      stroke-width="1.5"
      {...dash}
      className={props.className}
      aria-hidden="true"
    />
  );
}

/**
 * Runs a saves change nothing waits on, and tells the user when it couldn't be
 * kept (offline in a browser with no device storage, say) instead of leaving
 * it to fail unseen.
 */
export function runSaveChange(
  state: SeedBibleState,
  change: Promise<unknown>,
  failureMessage: string
): void {
  change.catch((error: unknown) => {
    console.warn("Failed to change saves:", error);
    state.app.toast(failureMessage);
  });
}

/**
 * Label for a chapter-save button. Says which of the two things pressing it
 * does, which also carries the star's fill state to a screen reader.
 */
export function saveChapterLabel(
  t: ReturnType<typeof useI18n>["t"],
  isSaved: boolean
): string {
  return isSaved
    ? t("edit-save", { defaultValue: "Edit save" })
    : t("save-chapter", { defaultValue: "Save chapter" });
}

/**
 * Opens the folder picker for a location — a whole chapter, or a verse range
 * within one — in edit mode when that exact location is already filed.
 *
 * The mode matters: `addSave` ignores a location it already holds, so opening
 * in add mode on a saved location lets the user change folders and then
 * silently discards it. Editing the existing save is the only thing a second
 * press can usefully do, since a location is either filed or it isn't.
 *
 * Every save entry point goes through here — the reader's quick action, the
 * tab row and its kebab, and the verse toolbar — so none of them can drift
 * back onto the add-only path independently.
 */
export function openSaveModalForLocation(
  state: SeedBibleState,
  location: SaveLocation
): void {
  const existing = state.saves.getSaveForLocation(
    location.translationId,
    location.bookId,
    location.chapterNumber,
    location.verse
  );
  openSaveCategoryModal(
    state,
    { kind: "passage", location },
    existing ? { mode: "edit", saveId: existing.id } : undefined
  );
}

/** Label for a playlist's save button, like {@link saveChapterLabel}. */
export function savePlaylistLabel(
  t: ReturnType<typeof useI18n>["t"],
  isSaved: boolean
): string {
  return isSaved
    ? t("edit-save", { defaultValue: "Edit save" })
    : t("save-playlist", { defaultValue: "Save playlist" });
}

/**
 * Opens the folder picker for a playlist, in edit mode when it is already
 * saved, for the same reason as {@link openSaveModalForLocation}.
 */
export function openSaveModalForPlaylist(
  state: SeedBibleState,
  playlist: PlaylistSaveTarget
): void {
  const existing = state.saves.getPlaylistSave(
    playlist.recordName,
    playlist.id
  );
  openSaveCategoryModal(
    state,
    { kind: "playlist", playlist },
    existing ? { mode: "edit", saveId: existing.id } : undefined
  );
}

interface TabRowProps {
  // Allow JSX `key` to pass through without TS extra-property errors when
  // mapping a list of tabs. Preact strips it before the component sees props.
  key?: string;
  state: SeedBibleState;
  tab: ReaderTab;
  isSelected: boolean;
  closeLayoutMenu: () => void;
  panelsEnabled: boolean;
}

/**
 * One row in the sidebar's tab list — also reused by the saves section so a
 * saved tab keeps its selection state, kebab menu, and shared-session visuals
 * when it's moved up into a folder. The per-row save icon only appears on the
 * currently selected row: it's the affordance for filing the current chapter
 * away, and showing it on every row would clutter the list.
 */
/**
 * Whether `tab` is the one whose narration is playing. Only one tab is heard
 * at a time; marking it lets the reader find narration they left playing in
 * another tab.
 */
function isTabPlayingAudio(state: SeedBibleState, tab: ReaderTab): boolean {
  return (
    state.audioPlayback.controllerFor(tab.readingState)?.isPlaying.value ??
    false
  );
}

/**
 * The panes showing `tab`, counted from 1 in the layout's order. Empty when
 * only one pane is on screen, since there's nothing to tell apart. Usually one
 * pane, but the same tab can be put in several.
 */
function getPanesShowingTab(state: SeedBibleState, tab: ReaderTab): number[] {
  const slots = state.app.effectiveSlots.value;
  if (slots.length < 2) return [];
  return slots.flatMap((slot, index) =>
    slot.tab?.id === tab.id ? [index + 1] : []
  );
}

/** "Pane 2 of 3", or "Panes 1 and 2 of 3" for a tab in several. */
function tabPanesLabel(
  state: SeedBibleState,
  panes: number[],
  t: (key: string, options?: Record<string, unknown>) => string,
  language: string
): string {
  const total = state.app.effectiveSlots.value.length;
  return panes.length === 1
    ? t("tab-in-pane", {
        pane: panes[0],
        total,
        defaultValue: "Pane {{pane}} of {{total}}",
      })
    : t("tab-in-panes", {
        panes: formatList(panes.map(String), language),
        total,
        defaultValue: "Panes {{panes}} of {{total}}",
      });
}

function TabRow(props: TabRowProps) {
  const { state, tab, isSelected, closeLayoutMenu, panelsEnabled } = props;

  // Suspend on the *initial* load only, and only until it settles one way or
  // the other. Keying this off `loading` would re-suspend on every later
  // navigation, and a first load that fails would never resume at all.
  if (
    import.meta.env.SSR &&
    !tab.readingState.initialChapterLoadSettled.value
  ) {
    throw tab.readingState.chapterDataPromise;
  }

  const { app, saves, bookmarks } = state;
  const { t, language } = useI18n();
  const panes = getPanesShowingTab(state, tab);
  const panesLabel =
    panes.length > 0 ? tabPanesLabel(state, panes, t, language) : null;

  // One small ribbon in the color of the most recently moved bookmark here;
  // several colors at this size would be unreadable.
  const bookmarksHere = bookmarks.getBookmarksForLocation(
    tab.readingState.translationId.value,
    tab.readingState.bookId.value,
    tab.readingState.chapterNumber.value
  );
  const frontBookmark = bookmarksHere[0];

  const shortSubTitle = tab.readingState.shortSubTitle.value;
  const title = tab.readingState.title.value;
  const isPlayingAudio = isTabPlayingAudio(state, tab);
  const connectedUsers = tab.sharedSession?.connectedUsers.value ?? [];
  const hasSessionUsers = !!tab.sharedSession && connectedUsers.length > 0;
  // Phones have their own participants sheet in the reader header, so the
  // drawer's tabs keep just the avatar row.
  const showsTabParticipants = hasSessionUsers && !app.isMobile.value;
  // Shows the star, and decides whether Save chapter files or edits.
  const isChapterSaved = saves.isLocationSaved(
    tab.readingState.translationId.value,
    tab.readingState.bookId.value,
    tab.readingState.chapterNumber.value
  );
  // Run from the tab menu's Save chapter item. Never a toggle: on a saved
  // chapter it edits that save's folders rather than removing it.
  const handleSaveAction = () => {
    const translationId = tab.readingState.translationId.value;
    const bookId = tab.readingState.bookId.value;
    const chapterNumber = tab.readingState.chapterNumber.value;
    if (!translationId || !bookId || !chapterNumber) return;
    openSaveModalForLocation(state, { translationId, bookId, chapterNumber });
  };

  return (
    <div
      className={`sb-tab-row${isSelected ? " sb-tab-row-selected" : ""}${
        hasSessionUsers ? " sb-tab-row-session" : ""
      }`}
    >
      <button
        onClick={() => {
          closeContextMenus();
          closeLayoutMenu();
          app.selectTab(tab.id);
        }}
        className={`sb-tab-button`}
      >
        <div className="sb-tab-main-line">
          {/* Only the label takes the translation's direction — the row itself
              stays in the UI direction, or an English translation would pin the
              whole card to LTR inside an otherwise RTL sidebar. */}
          <div
            className="sb-tab-main-content"
            dir={tab.readingState.translation.value?.textDirection ?? "auto"}
          >
            <span className="sb-tab-main-title">{title}</span>
            <span className="sb-tab-main-sep" aria-hidden="true">
              •
            </span>
            <span className="sb-tab-main-translation">{shortSubTitle}</span>
            {isChapterSaved && !tab.sharedSession && (
              <span
                className="sb-tab-saved-marker"
                role="img"
                aria-label={t("tab-chapter-saved", {
                  defaultValue: "Chapter saved",
                })}
                title={t("tab-chapter-saved", {
                  defaultValue: "Chapter saved",
                })}
              >
                <SaveStarIcon isSaved size={12} />
              </span>
            )}
            {frontBookmark && (
              <span
                className="sb-tab-bookmark-marker"
                role="img"
                aria-label={bookmarkButtonLabel(t, bookmarksHere)}
                title={bookmarkButtonLabel(t, bookmarksHere)}
              >
                <BookmarkGlyph colorId={frontBookmark.colorId} size={12} />
              </span>
            )}
            {isPlayingAudio && (
              <MaterialIcon
                className="sb-tab-audio-icon"
                role="img"
                aria-label={t("tab-playing-audio", {
                  defaultValue: "Playing audio",
                })}
              >
                volume_up
              </MaterialIcon>
            )}
          </div>
          {panesLabel && (
            <span
              className="sb-tab-pane-icon"
              role="img"
              aria-label={panesLabel}
              title={panesLabel}
            >
              <PaneLayoutPreview
                layoutId={app.effectiveSlotLayout.value}
                filledPanes={panes}
              />
            </span>
          )}
        </div>

        {tab.sharedSession &&
          hasSessionUsers &&
          !(showsTabParticipants && isTabParticipantsListExpanded.value) && (
            <div className="sb-tab-users-section">
              <div className="sb-tab-users-list">
                {(() => {
                  const session = tab.sharedSession;
                  const sessionOptions = session.options.value;
                  const sortedUsers = sortUsersByRole(
                    connectedUsers,
                    sessionOptions
                  );
                  return sortedUsers.map((user) => {
                    const role = getUserSessionRole(sessionOptions, user);
                    const roleLabel = sessionRoleLabel(role, t);
                    const location = getParticipantLocation(session, user);
                    return (
                      <SessionUserAvatar
                        key={user.connectionId}
                        user={user}
                        role={role}
                        roleLabel={roleLabel}
                        elsewherePassage={
                          location.isElsewhere
                            ? (location.passage ?? undefined)
                            : undefined
                        }
                      />
                    );
                  });
                })()}
              </div>
            </div>
          )}
      </button>

      <ContextMenuWithButton
        onClick={() => {
          closeLayoutMenu();
        }}
        anchorClassName="sb-tab-menu-anchor"
        buttonClassName="sb-tab-menu-button"
        menuClassName="sb-tab-menu"
        label={t("open-tab-menu", { defaultValue: "Open tab menu" })}
      >
        {tab.sharedSession && (
          <>
            <ContextMenuItem
              className="sb-tab-menu-item"
              onClick={() => {
                const session = tab.sharedSession;
                if (!session) return;
                openSessionParticipantsModal(state, session);
              }}
            >
              <MaterialIcon
                className="sb-context-menu-item-icon"
                aria-hidden="true"
              >
                group
              </MaterialIcon>
              <span>{t("participants", { defaultValue: "Participants" })}</span>
            </ContextMenuItem>
            {(() => {
              const isHost = isLocalSessionHost(state, tab.sharedSession);
              if (!isHost) return null;
              return (
                <ContextMenuItem
                  className="sb-tab-menu-item"
                  onClick={() => {
                    const session = tab.sharedSession;
                    if (!session) return;
                    openSessionSettingsModal(state, session);
                  }}
                >
                  <MaterialIcon
                    className="sb-context-menu-item-icon"
                    aria-hidden="true"
                  >
                    settings
                  </MaterialIcon>
                  <span>
                    {t("session-settings", {
                      defaultValue: "Session settings",
                    })}
                  </span>
                </ContextMenuItem>
              );
            })()}
            <ContextMenuItem
              className="sb-tab-menu-item"
              title={t("share-session", {
                defaultValue: `Share session`,
              })}
              onClick={() => {
                const session = tab.sharedSession;
                if (!session) return;
                openShareSessionModal(state, session);
              }}
            >
              <MaterialIcon
                className="sb-context-menu-item-icon"
                aria-hidden="true"
              >
                ios_share
              </MaterialIcon>
              <span>
                {t("share-session", {
                  defaultValue: `Share session`,
                })}
              </span>
            </ContextMenuItem>
            {tab.sharedChat && (
              <ContextMenuItem
                className="sb-tab-menu-item"
                title={t("open-chat", {
                  defaultValue: `Open chat`,
                })}
                onClick={() => {
                  if (tab.sharedChat) {
                    state.app.openChat(tab.sharedChat);
                  }
                }}
              >
                <MaterialIcon
                  className="sb-context-menu-item-icon"
                  aria-hidden="true"
                >
                  chat_bubble_outline
                </MaterialIcon>
                <span>
                  {t("open-chat", {
                    defaultValue: `Open chat`,
                  })}
                </span>
              </ContextMenuItem>
            )}
          </>
        )}
        {!tab.sharedSession && (
          <ContextMenuItem
            className="sb-tab-menu-item"
            onClick={() => {
              handleSaveAction();
            }}
          >
            <SaveStarIcon
              isSaved={isChapterSaved}
              size={20}
              dashedWhenEmpty
              className="sb-context-menu-item-icon"
            />
            <span>{saveChapterLabel(t, isChapterSaved)}</span>
          </ContextMenuItem>
        )}

        {panelsEnabled && (
          <ContextMenuItem
            onClick={() => {
              app.openInNewSlot(tab.id);
            }}
            className="sb-tab-menu-item"
          >
            <MaterialIcon
              className="sb-context-menu-item-icon"
              aria-hidden="true"
            >
              splitscreen_right
            </MaterialIcon>
            <span>
              {t("open-in-new-panel", { defaultValue: "Open in new panel" })}
            </span>
          </ContextMenuItem>
        )}
        <ContextMenuItem
          className="sb-tab-menu-item"
          onClick={() => {
            requestCloseTab(state, tab);
          }}
        >
          <MaterialIcon
            className="sb-context-menu-item-icon"
            aria-hidden="true"
          >
            close
          </MaterialIcon>
          <span>{t("close", { defaultValue: "Close" })}</span>
        </ContextMenuItem>
      </ContextMenuWithButton>

      {/* Outside the tab button: the list holds buttons of its own, which
          can't sit inside another button. */}
      {showsTabParticipants && tab.sharedSession && (
        <TabSessionParticipants state={state} session={tab.sharedSession} />
      )}
    </div>
  );
}

/**
 * Location targeted by the save folder picker modal. Either a whole chapter
 * (no `verse`) or a verse / verse range pinned within a chapter.
 */
export interface SaveLocation {
  translationId: string;
  bookId: string;
  chapterNumber: number;
  verse?: SaveVerse;
}

/** What the save folder picker files: a passage, or a playlist. */
type SaveTarget =
  | { kind: "passage"; location: SaveLocation }
  | { kind: "playlist"; playlist: PlaylistSaveTarget };

/**
 * Modal body shown when the user triggers "Save" from a tab menu, the sidebar
 * tab row, the reader's quick actions, the verse toolbar, a playlist's page,
 * or "Edit save" from a save's kebab menu. Lets the user pick any number of
 * folders the save belongs to (checkboxes). Folder creation only happens here
 * — there is no inline "+ New folder" button in the sidebar list anymore.
 *
 * "Add to new" only stages a folder name in local state (checked in the list).
 * New folders are persisted when the user hits Save — abandoning the modal
 * creates nothing. In edit mode (`saveId` set) existing membership is
 * pre-checked.
 */
function SaveCategoryPickerContent(props: {
  state: SeedBibleState;
  target: SaveTarget;
  onClose: () => void;
  mode?: "add" | "edit";
  saveId?: string;
}) {
  const { state, target, onClose, mode = "add", saveId } = props;
  const { saves } = state;
  const { t } = useI18n();
  const isEdit = mode === "edit";
  const categories = saves.categories.value;

  const existingSave =
    isEdit && saveId
      ? [...saves.saves.value, ...saves.playlistSaves.value].find(
          (save) => save.id === saveId
        )
      : undefined;
  const initialSelection = existingSave
    ? existingSave.categories
    : categories.some((category) => category.name === DEFAULT_SAVE_CATEGORY)
      ? [DEFAULT_SAVE_CATEGORY]
      : categories[0]?.name
        ? [categories[0].name]
        : [];

  const selectedCategories = useSignal<string[]>(initialSelection);
  const isAddingNew = useSignal<boolean>(categories.length === 0);
  const newCategoryName = useSignal<string>("");
  const isSaving = useSignal<boolean>(false);
  /** Folder names staged via "Add to new" — not yet written to storage. */
  const pendingNewCategories = useSignal<string[]>([]);

  const trimmedNew = newCategoryName.value.trim();
  const newCategoryCollides =
    trimmedNew.length > 0 &&
    (categories.some((category) => category.name === trimmedNew) ||
      pendingNewCategories.value.includes(trimmedNew));
  const canStageNew =
    isAddingNew.value &&
    trimmedNew.length > 0 &&
    !newCategoryCollides &&
    !isSaving.value;
  const canSave = selectedCategories.value.length > 0 && !isSaving.value;

  const displayCategories = (() => {
    const names = new Set(categories.map((category) => category.name));
    const extras = pendingNewCategories.value.filter(
      (name) => !names.has(name)
    );
    if (extras.length === 0) return categories;
    return [...categories, ...extras.map((name) => ({ name }))];
  })();

  const toggleCategory = (name: string) => {
    if (isSaving.value) return;
    const current = selectedCategories.value;
    if (current.includes(name)) {
      selectedCategories.value = current.filter(
        (categoryName) => categoryName !== name
      );
    } else {
      selectedCategories.value = [...current, name];
    }
  };

  /**
   * Stages a new folder name in the multi-select list without persisting.
   * Persistence happens only inside handleSave so cancelling the modal leaves
   * no orphan folders.
   */
  const handleStageNewCategory = () => {
    if (!canStageNew) return;
    if (!pendingNewCategories.value.includes(trimmedNew)) {
      pendingNewCategories.value = [...pendingNewCategories.value, trimmedNew];
    }
    if (!selectedCategories.value.includes(trimmedNew)) {
      selectedCategories.value = [...selectedCategories.value, trimmedNew];
    }
    isAddingNew.value = false;
    newCategoryName.value = "";
  };

  const handleSave = async () => {
    if (!canSave) return;

    const nextSelection = [...selectedCategories.value];
    if (nextSelection.length === 0) return;

    const failureMessage = t("save-failed", {
      defaultValue: "Couldn't save. Please try again.",
    });
    isSaving.value = true;
    try {
      // New staged folder names are created as part of addSave /
      // setSaveCategories (ensureCategory) — nothing is written if the user
      // closes the modal without saving.
      if (isEdit) {
        if (!saveId) return;
        await saves.setSaveCategories(saveId, nextSelection);
      } else {
        const saved =
          target.kind === "playlist"
            ? await saves.addPlaylistSave(target.playlist, {
                categories: nextSelection,
              })
            : await saves.addSave(
                target.location.translationId,
                target.location.bookId,
                target.location.chapterNumber,
                {
                  categories: nextSelection,
                  ...(target.location.verse !== undefined
                    ? { verse: target.location.verse }
                    : {}),
                }
              );
        // Declining to sign in is the user's own choice, not a failure to
        // report; the window just closes as it always has.
        if (!saved && state.login.userId.value) {
          state.app.toast(failureMessage);
          return;
        }
      }
      onClose();
    } catch (error) {
      console.warn("Failed to save:", error);
      state.app.toast(failureMessage);
    } finally {
      isSaving.value = false;
    }
  };

  /**
   * Drops the save from every folder at once. Unchecking them all can't do
   * this — `setSaveCategories` treats an empty list as a no-op, since a save
   * with no folder has nowhere to live.
   */
  const handleRemove = async () => {
    if (!isEdit || !saveId || isSaving.value) return;

    isSaving.value = true;
    try {
      await saves.removeSave(saveId);
      onClose();
    } catch (error) {
      console.warn("Failed to remove save:", error);
      state.app.toast(
        t("delete-save-failed", { defaultValue: "Couldn't delete the save." })
      );
    } finally {
      isSaving.value = false;
    }
  };

  return (
    <div className="sb-save-picker">
      <div className="sb-save-picker-categories" role="group">
        {displayCategories.map((category) => {
          const isSelected = selectedCategories.value.includes(category.name);
          return (
            <button
              key={category.name}
              type="button"
              role="checkbox"
              aria-checked={isSelected}
              disabled={isSaving.value}
              className={`sb-save-picker-category${
                isSelected ? " sb-save-picker-category-selected" : ""
              }`}
              onClick={() => {
                toggleCategory(category.name);
              }}
            >
              <span className="sb-save-picker-category-name">
                {category.name}
              </span>
              <span
                className={`sb-save-picker-checkbox${
                  isSelected ? " sb-save-picker-checkbox-checked" : ""
                }`}
                aria-hidden="true"
              />
            </button>
          );
        })}
      </div>

      {!isSaving.value && (
        <>
          <div className="sb-save-picker-divider" role="separator" />

          {isAddingNew.value ? (
            <div className="sb-save-picker-new-row">
              <TextInput
                autoFocus
                aria-label={t("new-folder-placeholder", {
                  defaultValue: "New folder name",
                })}
                placeholder={t("new-folder-placeholder", {
                  defaultValue: "New folder name",
                })}
                value={newCategoryName.value}
                onValueInput={(name) => {
                  newCategoryName.value = name;
                }}
                onKeyDown={(event: KeyboardEvent) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    handleStageNewCategory();
                  } else if (event.key === "Escape") {
                    event.preventDefault();
                    if (
                      categories.length === 0 &&
                      pendingNewCategories.value.length === 0
                    ) {
                      onClose();
                      return;
                    }
                    isAddingNew.value = false;
                    newCategoryName.value = "";
                  }
                }}
              />
              {newCategoryCollides && (
                <div className="sb-save-picker-new-error">
                  {t("folder-name-taken", {
                    defaultValue: "A folder with that name already exists.",
                  })}
                </div>
              )}
            </div>
          ) : (
            <button
              type="button"
              className="sb-save-picker-add-new"
              onClick={() => {
                isAddingNew.value = true;
                newCategoryName.value = "";
              }}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                add
              </span>
              <span>{t("add-to-new", { defaultValue: "Add to new" })}</span>
            </button>
          )}
        </>
      )}

      <div className="sb-save-picker-actions">
        {isEdit && saveId && (
          <Button
            variant="ghost"
            tone="danger"
            className="sb-save-picker-remove"
            disabled={isSaving.value}
            onClick={() => {
              void handleRemove();
            }}
          >
            {t("remove-save-from-all-folders", {
              defaultValue: "Remove from all folders",
            })}
          </Button>
        )}
        {isAddingNew.value && (
          <Button
            variant="secondary"
            className="sb-save-picker-stage-folder"
            disabled={!canStageNew}
            onClick={() => {
              handleStageNewCategory();
            }}
          >
            {t("create-folder", { defaultValue: "Create folder" })}
          </Button>
        )}
        <Button
          variant="primary"
          className="sb-save-picker-save"
          disabled={!canSave}
          loading={isSaving.value}
          onClick={() => {
            void handleSave();
          }}
        >
          {isSaving.value
            ? t("saving", { defaultValue: "Saving…" })
            : t("save", { defaultValue: "Save" })}
        </Button>
      </div>
    </div>
  );
}

/** Names the add-mode picker window, so opening it twice reuses one. */
function saveTargetKey(target: SaveTarget): string {
  if (target.kind === "playlist") {
    return `playlist-${target.playlist.recordName}-${target.playlist.id}`;
  }
  const { location } = target;
  const verseKey =
    location.verse === undefined
      ? "chapter"
      : Array.isArray(location.verse)
        ? `${location.verse[0]}-${location.verse[1]}`
        : String(location.verse);
  return `${location.translationId}-${location.bookId}-${location.chapterNumber}-${verseKey}`;
}

/**
 * Opens the save category picker modal for the given passage or playlist.
 *
 * Module-private on purpose: callers that only know a *location* or a
 * playlist must go through `openSaveModalForLocation` or
 * `openSaveModalForPlaylist`, which pick add or edit mode for them. Reaching
 * straight for this with the default add mode is the bug that made folder
 * edits on an already-saved chapter silently vanish. Only the saves panel
 * calls it directly, and only because it already holds the save id.
 *
 * Pass `mode: "edit"` with `saveId` to change which folders an existing save
 * belongs to (any number of categories).
 */
function openSaveCategoryModal(
  state: SeedBibleState,
  target: SaveTarget,
  options?: {
    mode?: "add" | "edit";
    saveId?: string;
  }
) {
  const mode = options?.mode ?? "add";
  const modalId =
    mode === "edit" && options?.saveId
      ? `save-edit-${options.saveId}`
      : `save-category-${saveTargetKey(target)}`;
  state.modals.openModal({
    id: modalId,
    title:
      mode === "edit"
        ? {
            key: "edit-save",
            defaultValue: "Edit save",
          }
        : {
            key: "add-save-modal",
            defaultValue: "Add save",
          },
    mobileSheet: true,
    content: () => (
      <SaveCategoryPickerContent
        state={state}
        target={target}
        mode={mode}
        saveId={options?.saveId}
        onClose={() => state.modals.closeModal(modalId)}
      />
    ),
  });
}

/**
 * Asks before deleting a saves folder, saying what happens to the saves in it:
 * the ones only in this folder are deleted with it, and the rest stay in
 * their other folders.
 */
function confirmDeleteSaveFolder(state: SeedBibleState, folderName: string) {
  const inFolder = [
    ...state.saves.saves.peek(),
    ...state.saves.playlistSaves.peek(),
  ].filter((save) => saveBelongsToCategory(save, folderName));
  const onlyHere = inFolder.filter(
    (save) => save.categories.length === 1
  ).length;
  const alsoElsewhere = inFolder.length - onlyHere;

  openConfirmDeleteModal(state.modals, {
    id: `delete-save-folder-confirm-${folderName}`,
    title: {
      key: "delete-save-folder-confirm-title",
      defaultValue: "Delete folder?",
    },
    message: (t) =>
      [
        t("delete-save-folder-confirm-message", {
          name: folderName,
          defaultValue: 'Delete folder "{{name}}"?',
        }),
        onlyHere > 0
          ? t("delete-save-folder-confirm-deletes", {
              count: onlyHere,
              defaultValue_one:
                "The save that's only in this folder will be deleted too.",
              defaultValue_other:
                "The {{count}} saves that are only in this folder will be deleted too.",
            })
          : null,
        alsoElsewhere > 0
          ? t("delete-save-folder-confirm-keeps", {
              count: alsoElsewhere,
              defaultValue_one:
                "The save that's also in another folder will stay there.",
              defaultValue_other:
                "The {{count}} saves that are also in other folders will stay there.",
            })
          : null,
        t("cant-be-undone", { defaultValue: "This can't be undone." }),
      ]
        .filter(Boolean)
        .join(" "),
    onConfirm: () => state.saves.deleteCategory(folderName),
    failedMessage: (t) =>
      t("delete-save-folder-failed", {
        defaultValue: "Couldn't delete the folder.",
      }),
    toast: state.app.toast,
  });
}

interface SavesSectionProps {
  state: SeedBibleState;
  closeLayoutMenu: () => void;
}

/**
 * A save's menu item for taking it out of one folder. That deletes the save
 * when this is its only folder, but leaves it in any others, so the label
 * says which.
 */
function RemoveSaveMenuItem(props: {
  state: SeedBibleState;
  save: { id: string; categories: string[] };
  folderName: string;
}) {
  const { state, save, folderName } = props;
  const { t } = useI18n();
  const inOtherFolders = save.categories.length > 1;
  return (
    <ContextMenuItem
      className="sb-tab-menu-item"
      onClick={() => {
        runSaveChange(
          state,
          state.saves.removeSaveFromCategory(save.id, folderName),
          inOtherFolders
            ? t("remove-from-folder-failed", {
                defaultValue: "Couldn't remove it from the folder.",
              })
            : t("delete-save-failed", {
                defaultValue: "Couldn't delete the save.",
              })
        );
      }}
    >
      <MaterialIcon className="sb-context-menu-item-icon" aria-hidden="true">
        {inOtherFolders ? "folder_delete" : "delete"}
      </MaterialIcon>
      <span>
        {inOtherFolders
          ? t("remove-from-folder", { defaultValue: "Remove from folder" })
          : t("delete", { defaultValue: "Delete" })}
      </span>
    </ContextMenuItem>
  );
}

/**
 * A saved playlist in a saves folder: the app's playlist icon and its title.
 * Choosing it opens the playlist's page; its menu is a passage's. Showing it
 * checks the playlist for a new title, or for having been deleted, which
 * leaves the row unable to open but still removable.
 */
function SavedPlaylistItem(props: {
  key?: string;
  state: SeedBibleState;
  save: PlaylistSave;
  folderName: string;
  onOpen: (save: PlaylistSave) => void;
}) {
  const { state, save, folderName } = props;
  const { t } = useI18n();
  useEffect(() => {
    state.saves.checkPlaylistSave(save);
  }, [save.id]);
  const unavailable = state.saves.isPlaylistSaveUnavailable(save.id);
  return (
    <div
      className={`sb-save-item sb-save-item-playlist${
        unavailable ? " sb-save-item-unavailable" : ""
      }`}
    >
      <button
        type="button"
        className="sb-save-item-button"
        disabled={unavailable}
        onClick={() => props.onOpen(save)}
      >
        <MaterialIcon
          className="sb-save-item-playlist-icon"
          role="img"
          aria-label={t("saved-playlist", { defaultValue: "Playlist" })}
        >
          queue_music
        </MaterialIcon>
        <span className="sb-save-item-playlist-text">
          <span className="sb-tab-main-title" dir="auto">
            {save.title ??
              t("untitled-playlist", { defaultValue: "Untitled playlist" })}
          </span>
          {unavailable && (
            <span className="sb-save-item-unavailable-note">
              {t("playlist-no-longer-available", {
                defaultValue: "No longer available",
              })}
            </span>
          )}
        </span>
      </button>
      <ContextMenuWithButton
        anchorClassName="sb-tab-menu-anchor"
        buttonClassName="sb-tab-menu-button"
        menuClassName="sb-tab-menu"
        label={t("save-options", { defaultValue: "Save options" })}
      >
        <ContextMenuItem
          className="sb-tab-menu-item"
          onClick={() => openSaveModalForPlaylist(state, playlistOfSave(save))}
        >
          <MaterialIcon
            className="sb-context-menu-item-icon"
            aria-hidden="true"
          >
            edit
          </MaterialIcon>
          <span>{t("edit-save", { defaultValue: "Edit save" })}</span>
        </ContextMenuItem>
        <RemoveSaveMenuItem state={state} save={save} folderName={folderName} />
      </ContextMenuWithButton>
    </div>
  );
}

/**
 * The pinned "saves" view shown above the regular tab list when the saves
 * toggle in the sidebar header is on. Renders each category as a collapsible
 * folder containing the user's filed Bible locations. Below it, the normal tab
 * list still renders unchanged — saves and tabs coexist.
 *
 * Saves are pure links. Clicking one selects the open tab pointing at the same
 * location (and scrolls to the saved verse, if any); if no tab is open at that
 * location, a fresh tab is created and navigated there. The save itself is
 * never rendered as a tab — that keeps the saves section a clean list of
 * references rather than a duplicated tab list.
 */
function SavesSection(props: SavesSectionProps) {
  const { state, closeLayoutMenu } = props;
  const { saves, bibleData } = state;
  const { t } = useI18n();

  const categories = saves.categories.value;
  // In Bible order. The list itself is in the order the saves were made.
  const allSaves = [...saves.saves.value].sort(compareSaves);
  const allPlaylistSaves = [...saves.playlistSaves.value].sort(
    comparePlaylistSaves
  );
  const expanded = saves.expandedCategories.value;
  // Subscribe to the translation books cache so book-name lookups re-render
  // when a previously unloaded translation finishes loading.
  const translationBooksMap = bibleData.translationBooks.value;

  const renamingCategory = useSignal<string | null>(null);
  const renameValue = useSignal<string>("");

  const lookupBookName = (
    translationId: string,
    bookId: string
  ): string | null => {
    const books = translationBooksMap.get(translationId)?.books;
    return books?.find((b) => b.id === bookId)?.name ?? null;
  };

  const ensureTranslationBooks = (translationId: string) => {
    if (translationBooksMap.has(translationId)) return;
    // Fire and forget — the cache update will trigger re-render and replace
    // the bookId fallback with the friendly book name.
    void bibleData.getTranslationBooks(translationId).catch(() => {
      // Network failures here just mean we keep showing the bookId; no need
      // to bubble it up to the user from the sidebar.
    });
  };

  const openSave = (
    translationId: string,
    bookId: string,
    chapterNumber: number,
    verse?: number | [number, number]
  ) => {
    openReaderLocation(
      state,
      { translationId, bookId, chapterNumber, verse },
      () => {
        closeContextMenus();
        closeLayoutMenu();
      }
    );
  };

  // As choosing a passage does through `selectTab`: on a phone the drawer
  // gives way to the page, and both land in one history entry.
  const openPlaylistSave = (save: PlaylistSave) => {
    state.navigation.batchWrites(() => {
      closeContextMenus();
      closeLayoutMenu();
      state.sidebar.closeSettings();
      state.sidebar.closeSidebar();
      state.playlists.openPlaylistPageFor(playlistOfSave(save));
    });
  };

  const commitRename = (oldName: string) => {
    const next = renameValue.value.trim();
    renamingCategory.value = null;
    renameValue.value = "";
    if (!next || next === oldName) return;
    runSaveChange(
      state,
      saves.renameCategory(oldName, next),
      t("save-failed", { defaultValue: "Couldn't save. Please try again." })
    );
  };

  return (
    <div className="sb-saves-section">
      {categories.map((category) => {
        const items = allSaves.filter((b) =>
          saveBelongsToCategory(b, category.name)
        );
        // After the passages, so they stay in Bible order on their own.
        const playlistItems = allPlaylistSaves.filter((save) =>
          saveBelongsToCategory(save, category.name)
        );
        const isExpanded = expanded.has(category.name);
        const isRenaming = renamingCategory.value === category.name;

        return (
          <div key={category.name} className="sb-save-category">
            <div
              className={`sb-save-category-header${
                isExpanded ? " sb-save-category-header-expanded" : ""
              }`}
            >
              <button
                type="button"
                className="sb-save-category-toggle"
                onClick={() => {
                  if (isRenaming) return;
                  saves.toggleCategoryExpanded(category.name);
                }}
                aria-expanded={isExpanded}
                aria-label={category.name}
              >
                <span className="sb-save-category-icon" aria-hidden="true">
                  {/*
                    Sized to the row's text height so category headers don't get
                    a taller hit-target than the tabs around them.
                  */}
                  <SaveStarIcon isSaved size={16} />
                </span>
                {isRenaming ? (
                  <TextInput
                    size="sm"
                    className="sb-save-category-rename-input"
                    autoFocus
                    aria-label={t("new-folder-placeholder", {
                      defaultValue: "Folder name",
                    })}
                    value={renameValue.value}
                    onValueInput={(name) => {
                      renameValue.value = name;
                    }}
                    onKeyDown={(event: KeyboardEvent) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        commitRename(category.name);
                      } else if (event.key === "Escape") {
                        event.preventDefault();
                        renamingCategory.value = null;
                        renameValue.value = "";
                      }
                    }}
                    onBlur={() => commitRename(category.name)}
                    onClick={(event: MouseEvent) => event.stopPropagation()}
                  />
                ) : (
                  <span className="sb-save-category-name">{category.name}</span>
                )}
                <span
                  className={`sb-save-category-chevron${
                    isExpanded ? " sb-save-category-chevron-open" : ""
                  }`}
                  aria-hidden="true"
                >
                  <span className="material-symbols-outlined">expand_more</span>
                </span>
              </button>

              <ContextMenuWithButton
                anchorClassName="sb-save-category-menu-anchor"
                buttonClassName="sb-save-category-menu-button"
                menuClassName="sb-tab-menu"
                label={t("category-options", {
                  defaultValue: "Folder options",
                })}
              >
                <ContextMenuItem
                  className="sb-tab-menu-item"
                  onClick={() => {
                    renamingCategory.value = category.name;
                    renameValue.value = category.name;
                    closeContextMenus();
                  }}
                >
                  <MaterialIcon
                    className="sb-context-menu-item-icon"
                    aria-hidden="true"
                  >
                    edit
                  </MaterialIcon>
                  <span>{t("rename", { defaultValue: "Rename" })}</span>
                </ContextMenuItem>
                {category.name !== DEFAULT_SAVE_CATEGORY && (
                  <ContextMenuItem
                    className="sb-tab-menu-item"
                    onClick={() => {
                      confirmDeleteSaveFolder(state, category.name);
                    }}
                  >
                    <MaterialIcon
                      className="sb-context-menu-item-icon"
                      aria-hidden="true"
                    >
                      delete
                    </MaterialIcon>
                    <span>{t("delete", { defaultValue: "Delete" })}</span>
                  </ContextMenuItem>
                )}
              </ContextMenuWithButton>
            </div>

            {isExpanded && (
              <div className="sb-save-category-items">
                {items.length === 0 && playlistItems.length === 0 ? (
                  <EmptyState className="sb-save-category-empty">
                    {t("save-folder-empty", {
                      defaultValue: "No saves here yet.",
                    })}
                  </EmptyState>
                ) : (
                  <>
                    {items.map((save) => {
                      // Saves are pure links — they always render as a
                      // compact entry, never as the tab itself. Clicking one
                      // selects an open tab on the same chapter (and scrolls to
                      // the saved verse if any), or creates a new tab at the
                      // saved location when none is open.
                      ensureTranslationBooks(save.translationId);
                      const bookName =
                        lookupBookName(save.translationId, save.bookId) ??
                        save.bookId;
                      const verseSuffix = formatSaveVerse(save.verse);
                      return (
                        <div
                          key={save.id}
                          className={`sb-save-item${
                            save.verse !== undefined
                              ? " sb-save-item-verse"
                              : ""
                          }`}
                          dir="auto"
                        >
                          <button
                            type="button"
                            className="sb-save-item-button"
                            onClick={() => {
                              openSave(
                                save.translationId,
                                save.bookId,
                                save.chapterNumber,
                                save.verse
                              );
                            }}
                          >
                            <span className="sb-tab-main-title">
                              {`${bookName} ${save.chapterNumber}${verseSuffix}`}
                            </span>
                            <span
                              className="sb-tab-main-sep"
                              aria-hidden="true"
                            >
                              •
                            </span>
                            <span className="sb-tab-main-translation">
                              {translationShortName(
                                translationBooksMap,
                                save.translationId
                              )}
                            </span>
                          </button>
                          <ContextMenuWithButton
                            anchorClassName="sb-tab-menu-anchor"
                            buttonClassName="sb-tab-menu-button"
                            menuClassName="sb-tab-menu"
                            label={t("save-options", {
                              defaultValue: "Save options",
                            })}
                          >
                            <ContextMenuItem
                              className="sb-tab-menu-item"
                              onClick={() => {
                                openSaveCategoryModal(
                                  state,
                                  {
                                    kind: "passage",
                                    location: {
                                      translationId: save.translationId,
                                      bookId: save.bookId,
                                      chapterNumber: save.chapterNumber,
                                      ...(save.verse !== undefined
                                        ? { verse: save.verse }
                                        : {}),
                                    },
                                  },
                                  {
                                    mode: "edit",
                                    saveId: save.id,
                                  }
                                );
                              }}
                            >
                              <MaterialIcon
                                className="sb-context-menu-item-icon"
                                aria-hidden="true"
                              >
                                edit
                              </MaterialIcon>
                              <span>
                                {t("edit-save", {
                                  defaultValue: "Edit save",
                                })}
                              </span>
                            </ContextMenuItem>
                            <RemoveSaveMenuItem
                              state={state}
                              save={save}
                              folderName={category.name}
                            />
                          </ContextMenuWithButton>
                        </div>
                      );
                    })}
                    {playlistItems.map((save) => (
                      <SavedPlaylistItem
                        key={save.id}
                        state={state}
                        save={save}
                        folderName={category.name}
                        onOpen={openPlaylistSave}
                      />
                    ))}
                  </>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Layout shared by the mobile drawer's Tabs, Bookmarks and Saves screens: a
 * fixed top bar (Close (X) or Back arrow, a start-aligned title, then
 * optional trailing actions) over a body that scrolls on its own. Close when
 * the screen was opened straight from the bottom toolbar; Back when it was
 * opened from another drawer screen.
 */
function MobileScreen(props: {
  title: string;
  isClose: boolean;
  onClose: () => void;
  actions?: ComponentChildren;
  children: ComponentChildren;
}) {
  const { title, isClose, onClose, actions, children } = props;
  const { t } = useI18n();
  const closeLabel = isClose
    ? t("close", { defaultValue: "Close" })
    : t("back", { defaultValue: "Back" });

  return (
    <div className="sb-mobile-screen">
      <div className="sb-mobile-screen-header">
        <IconButton
          size="lg"
          className="sb-mobile-screen-header-button"
          icon={isClose ? "close" : "arrow_back"}
          label={closeLabel}
          onClick={onClose}
        />
        <h2 className="sb-mobile-screen-title">{title}</h2>
        {actions}
      </div>
      <div className="sb-mobile-screen-body">{children}</div>
    </div>
  );
}

export function Tabs(props: TabsProps) {
  const { state, closeLayoutMenu, effectivelyCollapsed } = props;
  const { app, tabs: tabsManager, saves, bookmarks } = state;
  // Slot-only tabs back an "open in new panel" clone and are intentionally
  // hidden from the tab strip.
  const tabs = tabsManager.tabs.value.filter((tab) => !tab.slotOnly);
  const selectedTabId = tabsManager.selectedTabId.value;
  // Mobile shows one reader at a time, so a tab has no other panel to open in.
  const panelsEnabled = app.panelsEnabled.value && !app.isMobile.value;
  const isSavesFilterActive = saves.isFilterActive.value;
  const isBookmarksPanelOpen = bookmarks.isPanelOpen.value;
  const { t, language } = useI18n();

  // The toggle draws the same stack as the reader's button, but for all of
  // the user's bookmarks: most recently moved in front, at most three shown.
  // Like the saves star beside it, it is an outline while off and filled in
  // the active color while on; the bookmarks' own colors would make it look
  // on when it is off.
  const allBookmarks = bookmarks.bookmarks.value;
  // Desktop hides the tab lists' scrollbars, so fade an edge that has tabs
  // scrolled past it to show there's more.
  const tabListFadeRef = useScrollEdgeFadeRef("y");

  if (effectivelyCollapsed) {
    return (
      <div className="sb-sidebar-collapsed-tab-list" ref={tabListFadeRef}>
        {tabs.map((tab) => {
          const isSelected = tab.id === selectedTabId;
          const shortTitle = tab.readingState.shortTitle.value;
          const fullTitle = tab.readingState.title.value || shortTitle;
          const session = tab.sharedSession;
          const sessionUsers = session?.connectedUsers.value ?? [];
          const isPlayingAudio = isTabPlayingAudio(state, tab);
          const panes = getPanesShowingTab(state, tab);
          const titleLabel =
            session && sessionUsers.length > 0
              ? t("collapsed-tab-shared-label", {
                  title: fullTitle,
                  count: sessionUsers.length,
                  defaultValue: "{{title}} — shared session, {{count}} present",
                })
              : fullTitle;
          const label =
            panes.length > 0
              ? t("collapsed-tab-pane-label", {
                  label: titleLabel,
                  pane: tabPanesLabel(state, panes, t, language),
                  defaultValue: "{{label}} — {{pane}}",
                })
              : titleLabel;

          return (
            <TooltipTrigger key={tab.id} label={fullTitle}>
              <button
                onClick={() => {
                  closeContextMenus();
                  closeLayoutMenu();
                  app.selectTab(tab.id);
                }}
                className={`sb-collapsed-tab-tile${
                  isSelected ? " sb-collapsed-tab-tile-selected" : ""
                }`}
                aria-label={
                  isPlayingAudio
                    ? t("collapsed-tab-playing-label", {
                        label,
                        defaultValue: "{{label}} — playing audio",
                      })
                    : label
                }
              >
                <span className="sb-collapsed-tab-title">{shortTitle}</span>
                {panes.length > 0 && (
                  <span className="sb-tab-pane-icon">
                    <PaneLayoutPreview
                      layoutId={app.effectiveSlotLayout.value}
                      filledPanes={panes}
                    />
                  </span>
                )}
                {isPlayingAudio && (
                  <MaterialIcon
                    className="sb-collapsed-tab-audio-icon"
                    aria-hidden="true"
                  >
                    volume_up
                  </MaterialIcon>
                )}
                {session &&
                  sessionUsers.length > 0 &&
                  (() => {
                    const options = session.options.value;
                    const sorted = sortUsersByRole(sessionUsers, options);
                    const shown = sorted.slice(0, 3);
                    const extra = sorted.length - shown.length;
                    return (
                      <span
                        className="sb-collapsed-tab-presence"
                        aria-hidden="true"
                      >
                        {shown.map((user) => {
                          const role = getUserSessionRole(options, user);
                          return (
                            <span
                              key={user.connectionId}
                              className={`sb-collapsed-tab-presence-dot${role ? ` sb-collapsed-tab-presence-dot-${role === "co-host" ? "cohost" : "host"}` : ""}`}
                              style={{ backgroundColor: user.visual.color }}
                            />
                          );
                        })}
                        {extra > 0 && (
                          <span className="sb-collapsed-tab-presence-more">
                            +{extra}
                          </span>
                        )}
                      </span>
                    );
                  })()}
              </button>
            </TooltipTrigger>
          );
        })}
        <IconButton
          onClick={() => {
            app.addTab();
          }}
          className="sb-tab-add-button sb-collapsed-tab-add-button"
          icon="add"
          label={t("create-new-tab", { defaultValue: "Create new tab" })}
        />
      </div>
    );
  }

  // Mobile counterpart of the saves screen below, for the bookmarks panel.
  if (app.isMobile.value && isBookmarksPanelOpen) {
    return (
      <MobileScreen
        title={t("bookmarks", { defaultValue: "Bookmarks" })}
        isClose={bookmarks.openedFromToolbar.value}
        onClose={() => {
          // From the More menu, Close dismisses the drawer; from the Tabs
          // header, Back returns to the Tabs list.
          if (bookmarks.openedFromToolbar.value) {
            bookmarks.closePanel();
            state.sidebar.closeSidebar();
          } else {
            bookmarks.closePanel();
          }
        }}
      >
        <BookmarksPanel state={state} closeLayoutMenu={closeLayoutMenu} />
      </MobileScreen>
    );
  }

  // On mobile, the Saves bottom-tab opens this drawer with the saves
  // filter active. Rather than show the tabs list + search, present a focused
  // full-screen Saves view: a dedicated header (close / title / new
  // folder) over the existing collapsible SavesSection.
  if (app.isMobile.value && isSavesFilterActive) {
    const createNewCategory = () => {
      const base = t("new-save-folder", { defaultValue: "New folder" });
      const existing = new Set(saves.categories.value.map((c) => c.name));
      let name = base;
      let n = 2;
      while (existing.has(name)) {
        name = `${base} ${n++}`;
      }
      runSaveChange(
        state,
        saves.createCategory(name),
        t("save-failed", { defaultValue: "Couldn't save. Please try again." })
      );
    };

    return (
      <MobileScreen
        title={t("saves", { defaultValue: "Saves" })}
        isClose={saves.openedFromToolbar.value}
        onClose={() => {
          // Opened from the bottom toolbar → Close (X) dismisses the whole
          // drawer. Opened from the Tabs header → Back arrow turns the
          // filter off, returning to the Tabs list it came from.
          if (saves.openedFromToolbar.value) {
            // Reset the view (filter + source flag) so the next time the
            // tabs drawer opens it starts on the Tabs list, not a stale
            // saves screen.
            saves.closeView();
            state.sidebar.closeSidebar();
          } else if (saves.isFilterActive.value) {
            saves.toggleFilter();
          }
        }}
        actions={
          <IconButton
            size="lg"
            className="sb-mobile-screen-header-button"
            icon="create_new_folder"
            label={t("new-save-folder", { defaultValue: "New folder" })}
            onClick={createNewCategory}
          />
        }
      >
        <SavesSection state={state} closeLayoutMenu={closeLayoutMenu} />
      </MobileScreen>
    );
  }

  const tabList = (
    <div className="sb-sidebar-tab-list" ref={tabListFadeRef}>
      {isBookmarksPanelOpen && (
        <>
          <BookmarksPanel state={state} closeLayoutMenu={closeLayoutMenu} />
          <div className="sb-sidebar-tabs-divider" role="separator" />
        </>
      )}
      {isSavesFilterActive && (
        <>
          <SavesSection state={state} closeLayoutMenu={closeLayoutMenu} />
          <div className="sb-sidebar-tabs-divider" role="separator" />
        </>
      )}
      {tabs.map((tab) => {
        const isSelected = tab.id === selectedTabId;
        return (
          <TabRow
            key={tab.id}
            state={state}
            tab={tab}
            isSelected={isSelected}
            closeLayoutMenu={closeLayoutMenu}
            panelsEnabled={panelsEnabled}
          />
        );
      })}
    </div>
  );

  if (app.isMobile.value) {
    return (
      <MobileScreen
        title={t("tabs", { defaultValue: "Tabs" })}
        isClose={state.sidebar.tabsOpenedFromToolbar.value}
        onClose={() => {
          state.sidebar.closeSidebar();
          if (!state.sidebar.tabsOpenedFromToolbar.value) {
            state.selector.setOpen(true);
          }
        }}
        actions={
          <>
            <IconButton
              size="lg"
              className="sb-mobile-screen-header-button sb-sidebar-tabs-header-bookmarks-button"
              icon={
                <BookmarkStackIcon
                  bookmarks={allBookmarks}
                  size={24}
                  paint={isBookmarksPanelOpen ? "current" : "outline"}
                />
              }
              label={t("bookmarks", { defaultValue: "Bookmarks" })}
              pressed={isBookmarksPanelOpen}
              onClick={() => {
                // Opened from the Tabs header, so it gets a Back arrow.
                bookmarks.openedFromToolbar.value = false;
                bookmarks.togglePanel();
              }}
            />
            <IconButton
              size="lg"
              className="sb-mobile-screen-header-button sb-sidebar-tabs-header-saves-button"
              icon={<SaveStarIcon isSaved={isSavesFilterActive} size={24} />}
              label={t("saves", { defaultValue: "Saves" })}
              pressed={isSavesFilterActive}
              onClick={() => {
                // Opened from the Tabs header: backing out of the saves
                // view should return here, so it gets a Back arrow (not an X).
                saves.openedFromToolbar.value = false;
                saves.toggleFilter();
              }}
            />
            <IconButton
              size="lg"
              className="sb-mobile-screen-header-button sb-sidebar-tabs-header-share-button"
              icon={
                <CustomizableIcon id="share">
                  <MaterialIcon aria-hidden="true">share</MaterialIcon>
                </CustomizableIcon>
              }
              label={t("share", { defaultValue: "Share" })}
              onClick={() => {
                openShareSheetForCurrentTab(state);
              }}
            />
            <IconButton
              size="lg"
              className="sb-mobile-screen-header-button sb-tab-add-button"
              icon="add"
              label={t("create-new-tab", { defaultValue: "Create new tab" })}
              onClick={() => {
                app.addTab();
              }}
            />
          </>
        }
      >
        {tabList}
      </MobileScreen>
    );
  }

  return (
    <>
      <div className="sb-sidebar-tabs-header">
        <h3 className="sb-sidebar-tabs-title">
          {t("tabs", { defaultValue: "Tabs" })}
        </h3>
        <div className="sb-sidebar-tabs-header-actions">
          <IconButton
            className="sb-sidebar-tabs-header-icon-button sb-sidebar-tabs-header-bookmarks-button"
            icon={
              <BookmarkStackIcon
                bookmarks={allBookmarks}
                size={24}
                paint={isBookmarksPanelOpen ? "current" : "outline"}
              />
            }
            label={t("bookmarks", { defaultValue: "Bookmarks" })}
            pressed={isBookmarksPanelOpen}
            onClick={() => {
              bookmarks.openedFromToolbar.value = false;
              bookmarks.togglePanel();
            }}
          />
          <IconButton
            className="sb-sidebar-tabs-header-icon-button sb-sidebar-tabs-header-saves-button"
            icon={<SaveStarIcon isSaved={isSavesFilterActive} size={24} />}
            label={t("saves", { defaultValue: "Saves" })}
            pressed={isSavesFilterActive}
            onClick={() => {
              saves.toggleFilter();
            }}
          />
          <CloseButton
            className="sb-sidebar-tabs-header-close-button"
            onClose={state.sidebar.closeSidebar}
          />
          <IconButton
            onClick={() => {
              app.addTab();
            }}
            className="sb-sidebar-tabs-header-icon-button sb-tab-add-button"
            icon="add"
            label={t("create-new-tab", { defaultValue: "Create new tab" })}
          />
        </div>
      </div>

      {tabList}
    </>
  );
}

/**
 * Fixed-position toast list at the top-left of the viewport showing live
 * shared sessions from other users that the current client isn't already
 * in. Ported from develop's top-left notification pattern — no separate
 * notifications box; the toasts ARE the notifications.
 */
export function SharedSessionsToasts(props: { state: SeedBibleState }) {
  const { state } = props;
  const { invitations, tabs: tabsManager } = state;
  const { t } = useI18n();

  const openSharedSessionIds = new Set(
    tabsManager.tabs.value
      .map((tab) => tab.sharedSession?.id)
      .filter(Boolean) as string[]
  );
  const entries = invitations.availableSessions.value.filter(
    (entry) => !openSharedSessionIds.has(entry.sessionId)
  );

  if (entries.length === 0) {
    return null;
  }

  return (
    <div
      className="sb-shared-toasts"
      role="region"
      aria-label={t("shared-sessions", { defaultValue: "Shared sessions" })}
    >
      {entries.map((entry) => {
        const hostName = displayNameOf(
          { userId: entry.hostUserId, name: entry.hostProfile?.name },
          t
        );
        // Pure-hash visual keyed by hostUserId — same key every client uses
        // for this host, so everyone sees the same icon+color combo.
        const visual = getUserAnimalVisual(entry.hostUserId);
        const hostImage = entry.hostProfile?.pictureUrl ?? null;

        return (
          <div key={entry.sessionId} className="sb-shared-toast">
            <button
              className="sb-shared-toast-button"
              onClick={() => {
                closeContextMenus();
                void invitations.joinAvailableSession(entry);
              }}
            >
              {hostImage ? (
                <span
                  className="sb-tab-user-icon sb-tab-user-icon-has-image"
                  style={{ borderColor: visual.color }}
                >
                  <img
                    className="sb-tab-user-icon-image"
                    src={hostImage}
                    alt=""
                  />
                </span>
              ) : (
                <span
                  className="sb-tab-user-icon sb-tab-user-icon-animal"
                  style={{
                    borderColor: visual.color,
                    backgroundColor: visual.color,
                  }}
                >
                  <span className="material-symbols-outlined">
                    {visual.defaultIcon}
                  </span>
                </span>
              )}
              <div className="sb-shared-toast-main">
                <span className="sb-shared-toast-host">{hostName}</span>
                <span className="sb-shared-toast-label">
                  {t("shared-session-click-to-join", {
                    defaultValue: "is sharing — click to join",
                  })}
                </span>
              </div>
            </button>
            <CloseButton
              className="sb-shared-toast-dismiss"
              size="sm"
              label={t("dismiss", { defaultValue: "Dismiss" })}
              onClose={(event) => {
                event.stopPropagation();
                invitations.dismissAvailableSession(entry);
              }}
            />
          </div>
        );
      })}
    </div>
  );
}

/**
 * Just the avatar visual — the image (when the user has a profile picture),
 * a generic account icon (when they don't, and nobody else is around), or
 * the deterministic animal icon + color (when they don't, and other people
 * are present). Reused by the sidebar bottom-right avatar button and by the
 * mobile header account button so the two surfaces always show the same
 * identity.
 */
export function SelfAvatarVisual(props: { state: SeedBibleState }) {
  const { state } = props;
  const { login } = state;
  const { t } = useI18n();
  const profile = login.profile.value;
  // Share identity with connected-user rendering so the avatar shows the
  // same icon/color as the user's row inside a shared session.
  const visualKey = getConnectedUserVisualKey({
    userId: state.login.userId.value,
    connectionId: state.os.connectionId,
  });
  const visual = getUserAnimalVisual(visualKey);
  // The server can't see the session saved on this device, so it renders the
  // signed-out icon. Keep rendering that until mount: Preact keeps the
  // server's classes while hydrating, so a picture that loaded before then
  // would sit in the signed-out icon's box — square, with no border — until
  // the next reload.
  const isMounted = login.isLocalConfigHydrated.value;
  const imageUrl = isMounted ? (profile?.pictureUrl ?? null) : null;

  // `sb-self-avatar` marks the reader's own picture, wherever it shows, for
  // decorations that belong on it alone (the Christmas theme's Santa hat).
  return (
    <span className="sb-self-avatar">
      <Avatar
        imageUrl={imageUrl}
        visual={visual}
        title={getSelfDisplayNameAfterMount(state, t)}
        genericFallback={!isInMultiUserIdentityContext(state, isMounted)}
      />
    </span>
  );
}

/**
 * True when the current user is in a context where other people can see
 * them — a shared reading session, or a chat that includes another person
 * (including someone who is currently inactive). That's when the
 * animal+color fallback is needed to tell people apart.
 *
 * Chats only count once mounted: they load for the signed-in account, which
 * the server never sees (see `SelfAvatarVisual`).
 */
function isInMultiUserIdentityContext(
  state: SeedBibleState,
  isMounted: boolean
): boolean {
  const tabs = state.tabs?.tabs?.value;
  if (tabs?.some((tab) => tab.sharedSession != null)) {
    return true;
  }
  if (!isMounted) {
    return false;
  }
  const chats = state.chats?.chats?.value;
  return chats?.some((chat) => chatHasOtherPeople(chat)) ?? false;
}

/**
 * {@link getSelfDisplayName}, but signed-out until mount, for attributes the
 * server renders: Preact keeps the server's attribute values while hydrating,
 * so a name known earlier would leave a stale "Anonymous" in place.
 */
function getSelfDisplayNameAfterMount(
  state: SeedBibleState,
  t: (key: string, options?: Record<string, unknown>) => string
): string {
  return state.login.isLocalConfigHydrated.value
    ? getSelfDisplayName(state, t)
    : t("anonymous", { defaultValue: "Anonymous" });
}

/** Display name for the current user — used as the avatar tooltip / aria-label. */
export function getSelfDisplayName(
  state: SeedBibleState,
  t: (key: string, options?: Record<string, unknown>) => string
): string {
  const userId = state.login.userId.value;
  const profile = state.login.profile.value;
  return (
    trimmedOrNull(profile?.name) ??
    (userId
      ? visualAnonymousLabel(getUserAnimalVisual(userId), t)
      : t("anonymous", { defaultValue: "Anonymous" }))
  );
}

/**
 * Button at the bottom-right of the sidebar showing the current user's
 * avatar. Opens the Profile screen — the desktop entry point for it (#1554).
 * Account settings now hangs off Profile rather than being reached directly.
 */
function SelfAvatarButton(props: { state: SeedBibleState }) {
  const { state } = props;
  const { t } = useI18n();
  const displayName = getSelfDisplayNameAfterMount(state, t);
  const label = t("open-profile", { defaultValue: "Open profile" });

  return (
    <TooltipTrigger label={displayName}>
      <button
        className="sb-sidebar-self-avatar"
        onClick={() => {
          state.openProfile();
        }}
        aria-label={`${label} (${displayName})`}
      >
        <SelfAvatarVisual state={state} />
      </button>
    </TooltipTrigger>
  );
}

/** How long the sidebar's width transition runs (the CSS uses the same token). */
const SIDEBAR_RESIZE_MS = durationMs("--sb-duration-slow");

export function Sidebar(props: SidebarProps) {
  const { state } = props;
  const { app, tabsLayout, sidebar } = state;
  const paneLayout = app.panelsEnabled.value
    ? tabsLayout.layout.value
    : "single";
  const panelsEnabled = app.panelsEnabled.value;
  const isSettingsOpen = sidebar.isSettingsOpen.value;
  const isCollapsed = sidebar.isSidebarCollapsed.value;
  const isMobileOpen = sidebar.isMobileOpen.value;
  const effectivelyCollapsed = isCollapsed && !isMobileOpen && !isSettingsOpen;
  const isLayoutMenuOpen = useSignal(false);

  // Only an expand or collapse the user asked for animates (see
  // `isUserResize`); the rest snap. While it animates the sidebar clips its
  // contents (see Tabs.css), and only then, so nothing is cut off the rest of
  // the time. A timer rather than
  // `transitionend`, which never fires when there's no transition (mobile,
  // reduced motion) and would leave it clipped. `animateToggle` covers the
  // render that flips it, so the very first frame is already clipped; an
  // effect alone lands a frame late, after the expanded list has been painted
  // squeezed into the rail.
  const isResizing = useSignal(false);
  const previousCollapsed = useRef(effectivelyCollapsed);
  const animateToggle =
    previousCollapsed.current !== effectivelyCollapsed &&
    sidebar.isUserResize();
  useEffect(() => {
    if (previousCollapsed.current === effectivelyCollapsed) return;
    previousCollapsed.current = effectivelyCollapsed;
    if (!animateToggle) return;
    isResizing.value = true;
    const timer = setTimeout(() => {
      isResizing.value = false;
    }, SIDEBAR_RESIZE_MS);
    return () => clearTimeout(timer);
  }, [effectivelyCollapsed]);
  const resizing = animateToggle || isResizing.value;

  // In the compact-desktop band an expanded sidebar floats over the reader as
  // an overlay (see Tabs.css). When it does, we render a scrim behind it so
  // that (a) input to the reader below is blocked while the overlay is up and
  // (b) clicking anywhere outside the sidebar collapses it back to the rail.
  const isOverlay = app.isCompactDesktop.value && !effectivelyCollapsed;

  // The guided tour opens the pane-layout menu while its step is active so the
  // layout options are visible behind the coachmark.
  const tourWantsLayoutMenu =
    state.tutorial.running.value &&
    state.tutorial.currentStep.value?.id === "pane-layout";

  const closeLayoutMenu = () => {
    isLayoutMenuOpen.value = false;
  };

  const { t } = useI18n();

  return (
    <>
      {isOverlay && (
        <div
          className="sb-sidebar-scrim"
          onClick={sidebar.collapseSidebarOverlay}
          aria-hidden="true"
        />
      )}
      <aside
        className={`sb-tabs-sidebar${effectivelyCollapsed ? " sb-tabs-sidebar-collapsed" : ""}${isMobileOpen ? " sb-tabs-sidebar-mobile-open" : ""}${resizing ? " sb-tabs-sidebar-resizing" : ""}`}
      >
        {!isSettingsOpen && (
          <TabsHeader
            state={state}
            effectivelyCollapsed={effectivelyCollapsed}
            panelsEnabled={panelsEnabled}
            paneLayout={paneLayout}
            isLayoutMenuOpen={isLayoutMenuOpen.value || tourWantsLayoutMenu}
            layoutMenuHeldByTour={tourWantsLayoutMenu}
            toggleLayoutMenu={() => {
              closeContextMenus();
              const willOpen = !isLayoutMenuOpen.value;
              isLayoutMenuOpen.value = willOpen;
              // Teach the panel layout the first time the user opens it.
              if (willOpen) {
                state.tutorial.startContextual("pane-layout");
              }
            }}
            closeLayoutMenu={closeLayoutMenu}
            setLayout={(layout) => {
              tabsLayout.setLayout(layout);
              closeLayoutMenu();
            }}
          />
        )}

        {isSettingsOpen ? (
          <Settings state={state} />
        ) : (
          <Tabs
            state={state}
            closeLayoutMenu={closeLayoutMenu}
            effectivelyCollapsed={effectivelyCollapsed}
          />
        )}

        <div
          className={`sb-sidebar-bottom-actions${
            effectivelyCollapsed ? " sb-sidebar-bottom-actions-collapsed" : ""
          }`}
        >
          <IconButton
            onClick={sidebar.toggleSettings}
            data-tutorial="settings"
            className="sb-sidebar-icon-button"
            icon="settings"
            label={t("settings", { defaultValue: "Settings" })}
            pressed={isSettingsOpen}
          />
          <SelfAvatarButton state={state} />
        </div>
      </aside>
    </>
  );
}
