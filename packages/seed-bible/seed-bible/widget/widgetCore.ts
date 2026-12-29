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
  /** Where the prompt goes: a corner of the window, or where the script is. */
  placement: "corner" | "inline";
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
  return {
    extensionSet,
    extensionId,
    state,
    heading: readCustomText("data-heading", data.heading, MAX_HEADING_LENGTH),
    message: readCustomText("data-message", data.message, MAX_MESSAGE_LENGTH),
    placement: data.placement === "inline" ? "inline" : "corner",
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

// One per card, not per extension: closing the inline card leaves the
// corner one. Without the state, so a card a site puts on every page (each
// with its own state) stays closed on all of them.
const dismissedKey = (config: WidgetConfig) =>
  `${DISMISSED_KEY_PREFIX}${config.placement}:${config.extensionSet}#${config.extensionId}`;

/** Whether the visitor closed this card on this site before. */
export function isWidgetDismissed(
  config: WidgetConfig,
  storage: Pick<Storage, "getItem"> | null
): boolean {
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

const WIDGET_CSS = `
:host {
  all: initial;
  --bg: #ffffff;
  --fg: #1a1a1a;
  --muted: #555555;
  --border: #d9d9d9;
  --button-bg: #b4532a;
  --button-fg: #ffffff;
  --focus: #1a73e8;
  color-scheme: light;
}
:host([data-theme="dark"]) {
  --bg: #1f1f1f;
  --fg: #f2f2f2;
  --muted: #bdbdbd;
  --border: #3d3d3d;
  --button-bg: #e07b4c;
  --button-fg: #1a1a1a;
  --focus: #8ab4f8;
  color-scheme: dark;
}
@media (prefers-color-scheme: dark) {
  :host(:not([data-theme="light"])) {
    --bg: #1f1f1f;
    --fg: #f2f2f2;
    --muted: #bdbdbd;
    --border: #3d3d3d;
    --button-bg: #e07b4c;
    --button-fg: #1a1a1a;
    --focus: #8ab4f8;
    color-scheme: dark;
  }
}
.card {
  box-sizing: border-box;
  display: grid;
  grid-template-columns: auto 1fr auto;
  gap: 4px 12px;
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--bg);
  color: var(--fg);
  font: 14px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.18);
}
.icon {
  grid-row: span 3;
  width: 40px;
  height: 40px;
  border-radius: 8px;
  object-fit: cover;
}
.initials {
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--button-bg);
  color: var(--button-fg);
  font-weight: 600;
}
.title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.description {
  grid-column: 2 / 4;
  margin: 0;
  color: var(--muted);
  overflow-wrap: anywhere;
}
.source {
  grid-column: 2 / 4;
  margin: 0;
  color: var(--muted);
  font-size: 12px;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.add {
  grid-column: 2 / 4;
  justify-self: start;
  margin-top: 8px;
  padding: 8px 14px;
  border-radius: 999px;
  background: var(--button-bg);
  color: var(--button-fg);
  font-weight: 600;
  text-decoration: none;
}
.close {
  width: 28px;
  height: 28px;
  margin: -6px -6px 0 0;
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
.add:focus-visible,
.close:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 2px;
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

/**
 * Draws the prompt in a shadow root, so the page's styles can't reach the
 * card and its own can't leak out. Nothing in it takes focus by itself.
 */
export function renderWidget(
  config: WidgetConfig,
  info: WidgetExtensionInfo,
  options: {
    doc: Document;
    /** The `<script>` tag, which an inline prompt goes in front of. */
    script: HTMLScriptElement | null;
    storage: Pick<Storage, "setItem"> | null;
  }
): HTMLElement {
  const { doc } = options;
  const host = doc.createElement("seed-bible-widget");
  pinStyles(host, {
    ...RESET_BOX,
    position: "static",
    display: "block",
    width: "auto",
    "max-width": "360px",
  });
  host.setAttribute("data-seed-bible-widget", "");
  host.setAttribute("data-placement", config.placement);
  if (config.theme) {
    host.setAttribute("data-theme", config.theme);
  }
  const root = host.attachShadow({ mode: "open" });

  const style = doc.createElement("style");
  style.textContent = WIDGET_CSS;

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
    icon = doc.createElement("span");
    icon.className = "initials";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = initialsOf(info.title);
  }
  icon.classList.add("icon");

  const title = doc.createElement("p");
  title.className = "title";
  title.textContent = config.heading ?? info.title;

  const close = doc.createElement("button");
  close.type = "button";
  close.className = "close";
  close.setAttribute("aria-label", "Dismiss");
  close.textContent = "×";
  close.addEventListener("click", () => {
    rememberDismissed(config, options.storage);
    const parent = host.parentElement;
    host.remove();
    if (parent?.localName === "seed-bible-widget-stack" && !parent.firstChild) {
      parent.remove();
    }
  });

  const description = doc.createElement("p");
  description.className = "description";
  description.textContent = config.message ?? info.description;

  // Whatever the site writes, the card still names what would be added.
  let source: HTMLElement | null = null;
  if (config.heading !== null) {
    source = doc.createElement("p");
    source.className = "source";
    source.textContent = info.title;
  }

  const add = doc.createElement("a");
  add.className = "add";
  add.href = buildWidgetLink(config);
  add.target = "_blank";
  add.rel = "noopener noreferrer";
  add.textContent = "Add to Seed Bible";
  add.setAttribute(
    "aria-label",
    `Add ${info.title} to Seed Bible (opens in a new tab)`
  );

  card.append(
    icon,
    title,
    close,
    description,
    ...(source ? [source] : []),
    add
  );
  root.append(style, card);

  const script = options.script;
  if (config.placement === "inline" && script?.parentNode) {
    script.parentNode.insertBefore(host, script);
  } else {
    pinStyles(host, { "pointer-events": "auto" });
    cornerStack(doc).append(host);
  }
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
