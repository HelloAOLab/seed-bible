// @vitest-environment node
import type { Mock } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createBibleMcpServer } from "../../../workers/seed-bible-mcp/src/mcp";

// A small copy of the Free Use Bible API, shaped like the real responses.
const translations = [
  {
    id: "BSB",
    name: "Berean Standard Bible",
    englishName: "Berean Standard Bible",
    shortName: "BSB",
    language: "eng",
    languageName: "English",
    languageEnglishName: "English",
    textDirection: "ltr",
    numberOfBooks: 66,
  },
  {
    id: "ENGWEBP",
    name: "World English Bible",
    englishName: "World English Bible",
    shortName: "WEB",
    language: "eng",
    languageName: "English",
    languageEnglishName: "English",
    textDirection: "ltr",
    numberOfBooks: 66,
  },
  {
    id: "spa_r09",
    name: "Santa Biblia — Reina Valera 1909",
    englishName: "Reina Valera 1909",
    shortName: "R09",
    language: "spa",
    languageName: "español",
    languageEnglishName: "Spanish",
    textDirection: "ltr",
    numberOfBooks: 66,
  },
];

function book(id: string, name: string, title = name, commonName = name) {
  return { id, name, commonName, title };
}

const books: Record<string, ReturnType<typeof book>[]> = {
  BSB: [
    book("GEN", "Genesis"),
    book("PSA", "Psalm", "Psalm", "Psalms"),
    book("JHN", "John", "The Gospel According to John"),
    book("1JN", "1 John", "The First Letter of John"),
  ],
  spa_r09: [book("GEN", "Génesis"), book("JHN", "Juan")],
};

const JOHN_3_16 =
  "For God so loved the world that He gave His one and only Son, that everyone who believes in Him shall not perish but have eternal life.";
const JOHN_3_17 =
  "For God did not send His Son into the world to condemn the world, but to save the world through Him.";
const JOHN_3_18 =
  "Whoever believes in Him is not condemned, but whoever does not believe has already been condemned, because he has not believed in the name of God’s one and only Son.";

const chapters: Record<string, unknown[]> = {
  "BSB/JHN/3": [
    { type: "heading", content: ["For God So Loved the World"] },
    { type: "verse", number: 16, text: JOHN_3_16 },
    { type: "verse", number: 17, text: JOHN_3_17 },
    { type: "line_break" },
    { type: "verse", number: 18, text: JOHN_3_18 },
  ],
  "BSB/1JN/1": [
    {
      type: "verse",
      number: 9,
      text: "If we confess our sins, He is faithful and just to forgive us our sins and to cleanse us from all unrighteousness.",
    },
  ],
  "ENGWEBP/GEN/1": [
    {
      type: "verse",
      number: 1,
      text: "In the beginning, God created the heavens and the earth.",
    },
    {
      type: "verse",
      number: 2,
      text: "The earth was formless and empty. Darkness was on the surface of the deep and God’s Spirit was hovering over the surface of the waters.",
    },
    {
      type: "verse",
      number: 3,
      text: "God said, “Let there be light,” and there was light.",
    },
    {
      type: "verse",
      number: 4,
      text: "God saw the light, and saw that it was good.",
    },
  ],
  "spa_r09/JHN/3": [
    {
      type: "verse",
      number: 16,
      text: "Porque de tal manera amó Dios al mundo, que ha dado á su Hijo unigénito, para que todo aquel que en él cree, no se pierda, mas tenga vida eterna.",
    },
  ],
};

let apiBase: string;
let testNumber = 0;
let fetchMock: Mock<(url: string) => Promise<Response>>;
let client: Client;

function notFound() {
  return new Response("Not found", { status: 404 });
}

beforeEach(async () => {
  // The translation and book lists are cached per API address for the whole
  // module, across servers, so each test gets its own address to start empty.
  apiBase = `https://bible.test/api${testNumber++}`;
  fetchMock = vi.fn(async (url: string) => {
    if (!url.startsWith(`${apiBase}/`)) return notFound();
    const path = url.slice(apiBase.length + 1);
    if (path === "available_translations.json") {
      return Response.json({ translations });
    }
    const booksMatch = /^([^/]+)\/books\.json$/.exec(path);
    if (booksMatch) {
      const list = books[booksMatch[1]!];
      return list ? Response.json({ books: list }) : notFound();
    }
    const chapterMatch = /^([^/]+\/[^/]+\/\d+)\.simple\.json$/.exec(path);
    const content = chapterMatch && chapters[chapterMatch[1]!];
    return content ? Response.json({ chapter: { content } }) : notFound();
  });
  vi.stubGlobal("fetch", fetchMock);

  const server = createBibleMcpServer({ apiBase });
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(clientTransport);
});

afterEach(async () => {
  await client.close();
  vi.unstubAllGlobals();
});

async function call(name: string, args: Record<string, unknown>) {
  const result = await client.callTool({ name, arguments: args });
  const content = result.content as { type: string; text: string }[];
  return { isError: result.isError === true, text: content[0]!.text };
}

/** Calls a tool that should succeed, and returns its JSON result. */
async function callJson(name: string, args: Record<string, unknown>) {
  const result = await call(name, args);
  expect(result.isError, result.text).toBe(false);
  return JSON.parse(result.text);
}

/** Calls a tool that should fail, and returns its message. */
async function callError(name: string, args: Record<string, unknown>) {
  const result = await call(name, args);
  expect(result.isError, result.text).toBe(true);
  return result.text;
}

function chapterRequests() {
  return fetchMock.mock.calls.filter(([url]) => url.endsWith(".simple.json"));
}

describe("getBibleReference", () => {
  async function ids(query: string, translation?: string) {
    const { results } = await callJson("getBibleReference", {
      query,
      translation,
    });
    return results.map((r: { id: string }) => r.id);
  }

  it("turns a reference into a passage result", async () => {
    expect(await callJson("getBibleReference", { query: "John 3:16" })).toEqual(
      {
        results: [
          {
            id: "BSB:JHN:3:16",
            title: "JHN 3:16 (BSB)",
            url: `${apiBase}/BSB/JHN/3.json`,
          },
        ],
      }
    );
  });

  it("reads book ids, numbered books, verse ranges and whole chapters", async () => {
    expect(await ids("JHN 3")).toEqual(["BSB:JHN:3:"]);
    expect(await ids("1 John 1:9")).toEqual(["BSB:1JN:1:9"]);
    expect(await ids("Genesis 1:1-3")).toEqual(["BSB:GEN:1:1-3"]);
    expect(await ids("What does john 3:16 mean?")).toEqual(["BSB:JHN:3:16"]);
  });

  it("uses a translation named in the reference", async () => {
    expect(await ids("Gen 1:1-3 WEB")).toEqual(["ENGWEBP:GEN:1:1-3"]);
    expect(await ids("John 1:1 in Greek")).toEqual(["grc_sbl:JHN:1:1"]);
  });

  it("lets the translation parameter win, matching its id in any case", async () => {
    expect(await ids("John 3:16 WEB", "SPA_R09")).toEqual(["spa_r09:JHN:3:16"]);
    expect(await ids("John 3:16", "web")).toEqual(["ENGWEBP:JHN:3:16"]);
  });

  it("reads book names in the chosen translation’s language", async () => {
    expect(await ids("Juan 3:16", "spa_r09")).toEqual(["spa_r09:JHN:3:16"]);
  });

  it("returns no results for text that isn’t a reference", async () => {
    expect(await ids("Tell me about grace")).toEqual([]);
    expect(await ids("Hezekiah 3:1")).toEqual([]);
  });

  it("explains an unknown translation", async () => {
    expect(
      await callError("getBibleReference", {
        query: "John 3:16",
        translation: "KJV",
      })
    ).toBe(
      'Unknown translation "KJV". Use listTranslations() to find available translation ids.'
    );
  });
});

describe("fetchChapter", () => {
  it("returns the verses a result names, numbered", async () => {
    const {
      results: [result],
    } = await callJson("getBibleReference", { query: "John 3:16-17" });

    expect(await callJson("fetchChapter", { id: result.id })).toEqual({
      id: "BSB:JHN:3:16-17",
      title: "JHN 3:16-17 (BSB)",
      text: `16. ${JOHN_3_16}\n17. ${JOHN_3_17}`,
      url: `${apiBase}/BSB/JHN/3.json`,
      metadata: {
        translation: "BSB",
        book: "JHN",
        chapter: 3,
        verses: "16-17",
        location: "3:16-17",
      },
    });
  });

  it("returns the whole chapter for a chapter result, without headings", async () => {
    const result = await callJson("fetchChapter", { id: "BSB:JHN:3:" });

    expect(result.title).toBe("JHN 3 (BSB)");
    expect(result.text).toBe(
      `16. ${JOHN_3_16}\n17. ${JOHN_3_17}\n18. ${JOHN_3_18}`
    );
    expect(result.metadata.verses).toBeNull();
  });

  it("fails when the API doesn’t have the chapter", async () => {
    expect(await callError("fetchChapter", { id: "BSB:JHN:99:" })).toContain(
      "chapter request failed: 404"
    );
  });
});

describe("fetchVerse", () => {
  it("returns one verse’s text, without its number", async () => {
    expect(await callJson("fetchVerse", { reference: "John 3:16" })).toEqual({
      id: "BSB:JHN:3:16",
      title: "JHN 3:16 (BSB)",
      text: JOHN_3_16,
      url: `${apiBase}/BSB/JHN/3.json`,
      metadata: {
        translation: "BSB",
        book: "JHN",
        chapter: 3,
        verses: "16",
        location: "3:16",
      },
    });
  });

  it("numbers each verse of a range", async () => {
    const result = await callJson("fetchVerse", {
      reference: "Gen 1:2-3 WEB",
    });

    expect(result.title).toBe("GEN 1:2-3 (ENGWEBP)");
    expect(result.text).toBe(
      "2. The earth was formless and empty. Darkness was on the surface of the deep and God’s Spirit was hovering over the surface of the waters.\n3. God said, “Let there be light,” and there was light."
    );
  });

  it("reads the verse from the chosen translation", async () => {
    const result = await callJson("fetchVerse", {
      reference: "John 3:16",
      translation: "spa_r09",
    });

    expect(result.title).toBe("JHN 3:16 (spa_r09)");
    expect(result.text).toMatch(/^Porque de tal manera amó Dios al mundo/);
  });

  it("refuses a reference without a verse, without downloading the chapter", async () => {
    expect(await callError("fetchVerse", { reference: "John 3" })).toBe(
      '"John 3" names no verse. Use getBibleReference() and fetchChapter() for whole chapters.'
    );
    expect(await callError("fetchVerse", { reference: "the love verse" })).toBe(
      'Could not interpret "the love verse" as a Bible reference.'
    );
    expect(chapterRequests()).toHaveLength(0);
  });

  it("says when the chapter has no such verse", async () => {
    expect(await callError("fetchVerse", { reference: "John 3:99" })).toBe(
      "JHN 3:99 (BSB) was not found."
    );
  });

  it("explains an unknown translation, without downloading the chapter", async () => {
    expect(
      await callError("fetchVerse", {
        reference: "John 3:16",
        translation: "NIV",
      })
    ).toBe(
      'Unknown translation "NIV". Use listTranslations() to find available translation ids.'
    );
    expect(chapterRequests()).toHaveLength(0);
  });
});

describe("getSeedBibleLink", () => {
  it("links to the chapter on Seed Bible, with the verse highlighted", async () => {
    expect(
      await callJson("getSeedBibleLink", { reference: "John 3:16" })
    ).toEqual({
      reference: "John 3:16",
      title: "John 3:16",
      url: "https://seedbible.org/en/AAB/john/3?verse=16",
      metadata: {
        translation: "AAB",
        book: "JHN",
        chapter: 3,
        verses: "16",
        location: "3:16",
        language: "en",
      },
    });
  });

  it("links in the translation the reference or parameter names", async () => {
    const named = await callJson("getSeedBibleLink", {
      reference: "Genesis 1 WEB",
    });
    expect(named.url).toBe("https://seedbible.org/en/ENGWEBP/genesis/1");

    const chosen = await callJson("getSeedBibleLink", {
      reference: "Juan 3",
      translation: "spa_r09",
    });
    expect(chosen.url).toBe("https://seedbible.org/es/spa_r09/john/3");
  });

  it("explains text that isn’t a reference", async () => {
    expect(
      await callError("getSeedBibleLink", { reference: "the Gospels" })
    ).toBe('Could not interpret "the Gospels" as a Bible reference.');
  });
});

describe("listTranslations", () => {
  it("lists every translation with the total", async () => {
    const result = await callJson("listTranslations", {});

    expect(result.total).toBe(3);
    expect(result.translations).toEqual(translations);
  });

  it("filters by language and name", async () => {
    const spanish = await callJson("listTranslations", {
      language: "Spanish",
    });
    expect(spanish.translations.map((t: { id: string }) => t.id)).toEqual([
      "spa_r09",
    ]);

    const web = await callJson("listTranslations", {
      language: "eng",
      name: "World English",
    });
    expect(web.translations.map((t: { id: string }) => t.id)).toEqual([
      "ENGWEBP",
    ]);
  });

  it("returns up to the limit, still counting every match", async () => {
    const result = await callJson("listTranslations", {
      language: "English",
      limit: 1,
    });

    expect(result.total).toBe(2);
    expect(result.translations.map((t: { id: string }) => t.id)).toEqual([
      "BSB",
    ]);
  });

  it("downloads the translation list once", async () => {
    await callJson("listTranslations", {});
    await callJson("listTranslations", { language: "spa" });
    await callJson("fetchVerse", {
      reference: "John 3:16",
      translation: "spa_r09",
    });

    const listRequests = fetchMock.mock.calls.filter(([url]) =>
      url.endsWith("/available_translations.json")
    );
    expect(listRequests).toHaveLength(1);
  });
});

describe("getVerseOfTheDay", () => {
  it("explains an unknown translation", async () => {
    expect(
      await callError("getVerseOfTheDay", {
        date: "2026-01-01",
        translation: "ESV",
      })
    ).toBe(
      'Unknown translation "ESV". Use listTranslations() to find available translation ids.'
    );
  });

  it("refuses a date that doesn’t exist", async () => {
    expect(
      await callError("getVerseOfTheDay", { date: "2026-02-30" })
    ).toContain("Invalid date");
  });
});

describe("book lists", () => {
  it("skips a malformed book instead of losing the whole list", async () => {
    const saved = books.BSB!;
    // Reading "Jude 3" as Jude 1:3 needs Jude from the list: its chapter
    // count comes from the app's table, since the fixture has none.
    books.BSB = [
      { name: "No id" } as ReturnType<typeof book>,
      ...saved,
      book("JUD", "Jude"),
    ];
    try {
      const { results } = await callJson("getBibleReference", {
        query: "Jude 3",
      });
      expect(results[0].id).toBe("BSB:JUD:1:3");
    } finally {
      books.BSB = saved;
    }
  });

  it("asks again after a book list comes back empty", async () => {
    const saved = books.BSB!;
    books.BSB = [];
    try {
      await call("fetchVerse", { reference: "Jhn 3:16" });
    } finally {
      books.BSB = saved;
    }
    await callJson("fetchVerse", { reference: "John 3:16" });

    const bookRequests = fetchMock.mock.calls.filter(([url]) =>
      url.endsWith("/BSB/books.json")
    );
    expect(bookRequests).toHaveLength(2);
  });
});
