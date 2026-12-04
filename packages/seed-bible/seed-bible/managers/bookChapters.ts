import type { TranslationBook } from "./FreeUseBibleAPI";

/**
 * The book's first chapter number, which is not always 1. Defaults defensively,
 * matching how the existing navigation code has always read this field.
 */
export function firstChapterOf(book: TranslationBook): number {
  return book.firstChapterNumber ?? 1;
}

/**
 * The book's last chapter number, derived from `firstChapterNumber` plus
 * `numberOfChapters` rather than read from `lastChapterNumber`.
 *
 * Both fields describe the same thing, but the app has always clamped using the
 * arithmetic form, so deriving it keeps `resolveChapterInBook` and
 * `nextPosition` in agreement even if a catalog reports the two inconsistently.
 * `lastChapterNumber` is only used as a fallback when the chapter count is
 * missing or nonsensical.
 */
export function lastChapterOf(book: TranslationBook): number {
  const first = firstChapterOf(book);
  const count = book.numberOfChapters;
  if (Number.isFinite(count) && count > 0) {
    return first + count - 1;
  }
  const last = book.lastChapterNumber;
  return Number.isFinite(last) && last >= first ? last : first;
}

/**
 * Resolves a requested chapter number against a book: the request is honoured
 * when it falls inside the book, and otherwise falls back to the book's first
 * chapter.
 *
 * Note this is a fallback rather than a true clamp — asking for chapter 99999
 * of Genesis lands on Genesis 1, not Genesis 50. That is the app's existing
 * behaviour, previously duplicated in `selectTranslationAndChapter` and
 * `loadInitialData`; this is the single home for it.
 */
export function resolveChapterInBook(
  book: TranslationBook,
  chapterNumber: number
): number {
  const first = firstChapterOf(book);
  const last = lastChapterOf(book);
  return chapterNumber >= first && chapterNumber <= last
    ? chapterNumber
    : first;
}

/**
 * Whether this catalog can open `bookId` at `chapterNumber` without
 * `resolveChapterInBook` substituting a different chapter.
 */
export function catalogContainsPassage(
  books: readonly TranslationBook[] | null,
  bookId: string | null | undefined,
  chapterNumber: number | null | undefined
): boolean {
  const requestedBookId = bookId?.trim();
  if (!requestedBookId || !books) {
    return false;
  }
  const book = books.find((entry) => entry.id === requestedBookId);
  if (!book) {
    return false;
  }
  if (chapterNumber == null || !Number.isFinite(chapterNumber)) {
    return true;
  }
  return resolveChapterInBook(book, chapterNumber) === chapterNumber;
}

/**
 * Whether `landed` is where a translation switch puts the reader when this
 * catalog can't open `from`: the same book, or the catalog's first book when it
 * lacks that one, at either its first chapter or `from`'s chapter number
 * resolved inside it. The switching paths differ on which of the two chapters
 * they keep (the profile restore keeps the number, the selector starts over).
 */
export function isFallbackLanding(
  books: readonly TranslationBook[],
  from: { bookId: string | null; chapterNumber: number | null },
  landed: { bookId: string; chapterNumber: number }
): boolean {
  const fallbackBook =
    books.find((entry) => entry.id === from.bookId?.trim()) ?? books[0];
  if (!fallbackBook || landed.bookId !== fallbackBook.id) {
    return false;
  }
  return (
    landed.chapterNumber === firstChapterOf(fallbackBook) ||
    (from.chapterNumber != null &&
      landed.chapterNumber ===
        resolveChapterInBook(fallbackBook, from.chapterNumber))
  );
}
