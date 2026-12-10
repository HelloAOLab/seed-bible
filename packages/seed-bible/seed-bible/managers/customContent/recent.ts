import { resolveLinkMedia } from "../resolveLinkMedia";
import type {
  ContentItem,
  ContentRecentEntry,
  ContentRecentRecord,
} from "./schema";

/**
 * Most items kept per category (and for items with no category). A Today
 * section shows at most 6 of one category, so 6 per category is enough for
 * any section, and the record stays small however big the library is.
 */
export const RECENT_ITEMS_PER_CATEGORY = 6;

function toEntry(
  item: ContentItem,
  defaultAuthor?: string
): ContentRecentEntry {
  const author = item.author?.trim() || defaultAuthor?.trim();
  const first = item.references[0];
  return {
    itemId: item.id,
    url: item.url,
    ...(item.mediaUrl ? { mediaUrl: item.mediaUrl } : {}),
    mediaKind: resolveLinkMedia(item.mediaUrl ?? item.url).kind,
    title: item.title,
    ...(item.image ? { image: item.image } : {}),
    ...(author ? { author } : {}),
    categoryIds: item.categoryIds,
    ...(first
      ? {
          reference: {
            book: first.book,
            chapter: first.chapter,
            ...(first.endChapter ? { endChapter: first.endChapter } : {}),
            ...(first.verse ? { verse: first.verse } : {}),
            ...(first.endVerse ? { endVerse: first.endVerse } : {}),
          },
        }
      : {}),
    createdAt: item.createdAt,
  };
}

/**
 * The newest published items, newest first: up to
 * {@link RECENT_ITEMS_PER_CATEGORY} from each category, so a section showing
 * one category still fills when another category is much busier.
 */
export function buildRecentRecord(
  items: readonly ContentItem[],
  now: number,
  defaultAuthor?: string
): ContentRecentRecord {
  const published = items
    .filter((item) => item.status === "published")
    .sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
  const perCategory = new Map<string, number>();
  const kept = published.filter((item) => {
    const categories = item.categoryIds.length ? item.categoryIds : [""];
    const wanted = categories.some(
      (id) => (perCategory.get(id) ?? 0) < RECENT_ITEMS_PER_CATEGORY
    );
    if (wanted) {
      for (const id of categories) {
        perCategory.set(id, (perCategory.get(id) ?? 0) + 1);
      }
    }
    return wanted;
  });
  return {
    schemaVersion: 1,
    entries: kept.map((item) => toEntry(item, defaultAuthor)),
    updatedAt: now,
  };
}
