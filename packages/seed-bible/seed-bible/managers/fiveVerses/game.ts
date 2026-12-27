import type { CivilDate } from "../civilDate";
import { BOOK_CHAPTER_VERSE_COUNTS } from "../bookChapterVerseCounts";
import { addCivilDays, civilDateInZone, civilDateToISO } from "../civilDate";
import {
  puzzleForDate,
  puzzleForPractice,
  VERSES_PER_DAY,
  type PuzzleVerse,
} from "./puzzle";

/** The parts of a guess, in the order they're picked. */
export const STEPS = ["book", "chapter", "verse"] as const;
export type Step = (typeof STEPS)[number];

/** What the exact verse is worth, the same for all five. */
export const VERSE_POINTS = 200;

export const MAX_SCORE = VERSE_POINTS * VERSES_PER_DAY;

/**
 * Saved beside results. Raise it with any change to the scoring or to verses
 * already played: results from other rules can't be compared, so they're
 * left out.
 */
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
  /** One per verse, `VERSE_POINTS` for the exact one. See {@link pointsFor}. */
  points: number[];
  completedAtMs: number;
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

const isNewTestament = (bookId: string) =>
  CANON.indexOf(bookId) >= FIRST_NEW_TESTAMENT;

/** How many verses each chapter of a book has. Empty for an unknown book. */
export function chapterLengths(bookId: string): readonly number[] {
  return BOOK_CHAPTER_VERSE_COUNTS[bookId] ?? [];
}

const sum = (numbers: readonly number[]) =>
  numbers.reduce((total, each) => total + each, 0);

const BOOK_LENGTHS = CANON.map((bookId) => sum(chapterLengths(bookId)));
const BIBLE_LENGTH = sum(BOOK_LENGTHS);

/** Where the Bible's books fall along its whole length, each from 0 to 1. */
export const BOOK_SPANS: readonly { bookId: string; share: number }[] =
  CANON.map((bookId, index) => ({
    bookId,
    share: BOOK_LENGTHS[index]! / BIBLE_LENGTH,
  }));

/** How many verses come before one, counting from Genesis 1:1. */
export function versesBefore({ bookId, chapter, verse }: PuzzleVerse): number {
  return (
    sum(BOOK_LENGTHS.slice(0, CANON.indexOf(bookId))) +
    sum(chapterLengths(bookId).slice(0, chapter - 1)) +
    verse -
    1
  );
}

/** How far through the Bible a verse is, from 0 to 1. */
export function placeInBible(verse: PuzzleVerse): number {
  return versesBefore(verse) / BIBLE_LENGTH;
}

/** How a guess missed, by the largest part that was wrong. */
export type Miss =
  | { by: "nothing" }
  | { by: "verses" | "chapters"; count: number }
  | { by: "book"; section: SectionId }
  | { by: "section" }
  | { by: "testament" };

export function missOf(answer: PuzzleVerse, guess: PuzzleVerse): Miss {
  if (guess.bookId !== answer.bookId) {
    const section = sectionOf(answer.bookId);
    if (sectionOf(guess.bookId) === section) return { by: "book", section };
    return isNewTestament(guess.bookId) === isNewTestament(answer.bookId)
      ? { by: "section" }
      : { by: "testament" };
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

/** The least a guess in the right book gets. */
const BOOK_POINTS = 140;
/** The least a guess in the right chapter gets. */
const CHAPTER_POINTS = 180;

/**
 * Points for a guess, by the smallest part of the Bible it got right. The
 * ranges don't overlap, so a guess in the right chapter always beats one that
 * isn't, and {@link hitsIn} can tell from points alone what was right.
 */
export function pointsFor(answer: PuzzleVerse, guess: PuzzleVerse): number {
  const miss = missOf(answer, guess);
  switch (miss.by) {
    case "nothing":
      return VERSE_POINTS;
    case "verses":
      return Math.max(CHAPTER_POINTS, 191 - miss.count);
    case "chapters":
      return Math.max(BOOK_POINTS, CHAPTER_POINTS - 4 * miss.count);
    case "book":
      return 80;
    case "section":
      return 30;
    case "testament":
      return 0;
  }
}

/** How many of a day's guesses had the right book, chapter and verse. */
export function hitsIn(points: readonly number[]) {
  const atLeast = (least: number) =>
    points.filter((each) => each >= least).length;
  return {
    books: atLeast(BOOK_POINTS),
    chapters: atLeast(CHAPTER_POINTS),
    verses: atLeast(VERSE_POINTS),
  };
}

/** A verse's points out of 100. */
export function percentOf(points: number): number {
  return Math.round((points / VERSE_POINTS) * 100);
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
export function pointsOf(
  progress: GameProgress,
  puzzle: readonly PuzzleVerse[]
): number[] {
  return progress.guesses.map((guess, index) =>
    pointsFor(puzzle[index]!, guess)
  );
}

export function scoreOf(points: readonly number[]): number {
  return sum(points);
}

/** "December 26", in the reader's language. */
export function formatGameDate(date: string, language: string): string {
  const parsed = parseGameDate(date);
  return parsed
    ? new Intl.DateTimeFormat(language, {
        month: "long",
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
    const { points, completedAtMs } = (value ?? {}) as Partial<GameResult>;
    if (
      parseGameDate(date) &&
      Array.isArray(points) &&
      points.length === VERSES_PER_DAY &&
      points.every(
        (each) => Number.isInteger(each) && each >= 0 && each <= VERSE_POINTS
      ) &&
      typeof completedAtMs === "number" &&
      Number.isFinite(completedAtMs)
    ) {
      results[date] = { points, completedAtMs };
    }
  }
  return results;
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

/** One for each thing a guess can get right, by the least percentage it gets. */
const EMOJI: readonly [number, string][] = [
  [100, "🌟"],
  [90, "🎯"],
  [70, "🔥"],
  [40, "🤔"],
  [15, "😬"],
  [0, "🙈"],
];

export function emojiFor(percent: number): string {
  return EMOJI.find(([lowest]) => percent >= lowest)![1];
}

/** The result as a line of text, for pasting into a message. */
export function pointsToEmoji(points: readonly number[]): string {
  return points
    .map((each) => {
      const percent = percentOf(each);
      return `${emojiFor(percent)}${percent}`;
    })
    .join(" ");
}
