import { getBookId } from "./BibleDataManager";
import {
  exactTranslationBook,
  normalizeBookName,
  prefixTranslationBooks,
} from "./bookNameMatch";
import type { TranslationBook } from "./FreeUseBibleAPI";
import type { VerseRef } from "./PlaylistManager";
import { bookHasChapter } from "./verseReferenceBounds";
import {
  TYPED_RANGE_MARK_PATTERN as RANGE_MARK,
  buildTail,
  splitTypedVerseReference,
} from "./verseReferenceSyntax";

export { bookHasChapter } from "./verseReferenceBounds";
export {
  buildTail,
  splitTypedVerseReference,
  type ReferenceTail,
} from "./verseReferenceSyntax";

/**
 * Parses a human-typed scripture reference (e.g. "John 3:16", "John 3.16",
 * "Gen.1.1", "1 John 2:1-3", "Genesis 1:1-2:3") into every {@link VerseRef} it
 * could plausibly mean. Colon and period are interchangeable chapter-verse
 * separators; the book may be joined to the chapter by a space or a period.
 *
 * Distinct from {@link scanVerseReferencesInText} in BibleDataManager, which
 * finds every reference embedded in free prose (chat, footnotes).
 *
 * The verse may be omitted to reference a whole chapter, so a bare "Genesis 1"
 * yields `{ bookId, chapter }`, and a chapter range like "John 1-3" yields
 * `{ bookId, chapter: 1, endChapter: 3 }`. Mixing a chapter start with a verse
 * end (e.g. "John 1-2:3") is invalid and yields an empty list.
 *
 * Book matching, in order:
 * 1. When `books` is provided, an exact (case-insensitive) match on a book's
 *    common name, name, or id; otherwise a prefix match on the common name or
 *    name. Localized names from the current translation are found here (e.g.
 *    spa_onbv "Esdras" → EZR).
 * 2. Otherwise, the canonical English book name or USFM/book id via
 *    {@link getBookId}. When `books` is still available, the matched id is
 *    re-resolved against that list so single-chapter verse shorthand still
 *    works.
 *
 * An exact match resolves to a single book. When a prefix matches several books
 * (e.g. "Phil" -> Philippians and Philemon), each book that actually contains
 * the requested chapter becomes a separate result — so "Phil 2" yields only
 * Philippians (Philemon has one chapter) while "Phil 1" yields both.
 *
 * For a book that has only one chapter and is named unambiguously, a bare
 * trailing number is read as a verse rather than a chapter, so "Philemon 2"
 * yields `{ bookId, chapter: 1, verse: 2 }` and "Jude 3" yields Jude 1:3.
 *
 * Returns an empty list when the book can't be matched or the format is
 * invalid.
 */
export function parseVerseReferenceCandidates(
  input: string,
  books?: TranslationBook[]
): VerseRef[] {
  const split = splitTypedVerseReference(input);
  if (!split) {
    return [];
  }

  const {
    bookQuery: bookName,
    chapterStr,
    verseStr,
    endChapterStr,
    endVerseStr,
  } = split;

  // A book name and chapter are always required.
  if (!bookName || !chapterStr) {
    return [];
  }

  const tail = buildTail(verseStr, endChapterStr, endVerseStr);
  if (tail === null) {
    return [];
  }

  const chapter = Number(chapterStr);
  const isBareNumber = !verseStr && !endChapterStr && !endVerseStr;

  const nameMatches = matchTypedBookName(bookName, books);

  if (nameMatches.length === 1) {
    // The name is unambiguous. A bare number against a single-chapter book is
    // read as a verse in chapter 1 (e.g. "Philemon 2" -> Philemon 1:2).
    const { bookId, book } = nameMatches[0]!;
    if (isBareNumber && book?.numberOfChapters === 1) {
      return [{ bookId, chapter: book.firstChapterNumber, verse: chapter }];
    }
    return [{ bookId, chapter, ...tail }];
  }

  // Several books share the prefix. The verse shorthand needs an unambiguous
  // name, so it doesn't apply; instead keep every book that actually contains
  // the requested chapter, each as its own candidate.
  return nameMatches
    .filter(({ book }) => book && bookHasChapter(book, chapter))
    .map(({ bookId }) => ({ bookId, chapter, ...tail }));
}

/** A book a typed name matched, with the translation's details when known. */
export type TypedBookMatch = { bookId: string; book?: TranslationBook };

/**
 * The books a typed book name could mean, matched as
 * {@link parseVerseReferenceCandidates} matches them: an exact name or id in
 * `books`, else every book whose name starts with it, else the English name
 * or id via {@link getBookId}. Only an English match outside `books` comes
 * without `book`.
 *
 * @param options.exact Skip matching the start of a name, so only a book's
 * name, id or listed abbreviation counts ("Phil", but not "Son").
 */
export function matchTypedBookName(
  bookName: string,
  books?: TranslationBook[],
  options: { exact?: boolean } = {}
): TypedBookMatch[] {
  if (books?.length) {
    const target = normalizeBookName(bookName);
    const exact = exactTranslationBook(target, books);
    const nameMatches = exact
      ? [exact]
      : options.exact
        ? []
        : prefixTranslationBooks(target, books);
    if (nameMatches.length > 0) {
      return nameMatches.map((book) => ({ bookId: book.id, book }));
    }
  }

  // Fall back to English names / book ids. If the translation list is still
  // available, recover book metadata so single-chapter verse shorthand works.
  const bookId = getBookId(bookName, options);
  if (!bookId) {
    return [];
  }
  return [{ bookId, book: books?.find((b) => b.id === bookId) }];
}

// A reference ending in a verse, then more verses of the same chapter:
// A reference, then a comma-separated list: "1 Cor 15:3-8, 20",
// "Acts 2:28,31,38", "John 3:16-18, 4:1", "Genesis 1, 3-5". The first part
// may be the one-chapter shorthand ("Jude 3, 5").
const LIST_ITEM = `(?:\\d+[:.])?\\d+(?:${RANGE_MARK}\\d+)?`;
const VERSE_LIST = new RegExp(
  `^(.+?\\d+(?:[:.]\\d+)?(?:${RANGE_MARK}(?:\\d+[:.])?\\d+)?)((?:\\s*,\\s*${LIST_ITEM})+)\\s*$`,
  "u"
);
const VERSE_LIST_ITEM = new RegExp(
  `,(\\s*)(?:(\\d+)[:.])?(\\d+)(?:${RANGE_MARK}(\\d+))?`,
  "gu"
);

/**
 * Like {@link parseVerseReferenceCandidates}, but also reads a list after the
 * reference. Each candidate is the reference's parts in the order typed; a
 * reference without a list has one part.
 *
 * A list item can name its own chapter ("John 3:16-18, 4:1" → John 3:16-18
 * and 4:1). Otherwise it continues what came before: after a verse, the
 * numbers are verses of that chapter ("1 Cor 15:3-8, 20" → 15:3-8 and
 * 15:20); after a whole chapter, they're chapters ("Genesis 1, 3-5" →
 * Genesis 1 and 3-5). A list of chapters needs a space after each comma,
 * since "John 3,16" is how some languages write John 3:16.
 */
export function parseVerseListCandidates(
  input: string,
  books?: TranslationBook[]
): VerseRef[][] {
  const list = VERSE_LIST.exec(input.trim());
  if (!list) {
    return parseVerseReferenceCandidates(input, books).map((ref) => [ref]);
  }

  const [, first = "", rest = ""] = list;
  const items = [...rest.matchAll(VERSE_LIST_ITEM)].map(
    ([, space = "", chapter, start = "", end]) => ({
      spaced: space.length > 0,
      chapter: chapter ? Number(chapter) : undefined,
      start: Number(start),
      end: end ? Number(end) : undefined,
    })
  );
  return parseVerseReferenceCandidates(first, books).flatMap((ref) => {
    const parts: VerseRef[] = [ref];
    let chapter = ref.endChapter ?? ref.chapter;
    let afterVerse = ref.verse !== undefined;
    for (const item of items) {
      if (item.chapter !== undefined) {
        chapter = item.chapter;
        afterVerse = true;
      }
      if (afterVerse) {
        parts.push({
          bookId: ref.bookId,
          chapter,
          verse: item.start,
          ...(item.end !== undefined ? { endVerse: item.end } : {}),
        });
      } else {
        if (!item.spaced) return [];
        parts.push({
          bookId: ref.bookId,
          chapter: item.start,
          ...(item.end !== undefined ? { endChapter: item.end } : {}),
        });
        chapter = item.end ?? item.start;
      }
    }
    return [parts];
  });
}

/**
 * Parses a human-typed scripture reference into a single {@link VerseRef}.
 *
 * Thin wrapper over {@link parseVerseReferenceCandidates}: returns the match
 * when it is unambiguous (exactly one), and `null` when the reference can't be
 * matched or is ambiguous (matches more than one book, e.g. "Phil 1" ->
 * Philippians and Philemon). See {@link parseVerseReferenceCandidates} for the
 * matching rules.
 *
 * Distinct from {@link scanVerseReferencesInText} in BibleDataManager, which
 * finds every reference embedded in free prose (chat, footnotes).
 */
export function parseSingleVerseReference(
  input: string,
  books?: TranslationBook[]
): VerseRef | null {
  const refs = parseVerseReferenceCandidates(input, books);
  return refs.length === 1 ? refs[0]! : null;
}
