// Helpers for talking to the Free Use Bible API.
import * as z from "zod/v4";
import {
  findClosestBookId,
  scanVerseReferencesInText,
} from "../../../packages/seed-bible/seed-bible/managers/BibleDataManager";
import {
  contentBookName,
  formatContentReference,
} from "../../../packages/seed-bible/seed-bible/managers/customContent/passages";
import { getBookChapterCount } from "../../../packages/seed-bible/seed-bible/managers/bookChapterVerseCounts";
import type { TranslationBook } from "../../../packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";
import {
  bookHasChapter,
  matchTypedBookName,
  parseVerseListCandidates,
  splitTypedVerseReference,
} from "../../../packages/seed-bible/seed-bible/managers/parseVerseReference";
import {
  DEFAULT_TRANSLATIONS_BY_LANGUAGE,
  FALLBACK_TRANSLATION,
  UI_TO_BIBLE_LANGUAGE_CODES,
  bibleLanguageToUiLocale,
  getNearestBibleTranslationForUiLanguage,
} from "../../../packages/seed-bible/seed-bible/managers/defaultTranslation";
import { LANG_META } from "../../../packages/seed-bible/seed-bible/i18n/languageMeta";

export const DEFAULT_BIBLE_API_BASE = "https://bible.helloao.org/api";

/** Seed Bible's English default, used when no language is given. */
export const DEFAULT_TRANSLATION = FALLBACK_TRANSLATION.id;

// Map user-friendly mentions to API translation IDs
const TRANSLATION_ALIASES: Record<string, string> = {
  AAB: "AAB",
  BSB: "BSB",
  WEB: "ENGWEBP",
  ENGWEBP: "ENGWEBP",
  WLC: "heb_wlc",
  HEB_WLC: "heb_wlc",
  HEBREW: "heb_wlc",
  SBL: "grc_sbl",
  GRC_SBL: "grc_sbl",
  GREEK: "grc_sbl",
};

// Licensed translations Seed Bible offers that aren't in the Free Use Bible
// API, so their text can't be read here, but links can open them.
const LINK_ONLY_TRANSLATIONS = ["NASB95", "NASB2020", "AMP"];

/** The id of a licensed translation, if the name is one, as Seed Bible writes it. */
export function linkOnlyTranslation(name: string): string | undefined {
  const wanted = name.trim().toUpperCase();
  return LINK_ONLY_TRANSLATIONS.find((id) => id === wanted);
}

// A translation named as a word of its own, so "Hebrews" isn't the Hebrew
// Old Testament and "website" isn't the WEB. A leading "in" goes with it
// ("John 1:1 in Greek"), and so do brackets around it ("Jude 3 (WEB)").
const TRANSLATION_NAMES = [
  ...Object.keys(TRANSLATION_ALIASES),
  ...LINK_ONLY_TRANSLATIONS,
].join("|");
const TRANSLATION_NAME_RE = new RegExp(
  `[([]\\s*(?:in\\s+)?(${TRANSLATION_NAMES})\\s*[)\\]]|(?:\\bin\\s+)?\\b(${TRANSLATION_NAMES})\\b`,
  "gi"
);

/**
 * Whether a name the regex found is a translation's. "amp" is an English
 * word (and "&amp;" an escaped "&"), so it's the AMP only in capitals or
 * where a translation name goes: in brackets, after "in", or last
 * ("Ps 23 amp").
 */
function namesTranslation(match: RegExpMatchArray, query: string): boolean {
  const name = (match[1] ?? match[2])!;
  if (name === "AMP" || name.toUpperCase() !== "AMP") return true;
  const after = query.slice(match.index! + match[0].length);
  return (
    match[1] !== undefined ||
    /^in\s/i.test(match[0]) ||
    /^[\s?.!]*$/.test(after)
  );
}

const optionalString = z.string().optional().catch(undefined);

// The fields of books.json that the reference parser reads.
const bookSchema = z.looseObject({
  id: z.string(),
  name: z.string(),
  commonName: z.string(),
  numberOfChapters: z.number(),
  firstChapterNumber: z.number(),
});

const booksSchema = z.object({ books: z.array(z.unknown()).catch([]) });

/**
 * `load()`'s result, downloaded once per key. The download itself is kept,
 * so requests made while it's under way share it instead of each starting
 * their own (a Worker request may only make so many). A failed download is
 * dropped, so a later call can try again.
 */
export function cachedDownload<T>(
  cache: Map<string, Promise<T>>,
  key: string,
  load: () => Promise<T>
): Promise<T> {
  let cached = cache.get(key);
  if (!cached) {
    cached = load();
    cached.catch(() => cache.delete(key));
    cache.set(key, cached);
  }
  return cached;
}

// Module-level cache. On Workers this lives for the lifetime of the isolate.
const booksCache = new Map<string, Promise<TranslationBook[]>>();

/**
 * The translation's books, from the API's books.json endpoint. A licensed
 * translation, which the API doesn't have, gets the English default's.
 */
export function getBooks(
  apiBase: string,
  name: string
): Promise<TranslationBook[]> {
  const translation = linkOnlyTranslation(name) ? DEFAULT_TRANSLATION : name;
  return cachedDownload(booksCache, `${apiBase}|${translation}`, async () => {
    const res = await fetch(`${apiBase}/${translation}/books.json`);
    if (!res.ok) throw new Error(`books.json request failed: ${res.status}`);
    return booksSchema.parse(await res.json()).books.flatMap((book) => {
      const parsed = bookSchema.safeParse(book);
      // Checked for the fields the parser reads; the rest is the API's
      // TranslationBook as sent.
      return parsed.success ? [parsed.data as unknown as TranslationBook] : [];
    });
  });
}

export interface TranslationSummary {
  id: string;
  name: string;
  englishName: string;
  shortName?: string;
  language: string;
  languageName?: string;
  languageEnglishName?: string;
  textDirection: string;
  numberOfBooks: number;
}

const translationsSchema = z.object({
  translations: z
    .array(
      z.object({
        id: z.string(),
        name: z.string(),
        englishName: z.string(),
        shortName: optionalString,
        language: z.string(),
        languageName: optionalString,
        languageEnglishName: optionalString,
        textDirection: z.string(),
        numberOfBooks: z.number(),
      })
    )
    .catch([]),
});

const translationsCache = new Map<string, Promise<TranslationSummary[]>>();

/**
 * Fetches the list of translations from the API's available_translations.json endpoint.
 */
export function getAvailableTranslations(
  apiBase: string
): Promise<TranslationSummary[]> {
  return cachedDownload(translationsCache, apiBase, async () => {
    const res = await fetch(`${apiBase}/available_translations.json`);
    if (!res.ok) {
      throw new Error(
        `available_translations.json request failed: ${res.status}`
      );
    }
    return translationsSchema.parse(await res.json()).translations;
  });
}

function includesIgnoreCase(
  values: (string | undefined)[],
  search: string
): boolean {
  const s = search.toLowerCase();
  return values.some((v) => !!v && v.toLowerCase().includes(s));
}

function equalsIgnoreCase(
  values: (string | undefined)[],
  search: string
): boolean {
  const s = search.toLowerCase();
  return values.some((v) => !!v && v.toLowerCase() === s);
}

/**
 * Filters translations to those with a field that exactly matches the search
 * (ignoring case). If none match exactly, falls back to partial matches.
 */
function filterPreferringExact(
  translations: TranslationSummary[],
  search: string | undefined,
  fields: (t: TranslationSummary) => (string | undefined)[]
): TranslationSummary[] {
  if (!search) return translations;
  const exact = translations.filter((t) => equalsIgnoreCase(fields(t), search));
  if (exact.length > 0) return exact;
  return translations.filter((t) => includesIgnoreCase(fields(t), search));
}

/**
 * Filters translations by language and/or name.
 *
 * - `language` matches the ISO 639 language code or the language's native or
 *   English name (e.g. "spa", "Spanish", "Español").
 * - `name` matches the translation's id, name, English name, or short name.
 *
 * For each filter, if any translation matches exactly (ignoring case), only
 * exact matches are returned. Otherwise, partial matches are returned
 * (e.g. "Span" matches "Spanish").
 */
export function filterTranslations(
  translations: TranslationSummary[],
  filter: { language?: string; name?: string }
): TranslationSummary[] {
  const byLanguage = filterPreferringExact(
    translations,
    filter.language?.trim(),
    (t) => [t.language, t.languageName, t.languageEnglishName]
  );
  return filterPreferringExact(byLanguage, filter.name?.trim(), (t) => [
    t.id,
    t.name,
    t.englishName,
    t.shortName,
  ]);
}

/**
 * The query's last word, which may be a translation ("John 3:16 KJV", "… in
 * KJV?", "(NIV)"), and the query before it.
 */
function trailingWord(query: string): { word: string; before: string } | null {
  const match = /^(.*\S)\s+\(?([A-Za-z][\w-]*)\)?[?.!]*\s*$/.exec(query);
  if (!match) return null;
  const [, before = "", word = ""] = match;
  return { word, before };
}

/**
 * Whether a word is written like a translation id ("eng_kjv", "KJV"). Book
 * names never contain "_" and aren't all capitals with three or more
 * characters.
 */
function looksLikeTranslationId(word: string): boolean {
  return word.includes("_") || /^[A-Z][A-Z0-9]{2,}$/.test(word);
}

/** Ids that end in the name ("KJV" → eng_kjv) or use it as their short name. */
async function translationSuggestions(
  apiBase: string,
  name: string
): Promise<string[]> {
  const word = name.trim().toLowerCase();
  return (await getAvailableTranslations(apiBase))
    .filter(
      (t) =>
        t.id.toLowerCase().endsWith(`_${word}`) ||
        t.shortName?.toLowerCase() === word
    )
    .map((t) => t.id)
    .slice(0, 5);
}

/**
 * Whether a query's last word, which isn't a translation, was still meant as
 * one. Right after a reference it was when it's written like an id or matches
 * a translation's name ("John 3:16 KJV", "John 3:16 kjv"). At the end of a
 * sentence it must be both ("… say in KJV?"), since words like "LORD" or
 * "Bible" end ordinary questions.
 */
async function namesUnknownTranslation(
  apiBase: string,
  last: { word: string; before: string },
  translation: string
): Promise<boolean> {
  // The books of the translation the query would otherwise be read in, so
  // "Juan 3:16 RVR" is caught when the default is Spanish.
  const before = findPassages(
    last.before,
    await getBooks(apiBase, translation)
  );
  if (before.candidates.length === 0) return false;
  const idLike = looksLikeTranslationId(last.word);
  if (before.inSentence && !idLike) return false;
  if (!before.inSentence && idLike) return true;
  return (await translationSuggestions(apiBase, last.word)).length > 0;
}

function licensedMessage(translation: string): string {
  return `${translation} is licensed, so its text isn't in the Free Use Bible API. getSeedBibleLink() can still open it on Seed Bible.`;
}

/** "Unknown translation …", with {@link translationSuggestions}. */
export async function unknownTranslationMessage(
  apiBase: string,
  translation: string
): Promise<string> {
  const linkOnly = linkOnlyTranslation(translation);
  if (linkOnly) return licensedMessage(linkOnly);
  const suggestions = await translationSuggestions(apiBase, translation);
  const didYouMean =
    suggestions.length > 0
      ? ` Did you mean ${new Intl.ListFormat("en", { type: "disjunction" }).format(suggestions)}?`
      : "";
  return `Unknown translation "${translation}".${didYouMean} Use listTranslations() to find available translation ids.`;
}

/** The translation named in the query, if any, and the query without it. */
function takeTranslationName(query: string): {
  translation?: string;
  rest: string;
} {
  const match = [...query.matchAll(TRANSLATION_NAME_RE)].find((found) =>
    namesTranslation(found, query)
  );
  if (!match) return { rest: query };
  return {
    translation:
      TRANSLATION_ALIASES[(match[1] ?? match[2])!.toUpperCase()] ??
      linkOnlyTranslation((match[1] ?? match[2])!),
    rest:
      query.slice(0, match.index) + query.slice(match.index! + match[0].length),
  };
}

interface PassageNumbers {
  book: string;
  chapter: number;
  verse?: number;
  endChapter?: number;
  endVerse?: number;
}

interface FoundPassages {
  /** The passages the query could mean, each as its parts in order. */
  candidates: PassageNumbers[][];
  /** Other references in the query, which aren't read. */
  others: PassageNumbers[];
  /** Whether the passage was found inside a sentence, not as the whole query. */
  inSentence?: boolean;
  /** Whether the query was a book on its own. */
  bookOnly?: boolean;
  /** Numbers right after the passage that couldn't be read (",16" in "John 3,16"). */
  leftOut?: string;
}

/**
 * The passages a query could mean, read the way the app reads a typed
 * reference. Each is its parts in order: one, or several for a verse list
 * ("1 Cor 15:3-8, 20").
 */
function findPassages(query: string, books: TranslationBook[]): FoundPassages {
  const typed = parseVerseListCandidates(query, books);
  if (typed.length > 0) {
    return {
      candidates: typed.map((parts) =>
        parts.map(({ bookId, ...numbers }) => ({ book: bookId, ...numbers }))
      ),
      others: [],
    };
  }

  // A reference inside a sentence ("What does John 3:16 mean?").
  const matches = scanVerseReferencesInText(query, books);
  const [inText, ...others] = matches.map(
    ({ ref: { book, chapter, verse, endChapter, endVerse } }) => ({
      book,
      chapter,
      verse,
      endChapter,
      endVerse,
    })
  );
  if (inText) {
    // Numbers straight after it were meant as part of it, so say they
    // weren't read rather than drop them.
    const leftOut = /^\s*[,;]\s*\d[\d:.,\s–—-]*/
      .exec(query.slice(matches[0]!.end))?.[0]
      .trim();
    return {
      candidates: [[inText]],
      others,
      inSentence: true,
      ...(leftOut ? { leftOut } : {}),
    };
  }

  // A book on its own is its first chapter; the caller adds a note saying how
  // to ask for the rest. Only a book's full name, id or listed abbreviation
  // counts, since a word that starts a name is more likely just a word ("Son"
  // isn't Song of Solomon). Books outside the 66 that the translation doesn't
  // have are skipped too, so "man" (the Prayer of Manasseh's abbreviation)
  // isn't refused as a missing book.
  const split = splitTypedVerseReference(query);
  if (split && !split.chapterStr) {
    return {
      candidates: matchTypedBookName(split.bookQuery, books, {
        exact: true,
      })
        .filter(({ bookId, book }) => book || getBookChapterCount(bookId))
        .map(({ bookId, book }) => [
          { book: bookId, chapter: book?.firstChapterNumber ?? 1 },
        ]),
      others: [],
      bookOnly: true,
    };
  }
  return { candidates: [], others: [] };
}

/**
 * One section of a passage: a run of whole chapters, or verses starting in
 * one chapter.
 */
export interface PassageSection {
  chapter: number;
  /** The last chapter of a run of whole chapters ("Romans 1-16"). */
  endChapter?: number;
  /**
   * The verses: "16", "16-18", a list ("3-8,20"), or a range into a later
   * chapter ("38-9:2"). Null for whole chapters.
   */
  verses: string | null;
}

/**
 * A passage of one translation, as a result id names it. Its first section is
 * inline; a list that names other chapters ("John 3:16-18, 4:1") puts the
 * rest in `more`, in chapter order.
 */
export interface Passage extends PassageSection {
  translation: string;
  book: string;
  more?: PassageSection[];
}

/** A passage read from a query, with anything the reader should know. */
export interface ReadPassage {
  passage: Passage;
  note?: string;
  /** Set when the query itself named the translation ("Ps 23 WEB"). */
  namedTranslation?: true;
}

const VERSE_ITEM = /\d+(?:-(?:\d+:)?\d+)?/.source;
const VERSES_RE = new RegExp(`^${VERSE_ITEM}(?:,${VERSE_ITEM})*$`);
const VERSE_ITEM_RE = /^(\d+)(?:-(?:(\d+):)?(\d+))?$/;
const SECTION_RE = /^(\d+)(?:-(\d+))?(?::(.*))?$/;

export function sectionsOf(passage: Passage): PassageSection[] {
  const { chapter, endChapter, verses, more = [] } = passage;
  return [{ chapter, ...(endChapter ? { endChapter } : {}), verses }, ...more];
}

/** A section as a reference writes it: "3:16", "1-16", "8:38-9:2". */
export function sectionNumbers({
  chapter,
  endChapter,
  verses,
}: PassageSection) {
  return `${chapter}${endChapter ? "-" + endChapter : ""}${verses ? ":" + verses : ""}`;
}

/** The passage's numbers as a reference writes them: "3:16", "3:16-18; 4:1". */
function passageNumbers(passage: Passage): string {
  return sectionsOf(passage).map(sectionNumbers).join("; ");
}

/** A part of a passage, from and to [chapter, verse] (inclusive). */
interface PassageRange {
  from: [number, number];
  to: [number, number];
  /** The verses as written ("99", "120-130"), for notes; none for whole chapters. */
  item?: string;
}

function passageRanges(passage: Passage): PassageRange[] {
  return sectionsOf(passage).flatMap(({ chapter, endChapter, verses }) => {
    if (verses === null) {
      return [{ from: [chapter, 0], to: [endChapter ?? chapter, Infinity] }];
    }
    return verses.split(",").map((item) => {
      const [, start = "", toChapter, end = start] =
        VERSE_ITEM_RE.exec(item) ?? [];
      return {
        from: [chapter, Number(start)],
        to: [toChapter ? Number(toChapter) : chapter, Number(end)],
        item,
      } satisfies PassageRange;
    });
  });
}

/** Every chapter the passage covers, in order. */
function passageChapters(passage: Passage): number[] {
  const chapters = new Set<number>();
  for (const { from, to } of passageRanges(passage)) {
    for (let chapter = from[0]; chapter <= to[0]; chapter++) {
      chapters.add(chapter);
    }
  }
  return [...chapters].sort((a, b) => a - b);
}

/**
 * Throws, with a message for the reader, when the translation doesn't have
 * the passage's book or chapters, or part of the passage ends before it
 * starts.
 */
function checkPassage(passage: Passage, books: TranslationBook[]): void {
  const book = books.find(({ id }) => id === passage.book);
  const name = contentBookName(passage.book, books);
  if (!book) {
    throw new Error(`${passage.translation} does not include ${name}.`);
  }
  const ranges = passageRanges(passage);
  const backwards = ranges.some(
    ({ from: [fromChapter, fromVerse], to: [toChapter, toVerse] }) =>
      toChapter < fromChapter ||
      (toChapter === fromChapter && toVerse < fromVerse)
  );
  if (backwards) {
    throw new Error(
      `${name} ${passageNumbers(passage)} ends before it starts.`
    );
  }
  // Checked on the ends rather than every chapter, so a hand-typed id like
  // "1-999999999" is refused before anything counts through it.
  const outside = ranges.some(
    ({ from, to }) =>
      !bookHasChapter(book, from[0]) || !bookHasChapter(book, to[0])
  );
  if (outside) {
    const count = book.numberOfChapters;
    throw new Error(`${name} has ${count} chapter${count === 1 ? "" : "s"}.`);
  }
}

function verseItem(p: PassageNumbers): string {
  if (p.endChapter !== undefined && p.endChapter !== p.chapter) {
    return `${p.verse}-${p.endChapter}:${p.endVerse}`;
  }
  return p.endVerse !== undefined && p.endVerse !== p.verse
    ? `${p.verse}-${p.endVerse}`
    : `${p.verse}`;
}

/**
 * Whether verses `a` include all of `b` and more, both starting in the same
 * chapter ("16-18" covers "16"). Equal items don't cover each other, so a
 * repeat is kept once.
 */
function covers(a: PassageNumbers, b: PassageNumbers): boolean {
  const end = (p: PassageNumbers) =>
    p.endChapter !== undefined && p.endChapter !== p.chapter
      ? [p.endChapter, p.endVerse ?? 0]
      : [p.chapter, p.endVerse ?? p.verse ?? 0];
  const [aEndChapter = 0, aEndVerse = 0] = end(a);
  const [bEndChapter = 0, bEndVerse = 0] = end(b);
  const reachesEnd =
    aEndChapter > bEndChapter ||
    (aEndChapter === bEndChapter && aEndVerse >= bEndVerse);
  const sameItem =
    a.verse === b.verse &&
    aEndChapter === bEndChapter &&
    aEndVerse === bEndVerse;
  return (a.verse ?? 0) <= (b.verse ?? 0) && reachesEnd && !sameItem;
}

/**
 * The passage a query's parts name, checked against the translation's books
 * (see {@link checkPassage}). Sections are put in chapter order, and each
 * chapter's verses in order without repeats.
 */
function toPassage(
  translation: string,
  parts: PassageNumbers[],
  books: TranslationBook[]
): Passage {
  const wholeChapters: PassageSection[] = [];
  const versesByChapter = new Map<number, PassageNumbers[]>();
  for (const part of parts) {
    if (part.verse === undefined) {
      const crosses =
        part.endChapter !== undefined && part.endChapter !== part.chapter;
      const repeated = wholeChapters.some(
        (s) =>
          s.chapter === part.chapter &&
          (s.endChapter ?? s.chapter) === (part.endChapter ?? part.chapter)
      );
      if (repeated) continue;
      wholeChapters.push({
        chapter: part.chapter,
        ...(crosses ? { endChapter: part.endChapter } : {}),
        verses: null,
      });
    } else {
      versesByChapter.set(part.chapter, [
        ...(versesByChapter.get(part.chapter) ?? []),
        part,
      ]);
    }
  }
  const verseSections = [...versesByChapter].map(([chapter, inChapter]) => ({
    chapter,
    verses: [
      ...new Set(
        inChapter
          .filter((p) => !inChapter.some((other) => covers(other, p)))
          .sort((a, b) => (a.verse ?? 0) - (b.verse ?? 0))
          .map(verseItem)
      ),
    ].join(","),
  }));
  const wholeFirst = (s: PassageSection) => (s.verses === null ? 0 : 1);
  const [first, ...more] = [...wholeChapters, ...verseSections].sort(
    (a, b) => a.chapter - b.chapter || wholeFirst(a) - wholeFirst(b)
  );

  const passage: Passage = {
    translation,
    book: parts[0]!.book,
    ...first!,
    ...(more.length > 0 ? { more } : {}),
  };
  checkPassage(passage, books);
  return passage;
}

/**
 * A passage's result id: "BSB:JHN:3:16-18". A passage with several sections
 * separates them with ";" ("BSB:JHN:3:16-18;4:1").
 */
export function makeResultId(passage: Passage): string {
  const { translation, book, chapter, endChapter, verses, more } = passage;
  if (more?.length) {
    return `${translation}:${book}:${sectionsOf(passage).map(sectionNumbers).join(";")}`;
  }
  return `${translation}:${book}:${chapter}${endChapter ? "-" + endChapter : ""}:${verses ?? ""}`;
}

const RESULT_ID_RE = /^([^:]+):([^:]+):(.+)$/;

/**
 * Reads a result id from {@link makeResultId}, including the older forms
 * without a chapter range or a trailing colon ("BSB:JHN:3").
 */
export function parseResultId(resultId: string): Passage {
  const notAnId = () =>
    new Error(`"${resultId}" is not a result id from getBibleReference().`);
  const match = RESULT_ID_RE.exec(resultId.trim());
  if (!match) throw notAnId();
  const [, translation = "", book = "", location = ""] = match;
  const sections = location.split(";").map((text) => {
    const section = SECTION_RE.exec(text);
    const verses = section?.[3] || null;
    if (!section || (verses && !VERSES_RE.test(verses))) throw notAnId();
    const [, chapter = "", endChapter] = section;
    return {
      chapter: Number(chapter),
      ...(endChapter ? { endChapter: Number(endChapter) } : {}),
      verses,
    };
  });
  const [first, ...more] = sections;
  return {
    translation,
    book,
    ...first!,
    ...(more.length > 0 ? { more } : {}),
  };
}

export function chapterUrl(
  apiBase: string,
  translation: string,
  book: string,
  chapter: number
): string {
  return `${apiBase}/${translation}/${book}/${chapter}.json`;
}

export function passageTitle(passage: Passage): string {
  return `${passage.book} ${passageNumbers(passage)} (${passage.translation})`;
}

/**
 * Resolves a user-supplied translation to an API translation id.
 * Accepts the short aliases (e.g. "WEB", "Hebrew") or any id from
 * available_translations.json, ignoring case.
 * Returns null if the translation isn't available.
 */
export async function resolveTranslationId(
  apiBase: string,
  translation: string
): Promise<string | null> {
  const t = translation.trim();
  const alias = TRANSLATION_ALIASES[t.toUpperCase()];
  if (alias) return alias;

  const translations = await getAvailableTranslations(apiBase);
  const match = translations.find(
    (x) => x.id.toLowerCase() === t.toLowerCase()
  );
  return match?.id ?? null;
}

export interface LanguageDefault {
  translation: string;
  /** Set when Seed Bible has no default for the language, saying which translation was used instead. */
  note?: string;
}

function englishLanguageName(code: string): string {
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}

// Standard language codes the app names differently. Kept out of the app's
// own tables, which its sitemap and page addresses also read.
const STANDARD_TO_APP_LOCALE: Record<string, string> = { id: "ind" };

/** A language code as the app writes it: "pt-BR" → "pt", "ID" → "ind". */
function appLanguageCode(language: string): string {
  const base =
    language.trim().toLowerCase().replace(/_/g, "-").split("-")[0] ?? "";
  return Object.hasOwn(STANDARD_TO_APP_LOCALE, base)
    ? STANDARD_TO_APP_LOCALE[base]!
    : base;
}

/**
 * The language Seed Bible's menus show for a language code, the app's ("es")
 * or the API's ("spa"). Null when the menus aren't in that language.
 */
export function uiLanguageFor(language: string): string | null {
  const code = appLanguageCode(language);
  if (Object.hasOwn(LANG_META, code)) return code;
  const locale = bibleLanguageToUiLocale(code);
  return locale && Object.hasOwn(LANG_META, locale) ? locale : null;
}

/**
 * Seed Bible's default translation for a language, picked the way the app
 * picks it (see `getDefaultTranslationForLanguage`): the language's preferred
 * translation, else another in that language, else a related language's
 * default, else the English default. Takes the app's language codes ("es")
 * or the API's ("spa"); without one, gives the English default. Null when
 * neither Seed Bible nor the API knows the code.
 */
export async function defaultTranslationFor(
  apiBase: string,
  language?: string
): Promise<LanguageDefault | null> {
  if (!language) return { translation: DEFAULT_TRANSLATION };
  const code = appLanguageCode(language);
  // The catalog only refines the choice (as in the app, which picks before
  // it loads), so a failed download doesn't fail the request.
  let catalog: TranslationSummary[] | null = null;
  let catalogError: unknown;
  try {
    catalog = await getAvailableTranslations(apiBase);
  } catch (err) {
    catalogError = err;
  }
  const knownLocale =
    Object.hasOwn(LANG_META, code) ||
    Object.hasOwn(UI_TO_BIBLE_LANGUAGE_CODES, code) ||
    DEFAULT_TRANSLATIONS_BY_LANGUAGE.has(code);
  const locale = knownLocale ? code : bibleLanguageToUiLocale(code);
  if (!locale) {
    // A language the API has but Seed Bible has no locale for.
    if (!catalog) throw catalogError;
    const inLanguage = catalog.find((t) => t.language.toLowerCase() === code);
    return inLanguage ? { translation: inLanguage.id } : null;
  }
  const nearest = getNearestBibleTranslationForUiLanguage(locale, catalog);
  const { id } = nearest.translation;
  if (!nearest.usedFallback) return { translation: id };
  const used = catalog?.find((t) => t.id === id);
  const name = englishLanguageName(locale);
  // Seed Bible may have no default for a language the API still has
  // translations in, so this doesn't say there are none.
  return {
    translation: id,
    note: `Seed Bible has no default translation for ${name}, so this is the ${used?.englishName ?? id} (${id}). To look for a ${name} one, use listTranslations(language: "${name}").`,
  };
}

/**
 * When the translation doesn't have the book (Genesis in a New Testament),
 * a message saying so and where to find a translation that has it; null when
 * it has the book.
 */
export async function missingBookMessage(
  apiBase: string,
  translation: string,
  book: string
): Promise<string | null> {
  const books = await getBooks(apiBase, translation);
  if (books.some(({ id }) => id === book)) return null;
  // The catalog only adds the listTranslations hint; if it can't be
  // downloaded, still report that the translation lacks the book.
  const entry = (await getAvailableTranslations(apiBase).catch(() => [])).find(
    (t) => t.id === translation
  );
  const language = entry?.languageEnglishName ?? entry?.language;
  const hint =
    entry && language
      ? ` To read it, find another ${language} translation with listTranslations(language: "${entry.language}") and pass its id as translation.`
      : "";
  return `${translation} does not include ${contentBookName(book, books)}.${hint}`;
}

export interface ParseOptions {
  /**
   * Reading the reference for a link: licensed translations (NASB2020) are
   * allowed, and a book on its own isn't told to ask for the whole book,
   * which links can't open at once.
   */
  forLink?: boolean;
}

/**
 * Reads the passages a query names, such as "John 3:16", "Ps 23 WEB" or
 * "What does Jude 3 mean?", using the app's reference parser with the
 * translation's own book names. Gives every book a shortened name could mean
 * ("Phil 1" is Philippians 1 or Philemon 1), and none when the query names no
 * passage.
 *
 * Throws, with a message for the reader, when the translation doesn't have
 * the book or the chapters.
 *
 * @param translation An API translation id to use instead of picking one from the query.
 * @param fallback The translation for a query that names none, and a note to
 * give only when it's used.
 */
export async function parseQueryToPassages(
  apiBase: string,
  query: string,
  translation?: string,
  fallback: LanguageDefault = { translation: DEFAULT_TRANSLATION },
  options: ParseOptions = {}
): Promise<ReadPassage[]> {
  let { translation: named, rest } = takeTranslationName(query);
  const lastWord = named ? null : trailingWord(rest);
  if (lastWord) {
    const id = await resolveTranslationId(apiBase, lastWord.word);
    if (id) {
      named = id;
      rest = lastWord.before;
    } else if (
      !translation &&
      (await namesUnknownTranslation(apiBase, lastWord, fallback.translation))
    ) {
      // "John 3:16 KJV": read in another translation, the reader would get
      // the wrong text without knowing it.
      throw new Error(await unknownTranslationMessage(apiBase, lastWord.word));
    }
  }
  const translationId = translation ?? named ?? fallback.translation;
  const books = await getBooks(apiBase, translationId);
  const found = findPassages(rest, books);
  // Only once there's a passage, so "Tell me about an amp" names none.
  if (
    !options.forLink &&
    linkOnlyTranslation(translationId) &&
    found.candidates.length > 0
  ) {
    throw new Error(licensedMessage(translationId));
  }
  const fallbackNote = translation || named ? undefined : fallback.note;
  const namedTranslation =
    !translation && named ? { namedTranslation: true as const } : {};

  const sharedNote =
    [
      fallbackNote,
      found.leftOut
        ? `"${found.leftOut}" was not understood and was left out.`
        : "",
      found.others.length > 0
        ? `Also mentions ${new Intl.ListFormat("en").format(
            found.others.map((other) => formatContentReference(other, books))
          )}; ask for ${found.others.length === 1 ? "it" : "them"} separately.`
        : "",
    ]
      .filter(Boolean)
      .join(" ") || undefined;

  // A short name can fit a book that doesn't have the passage ("Phil 1-3"
  // fits Philemon, which has one chapter), so keep the books it fits and only
  // fail when none do.
  const read: ReadPassage[] = [];
  let firstError: unknown;
  for (const parts of found.candidates) {
    let passage: Passage;
    try {
      passage = toPassage(translationId, parts, books);
    } catch (err) {
      firstError ??= err;
      continue;
    }
    const book = books.find(({ id }) => id === passage.book)!;
    if (found.bookOnly && book.numberOfChapters > 1) {
      const name = contentBookName(book.id, books);
      const last = book.firstChapterNumber + book.numberOfChapters - 1;
      read.push({
        passage,
        ...namedTranslation,
        note: [
          fallbackNote,
          options.forLink
            ? `${name} has ${book.numberOfChapters} chapters; this link opens chapter ${passage.chapter}.`
            : `${name} has ${book.numberOfChapters} chapters; this is chapter ${passage.chapter}. For the whole book, ask for "${name} ${book.firstChapterNumber}-${last}".`,
        ]
          .filter(Boolean)
          .join(" "),
      });
    } else {
      read.push({
        passage,
        ...namedTranslation,
        ...(sharedNote ? { note: sharedNote } : {}),
      });
    }
  }
  if (read.length === 0 && firstError) {
    const [only] = found.candidates;
    const missing =
      found.candidates.length === 1 &&
      (await missingBookMessage(apiBase, translationId, only![0]!.book).catch(
        () => null
      ));
    throw missing ? new Error(missing) : firstError;
  }
  return read;
}

/**
 * Reads the one passage a query names, or null when it names none. Throws,
 * with a message for the reader, when it could mean more than one book.
 */
export async function parseQueryToPassage(
  apiBase: string,
  query: string,
  translation?: string,
  fallback?: LanguageDefault,
  parseOptions?: ParseOptions
): Promise<ReadPassage | null> {
  const found = await parseQueryToPassages(
    apiBase,
    query,
    translation,
    fallback,
    parseOptions
  );
  if (found.length <= 1) return found[0] ?? null;

  const books = await getBooks(apiBase, found[0]!.passage.translation);
  const options = found.map(
    ({ passage }) =>
      `${contentBookName(passage.book, books)} ${passageNumbers(passage)}`
  );
  throw new Error(
    `"${query.trim()}" could mean ${new Intl.ListFormat("en", { type: "disjunction" }).format(options)}. Use the full book name.`
  );
}

/**
 * " Did you mean John?" when the query's book looks like a typo of a real
 * book ("JHM 3"), for adding to a "could not interpret" message.
 */
export function closestBookHint(query: string): string {
  const typedBook = splitTypedVerseReference(
    takeTranslationName(query).rest
  )?.bookQuery;
  // A book that's already right ("John 1-2:3") needs no suggestion.
  if (!typedBook || matchTypedBookName(typedBook).length > 0) return "";
  const bookId = findClosestBookId(typedBook);
  return bookId ? ` Did you mean ${contentBookName(bookId, undefined)}?` : "";
}

export function simpleChapterUrl(
  apiBase: string,
  translation: string,
  book: string,
  chapter: number
): string {
  return `${apiBase}/${translation}/${book}/${chapter}.simple.json`;
}

/**
 * Fetches a chapter in the simplified format, where each verse's content is
 * already flattened into a single `text` string.
 */
export async function fetchSimpleChapterJson(
  apiBase: string,
  translation: string,
  book: string,
  chapter: number
): Promise<unknown> {
  const res = await fetch(
    simpleChapterUrl(apiBase, translation, book, chapter)
  );
  if (!res.ok) throw new Error(`chapter request failed: ${res.status}`);
  return res.json();
}

const simpleChapterSchema = z
  .object({
    chapter: z.object({ content: z.array(z.unknown()) }),
  })
  .catch({ chapter: { content: [] } });

const simpleVerseSchema = z.object({
  type: z.literal("verse"),
  number: z.number().int(),
  text: z.string().optional(),
});

/**
 * The verse items of a `.simple.json` chapter, in order. A verse can be split
 * into several items (e.g. around a heading).
 */
export function simpleChapterVerses(
  simpleChapterJson: unknown
): { number: number; text: string }[] {
  return simpleChapterSchema
    .parse(simpleChapterJson)
    .chapter.content.flatMap((item) => {
      const parsed = simpleVerseSchema.safeParse(item);
      return parsed.success
        ? [{ number: parsed.data.number, text: parsed.data.text ?? "" }]
        : [];
    });
}

/**
 * The passage's verses, numbered ("16. For God so loved…"), with the chapter
 * too when it covers more than one ("9:1. I speak the truth…"). Downloads
 * each chapter it covers.
 *
 * Listed verses past the end of their chapter ("John 3:16, 99") are left out,
 * with a note saying so. They're checked against the downloaded chapter, not
 * a table of verse counts, since translations number some chapters
 * differently.
 */
export async function fetchPassageText(
  apiBase: string,
  passage: Passage
): Promise<{ text: string; note?: string }> {
  // An id can be typed by hand, so check it before downloading a chapter
  // for every number in it.
  const books = await getBooks(apiBase, passage.translation);
  checkPassage(passage, books);
  const ranges = passageRanges(passage);
  const chapterNumbers = passageChapters(passage);

  let chapterJson: unknown[];
  try {
    chapterJson = await Promise.all(
      chapterNumbers.map((chapter) =>
        fetchSimpleChapterJson(
          apiBase,
          passage.translation,
          passage.book,
          chapter
        )
      )
    );
  } catch (err) {
    // Cloudflare limits how many requests the worker can make while
    // answering one, and each chapter is one.
    if (err instanceof Error && /too many subrequests/i.test(err.message)) {
      throw new Error(
        `${passageTitle(passage)} covers ${chapterNumbers.length} chapters, more than can be downloaded at once. Ask for fewer chapters.`
      );
    }
    throw err;
  }
  const versesOf = new Map(
    chapterNumbers.map((chapter, i) => [
      chapter,
      simpleChapterVerses(chapterJson[i]),
    ])
  );

  const isWithin = (chapter: number, verse: number) =>
    ranges.some(
      ({ from: [fromChapter, fromVerse], to: [toChapter, toVerse] }) =>
        (chapter > fromChapter ||
          (chapter === fromChapter && verse >= fromVerse)) &&
        (chapter < toChapter || (chapter === toChapter && verse <= toVerse))
    );
  const showChapter = chapterNumbers.length > 1;
  const text = chapterNumbers
    .flatMap((chapter) =>
      (versesOf.get(chapter) ?? [])
        .filter(({ number }) => isWithin(chapter, number))
        .map(
          ({ number, text }) =>
            `${showChapter ? `${chapter}:` : ""}${number}. ${text.trim()}`
        )
    )
    .join("\n")
    .trim();
  if (!text) return { text };

  const name = contentBookName(passage.book, books);
  const notes = chapterNumbers.flatMap((chapter) => {
    const lastVerse = Math.max(
      0,
      ...(versesOf.get(chapter) ?? []).map(({ number }) => number)
    );
    const pastEnd = ranges
      .filter(
        ({ from, item }) => item && from[0] === chapter && from[1] > lastVerse
      )
      .map(({ item }) => item!);
    if (pastEnd.length === 0) return [];
    const plural = pastEnd.length > 1 || pastEnd[0]!.includes("-");
    return [
      `${name} ${chapter} has ${lastVerse} verses, so ${new Intl.ListFormat("en").format(pastEnd)} ${plural ? "were" : "was"} left out.`,
    ];
  });
  return notes.length > 0 ? { text, note: notes.join(" ") } : { text };
}
