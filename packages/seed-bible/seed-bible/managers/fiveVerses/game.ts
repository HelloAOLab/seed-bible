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

/** What each verse is worth, the harder ones more. */
export const VERSE_POINTS: readonly number[] = [100, 100, 200, 250, 350];

export const MAX_SCORE = VERSE_POINTS.reduce((total, each) => total + each, 0);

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
  /** One per verse. All of `VERSE_POINTS` only for the exact verse. */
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
function versesBefore({ bookId, chapter, verse }: PuzzleVerse): number {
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

/**
 * Points for a guess, by how many verses it is from the answer. The right book
 * always keeps at least 60%, falling off in step with the book's length, so a
 * miss within Psalms isn't punished for how long Psalms is. Between books, a
 * miss in the New Testament costs more, since its books are short and close
 * together. Anything but the exact verse falls at least a point short.
 */
export function pointsFor(
  answer: PuzzleVerse,
  guess: PuzzleVerse,
  worth: number
): number {
  const distance = Math.abs(versesBefore(answer) - versesBefore(guess));
  if (distance === 0) return worth;
  const book = CANON.indexOf(answer.bookId);
  let closeness = Math.exp(-distance / 2200);
  if (guess.bookId === answer.bookId) {
    const reach = Math.max(40, BOOK_LENGTHS[book]! / 8);
    closeness = Math.max(closeness, 0.6 + 0.4 * Math.exp(-distance / reach));
  } else if (book >= FIRST_NEW_TESTAMENT) {
    closeness = 0.85 * Math.exp(-distance / 1600);
  }
  return Math.min(worth - 1, Math.round(worth * closeness));
}

/** A verse's points out of 100; only the exact verse gets all of them. */
export function percentOf(points: number, index: number): number {
  const worth = VERSE_POINTS[index]!;
  return points >= worth
    ? 100
    : Math.min(99, Math.round((points / worth) * 100));
}

/** How a guess missed, by the largest part that was wrong. */
export type Miss =
  | { by: "nothing" }
  | { by: "verses" | "chapters" | "books"; count: number };

export function missOf(answer: PuzzleVerse, guess: PuzzleVerse): Miss {
  if (guess.bookId !== answer.bookId) {
    return {
      by: "books",
      count: Math.abs(
        CANON.indexOf(guess.bookId) - CANON.indexOf(answer.bookId)
      ),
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
    pointsFor(puzzle[index]!, guess, VERSE_POINTS[index]!)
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
 * Whether a day was finished while it was still that day somewhere on earth,
 * rather than caught up on later. Asked of the whole earth, not this device's
 * time zone, so that friends far apart agree on who played.
 */
export function playedOnTheDay(date: string, result: GameResult): boolean {
  const sinceUtcMidnight = result.completedAtMs - Date.parse(date);
  return (
    sinceUtcMidnight >= -14 * HOUR_MS && sinceUtcMidnight < (24 + 12) * HOUR_MS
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
  const saved = (data as { results?: unknown } | null)?.results;
  if (!saved || typeof saved !== "object") return {};
  const results: GameResults = {};
  for (const [date, value] of Object.entries(saved)) {
    const { points, completedAtMs } = (value ?? {}) as Partial<GameResult>;
    if (
      parseGameDate(date) &&
      Array.isArray(points) &&
      points.length === VERSES_PER_DAY &&
      points.every(
        (each, index) =>
          Number.isInteger(each) && each >= 0 && each <= VERSE_POINTS[index]!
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

/** From a bullseye down, by the lowest percentage each stands for. */
const EMOJI: readonly [number, string][] = [
  [100, "🌟"],
  [90, "🎯"],
  [75, "🔥"],
  [50, "🙂"],
  [25, "🤔"],
  [10, "😬"],
  [0, "🙈"],
];

export function emojiFor(percent: number): string {
  return EMOJI.find(([lowest]) => percent >= lowest)![1];
}

/** The result as a line of text, for pasting into a message. */
export function pointsToEmoji(points: readonly number[]): string {
  return points
    .map((each, index) => {
      const percent = percentOf(each, index);
      return `${emojiFor(percent)}${percent}`;
    })
    .join(" ");
}
