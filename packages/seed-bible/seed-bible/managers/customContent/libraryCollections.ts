import { omit } from "es-toolkit";
import { PlaylistSchema, type Playlist } from "../PlaylistManager";
import {
  ReadingPlanMetadataSchema,
  ReadingPlanSchema,
  type ReadingPlan,
  type ReadingPlanMetadata,
} from "../ReadingPlansManager";
import {
  ContentLibraryError,
  assertStored,
  saveCollection,
  type ContentRecordStore,
} from "./publish";
import {
  CONTENT_PLAYLIST_DRAFT_MARKER,
  CONTENT_READING_PLAN_DRAFT_MARKER,
  CONTENT_READING_PLAN_DRAFT_METADATA_MARKER,
  PUBLIC_PLAYLIST_MARKER,
  PUBLIC_READING_PLAN_MARKER,
  FEATURED_FIELDS,
  PUBLIC_READING_PLAN_METADATA_MARKER,
  playlistMarker,
  readingPlanMarkers,
  type ContentPassage,
  type FeaturedPlace,
} from "./schema";

/**
 * Every marker a library's playlists and reading plans are stored under,
 * drafts and published, so deleting a library can find them all.
 */
export const LIBRARY_COLLECTION_MARKERS = [
  PUBLIC_PLAYLIST_MARKER,
  CONTENT_PLAYLIST_DRAFT_MARKER,
  PUBLIC_READING_PLAN_MARKER,
  PUBLIC_READING_PLAN_METADATA_MARKER,
  CONTENT_READING_PLAN_DRAFT_MARKER,
  CONTENT_READING_PLAN_DRAFT_METADATA_MARKER,
] as const;

export interface LibraryCollections {
  /** Drafts and published, most recently changed first. */
  playlists: Playlist[];
  /** Drafts and published, most recently changed first. */
  readingPlans: ReadingPlanMetadata[];
}

const newestFirst = <T extends { updatedAtMs: number }>(list: T[]): T[] =>
  list.sort((a, b) => b.updatedAtMs - a.updatedAtMs);

/**
 * The library's playlists and reading plans. Whether each is published is
 * read from the marker it's stored under, since that's what decides who can
 * open it. Entries that don't parse are skipped with a warning.
 */
export async function loadLibraryCollections(
  store: ContentRecordStore,
  recordName: string
): Promise<LibraryCollections> {
  const [published, drafts, publishedPlans, draftPlans] = await Promise.all([
    store.listByMarker(recordName, PUBLIC_PLAYLIST_MARKER),
    store.listByMarker(recordName, CONTENT_PLAYLIST_DRAFT_MARKER),
    store.listByMarker(recordName, PUBLIC_READING_PLAN_METADATA_MARKER),
    store.listByMarker(recordName, CONTENT_READING_PLAN_DRAFT_METADATA_MARKER),
  ]);

  const playlists: Playlist[] = [];
  for (const [entries, draft] of [
    [published, false],
    [drafts, true],
  ] as const) {
    for (const entry of entries) {
      const parsed = PlaylistSchema.safeParse(entry.data);
      if (!parsed.success) {
        console.warn("Skipping invalid library playlist:", entry.address);
        continue;
      }
      const { draft: _stored, ...playlist } = parsed.data;
      playlists.push(draft ? { ...playlist, draft: true } : playlist);
    }
  }

  return {
    playlists: newestFirst(playlists),
    readingPlans: newestFirst([
      ...parsePlans(publishedPlans, "complete"),
      ...parsePlans(draftPlans, "draft"),
    ]),
  };
}

function parsePlans(
  entries: Awaited<ReturnType<ContentRecordStore["listByMarker"]>>,
  status: ReadingPlanMetadata["status"]
): ReadingPlanMetadata[] {
  return entries.flatMap((entry) => {
    const parsed = ReadingPlanMetadataSchema.safeParse(entry.data);
    if (!parsed.success) {
      console.warn("Skipping invalid library reading plan:", entry.address);
      return [];
    }
    return [{ ...parsed.data, status }];
  });
}

/** Just the library's published reading plans, most recently changed first. */
export async function loadPublishedLibraryReadingPlans(
  store: ContentRecordStore,
  recordName: string
): Promise<ReadingPlanMetadata[]> {
  return newestFirst(
    parsePlans(
      await store.listByMarker(recordName, PUBLIC_READING_PLAN_METADATA_MARKER),
      "complete"
    )
  );
}

async function readEntry(
  store: ContentRecordStore,
  recordName: string,
  address: string,
  what: string
): Promise<unknown> {
  const result = await store.getData(recordName, address);
  if (!result.success) {
    throw new ContentLibraryError(
      result.errorCode,
      `The ${what} could not be read.`
    );
  }
  return result.data;
}

/**
 * Publishes a library's playlist, so anyone with its link can open it, or
 * takes it back to a draft only the library's owner can open.
 */
export async function setLibraryPlaylistPublished(
  store: ContentRecordStore,
  recordName: string,
  id: string,
  published: boolean,
  now = Date.now()
): Promise<Playlist> {
  const { draft: _stored, ...rest } = await readPlaylist(store, recordName, id);
  return writePlaylist(
    store,
    recordName,
    { ...rest, ...(published ? {} : { draft: true }), updatedAtMs: now },
    published ? "publish the playlist" : "unpublish the playlist"
  );
}

async function readPlaylist(
  store: ContentRecordStore,
  recordName: string,
  id: string
): Promise<Playlist> {
  const parsed = PlaylistSchema.safeParse(
    await readEntry(store, recordName, id, "playlist")
  );
  if (!parsed.success) {
    throw new ContentLibraryError(
      "invalid_playlist",
      "The playlist is invalid."
    );
  }
  return parsed.data;
}

/** Saves a library's playlist, and the chapters Discover shows it on. */
async function writePlaylist(
  store: ContentRecordStore,
  recordName: string,
  playlist: Playlist,
  what: string
): Promise<Playlist> {
  await saveCollection(store, recordName, playlist.id, playlist, async () =>
    assertStored(
      await store.recordData(
        recordName,
        playlist.id,
        playlist,
        playlistMarker(playlist)
      ),
      what
    )
  );
  return playlist;
}

/**
 * Publishes a library's reading plan, or takes it back to a draft. A plan is
 * only published with a title and something to read, as the plan editor
 * asks; publishing drops the sessions left empty, as finishing it there does.
 */
export async function setLibraryReadingPlanPublished(
  store: ContentRecordStore,
  recordName: string,
  address: string,
  published: boolean,
  now = Date.now()
): Promise<ReadingPlanMetadata> {
  const stored = await readReadingPlan(store, recordName, address);
  const sessions = published
    ? stored.sessions.filter((session) => session.readings.length > 0)
    : stored.sessions;
  if (published && (!stored.title?.trim() || sessions.length === 0)) {
    throw new ContentLibraryError(
      "reading_plan_incomplete",
      "Give the plan a title and at least one reading before publishing it."
    );
  }
  return writeReadingPlan(
    store,
    recordName,
    {
      ...stored,
      status: published ? "complete" : "draft",
      ...(published ? { publishedAtMs: stored.publishedAtMs ?? now } : {}),
      sessions,
      updatedAtMs: now,
    },
    published ? "publish the reading plan" : "unpublish the reading plan"
  );
}

async function readReadingPlan(
  store: ContentRecordStore,
  recordName: string,
  address: string
): Promise<ReadingPlan> {
  const parsed = ReadingPlanSchema.safeParse(
    await readEntry(store, recordName, address, "reading plan")
  );
  if (!parsed.success) {
    throw new ContentLibraryError(
      "invalid_reading_plan",
      "The reading plan is invalid."
    );
  }
  return parsed.data;
}

/**
 * Saves a library's reading plan, and the chapters Discover shows it on.
 * The plan first, then the metadata lists read, as the plan editor saves
 * them: a failure between the two leaves the list behind, never ahead.
 */
async function writeReadingPlan(
  store: ContentRecordStore,
  recordName: string,
  plan: ReadingPlan,
  what: string
): Promise<ReadingPlanMetadata> {
  const markers = readingPlanMarkers(plan);
  const metadata = omit(plan, ["sessions"]);
  await saveCollection(
    store,
    recordName,
    `${plan.address}_metadata`,
    metadata,
    async () => {
      assertStored(
        await store.recordData(recordName, plan.address, plan, markers.plan),
        what
      );
      assertStored(
        await store.recordData(
          recordName,
          `${plan.address}_metadata`,
          metadata,
          markers.metadata
        ),
        what
      );
    }
  );
  return metadata;
}

/**
 * Sets the passages Discover shows a library's playlist beside once it's
 * published. An empty list shows it beside none.
 */
export async function setLibraryPlaylistPassages(
  store: ContentRecordStore,
  recordName: string,
  id: string,
  passages: readonly ContentPassage[],
  now = Date.now()
): Promise<Playlist> {
  const { passages: _old, ...rest } = await readPlaylist(store, recordName, id);
  return writePlaylist(
    store,
    recordName,
    {
      ...rest,
      ...(passages.length > 0 ? { passages: [...passages] } : {}),
      updatedAtMs: now,
    },
    "save the passages"
  );
}

/** The same for a library's reading plan. */
export async function setLibraryReadingPlanPassages(
  store: ContentRecordStore,
  recordName: string,
  address: string,
  passages: readonly ContentPassage[],
  now = Date.now()
): Promise<ReadingPlanMetadata> {
  const { passages: _old, ...rest } = await readReadingPlan(
    store,
    recordName,
    address
  );
  return writeReadingPlan(
    store,
    recordName,
    {
      ...rest,
      ...(passages.length > 0 ? { passages: [...passages] } : {}),
      updatedAtMs: now,
    },
    "save the passages"
  );
}

/**
 * `stored` with what's featured in `place` set to `featured`: the field is
 * left out rather than false when it isn't.
 */
function withFeatured<T extends object>(
  stored: T,
  place: FeaturedPlace,
  featured: boolean
): T {
  const field = FEATURED_FIELDS[place];
  const { [field]: _old, ...rest } = stored as Record<string, unknown>;
  return { ...rest, ...(featured ? { [field]: true } : {}) } as T;
}

/**
 * Features a library's playlist in `place`, which shows it there once it's
 * published, or stops featuring it there.
 */
export async function setLibraryPlaylistFeatured(
  store: ContentRecordStore,
  recordName: string,
  id: string,
  place: FeaturedPlace,
  featured: boolean,
  now = Date.now()
): Promise<Playlist> {
  const stored = await readPlaylist(store, recordName, id);
  return writePlaylist(
    store,
    recordName,
    { ...withFeatured(stored, place, featured), updatedAtMs: now },
    featured ? "feature the playlist" : "stop featuring the playlist"
  );
}

/** The same for a library's reading plan. */
export async function setLibraryReadingPlanFeatured(
  store: ContentRecordStore,
  recordName: string,
  address: string,
  place: FeaturedPlace,
  featured: boolean,
  now = Date.now()
): Promise<ReadingPlanMetadata> {
  const stored = await readReadingPlan(store, recordName, address);
  return writeReadingPlan(
    store,
    recordName,
    { ...withFeatured(stored, place, featured), updatedAtMs: now },
    featured ? "feature the reading plan" : "stop featuring the reading plan"
  );
}

async function eraseEntry(
  store: ContentRecordStore,
  recordName: string,
  address: string,
  what: string
): Promise<void> {
  const result = await store.eraseData(recordName, address);
  if (!result.success && result.errorCode !== "data_not_found") {
    assertStored(result, `delete the ${what}`);
  }
}

/** Erases a library's playlist, and takes it off Discover's chapters. */
export async function deleteLibraryPlaylist(
  store: ContentRecordStore,
  recordName: string,
  id: string
): Promise<void> {
  await saveCollection(store, recordName, id, null, () =>
    eraseEntry(store, recordName, id, "playlist")
  );
}

/** Erases the plan's metadata first, so no list shows a plan that's gone. */
export async function deleteLibraryReadingPlan(
  store: ContentRecordStore,
  recordName: string,
  address: string
): Promise<void> {
  await saveCollection(
    store,
    recordName,
    `${address}_metadata`,
    null,
    async () => {
      await eraseEntry(
        store,
        recordName,
        `${address}_metadata`,
        "reading plan"
      );
      await eraseEntry(store, recordName, address, "reading plan");
    }
  );
}
