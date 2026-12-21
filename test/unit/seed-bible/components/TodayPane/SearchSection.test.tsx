import type { Mock } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { signal, type Signal } from "@preact/signals";
import { SearchSection } from "@packages/seed-bible/seed-bible/components/TodayPane/SearchSection";
import {
  createDiscoverManager,
  type DiscoverManager,
  type DiscoverSearchContext,
  type DiscoverSearchResult,
  type DiscoverVerseResult,
} from "@packages/seed-bible/seed-bible/managers/DiscoverManager";
import type { TodayManager } from "@packages/seed-bible/seed-bible/managers/TodayManager";
import type {
  TranslationBook,
  TranslationBooks,
} from "@packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";
import { todayStub } from "../../testUtils/todayStubs";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../../testUtils/mockI18n");
  return mockI18nManager();
});

const DEBOUNCE_MS = 180;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeVerse(
  overrides: Partial<Omit<DiscoverVerseResult, "type">> = {}
): DiscoverVerseResult {
  return {
    type: "verse",
    translationId: "AAB",
    reference: { book: "JHN", chapter: 3, verse: 16 },
    label: "John 3:16",
    text: "For God so loved...",
    ...overrides,
  };
}

describe("SearchSection", () => {
  let container: HTMLDivElement;
  let discover: DiscoverManager;
  /** The verse provider's `search`, which each test answers as it needs. */
  let searchVerses: Mock<
    (context: DiscoverSearchContext) => Promise<DiscoverSearchResult[]>
  >;
  let onOpenBookSelector: Mock;
  let onOpenPassage: Mock;
  let isMobile: Signal<boolean>;
  let getTranslationBooks: Mock<TodayManager["getTranslationBooks"]>;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    vi.useFakeTimers();
    searchVerses = vi.fn(async () => []);
    discover = createDiscoverManager({ modals: { openModal: vi.fn() } });
    discover.registerDiscoverProvider({
      id: "verses",
      title: "Verses",
      description: "",
      discover: () => [],
      search: searchVerses,
    });
    onOpenBookSelector = vi.fn();
    onOpenPassage = vi.fn();
    isMobile = signal(false);
    getTranslationBooks = vi.fn(async () => ({
      translation: {} as TranslationBooks["translation"],
      books: [] as TranslationBook[],
    }));
  });

  afterEach(() => {
    act(() => render(null, container));
    container.remove();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  function setup() {
    act(() =>
      render(
        <SearchSection
          today={todayStub({
            search: (query, abort) =>
              discover.search({
                query,
                translationId: "AAB",
                language: "eng",
                signal: abort,
              }),
            bookNames: signal(new Map([["GEN", "Genesis"]])),
            getTranslationBooks,
            getDefaultTranslation: () => "AAB",
          })}
          discover={discover}
          isMobile={isMobile}
          onOpenBookSelector={onOpenBookSelector}
          onOpenPassage={onOpenPassage}
        />,
        container
      )
    );
  }

  const q = <T extends Element = Element>(sel: string) =>
    container.querySelector<T>(sel);
  const qa = (sel: string) => container.querySelectorAll(sel);
  const input = () => container.querySelector<HTMLInputElement>("input")!;
  const dropdown = () => q(".sb-today-searchbar-dropdown");
  const status = () => q(".sb-today-searchbar-status");

  const resultRefs = () =>
    Array.from(qa(".sb-today-searchbar-result-ref")).map(
      (el) => el.textContent
    );

  /** Types into the box without letting the debounce fire. */
  function typeQuery(text: string) {
    input().value = text;
    act(() => {
      input().dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  /**
   * Drains the promise chain. A bare `await act(async () => {})` advances the
   * microtask queue by one tick, which is enough to reach a `.then` but not the
   * `.catch` behind it — so a rejection test would silently never run its
   * handler.
   */
  const flush = () =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

  /** Types into the box and lets the debounce fire. */
  async function search(text: string) {
    typeQuery(text);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    });
  }

  describe("the section chrome", () => {
    it("renders the titled section with its heading", () => {
      setup();
      expect(q(".sb-today-titled-section h5")!.textContent).toBe(
        "GO SOMEWHERE NEW"
      );
    });

    it("renders the book selector button with its label", () => {
      setup();
      expect(q(".sb-today-book-selector-button")!.textContent).toBe("Books");
    });

    it("opens the book selector when that button is clicked", () => {
      setup();
      act(() =>
        q<HTMLButtonElement>(".sb-today-book-selector-button")!.click()
      );
      expect(onOpenBookSelector).toHaveBeenCalledTimes(1);
    });

    // A CSS variable rather than a resolved colour, so customised themes and
    // theme switches restyle the icon without a re-render.
    it("colours the seed-bible icon from the theme's CSS variable", () => {
      setup();
      expect(
        q<SVGSVGElement>(".sb-today-seed-bible-icon")!.style.getPropertyValue(
          "fill"
        )
      ).toBe("var(--sb-secondary-font-color)");
    });

    it("uses a smaller icon on mobile", () => {
      isMobile.value = true;
      setup();
      expect(q<SVGSVGElement>(".sb-today-seed-bible-icon")!.style.width).toBe(
        "1.25rem"
      );
    });

    it("resizes the icon when the viewport crosses the breakpoint", () => {
      setup();
      expect(q<SVGSVGElement>(".sb-today-seed-bible-icon")!.style.width).toBe(
        "1.5rem"
      );

      act(() => {
        isMobile.value = true;
      });

      expect(q<SVGSVGElement>(".sb-today-seed-bible-icon")!.style.width).toBe(
        "1.25rem"
      );
    });
  });

  describe("the search box", () => {
    it("renders the search icon and a translated placeholder", () => {
      setup();
      expect(
        q(".sb-today-searchbar .material-symbols-outlined")!.textContent
      ).toBe("search");
      expect(input().placeholder).toBe("Search books, chapters, verses...");
      expect(input().value).toBe("");
    });

    it("keeps the dropdown closed until the box is used", () => {
      setup();
      expect(dropdown()).toBeNull();
    });

    it("opens an empty dropdown on focus once there is a query", async () => {
      setup();
      await search("gen");

      act(() => {
        input().dispatchEvent(new FocusEvent("focus"));
      });

      expect(dropdown()).not.toBeNull();
    });

    it("clears what's typed with the ×, shown only once there's something to clear", async () => {
      setup();
      const clear = () =>
        q<HTMLButtonElement>('button[aria-label="Clear search"]');
      expect(clear()).toBeNull();

      await search("gen");
      act(() => clear()!.click());

      expect(input().value).toBe("");
      expect(dropdown()).toBeNull();
      expect(clear()).toBeNull();
      // Back in the box, ready for the next search.
      expect(document.activeElement).toBe(input());
    });

    it("keeps the dropdown closed for a whitespace-only query", async () => {
      setup();
      await search("   ");
      expect(dropdown()).toBeNull();
    });

    it("closes the dropdown when clicking outside", async () => {
      setup();
      await search("gen");
      expect(dropdown()).not.toBeNull();

      const outside = document.createElement("div");
      document.body.appendChild(outside);
      act(() => {
        outside.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      });

      expect(dropdown()).toBeNull();
      outside.remove();
    });
  });

  describe("searching", () => {
    it("shows a searching status while the request is in flight", () => {
      setup();
      input().value = "gen";
      act(() => {
        input().dispatchEvent(new Event("input", { bubbles: true }));
      });

      // Announced to screen readers, with the words that say what is happening.
      const searching = status()!.querySelector('[role="status"]');
      expect(searching?.textContent).toContain("Searching...");
      expect(searchVerses).not.toHaveBeenCalled();
    });

    it("does not search a blank query", async () => {
      setup();
      await search("   ");
      expect(searchVerses).not.toHaveBeenCalled();
    });

    it("renders a result row per hit, with its reference and text", async () => {
      searchVerses.mockResolvedValue([
        makeVerse({ label: "John 3:16", text: "For God..." }),
        makeVerse({ label: "Genesis 1:1", text: "In the..." }),
      ]);
      setup();

      await search("gen");

      const rows = qa(".sb-today-searchbar-result");
      expect(rows).toHaveLength(2);
      expect(
        rows[0]!.querySelector(".sb-today-searchbar-result-ref")!.textContent
      ).toBe("John 3:16");
      expect(
        rows[0]!.querySelector(".sb-today-searchbar-result-text")!.textContent
      ).toBe("For God...");
      expect(status()).toBeNull();
    });

    it("shows a study note's own content", async () => {
      searchVerses.mockResolvedValue([
        {
          type: "study-note",
          reference: { book: "JHN", chapter: 3, verse: 16 },
          content: <p className="note-body">God's love for the world.</p>,
        },
      ]);
      setup();

      await search("love");

      expect(q(".sb-today-searchbar-result .note-body")?.textContent).toBe(
        "God's love for the world."
      );
    });

    it("shows a content result's picture, description and content", async () => {
      searchVerses.mockResolvedValue([
        {
          type: "content",
          title: "The Gospel of John",
          description: "An overview video",
          image: "https://example.com/john.jpg",
          reference: { book: "JHN", chapter: 1 },
          content: <span className="extra">12 minutes</span>,
        },
      ]);
      setup();

      await search("john");

      const row = q(".sb-today-searchbar-result")!;
      expect(row.querySelector("img")?.getAttribute("src")).toBe(
        "https://example.com/john.jpg"
      );
      expect(
        row.querySelector(".sb-today-searchbar-result-text")?.textContent
      ).toBe("An overview video");
      expect(row.querySelector(".extra")?.textContent).toBe("12 minutes");
    });

    it("shows an extension's custom card as it drew it", async () => {
      searchVerses.mockResolvedValue([
        {
          type: "content",
          title: "Born again",
          description: "",
          reference: { book: "JHN", chapter: 3 },
          layout: "custom",
          content: <div className="custom-card">Drawn by the extension</div>,
        },
      ]);
      setup();

      await search("john");

      expect(q(".sb-today-searchbar-result .custom-card")?.textContent).toBe(
        "Drawn by the extension"
      );
    });

    it("shows the empty status when nothing matches", async () => {
      searchVerses.mockResolvedValue([]);
      setup();

      await search("zzz");

      expect(status()!.textContent).toBe("No matching verses.");
    });

    it("coalesces rapid keystrokes into a single search", async () => {
      searchVerses.mockResolvedValue([]);
      setup();

      input().value = "g";
      act(() => {
        input().dispatchEvent(new Event("input", { bubbles: true }));
      });
      act(() => void vi.advanceTimersByTime(50)); // before the debounce fires
      await search("ge");

      expect(searchVerses).toHaveBeenCalledTimes(1);
      expect(searchVerses.mock.calls[0]![0]).toMatchObject({
        query: "ge",
        translationId: "AAB",
        language: "eng",
      });
    });

    it("surfaces the message when the search rejects with an Error", async () => {
      searchVerses.mockRejectedValue(new Error("network down"));
      setup();

      await search("gen");

      expect(q(".sb-today-searchbar-status-error")!.textContent).toBe(
        "network down"
      );
      expect(qa(".sb-today-searchbar-result")).toHaveLength(0);
    });

    it("uses a generic message when the rejection is not an Error", async () => {
      searchVerses.mockRejectedValue("oops");
      setup();

      await search("gen");

      expect(q(".sb-today-searchbar-status-error")!.textContent).toBe(
        "Search isn't working right now."
      );
    });

    // Both stale tests settle the *superseded* request last. Letting the two
    // settle in one flush lets the later write win by ordering alone, which
    // passes even with the request-id guard removed — the shape these tests had
    // before they were mutation-checked.
    it("ignores a stale (superseded) response", async () => {
      const stale = deferred<DiscoverSearchResult[]>();
      const fresh = deferred<DiscoverSearchResult[]>();
      searchVerses
        .mockReturnValueOnce(stale.promise)
        .mockReturnValueOnce(fresh.promise);
      setup();

      // Type "a" and fire its debounce → the search for "a" is pending.
      typeQuery("a");
      act(() => void vi.advanceTimersByTime(DEBOUNCE_MS));
      // Supersede it → bumps the request id; fire that debounce too.
      typeQuery("b");
      act(() => void vi.advanceTimersByTime(DEBOUNCE_MS));

      fresh.resolve([makeVerse({ label: "Fresh" })]);
      await flush();
      stale.resolve([makeVerse({ label: "Stale" })]);
      await flush();

      expect(resultRefs()).toEqual(["Fresh"]);
    });

    it("ignores a stale rejection without surfacing its error", async () => {
      const stale = deferred<DiscoverSearchResult[]>();
      const fresh = deferred<DiscoverSearchResult[]>();
      searchVerses
        .mockReturnValueOnce(stale.promise)
        .mockReturnValueOnce(fresh.promise);
      setup();

      typeQuery("a");
      act(() => void vi.advanceTimersByTime(DEBOUNCE_MS));
      typeQuery("b");
      act(() => void vi.advanceTimersByTime(DEBOUNCE_MS));

      fresh.resolve([makeVerse({ label: "Fresh" })]);
      await flush();
      stale.reject(new Error("stale failure"));
      await flush();

      expect(q(".sb-today-searchbar-status-error")).toBeNull();
      expect(resultRefs()).toEqual(["Fresh"]);
    });

    it("clears a pending debounce timeout on unmount", () => {
      const clearTimeoutSpy = vi.spyOn(window, "clearTimeout");
      setup();
      input().value = "gen";
      act(() => {
        input().dispatchEvent(new Event("input", { bubbles: true }));
      });

      act(() => render(null, container));

      expect(clearTimeoutSpy).toHaveBeenCalled();
      clearTimeoutSpy.mockRestore();
    });
  });

  describe("several providers", () => {
    it("lists each kind of result under its own heading, providers in registration order", async () => {
      discover.registerDiscoverProvider({
        id: "extension",
        title: "Sermons",
        description: "",
        discover: () => [],
        search: () => [
          {
            type: "content",
            title: "Born again",
            description: "A sermon on John 3",
            reference: { book: "JHN", chapter: 3 },
          },
        ],
      });
      searchVerses.mockResolvedValue([makeVerse()]);
      setup();

      await search("john");

      const headings = Array.from(qa(".sb-today-searchbar-section-title")).map(
        (el) => el.textContent
      );
      expect(headings).toEqual(["Verses", "Sermons"]);
      expect(resultRefs()).toEqual(["John 3:16", "Born again"]);
    });

    it("keeps registration order when a later provider answers first", async () => {
      const verses = deferred<DiscoverSearchResult[]>();
      searchVerses.mockReturnValue(verses.promise);
      discover.registerDiscoverProvider({
        id: "extension",
        title: "Sermons",
        description: "",
        discover: () => [],
        search: () => [
          {
            type: "content",
            title: "Born again",
            description: "",
            reference: { book: "JHN", chapter: 3 },
          },
        ],
      });
      setup();

      await search("john");
      expect(resultRefs()).toEqual(["Born again"]);
      verses.resolve([makeVerse()]);
      await flush();

      expect(resultRefs()).toEqual(["John 3:16", "Born again"]);
    });

    it("still shows what one provider found when another fails", async () => {
      discover.registerDiscoverProvider({
        id: "broken",
        title: "Broken",
        description: "",
        discover: () => [],
        search: () => {
          throw new Error("broken provider");
        },
      });
      searchVerses.mockResolvedValue([makeVerse()]);
      vi.spyOn(console, "error").mockImplementation(() => {});
      setup();

      await search("john");

      expect(resultRefs()).toEqual(["John 3:16"]);
      expect(q(".sb-today-searchbar-status-error")).toBeNull();
    });

    it("tells the superseded search's providers to stop", async () => {
      const pending = deferred<DiscoverSearchResult[]>();
      searchVerses.mockReturnValueOnce(pending.promise);
      setup();

      await search("a");
      const first = searchVerses.mock.calls[0]![0];
      expect(first.signal.aborted).toBe(false);

      typeQuery("ab");

      expect(first.signal.aborted).toBe(true);
    });
  });

  describe("choosing a result", () => {
    it("opens the verse and clears the box", async () => {
      searchVerses.mockResolvedValue([
        makeVerse({ reference: { book: "GEN", chapter: 1, verse: 5 } }),
      ]);
      setup();
      await search("gen");

      act(() => q<HTMLButtonElement>(".sb-today-searchbar-result")!.click());

      expect(onOpenPassage).toHaveBeenCalledWith({
        bookId: "GEN",
        chapter: 1,
        verse: 5,
        translationId: "AAB",
      });
      expect(input().value).toBe("");
      expect(dropdown()).toBeNull();
    });

    // Some translations number a book from somewhere other than 1, like an
    // Esther whose Greek additions come first.
    it("opens a book found without a chapter at the translation's first chapter for it", async () => {
      getTranslationBooks.mockImplementation(async () => ({
        translation: {} as TranslationBooks["translation"],
        books: [
          { id: "EST", firstChapterNumber: 10 } as TranslationBook,
          { id: "PSA", firstChapterNumber: 1 } as TranslationBook,
        ],
      }));
      searchVerses.mockResolvedValue([
        { type: "book", translationId: "AAB", book: "EST", name: "Esther" },
      ]);
      setup();
      await search("est");

      act(() => q<HTMLButtonElement>(".sb-today-searchbar-result")!.click());
      await flush();

      expect(getTranslationBooks).toHaveBeenCalledWith("AAB");
      expect(onOpenPassage).toHaveBeenCalledWith({
        bookId: "EST",
        chapter: 10,
        verse: undefined,
        translationId: "AAB",
      });
    });

    it("falls back to chapter 1 when the translation's books can't be loaded", async () => {
      getTranslationBooks.mockRejectedValue(new Error("offline"));
      vi.spyOn(console, "error").mockImplementation(() => {});
      searchVerses.mockResolvedValue([
        { type: "book", translationId: "AAB", book: "PSA", name: "Psalms" },
      ]);
      setup();
      await search("psa");

      act(() => q<HTMLButtonElement>(".sb-today-searchbar-result")!.click());
      await flush();

      expect(onOpenPassage).toHaveBeenCalledWith({
        bookId: "PSA",
        chapter: 1,
        verse: undefined,
        translationId: "AAB",
      });
    });

    it("lets a button inside a result's card do its own job without opening the result", async () => {
      const onClick = vi.fn();
      const onSave = vi.fn();
      searchVerses.mockResolvedValue([
        {
          type: "content",
          title: "Born again",
          description: "",
          reference: { book: "JHN", chapter: 3 },
          layout: "custom",
          content: (
            <div>
              <span className="card-title">Born again</span>
              <button type="button" onClick={onSave}>
                Save
              </button>
            </div>
          ),
          onClick,
        },
      ]);
      setup();
      await search("john");

      act(() =>
        q<HTMLButtonElement>(".sb-today-searchbar-result button")!.click()
      );
      expect(onSave).toHaveBeenCalledTimes(1);
      expect(onClick).not.toHaveBeenCalled();
      expect(dropdown()).not.toBeNull();

      act(() => q<HTMLElement>(".card-title")!.click());
      expect(onClick).toHaveBeenCalledTimes(1);
    });

    it("runs a content result's own action instead of opening its passage", async () => {
      const onClick = vi.fn();
      searchVerses.mockResolvedValue([
        {
          type: "content",
          title: "Born again",
          description: "",
          reference: { book: "JHN", chapter: 3 },
          onClick,
        },
      ]);
      setup();
      await search("john");

      act(() => q<HTMLButtonElement>(".sb-today-searchbar-result")!.click());

      expect(onClick).toHaveBeenCalledTimes(1);
      expect(onOpenPassage).not.toHaveBeenCalled();
    });

    it("opens a cross reference at the passage it points to, named by the reader's books", async () => {
      searchVerses.mockResolvedValue([
        {
          type: "cross-reference",
          reference: { book: "JHN", chapter: 1, verse: 1 },
          crossReference: { book: "GEN", chapter: 1, verse: 1 },
        },
      ]);
      setup();
      await search("beginning");

      expect(resultRefs()).toEqual(["Genesis 1:1"]);
      act(() => q<HTMLButtonElement>(".sb-today-searchbar-result")!.click());

      expect(onOpenPassage).toHaveBeenCalledWith({
        bookId: "GEN",
        chapter: 1,
        verse: 1,
        translationId: undefined,
      });
    });
  });
});
