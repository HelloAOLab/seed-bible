import type { Mock } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { signal, type Signal } from "@preact/signals";
import {
  BookmarksSection,
  type BookmarkStripItem,
} from "@packages/seed-bible/seed-bible/components/TodayPane/BookmarksSection";
import type { TranslationBooks } from "@packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";
import { todayStub } from "../../testUtils/todayStubs";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../../testUtils/mockI18n");
  return mockI18nManager();
});

function books(entries: { id: string; name: string }[]): TranslationBooks {
  return { books: entries } as unknown as TranslationBooks;
}

function bookmark(
  overrides: Partial<BookmarkStripItem> = {}
): BookmarkStripItem {
  return {
    id: "b1",
    name: "My bookmark",
    colorId: "orange",
    bookId: "GEN",
    chapterNumber: 3,
    translationId: "T1",
    ...overrides,
  };
}

describe("BookmarksSection", () => {
  let container: HTMLDivElement;
  let onOpenPassage: Mock;
  let getTranslationBooks: Mock;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    onOpenPassage = vi.fn();
    getTranslationBooks = vi.fn(async () => books([]));
  });

  afterEach(() => {
    act(() => render(null, container));
    container.remove();
    vi.clearAllMocks();
  });

  function setup(options: { bookmarks?: Signal<BookmarkStripItem[]> } = {}) {
    const bookmarks =
      options.bookmarks ?? signal<BookmarkStripItem[]>([bookmark()]);
    act(() =>
      render(
        <BookmarksSection
          today={todayStub({ getTranslationBooks })}
          bookmarks={bookmarks}
          onOpenPassage={onOpenPassage}
        />,
        container
      )
    );
    return bookmarks;
  }

  async function flush() {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  const heading = () =>
    container.querySelector(".sb-today-titled-section-header > h5")!
      .textContent;
  const headerButton = () =>
    container.querySelector<HTMLButtonElement>(
      ".sb-today-titled-section-header > button"
    );
  /** Where each chip says its bookmark sits, e.g. "Genesis 3". */
  const chipTexts = () => {
    const chips = container.querySelectorAll(
      ".sb-today-bookmarks-section-container .sb-bookmark-label-chapter"
    );
    return Array.from(chips).map((el) => el.textContent);
  };
  const firstChip = () =>
    container.querySelector<HTMLButtonElement>(
      ".sb-today-bookmarks-section-bookmark"
    )!;

  describe("the section heading", () => {
    it("translates the bookmarks title", () => {
      setup();
      expect(heading()).toBe("BOOKMARKS");
    });
  });

  describe("each chip", () => {
    it("names its bookmark", () => {
      setup({ bookmarks: signal([bookmark({ name: "Reading plan" })]) });
      expect(
        firstChip().querySelector(".sb-bookmark-label-name")!.textContent
      ).toBe("Reading plan");
    });

    // The same chapter in two translations is two different places.
    it("names its bookmark's translation", () => {
      setup({ bookmarks: signal([bookmark({ translationId: "KJV" })]) });
      expect(
        firstChip().querySelector(".sb-bookmark-label-translation")!.textContent
      ).toBe("KJV");
    });

    // Through the theme variable, so the color follows light and dark mode.
    it("fills its glyph with the bookmark's theme color", () => {
      setup({ bookmarks: signal([bookmark({ colorId: "blue" })]) });
      const glyph = firstChip().querySelector("svg.sb-bookmark-glyph")!;
      expect(glyph.getAttribute("data-bookmark-color")).toBe("blue");
      expect(
        glyph.querySelector(".sb-bookmark-glyph-fill")!.getAttribute("fill")
      ).toMatch(/^url\(#/);
      expect(
        glyph.querySelector("linearGradient stop")!.getAttribute("stop-color")
      ).toContain("--sb-bookmark-blue-color");
    });
  });

  describe("the strip", () => {
    it("renders one chip per bookmark, in order", () => {
      setup({
        bookmarks: signal([
          bookmark({ id: "b1", bookId: "GEN", chapterNumber: 3 }),
          bookmark({ id: "b2", bookId: "EXO", chapterNumber: 2 }),
          bookmark({ id: "b3", bookId: "MAT", chapterNumber: 5 }),
        ]),
      });

      expect(chipTexts()).toEqual(["GEN 3", "EXO 2", "MAT 5"]);
    });

    it("renders no chips when there are no bookmarks", () => {
      setup({ bookmarks: signal([]) });
      expect(chipTexts()).toEqual([]);
    });
  });

  describe("chip labels", () => {
    it("falls back to the bookId before the translation books load", () => {
      setup();
      expect(chipTexts()).toEqual(["GEN 3"]);
    });

    it("resolves the book name once the translation books load", async () => {
      getTranslationBooks = vi.fn(async () =>
        books([{ id: "GEN", name: "Genesis" }])
      );
      setup();

      await flush();

      expect(chipTexts()).toEqual(["Genesis 3"]);
    });

    it("keeps the bookId when the book is not in the loaded translation", async () => {
      getTranslationBooks = vi.fn(async () =>
        books([{ id: "GEN", name: "Genesis" }])
      );
      setup({ bookmarks: signal([bookmark({ bookId: "XYZ" })]) });

      await flush();

      expect(chipTexts()).toEqual(["XYZ 3"]);
    });
    it("keeps the bookId, without an unhandled error, when the translation books fail to load", async () => {
      const unhandled: unknown[] = [];
      const onUnhandled = (reason: unknown) => unhandled.push(reason);
      process.on("unhandledRejection", onUnhandled);
      try {
        getTranslationBooks = vi.fn(async () => {
          throw new Error("offline");
        });
        setup();

        await flush();
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(chipTexts()).toEqual(["GEN 3"]);
        expect(unhandled).toEqual([]);
      } finally {
        process.off("unhandledRejection", onUnhandled);
      }
    });
  });

  describe("opening a bookmark", () => {
    it("opens the bookmark's own translation, book and chapter", () => {
      setup();

      act(() => firstChip().click());

      expect(onOpenPassage).toHaveBeenCalledWith({
        bookId: "GEN",
        chapter: 3,
        translationId: "T1",
      });
    });
  });

  describe("the translation books cache", () => {
    it("fetches each distinct translation once", () => {
      setup({
        bookmarks: signal([
          bookmark({ id: "b1", bookId: "GEN", translationId: "T1" }),
          bookmark({ id: "b2", bookId: "EXO", translationId: "T1" }),
          bookmark({ id: "b3", bookId: "MAT", translationId: "T2" }),
        ]),
      });

      expect(getTranslationBooks).toHaveBeenCalledTimes(2);
      expect(getTranslationBooks).toHaveBeenCalledWith("T1");
      expect(getTranslationBooks).toHaveBeenCalledWith("T2");
    });

    it("does not refetch a translation that is already cached", async () => {
      getTranslationBooks = vi.fn(async () =>
        books([{ id: "GEN", name: "Genesis" }])
      );
      const bookmarks = setup();
      await flush();
      expect(getTranslationBooks).toHaveBeenCalledTimes(1);

      act(() => {
        bookmarks.value = [
          ...bookmarks.value,
          bookmark({ id: "b2", bookId: "EXO", chapterNumber: 2 }),
        ];
      });
      await flush();

      expect(getTranslationBooks).toHaveBeenCalledTimes(1);
    });
  });

  // Five at most, so every bookmark shows and there is nothing for a
  // "view more" to reveal.
  it("shows every bookmark without a view-more button", () => {
    setup({
      bookmarks: signal(
        ["b1", "b2", "b3", "b4", "b5"].map((id) => bookmark({ id }))
      ),
    });

    expect(chipTexts()).toHaveLength(5);
    expect(headerButton()).toBeNull();
  });
});
