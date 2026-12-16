import { decodeEntities } from "../commonCrawl/extract";

/**
 * Reads RSS 2.0, RSS 1.0 (RDF) and Atom feeds. Plain pattern matching, like
 * the page extractor, since the worker has no DOM or XML parser; feeds are
 * regular enough for that, and anything it can't make sense of is skipped
 * rather than guessed at.
 */

/** Most characters of an entry's full text kept for finding passages. */
export const MAX_ENTRY_TEXT = 20_000;

export interface FeedEntry {
  /** The page the entry links to (or its media file, when it links nowhere else). */
  url: string;
  /** The entry's own id, when it has one. */
  guid?: string;
  title: string;
  /** Plain text. */
  description: string;
  /** Plain text of the entry's full content, when the feed carries it. */
  text: string;
  image?: string;
  author?: string;
  publishedAt?: number;
  /** The language the entry or its feed declares, as written (e.g. "es-MX"). */
  language?: string;
}

export interface ParsedFeed {
  title: string;
  siteUrl?: string;
  /** The language the feed declares, as written. */
  language?: string;
  entries: FeedEntry[];
}

/** The text isn't a feed this reader understands. */
export class FeedParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FeedParseError";
  }
}

function escapeName(name: string): string {
  return name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** `<![CDATA[…]]>` sections as they are; everything else with its entities decoded. */
function xmlText(raw: string): string {
  let out = "";
  let last = 0;
  for (const match of raw.matchAll(/<!\[CDATA\[([\s\S]*?)\]\]>/g)) {
    out += decodeEntities(raw.slice(last, match.index));
    out += match[1];
    last = match.index! + match[0].length;
  }
  return out + decodeEntities(raw.slice(last));
}

/** The inside of the first `<name>` element, or undefined. Matches the qualified name exactly. */
function element(xml: string, name: string): string | undefined {
  const n = escapeName(name);
  const match = new RegExp(
    `<${n}(?:\\s[^>]*)?(?:/>|>([\\s\\S]*?)</${n}\\s*>)`,
    "i"
  ).exec(xml);
  return match ? (match[1] ?? "") : undefined;
}

/** The opening tags of every `<name …>` element. */
function openTags(xml: string, name: string): string[] {
  return [
    ...xml.matchAll(new RegExp(`<${escapeName(name)}(?:\\s[^>]*)?/?>`, "gi")),
  ].map((match) => match[0]);
}

function attribute(tag: string, name: string): string | undefined {
  const match = new RegExp(
    `\\s${escapeName(name)}\\s*=\\s*("([^"]*)"|'([^']*)')`,
    "i"
  ).exec(tag);
  return match ? decodeEntities(match[2] ?? match[3] ?? "") : undefined;
}

function collapse(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** HTML (as feeds carry descriptions) to plain text. */
export function htmlToText(html: string): string {
  return collapse(
    decodeEntities(
      html
        .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, " ")
        .replace(/<(br|\/p|\/div|\/li|\/h\d)\b[^>]*>/gi, "\n")
        .replace(/<[^>]+>/g, " ")
    )
  );
}

function text(xml: string, ...names: string[]): string | undefined {
  for (const name of names) {
    const raw = element(xml, name);
    if (raw !== undefined) {
      const value = collapse(xmlText(raw));
      if (value) {
        return value;
      }
    }
  }
  return undefined;
}

function httpUrl(value: string | undefined, base?: string): string | undefined {
  if (!value?.trim()) {
    return undefined;
  }
  try {
    const url = new URL(value.trim(), base);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.toString()
      : undefined;
  } catch {
    return undefined;
  }
}

/** An Atom `<link>`: the `alternate` one (or one with no `rel`). */
function atomLink(xml: string, base?: string): string | undefined {
  for (const tag of openTags(xml, "link")) {
    const rel = attribute(tag, "rel") ?? "alternate";
    const href = attribute(tag, "href");
    if (rel === "alternate" && href) {
      return httpUrl(href, base);
    }
  }
  return undefined;
}

/** RSS `author` is usually "email (Name)"; keep just the name when there is one. */
function personName(value: string | undefined): string | undefined {
  if (!value) {
    return undefined;
  }
  const named = /\(([^)]+)\)\s*$/.exec(value);
  if (named) {
    return named[1]!.trim();
  }
  return /^\S+@\S+$/.test(value) ? undefined : value;
}

function entryImage(xml: string, html: string, base?: string) {
  const candidates: (string | undefined)[] = [];
  for (const tag of openTags(xml, "media:thumbnail")) {
    candidates.push(attribute(tag, "url"));
  }
  for (const tag of openTags(xml, "media:content")) {
    const type = attribute(tag, "type") ?? "";
    const medium = attribute(tag, "medium") ?? "";
    if (medium === "image" || type.startsWith("image/")) {
      candidates.push(attribute(tag, "url"));
    }
  }
  for (const tag of openTags(xml, "itunes:image")) {
    candidates.push(attribute(tag, "href"));
  }
  for (const tag of openTags(xml, "enclosure")) {
    if ((attribute(tag, "type") ?? "").startsWith("image/")) {
      candidates.push(attribute(tag, "url"));
    }
  }
  const img = /<img\b[^>]*>/i.exec(html);
  if (img) {
    candidates.push(attribute(img[0], "src"));
  }
  for (const candidate of candidates) {
    const url = httpUrl(candidate, base);
    if (url) {
      return url;
    }
  }
  return undefined;
}

function parseDate(value: string | undefined): number | undefined {
  if (!value) {
    return undefined;
  }
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : undefined;
}

/**
 * A declared language: an RSS `<language>` or `<dc:language>` element, or
 * an `xml:lang` attribute on the element that opens `xml`.
 */
function declaredLanguage(xml: string, openTag: string): string | undefined {
  return (
    text(xml, "language", "dc:language") ??
    (attribute(openTag, "xml:lang")?.trim() || undefined)
  );
}

function parseEntry(
  xml: string,
  atom: boolean,
  base?: string,
  language?: string
): FeedEntry | null {
  const descriptionHtml = xmlText(
    element(xml, atom ? "summary" : "description") ??
      element(xml, "itunes:summary") ??
      ""
  );
  const contentHtml = xmlText(
    element(xml, "content:encoded") ??
      (atom ? element(xml, "content") : "") ??
      ""
  );
  const guid = text(xml, atom ? "id" : "guid");
  let url = atom
    ? atomLink(xml, base)
    : (httpUrl(text(xml, "link"), base) ??
      // An RSS guid marked as a permalink is the entry's page.
      (guid &&
      !/isPermaLink\s*=\s*["']false/i.test(openTags(xml, "guid")[0] ?? "")
        ? httpUrl(guid)
        : undefined));
  if (!url) {
    // A podcast episode can link to nothing but its audio.
    const enclosure = openTags(xml, "enclosure")[0];
    url = httpUrl(enclosure && attribute(enclosure, "url"), base);
  }
  if (!url) {
    return null;
  }
  const description = htmlToText(descriptionHtml) || htmlToText(contentHtml);
  const author = atom
    ? text(element(xml, "author") ?? "", "name")
    : (text(xml, "dc:creator", "itunes:author") ??
      personName(text(xml, "author")));
  const image = entryImage(xml, `${descriptionHtml}${contentHtml}`, base);
  const publishedAt = parseDate(
    text(xml, "pubDate", "published", "updated", "dc:date")
  );
  return {
    url,
    ...(guid ? { guid } : {}),
    title: htmlToText(text(xml, "title") ?? ""),
    description,
    text: htmlToText(contentHtml).slice(0, MAX_ENTRY_TEXT),
    ...(image ? { image } : {}),
    ...(author ? { author } : {}),
    ...(publishedAt !== undefined ? { publishedAt } : {}),
    ...(language ? { language } : {}),
  };
}

/**
 * The feed's title, website and entries, in the order the feed lists them.
 * `feedUrl` resolves relative links. Throws {@link FeedParseError} for
 * anything that isn't an RSS or Atom feed.
 */
export function parseFeed(body: string, feedUrl: string): ParsedFeed {
  const xml = body.replace(/<!--[\s\S]*?-->/g, "");
  const atom = /<feed\b[^>]*>/i.test(xml) && !/<rss\b/i.test(xml);
  const isRss = /<(rss|rdf:RDF)\b/i.test(xml) || /<channel\b/i.test(xml);
  if (!atom && !isRss) {
    throw new FeedParseError("This isn't an RSS or Atom feed.");
  }
  const itemPattern = atom
    ? /<entry\b[^>]*>([\s\S]*?)<\/entry\s*>/gi
    : /<item\b[^>]*>([\s\S]*?)<\/item\s*>/gi;
  const first = xml.search(atom ? /<entry\b/i : /<item\b/i);
  // The feed's own details come before its first entry (RSS 1.0 puts
  // items after the channel, so this holds there too).
  const head = first === -1 ? xml : xml.slice(0, first);
  const siteUrl = atom
    ? atomLink(head, feedUrl)
    : httpUrl(text(head, "link"), feedUrl);
  const rootTag = /<(feed|rss|rdf:RDF)\b[^>]*>/i.exec(head)?.[0] ?? "";
  const channelTag = /<channel\b[^>]*>/i.exec(head)?.[0] ?? "";
  const language =
    declaredLanguage(head, rootTag) ??
    (attribute(channelTag, "xml:lang")?.trim() || undefined);
  const entries: FeedEntry[] = [];
  for (const match of xml.matchAll(itemPattern)) {
    const openTag = /^<[^>]*>/.exec(match[0])?.[0] ?? "";
    const entry = parseEntry(
      match[1]!,
      atom,
      siteUrl ?? feedUrl,
      declaredLanguage(match[1]!, openTag) ?? language
    );
    if (entry) {
      entries.push(entry);
    }
  }
  return {
    title: htmlToText(text(head, "title") ?? ""),
    ...(siteUrl ? { siteUrl } : {}),
    ...(language ? { language } : {}),
    entries,
  };
}
