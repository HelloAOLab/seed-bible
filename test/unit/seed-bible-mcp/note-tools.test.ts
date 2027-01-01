import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CUSTOMIZATION_MARKER } from "../../../packages/seed-bible/seed-bible/managers/customizationModel";
import { CONTENT_LIBRARY_MARKER } from "../../../packages/seed-bible/seed-bible/managers/customContent/schema";
import {
  annotationSchema,
  BRANDING_ANNOTATION_MARKER,
  getAnnotationMarker,
} from "../../../packages/seed-bible/seed-bible/managers/annotationSchema";
import { createBibleMcpServer } from "../../../workers/seed-bible-mcp/src/mcp";
import {
  noteHtmlToText,
  noteTextToHtml,
} from "../../../workers/seed-bible-mcp/src/note-tools";
import { FakeRecordsServer } from "./harness";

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
    studioId: recordName,
    ...overrides,
  };
}

async function connect() {
  await client?.close();
  const server = createBibleMcpServer(
    { recordsEndpoint: records.endpoint, fetch: records.fetch },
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

/** The note stored at `address` in the library, as the app would read it. */
function storedNote(address: string) {
  const item = records.records.get(LIBRARY)?.get(address);
  return item
    ? { note: annotationSchema.parse(item.data), markers: item.markers }
    : null;
}

beforeEach(async () => {
  records = new FakeRecordsServer();
  records.addStudio("studio_a", { [USER]: "member", pastor: "admin" });
  records.recordOwners.set(LIBRARY, "studio_a");
  records.put(
    "studio_a",
    "c_lib",
    branding("studio_a", "c_lib", {
      name: "Grace Church",
      contentRecordName: LIBRARY,
    }),
    [CUSTOMIZATION_MARKER]
  );
  records.put(
    "studio_a",
    "c_nolib",
    branding("studio_a", "c_nolib", { name: "No Library" }),
    [CUSTOMIZATION_MARKER]
  );
  records.put(
    LIBRARY,
    "manifest",
    {
      schemaVersion: 1,
      name: "Grace Library",
      customizationLocator: "studio_a.c_lib",
      categories: [],
      updatedAt: 1,
    },
    [CONTENT_LIBRARY_MARKER]
  );
  await connect();
});

afterEach(async () => {
  await client?.close();
});

describe("addBrandingNote", () => {
  it("saves a note on verses in the branding's library, where the app's readers find it", async () => {
    const result = await callTool("addBrandingNote", {
      branding: "c_lib",
      passage: "John 3:16-18",
      text: "God's love is for the world.\n\nNot just a few.",
      translation: "BSB",
    });

    expect(result.added).toMatchObject({
      passage: "John 3:16-18",
      text: "God's love is for the world.\n\nNot just a few.",
      translation: "BSB",
    });
    const stored = storedNote(result.added.id)!;
    expect(stored.note).toMatchObject({
      bookId: "JHN",
      chapterNumber: 3,
      verseNumber: 16,
      endVerseNumber: 18,
      verseNumbers: [16, 17, 18],
      translationId: "BSB",
      data: {
        type: "comment",
        html: "<p>God's love is for the world.</p><p>Not just a few.</p>",
        userId: USER,
      },
    });
    expect(stored.markers).toEqual([
      getAnnotationMarker("JHN", 3),
      "publicRead:annotations/BSB/JHN/3",
      BRANDING_ANNOTATION_MARKER,
    ]);
  });

  it("saves a note on a whole chapter", async () => {
    const result = await callTool("addBrandingNote", {
      branding: "Grace Church",
      passage: "Romans 8",
      text: "No condemnation.",
    });

    expect(result.added.passage).toBe("Romans 8");
    expect(storedNote(result.added.id)!.note).toMatchObject({
      bookId: "ROM",
      chapterNumber: 8,
      verseNumber: null,
      endVerseNumber: null,
      verseNumbers: null,
      translationId: null,
    });
  });

  it("escapes the text, so it can't add markup to the page", async () => {
    const result = await callTool("addBrandingNote", {
      branding: "c_lib",
      passage: "John 1",
      text: '<img src=x onerror="alert(1)">',
    });

    expect(storedNote(result.added.id)!.note.data.html).toBe(
      "<p>&lt;img src=x onerror=&quot;alert(1)&quot;&gt;</p>"
    );
    expect(result.added.text).toBe('<img src=x onerror="alert(1)">');
  });

  it("refuses a passage that spans chapters, or isn't one", async () => {
    const spanning = await callTool("addBrandingNote", {
      branding: "c_lib",
      passage: "John 3:16-4:2",
      text: "Hi",
    });
    expect(spanning.error).toContain("more than one");

    const nonsense = await callTool("addBrandingNote", {
      branding: "c_lib",
      passage: "Hezekiah 4",
      text: "Hi",
    });
    expect(nonsense.error).toContain("isn't one Bible passage");

    expect(
      [...(records.records.get(LIBRARY)?.keys() ?? [])].filter((address) =>
        address.startsWith("annotation_")
      )
    ).toEqual([]);
  });

  it("refuses a note with no text", async () => {
    const result = await callTool("addBrandingNote", {
      branding: "c_lib",
      passage: "John 1",
      text: "   \n\n  ",
    });

    expect(result.error).toBe("The note has no text.");
  });

  it("says to create a content library first when the branding has none", async () => {
    const result = await callTool("addBrandingNote", {
      branding: "c_nolib",
      passage: "John 1",
      text: "Hi",
    });

    expect(result.error).toContain("createContentLibrary()");
  });

  it("says so when the user isn't allowed to write to the library", async () => {
    records.recordOwners.set(LIBRARY, "someone_else");

    const result = await callTool("addBrandingNote", {
      branding: "c_lib",
      passage: "John 1",
      text: "Hi",
    });

    expect(result.error).toContain("didn't allow");
  });
});

describe("listBrandingNotes", () => {
  async function add(passage: string, text: string) {
    return (
      await callTool("addBrandingNote", { branding: "c_lib", passage, text })
    ).added;
  }

  it("lists every note in Bible order", async () => {
    await add("John 3:16", "Love");
    await add("Genesis 1", "Beginning");
    await add("John 1:1", "Word");

    const result = await callTool("listBrandingNotes", { branding: "c_lib" });

    expect(result.branding).toEqual({ id: "c_lib", name: "Grace Church" });
    expect(result.total).toBe(3);
    expect(
      result.notes.map((n: { passage: string; text: string }) => [
        n.passage,
        n.text,
      ])
    ).toEqual([
      ["Genesis 1", "Beginning"],
      ["John 1:1", "Word"],
      ["John 3:16", "Love"],
    ]);
  });

  it("lists only the notes on a passage's chapters", async () => {
    await add("John 3:16", "Love");
    await add("John 4:1", "Samaria");
    await add("Genesis 1", "Beginning");

    const result = await callTool("listBrandingNotes", {
      branding: "c_lib",
      passage: "John 3-4",
    });

    expect(result.notes.map((n: { text: string }) => n.text)).toEqual([
      "Love",
      "Samaria",
    ]);
  });

  it("lists a note once when the passage names its chapter twice", async () => {
    await add("John 3:16", "Love");

    const result = await callTool("listBrandingNotes", {
      branding: "c_lib",
      passage: "John 3:16; John 3:18",
    });

    expect(result.total).toBe(1);
    expect(result.notes.map((n: { text: string }) => n.text)).toEqual(["Love"]);
  });

  it("leaves out everything in the library that isn't a note", async () => {
    records.put(LIBRARY, "item.x", { title: "Not a note" }, [
      BRANDING_ANNOTATION_MARKER,
    ]);

    const result = await callTool("listBrandingNotes", { branding: "c_lib" });

    expect(result.notes).toEqual([]);
  });
});

describe("updateBrandingNote", () => {
  it("changes a note's text and passage, keeping when it was written", async () => {
    const { id } = (
      await callTool("addBrandingNote", {
        branding: "c_lib",
        passage: "John 3:16",
        text: "Before",
      })
    ).added;
    const createdAtMs = storedNote(id)!.note.data.createdAtMs;

    const result = await callTool("updateBrandingNote", {
      branding: "c_lib",
      noteId: id,
      text: "After",
      passage: "Acts 2:1-4",
    });

    expect(result.updated).toMatchObject({
      passage: "Acts 2:1-4",
      text: "After",
    });
    const stored = storedNote(id)!;
    expect(stored.note.data.createdAtMs).toBe(createdAtMs);
    // Filed under its new chapter, so readers of the old one no longer see it.
    expect(stored.markers).toEqual([
      getAnnotationMarker("ACT", 2),
      BRANDING_ANNOTATION_MARKER,
    ]);
  });

  it("says so for a note that doesn't exist", async () => {
    const result = await callTool("updateBrandingNote", {
      branding: "c_lib",
      noteId: "annotation_missing",
      text: "Hi",
    });

    expect(result.error).toContain("no note");
  });
});

describe("deleteBrandingNotes", () => {
  it("deletes notes, and leaves anything that isn't one alone", async () => {
    const { id } = (
      await callTool("addBrandingNote", {
        branding: "c_lib",
        passage: "John 1",
        text: "Bye",
      })
    ).added;

    const result = await callTool("deleteBrandingNotes", {
      branding: "c_lib",
      noteIds: [id, "manifest", "annotation_missing"],
    });

    expect(result).toEqual({
      deleted: [id],
      notFound: ["manifest", "annotation_missing"],
    });
    expect(storedNote(id)).toBeNull();
    expect(records.get(LIBRARY, "manifest")).toBeDefined();
  });
});

describe("note text", () => {
  it("turns paragraphs and line breaks into the app's HTML and back", () => {
    const html = noteTextToHtml("One\ntwo\n\nThree & <four>");

    expect(html).toBe("<p>One<br>two</p><p>Three &amp; &lt;four&gt;</p>");
    expect(noteHtmlToText(html)).toBe("One\ntwo\n\nThree & <four>");
  });

  it("reads the app editor's formatting as plain text", () => {
    expect(
      noteHtmlToText(
        '<p>See <a href="/x" class="sb-verse-reference-link">John 3:16</a></p><ul><li>One</li></ul>'
      )
    ).toBe("See John 3:16\n\nOne");
  });
});
