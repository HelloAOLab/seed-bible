// @vitest-environment jsdom
import {
  applyBrowserThemeColor,
  applyHighlightOverrides,
  BOOKMARK_COLOR_IDS,
  bookmarkColorValue,
  CHRISTMAS_THEME,
  createTheme as createThemeManager,
  DARK_THEME,
  DEFAULT_BOOKMARK_COLOR_ID,
  LIGHT_THEME,
  filterValidFontFamilyOverrides,
  composeThemeStyleText,
  parseThemeBackgroundColor,
  THEME_PRESET_STYLE_TEXT,
  generateThemeCssClasses,
  generateThemeCssVariables,
  resolveThemeColor,
  type BibleTheme,
} from "@packages/seed-bible/seed-bible/managers/ThemeManager";
import { createNavigationManager } from "@packages/seed-bible/seed-bible/managers/NavigationManager";
import { stubColorScheme } from "../testUtils/stubColorScheme";
import {
  createSettings,
  type SettingsManager,
} from "@packages/seed-bible/seed-bible/managers/SettingsManager";
import {
  createLoginManager,
  type LoginManager,
  type UserProfile,
} from "@packages/seed-bible/seed-bible/managers/LoginManager";
import { CasualOSManager } from "@packages/seed-bible/seed-bible/managers/OsManager";
import { makeFakeLogin } from "./testUtils/fakeLogin";
import {
  getContrastRatio,
  MIN_READABLE_CONTRAST_RATIO,
} from "@packages/seed-bible/seed-bible/managers/CustomizationsManager";

describe("LIGHT_THEME highlight colors", () => {
  it.each(Object.entries(LIGHT_THEME.highlightColors))(
    "keeps words of Jesus readable on the %s highlight",
    (_colorId, { color, wordsOfJesusFontColor }) => {
      expect(
        getContrastRatio(wordsOfJesusFontColor, color)
      ).toBeGreaterThanOrEqual(MIN_READABLE_CONTRAST_RATIO);
    }
  );
});

describe("ThemeManager CSS helpers", () => {
  function createTheme(overrides: Partial<BibleTheme> = {}): BibleTheme {
    return {
      id: "test-theme",
      name: "Test Theme",
      variables: {
        primaryColor: "#111111",
        primaryFontColor: "#ffffff",
        secondaryColor: "#222222",
        secondaryFontColor: "#eeeeee",
        tertiaryColor: "#333333",
        background: "#fafafa",
        fontFamily: "Test Sans",
        fontColor: "#121212",
        readerBackground: "#ffffff",
        tabBorder: "none",
        tabBackground: "inherit",
        tabFontColor: "inherit",
        selectedTabBorder: "1px solid #111111",
        selectedTabBackground: "#f5f5f5",
        selectedTabFontColor: "#111111",
        readerToolbarHeight: null,
        sidebarBackground: null,
      },
      highlightColors: {
        yellow: {
          color: "#fff59d",
          fontColor: "#333333",
          wordsOfJesusFontColor: "#b45309",
        },
        mint: {
          color: "#86efac",
          fontColor: "#14532d",
          wordsOfJesusFontColor: "#166534",
        },
      },
      ...overrides,
    } as BibleTheme;
  }

  describe("generateThemeCssVariables", () => {
    it("converts theme variables into CSS custom properties", () => {
      const css = generateThemeCssVariables(createTheme());

      expect(css).toContain("--sb-primary-color: #111111;");
      expect(css).toContain("--sb-secondary-font-color: #eeeeee;");
      expect(css).toContain("--sb-font-family: Test Sans;");
      expect(css).toContain("--sb-selected-tab-font-color: #111111;");
      expect(css).toMatchSnapshot();
    });

    it("omits null and undefined theme variables", () => {
      const css = generateThemeCssVariables(createTheme());

      expect(css).not.toContain("--sb-reader-toolbar-height:");
      expect(css).not.toContain("--sb-sidebar-background:");
    });

    it("gives a branding's live badge its primary colors until it picks its own", () => {
      const theme = createTheme();
      expect(generateThemeCssVariables(theme)).toContain(
        "--sb-live-color: #111111;"
      );
      expect(generateThemeCssVariables(theme)).toContain(
        "--sb-live-font-color: #ffffff;"
      );
      expect(resolveThemeColor(theme.variables, "liveColor")).toBe("#111111");

      const ownColors = createTheme({
        variables: {
          ...theme.variables,
          liveColor: "#0a7d3b",
          liveFontColor: "#f0fff4",
        },
      });
      const css = generateThemeCssVariables(ownColors);
      expect(css).toContain("--sb-live-color: #0a7d3b;");
      expect(css).toContain("--sb-live-font-color: #f0fff4;");
      expect(css.match(/--sb-live-color:/g)).toHaveLength(1);
      expect(resolveThemeColor(ownColors.variables, "liveColor")).toBe(
        "#0a7d3b"
      );
    });

    it("adds CSS custom properties for all highlight colors", () => {
      const css = generateThemeCssVariables(createTheme());

      expect(css).toContain("--sb-highlight-yellow-color: #fff59d;");
      expect(css).toContain("--sb-highlight-yellow-font-color: #333333;");
      expect(css).toContain(
        "--sb-highlight-yellow-words-of-jesus-font-color: #b45309;"
      );

      expect(css).toContain("--sb-highlight-mint-color: #86efac;");
      expect(css).toContain("--sb-highlight-mint-font-color: #14532d;");
      expect(css).toContain(
        "--sb-highlight-mint-words-of-jesus-font-color: #166534;"
      );
    });

    it("strips braces from a custom override so it cannot close the body rule", () => {
      const css = generateThemeCssVariables(
        createTheme({
          variables: {
            ...createTheme().variables,
            primaryColor: "#ff0000; } html { visibility: hidden",
          },
        })
      );

      expect(css).not.toContain("html {");
      expect(css).toContain("--sb-background: #fafafa;");
    });

    it("names a theme's own interface font as its custom font", () => {
      const css = generateThemeCssVariables(
        createTheme({
          variables: { ...createTheme().variables, fontFamily: "Lato" },
        })
      );

      expect(css).toMatch(/--sb-custom-font-family: Lato\b/);
    });

    it("has no custom font when a theme keeps the stock interface font", () => {
      for (const theme of [LIGHT_THEME, DARK_THEME]) {
        expect(generateThemeCssVariables(theme)).not.toContain(
          "--sb-custom-font-family"
        );
      }
    });

    it("emits bookmark color variables including the neutral palette", () => {
      const light = generateThemeCssVariables(LIGHT_THEME);
      const dark = generateThemeCssVariables(DARK_THEME);

      for (const id of BOOKMARK_COLOR_IDS) {
        expect(light).toContain(`--sb-bookmark-${id}-color:`);
        expect(dark).toContain(`--sb-bookmark-${id}-color:`);
      }
      expect(light).toContain("--sb-bookmark-black-color: #161616;");
      expect(light).toContain("--sb-bookmark-gray-color: #8c8c8c;");
      expect(light).toContain("--sb-bookmark-white-color: #ffffff;");
      expect(dark).toContain("--sb-bookmark-white-color: #f5f5f5;");
    });
  });

  describe("bookmarkColorValue", () => {
    it("resolves every palette id to its theme variable", () => {
      expect(BOOKMARK_COLOR_IDS).toEqual([
        "orange",
        "red",
        "yellow",
        "green",
        "blue",
        "purple",
        "black",
        "gray",
        "white",
      ]);
      for (const id of BOOKMARK_COLOR_IDS) {
        expect(bookmarkColorValue(id)).toBe(`var(--sb-bookmark-${id}-color)`);
      }
    });

    it("falls back to the default color for an unknown id", () => {
      expect(bookmarkColorValue("chartreuse")).toBe(
        `var(--sb-bookmark-${DEFAULT_BOOKMARK_COLOR_ID}-color)`
      );
    });
  });

  describe("generateThemeCssClasses", () => {
    it("generates a highlight class for each highlight color", () => {
      const css = generateThemeCssClasses(createTheme());

      expect(css).toContain(".sb-highlight-yellow {");
      expect(css).toContain(".sb-highlight-mint {");
      expect(css).toMatchSnapshot();
    });

    it("uses CSS variables for normal and words-of-jesus text colors", () => {
      const css = generateThemeCssClasses(createTheme());

      // The highlight background is drawn by the ribbon layer, not as a
      // background-color on the text.
      expect(css).not.toContain("background-color");
      expect(css).toContain("color: var(--sb-highlight-yellow-font-color);");
      expect(css).toContain(".sb-highlight-yellow .sb-words-of-jesus {");
      expect(css).toContain(
        "color: var(--sb-highlight-yellow-words-of-jesus-font-color);"
      );
    });
  });

  describe("composeThemeStyleText", () => {
    it("scopes the composed CSS to body, not :root or html", () => {
      const css = composeThemeStyleText(createTheme());

      expect(css.trimStart().startsWith("body {")).toBe(true);
      expect(css).not.toContain(":root");
    });

    it("strips a literal < from a custom override value, preventing a </style breakout", () => {
      // Custom theme/highlight overrides are free text — not validated for
      // CSS syntax (see filterValidColorOverrides) — and this text gets
      // spliced as a raw string into index.html server-side. A `<` here
      // could otherwise close the <style> tag it's injected into early.
      const css = composeThemeStyleText(
        createTheme({
          variables: {
            ...createTheme().variables,
            primaryColor: "</style><script>alert(1)</script>",
          },
        })
      );

      expect(css).not.toContain("<");
    });
  });
});

describe("parseThemeBackgroundColor", () => {
  it("reads --sb-background from composed theme CSS", () => {
    expect(
      parseThemeBackgroundColor("body {\n--sb-background: #0a0a0a;\n}")
    ).toBe("#0a0a0a");
  });

  it("returns null when the custom property is missing", () => {
    expect(
      parseThemeBackgroundColor("body { --sb-font-color: #333; }")
    ).toBeNull();
  });
});

describe("applyBrowserThemeColor", () => {
  afterEach(() => {
    document
      .querySelectorAll('meta[name="theme-color"]')
      .forEach((el) => el.remove());
  });

  it("creates a theme-color meta tag when the document has none", () => {
    applyBrowserThemeColor("#0a0a0a");

    const tag = document.querySelector(
      'meta[name="theme-color"]'
    ) as HTMLMetaElement | null;
    expect(tag).not.toBeNull();
    expect(tag?.id).toBe("sb-theme-color");
    expect(tag?.content).toBe("#0a0a0a");
  });

  it("updates every existing theme-color tag and drops media queries", () => {
    const light = document.createElement("meta");
    light.name = "theme-color";
    light.content = "#FFFFFF";
    light.media = "(prefers-color-scheme: light)";
    document.head.appendChild(light);
    const dark = document.createElement("meta");
    dark.name = "theme-color";
    dark.content = "#000000";
    dark.media = "(prefers-color-scheme: dark)";
    document.head.appendChild(dark);

    applyBrowserThemeColor("#0a0a0a");

    const metas = [
      ...document.querySelectorAll('meta[name="theme-color"]'),
    ] as HTMLMetaElement[];
    expect(metas).toHaveLength(2);
    for (const meta of metas) {
      expect(meta.getAttribute("media")).toBeNull();
      expect(meta.content).toBe("#0a0a0a");
    }
  });
});

describe("filterValidFontFamilyOverrides", () => {
  it("keeps only known font-family keys and drops everything else", () => {
    const overrides = filterValidFontFamilyOverrides({
      fontFamily: "Roboto, sans-serif",
      bookTitleFontFamily: "Newsreader, serif",
      chapterHeadingFontFamily: "",
      verseFontFamily: "Lora, sans-serif",
      hebrewSubtitleFontFamily: "Newsreader, serif",
      primaryColor: "#111111",
      someUnknownKey: "whatever",
    });

    expect(overrides).toEqual({
      fontFamily: "Roboto, sans-serif",
      bookTitleFontFamily: "Newsreader, serif",
      verseFontFamily: "Lora, sans-serif",
      hebrewSubtitleFontFamily: "Newsreader, serif",
    });
  });

  it("returns an empty object when nothing matches", () => {
    expect(filterValidFontFamilyOverrides({ primaryColor: "#111111" })).toEqual(
      {}
    );
  });
});

describe("applyHighlightOverrides", () => {
  function highlightTheme(): BibleTheme {
    return {
      id: "test-theme",
      name: "Test Theme",
      variables: {} as BibleTheme["variables"],
      highlightColors: {
        yellow: {
          color: "#fff59d",
          fontColor: "#333333",
          wordsOfJesusFontColor: "#b45309",
        },
        mint: {
          color: "#86efac",
          fontColor: "#14532d",
          wordsOfJesusFontColor: "#166534",
        },
      },
    } as unknown as BibleTheme;
  }

  it("returns the theme unchanged when there are no overrides", () => {
    const theme = highlightTheme();

    expect(applyHighlightOverrides(theme, {})).toBe(theme);
  });

  it("merges a partial override onto the theme's own value for that id, leaving omitted fields as they were", () => {
    const merged = applyHighlightOverrides(highlightTheme(), {
      yellow: { color: "#ff0000" },
    });

    expect(merged.highlightColors.yellow).toEqual({
      color: "#ff0000",
      fontColor: "#333333",
      wordsOfJesusFontColor: "#b45309",
    });
  });

  it("leaves a highlight id with no override in the set completely untouched", () => {
    const merged = applyHighlightOverrides(highlightTheme(), {
      yellow: { color: "#ff0000" },
    });

    expect(merged.highlightColors.mint).toEqual({
      color: "#86efac",
      fontColor: "#14532d",
      wordsOfJesusFontColor: "#166534",
    });
  });

  it("does not mutate the original theme object", () => {
    const theme = highlightTheme();

    applyHighlightOverrides(theme, { yellow: { color: "#ff0000" } });

    expect(theme.highlightColors.yellow?.color).toBe("#fff59d");
  });
});

function navWith(hrefSuffix = ""): ReturnType<typeof createNavigationManager> {
  return createNavigationManager({
    initialHref: `http://localhost:3000/${hrefSuffix}`,
  });
}

function makeSettings(login: LoginManager, hrefSuffix = ""): SettingsManager {
  return createSettings(CasualOSManager(), login, navWith(hrefSuffix));
}

describe("ThemeManager storage (via SettingsManager)", () => {
  it("setTheme persists to the profile when logged in", () => {
    const login = makeFakeLogin({ name: "Test", config: {} } as UserProfile);
    const settings = makeSettings(login);
    const theme = createThemeManager(settings);

    theme.setTheme("dark");

    expect(theme.selectedThemeId.value).toBe("dark");
    expect((login.profile.value as any)?.config?.themeId).toBe("dark");
  });

  it("setTheme rejects an id that isn't in the themes list", () => {
    const login = makeFakeLogin(null);
    const settings = makeSettings(login);
    const theme = createThemeManager(settings);

    theme.setTheme("not-a-real-theme");

    expect(theme.selectedThemeId.value).toBe("system");
  });

  it("an anonymous theme choice survives a simulated page refresh", () => {
    const os = CasualOSManager();
    const nav = navWith();
    const login1 = createLoginManager({ os });
    const settings1 = createSettings(os, login1, nav);
    const theme1 = createThemeManager(settings1);

    theme1.setTheme("dark");

    // Simulate a fresh page load: brand-new manager instances sharing the
    // same (real) localStorage that `login1`'s anonymous write persisted to.
    // This is the bug the refactor fixes — ThemeManager used to write
    // anonymous edits to `login.localConfig` but never read them back.
    // `hydrateLocalConfig()` mirrors the real app's post-mount effect (see
    // `MainBody` in `app/main.tsx`) — `localConfig` itself seeds empty to
    // match SSR.
    const login2 = createLoginManager({ os });
    login2.hydrateLocalConfig();
    const settings2 = createSettings(os, login2, nav);
    const theme2 = createThemeManager(settings2);

    expect(theme2.selectedThemeId.value).toBe("dark");
  });

  it("writes the active theme's CSS to a #sb-theme-styles tag in document.head, outside the Preact tree", () => {
    document.getElementById("sb-theme-styles")?.remove();
    const login = makeFakeLogin(null);
    const settings = makeSettings(login);
    const theme = createThemeManager(settings);

    let tag = document.getElementById("sb-theme-styles");
    expect(tag).not.toBeNull();
    expect(tag?.tagName).toBe("STYLE");
    expect(tag?.textContent).toContain("body {");

    theme.setTheme("dark");

    // Same tag, updated in place — not a second one appended.
    tag = document.getElementById("sb-theme-styles");
    expect(document.head.querySelectorAll("#sb-theme-styles")).toHaveLength(1);
    expect(tag?.textContent).toContain("--sb-background: #0a0a0a;");
  });

  it("sets the theme-color meta to the active theme's background", () => {
    document.querySelectorAll('meta[name="theme-color"]').forEach((el) => {
      el.remove();
    });
    document.getElementById("sb-theme-styles")?.remove();
    const login = makeFakeLogin(null);
    const settings = makeSettings(login);
    const theme = createThemeManager(settings);

    const tag = document.querySelector(
      'meta[name="theme-color"]'
    ) as HTMLMetaElement | null;
    expect(tag?.content).toBe("#f8fafc");

    theme.setTheme("dark");

    expect(
      (document.querySelector('meta[name="theme-color"]') as HTMLMetaElement)
        .content
    ).toBe("#0a0a0a");
  });

  it("does not clobber a dark #sb-theme-styles tag with the system default on boot", () => {
    // Returning visitor who pinned dark: the server renders Light, the inline
    // script in index.html patches the tag to dark, then createTheme() runs
    // with the saved id and device scheme still unread (both post-mount), so
    // it resolves to Light — writing that here would flash the page Light.
    const darkCss = THEME_PRESET_STYLE_TEXT.dark ?? "";
    expect(darkCss).toContain("--sb-background: #0a0a0a;");

    document.getElementById("sb-theme-styles")?.remove();
    const tag = document.createElement("style");
    tag.id = "sb-theme-styles";
    tag.textContent = darkCss;
    document.head.appendChild(tag);

    const login = makeFakeLogin(null);
    const settings = makeSettings(login);
    const theme = createThemeManager(settings);

    expect(theme.selectedThemeId.value).toBe("system");
    expect(document.getElementById("sb-theme-styles")?.textContent).toBe(
      darkCss
    );
    expect(
      (document.querySelector('meta[name="theme-color"]') as HTMLMetaElement)
        .content
    ).toBe("#0a0a0a");

    // ...and once the real saved config lands, the tag still tracks it.
    login.localConfig.value = { themeId: "dark" };
    expect(document.getElementById("sb-theme-styles")?.textContent).toContain(
      "--sb-background: #0a0a0a;"
    );
  });

  it("still takes over a #sb-theme-styles tag that was never filled in", () => {
    // Dev server / any host that leaves the placeholder unsubstituted: there is
    // no real theme in the tag, so deferring to it would leave the page
    // unstyled. The effect must write on its first run here.
    document.getElementById("sb-theme-styles")?.remove();
    const tag = document.createElement("style");
    tag.id = "sb-theme-styles";
    tag.textContent = "<!-- THEME_STYLE_TAG -->";
    document.head.appendChild(tag);

    const login = makeFakeLogin(null);
    const settings = makeSettings(login);
    createThemeManager(settings);

    expect(document.getElementById("sb-theme-styles")?.textContent).toContain(
      "--sb-background:"
    );
  });

  it("paints an embed link's theme over the visitor's already-painted theme", () => {
    window.history.replaceState({}, "", "/?embed=minimal&app.themeId=dark");
    try {
      document.getElementById("sb-theme-styles")?.remove();
      const tag = document.createElement("style");
      tag.id = "sb-theme-styles";
      tag.textContent = THEME_PRESET_STYLE_TEXT.light ?? "";
      document.head.appendChild(tag);

      const login = makeFakeLogin({
        name: "Test",
        config: { themeId: "light" },
      } as UserProfile);
      const settings = makeSettings(login, "?embed=minimal&app.themeId=dark");
      createThemeManager(settings);

      expect(document.getElementById("sb-theme-styles")?.textContent).toContain(
        "--sb-background: #0a0a0a;"
      );
    } finally {
      window.history.replaceState({}, "", "/");
    }
  });

  it("?app.themeId sets only the starting value and doesn't fight a later setTheme call", () => {
    const login = makeFakeLogin(null);
    const settings = makeSettings(login, "?app.themeId=dark");
    const theme = createThemeManager(settings);

    expect(theme.selectedThemeId.value).toBe("dark");

    theme.setTheme("light");

    expect(login.localConfig.value.themeId).toBe("light");
    expect(theme.selectedThemeId.value).toBe("light");
  });
});

describe("colors saved in the removed All settings screen", () => {
  const savedColors = {
    themeId: "light",
    customTheme: { background: "#123456", verseFontColor: "#654321" },
    customHighlights: { yellow: { color: "#ff00ff", fontColor: "#00ff00" } },
  };

  function expectLightThemeUntouched(
    theme: ReturnType<typeof createThemeManager>
  ) {
    expect(theme.currentTheme.value.variables.background).toBe(
      LIGHT_THEME.variables.background
    );
    expect(theme.currentTheme.value.variables.verseFontColor).toBe(
      LIGHT_THEME.variables.verseFontColor
    );
    expect(theme.currentTheme.value.highlightColors.yellow).toEqual(
      LIGHT_THEME.highlightColors.yellow
    );
    const css = document.getElementById("sb-theme-styles")?.textContent ?? "";
    expect(css).toContain(
      `--sb-background: ${LIGHT_THEME.variables.background};`
    );
    expect(css).not.toContain("#123456");
    expect(css).not.toContain("#ff00ff");
  }

  beforeEach(() => {
    document.getElementById("sb-theme-styles")?.remove();
  });

  it("no longer applies colors a signed-in user saved", () => {
    const login = makeFakeLogin({
      name: "Test",
      config: savedColors,
    } as unknown as UserProfile);

    expectLightThemeUntouched(createThemeManager(makeSettings(login)));
  });

  it("no longer applies colors an anonymous visitor saved on the device", () => {
    const login = makeFakeLogin(null);
    login.localConfig.value = savedColors;

    expectLightThemeUntouched(createThemeManager(makeSettings(login)));
  });
});

describe("system theme", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reads the device's scheme only once hydrated, so the first render matches the server's Light", () => {
    stubColorScheme(true);
    const settings = makeSettings(makeFakeLogin(null));
    const theme = createThemeManager(settings);
    theme.setTheme("dark");
    theme.setTheme("system");

    expect(theme.prefersDarkScheme.value).toBe(false);
    expect(theme.basePresetTheme.value.id).toBe("light");

    theme.hydrateSystemColorScheme();

    expect(theme.prefersDarkScheme.value).toBe(true);
    expect(theme.basePresetTheme.value.id).toBe("dark");
  });

  it("tracks device changes only once, however many times it is hydrated", () => {
    const listeners: unknown[] = [];
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({
        matches: false,
        addEventListener: (_: string, cb: unknown) => listeners.push(cb),
        removeEventListener: () => {},
      }))
    );
    const theme = createThemeManager(makeSettings(makeFakeLogin(null)));

    theme.hydrateSystemColorScheme();
    theme.hydrateSystemColorScheme();

    expect(listeners).toHaveLength(1);
  });

  it("resolves to the dark preset when the device prefers dark", () => {
    stubColorScheme(true);
    const settings = makeSettings(makeFakeLogin(null));
    const theme = createThemeManager(settings);
    theme.hydrateSystemColorScheme();
    theme.setTheme("light");

    theme.setTheme("system");

    expect(theme.selectedThemeId.value).toBe("system");
    expect(theme.basePresetTheme.value.id).toBe("dark");
  });

  it("resolves to the light preset when the device prefers light", () => {
    stubColorScheme(false);
    const settings = makeSettings(makeFakeLogin(null));
    const theme = createThemeManager(settings);
    theme.hydrateSystemColorScheme();
    theme.setTheme("dark");

    theme.setTheme("system");

    expect(theme.selectedThemeId.value).toBe("system");
    expect(theme.basePresetTheme.value.id).toBe("light");
  });

  it("follows the device switching to dark while the app is open", () => {
    const emitChange = stubColorScheme(false);
    const settings = makeSettings(makeFakeLogin(null));
    const theme = createThemeManager(settings);
    theme.hydrateSystemColorScheme();
    theme.setTheme("dark");
    theme.setTheme("system");
    expect(theme.basePresetTheme.value.id).toBe("light");

    emitChange(true);

    expect(theme.basePresetTheme.value.id).toBe("dark");
    expect(theme.currentTheme.value.variables.background).toBe(
      DARK_THEME.variables.background
    );
  });

  it("uses a white-label deployment's own dark theme when it reuses the dark id", () => {
    stubColorScheme(true);
    const brandedDark: BibleTheme = {
      ...DARK_THEME,
      variables: { ...DARK_THEME.variables, background: "#101820" },
    };
    const theme = createThemeManager(makeSettings(makeFakeLogin(null)), [
      { ...LIGHT_THEME },
      brandedDark,
    ]);
    theme.hydrateSystemColorScheme();
    theme.setTheme("light");

    theme.setTheme("system");

    expect(theme.currentTheme.value.variables.background).toBe("#101820");
  });

  it("falls back to the built-in dark theme when a white-label deployment has no dark id", () => {
    stubColorScheme(true);
    const theme = createThemeManager(makeSettings(makeFakeLogin(null)), [
      { ...LIGHT_THEME, id: "brand-day" },
      { ...DARK_THEME, id: "brand-night" },
    ]);
    theme.hydrateSystemColorScheme();
    theme.setTheme("brand-day");

    theme.setTheme("system");

    expect(theme.basePresetTheme.value).toBe(DARK_THEME);
  });

  it("ignores the device preference once a preset is picked explicitly", () => {
    stubColorScheme(true);
    const settings = makeSettings(makeFakeLogin(null));
    const theme = createThemeManager(settings);
    theme.hydrateSystemColorScheme();

    theme.setTheme("light");

    expect(theme.basePresetTheme.value.id).toBe("light");
  });

  it("falls back to system instead of light when a signed-in user's saved theme is no longer offered", () => {
    const emitChange = stubColorScheme(true);
    const login = makeFakeLogin({
      name: "Test",
      config: { themeId: "christmas" },
    } as UserProfile);
    const theme = createThemeManager(makeSettings(login), [
      LIGHT_THEME,
      DARK_THEME,
    ]);
    theme.hydrateSystemColorScheme();

    expect(theme.selectedThemeId.value).toBe("system");
    expect(theme.currentTheme.value).toBe(DARK_THEME);

    emitChange(false);
    expect(theme.currentTheme.value).toBe(LIGHT_THEME);
  });

  it("falls back to system instead of light when an anonymous visitor's saved theme is no longer offered", () => {
    stubColorScheme(true);
    const login = makeFakeLogin(null);
    login.localConfig.value = { themeId: "christmas" };
    const theme = createThemeManager(makeSettings(login), [
      LIGHT_THEME,
      DARK_THEME,
    ]);
    theme.hydrateSystemColorScheme();

    expect(theme.selectedThemeId.value).toBe("system");
    expect(theme.currentTheme.value).toBe(DARK_THEME);
  });
});

describe("returning from a seasonal theme once it is removed", () => {
  /** A later release of the app, which no longer offers the Christmas theme. */
  function withoutChristmas(login: LoginManager) {
    return createThemeManager(makeSettings(login), [LIGHT_THEME, DARK_THEME]);
  }

  it("returns a signed-in reader to the theme they had before Christmas", () => {
    stubColorScheme(false);
    const login = makeFakeLogin({ name: "Test", config: {} } as UserProfile);
    const theme = createThemeManager(makeSettings(login));
    theme.setTheme("dark");
    theme.setTheme("christmas");
    expect(theme.currentTheme.value).toBe(CHRISTMAS_THEME);

    const later = withoutChristmas(login);
    later.hydrateSystemColorScheme();

    expect(later.selectedThemeId.value).toBe("dark");
    expect(later.currentTheme.value).toBe(DARK_THEME);
  });

  it("returns an anonymous reader to their earlier theme after a page refresh", () => {
    stubColorScheme(true);
    const os = CasualOSManager();
    const login1 = createLoginManager({ os });
    const theme1 = createThemeManager(createSettings(os, login1, navWith()));
    theme1.setTheme("light");
    theme1.setTheme("christmas");

    const login2 = createLoginManager({ os });
    login2.hydrateLocalConfig();
    const later = createThemeManager(createSettings(os, login2, navWith()), [
      LIGHT_THEME,
      DARK_THEME,
    ]);
    later.hydrateSystemColorScheme();

    expect(later.currentTheme.value).toBe(LIGHT_THEME);
  });

  it("returns a reader who was on System to System, following the device", () => {
    stubColorScheme(true);
    const login = makeFakeLogin({ name: "Test", config: {} } as UserProfile);
    createThemeManager(makeSettings(login)).setTheme("christmas");

    const later = withoutChristmas(login);
    later.hydrateSystemColorScheme();

    expect(later.selectedThemeId.value).toBe("system");
    expect(later.currentTheme.value).toBe(DARK_THEME);
  });

  it("keeps the reader's own pick when they switched away from Christmas themselves", () => {
    stubColorScheme(false);
    const login = makeFakeLogin({ name: "Test", config: {} } as UserProfile);
    const theme = createThemeManager(makeSettings(login));
    theme.setTheme("dark");
    theme.setTheme("christmas");
    theme.setTheme("system");

    const later = withoutChristmas(login);
    later.hydrateSystemColorScheme();

    expect(later.selectedThemeId.value).toBe("system");
    expect(later.currentTheme.value).toBe(LIGHT_THEME);
    expect(
      (login.profile.value as UserProfile | null)?.config?.themeIdBeforeSeasonal
    ).toBe("");
  });

  it("remembers the newer theme when the reader leaves Christmas and later returns to it", () => {
    stubColorScheme(false);
    const login = makeFakeLogin({ name: "Test", config: {} } as UserProfile);
    const theme = createThemeManager(makeSettings(login));
    theme.setTheme("dark");
    theme.setTheme("christmas");
    theme.setTheme("light");
    theme.setTheme("christmas");

    expect(withoutChristmas(login).selectedThemeId.value).toBe("light");
  });

  it("saves the theme and the theme to return to in one account write", () => {
    const login = makeFakeLogin({ name: "Test", config: {} } as UserProfile);
    const theme = createThemeManager(makeSettings(login));
    theme.setTheme("dark");
    const updateProfile = vi.spyOn(login, "updateProfile");

    theme.setTheme("christmas");

    expect(updateProfile).toHaveBeenCalledTimes(1);
    expect(updateProfile.mock.calls[0]![0].config).toMatchObject({
      themeId: "christmas",
      themeIdBeforeSeasonal: "dark",
    });
  });

  it("forgets the remembered theme when settings are reset to defaults", () => {
    stubColorScheme(false);
    const login = makeFakeLogin({ name: "Test", config: {} } as UserProfile);
    const settings = makeSettings(login);
    const theme = createThemeManager(settings);
    theme.setTheme("dark");
    theme.setTheme("christmas");

    settings.resetToDefaults();

    expect(
      (login.profile.value as UserProfile | null)?.config?.themeIdBeforeSeasonal
    ).toBe("");
    expect(withoutChristmas(login).selectedThemeId.value).toBe("system");
  });

  it("doesn't pair a signed-in account's Christmas with a theme remembered on this device", () => {
    stubColorScheme(false);
    const login = makeFakeLogin({
      name: "Test",
      config: { themeId: "christmas" },
    } as UserProfile);
    login.localConfig.value = {
      themeId: "christmas",
      themeIdBeforeSeasonal: "dark",
    };

    const later = withoutChristmas(login);
    later.hydrateSystemColorScheme();

    expect(later.selectedThemeId.value).toBe("system");
    expect(later.currentTheme.value).toBe(LIGHT_THEME);
  });

  it("falls back to System when the remembered theme is no longer offered either", () => {
    stubColorScheme(true);
    const login = makeFakeLogin({
      name: "Test",
      config: { themeId: "christmas", themeIdBeforeSeasonal: "sepia" },
    } as UserProfile);

    const later = withoutChristmas(login);
    later.hydrateSystemColorScheme();

    expect(later.selectedThemeId.value).toBe("system");
    expect(later.currentTheme.value).toBe(DARK_THEME);
  });
});

describe("CHRISTMAS_THEME", () => {
  const vars = CHRISTMAS_THEME.variables;

  it("is offered alongside Light and Dark and can be selected", () => {
    const theme = createThemeManager(makeSettings(makeFakeLogin(null)));

    expect(theme.themes.value.map((t) => t.id)).toEqual([
      "light",
      "dark",
      "christmas",
    ]);

    theme.setTheme("christmas");

    expect(theme.currentTheme.value).toBe(CHRISTMAS_THEME);
  });

  it("has precomposed CSS, so the page can paint it before the app loads", () => {
    const css = THEME_PRESET_STYLE_TEXT.christmas ?? "";
    expect(parseThemeBackgroundColor(css)).toBe(vars.background);
    expect(css).toContain(
      `--sb-verse-words-of-jesus-color: ${vars.verseWordsOfJesusColor};`
    );
  });

  it.each([
    ["verse text on the reader", vars.verseFontColor, vars.readerBackground],
    [
      "words of Jesus on the reader",
      vars.verseWordsOfJesusColor,
      vars.readerBackground,
    ],
    ["links on the reader", vars.linkColor, vars.readerBackground],
    ["interface text on the app background", vars.fontColor, vars.background],
    ["menu text", vars.menuFontColor, vars.menuBackground],
    ["toolbar text", vars.readerToolbarFontColor, vars.readerToolbarBackground],
    ["primary buttons", vars.primaryFontColor, vars.primaryColor],
    ["cards", vars.secondaryFontColor, vars.secondaryColor],
    ["the selected tab", vars.primaryColor, vars.secondaryColor],
    ["danger buttons", vars.dangerFontColor, vars.dangerColor],
  ])("keeps %s readable", (_label, foreground, background) => {
    expect(
      getContrastRatio(foreground as string, background as string)
    ).toBeGreaterThanOrEqual(MIN_READABLE_CONTRAST_RATIO);
  });

  it.each(Object.entries(CHRISTMAS_THEME.highlightColors))(
    "keeps text and words of Jesus readable on the %s highlight",
    (_colorId, { color, fontColor, wordsOfJesusFontColor }) => {
      expect(getContrastRatio(fontColor, color)).toBeGreaterThanOrEqual(
        MIN_READABLE_CONTRAST_RATIO
      );
      expect(
        getContrastRatio(wordsOfJesusFontColor, color)
      ).toBeGreaterThanOrEqual(MIN_READABLE_CONTRAST_RATIO);
    }
  );
});
