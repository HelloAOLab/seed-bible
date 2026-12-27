import { BOOK_CHAPTER_VERSE_COUNTS } from "../bookChapterVerseCounts";
import { chapterLengths, versesBefore } from "./game";
import type { PuzzleVerse } from "./puzzle";

/**
 * The scoring of chapandverse.netlify.app, the game this one is modelled on.
 * Preview builds show it beside this game's own, to compare the two on the
 * same guesses.
 */
export const ORIGINAL_VERSE_POINTS: readonly number[] = [
  100, 100, 200, 250, 350,
];

const CANON = Object.keys(BOOK_CHAPTER_VERSE_COUNTS);

/** Points out of `worth`, by how many verses the guess is from the answer. */
export function originalPointsFor(
  answer: PuzzleVerse,
  guess: PuzzleVerse,
  worth: number
): number {
  const distance = Math.abs(versesBefore(answer) - versesBefore(guess));
  if (distance === 0) return worth;
  let closeness = Math.exp(-distance / 2200);
  if (guess.bookId === answer.bookId) {
    const bookLength = chapterLengths(answer.bookId).reduce((a, b) => a + b, 0);
    const reach = Math.max(40, bookLength / 8);
    closeness = Math.max(closeness, 0.6 + 0.4 * Math.exp(-distance / reach));
  } else if (CANON.indexOf(answer.bookId) >= CANON.indexOf("MAT")) {
    closeness = 0.85 * Math.exp(-distance / 1600);
  }
  return Math.round(worth * closeness);
}

/** What the original would have given for each verse guessed so far. */
export function originalPointsOf(
  guesses: readonly PuzzleVerse[],
  puzzle: readonly PuzzleVerse[]
): number[] {
  return guesses.map((guess, index) =>
    originalPointsFor(puzzle[index]!, guess, ORIGINAL_VERSE_POINTS[index]!)
  );
}
