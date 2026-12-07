import { LANG_META, UI_TO_BIBLE_LANGUAGE_CODES } from "../../i18n/languageMeta";
import type { ContentChapterEntry } from "./schema";

// The import worker uses this file too, so it imports only plain data.

/** Bible-API (ISO 639-3) code → the UI code it belongs to, first listed wins (`heb` → `he`). */
const UI_CODE_BY_BIBLE_CODE = new Map<string, string>();
for (const [ui, codes] of Object.entries(UI_TO_BIBLE_LANGUAGE_CODES)) {
  for (const code of codes) {
    if (!UI_CODE_BY_BIBLE_CODE.has(code)) {
      UI_CODE_BY_BIBLE_CODE.set(code, ui);
    }
  }
}

/** Codes that name no particular language: undetermined, several, none. */
const NOT_A_LANGUAGE = new Set(["und", "mul", "zxx", "mis"]);

/**
 * The language code to store for an item, from however a source spells it:
 * `"es-ES"`, `"en_US"`, `"spa"`, or Common Crawl's `"spa,eng"` (the first
 * is the main one). Known languages come back as the app's own code
 * (`"es"`); others as their bare code. Null when it names no language.
 */
export function normalizeContentLanguage(
  raw: string | null | undefined
): string | null {
  const first = raw?.split(",")[0]?.trim().toLowerCase().replace(/_/g, "-");
  const primary = first?.split("-")[0];
  if (!primary || !/^[a-z]{2,3}$/.test(primary)) {
    return null;
  }
  if (NOT_A_LANGUAGE.has(primary)) {
    return null;
  }
  if (LANG_META[primary]) {
    return primary;
  }
  return UI_CODE_BY_BIBLE_CODE.get(primary) ?? primary;
}

/** Lowercase, without accents, so "Español" and "espanol" match. */
function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase();
}

let codeByName: Map<string, string> | null = null;

/** Each of the app's languages by its own name ("Español") and its English one ("Spanish"). */
function languageNames(): Map<string, string> {
  if (codeByName) {
    return codeByName;
  }
  codeByName = new Map();
  let english: Intl.DisplayNames | null = null;
  try {
    english = new Intl.DisplayNames(["en"], { type: "language" });
  } catch {
    // Without it only the languages' own names are known.
  }
  for (const [code, meta] of Object.entries(LANG_META)) {
    for (const name of [meta.display, english?.of(code)]) {
      if (name && !codeByName.has(fold(name))) {
        codeByName.set(fold(name), code);
      }
    }
  }
  return codeByName;
}

/**
 * A language as a person typed it: a code (`"es"`, `"spa"`, `"es-MX"`) or
 * a name in English or in the language itself (`"Spanish"`, `"Español"`).
 * Null when it isn't one.
 */
export function parseLanguage(text: string): string | null {
  return (
    normalizeContentLanguage(text) ?? languageNames().get(fold(text)) ?? null
  );
}

/**
 * Every code a language goes by, so a UI code (`"es"`), a regional one
 * (`"es-MX"`) and a Bible translation's ISO 639-3 code (`"spa"`) all meet.
 */
function languageCodes(language: string): Set<string> {
  const code = language.trim().toLowerCase();
  const primary = code.split(/[-_]/)[0] || code;
  const ui = UI_CODE_BY_BIBLE_CODE.get(primary) ?? primary;
  return new Set([
    code,
    primary,
    ui,
    ...(UI_TO_BIBLE_LANGUAGE_CODES[ui] ?? []),
  ]);
}

export function sameLanguage(a: string, b: string): boolean {
  const codes = languageCodes(a);
  return [...languageCodes(b)].some((code) => codes.has(code));
}

/**
 * Whether a reader sees an entry, given the languages they read in (their
 * app language and their Bible translation's). An entry with no language,
 * or set to always show, is shown to everyone.
 */
export function isShownToReader(
  entry: Pick<ContentChapterEntry, "language" | "filter">,
  readerLanguages: readonly string[]
): boolean {
  if (entry.filter === "always" || !entry.language) {
    return true;
  }
  const languages = readerLanguages.filter((language) => language.trim());
  return (
    languages.length === 0 ||
    languages.some((language) => sameLanguage(entry.language!, language))
  );
}
