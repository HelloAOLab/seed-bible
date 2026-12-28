// @vitest-environment node
import { generateKeyPairSync, verify } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  createNotificationsRelay,
  createWindowLimiter,
  DEFAULT_PUSH_KIND_LIMITS,
  FRIEND_REQUEST_PUSH_PATH,
  FRIEND_REQUEST_PUSH_WINDOW_MS,
  MAX_BODY_BYTES,
  NOTIFICATIONS_CONFIG_PATH,
  parseSessionKey,
  readNotificationsConfig,
  serveNotificationsApi,
  type NotificationsRelay,
  type NotificationsRelayOptions,
  type RelayResponse,
} from "../../../server/notifications";

const ENDPOINT = "https://auth.example.test";
const SITE = "https://seedbible.example.test";
const NOTIFIER = "notifier-0000-4000-8000-000000000001";
const ADA = "ada-00000-4000-8000-00000000000a";
const BEN = "ben-00000-4000-8000-00000000000b";
const START = Date.UTC(2026, 10, 10, 12);

const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64");
const sessionKey = (userId: string, expireTimeMs: number | null = null) =>
  `vSK1.${b64(userId)}.${b64(`session-${userId}`)}.${b64("secret")}.${b64(
    expireTimeMs === null ? "Infinity" : String(expireTimeMs)
  )}`;

const HOUR = 60 * 60 * 1000;
const KEY_ID = "push-test-2026-12";
const servicePair = generateKeyPairSync("ed25519");
/** As `generateServiceKey.ts` prints it. */
const SERVICE_PRIVATE_KEY = Buffer.from(
  servicePair.privateKey.export({ format: "jwk" }).d!,
  "base64url"
).toString("base64");

const NOTIFIER_ENV = {
  NOTIFIER_USER_ID: NOTIFIER,
  NOTIFIER_SERVICE_KEY_ID: KEY_ID,
  NOTIFIER_SERVICE_PRIVATE_KEY: SERVICE_PRIVATE_KEY,
  CASUALOS_AUTH_ENDPOINT: ENDPOINT,
  NOTIFICATIONS_SITE_ORIGIN: SITE,
};
const RELAY_ON = readNotificationsConfig(NOTIFIER_ENV);
const RELAY_OFF = { ...RELAY_ON, notifier: null };

interface SentRow {
  id: string;
  requestingUserId: string;
  targetUserId: string | null;
  permissions: unknown[];
  status: string;
  createdAtMs: number;
  expireTimeMs: number | null;
}

interface Call {
  procedure: string;
  input: Record<string, unknown>;
  headers: Record<string, string>;
  /** The body as sent, which service requests are signed over. */
  body: string;
}

type ProcedureResult = Record<string, unknown> & { success: boolean };
type Procedure = (call: Call) => ProcedureResult | Promise<ProcedureResult>;

const FRIENDS = { marker: "friends", resourceKind: "data", action: "read" };

const fakeLog = () => ({
  info: vi.fn<(...args: unknown[]) => void>(),
  warn: vi.fn<(...args: unknown[]) => void>(),
  error: vi.fn<(...args: unknown[]) => void>(),
});

/**
 * Stands in for the CasualOS records server's HTTP API: one POST endpoint
 * taking `{procedure, input}`, answering as the user whose session key is in
 * the `Authorization` header.
 */
function fakeCasualOS(clock: { now: number }) {
  const sessions = new Set<string>();
  const usedRequestIds = new Set<unknown>();
  let issued = 0;
  const sent: SentRow[] = [];
  const profiles = new Map<string, unknown>();
  /** Recipients who turned push on, and whom they let send to them. */
  const pushSetUps = new Map<string, Set<string>>();
  const pushes: { recordName: string; address: string; payload: unknown }[] =
    [];
  const calls: Call[] = [];
  const overrides = new Map<string, Procedure>();
  let pageSize = 50;
  let nextId = 1;

  const failure = (errorCode: string): ProcedureResult => ({
    success: false,
    errorCode,
    errorMessage: `secret upstream detail: ${errorCode}`,
  });

  const userFor = (headers: Record<string, string>) => {
    const key = headers.Authorization?.replace(/^Bearer /, "");
    const parsed = key && sessions.has(key) ? parseSessionKey(key) : null;
    return parsed && (parsed.expireTimeMs ?? Infinity) > clock.now
      ? parsed.userId
      : null;
  };

  const procedures: Record<string, (call: Call) => ProcedureResult> = {
    listSentSharedPermissions: (call) => {
      const userId = userFor(call.headers);
      if (!userId) return failure("invalid_key");
      const mine = sent
        .filter((row) => row.requestingUserId === userId)
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
      const page = Number(call.input.page ?? 0);
      return {
        success: true,
        sharedPermissions: mine.slice(page * pageSize, (page + 1) * pageSize),
        totalCount: mine.length,
      };
    },
    getData: (call) => {
      const profile = profiles.get(String(call.input.recordName));
      return profile === undefined
        ? failure("data_not_found")
        : { success: true, data: profile };
    },
    issueServiceAccountSession: (call) => {
      const timestamp = call.headers["X-CasualOS-Timestamp"]!;
      const [version, signature] =
        call.headers["X-CasualOS-Signature"]!.split(".");
      const message = [
        "casualos-service-request-v1",
        ENDPOINT,
        KEY_ID,
        "issueServiceAccountSession",
        timestamp,
        call.body,
      ].join("\n");
      if (
        call.headers["X-CasualOS-Key-Id"] !== KEY_ID ||
        version !== "vS1" ||
        !verify(
          null,
          Buffer.from(message),
          servicePair.publicKey,
          Buffer.from(signature!, "base64")
        )
      ) {
        return failure("invalid_signature");
      }
      if (Math.abs(clock.now - Number(timestamp)) > 5 * 60 * 1000) {
        return failure("request_expired");
      }
      if (!call.input.requestId || usedRequestIds.has(call.input.requestId)) {
        return failure("request_replayed");
      }
      usedRequestIds.add(call.input.requestId);
      if (call.input.userId !== NOTIFIER) return failure("not_authorized");
      const expireTimeMs = clock.now + HOUR;
      const key = `${sessionKey(NOTIFIER, expireTimeMs)}`.replace(
        b64(`session-${NOTIFIER}`),
        b64(`session-${++issued}`)
      );
      sessions.add(key);
      return { success: true, userId: NOTIFIER, sessionKey: key, expireTimeMs };
    },
    sendNotification: (call) => {
      const userId = userFor(call.headers);
      if (!userId) return failure("invalid_key");
      const allowed =
        call.input.address === "friend-requests"
          ? pushSetUps.get(String(call.input.recordName))
          : undefined;
      if (!allowed) return failure("data_not_found");
      if (!allowed.has(userId)) return failure("not_authorized");
      pushes.push({
        recordName: String(call.input.recordName),
        address: String(call.input.address),
        payload: call.input.payload,
      });
      return { success: true };
    },
  };

  const fetch = vi.fn(async (url: string | URL, init?: RequestInit) => {
    expect(String(url)).toBe(`${ENDPOINT}/api/v3/callProcedure`);
    expect(init?.method).toBe("POST");
    const { procedure, input } = JSON.parse(String(init?.body)) as {
      procedure: string;
      input: Record<string, unknown>;
    };
    const call: Call = {
      procedure,
      input,
      headers: init?.headers as Record<string, string>,
      body: String(init?.body),
    };
    calls.push(call);
    const handler = overrides.get(procedure) ?? procedures[procedure];
    const result = handler ? await handler(call) : failure("not_supported");
    return new Response(JSON.stringify(result), {
      status: result.success ? 200 : 400,
      headers: { "content-type": "application/json" },
    });
  });

  return {
    fetch: fetch as unknown as typeof globalThis.fetch,
    calls,
    pushes,
    profiles,
    overrides,
    failure,
    setPageSize: (size: number) => {
      pageSize = size;
    },
    /**
     * Holds every call to `procedure` unanswered until the returned function
     * is called, then answers them as usual.
     */
    hold: (procedure: string) => {
      let release!: () => void;
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      overrides.set(procedure, async (call) => {
        await released;
        return procedures[procedure]!(call);
      });
      return release;
    },
    /** How many times `procedure` was called. */
    count: (procedure: string) =>
      calls.filter((c) => c.procedure === procedure).length,
    /** A signed-in user, as the relay will see their key. */
    signIn: (userId: string) => {
      const key = sessionKey(userId, clock.now + 30 * 24 * 60 * 60 * 1000);
      sessions.add(key);
      return key;
    },
    signOut: (key: string) => {
      sessions.delete(key);
    },
    /** Ends every session the notifier has, before they expire. */
    revokeNotifier: () => {
      for (const key of sessions) {
        if (parseSessionKey(key)!.userId === NOTIFIER) sessions.delete(key);
      }
    },
    /** `userId` turned push on, allowing the notifier to send to them. */
    turnOnPush: (userId: string, notifier = NOTIFIER) => {
      pushSetUps.set(userId, new Set([notifier]));
    },
    request: (
      from: string,
      to: string | null,
      overridesForRow: Partial<SentRow> = {}
    ): SentRow => {
      const row: SentRow = {
        id: `sp-${nextId++}`,
        requestingUserId: from,
        targetUserId: to,
        permissions: [FRIENDS],
        status: "requested",
        createdAtMs: clock.now - 1000,
        expireTimeMs: clock.now + 7 * 24 * 60 * 60 * 1000,
        ...overridesForRow,
      };
      sent.push(row);
      return row;
    },
  };
}

describe("parseSessionKey", () => {
  it("reads the user id and expiry from a CasualOS session key", () => {
    expect(parseSessionKey(sessionKey(ADA, 1234))).toEqual({
      userId: ADA,
      expireTimeMs: 1234,
    });
    expect(parseSessionKey(sessionKey(ADA))).toEqual({
      userId: ADA,
      expireTimeMs: null,
    });
  });

  it("refuses anything that isn't one", () => {
    expect(parseSessionKey("")).toBeNull();
    expect(parseSessionKey("not-a-key")).toBeNull();
    expect(parseSessionKey(`vSK2.${b64(ADA)}.a.b.c`)).toBeNull();
    expect(parseSessionKey(`vSK1.${b64(ADA)}.a.b`)).toBeNull();
    expect(parseSessionKey(`vSK1.${b64(ADA)}.a.b.${b64("soon")}`)).toBeNull();
  });
});

describe("createWindowLimiter", () => {
  const HOUR = 60 * 60 * 1000;

  it("forgets keys once all their events are older than the window", () => {
    let nowMs = START;
    const limiter = createWindowLimiter({
      limit: 1,
      windowMs: HOUR,
      now: () => nowMs,
    });
    for (let n = 0; n < 100; n++) {
      limiter.record(`user-${n}`);
    }
    expect(limiter.size).toBe(100);

    nowMs += HOUR;
    limiter.waitMs("someone-new");

    expect(limiter.size).toBe(0);
  });

  it("takes back only the event it was asked to, once", () => {
    let nowMs = START;
    const limiter = createWindowLimiter({
      limit: 1,
      windowMs: HOUR,
      now: () => nowMs,
    });
    limiter.record("ada");
    nowMs += HOUR / 2;
    const takeBack = limiter.record("ada");

    takeBack();
    takeBack();

    // Only the first event is left, and it ages out in half an hour.
    expect(limiter.waitMs("ada")).toBe(HOUR / 2);
  });
});

describe("readNotificationsConfig", () => {
  it("is off with the CasualOS and site defaults when nothing is set", () => {
    const log = { error: vi.fn() };
    expect(readNotificationsConfig({}, log)).toEqual({
      notifier: null,
      casualosEndpoint: "https://auth.seedbible.org",
      siteOrigin: "https://seedbible.org",
    });
    expect(log.error).not.toHaveBeenCalled();
  });

  it("reads the notifier, endpoint and site origin", () => {
    expect(
      readNotificationsConfig({
        ...NOTIFIER_ENV,
        NOTIFIER_USER_ID: ` ${NOTIFIER} `,
        CASUALOS_AUTH_ENDPOINT: `${ENDPOINT}/`,
        NOTIFICATIONS_SITE_ORIGIN: `${SITE}/some/path`,
      })
    ).toMatchObject({
      notifier: {
        userId: NOTIFIER,
        key: { keyId: KEY_ID, audience: ENDPOINT },
      },
      casualosEndpoint: ENDPOINT,
      siteOrigin: SITE,
    });
  });

  it("signs for another audience when it's told to", () => {
    expect(
      readNotificationsConfig({
        ...NOTIFIER_ENV,
        CASUALOS_SERVICE_AUDIENCE: "https://api.example.test",
      }).notifier?.key.audience
    ).toBe("https://api.example.test");
  });

  it.each([
    [
      "one of the notifier's settings is missing",
      { NOTIFIER_USER_ID: "" },
      "NOTIFIER_USER_ID",
    ],
    [
      "the private key isn't one",
      { NOTIFIER_SERVICE_PRIVATE_KEY: "nonsense" },
      "NOTIFIER_SERVICE_PRIVATE_KEY",
    ],
    [
      "the site origin isn't a URL",
      { NOTIFICATIONS_SITE_ORIGIN: "not a url" },
      "NOTIFICATIONS_SITE_ORIGIN",
    ],
    [
      "the endpoint isn't a URL",
      { CASUALOS_AUTH_ENDPOINT: "not a url" },
      "CASUALOS_AUTH_ENDPOINT",
    ],
  ])("turns the relay off, loudly, when %s", (_label, setting, named) => {
    const log = { error: vi.fn() };
    expect(
      readNotificationsConfig({ ...NOTIFIER_ENV, ...setting }, log).notifier
    ).toBeNull();
    expect(log.error).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining(named)
    );
    expect(JSON.stringify(log.error.mock.calls)).not.toContain(
      SERVICE_PRIVATE_KEY
    );
  });
});

describe("notifications relay", () => {
  let clock: { now: number };
  let casualos: ReturnType<typeof fakeCasualOS>;
  let log: ReturnType<typeof fakeLog>;
  let adaKey: string;

  beforeEach(() => {
    clock = { now: START };
    casualos = fakeCasualOS(clock);
    log = fakeLog();
    adaKey = casualos.signIn(ADA);
    casualos.profiles.set(ADA, { name: "Ada" });
    casualos.turnOnPush(BEN);
  });

  const relay = (
    overrides: Partial<NotificationsRelayOptions> = {}
  ): NotificationsRelay =>
    createNotificationsRelay({
      config: RELAY_ON,
      fetch: casualos.fetch,
      now: () => clock.now,
      log,
      ...overrides,
    });

  const push = (
    target: NotificationsRelay,
    body: unknown,
    /** Null sends no `Authorization` header at all. */
    authorization: string | null = `Bearer ${adaKey}`
  ): Promise<RelayResponse> =>
    target.handle({
      method: "POST",
      pathname: FRIEND_REQUEST_PUSH_PATH,
      authorization: authorization ?? undefined,
      body: typeof body === "string" ? body : JSON.stringify(body),
    });

  describe("GET /api/notifications/config", () => {
    const getConfig = (target: NotificationsRelay) =>
      target.handle({
        method: "GET",
        pathname: NOTIFICATIONS_CONFIG_PATH,
        authorization: undefined,
        body: null,
      });

    it("names the notifier and where each kind of push goes when the relay is on", async () => {
      await expect(getConfig(relay())).resolves.toEqual({
        status: 200,
        body: {
          push: { notifierUserId: NOTIFIER, addresses: ["friend-requests"] },
        },
      });
    });

    it("says push is off when there's no notifier", async () => {
      const off = relay({
        config: RELAY_OFF,
      });
      await expect(getConfig(off)).resolves.toMatchObject({
        status: 200,
        body: { push: null },
      });
    });

    it("only answers GET", async () => {
      await expect(
        relay().handle({
          method: "POST",
          pathname: NOTIFICATIONS_CONFIG_PATH,
          authorization: undefined,
          body: "{}",
        })
      ).resolves.toMatchObject({ status: 405, headers: { allow: "GET" } });
    });
  });

  describe("POST /api/notifications/friend-request", () => {
    it("pushes the request to the recipient's own record as the notifier", async () => {
      const request = casualos.request(ADA, BEN);

      await expect(push(relay(), { requestId: request.id })).resolves.toEqual({
        status: 200,
        body: { accepted: true },
      });

      await vi.waitFor(() =>
        expect(casualos.pushes).toEqual([
          {
            recordName: BEN,
            address: "friend-requests",
            payload: {
              title: "New friend request",
              body: "Ada wants to be your friend on Seed Bible.",
              icon: "https://favicon.ao.bot/pwa/pwa-192x192.png",
              tag: `friend-request:${request.id}`,
              timestamp: START,
              action: { type: "open_url", url: `${SITE}/?notifications=open` },
            },
          },
        ])
      );
      const send = casualos.calls.find(
        (c) => c.procedure === "sendNotification"
      )!;
      expect(
        parseSessionKey(send.headers.Authorization!.replace("Bearer ", ""))
          ?.userId
      ).toBe(NOTIFIER);
      // A `topic` CasualOS can't pass on makes the push vanish silently.
      expect(send.input).not.toHaveProperty("topic");
    });

    it("gives each request's push its own tag, so a second doesn't replace the first", async () => {
      const target = relay();
      const cyKey = casualos.signIn("cy");
      const first = casualos.request(ADA, BEN);
      const second = casualos.request("cy", BEN);

      await push(target, { requestId: first.id });
      await push(target, { requestId: second.id }, `Bearer ${cyKey}`);

      await vi.waitFor(() => expect(casualos.pushes).toHaveLength(2));
      const tags = casualos.pushes.map(
        (p) => (p.payload as { tag: string }).tag
      );
      expect(new Set(tags).size).toBe(2);
    });

    it("asks CasualOS as the sender, and sends the site's Origin on every call", async () => {
      const request = casualos.request(ADA, BEN);
      const target = relay();

      await push(target, { requestId: request.id });
      await target.idle();

      const listing = casualos.calls.find(
        (c) => c.procedure === "listSentSharedPermissions"
      )!;
      expect(listing.headers.Authorization).toBe(`Bearer ${adaKey}`);
      // The profile is public: read without anyone's session.
      const profile = casualos.calls.find((c) => c.procedure === "getData")!;
      expect(profile.input).toEqual({ recordName: ADA, address: "profile" });
      expect(profile.headers.Authorization).toBeUndefined();
      expect(casualos.calls.map((c) => c.headers.Origin)).toEqual(
        casualos.calls.map(() => SITE)
      );
    });

    it("finds a request past the first page of what the sender has sent", async () => {
      casualos.setPageSize(2);
      const request = casualos.request(ADA, BEN, {
        createdAtMs: START - 60_000,
      });
      casualos.request(ADA, "someone-else-1");
      casualos.request(ADA, "someone-else-2");

      await expect(
        push(relay(), { requestId: request.id })
      ).resolves.toMatchObject({ status: 200, body: { accepted: true } });
      expect(
        casualos.calls
          .filter((c) => c.procedure === "listSentSharedPermissions")
          .map((c) => c.input.page)
      ).toEqual([0, 1]);
    });

    it("logs a refused send as either side's doing, not just the recipient's", async () => {
      const target = relay();
      casualos.turnOnPush(BEN, "another-notifier");

      await push(target, { requestId: casualos.request(ADA, BEN).id });
      await target.idle();

      expect(log.info).toHaveBeenCalledWith(
        expect.stringContaining("CasualOS doesn't let the notifier send")
      );
    });

    it("doesn't tell the sender that the recipient never turned push on", async () => {
      const target = relay();
      const request = casualos.request(ADA, "no-push-user");

      await expect(push(target, { requestId: request.id })).resolves.toEqual({
        status: 200,
        body: { accepted: true },
      });
      await target.idle();
      expect(casualos.count("sendNotification")).toBe(1);
      expect(casualos.pushes).toEqual([]);
    });

    it("doesn't tell the sender that the recipient's record won't take the notifier's push", async () => {
      const target = relay();
      casualos.turnOnPush(BEN, "some-other-notifier");
      const request = casualos.request(ADA, BEN);

      await expect(push(target, { requestId: request.id })).resolves.toEqual({
        status: 200,
        body: { accepted: true },
      });
      await target.idle();
      expect(casualos.count("sendNotification")).toBe(1);
      expect(casualos.pushes).toEqual([]);
    });

    it("answers before sending, so how long it takes says nothing about the recipient", async () => {
      const target = relay();
      const release = casualos.hold("sendNotification");
      const request = casualos.request(ADA, BEN);

      let answer: RelayResponse | undefined;
      void push(target, { requestId: request.id }).then((response) => {
        answer = response;
      });

      await vi.waitFor(() =>
        expect(answer).toEqual({ status: 200, body: { accepted: true } })
      );
      expect(casualos.pushes).toEqual([]);

      release();
      await vi.waitFor(() => expect(casualos.pushes).toHaveLength(1));
    });

    describe("the sender's name", () => {
      const pushedBody = async (profile: unknown) => {
        if (profile === undefined) {
          casualos.profiles.delete(ADA);
        } else {
          casualos.profiles.set(ADA, profile);
        }
        const request = casualos.request(ADA, BEN);
        await push(relay(), { requestId: request.id });
        await vi.waitFor(() => expect(casualos.pushes).toHaveLength(1));
        return (casualos.pushes[0]!.payload as { body: string }).body;
      };

      it("is 'Someone' when they have no profile", async () => {
        await expect(pushedBody(undefined)).resolves.toBe(
          "Someone wants to be your friend on Seed Bible."
        );
      });

      it("is 'Someone' when their profile has no name", async () => {
        await expect(pushedBody({ name: "   " })).resolves.toBe(
          "Someone wants to be your friend on Seed Bible."
        );
      });

      it("is 'Someone' when the profile can't be read", async () => {
        casualos.overrides.set("getData", () =>
          casualos.failure("server_error")
        );
        const request = casualos.request(ADA, BEN);
        await push(relay(), { requestId: request.id });
        await vi.waitFor(() => expect(casualos.pushes).toHaveLength(1));
        expect((casualos.pushes[0]!.payload as { body: string }).body).toBe(
          "Someone wants to be your friend on Seed Bible."
        );
      });

      it("is kept to one short line", async () => {
        const body = await pushedBody({
          name: `  Ada\n\tLovelace${"e".repeat(100)}  `,
        });
        expect(body).toMatch(/^Ada Lovelacee+… wants to be your friend/);
        expect(body.split(" wants")[0]!.length).toBeLessThanOrEqual(60);
      });
    });

    it("is refused when the relay is off", async () => {
      const off = relay({
        config: RELAY_OFF,
      });
      await expect(push(off, { requestId: "sp-1" })).resolves.toEqual({
        status: 503,
        body: { error: "push_relay_off" },
      });
      expect(casualos.calls).toEqual([]);
    });

    it.each([
      ["no body", null],
      ["a body that isn't JSON", "requestId=sp-1"],
      ["no request id", {}],
      ["a request id that isn't a string", { requestId: 12 }],
      ["an empty request id", { requestId: "" }],
      ["a very long request id", { requestId: "x".repeat(201) }],
    ])("rejects %s", async (_label, body) => {
      const response = await relay().handle({
        method: "POST",
        pathname: FRIEND_REQUEST_PUSH_PATH,
        authorization: `Bearer ${adaKey}`,
        body:
          body === null
            ? null
            : typeof body === "string"
              ? body
              : JSON.stringify(body),
      });
      expect(response).toEqual({
        status: 400,
        body: { error: "invalid_request" },
      });
      expect(casualos.calls).toEqual([]);
    });

    it.each([
      ["no Authorization header", null, "not_signed_in"],
      [
        "a header that isn't a bearer token",
        `Basic ${adaKey}`,
        "not_signed_in",
      ],
      ["a key that isn't a session key", "Bearer nonsense", "invalid_session"],
      [
        "a session key that has expired",
        `Bearer ${sessionKey(ADA, START - 1)}`,
        "invalid_session",
      ],
    ])("rejects %s without asking CasualOS", async (_label, auth, error) => {
      const request = casualos.request(ADA, BEN);
      await expect(
        push(relay(), { requestId: request.id }, auth)
      ).resolves.toEqual({ status: 401, body: { error } });
      expect(casualos.calls).toEqual([]);
    });

    it("rejects a key CasualOS doesn't accept", async () => {
      const forged = sessionKey(ADA, START + 60_000);
      const request = casualos.request(ADA, BEN);

      await expect(
        push(relay(), { requestId: request.id }, `Bearer ${forged}`)
      ).resolves.toEqual({ status: 401, body: { error: "invalid_session" } });
      expect(casualos.pushes).toEqual([]);
    });

    it("won't push a request the sender didn't send", async () => {
      const someoneElses = casualos.request(BEN, ADA);

      await expect(
        push(relay(), { requestId: someoneElses.id })
      ).resolves.toEqual({ status: 404, body: { error: "request_not_found" } });
      await expect(push(relay(), { requestId: "sp-999" })).resolves.toEqual({
        status: 404,
        body: { error: "request_not_found" },
      });
      expect(casualos.pushes).toEqual([]);
    });

    it.each([
      ["already answered", { status: "accepted" }, "request_not_pending"],
      ["withdrawn", { status: "revoked" }, "request_not_pending"],
      ["expired", { expireTimeMs: START - 1 }, "request_not_pending"],
      [
        "asking for something besides friendship",
        { permissions: [{ ...FRIENDS, marker: "private" }] },
        "not_a_friend_request",
      ],
      [
        "bundling something else with friendship",
        {
          permissions: [
            FRIENDS,
            { marker: "private", resourceKind: "data", action: "read" },
          ],
        },
        "not_a_friend_request",
      ],
      ["sent to nobody in particular", { targetUserId: null }, "no_recipient"],
      ["sent to themselves", { targetUserId: ADA }, "no_recipient"],
      [
        "made more than 15 minutes ago",
        { createdAtMs: START - FRIEND_REQUEST_PUSH_WINDOW_MS - 1 },
        "request_too_old",
      ],
    ])("won't push a request %s", async (_label, row, error) => {
      const request = casualos.request(ADA, BEN, row as Partial<SentRow>);

      await expect(push(relay(), { requestId: request.id })).resolves.toEqual({
        status: 409,
        body: { error },
      });
      expect(casualos.pushes).toEqual([]);
    });

    it("pushes each request once", async () => {
      const target = relay();
      const request = casualos.request(ADA, BEN);

      const [first, second] = await Promise.all([
        push(target, { requestId: request.id }),
        push(target, { requestId: request.id }),
      ]);
      const third = await push(target, { requestId: request.id });

      expect([first.status, second.status].sort()).toEqual([200, 409]);
      expect(third).toEqual({ status: 409, body: { error: "already_sent" } });
      await target.idle();
      expect(casualos.pushes).toHaveLength(1);
    });

    it("lets a request be pushed again after a send that failed on the way", async () => {
      const target = relay();
      const request = casualos.request(ADA, BEN);
      casualos.overrides.set("sendNotification", () =>
        casualos.failure("server_error")
      );

      // Answered like any other: a failure only someone with push on can
      // have would tell the sender they have it on.
      await expect(push(target, { requestId: request.id })).resolves.toEqual({
        status: 200,
        body: { accepted: true },
      });
      await target.idle();
      expect(log.error).toHaveBeenCalledWith(
        expect.stringContaining("server_error")
      );

      casualos.overrides.delete("sendNotification");
      await expect(
        push(target, { requestId: request.id })
      ).resolves.toMatchObject({ status: 200, body: { accepted: true } });
      await vi.waitFor(() => expect(casualos.pushes).toHaveLength(1));
    });

    it("gives back the recipient's allowance when a send fails on the way", async () => {
      const target = relay({
        kindLimits: { "friend-request": { recipientPerHour: 1 } },
      });
      casualos.overrides.set("sendNotification", () =>
        casualos.failure("server_error")
      );
      await push(target, { requestId: casualos.request(ADA, BEN).id });
      await target.idle();
      casualos.overrides.delete("sendNotification");

      // Neither Ben's one push an hour nor Ada's one push a day to him was
      // used up by the push that never went.
      await expect(
        push(target, { requestId: casualos.request(ADA, BEN).id })
      ).resolves.toMatchObject({ status: 200, body: { accepted: true } });
      await vi.waitFor(() => expect(casualos.pushes).toHaveLength(1));
    });

    it("counts a push to someone without push on like any other, so the limits don't show who has it on", async () => {
      const target = relay({
        kindLimits: { "friend-request": { recipientPerHour: 1 } },
      });
      const cyKey = casualos.signIn("cy");
      await push(target, {
        requestId: casualos.request(ADA, "no-push-user").id,
      });
      await target.idle();

      await expect(
        push(
          target,
          { requestId: casualos.request("cy", "no-push-user").id },
          `Bearer ${cyKey}`
        )
      ).resolves.toMatchObject({
        status: 429,
        body: { error: "rate_limited" },
      });
    });

    it("limits how many pushes one sender can trigger in an hour", async () => {
      const target = relay({
        kindLimits: { "friend-request": { senderPerHour: 3 } },
      });
      const requests = [1, 2, 3, 4].map((n) => {
        const recipient = `friend-${n}`;
        casualos.turnOnPush(recipient);
        return casualos.request(ADA, recipient);
      });

      for (const request of requests.slice(0, 3)) {
        await expect(
          push(target, { requestId: request.id })
        ).resolves.toMatchObject({ status: 200 });
      }
      await target.idle();
      const callsBefore = casualos.calls.length;
      const limited = await push(target, { requestId: requests[3]!.id });

      expect(limited).toMatchObject({
        status: 429,
        body: { error: "rate_limited" },
      });
      expect(Number(limited.headers?.["retry-after"])).toBeGreaterThan(0);
      // Over the limit, the relay doesn't even look the request up.
      expect(casualos.calls).toHaveLength(callsBefore);

      clock.now = START + 60 * 60 * 1000 + 1;
      requests[3]!.createdAtMs = clock.now - 1000;
      await expect(
        push(target, { requestId: requests[3]!.id })
      ).resolves.toMatchObject({ status: 200, body: { accepted: true } });
    });

    it("holds the sender's limit for requests made at the same time", async () => {
      const target = relay({
        kindLimits: { "friend-request": { senderPerHour: 3 } },
      });

      const responses = await Promise.all(
        [1, 2, 3, 4, 5, 6].map((n) =>
          push(target, { requestId: `made-up-${n}` })
        )
      );

      expect(responses.map((r) => r.status).sort()).toEqual([
        404, 404, 404, 429, 429, 429,
      ]);
      expect(casualos.count("listSentSharedPermissions")).toBe(3);
    });

    it("counts lookups of requests that turn out not to exist", async () => {
      const target = relay({
        kindLimits: { "friend-request": { senderPerHour: 2 } },
      });
      await push(target, { requestId: "made-up-1" });
      await push(target, { requestId: "made-up-2" });

      await expect(
        push(target, { requestId: "made-up-3" })
      ).resolves.toMatchObject({ status: 429 });
    });

    it("doesn't count a forged key against the person it names", async () => {
      const target = relay({
        kindLimits: { "friend-request": { senderPerHour: 1 } },
      });
      const forged = `Bearer ${sessionKey(ADA, START + 60_000)}`;
      await push(target, { requestId: "sp-x" }, forged);
      await push(target, { requestId: "sp-y" }, forged);
      const request = casualos.request(ADA, BEN);

      await expect(
        push(target, { requestId: request.id })
      ).resolves.toMatchObject({ status: 200, body: { accepted: true } });
    });

    it("limits how many pushes one recipient can get in an hour", async () => {
      const { recipientPerHour } = DEFAULT_PUSH_KIND_LIMITS["friend-request"];
      const target = relay();
      const senders = Array.from({ length: recipientPerHour + 1 }, (_, i) => {
        const id = `s${i}`;
        return { key: casualos.signIn(id), request: casualos.request(id, BEN) };
      });

      const statuses: number[] = [];
      for (const { key, request } of senders) {
        statuses.push(
          (await push(target, { requestId: request.id }, `Bearer ${key}`))
            .status
        );
      }

      expect(statuses).toEqual([
        ...Array<number>(recipientPerHour).fill(200),
        429,
      ]);
      await target.idle();
      expect(casualos.pushes).toHaveLength(recipientPerHour);
    });

    it("pushes one sender's requests to the same person a few times a day", async () => {
      const { pairPerDay } = DEFAULT_PUSH_KIND_LIMITS["friend-request"];
      const target = relay();
      casualos.turnOnPush("cy");
      // Cancelling and asking again makes a new request each time.
      for (let i = 0; i < pairPerDay; i++) {
        const request = casualos.request(ADA, BEN);
        await expect(
          push(target, { requestId: request.id })
        ).resolves.toMatchObject({ status: 200 });
        request.status = "revoked";
        clock.now += 60_000;
      }

      const limited = await push(target, {
        requestId: casualos.request(ADA, BEN).id,
      });
      expect(limited).toMatchObject({
        status: 429,
        body: { error: "rate_limited" },
      });
      expect(Number(limited.headers?.["retry-after"])).toBeGreaterThan(
        23 * 60 * 60
      );

      await expect(
        push(target, { requestId: casualos.request(ADA, "cy").id })
      ).resolves.toMatchObject({ status: 200 });
      await target.idle();

      clock.now = START + 24 * 60 * 60 * 1000;
      await expect(
        push(target, { requestId: casualos.request(ADA, BEN).id })
      ).resolves.toMatchObject({ status: 200 });
      await target.idle();
      expect(casualos.pushes.map((p) => p.recordName)).toEqual([
        ...Array<string>(pairPerDay).fill(BEN),
        "cy",
        BEN,
      ]);
    });

    it("holds the daily limit for requests made at the same time", async () => {
      const target = relay({
        kindLimits: { "friend-request": { pairPerDay: 1 } },
      });
      const requests = [casualos.request(ADA, BEN), casualos.request(ADA, BEN)];

      const responses = await Promise.all(
        requests.map((request) => push(target, { requestId: request.id }))
      );

      expect(responses.map((r) => r.status).sort()).toEqual([200, 429]);
      await target.idle();
      expect(casualos.pushes).toHaveLength(1);
    });

    it("asks CasualOS about only so many senders at once", async () => {
      const target = relay({ limits: { lookupsAtOnce: 2 } });
      const release = casualos.hold("listSentSharedPermissions");
      const keys = ["u1", "u2", "u3", "u4"].map((id) => casualos.signIn(id));

      const answered: RelayResponse[] = [];
      const responses = keys.map((key) =>
        push(target, { requestId: "sp-x" }, `Bearer ${key}`).then(
          (response) => {
            answered.push(response);
            return response;
          }
        )
      );

      // The two past the cap are answered straight away, without CasualOS.
      const busy = {
        status: 503,
        body: { error: "busy" },
        headers: { "retry-after": "1" },
      };
      await vi.waitFor(() => expect(answered).toEqual([busy, busy]));
      expect(casualos.count("listSentSharedPermissions")).toBe(2);

      release();
      expect((await Promise.all(responses)).map((r) => r.status)).toEqual([
        404, 404, 503, 503,
      ]);
      await expect(
        push(target, { requestId: "sp-x" }, `Bearer ${keys[3]}`)
      ).resolves.toMatchObject({ status: 404 });
    });

    describe("a flood of forged keys", () => {
      const forgedKey = (n: number) =>
        `Bearer ${sessionKey(`forger-${n}`, START + 60 * 60 * 1000)}`;
      const flood = (target: NotificationsRelay, count: number, from = 0) =>
        Promise.all(
          Array.from({ length: count }, (_, i) =>
            push(target, { requestId: "sp-x" }, forgedKey(from + i))
          )
        );

      it("asks CasualOS about only so many of them a minute", async () => {
        const target = relay({ limits: { rejectedKeysPerMinute: 5 } });

        const responses = await flood(target, 20);

        expect(casualos.count("listSentSharedPermissions")).toBe(5);
        expect(responses.filter((r) => r.status === 401)).toHaveLength(5);
        expect(
          responses.filter(
            (r) =>
              r.status === 429 &&
              (r.body as { error: string }).error === "rate_limited"
          )
        ).toHaveLength(15);
        await flood(target, 5, 20);
        expect(casualos.count("listSentSharedPermissions")).toBe(5);
        expect(log.warn).toHaveBeenCalledWith(
          expect.stringContaining("many session keys")
        );

        clock.now += 60 * 1000;
        await expect(
          push(target, { requestId: "sp-x" }, forgedKey(99))
        ).resolves.toEqual({ status: 401, body: { error: "invalid_session" } });
        expect(casualos.count("listSentSharedPermissions")).toBe(6);
      });

      it("keeps letting through people whose keys CasualOS accepted lately", async () => {
        const target = relay({ limits: { rejectedKeysPerMinute: 5 } });
        casualos.turnOnPush("cy");
        await push(target, { requestId: casualos.request(ADA, BEN).id });

        await flood(target, 20);

        await expect(
          push(target, { requestId: casualos.request(ADA, "cy").id })
        ).resolves.toMatchObject({ status: 200, body: { accepted: true } });
        await target.idle();
        expect(casualos.pushes.map((p) => p.recordName)).toEqual([BEN, "cy"]);

        // Someone the relay hasn't seen waits for the flood to pass, and
        // costs CasualOS nothing meanwhile.
        const deeKey = casualos.signIn("dee");
        const deeRequest = casualos.request("dee", BEN);
        const callsBefore = casualos.calls.length;
        await expect(
          push(target, { requestId: deeRequest.id }, `Bearer ${deeKey}`)
        ).resolves.toMatchObject({
          status: 429,
          body: { error: "rate_limited" },
        });
        expect(casualos.calls).toHaveLength(callsBefore);

        clock.now += 60 * 1000;
        await expect(
          push(target, { requestId: deeRequest.id }, `Bearer ${deeKey}`)
        ).resolves.toMatchObject({ status: 200, body: { accepted: true } });
      });

      it("doesn't ask CasualOS about the same forged key again for a few minutes", async () => {
        const target = relay();

        for (let i = 0; i < 5; i++) {
          await expect(
            push(target, { requestId: `sp-${i}` }, forgedKey(0))
          ).resolves.toEqual({
            status: 401,
            body: { error: "invalid_session" },
          });
        }
        expect(casualos.count("listSentSharedPermissions")).toBe(1);

        clock.now += 5 * 60 * 1000;
        await push(target, { requestId: "sp-x" }, forgedKey(0));
        expect(casualos.count("listSentSharedPermissions")).toBe(2);
      });

      it("stops trusting a key once CasualOS turns it down", async () => {
        const target = relay();
        await push(target, { requestId: casualos.request(ADA, BEN).id });
        await target.idle();
        casualos.signOut(adaKey);
        const callsBefore = casualos.calls.length;

        for (let i = 0; i < 3; i++) {
          await expect(push(target, { requestId: `sp-${i}` })).resolves.toEqual(
            {
              status: 401,
              body: { error: "invalid_session" },
            }
          );
        }
        expect(
          casualos.calls
            .slice(callsBefore)
            .filter((c) => c.procedure === "listSentSharedPermissions")
        ).toHaveLength(1);
      });
    });

    it("answers a failed lookup without passing on what CasualOS said", async () => {
      casualos.overrides.set("listSentSharedPermissions", () =>
        casualos.failure("server_error")
      );
      const request = casualos.request(ADA, BEN);

      const response = await push(relay(), { requestId: request.id });

      expect(response).toEqual({
        status: 502,
        body: { error: "upstream_error" },
      });
      expect(JSON.stringify(response)).not.toContain("secret upstream detail");
      expect(log.warn).toHaveBeenCalledWith(
        expect.stringContaining("server_error")
      );
    });

    describe("the notifier's session", () => {
      const pushAndWait = async (target: NotificationsRelay, to = BEN) => {
        await push(target, { requestId: casualos.request(ADA, to).id });
        await target.idle();
      };

      it("is used again while it has a while left, then replaced", async () => {
        const target = relay();
        casualos.turnOnPush("cy");
        casualos.turnOnPush("dee");

        await pushAndWait(target);
        clock.now += HOUR / 2;
        await pushAndWait(target, "cy");
        expect(casualos.count("issueServiceAccountSession")).toBe(1);

        // Just short of the end, where a push could outlive it.
        clock.now += HOUR / 2 - 60 * 1000;
        await pushAndWait(target, "dee");
        expect(casualos.count("issueServiceAccountSession")).toBe(2);
        expect(casualos.pushes).toHaveLength(3);
      });

      it("is asked for once by pushes sent at the same time", async () => {
        const target = relay();
        casualos.turnOnPush("cy");
        const release = casualos.hold("issueServiceAccountSession");

        await push(target, { requestId: casualos.request(ADA, BEN).id });
        await push(target, { requestId: casualos.request(ADA, "cy").id });
        release();
        await target.idle();

        expect(casualos.pushes).toHaveLength(2);
        expect(casualos.count("issueServiceAccountSession")).toBe(1);
      });

      it("is replaced when CasualOS ended it early, and the push still goes", async () => {
        const target = relay();
        await target.signIn();
        casualos.revokeNotifier();

        await pushAndWait(target);

        expect(casualos.pushes).toHaveLength(1);
        expect(log.error).not.toHaveBeenCalled();
      });

      it("isn't asked for over and over when CasualOS keeps refusing it", async () => {
        const target = relay();
        casualos.overrides.set("sendNotification", () =>
          casualos.failure("session_expired")
        );

        await pushAndWait(target);

        expect(casualos.count("issueServiceAccountSession")).toBe(2);
        expect(log.error).toHaveBeenCalledExactlyOnceWith(
          expect.stringContaining("session_expired")
        );
      });

      it("can be had after a failure, and the same request then pushed", async () => {
        const target = relay();
        const request = casualos.request(ADA, BEN);
        casualos.overrides.set("issueServiceAccountSession", () =>
          casualos.failure("server_error")
        );

        await push(target, { requestId: request.id });
        await target.idle();
        expect(casualos.pushes).toEqual([]);
        expect(log.error).toHaveBeenCalledExactlyOnceWith(
          expect.stringContaining("server_error")
        );

        casualos.overrides.delete("issueServiceAccountSession");
        await push(target, { requestId: request.id });
        await target.idle();
        expect(casualos.pushes).toHaveLength(1);
      });

      it("is got at startup, and a refusal is logged then", async () => {
        await relay().signIn();
        expect(log.error).not.toHaveBeenCalled();

        await relay({
          config: readNotificationsConfig({
            ...NOTIFIER_ENV,
            NOTIFIER_SERVICE_KEY_ID: "a-key-casualos-does-not-have",
          }),
        }).signIn();
        expect(log.error).toHaveBeenCalledExactlyOnceWith(
          expect.stringContaining("invalid_signature")
        );
      });

      it("isn't asked for when the relay is off", async () => {
        await relay({ config: RELAY_OFF }).signIn();
        expect(casualos.calls).toEqual([]);
      });
    });

    it("logs when CasualOS can't be reached for the send", async () => {
      const target = relay();
      casualos.overrides.set("sendNotification", () => {
        throw new TypeError("fetch failed");
      });
      const request = casualos.request(ADA, BEN);

      await expect(push(target, { requestId: request.id })).resolves.toEqual({
        status: 200,
        body: { accepted: true },
      });
      await target.idle();
      expect(log.error).toHaveBeenCalledWith(
        expect.stringContaining("network_error")
      );
    });

    it("answers when CasualOS can't be reached at all", async () => {
      const unreachable = vi.fn(async () => {
        throw new TypeError("fetch failed");
      });
      const request = casualos.request(ADA, BEN);

      await expect(
        push(relay({ fetch: unreachable as unknown as typeof fetch }), {
          requestId: request.id,
        })
      ).resolves.toEqual({ status: 502, body: { error: "upstream_error" } });
    });

    it("answers when CasualOS sends something that isn't a result", async () => {
      const broken = vi.fn(
        async () => new Response("<html>bad gateway</html>", { status: 502 })
      );
      const request = casualos.request(ADA, BEN);

      await expect(
        push(relay({ fetch: broken as unknown as typeof fetch }), {
          requestId: request.id,
        })
      ).resolves.toEqual({ status: 502, body: { error: "upstream_error" } });
    });

    it("only answers POST", async () => {
      await expect(
        relay().handle({
          method: "GET",
          pathname: FRIEND_REQUEST_PUSH_PATH,
          authorization: undefined,
          body: null,
        })
      ).resolves.toMatchObject({ status: 405, headers: { allow: "POST" } });
    });
  });
});

describe("serveNotificationsApi", () => {
  let server: Server;
  let base: string;
  let fallthrough: string[];

  beforeEach(async () => {
    const clock = { now: Date.now() };
    const casualos = fakeCasualOS(clock);
    const relay = createNotificationsRelay({
      config: RELAY_ON,
      fetch: casualos.fetch,
      log: fakeLog(),
    });
    fallthrough = [];
    server = createServer((req, res) => {
      const { pathname } = new URL(req.url ?? "/", "http://localhost");
      void serveNotificationsApi(relay, req, res, pathname).then((handled) => {
        if (!handled) {
          fallthrough.push(pathname);
          res.writeHead(200, { "content-type": "text/html" });
          res.end("<html>page</html>");
        }
      });
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("answers the config as uncached JSON", async () => {
    const response = await fetch(`${base}${NOTIFICATIONS_CONFIG_PATH}`);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({
      push: { notifierUserId: NOTIFIER, addresses: ["friend-requests"] },
    });
  });

  it("reads a JSON body and passes on the Authorization header", async () => {
    const response = await fetch(`${base}${FRIEND_REQUEST_PUSH_PATH}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer nonsense",
      },
      body: JSON.stringify({ requestId: "sp-1" }),
    });

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({
      error: "invalid_session",
    });
  });

  it("refuses a body over the size limit", async () => {
    const response = await fetch(`${base}${FRIEND_REQUEST_PUSH_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ requestId: "x".repeat(MAX_BODY_BYTES) }),
    });

    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toEqual({
      error: "body_too_large",
    });
  });

  describe("calls from the iOS and Android apps", () => {
    const preflight = (origin: string) =>
      fetch(`${base}${FRIEND_REQUEST_PUSH_PATH}`, {
        method: "OPTIONS",
        headers: {
          origin,
          "access-control-request-method": "POST",
          "access-control-request-headers": "authorization,content-type",
        },
      });

    it.each(["capacitor://localhost", "https://localhost"])(
      "lets %s send a friend request push",
      async (origin) => {
        const response = await preflight(origin);

        expect(response.status).toBe(204);
        expect(response.headers.get("access-control-allow-origin")).toBe(
          origin
        );
        expect(response.headers.get("access-control-allow-methods")).toContain(
          "POST"
        );
        expect(
          response.headers.get("access-control-allow-headers")?.toLowerCase()
        ).toBe("authorization, content-type");
      }
    );

    it("lets the app read the relay's answer", async () => {
      const response = await fetch(`${base}${FRIEND_REQUEST_PUSH_PATH}`, {
        method: "POST",
        headers: {
          origin: "capacitor://localhost",
          "content-type": "application/json",
          authorization: "Bearer nonsense",
        },
        body: JSON.stringify({ requestId: "sp-1" }),
      });

      expect(response.status).toBe(401);
      expect(response.headers.get("access-control-allow-origin")).toBe(
        "capacitor://localhost"
      );
    });

    // Other sites' pages can't call it from a browser; the website calls it
    // from its own origin and needs no CORS at all.
    it("allows no other origin", async () => {
      const preflightResponse = await preflight("https://example.com");
      const config = await fetch(`${base}${NOTIFICATIONS_CONFIG_PATH}`, {
        headers: { origin: "https://example.com" },
      });

      expect(
        preflightResponse.headers.get("access-control-allow-origin")
      ).toBeNull();
      expect(
        preflightResponse.headers.get("access-control-allow-methods")
      ).toBeNull();
      expect(config.headers.get("access-control-allow-origin")).toBeNull();
    });
  });

  it("leaves every other path to the rest of the server", async () => {
    const response = await fetch(`${base}/api/notifications/other`);

    expect(await response.text()).toBe("<html>page</html>");
    expect(fallthrough).toEqual(["/api/notifications/other"]);
  });
});
