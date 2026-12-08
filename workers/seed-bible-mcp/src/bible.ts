// Helpers for talking to the Free Use Bible API.
import * as z from "zod/v4";
import {
  findClosestBookId,
  scanVerseReferencesInText,
} from "../../../packages/seed-bible/seed-bible/managers/BibleDataManager";
import { contentBookName } from "../../../packages/seed-bible/seed-bible/managers/customContent/passages";
import type { TranslationBook } from "../../../packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";
import {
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

/**
 * The passages a query could mean, read the way the app reads a typed
 * reference. Each is its parts in order: one, or several for a verse list
 * ("1 Cor 15:3-8, 20").
 */
function findPassages(
  query: string,
  books: TranslationBook[]
): PassageNumbers[][] {
  const typed = parseVerseListCandidates(query, books);
  if (typed.length > 0) {
    return typed.map((parts) =>
      parts.map(({ bookId, ...numbers }) => ({ book: bookId, ...numbers }))
    );
  }

  // A reference inside a sentence ("What does John 3:16 mean?").
  const inText = scanVerseReferencesInText(query, books)[0];
  if (inText) return [[inText.ref]];

  // A book on its own is its first chapter. Under three letters is more
  // likely a word than a book ("a" would be Acts or Amos).
  const split = splitTypedVerseReference(query);
  if (
    split &&
    !split.chapterStr &&
    split.bookQuery.replace(/\P{L}/gu, "").length >= 3
  ) {
    return matchTypedBookName(split.bookQuery, books).map(
      ({ bookId, book }) => [
        { book: bookId, chapter: book?.firstChapterNumber ?? 1 },
      ]
    );
  }
  return [];
}

/** A passage's verses as a result id writes them: "16", "16-18" or "3-8,20". */
function versesText(parts: PassageNumbers[]): string | null {
  if (parts[0]?.verse === undefined) return null;
  return parts
    .map(({ verse, endVerse }) =>
      endVerse !== undefined && endVerse !== verse
        ? `${verse}-${endVerse}`
        : `${verse}`
    )
    .join(",");
}

export type Ref = [string, string, number, string | null];

export function makeResultId(
  translation: string,
  book: string,
  chapter: number,
  verses: string | null
): string {
  // Keep it simple and parseable
  return `${translation}:${book}:${chapter}:${verses ?? ""}`;
}

export function parseResultId(resultId: string): Ref {
  const parts = [...resultId.split(/:/, 4), "", "", "", ""].slice(0, 4);
  const [t = "", b = "", c = "", v] = parts;
  return [t, b, parseInt(c, 10), v || null];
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

export function passageTitle(
  translation: string,
  book: string,
  chapter: number,
  verses: string | null
): string {
  return `${book} ${chapter}${verses ? ":" + verses : ""} (${translation})`;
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
 * the book or the passage spans chapters.
 *
 * @param translation An API translation id to use instead of picking one from the query.
 */
export async function parseQueryToRefs(
  apiBase: string,
  query: string,
  translation?: string
): Promise<Ref[]> {
  const named = takeTranslationName(query);
  const translationId = translation ?? named.translation ?? DEFAULT_TRANSLATION;
  const books = await getBooks(apiBase, translationId);

  return findPassages(named.rest, books).map((parts) => {
    const { book, chapter, endChapter } = parts[0]!;
    if (!books.some(({ id }) => id === book)) {
      throw new Error(
        `${translationId} does not include ${contentBookName(book, books)}.`
      );
    }
    if (endChapter !== undefined && endChapter !== chapter) {
      throw new Error(
        `"${query.trim()}" spans more than one chapter. Ask for one chapter at a time.`
      );
    }
    return [translationId, book, chapter, versesText(parts)];
  });
}

/**
 * Reads the one passage a query names, or null when it names none. Throws,
 * with a message for the reader, when it could mean more than one book.
 */
export async function parseQueryToRef(
  apiBase: string,
  query: string,
  translation?: string
): Promise<Ref | null> {
  const refs = await parseQueryToRefs(apiBase, query, translation);
  if (refs.length <= 1) return refs[0] ?? null;

  const books = await getBooks(apiBase, refs[0]![0]);
  const options = refs.map(([, book, chapter, verses]) => {
    const name = contentBookName(book, books);
    return `${name} ${chapter}${verses ? ":" + verses : ""}`;
  });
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
  const bookId = typedBook ? findClosestBookId(typedBook) : null;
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
 * The chapter's verses, numbered, limited to `verses` when given: a verse
 * ("16"), a range ("16-18"), or a list of either ("3-8,20").
 */
export function extractVerses(
  simpleChapterJson: unknown,
  verses: string | null
): string {
  const ranges = verses?.split(",").map((part) => {
    const [start = "", end = start] = part.split("-", 2);
    return [parseInt(start, 10), parseInt(end, 10)] as const;
  });

  const lines: string[] = [];
  for (const item of simpleChapterVerses(simpleChapterJson)) {
    const num = item.number;
    if (ranges && !ranges.some(([start, end]) => num >= start && num <= end)) {
      continue;
    }
    lines.push(`${num}. ${item.text.trim()}`);
  }

  return lines.join("\n").trim();
}
