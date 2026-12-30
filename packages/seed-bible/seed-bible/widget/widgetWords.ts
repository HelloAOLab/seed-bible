/** The badge's place for the name, which is never translated. */
const NAME_PLACEHOLDER = "{{name}}";

/** Each of the widget's own phrases, and the translation key it comes from. */
export const WIDGET_WORD_KEYS = {
  open: "widget-badge-open",
  add: "widget-badge-add",
  openShort: "widget-open-short",
  addShort: "widget-add-short",
  readChapter: "read-book-chapter-button",
  readPassage: "widget-read-passage",
  readBible: "read-the-bible",
  description: "widget-description",
  dismiss: "widget-dismiss",
  newTab: "opens-in-new-tab",
} as const;

/** The widget's own phrases in one language. */
export type WidgetWords = Record<keyof typeof WIDGET_WORD_KEYS, string> & {
  /** Seed Bible's code for the language, for `lang` in a link. */
  code: string;
  /**
   * The Bible that Seed Bible opens in this language, which has the books'
   * names in it. Missing for a language without one.
   */
  bible?: string;
};

/** By language, as `languageKey` writes it. English is always there. */
export type WidgetWordsByLanguage = { en: WidgetWords } & Partial<
  Record<string, WidgetWords>
>;

const RIGHT_TO_LEFT = ["ar", "fa", "he", "ps", "ug", "ur"];

/**
 * A language tag without its region, in the form browsers use: "es-MX" is
 * "es", and older or longer codes ("iw", "ind") are "he" and "id". Null when
 * it isn't a language tag.
 */
export function languageKey(tag: string): string | null {
  try {
    return Intl.getCanonicalLocales(tag)[0]?.split("-")[0] ?? null;
  } catch {
    return null;
  }
}

/** The first of `tags` the widget has words for, or English. */
export function pickWords(
  words: WidgetWordsByLanguage,
  tags: readonly (string | null | undefined)[]
): { words: WidgetWords; lang: string; dir: "ltr" | "rtl" } {
  for (const tag of [...tags, "en"]) {
    const lang = tag ? languageKey(tag) : null;
    const found = lang ? words[lang] : undefined;
    if (lang && found) {
      return {
        words: found,
        lang,
        dir: RIGHT_TO_LEFT.includes(lang) ? "rtl" : "ltr",
      };
    }
  }
  return { words: words.en, lang: "en", dir: "ltr" };
}

/** "Read 1 Kings 10", or "Read Romans 8:1-4". */
export const withPassage = (
  phrase: string,
  bookName: string,
  { chapter, verses }: { chapter: string; verses: string | null }
) =>
  phrase
    .replace("{{chapterNumber}}", verses ? `${chapter}:${verses}` : chapter)
    .replace("{{bookName}}", () => bookName);

export const SEED_BIBLE_NAME = "Seed Bible";

/** "Open in {{name}}" with the name in it. */
export const withName = (phrase: string, name: string) =>
  phrase.replace(NAME_PLACEHOLDER, () => name);

/**
 * What goes above and below the name on the badge. Languages that put the
 * verb last have it below.
 */
export function aroundName(phrase: string): { above: string; below: string } {
  const [above = "", below = ""] = phrase.split(NAME_PLACEHOLDER);
  return { above: above.trim(), below: below.trim() };
}
