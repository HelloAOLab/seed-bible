import type { ConnectionIndicator } from "@casual-simulation/aux-common/common/ConnectionIndicator";
import type {
  PartitionAuthRequest,
  PartitionAuthSource,
} from "@casual-simulation/aux-common/partitions/PartitionAuthSource";
import { generateV1ConnectionToken } from "@casual-simulation/aux-common";
import { effect, type ReadonlySignal } from "@preact/signals";
import type { FatalSessionErrorCode } from "./SessionGuard";

/**
 * The inst every connection token is issued for unless a shared document asks
 * for one scoped to its own record.
 */
const DEFAULT_INST = "seed-bible";

/**
 * Login failures that mean the server looked at our connection token and
 * refused it. Sending the same token again can only fail the same way.
 *
 * `invalid_connection_token` is not in the SDK version we build against, but
 * newer auth servers answer with it, so it is listed as a plain string.
 */
const REJECTED_TOKEN_ERROR_CODES: ReadonlySet<string> = new Set([
  "invalid_connection_token",
  "unacceptable_connection_token",
  "invalid_token",
  "session_expired",
  "user_is_banned",
]);

/**
 * Maps a websocket login failure onto the records API code that means the same
 * thing, so `LoginManager` handles both through one path. A token the server
 * can't match to a live session is what `invalid_key` means over HTTP.
 */
function toFatalSessionErrorCode(errorCode: string): FatalSessionErrorCode {
  if (errorCode === "session_expired" || errorCode === "user_is_banned") {
    return errorCode;
  }
  return "invalid_key";
}

function sameIndicator(
  a: ConnectionIndicator,
  b: ConnectionIndicator | undefined
): boolean {
  if (!b) {
    return false;
  }
  if ("connectionToken" in a) {
    return "connectionToken" in b && a.connectionToken === b.connectionToken;
  }
  return "connectionId" in b && a.connectionId === b.connectionId;
}

export interface WebsocketAuthOptions {
  authSource: PartitionAuthSource;
  /** The connection key from the current session, or null when signed out. */
  connectionKey: ReadonlySignal<string | null>;
  /** This page's websocket connection id. */
  connectionId: string;
  /**
   * Called when the server refuses every token the current connection key can
   * produce, which means the session behind it is gone and the user has to
   * sign in again.
   */
  onSessionRejected: (
    errorCode: FatalSessionErrorCode,
    errorMessage: string | null
  ) => void;
}

/**
 * Answers the websocket's requests for login credentials ("indicators").
 *
 * A connection token is derived deterministically from the connection key, so
 * once the server refuses one, building it again gives the identical token.
 * When that happens this stops answering (instead of letting the socket retry
 * the same token forever), reports the session as rejected, and waits for the
 * connection key to change — after the user signs in again, another tab hands
 * over a refreshed session, or the session is cleared and the socket can fall
 * back to an anonymous login.
 *
 * Returns a function that stops watching.
 */
export function watchWebsocketAuth({
  authSource,
  connectionKey,
  connectionId,
  onSessionRejected,
}: WebsocketAuthOptions): () => void {
  /**
   * The connection key whose tokens the server refused, while waiting for a
   * different one. `undefined` when nothing has been refused.
   */
  let rejectedKey: string | null | undefined = undefined;

  const createIndicator = (
    recordName: string | null,
    inst: string
  ): ConnectionIndicator => {
    const key = connectionKey.peek();
    const token = key
      ? generateV1ConnectionToken(key, connectionId, recordName, inst)
      : null;
    return token ? { connectionToken: token } : { connectionId };
  };

  const sendIndicator = (origin: string, indicator: ConnectionIndicator) => {
    // Answer asynchronously so the requester is already listening for the
    // response when it arrives.
    setTimeout(() => {
      authSource.sendAuthResponse({
        type: "response",
        success: true,
        origin,
        indicator,
      });
    });
  };

  const origins = new Set<string>();

  const handleInvalidIndicator = (message: PartitionAuthRequest) => {
    const errorCode = message.errorCode as string | undefined;
    const fresh = createIndicator(null, DEFAULT_INST);

    if (
      !errorCode ||
      !REJECTED_TOKEN_ERROR_CODES.has(errorCode) ||
      !sameIndicator(fresh, message.indicator)
    ) {
      // Either a failure unrelated to the token, or the refused token came from
      // somewhere else (an older key, or one scoped to a single shared
      // document), so a freshly generated one may well be accepted.
      sendIndicator(message.origin, fresh);
      return;
    }

    console.warn(
      `[OsManager] The websocket refused our connection token: ${errorCode}`
    );
    const alreadyRejected = rejectedKey !== undefined;
    rejectedKey = connectionKey.peek();
    if (!alreadyRejected) {
      onSessionRejected(
        toFatalSessionErrorCode(errorCode),
        message.errorMessage ?? null
      );
    }
  };

  const subscription = authSource.onAuthMessage.subscribe((message) => {
    if (message.type !== "request") {
      return;
    }
    origins.add(message.origin);

    if (message.kind === "need_indicator") {
      sendIndicator(message.origin, createIndicator(null, DEFAULT_INST));
    } else if (message.kind === "invalid_indicator") {
      handleInvalidIndicator(message);
    } else if (message.kind === "not_authorized") {
      if (message.reason?.type !== "invalid_token") {
        return;
      }
      const recordName = message.resource?.recordName;
      const inst = message.resource?.inst;
      const branch = message.resource?.branch;

      if (!recordName || !inst || !branch) {
        console.log(
          `[AuthCoordinator] Invalid token request missing recordName, inst, or branch`
        );
        return;
      }

      // Only allow automatically loading branches that start with 'doc/'
      // This is a temporary solution to prevent loading actual existing inst data and instead only allow loading
      // shared documents from other records
      if (!branch.startsWith("doc/")) {
        console.error(
          `[AuthCoordinator] Invalid token request branch does not start with 'doc/'`
        );
        return;
      }

      sendIndicator(message.origin, createIndicator(recordName, inst));
    }
  });

  const disposeEffect = effect(() => {
    const key = connectionKey.value;
    if (rejectedKey === undefined || key === rejectedKey) {
      return;
    }
    // Signed out: log in anonymously for now, and keep waiting so that signing
    // back in upgrades the socket to the new session.
    rejectedKey = key ? undefined : null;
    for (const origin of origins) {
      sendIndicator(origin, createIndicator(null, DEFAULT_INST));
    }
  });

  return () => {
    subscription.unsubscribe();
    disposeEffect();
  };
}
