// Builds Seed Bible links in the form docs/integration-reference.md promises
// to keep working: https://seedbible.org/?book=JHN&chapter=3&verse=16
import { getChapterVerseCount } from "../../../packages/seed-bible/seed-bible/managers/bookChapterVerseCounts";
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
  /** Left out, Seed Bible picks the default for the reader's language. */
  translation?: string;
  lang?: string;
  theme?: (typeof THEMES)[number];
  fontSize?: (typeof FONT_SIZES)[number];
  uiSize?: (typeof UI_SIZES)[number];
  keepScreenAwake?: boolean;
  settingsView?: (typeof SETTINGS_VIEWS)[number];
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
 * Takes a session id, or the whole link copied from a session's share button.
 */
export function sessionIdFrom(value: string): string {
  const trimmed = value.trim();
  try {
    return new URL(trimmed).searchParams.get("sessionId") ?? trimmed;
  } catch {
    return trimmed;
  }
}

/**
 * A link that opens Seed Bible at the passage (or, with none, at the reader's
 * last place).
 *
 * Seed Bible opens one chapter at a time, so a passage that runs into the
 * next chapter opens at its start with the rest of that chapter highlighted,
 * and `note` says where it ends.
 */
export function seedBibleLink(
  passage: Passage | null,
  options: SeedBibleLinkOptions = {}
): SeedBibleLink {
  const params: [string, string][] = [];
  if (options.translation) params.push(["translation", options.translation]);

  let note: string | undefined;
  if (passage) {
    params.push(["book", passage.book]);
    params.push(["chapter", String(passage.chapter)]);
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
  }

  if (options.lang) params.push(["lang", options.lang]);
  if (options.theme) params.push(["app.themeId", options.theme]);
  if (options.fontSize) params.push(["app.fontSize", options.fontSize]);
  if (options.uiSize) params.push(["app.uiSize", options.uiSize]);
  if (options.keepScreenAwake) params.push(["app.keepScreenAwake", "true"]);
  if (options.settingsView) params.push(["settingsView", options.settingsView]);
  if (options.sessionId) {
    params.push(["sessionId", sessionIdFrom(options.sessionId)]);
  }
  if (options.embed) params.push(["embed", "minimal"]);
  if (options.extensionSet) params.push(["extensionSet", options.extensionSet]);
  for (const id of options.extensions ?? []) {
    params.push([`autoinstall-${id}`, "true"]);
  }

  const query = params.map(([k, v]) => `${encode(k)}=${encode(v)}`).join("&");
  return {
    url: query ? `${SEED_BIBLE_BASE}/?${query}` : `${SEED_BIBLE_BASE}/`,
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
