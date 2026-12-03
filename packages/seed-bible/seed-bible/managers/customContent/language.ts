import { bibleLanguageCodesForUi } from "../BibleReadingManager";
import type { ContentChapterEntry } from "./schema";

/**
 * Every code a language goes by, so a UI code (`"es"`), a regional one
 * (`"es-MX"`) and a Bible translation's ISO 639-3 code (`"spa"`) all meet.
 */
function languageCodes(language: string): Set<string> {
  const code = language.trim().toLowerCase();
  const primary = code.split(/[-_]/)[0] || code;
  return new Set([
    code,
    primary,
    ...bibleLanguageCodesForUi(primary).map((c) => c.toLowerCase()),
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
