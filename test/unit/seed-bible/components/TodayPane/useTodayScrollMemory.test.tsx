import { render } from "preact";
import { act } from "preact/test-utils";
import { useRef } from "preact/hooks";
import {
  TODAY_SCROLL_RESTORE_MS,
  TODAY_SCROLL_SAVE_DELAY_MS,
  useTodayScrollMemory,
} from "@packages/seed-bible/seed-bible/components/TodayPane/useTodayScrollMemory";

describe("useTodayScrollMemory", () => {
  let container: HTMLDivElement;
  let saved: number[];
  let returnTo: number | undefined;
  /** What leaving Today would save right now, as TodayManager keeps it. */
  let live: number | undefined;

  const today = {
    rememberScrollPosition: (top: number) => saved.push(top),
    returnScrollPosition: () => returnTo,
    trackScrollPosition: (top: number | undefined) => {
      live = top;
    },
  };

  /** `maxScroll`: how far the page can scroll, as a page still filling in. */
  function Page(props: { maxScroll?: number }) {
    const ref = useRef<HTMLDivElement | null>(null);
    useTodayScrollMemory(ref, today);
    return (
      <div
        ref={(element) => {
          ref.current = element;
          if (element && props.maxScroll !== undefined) {
            stopScrollingAt(element, props.maxScroll);
          }
        }}
        className="scroller"
      />
    );
  }

  /** jsdom has no layout, so a page too short to scroll further is faked. */
  function stopScrollingAt(element: HTMLElement, max: number) {
    let top = 0;
    Object.defineProperty(element, "scrollTop", {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        top = Math.min(value, max);
      },
    });
  }

  const scroller = () => container.querySelector<HTMLElement>(".scroller")!;
  const show = (maxScroll?: number) =>
    act(() => render(<Page maxScroll={maxScroll} />, container));

  beforeEach(() => {
    vi.useFakeTimers();
    container = document.createElement("div");
    document.body.appendChild(container);
    saved = [];
    returnTo = undefined;
    live = undefined;
  });

  afterEach(() => {
    act(() => render(null, container));
    container.remove();
    vi.useRealTimers();
  });

  function scrollTo(top: number) {
    scroller().scrollTop = top;
    scroller().dispatchEvent(new Event("scroll"));
  }

  it("starts a fresh visit at the top", () => {
    show();
    expect(scroller().scrollTop).toBe(0);
  });

  it("brings a return visit back to where it was left", () => {
    returnTo = 640;
    show();
    expect(scroller().scrollTop).toBe(640);
  });

  it("keeps the spot to return to when the page is too short to reach it", () => {
    returnTo = 640;
    show(100);
    expect(scroller().scrollTop).toBe(100);

    // The page gives up waiting for more room, and the browser reports the
    // scroll the return made.
    vi.advanceTimersByTime(TODAY_SCROLL_RESTORE_MS + 100);
    scroller().dispatchEvent(new Event("scroll"));
    vi.advanceTimersByTime(TODAY_SCROLL_SAVE_DELAY_MS);
    expect(saved).toEqual([]);

    // Scrolling the user does afterwards is theirs to save.
    scroller().dispatchEvent(new Event("wheel"));
    scrollTo(50);
    vi.advanceTimersByTime(TODAY_SCROLL_SAVE_DELAY_MS);
    expect(saved).toEqual([50]);
  });

  // Find-in-page or a screen reader moves the page without a press, key,
  // wheel or touch in it.
  it("saves any scroll once a return has reached its spot", () => {
    returnTo = 640;
    show();
    expect(scroller().scrollTop).toBe(640);

    scrollTo(900);
    vi.advanceTimersByTime(TODAY_SCROLL_SAVE_DELAY_MS);

    expect(saved).toEqual([900]);
  });

  it("saves the position once scrolling stops, not on every scroll", () => {
    show();
    scrollTo(100);
    scrollTo(250);
    expect(saved).toEqual([]);

    vi.advanceTimersByTime(TODAY_SCROLL_SAVE_DELAY_MS);

    expect(saved).toEqual([250]);
  });

  it("keeps where Today is scrolled to up to date, for leaving to save", () => {
    show();
    expect(live).toBe(0);

    scrollTo(300);
    expect(live).toBe(300);
    scrollTo(450);
    expect(live).toBe(450);
  });

  it("keeps the spot it came back to, even one it couldn't reach yet", () => {
    returnTo = 640;
    show(100);

    vi.advanceTimersByTime(TODAY_SCROLL_RESTORE_MS + 100);
    scroller().dispatchEvent(new Event("scroll"));

    expect(live).toBe(640);
  });

  it("has nothing for leaving to save once Today is gone", () => {
    show();
    scrollTo(300);

    act(() => render(null, container));

    expect(live).toBeUndefined();
  });

  it("doesn't save as Today closes, when the entry may already be the next page's", () => {
    show();
    scrollTo(300);

    act(() => render(null, container));
    vi.advanceTimersByTime(TODAY_SCROLL_SAVE_DELAY_MS);

    expect(saved).toEqual([]);
  });
});
