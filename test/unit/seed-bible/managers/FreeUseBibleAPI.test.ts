import {
  ApiRequestError,
  BULK_FETCH_TIMEOUT_MS,
  FREE_USE_BIBLE_API_ENDPOINT,
  FreeUseBibleAPI,
  type TranslationBookChapter,
} from "@packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";
import type { Mock } from "vitest";
import { G3056, H0430, JHN_1 } from "../../word-study-extension/fixtures";

describe("FreeUseBibleAPI", () => {
  let fetchMock: Mock;
  let originalFetch: typeof globalThis.fetch;

  beforeAll(() => {
    originalFetch = globalThis.fetch;
  });

  beforeEach(() => {
    fetchMock = vi.fn();
    globalThis.fetch = fetchMock;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  function createResponse<T>(
    payload: T,
    status: number = 200,
    statusText: string = "OK"
  ): Pick<Response, "status" | "statusText" | "json"> {
    return {
      status,
      statusText,
      json: () => Promise.resolve(payload),
    };
  }

  it("fetches available translations", async () => {
    const payload = { translations: [{ id: "eng_kjv" }] };
    fetchMock.mockResolvedValue(createResponse(payload));

    const api = new FreeUseBibleAPI(FREE_USE_BIBLE_API_ENDPOINT);
    const result = await api.getAvailableTranslations();

    expect(result).toEqual(payload);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://bible.helloao.org/api/available_translations.json",
      expect.anything()
    );
  });

  it("uses endpoint override for available translations", async () => {
    const payload = { translations: [{ id: "eng_kjv" }] };
    fetchMock.mockResolvedValue(createResponse(payload));

    const api = new FreeUseBibleAPI("https://default.example/");
    const result = await api.getAvailableTranslations(
      "https://override.example"
    );

    expect(result).toEqual(payload);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://override.example/api/available_translations.json",
      expect.anything()
    );
  });

  it("encodes translation IDs when fetching books", async () => {
    const payload = { translation: { id: "ESV" }, books: [] };
    fetchMock.mockResolvedValue(createResponse(payload));

    const api = new FreeUseBibleAPI("https://example.com/");
    const result = await api.getTranslationBooks("eng usfm/esv");

    expect(result).toEqual(payload);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://example.com/api/eng%20usfm%2Fesv/books.json",
      expect.anything()
    );
  });

  it("uses endpoint override for translation books", async () => {
    const payload = { translation: { id: "NIV" }, books: [] };
    fetchMock.mockResolvedValue(createResponse(payload));

    const api = new FreeUseBibleAPI("https://default.example/");
    const result = await api.getTranslationBooks(
      "NIV",
      "https://override.example"
    );

    expect(result).toEqual(payload);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://override.example/api/NIV/books.json",
      expect.anything()
    );
  });

  it("encodes translation, book, and chapter when fetching a chapter", async () => {
    const payload = {
      chapter: { number: 1, content: [], footnotes: [] },
      nextChapterApiLink: null,
      previousChapterApiLink: null,
    };
    fetchMock.mockResolvedValue(createResponse(payload));

    const api = new FreeUseBibleAPI("https://example.com/");
    const result = await api.getTranslationBookChapter(
      "eng/esv",
      "1 John",
      "1:2"
    );

    expect(result).toEqual(payload);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://example.com/api/eng%2Fesv/1%20John/1%3A2.json",
      expect.anything()
    );
  });

  it("uses endpoint override for chapter requests", async () => {
    const payload = {
      chapter: { number: 2, content: [], footnotes: [] },
      nextChapterApiLink: null,
      previousChapterApiLink: null,
    };
    fetchMock.mockResolvedValue(createResponse(payload));

    const api = new FreeUseBibleAPI("https://default.example/");
    const result = await api.getTranslationBookChapter(
      "BSB",
      "GEN",
      2,
      "https://override.example"
    );

    expect(result).toEqual(payload);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://override.example/api/BSB/GEN/2.json",
      expect.anything()
    );
  });

  it("returns null for next chapter when no link is present", async () => {
    const api = new FreeUseBibleAPI(FREE_USE_BIBLE_API_ENDPOINT);
    const chapter = { nextChapterApiLink: null } as TranslationBookChapter;

    const result = await api.getNextChapter(chapter);

    expect(result).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uses endpoint override for next chapter links", async () => {
    const payload = {
      chapter: { number: 3, content: [], footnotes: [] },
      nextChapterApiLink: null,
      previousChapterApiLink: "/api/BSB/GEN/2.json",
    };
    fetchMock.mockResolvedValue(createResponse(payload));

    const api = new FreeUseBibleAPI("https://default.example/");
    const chapter = {
      nextChapterApiLink: "/api/BSB/GEN/3.json",
    } as TranslationBookChapter;

    const result = await api.getNextChapter(
      chapter,
      "https://override.example"
    );

    expect(result).toEqual(payload);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://override.example/api/BSB/GEN/3.json",
      expect.anything()
    );
  });

  it("returns null for previous chapter when no link is present", async () => {
    const api = new FreeUseBibleAPI(FREE_USE_BIBLE_API_ENDPOINT);
    const chapter = { previousChapterApiLink: null } as TranslationBookChapter;

    const result = await api.getPreviousChapter(chapter);

    expect(result).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uses endpoint override for previous chapter links", async () => {
    const payload = {
      chapter: { number: 1, content: [], footnotes: [] },
      nextChapterApiLink: "/api/BSB/GEN/2.json",
      previousChapterApiLink: null,
    };
    fetchMock.mockResolvedValue(createResponse(payload));

    const api = new FreeUseBibleAPI("https://default.example/");
    const chapter = {
      previousChapterApiLink: "/api/BSB/GEN/1.json",
    } as TranslationBookChapter;

    const result = await api.getPreviousChapter(
      chapter,
      "https://override.example"
    );

    expect(result).toEqual(payload);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://override.example/api/BSB/GEN/1.json",
      expect.anything()
    );
  });

  it("supports endpoint override with custom paths", async () => {
    const payload = {
      chapter: { number: 1, content: [], footnotes: [] },
      nextChapterApiLink: "/api/BSB/GEN/2.json",
      previousChapterApiLink: null,
    };
    fetchMock.mockResolvedValue(createResponse(payload));

    const api = new FreeUseBibleAPI("https://default.example/");
    const chapter = {
      // The API link is always the entire path
      previousChapterApiLink: "/abc/def/api/BSB/GEN/1.json",
    } as TranslationBookChapter;

    const result = await api.getPreviousChapter(
      chapter,
      "https://override.example/abc/def/"
    );

    expect(result).toEqual(payload);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://override.example/abc/def/api/BSB/GEN/1.json",
      expect.anything()
    );
  });

  it("fetches a reader's audio timings from a chapter's link", async () => {
    const payload = {
      translationId: "AAB",
      bookId: "GEN",
      chapterNumber: 1,
      reader: "david",
      audioLink:
        "https://audio.bible.helloao.org/api/BSB/GEN/1/audio/david.mp3",
      thisChapterLink: "/api/AAB/GEN/1.json",
      nextChapterLink: "/api/AAB/GEN/2.json",
      previousChapterLink: null,
      thisChapterAudioTimingsLink: "/api/AAB/GEN/1.david.audioTimings.json",
      nextChapterAudioTimingsLink: "/api/AAB/GEN/2.david.audioTimings.json",
      previousChapterAudioTimingsLink: null,
      verses: [8.056, 11.288, 19.514],
    };
    fetchMock.mockResolvedValue(createResponse(payload));

    const api = new FreeUseBibleAPI(FREE_USE_BIBLE_API_ENDPOINT);
    const result = await api.getAudioTimings(
      "/api/AAB/GEN/1.david.audioTimings.json"
    );

    expect(result).toEqual(payload);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://bible.helloao.org/api/AAB/GEN/1.david.audioTimings.json",
      expect.anything()
    );
  });

  it("uses endpoint override for audio timings links", async () => {
    const payload = {
      translationId: "AAB",
      bookId: "GEN",
      chapterNumber: 1,
      reader: "david",
      audioLink:
        "https://audio.bible.helloao.org/api/BSB/GEN/1/audio/david.mp3",
      thisChapterLink: "/api/AAB/GEN/1.json",
      nextChapterLink: "/api/AAB/GEN/2.json",
      previousChapterLink: null,
      thisChapterAudioTimingsLink: "/api/AAB/GEN/1.david.audioTimings.json",
      nextChapterAudioTimingsLink: "/api/AAB/GEN/2.david.audioTimings.json",
      previousChapterAudioTimingsLink: null,
      verses: [8.056, 11.288, 19.514],
    };
    fetchMock.mockResolvedValue(createResponse(payload));

    const api = new FreeUseBibleAPI("https://default.example/");
    const result = await api.getAudioTimings(
      "/api/AAB/GEN/1.david.audioTimings.json",
      "https://override.example"
    );

    expect(result).toEqual(payload);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://override.example/api/AAB/GEN/1.david.audioTimings.json",
      expect.anything()
    );
  });

  it("caches in-flight requests by URL", async () => {
    const payload = { translations: [{ id: "eng_kjv" }] };
    fetchMock.mockResolvedValue(createResponse(payload));

    const api = new FreeUseBibleAPI("https://example.com/");
    const first = api.getAvailableTranslations();
    const second = api.getAvailableTranslations();

    const [firstResult, secondResult] = await Promise.all([first, second]);

    expect(firstResult).toEqual(payload);
    expect(secondResult).toEqual(payload);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("throws on non-2xx responses and clears cache so retries re-request", async () => {
    fetchMock
      .mockResolvedValueOnce(
        createResponse({ error: true }, 500, "Server Error")
      )
      .mockResolvedValueOnce(createResponse({ translations: [] }));

    const api = new FreeUseBibleAPI("https://example.com/");

    await expect(api.getAvailableTranslations()).rejects.toThrow(
      "Failed request to https://example.com/api/available_translations.json. Status: 500 Server Error"
    );

    const retry = await api.getAvailableTranslations();

    expect(retry).toEqual({ translations: [] });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "https://example.com/api/available_translations.json",
      expect.anything()
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "https://example.com/api/available_translations.json",
      expect.anything()
    );
  });

  it("re-requests available translations when refresh is set", async () => {
    fetchMock
      .mockResolvedValueOnce(
        createResponse({ translations: [{ id: "BSB", sha256: "one" }] })
      )
      .mockResolvedValueOnce(
        createResponse({ translations: [{ id: "BSB", sha256: "two" }] })
      );

    const api = new FreeUseBibleAPI("https://example.com/");

    await api.getAvailableTranslations();
    const cached = await api.getAvailableTranslations();
    expect(cached.translations[0]?.sha256).toBe("one");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const refreshed = await api.getAvailableTranslations(undefined, {
      refresh: true,
    });

    expect(refreshed.translations[0]?.sha256).toBe("two");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  describe("getVerseOfTheDay()", () => {
    const ordinaryVerses = Array.from({ length: 400 }, (_, i) => ({
      book: "PSA",
      chapter: Math.floor(i / 10) + 1,
      verse: (i % 10) + 1,
      categories: ["hope"],
    }));
    const christmasVerse = {
      book: "LUK",
      chapter: 2,
      verse: 11,
      categories: ["christmas"],
    };
    const versesPayload = {
      dataset: { id: "verse-of-the-day" },
      verses: [...ordinaryVerses, christmasVerse],
      holidays: [{ id: "christmas", name: "Christmas", month: 12, day: 25 }],
    };

    it("fetches the verse-of-the-day dataset's verses", async () => {
      fetchMock.mockResolvedValue(createResponse(versesPayload));

      const api = new FreeUseBibleAPI("https://example.com/");
      const verse = await api.getVerseOfTheDay("2026-10-30");

      expect(fetchMock).toHaveBeenCalledWith(
        "https://example.com/api/d/verse-of-the-day/verses.json",
        expect.anything()
      );
      expect(verse?.book).toBe("PSA");
    });

    it("picks the same verse for the same date and a different one the next day", async () => {
      fetchMock.mockResolvedValue(createResponse(versesPayload));

      const api = new FreeUseBibleAPI("https://example.com/");
      const first = await api.getVerseOfTheDay("2026-10-30");
      const again = await api.getVerseOfTheDay(new Date(2026, 9, 30, 21));
      const nextDay = await api.getVerseOfTheDay("2026-10-31");

      expect(again).toEqual(first);
      expect(nextDay).not.toEqual(first);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("uses the dataset's holidays", async () => {
      fetchMock.mockResolvedValue(createResponse(versesPayload));

      const api = new FreeUseBibleAPI("https://example.com/");

      expect(await api.getVerseOfTheDay("2026-12-25")).toEqual(christmasVerse);
      for (let day = 1; day <= 24; day++) {
        const date = `2026-12-${String(day).padStart(2, "0")}`;
        expect((await api.getVerseOfTheDay(date))?.book).toBe("PSA");
      }
    });

    it("only picks from the given category", async () => {
      fetchMock.mockResolvedValue(createResponse(versesPayload));

      const api = new FreeUseBibleAPI("https://example.com/");
      const verse = await api.getVerseOfTheDay("2026-06-01", {
        category: "christmas",
      });

      expect(verse).toEqual(christmasVerse);
    });

    it("returns null when the dataset has no verses", async () => {
      fetchMock.mockResolvedValue(
        createResponse({ ...versesPayload, verses: [] })
      );

      const api = new FreeUseBibleAPI("https://example.com/");

      expect(await api.getVerseOfTheDay("2026-10-30")).toBeNull();
    });

    it("rejects when the request fails", async () => {
      fetchMock.mockResolvedValue(
        createResponse({}, 500, "Internal Server Error")
      );

      const api = new FreeUseBibleAPI("https://example.com/");

      await expect(api.getVerseOfTheDay("2026-10-30")).rejects.toThrow(
        "Status: 500"
      );
    });
  });

  describe("interlinear and lexicon datasets", () => {
    it("returns an interlinear chapter's words", async () => {
      fetchMock.mockResolvedValue(createResponse(JHN_1));
      const api = new FreeUseBibleAPI("https://example.com/");

      const chapter = await api.getDatasetBookChapter(
        "bsb-interlinear",
        "JHN",
        1
      );

      expect(fetchMock).toHaveBeenCalledWith(
        "https://example.com/api/d/bsb-interlinear/JHN/1.json",
        expect.anything()
      );
      const firstVerse = chapter.chapter.content[0];
      expect(firstVerse?.verse).toBe(1);
      expect(firstVerse?.words.slice(0, 2)).toEqual([
        {
          pos: 1,
          bsbPos: 1,
          language: "greek",
          text: "Ἐν",
          transliteration: "En",
          parsing: "Prep",
          parsingFull: "Preposition",
          strongs: "G1722",
          gloss: "In",
        },
        {
          pos: 2,
          bsbPos: 2,
          language: "greek",
          text: "ἀρχῇ",
          transliteration: "archē",
          parsing: "N-DFS",
          parsingFull: "Noun - Dative Feminine Singular",
          strongs: "G0746",
          gloss: "[the] beginning",
        },
      ]);
    });

    it("returns a lexicon entry with every one of its senses", async () => {
      fetchMock.mockResolvedValue(createResponse(H0430));
      const api = new FreeUseBibleAPI("https://example.com/");

      const result = await api.getDatasetLexiconEntry(
        "stepbible-lexicon",
        "H0430"
      );

      expect(fetchMock).toHaveBeenCalledWith(
        "https://example.com/api/d/stepbible-lexicon/lexicon/H0430.json",
        expect.anything()
      );
      expect(result).toEqual(H0430);
      expect(result.entry.senses.map((sense) => sense.id)).toEqual([
        "H0430G",
        "H0430H",
        "H0430I",
      ]);
    });

    it("rejects an unknown lexicon id like any other miss, with its status", async () => {
      fetchMock.mockResolvedValue(createResponse(null, 404, "Not Found"));
      const api = new FreeUseBibleAPI("https://example.com/");

      const request = api.getDatasetLexiconEntry("stepbible-lexicon", "H9999");

      await expect(request).rejects.toThrow(
        "Failed request to https://example.com/api/d/stepbible-lexicon/lexicon/H9999.json. Status: 404 Not Found"
      );
      await expect(request).rejects.toBeInstanceOf(ApiRequestError);
      await expect(request).rejects.toMatchObject({ status: 404 });
    });

    it("asks the network once for two requests for the same entry", async () => {
      fetchMock.mockResolvedValue(createResponse(G3056));
      const api = new FreeUseBibleAPI("https://example.com/");

      const first = await api.getDatasetLexiconEntry(
        "stepbible-lexicon",
        "G3056"
      );
      const second = await api.getDatasetLexiconEntry(
        "stepbible-lexicon",
        "G3056"
      );

      expect(second).toEqual(first);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("reads any dataset file by its path, or another site's by URL", async () => {
      fetchMock.mockResolvedValue(createResponse({ id: "aaron_1" }));
      const api = new FreeUseBibleAPI("https://example.com/");

      await api.getDatasetFile("/api/d/theographic/people/aaron_1.json");
      await api.getDatasetFile("https://other.example/Erech.geojson");

      expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
        "https://example.com/api/d/theographic/people/aaron_1.json",
        "https://other.example/Erech.geojson",
      ]);
    });

    it("doesn't hold a response in memory when asked not to", async () => {
      fetchMock.mockResolvedValue(createResponse(JHN_1));
      const api = new FreeUseBibleAPI("https://example.com/");

      await api.getDatasetBookChapter("open-cross-ref", "JHN", 1, undefined, {
        keepInMemory: false,
      });
      await api.getDatasetBookChapter("open-cross-ref", "JHN", 1);

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(api.snapshotResponseCache()).toEqual({
        "https://example.com/api/d/open-cross-ref/JHN/1.json": JHN_1,
      });
    });

    it("reports a failed request asked not to be held in memory like any other", async () => {
      fetchMock.mockResolvedValue(createResponse(null, 500, "Server Error"));
      const api = new FreeUseBibleAPI("https://example.com/");

      await expect(
        api.getDatasetBookChapter("open-cross-ref", "JHN", 1, undefined, {
          keepInMemory: false,
        })
      ).rejects.toMatchObject({ status: 500 });
    });

    /** A fetch that never answers until its signal aborts. */
    const stubHungFetch = () => {
      const signals: AbortSignal[] = [];
      fetchMock.mockImplementation(
        (_url: string, init: { signal: AbortSignal }) =>
          new Promise((_resolve, reject) => {
            signals.push(init.signal);
            init.signal.addEventListener("abort", () =>
              reject(new DOMException("Aborted", "AbortError"))
            );
          })
      );
      return signals;
    };

    it("gives up on a request asked not to be held in memory that never answers", async () => {
      vi.useFakeTimers();
      try {
        const signals = stubHungFetch();
        const api = new FreeUseBibleAPI("https://example.com/");
        const outcome = api
          .getDatasetBookChapter("open-cross-ref", "JHN", 1, undefined, {
            keepInMemory: false,
          })
          .then(
            () => null,
            (e: Error) => e
          );

        await vi.advanceTimersByTimeAsync(BULK_FETCH_TIMEOUT_MS);

        const error = await outcome;
        expect(error?.message).toMatch(/timed out/);
        expect(error?.name).not.toBe("AbortError");
        expect(signals[0]?.aborted).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    });

    it("cancels a request asked not to be held in memory when its caller does", async () => {
      const signals = stubHungFetch();
      const api = new FreeUseBibleAPI("https://example.com/");
      const controller = new AbortController();
      const request = api.getDatasetBookChapter(
        "open-cross-ref",
        "JHN",
        1,
        undefined,
        { keepInMemory: false, signal: controller.signal }
      );

      controller.abort();

      await expect(request).rejects.toMatchObject({ name: "AbortError" });
      expect(signals[0]?.aborted).toBe(true);
    });
  });

  describe("shared response cache", () => {
    const makeSharedCache = () => {
      const map = new Map<string, Promise<unknown>>();
      return {
        get: (url: string) => map.get(url),
        set: (url: string, p: Promise<unknown>) => void map.set(url, p),
        delete: (url: string) => void map.delete(url),
      };
    };
    const url = "https://bible.helloao.org/api/available_translations.json";
    const newApi = (shared: ReturnType<typeof makeSharedCache>) =>
      new FreeUseBibleAPI(FREE_USE_BIBLE_API_ENDPOINT, shared);

    /**
     * A fetch that stays pending until `finish`/`fail` is called, and
     * rejects with an AbortError if its signal aborts first.
     */
    const stubControllableFetch = () => {
      const signals: AbortSignal[] = [];
      let finish!: (r: unknown) => void;
      let fail!: (e: unknown) => void;
      fetchMock.mockImplementation(
        (_url: string, init: { signal: AbortSignal }) =>
          new Promise((resolve, reject) => {
            signals.push(init.signal);
            finish = resolve;
            fail = reject;
            init.signal.addEventListener("abort", () =>
              reject(new DOMException("aborted", "AbortError"))
            );
          })
      );
      return {
        signals,
        finish: (payload: unknown) => finish(createResponse(payload)),
        fail: (e: unknown) => fail(e),
      };
    };

    afterEach(() => {
      vi.useRealTimers();
    });

    it("lets a second API instance reuse a response without refetching, and still snapshot it", async () => {
      const shared = makeSharedCache();
      fetchMock.mockResolvedValue(createResponse({ translations: [] }));

      await newApi(shared).getAvailableTranslations();
      const second = newApi(shared);
      await second.getAvailableTranslations();

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(second.snapshotResponseCache()[url]).toEqual({ translations: [] });
    });

    it("shares one in-flight fetch between concurrent instances", async () => {
      const shared = makeSharedCache();
      fetchMock.mockResolvedValue(createResponse({ translations: [] }));

      await Promise.all([
        newApi(shared).getAvailableTranslations(),
        newApi(shared).getAvailableTranslations(),
      ]);

      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("does not cache a failed fetch, for the failing or any other instance", async () => {
      const shared = makeSharedCache();
      const fetchStub = stubControllableFetch();
      const first = newApi(shared).getAvailableTranslations();
      const second = newApi(shared).getAvailableTranslations();
      // Both callers are waiting on the same single request.
      expect(fetchMock).toHaveBeenCalledTimes(1);

      fetchStub.fail(new Error("upstream down"));
      await expect(first).rejects.toThrow("upstream down");
      await expect(second).rejects.toThrow("upstream down");

      fetchMock.mockResolvedValueOnce(createResponse({ translations: [] }));
      await expect(newApi(shared).getAvailableTranslations()).resolves.toEqual({
        translations: [],
      });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("keeps a shared fetch alive when the instance that started it aborts", async () => {
      const shared = makeSharedCache();
      const fetchStub = stubControllableFetch();
      const controller = new AbortController();
      const ownerResult = newApi(shared).getAvailableTranslations(undefined, {
        signal: controller.signal,
      });
      const otherResult = newApi(shared).getAvailableTranslations();
      expect(fetchMock).toHaveBeenCalledTimes(1);

      controller.abort();
      await expect(ownerResult).rejects.toThrow();
      expect(fetchStub.signals[0]?.aborted).toBe(false);
      fetchStub.finish({ translations: [] });

      await expect(otherResult).resolves.toEqual({ translations: [] });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("aborts the shared fetch once the last subscriber in any instance walks away", async () => {
      const shared = makeSharedCache();
      const fetchStub = stubControllableFetch();
      const a = new AbortController();
      const b = new AbortController();
      const resultA = newApi(shared).getAvailableTranslations(undefined, {
        signal: a.signal,
      });
      const resultB = newApi(shared).getAvailableTranslations(undefined, {
        signal: b.signal,
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);

      a.abort();
      await expect(resultA).rejects.toThrow();
      expect(fetchStub.signals[0]?.aborted).toBe(false);
      b.abort();
      await expect(resultB).rejects.toThrow();

      expect(fetchStub.signals[0]?.aborted).toBe(true);
      // The doomed request is gone, so the next caller fetches fresh.
      fetchMock.mockResolvedValueOnce(createResponse({ translations: [] }));
      await expect(newApi(shared).getAvailableTranslations()).resolves.toEqual({
        translations: [],
      });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("does not let one subscriber's abort cancel a fetch whose cache entry was evicted", async () => {
      const shared = makeSharedCache();
      const fetchStub = stubControllableFetch();
      const a = new AbortController();
      const b = new AbortController();
      const resultA = newApi(shared).getAvailableTranslations(undefined, {
        signal: a.signal,
      });
      const resultB = newApi(shared).getAvailableTranslations(undefined, {
        signal: b.signal,
      });
      shared.delete(url);

      a.abort();
      await expect(resultA).rejects.toThrow();
      expect(fetchStub.signals[0]?.aborted).toBe(false);
      fetchStub.finish({ translations: [] });

      await expect(resultB).resolves.toEqual({ translations: [] });
    });

    it("rejects an adopting caller whose signal is already aborted without cancelling the shared fetch", async () => {
      const shared = makeSharedCache();
      const fetchStub = stubControllableFetch();
      const owner = newApi(shared).getAvailableTranslations();
      const aborted = new AbortController();
      aborted.abort();

      await expect(
        newApi(shared).getAvailableTranslations(undefined, {
          signal: aborted.signal,
        })
      ).rejects.toMatchObject({ name: "AbortError" });
      expect(fetchStub.signals[0]?.aborted).toBe(false);
      fetchStub.finish({ translations: [] });

      await expect(owner).resolves.toEqual({ translations: [] });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("times out a hung shared fetch with a plain error and lets the next caller start fresh", async () => {
      vi.useFakeTimers();
      const shared = makeSharedCache();
      stubControllableFetch();
      // The owner walked away, but a signal-less caller can never leave, so
      // only the hard timeout can end this request.
      const ownerAbort = new AbortController();
      const owner = newApi(shared).getAvailableTranslations(undefined, {
        signal: ownerAbort.signal,
      });
      const waiter = newApi(shared).getAvailableTranslations();
      ownerAbort.abort();
      await expect(owner).rejects.toThrow();
      const waiterOutcome = waiter.then(
        () => null,
        (e: Error) => e
      );

      await vi.advanceTimersByTimeAsync(6000);

      const error = await waiterOutcome;
      expect(error?.message).toMatch(/timed out/);
      expect(error?.name).not.toBe("AbortError");
      expect(fetchMock).toHaveBeenCalledTimes(1);

      fetchMock.mockResolvedValueOnce(createResponse({ translations: [] }));
      await expect(newApi(shared).getAvailableTranslations()).resolves.toEqual({
        translations: [],
      });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("refresh bypasses the shared cache", async () => {
      const shared = makeSharedCache();
      fetchMock.mockResolvedValue(createResponse({ translations: [] }));
      await newApi(shared).getAvailableTranslations();
      await newApi(shared).getAvailableTranslations();
      expect(fetchMock).toHaveBeenCalledTimes(1);

      await newApi(shared).getAvailableTranslations(undefined, {
        refresh: true,
      });

      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });

  describe("snapshotResponseCache() / seedResponseCache()", () => {
    it("snapshots only successfully resolved responses", async () => {
      const payload = { translations: [{ id: "eng_kjv" }] };
      fetchMock.mockResolvedValue(createResponse(payload));

      const api = new FreeUseBibleAPI("https://example.com/");
      expect(api.snapshotResponseCache()).toEqual({});

      await api.getAvailableTranslations();

      expect(api.snapshotResponseCache()).toEqual({
        "https://example.com/api/available_translations.json": payload,
      });
    });

    it("does not snapshot a request that failed", async () => {
      fetchMock.mockResolvedValue(
        createResponse({ error: true }, 500, "Server Error")
      );

      const api = new FreeUseBibleAPI("https://example.com/");
      await expect(api.getAvailableTranslations()).rejects.toThrow();

      expect(api.snapshotResponseCache()).toEqual({});
    });

    it("seeds a fresh instance so a matching request resolves without fetching", async () => {
      const payload = { translations: [{ id: "eng_kjv" }] };
      const seededApi = new FreeUseBibleAPI("https://example.com/");
      seededApi.seedResponseCache({
        "https://example.com/api/available_translations.json": payload,
      });

      const result = await seededApi.getAvailableTranslations();

      expect(result).toEqual(payload);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(seededApi.snapshotResponseCache()).toEqual({
        "https://example.com/api/available_translations.json": payload,
      });
    });

    it("does not let a seeded value override an already-cached response", async () => {
      const fetchedPayload = { translations: [{ id: "fetched" }] };
      fetchMock.mockResolvedValue(createResponse(fetchedPayload));

      const api = new FreeUseBibleAPI("https://example.com/");
      await api.getAvailableTranslations();

      api.seedResponseCache({
        "https://example.com/api/available_translations.json": {
          translations: [{ id: "stale-seed" }],
        },
      });

      const result = await api.getAvailableTranslations();
      expect(result).toEqual(fetchedPayload);
    });
  });

  describe("getCompleteTranslation()", () => {
    function createStreamingResponse<T>(
      payload: T,
      options: { chunks?: number; withContentLength?: boolean } = {}
    ) {
      const { chunks = 3, withContentLength = true } = options;
      const bytes = new TextEncoder().encode(JSON.stringify(payload));
      const chunkSize = Math.max(1, Math.ceil(bytes.byteLength / chunks));

      return {
        status: 200,
        statusText: "OK",
        headers: new Headers(
          withContentLength
            ? { "content-length": String(bytes.byteLength) }
            : {}
        ),
        body: new ReadableStream<Uint8Array<ArrayBuffer>>({
          start(controller) {
            for (
              let offset = 0;
              offset < bytes.byteLength;
              offset += chunkSize
            ) {
              controller.enqueue(bytes.slice(offset, offset + chunkSize));
            }
            controller.close();
          },
        }),
        json: () => Promise.resolve(payload),
        byteLength: bytes.byteLength,
      };
    }

    const payload = {
      translation: { id: "BSB", sha256: "abc" },
      books: [{ id: "GEN", chapters: [] }],
    };

    it("downloads from the conventional path when given an ID", async () => {
      fetchMock.mockResolvedValue(createResponse(payload));

      const api = new FreeUseBibleAPI("https://example.com/");
      const result = await api.getCompleteTranslation("BSB");

      expect(result).toEqual(payload);
      expect(fetchMock).toHaveBeenCalledWith(
        "https://example.com/api/BSB/complete.json",
        { signal: undefined }
      );
    });

    it("prefers the link the API reported over the conventional path", async () => {
      fetchMock.mockResolvedValue(createResponse(payload));

      const api = new FreeUseBibleAPI("https://example.com/");
      await api.getCompleteTranslation({
        id: "BSB",
        completeTranslationApiLink: "/api/custom/BSB.json",
        // The rest of the Translation fields are irrelevant to this method.
      } as never);

      expect(fetchMock).toHaveBeenCalledWith(
        "https://example.com/api/custom/BSB.json",
        { signal: undefined }
      );
    });

    it("reports byte progress as the body streams in", async () => {
      const response = createStreamingResponse(payload, { chunks: 3 });
      fetchMock.mockResolvedValue(response);

      const api = new FreeUseBibleAPI("https://example.com/");
      const progress: Array<[number, number | null]> = [];
      const result = await api.getCompleteTranslation("BSB", {
        onProgress: (received, total) => progress.push([received, total]),
      });

      expect(result).toEqual(payload);
      // Starts at zero and ends at the full size, never exceeding the total.
      expect(progress[0]).toEqual([0, response.byteLength]);
      expect(progress.at(-1)).toEqual([
        response.byteLength,
        response.byteLength,
      ]);
      expect(progress.length).toBeGreaterThan(2);
      for (const [received, total] of progress) {
        expect(received).toBeLessThanOrEqual(total!);
      }
    });

    it("reports a null total when the server omits Content-Length", async () => {
      fetchMock.mockResolvedValue(
        createStreamingResponse(payload, { withContentLength: false })
      );

      const api = new FreeUseBibleAPI("https://example.com/");
      const totals: Array<number | null> = [];
      await api.getCompleteTranslation("BSB", {
        onProgress: (_received, total) => totals.push(total),
      });

      expect(totals.every((total) => total === null)).toBe(true);
    });

    it("decodes text whose characters are split across chunk boundaries", async () => {
      // The body is decoded chunk by chunk as it arrives rather than buffered
      // and decoded once at the end, which keeps peak memory near the size of
      // the payload instead of several times it. One byte per chunk is the
      // worst case for that: every non-ASCII character arrives in pieces, so a
      // decoder that treated each chunk as standalone text would corrupt them.
      const multiByte = {
        translation: { id: "BSB", name: "Ἡ Καινὴ Διαθήκη — 聖經 🕊" },
        books: [{ id: "GEN", chapters: [] }],
      };
      const byteLength = new TextEncoder().encode(
        JSON.stringify(multiByte)
      ).byteLength;
      fetchMock.mockResolvedValue(
        createStreamingResponse(multiByte, { chunks: byteLength })
      );

      const api = new FreeUseBibleAPI("https://example.com/");
      const result = await api.getCompleteTranslation("BSB", {
        onProgress: () => {},
      });

      expect(result).toEqual(multiByte);
    });

    it("does not cache the response, so a second download re-requests it", async () => {
      fetchMock.mockResolvedValue(createResponse(payload));

      const api = new FreeUseBibleAPI("https://example.com/");
      await api.getCompleteTranslation("BSB");
      await api.getCompleteTranslation("BSB");

      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("throws on non-2xx responses", async () => {
      fetchMock.mockResolvedValue(createResponse(null, 404, "Not Found"));

      const api = new FreeUseBibleAPI("https://example.com/");

      await expect(api.getCompleteTranslation("NOPE")).rejects.toThrow(
        "Failed request to https://example.com/api/NOPE/complete.json. Status: 404 Not Found"
      );
    });
  });

  it("rejects with an AbortError when the caller's signal is aborted", async () => {
    fetchMock.mockImplementation(
      (_url: string, options?: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () => {
            reject(
              new DOMException("The operation was aborted.", "AbortError")
            );
          });
        })
    );

    const api = new FreeUseBibleAPI("https://example.com/");
    const controller = new AbortController();

    const result = api.getAvailableTranslations(undefined, {
      signal: controller.signal,
    });
    controller.abort();

    await expect(result).rejects.toMatchObject({ name: "AbortError" });
  });

  it("does not leave an unhandled rejection when the only caller's signal is already aborted", async () => {
    fetchMock.mockImplementation(
      (_url: string, options?: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () => {
            reject(
              new DOMException("signal is aborted without reason", "AbortError")
            );
          });
        })
    );
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);

    try {
      const api = new FreeUseBibleAPI("https://example.com/");
      const controller = new AbortController();
      controller.abort();

      const result = api.getAvailableTranslations(undefined, {
        signal: controller.signal,
      });

      await expect(result).rejects.toMatchObject({ name: "AbortError" });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("aborting one caller's own signal only rejects that caller, leaving other subscribers to the same shared request unaffected", async () => {
    let resolveFetch: (() => void) | undefined;
    fetchMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveFetch = () =>
            resolve(createResponse({ translations: [{ id: "eng_kjv" }] }));
        })
    );

    const api = new FreeUseBibleAPI("https://example.com/");
    // The creator has no signal of its own — it can never voluntarily walk
    // away, so it must always eventually see the shared result.
    const creator = api.getAvailableTranslations();
    // A second, unrelated caller reuses the cached in-flight promise and
    // aborts its own signal. That must reject its own promise, but the
    // creator (or any other subscriber) must be completely unaffected.
    const controller = new AbortController();
    const joiner = api.getAvailableTranslations(undefined, {
      signal: controller.signal,
    });
    controller.abort();

    resolveFetch!();

    await expect(joiner).rejects.toMatchObject({ name: "AbortError" });
    await expect(creator).resolves.toEqual({
      translations: [{ id: "eng_kjv" }],
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("only cancels the underlying request once every subscriber has aborted, not when the first one does", async () => {
    let capturedSignal: AbortSignal | undefined;
    fetchMock.mockImplementation(
      (_url: string, options?: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          capturedSignal = options?.signal;
          options?.signal?.addEventListener("abort", () => {
            reject(
              new DOMException("The operation was aborted.", "AbortError")
            );
          });
        })
    );

    const api = new FreeUseBibleAPI("https://example.com/");
    const controllerA = new AbortController();
    const controllerB = new AbortController();

    // callerA creates the shared request; callerB joins via the cache hit.
    const callerA = api.getAvailableTranslations(undefined, {
      signal: controllerA.signal,
    });
    const callerB = api.getAvailableTranslations(undefined, {
      signal: controllerB.signal,
    });

    controllerA.abort();

    // callerA's own request is cancelled...
    await expect(callerA).rejects.toMatchObject({ name: "AbortError" });
    // ...but the real underlying request is still alive for callerB, who
    // never asked to cancel anything.
    expect(capturedSignal?.aborted).toBe(false);

    controllerB.abort();

    // Now that every subscriber has walked away, the real request is
    // actually cancelled too.
    expect(capturedSignal?.aborted).toBe(true);
    await expect(callerB).rejects.toMatchObject({ name: "AbortError" });
  });

  it("evicts the cache entry when an aborted request created it, allowing a fresh retry", async () => {
    fetchMock.mockImplementationOnce(
      (_url: string, options?: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () => {
            reject(
              new DOMException("The operation was aborted.", "AbortError")
            );
          });
        })
    );
    fetchMock.mockResolvedValueOnce(createResponse({ translations: [] }));

    const api = new FreeUseBibleAPI("https://example.com/");
    const controller = new AbortController();

    const first = api.getAvailableTranslations(undefined, {
      signal: controller.signal,
    });
    controller.abort();

    await expect(first).rejects.toMatchObject({ name: "AbortError" });

    const retry = await api.getAvailableTranslations();

    expect(retry).toEqual({ translations: [] });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not hand an abort to a caller that arrives before the cancelled request has rejected", async () => {
    // Cancelling only *starts* the teardown: the underlying rejection, and the
    // cache eviction that rides on it, land a microtask later. A request made
    // inside that window must not be handed the doomed shared promise — it
    // never asked to cancel anything. Reachable by flipping back to a chapter
    // whose request was just superseded.
    fetchMock.mockImplementationOnce(
      (_url: string, options?: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () => {
            reject(
              new DOMException("The operation was aborted.", "AbortError")
            );
          });
        })
    );
    fetchMock.mockResolvedValueOnce(createResponse({ translations: [] }));

    const api = new FreeUseBibleAPI("https://example.com/");
    const controller = new AbortController();

    const first = api.getAvailableTranslations(undefined, {
      signal: controller.signal,
    });
    controller.abort();

    // Deliberately not awaiting `first` before this call.
    const second = api.getAvailableTranslations();

    await expect(first).rejects.toMatchObject({ name: "AbortError" });
    await expect(second).resolves.toEqual({ translations: [] });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
