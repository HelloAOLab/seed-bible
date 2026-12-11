import "./SessionGroupBar.css";
import type { BibleReadingSession } from "../../managers/SessionsManager";
import { useI18n } from "../../i18n/I18nManager";
import { Avatar, getUserDisplayName, sortUsersByRole } from "../Avatar/Avatar";
import { MaterialIcon } from "../icons";
import { Button } from "../Button/Button";

/** How many of the people leading the group are shown beside the label. */
const MAX_LEADER_AVATARS = 2;

/** How many listeners' faces the host's audio bar shows before "+N". */
const MAX_LISTENER_AVATARS = 4;

/** Whether {@link SessionGroupBar} has anything to show right now. */
export function isSessionGroupBarShown(session: BibleReadingSession): boolean {
  return (
    session.isAwayFromGroup.value ||
    getFollowedUser(session) !== null ||
    session.audioOffer.value !== null ||
    session.leadsSharedAudio.value ||
    groupAudioListened(session) !== null
  );
}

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

/** The host's audio this reader is listening along to, if any. */
function groupAudioListened(session: BibleReadingSession) {
  if (!session.isListeningAlong.value || session.leadsSharedAudio.value) {
    return null;
  }
  return session.sharedAudio.value;
}

/**
 * Row along the top of the reader toolbar, shown to someone who may not move
 * the group and has broken off from it: says where the group is and takes
 * them back there. It stays until they press rejoin, even if they find their
 * own way back to the group's chapter. When a host has asked them to come
 * back, it grows into that request until they answer it. While they're with
 * the group it instead offers the audio a host is sharing, until they answer
 * that; shows the host who is sharing audio who has joined them; and tells a
 * listener whether they're in step with the host, with a way back if not.
 * Following someone outranks all of those except a question waiting on an
 * answer (a host's come-back request or audio offer): it names who they
 * follow and offers to stop, or after scrolling away, to resume.
 * Renders nothing otherwise.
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
  const rejoinIcon = <MaterialIcon className="rtl-mirror">undo</MaterialIcon>;

  const followed = getFollowedUser(session);
  const awaitsAnswer = session.isAwayFromGroup.value
    ? session.incomingComeBackRequest.value !== null
    : session.audioOffer.value !== null;
  if (followed && !awaitsAnswer) {
    const name = getUserDisplayName(followed.user, t);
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
        <Button
          variant="secondary"
          shape="pill"
          icon={followed.paused ? undefined : "close"}
          className="sb-session-group-bar-stop"
          aria-label={t("stop-following-user", {
            defaultValue: "Stop following {{name}}",
            name,
          })}
          onClick={() => session.stopFollowing()}
        >
          {t("stop", { defaultValue: "Stop" })}
        </Button>
        {followed.paused && (
          <Button
            variant="secondary"
            shape="pill"
            icon={rejoinIcon}
            className="sb-session-group-bar-resume"
            aria-label={t("resume-following-user", {
              defaultValue: "Resume following {{name}}",
              name,
            })}
            onClick={() => session.resumeFollowing()}
          >
            {t("resume", { defaultValue: "Resume" })}
          </Button>
        )}
      </div>
    );
  }

  if (!session.isAwayFromGroup.value) {
    const offer = session.audioOffer.value;
    const shared =
      !offer && session.leadsSharedAudio.value
        ? session.sharedAudio.value
        : null;
    if (shared) {
      const listeners = sortUsersByRole(
        session.audioListeners.value,
        session.options.value
      );
      const shown = listeners.slice(0, MAX_LISTENER_AVATARS);
      const hidden = listeners.length - shown.length;
      return (
        <div
          className={`sb-session-group-bar sb-session-group-bar-${layout} sb-session-group-bar-audio`}
          dir={isRtl ? "rtl" : "ltr"}
          role="status"
        >
          <MaterialIcon className="sb-session-group-bar-audio-icon">
            campaign
          </MaterialIcon>
          <span className="sb-session-group-bar-request-text">
            <span className="sb-session-group-bar-audio-title">
              {t("session-audio-leading-title", {
                defaultValue: "You're playing {{passage}} for everyone",
                passage: `${resolveBookName(shared.bookId)} ${shared.chapterNumber}`,
              })}
            </span>
            <span className="sb-session-group-bar-request-subtitle">
              {listeners.length === 0
                ? t("session-audio-leading-waiting", {
                    defaultValue: "Waiting for people to listen along",
                  })
                : t("session-audio-leading-listening", {
                    defaultValue: "{{count}} listening along",
                    count: listeners.length,
                  })}
            </span>
          </span>
          {shown.length > 0 && (
            <span className="sb-session-group-bar-leaders">
              {shown.map((user) => (
                <span
                  key={user.connectionId}
                  className="sb-session-group-bar-leader"
                >
                  <Avatar
                    imageUrl={user.profile?.pictureUrl ?? null}
                    visual={user.visual}
                    title={getUserDisplayName(user, t)}
                  />
                </span>
              ))}
              {hidden > 0 && (
                <span className="sb-session-group-bar-more" aria-hidden="true">
                  +{hidden}
                </span>
              )}
            </span>
          )}
        </div>
      );
    }
    const listened = offer ? null : groupAudioListened(session);
    if (listened) {
      const leader =
        session.connectedUsers.value.find(
          (user) => user.connectionId === listened.fromConnectionId
        ) ??
        session.connectedUsers.value.find(
          (user) => !user.isSelf && session.isHost(user)
        );
      const leaderName = leader
        ? getUserDisplayName(leader, t)
        : t("host", { defaultValue: "Host" });
      const passage = `${resolveBookName(listened.bookId)} ${listened.chapterNumber}`;

      if (session.isListeningOnOwn.value) {
        return (
          <div
            className={`sb-session-group-bar sb-session-group-bar-${layout} sb-session-group-bar-audio`}
            dir={isRtl ? "rtl" : "ltr"}
            role="status"
          >
            <MaterialIcon className="sb-session-group-bar-audio-icon">
              headphones
            </MaterialIcon>
            <span className="sb-session-group-bar-request-text">
              <span className="sb-session-group-bar-audio-title">
                {t("session-audio-on-own-title", {
                  defaultValue: "You're listening on your own",
                })}
              </span>
              <span className="sb-session-group-bar-request-subtitle">
                {t("session-audio-on-own-subtitle", {
                  defaultValue: "The group is listening to {{passage}}",
                  passage,
                })}
              </span>
            </span>
            <Button
              variant="secondary"
              shape="pill"
              icon={rejoinIcon}
              className="sb-session-group-bar-rejoin"
              aria-label={t("session-audio-rejoin-label", {
                defaultValue: "Rejoin the group's audio",
              })}
              onClick={() => session.rejoinGroupAudio()}
            >
              {t("session-rejoin-group", { defaultValue: "Rejoin" })}
            </Button>
          </div>
        );
      }

      return (
        <div
          className={`sb-session-group-bar sb-session-group-bar-${layout} sb-session-group-bar-audio`}
          dir={isRtl ? "rtl" : "ltr"}
          role="status"
        >
          {leader ? (
            <span className="sb-session-group-bar-leader" aria-hidden="true">
              <Avatar
                imageUrl={leader.profile?.pictureUrl ?? null}
                visual={leader.visual}
                title={leaderName}
              />
            </span>
          ) : (
            <MaterialIcon className="sb-session-group-bar-audio-icon">
              headphones
            </MaterialIcon>
          )}
          <span className="sb-session-group-bar-request-text">
            <span className="sb-session-group-bar-audio-title">
              {t("session-audio-with-group-title", {
                defaultValue: "Listening to {{passage}} with the group",
                passage,
              })}
            </span>
            <span className="sb-session-group-bar-request-subtitle">
              {t("session-audio-with-group-subtitle", {
                defaultValue: "{{name}} controls playback",
                name: leaderName,
              })}
            </span>
          </span>
        </div>
      );
    }
    if (!offer) return null;
    const sender =
      session.connectedUsers.value.find(
        (user) => user.connectionId === offer.fromConnectionId
      ) ??
      session.connectedUsers.value.find(
        (user) => !user.isSelf && session.isHost(user)
      );
    return (
      <div
        className={`sb-session-group-bar sb-session-group-bar-${layout} sb-session-group-bar-request`}
        dir={isRtl ? "rtl" : "ltr"}
        role="status"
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
                title={getUserDisplayName(sender, t)}
              />
            </span>
          )}
          <span className="sb-session-group-bar-request-text">
            <span className="sb-session-group-bar-request-title">
              {t("session-audio-offer-title", {
                defaultValue: "{{name}} would like to play {{passage}}",
                name: sender
                  ? getUserDisplayName(sender, t)
                  : t("host", { defaultValue: "Host" }),
                passage: `${resolveBookName(offer.bookId)} ${offer.chapterNumber}`,
              })}
            </span>
            <span className="sb-session-group-bar-request-subtitle">
              {t("session-audio-offer-subtitle", {
                defaultValue: "Listen along on this device?",
              })}
            </span>
          </span>
        </span>
        <span className="sb-session-group-bar-request-actions">
          <Button
            variant="secondary"
            size="lg"
            shape="pill"
            onClick={() => session.dismissAudioOffer()}
          >
            {t("not-now", { defaultValue: "Not now" })}
          </Button>
          <Button
            variant="primary"
            size="lg"
            shape="pill"
            icon="volume_up"
            onClick={() => session.listenAlong()}
          >
            {t("session-audio-offer-listen", {
              defaultValue: "Listen along",
            })}
          </Button>
        </span>
      </div>
    );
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

  const request = session.incomingComeBackRequest.value;
  if (request) {
    const sender = session.connectedUsers.value.find(
      (user) => user.connectionId === request.fromConnectionId
    );
    const senderName = sender
      ? getUserDisplayName(sender, t)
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
          <Button
            variant="secondary"
            size="lg"
            shape="pill"
            className="sb-session-group-bar-not-now"
            onClick={() => session.dismissComeBackRequest()}
          >
            {t("not-now", { defaultValue: "Not now" })}
          </Button>
          <Button
            variant="primary"
            size="lg"
            shape="pill"
            icon={rejoinIcon}
            className="sb-session-group-bar-rejoin"
            aria-label={t("session-rejoin-group-label", {
              defaultValue: "Rejoin the group at {{passage}}",
              passage,
            })}
            onClick={() => {
              void session.rejoinGroup();
            }}
          >
            {t("session-rejoin-the-group", { defaultValue: "Rejoin group" })}
          </Button>
        </span>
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
                title={getUserDisplayName(user, t)}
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
      <Button
        variant="secondary"
        shape="pill"
        icon={rejoinIcon}
        className="sb-session-group-bar-rejoin"
        aria-label={t("session-rejoin-group-label", {
          defaultValue: "Rejoin the group at {{passage}}",
          passage,
        })}
        onClick={() => {
          void session.rejoinGroup();
        }}
      >
        {t("session-rejoin-group", { defaultValue: "Rejoin" })}
      </Button>
    </div>
  );
}
