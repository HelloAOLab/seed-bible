import {
  buildChapterRecord,
  itemsByChapter,
  type ChapterSource,
  countPublishedChapters,
  paginateChapterRecord,
  publishedChapterKeys,
} from "./chapterIndex";
import {
  collectionChapterKeys,
  isFeaturedCollection,
  loadCollectionChapterSources,
} from "./collectionChapters";
import { buildFeaturedRecord } from "./featured";
import { buildRecentRecord } from "./recent";
import {
  CONTENT_CHAPTER_INDEX_ADDRESS,
  CONTENT_FEATURED_ADDRESS,
  CONTENT_RECENT_ADDRESS,
  CONTENT_CHAPTER_MARKER,
  CONTENT_ITEM_MARKER,
  CONTENT_LIBRARY_MARKER,
  CONTENT_MANIFEST_ADDRESS,
  contentChapterAddress,
  contentChapterIndexSchema,
  contentItemSchema,
  contentLibraryManifestSchema,
  parseContentChapterAddress,
  parseContentChapterKey,
  type ContentChapterIndex,
  type ContentItem,
  type ContentLibraryManifest,
} from "./schema";

/** The outcome of a CasualOS data call, as both the SDK and the worker's client report it. */
export type StoreResult =
  | { success: true; data?: unknown }
  | { success: false; errorCode: string; errorMessage?: string };

/**
 * The few CasualOS data calls publishing needs. The browser backs it with
 * the SDK (`OsManager`), the import worker with its own HTTP client, so
 * both publish with exactly this code.
 */
export interface ContentRecordStore {
  getData: (recordName: string, address: string) => Promise<StoreResult>;
  recordData: (
    recordName: string,
    address: string,
    data: unknown,
    marker: string
  ) => Promise<StoreResult>;
  eraseData: (recordName: string, address: string) => Promise<StoreResult>;
  listByMarker: (
    recordName: string,
    marker: string
  ) => Promise<{ address: string; data: unknown }[]>;
}

/** Thrown when CasualOS refuses a library read or write; `code` is its error code. */
export class ContentLibraryError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
    this.name = "ContentLibraryError";
  }
}

/** Fails loudly on a refused write, so nobody reports unsaved work as saved. */
export function assertStored(result: StoreResult, what: string): void {
  if (!result.success) {
    throw new ContentLibraryError(
      result.errorCode,
      `Failed to ${what}: ${result.errorMessage ?? result.errorCode}`
    );
  }
}

export async function readLibraryManifest(
  store: ContentRecordStore,
  recordName: string
): Promise<ContentLibraryManifest> {
  const result = await store.getData(recordName, CONTENT_MANIFEST_ADDRESS);
  if (!result.success) {
    throw new ContentLibraryError(
      result.errorCode === "data_not_found"
        ? "library_not_found"
        : result.errorCode,
      "The content library could not be read."
    );
  }
  const parsed = contentLibraryManifestSchema.safeParse(result.data);
  if (!parsed.success) {
    throw new ContentLibraryError(
      "invalid_library",
      "The content library's manifest is invalid."
    );
  }
  return parsed.data;
}

/** Every item in the library that parses; anything else is skipped with a warning. */
export async function loadLibraryItems(
  store: ContentRecordStore,
  recordName: string
): Promise<ContentItem[]> {
  const entries = await store.listByMarker(recordName, CONTENT_ITEM_MARKER);
  const items: ContentItem[] = [];
  for (const entry of entries) {
    const parsed = contentItemSchema.safeParse(entry.data);
    if (parsed.success) {
      items.push(parsed.data);
    } else {
      console.warn("Skipping invalid content item:", entry.address);
    }
  }
  return items;
}

/**
 * Rewrites the given chapters from `items`, then the chapter index, and
 * returns the saved index. Items are saved before this runs,
 * so a failure partway leaves the items right and the index repairable by
 * publishing again with `full`.
 *
 * `full` rewrites every chapter that has a record now or should have one,
 * which also erases records left behind for chapters nothing points at.
 */
/**
 * Chapters rebuilt at once. A full rebuild of a big library touches
 * hundreds of chapters, and one at a time it could run past the worker's
 * time limit; a few at once stays gentle on CasualOS.
 */
const PARALLEL_CHAPTER_WRITES = 4;

/**
 * Runs `run` for each value, at most `limit` at once. After a failure no
 * more are started; the ones running finish, then the first error is thrown.
 */
async function inParallel<T>(
  values: readonly T[],
  limit: number,
  run: (value: T) => Promise<void>
): Promise<void> {
  let next = 0;
  let failure: { error: unknown } | null = null;
  const lane = async (): Promise<void> => {
    while (!failure && next < values.length) {
      const value = values[next++]!;
      try {
        await run(value);
      } catch (error) {
        failure ??= { error };
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, values.length) }, lane)
  );
  if (failure) {
    throw (failure as { error: unknown }).error;
  }
}

export async function publishChapters(
  store: ContentRecordStore,
  recordName: string,
  options: {
    keys?: Iterable<string>;
    full?: boolean;
    items?: readonly ContentItem[];
    /**
     * The library's published playlists and reading plans, as chapter
     * sources; read from the library when not given.
     */
    collections?: readonly ChapterSource[];
    /** The library's default author; read from its manifest when not given. */
    defaultAuthor?: string | null;
    now?: number;
  }
): Promise<ContentChapterIndex> {
  const now = options.now ?? Date.now();
  const items = options.items ?? (await loadLibraryItems(store, recordName));
  const sources: readonly ChapterSource[] = [
    ...items,
    ...(options.collections ??
      (await loadCollectionChapterSources(store, recordName))),
  ];
  const defaultAuthor =
    options.defaultAuthor !== undefined
      ? (options.defaultAuthor ?? undefined)
      : await readLibraryManifest(store, recordName).then(
          (manifest) => manifest.defaultAuthor,
          // Chapters still rebuild without it; items keep their own authors.
          () => undefined
        );
  const keys = new Set(options.keys ?? []);
  /** Pages each chapter has stored now, so pages it no longer needs are erased. */
  const storedPages = new Map<string, number>();
  let pages: Record<string, number> = {};
  if (options.full) {
    // A full rebuild is how a broken index gets repaired, so it doesn't
    // read the old one: it finds every stored page by listing them.
    const existing = await store.listByMarker(
      recordName,
      CONTENT_CHAPTER_MARKER
    );
    for (const entry of existing) {
      const parsed = parseContentChapterAddress(entry.address);
      if (parsed) {
        keys.add(parsed.key);
        storedPages.set(
          parsed.key,
          Math.max(storedPages.get(parsed.key) ?? 1, parsed.page)
        );
      }
    }
    for (const source of sources) {
      for (const key of publishedChapterKeys(source)) {
        keys.add(key);
      }
    }
  } else {
    pages = { ...(await readChapterIndex(store, recordName)).pages };
  }

  const byChapter = itemsByChapter(sources);
  const rebuild = async (key: string): Promise<void> => {
    const chapter = parseContentChapterKey(key);
    if (!chapter) {
      return;
    }
    const built = buildChapterRecord(
      byChapter.get(key) ?? [],
      chapter.book,
      chapter.chapter,
      now,
      defaultAuthor
    );
    const written = built ? paginateChapterRecord(built) : [];
    for (const [position, page] of written.entries()) {
      assertStored(
        await store.recordData(
          recordName,
          contentChapterAddress(chapter.book, chapter.chapter, position + 1),
          page,
          CONTENT_CHAPTER_MARKER
        ),
        `update ${key}`
      );
    }
    const before = Math.max(storedPages.get(key) ?? 1, pages[key] ?? 1);
    for (let page = written.length + 1; page <= before; page++) {
      const erased = await store.eraseData(
        recordName,
        contentChapterAddress(chapter.book, chapter.chapter, page)
      );
      if (!erased.success && erased.errorCode !== "data_not_found") {
        assertStored(erased, `clear ${key}`);
      }
    }
    if (written.length > 1) {
      pages[key] = written.length;
    } else {
      delete pages[key];
    }
  };
  await inParallel([...keys], PARALLEL_CHAPTER_WRITES, rebuild);

  const chapters = countPublishedChapters(sources);
  const pagedChapters = Object.fromEntries(
    Object.entries(pages).filter(([key]) => chapters[key])
  );
  const index: ContentChapterIndex = {
    schemaVersion: 1,
    chapters,
    ...(Object.keys(pagedChapters).length > 0 ? { pages: pagedChapters } : {}),
    updatedAt: now,
  };
  assertStored(
    await store.recordData(
      recordName,
      CONTENT_CHAPTER_INDEX_ADDRESS,
      index,
      CONTENT_LIBRARY_MARKER
    ),
    "save the chapter index"
  );
  // Only Today's sections read these, and the chapters they summarize are
  // already out, so a failed write is no reason to call the publish a
  // failure. The next publish writes them again.
  const summaries = [
    {
      address: CONTENT_RECENT_ADDRESS,
      data: buildRecentRecord(items, now, defaultAuthor),
      what: "recent items",
    },
    {
      address: CONTENT_FEATURED_ADDRESS,
      data: buildFeaturedRecord(sources, now, defaultAuthor),
      what: "featured content",
    },
  ];
  for (const { address, data, what } of summaries) {
    try {
      assertStored(
        await store.recordData(
          recordName,
          address,
          data,
          CONTENT_LIBRARY_MARKER
        ),
        `save the ${what}`
      );
    } catch (error) {
      console.warn(`Could not update the library's ${what}`, error);
    }
  }
  return index;
}

/** The library's published chapter counts; empty when nothing was ever published. */
export async function readChapterIndex(
  store: ContentRecordStore,
  recordName: string
): Promise<ContentChapterIndex> {
  const result = await store.getData(recordName, CONTENT_CHAPTER_INDEX_ADDRESS);
  if (!result.success) {
    if (result.errorCode === "data_not_found") {
      return { schemaVersion: 1, chapters: {}, updatedAt: 0 };
    }
    throw new ContentLibraryError(
      result.errorCode,
      "The content library's chapter index could not be read."
    );
  }
  const parsed = contentChapterIndexSchema.safeParse(result.data);
  if (!parsed.success) {
    throw new ContentLibraryError(
      "invalid_library",
      "The content library's chapter index is invalid."
    );
  }
  return parsed.data;
}

/**
 * Rebuilds the chapters a library's playlist or reading plan was shown on
 * (`before`, as stored until now) and is shown on now (`after`), so Discover
 * follows it being published, unpublished, renamed or given other passages.
 * Does nothing when it's on no chapter and isn't featured either way.
 */
export async function publishCollectionChange(
  store: ContentRecordStore,
  recordName: string,
  before: unknown,
  after: unknown
): Promise<void> {
  const keys = new Set([
    ...collectionChapterKeys(before),
    ...collectionChapterKeys(after),
  ]);
  // One featured without passages is on no chapter, but Today lists it.
  if (
    keys.size > 0 ||
    isFeaturedCollection(before) ||
    isFeaturedCollection(after)
  ) {
    await publishChapters(store, recordName, { keys });
  }
}

/** What's stored at `address` now, or null when nothing is (or it can't be read). */
export async function readStoredData(
  store: ContentRecordStore,
  recordName: string,
  address: string
): Promise<unknown> {
  const result = await store.getData(recordName, address);
  return result.success ? (result.data ?? null) : null;
}

/**
 * Saves a library's playlist or reading plan with `write`, then rebuilds the
 * chapters it was or now is shown on. `address` is where the entry with its
 * passages is stored (a reading plan's metadata). The save stands even when
 * the chapters can't be rebuilt; publishing anything else in the library, or
 * rebuilding its index, catches them up.
 */
export async function saveCollection(
  store: ContentRecordStore,
  recordName: string,
  address: string,
  after: unknown,
  write: () => Promise<void>
): Promise<void> {
  const before = await readStoredData(store, recordName, address).catch(
    () => null
  );
  await write();
  try {
    await publishCollectionChange(store, recordName, before, after);
  } catch (error) {
    console.warn("Couldn't update Discover for the library's change", error);
  }
}
