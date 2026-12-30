import { generateKeyPairSync, verify, type KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { gunzipSync, gzipSync } from "node:zlib";
import { LibraryWriter } from "../../../workers/content-import/src/libraryWriter";
import { handleQueueBatch } from "../../../workers/content-import/src/consumer";
import type { WorkerDeps } from "../../../workers/content-import/src/deps";
import type {
  D1Database,
  D1PreparedStatement,
  D1Result,
  Env,
  ImportMessage,
  QueueMessage,
} from "../../../workers/content-import/src/platform";

const MIGRATIONS = path.resolve(
  __dirname,
  "../../../workers/content-import/migrations"
);

/** D1, backed by a real in-memory SQLite database with the worker's migrations applied. */
export function createTestD1(): D1Database & { sqlite: DatabaseSync } {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of [
    "0001_import_jobs.sql",
    "0002_site_imports.sql",
    "0003_index_blocks.sql",
    "0004_link_dispatch.sql",
    "0005_feeds.sql",
    "0006_feed_audience.sql",
    "0007_service_accounts.sql",
    "0008_samples.sql",
    "0009_showcases.sql",
    "0010_showcase_playlist.sql",
    "0011_showcase_contact_user.sql",
    "0012_sample_removing.sql",
    "0013_showcase_contact_signature.sql",
    "0014_showcase_note_heading.sql",
    "0015_showcase_reading_plan.sql",
  ]) {
    sqlite.exec(readFileSync(path.join(MIGRATIONS, file), "utf-8"));
  }
  type Bindable = string | number | null;
  const statement = (sql: string, params: Bindable[]): D1PreparedStatement => ({
    bind: (...values) => statement(sql, values as Bindable[]),
    first: async <T>() =>
      ((sqlite.prepare(sql).get(...params) as T | undefined) ??
        null) as T | null,
    all: async <T>(): Promise<D1Result<T>> => {
      const results = sqlite.prepare(sql).all(...params) as T[];
      return { results, meta: { changes: results.length } };
    },
    run: async (): Promise<D1Result> => {
      const result = sqlite.prepare(sql).run(...params);
      return { results: [], meta: { changes: Number(result.changes) } };
    },
  });
  return {
    sqlite,
    prepare: (sql) => statement(sql, []),
    // D1 runs a batch as one transaction.
    batch: async (statements) => {
      sqlite.exec("BEGIN");
      try {
        const results: D1Result[] = [];
        for (const s of statements) {
          results.push(await s.run());
        }
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

interface StoredEntry {
  data: unknown;
  markers: string[];
}

export function sessionKeyFor(userId: string, sessionId = "session-1"): string {
  const b64 = (value: string) => Buffer.from(value).toString("base64");
  return `vSK1.${b64(userId)}.${b64(sessionId)}.${b64("secret")}.${b64("Infinity")}`;
}

/**
 * CasualOS's records API, in memory: who owns which record, which sessions
 * are live, and the data in each record, answering the same procedure calls
 * the worker makes. Records it shares with a browser-side fake can be passed
 * in, so both sides see the same data.
 *
 * A record's owner can be a studio, whose members may change it. With
 * `serviceKey`, it makes service accounts and hour-long sessions for them
 * for requests signed with that key, checked as CasualOS's
 * `ServiceAccountController` does (casual-simulation/casualos#940); without
 * one, it doesn't know those procedures, like a server not set up for them.
 */
export function createFakeCasualOS(
  options: {
    records?: Map<string, Map<string, StoredEntry>>;
    serviceKey?: ServiceKeyConfig;
  } = {}
) {
  const records =
    options.records ?? new Map<string, Map<string, StoredEntry>>();
  const owners = new Map<string, string>();
  /** Studio id → member user id → role. */
  const studios = new Map<string, Map<string, "admin" | "member">>();
  /** User ids of the service accounts made. */
  const serviceAccounts: string[] = [];
  const sessions = new Map<
    string,
    { userId: string; live: boolean; expiresAt?: number }
  >();
  /** The server's clock; the test worker sets it to its own. */
  const time = { now: () => Date.now() };
  const serviceKey = options.serviceKey
    ? { ...options.serviceKey, removed: false }
    : null;
  let serviceSessions = 0;
  /** CasualOS's preview of each link, or the error code it answers with. */
  const previews = new Map<string, Record<string, unknown> | string>();
  /** Procedure name → error code to answer the next N calls with. */
  const failures = new Map<string, { code: string; times: number }>();
  /** Every call, with the session key it carried (null for signed calls). */
  const calls: {
    procedure: string;
    input: Record<string, unknown>;
    sessionKey: string | null;
  }[] = [];
  /** Request ids signed calls have used, refused when sent again. */
  const usedRequestIds = new Set<string>();
  const allowedOrigins = new Set([APP_ORIGIN]);
  const PAGE_SIZE = 2;
  /** The code every emailed sign-in accepts. */
  const LOGIN_CODE = "123456";
  /** Email address → user id, for accounts made by signing in. */
  const users = new Map<string, string>();
  /** Sign-in codes sent: request id → who it's for, and whether it was used. */
  const loginRequests = new Map<
    string,
    { userId: string; email: string; used: boolean }
  >();

  const signIn = (userId: string, sessionId?: string) => {
    const key = sessionKeyFor(userId, sessionId);
    sessions.set(key, { userId, live: true });
    return key;
  };

  const createRecord = (recordName: string, ownerId: string) => {
    owners.set(recordName, ownerId);
    if (!records.has(recordName)) {
      records.set(recordName, new Map());
    }
  };

  const fail = (errorCode: string) => ({
    success: false,
    errorCode,
    errorMessage: errorCode,
  });

  const answer = (
    procedure: string,
    input: Record<string, unknown>,
    sessionKey: string | null
  ): unknown => {
    const session = sessionKey ? sessions.get(sessionKey) : undefined;
    if (sessionKey && !session) {
      return fail("invalid_key");
    }
    if (
      session &&
      (!session.live ||
        (session.expiresAt !== undefined && time.now() >= session.expiresAt))
    ) {
      return fail("session_expired");
    }
    const user = session?.userId ?? null;
    const canWrite = (record: string) => {
      const owner = owners.get(record);
      return (
        !!user && (owner === user || !!(owner && studios.get(owner)?.has(user)))
      );
    };

    switch (procedure) {
      case "getUserInfo":
        return user && user === input.userId
          ? {
              success: true,
              userId: user,
              email:
                [...users].find(([, id]) => id === user)?.[0] ??
                `${user}@example.org`,
            }
          : fail(user ? "not_authorized" : "not_logged_in");
      case "requestLogin": {
        const email = String(input.address);
        let userId = users.get(email);
        if (!userId) {
          userId = `user-${users.size + 1}`;
          users.set(email, userId);
        }
        const requestId = `login-${loginRequests.size + 1}`;
        loginRequests.set(requestId, { userId, email, used: false });
        return {
          success: true,
          userId,
          requestId,
          address: email,
          addressType: "email",
          expireTimeMs: time.now() + 10 * 60 * 1000,
        };
      }
      case "completeLogin": {
        const request = loginRequests.get(String(input.requestId));
        if (!request || request.used || request.userId !== input.userId) {
          return fail("invalid_request");
        }
        if (input.code !== LOGIN_CODE) {
          return fail("invalid_code");
        }
        request.used = true;
        return {
          success: true,
          userId: request.userId,
          sessionKey: signIn(request.userId, `login-${input.requestId}`),
          connectionKey: "connection",
          expireTimeMs: time.now() + 14 * 24 * 60 * 60 * 1000,
        };
      }
      case "getData": {
        const entry = records
          .get(String(input.recordName))
          ?.get(String(input.address));
        if (!entry) {
          return fail("data_not_found");
        }
        const isPublic = entry.markers.some((m) => m.startsWith("publicRead:"));
        if (!isPublic && !canWrite(String(input.recordName))) {
          return fail("not_authorized");
        }
        return { success: true, data: structuredClone(entry.data) };
      }
      case "recordData": {
        const record = String(input.recordKey);
        if (!records.has(record)) {
          return fail("record_not_found");
        }
        if (!canWrite(record)) {
          return fail("not_authorized");
        }
        records.get(record)!.set(String(input.address), {
          data: structuredClone(input.data),
          markers: (input.markers as string[] | undefined) ?? [],
        });
        return { success: true, recordName: record, address: input.address };
      }
      case "eraseData": {
        const record = String(input.recordKey);
        if (!canWrite(record)) {
          return fail("not_authorized");
        }
        return records.get(record)?.delete(String(input.address))
          ? { success: true }
          : fail("data_not_found");
      }
      case "listData": {
        const record = String(input.recordName);
        const marker = String(input.marker);
        if (!marker.startsWith("publicRead:") && !canWrite(record)) {
          return fail("not_authorized");
        }
        const matching = [...(records.get(record)?.entries() ?? [])]
          .filter(([, entry]) => entry.markers.includes(marker))
          .map(([address, entry]) => ({
            address,
            data: structuredClone(entry.data),
          }))
          .sort((a, b) => a.address.localeCompare(b.address));
        const after = input.address ? String(input.address) : null;
        const rest = after
          ? matching.filter((i) => i.address > after)
          : matching;
        return {
          success: true,
          items: rest.slice(0, PAGE_SIZE),
          totalCount: matching.length,
        };
      }
      case "listStudioMembers": {
        const members = studios.get(String(input.studioId));
        if (!user) {
          return fail("not_logged_in");
        }
        if (!members?.has(user)) {
          return fail("not_authorized");
        }
        return {
          success: true,
          members: [...members].map(([userId, role]) => ({
            userId,
            role,
            studioId: input.studioId,
          })),
        };
      }
      case "listRecords": {
        const studioId = String(input.studioId ?? "");
        if (!user) {
          return fail("not_logged_in");
        }
        if (!studios.get(studioId)?.has(user)) {
          return fail("not_authorized");
        }
        return {
          success: true,
          records: [...owners]
            .filter(([, owner]) => owner === studioId)
            .map(([name]) => ({ name, ownerId: null, studioId })),
        };
      }
      case "addStudioMember": {
        const members = studios.get(String(input.studioId));
        if (!user) {
          return fail("not_logged_in");
        }
        if (members?.get(user) !== "admin") {
          return fail("not_authorized");
        }
        members.set(
          String(input.addedUserId),
          input.role as "admin" | "member"
        );
        return { success: true };
      }
      case "removeStudioMember": {
        const members = studios.get(String(input.studioId));
        if (!user) {
          return fail("not_logged_in");
        }
        if (members?.get(user) !== "admin" || input.removedUserId === user) {
          return fail("not_authorized");
        }
        members.delete(String(input.removedUserId));
        return { success: true };
      }
      case "getLinkPreview": {
        const preview = previews.get(String(input.url));
        if (typeof preview === "string") {
          return fail(preview);
        }
        return {
          success: true,
          ...(preview ?? { title: `Title of ${String(input.url)}` }),
        };
      }
      default:
        return fail("unacceptable_request");
    }
  };

  /** The two signed procedures, answered as CasualOS answers them. */
  const signedProcedure = (
    procedure: string,
    input: Record<string, unknown>,
    rawBody: string,
    headers: Headers
  ): unknown => {
    if (!serviceKey) {
      return fail("unacceptable_request");
    }
    const keyId = headers.get("X-CasualOS-Key-Id");
    const timestamp = headers.get("X-CasualOS-Timestamp") ?? "";
    const signature = headers.get("X-CasualOS-Signature") ?? "";
    if (keyId !== serviceKey.keyId || serviceKey.removed) {
      return fail("invalid_signature");
    }
    if (Math.abs(time.now() - Number(timestamp)) > 5 * 60 * 1000) {
      return fail("request_expired");
    }
    const message = Buffer.from(
      [
        "casualos-service-request-v1",
        serviceKey.audience,
        keyId,
        procedure,
        timestamp,
        rawBody,
      ].join("\n")
    );
    if (
      !signature.startsWith("vS1.") ||
      !verify(
        null,
        message,
        serviceKey.publicKey,
        Buffer.from(signature.slice(4), "base64")
      )
    ) {
      return fail("invalid_signature");
    }
    const requestId = String(input.requestId ?? "");
    if (!requestId || usedRequestIds.has(requestId)) {
      return fail("request_replayed");
    }
    usedRequestIds.add(requestId);
    if (procedure === "createServiceAccount") {
      const userId = `service-${serviceAccounts.length + 1}`;
      serviceAccounts.push(userId);
      return { success: true, userId };
    }
    const userId = String(input.userId);
    if (!serviceAccounts.includes(userId)) {
      return fail("not_authorized");
    }
    const expiresAt = time.now() + 60 * 60 * 1000;
    const key = sessionKeyFor(userId, `service-${++serviceSessions}`);
    sessions.set(key, { userId, live: true, expiresAt });
    return {
      success: true,
      userId,
      sessionKey: key,
      connectionKey: "connection",
      expireTimeMs: expiresAt,
    };
  };

  const fetchImpl: typeof fetch = async (url, init) => {
    const target = String(url);
    if (!target.endsWith("/api/v3/callProcedure")) {
      throw new Error(`Unexpected request to ${target}`);
    }
    const headers = new Headers(init?.headers);
    // Like the real server: calls must come from one of its allowed origins.
    if (!allowedOrigins.has(headers.get("Origin") ?? "")) {
      return Response.json(fail("invalid_origin"), { status: 403 });
    }
    const auth = headers.get("Authorization");
    const body = JSON.parse(String(init?.body)) as {
      procedure: string;
      input: Record<string, unknown>;
    };
    const sessionKey = auth ? auth.replace(/^Bearer /, "") : null;
    calls.push({ ...body, sessionKey });
    const failure = failures.get(body.procedure);
    if (failure && failure.times > 0) {
      failure.times--;
      return Response.json(fail(failure.code));
    }
    if (
      body.procedure === "createServiceAccount" ||
      body.procedure === "issueServiceAccountSession"
    ) {
      return Response.json(
        signedProcedure(body.procedure, body.input, String(init?.body), headers)
      );
    }
    return Response.json(answer(body.procedure, body.input, sessionKey));
  };

  return {
    records,
    sessions,
    studios,
    users,
    loginRequests,
    LOGIN_CODE,
    serviceAccounts,
    time,
    /**
     * Takes the service key out of the server's config: signed requests
     * fail, and sessions already given under it stop working.
     */
    removeServiceKey: () => {
      if (serviceKey) {
        serviceKey.removed = true;
      }
      for (const [key, session] of sessions) {
        if (session.expiresAt !== undefined) {
          sessions.delete(key);
        }
      }
    },
    /** Ends every session a user holds, as revoking them in CasualOS does. */
    endSessionsOf: (userId: string) => {
      for (const session of sessions.values()) {
        if (session.userId === userId) {
          session.live = false;
        }
      }
    },
    /** A studio, with its members. */
    createStudio: (
      studioId: string,
      members: Record<string, "admin" | "member">
    ) => {
      studios.set(studioId, new Map(Object.entries(members)));
    },
    previews,
    allowedOrigins,
    failures,
    calls,
    signIn,
    createRecord,
    fetch: fetchImpl,
    /** The session ends, as when the owner signs out elsewhere. */
    endSession: (key: string) => {
      const session = sessions.get(key);
      if (session) {
        session.live = false;
      }
    },
  };
}

export type FakeCasualOS = ReturnType<typeof createFakeCasualOS>;

/** A service key as CasualOS's config holds it: only the public half. */
export interface ServiceKeyConfig {
  keyId: string;
  audience: string;
  publicKey: KeyObject;
}

/**
 * A new service key: what CasualOS holds, and the private key in the form
 * the worker's `SERVICE_PRIVATE_KEY` takes (base64 of the 32-byte seed).
 */
export function createServiceKey(keyId = "seed-bible-test") {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const seed = Buffer.from(
    privateKey.export({ format: "jwk" }).d!,
    "base64url"
  ).toString("base64");
  return {
    keyId,
    privateKey: seed,
    config: {
      keyId,
      // The worker's default: the origin of CASUALOS_ENDPOINT.
      audience: "https://casualos.test",
      publicKey,
    } satisfies ServiceKeyConfig,
  };
}

const SECRET = Buffer.alloc(32, 7).toString("base64");
export const APP_ORIGIN = "https://app.test";
const MAX_RETRIES = 5;

/**
 * The worker with its bindings: D1 on SQLite, a queue that delivers
 * when told to (applying Cloudflare's delays, retry and dead-letter rules),
 * and one LibraryWriter per library.
 */
export function createTestWorker(
  casualos: FakeCasualOS,
  commonCrawl: FakeCommonCrawl = createFakeCommonCrawl(),
  youtube: FakeYouTube = createFakeYouTube()
) {
  const clock = { now: 1_800_000_000_000 };
  casualos.time.now = () => clock.now;
  /** Every outside request the worker made, by host. */
  const requests: { host: string; url: string; at: number }[] = [];
  /**
   * Other websites (feeds), by address: each answers what its function
   * returns for the request. Addresses not listed are unreachable.
   */
  const web = new Map<string, (init?: RequestInit) => Response>();
  const deps: WorkerDeps = {
    fetch: async (input, init) => {
      const url = new URL(String(input));
      requests.push({ host: url.hostname, url: url.toString(), at: clock.now });
      if (url.hostname.endsWith(".web.test")) {
        const page = web.get(url.toString());
        if (!page) {
          throw new TypeError("fetch failed");
        }
        return page(init);
      }
      if (url.hostname === "www.googleapis.com") {
        return youtube.fetch(url);
      }
      return url.hostname.endsWith("commoncrawl.org")
        ? commonCrawl.fetch(url, init)
        : casualos.fetch(input, init);
    },
    now: () => clock.now,
  };
  const db = createTestD1();
  /** `at`: the clock time a message's delay ends and it can be delivered. */
  const pending: { body: ImportMessage; attempts: number; at: number }[] = [];
  const deadLetters: { body: ImportMessage; attempts: number; at: number }[] =
    [];
  const sent: ImportMessage[] = [];
  /** How many of the next sends the queue refuses, as if it were down. */
  const queue = { failSends: 0 };
  const refuseIfDown = () => {
    if (queue.failSends > 0) {
      queue.failSends--;
      throw new Error("Queue unavailable");
    }
  };
  const writers = new Map<string, LibraryWriter>();

  const env: Env = {
    DB: db,
    IMPORT_QUEUE: {
      send: async (body, options) => {
        refuseIfDown();
        sent.push(body);
        pending.push({
          body,
          attempts: 1,
          at: clock.now + (options?.delaySeconds ?? 0) * 1000,
        });
      },
      sendBatch: async (messages) => {
        refuseIfDown();
        for (const message of messages) {
          sent.push(message.body);
          pending.push({
            body: message.body,
            attempts: 1,
            at: clock.now + (message.delaySeconds ?? 0) * 1000,
          });
        }
      },
    },
    LIBRARY_WRITER: {
      idFromName: (name) => name,
      get: (id) => {
        const name = String(id);
        if (!writers.has(name)) {
          writers.set(name, new LibraryWriter(null, env, deps));
        }
        return writers.get(name)!;
      },
    },
    CASUALOS_ENDPOINT: "https://casualos.test",
    CASUALOS_ORIGIN: APP_ORIGIN,
    ALLOWED_ORIGINS: APP_ORIGIN,
    SESSION_KEY_SECRET: SECRET,
    YOUTUBE_API_KEY: YOUTUBE_KEY,
    DEAD_LETTER_QUEUE: "dlq",
  };

  /**
   * Delivers everything queued (and anything re-queued), batch by batch,
   * until the queue is empty. When every message left is delayed, the clock
   * moves on to the first one's delivery time, as time would pass.
   */
  const drain = async (options: { batchSize?: number } = {}) => {
    const batchSize = options.batchSize ?? 10;
    const takeReady = (source: typeof pending) => {
      const ready = source.filter((entry) => entry.at <= clock.now);
      const taken = ready.slice(0, batchSize);
      for (const entry of taken) {
        source.splice(source.indexOf(entry), 1);
      }
      return taken;
    };
    for (
      let round = 0;
      round < 1000 && (pending.length || deadLetters.length);
      round++
    ) {
      let fromDeadLetters = false;
      let taken = takeReady(pending);
      if (taken.length === 0) {
        taken = takeReady(deadLetters);
        fromDeadLetters = taken.length > 0;
      }
      if (taken.length === 0) {
        clock.now = Math.min(
          ...[...pending, ...deadLetters].map((entry) => entry.at)
        );
        continue;
      }
      const messages = taken.map(
        (entry): QueueMessage<ImportMessage> => ({
          body: entry.body,
          attempts: entry.attempts,
          ack: () => undefined,
          retry: (options) => {
            const next = {
              body: entry.body,
              attempts: entry.attempts + 1,
              at: clock.now + (options?.delaySeconds ?? 0) * 1000,
            };
            if (entry.attempts >= MAX_RETRIES) {
              deadLetters.push({ ...next, at: clock.now });
            } else {
              pending.push(next);
            }
          },
        })
      );
      await handleQueueBatch(
        {
          queue: fromDeadLetters ? "dlq" : "seed-bible-content-import",
          messages,
        },
        env,
        deps
      );
    }
  };

  return {
    env,
    deps,
    db,
    clock,
    sent,
    queue,
    pending,
    drain,
    requests,
    commonCrawl,
    youtube,
    web,
  };
}

export type TestWorker = ReturnType<typeof createTestWorker>;

const YOUTUBE_KEY = "youtube-key";

interface FakePlaylistItem {
  videoId: string;
  title: string;
  description?: string;
  /** Absent for a private or deleted video, as YouTube lists them. */
  channel?: string;
  privacy?: string;
  /** The video's `defaultAudioLanguage`: the language spoken in it. */
  audioLanguage?: string;
  /** The video's `defaultLanguage`: the language of its title and description. */
  language?: string;
  /** The video's `contentDetails.duration`, like `PT8M5S`. */
  duration?: string;
}

/**
 * The YouTube Data API's `playlists` and `playlistItems` endpoints, in
 * memory, paging items as the real API does.
 */
export function createFakeYouTube() {
  const playlists = new Map<
    string,
    {
      title: string;
      channel: string;
      items: FakePlaylistItem[];
      /** The playlist's `defaultLanguage`. */
      language?: string;
    }
  >();
  const pageSize = { value: 50 };
  /**
   * How YouTube fails: `reason` answers that error (403) to every request
   * for items from `fromItem` on, as when the quota runs out partway;
   * `offline` makes every request fail to connect.
   */
  const failure: {
    reason?: string;
    fromItem?: number;
    offline?: boolean;
    /** Refuse only the `videos` endpoint, which gives the videos' languages and lengths. */
    videos?: boolean;
  } = {};
  /** Item pages requested, by where each started. */
  const pagesServed: number[] = [];
  /** The video ids each `videos` request asked about. */
  const videoLookups: string[][] = [];
  const json = (body: unknown, status = 200) => Response.json(body, { status });
  const notFound = () =>
    json(
      {
        error: {
          code: 404,
          errors: [{ reason: "playlistNotFound" }],
        },
      },
      404
    );

  const fetchImpl = async (url: URL): Promise<Response> => {
    if (failure.offline) {
      throw new TypeError("fetch failed");
    }
    if (url.searchParams.get("key") !== YOUTUBE_KEY) {
      return json(
        { error: { code: 400, errors: [{ reason: "badRequest" }] } },
        400
      );
    }
    if (url.pathname === "/youtube/v3/playlists") {
      const playlist = playlists.get(url.searchParams.get("id") ?? "");
      return json({
        items: playlist
          ? [
              {
                snippet: {
                  title: playlist.title,
                  description: "",
                  channelTitle: playlist.channel,
                  ...(playlist.language
                    ? { defaultLanguage: playlist.language }
                    : {}),
                },
              },
            ]
          : [],
      });
    }
    if (url.pathname === "/youtube/v3/playlistItems") {
      const playlist = playlists.get(url.searchParams.get("playlistId") ?? "");
      if (!playlist) {
        return notFound();
      }
      const size = Math.min(
        Number(url.searchParams.get("maxResults") ?? 5),
        pageSize.value
      );
      const start = Number(url.searchParams.get("pageToken") ?? 0);
      if (failure.reason && start >= (failure.fromItem ?? 0)) {
        return json(
          { error: { code: 403, errors: [{ reason: failure.reason }] } },
          403
        );
      }
      pagesServed.push(start);
      const page = playlist.items.slice(start, start + size);
      return json({
        items: page.map((item, i) => ({
          snippet: {
            title: item.title,
            description: item.description ?? "",
            position: start + i,
            ...(item.channel ? { videoOwnerChannelTitle: item.channel } : {}),
            thumbnails: {
              high: { url: `https://i.ytimg.com/vi/${item.videoId}/hq.jpg` },
            },
            resourceId: { kind: "youtube#video", videoId: item.videoId },
          },
          status: { privacyStatus: item.privacy ?? "public" },
        })),
        ...(start + size < playlist.items.length
          ? { nextPageToken: String(start + size) }
          : {}),
      });
    }
    if (url.pathname === "/youtube/v3/videos") {
      if (failure.videos) {
        return json(
          { error: { code: 403, errors: [{ reason: "quotaExceeded" }] } },
          403
        );
      }
      const ids = (url.searchParams.get("id") ?? "").split(",");
      // As the real API does, only the parts asked for come back.
      const parts = (url.searchParams.get("part") ?? "").split(",");
      videoLookups.push(ids);
      const videos = [...playlists.values()].flatMap((p) => p.items);
      return json({
        items: ids.flatMap((id) => {
          const video = videos.find((v) => v.videoId === id);
          return video
            ? [
                {
                  id,
                  snippet: {
                    ...(video.audioLanguage
                      ? { defaultAudioLanguage: video.audioLanguage }
                      : {}),
                    ...(video.language
                      ? { defaultLanguage: video.language }
                      : {}),
                  },
                  ...(video.duration && parts.includes("contentDetails")
                    ? { contentDetails: { duration: video.duration } }
                    : {}),
                },
              ]
            : [];
        }),
      });
    }
    return json({}, 404);
  };

  return {
    playlists,
    pageSize,
    failure,
    pagesServed,
    videoLookups,
    fetch: fetchImpl,
  };
}

export type FakeYouTube = ReturnType<typeof createFakeYouTube>;

/** One saved page in the fake archive's index. */
interface FakeCapture {
  url: string;
  timestamp: string;
  status?: string;
  mime?: string;
  digest?: string;
  /** What Common Crawl detected the text's languages to be, e.g. `"spa,eng"`. */
  languages?: string;
  filename: string;
  offset: number;
  length: number;
}

/** A WARC response record for a page, gzipped as Common Crawl stores each record. */
export function warcRecord(
  url: string,
  html: string | Uint8Array,
  options: { contentType?: string } = {}
): Uint8Array {
  const body = typeof html === "string" ? Buffer.from(html, "utf-8") : html;
  const http = Buffer.concat([
    Buffer.from(
      `HTTP/1.1 200 OK\r\nContent-Type: ${options.contentType ?? "text/html; charset=UTF-8"}\r\nContent-Length: ${body.length}\r\n\r\n`,
      "latin1"
    ),
    body,
  ]);
  const warc = Buffer.concat([
    Buffer.from(
      `WARC/1.0\r\nWARC-Type: response\r\nWARC-Target-URI: ${url}\r\nContent-Type: application/http; msgtype=response\r\nContent-Length: ${http.length}\r\n\r\n`,
      "latin1"
    ),
    http,
    Buffer.from("\r\n\r\n", "latin1"),
  ]);
  return gzipSync(warc);
}

/** A page's SURT key, as Common Crawl writes its index: `org,example)/path?q`. */
function surtKey(url: string): string {
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
  return `${host.split(".").reverse().join(",")})${parsed.pathname}${parsed.search}`.toLowerCase();
}

/**
 * Common Crawl's archive host, in memory: the crawl list page; each
 * crawl's index as Common Crawl publishes it (gzipped CDX blocks sorted by
 * SURT key, and a `cluster.idx` naming each block), built from the pages
 * added; and WARC files. Every file answers range requests.
 */
export function createFakeCommonCrawl() {
  const crawls: { id: string; name: string }[] = [
    { id: "CC-MAIN-2026-38", name: "September 2026" },
    { id: "CC-MAIN-2026-30", name: "July 2026" },
    { id: "CC-MAIN-2026-22", name: "May 2026" },
    { id: "CC-MAIN-2026-13", name: "March 2026" },
  ];
  const captures = new Map<string, FakeCapture[]>();
  const files = new Map<string, Buffer>();
  /** Index entries per block; Common Crawl's are about 3,000. */
  const blockSize = { value: 50 };
  /**
   * Entries from other sites in every crawl's index, sorted before and
   * after the test's own, so the index is big enough to need searching.
   */
  const otherSites = { value: 20 };
  /** HTTP statuses to answer the next index-file requests with, in order; 0 answers normally. */
  const indexFailures: number[] = [];
  /**
   * How the archive answers reads of saved pages: properly, ignoring the
   * byte range (sending the file from its start), or with the slice
   * already unzipped.
   */
  const archiveAnswers = {
    value: "properly" as
      | "properly"
      | "ignoring_range"
      | "cold_cache"
      | "unzipped"
      | "notice_page",
  };
  /** Archive files CloudFront's edge has cached whole, in `cold_cache` mode. */
  const cachedAtEdge = new Set<string>();
  /** Crawls whose index files are built; adding a page rebuilds its crawl's. */
  const built = new Set<string>();

  /** Saves a page in a crawl, as an index entry plus a record in that crawl's WARC file. */
  const addPage = (
    crawlId: string,
    url: string,
    html: string | Uint8Array,
    options: {
      timestamp?: string;
      digest?: string;
      status?: string;
      mime?: string;
      contentType?: string;
      languages?: string;
    } = {}
  ) => {
    const filename = `crawl-data/${crawlId}/segments/1/warc/part-00000.warc.gz`;
    const record = Buffer.from(warcRecord(url, html, options));
    const file = files.get(filename) ?? Buffer.alloc(0);
    files.set(filename, Buffer.concat([file, record]));
    const list = captures.get(crawlId) ?? [];
    list.push({
      url,
      timestamp: options.timestamp ?? `${crawlId.slice(8, 12)}0901120000`,
      status: options.status,
      mime: options.mime,
      digest: options.digest ?? `sha1:${url}`,
      languages: options.languages,
      filename,
      offset: file.length,
      length: record.length,
    });
    captures.set(crawlId, list);
    built.delete(crawlId);
  };

  /** Builds a crawl's CDX file and `cluster.idx` from its pages, as Common Crawl's tools do. */
  const buildIndex = (crawlId: string) => {
    const other = (prefix: string, i: number): FakeCapture => ({
      url: `https://${prefix}${String(i).padStart(5, "0")}.example/`,
      timestamp: "20260101000000",
      filename: "crawl-data/other.warc.gz",
      offset: 0,
      length: 1,
    });
    const entries = [
      ...Array.from({ length: otherSites.value }, (_, i) => other("aaa", i)),
      ...(captures.get(crawlId) ?? []),
      ...Array.from({ length: otherSites.value }, (_, i) => other("zzz", i)),
    ]
      .map((capture) => ({
        key: surtKey(capture.url),
        line: `${surtKey(capture.url)} ${capture.timestamp} ${JSON.stringify({
          url: capture.url,
          mime: capture.mime ?? "text/html",
          status: capture.status ?? "200",
          digest: capture.digest ?? "",
          length: String(capture.length),
          offset: String(capture.offset),
          filename: capture.filename,
          ...(capture.languages ? { languages: capture.languages } : {}),
        })}`,
      }))
      .sort((a, b) => (a.line < b.line ? -1 : a.line > b.line ? 1 : 0));
    const blocks: Buffer[] = [];
    const cluster: string[] = [];
    let offset = 0;
    for (let i = 0; i < entries.length; i += blockSize.value) {
      const block = entries.slice(i, i + blockSize.value);
      const zipped = gzipSync(
        Buffer.from(block.map((entry) => entry.line).join("\n") + "\n")
      );
      const [key, timestamp] = block[0]!.line.split(" ");
      cluster.push(
        `${key} ${timestamp}\tcdx-00000.gz\t${offset}\t${zipped.length}\t${cluster.length + 1}`
      );
      blocks.push(zipped);
      offset += zipped.length;
    }
    const base = `cc-index/collections/${crawlId}/indexes`;
    files.set(`${base}/cdx-00000.gz`, Buffer.concat(blocks));
    files.set(`${base}/cluster.idx`, Buffer.from(cluster.join("\n") + "\n"));
  };

  const fetchImpl = async (url: URL, init?: RequestInit): Promise<Response> => {
    if (url.hostname !== "data.commoncrawl.org") {
      throw new Error(`Unexpected request to ${url}`);
    }
    const path = url.pathname.slice(1);
    // Like the real front end: a bare "Name/1.0 (+url)" agent is refused.
    const agent = new Headers(init?.headers).get("User-Agent") ?? "";
    if (/\(\+https?:/.test(agent) && !agent.includes("compatible")) {
      return new Response("<html>403 ERROR</html>", { status: 403 });
    }
    const isIndex =
      path === "crawl-data/index.html" || path.startsWith("cc-index/");
    if (isIndex) {
      const failure = indexFailures.shift();
      if (failure) {
        return new Response("Slow down", { status: failure });
      }
    }
    if (path === "crawl-data/index.html") {
      return new Response(
        `<table><tbody>${crawls
          .map(
            (crawl) =>
              `<tr>\n<td><a href="./${crawl.id}/index.html">${crawl.id}</a></td>\n<td><a href="https://commoncrawl.org/blog/x">${crawl.name}</a></td>\n</tr>`
          )
          .join("\n")}</tbody></table>`
      );
    }
    const indexOf = /^cc-index\/collections\/(CC-MAIN-[\w-]+)\/indexes\//.exec(
      path
    );
    if (
      indexOf &&
      !built.has(indexOf[1]!) &&
      crawls.some((crawl) => crawl.id === indexOf[1])
    ) {
      buildIndex(indexOf[1]!);
      built.add(indexOf[1]!);
    }
    const file = files.get(path);
    const range = /^bytes=(\d+)-(\d+)$/.exec(
      new Headers(init?.headers).get("Range") ?? ""
    );
    if (!file || !range) {
      // S3 answers 403 for a file that isn't there.
      return new Response("AccessDenied", { status: 403 });
    }
    const start = Number(range[1]);
    const end = Math.min(Number(range[2]), file.length - 1);
    if (path.endsWith(".warc.gz") && archiveAnswers.value === "notice_page") {
      return new Response("<html><body>Please slow down</body></html>", {
        status: 200,
        headers: { "Content-Type": "text/html" },
      });
    }
    // As CloudFront documents: a range of a file its edge hasn't cached
    // gets the whole file, which the edge then caches and serves ranges of.
    if (
      path.endsWith(".warc.gz") &&
      archiveAnswers.value === "cold_cache" &&
      !cachedAtEdge.has(path)
    ) {
      cachedAtEdge.add(path);
      return new Response(new Uint8Array(file), { status: 200 });
    }
    if (
      path.endsWith(".warc.gz") &&
      archiveAnswers.value === "ignoring_range"
    ) {
      return new Response(new Uint8Array(file), { status: 200 });
    }
    if (path.endsWith(".warc.gz") && archiveAnswers.value === "unzipped") {
      return new Response(
        new Uint8Array(gunzipSync(file.subarray(start, end + 1))),
        {
          status: 206,
          headers: { "Content-Range": `bytes ${start}-${end}/${file.length}` },
        }
      );
    }
    return new Response(new Uint8Array(file.subarray(start, end + 1)), {
      status: 206,
      headers: { "Content-Range": `bytes ${start}-${end}/${file.length}` },
    });
  };

  return {
    crawls,
    captures,
    files,
    blockSize,
    otherSites,
    indexFailures,
    archiveAnswers,
    addPage,
    fetch: fetchImpl,
  };
}

export type FakeCommonCrawl = ReturnType<typeof createFakeCommonCrawl>;
