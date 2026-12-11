// @vitest-environment node
import type { Mock } from "vitest";
import {
  fetchVerseOfTheDayList,
  getVerseOfTheDay,
  type VerseOfTheDayEntry,
} from "../../../workers/seed-bible-mcp/src/verse-of-the-day";
import { pickVerseOfTheDay } from "../../../packages/seed-bible/seed-bible/managers/verseOfTheDay";

describe("getVerseOfTheDay()", () => {
  const verses: VerseOfTheDayEntry[] = [
    { book: "PRO", chapter: 17, verse: 22, categories: ["joy"] },
    {
      book: "PRO",
      chapter: 3,
      verse: 5,
      endVerse: 6,
      categories: ["faith", "guidance"],
    },
    { book: "PSA", chapter: 107, verse: 1, categories: ["gratitude"] },
  ];

  const chapters: Record<string, any[]> = {
    "PRO/17": [
      { type: "heading", content: ["A Joyful Heart"] },
      {
        type: "verse",
        number: 22,
        text: "A joyful heart is good medicine,\nbut a broken spirit dries up the bones.",
      },
    ],
    "PRO/3": [
      {
        type: "verse",
        number: 5,
        text: "Trust in the LORD with all your heart,",
      },
      {
        type: "verse",
        number: 6,
        text: "in all your ways acknowledge Him,",
      },
      { type: "verse", number: 7, text: "Be not wise in your own eyes;" },
    ],
    // Verse 1 is missing, like in the BSB source.
    "PSA/107": [
      {
        type: "verse",
        number: 2,
        text: "Let the redeemed of the LORD say so,",
      },
    ],
  };

  let fetchMock: Mock<(url: string) => Promise<Response>>;
  let apiBase: string;
  let testNumber = 0;

  beforeEach(() => {
    // A different API base for each test, so the cached verse list doesn't leak between tests.
    apiBase = `https://example.com/api${testNumber++}`;
    fetchMock = vi.fn(async (url: string) => {
      if (url === `${apiBase}/d/verse-of-the-day/verses.json`) {
        return new Response(JSON.stringify({ verses }));
      }
      // A New Testament, so it has none of the verses' books.
      if (url === `${apiBase}/available_translations.json`) {
        return Response.json({
          translations: [
            {
              id: "jpn_loc",
              name: "新改訳新約聖書(1965年版)",
              englishName: "New Japanese NT",
              language: "jpn",
              languageEnglishName: "Japanese",
              textDirection: "ltr",
              numberOfBooks: 27,
            },
          ],
        });
      }
      if (url === `${apiBase}/jpn_loc/books.json`) {
        return Response.json({
          books: [
            {
              id: "MAT",
              name: "マタイの福音書",
              commonName: "マタイの福音書",
              numberOfChapters: 28,
              firstChapterNumber: 1,
            },
          ],
        });
      }
      const m = /\/BSB\/([A-Z0-9]+)\/(\d+)\.simple\.json$/.exec(url);
      const content = m && chapters[`${m[1]}/${m[2]}`];
      return content
        ? new Response(JSON.stringify({ chapter: { content } }))
        : new Response("Not found", { status: 404 });
    });
    global.fetch = fetchMock as any;
  });

  function dateFor(entry: (typeof verses)[number], seed = "") {
    for (let i = 0; i < 100; i++) {
      const date = new Date(Date.UTC(2926, 0, 1 + i))
        .toISOString()
        .slice(0, 10);
      if (pickVerseOfTheDay(verses, date, { seed }) === entry) {
        return date;
      }
    }
    throw new Error("No date picks the entry");
  }

  it("should get a single verse with its text and categories", async () => {
    const date = dateFor(verses[0]!);
    const result = await getVerseOfTheDay(apiBase, {
      translation: "BSB",
      date,
    });

    expect(result).toEqual({
      date,
      id: "BSB:PRO:17:22",
      title: "PRO 17:22 (BSB)",
      text: "A joyful heart is good medicine, but a broken spirit dries up the bones.",
      categories: ["joy"],
      url: `${apiBase}/BSB/PRO/17.json`,
      seedBibleUrl:
        "https://seedbible.org/?translation=BSB&book=PRO&chapter=17&verse=22",
      metadata: {
        translation: "BSB",
        book: "PRO",
        chapter: 17,
        verses: "22",
      },
    });
  });

  it("should name the holiday on a holiday", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith("/verses.json")) {
        return new Response(
          JSON.stringify({
            verses: [
              ...verses,
              {
                book: "PRO",
                chapter: 17,
                verse: 17,
                categories: ["christmas"],
              },
            ],
            holidays: [
              {
                id: "christmas",
                name: "Christmas",
                month: 12,
                day: 25,
              },
            ],
          })
        );
      }
      return new Response(
        JSON.stringify({
          chapter: {
            content: [
              {
                type: "verse",
                number: 17,
                text: "A friend loves at all times,",
              },
            ],
          },
        })
      );
    });

    const christmas = await getVerseOfTheDay(apiBase, {
      translation: "BSB",
      date: "2926-12-25",
    });
    expect(christmas.title).toBe("PRO 17:17 (BSB)");
    expect(christmas.holiday).toBe("Christmas");

    const otherDay = await getVerseOfTheDay(apiBase, {
      translation: "BSB",
      date: "2926-12-26",
    });
    expect(otherDay.holiday).toBeUndefined();
    expect(otherDay.title).not.toBe("PRO 17:17 (BSB)");
  });

  it("should number the verses of a passage", async () => {
    const result = await getVerseOfTheDay(apiBase, {
      translation: "BSB",
      date: dateFor(verses[1]!),
    });

    expect(result.title).toBe("PRO 3:5-6 (BSB)");
    expect(result.text).toBe(
      "5. Trust in the LORD with all your heart,\n6. in all your ways acknowledge Him,"
    );
    expect(result.seedBibleUrl).toBe(
      "https://seedbible.org/?translation=BSB&book=PRO&chapter=3&verse=5-6"
    );
  });

  it("should explain when the verse is missing from the translation", async () => {
    const result = await getVerseOfTheDay(apiBase, {
      translation: "BSB",
      date: dateFor(verses[2]!),
    });

    expect(result.title).toBe("PSA 107:1 (BSB)");
    expect(result.text).toBeNull();
    expect(result.note).toContain(
      "PSA 107:1 is missing from the BSB translation"
    );
  });

  it("says when the translation doesn’t have the verse’s book", async () => {
    const result = await getVerseOfTheDay(apiBase, {
      translation: "jpn_loc",
      date: dateFor(verses[0]!),
    });

    expect(result.title).toBe("PRO 17:22 (jpn_loc)");
    expect(result.text).toBeNull();
    expect(result.note).toBe(
      'jpn_loc does not include Proverbs. To read it, find another Japanese translation with listTranslations(language: "jpn") and pass its id as translation.'
    );
    expect(result).not.toHaveProperty("url");
    expect(result).not.toHaveProperty("seedBibleUrl");
  });

  it("still says the translation lacks the book when the translation list can’t be downloaded", async () => {
    const serve = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string) =>
      url.endsWith("/available_translations.json")
        ? new Response("Unavailable", { status: 503 })
        : serve(url)
    );

    const result = await getVerseOfTheDay(apiBase, {
      translation: "jpn_loc",
      date: dateFor(verses[0]!),
    });

    expect(result.title).toBe("PRO 17:22 (jpn_loc)");
    expect(result.text).toBeNull();
    expect(result.note).toBe("jpn_loc does not include Proverbs.");
    expect(result).not.toHaveProperty("url");
    expect(result).not.toHaveProperty("seedBibleUrl");
  });

  it("reports the chapter's error when the book list can't be read either", async () => {
    await expect(
      getVerseOfTheDay(apiBase, {
        translation: "XYZ",
        date: dateFor(verses[0]!),
      })
    ).rejects.toThrow("chapter request failed: 404");
  });

  it("should only pick verses from the given category", async () => {
    const result = await getVerseOfTheDay(apiBase, {
      translation: "BSB",
      date: "2926-01-01",
      category: "faith",
    });
    expect(result.title).toBe("PRO 3:5-6 (BSB)");
    expect(result.metadata.category).toBe("faith");
  });

  it("should list the categories when the category is unknown", async () => {
    await expect(
      getVerseOfTheDay(apiBase, {
        translation: "BSB",
        date: "2926-01-01",
        category: "nope",
      })
    ).rejects.toThrow(
      'Unknown category "nope". Use one of: faith, gratitude, guidance, joy.'
    );
  });

  it("should reject an invalid date without downloading anything", async () => {
    await expect(
      getVerseOfTheDay(apiBase, { translation: "BSB", date: "2926-02-30" })
    ).rejects.toThrow("Invalid date");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("should download the verse list once", async () => {
    await getVerseOfTheDay(apiBase, { translation: "BSB", date: "2926-01-01" });
    await getVerseOfTheDay(apiBase, { translation: "BSB", date: "2926-01-02" });
    const listRequests = fetchMock.mock.calls.filter(([url]) =>
      url.endsWith("/verses.json")
    );
    expect(listRequests).toHaveLength(1);
  });

  it("should try again after the verse list fails to download", async () => {
    fetchMock.mockImplementationOnce(
      async () => new Response("Not found", { status: 404 })
    );
    await expect(fetchVerseOfTheDayList(apiBase)).rejects.toThrow(
      "The verse of the day list is not available"
    );
    await expect(fetchVerseOfTheDayList(apiBase)).resolves.toEqual({
      verses,
      holidays: [],
    });
  });
});
