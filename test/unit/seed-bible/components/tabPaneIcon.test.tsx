import { render } from "preact";
import { act } from "preact/test-utils";
import { Sidebar } from "@packages/seed-bible/seed-bible/components/Tabs/Tabs";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import type { TabSlotLayoutId } from "@packages/seed-bible/seed-bible/managers/TabsLayoutManager";
import { createTestSeedBibleState } from "../testUtils/createTestSeedBibleState";
import { TestHost } from "./TestHost";

describe("sidebar tabs — which pane a tab is in", () => {
  let container: HTMLDivElement;
  let state: SeedBibleState;
  let originalInnerWidth: number;

  beforeEach(async () => {
    originalInnerWidth = window.innerWidth;
    container = document.createElement("div");
    document.body.appendChild(container);
    localStorage.clear();
    state = await createTestSeedBibleState();
    state.settings.setDisablePanels(false);
    while (visibleTabs().length < 3) state.tabs.addTab();
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    window.innerWidth = originalInnerWidth;
  });

  async function renderSidebar({ collapsed = false } = {}) {
    state.sidebar.isSidebarCollapsed.value = collapsed;
    state.sidebar.isMobileOpen.value = false;
    await act(() => {
      render(
        <TestHost state={state}>
          <Sidebar state={state} />
        </TestHost>,
        container
      );
    });
  }

  /** The tabs the sidebar lists, in its order. */
  const visibleTabs = () =>
    state.tabs.tabs.value.filter((tab) => !tab.slotOnly);

  /** Applies a layout and puts the listed tabs (by index) in its panes. */
  function arrange(layout: TabSlotLayoutId, tabIndexes: (number | null)[]) {
    state.tabsLayout.setLayout(layout);
    tabIndexes.forEach((tabIndex, pane) => {
      if (tabIndex === null) return;
      state.tabsLayout.openTabInSlot(
        state.tabsLayout.slots.value[pane]!.id,
        visibleTabs()[tabIndex]!.id
      );
    });
  }

  const rows = () => [...container.querySelectorAll(".sb-tab-row")];
  const tiles = () => [...container.querySelectorAll(".sb-collapsed-tab-tile")];

  /** The layout an element's icon draws, and which panes are filled in it. */
  function iconIn(element: Element | undefined) {
    const icon = element?.querySelector(".sb-pane-layout-preview");
    if (!icon) return null;
    const cells = [...icon.querySelectorAll(".sb-pane-layout-preview-cell")];
    return {
      layout: icon.getAttribute("data-layout"),
      panes: cells.length,
      filled: cells.flatMap((cell, index) =>
        cell.classList.contains("sb-pane-layout-preview-cell-filled")
          ? [index + 1]
          : []
      ),
    };
  }

  const labelIn = (element: Element | undefined) =>
    element?.querySelector(".sb-tab-pane-icon")?.getAttribute("aria-label");

  it("shows no icon while only one pane is open", async () => {
    await renderSidebar();

    expect(rows()).toHaveLength(3);
    expect(container.querySelector(".sb-tab-pane-icon")).toBeNull();
  });

  it("fills in each tab's own pane, and leaves tabs in no pane unmarked", async () => {
    arrange("split-left-two-right", [2, null, 0]);
    await renderSidebar();

    const layout = "split-left-two-right";
    expect(iconIn(rows()[0])).toEqual({ layout, panes: 3, filled: [3] });
    expect(labelIn(rows()[0])).toBe("Pane 3 of 3");
    expect(iconIn(rows()[1])).toBeNull();
    expect(iconIn(rows()[2])).toEqual({ layout, panes: 3, filled: [1] });
    expect(labelIn(rows()[2])).toBe("Pane 1 of 3");
  });

  it("follows the tab when the panes change", async () => {
    arrange("split-2v", [0, 1]);
    await renderSidebar();
    expect(iconIn(rows()[1])?.filled).toEqual([2]);

    await act(() => arrange("grid-2x2", [0, 2, null, 1]));
    expect(iconIn(rows()[1])).toEqual({
      layout: "grid-2x2",
      panes: 4,
      filled: [4],
    });

    await act(() => state.tabsLayout.setLayout("single"));
    expect(container.querySelector(".sb-tab-pane-icon")).toBeNull();
  });

  it("fills in every pane of a tab that is in several", async () => {
    arrange("split-3v", [0, 1, 0]);
    await renderSidebar();

    expect(iconIn(rows()[0])?.filled).toEqual([1, 3]);
    expect(labelIn(rows()[0])).toBe("Panes 1 and 3 of 3");
  });

  it("marks tabs in the collapsed sidebar too", async () => {
    arrange("split-2v", [0, 1]);
    await renderSidebar({ collapsed: true });

    expect(iconIn(tiles()[0])?.filled).toEqual([1]);
    expect(iconIn(tiles()[1])?.filled).toEqual([2]);
    expect(tiles()[1]!.getAttribute("aria-label")).toMatch(/ — Pane 2 of 2$/);
    expect(iconIn(tiles()[2])).toBeNull();
    expect(tiles()[2]!.getAttribute("aria-label")).not.toContain("Pane");
  });

  it("shows no icon when panels are turned off or on a phone, which show one pane", async () => {
    arrange("split-2v", [0, 1]);
    await renderSidebar();
    expect(container.querySelector(".sb-tab-pane-icon")).not.toBeNull();

    await act(() => state.settings.setDisablePanels(true));
    expect(container.querySelector(".sb-tab-pane-icon")).toBeNull();

    await act(() => {
      state.settings.setDisablePanels(false);
      window.innerWidth = 400;
      window.dispatchEvent(new Event("resize"));
    });
    expect(state.app.isMobile.value).toBe(true);
    expect(rows()).toHaveLength(3);
    expect(container.querySelector(".sb-tab-pane-icon")).toBeNull();
  });

  it("still numbers every pane in the layout picker", async () => {
    await renderSidebar();
    await act(() =>
      container
        .querySelector<HTMLButtonElement>('[aria-label="Select pane layout"]')!
        .click()
    );

    const option = document.querySelector(
      '.sb-pane-layout-option[aria-label="Four corner panes"]'
    );
    expect(option?.textContent).toBe("1234");
    expect(iconIn(option!)).toEqual({
      layout: "grid-2x2",
      panes: 4,
      filled: [],
    });
  });
});
