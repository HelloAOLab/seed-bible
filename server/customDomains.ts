/**
 * Custom domains for Custom Brandings: a church's own address, such as
 * `bible.church.org`, that opens Seed Bible with its branding fixed in place.
 *
 * Each branding's CasualOS studio owns its domains. CasualOS proves the
 * studio controls the domain (a DNS TXT record) and keeps a small public
 * `appConfig` on it, where the branding panel stores which customization the
 * domain shows. This module answers, for any request's host name:
 *
 *  - is it one of Seed Bible's own hosts (`PRIMARY_HOSTS`)?
 *  - otherwise, is it a verified custom domain whose `appConfig` names a
 *    customization kept in the owning studio's own record?
 *  - otherwise, it isn't a site this server serves.
 *
 * Off unless `PRIMARY_HOSTS` is set: without knowing its own host names the
 * server can't tell a custom domain from its own address behind a proxy, so
 * it treats every host as its own, as it always has.
 */
import {
  BRANDING_ICONS,
  currentAppIcons,
  type AppIcons,
} from "../packages/seed-bible/seed-bible/app/brandingIcons";
import type { ServerResponse } from "node:http";
import { PointerCache } from "./pointerCache";

/** On-demand TLS `ask` endpoint for the reverse proxy in front of this server. */
export const TLS_ALLOWED_PATH = "/api/tls-allowed";

/** Where vite-plugin-pwa writes the web app manifest. */
export const WEB_MANIFEST_PATH = "/manifest.webmanifest";

/** The query parameter a Custom Branding's share link carries. */
export const CUSTOMIZATION_PARAM = "customization";

const DEFAULT_CACHE_TTL_MS = 60_000;
const CACHE_MAX_ENTRIES = 1000;
/** How many host names that aren't branded domains are remembered. */
const UNKNOWN_HOSTS_MAX_ENTRIES = 10_000;
/** A lookup that has no answer within this long counts as CasualOS being unreachable. */
const LOOKUP_TIMEOUT_MS = 5_000;
const MAX_HOSTNAME_LENGTH = 253;
const HOSTNAME_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
// Record names are user or studio IDs (UUIDs); ids are `customization_<uuid>`.
const LOCATOR_PART_RE = /^[A-Za-z0-9_-]{1,128}$/;

export interface CustomizationLocator {
  /** The record holding the customization: its studio's ID, or its maker's user ID. */
  recordName: string;
  id: string;
}

/**
 * What the host server passes to the app for a page on a custom domain. Also
 * the shape of `AppConfig.customDomain`.
 */
export interface CustomDomainAppConfig {
  hostname: string;
  /** The branding the domain shows, as a `{recordName}.{id}` locator. */
  customization: string;
  /** Seed Bible's own site (`PUBLIC_ORIGIN`), for what a branded domain doesn't offer. */
  mainSiteOrigin: string;
}

/**
 * What the host server tells the app about the site a page is served on,
 * merged into the page's app config.
 */
export interface SiteAppConfig {
  /** Set on a branding's own domain. */
  customDomain?: CustomDomainAppConfig;
  /** Set on Seed Bible's own hosts when brandings can have their own domains. */
  customDomainTarget?: string;
}

export interface BrandedDomain {
  hostname: string;
  studioId: string;
  customization: CustomizationLocator;
}

export type SiteResolution =
  | { kind: "primary" }
  | { kind: "branded"; domain: BrandedDomain }
  /** Neither a Seed Bible host nor a verified branding domain. */
  | { kind: "unknown"; hostname: string | null }
  /** CasualOS couldn't be asked and nothing was cached for the host. */
  | { kind: "unavailable"; hostname: string };

export const PRIMARY_SITE: SiteResolution = { kind: "primary" };

export interface CustomDomainsConfig {
  /** Seed Bible's own host names, normalized. */
  primaryHosts: ReadonlySet<string>;
  /** The CasualOS records server that owns the domains. */
  recordsEndpoint: string;
  /** Where visitors are sent for anything a custom domain doesn't serve, e.g. `https://seedbible.org`. */
  publicOrigin: string;
  /**
   * The host name a branding's domain points its CNAME record at to reach
   * this server (`CUSTOM_DOMAIN_TARGET`). Without it, admins aren't offered
   * a way to set up a domain, though domains set up already keep working.
   */
  routingTarget: string | null;
  cacheTtlMs: number;
  /**
   * Host names mapped straight to a customization without asking CasualOS,
   * so a branded domain can be tried locally (e.g. `bible.localhost`). Only
   * read outside production.
   */
  overrides: ReadonlyMap<string, BrandedDomain>;
}

/** `null` (the feature is off) until `PRIMARY_HOSTS` is set. */
export function customDomainsConfigFromEnv(
  env: Record<string, string | undefined>,
  { allowOverrides }: { allowOverrides: boolean }
): CustomDomainsConfig | null {
  const primaryHosts = new Set(
    (env.PRIMARY_HOSTS ?? "")
      .split(",")
      .map((host) => normalizeHostname(host))
      .filter((host): host is string => host !== null)
  );
  if (primaryHosts.size === 0) {
    return null;
  }

  const overrides = new Map<string, BrandedDomain>();
  if (allowOverrides) {
    for (const entry of (env.CUSTOM_DOMAIN_OVERRIDES ?? "").split(",")) {
      const [rawHost, rawLocator] = entry.split("=");
      const hostname = normalizeHostname(rawHost ?? "");
      const customization = parseCustomizationLocator(rawLocator?.trim());
      if (hostname && customization) {
        overrides.set(hostname, {
          hostname,
          studioId: customization.recordName,
          customization,
        });
      } else if (entry.trim()) {
        console.warn(
          `Ignoring CUSTOM_DOMAIN_OVERRIDES entry "${entry}"; expected <host>=<recordName>.<id>.`
        );
      }
    }
  }

  const ttl = Number(env.CUSTOM_DOMAIN_CACHE_TTL_MS);
  return {
    primaryHosts,
    overrides,
    recordsEndpoint: trimSlash(
      env.RECORDS_ENDPOINT?.trim() || "https://auth.seedbible.org"
    ),
    publicOrigin: trimSlash(
      env.PUBLIC_ORIGIN?.trim() || "https://seedbible.org"
    ),
    cacheTtlMs: Number.isFinite(ttl) && ttl > 0 ? ttl : DEFAULT_CACHE_TTL_MS,
    routingTarget: normalizeHostname(env.CUSTOM_DOMAIN_TARGET ?? ""),
  };
}

function trimSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

/**
 * A `Host` header (or bare host name) reduced to the form CasualOS stores:
 * lower case, no port, no trailing dot. `null` for anything that isn't a
 * plain DNS name, such as an IPv6 literal or a value with a path.
 */
export function normalizeHostname(value: string): string | null {
  let host = value.trim().toLowerCase();
  // Strip a port. A bracketed IPv6 literal has colons of its own and is
  // refused below, since no branding can own one.
  const colon = host.lastIndexOf(":");
  if (colon !== -1 && !host.startsWith("[")) {
    if (!/^\d+$/.test(host.slice(colon + 1))) return null;
    host = host.slice(0, colon);
  }
  if (host.endsWith(".")) host = host.slice(0, -1);
  if (!host || host.length > MAX_HOSTNAME_LENGTH) return null;
  return host.split(".").every((label) => HOSTNAME_LABEL_RE.test(label))
    ? host
    : null;
}

/**
 * Splits a `{recordName}.{id}` locator on its last dot, as the app does
 * (`CustomizationsManager.findByLocator`). `null` unless both parts are
 * plain IDs.
 */
export function parseCustomizationLocator(
  locator: string | null | undefined
): CustomizationLocator | null {
  if (!locator) return null;
  const dot = locator.lastIndexOf(".");
  if (dot <= 0) return null;
  const recordName = locator.slice(0, dot);
  const id = locator.slice(dot + 1);
  return LOCATOR_PART_RE.test(recordName) && LOCATOR_PART_RE.test(id)
    ? { recordName, id }
    : null;
}

export function formatCustomizationLocator({
  recordName,
  id,
}: CustomizationLocator): string {
  return `${recordName}.${id}`;
}

/**
 * The customization a domain's `appConfig` names (`{ customization:
 * "<recordName>.<id>" }`, written by the branding panel), or `null` when it
 * names none.
 */
export function parseCustomDomainAppConfig(
  appConfig: unknown
): CustomizationLocator | null {
  if (!appConfig || typeof appConfig !== "object") return null;
  const { customization } = appConfig as Record<string, unknown>;
  return typeof customization === "string"
    ? parseCustomizationLocator(customization)
    : null;
}

/**
 * Turns CasualOS's `GET /api/v2/domains` answer into a branded domain, or
 * `null` when the domain isn't one of Seed Bible's. A domain can only show a
 * customization kept in its own studio's record: `appConfig` is written by
 * that studio's admins, and must not let them put another studio's branding
 * on their domain.
 */
export function brandedDomainFromLookup(
  hostname: string,
  body: unknown
): BrandedDomain | null {
  if (!body || typeof body !== "object") return null;
  const result = body as Record<string, unknown>;
  if (result.success !== true || typeof result.studioId !== "string") {
    return null;
  }
  const customization = parseCustomDomainAppConfig(result.appConfig);
  if (!customization || customization.recordName !== result.studioId) {
    return null;
  }
  return { hostname, studioId: result.studioId, customization };
}

/** The parts of a stored customization the host server reads. */
interface StoredCustomization {
  locator: CustomizationLocator;
  name: string | null;
  logoUrl: string | null;
  /** The icons made from its logo when it was set (`app/brandingIcons.ts`). */
  appIcons: AppIcons | null;
  /** The custom domain the branding panel saved on it once verified. Not trusted on its own. */
  customDomain: string | null;
}

type Fetch = typeof fetch;

export class CustomDomains {
  private readonly domains: PointerCache<BrandedDomain | null>;
  private readonly customizations: PointerCache<StoredCustomization | null>;
  /**
   * Host names that turned out not to be branded domains, until when to
   * believe that. Kept apart from `domains` so a flood of made-up names
   * (anyone can send any Host header) can't push real domains out of it.
   */
  private readonly unknownHosts = new Map<string, number>();

  constructor(
    readonly config: CustomDomainsConfig,
    private readonly fetchImpl: Fetch = fetch,
    private readonly now: () => number = Date.now
  ) {
    // A failed lookup keeps serving what was last known for the host, so a
    // CasualOS outage doesn't take every branded domain down with it.
    this.domains = new PointerCache(
      (hostname) => this.fetchDomain(hostname),
      config.cacheTtlMs,
      () => {},
      now,
      5_000,
      CACHE_MAX_ENTRIES
    );
    this.customizations = new PointerCache(
      (locator) => this.fetchCustomization(locator),
      config.cacheTtlMs,
      () => {},
      now,
      5_000,
      CACHE_MAX_ENTRIES
    );
  }

  /** True when the host is one of Seed Bible's own. */
  isPrimaryHost(host: string | undefined): boolean {
    const hostname = host ? normalizeHostname(host) : null;
    return hostname !== null && this.config.primaryHosts.has(hostname);
  }

  async resolveSite(host: string | undefined): Promise<SiteResolution> {
    const hostname = host ? normalizeHostname(host) : null;
    if (hostname === null) return { kind: "unknown", hostname: null };
    if (this.config.primaryHosts.has(hostname)) return PRIMARY_SITE;
    try {
      const domain = await this.lookupDomain(hostname);
      return domain
        ? { kind: "branded", domain }
        : { kind: "unknown", hostname };
    } catch (err) {
      console.error(`Custom domain lookup failed for ${hostname}:`, err);
      return { kind: "unavailable", hostname };
    }
  }

  /**
   * The branded domain behind a host name, or `null` when it isn't one.
   * Throws when CasualOS can't be asked and nothing is cached.
   */
  async lookupDomain(hostname: string): Promise<BrandedDomain | null> {
    const override = this.config.overrides.get(hostname);
    if (override) return override;
    const unknownUntil = this.unknownHosts.get(hostname);
    if (unknownUntil !== undefined) {
      if (unknownUntil > this.now()) return null;
      this.unknownHosts.delete(hostname);
    }
    const domain = await this.domains.get(hostname);
    if (domain === null) {
      this.domains.delete(hostname);
      this.unknownHosts.delete(hostname);
      this.unknownHosts.set(hostname, this.now() + this.config.cacheTtlMs);
      while (this.unknownHosts.size > UNKNOWN_HOSTS_MAX_ENTRIES) {
        this.unknownHosts.delete(
          this.unknownHosts.keys().next().value as string
        );
      }
    }
    return domain;
  }

  /**
   * Whether the reverse proxy may get a certificate for `domain`: one of
   * Seed Bible's own hosts, or a verified branding domain. Throws when that
   * can't be determined.
   */
  async isTlsAllowed(domain: string): Promise<boolean> {
    const hostname = normalizeHostname(domain);
    if (hostname === null) return false;
    if (this.config.primaryHosts.has(hostname)) return true;
    return (await this.lookupDomain(hostname)) !== null;
  }

  /**
   * Where a page request on a branded domain that carries `?customization=`
   * goes, or `null` when it has no such parameter:
   *
   *  - the domain's own branding → the same page without the parameter
   *  - another branding with a verified custom domain → that domain
   *  - anything else → the same page on the public site, parameter kept
   */
  async customizationRedirect(
    domain: BrandedDomain,
    url: URL
  ): Promise<string | null> {
    const requested = url.searchParams.get(CUSTOMIZATION_PARAM);
    if (requested === null) return null;

    const withoutParam = new URL(url);
    withoutParam.searchParams.delete(CUSTOMIZATION_PARAM);
    const pathWithoutParam = `${withoutParam.pathname}${withoutParam.search}`;
    const ownLocator = formatCustomizationLocator(domain.customization);
    if (requested === ownLocator) return pathWithoutParam;

    const publicPage = `${this.config.publicOrigin}${url.pathname}${url.search}`;
    const locator = parseCustomizationLocator(requested);
    if (!locator) return publicPage;

    let target: StoredCustomization | null;
    try {
      target = await this.readCustomization(locator);
    } catch (err) {
      console.error(`Reading customization ${requested} failed:`, err);
      return publicPage;
    }
    if (!target) return publicPage;
    // A link from before the branding moved into its studio.
    if (formatCustomizationLocator(target.locator) === ownLocator) {
      return pathWithoutParam;
    }

    const targetHost = target.customDomain
      ? normalizeHostname(target.customDomain)
      : null;
    if (targetHost && (await this.ownsDomain(target.locator, targetHost))) {
      return `https://${targetHost}${pathWithoutParam}`;
    }
    return publicPage;
  }

  /**
   * The web app manifest for a branded domain: Seed Bible's own, renamed
   * after the branding, with the icons made from its logo. `null` when the
   * branding can't be read, so the caller serves the plain manifest.
   */
  async brandedManifest(
    domain: BrandedDomain,
    baseManifest: Record<string, unknown>
  ): Promise<Record<string, unknown> | null> {
    let customization: StoredCustomization | null;
    try {
      customization = await this.readCustomization(domain.customization);
    } catch (err) {
      console.error(
        `Reading the branding for ${domain.hostname}'s manifest failed:`,
        err
      );
      return null;
    }
    if (!customization) return null;

    const manifest: Record<string, unknown> = { ...baseManifest };
    if (customization.name) {
      manifest.name = customization.name;
      manifest.short_name = customization.name;
    }
    // Seed Bible's own icons would put its logo on the church's home-screen
    // shortcut, so the branding's icons replace all of them. A branding
    // without icons for its current logo keeps Seed Bible's, since an app
    // can't be installed without proper ones.
    const icons = currentAppIcons({
      logoUrl: customization.logoUrl,
      appIcons: customization.appIcons ?? undefined,
    });
    if (icons) {
      manifest.icons = BRANDING_ICONS.filter(
        (icon) => icon.purpose !== "apple-touch"
      ).map((icon) => ({
        src: icons[icon.file],
        type: "image/png",
        sizes: `${icon.size}x${icon.size}`,
        purpose: icon.purpose,
      }));
    }
    return manifest;
  }

  /**
   * True when CasualOS confirms `hostname` is verified, owned by the
   * customization's studio, and set to show that customization. A domain
   * saved on a customization record proves nothing by itself, since its
   * admins can write anything there.
   */
  private async ownsDomain(
    locator: CustomizationLocator,
    hostname: string
  ): Promise<boolean> {
    try {
      // A looked-up domain only ever shows a customization in its own
      // studio's record (`brandedDomainFromLookup`), so matching the locator
      // also proves the customization's studio owns the domain.
      const domain = await this.lookupDomain(hostname);
      return (
        domain !== null &&
        formatCustomizationLocator(domain.customization) ===
          formatCustomizationLocator(locator)
      );
    } catch (err) {
      console.error(`Custom domain lookup failed for ${hostname}:`, err);
      return false;
    }
  }

  private readCustomization(
    locator: CustomizationLocator
  ): Promise<StoredCustomization | null> {
    return this.customizations.get(formatCustomizationLocator(locator));
  }

  private async fetchDomain(hostname: string): Promise<BrandedDomain | null> {
    const url = new URL(`${this.config.recordsEndpoint}/api/v2/domains`);
    url.searchParams.set("hostname", hostname);
    const response = await this.fetchImpl(url, {
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
    });
    // CasualOS answers 404 both for unknown domains and for ones still
    // waiting for verification.
    if (response.status === 404) return null;
    if (!response.ok) {
      throw new Error(`CasualOS answered ${response.status}`);
    }
    return brandedDomainFromLookup(hostname, await response.json());
  }

  /** Follows a moved branding's note one hop, as the app does, so two notes can't loop. */
  private async fetchCustomization(
    locatorText: string,
    followMoves = true
  ): Promise<StoredCustomization | null> {
    const locator = parseCustomizationLocator(locatorText);
    if (!locator) return null;
    const url = new URL(`${this.config.recordsEndpoint}/api/v2/records/data`);
    url.searchParams.set("recordName", locator.recordName);
    url.searchParams.set("address", locator.id);
    const response = await this.fetchImpl(url, {
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
    });
    if (response.status === 404 || response.status === 403) return null;
    if (!response.ok) {
      throw new Error(`CasualOS answered ${response.status}`);
    }
    const body = (await response.json()) as { data?: unknown };
    const data = body.data;
    if (!data || typeof data !== "object") return null;
    const record = data as Record<string, unknown>;

    const movedTo = record.movedTo as Record<string, unknown> | undefined;
    if (movedTo && typeof movedTo === "object") {
      const next =
        typeof movedTo.recordName === "string" && typeof movedTo.id === "string"
          ? parseCustomizationLocator(`${movedTo.recordName}.${movedTo.id}`)
          : null;
      return followMoves && next
        ? this.fetchCustomization(formatCustomizationLocator(next), false)
        : null;
    }

    if (typeof record.id !== "string" || record.id !== locator.id) return null;
    return {
      locator,
      name: typeof record.name === "string" ? record.name : null,
      logoUrl:
        typeof record.logoUrl === "string" && /^https:\/\//.test(record.logoUrl)
          ? record.logoUrl
          : null,
      appIcons: readAppIcons(record.appIcons),
      customDomain:
        typeof record.customDomain === "string" ? record.customDomain : null,
    };
  }
}

/** A stored branding's `appIcons`, with only https addresses kept. */
function readAppIcons(value: unknown): AppIcons | null {
  if (!value || typeof value !== "object") return null;
  const { logoUrl, files } = value as { logoUrl?: unknown; files?: unknown };
  if (typeof logoUrl !== "string" || !files || typeof files !== "object") {
    return null;
  }
  const kept: Record<string, string> = {};
  for (const [file, url] of Object.entries(files)) {
    if (typeof url === "string" && /^https:\/\//.test(url)) kept[file] = url;
  }
  return { logoUrl, files: kept };
}

/** Builds the pass-through config for the app from a resolved branded domain. */
export function customDomainAppConfig(
  domain: BrandedDomain,
  mainSiteOrigin: string
): CustomDomainAppConfig {
  return {
    hostname: domain.hostname,
    customization: formatCustomizationLocator(domain.customization),
    mainSiteOrigin,
  };
}

/**
 * The site part of a page's app config: which branding a branded domain
 * shows, or on Seed Bible's own hosts, where a branding's domain should point.
 */
export function siteAppConfig(
  site: SiteResolution,
  customDomains: CustomDomains | null
): SiteAppConfig {
  if (!customDomains) {
    return {};
  }
  if (site.kind === "branded") {
    return {
      customDomain: customDomainAppConfig(
        site.domain,
        customDomains.config.publicOrigin
      ),
    };
  }
  const target = customDomains.config.routingTarget;
  return site.kind === "primary" && target
    ? { customDomainTarget: target }
    : {};
}

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/**
 * The page a host gets when it isn't a site this server serves: a domain
 * that was never set up, is still waiting for verification, or whose checks
 * stopped passing (`unavailable` is a temporary failure to find out).
 */
export function siteNotSetUpPage(
  site: Extract<SiteResolution, { kind: "unknown" | "unavailable" }>,
  publicOrigin: string
): { status: number; html: string; headers: Record<string, string> } {
  const unavailable = site.kind === "unavailable";
  const title = unavailable
    ? "This site is temporarily unavailable"
    : "This site isn't set up";
  const detail = unavailable
    ? "Please try again in a few minutes."
    : "This address isn't connected to a Seed Bible site, or its setup hasn't finished.";
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${title}</title>
<style>
body{font-family:system-ui,sans-serif;margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#f8fafc;color:#0f172a}
main{max-width:28rem;padding:2rem;text-align:center}
h1{font-size:1.5rem;margin:0 0 .75rem}
p{line-height:1.5;margin:0 0 1.5rem;color:#475569}
a{color:#0f172a;font-weight:600}
</style>
</head>
<body>
<main>
<h1>${title}</h1>
<p>${detail}</p>
<a href="${escapeHtml(publicOrigin)}/">Go to Seed Bible</a>
</main>
</body>
</html>`;
  return {
    status: unavailable ? 503 : 404,
    html,
    headers: {
      "cache-control": "no-store",
      ...(unavailable ? { "retry-after": "30" } : {}),
    },
  };
}

/**
 * `GET /api/tls-allowed?domain=`: the reverse proxy's on-demand TLS check
 * (Caddy's `ask`). 200 lets it get a certificate for the domain; anything
 * else refuses, so certificates can't be requested for arbitrary names that
 * happen to point here. Allows nothing while custom domains are off.
 */
export async function handleTlsAllowed(
  res: ServerResponse,
  url: URL,
  customDomains: CustomDomains | null
): Promise<void> {
  const domain = url.searchParams.get("domain") ?? "";
  let status = 404;
  if (customDomains && domain) {
    try {
      status = (await customDomains.isTlsAllowed(domain)) ? 200 : 404;
    } catch (err) {
      console.error(`TLS check failed for ${domain}:`, err);
      status = 503;
    }
  }
  res.writeHead(status, {
    "content-type": "text/plain",
    "cache-control": "no-store",
  });
  res.end(
    status === 200 ? "ok" : status === 503 ? "unavailable" : "not allowed"
  );
}
