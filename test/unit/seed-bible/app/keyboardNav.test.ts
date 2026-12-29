// @vitest-environment jsdom
import { handleGridKeyNav } from "@packages/seed-bible/seed-bible/app/keyboardNav";

describe("handleGridKeyNav", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockReturnValue(
      document.body
    );
  });

  afterEach(() => {
    container.remove();
    vi.restoreAllMocks();
  });

  /** Lays the items out at the given boxes: [left, top, width]. */
  function layout(boxes: Record<string, [number, number, number]>) {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        const [left, top, width] = boxes[this.id] ?? [0, 0, 0];
        return {
          left,
          top,
          right: left + width,
          bottom: top + 30,
          width,
          height: 30,
        } as DOMRect;
      }
    );
    for (const id of Object.keys(boxes)) {
      const button = document.createElement("button");
      button.id = id;
      container.appendChild(button);
    }
  }

  const press = (key: string) => {
    const event = new KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
    });
    const moved = handleGridKeyNav(event, container, {
      itemSelector: "button",
    });
    return moved;
  };

  it("goes Down from any chapter onto a full-width heading below it, and Up back to it", () => {
    // Chapters 1-5 in a row at 100px each, then a heading as wide as the row,
    // then more chapters under it.
    layout({
      c1: [0, 0, 100],
      c2: [100, 0, 100],
      c5: [400, 0, 100],
      heading: [0, 40, 500],
      d1: [0, 80, 100],
      d5: [400, 80, 100],
    });

    for (const from of ["c1", "c2", "c5"]) {
      document.getElementById(from)!.focus();
      expect(press("ArrowDown")).toBe(true);
      expect(document.activeElement?.id).toBe("heading");
    }

    document.getElementById("d5")!.focus();
    expect(press("ArrowUp")).toBe(true);
    expect(document.activeElement?.id).toBe("heading");
  });

  it("still moves between same-sized cells by column", () => {
    layout({
      a: [0, 0, 100],
      b: [100, 0, 100],
      c: [0, 40, 100],
      d: [100, 40, 100],
    });
    document.getElementById("b")!.focus();

    press("ArrowDown");

    expect(document.activeElement?.id).toBe("d");
  });
});
