// Helpers for talking to the Free Use Bible API.
import * as z from "zod/v4";
import { getChapterVerseCount } from "../../../packages/seed-bible/seed-bible/managers/bookChapterVerseCounts";
import {
  findPassageInText,
  formatLocation,
  getTranslationBooks,
  parseLocation,
  readPassage,
  spansChapters,
  type Passage,
  type ReadPassage,
} from "./passages";

export const DEFAULT_BIBLE_API_BASE = "https://bible.helloao.org/api";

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

const optionalString = z.string().optional().catch(undefined);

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

/** Translations Seed Bible opens that aren't in the Free Use Bible API (licensed from the Lockman Foundation). */
export const LINK_ONLY_TRANSLATIONS = ["NASB95", "NASB2020", "AMP"];

/**
 * Splits a translation named as the reference's last word off it ("Ps 23
 * WEB", "John 3:16 (Hebrew)", "Juan 3:16 spa_onbv"). Only the last word is
 * read, and only as a whole word, so "Hebrews 11" stays a reference.
 */
async function splitTranslation(
  apiBase: string,
  query: string
): Promise<{
  reference: string;
  translation?: string;
  /** A last word written like a translation id that isn't one ("KJV"). */
  unknown?: { word: string; reference: string };
}> {
  const m = /^(.*\S)\s+\(?([A-Za-z][\w-]*)\)?$/.exec(query.trim());
  if (!m) return { reference: query };
  const [, reference = "", word = ""] = m;
  const alias = TRANSLATION_ALIASES[word.toUpperCase()];
  if (alias) return { reference, translation: alias };
  const linkOnly = LINK_ONLY_TRANSLATIONS.find(
    (t) => t.toLowerCase() === word.toLowerCase()
  );
  if (linkOnly) return { reference, translation: linkOnly };
  // Translation ids are written like "eng_kjv" or "NASB2020"; a book name
  // ("Song of Songs", "1 John") never is, so those skip the catalog.
  if (word.includes("_") || /^[A-Z0-9]{3,}$/.test(word)) {
    const id = await resolveTranslationId(apiBase, word);
    if (id) return { reference, translation: id };
    return { reference: query, unknown: { word, reference } };
  }
  return { reference: query };
}

/**
 * Explains that a translation isn't known, suggesting ids that end in it
 * ("KJV" → eng_kjv) or use it as their short name.
 */
export async function unknownTranslationMessage(
  apiBase: string,
  translation: string
): Promise<string> {
  const word = translation.trim().toLowerCase();
  const translations = await getAvailableTranslations(apiBase).catch(() => []);
  const suggestions = translations
    .filter(
      (t) =>
        t.id.toLowerCase().endsWith(`_${word}`) ||
        t.shortName?.toLowerCase() === word
    )
    .map((t) => t.id)
    .slice(0, 5);
  const didYouMean =
    suggestions.length > 0
      ? ` Did you mean ${suggestions.slice(0, -1).join(", ")}${suggestions.length > 1 ? " or " : ""}${suggestions.at(-1)}?`
      : "";
  return `Unknown translation "${translation}".${didYouMean} Use listTranslations() to find available translation ids.`;
}

export interface PassageQuery extends ReadPassage {
  /** The translation the reference named, if it named one. */
  translation?: string;
}

export type PassageQueryResult =
  | ({ ok: true } & PassageQuery)
  | { ok: false; error: string };

/**
 * Reads a passage reference such as "John 3:16", "Ps 23 WEB" or "1 Cor
 * 15:3-8, 20".
 *
 * @param translation An API translation id that overrides one named in the
 * query, and whose book names ("Juan") are understood.
 */
export async function parsePassageQuery(
  apiBase: string,
  query: string,
  translation?: string
): Promise<PassageQueryResult> {
  const split = await splitTranslation(apiBase, query);
  const named = translation ?? split.translation;
  const english = await getTranslationBooks(apiBase, "BSB");
  let result = readPassage(split.reference, [english]);
  if (!result.ok && named && named !== "BSB") {
    const local = await getTranslationBooks(apiBase, named).catch(() => null);
    if (local) result = readPassage(split.reference, [english, local]);
  }
  // "John 3:16 KJV": a reference followed by a translation that isn't
  // known. Read in another translation, the reader would get the wrong text.
  if (!result.ok && split.unknown && !translation) {
    if (readPassage(split.unknown.reference, [english]).ok) {
      return {
        ok: false,
        error: await unknownTranslationMessage(apiBase, split.unknown.word),
      };
    }
  }
  if (!result.ok) {
    const found = findPassageInText(split.reference, english);
    if (found) result = { ok: true, ...found };
  }
  return result.ok && named ? { ...result, translation: named } : result;
}

/** Splits several references ("John 3:16; Romans 8:28") into one each. */
export function splitReferences(query: string): string[] {
  return query
    .split(/[;\n]/)
    .map((part) => part.trim())
    .filter(Boolean);
}

// A stand-in for a chapter's last verse when the static table doesn't know
// the book. The text tools read verses up to it, so any number past the end
// works.
const UNKNOWN_LAST_VERSE = 999;

export function makeResultId(translation: string, passage: Passage): string {
  // A passage crossing chapters with a verse at either end is written with
  // both ("8:38-9:39", not "8:38-9"), which parseLocation reads unambiguously.
  if (
    spansChapters(passage) &&
    (passage.verse !== undefined || passage.endVerse !== undefined)
  ) {
    const endVerse =
      passage.endVerse ??
      getChapterVerseCount(passage.book, passage.endChapter) ??
      UNKNOWN_LAST_VERSE;
    return `${translation}:${passage.book}:${passage.chapter}:${passage.verse ?? 1}-${passage.endChapter}:${endVerse}`;
  }
  const location = formatLocation(passage);
  // A whole chapter keeps the trailing colon ids had before ("BSB:JHN:3:").
  const tail = location.includes(":") ? "" : ":";
  return `${translation}:${passage.book}:${location}${tail}`;
}

/**
 * Reads a result id from {@link makeResultId}. Ids made before verse lists
 * ("BSB:JHN:3:16", "BSB:JHN:3:") read the same way.
 */
export function parseResultId(
  resultId: string
): { translation: string; passage: Passage } | null {
  const m = /^([^:]+):([^:]+):(.+?):?$/.exec(resultId.trim());
  if (!m) return null;
  const passage = parseLocation(m[2]!, m[3]!);
  return passage ? { translation: m[1]!, passage } : null;
}

export function chapterUrl(
  apiBase: string,
  translation: string,
  book: string,
  chapter: number
): string {
  return `${apiBase}/${translation}/${book}/${chapter}.json`;
}

export function passageTitle(
  translation: string | undefined,
  passage: Passage
): string {
  const title = `${passage.book} ${formatLocation(passage)}`;
  return translation ? `${title} (${translation})` : title;
}

/**
 * A translation's language code in the catalog ("spa"), or undefined when
 * it isn't there (or the catalog can't be reached).
 */
export async function translationLanguage(
  apiBase: string,
  translation: string | undefined
): Promise<string | undefined> {
  if (!translation) return undefined;
  const translations = await getAvailableTranslations(apiBase).catch(() => []);
  return translations.find((t) => t.id === translation)?.language;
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

/** The most chapters the text tools return at once. */
export const MAX_TEXT_CHAPTERS = 5;

/** The verses a passage covers, chapter by chapter (`to` is Infinity for "to the chapter's end"). */
function passageChapters(
  passage: Passage
): { chapter: number; from: number; to: number }[] {
  if (!spansChapters(passage)) {
    if (passage.verses.length === 0) {
      return [{ chapter: passage.chapter, from: 1, to: Infinity }];
    }
    return passage.verses.map(([from, to]) => ({
      chapter: passage.chapter,
      from,
      to,
    }));
  }
  const chapters = [];
  for (let c = passage.chapter; c <= passage.endChapter; c++) {
    chapters.push({
      chapter: c,
      from: c === passage.chapter ? (passage.verse ?? 1) : 1,
      to: c === passage.endChapter ? (passage.endVerse ?? Infinity) : Infinity,
    });
  }
  return chapters;
}

export class PassageTooLongError extends Error {}

/**
 * The passage's text, one verse per line ("16. For God so loved…"). Lines
 * name the chapter too ("9:1. …") when the passage covers more than one.
 * Missing verses are skipped.
 */
export async function fetchPassageText(
  apiBase: string,
  translation: string,
  passage: Passage
): Promise<string> {
  const parts = passageChapters(passage);
  const chapters = [...new Set(parts.map((p) => p.chapter))];
  if (chapters.length > MAX_TEXT_CHAPTERS) {
    throw new PassageTooLongError(
      `${passageTitle(undefined, passage)} covers ${chapters.length} chapters; ask for at most ${MAX_TEXT_CHAPTERS} at a time.`
    );
  }
  const verses = new Map(
    await Promise.all(
      chapters.map(
        async (c) =>
          [
            c,
            simpleChapterVerses(
              await fetchSimpleChapterJson(
                apiBase,
                translation,
                passage.book,
                c
              )
            ),
          ] as const
      )
    )
  );

  const lines: string[] = [];
  for (const { chapter, from, to } of parts) {
    for (const item of verses.get(chapter) ?? []) {
      if (item.number < from || item.number > to) continue;
      const label =
        chapters.length > 1 ? `${chapter}:${item.number}` : `${item.number}`;
      lines.push(`${label}. ${item.text.trim()}`);
    }
  }
  return lines.join("\n").trim();
}
