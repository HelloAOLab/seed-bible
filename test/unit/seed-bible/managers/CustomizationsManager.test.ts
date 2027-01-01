// @vitest-environment jsdom
import fs from "node:fs";
import path from "node:path";
import {
  createCustomizationsManager,
  buildBibleThemeFromCustomizationTheme,
  buildCustomFontValue,
  CUSTOMIZATION_COLOR_FIELDS,
  CUSTOMIZATION_CONTRAST_PAIRS,
  CUSTOMIZATION_MARKER,
  CustomizationSaveConflictError,
  CustomizationSharingError,
  MOVED_CUSTOMIZATION_MARKER,
  NEW_CUSTOMIZATION_EXTENSION_SETTINGS,
  getContrastRatio,
  findContrastIssues,
  findUnmeasuredContrastPairs,
  toHexColor,
  getExtensionAvailability,
  getFontPresetsForField,
  getReadableWordsOfJesusColor,
  lightenColor,
  MAX_CUSTOM_ICON_BYTES,
  MIN_READABLE_CONTRAST_RATIO,
  parseWebsiteUrl,
  parseEmailAddress,
  hasBrandAbout,
  SECONDARY_LIGHTEN_AMOUNT,
  TERTIARY_LIGHTEN_AMOUNT,
  type InitialCustomizationSeed,
  type SeedBibleCustomization,
} from "@packages/seed-bible/seed-bible/managers/CustomizationsManager";
import {
  createCustomizationVariantSelectionsManager,
  VARIANT_SELECTIONS_ADDRESS,
} from "@packages/seed-bible/seed-bible/managers/CustomizationVariantSelectionsManager";
import {
  createCustomizationExtensionPreferencesManager,
  EXTENSION_PREFERENCES_ADDRESS,
} from "@packages/seed-bible/seed-bible/managers/CustomizationExtensionPreferencesManager";
import type { LoginManager } from "@packages/seed-bible/seed-bible/managers/LoginManager";
import { CasualOSManager } from "@packages/seed-bible/seed-bible/managers/OsManager";
import {
  createTheme,
  DARK_THEME,
  LIGHT_THEME,
  SYSTEM_THEME_ID,
} from "@packages/seed-bible/seed-bible/managers/ThemeManager";
import type { SettingsManager } from "@packages/seed-bible/seed-bible/managers/SettingsManager";
import {
  createNavigationManager,
  type NavigationManager,
} from "@packages/seed-bible/seed-bible/managers/NavigationManager";
import { signal, type Signal } from "@preact/signals";
import { BRANDING_ICONS } from "@packages/seed-bible/seed-bible/app/brandingIcons";
import type { Mock, Mocked } from "vitest";
import { stubColorScheme } from "../testUtils/stubColorScheme";
import { injectNativeAppConfig } from "../testUtils/nativeAppConfig";

function hexToRgbTuple(hex: string): [number, number, number] {
  const num = parseInt(hex.replace("#", ""), 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

// Extensions every new customization auto-installs, which `create()` seeds.
const SEEDED_AUTO_INSTALLED = Object.entries(
  NEW_CUSTOMIZATION_EXTENSION_SETTINGS
)
  .filter(([, availability]) => availability === "auto-installed")
  .map(([id]) => id);

describe("CustomizationsManager", () => {
  let recordDataMock: Mock;
  let eraseDataMock: Mock;
  let listAllDataByMarkerMock: Mock;
  let recordFileMock: Mock;
  let getDataMock: Mock;
  let listStudiosMock: Mock;
  let warnSpy: Mock;
  /** The host server's icon endpoint; it can't draw anything unless a test says so. */
  let iconsFetch: Mock;
  let login: Mocked<LoginManager>;
  let os: CasualOSManager;
  let settings: Mocked<SettingsManager>;
  let navigation: NavigationManager;

  beforeEach(() => {
    os = CasualOSManager();
    listStudiosMock = vi
      .spyOn(os, "listStudios")
      .mockResolvedValue({ success: true, studios: [] });
    vi.spyOn(os, "createStudio").mockResolvedValue({
      success: true,
      studioId: "studio-1",
    });
    getDataMock = vi.spyOn(os, "getData").mockResolvedValue({
      success: false,
      errorCode: "data_not_found",
      errorMessage: "Data not found",
    });
    navigation = createNavigationManager({ initialHref: "http://localhost/" });
    recordDataMock = vi
      .spyOn(os, "recordData")
      .mockResolvedValue({ success: true } as never);
    eraseDataMock = vi
      .spyOn(os, "eraseData")
      .mockResolvedValue({ success: true } as never);
    listAllDataByMarkerMock = vi
      .spyOn(os, "listAllDataByMarker")
      .mockResolvedValue({ success: true, items: [] });
    recordFileMock = vi.spyOn(os, "recordFile").mockResolvedValue({
      success: true,
      url: "https://files.example.com/logo.png",
    });
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    iconsFetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ success: false, errorCode: "logo_unavailable" }),
          { status: 422 }
        )
    );
    vi.stubGlobal("fetch", iconsFetch);

    login = {
      authBot: signal(null),
      sessionEnded: signal(null),
      userId: signal("user-1"),
      connectionId: "conn-1",
      profile: signal(null),
      cachedProfile: signal(null),
      localConfig: signal({}),
      profilePromise: null,
      isProfileLoading: signal(false),
      isSavingProfile: signal(false),
      needsDisplayNamePrompt: signal(false),
      dismissDisplayNamePrompt: vi.fn(),
      updateProfile: vi.fn().mockResolvedValue(undefined),
      login: vi.fn().mockResolvedValue(undefined),
      logout: vi.fn().mockResolvedValue(undefined),
      getUserProfile: vi.fn().mockResolvedValue(null),
      getPublicProfile: vi.fn().mockResolvedValue(null),
      uploadProfilePicture: vi.fn().mockResolvedValue(undefined),
      userInfo: signal({ id: "user-1", email: "test@example.com" }),
      cancelLogin: vi.fn().mockResolvedValue(undefined),
      isLoginOpen: signal(false),
      requestLoginByEmail: vi
        .fn()
        .mockResolvedValue({ success: true, requestId: "req-1" }),
      adoptSession: vi.fn().mockResolvedValue(null),
      submitLoginCode: vi.fn().mockResolvedValue({
        success: true,
        userInfo: { id: "user-1", email: "test@example.com" },
      }),
      hydrateLocalConfig: vi.fn(),
      isLocalConfigHydrated: signal(false),
    };

    type MinimalSettingsValue = {
      themeId: string;
    };
    const settingsValue = signal<MinimalSettingsValue>({
      themeId: "light",
    });
    settings = {
      settings: settingsValue,
      setThemeId: vi.fn((themeId: string) => {
        settingsValue.value = { ...settingsValue.value, themeId };
      }),
    } as unknown as Mocked<SettingsManager>;
  });

  afterEach(() => {
    warnSpy.mockRestore();
    vi.unstubAllGlobals();
  });

  /** Lets the icon endpoint draw icons, as the real host server would. */
  function iconsDrawn() {
    iconsFetch.mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            success: true,
            icons: BRANDING_ICONS.map((icon) => ({
              file: icon.file,
              png: btoa(`png ${icon.file}`),
            })),
          })
        )
    );
  }

  function createManager(
    nav: NavigationManager = navigation,
    initialCustomizationSeed?: InitialCustomizationSeed,
    revalidateInitialCustomizationSeed?: boolean,
    customDomainCustomization?: string,
    showcaseLocator?: string | Promise<string | null>
  ) {
    const customDomain = customDomainCustomization
      ? {
          hostname: "bible.grace.test",
          customization: customDomainCustomization,
          mainSiteOrigin: "https://seedbible.org",
        }
      : null;
    const theme = createTheme(settings);
    // Mirrors the real app's post-mount read of the device's color scheme.
    theme.hydrateSystemColorScheme();
    const variantSelections = createCustomizationVariantSelectionsManager(
      os,
      login
    );
    const extensionPreferences = createCustomizationExtensionPreferencesManager(
      os,
      login
    );
    const manager = createCustomizationsManager(
      os,
      login,
      theme,
      nav,
      variantSelections,
      extensionPreferences,
      initialCustomizationSeed,
      revalidateInitialCustomizationSeed,
      customDomain,
      showcaseLocator
    );
    return { theme, variantSelections, extensionPreferences, manager };
  }

  it("load() lists customizations under the seedBibleCustomization marker for the signed-in user", async () => {
    const { manager } = createManager();

    await manager.load();

    expect(listAllDataByMarkerMock).toHaveBeenCalledWith(
      "user-1",
      CUSTOMIZATION_MARKER
    );
    expect(manager.customizations.value).toEqual([]);
  });

  it("load() skips invalid records instead of throwing", async () => {
    listAllDataByMarkerMock.mockResolvedValue({
      success: true,
      items: [
        { address: "customization_bad", data: { not: "valid" } },
        {
          address: "customization_good",
          data: {
            id: "customization_good",
            name: "Good",
            variants: [
              {
                id: "variant_1",
                name: "Default",
                themes: {},
                createdAt: 1,
                updatedAt: 1,
              },
            ],
            defaultVariantId: "variant_1",
            createdAt: 1,
            updatedAt: 1,
          },
        },
      ],
    });
    const { manager } = createManager();

    await manager.load();

    expect(warnSpy).toHaveBeenCalled();
    expect(manager.customizations.value).toHaveLength(1);
    expect(manager.customizations.value[0]?.id).toBe("customization_good");
  });

  it("load() keeps a theme's own logo", async () => {
    listAllDataByMarkerMock.mockResolvedValue({
      success: true,
      items: [
        {
          address: "customization_logos",
          data: {
            id: "customization_logos",
            name: "Two logos",
            variants: [
              {
                id: "variant_a",
                name: "Default",
                themes: {},
                logoUrl: "https://files.example.com/theme.png",
                createdAt: 1,
                updatedAt: 1,
              },
            ],
            defaultVariantId: "variant_a",
            logoUrl: "https://files.example.com/main.png",
            createdAt: 1,
            updatedAt: 1,
          },
        },
      ],
    });
    const { manager } = createManager();

    await manager.load();

    expect(manager.customizations.value[0]?.variants[0]?.logoUrl).toBe(
      "https://files.example.com/theme.png"
    );
  });

  it("load() skips a record persisted under the old flat-themes shape", async () => {
    listAllDataByMarkerMock.mockResolvedValue({
      success: true,
      items: [
        {
          address: "customization_old",
          data: {
            id: "customization_old",
            name: "Old shape",
            themes: { primaryColor: "#111111" },
            logoUrl: null,
            createdAt: 1,
            updatedAt: 1,
          },
        },
      ],
    });
    const { manager } = createManager();

    await manager.load();

    expect(warnSpy).toHaveBeenCalled();
    expect(manager.customizations.value).toEqual([]);
  });

  it("load() accepts a record still carrying the old `active` field and simply ignores it", async () => {
    listAllDataByMarkerMock.mockResolvedValue({
      success: true,
      items: [
        {
          address: "customization_pre-active-removal",
          data: {
            id: "customization_pre-active-removal",
            name: "Pre-active-removal",
            variants: [
              {
                id: "variant_a",
                name: "Default",
                themes: { primaryColor: "#111111" },
                createdAt: 1,
                updatedAt: 1,
              },
            ],
            defaultVariantId: "variant_a",
            logoUrl: null,
            active: true,
            createdAt: 1,
            updatedAt: 1,
          },
        },
      ],
    });
    const { manager } = createManager();

    await manager.load();

    expect(warnSpy).not.toHaveBeenCalled();
    expect(manager.customizations.value).toHaveLength(1);
    expect(manager.customizations.value[0]).not.toHaveProperty("active");
  });

  it("load() keeps a customization whose saved website isn't a web link, without the link", async () => {
    listAllDataByMarkerMock.mockResolvedValue({
      success: true,
      items: [
        {
          address: "customization_bad-website",
          data: {
            id: "customization_bad-website",
            name: "Bad website",
            variants: [
              {
                id: "variant_a",
                name: "Default",
                themes: {},
                createdAt: 1,
                updatedAt: 1,
              },
            ],
            defaultVariantId: "variant_a",
            logoUrl: null,
            websiteUrl: "javascript:alert(1)",
            createdAt: 1,
            updatedAt: 1,
          },
        },
      ],
    });
    const { manager } = createManager();

    await manager.load();

    expect(manager.customizations.value).toHaveLength(1);
    expect(manager.customizations.value[0]?.websiteUrl).toBeUndefined();
  });

  it("saves the website link set on the draft, and removes it when cleared", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);

    manager.updateEditingWebsiteUrl("https://example.org/");
    await manager.saveEditingCustomization();
    expect(recordDataMock.mock.calls.at(-1)?.[2].websiteUrl).toBe(
      "https://example.org/"
    );

    manager.updateEditingWebsiteUrl(null);
    await manager.saveEditingCustomization();
    expect(recordDataMock.mock.calls.at(-1)?.[2].websiteUrl).toBeUndefined();
  });

  it("load() keeps the good parts of a saved About card and drops the bad ones", async () => {
    listAllDataByMarkerMock.mockResolvedValue({
      success: true,
      items: [
        {
          address: "customization_about",
          data: {
            id: "customization_about",
            name: "About",
            variants: [
              {
                id: "variant_a",
                name: "Default",
                themes: {},
                createdAt: 1,
                updatedAt: 1,
              },
            ],
            defaultVariantId: "variant_a",
            logoUrl: null,
            about: {
              description: "x".repeat(281),
              links: [
                { label: "Good", url: "https://example.org/" },
                { label: "Script", url: "javascript:alert(1)" },
                "not a link",
              ],
              email: "not an email",
              phone: "(555) 014-2290",
              address: "412 River Road",
              officeHours: "x".repeat(201),
              services: [
                { name: "Sunday worship", time: "Sundays, 10:30 AM" },
                { name: "No time" },
                42,
              ],
            },
            createdAt: 1,
            updatedAt: 1,
          },
        },
      ],
    });
    const { manager } = createManager();

    await manager.load();

    expect(manager.customizations.value[0]?.about).toEqual({
      links: [{ label: "Good", url: "https://example.org/" }],
      phone: "(555) 014-2290",
      address: "412 River Road",
      services: [{ name: "Sunday worship", time: "Sundays, 10:30 AM" }],
    });
  });

  it("saves About card changes on the draft, and drops the card once every part is cleared", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);

    manager.updateEditingAbout({
      description: "A church on the river.",
      links: [{ label: "Live", url: "https://youtube.com/@r" }],
    });
    manager.updateEditingAbout({ phone: "(555) 014-2290" });
    await manager.saveEditingCustomization();
    expect(recordDataMock.mock.calls.at(-1)?.[2].about).toEqual({
      description: "A church on the river.",
      links: [{ label: "Live", url: "https://youtube.com/@r" }],
      phone: "(555) 014-2290",
    });
    expect(hasBrandAbout(manager.editingCustomization.value!)).toBe(true);

    manager.updateEditingAbout({ description: "  ", links: [], phone: "" });
    await manager.saveEditingCustomization();
    expect(recordDataMock.mock.calls.at(-1)?.[2]).not.toHaveProperty("about");
    expect(hasBrandAbout(manager.editingCustomization.value!)).toBe(false);
  });

  it("load() defaults extensionSettings to {} for a record persisted before the field existed", async () => {
    listAllDataByMarkerMock.mockResolvedValue({
      success: true,
      items: [
        {
          address: "customization_pre-extensions",
          data: {
            id: "customization_pre-extensions",
            name: "Pre-extensions",
            variants: [
              {
                id: "variant_a",
                name: "Default",
                themes: { primaryColor: "#111111" },
                createdAt: 1,
                updatedAt: 1,
              },
            ],
            defaultVariantId: "variant_a",
            logoUrl: null,
            createdAt: 1,
            updatedAt: 1,
            // No extensionSettings field at all.
          },
        },
      ],
    });
    const { manager } = createManager();

    await manager.load();

    expect(manager.customizations.value).toHaveLength(1);
    expect(manager.customizations.value[0]?.extensionSettings).toEqual({});
    expect(
      getExtensionAvailability(
        manager.customizations.value[0] ?? null,
        "ext.any"
      )
    ).toBe("available");
  });

  it("load() defaults a variant's highlightColors to {} for a record persisted before the field existed", async () => {
    listAllDataByMarkerMock.mockResolvedValue({
      success: true,
      items: [
        {
          address: "customization_pre-highlights",
          data: {
            id: "customization_pre-highlights",
            name: "Pre-highlights",
            variants: [
              {
                id: "variant_a",
                name: "Default",
                themes: { primaryColor: "#111111" },
                createdAt: 1,
                updatedAt: 1,
                // No highlightColors field at all.
              },
            ],
            defaultVariantId: "variant_a",
            logoUrl: null,
            createdAt: 1,
            updatedAt: 1,
          },
        },
      ],
    });
    const { manager } = createManager();

    await manager.load();

    expect(manager.customizations.value).toHaveLength(1);
    expect(
      manager.customizations.value[0]?.variants[0]?.highlightColors
    ).toEqual({});
  });

  it("load() narrows a variant's persisted themes to known color and font-family keys, dropping anything else", async () => {
    listAllDataByMarkerMock.mockResolvedValue({
      success: true,
      items: [
        {
          address: "customization_fonts",
          data: {
            id: "customization_fonts",
            name: "Has fonts",
            variants: [
              {
                id: "variant_a",
                name: "Default",
                themes: {
                  primaryColor: "#111111",
                  dividerColor: "rgba(0, 0, 0, 0.2)",
                  verseFontFamily: "Playfair Display, serif",
                  hebrewSubtitleFontFamily: "Newsreader, serif",
                  someUnknownKey: "should be dropped",
                },
                createdAt: 1,
                updatedAt: 1,
              },
            ],
            defaultVariantId: "variant_a",
            logoUrl: null,
            createdAt: 1,
            updatedAt: 1,
          },
        },
      ],
    });
    const { manager } = createManager();

    await manager.load();

    expect(manager.customizations.value[0]?.variants[0]?.themes).toEqual({
      primaryColor: "#111111",
      dividerColor: "rgba(0, 0, 0, 0.2)",
      verseFontFamily: "Playfair Display, serif",
      hebrewSubtitleFontFamily: "Newsreader, serif",
    });
  });

  it("create() persists a new record with one variant based on the viewer's current preset, with no overrides of its own", async () => {
    const { manager, theme } = createManager();
    const lightThemeVariables = theme.currentTheme.value.variables;

    const created = await manager.create();

    expect(created.variants).toHaveLength(1);
    expect(created.defaultVariantId).toBe(created.variants[0]?.id);
    expect(created.variants[0]?.name).toBe(theme.basePresetTheme.value.name);
    // A brand-new variant has no overrides of its own — everything is
    // inherited from its baseTheme until the user explicitly edits it.
    expect(created.variants[0]?.baseTheme).toBe(theme.basePresetTheme.value.id);
    expect(created.variants[0]?.themes).toEqual({});
    expect(created.variants[0]?.highlightColors).toEqual({});
    // But the *resolved* theme (base + overrides) already matches the
    // viewer's current preset, since there's nothing to override yet.
    const resolved = buildBibleThemeFromCustomizationTheme(
      created.variants[0]!,
      theme.basePresetTheme.value
    );
    expect(resolved.variables.primaryColor).toBe(
      lightThemeVariables.primaryColor
    );
    expect(resolved.variables.readerBackground).toBe(
      lightThemeVariables.readerBackground
    );
    expect(resolved.highlightColors).toEqual(
      theme.currentTheme.value.highlightColors
    );
    expect(created.extensionSettings).toEqual({
      "example-extension": "hidden",
      ext_audioReader: "auto-installed",
    });
    expect(recordDataMock).toHaveBeenCalledWith(
      "studio-1",
      created.id,
      created,
      {
        marker: CUSTOMIZATION_MARKER,
      }
    );
    expect(manager.customizations.value).toEqual([created]);
    expect(manager.activeThemeOverrides.value).toEqual({});
  });

  it("create() starts each new customization in its own studio, with the creator as its admin", async () => {
    const { manager } = createManager();

    const created = await manager.create();

    expect(os.createStudio).toHaveBeenCalledWith(created.name);
    expect(created.studioId).toBe("studio-1");
    expect(created.movedFromRecordName).toBeUndefined();
    expect(manager.getStudioRole(created)).toBe("admin");
    expect(recordDataMock).not.toHaveBeenCalledWith(
      "user-1",
      created.id,
      expect.anything(),
      expect.anything()
    );
  });

  it("create() saves nothing when its studio can't be created", async () => {
    vi.mocked(os.createStudio).mockResolvedValue({
      success: false,
      errorCode: "not_authorized",
      errorMessage: "",
    });
    const { manager } = createManager();

    await expect(manager.create()).rejects.toMatchObject({
      code: "not_authorized",
    });
    expect(recordDataMock).not.toHaveBeenCalled();
    expect(manager.customizations.value).toEqual([]);
  });

  it("create() doesn't list a customization the server didn't save", async () => {
    recordDataMock.mockResolvedValue({
      success: false,
      errorCode: "server_error",
      errorMessage: "",
    });
    const { manager } = createManager();

    await expect(manager.create()).rejects.toThrow();
    expect(manager.customizations.value).toEqual([]);
  });

  it("NEW_CUSTOMIZATION_EXTENSION_SETTINGS only names extensions that exist in the catalog", () => {
    const packagesDir = path.resolve(__dirname, "../../../../packages");
    const catalogIds = fs
      .readdirSync(packagesDir)
      .map((dir) => path.join(packagesDir, dir, "extension.json"))
      .filter((file) => fs.existsSync(file))
      .map(
        (file) =>
          (JSON.parse(fs.readFileSync(file, "utf8")) as { id: string }).id
      );

    for (const id of Object.keys(NEW_CUSTOMIZATION_EXTENSION_SETTINGS)) {
      expect(catalogIds).toContain(id);
    }
  });

  it("lightenColor() moves a color's lightness toward white by the given amount", () => {
    const [r1, g1, b1] = hexToRgbTuple(lightenColor("#000000", 0.5));
    expect(r1).toBeGreaterThan(0);
    expect(r1).toBeLessThan(255);
    expect(r1).toBe(g1);
    expect(g1).toBe(b1);

    expect(lightenColor("#ffffff", 0.5)).toBe("#ffffff");

    const [r2, g2, b2] = hexToRgbTuple(lightenColor("#e07b4c", 0.35));
    // Lightening moves every channel toward 255, never past it.
    expect(r2).toBeGreaterThanOrEqual(0xe0);
    expect(g2).toBeGreaterThanOrEqual(0x7b);
    expect(b2).toBeGreaterThanOrEqual(0x4c);
    expect(r2).toBeLessThanOrEqual(255);
    expect(g2).toBeLessThanOrEqual(255);
    expect(b2).toBeLessThanOrEqual(255);
  });

  it("findContrastIssues() measures colors written as names, rgb() and hsl(), and lists the ones it can't measure", () => {
    const theme = {
      ...LIGHT_THEME,
      variables: {
        ...LIGHT_THEME.variables,
        primaryColor: "yellow",
        primaryFontColor: "white",
        dangerColor: "rgb(255, 255, 0)",
        dangerFontColor: "hsl(0deg 0% 100%)",
        secondaryColor: "rgba(250, 221, 209, 0.5)",
      },
    };
    const issues = findContrastIssues(theme, LIGHT_THEME);
    expect(issues.map((i) => i.label)).toEqual(
      expect.arrayContaining([
        "Primary text on primary",
        "Danger text on danger",
      ])
    );
    expect(
      issues.find((i) => i.label === "Primary text on primary")
    ).toMatchObject({ foregroundColor: "#ffffff", backgroundColor: "#ffff00" });
    // A see-through color takes part of its look from what's behind it.
    expect(findUnmeasuredContrastPairs(theme, LIGHT_THEME)).toEqual(
      expect.arrayContaining(["Secondary text on secondary"])
    );
    expect(toHexColor("rgba(0, 0, 0, 0.5)")).toBeNull();
    expect(toHexColor("transparent")).toBeNull();
    expect(toHexColor("RebeccaPurple")).toBe("#663399");
  });

  it("findContrastIssues() with a base leaves out pairs that are all the base's own colors", () => {
    // The stock Light theme's orange falls short itself, so without a base
    // its pairs are flagged.
    expect(findContrastIssues(LIGHT_THEME).length).toBeGreaterThan(0);
    expect(findContrastIssues(LIGHT_THEME, LIGHT_THEME)).toEqual([]);
    const changed = {
      ...LIGHT_THEME,
      variables: { ...LIGHT_THEME.variables, secondaryColor: "#f0c0a8" },
    };
    expect(
      findContrastIssues(changed, LIGHT_THEME).map((i) => i.label)
    ).toContain("Primary on secondary (selected tabs)");
  });

  it("getContrastRatio() returns 21:1 for black on white and 1:1 for identical colors", () => {
    expect(getContrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 1);
    expect(getContrastRatio("#ffffff", "#000000")).toBeCloseTo(21, 1);
    expect(getContrastRatio("#808080", "#808080")).toBeCloseTo(1, 5);
  });

  it("getReadableWordsOfJesusColor() keeps the standard red on a light background", () => {
    expect(getReadableWordsOfJesusColor("#fff59d")).toBe("#c00");
  });

  it("getReadableWordsOfJesusColor() returns a readable red on light and dark backgrounds", () => {
    for (const background of ["#ea80fc", "#ef9a9a", "#6b3434", "#1e3a8a"]) {
      const red = getReadableWordsOfJesusColor(background);
      expect(red).toBeDefined();
      expect(getContrastRatio(red!, background)).toBeGreaterThanOrEqual(
        MIN_READABLE_CONTRAST_RATIO
      );
    }
  });

  it("getReadableWordsOfJesusColor() falls back to the highest-contrast red on a mid-tone background", () => {
    // No red reaches the AA minimum on this mid-tone red.
    const red = getReadableWordsOfJesusColor("#c04040");
    expect(getContrastRatio(red!, "#c04040")).toBeGreaterThan(
      getContrastRatio("#c00", "#c04040")
    );
    expect(getContrastRatio(red!, "#c04040")).toBeGreaterThanOrEqual(
      getContrastRatio("#ffc0c0", "#c04040")
    );
  });

  it("getReadableWordsOfJesusColor() returns undefined for a non-hex color", () => {
    expect(getReadableWordsOfJesusColor("rebeccapurple")).toBeUndefined();
  });

  it("getContrastRatio() is symmetric regardless of argument order", () => {
    const a = getContrastRatio("#e07b4c", "#ffffff");
    const b = getContrastRatio("#ffffff", "#e07b4c");
    expect(a).toBeCloseTo(b, 10);
  });

  it("getContrastRatio() reports low contrast for two similar mid-tones, and high contrast for black on white", () => {
    // Two adjacent grays are hard to tell apart — well under the AA minimum.
    expect(getContrastRatio("#888888", "#999999")).toBeLessThan(
      MIN_READABLE_CONTRAST_RATIO
    );
    // Black text on white is the maximum possible ratio, always sufficient.
    expect(getContrastRatio("#000000", "#ffffff")).toBeGreaterThan(
      MIN_READABLE_CONTRAST_RATIO
    );
  });

  it("CUSTOMIZATION_CONTRAST_PAIRS pairs primaryFontColor with primaryColor (and other real foreground/background field pairs)", () => {
    const primaryPair = CUSTOMIZATION_CONTRAST_PAIRS.find(
      (p) => p.foreground === "primaryFontColor"
    );
    expect(primaryPair?.background).toBe("primaryColor");
    expect(
      CUSTOMIZATION_CONTRAST_PAIRS.find(
        (p) => p.foreground === "dangerFontColor"
      )?.background
    ).toBe("dangerColor");

    // Every pair references two fields that actually exist in the
    // customization color field list — guards against a typo'd key that
    // would silently make a pair's contrast check a no-op.
    const knownKeys = new Set(CUSTOMIZATION_COLOR_FIELDS.map((f) => f.key));
    for (const pair of CUSTOMIZATION_CONTRAST_PAIRS) {
      expect(knownKeys.has(pair.foreground)).toBe(true);
      expect(knownKeys.has(pair.background)).toBe(true);
    }
  });

  it("getContrastRatio() correctly flags a real low-contrast pair in the built-in Light preset (white text on the branded primary orange)", async () => {
    // Not every shipped color pair clears strict AA (4.5:1) — this is a
    // real, known shortfall in the Light preset's own primary button
    // styling, not a customization-introduced regression. Asserting it
    // here (rather than that every pair passes) proves the detection
    // itself works correctly against real theme data, without coupling
    // this suite to a design decision outside this feature's scope.
    const { theme } = createManager();
    const light = theme.themes.value.find((t) => t.id === "light")!;
    const ratio = getContrastRatio(
      light.variables.primaryFontColor,
      light.variables.primaryColor
    );
    expect(ratio).toBeLessThan(MIN_READABLE_CONTRAST_RATIO);
  });

  it("buildBibleThemeFromCustomizationTheme() returns the base preset unchanged when the variant has no overrides", async () => {
    const { manager, theme } = createManager();
    const created = await manager.create();
    const lightPreset = theme.themes.value.find((t) => t.id === "light")!;

    const resolved = buildBibleThemeFromCustomizationTheme(
      created.variants[0]!,
      lightPreset
    );

    expect(resolved.variables).toEqual(lightPreset.variables);
    expect(resolved.highlightColors).toEqual(lightPreset.highlightColors);
  });

  it("buildBibleThemeFromCustomizationTheme() layers explicit overrides onto the base preset, leaving everything else from the preset", async () => {
    const { manager, theme } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    const variantId = created.variants[0]!.id;
    manager.setEditingVariantColor(variantId, "readerBackground", "#000000");
    manager.setEditingVariantHighlightColor(variantId, "yellow", {
      color: "#123456",
    });
    const variant = manager.editingCustomization.value!.variants[0]!;
    const lightPreset = theme.themes.value.find((t) => t.id === "light")!;

    const resolved = buildBibleThemeFromCustomizationTheme(
      variant,
      lightPreset
    );

    expect(resolved.variables.readerBackground).toBe("#000000");
    // A field never touched by the user still falls through to the preset.
    expect(resolved.variables.primaryColor).toBe(
      lightPreset.variables.primaryColor
    );
    expect(resolved.highlightColors.yellow?.color).toBe("#123456");
    // The rest of that same highlight id's fields, and every other id,
    // still come from the preset — this is a per-id merge, not a
    // wholesale replace.
    expect(resolved.highlightColors.yellow?.fontColor).toBe(
      lightPreset.highlightColors.yellow.fontColor
    );
    expect(resolved.highlightColors.green).toEqual(
      lightPreset.highlightColors.green
    );
  });

  it("resolveVariantBaseTheme() resolves a variant's baseTheme id to the matching preset, falling back to the viewer's current preset for an unrecognized id", async () => {
    const { manager, theme } = createManager();
    const darkPreset = theme.themes.value.find((t) => t.id === "dark")!;
    const created = await manager.create();
    manager.startEditing(created.id);
    const variantId = created.variants[0]!.id;
    manager.applyPresetToEditingVariant(variantId, "dark");
    const variant = manager.editingCustomization.value!.variants[0]!;

    expect(manager.resolveVariantBaseTheme(variant)).toBe(darkPreset);
    expect(
      manager.resolveVariantBaseTheme({
        ...variant,
        baseTheme: "not-a-real-preset-id",
      })
    ).toBe(theme.basePresetTheme.value);
  });

  it("resetEditingVariantField() removes a color/font override, reverting it to inherit from the base preset", async () => {
    const { manager, theme } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    const variantId = created.variants[0]!.id;
    manager.setEditingVariantColor(variantId, "readerBackground", "#000000");
    const lightPreset = theme.themes.value.find((t) => t.id === "light")!;

    manager.resetEditingVariantField(variantId, "readerBackground");

    const variant = manager.editingCustomization.value!.variants[0]!;
    expect(variant.themes.readerBackground).toBeUndefined();
    const resolved = buildBibleThemeFromCustomizationTheme(
      variant,
      lightPreset
    );
    expect(resolved.variables.readerBackground).toBe(
      lightPreset.variables.readerBackground
    );
  });
  it("resetEditingVariantField() removes the book title font override and inherits from the base preset", async () => {
    const { manager, theme } = createManager();
    const created = await manager.create();
    const variantId = created.variants[0]!.id;

    manager.startEditing(created.id);

    const lightPreset = theme.themes.value.find((t) => t.id === "light")!;

    manager.setEditingVariantFont(
      variantId,
      "bookTitleFontFamily",
      "Roboto, sans-serif"
    );

    expect(
      manager.editingCustomization.value!.variants[0]!.themes
        .bookTitleFontFamily
    ).toBe("Roboto, sans-serif");

    // Selecting Default should remove the override, not save a special
    // "default" string or the Light theme's font as an explicit override.
    manager.resetEditingVariantField(variantId, "bookTitleFontFamily");

    const variant = manager.editingCustomization.value!.variants[0]!;

    expect(variant.themes).not.toHaveProperty("bookTitleFontFamily");

    const resolved = buildBibleThemeFromCustomizationTheme(
      variant,
      lightPreset
    );

    expect(resolved.variables.bookTitleFontFamily).toBe(
      lightPreset.variables.bookTitleFontFamily
    );
  });

  describe("heading fonts of a resolved theme", () => {
    const LORA = "Lora, sans-serif";
    const ROBOTO = "Roboto, sans-serif";

    async function resolveWithFonts(fonts: Record<string, string>) {
      const { manager, theme } = createManager();
      const created = await manager.create();
      const base = theme.themes.value.find((t) => t.id === "light")!;
      const { variables } = buildBibleThemeFromCustomizationTheme(
        { ...created.variants[0]!, themes: fonts },
        base
      );
      return { variables, base: base.variables };
    }

    it("follow the verse font when the branding sets only that", async () => {
      const { variables, base } = await resolveWithFonts({
        verseFontFamily: LORA,
      });

      expect(variables.verseFontFamily).toBe(LORA);
      expect(variables.bookTitleFontFamily).toBe(LORA);
      expect(variables.chapterHeadingFontFamily).toBe(LORA);
      expect(variables.hebrewSubtitleFontFamily).toBe(LORA);
      expect(variables.fontFamily).toBe(base.fontFamily);
    });

    it("keep a heading font the branding sets itself", async () => {
      const { variables } = await resolveWithFonts({
        verseFontFamily: LORA,
        bookTitleFontFamily: ROBOTO,
      });

      expect(variables.bookTitleFontFamily).toBe(ROBOTO);
      expect(variables.chapterHeadingFontFamily).toBe(LORA);
    });

    it("stay the base theme's when the branding sets no verse font", async () => {
      const { variables, base } = await resolveWithFonts({
        primaryColor: "#123456",
      });

      expect(variables.bookTitleFontFamily).toBe(base.bookTitleFontFamily);
      expect(variables.chapterHeadingFontFamily).toBe(
        base.chapterHeadingFontFamily
      );
    });
  });

  it("resetEditingVariantHighlightColor() removes all of a highlight id's overrides, reverting it to inherit from the base preset", async () => {
    const { manager, theme } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    const variantId = created.variants[0]!.id;
    manager.setEditingVariantHighlightColor(variantId, "yellow", {
      color: "#123456",
      fontColor: "#abcdef",
    });
    const lightPreset = theme.themes.value.find((t) => t.id === "light")!;

    manager.resetEditingVariantHighlightColor(variantId, "yellow");

    const variant = manager.editingCustomization.value!.variants[0]!;
    expect(variant.highlightColors.yellow).toBeUndefined();
    const resolved = buildBibleThemeFromCustomizationTheme(
      variant,
      lightPreset
    );
    expect(resolved.highlightColors.yellow).toEqual(
      lightPreset.highlightColors.yellow
    );
  });

  it("previewEditingVariantColor updates activeResolvedTheme live without persisting or auto-saving", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    const variantId = created.variants[0]!.id;
    manager.startEditing(created.id);
    recordDataMock.mockClear();

    manager.previewEditingVariantColor(variantId, "primaryColor", "#abcdef");

    expect(manager.activeResolvedTheme.value?.variables.primaryColor).toBe(
      "#abcdef"
    );
    expect(
      manager.editingCustomization.value?.variants[0]?.themes.primaryColor
    ).toBeUndefined();
    expect(recordDataMock).not.toHaveBeenCalled();
  });

  it("clearPreviewEditingVariantColor discards the preview and restores the real resolved value", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    const variantId = created.variants[0]!.id;
    manager.startEditing(created.id);
    const original = manager.activeResolvedTheme.value?.variables.primaryColor;

    manager.previewEditingVariantColor(variantId, "primaryColor", "#abcdef");
    manager.clearPreviewEditingVariantColor(variantId, "primaryColor");

    expect(manager.activeResolvedTheme.value?.variables.primaryColor).toBe(
      original
    );
  });

  it("setEditingVariantColor clears any pending preview, so the just-saved color actually shows", async () => {
    // Without clearing the preview, resolveEditingVariantTheme would keep
    // layering it on top of the fresh commit and the swatch would still
    // show the old drag value instead of the color that was just confirmed.
    const { manager } = createManager();
    const created = await manager.create();
    const variantId = created.variants[0]!.id;
    manager.startEditing(created.id);

    manager.previewEditingVariantColor(
      variantId,
      "readerBackground",
      "#abcdef"
    );
    manager.setEditingVariantColor(variantId, "readerBackground", "#123456");

    expect(manager.activeResolvedTheme.value?.variables.readerBackground).toBe(
      "#123456"
    );
  });

  it("previewEditingVariantHighlightColor updates only the previewed field, leaving the other field's real value alone", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    const variantId = created.variants[0]!.id;
    manager.startEditing(created.id);
    const originalFontColor =
      manager.activeResolvedTheme.value?.highlightColors.yellow?.fontColor;

    manager.previewEditingVariantHighlightColor(variantId, "yellow", {
      color: "#ff00ff",
    });

    expect(
      manager.activeResolvedTheme.value?.highlightColors.yellow?.color
    ).toBe("#ff00ff");
    expect(
      manager.activeResolvedTheme.value?.highlightColors.yellow?.fontColor
    ).toBe(originalFontColor);
    expect(
      manager.editingCustomization.value?.variants[0]?.highlightColors.yellow
    ).toBeUndefined();
  });

  it("clearPreviewEditingVariantHighlightField discards only the named field, leaving a preview on the other field intact", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    const variantId = created.variants[0]!.id;
    manager.startEditing(created.id);

    manager.previewEditingVariantHighlightColor(variantId, "yellow", {
      color: "#ff00ff",
      fontColor: "#00ff00",
    });
    manager.clearPreviewEditingVariantHighlightField(
      variantId,
      "yellow",
      "color"
    );

    expect(
      manager.activeResolvedTheme.value?.highlightColors.yellow?.color
    ).not.toBe("#ff00ff");
    expect(
      manager.activeResolvedTheme.value?.highlightColors.yellow?.fontColor
    ).toBe("#00ff00");
  });

  it("setEditingVariantHighlightColor clears only the committed field's preview, so an in-progress drag on the other field survives", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    const variantId = created.variants[0]!.id;
    manager.startEditing(created.id);

    manager.previewEditingVariantHighlightColor(variantId, "yellow", {
      color: "#ff00ff",
    });
    manager.previewEditingVariantHighlightColor(variantId, "yellow", {
      fontColor: "#00ff00",
    });

    manager.setEditingVariantHighlightColor(variantId, "yellow", {
      color: "#123456",
    });

    expect(
      manager.activeResolvedTheme.value?.highlightColors.yellow?.color
    ).toBe("#123456");
    expect(
      manager.activeResolvedTheme.value?.highlightColors.yellow?.fontColor
    ).toBe("#00ff00");
  });

  it("buildCustomFontValue() builds a font-family CSS value with a sans-serif fallback", () => {
    expect(buildCustomFontValue("Lora")).toBe("Lora, sans-serif");
    expect(buildCustomFontValue("IBM Plex Sans")).toBe(
      "IBM Plex Sans, sans-serif"
    );
  });

  it("buildCustomFontValue() strips disallowed characters and collapses whitespace", () => {
    expect(buildCustomFontValue("  Lora  ")).toBe("Lora, sans-serif");
    expect(buildCustomFontValue("Lora<script>")).toBe("Lorascript, sans-serif");
    expect(buildCustomFontValue("Font;   Name")).toBe("Font Name, sans-serif");
  });

  it("buildCustomFontValue() returns an empty string for a blank or all-invalid name", () => {
    expect(buildCustomFontValue("")).toBe("");
    expect(buildCustomFontValue("   ")).toBe("");
    expect(buildCustomFontValue(";;;")).toBe("");
  });

  it('getFontPresetsForField() prepends a field-specific "Default" entry using the Light theme\'s own value, ahead of the named presets', () => {
    const chapterHeadingPresets = getFontPresetsForField(
      "chapterHeadingFontFamily"
    );
    expect(chapterHeadingPresets[0]).toEqual({
      name: "Default",
      value: "Plus Jakarta Sans, sans-serif",
    });
    expect(chapterHeadingPresets.slice(1)).toEqual([
      { name: "Newsreader", value: "Newsreader, serif" },
      { name: "System UI", value: "system-ui, sans-serif" },
      { name: "Roboto", value: "Roboto, sans-serif" },
      { name: "Open Sans", value: "Open Sans, sans-serif" },
      { name: "Playfair Display", value: "Playfair Display, serif" },
      { name: "Cormorant Garamond", value: "Cormorant Garamond, serif" },
      { name: "Plus Jakarta Sans", value: "Plus Jakarta Sans, sans-serif" },
      { name: "Lexend", value: "Lexend, sans-serif" },
    ]);

    // Different fields have different Light-theme defaults.
    expect(getFontPresetsForField("fontFamily")[0]).toEqual({
      name: "Default",
      value: "system-ui, sans-serif",
    });
    expect(getFontPresetsForField("bookTitleFontFamily")[0]).toEqual({
      name: "Default",
      value: "Newsreader, serif",
    });
  });

  it("startEditing() seeds editingCustomization from the persisted record, and no-ops for an unknown id", async () => {
    const { manager } = createManager();
    const created = await manager.create();

    manager.startEditing(created.id);
    expect(manager.editingCustomization.value).toEqual(created);

    manager.startEditing("customization_does_not_exist");
    // Still the previously-seeded draft — no-op leaves it untouched.
    expect(manager.editingCustomization.value).toEqual(created);
  });

  it("stopEditing() clears editingCustomization and editingVariantId", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    manager.editingVariantId.value = created.variants[0]!.id;

    manager.stopEditing();

    expect(manager.editingCustomization.value).toBeNull();
    expect(manager.editingVariantId.value).toBeNull();
  });

  it("draft mutators never call os.recordData synchronously — an explicit saveEditingCustomization() persists the accumulated edits", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    expect(recordDataMock).toHaveBeenCalledTimes(1);

    manager.startEditing(created.id);
    manager.updateEditingName("Renamed");
    manager.setEditingVariantColor(
      created.variants[0]!.id,
      "primaryColor",
      "#123456"
    );
    manager.addEditingVariant();
    manager.setEditingExtensionAvailability("ext.example", "auto-installed");

    // None of the draft edits above triggered a network write. (Each also
    // queues a debounced auto-save — see the "auto-save" tests below — but
    // that only fires after 5 quiet seconds, not synchronously.)
    expect(recordDataMock).toHaveBeenCalledTimes(1);
    expect(manager.customizations.value[0]?.name).toBe(created.name);

    await manager.saveEditingCustomization();

    expect(recordDataMock).toHaveBeenCalledTimes(2);
    const savedRecord = recordDataMock.mock.calls[1]?.[2];
    expect(savedRecord.name).toBe("Renamed");
    expect(savedRecord.variants[0].themes.primaryColor).toBe("#123456");
    expect(savedRecord.variants).toHaveLength(2);
    expect(savedRecord.extensionSettings).toEqual({
      ...NEW_CUSTOMIZATION_EXTENSION_SETTINGS,
      "ext.example": "auto-installed",
    });
    expect(manager.customizations.value[0]?.name).toBe("Renamed");
  });

  it("auto-saves the draft 5 seconds after an edit, with no manual save", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    recordDataMock.mockClear();
    vi.useFakeTimers();
    try {
      manager.updateEditingName("Auto-saved name");
      await vi.advanceTimersByTimeAsync(4000);
      expect(recordDataMock).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1000);

      expect(recordDataMock).toHaveBeenCalledTimes(1);
      expect(manager.customizations.value[0]?.name).toBe("Auto-saved name");
    } finally {
      vi.useRealTimers();
    }
  });

  it("rapid edits collapse into a single auto-save, 5 seconds after the last one", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    recordDataMock.mockClear();
    vi.useFakeTimers();
    try {
      manager.updateEditingName("A");
      await vi.advanceTimersByTimeAsync(3000);
      manager.updateEditingName("Ab");
      await vi.advanceTimersByTimeAsync(3000);
      manager.updateEditingName("Abc");

      // 3s after the last edit: the 5s debounce hasn't elapsed since it, so
      // the two earlier edits it superseded must not have snuck a save in.
      await vi.advanceTimersByTimeAsync(3000);
      expect(recordDataMock).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(2000);

      expect(recordDataMock).toHaveBeenCalledTimes(1);
      expect(manager.customizations.value[0]?.name).toBe("Abc");
    } finally {
      vi.useRealTimers();
    }
  });

  it("a manual save cancels a pending auto-save so the edit isn't persisted twice", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    recordDataMock.mockClear();
    vi.useFakeTimers();
    try {
      manager.updateEditingName("Manually saved");
      await manager.saveEditingCustomization();
      expect(recordDataMock).toHaveBeenCalledTimes(1);

      // The debounce timer the edit above queued must have been cancelled by
      // the manual save, so it must not fire a second, redundant write.
      await vi.advanceTimersByTimeAsync(5000);
      expect(recordDataMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stopEditing() flushes a pending auto-save before discarding the draft, so a recent edit isn't lost", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    recordDataMock.mockClear();

    manager.updateEditingName("Closed right after editing");
    manager.stopEditing();
    // Flush the microtask queue so the pending flush's persist() resolves.
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(recordDataMock).toHaveBeenCalledTimes(1);
    expect(manager.customizations.value[0]?.name).toBe(
      "Closed right after editing"
    );
    expect(manager.editingCustomization.value).toBeNull();
  });

  it("discardEditingCustomization() cancels a pending auto-save so a recent edit is never persisted", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    recordDataMock.mockClear();
    vi.useFakeTimers();
    try {
      manager.updateEditingName("Should be discarded");

      manager.discardEditingCustomization();
      // Advance well past the 5s debounce — the cancelled timer must never fire.
      await vi.advanceTimersByTimeAsync(6000);

      expect(recordDataMock).not.toHaveBeenCalled();
      expect(manager.customizations.value[0]?.name).toBe(created.name);
      expect(manager.editingCustomization.value).toBeNull();
      expect(manager.editingVariantId.value).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("discardEditingCustomization() no-ops when there is no open draft", async () => {
    const { manager } = createManager();
    await manager.create();

    expect(() => manager.discardEditingCustomization()).not.toThrow();
    expect(manager.editingCustomization.value).toBeNull();
  });

  it("hasUnsavedChanges reflects whether the draft has landed yet, and clears on save", async () => {
    const { manager } = createManager();
    const created = await manager.create();

    expect(manager.hasUnsavedChanges.value).toBe(false);

    manager.startEditing(created.id);
    // Seeding the draft from the persisted record alone isn't a change.
    expect(manager.hasUnsavedChanges.value).toBe(false);

    manager.updateEditingName("Renamed");
    expect(manager.hasUnsavedChanges.value).toBe(true);

    await manager.saveEditingCustomization();
    expect(manager.hasUnsavedChanges.value).toBe(false);

    manager.stopEditing();
    expect(manager.hasUnsavedChanges.value).toBe(false);
  });

  it("hasUnsavedChanges clears once a debounced auto-save lands, with no manual save", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    vi.useFakeTimers();
    try {
      manager.updateEditingName("Auto-saved");
      expect(manager.hasUnsavedChanges.value).toBe(true);

      await vi.advanceTimersByTimeAsync(5000);

      expect(manager.hasUnsavedChanges.value).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("saveEditingCustomization() no-ops when there is no open draft", async () => {
    const { manager } = createManager();
    await manager.create();
    recordDataMock.mockClear();

    await manager.saveEditingCustomization();

    expect(recordDataMock).not.toHaveBeenCalled();
  });

  it("saveEditingCustomization() no-ops when signed out", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    manager.updateEditingName("Renamed");
    recordDataMock.mockClear();
    login.userId.value = null;

    await manager.saveEditingCustomization();

    expect(recordDataMock).not.toHaveBeenCalled();
    expect(manager.customizations.value[0]?.name).toBe(created.name);
  });

  it("updateEditingName() updates the draft's name without persisting or touching the live theme", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);

    manager.updateEditingName("My colors");

    expect(manager.editingCustomization.value?.name).toBe("My colors");
    expect(manager.customizations.value[0]?.name).toBe(created.name);
  });

  it("updateEditingDefaultTranslationId() sets the draft's default translation without persisting, then persists it on save", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    expect(created.defaultTranslationId).toBeUndefined();
    manager.startEditing(created.id);

    manager.updateEditingDefaultTranslationId("NIV");

    expect(manager.editingCustomization.value?.defaultTranslationId).toBe(
      "NIV"
    );
    expect(
      manager.customizations.value[0]?.defaultTranslationId
    ).toBeUndefined();

    await manager.saveEditingCustomization();

    expect(manager.customizations.value[0]?.defaultTranslationId).toBe("NIV");
  });

  it("updateEditingDefaultTranslationId(null) clears a previously-set default translation", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    manager.updateEditingDefaultTranslationId("NIV");
    await manager.saveEditingCustomization();
    expect(manager.customizations.value[0]?.defaultTranslationId).toBe("NIV");

    manager.updateEditingDefaultTranslationId(null);
    await manager.saveEditingCustomization();

    expect(
      manager.customizations.value[0]?.defaultTranslationId
    ).toBeUndefined();
  });

  it("updateEditingDefaultTranslationId() no-ops when there is no open draft", async () => {
    const { manager } = createManager();
    await manager.create();

    manager.updateEditingDefaultTranslationId("NIV");

    expect(manager.editingCustomization.value).toBeNull();
  });

  it("load() accepts a persisted record that already carries a defaultTranslationId", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    manager.updateEditingDefaultTranslationId("ESV");
    await manager.saveEditingCustomization();
    const persisted = manager.customizations.value[0]!;

    listStudiosMock.mockResolvedValue({
      success: true,
      studios: [{ studioId: "studio-1", displayName: "Studio", role: "admin" }],
    });
    listAllDataByMarkerMock.mockResolvedValue({
      success: true,
      items: [{ address: persisted.id, data: persisted }],
    });
    await manager.load();

    expect(manager.customizations.value[0]?.defaultTranslationId).toBe("ESV");
  });

  it("setEditingExtensionAvailability() sets an id's availability on the draft without persisting", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    recordDataMock.mockClear();

    manager.setEditingExtensionAvailability("ext.example", "auto-installed");

    expect(manager.editingCustomization.value?.extensionSettings).toEqual({
      ...NEW_CUSTOMIZATION_EXTENSION_SETTINGS,
      "ext.example": "auto-installed",
    });
    expect(recordDataMock).not.toHaveBeenCalled();

    manager.setEditingExtensionAvailability("ext.example", "hidden");

    expect(manager.editingCustomization.value?.extensionSettings).toEqual({
      ...NEW_CUSTOMIZATION_EXTENSION_SETTINGS,
      "ext.example": "hidden",
    });
    expect(recordDataMock).not.toHaveBeenCalled();
  });

  it("setEditingExtensionAvailability() removes the entry when set to null, so the extension follows the default again", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    manager.setEditingExtensionAvailability("ext.example", "hidden");

    manager.setEditingExtensionAvailability("ext.example", null);

    expect(
      manager.editingCustomization.value?.extensionSettings
    ).not.toHaveProperty("ext.example");
  });

  it('setEditingExtensionAvailability() keeps an explicit "available" so it survives the default changing to hidden', async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    manager.setEditingExtensionAvailability("ext.kept", "available");
    manager.setEditingDefaultExtensionAvailability("hidden");
    await manager.saveEditingCustomization();

    expect(manager.getActiveExtensionAvailability("ext.kept")).toBe(
      "available"
    );
    expect(manager.getActiveExtensionAvailability("ext.unreviewed")).toBe(
      "hidden"
    );
  });

  it("getActiveExtensionAvailability() falls back to the customization's default for an extension with no entry, including one it has never seen", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    await manager.saveEditingCustomization();

    expect(manager.getActiveExtensionAvailability("ext.new")).toBe("available");

    manager.startEditing(created.id);
    manager.setEditingDefaultExtensionAvailability("hidden");
    await manager.saveEditingCustomization();

    expect(manager.getActiveExtensionAvailability("ext.new")).toBe("hidden");
  });

  it("setEditingDefaultExtensionAvailability() is saved with the customization", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    recordDataMock.mockClear();

    manager.setEditingDefaultExtensionAvailability("hidden");
    await manager.saveEditingCustomization();

    expect(recordDataMock).toHaveBeenCalledWith(
      "studio-1",
      created.id,
      expect.objectContaining({ defaultExtensionAvailability: "hidden" }),
      expect.anything()
    );
  });

  describe("extension set links", () => {
    const SET_URL = "https://files.example.com/set.json";

    it("addEditingExtensionSetUrl() saves the link and makes its extensions available, even under a hidden default", async () => {
      const { manager } = createManager();
      const created = await manager.create();
      manager.startEditing(created.id);
      manager.setEditingDefaultExtensionAvailability("hidden");
      recordDataMock.mockClear();

      manager.addEditingExtensionSetUrl(SET_URL, ["ext.linked"]);
      await manager.saveEditingCustomization();

      expect(recordDataMock).toHaveBeenCalledWith(
        "studio-1",
        created.id,
        expect.objectContaining({
          extensionSets: [{ url: SET_URL, extensionIds: ["ext.linked"] }],
          extensionSettings: expect.objectContaining({
            "ext.linked": "available",
          }),
        }),
        expect.anything()
      );
      expect(manager.activeExtensionSetUrls.value).toEqual([SET_URL]);
      expect(manager.getActiveExtensionAvailability("ext.linked")).toBe(
        "available"
      );
    });

    it("addEditingExtensionSetUrl() keeps an availability the author already chose, and adds new extensions to a link it already has", async () => {
      const { manager } = createManager();
      const created = await manager.create();
      manager.startEditing(created.id);
      manager.addEditingExtensionSetUrl(SET_URL, ["ext.linked"]);
      manager.setEditingExtensionAvailability("ext.linked", "auto-installed");

      manager.addEditingExtensionSetUrl(SET_URL, ["ext.linked", "ext.new"]);

      expect(manager.editingCustomization.value).toMatchObject({
        extensionSets: [
          { url: SET_URL, extensionIds: ["ext.linked", "ext.new"] },
        ],
        extensionSettings: {
          "ext.linked": "auto-installed",
          "ext.new": "available",
        },
      });
    });

    it("an auto-installed extension from a link is one the active customization installs", async () => {
      const { manager } = createManager();
      const created = await manager.create();
      manager.startEditing(created.id);
      manager.addEditingExtensionSetUrl(SET_URL, ["ext.linked"]);
      manager.setEditingExtensionAvailability("ext.linked", "auto-installed");
      await manager.saveEditingCustomization();

      expect(manager.activeExtensionIds.value).toContain("ext.linked");
    });

    it("removeEditingExtensionSetUrl() drops the link along with what it set for that link's extensions only", async () => {
      const { manager } = createManager();
      const created = await manager.create();
      manager.startEditing(created.id);
      manager.setEditingExtensionAvailability("ext.built-in", "hidden");
      manager.addEditingExtensionSetUrl(SET_URL, ["ext.linked"]);
      manager.setEditingExtensionAvailability("ext.linked", "auto-installed");
      manager.setEditingExtensionSettingDefault("ext.linked", "color", "red");

      // Nothing about what's at the link is needed: the record says what came
      // from it, so this works even when the link no longer loads.
      manager.removeEditingExtensionSetUrl(SET_URL);
      await manager.saveEditingCustomization();

      expect(manager.activeCustomization.value).toMatchObject({
        extensionSets: [],
        extensionSettings: { "ext.built-in": "hidden" },
      });
      expect(
        manager.activeCustomization.value?.extensionSettings
      ).not.toHaveProperty("ext.linked");
      expect(
        manager.activeCustomization.value?.extensionSettingDefaults
      ).toEqual({});
      expect(manager.activeExtensionIds.value).not.toContain("ext.linked");
      expect(manager.activeExtensionSetUrls.value).toEqual([]);
    });

    it("removeEditingExtensionSetUrl() keeps the settings of an extension another link also supplies", async () => {
      const OTHER_URL = "https://files.example.com/other-set.json";
      const { manager } = createManager();
      const created = await manager.create();
      manager.startEditing(created.id);
      manager.addEditingExtensionSetUrl(SET_URL, ["ext.shared", "ext.only"]);
      manager.addEditingExtensionSetUrl(OTHER_URL, ["ext.shared"]);
      manager.setEditingExtensionAvailability("ext.shared", "auto-installed");

      manager.removeEditingExtensionSetUrl(SET_URL);

      expect(manager.editingCustomization.value).toMatchObject({
        extensionSets: [{ url: OTHER_URL, extensionIds: ["ext.shared"] }],
        extensionSettings: { "ext.shared": "auto-installed" },
      });
    });

    it("load() treats a record saved before links existed as having none", async () => {
      listAllDataByMarkerMock.mockResolvedValue({
        success: true,
        items: [
          {
            address: "customization_pre-links",
            data: {
              id: "customization_pre-links",
              name: "Pre-links",
              variants: [
                {
                  id: "variant_a",
                  name: "Default",
                  themes: {},
                  createdAt: 1,
                  updatedAt: 1,
                },
              ],
              defaultVariantId: "variant_a",
              logoUrl: null,
              createdAt: 1,
              updatedAt: 1,
            },
          },
        ],
      });
      const { manager } = createManager();

      await manager.load();

      expect(manager.customizations.value[0]?.extensionSets).toEqual([]);
    });
  });

  it("setEditingDefaultExtensionAvailability() no-ops when there is no open draft", async () => {
    const { manager } = createManager();

    manager.setEditingDefaultExtensionAvailability("hidden");

    expect(manager.editingCustomization.value).toBeNull();
  });

  it("setEditingExtensionAvailability() no-ops when there is no open draft", async () => {
    const { manager } = createManager();

    manager.setEditingExtensionAvailability("ext.example", "hidden");

    expect(manager.editingCustomization.value).toBeNull();
  });

  it("setEditingExtensionSettingDefault() sets a default on the draft without persisting", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    recordDataMock.mockClear();

    manager.setEditingExtensionSettingDefault("ext.example", "greeting", "Hi");

    expect(
      manager.editingCustomization.value?.extensionSettingDefaults
    ).toEqual({ "ext.example": { greeting: "Hi" } });
    expect(
      manager.getActiveExtensionSettingDefault("ext.example", "greeting")
    ).toBe("Hi");
    expect(recordDataMock).not.toHaveBeenCalled();
  });

  it("clearEditingExtensionSettingDefault() removes a previously-set default", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    manager.setEditingExtensionSettingDefault("ext.example", "greeting", "Hi");

    manager.clearEditingExtensionSettingDefault("ext.example", "greeting");

    expect(
      manager.editingCustomization.value?.extensionSettingDefaults
    ).toEqual({ "ext.example": {} });
    expect(
      manager.getActiveExtensionSettingDefault("ext.example", "greeting")
    ).toBeUndefined();
  });

  it("clearEditingExtensionSettingDefault() no-ops when nothing was set", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);

    manager.clearEditingExtensionSettingDefault("ext.example", "greeting");

    expect(
      manager.editingCustomization.value?.extensionSettingDefaults
    ).toEqual({});
  });

  it("setEditingExtensionSettingDefault()/clearEditingExtensionSettingDefault() no-op when there is no open draft", async () => {
    const { manager } = createManager();

    manager.setEditingExtensionSettingDefault("ext.example", "greeting", "Hi");
    manager.clearEditingExtensionSettingDefault("ext.example", "greeting");

    expect(manager.editingCustomization.value).toBeNull();
  });

  it("getActiveExtensionSettingDefault() is undefined when nothing is active or no default is set there", async () => {
    const { manager } = createManager();

    expect(
      manager.getActiveExtensionSettingDefault("ext.example", "greeting")
    ).toBeUndefined();

    const created = await manager.create();
    manager.startEditing(created.id);

    expect(
      manager.getActiveExtensionSettingDefault("ext.example", "greeting")
    ).toBeUndefined();
  });

  it("setEditingVariantColor() re-derives secondary and tertiary from a new primary color while they're still following it, as shades text reads on", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    const variantId = created.variants[0]!.id;
    manager.startEditing(created.id);

    manager.setEditingVariantColor(variantId, "primaryColor", "#123456");
    const first = manager.editingCustomization.value?.variants[0]?.themes;
    // The old fixed shade put dark text on a mid blue.
    expect(first?.secondaryColor).not.toBe(
      lightenColor("#123456", SECONDARY_LIGHTEN_AMOUNT)
    );
    expect(
      getContrastRatio("#123456", first!.secondaryColor!)
    ).toBeGreaterThanOrEqual(MIN_READABLE_CONTRAST_RATIO);
    expect(
      getContrastRatio(
        LIGHT_THEME.variables.secondaryFontColor,
        first!.secondaryColor!
      )
    ).toBeGreaterThanOrEqual(MIN_READABLE_CONTRAST_RATIO);

    manager.setEditingVariantColor(variantId, "primaryColor", "#7c3aed");
    const second = manager.editingCustomization.value?.variants[0]?.themes;
    expect(second?.secondaryColor).not.toBe(first?.secondaryColor);
    expect(second?.tertiaryColor).not.toBe(first?.tertiaryColor);
    expect(
      getContrastRatio("#7c3aed", second!.secondaryColor!)
    ).toBeGreaterThanOrEqual(MIN_READABLE_CONTRAST_RATIO);
  });

  it("setEditingVariantColor() still re-derives shades saved by the older fixed lightening", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    const variantId = created.variants[0]!.id;
    manager.startEditing(created.id);
    manager.setEditingVariantColor(
      variantId,
      "secondaryColor",
      lightenColor("#123456", SECONDARY_LIGHTEN_AMOUNT)
    );
    manager.setEditingVariantColor(
      variantId,
      "tertiaryColor",
      lightenColor("#123456", TERTIARY_LIGHTEN_AMOUNT)
    );
    manager.setEditingVariantColor(variantId, "primaryColor", "#123456");
    manager.setEditingVariantColor(variantId, "primaryColor", "#7c3aed");

    const themes = manager.editingCustomization.value?.variants[0]?.themes;
    expect(
      getContrastRatio("#7c3aed", themes!.secondaryColor!)
    ).toBeGreaterThanOrEqual(MIN_READABLE_CONTRAST_RATIO);
  });

  it("setEditingVariantColor() keeps secondary and tertiary following the primary color after the text color changes", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    const variantId = created.variants[0]!.id;
    manager.startEditing(created.id);

    manager.setEditingVariantColor(variantId, "primaryColor", "#123456");
    const blue = manager.editingCustomization.value!.variants[0]!.themes;
    manager.setEditingVariantColor(variantId, "fontColor", "#555555");
    manager.setEditingVariantColor(variantId, "primaryColor", "#6b21a8");

    const purple = manager.editingCustomization.value!.variants[0]!.themes;
    expect(purple.fontColor).toBe("#555555");
    expect(purple.secondaryColor).not.toBe(blue.secondaryColor);
    expect(purple.tertiaryColor).not.toBe(blue.tertiaryColor);
    expect(
      getContrastRatio("#555555", purple.secondaryColor!)
    ).toBeGreaterThanOrEqual(MIN_READABLE_CONTRAST_RATIO);
  });

  it("applyPresetToEditingVariant() moves the colors following the primary color to the new base", async () => {
    const { manager, theme } = createManager();
    const darkPreset = theme.themes.value.find((t) => t.id === "dark")!;
    const created = await manager.create();
    const variantId = created.variants[0]!.id;
    manager.startEditing(created.id);
    manager.setEditingVariantColor(variantId, "primaryColor", "#60a5fa");
    const light = manager.editingCustomization.value!.variants[0]!.themes;

    manager.applyPresetToEditingVariant(variantId, "dark");

    const dark = manager.editingCustomization.value!.variants[0]!.themes;
    expect(dark.primaryColor).toBe("#60a5fa");
    expect(dark.secondaryColor).not.toBe(light.secondaryColor);
    // The dark base's light text reads on the new, darker secondary.
    expect(
      getContrastRatio(
        darkPreset.variables.secondaryFontColor,
        dark.secondaryColor!
      )
    ).toBeGreaterThanOrEqual(MIN_READABLE_CONTRAST_RATIO);
  });

  it("setEditingVariantColor() leaves a manually-picked secondary/tertiary alone when the primary changes", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    const variantId = created.variants[0]!.id;
    manager.startEditing(created.id);

    manager.setEditingVariantColor(variantId, "secondaryColor", "#abcdef");
    manager.setEditingVariantColor(variantId, "primaryColor", "#123456");

    const updated = manager.editingCustomization.value?.variants[0];
    expect(updated?.themes.secondaryColor).toBe("#abcdef");
    expect(updated?.themes.tertiaryColor).toBeDefined();
    expect(updated?.themes.tertiaryColor).not.toBe("#abcdef");
  });

  it("setEditingVariantColor() on one variant never touches a sibling variant's colors", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    const variantA = manager.editingCustomization.value!.variants[0]!;
    const variantB = manager.addEditingVariant();
    expect(variantB).not.toBeNull();

    manager.setEditingVariantColor(variantA.id, "primaryColor", "#123456");

    const record = manager.editingCustomization.value!;
    const untouchedB = record.variants.find((v) => v.id === variantB!.id);
    expect(untouchedB?.themes).toEqual(variantB!.themes);
  });

  it("setEditingVariantColor() works generically for a newly-added color field (e.g. readerBackground), and persists it through save", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    const variantId = created.variants[0]!.id;
    manager.startEditing(created.id);

    manager.setEditingVariantColor(variantId, "readerBackground", "#f0f0f0");
    expect(
      manager.editingCustomization.value?.variants[0]?.themes.readerBackground
    ).toBe("#f0f0f0");
    // Not persisted yet.
    expect(
      manager.customizations.value[0]?.variants[0]?.themes.readerBackground
    ).not.toBe("#f0f0f0");

    await manager.saveEditingCustomization();

    expect(
      manager.customizations.value[0]?.variants[0]?.themes.readerBackground
    ).toBe("#f0f0f0");
  });

  it("setEditingVariantFont() sets a font-family value on the draft without persisting, then persists it on save", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    const variantId = created.variants[0]!.id;
    manager.startEditing(created.id);

    manager.setEditingVariantFont(
      variantId,
      "verseFontFamily",
      "Playfair Display, serif"
    );

    expect(
      manager.editingCustomization.value?.variants[0]?.themes.verseFontFamily
    ).toBe("Playfair Display, serif");
    expect(
      manager.customizations.value[0]?.variants[0]?.themes.verseFontFamily
    ).not.toBe("Playfair Display, serif");

    await manager.saveEditingCustomization();

    expect(
      manager.customizations.value[0]?.variants[0]?.themes.verseFontFamily
    ).toBe("Playfair Display, serif");
  });
  it("buildBibleThemeFromCustomizationTheme() preserves an explicit Newsreader book title font override", async () => {
    const { manager, theme } = createManager();
    const created = await manager.create();
    const variantId = created.variants[0]!.id;

    manager.startEditing(created.id);

    const lightPreset = theme.themes.value.find((t) => t.id === "light")!;

    manager.setEditingVariantFont(
      variantId,
      "bookTitleFontFamily",
      "Newsreader, serif"
    );

    const variant = manager.editingCustomization.value!.variants[0]!;

    // The actual font-family value must be stored, not a "default" marker.
    expect(variant.themes.bookTitleFontFamily).toBe("Newsreader, serif");

    const resolved = buildBibleThemeFromCustomizationTheme(
      variant,
      lightPreset
    );

    // The resolved theme must retain the explicitly selected font.
    expect(resolved.variables.bookTitleFontFamily).toBe("Newsreader, serif");
  });

  it("setEditingVariantFont() on one variant never touches a sibling variant's fonts", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    const variantA = manager.editingCustomization.value!.variants[0]!;
    const variantB = manager.addEditingVariant();
    expect(variantB).not.toBeNull();

    manager.setEditingVariantFont(
      variantA.id,
      "fontFamily",
      "Roboto, sans-serif"
    );

    const record = manager.editingCustomization.value!;
    const untouchedB = record.variants.find((v) => v.id === variantB!.id);
    expect(untouchedB?.themes).toEqual(variantB!.themes);
  });

  it("setEditingVariantHighlightColor() patches one highlight id's colors on the draft without persisting, then persists it on save", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    const variantId = created.variants[0]!.id;
    manager.startEditing(created.id);

    manager.setEditingVariantHighlightColor(variantId, "yellow", {
      color: "#123456",
    });

    expect(
      manager.editingCustomization.value?.variants[0]?.highlightColors.yellow
        ?.color
    ).toBe("#123456");
    expect(
      manager.customizations.value[0]?.variants[0]?.highlightColors.yellow
        ?.color
    ).not.toBe("#123456");

    await manager.saveEditingCustomization();

    expect(
      manager.customizations.value[0]?.variants[0]?.highlightColors.yellow
        ?.color
    ).toBe("#123456");
  });

  it("setEditingVariantHighlightColor() merges a patch onto the existing entry, leaving other fields for that same id alone", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    const variantId = created.variants[0]!.id;
    manager.startEditing(created.id);

    manager.setEditingVariantHighlightColor(variantId, "yellow", {
      color: "#123456",
    });
    // A second patch on the same id merges alongside the first field
    // rather than replacing the whole entry.
    manager.setEditingVariantHighlightColor(variantId, "yellow", {
      fontColor: "#abcdef",
    });

    expect(
      manager.editingCustomization.value?.variants[0]?.highlightColors.yellow
    ).toEqual({
      color: "#123456",
      fontColor: "#abcdef",
    });
  });

  it("setEditingVariantHighlightColor() on one variant never touches a sibling variant's highlight colors", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    const variantA = manager.editingCustomization.value!.variants[0]!;
    const variantB = manager.addEditingVariant();
    expect(variantB).not.toBeNull();

    manager.setEditingVariantHighlightColor(variantA.id, "yellow", {
      color: "#123456",
    });

    const record = manager.editingCustomization.value!;
    const untouchedB = record.variants.find((v) => v.id === variantB!.id);
    expect(untouchedB?.highlightColors).toEqual(variantB!.highlightColors);
  });

  it("setEditingVariantHighlightColor() no-ops when there is no open draft", async () => {
    const { manager } = createManager();
    const created = await manager.create();

    manager.setEditingVariantHighlightColor(created.variants[0]!.id, "yellow", {
      color: "#123456",
    });

    expect(manager.editingCustomization.value).toBeNull();
  });

  it("setEditingVariantFont() no-ops when there is no open draft", async () => {
    const { manager } = createManager();
    const created = await manager.create();

    manager.setEditingVariantFont(
      created.variants[0]!.id,
      "fontFamily",
      "Roboto, sans-serif"
    );

    expect(manager.editingCustomization.value).toBeNull();
  });

  it("merely creating a customization doesn't make it active — activeThemeOverrides stays empty until it's edited or linked", async () => {
    const { manager } = createManager();
    await manager.create();
    await manager.create();

    expect(manager.activeCustomization.value).toBeNull();
    expect(manager.activeThemeOverrides.value).toEqual({});
  });

  it("startEditing() immediately previews the draft's unsaved colors on the live theme without persisting them to the user's theme settings", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    const variantId = created.variants[0]!.id;
    manager.startEditing(created.id);
    manager.setEditingVariantColor(variantId, "primaryColor", "#111111");
    manager.setEditingVariantColor(variantId, "fontColor", "#222222");

    // Opening the editor is itself enough to become the active
    // customization — there's no separate "make it active" step.
    expect(manager.activeCustomization.value?.id).toBe(created.id);
    expect(manager.activeThemeOverrides.value.primaryColor).toBe("#111111");
    expect(manager.activeThemeOverrides.value.fontColor).toBe("#222222");
    expect(manager.activeThemeOverrides.value.secondaryColor).toBe(
      manager.editingCustomization.value?.variants[0]?.themes.secondaryColor
    );
  });

  it("activeHighlightOverrides reflects the active variant's highlight colors, and resets to {} once editing stops", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    const variantId = created.variants[0]!.id;
    manager.startEditing(created.id);

    // A newly created variant has no highlight overrides of its own yet —
    // everything is still inherited from its base preset.
    expect(manager.activeHighlightOverrides.value).toEqual({});

    manager.setEditingVariantHighlightColor(variantId, "yellow", {
      color: "#123456",
    });

    expect(manager.activeHighlightOverrides.value.yellow?.color).toBe(
      "#123456"
    );

    manager.stopEditing();

    expect(manager.activeHighlightOverrides.value).toEqual({});
  });

  it("activeCustomization switches to whichever customization is currently being edited", async () => {
    const { manager } = createManager();
    const first = await manager.create();
    const second = await manager.create();

    manager.startEditing(first.id);
    expect(manager.activeCustomization.value?.id).toBe(first.id);

    manager.startEditing(second.id);
    expect(manager.activeCustomization.value?.id).toBe(second.id);
  });

  it("stopEditing() resets the live theme's overrides", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    manager.setEditingVariantColor(
      created.variants[0]!.id,
      "secondaryColor",
      "#abcdef"
    );
    expect(manager.activeThemeOverrides.value.secondaryColor).toBe("#abcdef");

    manager.stopEditing();

    expect(manager.activeCustomization.value).toBeNull();
    expect(manager.activeThemeOverrides.value).toEqual({});
  });

  it("remove() erases the record and resets the live theme if it was being edited", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);

    await manager.remove(created.id);

    expect(eraseDataMock).toHaveBeenCalledWith("studio-1", created.id);
    expect(manager.customizations.value).toEqual([]);
    expect(manager.activeThemeOverrides.value).toEqual({});
  });

  it("remove() clears editingCustomization only when the removed id matches", async () => {
    const { manager } = createManager();
    const editing = await manager.create();
    const other = await manager.create();
    manager.startEditing(editing.id);

    await manager.remove(other.id);
    expect(manager.editingCustomization.value?.id).toBe(editing.id);

    await manager.remove(editing.id);
    expect(manager.editingCustomization.value).toBeNull();
  });

  it("remove() rejects and keeps the customization when its record can't be erased", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    eraseDataMock.mockResolvedValue({
      success: false,
      errorCode: "server_error",
      errorMessage: "",
    } as never);

    await expect(manager.remove(created.id)).rejects.toThrow("server_error");

    expect(manager.customizations.value.map((c) => c.id)).toEqual([created.id]);
  });

  it("remove() treats a record that's already gone as deleted", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    eraseDataMock.mockResolvedValue({
      success: false,
      errorCode: "data_not_found",
      errorMessage: "",
    } as never);

    await manager.remove(created.id);

    expect(manager.customizations.value).toEqual([]);
  });

  describe("a customization's sensitive proxies", () => {
    const pointer = {
      recordName: "user-1",
      address: "proxy-1",
      host: "api.example.com",
      defaultHost: "api.example.com",
      visibility: "public" as const,
      requestMapping: { "headers.authorization.bearer": "apiKey" },
      keys: ["apiKey"],
    };

    it("records a proxy on the draft and saves it straight away", async () => {
      recordDataMock.mockResolvedValue({ success: true });
      const { manager } = createManager();
      const created = await manager.create();
      manager.startEditing(created.id);

      const saved = await manager.setExtensionSensitiveProxy(
        created.id,
        "ext-1",
        "exampleApi",
        pointer
      );

      expect(saved).toBe(true);
      expect(recordDataMock).toHaveBeenLastCalledWith(
        "studio-1",
        created.id,
        expect.objectContaining({
          extensionSensitiveProxies: { "ext-1": { exampleApi: pointer } },
        }),
        { marker: CUSTOMIZATION_MARKER }
      );
      expect(
        manager.editingCustomization.value?.extensionSensitiveProxies
      ).toEqual({ "ext-1": { exampleApi: pointer } });
      expect(manager.hasUnsavedChanges.value).toBe(false);
    });

    it("leaves no unsaved changes when the clock ticks during the save", async () => {
      recordDataMock.mockResolvedValue({ success: true });
      const { manager } = createManager();
      const created = await manager.create();
      manager.startEditing(created.id);
      let now = Date.now();
      const dateNow = vi.spyOn(Date, "now").mockImplementation(() => ++now);

      try {
        const saved = await manager.setExtensionSensitiveProxy(
          created.id,
          "ext-1",
          "exampleApi",
          pointer
        );

        expect(saved).toBe(true);
        expect(manager.hasUnsavedChanges.value).toBe(false);
      } finally {
        dateNow.mockRestore();
      }
    });

    it("doesn't publish unsaved draft edits that are later discarded", async () => {
      recordDataMock.mockResolvedValue({ success: true });
      const { manager } = createManager();
      const created = await manager.create();
      manager.startEditing(created.id);
      manager.updateEditingName("Unsaved draft name");

      await manager.setExtensionSensitiveProxy(
        created.id,
        "ext-1",
        "exampleApi",
        pointer
      );
      manager.discardEditingCustomization();

      const written = recordDataMock.mock.calls.at(-1)![2];
      expect(written.name).toBe(created.name);
      expect(written.extensionSensitiveProxies).toEqual({
        "ext-1": { exampleApi: pointer },
      });
      expect(
        manager.customizations.value.find((c) => c.id === created.id)
      ).toEqual(written);
    });

    it("keeps the pointer when a draft save already in flight lands after it would have", async () => {
      // What the server holds: each write lands when its request resolves.
      const server: Record<string, { extensionSensitiveProxies: unknown }> = {};
      let releaseDraftSave = () => {};
      recordDataMock.mockImplementation(
        async (_record: string, address: string, data: never) => {
          server[address] = data;
          return { success: true };
        }
      );
      const { manager } = createManager();
      const created = await manager.create();
      manager.startEditing(created.id);
      manager.updateEditingName("Renamed");
      recordDataMock.mockImplementationOnce(
        (_record: string, address: string, data: never) =>
          new Promise((resolve) => {
            releaseDraftSave = () => {
              server[address] = data;
              resolve({ success: true });
            };
          })
      );
      const draftSave = manager.saveEditingCustomization();
      // The draft save has captured the draft, without the pointer.
      await Promise.resolve();

      const pointerWrite = manager.setExtensionSensitiveProxy(
        created.id,
        "ext-1",
        "exampleApi",
        pointer
      );
      for (let i = 0; i < 5; i++) {
        await Promise.resolve();
      }
      releaseDraftSave();
      await draftSave;

      expect(await pointerWrite).toBe(true);
      expect(server[created.id]).toMatchObject({
        name: "Renamed",
        extensionSensitiveProxies: { "ext-1": { exampleApi: pointer } },
      });
    });

    it("takes the pointer back off the draft when its write fails", async () => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      recordDataMock.mockResolvedValue({ success: true });
      const { manager } = createManager();
      const created = await manager.create();
      manager.startEditing(created.id);
      recordDataMock.mockResolvedValue({
        success: false,
        errorCode: "not_authorized",
      });

      await manager.setExtensionSensitiveProxy(
        created.id,
        "ext-1",
        "exampleApi",
        pointer
      );

      expect(
        manager.editingCustomization.value?.extensionSensitiveProxies
      ).toEqual({});
    });

    it("reports a failed save", async () => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const { manager } = createManager();
      const created = await manager.create();
      recordDataMock.mockResolvedValue({
        success: false,
        errorCode: "not_authorized",
      });

      expect(
        await manager.setExtensionSensitiveProxy(
          created.id,
          "ext-1",
          "exampleApi",
          pointer
        )
      ).toBe(false);
    });

    it("remove() erases the customization's proxies before the record", async () => {
      recordDataMock.mockResolvedValue({ success: true });
      const eraseProxyMock = vi
        .spyOn(os, "eraseProxy")
        .mockResolvedValue({ success: true });
      const { manager } = createManager();
      const created = await manager.create();
      await manager.setExtensionSensitiveProxy(
        created.id,
        "ext-1",
        "exampleApi",
        pointer
      );

      await manager.remove(created.id);

      expect(eraseProxyMock).toHaveBeenCalledWith("user-1", "proxy-1");
      expect(eraseProxyMock.mock.invocationCallOrder[0]!).toBeLessThan(
        eraseDataMock.mock.invocationCallOrder[0]!
      );
      expect(manager.customizations.value).toEqual([]);
    });

    it("remove() rejects and keeps the customization when a proxy can't be erased", async () => {
      recordDataMock.mockResolvedValue({ success: true });
      vi.spyOn(os, "eraseProxy").mockResolvedValue({
        success: false,
        errorCode: "server_error",
        errorMessage: "",
      });
      const { manager } = createManager();
      const created = await manager.create();
      await manager.setExtensionSensitiveProxy(
        created.id,
        "ext-1",
        "exampleApi",
        pointer
      );

      await expect(manager.remove(created.id)).rejects.toThrow("server_error");

      expect(eraseDataMock).not.toHaveBeenCalled();
      expect(manager.customizations.value.map((c) => c.id)).toEqual([
        created.id,
      ]);
    });
  });

  it("create() defaults logoUrl to null", async () => {
    const { manager } = createManager();

    const created = await manager.create();

    expect(created.logoUrl).toBeNull();
  });

  it("uploadLogo() uploads the file, stages the URL on the draft, and immediately persists it", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    recordDataMock.mockClear();
    const file = new File(["fake image bytes"], "logo.png", {
      type: "image/png",
    });

    await manager.uploadLogo(file);

    expect(recordFileMock).toHaveBeenCalledWith("studio-1", file, {
      mimeType: "image/png",
      marker: CUSTOMIZATION_MARKER,
    });
    expect(manager.editingCustomization.value?.logoUrl).toBe(
      "https://files.example.com/logo.png"
    );
    expect(recordDataMock).toHaveBeenCalledTimes(1);
    expect(manager.customizations.value[0]?.logoUrl).toBe(
      "https://files.example.com/logo.png"
    );
  });

  it("removeEditingLogo() clears the draft's logo URL and immediately persists it", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    const file = new File(["fake image bytes"], "logo.png", {
      type: "image/png",
    });
    await manager.uploadLogo(file);
    recordDataMock.mockClear();

    await manager.removeEditingLogo();

    expect(manager.editingCustomization.value?.logoUrl).toBeNull();
    expect(recordDataMock).toHaveBeenCalledTimes(1);
    expect(manager.customizations.value[0]?.logoUrl).toBeNull();
  });

  describe("app icons", () => {
    const LOGO = "https://files.example.com/logo.png";

    /** Waits for the icons made after a save to be saved too. */
    const iconsSaved = (manager: ReturnType<typeof createManager>["manager"]) =>
      vi.waitFor(() =>
        expect(manager.customizations.value[0]?.appIcons).toBeDefined()
      );

    /** Waits until making the icons has failed and been given up on. */
    const iconsGivenUp = () =>
      vi.waitFor(() =>
        expect(warnSpy).toHaveBeenCalledWith(
          "Couldn't make app icons from the logo:",
          expect.anything()
        )
      );

    /** Each upload gets its own address, named after its order. */
    function numberedUploads() {
      let count = 0;
      recordFileMock.mockImplementation(async () => ({
        success: true,
        url:
          count++ === 0
            ? LOGO
            : `https://files.example.com/icon-${count - 1}.png`,
      }));
    }

    it("uploadLogo() makes the logo's app icons, saves them to the branding's files and records them on it", async () => {
      iconsDrawn();
      numberedUploads();
      const { manager } = createManager();
      const created = await manager.create();
      manager.startEditing(created.id);

      await manager.uploadLogo(
        new File(["logo"], "logo.png", { type: "image/png" })
      );
      await iconsSaved(manager);

      const [endpoint, init] = iconsFetch.mock.calls[0]!;
      expect(String(endpoint)).toBe(
        new URL("/api/branding-icons", window.location.href).href
      );
      expect(init).toMatchObject({ method: "POST" });
      expect(JSON.parse(init.body)).toEqual({ logoUrl: LOGO });

      const iconUploads = recordFileMock.mock.calls.slice(1);
      expect(iconUploads).toHaveLength(BRANDING_ICONS.length);
      for (const [recordName, blob, options] of iconUploads) {
        expect(recordName).toBe("studio-1");
        expect(options).toEqual({
          mimeType: "image/png",
          marker: CUSTOMIZATION_MARKER,
        });
        expect(await (blob as Blob).text()).toMatch(/^png .*\.png$/);
      }

      const saved = manager.customizations.value[0]!;
      expect(saved.logoUrl).toBe(LOGO);
      expect(saved.appIcons?.logoUrl).toBe(LOGO);
      expect(Object.keys(saved.appIcons!.files).sort()).toEqual(
        BRANDING_ICONS.map((icon) => icon.file).sort()
      );
      expect(new Set(Object.values(saved.appIcons!.files)).size).toBe(
        BRANDING_ICONS.length
      );
      expect(recordDataMock).toHaveBeenLastCalledWith(
        "studio-1",
        created.id,
        expect.objectContaining({ appIcons: saved.appIcons }),
        expect.anything()
      );
      // The open editor has them too, so its next save keeps them.
      expect(manager.editingCustomization.value?.appIcons).toEqual(
        saved.appIcons
      );
    });

    it("saves the logo without waiting for its icons", async () => {
      iconsFetch.mockImplementation(() => new Promise<Response>(() => {}));
      const { manager } = createManager();
      const created = await manager.create();
      manager.startEditing(created.id);

      await manager.uploadLogo(
        new File(["logo"], "logo.png", { type: "image/png" })
      );

      expect(iconsFetch).toHaveBeenCalledTimes(1);
      expect(manager.customizations.value[0]!.logoUrl).toBe(LOGO);
      expect(manager.customizations.value[0]!.appIcons).toBeUndefined();
    });

    it("tries again on the next save when the server was busy", async () => {
      iconsFetch.mockImplementationOnce(
        async () =>
          new Response(JSON.stringify({ success: false, errorCode: "busy" }), {
            status: 503,
          })
      );
      numberedUploads();
      const { manager } = createManager();
      const created = await manager.create();
      manager.startEditing(created.id);
      await manager.uploadLogo(
        new File(["logo"], "logo.png", { type: "image/png" })
      );
      await iconsGivenUp();
      expect(manager.customizations.value[0]!.appIcons).toBeUndefined();

      iconsDrawn();
      manager.updateEditingName("Renamed");
      await manager.saveEditingCustomization();
      await iconsSaved(manager);

      expect(iconsFetch).toHaveBeenCalledTimes(2);
      expect(manager.customizations.value[0]!.name).toBe("Renamed");
    });

    it("doesn't save icons for a logo that was replaced while they were made", async () => {
      iconsDrawn();
      const draw = iconsFetch.getMockImplementation()!;
      const pending: (() => void)[] = [];
      iconsFetch.mockImplementation(
        (...args: unknown[]) =>
          new Promise<Response>((resolve) => {
            pending.push(() => resolve(draw(...args)));
          })
      );
      const { manager } = createManager();
      const created = await manager.create();
      manager.startEditing(created.id);
      await manager.uploadLogo(
        new File(["logo"], "logo.png", { type: "image/png" })
      );
      recordFileMock.mockResolvedValue({
        success: true,
        url: "https://files.example.com/second.png",
      });
      await manager.uploadLogo(
        new File(["logo 2"], "logo.png", { type: "image/png" })
      );
      await vi.waitFor(() => expect(pending).toHaveLength(2));

      // The first logo's icons arrive while the second's are still drawing.
      pending[0]!();
      await vi.waitFor(() => expect(recordFileMock).toHaveBeenCalledTimes(7));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(manager.customizations.value[0]!.appIcons).toBeUndefined();

      pending[1]!();
      await iconsSaved(manager);
      expect(manager.customizations.value[0]!.appIcons?.logoUrl).toBe(
        "https://files.example.com/second.png"
      );
    });

    it("still saves the logo when its icons can't be made, and doesn't ask again on every save", async () => {
      const { manager } = createManager();
      const created = await manager.create();
      manager.startEditing(created.id);

      await manager.uploadLogo(
        new File(["logo"], "logo.png", { type: "image/png" })
      );
      await iconsGivenUp();
      manager.updateEditingName("Renamed");
      await manager.saveEditingCustomization();

      const saved = manager.customizations.value[0]!;
      expect(saved.logoUrl).toBe(LOGO);
      expect(saved.name).toBe("Renamed");
      expect(saved.appIcons).toBeUndefined();
      expect(iconsFetch).toHaveBeenCalledTimes(1);
    });

    it("saves no icons when one of them fails to upload", async () => {
      iconsDrawn();
      let count = 0;
      recordFileMock.mockImplementation(async () =>
        count++ === 3
          ? { success: false }
          : { success: true, url: `https://files.example.com/${count}.png` }
      );
      const { manager } = createManager();
      const created = await manager.create();
      manager.startEditing(created.id);

      await manager.uploadLogo(
        new File(["logo"], "logo.png", { type: "image/png" })
      );
      await iconsGivenUp();

      expect(manager.customizations.value[0]!.logoUrl).toBe(
        "https://files.example.com/1.png"
      );
      expect(manager.customizations.value[0]!.appIcons).toBeUndefined();
    });

    it("makes the icons for a logo set before icons existed on the branding's next save", async () => {
      iconsDrawn();
      numberedUploads();
      recordFileMock.mockImplementationOnce(async () => ({
        success: true,
        url: "https://files.example.com/icon-a.png",
      }));
      const { manager } = createManager();
      const created = await manager.create();
      manager.startEditing(created.id);
      // As opened from an earlier save: a logo, and no icons.
      manager.editingCustomization.value = {
        ...manager.editingCustomization.value!,
        logoUrl: LOGO,
      };

      manager.updateEditingName("Renamed later");
      await manager.saveEditingCustomization();
      await iconsSaved(manager);

      const saved = manager.customizations.value[0]!;
      expect(saved.name).toBe("Renamed later");
      expect(saved.appIcons?.logoUrl).toBe(LOGO);
      expect(Object.keys(saved.appIcons!.files)).toHaveLength(
        BRANDING_ICONS.length
      );
    });

    it("doesn't make the icons again once the branding has them for its logo", async () => {
      iconsDrawn();
      numberedUploads();
      const { manager } = createManager();
      const created = await manager.create();
      manager.startEditing(created.id);
      await manager.uploadLogo(
        new File(["logo"], "logo.png", { type: "image/png" })
      );
      await iconsSaved(manager);
      iconsFetch.mockClear();
      recordFileMock.mockClear();

      manager.updateEditingName("Renamed");
      await manager.saveEditingCustomization();

      expect(iconsFetch).not.toHaveBeenCalled();
      expect(recordFileMock).not.toHaveBeenCalled();
      expect(manager.customizations.value[0]!.appIcons?.logoUrl).toBe(LOGO);
    });

    it("removeEditingLogo() takes the icons off too", async () => {
      iconsDrawn();
      numberedUploads();
      const { manager } = createManager();
      const created = await manager.create();
      manager.startEditing(created.id);
      await manager.uploadLogo(
        new File(["logo"], "logo.png", { type: "image/png" })
      );
      await iconsSaved(manager);

      await manager.removeEditingLogo();

      const saved = manager.customizations.value[0]!;
      expect(saved.logoUrl).toBeNull();
      expect(saved.appIcons).toBeUndefined();
    });
  });

  describe("a theme's own logo", () => {
    const DEFAULT_LOGO = "https://files.example.com/default.png";
    const LIGHT_LOGO = "https://files.example.com/light.png";
    const DARK_LOGO = "https://files.example.com/dark.png";
    const pngFile = () =>
      new File(["fake image bytes"], "logo.png", { type: "image/png" });

    async function uploadAs(
      manager: ReturnType<typeof createManager>["manager"],
      url: string,
      variantId?: string
    ) {
      recordFileMock.mockResolvedValueOnce({ success: true, url });
      await manager.uploadLogo(pngFile(), variantId);
    }

    /** A customization being edited with a Light theme and a Dark theme, each its scheme's default. */
    async function editLightAndDark() {
      const setup = createManager();
      const created = await setup.manager.create();
      setup.manager.startEditing(created.id);
      const lightId = created.variants[0]!.id;
      const darkId = setup.manager.addEditingVariant()!.id;
      setup.manager.applyPresetToEditingVariant(darkId, DARK_THEME.id);
      setup.manager.setEditingDefaultVariant(darkId);
      return { ...setup, lightId, darkId };
    }

    it("uploadLogo(file, themeId) sets only that theme's logo, keeping the default one", async () => {
      const { manager, lightId, darkId } = await editLightAndDark();
      await uploadAs(manager, DEFAULT_LOGO);

      await uploadAs(manager, DARK_LOGO, darkId);

      const saved = manager.customizations.value[0]!;
      expect(saved.logoUrl).toBe(DEFAULT_LOGO);
      expect(saved.variants.find((v) => v.id === darkId)?.logoUrl).toBe(
        DARK_LOGO
      );
      expect(
        saved.variants.find((v) => v.id === lightId)?.logoUrl
      ).toBeUndefined();
    });

    it("removeEditingLogo(themeId) clears only that theme's logo", async () => {
      const { manager, darkId } = await editLightAndDark();
      await uploadAs(manager, DEFAULT_LOGO);
      await uploadAs(manager, DARK_LOGO, darkId);

      await manager.removeEditingLogo(darkId);

      const saved = manager.customizations.value[0]!;
      expect(saved.logoUrl).toBe(DEFAULT_LOGO);
      expect(saved.variants.find((v) => v.id === darkId)?.logoUrl).toBeNull();
    });

    it("uploadLogo(file, themeId) does nothing if the theme was deleted while the file uploaded", async () => {
      const { manager, darkId } = await editLightAndDark();
      let finishUpload: (value: { success: true; url: string }) => void = () =>
        undefined;
      recordFileMock.mockReturnValueOnce(
        new Promise((resolve) => {
          finishUpload = resolve;
        })
      );
      const upload = manager.uploadLogo(pngFile(), darkId);
      manager.removeEditingVariant(darkId);
      const draftWithoutTheme = manager.editingCustomization.value;
      recordDataMock.mockClear();

      finishUpload({ success: true, url: DARK_LOGO });
      await upload;

      expect(manager.editingCustomization.value).toBe(draftWithoutTheme);
      expect(recordDataMock).not.toHaveBeenCalled();
    });

    it("activeLogoUrl shows the theme in effect's own logo, else the default one", async () => {
      const { manager, darkId } = await editLightAndDark();
      await uploadAs(manager, DEFAULT_LOGO);
      await uploadAs(manager, DARK_LOGO, darkId);
      expect(manager.activeLogoUrl.value).toBe(DEFAULT_LOGO);

      settings.setThemeId(DARK_THEME.id);

      expect(manager.activeLogoUrl.value).toBe(DARK_LOGO);
    });

    it("activeLogoUrl is null with no customization active", () => {
      const { manager } = createManager();

      expect(manager.activeLogoUrl.value).toBeNull();
      expect(manager.activeSchemeLogoUrls.value).toBeNull();
    });

    it("activeSchemeLogoUrls gives the default Light and Dark themes' logos, whatever theme the viewer is on", async () => {
      const { manager, lightId, darkId } = await editLightAndDark();
      await uploadAs(manager, LIGHT_LOGO, lightId);
      await uploadAs(manager, DARK_LOGO, darkId);

      expect(manager.activeSchemeLogoUrls.value).toEqual({
        light: LIGHT_LOGO,
        dark: DARK_LOGO,
      });
      settings.setThemeId(DARK_THEME.id);
      expect(manager.activeSchemeLogoUrls.value).toEqual({
        light: LIGHT_LOGO,
        dark: DARK_LOGO,
      });
    });

    it("activeSchemeLogoUrls falls back to the default logo for a theme without its own", async () => {
      const { manager, darkId } = await editLightAndDark();
      await uploadAs(manager, DEFAULT_LOGO);
      await uploadAs(manager, DARK_LOGO, darkId);

      expect(manager.activeSchemeLogoUrls.value).toEqual({
        light: DEFAULT_LOGO,
        dark: DARK_LOGO,
      });
    });

    it("activeSchemeLogoBackdrops gives what each theme's sidebar puts behind its logo", async () => {
      const { manager, lightId, darkId } = await editLightAndDark();
      expect(manager.activeSchemeLogoBackdrops.value).toEqual({
        // The light preset's sidebar is see-through over its page.
        light: [
          LIGHT_THEME.variables.background,
          LIGHT_THEME.variables.sidebarBackground,
        ],
        dark: [
          DARK_THEME.variables.background,
          DARK_THEME.variables.sidebarBackground,
        ],
      });

      manager.setEditingVariantColor(lightId, "background", "#fdf6e3");
      manager.setEditingVariantColor(darkId, "sidebarBackground", "#202830");

      expect(manager.activeSchemeLogoBackdrops.value).toEqual({
        light: ["#fdf6e3", LIGHT_THEME.variables.sidebarBackground],
        dark: [DARK_THEME.variables.background, "#202830"],
      });
    });

    it("activeSchemeLogoBackdrops is null with no customization active", () => {
      const { manager } = createManager();

      expect(manager.activeSchemeLogoBackdrops.value).toBeNull();
    });
  });

  it("uploadLogo() persists the whole draft, including other unsaved edits, not just the logo", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    manager.updateEditingName("Renamed before logo upload");
    const file = new File(["fake image bytes"], "logo.png", {
      type: "image/png",
    });

    await manager.uploadLogo(file);

    expect(manager.customizations.value[0]?.name).toBe(
      "Renamed before logo upload"
    );
    expect(manager.customizations.value[0]?.logoUrl).toBe(
      "https://files.example.com/logo.png"
    );
  });

  function svgFile(name = "icon.svg", bytes = "<svg></svg>"): File {
    return new File([bytes], name, { type: "image/svg+xml" });
  }

  it("uploadIcon() uploads the SVG, sets it as that icon on the draft, and immediately persists it", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    recordDataMock.mockClear();
    recordFileMock.mockResolvedValue({
      success: true,
      url: "https://files.example.com/search.svg",
    });
    const file = svgFile();

    await manager.uploadIcon("search", file);

    expect(recordFileMock).toHaveBeenCalledWith("studio-1", file, {
      mimeType: "image/svg+xml",
      marker: CUSTOMIZATION_MARKER,
    });
    expect(recordDataMock).toHaveBeenCalledTimes(1);
    expect(manager.customizations.value[0]?.icons).toEqual({
      search: "https://files.example.com/search.svg",
    });
    expect(manager.activeIcons.value).toEqual({
      search: "https://files.example.com/search.svg",
    });
  });

  it("uploadIcon() keeps the draft's other custom icons", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    recordFileMock.mockResolvedValueOnce({
      success: true,
      url: "https://files.example.com/today.svg",
    });
    await manager.uploadIcon("today", svgFile());
    recordFileMock.mockResolvedValueOnce({
      success: true,
      url: "https://files.example.com/chat.svg",
    });

    await manager.uploadIcon("chat", svgFile());

    expect(manager.customizations.value[0]?.icons).toEqual({
      today: "https://files.example.com/today.svg",
      chat: "https://files.example.com/chat.svg",
    });
  });

  it("uploadIcon() rejects a file that isn't an SVG without uploading or changing the draft", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    const png = new File(["fake image bytes"], "icon.png", {
      type: "image/png",
    });

    await expect(manager.uploadIcon("share", png)).rejects.toThrow();

    expect(recordFileMock).not.toHaveBeenCalled();
    expect(manager.editingCustomization.value?.icons).toEqual({});
  });

  it("uploadIcon() rejects an SVG over the size limit without uploading", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    const huge = svgFile("huge.svg", "x".repeat(MAX_CUSTOM_ICON_BYTES + 1));

    await expect(manager.uploadIcon("share", huge)).rejects.toThrow();

    expect(recordFileMock).not.toHaveBeenCalled();
  });

  it("uploadIcon() leaves the draft unchanged when the upload fails", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    recordFileMock.mockResolvedValue({ success: false });

    await expect(manager.uploadIcon("books", svgFile())).rejects.toThrow(
      "Failed to upload icon."
    );

    expect(manager.editingCustomization.value?.icons).toEqual({});
  });

  it("uploadIcon() doesn't put the icon on a different customization opened while the upload ran", async () => {
    const { manager } = createManager();
    const first = await manager.create();
    const second = await manager.create();
    manager.startEditing(first.id);
    let finishUpload: (value: { success: true; url: string }) => void = () =>
      undefined;
    recordFileMock.mockReturnValueOnce(
      new Promise((resolve) => {
        finishUpload = resolve;
      })
    );
    const upload = manager.uploadIcon("search", svgFile());
    manager.stopEditing();
    manager.startEditing(second.id);
    recordDataMock.mockClear();

    finishUpload({
      success: true,
      url: "https://files.example.com/search.svg",
    });
    await upload;

    expect(manager.editingCustomization.value?.icons).toEqual({});
    expect(recordDataMock).not.toHaveBeenCalled();
    expect(manager.customizations.value.map((c) => [c.id, c.icons])).toEqual([
      [first.id, {}],
      [second.id, {}],
    ]);
  });

  it("uploadLogo() doesn't put the logo on a different customization opened while the upload ran", async () => {
    const { manager } = createManager();
    const first = await manager.create();
    const second = await manager.create();
    manager.startEditing(first.id);
    let finishUpload: (value: { success: true; url: string }) => void = () =>
      undefined;
    recordFileMock.mockReturnValueOnce(
      new Promise((resolve) => {
        finishUpload = resolve;
      })
    );
    const upload = manager.uploadLogo(
      new File(["fake image bytes"], "logo.png", { type: "image/png" })
    );
    manager.stopEditing();
    manager.startEditing(second.id);

    finishUpload({ success: true, url: "https://files.example.com/logo.png" });
    await upload;

    expect(manager.editingCustomization.value?.logoUrl).toBeNull();
    expect(manager.customizations.value.map((c) => c.logoUrl)).toEqual([
      null,
      null,
    ]);
  });

  it("uploadIcon() accepts a .svg file the browser gave no type, and uploads it as an SVG", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    recordFileMock.mockResolvedValue({
      success: true,
      url: "https://files.example.com/chat.svg",
    });
    const untyped = new File(["<svg></svg>"], "Chat.SVG", { type: "" });

    await manager.uploadIcon("chat", untyped);

    expect(recordFileMock).toHaveBeenCalledWith("studio-1", untyped, {
      mimeType: "image/svg+xml",
      marker: CUSTOMIZATION_MARKER,
    });
    expect(manager.customizations.value[0]?.icons).toEqual({
      chat: "https://files.example.com/chat.svg",
    });
  });

  it("uploadIcon() still rejects an untyped file that isn't named .svg", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    const untyped = new File(["bytes"], "icon.png", { type: "" });

    await expect(manager.uploadIcon("chat", untyped)).rejects.toThrow();

    expect(recordFileMock).not.toHaveBeenCalled();
  });

  it("activeIcons stays the same object while draft edits leave the icons alone", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    recordFileMock.mockResolvedValue({
      success: true,
      url: "https://files.example.com/today.svg",
    });
    await manager.uploadIcon("today", svgFile());
    const before = manager.activeIcons.value;

    manager.updateEditingName("Renamed");

    expect(manager.activeIcons.value).toBe(before);

    await manager.removeEditingIcon("today");

    expect(manager.activeIcons.value).not.toBe(before);
    expect(manager.activeIcons.value).toEqual({});
  });

  it("removeEditingIcon() restores just that icon to the default and immediately persists it", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    recordFileMock.mockResolvedValueOnce({
      success: true,
      url: "https://files.example.com/search.svg",
    });
    await manager.uploadIcon("search", svgFile());
    recordFileMock.mockResolvedValueOnce({
      success: true,
      url: "https://files.example.com/discover.svg",
    });
    await manager.uploadIcon("discover", svgFile());
    recordDataMock.mockClear();

    await manager.removeEditingIcon("search");

    expect(recordDataMock).toHaveBeenCalledTimes(1);
    expect(manager.customizations.value[0]?.icons).toEqual({
      discover: "https://files.example.com/discover.svg",
    });
    expect(manager.activeIcons.value).toEqual({
      discover: "https://files.example.com/discover.svg",
    });
  });

  it("activeIcons is empty when no customization is active", () => {
    const { manager } = createManager();

    expect(manager.activeIcons.value).toEqual({});
  });

  it("a shared customization's icons apply to viewers, ignoring icon ids this build doesn't know", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    getDataMock.mockResolvedValue({
      success: true,
      data: {
        ...created,
        icons: {
          discover: "https://files.example.com/discover.svg",
          "some-future-icon": "https://files.example.com/future.svg",
          // Saved while Saves could still have a custom icon.
          saves: "https://files.example.com/saves.svg",
        },
      },
    });

    await manager.loadByLocator(`user-1.${created.id}`);

    expect(manager.activeIcons.value).toEqual({
      discover: "https://files.example.com/discover.svg",
    });
  });

  it("loadByLocator() rejects a record whose icon URL isn't http(s)", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    getDataMock.mockResolvedValue({
      success: true,
      data: { ...created, icons: { search: "javascript:alert(1)" } },
    });

    await manager.loadByLocator(`user-1.${created.id}`);

    expect(manager.activeCustomization.value).toBeNull();
  });

  it("getShareLink() builds a link with the customization's record name and id", async () => {
    const { manager } = createManager();
    const created = await manager.create();

    const link = manager.getShareLink(created);

    expect(link).toBe(`http://localhost/?customization=studio-1.${created.id}`);
  });

  it("getShareLink() points at the public website when shared from the native apps", async () => {
    const nav = createNavigationManager({
      initialHref: "capacitor://localhost/en/BSB/genesis/1",
    });
    const { manager } = createManager(nav);
    const created = await manager.create();
    const remove = injectNativeAppConfig();
    try {
      expect(manager.getShareLink(created)).toBe(
        `https://seedbible.org/?customization=studio-1.${created.id}`
      );
    } finally {
      remove();
    }
  });

  it("getShareLink() strips legacy reading-position query params (language, translation, book, chapter, ...) from the current URL, keeping only customization", async () => {
    const nav = createNavigationManager({
      initialHref:
        "http://localhost/?language=en&translation=BSB&book=GEN&chapter=1&foo=bar",
    });
    const { manager } = createManager(nav);
    const created = await manager.create();

    const link = manager.getShareLink(created);

    expect(link).toBe(`http://localhost/?customization=studio-1.${created.id}`);
  });

  it("getShareLink() drops the sharer's reading position from the URL path too, keeping only customization", async () => {
    // The reading position (language, translation, book, chapter) lives in
    // the path now, not the query string — see ReadingUrlPath.ts.
    const nav = createNavigationManager({
      initialHref: "http://localhost/en/BSB/genesis/1?foo=bar",
    });
    const { manager } = createManager(nav);
    const created = await manager.create();

    const link = manager.getShareLink(created);

    expect(link).toBe(`http://localhost/?customization=studio-1.${created.id}`);
  });

  it("getShareLink() keeps the deployment's basePath prefix while dropping the reading position", async () => {
    const nav = createNavigationManager({
      initialHref: "http://localhost/b/some-branch/en/BSB/genesis/1",
      basePath: "/b/some-branch",
    });
    const { manager } = createManager(nav);
    const created = await manager.create();

    const link = manager.getShareLink(created);

    expect(link).toBe(
      `http://localhost/b/some-branch?customization=studio-1.${created.id}`
    );
  });

  it("addEditingVariant() appends a new variant to the draft, based on the viewer's current preset with no overrides of its own", async () => {
    const { manager, theme } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);

    const added = manager.addEditingVariant();

    expect(added).not.toBeNull();
    const record = manager.editingCustomization.value!;
    expect(record.variants).toHaveLength(2);
    expect(record.variants[1]?.id).toBe(added!.id);
    expect(added!.baseTheme).toBe(theme.basePresetTheme.value.id);
    expect(added!.themes).toEqual({});
    expect(added!.highlightColors).toEqual({});
    // The base preset name ("Light") is already taken by the first variant,
    // so the new one falls back to a generic name.
    expect(added!.name).toBe("Variant 2");
    // Not persisted yet.
    expect(manager.customizations.value[0]?.variants).toHaveLength(1);
  });

  it("addEditingVariant() no-ops when there is no open draft", async () => {
    const { manager } = createManager();

    const added = manager.addEditingVariant();

    expect(added).toBeNull();
  });

  it("applyPresetToEditingVariant() changes the variant's fallback preset while leaving its own overrides and identity untouched", async () => {
    const { manager, theme } = createManager();
    const darkPreset = theme.themes.value.find((t) => t.id === "dark")!;
    const created = await manager.create();
    manager.startEditing(created.id);
    const variant = created.variants[0]!;
    manager.renameEditingVariant(variant.id, "My Theme");
    // The user has explicitly overridden primaryColor, but never touched
    // readerBackground — after rebasing, primaryColor must still be their
    // pick, while readerBackground should now resolve from the new preset.
    manager.setEditingVariantColor(variant.id, "primaryColor", "#abcdef");

    manager.applyPresetToEditingVariant(variant.id, "dark");

    const updated = manager.editingCustomization.value!.variants.find(
      (v) => v.id === variant.id
    )!;
    expect(updated.id).toBe(variant.id);
    expect(updated.name).toBe("My Theme");
    expect(updated.createdAt).toBe(variant.createdAt);
    expect(updated.baseTheme).toBe("dark");
    // The primaryColor cascade also auto-derives secondary/tertiary from
    // the override — all three stay the user's own, not the preset's.
    expect(updated.themes.primaryColor).toBe("#abcdef");
    // readerBackground was never overridden, so it now resolves from the
    // new base preset instead of the old one.
    expect(updated.themes.readerBackground).toBeUndefined();
    const resolved = buildBibleThemeFromCustomizationTheme(updated, darkPreset);
    expect(resolved.variables.primaryColor).toBe("#abcdef");
    expect(resolved.variables.readerBackground).toBe(
      darkPreset.variables.readerBackground
    );
  });

  it("applyPresetToEditingVariant() leaves other variants and the current live theme untouched", async () => {
    const { manager, theme } = createManager();
    const darkPreset = theme.themes.value.find((t) => t.id === "dark")!;
    const created = await manager.create();
    manager.startEditing(created.id);
    const first = created.variants[0]!;
    const second = manager.addEditingVariant()!;

    manager.applyPresetToEditingVariant(second.id, "dark");

    const record = manager.editingCustomization.value!;
    const updatedFirst = record.variants.find((v) => v.id === first.id)!;
    expect(updatedFirst.themes).toEqual(first.themes);
    expect(updatedFirst.baseTheme).toBe(first.baseTheme);
    expect(record.variants.find((v) => v.id === second.id)?.baseTheme).toBe(
      "dark"
    );
    // The viewer's own theme (light, by default in this fixture) is
    // untouched — this only mutates the draft's variant, not the live theme.
    expect(theme.currentTheme.value.variables.readerBackground).not.toBe(
      darkPreset.variables.readerBackground
    );
  });

  it("applyPresetToEditingVariant() no-ops with no open draft or an unrecognized preset id", async () => {
    const { manager } = createManager();
    const created = await manager.create();

    manager.applyPresetToEditingVariant(created.variants[0]!.id, "dark");
    expect(manager.editingCustomization.value).toBeNull();

    manager.startEditing(created.id);
    const before = manager.editingCustomization.value;
    manager.applyPresetToEditingVariant(
      created.variants[0]!.id,
      "not-a-real-preset-id"
    );
    expect(manager.editingCustomization.value).toEqual(before);
  });

  it("renameEditingVariant() updates only the targeted variant in the draft", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    const second = manager.addEditingVariant();

    manager.renameEditingVariant(second!.id, "Festive");

    const record = manager.editingCustomization.value!;
    expect(record.variants.find((v) => v.id === second!.id)?.name).toBe(
      "Festive"
    );
    expect(record.variants[0]?.name).toBe(created.variants[0]!.name);
  });

  it("setEditingDefaultVariant() sets the default for the variant's own base scheme, and no-ops for an unknown id", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    const firstLight = created.variants[0]!;
    manager.applyPresetToEditingVariant(firstLight.id, LIGHT_THEME.id);
    const secondLight = manager.addEditingVariant()!;
    manager.applyPresetToEditingVariant(secondLight.id, LIGHT_THEME.id);
    const firstDark = manager.addEditingVariant()!;
    manager.applyPresetToEditingVariant(firstDark.id, DARK_THEME.id);
    const secondDark = manager.addEditingVariant()!;
    manager.applyPresetToEditingVariant(secondDark.id, DARK_THEME.id);

    manager.setEditingDefaultVariant(secondLight.id);
    manager.setEditingDefaultVariant(secondDark.id);
    const expected = {
      defaultLightVariantId: secondLight.id,
      defaultDarkVariantId: secondDark.id,
      defaultVariantId: secondLight.id,
    };
    expect(manager.editingCustomization.value).toMatchObject(expected);

    manager.setEditingDefaultVariant("variant_does_not_exist");
    expect(manager.editingCustomization.value).toMatchObject(expected);
  });

  it("removeEditingVariant() removes a non-default variant and leaves defaultVariantId untouched", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    const second = manager.addEditingVariant();

    manager.removeEditingVariant(second!.id);

    const record = manager.editingCustomization.value!;
    expect(record.variants).toHaveLength(1);
    expect(record.defaultVariantId).toBe(created.variants[0]!.id);
  });

  it("removeEditingVariant() reassigns defaultVariantId to the first remaining variant when the default is removed", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    const originalDefaultId = created.variants[0]!.id;
    manager.startEditing(created.id);
    const second = manager.addEditingVariant();

    manager.removeEditingVariant(originalDefaultId);

    const record = manager.editingCustomization.value!;
    expect(record.variants).toHaveLength(1);
    expect(record.variants[0]?.id).toBe(second!.id);
    expect(record.defaultVariantId).toBe(second!.id);
  });

  it("removeEditingVariant() is a no-op when only one variant remains", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    const onlyVariantId = created.variants[0]!.id;
    manager.startEditing(created.id);

    manager.removeEditingVariant(onlyVariantId);

    const record = manager.editingCustomization.value!;
    expect(record.variants).toHaveLength(1);
    expect(record.variants[0]?.id).toBe(onlyVariantId);
  });

  it("activeThemeOverrides falls back to the saved customization's default variant, not necessarily the first one, when the viewer hasn't picked one", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    const second = manager.addEditingVariant();
    manager.setEditingDefaultVariant(second!.id);
    await manager.saveEditingCustomization();

    expect(manager.activeVariant.value?.id).toBe(second!.id);
    expect(manager.activeThemeOverrides.value).toEqual(second!.themes);
  });

  it("selectActiveVariant() persists the viewer's own choice, separate from the customization record and the user's default theme settings", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    const second = manager.addEditingVariant();
    await manager.saveEditingCustomization();
    recordDataMock.mockClear();

    await manager.selectActiveVariant(second!.id);

    expect(manager.activeVariant.value?.id).toBe(second!.id);
    expect(manager.activeThemeOverrides.value).toEqual(second!.themes);
    // Persisted only to the new, separate variant-selections record...
    expect(recordDataMock).toHaveBeenCalledWith(
      "user-1",
      VARIANT_SELECTIONS_ADDRESS,
      { selections: { [`studio-1.${created.id}`]: second!.id } },
      { marker: "publicRead" }
    );
    // ...never to the customization's own record...
    expect(recordDataMock).not.toHaveBeenCalledWith(
      "user-1",
      created.id,
      expect.anything(),
      expect.anything()
    );
    // ...and never to the user's regular, persisted theme settings.
    expect(settings.setThemeId).not.toHaveBeenCalled();
  });

  it("activeExtensionIds is empty when no customization is active", async () => {
    const { manager } = createManager();

    expect(manager.activeExtensionIds.value).toEqual([]);
  });

  it("activeExtensionIds reflects the active customization's auto-installed extensions, and the viewer can add available extras on top", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    manager.setEditingExtensionAvailability("ext.base", "auto-installed");
    await manager.saveEditingCustomization();

    expect(manager.activeExtensionIds.value).toEqual([
      ...SEEDED_AUTO_INSTALLED,
      "ext.base",
    ]);

    await manager.addExtensionToActiveCustomization("ext.extra");

    expect(manager.activeExtensionIds.value.sort()).toEqual(
      [...SEEDED_AUTO_INSTALLED, "ext.base", "ext.extra"].sort()
    );

    await manager.removeExtensionFromActiveCustomization("ext.extra");

    expect(manager.activeExtensionIds.value).toEqual([
      ...SEEDED_AUTO_INSTALLED,
      "ext.base",
    ]);
  });

  it("activeExtensionIds never includes a hidden extension, even one the viewer previously added as an extra", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    await manager.saveEditingCustomization();
    await manager.addExtensionToActiveCustomization("ext.was-available");

    expect(manager.activeExtensionIds.value).toEqual([
      ...SEEDED_AUTO_INSTALLED,
      "ext.was-available",
    ]);

    // The owner later marks it hidden — a stale extra pick from before that
    // change must not keep forcing it into the active set.
    manager.startEditing(created.id);
    manager.setEditingExtensionAvailability("ext.was-available", "hidden");
    await manager.saveEditingCustomization();

    expect(manager.activeExtensionIds.value).toEqual(SEEDED_AUTO_INSTALLED);
  });

  it("activeExtensionIds drops an extra the viewer added once the default becomes hidden, unless the owner set that extension to available", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    await manager.saveEditingCustomization();
    await manager.addExtensionToActiveCustomization("ext.follows-default");
    await manager.addExtensionToActiveCustomization("ext.kept-available");

    manager.startEditing(created.id);
    manager.setEditingExtensionAvailability("ext.kept-available", "available");
    manager.setEditingDefaultExtensionAvailability("hidden");
    await manager.saveEditingCustomization();

    expect(manager.activeExtensionIds.value).toEqual([
      ...SEEDED_AUTO_INSTALLED,
      "ext.kept-available",
    ]);
  });

  it("addExtensionToActiveCustomization() no-ops for an extension the active customization's default hides", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    manager.setEditingDefaultExtensionAvailability("hidden");
    await manager.saveEditingCustomization();

    await manager.addExtensionToActiveCustomization("ext.unreviewed");

    expect(manager.activeExtensionIds.value).toEqual(SEEDED_AUTO_INSTALLED);
  });

  it("addExtensionToActiveCustomization() no-ops for an extension the active customization marks hidden", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    manager.setEditingExtensionAvailability("ext.hidden", "hidden");
    await manager.saveEditingCustomization();
    recordDataMock.mockClear();

    await manager.addExtensionToActiveCustomization("ext.hidden");

    expect(manager.activeExtensionIds.value).toEqual(SEEDED_AUTO_INSTALLED);
    expect(recordDataMock).not.toHaveBeenCalledWith(
      "user-1",
      EXTENSION_PREFERENCES_ADDRESS,
      expect.anything(),
      expect.anything()
    );
  });

  it("addExtensionToActiveCustomization()/removeExtensionFromActiveCustomization() persist to the viewer's own extension-preferences record, not the customization's own record", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    manager.startEditing(created.id);
    recordDataMock.mockClear();

    await manager.addExtensionToActiveCustomization("ext.extra");

    expect(recordDataMock).toHaveBeenCalledWith(
      "user-1",
      EXTENSION_PREFERENCES_ADDRESS,
      {
        extraExtensionIds: { [`studio-1.${created.id}`]: ["ext.extra"] },
        removedExtensionIds: {},
      },
      { marker: "publicRead" }
    );
    expect(recordDataMock).not.toHaveBeenCalledWith(
      "user-1",
      created.id,
      expect.anything(),
      expect.anything()
    );

    await manager.removeExtensionFromActiveCustomization("ext.extra");

    expect(recordDataMock).toHaveBeenCalledWith(
      "user-1",
      EXTENSION_PREFERENCES_ADDRESS,
      {
        extraExtensionIds: { [`studio-1.${created.id}`]: [] },
        removedExtensionIds: {},
      },
      { marker: "publicRead" }
    );
  });

  it("addExtensionToActiveCustomization()/removeExtensionFromActiveCustomization() no-op when no customization is active", async () => {
    const { manager } = createManager();
    recordDataMock.mockClear();

    await manager.addExtensionToActiveCustomization("ext.extra");
    await manager.removeExtensionFromActiveCustomization("ext.extra");

    expect(recordDataMock).not.toHaveBeenCalled();
  });

  it("lets a signed-out visitor to a shared customization install an extra extension", async () => {
    (login.userId as Signal<string | null>).value = null;
    getDataMock.mockResolvedValue({
      success: true,
      data: {
        id: "customization_shared",
        name: "Shared",
        variants: [
          {
            id: "variant_shared",
            name: "Shared variant",
            themes: {},
            createdAt: 1,
            updatedAt: 1,
          },
        ],
        defaultVariantId: "variant_shared",
        logoUrl: null,
        createdAt: 1,
        updatedAt: 1,
      },
    });
    const linkedNavigation = createNavigationManager({
      initialHref:
        "http://localhost/?customization=other-user.customization_shared",
    });
    const { manager } = createManager(linkedNavigation);
    await Promise.resolve();
    await Promise.resolve();
    expect(manager.activeCustomization.value?.id).toBe("customization_shared");

    await manager.addExtensionToActiveCustomization("ext.extra");

    expect(manager.activeExtensionIds.value).toEqual(["ext.extra"]);
  });

  describe("removing extensions from a shared customization", () => {
    const sharedRecord = {
      id: "customization_shared",
      name: "Shared",
      variants: [
        {
          id: "variant_shared",
          name: "Shared variant",
          themes: {},
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      defaultVariantId: "variant_shared",
      logoUrl: null,
      createdAt: 1,
      updatedAt: 1,
      extensionSettings: { "ext.base": "auto-installed" },
    };

    async function openShared() {
      getDataMock.mockImplementation(async (_recordName, address) =>
        address === "customization_shared"
          ? { success: true, data: sharedRecord }
          : {
              success: false,
              errorCode: "data_not_found",
              errorMessage: "Data not found",
            }
      );
      const { manager } = createManager(
        createNavigationManager({
          initialHref:
            "http://localhost/?customization=other-user.customization_shared",
        })
      );
      await vi.waitFor(() =>
        expect(manager.activeCustomization.value?.id).toBe(
          "customization_shared"
        )
      );
      return manager;
    }

    for (const signedIn of [true, false]) {
      describe(signedIn ? "signed in" : "signed out", () => {
        beforeEach(() => {
          if (!signedIn) {
            (login.userId as Signal<string | null>).value = null;
          }
        });

        it("removes an auto-installed extension, and can put it back", async () => {
          const manager = await openShared();
          expect(manager.activeExtensionIds.value).toEqual(["ext.base"]);

          await manager.removeExtensionFromActiveCustomization("ext.base");
          expect(manager.activeExtensionIds.value).toEqual([]);

          await manager.addExtensionToActiveCustomization("ext.base");
          expect(manager.activeExtensionIds.value).toEqual(["ext.base"]);
        });

        it("removes an extension the viewer installed", async () => {
          const manager = await openShared();
          await manager.addExtensionToActiveCustomization("ext.extra");
          expect(manager.activeExtensionIds.value.sort()).toEqual([
            "ext.base",
            "ext.extra",
          ]);

          await manager.removeExtensionFromActiveCustomization("ext.extra");
          expect(manager.activeExtensionIds.value).toEqual(["ext.base"]);
        });
      });
    }

    it("saves a removed auto-installed extension to the viewer's own record", async () => {
      const manager = await openShared();
      await vi.waitFor(() =>
        expect(getDataMock).toHaveBeenCalledWith(
          "user-1",
          EXTENSION_PREFERENCES_ADDRESS
        )
      );
      await Promise.resolve();
      recordDataMock.mockClear();

      await manager.removeExtensionFromActiveCustomization("ext.base");

      expect(recordDataMock).toHaveBeenCalledWith(
        "user-1",
        EXTENSION_PREFERENCES_ADDRESS,
        {
          extraExtensionIds: {},
          removedExtensionIds: {
            "other-user.customization_shared": ["ext.base"],
          },
        },
        { marker: "publicRead" }
      );
    });
  });

  it("auto-loads a customization from the ?customization= query param on construction", async () => {
    const sharedRecord = {
      id: "customization_shared",
      name: "Shared",
      variants: [
        {
          id: "variant_shared",
          name: "Shared variant",
          themes: { primaryColor: "#abc123" },
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      defaultVariantId: "variant_shared",
      logoUrl: null,
      createdAt: 1,
      updatedAt: 1,
    };
    getDataMock.mockResolvedValue({ success: true, data: sharedRecord });
    const linkedNavigation = createNavigationManager({
      initialHref:
        "http://localhost/?customization=other-user.customization_shared",
    });

    const { manager } = createManager(linkedNavigation);
    await Promise.resolve();
    await Promise.resolve();

    expect(getDataMock).toHaveBeenCalledWith(
      "other-user",
      "customization_shared"
    );
    expect(manager.activeCustomization.value?.id).toBe("customization_shared");
    expect(manager.activeThemeOverrides.value).toEqual({
      primaryColor: "#abc123",
    });
    expect(manager.activeCustomization.value?.extensionSettings).toEqual({});
  });

  describe("findLoadedCustomization", () => {
    const sharedRecord = {
      id: "customization_shared",
      name: "Grace Church",
      variants: [
        {
          id: "variant_shared",
          name: "Shared variant",
          themes: {},
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      defaultVariantId: "variant_shared",
      logoUrl: null,
      createdAt: 1,
      updatedAt: 1,
    };
    const linkedNavigation = (locator: string) =>
      createNavigationManager({
        initialHref: `http://localhost/?customization=${locator}`,
      });

    it("hands back the linked branding without reading it again", async () => {
      getDataMock.mockResolvedValue({ success: true, data: sharedRecord });
      const { manager } = createManager(
        linkedNavigation("other-user.customization_shared")
      );
      await manager.initialCustomizationLoadPromise;
      getDataMock.mockClear();

      const found = await manager.findLoadedCustomization(
        "other-user.customization_shared"
      );

      expect(found?.name).toBe("Grace Church");
      expect(getDataMock).not.toHaveBeenCalled();
    });

    it("waits for the linked branding while it's still loading instead of reading it twice", async () => {
      let answer: (value: unknown) => void = () => {};
      getDataMock.mockImplementation((recordName: string, address: string) =>
        recordName === "other-user" && address === "customization_shared"
          ? new Promise((resolve) => (answer = resolve))
          : Promise.resolve({ success: false, errorCode: "data_not_found" })
      );
      const { manager } = createManager(
        linkedNavigation("other-user.customization_shared")
      );

      const pending = manager.findLoadedCustomization(
        "other-user.customization_shared"
      );
      expect(pending).not.toBeNull();
      answer({ success: true, data: sharedRecord });

      expect((await pending)?.name).toBe("Grace Church");
      expect(
        getDataMock.mock.calls.filter(
          ([recordName, address]) =>
            recordName === "other-user" && address === "customization_shared"
        )
      ).toHaveLength(1);
    });

    it("knows a branding that moved into a studio by both its old and new address", async () => {
      getDataMock.mockImplementation(async (recordName: string) =>
        recordName === "owner-1"
          ? {
              success: true,
              data: {
                movedTo: { recordName: "studio-1", id: "customization_shared" },
              },
            }
          : {
              success: true,
              data: { ...sharedRecord, studioId: "studio-1" },
            }
      );
      const { manager } = createManager(
        linkedNavigation("owner-1.customization_shared")
      );
      await manager.initialCustomizationLoadPromise;
      getDataMock.mockClear();

      expect(
        (await manager.findLoadedCustomization("owner-1.customization_shared"))
          ?.name
      ).toBe("Grace Church");
      expect(
        (await manager.findLoadedCustomization("studio-1.customization_shared"))
          ?.name
      ).toBe("Grace Church");
      expect(getDataMock).not.toHaveBeenCalled();
    });

    it("leaves any other branding for the caller to read", async () => {
      getDataMock.mockResolvedValue({ success: true, data: sharedRecord });
      const { manager } = createManager(
        linkedNavigation("other-user.customization_shared")
      );
      await manager.initialCustomizationLoadPromise;

      expect(
        manager.findLoadedCustomization("someone-else.customization_other")
      ).toBeNull();
    });

    it("has nothing to hand back when no branding is linked", () => {
      const { manager } = createManager();

      expect(
        manager.findLoadedCustomization("other-user.customization_shared")
      ).toBeNull();
    });
  });

  describe("PostHog customization tracking", () => {
    const sharedRecord = {
      id: "customization_shared",
      name: "Shared",
      variants: [
        {
          id: "variant_shared",
          name: "Shared variant",
          themes: {},
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      defaultVariantId: "variant_shared",
      logoUrl: null,
      createdAt: 1,
      updatedAt: 1,
    };
    const linkedHref =
      "http://localhost/?customization=other-user.customization_shared";
    let posthogMock: {
      capture: Mock;
      register_for_session: Mock;
      unregister_for_session: Mock;
      identify: Mock;
    };

    beforeEach(() => {
      posthogMock = {
        capture: vi.fn(),
        register_for_session: vi.fn(),
        unregister_for_session: vi.fn(),
        identify: vi.fn(),
      };
      (globalThis as any).posthog = posthogMock;
    });

    afterEach(() => {
      delete (globalThis as any).posthog;
    });

    it("tags every event with the linked customization and identifies the signed-in user with it", async () => {
      getDataMock.mockResolvedValue({ success: true, data: sharedRecord });

      const { manager } = createManager(
        createNavigationManager({ initialHref: linkedHref })
      );
      await manager.initialCustomizationLoadPromise;

      expect(posthogMock.register_for_session).toHaveBeenLastCalledWith({
        customization_id: "other-user.customization_shared",
      });
      expect(posthogMock.identify).toHaveBeenLastCalledWith("user-1", {
        customization_id: "other-user.customization_shared",
      });
    });

    it("tags events for a signed-out viewer without identifying anyone, then identifies once they sign in", async () => {
      login.userId.value = null;
      getDataMock.mockResolvedValue({ success: true, data: sharedRecord });

      const { manager } = createManager(
        createNavigationManager({ initialHref: linkedHref })
      );
      await manager.initialCustomizationLoadPromise;

      expect(posthogMock.register_for_session).toHaveBeenLastCalledWith({
        customization_id: "other-user.customization_shared",
      });
      expect(posthogMock.identify).not.toHaveBeenCalled();

      login.userId.value = "user-2";

      expect(posthogMock.identify).toHaveBeenLastCalledWith("user-2", {
        customization_id: "other-user.customization_shared",
      });
    });

    it("records a new customization without counting its maker as a visitor to it", async () => {
      const { manager } = createManager();
      const created = await manager.create();

      expect(posthogMock.capture).toHaveBeenCalledTimes(1);
      expect(posthogMock.capture).toHaveBeenCalledWith(
        "customization_created",
        {
          created_customization_id: `${created.studioId}.${created.id}`,
        }
      );
    });

    it("doesn't record a customization the server didn't save", async () => {
      recordDataMock.mockResolvedValue({
        success: false,
        errorCode: "server_error",
        errorMessage: "",
      });
      const { manager } = createManager();

      await expect(manager.create()).rejects.toThrow();
      expect(posthogMock.capture).not.toHaveBeenCalled();
    });

    it("leaves events untagged when there is no ?customization= link", () => {
      createManager();

      expect(posthogMock.register_for_session).not.toHaveBeenCalled();
      expect(posthogMock.identify).not.toHaveBeenCalled();
      expect(posthogMock.unregister_for_session).toHaveBeenCalledWith(
        "customization_id"
      );
    });

    it("leaves events untagged when the linked customization can't be found", async () => {
      const { manager } = createManager(
        createNavigationManager({ initialHref: linkedHref })
      );
      await manager.initialCustomizationLoadPromise;

      expect(posthogMock.register_for_session).not.toHaveBeenCalled();
      expect(posthogMock.identify).not.toHaveBeenCalled();
    });

    it("tags events synchronously from a matching SSR seed, without fetching the record", () => {
      const { manager } = createManager(
        createNavigationManager({ initialHref: linkedHref }),
        {
          locator: "other-user.customization_shared",
          customization: {
            ...sharedRecord,
            variants: [
              {
                id: "variant_shared",
                name: "Shared variant",
                baseTheme: "light",
                themes: {},
                highlightColors: {},
                createdAt: 1,
                updatedAt: 1,
              },
            ],
            extensionSettings: {},
            extensionSettingDefaults: {},
            extensionSensitiveProxies: {},
          },
        }
      );

      expect(manager.linkedCustomization.value?.id).toBe(
        "customization_shared"
      );
      expect(getDataMock).not.toHaveBeenCalledWith(
        "other-user",
        "customization_shared"
      );
      expect(posthogMock.register_for_session).toHaveBeenLastCalledWith({
        customization_id: "other-user.customization_shared",
      });
      expect(posthogMock.identify).toHaveBeenLastCalledWith("user-1", {
        customization_id: "other-user.customization_shared",
      });
    });

    it("leaves events untagged when the SSR seed already resolved the link as not found", () => {
      createManager(createNavigationManager({ initialHref: linkedHref }), {
        locator: "other-user.customization_shared",
        customization: null,
      });

      expect(getDataMock).not.toHaveBeenCalledWith(
        "other-user",
        "customization_shared"
      );
      expect(posthogMock.register_for_session).not.toHaveBeenCalled();
      expect(posthogMock.identify).not.toHaveBeenCalled();
      expect(posthogMock.unregister_for_session).toHaveBeenCalledWith(
        "customization_id"
      );
    });

    it("doesn't tag events with a draft the owner is only previewing", async () => {
      const { manager } = createManager();
      const created = await manager.create();
      manager.startEditing(created.id);

      expect(manager.activeCustomization.value?.id).toBe(created.id);
      expect(posthogMock.register_for_session).not.toHaveBeenCalled();
    });

    it("exposes a locator for the customization on screen", async () => {
      const { manager } = createManager();
      expect(manager.activeCustomizationLocator.value).toBeNull();

      const created = await manager.create();
      manager.startEditing(created.id);

      expect(manager.activeCustomizationLocator.value).toBe(
        `studio-1.${created.id}`
      );
    });
  });

  it("initialCustomizationLoadSettled is true immediately with no ?customization= param", () => {
    const { manager } = createManager();

    expect(manager.initialCustomizationLoadSettled.value).toBe(true);
  });

  it("initialCustomizationLoadSettled stays false until a valid ?customization= link resolves", async () => {
    const sharedRecord = {
      id: "customization_shared",
      name: "Shared",
      variants: [
        {
          id: "variant_shared",
          name: "Shared variant",
          themes: { primaryColor: "#abc123" },
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      defaultVariantId: "variant_shared",
      logoUrl: null,
      createdAt: 1,
      updatedAt: 1,
    };
    let resolveGetData: (value: unknown) => void = () => {};
    getDataMock.mockReturnValue(
      new Promise((resolve) => {
        resolveGetData = resolve;
      })
    );
    const linkedNavigation = createNavigationManager({
      initialHref:
        "http://localhost/?customization=other-user.customization_shared",
    });

    const { manager } = createManager(linkedNavigation);

    expect(manager.initialCustomizationLoadSettled.value).toBe(false);

    resolveGetData({ success: true, data: sharedRecord });
    await manager.initialCustomizationLoadPromise;

    expect(manager.initialCustomizationLoadSettled.value).toBe(true);
    expect(manager.linkedCustomization.value?.id).toBe("customization_shared");
    expect(manager.activeCustomizationLocator.value).toBe(
      "other-user.customization_shared"
    );
  });

  it("initialCustomizationLoadPromise settles promptly for a malformed locator", async () => {
    const linkedNavigation = createNavigationManager({
      initialHref: "http://localhost/?customization=no-dot-here",
    });

    const { manager } = createManager(linkedNavigation);
    await manager.initialCustomizationLoadPromise;

    expect(manager.initialCustomizationLoadSettled.value).toBe(true);
    expect(manager.linkedCustomization.value).toBeNull();
  });

  it("initialCustomizationLoadPromise settles promptly when the record isn't found", async () => {
    getDataMock.mockResolvedValue({
      success: false,
      errorCode: "data_not_found",
      errorMessage: "Data not found",
    });
    const linkedNavigation = createNavigationManager({
      initialHref:
        "http://localhost/?customization=owner.customization_missing",
    });

    const { manager } = createManager(linkedNavigation);
    await manager.initialCustomizationLoadPromise;

    expect(manager.initialCustomizationLoadSettled.value).toBe(true);
    expect(manager.linkedCustomization.value).toBeNull();
  });

  it("initialCustomizationLoadPromise settles promptly for a Zod-invalid record", async () => {
    getDataMock.mockResolvedValue({
      success: true,
      data: { not: "a valid customization" },
    });
    const linkedNavigation = createNavigationManager({
      initialHref: "http://localhost/?customization=owner.customization_bad",
    });

    const { manager } = createManager(linkedNavigation);
    await manager.initialCustomizationLoadPromise;

    expect(manager.initialCustomizationLoadSettled.value).toBe(true);
    expect(manager.linkedCustomization.value).toBeNull();
  });

  it("SSR: initialCustomizationLoadSettled backstops on a getData() that never resolves", async () => {
    vi.useFakeTimers();
    getDataMock.mockReturnValue(new Promise(() => {}));
    const linkedNavigation = createNavigationManager({
      initialHref:
        "http://localhost/?customization=other-user.customization_shared",
    });

    try {
      import.meta.env.SSR = true;
      const { manager } = createManager(linkedNavigation);

      expect(manager.initialCustomizationLoadSettled.value).toBe(false);

      await vi.advanceTimersByTimeAsync(5000);

      expect(manager.initialCustomizationLoadSettled.value).toBe(true);
      expect(manager.linkedCustomization.value).toBeNull();
    } finally {
      delete import.meta.env.SSR;
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  describe("a showcase page's branding, which its record names", () => {
    const showcasePage = () =>
      createNavigationManager({
        initialHref: "http://localhost/en/showcase/tok_123",
      });

    it("loads once the showcase is read", async () => {
      getDataMock.mockResolvedValue({
        success: true,
        data: {
          id: "customization_grace",
          name: "Grace Fellowship",
          variants: [
            {
              id: "variant_grace",
              name: "Light",
              themes: {},
              createdAt: 1,
              updatedAt: 1,
            },
          ],
          defaultVariantId: "variant_grace",
          logoUrl: null,
          createdAt: 1,
          updatedAt: 1,
        },
      });
      let readShowcase!: (locator: string | null) => void;
      const { manager } = createManager(
        showcasePage(),
        undefined,
        undefined,
        undefined,
        new Promise((resolve) => (readShowcase = resolve))
      );
      expect(manager.initialCustomizationLoadSettled.value).toBe(false);

      readShowcase("studio-grace.customization_grace");
      await manager.initialCustomizationLoadPromise;

      expect(getDataMock).toHaveBeenCalledWith(
        "studio-grace",
        "customization_grace"
      );
      expect(manager.linkedCustomization.value?.id).toBe("customization_grace");
    });

    it("settles with none when there's no showcase", async () => {
      const { manager } = createManager(
        showcasePage(),
        undefined,
        undefined,
        undefined,
        Promise.resolve(null)
      );
      await manager.initialCustomizationLoadPromise;

      expect(manager.initialCustomizationLoadSettled.value).toBe(true);
      expect(manager.linkedCustomization.value).toBeNull();
    });

    // The branding can't be read before the showcase names it, but a slow
    // showcase mustn't stretch the server's wait to two timeouts.
    it("SSR: reading the showcase and then the branding fits in one timeout", async () => {
      vi.useFakeTimers();
      getDataMock.mockReturnValue(new Promise(() => {}));
      try {
        import.meta.env.SSR = true;
        const { manager } = createManager(
          showcasePage(),
          undefined,
          undefined,
          undefined,
          new Promise((resolve) =>
            setTimeout(() => resolve("studio-grace.customization_grace"), 4000)
          )
        );

        await vi.advanceTimersByTimeAsync(4000);
        expect(getDataMock).toHaveBeenCalled();
        expect(manager.initialCustomizationLoadSettled.value).toBe(false);

        await vi.advanceTimersByTimeAsync(1000);

        expect(manager.initialCustomizationLoadSettled.value).toBe(true);
      } finally {
        delete import.meta.env.SSR;
        vi.clearAllTimers();
        vi.useRealTimers();
      }
    });
  });

  it("client-side: initialCustomizationLoadSettled does not time out on a hung getData()", async () => {
    vi.useFakeTimers();
    getDataMock.mockReturnValue(new Promise(() => {}));
    const linkedNavigation = createNavigationManager({
      initialHref:
        "http://localhost/?customization=other-user.customization_shared",
    });

    try {
      const { manager } = createManager(linkedNavigation);

      expect(manager.initialCustomizationLoadSettled.value).toBe(false);

      await vi.advanceTimersByTimeAsync(5000);

      expect(manager.initialCustomizationLoadSettled.value).toBe(false);
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  describe("on a Custom Branding's own domain", () => {
    const domainRecord = {
      id: "customization_church",
      name: "Grace Church",
      variants: [
        {
          id: "variant_church",
          name: "Church",
          baseTheme: "light",
          themes: { primaryColor: "#123456" },
          highlightColors: {},
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      defaultLightVariantId: "variant_church",
      defaultVariantId: "variant_church",
      logoUrl: null,
      studioId: "studio-church",
      createdAt: 1,
      updatedAt: 1,
      extensionSettings: {},
      extensionSets: [],
      extensionSettingDefaults: {},
      extensionSensitiveProxies: {},
    };
    const DOMAIN_LOCATOR = "studio-church.customization_church";

    beforeEach(() => {
      getDataMock.mockImplementation(async (recordName, address) =>
        recordName === "studio-church" && address === "customization_church"
          ? { success: true, data: domainRecord }
          : { success: false, errorCode: "data_not_found" }
      );
    });

    it("shows the domain's branding with no ?customization= link in the address", async () => {
      const { manager } = createManager(
        createNavigationManager({ initialHref: "http://bible.grace.test/" }),
        undefined,
        false,
        DOMAIN_LOCATOR
      );

      await manager.initialCustomizationLoadPromise;

      expect(manager.activeCustomization.value?.name).toBe("Grace Church");
      expect(manager.activeCustomizationLocator.value).toBe(DOMAIN_LOCATOR);
    });

    it("ignores a ?customization= link for another branding", async () => {
      const { manager } = createManager(
        createNavigationManager({
          initialHref:
            "http://bible.grace.test/?customization=other-user.customization_other",
        }),
        undefined,
        false,
        DOMAIN_LOCATOR
      );

      await manager.initialCustomizationLoadPromise;

      expect(getDataMock).not.toHaveBeenCalledWith(
        "other-user",
        "customization_other"
      );
      expect(manager.activeCustomization.value?.name).toBe("Grace Church");
    });

    it("uses the server's seed for the domain's branding instead of downloading it", () => {
      const { manager } = createManager(
        createNavigationManager({ initialHref: "http://bible.grace.test/" }),
        { locator: DOMAIN_LOCATOR, customization: domainRecord },
        false,
        DOMAIN_LOCATOR
      );

      expect(getDataMock).not.toHaveBeenCalledWith(
        "studio-church",
        "customization_church"
      );
      expect(manager.activeCustomization.value?.name).toBe("Grace Church");
      expect(manager.getInitialCustomizationSeed()).toEqual({
        locator: DOMAIN_LOCATOR,
        customization: domainRecord,
      });
    });

    describe("customDomainLinkTarget", () => {
      const OTHER_LOCATOR = "studio-hope.customization_hope";
      const otherRecord = {
        ...domainRecord,
        id: "customization_hope",
        name: "Hope Church",
        studioId: "studio-hope",
        customDomain: "Bible.Hope.Test",
      };
      const page = (query: string) =>
        new URL(`https://bible.grace.test/en/AAB/john/3?${query}#v16`);

      function domainManager(
        domains: Record<string, { studioId: string; appConfig: unknown }>
      ) {
        getDataMock.mockImplementation(async (recordName, address) => {
          if (recordName === "studio-church") {
            return { success: true, data: domainRecord };
          }
          if (
            recordName === "studio-hope" &&
            address === "customization_hope"
          ) {
            return { success: true, data: otherRecord };
          }
          return { success: false, errorCode: "data_not_found" };
        });
        const lookups = vi
          .spyOn(os, "getCustomDomain")
          .mockImplementation(async (hostname) => domains[hostname] ?? null);
        const { manager } = createManager(
          createNavigationManager({ initialHref: "http://bible.grace.test/" }),
          undefined,
          false,
          DOMAIN_LOCATOR
        );
        return { manager, lookups };
      }

      it("leaves a page without a customization link alone", async () => {
        const { manager } = domainManager({});
        await expect(
          manager.customDomainLinkTarget(page("lang=en"))
        ).resolves.toBeNull();
      });

      it("drops a link to the domain's own branding", async () => {
        const { manager } = domainManager({});
        await expect(
          manager.customDomainLinkTarget(
            page(`customization=${DOMAIN_LOCATOR}&sessionId=abc`)
          )
        ).resolves.toBe(
          "https://bible.grace.test/en/AAB/john/3?sessionId=abc#v16"
        );
      });

      it("sends a link to another branding with a verified domain to that domain", async () => {
        const { manager } = domainManager({
          "bible.hope.test": {
            studioId: "studio-hope",
            appConfig: { customization: OTHER_LOCATOR },
          },
        });
        await expect(
          manager.customDomainLinkTarget(
            page(`customization=${OTHER_LOCATOR}&sessionId=abc`)
          )
        ).resolves.toBe(
          "https://bible.hope.test/en/AAB/john/3?sessionId=abc#v16"
        );
      });

      it.each([
        ["isn't verified", {}],
        [
          "belongs to another studio",
          {
            "bible.hope.test": {
              studioId: "studio-evil",
              appConfig: { customization: OTHER_LOCATOR },
            },
          },
        ],
        [
          "shows a different branding",
          {
            "bible.hope.test": {
              studioId: "studio-hope",
              appConfig: { customization: "studio-hope.customization_else" },
            },
          },
        ],
      ])(
        "sends the link to Seed Bible's own site when the saved domain %s",
        async (_case, domains) => {
          const { manager } = domainManager(domains);
          await expect(
            manager.customDomainLinkTarget(
              page(`customization=${OTHER_LOCATOR}`)
            )
          ).resolves.toBe(
            `https://seedbible.org/en/AAB/john/3?customization=${OTHER_LOCATOR}#v16`
          );
        }
      );

      it("sends a link it can't find, or can't check, to Seed Bible's own site", async () => {
        const { manager, lookups } = domainManager({});
        await expect(
          manager.customDomainLinkTarget(
            page("customization=nobody.customization_none")
          )
        ).resolves.toBe(
          "https://seedbible.org/en/AAB/john/3?customization=nobody.customization_none#v16"
        );

        lookups.mockRejectedValue(new Error("offline"));
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        await expect(
          manager.customDomainLinkTarget(page(`customization=${OTHER_LOCATOR}`))
        ).resolves.toBe(
          `https://seedbible.org/en/AAB/john/3?customization=${OTHER_LOCATOR}#v16`
        );
      });

      it("does nothing on Seed Bible's own site", async () => {
        const { manager } = createManager();
        await expect(
          manager.customDomainLinkTarget(page(`customization=${OTHER_LOCATOR}`))
        ).resolves.toBeNull();
      });
    });

    it("keeps the domain saved on a branding, and drops a malformed one", async () => {
      getDataMock.mockResolvedValue({
        success: true,
        data: { ...domainRecord, customDomain: "bible.grace.test" },
      });
      const { manager } = createManager();
      await manager.loadByLocator(DOMAIN_LOCATOR);
      expect(manager.linkedCustomization.value?.customDomain).toBe(
        "bible.grace.test"
      );

      getDataMock.mockResolvedValue({
        success: true,
        data: { ...domainRecord, customDomain: 42 },
      });
      await manager.loadByLocator(DOMAIN_LOCATOR);
      expect(manager.linkedCustomization.value?.name).toBe("Grace Church");
      expect(manager.linkedCustomization.value?.customDomain).toBeUndefined();
    });
  });

  describe("initialCustomizationSeed", () => {
    const sharedRecord = {
      id: "customization_shared",
      name: "Shared",
      variants: [
        {
          id: "variant_shared",
          name: "Shared variant",
          baseTheme: "light",
          themes: { primaryColor: "#abc123" },
          highlightColors: {},
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      defaultLightVariantId: "variant_shared",
      defaultVariantId: "variant_shared",
      logoUrl: null,
      createdAt: 1,
      updatedAt: 1,
      extensionSettings: {},
      extensionSets: [],
      extensionSettingDefaults: {},
      extensionSensitiveProxies: {},
    };
    const LOCATOR = "other-user.customization_shared";

    it("applies a matching seed synchronously, without calling os.getData()", () => {
      const linkedNavigation = createNavigationManager({
        initialHref: `http://localhost/?customization=${LOCATOR}`,
      });

      const { manager } = createManager(linkedNavigation, {
        locator: LOCATOR,
        customization: sharedRecord,
      });

      expect(getDataMock).not.toHaveBeenCalledWith(
        "other-user",
        "customization_shared"
      );
      expect(manager.linkedCustomization.value).toEqual(sharedRecord);
      expect(manager.initialCustomizationLoadSettled.value).toBe(true);
      expect(manager.activeCustomization.value?.id).toBe(
        "customization_shared"
      );
    });

    it("applies a resolved-missing seed (customization: null) without calling os.getData()", () => {
      const linkedNavigation = createNavigationManager({
        initialHref: `http://localhost/?customization=${LOCATOR}`,
      });

      const { manager } = createManager(linkedNavigation, {
        locator: LOCATOR,
        customization: null,
      });

      expect(getDataMock).not.toHaveBeenCalledWith(
        "other-user",
        "customization_shared"
      );
      expect(manager.linkedCustomization.value).toBeNull();
      expect(manager.initialCustomizationLoadSettled.value).toBe(true);
    });

    it("with revalidation, applies the seed first, then replaces it with the downloaded record", async () => {
      // A server on an older build drops fields it doesn't know, like the
      // default availability, from the record it embeds.
      getDataMock.mockResolvedValue({
        success: true,
        data: { ...sharedRecord, defaultExtensionAvailability: "hidden" },
      });
      const linkedNavigation = createNavigationManager({
        initialHref: `http://localhost/?customization=${LOCATOR}`,
      });

      const { manager } = createManager(
        linkedNavigation,
        { locator: LOCATOR, customization: sharedRecord },
        true
      );

      expect(manager.linkedCustomization.value).toEqual(sharedRecord);
      expect(manager.initialCustomizationLoadSettled.value).toBe(true);
      await vi.waitFor(() =>
        expect(manager.getActiveExtensionAvailability("ext.unreviewed")).toBe(
          "hidden"
        )
      );
      expect(getDataMock).toHaveBeenCalledWith(
        "other-user",
        "customization_shared"
      );
    });

    it("with revalidation, a seed that resolved as not found is downloaded again too", async () => {
      getDataMock.mockResolvedValue({ success: true, data: sharedRecord });
      const linkedNavigation = createNavigationManager({
        initialHref: `http://localhost/?customization=${LOCATOR}`,
      });

      const { manager } = createManager(
        linkedNavigation,
        { locator: LOCATOR, customization: null },
        true
      );

      await vi.waitFor(() =>
        expect(manager.linkedCustomization.value?.id).toBe(
          "customization_shared"
        )
      );
    });

    it("with revalidation, keeps the seed when downloading the record again fails", async () => {
      // Only the customization's own download fails; the viewer's other
      // records (variant and extension picks) still read as not found.
      getDataMock.mockImplementation(async (_recordName, address) => {
        if (address === "customization_shared") {
          throw new Error("network down");
        }
        return {
          success: false,
          errorCode: "data_not_found",
          errorMessage: "Data not found",
        };
      });
      const errorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined);
      const linkedNavigation = createNavigationManager({
        initialHref: `http://localhost/?customization=${LOCATOR}`,
      });

      const { manager } = createManager(
        linkedNavigation,
        { locator: LOCATOR, customization: sharedRecord },
        true
      );

      await vi.waitFor(() =>
        expect(errorSpy).toHaveBeenCalledWith(
          "Failed to load customization from locator:",
          LOCATOR,
          expect.any(Error)
        )
      );
      expect(manager.linkedCustomization.value).toEqual(sharedRecord);
      expect(manager.activeCustomizationPending.value).toBe(false);
      errorSpy.mockRestore();
    });

    it("with revalidation, counts the branding as still loading until the record arrives", async () => {
      let answer: (value: unknown) => void = () => {};
      getDataMock.mockImplementation(async (_recordName, address) =>
        address === "customization_shared"
          ? new Promise((resolve) => {
              answer = resolve;
            })
          : {
              success: false,
              errorCode: "data_not_found",
              errorMessage: "Data not found",
            }
      );
      const linkedNavigation = createNavigationManager({
        initialHref: `http://localhost/?customization=${LOCATOR}`,
      });

      const { manager } = createManager(
        linkedNavigation,
        { locator: LOCATOR, customization: sharedRecord },
        true
      );

      expect(manager.activeCustomizationPending.value).toBe(true);
      answer({ success: true, data: sharedRecord });
      await vi.waitFor(() =>
        expect(manager.activeCustomizationPending.value).toBe(false)
      );
    });

    it("without revalidation, a seed is final straight away", () => {
      const linkedNavigation = createNavigationManager({
        initialHref: `http://localhost/?customization=${LOCATOR}`,
      });

      const { manager } = createManager(linkedNavigation, {
        locator: LOCATOR,
        customization: sharedRecord,
      });

      expect(manager.activeCustomizationPending.value).toBe(false);
    });

    it("stops waiting on a stalled download after five seconds, and applies the branding if it arrives", async () => {
      vi.useFakeTimers();
      try {
        let answer: (value: unknown) => void = () => {};
        getDataMock.mockImplementation(async (_recordName, address) =>
          address === "customization_shared"
            ? new Promise((resolve) => {
                answer = resolve;
              })
            : {
                success: false,
                errorCode: "data_not_found",
                errorMessage: "Data not found",
              }
        );
        const linkedNavigation = createNavigationManager({
          initialHref: `http://localhost/?customization=${LOCATOR}`,
        });

        const { manager } = createManager(linkedNavigation);

        vi.advanceTimersByTime(4999);
        expect(manager.activeCustomizationPending.value).toBe(true);
        vi.advanceTimersByTime(1);
        expect(manager.activeCustomizationPending.value).toBe(false);

        answer({ success: true, data: sharedRecord });
        await vi.waitFor(() =>
          expect(manager.linkedCustomization.value?.id).toBe(
            "customization_shared"
          )
        );
      } finally {
        vi.useRealTimers();
      }
    });

    it("counts a link with no seed as still loading until its download ends, even when it fails", async () => {
      let fail: (error: Error) => void = () => {};
      getDataMock.mockImplementation(async (_recordName, address) =>
        address === "customization_shared"
          ? new Promise((_resolve, reject) => {
              fail = reject;
            })
          : {
              success: false,
              errorCode: "data_not_found",
              errorMessage: "Data not found",
            }
      );
      const errorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined);
      const linkedNavigation = createNavigationManager({
        initialHref: `http://localhost/?customization=${LOCATOR}`,
      });

      const { manager } = createManager(linkedNavigation);

      expect(manager.activeCustomizationPending.value).toBe(true);
      fail(new Error("network down"));
      await vi.waitFor(() =>
        expect(manager.activeCustomizationPending.value).toBe(false)
      );
      expect(manager.linkedCustomization.value).toBeNull();
      errorSpy.mockRestore();
    });

    // Regression guard for the asymmetry flagged in review: a fetched record
    // goes through `customizationSchema.safeParse`/`narrowVariants` before
    // being trusted, but the seed — which also crosses a server/client JSON
    // boundary — used to be assigned straight to `linkedCustomization` with
    // no such check. Without this, the two paths could silently drift apart
    // the next time the schema changes (a new required field, say): the
    // fetch path would reject a bad record, the seed path would wave it
    // through.
    it("ignores a seed for the matching locator that fails schema validation, falling back to a normal fetch", async () => {
      getDataMock.mockResolvedValue({ success: true, data: sharedRecord });
      const linkedNavigation = createNavigationManager({
        initialHref: `http://localhost/?customization=${LOCATOR}`,
      });

      const { manager } = createManager(linkedNavigation, {
        locator: LOCATOR,
        // Violates `customizationSchema`'s `variants` min(1) — exactly the
        // kind of shape `safeParse` rejects on the fetch path.
        customization: { ...sharedRecord, variants: [] },
      });
      await manager.initialCustomizationLoadPromise;

      expect(getDataMock).toHaveBeenCalledWith(
        "other-user",
        "customization_shared"
      );
      expect(manager.linkedCustomization.value?.id).toBe(
        "customization_shared"
      );
      expect(warnSpy).toHaveBeenCalled();
    });

    it("ignores a seed for a different locator and fetches normally instead", async () => {
      getDataMock.mockResolvedValue({ success: true, data: sharedRecord });
      const linkedNavigation = createNavigationManager({
        initialHref: `http://localhost/?customization=${LOCATOR}`,
      });

      const { manager } = createManager(linkedNavigation, {
        locator: "other-user.customization_stale",
        customization: { ...sharedRecord, id: "customization_stale" },
      });
      await manager.initialCustomizationLoadPromise;

      expect(getDataMock).toHaveBeenCalledWith(
        "other-user",
        "customization_shared"
      );
      expect(manager.linkedCustomization.value?.id).toBe(
        "customization_shared"
      );
    });

    it("getInitialCustomizationSeed() returns null with no ?customization= param", () => {
      const { manager } = createManager();

      expect(manager.getInitialCustomizationSeed()).toBeNull();
    });

    it("getInitialCustomizationSeed() reflects a load that resolved to a customization", async () => {
      getDataMock.mockResolvedValue({ success: true, data: sharedRecord });
      const linkedNavigation = createNavigationManager({
        initialHref: `http://localhost/?customization=${LOCATOR}`,
      });

      const { manager } = createManager(linkedNavigation);
      await manager.initialCustomizationLoadPromise;

      expect(manager.getInitialCustomizationSeed()).toEqual({
        locator: LOCATOR,
        customization: manager.linkedCustomization.value,
      });
    });

    it("getInitialCustomizationSeed() reflects a load that resolved to 'not found'", async () => {
      getDataMock.mockResolvedValue({
        success: false,
        errorCode: "data_not_found",
        errorMessage: "Data not found",
      });
      const linkedNavigation = createNavigationManager({
        initialHref:
          "http://localhost/?customization=owner.customization_missing",
      });

      const { manager } = createManager(linkedNavigation);
      await manager.initialCustomizationLoadPromise;

      expect(manager.getInitialCustomizationSeed()).toEqual({
        locator: "owner.customization_missing",
        customization: null,
      });
    });

    // The regression this guards against: if a timed-out SSR load were
    // seeded as "not found", the client would trust that and never make its
    // own attempt — silently dropping a customization that might have
    // resolved fine given more time. `getInitialCustomizationSeed()` must
    // stay null so `entry-ssr.tsx` embeds nothing for the client to (wrongly)
    // trust.
    it("getInitialCustomizationSeed() stays null when the SSR timeout backstop fired before the load completed", async () => {
      vi.useFakeTimers();
      getDataMock.mockReturnValue(new Promise(() => {}));
      const linkedNavigation = createNavigationManager({
        initialHref: `http://localhost/?customization=${LOCATOR}`,
      });

      try {
        import.meta.env.SSR = true;
        const { manager } = createManager(linkedNavigation);

        await vi.advanceTimersByTimeAsync(5000);

        expect(manager.initialCustomizationLoadSettled.value).toBe(true);
        expect(manager.getInitialCustomizationSeed()).toBeNull();
      } finally {
        delete import.meta.env.SSR;
        vi.clearAllTimers();
        vi.useRealTimers();
      }
    });
  });

  it("an in-progress edit draft takes priority over a URL-linked customization", async () => {
    const sharedRecord = {
      id: "customization_shared",
      name: "Shared",
      variants: [
        {
          id: "variant_shared",
          name: "Shared variant",
          themes: { primaryColor: "#abc123" },
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      defaultVariantId: "variant_shared",
      logoUrl: null,
      createdAt: 1,
      updatedAt: 1,
    };
    getDataMock.mockResolvedValue({ success: true, data: sharedRecord });
    const linkedNavigation = createNavigationManager({
      initialHref:
        "http://localhost/?customization=other-user.customization_shared",
    });
    const { manager } = createManager(linkedNavigation);
    const ownCustomization = await manager.create();
    await Promise.resolve();
    await Promise.resolve();
    // Confirm the link actually resolved first, so the next assertion is
    // proving the draft overrides it, not just that the link never loaded.
    expect(manager.activeCustomization.value?.id).toBe("customization_shared");

    manager.startEditing(ownCustomization.id);

    expect(manager.activeCustomization.value?.id).toBe(ownCustomization.id);
  });

  it("an owner's saved edits still apply after closing the editor on their own customization opened from its share link", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    getDataMock.mockResolvedValue({ success: true, data: created });
    await manager.loadByLocator(`studio-1.${created.id}`);
    expect(manager.getActiveExtensionAvailability("ext.unreviewed")).toBe(
      "available"
    );

    manager.startEditing(created.id);
    manager.setEditingDefaultExtensionAvailability("hidden");
    await manager.saveEditingCustomization();
    manager.stopEditing();

    expect(manager.getActiveExtensionAvailability("ext.unreviewed")).toBe(
      "hidden"
    );
  });

  it("saveEditingCustomization() rejects when the server refuses the record, leaving the saved list, the share-link copy and the draft's unsaved state as they were", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    getDataMock.mockResolvedValue({ success: true, data: created });
    await manager.loadByLocator(`user-1.${created.id}`);
    manager.startEditing(created.id);
    manager.setEditingDefaultExtensionAvailability("hidden");
    recordDataMock.mockResolvedValue({
      success: false,
      errorCode: "not_authorized",
      errorMessage: "Not authorized",
    });

    await expect(manager.saveEditingCustomization()).rejects.toThrow(
      "not_authorized"
    );

    expect(manager.hasUnsavedChanges.value).toBe(true);
    expect(
      manager.customizations.value[0]?.defaultExtensionAvailability
    ).toBeUndefined();
    manager.stopEditing();
    expect(manager.getActiveExtensionAvailability("ext.unreviewed")).toBe(
      "available"
    );
  });

  it("a refused auto-save is logged, not thrown, and leaves the draft unsaved", async () => {
    vi.useFakeTimers();
    const errorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    try {
      const { manager } = createManager();
      const created = await manager.create();
      manager.startEditing(created.id);
      recordDataMock.mockResolvedValue({
        success: false,
        errorCode: "subscription_limit_reached",
        errorMessage: "Limit reached",
      });

      manager.setEditingDefaultExtensionAvailability("hidden");
      await vi.advanceTimersByTimeAsync(5000);

      expect(errorSpy).toHaveBeenCalledWith(
        "Failed to auto-save customization:",
        expect.any(Error)
      );
      expect(manager.hasUnsavedChanges.value).toBe(true);
    } finally {
      errorSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it("saving one customization leaves a different share-link customization as it was", async () => {
    const { manager } = createManager();
    const created = await manager.create();
    const other = { ...created, id: "customization_other" };
    getDataMock.mockResolvedValue({ success: true, data: other });
    await manager.loadByLocator(`someone-else.${other.id}`);

    manager.startEditing(created.id);
    manager.setEditingDefaultExtensionAvailability("hidden");
    await manager.saveEditingCustomization();
    manager.stopEditing();

    expect(manager.linkedCustomization.value?.id).toBe(other.id);
    expect(manager.getActiveExtensionAvailability("ext.unreviewed")).toBe(
      "available"
    );
  });

  it("a signed-out viewer opening a share link gets the saved default availability, from a fresh fetch and from the server-rendered seed", async () => {
    const { manager: owner } = createManager();
    const created = await owner.create();
    owner.startEditing(created.id);
    owner.setEditingDefaultExtensionAvailability("hidden");
    recordDataMock.mockClear();
    await owner.saveEditingCustomization();
    const [, , savedRecord] = recordDataMock.mock.calls.find(
      ([, address]) => address === created.id
    )!;

    login.userId.value = null;
    getDataMock.mockResolvedValue({
      success: true,
      data: JSON.parse(JSON.stringify(savedRecord)),
    });
    const linkedNavigation = createNavigationManager({
      initialHref: `http://localhost/?customization=user-1.${created.id}`,
    });
    const { manager: server } = createManager(linkedNavigation);
    await server.initialCustomizationLoadPromise;
    const seed = JSON.parse(
      JSON.stringify(server.getInitialCustomizationSeed())
    ) as InitialCustomizationSeed;
    const { manager: client } = createManager(linkedNavigation, seed);

    expect(server.getActiveExtensionAvailability("ext.unreviewed")).toBe(
      "hidden"
    );
    expect(client.getActiveExtensionAvailability("ext.unreviewed")).toBe(
      "hidden"
    );
  });

  it("loadByLocator() ignores a malformed locator", async () => {
    const { manager } = createManager();
    getDataMock.mockClear();

    await manager.loadByLocator("no-dot-here");

    expect(manager.linkedCustomization.value).toBeNull();
    expect(getDataMock).not.toHaveBeenCalled();
  });

  it("loadByLocator() ignores a locator for a record that doesn't exist", async () => {
    getDataMock.mockResolvedValue({
      success: false,
      errorCode: "data_not_found",
      errorMessage: "Data not found",
    });
    const { manager } = createManager();

    await manager.loadByLocator("owner.customization_missing");

    expect(manager.linkedCustomization.value).toBeNull();
  });

  describe("light and dark defaults", () => {
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    /** A stored record with one variant per `[id, baseTheme]` pair. */
    function makeRecord(
      id: string,
      variants: [string, string][],
      defaults: {
        defaultVariantId: string;
        defaultLightVariantId?: string;
        defaultDarkVariantId?: string;
      }
    ) {
      return {
        id,
        name: id,
        variants: variants.map(([variantId, baseTheme]) => ({
          id: variantId,
          name: variantId,
          baseTheme,
          themes: {},
          highlightColors: {},
          createdAt: 1,
          updatedAt: 1,
        })),
        ...defaults,
        logoUrl: null,
        createdAt: 1,
        updatedAt: 1,
      };
    }

    const legacyRecord = makeRecord(
      "customization_legacy",
      [
        ["day", "light"],
        ["night", "dark"],
        ["midnight", "dark"],
      ],
      { defaultVariantId: "midnight" }
    );

    const whiteLabelRecord = makeRecord(
      "customization_white_label",
      [
        ["brand_a", "brand"],
        ["brand_b", "brand"],
      ],
      { defaultVariantId: "brand_b" }
    );

    function listRecords(...records: ReturnType<typeof makeRecord>[]) {
      listAllDataByMarkerMock.mockResolvedValue({
        success: true,
        items: records.map((data) => ({ address: data.id, data })),
      });
    }

    it("load() fills in a legacy record's light and dark defaults from its old default, else the first variant of each kind", async () => {
      listRecords(legacyRecord, whiteLabelRecord);
      const { manager } = createManager();

      await manager.load();

      const [legacy, whiteLabel] = manager.customizations.value;
      expect(legacy).toMatchObject({
        defaultLightVariantId: "day",
        defaultDarkVariantId: "midnight",
        defaultVariantId: "midnight",
      });
      expect(whiteLabel?.defaultLightVariantId).toBeUndefined();
      expect(whiteLabel?.defaultDarkVariantId).toBeUndefined();
      expect(whiteLabel?.defaultVariantId).toBe("brand_b");
    });

    it("load() keeps a stored default of the right kind and replaces one that points at a variant of the other kind", async () => {
      listRecords(
        makeRecord(
          "customization_mixed",
          [
            ["day", "light"],
            ["dusk", "light"],
            ["night", "dark"],
          ],
          {
            defaultVariantId: "day",
            defaultLightVariantId: "dusk",
            defaultDarkVariantId: "day",
          }
        )
      );
      const { manager } = createManager();

      await manager.load();

      expect(manager.customizations.value[0]).toMatchObject({
        defaultLightVariantId: "dusk",
        defaultDarkVariantId: "night",
      });
    });

    it("shows a linked legacy record's old default to a System viewer on a dark device, not its first dark variant", async () => {
      stubColorScheme(true);
      getDataMock.mockResolvedValue({ success: true, data: legacyRecord });
      const { manager, theme } = createManager();
      theme.setTheme(SYSTEM_THEME_ID);

      await manager.loadByLocator("owner.customization_legacy");

      expect(manager.isFollowingSystemScheme.value).toBe(true);
      expect(manager.activeVariant.value?.id).toBe("midnight");
    });

    it("getPreviewVariant() uses the default for the app theme's scheme, else the fallback default", async () => {
      const schemed = makeRecord(
        "customization_schemed",
        [
          ["day", "light"],
          ["dusk", "light"],
          ["night", "dark"],
          ["midnight", "dark"],
        ],
        {
          defaultVariantId: "day",
          defaultLightVariantId: "dusk",
          defaultDarkVariantId: "midnight",
        }
      );
      listRecords(schemed, whiteLabelRecord);
      const { manager } = createManager();
      await manager.load();
      const [loadedSchemed, loadedWhiteLabel] = manager.customizations.value;

      expect(manager.getPreviewVariant(loadedSchemed!)?.id).toBe("dusk");
      expect(manager.getPreviewVariant(loadedWhiteLabel!)?.id).toBe("brand_b");

      settings.setThemeId("dark");

      expect(manager.getPreviewVariant(loadedSchemed!)?.id).toBe("midnight");
      expect(manager.getPreviewVariant(loadedWhiteLabel!)?.id).toBe("brand_b");
    });

    it("setEditingDefaultVariant() on a brand-based variant sets the fallback default, not a light or dark one", async () => {
      listRecords(whiteLabelRecord);
      const { manager } = createManager();
      await manager.load();
      manager.startEditing(whiteLabelRecord.id);

      manager.setEditingDefaultVariant("brand_a");

      const draft = manager.editingCustomization.value;
      expect(draft?.defaultVariantId).toBe("brand_a");
      expect(draft?.defaultLightVariantId).toBeUndefined();
      expect(draft?.defaultDarkVariantId).toBeUndefined();
    });

    it("setEditingDefaultVariant() moves the fallback default along with the light or dark default of its own kind only", async () => {
      listRecords(
        makeRecord(
          "customization_sync",
          [
            ["day", "light"],
            ["dusk", "light"],
            ["night", "dark"],
            ["midnight", "dark"],
          ],
          { defaultVariantId: "day" }
        )
      );
      const { manager } = createManager();
      await manager.load();
      manager.startEditing("customization_sync");

      manager.setEditingDefaultVariant("midnight");

      expect(manager.editingCustomization.value?.defaultVariantId).toBe("day");

      manager.setEditingDefaultVariant("dusk");

      expect(manager.editingCustomization.value?.defaultVariantId).toBe("dusk");
    });

    it("removeEditingVariant() moves a removed fallback default to a remaining variant of the same kind", async () => {
      listRecords(
        makeRecord(
          "customization_mixed_brand",
          [
            ["day", "light"],
            ["acme_a", "acme"],
            ["acme_b", "acme"],
          ],
          { defaultVariantId: "acme_b" }
        )
      );
      const { manager } = createManager();
      await manager.load();
      manager.startEditing("customization_mixed_brand");

      manager.removeEditingVariant("acme_b");

      expect(manager.editingCustomization.value?.defaultVariantId).toBe(
        "acme_a"
      );
    });

    it("removeEditingVariant() moves a removed fallback default with none of its kind left to the other kind's default", async () => {
      listRecords(
        makeRecord(
          "customization_last_light",
          [
            ["day", "light"],
            ["night", "dark"],
            ["midnight", "dark"],
          ],
          {
            defaultVariantId: "day",
            defaultLightVariantId: "day",
            defaultDarkVariantId: "midnight",
          }
        )
      );
      const { manager } = createManager();
      await manager.load();
      manager.startEditing("customization_last_light");

      manager.removeEditingVariant("day");

      const draft = manager.editingCustomization.value!;
      expect(draft.defaultVariantId).toBe("midnight");
      settings.setThemeId("light");
      expect(manager.getPreviewVariant(draft)?.id).toBe("midnight");
    });

    it("applyPresetToEditingVariant() moves the fallback default to its new kind's default when its base changes", async () => {
      listRecords(
        makeRecord(
          "customization_switch_kind",
          [
            ["day", "light"],
            ["sunrise", "light"],
            ["midnight", "dark"],
          ],
          {
            defaultVariantId: "day",
            defaultLightVariantId: "day",
            defaultDarkVariantId: "midnight",
          }
        )
      );
      const { manager } = createManager();
      await manager.load();
      manager.startEditing("customization_switch_kind");

      manager.applyPresetToEditingVariant("day", "dark");

      expect(manager.editingCustomization.value).toMatchObject({
        defaultVariantId: "midnight",
        defaultLightVariantId: "sunrise",
        defaultDarkVariantId: "midnight",
      });
    });

    it("moves a loaded record's fallback default to the default of its kind when the two disagree", async () => {
      listRecords(
        makeRecord(
          "customization_out_of_step",
          [
            ["dusk", "light"],
            ["night", "dark"],
            ["midnight", "dark"],
          ],
          {
            defaultVariantId: "night",
            defaultLightVariantId: "dusk",
            defaultDarkVariantId: "midnight",
          }
        )
      );
      const { manager } = createManager();

      await manager.load();

      expect(manager.customizations.value[0]?.defaultVariantId).toBe(
        "midnight"
      );
    });

    it("shows the fallback default, not the first variant based on it, to a viewer on a brand app theme", async () => {
      getDataMock.mockResolvedValue({ success: true, data: whiteLabelRecord });
      const { manager } = createManager();
      settings.setThemeId("brand");

      await manager.loadByLocator("owner.customization_white_label");

      expect(manager.activeVariant.value?.id).toBe("brand_b");
      expect(
        manager.getPreviewVariant(manager.activeCustomization.value!)?.id
      ).toBe("brand_b");
    });

    it("shows the fallback default, not the first variant based on it, when an embed link names its brand theme", async () => {
      getDataMock.mockResolvedValue({ success: true, data: whiteLabelRecord });
      const { manager } = createManager(
        createNavigationManager({
          initialHref: "http://localhost/?embed=minimal&app.themeId=brand",
        })
      );
      settings.setThemeId("brand");

      await manager.loadByLocator("owner.customization_white_label");

      expect(manager.activeVariant.value?.id).toBe("brand_b");
    });
  });

  describe("system color scheme", () => {
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    /** A draft with a Light-based and a Dark-based variant, open in the editor so it counts as active. */
    async function createLightAndDarkCustomization(
      manager: ReturnType<typeof createManager>["manager"]
    ) {
      const created = await manager.create();
      manager.startEditing(created.id);
      const light = created.variants[0]!;
      manager.applyPresetToEditingVariant(light.id, "light");
      const dark = manager.addEditingVariant()!;
      manager.applyPresetToEditingVariant(dark.id, "dark");
      return { lightVariantId: light.id, darkVariantId: dark.id };
    }

    it("uses the customization default when the embed theme matches no variant", async () => {
      const { manager } = createManager(
        createNavigationManager({
          initialHref: "http://localhost/?embed=minimal&app.themeId=dark",
        })
      );
      const created = await manager.create();
      manager.startEditing(created.id);
      const light = created.variants[0]!;
      manager.applyPresetToEditingVariant(light.id, "light");
      const saved = manager.addEditingVariant()!;
      manager.applyPresetToEditingVariant(saved.id, "light");
      manager.setEditingDefaultVariant(light.id);
      await manager.selectActiveVariant(saved.id);
      settings.setThemeId("dark");

      expect(manager.activeVariant.value?.id).toBe(light.id);
    });

    it("follows the embed link's theme instead of a saved variant", async () => {
      const { manager } = createManager(
        createNavigationManager({
          initialHref: "http://localhost/?embed=minimal&app.themeId=dark",
        })
      );
      const { lightVariantId, darkVariantId } =
        await createLightAndDarkCustomization(manager);
      await manager.selectActiveVariant(lightVariantId);
      settings.setThemeId("dark");

      expect(manager.activeVariant.value?.id).toBe(darkVariantId);

      settings.setThemeId("light");

      expect(manager.activeVariant.value?.id).toBe(lightVariantId);
    });

    it("uses the default for the embed link's theme, not the first variant based on it", async () => {
      const { manager } = createManager(
        createNavigationManager({
          initialHref: "http://localhost/?embed=minimal&app.themeId=dark",
        })
      );
      await createLightAndDarkCustomization(manager);
      const defaultDark = manager.addEditingVariant()!;
      manager.applyPresetToEditingVariant(defaultDark.id, "dark");
      manager.setEditingDefaultVariant(defaultDark.id);
      settings.setThemeId("dark");

      expect(manager.activeVariant.value?.id).toBe(defaultDark.id);
    });

    it("moves the dark default to the first remaining dark variant when it's removed, and clears it when none is left", async () => {
      const { manager } = createManager();
      const { darkVariantId } = await createLightAndDarkCustomization(manager);
      const defaultDark = manager.addEditingVariant()!;
      manager.applyPresetToEditingVariant(defaultDark.id, "dark");
      manager.setEditingDefaultVariant(defaultDark.id);

      manager.removeEditingVariant(defaultDark.id);

      expect(manager.editingCustomization.value?.defaultDarkVariantId).toBe(
        darkVariantId
      );

      manager.removeEditingVariant(darkVariantId);

      expect(
        manager.editingCustomization.value?.defaultDarkVariantId
      ).toBeUndefined();
    });

    it("moves the dark default to the first remaining dark variant when its base changes to light, leaving the light default alone", async () => {
      const { manager } = createManager();
      const { lightVariantId, darkVariantId } =
        await createLightAndDarkCustomization(manager);
      const defaultDark = manager.addEditingVariant()!;
      manager.applyPresetToEditingVariant(defaultDark.id, "dark");
      manager.setEditingDefaultVariant(defaultDark.id);

      manager.applyPresetToEditingVariant(defaultDark.id, "light");

      expect(manager.editingCustomization.value).toMatchObject({
        defaultLightVariantId: lightVariantId,
        defaultDarkVariantId: darkVariantId,
      });
    });

    it("makes the first dark variant added to a light-only customization its dark default", async () => {
      const { manager } = createManager();
      const created = await manager.create();
      manager.startEditing(created.id);
      manager.applyPresetToEditingVariant(created.variants[0]!.id, "light");
      expect(
        manager.editingCustomization.value?.defaultDarkVariantId
      ).toBeUndefined();

      settings.setThemeId("dark");
      const dark = manager.addEditingVariant()!;

      expect(dark.baseTheme).toBe("dark");
      expect(manager.editingCustomization.value?.defaultDarkVariantId).toBe(
        dark.id
      );
    });

    it("follows the device between a customization's light and dark variants once the viewer picks System", async () => {
      const emitChange = stubColorScheme(false);
      const { manager } = createManager();
      const { lightVariantId, darkVariantId } =
        await createLightAndDarkCustomization(manager);

      await manager.selectActiveVariant(SYSTEM_THEME_ID);

      expect(manager.canFollowSystemScheme.value).toBe(true);
      expect(manager.isFollowingSystemScheme.value).toBe(true);
      expect(manager.activeVariant.value?.id).toBe(lightVariantId);

      emitChange(true);

      expect(manager.activeVariant.value?.id).toBe(darkVariantId);
      expect(
        manager.activeResolvedTheme.value?.variables.readerBackground
      ).toBe(DARK_THEME.variables.readerBackground);
    });

    it("applies the scheme-matching variant to a viewer on the System theme who has never picked one here", async () => {
      stubColorScheme(true);
      const { manager, theme } = createManager();
      const { lightVariantId, darkVariantId } =
        await createLightAndDarkCustomization(manager);
      manager.setEditingDefaultVariant(lightVariantId);
      theme.setTheme(SYSTEM_THEME_ID);

      expect(manager.isFollowingSystemScheme.value).toBe(true);
      expect(manager.activeVariant.value?.id).toBe(darkVariantId);
    });

    it("keeps an explicitly picked variant even while the app theme is System", async () => {
      stubColorScheme(true);
      const { manager, theme } = createManager();
      const { lightVariantId } = await createLightAndDarkCustomization(manager);
      theme.setTheme(SYSTEM_THEME_ID);

      await manager.selectActiveVariant(lightVariantId);

      expect(manager.isFollowingSystemScheme.value).toBe(false);
      expect(manager.activeVariant.value?.id).toBe(lightVariantId);
    });

    it("cannot follow the device when the customization only covers one color scheme", async () => {
      stubColorScheme(true);
      const { manager, theme } = createManager();
      const created = await manager.create();
      manager.startEditing(created.id);
      const only = created.variants[0]!;
      manager.applyPresetToEditingVariant(only.id, "light");
      theme.setTheme(SYSTEM_THEME_ID);

      expect(manager.canFollowSystemScheme.value).toBe(false);
      expect(manager.isFollowingSystemScheme.value).toBe(false);
      expect(manager.activeVariant.value?.id).toBe(only.id);
    });

    it("never stores the System id as a variant's base theme", async () => {
      stubColorScheme(true);
      const { manager, theme } = createManager();
      theme.setTheme(SYSTEM_THEME_ID);

      const created = await manager.create();
      manager.startEditing(created.id);
      const added = manager.addEditingVariant()!;

      expect(created.variants[0]?.baseTheme).toBe("dark");
      expect(added.baseTheme).toBe("dark");
      expect(manager.resolveVariantBaseTheme(added).id).toBe("dark");
    });
  });
  describe("shared customizations (CasualOS studios)", () => {
    /** Data stored per record, the way the records server keeps it. */
    let records: Map<string, Map<string, { data: unknown; marker?: string }>>;
    /** Studios the signed-in user is in, with their role. */
    let studios: {
      studioId: string;
      displayName: string;
      role: "admin" | "member";
    }[];

    const store = (recordName: string) => {
      let record = records.get(recordName);
      if (!record) {
        record = new Map();
        records.set(recordName, record);
      }
      return record;
    };

    /** One of the user's own customizations, from before new ones started in a studio. */
    const personalCustomization = (id: string, updatedAt = 1000) => {
      const variant = {
        id: "variant-1",
        name: "Light",
        baseTheme: "light",
        themes: {},
        highlightColors: {},
        createdAt: 1,
        updatedAt: 1,
      };
      return {
        id,
        name: "Grace Church",
        variants: [variant],
        defaultVariantId: variant.id,
        logoUrl: null,
        icons: {},
        createdAt: 1,
        updatedAt,
        extensionSettings: {},
        extensionSettingDefaults: {},
        extensionSensitiveProxies: {},
      };
    };

    /** A customization saved in a studio, as another member's save would leave it. */
    const sharedCustomization = (
      studioId: string,
      id: string,
      updatedAt = 1000
    ) => ({ ...personalCustomization(id, updatedAt), studioId });

    /** Loads one of the user's own customizations kept in their own record. */
    const createOwn = async (
      manager: ReturnType<typeof createManager>["manager"]
    ): Promise<SeedBibleCustomization> => {
      const id = "customization_own";
      store("user-1").set(id, {
        data: personalCustomization(id),
        marker: CUSTOMIZATION_MARKER,
      });
      await manager.load();
      return manager.customizations.value.find((c) => c.id === id)!;
    };

    beforeEach(() => {
      records = new Map();
      studios = [];
      listStudiosMock.mockImplementation(async () => ({
        success: true,
        studios: structuredClone(studios),
      }));
      getDataMock.mockImplementation(
        async (recordName: string, address: string) => {
          const entry = records.get(recordName)?.get(address);
          return entry
            ? { success: true, data: structuredClone(entry.data) }
            : { success: false, errorCode: "data_not_found", errorMessage: "" };
        }
      );
      recordDataMock.mockImplementation(
        async (
          recordName: string,
          address: string,
          data: unknown,
          options: { marker?: string }
        ) => {
          store(recordName).set(address, {
            data: structuredClone(data),
            marker: options.marker,
          });
          return { success: true };
        }
      );
      eraseDataMock.mockImplementation(
        async (recordName: string, address: string) => {
          const erased = records.get(recordName)?.delete(address);
          return erased
            ? { success: true }
            : { success: false, errorCode: "data_not_found", errorMessage: "" };
        }
      );
      listAllDataByMarkerMock.mockImplementation(
        async (recordName: string, marker: string) => ({
          success: true,
          items: [...(records.get(recordName)?.entries() ?? [])]
            .filter(([, entry]) => entry.marker === marker)
            .map(([address, entry]) => ({
              address,
              data: structuredClone(entry.data),
            })),
        })
      );
    });

    const joinStudio = (
      studioId: string,
      role: "admin" | "member" = "member"
    ) => {
      studios.push({ studioId, displayName: studioId, role });
    };

    const saveAsAnotherMember = (
      studioId: string,
      id: string,
      updatedAt: number
    ) => {
      const current = records.get(studioId)!.get(id)!.data as ReturnType<
        typeof sharedCustomization
      >;
      store(studioId).set(id, {
        data: { ...current, name: "Renamed by someone else", updatedAt },
        marker: CUSTOMIZATION_MARKER,
      });
    };

    it("load() lists the customizations of every studio the user is in, alongside their own", async () => {
      const { manager } = createManager();
      const own = await createOwn(manager);
      joinStudio("studio-1");
      store("studio-1").set("customization_shared", {
        data: sharedCustomization("studio-1", "customization_shared"),
        marker: CUSTOMIZATION_MARKER,
      });

      await manager.load();

      expect(manager.customizations.value.map((c) => c.id).sort()).toEqual(
        [own.id, "customization_shared"].sort()
      );
      const shared = manager.customizations.value.find(
        (c) => c.id === "customization_shared"
      )!;
      expect(manager.getStudioRole(shared)).toBe("member");
    });

    it("load() skips a record in a studio that says it belongs to another studio", async () => {
      joinStudio("studio-1");
      store("studio-1").set("customization_stray", {
        data: sharedCustomization("studio-2", "customization_stray"),
        marker: CUSTOMIZATION_MARKER,
      });
      const { manager } = createManager();

      await manager.load();

      expect(manager.customizations.value).toEqual([]);
    });

    it("load() still shows the user's own customizations when their studios can't be listed", async () => {
      const { manager } = createManager();
      const own = await createOwn(manager);
      listStudiosMock.mockResolvedValue({
        success: false,
        errorCode: "server_error",
        errorMessage: "",
      });

      await manager.load();

      expect(manager.customizations.value.map((c) => c.id)).toEqual([own.id]);
    });

    it("saves a shared customization's edits into its studio's record, and links to it there", async () => {
      joinStudio("studio-1");
      store("studio-1").set("customization_shared", {
        data: sharedCustomization("studio-1", "customization_shared"),
        marker: CUSTOMIZATION_MARKER,
      });
      const { manager } = createManager();
      await manager.load();
      manager.startEditing("customization_shared");

      manager.updateEditingName("New name");
      await manager.saveEditingCustomization();

      expect(
        (
          records.get("studio-1")!.get("customization_shared")!.data as {
            name: string;
          }
        ).name
      ).toBe("New name");
      expect(records.get("user-1")?.has("customization_shared")).toBeFalsy();
      expect(manager.activeCustomizationLocator.value).toBe(
        "studio-1.customization_shared"
      );
      expect(
        manager.getShareLink(manager.editingCustomization.value!)
      ).toContain("customization=studio-1.customization_shared");
    });

    it("keeps saving a shared draft while nobody else saves it", async () => {
      joinStudio("studio-1");
      store("studio-1").set("customization_shared", {
        data: sharedCustomization("studio-1", "customization_shared"),
        marker: CUSTOMIZATION_MARKER,
      });
      const { manager } = createManager();
      await manager.load();
      manager.startEditing("customization_shared");

      manager.updateEditingName("First");
      await manager.saveEditingCustomization();
      manager.updateEditingName("Second");
      await manager.saveEditingCustomization();

      expect(manager.saveConflict.value).toBeNull();
      expect(
        (
          records.get("studio-1")!.get("customization_shared")!.data as {
            name: string;
          }
        ).name
      ).toBe("Second");
    });

    it("refuses to save over someone else's newer save, and reports the conflict instead", async () => {
      joinStudio("studio-1");
      store("studio-1").set("customization_shared", {
        data: sharedCustomization("studio-1", "customization_shared"),
        marker: CUSTOMIZATION_MARKER,
      });
      const { manager } = createManager();
      await manager.load();
      manager.startEditing("customization_shared");
      saveAsAnotherMember("studio-1", "customization_shared", 2000);

      manager.updateEditingName("Mine");
      await expect(manager.saveEditingCustomization()).rejects.toBeInstanceOf(
        CustomizationSaveConflictError
      );

      expect(
        (
          records.get("studio-1")!.get("customization_shared")!.data as {
            name: string;
          }
        ).name
      ).toBe("Renamed by someone else");
      expect(manager.saveConflict.value?.theirs.name).toBe(
        "Renamed by someone else"
      );
      expect(manager.hasUnsavedChanges.value).toBe(true);
    });

    it("resolveSaveConflict('use-theirs') swaps the draft for the other save", async () => {
      joinStudio("studio-1");
      store("studio-1").set("customization_shared", {
        data: sharedCustomization("studio-1", "customization_shared"),
        marker: CUSTOMIZATION_MARKER,
      });
      const { manager } = createManager();
      await manager.load();
      manager.startEditing("customization_shared");
      saveAsAnotherMember("studio-1", "customization_shared", 2000);
      manager.updateEditingName("Mine");
      await manager.saveEditingCustomization().catch(() => undefined);

      const replacedBefore = manager.draftReplacedCount.value;

      await manager.resolveSaveConflict("use-theirs");

      expect(manager.saveConflict.value).toBeNull();
      expect(manager.editingCustomization.value?.name).toBe(
        "Renamed by someone else"
      );
      // So the editor's fields that hold typed text show their copy.
      expect(manager.draftReplacedCount.value).toBe(replacedBefore + 1);
      expect(manager.hasUnsavedChanges.value).toBe(false);
      // Later edits build on their copy, so they save without a conflict.
      manager.updateEditingName("After");
      await manager.saveEditingCustomization();
      expect(
        (
          records.get("studio-1")!.get("customization_shared")!.data as {
            name: string;
          }
        ).name
      ).toBe("After");
    });

    it("resolveSaveConflict('keep-mine') saves the draft over the other save", async () => {
      joinStudio("studio-1");
      store("studio-1").set("customization_shared", {
        data: sharedCustomization("studio-1", "customization_shared"),
        marker: CUSTOMIZATION_MARKER,
      });
      const { manager } = createManager();
      await manager.load();
      manager.startEditing("customization_shared");
      saveAsAnotherMember("studio-1", "customization_shared", 2000);
      manager.updateEditingName("Mine");
      await manager.saveEditingCustomization().catch(() => undefined);

      await manager.resolveSaveConflict("keep-mine");

      expect(manager.saveConflict.value).toBeNull();
      expect(
        (
          records.get("studio-1")!.get("customization_shared")!.data as {
            name: string;
          }
        ).name
      ).toBe("Mine");
    });

    it("an auto-save that hits a conflict reports it without logging an error", async () => {
      vi.useFakeTimers();
      try {
        joinStudio("studio-1");
        store("studio-1").set("customization_shared", {
          data: sharedCustomization("studio-1", "customization_shared"),
          marker: CUSTOMIZATION_MARKER,
        });
        const errorSpy = vi
          .spyOn(console, "error")
          .mockImplementation(() => undefined);
        const { manager } = createManager();
        await manager.load();
        manager.startEditing("customization_shared");
        saveAsAnotherMember("studio-1", "customization_shared", 2000);

        manager.updateEditingName("Mine");
        await vi.advanceTimersByTimeAsync(5000);

        expect(manager.saveConflict.value).not.toBeNull();
        expect(errorSpy).not.toHaveBeenCalled();
        errorSpy.mockRestore();
      } finally {
        vi.useRealTimers();
      }
    });

    it("doesn't check personal customizations for conflicts", async () => {
      const { manager } = createManager();
      const own = await createOwn(manager);
      manager.startEditing(own.id);
      getDataMock.mockClear();

      manager.updateEditingName("Renamed");
      await manager.saveEditingCustomization();

      expect(getDataMock).not.toHaveBeenCalled();
      expect(manager.saveConflict.value).toBeNull();
    });

    it("lets a member who isn't its creator delete it, leaving a key only the creator may erase", async () => {
      const pointer = (recordName: string, address: string) => ({
        recordName,
        address,
        host: "api.example.com",
        defaultHost: "api.example.com",
        visibility: "public" as const,
        requestMapping: { "headers.authorization.bearer": "apiKey" },
        keys: ["apiKey"],
      });
      joinStudio("studio-1");
      store("studio-1").set("customization_shared", {
        data: {
          ...sharedCustomization("studio-1", "customization_shared"),
          extensionSensitiveProxies: {
            "ext-1": { old: pointer("creator-1", "creator-proxy") },
            "ext-2": { current: pointer("studio-1", "studio-proxy") },
          },
        },
        marker: CUSTOMIZATION_MARKER,
      });
      const eraseProxyMock = vi
        .spyOn(os, "eraseProxy")
        .mockImplementation(async (recordName) =>
          recordName === "creator-1"
            ? {
                success: false,
                errorCode: "not_authorized",
                errorMessage: "",
              }
            : { success: true }
        );
      const { manager } = createManager();
      await manager.load();

      await manager.remove("customization_shared");

      expect(records.get("studio-1")!.has("customization_shared")).toBe(false);
      expect(eraseProxyMock).toHaveBeenCalledWith("studio-1", "studio-proxy");
      expect(manager.customizations.value).toEqual([]);
    });

    it("still stops a delete when a key in the studio's own record can't be erased", async () => {
      joinStudio("studio-1");
      store("studio-1").set("customization_shared", {
        data: {
          ...sharedCustomization("studio-1", "customization_shared"),
          extensionSensitiveProxies: {
            "ext-1": {
              current: {
                recordName: "studio-1",
                address: "studio-proxy",
                host: "api.example.com",
                defaultHost: "api.example.com",
                visibility: "public",
                requestMapping: { "headers.authorization.bearer": "apiKey" },
                keys: ["apiKey"],
              },
            },
          },
        },
        marker: CUSTOMIZATION_MARKER,
      });
      vi.spyOn(os, "eraseProxy").mockResolvedValue({
        success: false,
        errorCode: "not_authorized",
        errorMessage: "",
      });
      const { manager } = createManager();
      await manager.load();

      await expect(manager.remove("customization_shared")).rejects.toThrow(
        "not_authorized"
      );
      expect(records.get("studio-1")!.has("customization_shared")).toBe(true);
    });

    it("records a new content library during a save conflict, and keeps it when using their version", async () => {
      joinStudio("studio-1", "admin");
      store("studio-1").set("customization_shared", {
        data: sharedCustomization("studio-1", "customization_shared"),
        marker: CUSTOMIZATION_MARKER,
      });
      const { manager } = createManager();
      await manager.load();
      manager.startEditing("customization_shared");
      saveAsAnotherMember("studio-1", "customization_shared", 2000);
      manager.updateEditingName("Mine");
      await manager.saveEditingCustomization().catch(() => undefined);
      expect(manager.saveConflict.value).not.toBeNull();

      await manager.setEditingContentRecordName("seedbible-content-1");

      const stored = records.get("studio-1")!.get("customization_shared")!
        .data as { name: string; contentRecordName?: string };
      expect(stored.contentRecordName).toBe("seedbible-content-1");
      // Their rename is kept: only the library was written.
      expect(stored.name).toBe("Renamed by someone else");

      await manager.resolveSaveConflict("use-theirs");
      expect(manager.editingCustomization.value?.contentRecordName).toBe(
        "seedbible-content-1"
      );
    });

    it("says so when edits waiting to save as the editor closed hit someone else's save", async () => {
      vi.useFakeTimers();
      try {
        joinStudio("studio-1");
        store("studio-1").set("customization_shared", {
          data: sharedCustomization("studio-1", "customization_shared"),
          marker: CUSTOMIZATION_MARKER,
        });
        const { manager } = createManager();
        await manager.load();
        manager.startEditing("customization_shared");
        saveAsAnotherMember("studio-1", "customization_shared", 2000);
        manager.updateEditingName("Mine");

        manager.stopEditing();
        await vi.waitFor(() =>
          expect(manager.editsDroppedAfterClose.value).not.toBeNull()
        );

        expect(manager.editsDroppedAfterClose.value?.name).toBe("Mine");
        expect(manager.saveConflict.value).toBeNull();
        expect(
          (
            records.get("studio-1")!.get("customization_shared")!.data as {
              name: string;
            }
          ).name
        ).toBe("Renamed by someone else");
      } finally {
        vi.useRealTimers();
      }
    });

    it("keeps a viewer's theme and extension choices made through the address from before the move", async () => {
      joinStudio("studio-1");
      const shared = {
        ...sharedCustomization("studio-1", "customization_shared"),
        movedFromRecordName: "creator-1",
        extensionSettings: {
          "ext.a": "available" as const,
          "ext.b": "available" as const,
        },
      };
      shared.variants = [
        ...shared.variants,
        { ...shared.variants[0]!, id: "variant-2", name: "Dark" },
      ];
      store("studio-1").set("customization_shared", {
        data: shared,
        marker: CUSTOMIZATION_MARKER,
      });
      const oldLocator = "creator-1.customization_shared";
      store("user-1").set(VARIANT_SELECTIONS_ADDRESS, {
        data: { selections: { [oldLocator]: "variant-2" } },
        marker: "publicRead",
      });
      store("user-1").set(EXTENSION_PREFERENCES_ADDRESS, {
        data: {
          extraExtensionIds: { [oldLocator]: ["ext.a"] },
          removedExtensionIds: {},
        },
        marker: "publicRead",
      });
      const viewerNav = createNavigationManager({
        initialHref:
          "http://localhost/?customization=studio-1.customization_shared",
      });
      const { manager } = createManager(viewerNav);
      await manager.initialCustomizationLoadPromise;

      await vi.waitFor(() =>
        expect(manager.activeVariant.value?.id).toBe("variant-2")
      );
      await vi.waitFor(() =>
        expect(manager.activeExtensionIds.value).toEqual(["ext.a"])
      );

      // The first change under the new address brings the old choices along.
      await manager.addExtensionToActiveCustomization("ext.b");

      expect([...manager.activeExtensionIds.value].sort()).toEqual([
        "ext.a",
        "ext.b",
      ]);
      const saved = records.get("user-1")!.get(EXTENSION_PREFERENCES_ADDRESS)!
        .data as { extraExtensionIds: Record<string, string[]> };
      expect(
        [...saved.extraExtensionIds["studio-1.customization_shared"]!].sort()
      ).toEqual(["ext.a", "ext.b"]);
    });

    describe("shareWithOthers()", () => {
      let createStudioMock: Mock;

      beforeEach(() => {
        createStudioMock = vi
          .spyOn(os, "createStudio")
          .mockResolvedValue({ success: true, studioId: "studio-new" });
        vi.spyOn(os, "getFileRecordName").mockImplementation(async (url) =>
          url.startsWith("https://files.example.com/user-1/") ? "user-1" : null
        );
        vi.spyOn(os, "readFile").mockResolvedValue(
          new Blob(["logo"], { type: "image/png" })
        );
        recordFileMock.mockImplementation(async (recordName: string) => ({
          success: true,
          url: `https://files.example.com/${recordName}/copied.png`,
        }));
      });

      it("moves the customization into a new studio, with its own files, and leaves a note at the old address", async () => {
        const { manager } = createManager();
        const own = await createOwn(manager);
        manager.startEditing(own.id);
        recordFileMock.mockResolvedValueOnce({
          success: true,
          url: "https://files.example.com/user-1/logo.png",
        });
        await manager.uploadLogo(
          new File(["logo"], "logo.png", { type: "image/png" })
        );

        const moved = await manager.shareWithOthers(own.id);

        expect(createStudioMock).toHaveBeenCalledWith(own.name);
        expect(moved.studioId).toBe("studio-new");
        expect(moved.logoUrl).toBe(
          "https://files.example.com/studio-new/copied.png"
        );
        const studioCopy = records.get("studio-new")!.get(own.id)!;
        expect(studioCopy.marker).toBe(CUSTOMIZATION_MARKER);
        expect((studioCopy.data as { studioId: string }).studioId).toBe(
          "studio-new"
        );
        expect(records.get("user-1")!.get(own.id)).toEqual({
          data: { movedTo: { recordName: "studio-new", id: own.id } },
          marker: MOVED_CUSTOMIZATION_MARKER,
        });
        expect(manager.editingCustomization.value?.studioId).toBe("studio-new");
        expect(manager.getStudioRole(moved)).toBe("admin");
        expect(manager.activeCustomizationLocator.value).toBe(
          `studio-new.${own.id}`
        );
      });

      it("copies the app icons into the studio along with the logo", async () => {
        iconsDrawn();
        const { manager } = createManager();
        const own = await createOwn(manager);
        manager.startEditing(own.id);
        recordFileMock.mockResolvedValueOnce({
          success: true,
          url: "https://files.example.com/user-1/logo.png",
        });
        await manager.uploadLogo(
          new File(["logo"], "logo.png", { type: "image/png" })
        );
        await vi.waitFor(() =>
          expect(manager.customizations.value[0]!.appIcons).toBeDefined()
        );

        const moved = await manager.shareWithOthers(own.id);

        expect(moved.appIcons?.logoUrl).toBe(moved.logoUrl);
        expect(Object.values(moved.appIcons!.files)).toHaveLength(
          BRANDING_ICONS.length
        );
        for (const url of Object.values(moved.appIcons!.files)) {
          expect(url).toMatch(/^https:\/\/files\.example\.com\/studio-new\//);
        }
      });

      it("lists the moved customization once after a reload", async () => {
        const { manager } = createManager();
        const own = await createOwn(manager);
        await manager.shareWithOthers(own.id);
        joinStudio("studio-new", "admin");

        await manager.load();

        expect(manager.customizations.value.map((c) => c.id)).toEqual([own.id]);
        expect(manager.customizations.value[0]!.studioId).toBe("studio-new");
      });

      it("keeps a file it can't copy at its old address rather than failing", async () => {
        vi.mocked(os.readFile).mockRejectedValue(new Error("offline"));
        const { manager } = createManager();
        const own = await createOwn(manager);
        manager.startEditing(own.id);
        recordFileMock.mockResolvedValueOnce({
          success: true,
          url: "https://files.example.com/user-1/logo.png",
        });
        await manager.uploadLogo(
          new File(["logo"], "logo.png", { type: "image/png" })
        );

        const moved = await manager.shareWithOthers(own.id);

        expect(moved.logoUrl).toBe("https://files.example.com/user-1/logo.png");
      });

      it("keeps only the original when the note can't be left at the old address", async () => {
        const { manager } = createManager();
        const own = await createOwn(manager);
        recordDataMock.mockImplementation(
          async (
            recordName: string,
            address: string,
            data: unknown,
            options: { marker?: string }
          ) => {
            if (options.marker === MOVED_CUSTOMIZATION_MARKER) {
              return {
                success: false,
                errorCode: "server_error",
                errorMessage: "",
              };
            }
            store(recordName).set(address, {
              data: structuredClone(data),
              marker: options.marker,
            });
            return { success: true };
          }
        );

        await expect(manager.shareWithOthers(own.id)).rejects.toBeInstanceOf(
          CustomizationSharingError
        );

        expect(records.get("studio-new")?.has(own.id)).toBeFalsy();
        expect(manager.customizations.value[0]!.studioId).toBeUndefined();
        expect(records.get("user-1")!.get(own.id)!.marker).toBe(
          CUSTOMIZATION_MARKER
        );
      });

      it("reports a studio that can't be created, and changes nothing", async () => {
        createStudioMock.mockResolvedValue({
          success: false,
          errorCode: "not_authorized",
          errorMessage: "",
        });
        const { manager } = createManager();
        const own = await createOwn(manager);

        await expect(manager.shareWithOthers(own.id)).rejects.toMatchObject({
          code: "not_authorized",
        });
        expect(manager.customizations.value[0]!.studioId).toBeUndefined();
      });

      it("a link made before the move opens the studio's copy", async () => {
        const { manager: owner } = createManager();
        const own = await createOwn(owner);
        await owner.shareWithOthers(own.id);

        const viewerNav = createNavigationManager({
          initialHref: `http://localhost/?customization=user-1.${own.id}`,
        });
        const { manager: viewer } = createManager(viewerNav);
        await viewer.initialCustomizationLoadPromise;

        expect(viewer.linkedCustomization.value?.studioId).toBe("studio-new");
        expect(viewer.activeCustomizationLocator.value).toBe(
          `studio-new.${own.id}`
        );
      });

      it("a page rendered on the server for a link from before the move keeps the studio's copy once it loads", async () => {
        const { manager: owner } = createManager();
        const own = await createOwn(owner);
        await owner.shareWithOthers(own.id);
        const linkedNav = createNavigationManager({
          initialHref: `http://localhost/?customization=user-1.${own.id}`,
        });
        const { manager: server } = createManager(linkedNav);
        await server.initialCustomizationLoadPromise;

        const seed = JSON.parse(
          JSON.stringify(server.getInitialCustomizationSeed())
        ) as InitialCustomizationSeed;
        getDataMock.mockClear();
        const { manager: client } = createManager(linkedNav, seed);
        await client.initialCustomizationLoadPromise;

        expect(seed.customization?.studioId).toBe("studio-new");
        expect(client.linkedCustomization.value?.studioId).toBe("studio-new");
        expect(client.activeCustomizationLocator.value).toBe(
          `studio-new.${own.id}`
        );
        // The seed was used as it is, not fetched again.
        expect(
          getDataMock.mock.calls.filter(([, address]) => address === own.id)
        ).toEqual([]);
      });

      it("saves edits that waited behind a share into the studio, not back over the note", async () => {
        let release: () => void = () => undefined;
        createStudioMock.mockImplementation(
          () =>
            new Promise((resolve) => {
              release = () =>
                resolve({ success: true, studioId: "studio-new" });
            })
        );
        const { manager } = createManager();
        const own = await createOwn(manager);
        manager.startEditing(own.id);
        recordFileMock.mockResolvedValueOnce({
          success: true,
          url: "https://files.example.com/user-1/logo.png",
        });
        await manager.uploadLogo(
          new File(["logo"], "logo.png", { type: "image/png" })
        );

        const sharing = manager.shareWithOthers(own.id);
        await vi.waitFor(() => expect(createStudioMock).toHaveBeenCalled());
        manager.updateEditingName("Renamed during the share");
        const saving = manager.saveEditingCustomization();
        release();
        await sharing;
        await saving;

        expect(records.get("user-1")!.get(own.id)!.marker).toBe(
          MOVED_CUSTOMIZATION_MARKER
        );
        const studioCopy = records.get("studio-new")!.get(own.id)!.data as {
          name: string;
          studioId: string;
          logoUrl: string;
        };
        expect(studioCopy).toMatchObject({
          name: "Renamed during the share",
          studioId: "studio-new",
          logoUrl: "https://files.example.com/studio-new/copied.png",
        });
      });

      it("uses the studio from a failed attempt again when trying once more", async () => {
        const { manager } = createManager();
        const own = await createOwn(manager);
        const storeData = recordDataMock.getMockImplementation()!;
        recordDataMock.mockImplementation(
          async (
            recordName: string,
            address: string,
            data: unknown,
            options: { marker?: string }
          ) =>
            options.marker === MOVED_CUSTOMIZATION_MARKER
              ? { success: false, errorCode: "server_error", errorMessage: "" }
              : storeData(recordName, address, data, options)
        );
        await expect(manager.shareWithOthers(own.id)).rejects.toBeInstanceOf(
          CustomizationSharingError
        );
        recordDataMock.mockImplementation(storeData);

        const moved = await manager.shareWithOthers(own.id);

        expect(createStudioMock).toHaveBeenCalledTimes(1);
        expect(moved.studioId).toBe("studio-new");
      });

      it("follows only one moved note, so two pointing at each other can't loop", async () => {
        store("a").set("customization_x", {
          data: { movedTo: { recordName: "b", id: "customization_x" } },
          marker: MOVED_CUSTOMIZATION_MARKER,
        });
        store("b").set("customization_x", {
          data: { movedTo: { recordName: "a", id: "customization_x" } },
          marker: MOVED_CUSTOMIZATION_MARKER,
        });
        const { manager } = createManager();

        await manager.loadByLocator("a.customization_x");

        expect(manager.linkedCustomization.value).toBeNull();
        const loopReads = getDataMock.mock.calls.filter(
          ([recordName]) => recordName === "a" || recordName === "b"
        );
        expect(loopReads).toEqual([
          ["a", "customization_x"],
          ["b", "customization_x"],
        ]);
      });
    });

    describe("members", () => {
      it("adds someone by user ID and reports an unknown ID by its code", async () => {
        const addMock = vi
          .spyOn(os, "addStudioMemberById")
          .mockResolvedValueOnce({ success: true })
          .mockResolvedValueOnce({
            success: false,
            errorCode: "user_not_found",
            errorMessage: "",
          });
        const shared = sharedCustomization("studio-1", "customization_shared");
        const { manager } = createManager();

        await manager.addMember(shared, "user-2", "member");
        await expect(
          manager.addMember(shared, "user-nobody", "admin")
        ).rejects.toMatchObject({ code: "user_not_found" });

        expect(addMock).toHaveBeenNthCalledWith(
          1,
          "studio-1",
          "user-2",
          "member"
        );
      });

      it("refuses member changes on a customization that isn't shared", async () => {
        const addMock = vi.spyOn(os, "addStudioMemberById");
        const { manager } = createManager();
        const own = await createOwn(manager);

        await expect(
          manager.addMember(own, "user-2", "member")
        ).rejects.toMatchObject({ code: "not_shared" });
        expect(addMock).not.toHaveBeenCalled();
      });

      it("removes someone and surfaces a refusal", async () => {
        vi.spyOn(os, "removeStudioMember").mockResolvedValue({
          success: false,
          errorCode: "not_authorized",
          errorMessage: "",
        });
        const { manager } = createManager();

        await expect(
          manager.removeMember(
            sharedCustomization("studio-1", "customization_shared"),
            "user-2"
          )
        ).rejects.toMatchObject({ code: "not_authorized" });
      });
    });
  });
});

describe("parseWebsiteUrl", () => {
  it.each([
    ["example.org", "https://example.org/"],
    ["  https://example.org/about  ", "https://example.org/about"],
    [
      "http://church.example.com/visit?x=1",
      "http://church.example.com/visit?x=1",
    ],
  ])("reads %j as %j", (input, expected) => {
    expect(parseWebsiteUrl(input)).toBe(expected);
  });

  it.each([
    "",
    "church",
    "our church",
    "javascript:alert(1)",
    "ftp://example.org",
    "https://user:pass@example.org",
    `https://example.org/${"a".repeat(1100)}`,
  ])("rejects %j", (input) => {
    expect(parseWebsiteUrl(input)).toBeNull();
  });
});

describe("parseEmailAddress", () => {
  it("reads a typed address, trimmed", () => {
    expect(parseEmailAddress("  hello@example.org ")).toBe("hello@example.org");
  });

  it.each(["", "hello", "hello@", "hello@example", "a b@example.org"])(
    "rejects %j",
    (input) => {
      expect(parseEmailAddress(input)).toBeNull();
    }
  );
});
