import {
  computed,
  effect,
  signal,
  untracked,
  type ReadonlySignal,
  type Signal,
} from "@preact/signals";
import type { Annotation, AnnotationsManager } from "./AnnotationsManager";
import type { HighlightsManager, StoredHighlight } from "./HighlightsManager";
import type { BibleDataManager } from "./BibleDataManager";
import type { LoginManager } from "./LoginManager";
import { extractContentText } from "./ChapterText";

/**
 * Which kind of content the screen is showing. "all" is the default and shows
 * every section at a glance; the others narrow to one section in full.
 *
 * There is no "notes" member even though the Figma frame has a Notes chip:
 * in this app a note *is* an annotation (`data.type === "comment"`), so a
 * separate filter would show to the same records under a second name.
 */
export type ContentFilter =
  | "all"
  | "annotations"
  | "highlights"
  | "bookmarks"
  | "saves"
  | "playlists"
  | "reading-plans"
  | "branding"
  | "images"
  | "extensions";

export const CONTENT_FILTERS: ContentFilter[] = [
  "all",
  "annotations",
  "highlights",
  "bookmarks",
  "saves",
  "playlists",
  "reading-plans",
  "branding",
  "images",
  "extensions",
];

/** How far a load has got. `error` keeps a failure from looking like "empty". */
export type ContentLoadStatus = "idle" | "loading" | "ready" | "error";

/**
 * Where the loaded annotations and highlights came from. `device` means only
 * what this device holds: always so signed out, and for a signed-in user who
 * is offline, in which case the lists may be incomplete until the connection
 * comes back. `device-unreachable` is the same device-only list for a
 * signed-in user who is online but whose account couldn't be read, which
 * reconnecting won't fix.
 */
export type ContentSource = "account" | "device" | "device-unreachable";

export interface YourContentManager {
  /** Free-text filter typed into the search box. */
  query: Signal<string>;
  /** The selected filter. */
  filter: Signal<ContentFilter>;
  /** Every annotation the user has, newest first. */
  annotations: ReadonlySignal<Annotation[]>;
  /** Every highlight the user has, in record order. */
  highlights: ReadonlySignal<StoredHighlight[]>;
  status: ReadonlySignal<ContentLoadStatus>;
  /** Where the last successful load's lists came from. */
  source: ReadonlySignal<ContentSource>;
  /**
   * Loads annotations and highlights. Safe to call on every open: an
   * in-flight load is shared, and a completed one is reused unless `force`
   * asks for a refresh (after an edit or delete, say).
   *
   * A forced refresh over content that is already loaded is quiet — the
   * lists stay on screen and `status` stays `ready` while it runs, so
   * reopening the screen doesn't flash a spinner over what the user was
   * just reading. A quiet refresh that fails leaves the old lists up
   * rather than replacing them with an error.
   */
  load: (options?: { force?: boolean }) => Promise<void>;
  /** Drops a deleted annotation from the list without a server round-trip. */
  removeAnnotation: (annotationId: string) => void;
  /**
   * Puts an annotation back, for when the server delete that
   * `removeAnnotation` ran ahead of turns out to have failed.
   */
  restoreAnnotation: (annotation: Annotation) => void;
  /** Drops a cleared highlight from the list without a server round-trip. */
  removeHighlight: (highlight: StoredHighlight) => void;
  /**
   * Puts a highlight back, for when the server call that `removeHighlight`
   * ran ahead of turns out to have failed. It goes on the end: highlights are
   * held in record order and carry no timestamp to restore a position from.
   */
  restoreHighlight: (highlight: StoredHighlight) => void;
  /**
   * The wording of each highlighted verse that has been read back, keyed the
   * same way {@link removeHighlight} identifies a highlight. Empty until
   * {@link readHighlightVerseText} has run; a highlight whose chapter could
   * not be read simply has no entry.
   */
  highlightVerseText: ReadonlySignal<ReadonlyMap<string, string>>;
  /**
   * Reads back the wording of every highlighted verse, so search can match
   * the words a highlight is *of* and not only its reference.
   *
   * Nothing stores that wording, so it comes from the chapters themselves —
   * one read per distinct chapter, deduplicated, and already-fetched chapters
   * are taken from cache without a request. Results land as each batch
   * arrives rather than all at the end, so a search sharpens as it goes.
   * Idempotent: a second call while the first is running joins it, and a
   * highlight already read is not read again. One whose chapter failed to
   * load is tried again only once the connection comes back. Once it has been
   * called, every later load reads the highlights it brought that have no
   * wording yet, so one that arrives after the first search is found by its
   * words too.
   */
  readHighlightVerseText: () => Promise<void>;
  /** True while {@link readHighlightVerseText} is still working. */
  isReadingHighlightVerseText: ReadonlySignal<boolean>;
  /** Clears the search box and returns the filter to "all". */
  resetFilters: () => void;
}

export interface CreateYourContentManagerOptions {
  annotations: AnnotationsManager;
  highlights: HighlightsManager;
  /** Followed so a change of account never leaves the last one's content up. */
  login: Pick<LoginManager, "userId">;
  /**
   * Reads the chapters that highlighted verses live in. Only the two chapter
   * accessors are used, so tests can pass a narrower object.
   */
  bibleData: Pick<
    BibleDataManager,
    "getTranslationBookChapter" | "getCachedTranslationBookChapter"
  >;
}

/**
 * How many chapters to read at once. Enough to stay quick for someone with
 * highlights across a few dozen chapters, small enough that a heavy
 * highlighter does not open a hundred parallel requests at once.
 */
const CHAPTER_READ_BATCH = 6;

/**
 * Backs the "Your content" screen (issue #1553): the user's annotations and
 * highlights gathered from across the whole Bible, plus the search and filter
 * state the screen filters with.
 *
 * Saves, bookmarks, playlists and reading plans are deliberately absent —
 * their managers already hold the full list reactively (`saves.saves`,
 * `bookmarks.bookmarks`, `playlists.userPlaylists`,
 * `readingPlans.userReadingPlans`), so re-fetching
 * them here would be a second, staler copy.
 */
export function createYourContentManager(
  options: CreateYourContentManagerOptions
): YourContentManager {
  const {
    annotations: annotationsManager,
    highlights: highlightsManager,
    bibleData,
    login,
  } = options;

  const query = signal("");
  const filter = signal<ContentFilter>("all");
  const annotations = signal<Annotation[]>([]);
  const highlights = signal<StoredHighlight[]>([]);
  const status = signal<ContentLoadStatus>("idle");
  const source = signal<ContentSource>("account");

  let inFlight: Promise<void> | null = null;
  /**
   * Bumped whenever the account changes. Work started under an earlier
   * account checks it before publishing, so a response for the account that
   * just signed out can never land on the screen of the one now using it.
   */
  let generation = 0;

  const isOnline = () =>
    annotationsManager.sync.isOnline.value &&
    highlightsManager.sync.isOnline.value;

  const runLoad = async (quiet: boolean): Promise<void> => {
    const startedIn = generation;
    const startedOnline = untracked(isOnline);
    if (!quiet) {
      status.value = "loading";
    }
    try {
      // Both sweep the same record, so they're issued together rather than
      // one after the other — the screen is blank until the slower one lands.
      const [loadedAnnotations, loadedHighlights] = await Promise.all([
        annotationsManager.listAllAnnotations(),
        highlightsManager.listAllHighlights(),
      ]);
      if (startedIn !== generation) {
        return;
      }

      annotations.value = sortAnnotationsByRecency(loadedAnnotations.items);
      highlights.value = loadedHighlights.items;
      readNewHighlightVerseText();
      const complete = loadedAnnotations.complete && loadedHighlights.complete;
      source.value = !login.userId.peek()
        ? "device"
        : complete
          ? "account"
          : startedOnline
            ? "device-unreachable"
            : "device";
      status.value = "ready";
    } catch (error) {
      if (startedIn !== generation) {
        return;
      }
      console.error("Error loading your content:", error);
      if (!quiet) {
        status.value = "error";
      }
    }
  };

  const load = (loadOptions?: { force?: boolean }): Promise<void> => {
    if (inFlight) {
      return inFlight;
    }
    const alreadyLoaded = status.peek() === "ready";
    if (alreadyLoaded && !loadOptions?.force) {
      return Promise.resolve();
    }
    const run = runLoad(alreadyLoaded).finally(() => {
      // A change of account may already have replaced this run.
      if (inFlight === run) {
        inFlight = null;
      }
    });
    inFlight = run;
    return run;
  };

  const removeAnnotation = (annotationId: string) => {
    annotations.value = annotations.value.filter(
      (annotation) => annotation.id !== annotationId
    );
  };

  const restoreAnnotation = (annotation: Annotation) => {
    if (annotations.value.some((existing) => existing.id === annotation.id)) {
      return;
    }
    annotations.value = sortAnnotationsByRecency([
      ...annotations.value,
      annotation,
    ]);
  };

  const verseText = signal<ReadonlyMap<string, string>>(new Map());
  const isReadingVerseText = signal(false);
  let verseTextRun: Promise<void> | null = null;
  /** Set by the first search; until then nobody needs the wording. */
  let verseTextWanted = false;
  /** A load replaced the highlights while a read was going over the old ones. */
  let verseTextStale = false;
  /**
   * Highlights already read, whether or not any wording came back. One whose
   * chapter wouldn't load has no wording either, and without this every
   * search and every reopen would fetch that chapter again.
   */
  let verseTextTried = new Set<string>();
  /**
   * Bumped when the connection comes back, so a read that started offline
   * doesn't mark its failures as tried after they were meant to be retried.
   */
  let verseTextEpoch = 0;

  const highlightsWithoutText = (): StoredHighlight[] => {
    const read = verseText.peek();
    return highlights.peek().filter((stored) => {
      const key = highlightKey(stored);
      return !read.has(key) && !verseTextTried.has(key);
    });
  };

  /**
   * The verse numbers a highlight covers. A range is stored as its ends, and
   * every verse between them is part of the highlight, so all of them count
   * as its words.
   */
  const highlightVerseNumbers = (stored: StoredHighlight): number[] => {
    const { verse } = stored.highlight;
    if (typeof verse === "number") {
      return [verse];
    }
    const [start, end] = verse;
    return Array.from({ length: end - start + 1 }, (_, i) => start + i);
  };

  const readChapterVerseText = async (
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
      const text = highlightVerseNumbers(stored)
        .map((number) => byVerse.get(number) ?? "")
        .filter(Boolean)
        .join(" ")
        .trim();
      if (text) {
        texts.set(highlightKey(stored), text);
      }
    }
    return texts;
  };

  const runVerseTextRead = async (
    startedIn: number,
    toRead: readonly StoredHighlight[]
  ): Promise<void> => {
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
      const startedInEpoch = verseTextEpoch;
      const results = await Promise.all(
        batch.map((group) =>
          readChapterVerseText(group).catch((error) => {
            // A chapter that will not load leaves its highlights searchable
            // by reference alone, which is what they were before this.
            console.error("Could not read a highlighted chapter:", error);
            return new Map<string, string>();
          })
        )
      );
      if (startedIn !== generation) {
        return;
      }
      if (startedInEpoch === verseTextEpoch) {
        for (const group of batch) {
          for (const stored of group) {
            verseTextTried.add(highlightKey(stored));
          }
        }
      }
      const merged = new Map(verseText.value);
      for (const result of results) {
        for (const [key, text] of result) {
          merged.set(key, text);
        }
      }
      // Published per batch, so a long read sharpens the search as it goes
      // instead of doing nothing until the very end.
      verseText.value = merged;
    }
  };

  const readHighlightVerseText = (): Promise<void> => {
    verseTextWanted = true;
    if (verseTextRun) {
      return verseTextRun;
    }
    if (highlightsWithoutText().length === 0) {
      return Promise.resolve();
    }
    isReadingVerseText.value = true;
    const startedIn = generation;
    const run: Promise<void> = (async () => {
      do {
        verseTextStale = false;
        await runVerseTextRead(startedIn, highlightsWithoutText());
      } while (verseTextStale && startedIn === generation);
    })().finally(() => {
      if (verseTextRun === run) {
        verseTextRun = null;
        isReadingVerseText.value = false;
      }
    });
    verseTextRun = run;
    return run;
  };

  const readNewHighlightVerseText = () => {
    if (!verseTextWanted) {
      return;
    }
    if (verseTextRun) {
      verseTextStale = true;
      return;
    }
    void readHighlightVerseText();
  };

  // A different account (or none) has different content. Whatever the last
  // one had is cleared at once rather than left up behind a quiet refresh —
  // a refresh that failed would otherwise keep the previous account's notes
  // on screen for whoever is using the device now.
  let lastOwner = login.userId.peek();
  effect(() => {
    const owner = login.userId.value;
    if (owner === lastOwner) {
      return;
    }
    lastOwner = owner;
    generation++;
    inFlight = null;
    annotations.value = [];
    highlights.value = [];
    verseText.value = new Map();
    verseTextTried = new Set();
    // The screen asks for the wording only when the search box goes from
    // empty to filled, so a search still in it must keep asking by itself.
    verseTextWanted = query.peek().trim().length > 0;
    verseTextStale = false;
    verseTextRun = null;
    isReadingVerseText.value = false;
    // Back to idle so the reload shows as loading, not as an empty list.
    const wasOpened = status.peek() !== "idle";
    status.value = "idle";
    if (wasOpened) {
      void load();
    }
  });

  // Signed-out content joins the account only once the "add to your
  // account?" prompt is answered, after the reload above has already run.
  const adoptionCount = () =>
    annotationsManager.sync.adoptions.value +
    highlightsManager.sync.adoptions.value;
  let seenAdoptions = untracked(adoptionCount);
  effect(() => {
    const count = adoptionCount();
    if (count === seenAdoptions) {
      return;
    }
    seenAdoptions = count;
    if (status.peek() === "idle") {
      return;
    }
    // A load already running may have read the device before the adoption
    // moved anything, so wait it out and read again.
    void (inFlight ?? Promise.resolve()).then(() => load({ force: true }));
  });

  // Offline, a signed-in user is shown only what this device holds and told
  // to reconnect for the rest, so reconnecting has to bring the rest in.
  let wasOnline = untracked(isOnline);
  effect(() => {
    const online = isOnline();
    const cameBack = online && !wasOnline;
    wasOnline = online;
    if (cameBack) {
      // Chapters that failed offline can load now, for any account or none.
      verseTextEpoch++;
      verseTextTried = new Set();
    }
    if (!cameBack || status.peek() === "idle" || !login.userId.peek()) {
      return;
    }
    // Where the content came from is judged only after a running load
    // settles: one started offline may still be about to report "device".
    void (inFlight ?? Promise.resolve()).then(() =>
      source.peek() !== "account" || status.peek() === "error"
        ? load({ force: true })
        : undefined
    );
  });

  const removeHighlight = (highlight: StoredHighlight) => {
    const key = highlightKey(highlight);
    highlights.value = highlights.value.filter(
      (existing) => highlightKey(existing) !== key
    );
  };

  const restoreHighlight = (highlight: StoredHighlight) => {
    const key = highlightKey(highlight);
    if (highlights.value.some((existing) => highlightKey(existing) === key)) {
      return;
    }
    highlights.value = [...highlights.value, highlight];
  };

  const resetFilters = () => {
    query.value = "";
    filter.value = "all";
  };

  return {
    query,
    filter,
    annotations: computed(() => annotations.value),
    highlights: computed(() => highlights.value),
    status: computed(() => status.value),
    source: computed(() => source.value),
    load,
    removeAnnotation,
    restoreAnnotation,
    removeHighlight,
    restoreHighlight,
    highlightVerseText: computed(() => verseText.value),
    readHighlightVerseText,
    isReadingHighlightVerseText: computed(() => isReadingVerseText.value),
    resetFilters,
  };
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

/**
 * Newest first. Annotations written before `createdAtMs` was recorded have no
 * timestamp at all, so they sort to the end rather than jumping to the top as
 * a missing value coerced to 0 would.
 */
export function sortAnnotationsByRecency(
  annotations: readonly Annotation[]
): Annotation[] {
  return [...annotations].sort((a, b) => {
    const aTime = a.data.createdAtMs ?? null;
    const bTime = b.data.createdAtMs ?? null;
    if (aTime == null && bTime == null) return a.id < b.id ? -1 : 1;
    if (aTime == null) return 1;
    if (bTime == null) return -1;
    return bTime - aTime;
  });
}

/** Plain text of an annotation's rich-text body, for searching and previews. */
export function annotationPlainText(annotation: Annotation): string {
  return (
    annotation.data.html
      .replace(/<[^>]*>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      // Last, so text that escaped an entity — "&amp;lt;" — comes out as
      // "&lt;" instead of being decoded a second time into "<".
      .replace(/&amp;/g, "&")
      .replace(/\s+/g, " ")
      .trim()
  );
}
