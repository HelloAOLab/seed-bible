// @vitest-environment node
import { handleRequest } from "../../../workers/content-import/src/api";
import { runCleanup } from "../../../workers/content-import/src/cleanup";
import { FEED_CHECK_INTERVAL_MS } from "../../../workers/content-import/src/feeds/feedStore";
import {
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
  } = {}
) {
  const key = createServiceKey();
  const casualos = createFakeCasualOS({
    serviceKey: options.casualosWithoutKey ? undefined : key.config,
  });
  casualos.createStudio(STUDIO, { [ADMIN]: "admin", [MEMBER]: "member" });
  casualos.createRecord(LIBRARY, options.libraryOwner ?? STUDIO);
  casualos.records.get(LIBRARY)!.set(CONTENT_MANIFEST_ADDRESS, {
    data: {
      schemaVersion: 1,
      name: "Grace Community",
      customizationLocator: `${STUDIO}.c1`,
      categories: [],
      updatedAt: 1,
    },
    markers: [CONTENT_LIBRARY_MARKER],
  });
  const worker = createTestWorker(casualos);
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
  studioId: string | undefined = STUDIO
): Promise<ImportProgress> {
  const response = await call(worker, "POST", "/imports", {
    key,
    body: {
      contentRecordName: LIBRARY,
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

function libraryItems(casualos: FakeCasualOS): ContentItem[] {
  return [...casualos.records.get(LIBRARY)!.values()]
    .filter((entry) => entry.markers.includes(CONTENT_ITEM_MARKER))
    .map((entry) => entry.data as ContentItem);
}

function accountRequests(casualos: FakeCasualOS) {
  return casualos.calls.filter((c) => c.procedure === "createServiceAccount");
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
    worker.web.set(
      FEED_URL,
      () =>
        new Response(
          `<?xml version="1.0"?><rss version="2.0"><channel><title>Sermons</title>${episodes
            .map(
              (slug) =>
                `<item><title>${slug}</title><link>https://church.web.test/${slug}</link><guid>${slug}</guid></item>`
            )
            .join("")}</channel></rss>`,
          { headers: { "Content-Type": "application/rss+xml" } }
        )
    );
    const added = await call(worker, "POST", "/feeds", {
      key: adminKey,
      body: {
        contentRecordName: LIBRARY,
        studioId: STUDIO,
        url: FEED_URL,
        autoPublish: "off",
      },
    });
    expect(added.status).toBe(201);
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
    const list = await call(
      worker,
      "GET",
      `/feeds?contentRecordName=${LIBRARY}`,
      { key: fresh }
    );
    expect(((await list.json()) as ContentFeed[])[0]).toMatchObject({
      status: "active",
    });
  });
});
