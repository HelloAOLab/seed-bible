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

export const DEFAULT_BIBLE_API_BASE = "https://bible.helloao.org/api";

const DEFAULT_TRANSLATION = "BSB";

// Map user-friendly mentions to API translation IDs
const TRANSLATION_ALIASES: Record<string, string> = {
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

// A translation named as a word of its own, so "Hebrews" isn't the Hebrew
// Old Testament and "website" isn't the WEB. A leading "in" goes with it
// ("John 1:1 in Greek").
const TRANSLATION_NAME_RE = new RegExp(
  `(?:\\bin\\s+)?\\b(${Object.keys(TRANSLATION_ALIASES).join("|")})\\b`,
  "i"
);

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

// Module-level cache. On Workers this lives for the lifetime of the isolate.
const booksCache = new Map<string, TranslationBook[]>();

/** The translation's books, from the API's books.json endpoint. */
async function getBooks(
  apiBase: string,
  translation: string
): Promise<TranslationBook[]> {
  const cacheKey = `${apiBase}|${translation}`;
  const cached = booksCache.get(cacheKey);
  if (cached) return cached;

  const res = await fetch(`${apiBase}/${translation}/books.json`);
  if (!res.ok) throw new Error(`books.json request failed: ${res.status}`);
  const books = booksSchema.parse(await res.json()).books.flatMap((book) => {
    const parsed = bookSchema.safeParse(book);
    // Checked for the fields the parser reads; the rest is the API's
    // TranslationBook as sent.
    return parsed.success ? [parsed.data as unknown as TranslationBook] : [];
  });

  booksCache.set(cacheKey, books);
  return books;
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

const translationsCache = new Map<string, TranslationSummary[]>();

/**
 * Fetches the list of translations from the API's available_translations.json endpoint.
 */
export async function getAvailableTranslations(
  apiBase: string
): Promise<TranslationSummary[]> {
  const cached = translationsCache.get(apiBase);
  if (cached) return cached;

  const res = await fetch(`${apiBase}/available_translations.json`);
  if (!res.ok) {
    throw new Error(
      `available_translations.json request failed: ${res.status}`
    );
  }
  const translations = translationsSchema.parse(await res.json()).translations;

  translationsCache.set(apiBase, translations);
  return translations;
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
  last: { word: string; before: string }
): Promise<boolean> {
  const before = findPassages(
    last.before,
    await getBooks(apiBase, DEFAULT_TRANSLATION)
  );
  if (before.candidates.length === 0) return false;
  const idLike = looksLikeTranslationId(last.word);
  if (before.inSentence && !idLike) return false;
  if (!before.inSentence && idLike) return true;
  return (await translationSuggestions(apiBase, last.word)).length > 0;
}

/** "Unknown translation …", with {@link translationSuggestions}. */
export async function unknownTranslationMessage(
  apiBase: string,
  translation: string
): Promise<string> {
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
  const match = TRANSLATION_NAME_RE.exec(query);
  if (!match) return { rest: query };
  return {
    translation: TRANSLATION_ALIASES[match[1]!.toUpperCase()],
    rest:
      query.slice(0, match.index) + query.slice(match.index + match[0].length),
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
  const [inText, ...others] = scanVerseReferencesInText(query, books).map(
    ({ ref: { book, chapter, verse, endChapter, endVerse } }) => ({
      book,
      chapter,
      verse,
      endChapter,
      endVerse,
    })
  );
  if (inText) return { candidates: [[inText]], others, inSentence: true };

  // A book on its own is the whole book. Only a book's full name, id or
  // listed abbreviation counts, since a word that starts a name is more likely
  // just a word ("Son" isn't Song of Solomon). Books outside the 66 that the
  // translation doesn't have are skipped too, so "man" (the Prayer of
  // Manasseh's abbreviation) isn't refused as a missing book.
  const split = splitTypedVerseReference(query);
  if (split && !split.chapterStr) {
    return {
      candidates: matchTypedBookName(split.bookQuery, books, {
        exact: true,
      })
        .filter(({ bookId, book }) => book || getBookChapterCount(bookId))
        .map(({ bookId, book }) => {
          const first = book?.firstChapterNumber ?? 1;
          const last = first + (book?.numberOfChapters ?? 1) - 1;
          return [
            {
              book: bookId,
              chapter: first,
              ...(last > first ? { endChapter: last } : {}),
            },
          ];
        }),
      others: [],
    };
  }
  return { candidates: [], others: [] };
}

/** A passage of one translation, as a result id names it. */
export interface Passage {
  translation: string;
  book: string;
  chapter: number;
  /** The last chapter of a run of whole chapters ("Romans 1-16"). */
  endChapter?: number;
  /**
   * The verses: "16", "16-18", a list ("3-8,20"), or a range into a later
   * chapter ("38-9:2"). Null for whole chapters.
   */
  verses: string | null;
}

/** A passage read from a query, with anything the reader should know. */
export interface ReadPassage {
  passage: Passage;
  note?: string;
}

const VERSE_ITEM = /\d+(?:-(?:\d+:)?\d+)?/.source;
const VERSES_RE = new RegExp(`^${VERSE_ITEM}(?:,${VERSE_ITEM})*$`);
const VERSE_ITEM_RE = /^(\d+)(?:-(?:(\d+):)?(\d+))?$/;

/** The passage's parts as a reference writes them: "3:16", "1-16", "8:38-9:2". */
function passageNumbers({ chapter, endChapter, verses }: Passage): string {
  return `${chapter}${endChapter ? "-" + endChapter : ""}${verses ? ":" + verses : ""}`;
}

/** Each part of the passage, as [chapter, verse] from and to (inclusive). */
function passageRanges(
  passage: Passage
): [[number, number], [number, number]][] {
  const { chapter, endChapter, verses } = passage;
  if (verses === null) {
    return [
      [
        [chapter, 0],
        [endChapter ?? chapter, Infinity],
      ],
    ];
  }
  return verses.split(",").map((item) => {
    const [, start = "", toChapter, end = start] =
      VERSE_ITEM_RE.exec(item) ?? [];
    return [
      [chapter, Number(start)],
      [toChapter ? Number(toChapter) : chapter, Number(end)],
    ];
  });
}

function lastChapter(passage: Passage): number {
  return Math.max(...passageRanges(passage).map(([, [to]]) => to));
}

/**
 * Throws, with a message for the reader, when the translation doesn't have
 * the passage's book or chapters, or the passage ends before it starts.
 */
function checkPassage(passage: Passage, books: TranslationBook[]): void {
  const book = books.find(({ id }) => id === passage.book);
  const name = contentBookName(passage.book, books);
  if (!book) {
    throw new Error(`${passage.translation} does not include ${name}.`);
  }
  const backwards = passageRanges(passage).some(
    ([[fromChapter, fromVerse], [toChapter, toVerse]]) =>
      toChapter < fromChapter ||
      (toChapter === fromChapter && toVerse < fromVerse)
  );
  if (backwards) {
    throw new Error(
      `${name} ${passageNumbers(passage)} ends before it starts.`
    );
  }
  if (
    !bookHasChapter(book, passage.chapter) ||
    !bookHasChapter(book, lastChapter(passage))
  ) {
    const count = book.numberOfChapters;
    throw new Error(`${name} has ${count} chapter${count === 1 ? "" : "s"}.`);
  }
}

/**
 * The passage a query's parts name, checked against the translation's books
 * (see {@link checkPassage}). A verse list is put in order, without repeats.
 */
function toPassage(
  translation: string,
  parts: PassageNumbers[],
  books: TranslationBook[]
): Passage {
  const first = parts[0]!;
  const crossesChapters = (p: PassageNumbers) =>
    p.endChapter !== undefined && p.endChapter !== p.chapter;
  const passage: Passage = {
    translation,
    book: first.book,
    chapter: first.chapter,
    verses: null,
  };
  if (first.verse === undefined) {
    if (crossesChapters(first)) passage.endChapter = first.endChapter;
  } else {
    const items = [...parts]
      .sort((a, b) => (a.verse ?? 0) - (b.verse ?? 0))
      .map((p) => {
        if (crossesChapters(p)) {
          return `${p.verse}-${p.endChapter}:${p.endVerse}`;
        }
        return p.endVerse !== undefined && p.endVerse !== p.verse
          ? `${p.verse}-${p.endVerse}`
          : `${p.verse}`;
      });
    passage.verses = [...new Set(items)].join(",");
  }

  checkPassage(passage, books);
  return passage;
}

export function makeResultId(passage: Passage): string {
  const { translation, book, chapter, endChapter, verses } = passage;
  return `${translation}:${book}:${chapter}${endChapter ? "-" + endChapter : ""}:${verses ?? ""}`;
}

const RESULT_ID_RE = /^([^:]+):([^:]+):(\d+)(?:-(\d+))?(?::(.*))?$/;

/**
 * Reads a result id from {@link makeResultId}, including the older forms
 * without a chapter range or a trailing colon ("BSB:JHN:3").
 */
export function parseResultId(resultId: string): Passage {
  const match = RESULT_ID_RE.exec(resultId.trim());
  const verses = match?.[5] || null;
  if (!match || (verses && !VERSES_RE.test(verses))) {
    throw new Error(
      `"${resultId}" is not a result id from getBibleReference().`
    );
  }
  const [, translation = "", book = "", chapter = "", endChapter] = match;
  return {
    translation,
    book,
    chapter: Number(chapter),
    ...(endChapter ? { endChapter: Number(endChapter) } : {}),
    verses,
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

export const SEED_BIBLE_BASE = "https://seedbible.org";

/**
 * Builds a link to a chapter on Seed Bible, e.g. https://seedbible.org/BSB/JHN/3
 */
export function seedBibleUrl(
  translation: string,
  book: string,
  chapter: number
): string {
  return `${SEED_BIBLE_BASE}/${encodeURIComponent(translation)}/${encodeURIComponent(book)}/${chapter}`;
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
 */
export async function parseQueryToPassages(
  apiBase: string,
  query: string,
  translation?: string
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
      (await namesUnknownTranslation(apiBase, lastWord))
    ) {
      // "John 3:16 KJV": read in another translation, the reader would get
      // the wrong text without knowing it.
      throw new Error(await unknownTranslationMessage(apiBase, lastWord.word));
    }
  }
  const translationId = translation ?? named ?? DEFAULT_TRANSLATION;
  const books = await getBooks(apiBase, translationId);
  const found = findPassages(rest, books);

  const othersNote =
    found.others.length > 0
      ? `Also mentions ${new Intl.ListFormat("en").format(
          found.others.map((other) => formatContentReference(other, books))
        )}; ask for ${found.others.length === 1 ? "it" : "them"} separately.`
      : undefined;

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
    read.push(othersNote ? { passage, note: othersNote } : { passage });
  }
  if (read.length === 0 && firstError) throw firstError;
  return read;
}

/**
 * Reads the one passage a query names, or null when it names none. Throws,
 * with a message for the reader, when it could mean more than one book.
 */
export async function parseQueryToPassage(
  apiBase: string,
  query: string,
  translation?: string
): Promise<ReadPassage | null> {
  const found = await parseQueryToPassages(apiBase, query, translation);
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
 * Listed verses past the end of the chapter ("John 3:16, 99") are left out,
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
  const chapterNumbers = Array.from(
    { length: lastChapter(passage) - passage.chapter + 1 },
    (_, i) => passage.chapter + i
  );

  let chapters: unknown[];
  try {
    chapters = await Promise.all(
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

  const isWithin = (chapter: number, verse: number) =>
    ranges.some(
      ([[fromChapter, fromVerse], [toChapter, toVerse]]) =>
        (chapter > fromChapter ||
          (chapter === fromChapter && verse >= fromVerse)) &&
        (chapter < toChapter || (chapter === toChapter && verse <= toVerse))
    );
  const showChapter = chapterNumbers.length > 1;
  const text = chapterNumbers
    .flatMap((chapter, i) =>
      simpleChapterVerses(chapters[i])
        .filter(({ number }) => isWithin(chapter, number))
        .map(
          ({ number, text }) =>
            `${showChapter ? `${chapter}:` : ""}${number}. ${text.trim()}`
        )
    )
    .join("\n")
    .trim();

  const lastVerse = Math.max(
    0,
    ...simpleChapterVerses(chapters[0]).map(({ number }) => number)
  );
  const pastEnd = (passage.verses?.split(",") ?? []).filter(
    (_, i) => ranges[i]![0][1] > lastVerse
  );
  if (!text || pastEnd.length === 0) return { text };
  const name = contentBookName(passage.book, books);
  return {
    text,
    note: `${name} ${passage.chapter} has ${lastVerse} verses, so ${new Intl.ListFormat("en").format(pastEnd)} ${pastEnd.length === 1 && !pastEnd[0]!.includes("-") ? "was" : "were"} left out.`,
  };
}
