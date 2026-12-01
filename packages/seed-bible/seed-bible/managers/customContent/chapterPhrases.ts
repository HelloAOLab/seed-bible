import { BOOK_SLUGS, type BookId } from "../BibleDataManager";
import type { TranslationBook } from "../FreeUseBibleAPI";
import { isVerseReferenceInBounds } from "../verseReferenceBounds";
import { referenceKey } from "./explicitReferences";
import type { ContentReference } from "./schema";

/**
 * Passages written out in words, the way video series name their episodes:
 * "Gospel of Mark - Chapter 1", "Acts, Chapters 3 & 4", "Chapter 5:1-20".
 * The ordinary reference scanner only reads "Mark 1"-style references, so
 * a title like these names no passage to it.
 *
 * Bundled by the import worker too, so it only uses the static book data.
 */

/** Lowercase, letters and digits only: "1 John" and "1-john" both read "1john". */
function squash(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

/**
 * Books by their full names only. Abbreviations ("Am", "Is", "Man") are
 * ordinary words too often to be trusted when there's no chapter number
 * right after them. The apocrypha's slugs are their codes, so they're
 * left out the same way.
 */
const FULL_BOOK_NAMES: ReadonlyMap<string, string> = new Map([
  ...(Object.entries(BOOK_SLUGS) as [BookId, string][])
    .filter(([id, slug]) => slug !== id.toLowerCase() || id === "JOB")
    .map(([id, slug]): [string, string] => [squash(slug), id]),
  ["psalm", "PSA"],
  ["songofsongs", "SNG"],
]);

/** Most words a book's name runs to: "Song of Solomon", "1 Kings". */
const MAX_NAME_WORDS = 3;
const NAME_GAP = /^(?:\s+|-)$/;

interface BookMention {
  book: string;
  start: number;
  end: number;
}

/** Every book `text` names in full, in order. */
function findBookMentions(
  text: string,
  books?: TranslationBook[]
): BookMention[] {
  const names = new Map(FULL_BOOK_NAMES);
  for (const book of books ?? []) {
    for (const name of [book.commonName, book.name]) {
      // Short names are as risky as abbreviations; see FULL_BOOK_NAMES.
      if (name && squash(name).length >= 4) {
        names.set(squash(name), book.id);
      }
    }
  }
  const words = [...text.matchAll(/[\p{L}\p{N}]+/gu)];
  const mentions: BookMention[] = [];
  for (let i = 0; i < words.length; i++) {
    for (
      let count = Math.min(MAX_NAME_WORDS, words.length - i);
      count > 0;
      count--
    ) {
      const span = words.slice(i, i + count);
      // A name's words are only ever split by spaces, or the hyphen in
      // "1-john": "Episode 1 - John" is John, not 1 John.
      const joined = span.every(
        (word, k) =>
          k === 0 ||
          NAME_GAP.test(
            text.slice(span[k - 1]!.index! + span[k - 1]![0].length, word.index)
          )
      );
      const book =
        joined && names.get(squash(span.map((word) => word[0]).join("")));
      if (book) {
        const last = span[span.length - 1]!;
        mentions.push({
          book,
          start: span[0]!.index!,
          end: last.index! + last[0].length,
        });
        i += count - 1;
        break;
      }
    }
  }
  return mentions;
}

/**
 * "Chapter 3", "Ch. 3", "Chapters 3-4", "Chapters 3 & 4", "Chapter 5:1-20",
 * in a few languages. A range dash must be tight ("3-4"), since a spaced
 * dash usually separates a title's parts ("Chapter 1 - 2 Corinthians").
 */
const CHAPTER_PHRASE =
  /(?<![\p{L}\p{N}])(?:chapters?|chap\.?|ch\.?|cap[ií]tulos?|chapitres?|kapitel)\s*(\d{1,3})(?:[:.](\d{1,3})(?:[-–—](\d{1,3}))?|(?:[-–—]|\s+(?:to|and|&|y|et|und)\s+)(\d{1,3}))?(?![\p{L}\p{N}])/giu;

/** Only punctuation and spaces between a book's name and the phrase after it: "Mark - Chapter 1". */
const BOOK_THEN_PHRASE = /^[\s\p{P}\p{S}]*$/u;
/**
 * The same, or "of" and the words that introduce a book, between a phrase
 * and the book after it: "Chapter 1 of Mark", "Chapter 2 of the Book of Ruth".
 */
const PHRASE_THEN_BOOK =
  /^[\s\p{P}\p{S}]*(?:of\s+(?:the\s+)?(?:(?:gospel|book|letter|epistle)\s+(?:of|to)\s+(?:the\s+)?)?)?$/iu;
/** "of" and a name right after a phrase: "Chapter 3 of Mere Christianity". */
const PHRASE_OF_WORK = /^\s+of\s+\p{L}/iu;

/**
 * The book named right next to a phrase, just before it or just after. A
 * book further away is usually something else, as in "Book club with Mark,
 * then Chapter 3".
 */
function adjacentBooks(
  text: string,
  mentions: readonly BookMention[],
  start: number,
  end: number
): { before: string | null; after: string | null } {
  const before = mentions.filter((m) => m.end <= start).at(-1);
  const after = mentions.find((m) => m.start >= end);
  return {
    before:
      before && BOOK_THEN_PHRASE.test(text.slice(before.end, start))
        ? before.book
        : null,
    after:
      after && PHRASE_THEN_BOOK.test(text.slice(end, after.start))
        ? after.book
        : null,
  };
}

/** The one book `text` names, or null when it names none or several. */
export function singleBookNamed(
  text: string,
  books?: TranslationBook[]
): string | null {
  const named = new Set(findBookMentions(text, books).map((m) => m.book));
  return named.size === 1 ? [...named][0]! : null;
}

/**
 * The passages `text` names as chapter phrases, once each. Each phrase
 * takes the book named right next to it; with none there, `fallbackBook`
 * (say, the one a playlist's title names) is used.
 */
export function findChapterPhraseReferences(
  text: string,
  options: { books?: TranslationBook[]; fallbackBook?: string | null } = {}
): ContentReference[] {
  const mentions = findBookMentions(text, options.books);
  const references: ContentReference[] = [];
  for (const match of text.matchAll(CHAPTER_PHRASE)) {
    const end = match.index! + match[0].length;
    const adjacent = adjacentBooks(text, mentions, match.index!, end);
    // A chapter "of" something that isn't a Bible book is that work's
    // chapter, whatever book the title or playlist names: "Mark: Chapter 3
    // of Mere Christianity".
    if (!adjacent.after && PHRASE_OF_WORK.test(text.slice(end))) {
      continue;
    }
    const book = adjacent.before ?? adjacent.after ?? options.fallbackBook;
    if (!book) {
      continue;
    }
    const chapter = Number(match[1]);
    const verse = match[2] ? Number(match[2]) : undefined;
    const endVerse = match[3] ? Number(match[3]) : undefined;
    const endChapter =
      match[4] && Number(match[4]) > chapter ? Number(match[4]) : undefined;
    if (
      (endVerse !== undefined && verse !== undefined && endVerse < verse) ||
      !isVerseReferenceInBounds(
        book,
        chapter,
        verse,
        endChapter,
        endVerse,
        options.books
      )
    ) {
      continue;
    }
    const reference: ContentReference = {
      book,
      chapter,
      ...(endChapter !== undefined ? { endChapter } : {}),
      ...(verse !== undefined ? { verse } : {}),
      ...(endVerse !== undefined ? { endVerse } : {}),
      source: "explicit",
      confidence: 1,
    };
    if (!references.some((r) => referenceKey(r) === referenceKey(reference))) {
      references.push(reference);
    }
  }
  return references;
}
