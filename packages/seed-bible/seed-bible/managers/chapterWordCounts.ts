import { signal, type Signal } from "@preact/signals";
import { countWords, extractContentText } from "./ChapterText";
import type { TranslationBookChapter } from "./FreeUseBibleAPI";
import { createReadLimiter } from "./readLimiter";

/** How fast a typical reader reads, for every estimate made from a text. */
export const READING_WORDS_PER_MINUTE = 200;

/** How many chapters load at once, so the reader's own requests aren't held up. */
const MAX_CONCURRENT_CHAPTERS = 4;

/** How long after a chapter fails to load before it's asked for again. */
const RETRY_AFTER_MS = 30 * 1000;

/** How many words each verse of a chapter has, by verse number. */
export type VerseWordCounts = ReadonlyMap<number, number>;

function countVerseWords(chapter: TranslationBookChapter): VerseWordCounts {
  const counts = new Map<number, number>();
  for (const entry of chapter.chapter.content) {
    if (entry.type === "verse") {
      counts.set(
        entry.number,
        (counts.get(entry.number) ?? 0) +
          countWords(extractContentText(entry.content))
      );
    }
  }
  return counts;
}

/** Counts the words in chapters' verses, loading each chapter once. */
export function createChapterWordCounts(
  loadChapter: (
    translationId: string,
    bookId: string,
    chapter: number
  ) => Promise<TranslationBookChapter>
) {
  const limiter = createReadLimiter(MAX_CONCURRENT_CHAPTERS);
  const chapters = new Map<
    string,
    {
      /** Null until the first load ends; a retry leaves it "failed". */
      counts: Signal<VerseWordCounts | "failed" | null>;
      loading: boolean;
      retryAtMs: number;
    }
  >();

  /**
   * A chapter's verse word counts: null while it first loads, or "failed" when
   * it couldn't be. Reading this starts the load (unless `load` is false), and
   * whatever read it (a component, a computed) is updated when that changes.
   */
  const get = (
    translationId: string,
    bookId: string,
    chapter: number,
    load = true
  ): VerseWordCounts | "failed" | null => {
    const key = `${translationId}/${bookId}/${chapter}`;
    let entry = chapters.get(key);
    if (!entry) {
      entry = {
        counts: signal<VerseWordCounts | "failed" | null>(null),
        loading: false,
        retryAtMs: 0,
      };
      chapters.set(key, entry);
    }
    const counts = entry.counts.value;
    // A server render can't wait for the chapter, so it doesn't ask for it.
    if (
      load &&
      (!counts || counts === "failed") &&
      !entry.loading &&
      Date.now() >= entry.retryAtMs &&
      !import.meta.env.SSR
    ) {
      const loading = entry;
      loading.loading = true;
      limiter
        .run(() => loadChapter(translationId, bookId, chapter))
        .then(
          (loaded) => {
            loading.counts.value = countVerseWords(loaded);
          },
          () => {
            loading.retryAtMs = Date.now() + RETRY_AFTER_MS;
            loading.counts.value = "failed";
          }
        )
        .finally(() => {
          loading.loading = false;
        });
    }
    return counts;
  };

  return { get };
}
