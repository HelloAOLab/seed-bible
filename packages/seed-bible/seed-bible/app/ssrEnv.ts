/**
 * Small helpers for reading browser globals that may be absent during SSR.
 *
 * The app is rendered on the server (Node) before being hydrated on the
 * client. Any code that reads `location`/`navigator`/`document` at module load
 * or during render must tolerate their absence — use these instead of touching
 * the globals directly.
 */

/** Preferred browser languages, or an empty list on the server. */
export function navigatorLanguages(): readonly string[] {
  return typeof navigator !== "undefined" ? (navigator.languages ?? []) : [];
}

/**
 * Whether a `User-Agent` string is WebKit-based (Safari, or any iOS browser —
 * all of which use WebKit regardless of what they call themselves).
 *
 * Kept in sync by hand with the equivalent check in `server/index.ts`
 * (`isWebKitUserAgent`), which can't import from `packages/` — the server
 * bundle stays dependency-free of the app's browser-oriented code.
 */
export function isWebKitUserAgent(userAgent: string): boolean {
  return (
    (/AppleWebKit/.test(userAgent) && !/Chrome/.test(userAgent)) ||
    /\b(iPad|iPhone|iPod)\b/.test(userAgent)
  );
}

/**
 * Whether the current browser is WebKit-based. On the server, falls back to
 * `ssrRenderedAsWebKit` — the same check already run once against the
 * request's `User-Agent` header (see `AppConfig.renderedAsWebKit`) — since
 * there is no real browser `navigator` to read.
 *
 * Guards on `document` rather than `navigator`: this app's server runs on
 * Bun, and Bun ships a global `navigator` object of its own (`{ userAgent:
 * "Bun/x.y.z", ... }`) on every request, so a `typeof navigator ===
 * "undefined"` check is always false there — it would silently evaluate
 * `isWebKitUserAgent("Bun/x.y.z")` (always false) instead of falling back to
 * the per-request value this function was given. `document` has no such
 * impostor: Bun (and Node) never define it, and every real browser (and
 * jsdom, which the test suite runs under) always does.
 */
export function isWebKit(ssrRenderedAsWebKit: boolean): boolean {
  return typeof document === "undefined"
    ? ssrRenderedAsWebKit
    : isWebKitUserAgent(navigator.userAgent);
}

/** Null on the server, and where the browser blocks site data (reading the global throws there). */
function sessionStore(): Storage | null {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
}

/**
 * `sessionStorage` that never throws: where it is missing (the server),
 * blocked or full, reads return null and writes do nothing. Used for state
 * that should reset when the tab closes, e.g. a prompt that may only appear
 * once per session. `localStorage` has its own module, `localStorage.ts`.
 */
export const safeSessionStorage = {
  getItem(key: string): string | null {
    try {
      return sessionStore()?.getItem(key) ?? null;
    } catch {
      return null;
    }
  },
  setItem(key: string, value: string): void {
    try {
      sessionStore()?.setItem(key, value);
    } catch {
      // Not remembered for the rest of the session.
    }
  },
  removeItem(key: string): void {
    try {
      sessionStore()?.removeItem(key);
    } catch {
      // Blocked storage holds nothing to remove.
    }
  },
};
