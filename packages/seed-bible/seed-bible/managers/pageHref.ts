import { READING_ONLY_PARAMS } from "./ReadingUrlPath";

/**
 * Query params that say what is open on the current page, or name something
 * the page was opened for. They'd be wrong on a link to another page.
 */
const OPEN_ON_PAGE_PARAMS = [
  "today",
  "discover",
  "search",
  "profile",
  "edit-profile",
  "content",
  "friends",
  "person",
  "addFriend",
  "friendRequest",
  "notifications",
  "playlist-history",
  "playlist",
  "playlistStep",
  "readingPlan",
  "extensions",
  "admin",
  "edit-branding",
  "branding-theme",
  "branding-section",
  "sidebar",
  "settingsView",
  "terms",
  "privacy",
  "conduct",
  "claim",
];

/**
 * The address of another page of the app, for a link on this one. Keeps the
 * params that set the app up (`?customization=`, `?sessionId=`, an
 * extension's own), so following it as a real page load, which is what a tap
 * does before the app has started, stays in the same Bible.
 */
export function buildPageHref(options: {
  currentUrl: URL;
  basePath: string;
  /** Without `basePath`, as the path builders return it. */
  pathname: string;
  /** Params to set on the new page. */
  params?: Record<string, string>;
}): string {
  const params = new URLSearchParams(options.currentUrl.search);
  for (const key of [...READING_ONLY_PARAMS, ...OPEN_ON_PAGE_PARAMS]) {
    params.delete(key);
  }
  for (const [key, value] of Object.entries(options.params ?? {})) {
    params.set(key, value);
  }
  const query = params.toString();
  return `${options.basePath}${options.pathname}${query ? `?${query}` : ""}`;
}
