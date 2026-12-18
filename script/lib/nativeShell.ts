/**
 * Turns the SSR template `index.html` into a static page the native (Capacitor)
 * apps can load straight from disk.
 *
 * On the web, the host server fills every `<!-- PLACEHOLDER -->` in the
 * template per request (see `standalone/entry-ssr.tsx`). Inside the native apps
 * there is no server, so the bundled page is the only page — this fills those
 * same placeholders once, at build time, with the values a fresh install
 * should start from. The client then renders from scratch rather than
 * hydrating, the same path it takes when an SSR document can't be trusted.
 */

export interface NativeShellValues {
  /** Composed CSS for the theme the page paints with before the app loads. */
  themeStyleText: string;
  /** The built-in theme presets, keyed by theme id (see `THEME_PRESET_STYLE_TEXT`). */
  themePresetStyleText: Record<string, string>;
  /** The public website, for links shared from the app (see `AppConfig.publicOrigin`). */
  publicOrigin: string;
}

/** Same escaping `entry-ssr.tsx` applies to JSON spliced into a `<script>`. */
const escapeForScript = (json: string): string => json.replace(/</g, "\\u003c");

/**
 * Matches a server placeholder: `<!-- NAME -->`, upper case and underscores.
 * Ordinary HTML comments in the template are prose, so they never match.
 */
const PLACEHOLDER_RE = /<!--\s*([A-Z][A-Z0-9_]*)\s*-->/g;

export function fillNativeShellPlaceholders(
  html: string,
  values: NativeShellValues
): string {
  const substitutions: Record<string, string> = {
    HTML_LANG: "en",
    // Left empty so the inline script in `index.html` picks the layout from
    // the device itself before the first paint; one fixed answer would give
    // a tablet the phone styles until the app loads.
    HTML_LAYOUT: "",
    META: "",
    THEME_STYLE_TAG: values.themeStyleText,
    THEME_PRESETS_JSON: escapeForScript(
      JSON.stringify(values.themePresetStyleText)
    ),
    CONFIG_JSON: escapeForScript(
      JSON.stringify({
        // Never used for the layout: with no server markup on the page, the
        // app measures the real window from the start (`measureViewport`).
        renderedAsMobile: true,
        publicOrigin: values.publicOrigin,
      })
    ),
    SEED_JSON: "{}",
    CUSTOMIZATION_JSON: "null",
    PLAYLIST_PAGE_JSON: "null",
    READING_PLAN_PAGE_JSON: "null",
    FRIEND_LINK_JSON: "null",
    SHOWCASE_JSON: "null",
    APP_HTML: "",
  };
  return html.replace(
    PLACEHOLDER_RE,
    (match, name: string) => substitutions[name] ?? match
  );
}

/** The app-only entry point: Capacitor and link handling (`standalone/native.ts`). */
export const NATIVE_ENTRY_SRC = "/standalone/native.ts";

/** Adds the app-only entry point after the app's own, at the end of `<body>`. */
export function addNativeEntry(html: string): string {
  const tag = `<script type="module" src="${NATIVE_ENTRY_SRC}"></script>`;
  if (!html.includes("</body>")) {
    throw new Error("index.html has no </body> to add the native entry to.");
  }
  return html.replace(
    "</body>",
    `  ${tag}
  </body>`
  );
}

/** Names of any server placeholders still left in `html`. */
export function findUnfilledPlaceholders(html: string): string[] {
  return [...html.matchAll(PLACEHOLDER_RE)].map(
    ([match, name]) => name ?? match
  );
}
