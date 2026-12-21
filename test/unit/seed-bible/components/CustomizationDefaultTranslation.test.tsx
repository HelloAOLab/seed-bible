import { render } from "preact";
import { act } from "preact/test-utils";
import { CustomizationEditPane } from "@packages/seed-bible/seed-bible/components/CustomizationEditPane/CustomizationEditPane";
import type { SeedBibleCustomization } from "@packages/seed-bible/seed-bible/managers/CustomizationsManager";
import type { Translation } from "@packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";
import { createCustomizationEditorState } from "../testUtils/customizationEditorState";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const actual = await vi.importActual<
    typeof import("@packages/seed-bible/seed-bible/i18n/I18nManager")
  >("@packages/seed-bible/seed-bible/i18n/I18nManager");
  return {
    ...actual,
    useI18n: () => ({
      t: (key: string, options?: { defaultValue?: string }) =>
        options?.defaultValue ?? key,
      language: "en",
    }),
  };
});

const NOT_ON_DOMAIN = "Not on custom domain";

function translation(id: string, name: string): Translation {
  return {
    id,
    name,
    englishName: name,
    shortName: id,
    website: "",
    licenseUrl: "",
    language: "eng",
    languageName: "English",
    languageEnglishName: "English",
    textDirection: "ltr",
    availableFormats: ["json"],
    listOfBooksApiLink: "",
    numberOfBooks: 66,
    totalNumberOfChapters: 1189,
    totalNumberOfVerses: 31102,
  } as Translation;
}

const CATALOG = [
  translation("BSB", "Berean Standard Bible"),
  translation("NASB95", "New American Standard Bible 1995"),
  translation("AMP", "Amplified Bible"),
];

function branding(
  overrides: Partial<SeedBibleCustomization> = {}
): SeedBibleCustomization {
  return {
    id: "branding-1",
    name: "Our church",
    variants: [
      {
        id: "light-theme",
        name: "Daylight",
        baseTheme: "light",
        themes: {},
        highlightColors: {},
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    defaultVariantId: "light-theme",
    logoUrl: null,
    createdAt: 1,
    updatedAt: 1,
    extensionSettings: {},
    extensionSettingDefaults: {},
    extensionSensitiveProxies: {},
    ...overrides,
  };
}

describe("Custom Branding default translation on a custom domain", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  function renderGeneral(customization: SeedBibleCustomization) {
    const state = createCustomizationEditorState(customization, {
      section: "general",
      availableTranslations: CATALOG,
    });
    act(() => {
      render(<CustomizationEditPane state={state} />, container);
    });
    return state;
  }

  function openPicker() {
    const trigger = Array.from(
      container.querySelectorAll<HTMLButtonElement>("button.sb-cz-row")
    ).find((button) => button.textContent?.includes("Default translation"))!;
    act(() => {
      trigger.click();
    });
  }

  /** Each translation row's name, with " *" after the ones marked as missing on a custom domain. */
  function pickerRows(): string[] {
    return Array.from(
      document.querySelectorAll(
        ".sb-customization-translation-picker-menu .sb-translation-list .translation-option"
      )
    )
      .map((row) => {
        const name = row.querySelector(".translation-description")?.textContent;
        // The note sits beside the pick button, in the same row.
        const whole = row.closest(".translation-option-row") ?? row;
        return whole.textContent?.includes(NOT_ON_DOMAIN) ? `${name} *` : name;
      })
      .filter((name): name is string => Boolean(name));
  }

  it("lists private-only translations with a note that they're missing on a custom domain", () => {
    renderGeneral(branding());
    openPicker();

    expect(pickerRows()).toEqual(
      expect.arrayContaining([
        "Berean Standard Bible (BSB)",
        "New American Standard Bible 1995 (NASB95) *",
        "Amplified Bible (AMP) *",
      ])
    );
  });

  it("still lets one be chosen", () => {
    const state = renderGeneral(branding());
    openPicker();

    const row = Array.from(
      document.querySelectorAll<HTMLElement>(
        ".sb-customization-translation-picker-menu .translation-option"
      )
    ).find((option) => option.textContent?.includes("(NASB95)"))!;
    act(() => {
      row.click();
    });

    expect(
      state.customizations.editingCustomization.value?.defaultTranslationId
    ).toBe("NASB95");
  });

  it("warns under the setting when the chosen default is missing on a custom domain", () => {
    renderGeneral(branding({ defaultTranslationId: "NASB95" }));

    expect(
      container.querySelector(".sb-cz-translation-domain-note")?.textContent
    ).toContain("isn't available on a branding's own domain");
  });

  it("doesn't warn for a translation the Free Use Bible API serves", () => {
    renderGeneral(branding({ defaultTranslationId: "BSB" }));

    expect(container.textContent).not.toContain(
      "isn't available on a branding's own domain"
    );
  });
});
