import type { CivilDate } from "../civilDate";
import { BOOK_CHAPTER_VERSE_COUNTS } from "../bookChapterVerseCounts";
import { addCivilDays, civilDateInZone, civilDateToISO } from "../civilDate";
import {
  puzzleForDate,
  puzzleForPractice,
  VERSES_PER_DAY,
  type PuzzleVerse,
} from "./puzzle";

/**
 * One set of rules for the points. A day keeps the rules it was played by, so
 * that everyone's scores for it match.
 */
export interface Scoring {
  /** Saved with each result, except by the first rules, from before it was. */
  version: 2 | 3 | 4 | 5;
  /** The most a verse gets for being close, and what its points read out of. */
  closeness: number;
  /** What the exact verse gets on top, shown apart from the rest. */
  bonus: number;
  pointsFor: (answer: PuzzleVerse, guess: PuzzleVerse) => number;
  /** The fewest points for a guess in the right chapter, right book and so on. */
  emoji: readonly (readonly [number, string])[];
}

/** An exact verse's points, with its bonus. */
export const exactPoints = (scoring: Scoring) =>
  scoring.closeness + scoring.bonus;

/** What a day's score is shown out of. Bonuses can take it past this. */
export const fullScore = (scoring: Scoring) =>
  scoring.closeness * VERSES_PER_DAY;

/** The best a day can go, with the bonus for every verse. */
export const maxScore = (scoring: Scoring) =>
  exactPoints(scoring) * VERSES_PER_DAY;

/** The version of the whole saved record, whichever rules its days used. */
export const SCORING_VERSION = 2;

/** One day's game as far as it has been played: a guess for each verse. */
export interface GameProgress {
  guesses: PuzzleVerse[];
  completedAtMs?: number;
}

/**
 * A finished day, as saved to the account and shown to friends. Holds the
 * points for each verse and nothing about which verses they were, so it can be
 * shown to someone who hasn't played yet.
 */
export interface GameResult {
  /** One per verse, by the rules of {@link scoringOf} the day. */
  points: number[];
  completedAtMs: number;
  /** The rules' version, left out for the first ones. */
  scoring?: number;
}

/** Finished days by `YYYY-MM-DD`. */
export type GameResults = Record<string, GameResult>;

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

const PRACTICE_PATTERN = /^practice-(\d{1,10})$/;

/**
 * A new round of practice, named in place of a day. Practice is for its own
 * sake: it isn't saved, and nobody else sees it.
 */
export function newPracticeGame(): string {
  return `practice-${Math.floor(Math.random() * 1e9)}`;
}

export function isPracticeGame(date: string): boolean {
  return PRACTICE_PATTERN.test(date);
}

/** The first day with verses; older dates in a link aren't a game. */
export const FIRST_GAME_DATE = "2026-12-01";

/** `text` as a calendar date, or null when it isn't one. */
export function parseGameDate(text: string): CivilDate | null {
  const match = DATE_PATTERN.exec(text);
  if (!match) return null;
  const date = {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  };
  // Rolls "2026-02-31" over to March, which then no longer matches.
  return civilDateToISO(addCivilDays(date, 0)) === text ? date : null;
}

export function gameDateToday(nowMs: number = Date.now()): string {
  return civilDateToISO(civilDateInZone(nowMs));
}

export function shiftGameDate(date: string, days: number): string {
  const parsed = parseGameDate(date);
  return parsed ? civilDateToISO(addCivilDays(parsed, days)) : date;
}

/**
 * The game a link opens: a day, or a round of practice. Anything that isn't
 * a day with verses opens today's.
 * Tomorrow counts, since it has already started for a friend further east.
 */
export function resolveGameDate(requested: string, today: string): string {
  if (isPracticeGame(requested)) return requested;
  return parseGameDate(requested) &&
    requested >= FIRST_GAME_DATE &&
    requested <= shiftGameDate(today, 1)
    ? requested
    : today;
}

/** The verses of a day or a round of practice. */
export function puzzleFor(date: string): PuzzleVerse[] {
  const practice = PRACTICE_PATTERN.exec(date);
  if (practice) return puzzleForPractice(Number(practice[1]));
  const parsed = parseGameDate(date);
  return parsed ? puzzleForDate(parsed) : [];
}

const CANON = Object.keys(BOOK_CHAPTER_VERSE_COUNTS);
const FIRST_NEW_TESTAMENT = CANON.indexOf("MAT");

/** The Bible's sections, by the book each starts with. */
export const SECTIONS = [
  { id: "law", from: "GEN" },
  { id: "history", from: "JOS" },
  { id: "wisdom", from: "JOB" },
  { id: "major-prophets", from: "ISA" },
  { id: "minor-prophets", from: "HOS" },
  { id: "gospels", from: "MAT" },
  { id: "acts", from: "ACT" },
  { id: "pauls-letters", from: "ROM" },
  { id: "other-letters", from: "HEB" },
  { id: "revelation", from: "REV" },
] as const;
export type SectionId = (typeof SECTIONS)[number]["id"];

/** Whichever of `groups` a book falls in. */
export function groupOf<T extends { from: string }>(
  groups: readonly T[],
  bookId: string
): T {
  const index = CANON.indexOf(bookId);
  return groups.filter(({ from }) => CANON.indexOf(from) <= index).at(-1)!;
}

export const sectionOf = (bookId: string): SectionId =>
  groupOf(SECTIONS, bookId).id;

export const isNewTestament = (bookId: string) =>
  CANON.indexOf(bookId) >= FIRST_NEW_TESTAMENT;

/** How many verses each chapter of a book has. Empty for an unknown book. */
export function chapterLengths(bookId: string): readonly number[] {
  return BOOK_CHAPTER_VERSE_COUNTS[bookId] ?? [];
}

const sum = (numbers: readonly number[]) =>
  numbers.reduce((total, each) => total + each, 0);

const BOOK_LENGTHS = CANON.map((bookId) => sum(chapterLengths(bookId)));

/** How many verses come before one, counting from Genesis 1:1. */
export function versesBefore({ bookId, chapter, verse }: PuzzleVerse): number {
  return (
    sum(BOOK_LENGTHS.slice(0, CANON.indexOf(bookId))) +
    sum(chapterLengths(bookId).slice(0, chapter - 1)) +
    verse -
    1
  );
}

/** How a guess missed, by the largest part that was wrong. */
export type Miss =
  | { by: "nothing" }
  | { by: "verses" | "chapters"; count: number }
  | {
      by: "books";
      count: number;
      sameTestament: boolean;
      /** The section both books are in, if they share one. */
      section: SectionId | null;
    };

export function missOf(answer: PuzzleVerse, guess: PuzzleVerse): Miss {
  if (guess.bookId !== answer.bookId) {
    const section = sectionOf(answer.bookId);
    return {
      by: "books",
      count: Math.abs(
        CANON.indexOf(guess.bookId) - CANON.indexOf(answer.bookId)
      ),
      sameTestament:
        isNewTestament(guess.bookId) === isNewTestament(answer.bookId),
      section: sectionOf(guess.bookId) === section ? section : null,
    };
  }
  if (guess.chapter !== answer.chapter) {
    return {
      by: "chapters",
      count: Math.abs(guess.chapter - answer.chapter),
    };
  }
  return guess.verse === answer.verse
    ? { by: "nothing" }
    : { by: "verses", count: Math.abs(guess.verse - answer.verse) };
}

/** The bonus up to December 30, 2026. */
const FIRST_BONUS = 100;

/** The rules up to December 28, 2026, out of 200, by the Bible's sections. */
const FIRST_SCORING: Scoring = {
  version: 2,
  closeness: 200,
  bonus: FIRST_BONUS,
  pointsFor: (answer, guess) => {
    const miss = missOf(answer, guess);
    switch (miss.by) {
      case "nothing":
        return 200 + FIRST_BONUS;
      case "verses":
        return Math.max(180, 191 - miss.count);
      case "chapters":
        return Math.max(140, 180 - 4 * miss.count);
      case "books":
        if (miss.section) return 80;
        return miss.sameTestament ? 30 : 0;
    }
  },
  emoji: [
    [300, "🌟"],
    [180, "🎯"],
    [140, "🔥"],
    [80, "🤔"],
    [30, "😬"],
    [0, "🙈"],
  ],
};

/** What each part of a guess is worth when it's right. */
export const PART_POINTS = {
  testament: 10,
  book: 50,
  chapter: 30,
  verse: 10,
} as const;

type Closeness = Exclude<keyof typeof PART_POINTS, "testament">;

/** How many steps away a book, chapter or verse is worth nothing. */
type ReachOf = (part: Closeness, answer: PuzzleVerse) => number;

/** The reach on December 29, 2026, whatever the answer. */
const FIXED_REACH = 10;

/** What each step away cost on December 29, 2026. */
export const stepCost = (part: Closeness) => PART_POINTS[part] / FIXED_REACH;

/**
 * Points for each part of a guess, by how near it is. A chapter only counts in
 * the right book, and a verse only in the right chapter, so a guess that got
 * more right always beats one that got less.
 */
function scoringByCloseness(version: 3 | 4, reachOf: ReachOf): Scoring {
  const { testament, book, chapter, verse } = PART_POINTS;
  return {
    version,
    closeness: testament + book + chapter + verse,
    bonus: FIRST_BONUS,
    pointsFor: (answer, guess) => {
      const partPoints = (part: Closeness, stepsAway: number) => {
        const reach = reachOf(part, answer);
        // Rounded down, so that only the right one gets every point.
        return Math.floor(
          (PART_POINTS[part] * Math.max(0, reach - stepsAway)) / reach
        );
      };
      const miss = missOf(answer, guess);
      switch (miss.by) {
        case "nothing":
          return testament + book + chapter + verse + FIRST_BONUS;
        case "verses":
          return testament + book + chapter + partPoints("verse", miss.count);
        case "chapters":
          return testament + book + partPoints("chapter", miss.count);
        case "books":
          return (
            (miss.sameTestament ? testament : 0) +
            partPoints("book", miss.count)
          );
      }
    },
    emoji: [
      [200, "🌟"],
      [90, "🎯"],
      [60, "🔥"],
      [30, "🤔"],
      [1, "😬"],
      [0, "🙈"],
    ],
  };
}

const FIXED_STEP_SCORING = scoringByCloseness(3, () => FIXED_REACH);

/** The most steps anyone could be from `position`, counted from 1. */
const farthest = (position: number, count: number) =>
  Math.max(position - 1, count - position);

/**
 * The rules on December 30, 2026.
 * Measures each part against the farthest it could have been from the answer:
 * a book within its testament, a chapter within its book, and a verse within
 * its chapter. Short books and chapters keep the fixed reach, since there the
 * next chapter along can also be the farthest.
 */
const PERCENTAGE_SCORING = scoringByCloseness(4, (part, answer) => {
  const chapters = BOOK_CHAPTER_VERSE_COUNTS[answer.bookId]!;
  switch (part) {
    case "book": {
      const testament = CANON.filter(
        (bookId) => isNewTestament(bookId) === isNewTestament(answer.bookId)
      );
      return farthest(testament.indexOf(answer.bookId) + 1, testament.length);
    }
    case "chapter":
      return Math.max(FIXED_REACH, farthest(answer.chapter, chapters.length));
    case "verse":
      return Math.max(
        FIXED_REACH,
        farthest(answer.verse, chapters[answer.chapter - 1]!)
      );
  }
});

/**
 * Points for the most a guess got right, more the nearer it was. The ranges
 * don't meet, so one that got more right always beats one that got less.
 * The first steps away cost the most, except among verses. Acts and Revelation
 * are each the only book of their section, so no other book shares it.
 */
const CURRENT_SCORING: Scoring = {
  version: 5,
  closeness: 200,
  bonus: 20,
  pointsFor: (answer, guess) => {
    const miss = missOf(answer, guess);
    switch (miss.by) {
      case "nothing":
        return 200 + 20;
      case "verses":
        // Full marks are only for the exact verse.
        return Math.min(199, Math.round(190 + 10 / (1 + miss.count / 20)));
      case "chapters": {
        // A step means less in a book with many chapters.
        const chapters = chapterLengths(answer.bookId).length;
        const spread = Math.max(10, (chapters - 1) / 5);
        return Math.round(150 + 40 / (1 + (miss.count / spread) ** 2));
      }
      case "books":
        return miss.sameTestament
          ? Math.round(30 + 240 / (4 + miss.count) + (miss.section ? 60 : 0))
          : 0;
    }
  },
  emoji: [
    [220, "🌟"],
    [191, "🎯"],
    [150, "🔥"],
    [90, "📖"],
    [1, "🙂"],
    [0, "🙈"],
  ],
};

/** The rules for a day, or for a round of practice. */
export function scoringOf(date: string): Scoring {
  if (isPracticeGame(date) || date >= "2026-12-31") return CURRENT_SCORING;
  if (date === "2026-12-30") return PERCENTAGE_SCORING;
  return date === "2026-12-29" ? FIXED_STEP_SCORING : FIRST_SCORING;
}

/** A finished day, marked with the rules it was scored by. */
export function resultOf(
  date: string,
  progress: GameProgress & { completedAtMs: number }
): GameResult {
  const { version } = scoringOf(date);
  return {
    points: pointsOf(progress, date),
    completedAtMs: progress.completedAtMs,
    ...(version === 2 ? {} : { scoring: version }),
  };
}

/** Whether the verse exists, going by the usual chapters and verses. */
export function isRealVerse(guess: PuzzleVerse): boolean {
  const verses = chapterLengths(guess.bookId)[guess.chapter - 1] ?? 0;
  return (
    Number.isInteger(guess.verse) && guess.verse >= 1 && guess.verse <= verses
  );
}

/**
 * `progress` with a guess at the next verse. Returned as it was when the day
 * is finished or there is no such verse.
 */
export function applyGuess(
  progress: GameProgress,
  guess: PuzzleVerse,
  nowMs: number
): GameProgress {
  if (progress.guesses.length >= VERSES_PER_DAY || !isRealVerse(guess)) {
    return progress;
  }
  const guesses = [...progress.guesses, guess];
  return guesses.length === VERSES_PER_DAY
    ? { guesses, completedAtMs: nowMs }
    : { guesses };
}

/** The points of every verse guessed so far. */
export function pointsOf(progress: GameProgress, date: string): number[] {
  const puzzle = puzzleFor(date);
  const { pointsFor } = scoringOf(date);
  return progress.guesses.map((guess, index) =>
    pointsFor(puzzle[index]!, guess)
  );
}

export function scoreOf(points: readonly number[]): number {
  return sum(points);
}

/** The part of a score, or of one verse's points, that is bonuses. */
export function bonusIn(points: readonly number[], scoring: Scoring): number {
  const exact = exactPoints(scoring);
  return points.filter((each) => each === exact).length * scoring.bonus;
}

/** "December 26", in the reader's language. */
export function formatGameDate(
  date: string,
  language: string,
  month: "long" | "short" = "long"
): string {
  const parsed = parseGameDate(date);
  return parsed
    ? new Intl.DateTimeFormat(language, {
        month,
        day: "numeric",
      }).format(new Date(parsed.year, parsed.month - 1, parsed.day))
    : date;
}

const HOUR_MS = 60 * 60 * 1000;

/**
 * When a day is over everywhere on earth: noon UTC on the next one. The winner
 * is only named then, the same moment for friends in any time zone.
 */
export function dayClosesAt(date: string): number {
  return Date.parse(date) + (24 + 12) * HOUR_MS;
}

/**
 * Whether a day was finished while it was still that day somewhere on earth,
 * rather than caught up on later. Asked of the whole earth, not this device's
 * time zone, so that friends far apart agree on who played.
 */
export function playedOnTheDay(date: string, result: GameResult): boolean {
  return (
    result.completedAtMs >= Date.parse(date) - 14 * HOUR_MS &&
    result.completedAtMs < dayClosesAt(date)
  );
}

/**
 * Days in a row played on the day itself, up to today, or up to yesterday
 * while today's is still to play.
 */
export function currentStreak(results: GameResults, today: string): number {
  const counts = (date: string) => {
    const result = results[date];
    return !!result && playedOnTheDay(date, result);
  };
  let date = counts(today) ? today : shiftGameDate(today, -1);
  let streak = 0;
  while (counts(date)) {
    streak++;
    date = shiftGameDate(date, -1);
  }
  return streak;
}

/**
 * Finished days out of a saved record. Someone else wrote a friend's, so each
 * day that doesn't look like a result is dropped.
 */
export function parseGameResults(data: unknown): GameResults {
  const { scoring, results: saved } = (data ?? {}) as {
    scoring?: unknown;
    results?: unknown;
  };
  if (scoring !== SCORING_VERSION || !saved || typeof saved !== "object") {
    return {};
  }
  const results: GameResults = {};
  for (const [date, value] of Object.entries(saved)) {
    const {
      points,
      completedAtMs,
      scoring: version = 2,
    } = (value ?? {}) as Partial<GameResult>;
    const rules = scoringOf(date);
    const exact = exactPoints(rules);
    // Before there was a bonus, an exact verse was saved with full marks alone.
    // Nothing else gets them.
    const isExact = (each: number) =>
      each === exact || (version === 2 && each === rules.closeness);
    if (
      parseGameDate(date) &&
      // An older build scores every day by its own rules.
      version === rules.version &&
      Array.isArray(points) &&
      points.length === VERSES_PER_DAY &&
      points.every(
        (each) =>
          isExact(each) ||
          (Number.isInteger(each) && each >= 0 && each < rules.closeness)
      ) &&
      typeof completedAtMs === "number" &&
      Number.isFinite(completedAtMs)
    ) {
      results[date] = {
        points: points.map((each) => (isExact(each) ? exact : each)),
        completedAtMs,
        ...(version === 2 ? {} : { scoring: version }),
      };
    }
  }
  return results;
}

/**
 * `results` with the days that `saved` holds but {@link parseGameResults} drops
 * for being scored by other rules, so that saving never erases them. A day by
 * newer rules also takes the place of this build's own score for it.
 */
export function withOtherBuildsDays(
  saved: unknown,
  results: GameResults
): GameResults {
  const record = (saved ?? {}) as { scoring?: unknown; results?: unknown };
  if (
    record.scoring !== SCORING_VERSION ||
    !record.results ||
    typeof record.results !== "object"
  ) {
    return results;
  }
  const kept = { ...results };
  for (const [date, value] of Object.entries(record.results)) {
    const { scoring = 2 } = (value ?? {}) as Partial<GameResult>;
    const own = scoringOf(date).version;
    if (
      value &&
      parseGameDate(date) &&
      Number.isInteger(scoring) &&
      (scoring > own || (scoring !== own && !results[date]))
    ) {
      kept[date] = value;
    }
  }
  return kept;
}

/** Both sets of days; one played on two devices keeps the earlier finish. */
export function mergeGameResults(
  first: GameResults,
  second: GameResults
): GameResults {
  const merged = { ...first };
  for (const [date, result] of Object.entries(second)) {
    const existing = merged[date];
    if (!existing || result.completedAtMs < existing.completedAtMs) {
      merged[date] = result;
    }
  }
  return merged;
}

export function emojiFor(points: number, scoring: Scoring): string {
  return scoring.emoji.find(([fewest]) => points >= fewest)![1];
}

/** The result as a line of text, for pasting into a message. */
export function pointsToEmoji(
  points: readonly number[],
  scoring: Scoring
): string {
  return points
    .map((each) => {
      const emoji = emojiFor(each, scoring);
      return each === exactPoints(scoring)
        ? `${emoji}${scoring.closeness}+${scoring.bonus}`
        : `${emoji}${each}`;
    })
    .join(" ");
}
