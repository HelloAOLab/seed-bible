import {
  bonusIn,
  applyGuess,
  currentStreak,
  dayClosesAt,
  isRealVerse,
  maxScore,
  mergeGameResults,
  missOf,
  parseGameResults,
  playedOnTheDay,
  pointsOf,
  pointsToEmoji,
  puzzleFor,
  resolveGameDate,
  SCORING_VERSION,
  scoreOf,
  scoringOf,
  shiftGameDate,
  withOtherBuildsDays,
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
/** The first day scored by the current rules. */
const NEW_DAY = "2026-12-31";
const PUZZLE = puzzleFor(DAY);
const NOW = 1_000;
const PERFECT = Array<number>(VERSES_PER_DAY).fill(300);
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

  it.each([
    [DAY, 1500],
    ["2026-12-28", 1500],
    ["2026-12-29", 1000],
    ["2026-12-30", 1000],
    [NEW_DAY, 1100],
    ["practice-42", 1100],
  ])("gives five exact verses on %s %i points", (date, best) => {
    expect(scoreOf(pointsOf(play(...puzzleFor(date)), date))).toBe(best);
    expect(maxScore(scoringOf(date))).toBe(best);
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
  const { pointsFor } = scoringOf(NEW_DAY);
  const points = (answer: string, guess: string) =>
    pointsFor(verse(answer), verse(guess));

  it.each([
    ["the exact verse", "PSA.75:1", "PSA.75:1", 220],
    ["the verse beside it", "PSA.119:1", "PSA.119:2", 199],
    ["a nearby verse", "PSA.119:1", "PSA.119:10", 197],
    ["the far end of a long chapter", "PSA.119:1", "PSA.119:176", 191],
    ["the next chapter", "LUK.1:31", "LUK.2:1", 190],
    ["a nearby chapter of a short book", "ECC.3:11", "ECC.6:1", 187],
    ["a nearby chapter of a middling book", "PRO.15:22", "PRO.20:1", 182],
    ["a far chapter of a long book", "ISA.60:1", "ISA.23:1", 154],
    ["a chapter 5 psalms away", "PSA.1:1", "PSA.6:1", 189],
    ["a chapter 25 psalms away", "PSA.1:1", "PSA.26:1", 173],
    ["a chapter 100 psalms away", "PSA.1:1", "PSA.101:1", 153],
    ["the far end of the longest book", "PSA.1:1", "PSA.150:1", 152],
    ["the next gospel", "MAT.1:1", "MRK.1:1", 138],
    ["a gospel two books away", "MAT.1:1", "LUK.1:1", 130],
    ["a gospel three books away", "MAT.1:1", "JHN.1:1", 124],
    ["Acts, a section by itself", "JHN.3:16", "ACT.3:16", 78],
    ["Revelation, a section by itself", "REV.1:1", "JUD.1:1", 78],
    ["another section two books away", "JHN.3:16", "ROM.3:16", 70],
    ["a nearby book of another section", "LAM.3:22", "PRO.3:5", 57],
    ["a far book of the same testament", "LAM.3:22", "GEN.1:1", 39],
    ["the wrong testament, a page away", "MAT.1:1", "MAL.4:6", 0],
  ])("for %s", (_, answer, guess, expected) => {
    expect(points(answer, guess)).toBe(expected);
  });

  it("are always more for a guess that got more right", () => {
    const starts = CANON.map((bookId) => verse(`${bookId}.1:1`));
    const everyGuess = Object.entries(BOOK_CHAPTER_VERSE_COUNTS).flatMap(
      ([bookId, chapters]) =>
        chapters.flatMap((verses, index) =>
          [1, 2, verses].map((each) => ({
            bookId,
            chapter: index + 1,
            verse: each,
          }))
        )
    );
    const ranges: Record<string, [number, number]> = {};
    for (const answer of [...starts, verse("PSA.75:1"), verse("PSA.119:1")]) {
      for (const guess of everyGuess) {
        const miss = missOf(answer, guess);
        const kind =
          miss.by !== "books"
            ? miss.by
            : miss.section
              ? "section"
              : miss.sameTestament
                ? "testament"
                : "wrong testament";
        const each = pointsFor(answer, guess);
        const [low, high] = ranges[kind] ?? [each, each];
        ranges[kind] = [Math.min(low, each), Math.max(high, each)];
      }
    }
    // The ranges that the game's own help gives.
    expect(ranges).toEqual({
      nothing: [220, 220],
      verses: [191, 199],
      chapters: [152, 190],
      section: [105, 138],
      testament: [36, 78],
      "wrong testament": [0, 0],
    });
  });

  it("tell how much of a score was bonuses", () => {
    expect(bonusIn([220, 199, 55, 220, 0], scoringOf(NEW_DAY))).toBe(40);
    expect(bonusIn([199, 190, 60, 10, 0], scoringOf(NEW_DAY))).toBe(0);
  });
});

describe("points on December 30, 2026", () => {
  const points = (answer: string, guess: string) =>
    scoringOf("2026-12-30").pointsFor(verse(answer), verse(guess));

  it.each([
    ["the exact verse", "JHN.3:16", "JHN.3:16", 200],
    ["the verse beside it", "PSA.119:1", "PSA.119:2", 99],
    ["halfway through a long chapter", "PSA.119:1", "PSA.119:88", 95],
    ["the far end of a long chapter", "PSA.119:1", "PSA.119:176", 90],
    ["a nearby chapter of a long book", "PSA.75:1", "PSA.70:1", 88],
    ["a middling chapter of a long book", "ISA.60:1", "ISA.23:1", 71],
    ["the far end of a long book", "PSA.1:1", "PSA.150:1", 60],
    ["the next chapter of a short book", "HAG.1:5", "HAG.2:4", 87],
    ["the far end of a short book", "PHP.4:4", "PHP.1:1", 81],
    ["the next book, whichever chapter", "JHN.3:16", "LUK.3:16", 57],
    ["the far end of the testament", "MAT.1:1", "REV.1:1", 10],
    ["the wrong testament, a page away", "MAT.1:1", "MAL.4:6", 48],
    ["the wrong testament, far off", "JHN.3:16", "GEN.1:1", 0],
  ])("for %s", (_, answer, guess, expected) => {
    expect(points(answer, guess)).toBe(expected);
  });

  it("never fall below what each step cost before", () => {
    const before = scoringOf("2026-12-29").pointsFor;
    const now = scoringOf("2026-12-30").pointsFor;
    const guesses = Object.entries(BOOK_CHAPTER_VERSE_COUNTS).flatMap(
      ([bookId, chapters]) =>
        chapters.map((verses, index) => ({
          bookId,
          chapter: index + 1,
          verse: Math.ceil(verses / 2),
        }))
    );
    for (const answer of PUZZLE) {
      expect(
        guesses.filter((guess) => now(answer, guess) < before(answer, guess))
      ).toEqual([]);
    }
  });

  it("tell how much of a score was bonuses", () => {
    expect(bonusIn([200, 99, 55, 200, 0], scoringOf("2026-12-30"))).toBe(200);
    expect(bonusIn([99, 90, 60, 10, 0], scoringOf("2026-12-30"))).toBe(0);
  });
});

describe("points on December 29, 2026", () => {
  const points = (answer: string, guess: string) =>
    scoringOf("2026-12-29").pointsFor(verse(answer), verse(guess));

  it.each([
    ["the exact verse", "JHN.3:16", "JHN.3:16", 200],
    ["the verse beside it", "JHN.3:16", "JHN.3:17", 99],
    ["the right chapter, far off", "JHN.3:36", "JHN.3:1", 90],
    ["the next chapter, same verse", "JHN.3:16", "JHN.4:16", 87],
    ["the right book, far off", "JHN.3:16", "JHN.20:31", 60],
    ["the next book, whichever chapter", "JHN.3:16", "LUK.3:16", 55],
    ["two books away", "JHN.3:16", "MRK.1:1", 50],
    ["the right testament, far off", "JHN.3:16", "REV.1:1", 10],
    ["the wrong testament, a page away", "MAT.1:1", "MAL.4:6", 45],
    ["the wrong testament, far off", "JHN.3:16", "GEN.1:1", 0],
  ])("for %s", (_, answer, guess, expected) => {
    expect(points(answer, guess)).toBe(expected);
    // The same two verses are as far apart either way round.
    expect(points(guess, answer)).toBe(expected);
  });
});

describe("points up to December 28, 2026", () => {
  const points = (answer: string, guess: string) =>
    scoringOf("2026-12-28").pointsFor(verse(answer), verse(guess));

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

  it("tell how much of a score was bonuses", () => {
    expect(bonusIn([300, 190, 176, 300, 80], scoringOf(DAY))).toBe(200);
    expect(bonusIn([190, 180, 176, 140, 80], scoringOf(DAY))).toBe(0);
  });
});

describe("how far off a guess was", () => {
  it.each([
    ["MIC.6:8", { by: "nothing" }],
    ["MIC.6:5", { by: "verses", count: 3 }],
    ["MIC.4:8", { by: "chapters", count: 2 }],
    [
      "JON.2:9",
      {
        by: "books",
        count: 1,
        sameTestament: true,
        section: "minor-prophets",
      },
    ],
    [
      "PSA.40:10",
      { by: "books", count: 14, sameTestament: true, section: null },
    ],
    ["MAT.1:1", { by: "books", count: 7, sameTestament: false, section: null }],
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

  it("only count when scored by the day's own rules", () => {
    const by = (scoring: number | undefined, points: number[]) => ({
      points,
      completedAtMs: 1,
      ...(scoring && { scoring }),
    });
    const read = (date: string, result: object) =>
      parseGameResults({
        scoring: SCORING_VERSION,
        results: { [date]: result },
      })[date];
    const today = by(5, [220, 199, 55, 10, 0]);
    expect(read(NEW_DAY, today)).toEqual(today);
    const before = by(4, [200, 99, 55, 10, 0]);
    expect(read("2026-12-30", before)).toEqual(before);
    expect(read(NEW_DAY, before)).toBeUndefined();
    // Only an exact verse gets full marks, and then it has the bonus too.
    expect(read(NEW_DAY, by(5, [200, 0, 0, 0, 0]))).toBeUndefined();
    expect(read(NEW_DAY, by(undefined, [80, 30, 0, 0, 0]))).toBeUndefined();
    expect(read(NEW_DAY, by(5, [221, 0, 0, 0, 0]))).toBeUndefined();
    expect(read(DAY, by(3, [80, 30, 0, 0, 0]))).toBeUndefined();
  });

  it("carry along the days that other builds scored", () => {
    const day = (scoring: number) => ({
      points: [1, 2, 3, 4, 5],
      completedAtMs: 1,
      scoring,
    });
    const own = { [NEW_DAY]: day(5), "2027-01-01": day(5) };
    const kept = withOtherBuildsDays(
      {
        scoring: SCORING_VERSION,
        results: {
          // By an older build, which ours replaces, and by a newer one.
          [NEW_DAY]: day(4),
          "2027-01-01": day(6),
          "2027-01-02": day(6),
          "2027-01-03": day(4),
          "not a day": day(6),
          "2027-01-04": null,
        },
      },
      own
    );
    expect(kept).toEqual({
      [NEW_DAY]: day(5),
      "2027-01-01": day(6),
      "2027-01-02": day(6),
      "2027-01-03": day(4),
    });
    expect(withOtherBuildsDays(null, own)).toEqual(own);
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
    expect(
      pointsToEmoji([220, 191, 190, 152, 105, 78, 0], scoringOf(NEW_DAY))
    ).toBe("🌟200+20 🎯191 🔥190 🔥152 📖105 🙂78 🙈0");
    expect(
      pointsToEmoji([200, 90, 87, 60, 55, 10, 0], scoringOf("2026-12-30"))
    ).toBe("🌟100+100 🎯90 🔥87 🔥60 🤔55 😬10 🙈0");
    expect(pointsToEmoji([300, 180, 140, 80, 0], scoringOf(DAY))).toBe(
      "🌟200+100 🎯180 🔥140 🤔80 🙈0"
    );
  });
});
