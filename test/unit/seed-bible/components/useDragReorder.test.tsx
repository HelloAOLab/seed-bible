import { render } from "preact";
import { act } from "preact/test-utils";
import { useDragReorder } from "@packages/seed-bible/seed-bible/components/useDragReorder";

const ROW_HEIGHT = 40;

function Harness(props: {
  itemCount: number;
  ordered?: boolean;
  onReorder: (from: number, to: number) => void;
  onKeyboardMove?: (from: number, to: number, total: number) => void;
}) {
  const { getRowClassName, getHandleProps } = useDragReorder({
    itemCount: props.itemCount,
    onReorder: props.onReorder,
    onKeyboardMove: props.onKeyboardMove,
  });

  const List = props.ordered ? "ol" : "ul";
  return (
    <List>
      {Array.from({ length: props.itemCount }).map((_, index) => (
        <li key={index} className={"row" + getRowClassName(index)}>
          <button className="handle" {...getHandleProps(index)}>
            handle
          </button>
        </li>
      ))}
    </List>
  );
}

describe("useDragReorder", () => {
  let container: HTMLDivElement;
  let offsetHeightSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    // jsdom doesn't lay out real geometry, so stub every row's rendered
    // height to a fixed value the drag math can divide by.
    offsetHeightSpy = vi
      .spyOn(HTMLLIElement.prototype, "offsetHeight", "get")
      .mockReturnValue(ROW_HEIGHT);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    offsetHeightSpy.mockRestore();
  });

  function handle(index: number): HTMLButtonElement {
    return container.querySelectorAll<HTMLButtonElement>(".handle")[index]!;
  }

  function row(index: number): HTMLLIElement {
    return container.querySelectorAll<HTMLLIElement>("li")[index]!;
  }

  it("moves the item forward as the pointer crosses a row boundary", () => {
    const onReorder = vi.fn();
    act(() => {
      render(<Harness itemCount={4} onReorder={onReorder} />, container);
    });

    act(() => {
      handle(0).dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          pointerId: 1,
          clientY: 0,
        })
      );
      window.dispatchEvent(
        new PointerEvent("pointermove", { pointerId: 1, clientY: 45 })
      );
    });

    expect(onReorder).toHaveBeenCalledWith(0, 1);
  });

  it("moves the item backward when dragging upward", () => {
    const onReorder = vi.fn();
    act(() => {
      render(<Harness itemCount={4} onReorder={onReorder} />, container);
    });

    act(() => {
      handle(2).dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          pointerId: 1,
          clientY: 100,
        })
      );
      window.dispatchEvent(
        new PointerEvent("pointermove", { pointerId: 1, clientY: 55 })
      );
    });

    expect(onReorder).toHaveBeenCalledWith(2, 1);
  });

  it("clamps the target index to the start and end of the list", () => {
    const onReorder = vi.fn();
    act(() => {
      render(<Harness itemCount={3} onReorder={onReorder} />, container);
    });

    act(() => {
      handle(0).dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          pointerId: 1,
          clientY: 0,
        })
      );
      // Far past the end of a 3-item list.
      window.dispatchEvent(
        new PointerEvent("pointermove", { pointerId: 1, clientY: 1000 })
      );
    });

    expect(onReorder).toHaveBeenCalledTimes(1);
    expect(onReorder).toHaveBeenCalledWith(0, 2);
  });

  it("moves incrementally, using the new position as the base for the next move", () => {
    const onReorder = vi.fn();
    act(() => {
      render(<Harness itemCount={5} onReorder={onReorder} />, container);
    });

    act(() => {
      handle(0).dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          pointerId: 1,
          clientY: 0,
        })
      );
      window.dispatchEvent(
        new PointerEvent("pointermove", { pointerId: 1, clientY: 45 })
      );
      window.dispatchEvent(
        new PointerEvent("pointermove", { pointerId: 1, clientY: 90 })
      );
    });

    expect(onReorder).toHaveBeenNthCalledWith(1, 0, 1);
    expect(onReorder).toHaveBeenNthCalledWith(2, 1, 2);
  });

  it("keeps the row under the pointer, moving one place per row dragged", () => {
    const onReorder = vi.fn();
    act(() => {
      render(<Harness itemCount={6} onReorder={onReorder} />, container);
    });

    act(() => {
      handle(0).dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          pointerId: 1,
          clientY: 0,
        })
      );
      // A real drag reports many small moves on its way down one row.
      for (let y = 5; y <= ROW_HEIGHT; y += 5) {
        window.dispatchEvent(
          new PointerEvent("pointermove", { pointerId: 1, clientY: y })
        );
      }
    });

    expect(onReorder.mock.calls).toEqual([[0, 1]]);
  });

  it("counts the gap between rows as part of a row", () => {
    const onReorder = vi.fn();
    act(() => {
      render(<Harness itemCount={6} onReorder={onReorder} />, container);
    });
    // Rows 40px tall with a 10px gap: each starts 50px below the last.
    const rectSpy = vi
      .spyOn(HTMLLIElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLLIElement) {
        const index = Array.from(this.parentElement!.children).indexOf(this);
        return { top: index * 50 } as DOMRect;
      });

    try {
      act(() => {
        handle(0).dispatchEvent(
          new PointerEvent("pointerdown", {
            bubbles: true,
            pointerId: 1,
            clientY: 0,
          })
        );
        for (let y = 5; y <= 100; y += 5) {
          window.dispatchEvent(
            new PointerEvent("pointermove", { pointerId: 1, clientY: y })
          );
        }
      });
    } finally {
      rectSpy.mockRestore();
    }

    // Two rows' worth: two places, not the five a 40px row would give.
    expect(onReorder.mock.calls).toEqual([
      [0, 1],
      [1, 2],
    ]);
  });

  it("ignores pointermove events from an unrelated pointer", () => {
    const onReorder = vi.fn();
    act(() => {
      render(<Harness itemCount={4} onReorder={onReorder} />, container);
    });

    act(() => {
      handle(0).dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          pointerId: 1,
          clientY: 0,
        })
      );
      window.dispatchEvent(
        new PointerEvent("pointermove", { pointerId: 2, clientY: 45 })
      );
    });

    expect(onReorder).not.toHaveBeenCalled();
  });

  it("stops reordering after pointerup", () => {
    const onReorder = vi.fn();
    act(() => {
      render(<Harness itemCount={4} onReorder={onReorder} />, container);
    });

    act(() => {
      handle(0).dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          pointerId: 1,
          clientY: 0,
        })
      );
      window.dispatchEvent(
        new PointerEvent("pointerup", { pointerId: 1, clientY: 45 })
      );
      window.dispatchEvent(
        new PointerEvent("pointermove", { pointerId: 1, clientY: 90 })
      );
    });

    expect(onReorder).not.toHaveBeenCalled();
  });

  it("applies the dragging class only to the row currently being dragged", () => {
    const onReorder = vi.fn();
    act(() => {
      render(<Harness itemCount={4} onReorder={onReorder} />, container);
    });

    act(() => {
      handle(1).dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          pointerId: 1,
          clientY: 0,
        })
      );
    });

    expect(row(1).className).toContain("sb-discover-item--dragging");
    expect(row(0).className).not.toContain("sb-discover-item--dragging");

    act(() => {
      window.dispatchEvent(
        new PointerEvent("pointerup", { pointerId: 1, clientY: 0 })
      );
    });

    expect(row(1).className).not.toContain("sb-discover-item--dragging");
  });

  describe("keyboard reorder (Shift+Arrow/Home/End)", () => {
    function shiftKey(key: string): KeyboardEvent {
      return new KeyboardEvent("keydown", {
        key,
        shiftKey: true,
        bubbles: true,
      });
    }

    it("moves an item up one place with Shift+ArrowUp", () => {
      const onReorder = vi.fn();
      act(() => {
        render(<Harness itemCount={4} onReorder={onReorder} />, container);
      });
      act(() => {
        handle(2).dispatchEvent(shiftKey("ArrowUp"));
      });
      expect(onReorder).toHaveBeenCalledWith(2, 1);
    });

    it("moves an item down one place with Shift+ArrowDown", () => {
      const onReorder = vi.fn();
      act(() => {
        render(<Harness itemCount={4} onReorder={onReorder} />, container);
      });
      act(() => {
        handle(1).dispatchEvent(shiftKey("ArrowDown"));
      });
      expect(onReorder).toHaveBeenCalledWith(1, 2);
    });

    it("does not move the first item further up", () => {
      const onReorder = vi.fn();
      act(() => {
        render(<Harness itemCount={3} onReorder={onReorder} />, container);
      });
      act(() => {
        handle(0).dispatchEvent(shiftKey("ArrowUp"));
      });
      expect(onReorder).not.toHaveBeenCalled();
    });

    it("does not move the last item further down", () => {
      const onReorder = vi.fn();
      act(() => {
        render(<Harness itemCount={3} onReorder={onReorder} />, container);
      });
      act(() => {
        handle(2).dispatchEvent(shiftKey("ArrowDown"));
      });
      expect(onReorder).not.toHaveBeenCalled();
    });

    it("moves an item to the top with Shift+Home", () => {
      const onReorder = vi.fn();
      act(() => {
        render(<Harness itemCount={4} onReorder={onReorder} />, container);
      });
      act(() => {
        handle(3).dispatchEvent(shiftKey("Home"));
      });
      expect(onReorder).toHaveBeenCalledWith(3, 0);
    });

    it("moves an item to the bottom with Shift+End", () => {
      const onReorder = vi.fn();
      act(() => {
        render(<Harness itemCount={4} onReorder={onReorder} />, container);
      });
      act(() => {
        handle(0).dispatchEvent(shiftKey("End"));
      });
      expect(onReorder).toHaveBeenCalledWith(0, 3);
    });

    it("calls onKeyboardMove with from, to, and total", () => {
      const onReorder = vi.fn();
      const onKeyboardMove = vi.fn();
      act(() => {
        render(
          <Harness
            itemCount={4}
            onReorder={onReorder}
            onKeyboardMove={onKeyboardMove}
          />,
          container
        );
      });
      act(() => {
        handle(1).dispatchEvent(shiftKey("ArrowUp"));
      });
      expect(onKeyboardMove).toHaveBeenCalledWith(1, 0, 4);
    });

    it("does not call onReorder or onKeyboardMove when arrow is pressed without Shift", () => {
      const onReorder = vi.fn();
      const onKeyboardMove = vi.fn();
      act(() => {
        render(
          <Harness
            itemCount={4}
            onReorder={onReorder}
            onKeyboardMove={onKeyboardMove}
          />,
          container
        );
      });
      act(() => {
        handle(1).dispatchEvent(
          new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true })
        );
      });
      expect(onReorder).not.toHaveBeenCalled();
      expect(onKeyboardMove).not.toHaveBeenCalled();
    });
    describe.each([
      ["a <ul> (the playlist editor)", false],
      ["an <ol> (the play view)", true],
    ])("focus after a keyboard move in %s", (_name, ordered) => {
      it("moves focus to the handle at the new position", async () => {
        act(() => {
          render(
            <Harness itemCount={3} ordered={ordered} onReorder={vi.fn()} />,
            container
          );
        });
        handle(1).focus();
        act(() => {
          handle(1).dispatchEvent(shiftKey("ArrowDown"));
        });
        await vi.waitFor(() => expect(document.activeElement).toBe(handle(2)));
      });
    });
  });
});
