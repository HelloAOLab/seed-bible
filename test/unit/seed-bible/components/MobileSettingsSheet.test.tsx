import { render } from "preact";
import { act } from "preact/test-utils";
import { signal, type Signal } from "@preact/signals";
import { MobileSettingsSheet } from "@packages/seed-bible/seed-bible/components/MobileSettingsSheet/MobileSettingsSheet";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import {
  DEFAULT_VERSE_LINE_HEIGHT,
  type AppSettings,
  type SettingsManager,
} from "@packages/seed-bible/seed-bible/managers/SettingsManager";
import {
  createTheme,
  DARK_THEME,
  LIGHT_THEME,
} from "@packages/seed-bible/seed-bible/managers/ThemeManager";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});

/** A CSS color as jsdom serializes it, so hex and rgb() compare equal. */
function cssColor(value: string): string {
  const probe = document.createElement("div");
  probe.style.background = value;
  return probe.style.background;
}

function createSheetState(isMinimalEmbed: boolean): SeedBibleState {
  const current = signal({
    fontSize: "M",
    keepScreenAwake: false,
    verseLineHeight: DEFAULT_VERSE_LINE_HEIGHT,
    themeId: "light",
  });
  const settings = {
    settings: current,
    setFontSize: vi.fn(),
    setFontOverride: vi.fn(),
    setVerseLineHeight: vi.fn(),
    setKeepScreenAwake: vi.fn(),
    setThemeId: (themeId: string) => {
      current.value = { ...current.value, themeId };
    },
  } as unknown as SettingsManager;
  return {
    app: {
      isMinimalEmbed: signal(isMinimalEmbed),
    },
    settings,
    theme: createTheme(settings),
    customizations: { activeCustomization: signal(null) },
  } as unknown as SeedBibleState;
}

describe("MobileSettingsSheet — compact embed", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  it("hides Go to all settings when the page is a compact embed", () => {
    act(() => {
      render(
        <MobileSettingsSheet
          state={createSheetState(true)}
          onClose={() => {}}
          onOpenAllSettings={() => {}}
        />,
        container
      );
    });

    expect(
      document.querySelector(".sb-mobile-settings-sheet-all-settings")
    ).toBeNull();
  });

  it("leaves the theme to the site showing the embed", () => {
    act(() => {
      render(
        <MobileSettingsSheet
          state={createSheetState(true)}
          onClose={() => {}}
          onOpenAllSettings={() => {}}
        />,
        container
      );
    });

    expect(document.querySelector(".sb-theme-ready-card")).toBeNull();
  });

  it("keeps Go to all settings on the phone reader", () => {
    act(() => {
      render(
        <MobileSettingsSheet
          state={createSheetState(false)}
          onClose={() => {}}
          onOpenAllSettings={() => {}}
        />,
        container
      );
    });

    const button = document.querySelector(
      ".sb-mobile-settings-sheet-all-settings"
    );
    expect(button).not.toBeNull();
    expect(button?.textContent).toContain("Go to all settings");
  });
});

describe("MobileSettingsSheet — sheet", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    act(() => {
      render(null, container);
    });
    container.remove();
  });

  function renderSheet(state = createSheetState(false)) {
    const onClose = vi.fn();
    act(() => {
      render(
        <MobileSettingsSheet
          state={state}
          onClose={onClose}
          onOpenAllSettings={() => {}}
        />,
        container
      );
    });
    return onClose;
  }

  const sheet = () =>
    document.querySelector<HTMLElement>(".sb-mobile-settings-sheet");

  it("opens as a labelled dialog with its title and settings", () => {
    renderSheet();
    expect(sheet()!.getAttribute("role")).toBe("dialog");
    expect(sheet()!.getAttribute("aria-label")).toBe("Theme & text");
    expect(
      sheet()!.querySelector(".sb-bottom-sheet-title")?.textContent
    ).toContain("Theme & text");
    expect(sheet()!.textContent).toContain("Scripture settings");
    expect(sheet()!.textContent).toContain("Keep screen awake");
  });

  it("has no UI size", () => {
    renderSheet();
    expect(sheet()!.textContent).not.toContain("UI size");
  });

  it("changes the theme and marks the chosen one, without closing", () => {
    const state = createSheetState(false);
    const onClose = renderSheet(state);
    const selected = () =>
      sheet()!.querySelector(
        ".sb-theme-ready-card-selected .sb-theme-ready-label span"
      )?.textContent;
    expect(selected()).toBe("Light");

    const dark = [
      ...sheet()!.querySelectorAll<HTMLButtonElement>(".sb-theme-ready-card"),
    ].find((card) => card.textContent?.includes("Dark"))!;
    act(() => dark.click());

    expect(state.settings.settings.value.themeId).toBe("dark");
    expect(selected()).toBe("Dark");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("draws each theme as a small reader page in that theme's own colors", () => {
    renderSheet();
    const pages = (name: string) =>
      [
        ...[...sheet()!.querySelectorAll<HTMLElement>(".sb-theme-ready-card")]
          .find((card) => card.textContent?.includes(name))!
          .querySelectorAll<HTMLElement>(".sb-theme-skeleton"),
      ].map((page) => page.style.background);
    const light = cssColor(LIGHT_THEME.variables.readerBackground);
    const dark = cssColor(DARK_THEME.variables.readerBackground);

    expect(pages("Light")).toEqual([light]);
    expect(pages("Dark")).toEqual([dark]);
    expect(pages("System")).toEqual([light, dark]);
    expect(sheet()!.querySelector(".sb-theme-ready-swatch")).toBeNull();
  });

  it("brings a theme into view when it's chosen, and otherwise leaves the row alone", () => {
    // jsdom has no layout, so lay the cards out 98px apart in a 328px row.
    const rect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        if (!this.classList.contains("sb-theme-ready-card")) {
          return new DOMRect(0, 0, 328, 100);
        }
        const row = this.parentElement!;
        const index = [...row.children].indexOf(this);
        return new DOMRect(index * 98 - row.scrollLeft, 0, 88, 100);
      });
    try {
      const state = createSheetState(false);
      renderSheet(state);
      const cards = [
        ...sheet()!.querySelectorAll<HTMLButtonElement>(".sb-theme-ready-card"),
      ];
      const row = cards[0]!.parentElement!;
      const system = cards.find((c) => c.textContent?.includes("System"))!;
      row.scrollLeft = 0;

      act(() => system.click());
      expect(system.getBoundingClientRect().right).toBeLessThanOrEqual(328);

      row.scrollLeft = 10;
      act(() => {
        const current = state.settings.settings as Signal<AppSettings>;
        current.value = { ...current.value, fontSize: "L" };
      });
      expect(row.scrollLeft).toBe(10);
    } finally {
      rect.mockRestore();
    }
  });

  it("lets the reader pick one font, and go back to the default", () => {
    const state = createSheetState(false);
    const { settings } = state.settings;
    vi.mocked(state.settings.setFontOverride).mockImplementation((font) => {
      settings.value = { ...settings.value, fontOverride: font };
    });
    renderSheet(state);
    const select = () =>
      [...sheet()!.querySelectorAll("select")].find(
        (el) => el.labels?.[0]?.textContent === "Font"
      )!;
    const choose = (value: string) =>
      act(() => {
        const el = select();
        el.value = value;
        el.dispatchEvent(new Event("change", { bubbles: true }));
      });
    expect(select().value).toBe("default");

    choose("Lexend, sans-serif");
    expect(settings.value.fontOverride).toBe("Lexend, sans-serif");
    expect(select().value).toBe("Lexend, sans-serif");

    choose("default");
    expect(settings.value.fontOverride).toBeUndefined();
    expect(select().value).toBe("default");
  });

  it("closes from the ✕ button", () => {
    const onClose = renderSheet();
    act(() => {
      sheet()!
        .querySelector<HTMLButtonElement>(".sb-bottom-sheet-close")!
        .click();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes on Escape", () => {
    const onClose = renderSheet();
    act(() => {
      sheet()!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
      );
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes when dragged down by its handle", () => {
    const onClose = renderSheet();
    const handle = sheet()!.querySelector<HTMLElement>(
      ".sb-bottom-sheet-handle-area"
    )!;
    act(() => {
      for (const [type, clientY] of [
        ["pointerdown", 400],
        ["pointermove", 500],
        ["pointerup", 500],
      ] as const) {
        handle.dispatchEvent(
          new window.PointerEvent(type, {
            pointerId: 1,
            clientY,
            bubbles: true,
            cancelable: true,
          })
        );
      }
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps settings changes from closing it", () => {
    const onClose = renderSheet();
    act(() => {
      sheet()!
        .querySelector<HTMLButtonElement>(
          ".sb-mobile-settings-sheet-scripture-button"
        )!
        .click();
    });
    expect(onClose).not.toHaveBeenCalled();
  });
});
