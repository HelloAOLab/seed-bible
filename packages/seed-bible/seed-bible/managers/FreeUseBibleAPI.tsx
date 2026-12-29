import {
  pickVerseOfTheDay,
  type PickVerseOfTheDayOptions,
} from "./verseOfTheDay";

export interface AvailableTranslations {
  /**
   * The list of translations.
   */
  translations: Translation[];
}

/**
 * A translation in the Free Use Bible API's catalog
 * (`available_translations.json`), as the translation picker
 * (`TranslationList`) lists it.
 */
export interface Translation {
  /**
   * The ID of the translation.
   */
  id: string;

  /**
   * The name of the translation.
   * This is usually the name of the translation in the translation's language.
   */
  name: string;

  /**
   * The English name of the translation.
   */
  englishName: string;

  /**
   * The website for the translation.
   */
  website: string;

  /**
   * The URL that the license for the translation can be found.
   */
  licenseUrl: string;

  /**
   * The license notice for the translation.
   */
  licenseNotice?: string | null;

  /**
   * The short name for the translation.
   */
  shortName: string;

  /**
   * The ISO 639  3-letter language tag that the translation is primarily in.
   */
  language: string;

  /**
   * Gets the name of the language that the translation is in.
   * Null or undefined if the name of the language is not known.
   */
  languageName?: string;

  /**
   * Gets the name of the language in English.
   * Null or undefined if the language doesn't have an english name.
   */
  languageEnglishName?: string;

  /**
   * The direction that the language is written in.
   * "ltr" indicates that the text is written from the left side of the page to the right.
   * "rtl" indicates that the text is written from the right side of the page to the left.
   */
  textDirection: "ltr" | "rtl";

  /**
   * The SHA-256 hash of the translation's entire contents.
   *
   * Two translations with the same hash contain identical text, so comparing a
   * locally downloaded copy's hash against the one in
   * `available_translations.json` is how we detect that a download is stale.
   *
   * Null or undefined if the API did not report a hash.
   */
  sha256?: string;

  /**
   * The available list of formats.
   */
  availableFormats: ("json" | "usfm")[];

  /**
   * The API link for the list of available books for this translation.
   */
  listOfBooksApiLink: string;

  /**
   * The API link for the entire translation (every book and chapter) in a
   * single file. Used to download a translation for offline reading.
   *
   * Null or undefined if the API does not offer a complete download.
   */
  completeTranslationApiLink?: string;

  /**
   * The number of books that are contained in this translation.
   *
   * Complete translations should have the same number of books as the Bible (66).
   */
  numberOfBooks: number;

  /**
   * The total number of chapters that are contained in this translation.
   *
   * Complete translations should have the same number of chapters as the Bible (1,189).
   */
  totalNumberOfChapters: number;

  /**
   * The total number of verses that are contained in this translation.
   *
   * Complete translations should have the same number of verses as the Bible (around 31,102 - some translations exclude verses based on the aparent likelyhood of existing in the original source texts).
   */
  totalNumberOfVerses: number;

  /**
   * The total number of apocryphal books that are contained in this translation.
   * Omitted if the translation does not include apocrypha.
   */
  numberOfApocryphalBooks?: number;

  /**
   * The total number of apocryphal chapters that are contained in this translation.
   * Omitted if the translation does not include apocrypha.
   */
  totalNumberOfApocryphalChapters?: number;

  /**
   * the total number of apocryphal verses that are contained in this translation.
   * Omitted if the translation does not include apocrypha.
   */
  totalNumberOfApocryphalVerses?: number;
}

export interface TranslationBooks {
  /**
   * The translation information for the books.
   */
  translation: Translation;

  /**
   * The list of books that are available for the translation.
   */
  books: TranslationBook[];
}

export interface TranslationBook {
  /**
   * The ID of the book.
   */
  id: string;

  /**
   * The name that the translation provided for the book.
   */
  name: string;

  /**
   * The common name for the book.
   */
  commonName: string;

  /**
   * The title of the book.
   * This is usually a more descriptive version of the book name.
   * If not available, then one was not provided by the translation.
   */
  title: string | null;

  /**
   * The numerical order of the book in the translation.
   */
  order: number;

  /**
   * The number of chapters that the book contains.
   */
  numberOfChapters: number;

  /**
   * The number of the first chapter in the book.
   */
  firstChapterNumber: number;

  /**
   * The link to the first chapter of the book.
   */
  firstChapterApiLink: string;

  /**
   * The number of the last chapter in the book.
   */
  lastChapterNumber: number;

  /**
   * The link to the last chapter of the book.
   */
  lastChapterApiLink: string;

  /**
   * The number of verses that the book contains.
   */
  totalNumberOfVerses: number;

  /**
   * Whether the book is an apocryphal book.
   * Omitted if the translation is canonical.
   */
  isApocryphal?: boolean;
}

export interface TranslationBookChapter {
  /**
   * The translation information for the book chapter.
   */
  translation: Translation;

  /**
   * The book information for the book chapter.
   */
  book: TranslationBook;

  /**
   * The link to the current chapter.
   */
  thisChapterLink: string;

  /**
   * The links to different audio versions for the chapter.
   */
  thisChapterAudioLinks: TranslationBookChapterAudioLinks;

  /**
   * Per-reader links to this chapter's audio-timing files. Fetch one with
   * {@link FreeUseBibleAPI.getAudioTimings} to get that reader's per-verse
   * timestamps.
   */
  thisChapterAudioTimings: TranslationBookChapterAudioTimingsLinks;

  /**
   * The link to the next chapter.
   * Null if this is the last chapter in the translation.
   */
  nextChapterApiLink: string | null;

  /**
   * The links to different audio versions for the next chapter.
   * Null if this is the last chapter in the translation.
   */
  nextChapterAudioLinks: TranslationBookChapterAudioLinks | null;

  /**
   * Per-reader links to the next chapter's audio-timing files.
   * Null if this is the last chapter in the translation.
   */
  nextChapterAudioTimings: TranslationBookChapterAudioTimingsLinks | null;

  /**
   * The link to the previous chapter.
   * Null if this is the first chapter in the translation.
   */
  previousChapterApiLink: string | null;

  /**
   * The links to different audio versions for the previous chapter.
   * Null if this is the first chapter in the translation.
   */
  previousChapterAudioLinks: TranslationBookChapterAudioLinks | null;

  /**
   * Per-reader links to the previous chapter's audio-timing files.
   * Null if this is the first chapter in the translation.
   */
  previousChapterAudioTimings: TranslationBookChapterAudioTimingsLinks | null;

  /**
   * The number of verses that the chapter contains.
   */
  numberOfVerses: number;

  /**
   * The information for the chapter.
   */
  chapter: ChapterData;
}

export interface ChapterData {
  /**
   * The number of the chapter.
   */
  number: number;

  /**
   * The content of the chapter.
   */
  content: ChapterContent[];

  /**
   * The list of footnotes for the chapter.
   */
  footnotes: ChapterFootnote[];
}

/**
 * A union type that represents a single piece of chapter content.
 * A piece of chapter content can be one of the following things:
 * - A heading.
 * - A line break.
 * - A verse.
 * - A Hebrew Subtitle.
 */
export type ChapterContent =
  | ChapterHeading
  | ChapterLineBreak
  | ChapterVerse
  | ChapterHebrewSubtitle;

/**
 * A heading in a chapter.
 */
export interface ChapterHeading {
  /**
   * Indicates that the content represents a heading.
   */
  type: "heading";

  /**
   * The content for the heading.
   * If multiple strings are included in the array, they should be concatenated with a space.
   */
  content: string[];
}

/**
 * A line break in a chapter.
 */
export interface ChapterLineBreak {
  /**
   * Indicates that the content represents a line break.
   */
  type: "line_break";
}

/**
 * A Hebrew Subtitle in a chapter.
 * These are often used included as informational content that appeared in the original manuscripts.
 * For example, Psalms 49 has the Hebrew Subtitle "To the choirmaster. A Psalm of the Sons of Korah."
 */
export interface ChapterHebrewSubtitle {
  /**
   * Indicates that the content represents a Hebrew Subtitle.
   */
  type: "hebrew_subtitle";

  /**
   * The list of content that is contained in the subtitle.
   * Each element in the list could be a string, formatted text, or a footnote reference.
   */
  content: (string | FormattedText | VerseFootnoteReference)[];
}

/**
 * A verse in a chapter.
 */
export interface ChapterVerse {
  /**
   * Indicates that the content is a verse.
   */
  type: "verse";

  /**
   * The number of the verse.
   */
  number: number;

  /**
   * The list of content for the verse.
   * Each element in the list could be a string, formatted text, or a footnote reference.
   */
  content: (
    | string
    | FormattedText
    | InlineHeading
    | InlineLineBreak
    | VerseFootnoteReference
  )[];
}

/**
 * Formatted text. That is, text that is formated in a particular manner.
 */
export interface FormattedText {
  /**
   * The text that is formatted.
   */
  text: string;

  /**
   * Whether the text represents a poem.
   * The number indicates the level of indent.
   *
   * Common in Psalms.
   */
  poem?: number;

  /**
   * Whether the text represents the Words of Jesus.
   */
  wordsOfJesus?: boolean;
}

/**
 * Defines an interface that represents a heading that is embedded in a verse.
 */
export interface InlineHeading {
  /**
   * The text of the heading.
   */
  heading: string;
}

/**
 * Defines an interface that represents a line break that is embedded in a verse.
 */
export interface InlineLineBreak {
  lineBreak: true;
}

/**
 * A footnote reference in a verse or a Hebrew Subtitle.
 */
export interface VerseFootnoteReference {
  /**
   * The ID of the note.
   */
  noteId: number;
}

/**
 * Information about a footnote.
 */
export interface ChapterFootnote {
  /**
   * The ID of the note that is referenced.
   */
  noteId: number;

  /**
   * The text of the footnote.
   */
  text: string;

  /**
   * The verse reference for the footnote.
   */
  reference?: {
    chapter: number;
    verse: number;
  };

  /**
   * The caller that should be used for the footnote.
   * For footnotes, a "caller" is the character that is used in the text to reference to footnote.
   *
   * For example, in the text:
   * Hello (a) World
   *
   * ----
   * (a) This is a footnote.
   *
   * The "(a)" is the caller.
   *
   * If "+", then the caller should be autogenerated.
   * If null, then the caller should be empty.
   * If a string, then the caller should be that string.
   */
  caller: "+" | string | null;
}

/**
 * The audio links for a book chapter.
 */
export interface TranslationBookChapterAudioLinks {
  /**
   * The reader for the chapter and the URL link to the audio file.
   */
  [reader: string]: string;
}

/**
 * The audio-timing links for a book chapter, as returned by the per-chapter
 * endpoint (`api/{translation}/{book}/{chapter}.json`). Unlike
 * {@link CompleteTranslationChapterAudioTimings}, the timing values
 * themselves aren't inlined here — each entry is a URL to a separate
 * `*.audioTimings.json` file (fetch it with
 * {@link FreeUseBibleAPI.getAudioTimings}) so that the chapter response stays
 * small when a caller doesn't need timing data.
 */
export interface TranslationBookChapterAudioTimingsLinks {
  /**
   * The reader for the chapter and the URL link to that reader's
   * audio-timings file.
   */
  [reader: string]: string;
}

/**
 * A single reader's per-verse audio timings for one chapter, as returned by
 * a `*.audioTimings.json` file — the files linked to by
 * {@link TranslationBookChapterAudioTimingsLinks} and
 * {@link CompleteTranslationChapterAudioTimings}.
 */
export interface AudioTimings {
  /**
   * The ID of the translation the chapter belongs to.
   */
  translationId: string;

  /**
   * The ID of the book the chapter belongs to.
   */
  bookId: string;

  /**
   * The number of the chapter.
   */
  chapterNumber: number;

  /**
   * The reader these timings belong to.
   */
  reader: string;

  /**
   * The URL to this reader's audio file for the chapter.
   */
  audioLink: string;

  /**
   * The API link for the current chapter.
   */
  thisChapterLink: string;

  /**
   * The API link for the next chapter.
   * Null if this is the last chapter in the translation.
   */
  nextChapterLink: string | null;

  /**
   * The API link for the previous chapter.
   * Null if this is the first chapter in the translation.
   */
  previousChapterLink: string | null;

  /**
   * The link to this file itself.
   */
  thisChapterAudioTimingsLink: string;

  /**
   * The link to the next chapter's audio-timings file for this reader.
   * Null if this is the last chapter in the translation.
   */
  nextChapterAudioTimingsLink: string | null;

  /**
   * The link to the previous chapter's audio-timings file for this reader.
   * Null if this is the first chapter in the translation.
   */
  previousChapterAudioTimingsLink: string | null;

  /**
   * One cumulative timestamp (in seconds, from the start of the audio) per
   * verse, in verse order — the moment that verse's reading starts.
   */
  verses: number[];
}

/**
 * An entire translation — every book and every chapter — as returned by the
 * `api/{translation}/complete.json` endpoint.
 *
 * This is the shape used to download a translation for offline reading. It is
 * not the same shape as the per-chapter endpoint: chapters are nested inside
 * their book, and the cross-chapter navigation links (`nextChapterApiLink` and
 * friends) are absent because everything is already present in the one file.
 */
export interface CompleteTranslation {
  /**
   * The translation information.
   */
  translation: Translation;

  /**
   * Every book in the translation, in canonical order, with its chapters.
   */
  books: CompleteTranslationBook[];
}

export interface CompleteTranslationBook {
  /**
   * The ID of the book.
   */
  id: string;

  /**
   * The name that the translation provided for the book.
   */
  name: string;

  /**
   * The common name for the book.
   */
  commonName: string;

  /**
   * The title of the book, or null/undefined when the translation didn't
   * provide one.
   */
  title?: string | null;

  /**
   * The numerical order of the book in the translation.
   */
  order: number;

  /**
   * The number of chapters that the book contains.
   */
  numberOfChapters: number;

  /**
   * The number of verses that the book contains.
   */
  totalNumberOfVerses: number;

  /**
   * Whether the book is an apocryphal book.
   * Omitted if the book is canonical.
   */
  isApocryphal?: boolean;

  /**
   * Every chapter in the book, in order.
   */
  chapters: CompleteTranslationChapter[];
}

export interface CompleteTranslationChapter {
  /**
   * The number of verses that the chapter contains.
   */
  numberOfVerses: number;

  /**
   * The links to different audio versions for the chapter.
   */
  thisChapterAudioLinks: TranslationBookChapterAudioLinks;

  /**
   * Per-reader audio timings for the chapter. Unlike
   * {@link TranslationBookChapterAudioTimingsLinks}, the timing values are
   * inlined directly here rather than linked to a separate file — the
   * complete-translation download is meant to be self-contained for offline
   * use, so it isn't worth the extra round trip per chapter per reader.
   */
  thisChapterAudioTimings: CompleteTranslationChapterAudioTimings;

  /**
   * The information for the chapter.
   */
  chapter: ChapterData;
}

/**
 * Per-verse audio timings for a book chapter, keyed by reader, as returned by
 * the `complete.json` endpoint.
 */
export interface CompleteTranslationChapterAudioTimings {
  /**
   * The reader for the chapter, and one cumulative timestamp (in seconds,
   * from the start of that reader's audio) per verse, in verse order — the
   * moment that verse's reading starts.
   */
  [reader: string]: number[];
}

/**
 * Options for downloading an entire translation.
 */
export interface GetCompleteTranslationOptions {
  /**
   * The API endpoint to download from. Defaults to the API's own endpoint.
   */
  endpoint?: string;

  /**
   * Signal used to abort an in-flight download.
   */
  signal?: AbortSignal;

  /**
   * Called as bytes arrive. `totalBytes` is null when the server didn't report
   * a `Content-Length`.
   */
  onProgress?: (receivedBytes: number, totalBytes: number | null) => void;
}

export interface AvailableCommentaries {
  /**
   * The list of commentaries.
   */
  commentaries: Commentary[];
}

export interface Commentary {
  /**
   * The ID of the commentary.
   */
  id: string;

  /**
   * The name of the commentary.
   */
  name: string;

  /**
   * The website for the commentary.
   */
  website: string;

  /**
   * The URL that the license for the commentary can be found.
   */
  licenseUrl: string;

  /**
   * The english name for the commentary.
   */
  englishName: string;

  /**
   * The ISO 639 3-letter language tag that the translation is primarily in.
   */
  language: string;

  /**
   * The direction that the language is written in.
   * "ltr" indicates that the text is written from the left side of the page to the right.
   * "rtl" indicates that the text is written from the right side of the page to the left.
   */
  textDirection: "ltr" | "rtl";

  /**
   * The API link for the list of available books for this translation.
   */
  listOfBooksApiLink: string;

  /**
   * The available list of formats.
   */
  availableFormats: ("json" | "usfm")[];

  /**
   * The number of books that are contained in this commentary.
   *
   * Complete commentaries should have the same number of books as the Bible (66).
   */
  numberOfBooks: number;

  /**
   * The total number of chapters that are contained in this translation.
   *
   * Complete commentaries should have the same number of chapters as the Bible (1,189).
   */
  totalNumberOfChapters: number;

  /**
   * The total number of verses that are contained in this commentary.
   *
   * Complete commentaries should have the same number of verses as the Bible (around 31,102 - some commentaries exclude verses based on the aparent likelyhood of existing in the original source texts).
   */
  totalNumberOfVerses: number;

  /**
   * Gets the name of the language that the commentary is in.
   * Null or undefined if the name of the language is not known.
   */
  languageName?: string;

  /**
   * Gets the name of the language in English.
   * Null or undefined if the language doesn't have an english name.
   */
  languageEnglishName?: string;
}

export interface CommentaryBooks {
  /**
   * The commentary information for the books.
   */
  commentary: Commentary;

  /**
   * The list of books that are available for the commentary.
   */
  books: CommentaryBook[];
}

export interface CommentaryBook {
  /**
   * The ID of the book.
   * Matches the ID of the corresponding book in the Bible (GEN, EXO, etc.).
   */
  id: string;

  /**
   * The name that the commentary provided for the book.
   */
  name: string;

  /**
   * The common name for the book.
   */
  commonName: string;

  /**
   * The commentary's introduction for the book.
   * Omitted if the commentary doesn't have an introduction for the book.
   */
  introduction?: string;

  /**
   * The order of the book in the Bible.
   */
  order: number;

  /**
   * The number of the first chapter in the book.
   *
   * Null if the comentary book has no chapters.
   */
  firstChapterNumber: number | null;

  /**
   * The link to the first chapter of the book.
   *
   * Null if the comentary book has no chapters.
   */
  firstChapterApiLink: string | null;

  /**
   * The number of the last chapter in the book.
   *
   * Null if the comentary book has no chapters.
   */
  lastChapterNumber: number | null;

  /**
   * The link to the last chapter of the book.
   *
   * Null if the comentary book has no chapters.
   */
  lastChapterApiLink: string | null;

  /**
   * The number of chapters that the book contains.
   */
  numberOfChapters: number;

  /**
   * The number of verses that the book contains.
   */
  totalNumberOfVerses: number;
}

export interface CommentaryBookChapter {
  /**
   * The commentary information for the book chapter.
   */
  commentary: Commentary;

  /**
   * The book information for the book chapter.
   */
  book: CommentaryBook;

  /**
   * The link to this chapter.
   */
  thisChapterLink: string;

  /**
   * The link to the next chapter.
   * Null if this is the last chapter in the commentary.
   */
  nextChapterApiLink: string | null;

  /**
   * The link to the previous chapter.
   * Null if this is the first chapter in the commentary.
   */
  previousChapterApiLink: string | null;

  /**
   * The number of verses that the chapter contains.
   */
  numberOfVerses: number;

  /**
   * The information for the chapter.
   */
  chapter: CommentaryChapterData;
}

export interface CommentaryChapterData {
  /**
   * The number of the chapter.
   */
  number: number;

  /**
   * The introduction that the commentary provided to the chapter.
   * Not all commentaries provide an introduction to a chapter.
   */
  introduction?: string;

  /**
   * The content of the chapter.
   * This is the same type from the "Get a Chapter from a Translation" endpoint.
   */
  content: ChapterVerse[];
}

export interface CommentaryProfiles {
  /**
   * The commentary information for the books.
   */
  commentary: Commentary;

  /**
   * The list of profiles that are available for the commentary.
   */
  profiles: CommentaryProfile[];
}

interface VerseRef {
  /**
   * The ID of the book that is being referenced.
   */
  book: string;

  /**
   * The chapter being referenced.
   */
  chapter: number;

  /**
   * The verse being referenced.
   */
  verse: number;

  /**
   * The chapter that the reference ends at.
   * If omitted, then reference does not span multiple chapters.
   */
  endChapter?: number;

  /**
   * The verse that the reference ends at.
   * If omitted, then the reference does not span multiple verses.
   */
  endVerse?: number;
}

export interface CommentaryProfile {
  /**
   * The ID of the profile.
   */
  id: string;

  /**
   * The subject of the profile.
   */
  subject: string;

  /**
   * The Bible reference that the profile is associated with.
   */
  reference: VerseRef | null;

  /**
   * The link to this profile.
   */
  thisProfileLink: string;

  /**
   * The link to the chapter that this profile references in the commentary.
   */
  referenceChapterLink: string | null;
}

export interface CommentaryProfileContent {
  /**
   * The commentary information for the profile.
   */
  commentary: Commentary;

  /**
   * The information about the profile.
   */
  profile: CommentaryProfile;

  /**
   * The content of the profile.
   */
  content: string[];
}

export interface AvailableDatasets {
  /**
   * The list of datasets.
   */
  datasets: Dataset[];
}

export interface Dataset {
  /**
   * The ID of the dataset.
   */
  id: string;

  /**
   * The name of the dataset.
   */
  name: string;

  /**
   * The website for the dataset.
   */
  website: string;

  /**
   * The URL that the license for the dataset can be found.
   */
  licenseUrl: string;

  /**
   * The english name for the dataset.
   */
  englishName: string;

  /**
   * The ISO 639 3-letter language tag that the dataset is primarily in.
   */
  language: string;

  /**
   * The direction that the language is written in.
   * "ltr" indicates that the text is written from the left side of the page to the right.
   * "rtl" indicates that the text is written from the right side of the page to the left.
   */
  textDirection: "ltr" | "rtl";

  /**
   * The API link for the list of available books for this dataset.
   */
  listOfBooksApiLink: string;

  /**
   * The available list of formats.
   */
  availableFormats: ("json" | "usfm")[];

  /**
   * The number of books that are contained in this dataset.
   */
  numberOfBooks: number;

  /**
   * The total number of chapters that are contained in this dataset.
   */
  totalNumberOfChapters: number;

  /**
   * The total number of verses that are contained in this dataset.
   */
  totalNumberOfVerses: number;

  /**
   * The total number of cross references that are contained in this dataset.
   */
  totalNumberOfReferences: number;

  /**
   * Gets the name of the language that the dataset is in.
   * Null or undefined if the name of the language is not known.
   */
  languageName?: string;

  /**
   * Gets the name of the language in English.
   * Null or undefined if the language doesn't have an english name.
   */
  languageEnglishName?: string;

  /**
   * The API link for the index of every lexicon entry in this dataset.
   * Only present on lexicon datasets, such as "stepbible-lexicon". The index
   * is large (about 2 MB), so look entries up one at a time with
   * `getDatasetLexiconEntry` instead of downloading it.
   */
  listOfLexiconApiLink?: string;

  /**
   * The number of lexicon entries in this dataset. Only present on lexicon
   * datasets.
   */
  totalNumberOfLexicon?: number;

  /**
   * The number of original-language words in this dataset. Only present on
   * interlinear datasets, such as "bsb-interlinear".
   */
  totalNumberOfWords?: number;
}

export interface DatasetBooks {
  /**
   * The dataset information for the books.
   */
  dataset: Dataset;

  /**
   * The list of books that are available for the dataset.
   */
  books: DatasetBook[];
}

export interface DatasetBook {
  /**
   * The ID of the book.
   * Matches the ID of the corresponding book in the Bible (GEN, EXO, etc.).
   */
  id: string;

  /**
   * The order of the book in the Bible.
   */
  order: number;

  /**
   * The number of the first chapter in the book.
   */
  firstChapterNumber: number;

  /**
   * The link to the first chapter of the book.
   */
  firstChapterApiLink: string | null;

  /**
   * The number of the last chapter in the book.
   */
  lastChapterNumber: number | null;

  /**
   * The link to the last chapter of the book.
   */
  lastChapterApiLink: string | null;

  /**
   * The number of chapters that the book contains.
   */
  numberOfChapters: number;

  /**
   * The number of verses that the book contains.
   */
  totalNumberOfVerses: number;

  /**
   * The total number of cross references that this book contains.
   */
  totalNumberOfReferences: number;
}

export interface DatasetBookChapter<TVerse = DatasetVerse> {
  /**
   * The dataset information for the book chapter.
   */
  dataset: Dataset;

  /**
   * The book information for the book chapter.
   */
  book: DatasetBook;

  /**
   * The link to this chapter.
   */
  thisChapterLink: string;

  /**
   * The link to the next chapter.
   * Null if this is the last chapter in the dataset.
   */
  nextChapterApiLink: string | null;

  /**
   * The link to the previous chapter.
   * Null if this is the first chapter in the dataset.
   */
  previousChapterApiLink: string | null;

  /**
   * The number of verses that the chapter contains.
   */
  numberOfVerses: number;

  /**
   * The information for the chapter.
   */
  chapter: DatasetChapterData<TVerse>;
}

export interface DatasetChapterData<TVerse = DatasetVerse> {
  /**
   * The number of the chapter.
   */
  number: number;

  /**
   * The content of the chapter.
   */
  content: TVerse[];
}

/** A verse of a cross-reference dataset, such as "open-cross-ref". */
export interface DatasetVerse {
  /**
   * The number of the verse.
   */
  verse: number;

  /**
   * The cross-references for the verse.
   *
   * Sorted by score, descending.
   */
  references: DatasetReference[];
}

export interface DatasetReference {
  /**
   * The ID of the book that is being referenced.
   */
  book: string;

  /**
   * The chapter number.
   */
  chapter: number;

  /**
   * The verse number.
   * If `endVerse` is present, then this is the verse that the reference starts at.
   */
  verse: number;

  /**
   * The verse that the reference ends at.
   */
  endVerse?: number;

  /**
   * The relevence score for the reference.
   */
  score?: number;
}

/** The original languages the interlinear and lexicon datasets cover. */
export type OriginalLanguage = "hebrew" | "aramaic" | "greek";

/** One original-language word of an interlinear verse. */
export interface InterlinearWord {
  /** The word's position in the original-language verse, starting at 1. */
  pos: number;

  /** The word's position in the Berean Standard Bible's English word order. */
  bsbPos: number;

  language: OriginalLanguage;

  /** The word in the original script, with vowel points and accents. */
  text: string;

  transliteration: string;

  /** The short grammar code, such as "N-NMS". */
  parsing: string;

  /** The grammar spelled out, such as "Noun - Nominative Masculine Singular". */
  parsingFull: string;

  /**
   * The word's Strong's number, such as "G3056". Null for words the data
   * doesn't tag, such as some Hebrew pronominal suffixes.
   */
  strongs?: string | null;

  /**
   * The English gloss. Null when the BSB doesn't translate the word on its
   * own, such as the Hebrew direct object marker.
   */
  gloss: string | null;
}

/** A verse of an interlinear dataset, such as "bsb-interlinear". */
export interface InterlinearVerse {
  /** The number of the verse. */
  verse: number;

  /** The verse's words, in original-language order. */
  words: InterlinearWord[];
}

/** A chapter of an interlinear dataset. */
export type InterlinearBookChapter = DatasetBookChapter<InterlinearVerse>;

/**
 * The verse shape of each dataset whose verses aren't cross-references, keyed
 * by dataset ID. `getDatasetBookChapter` reads this, so a chapter's type
 * follows the dataset asked for.
 */
export interface DatasetVerseTypes {
  "bsb-interlinear": InterlinearVerse;
}

/** The verse shape of dataset `D`: cross-references unless listed in {@link DatasetVerseTypes}. */
export type DatasetVerseFor<D extends string> =
  D extends keyof DatasetVerseTypes ? DatasetVerseTypes[D] : DatasetVerse;

/**
 * One sense of a lexicon entry. A Strong's number can cover several senses,
 * each with its own extended ID: H0430 is split into H0430G ("God"),
 * H0430H and H0430I.
 */
export interface LexiconSense {
  /** The extended Strong's ID, such as "H0430G", or the plain one when the entry has a single sense. */
  id: string;

  language: OriginalLanguage;

  /** The dictionary form of the word, in the original script. */
  lemma: string;

  transliteration: string;

  /** The part-of-speech code, such as "N-M". */
  partOfSpeech: string;

  /** A short English gloss. */
  gloss: string;

  /**
   * The definition as plain text. Paragraphs are separated by blank lines, and
   * outline headings start with "__" (such as "__I." or "__1.").
   */
  definition: string;
}

export interface LexiconEntry {
  /** The plain Strong's number, such as "H0430". */
  id: string;

  language: OriginalLanguage;

  /** Every sense of the entry, in the lexicon's order. */
  senses: LexiconSense[];
}

/** Maps to the `/api/d/:datasetId/lexicon/:id.json` endpoint. */
export interface DatasetLexiconEntry {
  /** The dataset information for the entry. */
  dataset: Dataset;

  entry: LexiconEntry;

  /** The link to this entry. */
  thisLexiconEntryApiLink: string;
}

/**
 * Every verse in a dataset whose verses have categories, such as
 * "verse-of-the-day". Maps to the `/api/d/:datasetId/verses.json` endpoint.
 */
export interface DatasetVerses {
  /**
   * The dataset information for the verses.
   */
  dataset: Dataset;

  /**
   * Every verse (or short passage) in the dataset, with its categories, in canonical order.
   */
  verses: DatasetCategorizedVerse[];

  /**
   * The holidays that have their own verses. On a holiday, the verse of the
   * day is one of the verses in the holiday's category, and those verses
   * aren't used on other days. Omitted if the dataset has no holidays.
   */
  holidays?: DatasetVersesHoliday[];
}

export interface DatasetCategorizedVerse {
  /**
   * The USFM ID of the book. e.g. "JHN"
   */
  book: string;

  /**
   * The chapter number.
   */
  chapter: number;

  /**
   * The verse number. If `endVerse` is present, then this is the verse that the passage starts at.
   */
  verse: number;

  /**
   * The verse that the passage ends at. Omitted if the entry is a single verse.
   */
  endVerse?: number;

  /**
   * The IDs of the categories that the verse belongs to, most relevant first.
   */
  categories: string[];

  /**
   * The first year that the verse can be the verse of the day. Omitted if the verse has always been in the list.
   */
  addedIn?: number;

  /**
   * The first year that the verse can no longer be the verse of the day. Omitted if the verse hasn't been removed.
   */
  removedIn?: number;
}

/**
 * A holiday that has its own verses. It either falls on the same `month` and
 * `day` every year, or lists its `dates`.
 */
export interface DatasetVersesHoliday {
  /**
   * The ID of the holiday's category, such as "christmas".
   */
  id: string;

  /**
   * The English name of the holiday, such as "Christmas".
   */
  name: string;

  /**
   * The month of a holiday that falls on the same date every year (1 for January).
   */
  month?: number;

  /**
   * The day of the month of a holiday that falls on the same date every year.
   */
  day?: number;

  /**
   * The dates (`YYYY-MM-DD`) of a holiday whose date changes every year, such as Resurrection Sunday.
   */
  dates?: string[];
}

export const FREE_USE_BIBLE_API_ENDPOINT = "https://bible.helloao.org/";
const PRIVATE_API_ENDPOINT = "https://vmfnri.helloao.org/";

/**
 * Translations only the private API serves. A Custom Branding's own domain
 * reads from the Free Use Bible API, so these can't be shown there. Neither
 * API marks them (plenty of free translations carry a license notice too), so
 * the list is kept by hand: compare the two `available_translations.json`
 * catalogs when a translation is added to the private API.
 */
const PRIVATE_ONLY_TRANSLATION_IDS: ReadonlySet<string> = new Set([
  "AMP",
  "NASB2020",
  "NASB95",
  "NBLA",
]);

/** Whether a translation is missing on a Custom Branding's own domain. */
export function isUnavailableOnCustomDomain(translationId: string): boolean {
  return PRIVATE_ONLY_TRANSLATION_IDS.has(translationId);
}

/**
 * Where Bible text comes from. A Custom Branding's own domain always uses the
 * Free Use Bible API, which answers any site; the private API only answers
 * Seed Bible's own.
 */
export function getDefaultAPIEndpoint(
  url: URL,
  options: { onCustomDomain?: boolean } = {}
): string {
  return options.onCustomDomain || url.searchParams.has("useFreeBibleAPI")
    ? FREE_USE_BIBLE_API_ENDPOINT
    : PRIVATE_API_ENDPOINT;
}

/** The conventional path to a translation's complete-download file. */
function completeTranslationPath(translationId: string): string {
  return `api/${encodeURIComponent(translationId)}/complete.json`;
}

/**
 * The path to one chapter. Shared by the fetch and the synchronous peek so
 * they cannot end up keyed differently in the response cache.
 */
function chapterPath(
  translation: string,
  book: string,
  chapter: number | string
): string {
  return `api/${encodeURIComponent(translation)}/${encodeURIComponent(
    book
  )}/${encodeURIComponent(String(chapter))}.json`;
}

/**
 * Options accepted by every `FreeUseBibleAPI` request method. `signal` lets a
 * caller cancel its own in-flight request (e.g. when the user navigates
 * again before a previous request resolved). See `_getJson` for how this
 * interacts with the shared response cache.
 */
export interface ApiRequestOptions {
  signal?: AbortSignal;
  refresh?: boolean;
  /**
   * Pass false for a bulk read (a whole dataset downloaded for offline use)
   * whose responses shouldn't stay in this client's memory for the session.
   * Such a request isn't shared with other callers asking at the same time.
   */
  keepInMemory?: boolean;
}

/** A cache of in-flight or settled promises keyed by string. */
export interface PromiseCache<V> {
  get(key: string): Promise<V> | undefined;
  set(key: string, promise: Promise<V>): void;
  delete(key: string): void;
}

/**
 * Optional process-wide cache of request promises keyed by full URL, shared
 * between `FreeUseBibleAPI` instances. Only the SSR host supplies one (see
 * `standalone/ssrApiResponseCache.ts`): each render builds a fresh API
 * instance, so without it every render refetches the same chapter.
 */
export type ApiResponseCache = PromiseCache<unknown>;

/**
 * Hard ceiling on a fetch that lives in a shared cache. Subscribers with no
 * `signal` can never cancel a request, so without this a request that never
 * answers would stay cached (and be adopted by every later render) until the
 * socket's own much longer timeout. Just above the SSR chapter deadline (5 s),
 * after which no render is still waiting for the result.
 */
const SHARED_FETCH_TIMEOUT_MS = 6000;

/**
 * Ceiling on a request made with `keepInMemory: false`. Those are a bulk
 * download's, which waits on every one of them, so one that never answers
 * would hang it for the rest of the session. Longer than the shared ceiling
 * because nobody is waiting on a render, and a download runs many requests
 * side by side, so on a slow connection each one gets a thin share of it.
 */
export const BULK_FETCH_TIMEOUT_MS = 30_000;

/**
 * Bookkeeping for one in-flight request, shared by every caller of it —
 * across API instances when a shared cache is in use. Looked up by the
 * request's own promise so it travels with the promise through the cache.
 */
interface PendingRequest {
  /** Owns the actual `fetch()` call — never a caller's own signal. */
  controller: AbortController;
  /**
   * Number of callers still relying on this request, including ones that
   * passed no `signal` (and so can never voluntarily walk away — their
   * presence permanently keeps this above zero until the request settles
   * naturally). Only reaches zero once every caller who *could* cancel has
   * done so, at which point the real request is safe to cancel too.
   */
  subscriberCount: number;
  settled: boolean;
  /** Drops the request from whichever caches still point at it. */
  evict: () => void;
}

const pendingRequests = new WeakMap<Promise<unknown>, PendingRequest>();

/**
 * The API answered, but not with data. `status` lets a caller tell a file
 * that doesn't exist (404, such as a book a dataset doesn't cover) from a
 * server failure worth retrying.
 */
export class ApiRequestError extends Error {
  constructor(
    readonly url: string,
    readonly status: number,
    readonly statusText: string
  ) {
    super(`Failed request to ${url}. Status: ${status} ${statusText}`);
    this.name = "ApiRequestError";
  }
}

/**
 * Whether the API answered "no such file". For a dataset read that covers a
 * 404 the app remembered on the device as well as a live one.
 */
export function isNotFoundError(error: unknown): error is ApiRequestError {
  return error instanceof ApiRequestError && error.status === 404;
}

export class FreeUseBibleAPI {
  endpoint: string;
  private _responseCache = new Map<string, Promise<unknown>>();
  /**
   * Successfully resolved responses, keyed the same as `_responseCache`. Kept
   * separate from that cache of promises because a promise can't be read back
   * out synchronously — this is what `snapshotResponseCache` hands the SSR
   * render for embedding in the page.
   */
  private _resolvedResponses = new Map<string, unknown>();

  private _sharedCache?: ApiResponseCache;

  constructor(endpoint: string, sharedCache?: ApiResponseCache) {
    this.endpoint = endpoint;
    this._sharedCache = sharedCache;
  }

  /**
   * Snapshot of every response fetched (and resolved) so far, keyed by full
   * request URL. The SSR render embeds this in the page so the client's own
   * `FreeUseBibleAPI` — a separate instance with an empty cache — can seed
   * itself via `seedResponseCache` instead of re-fetching data the response
   * already contains.
   */
  snapshotResponseCache(): Record<string, unknown> {
    return Object.fromEntries(this._resolvedResponses);
  }

  /**
   * Pre-populates the response cache from a snapshot produced by
   * `snapshotResponseCache`, so a later request for one of these URLs
   * resolves immediately instead of hitting the network. Never overwrites a
   * URL this instance already has an answer (or in-flight request) for.
   */
  seedResponseCache(responses: Record<string, unknown>): void {
    for (const [url, value] of Object.entries(responses)) {
      if (this._responseCache.has(url)) {
        continue;
      }
      this._responseCache.set(url, Promise.resolve(value));
      this._resolvedResponses.set(url, value);
    }
  }

  /**
   * Gets the translations the API offers.
   *
   * @param endpoint The endpoint to read from. Defaults to this API's endpoint.
   * @param options Pass `refresh: true` to discard the cached response and hit
   * the network again. Needed when the caller cares about values that change
   * over time — notably each translation's `sha256`, which is how a downloaded
   * copy is found to be out of date.
   */
  async getAvailableTranslations(
    endpoint?: string,
    options?: ApiRequestOptions
  ): Promise<AvailableTranslations> {
    return this._getJson<AvailableTranslations>(
      "api/available_translations.json",
      endpoint,
      options
    );
  }

  async getTranslationBooks(
    translation: string,
    endpoint?: string,
    options?: ApiRequestOptions
  ): Promise<TranslationBooks> {
    const encodedTranslation = encodeURIComponent(translation);
    return this._getJson<TranslationBooks>(
      `api/${encodedTranslation}/books.json`,
      endpoint,
      options
    );
  }

  async getTranslationBookChapter(
    translation: string,
    book: string,
    chapter: number | string,
    endpoint?: string,
    options?: ApiRequestOptions
  ): Promise<TranslationBookChapter> {
    return this._getJson<TranslationBookChapter>(
      chapterPath(translation, book, chapter),
      endpoint,
      options
    );
  }

  /**
   * The chapter as already fetched, or undefined when it has not been — read
   * synchronously, so a caller can use what is in hand without waiting.
   *
   * `_resolvedResponses` exists precisely because the promise cache cannot be
   * read back out synchronously. A request still in flight reads as undefined
   * here: this reports what is *available*, not what is coming.
   */
  getCachedTranslationBookChapter(
    translation: string,
    book: string,
    chapter: number | string,
    endpoint?: string
  ): TranslationBookChapter | undefined {
    const url = this._buildUrl(
      chapterPath(translation, book, chapter),
      endpoint
    );
    return this._resolvedResponses.get(url) as
      | TranslationBookChapter
      | undefined;
  }

  /**
   * Downloads an entire translation in one request.
   *
   * Unlike the other methods this deliberately skips the response cache — the
   * payload is several megabytes, so holding it forever would be a large,
   * permanent memory cost for something the caller immediately writes to disk.
   *
   * @param translation The translation to download. Passing the full
   * {@link Translation} uses the API-provided `completeTranslationApiLink`;
   * passing just an ID falls back to the conventional path.
   * @param options Endpoint override, abort signal, and progress callback.
   */
  async getCompleteTranslation(
    translation: string | Translation,
    options?: GetCompleteTranslationOptions
  ): Promise<CompleteTranslation> {
    const path =
      typeof translation === "string"
        ? completeTranslationPath(translation)
        : (translation.completeTranslationApiLink ??
          completeTranslationPath(translation.id));
    const url = this._buildUrl(path, options?.endpoint);

    const response = await fetch(url, { signal: options?.signal });
    if (response.status < 200 || response.status >= 300) {
      throw new Error(
        `Failed request to ${url}. Status: ${response.status} ${response.statusText}`
      );
    }

    const onProgress = options?.onProgress;
    const body = response.body;
    if (!onProgress || !body) {
      return (await response.json()) as CompleteTranslation;
    }

    // `Content-Length` counts the bytes on the wire, which for a compressed
    // response is fewer than the bytes the reader hands back. Callers therefore
    // treat the total as an estimate and clamp their own progress display.
    const contentLength = Number(response.headers.get("content-length"));
    const totalBytes =
      Number.isFinite(contentLength) && contentLength > 0
        ? contentLength
        : null;

    // Each chunk is decoded as it arrives and then dropped, rather than keeping
    // every chunk and joining them into one big buffer at the end. A complete
    // translation is several megabytes, and this feature is aimed at low-end
    // phones on poor connections — the buffer-then-decode version held the raw
    // bytes, the merged copy, and the decoded text all at once, roughly four
    // times the payload at peak, which is enough to run a cheap device out of
    // memory. `stream: true` is what makes per-chunk decoding safe: it holds back
    // a partial character split across a chunk boundary instead of corrupting it.
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let text = "";
    let receivedBytes = 0;

    onProgress(0, totalBytes);
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (value) {
        text += decoder.decode(value, { stream: true });
        receivedBytes += value.byteLength;
        onProgress(receivedBytes, totalBytes);
      }
    }
    text += decoder.decode();

    return JSON.parse(text) as CompleteTranslation;
  }

  async getNextChapter(
    chapter: TranslationBookChapter,
    endpoint?: string,
    options?: ApiRequestOptions
  ): Promise<TranslationBookChapter | null> {
    if (!chapter.nextChapterApiLink) {
      return null;
    }
    return this._getJson<TranslationBookChapter>(
      chapter.nextChapterApiLink,
      endpoint,
      options
    );
  }

  async getPreviousChapter(
    chapter: TranslationBookChapter,
    endpoint?: string,
    options?: ApiRequestOptions
  ): Promise<TranslationBookChapter | null> {
    if (!chapter.previousChapterApiLink) {
      return null;
    }
    return this._getJson<TranslationBookChapter>(
      chapter.previousChapterApiLink,
      endpoint,
      options
    );
  }

  /**
   * Fetches a single reader's per-verse audio timings for a chapter.
   *
   * @param link A URL from a chapter's `thisChapterAudioTimings` (or
   * `nextChapterAudioTimings`/`previousChapterAudioTimings`) map — e.g.
   * `/api/AAB/GEN/1.david.audioTimings.json`. Relative links are resolved
   * against `endpoint` the same way every other request path is.
   * @param endpoint The endpoint to read from. Defaults to this API's endpoint.
   */
  async getAudioTimings(
    link: string,
    endpoint?: string,
    options?: ApiRequestOptions
  ): Promise<AudioTimings> {
    return this._getJson<AudioTimings>(link, endpoint, options);
  }

  /** Gets the commentaries the API offers. */
  async getAvailableCommentaries(
    endpoint?: string,
    options?: ApiRequestOptions
  ): Promise<AvailableCommentaries> {
    return this._getJson<AvailableCommentaries>(
      "api/available_commentaries.json",
      endpoint,
      options
    );
  }

  async getCommentaryBooks(
    commentary: string,
    endpoint?: string,
    options?: ApiRequestOptions
  ): Promise<CommentaryBooks> {
    return this._getJson<CommentaryBooks>(
      `api/c/${encodeURIComponent(commentary)}/books.json`,
      endpoint,
      options
    );
  }

  async getCommentaryBookChapter(
    commentary: string,
    book: string,
    chapter: number | string,
    endpoint?: string,
    options?: ApiRequestOptions
  ): Promise<CommentaryBookChapter> {
    return this._getJson<CommentaryBookChapter>(
      `api/c/${encodeURIComponent(commentary)}/${encodeURIComponent(
        book
      )}/${encodeURIComponent(String(chapter))}.json`,
      endpoint,
      options
    );
  }

  /** The commentary's articles about people, places and topics. */
  async getCommentaryProfiles(
    commentary: string,
    endpoint?: string,
    options?: ApiRequestOptions
  ): Promise<CommentaryProfiles> {
    return this._getJson<CommentaryProfiles>(
      `api/c/${encodeURIComponent(commentary)}/profiles.json`,
      endpoint,
      options
    );
  }

  async getCommentaryProfile(
    commentary: string,
    profile: string,
    endpoint?: string,
    options?: ApiRequestOptions
  ): Promise<CommentaryProfileContent> {
    return this._getJson<CommentaryProfileContent>(
      `api/c/${encodeURIComponent(commentary)}/profiles/${encodeURIComponent(
        profile
      )}.json`,
      endpoint,
      options
    );
  }

  /** Gets the datasets (such as cross-references) the API offers. */
  async getAvailableDatasets(
    endpoint?: string,
    options?: ApiRequestOptions
  ): Promise<AvailableDatasets> {
    return this._getJson<AvailableDatasets>(
      "api/available_datasets.json",
      endpoint,
      options
    );
  }

  async getDatasetBooks(
    dataset: string,
    endpoint?: string,
    options?: ApiRequestOptions
  ): Promise<DatasetBooks> {
    return this._getJson<DatasetBooks>(
      `api/d/${encodeURIComponent(dataset)}/books.json`,
      endpoint,
      options
    );
  }

  /**
   * Gets one chapter of a dataset. The verses' shape depends on the dataset:
   * cross-references for most, original-language words for
   * "bsb-interlinear" (see {@link DatasetVerseTypes}).
   */
  async getDatasetBookChapter<D extends string>(
    dataset: D,
    book: string,
    chapter: number | string,
    endpoint?: string,
    options?: ApiRequestOptions
  ): Promise<DatasetBookChapter<DatasetVerseFor<D>>> {
    return this._getJson<DatasetBookChapter<DatasetVerseFor<D>>>(
      `api/d/${encodeURIComponent(dataset)}/${encodeURIComponent(
        book
      )}/${encodeURIComponent(String(chapter))}.json`,
      endpoint,
      options
    );
  }

  /**
   * Gets one entry of a lexicon dataset, such as "stepbible-lexicon".
   *
   * @param id The plain Strong's number, such as "H0430". Extended IDs
   * ("H0430G") name a sense within an entry, not an entry, so strip the suffix
   * first.
   */
  async getDatasetLexiconEntry(
    dataset: string,
    id: string,
    endpoint?: string,
    options?: ApiRequestOptions
  ): Promise<DatasetLexiconEntry> {
    return this._getJson<DatasetLexiconEntry>(
      `api/d/${encodeURIComponent(dataset)}/lexicon/${encodeURIComponent(
        id
      )}.json`,
      endpoint,
      options
    );
  }

  /**
   * Gets any JSON file of a dataset by its path, as a dataset's own links give
   * it ("/api/d/theographic/people/aaron_1.json"), or by full URL for a file
   * it points to on another site.
   */
  async getDatasetFile<T>(
    path: string,
    endpoint?: string,
    options?: ApiRequestOptions
  ): Promise<T> {
    return this._getJson<T>(path, endpoint, options);
  }

  /**
   * Gets every verse in a dataset whose verses have categories, such as
   * "verse-of-the-day".
   */
  async getDatasetVerses(
    dataset: string,
    endpoint?: string,
    options?: ApiRequestOptions
  ): Promise<DatasetVerses> {
    const encodedDataset = encodeURIComponent(dataset);
    return this._getJson<DatasetVerses>(
      `api/d/${encodedDataset}/verses.json`,
      endpoint,
      options
    );
  }

  /**
   * Gets the verse of the day for a date from the "verse-of-the-day" dataset.
   * The same date always gives the same verse. See {@link pickVerseOfTheDay}
   * for how the verse is picked.
   *
   * @param date A `YYYY-MM-DD` string, or a `Date` (its local calendar date is
   * used). Defaults to today.
   * @param options A `seed` gives a different (but equally valid) order, and a
   * `category` only picks from that category. The dataset's own holidays are
   * used unless other `holidays` are given.
   * @returns The verse's reference and categories, or null if the dataset has
   * no verses to pick from.
   */
  async getVerseOfTheDay(
    date: Date | string = new Date(),
    options: PickVerseOfTheDayOptions & { dataset?: string } = {},
    endpoint?: string,
    requestOptions?: ApiRequestOptions
  ): Promise<DatasetCategorizedVerse | null> {
    const { dataset = "verse-of-the-day", ...pickOptions } = options;
    const verses = await this.getDatasetVerses(
      dataset,
      endpoint,
      requestOptions
    );
    return pickVerseOfTheDay(verses.verses, date, {
      holidays: verses.holidays,
      ...pickOptions,
    });
  }

  private _getJson<T>(
    path: string,
    endpoint?: string,
    options?: ApiRequestOptions
  ): Promise<T> {
    const url = this._buildUrl(path, endpoint);
    if (options?.refresh) {
      this._responseCache.delete(url);
      this._resolvedResponses.delete(url);
      this._sharedCache?.delete(url);
    }
    const existing = this._responseCache.get(url) as Promise<T> | undefined;
    if (existing) {
      return this._subscribeToRequest(url, existing, options?.signal);
    }

    if (options?.keepInMemory === false) {
      return this._fetchJsonOnce<T>(url, options.signal);
    }

    const shared = this._sharedCache?.get(url) as Promise<T> | undefined;
    if (shared) {
      // Adopt another render's request. Cached locally too so this instance
      // keeps answering from it if the shared entry is evicted mid-render.
      this._responseCache.set(url, shared);
      shared.then(
        (json) => {
          this._resolvedResponses.set(url, json);
        },
        () => {
          if (this._responseCache.get(url) === shared) {
            this._responseCache.delete(url);
          }
        }
      );
      return this._subscribeToRequest(url, shared, options?.signal);
    }

    // Own controller for the real fetch — deliberately never a caller's own
    // signal, so one caller aborting can't tear down the network request
    // other callers sharing this URL are still relying on. It's only
    // aborted once every subscriber has walked away (see
    // `_subscribeToRequest`).
    const controller = new AbortController();
    let timedOut = false;
    const timer = this._sharedCache
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, SHARED_FETCH_TIMEOUT_MS)
      : undefined;

    const request: Promise<T> = fetch(url, { signal: controller.signal })
      .then(async (response) => {
        if (response.status < 200 || response.status >= 300) {
          throw new ApiRequestError(url, response.status, response.statusText);
        }
        const json = await response.json();
        this._resolvedResponses.set(url, json);
        return json;
      })
      .catch((error) => {
        // Failures (including timeouts and aborts) must never be served to
        // later renders. A timeout is rethrown as a plain error so callers
        // don't mistake it for their own cancellation (an AbortError).
        pending.evict();
        throw timedOut
          ? new Error(
              `Request to ${url} timed out after ${SHARED_FETCH_TIMEOUT_MS} ms`
            )
          : error;
      })
      .finally(() => {
        clearTimeout(timer);
        pending.settled = true;
      });

    const pending: PendingRequest = {
      controller,
      subscriberCount: 0,
      settled: false,
      evict: () => {
        if (this._responseCache.get(url) === request) {
          this._responseCache.delete(url);
        }
        if (this._sharedCache?.get(url) === request) {
          this._sharedCache.delete(url);
        }
      },
    };
    pendingRequests.set(request, pending);
    this._responseCache.set(url, request);
    this._sharedCache?.set(url, request);
    return this._subscribeToRequest(url, request, options?.signal);
  }

  /**
   * Hands a caller its own view of a shared in-flight request. A caller with
   * no `signal` (or one requesting an already-settled response) just gets
   * the shared promise directly. A caller with a `signal` gets a wrapper
   * promise that rejects the moment *its own* signal aborts — without
   * affecting any other subscriber, in this instance or another — and, only
   * once every subscriber has done the same, aborts the real underlying
   * request. That holds whether or not the request is still in a cache.
   */
  private _subscribeToRequest<T>(
    url: string,
    sharedPromise: Promise<T>,
    signal?: AbortSignal
  ): Promise<T> {
    const subscription = pendingRequests.get(sharedPromise);
    if (!subscription || subscription.settled) {
      // Already settled — nothing left to subscribe to or cancel.
      return sharedPromise;
    }

    subscription.subscriberCount++;

    if (!signal) {
      return sharedPromise;
    }

    return new Promise<T>((resolve, reject) => {
      let settled = false;

      const onAbort = () => {
        if (settled) {
          return;
        }
        settled = true;
        subscription.subscriberCount--;
        if (subscription.subscriberCount <= 0) {
          // Reaching zero means every caller that *could* walk away has, so
          // nobody is waiting on this request any more and it is safe to
          // cancel. Evict first, synchronously: the rejection — and the
          // cache eviction that rides on it — only land a microtask later,
          // and a caller arriving in between would otherwise be handed this
          // doomed promise and inherit an abort it never asked for.
          // Reachable by navigating back to a chapter whose request was just
          // superseded.
          subscription.evict();
          // When the caller's signal was already aborted on arrival, nobody
          // has attached a handler to the shared promise yet, so its abort
          // rejection would surface as an unhandled error.
          sharedPromise.catch(() => {});
          subscription.controller.abort();
        }
        reject(this._abortError());
      };

      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });

      sharedPromise.then(
        (value) => {
          if (settled) {
            return;
          }
          settled = true;
          signal.removeEventListener("abort", onAbort);
          resolve(value);
        },
        (error) => {
          if (settled) {
            return;
          }
          settled = true;
          signal.removeEventListener("abort", onAbort);
          reject(error);
        }
      );
    });
  }

  private async _fetchJsonOnce<T>(
    url: string,
    signal?: AbortSignal
  ): Promise<T> {
    if (signal?.aborted) {
      throw this._abortError();
    }
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, BULK_FETCH_TIMEOUT_MS);
    const forwardAbort = () => controller.abort();
    signal?.addEventListener("abort", forwardAbort, { once: true });

    try {
      const response = await fetch(url, { signal: controller.signal });
      if (response.status < 200 || response.status >= 300) {
        throw new ApiRequestError(url, response.status, response.statusText);
      }
      return (await response.json()) as T;
    } catch (error) {
      // As on the shared path: a timeout is a plain error, so the caller
      // doesn't mistake it for its own cancellation.
      throw timedOut
        ? new Error(
            `Request to ${url} timed out after ${BULK_FETCH_TIMEOUT_MS} ms`
          )
        : error;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", forwardAbort);
    }
  }

  private _abortError(): DOMException {
    return new DOMException("The operation was aborted.", "AbortError");
  }

  private _buildUrl(path: string, endpoint?: string): string {
    if (/^https?:\/\//i.test(path)) {
      return path;
    }

    const baseEndpoint = endpoint ?? this.endpoint;
    return new URL(path, baseEndpoint).href;
    // // const base = baseEndpoint.endsWith("/")
    // //   ? baseEndpoint.slice(0, -1)
    // //   : baseEndpoint;
    // // const normalizedPath = path.startsWith("/") ? path : `/${path}`;
    // return `${base}${normalizedPath}`;
  }
}
