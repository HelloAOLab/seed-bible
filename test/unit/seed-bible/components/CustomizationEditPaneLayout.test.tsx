import { render } from "preact";
import { act } from "preact/test-utils";
import {
  CustomizationEditPane,
  CustomizationEditPaneActions,
  CustomizationEditPaneLeading,
} from "@packages/seed-bible/seed-bible/components/CustomizationEditPane/CustomizationEditPane";
import type { SeedBibleCustomization } from "@packages/seed-bible/seed-bible/managers/CustomizationsManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import { createCustomizationEditorState } from "../testUtils/customizationEditorState";
import { editingLiveSession } from "@packages/seed-bible/seed-bible/components/CustomizationEditPane/CustomizationLiveView";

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

  async function waitFor(condition: () => boolean) {
    const deadline = Date.now() + 10000;
    while (!condition()) {
      if (Date.now() > deadline) throw new Error("Timed out waiting");
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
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

    it("keeps Live current while a session is set up, and goes back to Live from it", () => {
      renderEditor({ isMobile: false });

      act(() => state.showCustomizationEditorSection("live-setup"));

      expect(heading()).toBe("Set up a session");
      expect(
        sectionList()?.querySelector('[aria-current="page"]')?.textContent
      ).toContain("Live");
      expect(container.textContent).toContain("Stream link");

      const header = document.createElement("div");
      document.body.appendChild(header);
      act(() => {
        render(<CustomizationEditPaneLeading state={state} />, header);
      });
      click(header.querySelector("button"));
      expect(state.customizationEditorSection.value).toBe("live");
      render(null, header);
      header.remove();
    });

    it("names the page for editing when it's opened on a running session", () => {
      editingLiveSession.value = {
        id: "session-live",
        customizationId: BRANDING.id,
        status: "live",
        sessionId: "session-live",
        title: "Sunday service",
        description: null,
        streamUrl: null,
        thumbnailUrl: null,
        createdAt: 1,
        updatedAt: 1,
        startedAt: 1,
        startedBy: "user-1",
        startedByName: null,
        endedAt: null,
      };
      try {
        renderEditor({ isMobile: false });
        act(() => state.showCustomizationEditorSection("live-setup"));

        expect(heading()).toBe("Edit session");
        expect(container.textContent).toContain("Save changes");
      } finally {
        editingLiveSession.value = null;
      }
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

    it("offers a Live color that follows the theme's primary color until it's changed", () => {
      renderEditor({ isMobile: false });
      click(
        Array.from(sectionList()!.querySelectorAll("button")).find((button) =>
          button.textContent?.includes("Themes")
        )
      );
      click(container.querySelector(".sb-cz-theme-card-open"));
      const tileValue = (label: string) =>
        Array.from(container.querySelectorAll(".sb-cz-tile"))
          .find(
            (tile) =>
              tile.querySelector(".sb-cz-tile-label")?.textContent === label
          )
          ?.querySelector(".sb-cz-tile-value")?.textContent;

      expect(tileValue("Live")).toBe(tileValue("Primary"));
      expect(tileValue("Live text")).toBe(tileValue("Primary text"));

      act(() =>
        state.customizations.setEditingVariantColor(
          "light-theme",
          "primaryColor",
          "#2f5d8a"
        )
      );
      expect(tileValue("Live")).toBe("#2f5d8a");

      act(() =>
        state.customizations.setEditingVariantColor(
          "light-theme",
          "liveColor",
          "#0a7d3b"
        )
      );
      expect(tileValue("Live")).toBe("#0a7d3b");
      expect(tileValue("Primary")).toBe("#2f5d8a");
    });

    it("keeps the theme's preview above the dimmed page while a color is picked", async () => {
      renderEditor({ isMobile: false });
      act(() => {
        state.customizations.editingVariantId.value = "light-theme";
        state.showCustomizationEditorSection("theme");
      });
      const raised = () =>
        document.body.querySelector(
          ".sb-cz-live-preview-raised .sb-cz-live-preview"
        );
      expect(raised()).toBeNull();

      click(container.querySelector(".sb-cz-tile-swatch"));
      await waitFor(
        () => document.querySelector(".sb-color-picker-backdrop") !== null
      );

      expect(raised()).not.toBeNull();
      expect(container.contains(raised())).toBe(false);

      act(() => {
        (
          document.querySelector(".sb-color-picker-backdrop") as HTMLElement
        ).dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
      });
      await waitFor(
        () => document.querySelector(".sb-color-picker-backdrop") === null
      );
      expect(raised()).toBeNull();
    });

    it("says so when the Custom Branding link can't be copied", async () => {
      renderEditor({ isMobile: false });
      const toast = vi.spyOn(state.app, "toast");
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText: () => Promise.reject(new Error("Denied")) },
      });
      vi.spyOn(console, "error").mockImplementation(() => {});
      const actions = document.createElement("div");
      document.body.appendChild(actions);
      try {
        act(() => {
          render(<CustomizationEditPaneActions state={state} />, actions);
        });
        click(
          Array.from(actions.querySelectorAll("button")).find((button) =>
            button.textContent?.includes("Share")
          )
        );
        await waitFor(() => toast.mock.calls.length > 0);
      } finally {
        render(null, actions);
        actions.remove();
      }

      expect(toast).toHaveBeenCalledWith(
        "Couldn't copy the Custom Branding link"
      );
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
        "Getting started",
        "General",
        "Themes",
        "Icons",
        "Today screen",
        "Extensions",
        "Content library",
        "People",
        "Live",
        "Analytics",
      ]);
      expect(rows[0]!.querySelector(".sb-cz-row-hint")?.textContent).toBe(
        "Your welcome kit and next steps"
      );
      expect(rows[2]!.querySelector(".sb-cz-row-hint")?.textContent).toBe(
        "Daylight"
      );
      expect(rows[4]!.querySelector(".sb-cz-row-hint")?.textContent).toBe(
        "Add announcements, sermons and a reading plan"
      );
      expect(sectionList()).toBeNull();
      expect(
        container.querySelector('[data-tutorial="customization-name"]')
      ).toBeNull();
    });

    it("opens a section on its own screen", () => {
      renderEditor({ isMobile: true });
      const general = [...container.querySelectorAll(".sb-cz-row")].find(
        (row) => row.textContent?.includes("General")
      );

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
