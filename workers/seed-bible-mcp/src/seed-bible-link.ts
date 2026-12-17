// Builds Seed Bible links in the form the integration reference
// (docs/integration-reference.md) documents and promises to keep working:
// https://seedbible.org/?translation=BSB&book=JHN&chapter=3&verse=16
import { getChapterVerseCount } from "../../../packages/seed-bible/seed-bible/managers/bookChapterVerseCounts";
import {
  sectionNumbers,
  sectionsOf,
  type Passage,
  type PassageSection,
} from "./bible";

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
  /** Left out, Seed Bible picks one from the reader's language. */
  translation?: string;
  /** The language of Seed Bible's menus, as the app writes it ("es", "ind"). */
  lang?: string;
  theme?: (typeof THEMES)[number];
  fontSize?: (typeof FONT_SIZES)[number];
  uiSize?: (typeof UI_SIZES)[number];
  keepScreenAwake?: boolean;
  settingsView?: (typeof SETTINGS_VIEWS)[number];
  /** A session id, not a link: see {@link sessionIdFrom}. */
  sessionId?: string;
  embed?: boolean;
  /** Extension ids to install when the link opens (`autoinstall-<id>=true`). */
  extensions?: string[];
  /** Where extensions published outside Seed Bible are listed (`extensionSet=`). */
  extensionSet?: string;
  /** A Custom Branding to open with, as `recordName.id` (`customization=`). */
  customization?: string;
}

export interface SeedBibleLink {
  title: string;
  url: string;
  /** Set when the link can't show all of the passage. */
  note?: string;
}

// The integration reference writes verse lists with plain commas
// ("verse=28,31,38"); they're legal in a query, so keep them readable.
function encode(value: string): string {
  return encodeURIComponent(value).replace(/%2C/g, ",");
}

// Seed Bible's session ids are "session-<uuid>"; this only keeps out text
// that can't be one.
const SESSION_ID = /^[\w-]+$/;

/**
 * Takes a session id, or the whole link copied from a session's share
 * button (with or without "https://"). Null for a link that names no
 * session, or text that isn't an id.
 */
export function sessionIdFrom(value: string): string | null {
  const trimmed = value.trim();
  if (/[/?]/.test(trimmed)) {
    let url: URL;
    try {
      url = new URL(
        /^[a-z][\w+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`
      );
    } catch {
      return null;
    }
    const id = url.searchParams.get("sessionId")?.trim();
    return id && SESSION_ID.test(id) ? id : null;
  }
  return SESSION_ID.test(trimmed) ? trimmed : null;
}

/**
 * Links that open Seed Bible at a passage with its verses highlighted, one
 * for each section of it ("John 3:16-18, 4:1" gives two).
 *
 * Seed Bible shows one chapter at a time, so a section that runs into a
 * later chapter opens at its start, highlighted to the end of that chapter,
 * and `note` says where it ends.
 *
 * @param bookName The book's name for notes ("Romans"); defaults to its id.
 */
export function seedBibleLinks(
  passage: Passage,
  options: SeedBibleLinkOptions = {},
  bookName: string = passage.book
): SeedBibleLink[] {
  return sectionsOf(passage).map((section) =>
    sectionLink(passage.book, section, options, bookName)
  );
}

function sectionLink(
  book: string,
  section: PassageSection,
  options: SeedBibleLinkOptions,
  bookName: string
): SeedBibleLink {
  const { chapter, endChapter, verses } = section;
  let continuesTo = endChapter ? String(endChapter) : undefined;
  // `verse=` only takes verses of the chapter it opens, so "38-9:2" becomes
  // 38 to the end of chapter 8.
  const verse = verses
    ?.split(",")
    .map((item) => {
      const across = /^(\d+)-(\d+:\d+)$/.exec(item);
      if (!across) return item;
      const [, start = "", end = ""] = across;
      continuesTo = end;
      const last = getChapterVerseCount(book, chapter);
      return last && last > Number(start) ? `${start}-${last}` : start;
    })
    .join(",");

  const params: [string, string][] = [];
  if (options.translation) params.push(["translation", options.translation]);
  params.push(["book", book], ["chapter", String(chapter)]);
  if (verse) params.push(["verse", verse]);
  if (options.lang) params.push(["lang", options.lang]);
  if (options.theme) params.push(["app.themeId", options.theme]);
  if (options.fontSize) params.push(["app.fontSize", options.fontSize]);
  if (options.uiSize) params.push(["app.uiSize", options.uiSize]);
  if (options.keepScreenAwake) params.push(["app.keepScreenAwake", "true"]);
  if (options.settingsView) params.push(["settingsView", options.settingsView]);
  if (options.sessionId) params.push(["sessionId", options.sessionId]);
  if (options.embed) params.push(["embed", "minimal"]);
  if (options.extensionSet) params.push(["extensionSet", options.extensionSet]);
  if (options.customization) {
    params.push(["customization", options.customization]);
  }
  for (const id of options.extensions ?? []) {
    params.push([`autoinstall-${id}`, "true"]);
  }

  const query = params.map(([k, v]) => `${encode(k)}=${encode(v)}`).join("&");
  return {
    title: `${book} ${sectionNumbers(section)}${options.translation ? ` (${options.translation})` : ""}`,
    url: `${SEED_BIBLE_BASE}/?${query}`,
    ...(continuesTo
      ? {
          note: `Seed Bible shows one chapter at a time, so this link opens ${bookName} ${chapter}. The passage continues to ${bookName} ${continuesTo}.`,
        }
      : {}),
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
