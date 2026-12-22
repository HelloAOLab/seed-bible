import { SHOWCASE_PATH_SEGMENT, splitPathSegments } from "./ReadingUrlPath";

/**
 * The query param that opened a showcase before it had a path of its own:
 * `/?customization={studioId}.{brandingId}&showcase={token}`. Links in that
 * form were sent to ministries, so they're still redirected to the path.
 */
export const LEGACY_SHOWCASE_QUERY_PARAM = "showcase";

export interface ParsedShowcasePath {
  language: string;
  token: string;
}

/** Parses `/{lang}/showcase/{token}`; null for any other path. */
export function parseShowcasePath(
  pathname: string,
  basePath: string
): ParsedShowcasePath | null {
  const segments = splitPathSegments(pathname, basePath);
  if (segments.length !== 3) {
    return null;
  }
  const [language, pageSeg, token] = segments as [string, string, string];
  const trimmed = token.trim();
  return pageSeg.toLowerCase() === SHOWCASE_PATH_SEGMENT && trimmed
    ? { language, token: trimmed }
    : null;
}

/**
 * Builds `/{lang}/showcase/{token}`, from the site's root, or with a null
 * `language` the link form `/showcase/{token}`, which redirects to the
 * visitor's language (see `getShowcaseRedirect`).
 */
export function buildShowcasePath(params: {
  language: string | null;
  token: string;
}): string {
  const path = `/${SHOWCASE_PATH_SEGMENT}/${encodeURIComponent(params.token)}`;
  return params.language === null
    ? path
    : `/${encodeURIComponent(params.language)}${path}`;
}

/**
 * The token of a showcase link that names no language, `/showcase/{token}`
 * (what the MCP tools hand out, so the ministry sees the page in theirs).
 */
function tokenFromLanguagelessPath(
  pathname: string,
  basePath: string
): string | null {
  const segments = splitPathSegments(pathname, basePath);
  if (
    segments.length !== 2 ||
    segments[0]!.toLowerCase() !== SHOWCASE_PATH_SEGMENT
  ) {
    return null;
  }
  return segments[1]!.trim() || null;
}

/**
 * Where a showcase link that isn't the page's own address goes:
 * `/{lang}/showcase/{token}`, in `language`. Null for any other URL. Two
 * forms redirect:
 * - `/showcase/{token}`, a link that names no language;
 * - `/?customization=…&showcase={token}`, the form showcase links had before
 *   the page had a path, still in ministries' inboxes. Only with both
 *   params, as those links always had. The `customization` isn't kept: the
 *   showcase names its branding.
 */
export function getShowcaseRedirect(
  url: URL,
  basePath: string,
  language: string
): string | null {
  const params = new URLSearchParams(url.search);
  let token = tokenFromLanguagelessPath(url.pathname, basePath);
  if (!token) {
    const legacyToken = params.get(LEGACY_SHOWCASE_QUERY_PARAM)?.trim();
    if (
      !legacyToken ||
      !params.get("customization") ||
      parseShowcasePath(url.pathname, basePath)
    ) {
      return null;
    }
    token = legacyToken;
    params.delete(LEGACY_SHOWCASE_QUERY_PARAM);
    params.delete("customization");
    params.delete("today");
  }
  const query = params.toString();
  return `${basePath}${buildShowcasePath({ language, token })}${
    query ? `?${query}` : ""
  }`;
}
