/**
 * The "Add to Seed Bible" widget a website puts on its pages to offer its
 * Seed Bible extension (see `docs/website-widget.md`). Built on its own into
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
import { createArrow, createSeedBibleMark } from "./seedBibleMark";

/**
 * What the widget shows. The `widget` ones sit in a corner of the window and
 * can be dismissed; the `inline` ones are part of the page, where the script
 * is.
 * - `widget`: a card about the extension.
 * - `inline`: the "Add to Seed Bible" badge.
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

export interface WidgetConfig {
  /** The extension set's URL, resolved against the page. */
  extensionSet: string;
  /** The id the extension declares in its `extension.json`. */
  extensionId: string;
  /** Launch state for the extension, or null. */
  state: string | null;
  /**
   * The site's own words for this page, shown in place of the extension's
   * title, or null.
   */
  heading: string | null;
  /** The same, in place of the extension's description. */
  message: string | null;
  layout: WidgetLayout;
  /** A fixed theme, or null to follow the visitor's system setting. */
  theme: "light" | "dark" | null;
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

/**
 * Reads the widget's settings from its `<script>` tag's `data-*`
 * attributes. Null, with a console warning, when they can't work.
 */
export function readWidgetConfig(
  script: HTMLScriptElement,
  pageUrl: string
): WidgetConfig | null {
  const data = script.dataset;
  const warn = (message: string) => {
    console.warn(`Seed Bible widget: ${message}`);
    return null;
  };
  if (!data.extensionSet) {
    return warn("data-extension-set is missing.");
  }
  let extensionSet: string;
  try {
    extensionSet = new URL(data.extensionSet, pageUrl).href;
  } catch {
    return warn(`data-extension-set '${data.extensionSet}' isn't a URL.`);
  }
  if (!isExtensionSetUrl(extensionSet)) {
    return warn("data-extension-set must be an https: URL.");
  }
  const extensionId = data.extensionId?.trim();
  if (!extensionId) {
    return warn("data-extension-id is missing.");
  }
  let state = data.state ?? null;
  if (state !== null && state.length > MAX_LAUNCH_STATE_LENGTH) {
    warn(
      `data-state is ${state.length} characters, over the limit of ${MAX_LAUNCH_STATE_LENGTH}, so it's left out.`
    );
    state = null;
  }
  const layout =
    WIDGET_LAYOUTS.find((name) => name === data.layout) ?? "widget";
  if (data.layout && data.layout !== layout) {
    warn(
      `data-layout '${data.layout}' isn't one of ${WIDGET_LAYOUTS.join(", ")}, so it shows the card.`
    );
  }
  if (layout !== "widget" && (data.heading || data.message)) {
    warn(
      'data-heading and data-message only show with data-layout="widget", so they\'re left out.'
    );
  }
  return {
    extensionSet,
    extensionId,
    state,
    heading: readCustomText("data-heading", data.heading, MAX_HEADING_LENGTH),
    message: readCustomText("data-message", data.message, MAX_MESSAGE_LENGTH),
    layout,
    theme: data.theme === "light" || data.theme === "dark" ? data.theme : null,
    appUrl: new URL(".", script.src || pageUrl).href,
  };
}

/**
 * The link that opens Seed Bible, offers to install the extension (or just
 * starts it, if it's installed), and hands it the launch state.
 */
export function buildWidgetLink(config: WidgetConfig): string {
  const url = new URL(config.appUrl);
  url.searchParams.set("extensionSet", config.extensionSet);
  url.searchParams.set(`autoinstall-${config.extensionId}`, "true");
  if (config.state !== null) {
    url.searchParams.set(
      `${LAUNCH_PARAM_PREFIX}${config.extensionId}`,
      config.state
    );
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
const dismissedKey = (config: WidgetConfig) =>
  `${DISMISSED_KEY_PREFIX}${config.extensionSet}#${config.extensionId}`;

/**
 * Whether the visitor closed the card or the corner icon on this site before.
 * Closing either covers both. Inline ones are part of the page, so they can't
 * be closed.
 */
export function isWidgetDismissed(
  config: WidgetConfig,
  storage: Pick<Storage, "getItem"> | null
): boolean {
  if (isInline(config.layout)) {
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
function reportImpression(config: WidgetConfig, send: typeof fetch) {
  if (new URL(config.appUrl).hostname !== "seedbible.org") {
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
        event: "extension_widget_impression",
        distinct_id: crypto.randomUUID(),
        properties: {
          extension_id: config.extensionId,
          extension_set_host: new URL(config.extensionSet).host,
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
  margin: 16px 0 16px 16px;
  border-radius: 9px;
  object-fit: cover;
}
.initials {
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--icon-bg);
  color: var(--fg);
  font-weight: 600;
}
.text {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  margin: 16px 0 16px 12px;
}
.text p {
  margin: 0;
  overflow-wrap: anywhere;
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
  height: 64px;
  padding: 0 20px 0 18px;
  border: 1px solid var(--badge-border);
  border-radius: 10px;
  white-space: nowrap;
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
.arrow {
  flex: none;
  width: 18px;
  height: 18px;
  margin-left: auto;
}
.close {
  grid-column: 3;
  grid-row: 1;
  width: 40px;
  height: 40px;
  margin: 4px 4px 0 0;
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
.corner-icon {
  position: relative;
}
.corner-icon .icon-link {
  width: 56px;
  height: 56px;
  border-radius: 50%;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.18);
}
.corner-icon .close {
  position: absolute;
  top: -8px;
  left: -8px;
  box-sizing: border-box;
  width: 24px;
  height: 24px;
  margin: 0;
  border: 1px solid var(--border);
  background: var(--bg);
  font-size: 16px;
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
    margin: 10px 0 10px 12px;
    border-radius: 8px;
  }
  .text {
    gap: 2px;
    margin: 10px 12px;
  }
  .title,
  .source span {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .title {
    font-size: 14px;
    -webkit-line-clamp: 2;
  }
  .source span {
    -webkit-line-clamp: 1;
  }
  .description,
  .add .long,
  .add .mark,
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

/** The link to Seed Bible, showing its mark. */
function createMarkLink(
  doc: Document,
  className: "badge" | "add" | "icon-link",
  config: WidgetConfig,
  info: WidgetExtensionInfo
): HTMLAnchorElement {
  const add = doc.createElement("a");
  add.className = className;
  add.href = buildWidgetLink(config);
  add.target = "_blank";
  add.rel = "noopener noreferrer";
  add.setAttribute(
    "aria-label",
    `Add ${info.title} to Seed Bible (opens in a new tab)`
  );
  add.append(createSeedBibleMark(doc));
  return add;
}

/** The link with its words: "Add to" over "Seed Bible", beside the mark. */
function createAddLink(
  doc: Document,
  className: "badge" | "add",
  config: WidgetConfig,
  info: WidgetExtensionInfo
): HTMLAnchorElement {
  const add = createMarkLink(doc, className, config, info);
  const long = doc.createElement("span");
  long.className = "long";
  long.append(
    textElement(doc, "span", "verb", "Add to"),
    " ",
    textElement(doc, "span", "name", "Seed Bible")
  );
  add.append(long);
  return add;
}

/** Only the mark, with a tooltip saying what it does. */
function createIconLink(
  doc: Document,
  config: WidgetConfig,
  info: WidgetExtensionInfo
): HTMLAnchorElement {
  const link = createMarkLink(doc, "icon-link", config, info);
  link.title = `Add ${info.title} to Seed Bible`;
  return link;
}

function createCloseButton(
  doc: Document,
  onDismiss: () => void
): HTMLButtonElement {
  const close = doc.createElement("button");
  close.type = "button";
  close.className = "close";
  close.setAttribute("aria-label", "Dismiss");
  close.textContent = "×";
  close.addEventListener("click", onDismiss);
  return close;
}

/** The icon in a corner of the window, with a small dismiss button on it. */
function createCornerIcon(
  doc: Document,
  config: WidgetConfig,
  info: WidgetExtensionInfo,
  onDismiss: () => void
): HTMLElement {
  const wrapper = doc.createElement("div");
  wrapper.className = "corner-icon";
  wrapper.append(
    createIconLink(doc, config, info),
    createCloseButton(doc, onDismiss)
  );
  return wrapper;
}

/**
 * The card: the badge along its bottom edge, or on a narrow screen a slim
 * bar with a short "Add" button. One set of elements for both, so it follows
 * the window's width without any script.
 */
function createCard(
  doc: Document,
  config: WidgetConfig,
  info: WidgetExtensionInfo,
  onDismiss: () => void
): HTMLElement {
  const card = doc.createElement("aside");
  card.className = "card";
  card.setAttribute("aria-label", `Add ${info.title} to Seed Bible`);

  let icon: HTMLElement;
  if (info.icon) {
    const img = doc.createElement("img");
    img.src = info.icon;
    img.alt = "";
    img.referrerPolicy = "no-referrer";
    icon = img;
  } else {
    icon = textElement(doc, "span", "initials", initialsOf(info.title));
    icon.setAttribute("aria-hidden", "true");
  }
  icon.classList.add("icon");

  // Whatever the site writes, the card still names what would be added.
  const hasHeading = config.heading !== null;
  const byline = doc.createElement("p");
  byline.className = hasHeading ? "source" : "brand";
  byline.append(
    createSeedBibleMark(doc),
    textElement(doc, "span", "byline", hasHeading ? info.title : "Seed Bible")
  );

  const text = doc.createElement("div");
  text.className = "text";
  text.append(
    textElement(doc, "p", "title", config.heading ?? info.title),
    textElement(doc, "p", "description", config.message ?? info.description),
    byline
  );

  const add = createAddLink(doc, "add", config, info);
  add.append(textElement(doc, "span", "short", "Add"), createArrow(doc));

  card.append(icon, text, add, createCloseButton(doc, onDismiss));
  return card;
}

/**
 * Draws the chosen layout in a shadow root, so the page's styles can't
 * reach it and its own can't leak out. Nothing in it takes focus by itself.
 */
export function renderWidget(
  config: WidgetConfig,
  info: WidgetExtensionInfo,
  options: {
    doc: Document;
    /** The `<script>` tag, which an inline layout goes in front of. */
    script: HTMLScriptElement;
    storage: Pick<Storage, "setItem"> | null;
  }
): HTMLElement {
  const { doc, script } = options;
  const inline = isInline(config.layout);
  const host = doc.createElement("seed-bible-widget");
  pinStyles(host, {
    ...RESET_BOX,
    position: "static",
    // An inline one sits in the page's text like an image would, so the page can
    // center it.
    display: inline ? "inline-block" : "block",
    width: "auto",
    "max-width": inline ? "none" : "360px",
  });
  host.setAttribute("data-seed-bible-widget", "");
  host.setAttribute("data-layout", config.layout);
  if (config.theme) {
    host.setAttribute("data-theme", config.theme);
  }

  const style = doc.createElement("style");
  style.textContent = WIDGET_CSS;
  const root = host.attachShadow({ mode: "open" });

  if (inline) {
    root.append(
      style,
      config.layout === "icon-inline"
        ? createIconLink(doc, config, info)
        : createAddLink(doc, "badge", config, info)
    );
    script.before(host);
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
  root.append(
    style,
    iconOnly
      ? createCornerIcon(doc, config, info, dismiss)
      : createCard(doc, config, info, dismiss)
  );
  pinStyles(host, {
    "pointer-events": "auto",
    "align-self": iconOnly ? "flex-end" : "stretch",
  });
  cornerStack(doc).append(host);
  return host;
}

/**
 * Starts the widget for its `<script>` tag: reads its settings, fetches the
 * extension's details, and shows the prompt unless the visitor dismissed it
 * on this site. Settles with the prompt, or null when it isn't shown.
 */
export async function startWidget(
  script: HTMLScriptElement,
  env: {
    doc: Document;
    pageUrl: string;
    languages: readonly string[];
    storage: Storage | null;
    fetch: typeof fetch;
  }
): Promise<HTMLElement | null> {
  const config = readWidgetConfig(script, env.pageUrl);
  if (!config || isWidgetDismissed(config, env.storage)) {
    return null;
  }
  let lookup: WidgetExtensionLookup;
  try {
    const response = await env.fetch(config.extensionSet, {
      credentials: "omit",
    });
    if (!response.ok) {
      throw new Error(`${response.status} ${response.statusText}`);
    }
    lookup = findWidgetExtension(
      await response.json(),
      config.extensionSet,
      config.extensionId,
      env.languages
    );
  } catch (err) {
    console.warn(
      `Seed Bible widget: couldn't load the extension set at ${config.extensionSet}.`,
      err
    );
    return null;
  }
  if (lookup.kind === "missing") {
    console.warn(
      `Seed Bible widget: the extension set at ${config.extensionSet} has no extension '${config.extensionId}'.`
    );
    return null;
  }
  if (lookup.kind === "untitled") {
    console.warn(
      `Seed Bible widget: extension '${config.extensionId}' has no title and description to show. Its translations need both, in "en" at least.`
    );
    return null;
  }
  // An async script in <head> can run before there's a <body> to add to.
  if (!env.doc.body) {
    await new Promise<void>((resolve) =>
      env.doc.addEventListener("DOMContentLoaded", () => resolve(), {
        once: true,
      })
    );
  }
  const host = renderWidget(config, lookup.info, {
    doc: env.doc,
    script,
    storage: env.storage,
  });
  reportImpression(config, env.fetch);
  return host;
}
