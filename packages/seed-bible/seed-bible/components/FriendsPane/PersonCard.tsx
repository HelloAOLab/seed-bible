import "./FriendsPane.css";
import type { ComponentChildren } from "preact";
import { useEffect, useId } from "preact/hooks";
import { useSignal } from "@preact/signals";
import {
  toFriendProfile,
  type Friend,
  type FriendsManager,
} from "../../managers/FriendsManager";
import type { LoginManager } from "../../managers/LoginManager";
import type { ModalManager } from "../../managers/ModalManager";
import type { NavigationManager } from "../../managers/NavigationManager";
import { getUserAnimalVisual } from "../../managers/SessionsManager";
import { trimmedOrNull, visualAnonymousLabel } from "../../managers/Utils";
import { useI18n } from "../../i18n/I18nManager";
import { Avatar } from "../Avatar/Avatar";
import { ExpandableText } from "../ExpandableText/ExpandableText";
import { MaterialIcon } from "../icons";
import {
  answerFriendRequest,
  cancelFriendRequest,
  CopyButton,
  openRemoveFriendConfirm,
  sendFriendRequestTo,
} from "./friendActions";
import { getFriendRequestUrl } from "./friendLinks";
import { Button } from "../Button/Button";

type T = ReturnType<typeof useI18n>["t"];

/**
 * Name shown beside a person's avatar: their profile name, or the Color + Icon
 * of that same avatar when they never set one. Matches the picture so a blank
 * `name: ""` (brand-new accounts) doesn't leave an empty label.
 */
export function personIdentityName(
  person: Pick<Friend, "userId" | "name">,
  t: T
): string {
  return (
    trimmedOrNull(person.name) ??
    visualAnonymousLabel(getUserAnimalVisual(person.userId), t)
  );
}

export function PersonIdentity(props: {
  person: Pick<Friend, "userId" | "name" | "pictureUrl">;
  subtitle?: ComponentChildren;
  /** Put on the subtitle, for a control that wants it as its description. */
  subtitleId?: string;
}) {
  const { t } = useI18n();
  const visual = getUserAnimalVisual(props.person.userId);
  const name = personIdentityName(props.person, t);
  return (
    <>
      <Avatar imageUrl={props.person.pictureUrl} visual={visual} title={name} />
      <span className="sb-friends-person-text">
        <span className="sb-friends-person-name">{name}</span>
        {props.subtitle ? (
          <span className="sb-friends-person-subtitle" id={props.subtitleId}>
            {props.subtitle}
          </span>
        ) : null}
      </span>
    </>
  );
}

/** True when the person never filled in any part of their profile. */
export function hasEmptyProfile(person: Friend): boolean {
  return (
    !person.name &&
    !person.pictureUrl &&
    !person.location &&
    !person.description
  );
}

/**
 * Someone's picture and name, plus the location and description from their
 * profile when they've set them, so whoever is looking has more to go on than
 * a name. `note` adds a line inside the card, for when there's something to
 * say about the profile itself.
 */
export function PersonCard(props: {
  person: Friend;
  note?: string;
  /** Opens their full profile page. Left out, the card offers no way there. */
  onViewFullProfile?: () => void;
}) {
  const { t } = useI18n();
  const { location, description } = props.person;
  return (
    <div className="sb-friend-link-about">
      <div className="sb-friend-link-person">
        <PersonIdentity
          person={props.person}
          subtitle={
            location ? (
              <span className="sb-friend-link-location">
                <MaterialIcon aria-hidden="true">location_on</MaterialIcon>
                {location}
              </span>
            ) : undefined
          }
        />
      </div>
      {description ? (
        <ExpandableText
          className="sb-friend-link-description"
          readMoreLabel={t("read-more", { defaultValue: "Read more" })}
          readLessLabel={t("read-less", { defaultValue: "Read less" })}
        >
          {description}
        </ExpandableText>
      ) : null}
      {props.note ? <p className="sb-friend-link-note">{props.note}</p> : null}
      {props.onViewFullProfile ? (
        <Button
          variant="ghost"
          size="sm"
          icon="arrow_forward"
          iconPosition="end"
          className="sb-friend-link-full-profile"
          aria-label={t("view-full-profile-of", {
            name: personIdentityName(props.person, t),
            defaultValue: "View {{name}}'s full profile",
          })}
          onClick={props.onViewFullProfile}
        >
          {t("view-full-profile", { defaultValue: "View full profile" })}
        </Button>
      ) : null}
    </div>
  );
}

/**
 * Whether a card about `userId` should offer their full profile page: there
 * is a way there, they aren't the viewer, and the account isn't known to be
 * missing. Offered whether or not they're a friend, so the page is in place
 * for anything they make public.
 */
export function offersFullProfile(
  openFriendProfile: ((userId: string) => void) | undefined,
  userId: string,
  viewerId: string | null,
  lookup: ProfileLookup
): openFriendProfile is (userId: string) => void {
  return (
    !!openFriendProfile &&
    userId !== viewerId &&
    (lookup === "found" || lookup === "failed")
  );
}

export function emptyProfileNote(t: T): string {
  return t("person-profile-empty", {
    defaultValue: "This person hasn't set up their profile yet.",
  });
}

const PERSON_PROFILE_MODAL_ID = "person-profile";

export interface PersonProfileDeps {
  login: Pick<LoginManager, "userId" | "getPublicProfile">;
  friends: FriendsManager;
  modals: Pick<ModalManager, "openModal" | "closeModal">;
  navigation: Pick<NavigationManager, "linkToBareRoot">;
  app: { toast: (message: string) => void };
  /**
   * Opens someone's full profile page, friend or not. Without it, the card
   * has no way there and offers none.
   */
  openFriendProfile?: (userId: string) => void;
}

export type ProfileLookup = "loading" | "found" | "no_account" | "failed";
type FriendAction = "send" | "accept" | "decline" | "cancel" | "remove";

/**
 * What the signed-in user can do about their connection with `person`. Read
 * live from the friends lists, so it follows along as a request is answered,
 * whether from here or anywhere else.
 */
export function FriendshipActions(props: {
  person: Friend;
  lookup: ProfileLookup;
  deps: PersonProfileDeps;
  /**
   * Says nothing while they're friends, for a page that offers Remove friend
   * in its own menu.
   */
  quietWhenFriends?: boolean;
  /**
   * A removal started from that menu is still running. Nothing here can be
   * pressed until it ends, for the same reason as a removal started here.
   */
  removing?: boolean;
}) {
  const { person, lookup, deps } = props;
  const { friends, login, modals, navigation } = deps;
  const toast = deps.app.toast;
  const { t } = useI18n();
  // Which action is in flight, so only that button spins while the rest wait.
  const busy = useSignal<FriendAction | null>(null);
  const waiting = busy.value !== null || !!props.removing;

  const me = login.userId.value;
  const { userId } = person;
  if (!me) {
    return null;
  }
  if (userId === me) {
    return (
      <p className="sb-confirm-delete-message">
        {t("person-profile-you", { defaultValue: "This is you." })}
      </p>
    );
  }

  const name = personIdentityName(person, t);
  const run = async (action: FriendAction, work: () => Promise<unknown>) => {
    busy.value = action;
    try {
      await work();
    } finally {
      busy.value = null;
    }
  };
  const incoming = friends.incomingRequests.value.find(
    (r) => r.userId === userId
  );
  const outgoing = friends.outgoingRequests.value.find(
    (r) => r.userId === userId
  );

  let message: string | null = null;
  let actions: ComponentChildren = null;
  if (friends.friendIds.value.includes(userId)) {
    if (props.quietWhenFriends) {
      return null;
    }
    message = t("person-profile-friends", {
      name,
      defaultValue: "You're friends with {{name}}.",
    });
    // The friendship drops out of the lists as soon as removal starts, so the
    // card has already moved on by the time it would spin. Tracking it keeps
    // Add friend disabled until it's done: a request sent meanwhile would be
    // ended along with the friendship.
    actions = (
      <Button
        aria-label={t("remove-friend-user", {
          name,
          defaultValue: "Remove {{name}} as a friend",
        })}
        onClick={() =>
          openRemoveFriendConfirm(
            { friends, modals, toast },
            person,
            (remove) => run("remove", remove)
          )
        }
      >
        {t("remove", { defaultValue: "Remove" })}
      </Button>
    );
  } else if (incoming) {
    message = t("friend-request-link-confirm", {
      name,
      defaultValue: "{{name}} wants to be friends.",
    });
    actions = (
      <>
        <Button
          loading={busy.value === "decline"}
          disabled={waiting}
          aria-label={t("decline-friend-user", {
            name,
            defaultValue: "Decline {{name}}'s friend request",
          })}
          onClick={() =>
            void run("decline", () =>
              answerFriendRequest(friends, toast, t, incoming, name, false)
            )
          }
        >
          {t("decline", { defaultValue: "Decline" })}
        </Button>
        <Button
          variant="primary"
          loading={busy.value === "accept"}
          disabled={waiting}
          aria-label={t("accept-friend-user", {
            name,
            defaultValue: "Accept {{name}}'s friend request",
          })}
          onClick={() =>
            void run("accept", () =>
              answerFriendRequest(friends, toast, t, incoming, name, true)
            )
          }
        >
          {t("accept", { defaultValue: "Accept" })}
        </Button>
      </>
    );
  } else if (outgoing) {
    // Offered even when no account has their ID: the request is still there
    // to take back.
    message = t("friend-request-waiting", {
      defaultValue: "Waiting for them to accept",
    });
    actions = (
      <>
        <CopyButton
          size="md"
          toast={toast}
          text={getFriendRequestUrl(navigation, outgoing.id)}
          label={t("copy-friend-request-link", { defaultValue: "Copy link" })}
          ariaLabel={t("copy-friend-request-link-user", {
            name,
            defaultValue: "Copy the link to your friend request to {{name}}",
          })}
        />
        <Button
          loading={busy.value === "cancel"}
          disabled={waiting}
          aria-label={t("cancel-friend-request-user", {
            name,
            defaultValue: "Cancel your friend request to {{name}}",
          })}
          onClick={() =>
            void run("cancel", () =>
              cancelFriendRequest(friends, toast, t, outgoing, name)
            )
          }
        >
          {t("cancel", { defaultValue: "Cancel" })}
        </Button>
      </>
    );
  } else if (
    (lookup === "found" || lookup === "failed") &&
    friends.hasLoaded.value
  ) {
    // Not offered while the lookup runs, nor once it finds no account: there
    // may be no one to ask. A failed lookup can't tell, so it lets them try.
    // Nor before the lists have been read, when a friend or someone who
    // already asked would look like a stranger.
    message = t("person-profile-not-friends", {
      defaultValue: "You're not friends yet.",
    });
    actions = (
      <Button
        variant="primary"
        loading={busy.value === "send"}
        disabled={waiting}
        aria-label={t("add-friend-user", {
          name,
          defaultValue: "Add {{name}} as a friend",
        })}
        onClick={() =>
          void run("send", () =>
            sendFriendRequestTo(friends, toast, t, userId, name)
          )
        }
      >
        {t("add-friend-button", { defaultValue: "Add friend" })}
      </Button>
    );
  }

  if (!actions) {
    return null;
  }
  return (
    <>
      {message ? <p className="sb-confirm-delete-message">{message}</p> : null}
      <div className="sb-confirm-delete-actions">{actions}</div>
    </>
  );
}

/** Whatever the friends lists know about `userId`'s profile right now. */
/**
 * `userId`'s profile as the friends lists have it: a friend, or someone with
 * a request either way, once their profile has been read. Undefined for
 * anyone else, and until then: the lists hold an empty stand-in meanwhile.
 */
export function findKnownPerson(
  friends: Pick<
    FriendsManager,
    "friends" | "incomingRequests" | "outgoingRequests" | "hasProfile"
  >,
  userId: string
): Friend | undefined {
  if (!friends.hasProfile(userId)) {
    return undefined;
  }
  return [
    ...friends.friends.value,
    ...friends.incomingRequests.value,
    ...friends.outgoingRequests.value,
  ].find((person) => person.userId === userId);
}

function knownProfile(friends: FriendsManager, userId: string): Friend {
  const known = findKnownPerson(friends, userId);
  return {
    userId,
    name: known?.name ?? null,
    pictureUrl: known?.pictureUrl ?? null,
    location: known?.location ?? null,
    description: known?.description ?? null,
  };
}

/**
 * The profile popup. It reads the profile afresh: the friends lists' copy may
 * be old, and only a fresh read can tell an account with no profile from no
 * account at all. Until that read lands, or if it fails, it shows what the
 * lists know, following them as they load.
 */
function PersonProfile(props: { userId: string; deps: PersonProfileDeps }) {
  const { userId, deps } = props;
  const { login } = deps;
  const { t } = useI18n();
  const fetched = useSignal<Friend | null>(null);
  const lookup = useSignal<ProfileLookup>("loading");
  const shown = fetched.value ?? knownProfile(deps.friends, userId);
  const openFullProfile = deps.openFriendProfile;

  useEffect(() => {
    let cancelled = false;
    login.getPublicProfile(userId).then(
      (profile) => {
        if (cancelled) {
          return;
        }
        if (profile) {
          fetched.value = { userId, ...toFriendProfile(profile) };
          lookup.value = "found";
        } else {
          lookup.value = "no_account";
        }
      },
      (error) => {
        console.warn(`Could not load the profile for ${userId}:`, error);
        if (!cancelled) {
          lookup.value = "failed";
        }
      }
    );
    return () => {
      cancelled = true;
    };
  }, [userId]);

  let note: string | undefined;
  if (lookup.value === "no_account") {
    note = t("person-profile-no-account", {
      defaultValue:
        "We couldn't find anyone with this user ID. It may have been copied incorrectly.",
    });
  } else if (lookup.value === "found" && hasEmptyProfile(shown)) {
    note = emptyProfileNote(t);
  }

  return (
    <div className="sb-confirm-delete" aria-busy={lookup.value === "loading"}>
      <PersonCard
        person={shown}
        note={note}
        onViewFullProfile={
          offersFullProfile(
            openFullProfile,
            userId,
            login.userId.value,
            lookup.value
          )
            ? () => {
                deps.modals.closeModal(PERSON_PROFILE_MODAL_ID);
                openFullProfile(userId);
              }
            : undefined
        }
      />
      <FriendshipActions person={shown} lookup={lookup.value} deps={deps} />
    </div>
  );
}

/**
 * Opens someone's profile, with whatever the signed-in user can do about
 * their friendship. Their name and picture come from their own profile, never
 * the caller, so a name someone gave themselves in a session can't stand in.
 */
export function openPersonProfile(
  deps: PersonProfileDeps,
  userId: string,
  options?: {
    /** Runs when the user closes the profile, to go back where they were. */
    onDismiss?: () => void;
  }
): void {
  deps.modals.openModal({
    id: PERSON_PROFILE_MODAL_ID,
    title: { key: "profile", defaultValue: "Profile" },
    content: () => <PersonProfile key={userId} userId={userId} deps={deps} />,
    onDismiss: options?.onDismiss,
  });
}

/**
 * A person's picture and name as a button that opens their profile, for the
 * rows of the Friends screen.
 */
export function PersonButton(props: {
  deps: PersonProfileDeps;
  person: Friend;
  subtitle?: ComponentChildren;
}) {
  const { t } = useI18n();
  const subtitleId = useId();
  const name = personIdentityName(props.person, t);
  return (
    <button
      type="button"
      className="sb-friends-person-button"
      aria-label={t("view-profile-of", {
        name,
        defaultValue: "View {{name}}'s profile",
      })}
      // The label replaces what the button shows, so the subtitle ("Waiting
      // for them to accept") is read as its description instead.
      aria-describedby={props.subtitle ? subtitleId : undefined}
      onClick={() => openPersonProfile(props.deps, props.person.userId)}
    >
      <PersonIdentity
        person={props.person}
        subtitle={props.subtitle}
        subtitleId={subtitleId}
      />
    </button>
  );
}
