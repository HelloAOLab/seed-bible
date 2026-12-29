import "./NotificationsFeed.css";
import "../visuallyHidden.inline.css";
import { useSignal } from "@preact/signals";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import {
  describeNotification,
  type AppNotification,
  type AppUpdateNotification,
  type FriendRequestNotification,
  type NotificationItem,
  type SessionInviteNotification,
} from "../../managers/NotificationsManager";
import { useI18n } from "../../i18n/I18nManager";
import { MaterialIcon } from "../icons";
import { Button } from "../Button/Button";
import { EmptyState } from "../EmptyState/EmptyState";
import { IconButton } from "../IconButton/IconButton";
import { FriendRequestActions } from "../FriendsPane/FriendsPane";
import { PersonButton, personIdentityName } from "../FriendsPane/PersonCard";
import { formatFeedTime } from "../TodayPane/SocialSection";
import { PushNotificationsCard } from "./PushNotificationsCard";

export const NOTIFICATIONS_MODAL_ID = "notifications";

/**
 * The notifications list, opened from the bell on Today and shown in a modal
 * (see docs/notifications.md). Newest first; what was unread when it opened
 * stays marked as new until it's closed.
 */
export function NotificationsFeed(props: { state: SeedBibleState }) {
  const { state } = props;
  const { notifications, login } = state;
  const { t } = useI18n();

  const items = notifications.items.value;

  return (
    <div className="sb-notifications-feed">
      <PushNotificationsCard push={state.pushNotifications} />
      {items.length > 1 ? (
        <div className="sb-notifications-feed-actions">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => notifications.dismissAll()}
          >
            {t("notifications-dismiss-all", { defaultValue: "Dismiss all" })}
          </Button>
        </div>
      ) : null}
      {items.length > 0 ? (
        <ul className="sb-notifications-list">
          {items.map((item) => (
            <NotificationRow
              key={item.notification.id}
              item={item}
              state={state}
            />
          ))}
        </ul>
      ) : (
        <EmptyState
          size="panel"
          icon="notifications"
          className="sb-notifications-empty"
        >
          {t("notifications-empty", { defaultValue: "You're all caught up." })}
        </EmptyState>
      )}
      {login.userId.value ? null : (
        <div className="sb-notifications-sign-in">
          <p>
            {t("notifications-signed-out", {
              defaultValue: "Sign in to see your notifications here.",
            })}
          </p>
          <Button
            variant="primary"
            size="sm"
            onClick={() => void login.login()}
          >
            {t("log-in", { defaultValue: "Log in" })}
          </Button>
        </div>
      )}
    </div>
  );
}

function NotificationRow(props: {
  item: NotificationItem;
  state: SeedBibleState;
}) {
  const { item, state } = props;
  const { notification, isUnread } = item;
  const { t } = useI18n();

  return (
    <li
      className={
        isUnread
          ? "sb-notifications-row sb-notifications-row--unread"
          : "sb-notifications-row"
      }
    >
      {/* The dot that marks it is decoration; this says it out loud. */}
      {isUnread ? (
        <span className="sb-visually-hidden">
          {t("notification-new", { defaultValue: "New" })}
        </span>
      ) : null}
      <div className="sb-notifications-row-body">
        <NotificationBody notification={notification} state={state} />
      </div>
      <IconButton
        icon="close"
        className="sb-notifications-dismiss"
        label={t("dismiss-notification", {
          notification: describeNotification(notification, t),
          defaultValue: "Dismiss notification: {{notification}}",
        })}
        onClick={() => state.notifications.dismiss(notification.id)}
      />
    </li>
  );
}

function NotificationBody(props: {
  notification: AppNotification;
  state: SeedBibleState;
}) {
  const { notification, state } = props;
  switch (notification.kind) {
    case "friendRequest":
      return <FriendRequestBody notification={notification} state={state} />;
    case "sessionInvite":
      return <SessionInviteBody notification={notification} state={state} />;
    case "appUpdate":
      return <AppUpdateBody notification={notification} />;
  }
}

/** When it happened, the way the Community feed on Today says it. */
function NotificationTime(props: { timeMs: number; className?: string }) {
  const { t, language } = useI18n();
  return (
    <time
      className={props.className}
      dateTime={new Date(props.timeMs).toISOString()}
    >
      {formatFeedTime(props.timeMs, language, t, Date.now())}
    </time>
  );
}

/** What a person's button in the list needs to open their profile. */
const profileDeps = (state: SeedBibleState) => ({
  ...state,
  // The full profile is a page, which the list would otherwise cover.
  // One step, so Back returns to the list.
  openFriendProfile: (userId: string) =>
    state.navigation.batchWrites(() => {
      state.notifications.closeFeed();
      state.openFriendProfile(userId);
    }),
});

function FriendRequestBody(props: {
  notification: FriendRequestNotification;
  state: SeedBibleState;
}) {
  const { notification, state } = props;
  const { t } = useI18n();
  return (
    <>
      <PersonButton
        deps={profileDeps(state)}
        person={notification.request}
        subtitle={
          <>
            {t("notification-friend-request-subtitle", {
              defaultValue: "Sent you a friend request",
            })}
            {" · "}
            <NotificationTime timeMs={notification.createdAtMs} />
          </>
        }
      />
      <FriendRequestActions
        request={notification.request}
        friends={state.friends}
        toast={state.app.toast}
      />
    </>
  );
}

function SessionInviteBody(props: {
  notification: SessionInviteNotification;
  state: SeedBibleState;
}) {
  const { notification, state } = props;
  const { invite } = notification;
  const { t } = useI18n();
  const joining = useSignal(false);

  const join = async () => {
    joining.value = true;
    try {
      const result = await state.app.joinInvitedSession(invite.sessionId);
      if (result === "host-away") {
        // Kept in the list, since the host may be back.
        state.app.toast(
          t("session-invite-host-away", {
            defaultValue:
              "The host isn't in this session right now. Try again later.",
          })
        );
        return;
      }
      state.notifications.dismiss(notification.id);
      if (result === "ended") {
        state.app.toast(
          t("session-invite-ended", {
            defaultValue: "This session has ended",
          })
        );
      }
    } catch (error) {
      console.error("Failed to join a session from an invite:", error);
      state.app.toast(
        t("session-invite-join-failed", {
          defaultValue: "Couldn't join the session. Try again.",
        })
      );
    } finally {
      joining.value = false;
    }
  };

  return (
    <>
      <PersonButton
        deps={profileDeps(state)}
        person={invite.from}
        subtitle={
          <>
            {t("notification-session-invite-subtitle", {
              defaultValue: "Invited you to a shared session",
            })}
            {" · "}
            <NotificationTime timeMs={notification.createdAtMs} />
          </>
        }
      />
      <span className="sb-friends-row-actions">
        <Button
          variant="primary"
          size="sm"
          loading={joining.value}
          disabled={joining.value}
          aria-label={t("join-session-invite-from", {
            name: personIdentityName(invite.from, t),
            defaultValue: "Join {{name}}'s session",
          })}
          onClick={() => void join()}
        >
          {t("join-session-invite", { defaultValue: "Join" })}
        </Button>
      </span>
    </>
  );
}

function AppUpdateBody(props: { notification: AppUpdateNotification }) {
  const { notification } = props;
  const { t } = useI18n();
  return (
    <>
      <span className="sb-notifications-summary">
        <MaterialIcon className="sb-notifications-icon" aria-hidden="true">
          new_releases
        </MaterialIcon>
        <span className="sb-notifications-text">
          <span className="sb-notifications-title">
            {describeNotification(notification, t)}
          </span>
          <NotificationTime
            className="sb-notifications-time"
            timeMs={notification.createdAtMs}
          />
        </span>
      </span>
      <span className="sb-friends-row-actions">
        <Button
          size="sm"
          href={notification.releaseNotesUrl}
          target="_blank"
          icon="open_in_new"
          iconPosition="end"
        >
          {t("notification-see-whats-new", { defaultValue: "See what's new" })}
        </Button>
      </span>
    </>
  );
}
