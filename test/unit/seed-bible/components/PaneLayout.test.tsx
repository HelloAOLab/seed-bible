import { render } from "preact";
import { act } from "preact/test-utils";
import {
  FullscreenPane,
  PaneLayout,
  SidePane,
} from "@packages/seed-bible/seed-bible/components/PaneLayout/PaneLayout";
import { DEFAULT_APP_CONFIG } from "@packages/seed-bible/seed-bible/app/appConfig";
import { createTestSeedBibleState } from "../testUtils/createTestSeedBibleState";
import { TestHost } from "./TestHost";
import { describe, beforeEach, afterEach, it, expect, vi } from "vitest";

describe("PaneLayout", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  describe("header visibility", () => {
    it("shows the header by default", async () => {
      const state = await createTestSeedBibleState({
        config: { ...DEFAULT_APP_CONFIG, renderedAsMobile: false },
      });
      const pane = state.panes.openPane({
        placement: "fullscreen",
        title: "Notes",
        component: () => <div className="notes-body">Notes</div>,
      });

      act(() => {
        render(
          <TestHost state={state}>
            <FullscreenPane state={state} pane={pane} />
          </TestHost>,
          container
        );
      });

      const shell = container.querySelector('[data-placement="fullscreen"]');
      expect(shell?.querySelector(".notes-body")).not.toBeNull();
      expect(shell?.querySelector(".sb-pane-header")).not.toBeNull();
    });

    it("successfully hides the header for fullscreen panes", async () => {
      const state = await createTestSeedBibleState({
        config: { ...DEFAULT_APP_CONFIG, renderedAsMobile: false },
      });
      const pane = state.panes.openPane({
        placement: "fullscreen",
        title: "Notes",
        component: () => <div className="notes-body">Notes</div>,
        showHeader: false,
      });

      act(() => {
        render(
          <TestHost state={state}>
            <FullscreenPane state={state} pane={pane} />
          </TestHost>,
          container
        );
      });

      const shell = container.querySelector('[data-placement="fullscreen"]');
      expect(shell?.querySelector(".notes-body")).not.toBeNull();
      expect(shell?.querySelector(".sb-pane-header")).toBeNull();
    });

    it("successfully hides the header for side panes", async () => {
      const state = await createTestSeedBibleState({
        config: { ...DEFAULT_APP_CONFIG, renderedAsMobile: false },
      });
      const pane = state.panes.openPane({
        placement: "side",
        title: "Notes",
        component: () => <div className="notes-body">Notes</div>,
        showHeader: false,
      });

      act(() => {
        render(
          <TestHost state={state}>
            <SidePane state={state} pane={pane} />
          </TestHost>,
          container
        );
      });

      const shell = container.querySelector('[data-placement="side"]');
      expect(shell?.querySelector(".notes-body")).not.toBeNull();
      expect(shell?.querySelector(".sb-pane-header")).toBeNull();
    });

    it("always keeps the header for floating panes on desktop", async () => {
      const state = await createTestSeedBibleState({
        config: { ...DEFAULT_APP_CONFIG, renderedAsMobile: false },
      });
      state.panes.openPane({
        placement: "floating",
        title: "Notes",
        component: () => <div className="notes-body">Notes</div>,
        showHeader: false,
      });

      act(() => {
        render(
          <TestHost state={state}>
            <PaneLayout state={state} />
          </TestHost>,
          container
        );
      });

      const shell = container.querySelector('[data-placement="floating"]');
      expect(shell?.querySelector(".notes-body")).not.toBeNull();
      expect(shell?.querySelector(".sb-pane-header")).not.toBeNull();
    });

    it("successfully hides the header for floating panes on mobile, as it is treated as a fullscreen pane", async () => {
      const state = await createTestSeedBibleState({
        config: { ...DEFAULT_APP_CONFIG, renderedAsMobile: true },
      });
      state.panes.openPane({
        placement: "floating",
        title: "Notes",
        component: () => <div className="notes-body">Notes</div>,
        showHeader: false,
      });
      const fullscreenPane = state.app.effectivePanes.value.find(
        (pane) => pane.placement === "fullscreen"
      );
      if (!fullscreenPane) {
        throw new Error("Expected the floating pane to display fullscreen");
      }

      act(() => {
        render(
          <TestHost state={state}>
            <FullscreenPane state={state} pane={fullscreenPane} />
            <PaneLayout state={state} />
          </TestHost>,
          container
        );
      });

      const shell = container.querySelector('[data-placement="fullscreen"]');
      expect(shell?.querySelector(".notes-body")).not.toBeNull();
      expect(container.querySelector(".sb-pane-header")).toBeNull();
      expect(container.querySelector('[data-placement="floating"]')).toBeNull();
    });

    // A side pane is shown fullscreen on a phone, and its header still has to
    // line up with the pane it replaced.
    it.each([false, true])(
      "puts a pane's header class on its header (rendered as mobile: %s)",
      async (renderedAsMobile) => {
        const state = await createTestSeedBibleState({
          config: { ...DEFAULT_APP_CONFIG, renderedAsMobile },
        });
        state.panes.openPane({
          id: "plans",
          placement: "side",
          title: "Plans",
          component: () => <div>Plans</div>,
          headerClassName: "sb-pane-header-discover-aligned",
        });
        const pane = state.app.effectivePanes.value.find(
          (candidate) => candidate.id === "plans"
        )!;

        act(() => {
          render(
            <TestHost state={state}>
              {pane.placement === "side" ? (
                <SidePane state={state} pane={pane} />
              ) : (
                <FullscreenPane state={state} pane={pane} />
              )}
            </TestHost>,
            container
          );
        });

        expect(container.querySelector(".sb-pane-header")?.classList).toContain(
          "sb-pane-header-discover-aligned"
        );
      }
    );
  });

  describe("sliding a side pane in and out", () => {
    const userClicks = () =>
      document.body.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    /** Moves the clock on, so an earlier click no longer counts. */
    const timePasses = (ms: number) => {
      vi.useFakeTimers();
      vi.setSystemTime(Date.now() + ms);
    };

    afterEach(() => {
      vi.useRealTimers();
    });

    /** The content row as app/main.tsx lays it out. */
    const Row = (props: {
      state: Awaited<ReturnType<typeof createTestSeedBibleState>>;
      open: boolean;
    }) => {
      const pane = props.state.panes.panes.value.find(
        (candidate) => candidate.placement === "side"
      );
      return (
        <TestHost state={props.state}>
          <div className="sb-content-row">
            {props.open && pane ? (
              <SidePane state={props.state} pane={pane} />
            ) : null}
            <div className="sb-pane-side-ghost-host" />
          </div>
        </TestHost>
      );
    };

    const openNotes = async () => {
      const state = await createTestSeedBibleState({
        config: { ...DEFAULT_APP_CONFIG, renderedAsMobile: false },
      });
      state.panes.openPane({
        placement: "side",
        title: "Notes",
        component: () => (
          <div id="notes-body" className="notes-body">
            Notes
          </div>
        ),
      });
      return state;
    };

    it("slides in when opened just after a click, and a copy slides out when closed", async () => {
      const state = await openNotes();
      vi.useFakeTimers();
      userClicks();

      act(() => render(<Row state={state} open />, container));
      const shell = container.querySelector('[data-placement="side"]');
      expect(shell?.classList.contains("sb-pane-side-shell-entering")).toBe(
        true
      );
      act(() => {
        vi.advanceTimersByTime(300);
      });
      expect(shell?.classList.contains("sb-pane-side-shell-entering")).toBe(
        false
      );

      act(() => render(<Row state={state} open={false} />, container));

      expect(container.querySelector('[data-placement="side"]')).toBeNull();
      const copy = container.querySelector<HTMLElement>(
        ".sb-pane-side-ghost-host > .sb-pane-side-shell-leaving"
      );
      expect(copy?.textContent).toContain("Notes");
      // Looks like the pane, but can't be used or clash with the page.
      expect(copy?.hasAttribute("inert")).toBe(true);
      expect(copy?.getAttribute("aria-hidden")).toBe("true");
      expect(copy?.querySelector("#notes-body")).toBeNull();
      expect(copy?.querySelector(".notes-body")).not.toBeNull();

      act(() => {
        vi.advanceTimersByTime(300);
      });
      expect(
        container.querySelector(".sb-pane-side-ghost-host")?.children
      ).toHaveLength(0);
    });

    it("never puts a copy of the pane's frames or media on the page", async () => {
      const state = await createTestSeedBibleState({
        config: { ...DEFAULT_APP_CONFIG, renderedAsMobile: false },
      });
      state.panes.openPane({
        placement: "side",
        title: "Portal",
        component: () => (
          <div className="portal-body">
            <iframe title="portal" />
            <audio />
          </div>
        ),
      });
      userClicks();
      act(() => render(<Row state={state} open />, container));

      // A frame that reaches the page starts loading, even if it's taken out
      // straight after; so the copy must arrive without one.
      const host = container.querySelector(".sb-pane-side-ghost-host")!;
      const observer = new MutationObserver(() => {});
      observer.observe(host, { childList: true, subtree: true });
      act(() => render(<Row state={state} open={false} />, container));
      const records = observer.takeRecords();
      observer.disconnect();

      const copy = host.querySelector(".sb-pane-side-shell-leaving");
      expect(copy?.querySelector(".portal-body")).not.toBeNull();
      expect(copy?.querySelector("iframe, audio")).toBeNull();
      const removedFromPage = records.flatMap((record) =>
        Array.from(record.removedNodes, (node) => node.nodeName)
      );
      expect(removedFromPage).not.toContain("IFRAME");
      expect(removedFromPage).not.toContain("AUDIO");
    });

    it("just appears and goes when the user didn't just click", async () => {
      const state = await openNotes();
      timePasses(60_000);

      act(() => render(<Row state={state} open />, container));
      expect(
        container
          .querySelector('[data-placement="side"]')
          ?.classList.contains("sb-pane-side-shell-entering")
      ).toBe(false);

      act(() => render(<Row state={state} open={false} />, container));
      expect(
        container.querySelector(".sb-pane-side-ghost-host")?.children
      ).toHaveLength(0);
    });

    it("just appears when the app opens it a few seconds after a click", async () => {
      const state = await openNotes();
      vi.useFakeTimers();
      userClicks();
      vi.advanceTimersByTime(3000);

      act(() => render(<Row state={state} open />, container));

      expect(
        container
          .querySelector('[data-placement="side"]')
          ?.classList.contains("sb-pane-side-shell-entering")
      ).toBe(false);
    });
  });
});
