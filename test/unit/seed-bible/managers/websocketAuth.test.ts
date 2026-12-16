import { PartitionAuthSource } from "@casual-simulation/aux-common/partitions/PartitionAuthSource";
import type {
  PartitionAuthRequest,
  PartitionAuthResponse,
} from "@casual-simulation/aux-common/partitions/PartitionAuthSource";
import type { ConnectionIndicator } from "@casual-simulation/aux-common/common/ConnectionIndicator";
import {
  formatV1ConnectionKey,
  generateV1ConnectionToken,
} from "@casual-simulation/aux-common";
import { signal } from "@preact/signals";
import { watchWebsocketAuth } from "@packages/seed-bible/seed-bible/managers/websocketAuth";

const ORIGIN = "wss://auth.seedbible.org";
const CONNECTION_ID = "connection-1";

function connectionKey(sessionId: string) {
  return formatV1ConnectionKey(
    "user-1",
    sessionId,
    // The secret is read as base64.
    Buffer.from("secret-" + sessionId).toString("base64"),
    null
  );
}

function tokenFor(
  key: string,
  recordName: string | null = null,
  inst = "seed-bible"
) {
  return generateV1ConnectionToken(key, CONNECTION_ID, recordName, inst)!;
}

function setup(initialKey: string | null) {
  const authSource = new PartitionAuthSource();
  const key = signal<string | null>(initialKey);
  const responses: PartitionAuthResponse[] = [];
  authSource.onAuthResponse.subscribe((r) => responses.push(r));
  const onSessionRejected = vi.fn();
  const dispose = watchWebsocketAuth({
    authSource,
    connectionKey: key,
    connectionId: CONNECTION_ID,
    onSessionRejected,
  });

  /** What the SDK sends when the server refuses a login. */
  const loginRefused = (
    indicator: ConnectionIndicator,
    errorCode: string,
    errorMessage = "refused"
  ) =>
    authSource.sendAuthRequest({
      type: "request",
      origin: ORIGIN,
      kind: "invalid_indicator",
      indicator,
      errorCode,
      errorMessage,
    } as PartitionAuthRequest);

  const needIndicator = () =>
    authSource.sendAuthRequest({
      type: "request",
      origin: ORIGIN,
      kind: "need_indicator",
    });

  return {
    key,
    responses,
    onSessionRejected,
    dispose,
    loginRefused,
    needIndicator,
  };
}

/** Responses are sent on a zero-delay timer; let it fire. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const indicators = (responses: PartitionAuthResponse[]) =>
  responses.map((r) => (r.success ? r.indicator : null));

describe("watchWebsocketAuth", () => {
  it("logs in with a token built from the connection key", async () => {
    const key = connectionKey("s1");
    const t = setup(key);

    t.needIndicator();
    await flush();

    expect(indicators(t.responses)).toEqual([
      { connectionToken: tokenFor(key) },
    ]);
    t.dispose();
  });

  it("logs in anonymously when signed out", async () => {
    const t = setup(null);

    t.needIndicator();
    await flush();

    expect(indicators(t.responses)).toEqual([{ connectionId: CONNECTION_ID }]);
    t.dispose();
  });

  it.each([
    "invalid_connection_token",
    "invalid_token",
    "unacceptable_connection_token",
  ])(
    "stops retrying and asks for sign-in when the server refuses the current token with %s",
    async (errorCode) => {
      const key = connectionKey("s1");
      const t = setup(key);

      t.loginRefused(
        { connectionToken: tokenFor(key) },
        errorCode,
        "bad token"
      );
      await flush();

      // Sending the same token again could only be refused again.
      expect(t.responses).toEqual([]);
      expect(t.onSessionRejected).toHaveBeenCalledExactlyOnceWith(
        "invalid_key",
        "bad token"
      );
      t.dispose();
    }
  );

  it("passes on expired and banned sessions as such", async () => {
    const key = connectionKey("s1");
    const expired = setup(key);
    expired.loginRefused({ connectionToken: tokenFor(key) }, "session_expired");
    expect(expired.onSessionRejected).toHaveBeenCalledWith(
      "session_expired",
      "refused"
    );
    expired.dispose();

    const banned = setup(key);
    banned.loginRefused({ connectionToken: tokenFor(key) }, "user_is_banned");
    expect(banned.onSessionRejected).toHaveBeenCalledWith(
      "user_is_banned",
      "refused"
    );
    banned.dispose();
  });

  it("regenerates the token first when the refused one came from an older key", async () => {
    const oldKey = connectionKey("old");
    const newKey = connectionKey("new");
    const t = setup(newKey);

    t.loginRefused(
      { connectionToken: tokenFor(oldKey) },
      "invalid_connection_token"
    );
    await flush();

    expect(indicators(t.responses)).toEqual([
      { connectionToken: tokenFor(newKey) },
    ]);
    expect(t.onSessionRejected).not.toHaveBeenCalled();
    t.dispose();
  });

  it("regenerates a general token when a document-scoped one is refused", async () => {
    const key = connectionKey("s1");
    const t = setup(key);

    t.loginRefused(
      { connectionToken: tokenFor(key, "other-record", "inst") },
      "invalid_connection_token"
    );
    await flush();

    expect(indicators(t.responses)).toEqual([
      { connectionToken: tokenFor(key) },
    ]);
    expect(t.onSessionRejected).not.toHaveBeenCalled();
    t.dispose();
  });

  it("asks for sign-in only once when the socket keeps retrying the dead token", async () => {
    const key = connectionKey("s1");
    const t = setup(key);

    // A reconnect makes the SDK try the stored, already-refused token again.
    t.loginRefused(
      { connectionToken: tokenFor(key) },
      "invalid_connection_token"
    );
    t.loginRefused(
      { connectionToken: tokenFor(key) },
      "invalid_connection_token"
    );
    await flush();

    expect(t.responses).toEqual([]);
    expect(t.onSessionRejected).toHaveBeenCalledTimes(1);
    t.dispose();
  });

  it("logs back in with the new session once the user signs in again", async () => {
    const deadKey = connectionKey("dead");
    const t = setup(deadKey);
    t.loginRefused(
      { connectionToken: tokenFor(deadKey) },
      "invalid_connection_token"
    );
    await flush();

    // The forced sign-out clears the key: fall back to an anonymous login.
    t.key.value = null;
    await flush();
    // Signing in again brings a new key.
    const newKey = connectionKey("fresh");
    t.key.value = newKey;
    await flush();

    expect(indicators(t.responses)).toEqual([
      { connectionId: CONNECTION_ID },
      { connectionToken: tokenFor(newKey) },
    ]);
    t.dispose();
  });

  it("can ask for sign-in again if the new session is refused too", async () => {
    const first = connectionKey("first");
    const t = setup(first);
    t.loginRefused(
      { connectionToken: tokenFor(first) },
      "invalid_connection_token"
    );

    const second = connectionKey("second");
    t.key.value = second;
    await flush();
    t.loginRefused(
      { connectionToken: tokenFor(second) },
      "invalid_connection_token"
    );

    expect(t.onSessionRejected).toHaveBeenCalledTimes(2);
    t.dispose();
  });

  it("doesn't re-login on key changes when nothing was refused", async () => {
    const t = setup(connectionKey("s1"));

    t.key.value = connectionKey("s2");
    await flush();

    expect(t.responses).toEqual([]);
    t.dispose();
  });

  it("retries with a fresh indicator after a failure unrelated to the token", async () => {
    const key = connectionKey("s1");
    const t = setup(key);

    t.loginRefused({ connectionToken: tokenFor(key) }, "server_error");
    await flush();

    expect(indicators(t.responses)).toEqual([
      { connectionToken: tokenFor(key) },
    ]);
    expect(t.onSessionRejected).not.toHaveBeenCalled();
    t.dispose();
  });
});
