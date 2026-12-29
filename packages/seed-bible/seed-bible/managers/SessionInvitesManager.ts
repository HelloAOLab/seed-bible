import { computed, effect, signal, type ReadonlySignal } from "@preact/signals";
import type { SharedMarkerPermission } from "@casual-simulation/aux-common";
import type { FriendProfile, FriendsManager } from "./FriendsManager";
import type { LoginManager } from "./LoginManager";

/** What a session invite's marker starts with; the session id follows. */
const SESSION_INVITE_MARKER_PREFIX = "session-invite:";

/** How long an invite can be joined from: 3 hours, a long group study. */
export const SESSION_INVITE_LIFETIME_MS = 3 * 60 * 60 * 1000;

/** How often a page on screen looks for new invites. */
export const SESSION_INVITE_CHECK_INTERVAL_MS = 60 * 1000;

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
  sessionId: string;
  /** The friend who sent it. */
  from: FriendProfile & { userId: string };
  createdAtMs: number;
}

export interface SessionInvitesManager {
  /**
   * Invites that can still be joined, newest first and one per session.
   * Leaves out sessions already open in a tab.
   */
  invites: ReadonlySignal<SessionInvite[]>;
  /**
   * Starts looking for new invites every
   * {@link SESSION_INVITE_CHECK_INTERVAL_MS} while the page is on screen. An
   * invite is only good while the session runs, so it can't wait for the app
   * to be left and come back to, as a friend request does.
   */
  startChecking: () => void;
  dispose: () => void;
}

export function createSessionInvitesManager(options: {
  login: Pick<LoginManager, "userId">;
  friends: FriendsManager;
  /** The sessions open in this window's tabs. */
  openSessionIds: ReadonlySignal<ReadonlySet<string>>;
}): SessionInvitesManager {
  const { login, friends, openSessionIds } = options;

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
    const seenSessions = new Set<string>();
    return waiting.value
      .filter((invite) => invite.expiresAtMs > nowMs)
      .sort((a, b) => b.createdAtMs - a.createdAtMs)
      .filter(({ sessionId }) => {
        if (seenSessions.has(sessionId)) {
          return false;
        }
        seenSessions.add(sessionId);
        return !openSessionIds.value.has(sessionId);
      })
      .map(({ id, sessionId, from, createdAtMs }) => ({
        id,
        sessionId,
        from,
        createdAtMs,
      }));
  });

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

  let checkTimer: ReturnType<typeof setInterval> | null = null;
  const check = () => {
    if (
      document.visibilityState === "visible" &&
      login.userId.peek() &&
      friends.friendIds.peek().length > 0
    ) {
      void friends.refreshOtherRequests();
    }
  };

  return {
    invites,
    startChecking: () => {
      checkTimer ??= setInterval(check, SESSION_INVITE_CHECK_INTERVAL_MS);
    },
    dispose: () => {
      stopExpiring();
      if (checkTimer) {
        clearInterval(checkTimer);
        checkTimer = null;
      }
    },
  };
}
