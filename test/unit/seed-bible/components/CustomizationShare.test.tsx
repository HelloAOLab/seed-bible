import { render } from "preact";
import { act } from "preact/test-utils";
import { CustomizationCard } from "@packages/seed-bible/seed-bible/components/CustomizationEditPane/CustomizationCard";
import { CustomizationEditPaneActions } from "@packages/seed-bible/seed-bible/components/CustomizationEditPane/CustomizationEditPane";
import type {
  CustomizationThemeVariant,
  SeedBibleCustomization,
} from "@packages/seed-bible/seed-bible/managers/CustomizationsManager";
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

const variant = (id: string, baseTheme: string): CustomizationThemeVariant => ({
  id,
  name: id,
  baseTheme,
  themes: {},
  highlightColors: {},
  createdAt: 1,
  updatedAt: 1,
});

const branding = (
  changes: Partial<SeedBibleCustomization> = {}
): SeedBibleCustomization => ({
  id: "branding-1",
  name: "Our church",
  variants: [variant("day", "light"), variant("night", "dark")],
  defaultVariantId: "day",
  logoUrl: null,
  createdAt: 1,
  updatedAt: 1,
  extensionSettings: {},
  extensionSettingDefaults: {},
  extensionSensitiveProxies: {},
  ...changes,
});

describe("Sharing a Custom Branding", () => {
  let container: HTMLDivElement;
  let sheet: HTMLDivElement;
  let state: SeedBibleState;
  let writeText: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    container = document.createElement("div");
    sheet = document.createElement("div");
    document.body.append(container, sheet);
    writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
  });

  afterEach(() => {
    render(null, container);
    render(null, sheet);
    container.remove();
    sheet.remove();
    vi.restoreAllMocks();
  });

  async function clickButton(root: ParentNode, label: string) {
    const button = Array.from(root.querySelectorAll("button")).find(
      (candidate) =>
        candidate.textContent?.includes(label) ||
        candidate.getAttribute("aria-label") === label
    );
    if (!button) throw new Error(`No "${label}" button`);
    await act(async () => {
      button.click();
    });
  }

  function renderSheet() {
    const modal = state.modals.modals.value.at(-1);
    if (!modal) throw new Error("No share sheet opened");
    act(() => {
      render(<>{modal.content({ t: (key) => key })}</>, sheet);
    });
  }

  async function shareFromEditor(customization: SeedBibleCustomization) {
    state = createCustomizationEditorState(customization);
    act(() => {
      render(<CustomizationEditPaneActions state={state} />, container);
    });
    await clickButton(container, "Share");
    renderSheet();
  }

  const embedCode = () => sheet.querySelector("textarea")?.value ?? "";
  const embedFrame = () => {
    const holder = document.createElement("div");
    holder.innerHTML = embedCode();
    return holder.querySelector("iframe")!;
  };

  it("copies the link only once Copy is chosen in the sheet", async () => {
    await shareFromEditor(branding());

    expect(writeText).not.toHaveBeenCalled();
    expect(sheet.textContent).not.toContain("session");

    await clickButton(sheet, "Copy Custom Branding link");

    const copied = new URL(writeText.mock.calls[0]![0]);
    expect(copied.searchParams.get("customization")).toBe("user-1.branding-1");
    expect(copied.searchParams.has("embed")).toBe(false);
    expect(state.app.toast).toHaveBeenCalledWith(
      "Custom Branding link copied to clipboard"
    );
  });

  it("says so when the link can't be copied", async () => {
    writeText.mockRejectedValue(new Error("Denied"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await shareFromEditor(branding());

    await clickButton(sheet, "Copy Custom Branding link");

    expect(state.app.toast).toHaveBeenCalledWith(
      "Couldn't copy the Custom Branding link"
    );
  });

  it("opens the same sheet from the list of Custom Brandings", async () => {
    const customization = branding();
    state = createCustomizationEditorState(customization);
    act(() => {
      render(
        <CustomizationCard
          state={state}
          customization={customization}
          onOpen={() => undefined}
        />,
        container
      );
    });
    await clickButton(container, "Custom Branding options");
    await clickButton(document, "Share");
    renderSheet();

    expect(writeText).not.toHaveBeenCalled();
    expect(sheet.textContent).toContain("Copy Custom Branding link");
    expect(sheet.textContent).toContain(
      "Add this Custom Branding to a website"
    );
  });

  it("embeds the Custom Branding itself, named after it, and copies the code", async () => {
    await shareFromEditor(branding());
    await clickButton(sheet, "Embed");

    const src = new URL(embedFrame().src);
    expect(src.searchParams.get("customization")).toBe("user-1.branding-1");
    expect(src.searchParams.get("embed")).toBe("minimal");
    expect(src.searchParams.get("app.themeId")).toBe("system");
    expect(embedFrame().title).toBe("Our church");

    await clickButton(sheet, "Copy");
    expect(writeText).toHaveBeenCalledWith(embedCode());
  });

  it("embeds a verified domain by that domain alone", async () => {
    await shareFromEditor(branding({ customDomain: "bible.example.org" }));
    await clickButton(sheet, "Embed");

    const src = new URL(embedFrame().src);
    expect(src.origin).toBe("https://bible.example.org");
    expect(src.searchParams.has("customization")).toBe(false);
    expect(src.searchParams.get("embed")).toBe("minimal");
  });

  it.each([
    [
      [variant("day", "light"), variant("night", "dark")],
      ["light", "dark"],
    ],
    [[variant("day", "light")], ["light"]],
  ])("offers only the looks it has a theme for", async (variants, looks) => {
    await shareFromEditor(branding({ variants }));
    await clickButton(sheet, "Embed");

    expect(
      Array.from(sheet.querySelectorAll("option"), (option) => option.value)
    ).toEqual(["system", ...looks]);
  });
});
