import type { CivilDate } from "../civilDate";
import { addCivilDays, civilDateInZone, civilDateToISO } from "../civilDate";
import {
  puzzleForDate,
  puzzleForPractice,
  VERSES_PER_DAY,
  type PuzzleVerse,
} from "./puzzle";

/** The three things to find for each verse, in the order they're asked. */
export const STEPS = ["book", "chapter", "verse"] as const;
export type Step = (typeof STEPS)[number];

/** Guesses allowed at each step before the answer is shown. */
export const TRIES_PER_STEP = 3;

/** Points for getting a step on the first, second and third try. */
const STEP_POINTS: Record<Step, readonly number[]> = {
  book: [50, 30, 15],
  chapter: [30, 20, 10],
  verse: [20, 12, 6],
};

export const MAX_ROUND_SCORE = STEPS.reduce(
  (total, step) => total + STEP_POINTS[step][0]!,
  0
);
export const MAX_SCORE = VERSES_PER_DAY * MAX_ROUND_SCORE;

/** What someone has guessed for one verse, oldest guess first. */
export interface Round {
  book: string[];
  chapter: number[];
  verse: number[];
}

/** One day's game as far as it has been played. */
export interface GameProgress {
  rounds: Round[];
  completedAtMs?: number;
}

/**
 * A finished day, as saved to the account and shown to friends. Holds how many
 * tries each step took and nothing about which verses they were, so it can be
 * shown to someone who hasn't played yet.
 */
export interface GameResult {
  /** One per verse: a digit per step, the tries it took, or 0 for a miss. */
  marks: string[];
  completedAtMs: number;
}

/** Finished days by `YYYY-MM-DD`. */
export type GameResults = Record<string, GameResult>;

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MARK_PATTERN = new RegExp(`^[0-${TRIES_PER_STEP}]{${STEPS.length}}$`);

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

function answerFor(answer: PuzzleVerse, step: Step): string | number {
  return step === "book" ? answer.bookId : answer[step];
}

function guessesFor(
  round: Round | undefined,
  step: Step
): readonly (string | number)[] {
  return round?.[step] ?? [];
}

/** Tries a step took: 1-3, 0 for a miss, or null while it's still open. */
export function stepMark(
  round: Round | undefined,
  answer: PuzzleVerse,
  step: Step
): number | null {
  const guesses = guessesFor(round, step);
  const found = guesses.indexOf(answerFor(answer, step));
  if (found >= 0) return found + 1;
  return guesses.length >= TRIES_PER_STEP ? 0 : null;
}

/** The step a verse is on, or null once all three are settled. */
export function currentStep(
  round: Round | undefined,
  answer: PuzzleVerse
): Step | null {
  return STEPS.find((step) => stepMark(round, answer, step) === null) ?? null;
}

/** How many of the day's verses are finished. */
export function finishedRounds(
  progress: GameProgress,
  puzzle: readonly PuzzleVerse[]
): number {
  const open = puzzle.findIndex(
    (answer, index) => currentStep(progress.rounds[index], answer) !== null
  );
  return open === -1 ? puzzle.length : open;
}

/**
 * `progress` with one more guess at the verse being played. Returned as it was
 * when the day is finished or the guess repeats an earlier one.
 */
export function applyGuess(
  progress: GameProgress,
  puzzle: readonly PuzzleVerse[],
  guess: string | number,
  nowMs: number
): GameProgress {
  const index = finishedRounds(progress, puzzle);
  const answer = puzzle[index];
  if (!answer) return progress;
  const round = progress.rounds[index] ?? { book: [], chapter: [], verse: [] };
  const step = currentStep(round, answer)!;
  if (
    typeof guess !== typeof answerFor(answer, step) ||
    guessesFor(round, step).includes(guess)
  ) {
    return progress;
  }
  const rounds = [...progress.rounds];
  rounds[index] = { ...round, [step]: [...round[step], guess] };
  const next: GameProgress = { ...progress, rounds };
  return finishedRounds(next, puzzle) === puzzle.length
    ? { ...next, completedAtMs: nowMs }
    : next;
}

/** The marks of every verse finished so far. */
export function marksOf(
  progress: GameProgress,
  puzzle: readonly PuzzleVerse[]
): string[] {
  return puzzle
    .slice(0, finishedRounds(progress, puzzle))
    .map((answer, index) =>
      STEPS.map((step) => stepMark(progress.rounds[index], answer, step)).join(
        ""
      )
    );
}

export function scoreOfMark(mark: string): number {
  return STEPS.reduce(
    (total, step, index) =>
      total + (STEP_POINTS[step][Number(mark[index]) - 1] ?? 0),
    0
  );
}

export function scoreOf(marks: readonly string[]): number {
  return marks.reduce((total, mark) => total + scoreOfMark(mark), 0);
}

/**
 * What is still possible after `guesses`, given they were wrong: exclusive
 * bounds as positions in whatever order the choices are listed.
 */
export function remainingRange(
  guesses: readonly number[],
  answer: number
): { after: number; before: number } {
  let after = -Infinity;
  let before = Infinity;
  for (const guess of guesses) {
    if (guess < answer) after = Math.max(after, guess);
    if (guess > answer) before = Math.min(before, guess);
  }
  return { after, before };
}

/** Whether a day was finished on that day, rather than caught up on later. */
function playedOnTheDay(date: string, result: GameResult): boolean {
  return gameDateToday(result.completedAtMs) === date;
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
    const { marks, completedAtMs } = (value ?? {}) as Partial<GameResult>;
    if (
      parseGameDate(date) &&
      Array.isArray(marks) &&
      marks.length === VERSES_PER_DAY &&
      marks.every(
        (mark) => typeof mark === "string" && MARK_PATTERN.test(mark)
      ) &&
      typeof completedAtMs === "number" &&
      Number.isFinite(completedAtMs)
    ) {
      results[date] = { marks, completedAtMs };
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

const MARK_EMOJI = ["⬛", "🟩", "🟨", "🟧"];

/** The result as rows of coloured squares, for pasting into a message. */
export function marksToEmoji(marks: readonly string[]): string {
  return marks
    .map((mark) => [...mark].map((tries) => MARK_EMOJI[Number(tries)]).join(""))
    .join("\n");
}
