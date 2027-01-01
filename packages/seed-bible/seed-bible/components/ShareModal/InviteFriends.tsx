import "./InviteFriends.css";
import { useId } from "preact/hooks";
import { useI18n } from "../../i18n/I18nManager";
import type { Friend } from "../../managers/FriendsManager";
import type { AppState } from "../../managers/SeedBibleStateManager";
import type { BibleReadingSession } from "../../managers/SessionsManager";
import { Button } from "../Button/Button";
import { PersonIdentity, personIdentityName } from "../FriendsPane/PersonCard";

/**
 * The signed-in user's friends, each with a button that invites them to the
 * session. Draws nothing for someone without friends, or signed out.
 */
export function InviteFriends(props: {
  app: Pick<AppState, "sessionInvites" | "toast">;
  session: BibleReadingSession;
}) {
  const { app, session } = props;
  const { t } = useI18n();
  const headingId = useId();
  const friends = app.sessionInvites.inviteableFriends.value;
  if (friends.length === 0) {
    return null;
  }
  const presentUserIds = new Set(
    session.connectedUsers.value.map((user) => user.userId)
  );
  return (
    <section className="sb-invite-friends" aria-labelledby={headingId}>
      <h3 className="sb-invite-friends-heading" id={headingId}>
        {t("invite-friends-to-session", { defaultValue: "Invite friends" })}
      </h3>
      <ul className="sb-invite-friends-list">
        {friends.map((friend) => (
          <InviteFriendRow
            key={friend.userId}
            app={app}
            sessionId={session.id}
            friend={friend}
            isPresent={presentUserIds.has(friend.userId)}
          />
        ))}
      </ul>
    </section>
  );
}

function InviteFriendRow(props: {
  app: Pick<AppState, "sessionInvites" | "toast">;
  sessionId: string;
  friend: Friend;
  isPresent: boolean;
}) {
  const { app, sessionId, friend, isPresent } = props;
  const { t } = useI18n();
  const name = personIdentityName(friend, t);
  const status = app.sessionInvites.sentInviteStatus(sessionId, friend.userId);

  const invite = async () => {
    try {
      await app.sessionInvites.invite(sessionId, friend.userId);
    } catch (error) {
      console.error("Failed to invite a friend to a session:", error);
      app.toast(
        t("session-invite-send-failed", {
          name,
          defaultValue: "Couldn't invite {{name}}. Try again.",
        })
      );
    }
  };

  return (
    <li className="sb-invite-friends-row">
      <PersonIdentity
        person={friend}
        subtitle={
          isPresent
            ? t("friend-in-session", { defaultValue: "In this session" })
            : undefined
        }
      />
      {isPresent ? null : (
        // One button throughout, so pressing it doesn't drop keyboard focus.
        // `aria-disabled` rather than `disabled` for the same reason.
        <Button
          size="sm"
          shape="pill"
          variant={status === "sent" ? "ghost" : "secondary"}
          icon={status === "sent" ? "check" : undefined}
          loading={status === "sending"}
          aria-disabled={status === "sent"}
          aria-label={
            status === "sent"
              ? t("friend-invited-to-session-name", {
                  name,
                  defaultValue: "{{name}} has been invited",
                })
              : t("invite-friend-to-session-name", {
                  name,
                  defaultValue: "Invite {{name}}",
                })
          }
          onClick={() => {
            if (status === "none") void invite();
          }}
        >
          {status === "sent"
            ? t("friend-invited-to-session", { defaultValue: "Invited" })
            : t("invite-friend-to-session", { defaultValue: "Invite" })}
        </Button>
      )}
    </li>
  );
}
