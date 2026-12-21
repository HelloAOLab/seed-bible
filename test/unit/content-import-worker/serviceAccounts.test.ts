import { handleRequest } from "../../../workers/content-import/src/api";
import { runCleanup } from "../../../workers/content-import/src/cleanup";
import { FEED_CHECK_INTERVAL_MS } from "../../../workers/content-import/src/feeds/feedStore";
import {
  credentialFailure,
  credentialSessionKey,
} from "../../../workers/content-import/src/serviceAccounts";
import {
  CONTENT_IMPORT_STATUS_ADDRESS,
  CONTENT_ITEM_MARKER,
  CONTENT_LIBRARY_MARKER,
  CONTENT_MANIFEST_ADDRESS,
  type ContentItem,
} from "@packages/seed-bible/seed-bible/managers/customContent/schema";
import type {
  ContentFeed,
  ImportProgress,
} from "@packages/seed-bible/seed-bible/managers/customContent/importApi";
import {
  APP_ORIGIN,
  createFakeCasualOS,
  createServiceKey,
  createTestWorker,
  type FakeCasualOS,
  type TestWorker,
} from "./harness";

const ADMIN = "admin-1";
const MEMBER = "member-1";
const STUDIO = "studio-1";
const LIBRARY = "seedbible-content-team";
const OTHER_LIBRARY = "seedbible-content-youth";
const FEED_URL = "https://church.web.test/feed.xml";
const HOUR = 60 * 60 * 1000;

/**
 * A library that belongs to a studio, with the worker holding the service
 * key whose public half CasualOS has, unless told otherwise.
 */
function setup(
  options: {
    /** CasualOS isn't set up for service accounts. */
    casualosWithoutKey?: boolean;
    /** What the worker signs with: the right key, another one, or none. */
    workerKey?: "right" | "other" | "none";
    libraryOwner?: string;
    /** How far CasualOS's clock is ahead of the worker's. */
    casualosClockAheadMs?: number;
  } = {}
) {
  const key = createServiceKey();
  const casualos = createFakeCasualOS({
    serviceKey: options.casualosWithoutKey ? undefined : key.config,
  });
  casualos.createStudio(STUDIO, { [ADMIN]: "admin", [MEMBER]: "member" });
  addLibrary(casualos, LIBRARY, options.libraryOwner ?? STUDIO);
  const worker = createTestWorker(casualos);
  if (options.casualosClockAheadMs) {
    const ahead = options.casualosClockAheadMs;
    casualos.time.now = () => worker.clock.now + ahead;
  }
  const workerKey = options.workerKey ?? "right";
  if (workerKey !== "none") {
    worker.env.SERVICE_KEY_ID = key.keyId;
    worker.env.SERVICE_PRIVATE_KEY =
      workerKey === "right" ? key.privateKey : createServiceKey().privateKey;
  }
  return {
    casualos,
    worker,
    adminKey: casualos.signIn(ADMIN),
    memberKey: casualos.signIn(MEMBER),
  };
}

function addLibrary(casualos: FakeCasualOS, name: string, owner: string) {
  casualos.createRecord(name, owner);
  casualos.records.get(name)!.set(CONTENT_MANIFEST_ADDRESS, {
    data: {
      schemaVersion: 1,
      name: "Grace Community",
      customizationLocator: `${STUDIO}.c1`,
      categories: [],
      updatedAt: 1,
    },
    markers: [CONTENT_LIBRARY_MARKER],
  });
}

function call(
  worker: TestWorker,
  method: "GET" | "POST",
  path: string,
  options: { key: string; body?: unknown }
) {
  const headers = new Headers({
    Origin: APP_ORIGIN,
    Authorization: `Bearer ${options.key}`,
  });
  if (options.body !== undefined) {
    headers.set("Content-Type", "application/json");
  }
  return handleRequest(
    new Request(`https://import.test${path}`, {
      method,
      headers,
      body:
        options.body === undefined ? undefined : JSON.stringify(options.body),
    }),
    worker.env,
    worker.deps
  );
}

async function startImport(
  worker: TestWorker,
  key: string,
  urls: string[],
  studioId: string | undefined = STUDIO,
  library = LIBRARY
): Promise<ImportProgress> {
  const response = await call(worker, "POST", "/imports", {
    key,
    body: {
      contentRecordName: library,
      ...(studioId ? { studioId } : {}),
      items: urls.map((url) => ({ url })),
    },
  });
  expect(response.status).toBe(201);
  return (await response.json()) as ImportProgress;
}

async function progressOf(worker: TestWorker, key: string, id: string) {
  const response = await call(worker, "GET", `/imports/${id}`, { key });
  return (await response.json()) as ImportProgress;
}

function libraryItems(
  casualos: FakeCasualOS,
  library = LIBRARY
): ContentItem[] {
  return [...casualos.records.get(library)!.values()]
    .filter((entry) => entry.markers.includes(CONTENT_ITEM_MARKER))
    .map((entry) => entry.data as ContentItem);
}

function callsTo(casualos: FakeCasualOS, procedure: string) {
  return casualos.calls.filter((c) => c.procedure === procedure);
}

function accountRequests(casualos: FakeCasualOS) {
  return callsTo(casualos, "createServiceAccount");
}

function sessionRequests(casualos: FakeCasualOS) {
  return callsTo(casualos, "issueServiceAccountSession");
}

function storedJob(worker: TestWorker, id: string) {
  return worker.db.sqlite
    .prepare("SELECT session_key_enc, studio_id FROM import_jobs WHERE id = ?")
    .get(id) as { session_key_enc: string | null; studio_id: string | null };
}

function storedAccount(worker: TestWorker) {
  return worker.db.sqlite
    .prepare("SELECT * FROM service_accounts WHERE studio_id = ?")
    .get(STUDIO) as
    | {
        user_id: string;
        session_key_enc: string | null;
        session_expires_at: number | null;
      }
    | undefined;
}

/** The studio's members other than people: the service accounts in it. */
function accountsInStudio(casualos: FakeCasualOS) {
  return [...casualos.studios.get(STUDIO)!].filter(([userId]) =>
    userId.startsWith("service-")
  );
}

function sermonFeed(worker: TestWorker, episodes: () => string[]) {
  worker.web.set(
    FEED_URL,
    () =>
      new Response(
        `<?xml version="1.0"?><rss version="2.0"><channel><title>Sermons</title>${episodes()
          .map(
            (slug) =>
              `<item><title>${slug}</title><link>https://church.web.test/${slug}</link><guid>${slug}</guid></item>`
          )
          .join("")}</channel></rss>`,
        { headers: { "Content-Type": "application/rss+xml" } }
      )
  );
}

async function addStudioFeed(worker: TestWorker, key: string) {
  const added = await call(worker, "POST", "/feeds", {
    key,
    body: {
      contentRecordName: LIBRARY,
      studioId: STUDIO,
      url: FEED_URL,
      autoPublish: "off",
    },
  });
  expect(added.status).toBe(201);
}

async function feedStatus(worker: TestWorker, key: string) {
  const list = await call(
    worker,
    "GET",
    `/feeds?contentRecordName=${LIBRARY}`,
    {
      key,
    }
  );
  return ((await list.json()) as ContentFeed[])[0]!.status;
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("studio service accounts", () => {
  it("runs a studio library's import as the studio's own account, so it finishes after the starter's session ends", async () => {
    const { casualos, worker, adminKey } = setup();
    const started = await startImport(worker, adminKey, [
      "https://example.org/a",
      "https://example.org/b",
    ]);

    expect(casualos.serviceAccounts).toEqual(["service-1"]);
    expect(casualos.studios.get(STUDIO)!.get("service-1")).toBe("member");

    casualos.endSession(adminKey);
    await worker.drain();

    expect(libraryItems(casualos)).toHaveLength(2);
    const fresh = casualos.signIn(ADMIN, "session-2");
    expect(await progressOf(worker, fresh, started.id)).toMatchObject({
      status: "done",
      done: 2,
    });
  });

  it("makes one account per studio and reuses it", async () => {
    const { casualos, worker, adminKey, memberKey } = setup();
    await startImport(worker, adminKey, ["https://example.org/a"]);
    await worker.drain();
    // Now a member: the account is already in the studio, so a member
    // (who couldn't add it) gets it too.
    const second = await startImport(worker, memberKey, [
      "https://example.org/b",
    ]);
    casualos.endSession(memberKey);
    await worker.drain();

    expect(accountRequests(casualos)).toHaveLength(1);
    expect(libraryItems(casualos)).toHaveLength(2);
    expect(
      await progressOf(worker, casualos.signIn(MEMBER, "s2"), second.id)
    ).toMatchObject({ status: "done" });
  });

  it("gets a new session as the last one runs out, so an import can outlast an hour", async () => {
    const { casualos, worker, adminKey } = setup();
    const started = await startImport(worker, adminKey, [
      "https://example.org/a",
      "https://example.org/b",
    ]);
    casualos.endSession(adminKey);
    // Every session given so far has ended by the time the links run.
    worker.clock.now += 2 * HOUR;
    await worker.drain();

    expect(libraryItems(casualos)).toHaveLength(2);
    expect(
      await progressOf(worker, casualos.signIn(ADMIN, "s2"), started.id)
    ).toMatchObject({ status: "done", done: 2 });
  });

  it.each([
    // Its stored session stops working at once.
    ["straight away", 0],
    // CasualOS won't sign a new session.
    ["once its session has run out", 2 * HOUR],
  ])(
    "pauses a studio import when its key is taken out of CasualOS's config (%s), and the starter can carry it on with their own sign-in",
    async (_when, later) => {
      const { casualos, worker, adminKey } = setup();
      const started = await startImport(worker, adminKey, [
        "https://example.org/a",
      ]);
      casualos.removeServiceKey();
      worker.clock.now += later;
      await worker.drain();
      expect(await progressOf(worker, adminKey, started.id)).toMatchObject({
        status: "paused_signin",
      });

      const resumed = await call(
        worker,
        "POST",
        `/imports/${started.id}/resume`,
        {
          key: adminKey,
        }
      );
      expect(resumed.status).toBe(200);
      await worker.drain();
      expect(libraryItems(casualos)).toHaveLength(1);
      expect(await progressOf(worker, adminKey, started.id)).toMatchObject({
        status: "done",
      });
    }
  );

  it("uses a member's own key while the account isn't in the studio, since only an admin can add it", async () => {
    const { casualos, worker, memberKey } = setup();
    const started = await startImport(worker, memberKey, [
      "https://example.org/a",
    ]);

    expect(casualos.studios.get(STUDIO)!.has("service-1")).toBe(false);
    casualos.endSession(memberKey);
    await worker.drain();
    expect(
      await progressOf(worker, casualos.signIn(MEMBER, "s2"), started.id)
    ).toMatchObject({ status: "paused_signin" });
  });

  it.each([
    [
      "CasualOS isn't set up for service accounts",
      { casualosWithoutKey: true },
    ],
    [
      "the worker signs with a key CasualOS doesn't have",
      { workerKey: "other" as const },
    ],
    ["the worker has no service key", { workerKey: "none" as const }],
    ["the library isn't the studio's", { libraryOwner: ADMIN }],
    [
      "CasualOS's clock is too far from the worker's for its signatures",
      { casualosClockAheadMs: 10 * 60 * 1000 },
    ],
  ])(
    "falls back to the starter's key when %s",
    async (_case, options: Parameters<typeof setup>[0]) => {
      const { casualos, worker, adminKey } = setup(options);
      const started = await startImport(worker, adminKey, [
        "https://example.org/a",
      ]);

      casualos.endSession(adminKey);
      await worker.drain();
      expect(libraryItems(casualos)).toHaveLength(0);
      expect(
        await progressOf(worker, casualos.signIn(ADMIN, "s2"), started.id)
      ).toMatchObject({ status: "paused_signin" });
    }
  );

  it("won't make or hand out an account for a studio the caller isn't in", async () => {
    const { casualos, worker } = setup({ libraryOwner: "outsider" });
    const outsiderKey = casualos.signIn("outsider");
    await startImport(worker, outsiderKey, ["https://example.org/a"]);

    expect(accountRequests(casualos)).toHaveLength(0);
    const stored = worker.db.sqlite
      .prepare("SELECT studio_id FROM import_jobs")
      .get() as { studio_id: string | null };
    expect(stored.studio_id).toBeNull();
  });

  it("keeps a studio feed checking after its adder's session ends, and doesn't swap the adder's new key in", async () => {
    const { casualos, worker, adminKey } = setup();
    let episodes = ["first"];
    sermonFeed(worker, () => episodes);
    await addStudioFeed(worker, adminKey);
    await worker.drain();
    expect(libraryItems(casualos)).toHaveLength(1);

    casualos.endSession(adminKey);
    episodes = ["second", ...episodes];
    worker.clock.now += FEED_CHECK_INTERVAL_MS;
    await runCleanup(worker.env, worker.deps);
    await worker.drain();
    expect(libraryItems(casualos)).toHaveLength(2);

    const fresh = casualos.signIn(ADMIN, "session-2");
    const handed = await call(worker, "POST", "/feeds/session", { key: fresh });
    expect(await handed.json()).toEqual({ updated: 0 });
    expect(await feedStatus(worker, fresh)).toBe("active");
  });
});

describe("studio account sessions", () => {
  it("uses one session for a whole import while it has time left", async () => {
    const { casualos, worker, adminKey } = setup();
    await startImport(worker, adminKey, [
      "https://example.org/a",
      "https://example.org/b",
      "https://example.org/c",
    ]);
    await worker.drain();

    expect(libraryItems(casualos)).toHaveLength(3);
    expect(sessionRequests(casualos)).toHaveLength(1);
  });

  it("gets a new session once less than five minutes of the stored one are left, and not before", async () => {
    const { casualos, worker, adminKey } = setup();
    await startImport(worker, adminKey, ["https://example.org/a"]);
    await worker.drain();
    const first = storedAccount(worker)!.session_expires_at!;

    worker.clock.now = first - 6 * 60 * 1000;
    await startImport(worker, adminKey, ["https://example.org/b"]);
    await worker.drain();
    expect(sessionRequests(casualos)).toHaveLength(1);

    worker.clock.now = first - 4 * 60 * 1000;
    await startImport(worker, adminKey, ["https://example.org/c"]);
    await worker.drain();
    expect(sessionRequests(casualos)).toHaveLength(2);
    expect(storedAccount(worker)!.session_expires_at).toBeGreaterThan(first);
    expect(libraryItems(casualos)).toHaveLength(3);
  });

  it("keeps the account's session encrypted, and gives the import no session key of its own", async () => {
    const { casualos, worker, adminKey } = setup();
    const started = await startImport(worker, adminKey, [
      "https://example.org/a",
    ]);

    const [sessionKey] = [...casualos.sessions].find(
      ([, session]) => session.userId === "service-1"
    )!;
    const account = storedAccount(worker)!;
    expect(account.session_key_enc).toBeTruthy();
    expect(account.session_key_enc).not.toContain(sessionKey);
    expect(storedJob(worker, started.id)).toEqual({
      session_key_enc: null,
      studio_id: STUDIO,
    });
  });

  it("tries a link again when CasualOS can't give a session for a moment, rather than pausing", async () => {
    const { casualos, worker, adminKey } = setup();
    const started = await startImport(worker, adminKey, [
      "https://example.org/a",
    ]);
    casualos.endSession(adminKey);
    worker.clock.now += 2 * HOUR;
    casualos.failures.set("issueServiceAccountSession", {
      code: "server_error",
      times: 2,
    });
    await worker.drain();

    expect(libraryItems(casualos)).toHaveLength(1);
    expect(
      await progressOf(worker, casualos.signIn(ADMIN, "s2"), started.id)
    ).toMatchObject({ status: "done", done: 1, failed: 0 });
  });

  it("gets a new session when CasualOS ends the stored one early, instead of pausing", async () => {
    const { casualos, worker, adminKey } = setup();
    const started = await startImport(worker, adminKey, [
      "https://example.org/a",
      "https://example.org/b",
    ]);
    casualos.endSession(adminKey);
    worker.clock.now += 10 * 60 * 1000;
    casualos.endSessionsOf("service-1");
    await worker.drain();

    expect(libraryItems(casualos)).toHaveLength(2);
    // Links running side by side may each ask for one.
    expect(sessionRequests(casualos).length).toBeGreaterThan(1);
    expect(
      await progressOf(worker, casualos.signIn(ADMIN, "s2"), started.id)
    ).toMatchObject({ status: "done", done: 2 });
  });

  it("pauses rather than looping when every new session CasualOS gives is already ended", async () => {
    const { casualos, worker, adminKey } = setup();
    const started = await startImport(worker, adminKey, [
      "https://example.org/a",
    ]);
    casualos.endSessionsOf("service-1");
    const issued = casualos.fetch;
    // Each session is ended the moment it's given.
    worker.deps.fetch = async (url, init) => {
      const response = await issued(url, init);
      casualos.endSessionsOf("service-1");
      return response;
    };
    await worker.drain();

    expect(libraryItems(casualos)).toHaveLength(0);
    expect(await progressOf(worker, adminKey, started.id)).toMatchObject({
      status: "paused_signin",
      failed: 0,
    });
  });
});

describe("replacing a session CasualOS ended early", () => {
  /** The account's stored session, and the import that's running as it. */
  async function running() {
    const context = setup();
    const { worker, adminKey } = context;
    const started = await startImport(worker, adminKey, [
      "https://example.org/a",
    ]);
    const job = { session_key_enc: null, studio_id: STUDIO };
    const used = await credentialSessionKey(worker.env, worker.deps, job);
    return { ...context, started, job, used: used! };
  }

  it("forgets the session it used, so the next try gets another", async () => {
    const { worker, job, used } = await running();
    worker.clock.now += 10 * 60 * 1000;

    expect(
      await credentialFailure(
        worker.env,
        worker.deps,
        job,
        "session_expired",
        used
      )
    ).toBe("retry");
    expect(storedAccount(worker)!.session_key_enc).toBeNull();
    const next = await credentialSessionKey(worker.env, worker.deps, job);
    expect(next).not.toBe(used);
  });

  it("keeps the session another link already got in its place, and tries again with it", async () => {
    const { worker, job, used } = await running();
    worker.clock.now += 10 * 60 * 1000;
    // Another link met the same ended session first, and has a new one.
    await credentialFailure(
      worker.env,
      worker.deps,
      job,
      "session_expired",
      used
    );
    const replaced = await credentialSessionKey(worker.env, worker.deps, job);

    expect(
      await credentialFailure(
        worker.env,
        worker.deps,
        job,
        "session_expired",
        used
      )
    ).toBe("retry");
    expect(await credentialSessionKey(worker.env, worker.deps, job)).toBe(
      replaced
    );
  });

  it("pauses when the session was only just given", async () => {
    const { worker, job, used } = await running();

    expect(
      await credentialFailure(worker.env, worker.deps, job, "invalid_key", used)
    ).toBe("pause");
  });

  it("keeps a studio feed checking when CasualOS ends the account's session", async () => {
    const { casualos, worker, adminKey } = setup();
    let episodes = ["first"];
    sermonFeed(worker, () => episodes);
    await addStudioFeed(worker, adminKey);
    await worker.drain();

    casualos.endSession(adminKey);
    episodes = ["second", ...episodes];
    worker.clock.now += FEED_CHECK_INTERVAL_MS;
    // A session got just before the check, which CasualOS then ends.
    await credentialSessionKey(worker.env, worker.deps, {
      session_key_enc: null,
      studio_id: STUDIO,
    });
    worker.clock.now += 10 * 60 * 1000;
    casualos.endSessionsOf("service-1");
    await runCleanup(worker.env, worker.deps);
    await worker.drain();

    expect(libraryItems(casualos)).toHaveLength(2);
    expect(await feedStatus(worker, casualos.signIn(ADMIN, "s2"))).toBe(
      "active"
    );
  });
});

describe("adding a studio's account to the studio", () => {
  it("adds the account as a plain member, with the admin's own session, and makes it without anyone's", async () => {
    const { casualos, worker, adminKey } = setup();
    await startImport(worker, adminKey, ["https://example.org/a"]);

    expect(accountsInStudio(casualos)).toEqual([["service-1", "member"]]);
    expect(callsTo(casualos, "addStudioMember")).toEqual([
      expect.objectContaining({
        sessionKey: adminKey,
        input: expect.objectContaining({
          studioId: STUDIO,
          addedUserId: "service-1",
          role: "member",
        }),
      }),
    ]);
    for (const signed of [
      ...accountRequests(casualos),
      ...sessionRequests(casualos),
    ]) {
      expect(signed.sessionKey).toBeNull();
    }
  });

  it("doesn't add the account again once it's in the studio", async () => {
    const { casualos, worker, adminKey } = setup();
    await startImport(worker, adminKey, ["https://example.org/a"]);
    await worker.drain();
    await startImport(worker, adminKey, ["https://example.org/b"]);

    expect(callsTo(casualos, "addStudioMember")).toHaveLength(1);
  });

  it("leaves one account in the studio when imports into two of its libraries start at once", async () => {
    const { casualos, worker, adminKey } = setup();
    addLibrary(casualos, OTHER_LIBRARY, STUDIO);
    const [first, second] = await Promise.all([
      startImport(worker, adminKey, ["https://example.org/a"]),
      startImport(
        worker,
        adminKey,
        ["https://example.org/b"],
        STUDIO,
        OTHER_LIBRARY
      ),
    ]);
    casualos.endSession(adminKey);
    await worker.drain();

    expect(accountsInStudio(casualos)).toEqual([
      [storedAccount(worker)!.user_id, "member"],
    ]);
    const fresh = casualos.signIn(ADMIN, "s2");
    for (const started of [first, second]) {
      expect(await progressOf(worker, fresh, started.id)).toMatchObject({
        status: "done",
      });
    }
  });

  it.each([
    ["the studio's members can't be read", "listStudioMembers"],
    ["CasualOS won't make the account", "createServiceAccount"],
    ["CasualOS won't add the account to the studio", "addStudioMember"],
  ])(
    "uses the starter's key when %s, and the account on the next import",
    async (_case, procedure) => {
      const { casualos, worker, adminKey } = setup();
      casualos.failures.set(procedure, { code: "server_error", times: 1 });
      const first = await startImport(worker, adminKey, [
        "https://example.org/a",
      ]);
      expect(storedJob(worker, first.id).studio_id).toBeNull();
      await worker.drain();

      const second = await startImport(worker, adminKey, [
        "https://example.org/b",
      ]);
      expect(storedJob(worker, second.id).studio_id).toBe(STUDIO);
      expect(accountsInStudio(casualos)).toHaveLength(1);
      expect(casualos.serviceAccounts).toHaveLength(1);
    }
  );
});

describe("when a studio takes its account's access away", () => {
  function removeAccount(casualos: FakeCasualOS) {
    casualos.studios.get(STUDIO)!.delete("service-1");
  }

  it("pauses the import instead of failing its links, and its starter can carry it on with their own sign-in", async () => {
    const { casualos, worker, adminKey } = setup();
    const started = await startImport(worker, adminKey, [
      "https://example.org/a",
      "https://example.org/b",
    ]);
    removeAccount(casualos);
    await worker.drain();

    expect(libraryItems(casualos)).toHaveLength(0);
    expect(await progressOf(worker, adminKey, started.id)).toMatchObject({
      status: "paused_signin",
      done: 0,
      failed: 0,
    });

    const resumed = await call(
      worker,
      "POST",
      `/imports/${started.id}/resume`,
      { key: adminKey }
    );
    expect(resumed.status).toBe(200);
    await worker.drain();
    expect(libraryItems(casualos)).toHaveLength(2);
    expect(await progressOf(worker, adminKey, started.id)).toMatchObject({
      status: "done",
      done: 2,
    });
  });

  /** An import that finds the account taken out, carried on with the admin's key. */
  async function importAfterRemoval(
    worker: TestWorker,
    casualos: FakeCasualOS,
    adminKey: string
  ) {
    const started = await startImport(worker, adminKey, [
      "https://example.org/a",
    ]);
    removeAccount(casualos);
    await worker.drain();
    await call(worker, "POST", `/imports/${started.id}/resume`, {
      key: adminKey,
    });
    await worker.drain();
  }

  it("doesn't put the account back in the studio when an admin imports again", async () => {
    const { casualos, worker, adminKey } = setup();
    await importAfterRemoval(worker, casualos, adminKey);

    const later = await startImport(worker, adminKey, [
      "https://example.org/b",
    ]);
    expect(accountsInStudio(casualos)).toEqual([]);
    expect(callsTo(casualos, "addStudioMember")).toHaveLength(1);
    expect(storedJob(worker, later.id).studio_id).toBeNull();
  });

  it("uses the account again once an admin puts it back in the studio themselves", async () => {
    const { casualos, worker, adminKey } = setup();
    await importAfterRemoval(worker, casualos, adminKey);

    casualos.studios.get(STUDIO)!.set("service-1", "member");
    const started = await startImport(worker, adminKey, [
      "https://example.org/b",
    ]);
    expect(storedJob(worker, started.id).studio_id).toBe(STUDIO);
    casualos.endSession(adminKey);
    await worker.drain();
    expect(
      await progressOf(worker, casualos.signIn(ADMIN, "s2"), started.id)
    ).toMatchObject({ status: "done" });
  });

  it("pauses a studio feed, which carries on with its adder's key once they hand it a new session", async () => {
    const { casualos, worker, adminKey } = setup();
    let episodes = ["first"];
    sermonFeed(worker, () => episodes);
    await addStudioFeed(worker, adminKey);
    await worker.drain();
    expect(libraryItems(casualos)).toHaveLength(1);

    removeAccount(casualos);
    episodes = ["second", ...episodes];
    worker.clock.now += FEED_CHECK_INTERVAL_MS;
    await runCleanup(worker.env, worker.deps);
    await worker.drain();
    expect(libraryItems(casualos)).toHaveLength(1);
    expect(await feedStatus(worker, adminKey)).toBe("paused_signin");

    const handed = await call(worker, "POST", "/feeds/session", {
      key: adminKey,
    });
    expect(await handed.json()).toEqual({ updated: 1 });
    await runCleanup(worker.env, worker.deps);
    await worker.drain();
    expect(libraryItems(casualos)).toHaveLength(2);
    expect(await feedStatus(worker, adminKey)).toBe("active");
  });
});

describe("the importer's status, and putting it back", () => {
  async function importer(
    worker: TestWorker,
    key: string,
    method: "GET" | "POST" = "GET"
  ) {
    const response = await call(worker, method, `/studios/${STUDIO}/importer`, {
      key,
    });
    return { status: response.status, body: await response.json() };
  }

  it("says whether the studio has the account, to anyone in the studio", async () => {
    const { casualos, worker, adminKey, memberKey } = setup();
    expect(await importer(worker, memberKey)).toEqual({
      status: 200,
      body: { status: "none", userId: null },
    });

    await startImport(worker, adminKey, ["https://example.org/a"]);
    expect((await importer(worker, memberKey)).body).toEqual({
      status: "active",
      userId: "service-1",
    });
    expect((await importer(worker, casualos.signIn("outsider"))).status).toBe(
      403
    );
  });

  it("says nothing of an account when service accounts aren't set up", async () => {
    const { worker, adminKey } = setup({ workerKey: "none" });
    await startImport(worker, adminKey, ["https://example.org/a"]);

    expect((await importer(worker, adminKey)).body).toEqual({
      status: "none",
      userId: null,
    });
  });

  it("finds the account taken out from the studio's members, before any import meets it, and doesn't add it back", async () => {
    const { casualos, worker, adminKey, memberKey } = setup();
    await startImport(worker, adminKey, ["https://example.org/a"]);
    await worker.drain();
    casualos.studios.get(STUDIO)!.delete("service-1");

    expect((await importer(worker, memberKey)).body).toEqual({
      status: "removed",
      userId: null,
    });
    const later = await startImport(worker, adminKey, [
      "https://example.org/b",
    ]);
    expect(accountsInStudio(casualos)).toEqual([]);
    expect(storedJob(worker, later.id).studio_id).toBeNull();
  });

  it("lets a manager put the account back, which carries on the import that paused without it", async () => {
    const { casualos, worker, adminKey } = setup();
    const started = await startImport(worker, adminKey, [
      "https://example.org/a",
    ]);
    casualos.studios.get(STUDIO)!.delete("service-1");
    await worker.drain();
    expect(await progressOf(worker, adminKey, started.id)).toMatchObject({
      status: "paused_signin",
    });

    expect(await importer(worker, adminKey, "POST")).toEqual({
      status: 200,
      body: { status: "active", userId: "service-1" },
    });
    expect(accountsInStudio(casualos)).toEqual([["service-1", "member"]]);
    expect(callsTo(casualos, "addStudioMember").at(-1)?.sessionKey).toBe(
      adminKey
    );

    // The paused import carries on by itself, as the account.
    expect(storedJob(worker, started.id)).toEqual({
      session_key_enc: null,
      studio_id: STUDIO,
    });
    casualos.endSession(adminKey);
    await worker.drain();
    expect(
      await progressOf(worker, casualos.signIn(ADMIN, "s2"), started.id)
    ).toMatchObject({ status: "done" });
  });

  it("carries on a studio feed that paused without the account once a manager puts it back", async () => {
    const { casualos, worker, adminKey } = setup();
    let episodes = ["first"];
    sermonFeed(worker, () => episodes);
    await addStudioFeed(worker, adminKey);
    await worker.drain();
    casualos.studios.get(STUDIO)!.delete("service-1");
    episodes = ["second", ...episodes];
    worker.clock.now += FEED_CHECK_INTERVAL_MS;
    await runCleanup(worker.env, worker.deps);
    await worker.drain();
    expect(await feedStatus(worker, adminKey)).toBe("paused_signin");

    await importer(worker, adminKey, "POST");
    casualos.endSession(adminKey);
    await runCleanup(worker.env, worker.deps);
    await worker.drain();
    expect(libraryItems(casualos)).toHaveLength(2);
    expect(await feedStatus(worker, casualos.signIn(ADMIN, "s2"))).toBe(
      "active"
    );
  });

  it("won't let a member who isn't a manager put it back", async () => {
    const { casualos, worker, adminKey, memberKey } = setup();
    await startImport(worker, adminKey, ["https://example.org/a"]);
    await worker.drain();
    casualos.studios.get(STUDIO)!.delete("service-1");

    expect(await importer(worker, memberKey, "POST")).toMatchObject({
      status: 403,
      body: { error: "not_authorized" },
    });
    expect(accountsInStudio(casualos)).toEqual([]);
    expect((await importer(worker, memberKey)).body).toEqual({
      status: "removed",
      userId: null,
    });
  });

  it("keeps the account marked removed when putting it back fails, and doesn't add it later by itself", async () => {
    const { casualos, worker, adminKey } = setup();
    await startImport(worker, adminKey, ["https://example.org/a"]);
    await worker.drain();
    casualos.studios.get(STUDIO)!.delete("service-1");
    casualos.failures.set("addStudioMember", {
      code: "server_error",
      times: 1,
    });

    expect(await importer(worker, adminKey, "POST")).toMatchObject({
      status: 502,
      body: { error: "importer_not_restored" },
    });
    expect((await importer(worker, adminKey)).body).toEqual({
      status: "removed",
      userId: null,
    });
    const later = await startImport(worker, adminKey, [
      "https://example.org/b",
    ]);
    expect(accountsInStudio(casualos)).toEqual([]);
    expect(storedJob(worker, later.id).studio_id).toBeNull();
  });

  it("says when the import service has no service key to put the account back with", async () => {
    const { worker, adminKey } = setup({ workerKey: "none" });

    expect(await importer(worker, adminKey, "POST")).toMatchObject({
      status: 409,
      body: { error: "importer_not_configured" },
    });
  });

  it("makes and adds the account when a manager asks before anyone has imported", async () => {
    const { casualos, worker, adminKey } = setup();

    expect((await importer(worker, adminKey, "POST")).body).toEqual({
      status: "active",
      userId: "service-1",
    });
    expect(accountsInStudio(casualos)).toEqual([["service-1", "member"]]);
  });
});

describe("a broken service key setting", () => {
  it.each([
    ["isn't base64", "not base64!"],
    ["is the wrong length", Buffer.alloc(20, 1).toString("base64")],
  ])(
    "falls back to the starter's key when the private key %s",
    async (_case, privateKey) => {
      const { casualos, worker, adminKey } = setup();
      worker.env.SERVICE_PRIVATE_KEY = privateKey;
      const started = await startImport(worker, adminKey, [
        "https://example.org/a",
      ]);

      expect(storedJob(worker, started.id).studio_id).toBeNull();
      expect(accountRequests(casualos)).toHaveLength(0);
      expect(
        (
          await call(worker, "GET", `/studios/${STUDIO}/importer`, {
            key: adminKey,
          })
        ).status
      ).toBe(200);
      await worker.drain();
      expect(libraryItems(casualos)).toHaveLength(1);
    }
  );

  it("pauses a studio import, rather than failing its links, when the key breaks while it runs", async () => {
    const { casualos, worker, adminKey } = setup();
    const started = await startImport(worker, adminKey, [
      "https://example.org/a",
    ]);
    worker.env.SERVICE_PRIVATE_KEY = "not base64!";
    worker.clock.now += 2 * HOUR;
    await worker.drain();

    expect(await progressOf(worker, adminKey, started.id)).toMatchObject({
      status: "paused_signin",
      failed: 0,
    });
    expect(libraryItems(casualos)).toHaveLength(0);
  });
});

describe("when CasualOS can't give the studio a session for a while", () => {
  it("doesn't use up a link's tries waiting, however long it takes", async () => {
    const { casualos, worker, adminKey } = setup();
    const started = await startImport(worker, adminKey, [
      "https://example.org/a",
      "https://example.org/b",
    ]);
    casualos.endSession(adminKey);
    worker.clock.now += 2 * HOUR;
    // Far more failures than a link has tries.
    casualos.failures.set("issueServiceAccountSession", {
      code: "server_error",
      times: 20,
    });
    await worker.drain();

    expect(libraryItems(casualos)).toHaveLength(2);
    expect(
      await progressOf(worker, casualos.signIn(ADMIN, "s2"), started.id)
    ).toMatchObject({ status: "done", done: 2, failed: 0 });
  });

  it("finishes the import, summary and all, once a session can be had again", async () => {
    const { casualos, worker, adminKey } = setup();
    const started = await startImport(worker, adminKey, [
      "https://example.org/a",
    ]);
    // Its only link died mid-way on its last try.
    worker.db.sqlite
      .prepare(
        "UPDATE import_items SET state = 'running', attempts = 5, lease_until = ?"
      )
      .run(worker.clock.now - 1);
    worker.clock.now += 2 * HOUR;
    // Cleanup tries twice in one run: settling the link, then finishing
    // what's left.
    casualos.failures.set("issueServiceAccountSession", {
      code: "server_error",
      times: 2,
    });
    await runCleanup(worker.env, worker.deps);
    expect(await progressOf(worker, adminKey, started.id)).toMatchObject({
      status: "running",
    });

    worker.clock.now += 30 * 60 * 1000;
    await runCleanup(worker.env, worker.deps);
    expect(await progressOf(worker, adminKey, started.id)).toMatchObject({
      status: "done",
      failed: 1,
    });
    expect(
      casualos.records.get(LIBRARY)!.get(CONTENT_IMPORT_STATUS_ADDRESS)?.data
    ).toMatchObject({ jobId: started.id, status: "done" });
  });
});

describe("a library the studio doesn't own", () => {
  it("doesn't make or add the account for it", async () => {
    const { casualos, worker, adminKey } = setup({ libraryOwner: ADMIN });
    const started = await startImport(worker, adminKey, [
      "https://example.org/a",
    ]);

    expect(accountRequests(casualos)).toHaveLength(0);
    expect(accountsInStudio(casualos)).toEqual([]);
    expect(storedJob(worker, started.id).studio_id).toBeNull();
  });
});

describe("a member list CasualOS fails to give", () => {
  it("doesn't mark the account removed on a failed second look", async () => {
    const { casualos, worker, adminKey } = setup();
    await startImport(worker, adminKey, ["https://example.org/a"]);
    await worker.drain();
    // The first list misses the account (read before it was added); the
    // second look fails.
    const real = casualos.fetch;
    let listings = 0;
    worker.deps.fetch = async (url, init) => {
      const body = JSON.parse(String(init?.body)) as { procedure: string };
      if (body.procedure === "listStudioMembers" && ++listings === 1) {
        const response = await real(url, init);
        const json = (await response.json()) as {
          members: { userId: string }[];
        };
        return Response.json({
          ...json,
          members: json.members.filter((m) => m.userId !== "service-1"),
        });
      }
      if (body.procedure === "listStudioMembers" && listings === 2) {
        return Response.json({ success: false, errorCode: "server_error" });
      }
      return real(url, init);
    };
    const during = await startImport(worker, adminKey, [
      "https://example.org/b",
    ]);
    worker.deps.fetch = real;

    expect(storedJob(worker, during.id).studio_id).toBeNull();
    // Still in the studio, and not taken for removed: the next import
    // uses it.
    const account = worker.db.sqlite
      .prepare("SELECT removed_at FROM service_accounts WHERE studio_id = ?")
      .get(STUDIO) as { removed_at: number | null };
    expect(account.removed_at).toBeNull();
  });
});
