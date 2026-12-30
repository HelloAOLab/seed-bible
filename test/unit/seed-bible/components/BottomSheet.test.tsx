import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { MaterialIcon } from "@packages/seed-bible/seed-bible/components/icons";
import {
  BottomSheet,
  type BottomSheetProps,
} from "@packages/seed-bible/seed-bible/components/BottomSheet/BottomSheet";

const direction = vi.hoisted(() => ({ rtl: false }));

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nContext", async () => {
  const { mockI18nContext } = await import("../testUtils/mockI18n");
  return mockI18nContext({
    get isRtl() {
      return direction.rtl;
    },
  });
});

describe("BottomSheet", () => {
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
    direction.rtl = false;
  });

  const sheet = () =>
    document.querySelector<HTMLElement>(".sb-bottom-sheet") ?? null;
  const backdrop = () =>
    document.querySelector<HTMLElement>(".sb-bottom-sheet-backdrop");
  const handle = () =>
    document.querySelector<HTMLElement>(".sb-bottom-sheet-handle-area")!;
  const closeButton = () =>
    document.querySelector<HTMLButtonElement>(".sb-bottom-sheet-close");

  /**
   * Renders a sheet that unmounts itself when closed, the way every caller
   * uses it, so "closed" can be checked by the sheet leaving the page.
   */
  function renderSheet(props: Partial<BottomSheetProps> = {}) {
    const open = signal(true);
    const onClose = vi.fn(() => {
      open.value = false;
    });
    function Host() {
      return open.value ? (
        <BottomSheet label="Reading settings" onClose={onClose} {...props}>
          {props.children ?? (
            <>
              <p className="content">Font size</p>
              <button type="button" className="first-action">
                Bigger
              </button>
            </>
          )}
        </BottomSheet>
      ) : null;
    }
    act(() => {
      render(<Host />, container);
    });
    return { onClose, open };
  }

  function pointer(
    target: HTMLElement,
    type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel",
    clientY: number,
    init: PointerEventInit = {}
  ) {
    act(() => {
      target.dispatchEvent(
        new window.PointerEvent(type, {
          pointerId: 1,
          clientY,
          bubbles: true,
          cancelable: true,
          ...init,
        })
      );
    });
  }

  function drag(
    target: HTMLElement,
    fromY: number,
    toY: number,
    init?: PointerEventInit
  ) {
    pointer(target, "pointerdown", fromY, init);
    pointer(target, "pointermove", toY, init);
    pointer(target, "pointerup", toY, init);
  }

  function pressKey(target: EventTarget, key: string, shiftKey = false) {
    const event = new KeyboardEvent("keydown", {
      key,
      shiftKey,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      target.dispatchEvent(event);
    });
    return event;
  }

  describe("opening", () => {
    it("shows its title and content as a labelled modal dialog over the page", () => {
      renderSheet({ title: "Theme & text", titleIcon: "auto_stories" });

      const dialog = sheet();
      expect(dialog).not.toBeNull();
      expect(dialog!.getAttribute("role")).toBe("dialog");
      expect(dialog!.getAttribute("aria-modal")).toBe("true");
      expect(dialog!.getAttribute("aria-label")).toBe("Reading settings");
      expect(
        dialog!.querySelector(".sb-bottom-sheet-title")?.textContent
      ).toContain("Theme & text");
      expect(dialog!.querySelector(".content")?.textContent).toBe("Font size");
      expect(backdrop()).not.toBeNull();
    });

    it("renders into <body> so no parent stacking context can cover it", () => {
      renderSheet();
      expect(container.querySelector(".sb-bottom-sheet")).toBeNull();
      expect(sheet()?.parentElement).toBe(document.body);
    });

    it("keeps right-to-left languages right-to-left outside the app root", () => {
      direction.rtl = true;
      renderSheet();
      expect(sheet()!.getAttribute("dir")).toBe("rtl");
    });

    it("lays out left-to-right otherwise", () => {
      renderSheet();
      expect(sheet()!.getAttribute("dir")).toBe("ltr");
    });

    it("stays in place when portal is off", () => {
      renderSheet({ portal: false });
      expect(container.querySelector(".sb-bottom-sheet")).not.toBeNull();
    });

    it("puts the footer after the scrolling body", () => {
      renderSheet({ footer: <button className="footer-action">Share</button> });
      const body = sheet()!.querySelector(".sb-bottom-sheet-body")!;
      expect(body.querySelector(".content")).not.toBeNull();
      expect(body.querySelector(".footer-action")).toBeNull();
      expect(sheet()!.querySelector(".footer-action")).not.toBeNull();
    });
    it("rises once, when it opens", () => {
      renderSheet();
      expect(sheet()!.classList).toContain("sb-bottom-sheet-rising");

      act(() => {
        sheet()!.dispatchEvent(new Event("animationend", { bubbles: true }));
      });
      expect(sheet()!.classList).not.toContain("sb-bottom-sheet-rising");
    });

    it("doesn't rise again after a tap or drag lets go", () => {
      renderSheet();
      expect(sheet()!.classList).toContain("sb-bottom-sheet-rising");
      // A drag before the rise has finished stops it, so the sheet follows the
      // finger; letting go mustn't restart it from below the screen.
      drag(handle(), 500, 520);
      expect(sheet()!.classList).not.toContain("sb-bottom-sheet-rising");
    });

    it("keeps rising when something inside it finishes animating", () => {
      renderSheet();
      act(() => {
        document
          .querySelector(".content")!
          .dispatchEvent(new Event("animationend", { bubbles: true }));
      });
      expect(sheet()!.classList).toContain("sb-bottom-sheet-rising");
    });
  });

  describe("closing", () => {
    it("closes when the backdrop is tapped", () => {
      const { onClose } = renderSheet();
      act(() => {
        backdrop()!.dispatchEvent(
          new MouseEvent("mousedown", { bubbles: true })
        );
        backdrop()!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(sheet()).toBeNull();
    });

    it("stays open when a press inside the sheet is released over the backdrop", () => {
      const { onClose } = renderSheet();
      act(() => {
        sheet()!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        backdrop()!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      expect(onClose).not.toHaveBeenCalled();
      expect(sheet()).not.toBeNull();
    });

    it("stays open when its content is tapped", () => {
      const { onClose } = renderSheet();
      act(() => {
        document.querySelector<HTMLElement>(".first-action")!.click();
      });
      expect(onClose).not.toHaveBeenCalled();
    });

    it("closes from the ✕ button", () => {
      const { onClose } = renderSheet({ title: "Participants" });
      expect(closeButton()!.getAttribute("aria-label")).toBe("Close");
      act(() => {
        closeButton()!.click();
      });
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(sheet()).toBeNull();
    });

    it("lets the ✕ button do something else, such as going back", () => {
      const onBack = vi.fn();
      const { onClose } = renderSheet({
        onCloseButton: onBack,
        closeLabel: "Back",
        // An element, so the caller decides it points the other way in
        // right-to-left languages.
        closeIcon: (
          <MaterialIcon className="rtl-mirror">arrow_back</MaterialIcon>
        ),
      });
      expect(closeButton()!.getAttribute("aria-label")).toBe("Back");
      // Drawn like the ✕ it replaces.
      expect(closeButton()!.classList).toContain("sb-icon-button-tinted");
      expect(closeButton()!.querySelector(".rtl-mirror")?.textContent).toBe(
        "arrow_back"
      );
      act(() => {
        closeButton()!.click();
      });
      expect(onBack).toHaveBeenCalledTimes(1);
      expect(onClose).not.toHaveBeenCalled();
    });

    it("keeps keyboard focus on the corner button when Back turns it into ✕", () => {
      const inColors = signal(true);
      function Host() {
        return (
          <BottomSheet
            label="Verse actions"
            onClose={() => {}}
            backdrop={false}
            closeIcon={inColors.value ? "arrow_back" : "close"}
            closeLabel={inColors.value ? "Back" : "Close"}
            onCloseButton={() => {
              inColors.value = false;
            }}
          >
            <p>Colors</p>
          </BottomSheet>
        );
      }
      act(() => {
        render(<Host />, container);
      });
      closeButton()!.focus();
      act(() => {
        closeButton()!.click();
      });
      expect(closeButton()!.getAttribute("aria-label")).toBe("Close");
      expect(document.activeElement).toBe(closeButton());
    });

    it("has no ✕ button when asked not to", () => {
      renderSheet({ showClose: false, title: "Participants" });
      expect(closeButton()).toBeNull();
    });

    it("closes on Escape", () => {
      const { onClose } = renderSheet();
      const event = pressKey(
        document.querySelector<HTMLElement>(".first-action")!,
        "Escape"
      );
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(event.defaultPrevented).toBe(true);
      expect(sheet()).toBeNull();
    });

    it.each([
      ["with a backdrop", true],
      ["without a backdrop", false],
    ])(
      "lets Escape do something else, such as going back (%s)",
      (_, backdrop) => {
        const onBack = vi.fn();
        const { onClose } = renderSheet({ backdrop, onEscape: onBack });
        pressKey(
          document.querySelector<HTMLElement>(".first-action")!,
          "Escape"
        );
        expect(onBack).toHaveBeenCalledTimes(1);
        expect(onClose).not.toHaveBeenCalled();
        expect(sheet()).not.toBeNull();
      }
    );

    it("leaves Escape to a control inside it that already handled it", () => {
      const { onClose } = renderSheet({
        children: (
          <input
            className="search"
            onKeyDown={(event) => {
              if (event.key === "Escape") event.preventDefault();
            }}
          />
        ),
      });
      pressKey(document.querySelector(".search")!, "Escape");
      expect(onClose).not.toHaveBeenCalled();
    });

    it("leaves Escape alone when focus is in something stacked above it", () => {
      const { onClose } = renderSheet();
      const otherDialog = document.createElement("input");
      document.body.appendChild(otherDialog);
      try {
        pressKey(otherDialog, "Escape");
        expect(onClose).not.toHaveBeenCalled();
      } finally {
        otherDialog.remove();
      }
    });

    it("can't be closed at all while it isn't dismissible", () => {
      const panelEscape = vi.fn();
      document.addEventListener("keydown", panelEscape);
      const { onClose } = renderSheet({ title: "Saving", dismissible: false });

      expect(closeButton()!.disabled).toBe(true);
      pressKey(document.querySelector(".first-action")!, "Escape");
      act(() => {
        backdrop()!.dispatchEvent(
          new MouseEvent("mousedown", { bubbles: true })
        );
        backdrop()!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      drag(handle(), 500, 600);
      document.removeEventListener("keydown", panelEscape);

      expect(onClose).not.toHaveBeenCalled();
      // It springs back rather than staying pulled down.
      expect(sheet()!.style.transform).toBe("");
      // Nor does Escape fall through to what's behind it.
      expect(panelEscape).not.toHaveBeenCalled();
    });
  });

  // The stylesheet sets the exit duration only when motion isn't reduced, and
  // tests don't load it, so these set it on the sheet the way it would arrive.
  describe("sliding out", () => {
    const withExit = { style: { "--sb-bottom-sheet-exit-duration": "200ms" } };

    afterEach(() => {
      vi.useRealTimers();
    });

    function finishSlide(
      target: HTMLElement = sheet()!,
      property = "transform"
    ) {
      const event = new Event("transitionend", { bubbles: true });
      Object.defineProperty(event, "propertyName", { value: property });
      act(() => {
        target.dispatchEvent(event);
      });
    }

    function expectSlidingOut() {
      expect(sheet()!.classList).toContain("sb-bottom-sheet-closing");
      expect(sheet()!.style.transform).toBe("translateY(100%)");
    }

    it("slides off the bottom before closing from the ✕ button", () => {
      const { onClose } = renderSheet({ title: "Participants", ...withExit });
      act(() => {
        closeButton()!.click();
      });

      expectSlidingOut();
      expect(backdrop()!.classList).toContain(
        "sb-bottom-sheet-backdrop-closing"
      );
      expect(onClose).not.toHaveBeenCalled();

      finishSlide();
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(sheet()).toBeNull();
    });

    it("slides out on Escape and from the backdrop too", () => {
      const escaped = renderSheet(withExit);
      pressKey(document.querySelector(".first-action")!, "Escape");
      expectSlidingOut();
      finishSlide();
      expect(escaped.onClose).toHaveBeenCalledTimes(1);

      const tapped = renderSheet(withExit);
      act(() => {
        backdrop()!.dispatchEvent(
          new MouseEvent("mousedown", { bubbles: true })
        );
        backdrop()!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      expectSlidingOut();
      finishSlide();
      expect(tapped.onClose).toHaveBeenCalledTimes(1);
    });

    it("carries on from where a dismiss drag let go instead of snapping back", () => {
      const { onClose } = renderSheet(withExit);
      drag(handle(), 500, 600);

      expectSlidingOut();
      // No longer following the finger, so the slide-out transition applies.
      expect(sheet()!.classList).not.toContain("sb-bottom-sheet-dragging");
      expect(onClose).not.toHaveBeenCalled();

      finishSlide();
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("waits for its own slide, not a transition inside it", () => {
      const { onClose } = renderSheet(withExit);
      act(() => {
        closeButton()!.click();
      });

      finishSlide(document.querySelector<HTMLElement>(".content")!);
      finishSlide(sheet()!, "opacity");
      expect(onClose).not.toHaveBeenCalled();
    });

    it("closes anyway if the slide never reports finishing", () => {
      vi.useFakeTimers();
      const { onClose } = renderSheet(withExit);
      act(() => {
        closeButton()!.click();
      });

      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(onClose).not.toHaveBeenCalled();
      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(sheet()).toBeNull();
    });

    it("closes once, however often it's asked while sliding out", () => {
      vi.useFakeTimers();
      const { onClose } = renderSheet(withExit);
      act(() => {
        closeButton()!.click();
      });
      pressKey(document.querySelector(".first-action")!, "Escape");
      drag(handle(), 500, 600);

      finishSlide();
      act(() => {
        vi.runAllTimers();
      });
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("doesn't close later if the caller removes it mid-slide", () => {
      vi.useFakeTimers();
      const { onClose, open } = renderSheet(withExit);
      act(() => {
        closeButton()!.click();
      });
      act(() => {
        open.value = false;
      });
      act(() => {
        vi.runAllTimers();
      });
      expect(onClose).not.toHaveBeenCalled();
    });

    it("slides back up if the caller keeps it open", () => {
      const onClose = vi.fn();
      act(() => {
        render(
          <BottomSheet label="Reading settings" onClose={onClose} {...withExit}>
            <p className="content">Font size</p>
          </BottomSheet>,
          container
        );
      });
      act(() => {
        closeButton()!.click();
      });
      finishSlide();

      expect(onClose).toHaveBeenCalledTimes(1);
      expect(sheet()!.classList).not.toContain("sb-bottom-sheet-closing");
      expect(sheet()!.style.transform).toBe("");
    });

    it("tells the caller when the slide starts, before it closes", () => {
      const onCloseStart = vi.fn();
      const { onClose } = renderSheet({ onCloseStart, ...withExit });
      act(() => {
        closeButton()!.click();
      });

      expect(onCloseStart).toHaveBeenCalledTimes(1);
      expect(onClose).not.toHaveBeenCalled();
      finishSlide();
      expect(onCloseStart).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("can still be closed after a close that threw", () => {
      vi.useFakeTimers();
      const onClose = vi
        .fn()
        .mockImplementationOnce(() => {
          throw new Error("dismiss failed");
        })
        .mockImplementation(() => {});
      act(() => {
        render(
          <BottomSheet label="Reading settings" onClose={onClose} {...withExit}>
            <p className="content">Font size</p>
          </BottomSheet>,
          container
        );
      });
      act(() => {
        closeButton()!.click();
      });
      expect(() =>
        act(() => {
          vi.advanceTimersByTime(300);
        })
      ).toThrow("dismiss failed");

      expect(sheet()!.classList).not.toContain("sb-bottom-sheet-closing");
      act(() => {
        closeButton()!.click();
      });
      expectSlidingOut();
      finishSlide();
      expect(onClose).toHaveBeenCalledTimes(2);
    });

    it("runs a ✕ override at once, with no slide", () => {
      const onBack = vi.fn();
      const { onClose } = renderSheet({ onCloseButton: onBack, ...withExit });
      act(() => {
        closeButton()!.click();
      });

      expect(onBack).toHaveBeenCalledTimes(1);
      expect(sheet()!.classList).not.toContain("sb-bottom-sheet-closing");
      expect(onClose).not.toHaveBeenCalled();
    });

    it("closes at once when the stylesheet sets no slide-out", () => {
      const { onClose } = renderSheet({
        style: { "--sb-bottom-sheet-exit-duration": "0s" },
      });
      act(() => {
        closeButton()!.click();
      });
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(sheet()).toBeNull();
    });
  });

  describe("focus", () => {
    it("moves focus into the sheet and hands it back to the opener on close", () => {
      const opener = document.createElement("button");
      document.body.appendChild(opener);
      opener.focus();
      try {
        const { open } = renderSheet();
        expect(sheet()!.contains(document.activeElement)).toBe(true);

        act(() => {
          open.value = false;
        });
        expect(document.activeElement).toBe(opener);
      } finally {
        opener.remove();
      }
    });

    it("keeps Tab inside the sheet", () => {
      renderSheet({ title: "Settings" });
      const close = closeButton()!;
      const last = document.querySelector<HTMLElement>(".first-action")!;

      last.focus();
      const forward = pressKey(last, "Tab");
      expect(forward.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(close);

      const backward = pressKey(close, "Tab", true);
      expect(backward.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(last);
    });
  });

  describe("without a backdrop", () => {
    it("is a non-modal dialog that leaves the page usable and focus where it was", () => {
      const reader = document.createElement("button");
      document.body.appendChild(reader);
      reader.focus();
      try {
        renderSheet({ backdrop: false });
        expect(backdrop()).toBeNull();
        expect(sheet()!.getAttribute("role")).toBe("dialog");
        expect(sheet()!.hasAttribute("aria-modal")).toBe(false);
        expect(document.activeElement).toBe(reader);

        // Escape pressed on the page is the page's business...
        pressKey(reader, "Escape");
        expect(sheet()).not.toBeNull();
      } finally {
        reader.remove();
      }
    });

    it.each([
      ["a text field", <input className="field" />],
      ["a text area", <textarea className="field" />],
      ["an editable area", <div className="field" contentEditable />],
    ])("leaves Escape in %s to the field", (_, field) => {
      const { onClose } = renderSheet({ backdrop: false, children: field });
      pressKey(document.querySelector<HTMLElement>(".field")!, "Escape");
      expect(onClose).not.toHaveBeenCalled();
      expect(sheet()).not.toBeNull();
    });

    it("still closes on Escape from a checkbox", () => {
      const { onClose } = renderSheet({
        backdrop: false,
        children: <input type="checkbox" className="field" />,
      });
      pressKey(document.querySelector<HTMLElement>(".field")!, "Escape");
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("still closes on Escape from inside the sheet", () => {
      const { onClose } = renderSheet({ backdrop: false });
      pressKey(document.querySelector(".first-action")!, "Escape");
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  describe("dragging the handle", () => {
    it("closes when dragged down far enough", () => {
      const { onClose } = renderSheet();
      drag(handle(), 500, 600);
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(sheet()).toBeNull();
    });

    it("follows the finger down, then springs back when let go too early", () => {
      const { onClose } = renderSheet();
      pointer(handle(), "pointerdown", 500);
      pointer(handle(), "pointermove", 530);
      expect(sheet()!.style.transform).toBe("translateY(30px)");
      expect(sheet()!.className).toContain("sb-bottom-sheet-dragging");

      pointer(handle(), "pointerup", 530);
      expect(onClose).not.toHaveBeenCalled();
      expect(sheet()!.style.transform).toBe("");
      expect(sheet()!.className).not.toContain("sb-bottom-sheet-dragging");
    });

    it("doesn't move up past where it rests", () => {
      renderSheet();
      pointer(handle(), "pointerdown", 500);
      pointer(handle(), "pointermove", 400);
      expect(sheet()!.style.transform).toBe("");
    });

    it("also drags from the title row", () => {
      const { onClose } = renderSheet({ title: "Participants" });
      drag(
        document.querySelector<HTMLElement>(".sb-bottom-sheet-title")!,
        500,
        600
      );
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("drags only from the top of the sheet when asked to", () => {
      const { onClose } = renderSheet({ dragSurface: "handle" });
      drag(document.querySelector<HTMLElement>(".content")!, 500, 600);
      expect(onClose).not.toHaveBeenCalled();
      expect(sheet()!.style.transform).toBe("");

      drag(handle(), 500, 600);
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("doesn't drag while dragging is turned off", () => {
      const { onClose } = renderSheet({ dragDisabled: true });
      drag(handle(), 500, 700);
      expect(onClose).not.toHaveBeenCalled();
    });

    it("springs back when the gesture is cancelled", () => {
      const { onClose } = renderSheet();
      pointer(handle(), "pointerdown", 500);
      pointer(handle(), "pointermove", 600);
      pointer(handle(), "pointercancel", 600);
      expect(onClose).not.toHaveBeenCalled();
      expect(sheet()!.style.transform).toBe("");
    });

    it("is hidden from assistive tech when there is nothing to expand", () => {
      renderSheet();
      expect(handle().getAttribute("aria-hidden")).toBe("true");
      expect(handle().hasAttribute("role")).toBe(false);
    });
  });

  describe("dragging the rest of the sheet", () => {
    const query = (selector: string) =>
      document.querySelector<HTMLElement>(selector)!;

    /** jsdom does no layout, so say how far the body has to scroll. */
    function makeBodyScroll(scrollTop: number) {
      const body = query(".sb-bottom-sheet-body");
      body.style.overflowY = "auto";
      Object.defineProperty(body, "scrollHeight", { value: 1000 });
      Object.defineProperty(body, "clientHeight", { value: 300 });
      body.scrollTop = scrollTop;
    }

    /** Whether the browser is kept from scrolling with this finger move. */
    function touchMoveBlocked(
      target: HTMLElement,
      x: number,
      y: number,
      otherFingers: { clientX: number; clientY: number }[] = []
    ) {
      const event = new Event("touchmove", { bubbles: true, cancelable: true });
      const finger = { clientX: x, clientY: y };
      Object.defineProperty(event, "touches", {
        value: [...otherFingers, finger],
      });
      Object.defineProperty(event, "targetTouches", { value: [finger] });
      act(() => {
        target.dispatchEvent(event);
      });
      return event.defaultPrevented;
    }

    function click(target: HTMLElement, detail = 1) {
      act(() => {
        target.dispatchEvent(
          new MouseEvent("click", { bubbles: true, cancelable: true, detail })
        );
      });
    }

    it("closes when its content is dragged down", () => {
      const { onClose } = renderSheet();
      drag(query(".content"), 500, 600);
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("drags from a button without pressing it", () => {
      const onPress = vi.fn();
      const { onClose } = renderSheet({
        children: <button className="action" onClick={onPress} />,
      });
      drag(query(".action"), 500, 530);
      click(query(".action"));
      expect(onPress).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();

      drag(query(".action"), 500, 600);
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("still presses a button that is tapped, or used after a drag", () => {
      const onPress = vi.fn();
      renderSheet({
        children: <button className="action" onClick={onPress} />,
      });
      drag(query(".action"), 500, 503);
      expect(sheet()!.style.transform).toBe("");
      click(query(".action"));
      expect(onPress).toHaveBeenCalledTimes(1);

      // Usually no click follows a drag, and the next one is a real one: from
      // the keyboard (no detail)...
      drag(query(".action"), 500, 530);
      click(query(".action"), 0);
      expect(onPress).toHaveBeenCalledTimes(2);

      // ...or from a new tap.
      drag(query(".action"), 500, 500);
      click(query(".action"));
      expect(onPress).toHaveBeenCalledTimes(3);
    });

    it("leaves a drag to things that have one of their own", () => {
      const { onClose } = renderSheet({
        children: (
          <>
            <input type="range" className="own" />
            <textarea className="own" />
            <div role="slider" className="own" />
            <div draggable className="own" />
            <div className="own custom" />
            <div onPointerDown={(event) => event.preventDefault()}>
              <span className="own" />
            </div>
          </>
        ),
        dragIgnoreSelector: ".custom",
      });
      const targets = document.querySelectorAll<HTMLElement>(".own");
      expect(targets).toHaveLength(6);
      for (const target of targets) drag(target, 500, 600);
      expect(onClose).not.toHaveBeenCalled();
    });

    it("leaves a drag to a handle that turns off the browser's own touch gestures", () => {
      const { onClose } = renderSheet({
        children: (
          <div className="reorder">
            <span className="grip" />
          </div>
        ),
      });
      // jsdom doesn't know `touch-action`.
      const original = window.getComputedStyle;
      const spy = vi
        .spyOn(window, "getComputedStyle")
        .mockImplementation((el, pseudo) => {
          const style = original.call(window, el, pseudo);
          Object.defineProperty(style, "touchAction", {
            configurable: true,
            value: el.classList.contains("reorder") ? "none" : "auto",
          });
          return style;
        });
      try {
        drag(query(".grip"), 500, 600);
        expect(onClose).not.toHaveBeenCalled();
      } finally {
        spy.mockRestore();
      }
    });

    it("lets content scroll until it reaches the top, then drags", () => {
      const { onClose } = renderSheet();
      makeBodyScroll(200);
      pointer(query(".content"), "pointerdown", 500);
      expect(touchMoveBlocked(query(".content"), 0, 510)).toBe(false);
      pointer(query(".content"), "pointermove", 600);
      pointer(query(".content"), "pointerup", 600);
      expect(onClose).not.toHaveBeenCalled();

      makeBodyScroll(0);
      pointer(query(".content"), "pointerdown", 500);
      // Swiping up is still a scroll...
      expect(touchMoveBlocked(query(".content"), 0, 490)).toBe(false);
      // ...but down has nowhere to scroll to.
      expect(touchMoveBlocked(query(".content"), 0, 510)).toBe(true);
      pointer(query(".content"), "pointermove", 600);
      pointer(query(".content"), "pointerup", 600);
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("leaves sideways swipes alone", () => {
      renderSheet();
      pointer(query(".content"), "pointerdown", 500);
      expect(touchMoveBlocked(query(".content"), 60, 520)).toBe(false);
      act(() => {
        query(".content").dispatchEvent(
          new window.PointerEvent("pointermove", {
            pointerId: 1,
            clientX: 60,
            clientY: 520,
            bubbles: true,
          })
        );
      });
      // The gesture was decided as sideways, so turning down later is too late.
      pointer(query(".content"), "pointermove", 600);
      expect(sheet()!.style.transform).toBe("");
    });

    it("still presses a button when the finger slips a little", () => {
      const onPress = vi.fn();
      renderSheet({
        children: <button className="action" onClick={onPress} />,
      });
      pointer(query(".action"), "pointerdown", 500);
      pointer(query(".action"), "pointermove", 512);
      expect(sheet()!.style.transform).toBe("");
      pointer(query(".action"), "pointerup", 512);
      click(query(".action"));
      expect(onPress).toHaveBeenCalledTimes(1);
    });

    it("leaves a tiny slip to the browser, so it still counts as a tap", () => {
      renderSheet();
      const button = query(".first-action");
      pointer(button, "pointerdown", 500);
      // Cancelling a move can cost the tap its click.
      expect(touchMoveBlocked(button, 0, 501)).toBe(false);
      expect(touchMoveBlocked(button, 0, 504)).toBe(false);
      // Past a slip it's a pull, which mustn't turn into a scroll.
      expect(touchMoveBlocked(button, 0, 506)).toBe(true);
    });

    it("lets a finger extend selected text downward", () => {
      const { onClose } = renderSheet();
      const content = query(".content");
      pointer(content, "pointerdown", 500);
      // A long press selects a word before the finger moves on.
      window.getSelection()!.selectAllChildren(content);
      try {
        expect(touchMoveBlocked(content, 0, 510)).toBe(false);
        pointer(content, "pointermove", 600);
        pointer(content, "pointerup", 600);
        expect(sheet()!.style.transform).toBe("");
        expect(onClose).not.toHaveBeenCalled();
      } finally {
        window.getSelection()!.removeAllRanges();
      }
    });

    it("follows the finger on it, not one resting on the page behind", () => {
      renderSheet({ backdrop: false });
      pointer(query(".content"), "pointerdown", 500);
      const elsewhere = { clientX: 0, clientY: 100 };
      expect(touchMoveBlocked(query(".content"), 0, 510, [elsewhere])).toBe(
        true
      );
    });

    it("takes down a held button's label when the drag starts", () => {
      vi.useFakeTimers();
      // A browser gives a touch to the element it started on, and tells that
      // element when something else takes it. jsdom has no pointer capture.
      const original = Object.getOwnPropertyDescriptor(
        Element.prototype,
        "setPointerCapture"
      );
      Element.prototype.setPointerCapture = () => {
        closeButton()!.dispatchEvent(
          new window.PointerEvent("lostpointercapture", { bubbles: true })
        );
      };
      try {
        renderSheet();
        const touch = (type: string, clientY: number) =>
          act(() => {
            closeButton()!.dispatchEvent(
              new window.PointerEvent(type, {
                pointerId: 1,
                pointerType: "touch",
                clientY,
                bubbles: true,
                cancelable: true,
              })
            );
          });
        touch("pointerdown", 500);
        act(() => void vi.advanceTimersByTime(600));
        expect(document.querySelector(".sb-tooltip")).not.toBeNull();

        touch("pointermove", 540);
        expect(sheet()!.style.transform).toBe("translateY(40px)");
        expect(document.querySelector(".sb-tooltip")).toBeNull();
      } finally {
        if (original) {
          Object.defineProperty(
            Element.prototype,
            "setPointerCapture",
            original
          );
        } else {
          Reflect.deleteProperty(Element.prototype, "setPointerCapture");
        }
        vi.useRealTimers();
      }
    });
  });

  describe("dragging with a mouse", () => {
    const mouse = { pointerType: "mouse", buttons: 1 };

    it("leaves the content's text to be selected", () => {
      const { onClose } = renderSheet();
      drag(document.querySelector<HTMLElement>(".content")!, 500, 600, mouse);
      expect(onClose).not.toHaveBeenCalled();
      expect(sheet()!.style.transform).toBe("");
    });

    it("closes from the title row", () => {
      const { onClose } = renderSheet({ title: "Theme & text" });
      const title = document.querySelector<HTMLElement>(
        ".sb-bottom-sheet-title"
      )!;
      drag(title, 500, 600, mouse);
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("stops once the button is let go outside the sheet", () => {
      renderSheet({ title: "Theme & text" });
      pointer(closeButton()!, "pointerdown", 500, mouse);
      pointer(closeButton()!, "pointermove", 560, { ...mouse, buttons: 0 });
      expect(sheet()!.style.transform).toBe("");
    });
  });

  describe("expanding", () => {
    function renderExpandable(canExpand = true) {
      const expanded = signal(false);
      const reveals: Array<number | null> = [];
      const result = renderSheet({
        get expansion() {
          return {
            expanded: expanded.value,
            onExpandedChange: (next: boolean) => {
              expanded.value = next;
            },
            canExpand,
            distance: 200,
            onDragReveal: (reveal: number | null) => {
              reveals.push(reveal);
            },
            expandLabel: "Show more",
            collapseLabel: "Show less",
          };
        },
      });
      return { ...result, expanded, reveals };
    }

    it("expands when the handle is dragged up past the snap distance", () => {
      const { expanded, reveals } = renderExpandable();
      pointer(handle(), "pointerdown", 500);
      pointer(handle(), "pointermove", 420);
      expect(reveals.at(-1)).toBe(80);
      pointer(handle(), "pointerup", 420);
      expect(expanded.value).toBe(true);
      expect(reveals.at(-1)).toBeNull();
    });

    it("stays collapsed when the drag up stops short", () => {
      const { expanded } = renderExpandable();
      drag(handle(), 500, 480);
      expect(expanded.value).toBe(false);
    });

    it("never reveals more than there is", () => {
      const { reveals } = renderExpandable();
      pointer(handle(), "pointerdown", 500);
      pointer(handle(), "pointermove", 0);
      expect(reveals.at(-1)).toBe(200);
    });

    it("collapses, then dismisses, in one continuous drag down", () => {
      const { expanded, onClose } = renderExpandable();
      act(() => {
        expanded.value = true;
      });
      pointer(handle(), "pointerdown", 300);
      pointer(handle(), "pointermove", 500);
      // The expanded content has closed; nothing has moved the sheet yet.
      expect(sheet()!.style.transform).toBe("");
      pointer(handle(), "pointermove", 580);
      expect(sheet()!.style.transform).toBe("translateY(80px)");
      pointer(handle(), "pointerup", 580);
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("toggles on a tap", () => {
      const { expanded } = renderExpandable();
      drag(handle(), 500, 502);
      expect(expanded.value).toBe(true);
      drag(handle(), 500, 500);
      expect(expanded.value).toBe(false);
    });

    it("expands from a swipe up on a button", () => {
      const { expanded } = renderExpandable();
      drag(document.querySelector<HTMLElement>(".first-action")!, 500, 420);
      expect(expanded.value).toBe(true);
    });

    it("opens on a tap on its content, but closes only from the handle", () => {
      const { expanded } = renderExpandable();
      const content = document.querySelector<HTMLElement>(".content")!;
      drag(document.querySelector<HTMLElement>(".first-action")!, 500, 500);
      expect(expanded.value).toBe(false);

      drag(content, 500, 500);
      expect(expanded.value).toBe(true);
      drag(content, 500, 500);
      expect(expanded.value).toBe(true);
      drag(handle(), 500, 500);
      expect(expanded.value).toBe(false);
    });

    it("opens on a mouse click on its content, but not on selecting a word", () => {
      const { expanded } = renderExpandable();
      const content = document.querySelector<HTMLElement>(".content")!;
      const mouse = { pointerType: "mouse", buttons: 1 };
      drag(content, 500, 510, mouse);
      expect(expanded.value).toBe(false);

      drag(content, 500, 500, mouse);
      expect(expanded.value).toBe(true);
    });

    it("ignores a tap when there is nothing to reveal", () => {
      const { expanded } = renderExpandable(false);
      drag(handle(), 500, 500);
      expect(expanded.value).toBe(false);
      expect(handle().tabIndex).toBe(-1);
    });

    it("restores the starting state when the gesture is cancelled", () => {
      const { expanded } = renderExpandable();
      pointer(handle(), "pointerdown", 500);
      pointer(handle(), "pointermove", 300);
      pointer(handle(), "pointercancel", 300);
      expect(expanded.value).toBe(false);
    });

    it("works from the keyboard, and Escape collapses before it closes", () => {
      const { expanded, onClose } = renderExpandable();
      expect(handle().getAttribute("role")).toBe("button");
      expect(handle().tabIndex).toBe(0);
      expect(handle().getAttribute("aria-expanded")).toBe("false");
      expect(handle().getAttribute("aria-label")).toBe("Show more");

      pressKey(handle(), "Enter");
      expect(expanded.value).toBe(true);
      expect(handle().getAttribute("aria-expanded")).toBe("true");
      expect(handle().getAttribute("aria-label")).toBe("Show less");

      pressKey(handle(), "Escape");
      expect(expanded.value).toBe(false);
      expect(onClose).not.toHaveBeenCalled();

      pressKey(handle(), "ArrowUp");
      expect(expanded.value).toBe(true);
      pressKey(handle(), "ArrowDown");
      expect(expanded.value).toBe(false);

      pressKey(handle(), "Escape");
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });
});
