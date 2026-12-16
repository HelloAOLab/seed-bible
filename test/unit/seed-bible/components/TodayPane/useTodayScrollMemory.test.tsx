import { render } from "preact";
import { act } from "preact/test-utils";
import { useRef } from "preact/hooks";
import {
  TODAY_SCROLL_SAVE_DELAY_MS,
  useTodayScrollMemory,
} from "@packages/seed-bible/seed-bible/components/TodayPane/useTodayScrollMemory";

describe("useTodayScrollMemory", () => {
  let container: HTMLDivElement;
  let saved: number[];
  let returnTo: number | undefined;

  const today = {
    rememberScrollPosition: (top: number) => saved.push(top),
    returnScrollPosition: () => returnTo,
  };

  function Page() {
    const ref = useRef<HTMLDivElement>(null);
    useTodayScrollMemory(ref, today);
    return <div ref={ref} className="scroller" />;
  }

  const scroller = () => container.querySelector<HTMLElement>(".scroller")!;
  const show = () => act(() => render(<Page />, container));

  beforeEach(() => {
    vi.useFakeTimers();
    container = document.createElement("div");
    document.body.appendChild(container);
    saved = [];
    returnTo = undefined;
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

  it("saves the position once scrolling stops, not on every scroll", () => {
    show();
    scrollTo(100);
    scrollTo(250);
    expect(saved).toEqual([]);

    vi.advanceTimersByTime(TODAY_SCROLL_SAVE_DELAY_MS);

    expect(saved).toEqual([250]);
  });

  it("saves at once when the user presses something, before it can navigate", () => {
    show();
    scrollTo(300);

    scroller().dispatchEvent(new Event("pointerdown"));

    expect(saved).toEqual([300]);
    vi.advanceTimersByTime(TODAY_SCROLL_SAVE_DELAY_MS);
    expect(saved).toEqual([300]);
  });

  it("doesn't save as Today closes, when the entry may already be the next page's", () => {
    show();
    scrollTo(300);

    act(() => render(null, container));
    vi.advanceTimersByTime(TODAY_SCROLL_SAVE_DELAY_MS);

    expect(saved).toEqual([]);
  });
});
