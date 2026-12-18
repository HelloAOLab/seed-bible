import { render } from "preact";
import { act } from "preact/test-utils";
import { signal, type Signal } from "@preact/signals";
import {
  CHRISTMAS_BODY_CLASS,
  ChristmasDecorations,
} from "@packages/seed-bible/seed-bible/components/ChristmasDecorations/ChristmasDecorations";
import { createNavigationManager } from "@packages/seed-bible/seed-bible/managers/NavigationManager";
import { CasualOSManager } from "@packages/seed-bible/seed-bible/managers/OsManager";
import { createSettings } from "@packages/seed-bible/seed-bible/managers/SettingsManager";
import {
  createTheme,
  LIGHT_THEME,
  type BibleTheme,
  type ThemeManager,
} from "@packages/seed-bible/seed-bible/managers/ThemeManager";
import { makeFakeLogin } from "../managers/testUtils/fakeLogin";

describe("ChristmasDecorations", () => {
  let container: HTMLDivElement;
  let theme: ThemeManager;
  let customizationTheme: Signal<BibleTheme | null>;
  const originalInnerWidth = window.innerWidth;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    theme = createTheme(
      createSettings(
        CasualOSManager(),
        makeFakeLogin(null),
        createNavigationManager({ initialHref: "http://localhost:3000/" })
      )
    );
    customizationTheme = signal<BibleTheme | null>(null);
    act(() => {
      render(
        <ChristmasDecorations
          currentTheme={theme.currentTheme}
          customizationTheme={customizationTheme}
        />,
        container
      );
    });
  });

  afterEach(() => {
    act(() => render(null, container));
    container.remove();
    window.innerWidth = originalInnerWidth;
  });

  const overlay = () => container.querySelector(".sb-christmas-decorations");

  it("shows nothing on the default theme", () => {
    expect(overlay()).toBeNull();
    expect(document.body.classList.contains(CHRISTMAS_BODY_CLASS)).toBe(false);
  });

  it("strings lights across the top, lets snow fall and caps surfaces while Christmas is picked", () => {
    act(() => theme.setTheme("christmas"));

    expect(overlay()).not.toBeNull();
    expect(container.querySelectorAll(".sb-xmas-strand")).toHaveLength(1);
    expect(container.querySelectorAll(".sb-xmas-bulb").length).toBeGreaterThan(
      0
    );
    expect(container.querySelectorAll(".sb-xmas-flake").length).toBeGreaterThan(
      0
    );
    expect(document.body.classList.contains(CHRISTMAS_BODY_CLASS)).toBe(true);
  });

  it("hides the decorations from screen readers", () => {
    act(() => theme.setTheme("christmas"));

    expect(overlay()?.getAttribute("aria-hidden")).toBe("true");
  });

  it("removes every decoration as soon as another theme is picked", () => {
    act(() => theme.setTheme("christmas"));
    act(() => theme.setTheme("light"));

    expect(overlay()).toBeNull();
    expect(document.body.classList.contains(CHRISTMAS_BODY_CLASS)).toBe(false);
  });

  it("removes the snow caps when the app unmounts mid-Christmas", () => {
    act(() => theme.setTheme("christmas"));
    act(() => render(null, container));

    expect(document.body.classList.contains(CHRISTMAS_BODY_CLASS)).toBe(false);
  });

  it("steps aside when a customization's own theme is on screen", () => {
    act(() => theme.setTheme("christmas"));
    act(() => {
      customizationTheme.value = { ...LIGHT_THEME, id: "variant_brand" };
    });

    expect(overlay()).toBeNull();
    expect(document.body.classList.contains(CHRISTMAS_BODY_CLASS)).toBe(false);
  });

  it("fits more bulbs along a wider window", () => {
    act(() => theme.setTheme("christmas"));
    const topBulbs = () =>
      container.querySelectorAll(".sb-xmas-strand .sb-xmas-bulb").length;

    act(() => {
      window.innerWidth = 400;
      window.dispatchEvent(new Event("resize"));
    });
    const narrow = topBulbs();
    act(() => {
      window.innerWidth = 1600;
      window.dispatchEvent(new Event("resize"));
    });

    expect(topBulbs()).toBeGreaterThan(narrow);
  });
});
