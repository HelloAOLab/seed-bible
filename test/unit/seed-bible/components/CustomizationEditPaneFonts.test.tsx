import { render } from "preact";
import { act } from "preact/test-utils";
import { CustomizationEditPane } from "@packages/seed-bible/seed-bible/components/CustomizationEditPane/CustomizationEditPane";
import type { SeedBibleCustomization } from "@packages/seed-bible/seed-bible/managers/CustomizationsManager";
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

function branding(themes: Record<string, string>): SeedBibleCustomization {
  return {
    id: "branding-1",
    name: "Our church",
    variants: [
      {
        id: "light-theme",
        name: "Daylight",
        baseTheme: "light",
        themes,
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
  };
}

describe("CustomizationEditPane theme fonts", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  function openFonts(themes: Record<string, string>) {
    const state = createCustomizationEditorState(branding(themes), {
      isMobile: false,
    });
    act(() => {
      state.customizations.editingVariantId.value = "light-theme";
      state.showCustomizationEditorSection("theme");
    });
    act(() => {
      render(<CustomizationEditPane state={state} />, container);
    });
  }

  function fontSelect(label: string): HTMLSelectElement {
    const found = Array.from(
      container.querySelectorAll<HTMLSelectElement>(
        '[data-tutorial="theme-group-fonts"] select'
      )
    ).find((select) => select.labels?.[0]?.textContent === label);
    if (!found) throw new Error(`No font dropdown labeled ${label}`);
    return found;
  }

  function choose(label: string, option: string) {
    const select = fontSelect(label);
    act(() => {
      select.value = option;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }

  /** What each dropdown calls the choice that clears its font. */
  function defaultLabels() {
    return Object.fromEntries(
      [
        "Default",
        "Book title",
        "Chapter heading",
        "Verse",
        "Hebrew subtitle",
      ].map((label) => [label, fontSelect(label).options[0]?.textContent])
    );
  }

  const ALL_DEFAULT = {
    Default: "Default",
    "Book title": "Default",
    "Chapter heading": "Default",
    Verse: "Default",
    "Hebrew subtitle": "Default",
  };

  it("calls a heading's default Same as Verse only while the theme sets a verse font", () => {
    openFonts({});
    expect(defaultLabels()).toEqual(ALL_DEFAULT);

    choose("Verse", "Roboto");
    expect(defaultLabels()).toEqual({
      ...ALL_DEFAULT,
      "Book title": "Same as Verse",
      "Chapter heading": "Same as Verse",
      "Hebrew subtitle": "Same as Verse",
    });

    choose("Verse", "Default");
    expect(defaultLabels()).toEqual(ALL_DEFAULT);
  });

  it("puts a heading with its own font back on the verse font when Same as Verse is chosen", () => {
    openFonts({
      verseFontFamily: "Roboto, sans-serif",
      bookTitleFontFamily: "Newsreader, serif",
    });
    const bookTitle = fontSelect("Book title");
    const sample = () =>
      bookTitle
        .closest(".sb-cz-font-row")
        ?.querySelector<HTMLElement>(".sb-cz-font-sample")?.style.fontFamily;
    expect(bookTitle.selectedOptions[0]?.textContent).toBe("Newsreader");

    choose("Book title", bookTitle.options[0]!.value);

    expect(bookTitle.selectedOptions[0]?.textContent).toBe("Same as Verse");
    expect(sample()).toBe("Roboto, sans-serif");
  });
});
