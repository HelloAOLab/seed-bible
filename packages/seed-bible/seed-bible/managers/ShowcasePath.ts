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

/** Builds `/{lang}/showcase/{token}`, from the site's root. */
export function buildShowcasePath(params: {
  language: string;
  token: string;
}): string {
  return `/${encodeURIComponent(params.language)}/${SHOWCASE_PATH_SEGMENT}/${encodeURIComponent(params.token)}`;
}

/**
 * Where an old `?showcase=` link goes now: `/{lang}/showcase/{token}`, with
 * the query params that only opened it dropped. Null when `url` isn't one.
 * The old link's `customization` isn't kept: the showcase names its branding.
 */
export function getLegacyShowcaseRedirect(
  url: URL,
  basePath: string,
  language: string
): string | null {
  const token = url.searchParams.get(LEGACY_SHOWCASE_QUERY_PARAM)?.trim();
  if (!token || parseShowcasePath(url.pathname, basePath)) {
    return null;
  }
  const params = new URLSearchParams(url.search);
  params.delete(LEGACY_SHOWCASE_QUERY_PARAM);
  params.delete("customization");
  params.delete("today");
  const query = params.toString();
  return `${basePath}${buildShowcasePath({ language, token })}${
    query ? `?${query}` : ""
  }`;
}
