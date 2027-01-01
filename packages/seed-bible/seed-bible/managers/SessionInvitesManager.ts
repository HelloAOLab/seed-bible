import {
  computed,
  effect,
  signal,
  untracked,
  type ReadonlySignal,
} from "@preact/signals";
import type { SharedMarkerPermission } from "@casual-simulation/aux-common";
import type { Friend, FriendsManager } from "./FriendsManager";
import type { LoginManager } from "./LoginManager";
import type { CasualOSManager } from "./OsManager";

/** What a session invite's marker starts with; the session id follows. */
const SESSION_INVITE_MARKER_PREFIX = "session-invite:";

/** How long an invite can be joined from: 3 hours, a long group study. */
export const SESSION_INVITE_LIFETIME_MS = 3 * 60 * 60 * 1000;

/** How often a page on screen looks for new invites. */
export const SESSION_INVITE_CHECK_INTERVAL_MS = 60 * 1000;

/**
 * How far back a check for new invites looks. Twice as long as an invite
 * lasts, because the server's clock dates them and this device's may be off.
 */
const CHECK_WINDOW_MS = 2 * SESSION_INVITE_LIFETIME_MS;

/** The longest delay `setTimeout` takes; a longer one runs straight away. */
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

/**
 * What an invite to a session asks for. An invite is a shared permission
 * request sent to one friend, because the server shows a request to nobody
 * but the two people it's between. The marker only carries the session id: no
 * data uses it, and an invite is never accepted, so nothing is ever granted.
 */
export const sessionInvitePermission = (
  sessionId: string
): SharedMarkerPermission => ({
  marker: `${SESSION_INVITE_MARKER_PREFIX}${sessionId}`,
  resourceKind: "data",
  action: "read",
  options: {},
  expireTimeMs: null,
});

/** The session a request invites to, or null when it isn't an invite. */
export function sessionIdOfInvite(
  permissions: readonly SharedMarkerPermission[]
): string | null {
  const marker = permissions.length === 1 ? permissions[0]!.marker : null;
  return marker?.startsWith(SESSION_INVITE_MARKER_PREFIX)
    ? marker.slice(SESSION_INVITE_MARKER_PREFIX.length) || null
    : null;
}

/** A friend asking the signed-in user to join a session. */
export interface SessionInvite {
  /** The shared permission request's id. */
  id: string;
  /**
   * Every invite waiting for this session, this one included. They're
   * answered together: only the newest is listed, so answering just that one
   * would bring up the next friend's.
   */
  allIds: string[];
  sessionId: string;
  /** The friend who sent it. */
  from: Friend;
  createdAtMs: number;
}

/** What came of joining a session from an invite. */
export type JoinInvitedSessionResult = "joined" | "ended" | "host-away";

/** Where inviting one friend to one session stands. */
export type SentInviteStatus = "none" | "sending" | "sent";

export interface SessionInvitesManager {
  /**
   * Invites that can still be joined, newest first and one per session.
   * Leaves out sessions already open in a tab.
   */
  invites: ReadonlySignal<SessionInvite[]>;
  /**
   * The ids of waiting invites to sessions open in a tab. Being in the session
   * answers them, however it was joined, so they shouldn't come back once its
   * tab closes.
   */
  answeredInviteIds: ReadonlySignal<string[]>;

  /** Who the signed-in user can invite: their friends. */
  inviteableFriends: ReadonlySignal<Friend[]>;
  /**
   * Whether the signed-in user has invited this friend to this session. Read
   * inside a render or `computed` to follow it.
   */
  sentInviteStatus: (sessionId: string, userId: string) => SentInviteStatus;
  /**
   * Invites a friend to a session. Does nothing when an invite is already
   * waiting for them or on its way. Throws when it couldn't be sent.
   */
  invite: (sessionId: string, userId: string) => Promise<void>;
  /**
   * Takes back every invite the signed-in user sent to a session that has
   * ended. One that can't be taken back runs out by itself.
   */
  withdrawInvites: (sessionId: string) => Promise<void>;

  /**
   * Starts looking for new invites every
   * {@link SESSION_INVITE_CHECK_INTERVAL_MS} while the page is on screen. An
   * invite is only good while the session runs, so it can't wait for the app
   * to be left and come back to, as a friend request does.
   */
  startChecking: () => void;
  dispose: () => void;
}

/** An invite sent from this window, which no listing may have shown yet. */
interface SentInvite {
  /** Null while it's being sent. */
  id: string | null;
  senderId: string;
  sessionId: string;
  targetUserId: string;
  expiresAtMs: number;
}

export function createSessionInvitesManager(options: {
  os: Pick<
    CasualOSManager,
    "requestSharedPermission" | "revokeSharedPermission"
  >;
  login: Pick<LoginManager, "userId">;
  friends: FriendsManager;
  /** The sessions open in this window's tabs. */
  openSessionIds: ReadonlySignal<ReadonlySet<string>>;
}): SessionInvitesManager {
  const { os, login, friends, openSessionIds } = options;

  /** Moves on when an invite expires, which nothing else would announce. */
  const clockMs = signal(Date.now());

  const waiting = computed(() => {
    const friendsById = new Map(
      friends.friends.value.map((friend) => [friend.userId, friend])
    );
    return friends.otherRequests.value.flatMap((request) => {
      const sessionId = sessionIdOfInvite(request.permissions);
      const from = friendsById.get(request.requestingUserId);
      // Anyone can send anyone a request, so a stranger's invite is ignored.
      if (!sessionId || !from) {
        return [];
      }
      return [
        {
          id: request.id,
          sessionId,
          from,
          createdAtMs: request.createdAtMs,
          expiresAtMs:
            request.expireTimeMs ??
            request.createdAtMs + SESSION_INVITE_LIFETIME_MS,
        },
      ];
    });
  });

  const invites = computed<SessionInvite[]>(() => {
    const nowMs = Math.max(clockMs.value, Date.now());
    const bySession = new Map<string, SessionInvite>();
    for (const invite of waiting.value
      .filter((i) => i.expiresAtMs > nowMs)
      .sort((a, b) => b.createdAtMs - a.createdAtMs)) {
      const { id, sessionId, from, createdAtMs } = invite;
      if (openSessionIds.value.has(sessionId)) {
        continue;
      }
      const newest = bySession.get(sessionId);
      if (newest) {
        newest.allIds.push(id);
      } else {
        bySession.set(sessionId, {
          id,
          allIds: [id],
          sessionId,
          from,
          createdAtMs,
        });
      }
    }
    return [...bySession.values()];
  });

  const answeredInviteIds = computed(() =>
    waiting.value
      .filter((invite) => openSessionIds.value.has(invite.sessionId))
      .map((invite) => invite.id)
  );

  const stopExpiring = effect(() => {
    const nowMs = Math.max(clockMs.value, Date.now());
    const upcoming = waiting.value
      .map((invite) => invite.expiresAtMs)
      .filter((expiresAtMs) => expiresAtMs > nowMs);
    if (upcoming.length === 0) {
      return;
    }
    const timer = setTimeout(
      () => {
        clockMs.value = Date.now();
      },
      Math.min(Math.min(...upcoming) - nowMs, MAX_TIMEOUT_MS)
    );
    return () => clearTimeout(timer);
  });

  // The minute check reads only requests, not the friends list, so an invite
  // from someone who became a friend since that was read looks like a
  // stranger's. Reading the friends once per such invite tells them apart.
  const lookedUpIds = new Set<string>();
  const stopLookingUpSenders = effect(() => {
    if (!friends.hasLoaded.value) {
      return;
    }
    const friendIds = new Set(friends.friendIds.value);
    const unknown = friends.otherRequests.value.filter(
      (request) =>
        sessionIdOfInvite(request.permissions) !== null &&
        !friendIds.has(request.requestingUserId) &&
        !lookedUpIds.has(request.id)
    );
    if (unknown.length > 0) {
      unknown.forEach((request) => lookedUpIds.add(request.id));
      untracked(() => void friends.refresh());
    }
  });

  // ─── Sending ───────────────────────────────────────────────────────────────

  const sentHere = signal<readonly SentInvite[]>([]);
  /** Sessions whose invites were taken back, for one still being sent then. */
  const withdrawnSessionIds = new Set<string>();

  /** Invites the signed-in user has out, sent from here or elsewhere. */
  const sent = computed<SentInvite[]>(() => {
    const senderId = login.userId.value;
    if (!senderId) {
      return [];
    }
    const here = sentHere.value.filter((i) => i.senderId === senderId);
    const hereIds = new Set(here.map((invite) => invite.id));
    const listed = friends.otherSentRequests.value.flatMap((request) => {
      const sessionId = sessionIdOfInvite(request.permissions);
      return sessionId && request.targetUserId && !hereIds.has(request.id)
        ? [
            {
              id: request.id,
              senderId,
              sessionId,
              targetUserId: request.targetUserId,
              expiresAtMs:
                request.expireTimeMs ??
                request.createdAtMs + SESSION_INVITE_LIFETIME_MS,
            },
          ]
        : [];
    });
    return [...here, ...listed];
  });

  const sentInviteStatus = (
    sessionId: string,
    userId: string
  ): SentInviteStatus => {
    const invite = sent.value.find(
      (i) =>
        i.sessionId === sessionId &&
        i.targetUserId === userId &&
        i.expiresAtMs > Date.now()
    );
    return !invite ? "none" : invite.id === null ? "sending" : "sent";
  };

  const revoke = async (id: string) => {
    try {
      const result = await os.revokeSharedPermission(id);
      if (
        !result.success &&
        result.errorCode !== "not_found" &&
        result.errorCode !== "invalid_request"
      ) {
        console.warn(`Couldn't take back invite ${id}:`, result.errorCode);
      }
    } catch (error) {
      console.warn(`Couldn't take back invite ${id}:`, error);
    }
  };

  const invite = async (sessionId: string, userId: string): Promise<void> => {
    const senderId = login.userId.peek();
    if (!senderId) {
      throw new Error("Sign in to invite friends");
    }
    if (untracked(() => sentInviteStatus(sessionId, userId)) !== "none") {
      return;
    }
    const expiresAtMs = Date.now() + SESSION_INVITE_LIFETIME_MS;
    const sending: SentInvite = {
      id: null,
      senderId,
      sessionId,
      targetUserId: userId,
      expiresAtMs,
    };
    sentHere.value = [...sentHere.peek(), sending];
    const settle = (id: string | null) => {
      const others = sentHere.peek().filter((i) => i !== sending);
      sentHere.value = id ? [...others, { ...sending, id }] : others;
    };
    try {
      const result = await os.requestSharedPermission(
        senderId,
        [sessionInvitePermission(sessionId)],
        { userId },
        { expireTimeMs: expiresAtMs }
      );
      if (!result.success) {
        throw new Error(`Failed to send the invite: ${result.errorCode}`);
      }
      if (withdrawnSessionIds.has(sessionId)) {
        settle(null);
        await revoke(result.sharedPermissionId);
        return;
      }
      settle(result.sharedPermissionId);
    } catch (error) {
      settle(null);
      throw error;
    }
  };

  const withdrawInvites = async (sessionId: string): Promise<void> => {
    withdrawnSessionIds.add(sessionId);
    const ids = sent
      .peek()
      .flatMap((i) => (i.sessionId === sessionId && i.id ? [i.id] : []));
    sentHere.value = sentHere.peek().filter((i) => i.sessionId !== sessionId);
    await Promise.all(ids.map(revoke));
  };

  // ─── Checking ──────────────────────────────────────────────────────────────

  let checkTimer: ReturnType<typeof setInterval> | null = null;
  const check = () => {
    if (
      document.visibilityState === "visible" &&
      login.userId.peek() &&
      // Someone asked to be a friend can accept and invite straight away.
      (friends.friendIds.peek().length > 0 ||
        friends.outgoingRequests.peek().length > 0)
    ) {
      void friends.refreshOtherRequests({
        createdSinceMs: Date.now() - CHECK_WINDOW_MS,
      });
    }
  };

  return {
    invites,
    answeredInviteIds,
    inviteableFriends: friends.friends,
    sentInviteStatus,
    invite,
    withdrawInvites,
    startChecking: () => {
      checkTimer ??= setInterval(check, SESSION_INVITE_CHECK_INTERVAL_MS);
    },
    dispose: () => {
      stopExpiring();
      stopLookingUpSenders();
      if (checkTimer) {
        clearInterval(checkTimer);
        checkTimer = null;
      }
    },
  };
}
