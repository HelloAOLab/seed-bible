// @vitest-environment jsdom
import { effect } from "@preact/signals";
import type { ChapterData } from "@packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";
import { playlistTotalMinutes } from "@packages/seed-bible/seed-bible/components/PlaylistEditor/playlistSteps";
import {
  createPlayingState,
  MAX_COUNTED_CHAPTERS_IN_LIST,
  type PlaylistItemData,
  type VerseRef,
} from "@packages/seed-bible/seed-bible/managers/PlaylistManager";
import { estimateReadingMinutes } from "@packages/seed-bible/seed-bible/managers/ReadingPlansManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import {
  createTestSeedBibleState,
  waitFor,
} from "../testUtils/createTestSeedBibleState";
import {
  aabBooks,
  createDefaultManagerResponseMap,
  createResponse,
  makeChapter,
  makeUrl,
  nivBooks,
} from "./testUtils/mockBibleApiData";

type ScriptureItem = Extract<PlaylistItemData, { type: "bible-verse" }>;

/** `count` verses of `words` words each. */
const verses = (count: number, words: number): ChapterData["content"] =>
  Array.from({ length: count }, (_, i) => ({
    type: "verse",
    number: i + 1,
    content: ["word ".repeat(words)],
  }));

const scripture = (
  ref: VerseRef,
  rest: Partial<ScriptureItem> = {}
): ScriptureItem => ({ type: "bible-verse", ref, ...rest });

/** What a reading plan says, from how many verses there are. */
const verseEstimate = (item: ScriptureItem) =>
  estimateReadingMinutes(
    [{ item }],
    (bookId) => aabBooks.books.find((book) => book.id === bookId) ?? null
  );

describe("how long a playlist's scripture takes to read", () => {
  let state: SeedBibleState;
  let stop: (() => void) | undefined;

  beforeEach(async () => {
    jsdom.reconfigure({
      url: "https://example.com/en/bible/AAB/GEN/1?useFreeBibleAPI=true",
    });
    const chapter = (
      books: typeof aabBooks,
      bookId: string,
      number: number,
      content: ChapterData["content"]
    ) => ({
      [makeUrl(`/api/${books.translation.id}/${bookId}/${number}.json`)]:
        createResponse(makeChapter(books, bookId, number, content)),
    });
    state = await createTestSeedBibleState({
      responses: {
        ...createDefaultManagerResponseMap(),
        // 100 words a verse: 1 minute for every 2 verses.
        ...chapter(aabBooks, "EXO", 2, verses(10, 100)),
        ...chapter(aabBooks, "EXO", 3, verses(20, 100)),
        ...chapter(aabBooks, "EXO", 4, [
          { type: "heading", content: ["A heading ".repeat(500)] },
          ...verses(40, 100),
        ]),
        ...chapter(nivBooks, "MAT", 1, verses(10, 20)),
      },
    });
  });

  afterEach(() => {
    stop?.();
    stop = undefined;
    state.navigation.dispose();
  });

  /** Shows `item`'s time, as a component would, and waits for it to be `expected`. */
  const expectMinutes = async (item: ScriptureItem, expected: number) => {
    let shown: number | undefined;
    stop = effect(() => {
      shown = state.playlists.estimateScriptureMinutes(item);
    });
    await waitFor(() => shown === expected);
  };

  it.each<[string, VerseRef, number]>([
    [
      "a whole chapter, without its headings",
      { bookId: "EXO", chapter: 4 },
      20,
    ],
    ["one verse", { bookId: "EXO", chapter: 4, verse: 7 }, 0.5],
    ["a verse range", { bookId: "EXO", chapter: 4, verse: 3, endVerse: 8 }, 3],
    [
      "a verse to the end of its chapter",
      { bookId: "EXO", chapter: 3, verse: 11, toEndOfChapter: true },
      5,
    ],
    ["several chapters", { bookId: "EXO", chapter: 2, endChapter: 4 }, 35],
    [
      "a range across chapters",
      { bookId: "EXO", chapter: 2, verse: 9, endChapter: 4, endVerse: 4 },
      1 + 10 + 2,
    ],
  ])("counts the words in %s, at 200 a minute", async (_, ref, expected) => {
    await expectMinutes(scripture(ref), expected);
  });

  it("counts every passage of a compare step", async () => {
    await expectMinutes(
      scripture(
        { bookId: "EXO", chapter: 2 },
        {
          compare: {
            ref: { bookId: "EXO", chapter: 3 },
            more: [{ bookId: "EXO", chapter: 4, verse: 1, endVerse: 2 }],
          },
        }
      ),
      5 + 10 + 1
    );
  });

  it("counts the translation the step is set to, not the one being read", async () => {
    await expectMinutes(
      scripture({ bookId: "MAT", chapter: 1 }, { translationId: "NIV" }),
      1
    );
  });

  it("goes by the number of verses until the text has loaded, and when it can't", async () => {
    const loads = scripture({ bookId: "EXO", chapter: 4 });
    expect(state.playlists.estimateScriptureMinutes(loads)).toBe(
      verseEstimate(loads)
    );

    const fails = scripture({ bookId: "EXO", chapter: 30 });
    await expectMinutes(fails, verseEstimate(fails));
    // Settles the other chapter's load, by when this one has failed too.
    await waitFor(() => state.playlists.estimateScriptureMinutes(loads) === 20);
    expect(state.playlists.estimateScriptureMinutes(fails)).toBe(
      verseEstimate(fails)
    );
  });

  describe("for a list of steps", () => {
    /** Keeps a list's total up to date, as a component showing it would. */
    const showTotal = (steps: PlaylistItemData[]) => {
      const shown = { total: 0 };
      stop = effect(() => {
        shown.total = playlistTotalMinutes(
          steps,
          state.playlists.scriptureEstimatorFor(steps)
        );
      });
      return shown;
    };

    it("loads only so many chapters, and none for a step its author timed", async () => {
      const fetched = vi.spyOn(globalThis, "fetch");
      const steps = Array.from({ length: 40 }, (_, i) =>
        scripture(
          { bookId: "EXO", chapter: i + 1 },
          i === 0 ? { minutes: 2 } : {}
        )
      );
      showTotal(steps);
      const chapters = () =>
        fetched.mock.calls
          .map(([url]) => /EXO\/(\d+)\.json/.exec(String(url))?.[1])
          .filter((chapter) => chapter !== undefined)
          .map(Number)
          .sort((a, b) => a - b);

      await waitFor(() => chapters().length >= MAX_COUNTED_CHAPTERS_IN_LIST);
      // Asked for after the rest, so by now any others would have been too.
      await expectMinutes(
        scripture({ bookId: "MAT", chapter: 1 }, { translationId: "NIV" }),
        1
      );
      expect(chapters()).toEqual(
        Array.from({ length: MAX_COUNTED_CHAPTERS_IN_LIST }, (_, i) => i + 2)
      );
      fetched.mockRestore();
    });

    it("gives a playing playlist the time its page does, though steps are split by chapter", async () => {
      const steps = [
        scripture({ bookId: "EXO", chapter: 2, endChapter: 4 }),
        scripture(
          { bookId: "EXO", chapter: 1, endChapter: 40 },
          { minutes: 7 }
        ),
      ];
      const playing = createPlayingState([
        { id: "p", title: null, description: null, items: steps },
      ]);
      expect(playing.queue.value).toHaveLength(43);

      const shown = showTotal(playing.authoredSteps.value);
      await waitFor(() => shown.total === 35 + 7);

      playing.reorderQueue(0, 5);
      expect(playing.authoredSteps.value).toEqual(steps);
      // No longer the author's steps, so it's what's in the queue.
      playing.removeFromQueue(0);
      expect(playing.authoredSteps.value).toEqual(playing.queue.value);
    });
  });

  it("doesn't load a whole book to count it", async () => {
    const fetched = vi.spyOn(globalThis, "fetch");
    const book = scripture({ bookId: "EXO", chapter: 1, endChapter: 40 });

    expect(state.playlists.estimateScriptureMinutes(book)).toBe(
      verseEstimate(book)
    );
    // A chapter asked for afterwards has loaded, so the book's would have been
    // requested by now.
    await expectMinutes(scripture({ bookId: "EXO", chapter: 3 }), 10);
    const urls = fetched.mock.calls.map(([url]) => String(url));
    expect(urls.filter((url) => url.includes("/EXO/"))).toEqual([
      makeUrl("/api/AAB/EXO/3.json"),
    ]);
    fetched.mockRestore();
  });
});
