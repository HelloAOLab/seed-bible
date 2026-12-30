// @vitest-environment jsdom
import {
  alignVerseToReaderTop,
  centreVerseForHeader,
  centreVerseInReader,
  revealReadAlongVerse,
} from "@packages/seed-bible/seed-bible/components/BibleReader/readerViewport";

/** Gives `element` the on-screen box a browser would lay it out at. */
function placeAt(
  element: HTMLElement,
  top: number,
  bottom: number,
  { left, right }: { left: number; right: number } = { left: 0, right: 300 }
) {
  element.getBoundingClientRect = () =>
    ({
      top,
      bottom,
      left,
      right,
      width: right - left,
      height: bottom - top,
      x: 0,
      y: top,
      toJSON: () => ({}),
    }) as DOMRect;
}

describe("revealReadAlongVerse", () => {
  let reader: HTMLDivElement;
  let scroller: HTMLDivElement;
  let verse: HTMLSpanElement;
  let scrollBy: ReturnType<typeof vi.fn>;
  let scrollTo: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    // A scroller filling the screen from 0 to 800px, with the bottom toolbar
    // covering its last 100px.
    reader = document.createElement("div");
    reader.className = "sb-bible-reader";
    scroller = document.createElement("div");
    verse = document.createElement("span");
    scroller.appendChild(verse);
    reader.appendChild(scroller);
    document.body.appendChild(reader);
    placeAt(scroller, 0, 800);
    scrollBy = vi.fn();
    scroller.scrollBy = scrollBy as unknown as HTMLElement["scrollBy"];
    scrollTo = vi.fn();
    scroller.scrollTo = scrollTo as unknown as HTMLElement["scrollTo"];
    document.documentElement.style.setProperty(
      "--sb-reader-bottom-inset",
      "100px"
    );
  });

  afterEach(() => {
    reader.remove();
    document.documentElement.style.removeProperty("--sb-reader-bottom-inset");
    vi.unstubAllGlobals();
  });

  it("leaves the reader alone while the verse is fully on screen", () => {
    placeAt(verse, 300, 500);

    revealReadAlongVerse(verse, scroller);

    expect(scrollBy).not.toHaveBeenCalled();
  });

  it("glides a verse running under the toolbar up to the top", () => {
    // Its last line is behind the toolbar, which starts at 700px.
    placeAt(verse, 650, 750);

    revealReadAlongVerse(verse, scroller);

    // Scrolled until the verse sits 16px below the top of the screen.
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({
      top: 634,
      behavior: "smooth",
    });
  });

  it("brings a verse that is entirely off screen back to the top", () => {
    placeAt(verse, 1200, 1300);

    revealReadAlongVerse(verse, scroller);

    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({
      top: 1184,
      behavior: "smooth",
    });
  });

  it("scrolls back up to a verse cut off at the top", () => {
    placeAt(verse, -40, 60);

    revealReadAlongVerse(verse, scroller);

    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({
      top: -56,
      behavior: "smooth",
    });
  });

  it("counts a verse under the floating mobile header as off screen", () => {
    const header = document.createElement("div");
    header.className = "sb-bible-reader-mobile-header";
    reader.prepend(header);
    placeAt(header, 0, 60);
    placeAt(verse, 40, 140);

    revealReadAlongVerse(verse, scroller);

    // Lands 16px below the header rather than the top of the screen.
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({
      top: -36,
      behavior: "smooth",
    });
  });

  describe("on a phone, where the header hides while scrolling down", () => {
    let header: HTMLDivElement;

    beforeEach(() => {
      header = document.createElement("div");
      header.className = "sb-bible-reader-mobile-header";
      reader.prepend(header);
      // The scroller keeps the header's 40px free at its top.
      scroller.style.paddingTop = "40px";
      // Hidden: collapsed to nothing at the top of the screen.
      placeAt(header, 0, 0);
    });

    it("lands a verse above the screen clear of the header that scrolling up brings back", () => {
      placeAt(verse, -300, -200);

      revealReadAlongVerse(verse, scroller);

      // 16px below the header's 40px, not 16px below the top of the screen.
      expect(scrollBy).toHaveBeenCalledExactlyOnceWith({
        top: -356,
        behavior: "smooth",
      });
    });

    it("ignores the hidden header when scrolling down, which keeps it hidden", () => {
      placeAt(verse, 650, 750);

      revealReadAlongVerse(verse, scroller);

      expect(scrollBy).toHaveBeenCalledExactlyOnceWith({
        top: 634,
        behavior: "smooth",
      });
    });
  });

  it("scrolls to the top of the chapter for its first verse, so the title shows too", () => {
    const chapter = document.createElement("div");
    chapter.className = "sb-chapter-content";
    const first = document.createElement("span");
    first.className = "sb-verse";
    first.dataset.verseNumber = "1";
    const second = document.createElement("span");
    second.className = "sb-verse";
    second.dataset.verseNumber = "2";
    chapter.append(first, second);
    scroller.appendChild(chapter);
    placeAt(first, -300, -200);
    placeAt(second, -200, -100);

    revealReadAlongVerse(first, scroller);
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({
      top: 0,
      behavior: "smooth",
    });
    expect(scrollBy).not.toHaveBeenCalled();

    // Any other verse still goes to the top of the screen.
    revealReadAlongVerse(second, scroller);
    expect(scrollTo).toHaveBeenCalledOnce();
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({
      top: -216,
      behavior: "smooth",
    });
  });

  it("leaves the first verse alone while it is fully on screen", () => {
    const chapter = document.createElement("div");
    chapter.className = "sb-chapter-content";
    const first = document.createElement("span");
    first.className = "sb-verse";
    first.dataset.verseNumber = "1";
    chapter.append(first);
    scroller.appendChild(chapter);
    placeAt(first, 200, 300);

    revealReadAlongVerse(first, scroller);

    expect(scrollTo).not.toHaveBeenCalled();
  });

  describe("a verse that starts a section", () => {
    let chapter: HTMLDivElement;

    /** Builds a chapter from verse numbers and heading texts, in order. */
    function buildChapter(parts: (number | string)[]) {
      chapter = document.createElement("div");
      chapter.className = "sb-chapter-content";
      for (const part of parts) {
        const element =
          typeof part === "number"
            ? document.createElement("span")
            : document.createElement("h3");
        if (typeof part === "number") {
          element.className = "sb-verse";
          element.dataset.verseNumber = String(part);
        } else {
          element.className = "sb-chapter-heading";
          element.textContent = part;
        }
        chapter.appendChild(element);
      }
      scroller.appendChild(chapter);
    }

    const verseNumbered = (n: number) =>
      chapter.querySelector<HTMLElement>(`[data-verse-number="${n}"]`)!;
    const heading = (text: string) =>
      [...chapter.querySelectorAll<HTMLElement>("h3")].find(
        (h) => h.textContent === text
      )!;

    it("brings the section's heading into view along with the verse", () => {
      buildChapter([6, "God's Law Is Holy", 7]);
      placeAt(heading("God's Law Is Holy"), 900, 940);
      placeAt(verseNumbered(7), 950, 1050);

      revealReadAlongVerse(verseNumbered(7), scroller);

      // The heading, not the verse, lands 16px from the top.
      expect(scrollBy).toHaveBeenCalledExactlyOnceWith({
        top: 884,
        behavior: "smooth",
      });
    });

    it("scrolls up for a heading cut off at the top even though the verse is in view", () => {
      buildChapter([6, "God's Law Is Holy", 7]);
      placeAt(heading("God's Law Is Holy"), -20, 20);
      placeAt(verseNumbered(7), 30, 130);

      revealReadAlongVerse(verseNumbered(7), scroller);

      expect(scrollBy).toHaveBeenCalledExactlyOnceWith({
        top: -36,
        behavior: "smooth",
      });
    });

    it("reveals every heading stacked above the verse", () => {
      buildChapter([6, "Part Two", "God's Law Is Holy", 7]);
      placeAt(heading("Part Two"), 860, 890);
      placeAt(heading("God's Law Is Holy"), 900, 940);
      placeAt(verseNumbered(7), 950, 1050);

      revealReadAlongVerse(verseNumbered(7), scroller);

      expect(scrollBy).toHaveBeenCalledExactlyOnceWith({
        top: 844,
        behavior: "smooth",
      });
    });

    it("finds the heading above a highlighted verse inside its wrapper", () => {
      buildChapter([6, "God's Law Is Holy"]);
      const wrapper = document.createElement("span");
      wrapper.className = "sb-highlight-wrapper";
      const highlighted = document.createElement("span");
      highlighted.className = "sb-verse";
      highlighted.dataset.verseNumber = "7";
      wrapper.appendChild(highlighted);
      chapter.appendChild(wrapper);
      placeAt(heading("God's Law Is Holy"), 900, 940);
      placeAt(highlighted, 950, 1050);

      revealReadAlongVerse(highlighted, scroller);

      expect(scrollBy).toHaveBeenCalledExactlyOnceWith({
        top: 884,
        behavior: "smooth",
      });
    });

    it("looks past a line break between the heading and the verse", () => {
      buildChapter([6, "God's Law Is Holy"]);
      const lineBreak = document.createElement("div");
      lineBreak.className = "sb-line-break";
      chapter.appendChild(lineBreak);
      const seventh = document.createElement("span");
      seventh.className = "sb-verse";
      seventh.dataset.verseNumber = "7";
      chapter.appendChild(seventh);
      placeAt(heading("God's Law Is Holy"), 900, 940);
      placeAt(seventh, 950, 1050);

      revealReadAlongVerse(seventh, scroller);

      expect(scrollBy).toHaveBeenCalledExactlyOnceWith({
        top: 884,
        behavior: "smooth",
      });
    });

    it("ignores a heading further up, past another verse", () => {
      buildChapter(["God's Law Is Holy", 6, 7]);
      placeAt(heading("God's Law Is Holy"), 800, 840);
      placeAt(verseNumbered(6), 850, 940);
      placeAt(verseNumbered(7), 950, 1050);

      revealReadAlongVerse(verseNumbered(7), scroller);

      expect(scrollBy).toHaveBeenCalledExactlyOnceWith({
        top: 934,
        behavior: "smooth",
      });
    });
  });

  it("jumps instead of gliding for someone who prefers reduced motion", () => {
    vi.stubGlobal(
      "matchMedia",
      (query: string) =>
        ({
          matches: query === "(prefers-reduced-motion: reduce)",
        }) as MediaQueryList
    );
    placeAt(verse, 650, 750);

    revealReadAlongVerse(verse, scroller);

    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({
      top: 634,
      behavior: "auto",
    });
  });
});

describe("alignVerseToReaderTop", () => {
  let reader: HTMLDivElement;
  let scroller: HTMLDivElement;
  let verse: HTMLSpanElement;
  let scrollTo: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    reader = document.createElement("div");
    reader.className = "sb-bible-reader";
    scroller = document.createElement("div");
    verse = document.createElement("span");
    scroller.appendChild(verse);
    reader.appendChild(scroller);
    document.body.appendChild(reader);
    placeAt(scroller, 0, 800);
    scroller.scrollTop = 500;
    scrollTo = vi.fn();
    scroller.scrollTo = scrollTo as unknown as HTMLElement["scrollTo"];
  });

  afterEach(() => {
    reader.remove();
    vi.unstubAllGlobals();
  });

  it("glides a verse that is already on screen up to the top", () => {
    placeAt(verse, 300, 340);

    alignVerseToReaderTop(verse, scroller);

    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({
      top: 500 + 300 - 16,
      behavior: "smooth",
    });
  });

  it("glides back up to a verse above the screen", () => {
    placeAt(verse, -200, -160);

    alignVerseToReaderTop(verse, scroller);

    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({
      top: 500 - 200 - 16,
      behavior: "smooth",
    });
  });

  it("jumps instead of gliding for someone who prefers reduced motion", () => {
    vi.stubGlobal(
      "matchMedia",
      (query: string) =>
        ({
          matches: query === "(prefers-reduced-motion: reduce)",
        }) as MediaQueryList
    );
    placeAt(verse, 300, 340);

    alignVerseToReaderTop(verse, scroller);

    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({
      top: 784,
      behavior: "auto",
    });
  });
});

describe("centreVerseInReader", () => {
  let reader: HTMLDivElement;
  let scroller: HTMLDivElement;
  let verse: HTMLSpanElement;

  beforeEach(() => {
    // A scroller filling the screen from 0 to 800px, under a 60px header,
    // with the bottom toolbar covering its last 100px.
    reader = document.createElement("div");
    reader.className = "sb-bible-reader";
    const header = document.createElement("div");
    header.className = "sb-bible-reader-mobile-header";
    scroller = document.createElement("div");
    verse = document.createElement("span");
    scroller.appendChild(verse);
    reader.append(header, scroller);
    document.body.appendChild(reader);
    placeAt(header, 0, 60);
    placeAt(scroller, 0, 800);
    document.documentElement.style.setProperty(
      "--sb-reader-bottom-inset",
      "100px"
    );
  });

  afterEach(() => {
    reader.remove();
    document.documentElement.style.removeProperty("--sb-reader-bottom-inset");
  });

  function openPlayer(left: number, right: number) {
    const slot = document.createElement("div");
    slot.className = "sb-inline-video-slot";
    reader.appendChild(slot);
    placeAt(slot, 0, 260, { left, right });
  }

  it("centres the verse between the header and the toolbar", () => {
    placeAt(verse, 1000, 1040);

    centreVerseInReader(verse, scroller);

    // The 640px between them leaves (640 - 40) / 2 above the verse, so it
    // lands at 360.
    expect(scroller.scrollTop).toBe(640);
  });

  it("centres the verse below a video player lying over the chapter", () => {
    openPlayer(0, 300);
    placeAt(verse, 1000, 1040);

    centreVerseInReader(verse, scroller);

    // 440px between the player and the toolbar: the verse lands at 460.
    expect(scroller.scrollTop).toBe(540);
  });

  it("ignores a player docked beside the text", () => {
    openPlayer(320, 600);
    placeAt(verse, 1000, 1040);

    centreVerseInReader(verse, scroller);

    expect(scroller.scrollTop).toBe(640);
  });

  it("lines up a verse taller than the visible part with its top", () => {
    placeAt(verse, 1000, 1900);

    centreVerseInReader(verse, scroller);

    expect(scroller.scrollTop).toBe(940);
  });

  it("lines up a tall verse above the screen below where the player will be once the header comes back", () => {
    // The header hid while scrolling down, taking the player up with it: the
    // player now ends at 260px, and the scroller keeps its 304px free.
    placeAt(reader.querySelector(".sb-bible-reader-mobile-header")!, 0, 0);
    openPlayer(0, 300);
    scroller.style.paddingTop = "304px";
    scroller.scrollTop = 2000;
    placeAt(verse, -1000, -100);

    centreVerseInReader(verse, scroller);

    expect(scroller.scrollTop).toBe(696);
  });
});

describe("centreVerseForHeader", () => {
  let reader: HTMLDivElement;
  let scroller: HTMLDivElement;
  let verse: HTMLSpanElement;

  beforeEach(() => {
    // 800px of a chapter 3000px long, whose last 100px on screen are under
    // the toolbar. The header is 60px tall; the player ends at 300px, and
    // 40px higher when the header hides.
    reader = document.createElement("div");
    reader.className = "sb-bible-reader";
    reader.style.setProperty("--sb-mobile-header-height", "60px");
    reader.style.setProperty("--sb-inline-video-slide", "40px");
    const header = document.createElement("div");
    header.className = "sb-bible-reader-mobile-header";
    scroller = document.createElement("div");
    verse = document.createElement("span");
    scroller.appendChild(verse);
    reader.append(header, scroller);
    document.body.appendChild(reader);
    placeAt(scroller, 0, 800);
    Object.defineProperty(scroller, "scrollHeight", { value: 3000 });
    Object.defineProperty(scroller, "clientHeight", { value: 800 });
    document.documentElement.style.setProperty(
      "--sb-reader-bottom-inset",
      "100px"
    );
  });

  afterEach(() => {
    reader.remove();
    document.documentElement.style.removeProperty("--sb-reader-bottom-inset");
  });

  /** Opens the player, caught `offset` px into its slide. */
  function openPlayer(offset = 0) {
    const slot = document.createElement("div");
    slot.className = "sb-inline-video-slot";
    reader.appendChild(slot);
    placeAt(slot, -offset, 300 - offset);
  }

  it.each([0, 25, 40])(
    "centres the verse below where the player ends up, wherever it is now (%ipx up)",
    (offset) => {
      openPlayer(offset);
      placeAt(verse, 1000, 1040);

      // Hidden: 440px between 260 and 700, so the verse lands at 460.
      centreVerseForHeader(verse, scroller, () => true);
      expect(scroller.scrollTop).toBe(540);

      // Showing: 400px between 300 and 700, so it lands at 480.
      scroller.scrollTop = 0;
      centreVerseForHeader(verse, scroller, () => false);
      expect(scroller.scrollTop).toBe(520);
    }
  );

  it("centres the verse below the header alone when there's no player", () => {
    placeAt(verse, 1000, 1040);

    centreVerseForHeader(verse, scroller, () => true);
    expect(scroller.scrollTop).toBe(670);

    scroller.scrollTop = 0;
    centreVerseForHeader(verse, scroller, () => false);
    expect(scroller.scrollTop).toBe(640);
  });

  it("keeps the verse's start clear of the player when reaching the end of the chapter shows the header again", () => {
    openPlayer(40);
    // As tall as the room with the header showing. With it hidden the verse
    // would land at 280, past the end of the chapter's scroll.
    placeAt(verse, 2490, 2890);

    centreVerseForHeader(verse, scroller, (scrollTop) => scrollTop < 2196);

    expect(scroller.scrollTop).toBe(2190);
  });
});

describe("following a verse to the top with a video player over the chapter", () => {
  it("lands the verse below the player, not behind it", () => {
    const reader = document.createElement("div");
    reader.className = "sb-bible-reader";
    const scroller = document.createElement("div");
    const verse = document.createElement("span");
    const slot = document.createElement("div");
    slot.className = "sb-inline-video-slot";
    scroller.appendChild(verse);
    reader.append(slot, scroller);
    document.body.appendChild(reader);
    placeAt(scroller, 0, 800);
    placeAt(slot, 0, 260);
    placeAt(verse, 500, 540);
    scroller.scrollTop = 500;
    const scrollTo = vi.fn();
    scroller.scrollTo = scrollTo as unknown as HTMLElement["scrollTo"];
    try {
      alignVerseToReaderTop(verse, scroller);

      // 16px below the player's bottom edge at 260.
      expect(scrollTo).toHaveBeenCalledExactlyOnceWith({
        top: 500 + 500 - 276,
        behavior: "smooth",
      });
    } finally {
      reader.remove();
    }
  });
});
