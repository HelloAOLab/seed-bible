import { useSignal } from "@preact/signals";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import {
  formatReadingPlanId,
  getReadingCalendar,
  latestReadingPlanProgress,
  summarizeCalendar,
  type ReadingPlan,
  type ReadingPlanProgress,
} from "../../managers/ReadingPlansManager";
import type { PlaylistPlayHistory } from "../../managers/PlaylistManager";
import {
  isPlaylistPlayHistoryComplete,
  playlistPlayHistoryPercent,
} from "../../managers/PlaylistManager";
import { getSelfDisplayName } from "../Tabs/Tabs";
import { getUserAnimalVisual } from "../../managers/UserVisual";
import { ExpandableText } from "../ExpandableText/ExpandableText";
import { MaterialIcon } from "../icons";
import { Spinner } from "../Spinner/Spinner";
import { useI18n } from "../../i18n";
import { friendsRowSubtitle } from "../FriendsPane/FriendsPane";
import "./ProfilePane.css";
import { Button } from "../Button/Button";
import { IconButton } from "../IconButton/IconButton";
import { ProfileMenu } from "./ProfileMenu";

export const PROFILE_PANE_ID = "profile-screen-pane";

export interface ProfileScreenProps {
  state: SeedBibleState;
  /** Opens the "Edit profile" screen (name, location, description). */
  onEditProfile: () => void;
  /** Opens the reading plans pane. */
  onOpenReadingPlans: () => void;
  /** Opens the playlist history screen. */
  onOpenPlaylistHistory: () => void;
  /**
   * Opens the featured playlist's page, where it can be continued or played
   * again. Resolves once the page is open (the profile can close); rejects
   * when the playlist cannot be loaded, leaving this screen up.
   */
  onContinuePlaylist: (entry: PlaylistPlayHistory) => void | Promise<void>;
  /** Opens the "Your content" screen. */
  onOpenYourContent: () => void;
  /** Opens the Friends screen. */
  onOpenFriends: () => void;
  /** Opens the Admin page. Its row only shows for admins. */
  onOpenAdmin: () => void;
}

/** Pane header title. A component so it can call `useI18n`. */
export function ProfilePaneTitle() {
  const { t } = useI18n();
  return <>{t("profile", { defaultValue: "Profile" })}</>;
}

/**
 * The user's initials, for the avatar when they have no profile picture. Takes
 * the first letter of the first two words, so "Craig Anders" reads "CA" and a
 * single-word name reads as one letter. Uppercasing is left to CSS.
 */
export function getInitials(displayName: string): string {
  return displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => Array.from(word)[0] ?? "")
    .join("");
}

/**
 * The large round avatar at the top of a profile: the person's picture, or
 * their initials when there's none or it doesn't load. Ringed in their color,
 * the same one their small avatar has everywhere else.
 */
export function ProfileAvatar(props: {
  pictureUrl: string | null;
  name: string;
  /** Whose it is, which decides the ring's color. Null: no ring. */
  userId: string | null;
}) {
  // Keyed by URL so a new picture gets a fresh attempt after an old one failed.
  const failedUrl = useSignal<string | null>(null);
  const { pictureUrl, userId } = props;
  const showPicture = !!pictureUrl && failedUrl.value !== pictureUrl;
  const ring = userId ? getUserAnimalVisual(userId).color : null;

  return (
    <span
      className="sb-profile-avatar"
      style={ring ? { "--sb-profile-avatar-ring": ring } : undefined}
      aria-hidden="true"
    >
      {showPicture ? (
        // An <img> rather than a CSS background: an address with a space,
        // quote or bracket breaks an unquoted `url(...)` and leaves it blank.
        <img
          className="sb-profile-avatar-image"
          src={pictureUrl}
          alt=""
          onError={() => {
            failedUrl.value = pictureUrl;
          }}
        />
      ) : (
        getInitials(props.name)
      )}
    </span>
  );
}

/** What the reading-plans card shows, once a plan in progress has been found. */
export interface ActivePlanSummary {
  plan: ReadingPlan;
  title: string | null;
  /** Fraction of the plan's reading days completed, 0–1. */
  fraction: number;
  dayNumber: number;
  totalDays: number;
  streak: number;
}

/**
 * The plan a reading-plans card should feature: the furthest along of the
 * plans someone has started that still has a day left to read. Null when
 * none has, and the card says so instead.
 */
export function pickActivePlan(
  started: readonly { plan: ReadingPlan; progress: ReadingPlanProgress }[],
  nowMs = Date.now()
): ActivePlanSummary | null {
  let best: ActivePlanSummary | null = null;
  for (const { plan, progress } of started) {
    const summary = summarizeCalendar(
      getReadingCalendar(plan, progress, nowMs),
      nowMs,
      progress.timeZone
    );
    if (summary.totalDays === 0 || summary.next == null) continue;

    const candidate: ActivePlanSummary = {
      plan,
      title: plan.title,
      fraction: summary.doneDays / summary.totalDays,
      dayNumber: summary.nextDayNumber ?? summary.doneDays + 1,
      totalDays: summary.totalDays,
      streak: summary.streak,
    };
    if (!best || candidate.fraction > best.fraction) {
      best = candidate;
    }
  }
  return best;
}

/** The signed-in user's plan for their own reading-plans card. */
function findActivePlan(state: SeedBibleState): ActivePlanSummary | null {
  const { readingPlans } = state;
  const progresses = readingPlans.userReadingPlanProgresses.value;
  const fullById = new Map(
    readingPlans.fullReadingPlans.value.map((p) => [
      formatReadingPlanId(p.recordName, p.address),
      p,
    ])
  );

  return pickActivePlan(
    readingPlans.userReadingPlans.value.flatMap((meta) => {
      if (meta.status === "draft") return [];
      const planId = formatReadingPlanId(meta.recordName, meta.address);
      const progress = latestReadingPlanProgress(progresses, planId);
      const full = fullById.get(planId);
      // The card is titled by the list's copy, which an edit updates first.
      return progress && full
        ? [{ plan: { ...full, title: meta.title }, progress }]
        : [];
    })
  );
}

/**
 * A pane-header back button that returns to the Profile screen. Used by the
 * screens reached from Profile — "Your content" and "Edit profile" — which are
 * fullscreen panes, so opening one closes Profile behind it; without this the
 * only way out is the close button, which drops the user back at the reader.
 */
export function ProfileBackButton(props: { onBack: () => void }) {
  const { t } = useI18n();
  return (
    <IconButton
      className="sb-profile-pane-back"
      icon="arrow_back"
      label={t("back", { defaultValue: "Back" })}
      onClick={props.onBack}
    />
  );
}

/**
 * The avatar and its edit affordance, as one tap target. Clicking anywhere on
 * it opens the picture cropper directly — there is no intermediate screen.
 * The badge is a pencil once a picture is set and a "+" while there is none,
 * so it reads as "replace this" rather than "add one" when there already is.
 */
export function ProfileAvatarButton(props: {
  state: SeedBibleState;
  onEdit: () => void;
}) {
  const { t } = useI18n();
  const pictureUrl = props.state.login.profile.value?.pictureUrl ?? null;
  const displayName = getSelfDisplayName(props.state, t);

  return (
    <button
      type="button"
      className="sb-profile-avatar-button"
      onClick={props.onEdit}
      aria-label={t("change-profile-picture", {
        defaultValue: "Change profile picture",
      })}
    >
      <ProfileAvatar
        pictureUrl={pictureUrl}
        name={displayName}
        userId={props.state.login.userId.value}
      />
      <span className="sb-profile-avatar-edit" aria-hidden="true">
        <MaterialIcon>{pictureUrl ? "edit" : "add"}</MaterialIcon>
      </span>
    </button>
  );
}

/**
 * Email address and, when the user has set one, their location — the line of
 * small print at the bottom of the profile card.
 */
export function ProfileContactLine(props: { state: SeedBibleState }) {
  const { login } = props.state;
  const email = login.userInfo.value?.email ?? null;
  const location = login.profile.value?.location ?? null;

  if (!email && !location) {
    return null;
  }

  return (
    <p className="sb-profile-contact">
      {email ? (
        <span className="sb-profile-email">
          <MaterialIcon aria-hidden="true">mail</MaterialIcon>
          {email}
        </span>
      ) : null}
      {location ? (
        <span className="sb-profile-location">
          <MaterialIcon aria-hidden="true">location_on</MaterialIcon>
          {location}
        </span>
      ) : null}
    </p>
  );
}

/** A tappable card: icon tile, title, optional subtitle, and a trailing arrow. */
function ProfileRow(props: {
  icon: string;
  title: string;
  subtitle?: string;
  onClick: () => void;
}) {
  return (
    <button type="button" className="sb-profile-row" onClick={props.onClick}>
      <span className="sb-profile-tile" aria-hidden="true">
        <MaterialIcon>{props.icon}</MaterialIcon>
      </span>
      <span className="sb-profile-row-text">
        <span className="sb-profile-row-title">{props.title}</span>
        {props.subtitle ? (
          <span className="sb-profile-row-subtitle">{props.subtitle}</span>
        ) : null}
      </span>
      <span className="sb-profile-row-arrow" aria-hidden="true">
        <MaterialIcon>arrow_forward</MaterialIcon>
      </span>
    </button>
  );
}

/**
 * The most recently started playlist session. History is stored newest-first;
 * sorting again keeps a stale or partial list honest.
 */
function latestPlaylistHistory(
  history: PlaylistPlayHistory[]
): PlaylistPlayHistory | null {
  return [...history].sort((a, b) => b.startedAtMs - a.startedAtMs)[0] ?? null;
}

/**
 * Playlist history, in the same card as reading plans. The latest session
 * shows its name and completion, with "Continue latest playlist" so the
 * action says what it resumes. View all opens the full list.
 */
function PlaylistHistoryCard(props: {
  state: SeedBibleState;
  onViewAll: () => void;
  onContinue: (entry: PlaylistPlayHistory) => void | Promise<void>;
}) {
  const { t } = useI18n();
  const opening = useSignal(false);
  const latest = latestPlaylistHistory(
    props.state.playlists.userPlaylistHistory.value
  );
  const percent = latest
    ? Math.round(playlistPlayHistoryPercent(latest) * 100)
    : 0;
  const complete = latest != null && isPlaylistPlayHistoryComplete(latest);
  const title =
    latest?.playlistTitle ??
    t("untitled-playlist", { defaultValue: "Untitled playlist" });

  return (
    <div className="sb-profile-playlist-history">
      <span className="sb-profile-plans-head">
        <span className="sb-profile-tile" aria-hidden="true">
          <MaterialIcon>playlist_play</MaterialIcon>
        </span>
        <span className="sb-profile-plans-title">
          {t("my-playlist-history", { defaultValue: "My playlist history" })}
        </span>
        <button
          type="button"
          className="sb-profile-plans-link"
          onClick={props.onViewAll}
        >
          {t("view-all", { defaultValue: "View all" })}
          <MaterialIcon>arrow_forward</MaterialIcon>
        </button>
      </span>

      {latest ? (
        <button
          type="button"
          className="sb-profile-playlist-continue"
          aria-busy={opening.value}
          onClick={() => {
            if (opening.peek()) {
              return;
            }
            opening.value = true;
            void Promise.resolve(props.onContinue(latest)).then(
              () => {
                opening.value = false;
              },
              () => {
                opening.value = false;
              }
            );
          }}
        >
          <span
            className="sb-profile-progress"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            aria-label={t("playlist-history-percent", {
              percent,
              defaultValue: "{{percent}}% complete",
            })}
          >
            <span
              className="sb-profile-progress-fill"
              style={{ width: `${percent}%` }}
            />
          </span>
          <span className="sb-profile-plans-foot sb-profile-playlist-continue-foot">
            <span className="sb-profile-playlist-continue-label">
              {opening.value ? <Spinner size="0.875rem" /> : null}
              {complete
                ? t("replay-latest-playlist", {
                    defaultValue: "Replay latest playlist",
                  })
                : t("continue-latest-playlist", {
                    defaultValue: "Continue latest playlist",
                  })}
            </span>
            <span className="sb-profile-plans-name">{title}</span>
          </span>
        </button>
      ) : (
        <span className="sb-profile-plans-foot">
          <span className="sb-profile-plans-name">
            {t("playlist-history-empty", {
              defaultValue: "Playlists you listen to will show up here.",
            })}
          </span>
        </span>
      )}
    </div>
  );
}

/**
 * The reading-plans card: progress bar, plan name, day count and streak.
 * Your own profile and a friend's both show one, each with its own words.
 */
export function ReadingPlansCard(props: {
  plan: ActivePlanSummary | null;
  title: string;
  /** Beside the arrow, saying where the card goes. */
  linkLabel: string;
  /** Shown in place of a plan when none is under way. */
  emptyMessage: string;
  /** Left out when there's nowhere to go, and the card isn't a button. */
  onOpen?: () => void;
}) {
  const { t } = useI18n();
  const { plan, onOpen } = props;
  const Card = onOpen ? "button" : "div";

  return (
    <Card
      type={onOpen ? "button" : undefined}
      className="sb-profile-plans"
      onClick={onOpen}
    >
      <span className="sb-profile-plans-head">
        <span className="sb-profile-tile" aria-hidden="true">
          <MaterialIcon>menu_book</MaterialIcon>
        </span>
        <span className="sb-profile-plans-title">{props.title}</span>
        {onOpen ? (
          <span className="sb-profile-plans-link">
            {props.linkLabel}
            <MaterialIcon>arrow_forward</MaterialIcon>
          </span>
        ) : null}
      </span>

      {plan ? (
        <>
          <span
            className="sb-profile-progress"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={plan.totalDays}
            aria-valuenow={plan.dayNumber}
          >
            <span
              className="sb-profile-progress-fill"
              style={{ width: `${Math.round(plan.fraction * 100)}%` }}
            />
          </span>
          <span className="sb-profile-plans-foot">
            <span className="sb-profile-plans-name">
              {plan.title ??
                t("untitled-reading-plan", { defaultValue: "Untitled plan" })}
            </span>
            <span className="sb-profile-plans-stats">
              {t("plan-day-of", {
                day: plan.dayNumber,
                total: plan.totalDays,
                defaultValue: "Day {{day}} of {{total}}",
              })}
              {plan.streak > 0 ? (
                <>
                  {" · "}
                  <MaterialIcon>local_fire_department</MaterialIcon>
                  {plan.streak}
                </>
              ) : null}
            </span>
          </span>
        </>
      ) : (
        <span className="sb-profile-plans-foot">
          <span className="sb-profile-plans-name">{props.emptyMessage}</span>
        </span>
      )}
    </Card>
  );
}

/**
 * The Profile screen (issue #1555): who you are, what you're reading, and the
 * way in to your own content and your friends. Opened as a fullscreen pane
 * from the mobile "You" tab and the desktop sidebar avatar.
 *
 * Circles and profile subscriptions appear in the Figma frame but are
 * deliberately not built here — #1552 holds them back until their designs are
 * settled. Friends has no design yet either; its row follows "Your content".
 */
export function ProfilePane(props: ProfileScreenProps) {
  const {
    state,
    onEditProfile,
    onOpenReadingPlans,
    onOpenPlaylistHistory,
    onContinuePlaylist,
  } = props;
  const { login } = state;
  const { t } = useI18n();
  const userId = login.userId.value;
  const profile = login.profile.value;
  const displayName = getSelfDisplayName(state, t);
  const description = profile?.description ?? null;
  const handleSignIn = async () => {
    try {
      const user = await login.login();

      if (user && state.isProfileOpen.peek()) {
        state.restoreProfileReturnTarget();
      }
    } catch (error) {
      console.error("Sign-in failed:", error);
    }
  };
  if (!userId) {
    return (
      <div className="sb-profile-screen">
        <div className="sb-profile-content">
          <div className="sb-profile-identity">
            <span className="sb-profile-avatar" aria-hidden="true">
              <MaterialIcon>account_circle</MaterialIcon>
            </span>
            <p className="sb-profile-signin-hint">
              {t("profile-signed-out-message", {
                defaultValue:
                  "Sign in to keep your highlights, notes and plans on every device.",
              })}
            </p>
            <Button
              variant="primary"
              size="lg"
              shape="pill"
              className="sb-profile-signin"
              onClick={() => void handleSignIn()}
            >
              {t("log-in", { defaultValue: "Log in" })}
            </Button>
          </div>

          <ProfileRow
            icon="edit"
            title={t("your-content", { defaultValue: "Your content" })}
            subtitle={t("your-content-subtitle-signed-out", {
              defaultValue:
                "Highlights, notes and bookmarks saved on this device",
            })}
            onClick={props.onOpenYourContent}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="sb-profile-screen">
      <div className="sb-profile-content">
        <div className="sb-profile-identity">
          {/*
           * Editing is a pencil in the corner of the card rather than a
           * labelled button, so the card stays about the person.
           */}
          <div className="sb-profile-card-actions">
            <IconButton
              className="sb-profile-card-edit"
              icon="edit"
              label={t("edit-profile", { defaultValue: "Edit profile" })}
              onClick={onEditProfile}
            />
            <ProfileMenu state={state} userId={userId} name={displayName} />
          </div>

          {/* Changing the picture is part of editing, on the edit screen. */}
          <ProfileAvatar
            pictureUrl={state.login.profile.value?.pictureUrl ?? null}
            name={displayName}
            userId={userId}
          />

          {/* The name is the second way in to the edit screen. */}
          <button
            type="button"
            className="sb-profile-name-button"
            onClick={onEditProfile}
          >
            <span className="sb-profile-name">{displayName}</span>
          </button>

          {description ? (
            <ExpandableText
              className="sb-profile-description"
              readMoreLabel={t("read-more", { defaultValue: "Read more" })}
              readLessLabel={t("read-less", { defaultValue: "Read less" })}
            >
              {description}
            </ExpandableText>
          ) : null}

          <ProfileContactLine state={state} />
        </div>

        <ReadingPlansCard
          plan={findActivePlan(state)}
          title={t("my-reading-plans", { defaultValue: "My reading plans" })}
          linkLabel={t("all-plans", { defaultValue: "All plans" })}
          emptyMessage={t("no-active-reading-plan", {
            defaultValue: "You haven't started a plan yet.",
          })}
          onOpen={onOpenReadingPlans}
        />

        {state.playlists.userPlaylistHistory.value.length > 0 ? (
          <PlaylistHistoryCard
            state={state}
            onViewAll={onOpenPlaylistHistory}
            onContinue={onContinuePlaylist}
          />
        ) : null}

        <ProfileRow
          icon="edit"
          title={t("your-content", { defaultValue: "Your content" })}
          subtitle={t("your-content-subtitle", {
            defaultValue: "Create and manage your content",
          })}
          onClick={props.onOpenYourContent}
        />

        <ProfileRow
          icon="group"
          title={t("friends", { defaultValue: "Friends" })}
          subtitle={friendsRowSubtitle(state.friends, t)}
          onClick={props.onOpenFriends}
        />

        {state.admin.hasAccess.value ? (
          <ProfileRow
            icon="admin_panel_settings"
            title={t("admin-title", { defaultValue: "Admin" })}
            subtitle={t("admin-profile-subtitle", {
              defaultValue: "Manage Seed Bible and its team",
            })}
            onClick={props.onOpenAdmin}
          />
        ) : null}

        <Button
          tone="danger"
          size="lg"
          icon="logout"
          className="sb-profile-logout"
          onClick={() => void login.logout()}
        >
          {t("sign-out", { defaultValue: "Sign out" })}
        </Button>
      </div>
    </div>
  );
}
