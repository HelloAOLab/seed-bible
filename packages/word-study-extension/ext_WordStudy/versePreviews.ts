import type { ReadonlySignal } from "@preact/signals";
import type { BibleDataManager } from "@packages/seed-bible/seed-bible/managers/BibleDataManager";
import { extractContentText } from "seed-bible/managers";

/**
 * The translation every preview comes from, whichever one is being read. The
 * list's verse numbers are the BSB's, and translations number some verses
 * differently (many psalms, for one), so the same number in another
 * translation can be a different verse, without the word being studied.
 */
export const PREVIEW_TRANSLATION = "BSB";

/** Verse text and book names for the concordance's rows. */
export interface VersePreviews {
  /**
   * The book's name in the reader's translation, or in the BSB when that
   * translation hasn't got the book, or its ID until either is known.
   */
  bookName(bookId: string): string;
  /**
   * Whether the reader's translation can open the book. True until its book
   * list is known.
   */
  hasBook(bookId: string): boolean;
  /** Loads the BSB's book names, which `bookName` falls back to. */
  loadBookNames(): Promise<void>;
  /** The verse's text in the BSB, or null when it can't be had. */
  getVerseText(
    book: string,
    chapter: number,
    verse: number
  ): Promise<string | null>;
}

export type VersePreviewSource = Pick<
  BibleDataManager,
  "getTranslationBookChapter" | "getTranslationBooks" | "translationBooks"
>;

/**
 * `bookName` and `hasBook` read signals, so a component that calls them
 * updates when the reader switches translation or a book list loads.
 */
export function createVersePreviews(
  source: VersePreviewSource,
  readerTranslationId: ReadonlySignal<string | null>
): VersePreviews {
  /**
   * Each chapter's verses as plain text, by book and chapter. Verses in a list
   * cluster in a few chapters, so a page of 25 rows usually reads far fewer
   * chapters than that. A failure isn't kept.
   */
  const chapters = new Map<string, Promise<Map<number, string>>>();

  const chapterText = (
    book: string,
    chapter: number
  ): Promise<Map<number, string>> => {
    const key = `${book} ${chapter}`;
    const remembered = chapters.get(key);
    if (remembered) {
      return remembered;
    }

    const request = source
      .getTranslationBookChapter(PREVIEW_TRANSLATION, book, chapter)
      .then((data) => {
        const byVerse = new Map<number, string>();
        for (const content of data.chapter.content) {
          if (content.type === "verse") {
            byVerse.set(content.number, extractContentText(content.content));
          }
        }
        return byVerse;
      });
    chapters.set(key, request);
    request.catch(() => chapters.delete(key));
    return request;
  };

  const booksOf = (translationId: string | null) =>
    translationId
      ? source.translationBooks.value.get(translationId)?.books
      : undefined;

  return {
    bookName(bookId) {
      const book =
        booksOf(readerTranslationId.value)?.find(
          (entry) => entry.id === bookId
        ) ?? booksOf(PREVIEW_TRANSLATION)?.find((entry) => entry.id === bookId);
      return book?.commonName || book?.name || bookId;
    },
    hasBook(bookId) {
      const books = booksOf(readerTranslationId.value);
      return !books || books.some((entry) => entry.id === bookId);
    },
    async loadBookNames() {
      try {
        await source.getTranslationBooks(PREVIEW_TRANSLATION);
      } catch {
        // Only names are lost: the list still works with book IDs.
      }
    },
    async getVerseText(book, chapter, verse) {
      try {
        const byVerse = await chapterText(book, chapter);
        return byVerse.get(verse) || null;
      } catch {
        // The verse is still listed, just without its text.
        return null;
      }
    },
  };
}
