/**
 * SSR host server.
 *
 * Behaviour depends on `NODE_ENV`:
 *
 *  - production: a single long-running multi-branch host process. It serves
 *    every branch deployment from pre-built SSR bundles resolved via the
 *    artifact store:
 *      - GET /                            → the root branch (production `main`)
 *      - GET /b/<name>                    → 302 to /b/<name>/<latest buildId>
 *      - GET /b/<name>/<buildId>          → that branch's pinned build
 *      - GET /?pattern=<name>...          → 302 to ao.bot (legacy deep links)
 *      - GET /healthz                     → liveness probe
 *      - POST /__invalidate?branch=       → drop the cached pointer for a branch
 *      - /api/notifications/*             → the push relay (`notifications.ts`)
 *      - POST /api/customization-analytics → a Custom Branding's visitor numbers
 *      - GET /api/tls-allowed?domain=     → on-demand TLS check for the proxy
 *    A request on a Custom Branding's own domain (see `customDomains.ts`)
 *    always gets the root branch, with that branding fixed in place; a host
 *    that is neither Seed Bible's own nor a verified branding domain gets a
 *    "this site isn't set up" page.
 *    Per request it resolves the branch's live build. Only branches in the
 *    `ALLOWED_SSR_BRANCHES` whitelist are server-side rendered by their own
 *    bundle: for those, the branch's latest SSR bundle is lazily loaded into
 *    its own worker thread (see `buildWorker.ts`) and cached, and its render()
 *    is called to produce HTML — for a pinned older build too, over that
 *    build's pre-rendered HTML. Any other branch still works, but its
 *    (untrusted) SSR bundle is never downloaded or imported. Such a branch is
 *    either rendered through the trusted `DEFAULT_SSR_BRANCH`'s bundle (when
 *    set) over its own pre-rendered HTML, or served that HTML as-is. Hashed
 *    assets are never served from disk here. Each deployment's hashed chunks are
 *    namespaced per branch/build and referenced at the absolute asset host, so
 *    the client loads them straight from the CDN — they do not transit this
 *    server. The proxy below still backstops same-origin asset requests (e.g.
 *    the root-scoped PWA shell — `sw.js`, `registerSW.js`, the web manifest):
 *    such a request is reverse-proxied to the asset host (CDN/S3), streaming the
 *    upstream response straight back to the client.
 *
 *  - non-production: an Express + Vite dev server with HMR. The SSR entry is
 *    loaded fresh from source on every request via `vite.ssrLoadModule`, so no
 *    build step is required. None of the production host code runs in this mode.
 */
import {
  createServer,
  type IncomingMessage,
  type IncomingHttpHeaders,
  type Server,
  type ServerResponse,
} from "node:http";
import { pipeline, Readable } from "node:stream";
import { pipeline as streamPipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { createGzip } from "node:zlib";
import {
  BuildNotFoundError,
  createStore,
  type ArtifactStore,
  type BranchPointer,
} from "./store";
import { BuildCache } from "./buildCache";
import { startBuildWorker, type RenderFn } from "./buildWorker";
import Bowser from "bowser";
import escapeHtml from "escape-html";
import { PointerCache } from "./pointerCache";
import {
  BRANCH_MANIFEST_PATH,
  branchAppFileAssetPath,
  isBranchAppFile,
} from "./branchAppFiles";
import { parseAcceptLanguages } from "./lang.js";
import {
  createNotificationsRelay,
  readNotificationsConfig,
  serveNotificationsApi,
  type NotificationsRelay,
} from "./notifications";
import { appLinksConfigFromEnv, appLinksFileFor } from "./appLinks";
import { BRANDING_ICONS_API_PATH } from "../packages/seed-bible/seed-bible/app/brandingIcons";

import { handleBrandingIconsRequest, logoHostsFromEnv } from "./brandingIcons";
import {
  CustomDomains,
  PRIMARY_SITE,
  TLS_ALLOWED_PATH,
  WEB_MANIFEST_PATH,
  customDomainsConfigFromEnv,
  handleTlsAllowed,
  siteNotSetUpPage,
  type BrandedDomain,
  siteAppConfig,
  type SiteAppConfig,
  type SiteResolution,
} from "./customDomains";
import { loadedEnvFiles } from "./envFiles";
import { isDeploymentName, parseRequestUrl } from "./requestUrl";
import {
  CUSTOMIZATION_ANALYTICS_PATH,
  createCustomizationAnalyticsService,
  customizationAnalyticsConfigFromEnv,
  handleCustomizationAnalytics,
} from "./customizationAnalytics";
import { SpanKind, type Span } from "@opentelemetry/api";
import {
  expressSpanMiddleware,
  extractContext,
  initTelemetry,
  instrumentStore,
  markRenderDegraded,
  recordAssetProxy,
  recordCacheLookup,
  recordError,
  recordHttpRequest,
  recordRender,
  recordRenderTimings,
  requestSpanAttributes,
  routeLabel,
  setResponseStatus,
  setRouteAttributes,
  withSpan,
  type Telemetry,
} from "./telemetry";

export type { RenderFn } from "./buildWorker";

const IS_PRODUCTION = process.env.NODE_ENV === "production";
const PORT = Number(process.env.PORT ?? 3002);
const ROOT_BRANCH = process.env.ROOT_BRANCH ?? "main";
const ASSET_HOST = process.env.ASSET_HOST ?? "";
const POINTER_TTL_MS = Number(process.env.POINTER_TTL_MS ?? 10_000);
const MODULE_CACHE_MAX = Number(process.env.MODULE_CACHE_MAX ?? 20);
/**
 * How many builds may have a live SSR worker at once. Each holds its own copy
 * of a ~10 MB bundle plus its heap (~70 MB), so this is the main lever on the
 * host's memory.
 */
const SSR_WORKERS_MAX = Number(process.env.SSR_WORKERS_MAX ?? 4);
/**
 * Bounds an SSR bundle's initial load and each render. A render that runs over
 * falls back to the unrendered HTML, as a render that throws does.
 */
const SSR_RENDER_TIMEOUT_MS = Number(
  process.env.SSR_RENDER_TIMEOUT_MS ?? 15_000
);
/**
 * How long a build that failed to load is remembered. Until then, requests for
 * it fail fast instead of each downloading the bundle and starting a worker.
 */
const SSR_LOAD_FAILURE_TTL_MS = Number(
  process.env.SSR_LOAD_FAILURE_TTL_MS ?? 30_000
);

const INVALIDATION_SECRET = process.env.INVALIDATION_SECRET ?? "";
const APP_LINKS = appLinksConfigFromEnv(process.env);

const customizationAnalytics = createCustomizationAnalyticsService(
  customizationAnalyticsConfigFromEnv(process.env)
);
/** Where `POST /api/branding-icons` may download logos from. */
const LOGO_HOSTS = logoHostsFromEnv(process.env);

const customDomainsConfig = customDomainsConfigFromEnv(process.env, {
  allowOverrides: !IS_PRODUCTION,
});
/** `null` while custom domains are off (no `PRIMARY_HOSTS`): every host is then Seed Bible's own. */
const customDomains = customDomainsConfig
  ? new CustomDomains(customDomainsConfig)
  : null;

/** How a request's host is served; every host is primary while custom domains are off. */
function resolveSite(req: IncomingMessage): Promise<SiteResolution> {
  return customDomains
    ? customDomains.resolveSite(req.headers.host)
    : Promise.resolve(PRIMARY_SITE);
}

/**
 * Comma-separated whitelist of branches that are server-side rendered by their
 * own latest SSR bundle (a pinned older build's HTML is rendered through it
 * too; old builds are never imported). A branch outside this set never has its (untrusted) bundle
 * downloaded or imported; it is instead either rendered via `DEFAULT_SSR_BRANCH`
 * (if set) or served its pre-rendered HTML as-is.
 */
const ALLOWED_SSR_BRANCHES = new Set(
  (process.env.ALLOWED_SSR_BRANCHES ?? ROOT_BRANCH)
    .split(",")
    .map((b) => b.trim())
    .filter(Boolean)
);

/**
 * Optional trusted branch whose SSR bundle renders any non-whitelisted branch.
 * When set, a non-whitelisted branch's pre-rendered HTML is rendered through
 * this branch's render() — the requested branch's own bundle is still never
 * imported. When empty, non-whitelisted branches are served their HTML as-is.
 */
const DEFAULT_SSR_BRANCH = (process.env.DEFAULT_SSR_BRANCH ?? "").trim();

interface ClientConfig {
  renderedAsMobile: boolean;
  renderedAsWebKit: boolean;
  acceptedLanguages: string[];
}

/**
 * Matches the client's own (former) `isWebKit()` check in `app/main.tsx`, so
 * moving the check server-side doesn't change which requests it flags. Every
 * iOS browser reports as WebKit regardless of its own UA string (Chrome on
 * iOS included), which the `iPad|iPhone|iPod` branch below catches even when
 * the `AppleWebKit`-without-`Chrome` branch wouldn't.
 */
function isWebKitUserAgent(userAgent: string): boolean {
  return (
    (/AppleWebKit/.test(userAgent) && !/Chrome/.test(userAgent)) ||
    /\b(iPad|iPhone|iPod)\b/.test(userAgent)
  );
}

/** Derives per-client render config (mobile, WebKit, languages) from request headers. */
export function clientConfigFromHeaders(
  headers: IncomingHttpHeaders
): ClientConfig {
  const userAgent = headers["user-agent"] ?? "";
  // Bowser throws on an empty string, and scanners often send no User-Agent.
  const renderedAsMobile =
    userAgent !== "" &&
    Bowser.getParser(userAgent).getPlatformType(true) === "mobile";
  const renderedAsWebKit = isWebKitUserAgent(userAgent);
  const acceptedLanguages = headers["accept-language"]
    ? parseAcceptLanguages(headers["accept-language"])
    : [];
  return { renderedAsMobile, renderedAsWebKit, acceptedLanguages };
}

// ─── Gzip compression ────────────────────────────────────────────────────────

/** Below this size, gzip's overhead isn't worth the CPU cost. */
const GZIP_THRESHOLD_BYTES = 1024;

/** Content-Type prefixes worth gzipping; binary/already-compressed formats are excluded. */
const COMPRESSIBLE_CONTENT_TYPE_RE =
  /^(text\/|application\/(json|javascript|manifest\+json)|image\/svg)/i;

function acceptsGzip(headers: IncomingHttpHeaders): boolean {
  const acceptEncoding = headers["accept-encoding"];
  return typeof acceptEncoding === "string" && /\bgzip\b/i.test(acceptEncoding);
}

/**
 * Resolves once the response body has actually been flushed to the socket.
 *
 * Both the gzip path in `sendHtml` and the asset proxy stream their body with
 * `pipeline`, which returns before the transfer completes. Timing a request
 * without waiting for this would stop the clock too early and understate
 * latency on nearly every page. `close` is listened for as well as `finish` so
 * an aborted connection still settles this rather than leaking a span.
 */
export function responseFinished(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  const socket = res.socket;
  if (
    res.writableFinished ||
    res.closed ||
    res.destroyed ||
    socket?.destroyed === true
  ) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    // Removes every listener once any fires, because a kept-alive socket
    // serves many requests and would otherwise collect one per request.
    const done = (): void => {
      res.off("finish", done);
      res.off("close", done);
      req.off("aborted", done);
      socket?.off("close", done);
      resolve();
    };
    res.once("finish", done);
    res.once("close", done);
    // Bun is the reason for the next two. When a client disconnects mid-
    // transfer it emits nothing at all on the response — no "close", and
    // `res.closed`/`res.destroyed` stay false/undefined — while the request
    // aborts and the socket is destroyed. Waiting only on the response would
    // hang forever there, leaking the span and losing the request entirely.
    req.once("aborted", done);
    socket?.once("close", done);
  });
}

/** Whether a streaming error only means the client went away mid-response. */
function isClientDisconnect(err: NodeJS.ErrnoException): boolean {
  return (
    err.code === "ERR_STREAM_PREMATURE_CLOSE" ||
    err.code === "ERR_STREAM_UNABLE_TO_PIPE"
  );
}

/** Logs a streaming response failure; `pipeline` has already torn down every stage. */
function logStreamFailure(
  context: string,
  err: NodeJS.ErrnoException | null
): void {
  if (err && !isClientDisconnect(err)) {
    console.error(`${context}:`, err);
  }
}

/**
 * Whether the client already closed the connection, e.g. by reloading or
 * navigating away during a long render. Under Bun, writing to such a response
 * throws instead of failing quietly. Bun also leaves `res.destroyed` unset
 * after a disconnect and only destroys the socket, hence the socket check.
 */
function clientGone(res: ServerResponse): boolean {
  return res.writableEnded || res.destroyed || res.socket?.destroyed === true;
}

/**
 * Per-request timings for the `Server-Timing` header, keyed by request so
 * they reach `sendHtml` without threading them through every route.
 */
const requestTimings = new WeakMap<
  IncomingMessage,
  { start?: number; renderMs?: number }
>();

function recordRequestTiming(
  req: IncomingMessage,
  timing: { start?: number; renderMs?: number }
): void {
  requestTimings.set(req, { ...requestTimings.get(req), ...timing });
}

/**
 * Tells the browser how long the server spent on this response, so client
 * performance reporting (`app/webVitalsBreakdown.ts`) can separate server
 * time from network time in the wait for the first byte. `total` covers
 * everything up to sending headers (pointer lookup, build load, render);
 * `render` is just the SSR render.
 */
function serverTimingHeader(req: IncomingMessage): string | undefined {
  const timing = requestTimings.get(req);
  const entries: string[] = [];
  if (timing?.start !== undefined) {
    entries.push(`total;dur=${(performance.now() - timing.start).toFixed(1)}`);
  }
  if (timing?.renderMs !== undefined) {
    entries.push(`render;dur=${timing.renderMs.toFixed(1)}`);
  }
  return entries.length > 0 ? entries.join(", ") : undefined;
}

/** The extra headers a rendered page asks for, if any. */
function pageHeaders(
  result: Awaited<ReturnType<RenderFn>>
): Record<string, string> {
  return typeof result === "object" && "headers" in result && result.headers
    ? result.headers
    : {};
}

/**
 * Writes an HTML response, gzip-compressing it when the client supports it
 * and the body is large enough for compression to be worthwhile. Compression
 * is streamed through a Transform rather than buffered in full, so only one
 * chunk's worth of compressed output is held at a time.
 */
function sendHtml(
  req: IncomingMessage,
  res: ServerResponse,
  statusCode: number,
  html: string,
  extraHeaders: Record<string, string> = {}
): void {
  // A response already started must not get a second one, e.g. from a
  // caller's error fallback after the first write failed.
  if (res.headersSent) return;
  if (clientGone(res)) {
    // Nothing is written, but the request is still recorded with the status
    // it would have had rather than the default 200.
    res.statusCode = statusCode;
    return;
  }

  const body = Buffer.from(html, "utf8");
  const headers: Record<string, string> = {
    ...extraHeaders,
    "content-type": "text/html; charset=utf-8",
    vary: "accept-encoding",
  };
  const serverTiming = serverTimingHeader(req);
  if (serverTiming) headers["server-timing"] = serverTiming;

  if (body.length >= GZIP_THRESHOLD_BYTES && acceptsGzip(req.headers)) {
    headers["content-encoding"] = "gzip";
    res.writeHead(statusCode, headers);
    const source = Readable.from(body);
    const gzip = createGzip();
    // The connection can still close between the check above and here; Bun
    // reports that by throwing rather than through the callback.
    try {
      pipeline(source, gzip, res, (err) =>
        logStreamFailure("gzip HTML response failed", err)
      );
    } catch (err) {
      source.destroy();
      gzip.destroy();
      // Headers are already out, so the response can't be answered any other
      // way. Closing it frees the client and lets `responseFinished` settle.
      res.destroy(err as Error);
      logStreamFailure(
        "gzip HTML response failed",
        err as NodeJS.ErrnoException
      );
    }
    return;
  }

  res.writeHead(statusCode, headers);
  res.end(body);
}

// ─── Production: multi-branch host ───────────────────────────────────────────

// Instantiated by startProdServer(); never created in dev mode.
let store!: ArtifactStore;

// The push relay (`/api/notifications/*`). Created by whichever server starts.
let notificationsRelay: NotificationsRelay | null = null;

/**
 * Answers for Custom Branding domains, where push is off: a push's link opens
 * the main site, and people there have accounts of their own that the relay's
 * calls to CasualOS, made in the main site's name, aren't set up for.
 */
const brandedSiteRelay = createNotificationsRelay({
  config: readNotificationsConfig({}),
});

function notificationsRelayFor(
  site: SiteResolution
): NotificationsRelay | null {
  return site.kind === "primary" ? notificationsRelay : brandedSiteRelay;
}

// ─── Pointer cache (branch → live buildId), short TTL ────────────────────────
const pointerCache = new PointerCache<BranchPointer | null>(
  (branch) => store.readPointer(branch),
  POINTER_TTL_MS,
  (result) => recordCacheLookup("pointer", result)
);

function resolvePointer(branch: string): Promise<BranchPointer | null> {
  return pointerCache.get(branch);
}

// ─── Module cache (buildId → SSR worker + pre-rendered html), LRU ────────────
// Each build renders in its own worker thread. Evicting or invalidating a build
// retires its worker, which is the only way to free an imported bundle — a
// module imported on this thread could never be unloaded, so each deploy used
// to add another copy of the app that stayed for the life of the process.
interface ModuleEntry {
  render: RenderFn;
  html: string;
  acquire(): (() => void) | null;
  retire(): void;
}
const moduleCache = new BuildCache<ModuleEntry>(
  SSR_WORKERS_MAX,
  SSR_LOAD_FAILURE_TTL_MS
);

async function loadBuild(
  branch: string,
  buildId: string
): Promise<ModuleEntry> {
  const key = `${branch}@${buildId}`;
  const { entry, hit } = moduleCache.get(key, async () => {
    const { serverModulePath, html } = await store.fetchArtifacts(
      branch,
      buildId
    );
    // The worker can exit before startBuildWorker resolves. Keep the binding available to onExit.
    // eslint-disable-next-line prefer-const
    let loaded: ModuleEntry | undefined;
    // Evaluating a branch's SSR bundle is a cold-start cliff — the first
    // request for a build pays for it while later ones hit the cache. Give it
    // its own span so those outlier latencies are explainable.
    const worker = await withSpan(
      "build.import",
      {
        attributes: {
          "seedbible.branch": branch,
          "seedbible.build_id": buildId,
        },
      },
      () =>
        startBuildWorker({
          modulePath: serverModulePath,
          timeoutMs: SSR_RENDER_TIMEOUT_MS,
          // A crashed worker must not stay cached, or every later request
          // for the build would fail until it was evicted.
          onExit: () => {
            if (loaded) moduleCache.forget(key, loaded);
          },
        })
    );
    loaded = {
      render: worker.render,
      html,
      acquire: worker.acquire,
      retire: worker.retire,
    };
    return loaded;
  });
  recordCacheLookup("module", hit ? "hit" : "miss");
  return entry;
}

/**
 * Loads a build and holds it until `release()` is called, so a deploy's
 * invalidation or an eviction can't stop its worker between handing it out and
 * rendering with it (e.g. while the request fetches a pinned build's HTML).
 * Rejects if the build fails to load.
 */
async function holdBuild(
  branch: string,
  buildId: string
): Promise<{ build: ModuleEntry; release: () => void }> {
  // A build retired after the cache handed it out but before it could be held
  // is gone from the cache by then, so the second attempt loads a fresh one.
  for (let attempt = 0; attempt < 2; attempt++) {
    const build = await loadBuild(branch, buildId);
    const release = build.acquire();
    if (release) return { build, release };
  }
  throw new Error(`SSR worker for ${branch}@${buildId} stopped before use`);
}

// ─── HTML cache (buildId → pre-rendered html), LRU ───────────────────────────
// Used for non-SSR branches: their pre-rendered HTML is served as-is, so the
// SSR bundle is never fetched or imported.
const htmlCache = new Map<string, string>(); // insertion-ordered → LRU

async function loadHtml(branch: string, buildId: string): Promise<string> {
  const key = `${branch}@${buildId}`;
  const existing = htmlCache.get(key);
  if (existing !== undefined) {
    // Refresh LRU recency.
    htmlCache.delete(key);
    htmlCache.set(key, existing);
    recordCacheLookup("html", "hit");
    return existing;
  }
  recordCacheLookup("html", "miss");

  const html = await store.fetchHtml(branch, buildId);
  htmlCache.set(key, html);
  while (htmlCache.size > MODULE_CACHE_MAX) {
    const oldest = htmlCache.keys().next().value as string;
    htmlCache.delete(oldest);
  }
  return html;
}

// ─── Routing ─────────────────────────────────────────────────────────────────
export interface Route {
  branch: string;
  /** Path prefix this deployment is mounted under (no trailing slash). */
  basePath: string;
  /** Full request path + query passed to the app (includes the deployment prefix). */
  appUrl: string;
  /** If present, skip pointer lookup and load this build directly. */
  patternVersion?: string;
}

/**
 * Maps a request URL to a branch deployment. Branch deployments are mounted
 * under a `/b/<branch>` path prefix, optionally pinned to a build via
 * `/b/<branch>/<buildId>`; everything else resolves to the root branch.
 * Returns `null` for a branch or build name no deployment can have.
 */
function resolveRoute(rawUrl: string): Route | null {
  const parsed = new URL(rawUrl, "http://localhost");
  const segments = parsed.pathname.split("/").filter(Boolean);

  if (segments[0] === "b" && segments.length >= 2) {
    const branch = segments[1]!;
    const patternVersion = segments[2];
    if (
      !isDeploymentName(branch) ||
      (patternVersion !== undefined && !isDeploymentName(patternVersion))
    ) {
      return null;
    }

    return {
      branch,
      basePath: patternVersion
        ? `/b/${branch}/${patternVersion}`
        : `/b/${branch}`,
      appUrl: `${parsed.pathname}${parsed.search}`,
      patternVersion,
    };
  }

  return rootRoute(rawUrl);
}

/**
 * The root branch, whatever the path. Custom domains always get this, so a
 * `/b/<branch>` preview can't be opened under a church's address.
 */
function rootRoute(rawUrl: string): Route {
  const parsed = new URL(rawUrl, "http://localhost");
  return {
    branch: ROOT_BRANCH,
    basePath: "",
    appUrl: `${parsed.pathname}${parsed.search}`,
    patternVersion: undefined,
  };
}

/**
 * Runs an SSR render() over the given pre-rendered HTML and writes the
 * result. If render() throws, the error is logged and the unrendered
 * `preRenderedHtml` is served as-is instead of failing the request — the
 * client still gets a working page (just without server-rendered content).
 */
export async function renderAndRespond(
  req: IncomingMessage,
  res: ServerResponse,
  render: RenderFn,
  route: Route,
  preRenderedHtml: string,
  siteConfig: SiteAppConfig = {}
): Promise<void> {
  const { renderedAsMobile, renderedAsWebKit, acceptedLanguages } =
    clientConfigFromHeaders(req.headers);

  let result: Awaited<ReturnType<RenderFn>>;
  const renderStart = performance.now();
  let renderFailed = false;
  try {
    result = await withSpan(
      "ssr.render",
      {
        attributes: {
          "seedbible.branch": route.branch,
          "seedbible.rendered_as_mobile": renderedAsMobile,
        },
      },
      async () => {
        const rendered = await render({
          path: route.appUrl,
          config: {
            basePath: route.basePath,
            assetHost: ASSET_HOST,
            renderedAsMobile,
            renderedAsWebKit,
            acceptedLanguages,
            ...siteConfig,
          },
          html: preRenderedHtml,
        });
        recordRenderTimings(rendered);
        return rendered;
      }
    );
  } catch (err) {
    renderFailed = true;
    console.error(
      `SSR render() failed for branch "${route.branch}" (${route.appUrl}); falling back to unrendered HTML:`,
      err
    );
    // This path answers 200 with a page that has no server-rendered content, so
    // from the outside the site looks healthy. Flag it on the request span and
    // count it — otherwise the degradation is invisible.
    markRenderDegraded();
    result = { html: preRenderedHtml };
  } finally {
    recordRender(renderStart, route.branch, renderFailed);
    recordRequestTiming(req, { renderMs: performance.now() - renderStart });
  }

  if (typeof result === "object" && result !== null && "redirectTo" in result) {
    if (clientGone(res)) {
      res.statusCode = result.redirectStatus ?? 301;
      return;
    }
    res.writeHead(result.redirectStatus ?? 301, {
      location: result.redirectTo,
      ...(result.vary ? { vary: result.vary } : {}),
    });
    res.end();
    return;
  }

  const notFound =
    typeof result === "object" &&
    result !== null &&
    "notFound" in result &&
    result.notFound;
  const html = typeof result === "string" ? result : result.html;

  // The HTML is per-build and cheap to regenerate; let the CDN cache it
  // briefly but always revalidate so a pointer flip is picked up fast.
  sendHtml(req, res, notFound ? 404 : 200, html, {
    ...pageHeaders(result),
    "cache-control": "public, max-age=0, must-revalidate",
  });
}

/**
 * Hashed-asset path extensions. A request whose path ends in one of these is
 * reverse-proxied to the asset host rather than treated as an app route.
 */
const ASSET_PATH_RE =
  /\.(js|mjs|cjs|css|map|json|wasm|woff2?|ttf|otf|eot|ico|png|jpe?g|gif|svg|webp|avif|txt|xml|webmanifest)$/i;

/** Request headers worth forwarding upstream (conditional + content negotiation). */
const FORWARDED_ASSET_HEADERS = [
  "accept",
  "accept-encoding",
  "if-none-match",
  "if-modified-since",
  "range",
  "user-agent",
];

/**
 * Reverse-proxies an asset request to `ASSET_HOST`, streaming the upstream
 * response back. Conditional/range headers are passed through so the origin can
 * answer 304/206. Body-framing headers from upstream are dropped because the
 * fetch client may have transparently decompressed the body — Node sets the
 * correct framing for what we actually write.
 */
async function proxyAsset(
  req: IncomingMessage,
  res: ServerResponse,
  pathAndQuery: string
): Promise<void> {
  const forwardHeaders: Record<string, string> = {};
  for (const name of FORWARDED_ASSET_HEADERS) {
    const value = req.headers[name];
    if (typeof value === "string") forwardHeaders[name] = value;
  }

  const upstreamUrl = `${ASSET_HOST}${pathAndQuery}`;
  const proxyStart = performance.now();

  // The span stays open across the whole exchange — upstream fetch *and* body
  // transfer. Ending it once the headers arrived would report every asset as
  // instant no matter how large the file or how slow the client, and would let
  // a mid-stream failure land after the span had already closed.
  await withSpan(
    "asset.proxy",
    { kind: SpanKind.CLIENT, attributes: { "url.full": upstreamUrl } },
    async (span) => {
      let upstream: Response;
      try {
        upstream = await fetch(upstreamUrl, {
          method: "GET",
          headers: forwardHeaders,
          redirect: "manual",
        });
      } catch (err) {
        console.error(`Asset proxy failed for ${pathAndQuery}:`, err);
        recordError(span, err);
        recordAssetProxy(proxyStart, 502);
        res.writeHead(502, { "content-type": "text/plain" });
        res.end("Bad gateway");
        return;
      }
      span.setAttribute("http.response.status_code", upstream.status);

      const headers: Record<string, string> = {};
      upstream.headers.forEach((value, key) => {
        switch (key.toLowerCase()) {
          case "content-encoding":
          case "content-length":
          case "transfer-encoding":
          case "connection":
            return;
          default:
            headers[key] = value;
        }
      });

      // Only gzip a full 200 response — a 206 (range) or 304 (not modified) has
      // no body worth compressing, and re-encoding a byte range would corrupt
      // it. This also assumes `fetch` has fully decoded any upstream
      // content-coding (it does, transparently) — if the asset host ever served
      // a coding undici leaves encoded, this would gzip an already-encoded body
      // and corrupt it.
      const shouldGzip =
        upstream.status === 200 &&
        !!upstream.body &&
        COMPRESSIBLE_CONTENT_TYPE_RE.test(headers["content-type"] ?? "") &&
        acceptsGzip(req.headers);
      if (shouldGzip) headers["content-encoding"] = "gzip";
      headers["vary"] = "accept-encoding";

      res.writeHead(upstream.status, headers);
      if (!upstream.body) {
        res.end();
        recordAssetProxy(proxyStart, upstream.status);
        return;
      }

      const upstreamBody = Readable.fromWeb(
        upstream.body as NodeReadableStream<Uint8Array>
      );
      const gzip = shouldGzip ? createGzip() : null;
      // When the asset host fails mid-body, `pipeline` closes the response as
      // it tears down, so `disconnected` below wins the race and the failure
      // would pass for a client that left. Watching the stages themselves
      // catches it. Attached before streaming starts so no error is missed.
      let stageError: NodeJS.ErrnoException | undefined;
      const noteStageError = (err: NodeJS.ErrnoException): void => {
        stageError ??= err;
      };
      upstreamBody.on("error", noteStageError);
      gzip?.on("error", noteStageError);
      // Listeners are attached before streaming starts, so a disconnect that
      // happens immediately is not missed.
      const disconnected = responseFinished(req, res);
      const streaming = gzip
        ? streamPipeline(upstreamBody, gzip, res)
        : streamPipeline(upstreamBody, res);
      // Under Bun this promise never settles when the client goes away, hence
      // the race below. Marking it handled here keeps a late rejection from
      // surfacing as an unhandled one; `race` still sees the original.
      void streaming.catch(() => {});
      let failure: NodeJS.ErrnoException | undefined;
      try {
        await Promise.race([streaming, disconnected]);
      } catch (err) {
        failure = err as NodeJS.ErrnoException;
      }
      failure ??= stageError;
      if (failure) {
        logStreamFailure(
          `Asset proxy${shouldGzip ? " gzip" : ""} failed for ${pathAndQuery}`,
          failure
        );
        // A client that navigates away mid-download aborts the stream. That is
        // normal browser behaviour, not a server fault, so it should not mark
        // the span as an error.
        if (!isClientDisconnect(failure)) {
          recordError(span, failure);
        }
      }
      recordAssetProxy(proxyStart, upstream.status);
    }
  );
}

/**
 * Where a root-scoped file is on the asset host. Usually the same path, but a
 * branch's own app files (see `branchAppFiles.ts`) are found through the same
 * pointer as its pages. Each build's copy has its own URL there, so the CDN
 * can't hand out an older build's. Null when the root branch has no live build.
 */
async function assetPathFor(pathname: string): Promise<string | null> {
  if (!isBranchAppFile(pathname)) return pathname;
  const pointer = await resolvePointer(ROOT_BRANCH);
  return (
    pointer && branchAppFileAssetPath(pathname, ROOT_BRANCH, pointer.buildId)
  );
}

/**
 * A branded domain's web app manifest: Seed Bible's own from the asset host,
 * renamed after the branding (see `CustomDomains.brandedManifest`). Falls
 * back to proxying the plain manifest when either can't be read, since a
 * page without a manifest can't be installed at all.
 */
async function serveBrandedManifest(
  req: IncomingMessage,
  res: ServerResponse,
  domains: CustomDomains,
  domain: BrandedDomain,
  manifestPath: string
): Promise<void> {
  try {
    const upstream = await fetch(`${ASSET_HOST}${manifestPath}`, {
      signal: AbortSignal.timeout(5_000),
    });
    const base: unknown = upstream.ok ? await upstream.json() : null;
    const manifest =
      base && typeof base === "object" && !Array.isArray(base)
        ? await domains.brandedManifest(domain, base as Record<string, unknown>)
        : null;
    if (manifest) {
      res.writeHead(200, {
        "content-type": "application/manifest+json",
        "cache-control": "public, max-age=0, must-revalidate",
      });
      res.end(JSON.stringify(manifest));
      return;
    }
  } catch (err) {
    console.error(`Branded manifest failed for ${domain.hostname}:`, err);
  }
  await proxyAsset(req, res, manifestPath);
}

/**
 * Entry point for every request. Opens the server span, then delegates to
 * `dispatch` for the actual routing.
 */
async function handle(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  const url = req.url ?? "/";

  // Answered before any span is opened: liveness probes fire every few seconds
  // and carry no information, so tracing them would drown out real traffic and
  // skew the latency histogram.
  if (url === "/healthz") {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("ok");
    return;
  }

  const parsedUrl = parseRequestUrl(url, res);
  if (!parsedUrl) return;

  // Asked by the reverse proxy, under its own host name rather than the
  // domain in question, so it comes before anything that depends on the host.
  if (parsedUrl.pathname === TLS_ALLOWED_PATH) {
    await handleTlsAllowed(res, parsedUrl, customDomains);
    return;
  }

  // Also answered untraced: only Apple's and Google's verifiers fetch these.
  // Must come before the asset proxy, which would otherwise claim
  // `assetlinks.json` by its extension and forward it to the CDN.
  const appLinksFile = appLinksFileFor(parsedUrl.pathname, APP_LINKS);
  if (appLinksFile !== null) {
    // On a custom domain they would let the native apps claim the church's
    // address and open its links in Seed Bible's own app.
    if (customDomains && !customDomains.isPrimaryHost(req.headers.host)) {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("Not found");
      return;
    }
    res.writeHead(200, {
      "content-type": "application/json",
      "cache-control": "public, max-age=3600",
    });
    res.end(appLinksFile);
    return;
  }

  const isAssetRequest =
    Boolean(ASSET_HOST) && ASSET_PATH_RE.test(parsedUrl.pathname);
  const method = req.method ?? "GET";
  // A bounded label — the raw path contains branch names and build ids, which
  // would be unbounded cardinality as a metric attribute.
  const routeName = isAssetRequest
    ? "asset-proxy"
    : routeLabel(parsedUrl.pathname);
  let metricBranch = "";
  const start = performance.now();
  recordRequestTiming(req, { start });

  await withSpan(
    `${method} ${routeName}`,
    {
      kind: SpanKind.SERVER,
      // Continue an upstream trace (CDN, load balancer) when one is present.
      parent: extractContext(req.headers),
      attributes: requestSpanAttributes({
        method,
        pathname: parsedUrl.pathname,
        route: routeName,
        httpVersion: req.httpVersion,
        host:
          typeof req.headers.host === "string" ? req.headers.host : undefined,
        clientAddress: req.socket.remoteAddress ?? undefined,
        userAgent:
          typeof req.headers["user-agent"] === "string"
            ? req.headers["user-agent"]
            : undefined,
      }),
    },
    async (span) => {
      try {
        // Inside the span, so a slow custom domain lookup shows in the trace.
        const site = await resolveSite(req);
        // Resolved once here and handed to dispatch, which needs the same
        // value for actual routing — deriving it twice risks the two copies
        // drifting apart.
        const route =
          site.kind === "primary" ? resolveRoute(url) : rootRoute(url);
        if (
          route &&
          !isAssetRequest &&
          routeName !== "/__invalidate" &&
          !routeName.startsWith("/api/notifications/")
        ) {
          metricBranch = route.branch;
        }
        await dispatch(
          req,
          res,
          url,
          parsedUrl,
          route,
          site,
          isAssetRequest,
          span
        );
        // Gzipped and proxied responses stream after dispatch returns; wait for
        // the body to be flushed so the recorded duration covers it.
        await responseFinished(req, res);
      } finally {
        setResponseStatus(span, res.statusCode);
        recordHttpRequest(start, {
          method,
          statusCode: res.statusCode,
          route: routeName,
          branch: metricBranch,
        });
      }
    }
  );
}

async function dispatch(
  req: IncomingMessage,
  res: ServerResponse,
  url: string,
  parsedUrl: URL,
  route: Route | null,
  site: SiteResolution,
  isAssetRequest: boolean,
  span: Span
): Promise<void> {
  if (site.kind === "unknown" || site.kind === "unavailable") {
    const page = siteNotSetUpPage(
      site,
      customDomains?.config.publicOrigin ?? ""
    );
    sendHtml(req, res, page.status, page.html, page.headers);
    return;
  }

  const relay = notificationsRelayFor(site);
  if (
    relay &&
    (await serveNotificationsApi(relay, req, res, parsedUrl.pathname))
  ) {
    return;
  }
  if (parsedUrl.pathname === BRANDING_ICONS_API_PATH) {
    await handleBrandingIconsRequest(req, res, { allowedHosts: LOGO_HOSTS });
    return;
  }
  if (parsedUrl.pathname === CUSTOMIZATION_ANALYTICS_PATH) {
    await handleCustomizationAnalytics(req, res, customizationAnalytics);
    return;
  }

  // Legacy CasualOS deep links used a `?pattern=` query param. Redirect those
  // to the ao.bot host, preserving the full query string.
  if (parsedUrl.searchParams.has("pattern")) {
    res.writeHead(302, { location: `https://ao.bot/${parsedUrl.search}` });
    res.end();
    return;
  }

  if (url.startsWith("/__invalidate") && site.kind === "primary") {
    if (
      INVALIDATION_SECRET &&
      req.headers["x-invalidation-secret"] !== INVALIDATION_SECRET
    ) {
      res.writeHead(403, { "content-type": "text/plain" });
      res.end("Forbidden");
      return;
    }

    const branch = new URL(url, "http://localhost").searchParams.get("branch");
    if (branch) {
      pointerCache.delete(branch);
      moduleCache.deleteWhere((key) => key.startsWith(`${branch}@`));
      for (const key of [...htmlCache.keys()]) {
        if (key.startsWith(`${branch}@`)) htmlCache.delete(key);
      }
    } else {
      pointerCache.clear();
    }
    res.writeHead(204);
    res.end();
    return;
  }

  // Reverse-proxy same-origin asset requests to the asset host. Versioned
  // hashed chunks load directly from the CDN and never reach here; this path
  // backstops root-scoped same-origin files like the PWA shell (sw.js,
  // registerSW.js, the web manifest). Without an asset host configured there is
  // nowhere to forward them, so let them fall through to the app router (and 404).

  if (isAssetRequest) {
    let assetPath: string | null;
    try {
      assetPath = await assetPathFor(parsedUrl.pathname);
    } catch (err) {
      console.error(`Finding ${parsedUrl.pathname} failed:`, err);
      res.writeHead(502, { "content-type": "text/plain" });
      res.end("Bad gateway");
      return;
    }
    if (assetPath === null) {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("Not found");
      return;
    }
    if (
      site.kind === "branded" &&
      (parsedUrl.pathname === WEB_MANIFEST_PATH ||
        parsedUrl.pathname === BRANCH_MANIFEST_PATH) &&
      customDomains
    ) {
      await serveBrandedManifest(
        req,
        res,
        customDomains,
        site.domain,
        assetPath
      );
      return;
    }
    await proxyAsset(req, res, `${assetPath}${parsedUrl.search}`);
    return;
  }

  if (site.kind === "branded" && customDomains) {
    const redirectTo = await customDomains.customizationRedirect(
      site.domain,
      parsedUrl
    );
    if (redirectTo !== null) {
      res.writeHead(302, { location: redirectTo });
      res.end();
      return;
    }
  }
  const siteConfig = siteAppConfig(site, customDomains);

  if (!route) {
    // Often a real branch's link with something else stuck on the end.
    const branch = parsedUrl.pathname.split("/").filter(Boolean)[1] ?? "";
    const latestLink = isDeploymentName(branch)
      ? `<p><a href="/b/${branch}">Open the latest build</a></p>`
      : "";
    sendHtml(
      req,
      res,
      404,
      `<!doctype html><meta charset=utf-8><h1>404</h1><p>No such deployment.</p>${latestLink}`
    );
    return;
  }

  const ssrAllowed = ALLOWED_SSR_BRANCHES.has(route.branch);

  try {
    const pointer = route.patternVersion
      ? { buildId: route.patternVersion }
      : await resolvePointer(route.branch);
    // Spans are not aggregated, so the real branch name is safe to record here
    // even though the metric attribute has to be clamped.
    setRouteAttributes(span, route.branch, pointer?.buildId, ssrAllowed);
    if (!pointer) {
      sendHtml(
        req,
        res,
        404,
        `<!doctype html><meta charset=utf-8><h1>404</h1><p>No deployment for branch <code>${escapeHtml(route.branch)}</code>.</p>`
      );
      return;
    }

    // A `/b/<branch>` request (no pinned version) redirects to the resolved
    // latest build so the client lands on a stable, version-pinned URL. The
    // root branch keeps its bare path and is never redirected.
    if (!route.patternVersion && route.basePath) {
      res.writeHead(302, {
        location: `${route.basePath}/${pointer.buildId}${parsedUrl.search}`,
      });
      res.end();
      return;
    }

    // Whitelisted branches are rendered by their own SSR bundle — but only
    // ever their latest build's. A pinned older build (`/b/<branch>/<buildId>`)
    // has its pre-rendered HTML rendered through the latest build instead:
    // every imported build costs a worker (~70 MB), and anyone can ask for any
    // past build ID, so importing old ones on demand would let crawlers and
    // stale links churn workers. The hydration gate (`renderedByCommit`) sees
    // the mismatch and has the client render fresh rather than hydrate.
    if (ssrAllowed) {
      const latest = route.patternVersion
        ? await resolvePointer(route.branch)
        : pointer;
      // A branch with no live pointer has no latest build to render with;
      // its pinned HTML is handled like a non-whitelisted branch's below.
      if (latest) {
        const pinnedOldBuild = latest.buildId !== pointer.buildId;
        const held = await holdBuild(route.branch, latest.buildId).catch(
          (err: unknown) => {
            // The latest build's own URLs have nothing else to render with.
            // A pinned old build still has its own HTML, and is exactly what
            // people reach for to get around a bad deploy.
            if (!pinnedOldBuild) throw err;
            console.error(
              `Latest build ${route.branch}@${latest.buildId} failed to load; serving ${pointer.buildId}'s HTML as-is:`,
              err
            );
            recordError(span, err);
            markRenderDegraded();
            return null;
          }
        );
        if (!held) {
          sendHtml(
            req,
            res,
            200,
            await loadHtml(route.branch, pointer.buildId),
            { "cache-control": "public, max-age=0, must-revalidate" }
          );
          return;
        }
        try {
          const preRenderedHtml = pinnedOldBuild
            ? await loadHtml(route.branch, pointer.buildId)
            : held.build.html;
          await renderAndRespond(
            req,
            res,
            held.build.render,
            route,
            preRenderedHtml,
            siteConfig
          );
        } finally {
          held.release();
        }
        return;
      }
    }

    // From here on the requested build's own SSR bundle is never downloaded
    // or imported. Fetch only its pre-rendered HTML.
    const preRenderedHtml = await loadHtml(route.branch, pointer.buildId);

    // If a trusted default branch is configured, render this branch's HTML
    // through that branch's SSR bundle. Only the default branch's build code
    // runs — never the requested branch's.
    if (DEFAULT_SSR_BRANCH) {
      const defaultPointer = await resolvePointer(DEFAULT_SSR_BRANCH);
      if (defaultPointer) {
        const { build, release } = await holdBuild(
          DEFAULT_SSR_BRANCH,
          defaultPointer.buildId
        );
        try {
          await renderAndRespond(
            req,
            res,
            build.render,
            route,
            preRenderedHtml,
            siteConfig
          );
        } finally {
          release();
        }
        return;
      }
      console.warn(
        `DEFAULT_SSR_BRANCH "${DEFAULT_SSR_BRANCH}" has no deployment; serving ${route.branch} HTML as-is.`
      );
    }

    // No SSR for this branch — serve the pre-rendered HTML verbatim.
    sendHtml(req, res, 200, preRenderedHtml, {
      "cache-control": "public, max-age=0, must-revalidate",
    });
  } catch (err) {
    if (err instanceof BuildNotFoundError && route.patternVersion) {
      const branchHref = `/b/${encodeURIComponent(route.branch)}`;
      sendHtml(
        req,
        res,
        404,
        `<!doctype html><meta charset=utf-8><h1>404</h1><p>No build <code>${escapeHtml(route.patternVersion)}</code> for branch <code>${escapeHtml(route.branch)}</code>.</p><p><a href="${escapeHtml(branchHref)}">Open the latest build</a></p>`
      );
      return;
    }
    console.error(`Render failed for ${route.branch} (${url}):`, err);
    // Swallowed here so the client still gets a page; record it on the span so
    // it is not swallowed from the trace too.
    recordError(span, err);
    sendHtml(
      req,
      res,
      500,
      "<!doctype html><meta charset=utf-8><h1>500</h1><p>Render error.</p>"
    );
  }
}

/** How long to wait for in-flight requests before flushing telemetry and exiting. */
const SHUTDOWN_GRACE_MS = Number(process.env.SHUTDOWN_GRACE_MS ?? 5_000);

/**
 * Closes the server on SIGTERM/SIGINT and flushes buffered spans and metrics
 * before exiting. Without this, the last batch is lost on every deploy — which
 * is exactly the batch covering whatever prompted the deploy.
 */
function installShutdownHandlers(server: Server, telemetry: Telemetry): void {
  let finished = false;
  const finish = async (): Promise<void> => {
    if (finished) return;
    finished = true;
    await telemetry.shutdown();
    process.exit(0);
  };

  const stop = (signal: NodeJS.Signals): void => {
    console.log(`Received ${signal}; shutting down.`);
    // The relay answers before it sends, so a push can outlast its request.
    server.close(() => {
      void (notificationsRelay?.idle() ?? Promise.resolve()).finally(finish);
    });
    // A hung keep-alive connection must not block the flush indefinitely.
    setTimeout(() => void finish(), SHUTDOWN_GRACE_MS).unref();
  };

  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}

export function startProdServer(port: number = PORT): Server {
  const storeBackend = process.env.STORE_BACKEND ?? "local";
  const telemetry = initTelemetry({
    allowedBranches: ALLOWED_SSR_BRANCHES,
    rootBranch: ROOT_BRANCH,
  });
  store = instrumentStore(createStore(), storeBackend);
  const relay = (notificationsRelay = createNotificationsRelay({
    config: readNotificationsConfig(),
  }));

  const server = createServer((req, res) => {
    // An uncaught rejection would exit the process, so a request that hits a
    // bug must only fail itself.
    handle(req, res).catch((err: unknown) => {
      console.error(`Request failed for ${req.url}:`, err);
      if (res.headersSent) {
        res.destroy();
        return;
      }
      res.writeHead(500, { "content-type": "text/plain" });
      res.end("Internal server error");
    });
  }).listen(port, () => {
    console.log(
      `Seed Bible host server listening on :${port} (root branch: ${ROOT_BRANCH}, store: ${storeBackend}, SSR branches: ${[...ALLOWED_SSR_BRANCHES].join(", ") || "(none)"}, default SSR branch: ${DEFAULT_SSR_BRANCH || "(none)"}, telemetry: ${telemetry.enabled ? "on" : "off"}, push relay: ${relay.isEnabled() ? "on" : "off"})`
    );
  });

  void relay.signIn();
  installShutdownHandlers(server, telemetry);
  return server;
}

// ─── Development: Express + Vite dev server ──────────────────────────────────

/**
 * Express + Vite middleware-mode dev server. The SSR entry is transformed and
 * loaded from source on each request (HMR-friendly), so there is no build step.
 *
 * `express` and `vite` are imported dynamically so they are only loaded — and
 * only need to be installed — when running outside production.
 */
export async function startDevServer(local?: {
  handler: (
    req: IncomingMessage,
    res: ServerResponse,
    path: string
  ) => Promise<void>;
  tls: { key: Buffer; cert: Buffer };
  origin: string;
}): Promise<void> {
  const devRegistry = local?.handler;
  const { default: express } = await import("express");
  const { createServer: createViteServer } = await import("vite");
  const fs = await import("node:fs");
  const path = await import("node:path");

  const app = express();
  if (local) {
    const host = new URL(local.origin).host;
    app.use((req, res, next) => {
      if (req.headers.host !== host) return void res.sendStatus(403);
      next();
    });
  }

  const telemetry = initTelemetry({
    allowedBranches: ALLOWED_SSR_BRANCHES,
    rootBranch: ROOT_BRANCH,
  });

  // Ahead of everything else that parses the address, as in production.
  app.use((req, res, next) => {
    if (parseRequestUrl(req.originalUrl, res)) next();
  });

  // Registered ahead of Vite's middleware so it wraps the whole chain. No-op
  // unless an OTLP endpoint is configured.
  app.use(expressSpanMiddleware(ROOT_BRANCH));

  // Ahead of Vite and the SSR catch-all, which would otherwise answer these
  // paths with a page.
  const relay = (notificationsRelay = createNotificationsRelay({
    config: readNotificationsConfig(),
  }));
  app.use(async (req, res, next) => {
    const { pathname } = new URL(req.originalUrl, "http://localhost");
    if (!relay.handles(pathname)) {
      next();
      return;
    }
    const siteRelay = notificationsRelayFor(await resolveSite(req)) ?? relay;
    await serveNotificationsApi(siteRelay, req, res, pathname);
  });

  if (devRegistry)
    app.use((req, res, next) => {
      if (req.path.startsWith("/extension-registry/v1/"))
        void devRegistry(req, res, req.path);
      else next();
    });
  app.use(BRANDING_ICONS_API_PATH, (req, res) => {
    void handleBrandingIconsRequest(req, res, { allowedHosts: LOGO_HOSTS });
  });

  app.use(CUSTOMIZATION_ANALYTICS_PATH, (req, res) => {
    void handleCustomizationAnalytics(req, res, customizationAnalytics);
  });

  // Create Vite server in middleware mode and configure the app type as
  // 'custom', disabling Vite's own HTML serving logic so the parent server
  // can take control.
  const secure = local
    ? (await import("node:https")).createServer(local.tls, app)
    : undefined;
  const vite = await createViteServer({
    server: { middlewareMode: true, ...(secure && { ws: { server: secure } }) },
    appType: "custom",
  });

  // Use vite's connect instance as middleware. When the server restarts (for
  // example after the user modifies vite.config.js), `vite.middlewares` is
  // still the same reference, so this remains valid even after restarts.
  app.use(vite.middlewares);

  app.use("*all", async (req, res, next) => {
    const url = new URL(
      req.originalUrl,
      `${req.protocol}://${req.headers.host}`
    );
    if (/\.(js|css|map|json|xml|ico)$/.test(url.pathname)) {
      res.writeHead(404);
      res.end();
      return;
    }

    const site = await resolveSite(req);
    if (site.kind === "unknown" || site.kind === "unavailable") {
      const page = siteNotSetUpPage(
        site,
        customDomains?.config.publicOrigin ?? ""
      );
      sendHtml(req, res, page.status, page.html, page.headers);
      return;
    }
    if (site.kind === "branded" && customDomains) {
      const redirectTo = await customDomains.customizationRedirect(
        site.domain,
        url
      );
      if (redirectTo !== null) {
        res.redirect(302, redirectTo);
        return;
      }
    }
    const siteConfig = siteAppConfig(site, customDomains);

    // 1. Read index.html. A failure here means there's nothing to fall back
    //    to, so it's a genuine error.
    let template: string;
    try {
      template = fs.readFileSync(
        path.resolve(import.meta.dirname, "..", "index.html"),
        "utf-8"
      );
    } catch (e) {
      console.error(e);
      next(e);
      return;
    }

    try {
      // 2. Apply Vite HTML transforms (injects the HMR client + plugin
      //    preambles).
      const transformed = await vite.transformIndexHtml(
        "/index.html",
        template,
        req.originalUrl
      );

      // 3. Load the server entry. ssrLoadModule transforms ESM source to be
      //    usable in Node.js with efficient HMR-style invalidation.
      const { render } = (await vite.ssrLoadModule(
        "/standalone/entry-ssr.tsx"
      )) as { render: RenderFn };

      const { renderedAsMobile, renderedAsWebKit, acceptedLanguages } =
        clientConfigFromHeaders(req.headers);

      // 4. Render the app HTML.
      const renderStart = performance.now();
      let result: Awaited<ReturnType<RenderFn>>;
      try {
        result = await withSpan(
          "ssr.render",
          {
            attributes: {
              "seedbible.branch": ROOT_BRANCH,
              "seedbible.rendered_as_mobile": renderedAsMobile,
            },
          },
          async () => {
            const rendered = await render({
              path: req.originalUrl,
              config: {
                basePath: "",
                assetHost: "",
                renderedAsMobile,
                renderedAsWebKit,
                acceptedLanguages,
                ...siteConfig,
              },
              html: transformed,
            });
            recordRenderTimings(rendered);
            return rendered;
          }
        );
      } catch (e) {
        recordRender(renderStart, ROOT_BRANCH, true);
        throw e;
      }
      recordRender(renderStart, ROOT_BRANCH, false);
      recordRequestTiming(req, { renderMs: performance.now() - renderStart });

      // 5. Send the rendered HTML back (or redirect, for legacy query-param
      // URLs being migrated to path-based routes, or a 404 for an
      // unrecognized book that couldn't be corrected).
      if (typeof result === "object" && result && "redirectTo" in result) {
        if (clientGone(res)) return;
        if (result.vary) {
          res.set("Vary", result.vary);
        }
        res.redirect(result.redirectStatus ?? 301, result.redirectTo);
        return;
      }

      const notFound =
        typeof result === "object" &&
        result !== null &&
        "notFound" in result &&
        result.notFound;
      const html = typeof result === "string" ? result : result.html;

      // 5. Send the rendered HTML back.
      sendHtml(req, res, notFound ? 404 : 200, html, pageHeaders(result));
    } catch (e) {
      if (e instanceof Error) {
        // Let Vite fix the stack trace so it maps back to the actual source.
        vite.ssrFixStacktrace(e);
      }
      console.error(
        `SSR render failed for ${req.originalUrl}; falling back to unrendered index.html:`,
        e
      );
      markRenderDegraded();
      // Serve the unrendered index.html rather than failing the request.
      sendHtml(req, res, 200, template);
    }
  });

  const envFiles = loadedEnvFiles(process.cwd(), process.env.NODE_ENV);
  const ready = () => {
    console.log(
      `Seed Bible dev server running at ${local?.origin ?? `http://localhost:${PORT}`} (telemetry: ${telemetry.enabled ? "on" : "off"}, push relay: ${relay.isEnabled() ? "on" : "off"})`
    );
    console.log(
      envFiles.length > 0
        ? `Settings read from ${envFiles.join(", ")}`
        : "No .env file found; see .env.example"
    );
  };
  const server = secure
    ? secure.listen(PORT, "127.0.0.1", ready)
    : app.listen(PORT, ready);
  installShutdownHandlers(server, telemetry);
}

// Vitest sets this in every worker process — skipped there so importing this
// module for its exported helpers doesn't also bind a real port.
if (process.env.VITEST !== "true") {
  if (IS_PRODUCTION) {
    startProdServer();
  } else if (import.meta.main) {
    void startDevServer();
  }
}
