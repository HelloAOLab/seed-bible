import { createContext } from "preact";
import { useContext } from "preact/hooks";
import type { BibleTheme } from "../managers";
/**
 * Runtime deployment configuration injected by the host server into the page
 * (as a `<script type="application/json" id="app-config">` element) and
 * passed directly to the app during SSR.
 *
 * This is how the app learns which path it is mounted under and where its
 * assets live — neither of which can be baked in at build time, because a
 * single build is served under many branch paths and from one shared asset
 * host.
 */
export interface BrandingConfig {
  appName: string;
  shortName: string;
  logo: string;
  icon: string;
  websiteUrl: string;
  disabledToolbarTools?: string[];
  defaultTranslationId?: string;
  whiteLabelThemes?: BibleTheme[];
  disabledSettings?: string[];
}

// Injected from Vite
declare const __BRANDING_CONFIG__: BrandingConfig | undefined;

export interface AppConfig {
  /**
   * Path prefix this deployment is mounted under, e.g. "/d/branch-develop".
   * Empty string for root (production `main`). Never has a trailing slash.
   */
  basePath: string;
  /**
   * Absolute origin where hashed assets are served from, e.g.
   * "https://assets.seedbible.com". Empty string means same-origin.
   */
  assetHost: string;

  /** Whether the app was rendered as a mobile version on the server */
  renderedAsMobile: boolean;

  /**
   * Whether the requesting `User-Agent` is WebKit-based (Safari, or any iOS
   * browser — all of which use WebKit regardless of what they call
   * themselves). Computed once from the request header so the client doesn't
   * need its own `navigator.userAgent` check.
   */
  renderedAsWebKit: boolean;

  /** The list of languages included in the `Accept-Language` header */
  acceptedLanguages: string[];
  /** Client branding configuration. */
  branding?: BrandingConfig;

  /**
   * Set when the page is served on a Custom Branding's own domain (e.g.
   * `bible.church.org`): the domain, and the `{recordName}.{id}` locator of
   * the branding it always shows. Absent on Seed Bible's own hosts. Filled
   * in by the host server (`server/customDomains.ts`), which has already
   * checked that CasualOS verified the domain for the branding's studio.
   */
  customDomain?: {
    hostname: string;
    customization: string;
    /** Seed Bible's own site, e.g. `https://seedbible.org`, for what a branded domain doesn't offer. */
    mainSiteOrigin: string;
  };

  /**
   * The host name a Custom Branding's own domain points its CNAME record at
   * to reach this deployment, e.g. `domains.seedbible.org`. Only set on Seed
   * Bible's own hosts, and only when the host server serves custom domains
   * (`CUSTOM_DOMAIN_TARGET`); without it the editor's Domain screen is
   * hidden.
   */
  customDomainTarget?: string;

  /**
   * Origin to put in links meant for other people (share links, invites,
   * links saved into notes), e.g. "https://seedbible.org". Absent on the
   * website, whose own origin already works for everyone. Set by the native
   * app build, whose own origin (`https://localhost`, `capacitor://localhost`)
   * only exists on that device. See `app/publicLinks.ts`.
   */
  publicOrigin?: string;

  /**
   * The exact request path (including deployment prefix and query string)
   * the SSR `render()` call that produced this HTML was invoked with — i.e.
   * `RenderOptions.path` in `entry-ssr.tsx`. The client's hydration gate
   * (`app/hydrationGate.ts`) compares this against the live URL before
   * deciding to hydrate rather than render.
   *
   * Absent whenever this HTML never actually went through `render()` — a
   * non-whitelisted branch's raw pre-rendered fallback, or `renderAndRespond`'s
   * catch-all fallback in `server/index.ts`, never substitute
   * `<!-- CONFIG_JSON -->` at all, so `readInjectedConfig()`'s `JSON.parse`
   * fails and this stays absent (via `DEFAULT_APP_CONFIG`) rather than lying
   * about having a real render behind it.
   */
  renderedForPath?: string;

  /**
   * The UI language the server rendered this page in. On a bare `/` the
   * server picks it from `Accept-Language` while the client picks it from
   * `navigator.languages`, so the gate compares the two. Absent on pages from
   * a server that predates this field, which means "can't tell" and is never
   * treated as a mismatch.
   */
  renderedLanguage?: string;

  /**
   * The commit whose SSR bundle actually produced this HTML — that bundle's
   * own `__GIT_COMMIT__` build constant, not anything derived from the
   * request URL.
   *
   * Ordinarily equal to the requested branch's own latest commit. Differs
   * when the requested branch isn't in the host server's
   * `ALLOWED_SSR_BRANCHES` whitelist and `DEFAULT_SSR_BRANCH` rendered the
   * page instead (see `server/index.ts`) — the DOM was then built by a
   * different branch's (and near-certainly different commit's) component
   * code than the one the client is about to hydrate with. The hydration
   * gate (`app/hydrationGate.ts`) compares this against the client's own
   * `__GIT_COMMIT__` and refuses to hydrate on a mismatch.
   *
   * Can also be absent for the same reasons `renderedForPath` can be
   * absent — an older server build that predates this field, for instance.
   * Unlike `renderedForPath`/`ssrChapterContentSettled`, an absent value
   * here is treated as a mismatch rather than given the benefit of the
   * doubt: an SSR document with no verifiable build identity is exactly the
   * case this field exists to catch, so the gate declines to hydrate onto
   * it.
   */
  renderedByCommit?: string;

  /**
   * False only when the SSR-only initial-chapter-load timeout
   * (`SSR_INITIAL_CHAPTER_TIMEOUT_MS` in `BibleReadingManager.tsx`) fired for
   * at least one tab, instead of the load settling normally — meaning this
   * document has reader chrome but is missing verse text a live client would
   * eventually show. Hydrating onto that would freeze the gap in place
   * rather than let the client's own (unbounded) fetch fill it in.
   *
   * Defaults to `true` so a config produced by an older server build that
   * predates this field doesn't block hydration purely on version skew.
   */
  ssrChapterContentSettled: boolean;
}

export const DEFAULT_APP_CONFIG: AppConfig = {
  basePath: "",
  assetHost: "",
  renderedAsMobile: false,
  renderedAsWebKit: false,
  acceptedLanguages: [],
  branding: import.meta.env.VITEST
    ? undefined
    : typeof __BRANDING_CONFIG__ !== "undefined"
      ? __BRANDING_CONFIG__
      : undefined,
  ssrChapterContentSettled: true,
};

/**
 * Reads the config the host server injected as a JSON `<script>` tag. Used
 * by the client entry at hydration time so the client mounts with the same
 * config the server rendered with (avoids hydration mismatches).
 */
export function readInjectedConfig(): AppConfig {
  if (typeof document === "undefined") {
    return DEFAULT_APP_CONFIG;
  }
  const el = document.getElementById("app-config");
  if (!el?.textContent) {
    return DEFAULT_APP_CONFIG;
  }
  try {
    const parsed = JSON.parse(el.textContent);
    return {
      ...DEFAULT_APP_CONFIG,
      ...parsed,
    };
  } catch (error) {
    console.error("CONFIG JSON PARSE FAILED:", error);
    return DEFAULT_APP_CONFIG;
  }
}
/** Prefixes a root-relative app path with the deployment base path. */
export function withBasePath(config: AppConfig, path: string): string {
  if (!config.basePath) return path;
  if (!path.startsWith("/")) return path;
  return `${config.basePath}${path}`;
}

const AppConfigContext = createContext<AppConfig>(DEFAULT_APP_CONFIG);

export const AppConfigProvider = AppConfigContext.Provider;

/** Reads the active deployment config from context (works on server + client). */
export function useAppConfig(): AppConfig {
  return useContext(AppConfigContext);
}
