// @vitest-environment jsdom
import { signal } from "@preact/signals";
import {
  createFiveVersesManager,
  FIVE_VERSES_ADDRESS,
  PRIVATE_RESULTS_MARKER,
  SHARED_RESULTS_MARKER,
  type FiveVersesManager,
} from "@packages/seed-bible/seed-bible/managers/fiveVerses/FiveVersesManager";
import {
  gameDateToday,
  puzzleFor,
  shiftGameDate,
  type GameResults,
} from "@packages/seed-bible/seed-bible/managers/fiveVerses/game";

const TODAY = gameDateToday();
const YESTERDAY = shiftGameDate(TODAY, -1);
const PERFECT = ["111", "111", "111", "111", "111"];

interface SavedRecord {
  data: unknown;
  markers: string[];
}

/** The records server: results by user, and who is allowed to do what. */
function fakeRecords(initial: Record<string, SavedRecord> = {}) {
  const records = new Map(Object.entries(initial));
  const state = {
    records,
    readError: null as string | null,
    /** Refuses to save anything others could read. */
    refusesPublishing: false,
    writeError: null as string | null,
    reads: 0,
    of: (userId: string) =>
      (records.get(userId)?.data as { results: GameResults } | undefined)
        ?.results,
    markersOf: (userId: string) => records.get(userId)?.markers,
    os: {
      getData: async (userId: string, address: string) => {
        expect(address).toBe(FIVE_VERSES_ADDRESS);
        state.reads++;
        if (state.readError) {
          return { success: false, errorCode: state.readError };
        }
        const record = records.get(userId);
        return record
          ? { success: true, ...record }
          : { success: false, errorCode: "data_not_found" };
      },
      recordData: async (
        userId: string,
        _address: string,
        data: unknown,
        options: { marker: string }
      ) => {
        if (state.writeError) {
          return { success: false, errorCode: state.writeError };
        }
        if (state.refusesPublishing && options.marker.startsWith("public")) {
          return { success: false, errorCode: "not_authorized" };
        }
        records.set(userId, { data, markers: [options.marker] });
        return { success: true };
      },
    },
  };
  return state;
}

const shared = (results: GameResults): SavedRecord => ({
  data: { results },
  markers: [SHARED_RESULTS_MARKER],
});

const managers: FiveVersesManager[] = [];

function setUp(
  options: {
    userId?: string | null;
    records?: ReturnType<typeof fakeRecords>;
  } = {}
) {
  const records = options.records ?? fakeRecords();
  const userId = signal<string | null>(options.userId ?? null);
  const bibleData = {
    getTranslationBooks: async () => ({
      books: [{ id: "MIC", name: "Micah", numberOfChapters: 7 }],
    }),
    getTranslationBookChapter: async () => ({
      chapter: {
        content: [
          { type: "heading", content: ["A heading"] },
          {
            type: "verse",
            number: 1,
            content: [
              { text: "A Psalm of David.", descriptive: true },
              { text: "The LORD is my shepherd;", poem: 1 },
            ],
          },
          { type: "verse", number: 7, content: ["Shall I come?"] },
          { type: "verse", number: 8, content: ["He has shown you."] },
        ],
      },
    }),
  };
  const game = createFiveVersesManager({
    os: records.os as never,
    login: { userId },
    bibleData: bibleData as never,
  });
  managers.push(game);
  return { game, records, userId };
}

/** Plays `date` with every guess right. */
function finish(game: FiveVersesManager, date: string) {
  for (const { bookId, chapter, verse } of puzzleFor(date)) {
    game.guess(date, bookId);
    game.guess(date, chapter);
    game.guess(date, verse);
  }
}

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  managers.splice(0).forEach((manager) => manager.dispose());
  vi.restoreAllMocks();
});

describe("playing", () => {
  it("picks up a half-played day after a reload", () => {
    const [first] = puzzleFor(TODAY);
    setUp().game.guess(TODAY, first!.bookId);

    expect(setUp().game.getGame(TODAY).rounds[0]?.book).toEqual([
      first!.bookId,
    ]);
  });

  it("starts fresh when what the device saved is damaged", () => {
    localStorage.setItem("sb-five-verses:guest", '{"games":{"2026-12-');
    expect(setUp().game.getGame(TODAY).rounds).toEqual([]);
  });

  it("saves a finished day to the account, where friends can read it", async () => {
    const { game, records } = setUp({ userId: "me" });
    finish(game, TODAY);

    await vi.waitFor(() =>
      expect(records.of("me")?.[TODAY]?.marks).toEqual(PERFECT)
    );
    expect(records.markersOf("me")).toEqual([SHARED_RESULTS_MARKER]);
  });

  it("doesn't let a day finished on another device be played again", async () => {
    const results = { [TODAY]: { marks: PERFECT, completedAtMs: 1 } };
    const { game } = setUp({
      userId: "me",
      records: fakeRecords({ me: shared(results) }),
    });
    await vi.waitFor(() => expect(game.results.value).toEqual(results));

    game.guess(TODAY, "GEN");
    expect(game.getGame(TODAY).rounds).toEqual([]);
  });

  it("keeps a day that couldn't be saved, and saves it on the next visit", async () => {
    const records = fakeRecords();
    records.writeError = "server_error";
    const { game } = setUp({ userId: "me", records });
    finish(game, TODAY);
    await vi.waitFor(() => expect(console.warn).toHaveBeenCalled());
    expect(game.results.value[TODAY]?.marks).toEqual(PERFECT);
    expect(records.of("me")).toBeUndefined();

    records.writeError = null;
    setUp({ userId: "me", records });
    await vi.waitFor(() =>
      expect(records.of("me")?.[TODAY]?.marks).toEqual(PERFECT)
    );
  });

  it("adds to the days saved from another device rather than replacing them", async () => {
    const records = fakeRecords({
      me: shared({ [YESTERDAY]: { marks: PERFECT, completedAtMs: 1 } }),
    });
    const { game } = setUp({ userId: "me", records });
    finish(game, TODAY);

    await vi.waitFor(() =>
      expect(Object.keys(records.of("me") ?? {}).sort()).toEqual([
        YESTERDAY,
        TODAY,
      ])
    );
  });
});

describe("practice", () => {
  it("can be finished without touching the streak or anyone's feed", async () => {
    const { game, records } = setUp({ userId: "me" });
    const round = "practice-7";
    finish(game, round);

    expect(game.getGame(round).completedAtMs).toBeDefined();
    expect(game.results.value).toEqual({});
    await game.setSharing(true);
    expect(records.of("me")).toEqual({});
  });
});

describe("signing in", () => {
  it("brings along today's game played as a guest", async () => {
    const { game, records, userId } = setUp();
    finish(game, TODAY);
    userId.value = "me";

    expect(game.results.value[TODAY]?.marks).toEqual(PERFECT);
    await vi.waitFor(() => expect(records.of("me")?.[TODAY]).toBeDefined());
  });

  it("carries on the streak built up as a guest", async () => {
    const { game, records, userId } = setUp();
    // A day only counts towards the streak when it's played on that day.
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() - 24 * 3600 * 1000 });
    finish(game, YESTERDAY);
    vi.useRealTimers();
    finish(game, TODAY);
    userId.value = "me";

    expect(game.streak(TODAY)).toBe(2);
    await vi.waitFor(() =>
      expect(Object.keys(records.of("me") ?? {})).toEqual(
        expect.arrayContaining([YESTERDAY, TODAY])
      )
    );
  });

  it("keeps two accounts on one device apart", async () => {
    const { game, records, userId } = setUp({ userId: "me" });
    finish(game, TODAY);
    await vi.waitFor(() => expect(records.of("me")?.[TODAY]).toBeDefined());

    userId.value = "someone-else";
    expect(game.results.value).toEqual({});
    userId.value = "me";
    expect(game.results.value[TODAY]).toBeDefined();
    expect(records.of("someone-else")).toBeUndefined();
  });
});

describe("sharing", () => {
  it("turned off, hides results already saved and the ones that follow", async () => {
    const { game, records } = setUp({
      userId: "me",
      records: fakeRecords({
        me: shared({ [YESTERDAY]: { marks: PERFECT, completedAtMs: 1 } }),
      }),
    });

    expect(await game.setSharing(false)).toBe(true);
    expect(records.markersOf("me")).toEqual([PRIVATE_RESULTS_MARKER]);

    finish(game, TODAY);
    await vi.waitFor(() => expect(records.of("me")?.[TODAY]).toBeDefined());
    expect(records.markersOf("me")).toEqual([PRIVATE_RESULTS_MARKER]);
  });

  it("stays off on the player's other devices", async () => {
    const { game } = setUp({
      userId: "me",
      records: fakeRecords({
        me: { data: { results: {} }, markers: [PRIVATE_RESULTS_MARKER] },
      }),
    });
    await vi.waitFor(() => expect(game.sharing.value).toBe(false));
  });

  it("puts the switch back when the change can't be saved", async () => {
    const records = fakeRecords();
    const { game } = setUp({ userId: "me", records });
    records.writeError = "server_error";

    expect(await game.setSharing(false)).toBe(false);
    expect(game.sharing.value).toBe(true);
  });

  it("saves privately for an account that may not publish", async () => {
    const records = fakeRecords();
    records.refusesPublishing = true;
    const { game } = setUp({ userId: "me", records });
    finish(game, TODAY);

    await vi.waitFor(() => expect(records.of("me")?.[TODAY]).toBeDefined());
    expect(records.markersOf("me")).toEqual([PRIVATE_RESULTS_MARKER]);
    expect(game.sharing.value).toBe(false);
  });
});

describe("friends' results", () => {
  const ada = { [TODAY]: { marks: PERFECT, completedAtMs: 1 } };

  it("are read from their own record", async () => {
    const { game } = setUp({
      userId: "me",
      records: fakeRecords({ ada: shared(ada) }),
    });
    expect(await game.getResults("ada")).toEqual(ada);
  });

  it("are empty, without a fuss, for someone who doesn't share", async () => {
    const records = fakeRecords();
    const { game } = setUp({ userId: "me", records });
    await game.setSharing(true);
    records.readError = "not_authorized";

    expect(await game.getResults("ada")).toEqual({});
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("stay as last read when a later read fails", async () => {
    const records = fakeRecords({ ada: shared(ada) });
    const { game } = setUp({ userId: "me", records });
    await game.getResults("ada");

    const later = Date.now() + 60 * 60 * 1000;
    vi.spyOn(Date, "now").mockReturnValue(later);
    records.readError = "server_error";
    expect(await game.getResults("ada")).toEqual(ada);
  });
});

describe("the verse's text", () => {
  it("comes from the chosen translation, with the chapter's verse numbers", async () => {
    const { game } = setUp();
    expect(
      await game.getPassage("BSB", { bookId: "MIC", chapter: 6, verse: 8 })
    ).toEqual({ text: "He has shown you.", verseNumbers: [1, 7, 8] });
  });

  it("leaves out a psalm's heading, which would give the book away", async () => {
    const { game } = setUp();
    expect(
      (await game.getPassage("BSB", { bookId: "MIC", chapter: 6, verse: 1 }))
        ?.text
    ).toBe("The LORD is my shepherd;");
  });

  it("is missing when the translation leaves out the book or the verse", async () => {
    const { game } = setUp();
    expect(
      await game.getPassage("BSB", { bookId: "GEN", chapter: 1, verse: 1 })
    ).toBeNull();
    expect(
      await game.getPassage("BSB", { bookId: "MIC", chapter: 6, verse: 9 })
    ).toBeNull();
  });
});
