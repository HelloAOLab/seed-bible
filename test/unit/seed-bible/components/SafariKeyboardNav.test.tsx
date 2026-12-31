import { render } from "preact";
import { act } from "preact/test-utils";
import { installWebKitTabNavigation } from "@packages/seed-bible/seed-bible/app/webkitTabNavigation";
import { useDiscoverListNav } from "@packages/seed-bible/seed-bible/components/Discover/useDiscoverListNav";
import { ReadingHistoryTimeline } from "@packages/seed-bible/seed-bible/components/ReadingHistoryTimeline/ReadingHistoryTimeline";

const SAFARI =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";

/**
 * Safari's own Tab skips buttons, so the app moves focus itself (see
 * webkitTabNavigation.ts). These check the keyboard features still land
 * where they should when that is the thing handling Tab.
 */
describe("keyboard navigation under Safari's Tab handling", () => {
  let root: HTMLElement;
  let uninstall: () => void;

  const tab = (init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent("keydown", {
      key: "Tab",
      bubbles: true,
      cancelable: true,
      ...init,
    });
    act(() => {
      (document.activeElement ?? document.body).dispatchEvent(event);
    });
  };
  const key = (name: string) =>
    act(() => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: name,
          bubbles: true,
          cancelable: true,
        })
      );
    });

  beforeEach(() => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(SAFARI);
    // jsdom has no layout, so everything would count as hidden.
    vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([
      {},
    ] as unknown as DOMRectList);
    uninstall = installWebKitTabNavigation();
    root = document.createElement("div");
    document.body.appendChild(root);
  });
  afterEach(() => {
    act(() => {
      render(null, root);
    });
    root.remove();
    uninstall();
    vi.restoreAllMocks();
  });

  it("Tab walks only the focused Discover card's buttons, then leaves the list", () => {
    function Page() {
      const ref = useDiscoverListNav();
      return (
        <>
          <button id="before">Before</button>
          <div
            ref={ref}
            dangerouslySetInnerHTML={{
              __html: `<ul>
                <li class="sb-discover-item"><button id="o1" class="sb-discover-item-open">One</button><button id="m1">More</button></li>
                <li class="sb-discover-item"><button id="o2" class="sb-discover-item-open">Two</button><button id="m2">More</button></li>
              </ul>`,
            }}
          />
          <button id="after">After</button>
        </>
      );
    }
    act(() => {
      render(<Page />, root);
    });
    const at = () => document.activeElement?.id;

    document.getElementById("before")!.focus();
    tab();
    expect(document.activeElement?.className).toContain("sb-discover-item");
    tab();
    expect(at()).toBe("o1");
    tab();
    expect(at()).toBe("m1");
    tab();
    expect(at()).toBe("after");

    // Back into the list, and over to the second card with the arrow keys.
    tab({ shiftKey: true });
    expect(at()).toBe("m1");
    document.getElementById("o1")!.focus();
    tab({ shiftKey: true });
    key("ArrowDown");
    expect(document.activeElement?.className).toContain("sb-discover-item");
    tab();
    expect(at()).toBe("o2");
  });

  it("Tab from an open year list closes it and moves on past the selector", () => {
    act(() => {
      render(
        <>
          <ReadingHistoryTimeline
            itemsData={[]}
            timelineRef={{ current: null }}
            footer={{
              legendSquaresData: [],
              lessText: "Less",
              moreText: "More",
              yearSelectorLabelTextContent: "Year: 2025",
              yearSelectorOptionsData: [2026, 2025, 2024].map((year) => ({
                key: year,
                className: `year-selector-option${year === 2025 ? " selected" : ""}`,
                onClick: () => {},
                content: year,
              })),
            }}
          />
          <button id="after">After</button>
        </>,
        root
      );
    });
    const label = root.querySelector<HTMLElement>(".year-selector-label")!;
    label.focus();
    key("ArrowDown");
    expect(document.activeElement?.textContent).toBe("2025");
    key("ArrowDown");
    expect(document.activeElement?.textContent).toBe("2024");

    tab();
    expect(document.activeElement?.id).toBe("after");
    expect(root.querySelector(".year-selector-options")).toBeNull();
  });
});
