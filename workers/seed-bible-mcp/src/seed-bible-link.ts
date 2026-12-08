// Builds Seed Bible links in the app's own path form, the address the app
// itself shows and shares: https://seedbible.org/en/BSB/john/3?verse=16
import { getChapterVerseCount } from "../../../packages/seed-bible/seed-bible/managers/bookChapterVerseCounts";
import type { BookId } from "../../../packages/seed-bible/seed-bible/managers/BibleDataManager";
import {
  getDefaultTranslationForLanguage,
  resolveTranslationUiLanguage,
} from "../../../packages/seed-bible/seed-bible/managers/BibleReadingManager";
import { LANG_META } from "../../../packages/seed-bible/seed-bible/i18n/languageMeta";
import {
  DEFAULT_UI_LANGUAGE,
  buildReadingPath,
} from "../../../packages/seed-bible/seed-bible/managers/ReadingUrlPath";
import { formatVerses, spansChapters, type Passage } from "./passages";

export const SEED_BIBLE_BASE = "https://seedbible.org";

export const THEMES = ["light", "dark", "system"] as const;
export const FONT_SIZES = ["XS", "S", "M", "L", "XL", "XXL"] as const;
export const UI_SIZES = ["S", "M", "L", "XL"] as const;
export const SETTINGS_VIEWS = [
  "main",
  "display-and-theme",
  "extensions",
] as const;

export interface SeedBibleLinkOptions {
  /** Left out, the app's default translation for `lang`. */
  translation?: string;
  /** The interface language, the path's first segment (a code from {@link UI_LANGUAGES}). */
  lang?: string;
  theme?: (typeof THEMES)[number];
  fontSize?: (typeof FONT_SIZES)[number];
  uiSize?: (typeof UI_SIZES)[number];
  keepScreenAwake?: boolean;
  settingsView?: (typeof SETTINGS_VIEWS)[number];
  /** A session id, not a link: see {@link sessionIdFrom}. */
  sessionId?: string;
  embed?: boolean;
  /** Extension ids to install on arrival (`autoinstall-<id>=true`). */
  extensions?: string[];
  /** Where extensions hosted outside the app are listed (`extensionSet=`). */
  extensionSet?: string;
}

export interface SeedBibleLink {
  url: string;
  /** Set when the link can't show all of the passage. */
  note?: string;
}

// The integration reference writes verse lists with plain commas
// ("verse=28,31,38"); they're legal in a query, so keep them readable.
function encode(value: string): string {
  return encodeURIComponent(value).replace(/%2C/g, ",");
}

/**
 * Takes a session id, or the whole link copied from a session's share
 * button. Null for a link that names no session.
 */
export function sessionIdFrom(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return trimmed;
  }
  return url.searchParams.get("sessionId") || null;
}

/** Seed Bible's interface languages, by code. */
export const UI_LANGUAGES = Object.keys(LANG_META);

const englishLanguageNames = new Intl.DisplayNames(["en"], {
  type: "language",
});

/**
 * One of Seed Bible's interface languages, from its code ("es"), its own
 * name ("Español") or its English name ("Spanish"). Null for any other.
 */
export function uiLanguageFrom(value: string): string | null {
  const wanted = value.trim().toLowerCase();
  return (
    UI_LANGUAGES.find(
      (code) =>
        code === wanted ||
        LANG_META[code]!.display.toLowerCase() === wanted ||
        englishLanguageNames.of(code)?.toLowerCase() === wanted
    ) ?? null
  );
}

/** The language and translation a link opens in, as the app picks them. */
export function linkLanguageAndTranslation(options: {
  translation?: string;
  /** The translation's language code in the catalog (e.g. "spa"). */
  translationLanguage?: string;
  lang?: string;
}): { language: string; translation: string } {
  const lang = options.lang?.trim().toLowerCase() || undefined;
  if (options.translation) {
    return {
      language:
        lang ??
        resolveTranslationUiLanguage({
          translationLanguage: options.translationLanguage,
          translationId: options.translation,
          fallback: DEFAULT_UI_LANGUAGE,
        }),
      translation: options.translation,
    };
  }
  const language = lang ?? DEFAULT_UI_LANGUAGE;
  return {
    language,
    translation: getDefaultTranslationForLanguage(language).id,
  };
}

/**
 * A link that opens Seed Bible at the passage, in the app's own path form
 * (`/{lang}/{translation}/{book}/{chapter}`), with the verses and any other
 * options in the query.
 *
 * Without a translation, the link uses the app's default for `lang` (English
 * when that's left out too), since the path has to name one.
 *
 * Seed Bible opens one chapter at a time, so a passage that runs into the
 * next chapter opens at its start with the rest of that chapter highlighted,
 * and `note` says where it ends.
 */
export function seedBibleLink(
  passage: Passage,
  options: SeedBibleLinkOptions & { translationLanguage?: string } = {}
): SeedBibleLink {
  const { language, translation } = linkLanguageAndTranslation(options);
  const path = buildReadingPath({
    language,
    translationId: translation,
    bookId: passage.book as BookId,
    chapter: passage.chapter,
  });

  const params: [string, string][] = [];
  let note: string | undefined;
  if (spansChapters(passage)) {
    if (passage.verse) {
      const last = getChapterVerseCount(passage.book, passage.chapter);
      params.push([
        "verse",
        last && last > passage.verse
          ? `${passage.verse}-${last}`
          : String(passage.verse),
      ]);
    }
    const end = passage.endVerse
      ? `${passage.endChapter}:${passage.endVerse}`
      : `${passage.endChapter}`;
    note = `Seed Bible opens one chapter at a time, so this link opens ${passage.book} ${passage.chapter}. The passage continues to ${passage.book} ${end}.`;
  } else if (passage.verses.length > 0) {
    params.push(["verse", formatVerses(passage.verses)]);
  }

  if (options.theme) params.push(["app.themeId", options.theme]);
  if (options.fontSize) params.push(["app.fontSize", options.fontSize]);
  if (options.uiSize) params.push(["app.uiSize", options.uiSize]);
  if (options.keepScreenAwake) params.push(["app.keepScreenAwake", "true"]);
  if (options.settingsView) params.push(["settingsView", options.settingsView]);
  if (options.sessionId) params.push(["sessionId", options.sessionId]);
  if (options.embed) params.push(["embed", "minimal"]);
  if (options.extensionSet) params.push(["extensionSet", options.extensionSet]);
  for (const id of options.extensions ?? []) {
    params.push([`autoinstall-${id}`, "true"]);
  }

  const query = params.map(([k, v]) => `${encode(k)}=${encode(v)}`).join("&");
  return {
    url: `${SEED_BIBLE_BASE}${path}${query ? `?${query}` : ""}`,
    ...(note ? { note } : {}),
  };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** The `<iframe>` snippet from the integration reference's embedding section. */
export function seedBibleIframe(url: string, title: string): string {
  return [
    "<iframe",
    `  src="${escapeHtml(url)}"`,
    `  title="${escapeHtml(title)}"`,
    '  width="100%"',
    '  height="600"',
    '  style="border: 0"',
    "></iframe>",
  ].join("\n");
}
