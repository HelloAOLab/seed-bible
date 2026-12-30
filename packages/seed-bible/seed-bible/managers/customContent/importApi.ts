import { z } from "zod";
import {
  CONTENT_ITEM_FILTERS,
  MAX_CONTENT_DESCRIPTION_LENGTH,
  MAX_CONTENT_TITLE_LENGTH,
  MAX_CONTENT_URL_LENGTH,
  MAX_DURATION_SECONDS,
  contentReferenceSchema,
  type ContentItemFilter,
} from "./schema";

/**
 * The import worker's HTTP API, shared by the worker and the editor's client
 * so the two can't disagree about a request's shape.
 * See `docs/custom-content-database.md` §5.8.
 */

/** Most links one import may carry. */
export const MAX_IMPORT_ITEMS = 10_000;

/**
 * Who sees what an import brings in (the item `filter`, §4.4), chosen once
 * for the whole import. `translation` names the Bible for the `translation`
 * filter, and is ignored with any other.
 */
export const importAudienceSchema = z.object({
  filter: z.enum(CONTENT_ITEM_FILTERS).optional(),
  translation: z.string().min(1).max(100).optional(),
});

export type ImportAudience = z.infer<typeof importAudienceSchema>;

/**
 * An audience as an item's fields: `{}` for the default, and nothing for a
 * `translation` filter that names no translation, which would hide the
 * item from everyone.
 */
export function audienceFields(audience: ImportAudience | undefined): {
  filter?: Exclude<ContentItemFilter, "default">;
  translation?: string;
} {
  if (audience?.filter === "always") {
    return { filter: "always" };
  }
  if (audience?.filter === "translation" && audience.translation) {
    return { filter: "translation", translation: audience.translation };
  }
  return {};
}

/**
 * One link to import. Anything the owner already supplied (from a CSV) is
 * kept as given instead of being filled in automatically.
 */
export const importItemInputSchema = z.object({
  url: z.string().min(1).max(MAX_CONTENT_URL_LENGTH),
  title: z.string().max(MAX_CONTENT_TITLE_LENGTH).optional(),
  description: z.string().max(MAX_CONTENT_DESCRIPTION_LENGTH).optional(),
  author: z.string().max(200).optional(),
  categoryIds: z.array(z.string()).max(20).optional(),
  references: z.array(contentReferenceSchema).max(50).optional(),
  /**
   * The language the content is in, when the owner or its source said so
   * (a CSV column, the import's language, a video's own). The worker
   * normalizes it; without one it looks at the page itself.
   */
  language: z.string().max(40).optional(),
  /**
   * The Bible translation id the owner gave it (a CSV's `translation`
   * column). The item is then shown only to that translation's readers.
   */
  translation: z.string().min(1).max(100).optional(),
  /**
   * Who sees it, when the import chose. Absent: `translation` when a
   * translation is given, else the default.
   */
  filter: z.enum(CONTENT_ITEM_FILTERS).optional(),
  /** A thumbnail, for a video whose details came with it (a playlist's). */
  image: z.string().max(MAX_CONTENT_URL_LENGTH).optional(),
  /** How long a playlist's video runs, from its details. */
  durationSeconds: z
    .number()
    .int()
    .positive()
    .max(MAX_DURATION_SECONDS)
    .optional(),
  /**
   * For a video from a YouTube playlist: the playlist. Its details came
   * with the playlist, so the link isn't previewed again, and passages
   * given were already found from its title and full description.
   */
  playlist: z.object({ playlistId: z.string().min(1).max(100) }).optional(),
  /**
   * For an entry from a followed feed: its details came with the feed, and
   * `references` (when given) were found in its text.
   */
  feed: z
    .object({
      feedId: z.string().min(1).max(100),
      /** Publish without review when it names a passage. */
      publishWithPassage: z.boolean().optional(),
    })
    .optional(),
  /** For a page found in Common Crawl: where its saved copy is. */
  site: z
    .object({
      sourceId: z.string().min(1).max(100),
      crawlId: z.string().min(1).max(100),
      capturedAt: z.string().max(20),
      filename: z.string().min(1).max(500),
      offset: z.number().int().nonnegative(),
      length: z.number().int().positive(),
      /** The languages Common Crawl detected in the page's text, main one first (`"spa,eng"`). */
      languages: z.string().max(100).optional(),
    })
    .optional(),
});

export type ImportItemInput = z.infer<typeof importItemInputSchema>;

/**
 * The studio a library belongs to, for a branding shared with a team. Work
 * in it then runs as the studio's own account, which the worker adds to the
 * studio, instead of with the starter's session key, which expires.
 */
const studioIdSchema = z.string().min(1).max(200).optional();

export const startImportRequestSchema = z.object({
  contentRecordName: z.string().min(1).max(200),
  studioId: studioIdSchema,
  items: z.array(importItemInputSchema).min(1).max(MAX_IMPORT_ITEMS),
});

export type StartImportRequest = z.infer<typeof startImportRequestSchema>;

export const IMPORT_JOB_STATUSES = [
  /** A website import, looking its pages up in Common Crawl. */
  "listing",
  /** A website import whose pages are listed, waiting for the owner to pick. */
  "awaiting_pick",
  "running",
  "paused_signin",
  "cancelled",
  "done",
  "expired",
] as const;

export type ImportJobStatus = (typeof IMPORT_JOB_STATUSES)[number];

/** Statuses an import can still move on from. */
export const ACTIVE_IMPORT_STATUSES: readonly ImportJobStatus[] = [
  "listing",
  "awaiting_pick",
  "running",
  "paused_signin",
];

export const importProgressSchema = z.object({
  id: z.string(),
  contentRecordName: z.string(),
  kind: z.enum(["links", "site", "feed"]).default("links"),
  status: z.enum(IMPORT_JOB_STATUSES),
  total: z.number().int().nonnegative(),
  queued: z.number().int().nonnegative(),
  running: z.number().int().nonnegative(),
  done: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  /** Links left out because they were repeats within the import. */
  skipped: z.number().int().nonnegative(),
  createdAt: z.number(),
  updatedAt: z.number(),
});

export type ImportProgress = z.infer<typeof importProgressSchema>;

export const publishRequestSchema = z.object({
  contentRecordName: z.string().min(1).max(200),
  /** Chapter keys (`"JHN.3"`) to rebuild. */
  keys: z.array(z.string().max(20)).max(2000).optional(),
  /** Rebuild every chapter, repairing a publish that stopped partway. */
  full: z.boolean().optional(),
});

export type PublishRequest = z.infer<typeof publishRequestSchema>;

/** The shape of every error the worker returns. */
export const importApiErrorSchema = z.object({
  error: z.string(),
  message: z.string().optional(),
  /** For `import_running`: the import already running for this library. */
  jobId: z.string().optional(),
});

/** Pages one website import may offer; narrower filters find the rest. */
export const MAX_SITE_PAGES = 2000;
/** How many of Common Crawl's latest crawls a website import looks in. */
export const SITE_CRAWLS = 3;

const pathPatternsSchema = z.array(z.string().trim().min(1).max(200)).max(20);

export const startSiteImportRequestSchema = z.object({
  contentRecordName: z.string().min(1).max(200),
  studioId: studioIdSchema,
  /** As the owner typed it, e.g. `gracecommunity.org/sermons/`. */
  site: z.string().min(1).max(500),
  include: pathPatternsSchema.optional(),
  exclude: pathPatternsSchema.optional(),
  /** "Check for new pages": the saved site this looks at again. */
  sourceId: z.string().min(1).max(100).optional(),
  /** Only look in crawls newer than this one. */
  sinceCrawlId: z.string().min(1).max(100).optional(),
  /** Every page's language, instead of the one found on each page. */
  language: z.string().min(2).max(20).optional(),
  /** Who sees every page imported. Absent: the default. */
  audience: importAudienceSchema.optional(),
});

export type StartSiteImportRequest = z.infer<
  typeof startSiteImportRequestSchema
>;

/** A page Common Crawl has, offered to the owner before anything is fetched. */
export const siteCandidateSchema = z.object({
  itemId: z.string(),
  url: z.string(),
  /** Common Crawl's 14-digit capture time. */
  capturedAt: z.string(),
});

export type SiteCandidate = z.infer<typeof siteCandidateSchema>;

export const siteImportSchema = z.object({
  progress: importProgressSchema,
  site: z.string(),
  include: z.array(z.string()),
  exclude: z.array(z.string()),
  sourceId: z.string(),
  /** The crawls looked in, newest first. Empty when none are newer than `sinceCrawlId`. */
  crawls: z.array(z.object({ id: z.string(), name: z.string() })),
  /** Index result pages looked up so far, out of how many. */
  lookups: z.object({
    total: z.number().int().nonnegative(),
    done: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
  }),
  /** More pages matched than {@link MAX_SITE_PAGES}; only the first are offered. */
  capped: z.boolean(),
  /** The language the owner gave every page. Absent: each page's own. */
  language: z.string().optional(),
  /** Who sees the pages imported. Absent: the default. */
  audience: importAudienceSchema.optional(),
  /** Present once the lookup has finished. */
  candidates: z.array(siteCandidateSchema).optional(),
});

export type SiteImport = z.infer<typeof siteImportSchema>;

export const pickSitePagesRequestSchema = z.object({
  itemIds: z.array(z.string().min(1).max(100)).min(1).max(MAX_SITE_PAGES),
});

export type PickSitePagesRequest = z.infer<typeof pickSitePagesRequestSchema>;

/** Most videos one playlist lookup lists; YouTube hands them over 50 at a time. */
export const MAX_PLAYLIST_VIDEOS = 1000;

export const playlistVideoSchema = z.object({
  videoId: z.string(),
  url: z.string(),
  title: z.string(),
  description: z.string(),
  /** Where the video sits in the playlist, from 0. */
  position: z.number().int().nonnegative(),
  thumbnail: z.string().optional(),
  /** The channel that posted the video, which may not be the playlist's. */
  channelTitle: z.string().optional(),
  /** The language YouTube says it's in, when the channel said. */
  language: z.string().optional(),
  /** How long it runs. Absent for a live stream, or when YouTube didn't say. */
  durationSeconds: z.number().int().positive().optional(),
});

export type PlaylistVideo = z.infer<typeof playlistVideoSchema>;

/** A YouTube playlist's public videos, in playlist order. */
export const playlistLookupSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  channelTitle: z.string().optional(),
  videos: z.array(playlistVideoSchema),
  /** The playlist has more than {@link MAX_PLAYLIST_VIDEOS}; only the first are listed. */
  capped: z.boolean(),
});

export type PlaylistLookup = z.infer<typeof playlistLookupSchema>;

/**
 * RSS and Atom feeds a library follows (design doc §5.7.2). The worker
 * checks each one about every hour and imports entries it hasn't seen.
 */

/** Most feeds one library may follow. */
export const MAX_LIBRARY_FEEDS = 20;
/** Entries a feed lookup lists, and most a single check imports. */
export const MAX_FEED_ENTRIES = 200;

/**
 * What happens to a feed's new entries: `off` leaves every one for review;
 * `with_passage` publishes an entry straight away when its title or text
 * names at least one Bible passage, and leaves the rest for review.
 */
export const FEED_AUTO_PUBLISH_MODES = ["off", "with_passage"] as const;
export type FeedAutoPublish = (typeof FEED_AUTO_PUBLISH_MODES)[number];

export const feedEntrySummarySchema = z.object({
  url: z.string(),
  title: z.string(),
  /** Milliseconds since 1970, when the feed says. */
  publishedAt: z.number().optional(),
});

export type FeedEntrySummary = z.infer<typeof feedEntrySummarySchema>;

/** A feed looked up before it's added: its name and the entries it holds now. */
export const feedLookupSchema = z.object({
  url: z.string(),
  title: z.string(),
  /** The website the feed belongs to, when it says. */
  siteUrl: z.string().optional(),
  entries: z.array(feedEntrySummarySchema),
});

export type FeedLookup = z.infer<typeof feedLookupSchema>;

const feedSettingsShape = {
  autoPublish: z.enum(FEED_AUTO_PUBLISH_MODES),
  /** The category new entries get. Null or absent: none. */
  categoryId: z.string().min(1).max(100).nullable().optional(),
  /** Who sees new entries. Absent: the default. */
  audience: importAudienceSchema.optional(),
};

export const addFeedRequestSchema = z.object({
  contentRecordName: z.string().min(1).max(200),
  studioId: studioIdSchema,
  url: z.string().min(1).max(MAX_CONTENT_URL_LENGTH),
  ...feedSettingsShape,
  /**
   * Entry links not to import: ones already in the library, or every
   * current entry when the owner only wants entries published from now on.
   */
  skipUrls: z
    .array(z.string().max(MAX_CONTENT_URL_LENGTH))
    .max(MAX_FEED_ENTRIES)
    .optional(),
});

export type AddFeedRequest = z.infer<typeof addFeedRequestSchema>;

export const updateFeedRequestSchema = z.object(feedSettingsShape);

export type UpdateFeedRequest = z.infer<typeof updateFeedRequestSchema>;

export const FEED_STATUSES = [
  "active",
  /** The sign-in it checks with has ended; it waits for the owner to sign in again. */
  "paused_signin",
] as const;

export const contentFeedSchema = z.object({
  id: z.string(),
  contentRecordName: z.string(),
  url: z.string(),
  title: z.string(),
  autoPublish: z.enum(FEED_AUTO_PUBLISH_MODES),
  categoryId: z.string().nullable(),
  /** Who sees new entries. Absent: the default. */
  audience: importAudienceSchema.optional(),
  status: z.enum(FEED_STATUSES),
  /** Whether the caller added it (and so whose sign-in it checks with). */
  mine: z.boolean(),
  createdAt: z.number(),
  lastCheckedAt: z.number().nullable(),
  nextCheckAt: z.number().nullable(),
  /** Why the latest check failed; null once a check works. */
  lastError: z.string().nullable(),
  /** What the latest import of new entries did. */
  lastImport: z
    .object({
      at: z.number(),
      added: z.number().int().nonnegative(),
      published: z.number().int().nonnegative(),
      failed: z.number().int().nonnegative(),
    })
    .nullable(),
  /** True while new entries are being imported. */
  importing: z.boolean(),
});

export type ContentFeed = z.infer<typeof contentFeedSchema>;

/**
 * Whether a studio's "Seed Bible importer" account, which its imports and
 * feeds run as, is in the studio. `removed` when the studio took it out:
 * the app then offers its managers to add it back.
 */
export const studioImporterSchema = z.object({
  status: z.enum(["active", "removed", "none"]),
  /**
   * The importer's account while it's in the studio, so a list of the
   * studio's members can tell it apart from people. Null otherwise, and
   * from a worker older than this field.
   */
  userId: z.string().nullable().default(null),
});

export type StudioImporter = z.infer<typeof studioImporterSchema>;

/**
 * `POST /samples`: makes a branding's studio a sample's, run by the
 * studio's service account so it can hand the branding over when it's
 * claimed. The caller must be an admin of the studio.
 */
export const registerSampleRequestSchema = z.object({
  studioId: z.string().min(1).max(200),
  brandingId: z.string().min(1).max(200),
  /** Only an address at this domain can claim it. */
  domain: z.string().min(1).max(253),
});

export type RegisterSampleRequest = z.infer<typeof registerSampleRequestSchema>;

export const registeredSampleSchema = z.object({
  studioId: z.string(),
  brandingId: z.string(),
  domain: z.string(),
  /** The service account's user id, an admin of the studio. */
  serviceAccountUserId: z.string(),
});

export type RegisteredSample = z.infer<typeof registeredSampleSchema>;

/**
 * `POST /samples/claims`: starts claiming a sample. Signed out, since the
 * person claiming usually has no account yet: the worker emails the sign-in
 * code itself, so it knows the address it went to is at the sample's domain.
 */
export const startSampleClaimRequestSchema = z.object({
  studioId: z.string().min(1).max(200),
  brandingId: z.string().min(1).max(200),
  email: z.string().min(3).max(320),
});

export type StartSampleClaimRequest = z.infer<
  typeof startSampleClaimRequestSchema
>;

export const sampleClaimStartedSchema = z.object({
  claimId: z.string(),
  /** Where the code was sent. */
  email: z.string(),
  expiresAt: z.number(),
});

export type SampleClaimStarted = z.infer<typeof sampleClaimStartedSchema>;

/** `POST /samples/claims/:claimId/complete`: the code from the email. */
export const completeSampleClaimRequestSchema = z.object({
  code: z.string().min(1).max(100),
});

/**
 * A finished claim: the claimer is now a manager of the branding, and
 * signed in with this session.
 */
export const sampleClaimedSchema = z.object({
  userId: z.string(),
  sessionKey: z.string(),
  connectionKey: z.string(),
  expireTimeMs: z.number().nullable(),
  studioId: z.string(),
  brandingId: z.string(),
});

export type SampleClaimed = z.infer<typeof sampleClaimedSchema>;

/** Longest note a showcase may carry. */
export const MAX_SHOWCASE_NOTE_LENGTH = 600;

/** Longest heading a showcase's note may have. */
export const MAX_SHOWCASE_NOTE_HEADING_LENGTH = 100;

/** Longest title the showcase's contact may have. */
export const MAX_SHOWCASE_CONTACT_TITLE_LENGTH = 100;

/**
 * The passage a showcase opens its reader frames at. `book` is a book id
 * ("JHN") and `verses` is the `?verse=` value ("16-17"), or null for the
 * whole chapter.
 */
export const showcasePassageSchema = z.object({
  translation: z.string().min(1).max(100),
  book: z.string().min(1).max(10),
  chapter: z.number().int().min(1).max(200),
  verses: z.string().min(1).max(50).nullable(),
  /** How the page writes it: "John 3:16-17". */
  label: z.string().min(1).max(100),
});

export type ShowcasePassage = z.infer<typeof showcasePassageSchema>;

/**
 * A playlist or reading plan a showcase features, such as the ministry's
 * current series: its `{recordName}.{address}` locator. The page reads it
 * itself, so a new title or cover shows without changing the showcase.
 */
export const showcaseLocatorSchema = z
  .string()
  .max(500)
  // As `parseRecordLocator` splits one: on the last dot, with both sides set.
  .regex(
    /^.+\.[^.]+$/,
    "Playlists and reading plans are named as {recordName}.{address}."
  );

/** Who the showcase's questions go to: the person who prepared the sample. */
export const showcaseContactSchema = z.object({
  name: z.string().min(1).max(100),
  email: z.string().min(3).max(320).nullable(),
  /** Their Seed Bible account, whose profile picture the page shows. */
  userId: z.string().min(1).max(200).nullable().default(null),
  /** Their role, under their name on the note: "Executive Director at AO Lab". */
  title: z
    .string()
    .min(1)
    .max(MAX_SHOWCASE_CONTACT_TITLE_LENGTH)
    .nullable()
    .default(null),
  /** An image of their signature: dark ink on a transparent background. */
  signatureUrl: z
    .string()
    .max(2048)
    .regex(/^https?:\/\//, "A signature is an image's web address.")
    .nullable()
    .default(null),
});

export type ShowcaseContact = z.infer<typeof showcaseContactSchema>;

/**
 * `POST /samples/:studioId/showcase` makes a sample's showcase page;
 * `PATCH` changes it (only the fields sent; null clears one). A studio
 * admin only.
 */
export const showcaseFieldsSchema = z.object({
  /**
   * How the page's letter opens: "Dear Groundwork team,". With one, the page
   * begins as a letter from the contact; without, with its usual headline.
   */
  noteHeading: z
    .string()
    .max(MAX_SHOWCASE_NOTE_HEADING_LENGTH)
    .nullable()
    .optional(),
  note: z.string().max(MAX_SHOWCASE_NOTE_LENGTH).nullable().optional(),
  contact: showcaseContactSchema.nullable().optional(),
  passage: showcasePassageSchema.nullable().optional(),
  playlist: showcaseLocatorSchema.nullable().optional(),
  readingPlan: showcaseLocatorSchema.nullable().optional(),
});

export type ShowcaseFields = z.infer<typeof showcaseFieldsSchema>;

export const createShowcaseRequestSchema = showcaseFieldsSchema.extend({
  brandingId: z.string().min(1).max(200),
  /** The ministry it was prepared for, kept for after the sample is claimed. */
  preparedFor: z.string().min(1).max(200),
});

export type CreateShowcaseRequest = z.infer<typeof createShowcaseRequestSchema>;

/**
 * A showcase page, as anyone with its token sees it (`GET
 * /showcases/:token`, signed out). `claimed` once the ministry has made the
 * sample theirs, when the page says it's live instead.
 */
export const showcaseSchema = z.object({
  token: z.string(),
  studioId: z.string(),
  brandingId: z.string(),
  preparedFor: z.string(),
  noteHeading: z.string().nullable().default(null),
  note: z.string().nullable(),
  contact: showcaseContactSchema.nullable(),
  passage: showcasePassageSchema.nullable(),
  playlist: showcaseLocatorSchema.nullable().default(null),
  readingPlan: showcaseLocatorSchema.nullable().default(null),
  claimed: z.boolean(),
  createdAt: z.number(),
  updatedAt: z.number(),
});

export type Showcase = z.infer<typeof showcaseSchema>;
