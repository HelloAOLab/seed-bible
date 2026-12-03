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

describe("Custom Branding website field", () => {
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

  function renderGeneral(customization: SeedBibleCustomization) {
    state = createCustomizationEditorState(customization, {
      section: "general",
    });
    act(() => {
      render(<CustomizationEditPane state={state} />, container);
    });
  }

  const input = () =>
    container.querySelector<HTMLInputElement>("#sb-customization-website")!;
  const error = () =>
    container.querySelector("#sb-customization-website-error")?.textContent ??
    null;
  const savedUrl = () =>
    state.customizations.editingCustomization.value?.websiteUrl;

  function type(value: string) {
    act(() => {
      input().value = value;
      input().dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  function leave() {
    act(() => {
      input().dispatchEvent(new FocusEvent("blur"));
      input().dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
  }

  it("shows the saved website", () => {
    renderGeneral(branding({ websiteUrl: "https://example.org/" }));

    expect(input().value).toBe("https://example.org/");
  });

  it("saves an address typed without https and shows it in full on leaving", () => {
    renderGeneral(branding());

    type("example.org/about");
    leave();

    expect(savedUrl()).toBe("https://example.org/about");
    expect(input().value).toBe("https://example.org/about");
    expect(error()).toBeNull();
  });

  it("keeps the last valid address and explains why once the field is left with something that isn't one", () => {
    renderGeneral(branding({ websiteUrl: "https://example.org/" }));

    type("our church");
    expect(error()).toBeNull();
    leave();

    expect(savedUrl()).toBe("https://example.org/");
    expect(input().value).toBe("our church");
    expect(error()).toContain("Enter a web address");
  });

  it("doesn't save a non-web link", () => {
    renderGeneral(branding());

    type("javascript:alert(1)");
    leave();

    expect(savedUrl()).toBeUndefined();
    expect(error()).toContain("Enter a web address");
  });

  it("removes the website when the field is cleared", () => {
    renderGeneral(branding({ websiteUrl: "https://example.org/" }));

    type("");
    leave();

    expect(savedUrl()).toBeUndefined();
    expect(error()).toBeNull();
  });
});
