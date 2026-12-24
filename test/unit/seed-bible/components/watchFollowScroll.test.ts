// @vitest-environment jsdom
import { signal } from "@preact/signals";
import { watchFollowScroll } from "@packages/seed-bible/seed-bible/components/FollowReading/watchFollowScroll";
import type { BibleReadingState } from "@packages/seed-bible/seed-bible/managers/BibleReadingManager";
import type {
  BibleReadingSession,
  FollowScrollRequest,
} from "@packages/seed-bible/seed-bible/managers/SessionsManager";

const nextFrames = async () => {
  for (let i = 0; i < 3; i++) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
};

/** A reader 0px from the top, whose verses are each 100px tall. */
function setUp() {
  const scroller = document.createElement("div");
  scroller.getBoundingClientRect = () => ({ top: 0, bottom: 500 }) as DOMRect;
  Object.defineProperty(scroller, "scrollHeight", { value: 9000 });
  Object.defineProperty(scroller, "clientHeight", { value: 500 });
  // jsdom has no layout, so it leaves this out.
  scroller.scrollTo = ((options: ScrollToOptions) => {
    scroller.scrollTop = options.top ?? 0;
  }) as typeof scroller.scrollTo;
  document.body.appendChild(scroller);

  const followScroll = signal<FollowScrollRequest | null>(null);
  const chapterData = signal<unknown>(null);
  const show = (bookId: string, number: number, verses: number[]) => {
    scroller.replaceChildren(
      ...verses.map((verse) => {
        const element = document.createElement("span");
        element.className = "sb-verse";
        element.dataset.verseNumber = String(verse);
        const top = verse * 100;
        element.getBoundingClientRect = () =>
          ({ top, bottom: top + 100, height: 100 }) as DOMRect;
        element.getClientRects = () =>
          [{ top, bottom: top + 100, height: 100 }] as unknown as DOMRectList;
        return element;
      })
    );
    chapterData.value = {
      book: { id: bookId },
      chapter: {
        number,
        content: verses.map((verse) => ({ type: "verse", number: verse })),
      },
    };
  };
  const stop = watchFollowScroll(
    {
      followScroll,
      completeFollowScroll: (token: number) => {
        if (followScroll.peek()?.token === token) followScroll.value = null;
      },
    } as unknown as BibleReadingSession,
    { chapterData } as unknown as BibleReadingState,
    scroller
  );
  return { scroller, followScroll, show, stop };
}

describe("watchFollowScroll", () => {
  it("waits for the request's own chapter before scrolling to the verse", async () => {
    const { scroller, followScroll, show, stop } = setUp();
    show("GEN", 1, [1, 5]);
    followScroll.value = {
      verse: 5,
      bookId: "ACT",
      chapterNumber: 8,
      token: 1,
    };
    await nextFrames();
    expect(scroller.scrollTop).toBe(0);

    show("ACT", 8, [1, 5]);
    await nextFrames();
    expect(scroller.scrollTop).toBeGreaterThan(0);
    expect(followScroll.value).toBeNull();
    stop();
  });

  it("doesn't scroll the next chapter when the verse isn't in this translation", async () => {
    const { scroller, followScroll, show, stop } = setUp();
    show("ACT", 8, [36, 38]);
    followScroll.value = {
      verse: 37,
      bookId: "ACT",
      chapterNumber: 8,
      token: 1,
    };
    await nextFrames();
    expect(followScroll.value).toBeNull();

    show("ACT", 9, [36, 37]);
    await nextFrames();
    expect(scroller.scrollTop).toBe(0);
    stop();
  });
});
