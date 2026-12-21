// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  DARK_THEME,
  LIGHT_THEME,
  THEME_PRESET_STYLE_TEXT,
} from "@packages/seed-bible/seed-bible/managers/ThemeManager";
import { stubColorScheme } from "../seed-bible/testUtils/stubColorScheme";

/**
 * The pre-hydration theme script from the real `index.html`, found by the
 * `sb-profile-config-local` read it performs, so this runs exactly what ships.
 */
function readInlineThemeScript(): string {
  const html = readFileSync(resolve(__dirname, "../../../index.html"), "utf8");
  const script = Array.from(
    html.matchAll(/<script>([\s\S]*?)<\/script>/g),
    (match) => match[1]!
  ).find((body) => body.includes("sb-profile-config-local"));
  if (!script) {
    throw new Error("index.html has no inline theme script");
  }
  return script;
}

/** The server-rendered head as the script sees it: Light, whatever the device. */
function installServerRenderedHead(
  presets: Record<string, string> = THEME_PRESET_STYLE_TEXT
): void {
  document.head.innerHTML = [
    `<meta name="theme-color" id="sb-theme-color" content="${LIGHT_THEME.variables.background}" />`,
    `<style id="sb-theme-styles">${THEME_PRESET_STYLE_TEXT.light}</style>`,
    `<script type="application/json" id="sb-theme-presets">${JSON.stringify(
      presets
    )}</script>`,
  ].join("");
}

/**
 * Signs `userId` in the way `LoginManager` leaves storage: a CasualOS V1
 * session key, plus the profile copy it caches for that account.
 */
function signInWithCachedProfile(
  userId: string,
  config: Record<string, unknown>
): void {
  const b64 = (text: string) => btoa(text);
  localStorage.setItem(
    "sessionKey",
    `vSK1.${b64(userId)}.${b64("session")}.${b64("secret")}.${b64(
      String(Date.now() + 86_400_000)
    )}`
  );
  localStorage.setItem(
    `sb-profile-cache-${userId}`,
    JSON.stringify({ name: "Reader", config })
  );
}

function runInlineThemeScript(): void {
  new Function(readInlineThemeScript())();
}

function paintedBackground(): string | null | undefined {
  return document.getElementById("sb-theme-color")?.getAttribute("content");
}

describe("index.html pre-hydration theme script", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
    document.head.innerHTML = "";
    window.history.replaceState({}, "", "/");
  });

  it("paints Dark for a first-time visitor on a dark device, since System is the default", () => {
    installServerRenderedHead();
    stubColorScheme(true);

    runInlineThemeScript();

    expect(document.getElementById("sb-theme-styles")?.textContent).toContain(
      `--sb-background: ${DARK_THEME.variables.background};`
    );
    expect(paintedBackground()).toBe(DARK_THEME.variables.background);
  });

  it("paints Dark for a saved config with no theme on a dark device", () => {
    installServerRenderedHead();
    stubColorScheme(true);
    localStorage.setItem(
      "sb-profile-config-local",
      JSON.stringify({ fontSize: 18 })
    );

    runInlineThemeScript();

    expect(paintedBackground()).toBe(DARK_THEME.variables.background);
  });

  it("keeps Light for a first-time visitor on a light device", () => {
    installServerRenderedHead();
    stubColorScheme(false);

    runInlineThemeScript();

    expect(paintedBackground()).toBe(LIGHT_THEME.variables.background);
  });

  it("paints the embed link's theme instead of the saved one", () => {
    installServerRenderedHead();
    stubColorScheme(false);
    window.history.replaceState({}, "", "/?embed=minimal&app.themeId=dark");
    localStorage.setItem(
      "sb-profile-config-local",
      JSON.stringify({ themeId: "light" })
    );

    runInlineThemeScript();

    expect(paintedBackground()).toBe(DARK_THEME.variables.background);
  });

  it("keeps a saved Light on a dark device", () => {
    installServerRenderedHead();
    stubColorScheme(true);
    localStorage.setItem(
      "sb-profile-config-local",
      JSON.stringify({ themeId: "light" })
    );

    runInlineThemeScript();

    expect(paintedBackground()).toBe(LIGHT_THEME.variables.background);
  });

  it("paints a signed-in account's cached Dark on a light device", () => {
    installServerRenderedHead();
    stubColorScheme(false);
    signInWithCachedProfile("user-1", { themeId: "dark" });

    runInlineThemeScript();

    expect(paintedBackground()).toBe(DARK_THEME.variables.background);
  });

  it("prefers the signed-in account's cached theme over the device's anonymous one", () => {
    installServerRenderedHead();
    stubColorScheme(true);
    signInWithCachedProfile("user-1", { themeId: "light" });
    localStorage.setItem(
      "sb-profile-config-local",
      JSON.stringify({ themeId: "dark" })
    );

    runInlineThemeScript();

    expect(paintedBackground()).toBe(LIGHT_THEME.variables.background);
  });

  it("ignores a cached profile belonging to a different account", () => {
    installServerRenderedHead();
    stubColorScheme(true);
    signInWithCachedProfile("user-1", {});
    localStorage.setItem(
      "sb-profile-cache-user-2",
      JSON.stringify({ name: "Other", config: { themeId: "light" } })
    );

    runInlineThemeScript();

    expect(paintedBackground()).toBe(DARK_THEME.variables.background);
  });

  it("ignores a cached profile the app would reject, so the theme doesn't switch after the app starts", () => {
    installServerRenderedHead();
    stubColorScheme(false);
    signInWithCachedProfile("user-1", { themeId: "dark" });
    localStorage.setItem(
      "sb-profile-cache-user-1",
      JSON.stringify({ config: { themeId: "dark" } })
    );

    runInlineThemeScript();

    expect(paintedBackground()).toBe(LIGHT_THEME.variables.background);
  });

  it("falls back to the device's saved theme when the session key is malformed", () => {
    installServerRenderedHead();
    stubColorScheme(false);
    localStorage.setItem("sessionKey", "vSK1.%%%not-base64%%%.x.y.z");
    localStorage.setItem(
      "sb-profile-config-local",
      JSON.stringify({ themeId: "dark" })
    );

    expect(runInlineThemeScript).not.toThrow();
    expect(paintedBackground()).toBe(DARK_THEME.variables.background);
  });

  it("keeps the server's theme when the saved config is corrupt", () => {
    installServerRenderedHead();
    stubColorScheme(true);
    localStorage.setItem("sb-profile-config-local", "{not json");

    expect(runInlineThemeScript).not.toThrow();
    expect(paintedBackground()).toBe(LIGHT_THEME.variables.background);
  });

  it("falls back to the device scheme on a dark device when a saved theme is no longer in presets", () => {
    installServerRenderedHead({
      light: THEME_PRESET_STYLE_TEXT.light!,
      dark: THEME_PRESET_STYLE_TEXT.dark!,
    });
    stubColorScheme(true);
    localStorage.setItem(
      "sb-profile-config-local",
      JSON.stringify({ themeId: "christmas" })
    );

    runInlineThemeScript();

    expect(document.getElementById("sb-theme-styles")?.textContent).toContain(
      `--sb-background: ${DARK_THEME.variables.background};`
    );
    expect(paintedBackground()).toBe(DARK_THEME.variables.background);
  });

  it("falls back to the device scheme when a signed-in account's cached theme is no longer in presets", () => {
    installServerRenderedHead({
      light: THEME_PRESET_STYLE_TEXT.light!,
      dark: THEME_PRESET_STYLE_TEXT.dark!,
    });
    stubColorScheme(true);
    signInWithCachedProfile("user-1", { themeId: "christmas" });

    runInlineThemeScript();

    expect(paintedBackground()).toBe(DARK_THEME.variables.background);
  });

  it("keeps Light on a light device when a saved theme is no longer in presets", () => {
    installServerRenderedHead({
      light: THEME_PRESET_STYLE_TEXT.light!,
      dark: THEME_PRESET_STYLE_TEXT.dark!,
    });
    stubColorScheme(false);
    localStorage.setItem(
      "sb-profile-config-local",
      JSON.stringify({ themeId: "christmas" })
    );

    runInlineThemeScript();

    expect(paintedBackground()).toBe(LIGHT_THEME.variables.background);
  });

  it("paints the theme a reader had before a seasonal theme that is no longer in presets", () => {
    installServerRenderedHead({
      light: THEME_PRESET_STYLE_TEXT.light!,
      dark: THEME_PRESET_STYLE_TEXT.dark!,
    });
    stubColorScheme(false);
    localStorage.setItem(
      "sb-profile-config-local",
      JSON.stringify({ themeId: "christmas", themeIdBeforeSeasonal: "dark" })
    );

    runInlineThemeScript();

    expect(paintedBackground()).toBe(DARK_THEME.variables.background);
  });

  it("paints a signed-in account's theme from before a removed seasonal theme", () => {
    installServerRenderedHead({
      light: THEME_PRESET_STYLE_TEXT.light!,
      dark: THEME_PRESET_STYLE_TEXT.dark!,
    });
    stubColorScheme(false);
    signInWithCachedProfile("user-1", {
      themeId: "christmas",
      themeIdBeforeSeasonal: "dark",
    });

    runInlineThemeScript();

    expect(paintedBackground()).toBe(DARK_THEME.variables.background);
  });

  it("keeps painting the seasonal theme while it is still in presets", () => {
    installServerRenderedHead();
    stubColorScheme(false);
    localStorage.setItem(
      "sb-profile-config-local",
      JSON.stringify({ themeId: "christmas", themeIdBeforeSeasonal: "dark" })
    );

    runInlineThemeScript();

    expect(document.getElementById("sb-theme-styles")?.textContent).toBe(
      THEME_PRESET_STYLE_TEXT.christmas
    );
  });
});
