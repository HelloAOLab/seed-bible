import { render } from "preact";
import { act } from "preact/test-utils";
import {
  onPaneFocusIn,
  onPaneKeyDown,
} from "@packages/seed-bible/seed-bible/components/ReadingPlansPane/ReadingPlansPane";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});

describe("arrow keys in the Reading plans pane", () => {
  let root: HTMLElement;
  const rects: Record<string, [number, number]> = {
    a: [0, 0],
    b: [120, 0],
    c: [0, 60],
    d: [120, 60],
  };

  beforeEach(() => {
    // jsdom calls every scripted focus a click; a browser calls Tab keyboard.
    const matches = Element.prototype.matches;
    vi.spyOn(Element.prototype, "matches").mockImplementation(function (
      this: Element,
      selector: string
    ) {
      return selector === ":focus-visible"
        ? true
        : matches.call(this, selector);
    });
    root = document.createElement("div");
    document.body.appendChild(root);
    act(() => {
      render(
        <div id="pane" onKeyDown={onPaneKeyDown}>
          <button id="a">A</button>
          <button id="b">B</button>
          <button id="c">C</button>
          <button id="d" disabled>
            D
          </button>
          <button id="e">E</button>
          <input id="field" />
          <div role="listbox">
            <button id="opt">Option</button>
          </div>
        </div>,
        root
      );
    });
    for (const [id, [left, top]] of Object.entries(rects)) {
      const el = root.querySelector<HTMLElement>(`#${id}`)!;
      el.getBoundingClientRect = () =>
        ({
          left,
          top,
          right: left + 100,
          bottom: top + 40,
          width: 100,
          height: 40,
        }) as DOMRect;
    }
    root.querySelector<HTMLElement>("#e")!.getBoundingClientRect = () =>
      ({
        left: 120,
        top: 60,
        right: 220,
        bottom: 100,
        width: 100,
        height: 40,
      }) as DOMRect;
    root.querySelector<HTMLElement>("#opt")!.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 500,
        right: 100,
        bottom: 540,
        width: 100,
        height: 40,
      }) as DOMRect;
    root
      .querySelector("#pane")!
      .addEventListener("focusin", onPaneFocusIn as EventListener);
    // jsdom has no layout, so nothing counts as visible without this.
    for (const el of root.querySelectorAll<HTMLElement>("button")) {
      Object.defineProperty(el, "offsetParent", { get: () => root });
    }
  });
  afterEach(() => {
    act(() => {
      render(null, root);
    });
    root.remove();
    vi.restoreAllMocks();
  });

  const press = (id: string, key: string, init: KeyboardEventInit = {}) => {
    const el = root.querySelector<HTMLElement>(`#${id}`)!;
    el.focus();
    const event = new KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
      ...init,
    });
    el.dispatchEvent(event);
    return event;
  };

  it("moves to the nearest button in the direction pressed", () => {
    press("a", "ArrowRight");
    expect(document.activeElement?.id).toBe("b");
    press("b", "ArrowDown");
    expect(document.activeElement?.id).toBe("e");
    press("e", "ArrowLeft");
    expect(document.activeElement?.id).toBe("c");
    press("c", "ArrowUp");
    expect(document.activeElement?.id).toBe("a");
  });

  it("claims the key at an edge without moving", () => {
    const event = press("a", "ArrowUp");
    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement?.id).toBe("a");
  });

  it("leaves text fields and menus their own arrow keys", () => {
    expect(press("field", "ArrowLeft").defaultPrevented).toBe(false);
    expect(press("opt", "ArrowDown").defaultPrevented).toBe(false);
  });

  it("leaves Shift+Arrow and browser shortcuts alone", () => {
    expect(press("a", "ArrowRight", { shiftKey: true }).defaultPrevented).toBe(
      false
    );
    expect(press("a", "ArrowLeft", { metaKey: true }).defaultPrevented).toBe(
      false
    );
    expect(document.activeElement?.id).toBe("a");
  });

  it("leaves the arrows to the reader after a mouse click, even once the browser reports keyboard focus", () => {
    // The setup's stand-in must go first, or the "real" one saved below is it.
    vi.restoreAllMocks();
    const matches = Element.prototype.matches;
    const spy = vi
      .spyOn(Element.prototype, "matches")
      .mockImplementation(function (this: Element, selector: string) {
        return selector === ":focus-visible"
          ? false
          : matches.call(this, selector);
      });
    root.querySelector<HTMLElement>("#a")!.focus();
    spy.mockImplementation(function (this: Element, selector: string) {
      return selector === ":focus-visible"
        ? true
        : matches.call(this, selector);
    });
    expect(press("a", "ArrowRight").defaultPrevented).toBe(false);
    expect(document.activeElement?.id).toBe("a");
    vi.restoreAllMocks();
  });

  describe("a note longer than the pane", () => {
    const rect = (top: number, bottom: number) =>
      ({
        top,
        bottom,
        left: 0,
        right: 100,
        width: 100,
        height: bottom - top,
      }) as DOMRect;

    /** `root` as the scrolling pane, `scrollTop` into 1000px of content. */
    const scrollPane = (scrollTop: number) => {
      root.style.overflowY = "auto";
      Object.defineProperty(root, "scrollHeight", {
        value: 1000,
        configurable: true,
      });
      Object.defineProperty(root, "clientHeight", {
        value: 400,
        configurable: true,
      });
      root.scrollTop = scrollTop;
      Object.defineProperty(root, "scrollTop", {
        value: scrollTop,
        configurable: true,
      });
      root.getBoundingClientRect = () => rect(0, 400);
    };
    const place = (id: string, top: number, bottom: number) => {
      root.querySelector<HTMLElement>(`#${id}`)!.getBoundingClientRect = () =>
        rect(top, bottom);
    };

    it("lets Down scroll while no other button is on screen below", () => {
      scrollPane(0);
      place("a", 100, 140);
      place("b", 900, 940);
      place("c", 950, 990);
      place("e", 1000, 1040);
      const event = press("a", "ArrowDown");
      expect(event.defaultPrevented).toBe(false);
      expect(document.activeElement?.id).toBe("a");
    });

    it("moves to the next button once it is on screen", () => {
      scrollPane(0);
      place("a", 100, 140);
      place("b", 300, 340);
      place("c", 320, 360);
      place("e", 350, 390);
      press("a", "ArrowDown");
      expect(document.activeElement?.id).not.toBe("a");
    });

    it("moves on once the end of the pane has been reached", () => {
      scrollPane(600);
      place("a", 100, 140);
      place("b", 900, 940);
      place("c", 950, 990);
      place("e", 1000, 1040);
      expect(press("a", "ArrowDown").defaultPrevented).toBe(true);
    });

    it("lets Up scroll back while no other button is on screen above", () => {
      scrollPane(500);
      place("a", 300, 340);
      place("b", -900, -860);
      place("c", -800, -760);
      place("e", -700, -660);
      expect(press("a", "ArrowUp").defaultPrevented).toBe(false);
    });
  });
});
