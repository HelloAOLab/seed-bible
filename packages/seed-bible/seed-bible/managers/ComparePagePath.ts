import { parseSingleVerseReference } from "./parseVerseReference";
import type { VerseRef } from "./PlaylistManager";
import { COMPARE_PAGE_PATH_SEGMENT, splitPathSegments } from "./ReadingUrlPath";

export { COMPARE_PAGE_PATH_SEGMENT };

/**
 * Most passages one Compare page shows. Three columns cover the Woven Torah;
 * a fourth leaves room to compare one passage across four translations.
 */
export const MAX_COMPARE_PASSAGES = 4;

/** Separates the passages in the path's `{references}` segment. */
const REFERENCE_SEPARATOR = "+";

/**
 * Query param listing each passage's translation, in passage order and
 * separated by commas. An empty entry (or a missing param) means the
 * reader's own translation.
 */
export const COMPARE_TRANSLATIONS_PARAM = "translations";

/** Query param choosing how the passages are laid out. */
export const COMPARE_LAYOUT_PARAM = "layout";

/**
 * `"columns"` puts the passages side by side while the screen has room for
 * them (one column on a phone); `"stacked"` always puts them one above the
 * other.
 */
export type CompareLayout = "columns" | "stacked";

export interface ComparePassage {
  ref: VerseRef;
  /** The passage's own translation, or null for the reader's. */
  translationId: string | null;
}

export interface ParsedComparePagePath {
  language: string;
  /**
   * The passages the path names, in order. Unreadable references are left
   * out, so this can be empty (a path like `/en/compare/nonsense`).
   */
  passages: ComparePassage[];
  layout: CompareLayout;
}

/**
 * Parses one reference from the path, in either OSIS form
 * (`JHN.3.16-18`, `1John.3`) or traditional form (`John 3:16-18`, `JHN 3`).
 * Book names are matched in English or by book id, since the path is read
 * before any translation's own book names are loaded.
 */
export function parseCompareReference(input: string): VerseRef | null {
  const trimmed = input.trim();
  return trimmed ? parseSingleVerseReference(trimmed) : null;
}

/**
 * Parses the Compare page's path, `/{lang}/compare/{references}`, with its
 * `?translations=` and `?layout=` query params. `{references}` is one or more
 * references joined by `+` (e.g. `JHN 3+MAT 1+REV 1`). Returns null when the
 * path isn't the Compare page at all.
 */
export function parseComparePagePath(
  url: URL,
  basePath: string
): ParsedComparePagePath | null {
  const segments = splitPathSegments(url.pathname, basePath);
  if (segments.length !== 3) {
    return null;
  }
  const [language, pageSeg, referencesSeg] = segments as [
    string,
    string,
    string,
  ];
  if (pageSeg.toLowerCase() !== COMPARE_PAGE_PATH_SEGMENT) {
    return null;
  }

  const translations = (
    url.searchParams.get(COMPARE_TRANSLATIONS_PARAM) ?? ""
  ).split(",");
  const passages: ComparePassage[] = [];
  referencesSeg.split(REFERENCE_SEPARATOR).forEach((reference, index) => {
    const ref = parseCompareReference(reference);
    if (ref && passages.length < MAX_COMPARE_PASSAGES) {
      passages.push({
        ref,
        translationId: translations[index]?.trim() || null,
      });
    }
  });

  return {
    language,
    passages,
    layout:
      url.searchParams.get(COMPARE_LAYOUT_PARAM) === "stacked"
        ? "stacked"
        : "columns",
  };
}

/** Whether `pathname` is the Compare page's path, whatever it compares. */
export function isComparePagePath(pathname: string, basePath: string): boolean {
  const segments = splitPathSegments(pathname, basePath);
  return (
    segments.length === 3 &&
    segments[1]!.toLowerCase() === COMPARE_PAGE_PATH_SEGMENT
  );
}

/**
 * Writes `ref` in OSIS form with book ids, e.g. `JHN.3`, `JHN.3.16`,
 * `JHN.3.16-18`, `JHN.1-3`, `JHN.3.16-4.2`. Dots rather than the traditional
 * space and colon, so the path needs no escaping.
 */
export function formatCompareReference(ref: VerseRef): string {
  const start = `${ref.bookId}.${ref.chapter}${ref.verse != null ? `.${ref.verse}` : ""}`;
  const endChapter =
    ref.endChapter != null && ref.endChapter !== ref.chapter
      ? ref.endChapter
      : null;
  if (endChapter != null) {
    return ref.endVerse != null && ref.verse != null
      ? `${start}-${endChapter}.${ref.endVerse}`
      : `${start}-${endChapter}`;
  }
  if (ref.verse != null && ref.endVerse != null && ref.endVerse > ref.verse) {
    return `${start}-${ref.endVerse}`;
  }
  return start;
}

/**
 * Builds the Compare page's path and query for `passages`, the form
 * {@link parseComparePagePath} reads back. Translations are only written
 * when some passage has its own, and the layout only when it isn't the
 * default.
 */
export function buildComparePagePath(params: {
  language: string;
  passages: readonly ComparePassage[];
  layout?: CompareLayout;
}): { pathname: string; query: Record<string, string | null> } {
  const { language, passages, layout = "columns" } = params;
  const references = passages
    .map((passage) => formatCompareReference(passage.ref))
    .join(REFERENCE_SEPARATOR);
  const translations = passages.map((passage) => passage.translationId ?? "");
  return {
    pathname: `/${encodeURIComponent(language)}/${COMPARE_PAGE_PATH_SEGMENT}/${references}`,
    query: {
      [COMPARE_TRANSLATIONS_PARAM]: translations.some(Boolean)
        ? translations.join(",")
        : null,
      [COMPARE_LAYOUT_PARAM]: layout === "stacked" ? "stacked" : null,
    },
  };
}

/** {@link buildComparePagePath} as one string: the path and its query. */
export function buildComparePageHref(params: {
  language: string;
  passages: readonly ComparePassage[];
  layout?: CompareLayout;
}): string {
  const { pathname, query } = buildComparePagePath(params);
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value) {
      search.set(key, value);
    }
  }
  const queryString = search.toString();
  return queryString ? `${pathname}?${queryString}` : pathname;
}
