import {
  applyGuess,
  currentStep,
  currentStreak,
  finishedRounds,
  marksOf,
  marksToEmoji,
  MAX_SCORE,
  mergeGameResults,
  parseGameResults,
  puzzleFor,
  remainingRange,
  resolveGameDate,
  scoreOf,
  shiftGameDate,
  type GameProgress,
  type GameResult,
} from "@packages/seed-bible/seed-bible/managers/fiveVerses/game";
import {
  VERSE_POOLS,
  VERSES_PER_DAY,
} from "@packages/seed-bible/seed-bible/managers/fiveVerses/puzzle";
import { BOOK_CHAPTER_VERSE_COUNTS } from "@packages/seed-bible/seed-bible/managers/bookChapterVerseCounts";

const DAY = "2026-12-26";
const PUZZLE = puzzleFor(DAY);
const NOW = 1_000;

function play(...guesses: (string | number)[]): GameProgress {
  return guesses.reduce<GameProgress>(
    (game, guess) => applyGuess(game, PUZZLE, guess, NOW),
    { rounds: [] }
  );
}

const answers = PUZZLE.flatMap((v) => [v.bookId, v.chapter, v.verse]);

/** A day finished at noon, local time, on `date` unless told otherwise. */
function finishedOn(date: string, marks = Array(5).fill("111")): GameResult {
  const [year, month, day] = date.split("-").map(Number);
  return {
    marks,
    completedAtMs: new Date(year!, month! - 1, day!, 12).getTime(),
  };
}

describe("the day's verses", () => {
  it("are the same for everyone and change from day to day", () => {
    expect(puzzleFor(DAY)).toEqual(PUZZLE);
    expect(PUZZLE).toHaveLength(VERSES_PER_DAY);
    expect(puzzleFor(shiftGameDate(DAY, 1))).not.toEqual(PUZZLE);
  });

  it("give every verse on the list its turn", () => {
    VERSE_POOLS.forEach((pool, place) => {
      const seen = new Set<string>();
      // Twice the list's length always takes in one whole run through it.
      for (let day = 0; day < pool.length * 2; day++) {
        const verse = puzzleFor(shiftGameDate("2026-12-01", day))[place]!;
        seen.add(`${verse.bookId} ${verse.chapter}:${verse.verse}`);
      }
      expect(seen.size).toBe(pool.length);
    });
  });

  it("all exist, and none is listed twice", () => {
    const refs = VERSE_POOLS.flat();
    expect(new Set(refs).size).toBe(refs.length);
    for (const ref of refs) {
      const [, bookId, chapter, verse] = /^(\w+) (\d+):(\d+)$/.exec(ref)!;
      const verses = (
        BOOK_CHAPTER_VERSE_COUNTS as Record<string, readonly number[]>
      )[bookId!]?.[Number(chapter) - 1];
      expect(verses, ref).toBeGreaterThanOrEqual(Number(verse));
    }
  });
});

describe("guessing", () => {
  it("asks for the book, then the chapter, then the verse", () => {
    const [verse] = PUZZLE;
    const steps = [
      play(),
      play(verse!.bookId),
      play(verse!.bookId, verse!.chapter),
      play(verse!.bookId, verse!.chapter, verse!.verse),
    ].map((game) => currentStep(game.rounds[0], verse!));
    expect(steps).toEqual(["book", "chapter", "verse", null]);
  });

  it("gives full marks for finding everything first time", () => {
    const game = play(...answers);
    expect(finishedRounds(game, PUZZLE)).toBe(5);
    expect(game.completedAtMs).toBe(NOW);
    expect(scoreOf(marksOf(game, PUZZLE))).toBe(MAX_SCORE);
  });

  it("moves on after three misses, scoring nothing for that step", () => {
    const { bookId, chapter, verse } = PUZZLE[0]!;
    const wrong = ["GEN", "EXO", "LEV", "NUM"].filter((id) => id !== bookId);
    const game = play(...wrong.slice(0, 3), chapter, verse);
    expect(marksOf(game, PUZZLE)).toEqual(["011"]);
    expect(scoreOf(["011"])).toBe(50);
  });

  it("scores less for each extra try", () => {
    const scores = ["111", "211", "311", "011"].map((mark) => scoreOf([mark]));
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    expect(new Set(scores).size).toBe(4);
  });

  it("doesn't use up a try on a repeat, or on a number while asking for a book", () => {
    const once = play("GEN");
    expect(applyGuess(once, PUZZLE, "GEN", NOW)).toBe(once);
    expect(applyGuess(once, PUZZLE, 3, NOW)).toBe(once);
  });

  it("ignores guesses once the day is finished", () => {
    const done = play(...answers);
    expect(applyGuess(done, PUZZLE, "GEN", NOW + 1)).toBe(done);
  });

  it("narrows what's left with each miss", () => {
    expect(remainingRange([10, 40, 20], 30)).toEqual({ after: 20, before: 40 });
    expect(remainingRange([], 30)).toEqual({
      after: -Infinity,
      before: Infinity,
    });
  });
});

describe("the day a link opens", () => {
  it.each([
    ["the day it names", "2026-12-20", "2026-12-20"],
    ["tomorrow, already started further east", "2026-12-27", "2026-12-27"],
    ["today, for a day still to come", "2026-12-28", DAY],
    ["today, for a day before the first", "2025-01-01", DAY],
    ["today, for a date that doesn't exist", "2026-12-32", DAY],
    ["a round of practice", "practice-42", "practice-42"],
    ["today, for something else entirely", "today", DAY],
  ])("is %s", (_, requested, opened) => {
    expect(resolveGameDate(requested, DAY)).toBe(opened);
  });
});

describe("streaks", () => {
  it("count days in a row, and survive until today is over", () => {
    const results = Object.fromEntries(
      ["2026-12-22", "2026-12-24", "2026-12-25"].map((date) => [
        date,
        finishedOn(date),
      ])
    );
    expect(currentStreak(results, DAY)).toBe(2);
    expect(currentStreak({ ...results, [DAY]: finishedOn(DAY) }, DAY)).toBe(3);
    expect(currentStreak(results, "2026-12-27")).toBe(0);
  });

  it("don't count an old day played later", () => {
    expect(currentStreak({ "2026-12-25": finishedOn(DAY) }, DAY)).toBe(0);
  });
});

describe("saved results", () => {
  it("keep the good days and drop anything malformed", () => {
    const good = finishedOn(DAY);
    expect(
      parseGameResults({
        results: {
          [DAY]: good,
          "2026-12-25": { marks: ["999"], completedAtMs: 1 },
          "2026-12-24": { marks: good.marks, completedAtMs: "soon" },
          "not a day": good,
          "2026-12-23": null,
        },
      })
    ).toEqual({ [DAY]: good });
    expect(parseGameResults(null)).toEqual({});
    expect(parseGameResults("results")).toEqual({});
  });

  it("keep the first finish when a day was played on two devices", () => {
    const first = { marks: Array(5).fill("311"), completedAtMs: 1 };
    const second = { marks: Array(5).fill("111"), completedAtMs: 2 };
    expect(mergeGameResults({ [DAY]: second }, { [DAY]: first })).toEqual({
      [DAY]: first,
    });
  });

  it("turn into squares that show each step", () => {
    expect(marksToEmoji(["111", "230"])).toBe("🟩🟩🟩\n🟨🟧⬛");
  });
});
