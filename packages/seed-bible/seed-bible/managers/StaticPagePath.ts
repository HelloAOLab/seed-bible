import { splitPathSegments } from "./ReadingUrlPath";
import { isComparePagePath } from "./ComparePagePath";
import { parseSharedPagePath } from "./SharedPagePath";
import { parseShowcasePath } from "./ShowcasePath";

/**
 * URL slugs for pages that aren't a reading position. Kept as its own tiny
 * parser rather than folded into `parseReadingPath` — static pages have no
 * book/chapter/translation and none of the legacy-redirect concerns a reading
 * path carries.
 */
export type StaticPageId = "about" | "today";

const STATIC_PAGE_IDS: readonly StaticPageId[] = ["about", "today"];

export interface ParsedStaticPagePath {
  language: string;
  page: StaticPageId;
}

/**
 * Parses the exact `/{lang}/{page}` (2-segment) shape used by static pages.
 * Returns null for anything else, including a 2-segment path whose second
 * segment isn't a known static page — that shape belongs to the *reading*
 * URL scheme's legacy `/{book}/{chapter}` form (or garbage), not this
 * module's job.
 */
export function parseStaticPagePath(
  pathname: string,
  basePath: string
): ParsedStaticPagePath | null {
  const segments = splitPathSegments(pathname, basePath);
  if (segments.length !== 2) {
    return null;
  }
  const [language, pageSeg] = segments as [string, string];
  const page = STATIC_PAGE_IDS.find((id) => id === pageSeg.toLowerCase());
  return page ? { language, page } : null;
}

/** Builds the canonical `/{lang}/{page}` path for a static page. */
export function buildStaticPagePath(params: {
  language: string;
  page: StaticPageId;
}): string {
  return `/${encodeURIComponent(params.language)}/${params.page}`;
}

/**
 * Whether `pathname` is a page of its own rather than a reading position —
 * a static page, the Compare page, a shared playlist or reading plan, or a
 * sample's showcase page. The reader must not write its position over such a
 * URL.
 */
export function isNonReadingPagePath(
  pathname: string,
  basePath: string
): boolean {
  return (
    parseStaticPagePath(pathname, basePath) !== null ||
    isComparePagePath(pathname, basePath) ||
    parseSharedPagePath(pathname, basePath) !== null ||
    parseShowcasePath(pathname, basePath) !== null
  );
}
