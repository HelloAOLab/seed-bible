/**
 * Which generic icon a link on a brand's About card gets, from its address
 * alone (the label is free text and can say anything). The first rule that
 * matches wins; a link no rule matches gets a plain link icon.
 */
const HOST_RULES: { icon: string; hosts: string[] }[] = [
  {
    icon: "smart_display",
    hosts: ["youtube.com", "youtu.be", "vimeo.com", "rumble.com"],
  },
  {
    icon: "podcasts",
    hosts: [
      "podcasts.apple.com",
      "spotify.com",
      "podcasts.google.com",
      "music.amazon.com",
      "overcast.fm",
      "pca.st",
      "podbean.com",
      "buzzsprout.com",
      "anchor.fm",
      "simplecast.com",
    ],
  },
  {
    icon: "volunteer_activism",
    hosts: [
      "tithe.ly",
      "pushpay.com",
      "givelify.com",
      "paypal.com",
      "paypal.me",
      "venmo.com",
      "donorbox.org",
      "gofundme.com",
    ],
  },
  {
    icon: "event",
    hosts: ["eventbrite.com", "calendar.google.com", "meetup.com"],
  },
  { icon: "location_on", hosts: ["maps.google.com", "maps.apple.com"] },
  {
    icon: "groups",
    hosts: [
      "facebook.com",
      "instagram.com",
      "x.com",
      "twitter.com",
      "tiktok.com",
      "threads.net",
      "linkedin.com",
      "bsky.app",
      "mastodon.social",
    ],
  },
];

/** For a link to the brand's own site (or any site no host rule names). */
const PATH_RULES: { icon: string; pattern: RegExp }[] = [
  {
    icon: "volunteer_activism",
    pattern: /\/(give|giving|donate|donations?)\b/,
  },
  { icon: "event", pattern: /\/(events?|calendar|schedule)\b/ },
  { icon: "location_on", pattern: /^\/maps\b/ },
];

export const DEFAULT_BRAND_LINK_ICON = "link";

function hostMatches(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

/** A Material Symbols icon name for a link on a brand's About card. */
export function brandLinkIcon(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return DEFAULT_BRAND_LINK_ICON;
  }
  const host = parsed.hostname.toLowerCase();
  const byHost = HOST_RULES.find((rule) =>
    rule.hosts.some((domain) => hostMatches(host, domain))
  );
  if (byHost) {
    return byHost.icon;
  }
  const path = parsed.pathname.toLowerCase();
  return (
    PATH_RULES.find((rule) => rule.pattern.test(path))?.icon ??
    DEFAULT_BRAND_LINK_ICON
  );
}

/** What a link with no label is called on the card: its site's name. */
export function brandLinkFallbackLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}
