import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  CONTENT_PLAYLIST_DRAFT_MARKER,
  PUBLIC_PLAYLIST_MARKER,
} from "../../../packages/seed-bible/seed-bible/managers/customContent/schema";
import { createBibleMcpServer } from "../../../workers/seed-bible-mcp/src/mcp";
import { noteHtml } from "../../../workers/seed-bible-mcp/src/playlist-tools";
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

async function connect() {
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url === COVER_URL) {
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
    { userId: USER, sessionKey: records.createSession(USER) }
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

  it("adds steps where asked, deletes steps and changes details", async () => {
    const created = await call("createPlaylist", {
      title: "Psalms",
      steps: [{ type: "passage", passage: "Psalm 23" }],
    });

    const added = await call("addPlaylistSteps", {
      playlist: created.shareLink,
      position: 1,
      steps: [
        { type: "note", text: "Read slowly." },
        { type: "passage", passage: "Romans 8:38-9:2" },
      ],
    });
    expect(added.steps.map((s: any) => s.passage ?? s.text)).toEqual([
      "Read slowly.",
      "Romans 8:38-9:2",
      "Psalms 23",
    ]);

    await call("deletePlaylistSteps", {
      playlist: created.playlist,
      steps: [1],
    });
    const updated = await call("updatePlaylist", {
      playlist: created.playlist,
      title: "Psalms of Trust",
      description: "Two weeks of comfort.",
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

    const twoPassages = await call("addPlaylistSteps", {
      playlist: created.playlist,
      steps: [{ type: "passage", passage: "John 3:16; Psalm 23" }],
    });
    expect(twoPassages.error).toMatch(/isn’t one passage/);
    const noPassage = await call("addPlaylistSteps", {
      playlist: created.playlist,
      steps: [{ type: "passage", passage: "Hezekiah 4" }],
    });
    expect(noPassage.error).toMatch(/isn’t one passage/);
    const noStep = await call("deletePlaylistSteps", {
      playlist: created.playlist,
      steps: [1],
    });
    expect(noStep.error).toMatch(/has 0 steps, so it has no step 1/);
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

    const theirs = await call("addPlaylistSteps", {
      playlist: "user_craig.playlist_theirs",
      steps: [{ type: "note", text: "Hi" }],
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
    const first = await call("createPlaylist", {
      brandingId: sample.id,
      title: "Romans",
      steps: [{ type: "passage", passage: "Romans 1" }],
    });
    await call("publishPlaylist", { playlist: first.playlist });
    const second = await call("createPlaylist", {
      brandingId: sample.id,
      title: "Mark",
    });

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

    await call("addPlaylistSteps", {
      playlist: empty.playlist,
      steps: [{ type: "passage", passage: "Mark 1" }],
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

describe("changing a playlist's steps", () => {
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

  it("updates a passage step, keeping what isn't passed and removing what's null", async () => {
    const series = await seriesWithSteps();

    const result = await call("updatePlaylistStep", {
      playlist: series.playlist,
      step: 1,
      passage: "John 3:1-21",
      note: "You must be born again.",
    });

    expect(result.steps[0]).toEqual({
      number: 1,
      type: "passage",
      passage: "John 3:1-21",
      noteTitle: "Main point",
      note: "You must be born again.",
    });
    expect(storedPlaylist(series.playlist)!.data.items[0]).toEqual({
      type: "bible-verse",
      ref: { bookId: "JHN", chapter: 3, verse: 1, endVerse: 21 },
      note: "<p>You must be born again.</p>",
      noteTitle: "Main point",
    });

    await call("updatePlaylistStep", {
      playlist: series.playlist,
      step: 1,
      note: null,
    });
    expect(storedPlaylist(series.playlist)!.data.items[0]).toEqual({
      type: "bible-verse",
      ref: { bookId: "JHN", chapter: 3, verse: 1, endVerse: 21 },
    });
  });

  it("updates a link step, fetching the new page's preview", async () => {
    const series = await seriesWithSteps();
    const nextSermon = "https://www.youtube.com/watch?v=living-water";
    records.linkPreviews.set(nextSermon, { title: "Living Water" });

    await call("updatePlaylistStep", {
      playlist: series.playlist,
      step: 2,
      url: nextSermon,
      title: null,
      transcript: true,
    });

    expect(storedPlaylist(series.playlist)!.data.items[1]).toEqual({
      type: "link",
      url: nextSermon,
      embed: true,
      preview: { title: "Living Water" },
      transcript: true,
    });
  });

  it("updates a note step", async () => {
    const series = await seriesWithSteps();

    const result = await call("updatePlaylistStep", {
      playlist: series.playlist,
      step: 3,
      text: "Who do you say Jesus is?",
    });

    expect(result.steps[2]).toEqual({
      number: 3,
      type: "note",
      title: "Discuss",
      text: "Who do you say Jesus is?",
    });
  });

  it("refuses fields the step doesn't have, and steps that aren't there", async () => {
    const series = await seriesWithSteps();

    const wrongKind = await call("updatePlaylistStep", {
      playlist: series.playlist,
      step: 3,
      passage: "John 4",
    });
    expect(wrongKind.error).toMatch(
      /Step 3 is a note step, which has no passage/
    );
    const missing = await call("updatePlaylistStep", {
      playlist: series.playlist,
      step: 4,
      text: "Hi",
    });
    expect(missing.error).toMatch(/has 3 steps, so it has no step 4/);
    const nothing = await call("updatePlaylistStep", {
      playlist: series.playlist,
      step: 1,
    });
    expect(nothing.error).toMatch(/at least one field/);
    expect(storedSteps(series.playlist)).toEqual([
      "JHN 1",
      SERMON_URL,
      "<p>Who is Jesus to you?</p>",
    ]);
  });

  it("moves a step forward or back, shifting the steps between", async () => {
    const series = await seriesWithSteps();

    await call("movePlaylistStep", {
      playlist: series.playlist,
      step: 3,
      to: 1,
    });
    expect(storedSteps(series.playlist)).toEqual([
      "<p>Who is Jesus to you?</p>",
      "JHN 1",
      SERMON_URL,
    ]);

    await call("movePlaylistStep", {
      playlist: series.playlist,
      step: 1,
      to: 3,
    });
    expect(storedSteps(series.playlist)).toEqual([
      "JHN 1",
      SERMON_URL,
      "<p>Who is Jesus to you?</p>",
    ]);

    const tooFar = await call("movePlaylistStep", {
      playlist: series.playlist,
      step: 1,
      to: 4,
    });
    expect(tooFar.error).toMatch(/no step 4/);
  });

  it("deletes several steps at once", async () => {
    const series = await seriesWithSteps();

    const result = await call("deletePlaylistSteps", {
      playlist: series.playlist,
      steps: [1, 3],
    });

    expect(result.stepCount).toBe(1);
    expect(storedSteps(series.playlist)).toEqual([SERMON_URL]);
  });
});

describe("noteHtml", () => {
  it("keeps paragraphs and line breaks, and escapes markup", () => {
    expect(noteHtml("One\ntwo\n\n<b>three</b> & four")).toBe(
      "<p>One<br>two</p><p>&lt;b&gt;three&lt;/b&gt; &amp; four</p>"
    );
  });
});
