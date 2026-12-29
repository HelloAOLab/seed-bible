import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CUSTOMIZATION_MARKER } from "../../../packages/seed-bible/seed-bible/managers/customizationModel";
import {
  CONTENT_ITEM_MARKER,
  CONTENT_LIBRARY_MARKER,
  type ContentItem,
  type ContentItemStatus,
} from "../../../packages/seed-bible/seed-bible/managers/customContent/schema";
import { createBibleMcpServer } from "../../../workers/seed-bible-mcp/src/mcp";
import { FakeRecordsServer } from "./harness";

const USER = "user_me";
const STUDIO = "studio_grace";
const LIBRARY = "seedbible-content-grace";

let records: FakeRecordsServer;
let client: Client;

function variant(id: string, baseTheme: string, extra = {}) {
  return {
    id,
    name: id,
    baseTheme,
    themes: {},
    highlightColors: {},
    createdAt: 1,
    updatedAt: 1,
    ...extra,
  };
}

/** A sample with everything a finished one has. */
function finishedSample(overrides: Record<string, unknown> = {}) {
  return {
    id: "c_grace",
    name: "Grace Fellowship",
    studioId: STUDIO,
    variants: [
      variant("Grace Light", "light"),
      variant("Grace Dark", "dark", { logoUrl: "https://cdn.test/white.png" }),
    ],
    defaultVariantId: "Grace Light",
    logoUrl: "https://cdn.test/logo.png",
    defaultTranslationId: "BSB",
    websiteUrl: "https://gracefellowship.org",
    about: { description: "A church in Springfield." },
    contentRecordName: LIBRARY,
    sample: {
      preparedFor: "Grace Fellowship Church",
      domain: "gracefellowship.org",
      createdBy: USER,
      createdAt: 1,
    },
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function saveBranding(data: Record<string, unknown>) {
  records.put(STUDIO, "c_grace", data, [CUSTOMIZATION_MARKER]);
}

function addItem(
  id: string,
  status: ContentItemStatus,
  chapters: [book: string, chapter: number][]
) {
  const item: ContentItem = {
    id,
    url: `https://gracefellowship.org/sermons/${id}`,
    status,
    title: `Sermon ${id}`,
    description: "",
    categoryIds: [],
    references: chapters.map(([book, chapter]) => ({
      book,
      chapter,
      source: "owner",
      confidence: 1,
    })),
    createdAt: 1,
    updatedAt: 1,
  };
  records.put(LIBRARY, `item.${id}`, item, [CONTENT_ITEM_MARKER]);
}

async function preview() {
  const result = (await client.callTool({
    name: "getCustomBrandingPreview",
    arguments: { brandingId: "c_grace" },
  })) as {
    content: { text: string }[];
    structuredContent?: any;
    isError?: boolean;
  };
  if (result.isError) return { error: result.content[0]!.text };
  expect(JSON.parse(result.content[0]!.text)).toEqual(result.structuredContent);
  return result.structuredContent;
}

const failing = (result: any) =>
  result.checks.filter((c: any) => !c.ok).map((c: any) => c.check);

beforeEach(async () => {
  records = new FakeRecordsServer();
  records.addStudio(STUDIO, { [USER]: "admin" }, "Grace");
  records.recordOwners.set(LIBRARY, STUDIO);
  records.put(
    LIBRARY,
    "manifest",
    {
      schemaVersion: 1,
      name: "Grace",
      customizationLocator: `${STUDIO}.c_grace`,
      categories: [],
      updatedAt: 1,
    },
    [CONTENT_LIBRARY_MARKER]
  );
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
});

afterEach(async () => {
  await client.close();
});

describe("getCustomBrandingPreview", () => {
  it("passes a finished sample, and links its strongest chapters with the branding", async () => {
    saveBranding(finishedSample());
    addItem("a", "published", [["JHN", 3]]);
    addItem("b", "published", [
      ["JHN", 3],
      ["ROM", 8],
    ]);
    addItem("c", "published", [
      ["ROM", 8],
      ["JHN", 3],
    ]);
    addItem("d", "published", [["GEN", 1]]);
    addItem("e", "published", [["PSA", 23]]);

    const result = await preview();

    expect(failing(result)).toEqual([]);
    expect(result.contrast).toEqual([]);
    expect(result).toMatchObject({
      branding: {
        id: "c_grace",
        kind: "sample",
        preparedFor: "Grace Fellowship Church",
        claimDomain: "gracefellowship.org",
      },
      previewLink: `https://seedbible.org/?customization=${STUDIO}.c_grace`,
      claimLink: `https://seedbible.org/?customization=${STUDIO}.c_grace&claim=1`,
      ready: true,
      looks: {
        light: { theme: "Grace Light", logoUrl: "https://cdn.test/logo.png" },
        dark: { theme: "Grace Dark", logoUrl: "https://cdn.test/white.png" },
      },
    });
    expect(result.content).toMatchObject({
      items: { total: 5, byStatus: { published: 5 } },
      chaptersWithContent: 4,
      chaptersInBible: 1189,
      books: [
        { book: "Genesis", chaptersWithContent: 1, chapters: 50 },
        { book: "Psalms", chaptersWithContent: 1, chapters: 150 },
        { book: "John", chaptersWithContent: 1, chapters: 21 },
        { book: "Romans", chaptersWithContent: 1, chapters: 16 },
      ],
      unmatched: { count: 0, items: [] },
    });
    // Genesis 1 and Psalm 23 tie on one item each; Bible order picks Genesis.
    expect(result.content.topChapters).toEqual([
      {
        chapter: "John 3",
        publishedItems: 3,
        link: `https://seedbible.org/?translation=BSB&book=JHN&chapter=3&customization=${STUDIO}.c_grace`,
      },
      {
        chapter: "Romans 8",
        publishedItems: 2,
        link: `https://seedbible.org/?translation=BSB&book=ROM&chapter=8&customization=${STUDIO}.c_grace`,
      },
      {
        chapter: "Genesis 1",
        publishedItems: 1,
        link: `https://seedbible.org/?translation=BSB&book=GEN&chapter=1&customization=${STUDIO}.c_grace`,
      },
    ]);
  });

  it("says what a half-built branding is missing, and lists items readers can't find", async () => {
    saveBranding(
      finishedSample({
        variants: [variant("Only Light", "light")],
        defaultVariantId: "Only Light",
        logoUrl: null,
        defaultTranslationId: undefined,
        websiteUrl: undefined,
        about: { description: "   " },
        sample: undefined,
      })
    );
    addItem("draft", "draft", [["JHN", 3]]);
    addItem("review", "needs_review", []);
    addItem("broken", "failed", []);

    const result = await preview();

    expect(result.ready).toBe(false);
    expect(failing(result)).toEqual([
      "logo",
      "darkTheme",
      "defaultTranslation",
      "about",
      "website",
      "publishedContent",
      "waitingContent",
    ]);
    const detail = (id: string) =>
      result.checks.find((c: any) => c.check === id).detail;
    expect(detail("darkTheme")).toContain("falls back to “Only Light”");
    expect(detail("waitingContent")).toMatch(/^2 items are not published/);
    expect(result.branding.kind).toBe("standard");
    expect(result).not.toHaveProperty("claimLink");
    expect(result.looks).toEqual({
      light: { theme: "Only Light", logoUrl: null },
      dark: null,
    });
    // A failed import isn't counted as unmatched; it's in byStatus instead.
    expect(result.content.unmatched).toEqual({
      count: 1,
      items: [
        {
          id: "review",
          title: "Sermon review",
          url: "https://gracefellowship.org/sermons/review",
          status: "needs_review",
        },
      ],
    });
    expect(result.content.topChapters).toEqual([]);
  });

  it("works for a branding with no content library yet", async () => {
    saveBranding(finishedSample({ contentRecordName: undefined }));

    const result = await preview();

    expect(result.content).toBeNull();
    expect(failing(result)).toEqual(["publishedContent"]);
    expect(
      result.checks.find((c: any) => c.check === "publishedContent").detail
    ).toContain("createContentLibrary()");
  });

  it("flags text a theme makes hard to read, in each theme, with the nearest shade that reads", async () => {
    // The two problems found by eye on a real sample: blue text on pale-blue
    // tab chips, and white text on dark mode's secondary buttons.
    saveBranding(
      finishedSample({
        variants: [
          variant("Grace Light", "light", {
            themes: { primaryColor: "#60a5fa", secondaryColor: "#dbeafe" },
          }),
          variant("Grace Dark", "dark", {
            logoUrl: "https://cdn.test/white.png",
            themes: { secondaryColor: "#93c5fd" },
          }),
        ],
      })
    );
    addItem("a", "published", [["JHN", 3]]);

    const result = await preview();

    expect(failing(result)).toEqual(["contrast"]);
    expect(result.ready).toBe(false);
    const detail = result.checks.find(
      (c: any) => c.check === "contrast"
    ).detail;
    expect(detail).toContain("“Grace Light”");
    expect(detail).toContain("“Grace Dark”");

    const light = result.contrast.find(
      (w: any) =>
        w.theme === "Grace Light" &&
        w.pair === "Primary on secondary (selected tabs)"
    );
    expect(light).toMatchObject({
      themeId: "Grace Light",
      foreground: { key: "primaryColor", color: "#60a5fa" },
      background: { key: "secondaryColor", color: "#dbeafe" },
      nearestContrastFixedKey: "primaryColor",
    });
    expect(light.ratio).toBeLessThan(4.5);
    expect(light.detail).toContain(
      `The nearest shade of primaryColor that reaches 4.5:1 is ${light.nearestContrastFixedColor}`
    );

    const dark = result.contrast.find(
      (w: any) =>
        w.theme === "Grace Dark" && w.pair === "Secondary text on secondary"
    );
    // The light text stays; the button behind it gets darker.
    expect(dark).toMatchObject({
      foreground: { key: "secondaryFontColor" },
      background: { key: "secondaryColor", color: "#93c5fd" },
      nearestContrastFixedKey: "secondaryColor",
    });
    expect(dark.nearestContrastFixedColor).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("checks colors written as names, and says which pairs it couldn't measure", async () => {
    saveBranding(
      finishedSample({
        variants: [
          variant("Grace Light", "light", {
            themes: { primaryColor: "yellow", primaryFontColor: "white" },
          }),
          variant("Grace Dark", "dark", {
            logoUrl: "https://cdn.test/white.png",
            themes: { readerToolbarBackground: "transparent" },
          }),
        ],
      })
    );
    addItem("a", "published", [["JHN", 3]]);

    const result = await preview();

    expect(failing(result)).toEqual(["contrast"]);
    expect(
      result.contrast.find((w: any) => w.pair === "Primary text on primary")
    ).toMatchObject({
      foreground: { key: "primaryFontColor", color: "#ffffff" },
      background: { key: "primaryColor", color: "#ffff00" },
    });
    expect(
      result.checks.find((c: any) => c.check === "contrast").detail
    ).toContain(
      "Not measured, because a color is transparent, inherited or see-through: Reader toolbar text on reader toolbar background in “Grace Dark”"
    );
  });

  it("answers an unknown branding with an error, not a preview", async () => {
    const result = await client.callTool({
      name: "getCustomBrandingPreview",
      arguments: { brandingId: "c_missing" },
    });

    expect(result.isError).toBe(true);
  });
});

describe("build-sample-bible prompt", () => {
  it("is offered, and fills in the ministry and its sources", async () => {
    const { prompts } = await client.listPrompts();
    expect(prompts.map((p) => p.name)).toContain("build-sample-bible");

    const prompt = await client.getPrompt({
      name: "build-sample-bible",
      arguments: {
        ministry: "Grace Fellowship",
        website: "gracefellowship.org",
        channels: "youtube.com/@gracefellowship",
      },
    });

    const text = (prompt.messages[0]!.content as { text: string }).text;
    expect(text).toMatch(/^Build a sample Seed Bible for Grace Fellowship/);
    expect(text).toContain("- Website: gracefellowship.org");
    expect(text).toContain("- Media channels: youtube.com/@gracefellowship");
    // Every tool the prompt tells the agent to call exists.
    const { tools } = await client.listTools();
    const names = new Set(tools.map((t) => t.name));
    const named = [...text.matchAll(/\b([a-z][A-Za-z]+)\(\)/g)].map(
      (m) => m[1]!
    );
    expect(named.length).toBeGreaterThan(10);
    expect(named.filter((name) => !names.has(name))).toEqual([]);
  });

  it("leaves the sources out when none are given", async () => {
    const prompt = await client.getPrompt({
      name: "build-sample-bible",
      arguments: { ministry: "Grace Fellowship" },
    });

    const text = (prompt.messages[0]!.content as { text: string }).text;
    expect(text).not.toContain("Start from:");
  });

  it("is summed up in the server's instructions", () => {
    const instructions = client.getInstructions() ?? "";
    expect(instructions).toContain("build-sample-bible");
    expect(instructions).toContain("getCustomBrandingPreview()");
  });
});
