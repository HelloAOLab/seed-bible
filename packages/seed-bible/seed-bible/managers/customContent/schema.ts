import { z } from "zod";

/**
 * A content library lives in its own CasualOS record, one per Customization,
 * so these addresses are relative to that record rather than prefixed.
 * See `docs/custom-content-database.md` §4.
 */
export const CONTENT_MANIFEST_ADDRESS = "manifest";
/**
 * Published item counts per chapter. Separate from the manifest so the
 * publisher and the editor never write the same entry: the editor owns the
 * manifest's settings, publishing owns these counts.
 */
export const CONTENT_CHAPTER_INDEX_ADDRESS = "chapters";

export const CONTENT_LIBRARY_MARKER = "publicRead:seedBibleContentLibrary";
/**
 * The newest published items, for the Today screen's "Recent" sections.
 * Written by publishing alongside the chapter index, so it's public too.
 */
export const CONTENT_RECENT_ADDRESS = "recent";
/**
 * Every published item, playlist and reading plan the owner featured on
 * Today (`featuredOnToday`), for the Today screen's "Featured" sections. Written with the recent items.
 */
export const CONTENT_FEATURED_ADDRESS = "featured";
/** Where the import worker reports on the library's latest import. */
export const CONTENT_IMPORT_STATUS_ADDRESS = "importStatus";
/**
 * What the import worker writes to prove the owner may change the library
 * before it queues anything. Its own entry, so a refused start never
 * replaces a real import's summary in `importStatus`.
 */
export const CONTENT_IMPORT_ACCESS_ADDRESS = "importAccess";
export const CONTENT_IMPORT_STATUS_MARKER = "seedBibleContentImport";
/** Items hold review state and owner notes, so only the owner reads them. */
/** What every library's record name starts with: the prefix and a uuid. */
export const CONTENT_RECORD_PREFIX = "seedbible-content-";

export const CONTENT_ITEM_MARKER = "seedBibleContentItem";

/** Whether a record is a content library's, rather than a person's own. */
export function isContentLibraryRecord(recordName: string): boolean {
  return recordName.startsWith(CONTENT_RECORD_PREFIX);
}

/**
 * A library's playlists and reading plans are stored in its record the way a
 * person's are stored in theirs, so their pages and share links work the
 * same. Published ones carry the same public markers a person's do; drafts
 * carry these instead, which only the library's owner can read.
 */
export const CONTENT_PLAYLIST_DRAFT_MARKER = "seedBibleContentPlaylistDraft";
export const CONTENT_READING_PLAN_DRAFT_MARKER =
  "seedBibleContentReadingPlanDraft";
export const CONTENT_READING_PLAN_DRAFT_METADATA_MARKER =
  "seedBibleContentReadingPlanDraftMetadata";

export const PUBLIC_PLAYLIST_MARKER = "publicRead:playlists";
export const PUBLIC_READING_PLAN_MARKER = "publicRead:readingPlan";
export const PUBLIC_READING_PLAN_METADATA_MARKER =
  "publicRead:readingPlanMetadata";

/**
 * The marker a playlist is saved with. Only a library's playlist can be a
 * draft; a person's own are public as soon as they're saved.
 */
export function playlistMarker(playlist: {
  recordName: string;
  draft?: boolean;
}): string {
  return playlist.draft && isContentLibraryRecord(playlist.recordName)
    ? CONTENT_PLAYLIST_DRAFT_MARKER
    : PUBLIC_PLAYLIST_MARKER;
}

/**
 * The markers a reading plan and its metadata are saved with. A person's
 * drafts keep the public markers they always had (only their own lists show
 * them); a library's stay private until the owner publishes them.
 */
export function readingPlanMarkers(plan: {
  recordName: string;
  status: "draft" | "complete";
}): { plan: string; metadata: string } {
  return plan.status === "draft" && isContentLibraryRecord(plan.recordName)
    ? {
        plan: CONTENT_READING_PLAN_DRAFT_MARKER,
        metadata: CONTENT_READING_PLAN_DRAFT_METADATA_MARKER,
      }
    : {
        plan: PUBLIC_READING_PLAN_MARKER,
        metadata: PUBLIC_READING_PLAN_METADATA_MARKER,
      };
}
export const CONTENT_CHAPTER_MARKER = "publicRead:seedBibleContentChapter";

export function contentItemAddress(itemId: string): string {
  return `item.${itemId}`;
}

/** `"JHN.3"`: how chapters are keyed in the manifest and in chapter addresses. */
export function contentChapterKey(book: string, chapter: number): string {
  return `${book}.${chapter}`;
}

/**
 * Where a chapter's entries are stored. A chapter too big for one record
 * entry is split into pages: page 1 is `ch.JHN.3`, page 2 `ch.JHN.3.p2`.
 */
export function contentChapterAddress(
  book: string,
  chapter: number,
  page = 1
): string {
  const address = `ch.${contentChapterKey(book, chapter)}`;
  return page > 1 ? `${address}.p${page}` : address;
}

/** The chapter key and page a chapter address names, or null for anything else. */
export function parseContentChapterAddress(
  address: string
): { key: string; page: number } | null {
  const match = /^ch\.(.+?)(?:\.p(\d+))?$/.exec(address);
  if (!match || !parseContentChapterKey(match[1]!)) {
    return null;
  }
  const page = match[2] ? Number(match[2]) : 1;
  return page >= 1 ? { key: match[1]!, page } : null;
}

export function parseContentChapterKey(
  key: string
): { book: string; chapter: number } | null {
  const dot = key.lastIndexOf(".");
  const chapter = Number(key.slice(dot + 1));
  if (dot <= 0 || !Number.isInteger(chapter) || chapter < 1) {
    return null;
  }
  return { book: key.slice(0, dot), chapter };
}

// Caps keep one oversized item from bloating every chapter record it lands in.
export const MAX_CONTENT_TITLE_LENGTH = 300;
export const MAX_CONTENT_DESCRIPTION_LENGTH = 2000;
export const MAX_CONTENT_URL_LENGTH = 2048;
/** Longer than any video YouTube keeps (12 hours), well short of absurd. */
export const MAX_DURATION_SECONDS = 1_000_000;

export const contentCategorySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(100),
  description: z.string().max(500).optional(),
  hiddenByDefault: z.boolean().optional(),
  priority: z.number().optional(),
});

export type ContentCategory = z.infer<typeof contentCategorySchema>;

/**
 * Who an item is shown to, reading its passages:
 * - `default`: readers whose app language or Bible translation is in the
 *   item's language (everyone, when it has none);
 * - `translation`: only readers of the item's translation (`metadata.translation`),
 *   whatever its language;
 * - `always`: everyone.
 */
export const CONTENT_ITEM_FILTERS = [
  "default",
  "always",
  "translation",
] as const;

export type ContentItemFilter = (typeof CONTENT_ITEM_FILTERS)[number];

export const contentSiteSourceSchema = z.object({
  id: z.string().min(1),
  /** As the owner typed it, e.g. `gracecommunity.org/sermons/`. */
  site: z.string().min(1).max(500),
  include: z.array(z.string().max(200)).max(20),
  exclude: z.array(z.string().max(200)).max(20),
  lastImportedAt: z.number(),
  /** The newest crawl looked at, so the next check only needs newer ones. */
  newestCrawlId: z.string().min(1).max(100),
  /** The language given to every page imported from it. Absent: each page's own. */
  language: z.string().min(2).max(20).optional(),
  /** Who sees the pages imported from it (an item `filter`). Absent: the default. */
  filter: z.enum(CONTENT_ITEM_FILTERS).optional(),
  /** The translation, when `filter` is `translation`. */
  translation: z.string().min(1).max(100).optional(),
});

export type ContentSiteSource = z.infer<typeof contentSiteSourceSchema>;

export const contentLibraryManifestSchema = z.object({
  schemaVersion: z.literal(1),
  name: z.string().min(1).max(200),
  /** The Customization this library was created for, as its `recordName.id` locator. */
  customizationLocator: z.string().min(1),
  /** Author given to new items, since link previews don't include one. */
  defaultAuthor: z.string().max(200).optional(),
  categories: z.array(contentCategorySchema),
  /**
   * The chat provider (by id) whose `classifyContent()` suggests categories
   * and passages for imported items. Absent: only passages the content
   * names outright are found.
   */
  classifierProviderId: z.string().min(1).max(200).optional(),
  /** Publish imported items without review when every suggested passage is confident. */
  autoPublish: z.boolean().optional(),
  /** Websites imported from Common Crawl, so "Check for new pages" can look again. */
  siteSources: z.array(contentSiteSourceSchema).max(20).optional(),
  updatedAt: z.number(),
});

export type ContentLibraryManifest = z.infer<
  typeof contentLibraryManifestSchema
>;

export const contentChapterIndexSchema = z.object({
  schemaVersion: z.literal(1),
  /**
   * Published item count per chapter key (`"JHN.3"`). Chapters with no
   * content are absent, which lets Discover skip the network for them.
   */
  chapters: z.record(z.string(), z.number().int().nonnegative()),
  /** Page count for the chapters split across several entries; others have one. */
  pages: z.record(z.string(), z.number().int().min(2)).optional(),
  updatedAt: z.number(),
});

export type ContentChapterIndex = z.infer<typeof contentChapterIndexSchema>;

export const CONTENT_REFERENCE_SOURCES = ["explicit", "ai", "owner"] as const;

export const contentReferenceSchema = z.object({
  book: z.string().min(1),
  chapter: z.number().int().positive(),
  endChapter: z.number().int().positive().optional(),
  /** Absent means the whole chapter. */
  verse: z.number().int().positive().optional(),
  endVerse: z.number().int().positive().optional(),
  /** Owner-entered references are never replaced by a later re-classify. */
  source: z.enum(CONTENT_REFERENCE_SOURCES),
  confidence: z.number().min(0).max(1),
});

export type ContentReference = z.infer<typeof contentReferenceSchema>;

/** A passage something is about, as the owner gave it. */
export const contentPassageSchema = contentReferenceSchema.pick({
  book: true,
  chapter: true,
  endChapter: true,
  verse: true,
  endVerse: true,
});

export type ContentPassage = z.infer<typeof contentPassageSchema>;

/** Most passages one playlist or reading plan can be shown beside. */
export const MAX_COLLECTION_PASSAGES = 50;

/**
 * The passages a library's playlist or reading plan is shown beside in
 * Discover, once it's published. Absent: none.
 */
export const collectionPassagesSchema = z
  .array(contentPassageSchema)
  .max(MAX_COLLECTION_PASSAGES)
  .optional();

/**
 * Whether a library's playlist or reading plan is shown at the top of the
 * reader on its passages, once it's published. Absent: it isn't.
 */
export const collectionFeaturedSchema = z.boolean().optional();

/**
 * Where a library can feature something: at the top of the reader on its
 * passages (`featured`), or in the Today screen's "Featured content"
 * sections (`featuredOnToday`). Each is chosen on its own.
 */
export type FeaturedPlace = "reader" | "today";

/** The field that records each {@link FeaturedPlace}, on an item and a collection alike. */
export const FEATURED_FIELDS = {
  reader: "featured",
  today: "featuredOnToday",
} as const satisfies Record<FeaturedPlace, string>;

/** Which of a library's playlists or reading plans a chapter entry is. */
export const contentCollectionRefSchema = z.object({
  kind: z.enum(["playlist", "readingPlan"]),
  /** Its `recordName.id` locator, as its page's address has it. */
  locator: z.string().min(1),
});

export type ContentCollectionRef = z.infer<typeof contentCollectionRefSchema>;

/**
 * `draft` is an item the owner hasn't published. The others belong to
 * automatic imports: `pending` while it's being fetched and classified,
 * `needs_review` once suggestions are ready, `failed` when that didn't work.
 */
export const CONTENT_ITEM_STATUSES = [
  "draft",
  "pending",
  "needs_review",
  "published",
  "failed",
] as const;

export type ContentItemStatus = (typeof CONTENT_ITEM_STATUSES)[number];

export const contentItemOriginSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("links") }),
  z.object({
    kind: z.literal("playlist"),
    /** The YouTube playlist it was imported from. */
    playlistId: z.string(),
  }),
  z.object({
    kind: z.literal("feed"),
    /** The followed feed it came from. */
    feedId: z.string(),
  }),
  z.object({
    kind: z.literal("site"),
    /** The `siteSources` entry it was imported through. */
    sourceId: z.string(),
    crawlId: z.string(),
    /** When Common Crawl saved the page, as its 14-digit timestamp. */
    capturedAt: z.string(),
  }),
]);

/** Facts about an item itself, as opposed to where it shows. */
export const contentItemMetadataSchema = z.object({
  /** A UI language code (`"es"`), or an ISO 639-3 one (`"spa"`). */
  language: z.string().min(2).max(20).optional(),
  /** A Bible translation id (`"BSB"`), for the `translation` filter. */
  translation: z.string().min(1).max(100).optional(),
  /** How long the video at `url` runs, when its source said (a YouTube playlist). */
  durationSeconds: z
    .number()
    .int()
    .positive()
    .max(MAX_DURATION_SECONDS)
    .optional(),
});

export type ContentItemMetadata = z.infer<typeof contentItemMetadataSchema>;

export const contentItemSchema = z.object({
  id: z.string().min(1),
  url: z.string().min(1).max(MAX_CONTENT_URL_LENGTH),
  status: z.enum(CONTENT_ITEM_STATUSES),
  title: z.string().max(MAX_CONTENT_TITLE_LENGTH),
  description: z.string().max(MAX_CONTENT_DESCRIPTION_LENGTH),
  image: z.string().max(MAX_CONTENT_URL_LENGTH).optional(),
  author: z.string().max(200).optional(),
  /** The first is the primary category: it decides the item's Discover section. */
  categoryIds: z.array(z.string()),
  references: z.array(contentReferenceSchema),
  /** A video embedded in the page, opened instead of the page itself. */
  mediaUrl: z.string().max(MAX_CONTENT_URL_LENGTH).optional(),
  metadata: contentItemMetadataSchema.optional(),
  /** Absent means `default`. */
  filter: z.enum(CONTENT_ITEM_FILTERS).optional(),
  /** `false` opens a video in a pop-up instead of playing it in the reader. */
  playInline: z.boolean().optional(),
  /**
   * Shown at the top of the reader, above the chapter heading, on the
   * passages it's about, instead of among Discover's results. Absent means
   * not featured.
   */
  featured: z.boolean().optional(),
  /** Listed in the Today screen's "Featured content" sections once published. */
  featuredOnToday: z.boolean().optional(),
  /** Where an imported item came from. Absent for items added by hand. */
  origin: contentItemOriginSchema.optional(),
  error: z.string().optional(),
  /**
   * The last time categories and passages were suggested for the item.
   * Absent: not yet. `providerId` absent: only step 1 ran (passages its text
   * names), because the library had no AI configured.
   */
  classification: z
    .object({
      status: z.enum(["done", "failed"]),
      providerId: z.string().optional(),
      /** New category names the AI thought would fit, for the owner to add or ignore. */
      suggestedCategories: z.array(z.string().max(100)).max(10).optional(),
      error: z.string().max(500).optional(),
      at: z.number(),
    })
    .optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
});

export type ContentItem = z.infer<typeof contentItemSchema>;

export const CONTENT_MEDIA_KINDS = ["embed", "video", "link"] as const;

export const contentChapterEntrySchema = z.object({
  itemId: z.string().min(1),
  url: z.string().min(1),
  /** What Discover opens, when it isn't `url` (a video embedded in the page). */
  mediaUrl: z.string().optional(),
  mediaKind: z.enum(CONTENT_MEDIA_KINDS),
  /** `false` opens a video in a pop-up instead of playing it in the reader. */
  playInline: z.boolean().optional(),
  /** Shown at the top of the reader rather than among Discover's results. */
  featured: z.boolean().optional(),
  title: z.string(),
  description: z.string(),
  image: z.string().optional(),
  author: z.string().optional(),
  categoryIds: z.array(z.string()),
  /** The item's language, so Discover can leave out items in other languages. */
  language: z.string().optional(),
  /** The item's translation id, when its filter is `translation`. */
  translation: z.string().optional(),
  /** How long its video runs, shown on its Discover thumbnail. */
  durationSeconds: z.number().optional(),
  /**
   * Absent means `default`. Any string is accepted, not just
   * {@link CONTENT_ITEM_FILTERS}: chapter records are read by every copy of
   * the app, and one built before a filter existed must hide that one entry
   * (see `isShownToReader`) rather than reject the chapter it's in.
   */
  filter: z.string().optional(),
  /**
   * Set when the entry is one of the library's playlists or reading plans,
   * which Discover opens in Seed Bible rather than as a link. `url` is its
   * page then, for copies of the app from before these were shown.
   */
  collection: contentCollectionRefSchema.optional(),
  /** The verses of this chapter the item covers. Empty means the whole chapter. */
  verses: z.array(z.number().int().positive()),
  /** Clipped to this chapter: Discover drops results whose reference is another chapter. */
  reference: z.object({
    book: z.string(),
    chapter: z.number().int().positive(),
    verse: z.number().int().positive().optional(),
    endVerse: z.number().int().positive().optional(),
  }),
});

export type ContentChapterEntry = z.infer<typeof contentChapterEntrySchema>;

export const contentChapterRecordSchema = z.object({
  schemaVersion: z.literal(1),
  book: z.string(),
  chapter: z.number().int().positive(),
  updatedAt: z.number(),
  entries: z.array(contentChapterEntrySchema),
});

export type ContentChapterRecord = z.infer<typeof contentChapterRecordSchema>;

const contentEntryReferenceSchema = z.object({
  book: z.string(),
  chapter: z.number().int().positive(),
  endChapter: z.number().int().positive().optional(),
  verse: z.number().int().positive().optional(),
  endVerse: z.number().int().positive().optional(),
});

export type ContentEntryReference = z.infer<typeof contentEntryReferenceSchema>;

export const contentRecentEntrySchema = z.object({
  itemId: z.string().min(1),
  // Shown as a link on every visitor's Today screen, and the record can be
  // written without the editor, so only a web address will do.
  url: z.url({ protocol: /^https?$/ }),
  mediaUrl: z.string().optional(),
  mediaKind: z.enum(CONTENT_MEDIA_KINDS),
  title: z.string(),
  image: z.string().optional(),
  author: z.string().optional(),
  categoryIds: z.array(z.string()),
  /** The first passage it's about. Absent for an item with none. */
  reference: contentEntryReferenceSchema.optional(),
  createdAt: z.number(),
});

export type ContentRecentEntry = z.infer<typeof contentRecentEntrySchema>;

export const contentRecentRecordSchema = z.object({
  schemaVersion: z.literal(1),
  /** Newest first. An entry that isn't valid drops out, not the whole list. */
  entries: z.array(z.unknown()).transform((entries) =>
    entries.flatMap((entry) => {
      const parsed = contentRecentEntrySchema.safeParse(entry);
      return parsed.success ? [parsed.data] : [];
    })
  ),
  updatedAt: z.number(),
});

export type ContentRecentRecord = z.infer<typeof contentRecentRecordSchema>;

export const contentFeaturedEntrySchema = z
  .object({
    /** The item's id, or `playlist.<id>` / `readingPlan.<id>`. */
    itemId: z.string().min(1),
    url: z.string().min(1),
    mediaUrl: z.string().optional(),
    /** Absent for a playlist or reading plan, which opens its own page. */
    mediaKind: z.enum(CONTENT_MEDIA_KINDS).optional(),
    playInline: z.boolean().optional(),
    title: z.string(),
    description: z.string().optional(),
    image: z.string().optional(),
    author: z.string().optional(),
    /** The first passage it's about. Absent for a collection with none. */
    reference: contentEntryReferenceSchema.optional(),
    collection: contentCollectionRefSchema.optional(),
    createdAt: z.number(),
  })
  // Opened from every visitor's Today screen, and the record can be written
  // without the editor, so an item has to link to a web address.
  .refine((entry) => !!entry.collection || /^https?:\/\//i.test(entry.url));

export type ContentFeaturedEntry = z.infer<typeof contentFeaturedEntrySchema>;

export const contentFeaturedRecordSchema = z.object({
  schemaVersion: z.literal(1),
  /** Newest first. An entry that isn't valid drops out, not the whole list. */
  entries: z.array(z.unknown()).transform((entries) =>
    entries.flatMap((entry) => {
      const parsed = contentFeaturedEntrySchema.safeParse(entry);
      return parsed.success ? [parsed.data] : [];
    })
  ),
  updatedAt: z.number(),
});

export type ContentFeaturedRecord = z.infer<typeof contentFeaturedRecordSchema>;
