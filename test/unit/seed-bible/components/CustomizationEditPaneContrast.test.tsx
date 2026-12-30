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

describe("CustomizationEditPane contrast badges", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  function badges(themes: Record<string, string>) {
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
    // The tiles that carry a low-contrast badge, by their label.
    return Array.from(container.querySelectorAll(".sb-cz-tile-warning")).map(
      (tile) => tile.querySelector(".sb-cz-tile-label")?.textContent
    );
  }

  it("shows none on a theme that keeps Seed Bible's own colors", () => {
    expect(badges({})).toEqual([]);
  });

  it("shows one on a color the theme changed that's hard to read", () => {
    expect(badges({ fontColor: "#cccccc" })).toEqual(["Text"]);
  });
});
