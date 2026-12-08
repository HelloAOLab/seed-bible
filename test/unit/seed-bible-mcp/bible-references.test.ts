// @vitest-environment node
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createBibleMcpServer } from "../../../workers/seed-bible-mcp/src/mcp";
import { getChapterVerseCount } from "../../../packages/seed-bible/seed-bible/managers/bookChapterVerseCounts";
import bsbBooks from "./fixtures/bsb-books.json";

// The Free Use Bible API, in memory. Each verse's text names itself
// ("BSB ROM 8:38"), so a test can see exactly which verses came back.
const OLD_TESTAMENT = new Set(bsbBooks.books.slice(0, 39).map((b) => b.id));

const books: Record<string, unknown> = {
  BSB: bsbBooks,
  ENGWEBP: bsbBooks,
  heb_wlc: {
    books: bsbBooks.books.filter((b) => OLD_TESTAMENT.has(b.id)),
  },
  spa_onbv: {
    books: bsbBooks.books.map((b) =>
      b.id === "JHN" ? { ...b, name: "Juan", commonName: "Juan" } : b
    ),
  },
};

const translations = [
  "BSB",
  "ENGWEBP",
  "heb_wlc",
  "grc_sbl",
  "spa_onbv",
  "eng_kjv",
].map((id) => ({
  id,
  name: id,
  englishName: id,
  language: id.startsWith("spa_") ? "spa" : "eng",
  textDirection: "ltr",
  numberOfBooks: 66,
}));

const API = "https://api.test";
let requests: string[];
let client: Client;

function fakeApi(url: string): Response {
  if (url === `${API}/available_translations.json`) {
    return Response.json({ translations });
  }
  const booksMatch = /^https:\/\/api\.test\/([^/]+)\/books\.json$/.exec(url);
  if (booksMatch) {
    const list = books[booksMatch[1]!];
    return list ? Response.json(list) : new Response("", { status: 404 });
  }
  const chapterMatch =
    /^https:\/\/api\.test\/([^/]+)\/([^/]+)\/(\d+)\.simple\.json$/.exec(url);
  if (chapterMatch) {
    const [, translation = "", book = "", chapter = ""] = chapterMatch;
    const translationBooks = books[translation] as typeof bsbBooks | undefined;
    const count = getChapterVerseCount(book, Number(chapter));
    if (!translationBooks?.books.some((b) => b.id === book) || !count) {
      return new Response("", { status: 404 });
    }
    return Response.json({
      chapter: {
        content: Array.from({ length: count }, (_, i) => ({
          type: "verse",
          number: i + 1,
          text: `${translation} ${book} ${chapter}:${i + 1}`,
        })),
      },
    });
  }
  return new Response("", { status: 404 });
}

beforeEach(async () => {
  requests = [];
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    requests.push(url);
    return fakeApi(url);
  }) as typeof fetch;

  const server = createBibleMcpServer({ apiBase: API });
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(clientTransport);
});

afterEach(async () => {
  await client.close();
});

async function call(
  name: string,
  args: Record<string, unknown>
): Promise<{ isError: boolean; text: string; json: any }> {
  const result = await client.callTool({ name, arguments: args });
  const text = (result.content as { text: string }[])[0]!.text;
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }
  return { isError: !!result.isError, text, json };
}

async function link(reference: string, args: Record<string, unknown> = {}) {
  return (await call("getSeedBibleLink", { reference, ...args })).json?.url;
}

async function verseText(
  reference: string,
  args: Record<string, unknown> = {}
) {
  const result = await call("fetchVerse", { reference, ...args });
  return result.isError ? `error: ${result.text}` : result.json.text;
}

describe("reading references", () => {
  it("reads a spelled-out Hebrews as the book, not the Hebrew translation", async () => {
    expect(await verseText("Hebrews 1:1")).toBe("BSB HEB 1:1");
    expect(await link("Hebrews 11")).toBe(
      "https://seedbible.org/en/AAB/hebrews/11"
    );
  });

  it("still takes Hebrew as a translation when it's the last word", async () => {
    expect(await verseText("Genesis 1:1 Hebrew")).toBe("heb_wlc GEN 1:1");
    expect(await verseText("Ps 23:1 (WEB)")).toBe("ENGWEBP PSA 23:1");
  });

  it("reads common abbreviations", async () => {
    expect(await link("Ps 23")).toBe("https://seedbible.org/en/AAB/psalms/23");
    expect(await link("Matt 5")).toBe("https://seedbible.org/en/AAB/matthew/5");
    expect(await link("Phil 4")).toBe(
      "https://seedbible.org/en/AAB/philippians/4"
    );
    expect(await verseText("Ps 23:1-6 WEB")).toBe(
      [1, 2, 3, 4, 5, 6].map((v) => `${v}. ENGWEBP PSA 23:${v}`).join("\n")
    );
  });

  it("never links to a book that doesn't exist", async () => {
    expect(await link("Joh 3")).toBe("https://seedbible.org/en/AAB/john/3");

    const typo = await call("getSeedBibleLink", { reference: "Genesys 3" });
    expect(typo.isError).toBe(true);
    expect(typo.text).toContain("Did you mean Genesis (GEN)?");

    const nonsense = await call("getSeedBibleLink", { reference: "Xyzzy 3" });
    expect(nonsense.isError).toBe(true);
  });

  it("asks for more of a name that fits two books", async () => {
    const result = await call("getSeedBibleLink", { reference: "Phil 1" });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("Philippians (PHP) or Philemon (PHM)");
  });

  it("rejects a chapter past the end of the book", async () => {
    const result = await call("fetchVerse", { reference: "John 22:1" });
    expect(result.isError).toBe(true);
    expect(result.text).toBe("John has 21 chapters.");
    expect(requests.some((url) => url.endsWith(".simple.json"))).toBe(false);
  });

  it("reads a number after a one-chapter book as a verse", async () => {
    expect(await verseText("Jude 3")).toBe("BSB JUD 1:3");
    expect(await link("Jude 3")).toBe(
      "https://seedbible.org/en/AAB/jude/1?verse=3"
    );
  });

  it("reads a book on its own", async () => {
    expect(await link("Jude")).toBe("https://seedbible.org/en/AAB/jude/1");

    const genesis = await call("getSeedBibleLink", { reference: "Genesis" });
    expect(genesis.json.url).toBe("https://seedbible.org/en/AAB/genesis/1");
    expect(genesis.json.note).toContain("continues to GEN 50");
  });

  it("reads a range that crosses into the next chapter", async () => {
    expect(await verseText("Romans 8:38-9:2")).toBe(
      [
        "8:38. BSB ROM 8:38",
        "8:39. BSB ROM 8:39",
        "9:1. BSB ROM 9:1",
        "9:2. BSB ROM 9:2",
      ].join("\n")
    );

    const result = await call("getSeedBibleLink", {
      reference: "Romans 8:38-9:2",
    });
    expect(result.json.url).toBe(
      "https://seedbible.org/en/AAB/romans/8?verse=38-39"
    );
    expect(result.json.note).toContain("continues to ROM 9:2");
  });

  it("reads a list of verses", async () => {
    expect(await verseText("1 Corinthians 15:3-8, 20")).toBe(
      [3, 4, 5, 6, 7, 8, 20].map((v) => `${v}. BSB 1CO 15:${v}`).join("\n")
    );
    expect(await link("Romans 8:28, 31, 38")).toBe(
      "https://seedbible.org/en/AAB/romans/8?verse=28,31,38"
    );
  });

  it("says when part of the reference was left out", async () => {
    const result = await call("fetchVerse", { reference: "John 3:16, 4:1" });
    expect(result.json.text).toBe("BSB JHN 3:16");
    expect(result.json.note).toBe(
      '", 4:1" was not understood and was left out.'
    );
  });

  it("rejects an unknown translation and accepts a real Spanish one", async () => {
    const unknown = await call("fetchVerse", {
      reference: "John 3:16",
      translation: "spa_rv1909",
    });
    expect(unknown.isError).toBe(true);
    expect(unknown.text).toContain('Unknown translation "spa_rv1909"');

    expect(await verseText("Juan 3:16", { translation: "spa_onbv" })).toBe(
      "spa_onbv JHN 3:16"
    );
    expect(await verseText("Juan 3:16 spa_onbv")).toBe("spa_onbv JHN 3:16");
  });

  it("fetches the text of a result from getBibleReference", async () => {
    const reference = await call("getBibleReference", {
      query: "1 Cor 15:3-5, 20",
    });
    const [result] = reference.json.results;
    expect(result.title).toBe("1CO 15:3-5,20 (BSB)");

    const chapter = await call("fetchChapter", { id: result.id });
    expect(chapter.json.text).toBe(
      [3, 4, 5, 20].map((v) => `${v}. BSB 1CO 15:${v}`).join("\n")
    );
  });

  it("still reads result ids in the earlier format", async () => {
    const whole = await call("fetchChapter", { id: "BSB:JUD:1:" });
    expect(whole.json.text.split("\n")).toHaveLength(25);

    const verse = await call("fetchChapter", { id: "BSB:JHN:3:16" });
    expect(verse.json.text).toBe("16. BSB JHN 3:16");
  });

  it("won't fetch more than a few chapters at once", async () => {
    const reference = await call("getBibleReference", { query: "Genesis" });
    const chapter = await call("fetchChapter", {
      id: reference.json.results[0].id,
    });
    expect(chapter.isError).toBe(true);
    expect(chapter.text).toContain("covers 50 chapters");
    expect(requests.some((url) => url.endsWith(".simple.json"))).toBe(false);
  });
});

describe("getSeedBibleLink", () => {
  it("uses Seed Bible's default translation unless one is named", async () => {
    expect(await link("John 3:16")).toBe(
      "https://seedbible.org/en/AAB/john/3?verse=16"
    );
    expect(await link("John 3:16 WEB")).toBe(
      "https://seedbible.org/en/ENGWEBP/john/3?verse=16"
    );
    expect(await link("John 3:16", { translation: "spa_onbv" })).toBe(
      "https://seedbible.org/es/spa_onbv/john/3?verse=16"
    );
  });

  it("opens licensed translations that only Seed Bible has", async () => {
    expect(await link("John 3", { translation: "nasb2020" })).toBe(
      "https://seedbible.org/en/NASB2020/john/3"
    );

    expect(await link("John 3 NASB2020")).toBe(
      "https://seedbible.org/en/NASB2020/john/3"
    );

    const text = await call("fetchVerse", {
      reference: "John 3:16",
      translation: "NASB2020",
    });
    expect(text.isError).toBe(true);
    expect(text.text).toContain("licensed");
  });

  it("sets every documented parameter", async () => {
    expect(
      await link("Psalm 23:1-6", {
        lang: "es",
        theme: "dark",
        fontSize: "L",
        uiSize: "M",
        keepScreenAwake: true,
        settingsView: "display-and-theme",
        sessionId: "session-6ace2ad9",
        extensions: ["word-study-extension", "ext_references"],
      })
    ).toBe(
      "https://seedbible.org/es/spa_onbv/psalms/23?verse=1-6" +
        "&app.themeId=dark&app.fontSize=L&app.uiSize=M&app.keepScreenAwake=true" +
        "&settingsView=display-and-theme&sessionId=session-6ace2ad9" +
        "&autoinstall-word-study-extension=true&autoinstall-ext_references=true"
    );
  });

  it("takes a whole session link and keeps only its session id", async () => {
    expect(
      await link("John 3", {
        sessionId:
          "https://seedbible.org/?sessionId=session-6ace2ad9&book=GEN&chapter=1",
      })
    ).toBe("https://seedbible.org/en/AAB/john/3?sessionId=session-6ace2ad9");
  });

  it("installs extensions from an extension set", async () => {
    expect(
      await link("John 3", {
        extensionSet: "https://example.org/set.json",
        extensions: ["my-ext"],
      })
    ).toBe(
      "https://seedbible.org/en/AAB/john/3" +
        "?extensionSet=https%3A%2F%2Fexample.org%2Fset.json&autoinstall-my-ext=true"
    );
  });

  it("returns an iframe snippet for an embed", async () => {
    const result = await call("getSeedBibleLink", {
      reference: "John 3",
      embed: true,
      theme: "light",
    });
    expect(result.json.url).toBe(
      "https://seedbible.org/en/AAB/john/3?app.themeId=light&embed=minimal"
    );
    expect(result.json.iframe).toBe(
      [
        "<iframe",
        '  src="https://seedbible.org/en/AAB/john/3?app.themeId=light&amp;embed=minimal"',
        '  title="John 3 on Seed Bible"',
        '  width="100%"',
        '  height="600"',
        '  style="border: 0"',
        "></iframe>",
      ].join("\n")
    );
  });

  it("links each of several references", async () => {
    const result = await call("getSeedBibleLink", {
      reference: "John 3:16; Romans 8:28; Xyzzy 1",
    });
    expect(result.json.links.map((l: any) => l.url ?? l.error)).toEqual([
      "https://seedbible.org/en/AAB/john/3?verse=16",
      "https://seedbible.org/en/AAB/romans/8?verse=28",
      'Could not interpret "Xyzzy 1" as a Bible reference.',
    ]);
  });

  it("puts the language and translation in the path", async () => {
    // A translation's own language comes first, then the default for lang.
    expect(await link("Juan 3:16 spa_onbv")).toBe(
      "https://seedbible.org/es/spa_onbv/john/3?verse=16"
    );
    expect(await link("John 3", { lang: "ar" })).toBe(
      "https://seedbible.org/ar/ARBNAV/john/3"
    );
    expect(await link("John 3", { lang: "es", translation: "BSB" })).toBe(
      "https://seedbible.org/es/BSB/john/3"
    );
    expect(await link("1 Cor 13")).toBe(
      "https://seedbible.org/en/AAB/1-corinthians/13"
    );
  });

  it("needs a reference", async () => {
    const result = await call("getSeedBibleLink", { reference: " ; " });
    expect(result.isError).toBe(true);
  });
});

describe("result ids", () => {
  async function textThroughId(query: string) {
    const reference = await call("getBibleReference", { query });
    const [result] = reference.json.results;
    return call("fetchChapter", { id: result.id });
  }

  it("fetches a passage that crosses chapters from its getBibleReference id", async () => {
    const result = await textThroughId("Romans 8:38-9:2");
    expect(result.isError).toBe(false);
    expect(result.json.text).toBe(
      [
        "8:38. BSB ROM 8:38",
        "8:39. BSB ROM 8:39",
        "9:1. BSB ROM 9:1",
        "9:2. BSB ROM 9:2",
      ].join("\n")
    );
  });

  it("reads a range ending in a chapter as running to that chapter's end", async () => {
    const result = await textThroughId("Romans 8:38-9");
    expect(result.isError).toBe(false);
    const lines = result.json.text.split("\n");
    expect(lines[0]).toBe("8:38. BSB ROM 8:38");
    expect(lines.at(-1)).toBe("9:33. BSB ROM 9:33");
  });

  it("fetches a range of whole chapters from its id", async () => {
    const result = await textThroughId("John 1-3");
    expect(result.isError).toBe(false);
    expect(result.json.text.split("\n")[0]).toBe("1:1. BSB JHN 1:1");
    expect(result.json.text.split("\n").at(-1)).toBe("3:36. BSB JHN 3:36");
  });

  it("explains a whole long book instead of rejecting its id", async () => {
    const result = await textThroughId("Genesis");
    expect(result.isError).toBe(true);
    expect(result.text).toContain("covers 50 chapters");
  });
});

describe("translations named after a reference", () => {
  it("names a translation it doesn't know and suggests ids, rather than reading another", async () => {
    const verse = await call("fetchVerse", { reference: "John 3:16 KJV" });
    expect(verse.isError).toBe(true);
    expect(verse.text).toContain(
      'Unknown translation "KJV". Did you mean eng_kjv?'
    );

    const linked = await call("getSeedBibleLink", {
      reference: "John 3:16 KJV",
    });
    expect(linked.isError).toBe(true);
    expect(requests.some((url) => url.endsWith(".simple.json"))).toBe(false);
  });

  it("suggests ids for an unknown translation parameter too", async () => {
    const result = await call("fetchVerse", {
      reference: "John 3:16",
      translation: "kjv",
    });
    expect(result.text).toContain("Did you mean eng_kjv?");
  });
});

describe("verse lists", () => {
  it("leaves out listed verses past the end of the chapter, and says so", async () => {
    const result = await call("fetchVerse", { reference: "John 3:16, 99" });
    expect(result.json.text).toBe("BSB JHN 3:16");
    expect(result.json.note).toBe("John 3 has 36 verses, so 99 was left out.");
    expect(await link("John 3:16, 18, 99-100")).toBe(
      "https://seedbible.org/en/AAB/john/3?verse=16,18"
    );
  });
});

describe("link options", () => {
  it("takes a language by its code, its own name or its English name", async () => {
    for (const lang of ["es", "Español", "Spanish"]) {
      expect(await link("John 3", { lang })).toBe(
        "https://seedbible.org/es/spa_onbv/john/3"
      );
    }
  });

  it("rejects a language Seed Bible doesn't have", async () => {
    const result = await call("getSeedBibleLink", {
      reference: "John 3",
      lang: "Klingon",
    });
    expect(result.isError).toBe(true);
    expect(result.text).toContain('Unknown language "Klingon"');
  });

  it("rejects a pasted link that isn't a shared session", async () => {
    const result = await call("getSeedBibleLink", {
      reference: "John 3",
      sessionId: "https://seedbible.org/en/BSB/john/3",
    });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("isn't a shared session");
  });
});
