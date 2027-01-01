import {
  signal,
  effect,
  type ReadonlySignal,
  type Signal,
} from "@preact/signals";
import { safeLocalStorage } from "../app/localStorage";
import {
  FreeUseBibleAPI,
  type ApiRequestOptions,
  type AudioTimings,
  type Commentary,
  type CommentaryBookChapter,
  type CommentaryBooks,
  type CommentaryProfile,
  type CommentaryProfileContent,
  type Dataset,
  type DatasetBookChapter,
  type DatasetBooks,
  type DatasetLexiconEntry,
  type DatasetVerseFor,
  type PromiseCache,
  type Translation,
  type TranslationBook,
  type TranslationBookChapter,
  type TranslationBooks,
} from "../managers/FreeUseBibleAPI";
import {
  createOfflineTranslationsManager,
  type OfflineTranslationsManager,
} from "../managers/OfflineTranslationsManager";
import type { OfflineTranslationStore } from "../managers/OfflineTranslationStore";
import {
  createDatasetCache,
  createIndexedDbDatasetStore,
  type DatasetCacheReadOptions,
  type OfflineDatasetStore,
} from "./OfflineDatasetStore";
import { exactTranslationBook, normalizeBookName } from "./bookNameMatch";
import { isVerseReferenceInBounds } from "./verseReferenceBounds";
import {
  BOOK_CHAPTER_JOIN_PATTERN,
  PROSE_REFERENCE_NUMBERS_PATTERN,
  buildTail,
} from "./verseReferenceSyntax";

/**
 * Opaque cache for `getTranslations()`'s network result, keyed by normalized
 * endpoint. Only the SSR host supplies one (see
 * `standalone/ssrTranslationsCache.ts`) — it exists to share one fetch across
 * many HTTP requests within a single long-running server process, since
 * `localStorage` (the client's cross-page-load cache) doesn't exist there.
 */
export type TranslationsCache = PromiseCache<Translation[]>;

/** How a set of translations should be folded into the known-translations list. */
export interface MergeTranslationsOptions {
  /**
   * When true, translations that are already known are left untouched instead of
   * being replaced.
   *
   * Use this for metadata that may be older than what the app already has — most
   * importantly a downloaded translation's saved copy, whose `sha256` is from
   * download time. Overwriting a freshly fetched hash with that older one would
   * make an available update look like it had already been applied.
   */
  fillOnly?: boolean;
}

/** Options for the dataset reads `BibleDataManager` keeps on the device. */
export type DatasetRequestOptions = ApiRequestOptions &
  Pick<DatasetCacheReadOptions, "persist">;

export interface BibleDataManager {
  endpoints: Signal<string[]>;
  availableTranslations: Signal<Translation[]>;
  /**
   * Whether the full multi-translation catalog (`getTranslations`) has ever
   * been fetched (or restored from a prior visit's cache) this session.
   *
   * `availableTranslations` alone can't answer that: a normal chapter load
   * only ever merges in the *one* translation it's reading, via
   * `getTranslationBooks` — see `BibleReadingManager.loadInitialData`, which
   * validates a URL-named translation against its own book catalog instead
   * of downloading the full list just to confirm an ID that's already known.
   * So `availableTranslations.value.length > 0` is true well before the full
   * catalog has ever been requested. Callers that need "is every translation
   * known yet" (the translation selector, a UI-language switch picking a new
   * default translation) must check this instead of the list's length.
   */
  catalogLoaded: Signal<boolean>;
  /**
   * Where the default endpoint's catalog download stands, for UI that has to
   * say "still loading" or "couldn't load" while the translation list holds
   * only what the reader has merged in. Stays `"loaded"` once it has been
   * fetched or restored: a later refresh failing doesn't make the list
   * incomplete again.
   */
  catalogStatus: ReadonlySignal<CatalogStatus>;
  translationBooks: Signal<Map<string, TranslationBooks>>;
  api: FreeUseBibleAPI;

  /**
   * Translations the user has downloaded to their device for offline reading.
   *
   * Every read below checks this first, so a downloaded translation is served
   * from the device rather than the network.
   */
  offline: OfflineTranslationsManager;

  /**
   * Loads an endpoint's translation list and merges it into
   * `availableTranslations`.
   *
   * @param endpoint The endpoint to read. Defaults to the API's own endpoint.
   * @param options Pass `refresh: true` to bypass the API's response cache. Only
   * needed when the caller depends on values that change over time, such as each
   * translation's content hash.
   */
  getTranslations: (
    endpoint?: string,
    options?: { refresh?: boolean }
  ) => Promise<Translation[]>;
  getTranslationBooks: (translationId: string) => Promise<TranslationBooks>;

  /**
   * Every translation the app can offer right now, for callers that just want
   * a list to pick from (such as extensions).
   *
   * This is the full catalog, fetched like `getTranslations()` unless it is
   * already known this session (`catalogLoaded`). When that fetch fails, or
   * the device is offline, it answers from what is already known instead:
   * every downloaded translation, plus whatever else the app has seen.
   * Rejects only when nothing at all is known.
   */
  getTranslationCatalog: () => Promise<Translation[]>;

  /**
   * Returns the already-downloaded book catalog for a translation, or null when
   * it has not been fetched yet. Never hits the network, so callers can answer
   * questions like "which chapter comes next" synchronously.
   *
   * Reads the cache **untracked**, so calling this from inside an `effect()` or
   * `computed()` does not subscribe that reaction to the catalog. Reactive
   * consumers should read the `translationBooks` signal directly instead.
   */
  getCachedTranslationBooks: (translationId: string) => TranslationBooks | null;
  getTranslationBookChapter: (
    translationId: string,
    book: string,
    chapter: number | string,
    options?: ApiRequestOptions
  ) => Promise<TranslationBookChapter>;
  /**
   * A chapter already fetched this session, read synchronously, or null.
   *
   * Only the API's response cache is consulted — the offline store is an
   * async read, so a downloaded chapter that has not also been requested this
   * session reads as null here. Callers should treat this as a fast path over
   * {@link getTranslationBookChapter}, never as proof a chapter is absent.
   */
  getCachedTranslationBookChapter: (
    translationId: string,
    book: string,
    chapter: number | string
  ) => TranslationBookChapter | null;
  getNextChapter: (
    chapter: TranslationBookChapter,
    options?: ApiRequestOptions
  ) => Promise<TranslationBookChapter | null>;
  getPreviousChapter: (
    chapter: TranslationBookChapter,
    options?: ApiRequestOptions
  ) => Promise<TranslationBookChapter | null>;

  /**
   * Loads a single reader's per-verse audio timings for a chapter.
   *
   * @param translationId The translation the chapter belongs to, used to
   * resolve which API endpoint to read the link from.
   * @param link A URL from that chapter's `thisChapterAudioTimings` (or
   * `nextChapterAudioTimings`/`previousChapterAudioTimings`) map.
   */
  getAudioTimings: (
    translationId: string,
    link: string,
    options?: ApiRequestOptions
  ) => Promise<AudioTimings>;

  /**
   * Commentaries and datasets (such as cross-references) from the default
   * endpoint. Unlike translations they can't be downloaded, so these always
   * need a connection, except for responses already fetched this session.
   */
  getCommentaries: (options?: ApiRequestOptions) => Promise<Commentary[]>;
  getCommentaryBooks: (
    commentaryId: string,
    options?: ApiRequestOptions
  ) => Promise<CommentaryBooks>;
  getCommentaryBookChapter: (
    commentaryId: string,
    book: string,
    chapter: number,
    options?: ApiRequestOptions
  ) => Promise<CommentaryBookChapter>;
  getCommentaryProfiles: (
    commentaryId: string,
    options?: ApiRequestOptions
  ) => Promise<CommentaryProfile[]>;
  getCommentaryProfile: (
    commentaryId: string,
    profileId: string,
    options?: ApiRequestOptions
  ) => Promise<CommentaryProfileContent>;
  getDatasets: (options?: ApiRequestOptions) => Promise<Dataset[]>;
  /**
   * The `getDataset*` reads below are kept on the device (see
   * `OfflineDatasetStore`): served from there for thirty days, and past that
   * whenever the network can't be reached. A 404 is remembered for a day.
   */
  getDatasetBooks: (
    datasetId: string,
    options?: DatasetRequestOptions
  ) => Promise<DatasetBooks>;
  getDatasetBookChapter: <D extends string>(
    datasetId: D,
    book: string,
    chapter: number,
    options?: DatasetRequestOptions
  ) => Promise<DatasetBookChapter<DatasetVerseFor<D>>>;
  /**
   * Gets one entry of a lexicon dataset by its plain Strong's number
   * ("H0430", not the extended "H0430G").
   */
  getDatasetLexiconEntry: (
    datasetId: string,
    id: string,
    options?: DatasetRequestOptions
  ) => Promise<DatasetLexiconEntry>;
  /**
   * Any other JSON file of a dataset, by its path as the dataset's own links
   * give it ("/api/d/theographic/people/aaron_1.json"), or by full URL for a
   * file it points to on another site (a place's GeoJSON outline).
   */
  getDatasetFile: <T>(
    path: string,
    options?: DatasetRequestOptions
  ) => Promise<T>;

  /**
   * Gets the API endpoint associated with a given translation. If the translation is not associated with a specific endpoint, it returns the default endpoint.
   * @param translationId The ID of the translation for which to retrieve the API endpoint.
   * @returns
   */
  getTranslationEndpointInfo: (translationId: string) => {
    translationId: string;
    endpoint: string;
    isDefault: boolean;
  };

  /**
   * Gets a string that can be used in the translation query parameter to load the specified translation.
   * @param translationId The ID of the translation.
   */
  buildTranslationId: (translationId: string) => string;

  /**
   * Applies the previous visit's `localStorage`-cached translation catalog and
   * endpoint map. Call once from a post-mount effect (via
   * `AppState.hydrateFromStorage`) — reading it at construction would make a
   * returning visitor's first render disagree with the SSR HTML, which has no
   * `localStorage` to read. A malformed cache entry is discarded, not thrown.
   */
  hydrateCachedCatalog: () => void;
}

function normalizeEndpoint(endpoint: string): string {
  try {
    const url = new URL(endpoint);
    if (!url.pathname.endsWith("/")) {
      url.pathname = `${url.pathname}/`;
    }
    return url.href;
  } catch {
    return endpoint;
  }
}

export type BookId =
  // 'FRT' |
  | "GEN"
  | "EXO"
  | "LEV"
  | "NUM"
  | "DEU"
  | "JOS"
  | "JDG"
  | "RUT"
  | "1SA"
  | "2SA"
  | "1KI"
  | "2KI"
  | "1CH"
  | "2CH"
  | "EZR"
  | "NEH"
  | "EST"
  | "JOB"
  | "PSA"
  | "PRO"
  | "ECC"
  | "SNG"
  | "ISA"
  | "JER"
  | "LAM"
  | "EZK"
  | "DAN"
  | "HOS"
  | "JOL"
  | "AMO"
  | "OBA"
  | "JON"
  | "MIC"
  | "NAM"
  | "HAB"
  | "ZEP"
  | "HAG"
  | "ZEC"
  | "MAL"
  | "MAT"
  | "MRK"
  | "LUK"
  | "JHN"
  | "ACT"
  | "ROM"
  | "1CO"
  | "2CO"
  | "GAL"
  | "EPH"
  | "PHP"
  | "COL"
  | "1TH"
  | "2TH"
  | "1TI"
  | "2TI"
  | "TIT"
  | "PHM"
  | "HEB"
  | "JAS"
  | "1PE"
  | "2PE"
  | "1JN"
  | "2JN"
  | "3JN"
  | "JUD"
  | "REV"
  | "TOB"
  | "JDT"
  | "ESG"
  | "WIS"
  | "SIR"
  | "BAR"
  | "LJE"
  | "S3Y"
  | "SUS"
  | "BEL"
  | "1MA"
  | "2MA"
  | "3MA"
  | "4MA"
  | "1ES"
  | "2ES"
  | "MAN"
  | "PS2"
  | "ODA"
  | "PSS"
  | "EZA"
  | "5EZ"
  | "6EZ"
  | "DAG"
  | "PS3"
  | "2BA"
  | "LBA"
  | "JUB"
  | "ENO"
  | "1MQ"
  | "2MQ"
  | "3MQ"
  | "REP"
  | "4BA"
  | "LAO";

export interface VerseRef {
  book: BookId;
  chapter: number;
  verse?: number;
  /** The text content following the verse reference, e.g. "In the beginning..." in "GEN 1:1 In the beginning..." */
  content?: string;
  /** End chapter for multi-chapter ranges, e.g. 2 in "GEN 1:1-2:3" */
  endChapter?: number;
  /** End verse for multi-verse ranges, e.g. 3 in "GEN 1:1-1:3" */
  endVerse?: number;
}

export interface VerseRefMatch {
  ref: VerseRef;
  /** Inclusive start index of the match within the source text. */
  start: number;
  /** Exclusive end index of the match within the source text. */
  end: number;
}

/**
 * Resolves a typed book name to a {@link BookId} for free-text scanning and
 * single-string refs in chat / footnotes.
 *
 * When `books` is provided, only an exact match on localized common name, name,
 * or id is tried (e.g. spa_onbv "Esdras" → EZR). Unique-prefix expansion of
 * short tokens (e.g. "Is" → Isaiah) is intentionally not used here — that
 * belongs in the deliberate single-reference parser. Falls back to the English
 * name / USFM id map via {@link getBookId}, which only accepts the typed text
 * as a prefix of a known key (so "Isaac" does not become Isaiah).
 */
function resolveBookId(book: string, books?: TranslationBook[]): BookId | null {
  if (books?.length) {
    const exact = exactTranslationBook(normalizeBookName(book), books);
    if (exact) {
      return exact.id as BookId;
    }
  }

  return getBookId(book);
}

/**
 * Parses the given verse reference.
 * Formatted like "GEN 1:1".
 *
 * @param text The reference to parse.
 * @param books Optional current-translation books; searched before English
 * names / book ids so localized labels (e.g. "Esdras") resolve correctly.
 */
export function parseVerseReference(
  text: string,
  books?: TranslationBook[]
): VerseRef | null {
  // Formats supported (`:` and `.` are interchangeable):
  //   GEN 1          – chapter only
  //   GEN 1:1        – chapter + verse
  //   GEN 1.1        – same, European period
  //   GEN.1.1        – compact period form
  //   GEN 5-7        – chapter range (hyphen, en dash, or em dash)
  //   GEN 5:16-19    – verse range within one chapter
  //   GEN 1:1-2:10   – cross-chapter verse range
  // Book names may include non-ASCII letters (e.g. Spanish "Génesis").
  const match = text.match(
    new RegExp(
      `^\\s*((?:\\d+\\s?)?\\p{L}[\\p{L}\\p{N}]*(?:\\s+\\p{L}[\\p{L}\\p{N}]*)*)${BOOK_CHAPTER_JOIN_PATTERN}${PROSE_REFERENCE_NUMBERS_PATTERN}`,
      "u"
    )
  );

  if (!match) {
    return null;
  }

  const [reference, book, chapterStr, verseStr, endChapterStr, endVerseStr] =
    match;

  if (!book || !chapterStr) {
    return null;
  }

  const chapter = parseInt(chapterStr);
  if (isNaN(chapter)) {
    return null;
  }

  const tail = buildTail(verseStr, endChapterStr, endVerseStr);
  if (tail === null) {
    return null;
  }

  const { verse, endChapter, endVerse } = tail;

  const content =
    reference.length !== text.length
      ? text.substring(reference.length).trim() || undefined
      : undefined;

  const bookId = resolveBookId(book, books);
  if (
    bookId &&
    !isVerseReferenceInBounds(
      bookId,
      chapter,
      verse,
      endChapter,
      endVerse,
      books
    )
  ) {
    return null;
  }

  return {
    book: (bookId ?? book) as BookId,
    chapter,
    verse,
    content,
    endChapter,
    endVerse,
  };
}

/**
 * Finds and parses all verse references in free prose, returning each with its
 * character offsets (start inclusive, end exclusive).
 *
 * Distinct from {@link parseSingleVerseReference} /
 * {@link parseVerseReferenceCandidates} in `parseVerseReference.ts`, which
 * parse one deliberate typed reference (search box) with ambiguous-prefix
 * expansion.
 *
 * @param books Optional current-translation books; searched before English
 * names / book ids so localized labels resolve correctly. Matching is exact
 * (plus conservative English ids via {@link getBookId}); free-text scanning
 * does not apply unique-prefix expansion of short tokens. Chapter/verse
 * numbers must exist for the book ({@link isVerseReferenceInBounds}).
 */
export function scanVerseReferencesInText(
  text: string,
  books?: TranslationBook[]
): VerseRefMatch[] {
  const results: VerseRefMatch[] = [];
  // Book name patterns (Unicode-aware so accented names like "Génesis" match):
  //   (?:\d+\s?)? — optional leading digit (with optional space) for "1SA", "1 Kings"
  //   \p{L}[\p{L}\p{N}]* — word starting with a letter in any script
  //   (?:\s+[Oo][Ff]\s+\p{L}[\p{L}\p{N}]*)? — optional "of …" for "Song of Solomon"
  // Word boundary: not preceded by a letter/digit (ASCII \b alone fails for non-ASCII).
  // Numeric tail is {@link PROSE_REFERENCE_NUMBERS_PATTERN}, which requires a
  // tight range mark ("Luke 1-2", not "Luke 1 - 2"). The book→chapter joiner is
  // {@link BOOK_CHAPTER_JOIN_PATTERN}, which excludes the colon, so a list
  // header like "Mark: 3 things" is not Mark chapter 3.
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}])((?:\\d+\\s?)?\\p{L}[\\p{L}\\p{N}]*(?:\\s+[Oo][Ff]\\s+\\p{L}[\\p{L}\\p{N}]*)?)${BOOK_CHAPTER_JOIN_PATTERN}${PROSE_REFERENCE_NUMBERS_PATTERN}`,
    "gu"
  );

  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const [
      fullMatch,
      bookStr,
      chapterStr,
      verseStr,
      endChapterStr,
      endVerseStr,
    ] = match;

    // Rejected candidates must retry one character later. Otherwise a false
    // hit like "See 1" consumes the leading digit of "1 Corinthians" and the
    // real numbered-book reference is never found.
    const retryFromNextChar = () => {
      pattern.lastIndex = match!.index + 1;
    };

    if (!bookStr || !chapterStr) {
      retryFromNextChar();
      continue;
    }

    const bookId = resolveBookId(bookStr, books);
    if (!bookId) {
      retryFromNextChar();
      continue;
    }

    const chapter = parseInt(chapterStr);
    if (isNaN(chapter)) {
      retryFromNextChar();
      continue;
    }

    const tail = buildTail(verseStr, endChapterStr, endVerseStr);
    if (tail === null) {
      retryFromNextChar();
      continue;
    }

    const { verse, endChapter, endVerse } = tail;

    if (
      !isVerseReferenceInBounds(
        bookId,
        chapter,
        verse,
        endChapter,
        endVerse,
        books
      )
    ) {
      retryFromNextChar();
      continue;
    }

    results.push({
      ref: {
        book: bookId as BookId,
        chapter,
        verse,
        endChapter,
        endVerse,
      },
      start: match.index,
      end: match.index + fullMatch.length,
    });
  }

  return results;
}

/** @deprecated Use {@link scanVerseReferencesInText}. */
export const parseVerseReferences = scanVerseReferencesInText;

/**
 * Defines a map that maps the book ID to the USFM Book identifier.
 */
export const BOOK_ID_MAP: Map<string, BookId> = new Map([
  ["gen", "GEN"],
  ["genesis", "GEN"],
  ["exo", "EXO"],
  ["exodus", "EXO"],
  ["lev", "LEV"],
  ["leviticus", "LEV"],
  // Typo alias retained for tolerance; correct spelling is above.
  ["laviticus", "LEV"],
  ["num", "NUM"],
  ["numbers", "NUM"],
  ["deu", "DEU"],
  ["deuteronomy", "DEU"],
  ["jos", "JOS"],
  ["joshua", "JOS"],
  ["jdg", "JDG"],
  ["judges", "JDG"],
  ["rut", "RUT"],
  ["ruth", "RUT"],
  ["1sa", "1SA"],
  ["1samuel", "1SA"],
  ["2sa", "2SA"],
  ["2samuel", "2SA"],
  ["1ki", "1KI"],
  ["1kings", "1KI"],
  ["1kgs", "1KI"],
  ["2ki", "2KI"],
  ["2kings", "2KI"],
  ["2kgs", "2KI"],
  ["1ch", "1CH"],
  ["1chronicles", "1CH"],
  ["chronicles1", "1CH"],
  ["2ch", "2CH"],
  ["2chronicles", "2CH"],
  ["chronicles2", "2CH"],
  ["ezr", "EZR"],
  ["ezra", "EZR"],
  ["neh", "NEH"],
  ["nehemiah", "NEH"],
  ["est", "EST"],
  ["esther", "EST"],
  // Typo alias retained for tolerance; correct spelling is above.
  ["ester", "EST"],
  ["job", "JOB"],
  ["ps", "PSA"],
  ["psa", "PSA"],
  ["psalms", "PSA"],
  ["psalm", "PSA"],
  ["pr", "PRO"],
  ["pro", "PRO"],
  ["proverbs", "PRO"],
  ["ecc", "ECC"],
  ["ecclesiastes", "ECC"],
  ["eccl", "ECC"],
  ["sng", "SNG"],
  ["song", "SNG"],
  ["songofsolomon", "SNG"],
  ["songofsongs", "SNG"],
  ["isa", "ISA"],
  ["isaiah", "ISA"],
  ["jer", "JER"],
  ["jeremiah", "JER"],
  ["lam", "LAM"],
  ["lamentations", "LAM"],
  ["ezk", "EZK"],
  ["ezekiel", "EZK"],
  ["ezek", "EZK"],
  ["dan", "DAN"],
  ["daniel", "DAN"],
  ["hos", "HOS"],
  ["hosea", "HOS"],
  ["jol", "JOL"],
  ["joel", "JOL"],
  ["amo", "AMO"],
  ["amos", "AMO"],
  ["oba", "OBA"],
  ["obadiah", "OBA"],
  ["jon", "JON"],
  ["jonah", "JON"],
  ["mic", "MIC"],
  ["micah", "MIC"],
  ["nam", "NAM"],
  ["nahum", "NAM"],
  ["nah", "NAM"],
  ["hab", "HAB"],
  ["habakkuk", "HAB"],
  ["zep", "ZEP"],
  ["zephaniah", "ZEP"],
  // Typo alias retained for tolerance; correct spelling is above.
  ["zepaniah", "ZEP"],
  ["hag", "HAG"],
  ["haggai", "HAG"],
  ["zec", "ZEC"],
  ["zechariah", "ZEC"],
  ["mal", "MAL"],
  ["malachi", "MAL"],
  ["mat", "MAT"],
  ["matthew", "MAT"],
  ["mrk", "MRK"],
  ["mark", "MRK"],
  ["luk", "LUK"],
  ["luke", "LUK"],
  ["jhn", "JHN"],
  ["john", "JHN"],
  ["act", "ACT"],
  ["acts", "ACT"],
  ["rom", "ROM"],
  ["romans", "ROM"],
  ["1co", "1CO"],
  ["1corinthians", "1CO"],
  ["2co", "2CO"],
  ["2corinthians", "2CO"],
  ["gal", "GAL"],
  ["galatians", "GAL"],
  ["eph", "EPH"],
  ["ephesians", "EPH"],
  ["php", "PHP"],
  ["philippians", "PHP"],
  ["phil", "PHP"],
  ["col", "COL"],
  ["colossians", "COL"],
  ["1th", "1TH"],
  ["1thessalonians", "1TH"],
  ["2th", "2TH"],
  ["2thessalonians", "2TH"],
  ["1ti", "1TI"],
  ["1timothy", "1TI"],
  ["2ti", "2TI"],
  ["2timothy", "2TI"],
  ["tit", "TIT"],
  ["titus", "TIT"],
  ["phm", "PHM"],
  ["philemon", "PHM"],
  ["phlm", "PHM"],
  ["heb", "HEB"],
  ["hebrews", "HEB"],
  ["jas", "JAS"],
  ["james", "JAS"],
  ["1pe", "1PE"],
  ["1peter", "1PE"],
  ["2pe", "2PE"],
  ["2peter", "2PE"],
  ["1jn", "1JN"],
  ["1john", "1JN"],
  ["2jn", "2JN"],
  ["2john", "2JN"],
  ["3jn", "3JN"],
  ["3john", "3JN"],
  ["jud", "JUD"],
  ["jude", "JUD"],
  ["rev", "REV"],
  ["revelation", "REV"],
  ["tob", "TOB"],
  ["jdt", "JDT"],
  // Spelled out because the prefix fallback below would otherwise hand
  // "judith" to Jude ("jud") and "ecclesiasticus" to Ecclesiastes ("ecc").
  // Exact lookups run before that fallback, so position here doesn't matter.
  ["judith", "JDT"],
  ["esg", "ESG"],
  ["wis", "WIS"],
  ["sir", "SIR"],
  ["ecclesiasticus", "SIR"],
  ["bar", "BAR"],
  ["lje", "LJE"],
  ["s3y", "S3Y"],
  ["sus", "SUS"],
  ["bel", "BEL"],
  ["1ma", "1MA"],
  ["2ma", "2MA"],
  ["3ma", "3MA"],
  ["4ma", "4MA"],
  ["1es", "1ES"],
  ["2es", "2ES"],
  ["man", "MAN"],
  ["ps2", "PS2"],
  ["oda", "ODA"],
  ["pss", "PSS"],
  ["eza", "EZA"],
  ["5ez", "5EZ"],
  ["6ez", "6EZ"],
  ["dag", "DAG"],
  ["ps3", "PS3"],
  ["2ba", "2BA"],
  ["lba", "LBA"],
  ["jub", "JUB"],
  ["eno", "ENO"],
  ["1mq", "1MQ"],
  ["2mq", "2MQ"],
  ["3mq", "3MQ"],
  ["rep", "REP"],
  ["4ba", "4BA"],
  ["lao", "LAO"],
]);

/**
 * Gets the ID of the given book.
 * Returns null if the ID could not be found.
 * @param book The name/ID of the book. Whitespace, hyphens, and trailing
 * punctuation are ignored, so "Song of Solomon", "song-of-solomon", and
 * "Gen." all resolve.
 * @param options.exact Only a book's name, id or listed abbreviation
 * ("Phil"), not the start of a name ("Genes").
 */
export function getBookId(
  book: string,
  options: { exact?: boolean } = {}
): BookId | null {
  const hadSpaces = /\s/.test(book.trim());
  // Strip whitespace/hyphens, then trailing punctuation (e.g. "Gen." → "gen").
  const bookLower = book
    .toLowerCase()
    .replaceAll(/[\s-]+/g, "")
    .replace(/[^\p{L}\p{N}]+$/u, "");

  if (!bookLower) {
    return null;
  }

  const id = BOOK_ID_MAP.get(bookLower);
  if (id) {
    return id;
  }

  // Abbreviation fallback: the typed text must be a prefix of a known key
  // (e.g. "Genes" → "genesis", "1 chron" → "1chronicles"), and at least three
  // characters so two-letter ordinary words ("Is", "So", "Jo") never match.
  // The opposite direction — key is a prefix of the typed text — would link
  // ordinary words like "Isaac" / "Judah" / "Jerusalem" to Isaiah / Jude /
  // Jeremiah. Multi-word phrases that aren't numbered — like "Song of Moses"
  // — must match a book name exactly, or not at all.
  if (
    !options.exact &&
    bookLower.length >= 3 &&
    (!hadSpaces || /^\d/.test(bookLower))
  ) {
    for (const [key, mappedId] of BOOK_ID_MAP) {
      if (key.startsWith(bookLower)) {
        return mappedId;
      }
    }
  }

  return null;
}

/**
 * Canonical, human-readable URL slug for each book, used for path-based
 * routing (e.g. "/genesis/1"). Apocrypha books fall back to their lowercase
 * USFM code since they have no full-name entry in `BOOK_ID_MAP`.
 */
export const BOOK_SLUGS: Record<BookId, string> = {
  GEN: "genesis",
  EXO: "exodus",
  LEV: "leviticus",
  NUM: "numbers",
  DEU: "deuteronomy",
  JOS: "joshua",
  JDG: "judges",
  RUT: "ruth",
  "1SA": "1-samuel",
  "2SA": "2-samuel",
  "1KI": "1-kings",
  "2KI": "2-kings",
  "1CH": "1-chronicles",
  "2CH": "2-chronicles",
  EZR: "ezra",
  NEH: "nehemiah",
  EST: "esther",
  JOB: "job",
  PSA: "psalms",
  PRO: "proverbs",
  ECC: "ecclesiastes",
  SNG: "song-of-solomon",
  ISA: "isaiah",
  JER: "jeremiah",
  LAM: "lamentations",
  EZK: "ezekiel",
  DAN: "daniel",
  HOS: "hosea",
  JOL: "joel",
  AMO: "amos",
  OBA: "obadiah",
  JON: "jonah",
  MIC: "micah",
  NAM: "nahum",
  HAB: "habakkuk",
  ZEP: "zephaniah",
  HAG: "haggai",
  ZEC: "zechariah",
  MAL: "malachi",
  MAT: "matthew",
  MRK: "mark",
  LUK: "luke",
  JHN: "john",
  ACT: "acts",
  ROM: "romans",
  "1CO": "1-corinthians",
  "2CO": "2-corinthians",
  GAL: "galatians",
  EPH: "ephesians",
  PHP: "philippians",
  COL: "colossians",
  "1TH": "1-thessalonians",
  "2TH": "2-thessalonians",
  "1TI": "1-timothy",
  "2TI": "2-timothy",
  TIT: "titus",
  PHM: "philemon",
  HEB: "hebrews",
  JAS: "james",
  "1PE": "1-peter",
  "2PE": "2-peter",
  "1JN": "1-john",
  "2JN": "2-john",
  "3JN": "3-john",
  JUD: "jude",
  REV: "revelation",
  TOB: "tob",
  JDT: "jdt",
  ESG: "esg",
  WIS: "wis",
  SIR: "sir",
  BAR: "bar",
  LJE: "lje",
  S3Y: "s3y",
  SUS: "sus",
  BEL: "bel",
  "1MA": "1ma",
  "2MA": "2ma",
  "3MA": "3ma",
  "4MA": "4ma",
  "1ES": "1es",
  "2ES": "2es",
  MAN: "man",
  PS2: "ps2",
  ODA: "oda",
  PSS: "pss",
  EZA: "eza",
  "5EZ": "5ez",
  "6EZ": "6ez",
  DAG: "dag",
  PS3: "ps3",
  "2BA": "2ba",
  LBA: "lba",
  JUB: "jub",
  ENO: "eno",
  "1MQ": "1mq",
  "2MQ": "2mq",
  "3MQ": "3mq",
  REP: "rep",
  "4BA": "4ba",
  LAO: "lao",
};

/** Canonical Protestant + Apocrypha order, from {@link BOOK_SLUGS}' insertion order. */
const CANONICAL_BOOK_ORDER = new Map(
  (Object.keys(BOOK_SLUGS) as BookId[]).map((id, index) => [id, index])
);

/** A book's place in canonical order; a book it doesn't know sorts last. */
export function canonicalBookIndex(bookId: string): number {
  return CANONICAL_BOOK_ORDER.get(bookId as BookId) ?? Number.MAX_SAFE_INTEGER;
}

/**
 * A translation's short code (`VDV` for `arb_vdv`), or its id until its books
 * have loaded.
 */
export function translationShortName(
  translationBooks: ReadonlyMap<string, TranslationBooks>,
  translationId: string
): string {
  return (
    translationBooks.get(translationId)?.translation.shortName ?? translationId
  );
}

/**
 * Gets the canonical URL slug for a book (e.g. "GEN" -> "genesis"), used to
 * build path-based routes and the canonical URL. Falls back to a lowercased
 * version of the id itself for an unrecognized value (e.g. a malformed
 * `?book=` from an old link) rather than emitting "undefined" as a path
 * segment.
 */
export function getBookSlug(bookId: BookId): string {
  return BOOK_SLUGS[bookId] ?? String(bookId).toLowerCase();
}

/** Classic Levenshtein (single-character insert/delete/substitute) edit distance. */
function levenshteinDistance(a: string, b: string): number {
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  let previousRow = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const currentRow = [i];
    for (let j = 1; j <= b.length; j++) {
      const substitutionCost = a[i - 1] === b[j - 1] ? 0 : 1;
      currentRow.push(
        Math.min(
          currentRow[j - 1]! + 1, // insertion
          previousRow[j]! + 1, // deletion
          previousRow[j - 1]! + substitutionCost // substitution
        )
      );
    }
    previousRow = currentRow;
  }

  return previousRow[b.length]!;
}

/**
 * Finds the book whose alias/abbreviation or URL slug is closest to `input`
 * by edit distance, for correcting a close typo (e.g. "genesys" -> "GEN").
 * Returns null when there's no confident, unambiguous match — a wrong
 * redirect is worse than falling through to a "book not found" response, so
 * this is deliberately conservative: `input` must be long enough to judge,
 * the best match's distance must be small relative to the candidate's
 * length, and it must not tie with a different book at the same distance.
 */
export function findClosestBookId(input: string): BookId | null {
  const normalized = input.toLowerCase().replaceAll(/[\s-]+/g, "");
  if (normalized.length < 3) {
    return null;
  }

  const candidates = new Map<string, BookId>(BOOK_ID_MAP);
  for (const bookId of Object.keys(BOOK_SLUGS) as BookId[]) {
    candidates.set(BOOK_SLUGS[bookId].replaceAll("-", ""), bookId);
  }

  let bestDistance = Infinity;
  let bestId: BookId | null = null;
  let bestIsAmbiguous = false;

  for (const [candidate, id] of candidates) {
    const distance = levenshteinDistance(normalized, candidate);
    const maxAllowedDistance = Math.min(2, Math.ceil(candidate.length * 0.3));
    if (distance > maxAllowedDistance) {
      continue;
    }

    if (distance < bestDistance) {
      bestDistance = distance;
      bestId = id;
      bestIsAmbiguous = false;
    } else if (distance === bestDistance && id !== bestId) {
      bestIsAmbiguous = true;
    }
  }

  return bestIsAmbiguous ? null : bestId;
}

export type CatalogStatus = "idle" | "loading" | "loaded" | "failed";

export interface CreateBibleDataManagerOptions {
  /**
   * Where downloaded translations are stored. Defaults to IndexedDB; tests pass
   * an in-memory store, and null disables offline downloads entirely.
   */
  offlineStore?: OfflineTranslationStore | null;
  /**
   * Where dataset files are kept between visits. Defaults to IndexedDB; tests
   * pass an in-memory store, and null fetches every time.
   */
  datasetStore?: OfflineDatasetStore | null;
  /**
   * Cache shared across `getTranslations()` calls, keyed by endpoint. Omit
   * this everywhere except the SSR host — see `TranslationsCache`'s doc
   * comment for why.
   */
  translationsCache?: TranslationsCache;
}

export function createBibleDataManager(
  api: FreeUseBibleAPI,
  options: CreateBibleDataManagerOptions = {}
): BibleDataManager {
  const translationsCache = options.translationsCache;
  const defaultEndpoint = normalizeEndpoint(api.endpoint);
  const endpoints = signal<string[]>([defaultEndpoint]);
  const availableTranslations = signal<Translation[]>([]);
  const catalogLoaded = signal<boolean>(false);
  const catalogStatus = signal<CatalogStatus>("idle");
  const translationBooks = signal<Map<string, TranslationBooks>>(new Map());
  const translationEndpoints = signal<Map<string, string>>(new Map());

  const getTranslationEndpointInfo = (translationId: string) => {
    const endpoint = getEndpointForTranslation(translationId);
    return {
      translationId,
      endpoint,
      isDefault: endpoint === defaultEndpoint,
    };
  };

  const getEndpointForTranslation = (translationId: string): string => {
    return translationEndpoints.value.get(translationId) ?? defaultEndpoint;
  };

  const ensureEndpointTracked = (endpoint: string) => {
    if (endpoints.value.includes(endpoint)) {
      return;
    }
    endpoints.value = [...endpoints.value, endpoint];
  };

  const mergeTranslations = (
    endpoint: string,
    nextTranslations: Translation[],
    options?: MergeTranslationsOptions
  ) => {
    const merged = new Map(
      availableTranslations.value.map((translation) => [
        translation.id,
        translation,
      ])
    );

    const nextTranslationEndpoints = new Map(translationEndpoints.value);
    for (const translation of nextTranslations) {
      if (options?.fillOnly && merged.has(translation.id)) {
        // Something already knows about this translation, and what it knows may
        // be newer than what we were handed — leave it alone. The endpoint is
        // still filled in below if it's missing, since that never goes stale.
        if (!nextTranslationEndpoints.has(translation.id)) {
          nextTranslationEndpoints.set(translation.id, endpoint);
        }
        continue;
      }
      merged.set(translation.id, translation);
      nextTranslationEndpoints.set(translation.id, endpoint);
    }

    availableTranslations.value = Array.from(merged.values());
    translationEndpoints.value = nextTranslationEndpoints;
  };

  // Translation IDs a custom (non-default) source has supplied this session.
  const customSourceIds = new Set<string>();

  const getTranslations = async (
    endpoint?: string,
    options?: { refresh?: boolean }
  ): Promise<Translation[]> => {
    const normalizedEndpoint = normalizeEndpoint(endpoint ?? defaultEndpoint);
    ensureEndpointTracked(normalizedEndpoint);

    const isDefaultCatalog = normalizedEndpoint === defaultEndpoint;

    if (options?.refresh) {
      translationsCache?.delete(normalizedEndpoint);
    }

    let resultPromise = translationsCache?.get(normalizedEndpoint);
    if (!resultPromise) {
      resultPromise = api
        .getAvailableTranslations(normalizedEndpoint, options)
        .then((response) => response.translations);
      translationsCache?.set(normalizedEndpoint, resultPromise);
      // A failed fetch must not poison the cache for its whole TTL — mirrors
      // FreeUseBibleAPI's own cache, which evicts on rejection too. Only
      // evict if this is still the entry stored for the endpoint: a slower,
      // superseded request (replaced by a `refresh` or a fresh post-TTL
      // fetch) rejecting later must not delete the newer, valid entry that
      // took its place.
      const failedPromise = resultPromise;
      failedPromise.catch(() => {
        if (translationsCache?.get(normalizedEndpoint) === failedPromise) {
          translationsCache?.delete(normalizedEndpoint);
        }
      });
    }

    if (isDefaultCatalog && catalogStatus.peek() !== "loaded") {
      catalogStatus.value = "loading";
    }

    let result: Translation[];
    try {
      result = await resultPromise;
    } catch (err) {
      if (isDefaultCatalog && catalogStatus.peek() !== "loaded") {
        catalogStatus.value = "failed";
      }
      throw err;
    }

    if (isDefaultCatalog) {
      // The default catalog can land after a custom source was added (the
      // selector loads it in the background), and it must not take back a
      // translation ID that source claimed, or that translation's books and
      // chapters would start loading from the default server.
      mergeTranslations(
        normalizedEndpoint,
        result.filter((translation) => !customSourceIds.has(translation.id))
      );
      catalogStatus.value = "loaded";
    } else {
      for (const translation of result) {
        customSourceIds.add(translation.id);
      }
      mergeTranslations(normalizedEndpoint, result);
    }
    catalogLoaded.value = true;
    return result;
  };

  // Created here (rather than by the caller) so it can share this manager's
  // endpoint resolution and translation list. It must come after
  // `getTranslations` because the update check calls it.
  const offline = createOfflineTranslationsManager({
    api,
    store: options.offlineStore,
    availableTranslations,
    getEndpointForTranslation,
    // `refresh` matters here: the update check exists to notice a changed
    // content hash, which the API's response cache would otherwise hide.
    refreshTranslations: (endpoint) =>
      getTranslations(endpoint, { refresh: true }),
    mergeTranslations,
  });

  const getTranslationCatalog = async (): Promise<Translation[]> => {
    // Downloads join `availableTranslations` only once the offline store has
    // been read, and they are the whole fallback for a first visit made
    // offline, so wait for that before trusting the list.
    await offline.ready;
    // Once the full catalog is known, answer from it: fetching again would
    // re-merge it, which rewrites the saved copy and re-renders every
    // translation picker, on every call.
    if (catalogLoaded.peek()) {
      return availableTranslations.peek();
    }
    const known = availableTranslations.peek();
    if (offline.isOnline.peek() || known.length === 0) {
      try {
        await getTranslations();
      } catch (error) {
        if (availableTranslations.peek().length === 0) {
          throw error;
        }
      }
    }
    return availableTranslations.peek();
  };

  // Lookups under way, by translation. A screen of rows can ask for the same
  // list all at once (one per save or highlight); they share one lookup
  // instead of each reading storage and setting up its own request.
  const pendingTranslationBooks = new Map<string, Promise<TranslationBooks>>();

  const getTranslationBooks = (
    translationId: string,
    options?: ApiRequestOptions
  ): Promise<TranslationBooks> => {
    const existing = translationBooks.value.get(translationId);
    if (existing) {
      return Promise.resolve(existing);
    }
    // A caller that can cancel, or wants a refresh, gets its own lookup, so
    // it can't cancel or reshape anyone else's.
    if (options?.signal || options?.refresh) {
      return loadTranslationBooks(translationId, options);
    }
    const pending = pendingTranslationBooks.get(translationId);
    if (pending) {
      return pending;
    }
    const lookup = loadTranslationBooks(translationId).finally(() => {
      pendingTranslationBooks.delete(translationId);
    });
    pendingTranslationBooks.set(translationId, lookup);
    return lookup;
  };

  const loadTranslationBooks = async (
    translationId: string,
    options?: ApiRequestOptions
  ): Promise<TranslationBooks> => {
    const cacheBooks = (
      endpoint: string,
      books: TranslationBooks,
      options?: MergeTranslationsOptions
    ) => {
      const nextBooksMap = new Map(translationBooks.value);
      nextBooksMap.set(translationId, books);
      translationBooks.value = nextBooksMap;
      mergeTranslations(endpoint, [books.translation], options);
    };

    const downloadedBooks = offline.supported
      ? await offline.getTranslationBooks(translationId)
      : null;
    if (downloadedBooks) {
      // `fillOnly` because these books come from storage: the translation
      // metadata saved with them is from download time, so it must not overwrite
      // whatever the app has since learned from the API.
      cacheBooks(getEndpointForTranslation(translationId), downloadedBooks, {
        fillOnly: true,
      });
      return downloadedBooks;
    }

    const endpoint = getEndpointForTranslation(translationId);
    const books = await api.getTranslationBooks(
      translationId,
      endpoint,
      options
    );
    cacheBooks(endpoint, books);
    return books;
  };

  const getCachedTranslationBooks = (
    translationId: string
  ): TranslationBooks | null => {
    return translationBooks.peek().get(translationId) ?? null;
  };

  const getTranslationBookChapter = async (
    translationId: string,
    book: string,
    chapter: number | string,
    options?: ApiRequestOptions
  ): Promise<TranslationBookChapter> => {
    const chapterNumber = Number(chapter);
    if (Number.isFinite(chapterNumber) && offline.supported) {
      const downloaded = await offline.getTranslationBookChapter(
        translationId,
        book,
        chapterNumber
      );
      if (downloaded) {
        return downloaded;
      }
    }

    const endpoint = getEndpointForTranslation(translationId);
    return await api.getTranslationBookChapter(
      translationId,
      book,
      chapter,
      endpoint,
      options
    );
  };

  const getCachedTranslationBookChapter = (
    translationId: string,
    book: string,
    chapter: number | string
  ): TranslationBookChapter | null => {
    return (
      api.getCachedTranslationBookChapter(
        translationId,
        book,
        chapter,
        getEndpointForTranslation(translationId)
      ) ?? null
    );
  };

  const getNextChapter = async (
    chapter: TranslationBookChapter,
    options?: ApiRequestOptions
  ) => {
    const downloaded = offline.supported
      ? await offline.getAdjacentChapter(chapter, "next")
      : null;
    if (downloaded) {
      return downloaded;
    }

    // Reaching here for a downloaded translation means the chapter genuinely
    // isn't stored, so the network is the right next stop. It costs nothing at
    // the end of the Bible: a chapter read from a download has no
    // `nextChapterApiLink` there, and `api.getNextChapter` answers null without
    // making a request.
    const endpoint = getEndpointForTranslation(chapter.translation.id);
    return await api.getNextChapter(chapter, endpoint, options);
  };

  const getPreviousChapter = async (
    chapter: TranslationBookChapter,
    options?: ApiRequestOptions
  ) => {
    const downloaded = offline.supported
      ? await offline.getAdjacentChapter(chapter, "previous")
      : null;
    if (downloaded) {
      return downloaded;
    }

    // As above — at Genesis 1 there is no previous link to follow, so this
    // resolves to null locally.
    const endpoint = getEndpointForTranslation(chapter.translation.id);
    return await api.getPreviousChapter(chapter, endpoint, options);
  };

  const getAudioTimings = async (
    translationId: string,
    link: string,
    options?: ApiRequestOptions
  ): Promise<AudioTimings> => {
    // A chapter read from a download hands out offline links here instead of
    // real API links (see `OfflineTranslationsManager`), since there's no
    // per-chapter file to fetch — resolve those locally before ever touching
    // the network.
    const offlineTimings = await offline.getAudioTimings(link);
    if (offlineTimings) {
      return offlineTimings;
    }
    const endpoint = getEndpointForTranslation(translationId);
    return await api.getAudioTimings(link, endpoint, options);
  };

  const getCommentaries = async (options?: ApiRequestOptions) =>
    (await api.getAvailableCommentaries(defaultEndpoint, options)).commentaries;

  const getCommentaryBooks = (
    commentaryId: string,
    options?: ApiRequestOptions
  ) => api.getCommentaryBooks(commentaryId, defaultEndpoint, options);

  const getCommentaryBookChapter = (
    commentaryId: string,
    book: string,
    chapter: number,
    options?: ApiRequestOptions
  ) =>
    api.getCommentaryBookChapter(
      commentaryId,
      book,
      chapter,
      defaultEndpoint,
      options
    );

  const getCommentaryProfiles = async (
    commentaryId: string,
    options?: ApiRequestOptions
  ) =>
    (await api.getCommentaryProfiles(commentaryId, defaultEndpoint, options))
      .profiles;

  const getCommentaryProfile = (
    commentaryId: string,
    profileId: string,
    options?: ApiRequestOptions
  ) =>
    api.getCommentaryProfile(commentaryId, profileId, defaultEndpoint, options);

  const getDatasets = async (options?: ApiRequestOptions) =>
    (await api.getAvailableDatasets(defaultEndpoint, options)).datasets;

  const datasetCache = createDatasetCache(
    options.datasetStore === undefined
      ? createIndexedDbDatasetStore()
      : options.datasetStore
  );

  /** Keyed by endpoint too, so a dev endpoint's files never answer for prod's. */
  const datasetKey = (...parts: (string | number)[]) =>
    JSON.stringify([defaultEndpoint, ...parts]);

  const getDatasetBooks = (
    datasetId: string,
    options?: DatasetRequestOptions
  ) =>
    datasetCache.read(
      datasetKey(datasetId, "books"),
      () => api.getDatasetBooks(datasetId, defaultEndpoint, options),
      options
    );

  const getDatasetBookChapter = <D extends string>(
    datasetId: D,
    book: string,
    chapter: number,
    options?: DatasetRequestOptions
  ) =>
    datasetCache.read(
      datasetKey(datasetId, "chapter", book, chapter),
      () =>
        api.getDatasetBookChapter(
          datasetId,
          book,
          chapter,
          defaultEndpoint,
          options
        ),
      options
    );

  const getDatasetLexiconEntry = (
    datasetId: string,
    id: string,
    options?: DatasetRequestOptions
  ) =>
    datasetCache.read(
      datasetKey(datasetId, "lexicon", id),
      () => api.getDatasetLexiconEntry(datasetId, id, defaultEndpoint, options),
      options
    );

  const getDatasetFile = <T,>(path: string, options?: DatasetRequestOptions) =>
    datasetCache.read(
      datasetKey("file", new URL(path, defaultEndpoint).href),
      () => api.getDatasetFile<T>(path, defaultEndpoint, options),
      options
    );

  const buildTranslationId = (translationId: string) => {
    const endpoint = getTranslationEndpointInfo(translationId);
    if (endpoint.isDefault) {
      return translationId;
    } else {
      const translationUrl = new URL(
        `api/${translationId}/books.json`,
        endpoint.endpoint
      );
      return translationUrl.href;
    }
  };

  effect(() => {
    // Gated on `catalogLoaded`, not just a non-empty list — an ordinary
    // chapter load merges in only the one translation it's reading (see
    // `catalogLoaded`'s own doc comment), and persisting that partial list
    // here would silently overwrite a previously-cached *complete* catalog
    // with an incomplete one.
    if (catalogLoaded.value && availableTranslations.value.length > 0) {
      safeLocalStorage.setItem(
        "availableTranslations",
        JSON.stringify(availableTranslations.value)
      );
    }
  });

  effect(() => {
    if (translationEndpoints.value.size > 0) {
      safeLocalStorage.setItem(
        "endpoints",
        JSON.stringify(Array.from(translationEndpoints.value.entries()))
      );
    }
  });

  /**
   * Applies the previous visit's cached translation catalog and endpoint map.
   *
   * Read from a post-mount effect rather than at construction (see
   * `AppState.hydrateFromStorage`): these signals feed the reader and the
   * translation selector, and the server has no `localStorage`, so an eager read
   * would make a returning visitor's first render disagree with the SSR HTML it
   * is hydrating onto. The corresponding writes above stay eager — they can't
   * affect a render.
   *
   * Each read is individually guarded: a corrupt value used to throw straight
   * out of `createBibleDataManager` and, through `createSeedBibleState`, blank
   * the page. Discarding one bad cache entry is always better than that.
   */
  const hydrateCachedCatalog = () => {
    try {
      const stored = safeLocalStorage.getItem("availableTranslations");
      if (stored) {
        availableTranslations.value = JSON.parse(stored) as Translation[];
        // Only ever written after a genuine full-catalog fetch (see the
        // persistence effect above), so restoring it means the catalog is
        // already known, not just this session's active translation.
        catalogLoaded.value = true;
        catalogStatus.value = "loaded";
      }
    } catch {
      // Ignore a malformed cache; the live catalog fetch is authoritative.
    }

    try {
      const stored = safeLocalStorage.getItem("endpoints");
      if (stored) {
        translationEndpoints.value = new Map(
          JSON.parse(stored) as [string, string][]
        );
      }
    } catch {
      // Ignore a malformed cache.
    }
  };

  return {
    endpoints,
    availableTranslations,
    catalogLoaded,
    catalogStatus,
    translationBooks,
    api,
    offline,
    getTranslations,
    getTranslationBooks,
    getTranslationCatalog,
    getCachedTranslationBooks,
    getTranslationBookChapter,
    getCachedTranslationBookChapter,
    getNextChapter,
    getPreviousChapter,
    getAudioTimings,
    getCommentaries,
    getCommentaryBooks,
    getCommentaryBookChapter,
    getCommentaryProfiles,
    getCommentaryProfile,
    getDatasets,
    getDatasetBooks,
    getDatasetBookChapter,
    getDatasetLexiconEntry,
    getDatasetFile,
    getTranslationEndpointInfo,
    buildTranslationId,
    hydrateCachedCatalog,
  };
}
