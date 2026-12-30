import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { DEFAULT_TRANSLATIONS_BY_LANGUAGE } from "../../packages/seed-bible/seed-bible/managers/defaultTranslation";
import {
  languageKey,
  WIDGET_WORD_KEYS,
  type WidgetWords,
  type WidgetWordsByLanguage,
} from "../../packages/seed-bible/seed-bible/widget/widgetWords";

const I18N_DIR = path.resolve(
  import.meta.dirname,
  "../../packages/seed-bible/seed-bible/i18n"
);

/**
 * The widget's phrases from every translation file. A language is left out
 * until all of them are translated, so the widget never mixes two.
 */
export function readWidgetWords(dir = I18N_DIR): WidgetWordsByLanguage {
  const byLanguage: Partial<Record<string, WidgetWords>> = {};
  for (const file of readdirSync(dir).filter((name) =>
    name.endsWith(".json")
  )) {
    const code = path.basename(file, ".json");
    const translations = JSON.parse(
      readFileSync(path.join(dir, file), "utf8")
    ) as Partial<Record<string, string>>;
    const phrases = Object.entries(WIDGET_WORD_KEYS).map(
      ([name, key]) => [name, translations[key]?.trim()] as const
    );
    const lang = languageKey(code);
    if (lang && phrases.every(([, phrase]) => phrase)) {
      byLanguage[lang] = {
        ...(Object.fromEntries(phrases) as Omit<WidgetWords, "code">),
        code,
        bible: DEFAULT_TRANSLATIONS_BY_LANGUAGE.get(code)?.id,
      };
    }
  }
  const { en } = byLanguage;
  if (!en) {
    throw new Error(`en.json in ${dir} is missing some of the widget's words.`);
  }
  return { ...byLanguage, en };
}
