import "./SessionGroupBar.css";
import type { BibleReadingSession } from "../../managers/SessionsManager";
import { useI18n } from "../../i18n/I18nManager";
import { Avatar, getUserDisplayName, sortUsersByRole } from "../Avatar/Avatar";
import { MaterialIcon } from "../icons";

/** How many of the people leading the group are shown beside the label. */
const MAX_LEADER_AVATARS = 2;

/**
 * Whom this reader is following, while that person is still in the session.
 */
function getFollowedUser(session: BibleReadingSession) {
  const follow = session.follow.value;
  if (!follow) {
    return null;
  }
  const user = session.connectedUsers.value.find(
    (item) => item.connectionId === follow.connectionId
  );
  return user ? { user, paused: follow.status === "paused" } : null;
}

/** Whether `SessionGroupBar` has anything to show for `session`. */
export function hasSessionGroupBar(session: BibleReadingSession | null) {
  return (
    !!session && (session.isAwayFromGroup.value || !!getFollowedUser(session))
  );
}

/**
 * Row along the top of the reader toolbar for where this reader stands in the
 * session. Following someone, it names them and offers to stop (or, after
 * scrolling away, to jump back). Otherwise it's shown to someone who may not
 * move the group and has wandered off to another chapter: says where the
 * group is and takes them back there. A host asking them to come back beats
 * both, until they answer it. Renders nothing while they're with the group.
 */
export function SessionGroupBar({
  session,
  resolveBookName,
  layout,
}: {
  session: BibleReadingSession;
  resolveBookName: (bookId: string | null | undefined) => string;
  layout: "mobile" | "desktop";
}) {
  const { t, isRtl } = useI18n();

  const followed = getFollowedUser(session);
  if (!session.isAwayFromGroup.value && !followed) {
    return null;
  }

  const group = session.groupPosition.value;
  const passage = `${resolveBookName(group.bookId)} ${group.chapterNumber}`;
  const leaders = sortUsersByRole(
    session.connectedUsers.value.filter(
      (user) =>
        !user.isSelf &&
        (session.userCanNavigate(user.connectionId) ||
          (user.userId !== null && session.userCanNavigate(user.userId)))
    ),
    session.options.value
  ).slice(0, MAX_LEADER_AVATARS);

  const rejoinIcon = (
    <MaterialIcon
      className="sb-session-group-bar-rejoin-icon rtl-mirror"
      aria-hidden="true"
    >
      undo
    </MaterialIcon>
  );

  const request = session.incomingComeBackRequest.value;
  if (request) {
    const sender = session.connectedUsers.value.find(
      (user) => user.connectionId === request.fromConnectionId
    );
    const senderName = sender
      ? getUserDisplayName(sender)
      : t("host", { defaultValue: "Host" });
    return (
      <div
        className={`sb-session-group-bar sb-session-group-bar-${layout} sb-session-group-bar-request`}
        dir={isRtl ? "rtl" : "ltr"}
        role="alert"
      >
        <span className="sb-session-group-bar-request-info">
          {sender && (
            <span
              className="sb-session-group-bar-leader sb-session-group-bar-sender"
              aria-hidden="true"
            >
              <Avatar
                imageUrl={sender.profile?.pictureUrl ?? null}
                visual={sender.visual}
                title={senderName}
              />
            </span>
          )}
          <span className="sb-session-group-bar-request-text">
            <span className="sb-session-group-bar-request-title">
              {t("session-asked-you-to-come-back", {
                defaultValue: "{{name}} asked you to come back",
                name: senderName,
              })}
            </span>
            <span className="sb-session-group-bar-request-subtitle">
              {t("session-group-is-reading", {
                defaultValue: "The group is reading {{passage}}",
                passage,
              })}
            </span>
          </span>
        </span>
        <span className="sb-session-group-bar-request-actions">
          <button
            type="button"
            className="sb-session-group-bar-not-now"
            onClick={() => session.dismissComeBackRequest()}
          >
            {t("not-now", { defaultValue: "Not now" })}
          </button>
          <button
            type="button"
            className="sb-session-group-bar-rejoin sb-session-group-bar-rejoin-primary"
            aria-label={t("session-rejoin-group-label", {
              defaultValue: "Rejoin the group at {{passage}}",
              passage,
            })}
            onClick={() => {
              void session.rejoinGroup();
            }}
          >
            {rejoinIcon}
            {t("session-rejoin-the-group", { defaultValue: "Rejoin group" })}
          </button>
        </span>
      </div>
    );
  }

  if (followed) {
    const name = getUserDisplayName(followed.user);
    return (
      <div
        className={`sb-session-group-bar sb-session-group-bar-${layout} sb-session-group-bar-follow`}
        dir={isRtl ? "rtl" : "ltr"}
      >
        <span
          className="sb-session-group-bar-leader sb-session-group-bar-followed"
          style={{ "--sb-followed-color": followed.user.visual.color }}
          aria-hidden="true"
        >
          <Avatar
            imageUrl={followed.user.profile?.pictureUrl ?? null}
            visual={followed.user.visual}
            title={name}
          />
        </span>
        {followed.paused ? (
          // Two buttons leave little room, so the name gets a line of its own.
          <span className="sb-session-group-bar-label sb-session-group-bar-follow-paused">
            <span className="sb-session-group-bar-follow-name">{name}</span>
            <span className="sb-session-group-bar-request-subtitle">
              {t("follow-paused", { defaultValue: "Paused following" })}
            </span>
          </span>
        ) : (
          <span className="sb-session-group-bar-label">
            {t("following-user", {
              defaultValue: "Following {{name}}",
              name,
            })}
          </span>
        )}
        <button
          type="button"
          className={
            followed.paused
              ? "sb-session-group-bar-not-now sb-session-group-bar-stop"
              : "sb-session-group-bar-rejoin"
          }
          aria-label={t("stop-following-user", {
            defaultValue: "Stop following {{name}}",
            name,
          })}
          onClick={() => session.stopFollowing()}
        >
          {!followed.paused && (
            <MaterialIcon
              className="sb-session-group-bar-rejoin-icon"
              aria-hidden="true"
            >
              close
            </MaterialIcon>
          )}
          {t("stop", { defaultValue: "Stop" })}
        </button>
        {followed.paused && (
          <button
            type="button"
            className="sb-session-group-bar-rejoin"
            aria-label={t("resume-following-user", {
              defaultValue: "Resume following {{name}}",
              name,
            })}
            onClick={() => session.resumeFollowing()}
          >
            {rejoinIcon}
            {t("resume", { defaultValue: "Resume" })}
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      className={`sb-session-group-bar sb-session-group-bar-${layout}`}
      dir={isRtl ? "rtl" : "ltr"}
    >
      {leaders.length > 0 && (
        <span className="sb-session-group-bar-leaders" aria-hidden="true">
          {leaders.map((user) => (
            <span
              key={user.connectionId}
              className="sb-session-group-bar-leader"
            >
              <Avatar
                imageUrl={user.profile?.pictureUrl ?? null}
                visual={user.visual}
                title={getUserDisplayName(user)}
              />
            </span>
          ))}
        </span>
      )}
      <span className="sb-session-group-bar-label">
        {t("session-group-is-on", {
          defaultValue: "Group is on {{passage}}",
          passage,
        })}
      </span>
      <button
        type="button"
        className="sb-session-group-bar-rejoin"
        aria-label={t("session-rejoin-group-label", {
          defaultValue: "Rejoin the group at {{passage}}",
          passage,
        })}
        onClick={() => {
          void session.rejoinGroup();
        }}
      >
        {rejoinIcon}
        {t("session-rejoin-group", { defaultValue: "Rejoin" })}
      </button>
    </div>
  );
}
