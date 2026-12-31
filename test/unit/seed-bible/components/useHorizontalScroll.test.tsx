import { render } from "preact";
import { act } from "preact/test-utils";
import { useRef } from "preact/hooks";
import { useHorizontalScroll } from "@packages/seed-bible/seed-bible/components/useHorizontalScroll";

const MAX_SCROLL = 100;

function Row(props: { dir: "ltr" | "rtl" }) {
  const ref = useRef<HTMLDivElement>(null);
  useHorizontalScroll(ref);
  return <div ref={ref} style={{ direction: props.dir }} />;
}

describe("useHorizontalScroll", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    act(() => render(null, container));
    container.remove();
  });

  /** jsdom doesn't scroll, so the row gets a browser's clamped scrolling. */
  function renderRow(dir: "ltr" | "rtl" = "ltr") {
    act(() => render(<Row dir={dir} />, container));
    const row = container.firstElementChild as HTMLDivElement;
    const [min, max] = dir === "rtl" ? [-MAX_SCROLL, 0] : [0, MAX_SCROLL];
    row.scrollBy = ((options: ScrollToOptions) => {
      row.scrollLeft = Math.min(
        max,
        Math.max(min, row.scrollLeft + (options.left ?? 0))
      );
    }) as typeof row.scrollBy;
    return row;
  }

  /** Returns whether the page was kept from scrolling. */
  function wheel(row: HTMLElement, init: WheelEventInit) {
    const event = new WheelEvent("wheel", { cancelable: true, ...init });
    row.dispatchEvent(event);
    return event.defaultPrevented;
  }

  it("moves the row, then lets the page scroll once the row reaches its end", () => {
    const row = renderRow();

    expect(wheel(row, { deltaY: 150 })).toBe(true);
    expect(row.scrollLeft).toBe(MAX_SCROLL);
    expect(wheel(row, { deltaY: 150 })).toBe(false);

    expect(wheel(row, { deltaY: -150 })).toBe(true);
    expect(row.scrollLeft).toBe(0);
    expect(wheel(row, { deltaY: -150 })).toBe(false);
  });

  it("wheels down towards the end of a right-to-left row", () => {
    const row = renderRow("rtl");

    expect(wheel(row, { deltaY: 60 })).toBe(true);
    expect(row.scrollLeft).toBe(-60);
  });

  it("leaves a sideways swipe to the browser", () => {
    const row = renderRow();

    expect(wheel(row, { deltaX: 40, deltaY: 5 })).toBe(false);
    expect(row.scrollLeft).toBe(0);
  });
});
