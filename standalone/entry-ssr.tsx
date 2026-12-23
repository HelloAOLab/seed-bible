import { renderToStringAsync } from "preact-render-to-string";
import { Main } from "../packages/seed-bible/seed-bible/app/main";
import type { AppConfig } from "../packages/seed-bible/seed-bible/app/appConfig";
import { DEFAULT_APP_CONFIG } from "../packages/seed-bible/seed-bible/app/appConfig";
import { layoutAttribute } from "../packages/seed-bible/seed-bible/app/layoutAttribute";
import {
  createSeedBibleState,
  type SeedBibleState,
} from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import {
  findClosestBookId,
  getBookId,
  type BookId,
} from "@packages/seed-bible/seed-bible/managers/BibleDataManager";
import {
  getDefaultTranslationForLanguage,
  uiLocaleForDefaultTranslation,
} from "@packages/seed-bible/seed-bible/managers/BibleReadingManager";
import {
  DEFAULT_UI_LANGUAGE,
  buildReadingPath,
  parseReadingPath,
  splitPathSegments,
  stripBasePath,
} from "@packages/seed-bible/seed-bible/managers/ReadingUrlPath";
import {
  getPreferredSupportedLanguage,
  getUrlLanguage,
  i18n,
} from "@packages/seed-bible/seed-bible/i18n/I18nManager";
import { loadLegalText } from "@packages/seed-bible/seed-bible/components/LegalDialog/LegalDialog";
import { getTodayPageRedirect } from "@packages/seed-bible/seed-bible/managers/TodayManager";
import { getShowcaseRedirect } from "@packages/seed-bible/seed-bible/managers/ShowcasePath";
import {
  composeThemeStyleText,
  THEME_PRESET_STYLE_TEXT,
} from "@packages/seed-bible/seed-bible/managers/ThemeManager";
import { ssrApiResponseCache } from "./ssrApiResponseCache";
import { ssrTranslationsCache } from "./ssrTranslationsCache";
import {
  createRenderTimer,
  type RenderTimer,
  type RenderTiming,
} from "./ssrRenderTimings";
import {
  buildSharedPagePath,
  type SharedPageKind,
} from "@packages/seed-bible/seed-bible/managers/SharedPagePath";

/** A single chunk record from a Vite client manifest. */
interface ManifestChunk {
  file: string;
  src?: string;
  isEntry?: boolean;
  css?: string[];
  imports?: string[];
}

export type ViteManifest = Record<string, ManifestChunk>;

export interface RenderOptions {
  /** Full request path including the deployment prefix, e.g. "/d/branch-x/?book=GEN". */
  path: string;

  /** Deployment config injected into the page and passed to the app. */
  config: AppConfig;
  /**
   * The HTML that the app should be injected into.
   *
   * Should have the following placeholders:
   * - `<!--APP_HTML-->` where the app's rendered HTML should be injected.
   * - `<!--CONFIG_JSON-->` where the JSON-serialized config should be injected (for hydration).
   * - `<!--SEED_JSON-->` where the JSON-serialized API response snapshot
   *   should be injected, so the client can seed its own API cache with data
   *   the server already fetched instead of re-fetching it.
   * - `<!--CUSTOMIZATION_JSON-->` where the JSON-serialized
   *   `?customization=...` load result should be injected, so the client can
   *   skip re-fetching a customization record the server already resolved.
   * - `<!--PLAYLIST_PAGE_JSON-->` and `<!--READING_PLAN_PAGE_JSON-->` where
   *   the JSON-serialized load results for a shared playlist or reading plan
   *   page should be injected, likewise. `<!--SHOWCASE_JSON-->` likewise, for
   *   a sample's showcase page.
   * - `<!--THEME_STYLE_TAG-->` where the active theme's composed CSS text
   *   should be injected, inside a `<style id="sb-theme-styles">` tag.
   * - `<!--THEME_PRESETS_JSON-->` where the built-in theme presets' composed
   *   CSS text should be injected, for the pre-hydration script that applies
   *   a returning visitor's saved theme before first paint.
   * - `<!--META-->` where any additional meta tags should be injected (optional).
   * - `<!-- HTML_LANG -->` inside the root `<html lang="...">` attribute,
   *   where the detected page language should be injected.
   * - `<!-- HTML_LAYOUT -->` inside the root `<html data-sb-app-layout="...">`
   *   attribute, where the layout the markup was rendered for goes (see
   *   `app/layoutAttribute.ts`), so the first paint's styles match it.
   *
   * The host server loads this from disk at startup and passes it to the render function on each request, allowing it to be customized or overridden per request if needed.
   * By default, it is just the contents of `index.html` in the project root.
   */
  html: string;
}

const escapeForScript = (json: string): string => json.replace(/</g, "\\u003c");

/**
 * Unlike the `<meta>`/`<link>` values above (rendered through Preact, which
 * escapes attribute values automatically), `HTML_LANG` lands inside a
 * `lang="..."` attribute via a raw string substitution into the static
 * template — and the language it carries can trace back to an unvalidated
 * `?lang=` query param (see `getUrlLanguage`). Escape it explicitly so a
 * crafted value can't break out of the attribute.
 */
const escapeForHtmlAttribute = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

/**
 * Excludes the full multi-translation catalog from what gets embedded in the
 * page. It's large, and unlike the rest of the seed snapshot it isn't tied to
 * the specific chapter this request rendered — a returning visitor likely
 * already has it in their browser's own HTTP cache from a prior page, so
 * re-sending it inline on every single request just bloats the HTML. The
 * client fetches it itself, over a normal (cacheable) request, on the rare
 * loads that actually need it.
 */
function omitAvailableTranslationsResponse(
  responseCache: Record<string, unknown>
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(responseCache).filter(
      ([url]) => !url.endsWith("/available_translations.json")
    )
  );
}

/**
 * Static across every request — the built-in presets have no custom
 * overrides, so this only needs computing once. Read by the pre-hydration
 * inline script in `index.html`, before any JS bundle loads.
 */
const themePresetsJson = escapeForScript(
  JSON.stringify(THEME_PRESET_STYLE_TEXT)
);

/**
 * Substitutes a literal placeholder for a value, without `String.replace`'s
 * special handling of `$&`, `` $` ``, `$'`, `$$`, and `$1`-`$99` in the
 * *replacement* string — which applies even when the search argument is a
 * plain string, not a `RegExp`. Every value substituted below ultimately
 * comes from live Bible translation content this project doesn't control
 * the source of, so a translation containing a literal `$1` (a footnote
 * referencing a dollar amount, say) would otherwise corrupt that one
 * substitution silently instead of throwing.
 */
function replacePlaceholder(
  source: string,
  placeholder: string,
  value: string
): string {
  return source.split(placeholder).join(value);
}

/** Matches one `<meta ...>` tag; `[^>]*` spans newlines since some of these tags (see index.html) have their attributes on separate lines. */
const META_TAG_RE = /<meta\b[^>]*>/gi;

/** Whether a `<meta>` tag's `property` attribute is one of the `og:image` family. */
function isOgImageMetaTag(tag: string): boolean {
  return /\bproperty\s*=\s*"og:image(?::type|:width|:height|:alt)?"/i.test(tag);
}

/**
 * Removes index.html's default `og:image`/`:type`/`:width`/`:height`/`:alt`
 * meta tags. Called only when a customization's own logo is about to replace
 * them (see the meta block in `render()`) — a crawler can't be relied on to
 * prefer the *last* of two conflicting `og:image` tags (many just take the
 * first, or treat multiple as a gallery), so the default has to be removed
 * rather than merely followed by an override. See `stripDefaultFaviconLinks`
 * below for the same problem, one level down the page, for the tab icon.
 */
export function stripDefaultOgImageMeta(html: string): string {
  return html.replace(META_TAG_RE, (tag) => (isOgImageMetaTag(tag) ? "" : tag));
}

/** Matches one `<link ...>` tag. */
const LINK_TAG_RE = /<link\b[^>]*>/gi;

/** Whether a `<link>` tag's `rel` attribute is the favicon or the apple-touch-icon. */
function isFaviconLinkTag(tag: string): boolean {
  return /\brel\s*=\s*"(?:icon|apple-touch-icon)"/i.test(tag);
}

/**
 * Removes index.html's default `<link rel="icon">`/
 * `<link rel="apple-touch-icon">` tags. Called only when a customization's
 * own logo is about to replace them (see the meta block in `render()`).
 * Browsers do not reliably prefer the *last* declared icon link when there
 * are two of the same `rel` — some use whichever they fetch or parse first,
 * or pick by `type`/`sizes` rather than document order — so, exactly like
 * `stripDefaultOgImageMeta` above, the default has to be removed rather than
 * merely followed by a second tag. That also means the client never has two
 * to choose from either: `useCustomizationLinkOverrides`
 * (`app/customizationLinkOverrides.ts`) finds the one tag by its `rel` and
 * changes its `href` in place, the same invariant this function establishes
 * for the initial SSR response.
 */
export function stripDefaultFaviconLinks(html: string): string {
  return html.replace(LINK_TAG_RE, (tag) => (isFaviconLinkTag(tag) ? "" : tag));
}

/**
 * Makes the page wait for the app's own stylesheets before it's first drawn.
 * The build loads them without blocking (`script/lib/inlineCriticalCss.ts`),
 * since the CSS the reader's first paint needs is inlined; a page whose CSS
 * isn't would be drawn unstyled, then jump into place. Google's font
 * stylesheets stay as they are: a slow font shouldn't hold the page back.
 */
export function blockOnAppStylesheets(html: string): string {
  return html.replace(LINK_TAG_RE, (tag) =>
    /\brel="preload"/.test(tag) &&
    /\bas="style"/.test(tag) &&
    !tag.includes("//fonts.googleapis.com/")
      ? tag
          .replace(/\brel="preload"\s+as="style"/, 'rel="stylesheet"')
          .replace(/\s+onload="[^"]*"/, "")
      : tag
  );
}

/** Query params that only ever described a reading position. */
const READING_POSITION_PARAMS = [
  "book",
  "chapter",
  "translation",
  "translationId",
  "lang",
];

/**
 * Detects a URL that isn't already the canonical
 * `/{lang}/{translationId}/{bookSlug}/{chapter}` form, for requests that
 * already have an explicit language somewhere — a 4-segment path, or a
 * `?lang=` query param — and computes the path to redirect to. Always a
 * 301: every correction this makes (typos, casing, zero-padding, folding
 * legacy query params into the path) is header-independent and permanent,
 * since the only language it ever uses is the one the request already gave.
 *
 * A 3-segment path, or a legacy shape with no `?lang=`, has no explicit
 * language at all — those are entirely `acceptLanguageRedirect`'s job (a
 * 302, since the target then depends on the translation's known language or
 * the visitor's `Accept-Language`), so this function declines them (returns
 * null) rather than guessing a language for them itself.
 *
 * For the 4-segment case the test is deliberately "does this path differ
 * from `buildReadingPath` of what it resolved to", not "was the book a
 * fuzzy match". `getBookId` resolves a lot more than exact slugs — aliases
 * ("gen"), other casings ("Genesis"), and, via its `startsWith` fallback,
 * anything that merely begins with a book name ("luke-skywalker" → Luke).
 * Keying off the fuzzy flag left every one of those served 200 at its own
 * indexable URL, so a real typo got canonicalized while junk did not.
 * Comparing against the rebuilt path catches all of them, plus zero-padded
 * chapters and trailing slashes, with one rule.
 *
 * This is safe from redirect loops because every `BOOK_SLUGS` entry
 * round-trips through `getBookId` (locked in by a test in
 * `BibleDataManager.test.ts`), so the path this returns always compares
 * equal on the next request.
 */
export function legacyReadingUrlRedirect(
  path: string,
  basePath: string
): string | null {
  const url = new URL(path, "http://ssr.local");

  const parsed = parseReadingPath(url.pathname, basePath);
  if (parsed) {
    // No explicit language segment (3-segment form) — nothing deterministic
    // to correct to; `acceptLanguageRedirect` decides the language.
    if (parsed.language === null) {
      return null;
    }
    // Resolved to nothing — no confident target to send them to, so fall
    // through to the 404 render instead of guessing.
    if (!parsed.bookId) {
      return null;
    }

    const readingPath = buildReadingPath({
      language: parsed.language.toLowerCase(),
      translationId: parsed.translationId,
      bookId: parsed.bookId,
      chapter: parsed.chapter,
    });
    if (stripBasePath(url.pathname, basePath) === readingPath) {
      return null;
    }
    return `${basePath}${readingPath}${url.search}`;
  }

  const segments = splitPathSegments(url.pathname, basePath);

  let bookId: BookId | null = null;
  let chapter = 1;

  if (segments.length === 2) {
    // The immediately-prior /{book}/{chapter} format.
    const bookSegment = segments[0]!;
    const candidateBookId =
      getBookId(bookSegment) ?? findClosestBookId(bookSegment);
    const chapterValue = Number(segments[1]);
    if (candidateBookId && Number.isFinite(chapterValue) && chapterValue > 0) {
      bookId = candidateBookId;
      chapter = Math.floor(chapterValue);
    }
  } else if (segments.length === 0) {
    // Bare root — only a legacy redirect target if `?book=` says so.
    const bookParam = url.searchParams.get("book");
    if (bookParam) {
      bookId = getBookId(bookParam) ?? findClosestBookId(bookParam);
      const chapterValue = Number(url.searchParams.get("chapter"));
      chapter =
        Number.isFinite(chapterValue) && chapterValue > 0
          ? Math.floor(chapterValue)
          : 1;
    }
  }

  if (!bookId) {
    return null;
  }

  // No explicit `?lang=` — nothing deterministic to build here either;
  // `acceptLanguageRedirect` negotiates a language for this shape instead.
  const language = url.searchParams.get("lang");
  if (!language) {
    return null;
  }

  const translationId =
    url.searchParams.get("translationId") ??
    url.searchParams.get("translation") ??
    getDefaultTranslationForLanguage(language).id;

  const readingPath = buildReadingPath({
    language,
    translationId,
    bookId,
    chapter,
  });

  const remainingParams = new URLSearchParams(url.search);
  for (const key of READING_POSITION_PARAMS) {
    remainingParams.delete(key);
  }
  const query = remainingParams.toString();

  return `${basePath}${readingPath}${query ? `?${query}` : ""}`;
}

/**
 * Sends an old-style playlist or reading plan link to that content's own
 * path, as a 301 (the target depends only on the URL):
 *
 * - A share link (`?playlist={locator}` or `?readingPlan={locator}`, on
 *   whatever chapter the sharer's page happened to be) goes to its page,
 *   `/{lang}/playlist/{locator}` or `/{lang}/reading-plan/{locator}`.
 * - A playlist playback URL (`?playlist=…&playlistStep={n}`, 0-based) goes
 *   to its playing path, `/{lang}/playlist/{locator}/-/{n + 1}`. The title
 *   slug isn't known without fetching the playlist, so a placeholder stands
 *   in; the app writes the real one as soon as playback starts.
 *
 * The language is the one the link names (its path segment or `?lang=`),
 * else the translation's own, else `DEFAULT_UI_LANGUAGE`. The title slug is
 * left off, since adding it would mean fetching the record before
 * responding; the page's canonical URL carries it instead. Unrelated query
 * params are kept, and the ones that only placed the reader are dropped.
 */
export function sharedPageQueryRedirect(
  path: string,
  basePath: string
): string | null {
  const url = new URL(path, "http://ssr.local");

  const playlistLocator = url.searchParams.get("playlist");
  const readingPlanLocator = url.searchParams.get("readingPlan");
  const target: {
    kind: SharedPageKind;
    param: string;
    locator: string;
  } | null = playlistLocator
    ? { kind: "playlist", param: "playlist", locator: playlistLocator }
    : readingPlanLocator
      ? {
          kind: "readingPlan",
          param: "readingPlan",
          locator: readingPlanLocator,
        }
      : null;
  if (!target) {
    return null;
  }
  // Only a playlist has steps to play.
  const stepParam =
    target.kind === "playlist" ? url.searchParams.get("playlistStep") : null;
  const stepIndex = stepParam === null ? null : Number(stepParam);
  const step =
    stepIndex === null
      ? null
      : Number.isInteger(stepIndex) && stepIndex >= 0
        ? stepIndex + 1
        : 1;

  const parsed = parseReadingPath(url.pathname, basePath);
  const translationId =
    parsed?.translationId ??
    url.searchParams.get("translationId") ??
    url.searchParams.get("translation");
  const language =
    parsed?.language?.toLowerCase() ??
    url.searchParams.get("lang") ??
    (translationId ? uiLocaleForDefaultTranslation(translationId) : null) ??
    DEFAULT_UI_LANGUAGE;

  const remainingParams = new URLSearchParams(url.search);
  remainingParams.delete(target.param);
  if (target.kind === "playlist") {
    remainingParams.delete("playlistStep");
  }
  for (const key of READING_POSITION_PARAMS) {
    remainingParams.delete(key);
  }
  const query = remainingParams.toString();

  return `${basePath}${buildSharedPagePath({
    kind: target.kind,
    language,
    locator: target.locator,
    title: null,
    step,
  })}${query ? `?${query}` : ""}`;
}

/**
 * Handles every reading-position URL with NO explicit language anywhere in
 * the request — no 4th path segment, no `?lang=` query param.
 * `legacyReadingUrlRedirect` never touches these (it only corrects requests
 * that already name a language); this one negotiates a language and always
 * returns a 302, since the result can depend on the visitor's
 * `Accept-Language` header. The caller is responsible for pairing it with a
 * `Vary: Accept-Language` response header.
 *
 * Also corrects the book segment (typo, alias, casing) in the same redirect
 * — there is no reason to make a visitor round-trip through two redirects
 * (one to fix the book, one to add the language) when both can be decided
 * from a single request.
 *
 * Two different resolution rules, depending on whether a translation was
 * named:
 * - Translation given (the 3-segment `{translationId}/{book}/{chapter}`
 *   path, or `?translation=`/`?translationId=` on a bare root): the
 *   language is the translation's own — read from the hardcoded
 *   per-language-default table when it's one of those (no network call
 *   needed), otherwise the visitor's preferred supported
 *   `Accept-Language`, otherwise English.
 * - No translation given (the legacy `/{book}/{chapter}` path, or a bare
 *   root with no `?translation=`): the language comes from
 *   `Accept-Language` first, and the translation is that language's own
 *   default; when nothing in `Accept-Language` is supported, both fall back
 *   to English/AAB.
 *
 * Only ever redirects a book that resolves (exactly or via the fuzzy
 * fallback) — an unresolved book has nothing confident to redirect to and
 * falls through to `render()`'s `notFound` handling instead.
 */
export function acceptLanguageRedirect(
  path: string,
  basePath: string,
  acceptedLanguages: string[]
): string | null {
  const url = new URL(path, "http://ssr.local");

  // An explicit language anywhere means `legacyReadingUrlRedirect` owns this
  // request instead.
  if (url.searchParams.get("lang")) {
    return null;
  }

  const parsed = parseReadingPath(url.pathname, basePath);

  let bookId: BookId | null;
  let chapter: number;
  let explicitTranslationId: string | null;

  if (parsed) {
    // A 4-segment path always has an explicit language segment — not this
    // function's job.
    if (parsed.language !== null) {
      return null;
    }
    bookId = parsed.bookId;
    chapter = parsed.chapter;
    explicitTranslationId = parsed.translationId;
  } else {
    const segments = splitPathSegments(url.pathname, basePath);

    if (segments.length === 2) {
      // The prior /{book}/{chapter} format: no translation named at all.
      const bookSegment = segments[0]!;
      const candidateBookId =
        getBookId(bookSegment) ?? findClosestBookId(bookSegment);
      const chapterValue = Number(segments[1]);
      if (
        candidateBookId &&
        Number.isFinite(chapterValue) &&
        chapterValue > 0
      ) {
        bookId = candidateBookId;
        chapter = Math.floor(chapterValue);
      } else {
        bookId = null;
        chapter = 1;
      }
      explicitTranslationId = null;
    } else if (segments.length === 0) {
      // Bare root — only a candidate if `?book=` says so.
      const bookParam = url.searchParams.get("book");
      if (!bookParam) {
        return null;
      }
      bookId = getBookId(bookParam) ?? findClosestBookId(bookParam);
      const chapterValue = Number(url.searchParams.get("chapter"));
      chapter =
        Number.isFinite(chapterValue) && chapterValue > 0
          ? Math.floor(chapterValue)
          : 1;
      explicitTranslationId =
        url.searchParams.get("translationId") ??
        url.searchParams.get("translation");
    } else {
      return null;
    }
  }

  if (!bookId) {
    return null;
  }

  let language: string;
  let translationId: string;
  if (explicitTranslationId) {
    translationId = explicitTranslationId;
    language =
      uiLocaleForDefaultTranslation(translationId) ??
      getPreferredSupportedLanguage(acceptedLanguages) ??
      DEFAULT_UI_LANGUAGE;
  } else {
    language =
      getPreferredSupportedLanguage(acceptedLanguages) ?? DEFAULT_UI_LANGUAGE;
    translationId = getDefaultTranslationForLanguage(language).id;
  }

  const readingPath = buildReadingPath({
    language,
    translationId,
    bookId,
    chapter,
  });

  if (parsed) {
    // 3-segment path: translation/book/chapter already live in the path, so
    // nothing to fold out of the query string.
    return `${basePath}${readingPath}${url.search}`;
  }

  const remainingParams = new URLSearchParams(url.search);
  for (const key of READING_POSITION_PARAMS) {
    remainingParams.delete(key);
  }
  const query = remainingParams.toString();

  return `${basePath}${readingPath}${query ? `?${query}` : ""}`;
}

/**
 * Redirects a URL that should show the Today screen — a bare "/", or any URL
 * carrying the legacy `?today=open` — to the Today page, "/{lang}/today", so
 * the server renders Today itself rather than the reader for the client to
 * cover a moment later. The language comes from the URL when it names one,
 * else from `Accept-Language`, which is why the answer is a 302 that varies
 * on it. See `shouldRedirectToTodayPage` for the URLs that stay put.
 */
export function todayPageRedirect(
  path: string,
  basePath: string,
  acceptedLanguages: string[]
): string | null {
  const url = new URL(path, "http://ssr.local");
  return getTodayPageRedirect(
    url,
    basePath,
    getUrlLanguage(url, basePath) ??
      getPreferredSupportedLanguage(acceptedLanguages) ??
      DEFAULT_UI_LANGUAGE
  );
}

/**
 * Redirects a showcase link that isn't the page's own address (one that
 * names no language, `/showcase/{token}`, or an old
 * `/?customization=…&showcase={token}`) to `/{lang}/showcase/{token}`
 * (see `getShowcaseRedirect`). The language comes
 * from the URL when it names one, else from `Accept-Language`, so the answer
 * is a 302 that varies on it.
 */
export function showcaseLinkRedirect(
  path: string,
  basePath: string,
  acceptedLanguages: string[]
): string | null {
  const url = new URL(path, "http://ssr.local");
  return getShowcaseRedirect(
    url,
    basePath,
    getUrlLanguage(url, basePath) ??
      getPreferredSupportedLanguage(acceptedLanguages) ??
      DEFAULT_UI_LANGUAGE
  );
}

/**
 * Server-side renders the app to a complete HTML document.
 *
 * Verse content is part of that document, not filled in later: the reader
 * suspends the server render on the first chapter fetch (see `BibleReader`),
 * bounded by `SSR_INITIAL_CHAPTER_TIMEOUT_MS`. That suspension is what lets the
 * meta block below quote the chapter — remove it and every chapter page falls
 * back to a generic description.
 */
export async function render(options: RenderOptions): Promise<
  | {
      html: string;
      notFound?: true;
      timings?: RenderTiming[];
      headers?: Record<string, string>;
    }
  | { redirectTo: string; redirectStatus?: number; vary?: string }
  | string
> {
  const { config: injectedConfig } = options;

  // Before every other redirect: an old showcase link also names a
  // customization, and maybe a reading position, which the showcase drops,
  // and `/showcase/{token}` would read as a book and chapter.
  const showcaseRedirectTo = showcaseLinkRedirect(
    options.path,
    injectedConfig.basePath,
    injectedConfig.acceptedLanguages
  );
  if (showcaseRedirectTo) {
    return {
      redirectTo: showcaseRedirectTo,
      redirectStatus: 302,
      vary: "Accept-Language",
    };
  }

  // Before the reading-path redirects: the target isn't a reading path, and
  // correcting the chapter first would only add a second hop.
  const sharedPageRedirectTo = sharedPageQueryRedirect(
    options.path,
    injectedConfig.basePath
  );
  if (sharedPageRedirectTo) {
    return { redirectTo: sharedPageRedirectTo };
  }

  const redirectTo = legacyReadingUrlRedirect(
    options.path,
    injectedConfig.basePath
  );
  if (redirectTo) {
    return { redirectTo };
  }

  const languageRedirectTo = acceptLanguageRedirect(
    options.path,
    injectedConfig.basePath,
    injectedConfig.acceptedLanguages
  );
  if (languageRedirectTo) {
    return {
      redirectTo: languageRedirectTo,
      redirectStatus: 302,
      vary: "Accept-Language",
    };
  }

  // After the reading-path redirects, which fold a legacy `?book=` (or a
  // path missing its language) into a full reading path first.
  const todayRedirectTo = todayPageRedirect(
    options.path,
    injectedConfig.basePath,
    injectedConfig.acceptedLanguages
  );
  if (todayRedirectTo) {
    return {
      redirectTo: todayRedirectTo,
      redirectStatus: 302,
      vary: "Accept-Language",
    };
  }

  // Combine the injected config with the defaults
  // This allows the server to read the injected branding config and pass it to the app during SSR, while still providing defaults for any missing values.
  const config = {
    ...DEFAULT_APP_CONFIG,
    ...injectedConfig,
  };

  // A pure URL-level check (no network involved): a canonical-shaped path
  // whose book segment doesn't resolve even via a fuzzy match has nothing
  // confident to redirect to, so the app still renders (its own "book not
  // found" state), but the response should be a real 404, not 200 — see the
  // SEO discussion this came out of: a 200 with substitute content is a
  // "soft 404" that search engines penalize and can index as duplicate
  // content.
  //
  // Known gap, deliberately not closed here: this only asks "is this a real
  // book", not "does *this translation* have it". A book that exists but is
  // absent from the requested translation — Deuterocanon in most of them —
  // resolves fine, so it returns 200 and the reader shows the same "book not
  // found" state. That is a soft 404 of exactly the kind above, one layer
  // down. Catching it would mean fetching the translation's book list before
  // responding, which puts a network round trip in front of every render;
  // the reader already fetches that list and offers a way out, so the cost
  // isn't worth it for URLs nothing links to.
  const parsedForNotFound = parseReadingPath(
    new URL(options.path, "http://ssr.local").pathname,
    config.basePath
  );
  const notFound = parsedForNotFound?.bookMatch === "unresolved";

  const href = `http://ssr.local${options.path}`;
  const state = createSeedBibleState({
    config,
    initialHref: href,
    translationsCache: ssrTranslationsCache,
    apiResponseCache: ssrApiResponseCache,
  });
  const timer = createRenderTimer();
  try {
    const result = await renderState(
      state,
      options,
      config,
      href,
      notFound,
      timer
    );
    return { ...result, timings: timer.timings };
  } finally {
    state.dispose();
  }
}

async function renderState(
  state: SeedBibleState,
  options: RenderOptions,
  config: AppConfig,
  href: string,
  notFound: boolean,
  timer: RenderTimer
): Promise<{
  html: string;
  notFound?: true;
  headers?: Record<string, string>;
}> {
  // Block until the detected language's translations are loaded so the
  // server-rendered HTML (and og:locale meta below) is in the right language
  // rather than the bundled "en" fallback. Also block on the initial tab's
  // own chapter load: it starts fetching synchronously at state creation and
  // has always finished by the time rendering below actually reaches
  // `BibleReader`/`BibleReaderToolbar` — but only because nothing here used
  // to make that first render wait on anything else. Any additional
  // SSR-blocking wait added above this (the `?customization=` load, most
  // notably) delays when that render is reached without slowing the chapter
  // fetch down to match, so the two can now race — and if the chapter load
  // loses, `BibleReader` suspends on its own `chapterDataPromise` for real,
  // which `preact-render-to-string` cannot actually resolve: it never calls
  // `options._catchError` for a component that throws to suspend, so
  // `@preact/signals`' render-tracking cleanup for that component never
  // runs, and every later signal write "queued" behind it — including the
  // one that would resolve `chapterDataPromise` — never flushes. Waiting for
  // it here, before any suspending render is attempted, keeps that race from
  // being reachable at all.
  await Promise.all([
    timer.wait("ssr.wait.i18n", state.i18n.ready),
    timer.wait(
      "ssr.wait.chapter",
      state.app.selectedTab.value?.readingState.chapterDataPromise
    ),
    // So the title, meta and modal describe a shared playlist, reading
    // plan or friend link's content. Awaited here with the chapter, not suspended on
    // during the render, for the reason above.
    timer.wait(
      "ssr.wait.playlistPage",
      state.playlists.initialPlaylistPageLoadPromise
    ),
    timer.wait(
      "ssr.wait.readingPlanPage",
      state.readingPlans.initialReadingPlanPageLoadPromise
    ),
    timer.wait(
      "ssr.wait.friendLinkPreview",
      state.friendLinkPreview.initialLoadPromise
    ),
    // So a showcase page arrives drawn whole: its note, frames and sections.
    timer.wait("ssr.wait.showcase", state.showcase.value?.initialLoadPromise),
    // `Main` suspends on this otherwise, and a subtree that suspended is
    // wrapped in marker comments that make hydration move its custom font's
    // stylesheet, which drops the font until it loads again.
    timer.wait(
      "ssr.wait.customization",
      state.customizations.initialCustomizationLoadSettled.value
        ? undefined
        : state.customizations.initialCustomizationLoadPromise
    ),
  ]);
  // A reload mid-playlist names only its step, not the chapter; the reader
  // moves there once the playlist has loaded, so wait for that too before
  // rendering.
  await timer.wait(
    "ssr.wait.playlistPlayback",
    state.playlists.initialPlaybackPromise
  );

  // A `?terms=open` style link opens a legal window, whose text loads on
  // demand. Load it before rendering, for the same reason as the waits above.
  const language = state.i18n.language.value;
  await timer.wait(
    "ssr.wait.legalText",
    Promise.all([
      state.isTermsOpen.value &&
        loadLegalText(i18n, "terms-of-service", language),
      state.isPrivacyOpen.value &&
        loadLegalText(i18n, "privacy-policy", language),
      state.isCodeOfConductOpen.value &&
        loadLegalText(i18n, "code-of-conduct", language),
    ])
  );

  const appHtml = await timer.step("ssr.renderToString", () =>
    renderToStringAsync(
      <Main initialState={state} config={config} initialHref={href} />
    )
  );

  // Read once — used both in the meta block below and to decide whether
  // `options.html`'s default `og:image` tags need stripping first (see
  // `stripDefaultOgImageMeta`).
  const customizationFavicons = state.app.customizationFavicons.value;
  const customizationAppleTouchIcon =
    state.app.customizationAppleTouchIcon.value;
  const socialImage = state.app.socialImage.value;

  const metaHtml = await renderToStringAsync(
    <>
      <meta name="description" content={state.app.description.value} />
      <meta httpEquiv="content-language" content={state.i18n.language.value} />
      <meta property="og:locale" content={state.i18n.language.value} />
      <meta
        property="og:locale:alternate"
        content={state.i18n.defaultLanguage}
      />
      <meta property="og:title" content={state.app.socialTitle.value} />
      <meta property="og:description" content={state.app.description.value} />
      <meta property="og:url" content={state.app.canonicalUrl.value} />
      {state.app.noIndex.value && <meta name="robots" content="noindex" />}
      <meta property="og:site_name" content={state.app.siteName.value} />
      {/* Only emitted for a shared playlist with a cover image, or when a
          customization with an uploaded logo is active (see
          `state.app.socialImage`). `stripDefaultOgImageMeta` has already
          removed index.html's own
          `og:image`/`:type`/`:width`/`:height`/`:alt` from `baseHtml` below in
          that case, so there is exactly one set of these tags either way —
          unlike the favicon `<link>`, a crawler can't be relied on to prefer
          the *last* of two conflicting `og:image` tags (many just take the
          first, or treat multiple as a gallery), so an override here has to
          replace the default rather than merely follow it. No explicit
          `:type`/`:width`/`:height`: those described the default JPG's fixed
          1200x630 crop and would misdescribe an arbitrary uploaded image. */}
      {socialImage && (
        <>
          <meta property="og:image" content={socialImage.url} />
          <meta property="og:image:alt" content={socialImage.alt} />
        </>
      )}
      {/* `twitter:*` really is `name=`, unlike `og:*`. No `twitter:image`: it
          would fall back to `og:image`, which is root-relative in
          index.html's default (unresolvable by most scrapers either way) but
          always a proper absolute URL when a customization's logo replaces
          it above. */}
      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:title" content={state.app.socialTitle.value} />
      <meta name="twitter:description" content={state.app.description.value} />
      <link rel="canonical" href={state.app.canonicalUrl.value} />
      {/* Only emitted when a customization with an uploaded logo is active.
          `stripDefaultFaviconLinks` has already removed index.html's own
          `<link rel="icon">`/`<link rel="apple-touch-icon">` from `baseHtml`
          below in that case, so no default is left beside an override —
          see that function for why an override can't just be appended
          after the default. Two icons only when the customization's default
          Light and Dark themes show different logos, each with the `media`
          query for its device color scheme. */}
      {customizationFavicons && (
        <>
          {customizationFavicons.map((favicon) => (
            <link rel="icon" href={favicon.href} media={favicon.media} />
          ))}
          {customizationAppleTouchIcon && (
            <link rel="apple-touch-icon" href={customizationAppleTouchIcon} />
          )}
        </>
      )}
      <title>{state.app.title.value}</title>
    </>
  );

  // Metadata about *this render*, not part of the deployment config the
  // render itself needed — kept separate from `config` (which is what's
  // threaded into <Main config={config} .../> above) so the hydration gate
  // (app/hydrationGate.ts) has something to verify against without the app
  // itself needing to care about it.
  //
  // Covers both the SSR-only timeout and a real fetch error. A deterministic
  // failure (e.g. "book not found") would leave the same gap for a live
  // client, but an upstream error hitting the server's own request (a
  // transient blip, rate limiting keyed to the server's shared IP) is not
  // guaranteed to hit a visitor's browser too — and until the catalog or
  // chapter loads, things like next/previous availability compute off no
  // data. Treating any unsettled-for-a-bad-reason load as a hydration hazard
  // costs nothing but an extra client-side render() when the failure really
  // was deterministic.
  const ssrChapterContentSettled = !state.tabs.tabs.value.some(
    (tab) => tab.readingState.initialChapterLoadUnreliable.value
  );
  const clientConfig: AppConfig = {
    ...config,
    renderedForPath: options.path,
    renderedLanguage: state.i18n.language.peek(),
    // This bundle's own build identity, not the requested branch — see
    // AppConfig.renderedByCommit.
    renderedByCommit: __GIT_COMMIT__,
    ssrChapterContentSettled,
  };

  const configJson = escapeForScript(JSON.stringify(clientConfig));
  // Snapshotted after the render above settles, so it includes every
  // response the render actually fetched (translations, book catalog,
  // chapter content) — that's what lets the client skip re-fetching them.
  const seedJson = escapeForScript(
    JSON.stringify(
      omitAvailableTranslationsResponse(
        state.bibleData.api.snapshotResponseCache()
      )
    )
  );
  // Null whenever there was no `?customization=` link, or its load hadn't
  // actually completed by now (the SSR-only timeout backstop fired first) —
  // see `getInitialCustomizationSeed`. Either way `JSON.stringify(null)` is a
  // harmless "nothing to seed" the client's `readInjectedCustomizationSeed`
  // already treats as absent.
  const customizationSeedJson = escapeForScript(
    JSON.stringify(state.customizations.getInitialCustomizationSeed())
  );

  const playlistPageSeedJson = escapeForScript(
    JSON.stringify(state.playlists.getPlaylistPageSeed())
  );
  const readingPlanPageSeedJson = escapeForScript(
    JSON.stringify(state.readingPlans.getReadingPlanPageSeed())
  );
  const showcaseSeedJson = escapeForScript(
    JSON.stringify(state.showcase.value?.getSeed() ?? null)
  );
  const friendLinkSeedJson = escapeForScript(
    JSON.stringify(state.friendLinkPreview.getSeed())
  );

  const substitutions: Array<[placeholder: string, value: string]> = [
    ["<!-- META -->", metaHtml], // No additional meta tags for now, but this allows it to be customized per request in the future if needed.
    ["<!-- HTML_LANG -->", escapeForHtmlAttribute(state.i18n.language.value)],
    ["<!-- HTML_LAYOUT -->", layoutAttribute(state.app.isMobile.value)],
    [
      "<!-- THEME_STYLE_TAG -->",
      composeThemeStyleText(state.theme.currentTheme.value),
    ],
    ["<!-- THEME_PRESETS_JSON -->", themePresetsJson],
    ["<!-- CONFIG_JSON -->", configJson],
    ["<!-- SEED_JSON -->", seedJson],
    ["<!-- CUSTOMIZATION_JSON -->", customizationSeedJson],
    ["<!-- PLAYLIST_PAGE_JSON -->", playlistPageSeedJson],
    ["<!-- READING_PLAN_PAGE_JSON -->", readingPlanPageSeedJson],
    ["<!-- FRIEND_LINK_JSON -->", friendLinkSeedJson],
    ["<!-- SHOWCASE_JSON -->", showcaseSeedJson],
    ["<!-- APP_HTML -->", appHtml],
  ];

  const withSocialImage = socialImage
    ? stripDefaultOgImageMeta(options.html)
    : options.html;
  const withFavicons = customizationFavicons
    ? stripDefaultFaviconLinks(withSocialImage)
    : withSocialImage;
  const baseHtml = state.showcase.value
    ? blockOnAppStylesheets(withFavicons)
    : withFavicons;

  // A shared playlist or reading plan link whose record doesn't exist is a
  // 404 like an unknown book is. One whose load merely failed or timed out is
  // not.
  const sharedPageNotFound =
    state.playlists.playlistPageNotFound.value ||
    state.readingPlans.readingPlanPageNotFound.value;

  return {
    html: substitutions.reduce(
      (html, [placeholder, value]) =>
        replacePlaceholder(html, placeholder, value),
      baseHtml
    ),
    ...(notFound || sharedPageNotFound ? { notFound: true as const } : {}),
    ...(state.app.isSamplePage.value || state.showcase.value
      ? { headers: SAMPLE_PAGE_HEADERS }
      : {}),
  };
}

/**
 * A sample branding's page, and a sample's showcase page, stay out of
 * search results, and links clicked from them don't tell other sites where
 * the visitor came from, which would leak the private link.
 */
export const SAMPLE_PAGE_HEADERS: Readonly<Record<string, string>> = {
  "x-robots-tag": "noindex, nofollow",
  "referrer-policy": "no-referrer",
};
