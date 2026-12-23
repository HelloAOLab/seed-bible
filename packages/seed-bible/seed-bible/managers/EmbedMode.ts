/**
 * Partner-site embed mode, driven by `?embed=` on the page URL.
 *
 * `minimal` and `true` are the same compact reading chrome; any other value
 * (including a bare `?embed`) leaves the full app as it is. `showcase` is
 * that chrome too, for the reader frames on a sample's showcase page, and
 * `showcase-desktop` is its desktop frame, which keeps the app's sidebar and
 * toolbar. Every one of them is an embed in how it behaves: it saves nothing
 * of the visitor's and offers no installs.
 */
import escapeHtml from "escape-html";

/** Query value for the phone reader frames on a sample's showcase page. */
export const EMBED_SHOWCASE_VALUE = "showcase";
/** Query value for the desktop reader frames on a sample's showcase page. */
export const EMBED_SHOWCASE_DESKTOP_VALUE = "showcase-desktop";

const MINIMAL_EMBED_VALUES = new Set([
  "minimal",
  "true",
  EMBED_SHOWCASE_VALUE,
  EMBED_SHOWCASE_DESKTOP_VALUE,
]);

/** Whether a raw `?embed=` value should turn on the compact embed chrome. */
export function isMinimalEmbedQueryValue(value: string | null): boolean {
  return value !== null && MINIMAL_EMBED_VALUES.has(value.toLowerCase());
}

/** Whether `url` is a compact embed (`?embed=minimal` or `?embed=true`). */
export function isMinimalEmbedUrl(url: URL): boolean {
  return isMinimalEmbedQueryValue(url.searchParams.get("embed"));
}

/**
 * Whether `url` is a showcase page's reader frame (`?embed=showcase` or
 * `showcase-desktop`), which shows the branding's featured content that
 * other embeds leave out: the frame is there to show the ministry their
 * library beside the text.
 */
export function isShowcaseEmbedUrl(url: URL): boolean {
  const value = url.searchParams.get("embed")?.toLowerCase();
  return (
    value === EMBED_SHOWCASE_VALUE || value === EMBED_SHOWCASE_DESKTOP_VALUE
  );
}

/**
 * Whether `url` is a showcase page's desktop frame
 * (`?embed=showcase-desktop`): a computer's screen drawn inside the page,
 * which keeps the computer layout even when that page is open on a phone.
 */
export function isDesktopShowcaseEmbedUrl(url: URL): boolean {
  return (
    url.searchParams.get("embed")?.toLowerCase() ===
    EMBED_SHOWCASE_DESKTOP_VALUE
  );
}

/**
 * Whether `url` is an embed drawn in the compact chrome: every embed but a
 * showcase page's desktop frame, which shows the app's sidebar and toolbar
 * as they are on a computer.
 */
export function isCompactEmbedUrl(url: URL): boolean {
  return isMinimalEmbedUrl(url) && !isDesktopShowcaseEmbedUrl(url);
}

/**
 * The same URL with `embed` stripped, so "Open in New Tab" can hand the
 * visitor the full app at the chapter they were already reading.
 */
export function urlWithoutEmbedParam(url: URL): URL {
  const next = new URL(url.href);
  next.searchParams.delete("embed");
  return next;
}

/** Query value that opens the compact embed chrome. */
export const EMBED_MINIMAL_VALUE = "minimal";

/**
 * Deep-link key `SettingsManager` reads as the starting theme for a session.
 * `system` follows the visitor's device.
 */
export const EMBED_THEME_QUERY_PARAM = "app.themeId";

/** Share-link key for a customization (`recordName.id`). */
export const EMBED_CUSTOMIZATION_QUERY_PARAM = "customization";

/**
 * `link` set to open in the Custom Branding at `customizationLocator`, when
 * there is one, so what it shares is seen in that Custom Branding's look.
 */
export function withCustomizationParam(
  link: string,
  customizationLocator: string | null | undefined
): string {
  if (!customizationLocator) {
    return link;
  }
  const url = new URL(link);
  url.searchParams.set(EMBED_CUSTOMIZATION_QUERY_PARAM, customizationLocator);
  return url.toString();
}

export interface EmbedThemeChoice {
  id: string;
  name: string;
}

/** What a share sheet's Embed view needs from the app besides the link. */
export interface EmbedShareContext {
  /** Theme presets offered besides System. */
  themes: { readonly value: readonly EmbedThemeChoice[] };
  /** Active customization locator (`recordName.id`), kept on the embed. */
  customizationLocator: { readonly value: string | null };
}

export interface EmbedLinkOptions {
  /** Preset id written to `app.themeId`. `system` follows the device. */
  themeId: string;
  /** Active customization locator, kept so the iframe opens in that look. */
  customizationLocator?: string | null;
}

/**
 * The passage link plus the compact-embed flag, the chosen theme, and the
 * customization the viewer is in (when there is one).
 */
export function buildEmbedUrl(shareUrl: URL, options: EmbedLinkOptions): URL {
  const url = new URL(shareUrl.href);
  url.searchParams.set("embed", EMBED_MINIMAL_VALUE);
  url.searchParams.set(EMBED_THEME_QUERY_PARAM, options.themeId);
  if (options.customizationLocator) {
    url.searchParams.set(
      EMBED_CUSTOMIZATION_QUERY_PARAM,
      options.customizationLocator
    );
  } else {
    url.searchParams.delete(EMBED_CUSTOMIZATION_QUERY_PARAM);
  }
  return url;
}

/** HTML a site owner pastes to embed `embedUrl`. Attribute values are escaped. */
export function buildEmbedIframeHtml(embedUrl: URL, title: string): string {
  return `<iframe src="${escapeHtml(embedUrl.href)}" title="${escapeHtml(title)}" width="560" height="400" style="border:0" allowfullscreen></iframe>`;
}
