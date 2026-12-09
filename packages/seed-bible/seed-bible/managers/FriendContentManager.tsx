import {
  computed,
  effect,
  signal,
  type ReadonlySignal,
  type Signal,
} from "@preact/signals";
import {
  annotationsOf,
  getAnnotationMarker,
  type Annotation,
} from "./AnnotationsManager";
import type { BibleDataManager } from "./BibleDataManager";
import { storedHighlightsOf, type StoredHighlight } from "./HighlightsManager";
import {
  createHighlightVerseText,
  type HighlightVerseText,
  type HighlightVerseTextSource,
} from "./HighlightVerseText";
import {
  createFriendContentFreshness,
  isFriendContentStale,
  SkippedFriendRead,
  type FriendReadLimiter,
} from "./friendContentFreshness";
import {
  ALL_ANNOTATIONS_MARKER,
  ALL_HIGHLIGHTS_MARKER,
  type FriendNotesSource,
} from "./friendContentMarkers";
import type { CasualOSManager, ListedDataItem } from "./OsManager";
import {
  sortAnnotationsByRecency,
  type ContentLoadStatus,
} from "./YourContentManager";

/** How far a chapter-by-chapter read has got. */
export interface FriendContentProgress {
  done: number;
  total: number;
}

/** One friend's notes and highlights, as their profile page shows them. */
export interface FriendContent {
  /** How these were found; see {@link FriendNotesSource}. */
  source: FriendNotesSource;
  /** Their notes, newest first. Reading it is what starts the read. */
  annotations: ReadonlySignal<Annotation[]>;
  highlights: ReadonlySignal<StoredHighlight[]>;
  /**
   * `loading` until the first read lands, then `ready`; `error` when the
   * last read failed and nothing had been read before it. A re-read that
   * fails keeps what's shown and stays `ready`.
   */
  status: ReadonlySignal<ContentLoadStatus>;
  /** Chapters read so far, while a `per-chapter` read runs. */
  progress: ReadonlySignal<FriendContentProgress | null>;
  /** Reads again now, after a failure. Reading starts on its own otherwise. */
  retry: () => void;
  /** The words their highlights are of, for search; kept per friend. */
  highlightVerseText: HighlightVerseText;
}

export interface FriendContentManager {
  /**
   * The content of `userId`, a friend. The same object for the same friend
   * (and source), so a screen can hold on to it.
   */
  getFriendContent: (userId: string) => FriendContent;
  /** Stops following the friends list. */
  dispose: () => void;
}

export interface CreateFriendContentManagerOptions {
  os: Pick<CasualOSManager, "listAllDataByMarker">;
  /** The signed-in user's friends; content of anyone who leaves is dropped. */
  friendIds: ReadonlySignal<readonly string[]>;
  /** Whether `friendIds` has been read yet: until then, empty isn't "none". */
  friendsLoaded: ReadonlySignal<boolean>;
  /** The limit shared with every other reader of friends' content. */
  friendReads?: FriendReadLimiter;
  bibleData: HighlightVerseTextSource &
    Pick<BibleDataManager, "getTranslationBooks">;
  /** Which way to find notes and highlights, asked at each new read. */
  source: () => FriendNotesSource;
  /**
   * The translation whose book list names the chapters a `per-chapter`
   * read goes through. Notes are filed by book and chapter whatever the
   * translation, so any full Bible will do.
   */
  chapterListTranslation: () => string | undefined;
  /**
   * Translations whose highlights a `per-chapter` read looks in. Highlights
   * are marked per translation and there's no telling which ones a friend
   * used, so this is a guess: the ones this device has open.
   */
  highlightTranslations: () => readonly string[];
}

interface Content {
  annotations: Annotation[];
  highlights: StoredHighlight[];
}

const EMPTY: Content = { annotations: [], highlights: [] };

interface Entry {
  userId: string;
  source: FriendNotesSource;
  data: Signal<Content>;
  status: Signal<ContentLoadStatus>;
  progress: Signal<FriendContentProgress | null>;
  load: Promise<void> | null;
  loadedAtMs: number | null;
  loadFailed: boolean;
  /** Bumped when the friend is removed, so a read already out is dropped. */
  generation: number;
  view: FriendContent;
}

export function createFriendContentManager(
  options: CreateFriendContentManagerOptions
): FriendContentManager {
  const { os, bibleData } = options;
  const freshness = createFriendContentFreshness(options.friendReads);
  const entries = new Map<string, Entry>();

  /** Every page asked for, counted to compare the sources' request costs. */
  const listing =
    (entry: Entry, onRequest: () => void) =>
    (marker: string): Promise<ListedDataItem[]> =>
      freshness
        .read(entry.data, (progress) =>
          os.listAllDataByMarker(entry.userId, marker, () => {
            onRequest();
            progress();
          })
        )
        .then((result) => result.items);

  const readWholeMarkers = async (
    entry: Entry,
    onRequest: () => void
  ): Promise<Content> => {
    const list = listing(entry, onRequest);
    const [notes, highlights] = await Promise.all([
      list(ALL_ANNOTATIONS_MARKER),
      list(ALL_HIGHLIGHTS_MARKER),
    ]);
    return {
      annotations: annotationsOf(notes),
      highlights: storedHighlightsOf(highlights),
    };
  };

  const readPerChapter = async (
    entry: Entry,
    onRequest: () => void,
    publish: (content: Content) => void
  ): Promise<Content> => {
    const translation = options.chapterListTranslation();
    if (!translation) {
      throw new Error("No translation to list the Bible's chapters from");
    }
    const { books } = await bibleData.getTranslationBooks(translation);
    const chapters = books.flatMap((book) =>
      Array.from({ length: book.numberOfChapters }, (_, i) => ({
        bookId: book.id,
        chapterNumber: i + 1,
      }))
    );
    const translations = [...new Set(options.highlightTranslations())];
    const total = chapters.length + translations.length;
    let done = 0;
    entry.progress.value = { done, total };

    const list = listing(entry, onRequest);
    // One retry each: with over a thousand reads, a single dropped one
    // shouldn't fail the lot.
    const listWithRetry = (marker: string) =>
      list(marker).catch((error) => {
        if (error instanceof SkippedFriendRead) {
          throw error;
        }
        return list(marker);
      });
    const finished = () => {
      done++;
      entry.progress.value = { done, total };
    };

    const found: Content = { annotations: [], highlights: [] };
    // All asked for at once; the shared limit runs a few at a time. Settled
    // rather than raced, so nothing still lands after this read has ended.
    const results = await Promise.allSettled([
      ...chapters.map(({ bookId, chapterNumber }) =>
        listWithRetry(getAnnotationMarker(bookId, chapterNumber)).then(
          (items) => {
            finished();
            const notes = annotationsOf(items);
            if (notes.length > 0) {
              found.annotations = [...found.annotations, ...notes];
              publish(found);
            }
          }
        )
      ),
      ...translations.map((translationId) =>
        listWithRetry(`publicRead:highlights/${translationId}`).then(
          (items) => {
            finished();
            const highlights = storedHighlightsOf(items);
            if (highlights.length > 0) {
              found.highlights = [...found.highlights, ...highlights];
              publish(found);
            }
          }
        )
      ),
    ]);
    const failures = results.flatMap((result) =>
      result.status === "rejected" ? [result.reason as unknown] : []
    );
    if (failures.length > 0) {
      throw (
        failures.find((reason) => !(reason instanceof SkippedFriendRead)) ??
        failures[0]
      );
    }
    return found;
  };

  const runLoad = async (entry: Entry): Promise<void> => {
    const generation = entry.generation;
    const current = () => generation === entry.generation;
    const firstRead = entry.loadedAtMs === null;
    const startedMs = Date.now();
    let requests = 0;
    const onRequest = () => {
      requests++;
    };
    // A first read shows notes as they're found; a re-read swaps the whole
    // list once it's done, rather than emptying what's on screen.
    const publish = (content: Content) => {
      if (firstRead && current()) {
        entry.data.value = {
          annotations: sortAnnotationsByRecency(content.annotations),
          highlights: content.highlights,
        };
      }
    };

    try {
      let content: Content;
      switch (entry.source) {
        case "off":
          content = EMPTY;
          break;
        case "whole-marker":
          content = await readWholeMarkers(entry, onRequest);
          break;
        case "per-chapter":
          content = await readPerChapter(entry, onRequest, publish);
          break;
      }
      if (!current()) {
        return;
      }
      entry.data.value = {
        annotations: sortAnnotationsByRecency(content.annotations),
        highlights: content.highlights,
      };
      entry.loadedAtMs = Date.now();
      entry.loadFailed = false;
      entry.status.value = "ready";
      console.info(
        `[friend profile] ${entry.source}: ${content.annotations.length} notes and ${content.highlights.length} highlights in ${requests} requests, ${Date.now() - startedMs} ms`
      );
    } catch (error) {
      if (!current()) {
        return;
      }
      entry.loadFailed = true;
      if (error instanceof SkippedFriendRead) {
        // Left the screen while waiting its turn; read when it's back.
        return;
      }
      console.error(`Failed to read ${entry.userId}'s content:`, error);
      if (entry.loadedAtMs === null) {
        entry.status.value = "error";
      }
    } finally {
      if (current()) {
        entry.progress.value = null;
      }
    }
  };

  const startLoad = (entry: Entry) => {
    if (entry.loadedAtMs === null) {
      entry.status.value = "loading";
    }
    entry.load = runLoad(entry).finally(() => {
      entry.load = null;
    });
  };

  /**
   * Reads when the content comes on screen, or the app regains focus while
   * it's showing: the first time, after a failed read, or once what's
   * shown is stale (see `createFriendContentFreshness`).
   */
  const readIfDue = (entry: Entry) => {
    const due =
      entry.loadedAtMs === null ||
      entry.loadFailed ||
      isFriendContentStale(entry.loadedAtMs);
    if (!entry.load && due) {
      startLoad(entry);
    }
  };

  const createEntry = (userId: string, source: FriendNotesSource): Entry => {
    const entry = {
      userId,
      source,
      status: signal<ContentLoadStatus>("loading"),
      progress: signal<FriendContentProgress | null>(null),
      load: null,
      loadedAtMs: null,
      loadFailed: false,
      generation: 0,
    } as Omit<Entry, "data" | "view"> as Entry;
    entry.data = freshness.trackedSignal<Content>(EMPTY, () =>
      readIfDue(entry)
    );
    entry.view = {
      source,
      annotations: computed(() => entry.data.value.annotations),
      highlights: computed(() => entry.data.value.highlights),
      status: computed(() => entry.status.value),
      progress: computed(() => entry.progress.value),
      retry: () => {
        if (!entry.load) {
          startLoad(entry);
        }
      },
      highlightVerseText: createHighlightVerseText(
        bibleData,
        () => entry.data.peek().highlights
      ),
    };
    return entry;
  };

  const getFriendContent = (userId: string): FriendContent => {
    const source = options.source();
    const key = `${source}:${userId}`;
    let entry = entries.get(key);
    if (!entry) {
      entry = createEntry(userId, source);
      entries.set(key, entry);
    }
    return entry.view;
  };

  // Someone removed as a friend has their content dropped, so it isn't
  // shown again if they come back on screen some other way, and a read
  // still out for them is ignored when it lands.
  const stopFollowingFriends = effect(() => {
    if (!options.friendsLoaded.value) {
      return;
    }
    const friends = new Set(options.friendIds.value);
    for (const entry of entries.values()) {
      if (friends.has(entry.userId)) {
        continue;
      }
      entry.generation++;
      entry.data.value = EMPTY;
      entry.loadedAtMs = null;
      entry.loadFailed = false;
      entry.status.value = "loading";
      entry.progress.value = null;
    }
  });

  return { getFriendContent, dispose: stopFollowingFriends };
}
