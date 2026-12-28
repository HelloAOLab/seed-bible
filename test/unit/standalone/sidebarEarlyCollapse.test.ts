// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  EARLY_SIDEBAR_COLLAPSED_ATTR,
  SIDEBAR_COLLAPSED_STORAGE_KEY,
} from "@packages/seed-bible/seed-bible/managers/SidebarManager";
import { LAYOUT_ATTRIBUTE } from "@packages/seed-bible/seed-bible/app/layoutAttribute";
import { createTestSeedBibleState } from "../seed-bible/testUtils/createTestSeedBibleState";
import {
  restoreViewport,
  stubViewport,
} from "../seed-bible/testUtils/stubViewport";

const indexHtml = readFileSync(
  resolve(__dirname, "../../../index.html"),
  "utf8"
);

function earlySidebarScript(): string {
  const script = Array.from(
    indexHtml.matchAll(/<script>([\s\S]*?)<\/script>/g),
    (match) => match[1]!
  ).find((body) => body.includes(EARLY_SIDEBAR_COLLAPSED_ATTR));
  if (!script) throw new Error("index.html has no early sidebar script");
  return script;
}

/** Runs the script the way the page does, on the current URL and storage. */
function runEarlySidebar(layout: "desktop" | "mobile" = "desktop"): boolean {
  const html = document.documentElement;
  html.removeAttribute(EARLY_SIDEBAR_COLLAPSED_ATTR);
  html.setAttribute(LAYOUT_ATTRIBUTE, layout);
  new Function(earlySidebarScript())();
  return html.getAttribute(EARLY_SIDEBAR_COLLAPSED_ATTR) === "collapsed";
}

interface Visit {
  name: string;
  width?: number;
  path?: string;
  storage?: Record<string, string>;
}

const visits: Visit[] = [
  { name: "a new visitor" },
  {
    name: "a visitor who saved an expanded sidebar",
    storage: { [SIDEBAR_COLLAPSED_STORAGE_KEY]: "false" },
  },
  {
    name: "a visitor who saved a collapsed sidebar",
    storage: { [SIDEBAR_COLLAPSED_STORAGE_KEY]: "true" },
  },
  {
    name: "a visitor who finished the tour",
    storage: { "sb-tutorial-seen": "true" },
  },
  {
    name: "a visitor who skipped the tour",
    storage: { "sb-tutorial-opted-out": "true" },
  },
  {
    name: "a new visitor opening a reading plan link",
    path: "/?readingPlan=x",
  },
  {
    name: "a visitor who saved an expanded sidebar, opening Today",
    path: "/en/today",
    storage: { [SIDEBAR_COLLAPSED_STORAGE_KEY]: "false" },
  },
  { name: "a new visitor in the narrow desktop band", width: 700 },
  {
    name: "a visitor who saved an expanded sidebar, in the narrow band",
    width: 700,
    storage: { [SIDEBAR_COLLAPSED_STORAGE_KEY]: "false" },
  },
];

describe("index.html early sidebar script", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
    restoreViewport();
    document.documentElement.removeAttribute(EARLY_SIDEBAR_COLLAPSED_ATTR);
    document.documentElement.removeAttribute(LAYOUT_ATTRIBUTE);
    document.documentElement.removeAttribute("data-sb-started");
    window.history.replaceState(null, "", "/");
  });

  it.each(visits)(
    "agrees with the app about $name",
    async ({ width = 1280, path = "/", storage = {} }) => {
      stubViewport({ width, height: 800 });
      window.history.replaceState(null, "", path);
      for (const [key, value] of Object.entries(storage)) {
        localStorage.setItem(key, value);
      }

      const saved = storage[SIDEBAR_COLLAPSED_STORAGE_KEY];

      const early = runEarlySidebar();
      const state = await createTestSeedBibleState({
        sidebarCollapsed: saved === undefined ? "unset" : saved === "true",
        todayOpen: "fromUrl",
        measureViewport: true,
      });

      expect(early).toBe(state.sidebar.isSidebarCollapsed.value);
    }
  );

  it("leaves the sidebar alone in the mobile layout", () => {
    expect(runEarlySidebar("mobile")).toBe(false);
  });

  it("leaves the sidebar expanded for a shared playlist page", () => {
    window.history.replaceState(null, "", "/en/playlist/abc123/my-list");

    expect(runEarlySidebar()).toBe(false);
  });

  it("leaves the sidebar expanded for an account whose cached profile finished the tour", () => {
    const userId = "user-1";
    localStorage.setItem("sessionKey", `vSK1.${btoa(userId)}.secret`);
    localStorage.setItem(
      `sb-profile-cache-${userId}`,
      JSON.stringify({ name: "Ann", config: { tutorialSeen: true } })
    );

    expect(runEarlySidebar()).toBe(false);
  });

  it("leaves the sidebar expanded when the cached profile is corrupt", () => {
    localStorage.setItem("sessionKey", `vSK1.${btoa("user-1")}.secret`);
    localStorage.setItem("sb-profile-cache-user-1", "{not json");

    expect(runEarlySidebar()).toBe(false);
  });

  it("hands over to the app once it applies the saved state", async () => {
    runEarlySidebar();
    expect(
      document.documentElement.hasAttribute(EARLY_SIDEBAR_COLLAPSED_ATTR)
    ).toBe(true);

    const state = await createTestSeedBibleState({ sidebarCollapsed: "unset" });

    expect(state.sidebar.isSidebarCollapsed.value).toBe(true);
    expect(
      document.documentElement.hasAttribute(EARLY_SIDEBAR_COLLAPSED_ATTR)
    ).toBe(false);
  });

  it("keeps the sidebar on screen while a signed-in reader's own Today loads", () => {
    const html = document.documentElement;
    runEarlySidebar();
    expect(html.hasAttribute("data-sb-started")).toBe(false);

    localStorage.setItem("sessionKey", "key");
    runEarlySidebar();
    expect(html.hasAttribute("data-sb-started")).toBe(true);
  });
});
