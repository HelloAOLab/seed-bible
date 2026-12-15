import { computed, signal, type ReadonlySignal } from "@preact/signals";
import type { BibleDataManager } from "./BibleDataManager";
import { extractContentText } from "./ChapterText";
import type { StoredHighlight } from "./HighlightsManager";

/**
 * How many chapters to read at once. Enough to stay quick for someone with
 * highlights across a few dozen chapters, small enough that a heavy
 * highlighter does not open a hundred parallel requests at once.
 */
const CHAPTER_READ_BATCH = 6;

export type HighlightVerseTextSource = Pick<
  BibleDataManager,
  "getTranslationBookChapter" | "getCachedTranslationBookChapter"
>;

export interface HighlightVerseText {
  /**
   * The wording of each highlighted verse that has been read back, keyed by
   * {@link highlightKey}. Empty until {@link read} has run; a highlight whose
   * chapter could not be read simply has no entry.
   */
  text: ReadonlySignal<ReadonlyMap<string, string>>;
  /**
   * Reads back the wording of every highlighted verse, so search can match
   * the words a highlight is *of* and not only its reference.
   *
   * Nothing stores that wording, so it comes from the chapters themselves —
   * one read per distinct chapter, and already-fetched chapters are taken
   * from cache without a request. Results land as each batch arrives, so a
   * search sharpens as it goes. Each call reads only highlights no earlier
   * call has, so it's safe to call again whenever the highlights change. A
   * call made while a read is running waits for it, then reads whatever
   * arrived in the meantime.
   */
  read: () => Promise<void>;
  /** True while {@link read} is still working. */
  isReading: ReadonlySignal<boolean>;
}

/**
 * The wording of one person's highlighted verses, read on demand. Each person
 * gets their own, so what was read for one isn't read again while their
 * screen stays open, and one person's words never answer a search of
 * another's.
 */
export function createHighlightVerseText(
  bibleData: HighlightVerseTextSource,
  highlights: () => readonly StoredHighlight[]
): HighlightVerseText {
  const text = signal<ReadonlyMap<string, string>>(new Map());
  const isReading = signal(false);
  let run: Promise<void> | null = null;
  /**
   * Highlights already read, by {@link highlightKey}, including ones whose
   * chapter wouldn't load: those stay searchable by reference, and aren't
   * asked for again.
   */
  const covered = new Set<string>();

  const readChapter = async (
    group: readonly StoredHighlight[]
  ): Promise<Map<string, string>> => {
    const first = group[0]!;
    const chapter =
      bibleData.getCachedTranslationBookChapter(
        first.translationId,
        first.bookId,
        first.chapterNumber
      ) ??
      (await bibleData.getTranslationBookChapter(
        first.translationId,
        first.bookId,
        first.chapterNumber
      ));

    const byVerse = new Map<number, string>();
    for (const item of chapter.chapter.content) {
      if (item.type === "verse" && typeof item.number === "number") {
        byVerse.set(item.number, extractContentText(item.content));
      }
    }

    const texts = new Map<string, string>();
    for (const stored of group) {
      const words = highlightVerseNumbers(stored)
        .map((number) => byVerse.get(number) ?? "")
        .filter(Boolean)
        .join(" ")
        .trim();
      if (words) {
        texts.set(highlightKey(stored), words);
      }
    }
    return texts;
  };

  const readAll = async (toRead: readonly StoredHighlight[]): Promise<void> => {
    // One entry per distinct chapter: several highlights in one chapter cost
    // one read between them.
    const groups = new Map<string, StoredHighlight[]>();
    for (const stored of toRead) {
      const key = `${stored.translationId}/${stored.bookId}/${stored.chapterNumber}`;
      const group = groups.get(key);
      if (group) {
        group.push(stored);
      } else {
        groups.set(key, [stored]);
      }
    }

    const pending = [...groups.values()];
    for (let i = 0; i < pending.length; i += CHAPTER_READ_BATCH) {
      const batch = pending.slice(i, i + CHAPTER_READ_BATCH);
      const results = await Promise.all(
        batch.map((group) =>
          readChapter(group).catch((error) => {
            // A chapter that will not load leaves its highlights searchable
            // by reference alone.
            console.error("Could not read a highlighted chapter:", error);
            return new Map<string, string>();
          })
        )
      );
      for (const group of batch) {
        for (const stored of group) {
          covered.add(highlightKey(stored));
        }
      }
      const merged = new Map(text.value);
      for (const result of results) {
        for (const [key, words] of result) {
          merged.set(key, words);
        }
      }
      text.value = merged;
    }
  };

  const read = (): Promise<void> => {
    if (run) {
      return run.then(read);
    }
    const toRead = highlights().filter(
      (stored) => !covered.has(highlightKey(stored))
    );
    if (toRead.length === 0) {
      return Promise.resolve();
    }
    isReading.value = true;
    run = readAll(toRead).finally(() => {
      run = null;
      isReading.value = false;
    });
    return run;
  };

  return {
    text: computed(() => text.value),
    read,
    isReading: computed(() => isReading.value),
  };
}

/**
 * The verse numbers a highlight covers. A range is stored as its ends, and
 * every verse between them is part of the highlight.
 */
function highlightVerseNumbers(stored: StoredHighlight): number[] {
  const { verse } = stored.highlight;
  if (typeof verse === "number") {
    return [verse];
  }
  const [start, end] = verse;
  return Array.from({ length: end - start + 1 }, (_, i) => start + i);
}

/**
 * Identifies a highlight for list edits. Highlights carry no id of their own —
 * where the highlight is *is* its identity — so this is the translation, book,
 * chapter and verse target together. A range and a single verse serialize
 * differently, so a verse and a range starting at it are not confused.
 */
export function highlightKey(stored: StoredHighlight): string {
  const { verse } = stored.highlight;
  const target = Array.isArray(verse) ? `${verse[0]}-${verse[1]}` : `${verse}`;
  return [
    stored.translationId,
    stored.bookId,
    stored.chapterNumber,
    target,
  ].join("/");
}
