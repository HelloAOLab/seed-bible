import { resolveLinkMedia } from "../resolveLinkMedia";
import { trimDescription, type ChapterSource } from "./chapterIndex";
import { toEntryReference } from "./recent";
import type { ContentFeaturedEntry, ContentFeaturedRecord } from "./schema";

function toEntry(
  source: ChapterSource,
  defaultAuthor?: string
): ContentFeaturedEntry {
  const author = source.author?.trim() || defaultAuthor?.trim();
  const first = source.references[0];
  const description = trimDescription(source.description);
  return {
    itemId: source.id,
    url: source.url,
    ...(source.collection
      ? { collection: source.collection }
      : {
          ...(source.mediaUrl ? { mediaUrl: source.mediaUrl } : {}),
          mediaKind: resolveLinkMedia(source.mediaUrl ?? source.url).kind,
          ...(source.playInline === false ? { playInline: false } : {}),
        }),
    title: source.title,
    ...(description ? { description } : {}),
    ...(source.image ? { image: source.image } : {}),
    ...(author ? { author } : {}),
    ...(first ? { reference: toEntryReference(first) } : {}),
    createdAt: source.createdAt,
  };
}

/**
 * Every published link, playlist and reading plan the owner featured on
 * Today, newest first. Owners feature a handful of things, so all of them are kept.
 */
export function buildFeaturedRecord(
  sources: readonly ChapterSource[],
  now: number,
  defaultAuthor?: string
): ContentFeaturedRecord {
  const featured = sources
    .filter((source) => source.featuredOnToday && source.status === "published")
    .sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
  return {
    schemaVersion: 1,
    entries: featured.map((source) => toEntry(source, defaultAuthor)),
    updatedAt: now,
  };
}
