// @vitest-environment node
import type { Mock } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createBibleMcpServer } from "../../../workers/seed-bible-mcp/src/mcp";

// A small copy of the Free Use Bible API, shaped like the real responses.
const translations = [
  {
    id: "AAB",
    name: "Accessible Ancients Bible",
    englishName: "Accessible Ancients Bible",
    shortName: "AAB",
    language: "eng",
    languageName: "English",
    languageEnglishName: "English",
    textDirection: "ltr",
    numberOfBooks: 66,
  },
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
    id: "eng_kjv",
    name: "King James (Authorized) Version",
    englishName: "King James Version",
    shortName: "KJAV",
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
  {
    id: "spa_onbv",
    name: "Biblica® Open Nueva Biblia Viva 2008",
    englishName: "Spanish ONBV",
    shortName: "ONBV",
    language: "spa",
    languageName: "español",
    languageEnglishName: "Spanish",
    textDirection: "ltr",
    numberOfBooks: 66,
  },
  {
    id: "jpn_loc",
    name: "新改訳新約聖書(1965年版)",
    englishName: "New Japanese NT",
    shortName: "LOC",
    language: "jpn",
    languageName: "日本語",
    languageEnglishName: "Japanese",
    textDirection: "ltr",
    numberOfBooks: 27,
  },
  {
    id: "rus_syn",
    name: "Синодальный перевод",
    englishName: "Russian Synodal Bible",
    shortName: "SYN",
    language: "rus",
    languageName: "русский",
    languageEnglishName: "Russian",
    textDirection: "ltr",
    numberOfBooks: 66,
  },
  {
    id: "hrv_bib",
    name: "Biblica® Open Knjiga O Kristu",
    englishName: "Croatian NT (Biblica)",
    shortName: "BIB",
    language: "hrv",
    languageName: "hrvatski",
    languageEnglishName: "Croatian",
    textDirection: "ltr",
    numberOfBooks: 27,
  },
  {
    id: "ind_ayt",
    name: "Alkitab Yang Terbuka",
    englishName: "Indonesian AYT Bible",
    shortName: "AYT",
    language: "ind",
    languageName: "Indonesia",
    languageEnglishName: "Indonesian",
    textDirection: "ltr",
    numberOfBooks: 66,
  },
];

// Each translation's books.json, cut down: [id, name, commonName, chapters].
type BookRow = [string, string, string, number];

function bookList(rows: BookRow[]) {
  return rows.map(([id, name, commonName, numberOfChapters], i) => ({
    id,
    name,
    commonName,
    title: name,
    order: i + 1,
    numberOfChapters,
    firstChapterNumber: 1,
  }));
}

const englishBooks = (psalmName: string): BookRow[] => [
  ["GEN", "Genesis", "Genesis", 50],
  ["PSA", psalmName, "Psalms", 150],
  ["SNG", "Song of Solomon", "Song of Solomon", 8],
  ["MAT", "Matthew", "Matthew", 28],
  ["JHN", "John", "John", 21],
  ["ROM", "Romans", "Romans", 16],
  ["1CO", "1 Corinthians", "1 Corinthians", 16],
  ["PHP", "Philippians", "Philippians", 4],
  ["PHM", "Philemon", "Philemon", 1],
  ["HEB", "Hebrews", "Hebrews", 13],
  ["1JN", "1 John", "1 John", 5],
  ["JUD", "Jude", "Jude", 1],
];

const books: Record<string, ReturnType<typeof bookList>> = {
  AAB: bookList(englishBooks("Psalms")),
  BSB: bookList(englishBooks("Psalm")),
  ENGWEBP: bookList(englishBooks("Psalms")),
  spa_r09: bookList([
    ["GEN", "Génesis", "Génesis", 50],
    ["PSA", "Salmos", "Salmos", 150],
    ["JHN", "Juan", "Juan", 21],
    ["HEB", "Hebreos", "Hebreos", 13],
    ["JUD", "Judas", "Judas", 1],
  ]),
  spa_onbv: bookList([
    ["GEN", "Génesis", "Génesis", 50],
    ["JHN", "Juan", "Juan", 21],
  ]),
  // A New Testament.
  jpn_loc: bookList([
    ["MAT", "マタイの福音書", "マタイの福音書", 28],
    ["JHN", "ヨハネの福音書", "ヨハネの福音書", 21],
  ]),
  rus_syn: bookList([
    ["JHN", "Евангелие от Иоанна", "Евангелие от Иоанна", 21],
  ]),
  hrv_bib: bookList([["JHN", "Ivan", "Ivan", 21]]),
  por_onbv: bookList([["JHN", "João", "João", 21]]),
  ind_ayt: bookList([["JHN", "YOHANES", "YOHANES", 21]]),
  // The Hebrew Old Testament and the Greek New Testament.
  heb_wlc: bookList([
    ["GEN", "Genesis", "Genesis", 50],
    ["PSA", "Psalms", "Psalms", 150],
  ]),
  grc_sbl: bookList([
    ["JHN", "ΚΑΤΑ ΙΩΑΝΝΗΝ", "ΚΑΤΑ ΙΩΑΝΝΗΝ", 21],
    ["HEB", "ΠΡΟΣ ΕΒΡΑΙΟΥΣ", "ΠΡΟΣ ΕΒΡΑΙΟΥΣ", 13],
  ]),
};

const JOHN_3_16 =
  "For God so loved the world that He gave His one and only Son, that everyone who believes in Him shall not perish but have eternal life.";
const JOHN_3_17 =
  "For God did not send His Son into the world to condemn the world, but to save the world through Him.";
const JOHN_3_18 =
  "Whoever believes in Him is not condemned, but whoever does not believe has already been condemned, because he has not believed in the name of God’s one and only Son.";

const HEBREWS_11_1 =
  "Now faith is the assurance of what we hope for and the certainty of what we do not see.";
const JUDE_3 =
  "Beloved, although I made every effort to write to you about the salvation we share, I felt it necessary to write and urge you to contend earnestly for the faith entrusted once for all to the holy ones.";
const ROMANS_8: Record<number, string> = {
  37: "No, in all these things we are more than conquerors through Him who loved us.",
  38: "For I am convinced that neither death nor life, neither angels nor rulers, neither the present nor the future, nor any powers,",
  39: "neither height nor depth, nor anything else in all creation, will be able to separate us from the love of God that is in Christ Jesus our Lord.",
};
const ROMANS_9: Record<number, string> = {
  1: "I speak the truth in Christ; I am not lying, as confirmed by my conscience in the Holy Spirit.",
  2: "I have deep sorrow and unceasing anguish in my heart.",
  3: "For I could wish that I myself were cursed and cut off from Christ for the sake of my brothers, my own flesh and blood,",
};
const ROMANS_12_1 =
  "Therefore I urge you, brothers, on account of God’s mercy, to offer your bodies as living sacrifices, holy and pleasing to God, which is your spiritual service of worship.";
const FIRST_CORINTHIANS_15: Record<number, string> = {
  3: "For what I received I passed on to you as of first importance: that Christ died for our sins according to the Scriptures,",
  4: "that He was buried, that He was raised on the third day according to the Scriptures,",
  5: "and that He appeared to Cephas and then to the Twelve.",
  6: "After that, He appeared to more than five hundred brothers at once, most of whom are still living, though some have fallen asleep.",
  7: "Then He appeared to James, then to all the apostles.",
  8: "And last of all He appeared to me also, as to one of untimely birth.",
  9: "For I am the least of the apostles and am unworthy to be called an apostle, because I persecuted the church of God.",
  20: "But Christ has indeed been raised from the dead, the firstfruits of those who have fallen asleep.",
};
const PSALM_23_WEB = [
  "The LORD is my shepherd;\nI shall lack nothing.",
  "He makes me lie down in green pastures.\nHe leads me beside still waters.",
  "He restores my soul.\nHe guides me in the paths of righteousness for his name’s sake.",
  "Even though I walk through the valley of the shadow of death,\nI will fear no evil, for you are with me.\nYour rod and your staff,\nthey comfort me.",
  "You prepare a table before me\nin the presence of my enemies.\nYou anoint my head with oil.\nMy cup runs over.",
  "Surely goodness and loving kindness shall follow me all the days of my life,\nand I will dwell in the LORD’s house forever.",
];

function verse(number: number, text: string) {
  return { type: "verse", number, text };
}

function versesOf(texts: Record<number, string>) {
  return Object.entries(texts).map(([number, text]) =>
    verse(Number(number), text)
  );
}

const chapters: Record<string, unknown[]> = {
  "AAB/JHN/3": [
    { type: "heading", content: ["For God So Loved the World"] },
    { type: "verse", number: 16, text: JOHN_3_16 },
    { type: "verse", number: 17, text: JOHN_3_17 },
    { type: "line_break" },
    { type: "verse", number: 18, text: JOHN_3_18 },
  ],
  "AAB/1JN/1": [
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
  "AAB/HEB/11": [verse(1, HEBREWS_11_1)],
  "AAB/JUD/1": [verse(3, JUDE_3)],
  "AAB/ROM/8": versesOf(ROMANS_8),
  "AAB/ROM/9": versesOf(ROMANS_9),
  "AAB/ROM/12": [verse(1, ROMANS_12_1)],
  "AAB/1CO/15": versesOf(FIRST_CORINTHIANS_15),
  "ENGWEBP/PSA/23": PSALM_23_WEB.map((text, i) => verse(i + 1, text)),
  "spa_r09/GEN/1": [
    verse(1, "EN el principio crió Dios los cielos y la tierra."),
  ],
  "spa_onbv/JHN/3": [
    verse(
      16,
      "»Dios amó tanto al mundo, que dio a su único Hijo, para que todo el que cree en él no se pierda, sino tenga vida eterna."
    ),
  ],
  "spa_r09/JHN/3": [
    {
      type: "verse",
      number: 16,
      text: "Porque de tal manera amó Dios al mundo, que ha dado á su Hijo unigénito, para que todo aquel que en él cree, no se pierda, mas tenga vida eterna.",
    },
  ],
  "rus_syn/JHN/3": [
    verse(
      16,
      "Ибо так возлюбил Бог мир, что отдал Сына Своего Единородного, дабы всякий, верующий в Него, не погиб, но имел жизнь вечную."
    ),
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
    if (path === "d/verse-of-the-day/verses.json") {
      return Response.json({
        verses: [
          { book: "JHN", chapter: 3, verse: 16, categories: ["love"] },
          { book: "PRO", chapter: 17, verse: 22, categories: ["joy"] },
        ],
      });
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
            id: "AAB:JHN:3:16",
            title: "JHN 3:16 (AAB)",
            url: `${apiBase}/AAB/JHN/3.json`,
          },
        ],
      }
    );
  });

  it("reads book ids, numbered books, verse ranges and whole chapters", async () => {
    expect(await ids("JHN 3")).toEqual(["AAB:JHN:3:"]);
    expect(await ids("1 John 1:9")).toEqual(["AAB:1JN:1:9"]);
    expect(await ids("Genesis 1:1-3")).toEqual(["AAB:GEN:1:1-3"]);
    expect(await ids("What does john 3:16 mean?")).toEqual(["AAB:JHN:3:16"]);
  });

  it("uses a translation named in the reference", async () => {
    expect(await ids("Gen 1:1-3 WEB")).toEqual(["ENGWEBP:GEN:1:1-3"]);
    expect(await ids("John 1:1 in Greek")).toEqual(["grc_sbl:JHN:1:1"]);
  });

  it("reads a translation named in brackets", async () => {
    expect(await ids("Jude 3 (WEB)")).toEqual(["ENGWEBP:JUD:1:3"]);
    expect(await ids("Jude 3 [WEB]")).toEqual(["ENGWEBP:JUD:1:3"]);
    expect(await ids("John 1:1 (in Greek)")).toEqual(["grc_sbl:JHN:1:1"]);
    const { text } = await callJson("fetchVerse", {
      reference: "Psalm 23 (WEB)",
    });
    expect(text).toMatch(/^1\. The LORD is my shepherd;/);
  });

  it("refuses a reference too long to be one, before reading it", async () => {
    // A list-shaped query that doesn't end like a list is the slow case for
    // the list reader.
    const query = `John 3:16${", 1".repeat(2000)} x`;
    const { isError, text } = await call("getBibleReference", { query });
    expect(isError).toBe(true);
    expect(text).toMatch(/1000/);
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
      'Unknown translation "KJV". Did you mean eng_kjv? Use listTranslations() to find available translation ids.'
    );
  });
});

describe("fetchChapter", () => {
  it("returns the verses a result names, numbered", async () => {
    const {
      results: [result],
    } = await callJson("getBibleReference", { query: "John 3:16-17" });

    expect(await callJson("fetchChapter", { id: result.id })).toEqual({
      id: "AAB:JHN:3:16-17",
      title: "JHN 3:16-17 (AAB)",
      text: `16. ${JOHN_3_16}\n17. ${JOHN_3_17}`,
      url: `${apiBase}/AAB/JHN/3.json`,
      metadata: {
        translation: "AAB",
        book: "JHN",
        chapter: 3,
        verses: "16-17",
      },
    });
  });

  it("returns the whole chapter for a chapter result, without headings", async () => {
    const result = await callJson("fetchChapter", { id: "AAB:JHN:3:" });

    expect(result.title).toBe("JHN 3 (AAB)");
    expect(result.text).toBe(
      `16. ${JOHN_3_16}\n17. ${JOHN_3_17}\n18. ${JOHN_3_18}`
    );
    expect(result.metadata.verses).toBeNull();
  });

  it("fails when the API doesn’t have the chapter", async () => {
    // John 4 is in the book list but not in the fake API's chapters.
    expect(await callError("fetchChapter", { id: "AAB:JHN:4:" })).toContain(
      "chapter request failed: 404"
    );
  });

  it("refuses an id whose chapters the book doesn’t have, without downloading them", async () => {
    for (const id of ["AAB:JHN:99:", "AAB:GEN:1-60:", "AAB:GEN:1-999999999:"]) {
      expect(await callError("fetchChapter", { id })).toMatch(
        /^(John has 21|Genesis has 50) chapters\.$/
      );
    }
    expect(chapterRequests()).toHaveLength(0);
  });

  it("refuses a passage that ends before it starts", async () => {
    expect(await callError("getBibleReference", { query: "Romans 9-8" })).toBe(
      "Romans 9-8 ends before it starts."
    );
    expect(await callError("fetchChapter", { id: "AAB:ROM:9-8:" })).toBe(
      "Romans 9-8 ends before it starts."
    );
    expect(await callError("fetchChapter", { id: "AAB:ROM:9:5-8:2" })).toBe(
      "Romans 9:5-8:2 ends before it starts."
    );
    expect(chapterRequests()).toHaveLength(0);
  });

  it("reads an id without the trailing colon", async () => {
    const result = await callJson("fetchChapter", { id: "AAB:JHN:3" });
    expect(result.title).toBe("JHN 3 (AAB)");
    expect(result.text.split("\n")).toHaveLength(3);
  });

  it("refuses an id it didn’t make, without downloading anything", async () => {
    for (const id of ["John 3:16", "AAB:JHN:three:", "AAB:JHN:3:16-"]) {
      expect(await callError("fetchChapter", { id })).toBe(
        `"${id}" is not a result id from getBibleReference().`
      );
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("fetchVerse", () => {
  it("returns one verse’s text, without its number", async () => {
    expect(await callJson("fetchVerse", { reference: "John 3:16" })).toEqual({
      id: "AAB:JHN:3:16",
      title: "JHN 3:16 (AAB)",
      text: JOHN_3_16,
      url: `${apiBase}/AAB/JHN/3.json`,
      metadata: { translation: "AAB", book: "JHN", chapter: 3, verses: "16" },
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

  it("reads a whole chapter too", async () => {
    const result = await callJson("fetchVerse", { reference: "John 3" });
    expect(result.title).toBe("JHN 3 (AAB)");
    expect(result.text).toBe(
      `16. ${JOHN_3_16}
17. ${JOHN_3_17}
18. ${JOHN_3_18}`
    );
  });

  it("says when numbers after a reference couldn’t be read", async () => {
    // Some languages write John 3:16 as "John 3,16".
    const result = await callJson("fetchVerse", { reference: "John 3,16" });
    expect(result.title).toBe("JHN 3 (AAB)");
    expect(result.note).toBe('",16" was not understood and was left out.');
  });

  it("refuses text that isn’t a reference, without downloading anything", async () => {
    expect(await callError("fetchVerse", { reference: "the love verse" })).toBe(
      'Could not interpret "the love verse" as a Bible reference.'
    );
    expect(chapterRequests()).toHaveLength(0);
  });

  it("says when the chapter has no such verse", async () => {
    expect(await callError("fetchVerse", { reference: "John 3:99" })).toBe(
      "JHN 3:99 (AAB) was not found."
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
  /** The links for a reference, with any other settings. */
  async function links(reference: string, settings: object = {}) {
    return (await callJson("getSeedBibleLink", { reference, ...settings }))
      .links;
  }

  async function url(reference: string, settings: object = {}) {
    const [only, ...rest] = await links(reference, settings);
    expect(rest).toEqual([]);
    return only.url;
  }

  it("links to the verse in the integration reference’s form, leaving the translation to the app", async () => {
    expect(await links("John 3:16")).toEqual([
      {
        reference: "John 3:16",
        title: "JHN 3:16",
        url: "https://seedbible.org/?book=JHN&chapter=3&verse=16",
      },
    ]);
  });

  it("highlights a range or a list of verses", async () => {
    expect(await url("John 3:16-18")).toBe(
      "https://seedbible.org/?book=JHN&chapter=3&verse=16-18"
    );
    expect(await url("1 Cor 15:3-8, 20")).toBe(
      "https://seedbible.org/?book=1CO&chapter=15&verse=3-8,20"
    );
    expect(await url("Psalm 23")).toBe(
      "https://seedbible.org/?book=PSA&chapter=23"
    );
  });

  it("links in the translation the reference or parameter names", async () => {
    expect(await url("Genesis 1 WEB")).toBe(
      "https://seedbible.org/?translation=ENGWEBP&book=GEN&chapter=1"
    );
    expect(await url("Juan 3", { translation: "spa_r09" })).toBe(
      "https://seedbible.org/?translation=spa_r09&book=JHN&chapter=3"
    );
  });

  it("reads a licensed translation however the reference writes it", async () => {
    expect(await url("1 Cor 15:3-8, 20 in NASB2020")).toBe(
      "https://seedbible.org/?translation=NASB2020&book=1CO&chapter=15&verse=3-8,20"
    );
    expect(await url("Ps 23 [nasb2020]")).toBe(
      "https://seedbible.org/?translation=NASB2020&book=PSA&chapter=23"
    );
    expect(await url("Romans in AMP")).toBe(
      "https://seedbible.org/?translation=AMP&book=ROM&chapter=1"
    );
    expect(await url("Jude 3 AMP", { translation: "BSB" })).toBe(
      "https://seedbible.org/?translation=BSB&book=JUD&chapter=1&verse=3"
    );
    expect(
      await callError("getSeedBibleLink", { reference: "Hebrws 11 AMP" })
    ).toBe(
      'Could not interpret "Hebrws 11 AMP" as a Bible reference. Did you mean Hebrews?'
    );
  });

  it("says a licensed translation’s text isn’t available, wherever the reference names it", async () => {
    const licensed =
      "NASB2020 is licensed, so its text isn't in the Free Use Bible API. getSeedBibleLink() can still open it on Seed Bible.";
    for (const reference of [
      "What does John 3:16 say in NASB2020?",
      "John 3:16 nasb2020",
      "John 3:16 (NASB2020)",
    ]) {
      expect(await callError("fetchVerse", { reference })).toBe(licensed);
    }
    expect(
      await callError("getBibleReference", { query: "Ps 23 NASB2020" })
    ).toBe(licensed);
    expect(chapterRequests()).toHaveLength(0);
  });

  it("only takes a lowercase “amp” for the AMP where a translation name goes", async () => {
    expect(
      (
        await callJson("fetchVerse", {
          reference: "John 3:16 &amp; Romans 8:28",
        })
      ).text
    ).toBe(JOHN_3_16);
    expect(await url("Ps 23 amp")).toBe(
      "https://seedbible.org/?translation=AMP&book=PSA&chapter=23"
    );
    expect(await url("Ps 23 (in amp)")).toBe(
      "https://seedbible.org/?translation=AMP&book=PSA&chapter=23"
    );
    // An escaped "&" between references, which also splits them.
    expect(
      (await links("John 3:16 &amp; Romans 8:28")).map(
        (link: { reference: string; url: string }) => [link.reference, link.url]
      )
    ).toEqual([
      ["John 3:16", "https://seedbible.org/?book=JHN&chapter=3&verse=16"],
      ["Romans 8:28", "https://seedbible.org/?book=ROM&chapter=8&verse=28"],
    ]);
  });

  it("links to the licensed translations Seed Bible offers", async () => {
    expect(await url("Romans 8:28", { translation: "nasb2020" })).toBe(
      "https://seedbible.org/?translation=NASB2020&book=ROM&chapter=8&verse=28"
    );
    expect(await url("Ps 23 AMP")).toBe(
      "https://seedbible.org/?translation=AMP&book=PSA&chapter=23"
    );
    expect(
      await callError("fetchVerse", {
        reference: "Romans 8:28",
        translation: "NASB95",
      })
    ).toBe(
      "NASB95 is licensed, so its text isn't in the Free Use Bible API. getSeedBibleLink() can still open it on Seed Bible."
    );
  });

  it("prefers the translation parameter to one the reference names", async () => {
    expect(await url("John 3:16 WEB", { translation: "BSB" })).toBe(
      "https://seedbible.org/?translation=BSB&book=JHN&chapter=3&verse=16"
    );
    expect(await url("John 3:16", { translation: "BSB", language: "es" })).toBe(
      "https://seedbible.org/?translation=BSB&book=JHN&chapter=3&verse=16&lang=es"
    );
  });

  it("names a translation only in the link whose reference names it", async () => {
    expect(
      (await links("John 3:16; Genesis 1 WEB")).map(
        (link: { url: string }) => link.url
      )
    ).toEqual([
      "https://seedbible.org/?book=JHN&chapter=3&verse=16",
      "https://seedbible.org/?translation=ENGWEBP&book=GEN&chapter=1",
    ]);
  });

  it("sets the reader’s language, reading the reference in it", async () => {
    expect(await url("Juan 3:16", { language: "es" })).toBe(
      "https://seedbible.org/?book=JHN&chapter=3&verse=16&lang=es"
    );
    expect(await url("John 3:16", { language: "spa" })).toBe(
      "https://seedbible.org/?book=JHN&chapter=3&verse=16&lang=es"
    );
    expect(await url("John 3:16", { language: "id" })).toBe(
      "https://seedbible.org/?book=JHN&chapter=3&verse=16&lang=ind"
    );
    expect(await url("John 3:16", { language: "pt-BR" })).toBe(
      "https://seedbible.org/?book=JHN&chapter=3&verse=16&lang=pt"
    );
  });

  it("names the translation for a language Seed Bible’s menus aren’t in", async () => {
    expect(await url("Ivan 3:16", { language: "hrv" })).toBe(
      "https://seedbible.org/?translation=hrv_bib&book=JHN&chapter=3&verse=16"
    );
  });

  it("won’t link a reader to a book their language’s translation doesn’t have", async () => {
    // The app would open the language's default, which lacks the book, so
    // the error says how to pick a translation that has it.
    expect(
      await callError("getSeedBibleLink", {
        reference: "Genesis 1",
        language: "ja",
      })
    ).toBe(
      'jpn_loc does not include Genesis. To read it, find another Japanese translation with listTranslations(language: "jpn") and pass its id as translation.'
    );
  });

  it("refuses a language it doesn’t know", async () => {
    expect(
      await callError("getSeedBibleLink", {
        reference: "John 3:16",
        language: "Spanish",
      })
    ).toBe(
      'Unknown language "Spanish". Use a language code such as "es" or "spa"; listTranslations() shows each translation’s language.'
    );
  });

  it("puts each setting in its parameter", async () => {
    expect(
      await url("John 3", {
        theme: "dark",
        fontSize: "XL",
        uiSize: "L",
        keepScreenAwake: true,
        settingsView: "display-and-theme",
      })
    ).toBe(
      "https://seedbible.org/?book=JHN&chapter=3&app.themeId=dark&app.fontSize=XL&app.uiSize=L&app.keepScreenAwake=true&settingsView=display-and-theme"
    );
  });

  it("joins a shared session from its id or its share link", async () => {
    const expected =
      "https://seedbible.org/?book=JHN&chapter=3&sessionId=session-6ace2ad9";
    expect(await url("John 3", { sessionId: "session-6ace2ad9" })).toBe(
      expected
    );
    expect(
      await url("John 3", {
        sessionId:
          "https://seedbible.org/en/AAB/john/3?sessionId=session-6ace2ad9",
      })
    ).toBe(expected);
    expect(
      await url("John 3", {
        sessionId: "seedbible.org/en/AAB/john/3?sessionId=session-6ace2ad9",
      })
    ).toBe(expected);
    for (const sessionId of [
      "https://seedbible.org/en/AAB/john/3",
      "seedbible.org/en/AAB/john/3",
      "https://seedbible.org/?sessionId=%20",
      "Wednesday Bible study",
    ]) {
      expect(
        await callError("getSeedBibleLink", { reference: "John 3", sessionId })
      ).toBe(
        "That isn’t a shared reading session. Copy the link from the session’s share button, or pass its session id."
      );
    }
  });

  it("gives an iframe to embed the passage", async () => {
    expect(await links("John 3", { embed: true, theme: "light" })).toEqual([
      {
        reference: "John 3",
        title: "JHN 3",
        url: "https://seedbible.org/?book=JHN&chapter=3&app.themeId=light&embed=minimal",
        iframe: [
          "<iframe",
          '  src="https://seedbible.org/?book=JHN&amp;chapter=3&amp;app.themeId=light&amp;embed=minimal"',
          '  title="JHN 3 on Seed Bible"',
          '  width="100%"',
          '  height="600"',
          '  style="border: 0"',
          "></iframe>",
        ].join("\n"),
      },
    ]);
  });

  it("installs extensions, from Seed Bible or an extension set", async () => {
    expect(
      await url("John 3", { extensions: ["compare-extension", "word-study"] })
    ).toBe(
      "https://seedbible.org/?book=JHN&chapter=3&autoinstall-compare-extension=true&autoinstall-word-study=true"
    );
    expect(
      await url("John 3", {
        extensions: ["my-extension"],
        extensionSet: "https://example.org/extensions/set.json",
      })
    ).toBe(
      "https://seedbible.org/?book=JHN&chapter=3&extensionSet=https%3A%2F%2Fexample.org%2Fextensions%2Fset.json&autoinstall-my-extension=true"
    );
    expect(
      (
        await call("getSeedBibleLink", {
          reference: "John 3",
          extensionSet: "http://example.org/set.json",
        })
      ).isError
    ).toBe(true);
  });

  it("gives one link for each reference", async () => {
    expect(await links("John 3:16; Romans 8:28\nJude 3")).toEqual([
      {
        reference: "John 3:16",
        title: "JHN 3:16",
        url: "https://seedbible.org/?book=JHN&chapter=3&verse=16",
      },
      {
        reference: "Romans 8:28",
        title: "ROM 8:28",
        url: "https://seedbible.org/?book=ROM&chapter=8&verse=28",
      },
      {
        reference: "Jude 3",
        title: "JUD 1:3",
        url: "https://seedbible.org/?book=JUD&chapter=1&verse=3",
      },
    ]);
  });

  it("downloads each book list once for all the references", async () => {
    await links("John 3:16; Romans 8:28\nJude 3");
    expect(
      fetchMock.mock.calls.filter(([url]) => url.endsWith("/AAB/books.json"))
    ).toHaveLength(1);
  });

  it("reads a list's later chapters with the book before them", async () => {
    expect(await links("John 3:16-18; 4:1")).toEqual([
      {
        reference: "John 3:16-18",
        title: "JHN 3:16-18",
        url: "https://seedbible.org/?book=JHN&chapter=3&verse=16-18",
      },
      {
        reference: "4:1",
        title: "JHN 4:1",
        url: "https://seedbible.org/?book=JHN&chapter=4&verse=1",
      },
    ]);
    expect(
      (await links("John 3:16; 1 John 4:8")).map(
        (link: { reference: string; url: string }) => [link.reference, link.url]
      )
    ).toEqual([
      ["John 3:16", "https://seedbible.org/?book=JHN&chapter=3&verse=16"],
      ["1 John 4:8", "https://seedbible.org/?book=1JN&chapter=4&verse=8"],
    ]);
  });

  it("reads a number after a verse as a new chapter, not another verse", async () => {
    const urls = async (reference: string) =>
      (await links(reference)).map((link: { url: string }) => link.url);
    expect(await urls("Romans 8:28; 12")).toEqual([
      "https://seedbible.org/?book=ROM&chapter=8&verse=28",
      "https://seedbible.org/?book=ROM&chapter=12",
    ]);
    expect(await urls("Romans 8:28; 12.")).toEqual([
      "https://seedbible.org/?book=ROM&chapter=8&verse=28",
      "https://seedbible.org/?book=ROM&chapter=12",
    ]);
    expect(await urls("Genesis 1 WEB; 3")).toEqual([
      "https://seedbible.org/?translation=ENGWEBP&book=GEN&chapter=1",
      "https://seedbible.org/?translation=ENGWEBP&book=GEN&chapter=3",
    ]);
    expect(await urls("John 3:16; 4:1-5:2")).toEqual([
      "https://seedbible.org/?book=JHN&chapter=3&verse=16",
      "https://seedbible.org/?book=JHN&chapter=4&verse=1-54",
    ]);
  });

  it("can’t continue a reference it couldn’t read", async () => {
    expect(await links("John 3:16; Phil 1; 2")).toEqual([
      {
        reference: "John 3:16",
        title: "JHN 3:16",
        url: "https://seedbible.org/?book=JHN&chapter=3&verse=16",
      },
      {
        reference: "Phil 1",
        error:
          '"Phil 1" could mean Philippians 1 or Philemon 1. Use the full book name.',
      },
      {
        reference: "2",
        error: 'Could not interpret "2" as a Bible reference.',
      },
    ]);
  });

  it("says which chapter a book on its own opens", async () => {
    expect(await links("Romans")).toEqual([
      {
        reference: "Romans",
        title: "ROM 1",
        url: "https://seedbible.org/?book=ROM&chapter=1",
        note: "Romans has 16 chapters; this link opens chapter 1.",
      },
    ]);
  });

  it("gives one link for each chapter a verse list names", async () => {
    expect(await links("John 3:16-18, 4:1")).toEqual([
      {
        reference: "John 3:16-18, 4:1",
        title: "JHN 3:16-18",
        url: "https://seedbible.org/?book=JHN&chapter=3&verse=16-18",
      },
      {
        reference: "John 3:16-18, 4:1",
        title: "JHN 4:1",
        url: "https://seedbible.org/?book=JHN&chapter=4&verse=1",
      },
    ]);
  });

  it("explains a reference it can’t read alongside the links it could make", async () => {
    expect(await links("John 3:16; the Gospels")).toEqual([
      {
        reference: "John 3:16",
        title: "JHN 3:16",
        url: "https://seedbible.org/?book=JHN&chapter=3&verse=16",
      },
      {
        reference: "the Gospels",
        error: 'Could not interpret "the Gospels" as a Bible reference.',
      },
    ]);
  });

  it("asks for the full name of a short one beside the links it could make", async () => {
    expect(await links("John 3:16; Phil 1")).toEqual([
      {
        reference: "John 3:16",
        title: "JHN 3:16",
        url: "https://seedbible.org/?book=JHN&chapter=3&verse=16",
      },
      {
        reference: "Phil 1",
        error:
          '"Phil 1" could mean Philippians 1 or Philemon 1. Use the full book name.',
      },
    ]);
  });

  it("explains text that isn’t a reference", async () => {
    expect(
      await callError("getSeedBibleLink", { reference: "the Gospels" })
    ).toBe('Could not interpret "the Gospels" as a Bible reference.');
    expect(
      await callError("getSeedBibleLink", {
        reference: "the Gospels; Hebrws 11",
      })
    ).toBe(
      'Could not interpret "the Gospels" as a Bible reference. Could not interpret "Hebrws 11" as a Bible reference. Did you mean Hebrews?'
    );
    expect(await callError("getSeedBibleLink", { reference: " ; " })).toBe(
      "Give a Bible reference to link to."
    );
  });
});

describe("listTranslations", () => {
  it("lists every translation with the total", async () => {
    const result = await callJson("listTranslations", {});

    expect(result.total).toBe(10);
    expect(result.translations).toEqual(translations);
  });

  it("filters by language and name", async () => {
    const spanish = await callJson("listTranslations", {
      language: "Spanish",
    });
    expect(spanish.translations.map((t: { id: string }) => t.id)).toEqual([
      "spa_r09",
      "spa_onbv",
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

    expect(result.total).toBe(4);
    expect(result.translations.map((t: { id: string }) => t.id)).toEqual([
      "AAB",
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

describe("choosing the translation", () => {
  async function ids(args: Record<string, string>) {
    const { results } = await callJson("getBibleReference", args);
    return results.map((r: { id: string }) => r.id);
  }

  it("uses Seed Bible’s English default, the AAB, when given no translation or language", async () => {
    expect(await callJson("fetchVerse", { reference: "Jude 3" })).toMatchObject(
      { id: "AAB:JUD:1:3", text: JUDE_3 }
    );
  });

  it("uses Seed Bible’s default for the language, from its app or API code", async () => {
    for (const language of ["es", "spa", "ES"]) {
      const result = await callJson("fetchVerse", {
        reference: "Juan 3:16",
        language,
      });
      expect(result.id, language).toBe("spa_onbv:JHN:3:16");
      expect(result.text).toMatch(/^»Dios amó tanto al mundo/);
      expect(result.note).toBeUndefined();
    }
  });

  it("lets a translation in the reference or the translation setting win over the language", async () => {
    expect(await ids({ query: "Gen 1:1 WEB", language: "es" })).toEqual([
      "ENGWEBP:GEN:1:1",
    ]);
    expect(
      await ids({ query: "John 3:16", translation: "spa_r09", language: "en" })
    ).toEqual(["spa_r09:JHN:3:16"]);
  });

  it("says which translation it used for a language without its own", async () => {
    const { results } = await callJson("getBibleReference", {
      query: "John 3:16",
      language: "mn",
    });
    expect(results).toEqual([
      expect.objectContaining({
        id: "rus_syn:JHN:3:16",
        note: 'Seed Bible has no default translation for Mongolian, so this is the Russian Synodal Bible (rus_syn). To look for a Mongolian one, use listTranslations(language: "Mongolian").',
      }),
    ]);
  });

  it("doesn’t say it picked a translation the reference named", async () => {
    const { results } = await callJson("getBibleReference", {
      query: "John 3:16 rus_syn",
      language: "mn",
    });
    expect(results).toHaveLength(1);
    expect(results[0].id).toBe("rus_syn:JHN:3:16");
    expect(results[0]).not.toHaveProperty("note");

    const verse = await callJson("fetchVerse", {
      reference: "John 3:16 rus_syn",
      language: "mn",
    });
    expect(verse.id).toBe("rus_syn:JHN:3:16");
    expect(verse.text).toMatch(/^Ибо так возлюбил Бог мир/);
    expect(verse).not.toHaveProperty("note");
  });

  it('reads Indonesian’s standard code, which the app writes "ind"', async () => {
    for (const language of ["id", "ind", "id-ID"]) {
      expect(await ids({ query: "John 3:16", language }), language).toEqual([
        "ind_ayt:JHN:3:16",
      ]);
    }
  });

  it("reports the real problem when the translation list can’t be downloaded either", async () => {
    const serve = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url) =>
      url.endsWith("/available_translations.json")
        ? new Response("Unavailable", { status: 503 })
        : serve(url)
    );
    expect(
      await callError("fetchVerse", {
        reference: "Genesis 1:1",
        language: "ja",
      })
    ).toBe("jpn_loc does not include Genesis.");
  });

  it("calls itself Seed Bible", () => {
    expect(client.getServerVersion()?.name).toBe("Seed Bible");
  });

  it("reads a regional language tag as its language", async () => {
    for (const language of ["es-MX", "es_419"]) {
      expect(await ids({ query: "Juan 3:16", language }), language).toEqual([
        "spa_onbv:JHN:3:16",
      ]);
    }
  });

  it("uses a translation in a language Seed Bible has no default for, from its API code", async () => {
    const { results } = await callJson("getBibleReference", {
      query: "Ivan 3:16",
      language: "hrv",
    });
    expect(results).toEqual([
      expect.not.objectContaining({ note: expect.anything() }),
    ]);
    expect(results[0].id).toBe("hrv_bib:JHN:3:16");
  });

  it("refuses an unknown translation after a reference in the language’s own book names", async () => {
    expect(
      await callError("fetchVerse", {
        reference: "Juan 3:16 RVR",
        language: "es",
      })
    ).toBe(
      'Unknown translation "RVR". Use listTranslations() to find available translation ids.'
    );
  });

  it("doesn’t download the translation list for the English default", async () => {
    await callJson("fetchVerse", { reference: "Jude 3" });
    expect(
      fetchMock.mock.calls.filter(([url]) =>
        url.endsWith("/available_translations.json")
      )
    ).toHaveLength(0);
  });

  it("recognizes AAB as a short translation name without downloading the translation list", async () => {
    expect(
      await callJson("fetchVerse", { reference: "Jude 3", translation: "AAB" })
    ).toMatchObject({ id: "AAB:JUD:1:3", text: JUDE_3 });
    expect(await ids({ query: "Jude 3 [AAB]" })).toEqual(["AAB:JUD:1:3"]);
    expect(await ids({ query: "John 3:16 in AAB" })).toEqual(["AAB:JHN:3:16"]);
    expect(
      fetchMock.mock.calls.filter(([url]) =>
        url.endsWith("/available_translations.json")
      )
    ).toHaveLength(0);
  });

  it("still picks a language’s default when the translation list can’t be downloaded", async () => {
    const serve = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url) =>
      url.endsWith("/available_translations.json")
        ? new Response("Unavailable", { status: 503 })
        : serve(url)
    );
    expect(await ids({ query: "Juan 3:16", language: "es" })).toEqual([
      "spa_onbv:JHN:3:16",
    ]);
  });

  it("refuses a language code that only looks like one to JavaScript", async () => {
    for (const language of ["constructor", "__proto__"]) {
      expect(
        await callError("fetchVerse", { reference: "John 3:16", language }),
        language
      ).toBe(
        `Unknown language "${language}". Use a language code such as "es" or "spa"; listTranslations() shows each translation’s language.`
      );
    }
  });

  it("uses the language for the verse of the day", async () => {
    const verse = await callJson("getVerseOfTheDay", {
      date: "2026-12-09",
      category: "love",
      language: "es",
    });
    expect(verse).toMatchObject({ id: "spa_onbv:JHN:3:16" });
    expect(verse.text).toMatch(/^»Dios amó tanto al mundo/);

    const missing = await callJson("getVerseOfTheDay", {
      date: "2026-12-09",
      category: "joy",
      language: "ja",
    });
    expect(missing).toMatchObject({
      id: "jpn_loc:PRO:17:22",
      text: null,
      note: 'jpn_loc does not include Proverbs. To read it, find another Japanese translation with listTranslations(language: "jpn") and pass its id as translation.',
    });
    expect(missing).not.toHaveProperty("url");
    expect(missing).not.toHaveProperty("seedBibleUrl");
  });

  it("says where to look when the language’s default doesn’t have the book", async () => {
    expect(
      await callError("fetchVerse", {
        reference: "Genesis 1:1",
        language: "ja",
      })
    ).toBe(
      'jpn_loc does not include Genesis. To read it, find another Japanese translation with listTranslations(language: "jpn") and pass its id as translation.'
    );
    expect(chapterRequests()).toHaveLength(0);
  });

  it("refuses a language it doesn’t know", async () => {
    expect(
      await callError("fetchVerse", {
        reference: "John 3:16",
        language: "Klingon",
      })
    ).toBe(
      'Unknown language "Klingon". Use a language code such as "es" or "spa"; listTranslations() shows each translation’s language.'
    );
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

describe("reading references", () => {
  async function ids(query: string, translation?: string) {
    const { results } = await callJson("getBibleReference", {
      query,
      translation,
    });
    return results.map((r: { id: string }) => r.id);
  }

  it.each([
    ["Ps 23", "AAB:PSA:23:"],
    ["Matt 5:3", "AAB:MAT:5:3"],
    ["Phil 4", "AAB:PHP:4:"],
    ["1 Cor 13:4", "AAB:1CO:13:4"],
    ["Song of Solomon 2:1", "AAB:SNG:2:1"],
    ["Joh 3", "AAB:JHN:3:"],
  ])("reads the short or long book name in %s", async (query, id) => {
    expect(await ids(query)).toEqual([id]);
  });

  it("reads Hebrews in the default translation, not the Hebrew Old Testament", async () => {
    expect(await ids("Hebrews 11:1")).toEqual(["AAB:HEB:11:1"]);
    expect(
      (await callJson("fetchVerse", { reference: "Hebrews 11:1" })).text
    ).toBe(HEBREWS_11_1);
    expect(
      (await callJson("getSeedBibleLink", { reference: "Hebrews 11:1" }))
        .links[0].url
    ).toBe("https://seedbible.org/?book=HEB&chapter=11&verse=1");
  });

  it("only takes a translation name written as a word of its own", async () => {
    expect(await ids("John 3:16 from the website")).toEqual(["AAB:JHN:3:16"]);
  });

  it("reads a number after a one-chapter book as a verse", async () => {
    expect(await ids("Jude 3")).toEqual(["AAB:JUD:1:3"]);
    expect((await callJson("fetchVerse", { reference: "Jude 3" })).text).toBe(
      JUDE_3
    );
  });

  it("reads a book on its own as its first chapter, saying how to ask for the rest", async () => {
    const { results } = await callJson("getBibleReference", {
      query: "Romans",
    });
    expect(results).toEqual([
      expect.objectContaining({
        id: "AAB:ROM:1:",
        note: 'Romans has 16 chapters; this is chapter 1. For the whole book, ask for "Romans 1-16".',
      }),
    ]);
    // A one-chapter book is already whole, so it needs no note.
    const jude = await callJson("getBibleReference", { query: "Jude" });
    expect(jude.results).toEqual([
      expect.not.objectContaining({ note: expect.anything() }),
    ]);
    expect(jude.results[0].id).toBe("AAB:JUD:1:");
    // One of the app's listed abbreviations.
    expect(await ids("Phil")).toEqual(["AAB:PHP:1:"]);
  });

  it("doesn’t read a word on its own as the book it starts", async () => {
    expect(await ids("a")).toEqual([]);
    expect(await ids("Ph")).toEqual([]);
    expect(await ids("Son")).toEqual([]);
  });

  it("reads accented book names in the translation’s language", async () => {
    expect(await ids("Génesis 1:1", "spa_r09")).toEqual(["spa_r09:GEN:1:1"]);
    expect(
      (
        await callJson("fetchVerse", {
          reference: "Génesis 1:1",
          translation: "spa_r09",
        })
      ).text
    ).toBe("EN el principio crió Dios los cielos y la tierra.");
  });

  it("offers each book a shortened name could mean", async () => {
    expect(await ids("Phil 1")).toEqual(["AAB:PHP:1:", "AAB:PHM:1:"]);
    expect(await callError("fetchVerse", { reference: "Phil 1:1" })).toBe(
      '"Phil 1:1" could mean Philippians 1:1 or Philemon 1:1. Use the full book name.'
    );
  });

  it("keeps only the books a shortened name fits", async () => {
    // Philemon has chapter 1 but not 3, so only Philippians fits.
    expect(await ids("Phil 1-3")).toEqual(["AAB:PHP:1-3:"]);
    expect(await ids("Phil 1:1-2:3")).toEqual(["AAB:PHP:1:1-2:3"]);
  });

  it("doesn’t suggest a book when the book was right", async () => {
    expect(await callError("fetchVerse", { reference: "John 1-2:3" })).toBe(
      'Could not interpret "John 1-2:3" as a Bible reference.'
    );
  });

  it("refuses a book that doesn’t exist, rather than linking to it", async () => {
    expect(await callError("getSeedBibleLink", { reference: "JHM 3" })).toBe(
      'Could not interpret "JHM 3" as a Bible reference.'
    );
    expect(
      await callError("getSeedBibleLink", { reference: "Hebrws 11 WEB" })
    ).toBe(
      'Could not interpret "Hebrws 11 WEB" as a Bible reference. Did you mean Hebrews?'
    );
    expect(await callError("fetchVerse", { reference: "Hebrws 11:1" })).toBe(
      'Could not interpret "Hebrws 11:1" as a Bible reference. Did you mean Hebrews?'
    );
  });

  it("says when the translation doesn’t have the book", async () => {
    expect(
      await callError("fetchVerse", {
        reference: "Hebrews 11:1",
        translation: "WLC",
      })
    ).toBe("heb_wlc does not include Hebrews.");
    expect(
      await callError("getSeedBibleLink", {
        reference: "Hebrews 11",
        translation: "WLC",
      })
    ).toBe("heb_wlc does not include Hebrews.");
    expect(chapterRequests()).toHaveLength(0);
  });

  it("reads a range across two chapters, numbering verses with their chapter", async () => {
    const result = await callJson("fetchVerse", {
      reference: "Romans 8:38-9:2",
    });

    expect(result).toMatchObject({
      id: "AAB:ROM:8:38-9:2",
      title: "ROM 8:38-9:2 (AAB)",
      metadata: {
        translation: "AAB",
        book: "ROM",
        chapter: 8,
        verses: "38-9:2",
      },
    });
    expect(result.text).toBe(
      [
        `8:38. ${ROMANS_8[38]}`,
        `8:39. ${ROMANS_8[39]}`,
        `9:1. ${ROMANS_9[1]}`,
        `9:2. ${ROMANS_9[2]}`,
      ].join("\n")
    );
    expect((await callJson("fetchChapter", { id: result.id })).text).toBe(
      result.text
    );
  });

  it("reads a range of whole chapters", async () => {
    const [result] = (
      await callJson("getBibleReference", { query: "Romans 8-9" })
    ).results;
    expect(result.id).toBe("AAB:ROM:8-9:");
    expect(result.title).toBe("ROM 8-9 (AAB)");

    const { text, metadata } = await callJson("fetchChapter", {
      id: result.id,
    });
    expect(metadata).toEqual({
      translation: "AAB",
      book: "ROM",
      chapter: 8,
      endChapter: 9,
      verses: null,
    });
    expect(text.split("\n").map((line: string) => line.split(" ")[0])).toEqual([
      "8:37.",
      "8:38.",
      "8:39.",
      "9:1.",
      "9:2.",
      "9:3.",
    ]);
  });

  it("links to the first chapter of a passage across chapters, saying where it ends", async () => {
    const note = (end: string) =>
      `Seed Bible shows one chapter at a time, so this link opens Romans 8. The passage continues to Romans ${end}.`;
    expect(
      await callJson("getSeedBibleLink", { reference: "Romans 8:38-9:2" })
    ).toEqual({
      links: [
        {
          reference: "Romans 8:38-9:2",
          title: "ROM 8:38-9:2",
          url: "https://seedbible.org/?book=ROM&chapter=8&verse=38-39",
          note: note("9:2"),
        },
      ],
    });
    expect(
      (await callJson("getSeedBibleLink", { reference: "Romans 8-9" })).links[0]
    ).toMatchObject({
      url: "https://seedbible.org/?book=ROM&chapter=8",
      note: note("9"),
    });
  });

  it("says how many chapters a book has when asked for one past its end", async () => {
    expect(await callError("fetchVerse", { reference: "Romans 17:1" })).toBe(
      "Romans has 16 chapters."
    );
    expect(await callError("fetchVerse", { reference: "Jude 2:1" })).toBe(
      "Jude has 1 chapter."
    );
    expect(
      await callError("getBibleReference", { query: "Romans 15-17" })
    ).toBe("Romans has 16 chapters.");
    expect(chapterRequests()).toHaveLength(0);
  });

  it("says when a passage is more than the server can download at once", async () => {
    const answer = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url) => {
      // What Cloudflare throws past its limit on requests per request.
      if (url.endsWith(".simple.json"))
        throw new Error("Too many subrequests.");
      return answer(url);
    });

    expect(await callError("fetchChapter", { id: "AAB:ROM:8-9:" })).toBe(
      "ROM 8-9 (AAB) covers 2 chapters, more than can be downloaded at once. Ask for fewer chapters."
    );
  });

  it("refuses a translation it doesn’t know at the end of a reference, rather than reading another", async () => {
    for (const tool of ["fetchVerse", "getSeedBibleLink"]) {
      expect(await callError(tool, { reference: "John 3:16 KJV" })).toBe(
        'Unknown translation "KJV". Did you mean eng_kjv? Use listTranslations() to find available translation ids.'
      );
    }
    expect(await callError("getBibleReference", { query: "Ps 23 (NIV)" })).toBe(
      'Unknown translation "NIV". Use listTranslations() to find available translation ids.'
    );
    expect(chapterRequests()).toHaveLength(0);
  });

  it("uses a translation id written at the end of a reference", async () => {
    expect(await ids("Juan 3:16 spa_r09")).toEqual(["spa_r09:JHN:3:16"]);
    expect(await ids("John 3:16 (ENGWEBP)")).toEqual(["ENGWEBP:JHN:3:16"]);
  });

  it("doesn’t take a word in capitals after other text as a translation", async () => {
    expect(await ids("Tell me about the NIV")).toEqual([]);
    expect(await ids("Tell me about an amp")).toEqual([]);
    // The translation parameter wins over a word it doesn't know.
    expect(await ids("John 3:16 KJV", "WEB")).toEqual(["ENGWEBP:JHN:3:16"]);
  });

  it("reads a question that ends in a word printed in capitals, like LORD", async () => {
    expect(await ids("What does Psalm 23 say about the LORD")).toEqual([
      "AAB:PSA:23:",
    ]);
    expect(
      (await callJson("fetchVerse", { reference: "Is John 3:16 about GOD?" }))
        .text
    ).toBe(JOHN_3_16);
    expect(await ids("John 3:16 please")).toEqual(["AAB:JHN:3:16"]);
  });

  it("refuses an unknown translation asked for in a question or in lower case", async () => {
    const kjv =
      'Unknown translation "KJV". Did you mean eng_kjv? Use listTranslations() to find available translation ids.';
    expect(
      await callError("fetchVerse", {
        reference: "What does John 3:16 say in KJV?",
      })
    ).toBe(kjv);
    expect(await callError("fetchVerse", { reference: "John 3:16 kjv" })).toBe(
      kjv.replace('"KJV"', '"kjv"')
    );
    expect(chapterRequests()).toHaveLength(0);
  });

  it("suggests ids for an unknown translation parameter or result id", async () => {
    const kjv =
      'Unknown translation "KJV". Did you mean eng_kjv? Use listTranslations() to find available translation ids.';
    expect(
      await callError("fetchVerse", {
        reference: "John 3:16",
        translation: "KJV",
      })
    ).toBe(kjv);
    expect(await callError("fetchChapter", { id: "KJV:JHN:3:16" })).toBe(kjv);
  });

  it("doesn’t read the abbreviation of a book the translation lacks as a book", async () => {
    // "man" is the Prayer of Manasseh's abbreviation, which the AAB doesn't have.
    expect(await ids("man")).toEqual([]);
  });

  it("leaves out listed verses past the end of the chapter, and says so", async () => {
    const verse = await callJson("fetchVerse", {
      reference: "John 3:16, 99, 120-130",
    });
    expect(verse.text).toBe(`16. ${JOHN_3_16}`);
    expect(verse.note).toBe(
      "John 3 has 18 verses, so 99 and 120-130 were left out."
    );

    const chapter = await callJson("fetchChapter", { id: "AAB:JHN:3:17,99" });
    expect(chapter.note).toBe("John 3 has 18 verses, so 99 was left out.");

    expect(await callError("fetchChapter", { id: "AAB:JHN:3:99" })).toBe(
      "JHN 3:99 (AAB) was not found."
    );
  });

  it("names the other references a sentence mentions", async () => {
    const { results } = await callJson("getBibleReference", {
      query: "Compare John 3:16 with 1 John 1:9 and Romans 8:38",
    });
    expect(results).toEqual([
      expect.objectContaining({
        id: "AAB:JHN:3:16",
        note: "Also mentions 1 John 1:9 and Romans 8:38; ask for them separately.",
      }),
    ]);

    const verse = await callJson("fetchVerse", {
      reference: "Is John 3:16 like 1 John 1:9?",
    });
    expect(verse.note).toBe("Also mentions 1 John 1:9; ask for it separately.");
  });

  it("reads every part of a verse list", async () => {
    const { id, title, text } = await callJson("fetchVerse", {
      reference: "1 Corinthians 15:3-8, 20",
    });

    expect(id).toBe("AAB:1CO:15:3-8,20");
    expect(title).toBe("1CO 15:3-8,20 (AAB)");
    expect(text).toBe(
      [3, 4, 5, 6, 7, 8, 20]
        .map((n) => `${n}. ${FIRST_CORINTHIANS_15[n]}`)
        .join("\n")
    );
    expect((await callJson("fetchChapter", { id })).text).toBe(text);
  });

  it("reads a list that names another chapter, downloading only the chapters named", async () => {
    const result = await callJson("fetchVerse", {
      reference: "Romans 8:38-39, 12:1",
    });
    expect(result).toMatchObject({
      id: "AAB:ROM:8:38-39;12:1",
      title: "ROM 8:38-39; 12:1 (AAB)",
      metadata: {
        chapter: 8,
        verses: "38-39",
        more: [{ chapter: 12, verses: "1" }],
      },
    });
    expect(result.text).toBe(
      [
        `8:38. ${ROMANS_8[38]}`,
        `8:39. ${ROMANS_8[39]}`,
        `12:1. ${ROMANS_12_1}`,
      ].join("\n")
    );
    expect(
      chapterRequests().map(([url]) => url.split("/").slice(-2).join("/"))
    ).toEqual(
      expect.arrayContaining(["ROM/8.simple.json", "ROM/12.simple.json"])
    );
    expect(chapterRequests()).toHaveLength(2);
    expect((await callJson("fetchChapter", { id: result.id })).text).toBe(
      result.text
    );
  });

  it("reads a list of whole chapters", async () => {
    const [result] = (
      await callJson("getBibleReference", { query: "Romans 9, 12" })
    ).results;
    expect(result.id).toBe("AAB:ROM:9;12");
    expect(result.title).toBe("ROM 9; 12 (AAB)");
    const { text } = await callJson("fetchChapter", { id: result.id });
    expect(text.split("\n").map((line: string) => line.split(" ")[0])).toEqual([
      "9:1.",
      "9:2.",
      "9:3.",
      "12:1.",
    ]);
  });

  it("names a repeated chapter or verse once", async () => {
    const [chapter] = (
      await callJson("getBibleReference", { query: "Romans 9, 9" })
    ).results;
    expect(chapter.id).toBe("AAB:ROM:9:");
    expect(chapter.title).toBe("ROM 9 (AAB)");
    const verses = await callJson("fetchVerse", {
      reference: "Romans 8:37-39, 38",
    });
    expect(verses.id).toBe("AAB:ROM:8:37-39");
    expect(verses.text.split("\n")).toHaveLength(3);
  });

  it("says which listed verses past a chapter’s end were left out, chapter by chapter", async () => {
    const { note } = await callJson("fetchVerse", {
      reference: "Romans 8:38, 9:2, 99",
    });
    expect(note).toBe("Romans 9 has 3 verses, so 99 was left out.");
  });

  it("puts a verse list in order, without repeats, so the title matches the text", async () => {
    const { id, title } = await callJson("fetchVerse", {
      reference: "1 Cor 15:20, 3-8, 20",
    });
    expect(id).toBe("AAB:1CO:15:3-8,20");
    expect(title).toBe("1CO 15:3-8,20 (AAB)");
  });

  it("still reads a translation written after the reference", async () => {
    const { text } = await callJson("fetchVerse", {
      reference: "Ps 23:1-6 WEB",
    });
    expect(text.split("\n")[0]).toBe("1. The LORD is my shepherd;");

    expect(
      (await callJson("getSeedBibleLink", { reference: "Ps 23 WEB" })).links[0]
        .url
    ).toBe("https://seedbible.org/?translation=ENGWEBP&book=PSA&chapter=23");
  });

  it("gives real translation ids as examples", async () => {
    const { tools } = await client.listTools();
    const descriptions = tools.flatMap((tool) => {
      const translation = tool.inputSchema.properties?.translation as
        | { description?: string }
        | undefined;
      return translation?.description ? [translation.description] : [];
    });
    expect(descriptions.length).toBeGreaterThan(0);

    const known = translations.map((t) => t.id);
    for (const description of descriptions) {
      for (const [, id] of description.matchAll(/e\.g\. "([^"]+)"/g)) {
        expect(known).toContain(id);
      }
    }
  });
});
