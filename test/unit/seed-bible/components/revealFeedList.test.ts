// @vitest-environment jsdom
import { revealFeedList } from "@packages/seed-bible/seed-bible/components/TodayPane/revealFeedList";

function rect(top: number, height: number): DOMRect {
  return {
    top,
    bottom: top + height,
    height,
    left: 0,
    right: 0,
    width: 0,
    x: 0,
    y: top,
    toJSON: () => ({}),
  };
}

/**
 * A scroller 600px tall at the top of the window holding the timeline at
 * `timelineTop` and `rowCount` rows of 100px that start at `listTop`.
 */
function build(timelineTop: number, listTop: number, rowCount: number) {
  const scroller = document.createElement("div");
  scroller.style.overflowY = "scroll";
  scroller.innerHTML = `<div class="card">
      <div class="reading-history-timeline-container"></div>
      <ul class="sb-today-feed-list">${"<li></li>".repeat(rowCount)}</ul>
    </div>`;
  document.body.appendChild(scroller);
  const card = scroller.querySelector<HTMLElement>(".card")!;
  scroller.getBoundingClientRect = () => rect(0, 600);
  card.querySelector<HTMLElement>(
    ".reading-history-timeline-container"
  )!.getBoundingClientRect = () => rect(timelineTop, 150);
  card.querySelectorAll("li").forEach((li, index) => {
    li.getBoundingClientRect = () => rect(listTop + index * 100, 100);
  });
  const scrollBy = vi.fn();
  scroller.scrollBy = scrollBy;
  return { scroller, card, scrollBy };
}

describe("revealFeedList", () => {
  let scroller: HTMLElement;

  beforeEach(() => {
    window.innerHeight = 600;
  });
  afterEach(() => scroller?.remove());

  it("scrolls down just far enough to show the first four rows", () => {
    const built = build(100, 300, 10);
    scroller = built.scroller;
    revealFeedList(built.card);
    // The 4th row ends at 300 + 400 = 700; the screen ends at 600.
    expect(built.scrollBy).toHaveBeenCalledWith(
      expect.objectContaining({ top: 100 })
    );
  });

  it("stops before the timeline's top edge would leave the screen", () => {
    const built = build(40, 700, 10);
    scroller = built.scroller;
    revealFeedList(built.card);
    // 500px would be needed, but the timeline has only 40px above it.
    expect(built.scrollBy).toHaveBeenCalledWith(
      expect.objectContaining({ top: 40 })
    );
  });

  it("shows fewer rows rather than scroll when there are only two", () => {
    const built = build(100, 300, 2);
    scroller = built.scroller;
    revealFeedList(built.card);
    // The last row ends at 500, already on screen.
    expect(built.scrollBy).not.toHaveBeenCalled();
  });

  it("does nothing when the rows are already on screen", () => {
    const built = build(0, 100, 10);
    scroller = built.scroller;
    revealFeedList(built.card);
    expect(built.scrollBy).not.toHaveBeenCalled();
  });

  it("never scrolls back up when the timeline is already above the screen", () => {
    const built = build(-200, 700, 10);
    scroller = built.scroller;
    revealFeedList(built.card);
    expect(built.scrollBy).not.toHaveBeenCalled();
  });

  it("does nothing without a timeline or a scroller", () => {
    revealFeedList(null);
    const lone = document.createElement("div");
    expect(() => revealFeedList(lone)).not.toThrow();
  });
});
