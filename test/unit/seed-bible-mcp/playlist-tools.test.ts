import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  CONTENT_PLAYLIST_DRAFT_MARKER,
  PUBLIC_PLAYLIST_MARKER,
} from "../../../packages/seed-bible/seed-bible/managers/customContent/schema";
import { createBibleMcpServer } from "../../../workers/seed-bible-mcp/src/mcp";
import { noteHtml } from "../../../workers/seed-bible-mcp/src/steps";
import { FakeImportService, FakeRecordsServer } from "./harness";

const USER = "user_me";
const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13,
]);
const COVER_URL = "https://church.example/series/john.png";
const SERMON_URL = "https://www.youtube.com/watch?v=born-again";

let records: FakeRecordsServer;
let importer: FakeImportService;
let client: Client;
/** Runs while the cover image downloads, as something else could happen then. */
let duringCoverDownload: (() => void) | null;

async function connect() {
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url === COVER_URL) {
      duringCoverDownload?.();
      return new Response(PNG, { headers: { "Content-Type": "image/png" } });
    }
    return importer.fetch(input, init);
  };
  const server = createBibleMcpServer(
    {
      recordsEndpoint: records.endpoint,
      fetch: fetchImpl,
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
}

async function call(name: string, args: Record<string, unknown> = {}) {
  const result = (await client.callTool({ name, arguments: args })) as {
    content: { type: string; text: string }[];
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
  };
  const text = result.content[0]!.text;
  if (result.isError) return { error: text } as any;
  if (result.structuredContent) {
    expect(result.structuredContent).toEqual(JSON.parse(text));
  }
  return JSON.parse(text);
}

/** The record and markers a playlist is stored with. */
function storedPlaylist(locator: string) {
  const dot = locator.lastIndexOf(".");
  const item = records.records
    .get(locator.slice(0, dot))
    ?.get(locator.slice(dot + 1));
  return item as { data: any; markers: string[] } | undefined;
}

beforeEach(async () => {
  records = new FakeRecordsServer();
  importer = new FakeImportService(records);
  duringCoverDownload = null;
  records.linkPreviews.set(SERMON_URL, {
    title: "You Must Be Born Again",
    imageUrl: "https://i.ytimg.com/vi/born-again/hq.jpg",
    meta: { author_name: "Grace Fellowship" },
  });
  await connect();
});

afterEach(async () => {
  await client.close();
});

describe("a playlist in the user's own account", () => {
  it("is made with its title, description, cover and steps, and is public right away", async () => {
    const result = await call("createPlaylist", {
      title: "Life in His Name",
      description: "Our summer series through John.",
      coverImage: COVER_URL,
      steps: [
        {
          type: "passage",
          passage: "John 3:1-21",
          noteTitle: "Main point",
          note: "New life comes from God.\n\nNot from trying harder.",
        },
        { type: "link", url: SERMON_URL },
        { type: "note", title: "Discuss", text: "What does <new> mean?" },
      ],
    });

    expect(result).toMatchObject({
      title: "Life in His Name",
      description: "Our summer series through John.",
      published: true,
      inLibraryOf: null,
      stepCount: 3,
      steps: [
        {
          number: 1,
          type: "passage",
          passage: "John 3:1-21",
          noteTitle: "Main point",
          note: "New life comes from God.\n\nNot from trying harder.",
        },
        {
          number: 2,
          type: "link",
          url: SERMON_URL,
          title: "You Must Be Born Again",
        },
        {
          number: 3,
          type: "note",
          title: "Discuss",
          text: "What does <new> mean?",
        },
      ],
    });
    expect(result.coverImage).toMatch(/^https:\/\/files\.test\/user_me\//);
    expect(result.playlist).toMatch(/^user_me\.playlist_/);
    const link = new URL(result.shareLink);
    expect(link.origin).toBe("https://seedbible.org");
    expect(link.pathname).toBe(
      `/en/playlist/${encodeURIComponent(result.playlist)}/life-in-his-name`
    );
    expect(link.search).toBe("");

    const stored = storedPlaylist(result.playlist)!;
    expect(stored.markers).toEqual([PUBLIC_PLAYLIST_MARKER]);
    expect(stored.data.items).toEqual([
      {
        type: "bible-verse",
        ref: { bookId: "JHN", chapter: 3, verse: 1, endVerse: 21 },
        note: "<p>New life comes from God.</p><p>Not from trying harder.</p>",
        noteTitle: "Main point",
      },
      {
        type: "link",
        url: SERMON_URL,
        embed: true,
        preview: {
          title: "You Must Be Born Again",
          imageUrl: "https://i.ytimg.com/vi/born-again/hq.jpg",
          author: "Grace Fellowship",
        },
      },
      {
        type: "html",
        title: "Discuss",
        html: "<p>What does &lt;new&gt; mean?</p>",
      },
    ]);
    expect(stored.data.draft).toBeUndefined();
  });

  it("adds steps where asked, and changes details and steps together", async () => {
    const created = await call("createPlaylist", {
      title: "Psalms",
      steps: [{ type: "passage", passage: "Psalm 23" }],
    });

    const added = await call("updatePlaylist", {
      playlist: created.shareLink,
      changes: [
        {
          action: "add",
          before: 1,
          steps: [
            { type: "note", text: "Read slowly." },
            { type: "passage", passage: "Romans 8:38-9:2" },
          ],
        },
      ],
    });
    expect(added.steps.map((s: any) => s.passage ?? s.text)).toEqual([
      "Read slowly.",
      "Romans 8:38-9:2",
      "Psalms 23",
    ]);

    const updated = await call("updatePlaylist", {
      playlist: created.playlist,
      title: "Psalms of Trust",
      description: "Two weeks of comfort.",
      changes: [{ action: "delete", steps: [1] }],
    });
    expect(updated).toMatchObject({
      title: "Psalms of Trust",
      description: "Two weeks of comfort.",
      stepCount: 2,
    });
    expect(storedPlaylist(created.playlist)!.data.items[0].ref).toEqual({
      bookId: "ROM",
      chapter: 8,
      endChapter: 9,
      verse: 38,
      endVerse: 2,
    });

    const listed = await call("listPlaylists");
    expect(listed.playlists).toEqual([
      expect.objectContaining({
        playlist: created.playlist,
        title: "Psalms of Trust",
        stepCount: 2,
        published: true,
      }),
    ]);
  });

  it("refuses steps it can't save, and leaves the playlist as it was", async () => {
    const created = await call("createPlaylist", { title: "Psalms" });

    const twoPassages = await call("updatePlaylist", {
      playlist: created.playlist,
      changes: [
        {
          action: "add",
          steps: [{ type: "passage", passage: "John 3:16; Psalm 23" }],
        },
      ],
    });
    expect(twoPassages.error).toMatch(/isn’t one passage/);
    const noPassage = await call("updatePlaylist", {
      playlist: created.playlist,
      changes: [
        {
          action: "add",
          steps: [{ type: "passage", passage: "Hezekiah 4" }],
        },
      ],
    });
    expect(noPassage.error).toMatch(/isn’t one passage/);
    const oneUnreadable = await call("updatePlaylist", {
      playlist: created.playlist,
      changes: [
        {
          action: "add",
          steps: [{ type: "passage", passage: "Romans 8:28; Romans 8:99" }],
        },
      ],
    });
    expect(oneUnreadable.error).toMatch(/isn’t one passage/);
    const noStep = await call("updatePlaylist", {
      playlist: created.playlist,
      changes: [{ action: "delete", steps: [1] }],
    });
    expect(noStep.error).toMatch(/had 0 steps, so it has no step 1/);
    expect(storedPlaylist(created.playlist)!.data.items).toEqual([]);
  });

  it("won't change someone else's playlist, or something that isn't one", async () => {
    records.put(
      "user_craig",
      "playlist_theirs",
      {
        id: "playlist_theirs",
        recordName: "user_craig",
        authorUserId: "user_craig",
        title: "Craig's",
        description: null,
        items: [],
        createdAtMs: 1,
        updatedAtMs: 1,
      },
      [PUBLIC_PLAYLIST_MARKER]
    );

    const theirs = await call("updatePlaylist", {
      playlist: "user_craig.playlist_theirs",
      changes: [{ action: "add", steps: [{ type: "note", text: "Hi" }] }],
    });
    expect(theirs.error).toMatch(/belongs to someone else/);
    expect(
      (await call("getPlaylist", { playlist: "user_craig.playlist_theirs" }))
        .title
    ).toBe("Craig's");
    expect(
      (await call("getPlaylist", { playlist: "user_me.nothing_here" })).error
    ).toMatch(/couldn’t be found/);
    expect(
      (
        await call("getPlaylist", {
          playlist: "https://www.youtube.com/playlist?list=PL1",
        })
      ).error
    ).toMatch(/isn’t a Seed Bible playlist/);
  });

  it("can't be taken back to a draft", async () => {
    const created = await call("createPlaylist", { title: "Psalms" });

    const result = await call("publishPlaylist", {
      playlist: created.playlist,
      unpublish: true,
    });

    expect(result.error).toMatch(/always public/);
  });
});

describe("a sermon series for a sample's showcase", () => {
  async function createSampleWithLibrary() {
    const sample = await call("createCustomBranding", {
      name: "Grace Fellowship Bible",
      kind: "sample",
      preparedFor: "Grace Fellowship",
      domain: "gracefellowship.org",
    });
    expect(sample.error).toBeUndefined();
    const library = await call("createContentLibrary", { branding: sample.id });
    expect(library.error).toBeUndefined();
    const locator = new URL(sample.link).searchParams.get("customization")!;
    return { ...sample, locator };
  }

  it("is made in the sample's library as a draft, published, and featured", async () => {
    const sample = await createSampleWithLibrary();
    const series = await call("createPlaylist", {
      brandingId: sample.id,
      title: "Life in His Name",
      steps: [
        { type: "passage", passage: "John 3:1-21" },
        { type: "link", url: SERMON_URL },
      ],
    });
    expect(series).toMatchObject({
      published: false,
      inLibraryOf: sample.locator,
    });
    expect(storedPlaylist(series.playlist)!.markers).toEqual([
      CONTENT_PLAYLIST_DRAFT_MARKER,
    ]);
    expect(new URL(series.shareLink).searchParams.get("customization")).toBe(
      sample.locator
    );

    const asDraft = await call("createBrandingShowcase", {
      brandingId: sample.id,
      playlist: series.shareLink,
    });
    expect(asDraft.error).toMatch(/is a draft/);

    const published = await call("publishPlaylist", {
      playlist: series.playlist,
    });
    expect(published.published).toBe(true);
    const stored = storedPlaylist(series.playlist)!;
    expect(stored.markers).toEqual([PUBLIC_PLAYLIST_MARKER]);
    expect(stored.data.draft).toBeUndefined();

    const showcase = await call("createBrandingShowcase", {
      brandingId: sample.id,
      playlist: series.shareLink,
    });
    expect(showcase.error).toBeUndefined();
    expect(showcase.playlistLink).toContain(
      encodeURIComponent(series.playlist)
    );
  });

  it("lists the library's drafts and published playlists, newest first", async () => {
    const sample = await createSampleWithLibrary();
    // "Newest" is by millisecond, and two calls can land in the same one; the
    // clock moves a second between saves so the order is always decided.
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    let first, second;
    try {
      first = await call("createPlaylist", {
        brandingId: sample.id,
        title: "Romans",
        steps: [{ type: "passage", passage: "Romans 1" }],
      });
      vi.setSystemTime(Date.now() + 1000);
      await call("publishPlaylist", { playlist: first.playlist });
      vi.setSystemTime(Date.now() + 1000);
      second = await call("createPlaylist", {
        brandingId: sample.id,
        title: "Mark",
      });
    } finally {
      vi.useRealTimers();
    }

    const listed = await call("listPlaylists", { brandingId: sample.id });

    expect(listed.playlists.map((p: any) => [p.playlist, p.published])).toEqual(
      [
        [second.playlist, false],
        [first.playlist, true],
      ]
    );
    expect((await call("listPlaylists")).playlists).toEqual([]);
  });

  it("isn't published without a title and a step, and can go back to a draft", async () => {
    const sample = await createSampleWithLibrary();
    const empty = await call("createPlaylist", {
      brandingId: sample.id,
      title: "Mark",
    });

    expect(
      (await call("publishPlaylist", { playlist: empty.playlist })).error
    ).toMatch(/at least one step/);

    await call("updatePlaylist", {
      playlist: empty.playlist,
      changes: [
        { action: "add", steps: [{ type: "passage", passage: "Mark 1" }] },
      ],
    });
    await call("publishPlaylist", { playlist: empty.playlist });
    const draft = await call("publishPlaylist", {
      playlist: empty.playlist,
      unpublish: true,
    });
    expect(draft.published).toBe(false);
    expect(storedPlaylist(empty.playlist)!.markers).toEqual([
      CONTENT_PLAYLIST_DRAFT_MARKER,
    ]);
  });

  it("says to create a library first", async () => {
    const sample = await call("createCustomBranding", {
      name: "Grace Fellowship Bible",
      kind: "sample",
      preparedFor: "Grace Fellowship",
      domain: "gracefellowship.org",
    });

    const result = await call("createPlaylist", {
      brandingId: sample.id,
      title: "Life in His Name",
    });

    expect(result.error).toMatch(/createContentLibrary/);
  });
});

describe("changing a playlist's steps in one call", () => {
  async function seriesWithSteps() {
    return call("createPlaylist", {
      title: "Life in His Name",
      steps: [
        {
          type: "passage",
          passage: "John 1:1-18",
          noteTitle: "Main point",
          note: "The Word became flesh.",
        },
        { type: "link", url: SERMON_URL, title: "Week 1" },
        { type: "note", title: "Discuss", text: "Who is Jesus to you?" },
      ],
    });
  }

  /** Each stored step's kind and what it's about, in order. */
  function storedSteps(locator: string) {
    return storedPlaylist(locator)!.data.items.map((item: any) =>
      item.type === "bible-verse"
        ? `${item.ref.bookId} ${item.ref.chapter}`
        : item.type === "link"
          ? item.url
          : item.html
    );
  }

  function edit(locator: string, changes: unknown[], extra = {}) {
    return call("updatePlaylist", { playlist: locator, changes, ...extra });
  }

  it("applies adds, updates, moves and deletes together, with one save", async () => {
    const series = await seriesWithSteps();
    const saves = () =>
      records.calls.filter(
        (c) =>
          c.procedure === "recordData" &&
          c.input.address === series.playlist.split(".")[1]
      ).length;
    const before = saves();

    const result = await edit(series.playlist, [
      { action: "delete", steps: [2] },
      { action: "update", step: 1, passage: "John 3:1-21" },
      { action: "move", step: 3, before: 1 },
      {
        action: "add",
        after: 1,
        steps: [{ type: "passage", passage: "John 4:1-26" }],
      },
    ]);

    expect(result.steps.map((s: any) => s.passage ?? s.text)).toEqual([
      "Who is Jesus to you?",
      "John 3:1-21",
      "John 4:1-26",
    ]);
    expect(storedSteps(series.playlist)).toEqual([
      "<p>Who is Jesus to you?</p>",
      "JHN 3",
      "JHN 4",
    ]);
    expect(saves() - before).toBe(1);
  });

  it("reads every step number as it was before the call", async () => {
    const series = await seriesWithSteps();

    // Deleting step 1 first doesn't make step 3 the second step's number.
    await edit(series.playlist, [
      { action: "delete", steps: [1] },
      { action: "update", step: 3, text: "Who do you say Jesus is?" },
    ]);

    expect(storedSteps(series.playlist)).toEqual([
      SERMON_URL,
      "<p>Who do you say Jesus is?</p>",
    ]);
  });

  it("keeps the order of several adds after the same step", async () => {
    const series = await seriesWithSteps();

    await edit(series.playlist, [
      {
        action: "add",
        after: 1,
        steps: [{ type: "note", text: "A" }],
      },
      {
        action: "add",
        after: 1,
        steps: [{ type: "note", text: "B" }],
      },
      { action: "add", before: 3, steps: [{ type: "note", text: "C" }] },
      { action: "add", before: 3, steps: [{ type: "note", text: "D" }] },
    ]);

    expect(storedSteps(series.playlist)).toEqual([
      "JHN 1",
      "<p>A</p>",
      "<p>B</p>",
      SERMON_URL,
      "<p>C</p>",
      "<p>D</p>",
      "<p>Who is Jesus to you?</p>",
    ]);
  });

  it("updates a passage step, keeping what isn't passed and removing what's null", async () => {
    const series = await seriesWithSteps();

    const result = await edit(series.playlist, [
      {
        action: "update",
        step: 1,
        passage: "John 3:1-21",
        note: "You must be born again.",
      },
    ]);
    expect(result.steps[0]).toEqual({
      number: 1,
      type: "passage",
      passage: "John 3:1-21",
      noteTitle: "Main point",
      note: "You must be born again.",
    });

    await edit(series.playlist, [{ action: "update", step: 1, note: null }]);
    expect(storedPlaylist(series.playlist)!.data.items[0]).toEqual({
      type: "bible-verse",
      ref: { bookId: "JHN", chapter: 3, verse: 1, endVerse: 21 },
    });
  });

  it("updates a link step, fetching the new page's preview", async () => {
    const series = await seriesWithSteps();
    const nextSermon = "https://www.youtube.com/watch?v=living-water";
    records.linkPreviews.set(nextSermon, { title: "Living Water" });

    await edit(series.playlist, [
      {
        action: "update",
        step: 2,
        url: nextSermon,
        title: null,
        transcript: true,
      },
    ]);

    expect(storedPlaylist(series.playlist)!.data.items[1]).toEqual({
      type: "link",
      url: nextSermon,
      embed: true,
      preview: { title: "Living Water" },
      transcript: true,
    });
  });

  it("saves nothing when any change can't be made", async () => {
    const series = await seriesWithSteps();
    const unchanged = ["JHN 1", SERMON_URL, "<p>Who is Jesus to you?</p>"];

    const cases: [unknown[], RegExp][] = [
      [
        [
          { action: "delete", steps: [1] },
          { action: "update", step: 3, passage: "John 4" },
        ],
        /Step 3 is a note step, which has no passage/,
      ],
      [
        [
          { action: "delete", steps: [1] },
          { action: "update", step: 4, text: "Hi" },
        ],
        /had 3 steps, so it has no step 4/,
      ],
      [
        [
          { action: "delete", steps: [2] },
          { action: "move", step: 1, after: 2 },
        ],
        /Change 2 \(move\): step 2 is deleted by an earlier change/,
      ],
      [
        [
          { action: "move", step: 1, before: 2 },
          { action: "update", step: 1 },
        ],
        /pass at least one field/,
      ],
      [[{ action: "move", step: 1 }], /with before or after/],
      [[{ action: "move", step: 2, after: 2 }], /next to itself/],
    ];
    for (const [changes, message] of cases) {
      expect((await edit(series.playlist, changes)).error).toMatch(message);
    }
    expect(storedSteps(series.playlist)).toEqual(unchanged);
  });

  it("refuses changes made against an old read of the playlist", async () => {
    const series = await seriesWithSteps();
    // Someone reorders it in the app after the agent read it.
    const stored = storedPlaylist(series.playlist)!;
    stored.data.items.reverse();
    stored.data.updatedAtMs += 1000;

    const stale = await edit(
      series.playlist,
      [{ action: "delete", steps: [1] }],
      { ifUnchangedSince: series.updatedAt }
    );
    expect(stale.error).toMatch(/has been changed since/);
    expect(storedSteps(series.playlist)).toHaveLength(3);

    const fresh = await call("getPlaylist", { playlist: series.playlist });
    const result = await edit(
      series.playlist,
      [{ action: "delete", steps: [1] }],
      { ifUnchangedSince: fresh.updatedAt }
    );
    expect(result.stepCount).toBe(2);
    expect(storedSteps(series.playlist)).toEqual([SERMON_URL, "JHN 1"]);
  });

  it("keeps the order of several moves after the same step", async () => {
    const series = await call("createPlaylist", {
      title: "Six",
      steps: ["1", "2", "3", "4", "5", "6"].map((text) => ({
        type: "note",
        text,
      })),
    });

    const result = await edit(series.playlist, [
      { action: "move", step: 5, after: 2 },
      { action: "move", step: 6, after: 2 },
    ]);

    expect(result.steps.map((s: any) => s.text)).toEqual([
      "1",
      "2",
      "5",
      "6",
      "3",
      "4",
    ]);
  });

  it("refuses adding more than 50 steps in one call before fetching anything", async () => {
    const series = await seriesWithSteps();
    const previews = () =>
      records.calls.filter((c) => c.procedure === "getLinkPreview").length;
    const before = previews();

    const result = await edit(
      series.playlist,
      Array.from({ length: 5 }, () => ({
        action: "add",
        steps: Array.from({ length: 50 }, () => ({
          type: "link",
          url: SERMON_URL,
        })),
      }))
    );

    expect(result.error).toMatch(/at most 50 steps; these changes add 250/);
    expect(previews() - before).toBe(0);
    expect(storedSteps(series.playlist)).toHaveLength(3);
  });

  it("refuses a step list that would grow past 200, counting deletes, before fetching anything", async () => {
    const series = await seriesWithSteps();
    const stored = storedPlaylist(series.playlist)!;
    stored.data.items = Array.from({ length: 195 }, () => ({
      type: "html",
      html: "<p>More</p>",
    }));
    const previews = () =>
      records.calls.filter((c) => c.procedure === "getLinkPreview").length;
    const before = previews();
    const link = { type: "link", url: SERMON_URL };

    const tooMany = await edit(series.playlist, [
      { action: "add", steps: Array.from({ length: 6 }, () => link) },
    ]);
    expect(tooMany.error).toMatch(/at most 200 steps; this would make 201/);
    expect(previews() - before).toBe(0);

    const fits = await edit(series.playlist, [
      { action: "delete", steps: [1] },
      { action: "add", steps: Array.from({ length: 6 }, () => link) },
    ]);
    expect(fits.stepCount).toBe(200);
  });

  it("refuses to save when the playlist is saved by someone else while it works", async () => {
    const series = await seriesWithSteps();
    const stored = storedPlaylist(series.playlist)!;
    duringCoverDownload = () => {
      // Someone reorders it in the app while the cover downloads.
      stored.data.items.reverse();
      stored.data.updatedAtMs += 1000;
    };

    const result = await call("updatePlaylist", {
      playlist: series.playlist,
      ifUnchangedSince: series.updatedAt,
      coverImage: COVER_URL,
      changes: [{ action: "delete", steps: [1] }],
    });

    expect(result.error).toMatch(/saved by someone else while/);
    expect(storedSteps(series.playlist)).toEqual([
      "<p>Who is Jesus to you?</p>",
      SERMON_URL,
      "JHN 1",
    ]);
    expect(storedPlaylist(series.playlist)!.data.heroImageUrl).toBeNull();
  });
});

describe("getPlaylist", () => {
  it("shows a formatted note's lists and headings as lines of text", async () => {
    const created = await call("createPlaylist", { title: "Prayer" });
    storedPlaylist(created.playlist)!.data.items = [
      {
        type: "html",
        html: "<h2>This week</h2><ul><li><p>Pray</p></li><li><p>Read <strong>John 3</strong></p></li></ul><p>Then rest.</p><p>Amen.</p>",
      },
    ];

    const result = await call("getPlaylist", { playlist: created.playlist });

    expect(result.steps[0].text).toBe(
      "This week\n\n- Pray\n- Read John 3\n\nThen rest.\n\nAmen."
    );
  });
});

describe("noteHtml", () => {
  it("keeps paragraphs and line breaks, and escapes markup", () => {
    expect(noteHtml("One\ntwo\n\n<b>three</b> & four")).toBe(
      "<p>One<br>two</p><p>&lt;b&gt;three&lt;/b&gt; &amp; four</p>"
    );
  });
});
