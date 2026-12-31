/**
 * The widget a website puts on its pages to link to Seed Bible, and to offer
 * its Seed Bible extension if it has one (see `docs/website-widget.md`). Built on its own into
 * `/widget.js` by `script/lib/vite-plugin-widget.ts`: it runs on other
 * people's pages, so it imports nothing that would drag in the app.
 *
 * It knows nothing about the visitor. It can't: from another site, the
 * browser keeps Seed Bible's storage apart ("storage partitioning"), so it
 * shows the same prompt to everyone, and the page it's on learns nothing
 * about whether the visitor uses Seed Bible.
 */
import {
  LAUNCH_PARAM_PREFIX,
  LINK_VIA_PARAM,
  MAX_LAUNCH_STATE_LENGTH,
  WIDGET_LINK_VIA,
} from "../managers/ExtensionLaunchState";
import { isExtensionSetUrl } from "../managers/ExtensionSetUrl";
import { POSTHOG_API_HOST, POSTHOG_API_KEY } from "../app/posthogConfig";
import {
  createArrow,
  createSeedBibleMark,
  MARK_ANIMATION_CSS,
} from "./seedBibleMark";
import {
  fetchBranding,
  splitLocator,
  WIDGET_BRANDING_PARAM,
} from "./liveBranding";
import type { WebsiteBranding } from "../managers/websiteBranding";
import { ENGLISH_BOOK_NAMES } from "./englishBookNames";
import {
  aroundName,
  SEED_BIBLE_NAME,
  pickWords,
  withName,
  withPassage,
  type WidgetWords,
  type WidgetWordsByLanguage,
} from "./widgetWords";

/**
 * What the widget shows. The `widget` ones sit in a corner of the window; the
 * `inline` ones are part of the page, where the script is. Only the card can
 * be dismissed.
 * - `widget`: a card about the extension, or Seed Bible.
 * - `inline`: the "Add to Seed Bible" or "Open in Seed Bible" badge.
 * - `icon-widget`, `icon-inline`: only the Seed Bible icon.
 */
const WIDGET_LAYOUTS = [
  "widget",
  "inline",
  "icon-widget",
  "icon-inline",
] as const;
export type WidgetLayout = (typeof WIDGET_LAYOUTS)[number];

const isInline = (layout: WidgetLayout) =>
  layout === "inline" || layout === "icon-inline";

export interface WidgetExtension {
  /** The extension set's URL, resolved against the page. */
  set: string;
  /** The id the extension declares in its `extension.json`. */
  id: string;
  /** Launch state for the extension, or null. */
  state: string | null;
}

interface WidgetPassage {
  /** The book's USFM code, like "ROM". */
  book: string;
  chapter: string;
  /** The verses to highlight, like "28" or "1-4,9", or null. */
  verses: string | null;
}

/** How the card shows a picture: whole, or filling a square or a circle. */
const IMAGE_STYLES = ["logo", "cover", "round"] as const;

interface WidgetImage {
  url: string;
  /** Another for a dark card, such as a white logo, or null. */
  darkUrl: string | null;
  style: (typeof IMAGE_STYLES)[number];
}

/** Four `#rrggbb` colors. */
interface WidgetPalette {
  background: string;
  text: string;
  button: string;
  buttonText: string;
}

export interface WidgetConfig {
  /** The extension to offer, or null to only link to Seed Bible. */
  extension: WidgetExtension | null;
  /**
   * The Seed Bible page to open, such as a playlist's, or null for the
   * passage. It can be on a ministry's own domain, so it's any `https:` URL.
   */
  link: string | null;
  /** Where in the Bible to open, or null to leave it to Seed Bible. */
  passage: WidgetPassage | null;
  /**
   * The site's own words for this page, shown in place of the card's own
   * title, or null.
   */
  heading: string | null;
  /** The same, in place of the card's own description. */
  message: string | null;
  /**
   * The Custom Branding (`{recordName}.{id}`), from the script's own address
   * (`widget.js?customization=`), whose current name, logo and
   * colors to show, or null. Those below are then only for when it can't be
   * loaded.
   */
  branding: string | null;
  /** What to call Seed Bible, such as a Custom Branding's name. */
  name: string;
  /** A Custom Branding's logo in place of Seed Bible's icon, or null. */
  logo: Pick<WidgetImage, "url" | "darkUrl"> | null;
  /** A picture for the card in place of the icon, or null. */
  image: WidgetImage | null;
  /** The site's own colors, or null for Seed Bible's. */
  colors: { light: WidgetPalette; dark: WidgetPalette } | null;
  layout: WidgetLayout;
  /** A fixed theme, or null to follow the visitor's system setting. */
  theme: "light" | "dark" | null;
  /**
   * The language the site chose, for the widget and what it opens, or null to
   * match the page and leave Seed Bible in the visitor's own.
   */
  lang: string | null;
  /** Whether it grows from the icon when it first comes into view. */
  animated: boolean;
  /**
   * The Seed Bible the link opens: the build that served this script, from
   * the folder it's in, so a branch preview's (`/b/<branch>/<build>/`) opens
   * that preview.
   */
  appUrl: string;
}

/** What the prompt shows about the extension, from its extension set. */
export interface WidgetExtensionInfo {
  title: string;
  description: string;
  icon: string | null;
}

/**
 * What looking the extension up in its set found: its details, nothing by
 * that id, or the extension without a title and description to show.
 */
export type WidgetExtensionLookup =
  | { kind: "found"; info: WidgetExtensionInfo }
  | { kind: "missing" }
  | { kind: "untitled" };

/** How long the site's own words may be before they'd crowd the card. */
const MAX_HEADING_LENGTH = 60;
const MAX_MESSAGE_LENGTH = 140;
const MAX_NAME_LENGTH = 60;
/** Past this, a name is smaller so that it fits on one line of the card. */
const LONG_NAME_LENGTH = 20;

/**
 * Reads one of the site's own texts, or null when it's missing or blank.
 * One that's too long is shortened, with a console warning.
 */
function readCustomText(
  attribute: string,
  value: string | undefined,
  maxLength: number
): string | null {
  const text = value?.replace(/\s+/g, " ").trim();
  if (!text) {
    return null;
  }
  // By code point, so an emoji at the limit isn't cut in half.
  const characters = [...text];
  if (characters.length <= maxLength) {
    return text;
  }
  console.warn(
    `Seed Bible widget: ${attribute} is ${characters.length} characters, over the limit of ${maxLength}, so it's shortened.`
  );
  const cut = characters.slice(0, maxLength).join("");
  // Back to the last whole word, if there's more than one.
  const lastSpace = cut.lastIndexOf(" ");
  const kept =
    lastSpace > 0
      ? cut.slice(0, lastSpace)
      : characters.slice(0, maxLength - 1).join("");
  return `${kept}…`;
}

const warnAbout = (message: string) =>
  console.warn(`Seed Bible widget: ${message}`);

/**
 * The extension the `<script>` tag names. "invalid", with a console warning,
 * when it names one that can't work: showing a plain link instead would hide
 * the mistake.
 */
function readExtension(
  data: DOMStringMap,
  pageUrl: string
): WidgetExtension | null | "invalid" {
  const invalid = (message: string) => {
    warnAbout(message);
    return "invalid" as const;
  };
  const id = data.extensionId?.trim();
  if (data.extensionSet === undefined && data.extensionId === undefined) {
    if (data.state) {
      warnAbout(
        "data-state is for an extension, and the tag names none, so it's left out."
      );
    }
    return null;
  }
  if (!data.extensionSet) {
    return invalid("data-extension-set is missing.");
  }
  let set: string;
  try {
    set = new URL(data.extensionSet, pageUrl).href;
  } catch {
    return invalid(`data-extension-set '${data.extensionSet}' isn't a URL.`);
  }
  if (!isExtensionSetUrl(set)) {
    return invalid("data-extension-set must be an https: URL.");
  }
  if (!id) {
    return invalid("data-extension-id is missing.");
  }
  let state = data.state ?? null;
  if (state !== null && state.length > MAX_LAUNCH_STATE_LENGTH) {
    warnAbout(
      `data-state is ${state.length} characters, over the limit of ${MAX_LAUNCH_STATE_LENGTH}, so it's left out.`
    );
    state = null;
  }
  return { set, id, state };
}

const PASSAGE_PATTERN =
  /^([1-4]?[A-Z]{2,3})\.([1-9]\d*)(?:\.(\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*))?$/;

function parsePassage(text: string): WidgetPassage | null {
  const match = PASSAGE_PATTERN.exec(text.replace(/\s+/g, "").toUpperCase());
  return match && match[1]!.length === 3
    ? { book: match[1]!, chapter: match[2]!, verses: match[3] ?? null }
    : null;
}

function readPassage(value: string | undefined): WidgetPassage | null {
  if (!value?.trim()) {
    return null;
  }
  const passage = parsePassage(value);
  if (!passage) {
    warnAbout(
      `data-passage '${value}' isn't a passage like ROM.8 or ROM.8.28, so it's left out.`
    );
  }
  return passage;
}

/** The passage a `?book=…&chapter=…` link opens, for the card's title. */
function passageOfLink(link: string): WidgetPassage | null {
  const params = new URL(link).searchParams;
  return parsePassage(
    ["book", "chapter", "verse"]
      .map((name) => params.get(name))
      .filter(Boolean)
      .join(".")
  );
}

function readUrl(attribute: string, value: string | undefined): string | null {
  const text = value?.trim();
  if (!text) {
    return null;
  }
  try {
    const url = new URL(text);
    if (url.protocol === "https:") {
      return url.href;
    }
  } catch {
    // Not a URL at all.
  }
  warnAbout(
    `${attribute} '${text}' isn't a link starting with https://, so it's left out.`
  );
  return null;
}

function readImage(data: DOMStringMap): WidgetImage | null {
  const url = readUrl("data-image", data.image);
  if (!url) {
    return null;
  }
  const style = IMAGE_STYLES.find((name) => name === data.imageStyle);
  if (data.imageStyle && !style) {
    warnAbout(
      `data-image-style '${data.imageStyle}' isn't one of ${IMAGE_STYLES.join(", ")}, so it shows the whole image.`
    );
  }
  return {
    url,
    darkUrl: readUrl("data-dark-image", data.darkImage),
    style: style ?? "logo",
  };
}

function readLogo(data: DOMStringMap): WidgetConfig["logo"] {
  const url = readUrl("data-logo", data.logo);
  return url
    ? { url, darkUrl: readUrl("data-dark-logo", data.darkLogo) }
    : null;
}

function readBranding(script: HTMLScriptElement): string | null {
  const locator =
    script.src &&
    new URL(script.src).searchParams.get(WIDGET_BRANDING_PARAM)?.trim();
  if (!locator) {
    return null;
  }
  if (!splitLocator(locator)) {
    warnAbout(
      `${WIDGET_BRANDING_PARAM} '${locator}' in the script's address isn't a Custom Branding's ID, so it's left out.`
    );
    return null;
  }
  return locator;
}

function readPalette(
  attribute: string,
  value: string | undefined
): WidgetPalette | null {
  const text = value?.trim();
  if (!text) {
    return null;
  }
  const colors = text.split(/[\s,]+/);
  if (
    colors.length !== 4 ||
    !colors.every((color) => /^#[0-9a-f]{6}$/i.test(color))
  ) {
    warnAbout(
      `${attribute} '${text}' isn't four colors like #ffffff #161616 #0b0b0b #ffffff, so it's left out.`
    );
    return null;
  }
  const [background, ink, button, buttonText] = colors as [
    string,
    string,
    string,
    string,
  ];
  return { background, text: ink, button, buttonText };
}

function readColors(data: DOMStringMap): WidgetConfig["colors"] {
  const light = readPalette("data-colors", data.colors);
  const dark = readPalette("data-dark-colors", data.darkColors);
  const either = light ?? dark;
  return either && { light: light ?? either, dark: dark ?? either };
}

/**
 * Reads the widget's settings from its `<script>` tag's `data-*`
 * attributes. Null, with a console warning, when they can't work.
 */
export function readWidgetConfig(
  script: HTMLScriptElement,
  pageUrl: string
): WidgetConfig | null {
  const data = script.dataset;
  const extension = readExtension(data, pageUrl);
  if (extension === "invalid") {
    return null;
  }
  const layout =
    WIDGET_LAYOUTS.find((name) => name === data.layout) ?? "widget";
  if (data.layout && data.layout !== layout) {
    warnAbout(
      `data-layout '${data.layout}' isn't one of ${WIDGET_LAYOUTS.join(", ")}, so it shows the card.`
    );
  }
  if (layout !== "widget" && (data.heading || data.message)) {
    warnAbout(
      'data-heading and data-message only show with data-layout="widget", so they\'re left out.'
    );
  }
  const link = readUrl("data-link", data.link);
  if (link && data.passage) {
    warnAbout("data-link is used, so data-passage is left out.");
  }
  return {
    extension,
    link,
    passage: link ? passageOfLink(link) : readPassage(data.passage),
    heading: readCustomText("data-heading", data.heading, MAX_HEADING_LENGTH),
    message: readCustomText("data-message", data.message, MAX_MESSAGE_LENGTH),
    branding: readBranding(script),
    name:
      readCustomText("data-name", data.name, MAX_NAME_LENGTH) ??
      SEED_BIBLE_NAME,
    logo: readLogo(data),
    image: readImage(data),
    colors: readColors(data),
    layout,
    theme: data.theme === "light" || data.theme === "dark" ? data.theme : null,
    lang: data.lang?.trim() || null,
    animated: data.animate !== undefined && data.animate !== "false",
    appUrl: new URL(".", script.src || pageUrl).href,
  };
}

/**
 * The link that opens Seed Bible, at the site's own link or the passage if
 * there is one. A link of its own already says which language to open. With an
 * extension, it also offers to install it (or just starts it, if it's
 * installed), and hands it the launch state.
 */
export function buildWidgetLink({
  appUrl,
  extension,
  link,
  passage,
  lang,
}: WidgetConfig): string {
  const url = new URL(link ?? appUrl);
  if (passage && !link) {
    url.searchParams.set("book", passage.book);
    url.searchParams.set("chapter", passage.chapter);
    if (passage.verses) {
      url.searchParams.set("verse", passage.verses);
    }
  }
  if (lang && !link) {
    url.searchParams.set("lang", lang);
  }
  if (extension) {
    url.searchParams.set("extensionSet", extension.set);
    url.searchParams.set(`autoinstall-${extension.id}`, "true");
    if (extension.state !== null) {
      url.searchParams.set(
        `${LAUNCH_PARAM_PREFIX}${extension.id}`,
        extension.state
      );
    }
  }
  url.searchParams.set(LINK_VIA_PARAM, WIDGET_LINK_VIA);
  return url.href;
}

interface TranslationJson {
  title?: unknown;
  description?: unknown;
}

/**
 * Finds the extension in a fetched extension set, and picks its title and
 * description in the visitor's language.
 */
export function findWidgetExtension(
  setJson: unknown,
  setUrl: string,
  extensionId: string,
  languages: readonly string[]
): WidgetExtensionLookup {
  // A set published to Seed Bible's records comes wrapped in the response.
  const body =
    typeof setJson === "object" &&
    setJson !== null &&
    (setJson as { success?: unknown }).success === true &&
    "data" in setJson
      ? (setJson as { data: unknown }).data
      : setJson;
  const extensions = (body as { extensions?: unknown } | null)?.extensions;
  if (!Array.isArray(extensions)) {
    return { kind: "missing" };
  }
  const meta = extensions
    .map((entry) => (entry as { meta?: unknown } | null)?.meta)
    .find(
      (candidate): candidate is Record<string, unknown> =>
        typeof candidate === "object" &&
        candidate !== null &&
        (candidate as { id?: unknown }).id === extensionId
    );
  if (!meta) {
    return { kind: "missing" };
  }
  const translations = (meta.translations ?? {}) as Record<
    string,
    TranslationJson | undefined
  >;
  const candidates = languages.flatMap((language) => [
    language,
    language.split("-")[0]!,
  ]);
  const pick = [...candidates, "en"]
    .map((language) => translations[language])
    .find(
      (translation): translation is { title: string; description: string } =>
        typeof translation?.title === "string" &&
        typeof translation.description === "string"
    );
  if (!pick) {
    return { kind: "untitled" };
  }
  let icon: string | null = null;
  if (typeof meta.icon === "string") {
    try {
      const resolved = new URL(meta.icon, setUrl).href;
      icon = isExtensionSetUrl(resolved) ? resolved : null;
    } catch {
      icon = null;
    }
  }
  return {
    kind: "found",
    info: { title: pick.title, description: pick.description, icon },
  };
}

const DISMISSED_KEY_PREFIX = "seed-bible-widget-dismissed:";

// Without the state or the site's own words, so a card a site puts on every
// page (each with its own) stays closed on all of them.
const dismissedKey = ({ extension }: WidgetConfig) =>
  DISMISSED_KEY_PREFIX +
  (extension ? `${extension.set}#${extension.id}` : "link");

/** Whether this is the card, and the visitor closed it on this site before. */
export function isWidgetDismissed(
  config: WidgetConfig,
  storage: Pick<Storage, "getItem"> | null
): boolean {
  if (config.layout !== "widget") {
    return false;
  }
  try {
    return storage ? storage.getItem(dismissedKey(config)) !== null : false;
  } catch {
    return false;
  }
}

function rememberDismissed(
  config: WidgetConfig,
  storage: Pick<Storage, "setItem"> | null
) {
  try {
    storage?.setItem(dismissedKey(config), String(Date.now()));
  } catch {
    // Without storage the prompt just comes back on the next page view.
  }
}

/**
 * Counts that the prompt was shown, with nothing about the visitor or the
 * page: a fresh id each time, no cookies, and no person profile. Skipped
 * outside seedbible.org, so local testing doesn't count.
 */
function reportImpression(
  { appUrl, extension }: WidgetConfig,
  send: typeof fetch
) {
  if (new URL(appUrl).hostname !== "seedbible.org") {
    return;
  }
  try {
    void send(`${POSTHOG_API_HOST}/i/v0/e/`, {
      method: "POST",
      mode: "no-cors",
      credentials: "omit",
      keepalive: true,
      headers: { "content-type": "text/plain" },
      body: JSON.stringify({
        api_key: POSTHOG_API_KEY,
        event: extension
          ? "extension_widget_impression"
          : "link_widget_impression",
        distinct_id: crypto.randomUUID(),
        properties: {
          ...(extension && {
            extension_id: extension.id,
            extension_set_host: new URL(extension.set).host,
          }),
          $process_person_profile: false,
          $geoip_disable: true,
        },
      }),
    }).catch(() => {});
  } catch {
    // Analytics never gets in the way of the prompt.
  }
}

/** Below this width the card is a slim bar, so it doesn't cover the page. */
const SLIM_BAR_MAX_WIDTH = "600px";

const WIDGET_CSS = `
:host {
  all: initial;
  --bg: #ffffff;
  --fg: #161616;
  --muted: #575757;
  --border: #dadada;
  --icon-bg: #e6e6e2;
  --badge-bg: #0b0b0b;
  --badge-fg: #ffffff;
  --badge-border: #0b0b0b;
  --focus: #1a73e8;
  --badge-focus: #8ab4f8;
  color-scheme: light;
}
:host([data-theme="dark"]) {
  --bg: #1b1b1b;
  --fg: #f4f4f4;
  --muted: #bdbdbd;
  --border: #3f3f3f;
  --icon-bg: #3a3a3a;
  --badge-bg: #ffffff;
  --badge-fg: #111111;
  --badge-border: #c9c9c9;
  --focus: #8ab4f8;
  --badge-focus: #1a73e8;
  color-scheme: dark;
}
@media (prefers-color-scheme: dark) {
  :host(:not([data-theme="light"])) {
    --bg: #1b1b1b;
    --fg: #f4f4f4;
    --muted: #bdbdbd;
    --border: #3f3f3f;
    --icon-bg: #3a3a3a;
    --badge-bg: #ffffff;
    --badge-fg: #111111;
    --badge-border: #c9c9c9;
    --focus: #8ab4f8;
    --badge-focus: #1a73e8;
    color-scheme: dark;
  }
}
.card,
.badge {
  box-sizing: border-box;
  font: 14px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
}
.card {
  display: grid;
  grid-template-columns: auto 1fr auto;
  border: 1px solid var(--border);
  border-radius: 14px;
  background: var(--bg);
  color: var(--fg);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.18);
}
.icon {
  width: 44px;
  height: 44px;
  margin-block: 16px;
  margin-inline: 16px 0;
  border-radius: 9px;
  object-fit: cover;
}
.icon.logo {
  border-radius: 0;
  object-fit: contain;
}
.icon.round {
  border-radius: 50%;
}
picture {
  display: contents;
}
/* A site's logo, on the color it was made for rather than the button's. */
.logo-mark {
  flex: none;
  box-sizing: border-box;
  width: 36px;
  height: 36px;
  padding: 4px;
  border-radius: 8px;
  background: var(--bg);
}
.logo-mark img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}
/* Or it would take a place of its own in the card's grid. */
source {
  display: none;
}
.initials,
.app-icon {
  display: flex;
  align-items: center;
  justify-content: center;
}
.app-icon {
  background: var(--badge-bg);
  color: var(--badge-fg);
}
.app-icon .mark {
  width: 70%;
}
.initials {
  background: var(--icon-bg);
  color: var(--fg);
  font-weight: 600;
}
.text {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  margin-block: 16px;
  margin-inline: 12px 0;
}
.text p {
  margin: 0;
  overflow-wrap: anywhere;
  text-align: left;
}
:host([dir="rtl"]) .text p {
  text-align: right;
}
.title {
  font-size: 16px;
  font-weight: 700;
  line-height: 1.25;
}
.description,
.source,
.brand {
  color: var(--muted);
}
.source,
.brand {
  font-size: 12px;
  font-weight: 600;
}
.brand,
.source .mark,
.source .logo-mark,
.short {
  display: none;
}
.mark {
  flex: none;
  display: block;
}
.badge,
.add {
  display: flex;
  align-items: center;
  gap: 14px;
  background: var(--badge-bg);
  color: var(--badge-fg);
  text-decoration: none;
}
.badge .mark,
.add .mark {
  height: 25px;
}
.badge {
  display: inline-flex;
  min-height: 64px;
  padding-block: 8px;
  padding-inline: 18px 20px;
  border: 1px solid var(--badge-border);
  border-radius: 10px;
}
.add {
  grid-column: 1 / -1;
  grid-row: 2;
  padding: 12px 16px;
  border-radius: 0 0 13px 13px;
}
.long {
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.verb {
  font-size: 12px;
  line-height: 1.2;
}
.name {
  font-size: 19px;
  font-weight: 700;
  line-height: 1.15;
  letter-spacing: -0.02em;
}
.name.is-long {
  font-size: 15px;
}
.arrow {
  flex: none;
  width: 18px;
  height: 18px;
  margin-inline-start: auto;
}
:host([dir="rtl"]) .arrow {
  transform: scaleX(-1);
}
.close {
  grid-column: 3;
  grid-row: 1;
  width: 40px;
  height: 40px;
  margin-block: 4px 0;
  margin-inline: 0 4px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--muted);
  font: inherit;
  font-size: 20px;
  line-height: 1;
  cursor: pointer;
}
.icon-link {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 48px;
  height: 48px;
  border: 1px solid var(--badge-border);
  border-radius: 10px;
  background: var(--badge-bg);
  color: var(--badge-fg);
}
.icon-link .mark {
  width: 32px;
}
.icon-link.with-logo {
  border-color: var(--border);
  background: var(--bg);
}
.icon-link .logo-mark {
  padding: 0;
  border-radius: 0;
}
.corner-icon {
  width: 56px;
  height: 56px;
  border-radius: 50%;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.18);
}
.badge:focus-visible,
.icon-link:focus-visible,
.close:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 2px;
}
.card .close:focus-visible {
  outline-offset: -4px;
}
.add:focus-visible {
  outline: 2px solid var(--badge-focus);
  outline-offset: -5px;
}
@media (max-width: ${SLIM_BAR_MAX_WIDTH}) {
  .card {
    grid-template-columns: auto 1fr auto auto;
    align-items: center;
  }
  .icon {
    width: 36px;
    height: 36px;
    margin-block: 10px;
    margin-inline: 12px 0;
    border-radius: 8px;
  }
  .text {
    gap: 2px;
    margin: 10px 12px;
  }
  .title {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    overflow: hidden;
    font-size: 14px;
    -webkit-line-clamp: 2;
  }
  .byline {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .description,
  .add .long,
  .add .mark,
  .add .logo-mark,
  .arrow {
    display: none;
  }
  .brand,
  .source {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .text .mark {
    display: block;
    height: 11px;
  }
  .text .logo-mark {
    display: block;
    width: 16px;
    height: 16px;
    padding: 0;
    border-radius: 0;
  }
  .add {
    grid-column: 3;
    grid-row: 1;
    height: 44px;
    box-sizing: border-box;
    padding: 0 18px;
    border-radius: 10px;
  }
  .add:focus-visible {
    outline-color: var(--focus);
    outline-offset: 2px;
  }
  .short {
    display: block;
    font-size: 15px;
    font-weight: 700;
  }
  .card .close {
    grid-column: 4;
    margin: 0 4px;
  }
}
`;

/** `amount` (0-1) of the way from one `#rrggbb` color to another. */
function mixColors(from: string, to: string, amount: number): string {
  const channels = [1, 3, 5].map((start) => {
    const [a, b] = [from, to].map((color) =>
      parseInt(color.slice(start, start + 2), 16)
    ) as [number, number];
    return Math.round(a + (b - a) * amount)
      .toString(16)
      .padStart(2, "0");
  });
  return `#${channels.join("")}`;
}

/** The site's colors, over those in `WIDGET_CSS`. */
function colorsCss({ light, dark }: NonNullable<WidgetConfig["colors"]>) {
  const rules = ({ background, text, button, buttonText }: WidgetPalette) => `
    --bg: ${background};
    --fg: ${text};
    --muted: ${mixColors(text, background, 0.25)};
    --border: ${mixColors(text, background, 0.8)};
    --badge-bg: ${button};
    --badge-fg: ${buttonText};
    --badge-border: ${button};
    --badge-focus: ${buttonText};
  `;
  return `
:host { ${rules(light)} }
:host([data-theme="dark"]) { ${rules(dark)} }
@media (prefers-color-scheme: dark) {
  :host(:not([data-theme="light"])) { ${rules(dark)} }
}
`;
}

/**
 * Sets layout styles inline and `!important`. The page's own CSS applies to
 * the elements the widget adds to it (a shadow root only protects what's
 * inside), and an inline `!important` declaration is the one thing a page's
 * rules can't override, short of their own inline styles.
 */
function pinStyles(element: HTMLElement, styles: Record<string, string>) {
  for (const [property, value] of Object.entries(styles)) {
    element.style.setProperty(property, value, "important");
  }
}

const RESET_BOX = {
  margin: "0",
  padding: "0",
  border: "0",
  float: "none",
  transform: "none",
  "box-sizing": "border-box",
  background: "transparent",
};

/**
 * Where corner prompts go: one stack in the bottom-right corner of the
 * window, so several prompts on a page sit one above the other. Created on
 * first use. Custom element names, so the page's rules for `div` and the
 * like never match.
 */
function cornerStack(doc: Document): HTMLElement {
  const existing = doc.querySelector<HTMLElement>("seed-bible-widget-stack");
  if (existing) {
    return existing;
  }
  const stack = doc.createElement("seed-bible-widget-stack");
  pinStyles(stack, {
    ...RESET_BOX,
    position: "fixed",
    top: "auto",
    left: "auto",
    right: "0",
    bottom: "0",
    // The gap to the window's edge is padding, because `overflow` cuts off
    // whatever is outside the box, which would include the cards' shadows.
    padding: "16px",
    // That padding covers some of the page, which must stay clickable.
    "pointer-events": "none",
    "z-index": "2147483000",
    display: "flex",
    "flex-direction": "column",
    gap: "12px",
    width: "min(392px, 100vw)",
    "max-height": "100vh",
    "overflow-y": "auto",
  });
  doc.body.append(stack);
  return stack;
}

function initialsOf(title: string): string {
  return title
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]!.toUpperCase())
    .join("");
}

/** A text element of the card. */
function textElement(
  doc: Document,
  tag: "p" | "span",
  className: string,
  text: string
): HTMLElement {
  const element = doc.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

/**
 * With `data-animate`: the icon grows in a box just big enough for it, then
 * the box widens to the finished badge while the mark slides to its place.
 * The card starts the same way in its corner, and then rises from the badge.
 * It only moves clips, positions and opacity, so the page around it never
 * shifts. Paused until the widget is in view.
 */
const ANIMATION_CSS = `
@media (prefers-reduced-motion: no-preference) {
  ${MARK_ANIMATION_CSS}
  /* How long the mark takes to grow. A logo is whole from the start. */
  :host { --wait: 1.05s; }
  :host([data-logo]) { --wait: 0.6s; }
  :host([data-animate="waiting"]) * {
    animation-play-state: paused !important;
  }
  .badge,
  .icon-link {
    animation: box-in 0.25s cubic-bezier(0.34, 1.56, 0.64, 1) backwards;
  }
  .badge {
    animation:
      box-in 0.25s cubic-bezier(0.34, 1.56, 0.64, 1) backwards,
      badge-widen 0.55s cubic-bezier(0.65, 0, 0.2, 1) var(--wait) backwards;
  }
  .badge .mark,
  .badge .logo-mark,
  .add .mark,
  .add .logo-mark {
    position: relative;
    animation: mark-slide 0.55s cubic-bezier(0.65, 0, 0.2, 1) var(--wait) backwards;
  }
  .badge .mark {
    --from: calc(50% - 22px);
  }
  .add .mark {
    --from: calc(100% - 39px);
  }
  :host([dir="rtl"]) .add .mark {
    --from: -7px;
  }
  .badge .logo-mark {
    --from: calc(50% - 17px);
  }
  .add .logo-mark {
    --from: calc(100% - 34px);
  }
  :host([dir="rtl"]) .add .logo-mark {
    --from: -2px;
  }
  .badge .logo-mark img,
  .add .logo-mark img,
  .icon-link .logo-mark img {
    animation: logo-pop 0.4s cubic-bezier(0.34, 1.56, 0.64, 1) 0.1s backwards;
  }
  .long {
    animation: fade-in 0.35s ease-out calc(var(--wait) + 0.25s) backwards;
  }
  .add .long {
    animation-delay: calc(var(--wait) + 0.4s);
  }
  .arrow {
    animation: fade-in 0.35s ease-out calc(var(--wait) + 0.4s) backwards;
  }
  .card {
    animation:
      fade-in 0.15s ease-out backwards,
      card-open 1s var(--wait) backwards;
  }
  @media (max-width: ${SLIM_BAR_MAX_WIDTH}) {
    .card {
      --bar-from: inset(calc(50% - 18px) calc(100% - 49px) calc(50% - 18px) 13px round 8px);
      animation-name: fade-in, bar-widen;
      animation-duration: 0.15s, 0.55s;
      animation-timing-function: ease-out, cubic-bezier(0.65, 0, 0.2, 1);
    }
    picture .icon {
      animation: logo-pop 0.4s cubic-bezier(0.34, 1.56, 0.64, 1) 0.1s backwards;
    }
    :host([dir="rtl"]) .card {
      --bar-from: inset(calc(50% - 18px) 13px calc(50% - 18px) calc(100% - 49px) round 8px);
    }
  }
}
@keyframes fade-in {
  from { opacity: 0; }
}
@keyframes logo-pop {
  from { opacity: 0; transform: scale(0.4); }
}
@keyframes box-in {
  from { opacity: 0; transform: scale(0.6); }
}
@keyframes badge-widen {
  from { clip-path: inset(0 calc(50% - 32px) round 10px); }
  to { clip-path: inset(0 0 round 10px); }
}
@keyframes mark-slide {
  from { inset-inline-start: var(--from); }
  to { inset-inline-start: 0; }
}
@keyframes card-open {
  0% {
    clip-path: inset(calc(100% - 60px) 0 0 calc(100% - 64px) round 13px);
    animation-timing-function: cubic-bezier(0.65, 0, 0.2, 1);
  }
  55% {
    clip-path: inset(calc(100% - 60px) 0 0 0 round 13px);
    animation-timing-function: cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  100% { clip-path: inset(-40px round 13px); }
}
@keyframes bar-widen {
  from { clip-path: var(--bar-from); }
  to { clip-path: inset(-40px round 13px); }
}
`;

/** Starts the animation the first time the widget is in view. */
function playWhenVisible(host: HTMLElement) {
  const play = () => host.setAttribute("data-animate", "playing");
  if (typeof IntersectionObserver === "undefined") {
    play();
    return;
  }
  host.setAttribute("data-animate", "waiting");
  const observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect();
        play();
      }
    },
    { threshold: 0.5 }
  );
  observer.observe(host);
}

/** What the chosen layout says, whether or not there's an extension. */
interface WidgetContent {
  lang: string;
  dir: "ltr" | "rtl";
  theme: WidgetConfig["theme"];
  /** What the widget calls Seed Bible. */
  name: string;
  /** The badge's words, with a placeholder for the name. */
  badge: string;
  /** The slim bar's button, on phones. */
  shortVerb: string;
  /** What clicking does, in full: for screen readers and the tooltip. */
  action: string;
  title: string;
  description: string;
  /** In place of Seed Bible's mark. */
  logo: WidgetConfig["logo"];
  /** What stands for the subject beside the text. */
  icon: WidgetImage | { initials: string } | "seed-bible";
  /** Named under the site's own heading, so it's clear what is added. */
  source: string | null;
  dismiss: string;
  newTab: string;
  animated: boolean;
}

function contentOf(
  config: WidgetConfig,
  info: WidgetExtensionInfo | null,
  { words, lang, dir }: ReturnType<typeof pickWords>,
  bookName: string | null
): WidgetContent {
  const { dismiss, newTab } = words;
  const { name, logo, theme, animated } = config;
  const common = { lang, dir, dismiss, newTab, animated, name, logo, theme };
  if (!info) {
    const { passage } = config;
    const title = !passage
      ? words.readBible
      : bookName
        ? withPassage(words.readChapter, bookName, passage)
        : words.readPassage;
    return {
      ...common,
      badge: words.open,
      shortVerb: words.openShort,
      action: withName(words.open, name),
      title: config.heading ?? title,
      description:
        config.message ??
        words.description.replace(SEED_BIBLE_NAME, () => name),
      icon: config.image ?? (logo ? { ...logo, style: "logo" } : "seed-bible"),
      source: null,
    };
  }
  return {
    ...common,
    badge: words.add,
    shortVerb: words.addShort,
    action: `${withName(words.add, name)}: ${info.title}`,
    title: config.heading ?? info.title,
    description: config.message ?? info.description,
    icon: info.icon
      ? { url: info.icon, darkUrl: null, style: "cover" }
      : { initials: initialsOf(info.title) },
    source: config.heading !== null ? info.title : null,
  };
}

/** An image with its dark version, unless the site chose one theme. */
function createThemedImage(
  doc: Document,
  { url, darkUrl }: Pick<WidgetImage, "url" | "darkUrl">,
  theme: WidgetConfig["theme"],
  onError: () => void
): { picture: HTMLPictureElement; img: HTMLImageElement } {
  const picture = doc.createElement("picture");
  const img = doc.createElement("img");
  img.alt = "";
  img.referrerPolicy = "no-referrer";
  // It can be deleted or moved long after the site added the tag.
  img.addEventListener("error", onError);
  if (darkUrl && theme === null) {
    const source = doc.createElement("source");
    source.media = "(prefers-color-scheme: dark)";
    source.srcset = darkUrl;
    picture.append(source);
  }
  img.src = darkUrl && theme === "dark" ? darkUrl : url;
  picture.append(img);
  return { picture, img };
}

/** The site's logo, or Seed Bible's mark without one that loads. */
function createMark(
  doc: Document,
  { logo, theme, animated }: Pick<WidgetContent, "logo" | "theme" | "animated">
): Element {
  if (!logo) {
    return createSeedBibleMark(doc, animated);
  }
  const mark = doc.createElement("span");
  mark.className = "logo-mark";
  const { picture } = createThemedImage(doc, logo, theme, () => {
    mark.parentElement?.classList.remove("with-logo");
    mark.replaceWith(createSeedBibleMark(doc, animated));
  });
  mark.append(picture);
  return mark;
}

/** The link to Seed Bible, showing its mark. */
function createMarkLink(
  doc: Document,
  className: "badge" | "add" | "icon-link",
  href: string,
  content: WidgetContent
): HTMLAnchorElement {
  const add = doc.createElement("a");
  add.className = content.logo ? `${className} with-logo` : className;
  add.href = href;
  add.target = "_blank";
  add.rel = "noopener noreferrer";
  add.setAttribute("aria-label", `${content.action} ${content.newTab}`);
  add.append(createMark(doc, content));
  return add;
}

/** The link with its words: "Add to" over "Seed Bible", say, beside the mark. */
function createAddLink(
  doc: Document,
  className: "badge" | "add",
  href: string,
  content: WidgetContent
): HTMLAnchorElement {
  const add = createMarkLink(doc, className, href, content);
  const long = doc.createElement("span");
  long.className = "long";
  const { above, below } = aroundName(content.badge);
  const lines = [
    { className: "verb", text: above },
    {
      className:
        content.name.length > LONG_NAME_LENGTH ? "name is-long" : "name",
      text: content.name,
    },
    { className: "verb", text: below },
  ].filter(({ text }) => text);
  long.append(
    ...lines.flatMap(({ className, text }, index) => [
      ...(index > 0 ? [" "] : []),
      textElement(doc, "span", className, text),
    ])
  );
  add.append(long);
  return add;
}

/** Only the mark, with a tooltip saying what it does. */
function createIconLink(
  doc: Document,
  href: string,
  content: WidgetContent
): HTMLAnchorElement {
  const link = createMarkLink(doc, "icon-link", href, content);
  link.title = content.action;
  return link;
}

function createCloseButton(
  doc: Document,
  content: WidgetContent,
  onDismiss: () => void
): HTMLButtonElement {
  const close = doc.createElement("button");
  close.type = "button";
  close.className = "close";
  close.setAttribute("aria-label", content.dismiss);
  close.textContent = "×";
  close.addEventListener("click", onDismiss);
  return close;
}

/**
 * The card: the badge along its bottom edge, or on a narrow screen a slim
 * bar with a short "Add" or "Open" button. One set of elements for both, so it follows
 * the window's width without any script.
 */
function createCard(
  doc: Document,
  href: string,
  content: WidgetContent,
  onDismiss: () => void
): HTMLElement {
  const card = doc.createElement("aside");
  card.className = "card";
  card.setAttribute("aria-label", content.action);

  const createAppIcon = () => {
    const appIcon = doc.createElement("span");
    appIcon.className = "app-icon icon";
    appIcon.append(createSeedBibleMark(doc, content.animated));
    return appIcon;
  };
  let icon: HTMLElement;
  if (content.icon === "seed-bible") {
    icon = createAppIcon();
  } else if ("url" in content.icon) {
    const { picture, img } = createThemedImage(
      doc,
      content.icon,
      content.theme,
      () => picture.replaceWith(createAppIcon())
    );
    img.className = `icon ${content.icon.style}`;
    icon = picture;
  } else {
    icon = textElement(doc, "span", "initials icon", content.icon.initials);
    icon.setAttribute("aria-hidden", "true");
  }

  // Whatever the site writes, the card still names what would be added.
  const byline = doc.createElement("p");
  byline.className = content.source ? "source" : "brand";
  // "Grace Church" needs no "Grace Church Bible" below it.
  if (content.source || !content.name.startsWith(content.title)) {
    byline.append(
      // Beside another app's name. Our own needs the room on a phone.
      ...(content.source ? [createMark(doc, content)] : []),
      textElement(doc, "span", "byline", content.source ?? content.name)
    );
  }

  const text = doc.createElement("div");
  text.className = "text";
  text.append(
    textElement(doc, "p", "title", content.title),
    textElement(doc, "p", "description", content.description),
    byline
  );
  // The site's or the extension's words may run the other way from ours.
  for (const line of text.querySelectorAll(".title, .description, .byline")) {
    line.setAttribute("dir", "auto");
  }

  const add = createAddLink(doc, "add", href, content);
  add.append(
    textElement(doc, "span", "short", content.shortVerb),
    createArrow(doc)
  );

  card.append(icon, text, add, createCloseButton(doc, content, onDismiss));
  return card;
}

/**
 * Draws the chosen layout in a shadow root, so the page's styles can't
 * reach it and its own can't leak out. Nothing in it takes focus by itself.
 */
export function renderWidget(
  config: WidgetConfig,
  /** The extension's details, or null when there's none to offer. */
  info: WidgetExtensionInfo | null,
  options: {
    doc: Document;
    /** The `<script>` tag, which an inline layout goes in front of. */
    script: HTMLScriptElement;
    language: ReturnType<typeof pickWords>;
    /** The passage's book in that language, or null when it isn't known. */
    bookName: string | null;
    storage: Pick<Storage, "setItem"> | null;
  }
): HTMLElement {
  const { doc, script } = options;
  const inline = isInline(config.layout);
  const href = buildWidgetLink(config);
  const content = contentOf(config, info, options.language, options.bookName);
  const host = doc.createElement("seed-bible-widget");
  pinStyles(host, {
    ...RESET_BOX,
    position: "static",
    // An inline one sits in the page's text like an image would, so the page can
    // center it.
    display: inline ? "inline-block" : "block",
    width: "auto",
    "max-width": inline ? "100%" : "360px",
  });
  host.setAttribute("data-seed-bible-widget", "");
  host.setAttribute("data-layout", config.layout);
  // On the page's element, so it also overrides a right-to-left page's own.
  host.lang = content.lang;
  host.dir = content.dir;
  host.toggleAttribute("data-logo", config.logo !== null);
  if (config.theme) {
    host.setAttribute("data-theme", config.theme);
  }

  const style = doc.createElement("style");
  style.textContent = [
    WIDGET_CSS,
    config.colors && colorsCss(config.colors),
    config.animated && ANIMATION_CSS,
  ]
    .filter(Boolean)
    .join("");
  const root = host.attachShadow({ mode: "open" });

  if (inline) {
    root.append(
      style,
      config.layout === "icon-inline"
        ? createIconLink(doc, href, content)
        : createAddLink(doc, "badge", href, content)
    );
    script.before(host);
    if (config.animated) {
      playWhenVisible(host);
    }
    return host;
  }

  const dismiss = () => {
    rememberDismissed(config, options.storage);
    const parent = host.parentElement;
    host.remove();
    if (parent?.localName === "seed-bible-widget-stack" && !parent.firstChild) {
      parent.remove();
    }
  };
  const iconOnly = config.layout === "icon-widget";
  if (iconOnly) {
    const icon = createIconLink(doc, href, content);
    icon.classList.add("corner-icon");
    root.append(style, icon);
  } else {
    root.append(style, createCard(doc, href, content, dismiss));
  }
  pinStyles(host, {
    "pointer-events": "auto",
    "align-self": iconOnly ? "flex-end" : "stretch",
  });
  cornerStack(doc).append(host);
  if (config.animated) {
    playWhenVisible(host);
  }
  return host;
}

/**
 * Fetches the extension's title, description and icon from its set. Null,
 * with a console warning, when there's nothing to show.
 */
async function fetchExtensionInfo(
  { set, id }: WidgetExtension,
  env: { languages: readonly string[]; fetch: typeof fetch }
): Promise<WidgetExtensionInfo | null> {
  let lookup: WidgetExtensionLookup;
  try {
    const response = await env.fetch(set, { credentials: "omit" });
    if (!response.ok) {
      throw new Error(`${response.status} ${response.statusText}`);
    }
    lookup = findWidgetExtension(await response.json(), set, id, env.languages);
  } catch (err) {
    console.warn(
      `Seed Bible widget: couldn't load the extension set at ${set}.`,
      err
    );
    return null;
  }
  if (lookup.kind === "missing") {
    warnAbout(`the extension set at ${set} has no extension '${id}'.`);
    return null;
  }
  if (lookup.kind === "untitled") {
    warnAbout(
      `extension '${id}' has no title and description to show. Its translations need both, in "en" at least.`
    );
    return null;
  }
  return lookup.info;
}

const BIBLE_API = "https://bible.helloao.org/api";
/** The card waits for the book's name, so not for long. */
const BOOK_NAME_TIMEOUT_MS = 3000;

/**
 * The name of the passage's book for the card's title, in the language of
 * its other words. Null when the title doesn't need it, or it can't be found.
 */
async function findBookName(
  { passage, extension, heading, layout }: WidgetConfig,
  { bible, code }: WidgetWords,
  fetchBooks: typeof fetch
): Promise<string | null> {
  if (!passage || extension || heading !== null || layout !== "widget") {
    return null;
  }
  if (code === "en") {
    return ENGLISH_BOOK_NAMES[passage.book] ?? null;
  }
  if (!bible) {
    return null;
  }
  try {
    const response = await fetchBooks(`${BIBLE_API}/${bible}/books.json`, {
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(BOOK_NAME_TIMEOUT_MS),
    });
    const { books } = (await response.json()) as {
      books: { id: string; name: string; commonName?: string }[];
    };
    const book = books.find(({ id }) => id === passage.book);
    // Some Arabic names use letters meant only for old fonts.
    return (book?.commonName || book?.name)?.normalize("NFKC").trim() || null;
  } catch {
    return null;
  }
}

/**
 * Starts the widget for its `<script>` tag: reads its settings, fetches the
 * extension's details if it names one, and shows the widget unless the
 * visitor dismissed the card on this site. Settles with the widget, or null when
 * it isn't shown.
 */
export async function startWidget(
  script: HTMLScriptElement,
  env: {
    doc: Document;
    pageUrl: string;
    languages: readonly string[];
    words: WidgetWordsByLanguage;
    /** The branding the script's address asks for, if it came with it. */
    branding?: WebsiteBranding | null;
    storage: Storage | null;
    fetch: typeof fetch;
  }
): Promise<HTMLElement | null> {
  let config = readWidgetConfig(script, env.pageUrl);
  if (!config || isWidgetDismissed(config, env.storage)) {
    return null;
  }
  const loadingBranding =
    env.branding ??
    (config.branding !== null
      ? fetchBranding(config.branding, env.fetch)
      : null);
  const info = config.extension
    ? await fetchExtensionInfo(config.extension, {
        ...env,
        languages: [...(config.lang ? [config.lang] : []), ...env.languages],
      })
    : null;
  if (config.extension && !info) {
    return null;
  }
  const language = pickWords(env.words, [
    config.lang,
    script.closest<HTMLElement>("[lang]")?.lang,
  ]);
  const [bookName, branding] = await Promise.all([
    findBookName(config, language.words, env.fetch),
    loadingBranding,
  ]);
  if (branding) {
    const { name, logo, colors } = branding;
    config = {
      ...config,
      name: readCustomText("The branding's name", name, MAX_NAME_LENGTH)!,
      logo,
      colors,
    };
  }
  // An async script in <head> can run before there's a <body> to add to.
  if (!env.doc.body) {
    await new Promise<void>((resolve) =>
      env.doc.addEventListener("DOMContentLoaded", () => resolve(), {
        once: true,
      })
    );
  }
  const host = renderWidget(config, info, {
    doc: env.doc,
    script,
    language,
    bookName,
    storage: env.storage,
  });
  // `about:srcdoc` is a preview, like the widget builder's on the docs site.
  if (!env.pageUrl.startsWith("about:")) {
    reportImpression(config, env.fetch);
  }
  return host;
}
