import {
  createPanes,
  fitFloatingPane,
} from "@packages/seed-bible/seed-bible/managers/PanesManager";
import { effect, signal } from "@preact/signals";
import type { ComponentChild } from "preact";

function componentReturning(value: string): () => ComponentChild {
  return () => value;
}

describe("createPanes", () => {
  it("starts with no panes and no selection", () => {
    const panes = createPanes();

    expect(panes.panes.value).toHaveLength(0);
    expect(panes.selectedPaneId.value).toBeNull();
  });

  describe("openPane placement: floating", () => {
    it("creates a floating pane and selects it", () => {
      const panes = createPanes();

      const pane = panes.openPane({
        placement: "floating",
        title: "Notes",
        component: componentReturning("Notes Component"),
      });

      expect(panes.panes.value).toHaveLength(1);
      expect(pane.placement).toBe("floating");
      expect(pane.title).toBe("Notes");
      expect(pane.component()).toBe("Notes Component");
      expect(panes.selectedPaneId.value).toBe(pane.id);
    });

    it("keeps the cascade on screen after repeated opens without recycling IDs", () => {
      const panes = createPanes();
      const ids = new Set<string>();
      for (let i = 0; i < 40; i++) {
        const pane = panes.openPane({
          placement: "floating",
          title: "Map",
          component: () => null,
        });
        ids.add(pane.id);
        expect(pane.x + pane.width).toBeLessThanOrEqual(800);
        expect(pane.y + pane.height).toBeLessThanOrEqual(600);
        panes.closePane(pane.id);
      }
      expect(ids.size).toBe(40);
    });

    it("fits tiny and oversized windows without losing the requested size, then resizes from visible bounds", () => {
      const panes = createPanes();
      const viewport = { width: 800, height: 600 };
      const options = {
        placement: "floating" as const,
        title: "Map",
        component: () => null,
      };
      const tiny = panes.openPane({
        ...options,
        size: { width: 120, height: 80 },
      });
      expect(fitFloatingPane(tiny, viewport, 1)).toMatchObject({
        width: 280,
        height: 180,
      });
      const large = panes.openPane({
        ...options,
        size: { width: 4000, height: 4000 },
      });
      expect(fitFloatingPane(large, viewport, 1)).toMatchObject({
        ...viewport,
        x: 0,
        y: 0,
      });
      expect(large.width).toBe(4000);
      panes.resizePane(large.id, -50, -30, 1, viewport);
      expect(panes.panes.value[1]).toMatchObject({
        x: 0,
        y: 0,
        width: 750,
        height: 570,
      });
    });

    it("stores a render-function title as-is", () => {
      const panes = createPanes();

      const title = componentReturning("Rendered Title");
      const pane = panes.openPane({
        placement: "floating",
        title,
        component: componentReturning("Body"),
      });

      expect(typeof pane.title).toBe("function");
      expect(pane.title).toBe(title);
    });

    it("allows multiple floating panes to coexist, stacked/offset from one another", () => {
      const panes = createPanes();

      const first = panes.openPane({
        placement: "floating",
        title: "First",
        component: componentReturning("First"),
      });
      const second = panes.openPane({
        placement: "floating",
        title: "Second",
        component: componentReturning("Second"),
      });

      expect(panes.panes.value).toHaveLength(2);
      expect(panes.panes.value.map((pane) => pane.id)).toEqual([
        first.id,
        second.id,
      ]);
      // Each new floating pane is offset from the previous one so stacked
      // panes don't sit exactly on top of each other.
      expect(second.x).toBeGreaterThan(first.x);
      expect(second.y).toBeGreaterThan(first.y);
    });
  });

  describe("openPane placement: side", () => {
    it("creates a side pane", () => {
      const panes = createPanes();

      const pane = panes.openPane({
        placement: "side",
        title: "Side Panel",
        component: componentReturning("Side Component"),
      });

      expect(pane.placement).toBe("side");
      expect(panes.panes.value).toHaveLength(1);
    });

    it("replaces an existing side pane when a new one is opened", () => {
      const panes = createPanes();

      const firstSide = panes.openPane({
        placement: "side",
        title: "First Side",
        component: componentReturning("First Side"),
      });
      const secondSide = panes.openPane({
        placement: "side",
        title: "Second Side",
        component: componentReturning("Second Side"),
      });

      expect(panes.panes.value).toHaveLength(1);
      expect(panes.panes.value.some((pane) => pane.id === firstSide.id)).toBe(
        false
      );
      expect(panes.panes.value.some((pane) => pane.id === secondSide.id)).toBe(
        true
      );
    });

    it("does not close a floating pane when replacing the side pane", () => {
      const panes = createPanes();

      const floating = panes.openPane({
        placement: "floating",
        title: "Floating",
        component: componentReturning("Floating"),
      });
      panes.openPane({
        placement: "side",
        title: "First Side",
        component: componentReturning("First Side"),
      });
      panes.openPane({
        placement: "side",
        title: "Second Side",
        component: componentReturning("Second Side"),
      });

      expect(panes.panes.value.some((pane) => pane.id === floating.id)).toBe(
        true
      );
      expect(
        panes.panes.value.filter((pane) => pane.placement === "side")
      ).toHaveLength(1);
    });
  });

  describe("openPane placement: fullscreen", () => {
    it("closes all other panes when a fullscreen pane is opened", () => {
      const panes = createPanes();

      panes.openPane({
        placement: "floating",
        title: "Floating",
        component: componentReturning("Floating"),
      });
      panes.openPane({
        placement: "side",
        title: "Side",
        component: componentReturning("Side"),
      });
      const fullscreen = panes.openPane({
        placement: "fullscreen",
        title: "Fullscreen",
        component: componentReturning("Fullscreen"),
      });

      expect(panes.panes.value).toHaveLength(1);
      expect(panes.panes.value[0]?.id).toBe(fullscreen.id);
      expect(panes.selectedPaneId.value).toBe(fullscreen.id);
    });

    it("closes the previous fullscreen pane when a new one is opened", () => {
      const panes = createPanes();

      const first = panes.openPane({
        placement: "fullscreen",
        title: "First",
        component: componentReturning("First"),
      });
      const second = panes.openPane({
        placement: "fullscreen",
        title: "Second",
        component: componentReturning("Second"),
      });

      expect(panes.panes.value).toHaveLength(1);
      expect(panes.panes.value.some((pane) => pane.id === first.id)).toBe(
        false
      );
      expect(panes.panes.value.some((pane) => pane.id === second.id)).toBe(
        true
      );
    });

    it("closes other panes when an existing fullscreen pane is reused by id", () => {
      const panes = createPanes();

      panes.openPane({
        id: "fullscreen-pane",
        placement: "fullscreen",
        title: "Fullscreen",
        component: componentReturning("Fullscreen"),
      });
      // A floating pane opened afterwards coexists with nothing else here.
      panes.openPane({
        placement: "floating",
        title: "Floating",
        component: componentReturning("Floating"),
      });

      const reused = panes.openPane({
        id: "fullscreen-pane",
        placement: "fullscreen",
        title: "Fullscreen Updated",
        component: componentReturning("Fullscreen Updated"),
      });

      expect(panes.panes.value).toHaveLength(1);
      expect(panes.panes.value[0]?.id).toBe(reused.id);
      expect(reused.title).toBe("Fullscreen Updated");
    });
  });

  describe("openPane with exclusive", () => {
    it("closes every other pane, fullscreen included, when an exclusive side pane opens", () => {
      const panes = createPanes();

      panes.openPane({
        placement: "fullscreen",
        title: "Fullscreen",
        component: componentReturning("Fullscreen"),
      });
      panes.openPane({
        placement: "floating",
        title: "Floating",
        component: componentReturning("Floating"),
      });
      const exclusive = panes.openPane({
        placement: "side",
        title: "Exclusive",
        component: componentReturning("Exclusive"),
        exclusive: true,
      });

      expect(panes.panes.value.map((pane) => pane.id)).toEqual([exclusive.id]);
      expect(panes.selectedPaneId.value).toBe(exclusive.id);
      expect(exclusive.placement).toBe("side");
    });

    it("closes other panes when an existing pane is reused by id with exclusive", () => {
      const panes = createPanes();

      panes.openPane({
        id: "editor",
        placement: "side",
        title: "Editor",
        component: componentReturning("Editor"),
      });
      // Resized so the check below shows the pane was reused, not recreated
      // at the default width.
      panes.resizePane("editor", 100, 0, 1);
      panes.openPane({
        placement: "floating",
        title: "Floating",
        component: componentReturning("Floating"),
      });

      const reused = panes.openPane({
        id: "editor",
        placement: "side",
        title: "Editor Updated",
        component: componentReturning("Editor Updated"),
        exclusive: true,
      });

      expect(panes.panes.value.map((pane) => pane.id)).toEqual(["editor"]);
      expect(reused.title).toBe("Editor Updated");
      expect(reused.width).toBe(580);
    });

    it("tells each closed pane it was displaced", () => {
      const panes = createPanes();
      const onFullscreenClose = vi.fn();
      const onFloatingClose = vi.fn();

      panes.openPane({
        placement: "fullscreen",
        title: "Fullscreen",
        component: componentReturning("Fullscreen"),
        onClose: onFullscreenClose,
      });
      panes.openPane({
        placement: "floating",
        title: "Floating",
        component: componentReturning("Floating"),
        onClose: onFloatingClose,
      });
      panes.openPane({
        placement: "side",
        title: "Exclusive",
        component: componentReturning("Exclusive"),
        exclusive: true,
      });

      expect(onFullscreenClose).toHaveBeenCalledExactlyOnceWith("displaced");
      expect(onFloatingClose).toHaveBeenCalledExactlyOnceWith("displaced");
    });

    it("applies only to the open it was passed to, not to later opens", () => {
      const panes = createPanes();

      const exclusive = panes.openPane({
        placement: "side",
        title: "Exclusive",
        component: componentReturning("Exclusive"),
        exclusive: true,
      });
      const floating = panes.openPane({
        placement: "floating",
        title: "Floating",
        component: componentReturning("Floating"),
      });

      expect(panes.panes.value.map((pane) => pane.id)).toEqual([
        exclusive.id,
        floating.id,
      ]);
    });
  });

  describe("openPane on a mobile viewport", () => {
    it("closes other panes when any pane is opened, since panes display fullscreen", () => {
      const isMobile = signal(true);
      const panes = createPanes(isMobile);

      panes.openPane({
        placement: "floating",
        title: "First",
        component: componentReturning("First"),
      });
      const second = panes.openPane({
        placement: "floating",
        title: "Second",
        component: componentReturning("Second"),
      });

      expect(panes.panes.value).toHaveLength(1);
      expect(panes.panes.value[0]?.id).toBe(second.id);
    });

    it("leaves the pane's stored placement unchanged", () => {
      const isMobile = signal(true);
      const panes = createPanes(isMobile);

      const pane = panes.openPane({
        placement: "floating",
        title: "Floating",
        component: componentReturning("Floating"),
      });

      expect(pane.placement).toBe("floating");
      expect(panes.panes.value[0]?.placement).toBe("floating");
    });
  });

  describe("openPane with a stable custom id", () => {
    it("creates a pane using the provided id", () => {
      const panes = createPanes();

      const pane = panes.openPane({
        id: "my-custom-pane",
        placement: "floating",
        title: "Custom",
        component: componentReturning("Custom"),
      });

      expect(pane.id).toBe("my-custom-pane");
      expect(
        panes.panes.value.find((p) => p.id === "my-custom-pane")
      ).toBeDefined();
    });

    it("reuses the existing pane and updates its title/component instead of creating a duplicate", () => {
      const panes = createPanes();

      panes.openPane({
        id: "reusable-pane",
        placement: "floating",
        title: "First Title",
        component: componentReturning("First Content"),
      });

      const result = panes.openPane({
        id: "reusable-pane",
        placement: "floating",
        title: "Updated Title",
        component: componentReturning("Updated Content"),
      });

      expect(result.id).toBe("reusable-pane");
      expect(result.title).toBe("Updated Title");
      expect(result.component()).toBe("Updated Content");
      expect(
        panes.panes.value.filter((pane) => pane.id === "reusable-pane")
      ).toHaveLength(1);
    });

    it("does not change the placement of an existing pane on a second call, even when a different placement is requested", () => {
      const panes = createPanes();

      panes.openPane({
        id: "reusable-pane",
        placement: "side",
        title: "First Title",
        component: componentReturning("First Content"),
      });

      const result = panes.openPane({
        id: "reusable-pane",
        placement: "floating",
        title: "Updated Title",
        component: componentReturning("Updated Content"),
      });

      // PanesManager's openPane only updates title/component on reuse; the
      // options.placement passed on the second call is ignored entirely.
      expect(result.placement).toBe("side");
    });

    it("selects the reused pane", () => {
      const panes = createPanes();

      panes.openPane({
        id: "reusable-pane",
        placement: "floating",
        title: "First",
        component: componentReturning("First"),
      });
      const otherPane = panes.openPane({
        placement: "floating",
        title: "Other",
        component: componentReturning("Other"),
      });
      expect(panes.selectedPaneId.value).toBe(otherPane.id);

      const result = panes.openPane({
        id: "reusable-pane",
        placement: "floating",
        title: "Updated",
        component: componentReturning("Updated"),
      });

      expect(panes.selectedPaneId.value).toBe(result.id);
    });
  });

  describe("custom header", () => {
    it("leaves header undefined when none is provided", () => {
      const panes = createPanes();

      const pane = panes.openPane({
        placement: "floating",
        title: "Notes",
        component: componentReturning("Notes"),
      });

      expect(pane.header).toBeUndefined();
    });

    it("stores the header render function on the pane", () => {
      const panes = createPanes();

      const pane = panes.openPane({
        placement: "floating",
        title: "Notes",
        component: componentReturning("Notes"),
        header: componentReturning("Header Buttons"),
      });

      expect(pane.header?.()).toBe("Header Buttons");
      expect(panes.panes.value[0]?.header?.()).toBe("Header Buttons");
    });

    it("updates the header when a pane is reused by id", () => {
      const panes = createPanes();

      panes.openPane({
        id: "reusable-pane",
        placement: "floating",
        title: "First",
        component: componentReturning("First"),
        header: componentReturning("First Header"),
      });

      const result = panes.openPane({
        id: "reusable-pane",
        placement: "floating",
        title: "Second",
        component: componentReturning("Second"),
        header: componentReturning("Second Header"),
      });

      expect(result.header?.()).toBe("Second Header");
    });

    it("clears the header when a pane is reused without one", () => {
      const panes = createPanes();

      panes.openPane({
        id: "reusable-pane",
        placement: "floating",
        title: "First",
        component: componentReturning("First"),
        header: componentReturning("First Header"),
      });

      const result = panes.openPane({
        id: "reusable-pane",
        placement: "floating",
        title: "Second",
        component: componentReturning("Second"),
      });

      expect(result.header).toBeUndefined();
    });
  });

  describe("closePane", () => {
    it("removes the pane and returns true", () => {
      const panes = createPanes();
      const pane = panes.openPane({
        placement: "floating",
        title: "Notes",
        component: componentReturning("Notes"),
      });

      const result = panes.closePane(pane.id);

      expect(result).toBe(true);
      expect(panes.panes.value.some((p) => p.id === pane.id)).toBe(false);
    });

    it("returns false for an unknown pane id", () => {
      const panes = createPanes();

      const result = panes.closePane("does-not-exist");

      expect(result).toBe(false);
    });

    it("returns false when closing an already-closed pane", () => {
      const panes = createPanes();
      const pane = panes.openPane({
        placement: "floating",
        title: "Notes",
        component: componentReturning("Notes"),
      });

      panes.closePane(pane.id);
      const result = panes.closePane(pane.id);

      expect(result).toBe(false);
    });
  });

  describe("onClose", () => {
    it("calls onClose with 'programmatic' when closed via closePane", () => {
      const panes = createPanes();
      const onClose = vi.fn();
      const pane = panes.openPane({
        placement: "floating",
        title: "Notes",
        component: componentReturning("Notes"),
        onClose,
      });

      panes.closePane(pane.id);

      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledWith("programmatic");
    });

    it("calls onClose with 'user' when closePane is given the user reason", () => {
      const panes = createPanes();
      const onClose = vi.fn();
      const pane = panes.openPane({
        placement: "floating",
        title: "Notes",
        component: componentReturning("Notes"),
        onClose,
      });

      panes.closePane(pane.id, "user");

      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledWith("user");
    });

    it("calls onClose for every pane closed via closeAll", () => {
      const panes = createPanes();
      const firstClose = vi.fn();
      const secondClose = vi.fn();
      panes.openPane({
        placement: "floating",
        title: "First",
        component: componentReturning("First"),
        onClose: firstClose,
      });
      panes.openPane({
        placement: "floating",
        title: "Second",
        component: componentReturning("Second"),
        onClose: secondClose,
      });

      panes.closeAll();

      expect(firstClose).toHaveBeenCalledTimes(1);
      expect(firstClose).toHaveBeenCalledWith("programmatic");
      expect(secondClose).toHaveBeenCalledTimes(1);
      expect(secondClose).toHaveBeenCalledWith("programmatic");
    });

    it("calls onClose for a pane displaced when a fullscreen pane opens", () => {
      const panes = createPanes();
      const displacedClose = vi.fn();
      panes.openPane({
        placement: "floating",
        title: "Floating",
        component: componentReturning("Floating"),
        onClose: displacedClose,
      });

      panes.openPane({
        placement: "fullscreen",
        title: "Fullscreen",
        component: componentReturning("Fullscreen"),
      });

      expect(displacedClose).toHaveBeenCalledTimes(1);
      expect(displacedClose).toHaveBeenCalledWith("displaced");
    });

    it("calls onClose for a pane displaced on a mobile viewport", () => {
      const isMobile = signal(true);
      const panes = createPanes(isMobile);
      const firstClose = vi.fn();
      panes.openPane({
        placement: "floating",
        title: "First",
        component: componentReturning("First"),
        onClose: firstClose,
      });

      panes.openPane({
        placement: "floating",
        title: "Second",
        component: componentReturning("Second"),
      });

      expect(firstClose).toHaveBeenCalledTimes(1);
      expect(firstClose).toHaveBeenCalledWith("displaced");
    });

    it("calls onClose with 'programmatic' via closeFullscreenPanes", () => {
      const isMobile = signal(true);
      const panes = createPanes(isMobile);
      const onClose = vi.fn();
      panes.openPane({
        placement: "floating",
        title: "Panel",
        component: componentReturning("Panel"),
        onClose,
      });

      panes.closeFullscreenPanes();

      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledWith("programmatic");
    });

    it("does not call onClose when a pane is reused/updated by id", () => {
      const panes = createPanes();
      const onClose = vi.fn();
      panes.openPane({
        id: "shared",
        placement: "floating",
        title: "First",
        component: componentReturning("First"),
        onClose,
      });

      panes.openPane({
        id: "shared",
        placement: "floating",
        title: "Updated",
        component: componentReturning("Updated"),
        onClose,
      });

      expect(onClose).not.toHaveBeenCalled();
      expect(panes.panes.value).toHaveLength(1);
    });

    it("calls onClose exactly once even when the handler re-runs closePane", () => {
      const panes = createPanes();
      let paneId: string | undefined;
      const onClose = vi.fn(() => {
        // Extensions typically react to a close by running their own
        // closePane on the id they tracked. The pane is already gone, so this
        // must be a safe no-op that does not re-fire onClose.
        if (paneId) panes.closePane(paneId);
      });
      const pane = panes.openPane({
        placement: "floating",
        title: "Panel",
        component: componentReturning("Panel"),
        onClose,
      });
      paneId = pane.id;

      panes.closePane(pane.id);

      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  // `confirmClose` is only ever consulted by the pane-header close (X)
  // button's own click handler (in PaneLayout.tsx, not exercised by this
  // manager-level suite) — `closePane` itself never reads it, so a
  // programmatic close always bypasses it. These tests cover what this
  // manager is actually responsible for: storing the guard on the `Pane`
  // object exactly as given, through both the create and id-reuse paths.
  describe("confirmClose", () => {
    it("stores the confirmClose guard on a newly created pane", () => {
      const panes = createPanes();
      const confirmClose = vi.fn(() => true);

      const pane = panes.openPane({
        placement: "floating",
        title: "Notes",
        component: componentReturning("Notes"),
        confirmClose,
      });

      expect(pane.confirmClose).toBe(confirmClose);
      expect(panes.panes.value[0]?.confirmClose).toBe(confirmClose);
    });

    it("updates the confirmClose guard when reusing an existing pane id", () => {
      const panes = createPanes();
      const firstGuard = vi.fn(() => true);
      const secondGuard = vi.fn(() => false);

      panes.openPane({
        id: "stable-id",
        placement: "side",
        title: "First",
        component: componentReturning("First"),
        confirmClose: firstGuard,
      });
      const updated = panes.openPane({
        id: "stable-id",
        placement: "side",
        title: "Second",
        component: componentReturning("Second"),
        confirmClose: secondGuard,
      });

      expect(updated.confirmClose).toBe(secondGuard);
      expect(panes.panes.value[0]?.confirmClose).toBe(secondGuard);
    });

    it("leaves confirmClose undefined for a pane that doesn't declare one, and closePane itself never calls it", () => {
      const panes = createPanes();
      const confirmClose = vi.fn(() => false);
      const pane = panes.openPane({
        placement: "floating",
        title: "Notes",
        component: componentReturning("Notes"),
      });
      panes.openPane({
        placement: "floating",
        title: "Guarded",
        component: componentReturning("Guarded"),
        confirmClose,
      });

      expect(pane.confirmClose).toBeUndefined();
      // closePane is a direct, unconditional removal — the guard is a
      // concern for whatever calls it (the pane header), not this manager.
      panes.closePane(pane.id);
      expect(confirmClose).not.toHaveBeenCalled();
    });
  });

  // Commands read pane state via peek(), so invoking one inside an effect must
  // not subscribe that effect to `panes`/`selectedPaneId`. Otherwise mutating
  // pane state (e.g. closing a pane) re-runs the effect, which re-opens the
  // pane mid-update, and preact throws "Cycle detected". This mirrors the
  // real-world regression where closing the Discover side pane crashed.
  describe("commands invoked inside an effect do not subscribe to pane state", () => {
    it("opening a pane in an effect does not couple that effect to pane mutations", () => {
      const panes = createPanes();
      const trigger = signal("a");
      let runs = 0;

      const dispose = effect(() => {
        // `trigger` is the effect's only intended dependency.
        void trigger.value;
        runs++;
        panes.openPane({
          id: "effect-pane",
          placement: "side",
          title: "Effect Pane",
          component: componentReturning("Effect Pane"),
        });
      });

      expect(runs).toBe(1);

      // Closing the pane from outside mutates `panes`. With peek()-based reads
      // the effect is not subscribed to `panes`, so it must not re-run (and
      // must not throw "Cycle detected").
      panes.closePane("effect-pane");
      expect(runs).toBe(1);

      // The effect still reacts to its real dependency.
      trigger.value = "b";
      expect(runs).toBe(2);

      dispose();
    });
  });

  describe("selectPane / selectedPaneId", () => {
    it("selects a pane by id", () => {
      const panes = createPanes();
      const first = panes.openPane({
        placement: "floating",
        title: "First",
        component: componentReturning("First"),
      });
      panes.openPane({
        placement: "floating",
        title: "Second",
        component: componentReturning("Second"),
      });

      panes.selectPane(first.id);

      expect(panes.selectedPaneId.value).toBe(first.id);
    });

    it("ignores selecting an unknown pane id", () => {
      const panes = createPanes();
      const pane = panes.openPane({
        placement: "floating",
        title: "First",
        component: componentReturning("First"),
      });

      panes.selectPane("does-not-exist");

      expect(panes.selectedPaneId.value).toBe(pane.id);
    });

    it("keeps the selection when a different pane is closed", () => {
      const panes = createPanes();
      const first = panes.openPane({
        placement: "floating",
        title: "First",
        component: componentReturning("First"),
      });
      const second = panes.openPane({
        placement: "floating",
        title: "Second",
        component: componentReturning("Second"),
      });
      panes.selectPane(first.id);

      panes.closePane(second.id);

      expect(panes.selectedPaneId.value).toBe(first.id);
    });

    it("falls back to the last remaining pane when the selected pane is closed", () => {
      const panes = createPanes();
      panes.openPane({
        placement: "floating",
        title: "First",
        component: componentReturning("First"),
      });
      const second = panes.openPane({
        placement: "floating",
        title: "Second",
        component: componentReturning("Second"),
      });
      const third = panes.openPane({
        placement: "floating",
        title: "Third",
        component: componentReturning("Third"),
      });
      panes.selectPane(third.id);

      panes.closePane(third.id);

      // syncPaneState's fallback picks the last pane in the list, not the
      // first, when the previously-selected pane is gone.
      expect(panes.selectedPaneId.value).toBe(second.id);
    });

    it("clears the selection when the last pane is closed", () => {
      const panes = createPanes();
      const pane = panes.openPane({
        placement: "floating",
        title: "Only",
        component: componentReturning("Only"),
      });

      panes.closePane(pane.id);

      expect(panes.selectedPaneId.value).toBeNull();
    });
  });

  describe("setPanePosition", () => {
    it("updates the position of a floating pane", () => {
      const panes = createPanes();
      const pane = panes.openPane({
        placement: "floating",
        title: "Notes",
        component: componentReturning("Notes"),
      });

      panes.setPanePosition(pane.id, 120, 240);

      const moved = panes.panes.value.find((p) => p.id === pane.id);
      expect(moved?.x).toBe(120);
      expect(moved?.y).toBe(240);
    });

    it("never positions a floating pane above/left of the origin", () => {
      const panes = createPanes();
      const pane = panes.openPane({
        placement: "floating",
        title: "Notes",
        component: componentReturning("Notes"),
      });

      panes.setPanePosition(pane.id, -500, -500);

      const moved = panes.panes.value.find((p) => p.id === pane.id);
      expect(moved?.x).toBe(0);
      expect(moved?.y).toBe(0);
    });

    it("does not move a side pane", () => {
      const panes = createPanes();
      const pane = panes.openPane({
        placement: "side",
        title: "Side",
        component: componentReturning("Side"),
      });
      const originalX = pane.x;
      const originalY = pane.y;

      panes.setPanePosition(pane.id, 300, 300);

      const unchanged = panes.panes.value.find((p) => p.id === pane.id);
      expect(unchanged?.x).toBe(originalX);
      expect(unchanged?.y).toBe(originalY);
    });

    it("does not move a fullscreen pane", () => {
      const panes = createPanes();
      const pane = panes.openPane({
        placement: "fullscreen",
        title: "Full",
        component: componentReturning("Full"),
      });
      const originalX = pane.x;
      const originalY = pane.y;

      panes.setPanePosition(pane.id, 300, 300);

      const unchanged = panes.panes.value.find((p) => p.id === pane.id);
      expect(unchanged?.x).toBe(originalX);
      expect(unchanged?.y).toBe(originalY);
    });
  });

  describe("initial size", () => {
    it("uses the width and height the caller asked for", () => {
      const panes = createPanes();

      const pane = panes.openPane({
        placement: "floating",
        title: "Atlas",
        component: componentReturning("Atlas"),
        size: { width: 760, height: 620 },
      });

      expect(pane.width).toBe(760);
      expect(pane.height).toBe(620);
    });

    it("falls back to the defaults when no size is given", () => {
      const panes = createPanes();

      const pane = panes.openPane({
        placement: "floating",
        title: "Notes",
        component: componentReturning("Notes"),
      });

      expect(pane.width).toBe(480);
      expect(pane.height).toBe(320);
    });

    it("keeps the user's resized size when a pane is reopened by id", () => {
      const panes = createPanes();
      panes.openPane({
        id: "atlas",
        placement: "floating",
        title: "Atlas",
        component: componentReturning("Atlas"),
        size: { width: 760, height: 620 },
      });
      panes.resizePane("atlas", 100, 100, 1);

      const reopened = panes.openPane({
        id: "atlas",
        placement: "floating",
        title: "Atlas again",
        component: componentReturning("Atlas again"),
        size: { width: 760, height: 620 },
      });

      expect(reopened.width).toBe(860);
      expect(reopened.height).toBe(720);
    });
  });

  describe("resizePane", () => {
    it("resizes a side pane's width only, ignoring height deltas", () => {
      const panes = createPanes();
      const pane = panes.openPane({
        placement: "side",
        title: "Side",
        component: componentReturning("Side"),
      });
      const originalHeight = pane.height;

      panes.resizePane(pane.id, 50, 60, 1);

      const resized = panes.panes.value.find((p) => p.id === pane.id);
      expect(resized?.width).toBe(pane.width + 50);
      expect(resized?.height).toBe(originalHeight);
    });

    it("clamps a side pane's width to a 320px minimum", () => {
      const panes = createPanes();
      const pane = panes.openPane({
        placement: "side",
        title: "Side",
        component: componentReturning("Side"),
      });

      panes.resizePane(pane.id, -10000, 0, 1);

      const resized = panes.panes.value.find((p) => p.id === pane.id);
      expect(resized?.width).toBe(320);
    });

    it("resizes both width and height for a floating pane", () => {
      const panes = createPanes();
      const pane = panes.openPane({
        placement: "floating",
        title: "Notes",
        component: componentReturning("Notes"),
      });

      panes.resizePane(pane.id, 50, 60, 1);

      const resized = panes.panes.value.find((p) => p.id === pane.id);
      expect(resized?.width).toBe(pane.width + 50);
      expect(resized?.height).toBe(pane.height + 60);
    });

    it("clamps a floating pane's width to 280px and height to 180px minimums", () => {
      const panes = createPanes();
      const pane = panes.openPane({
        placement: "floating",
        title: "Notes",
        component: componentReturning("Notes"),
      });

      panes.resizePane(pane.id, -10000, -10000, 1);

      const resized = panes.panes.value.find((p) => p.id === pane.id);
      expect(resized?.width).toBe(280);
      expect(resized?.height).toBe(180);
    });

    it("does not resize a fullscreen pane", () => {
      const panes = createPanes();
      const pane = panes.openPane({
        placement: "fullscreen",
        title: "Full",
        component: componentReturning("Full"),
      });

      panes.resizePane(pane.id, 50, 60, 1);

      const resized = panes.panes.value.find((p) => p.id === pane.id);
      expect(resized?.width).toBe(pane.width);
      expect(resized?.height).toBe(pane.height);
    });

    it("does nothing for an unknown pane id", () => {
      const panes = createPanes();
      panes.openPane({
        placement: "floating",
        title: "Notes",
        component: componentReturning("Notes"),
      });
      const before = panes.panes.value;

      panes.resizePane("does-not-exist", 50, 60, 1);

      expect(panes.panes.value).toEqual(before);
    });
  });

  describe("closeFullscreenPanes", () => {
    it("closes a fullscreen pane on desktop", () => {
      const panes = createPanes();
      panes.openPane({
        placement: "fullscreen",
        title: "Full",
        component: componentReturning("Full"),
      });

      panes.closeFullscreenPanes();

      expect(panes.panes.value).toHaveLength(0);
      expect(panes.selectedPaneId.value).toBeNull();
    });

    it("leaves floating panes open on desktop", () => {
      const panes = createPanes();
      const floating = panes.openPane({
        placement: "floating",
        title: "Notes",
        component: componentReturning("Notes"),
      });

      panes.closeFullscreenPanes();

      expect(panes.panes.value).toHaveLength(1);
      expect(panes.panes.value[0]?.id).toBe(floating.id);
      expect(panes.selectedPaneId.value).toBe(floating.id);
    });

    it("closes every pane on mobile, where all panes display fullscreen", () => {
      const isMobile = signal(true);
      const panes = createPanes(isMobile);
      panes.openPane({
        placement: "floating",
        title: "Notes",
        component: componentReturning("Notes"),
      });

      panes.closeFullscreenPanes();

      expect(panes.panes.value).toHaveLength(0);
    });

    it("does not write when nothing is filling the screen", () => {
      const panes = createPanes();
      panes.openPane({
        placement: "floating",
        title: "Notes",
        component: componentReturning("Notes"),
      });
      const before = panes.panes.value;

      panes.closeFullscreenPanes();

      // No fullscreen pane to close, so the signal is left untouched (same
      // reference) — navigation must not thrash panes state on every change.
      expect(panes.panes.value).toBe(before);
    });
  });

  describe("header visibility", () => {
    it("defaults showHeader to true if omitted", () => {
      const panes = createPanes();

      const pane = panes.openPane({
        placement: "fullscreen",
        title: "Today",
        component: componentReturning("Today"),
      });

      expect(pane.showHeader).toBe(true);
      expect(panes.panes.value[0]?.showHeader).toBe(true);
    });

    it("successfully sets showHeader", () => {
      const panes = createPanes();

      const pane = panes.openPane({
        placement: "fullscreen",
        title: "Today",
        component: componentReturning("Today"),
        showHeader: false,
      });

      expect(pane.showHeader).toBe(false);
      expect(panes.panes.value[0]?.showHeader).toBe(false);
    });
  });
});
