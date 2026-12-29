import { parseSingleVerseReference } from "./parseVerseReference";
import type { VerseRef } from "./PlaylistManager";
import { COMPARE_PAGE_PATH_SEGMENT, splitPathSegments } from "./ReadingUrlPath";

export { COMPARE_PAGE_PATH_SEGMENT };

/**
 * Most passages one Compare page shows. Three columns cover the Woven Torah;
 * a fourth wraps under them.
 */
export const MAX_COMPARE_PASSAGES = 4;

/**
 * Names books for the Compare page, its heading and its tab title alike: a
 * book's short common name ("John") where the translation has one, else its
 * full name, else its id while the translation's books load.
 */
export function compareBookNameResolver(
  books: readonly { id: string; name?: string; commonName?: string }[]
): (bookId: string) => string {
  return (bookId) => {
    const book = books.find((b) => b.id === bookId);
    return book?.commonName || book?.name || bookId;
  };
}

/** Separates the passages in the path's `{references}` segment. */
const REFERENCE_SEPARATOR = "+";

export interface ParsedComparePagePath {
  language: string;
  /** The translation every passage is shown in. */
  translationId: string;
  /**
   * The passages the path names, in order. Unreadable references are left
   * out, so this can be empty (a path like `/en/compare/BSB/nonsense`, or one
   * with no references at all).
   */
  passages: VerseRef[];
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
 * Parses the Compare page's path, `/{lang}/compare/{translation}/{references}`,
 * where `{references}` is one or more references joined by `+` (e.g.
 * `JHN 3+MAT 1+REV 1`). The references may be left off, for a page with
 * nothing to compare yet. Returns null when the path isn't the Compare page.
 */
export function parseComparePagePath(
  pathname: string,
  basePath: string
): ParsedComparePagePath | null {
  const segments = splitPathSegments(pathname, basePath);
  if (segments.length !== 3 && segments.length !== 4) {
    return null;
  }
  const [language, pageSeg, translationId, referencesSeg = ""] = segments as [
    string,
    string,
    string,
    string | undefined,
  ];
  if (pageSeg.toLowerCase() !== COMPARE_PAGE_PATH_SEGMENT) {
    return null;
  }

  const passages: VerseRef[] = [];
  for (const reference of referencesSeg.split(REFERENCE_SEPARATOR)) {
    const ref = parseCompareReference(reference);
    if (ref && passages.length < MAX_COMPARE_PASSAGES) {
      passages.push(ref);
    }
  }
  return { language, translationId, passages };
}

/** Whether `pathname` is the Compare page's path, whatever it compares. */
export function isComparePagePath(pathname: string, basePath: string): boolean {
  return parseComparePagePath(pathname, basePath) !== null;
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
 * Builds the Compare page's path for `passages` in `translationId`, the form
 * {@link parseComparePagePath} reads back.
 */
export function buildComparePagePath(params: {
  language: string;
  translationId: string;
  passages: readonly VerseRef[];
}): string {
  const { language, translationId, passages } = params;
  const path = `/${encodeURIComponent(language)}/${COMPARE_PAGE_PATH_SEGMENT}/${encodeURIComponent(translationId)}`;
  if (passages.length === 0) {
    return path;
  }
  return `${path}/${passages.map(formatCompareReference).join(REFERENCE_SEPARATOR)}`;
}
