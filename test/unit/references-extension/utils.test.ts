import type { Mock } from "vitest";
import {
  createBibleDataManager,
  type BibleDataManager,
} from "@packages/seed-bible/seed-bible/managers/BibleDataManager";
import { FreeUseBibleAPI } from "@packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";
import {
  DATASET_CACHE_TTL_MS,
  DATASET_DB_OPEN_TIMEOUT_MS,
  DATASET_NOT_FOUND_TTL_MS,
  createInMemoryDatasetStore,
  type OfflineDatasetStore,
} from "@packages/seed-bible/seed-bible/managers/OfflineDatasetStore";
import type { CrossReference } from "@packages/references-extension/references/manager/interfaces";
import {
  GetReferences,
  createRefsWithText,
  downloadReferences,
  estimateReferencesSizeBytes,
  formatReference,
  getVerseReferences,
  groupReferencesBySection,
  loadReferenceDatasetIndex,
  loadReferencePassage,
  referenceSectionOf,
  selectTopReferences,
} from "@packages/references-extension/references/manager/utils";
import { createResponse } from "../seed-bible/managers/testUtils/mockBibleApiData";

const ENDPOINT = "https://bible.example/";
const DATASET_URL = `${ENDPOINT}api/d/open-cross-ref`;
const DAY_MS = 24 * 60 * 60 * 1000;

let fetchMock: Mock;
const originalFetch = globalThis.fetch;

beforeEach(() => {
  fetchMock = vi.fn(() => Promise.reject(new Error("No network in tests")));
  globalThis.fetch = fetchMock;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-01T00:00:00Z"));
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function ref(overrides: Partial<CrossReference> = {}): CrossReference {
  return { book: "GEN", chapter: 1, verse: 1, ...overrides };
}

/** A chapter payload shaped the way the open-cross-ref API returns one. */
function chapterPayload(
  verses: Array<{ verse: number; references: CrossReference[] }>
) {
  return { chapter: { content: verses } };
}

/** A `books.json` payload, listing books the way the dataset does. */
function booksPayload(
  books: Array<{
    id: string;
    numberOfChapters: number;
    totalNumberOfReferences?: number;
  }>
) {
  return {
    books: books.map((book) => ({ totalNumberOfReferences: 0, ...book })),
  };
}

/**
 * Routes `fetch` by URL, so a test states what the API holds rather than what
 * order the code asks for it in. `chapter` returning undefined is a 404, and
 * throwing is a request that never reaches the server.
 */
function serveApi(options: {
  // Loose, so a test can serve a malformed payload as well as a well-formed one.
  books?: unknown;
  chapter?: (bookId: string, chapter: number) => unknown;
}) {
  fetchMock.mockImplementation(async (url: string) => {
    if (url === `${DATASET_URL}/books.json`) {
      if (!options.books) {
        throw new Error(`Unexpected books request: ${url}`);
      }
      return createResponse(options.books);
    }

    const match = /\/([A-Z0-9]+)\/(\d+)\.json$/.exec(url);
    if (!match || !options.chapter) {
      throw new Error(`Unexpected request: ${url}`);
    }
    const payload = await options.chapter(match[1]!, Number(match[2]!));
    return payload === undefined
      ? createResponse(null, 404, "Not Found")
      : createResponse(payload);
  });
}

function goOffline() {
  fetchMock.mockImplementation(() =>
    Promise.reject(new TypeError("Failed to fetch"))
  );
}

/**
 * The app's dataset reads as one page load sees them: a fresh data manager, so
 * nothing is remembered in memory from an earlier "visit", over `store`.
 */
function visit(store: OfflineDatasetStore | null = null) {
  return createBibleDataManager(new FreeUseBibleAPI(ENDPOINT), {
    datasetStore: store,
  });
}

/** Stands in for the app's Bible data at the point the extension reads it. */
function dataManagerWith(
  chapters: Record<
    string,
    { type: string; number: number; content: unknown[] }[]
  >
): BibleDataManager {
  return {
    getTranslationBookChapter: async (
      _translationId: string,
      book: string,
      chapter: number
    ) => {
      const content = chapters[`${book}.${chapter}`];
      if (!content) {
        throw new Error(`No chapter loaded for ${book} ${chapter}`);
      }
      return { chapter: { content } };
    },
  } as unknown as BibleDataManager;
}

describe("selectTopReferences()", () => {
  it("puts the strongest references first and caps the list", () => {
    const weak = ref({ verse: 1, score: 1 });
    const strong = ref({ verse: 2, score: 9 });
    const middling = ref({ verse: 3, score: 5 });

    expect(selectTopReferences([weak, strong, middling], 2)).toEqual([
      strong,
      middling,
    ]);
  });

  it("drops references the dataset gave no score", () => {
    const scored = ref({ verse: 1, score: 3 });
    const unscored = ref({ verse: 2 });

    expect(selectTopReferences([scored, unscored], 10)).toEqual([scored]);
  });

  it("returns nothing for an empty list", () => {
    expect(selectTopReferences([], 5)).toEqual([]);
  });

  it("leaves the caller's array untouched", () => {
    const references = [
      ref({ verse: 1, score: 1 }),
      ref({ verse: 2, score: 9 }),
    ];

    selectTopReferences(references, 2);

    expect(references[0]!.verse).toBe(1);
  });
});

describe("GetReferences()", () => {
  it("reads the chapter's cross-references from the app's configured endpoint", async () => {
    serveApi({
      chapter: () =>
        chapterPayload([{ verse: 3, references: [ref({ book: "EXO" })] }]),
    });

    expect(await GetReferences(visit(), { bookId: "GEN", chapter: 2 })).toEqual(
      {
        book: "GEN",
        chapter: 2,
        references: [{ verse: 3, references: [ref({ book: "EXO" })] }],
      }
    );
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${DATASET_URL}/GEN/2.json`);
  });

  it("reports an empty chapter rather than failing on it", async () => {
    serveApi({ chapter: () => ({}) });

    expect(await GetReferences(visit(), { bookId: "GEN", chapter: 1 })).toEqual(
      { book: "GEN", chapter: 1, references: [] }
    );
  });

  it("surfaces a network failure when nothing is saved", async () => {
    goOffline();

    await expect(
      GetReferences(visit(createInMemoryDatasetStore()), {
        bookId: "GEN",
        chapter: 1,
      })
    ).rejects.toThrow("Failed to fetch");
  });

  describe("kept on the device", () => {
    const GENESIS_1 = { bookId: "GEN", chapter: 1 };

    function serveGenesis1(book: string) {
      serveApi({
        chapter: () =>
          chapterPayload([{ verse: 1, references: [ref({ book })] }]),
      });
    }

    it("opens a saved chapter without the network while it is fresh", async () => {
      serveGenesis1("JHN");
      const store = createInMemoryDatasetStore();
      await GetReferences(visit(store), GENESIS_1);
      goOffline();
      fetchMock.mockClear();

      const result = await GetReferences(visit(store), GENESIS_1);

      expect(result.references[0]?.references).toEqual([ref({ book: "JHN" })]);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("fetches a chapter again once the saved copy is past 30 days, so corrections arrive", async () => {
      serveGenesis1("JHN");
      const store = createInMemoryDatasetStore();
      await GetReferences(visit(store), GENESIS_1);

      vi.setSystemTime(Date.now() + DATASET_CACHE_TTL_MS + DAY_MS);
      serveGenesis1("ROM");

      const result = await GetReferences(visit(store), GENESIS_1);

      expect(result.references[0]?.references).toEqual([ref({ book: "ROM" })]);
    });

    it("shows an out-of-date chapter instead of an error when offline", async () => {
      serveGenesis1("JHN");
      const store = createInMemoryDatasetStore();
      await GetReferences(visit(store), GENESIS_1);

      vi.setSystemTime(Date.now() + DATASET_CACHE_TTL_MS + DAY_MS);
      goOffline();

      const result = await GetReferences(visit(store), GENESIS_1);

      expect(result.references[0]?.references).toEqual([ref({ book: "JHN" })]);
    });

    it("remembers a missing chapter for a day, so one added to the dataset appears by the next", async () => {
      serveApi({ chapter: () => undefined });
      const store = createInMemoryDatasetStore();
      await expect(
        GetReferences(visit(store), GENESIS_1)
      ).rejects.toMatchObject({ status: 404 });
      fetchMock.mockClear();

      await expect(
        GetReferences(visit(store), GENESIS_1)
      ).rejects.toMatchObject({ status: 404 });
      expect(fetchMock).not.toHaveBeenCalled();

      vi.setSystemTime(Date.now() + DATASET_NOT_FOUND_TTL_MS + 1000);
      serveGenesis1("JHN");

      const added = await GetReferences(visit(store), GENESIS_1);
      expect(added.references[0]?.references).toEqual([ref({ book: "JHN" })]);
    });

    it("uses the network, without hanging, when the database never opens", async () => {
      vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
      // An open request whose success or error never fires, as some iOS
      // Safari versions leave it.
      vi.stubGlobal("indexedDB", { open: () => ({}) });
      serveGenesis1("JHN");
      const data = createBibleDataManager(new FreeUseBibleAPI(ENDPOINT));

      const read = GetReferences(data, GENESIS_1);
      await vi.advanceTimersByTimeAsync(DATASET_DB_OPEN_TIMEOUT_MS);

      expect((await read).references[0]?.references).toEqual([
        ref({ book: "JHN" }),
      ]);
    });
  });
});

describe("getVerseReferences()", () => {
  it("picks out one verse's references from its chapter", async () => {
    const wanted = ref({ book: "ISA", chapter: 53, verse: 5 });
    serveApi({
      chapter: () =>
        chapterPayload([
          { verse: 1, references: [ref({ book: "EXO" })] },
          { verse: 16, references: [wanted] },
        ]),
    });

    expect(
      await getVerseReferences(visit(), {
        bookId: "JHN",
        chapter: 3,
        verse: 16,
      })
    ).toEqual([wanted]);
  });

  it("returns nothing for a verse the dataset doesn't cover", async () => {
    serveApi({
      chapter: () => chapterPayload([{ verse: 1, references: [ref()] }]),
    });

    expect(
      await getVerseReferences(visit(), {
        bookId: "JHN",
        chapter: 3,
        verse: 16,
      })
    ).toEqual([]);
  });
});

describe("createRefsWithText()", () => {
  it("separates the verses of a range with a space", async () => {
    // Without the space, the last word of one verse runs into the first word
    // of the next — the reason the text is collected per verse.
    const dataManager = dataManagerWith({
      "ROM.8": [
        { type: "verse", number: 38, content: ["For I am persuaded"] },
        {
          type: "verse",
          number: 39,
          content: ["shall be able to separate us"],
        },
      ],
    });

    const [withText] = await createRefsWithText({
      references: [
        ref({ book: "ROM", chapter: 8, verse: 38, endVerse: 39, score: 1 }),
      ],
      limit: 5,
      dataManager,
      translationId: "WEB",
    });

    expect(withText!.text).toBe(
      "For I am persuaded shall be able to separate us"
    );
  });

  it("reads text from both plain strings and formatted runs", async () => {
    const dataManager = dataManagerWith({
      "GEN.1": [
        {
          type: "verse",
          number: 1,
          content: ["In the beginning ", { text: "God" }, " created"],
        },
      ],
    });

    const [withText] = await createRefsWithText({
      references: [ref({ book: "GEN", chapter: 1, verse: 1, score: 1 })],
      limit: 5,
      dataManager,
      translationId: "WEB",
    });

    expect(withText!.text).toBe("In the beginning God created");
  });

  it("ignores headings and verses outside the range", async () => {
    const dataManager = dataManagerWith({
      "GEN.1": [
        { type: "heading", number: 0, content: ["The Creation"] },
        { type: "verse", number: 1, content: ["wanted"] },
        { type: "verse", number: 2, content: ["not wanted"] },
      ],
    });

    const [withText] = await createRefsWithText({
      references: [ref({ book: "GEN", chapter: 1, verse: 1, score: 1 })],
      limit: 5,
      dataManager,
      translationId: "WEB",
    });

    expect(withText!.text).toBe("wanted");
  });

  it("gives back an empty string when the chapter has no such verse", async () => {
    const dataManager = dataManagerWith({
      "GEN.1": [{ type: "verse", number: 1, content: ["only verse one"] }],
    });

    const [withText] = await createRefsWithText({
      references: [ref({ book: "GEN", chapter: 1, verse: 99, score: 1 })],
      limit: 5,
      dataManager,
      translationId: "WEB",
    });

    expect(withText!.text).toBe("");
  });

  it("fetches text only for the strongest references, up to the limit", async () => {
    const dataManager = dataManagerWith({
      "GEN.1": [{ type: "verse", number: 1, content: ["strongest"] }],
      "EXO.1": [{ type: "verse", number: 1, content: ["weakest"] }],
    });

    const withText = await createRefsWithText({
      references: [
        ref({ book: "EXO", chapter: 1, verse: 1, score: 1 }),
        ref({ book: "GEN", chapter: 1, verse: 1, score: 9 }),
      ],
      limit: 1,
      dataManager,
      translationId: "WEB",
    });

    expect(withText.map((entry) => entry.text)).toEqual(["strongest"]);
  });

  it("keeps the other references' text when one chapter can't be loaded", async () => {
    // An NT-only translation asked for an Old Testament passage: that one
    // reference goes without text, and the rest still load.
    const dataManager = dataManagerWith({
      "JHN.1": [{ type: "verse", number: 1, content: ["In the beginning"] }],
    });

    const withText = await createRefsWithText({
      references: [
        ref({ book: "JHN", chapter: 1, verse: 1, score: 9 }),
        ref({ book: "GEN", chapter: 1, verse: 1, score: 5 }),
      ],
      limit: 5,
      dataManager,
      translationId: "WEB",
    });

    expect(withText.map((entry) => [entry.book, entry.text])).toEqual([
      ["JHN", "In the beginning"],
      ["GEN", ""],
    ]);
  });

  it("keeps each verse of a range separate for numbering", async () => {
    const dataManager = dataManagerWith({
      "ROM.8": [
        { type: "verse", number: 38, content: ["For I am persuaded"] },
        { type: "verse", number: 39, content: ["nor height"] },
      ],
    });

    const [withText] = await createRefsWithText({
      references: [
        ref({ book: "ROM", chapter: 8, verse: 38, endVerse: 39, score: 1 }),
      ],
      limit: 5,
      dataManager,
      translationId: "WEB",
    });

    expect(withText!.verses).toEqual([
      { number: 38, text: "For I am persuaded" },
      { number: 39, text: "nor height" },
    ]);
  });
});

describe("loadReferencePassage()", () => {
  it("names the translation the text came from", async () => {
    const dataManager = {
      getTranslationBookChapter: async () => ({
        chapter: { content: [{ type: "verse", number: 1, content: ["x"] }] },
        translation: { shortName: "BSB" },
      }),
    } as unknown as BibleDataManager;

    const passage = await loadReferencePassage({
      reference: ref(),
      dataManager,
      translationId: "bsb-id",
    });

    expect(passage.translation).toBe("BSB");
  });

  it("falls back to the translation id when the chapter has no short name", async () => {
    const passage = await loadReferencePassage({
      reference: ref(),
      dataManager: dataManagerWith({
        "GEN.1": [{ type: "verse", number: 1, content: ["x"] }],
      }),
      translationId: "WEB",
    });

    expect(passage.translation).toBe("WEB");
  });

  it("fails when the chapter can't be loaded, for the caller to handle", async () => {
    await expect(
      loadReferencePassage({
        reference: ref({ book: "GEN" }),
        dataManager: dataManagerWith({}),
        translationId: "WEB",
      })
    ).rejects.toThrow();
  });
});

describe("formatReference()", () => {
  it("labels a single verse", () => {
    expect(formatReference(ref({ chapter: 15, verse: 7 }), "Genesis")).toBe(
      "Genesis 15:7"
    );
  });

  it("labels a range with an en dash", () => {
    expect(
      formatReference(ref({ chapter: 15, verse: 4, endVerse: 5 }), "Genesis")
    ).toBe("Genesis 15:4–5");
  });

  it("treats a range that ends where it starts as one verse", () => {
    expect(
      formatReference(ref({ chapter: 15, verse: 4, endVerse: 4 }), "Genesis")
    ).toBe("Genesis 15:4");
  });
});

describe("referenceSectionOf()", () => {
  it.each([
    ["GEN", "law"],
    ["DEU", "law"],
    ["JOS", "history"],
    ["EST", "history"],
    ["PSA", "wisdom"],
    ["ISA", "prophets"],
    ["MAL", "prophets"],
    ["MAT", "new-testament"],
    ["REV", "new-testament"],
  ])("files %s under %s", (bookId, section) => {
    expect(referenceSectionOf(bookId)).toBe(section);
  });

  it("matches book ids regardless of case", () => {
    expect(referenceSectionOf("gen")).toBe("law");
  });

  it("files books outside the Protestant canon under other", () => {
    expect(referenceSectionOf("TOB")).toBe("other");
  });
});

describe("groupReferencesBySection()", () => {
  it("orders sections canonically and keeps the ranking within each", () => {
    const romans = ref({ book: "ROM", score: 9 });
    const genesis = ref({ book: "GEN", score: 8 });
    const john = ref({ book: "JHN", score: 7 });
    const exodus = ref({ book: "EXO", score: 6 });

    const groups = groupReferencesBySection([romans, genesis, john, exodus]);

    expect(
      groups.map((group) => [
        group.section,
        group.references.map((entry) => entry.book),
      ])
    ).toEqual([
      ["law", ["GEN", "EXO"]],
      ["new-testament", ["ROM", "JHN"]],
    ]);
  });

  it("puts unrecognised books last", () => {
    const groups = groupReferencesBySection([
      ref({ book: "TOB" }),
      ref({ book: "GEN" }),
    ]);

    expect(groups.map((group) => group.section)).toEqual(["law", "other"]);
  });

  it("returns no sections for no references", () => {
    expect(groupReferencesBySection([])).toEqual([]);
  });
});

describe("loadReferenceDatasetIndex()", () => {
  it("expands each book into its chapters, numbered from one", async () => {
    serveApi({
      books: booksPayload([
        { id: "GEN", numberOfChapters: 2 },
        { id: "EXO", numberOfChapters: 1 },
      ]),
    });

    const { chapters } = await loadReferenceDatasetIndex(visit());

    expect(chapters).toEqual([
      { bookId: "GEN", chapter: 1 },
      { bookId: "GEN", chapter: 2 },
      { bookId: "EXO", chapter: 1 },
    ]);
  });

  it("totals the cross-references across every book", async () => {
    serveApi({
      books: booksPayload([
        { id: "GEN", numberOfChapters: 1, totalNumberOfReferences: 13327 },
        { id: "EXO", numberOfChapters: 1, totalNumberOfReferences: 6672 },
      ]),
    });

    expect((await loadReferenceDatasetIndex(visit())).referenceCount).toBe(
      19999
    );
  });

  it("copes with a payload that lists no books", async () => {
    serveApi({ books: {} });

    expect(await loadReferenceDatasetIndex(visit())).toEqual({
      chapters: [],
      referenceCount: 0,
    });
  });
});

describe("estimateReferencesSizeBytes()", () => {
  it("scales with the number of references", () => {
    expect(estimateReferencesSizeBytes(2000)).toBe(
      estimateReferencesSizeBytes(1000) * 2
    );
    expect(estimateReferencesSizeBytes(0)).toBe(0);
  });

  it("puts the real dataset in the range the offer promises", () => {
    // ~345,000 references, measured at roughly 19 MB on disk. A constant that
    // drifts far from that would quote users a misleading size.
    const megabytes = estimateReferencesSizeBytes(344_799) / 1024 / 1024;

    expect(megabytes).toBeGreaterThan(15);
    expect(megabytes).toBeLessThan(25);
  });
});

describe("downloadReferences()", () => {
  it("fetches every chapter the dataset lists", async () => {
    serveApi({
      books: booksPayload([
        { id: "GEN", numberOfChapters: 2 },
        { id: "EXO", numberOfChapters: 1 },
      ]),
      chapter: () => chapterPayload([]),
    });

    expect(
      await downloadReferences(visit(createInMemoryDatasetStore()))
    ).toEqual({
      total: 3,
      downloaded: 3,
      failed: 0,
    });
    expect(fetchMock.mock.calls.map(([url]) => url)).toContain(
      `${DATASET_URL}/GEN/2.json`
    );
  });

  it("saves into the app's dataset store, so the chapters open offline", async () => {
    serveApi({
      books: booksPayload([{ id: "GEN", numberOfChapters: 2 }]),
      chapter: (_book, chapter) =>
        chapterPayload([{ verse: 1, references: [ref({ chapter })] }]),
    });
    const store = createInMemoryDatasetStore();
    await downloadReferences(visit(store));
    goOffline();

    const result = await GetReferences(visit(store), {
      bookId: "GEN",
      chapter: 2,
    });

    expect(result.references[0]?.references).toEqual([ref({ chapter: 2 })]);
  });

  it("doesn't fetch again a chapter that is already saved and fresh", async () => {
    serveApi({
      books: booksPayload([{ id: "GEN", numberOfChapters: 2 }]),
      chapter: () => chapterPayload([]),
    });
    const store = createInMemoryDatasetStore();
    await GetReferences(visit(store), { bookId: "GEN", chapter: 1 });
    await vi.waitFor(() => expect(store.records.size).toBe(1));
    fetchMock.mockClear();

    await downloadReferences(visit(store));

    expect(fetchMock.mock.calls.map(([url]) => url)).not.toContain(
      `${DATASET_URL}/GEN/1.json`
    );
  });

  it("keeps going past a chapter that fails, and counts it", async () => {
    serveApi({
      books: booksPayload([{ id: "GEN", numberOfChapters: 3 }]),
      chapter: (_book, chapter) => {
        if (chapter === 2) {
          throw new Error("500");
        }
        return chapterPayload([]);
      },
    });

    expect(
      await downloadReferences(visit(createInMemoryDatasetStore()))
    ).toEqual({
      total: 3,
      downloaded: 2,
      failed: 1,
    });
  });

  it("counts a chapter the device couldn't save as failed", async () => {
    serveApi({
      books: booksPayload([{ id: "GEN", numberOfChapters: 3 }]),
      chapter: () => chapterPayload([]),
    });
    const memory = createInMemoryDatasetStore();
    const fullAfterTwo: OfflineDatasetStore = {
      get: (key) => memory.get(key),
      put: (key, record) =>
        // books.json is saved too, so the third write is the second chapter.
        memory.records.size >= 2
          ? Promise.reject(new DOMException("No room", "QuotaExceededError"))
          : memory.put(key, record),
      prune: (cutoffMs) => memory.prune(cutoffMs),
    };

    expect(await downloadReferences(visit(fullAfterTwo))).toEqual({
      total: 3,
      downloaded: 1,
      failed: 2,
    });
  });

  it("counts every chapter as failed where the device can't keep any", async () => {
    serveApi({
      books: booksPayload([{ id: "GEN", numberOfChapters: 2 }]),
      chapter: () => chapterPayload([]),
    });

    expect(await downloadReferences(visit(null))).toEqual({
      total: 2,
      downloaded: 0,
      failed: 2,
    });
  });

  it("keeps at most twenty requests in flight", async () => {
    let inFlight = 0;
    let peak = 0;
    serveApi({
      books: booksPayload([{ id: "PSA", numberOfChapters: 60 }]),
      chapter: async () => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        // A request that doesn't settle immediately, so the pool has to hold
        // chapters back rather than every one overlapping.
        await new Promise((resolve) => setTimeout(resolve, 1));
        inFlight -= 1;
        return chapterPayload([]);
      },
    });

    expect(
      await downloadReferences(visit(createInMemoryDatasetStore()))
    ).toMatchObject({
      total: 60,
      failed: 0,
    });
    expect(peak).toBe(20);
  });

  it("never opens more requests than there are chapters", async () => {
    let inFlight = 0;
    let peak = 0;
    serveApi({
      books: booksPayload([{ id: "JUD", numberOfChapters: 3 }]),
      chapter: async () => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 1));
        inFlight -= 1;
        return chapterPayload([]);
      },
    });

    await downloadReferences(visit(createInMemoryDatasetStore()));

    expect(peak).toBe(3);
  });

  it("fails outright when the chapter list can't be read", async () => {
    goOffline();

    await expect(downloadReferences(visit())).rejects.toThrow(
      "Failed to fetch"
    );
  });
});
