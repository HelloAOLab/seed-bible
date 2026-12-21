import { z } from "zod";
import { sliceReferenceByChapter, type ChapterSource } from "./chapterIndex";
import {
  PUBLIC_PLAYLIST_MARKER,
  PUBLIC_READING_PLAN_METADATA_MARKER,
  collectionFeaturedSchema,
  collectionPassagesSchema,
  contentChapterKey,
  type ContentCollectionRef,
} from "./schema";
import type { ContentRecordStore } from "./publish";

// A library's playlists and reading plans are shown in Discover beside the
// passages the owner gives them, through the same chapter records as its
// links. Publishing runs in the import worker too, which doesn't bundle the
// playlist and reading-plan managers, so this reads only the few fields it
// needs, and their pages' paths are spelled out here rather than built with
// the app's URL helpers.

/** The fields of a stored playlist or reading plan its chapter entries use. */
const storedCollectionSchema = z.object({
  title: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
  heroImageUrl: z.string().nullable().optional(),
  passages: collectionPassagesSchema,
  featured: collectionFeaturedSchema,
  featuredOnToday: collectionFeaturedSchema,
  /** Set on a playlist the library's owner hasn't published. */
  draft: z.boolean().optional(),
  /** A reading plan's; `"draft"` until the owner publishes it. */
  status: z.string().optional(),
  createdAtMs: z.number().optional(),
  updatedAtMs: z.number().optional(),
});

type StoredCollection = z.infer<typeof storedCollectionSchema>;

const PAGE_SEGMENTS: Record<ContentCollectionRef["kind"], string> = {
  playlist: "playlist",
  readingPlan: "reading-plan",
};

function parseStored(data: unknown): StoredCollection | null {
  const parsed = storedCollectionSchema.safeParse(data);
  return parsed.success ? parsed.data : null;
}

/** Whether readers can see it: the owner published it. */
function isPublished(
  stored: StoredCollection | null
): stored is StoredCollection {
  return !!stored && stored.draft !== true && stored.status !== "draft";
}

/** Whether a stored playlist or reading plan is published and featured on Today. */
export function isFeaturedOnToday(data: unknown): boolean {
  const stored = parseStored(data);
  return isPublished(stored) && stored.featuredOnToday === true;
}

/**
 * The chapters a stored playlist or reading plan is shown on in Discover:
 * none while it's a draft or has no passages.
 */
export function collectionChapterKeys(data: unknown): Set<string> {
  const keys = new Set<string>();
  const stored = parseStored(data);
  if (!isPublished(stored)) {
    return keys;
  }
  for (const passage of stored.passages ?? []) {
    for (const slice of sliceReferenceByChapter(passage)) {
      keys.add(contentChapterKey(slice.book, slice.chapter));
    }
  }
  return keys;
}

/** A published playlist or reading plan, shaped like an item for its chapters. */
function toChapterSource(
  kind: ContentCollectionRef["kind"],
  recordName: string,
  id: string,
  stored: StoredCollection
): ChapterSource {
  const locator = `${recordName}.${id}`;
  return {
    id: `${kind}.${id}`,
    url: `/en/${PAGE_SEGMENTS[kind]}/${encodeURIComponent(locator)}`,
    status: "published",
    title: stored.title?.trim() ?? "",
    description: stored.description ?? "",
    ...(stored.heroImageUrl ? { image: stored.heroImageUrl } : {}),
    categoryIds: [],
    ...(stored.featured ? { featured: true } : {}),
    ...(stored.featuredOnToday ? { featuredOnToday: true } : {}),
    references: (stored.passages ?? []).map((passage) => ({
      ...passage,
      source: "owner" as const,
      confidence: 1,
    })),
    createdAt: stored.createdAtMs ?? 0,
    updatedAt: stored.updatedAtMs ?? 0,
    collection: { kind, locator },
  };
}

/**
 * The library's published playlists and reading plans, as chapter sources.
 * Ones without passages are on no chapter, but are still featured on Today.
 * Ones that don't parse are left out.
 */
export async function loadCollectionChapterSources(
  store: ContentRecordStore,
  recordName: string
): Promise<ChapterSource[]> {
  const [playlists, plans] = await Promise.all([
    store.listByMarker(recordName, PUBLIC_PLAYLIST_MARKER),
    store.listByMarker(recordName, PUBLIC_READING_PLAN_METADATA_MARKER),
  ]);
  const sources: ChapterSource[] = [];
  for (const entry of playlists) {
    const stored = parseStored(entry.data);
    if (isPublished(stored)) {
      sources.push(
        toChapterSource("playlist", recordName, entry.address, stored)
      );
    }
  }
  for (const entry of plans) {
    const stored = parseStored(entry.data);
    const address = entry.address.replace(/_metadata$/, "");
    if (isPublished(stored) && address !== entry.address) {
      sources.push(toChapterSource("readingPlan", recordName, address, stored));
    }
  }
  return sources;
}
