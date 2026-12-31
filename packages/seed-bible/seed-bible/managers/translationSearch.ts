import type { AIProviderFunctionTool, AIToolCallContext } from "./AIManager";
import { generateFunctionTool } from "./AIManager";
import {
  DEFAULT_TRANSLATIONS_BY_LANGUAGE,
  UI_TO_BIBLE_LANGUAGE_CODES,
  type BibleReadingState,
} from "./BibleReadingManager";
import type { Translation, TranslationBooks } from "./FreeUseBibleAPI";
import { translationCode, translationShortLabel } from "./translationGrouping";
import { z } from "zod";

/** How many translations a search returns unless the agent asks for more. */
const DEFAULT_SEARCH_LIMIT = 8;
/** Hard cap so a broad query (every English Bible) cannot flood the model. */
const MAX_SEARCH_LIMIT = 20;
/**
 * How many translations to name in a prompt for an agent that cannot call
 * tools. Past this, the note says the list is incomplete instead of pretending
 * it is the whole catalog.
 */
const MAX_PROMPT_LISTED = 24;
/** Ids the app already treats as the default Bible for a UI language. */
const DEFAULT_TRANSLATION_IDS = new Set(
  Array.from(DEFAULT_TRANSLATIONS_BY_LANGUAGE.values(), (entry) => entry.id)
);

export interface TranslationSearchHit {
  id: string;
  name: string;
  englishName: string;
  shortName: string;
  language: string;
  languageName: string | null;
  languageEnglishName: string | null;
  numberOfBooks: number;
}

export interface TranslationSearchResult {
  query: string;
  /** How many catalog rows matched, before the limit. */
  total: number;
  translations: TranslationSearchHit[];
}

export interface ResolvedTranslationSuggestions {
  shown: Translation[];
  rejected: string[];
}

function primaryUiLanguage(language: string): string {
  const primary = language.trim().toLowerCase().split(/[-_]/)[0];
  return primary || language.trim().toLowerCase();
}

/**
 * Bible-API language codes a UI locale (or a code the agent typed) refers to.
 * "fr" and "fra" both need to find French rows, whose `language` is `fra`.
 */
function languageCodesForQuery(query: string): Set<string> {
  const q = query.trim().toLowerCase();
  const codes = new Set<string>();
  if (!q) {
    return codes;
  }
  codes.add(q);
  const primary = primaryUiLanguage(q);
  codes.add(primary);
  const mapped = UI_TO_BIBLE_LANGUAGE_CODES[primary];
  if (mapped) {
    for (const code of mapped) {
      codes.add(code.toLowerCase());
    }
  }
  const preferred = DEFAULT_TRANSLATIONS_BY_LANGUAGE.get(primary)?.language;
  if (preferred) {
    codes.add(preferred.toLowerCase());
  }
  return codes;
}

function scoreTranslation(translation: Translation, query: string): number {
  const q = query.trim().toLowerCase();
  if (!q) {
    return 0;
  }

  const id = translation.id.toLowerCase();
  const shortName = translation.shortName?.toLowerCase() ?? "";
  const name = translation.name.toLowerCase();
  const englishName = translation.englishName.toLowerCase();
  const language = translation.language.toLowerCase();
  const languageName = translation.languageName?.toLowerCase() ?? "";
  const languageEnglishName =
    translation.languageEnglishName?.toLowerCase() ?? "";

  let score = 0;
  const bump = (value: number) => {
    if (value > score) {
      score = value;
    }
  };

  if (id === q || shortName === q) {
    bump(100);
  }
  if (
    language === q ||
    (languageName && languageName === q) ||
    (languageEnglishName && languageEnglishName === q)
  ) {
    bump(90);
  }
  if (languageCodesForQuery(q).has(language)) {
    bump(80);
  }

  // Single letters match hundreds of names. Substring matching starts at two
  // characters; exact id / short name / language still match above.
  if (q.length >= 2) {
    if (shortName.startsWith(q) || id.startsWith(q)) {
      bump(60);
    }
    if (
      name.includes(q) ||
      englishName.includes(q) ||
      shortName.includes(q) ||
      id.includes(q)
    ) {
      bump(40);
    }
    if (
      (languageName && languageName.includes(q)) ||
      (languageEnglishName && languageEnglishName.includes(q))
    ) {
      bump(30);
    }
  }

  return score;
}

function toSearchHit(translation: Translation): TranslationSearchHit {
  return {
    id: translation.id,
    name: translation.name,
    englishName: translation.englishName,
    shortName: translationCode(translation),
    language: translation.language,
    languageName: translation.languageName ?? null,
    languageEnglishName: translation.languageEnglishName ?? null,
    numberOfBooks: translation.numberOfBooks,
  };
}

/**
 * Finds catalog translations by language, name, or short name.
 *
 * Short names are not unique (`WBT` is used by hundreds of translations, and
 * `KJV` in the catalog is Thai). Each hit includes its language so the agent
 * can tell those apart instead of guessing a translation we do not have.
 */
export function searchTranslationCatalog(
  catalog: readonly Translation[],
  query: string,
  limit = DEFAULT_SEARCH_LIMIT
): TranslationSearchResult {
  const trimmed = query.trim();
  const capped = Math.min(
    MAX_SEARCH_LIMIT,
    Math.max(1, Math.floor(limit) || DEFAULT_SEARCH_LIMIT)
  );
  if (!trimmed) {
    return { query: trimmed, total: 0, translations: [] };
  }

  const ranked = catalog
    .map((translation) => ({
      translation,
      score: scoreTranslation(translation, trimmed),
    }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => {
      if (b.score !== a.score) {
        return b.score - a.score;
      }
      // A language query ties hundreds of rows. Prefer the translation this
      // app already defaults to for that language, then a complete Bible,
      // and only then alphabetical order.
      const byDefault =
        Number(DEFAULT_TRANSLATION_IDS.has(b.translation.id)) -
        Number(DEFAULT_TRANSLATION_IDS.has(a.translation.id));
      if (byDefault !== 0) {
        return byDefault;
      }
      const aComplete = a.translation.numberOfBooks >= 66 ? 0 : 1;
      const bComplete = b.translation.numberOfBooks >= 66 ? 0 : 1;
      if (aComplete !== bComplete) {
        return aComplete - bComplete;
      }
      const byShort = translationShortLabel(a.translation).localeCompare(
        translationShortLabel(b.translation)
      );
      if (byShort !== 0) {
        return byShort;
      }
      return a.translation.id.localeCompare(b.translation.id);
    });

  return {
    query: trimmed,
    total: ranked.length,
    translations: ranked
      .slice(0, capped)
      .map((entry) => toSearchHit(entry.translation)),
  };
}

function findById(
  catalog: readonly Translation[],
  token: string
): Translation | undefined {
  const q = token.trim().toLowerCase();
  if (!q) {
    return undefined;
  }
  return catalog.find((translation) => translation.id.toLowerCase() === q);
}

function findUniqueByShortName(
  catalog: readonly Translation[],
  token: string
): Translation | undefined {
  const q = token.trim().toLowerCase();
  if (!q) {
    return undefined;
  }
  const matches = catalog.filter(
    (translation) => translation.shortName?.toLowerCase() === q
  );
  return matches.length === 1 ? matches[0] : undefined;
}

/**
 * Keeps only translations the catalog actually contains, in the order the
 * agent asked for. A short name is accepted when exactly one translation uses
 * it; a shared short name is rejected so the agent has to pass a real id.
 */
export function resolveSuggestedTranslations(
  catalog: readonly Translation[],
  requested: readonly string[],
  limit = requested.length
): ResolvedTranslationSuggestions {
  const capped = Math.max(1, Math.floor(limit) || requested.length);
  const shown: Translation[] = [];
  const rejected: string[] = [];
  const seen = new Set<string>();

  for (const token of requested) {
    if (shown.length >= capped) {
      break;
    }
    const match =
      findById(catalog, token) ?? findUniqueByShortName(catalog, token);
    if (!match) {
      const trimmed = token.trim();
      if (trimmed) {
        rejected.push(trimmed);
      }
      continue;
    }
    if (seen.has(match.id)) {
      continue;
    }
    seen.add(match.id);
    shown.push(match);
  }

  return { shown, rejected };
}

/** Banner name: "Louis Segond (LSG)". The short name alone when it is the name. */
export function translationSuggestionLabel(translation: Translation): string {
  const title = translation.englishName || translation.name || translation.id;
  const { shortName } = translation;
  if (!shortName) {
    return title;
  }
  if (title.toLowerCase() === shortName.toLowerCase()) {
    return shortName;
  }
  return `${title} (${shortName})`;
}

/**
 * A name safe to drop into the banner. Tool calls sometimes pass a stray
 * brace from their JSON (`}`) instead of a translation name.
 */
export function readableTranslationRequest(value: string): string | null {
  const cleaned = value.replace(/[{}]/g, "").trim();
  if (!cleaned || cleaned.length > 80) {
    return null;
  }
  if (!/[\p{Letter}\p{Number}]/u.test(cleaned)) {
    return null;
  }
  return cleaned;
}

/**
 * The name to show in "NIV isn't available" when `unavailable` is not already
 * this translation. An exact request stays a plain switch question.
 */
export function suggestionUnavailableLabel(
  translation: Translation,
  unavailable: string | null | undefined
): string | null {
  const raw = readableTranslationRequest(unavailable ?? "");
  if (!raw) {
    return null;
  }
  const q = raw.toLowerCase();
  const known = [
    translation.id,
    translation.shortName,
    translation.name,
    translation.englishName,
  ];
  if (known.some((value) => value?.trim().toLowerCase() === q)) {
    return null;
  }
  return raw;
}

function summarizeTranslations(translations: readonly Translation[]): {
  list: string;
  truncated: boolean;
} {
  const sorted = [...translations].sort((a, b) => {
    const aComplete = a.numberOfBooks >= 66 ? 0 : 1;
    const bComplete = b.numberOfBooks >= 66 ? 0 : 1;
    if (aComplete !== bComplete) {
      return aComplete - bComplete;
    }
    const byShort = translationShortLabel(a).localeCompare(
      translationShortLabel(b)
    );
    if (byShort !== 0) {
      return byShort;
    }
    return a.id.localeCompare(b.id);
  });
  const shown = sorted.slice(0, MAX_PROMPT_LISTED);
  const extra = sorted.length - shown.length;
  const list = shown
    .map(
      (translation) =>
        `${translationShortLabel(translation)} (${translation.id})`
    )
    .join(", ");
  if (extra > 0) {
    return { list: `${list}, and ${extra} more`, truncated: true };
  }
  return { list, truncated: false };
}

function languageLabel(translations: readonly Translation[]): string {
  const first = translations[0];
  return (
    first?.languageEnglishName ||
    first?.languageName ||
    first?.language ||
    "this language"
  );
}

/**
 * A short catalog note for agents that cannot call tools. Names the
 * translations in the reader's UI language, and in the open tab's language
 * when that is different, so the agent does not invent an NIV we do not have.
 */
export function formatAvailableTranslationsNote(
  catalog: readonly Translation[],
  uiLanguage: string,
  activeTranslationLanguage?: string | null
): string | null {
  const sections: string[] = [];
  const uiCodes = languageCodesForQuery(uiLanguage);
  const uiMatches = catalog.filter((translation) =>
    uiCodes.has(translation.language.toLowerCase())
  );
  if (uiMatches.length > 0) {
    const summary = summarizeTranslations(uiMatches);
    const advice = summary.truncated
      ? "More translations exist in this language than are listed. Do not invent a name that is not listed here."
      : "Only recommend translations from this list.";
    sections.push(
      `Translations available in ${languageLabel(uiMatches)}: ${summary.list}. ${advice}`
    );
  }

  const active = activeTranslationLanguage?.trim().toLowerCase();
  if (active && !uiCodes.has(active)) {
    const activeMatches = catalog.filter(
      (translation) => translation.language.toLowerCase() === active
    );
    if (activeMatches.length > 0) {
      const summary = summarizeTranslations(activeMatches);
      const advice = summary.truncated
        ? "More translations exist in this language than are listed. Do not invent a name that is not listed here."
        : "Only recommend translations from this list.";
      sections.push(
        `Translations available in ${languageLabel(activeMatches)} (the open tab): ${summary.list}. ${advice}`
      );
    }
  }

  return sections.length > 0 ? sections.join(" ") : null;
}

/**
 * Switches the open tab to `translationId`, staying on the current chapter
 * when that translation includes the book. A New Testament-only translation
 * does not contain Genesis, so that case opens the translation's first book
 * instead of failing the tap.
 *
 * Returns whether the tab is on the requested translation afterwards.
 */
export async function switchReaderToTranslation(options: {
  readingState: BibleReadingState;
  getTranslationBooks: (translationId: string) => Promise<TranslationBooks>;
  translationId: string;
}): Promise<boolean> {
  const { readingState, getTranslationBooks, translationId } = options;
  if (readingState.translationId.peek() === translationId) {
    return true;
  }

  const bookId = readingState.bookId.peek();
  const chapterNumber = readingState.chapterNumber.peek();
  if (!bookId) {
    await readingState.selectTranslation(translationId);
    return readingState.translationId.peek() === translationId;
  }

  let books: TranslationBooks;
  try {
    books = await getTranslationBooks(translationId);
  } catch {
    return false;
  }

  const book = books.books.find((entry) => entry.id === bookId);
  if (!book) {
    await readingState.selectTranslation(translationId);
    return readingState.translationId.peek() === translationId;
  }

  await readingState.selectTranslationAndChapter(
    translationId,
    bookId,
    chapterNumber
  );
  return readingState.translationId.peek() === translationId;
}

const searchTranslationsParameters = z.object({
  query: z
    .string()
    .describe(
      "Language name (French), UI code (fr), Bible-API language code (fra), translation name, or short name (LSG). Short names are not unique."
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(MAX_SEARCH_LIMIT)
    .optional()
    .describe(
      `Maximum hits to return (default ${DEFAULT_SEARCH_LIMIT}, max ${MAX_SEARCH_LIMIT}). The result's total may be higher; narrow the query when it is.`
    ),
});

const suggestTranslationParameters = z.object({
  id: z
    .string()
    .min(1)
    .describe(
      "One translation id from searchTranslations. A short name is accepted only when exactly one translation uses it."
    ),
  unavailable: z
    .string()
    .min(1)
    .optional()
    .describe(
      "The name the user asked for when it is not in the catalog, such as NIV. Omit this when id is exactly what they asked for."
    ),
});

export interface ShownTranslationSuggestion {
  id: string;
  label: string;
  shortName: string;
  unavailable: string | null;
}

/**
 * Core agent tools for looking up the real translation catalog and asking the
 * reader to confirm one switch.
 */
export function createTranslationAgentTools(deps: {
  loadCatalog: () => Promise<readonly Translation[]>;
  /**
   * Shows the confirmation banner on the chat that called the tool
   * (`call.chatId`), falling back to the selected chat. Throw when there is
   * no chat to show it on; the tool reports that to the agent instead of
   * claiming the banner was shown. Does not change the reader.
   */
  showTranslationSuggestion: (
    suggestion: ShownTranslationSuggestion,
    call?: AIToolCallContext
  ) => void;
}): AIProviderFunctionTool[] {
  const searchTranslations = generateFunctionTool({
    name: "searchTranslations",
    description:
      "Looks up Bible translations this app can actually open, by language or name. Call this before recommending a translation, then call suggestTranslation with one id from the results when the reader should be asked to switch. Each hit includes its id, shortName, and language. Only these translations exist. Do not invent others (for example NIV) when they are absent. Short names are not unique, so read the language on each hit.",
    parameters: searchTranslationsParameters,
    function: async (args) => {
      let catalog: readonly Translation[];
      try {
        catalog = await deps.loadCatalog();
      } catch (err) {
        return `error: ${err instanceof Error ? err.message : String(err)}`;
      }
      return searchTranslationCatalog(catalog, args.query, args.limit);
    },
  });

  const suggestTranslation = generateFunctionTool({
    name: "suggestTranslation",
    description:
      "Asks the reader to confirm switching the open Bible tab to one catalog translation. Call searchTranslations first and pass one id it returned. Also say in your reply what you are suggesting. Nothing switches until the reader taps Switch. If they asked for a translation that is not in the catalog, pass that name as unavailable and pass the closest real id; the banner then says the request is not available. Unknown ids are rejected. Calling this again replaces the banner.",
    parameters: suggestTranslationParameters,
    function: async (args, call) => {
      let catalog: readonly Translation[];
      try {
        catalog = await deps.loadCatalog();
      } catch (err) {
        return `error: ${err instanceof Error ? err.message : String(err)}`;
      }

      const { shown, rejected } = resolveSuggestedTranslations(catalog, [
        args.id,
      ]);
      const translation = shown[0];
      if (!translation) {
        return {
          suggested: null,
          rejected,
          error:
            "That translation is not in the catalog. Call searchTranslations and pass an id it returns.",
        };
      }

      const suggestion: ShownTranslationSuggestion = {
        id: translation.id,
        label: translationSuggestionLabel(translation),
        shortName: translationShortLabel(translation),
        unavailable: suggestionUnavailableLabel(translation, args.unavailable),
      };
      try {
        deps.showTranslationSuggestion(suggestion, call);
      } catch (err) {
        return `error: ${err instanceof Error ? err.message : String(err)}`;
      }

      return { suggested: suggestion, rejected };
    },
  });

  return [searchTranslations.tool, suggestTranslation.tool];
}
