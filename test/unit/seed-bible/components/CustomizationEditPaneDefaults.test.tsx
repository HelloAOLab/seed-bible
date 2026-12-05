import { render } from "preact";
import { act } from "preact/test-utils";
import { CustomizationEditPane } from "@packages/seed-bible/seed-bible/components/CustomizationEditPane/CustomizationEditPane";
import type {
  CustomizationThemeVariant,
  SeedBibleCustomization,
} from "@packages/seed-bible/seed-bible/managers/CustomizationsManager";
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

function makeVariant(id: string, baseTheme: string): CustomizationThemeVariant {
  return {
    id,
    name: id,
    baseTheme,
    themes: {},
    highlightColors: {},
    createdAt: 1,
    updatedAt: 1,
  };
}

/** Two variants of each kind, with the first of each as its kind's default. */
const customization: SeedBibleCustomization = {
  id: "customization_1",
  name: "Branded",
  variants: [
    makeVariant("Day", "light"),
    makeVariant("Dusk", "light"),
    makeVariant("Midnight", "dark"),
    makeVariant("Night", "dark"),
    makeVariant("Acme A", "acme"),
    makeVariant("Acme B", "acme"),
  ],
  defaultLightVariantId: "Day",
  defaultDarkVariantId: "Midnight",
  defaultVariantId: "Acme A",
  logoUrl: null,
  createdAt: 1,
  updatedAt: 1,
  extensionSettings: {},
  extensionSettingDefaults: {},
  extensionSensitiveProxies: {},
};

describe("CustomizationEditPane theme defaults", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(
      (callback: FrameRequestCallback) => {
        callback(0);
        return 1;
      }
    );
    container = document.createElement("div");
    document.body.appendChild(container);
    act(() => {
      render(
        <CustomizationEditPane
          state={createCustomizationEditorState(customization, {
            section: "themes",
          })}
        />,
        container
      );
    });
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    vi.restoreAllMocks();
  });

  function card(name: string): HTMLElement {
    const found = Array.from(
      container.querySelectorAll<HTMLElement>(".sb-cz-theme-card")
    ).find((c) => c.querySelector(".sb-cz-card-title")?.textContent === name);
    if (!found) throw new Error(`No theme card named ${name}`);
    return found;
  }

  /** The chip's label, without its icon's glyph name. */
  function chipLabel(name: string): string | null {
    const chip = card(name).querySelector(".sb-cz-default-chip");
    return chip?.lastChild?.textContent ?? null;
  }

  function openMenu(name: string): string[] {
    const button = card(name).querySelector<HTMLButtonElement>(
      'button[aria-label="Theme options"]'
    );
    if (!button) throw new Error(`No options menu on ${name}`);
    act(() => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    return Array.from(
      document.body.querySelectorAll('[role="menu"] [role="menuitem"]')
    ).map((item) => item.lastChild?.textContent ?? "");
  }

  it("marks each kind's default with its own chip and leaves the others unmarked", () => {
    expect(chipLabel("Day")).toBe("Light default");
    expect(chipLabel("Midnight")).toBe("Dark default");
    expect(chipLabel("Acme A")).toBe("Default");
    expect(chipLabel("Dusk")).toBeNull();
    expect(chipLabel("Night")).toBeNull();
    expect(chipLabel("Acme B")).toBeNull();
  });

  it("offers the default for a theme's own base in its menu, and none on a theme that already is one", () => {
    expect(openMenu("Dusk")).toEqual(["Set as light default", "Delete"]);
    expect(openMenu("Night")).toEqual(["Set as dark default", "Delete"]);
    expect(openMenu("Acme B")).toEqual(["Set as default", "Delete"]);
    expect(openMenu("Day")).toEqual(["Delete"]);
  });

  it("moves the dark default chip to the theme picked from its menu", () => {
    openMenu("Night");
    const setAsDefault = Array.from(
      document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')
    ).find((item) => item.textContent?.includes("Set as dark default"));
    expect(setAsDefault).toBeDefined();

    act(() => {
      setAsDefault!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(chipLabel("Night")).toBe("Dark default");
    expect(chipLabel("Midnight")).toBeNull();
    expect(chipLabel("Day")).toBe("Light default");
  });
});
