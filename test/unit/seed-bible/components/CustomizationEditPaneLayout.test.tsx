import { render } from "preact";
import { act } from "preact/test-utils";
import { CustomizationEditPane } from "@packages/seed-bible/seed-bible/components/CustomizationEditPane/CustomizationEditPane";
import type { SeedBibleCustomization } from "@packages/seed-bible/seed-bible/managers/CustomizationsManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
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

const BRANDING: SeedBibleCustomization = {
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
};

describe("CustomizationEditPane layout", () => {
  let container: HTMLDivElement;
  let state: SeedBibleState;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    vi.restoreAllMocks();
  });

  function renderEditor(options: { isMobile: boolean }) {
    state = createCustomizationEditorState(BRANDING, options);
    act(() => {
      render(<CustomizationEditPane state={state} />, container);
    });
  }

  function click(element: Element | null | undefined) {
    if (!element) throw new Error("Nothing to click");
    act(() => {
      element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  }

  const sectionList = () =>
    container.querySelector('nav[aria-label="Custom Branding sections"]');
  const heading = () =>
    container.querySelector(".sb-cz-editor-heading")?.textContent;

  describe("on a wider screen", () => {
    it("shows the section list beside General until a section is chosen", () => {
      renderEditor({ isMobile: false });

      expect(sectionList()).not.toBeNull();
      expect(heading()).toBe("General");
      expect(
        container.querySelector('[data-tutorial="customization-name"]')
      ).not.toBeNull();
      expect(
        sectionList()?.querySelector('[aria-current="page"]')?.textContent
      ).toContain("General");
    });

    it("switches sections from the list", () => {
      renderEditor({ isMobile: false });
      const themes = Array.from(sectionList()!.querySelectorAll("button")).find(
        (button) => button.textContent?.includes("Themes")
      );

      click(themes);

      expect(state.customizationEditorSection.value).toBe("themes");
      expect(heading()).toBe("Themes");
      expect(container.querySelector(".sb-cz-theme-card")).not.toBeNull();
    });

    it("keeps the theme list's entry current while a theme is open, with the preview beside it", () => {
      renderEditor({ isMobile: false });
      click(
        Array.from(sectionList()!.querySelectorAll("button")).find((button) =>
          button.textContent?.includes("Themes")
        )
      );

      click(container.querySelector(".sb-cz-theme-card-open"));

      expect(state.customizationEditorSection.value).toBe("theme");
      expect(heading()).toBe("Daylight");
      expect(
        sectionList()?.querySelector('[aria-current="page"]')?.textContent
      ).toContain("Themes");
      expect(
        container.querySelector(".sb-cz-variant-preview .sb-cz-live-preview")
      ).not.toBeNull();
    });
  });

  describe("on a phone", () => {
    it("starts on the list of sections, each with a summary", () => {
      renderEditor({ isMobile: true });

      const rows = Array.from(
        container.querySelectorAll<HTMLButtonElement>(".sb-cz-row")
      );
      expect(
        rows.map((row) => row.querySelector(".sb-cz-row-label")?.textContent)
      ).toEqual([
        "General",
        "Themes",
        "Icons",
        "Extensions",
        "Content library",
        "People",
      ]);
      expect(rows[1]!.querySelector(".sb-cz-row-hint")?.textContent).toBe(
        "Daylight"
      );
      expect(sectionList()).toBeNull();
      expect(
        container.querySelector('[data-tutorial="customization-name"]')
      ).toBeNull();
    });

    it("opens a section on its own screen", () => {
      renderEditor({ isMobile: true });
      const general = container.querySelector(".sb-cz-row");

      click(general);

      expect(state.customizationEditorSection.value).toBe("general");
      expect(container.querySelector(".sb-cz-row-hint")).toBeNull();
      expect(
        container.querySelector('[data-tutorial="customization-name"]')
      ).not.toBeNull();
    });

    it("shows a theme's preview above its controls", () => {
      renderEditor({ isMobile: true });
      act(() => {
        state.customizations.editingVariantId.value = "light-theme";
        state.showCustomizationEditorSection("theme");
      });

      expect(container.querySelector(".sb-cz-variant-preview")).toBeNull();
      expect(
        container.querySelector(".sb-cz-body .sb-cz-live-preview")
      ).not.toBeNull();
    });
  });
});
