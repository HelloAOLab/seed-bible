import { BOOKS, CHAPTER_VERSE_COUNTS } from "@bible-atlas/bible-core/books";

/** Per-chapter verse bounds keyed by USFM book ID. */
export const BOOK_CHAPTER_VERSE_COUNTS: Readonly<
  Record<string, readonly number[]>
> = Object.fromEntries(
  BOOKS.map((book) => [book.usfm, CHAPTER_VERSE_COUNTS[book.osis]!])
);

/** Number of chapters in a book, or undefined when unknown. */
export function getBookChapterCount(bookId: string): number | undefined {
  return BOOK_CHAPTER_VERSE_COUNTS[bookId]?.length;
}

/**
 * Highest verse number in a 1-based chapter, or undefined when unknown.
 * This is an upper bound for scanning, not necessarily the verse count —
 * a chapter that skips or combines verse numbers has fewer actual verses
 * than this value.
 */
export function getChapterVerseCount(
  bookId: string,
  chapter: number
): number | undefined {
  const chapters = BOOK_CHAPTER_VERSE_COUNTS[bookId];
  if (!chapters || chapter < 1 || chapter > chapters.length) {
    return undefined;
  }
  return chapters[chapter - 1];
}
