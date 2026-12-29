import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {} from "../../../workers/seed-bible-mcp/src/branding";
import { CUSTOMIZATION_MARKER } from "../../../packages/seed-bible/seed-bible/managers/customizationModel";
import {
  CONTENT_CHAPTER_MARKER,
  CONTENT_ITEM_MARKER,
  CONTENT_LIBRARY_MARKER,
} from "../../../packages/seed-bible/seed-bible/managers/customContent/schema";
import {
  createBibleMcpServer,
  type BibleMcpOptions,
} from "../../../workers/seed-bible-mcp/src/mcp";
import { FakeImportService, FakeRecordsServer } from "./harness";

const USER = "user_me";
const LIBRARY = "seedbible-content-lib1";

let records: FakeRecordsServer;
let client: Client;

function branding(recordName: string, id: string, overrides = {}) {
  return {
    id,
    name: `Branding ${id}`,
    variants: [
      {
        id: `${id}_light`,
        name: "Light",
        baseTheme: "light",
        themes: {},
        highlightColors: {},
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    defaultVariantId: `${id}_light`,
    createdAt: 1,
    updatedAt: 1,
    ...(recordName === USER ? {} : { studioId: recordName }),
    ...overrides,
  };
}

async function connect(options: BibleMcpOptions = {}) {
  await client?.close();
  const server = createBibleMcpServer(
    {
      recordsEndpoint: records.endpoint,
      fetch: records.fetch,
      ...options,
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

async function callTool(name: string, args: Record<string, unknown> = {}) {
  const result = (await client.callTool({ name, arguments: args })) as {
    content: { type: string; text: string }[];
    isError?: boolean;
  };
  const text = result.content[0]!.text;
  if (result.isError) return { error: text };
  return JSON.parse(text);
}

/** A library for c_lib, made directly in the fake server. */
function seedLibrary() {
  records.recordOwners.set(LIBRARY, "studio_a");
  records.put(
    "studio_a",
    "c_lib",
    branding("studio_a", "c_lib", { contentRecordName: LIBRARY }),
    [CUSTOMIZATION_MARKER]
  );
  records.put(
    LIBRARY,
    "manifest",
    {
      schemaVersion: 1,
      name: "Grace Library",
      customizationLocator: "studio_a.c_lib",
      defaultAuthor: "Grace Church",
      categories: [
        { id: "cat_sermons", name: "Sermons" },
        { id: "cat_music", name: "Worship" },
      ],
      futureSetting: "kept",
      updatedAt: 1,
    },
    [CONTENT_LIBRARY_MARKER]
  );
}

const chapter = (key: string) => records.get(LIBRARY, `ch.${key}`) as any;

/**
 * `base`, except saving or deleting the items with these ids fails, the way
 * CasualOS answers when it's asked too often.
 */
function writesFailFor(base: typeof fetch, ...itemIds: string[]): typeof fetch {
  return async (input, init) => {
    if (typeof init?.body === "string" && init.body.includes('"item.')) {
      const { procedure, input: args } = JSON.parse(init.body);
      if (
        (procedure === "recordData" || procedure === "eraseData") &&
        itemIds.some((id) => args.address === `item.${id}`)
      ) {
        return Response.json({
          success: false,
          errorCode: "rate_limit_exceeded",
          errorMessage: "Too many requests.",
        });
      }
    }
    return base(input, init);
  };
}

/**
 * How the MCP server read items since call `since`, before it first wrote
 * to the library: listing the whole library, or getting items one by one.
 * (With the import service, the service lists the library after that.)
 */
function itemReadsBeforeWriting(since: number) {
  const calls = records.calls.slice(since);
  const firstWrite = calls.findIndex(
    (c) => c.procedure === "recordData" || c.procedure === "eraseData"
  );
  const reads = calls.slice(0, firstWrite);
  return {
    listings: reads.filter(
      (c) =>
        c.procedure === "listData" && c.input.marker === CONTENT_ITEM_MARKER
    ).length,
    gets: reads
      .filter(
        (c) => c.procedure === "getData" && c.input.address.startsWith("item.")
      )
      .map((c) => c.input.address as string),
  };
}

beforeEach(async () => {
  records = new FakeRecordsServer();
  records.addStudio("studio_a", { [USER]: "admin" }, "Grace");
  records.addStudio("studio_b", { [USER]: "member", user_x: "admin" });
  records.put("studio_a", "c_new", branding("studio_a", "c_new"), [
    CUSTOMIZATION_MARKER,
  ]);
  records.put("studio_b", "c_member", branding("studio_b", "c_member"), [
    CUSTOMIZATION_MARKER,
  ]);
  records.put(USER, "c_own", branding(USER, "c_own"), [CUSTOMIZATION_MARKER]);
  seedLibrary();
  records.linkPreviews.set("https://grace.example/sermons/born-again", {
    title: "Born Again — John 3:1-21",
    description: "Nicodemus comes to Jesus by night.",
    imageUrl: "https://grace.example/thumb.jpg",
    meta: { author: "Pastor Sam" },
  });
  await connect();
});

afterEach(async () => {
  await client?.close();
});

describe("creating a library", () => {
  it("creates one in the branding’s studio and links it to the branding", async () => {
    const result = await callTool("createContentLibrary", {
      branding: "c_new",
      categories: ["Sermons", "sermons", "Kids"],
      defaultAuthor: "Grace Church",
    });
    expect(result).toMatchObject({
      created: true,
      name: "Branding c_new",
      categories: [
        { id: expect.stringMatching(/^cat_/), name: "Sermons" },
        { id: expect.stringMatching(/^cat_/), name: "Kids" },
      ],
    });
    const saved = records.get("studio_a", "c_new") as any;
    expect(saved.contentRecordName).toMatch(/^seedbible-content-/);
    expect(records.recordOwners.get(saved.contentRecordName)).toBe("studio_a");
    expect(records.get(saved.contentRecordName, "manifest")).toMatchObject({
      schemaVersion: 1,
      customizationLocator: "studio_a.c_new",
      defaultAuthor: "Grace Church",
    });
    expect(
      records.calls.find((c) => c.procedure === "createRecord")!.input
    ).toMatchObject({ studioId: "studio_a" });
  });

  it("creates a personal branding’s library under the person", async () => {
    await callTool("createContentLibrary", { branding: "c_own" });
    expect(
      records.calls.find((c) => c.procedure === "createRecord")!.input
    ).toMatchObject({ ownerId: USER });
  });

  it("refuses a second library, and team members who aren’t admins", async () => {
    expect(
      (await callTool("createContentLibrary", { branding: "c_lib" })).error
    ).toContain("already has a content library");
    expect(
      (await callTool("createContentLibrary", { branding: "c_member" })).error
    ).toContain("Only an admin");
  });

  it("says how to start when a branding has no library", async () => {
    expect(
      (await callTool("listContent", { branding: "c_new" })).error
    ).toContain("createContentLibrary()");
  });
});

describe("adding and publishing content", () => {
  it("adds a link with its preview and publishes it beside its passages", async () => {
    const result = await callTool("addContent", {
      branding: "c_lib",
      url: "https://grace.example/sermons/born-again",
      categories: ["sermons", "Missing"],
      publish: true,
    });
    expect(result.added).toMatchObject({
      title: "Born Again — John 3:1-21",
      status: "published",
      passages: ["John 3:1-21"],
      categories: ["Sermons"],
      author: "Pastor Sam",
      image: "https://grace.example/thumb.jpg",
    });
    expect(result.unknownCategories).toEqual(["Missing"]);
    expect(chapter("JHN.3").entries).toEqual([
      expect.objectContaining({
        itemId: result.added.id,
        verses: Array.from({ length: 21 }, (_, i) => i + 1),
        categoryIds: ["cat_sermons"],
      }),
    ]);
    expect(records.get(LIBRARY, "chapters")).toMatchObject({
      chapters: { "JHN.3": 1 },
    });
    expect(
      records.records.get(LIBRARY)!.get(`item.${result.added.id}`)!.markers
    ).toEqual([CONTENT_ITEM_MARKER]);
    expect(records.records.get(LIBRARY)!.get("ch.JHN.3")!.markers).toEqual([
      CONTENT_CHAPTER_MARKER,
    ]);
  });

  it("saves a draft by default, and refuses duplicates and bad passages", async () => {
    const first = await callTool("addContent", {
      branding: "c_lib",
      url: "https://www.youtube.com/watch?v=vid1",
      title: "Psalm 23 sung",
      description: "A song.",
      image: "https://img.example/1.jpg",
      passages: ["Psalm 23"],
    });
    expect(first.added).toMatchObject({
      status: "draft",
      passages: ["Psalms 23"],
    });
    expect(chapter("PSA.23")).toBeUndefined();
    expect(
      (
        await callTool("addContent", {
          branding: "c_lib",
          url: "https://youtu.be/vid1",
        })
      ).error
    ).toContain(first.added.id);
    expect(
      (
        await callTool("addContent", {
          branding: "c_lib",
          url: "https://example.org/x",
          passages: ["Hezekiah 3"],
        })
      ).error
    ).toContain("Hezekiah 3");
  });

  it("moves a published item when its passages change, and takes it down", async () => {
    const { added } = await callTool("addContent", {
      branding: "c_lib",
      url: "https://example.org/a",
      title: "A",
      description: "",
      passages: ["John 3"],
      publish: true,
    });
    const moved = await callTool("updateContent", {
      branding: "c_lib",
      itemId: added.id,
      passages: ["John 4:1-26"],
      title: "The woman at the well",
    });
    expect(moved.updated).toMatchObject({
      title: "The woman at the well",
      passages: ["John 4:1-26"],
      status: "published",
    });
    expect(chapter("JHN.3")).toBeUndefined();
    expect(chapter("JHN.4").entries[0]).toMatchObject({
      title: "The woman at the well",
      author: "Grace Church",
    });

    expect(
      await callTool("unpublishContent", {
        branding: "c_lib",
        itemIds: [added.id, "nope"],
      })
    ).toEqual({ unpublished: [added.id], notFound: ["nope"] });
    expect(chapter("JHN.4")).toBeUndefined();
    expect(records.get(LIBRARY, "chapters")).toMatchObject({
      chapters: {},
    });

    expect(
      (
        await callTool("updateContent", {
          branding: "c_lib",
          itemId: added.id,
          passages: [],
          status: "published",
        })
      ).error
    ).toContain("needs at least one passage");
  });

  it("features an item at the top of the reader and stops featuring it", async () => {
    const { added } = await callTool("addContent", {
      branding: "c_lib",
      url: "https://example.org/a",
      title: "A",
      description: "",
      passages: ["John 3"],
      featured: true,
      publish: true,
    });
    expect(added.featured).toBe(true);
    expect(chapter("JHN.3").entries[0]).toMatchObject({ featured: true });

    const unfeatured = await callTool("updateContent", {
      branding: "c_lib",
      itemId: added.id,
      featured: false,
    });
    expect(unfeatured.updated.featured).toBeUndefined();
    expect(chapter("JHN.3").entries[0].featured).toBeUndefined();

    await callTool("updateContent", {
      branding: "c_lib",
      itemId: added.id,
      featured: true,
    });
    expect(chapter("JHN.3").entries[0]).toMatchObject({ featured: true });
  });

  it("features an item on the Today screen apart from the reader", async () => {
    const { added } = await callTool("addContent", {
      branding: "c_lib",
      url: "https://example.org/a",
      title: "A",
      description: "",
      passages: ["John 3"],
      featuredOnToday: true,
      publish: true,
    });
    expect(added.featuredOnToday).toBe(true);
    expect(added.featured).toBeUndefined();
    const today = () =>
      (records.get(LIBRARY, "featured") as any).entries.map(
        (entry: { title: string }) => entry.title
      );
    expect(today()).toEqual(["A"]);
    expect(chapter("JHN.3").entries[0].featured).toBeUndefined();

    const { updated } = await callTool("updateContent", {
      branding: "c_lib",
      itemId: added.id,
      featuredOnToday: false,
      featured: true,
    });
    expect(updated.featuredOnToday).toBeUndefined();
    expect(today()).toEqual([]);
    expect(chapter("JHN.3").entries[0]).toMatchObject({ featured: true });
  });

  it("changes many items in one call, saving the ones it can", async () => {
    const { items } = await callTool("addContentFromLinks", {
      branding: "c_lib",
      links: ["a", "b", "c"].map((name) => ({
        url: `https://example.org/${name}`,
        title: name.toUpperCase(),
        description: "",
        passages: ["John 3"],
      })),
      publish: true,
    });
    const [a, b, c] = items.map((item: any) => item.id);

    const result = await callTool("updateContent", {
      branding: "c_lib",
      items: [
        { itemId: a, passages: ["John 5"], categories: ["Sermons", "Poetry"] },
        { itemId: b, title: "Bee" },
        { itemId: c, passages: ["Hezekiah 3"] },
        { itemId: "nope", title: "?" },
        { itemId: a, title: "Again" },
      ],
    });
    expect(result.updated).toMatchObject([
      { id: a, passages: ["John 5"], categories: ["Sermons"] },
      { id: b, title: "Bee", passages: ["John 3"] },
    ]);
    expect(result.unknownCategories).toEqual(["Poetry"]);
    expect(result.failed).toEqual([
      { itemId: c, error: expect.stringContaining("Hezekiah 3") },
      {
        itemId: "nope",
        error: expect.stringContaining('no item with id "nope"'),
      },
      { itemId: a, error: expect.stringContaining("more than once") },
    ]);
    expect(
      chapter("JHN.3")
        .entries.map((entry: any) => entry.title)
        .sort()
    ).toEqual(["Bee", "C"]);
    expect(chapter("JHN.5").entries).toMatchObject([{ title: "A" }]);
    expect(records.get(LIBRARY, `item.${c}`)).toMatchObject({
      references: [{ book: "JHN", chapter: 3 }],
    });
  });

  it("saves and publishes the rest of a batch when some items can’t be saved", async () => {
    const { items } = await callTool("addContentFromLinks", {
      branding: "c_lib",
      links: ["a", "b", "c"].map((name) => ({
        url: `https://example.org/${name}`,
        title: name.toUpperCase(),
        description: "",
        passages: ["John 3"],
      })),
      publish: true,
    });
    const [a, b, c] = items.map((item: any) => item.id);
    await connect({ fetch: writesFailFor(records.fetch, b) });

    const result = await callTool("updateContent", {
      branding: "c_lib",
      items: [
        { itemId: a, status: "draft" },
        { itemId: b, status: "draft" },
        { itemId: c, passages: ["John 5"] },
      ],
    });
    expect(result.updated.map((item: any) => item.id)).toEqual([a, c]);
    expect(result.failed).toEqual([
      { itemId: b, error: expect.stringContaining("Too many requests") },
    ]);
    // A is taken down and C moved; B, which couldn't be saved, stays as it was.
    expect(chapter("JHN.3").entries).toMatchObject([{ title: "B" }]);
    expect(chapter("JHN.5").entries).toMatchObject([{ title: "C" }]);
    expect(records.get(LIBRARY, `item.${b}`)).toMatchObject({
      status: "published",
    });
  });

  it("publishes the items that saved before saying one couldn’t be, so trying again finishes the job", async () => {
    const { items } = await callTool("addContentFromLinks", {
      branding: "c_lib",
      links: ["a", "b"].map((name, i) => ({
        url: `https://example.org/${name}`,
        title: name.toUpperCase(),
        description: "",
        passages: [`John ${i + 3}`],
      })),
      publish: true,
    });
    const [a, b] = items.map((item: any) => item.id);
    await connect({ fetch: writesFailFor(records.fetch, b) });

    expect(
      (
        await callTool("unpublishContent", {
          branding: "c_lib",
          itemIds: [a, b],
        })
      ).error
    ).toContain("Too many requests");
    expect(chapter("JHN.3")).toBeUndefined();
    expect(chapter("JHN.4").entries).toMatchObject([{ title: "B" }]);

    await connect();
    expect(
      await callTool("unpublishContent", {
        branding: "c_lib",
        itemIds: [a, b],
      })
    ).toEqual({ unpublished: [b] });
    expect(chapter("JHN.3")).toBeUndefined();
    expect(chapter("JHN.4")).toBeUndefined();
  });

  it("refuses more than 200 items at once, and saves nothing when none can be changed", async () => {
    expect(
      (
        await callTool("updateContent", {
          branding: "c_lib",
          items: Array.from({ length: 201 }, (_, i) => ({
            itemId: `item-${i}`,
            title: "T",
          })),
        })
      ).error
    ).toContain("<=200 items");

    const callsBefore = records.calls.length;
    expect(
      await callTool("updateContent", {
        branding: "c_lib",
        items: [{ itemId: "nope", title: "?" }],
      })
    ).toEqual({
      updated: [],
      failed: [
        {
          itemId: "nope",
          error: expect.stringContaining('no item with id "nope"'),
        },
      ],
    });
    expect(
      records.calls
        .slice(callsBefore)
        .filter((c) => c.procedure === "recordData")
    ).toEqual([]);
  });

  it("takes one item’s changes or many, not both", async () => {
    expect(
      (
        await callTool("updateContent", {
          branding: "c_lib",
          itemId: "x",
          items: [{ itemId: "y", title: "Y" }],
        })
      ).error
    ).toContain("not both");
    expect(
      (await callTool("updateContent", { branding: "c_lib", title: "Y" })).error
    ).toContain("Say which item");
  });

  it("adds and removes passages, and publishes what’s waiting for review", async () => {
    const { added } = await callTool("addContent", {
      branding: "c_lib",
      url: "https://example.org/b",
      title: "B",
      description: "",
    });
    expect(added.passages).toEqual([]);
    await callTool("updateContent", {
      branding: "c_lib",
      itemId: added.id,
      addPassages: ["Romans 8", "Romans 12:1-2"],
      status: "needs_review",
    });
    const updated = await callTool("updateContent", {
      branding: "c_lib",
      itemId: added.id,
      removePassages: ["Rom 8"],
    });
    expect(updated.updated.passages).toEqual(["Romans 12:1-2"]);

    const published = await callTool("publishContent", {
      branding: "c_lib",
      allNeedingReview: true,
    });
    expect(published.published.map((i: any) => i.id)).toEqual([added.id]);
    expect(chapter("ROM.12").entries[0].verses).toEqual([1, 2]);
  });

  it("deletes items and takes them off Seed Bible", async () => {
    const { added } = await callTool("addContent", {
      branding: "c_lib",
      url: "https://example.org/c",
      title: "C",
      description: "",
      passages: ["Acts 2"],
      publish: true,
    });
    expect(chapter("ACT.2")).toBeDefined();
    expect(
      await callTool("deleteContent", {
        branding: "c_lib",
        itemIds: [added.id],
      })
    ).toEqual({ deleted: [added.id] });
    expect(records.get(LIBRARY, `item.${added.id}`)).toBeUndefined();
    expect(chapter("ACT.2")).toBeUndefined();
  });

  it("takes the items it deleted off Seed Bible before saying one couldn’t be, so trying again finishes the job", async () => {
    const { items } = await callTool("addContentFromLinks", {
      branding: "c_lib",
      links: [
        ["a", "John 3"],
        ["b", "John 4"],
        ["c", "John 3"],
      ].map(([name, passage]) => ({
        url: `https://example.org/${name}`,
        title: name!.toUpperCase(),
        description: "",
        passages: [passage],
      })),
      publish: true,
    });
    const [a, b] = items.map((item: any) => item.id);
    await connect({ fetch: writesFailFor(records.fetch, b) });

    expect(
      (await callTool("deleteContent", { branding: "c_lib", itemIds: [a, b] }))
        .error
    ).toContain("Too many requests");
    expect(records.get(LIBRARY, `item.${a}`)).toBeUndefined();
    expect(chapter("JHN.3").entries).toMatchObject([{ title: "C" }]);
    expect(chapter("JHN.4").entries).toMatchObject([{ title: "B" }]);

    await connect();
    expect(
      await callTool("deleteContent", { branding: "c_lib", itemIds: [a, b] })
    ).toEqual({ deleted: [b], notFound: [a] });
    expect(chapter("JHN.3").entries).toMatchObject([{ title: "C" }]);
    expect(chapter("JHN.4")).toBeUndefined();
  });

  it("rebuilds everything readers see on request", async () => {
    records.put(LIBRARY, "ch.GEN.1", { stale: true }, [CONTENT_CHAPTER_MARKER]);
    await callTool("publishContent", {
      branding: "c_lib",
      rebuildAll: true,
    });
    expect(chapter("GEN.1")).toBeUndefined();
  });
});

describe("listing content", () => {
  beforeEach(async () => {
    for (const [url, title, passages, categories, publish] of [
      ["https://e.org/1", "Love", ["1 Cor 13"], ["Sermons"], true],
      ["https://e.org/2", "Born again", ["John 3:1-8"], ["Sermons"], false],
      ["https://e.org/3", "God so loved", ["John 3:16"], ["Worship"], true],
    ] as const) {
      await callTool("addContent", {
        branding: "c_lib",
        url,
        title,
        description: "",
        passages,
        categories,
        publish,
      });
    }
  });

  it("filters by status, category, passage and text", async () => {
    const titles = async (args: Record<string, unknown>) =>
      (await callTool("listContent", { branding: "c_lib", ...args })).items.map(
        (i: any) => i.title
      );
    expect(await titles({})).toHaveLength(3);
    expect(await titles({ status: "draft" })).toEqual(["Born again"]);
    expect((await titles({ category: "sermons" })).sort()).toEqual([
      "Born again",
      "Love",
    ]);
    expect((await titles({ passage: "John 3" })).sort()).toEqual([
      "Born again",
      "God so loved",
    ]);
    expect(await titles({ passage: "John 3:10-20" })).toEqual(["God so loved"]);
    expect(await titles({ search: "LOVE" })).toHaveLength(2);
    const page = await callTool("listContent", {
      branding: "c_lib",
      limit: 2,
    });
    expect(page).toMatchObject({ total: 3, nextOffset: 2 });
  });

  it("summarizes the library", async () => {
    const library = await callTool("getContentLibrary", {
      branding: "Branding c_lib",
    });
    expect(library).toMatchObject({
      name: "Grace Library",
      defaultAuthor: "Grace Church",
      categories: [
        { id: "cat_sermons", name: "Sermons" },
        { id: "cat_music", name: "Worship" },
      ],
      items: {
        total: 3,
        byStatus: { published: 2, draft: 1 },
      },
      published: {
        chaptersWithContent: 2,
        chaptersInBible: 1189,
      },
      canImportPlaylists: false,
    });
    expect(library.currentImport).toBeUndefined();
  });

  it("shows one item in full", async () => {
    const [first] = (
      await callTool("listContent", { branding: "c_lib", search: "Love" })
    ).items;
    const since = records.calls.length;
    const item = await callTool("getContentItem", {
      branding: "c_lib",
      itemId: first.id,
    });
    expect(item).toMatchObject({
      id: first.id,
      passageDetails: [expect.objectContaining({ source: "owner" })],
    });
    // It reads just that item, rather than listing the library.
    expect(
      records.calls
        .slice(since)
        .filter(
          (c) =>
            (c.procedure === "listData" &&
              c.input.marker === CONTENT_ITEM_MARKER) ||
            (c.procedure === "getData" && c.input.address.startsWith("item."))
        )
        .map((c) => c.input.address ?? "listing")
    ).toEqual([`item.${first.id}`]);

    expect(
      (await callTool("getContentItem", { branding: "c_lib", itemId: "nope" }))
        .error
    ).toContain('no item with id "nope"');
  });

  it("edits settings and categories, keeping fields it doesn’t know", async () => {
    const result = await callTool("updateContentLibrary", {
      branding: "c_lib",
      name: "Renamed",
      defaultAuthor: null,
      autoPublish: true,
      addCategories: [{ name: "Kids", hiddenByDefault: true }],
      updateCategories: [{ category: "Worship", name: "Music" }],
      removeCategories: ["cat_sermons"],
    });
    expect(result).toMatchObject({
      name: "Renamed",
      defaultAuthor: null,
      autoPublish: true,
      categories: [
        { id: "cat_music", name: "Music" },
        { name: "Kids", hiddenByDefault: true },
      ],
      itemsTakenOffRemovedCategories: 2,
    });
    expect(records.get(LIBRARY, "manifest")).toMatchObject({
      futureSetting: "kept",
    });
    // The published one's chapter is rebuilt without the category.
    expect(chapter("1CO.13").entries[0].categoryIds).toEqual([]);
    expect(
      (
        await callTool("updateContentLibrary", {
          branding: "c_lib",
          addCategories: [{ name: "music" }],
        })
      ).error
    ).toContain("already a category");
  });
});

describe("adding links", () => {
  it("adds links directly, reading previews and the passages they name", async () => {
    const result = await callTool("addContentFromLinks", {
      branding: "c_lib",
      links: [
        { url: "https://grace.example/sermons/born-again" },
        {
          url: "https://example.org/psalm",
          title: "The Shepherd",
          description: "A study.",
          passages: ["Psalm 23"],
          categories: ["Worship"],
        },
        {
          url: "https://example.org/nothing",
          title: "Untitled",
          description: "",
        },
        { url: "https://example.org/psalm/" },
        { url: "mailto:someone@example.org" },
      ],
      categories: ["Sermons"],
      publish: true,
    });
    expect(result).toMatchObject({
      added: 3,
      published: 2,
      duplicatesInRequest: 1,
      invalidLinks: ["mailto:someone@example.org"],
    });
    const byTitle = Object.fromEntries(
      result.items.map((i: any) => [i.title, i])
    );
    expect(byTitle["Born Again — John 3:1-21"]).toMatchObject({
      status: "published",
      categories: ["Sermons"],
      author: "Pastor Sam",
    });
    expect(byTitle["The Shepherd"]).toMatchObject({
      categories: ["Worship"],
      passages: ["Psalms 23"],
    });
    expect(byTitle.Untitled.status).toBe("needs_review");
    expect(result.needPassages).toEqual([byTitle.Untitled.id]);
    expect(chapter("PSA.23").entries).toHaveLength(1);

    const again = await callTool("addContentFromLinks", {
      branding: "c_lib",
      links: [{ url: "https://example.org/psalm" }],
    });
    expect(again).toEqual({ added: 0, alreadyInLibrary: 1 });
  });

  it("limits direct adds without the import service", async () => {
    const links = Array.from({ length: 26 }, (_, i) => ({
      url: `https://example.org/${i}`,
    }));
    const result = await callTool("addContentFromLinks", {
      branding: "c_lib",
      links,
    });
    expect(result.error).toMatch(/links|25/);
  });
});

describe("with the import service", () => {
  let importer: FakeImportService;

  beforeEach(async () => {
    importer = new FakeImportService(records);
    await connect({
      fetch: importer.fetch,
      contentImportUrl: importer.url,
    });
  });

  it("imports many links in the background", async () => {
    const links = Array.from({ length: 30 }, (_, i) => ({
      url: `https://example.org/${i}`,
      ...(i === 0 ? { passages: ["John 1"], categories: ["Sermons"] } : {}),
    }));
    const result = await callTool("addContentFromLinks", {
      branding: "c_lib",
      links,
      author: "Grace",
    });
    expect(result).toMatchObject({
      queued: 30,
      importStarted: { status: "running", active: true, total: 30 },
    });
    // A shared branding's import runs as its studio's account.
    expect(importer.jobs[0]!.studioId).toBe("studio_a");
    expect(importer.jobs[0]!.items[0]).toEqual({
      url: "https://example.org/0",
      author: "Grace",
      categoryIds: ["cat_sermons"],
      references: [{ book: "JHN", chapter: 1, source: "owner", confidence: 1 }],
    });

    expect(
      await callTool("getContentImportStatus", { branding: "c_lib" })
    ).toMatchObject({ importRunning: true, import: { waiting: 30 } });
    expect(
      (
        await callTool("addContentFromLinks", {
          branding: "c_lib",
          links: [{ url: "https://example.org/more" }],
          inBackground: true,
        })
      ).error
    ).toContain("already has an import running");
    expect(
      await callTool("cancelContentImport", { branding: "c_lib" })
    ).toMatchObject({ cancelled: true, import: { status: "cancelled" } });
    expect(
      await callTool("getContentImportStatus", { branding: "c_lib" })
    ).toMatchObject({ importRunning: false });
  });

  it("publishes through the import service", async () => {
    await callTool("addContent", {
      branding: "c_lib",
      url: "https://example.org/a",
      title: "A",
      description: "",
      passages: ["Mark 1"],
      publish: true,
    });
    expect(importer.publishCalls).toEqual([
      { contentRecordName: LIBRARY, keys: ["MRK.1"] },
    ]);
    expect(chapter("MRK.1").entries).toHaveLength(1);
  });

  it("rebuilds once for many changed items, reading only those items", async () => {
    const { items } = await callTool("addContentFromLinks", {
      branding: "c_lib",
      links: ["a", "b", "c"].map((name, i) => ({
        url: `https://example.org/${name}`,
        title: name.toUpperCase(),
        description: "",
        passages: [`Mark ${i + 1}`],
      })),
      publish: true,
    });
    const [a, b] = items.map((item: any) => item.id);
    importer.publishCalls.length = 0;
    const callsBefore = records.calls.length;

    const result = await callTool("updateContent", {
      branding: "c_lib",
      items: [
        { itemId: a, passages: ["Mark 4"] },
        { itemId: b, status: "draft" },
      ],
    });
    expect(result.updated.map((item: any) => item.id)).toEqual([a, b]);
    expect(importer.publishCalls).toHaveLength(1);
    expect(importer.publishCalls[0]!.keys!.sort()).toEqual([
      "MRK.1",
      "MRK.2",
      "MRK.4",
    ]);
    expect(chapter("MRK.1")).toBeUndefined();
    expect(chapter("MRK.2")).toBeUndefined();
    expect(chapter("MRK.4").entries).toMatchObject([{ title: "A" }]);

    // The import service lists the library to rebuild it; this server
    // shouldn't have before saving the two items.
    const calls = records.calls.slice(callsBefore);
    const firstSave = calls.findIndex((c) => c.procedure === "recordData");
    expect(
      calls
        .slice(0, firstSave)
        .filter(
          (c) =>
            c.procedure === "listData" && c.input.marker === CONTENT_ITEM_MARKER
        )
    ).toEqual([]);
    expect(
      calls
        .slice(0, firstSave)
        .filter((c) => c.procedure === "getData")
        .map((c) => c.input.address)
    ).toEqual(expect.arrayContaining([`item.${a}`, `item.${b}`]));
  });

  it("says when changes were saved but what readers see couldn’t be updated, and how to repair it", async () => {
    const { items } = await callTool("addContentFromLinks", {
      branding: "c_lib",
      links: ["a", "b"].map((name) => ({
        url: `https://example.org/${name}`,
        title: name.toUpperCase(),
        description: "",
        passages: ["Mark 1"],
      })),
      publish: true,
    });
    const [a, b] = items.map((item: any) => item.id);
    let failures = 2;
    await connect({
      contentImportUrl: importer.url,
      fetch: async (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        if (url === `${importer.url}/publish` && failures > 0) {
          failures--;
          return Response.json(
            { error: "server_error", message: "CasualOS didn’t answer." },
            { status: 502 }
          );
        }
        return importer.fetch(input, init);
      },
    });

    const batch = await callTool("updateContent", {
      branding: "c_lib",
      items: [
        { itemId: a, status: "draft" },
        { itemId: b, status: "draft" },
      ],
    });
    expect(batch.updated.map((item: any) => item.id)).toEqual([a, b]);
    expect(batch.publishError).toContain("CasualOS didn’t answer.");
    expect(batch.publishError).toContain("rebuildAll");
    expect(chapter("MRK.1").entries).toHaveLength(2);

    const single = await callTool("updateContent", {
      branding: "c_lib",
      itemId: a,
      status: "published",
    });
    expect(single.error).toContain("CasualOS didn’t answer.");
    expect(single.error).toContain("changes were saved");
    expect(single.error).toContain("rebuildAll");

    await callTool("publishContent", { branding: "c_lib", rebuildAll: true });
    expect(chapter("MRK.1").entries).toMatchObject([{ title: "A" }]);
  });

  it("unpublishes and deletes reading only the items asked for, and says which it can’t find", async () => {
    const { items } = await callTool("addContentFromLinks", {
      branding: "c_lib",
      links: ["a", "b"].map((name, i) => ({
        url: `https://example.org/${name}`,
        title: name.toUpperCase(),
        description: "",
        passages: [`Mark ${i + 1}`],
      })),
      publish: true,
    });
    const [a, b] = items.map((item: any) => item.id);

    let since = records.calls.length;
    expect(
      await callTool("unpublishContent", {
        branding: "c_lib",
        itemIds: [a, "nope"],
      })
    ).toEqual({ unpublished: [a], notFound: ["nope"] });
    expect(itemReadsBeforeWriting(since)).toEqual({
      listings: 0,
      gets: [`item.${a}`, "item.nope"],
    });

    since = records.calls.length;
    expect(
      await callTool("deleteContent", {
        branding: "c_lib",
        itemIds: [b, "nope"],
      })
    ).toEqual({ deleted: [b], notFound: ["nope"] });
    expect(itemReadsBeforeWriting(since)).toEqual({
      listings: 0,
      gets: [`item.${b}`, "item.nope"],
    });

    expect(chapter("MRK.1")).toBeUndefined();
    expect(chapter("MRK.2")).toBeUndefined();
    expect(records.get(LIBRARY, `item.${b}`)).toBeUndefined();
    expect(importer.publishCalls.slice(-2)).toEqual([
      { contentRecordName: LIBRARY, keys: ["MRK.1"] },
      { contentRecordName: LIBRARY, keys: ["MRK.2"] },
    ]);
  });

  it("lists the library instead of reading items one by one when many are asked for", async () => {
    const { added } = await callTool("addContent", {
      branding: "c_lib",
      url: "https://example.org/a",
      title: "A",
      description: "",
      passages: ["Mark 1"],
      publish: true,
    });
    const missing = Array.from({ length: 50 }, (_, i) => `missing-${i}`);
    const since = records.calls.length;

    expect(
      await callTool("unpublishContent", {
        branding: "c_lib",
        itemIds: [added.id, ...missing],
      })
    ).toEqual({ unpublished: [added.id], notFound: missing });
    const reads = itemReadsBeforeWriting(since);
    expect(reads.listings).toBeGreaterThan(0);
    expect(reads.gets).toEqual([]);
  });

  it("previews and imports a playlist, reading passages from titles", async () => {
    importer.playlists.set("PLmark0000001", {
      id: "PLmark0000001",
      title: "The Gospel of Mark",
      description: "",
      channelTitle: "Grace Church",
      capped: false,
      videos: [
        {
          videoId: "v1",
          url: "https://www.youtube.com/watch?v=v1",
          title: "Chapter 1",
          description: "The beginning.",
          position: 0,
          thumbnail: "https://i.ytimg.com/v1.jpg",
          channelTitle: "Grace Church",
        },
        {
          videoId: "v2",
          url: "https://www.youtube.com/watch?v=v2",
          title: "Mark 2:1-12 | The paralytic",
          description: "",
          position: 1,
          channelTitle: "Grace Church",
        },
        {
          videoId: "v3",
          url: "https://www.youtube.com/watch?v=v3",
          title: "Q&A night",
          description: "",
          position: 2,
          channelTitle: "Grace Church",
        },
      ],
    });
    const link = "https://www.youtube.com/playlist?list=PLmark0000001";
    const preview = await callTool("importYouTubePlaylist", {
      branding: "c_lib",
      playlist: link,
      preview: true,
    });
    expect(preview).toMatchObject({
      playlist: { title: "The Gospel of Mark", videos: 3 },
      withPassages: 2,
      withoutPassages: 1,
      videos: [
        { videoId: "v1", passages: ["Mark 1"] },
        { videoId: "v2", passages: ["Mark 2:1-12"] },
        { videoId: "v3", passages: [] },
      ],
    });
    expect(records.records.get(LIBRARY)!.size).toBe(1);

    const imported = await callTool("importYouTubePlaylist", {
      branding: "c_lib",
      playlist: link,
      passages: { v3: ["Mark 16"] },
      categories: ["Sermons"],
      publish: true,
    });
    expect(imported).toMatchObject({
      added: 3,
      published: 3,
      needPassages: [],
      publishedPassages: ["Mark 1", "Mark 2:1-12", "Mark 16"],
    });
    expect(chapter("MRK.1").entries[0]).toMatchObject({
      title: "Chapter 1",
      author: "Grace Church",
      image: "https://i.ytimg.com/v1.jpg",
      mediaKind: "embed",
      categoryIds: ["cat_sermons"],
    });
    const items = (await callTool("listContent", { branding: "c_lib" })).items;
    const full = await callTool("getContentItem", {
      branding: "c_lib",
      itemId: items[0].id,
    });
    expect(full.origin).toEqual({
      kind: "playlist",
      playlistId: "PLmark0000001",
    });

    expect(
      await callTool("importYouTubePlaylist", {
        branding: "c_lib",
        playlist: link,
      })
    ).toMatchObject({ added: 0, alreadyInLibrary: 3 });
  });

  it("leaves videos matched only from their description for review", async () => {
    importer.playlists.set("PLsermons0001", {
      id: "PLsermons0001",
      title: "Sunday sermons",
      description: "",
      channelTitle: "Grace Church",
      capped: false,
      videos: [
        {
          videoId: "s1",
          url: "https://www.youtube.com/watch?v=s1",
          title: "Romans 8 | Life in the Spirit",
          description: "",
          position: 0,
          channelTitle: "Grace Church",
        },
        {
          videoId: "s2",
          url: "https://www.youtube.com/watch?v=s2",
          title: "Finding rest when life is loud",
          description: "Text: Matthew 11:28-30",
          position: 1,
          channelTitle: "Grace Church",
        },
      ],
    });
    const link = "https://www.youtube.com/playlist?list=PLsermons0001";
    const preview = await callTool("importYouTubePlaylist", {
      branding: "c_lib",
      playlist: link,
      preview: true,
    });
    expect(preview.videos).toEqual([
      {
        videoId: "s1",
        title: "Romans 8 | Life in the Spirit",
        passages: ["Romans 8"],
      },
      {
        videoId: "s2",
        title: "Finding rest when life is loud",
        passages: ["Matthew 11:28-30"],
        fromDescription: true,
      },
    ]);

    expect(
      await callTool("importYouTubePlaylist", {
        branding: "c_lib",
        playlist: link,
        publish: true,
      })
    ).toMatchObject({
      added: 2,
      published: 1,
      needPassages: [],
      publishedPassages: ["Romans 8"],
    });
  });

  it("explains a playlist it can’t find", async () => {
    expect(
      (
        await callTool("importYouTubePlaylist", {
          branding: "c_lib",
          playlist: "PLmissing00001",
        })
      ).error
    ).toContain("doesn't exist");
    expect(
      (
        await callTool("importYouTubePlaylist", {
          branding: "c_lib",
          playlist: "https://example.org",
        })
      ).error
    ).toContain("isn’t a link to a YouTube playlist");
  });
});

describe("without the import service", () => {
  it("says when playlists can’t be read", async () => {
    expect(
      (
        await callTool("importYouTubePlaylist", {
          branding: "c_lib",
          playlist: "PLromans00001",
        })
      ).error
    ).toContain("isn’t set up on this server");
  });
});

it("sends Seed Bible’s origin with every call", async () => {
  await connect({ seedBibleOrigin: "https://elsewhere.example" });
  expect(
    (await callTool("listContent", { branding: "c_lib" })).error
  ).toContain("invalid_origin");
});
