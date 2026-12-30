// @vitest-environment jsdom
import { signal } from "@preact/signals";
import {
  createFiveVersesManager,
  FIVE_VERSES_ADDRESS,
  formatChallenger,
  parseChallenger,
  PRIVATE_RESULTS_MARKER,
  SHARED_RESULTS_MARKER,
  type FiveVersesManager,
} from "@packages/seed-bible/seed-bible/managers/fiveVerses/FiveVersesManager";
import { FRIENDS_PERMISSION } from "@packages/seed-bible/seed-bible/managers/FriendsManager";
import {
  puzzleFor,
  SCORING_VERSION,
  shiftGameDate,
  type GameResults,
} from "@packages/seed-bible/seed-bible/managers/fiveVerses/game";

const TODAY = "2027-01-15";
const YESTERDAY = shiftGameDate(TODAY, -1);
const PERFECT = [220, 220, 220, 220, 220];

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
        if (
          state.refusesPublishing &&
          options.marker === SHARED_RESULTS_MARKER
        ) {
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
  data: { scoring: SCORING_VERSION, results },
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
  for (const verse of puzzleFor(date)) game.guess(date, verse);
}

beforeEach(() => {
  vi.setSystemTime(`${TODAY}T15:00:00Z`);
  localStorage.clear();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  managers.splice(0).forEach((manager) => manager.dispose());
  vi.restoreAllMocks();
});

describe("playing", () => {
  it("picks up a half-played day after a reload", () => {
    const [first] = puzzleFor(TODAY);
    setUp().game.guess(TODAY, first!);

    expect(setUp().game.getGame(TODAY).guesses).toEqual([first]);
  });

  it("starts fresh when what the device saved is damaged", () => {
    localStorage.setItem("sb-five-verses:guest", '{"games":{"2026-12-');
    expect(setUp().game.getGame(TODAY).guesses).toEqual([]);
  });

  it("brings back a day that an older build dropped for its exact verses", async () => {
    const first = setUp({ userId: "me" });
    finish(first.game, TODAY);
    const key = "sb-five-verses:me";
    const saved = JSON.parse(localStorage.getItem(key)!);
    localStorage.setItem(key, JSON.stringify({ ...saved, results: {} }));

    const { game, records } = setUp({ userId: "me" });
    expect(game.results.value[TODAY]?.points).toEqual(PERFECT);
    await vi.waitFor(() =>
      expect(records.of("me")?.[TODAY]?.points).toEqual(PERFECT)
    );
  });

  it("scores a day again when an older build scored it by its own rules", async () => {
    const first = setUp({ userId: "me" });
    finish(first.game, TODAY);
    const key = "sb-five-verses:me";
    const saved = JSON.parse(localStorage.getItem(key)!);
    const old = { points: [300, 300, 300, 300, 300], completedAtMs: 1 };
    localStorage.setItem(
      key,
      JSON.stringify({ ...saved, results: { [TODAY]: old } })
    );

    expect(setUp({ userId: "me" }).game.results.value[TODAY]?.points).toEqual(
      PERFECT
    );
  });

  it("saves a finished day to the account, where friends can read it", async () => {
    const { game, records } = setUp({ userId: "me" });
    finish(game, TODAY);

    await vi.waitFor(() =>
      expect(records.of("me")?.[TODAY]?.points).toEqual(PERFECT)
    );
    // What accepting a friend request lets someone read, and nobody else.
    expect(records.markersOf("me")).toEqual([FRIENDS_PERMISSION.marker]);
  });

  it("keeps the guesses at an old day while newer ones fill the device", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const oldDay = "2026-12-01";
    const { game } = setUp();
    for (let day = 1; day <= 65; day++) {
      const date = shiftGameDate(oldDay, day);
      vi.setSystemTime(Date.parse(date));
      finish(game, date);
    }
    const [first, second] = puzzleFor(oldDay);
    game.guess(oldDay, first!);
    finish(game, shiftGameDate(oldDay, 66));
    game.guess(oldDay, second!);

    expect(setUp().game.getGame(oldDay).guesses).toEqual([first, second]);
    vi.useRealTimers();
  });

  it("doesn't let a day finished on another device be played again", async () => {
    const results = {
      [TODAY]: { points: PERFECT, completedAtMs: 1, scoring: 5 },
    };
    const { game } = setUp({
      userId: "me",
      records: fakeRecords({ me: shared(results) }),
    });
    await vi.waitFor(() => expect(game.results.value).toEqual(results));

    game.guess(TODAY, { bookId: "GEN", chapter: 1, verse: 1 });
    expect(game.getGame(TODAY).guesses).toEqual([]);
  });

  it("keeps a day that couldn't be saved, and saves it on the next visit", async () => {
    const records = fakeRecords();
    records.writeError = "server_error";
    const { game } = setUp({ userId: "me", records });
    finish(game, TODAY);
    await vi.waitFor(() => expect(console.warn).toHaveBeenCalled());
    expect(game.results.value[TODAY]?.points).toEqual(PERFECT);
    expect(records.of("me")).toBeUndefined();

    records.writeError = null;
    setUp({ userId: "me", records });
    await vi.waitFor(() =>
      expect(records.of("me")?.[TODAY]?.points).toEqual(PERFECT)
    );
  });

  it("adds to the days saved from another device rather than replacing them", async () => {
    const records = fakeRecords({
      me: shared({
        [YESTERDAY]: { points: PERFECT, completedAtMs: 1, scoring: 5 },
      }),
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

describe("days scored by a build this one doesn't know", () => {
  const newer = { points: [1, 2, 3, 4, 5], completedAtMs: 1, scoring: 99 };

  it("stay in the account when this build saves", async () => {
    const { game, records } = setUp({
      userId: "me",
      records: fakeRecords({ me: shared({ [YESTERDAY]: newer }) }),
    });
    finish(game, TODAY);

    await vi.waitFor(() =>
      expect(records.of("me")?.[TODAY]?.points).toEqual(PERFECT)
    );
    expect(records.of("me")?.[YESTERDAY]).toEqual(newer);
    // Not shown, since these rules can't say what the points mean.
    expect(game.results.value[YESTERDAY]).toBeUndefined();
  });

  it("stay on the device when this build saves", () => {
    localStorage.setItem(
      "sb-five-verses:guest",
      JSON.stringify({
        scoring: SCORING_VERSION,
        games: {},
        results: { [YESTERDAY]: newer },
      })
    );
    finish(setUp().game, TODAY);

    const { results } = JSON.parse(
      localStorage.getItem("sb-five-verses:guest")!
    );
    expect(results[YESTERDAY]).toEqual(newer);
    expect(results[TODAY].points).toEqual(PERFECT);
  });

  it("aren't replaced by this build's own score, or saved over and over", async () => {
    const records = fakeRecords({ me: shared({ [TODAY]: newer }) });
    const write = vi.spyOn(records.os, "recordData");
    const { game } = setUp({ userId: "me", records });
    finish(game, TODAY);
    await game.setSharing(false);

    expect(records.of("me")?.[TODAY]).toEqual(newer);
    expect(write).toHaveBeenCalledOnce();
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

    expect(game.results.value[TODAY]?.points).toEqual(PERFECT);
    await vi.waitFor(() => expect(records.of("me")?.[TODAY]).toBeDefined());
  });

  it("carries on the streak built up as a guest", async () => {
    const { game, records, userId } = setUp();
    // A day only counts towards the streak when it's played on that day.
    vi.setSystemTime(`${YESTERDAY}T15:00:00Z`);
    finish(game, YESTERDAY);
    vi.setSystemTime(`${TODAY}T15:00:00Z`);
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
        me: shared({
          [YESTERDAY]: { points: PERFECT, completedAtMs: 1, scoring: 5 },
        }),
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
        me: {
          data: { scoring: SCORING_VERSION, results: {} },
          markers: [PRIVATE_RESULTS_MARKER],
        },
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
  const ada = { [TODAY]: { points: PERFECT, completedAtMs: 1, scoring: 5 } };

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

describe("the score to beat in a link", () => {
  it.each([
    [formatChallenger(742, null), { score: 742, userId: null }],
    [formatChallenger(742, "a.b-1"), { score: 742, userId: "a.b-1" }],
    ["1101", null],
    ["ada", null],
    ["-5", null],
  ])("from %s", (text, challenger) => {
    expect(parseChallenger(text, TODAY)).toEqual(challenger);
  });
});

describe("the verse's text", () => {
  it("comes from the chosen translation", async () => {
    const { game } = setUp();
    expect(
      await game.getVerseText("BSB", { bookId: "MIC", chapter: 6, verse: 8 })
    ).toBe("He has shown you.");
  });

  it("leaves out a psalm's heading, which would give the book away", async () => {
    const { game } = setUp();
    expect(
      await game.getVerseText("BSB", { bookId: "MIC", chapter: 6, verse: 1 })
    ).toBe("The LORD is my shepherd;");
  });

  it("is missing when the translation leaves out the book or the verse", async () => {
    const { game } = setUp();
    expect(
      await game.getVerseText("BSB", { bookId: "GEN", chapter: 1, verse: 1 })
    ).toBeNull();
    expect(
      await game.getVerseText("BSB", { bookId: "MIC", chapter: 6, verse: 9 })
    ).toBeNull();
  });
});
