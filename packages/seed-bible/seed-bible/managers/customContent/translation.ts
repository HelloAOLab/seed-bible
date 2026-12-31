import type { Translation } from "../FreeUseBibleAPI";
import { normalizeContentLanguage } from "./language";

type TranslationInfo = Pick<Translation, "id" | "shortName" | "language">;

/**
 * The translation `value` names, as typed in a CSV: its id (`"BSB"`,
 * `"spa_rvg"`) or its short name (`"RVR1960"`), in any letter case. A short
 * name more than one translation shares names none of them.
 */
export function findTranslation<T extends TranslationInfo>(
  value: string,
  translations: readonly T[]
): T | null {
  const wanted = value.trim().toLowerCase();
  if (!wanted) {
    return null;
  }
  const byId = translations.find((t) => t.id.toLowerCase() === wanted);
  if (byId) {
    return byId;
  }
  const byShortName = translations.filter(
    (t) => t.shortName?.trim().toLowerCase() === wanted
  );
  return byShortName.length === 1 ? byShortName[0]! : null;
}

/** A translation's language as items store it (`"es"` for `"spa"`). */
export function translationLanguage(
  translation: Pick<Translation, "language">
): string | null {
  return normalizeContentLanguage(translation.language);
}
