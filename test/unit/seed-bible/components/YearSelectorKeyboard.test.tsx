import { render } from "preact";
import { act } from "preact/test-utils";
import { ReadingHistoryTimeline } from "@packages/seed-bible/seed-bible/components/ReadingHistoryTimeline/ReadingHistoryTimeline";

const years = [2026, 2025, 2024];

function footer(onPick: (year: number) => void = () => {}) {
  return {
    legendSquaresData: [],
    lessText: "Less",
    moreText: "More",
    yearSelectorLabelTextContent: "Year: 2025",
    yearSelectorOptionsData: years.map((year) => ({
      key: year,
      className: `year-selector-option${year === 2025 ? " selected" : ""}`,
      onClick: () => onPick(year),
      content: year,
    })),
  };
}

describe("the year selector with the keyboard", () => {
  let root: HTMLElement;
  let onPick: ReturnType<typeof vi.fn<(year: number) => void>>;
  const label = () => root.querySelector<HTMLElement>(".year-selector-label")!;
  const options = () =>
    Array.from(root.querySelectorAll<HTMLElement>(".year-selector-option"));
  const press = (key: string, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
      ...init,
    });
    act(() => {
      (document.activeElement ?? document.body).dispatchEvent(event);
    });
    return event;
  };
  const openWithKeyboard = () => {
    label().focus();
    press("ArrowDown");
  };

  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
    onPick = vi.fn<(year: number) => void>();
    act(() => {
      render(
        <ReadingHistoryTimeline
          itemsData={[]}
          timelineRef={{ current: null }}
          footer={footer(onPick)}
        />,
        root
      );
    });
  });
  afterEach(() => {
    act(() => {
      render(null, root);
    });
    root.remove();
  });

  it("opens on the chosen year and focuses it when opened with the keyboard", () => {
    openWithKeyboard();
    expect(document.activeElement).toBe(options()[1]);
    expect(label().getAttribute("aria-expanded")).toBe("true");
  });

  it("leaves focus on the button when opened with the mouse", () => {
    label().focus();
    act(() => {
      label().dispatchEvent(
        new MouseEvent("click", { bubbles: true, detail: 1 })
      );
    });
    expect(options().length).toBe(3);
    expect(document.activeElement).toBe(label());
  });

  it("moves between years with the arrows, stopping at the ends", () => {
    openWithKeyboard();
    expect(press("ArrowDown").defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(options()[2]);
    expect(press("ArrowDown").defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(options()[2]);
    press("Home");
    expect(document.activeElement).toBe(options()[0]);
    press("ArrowUp");
    expect(document.activeElement).toBe(options()[0]);
    press("End");
    expect(document.activeElement).toBe(options()[2]);
  });

  it("keeps the options out of the Tab order", () => {
    openWithKeyboard();
    expect(options().every((option) => option.tabIndex === -1)).toBe(true);
  });

  it("picks a year with Enter, closes, and returns to the button", () => {
    openWithKeyboard();
    press("ArrowUp");
    act(() => options()[0]!.click());
    expect(onPick).toHaveBeenCalledWith(2026);
    expect(root.querySelector(".year-selector-options")).toBeNull();
    expect(document.activeElement).toBe(label());
  });

  it("closes on Escape and returns to the button", () => {
    openWithKeyboard();
    press("Escape");
    expect(root.querySelector(".year-selector-options")).toBeNull();
    expect(document.activeElement).toBe(label());
  });

  it("closes on Tab, leaving focus on the button so Tab goes on past the list", () => {
    openWithKeyboard();
    const event = press("Tab");
    expect(event.defaultPrevented).toBe(false);
    expect(root.querySelector(".year-selector-options")).toBeNull();
    expect(document.activeElement).toBe(label());
  });

  it("closes on Shift+Tab and stays on the button", () => {
    openWithKeyboard();
    const event = press("Tab", { shiftKey: true });
    expect(event.defaultPrevented).toBe(true);
    expect(root.querySelector(".year-selector-options")).toBeNull();
    expect(document.activeElement).toBe(label());
  });
});
