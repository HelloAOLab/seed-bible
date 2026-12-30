// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { STATIC_FONT_STYLESHEETS } from "@packages/seed-bible/seed-bible/app/fontStylesheets";
import {
  FALLBACK_FACES,
  withMetricFallback,
} from "@packages/seed-bible/seed-bible/app/fontFallbacks";
import { CUSTOMIZATION_FONT_PRESETS } from "@packages/seed-bible/seed-bible/managers/CustomizationsManager";
import {
  MAX_LOCAL_CONFIG_JSON_LENGTH,
  MAX_LOCAL_CONFIG_KEYS,
} from "@packages/seed-bible/seed-bible/managers/LoginManager";
import {
  DEFAULT_SCRIPTURE_WIDTH,
  DEFAULT_VERSE_LINE_HEIGHT,
  MAX_SCRIPTURE_WIDTH,
  MIN_SCRIPTURE_WIDTH,
  READER_SETTINGS_MIRROR_KEY,
  UI_SIZE_SCALE_MAP,
} from "@packages/seed-bible/seed-bible/managers/SettingsManager";
import { EARLY_TODAY_ATTR } from "@packages/seed-bible/seed-bible/components/TodayPane/TodayPane";
import { EARLY_PLAYLIST_ATTR } from "@packages/seed-bible/seed-bible/components/PlaylistPagePane/PlaylistPagePane";
import { LAYOUT_ATTRIBUTE } from "@packages/seed-bible/seed-bible/app/layoutAttribute";
import {
  isMobileViewport,
  MOBILE_BREAKPOINT,
  readViewport,
} from "@packages/seed-bible/seed-bible/app/viewport";
import {
  restoreViewport,
  SIDEWAYS_PHONE,
  SIDEWAYS_TABLET,
  stubViewport,
  type StubbedDevice,
} from "../seed-bible/testUtils/stubViewport";
import {
  DARK_THEME,
  generateThemeCssVariables,
  LIGHT_THEME,
} from "@packages/seed-bible/seed-bible/managers/ThemeManager";

const root = resolve(__dirname, "../../..");
const indexHtml = readFileSync(resolve(root, "index.html"), "utf8");
const baseCss = readFileSync(
  resolve(root, "packages/seed-bible/seed-bible/app/styles/base.inline.css"),
  "utf8"
);
const readerCss = readFileSync(
  resolve(
    root,
    "packages/seed-bible/seed-bible/components/BibleReader/BibleReader.inline.css"
  ),
  "utf8"
);

function earlyConfigScript(): string {
  const script = Array.from(
    indexHtml.matchAll(/<script>([\s\S]*?)<\/script>/g),
    (match) => match[1]!
  ).find((body) => body.includes("--sb-early-font-size"));
  if (!script) throw new Error("index.html has no early-config script");
  return script;
}

function runEarlyConfig(config: unknown, search = ""): HTMLElement {
  window.history.replaceState({}, "", `/${search}`);
  localStorage.setItem(
    "sb-profile-config-local",
    typeof config === "string" ? config : JSON.stringify(config)
  );
  new Function(earlyConfigScript())();
  return document.documentElement;
}

describe("index.html early reader config script", () => {
  afterEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute("style");
    document.documentElement.removeAttribute("data-sb-early-config");
    window.history.replaceState({}, "", "/");
  });

  it("applies the saved UI size, font size, width and line height before the app loads", () => {
    const html = runEarlyConfig({
      uiSize: "L",
      fontSize: "XL",
      scriptureWidth: 80,
      textConfig: { verse: { lineHeight: 2.1 } },
    });

    expect(html.style.getPropertyValue("--sb-ui-scale")).toBe("1.15");
    expect(html.style.getPropertyValue("--sb-early-font-size")).toBe("20px");
    expect(html.style.getPropertyValue("--sb-scripture-width")).toBe("80ch");
    expect(html.style.getPropertyValue("--text-verse-line-height")).toBe("2.1");
    expect(html.hasAttribute("data-sb-early-config")).toBe(true);
  });

  it("reads a text config that was stored as a JSON string", () => {
    const html = runEarlyConfig({
      fontSize: "S",
      textConfig: JSON.stringify({ verse: { lineHeight: 1.4 } }),
    });

    expect(html.style.getPropertyValue("--text-verse-line-height")).toBe("1.4");
  });

  it("prefers the line height saved under its own key over an older text config", () => {
    const html = runEarlyConfig({
      verseLineHeight: 2.4,
      textConfig: { verse: { lineHeight: 1.4 } },
    });

    expect(html.style.getPropertyValue("--text-verse-line-height")).toBe("2.4");
  });

  it("ignores values the settings parser would reject", () => {
    const html = runEarlyConfig({
      uiSize: "HUGE",
      fontSize: "gigantic",
      scriptureWidth: 5000,
      textConfig: { verse: { lineHeight: "tall" } },
    });

    expect(html.getAttribute("style")).toBeNull();
    expect(html.hasAttribute("data-sb-early-config")).toBe(false);
  });

  it("does nothing for corrupt storage", () => {
    const html = runEarlyConfig("{not json");

    expect(html.getAttribute("style")).toBeNull();
    expect(html.hasAttribute("data-sb-early-config")).toBe(false);
  });

  it("does nothing when nothing is saved", () => {
    window.history.replaceState({}, "", "/");
    new Function(earlyConfigScript())();

    expect(document.documentElement.hasAttribute("data-sb-early-config")).toBe(
      false
    );
  });

  it("steps aside for a link that sets its own app settings", () => {
    const html = runEarlyConfig({ fontSize: "XL" }, "?app.fontSize=S");

    expect(html.hasAttribute("data-sb-early-config")).toBe(false);
    expect(html.style.getPropertyValue("--sb-early-font-size")).toBe("");
  });
});

describe("index.html early config script: what gets marked as applied", () => {
  afterEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute("style");
    document.documentElement.removeAttribute("data-sb-early-config");
    window.history.replaceState({}, "", "/");
  });

  it("marks the page when only the scripture width was saved", () => {
    const html = runEarlyConfig({ scriptureWidth: 90 });

    expect(html.style.getPropertyValue("--sb-scripture-width")).toBe("90ch");
    expect(html.hasAttribute("data-sb-early-config")).toBe(true);
  });

  it("marks the page when only the UI size was saved", () => {
    const html = runEarlyConfig({ uiSize: "XL" });

    expect(html.style.getPropertyValue("--sb-ui-scale")).toBe("1.3");
    expect(html.hasAttribute("data-sb-early-config")).toBe(true);
  });

  it("keeps earlier values, and the mark, when the text config is corrupt", () => {
    const html = runEarlyConfig({
      uiSize: "L",
      scriptureWidth: 70,
      textConfig: "{not json",
    });

    expect(html.style.getPropertyValue("--sb-ui-scale")).toBe("1.15");
    expect(html.style.getPropertyValue("--sb-scripture-width")).toBe("70ch");
    expect(html.hasAttribute("data-sb-early-config")).toBe(true);
  });
});

describe("index.html early config script: signed-in readers", () => {
  afterEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute("style");
    document.documentElement.removeAttribute("data-sb-early-config");
  });

  it("paints from the settings copy even though the local config is empty", () => {
    localStorage.setItem("sb-profile-config-local", "{}");
    localStorage.setItem(
      READER_SETTINGS_MIRROR_KEY,
      JSON.stringify({
        uiSize: "L",
        fontSize: "XXL",
        scriptureWidth: 100,
        verseLineHeight: 2,
      })
    );
    new Function(earlyConfigScript())();

    const style = document.documentElement.style;
    expect(style.getPropertyValue("--sb-ui-scale")).toBe("1.15");
    expect(style.getPropertyValue("--sb-early-font-size")).toBe("22px");
    expect(style.getPropertyValue("--sb-scripture-width")).toBe("100ch");
    expect(style.getPropertyValue("--text-verse-line-height")).toBe("2");
  });

  it("prefers the settings copy over the anonymous local config", () => {
    localStorage.setItem(
      "sb-profile-config-local",
      JSON.stringify({ uiSize: "S" })
    );
    localStorage.setItem(
      READER_SETTINGS_MIRROR_KEY,
      JSON.stringify({ uiSize: "XL" })
    );
    new Function(earlyConfigScript())();

    expect(
      document.documentElement.style.getPropertyValue("--sb-ui-scale")
    ).toBe("1.3");
  });
});

describe("index.html early config script: signed-in reader's cached profile", () => {
  afterEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute("style");
    document.documentElement.removeAttribute("data-sb-early-config");
  });

  it("paints from the cached profile when the settings copy does not exist yet", () => {
    localStorage.setItem(
      "sb-profile-cache-user-1",
      JSON.stringify({
        name: "Test",
        config: { scriptureWidth: 40, uiSize: "L", fontSize: "XL" },
      })
    );
    new Function(earlyConfigScript())();

    const html = document.documentElement;
    expect(html.style.getPropertyValue("--sb-scripture-width")).toBe("40ch");
    expect(html.style.getPropertyValue("--sb-ui-scale")).toBe("1.15");
    expect(html.hasAttribute("data-sb-early-config")).toBe(true);
  });

  it("prefers the cached profile over the anonymous local config", () => {
    localStorage.setItem(
      "sb-profile-config-local",
      JSON.stringify({ scriptureWidth: 100 })
    );
    localStorage.setItem(
      "sb-profile-cache-user-1",
      JSON.stringify({ name: "Test", config: { scriptureWidth: 40 } })
    );
    new Function(earlyConfigScript())();

    expect(
      document.documentElement.style.getPropertyValue("--sb-scripture-width")
    ).toBe("40ch");
  });

  it("skips a cached profile that has no config and falls back to the local config", () => {
    localStorage.setItem(
      "sb-profile-cache-user-1",
      JSON.stringify({ name: "T" })
    );
    localStorage.setItem(
      "sb-profile-config-local",
      JSON.stringify({ scriptureWidth: 50 })
    );
    new Function(earlyConfigScript())();

    expect(
      document.documentElement.style.getPropertyValue("--sb-scripture-width")
    ).toBe("50ch");
  });
});

describe("index.html early config script: limits and tables", () => {
  afterEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute("style");
    document.documentElement.removeAttribute("data-sb-early-config");
  });

  it("uses the same size and key limits as LoginManager's local config read", () => {
    const script = earlyConfigScript();

    expect(script).toContain(
      `"sb-profile-config-local", ${MAX_LOCAL_CONFIG_JSON_LENGTH}`
    );
    expect(script).toContain(
      `Object.keys(legacy).length > ${MAX_LOCAL_CONFIG_KEYS}`
    );
  });

  it("ignores a local config the app itself would treat as corrupt", () => {
    const tooManyKeys: Record<string, unknown> = { uiSize: "XL" };
    for (let i = 0; i <= MAX_LOCAL_CONFIG_KEYS; i++) tooManyKeys[`k${i}`] = i;
    const html = runEarlyConfig(tooManyKeys);
    expect(html.hasAttribute("data-sb-early-config")).toBe(false);
    expect(html.getAttribute("style")).toBeNull();

    const tooLong = {
      uiSize: "XL",
      pad: "x".repeat(MAX_LOCAL_CONFIG_JSON_LENGTH),
    };
    expect(runEarlyConfig(tooLong).getAttribute("style")).toBeNull();
  });

  it("uses the same tables and width range as the settings and styles", () => {
    const script = earlyConfigScript();
    const table = (name: string) =>
      new Function(
        `return ${new RegExp(`var ${name} = (\\{[^}]*\\});`).exec(script)![1]}`
      )();

    expect(table("uiScales")).toEqual(UI_SIZE_SCALE_MAP);

    const cssSizes: Record<string, number> = {};
    for (const m of baseCss.matchAll(
      /\.sb-reader-font-size-(\w+)\s*{\s*font-size:\s*(\d+)px/g
    )) {
      cssSizes[m[1]!.toUpperCase()] = Number(m[2]);
    }
    expect(table("fontSizes")).toEqual(cssSizes);

    expect(script).toContain(`width >= ${MIN_SCRIPTURE_WIDTH}`);
    expect(script).toContain(`width <= ${MAX_SCRIPTURE_WIDTH}`);
  });
});

describe("index.html early config script: scripture font", () => {
  const FONT_OVERRIDE_VAR = "--sb-scripture-font-override";

  const runWithSavedCopy = (copy: unknown): HTMLElement => {
    localStorage.setItem(READER_SETTINGS_MIRROR_KEY, JSON.stringify(copy));
    new Function(earlyConfigScript())();
    return document.documentElement;
  };

  afterEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute("style");
    document.documentElement.removeAttribute("data-sb-early-config");
    window.history.replaceState({}, "", "/");
  });

  it.each(CUSTOMIZATION_FONT_PRESETS.map((preset) => [preset.name, preset]))(
    "paints the saved %s font the same way the app will",
    (_name, preset) => {
      const html = runWithSavedCopy({ fontOverride: preset.value });

      expect(html.style.getPropertyValue(FONT_OVERRIDE_VAR)).toBe(
        withMetricFallback(preset.value)
      );
      expect(html.hasAttribute("data-sb-early-config")).toBe(true);
    }
  );

  it("paints the font a signed-out reader saved in the local config", () => {
    const html = runEarlyConfig({ fontOverride: "Roboto, sans-serif" });

    expect(html.style.getPropertyValue(FONT_OVERRIDE_VAR)).toBe(
      "Roboto, sans-serif"
    );
  });

  it("leaves the theme's fonts alone when Default was chosen", () => {
    const html = runEarlyConfig({ fontOverride: "default" });

    expect(html.style.getPropertyValue(FONT_OVERRIDE_VAR)).toBe("");
    expect(html.hasAttribute("data-sb-early-config")).toBe(false);
  });

  it("never writes a stored value that isn't one of the font choices", () => {
    const html = runWithSavedCopy({
      fontOverride: "x; } body { display: none",
    });

    expect(html.style.getPropertyValue(FONT_OVERRIDE_VAR)).toBe("");
    expect(html.hasAttribute("data-sb-early-config")).toBe(false);
  });
});

describe("index.html layout fallback script", () => {
  function layoutFallbackScript(): string {
    const script = Array.from(
      indexHtml.matchAll(/<script>([\s\S]*?)<\/script>/g),
      (match) => match[1]!
    ).find((body) => body.includes(LAYOUT_ATTRIBUTE));
    if (!script) throw new Error("index.html has no layout fallback script");
    return script;
  }

  /** Loads a page whose `<html>` came with `layout` on `device`, and runs the script. */
  function runLayoutFallback(
    layout: string,
    device: StubbedDevice
  ): string | null {
    document.documentElement.setAttribute(LAYOUT_ATTRIBUTE, layout);
    stubViewport(device);
    new Function(layoutFallbackScript())();
    return document.documentElement.getAttribute(LAYOUT_ATTRIBUTE);
  }

  const desktopWindow = (width: number): StubbedDevice => ({
    width,
    height: 800,
    screen: { width: 1920, height: 1080 },
  });

  afterEach(() => {
    document.documentElement.removeAttribute(LAYOUT_ATTRIBUTE);
    restoreViewport();
    vi.unstubAllGlobals();
  });

  // A branch preview rendered by an older build, or the unrendered page sent
  // when rendering fails, leaves the server's placeholder in the attribute.
  it("picks the phone layout from the window width when the server didn't fill it in", () => {
    expect(
      runLayoutFallback(
        "<!-- HTML_LAYOUT -->",
        desktopWindow(MOBILE_BREAKPOINT)
      )
    ).toBe("mobile");
  });

  it("picks the desktop layout just above the phone breakpoint", () => {
    expect(
      runLayoutFallback(
        "<!-- HTML_LAYOUT -->",
        desktopWindow(MOBILE_BREAKPOINT + 1)
      )
    ).toBe("desktop");
  });

  it("picks the phone layout for a phone held sideways", () => {
    expect(runLayoutFallback("<!-- HTML_LAYOUT -->", SIDEWAYS_PHONE)).toBe(
      "mobile"
    );
  });

  // The server's answer matches the markup it rendered, so the first paint
  // keeps it even when the window disagrees; the app corrects it after mount.
  it("keeps the layout the server wrote, whatever the window", () => {
    expect(runLayoutFallback("desktop", desktopWindow(400))).toBe("desktop");
    restoreViewport();
    expect(runLayoutFallback("mobile", desktopWindow(1200))).toBe("mobile");
  });

  // The script can't import the app's code, so it repeats the rule.
  it("agrees with the app's own rule on every kind of device", () => {
    const devices: StubbedDevice[] = [
      SIDEWAYS_PHONE,
      { ...SIDEWAYS_PHONE, pointer: "fine" },
      { ...SIDEWAYS_PHONE, screen: { width: 0, height: 0 } },
      {
        width: 390,
        height: 844,
        screen: { width: 390, height: 844 },
        pointer: "coarse",
      },
      SIDEWAYS_TABLET,
      {
        width: 820,
        height: 1180,
        screen: { width: 820, height: 1180 },
        pointer: "coarse",
      },
      desktopWindow(400),
      desktopWindow(1280),
      {
        width: 1280,
        height: 800,
        screen: { width: 1280, height: 800 },
        pointer: "coarse",
      },
    ];
    for (const device of devices) {
      const script = runLayoutFallback("<!-- HTML_LAYOUT -->", device);
      const app = isMobileViewport(readViewport()) ? "mobile" : "desktop";
      expect({ device, layout: script }).toEqual({ device, layout: app });
      restoreViewport();
    }
  });
});

describe("index.html early taps script", () => {
  const sessionKey = `vSK1.${btoa("user-1")}.secret`;
  const playlistPath = "/en/playlist/owner.playlist_1/psalms";
  let stop = new AbortController();

  /** Whether the browser would follow the link in `html` when it's clicked. */
  function follows(html: string, init: MouseEventInit = {}): boolean {
    document.body.innerHTML = html;
    const event = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      ...init,
    });
    // jsdom can't navigate, so stop it after the page's own listeners ran.
    let followed = false;
    document.body.addEventListener(
      "click",
      (e) => {
        followed = !e.defaultPrevented;
        e.preventDefault();
      },
      { once: true }
    );
    document.body.querySelector("span")!.dispatchEvent(event);
    return followed;
  }

  function load(path: string) {
    window.history.replaceState({}, "", path);
    const script = Array.from(
      indexHtml.matchAll(/<script>([\s\S]*?)<\/script>/g),
      (match) => match[1]!
    ).find((body) => body.includes(EARLY_PLAYLIST_ATTR));
    if (!script) throw new Error("index.html has no early taps script");
    const add = document.addEventListener.bind(document);
    vi.spyOn(document, "addEventListener").mockImplementation(
      (type: string, listener: EventListenerOrEventListenerObject) =>
        add(type, listener, { capture: true, signal: stop.signal })
    );
    new Function(script)();
    vi.mocked(document.addEventListener).mockRestore();
  }

  afterEach(() => {
    stop.abort();
    stop = new AbortController();
    localStorage.clear();
    document.body.innerHTML = "";
    document.documentElement.removeAttribute(EARLY_PLAYLIST_ATTR);
    window.history.replaceState({}, "", "/");
  });

  const start = `<a class="sb-playlist-page-start" href="${playlistPath}/1"><span>Start</span></a>`;
  const tab = (active: boolean) =>
    `<a class="${active ? "sb-reader-toolbar-mobile-tab-button-active" : ""}" href="/en/today"><span>Today</span></a>`;

  it("lets a guest start a playlist", () => {
    load(playlistPath);
    expect(follows(start)).toBe(true);
  });

  it("holds Start Reading for a signed-in reader until the app takes the mark off", () => {
    localStorage.setItem("sessionKey", sessionKey);
    load(playlistPath);
    expect(follows(start)).toBe(false);
    expect(follows(start, { ctrlKey: true })).toBe(false);

    document.documentElement.removeAttribute(EARLY_PLAYLIST_ATTR);
    expect(follows(start)).toBe(true);
  });

  it("doesn't start the page over for the tab already showing", () => {
    load("/en/today");
    expect(follows(tab(true))).toBe(false);
    expect(follows(tab(true), { metaKey: true })).toBe(true);
    expect(follows(tab(false))).toBe(true);
  });
});

describe("index.html early Today script", () => {
  const userId = "user-1";
  const sessionKey = `vSK1.${btoa(userId)}.secret`;

  function runEarlyToday(
    path: string,
    storage: Record<string, string> = {}
  ): string | null {
    window.history.replaceState({}, "", path);
    for (const [key, value] of Object.entries(storage)) {
      localStorage.setItem(key, value);
    }
    const script = Array.from(
      indexHtml.matchAll(/<script>([\s\S]*?)<\/script>/g),
      (match) => match[1]!
    ).find((body) => body.includes(EARLY_TODAY_ATTR));
    if (!script) throw new Error("index.html has no early Today script");
    new Function(script)();
    return document.documentElement.getAttribute(EARLY_TODAY_ATTR);
  }

  afterEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute(EARLY_TODAY_ATTR);
    window.history.replaceState({}, "", "/");
  });

  it("leaves a guest the Welcome screen the server drew", () => {
    expect(runEarlyToday("/en/today")).toBeNull();
  });

  it("marks a signed-in reader who has reading to resume", () => {
    expect(
      runEarlyToday("/en/today", {
        sessionKey,
        [`sb-today-history-${userId}`]: "ready",
      })
    ).toBe("ready");
  });

  it("keeps Welcome for a signed-in reader who has read nothing yet", () => {
    expect(
      runEarlyToday("/en/today", {
        sessionKey,
        [`sb-today-history-${userId}`]: "empty",
      })
    ).toBe("signed-in");
  });

  it("ignores another account's history", () => {
    expect(
      runEarlyToday("/en/today", {
        sessionKey,
        "sb-today-history-user-2": "ready",
      })
    ).toBe("signed-in");
  });

  it("does nothing on a chapter page", () => {
    expect(runEarlyToday("/en/AAB/john/3", { sessionKey })).toBeNull();
  });

  it.each(["garbage", "vSK1.%%%.secret", "vSK1."])(
    "leaves the page alone for an unreadable session key (%s)",
    (key) => {
      expect(runEarlyToday("/en/today", { sessionKey: key })).toBeNull();
    }
  );
});

describe("index.html icon reveal", () => {
  function iconReadyHandler(fonts: unknown) {
    document.documentElement.className = "sb-icons-pending";
    Object.defineProperty(document, "fonts", {
      value: fonts,
      configurable: true,
    });
    const script = Array.from(
      indexHtml.matchAll(/<script>([\s\S]*?)<\/script>/g),
      (match) => match[1]!
    ).find((body) => body.includes("__sbIconsStylesheetReady"))!;
    new Function(script)();
    return (window as unknown as { __sbIconsStylesheetReady: () => void })
      .__sbIconsStylesheetReady;
  }

  afterEach(() => {
    vi.useRealTimers();
    delete (document as unknown as { fonts?: unknown }).fonts;
    document.documentElement.className = "";
  });

  it("keeps icons hidden until a font face has actually loaded", async () => {
    vi.useFakeTimers();
    const load = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValue([{}]);
    const ready = iconReadyHandler({ load });

    ready();
    await vi.advanceTimersByTimeAsync(0);
    expect(
      document.documentElement.classList.contains("sb-icons-pending")
    ).toBe(true);

    await vi.advanceTimersByTimeAsync(250);
    expect(load).toHaveBeenCalledTimes(3);
    expect(
      document.documentElement.classList.contains("sb-icons-pending")
    ).toBe(false);
  });

  // The names used to be spelled out over the page after four seconds, which a
  // slow connection takes longer than.
  it("never spells the icon names out while the font is still on its way", async () => {
    vi.useFakeTimers();
    const ready = iconReadyHandler({ load: () => new Promise(() => {}) });

    ready();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(
      document.documentElement.classList.contains("sb-icons-pending")
    ).toBe(true);
  });

  it("reveals icons anyway when the font API is missing", () => {
    vi.useFakeTimers();
    const ready = iconReadyHandler(undefined);

    ready();

    expect(
      document.documentElement.classList.contains("sb-icons-pending")
    ).toBe(false);
  });
});

describe("index.html font loading", () => {
  const linkedHrefs = Array.from(
    indexHtml.matchAll(
      /<link\b[^>]*\bhref="(https:\/\/fonts\.googleapis[^"]+)"/g
    ),
    (match) => match[1]!
  );

  it("links every stylesheet the app and extension frames share", () => {
    for (const href of STATIC_FONT_STYLESHEETS) {
      expect(linkedHrefs).toContain(href);
    }
  });

  it("only loads the preset fonts outside the first paint on demand", () => {
    const firstPaint = STATIC_FONT_STYLESHEETS[0];

    expect(firstPaint).toContain("Newsreader");
    expect(firstPaint).toContain("Plus+Jakarta+Sans");
    expect(firstPaint).not.toContain("Roboto");
    expect(firstPaint).toContain("display=swap");
  });

  it("preloads only the reading font's latin file, as a CORS font fetch", () => {
    const preloads = Array.from(
      indexHtml.matchAll(/<link\b[^>]*rel="preload"[^>]*as="font"[^>]*>/g),
      (match) => match[0]
    );

    expect(preloads).toHaveLength(1);
    expect(preloads[0]).toContain("fonts.gstatic.com/s/plusjakartasans/");
    expect(preloads[0]).toContain('type="font/woff2"');
    expect(preloads[0]).toContain("crossorigin");
  });

  it("hides icon names until the icon font is in, without blocking on it", () => {
    expect(indexHtml).toMatch(
      /rel="preload"\s+as="style"[^>]*Material\+Symbols/
    );
    expect(indexHtml).toContain("sb-icons-pending");
    expect(baseCss).toContain(
      "html.sb-icons-pending .material-symbols-outlined"
    );
  });
});

describe("metric-matched fallback fonts", () => {
  it("adds the fallback face before the generic family", () => {
    expect(withMetricFallback("'Plus Jakarta Sans', sans-serif")).toBe(
      `'Plus Jakarta Sans', "Plus Jakarta Sans Fallback", "Plus Jakarta Sans Fallback Roboto", sans-serif`
    );
    expect(withMetricFallback("Newsreader, serif")).toBe(
      `Newsreader, "Newsreader Fallback", "Newsreader Fallback Noto Serif", serif`
    );
    expect(withMetricFallback("Newsreader")).toBe(
      `Newsreader, "Newsreader Fallback", "Newsreader Fallback Noto Serif"`
    );
  });

  it("leaves other stacks and already-covered stacks alone", () => {
    expect(withMetricFallback("Roboto, sans-serif")).toBe("Roboto, sans-serif");
    expect(withMetricFallback("inherit")).toBe("inherit");
    expect(withMetricFallback("system-ui, sans-serif")).toBe(
      "system-ui, sans-serif"
    );
    const covered = `"Newsreader", "Newsreader Fallback", "Newsreader Fallback Noto Serif", serif`;
    expect(withMetricFallback(covered)).toBe(covered);
  });

  it("declares every face in the critical CSS with the calibrated numbers", () => {
    for (const face of FALLBACK_FACES) {
      const rule = new RegExp(
        `@font-face\\s*{[^}]*font-family:\\s*"${face.family}"[^}]*}`
      ).exec(baseCss);
      expect(rule, face.family).not.toBeNull();
      const css = rule![0];
      expect(css.match(/local\("([^"]+)"\)/g)).toEqual(
        face.local.map((name) => `local("${name}")`)
      );
      expect(css).toContain(`size-adjust: ${face.sizeAdjust}%`);
      expect(css).toContain(`ascent-override: ${face.ascent}%`);
      expect(css).toContain(`descent-override: ${face.descent}%`);
      expect(css).toContain("line-gap-override: 0%");
    }
  });

  it("keeps the overrides consistent with the web fonts' own line metrics", () => {
    const webMetrics: Record<string, { ascent: number; descent: number }> = {
      "plus jakarta sans": { ascent: 103.8, descent: 22.2 },
      newsreader: { ascent: 73.5, descent: 26.5 },
    };
    for (const face of FALLBACK_FACES) {
      const real = webMetrics[face.web]!;
      expect(face.ascent * (face.sizeAdjust / 100)).toBeCloseTo(real.ascent, 0);
      expect(face.descent * (face.sizeAdjust / 100)).toBeCloseTo(
        real.descent,
        0
      );
    }
  });

  it("also covers a theme's plain body font", () => {
    const css = generateThemeCssVariables({
      ...LIGHT_THEME,
      variables: { ...LIGHT_THEME.variables, fontFamily: "Newsreader, serif" },
    });

    expect(css).toContain(
      `--sb-font-family: Newsreader, "Newsreader Fallback", "Newsreader Fallback Noto Serif", serif;`
    );
  });

  it("puts the fallback in the first-paint font defaults and theme output", () => {
    expect(baseCss.replace(/\s+/g, " ")).toContain(
      `--text-verse-font: "Plus Jakarta Sans", "Plus Jakarta Sans Fallback", "Plus Jakarta Sans Fallback Roboto", sans-serif;`
    );
    for (const theme of [LIGHT_THEME, DARK_THEME]) {
      const css = generateThemeCssVariables(theme);
      expect(css).toContain(
        `--sb-verse-font-family: Plus Jakarta Sans, "Plus Jakarta Sans Fallback", "Plus Jakarta Sans Fallback Roboto", sans-serif;`
      );
      expect(css).toContain(
        `--sb-book-title-font-family: Newsreader, "Newsreader Fallback", "Newsreader Fallback Noto Serif", serif;`
      );
    }
  });
});

describe("critical CSS defaults agree with the settings defaults", () => {
  it("starts the scripture at the default width instead of a different fallback", () => {
    expect(baseCss).toContain(
      `--sb-scripture-width: ${DEFAULT_SCRIPTURE_WIDTH}ch;`
    );
    expect(readerCss).not.toContain("48rem");
    expect(readerCss).toContain(
      `var(--sb-scripture-width, ${DEFAULT_SCRIPTURE_WIDTH}ch)`
    );
  });

  it("keeps boxed verse numbers from changing the line's width, in poetry too", () => {
    // The outline is an overlay that takes no room in the line.
    expect(readerCss).toMatch(
      /\.sb-verse-number-annotated::after\s*{[^}]*position:\s*absolute/
    );

    // An annotated number takes exactly the room a plain one does: no rule
    // gives it its own border, padding or margins, in prose or in poetry.
    const annotatedRules =
      readerCss.match(
        /[^{}]*\.sb-verse-number-annotated(?!::)[^{}]*{[^}]*}/g
      ) ?? [];
    expect(annotatedRules.length).toBeGreaterThan(0);
    for (const rule of annotatedRules) {
      expect(rule).not.toMatch(/\b(border|padding|margin)[\w-]*\s*:/);
    }
  });

  it("starts verse line height at the default", () => {
    expect(baseCss).toContain(
      `--text-verse-line-height: ${DEFAULT_VERSE_LINE_HEIGHT};`
    );
  });
});

describe("the app's container", () => {
  // Hydration takes the container's first child for the app's root. With
  // whitespace there, it moved the whole page, losing its scroll position
  // and reloading its iframes.
  it("holds nothing but the app", () => {
    expect(indexHtml).toContain('<div id="app"><!-- APP_HTML --></div>');
  });
});
