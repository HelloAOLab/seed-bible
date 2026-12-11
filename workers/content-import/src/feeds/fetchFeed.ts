import type { WorkerDeps } from "../deps";
import { FeedParseError, parseFeed, type ParsedFeed } from "./parse";

/** Biggest feed body read; podcasts with long histories can be a few megabytes. */
export const MAX_FEED_BYTES = 5 * 1024 * 1024;
const FEED_TIMEOUT_MS = 20_000;
export const FEED_USER_AGENT =
  "Mozilla/5.0 (compatible; SeedBibleFeedReader/1.0; +https://seedbible.org)";

/** Why a feed couldn't be read, as a short code the editor can explain. */
export class FeedFetchError extends Error {
  constructor(
    readonly code:
      | "invalid_feed_url"
      | "feed_unreachable"
      | "feed_not_found"
      | "feed_too_large"
      | "not_a_feed",
    message: string
  ) {
    super(message);
    this.name = "FeedFetchError";
  }
}

export type FeedFetchResult =
  | { kind: "unchanged" }
  | {
      kind: "feed";
      /** Where the feed ended up, after redirects. */
      url: string;
      feed: ParsedFeed;
      etag?: string;
      lastModified?: string;
    };

/** Only http(s) links, without credentials in them. */
export function parseFeedUrl(value: string): string | null {
  try {
    const url = new URL(value.trim());
    if (
      (url.protocol !== "https:" && url.protocol !== "http:") ||
      url.username ||
      url.password
    ) {
      return null;
    }
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * Downloads and reads a feed. With `etag` / `lastModified` from the last
 * answer, a feed that hasn't changed answers `unchanged` without being
 * downloaded again.
 */
export async function fetchFeed(
  deps: WorkerDeps,
  feedUrl: string,
  previous: { etag?: string | null; lastModified?: string | null } = {}
): Promise<FeedFetchResult> {
  const url = parseFeedUrl(feedUrl);
  if (!url) {
    throw new FeedFetchError(
      "invalid_feed_url",
      "Feeds must be http(s) links."
    );
  }
  const headers: Record<string, string> = {
    "User-Agent": FEED_USER_AGENT,
    Accept:
      "application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.9, */*;q=0.5",
  };
  if (previous.etag) {
    headers["If-None-Match"] = previous.etag;
  }
  if (previous.lastModified) {
    headers["If-Modified-Since"] = previous.lastModified;
  }
  let response: Response;
  try {
    response = await deps.fetch(url, {
      headers,
      redirect: "follow",
      signal: AbortSignal.timeout(FEED_TIMEOUT_MS),
    });
  } catch (error) {
    throw new FeedFetchError(
      "feed_unreachable",
      `The feed couldn't be reached: ${String(error)}`
    );
  }
  if (response.status === 304) {
    return { kind: "unchanged" };
  }
  if (response.status === 404 || response.status === 410) {
    throw new FeedFetchError("feed_not_found", "The feed isn't there anymore.");
  }
  if (!response.ok) {
    throw new FeedFetchError(
      "feed_unreachable",
      `The feed answered HTTP ${response.status}.`
    );
  }
  if (Number(response.headers.get("Content-Length") ?? 0) > MAX_FEED_BYTES) {
    throw new FeedFetchError(
      "feed_too_large",
      "The feed is too large to read."
    );
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length > MAX_FEED_BYTES) {
    throw new FeedFetchError(
      "feed_too_large",
      "The feed is too large to read."
    );
  }
  const finalUrl = parseFeedUrl(response.url || url) ?? url;
  let feed: ParsedFeed;
  try {
    feed = parseFeed(new TextDecoder().decode(bytes), finalUrl);
  } catch (error) {
    if (error instanceof FeedParseError) {
      throw new FeedFetchError("not_a_feed", error.message);
    }
    throw error;
  }
  const etag = response.headers.get("ETag") ?? undefined;
  const lastModified = response.headers.get("Last-Modified") ?? undefined;
  return {
    kind: "feed",
    url: finalUrl,
    feed,
    ...(etag ? { etag } : {}),
    ...(lastModified ? { lastModified } : {}),
  };
}
