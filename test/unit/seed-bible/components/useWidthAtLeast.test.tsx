import { render } from "preact";
import { act } from "preact/test-utils";
import { useWidthAtLeast } from "@packages/seed-bible/seed-bible/components/BibleReader/useWidthAtLeast";

describe("useWidthAtLeast", () => {
  let container: HTMLDivElement;
  let originalResizeObserver: typeof ResizeObserver | undefined;
  let resize: () => void;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    originalResizeObserver = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    if (originalResizeObserver) {
      globalThis.ResizeObserver = originalResizeObserver;
    } else {
      // @ts-expect-error -- restore absence; jsdom has no ResizeObserver
      delete globalThis.ResizeObserver;
    }
  });

  /**
   * jsdom does no layout, so the parent is given a width and the measured
   * element a much smaller one of its own, as the reader shrinks to its text
   * column with Discover below it.
   */
  function renderWithRoom(parentWidth: number) {
    let result = false;
    function Probe() {
      const [ref, wideEnough] = useWidthAtLeast(40);
      result = wideEnough;
      return (
        <div
          ref={(element) => {
            if (element) {
              element.getBoundingClientRect = () => ({ width: 300 }) as DOMRect;
              element.style.paddingLeft = "24px";
              element.style.paddingRight = "24px";
            }
            ref(element);
          }}
        />
      );
    }
    Object.defineProperty(container, "clientWidth", {
      configurable: true,
      get: () => parentWidth,
    });
    act(() => {
      render(<Probe />, container);
    });
    return {
      wideEnough: () => result,
      setParentWidth(width: number) {
        parentWidth = width;
        act(() => resize());
      },
    };
  }

  it("goes by the room the parent gives, not the element's own width", () => {
    // 40rem at 16px is 640px; 800 - 48px of padding leaves 752.
    const probe = renderWithRoom(800);

    expect(probe.wideEnough()).toBe(true);
  });

  it("follows the parent as it narrows and widens again", () => {
    const probe = renderWithRoom(800);

    probe.setParentWidth(600);
    expect(probe.wideEnough()).toBe(false);

    probe.setParentWidth(800);
    expect(probe.wideEnough()).toBe(true);
  });

  it("leaves out the element's own padding", () => {
    // 680 - 48px of padding leaves 632, just short of 640.
    const probe = renderWithRoom(680);

    expect(probe.wideEnough()).toBe(false);
  });
});
