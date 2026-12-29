import type {
  DiscoverContentResult,
  DiscoverContentType,
  DiscoverContext,
  DiscoverProvider,
  DiscoverResult,
} from "@packages/seed-bible/seed-bible/managers/DiscoverManager";
import type {
  BibleDataManager,
  BookId,
  VerseRef,
} from "@packages/seed-bible/seed-bible/managers/BibleDataManager";
import {
  isNotFoundError,
  type Dataset,
  type TranslationBookChapter,
} from "seed-bible/managers";
import type { ModalManager } from "@packages/seed-bible/seed-bible/managers/ModalManager";
import type { PanesManager } from "@packages/seed-bible/seed-bible/managers/PanesManager";
import type { ReadonlySignal } from "@preact/signals";
import { extractContentText } from "@packages/seed-bible/seed-bible/managers/ChapterText";
import { TheographicEntityCard } from "./TheographicEntityCard";
import { createIsPlaceOpen, createOpenPlace, type PlaceLocations } from "./map";
import {
  EVENT_CONTENT_TYPE,
  PERSON_CONTENT_TYPE,
  PLACE_CONTENT_TYPE,
} from "./contentTypes";

/* ------------------------------------------------------------------ *
 * The Theographic dataset's wire format.
 *
 * Kept here rather than on `FreeUseBibleAPI` because only this provider reads
 * the dataset.
 * ------------------------------------------------------------------ */

/** The dataset ID the people/places/events data is published under. */
export const THEOGRAPHIC_DATASET_ID = "theographic";

/**
 * An entity referenced from a Theographic record — a person's father, an
 * event's location, and so on. `apiLink` points at that entity's own record.
 */
export interface TheographicRelatedEntity {
  id: string;
  type: "people" | "places" | "events" | "groups";
  name: string;
  apiLink: string;
}

/** Shared by every entity listed under a Theographic chapter. */
interface TheographicChapterEntry {
  id: string;
  name: string;

  /** The link to this entity's own record. */
  apiLink: string;

  /**
   * The verses of this chapter the entity appears in. Ascending, and not
   * necessarily contiguous — Aaron appears in Exodus 4 at 14, 27, 28, 29, 30.
   */
  verses: number[];
}

export interface TheographicPersonEntry extends TheographicChapterEntry {
  gender?: string;
  isProperName?: boolean;
}

export interface TheographicPlaceEntry extends TheographicChapterEntry {
  featureType?: string;
  latitude?: number;
  longitude?: number;
}

export interface TheographicEventEntry extends TheographicChapterEntry {
  startDate?: string;
}

/**
 * The people, places and events named in one chapter.
 *
 * Chapters the dataset has nothing for are *absent* rather than empty, so a
 * request for one answers 404 — which this provider treats as "no results"
 * rather than an error.
 */
export interface TheographicBookChapter {
  dataset: Dataset;
  chapter: {
    number: number;
    people: TheographicPersonEntry[];
    places: TheographicPlaceEntry[];
    events: TheographicEventEntry[];
  };
  numberOfPeople: number;
  numberOfPlaces: number;
  numberOfEvents: number;
}

/** One passage an entity appears in, anywhere in the Bible. */
export interface TheographicReference {
  book: string;
  chapter: number;
  verse: number;
  endVerse?: number;
}

/** One person's full record, from a {@link TheographicPersonEntry}'s `apiLink`. */
export interface TheographicPersonDetail {
  dataset: Dataset;
  person: {
    id: string;
    name: string;
    gender?: string;
    isProperName?: boolean;
    description?: string[];
    birthYear?: number;
    deathYear?: number;
    birthPlace?: TheographicRelatedEntity;
    deathPlace?: TheographicRelatedEntity;
    father?: TheographicRelatedEntity[];
    mother?: TheographicRelatedEntity[];
    partners?: TheographicRelatedEntity[];
    children?: TheographicRelatedEntity[];
    siblings?: TheographicRelatedEntity[];
    memberOf?: TheographicRelatedEntity[];
    events?: TheographicRelatedEntity[];
    /** Every passage this entity appears in, across the whole Bible. */
    references?: TheographicReference[];
  };
}

/** One place's full record, from a {@link TheographicPlaceEntry}'s `apiLink`. */
export interface TheographicPlaceDetail {
  dataset: Dataset;
  place: {
    id: string;
    name: string;
    kjvName?: string;
    esvName?: string;
    featureType?: string;
    featureSubType?: string;
    latitude?: number;
    longitude?: number;
    description?: string[];
    comment?: string;
    /** Every passage this entity appears in, across the whole Bible. */
    references?: TheographicReference[];
  };
}

/** One event's full record, from a {@link TheographicEventEntry}'s `apiLink`. */
export interface TheographicEventDetail {
  dataset: Dataset;
  event: {
    id: string;
    name: string;
    startDate?: string;
    duration?: string;
    description?: string[];
    participants?: TheographicRelatedEntity[];
    locations?: TheographicRelatedEntity[];
    predecessor?: TheographicRelatedEntity;
    /** Every passage this entity appears in, across the whole Bible. */
    references?: TheographicReference[];
  };
}

/* ------------------------------------------------------------------ *
 * Reading the dataset.
 *
 * Every file goes through the app's `BibleDataManager`, which keeps what it
 * downloads on the device (see `OfflineDatasetStore`), so revisiting a chapter
 * costs nothing and the people/places/events lists keep working offline.
 * ------------------------------------------------------------------ */

/**
 * Where this extension kept the dataset before it moved to the app's shared
 * store. Deleted on install, so it doesn't stay on readers' devices.
 */
export const LEGACY_THEOGRAPHIC_DB_NAME = "seed-bible-theographic";

/** Reads the dataset through the app's on-device store. */
export interface TheographicClient {
  getChapter(
    book: string,
    chapter: number | string
  ): Promise<TheographicBookChapter>;
  /** Follows an entry's `apiLink` to its full record. */
  getEntity<T>(apiLink: string): Promise<T>;
  /**
   * Any other JSON file, by absolute URL, kept the same way: the known
   * places' GeoJSON files.
   */
  getResource<T>(url: string): Promise<T>;
}

/** The path one chapter of the dataset lives at. */
export function theographicChapterPath(
  book: string,
  chapter: number | string
): string {
  return `/api/d/${THEOGRAPHIC_DATASET_ID}/${encodeURIComponent(
    book
  )}/${encodeURIComponent(String(chapter))}.json`;
}

/**
 * Whether the API answered "no such file", live or remembered: for a chapter,
 * the dataset's normal answer when it names no one there.
 */
export function isTheographicNotFound(error: unknown): boolean {
  return isNotFoundError(error);
}

export function createTheographicClient(
  data: Pick<BibleDataManager, "getDatasetFile">
): TheographicClient {
  return {
    getChapter: (book, chapter) =>
      data.getDatasetFile<TheographicBookChapter>(
        theographicChapterPath(book, chapter)
      ),
    // Records and place outlines are many and some outlines are large, so the
    // device keeps them rather than memory, which would grow all session.
    getEntity: <T,>(apiLink: string) =>
      data.getDatasetFile<T>(apiLink, { keepInMemory: false }),
    getResource: <T,>(url: string) =>
      data.getDatasetFile<T>(url, { keepInMemory: false }),
  };
}

/** Verse number → that verse's prose, for every verse in a chapter. */
export function chapterVerseText(
  chapter: TranslationBookChapter
): Map<number, string> {
  const byVerse = new Map<number, string>();
  for (const content of chapter.chapter.content) {
    if (content.type === "verse") {
      byVerse.set(content.number, extractContentText(content.content));
    }
  }
  return byVerse;
}

function personSubtitle(entry: TheographicPersonEntry): string {
  return entry.gender ?? "";
}

function eventSubtitle(entry: TheographicEventEntry): string {
  return entry.startDate ?? "";
}

interface MappedEntry {
  contentType: DiscoverContentType;
  entry: TheographicPersonEntry | TheographicPlaceEntry | TheographicEventEntry;
  description: string;
}

/** Every entity in a Theographic chapter, tagged with the type it maps to. */
function flattenChapter(data: TheographicBookChapter): MappedEntry[] {
  const { people = [], places = [], events = [] } = data.chapter;
  return [
    ...people.map((entry) => ({
      contentType: PERSON_CONTENT_TYPE,
      entry,
      description: personSubtitle(entry),
    })),
    ...places.map((entry) => ({
      contentType: PLACE_CONTENT_TYPE,
      entry,
      description: "",
    })),
    ...events.map((entry) => ({
      contentType: EVENT_CONTENT_TYPE,
      entry,
      description: eventSubtitle(entry),
    })),
  ];
}

export interface TheographicProviderDeps {
  /** Reads the dataset, cache first. */
  client: TheographicClient;
  /** Resolves the endpoint and offline copy for the chapter being checked. */
  data: BibleDataManager;
  /**
   * Navigates to a reference. `origin` is the chapter the card was showing,
   * so the caller can navigate the tab that is actually showing it.
   */
  onReferenceClick: (ref: VerseRef, origin?: ReferenceOrigin) => void;
  /** Where a place's map opens. Omit and the map control is not offered. */
  panes?: PanesManager;
  /** The known places' lookup (`@seed-bible/bible-locations`), for places with a file. */
  locations?: PlaceLocations;
  /** Whether the reader is on a phone-sized screen, where the map opens in a sheet. */
  isMobile?: ReadonlySignal<boolean>;
  /** Where the map opens on a phone, as a sheet over Discover. */
  modals?: ModalManager;
}

/** The chapter a card was discovered for. */
export interface ReferenceOrigin {
  translationId: string;
  book: string;
  chapter: number;
}

/** A passage's text, ready to quote in a card. */
export interface QuotedPassage {
  text: string;
  /** The translation's short name, e.g. "BSB". */
  translation: string;
}

/**
 * Scripture as the reader currently sees it: book names and verse text in
 * the tab's own translation, so a card's labels and quotes match the page.
 */
export interface ScriptureReader {
  /** The translation's name for a book, e.g. "1 Chronicles"; its id if unknown. */
  bookName(bookId: string): string;
  /** The text of a passage, or null when it can't be loaded. */
  readPassage(ref: TheographicReference): Promise<QuotedPassage | null>;
}

/** Reads scripture in `translationId` through the app's own data manager. */
export function createScriptureReader(
  data: BibleDataManager,
  translationId: string
): ScriptureReader {
  return {
    bookName(bookId) {
      const book = data
        .getCachedTranslationBooks(translationId)
        ?.books.find((candidate) => candidate.id === bookId);
      return book?.commonName ?? book?.name ?? bookId;
    },

    async readPassage(ref) {
      try {
        // The reader's own chapter is already cached; any other chapter is one
        // request, made only when the reader picks that mention.
        const chapter = await data.getTranslationBookChapter(
          translationId,
          ref.book,
          ref.chapter
        );
        const last = ref.endVerse ?? ref.verse;
        const verses = chapterVerseText(chapter);
        const text = Array.from({ length: last - ref.verse + 1 }, (_, i) =>
          verses.get(ref.verse + i)
        )
          .filter((verse): verse is string => !!verse)
          .join(" ");
        return text
          ? {
              text,
              translation: chapter.translation?.shortName ?? translationId,
            }
          : null;
      } catch {
        return null;
      }
    },
  };
}

/**
 * Turns one chapter's Theographic data into discovered content — a card per
 * person, place and event, each carrying the verses of this chapter it appears
 * in.
 */
export function toDiscoverResults(
  data: TheographicBookChapter,
  context: DiscoverContext,
  deps: Pick<
    TheographicProviderDeps,
    "client" | "onReferenceClick" | "locations" | "isMobile"
  > & {
    openPlace?: (place: TheographicPlaceEntry) => void;
    isPlaceOpen?: (place: TheographicPlaceEntry) => boolean;
    scripture?: ScriptureReader;
  }
): DiscoverContentResult[] {
  const results: DiscoverContentResult[] = [];

  for (const { contentType, entry, description } of flattenChapter(data)) {
    const { verses } = entry;

    if (verses.length === 0) {
      continue;
    }

    results.push({
      type: "content",
      contentType,
      layout: "custom",
      verses,
      title: entry.name,
      description,
      reference: {
        book: context.book,
        chapter: context.chapter,
        verse: verses[0]!,
        endVerse: verses[verses.length - 1]!,
      },
      content: (
        <TheographicEntityCard
          // Discover keys its list items by position, so without a key of its
          // own one entry's card would inherit another's open state and
          // details when the selection or chapter changes.
          key={`${context.translationId}.${context.book}.${context.chapter}.${contentType}.${entry.id}`}
          contentType={contentType}
          entry={entry}
          description={description}
          verses={verses}
          book={context.book as BookId}
          chapter={context.chapter}
          dataset={data.dataset}
          client={deps.client}
          onReferenceClick={(ref) =>
            deps.onReferenceClick(ref, {
              translationId: context.translationId,
              book: context.book,
              chapter: context.chapter,
            })
          }
          openPlace={deps.openPlace}
          isPlaceOpen={deps.isPlaceOpen}
          isMobile={deps.isMobile}
          locations={deps.locations}
          scripture={deps.scripture}
        />
      ),
    });
  }

  return results;
}

/**
 * Surfaces the Theographic dataset's people, places and events as discovered
 * content for the chapter being read.
 */
export function createTheographicDiscoverProvider(
  deps: TheographicProviderDeps
): DiscoverProvider {
  let hasWarned = false;
  const mapHost = deps.panes
    ? { panes: deps.panes, modals: deps.modals, isMobile: deps.isMobile }
    : undefined;
  const openPlace = createOpenPlace(mapHost, {
    client: deps.client,
    locations: deps.locations,
  });
  const isPlaceOpen = createIsPlaceOpen(mapHost);

  return {
    id: "theographic",
    title: "Theographic Bible Metadata",
    description: "People, places, and events named in this chapter.",

    async discover(context: DiscoverContext): Promise<DiscoverResult[]> {
      let data: TheographicBookChapter;
      try {
        data = await deps.client.getChapter(context.book, context.chapter);
      } catch (error) {
        // A chapter the dataset has nothing for is a real empty answer.
        // Anything else has to reject: DiscoverManager caches a resolved []
        // for the session, so an offline blip would hide these cards until
        // reload. A rejection is dropped and the next visit tries again.
        if (isTheographicNotFound(error)) {
          return [];
        }
        if (!hasWarned) {
          hasWarned = true;
          console.warn("Failed to load Theographic data.", error);
        }
        throw error;
      }

      return toDiscoverResults(data, context, {
        client: deps.client,
        onReferenceClick: deps.onReferenceClick,
        locations: deps.locations,
        isMobile: deps.isMobile,
        openPlace,
        isPlaceOpen,
        scripture: createScriptureReader(deps.data, context.translationId),
      });
    },
  };
}
