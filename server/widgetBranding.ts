/**
 * Puts a Custom Branding's current name, logo and colors into the website
 * widget's script, for a site that asks for them in its address
 * (`/widget.js?customization=<recordName>.<id>`). The widget then shows them
 * right away, rather than looking them up once it has loaded.
 *
 * This is only a head start: whenever it can't be done in time, the plain
 * script is sent, and the widget looks the branding up itself.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import type { WebsiteBranding } from "../packages/seed-bible/seed-bible/managers/websiteBranding";
import {
  loadBranding,
  WIDGET_BRANDING_PARAM,
} from "../packages/seed-bible/seed-bible/widget/liveBranding";
import { parseCustomizationLocator } from "./customDomains";

/** The live widget, or one branch build's own copy. */
const WIDGET_PATH_RE = /^(?:\/b\/[^/]+\/[^/]+)?\/widget\.js$/;

/** The page's widget waits for this, so it's cut short sooner than other lookups. */
const LOOKUP_TIMEOUT_MS = 2_000;
const SCRIPT_TIMEOUT_MS = 5_000;
const CACHE_TTL_MS = 60_000;
const CACHE_MAX_ENTRIES = 1_000;

const gzipAsync = promisify(gzip);

/** The branding a request for the widget asks for, or null. */
export function requestedWidgetBranding(url: URL): string | null {
  const locator = WIDGET_PATH_RE.test(url.pathname)
    ? url.searchParams.get(WIDGET_BRANDING_PARAM)
    : null;
  return parseCustomizationLocator(locator) ? locator : null;
}

/**
 * `script` with `branding` in it, under the name `widget/widget.ts` reads. It's
 * a function's argument so nothing is added to the website's own globals.
 */
export function embedWidgetBranding(
  script: string,
  branding: WebsiteBranding
): string {
  return `(function(__WIDGET_BRANDING__){${script}\n})(${JSON.stringify(branding)});\n`;
}

export class WidgetBrandings {
  private readonly entries = new Map<
    string,
    { branding: Promise<WebsiteBranding | null>; expires: number }
  >();

  constructor(
    private readonly recordsServer: string,
    private readonly fetchImpl: typeof fetch = (input, init) =>
      fetch(input, init),
    private readonly now: () => number = Date.now
  ) {}

  /**
   * The branding as it was at most a minute ago, or null when it can't be
   * read. Unlike `PointerCache`, it never answers with an older one: a site
   * with few visitors would keep showing them the look from the visit before.
   * Failures are remembered as long, so made-up IDs aren't looked up each time.
   */
  get(locator: string): Promise<WebsiteBranding | null> {
    const cached = this.entries.get(locator);
    if (cached && cached.expires > this.now()) return cached.branding;
    const branding = loadBranding(locator, {
      fetch: this.fetchImpl,
      recordsServer: this.recordsServer,
      timeoutMs: LOOKUP_TIMEOUT_MS,
    }).catch((err: unknown) => {
      console.error(`Reading the widget's branding ${locator} failed:`, err);
      return null;
    });
    this.entries.delete(locator);
    this.entries.set(locator, {
      branding,
      expires: this.now() + CACHE_TTL_MS,
    });
    while (this.entries.size > CACHE_MAX_ENTRIES) {
      this.entries.delete(this.entries.keys().next().value as string);
    }
    return branding;
  }
}

/**
 * Answers with the script at `scriptUrl` and `locator`'s branding in it.
 * False, with nothing sent, when that can't be done.
 */
export async function serveBrandedWidget(
  req: IncomingMessage,
  res: ServerResponse,
  {
    brandings,
    locator,
    scriptUrl,
    acceptsGzip,
  }: {
    brandings: WidgetBrandings;
    locator: string;
    scriptUrl: string;
    acceptsGzip: boolean;
  }
): Promise<boolean> {
  let body: Buffer;
  try {
    const [branding, script] = await Promise.all([
      brandings.get(locator),
      fetch(scriptUrl, { signal: AbortSignal.timeout(SCRIPT_TIMEOUT_MS) }).then(
        (upstream) => (upstream.ok ? upstream.text() : null)
      ),
    ]);
    if (!branding || script === null) return false;
    const code = embedWidgetBranding(script, branding);
    body = acceptsGzip ? await gzipAsync(code) : Buffer.from(code, "utf8");
  } catch (err) {
    console.error(`Putting ${locator} in the widget failed:`, err);
    return false;
  }
  // Under Bun, writing to a connection the visitor closed throws.
  if (res.destroyed || res.socket?.destroyed) return true;
  res.writeHead(200, {
    // A page that isn't UTF-8 would otherwise garble the branding's name.
    "content-type": "text/javascript; charset=utf-8",
    // As long as the plain script, even for a branch build's, whose code never
    // changes but whose branding can.
    "cache-control": "public, max-age=300",
    vary: "accept-encoding",
    ...(acceptsGzip ? { "content-encoding": "gzip" } : {}),
  });
  res.end(req.method === "HEAD" ? undefined : body);
  return true;
}
