// @vitest-environment jsdom
import { DEFAULT_APP_CONFIG } from "@packages/seed-bible/seed-bible/app/appConfig";
import { SIDEBAR_COLLAPSED_STORAGE_KEY } from "@packages/seed-bible/seed-bible/managers/SidebarManager";
import { createTestSeedBibleState } from "../testUtils/createTestSeedBibleState";

describe("desktop sidebar collapsed by default", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.history.replaceState(null, "", window.location.pathname);
  });

  it("starts collapsed without recording a choice, when a visitor has no saved choice", async () => {
    const state = await createTestSeedBibleState({
      sidebarCollapsed: "unset",
    });

    expect(state.app.isMobile.value).toBe(false);
    expect(state.sidebar.isSidebarCollapsed.value).toBe(true);
    expect(window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY)).toBe(
      null
    );

    const nextVisit = await createTestSeedBibleState({
      sidebarCollapsed: "unset",
    });
    expect(nextVisit.sidebar.isSidebarCollapsed.value).toBe(true);
    expect(window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY)).toBe(
      null
    );
  });

  it("keeps a saved expanded choice even when the visitor has not seen the tour", async () => {
    const state = await createTestSeedBibleState({
      sidebarCollapsed: false,
    });

    expect(state.sidebar.isSidebarCollapsed.value).toBe(false);
    expect(window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY)).toBe(
      "false"
    );
  });

  it.each(["sb-tutorial-seen", "sb-tutorial-opted-out"])(
    "starts collapsed for a returning visitor with %s and no saved choice",
    async (flag) => {
      window.localStorage.setItem(flag, "true");
      const state = await createTestSeedBibleState({
        sidebarCollapsed: "unset",
      });

      expect(state.sidebar.isSidebarCollapsed.value).toBe(true);
    }
  );

  it("restores the choice on the next visit after the visitor expands the rail", async () => {
    const first = await createTestSeedBibleState({
      sidebarCollapsed: "unset",
    });
    expect(first.sidebar.isSidebarCollapsed.value).toBe(true);

    first.sidebar.toggleSidebarCollapsed();
    expect(window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY)).toBe(
      "false"
    );

    const second = await createTestSeedBibleState();
    expect(second.sidebar.isSidebarCollapsed.value).toBe(false);
  });

  it("does not collapse or record a choice on mobile", async () => {
    const state = await createTestSeedBibleState({
      sidebarCollapsed: "unset",
      config: { ...DEFAULT_APP_CONFIG, renderedAsMobile: true },
    });

    expect(state.app.isMobile.value).toBe(true);
    expect(state.sidebar.isSidebarCollapsed.value).toBe(false);
    expect(window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY)).toBe(
      null
    );
  });

  it("docks the sidebar only while the tour runs, without recording a choice", async () => {
    const state = await createTestSeedBibleState({
      sidebarCollapsed: "unset",
      todayOpen: true,
    });

    expect(state.today.isOpen.value).toBe(true);
    expect(state.sidebar.isSidebarCollapsed.value).toBe(true);
    expect(state.tutorial.promptVisible.value).toBe(false);

    state.tutorial.acceptPrompt();

    expect(state.tutorial.running.value).toBe(true);
    expect(state.today.isOpen.value).toBe(false);
    expect(state.sidebar.isSidebarCollapsed.value).toBe(false);

    state.tutorial.finish();

    expect(state.sidebar.isSidebarCollapsed.value).toBe(true);
    expect(window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY)).toBe(
      null
    );
  });

  it("keeps the sidebar docked after the tour when it already was", async () => {
    const state = await createTestSeedBibleState({ sidebarCollapsed: false });

    state.tutorial.start();
    state.tutorial.finish();

    expect(state.sidebar.isSidebarCollapsed.value).toBe(false);
  });

  it("keeps the sidebar docked when the visitor docks it during the tour", async () => {
    const state = await createTestSeedBibleState({ sidebarCollapsed: "unset" });

    state.tutorial.start();
    state.sidebar.toggleSidebarCollapsed();
    state.sidebar.toggleSidebarCollapsed();
    state.tutorial.finish();

    expect(state.sidebar.isSidebarCollapsed.value).toBe(false);
  });

  it("docks the sidebar for a linked pane-layout tour", async () => {
    const state = await createTestSeedBibleState({ sidebarCollapsed: "unset" });

    state.tutorial.startTutorial("pane-layout");
    expect(state.sidebar.isSidebarCollapsed.value).toBe(false);

    state.tutorial.finish();
    expect(state.sidebar.isSidebarCollapsed.value).toBe(true);
  });
});
