import {
  applyGuess,
  currentStreak,
  emojiFor,
  isRealVerse,
  MAX_SCORE,
  mergeGameResults,
  missOf,
  parseGameResults,
  percentOf,
  pointsFor,
  pointsOf,
  pointsToEmoji,
  puzzleFor,
  resolveGameDate,
  scoreOf,
  shiftGameDate,
  VERSE_POINTS,
  type GameProgress,
  type GameResult,
} from "@packages/seed-bible/seed-bible/managers/fiveVerses/game";
import {
  parseQueueDay,
  VERSE_QUEUE,
  VERSES_PER_DAY,
  type PuzzleVerse,
} from "@packages/seed-bible/seed-bible/managers/fiveVerses/puzzle";
import { BOOK_CHAPTER_VERSE_COUNTS } from "@packages/seed-bible/seed-bible/managers/bookChapterVerseCounts";

const DAY = "2026-12-26";
const PUZZLE = puzzleFor(DAY);
const NOW = 1_000;
const CANON = Object.keys(BOOK_CHAPTER_VERSE_COUNTS);

function play(...guesses: PuzzleVerse[]): GameProgress {
  return guesses.reduce<GameProgress>(
    (game, guess) => applyGuess(game, guess, NOW),
    { guesses: [] }
  );
}

const verse = (reference: string) => parseQueueDay(reference)[0]!;

/** A day finished at noon, local time, on `date` unless told otherwise. */
function finishedOn(date: string, points = [...VERSE_POINTS]): GameResult {
  const [year, month, day] = date.split("-").map(Number);
  return {
    points,
    completedAtMs: new Date(year!, month! - 1, day!, 12).getTime(),
  };
}

describe("the queue of verses", () => {
  const days = VERSE_QUEUE.map(parseQueueDay);

  it("gives everyone the same verses, and new ones the next day", () => {
    expect(puzzleFor(DAY)).toEqual(PUZZLE);
    expect(puzzleFor(shiftGameDate(DAY, 1))).not.toEqual(PUZZLE);
    expect(puzzleFor("2026-12-01")).toEqual(days[0]);
  });

  it("starts over once every day has been used", () => {
    expect(puzzleFor(shiftGameDate("2026-12-01", days.length - 1))).toEqual(
      days.at(-1)
    );
    expect(puzzleFor(shiftGameDate("2026-12-01", days.length))).toEqual(
      days[0]
    );
  });

  it("has only verses that exist, none of them twice", () => {
    const refs = VERSE_QUEUE.flatMap((day) => day.split(" "));
    expect(new Set(refs).size).toBe(refs.length);
    expect(days.flat().filter((each) => !isRealVerse(each))).toEqual([]);
  });

  it("has five different books a day, from both testaments", () => {
    for (const day of days) {
      expect(day).toHaveLength(VERSES_PER_DAY);
      expect(new Set(day.map(({ bookId }) => bookId)).size).toBe(5);
      const old = day.filter(
        ({ bookId }) => CANON.indexOf(bookId) < CANON.indexOf("MAT")
      ).length;
      expect([2, 3]).toContain(old);
    }
  });

  it("doesn't play a coming day through in practice", () => {
    for (let seed = 0; seed < 50; seed++) {
      const round = puzzleFor(`practice-${seed}`);
      expect(new Set(round.map(({ bookId }) => bookId)).size).toBe(5);
      expect(days).not.toContainEqual(round);
    }
  });
});

describe("guessing", () => {
  it("allows one guess at each verse, and finishes with the fifth", () => {
    const wrong = verse("REV.1:1");
    const partway = play(wrong, ...PUZZLE.slice(1, 4));
    expect(partway.guesses).toHaveLength(4);
    expect(partway.completedAtMs).toBeUndefined();

    const done = applyGuess(partway, PUZZLE[4]!, NOW);
    expect(done.completedAtMs).toBe(NOW);
    expect(applyGuess(done, wrong, NOW + 1)).toBe(done);
  });

  it("gives 1,000 points for five exact verses", () => {
    expect(scoreOf(pointsOf(play(...PUZZLE), PUZZLE))).toBe(1000);
    expect(MAX_SCORE).toBe(1000);
  });

  it.each(["GEN.51:1", "GEN.1:32", "GEN.1:0", "TOB.1:1"])(
    "doesn't use up the guess on %s, which doesn't exist",
    (reference) => {
      const game = play();
      expect(applyGuess(game, verse(reference), NOW)).toBe(game);
    }
  );
});

describe("points", () => {
  const points = (answer: string, guess: string, worth = 100) =>
    pointsFor(verse(answer), verse(guess), worth);

  // What chapandverse.netlify.app gives for the same guesses.
  it.each([
    ["1TH.5:18", "1TH.5:18", 100, 100],
    ["AMO.5:24", "AMO.4:1", 200, 197],
    ["GEN.16:13", "EXO.1:1", 250, 149],
    ["LEV.11:44", "REV.1:1", 350, 0],
  ])("for %s, a guess of %s out of %i get %i", (answer, guess, worth, got) => {
    expect(points(answer, guess, worth)).toBe(got);
  });

  it("keep the full score for the exact verse", () => {
    expect(points("PSA.46:10", "PSA.46:7")).toBe(99);
  });

  it("keep at least 60% for the right book, however far off", () => {
    expect(points("PSA.1:1", "PSA.150:6")).toBeGreaterThanOrEqual(60);
    expect(points("PSA.1:1", "PSA.150:6")).toBeLessThan(
      points("PSA.1:1", "PSA.3:1")
    );
  });

  it("cost more for the wrong book in the New Testament", () => {
    expect(points("JHN.1:1", "LUK.24:53")).toBeLessThan(
      points("JOB.1:1", "EST.10:3")
    );
  });
});

describe("how far off a guess was", () => {
  it.each([
    ["PSA.46:10", { by: "nothing" }],
    ["PSA.46:7", { by: "verses", count: 3 }],
    ["PSA.40:10", { by: "chapters", count: 6 }],
    ["PRO.46:10", { by: "books", count: 1 }],
  ])("is told by the largest part missed: %s", (guess, miss) => {
    expect(missOf(verse("PSA.46:10"), verse(guess))).toEqual(miss);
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
          "2026-12-25": { points: [1001, 0, 0, 0, 0], completedAtMs: 1 },
          "2026-12-24": { points: good.points, completedAtMs: "soon" },
          "not a day": good,
          "2026-12-23": null,
        },
      })
    ).toEqual({ [DAY]: good });
    expect(parseGameResults(null)).toEqual({});
    expect(parseGameResults("results")).toEqual({});
  });

  it("keep the first finish when a day was played on two devices", () => {
    const first = { points: [1, 1, 1, 1, 1], completedAtMs: 1 };
    const second = { points: [2, 2, 2, 2, 2], completedAtMs: 2 };
    expect(mergeGameResults({ [DAY]: second }, { [DAY]: first })).toEqual({
      [DAY]: first,
    });
  });

  it("drop days saved under the first rules, which had marks", () => {
    expect(
      parseGameResults({
        results: { [DAY]: { marks: Array(5).fill("111"), completedAtMs: 1 } },
      })
    ).toEqual({});
  });

  it("turn into faces and percentages for a message", () => {
    expect(pointsToEmoji([100, 99, 160, 125, 0])).toBe(
      "🌟100 🎯99 🔥80 🙂50 🙈0"
    );
    expect(emojiFor(percentOf(35, 4))).toBe("😬");
  });
});
