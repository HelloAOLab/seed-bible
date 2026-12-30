import { computed, effect, signal, type ReadonlySignal } from "@preact/signals";
import { v4 as uuid } from "uuid";
import type { CustomizationsManager } from "./CustomizationsManager";
import {
  annotationSchema,
  BRANDING_ANNOTATION_MARKER,
  type Annotation,
} from "./annotationSchema";
import type {
  DiscoverContentResult,
  DiscoverManager,
  DiscoverProvider,
} from "./DiscoverManager";
import type { Translation, TranslationBook } from "./FreeUseBibleAPI";
import type { LoginManager } from "./LoginManager";
import i18n from "i18next";
import type { CasualOSManager } from "./OsManager";
import {
  contentWatchTracker,
  trackContentOpened,
} from "./customContent/contentAnalytics";
import { contentStoreFor } from "./customContent/osStore";
import type { ChatProvider, ChatsManager } from "./ChatsManager";
import type { ContentClassificationResult } from "./customContent/classify";
import type { Playlist } from "./PlaylistManager";
import type { ReadingPlanMetadata } from "./ReadingPlansManager";
import {
  LIBRARY_COLLECTION_MARKERS,
  deleteLibraryPlaylist,
  deleteLibraryReadingPlan,
  loadLibraryCollections,
  setLibraryPlaylistFeatured,
  setLibraryPlaylistPassages,
  setLibraryPlaylistPublished,
  setLibraryReadingPlanFeatured,
  setLibraryReadingPlanPassages,
  setLibraryReadingPlanPublished,
} from "./customContent/libraryCollections";
import {
  affectedChapterKeys,
  publishedChapterKeys,
} from "./customContent/chapterIndex";
import {
  ACTIVE_IMPORT_STATUSES,
  MAX_IMPORT_ITEMS,
  audienceFields,
  type ContentFeed,
  type FeedAutoPublish,
  type FeedEntrySummary,
  type FeedLookup,
  type ImportAudience,
  type ImportItemInput,
  type ImportProgress,
  type PlaylistLookup,
  type SiteCandidate,
  type SiteImport,
  type StudioImporter,
  type StartSiteImportRequest,
} from "./customContent/importApi";
import type { ContentImportService } from "./customContent/importClient";
import type { ImportEntry } from "./customContent/importEntries";
import { isShownToReader, parseLanguage } from "./customContent/language";
import {
  findTranslation,
  translationLanguage,
} from "./customContent/translation";
import type { MappedPlaylistVideo } from "./customContent/youtubePlaylist";
import { normalizeContentUrl } from "./customContent/normalizeUrl";
import { trimSiteName } from "./customContent/titles";
import {
  ContentLibraryError,
  assertStored,
  loadLibraryItems,
  publishChapters,
  readChapterIndex,
  readLibraryManifest,
} from "./customContent/publish";
import {
  CONTENT_CHAPTER_INDEX_ADDRESS,
  CONTENT_CHAPTER_MARKER,
  CONTENT_RECENT_ADDRESS,
  CONTENT_FEATURED_ADDRESS,
  FEATURED_FIELDS,
  type FeaturedPlace,
  contentRecentRecordSchema,
  contentFeaturedRecordSchema,
  type ContentFeaturedEntry,
  type ContentRecentEntry,
  CONTENT_IMPORT_ACCESS_ADDRESS,
  CONTENT_IMPORT_STATUS_ADDRESS,
  CONTENT_ITEM_MARKER,
  CONTENT_LIBRARY_MARKER,
  CONTENT_MANIFEST_ADDRESS,
  MAX_CONTENT_DESCRIPTION_LENGTH,
  MAX_CONTENT_TITLE_LENGTH,
  contentChapterAddress,
  contentChapterKey,
  contentChapterRecordSchema,
  contentItemAddress,
  contentItemSchema,
  type ContentCategory,
  type ContentChapterEntry,
  type ContentChapterIndex,
  type ContentCollectionRef,
  type ContentPassage,
  type ContentItem,
  type ContentItemFilter,
  type ContentItemMetadata,
  type ContentLibraryManifest,
  type ContentSiteSource,
  type ContentReference,
  CONTENT_RECORD_PREFIX,
} from "./customContent/schema";
import { safeLocalStorage } from "../app/localStorage";

export { ContentLibraryError };

/** What the editor submits for a new or edited item. */
export interface ContentItemInput {
  /** Absent for a new item. */
  id?: string;
  url: string;
  title: string;
  description: string;
  image?: string;
  author?: string;
  categoryIds: string[];
  references: ContentReference[];
  /** The language the content is in. Empty clears it; absent keeps the item's. */
  language?: string;
  /**
   * The Bible translation id it's for (`"BSB"`), which the `translation`
   * filter shows it to. Empty clears it; absent keeps the item's.
   */
  translation?: string;
  /** Who sees it (see {@link ContentItemFilter}). Absent keeps the item's. */
  filter?: ContentItemFilter;
  /**
   * `false` opens a video in a pop-up instead of playing it in the reader.
   * Absent keeps what the item had.
   */
  playInline?: boolean;
  /**
   * Shown at the top of the reader on its passages (see
   * {@link ContentItem.featured}). Absent keeps what the item had.
   */
  featured?: boolean;
  /** Listed on Today's "Featured content" sections. Absent keeps what the item had. */
  featuredOnToday?: boolean;
}

export type ContentLibraryStatus =
  | "closed"
  | "loading"
  | "ready"
  | "missing"
  | "error";

/** What an import was handed, and what it left out before sending anything. */
export interface ImportSummary {
  /** Links sent to the import service. */
  queued: number;
  /** Links already in the library, skipped. */
  alreadyInLibrary: number;
  /** Category names that matched none of the library's categories. */
  unknownCategories: string[];
  /** Passages that didn't parse; their links are imported without them. */
  unrecognizedPassages: string[];
  /** Languages that matched no language; their links get the import's, or are detected. */
  unrecognizedLanguages: string[];
  /** Translations that matched none of Seed Bible's; their links are shown by language instead. */
  unrecognizedTranslations: string[];
}

/** A YouTube playlist looked up for import, with each video's passages worked out. */
export interface PlaylistPreview extends Pick<
  PlaylistLookup,
  "id" | "title" | "channelTitle" | "capped"
> {
  videos: (MappedPlaylistVideo & {
    /** The library already has this video; it won't be imported again. */
    alreadyInLibrary: boolean;
  })[];
}

/** What the Today screen reads from the active branding's library. */
export interface ActiveContentLibrary {
  recordName: string;
  categories: readonly ContentCategory[];
  /** Newest first; empty until something has been published since this existed. */
  recent: readonly ContentRecentEntry[];
  /** Newest first; everything published the owner featured. */
  featured: readonly ContentFeaturedEntry[];
}

/** A feed looked up before it's added, with the entries the library already has marked. */
export interface FeedPreview extends Omit<FeedLookup, "entries"> {
  entries: (FeedEntrySummary & { alreadyInLibrary: boolean })[];
}

/** How a followed feed treats its new entries. */
export interface FeedSettings {
  autoPublish: FeedAutoPublish;
  /** The category new entries get, or null for none. */
  categoryId: string | null;
  /**
   * Who sees new entries. Absent: the default. Saving a feed's settings
   * replaces all of them, so an edit passes the audience it keeps.
   */
  audience?: ImportAudience;
}

export interface CustomContentManager {
  /** The record of the library open in the editor, or null. */
  recordName: ReadonlySignal<string | null>;
  status: ReadonlySignal<ContentLibraryStatus>;
  manifest: ReadonlySignal<ContentLibraryManifest | null>;
  /** Published item counts per chapter, for the open library. */
  chapterIndex: ReadonlySignal<ContentChapterIndex | null>;
  /** Every item in the open library, newest first. */
  items: ReadonlySignal<readonly ContentItem[]>;
  /**
   * The active Custom Branding's library as visitors read it: its categories
   * and newest published items. Null while loading, or with no library.
   */
  activeLibrary: ReadonlySignal<ActiveContentLibrary | null>;
  /** True while a write to the open library is in flight. */
  isSaving: ReadonlySignal<boolean>;
  /**
   * True while published changes are being written to the chapters Discover
   * reads. Nothing waits on this: items can be published meanwhile.
   */
  isPublishing: ReadonlySignal<boolean>;

  /** Whether an import service is configured, so links can be imported in bulk. */
  canImport: boolean;
  /** The open library's latest import, while the editor watches it. */
  importProgress: ReadonlySignal<ImportProgress | null>;

  /** Loads a library into the editor, and picks up an import still running for it. */
  openLibrary: (recordName: string) => Promise<void>;
  closeLibrary: () => void;
  /**
   * Creates a library for the Customization open in the editor: a new record
   * owned by the signed-in user, its manifest, and the Customization's
   * pointer to it. Throws a {@link ContentLibraryError} when CasualOS refuses.
   */
  createLibrary: () => Promise<void>;
  /** Erases everything in the open library and unlinks it from the Customization being edited. */
  deleteLibrary: () => Promise<void>;

  addCategory: (name: string) => Promise<ContentCategory>;
  renameCategory: (id: string, name: string) => Promise<void>;
  /** Removes the category from the library and from every item that used it. */
  removeCategory: (id: string) => Promise<void>;
  setDefaultAuthor: (author: string) => Promise<void>;

  /**
   * Saves an item. A published item's chapters are rebuilt straight away;
   * `publish: true` publishes it, `false` takes it out of Discover.
   */
  saveItem: (
    input: ContentItemInput,
    options?: { publish?: boolean }
  ) => Promise<ContentItem>;
  setItemPublished: (id: string, published: boolean) => Promise<void>;
  deleteItem: (id: string) => Promise<void>;
  /**
   * Publishes or unpublishes the items with these ids, rebuilding their
   * chapters together. Publishing leaves out items without passages, which
   * Discover has nowhere to show. Resolves with how many items changed.
   */
  setItemsPublished: (
    ids: readonly string[],
    published: boolean
  ) => Promise<number>;
  /**
   * Features the items with these ids in `place` (at the top of the reader
   * on their passages, or on Today), or stops featuring them there. Resolves
   * with how many items changed.
   */
  setItemsFeatured: (
    ids: readonly string[],
    place: FeaturedPlace,
    featured: boolean
  ) => Promise<number>;
  /**
   * Makes the category the main one of each item, keeping their others;
   * `null` takes every category off them. Resolves with how many changed.
   */
  setItemsCategory: (
    ids: readonly string[],
    categoryId: string | null
  ) => Promise<number>;
  /** Deletes the items with these ids. Resolves with how many were deleted. */
  deleteItems: (ids: readonly string[]) => Promise<number>;
  /** Rewrites every chapter record from the items, to repair a publish that stopped partway. */
  rebuildIndex: () => Promise<void>;
  /**
   * Takes the site's name off every item's title, the way imports do now
   * ("Good Things – Frontline Bible Church" becomes "Good Things"), for
   * items imported before they did. Returns how many titles changed.
   */
  cleanupTitles: () => Promise<number>;

  /**
   * Hands links to the import service, which fills in each one's details in
   * the background and adds it for review. Links already in the library are
   * skipped. Category names and passages (from a CSV) are matched here.
   */
  importEntries: (
    entries: readonly ImportEntry[],
    options?: {
      books?: TranslationBook[];
      /** For links whose row names no language. Absent: found from each link. */
      language?: string;
      /** The translations a CSV's `translation` column is matched against. */
      translations?: readonly Translation[];
      /**
       * Who sees what it imports. A CSV row's own translation wins.
       * Absent: the default.
       */
      audience?: ImportAudience;
    }
  ) => Promise<ImportSummary>;
  cancelImport: () => Promise<void>;
  /** Continues an import that paused because the session it started with ended. */
  resumeImport: () => Promise<void>;
  /**
   * Whether each studio's "Seed Bible importer" account, which its imports
   * and feeds run as, is in the studio, as last checked. `removed` when
   * the studio took it out, so its work falls back to people's own
   * sign-ins.
   */
  studioImporters: ReadonlySignal<
    ReadonlyMap<string, StudioImporter["status"]>
  >;
  /** Checks the studio's importer. Does nothing without an import worker or sign-in. */
  checkStudioImporter: (studioId: string) => Promise<void>;
  /**
   * Puts the importer back in the studio (a Manager only). The studio's
   * imports and feeds that paused without it carry on.
   */
  restoreStudioImporter: (studioId: string) => Promise<void>;

  /**
   * The open library's website import while it looks pages up in Common
   * Crawl or waits for the owner to pick some. Null otherwise.
   */
  siteImport: ReadonlySignal<SiteImport | null>;
  /** The pages that lookup found, without the ones already in the library. */
  siteCandidates: ReadonlySignal<{
    pages: readonly SiteCandidate[];
    alreadyInLibrary: number;
  }>;
  /** Looks a website up in Common Crawl, to pick which of its pages to import. */
  startSiteImport: (request: {
    site: string;
    include?: string[];
    exclude?: string[];
    /** Every page's language. Absent: each page's own, as found. */
    language?: string;
    /** Who sees every page imported. Absent: the default. */
    audience?: ImportAudience;
  }) => Promise<void>;
  /** Looks a website imported before up again, in crawls newer than the last look. */
  checkSiteForNewPages: (sourceId: string) => Promise<void>;
  /** Imports the chosen pages, and remembers the site for "Check for new pages". */
  pickSitePages: (itemIds: readonly string[]) => Promise<void>;

  /**
   * Looks a YouTube playlist up from a link to it, and works out the
   * passage each video covers from its title ("Gospel of Mark - Chapter 1"
   * is Mark 1). Nothing is imported yet. Throws a `ContentLibraryError`
   * ("invalid_playlist") for a link that isn't to a playlist.
   */
  findPlaylist: (
    link: string,
    options?: { books?: TranslationBook[] }
  ) => Promise<PlaylistPreview>;
  /**
   * Imports a looked-up playlist's videos, each with the passages found for
   * it, skipping videos already in the library.
   */
  importPlaylist: (
    playlist: PlaylistPreview,
    options?: {
      /** Every video's language. Absent: the one YouTube gave each video. */
      language?: string;
      /** Who sees every video imported. Absent: the default. */
      audience?: ImportAudience;
    }
  ) => Promise<ImportSummary>;

  /**
   * The RSS and Atom feeds the open library follows. The import service
   * checks each about hourly and imports entries it hasn't seen. Empty
   * without an import service.
   */
  feeds: ReadonlySignal<readonly ContentFeed[]>;
  /**
   * Looks a feed up from its link, to show its name and entries before
   * it's added. Throws a `ContentLibraryError` ("not_a_feed",
   * "feed_unreachable", …) when it can't be read.
   */
  findFeed: (url: string) => Promise<FeedPreview>;
  /**
   * Follows a looked-up feed. Entries already in the library are never
   * imported; with `importExisting: false`, neither is anything the feed
   * holds now, only what it publishes from here on.
   */
  addFeed: (
    preview: FeedPreview,
    settings: FeedSettings & { importExisting: boolean }
  ) => Promise<ContentFeed>;
  updateFeed: (id: string, settings: FeedSettings) => Promise<void>;
  /** Checks a feed for new entries now, instead of waiting for its next check. */
  checkFeed: (id: string) => Promise<void>;
  /** Stops following a feed. Items it already imported stay. */
  removeFeed: (id: string) => Promise<void>;

  /**
   * The open library's playlists, drafts and published. They're made and
   * edited in the playlist editor, which saves them to the library's record.
   * A published one has a public page anyone with its link can open.
   */
  playlists: ReadonlySignal<readonly Playlist[]>;
  /** The open library's reading plans, drafts and published, like `playlists`. */
  readingPlans: ReadonlySignal<readonly ReadingPlanMetadata[]>;
  /** Whether the open library's playlists and reading plans have loaded. */
  collectionsStatus: ReadonlySignal<"loading" | "ready" | "error">;
  /** Reads the open library's playlists and reading plans again. */
  reloadCollections: () => Promise<void>;
  /**
   * The notes written for the open library's Custom Branding, newest change
   * first. They're written and edited in the reader's note editor and are
   * public as soon as they're saved.
   */
  notes: ReadonlySignal<readonly Annotation[]>;
  /** Reads the open library's notes again. */
  refreshNotes: () => Promise<void>;
  /** Publishes a playlist, or takes it back to a draft only the owner can open. */
  setPlaylistPublished: (id: string, published: boolean) => Promise<void>;
  deletePlaylist: (id: string) => Promise<void>;
  /**
   * Publishes a reading plan, or takes it back to a draft. Throws a
   * `ContentLibraryError` ("reading_plan_incomplete") for a plan with no
   * title or nothing to read.
   */
  setReadingPlanPublished: (
    address: string,
    published: boolean
  ) => Promise<void>;
  deleteReadingPlan: (address: string) => Promise<void>;
  /**
   * Sets the passages Discover shows a playlist or reading plan beside once
   * it's published; an empty list takes it off Discover.
   */
  setPlaylistPassages: (
    id: string,
    passages: readonly ContentPassage[]
  ) => Promise<void>;
  setReadingPlanPassages: (
    address: string,
    passages: readonly ContentPassage[]
  ) => Promise<void>;
  /**
   * Features a playlist or reading plan in `place`, which shows it there once
   * it's published, or stops featuring it there.
   */
  setPlaylistFeatured: (
    id: string,
    place: FeaturedPlace,
    featured: boolean
  ) => Promise<void>;
  setReadingPlanFeatured: (
    address: string,
    place: FeaturedPlace,
    featured: boolean
  ) => Promise<void>;

  /** Chat providers that can suggest categories and passages (they implement `classifyContent`). */
  classifierProviders: ReadonlySignal<readonly ChatProvider[]>;
  /** The open library's chosen provider, while it's registered. */
  classifier: ReadonlySignal<ChatProvider | null>;
  /** Imported items still to be read for the passages they name; that happens by itself while the editor is open. */
  classifyQueue: ReadonlySignal<number>;
  /** Items waiting for review that the AI hasn't been asked about. */
  aiCandidates: ReadonlySignal<number>;
  /** The latest AI suggestion run the owner started, while the editor shows it. */
  aiRun: ReadonlySignal<AiSuggestionRun | null>;
  /** Picks the agent the owner can ask for suggestions, or none. */
  setClassifier: (providerId: string | null) => Promise<void>;
  setAutoPublish: (autoPublish: boolean) => Promise<void>;
  /**
   * Asks the chosen agent for categories and passages: for the given items,
   * or by default every item waiting for review it hasn't been asked about.
   * Only the owner starts this; nothing asks the AI by itself. Throws a
   * `ContentLibraryError` ("no_classifier") without a chosen agent.
   */
  suggestWithAi: (ids?: readonly string[]) => Promise<void>;
  /** Stops a run after the items already being asked about. */
  stopSuggesting: () => void;
  /** Asks the AI about one item, replacing its earlier suggestions. */
  classifyItem: (id: string) => Promise<void>;
}

/** Progress of an AI suggestion run. */
export interface AiSuggestionRun {
  total: number;
  done: number;
  failed: number;
  running: boolean;
  /** Stop was pressed; the items already being asked about are finishing. */
  stopping?: boolean;
}

/**
 * Remembers, per user, the libraries where they've added a feed, so their
 * app knows to hand the import service each new session key (feeds are
 * checked with it). Nobody else's key is ever sent unasked.
 */
const FEED_OWNER_STORAGE_PREFIX = "seed-bible:content-feed-libraries:";

function readFeedLibraries(userId: string): Set<string> {
  try {
    const stored = safeLocalStorage.getItem(
      `${FEED_OWNER_STORAGE_PREFIX}${userId}`
    );
    const parsed: unknown = stored ? JSON.parse(stored) : [];
    return new Set(
      Array.isArray(parsed)
        ? parsed.filter((v): v is string => typeof v === "string")
        : []
    );
  } catch {
    return new Set();
  }
}

function writeFeedLibraries(userId: string, records: Set<string>): void {
  if (records.size === 0) {
    safeLocalStorage.removeItem(`${FEED_OWNER_STORAGE_PREFIX}${userId}`);
  } else {
    safeLocalStorage.setItem(
      `${FEED_OWNER_STORAGE_PREFIX}${userId}`,
      JSON.stringify([...records])
    );
  }
}
const DEFAULT_IMPORT_POLL_MS = 3000;

/**
 * Suggesting passages and categories only happens while an owner edits a
 * library, so that code loads then rather than with every reader's app.
 */
const loadEditingHelpers = () => import("./customContent/classify");
/** Websites a library remembers for "Check for new pages", most recently imported first. */
const MAX_SITE_SOURCES = 20;

/** Discover content types are per library, so two libraries' categories never collide. */
export function customContentTypeId(
  recordName: string,
  categoryId: string
): string {
  return `custom-content:${recordName}:${categoryId}`;
}

/** Where items with no category, or a deleted one, are listed. */
export const UNCATEGORIZED_ID = "other";

/**
 * Where the library's playlists and reading plans are listed in Discover.
 * Category ids are generated, so this one can't clash with any.
 */
export const COLLECTIONS_ID = "collections";

function collectionFallbackTitle(kind: ContentCollectionRef["kind"]): string {
  return kind === "playlist"
    ? i18n.t("untitled-playlist", { defaultValue: "Untitled playlist" })
    : i18n.t("untitled-reading-plan", { defaultValue: "Untitled plan" });
}

/** When a note was last written, for listing the newest first. */
function noteChangedAt(note: Annotation): number {
  return note.data.updatedAtMs ?? note.data.createdAtMs ?? 0;
}

export function createCustomContentManager(deps: {
  os: CasualOSManager;
  login: Pick<LoginManager, "userId">;
  customizations: Pick<
    CustomizationsManager,
    | "activeCustomization"
    | "activeCustomizationLocator"
    | "editingCustomization"
    | "setEditingContentRecordName"
  >;
  discover: Pick<
    DiscoverManager,
    "registerDiscoverProvider" | "registerContentType"
  >;
  /** Chat providers registered by extensions; ones with `classifyContent` can suggest categories and passages. */
  chats: Pick<ChatsManager, "providers">;
  /** The import worker. Without one, bulk import is off and publishing happens in the browser. */
  importService?: ContentImportService | null;
  /**
   * The reader's app language. Discover leaves out items in a language that
   * matches neither this nor the Bible translation being read.
   */
  uiLanguage?: ReadonlySignal<string>;
  /**
   * Opens a playlist's or reading plan's page in Seed Bible, for the
   * library's ones Discover shows. Without it they aren't shown there.
   */
  openSharedPage?: (
    kind: ContentCollectionRef["kind"],
    locator: string,
    title: string
  ) => void;
  importPollMs?: number;
}): CustomContentManager {
  const { os, login, customizations, discover, chats } = deps;
  const importService = deps.importService ?? null;
  const importPollMs = deps.importPollMs ?? DEFAULT_IMPORT_POLL_MS;
  const store = contentStoreFor(os);

  const recordName = signal<string | null>(null);
  const status = signal<ContentLibraryStatus>("closed");
  const manifest = signal<ContentLibraryManifest | null>(null);
  const chapterIndex = signal<ContentChapterIndex | null>(null);
  const items = signal<readonly ContentItem[]>([]);
  const importProgress = signal<ImportProgress | null>(null);
  const siteImport = signal<SiteImport | null>(null);
  const feeds = signal<readonly ContentFeed[]>([]);
  const playlists = signal<readonly Playlist[]>([]);
  const notes = signal<readonly Annotation[]>([]);
  let notesGeneration = 0;
  const readingPlans = signal<readonly ReadingPlanMetadata[]>([]);
  const collectionsStatus = signal<"loading" | "ready" | "error">("loading");
  // Bumped by every load (and by closing or creating a library), so when two
  // loads overlap, a Retry during the first, say, only the newest one's
  // result is shown, whichever finishes last.
  let collectionsGeneration = 0;
  const pendingWrites = signal(0);
  const isSaving = computed(() => pendingWrites.value > 0);
  // Bumped after the owner publishes, so their own Discover picks it up.
  const publishedVersion = signal(0);

  // Library-wide edits (the manifest, multi-item changes) run one at a
  // time, since each reads the library, changes it and writes it back.
  // Publishing and unpublishing don't go through here: they only touch
  // their own item, so they never wait on anything.
  let writeChain: Promise<unknown> = Promise.resolve();
  const queueWrite = <T,>(run: () => Promise<T>): Promise<T> => {
    pendingWrites.value++;
    const next = writeChain.then(run, run).finally(() => {
      pendingWrites.value--;
    });
    writeChain = next.catch(() => undefined);
    return next;
  };

  const requireSessionKey = (): string => {
    const key = os.sessionKey.value;
    if (!key) {
      throw new ContentLibraryError(
        "not_logged_in",
        "Sign in to change a content library."
      );
    }
    return key;
  };

  /**
   * The open library as it is when a write starts. Writes work from this
   * snapshot rather than re-reading the signals after an `await`: the editor
   * can close in between, and a chapter rebuilt from an emptied item list
   * would take every other item off that chapter.
   */
  const requireOpen = (): {
    record: string;
    current: ContentLibraryManifest;
    all: readonly ContentItem[];
  } => {
    const record = recordName.value;
    const current = manifest.value;
    if (!record || !current) {
      throw new ContentLibraryError(
        "library_not_open",
        "No content library is open."
      );
    }
    return { record, current, all: items.value };
  };

  /**
   * The studio a library belongs to when its branding is shared with a team.
   * Given to the import worker, so imports and feeds there run as the
   * studio's own account and don't stop when this person's sign-in ends.
   */
  const libraryStudioId = (record: string): string | undefined => {
    const customization = customizations.editingCustomization.value;
    return customization?.contentRecordName === record
      ? customization.studioId
      : undefined;
  };

  const setItemsIfOpen = (record: string, next: readonly ContentItem[]) => {
    if (recordName.value === record) {
      items.value = [...next].sort((a, b) => b.createdAt - a.createdAt);
    }
  };

  /**
   * An item being published that names no author of its own gets the
   * library's default author, saved on the item.
   */
  const withDefaultAuthor = (item: ContentItem): ContentItem => {
    const fallback = manifest.value?.defaultAuthor?.trim();
    return item.status === "published" && !item.author?.trim() && fallback
      ? { ...item, author: fallback }
      : item;
  };

  /**
   * Puts one item into the open list as it is now, so a slow edit can't
   * undo a change made to another item meanwhile (a publish, which applies
   * at once). `null` takes it out.
   */
  const putItem = (
    record: string,
    id: string,
    item: ContentItem | null
  ): void => {
    if (recordName.value !== record) {
      return;
    }
    const rest = items.value.filter((i) => i.id !== id);
    setItemsIfOpen(record, item ? [item, ...rest] : rest);
  };

  const writeManifest = async (
    record: string,
    next: ContentLibraryManifest
  ): Promise<void> => {
    assertStored(
      await store.recordData(
        record,
        CONTENT_MANIFEST_ADDRESS,
        next,
        CONTENT_LIBRARY_MARKER
      ),
      "save the content library"
    );
    if (recordName.value === record) {
      manifest.value = next;
    }
  };

  // Each item's writes go out in the order they were made, so publishing
  // then quickly unpublishing an item ends unpublished. Different items
  // never wait on each other: each is its own entry in the record.
  const itemWrites = new Map<string, Promise<unknown>>();
  const inItemOrder = <T,>(id: string, run: () => Promise<T>): Promise<T> => {
    const next = (itemWrites.get(id) ?? Promise.resolve()).then(run, run);
    const settled = next.catch(() => undefined);
    itemWrites.set(id, settled);
    void settled.then(() => {
      if (itemWrites.get(id) === settled) {
        itemWrites.delete(id);
      }
    });
    return next;
  };

  const writeItem = (record: string, item: ContentItem): Promise<void> =>
    inItemOrder(item.id, async () => {
      assertStored(
        await store.recordData(
          record,
          contentItemAddress(item.id),
          item,
          CONTENT_ITEM_MARKER
        ),
        "save the item"
      );
    });

  /**
   * Rebuilds chapters after items were saved: on the import worker when
   * there is one, so a library has a single publisher, otherwise here.
   */
  const publish = async (
    record: string,
    options: { keys?: Iterable<string>; full?: boolean },
    allItems: readonly ContentItem[]
  ): Promise<void> => {
    const next = importService
      ? await importService.publish(requireSessionKey(), {
          contentRecordName: record,
          ...(options.keys ? { keys: [...options.keys] } : {}),
          ...(options.full ? { full: true } : {}),
        })
      : await publishChapters(store, record, {
          ...options,
          items: allItems,
          ...(recordName.value === record
            ? { defaultAuthor: manifest.value?.defaultAuthor ?? null }
            : {}),
        });
    if (recordName.value === record) {
      chapterIndex.value = next;
    }
    publishedVersion.value++;
  };

  /**
   * Chapter rebuilds, batched. Rebuilding is the slow part of publishing,
   * so instead of one rebuild per change, the chapters changes touch are
   * collected and rebuilt together: while one batch is being rebuilt, new
   * changes join the next. Only one rebuild runs at a time, and each starts
   * from the items as they are when it starts (after the changes that asked
   * for it were saved), so no change can be left out of its chapters.
   * Resolves once the asked-for chapters are rebuilt.
   */
  interface PendingPublish {
    keys: Set<string>;
    full: boolean;
    waiters: { resolve: () => void; reject: (error: unknown) => void }[];
  }
  const pendingPublishes = new Map<string, PendingPublish>();
  const isPublishing = signal(false);

  const runPublisher = async (): Promise<void> => {
    for (;;) {
      const next = pendingPublishes.entries().next();
      if (next.done) {
        // Checked and cleared in the same step, so a change scheduled from
        // here on starts a new run.
        isPublishing.value = false;
        return;
      }
      const [record, batch] = next.value;
      pendingPublishes.delete(record);
      try {
        const current =
          recordName.value === record
            ? items.value
            : await loadLibraryItems(store, record);
        await publish(
          record,
          { keys: batch.keys, ...(batch.full ? { full: true } : {}) },
          current
        );
        batch.waiters.forEach((waiter) => waiter.resolve());
      } catch (error) {
        batch.waiters.forEach((waiter) => waiter.reject(error));
      }
    }
  };

  const schedulePublish = (
    record: string,
    options: { keys?: Iterable<string>; full?: boolean }
  ): Promise<void> => {
    const batch = pendingPublishes.get(record) ?? {
      keys: new Set<string>(),
      full: false,
      waiters: [],
    };
    for (const key of options.keys ?? []) {
      batch.keys.add(key);
    }
    batch.full ||= options.full === true;
    const done = new Promise<void>((resolve, reject) => {
      batch.waiters.push({ resolve, reject });
    });
    pendingPublishes.set(record, batch);
    if (!isPublishing.value) {
      isPublishing.value = true;
      void runPublisher();
    }
    return done;
  };

  const reloadItems = async (record: string): Promise<void> => {
    const loaded = await loadLibraryItems(store, record);
    setItemsIfOpen(record, loaded);
  };

  // --- Watching an import ---

  let watchGeneration = 0;

  const isActive = (progress: ImportProgress | null) =>
    !!progress && ACTIVE_IMPORT_STATUSES.includes(progress.status);

  /** A website import that hasn't started importing pages yet. */
  const isSiteLookup = (progress: ImportProgress | null) =>
    progress?.kind === "site" &&
    (progress.status === "listing" || progress.status === "awaiting_pick");

  const refreshSiteImport = async (
    key: string,
    id: string
  ): Promise<SiteImport> => {
    const next = await importService!.getSiteImport(key, id);
    siteImport.value = isSiteLookup(next.progress) ? next : null;
    return next;
  };

  /**
   * Polls an import while the editor shows its library, reloading the items
   * whenever more of them have been added, and once more when it ends.
   */
  const watchImport = (record: string, initial: ImportProgress): void => {
    importProgress.value = initial;
    const generation = ++watchGeneration;
    let settled = initial.done + initial.failed;
    const watching = () =>
      generation === watchGeneration && recordName.value === record;

    const tick = async (): Promise<void> => {
      if (
        !watching() ||
        !importService ||
        !isActive(importProgress.value) ||
        // Listed and waiting: nothing changes until the owner picks.
        (importProgress.value?.status === "awaiting_pick" &&
          siteImport.value?.candidates)
      ) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, importPollMs));
      const current = importProgress.value;
      const key = os.sessionKey.value;
      if (!watching() || !current || !key) {
        return;
      }
      try {
        const next = isSiteLookup(current)
          ? (await refreshSiteImport(key, current.id)).progress
          : await importService.getImport(key, current.id);
        if (!watching()) {
          return;
        }
        importProgress.value = next;
        const nowSettled = next.done + next.failed;
        if (nowSettled !== settled || !isActive(next)) {
          settled = nowSettled;
          await reloadItems(record);
        }
      } catch (error) {
        console.warn("Couldn't check on the content import:", error);
      }
      void tick();
    };
    void tick();
  };

  const stopWatching = () => {
    watchGeneration++;
    importProgress.value = null;
    siteImport.value = null;
  };

  // --- Editing ---

  const openLibrary = async (record: string): Promise<void> => {
    stopWatching();
    recordName.value = record;
    status.value = "loading";
    manifest.value = null;
    chapterIndex.value = null;
    items.value = [];
    feeds.value = [];
    playlists.value = [];
    readingPlans.value = [];
    notes.value = [];
    notesGeneration++;
    collectionsStatus.value = "loading";
    try {
      const [loadedManifest, loadedIndex, loadedItems] = await Promise.all([
        readLibraryManifest(store, record),
        readChapterIndex(store, record),
        loadLibraryItems(store, record),
      ]);
      if (recordName.value !== record) {
        return;
      }
      manifest.value = loadedManifest;
      chapterIndex.value = loadedIndex;
      setItemsIfOpen(record, loadedItems);
      status.value = "ready";
      void loadCollections(record);
      void loadNotes(record);
    } catch (error) {
      if (recordName.value !== record) {
        return;
      }
      if (
        error instanceof ContentLibraryError &&
        error.code === "library_not_found"
      ) {
        status.value = "missing";
      } else {
        console.error("Failed to load content library:", error);
        status.value = "error";
      }
      return;
    }

    const key = os.sessionKey.value;
    if (importService && key) {
      try {
        const active = await importService.findActiveImport(key, record);
        if (active && isSiteLookup(active)) {
          await refreshSiteImport(key, active.id);
        }
        if (active && recordName.value === record) {
          watchImport(record, active);
        }
      } catch (error) {
        console.warn("Couldn't check for a running content import:", error);
      }
      await loadFeeds(record, { resumePaused: true });
    }
  };

  const closeLibrary = (): void => {
    stopWatching();
    stopRequested = true;
    aiGeneration++;
    aiRun.value = null;
    unsaved.clear();
    recordName.value = null;
    status.value = "closed";
    manifest.value = null;
    chapterIndex.value = null;
    items.value = [];
    feeds.value = [];
    playlists.value = [];
    readingPlans.value = [];
    notes.value = [];
    notesGeneration++;
    collectionsStatus.value = "loading";
    collectionsGeneration++;
    feedWatchGeneration++;
  };

  // --- Playlists and reading plans ---

  /**
   * `entry` knowing the Custom Branding the library belongs to, for its share
   * link, when it was saved without it.
   */
  const withLibraryLocator = <T extends { customizationLocator?: string }>(
    entry: T
  ): T => {
    const locator = manifest.peek()?.customizationLocator;
    return entry.customizationLocator || !locator
      ? entry
      : { ...entry, customizationLocator: locator };
  };

  const loadCollections = async (record: string): Promise<void> => {
    const generation = ++collectionsGeneration;
    const isCurrent = () =>
      generation === collectionsGeneration && recordName.value === record;
    try {
      const loaded = await loadLibraryCollections(store, record);
      if (!isCurrent()) {
        return;
      }
      playlists.value = loaded.playlists.map(withLibraryLocator);
      readingPlans.value = loaded.readingPlans.map(withLibraryLocator);
      collectionsStatus.value = "ready";
    } catch (error) {
      console.error("Failed to load the library's playlists and plans:", error);
      if (isCurrent()) {
        collectionsStatus.value = "error";
      }
    }
  };

  const loadNotes = async (record: string): Promise<void> => {
    const generation = ++notesGeneration;
    try {
      const entries = await store.listByMarker(
        record,
        BRANDING_ANNOTATION_MARKER
      );
      if (generation !== notesGeneration || recordName.value !== record) {
        return;
      }
      notes.value = entries
        .flatMap((entry) => {
          const parsed = annotationSchema.safeParse(entry.data);
          return parsed.success ? [parsed.data] : [];
        })
        .sort((a, b) => noteChangedAt(b) - noteChangedAt(a));
    } catch (error) {
      // The rest of the library still works; the table just shows no notes.
      console.error("Failed to load the library's notes:", error);
    }
  };

  const refreshNotes = async (): Promise<void> => {
    const record = recordName.value;
    if (record) {
      await loadNotes(record);
    }
  };

  const reloadCollections = async (): Promise<void> => {
    const record = recordName.value;
    if (record) {
      await loadCollections(record);
    }
  };

  /**
   * After a playlist or reading plan changes how Discover shows it: the
   * owner's own Discover and the library's coverage catch up.
   */
  const collectionShownChanged = async (record: string): Promise<void> => {
    publishedVersion.value++;
    try {
      const index = await readChapterIndex(store, record);
      if (recordName.value === record) {
        chapterIndex.value = index;
      }
    } catch (error) {
      console.warn("Could not reload the library's chapter index", error);
    }
  };

  const updatePlaylist = async (
    change: (record: string) => Promise<Playlist>
  ): Promise<void> => {
    const { record } = requireOpen();
    const saved = await change(record);
    if (recordName.value === record) {
      playlists.value = playlists.value.map((p) =>
        p.id === saved.id ? withLibraryLocator(saved) : p
      );
    }
    await collectionShownChanged(record);
  };

  const updateReadingPlan = async (
    change: (record: string) => Promise<ReadingPlanMetadata>
  ): Promise<void> => {
    const { record } = requireOpen();
    const saved = await change(record);
    if (recordName.value === record) {
      readingPlans.value = readingPlans.value.map((p) =>
        p.address === saved.address ? withLibraryLocator(saved) : p
      );
    }
    await collectionShownChanged(record);
  };

  const setPlaylistPublished = (id: string, published: boolean) =>
    updatePlaylist((record) =>
      setLibraryPlaylistPublished(store, record, id, published)
    );

  const setPlaylistPassages = (
    id: string,
    passages: readonly ContentPassage[]
  ) =>
    updatePlaylist((record) =>
      setLibraryPlaylistPassages(store, record, id, passages)
    );

  const setPlaylistFeatured = (
    id: string,
    place: FeaturedPlace,
    featured: boolean
  ) =>
    updatePlaylist((record) =>
      setLibraryPlaylistFeatured(store, record, id, place, featured)
    );

  const deletePlaylist = async (id: string): Promise<void> => {
    const { record } = requireOpen();
    await deleteLibraryPlaylist(store, record, id);
    if (recordName.value === record) {
      playlists.value = playlists.value.filter((p) => p.id !== id);
    }
    await collectionShownChanged(record);
  };

  const setReadingPlanPublished = (address: string, published: boolean) =>
    updateReadingPlan((record) =>
      setLibraryReadingPlanPublished(store, record, address, published)
    );

  const setReadingPlanPassages = (
    address: string,
    passages: readonly ContentPassage[]
  ) =>
    updateReadingPlan((record) =>
      setLibraryReadingPlanPassages(store, record, address, passages)
    );

  const setReadingPlanFeatured = (
    address: string,
    place: FeaturedPlace,
    featured: boolean
  ) =>
    updateReadingPlan((record) =>
      setLibraryReadingPlanFeatured(store, record, address, place, featured)
    );

  const deleteReadingPlan = async (address: string): Promise<void> => {
    const { record } = requireOpen();
    await deleteLibraryReadingPlan(store, record, address);
    if (recordName.value === record) {
      readingPlans.value = readingPlans.value.filter(
        (p) => p.address !== address
      );
    }
    await collectionShownChanged(record);
  };

  // Signing out (or in as someone else) closes the library, so the last
  // owner's drafts don't stay in memory and nothing keeps working with a
  // session that has ended.
  let libraryUser = login.userId.peek();
  effect(() => {
    const userId = login.userId.value;
    if (userId !== libraryUser) {
      libraryUser = userId;
      if (recordName.peek()) {
        closeLibrary();
      }
    }
  });

  const createLibrary = (): Promise<void> =>
    queueWrite(async () => {
      const userId = login.userId.value;
      const customization = customizations.editingCustomization.value;
      if (!userId || !customization) {
        throw new ContentLibraryError(
          "not_logged_in",
          "Sign in and open a Custom Branding to create a content library."
        );
      }
      const record = `${CONTENT_RECORD_PREFIX}${uuid()}`;
      // A shared customization's library belongs to its studio too, which
      // only the studio's admins may add records to.
      const createdRecord = customization.studioId
        ? await os.createStudioRecord(record, customization.studioId)
        : await os.createRecord(record, userId);
      if (!createdRecord.success) {
        throw new ContentLibraryError(
          String(createdRecord.errorCode),
          `Failed to create the content library: ${createdRecord.errorMessage}`
        );
      }
      const created: ContentLibraryManifest = {
        schemaVersion: 1,
        name: customization.name,
        customizationLocator: `${customization.studioId ?? userId}.${customization.id}`,
        categories: [],
        updatedAt: Date.now(),
      };
      await writeManifest(record, created);
      await customizations.setEditingContentRecordName(record);
      stopWatching();
      recordName.value = record;
      manifest.value = created;
      chapterIndex.value = { schemaVersion: 1, chapters: {}, updatedAt: 0 };
      items.value = [];
      notesGeneration++;
      notes.value = [];
      // A new library has no playlists or plans to load.
      collectionsGeneration++;
      playlists.value = [];
      readingPlans.value = [];
      collectionsStatus.value = "ready";
      status.value = "ready";
    });

  const deleteLibrary = (): Promise<void> =>
    queueWrite(async () => {
      const { record } = requireOpen();
      const running = importProgress.value;
      if (importService && isActive(running) && running) {
        await importService.cancelImport(requireSessionKey(), running.id);
      }
      stopWatching();
      // Readers stop finding the library first, so they never see a half-erased one.
      await customizations.setEditingContentRecordName(null);
      const erase = async (address: string): Promise<boolean> => {
        try {
          const erased = await store.eraseData(record, address);
          return erased.success || erased.errorCode === "data_not_found";
        } catch {
          return false;
        }
      };
      let complete = true;
      try {
        for (const marker of [
          CONTENT_CHAPTER_MARKER,
          CONTENT_ITEM_MARKER,
          ...LIBRARY_COLLECTION_MARKERS,
          BRANDING_ANNOTATION_MARKER,
        ]) {
          for (const entry of await store.listByMarker(record, marker)) {
            complete = (await erase(entry.address)) && complete;
          }
        }
        for (const address of [
          CONTENT_CHAPTER_INDEX_ADDRESS,
          CONTENT_RECENT_ADDRESS,
          CONTENT_FEATURED_ADDRESS,
          CONTENT_IMPORT_STATUS_ADDRESS,
          CONTENT_IMPORT_ACCESS_ADDRESS,
        ]) {
          complete = (await erase(address)) && complete;
        }
      } catch {
        complete = false;
      }
      // The manifest goes last, and only once the rest is gone: with it, the
      // library can still be opened to finish deleting it.
      if (!complete || !(await erase(CONTENT_MANIFEST_ADDRESS))) {
        await customizations.setEditingContentRecordName(record);
        throw new ContentLibraryError(
          "delete_incomplete",
          "Some of the content library couldn't be deleted."
        );
      }
      closeLibrary();
    });

  const addCategory = (name: string): Promise<ContentCategory> =>
    queueWrite(async () => {
      const { record, current } = requireOpen();
      const category: ContentCategory = {
        id: `cat_${uuid()}`,
        name: name.trim(),
      };
      await writeManifest(record, {
        ...current,
        categories: [...current.categories, category],
        updatedAt: Date.now(),
      });
      return category;
    });

  const renameCategory = (id: string, name: string): Promise<void> =>
    queueWrite(async () => {
      const { record, current } = requireOpen();
      await writeManifest(record, {
        ...current,
        categories: current.categories.map((category) =>
          category.id === id ? { ...category, name: name.trim() } : category
        ),
        updatedAt: Date.now(),
      });
      publishedVersion.value++;
    });

  const removeCategory = (id: string): Promise<void> =>
    queueWrite(async () => {
      const { record, current, all } = requireOpen();
      const now = Date.now();
      const keys = new Set<string>();
      for (const item of all) {
        if (!item.categoryIds.includes(id)) {
          continue;
        }
        const updated: ContentItem = {
          ...item,
          categoryIds: item.categoryIds.filter((c) => c !== id),
          updatedAt: now,
        };
        await writeItem(record, updated);
        putItem(record, updated.id, updated);
        for (const key of publishedChapterKeys(updated)) {
          keys.add(key);
        }
      }
      await writeManifest(record, {
        ...current,
        categories: current.categories.filter((c) => c.id !== id),
        updatedAt: now,
      });
      return { record, keys };
    }).then(({ record, keys }) =>
      keys.size > 0
        ? schedulePublish(record, { keys })
        : void publishedVersion.value++
    );

  const setDefaultAuthor = (author: string): Promise<void> =>
    queueWrite(async () => {
      const { record, current } = requireOpen();
      const trimmed = author.trim();
      const next: ContentLibraryManifest = {
        ...current,
        updatedAt: Date.now(),
      };
      if (trimmed) {
        next.defaultAuthor = trimmed;
      } else {
        delete next.defaultAuthor;
      }
      await writeManifest(record, next);
    });

  const saveItem = (
    input: ContentItemInput,
    options: { publish?: boolean } = {}
  ): Promise<ContentItem> =>
    queueWrite(async () => {
      const { record, current, all } = requireOpen();
      const url = input.url.trim();
      if (!normalizeContentUrl(url)) {
        throw new ContentLibraryError(
          "invalid_url",
          "Content links must start with http:// or https://."
        );
      }
      const before = input.id
        ? all.find((item) => item.id === input.id)
        : undefined;
      const now = Date.now();
      const knownCategories = new Set(current.categories.map((c) => c.id));
      const wasPublished = before?.status === "published";
      const metadata: ContentItemMetadata = { ...before?.metadata };
      // Measured from the old link's video.
      if (before && before.url !== url) {
        delete metadata.durationSeconds;
      }
      if (input.language !== undefined) {
        const language = input.language.trim();
        if (language) {
          metadata.language = language;
        } else {
          delete metadata.language;
        }
      }
      if (input.translation !== undefined) {
        const translation = input.translation.trim();
        if (translation) {
          metadata.translation = translation;
        } else {
          delete metadata.translation;
        }
      }
      const filter = input.filter ?? before?.filter;
      if (filter === "translation" && !metadata.translation) {
        throw new ContentLibraryError(
          "translation_required",
          "Pick the translation this item is for."
        );
      }
      const shouldPublish = options.publish ?? wasPublished;
      const parsed = contentItemSchema.safeParse({
        id: before?.id ?? `item_${uuid()}`,
        url,
        // Saving without publishing keeps an imported item in review.
        status: shouldPublish
          ? "published"
          : before && before.status !== "published"
            ? before.status === "failed"
              ? "needs_review"
              : before.status
            : "draft",
        title: input.title.trim(),
        description: input.description.trim(),
        ...(input.image?.trim() ? { image: input.image.trim() } : {}),
        ...(input.author?.trim() ? { author: input.author.trim() } : {}),
        categoryIds: input.categoryIds.filter((id) => knownCategories.has(id)),
        references: input.references,
        // The embedded video belongs to the page; a new link drops it.
        ...(before?.mediaUrl && before.url === url
          ? { mediaUrl: before.mediaUrl }
          : {}),
        ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
        ...(filter && filter !== "default" ? { filter } : {}),
        // Only the opt-out is stored; playing inline is the default. Like the
        // embedded video, it was chosen for the old link, so a new one drops it.
        ...((input.playInline ??
          (before?.url === url ? before.playInline : undefined)) === false
          ? { playInline: false }
          : {}),
        ...((input.featured ?? before?.featured) ? { featured: true } : {}),
        ...((input.featuredOnToday ?? before?.featuredOnToday)
          ? { featuredOnToday: true }
          : {}),
        ...(before?.origin ? { origin: before.origin } : {}),
        createdAt: before?.createdAt ?? now,
        updatedAt: now,
      });
      if (!parsed.success) {
        throw new ContentLibraryError("invalid_item", parsed.error.message);
      }
      const saved = withDefaultAuthor(parsed.data);
      await writeItem(record, saved);
      putItem(record, saved.id, saved);
      return { record, saved, keys: affectedChapterKeys(before, saved) };
    }).then(async ({ record, saved, keys }) => {
      // Outside the queue: other edits needn't wait for the rebuild.
      if (keys.size > 0) {
        await schedulePublish(record, { keys });
      }
      return saved;
    });

  /**
   * Publishes or unpublishes an item. The list shows the change at once,
   * and the owner can go straight on to the next item: the item is saved in
   * the background, and its chapters join the next batch of rebuilds.
   * If saving fails, the item goes back to how it was.
   */
  const setItemPublished = async (
    id: string,
    published: boolean
  ): Promise<void> => {
    const { record, all } = requireOpen();
    const before = all.find((i) => i.id === id);
    if (!before || (before.status === "published") === published) {
      return;
    }
    const after = withDefaultAuthor({
      ...before,
      // Unpublishing makes a draft, as saving an unpublished edit does.
      status: published ? "published" : "draft",
      updatedAt: Date.now(),
    });
    putItem(record, id, after);
    try {
      await writeItem(record, after);
    } catch (error) {
      // Only if nothing newer has replaced it meanwhile.
      if (items.value.find((i) => i.id === id) === after) {
        putItem(record, id, before);
      }
      throw error;
    }
    const keys = affectedChapterKeys(before, after);
    if (keys.size > 0) {
      await schedulePublish(record, { keys });
    }
  };

  const deleteItem = (id: string): Promise<void> =>
    queueWrite(async () => {
      const { record, all } = requireOpen();
      const before = all.find((item) => item.id === id);
      if (!before) {
        return null;
      }
      await inItemOrder(id, async () => {
        const erased = await store.eraseData(record, contentItemAddress(id));
        if (!erased.success && erased.errorCode !== "data_not_found") {
          assertStored(erased, "delete the item");
        }
      });
      putItem(record, id, null);
      return { record, keys: affectedChapterKeys(before, undefined) };
    }).then(async (deleted) => {
      if (deleted && deleted.keys.size > 0) {
        await schedulePublish(deleted.record, { keys: deleted.keys });
      }
    });

  /** Items saved at once by a change to many of them. */
  const PARALLEL_ITEM_WRITES = 6;

  /**
   * Changes many items: each shows the change at once, they're saved a few
   * at a time, and their chapters are rebuilt together afterwards. `change`
   * gives the item as it should be, or the same object to leave it alone.
   * It runs again on the item as it is when its turn to save comes, so an
   * edit made meanwhile isn't lost, which means it must give back the same
   * object for an item it has already changed. An item that fails to save
   * goes back to how it was, and the first failure is thrown once the rest
   * are saved. Resolves with how many items changed.
   */
  const changeItems = async (
    ids: readonly string[] | null,
    change: (item: ContentItem, library: ContentLibraryManifest) => ContentItem,
    options: {
      /**
       * Leave an item the owner changed after this change was shown, instead
       * of applying the change on top. A one-item publish or category pick
       * made while a group action waits its turn is the newer choice.
       */
      keepNewer?: boolean;
    } = {}
  ): Promise<number> => {
    const { record, keys, count, failure } = await queueWrite(async () => {
      const { record, current, all } = requireOpen();
      const wanted = ids ? new Set(ids) : null;
      const changed = all.flatMap((before) => {
        if (wanted && !wanted.has(before.id)) {
          return [];
        }
        const after = change(before, current);
        return after === before ? [] : [{ before, after }];
      });
      // Shown at once, so an item published meanwhile is published with
      // this change rather than putting the old item back.
      for (const { after } of changed) {
        putItem(record, after.id, after);
      }
      const keys = new Set<string>();
      let failure: unknown = null;
      for (let i = 0; i < changed.length; i += PARALLEL_ITEM_WRITES) {
        const results = await Promise.allSettled(
          changed.slice(i, i + PARALLEL_ITEM_WRITES).map(({ before, after }) =>
            inItemOrder(after.id, async () => {
              // The item as it is now, in case it changed since.
              const latest = items.value.find((it) => it.id === after.id);
              if (
                !latest ||
                (options.keepNewer &&
                  latest !== after &&
                  latest.updatedAt >= after.updatedAt)
              ) {
                return;
              }
              const saved = change(latest, current);
              try {
                assertStored(
                  await store.recordData(
                    record,
                    contentItemAddress(saved.id),
                    saved,
                    CONTENT_ITEM_MARKER
                  ),
                  "save the item"
                );
              } catch (error) {
                if (items.value.find((it) => it.id === after.id) === after) {
                  putItem(record, before.id, before);
                }
                throw error;
              }
              if (saved !== latest) {
                putItem(record, saved.id, saved);
              }
              for (const key of affectedChapterKeys(before, saved)) {
                keys.add(key);
              }
            })
          )
        );
        for (const result of results) {
          if (result.status === "rejected" && failure === null) {
            failure = result.reason;
          }
        }
      }
      return { record, keys, count: changed.length, failure };
    });
    if (keys.size > 0) {
      await schedulePublish(record, { keys });
    }
    if (failure !== null) {
      throw failure;
    }
    return count;
  };

  const cleanupTitles = (): Promise<number> =>
    changeItems(null, (item, library) => {
      const title = trimSiteName(item.title, [library.defaultAuthor], item.url);
      return title === item.title
        ? item
        : { ...item, title, updatedAt: Date.now() };
    });

  const setItemsPublished = (
    ids: readonly string[],
    published: boolean
  ): Promise<number> =>
    changeItems(
      ids,
      (item) =>
        (item.status === "published") === published ||
        // Discover has nowhere to show an item without passages.
        (published && item.references.length === 0)
          ? item
          : withDefaultAuthor({
              ...item,
              status: published ? "published" : "draft",
              updatedAt: Date.now(),
            }),
      { keepNewer: true }
    );

  const setItemsFeatured = (
    ids: readonly string[],
    place: FeaturedPlace,
    featured: boolean
  ): Promise<number> => {
    const field = FEATURED_FIELDS[place];
    return changeItems(
      ids,
      (item) => {
        if (!!item[field] === featured) {
          return item;
        }
        const { [field]: _old, ...rest } = item;
        return {
          ...rest,
          ...(featured ? { [field]: true } : {}),
          updatedAt: Date.now(),
        };
      },
      { keepNewer: true }
    );
  };

  const setItemsCategory = async (
    ids: readonly string[],
    categoryId: string | null
  ): Promise<number> => {
    const { current } = requireOpen();
    if (
      categoryId !== null &&
      !current.categories.some((category) => category.id === categoryId)
    ) {
      throw new ContentLibraryError(
        "unknown_category",
        "That category isn't in this library."
      );
    }
    return changeItems(
      ids,
      (item) => {
        const next = categoryId
          ? [categoryId, ...item.categoryIds.filter((id) => id !== categoryId)]
          : [];
        return next.length === item.categoryIds.length &&
          next.every((id, i) => id === item.categoryIds[i])
          ? item
          : { ...item, categoryIds: next, updatedAt: Date.now() };
      },
      { keepNewer: true }
    );
  };

  const deleteItems = async (ids: readonly string[]): Promise<number> => {
    const { record, keys, count, failure } = await queueWrite(async () => {
      const { record, all } = requireOpen();
      const wanted = new Set(ids);
      const doomed = all.filter((item) => wanted.has(item.id));
      const keys = new Set<string>();
      let count = 0;
      let failure: unknown = null;
      for (let i = 0; i < doomed.length; i += PARALLEL_ITEM_WRITES) {
        const results = await Promise.allSettled(
          doomed.slice(i, i + PARALLEL_ITEM_WRITES).map((before) =>
            inItemOrder(before.id, async () => {
              const erased = await store.eraseData(
                record,
                contentItemAddress(before.id)
              );
              if (!erased.success && erased.errorCode !== "data_not_found") {
                assertStored(erased, "delete the item");
              }
              putItem(record, before.id, null);
              count++;
              for (const key of affectedChapterKeys(before, undefined)) {
                keys.add(key);
              }
            })
          )
        );
        for (const result of results) {
          if (result.status === "rejected" && failure === null) {
            failure = result.reason;
          }
        }
      }
      return { record, keys, count, failure };
    });
    if (keys.size > 0) {
      await schedulePublish(record, { keys });
    }
    if (failure !== null) {
      throw failure;
    }
    return count;
  };

  const rebuildIndex = (): Promise<void> =>
    schedulePublish(requireOpen().record, { full: true });

  // --- Importing ---

  const importEntries = async (
    entries: readonly ImportEntry[],
    options: {
      books?: TranslationBook[];
      language?: string;
      /** The translations a `translation` column is matched against. */
      translations?: readonly Translation[];
      audience?: ImportAudience;
    } = {}
  ): Promise<ImportSummary> => {
    const importAudience = audienceFields(options.audience);
    if (!importService) {
      throw new ContentLibraryError(
        "import_unavailable",
        "Importing isn't set up on this server."
      );
    }
    const { record, current, all } = requireOpen();
    const key = requireSessionKey();
    const inLibrary = new Set(
      all.map((item) => normalizeContentUrl(item.url)).filter(Boolean)
    );
    const categoryByName = new Map(
      current.categories.map((c) => [c.name.trim().toLowerCase(), c.id])
    );
    const unknownCategories = new Set<string>();
    const unrecognizedPassages: string[] = [];
    const unrecognizedLanguages = new Set<string>();
    const unrecognizedTranslations = new Set<string>();
    let alreadyInLibrary = 0;

    const inputs: ImportItemInput[] = [];
    const parsePassages = entries.some((entry) => entry.passages)
      ? (await import("./customContent/passages")).parsePassages
      : null;
    for (const entry of entries) {
      if (inLibrary.has(normalizeContentUrl(entry.url))) {
        alreadyInLibrary++;
        continue;
      }
      const categoryIds: string[] = [];
      for (const name of entry.categories ?? []) {
        const id = categoryByName.get(name.toLowerCase());
        if (id) {
          categoryIds.push(id);
        } else {
          unknownCategories.add(name);
        }
      }
      let references: ContentReference[] | undefined;
      if (entry.passages) {
        const parsed = parsePassages!(entry.passages, options.books);
        references = parsed.references;
        unrecognizedPassages.push(...parsed.unrecognized);
      }
      // Trimmed to the item limits here: one over-long cell would otherwise
      // get the whole import refused.
      const title = entry.title?.slice(0, MAX_CONTENT_TITLE_LENGTH);
      const description = entry.description?.slice(
        0,
        MAX_CONTENT_DESCRIPTION_LENGTH
      );
      const author = entry.author?.slice(0, 200);
      let rowLanguage: string | null = null;
      if (entry.language) {
        rowLanguage = parseLanguage(entry.language);
        if (!rowLanguage) {
          unrecognizedLanguages.add(entry.language);
        }
      }
      let translation: string | undefined;
      if (entry.translation) {
        const found = findTranslation(
          entry.translation,
          options.translations ?? []
        );
        if (found) {
          translation = found.id;
          rowLanguage ??= translationLanguage(found);
        } else {
          unrecognizedTranslations.add(entry.translation);
        }
      }
      const language = rowLanguage ?? options.language;
      inputs.push({
        url: entry.url,
        ...(title ? { title } : {}),
        ...(description ? { description } : {}),
        ...(author ? { author } : {}),
        ...(language ? { language } : {}),
        // A row naming its own translation is shown to that Bible's readers,
        // whatever the import chose for the rest.
        ...(translation
          ? { filter: "translation" as const, translation }
          : importAudience),
        ...(categoryIds.length ? { categoryIds } : {}),
        ...(references?.length ? { references } : {}),
      });
    }
    await sendImport(record, key, inputs);
    return {
      queued: inputs.length,
      alreadyInLibrary,
      unknownCategories: [...unknownCategories],
      unrecognizedPassages,
      unrecognizedLanguages: [...unrecognizedLanguages],
      unrecognizedTranslations: [...unrecognizedTranslations],
    };
  };

  const sendImport = async (
    record: string,
    key: string,
    inputs: ImportItemInput[]
  ): Promise<void> => {
    if (inputs.length === 0) {
      return;
    }
    if (inputs.length > MAX_IMPORT_ITEMS) {
      throw new ContentLibraryError(
        "too_many_items",
        `One import can hold up to ${MAX_IMPORT_ITEMS} links.`
      );
    }
    const started = await importService!.startImport(key, {
      contentRecordName: record,
      studioId: libraryStudioId(record),
      items: inputs,
    });
    watchImport(record, started);
  };

  const cancelImport = async (): Promise<void> => {
    const running = importProgress.value;
    const record = recordName.value;
    if (!importService || !running || !record) {
      return;
    }
    const cancelled = await importService.cancelImport(
      requireSessionKey(),
      running.id
    );
    watchGeneration++;
    importProgress.value = cancelled;
    siteImport.value = null;
    await reloadItems(record);
  };

  const studioImporters = signal<ReadonlyMap<string, StudioImporter["status"]>>(
    new Map()
  );
  const setStudioImporter = (
    studioId: string,
    importer: StudioImporter
  ): void => {
    studioImporters.value = new Map(studioImporters.value).set(
      studioId,
      importer.status
    );
  };

  const checkStudioImporter = async (studioId: string): Promise<void> => {
    const key = os.sessionKey.value;
    if (!importService || !key) {
      return;
    }
    try {
      setStudioImporter(
        studioId,
        await importService.getStudioImporter(key, studioId)
      );
    } catch (error) {
      console.warn("Couldn't check the studio's importer:", error);
    }
  };

  const restoreStudioImporter = async (studioId: string): Promise<void> => {
    setStudioImporter(
      studioId,
      await requireImportService().restoreStudioImporter(
        requireSessionKey(),
        studioId
      )
    );
    // The open library's paused import, if any, is running again.
    const paused = importProgress.value;
    const record = recordName.value;
    if (paused?.status === "paused_signin" && record) {
      watchImport(
        record,
        await requireImportService().getImport(requireSessionKey(), paused.id)
      );
    }
    if (record) {
      await loadFeeds(record);
    }
  };

  const resumeImport = async (): Promise<void> => {
    const paused = importProgress.value;
    const record = recordName.value;
    if (!importService || !paused || !record) {
      return;
    }
    const resumed = await importService.resumeImport(
      requireSessionKey(),
      paused.id
    );
    watchImport(record, resumed);
  };

  // --- Importing a website ---

  const siteCandidates = computed(() => {
    const found = siteImport.value?.candidates ?? [];
    const inLibrary = new Set(
      items.value.map((item) => normalizeContentUrl(item.url)).filter(Boolean)
    );
    const pages = found.filter(
      (page) => !inLibrary.has(normalizeContentUrl(page.url))
    );
    return { pages, alreadyInLibrary: found.length - pages.length };
  });

  const lookUpSite = async (
    request: Omit<StartSiteImportRequest, "contentRecordName">
  ): Promise<void> => {
    if (!importService) {
      throw new ContentLibraryError(
        "import_unavailable",
        "Importing isn't set up on this server."
      );
    }
    const { record } = requireOpen();
    const started = await importService.startSiteImport(requireSessionKey(), {
      ...request,
      contentRecordName: record,
      studioId: libraryStudioId(record),
    });
    siteImport.value = started;
    watchImport(record, started.progress);
  };

  const startSiteImport = (request: {
    site: string;
    include?: string[];
    exclude?: string[];
    language?: string;
    audience?: ImportAudience;
  }): Promise<void> => {
    const audience = audienceFields(request.audience);
    return lookUpSite({
      site: request.site,
      ...(request.include?.length ? { include: request.include } : {}),
      ...(request.exclude?.length ? { exclude: request.exclude } : {}),
      ...(request.language ? { language: request.language } : {}),
      ...(audience.filter ? { audience } : {}),
    });
  };

  const checkSiteForNewPages = async (sourceId: string): Promise<void> => {
    const source = manifest.value?.siteSources?.find((s) => s.id === sourceId);
    if (!source) {
      throw new ContentLibraryError(
        "site_not_found",
        "That website isn't saved in this library."
      );
    }
    await lookUpSite({
      site: source.site,
      include: source.include,
      exclude: source.exclude,
      sourceId: source.id,
      sinceCrawlId: source.newestCrawlId,
      ...(source.language ? { language: source.language } : {}),
      ...(source.filter
        ? {
            audience: {
              filter: source.filter,
              ...(source.translation
                ? { translation: source.translation }
                : {}),
            },
          }
        : {}),
    });
  };

  const pickSitePages = async (itemIds: readonly string[]): Promise<void> => {
    const lookup = siteImport.value;
    if (!importService || lookup?.progress.status !== "awaiting_pick") {
      throw new ContentLibraryError(
        "nothing_to_pick",
        "There's no website import waiting for pages to be picked."
      );
    }
    const { record } = requireOpen();
    const started = await importService.pickSitePages(
      requireSessionKey(),
      lookup.progress.id,
      itemIds
    );
    siteImport.value = null;
    watchImport(record, started);
    await queueWrite(async () => {
      const { current } = requireOpen();
      const sources = current.siteSources ?? [];
      const previous = sources.find((s) => s.id === lookup.sourceId);
      const newestCrawlId = [lookup.crawls[0]?.id, previous?.newestCrawlId]
        .filter((id): id is string => !!id)
        .sort()
        .at(-1);
      if (!newestCrawlId) {
        return;
      }
      const source: ContentSiteSource = {
        id: lookup.sourceId,
        site: lookup.site,
        include: lookup.include,
        exclude: lookup.exclude,
        lastImportedAt: Date.now(),
        newestCrawlId,
        ...(lookup.language ? { language: lookup.language } : {}),
        ...audienceFields(lookup.audience),
      };
      await writeManifest(record, {
        ...current,
        siteSources: [source, ...sources.filter((s) => s.id !== source.id)]
          .sort((a, b) => b.lastImportedAt - a.lastImportedAt)
          .slice(0, MAX_SITE_SOURCES),
        updatedAt: Date.now(),
      });
    });
  };

  // --- Importing a YouTube playlist ---

  const findPlaylist = async (
    link: string,
    options: { books?: TranslationBook[] } = {}
  ): Promise<PlaylistPreview> => {
    if (!importService) {
      throw new ContentLibraryError(
        "import_unavailable",
        "Importing isn't set up on this server."
      );
    }
    const { parsePlaylistId, mapPlaylistVideos } =
      await import("./customContent/youtubePlaylist");
    const id = parsePlaylistId(link);
    if (!id) {
      throw new ContentLibraryError(
        "invalid_playlist",
        "That isn't a link to a YouTube playlist."
      );
    }
    requireOpen();
    const playlist = await importService.getPlaylist(requireSessionKey(), id);
    const inLibrary = new Set(
      requireOpen()
        .all.map((item) => normalizeContentUrl(item.url))
        .filter(Boolean)
    );
    return {
      id: playlist.id,
      title: playlist.title,
      ...(playlist.channelTitle ? { channelTitle: playlist.channelTitle } : {}),
      capped: playlist.capped,
      videos: mapPlaylistVideos(playlist, options.books).map((video) => ({
        ...video,
        alreadyInLibrary: inLibrary.has(normalizeContentUrl(video.url)),
      })),
    };
  };

  const importPlaylist = async (
    playlist: PlaylistPreview,
    options: { language?: string; audience?: ImportAudience } = {}
  ): Promise<ImportSummary> => {
    const audience = audienceFields(options.audience);
    if (!importService) {
      throw new ContentLibraryError(
        "import_unavailable",
        "Importing isn't set up on this server."
      );
    }
    const { record, all } = requireOpen();
    const key = requireSessionKey();
    // Checked again: the library may have changed since the lookup.
    const inLibrary = new Set(
      all.map((item) => normalizeContentUrl(item.url)).filter(Boolean)
    );
    let alreadyInLibrary = 0;
    const inputs: ImportItemInput[] = [];
    for (const video of playlist.videos) {
      if (inLibrary.has(normalizeContentUrl(video.url))) {
        alreadyInLibrary++;
        continue;
      }
      const title = trimSiteName(
        video.title,
        [video.channelTitle, playlist.channelTitle],
        video.url
      ).slice(0, MAX_CONTENT_TITLE_LENGTH);
      const description = video.description.slice(
        0,
        MAX_CONTENT_DESCRIPTION_LENGTH
      );
      inputs.push({
        url: video.url,
        playlist: { playlistId: playlist.id },
        ...(title ? { title } : {}),
        ...(description ? { description } : {}),
        ...(video.thumbnail ? { image: video.thumbnail } : {}),
        ...(video.durationSeconds
          ? { durationSeconds: video.durationSeconds }
          : {}),
        ...(video.channelTitle
          ? { author: video.channelTitle.slice(0, 200) }
          : {}),
        ...(video.references.length
          ? { references: video.references.slice(0, 50) }
          : {}),
        ...((options.language ?? video.language)
          ? { language: options.language ?? video.language }
          : {}),
        ...audience,
      });
    }
    await sendImport(record, key, inputs);
    return {
      queued: inputs.length,
      alreadyInLibrary,
      unknownCategories: [],
      unrecognizedPassages: [],
      unrecognizedLanguages: [],
      unrecognizedTranslations: [],
    };
  };

  // --- Following feeds ---

  const requireImportService = (): ContentImportService => {
    if (!importService) {
      throw new ContentLibraryError(
        "import_unavailable",
        "Importing isn't set up on this server."
      );
    }
    return importService;
  };

  /** Notes whether the signed-in user added any of this library's feeds. */
  const rememberFeedOwnership = (
    record: string,
    list: readonly ContentFeed[]
  ): void => {
    const userId = login.userId.peek();
    if (!userId) {
      return;
    }
    const libraries = readFeedLibraries(userId);
    const had = libraries.has(record);
    const has = list.some((feed) => feed.mine);
    if (had !== has) {
      if (has) {
        libraries.add(record);
      } else {
        libraries.delete(record);
      }
      writeFeedLibraries(userId, libraries);
    }
  };

  const setFeedsIfOpen = (record: string, list: readonly ContentFeed[]) => {
    if (recordName.value === record) {
      feeds.value = list;
      rememberFeedOwnership(record, list);
    }
  };

  /**
   * Loads the open library's feeds. With `resumePaused`, a feed of the
   * owner's that paused because its sign-in ended gets the current one.
   */
  const loadFeeds = async (
    record: string,
    options: { resumePaused?: boolean } = {}
  ): Promise<void> => {
    const key = os.sessionKey.value;
    if (!importService || !key) {
      return;
    }
    try {
      let list = await importService.listFeeds(key, record);
      if (
        options.resumePaused &&
        list.some((feed) => feed.mine && feed.status === "paused_signin")
      ) {
        await importService.updateFeedSession(key);
        lastHandedKey = key;
        list = await importService.listFeeds(key, record);
      }
      setFeedsIfOpen(record, list);
      if (list.some((feed) => feed.importing)) {
        watchFeeds(record);
      }
    } catch (error) {
      console.warn("Couldn't load the library's feeds:", error);
    }
  };

  let feedWatchGeneration = 0;
  /** Feeds asked to check, by id, with when each was last checked before asking. */
  const awaitedChecks = new Map<string, number | null>();
  const FEED_WATCH_TICKS = 200;

  /**
   * Polls the library's feeds while a check the owner asked for is due or
   * an import of new entries runs, reloading the items once it's done.
   */
  const watchFeeds = (record: string): void => {
    const generation = ++feedWatchGeneration;
    const watching = () =>
      generation === feedWatchGeneration && recordName.value === record;
    const landed = () =>
      feeds.value.map((feed) => feed.lastImport?.at ?? 0).join(",");
    void (async () => {
      let seen = landed();
      for (let tick = 0; tick < FEED_WATCH_TICKS; tick++) {
        await new Promise((resolve) => setTimeout(resolve, importPollMs));
        const key = os.sessionKey.value;
        if (!watching() || !importService || !key) {
          return;
        }
        try {
          const list = await importService.listFeeds(key, record);
          if (!watching()) {
            return;
          }
          setFeedsIfOpen(record, list);
          for (const feed of list) {
            if (
              awaitedChecks.has(feed.id) &&
              feed.lastCheckedAt !== awaitedChecks.get(feed.id)
            ) {
              awaitedChecks.delete(feed.id);
            }
          }
          // A finished import moves its feed's `lastImport` on.
          const now = landed();
          const importing = list.some((feed) => feed.importing);
          if (now !== seen) {
            seen = now;
            await reloadItems(record);
          }
          if (
            !importing &&
            ![...awaitedChecks.keys()].some((id) =>
              list.some((feed) => feed.id === id)
            )
          ) {
            return;
          }
        } catch (error) {
          console.warn("Couldn't check on the library's feeds:", error);
        }
      }
    })();
  };

  const findFeed = async (url: string): Promise<FeedPreview> => {
    const service = requireImportService();
    requireOpen();
    const lookup = await service.lookUpFeed(requireSessionKey(), url.trim());
    const inLibrary = new Set(
      requireOpen()
        .all.map((item) => normalizeContentUrl(item.url))
        .filter(Boolean)
    );
    return {
      ...lookup,
      entries: lookup.entries.map((entry) => ({
        ...entry,
        alreadyInLibrary: inLibrary.has(normalizeContentUrl(entry.url)),
      })),
    };
  };

  const addFeed = async (
    preview: FeedPreview,
    settings: FeedSettings & { importExisting: boolean }
  ): Promise<ContentFeed> => {
    const service = requireImportService();
    const { record, all } = requireOpen();
    const key = requireSessionKey();
    // Checked again: the library may have changed since the lookup.
    const inLibrary = new Set(
      all.map((item) => normalizeContentUrl(item.url)).filter(Boolean)
    );
    const skipUrls = preview.entries
      .filter(
        (entry) =>
          !settings.importExisting ||
          inLibrary.has(normalizeContentUrl(entry.url))
      )
      .map((entry) => entry.url);
    const added = await service.addFeed(key, {
      contentRecordName: record,
      studioId: libraryStudioId(record),
      url: preview.url,
      autoPublish: settings.autoPublish,
      categoryId: settings.categoryId,
      ...(audienceFields(settings.audience).filter
        ? { audience: audienceFields(settings.audience) }
        : {}),
      ...(skipUrls.length ? { skipUrls } : {}),
    });
    lastHandedKey = key;
    awaitedChecks.set(added.id, added.lastCheckedAt);
    setFeedsIfOpen(record, [
      ...feeds.value.filter((feed) => feed.id !== added.id),
      added,
    ]);
    watchFeeds(record);
    return added;
  };

  const replaceFeed = (record: string, next: ContentFeed) => {
    setFeedsIfOpen(
      record,
      feeds.value.map((feed) => (feed.id === next.id ? next : feed))
    );
  };

  const updateFeed = async (
    id: string,
    settings: FeedSettings
  ): Promise<void> => {
    const service = requireImportService();
    const { record } = requireOpen();
    replaceFeed(
      record,
      await service.updateFeed(requireSessionKey(), id, settings)
    );
  };

  const checkFeed = async (id: string): Promise<void> => {
    const service = requireImportService();
    const { record } = requireOpen();
    const next = await service.checkFeed(requireSessionKey(), id);
    awaitedChecks.set(id, next.lastCheckedAt);
    replaceFeed(record, next);
    watchFeeds(record);
  };

  const removeFeed = async (id: string): Promise<void> => {
    const service = requireImportService();
    const { record } = requireOpen();
    await service.removeFeed(requireSessionKey(), id);
    awaitedChecks.delete(id);
    setFeedsIfOpen(
      record,
      feeds.value.filter((feed) => feed.id !== id)
    );
  };

  // Feeds are checked with the session key of whoever added them, and the
  // app replaces its key about weekly, which ends the old one. So a user
  // who has added feeds hands each new key over as soon as it arrives.
  let lastHandedKey: string | null = null;
  effect(() => {
    const key = os.sessionKey.value;
    const userId = login.userId.value;
    if (
      !importService ||
      !key ||
      !userId ||
      key === lastHandedKey ||
      readFeedLibraries(userId).size === 0
    ) {
      return;
    }
    lastHandedKey = key;
    importService.updateFeedSession(key).catch((error: unknown) => {
      console.warn("Couldn't hand the feeds the new sign-in:", error);
    });
  });

  // --- Suggesting categories and passages ---

  const classifierProviders = computed(() =>
    chats.providers.value.filter((provider) => !!provider.classifyContent)
  );
  const classifier = computed(() => {
    const id = manifest.value?.classifierProviderId;
    return id
      ? (classifierProviders.value.find((provider) => provider.id === id) ??
          null)
      : null;
  });

  /**
   * Imported items whose text hasn't been read for the passages it names.
   * That's the only suggesting that happens by itself; the AI is only asked
   * when the owner asks ({@link suggestWithAi}).
   */
  const needsExplicitPassages = (item: ContentItem): boolean =>
    item.status === "needs_review" && !item.classification;

  const classifying = new Set<string>();
  // Items whose result couldn't be saved; skipped until the library reopens,
  // so a failing write doesn't retry in a tight loop.
  const unsaved = new Set<string>();
  const classifyQueue = computed(
    () =>
      items.value.filter(
        (item) => needsExplicitPassages(item) && !unsaved.has(item.id)
      ).length
  );
  const aiCandidates = computed(
    () =>
      items.value.filter(
        (item) =>
          item.status === "needs_review" && !item.classification?.providerId
      ).length
  );
  const aiRun = signal<AiSuggestionRun | null>(null);
  /** Requests to a provider at once, so a big batch doesn't flood it. */
  const AI_CONCURRENCY = 2;

  /**
   * Finds the passages an item names and, with `provider`, asks it for
   * categories and more passages; then saves the result to the item as it
   * is now (the owner may have edited it meanwhile). Returns false when the
   * provider failed; the failure is recorded on the item.
   */
  const classifyOne = async (
    record: string,
    id: string,
    provider: ChatProvider | null
  ): Promise<boolean> => {
    const item = items.value.find((i) => i.id === id);
    const current = manifest.value;
    if (!item || !current || recordName.value !== record) {
      return true;
    }
    const {
      applyClassification,
      buildClassificationRequest,
      isConfidentlyClassified,
    } = await loadEditingHelpers();
    const { findExplicitReferences } =
      await import("./customContent/explicitReferences");
    const { formatContentReference } = await import("./customContent/passages");
    const explicit = findExplicitReferences(item);
    let result: ContentClassificationResult | undefined;
    let error: string | undefined;
    if (provider?.classifyContent) {
      try {
        result = await provider.classifyContent(
          buildClassificationRequest(
            item,
            current.categories,
            explicit.map((reference) => formatContentReference(reference))
          )
        );
      } catch (caught) {
        console.warn("Couldn't get suggestions for a content item:", caught);
        error = caught instanceof Error ? caught.message : String(caught);
      }
    }

    const keys = await queueWrite(async () => {
      if (recordName.value !== record) {
        return null;
      }
      const { current: latestManifest, all } = requireOpen();
      const latest = all.find((i) => i.id === id);
      // The automatic pass leaves an item alone once the owner has moved it
      // on; asking the AI is the owner's own request, so it applies anyway.
      if (!latest || (!provider && !needsExplicitPassages(latest))) {
        return null;
      }
      let next = applyClassification(latest, {
        explicit,
        result,
        error,
        providerId: provider?.id,
        categories: latestManifest.categories,
        now: Date.now(),
      });
      if (
        latestManifest.autoPublish &&
        latest.status === "needs_review" &&
        provider &&
        !error &&
        isConfidentlyClassified(next)
      ) {
        next = withDefaultAuthor({ ...next, status: "published" });
      }
      await writeItem(record, next);
      putItem(record, id, next);
      return affectedChapterKeys(latest, next);
    });
    if (keys && keys.size > 0) {
      await schedulePublish(record, { keys });
    }
    return !error;
  };

  /** Reads newly imported items for the passages they name, while the library is open. */
  const pump = (): void => {
    const record = recordName.value;
    if (!record || status.value !== "ready") {
      return;
    }
    for (const item of items.value) {
      if (
        classifying.has(item.id) ||
        unsaved.has(item.id) ||
        !needsExplicitPassages(item)
      ) {
        continue;
      }
      classifying.add(item.id);
      void classifyOne(record, item.id, null)
        .catch((error) => {
          console.warn("Couldn't save passages for a content item:", error);
          unsaved.add(item.id);
        })
        .finally(() => {
          classifying.delete(item.id);
          pump();
        });
    }
  };

  effect(() => {
    void items.value;
    if (status.value === "ready") {
      pump();
    }
  });

  let aiGeneration = 0;
  let stopRequested = false;

  const suggestWithAi = async (ids?: readonly string[]): Promise<void> => {
    const record = recordName.value;
    const provider = classifier.value;
    if (!record) {
      return;
    }
    if (!provider) {
      throw new ContentLibraryError(
        "no_classifier",
        "Choose an AI agent for this library first."
      );
    }
    const queue = [
      ...(ids ??
        items.value
          .filter(
            (item) =>
              item.status === "needs_review" && !item.classification?.providerId
          )
          .map((item) => item.id)),
    ];
    if (queue.length === 0) {
      return;
    }
    const generation = ++aiGeneration;
    stopRequested = false;
    const run: AiSuggestionRun = {
      total: queue.length,
      done: 0,
      failed: 0,
      running: true,
    };
    aiRun.value = run;
    const update = (patch: Partial<AiSuggestionRun>) => {
      if (generation === aiGeneration) {
        aiRun.value = { ...aiRun.value!, ...patch };
      }
    };

    const worker = async (): Promise<void> => {
      for (;;) {
        const id = queue.shift();
        if (
          id === undefined ||
          stopRequested ||
          generation !== aiGeneration ||
          recordName.value !== record
        ) {
          return;
        }
        unsaved.delete(id);
        classifying.add(id);
        let ok = false;
        try {
          ok = await classifyOne(record, id, provider);
        } catch (error) {
          console.warn("Couldn't save suggestions for a content item:", error);
        } finally {
          classifying.delete(id);
        }
        if (generation === aiGeneration) {
          const latest = aiRun.value!;
          update({
            done: latest.done + 1,
            failed: latest.failed + (ok ? 0 : 1),
          });
        }
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(AI_CONCURRENCY, queue.length) }, worker)
    );
    update({ running: false });
  };

  // The items already being asked about finish and are saved; their count
  // keeps going until they do, so the run reports what actually happened.
  const stopSuggesting = (): void => {
    if (aiRun.value?.running) {
      stopRequested = true;
      aiRun.value = { ...aiRun.value, stopping: true };
    }
  };

  const setClassifier = (providerId: string | null): Promise<void> =>
    queueWrite(async () => {
      const { record, current } = requireOpen();
      const next: ContentLibraryManifest = {
        ...current,
        updatedAt: Date.now(),
      };
      if (providerId) {
        next.classifierProviderId = providerId;
      } else {
        delete next.classifierProviderId;
      }
      await writeManifest(record, next);
    });

  const setAutoPublish = (autoPublish: boolean): Promise<void> =>
    queueWrite(async () => {
      const { record, current } = requireOpen();
      await writeManifest(record, {
        ...current,
        autoPublish,
        updatedAt: Date.now(),
      });
    });

  const classifyItem = (id: string): Promise<void> => suggestWithAi([id]);

  // --- Reading: Discover for the active Customization's library ---

  const activeLibrary = signal<ActiveContentLibrary | null>(null);

  /**
   * One of the summaries publishing writes for Today, as its entries;
   * empty when it can't be read. Only Today needs them, so the rest of the
   * library still loads without them.
   */
  const readSummary = async <Entry,>(
    record: string,
    address: string,
    schema: {
      safeParse: (
        data: unknown
      ) =>
        | { success: true; data: { entries: Entry[] } }
        | { success: false; error: unknown };
    },
    what: string
  ): Promise<readonly Entry[]> => {
    let result: Awaited<ReturnType<typeof os.getData>>;
    try {
      result = await os.getData(record, address);
    } catch (error) {
      console.warn(`Could not load the library's ${what}`, error);
      return [];
    }
    if (!result.success) {
      if (result.errorCode !== "data_not_found") {
        console.warn(`Could not load the library's ${what}`, result);
      }
      return [];
    }
    const parsed = schema.safeParse(result.data);
    if (!parsed.success) {
      console.warn(`Invalid ${what} record:`, parsed.error);
      return [];
    }
    return parsed.data.entries;
  };

  /** One page of a chapter's entries; empty when it can't be read. */
  const readChapterPage = async (
    record: string,
    book: string,
    chapter: number,
    page: number
  ): Promise<ContentChapterEntry[]> => {
    const result = await os.getData(
      record,
      contentChapterAddress(book, chapter, page)
    );
    if (!result.success) {
      if (result.errorCode !== "data_not_found") {
        console.warn("Could not load custom content for Discover", result);
      }
      return [];
    }
    const parsed = contentChapterRecordSchema.safeParse(result.data);
    if (!parsed.success) {
      console.warn("Invalid custom content chapter record:", parsed.error);
      return [];
    }
    return parsed.data.entries;
  };

  const registerLibrary = (
    record: string,
    library: ContentLibraryManifest,
    index: ContentChapterIndex
  ): (() => void) => {
    const known = new Set(library.categories.map((c) => c.id));
    const cleanups = [
      ...library.categories.map((category, position) =>
        discover.registerContentType({
          id: customContentTypeId(record, category.id),
          title: category.name,
          hiddenByDefault: category.hiddenByDefault,
          priority: category.priority ?? 100 + position,
        })
      ),
      discover.registerContentType({
        id: customContentTypeId(record, UNCATEGORIZED_ID),
        title: { key: "custom-content-other", defaultValue: "Other" },
        priority: 100 + library.categories.length,
      }),
      discover.registerContentType({
        id: customContentTypeId(record, COLLECTIONS_ID),
        title: {
          key: "custom-content-collections",
          defaultValue: "Playlists & reading plans",
        },
        priority: 100 + library.categories.length + 1,
      }),
    ];
    const openSharedPage = deps.openSharedPage;

    const provider: DiscoverProvider = {
      id: `custom-content:${record}`,
      title: library.name,
      description: "Content from this Custom Branding's library.",
      discover: async ({ book, chapter, language, translationId }) => {
        const key = contentChapterKey(book, chapter);
        if (!index.chapters[key]) {
          return [];
        }
        const pages = await Promise.all(
          Array.from({ length: index.pages?.[key] ?? 1 }, (_, page) =>
            readChapterPage(record, book, chapter, page + 1)
          )
        );
        // A publish running while this reads can move an entry to another
        // page, so the same item may turn up twice.
        const seen = new Set<string>();
        // Discover keeps answers per UI language as well as per translation,
        // so reading the UI language here can't serve a stale answer.
        const reader = {
          languages: [language, deps.uiLanguage?.peek() ?? ""],
          translationId,
        };
        const entries = pages
          .flat()
          .filter((entry) => !seen.has(entry.itemId) && seen.add(entry.itemId))
          .filter((entry) => isShownToReader(entry, reader))
          .filter((entry) => !entry.collection || openSharedPage);
        return entries.map((entry): DiscoverContentResult => {
          const collection = entry.collection;
          const openedFrom = entry.featured ? "reader_featured" : "discover";
          if (collection && openSharedPage) {
            return {
              type: "content",
              contentType: customContentTypeId(record, COLLECTIONS_ID),
              ...(entry.featured ? { featured: true } : {}),
              verses: entry.verses.length > 0 ? entry.verses : undefined,
              title: entry.title || collectionFallbackTitle(collection.kind),
              description: entry.description,
              reference: entry.reference,
              author: entry.author,
              image: entry.image,
              onClick: () => {
                trackContentOpened(entry, openedFrom);
                openSharedPage(
                  collection.kind,
                  collection.locator,
                  entry.title
                );
              },
            };
          }
          const primary = entry.categoryIds.find((id) => known.has(id));
          return {
            type: "content",
            contentType: customContentTypeId(
              record,
              primary ?? UNCATEGORIZED_ID
            ),
            // An empty list would match no selected verse; leaving it out
            // is how Discover spells "the whole chapter".
            verses: entry.verses.length > 0 ? entry.verses : undefined,
            ...(entry.featured ? { featured: true } : {}),
            title: entry.title,
            description: entry.description,
            reference: entry.reference,
            author: entry.author,
            image: entry.image,
            durationSeconds: entry.durationSeconds,
            media: {
              url: entry.mediaUrl ?? entry.url,
              playInline: entry.playInline,
              onOpen: () => trackContentOpened(entry, openedFrom),
              onWatched: contentWatchTracker(entry),
            },
          };
        });
      },
    };
    cleanups.push(discover.registerDiscoverProvider(provider));
    return () => {
      for (const cleanup of cleanups) {
        cleanup();
      }
    };
  };

  let unregisterActive: (() => void) | null = null;
  let activeGeneration = 0;
  effect(() => {
    // Discover only runs in the browser; a server render has nothing to
    // register for and shouldn't wait on the network for it.
    if (import.meta.env.SSR) {
      return;
    }
    const record =
      customizations.activeCustomization.value?.contentRecordName ?? null;
    // Re-registering after a publish hands Discover a new provider object,
    // which drops its cached answers, so the owner sees the change at once.
    void publishedVersion.value;
    const generation = ++activeGeneration;
    if (!record) {
      unregisterActive?.();
      unregisterActive = null;
      activeLibrary.value = null;
      return;
    }
    void (async () => {
      let loaded: [ContentLibraryManifest, ContentChapterIndex] | null = null;
      let recent: readonly ContentRecentEntry[] = [];
      let featured: readonly ContentFeaturedEntry[] = [];
      try {
        [loaded, recent, featured] = await Promise.all([
          Promise.all([
            readLibraryManifest(store, record),
            readChapterIndex(store, record),
          ]),
          readSummary(
            record,
            CONTENT_RECENT_ADDRESS,
            contentRecentRecordSchema,
            "recent items"
          ),
          readSummary(
            record,
            CONTENT_FEATURED_ADDRESS,
            contentFeaturedRecordSchema,
            "featured content"
          ),
        ]);
      } catch (error) {
        console.warn("Could not load the content library", error);
      }
      if (generation !== activeGeneration) {
        return;
      }
      unregisterActive?.();
      unregisterActive = loaded
        ? registerLibrary(record, loaded[0], loaded[1])
        : null;
      activeLibrary.value = loaded
        ? {
            recordName: record,
            categories: loaded[0].categories,
            recent,
            featured,
          }
        : null;
    })();
  });

  return {
    recordName,
    status,
    manifest,
    chapterIndex,
    items,
    activeLibrary,
    isSaving,
    isPublishing,
    canImport: importService !== null,
    importProgress,
    siteImport,
    siteCandidates,
    startSiteImport,
    checkSiteForNewPages,
    pickSitePages,
    findPlaylist,
    importPlaylist,
    feeds,
    playlists,
    readingPlans,
    collectionsStatus,
    reloadCollections,
    notes,
    refreshNotes,
    setPlaylistPublished,
    deletePlaylist,
    setReadingPlanPublished,
    deleteReadingPlan,
    setPlaylistPassages,
    setReadingPlanPassages,
    setPlaylistFeatured,
    setReadingPlanFeatured,
    findFeed,
    addFeed,
    updateFeed,
    checkFeed,
    removeFeed,
    openLibrary,
    closeLibrary,
    createLibrary,
    deleteLibrary,
    addCategory,
    renameCategory,
    removeCategory,
    setDefaultAuthor,
    saveItem,
    setItemPublished,
    deleteItem,
    setItemsPublished,
    setItemsFeatured,
    setItemsCategory,
    deleteItems,
    rebuildIndex,
    cleanupTitles,
    importEntries,
    cancelImport,
    resumeImport,
    studioImporters,
    checkStudioImporter,
    restoreStudioImporter,
    classifierProviders,
    classifier,
    classifyQueue,
    aiCandidates,
    aiRun,
    suggestWithAi,
    stopSuggesting,
    setClassifier,
    setAutoPublish,
    classifyItem,
  };
}
