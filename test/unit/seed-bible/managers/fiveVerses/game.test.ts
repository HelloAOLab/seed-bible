import {
  applyGuess,
  currentStreak,
  dayClosesAt,
  hitsIn,
  isRealVerse,
  MAX_SCORE,
  mergeGameResults,
  missOf,
  parseGameResults,
  playedOnTheDay,
  pointsFor,
  pointsOf,
  pointsToEmoji,
  puzzleFor,
  resolveGameDate,
  SCORING_VERSION,
  scoreOf,
  shiftGameDate,
  VERSE_POINTS,
  type GameProgress,
  type GameResult,
} from "@packages/seed-bible/seed-bible/managers/fiveVerses/game";
import { originalPointsFor } from "@packages/seed-bible/seed-bible/managers/fiveVerses/originalScoring";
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
const PERFECT = Array<number>(VERSES_PER_DAY).fill(VERSE_POINTS);
const CANON = Object.keys(BOOK_CHAPTER_VERSE_COUNTS);

function play(...guesses: PuzzleVerse[]): GameProgress {
  return guesses.reduce<GameProgress>(
    (game, guess) => applyGuess(game, guess, NOW),
    { guesses: [] }
  );
}

const verse = (reference: string) => parseQueueDay(reference)[0]!;

/** A day finished at noon, local time, on `date` unless told otherwise. */
function finishedOn(date: string, points = PERFECT): GameResult {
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

  it("gives nothing away by which book came in the same place lately", () => {
    for (let place = 0; place < VERSES_PER_DAY; place++) {
      days.forEach((_, index) => {
        const lately = [0, 1, 2, 3].map(
          (later) => days[(index + later) % days.length]![place]!.bookId
        );
        expect(new Set(lately).size).toBe(4);
      });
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

  it("gives 1,500 points for five exact verses", () => {
    expect(scoreOf(pointsOf(play(...PUZZLE), PUZZLE))).toBe(1500);
    expect(MAX_SCORE).toBe(1500);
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
  const points = (answer: string, guess: string) =>
    pointsFor(verse(answer), verse(guess));

  it.each([
    ["the exact verse", "PSA.149:4", "PSA.149:4", 300],
    ["the verse beside it", "PSA.149:4", "PSA.149:3", 190],
    ["the right chapter, far off", "PSA.119:1", "PSA.119:176", 180],
    ["the next chapter", "PSA.149:4", "PSA.150:4", 176],
    ["the right book, far off", "PSA.149:4", "PSA.2:7", 140],
    ["another gospel", "MAT.5:14", "LUK.11:33", 80],
    ["another minor prophet", "MIC.6:8", "HOS.6:6", 80],
    ["a major prophet for a minor one", "MIC.6:8", "ISA.1:17", 30],
    ["another writer's letter", "ROM.8:28", "HEB.11:1", 30],
    ["the other testament, a page away", "MAT.2:6", "MAL.3:1", 0],
  ])("for %s", (_, answer, guess, expected) => {
    expect(points(answer, guess)).toBe(expected);
    // The same two verses are as far apart either way round.
    expect(points(guess, answer)).toBe(expected);
  });

  it("tell how many books, chapters and verses were right", () => {
    expect(hitsIn([300, 180, 176, 140, 80])).toEqual({
      books: 4,
      chapters: 2,
      verses: 1,
    });
  });
});

describe("the original game's scoring", () => {
  // What chapandverse.netlify.app gives for the same guesses.
  it.each([
    ["1TH.5:18", "1TH.5:18", 100, 100],
    ["AMO.5:24", "AMO.4:1", 200, 197],
    ["GEN.16:13", "EXO.1:1", 250, 149],
    ["LEV.11:44", "REV.1:1", 350, 0],
    ["PSA.46:10", "PSA.46:7", 100, 100],
  ])("for %s, a guess of %s out of %i gets %i", (answer, guess, worth, got) => {
    expect(originalPointsFor(verse(answer), verse(guess), worth)).toBe(got);
  });
});

describe("how far off a guess was", () => {
  it.each([
    ["MIC.6:8", { by: "nothing" }],
    ["MIC.6:5", { by: "verses", count: 3 }],
    ["MIC.4:8", { by: "chapters", count: 2 }],
    ["JON.2:9", { by: "book", section: "minor-prophets" }],
    ["PSA.40:10", { by: "section" }],
    ["MAT.1:1", { by: "testament" }],
  ])("is told by the largest part missed: %s", (guess, miss) => {
    expect(missOf(verse("MIC.6:8"), verse(guess))).toEqual(miss);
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

describe("when a day is over", () => {
  it("is once nobody on earth is still in it", () => {
    const lastMoment = Date.parse("2026-12-27T11:59:59Z");
    const played = (completedAtMs: number) =>
      playedOnTheDay(DAY, { points: PERFECT, completedAtMs });
    expect(played(lastMoment)).toBe(true);
    expect(played(dayClosesAt(DAY))).toBe(false);
    expect(dayClosesAt(DAY)).toBe(lastMoment + 1000);
  });
});

describe("saved results", () => {
  it("keep the good days and drop anything malformed", () => {
    const good = finishedOn(DAY);
    expect(
      parseGameResults({
        scoring: SCORING_VERSION,
        results: {
          [DAY]: good,
          "2026-12-25": { points: [201, 0, 0, 0, 0], completedAtMs: 1 },
          "2026-12-24": { points: good.points, completedAtMs: "soon" },
          "not a day": good,
          "2026-12-23": null,
        },
      })
    ).toEqual({ [DAY]: good });
    expect(parseGameResults(null)).toEqual({});
    expect(parseGameResults("results")).toEqual({});
  });

  it("add the bonus to exact verses saved before there was one", () => {
    expect(
      parseGameResults({
        scoring: SCORING_VERSION,
        results: {
          [DAY]: { points: [200, 190, 80, 0, 300], completedAtMs: 1 },
        },
      })[DAY]!.points
    ).toEqual([300, 190, 80, 0, 300]);
  });

  it("keep the first finish when a day was played on two devices", () => {
    const first = { points: [1, 1, 1, 1, 1], completedAtMs: 1 };
    const second = { points: [2, 2, 2, 2, 2], completedAtMs: 2 };
    expect(mergeGameResults({ [DAY]: second }, { [DAY]: first })).toEqual({
      [DAY]: first,
    });
  });

  it("drop days scored under other rules, which can't be compared", () => {
    const results = { [DAY]: finishedOn(DAY) };
    expect(parseGameResults({ results })).toEqual({});
    expect(parseGameResults({ scoring: SCORING_VERSION - 1, results })).toEqual(
      {}
    );
  });

  it("turn into faces that each say what the guess got right", () => {
    expect(pointsToEmoji([300, 190, 180, 176, 140])).toBe(
      "🌟300 🎯190 🎯180 🔥176 🔥140"
    );
    expect(pointsToEmoji([80, 30, 0])).toBe("🤔80 😬30 🙈0");
  });
});
