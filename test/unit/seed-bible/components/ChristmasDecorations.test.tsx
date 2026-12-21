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

  it("lets snow fall only in the gutters beside the text, clear of the sidebar", () => {
    window.innerWidth = 1200;
    const area = document.createElement("div");
    area.className = "sb-content-row";
    area.getBoundingClientRect = () =>
      ({ left: 200, right: 1200, top: 0, bottom: 800, width: 1000 }) as DOMRect;
    const column = document.createElement("div");
    column.className = "sb-chapter-content";
    column.getBoundingClientRect = () =>
      ({ left: 350, right: 950, top: 0, bottom: 500, width: 600 }) as DOMRect;
    area.appendChild(column);
    document.body.appendChild(area);
    try {
      act(() => theme.setTheme("christmas"));

      const style =
        container.querySelector(".sb-xmas-snowfall")?.getAttribute("style") ??
        "";
      // The snow stays right of the 200px sidebar...
      expect(style).toContain("left: 200px");
      expect(style).toContain("width: 1000px");
      // ...with a 150px gutter left of the text and 250px right of it.
      expect(style).toContain("--sb-xmas-gutter-start: 150px");
      expect(style).toContain("--sb-xmas-gutter-end: 250px");
      const flakes = container.querySelectorAll(".sb-xmas-flake");
      expect(
        container.querySelectorAll(".sb-xmas-flake-start").length +
          container.querySelectorAll(".sb-xmas-flake-end").length +
          container.querySelectorAll(".sb-xmas-flake-middle").length
      ).toBe(flakes.length);
      expect(container.querySelectorAll(".sb-xmas-flake-start").length).toBe(
        container.querySelectorAll(".sb-xmas-flake-end").length
      );
      expect(
        container.querySelectorAll(".sb-xmas-flake-middle").length
      ).toBeGreaterThan(0);
      const ambient = container.querySelectorAll(".sb-xmas-flake-ambient");
      expect(ambient.length).toBeGreaterThan(0);
      expect(ambient.length).toBeLessThan(
        container.querySelectorAll(".sb-xmas-flake-middle").length
      );
      expect(
        container.querySelectorAll(
          ".sb-xmas-flake-ambient .sb-xmas-flake-crystal"
        )
      ).toHaveLength(0);
    } finally {
      area.remove();
    }
  });

  it("leaves a gutter too narrow for snow empty", () => {
    window.innerWidth = 1200;
    const column = document.createElement("div");
    column.className = "sb-chapter-content";
    column.getBoundingClientRect = () =>
      ({ left: 20, right: 900, top: 0, bottom: 500, width: 880 }) as DOMRect;
    document.body.appendChild(column);
    try {
      act(() => theme.setTheme("christmas"));

      const snowfall = container.querySelector(".sb-xmas-snowfall");
      expect(snowfall?.classList.contains("sb-xmas-snowfall-no-start")).toBe(
        true
      );
      expect(snowfall?.classList.contains("sb-xmas-snowfall-no-end")).toBe(
        false
      );
    } finally {
      column.remove();
    }
  });

  it("lets snow fall across the whole Today screen, even over a full-width chapter under it", () => {
    window.innerWidth = 400;
    // A phone: the chapter left open under Today fills the width, which would
    // leave no gutter for snow.
    const column = document.createElement("div");
    column.className = "sb-chapter-content";
    column.getBoundingClientRect = () =>
      ({ left: 0, right: 400, top: 0, bottom: 800, width: 400 }) as DOMRect;
    const today = document.createElement("div");
    today.className = "sb-today-pane";
    today.getBoundingClientRect = () =>
      ({ left: 0, right: 400, top: 0, bottom: 800, width: 400 }) as DOMRect;
    document.body.append(column, today);
    try {
      act(() => theme.setTheme("christmas"));

      const snowfall = container.querySelector(".sb-xmas-snowfall");
      expect(snowfall?.classList.contains("sb-xmas-snowfall-everywhere")).toBe(
        true
      );
      // On a phone the gutters stay hidden while the middle flakes span the
      // full width edge to edge.
      expect(snowfall?.classList.contains("sb-xmas-snowfall-no-start")).toBe(
        true
      );
      expect(snowfall?.classList.contains("sb-xmas-snowfall-no-end")).toBe(
        true
      );
      const style = snowfall?.getAttribute("style") ?? "";
      expect(style).toContain("width: 400px");
      expect(style).toContain("--sb-xmas-middle-start: 0px");
      expect(style).toContain("--sb-xmas-middle-end: 0px");
    } finally {
      column.remove();
      today.remove();
    }
  });

  it("lets snow fall across other fullscreen panes (Extensions, About, Profile), clear of the sidebar", () => {
    window.innerWidth = 1200;
    const area = document.createElement("div");
    area.className = "sb-content-row";
    area.getBoundingClientRect = () =>
      ({ left: 200, right: 1200, top: 0, bottom: 800, width: 1000 }) as DOMRect;
    const column = document.createElement("div");
    column.className = "sb-chapter-content";
    column.getBoundingClientRect = () =>
      ({ left: 350, right: 950, top: 0, bottom: 800, width: 600 }) as DOMRect;
    const pane = document.createElement("div");
    pane.className = "sb-pane-shell sb-pane-shell-detached";
    pane.dataset.placement = "fullscreen";
    pane.getBoundingClientRect = () =>
      ({ left: 200, right: 1200, top: 0, bottom: 800, width: 1000 }) as DOMRect;
    area.append(column, pane);
    document.body.appendChild(area);
    try {
      act(() => theme.setTheme("christmas"));

      const snowfall = container.querySelector(".sb-xmas-snowfall");
      expect(snowfall?.classList.contains("sb-xmas-snowfall-everywhere")).toBe(
        true
      );
      expect(snowfall?.classList.contains("sb-xmas-snowfall-no-start")).toBe(
        false
      );
      expect(snowfall?.classList.contains("sb-xmas-snowfall-no-end")).toBe(
        false
      );
      const style = snowfall?.getAttribute("style") ?? "";
      expect(style).toContain("left: 200px");
      expect(style).toContain("width: 1000px");
      // The underlying chapter's gutters are preserved so margin flakes stay
      // in place while the middle flakes dissolve in and out.
      expect(style).toContain("--sb-xmas-gutter-start: 150px");
      expect(style).toContain("--sb-xmas-gutter-end: 250px");
      expect(style).toContain("--sb-xmas-middle-start: 150px");
      expect(style).toContain("--sb-xmas-middle-end: 250px");
    } finally {
      area.remove();
    }
  });

  it("reacts immediately when a fullscreen pane opens or closes and enables transitions after the initial paint", async () => {
    window.innerWidth = 1200;
    const area = document.createElement("div");
    area.className = "sb-content-row";
    area.getBoundingClientRect = () =>
      ({ left: 200, right: 1200, top: 0, bottom: 800, width: 1000 }) as DOMRect;
    const column = document.createElement("div");
    column.className = "sb-chapter-content";
    column.getBoundingClientRect = () =>
      ({ left: 350, right: 950, top: 0, bottom: 800, width: 600 }) as DOMRect;
    area.appendChild(column);
    document.body.appendChild(area);

    const pendingFrames: FrameRequestCallback[] = [];
    const rafSpy = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((cb) => {
        pendingFrames.push(cb);
        return pendingFrames.length;
      });
    const flushFrame = async () => {
      await act(async () => {
        // Let MutationObserver microtasks run before flushing the frame.
        await Promise.resolve();
        const batch = pendingFrames.splice(0, pendingFrames.length);
        for (const cb of batch) cb(performance.now());
      });
    };

    try {
      act(() => theme.setTheme("christmas"));

      const snowfall = () => container.querySelector(".sb-xmas-snowfall");
      // Not ready yet on the first paint, so flakes don't swoop in on mount.
      expect(snowfall()?.classList.contains("sb-xmas-snowfall-ready")).toBe(
        false
      );
      expect(
        snowfall()?.classList.contains("sb-xmas-snowfall-everywhere")
      ).toBe(false);

      await flushFrame();
      await flushFrame();
      expect(snowfall()?.classList.contains("sb-xmas-snowfall-ready")).toBe(
        true
      );

      // Opening a fullscreen pane updates on the next animation frame without
      // waiting for the fallback polling interval.
      const pane = document.createElement("div");
      pane.className = "sb-pane-shell sb-pane-shell-detached";
      pane.dataset.placement = "fullscreen";
      pane.getBoundingClientRect = () =>
        ({
          left: 200,
          right: 1200,
          top: 0,
          bottom: 800,
          width: 1000,
        }) as DOMRect;
      area.appendChild(pane);
      await flushFrame();

      expect(
        snowfall()?.classList.contains("sb-xmas-snowfall-everywhere")
      ).toBe(true);

      // Closing it returns to gutter mode just as promptly.
      pane.remove();
      await flushFrame();

      expect(
        snowfall()?.classList.contains("sb-xmas-snowfall-everywhere")
      ).toBe(false);
    } finally {
      rafSpy.mockRestore();
      area.remove();
    }
  });
});
