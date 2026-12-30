/** The DNS providers the Domain screen has step-by-step help for. */
export const DNS_PROVIDERS = [
  "cloudflare",
  "route53",
  "namecheap",
  "godaddy",
  "wix",
  "squarespace",
] as const;

export type DnsProvider = (typeof DNS_PROVIDERS)[number];

/** Brand names, which stay the same in every language. */
export const DNS_PROVIDER_NAMES: Record<DnsProvider, string> = {
  cloudflare: "Cloudflare",
  route53: "AWS Route 53",
  namecheap: "Namecheap",
  godaddy: "GoDaddy",
  wix: "Wix",
  squarespace: "Squarespace",
};

/** Where each provider's steps start. */
export const DNS_PROVIDER_DASHBOARDS: Record<DnsProvider, string> = {
  cloudflare: "https://dash.cloudflare.com/",
  route53: "https://console.aws.amazon.com/route53/v2/hostedzones",
  namecheap: "https://ap.www.namecheap.com/domains/list/",
  godaddy: "https://dcc.godaddy.com/control/portfolio",
  wix: "https://manage.wix.com/account/domains",
  squarespace: "https://account.squarespace.com/domains",
};

/**
 * A best guess at the domain someone registered (`church.org` for
 * `bible.church.org`), which is where their DNS records live. Only a guess:
 * for `bible.church.org.uk` it says `org.uk`, so the steps name it, letting
 * people spot when it's wrong.
 */
export function guessRegisteredDomain(domainName: string): string {
  return domainName.split(".").slice(-2).join(".");
}

/**
 * A record's name as most providers want it typed: without the registered
 * domain on the end (`_casualos-verification.bible`), or `@` for the
 * registered domain itself.
 */
export function relativeRecordName(
  recordName: string,
  registeredDomain: string
): string {
  const name = recordName.replace(/\.$/, "");
  if (name === registeredDomain) {
    return "@";
  }
  const suffix = `.${registeredDomain}`;
  return name.endsWith(suffix) ? name.slice(0, -suffix.length) : name;
}
