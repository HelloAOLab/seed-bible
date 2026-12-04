import {
  siApplepodcasts,
  siBluesky,
  siFacebook,
  siInstagram,
  siMastodon,
  siOvercast,
  siPocketcasts,
  siRumble,
  siSpotify,
  siThreads,
  siTiktok,
  siVimeo,
  siX,
  siYoutube,
  type SimpleIcon,
} from "simple-icons";

/** A site's own logo, or a generic Material Symbols icon name. */
export type BrandLinkIcon =
  | { kind: "logo"; logo: SimpleIcon }
  | { kind: "symbol"; name: string };

/**
 * Sites whose own logo stands for the link: where the brand posts, streams
 * or podcasts. Giving, event and map sites get a generic icon instead,
 * because what the link is for (give, come to this) matters more there than
 * which service runs it.
 */
const LOGO_RULES: { logo: SimpleIcon; hosts: string[] }[] = [
  { logo: siFacebook, hosts: ["facebook.com", "fb.com", "fb.me"] },
  { logo: siInstagram, hosts: ["instagram.com", "instagr.am"] },
  { logo: siX, hosts: ["x.com", "twitter.com"] },
  { logo: siYoutube, hosts: ["youtube.com", "youtu.be"] },
  { logo: siTiktok, hosts: ["tiktok.com"] },
  { logo: siThreads, hosts: ["threads.net", "threads.com"] },
  { logo: siBluesky, hosts: ["bsky.app"] },
  { logo: siMastodon, hosts: ["mastodon.social"] },
  { logo: siVimeo, hosts: ["vimeo.com"] },
  { logo: siRumble, hosts: ["rumble.com"] },
  { logo: siSpotify, hosts: ["spotify.com"] },
  { logo: siApplepodcasts, hosts: ["podcasts.apple.com"] },
  { logo: siOvercast, hosts: ["overcast.fm"] },
  { logo: siPocketcasts, hosts: ["pocketcasts.com", "pca.st"] },
];

/** Known sites with no logo above (or none in Simple Icons). */
const HOST_RULES: { icon: string; hosts: string[] }[] = [
  {
    icon: "podcasts",
    hosts: [
      "podcasts.google.com",
      "music.amazon.com",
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
  { icon: "groups", hosts: ["linkedin.com"] },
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

const DEFAULT_ICON: BrandLinkIcon = { kind: "symbol", name: "link" };

function hostMatches(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

/**
 * The icon a link on a brand's About card gets, from its address alone (the
 * label is free text and can say anything). The first rule that matches
 * wins; a link no rule matches gets a plain link icon.
 */
export function brandLinkIcon(url: string): BrandLinkIcon {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return DEFAULT_ICON;
  }
  const host = parsed.hostname.toLowerCase();
  const byLogo = LOGO_RULES.find((rule) =>
    rule.hosts.some((domain) => hostMatches(host, domain))
  );
  if (byLogo) {
    return { kind: "logo", logo: byLogo.logo };
  }
  const byHost = HOST_RULES.find((rule) =>
    rule.hosts.some((domain) => hostMatches(host, domain))
  );
  if (byHost) {
    return { kind: "symbol", name: byHost.icon };
  }
  const path = parsed.pathname.toLowerCase();
  const byPath = PATH_RULES.find((rule) => rule.pattern.test(path));
  return byPath ? { kind: "symbol", name: byPath.icon } : DEFAULT_ICON;
}

/** What a link with no label is called on the card: its site's name. */
export function brandLinkFallbackLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}
