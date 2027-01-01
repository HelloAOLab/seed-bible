import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  CONTENT_READING_PLAN_DRAFT_MARKER,
  CONTENT_READING_PLAN_DRAFT_METADATA_MARKER,
  PUBLIC_READING_PLAN_MARKER,
  PUBLIC_READING_PLAN_METADATA_MARKER,
} from "../../../packages/seed-bible/seed-bible/managers/customContent/schema";
import {
  createReadingPlanProgress,
  planCompletion,
} from "../../../packages/seed-bible/seed-bible/managers/ReadingPlansManager";
import { createBibleMcpServer } from "../../../workers/seed-bible-mcp/src/mcp";
import { FakeImportService, FakeRecordsServer } from "./harness";

const USER = "user_me";
const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13,
]);
const COVER_URL = "https://church.example/plan.png";
const VIDEO_URL = "https://www.youtube.com/watch?v=overview";

let records: FakeRecordsServer;
let client: Client;
/** Runs while the cover image downloads, as something else could happen then. */
let duringCoverDownload: (() => void) | null;
/** How many of the next writes to a plan's metadata answer with a 503. */
let failMetadataWrites: number;

beforeEach(async () => {
  records = new FakeRecordsServer();
  const importer = new FakeImportService(records);
  duringCoverDownload = null;
  failMetadataWrites = 0;
  records.linkPreviews.set(VIDEO_URL, { title: "Mark overview" });
  const server = createBibleMcpServer(
    {
      recordsEndpoint: records.endpoint,
      fetch: async (input, init) => {
        const url = String(input instanceof Request ? input.url : input);
        if (url === COVER_URL) {
          duringCoverDownload?.();
          return new Response(PNG, {
            headers: { "Content-Type": "image/png" },
          });
        }
        if (failMetadataWrites > 0 && typeof init?.body === "string") {
          const { procedure, input: args } = JSON.parse(init.body);
          if (
            procedure === "recordData" &&
            args.address.endsWith("_metadata")
          ) {
            failMetadataWrites--;
            return new Response("Unavailable", { status: 503 });
          }
        }
        return importer.fetch(input, init);
      },
      contentImportUrl: importer.url,
    },
    {
      userId: USER,
      sessionKey: records.createSession(USER),
      canUseImages: true,
    }
  );
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(clientTransport);
});

afterEach(async () => {
  await client.close();
});

async function call(name: string, args: Record<string, unknown> = {}) {
  const result = (await client.callTool({ name, arguments: args })) as {
    content: { type: string; text: string }[];
    isError?: boolean;
  };
  const text = result.content[0]!.text;
  return result.isError ? ({ error: text } as any) : JSON.parse(text);
}

function stored(locator: string, suffix = "") {
  const dot = locator.lastIndexOf(".");
  return records.records
    .get(locator.slice(0, dot))
    ?.get(locator.slice(dot + 1) + suffix) as
    | { data: any; markers: string[] }
    | undefined;
}

const passage = (text: string) => ({ type: "passage", passage: text });

/** Each session's readings, as the passage or text of each. */
function outline(plan: any): string[][] {
  return plan.sessions.map((s: any) =>
    s.readings.map((r: any) => r.passage ?? r.url ?? r.text)
  );
}

/** Session 1: Mark 1, Psalms 1. Session 2: Mark 2. Session 3: Mark 3. */
function threeSessions(extra: Record<string, unknown> = {}) {
  return call("createReadingPlan", {
    title: "Mark",
    sessions: [
      { readings: [passage("Mark 1"), passage("Psalm 1")] },
      { readings: [passage("Mark 2")] },
      { readings: [passage("Mark 3")] },
    ],
    ...extra,
  });
}

async function brandingWithLibrary() {
  const branding = await call("createCustomBranding", {
    name: "Grace Fellowship Bible",
    kind: "sample",
    preparedFor: "Grace Fellowship",
    domain: "gracefellowship.org",
  });
  const library = await call("createContentLibrary", { branding: branding.id });
  expect(library.error).toBeUndefined();
  return {
    id: branding.id as string,
    locator: new URL(branding.link).searchParams.get("customization")!,
  };
}

describe("a reading plan in the user's own account", () => {
  it("is made finished, with its details, paces and sessions", async () => {
    const plan = await call("createReadingPlan", {
      title: "Mark in a Week",
      description: "The shortest gospel.",
      coverImage: COVER_URL,
      paces: ["every-other-day", "once-daily"],
      sessions: [
        {
          note: "Who does Mark say Jesus is?",
          readings: [
            { ...passage("Mark 1:1-20"), note: "Watch for “at once”." },
            { type: "link", url: VIDEO_URL },
          ],
        },
        { readings: [{ type: "note", text: "Rest today." }] },
      ],
    });

    expect(plan).toMatchObject({
      title: "Mark in a Week",
      description: "The shortest gospel.",
      published: true,
      inLibraryOf: null,
      paces: [{ id: "once-daily" }, { id: "every-other-day" }],
      sessionCount: 2,
      readingCount: 3,
      sessions: [
        {
          number: 1,
          note: "Who does Mark say Jesus is?",
          readings: [
            {
              number: 1,
              type: "passage",
              passage: "Mark 1:1-20",
              note: "Watch for “at once”.",
            },
            { number: 2, type: "link", title: "Mark overview" },
          ],
        },
        { number: 2, readings: [{ type: "note", text: "Rest today." }] },
      ],
    });
    expect(plan.coverImage).toMatch(/^https:\/\/files\.test\/user_me\//);
    expect(new URL(plan.shareLink).pathname).toBe(
      `/en/reading-plan/${encodeURIComponent(plan.readingPlan)}/mark-in-a-week`
    );

    // The app opens the plan's own entry, and lists plans from its metadata.
    const entry = stored(plan.readingPlan)!;
    expect(entry.markers).toEqual([PUBLIC_READING_PLAN_MARKER]);
    expect(entry.data).toMatchObject({
      status: "complete",
      defaultCadenceId: "once-daily",
    });
    const metadata = stored(plan.readingPlan, "_metadata")!;
    expect(metadata.markers).toEqual([PUBLIC_READING_PLAN_METADATA_MARKER]);
    const { sessions, ...rest } = entry.data;
    expect(metadata.data).toEqual(rest);
    const ids = sessions.flatMap((s: any) => [
      s.id,
      ...s.readings.map((r: any) => r.id),
    ]);
    expect(new Set(ids).size).toBe(5);
  });

  it("starts as a draft when it has nothing to read, until it's published", async () => {
    const plan = await call("createReadingPlan", { title: "Mark" });
    expect(plan.published).toBe(false);
    expect(
      (await call("publishReadingPlan", { readingPlan: plan.readingPlan }))
        .error
    ).toMatch(/at least one reading/);

    const filled = await call("updateReadingPlan", {
      readingPlan: plan.shareLink,
      changes: [
        {
          action: "addSessions",
          sessions: [{ readings: [passage("Mark 1")] }],
        },
      ],
    });
    expect(filled.published).toBe(false);
    expect((await call("listReadingPlans")).readingPlans[0].published).toBe(
      false
    );

    const published = await call("publishReadingPlan", {
      readingPlan: plan.readingPlan,
    });
    expect(published.published).toBe(true);
    expect(stored(plan.readingPlan, "_metadata")!.data.status).toBe("complete");
    expect(
      (
        await call("publishReadingPlan", {
          readingPlan: plan.readingPlan,
          unpublish: true,
        })
      ).error
    ).toMatch(/can’t be taken back/);
  });

  it("holds a year of daily readings from one call, listed 100 sessions at a time", async () => {
    const plan = await call("createReadingPlan", {
      title: "A year in the Psalms",
      sessions: Array.from({ length: 365 }, (_, i) => ({
        readings: [passage(`Psalm ${(i % 150) + 1}`)],
      })),
    });
    expect(plan).toMatchObject({ sessionCount: 365, nextSession: 101 });
    expect(plan.sessions).toHaveLength(100);

    const last = await call("getReadingPlan", {
      readingPlan: plan.readingPlan,
      fromSession: 301,
    });
    expect(last.sessions).toHaveLength(65);
    expect(last.sessions[0].number).toBe(301);
    expect(last.nextSession).toBeUndefined();
  });

  it("refuses a reading it can't save, naming it, and too many links", async () => {
    const bad = await call("createReadingPlan", {
      title: "Mark",
      sessions: [
        { readings: [passage("Mark 1")] },
        { readings: [passage("Mark 2"), passage("Hezekiah 4")] },
      ],
    });
    expect(bad.error).toMatch(/Session 2, reading 2: .*isn’t one passage/);

    const blank = await call("createReadingPlan", {
      title: "Mark",
      sessions: [{ readings: [{ type: "note", text: "  \n " }] }],
    });
    expect(blank.error).toMatch(/text/);

    const links = await call("createReadingPlan", {
      title: "Videos",
      sessions: Array.from({ length: 51 }, () => ({
        readings: [{ type: "link", url: VIDEO_URL }],
      })),
    });
    expect(links.error).toMatch(/at most 50 links; this one has 51/);
    expect(records.calls.some((c) => c.procedure === "getLinkPreview")).toBe(
      false
    );
    expect((await call("listReadingPlans")).readingPlans).toEqual([]);
  });
});

describe("changing a reading plan in one call", () => {
  it("applies session and reading changes together, by their numbers before the call", async () => {
    const plan = await threeSessions();

    const result = await call("updateReadingPlan", {
      readingPlan: plan.readingPlan,
      title: "Mark, slowly",
      paces: ["twice-daily"],
      changes: [
        { action: "deleteSessions", sessions: [2] },
        { action: "moveReading", session: 1, reading: 2, toSession: 3 },
        {
          action: "updateReading",
          session: 1,
          reading: 1,
          passage: "Mark 1:1-20",
        },
        {
          action: "addReadings",
          session: 3,
          before: 1,
          readings: [{ type: "note", text: "Pray first." }],
        },
        { action: "updateSession", session: 3, note: "What stood out?" },
        { action: "moveSession", session: 3, before: 1 },
        {
          action: "addSessions",
          after: 1,
          sessions: [{ readings: [passage("Mark 4")] }],
        },
      ],
    });

    expect(result).toMatchObject({
      title: "Mark, slowly",
      paces: [{ id: "twice-daily" }],
    });
    expect(outline(result)).toEqual([
      ["Pray first.", "Mark 3", "Psalms 1"],
      ["Mark 1:1-20"],
      ["Mark 4"],
    ]);
    expect(result.sessions[0].note).toBe("What stood out?");
    expect(stored(plan.readingPlan, "_metadata")!.data).toMatchObject({
      title: "Mark, slowly",
      defaultCadenceId: "twice-daily",
    });
  });

  it("keeps readers' progress on readings that stay in their session", async () => {
    const plan = await threeSessions();
    const saved = () => stored(plan.readingPlan)!.data;
    const progress = {
      ...createReadingPlanProgress(saved(), "user_reader", "progress", 1),
      sessions: saved().sessions.map((session: any) => ({
        sessionId: session.id,
        completedReadingIds: session.readings.map((r: any) => r.id),
        partialChapters: [],
      })),
    };

    await call("updateReadingPlan", {
      readingPlan: plan.readingPlan,
      changes: [
        { action: "updateReading", session: 2, reading: 1, passage: "Mark 5" },
        { action: "moveReading", session: 1, reading: 2, before: 1 },
        { action: "moveSession", session: 3, before: 1 },
      ],
    });

    expect(planCompletion(saved(), progress)).toMatchObject({
      doneReadings: 4,
      totalReadings: 4,
      doneSessions: 3,
    });
  });

  it("refuses a plan that would grow past its limits", async () => {
    const plan = await threeSessions();
    const session = stored(plan.readingPlan)!.data.sessions[1];
    const add = {
      readingPlan: plan.readingPlan,
      changes: [
        {
          action: "addSessions",
          sessions: [{ readings: [passage("Mark 4")] }],
        },
      ],
    };

    stored(plan.readingPlan)!.data.sessions = Array(1000).fill(session);
    expect((await call("updateReadingPlan", add)).error).toMatch(
      /at most 1000 sessions; this would make 1001/
    );
    stored(plan.readingPlan)!.data.sessions = [
      { ...session, readings: Array(2000).fill(session.readings[0]) },
    ];
    expect((await call("updateReadingPlan", add)).error).toMatch(
      /at most 2000 readings; this would make 2001/
    );
  });

  it("drops sessions left empty, but won't leave a published plan with nothing", async () => {
    const plan = await threeSessions();

    const result = await call("updateReadingPlan", {
      readingPlan: plan.readingPlan,
      changes: [{ action: "deleteReadings", session: 2, readings: [1] }],
    });
    expect(outline(result)).toEqual([["Mark 1", "Psalms 1"], ["Mark 3"]]);

    const emptied = await call("updateReadingPlan", {
      readingPlan: plan.readingPlan,
      changes: [{ action: "deleteSessions", sessions: [1, 2] }],
    });
    expect(emptied.error).toMatch(/nothing to read/);
    expect(stored(plan.readingPlan)!.data.sessions).toHaveLength(2);
  });

  it("saves nothing when any change can't be made", async () => {
    const plan = await threeSessions();
    const before = structuredClone(stored(plan.readingPlan)!.data);
    const remove = { action: "deleteSessions", sessions: [2] };

    const cases: [unknown, RegExp][] = [
      [
        { action: "moveSession", session: 2, before: 1 },
        /Change 2 \(moveSession\): session 2 is deleted by an earlier change/,
      ],
      [
        { action: "updateSession", session: 4, note: "Hi" },
        /the plan had 3 sessions, so it has no session 4/,
      ],
      [
        { action: "deleteReadings", session: 1, readings: [3] },
        /session 1 had 2 readings, so it has no reading 3/,
      ],
      [
        { action: "updateReading", session: 1, reading: 2, text: "Hi" },
        /Reading 2 of session 1 is a passage step, which has no text/,
      ],
      [
        { action: "moveReading", session: 1, reading: 1 },
        /with before or after/,
      ],
    ];
    for (const [change, message] of cases) {
      const result = await call("updateReadingPlan", {
        readingPlan: plan.readingPlan,
        changes: [remove, change],
      });
      expect(result.error).toMatch(message);
    }
    expect(stored(plan.readingPlan)!.data).toEqual(before);
  });

  it("refuses changes when the plan was saved since it was read, or while working", async () => {
    const plan = await threeSessions();
    const bump = () => {
      stored(plan.readingPlan)!.data.updatedAtMs += 1000;
    };
    bump();

    const stale = await call("updateReadingPlan", {
      readingPlan: plan.readingPlan,
      title: "Mine",
      ifUnchangedSince: plan.updatedAt,
    });
    expect(stale.error).toMatch(/has been changed since/);

    duringCoverDownload = bump;
    const raced = await call("updateReadingPlan", {
      readingPlan: plan.readingPlan,
      title: "Mine",
      coverImage: COVER_URL,
    });
    expect(raced.error).toMatch(/saved by someone else while/);
    expect(stored(plan.readingPlan)!.data.title).toBe("Mark");
  });

  it("won't touch someone else's plan, or something that isn't one", async () => {
    const plan = await threeSessions();
    const theirs = {
      ...stored(plan.readingPlan)!.data,
      recordName: "user_craig",
      address: "plan_theirs",
    };
    records.put("user_craig", "plan_theirs", theirs, [
      PUBLIC_READING_PLAN_MARKER,
    ]);
    // Says it's the user's own plan, so changing it would overwrite that.
    records.put("user_craig", "plan_fake", stored(plan.readingPlan)!.data, [
      PUBLIC_READING_PLAN_MARKER,
    ]);
    const playlist = await call("createPlaylist", { title: "Psalms" });

    const cases: [string, RegExp][] = [
      ["user_craig.plan_theirs", /belongs to someone else/],
      ["user_craig.plan_fake", /isn’t a reading plan/],
      [playlist.playlist, /isn’t a reading plan/],
      [playlist.shareLink, /isn’t a Seed Bible reading plan/],
      ["user_me.nothing", /couldn’t be found/],
    ];
    for (const [readingPlan, message] of cases) {
      expect(
        (await call("updateReadingPlan", { readingPlan, title: "Mine" })).error
      ).toMatch(message);
      expect(
        (await call("deleteReadingPlan", { readingPlan, confirm: true })).error
      ).toMatch(message);
    }
    expect(stored("user_craig.plan_theirs")!.data.title).toBe("Mark");
    expect(stored(plan.readingPlan)).toBeDefined();
    expect(
      (await call("getReadingPlan", { readingPlan: "user_craig.plan_theirs" }))
        .title
    ).toBe("Mark");
  });
});

describe("a save that stops between the plan and its list entry", () => {
  const listed = async (args = {}) =>
    (await call("listReadingPlans", args)).readingPlans.map((p: any) => [
      p.title,
      p.published,
    ]);

  it("tries the list entry again before giving up", async () => {
    failMetadataWrites = 1;
    const plan = await threeSessions();
    expect(plan.error).toBeUndefined();
    expect(await listed()).toEqual([["Mark", true]]);
  });

  it("says a new plan was saved, with the id to finish it by", async () => {
    failMetadataWrites = 2;
    const { error } = await threeSessions();
    expect(error).toMatch(/was saved/);
    const id = /its id is (\S+)\)/.exec(error)![1]!;
    expect(await listed()).toEqual([]);

    await call("updateReadingPlan", { readingPlan: id, title: "Mark" });
    expect(await listed()).toEqual([["Mark", true]]);
  });

  it("says an update was saved, rather than inviting a second one", async () => {
    const plan = await threeSessions();
    failMetadataWrites = 2;
    const { error } = await call("updateReadingPlan", {
      readingPlan: plan.readingPlan,
      changes: [
        {
          action: "addSessions",
          sessions: [{ readings: [passage("Mark 4")] }],
        },
      ],
    });
    expect(error).toMatch(/was saved .*Don’t .*send the same changes again/);
    expect(stored(plan.readingPlan)!.data.sessions).toHaveLength(4);
  });

  it("is repaired by publishing or unpublishing again", async () => {
    const branding = await brandingWithLibrary();
    const plan = await threeSessions({ brandingId: branding.id });
    const library = { brandingId: branding.id };

    for (const unpublish of [false, true]) {
      const args = { readingPlan: plan.readingPlan, unpublish };
      failMetadataWrites = 2;
      expect((await call("publishReadingPlan", args)).error).toMatch(
        /was saved/
      );
      expect(await listed(library)).toEqual([["Mark", unpublish]]);

      const retried = await call("publishReadingPlan", args);
      expect(retried.published).toBe(!unpublish);
      expect(await listed(library)).toEqual([["Mark", !unpublish]]);

      // Nothing left to repair, so asking once more changes nothing.
      const again = await call("publishReadingPlan", args);
      expect(again.updatedAt).toBe(retried.updatedAt);
    }
  });
});

describe("deleteReadingPlan", () => {
  it("deletes only once confirmed, with the user's own progress through it", async () => {
    const plan = await threeSessions();
    const other = await threeSessions({ title: "Mark again" });
    for (const [address, locator] of [
      ["progress_1", plan.readingPlan],
      ["progress_2", other.readingPlan],
    ]) {
      records.put(
        USER,
        address,
        { planId: `rp_${locator.replace(".", "_")}` },
        ["publicRead:readingPlanProgress"]
      );
    }

    const unconfirmed = await call("deleteReadingPlan", {
      readingPlan: plan.readingPlan,
    });
    expect(unconfirmed.error).toMatch(/Nothing was deleted/);
    expect(stored(plan.readingPlan)).toBeDefined();

    const deleted = await call("deleteReadingPlan", {
      readingPlan: plan.readingPlan,
      confirm: true,
    });
    expect(deleted).toEqual({ deleted: plan.readingPlan, title: "Mark" });
    expect(stored(plan.readingPlan)).toBeUndefined();
    expect(stored(plan.readingPlan, "_metadata")).toBeUndefined();
    expect(records.get(USER, "progress_1")).toBeUndefined();
    expect(records.get(USER, "progress_2")).toBeDefined();
    expect(
      (await call("listReadingPlans")).readingPlans.map((p: any) => p.title)
    ).toEqual(["Mark again"]);
  });
});

describe("a reading plan in a branding's content library", () => {
  it("is a private draft until it's published, and can go back to one", async () => {
    const branding = await brandingWithLibrary();
    const plan = await threeSessions({ brandingId: branding.id });
    expect(plan).toMatchObject({
      published: false,
      inLibraryOf: branding.locator,
    });
    expect(new URL(plan.shareLink).searchParams.get("customization")).toBe(
      branding.locator
    );
    const markers = () => [
      ...stored(plan.readingPlan)!.markers,
      ...stored(plan.readingPlan, "_metadata")!.markers,
    ];
    const draftMarkers = [
      CONTENT_READING_PLAN_DRAFT_MARKER,
      CONTENT_READING_PLAN_DRAFT_METADATA_MARKER,
    ];
    expect(markers()).toEqual(draftMarkers);

    const published = await call("publishReadingPlan", {
      readingPlan: plan.readingPlan,
    });
    expect(published.published).toBe(true);
    expect(markers()).toEqual([
      PUBLIC_READING_PLAN_MARKER,
      PUBLIC_READING_PLAN_METADATA_MARKER,
    ]);
    expect(stored(plan.readingPlan)!.data.publishedAtMs).toBeGreaterThan(0);

    const draft = await call("publishReadingPlan", {
      readingPlan: plan.readingPlan,
      unpublish: true,
    });
    expect(draft.published).toBe(false);
    expect(markers()).toEqual(draftMarkers);
  });

  it("is listed with the library's, not the user's own, and can be deleted", async () => {
    const branding = await brandingWithLibrary();
    // The list is newest first by millisecond, and two calls can land in the
    // same one; the clock moves between saves so the order is always decided.
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    let first, second;
    try {
      first = await threeSessions({ brandingId: branding.id });
      vi.setSystemTime(Date.now() + 1000);
      await call("publishReadingPlan", { readingPlan: first.readingPlan });
      vi.setSystemTime(Date.now() + 1000);
      second = await threeSessions({ brandingId: branding.id });
    } finally {
      vi.useRealTimers();
    }
    const list = async () =>
      (
        await call("listReadingPlans", { brandingId: branding.id })
      ).readingPlans.map((p: any) => [p.readingPlan, p.published]);

    expect(await list()).toEqual([
      [second.readingPlan, false],
      [first.readingPlan, true],
    ]);
    expect((await call("listReadingPlans")).readingPlans).toEqual([]);

    await call("deleteReadingPlan", {
      readingPlan: first.readingPlan,
      confirm: true,
    });
    expect(await list()).toEqual([[second.readingPlan, false]]);
  });

  it("comes off the chapters Discover shows it on when it's deleted", async () => {
    const branding = await brandingWithLibrary();
    const plan = await threeSessions({ brandingId: branding.id });
    // Passages are chosen in the app; the tools have to keep up with them.
    const passages = [{ book: "MRK", chapter: 1 }];
    stored(plan.readingPlan)!.data.passages = passages;
    stored(plan.readingPlan, "_metadata")!.data.passages = passages;
    const record = plan.readingPlan.split(".")[0];

    await call("publishReadingPlan", { readingPlan: plan.readingPlan });
    expect(records.get(record, "ch.MRK.1")).toMatchObject({
      entries: [{ collection: { locator: plan.readingPlan } }],
    });

    await call("deleteReadingPlan", {
      readingPlan: plan.readingPlan,
      confirm: true,
    });
    expect(records.get(record, "ch.MRK.1")).toBeUndefined();
  });
});
