import {
  computed,
  effect,
  signal,
  type ReadonlySignal,
  type Signal,
} from "@preact/signals";
import { annotationsOf, type Annotation } from "./AnnotationsManager";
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
} from "./friendContentMarkers";
import type { CasualOSManager } from "./OsManager";
import {
  sortAnnotationsByRecency,
  type ContentLoadStatus,
} from "./YourContentManager";

/**
 * One friend's notes and highlights, as their profile page shows them. Found
 * by the whole-Bible markers (see `friendContentMarkers.ts`), so it has only
 * what the friend saved, or had backfilled, on a version that writes them.
 */
export interface FriendContent {
  /** Their notes, newest first. Reading it is what starts the read. */
  annotations: ReadonlySignal<Annotation[]>;
  highlights: ReadonlySignal<StoredHighlight[]>;
  /**
   * `loading` until the first read lands, then `ready`; `error` when the
   * last read failed and nothing had been read before it. A re-read that
   * fails keeps what's shown and stays `ready`.
   */
  status: ReadonlySignal<ContentLoadStatus>;
  /** Reads again now, after a failure. Reading starts on its own otherwise. */
  retry: () => void;
  /** The words their highlights are of, for search; kept per friend. */
  highlightVerseText: HighlightVerseText;
}

export interface FriendContentManager {
  /**
   * The content of `userId`, a friend. The same object for the same friend,
   * so a screen can hold on to it.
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
  bibleData: HighlightVerseTextSource;
}

interface Content {
  annotations: Annotation[];
  highlights: StoredHighlight[];
}

const EMPTY: Content = { annotations: [], highlights: [] };

interface Entry {
  userId: string;
  data: Signal<Content>;
  status: Signal<ContentLoadStatus>;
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

  const readContent = async (entry: Entry): Promise<Content> => {
    const list = (marker: string) =>
      freshness
        .read(entry.data, (progress) =>
          os.listAllDataByMarker(entry.userId, marker, progress)
        )
        .then((result) => result.items);
    const [notes, highlights] = await Promise.all([
      list(ALL_ANNOTATIONS_MARKER),
      list(ALL_HIGHLIGHTS_MARKER),
    ]);
    return {
      annotations: annotationsOf(notes),
      highlights: storedHighlightsOf(highlights),
    };
  };

  const runLoad = async (entry: Entry): Promise<void> => {
    const generation = entry.generation;
    const current = () => generation === entry.generation;

    try {
      const content = await readContent(entry);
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
    }
  };

  const isFriend = (userId: string) =>
    options.friendsLoaded.peek() && options.friendIds.peek().includes(userId);

  const startLoad = (entry: Entry) => {
    const generation = entry.generation;
    if (entry.loadedAtMs === null) {
      entry.status.value = "loading";
    }
    entry.load = runLoad(entry).finally(() => {
      entry.load = null;
      // Removed and added back while this read was out: it was thrown away,
      // and a screen still showing them is waiting on one that isn't.
      if (entry.generation !== generation && isFriend(entry.userId)) {
        freshness.refreshOnScreen();
      }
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

  const createEntry = (userId: string): Entry => {
    const entry = {
      userId,
      status: signal<ContentLoadStatus>("loading"),
      load: null,
      loadedAtMs: null,
      loadFailed: false,
      generation: 0,
    } as Omit<Entry, "data" | "view"> as Entry;
    entry.data = freshness.trackedSignal<Content>(EMPTY, () =>
      readIfDue(entry)
    );
    entry.view = {
      annotations: computed(() => entry.data.value.annotations),
      highlights: computed(() => entry.data.value.highlights),
      status: computed(() => entry.status.value),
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
    let entry = entries.get(userId);
    if (!entry) {
      entry = createEntry(userId);
      entries.set(userId, entry);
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
    }
  });

  return { getFriendContent, dispose: stopFollowingFriends };
}
