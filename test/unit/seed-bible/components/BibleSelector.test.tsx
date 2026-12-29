import { signal } from "@preact/signals";
import { render } from "preact";
import { act } from "preact/test-utils";
import { BibleSelector } from "@packages/seed-bible/seed-bible/components/BibleSelector/BibleSelector";
import type { BibleSelectorState } from "@packages/seed-bible/seed-bible/managers/BibleSelectorManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import type { TabSlot } from "@packages/seed-bible/seed-bible/managers/TabsLayoutManager";
import type { Translation } from "@packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";
import { MOBILE_BREAKPOINT } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import {
  createTestSeedBibleState,
  waitFor,
} from "../testUtils/createTestSeedBibleState";
import {
  createDefaultManagerResponseMap,
  createResponse,
  createStreamingResponse,
  makeUrl,
  makeExampleUrl,
  EXAMPLE_API_ENDPOINT,
  makeChapter,
  makeCompleteTranslation,
  createDefaultSelectorManagerResponseMap,
  aabBooks,
  edgeCaseBooks,
  type WebResponseMap,
} from "../managers/testUtils/mockBibleApiData";
import {
  createInMemoryTranslationStore,
  type OfflineTranslationStore,
} from "@packages/seed-bible/seed-bible/managers/OfflineTranslationStore";
import type { Mock } from "vitest";
import { PROFILE_TRANSLATION_ID } from "@packages/seed-bible/seed-bible/managers/TabsManager";
import { pressAndRelease } from "../testUtils/pressAndRelease";
import {
  restoreViewport,
  SIDEWAYS_PHONE,
  stubViewport,
} from "../testUtils/stubViewport";
import { ModalHost } from "@packages/seed-bible/seed-bible/components/ModalHost/ModalHost";
import type { JSX } from "preact";
import {
  FOCUSABLE_SELECTOR,
  hasOpenModalLayer,
} from "@packages/seed-bible/seed-bible/components/useModalFocus";

/** The selector plus the window host, which draws "About the Apocrypha". */
function withWindows(state: SeedBibleState, selector: JSX.Element) {
  return (
    <>
      {selector}
      <ModalHost manager={state.modals} isMobile={state.app.isMobile} />
    </>
  );
}

function apocryphaWindow() {
  return (
    document
      .querySelector("#apocrypha-info")
      ?.closest<HTMLElement>('[role="dialog"]') ?? null
  );
}

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nContext", async () => {
  const { mockI18nContext } = await import("../testUtils/mockI18n");
  return mockI18nContext();
});

type SelectorFixture = {
  state: SeedBibleState;
  selectorState: BibleSelectorState;
  bibleDataManager: SeedBibleState["bibleData"];
  slot: TabSlot;
  selectChapter: Mock;
  setSearch: Mock;
};

function setAvailableTranslations(
  translations: Translation[],
  bibleDataManager: SelectorFixture["bibleDataManager"]
) {
  bibleDataManager.availableTranslations.value = translations;
}

async function createSelectorFixture(
  options: { open?: boolean; responses?: WebResponseMap } = {}
): Promise<SelectorFixture> {
  const state = await createTestSeedBibleState({
    responses: {
      ...createDefaultSelectorManagerResponseMap(),
      ...options.responses,
    },
  });
  const slot = state.tabsLayout.slots.value[0] as TabSlot;
  if (!slot) {
    throw new Error("Expected an initial slot.");
  }

  if (options.open !== false) {
    await state.selector.setOpen(true, slot);
  }

  return {
    state,
    selectorState: state.selector,
    bibleDataManager: state.bibleData,
    slot,
    selectChapter: vi.spyOn(state.selector, "selectChapter"),
    setSearch: vi.spyOn(state.selector, "setSearch"),
  };
}

describe("BibleSelector", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    // The mocked Bible API responses are keyed to the free-use endpoint, so
    // opt into it via the URL (the app otherwise defaults to the private one).
    jsdom.reconfigure({ url: "https://seedbible.org/?useFreeBibleAPI" });

    // The data manager persists per-translation endpoints to localStorage;
    // clear it so state does not leak between tests.
    localStorage.clear();

    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    restoreViewport();
    vi.unstubAllGlobals();
  });

  it("is not displayed when closed", async () => {
    const { selectorState, bibleDataManager, state } =
      await createSelectorFixture({
        open: false,
      });

    act(() => {
      render(
        <BibleSelector
          isOpen={false}
          onClose={vi.fn()}
          selectorState={selectorState}
          bibleDataManager={bibleDataManager}
          app={state.app}
        />,
        container
      );
    });

    expect(container.querySelector(".sb-selector-overlay.open")).toBeNull();
  });

  it("is displayed when open", async () => {
    const { selectorState, bibleDataManager, state } =
      await createSelectorFixture();

    act(() => {
      render(
        <BibleSelector
          isOpen={true}
          onClose={vi.fn()}
          selectorState={selectorState}
          bibleDataManager={bibleDataManager}
          app={state.app}
        />,
        container
      );
    });

    expect(container.querySelector(".sb-selector-overlay.open")).not.toBeNull();
  });

  describe("keyboard focus", () => {
    // jsdom can't tell a keyboard focus from a click, so each test says which
    // one the opener had.
    const openFrom = async (focusVisible: boolean) => {
      const { selectorState, bibleDataManager, state } =
        await createSelectorFixture();
      const opener = document.createElement("button");
      document.body.appendChild(opener);
      const realMatches = opener.matches.bind(opener);
      vi.spyOn(opener, "matches").mockImplementation(
        (selector: string): boolean =>
          selector === ":focus-visible" ? focusVisible : realMatches(selector)
      );
      opener.focus();
      const renderSelector = (isOpen: boolean) =>
        act(() => {
          render(
            <BibleSelector
              isOpen={isOpen}
              onClose={vi.fn()}
              selectorState={selectorState}
              bibleDataManager={bibleDataManager}
              app={state.app}
            />,
            container
          );
        });
      renderSelector(false);
      opener.focus();
      renderSelector(true);
      return { opener, renderSelector };
    };

    // Where the reader is: Exodus 2. The picker should open on that chapter,
    // not on the search field, whichever way it was opened.
    it.each([
      ["the keyboard", true],
      ["a tap", false],
    ])(
      "lands on the current chapter when opened from %s",
      async (_name, focusVisible) => {
        const { selectorState, bibleDataManager, state, slot } =
          await createSelectorFixture({ open: false });
        await slot.tab!.readingState.selectChapter("EXO", 2);
        const opener = document.createElement("button");
        document.body.appendChild(opener);
        const realMatches = opener.matches.bind(opener);
        vi.spyOn(opener, "matches").mockImplementation(
          (selector: string): boolean =>
            selector === ":focus-visible" ? focusVisible : realMatches(selector)
        );
        opener.focus();
        // No layout in jsdom, so nothing counts as visible unless told.
        vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockReturnValue(
          document.body
        );

        await selectorState.setOpen(true, slot);
        act(() => {
          render(
            <BibleSelector
              isOpen={true}
              onClose={vi.fn()}
              selectorState={selectorState}
              bibleDataManager={bibleDataManager}
              app={state.app}
            />,
            container
          );
        });

        await waitFor(() => document.activeElement?.id === "chapter-btn-2");
        expect(
          container
            .querySelector(".sb-selector-book-search")
            ?.contains(document.activeElement)
        ).toBe(false);
        opener.remove();
        vi.restoreAllMocks();
      }
    );

    it("hands focus back to the opener when closed", async () => {
      const { opener, renderSelector } = await openFrom(true);
      renderSelector(false);
      expect(document.activeElement).toBe(opener);
      opener.remove();
    });
  });

  describe("testament dropdown", () => {
    async function openPicker() {
      const { selectorState, bibleDataManager, state } =
        await createSelectorFixture();
      act(() => {
        render(
          <BibleSelector
            isOpen={true}
            onClose={vi.fn()}
            selectorState={selectorState}
            bibleDataManager={bibleDataManager}
            app={state.app}
          />,
          container
        );
      });
      const trigger = container.querySelector<HTMLElement>(
        ".dropdown [role='combobox']"
      )!;
      expect(trigger).not.toBeNull();
      act(() => trigger.focus());
      return { trigger, selectorState };
    }
    const keydown = (target: HTMLElement, key: string) => {
      const event = new KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        target.dispatchEvent(event);
      });
      return event;
    };
    const isOpen = () => container.querySelector("[role='listbox']") !== null;

    it("opens on Enter or Space, and Enter or Space chooses the highlighted option", async () => {
      for (const opener of ["Enter", " "]) {
        const { trigger, selectorState } = await openPicker();
        expect(selectorState.selectedTestament.value).toBe(2);

        keydown(trigger, opener);
        expect(isOpen()).toBe(true);
        keydown(trigger, "ArrowDown");
        keydown(trigger, " ");

        expect(isOpen()).toBe(false);
        expect(selectorState.selectedTestament.value).toBe(0);
        render(null, container);
      }
    });

    it("moves the highlight with the arrows without changing the filter", async () => {
      const { trigger, selectorState } = await openPicker();
      keydown(trigger, "Enter");

      keydown(trigger, "ArrowDown");
      keydown(trigger, "ArrowDown");

      expect(selectorState.selectedTestament.value).toBe(2);
      expect(
        container
          .querySelector(".sb-menu-select-option--highlighted")
          ?.getAttribute("role")
      ).toBe("option");
    });

    it("closes on Escape without changing the filter, and without closing the picker", async () => {
      const { trigger, selectorState } = await openPicker();
      keydown(trigger, "Enter");
      keydown(trigger, "ArrowDown");

      const event = keydown(trigger, "Escape");

      expect(isOpen()).toBe(false);
      expect(selectorState.selectedTestament.value).toBe(2);
      expect(event.defaultPrevented).toBe(true);
      expect(selectorState.isOpen.value).toBe(true);
    });

    it("closes when the page is pressed elsewhere, even if the button never took focus", async () => {
      const { trigger } = await openPicker();
      keydown(trigger, "Enter");
      expect(isOpen()).toBe(true);

      // Safari doesn't focus a clicked button, so no blur ever comes.
      act(() => {
        container.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      });

      expect(isOpen()).toBe(false);
    });

    it("takes focus when clicked, so the keys reach it in browsers that don't focus a clicked button", async () => {
      const { trigger } = await openPicker();
      act(() => (document.activeElement as HTMLElement | null)?.blur());
      expect(document.activeElement).not.toBe(trigger);

      act(() => trigger.click());

      expect(document.activeElement).toBe(trigger);
      expect(isOpen()).toBe(true);
    });

    it("chooses an option when it is clicked", async () => {
      const { trigger, selectorState } = await openPicker();
      keydown(trigger, "Enter");

      act(() =>
        container.querySelectorAll<HTMLElement>("[role='option']")[2]!.click()
      );

      expect(selectorState.selectedTestament.value).toBe(1);
      expect(isOpen()).toBe(false);
    });
  });

  // On desktop the closed panel is only faded out, so without this its search
  // box and testament dropdown would still take Tab focus.
  it("keeps its controls out of reach only while it is closed", async () => {
    const { selectorState, bibleDataManager, state } =
      await createSelectorFixture();
    const renderSelector = (isOpen: boolean) =>
      act(() => {
        render(
          <BibleSelector
            isOpen={isOpen}
            onClose={vi.fn()}
            selectorState={selectorState}
            bibleDataManager={bibleDataManager}
            app={state.app}
          />,
          container
        );
      });
    const searchIsInert = () => {
      const searchInput = container.querySelector(".sb-selector-panel input");
      expect(searchInput).not.toBeNull();
      return searchInput!.closest("[inert]") !== null;
    };

    renderSelector(false);
    expect(searchIsInert()).toBe(true);

    renderSelector(true);
    expect(searchIsInert()).toBe(false);

    renderSelector(false);
    expect(searchIsInert()).toBe(true);
  });

  describe("backdrop", () => {
    async function renderOpenSelector() {
      const { selectorState, bibleDataManager, state } =
        await createSelectorFixture();
      const onClose = vi.fn();

      act(() => {
        render(
          <BibleSelector
            isOpen={true}
            onClose={onClose}
            selectorState={selectorState}
            bibleDataManager={bibleDataManager}
            app={state.app}
          />,
          container
        );
      });

      const overlay = container.querySelector<HTMLElement>(
        ".sb-selector-overlay"
      )!;
      const searchInput = container.querySelector<HTMLElement>(
        ".sb-selector-panel input"
      )!;
      expect(overlay).not.toBeNull();
      expect(searchInput).not.toBeNull();
      return { onClose, overlay, searchInput };
    }

    it("closes when the backdrop is clicked", async () => {
      const { onClose, overlay } = await renderOpenSelector();

      pressAndRelease(overlay, overlay);

      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("stays open when a text selection in the search box is released over the backdrop", async () => {
      const { onClose, overlay, searchInput } = await renderOpenSelector();

      pressAndRelease(searchInput, overlay);

      expect(onClose).not.toHaveBeenCalled();
    });
  });

  it("auto-expands the current book and highlights the current chapter on open", async () => {
    const { selectorState, bibleDataManager, state, slot } =
      await createSelectorFixture({ open: false });

    await slot.tab!.readingState.selectChapter("EXO", 2);
    await selectorState.setOpen(true, slot);

    act(() => {
      render(
        <BibleSelector
          isOpen={true}
          onClose={vi.fn()}
          selectorState={selectorState}
          bibleDataManager={bibleDataManager}
          app={state.app}
        />,
        container
      );
    });

    await waitFor(() => selectorState.bookData.value?.id === "EXO");
    await waitFor(() =>
      Boolean(container.querySelector("#booktab-EXO.sidebar-selected-itm"))
    );
    await waitFor(() =>
      Boolean(container.querySelector("#chapter-btn-2.chapter-btn-current"))
    );

    expect(selectorState.expandedBookId.value).toBe("EXO");
    expect(
      container
        .querySelector("#booktab-EXO")
        ?.classList.contains("sidebar-selected-itm")
    ).toBe(true);
    expect(
      container
        .querySelector("#chapter-btn-2")
        ?.classList.contains("chapter-btn-current")
    ).toBe(true);
    expect(
      container.querySelector("#chapter-btn-2 .sidebar-chapter-itm.highlight")
    ).not.toBeNull();
  });

  describe("books as one tab stop", () => {
    async function openPicker() {
      const { selectorState, bibleDataManager, state } =
        await createSelectorFixture();
      act(() => {
        render(
          <BibleSelector
            isOpen={true}
            onClose={vi.fn()}
            selectorState={selectorState}
            bibleDataManager={bibleDataManager}
            app={state.app}
          />,
          container
        );
      });
      await waitFor(() => Boolean(container.querySelector("#booktab-MAT")));
      return selectorState;
    }
    const tabStops = () =>
      Array.from(
        container.querySelectorAll<HTMLElement>(
          'button.sidebar-itm[id^="booktab-"]'
        )
      )
        .filter((tile) => tile.tabIndex === 0)
        .map((tile) => tile.id);

    it("makes the Old and New Testament together a single tab stop, on the open book", async () => {
      const selectorState = await openPicker();

      expect(tabStops()).toEqual([
        `booktab-${selectorState.bookData.value!.id}`,
      ]);
    });

    it("moves the tab stop to the book that was last focused", async () => {
      await openPicker();

      act(() => container.querySelector<HTMLElement>("#booktab-MAT")!.focus());

      expect(tabStops()).toEqual(["booktab-MAT"]);
    });
  });

  describe("arrow keys between testaments", () => {
    it("carries Left and Right across from the Old Testament to the New and back", async () => {
      const { selectorState, bibleDataManager, state } =
        await createSelectorFixture();
      act(() => {
        render(
          <BibleSelector
            isOpen={true}
            onClose={vi.fn()}
            selectorState={selectorState}
            bibleDataManager={bibleDataManager}
            app={state.app}
          />,
          container
        );
      });
      await waitFor(() => Boolean(container.querySelector("#booktab-MAT")));
      // No layout in jsdom: Old Testament books are stacked on the left,
      // New Testament books on the right, level with each other.
      vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockReturnValue(
        document.body
      );
      vi.spyOn(
        HTMLElement.prototype,
        "getBoundingClientRect"
      ).mockImplementation(function (this: HTMLElement) {
        const inNew = this.closest("#booktab-MAT") !== null;
        const row = ["booktab-GEN", "booktab-MAT"].includes(this.id) ? 0 : 1;
        const left = inNew ? 300 : 0;
        return {
          top: row * 30,
          bottom: row * 30 + 30,
          left,
          right: left + 100,
          width: 100,
          height: 30,
        } as DOMRect;
      });
      const press = (key: string) =>
        act(() => {
          document.activeElement!.dispatchEvent(
            new KeyboardEvent("keydown", {
              key,
              bubbles: true,
              cancelable: true,
            })
          );
        });
      const genesis = container.querySelector<HTMLElement>("#booktab-GEN")!;
      const matthew = container.querySelector<HTMLElement>("#booktab-MAT")!;

      // Genesis is the open book here (Right would go into its chapters), so
      // start from Exodus.
      const exodus = container.querySelector<HTMLElement>("#booktab-EXO")!;
      act(() => exodus.focus());
      press("ArrowRight");
      expect(document.activeElement).toBe(matthew);

      press("ArrowLeft");
      expect(document.activeElement).toBe(genesis);

      vi.restoreAllMocks();
    });
  });

  describe("arrow keys between testaments when they are stacked on a phone", () => {
    it("carries Down from the last Old Testament book to the first New Testament book, and Up back", async () => {
      const { selectorState, bibleDataManager, state } =
        await createSelectorFixture();
      act(() => {
        render(
          <BibleSelector
            isOpen={true}
            onClose={vi.fn()}
            selectorState={selectorState}
            bibleDataManager={bibleDataManager}
            app={{ ...state.app, isMobile: signal(true) }}
          />,
          container
        );
      });
      await waitFor(() => Boolean(container.querySelector("#booktab-MAT")));
      vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockReturnValue(
        document.body
      );
      // One column: Genesis, Exodus, then the New Testament's Matthew below.
      const rows = ["booktab-GEN", "booktab-EXO", "booktab-MAT"];
      vi.spyOn(
        HTMLElement.prototype,
        "getBoundingClientRect"
      ).mockImplementation(function (this: HTMLElement) {
        const row = Math.max(0, rows.indexOf(this.id));
        return {
          top: row * 30,
          bottom: row * 30 + 30,
          left: 0,
          right: 100,
          width: 100,
          height: 30,
        } as DOMRect;
      });
      const press = (key: string) =>
        act(() => {
          document.activeElement!.dispatchEvent(
            new KeyboardEvent("keydown", {
              key,
              bubbles: true,
              cancelable: true,
            })
          );
        });
      const exodus = container.querySelector<HTMLElement>("#booktab-EXO")!;
      const matthew = container.querySelector<HTMLElement>("#booktab-MAT")!;
      act(() => exodus.focus());

      press("ArrowDown");
      expect(document.activeElement).toBe(matthew);

      press("ArrowUp");
      expect(document.activeElement).toBe(exodus);

      vi.restoreAllMocks();
    });
  });

  describe("arrow keys between a book and its chapters", () => {
    async function openExodus(bookId = "EXO") {
      const { selectorState, bibleDataManager, state, slot } =
        await createSelectorFixture({ open: false });
      await slot.tab!.readingState.selectChapter(bookId, 2);
      await selectorState.setOpen(true, slot);
      act(() => {
        render(
          <BibleSelector
            isOpen={true}
            onClose={vi.fn()}
            selectorState={selectorState}
            bibleDataManager={bibleDataManager}
            app={state.app}
          />,
          container
        );
      });
      await waitFor(() =>
        Boolean(container.querySelector("#chapter-btn-2.chapter-btn-current"))
      );
      // jsdom has no layout: the open book sits at the top, its chapters
      // just below it, and every other book further down.
      vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockReturnValue(
        document.body
      );
      const box = (top: number, bottom: number) =>
        ({
          top,
          bottom,
          left: 0,
          right: 100,
          width: 100,
          height: bottom - top,
        }) as DOMRect;
      vi.spyOn(
        HTMLElement.prototype,
        "getBoundingClientRect"
      ).mockImplementation(function (this: HTMLElement) {
        if (this.id === `booktab-${bookId}`) return box(0, 40);
        if (this.classList.contains("show-sidebar-chapter"))
          return box(50, 150);
        if (this.classList.contains("chapter-btn")) return box(60, 90);
        return box(200, 240);
      });
      const exodus = container.querySelector<HTMLElement>(
        `#booktab-${bookId}`
      )!;
      act(() => exodus.focus());
      return exodus;
    }
    const press = (key: string) =>
      act(() => {
        document.activeElement!.dispatchEvent(
          new KeyboardEvent("keydown", {
            key,
            bubbles: true,
            cancelable: true,
          })
        );
      });
    afterEach(() => vi.restoreAllMocks());

    it("leaves Alt+Left and Cmd+Left to the browser's Back, without moving the outline", async () => {
      await openExodus();
      act(() =>
        container.querySelector<HTMLElement>("#chapter-btn-3")!.focus()
      );
      const chapterBtn = document.activeElement;

      for (const modifier of ["altKey", "metaKey", "ctrlKey"] as const) {
        const event = new KeyboardEvent("keydown", {
          key: "ArrowLeft",
          [modifier]: true,
          bubbles: true,
          cancelable: true,
        });
        act(() => {
          document.activeElement!.dispatchEvent(event);
        });
        expect(event.defaultPrevented).toBe(false);
        expect(document.activeElement).toBe(chapterBtn);
      }
    });

    it("goes from an open book into its current chapter on Down, not to the next book", async () => {
      await openExodus();

      press("ArrowDown");

      expect(document.activeElement?.id).toBe("chapter-btn-2");
    });

    const clickTile = (id: string, detail: number) =>
      act(() => {
        container
          .querySelector<HTMLElement>(`#booktab-${id}`)!
          .dispatchEvent(
            new MouseEvent("click", { bubbles: true, detail } as MouseEventInit)
          );
      });

    it("keeps focus on a book opened with Enter, so Enter closes it and Down enters its chapters", async () => {
      await openExodus();
      const genesis = container.querySelector<HTMLElement>("#booktab-GEN")!;
      act(() => genesis.focus());

      clickTile("GEN", 0);
      await waitFor(() => genesis.getAttribute("aria-expanded") === "true");
      await new Promise((resolve) => setTimeout(resolve, 80));
      expect(document.activeElement).toBe(genesis);

      clickTile("GEN", 0);
      await waitFor(() => genesis.getAttribute("aria-expanded") === "false");
      expect(document.activeElement).toBe(genesis);
    });

    it("still moves focus into the chapters when a book is opened with the mouse", async () => {
      await openExodus();
      const genesis = container.querySelector<HTMLElement>("#booktab-GEN")!;
      act(() => genesis.focus());

      clickTile("GEN", 1);

      await waitFor(
        () => document.activeElement?.classList.contains("chapter-btn") ?? false
      );
    });

    it("tabs from the chapters to the next book, and Shift+Tab back to the open book", async () => {
      const exodus = await openExodus();
      press("ArrowDown");
      const tiles = Array.from(
        container.querySelectorAll<HTMLElement>("button.sidebar-itm")
      );
      const nextBook = tiles[tiles.indexOf(exodus) + 1]!;
      const pressTab = (shiftKey: boolean) =>
        act(() => {
          document.activeElement!.dispatchEvent(
            new KeyboardEvent("keydown", {
              key: "Tab",
              shiftKey,
              bubbles: true,
              cancelable: true,
            })
          );
        });

      pressTab(false);
      expect(document.activeElement).toBe(nextBook);

      act(() =>
        container.querySelector<HTMLElement>("#chapter-btn-2")!.focus()
      );
      pressTab(true);
      expect(document.activeElement).toBe(exodus);
    });

    it("scrolls a focused chapter into view with a row of room, not flush against the edge", async () => {
      await openExodus();
      const scroller = container.querySelector<HTMLElement>(".books-item")!;
      const scrollTo = vi.fn();
      scroller.style.overflowY = "auto";
      Object.defineProperty(scroller, "scrollTo", { value: scrollTo });
      Object.defineProperty(scroller, "scrollHeight", { value: 1000 });
      Object.defineProperty(scroller, "clientHeight", { value: 200 });
      // The scroller shows 0-200 and the chapter is 30 tall, sitting at 190-220:
      // it needs to move up by its own bottom plus one row of room (30).
      vi.spyOn(
        HTMLElement.prototype,
        "getBoundingClientRect"
      ).mockImplementation(function (this: HTMLElement) {
        const box = (top: number, bottom: number) =>
          ({
            top,
            bottom,
            left: 0,
            right: 100,
            width: 100,
            height: bottom - top,
          }) as DOMRect;
        if (this === scroller) return box(0, 200);
        if (this.id === "chapter-btn-5") return box(190, 220);
        return box(500, 530);
      });

      act(() =>
        container.querySelector<HTMLElement>("#chapter-btn-5")!.focus()
      );

      expect(scrollTo).toHaveBeenCalledWith({ top: 50, behavior: "auto" });
    });

    it("does not scroll the list when a chapter takes focus from a mouse press", async () => {
      await openExodus();
      const scroller = container.querySelector<HTMLElement>(".books-item")!;
      const scrollTo = vi.fn();
      scroller.style.overflowY = "auto";
      Object.defineProperty(scroller, "scrollTo", { value: scrollTo });
      Object.defineProperty(scroller, "scrollHeight", { value: 1000 });
      Object.defineProperty(scroller, "clientHeight", { value: 200 });
      vi.spyOn(
        HTMLElement.prototype,
        "getBoundingClientRect"
      ).mockImplementation(function (this: HTMLElement) {
        const box = (top: number, bottom: number) =>
          ({
            top,
            bottom,
            left: 0,
            right: 100,
            width: 100,
            height: bottom - top,
          }) as DOMRect;
        if (this === scroller) return box(0, 200);
        if (this.id === "chapter-btn-5") return box(190, 220);
        return box(500, 530);
      });
      const realMatches = Element.prototype.matches;
      vi.spyOn(Element.prototype, "matches").mockImplementation(function (
        this: Element,
        selector: string
      ) {
        return selector === ":focus-visible"
          ? false
          : realMatches.call(this, selector);
      });

      act(() =>
        container.querySelector<HTMLElement>("#chapter-btn-5")!.focus()
      );

      expect(scrollTo).not.toHaveBeenCalled();
    });

    it("runs the chapters right to left in an RTL translation: Left goes to the next chapter, and past the last one on to the next book", async () => {
      const exodus = await openExodus();
      const realComputedStyle = window.getComputedStyle.bind(window);
      vi.spyOn(window, "getComputedStyle").mockImplementation((el, pseudo) =>
        el.classList?.contains("show-sidebar-chapter")
          ? ({ direction: "rtl" } as CSSStyleDeclaration)
          : realComputedStyle(el, pseudo)
      );
      vi.spyOn(
        HTMLElement.prototype,
        "getBoundingClientRect"
      ).mockImplementation(function (this: HTMLElement) {
        const box = (top: number, left: number, w = 30) =>
          ({
            top,
            bottom: top + 30,
            left,
            right: left + w,
            width: w,
            height: 30,
          }) as DOMRect;
        if (this.id === "booktab-EXO") return box(0, 0, 210);
        const chapter = /^chapter-btn-(\d+)$/.exec(this.id);
        if (chapter) {
          const index = Number(chapter[1]) - 1;
          return box(60 + Math.floor(index / 7) * 30, (6 - (index % 7)) * 30);
        }
        return box(500, 0, 100);
      });
      const tiles = Array.from(
        container.querySelectorAll<HTMLElement>("button.sidebar-itm")
      );
      const nextBook = tiles[tiles.indexOf(exodus) + 1]!;
      const chapter = (n: number) =>
        container.querySelector<HTMLElement>(`#chapter-btn-${n}`)!;

      act(() => chapter(1).focus());
      press("ArrowLeft");
      expect(document.activeElement).toBe(chapter(2));

      act(() => chapter(40).focus());
      press("ArrowLeft");
      expect(document.activeElement).toBe(nextBook);
    });

    it("moves on to the next book from the end of the chapters, but not from the middle", async () => {
      const exodus = await openExodus();
      const tiles = Array.from(
        container.querySelectorAll<HTMLElement>("button.sidebar-itm")
      );
      const nextBook = tiles[tiles.indexOf(exodus) + 1]!;
      const chapter = (n: number) =>
        container.querySelector<HTMLElement>(`#chapter-btn-${n}`)!;

      // Right from a chapter that isn't the last one stays put.
      act(() => chapter(2).focus());
      press("ArrowRight");
      expect(document.activeElement).toBe(chapter(2));

      // Right from the last chapter, or Down from the last row, goes on.
      act(() => chapter(40).focus());
      press("ArrowRight");
      expect(document.activeElement).toBe(nextBook);
      act(() => chapter(40).focus());
      press("ArrowDown");
      expect(document.activeElement).toBe(nextBook);

      // Left from the first chapter goes back to the open book.
      act(() => chapter(1).focus());
      press("ArrowLeft");
      expect(document.activeElement).toBe(exodus);
    });

    it("wraps Tab from the chapters of the last book to the first Tab stop in the panel", async () => {
      await openExodus("MAT");
      act(() =>
        container.querySelector<HTMLElement>("#chapter-btn-2")!.focus()
      );
      const panel = container.querySelector<HTMLElement>(".sb-selector-panel")!;
      const firstStop = panel.querySelector<HTMLElement>(FOCUSABLE_SELECTOR)!;

      const event = new KeyboardEvent("keydown", {
        key: "Tab",
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        document.activeElement!.dispatchEvent(event);
      });

      expect(event.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(firstStop);
    });

    it("scrolls the next book into view when Tab moves to it from the chapters", async () => {
      const exodus = await openExodus();
      press("ArrowDown");
      const tiles = Array.from(
        container.querySelectorAll<HTMLElement>("button.sidebar-itm")
      );
      const nextBook = tiles[tiles.indexOf(exodus) + 1]!;
      const scroller = nextBook.closest<HTMLElement>(".books-item")!;
      const scrollTo = vi.fn();
      scroller.style.overflowY = "auto";
      Object.defineProperty(scroller, "scrollTo", { value: scrollTo });
      Object.defineProperty(scroller, "scrollHeight", { value: 1000 });
      Object.defineProperty(scroller, "clientHeight", { value: 200 });
      // The scroller shows 0-200 and the next book sits at 190-220, half out
      // of view.
      vi.spyOn(
        HTMLElement.prototype,
        "getBoundingClientRect"
      ).mockImplementation(function (this: HTMLElement) {
        const box = (top: number, bottom: number) =>
          ({
            top,
            bottom,
            left: 0,
            right: 100,
            width: 100,
            height: bottom - top,
          }) as DOMRect;
        if (this === scroller) return box(0, 200);
        if (this === nextBook) return box(190, 220);
        return box(60, 90);
      });

      act(() => {
        document.activeElement!.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Tab",
            bubbles: true,
            cancelable: true,
          })
        );
      });

      expect(document.activeElement).toBe(nextBook);
      expect(scrollTo).toHaveBeenCalledWith({ top: 50, behavior: "auto" });
    });

    it("goes on to the next book from the last chapter even when the last row is not full", async () => {
      const exodus = await openExodus();
      // Seven chapters to a row: 40 chapters leave five in the last row, so
      // the nearest item to the right of chapter 40 is chapter 35 above it.
      vi.spyOn(
        HTMLElement.prototype,
        "getBoundingClientRect"
      ).mockImplementation(function (this: HTMLElement) {
        const box = (top: number, left: number, w = 30) =>
          ({
            top,
            bottom: top + 30,
            left,
            right: left + w,
            width: w,
            height: 30,
          }) as DOMRect;
        if (this.id === "booktab-EXO") return box(0, 0, 100);
        const chapter = /^chapter-btn-(\d+)$/.exec(this.id);
        if (chapter) {
          const index = Number(chapter[1]) - 1;
          return box(60 + Math.floor(index / 7) * 30, (index % 7) * 30);
        }
        return box(500, 0, 100);
      });
      const tiles = Array.from(
        container.querySelectorAll<HTMLElement>("button.sidebar-itm")
      );
      const nextBook = tiles[tiles.indexOf(exodus) + 1]!;
      act(() =>
        container.querySelector<HTMLElement>("#chapter-btn-40")!.focus()
      );

      press("ArrowRight");

      expect(document.activeElement).toBe(nextBook);
    });

    it("goes back from the top row of chapters to the book on Up", async () => {
      const exodus = await openExodus();
      press("ArrowDown");
      expect(document.activeElement?.id).toBe("chapter-btn-2");

      press("ArrowUp");

      expect(document.activeElement).toBe(exodus);
    });
  });

  describe("scrolling to the current chapter on open", () => {
    afterEach(() => vi.restoreAllMocks());

    // jsdom has no layout: a 400px tall scroller holding a 40px chapter at
    // `chapterTop`, with scrollTo recorded.
    async function openAt(chapterTop: number) {
      const scrollTo = vi.fn();
      Object.defineProperty(HTMLElement.prototype, "scrollTo", {
        value: scrollTo,
        configurable: true,
      });
      vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(
        function (this: Element) {
          return this.classList.contains("books-item") ? 2000 : 0;
        }
      );
      vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(
        function (this: Element) {
          return this.classList.contains("books-item") ? 400 : 0;
        }
      );
      vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockReturnValue(
        document.body
      );
      const realComputedStyle = window.getComputedStyle.bind(window);
      vi.spyOn(window, "getComputedStyle").mockImplementation((el, pseudo) =>
        el.classList.contains("books-item")
          ? ({ overflowY: "auto" } as CSSStyleDeclaration)
          : realComputedStyle(el, pseudo)
      );
      vi.spyOn(
        HTMLElement.prototype,
        "getBoundingClientRect"
      ).mockImplementation(function (this: HTMLElement) {
        const box = (top: number, height: number) =>
          ({
            top,
            height,
            bottom: top + height,
            left: 0,
            right: 100,
            width: 100,
          }) as DOMRect;
        if (this.classList.contains("books-item")) return box(0, 400);
        if (this.id === "chapter-btn-2") return box(chapterTop, 40);
        if (this.id === "booktab-EXO") return box(100, 40);
        return box(0, 0);
      });

      const { selectorState, bibleDataManager, state, slot } =
        await createSelectorFixture({ open: false });
      await slot.tab!.readingState.selectChapter("EXO", 2);
      await selectorState.setOpen(true, slot);
      act(() => {
        render(
          <BibleSelector
            isOpen={true}
            onClose={vi.fn()}
            selectorState={selectorState}
            bibleDataManager={bibleDataManager}
            app={state.app}
          />,
          container
        );
      });
      // The open effect focuses the chapter and then places the view, in one go.
      await waitFor(() => document.activeElement?.id === "chapter-btn-2");
      return scrollTo;
    }

    it("leaves the view alone when the current chapter is already showing", async () => {
      const scrollTo = await openAt(150);

      expect(scrollTo).not.toHaveBeenCalled();
    });

    it("keeps the book's own tile in view when it is reopened with Enter, even if the current chapter is far off", async () => {
      const scrollTo = await openAt(900);
      scrollTo.mockClear();
      const tile = container.querySelector<HTMLElement>("#booktab-EXO")!;
      const enter = () =>
        act(() => {
          tile.dispatchEvent(
            new MouseEvent("click", { bubbles: true, detail: 0 })
          );
        });
      act(() => tile.focus());

      enter();
      await waitFor(() => tile.getAttribute("aria-expanded") === "false");
      enter();
      await waitFor(() => tile.getAttribute("aria-expanded") === "true");
      await new Promise((resolve) => setTimeout(resolve, 100));

      expect(document.activeElement).toBe(tile);
      expect(scrollTo).not.toHaveBeenCalled();
    });

    it("scrolls the current chapter to the middle when it is out of view", async () => {
      const scrollTo = await openAt(900);

      // Chapter centre 920, scroller centre 200.
      expect(scrollTo).toHaveBeenCalledWith({ top: 720, behavior: "auto" });
    });
  });

  it("sets dir to match selected translation text direction", async () => {
    const { selectorState, bibleDataManager, state } =
      await createSelectorFixture();

    act(() => {
      if (selectorState.selectedTranslationBooks.value) {
        selectorState.selectedTranslationBooks.value = {
          ...selectorState.selectedTranslationBooks.value,
          translation: {
            ...selectorState.selectedTranslationBooks.value.translation,
            textDirection: "rtl",
          },
        };
      }
    });

    act(() => {
      render(
        <BibleSelector
          isOpen={true}
          onClose={vi.fn()}
          selectorState={selectorState}
          bibleDataManager={bibleDataManager}
          app={state.app}
        />,
        container
      );
    });

    await waitFor(() => Boolean(container.querySelector(".books-container")));

    const booksContainer = container.querySelector(
      ".books-container"
    ) as HTMLDivElement | null;

    expect(booksContainer).not.toBeNull();
    expect(booksContainer?.getAttribute("dir")).toBe("rtl");
  });

  it("displays all old and new testament books", async () => {
    const { selectorState, bibleDataManager, state } =
      await createSelectorFixture();

    act(() => {
      render(
        <BibleSelector
          isOpen={true}
          onClose={vi.fn()}
          selectorState={selectorState}
          bibleDataManager={bibleDataManager}
          app={state.app}
        />,
        container
      );
    });

    await waitFor(() => Boolean(container.querySelector("#booktab-GEN")));
    await waitFor(() => Boolean(container.querySelector("#booktab-EXO")));
    await waitFor(() => Boolean(container.querySelector("#booktab-MAT")));

    const text = container.textContent ?? "";
    expect(text).toContain("Genesis");
    expect(text).toContain("Exodus");
    expect(text).toContain("Matthew");
  });

  it("names the testament dropdown and changes the testament when one is chosen", async () => {
    const { selectorState, bibleDataManager, state } =
      await createSelectorFixture();

    act(() => {
      render(
        <BibleSelector
          isOpen={true}
          onClose={vi.fn()}
          selectorState={selectorState}
          bibleDataManager={bibleDataManager}
          app={state.app}
        />,
        container
      );
    });

    await waitFor(() => Boolean(container.querySelector("#booktab-GEN")));
    const dropdown = container.querySelector<HTMLElement>(
      '[role="combobox"][aria-label="Testament"]'
    );
    expect(dropdown).not.toBeNull();
    act(() => dropdown!.click());
    expect(
      Array.from(container.querySelectorAll("[role='option']")).map(
        (option) => option.textContent
      )
    ).toEqual(expect.arrayContaining(["Old Testament", "New Testament"]));

    act(() =>
      Array.from(container.querySelectorAll<HTMLElement>("[role='option']"))
        .find((option) => option.textContent === "New Testament")!
        .click()
    );

    expect(selectorState.selectedTestament.value).toBe(1);
  });

  it("clicking a chapter selects it", async () => {
    const { selectorState, selectChapter, bibleDataManager, state } =
      await createSelectorFixture();

    act(() => {
      render(
        <BibleSelector
          isOpen={true}
          onClose={vi.fn()}
          selectorState={selectorState}
          bibleDataManager={bibleDataManager}
          app={state.app}
        />,
        container
      );
    });

    // Current reading position (GEN) is auto-expanded on open — only click
    // the book row when chapters are not already visible.
    await waitFor(() => Boolean(container.querySelector("#booktab-GEN")));

    if (selectorState.bookData.value?.id !== "GEN") {
      const genesisButton = Array.from(
        container.querySelectorAll("#booktab-GEN")
      )[0] as HTMLDivElement | undefined;

      expect(genesisButton).toBeDefined();

      act(() => {
        genesisButton?.dispatchEvent(
          new MouseEvent("click", { bubbles: true })
        );
      });
    }

    await waitFor(() =>
      Array.from(container.querySelectorAll(".chapter-btn")).some(
        (button) => button.textContent?.trim() === "2"
      )
    );

    const chapterTwoButton = Array.from(
      container.querySelectorAll(".chapter-btn")
    ).find((button) => button.textContent?.trim() === "2") as
      | HTMLButtonElement
      | undefined;

    expect(chapterTwoButton).toBeDefined();

    act(() => {
      chapterTwoButton?.dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });

    await waitFor(() => selectChapter.mock.calls.length > 0);
    expect(selectChapter).toHaveBeenCalledWith("GEN", 2);
  });

  it("clicking on a book updates the expanded book state", async () => {
    const { selectorState, bibleDataManager, state } =
      await createSelectorFixture();

    act(() => {
      render(
        <BibleSelector
          isOpen={true}
          onClose={vi.fn()}
          selectorState={selectorState}
          bibleDataManager={bibleDataManager}
          app={state.app}
        />,
        container
      );
    });

    await waitFor(() => Boolean(container.querySelector("#booktab-EXO")));

    const exodusButton = Array.from(
      container.querySelectorAll("#booktab-EXO")
    )[0] as HTMLDivElement | undefined;

    expect(exodusButton).toBeDefined();

    act(() => {
      exodusButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    await waitFor(() => selectorState.bookData.value?.id === "EXO");

    expect(selectorState.bookData.value?.id).toBe("EXO");
    expect(container.querySelectorAll(".chapter-btn").length).toBeGreaterThan(
      0
    );
  });

  it("renders all chapters for the selected book", async () => {
    const { selectorState, bibleDataManager, state } =
      await createSelectorFixture();

    act(() => {
      render(
        <BibleSelector
          isOpen={true}
          onClose={vi.fn()}
          selectorState={selectorState}
          bibleDataManager={bibleDataManager}
          app={state.app}
        />,
        container
      );
    });

    await waitFor(() => Boolean(container.querySelector("#booktab-EXO")));

    const exodusButton = container.querySelector(
      "#booktab-EXO"
    ) as HTMLDivElement | null;
    expect(exodusButton).not.toBeNull();

    act(() => {
      exodusButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    await waitFor(() => selectorState.bookData.value?.id === "EXO");
    await waitFor(
      () => container.querySelectorAll(".chapter-btn").length === 40
    );

    const chapterNumbers = Array.from(
      container.querySelectorAll(".chapter-btn")
    )
      .map((button) => Number(button.textContent?.trim()))
      .filter((chapter) => Number.isFinite(chapter));

    expect(chapterNumbers).toEqual(
      Array.from({ length: 40 }, (_, index) => index + 1)
    );
  });

  it("changing the search input sets the search", async () => {
    const { selectorState, setSearch, bibleDataManager, state } =
      await createSelectorFixture();

    act(() => {
      render(
        <BibleSelector
          isOpen={true}
          onClose={vi.fn()}
          selectorState={selectorState}
          bibleDataManager={bibleDataManager}
          app={state.app}
        />,
        container
      );
    });

    const searchInput = container.querySelector(
      'input[placeholder="Search books..."]'
    ) as HTMLInputElement | null;

    expect(searchInput).not.toBeNull();

    act(() => {
      if (!searchInput) {
        return;
      }
      searchInput.value = "exo";
      searchInput.dispatchEvent(new Event("input", { bubbles: true }));
      searchInput.dispatchEvent(new Event("change", { bubbles: true }));
    });

    expect(setSearch).toHaveBeenCalledWith("exo");
    expect(selectorState.search.value).toBe("exo");
  });

  it("entering gen 10 and pressing Enter selects Genesis chapter 10", async () => {
    const responses = {
      ...createDefaultManagerResponseMap(),
      [makeUrl("/api/AAB/GEN/10.json")]: createResponse(
        makeChapter(aabBooks, "GEN", 10)
      ),
    };

    const state = await createTestSeedBibleState({ responses });
    const slot = state.tabsLayout.slots.value[0] as TabSlot;
    if (!slot) {
      throw new Error("Expected an initial slot.");
    }
    await state.selector.setOpen(true, slot);

    const { selectorState, bibleDataManager } = {
      selectorState: state.selector,
      bibleDataManager: state.bibleData,
    };

    act(() => {
      render(
        <BibleSelector
          isOpen={true}
          onClose={vi.fn()}
          selectorState={selectorState}
          bibleDataManager={bibleDataManager}
          app={state.app}
        />,
        container
      );
    });

    const searchInput = container.querySelector(
      'input[placeholder="Search books..."]'
    ) as HTMLInputElement | null;

    expect(searchInput).not.toBeNull();

    await act(async () => {
      if (!searchInput) {
        return;
      }
      searchInput.value = "gen 10";
      searchInput.dispatchEvent(new Event("input", { bubbles: true }));
      searchInput.dispatchEvent(new Event("change", { bubbles: true }));
      await Promise.resolve();
    });

    await waitFor(() => selectorState.search.value === "gen 10");
    await waitFor(() => selectorState.selectedTranslationId.value === "AAB");
    await waitFor(
      () => selectorState.selectedTestamentData.value?.length === 1
    );

    await act(async () => {
      selectorState.handleEnter();
      await Promise.resolve();
    });

    await waitFor(() => slot.tab?.readingState.bookId.value === "GEN");
    await waitFor(() => slot.tab?.readingState.chapterNumber.value === 10);

    expect(slot.tab?.readingState.bookId.value).toBe("GEN");
    expect(slot.tab?.readingState.chapterNumber.value).toBe(10);
    expect(selectorState.isOpen.value).toBe(false);
  });

  it("entering {bookName} 1 and pressing Enter selects the matching book chapter 1", async () => {
    const responses = {
      ...createDefaultManagerResponseMap(),
      [makeUrl("/api/AAB/EXO/1.json")]: createResponse(
        makeChapter(aabBooks, "EXO", 1)
      ),
      [makeUrl("/api/AAB/MAT/1.json")]: createResponse(
        makeChapter(aabBooks, "MAT", 1)
      ),
    };

    const cases = [
      { bookName: "Genesis", expectedBookId: "GEN" },
      { bookName: "Exodus", expectedBookId: "EXO" },
      { bookName: "Matthew", expectedBookId: "MAT" },
    ];

    for (const testCase of cases) {
      const state = await createTestSeedBibleState({ responses });
      const slot = state.tabsLayout.slots.value[0] as TabSlot;
      if (!slot) {
        throw new Error("Expected an initial slot.");
      }
      await state.selector.setOpen(true, slot);

      const { selectorState, bibleDataManager } = {
        selectorState: state.selector,
        bibleDataManager: state.bibleData,
      };

      act(() => {
        render(
          <BibleSelector
            isOpen={true}
            onClose={vi.fn()}
            selectorState={selectorState}
            bibleDataManager={bibleDataManager}
            app={state.app}
          />,
          container
        );
      });

      await waitFor(() => Boolean(container.querySelector("#booktab-GEN")));

      const searchInput = container.querySelector(
        'input[placeholder="Search books..."]'
      ) as HTMLInputElement | null;

      expect(searchInput).not.toBeNull();

      await act(async () => {
        if (!searchInput) {
          return;
        }
        searchInput.value = `${testCase.bookName} 1`;
        searchInput.dispatchEvent(new Event("input", { bubbles: true }));
        searchInput.dispatchEvent(new Event("change", { bubbles: true }));
        await Promise.resolve();
      });

      await waitFor(
        () => selectorState.search.value === `${testCase.bookName} 1`
      );
      await waitFor(() => selectorState.selectedTranslationId.value === "AAB");
      await waitFor(
        () => selectorState.selectedTestamentData.value?.length === 1
      );

      await act(async () => {
        selectorState.handleEnter();
        await Promise.resolve();
      });

      await waitFor(
        () => slot.tab?.readingState.bookId.value === testCase.expectedBookId
      );
      await waitFor(() => slot.tab?.readingState.chapterNumber.value === 1);

      expect(slot.tab?.readingState.bookId.value).toBe(testCase.expectedBookId);
      expect(slot.tab?.readingState.chapterNumber.value).toBe(1);
      expect(selectorState.isOpen.value).toBe(false);

      render(null, container);
    }
  });

  it("breaks Psalms into 1 Psalms through 5 Psalms with expected chapter ranges", async () => {
    const psalmsBooks = {
      ...aabBooks,
      books: [
        ...aabBooks.books.filter((book) => book.id !== "MAT"),
        {
          id: "PSA",
          name: "Psalms",
          commonName: "Psalms",
          title: null,
          order: 19,
          numberOfChapters: 150,
          firstChapterNumber: 1,
          firstChapterApiLink: "/api/AAB/PSA/1.json",
          lastChapterNumber: 150,
          lastChapterApiLink: "/api/AAB/PSA/150.json",
          totalNumberOfVerses: 2461,
        },
        ...aabBooks.books.filter((book) => book.id === "MAT"),
      ],
    };
    const responses = {
      ...createDefaultManagerResponseMap(),
      [makeUrl("/api/AAB/books.json")]: createResponse(psalmsBooks),
    };

    const state = await createTestSeedBibleState({ responses });
    const slot = state.tabsLayout.slots.value[0] as TabSlot;
    if (!slot) {
      throw new Error("Expected an initial slot.");
    }
    await state.selector.setOpen(true, slot);

    const { selectorState, bibleDataManager } = {
      selectorState: state.selector,
      bibleDataManager: state.bibleData,
    };

    act(() => {
      render(
        <BibleSelector
          isOpen={true}
          onClose={vi.fn()}
          selectorState={selectorState}
          bibleDataManager={bibleDataManager}
          app={state.app}
        />,
        container
      );
    });

    await waitFor(() => Boolean(container.querySelector("#booktab-PSA")));

    const psalmsButton = container.querySelector(
      "#booktab-PSA"
    ) as HTMLDivElement | null;
    expect(psalmsButton).not.toBeNull();

    act(() => {
      psalmsButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    await waitFor(() => container.querySelectorAll(".psalms-btn").length === 5);

    const getPsalmSectionButton = (sectionName: string): HTMLButtonElement => {
      const button = Array.from(container.querySelectorAll(".psalms-btn")).find(
        (element) => element.textContent?.trim() === sectionName
      ) as HTMLButtonElement | undefined;

      if (!button) {
        throw new Error(`Could not find Psalms section button: ${sectionName}`);
      }

      return button;
    };

    const isSectionActive = (sectionName: string): boolean =>
      getPsalmSectionButton(sectionName).classList.contains(
        "sidebar-selected-itm"
      );

    const setActiveSectionOnly = async (sectionName: string): Promise<void> => {
      const sections = [
        "1 Psalms",
        "2 Psalms",
        "3 Psalms",
        "4 Psalms",
        "5 Psalms",
      ];

      for (const section of sections) {
        const shouldBeActive = section === sectionName;
        const currentlyActive = isSectionActive(section);
        if (shouldBeActive !== currentlyActive) {
          act(() => {
            getPsalmSectionButton(section).dispatchEvent(
              new MouseEvent("click", { bubbles: true })
            );
          });

          await waitFor(() => isSectionActive(section) === shouldBeActive);
        }
      }

      await waitFor(() =>
        sections.every(
          (section) => isSectionActive(section) === (section === sectionName)
        )
      );
    };

    const getVisibleChapterNumbers = (): number[] => {
      return Array.from(container.querySelectorAll(".chapter-btn"))
        .filter(
          (button) => (button as HTMLButtonElement).style.display !== "none"
        )
        .map((button) => Number(button.textContent?.trim()))
        .filter((chapter) => Number.isFinite(chapter));
    };

    const expectVisibleChapterRange = async (
      sectionName: string,
      startChapter: number,
      endChapter: number
    ): Promise<void> => {
      await setActiveSectionOnly(sectionName);

      const expected = Array.from(
        { length: endChapter - startChapter + 1 },
        (_, index) => startChapter + index
      );
      expect(getVisibleChapterNumbers()).toEqual(expected);
    };

    await expectVisibleChapterRange("1 Psalms", 1, 41);
    await expectVisibleChapterRange("2 Psalms", 42, 72);
    await expectVisibleChapterRange("3 Psalms", 73, 89);
    await expectVisibleChapterRange("4 Psalms", 90, 106);
    await expectVisibleChapterRange("5 Psalms", 107, 150);
  });
  it("desktop All Books keeps OT and NT visible when an Apocrypha book is expanded", async () => {
    const { selectorState, bibleDataManager, state } =
      await createSelectorFixture({
        responses: {
          [makeUrl("/api/AAB/books.json")]: createResponse({
            ...aabBooks,
            books: [
              ...aabBooks.books,
              edgeCaseBooks.books.find((book) => book.id === "TOB")!,
            ],
          }),
        },
      });
    // All Books
    selectorState.localSelectedTestament.value = 2;

    // Expand the Apocrypha book TOB (Tobit)
    selectorState.expandedBookId.value = "TOB";

    // Make sure Tobit was actually loaded.
    await waitFor(() => selectorState.bookData.value?.id === "TOB");

    act(() => {
      render(
        <BibleSelector
          isOpen={true}
          onClose={vi.fn()}
          selectorState={selectorState}
          bibleDataManager={bibleDataManager}
          app={state.app}
        />,
        container
      );
    });

    await waitFor(() => Boolean(container.querySelector(".books-container")));

    const text = container.textContent ?? "";

    expect(text).toContain("Old Testament");
    expect(text).toContain("New Testament");

    // Apocrypha is not rendered as a separate grid on desktop All Books.
    expect(text).not.toContain("Tobit");

    // No chapter panel should be open for the Apocrypha book.
    expect(container.querySelector(".show-sidebar-chapter")).toBeNull();
  });
  it("mobile All Books shows the Apocrypha section after the New Testament", async () => {
    const { selectorState, bibleDataManager, state } =
      await createSelectorFixture({
        responses: {
          [makeUrl("/api/AAB/books.json")]: createResponse({
            ...aabBooks,
            books: [
              ...aabBooks.books,
              edgeCaseBooks.books.find((book) => book.id === "TOB")!,
            ],
          }),
        },
      });

    (state.app.viewportWidth as unknown as { value: number }).value =
      MOBILE_BREAKPOINT;

    selectorState.localSelectedTestament.value = 2;

    act(() => {
      render(
        <BibleSelector
          isOpen={true}
          onClose={vi.fn()}
          selectorState={selectorState}
          bibleDataManager={bibleDataManager}
          app={state.app}
        />,
        container
      );
    });

    await waitFor(() => Boolean(container.querySelector(".books-container")));

    const text = container.textContent ?? "";

    expect(text).toContain("Old Testament");
    expect(text).toContain("New Testament");
    expect(text).toContain("Apocrypha");
    expect(text).not.toContain("Extrabiblical Writings");
  });

  // A phone held sideways is wider than the breakpoint but keeps the mobile
  // layout, which hides the desktop testament menu. The Apocrypha has to stay
  // reachable from the mobile list instead.
  it("shows the Apocrypha section on a phone held sideways", async () => {
    const { selectorState, bibleDataManager, state } =
      await createSelectorFixture({
        responses: {
          [makeUrl("/api/AAB/books.json")]: createResponse({
            ...aabBooks,
            books: [
              ...aabBooks.books,
              edgeCaseBooks.books.find((book) => book.id === "TOB")!,
            ],
          }),
        },
      });

    stubViewport(SIDEWAYS_PHONE);
    state.app.applyViewport();
    expect(state.app.viewportWidth.value).toBeGreaterThan(MOBILE_BREAKPOINT);

    selectorState.localSelectedTestament.value = 2;

    act(() => {
      render(
        <BibleSelector
          isOpen={true}
          onClose={vi.fn()}
          selectorState={selectorState}
          bibleDataManager={bibleDataManager}
          app={state.app}
        />,
        container
      );
    });

    await waitFor(() => Boolean(container.querySelector(".books-container")));

    const text = container.textContent ?? "";

    expect(text).toContain("Old Testament");
    expect(text).toContain("New Testament");
    // The mobile list's own section, not the desktop testament menu (which
    // also says "Apocrypha", but isn't shown in the mobile layout).
    const sectionTitles = Array.from(
      container.querySelectorAll(".testament-title"),
      (title) => title.textContent ?? ""
    );
    expect(sectionTitles.some((title) => title.includes("Apocrypha"))).toBe(
      true
    );
    expect(container.querySelector(".dropdown")).toBeNull();
  });

  it("desktop Apocrypha filter shows the info button and opens the About Apocrypha popup", async () => {
    const { selectorState, bibleDataManager, state } =
      await createSelectorFixture();

    // Apocrypha filter
    selectorState.localSelectedTestament.value = 3;

    act(() => {
      render(
        withWindows(
          state,
          <BibleSelector
            isOpen={true}
            onClose={vi.fn()}
            selectorState={selectorState}
            bibleDataManager={bibleDataManager}
            app={state.app}
          />
        ),
        container
      );
    });

    await waitFor(() => Boolean(container.querySelector(".testament-title")));

    const infoButton = container.querySelector(
      'button[aria-label="About the Apocrypha"]'
    ) as HTMLButtonElement | null;

    expect(infoButton).not.toBeNull();

    act(() => {
      infoButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    await waitFor(() => Boolean(document.querySelector("#apocrypha-info")));

    expect(document.body.textContent).toContain("About the Apocrypha");
  });

  it("closes the Apocrypha info popup with the close button", async () => {
    const { selectorState, bibleDataManager, state } =
      await createSelectorFixture();

    selectorState.localSelectedTestament.value = 3;

    act(() => {
      render(
        withWindows(
          state,
          <BibleSelector
            isOpen={true}
            onClose={vi.fn()}
            selectorState={selectorState}
            bibleDataManager={bibleDataManager}
            app={state.app}
          />
        ),
        container
      );
    });

    await waitFor(() =>
      Boolean(
        container.querySelector('button[aria-label="About the Apocrypha"]')
      )
    );

    const infoButton = container.querySelector(
      'button[aria-label="About the Apocrypha"]'
    ) as HTMLButtonElement | null;

    expect(infoButton).not.toBeNull();

    act(() => {
      infoButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    await waitFor(() => Boolean(document.querySelector("#apocrypha-info")));

    expect(document.body.textContent).toContain("About the Apocrypha");

    const closeButton = apocryphaWindow()?.querySelector(
      'button[aria-label="Close"]'
    ) as HTMLButtonElement | null;

    expect(closeButton).not.toBeNull();

    act(() => {
      closeButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    await waitFor(() => !document.querySelector("#apocrypha-info"));

    expect(document.querySelector("#apocrypha-info")).toBeNull();
  });
  it("keeps the Apocrypha info popup open when clicking inside the popup content", async () => {
    const onClose = vi.fn();

    const { selectorState, bibleDataManager, state } =
      await createSelectorFixture();

    selectorState.localSelectedTestament.value = 3;

    act(() => {
      render(
        withWindows(
          state,
          <BibleSelector
            isOpen={true}
            onClose={onClose}
            selectorState={selectorState}
            bibleDataManager={bibleDataManager}
            app={state.app}
          />
        ),
        container
      );
    });

    await waitFor(() =>
      Boolean(
        container.querySelector('button[aria-label="About the Apocrypha"]')
      )
    );

    const infoButton = container.querySelector(
      'button[aria-label="About the Apocrypha"]'
    ) as HTMLButtonElement | null;

    expect(infoButton).not.toBeNull();

    act(() => {
      infoButton?.click();
    });

    await waitFor(() => Boolean(document.querySelector("#apocrypha-info")));

    const content = document.querySelector(
      ".sb-apocrypha-info-content"
    ) as HTMLElement | null;

    expect(content).not.toBeNull();

    act(() => {
      content?.click();
    });

    expect(document.querySelector("#apocrypha-info")).not.toBeNull();

    expect(onClose).not.toHaveBeenCalled();
  });
  it("closes only the Apocrypha info popup when clicking the backdrop", async () => {
    const onClose = vi.fn();

    const { selectorState, bibleDataManager, state } =
      await createSelectorFixture();

    selectorState.localSelectedTestament.value = 3;

    act(() => {
      render(
        withWindows(
          state,
          <BibleSelector
            isOpen={true}
            onClose={onClose}
            selectorState={selectorState}
            bibleDataManager={bibleDataManager}
            app={state.app}
          />
        ),
        container
      );
    });

    await waitFor(() =>
      Boolean(
        container.querySelector('button[aria-label="About the Apocrypha"]')
      )
    );

    const infoButton = container.querySelector(
      'button[aria-label="About the Apocrypha"]'
    ) as HTMLButtonElement | null;

    expect(infoButton).not.toBeNull();

    act(() => {
      infoButton?.click();
    });

    await waitFor(() => Boolean(document.querySelector("#apocrypha-info")));

    const backdrop = document.querySelector(
      ".sb-dialog-backdrop"
    ) as HTMLElement | null;

    expect(backdrop).not.toBeNull();

    act(() => {
      backdrop?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      backdrop?.click();
    });

    await waitFor(() => !document.querySelector("#apocrypha-info"));

    expect(document.querySelector("#apocrypha-info")).toBeNull();

    expect(onClose).not.toHaveBeenCalled();
  });

  it("opens the Apocrypha info popup as a bottom sheet on a phone", async () => {
    const { selectorState, bibleDataManager, state } =
      await createSelectorFixture({
        responses: {
          [makeUrl("/api/AAB/books.json")]: createResponse({
            ...aabBooks,
            books: [
              ...aabBooks.books,
              edgeCaseBooks.books.find((book) => book.id === "TOB")!,
            ],
          }),
        },
      });

    (state.app.viewportWidth as unknown as { value: number }).value =
      MOBILE_BREAKPOINT;
    selectorState.localSelectedTestament.value = 2;

    act(() => {
      render(
        withWindows(
          state,
          <BibleSelector
            isOpen={true}
            onClose={vi.fn()}
            selectorState={selectorState}
            bibleDataManager={bibleDataManager}
            app={state.app}
          />
        ),
        container
      );
    });

    await waitFor(() =>
      Boolean(
        container.querySelector('button[aria-label="About the Apocrypha"]')
      )
    );

    act(() => {
      container
        .querySelector<HTMLButtonElement>(
          'button[aria-label="About the Apocrypha"]'
        )!
        .click();
    });

    await waitFor(() => Boolean(document.querySelector("#apocrypha-info")));

    expect(apocryphaWindow()?.classList.contains("sb-bottom-sheet")).toBe(true);
    expect(apocryphaWindow()?.getAttribute("aria-label")).toBe(
      "About the Apocrypha"
    );
  });

  it("closes the Apocrypha info popup when the selector closes, and keeps it closed on the next open", async () => {
    const { selectorState, bibleDataManager, state, slot } =
      await createSelectorFixture();

    selectorState.localSelectedTestament.value = 3;

    // Reads the open state the way the app does, so closing the selector (as
    // the browser's Back button does, through `?selector=open`) re-renders it.
    const Host = () =>
      withWindows(
        state,
        <BibleSelector
          isOpen={selectorState.isOpen.value}
          onClose={() => {}}
          selectorState={selectorState}
          bibleDataManager={bibleDataManager}
          app={state.app}
        />
      );

    act(() => {
      render(<Host />, container);
    });

    await waitFor(() =>
      Boolean(
        container.querySelector('button[aria-label="About the Apocrypha"]')
      )
    );

    act(() => {
      container
        .querySelector<HTMLButtonElement>(
          'button[aria-label="About the Apocrypha"]'
        )!
        .click();
    });

    await waitFor(() => Boolean(document.querySelector("#apocrypha-info")));

    await act(async () => {
      await selectorState.setOpen(false);
    });

    expect(document.querySelector('[role="dialog"]')).toBeNull();

    await act(async () => {
      await selectorState.setOpen(true, slot);
    });

    await waitFor(() =>
      Boolean(
        container.querySelector('button[aria-label="About the Apocrypha"]')
      )
    );
    expect(document.querySelector("#apocrypha-info")).toBeNull();
  });
});

describe("BibleSelector translation selector", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    // The mocked Bible API responses are keyed to the free-use endpoint, so
    // opt into it via the URL (the app otherwise defaults to the private one).
    jsdom.reconfigure({ url: "https://seedbible.org/?useFreeBibleAPI" });

    // The data manager persists per-translation endpoints to localStorage;
    // clear it so state does not leak between tests.
    localStorage.clear();

    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  function makeTranslation(
    id: string,
    languageEnglishName: string,
    numberOfBooks = 66
  ): Translation {
    return {
      id,
      name: `${id} Bible`,
      englishName: `${id} Bible`,
      languageEnglishName,
      website: "https://example.com",
      licenseUrl: "https://example.com/license",
      shortName: id,
      language: languageEnglishName.slice(0, 3).toLowerCase(),
      textDirection: "ltr",
      availableFormats: ["json"],
      listOfBooksApiLink: `/api/${id}/books.json`,
      numberOfBooks,
      totalNumberOfChapters: 1189,
      totalNumberOfVerses: 31102,
    };
  }

  it("displays translations grouped by language", async () => {
    const { selectorState, bibleDataManager, state } =
      await createSelectorFixture();

    act(() => {
      render(
        <BibleSelector
          isOpen={true}
          onClose={vi.fn()}
          selectorState={selectorState}
          bibleDataManager={bibleDataManager}
          app={state.app}
        />,
        container
      );
    });

    act(() => {
      setAvailableTranslations(
        [
          makeTranslation("AAB", "English"),
          makeTranslation("NIV", "English"),
          makeTranslation("RVR", "Spanish"),
        ],
        bibleDataManager
      );
      selectorState.selectingTranslation.value = true;
    });

    await waitFor(() =>
      Boolean(container.querySelector(".sb-translation-list"))
    );

    const items = Array.from(
      container.querySelectorAll(".sb-translation-list-language")
    );
    const labels = items.map((el) => el.textContent?.trim().toLowerCase());
    expect(labels.some((l) => l?.includes("english"))).toBe(true);
    expect(labels.some((l) => l?.includes("spanish"))).toBe(true);
  });

  it("keeps Tab inside the translation list and returns focus to the chip on Escape", async () => {
    const { selectorState, bibleDataManager, state } =
      await createSelectorFixture();
    act(() => {
      render(
        <BibleSelector
          isOpen={true}
          onClose={vi.fn()}
          selectorState={selectorState}
          bibleDataManager={bibleDataManager}
          app={state.app}
        />,
        container
      );
    });
    const chip = container.querySelector<HTMLElement>(
      ".sidebar-translation-selector"
    );
    expect(chip).not.toBeNull();
    act(() => chip!.focus());
    act(() => {
      setAvailableTranslations(
        [makeTranslation("AAB", "English")],
        bibleDataManager
      );
      selectorState.selectingTranslation.value = true;
    });
    await waitFor(() =>
      Boolean(container.querySelector(".sb-translation-list"))
    );

    const modal = container.querySelector<HTMLElement>(".modal")!;
    expect(modal.contains(document.activeElement)).toBe(true);

    const press = (key: string, shiftKey = false) =>
      act(() => {
        (document.activeElement ?? document.body).dispatchEvent(
          new KeyboardEvent("keydown", {
            key,
            shiftKey,
            bubbles: true,
            cancelable: true,
          })
        );
      });
    // Shift+Tab off the first stop wraps to the last one inside the list,
    // never out to the search bar or book grid behind it.
    const stops = Array.from(
      modal.querySelectorAll<HTMLElement>("button:not([tabindex='-1']), input")
    );
    act(() => stops[0]!.focus());
    press("Tab", true);
    expect(modal.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(stops[stops.length - 1]);

    press("Escape");
    expect(selectorState.selectingTranslation.value).toBe(false);
    expect(document.activeElement).toBe(chip);
  });

  it("leaves focus in the translation list when the picker opens with the list already showing", async () => {
    const { selectorState, bibleDataManager, state, slot } =
      await createSelectorFixture({ open: false });
    await slot.tab!.readingState.selectChapter("EXO", 2);
    setAvailableTranslations(
      [makeTranslation("AAB", "English")],
      bibleDataManager
    );
    selectorState.selectingTranslation.value = true;
    await selectorState.setOpen(true, slot);
    act(() => {
      render(
        <BibleSelector
          isOpen={true}
          onClose={vi.fn()}
          selectorState={selectorState}
          bibleDataManager={bibleDataManager}
          app={state.app}
        />,
        container
      );
    });
    await waitFor(() =>
      Boolean(container.querySelector("#chapter-btn-2.chapter-btn-current"))
    );
    // The effect that places focus on the open book runs after a short delay.
    await new Promise((resolve) => setTimeout(resolve, 100));

    const modal = container.querySelector<HTMLElement>(".modal")!;
    expect(modal.contains(document.activeElement)).toBe(true);

    act(() => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        })
      );
    });
    expect(selectorState.selectingTranslation.value).toBe(false);
  });

  describe("keys and the info box", () => {
    async function openListWith(translations: Translation[]) {
      const { selectorState, bibleDataManager, state } =
        await createSelectorFixture();
      act(() => {
        render(
          <BibleSelector
            isOpen={true}
            onClose={vi.fn()}
            selectorState={selectorState}
            bibleDataManager={bibleDataManager}
            app={state.app}
          />,
          container
        );
      });
      act(() => {
        setAvailableTranslations(translations, bibleDataManager);
        selectorState.selectingTranslation.value = true;
      });
      await waitFor(() =>
        Boolean(container.querySelector(".sb-translation-list"))
      );
      return { selectorState };
    }

    const arrowDown = (target: Element) => {
      const event = new KeyboardEvent("keydown", {
        key: "ArrowDown",
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        target.dispatchEvent(event);
      });
      return event;
    };

    it("closes only the information box on Escape, leaving the list open", async () => {
      const { selectorState } = await openListWith([
        {
          ...makeTranslation("AAB", "English"),
          licenseNotice: "Used by permission.",
        } as Translation,
      ]);
      await waitFor(() =>
        Boolean(container.querySelector(".sb-translation-info-button"))
      );
      const button = container.querySelector<HTMLElement>(
        ".sb-translation-info-button"
      )!;
      act(() => button.focus());
      act(() => {
        button.dispatchEvent(
          new MouseEvent("click", { bubbles: true, detail: 0 })
        );
      });
      expect(selectorState.showTranslationInfo.value).not.toBeNull();

      act(() => {
        (document.activeElement ?? document.body).dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Escape",
            bubbles: true,
            cancelable: true,
          })
        );
      });

      expect(selectorState.showTranslationInfo.value).toBeNull();
      expect(selectorState.selectingTranslation.value).toBe(true);
    });

    it("places the info box beside the button when it is opened with the keyboard", async () => {
      const { selectorState } = await openListWith([
        {
          ...makeTranslation("AAB", "English"),
          licenseNotice: "Used by permission.",
        } as Translation,
      ]);
      await waitFor(() =>
        Boolean(container.querySelector(".sb-translation-info-button"))
      );
      const button = container.querySelector<HTMLElement>(
        ".sb-translation-info-button"
      )!;
      vi.spyOn(button, "getBoundingClientRect").mockReturnValue({
        left: 300,
        bottom: 420,
        top: 400,
        right: 320,
        width: 20,
        height: 20,
      } as DOMRect);

      // detail 0 is how the browser reports a click made with Enter or Space.
      act(() => {
        button.dispatchEvent(
          new MouseEvent("click", { bubbles: true, detail: 0 })
        );
      });

      expect(selectorState.showTranslationInfo.value?.position).toEqual({
        x: 300,
        y: 420,
      });
    });

    it("makes the whole translation list one Tab stop, with the arrow keys moving inside it", async () => {
      await openListWith([
        {
          ...makeTranslation("AAB", "English"),
          licenseNotice: "Used by permission.",
        } as Translation,
        makeTranslation("NIV", "English"),
      ]);
      await waitFor(() =>
        Boolean(container.querySelector(".sb-translation-info-button"))
      );
      const list = container.querySelector<HTMLElement>(
        ".sb-translation-list"
      )!;
      const tabStops = () =>
        Array.from(
          list.querySelectorAll<HTMLElement>(
            "button, [role='button'], [tabindex]"
          )
        ).filter((el) => el.getAttribute("tabindex") !== "-1");
      await waitFor(() => tabStops().length === 1);

      const press = (key: string) => {
        const event = new KeyboardEvent("keydown", {
          key,
          bubbles: true,
          cancelable: true,
        });
        act(() => {
          document.activeElement!.dispatchEvent(event);
        });
        return event;
      };
      const aab = list.querySelector<HTMLElement>(".sb-translation-pick")!;
      const info = list.querySelector<HTMLElement>(
        ".sb-translation-info-button"
      )!;
      // jsdom has no layout, so say everything is showing.
      vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockReturnValue(
        document.body
      );

      act(() => aab.focus());
      press("ArrowRight");
      expect(document.activeElement).toBe(info);
      // The control that has focus is the list's one Tab stop now.
      expect(tabStops()).toEqual([info]);

      press("ArrowLeft");
      expect(document.activeElement).toBe(aab);
      vi.restoreAllMocks();
    });

    it("tells the list how much of its bottom the custom translations footer covers", async () => {
      const observers: Array<() => void> = [];
      vi.stubGlobal(
        "ResizeObserver",
        class {
          constructor(callback: () => void) {
            observers.push(callback);
          }
          observe() {}
          disconnect() {}
        }
      );
      let footerTop = 400;
      vi.spyOn(
        HTMLElement.prototype,
        "getBoundingClientRect"
      ).mockImplementation(function (this: HTMLElement) {
        const rect = (top: number, bottom: number) =>
          ({
            top,
            bottom,
            left: 0,
            right: 100,
            width: 100,
            height: bottom - top,
          }) as DOMRect;
        if (this.classList.contains("footer")) return rect(footerTop, 500);
        if (this.classList.contains("sb-translation-list")) return rect(0, 400);
        return rect(0, 0);
      });
      await openListWith([makeTranslation("AAB", "English")]);
      const modal = container.querySelector<HTMLElement>(
        ".sidebar-translation-modal, .modal"
      )!;
      const covered = () =>
        modal.style.getPropertyValue("--sb-translation-footer-covered");
      // The footer starts below the list, covering none of it.
      expect(covered()).toBe("0px");

      // Opening the custom form grows the footer upward over the list.
      footerTop = 320;
      act(() => observers.forEach((notify) => notify()));
      expect(covered()).toBe("80px");

      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    it("lets arrow keys scroll the picker when focus is on the list, but not when it is on a button", async () => {
      await openListWith([makeTranslation("AAB", "English")]);

      expect(
        arrowDown(container.querySelector(".sb-translation-list")!)
          .defaultPrevented
      ).toBe(false);

      const button = container.querySelector<HTMLElement>(
        ".sb-selector-panel button"
      )!;
      expect(arrowDown(button).defaultPrevented).toBe(true);
    });
  });

  describe("filters menu and custom translations shortcut", () => {
    async function openList() {
      const { selectorState, bibleDataManager, state } =
        await createSelectorFixture();
      act(() => {
        render(
          <BibleSelector
            isOpen={true}
            onClose={vi.fn()}
            selectorState={selectorState}
            bibleDataManager={bibleDataManager}
            app={state.app}
          />,
          container
        );
      });
      act(() => {
        setAvailableTranslations(
          [makeTranslation("AAB", "English")],
          bibleDataManager
        );
        selectorState.selectingTranslation.value = true;
      });
      await waitFor(() =>
        Boolean(container.querySelector(".sb-translation-list"))
      );
      const press = (key: string, shiftKey = false) =>
        act(() => {
          (document.activeElement ?? document.body).dispatchEvent(
            new KeyboardEvent("keydown", {
              key,
              shiftKey,
              bubbles: true,
              cancelable: true,
            })
          );
        });
      return { selectorState, press };
    }

    it("moves focus into the filters menu, keeps Tab there, and Escape returns to the Filters button", async () => {
      const { selectorState, press } = await openList();
      const filters = container.querySelector<HTMLElement>(".filters-icon")!;
      act(() => filters.focus());
      act(() => filters.click());

      const menu = container.querySelector<HTMLElement>(
        ".translationSettingsModal"
      )!;
      expect(menu.contains(document.activeElement)).toBe(true);
      expect(document.activeElement?.getAttribute("aria-checked")).toBe("true");

      // Tab off the last option wraps to the first, not out to the buttons
      // behind the menu.
      const options = Array.from(menu.querySelectorAll<HTMLElement>("button"));
      act(() => options[options.length - 1]!.focus());
      press("Tab");
      expect(document.activeElement).toBe(options[0]);

      press("Escape");
      expect(selectorState.showTranslationSettings.value).toBe(false);
      expect(document.activeElement).toBe(filters);
      // The list itself is still open.
      expect(selectorState.selectingTranslation.value).toBe(true);
    });

    it("closes only the translation list from the X, leaving the picker open with focus on the chip", async () => {
      const { selectorState } = await openList();
      const closeX = container.querySelector<HTMLElement>(
        ".sb-selector-panel .modal .close-icon"
      )!;
      act(() => closeX.focus());

      act(() => closeX.click());

      expect(selectorState.selectingTranslation.value).toBe(false);
      expect(selectorState.isOpen.value).toBe(true);
      expect(container.querySelector(".sb-translation-list")).toBeNull();
      expect(document.activeElement).toBe(
        container.querySelector(".sidebar-translation-selector")
      );
    });

    it("leaves focus on the Books button when the whole picker closes with the list open", async () => {
      const { selectorState } = await openList();
      const opener = document.createElement("button");
      document.body.appendChild(opener);
      // Close the picker the way picking a translation can: the list goes
      // with it.
      act(() => {
        selectorState.isOpen.value = false;
        selectorState.selectingTranslation.value = false;
      });
      expect(
        container
          .querySelector(".sidebar-translation-selector")
          ?.contains(document.activeElement)
      ).toBe(false);
      opener.remove();
    });

    it.each([
      ["translation list", "selectingTranslation"],
      ["filters menu", "showTranslationSettings"],
    ] as const)(
      "gives the keyboard back to the page when the backdrop is clicked with the %s open",
      async (_name, signalName) => {
        const { selectorState, bibleDataManager, state } =
          await createSelectorFixture();
        const opener = document.createElement("button");
        document.body.appendChild(opener);
        opener.focus();
        const renderSelector = (isOpen: boolean) =>
          act(() => {
            render(
              <BibleSelector
                isOpen={isOpen}
                onClose={() => {
                  void selectorState.setOpen(false);
                  renderSelector(false);
                }}
                selectorState={selectorState}
                bibleDataManager={bibleDataManager}
                app={state.app}
              />,
              container
            );
          });
        renderSelector(true);
        act(() => {
          setAvailableTranslations(
            [makeTranslation("AAB", "English")],
            bibleDataManager
          );
          selectorState.selectingTranslation.value = true;
        });
        await waitFor(() =>
          Boolean(container.querySelector(".sb-translation-list"))
        );
        if (signalName === "showTranslationSettings") {
          act(() =>
            container.querySelector<HTMLElement>(".filters-icon")!.click()
          );
        }
        expect(selectorState[signalName].value).toBe(true);

        const overlay = container.querySelector<HTMLElement>(
          ".sb-selector-overlay"
        )!;
        act(() => {
          overlay.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
          overlay.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        });

        expect(selectorState.isOpen.value).toBe(false);
        expect(hasOpenModalLayer()).toBe(false);
        expect(document.activeElement).toBe(opener);
        opener.remove();
      }
    );

    it("keeps the keyboard on the tour tip while a tour step is showing over the open list", async () => {
      const { selectorState, bibleDataManager, state } =
        await createSelectorFixture();
      const onClose = vi.fn();
      act(() => {
        render(
          <BibleSelector
            isOpen={true}
            onClose={onClose}
            selectorState={selectorState}
            bibleDataManager={bibleDataManager}
            app={state.app}
            tutorial={state.tutorial}
          />,
          container
        );
      });
      act(() => {
        setAvailableTranslations(
          [makeTranslation("AAB", "English")],
          bibleDataManager
        );
        selectorState.selectingTranslation.value = true;
      });
      await waitFor(() =>
        Boolean(container.querySelector(".sb-translation-list"))
      );

      act(() =>
        state.tutorial.startContextual("selector-tip", [
          {
            id: "selector-books",
            target: ".sidebar-results",
            titleKey: "tutorial.selectorBooksTitle",
            titleDefault: "Select books and chapters",
            bodyKey: "tutorial.selectorBooksBody",
            bodyDefault: "Choose a chapter from here to begin reading.",
            placement: "top",
            group: "selector",
          },
        ])
      );
      await waitFor(() => Boolean(container.querySelector(".sb-tour-popover")));
      const popover = container.querySelector<HTMLElement>(".sb-tour-popover")!;
      expect(popover.contains(document.activeElement)).toBe(true);

      const press = (key: string, shiftKey = false) => {
        const event = new KeyboardEvent("keydown", {
          key,
          shiftKey,
          bubbles: true,
          cancelable: true,
        });
        act(() => {
          document.activeElement!.dispatchEvent(event);
        });
        return event;
      };

      // Escape belongs to the tip, which leaves it alone: it must not close
      // the picker or the list under a tour step.
      press("Escape");
      expect(onClose).not.toHaveBeenCalled();
      expect(selectorState.selectingTranslation.value).toBe(true);

      // Tab cycles through the tip's own buttons and never leaves it.
      for (let i = 0; i < 4; i++) {
        press("Tab");
        expect(popover.contains(document.activeElement)).toBe(true);
      }
    });

    it("leaves focus on the tip's buttons when the list closes under a tour step", async () => {
      const { selectorState, bibleDataManager, state } =
        await createSelectorFixture();
      act(() => {
        render(
          <BibleSelector
            isOpen={true}
            onClose={vi.fn()}
            selectorState={selectorState}
            bibleDataManager={bibleDataManager}
            app={state.app}
            tutorial={state.tutorial}
          />,
          container
        );
      });
      act(() => {
        setAvailableTranslations(
          [makeTranslation("AAB", "English")],
          bibleDataManager
        );
        selectorState.selectingTranslation.value = true;
      });
      await waitFor(() =>
        Boolean(container.querySelector(".sb-translation-list"))
      );
      act(() =>
        state.tutorial.startContextual("selector-tip", [
          {
            id: "selector-books",
            target: ".sidebar-results",
            titleKey: "tutorial.selectorBooksTitle",
            titleDefault: "Select books and chapters",
            bodyKey: "tutorial.selectorBooksBody",
            bodyDefault: "Choose a chapter from here to begin reading.",
            placement: "top",
            group: "selector",
          },
        ])
      );
      await waitFor(() => Boolean(container.querySelector(".sb-tour-popover")));
      const popover = container.querySelector<HTMLElement>(".sb-tour-popover")!;

      act(() => {
        selectorState.selectingTranslation.value = false;
      });
      await waitFor(() => !container.querySelector(".sb-translation-list"));
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(popover.contains(document.activeElement)).toBe(true);
    });

    it("ends a contextual tip when the picker closes, so it does not keep holding the keyboard", async () => {
      const { selectorState, bibleDataManager, state } =
        await createSelectorFixture();
      const show = (isOpen: boolean) =>
        act(() => {
          render(
            <BibleSelector
              isOpen={isOpen}
              onClose={vi.fn()}
              selectorState={selectorState}
              bibleDataManager={bibleDataManager}
              app={state.app}
              tutorial={state.tutorial}
            />,
            container
          );
        });
      show(true);
      act(() =>
        state.tutorial.startContextual("selector-tip", [
          {
            id: "selector-books",
            target: ".sidebar-results",
            titleKey: "tutorial.selectorBooksTitle",
            titleDefault: "Select books and chapters",
            bodyKey: "tutorial.selectorBooksBody",
            bodyDefault: "Choose a chapter from here to begin reading.",
            placement: "top",
            group: "selector",
          },
        ])
      );
      await waitFor(() => Boolean(container.querySelector(".sb-tour-popover")));

      show(false);

      await waitFor(() => !container.querySelector(".sb-tour-popover"));
      expect(state.tutorial.running.value).toBe(false);
    });

    it("leaves the introduction tour running when the picker closes, since it reopens the picker itself", async () => {
      const { selectorState, bibleDataManager, state } =
        await createSelectorFixture();
      const show = (isOpen: boolean) =>
        act(() => {
          render(
            <BibleSelector
              isOpen={isOpen}
              onClose={vi.fn()}
              selectorState={selectorState}
              bibleDataManager={bibleDataManager}
              app={state.app}
              tutorial={state.tutorial}
            />,
            container
          );
        });
      show(true);
      act(() => state.tutorial.start());
      await waitFor(() => state.tutorial.running.value);
      // Steps outside the selector group render elsewhere; only a selector
      // step could be affected, so step to one if the tour starts elsewhere.
      for (
        let i = 0;
        i < 20 && state.tutorial.currentStep.value?.group !== "selector";
        i++
      ) {
        act(() => state.tutorial.next());
      }
      expect(state.tutorial.currentStep.value?.group).toBe("selector");

      show(false);

      expect(state.tutorial.running.value).toBe(true);
    });

    it("jumps from the skip button to the custom translations header and opens it", async () => {
      const { selectorState } = await openList();
      const skip = container.querySelector<HTMLElement>(
        ".sb-translation-skip"
      )!;
      expect(skip).not.toBeNull();
      expect(selectorState.showCustomTranslation.value).toBe(false);

      act(() => skip.click());

      expect(document.activeElement).toBe(
        container.querySelector(".custom-translation-header")
      );
      expect(selectorState.showCustomTranslation.value).toBe(true);
    });
  });

  it("does not enter the chapters of an open book on Right; Down does, skipping a hidden chapter 1", async () => {
    const psalmsBooks = {
      ...aabBooks,
      books: [
        ...aabBooks.books.filter((book) => book.id !== "MAT"),
        {
          id: "PSA",
          name: "Psalms",
          commonName: "Psalms",
          title: null,
          order: 19,
          numberOfChapters: 150,
          firstChapterNumber: 1,
          firstChapterApiLink: "/api/AAB/PSA/1.json",
          lastChapterNumber: 150,
          lastChapterApiLink: "/api/AAB/PSA/150.json",
          totalNumberOfVerses: 2461,
        },
      ],
    };
    const state = await createTestSeedBibleState({
      responses: {
        ...createDefaultManagerResponseMap(),
        [makeUrl("/api/AAB/books.json")]: createResponse(psalmsBooks),
      },
    });
    const slot = state.tabsLayout.slots.value[0] as TabSlot;
    await state.selector.setOpen(true, slot);
    act(() => {
      render(
        <BibleSelector
          isOpen={true}
          onClose={vi.fn()}
          selectorState={state.selector}
          bibleDataManager={state.bibleData}
          app={state.app}
        />,
        container
      );
    });
    await waitFor(() => Boolean(container.querySelector("#booktab-PSA")));
    const psalms = container.querySelector<HTMLElement>("#booktab-PSA")!;
    act(() => psalms.click());
    await waitFor(() => container.querySelectorAll(".psalms-btn").length === 5);
    await waitFor(
      () => container.querySelectorAll("button.chapter-btn").length > 1
    );
    const chapters = Array.from(
      container.querySelectorAll<HTMLElement>(
        ".show-sidebar-chapter button.chapter-btn"
      )
    );
    // jsdom has no layout: hide the first chapter the way a collapsed group
    // does, and treat everything else as showing.
    vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockImplementation(
      function (this: HTMLElement) {
        return this === chapters[0] ? null : document.body;
      }
    );
    act(() => psalms.focus());

    act(() => {
      psalms.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "ArrowRight",
          bubbles: true,
          cancelable: true,
        })
      );
    });

    // Right moves along the books, not into the chapters.
    expect(document.activeElement?.closest(".show-sidebar-chapter")).toBeNull();

    // A group button like "1 Psalms" spans the row. Right from it must not
    // jump to a chapter lying on the right of its middle.
    const group = container.querySelector<HTMLElement>(
      ".show-sidebar-chapter button.psalms-btn"
    )!;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        const box = (left: number, top: number, w: number) =>
          ({
            left,
            top,
            right: left + w,
            bottom: top + 30,
            width: w,
            height: 30,
          }) as DOMRect;
        if (this === group) return box(0, 0, 200);
        if (this.classList.contains("chapter-btn")) return box(150, 40, 30);
        return box(0, 0, 0);
      }
    );
    act(() => group.focus());
    act(() => {
      group.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "ArrowRight",
          bubbles: true,
          cancelable: true,
        })
      );
    });
    expect(document.activeElement).toBe(group);
    vi.restoreAllMocks();

    // With every group closed no chapter is showing; Down from the tile must
    // still land on a group heading rather than skip past Psalms.
    vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockImplementation(
      function (this: HTMLElement) {
        return this.classList.contains("chapter-btn") ? null : document.body;
      }
    );
    act(() => psalms.focus());
    act(() => {
      psalms.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "ArrowDown",
          bubbles: true,
          cancelable: true,
        })
      );
    });
    expect(document.activeElement?.classList.contains("psalms-btn")).toBe(true);
    vi.restoreAllMocks();
  });

  it("defaults to opening the language group that matches the language of the currently selected translation", async () => {
    const { selectorState, bibleDataManager, state } =
      await createSelectorFixture();

    act(() => {
      render(
        <BibleSelector
          isOpen={true}
          onClose={vi.fn()}
          selectorState={selectorState}
          bibleDataManager={bibleDataManager}
          app={state.app}
        />,
        container
      );
    });

    // Set up two language groups; selected translation (AAB) has language "eng"
    act(() => {
      setAvailableTranslations(
        [makeTranslation("AAB", "English"), makeTranslation("RVR", "Spanish")],
        bibleDataManager
      );
      selectorState.showAllLanguages.value = "all";
      selectorState.selectingTranslation.value = true;
    });

    await waitFor(() =>
      Boolean(container.querySelector(".sb-translation-list"))
    );

    // The English group (matching selected translation's language) should be auto-expanded
    const translationOptions = Array.from(
      container.querySelectorAll(".translation-option")
    );
    const optionTexts = translationOptions.map(
      (el) => el.textContent?.toLowerCase() ?? ""
    );
    expect(optionTexts.some((t) => t.includes("aab"))).toBe(true);
    // The Spanish group should remain collapsed
    expect(optionTexts.some((t) => t.includes("rvr"))).toBe(false);
  });

  it("hands a picked chapter back without closing the page it was picked for", async () => {
    const { selectorState, bibleDataManager, state, slot } =
      await createSelectorFixture({ open: false });
    act(() => {
      state.panes.openPane({
        id: "picking-page",
        placement: "fullscreen",
        title: () => "Page",
        component: () => <div />,
      });
    });
    const onChapterPick = vi.fn();
    await act(async () => {
      await selectorState.setOpen(true, slot, { onChapterPick });
    });
    act(() => {
      render(
        <BibleSelector
          isOpen={selectorState.isOpen.value}
          onClose={vi.fn()}
          selectorState={selectorState}
          bibleDataManager={bibleDataManager}
          app={state.app}
        />,
        container
      );
    });
    await waitFor(() =>
      Array.from(container.querySelectorAll(".chapter-btn")).some(
        (button) => button.textContent?.trim() === "2"
      )
    );

    act(() => {
      Array.from(container.querySelectorAll<HTMLButtonElement>(".chapter-btn"))
        .find((button) => button.textContent?.trim() === "2")!
        .click();
    });

    expect(onChapterPick).toHaveBeenCalledWith("GEN", 2);
    expect(selectorState.isOpen.value).toBe(false);
    expect(
      state.panes.panes.value.some((pane) => pane.id === "picking-page")
    ).toBe(true);
  });

  it("ignores a long press on a chapter while picking, leaving the page it picks for open", async () => {
    const { selectorState, bibleDataManager, state, slot } =
      await createSelectorFixture({ open: false });
    (state.app.viewportWidth as unknown as { value: number }).value =
      MOBILE_BREAKPOINT;
    act(() => {
      state.panes.openPane({
        id: "picking-page",
        placement: "fullscreen",
        title: () => "Page",
        component: () => <div />,
      });
    });
    const onChapterPick = vi.fn();
    await act(async () => {
      await selectorState.setOpen(true, slot, { onChapterPick });
    });
    act(() => {
      render(
        <BibleSelector
          isOpen={selectorState.isOpen.value}
          onClose={vi.fn()}
          selectorState={selectorState}
          bibleDataManager={bibleDataManager}
          app={state.app}
        />,
        container
      );
    });
    await waitFor(() =>
      Array.from(container.querySelectorAll(".chapter-btn")).some(
        (button) => button.textContent?.trim() === "2"
      )
    );
    const chapterTwo = Array.from(
      container.querySelectorAll<HTMLButtonElement>(".chapter-btn")
    ).find((button) => button.textContent?.trim() === "2")!;

    vi.useFakeTimers();
    try {
      act(() => {
        chapterTwo.dispatchEvent(
          new MouseEvent("mousedown", { bubbles: true })
        );
        vi.advanceTimersByTime(1500);
      });
    } finally {
      vi.useRealTimers();
    }

    expect(onChapterPick).not.toHaveBeenCalled();
    expect(selectorState.isOpen.value).toBe(true);
    expect(
      state.panes.panes.value.some((pane) => pane.id === "picking-page")
    ).toBe(true);
  });

  it("opens a picker on its own translation and hands a switched translation back, leaving the reader's alone", async () => {
    const { selectorState, bibleDataManager, state, slot } =
      await createSelectorFixture({ open: false });
    const readerTranslation = slot.tab!.readingState.translationId.value;
    const onChapterPick = vi.fn();
    const onTranslationPick = vi.fn();
    await act(async () => {
      await selectorState.setOpen(true, slot, {
        onChapterPick,
        onTranslationPick,
        translationId: "BSB",
      });
    });
    act(() => {
      render(
        <BibleSelector
          isOpen={selectorState.isOpen.value}
          onClose={vi.fn()}
          selectorState={selectorState}
          bibleDataManager={bibleDataManager}
          app={state.app}
        />,
        container
      );
    });
    expect(
      container.querySelector(".sidebar-translation-selector")?.textContent
    ).toContain("BSB");

    await act(async () => {
      await selectorState.pickTranslation("NIV");
    });

    expect(onTranslationPick).toHaveBeenCalledWith("NIV");
    expect(onChapterPick).not.toHaveBeenCalled();
    // Not saved as the reader's translation (on the device, signed out).
    expect(state.login.localConfig.value[PROFILE_TRANSLATION_ID]).toBe(
      undefined
    );
    expect(selectorState.isOpen.value).toBe(false);
    expect(slot.tab!.readingState.translationId.value).toBe(readerTranslation);
  });

  it("offers no translation switch while picking a chapter", async () => {
    const { selectorState, bibleDataManager, state, slot } =
      await createSelectorFixture({ open: false });
    const renderSelector = () =>
      render(
        <BibleSelector
          isOpen={selectorState.isOpen.value}
          onClose={vi.fn()}
          selectorState={selectorState}
          bibleDataManager={bibleDataManager}
          app={state.app}
        />,
        container
      );

    await act(async () => {
      await selectorState.setOpen(true, slot, { onChapterPick: vi.fn() });
    });
    act(renderSelector);
    expect(container.querySelector(".sb-selector-overlay.open")).not.toBeNull();
    expect(container.querySelector(".sidebar-translation-selector")).toBeNull();

    await act(async () => {
      await selectorState.setOpen(false);
      await selectorState.setOpen(true, slot);
    });
    act(renderSelector);
    expect(
      container.querySelector(".sidebar-translation-selector")
    ).not.toBeNull();
  });

  it("allows opening translation selector and searching translations by name", async () => {
    const { selectorState, bibleDataManager, state } =
      await createSelectorFixture();

    act(() => {
      render(
        <BibleSelector
          isOpen={true}
          onClose={vi.fn()}
          selectorState={selectorState}
          bibleDataManager={bibleDataManager}
          app={state.app}
        />,
        container
      );
    });

    act(() => {
      setAvailableTranslations(
        [
          {
            ...makeTranslation("NIV", "English", 66),
            name: "New International Version",
          },
          {
            ...makeTranslation("BSB", "English", 66),
            name: "Berean Study Bible",
          },
        ],
        bibleDataManager
      );
      selectorState.showAllLanguages.value = "all";
    });

    const openTranslationSelectorButton = container.querySelector(
      ".sidebar-translation-selector"
    ) as HTMLDivElement | null;
    expect(openTranslationSelectorButton).not.toBeNull();

    act(() => {
      openTranslationSelectorButton?.dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });

    await waitFor(() =>
      Boolean(container.querySelector("#translation-search-input"))
    );

    const translationSearchInput = container.querySelector(
      "#translation-search-input"
    ) as HTMLInputElement | null;
    expect(translationSearchInput).not.toBeNull();

    act(() => {
      if (!translationSearchInput) {
        return;
      }
      translationSearchInput.value = "international";
      translationSearchInput.dispatchEvent(
        new Event("input", { bubbles: true })
      );
      translationSearchInput.dispatchEvent(
        new Event("change", { bubbles: true })
      );
    });

    await waitFor(() => selectorState.languageQuery.value === "international");

    const modalText = container.textContent?.toLowerCase() ?? "";
    expect(modalText).toContain("new international version");
    expect(modalText).not.toContain("berean study bible");
  });

  it("allows opening translation selector and searching translations by abbreviation", async () => {
    const { selectorState, bibleDataManager, state } =
      await createSelectorFixture();

    act(() => {
      render(
        <BibleSelector
          isOpen={true}
          onClose={vi.fn()}
          selectorState={selectorState}
          bibleDataManager={bibleDataManager}
          app={state.app}
        />,
        container
      );
    });

    act(() => {
      setAvailableTranslations(
        [
          {
            ...makeTranslation("NIV", "English", 66),
            name: "New International Version",
          },
          {
            ...makeTranslation("RVR", "Spanish", 66),
            name: "Reina Valera",
          },
        ],
        bibleDataManager
      );
      selectorState.showAllLanguages.value = "all";
    });

    const openTranslationSelectorButton = container.querySelector(
      ".sidebar-translation-selector"
    ) as HTMLDivElement | null;
    expect(openTranslationSelectorButton).not.toBeNull();

    act(() => {
      openTranslationSelectorButton?.dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });

    await waitFor(() =>
      Boolean(container.querySelector("#translation-search-input"))
    );

    const translationSearchInput = container.querySelector(
      "#translation-search-input"
    ) as HTMLInputElement | null;
    expect(translationSearchInput).not.toBeNull();

    act(() => {
      if (!translationSearchInput) {
        return;
      }
      translationSearchInput.value = "rvr";
      translationSearchInput.dispatchEvent(
        new Event("input", { bubbles: true })
      );
      translationSearchInput.dispatchEvent(
        new Event("change", { bubbles: true })
      );
    });

    await waitFor(() => selectorState.languageQuery.value === "rvr");

    const modalText = container.textContent?.toLowerCase() ?? "";
    expect(modalText).toContain("reina valera (rvr)");
    expect(modalText).not.toContain("new international version (niv)");
  });

  it("allows opening translation selector and searching translations by language", async () => {
    const { selectorState, bibleDataManager, state } =
      await createSelectorFixture();

    act(() => {
      render(
        <BibleSelector
          isOpen={true}
          onClose={vi.fn()}
          selectorState={selectorState}
          bibleDataManager={bibleDataManager}
          app={state.app}
        />,
        container
      );
    });

    act(() => {
      setAvailableTranslations(
        [
          {
            ...makeTranslation("NIV", "English", 66),
            name: "New International Version",
          },
          {
            ...makeTranslation("RVR", "Spanish", 66),
            name: "Reina Valera",
          },
        ],
        bibleDataManager
      );
      selectorState.showAllLanguages.value = "all";
    });

    const openTranslationSelectorButton = container.querySelector(
      ".sidebar-translation-selector"
    ) as HTMLDivElement | null;
    expect(openTranslationSelectorButton).not.toBeNull();

    act(() => {
      openTranslationSelectorButton?.dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });

    await waitFor(() =>
      Boolean(container.querySelector("#translation-search-input"))
    );

    const translationSearchInput = container.querySelector(
      "#translation-search-input"
    ) as HTMLInputElement | null;
    expect(translationSearchInput).not.toBeNull();

    act(() => {
      if (!translationSearchInput) {
        return;
      }
      translationSearchInput.value = "spanish";
      translationSearchInput.dispatchEvent(
        new Event("input", { bubbles: true })
      );
      translationSearchInput.dispatchEvent(
        new Event("change", { bubbles: true })
      );
    });

    await waitFor(() => selectorState.languageQuery.value === "spanish");

    const items = Array.from(
      container.querySelectorAll(".sb-translation-list-language")
    );
    const labels = items.map((el) => el.textContent?.trim().toLowerCase());
    expect(labels.some((l) => l?.includes("spanish"))).toBe(true);
    expect(labels.some((l) => l?.includes("english"))).toBe(false);
  });

  it("allows opening translation selector and searching translations by native language name", async () => {
    const { selectorState, bibleDataManager, state } =
      await createSelectorFixture();

    act(() => {
      render(
        <BibleSelector
          isOpen={true}
          onClose={vi.fn()}
          selectorState={selectorState}
          bibleDataManager={bibleDataManager}
          app={state.app}
        />,
        container
      );
    });

    act(() => {
      setAvailableTranslations(
        [
          {
            ...makeTranslation("NIV", "English", 66),
            name: "New International Version",
            languageName: "English",
          },
          {
            ...makeTranslation("RVR", "Spanish", 66),
            name: "Reina Valera",
            languageName: "Espanol",
          },
        ],
        bibleDataManager
      );
      selectorState.showAllLanguages.value = "all";
    });

    const openTranslationSelectorButton = container.querySelector(
      ".sidebar-translation-selector"
    ) as HTMLDivElement | null;
    expect(openTranslationSelectorButton).not.toBeNull();

    act(() => {
      openTranslationSelectorButton?.dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });

    await waitFor(() =>
      Boolean(container.querySelector("#translation-search-input"))
    );

    const translationSearchInput = container.querySelector(
      "#translation-search-input"
    ) as HTMLInputElement | null;
    expect(translationSearchInput).not.toBeNull();

    act(() => {
      if (!translationSearchInput) {
        return;
      }
      translationSearchInput.value = "espanol";
      translationSearchInput.dispatchEvent(
        new Event("input", { bubbles: true })
      );
      translationSearchInput.dispatchEvent(
        new Event("change", { bubbles: true })
      );
    });

    await waitFor(() => selectorState.languageQuery.value === "espanol");

    const items = Array.from(
      container.querySelectorAll(".sb-translation-list-language")
    );
    const labels = items.map((el) => el.textContent?.trim().toLowerCase());
    expect(labels.some((l) => l?.includes("spanish"))).toBe(true);
    expect(labels.some((l) => l?.includes("english"))).toBe(false);
  });

  it("selecting a translation selects the current book/chapter in that translation and closes the selector", async () => {
    const { selectorState, bibleDataManager, slot, state } =
      await createSelectorFixture();

    await slot.tab!.readingState.selectChapter("EXO", 2);

    expect(slot.tab?.readingState.translationId.value).toBe("AAB");

    const initialBookId = slot.tab?.readingState.bookId.value;
    expect(initialBookId).toBe("EXO");

    const initialChapter = slot.tab?.readingState.chapterNumber.value;
    expect(initialChapter).toBe(2);

    act(() => {
      render(
        <BibleSelector
          isOpen={true}
          onClose={vi.fn()}
          selectorState={selectorState}
          bibleDataManager={bibleDataManager}
          app={state.app}
        />,
        container
      );
    });

    act(() => {
      selectorState.selectingTranslation.value = true;
      selectorState.showAllLanguages.value = "all";
      selectorState.languageQuery.value = "bsb";
    });

    await waitFor(() =>
      Boolean(container.querySelector(".translation-option"))
    );

    const bsbOption = Array.from(
      container.querySelectorAll(".translation-option")
    ).find((option) =>
      (option.textContent ?? "").toLowerCase().includes("(bsb)")
    ) as HTMLDivElement | undefined;

    expect(bsbOption).toBeDefined();

    act(() => {
      bsbOption?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    await waitFor(() => selectorState.selectedTranslationId.value === "BSB");

    await waitFor(() => slot.tab?.readingState.translationId.value === "BSB");
    await waitFor(() => selectorState.isOpen.value === false);

    expect(selectorState.selectingTranslation.value).toBe(false);
    expect(selectorState.isOpen.value).toBe(false);
    expect(slot.tab?.readingState.translationId.value).toBe("BSB");
    expect(slot.tab?.readingState.bookId.value).toBe(initialBookId);
    expect(slot.tab?.readingState.chapterNumber.value).toBe(initialChapter);
  });

  it("selecting a translation falls back to the first book and its first available chapter when the current book is unavailable", async () => {
    const altTranslation: Translation = {
      ...makeTranslation("ALT", "English", 1),
      name: "Alternate Translation",
      englishName: "Alternate Translation",
      listOfBooksApiLink: "/api/ALT/books.json",
    };

    const altBooks = {
      translation: altTranslation,
      books: [
        {
          id: "MAT",
          name: "Matthew",
          commonName: "Matthew",
          title: null,
          order: 40,
          numberOfChapters: 28,
          firstChapterNumber: 3,
          firstChapterApiLink: "/api/ALT/MAT/3.json",
          lastChapterNumber: 30,
          lastChapterApiLink: "/api/ALT/MAT/30.json",
          totalNumberOfVerses: 1071,
        },
      ],
    };

    const state = await createTestSeedBibleState({
      responses: {
        ...createDefaultSelectorManagerResponseMap(),
        [makeUrl("/api/available_translations.json")]: createResponse({
          translations: [
            {
              ...makeTranslation("AAB", "English", 66),
              listOfBooksApiLink: "/api/AAB/books.json",
            },
            altTranslation,
          ],
        }),
        [makeUrl("/api/ALT/books.json")]: createResponse(altBooks),
        [makeUrl("/api/ALT/MAT/3.json")]: createResponse(
          makeChapter(altBooks, "MAT", 3)
        ),
      },
    });

    const slot = state.tabsLayout.slots.value[0] as TabSlot;
    if (!slot) {
      throw new Error("Expected an initial slot.");
    }

    await slot.tab!.readingState.selectChapter("EXO", 2);
    await state.selector.setOpen(true, slot);

    const { selectorState, bibleDataManager } = {
      selectorState: state.selector,
      bibleDataManager: state.bibleData,
    };

    act(() => {
      render(
        <BibleSelector
          isOpen={true}
          onClose={vi.fn()}
          selectorState={selectorState}
          bibleDataManager={bibleDataManager}
          app={state.app}
        />,
        container
      );
    });

    act(() => {
      selectorState.selectingTranslation.value = true;
      selectorState.showAllLanguages.value = "all";
      selectorState.languageQuery.value = "alt";
    });

    await waitFor(() =>
      Boolean(container.querySelector(".translation-option"))
    );

    const altOption = Array.from(
      container.querySelectorAll(".translation-option")
    ).find((option) =>
      (option.textContent ?? "").toLowerCase().includes("(alt)")
    ) as HTMLDivElement | undefined;

    expect(altOption).toBeDefined();

    act(() => {
      altOption?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    await waitFor(() => selectorState.selectedTranslationId.value === "ALT");
    await waitFor(() => slot.tab?.readingState.translationId.value === "ALT");
    await waitFor(() => slot.tab?.readingState.bookId.value === "MAT");
    await waitFor(() => slot.tab?.readingState.chapterNumber.value === 3);
    await waitFor(() => selectorState.isOpen.value === false);

    expect(selectorState.selectingTranslation.value).toBe(false);
    expect(selectorState.isOpen.value).toBe(false);
    expect(slot.tab?.readingState.translationId.value).toBe("ALT");
    expect(slot.tab?.readingState.bookId.value).toBe("MAT");
    expect(slot.tab?.readingState.chapterNumber.value).toBe(3);
  });

  it("displays only complete translations when in complete mode", async () => {
    const { selectorState, bibleDataManager, state } =
      await createSelectorFixture();

    act(() => {
      render(
        <BibleSelector
          isOpen={true}
          onClose={vi.fn()}
          selectorState={selectorState}
          bibleDataManager={bibleDataManager}
          app={state.app}
        />,
        container
      );
    });

    act(() => {
      setAvailableTranslations(
        [
          makeTranslation("AAB", "English", 66),
          makeTranslation("INC", "English", 27),
          makeTranslation("FLS", "French", 27),
        ],
        bibleDataManager
      );
      selectorState.showAllLanguages.value = "complete";
      selectorState.selectingTranslation.value = true;
    });

    await waitFor(() =>
      Boolean(container.querySelector(".sb-translation-list"))
    );

    const items = Array.from(
      container.querySelectorAll(".sb-translation-list-language")
    );
    const labels = items.map((el) => el.textContent?.trim().toLowerCase());

    // English group is visible because it contains at least one complete translation
    expect(labels.some((l) => l?.includes("english"))).toBe(true);
    // French group is hidden because all its translations are incomplete
    expect(labels.some((l) => l?.includes("french"))).toBe(false);
  });

  it("displays all translations across all languages when in all mode", async () => {
    const { selectorState, bibleDataManager, state } =
      await createSelectorFixture();

    act(() => {
      render(
        <BibleSelector
          isOpen={true}
          onClose={vi.fn()}
          selectorState={selectorState}
          bibleDataManager={bibleDataManager}
          app={state.app}
        />,
        container
      );
    });

    act(() => {
      setAvailableTranslations(
        [
          makeTranslation("AAB", "English", 66),
          makeTranslation("FLS", "French", 27),
          makeTranslation("KLG", "Klingon", 10),
        ],
        bibleDataManager
      );
      selectorState.showAllLanguages.value = "all";
      selectorState.selectingTranslation.value = true;
    });

    await waitFor(() =>
      Boolean(container.querySelector(".sb-translation-list"))
    );

    const items = Array.from(
      container.querySelectorAll(".sb-translation-list-language")
    );
    const labels = items.map((el) => el.textContent?.trim().toLowerCase());

    expect(labels.some((l) => l?.includes("english"))).toBe(true);
    expect(labels.some((l) => l?.includes("french"))).toBe(true);
    expect(labels.some((l) => l?.includes("klingon"))).toBe(true);
  });

  it("displays only popular languages when in popular mode", async () => {
    const { selectorState, bibleDataManager, state } =
      await createSelectorFixture();

    act(() => {
      render(
        <BibleSelector
          isOpen={true}
          onClose={vi.fn()}
          selectorState={selectorState}
          bibleDataManager={bibleDataManager}
          app={state.app}
        />,
        container
      );
    });

    act(() => {
      setAvailableTranslations(
        [
          makeTranslation("AAB", "English", 66),
          makeTranslation("KLG", "Klingon", 10),
        ],
        bibleDataManager
      );
      selectorState.showAllLanguages.value = "popular";
      selectorState.selectingTranslation.value = true;
    });

    await waitFor(() =>
      Boolean(container.querySelector(".sb-translation-list"))
    );

    const items = Array.from(
      container.querySelectorAll(".sb-translation-list-language")
    );
    const labels = items.map((el) => el.textContent?.trim().toLowerCase());

    // English is a popular language and should be visible
    expect(labels.some((l) => l?.includes("english"))).toBe(true);
    // Klingon is not a popular language and should be hidden
    expect(labels.some((l) => l?.includes("klingon"))).toBe(false);
  });

  it("shows a canon-coverage ring in all and popular modes but not in complete mode", async () => {
    const { selectorState, bibleDataManager, state } =
      await createSelectorFixture();

    act(() => {
      render(
        <BibleSelector
          isOpen={true}
          onClose={vi.fn()}
          selectorState={selectorState}
          bibleDataManager={bibleDataManager}
          app={state.app}
        />,
        container
      );
    });

    const ring = () =>
      container.querySelector<HTMLElement>(".sb-translation-completion");

    // "all" mode: a partial translation shows how much of the canon it covers.
    act(() => {
      setAvailableTranslations(
        [makeTranslation("INC", "English", 27)],
        bibleDataManager
      );
      selectorState.showAllLanguages.value = "all";
      selectorState.selectingTranslation.value = true;
      selectorState.languageQuery.value = "inc";
    });

    await waitFor(() => Boolean(ring()));

    expect(ring()!.classList.contains("sb-translation-completion--ring")).toBe(
      true
    );
    expect(ring()!.style.getPropertyValue("--sb-completion-percent")).toBe(
      "41"
    );
    expect(ring()!.getAttribute("aria-label")).toBe("27 of 66 books");

    // "popular" mode: same, since English is a popular language.
    act(() => {
      selectorState.showAllLanguages.value = "popular";
    });

    await waitFor(() => Boolean(ring()));

    expect(ring()!.classList.contains("sb-translation-completion--ring")).toBe(
      true
    );

    // "complete" mode: everything shown is a full canon, so the ring would say
    // nothing — a silent blank holds the space instead.
    act(() => {
      setAvailableTranslations(
        [makeTranslation("BSB", "English", 66)],
        bibleDataManager
      );
      selectorState.showAllLanguages.value = "complete";
      selectorState.languageQuery.value = "bsb";
    });

    await waitFor(() => Boolean(ring()));

    expect(ring()!.classList.contains("sb-translation-completion--ring")).toBe(
      false
    );
    expect(ring()!.getAttribute("aria-hidden")).toBe("true");
  });

  it("entering a custom translation URL and clicking Import loads the translations", async () => {
    const customTranslation = makeTranslation("CST", "Klingon", 66);
    const responses = {
      ...createDefaultManagerResponseMap(),
      [makeExampleUrl("/api/available_translations.json")]: createResponse({
        translations: [customTranslation],
      }),
      [makeExampleUrl("/api/CST/books.json")]: createResponse({
        translation: customTranslation,
        books: [],
      }),
    };

    const state = await createTestSeedBibleState({ responses });
    const slot = state.tabsLayout.slots.value[0] as TabSlot;
    if (!slot) throw new Error("Expected an initial slot.");
    await state.selector.setOpen(true, slot);

    const { selectorState, bibleDataManager } = {
      selectorState: state.selector,
      bibleDataManager: state.bibleData,
    };

    act(() => {
      render(
        <BibleSelector
          isOpen={true}
          onClose={vi.fn()}
          selectorState={selectorState}
          bibleDataManager={bibleDataManager}
          app={state.app}
        />,
        container
      );
    });

    // Open the translation modal and expand the custom translation panel
    act(() => {
      selectorState.selectingTranslation.value = true;
      selectorState.showCustomTranslation.value = true;
    });

    await waitFor(() =>
      Boolean(container.querySelector('input[aria-label="Enter URL"]'))
    );

    const urlInput = container.querySelector(
      'input[aria-label="Enter URL"]'
    ) as HTMLInputElement;
    expect(urlInput).not.toBeNull();

    act(() => {
      urlInput.value = EXAMPLE_API_ENDPOINT;
      urlInput.dispatchEvent(new Event("input", { bubbles: true }));
      urlInput.dispatchEvent(new Event("change", { bubbles: true }));
    });

    expect(selectorState.inputValue.value).toBe(EXAMPLE_API_ENDPOINT);

    const importButton = Array.from(container.querySelectorAll("button")).find(
      (btn) => btn.textContent?.trim() === "Import"
    ) as HTMLButtonElement | undefined;
    expect(importButton).toBeDefined();

    act(() => {
      importButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    // After import the custom translation should appear in apiTranslations
    await waitFor(() =>
      selectorState.apiTranslations.value.some((group) =>
        group.translations.some((t) => t.id === "CST")
      )
    );

    const allTranslations = selectorState.apiTranslations.value.flatMap(
      (group) => group.translations
    );
    expect(allTranslations.some((t) => t.id === "CST")).toBe(true);
  });
});

describe("BibleSelector sharing translations", () => {
  let container: HTMLDivElement;

  function makeTranslation(
    id: string,
    languageEnglishName: string,
    numberOfBooks = 66
  ): Translation {
    return {
      id,
      name: `${id} Bible`,
      englishName: `${id} Bible`,
      languageEnglishName,
      website: "https://example.com",
      licenseUrl: "https://example.com/license",
      shortName: id,
      language: languageEnglishName.slice(0, 3).toLowerCase(),
      textDirection: "ltr",
      availableFormats: ["json"],
      listOfBooksApiLink: `/api/${id}/books.json`,
      numberOfBooks,
      totalNumberOfChapters: 1189,
      totalNumberOfVerses: 31102,
    };
  }

  let setClipboard: Mock;

  beforeEach(() => {
    jsdom.reconfigure({ url: "https://seedbible.org/somepage" });

    // Clear persisted per-translation endpoints so state does not leak in
    // from earlier tests (which would mark default-endpoint translations as
    // non-default).
    localStorage.clear();

    container = document.createElement("div");
    document.body.appendChild(container);

    (window.navigator as any).clipboard = {
      writeText: vi.fn().mockResolvedValue(undefined),
    };

    setClipboard = window.navigator.clipboard.writeText as Mock;
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  async function openTranslationModalWithGroup(
    translationId: string,
    languageEnglishName: string,
    customEndpoint?: string
  ) {
    const translation = makeTranslation(translationId, languageEnglishName);

    // When a custom endpoint is supplied, serve the translation from that
    // endpoint so the manager records it against the endpoint and the real
    // getTranslationEndpointInfo() reports it as non-default.
    const responses = customEndpoint
      ? {
          [new URL("api/available_translations.json", customEndpoint).href]:
            createResponse({ translations: [translation] }),
        }
      : undefined;

    const { selectorState, bibleDataManager, state } =
      await createSelectorFixture({
        responses,
      });

    if (customEndpoint) {
      await bibleDataManager.getTranslations(customEndpoint);
    }

    act(() => {
      render(
        <BibleSelector
          isOpen={true}
          onClose={vi.fn()}
          selectorState={selectorState}
          bibleDataManager={bibleDataManager}
          app={state.app}
        />,
        container
      );
    });

    act(() => {
      setAvailableTranslations([translation], bibleDataManager);
      selectorState.showAllLanguages.value = "all";
      selectorState.selectingTranslation.value = true;
      // Setting a query causes the language group to auto-expand
      selectorState.languageQuery.value = translationId.toLowerCase();
    });

    await waitFor(() => Boolean(container.querySelector(".share-btn")));

    return { selectorState, bibleDataManager };
  }

  it("clicking share on a default-endpoint translation copies a URL naming it in the path", async () => {
    await openTranslationModalWithGroup("AAB", "English");

    const shareButton = container.querySelector(
      ".share-btn"
    ) as HTMLButtonElement | null;
    expect(shareButton).not.toBeNull();

    act(() => {
      shareButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    await waitFor(() => setClipboard.mock.calls.length > 0);

    const copiedUrl = new URL(setClipboard.mock.calls[0]![0] as string);
    expect(copiedUrl.hostname).toBe("seedbible.org");
    expect(copiedUrl.pathname).toBe("/en/AAB/genesis/1");
    expect(copiedUrl.searchParams.has("translation")).toBe(false);
  });

  it("shares the chosen translation, not the one the sharer is reading", async () => {
    // The regression itself. Every other case here starts from a page whose
    // path names no translation, where setting `?translation=` happened to
    // work — so only this one actually pits the query against the path, which
    // is what the old link did and lost: the recipient opened NIV.
    jsdom.reconfigure({ url: "https://seedbible.org/en/NIV/exodus/2" });

    await openTranslationModalWithGroup("AAB", "English");

    act(() => {
      container
        .querySelector(".share-btn")
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    await waitFor(() => setClipboard.mock.calls.length > 0);

    const copiedUrl = new URL(setClipboard.mock.calls[0]![0] as string);
    // AAB, the translation whose row was clicked — and the reader's position
    // is carried over rather than reset.
    expect(copiedUrl.pathname).toBe("/en/AAB/exodus/2");
    expect(copiedUrl.searchParams.has("translation")).toBe(false);
  });

  it("clicking share on a non-default-endpoint translation copies a URL with the full books.json URL", async () => {
    const customEndpoint = `${EXAMPLE_API_ENDPOINT}/`;
    await openTranslationModalWithGroup("CST", "Klingon", customEndpoint);

    const shareButton = container.querySelector(
      ".share-btn"
    ) as HTMLButtonElement | null;
    expect(shareButton).not.toBeNull();

    act(() => {
      shareButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    await waitFor(() => setClipboard.mock.calls.length > 0);

    const copiedUrl = new URL(setClipboard.mock.calls[0]![0] as string);
    expect(copiedUrl.hostname).toBe("seedbible.org");
    // The whole books.json URL is one path segment, so its slashes stay
    // encoded rather than splitting the path into extra segments.
    const [, language, translationSegment, book, chapter] =
      copiedUrl.pathname.split("/");
    expect(language).toBe("en");
    expect(decodeURIComponent(translationSegment!)).toContain("example.test");
    expect(decodeURIComponent(translationSegment!)).toContain("CST");
    expect(decodeURIComponent(translationSegment!)).toContain("books.json");
    expect(book).toBe("genesis");
    expect(chapter).toBe("1");
    expect(copiedUrl.searchParams.has("translation")).toBe(false);
  });
});

describe("BibleSelector offline downloads", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    jsdom.reconfigure({ url: "https://seedbible.org/?useFreeBibleAPI" });
    localStorage.clear();
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  /**
   * Opens the translation list with the AAB group expanded, backed by an
   * in-memory download store (jsdom has no IndexedDB, so without one the
   * download controls correctly render nothing).
   */
  async function openTranslationList(
    options: { offlineStore?: OfflineTranslationStore | null } = {}
  ) {
    const store =
      options.offlineStore === undefined
        ? createInMemoryTranslationStore()
        : options.offlineStore;

    const state = await createTestSeedBibleState({
      responses: {
        ...createDefaultSelectorManagerResponseMap(),
        [makeUrl("/api/AAB/complete.json")]: createStreamingResponse(
          makeCompleteTranslation(aabBooks, 2, { sha256: "hash-one" })
        ),
      },
      offlineStore: store,
    });

    const slot = state.tabsLayout.slots.value[0] as TabSlot;
    await state.selector.setOpen(true, slot);

    act(() => {
      render(
        <BibleSelector
          isOpen={true}
          onClose={vi.fn()}
          selectorState={state.selector}
          bibleDataManager={state.bibleData}
          app={state.app}
        />,
        container
      );
    });

    act(() => {
      state.selector.showAllLanguages.value = "all";
      state.selector.selectingTranslation.value = true;
      state.selector.languageQuery.value = "aab";
    });

    await waitFor(() =>
      Boolean(container.querySelector(".translation-option"))
    );

    return { state, store };
  }

  function offlineButton(modifier?: string): HTMLButtonElement | null {
    return container.querySelector(
      modifier ? `.sb-offline-btn.${modifier}` : ".sb-offline-btn"
    );
  }

  it("renders nothing when the device can't store downloads", async () => {
    await openTranslationList({ offlineStore: null });

    expect(container.querySelector(".translation-option")).not.toBeNull();
    expect(offlineButton()).toBeNull();
  });

  it("downloads the translation when the download button is clicked", async () => {
    const { state, store } = await openTranslationList();

    const button = offlineButton();
    expect(button?.getAttribute("aria-label")).toBe("Download for offline use");

    act(() => {
      button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    await waitFor(() => state.bibleData.offline.isDownloaded("AAB"));

    expect(await store!.getChapter("AAB", "GEN", 1)).not.toBeNull();
    // The button now offers to remove the download instead.
    await waitFor(() => Boolean(offlineButton("downloaded")));
    expect(offlineButton("downloaded")?.getAttribute("aria-label")).toContain(
      "Available offline"
    );
  });

  it("asks for confirmation before removing a download, and removes it on confirm", async () => {
    const { state } = await openTranslationList();

    act(() => {
      offlineButton()?.dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await waitFor(() => Boolean(offlineButton("downloaded")));

    act(() => {
      offlineButton("downloaded")?.dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });

    await waitFor(() =>
      Boolean(container.querySelector(".translationDeleteModal"))
    );
    // Still downloaded — the confirmation alone must not delete anything.
    expect(state.bibleData.offline.isDownloaded("AAB")).toBe(true);

    act(() => {
      container
        .querySelector(".sb-offline-delete-confirm")
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    await waitFor(() => !state.bibleData.offline.isDownloaded("AAB"));
    expect(container.querySelector(".translationDeleteModal")).toBeNull();
  });

  it("disables the custom translation Import button until an address is typed", async () => {
    await openTranslationList();
    act(() =>
      container
        .querySelector<HTMLElement>(".custom-translation-header")!
        .click()
    );
    const importButton =
      container.querySelector<HTMLButtonElement>(".import-btn")!;
    const input = container.querySelector<HTMLInputElement>(
      ".custom-tr-in input, input.custom-tr-in"
    )!;

    // Nothing typed: not clickable, so not focusable either.
    expect(importButton.disabled).toBe(true);

    act(() => {
      input.value = "https://example.test/";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(importButton.disabled).toBe(false);
  });

  describe("importing a custom translation", () => {
    async function openImport(getTranslations: () => Promise<Translation[]>) {
      const { state } = await openTranslationList();
      vi.spyOn(state.bibleData, "getTranslations").mockImplementation(
        getTranslations
      );
      act(() =>
        container
          .querySelector<HTMLElement>(".custom-translation-header")!
          .click()
      );
      const input = container.querySelector<HTMLInputElement>(
        ".custom-tr-in input, input.custom-tr-in"
      )!;
      const type = (value: string) =>
        act(() => {
          input.value = value;
          input.dispatchEvent(new Event("input", { bubbles: true }));
        });
      const importButton = () =>
        container.querySelector<HTMLButtonElement>(".import-btn")!;
      return { state, type, importButton, input };
    }

    it("shows a spinner and blocks a second press while the address is read", async () => {
      let finish: (translations: Translation[]) => void = () => {};
      const { type, importButton } = await openImport(
        () => new Promise<Translation[]>((resolve) => (finish = resolve))
      );
      type("https://example.test/");

      act(() => importButton().click());

      expect(importButton().getAttribute("aria-disabled")).toBe("true");
      expect(importButton().getAttribute("aria-busy")).toBe("true");
      expect(importButton().querySelector(".sb-spinner")).not.toBeNull();

      await act(async () => finish([]));
    });

    it("gives up on an address that never answers, so Import can be used again", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        const { type, importButton } = await openImport(
          () => new Promise<Translation[]>(() => {})
        );
        type("https://example.test/");

        act(() => importButton().click());
        expect(importButton().getAttribute("aria-disabled")).toBe("true");

        await act(async () => {
          await vi.advanceTimersByTimeAsync(15_000);
        });

        expect(
          container.querySelector(".custom-tr-error")?.textContent
        ).toContain("Couldn't load translations");
        expect(importButton().getAttribute("aria-disabled")).toBe("false");
      } finally {
        vi.useRealTimers();
      }
    });

    it("keeps focus on Import while it reads the address, and ignores a second press", async () => {
      const getTranslations = vi.fn(() => new Promise<Translation[]>(() => {}));
      const { type, importButton } = await openImport(getTranslations);
      type("https://example.test/");
      act(() => importButton().focus());

      act(() => importButton().click());
      act(() => importButton().click());

      // A disabled button loses focus in a real browser (jsdom keeps it).
      expect(importButton().disabled).toBe(false);
      expect(document.activeElement).toBe(importButton());
      expect(getTranslations).toHaveBeenCalledTimes(1);
    });

    it("asks for a fresh request on every try, so a stuck one is not handed back", async () => {
      const { state, type, importButton } = await openImport(async () => []);
      type("https://example.test/");

      await act(async () => importButton().click());

      expect(state.bibleData.getTranslations).toHaveBeenCalledWith(
        "https://example.test/",
        { refresh: true }
      );
    });

    it("says so when the address has no translations, and clears the message on typing", async () => {
      const { type, importButton } = await openImport(async () => []);
      type("https://example.test/");

      await act(async () => importButton().click());

      await waitFor(() => Boolean(container.querySelector(".custom-tr-error")));
      expect(
        container.querySelector(".custom-tr-error")?.textContent
      ).toContain("No translations were found");
      expect(importButton().disabled).toBe(false);

      type("https://example.test/other");
      expect(container.querySelector(".custom-tr-error")).toBeNull();
    });

    it("says so when the address can't be read", async () => {
      const { type, importButton } = await openImport(async () => {
        throw new Error("offline");
      });
      type("https://example.test/");

      await act(async () => importButton().click());

      await waitFor(() => Boolean(container.querySelector(".custom-tr-error")));
      expect(
        container.querySelector(".custom-tr-error")?.textContent
      ).toContain("Couldn't load translations");
    });

    it("imports on Enter in the address box, clears it and switches to the translation", async () => {
      const { state, type, input } = await openImport(async () => [
        {
          id: "AAB",
          name: "AAB Bible",
          shortName: "AAB",
        } as Translation,
      ]);
      type("https://example.test/");

      await act(async () => {
        input.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Enter",
            bubbles: true,
            cancelable: true,
          })
        );
      });

      await waitFor(() => state.selector.inputValue.value === "");
      expect(state.selector.customTranslationStatus.value).toBe("idle");
    });
  });

  it("keeps focus on the download button as it turns into the progress button and back", async () => {
    const { state } = await openTranslationList();
    // A read-only view of the manager's own signal; the test stands in for it.
    const downloads = state.bibleData.offline.downloads as { value: unknown };
    const button = offlineButton() as HTMLButtonElement;
    act(() => button.focus());

    act(() => {
      downloads.value = new Map([
        ["AAB", { phase: "downloading", ratio: null, receivedBytes: 10 }],
      ]);
    });
    await waitFor(() => Boolean(offlineButton("downloading")));
    expect(document.activeElement).toBe(offlineButton("downloading"));
    expect(offlineButton("downloading")).toBe(button);

    act(() => {
      downloads.value = new Map();
    });
    await waitFor(() => !offlineButton("downloading"));
    expect(document.activeElement).toBe(offlineButton());
    expect(offlineButton()).toBe(button);
  });

  it("keeps the download when the confirmation is cancelled", async () => {
    const { state } = await openTranslationList();

    act(() => {
      offlineButton()?.dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await waitFor(() => Boolean(offlineButton("downloaded")));

    act(() => {
      offlineButton("downloaded")?.dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await waitFor(() =>
      Boolean(container.querySelector(".translationDeleteModal"))
    );

    act(() => {
      container
        .querySelector(".sb-offline-delete-cancel")
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    await waitFor(() => !container.querySelector(".translationDeleteModal"));
    expect(state.bibleData.offline.isDownloaded("AAB")).toBe(true);
  });

  it("puts focus on Cancel when the remove confirmation opens, and Escape closes it back onto the button", async () => {
    const { state } = await openTranslationList();
    act(() => {
      offlineButton()?.dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await waitFor(() => Boolean(offlineButton("downloaded")));
    const removeButton = offlineButton("downloaded") as HTMLElement;
    act(() => removeButton.focus());
    act(() => removeButton.click());
    await waitFor(() =>
      Boolean(container.querySelector(".translationDeleteModal"))
    );

    expect(document.activeElement).toBe(
      container.querySelector(".sb-offline-delete-cancel")
    );

    act(() => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        })
      );
    });

    await waitFor(() => !container.querySelector(".translationDeleteModal"));
    expect(state.bibleData.offline.isDownloaded("AAB")).toBe(true);
    expect(document.activeElement).toBe(removeButton);
  });

  it("offers an update button once the API reports a newer version", async () => {
    const { state } = await openTranslationList();

    act(() => {
      offlineButton()?.dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await waitFor(() => Boolean(offlineButton("downloaded")));
    expect(offlineButton("update")).toBeNull();

    // The API now publishes a different hash for the same translation.
    act(() => {
      state.bibleData.availableTranslations.value =
        state.bibleData.availableTranslations.value.map((translation) =>
          translation.id === "AAB"
            ? { ...translation, sha256: "hash-two" }
            : translation
        );
    });

    await waitFor(() => Boolean(offlineButton("update")));
    expect(offlineButton("update")?.getAttribute("aria-label")).toContain(
      "newer version"
    );
  });

  const downloadedFilterNote = () =>
    container.querySelector(".sb-translation-downloaded-filter");

  it("says when the list is narrowed to saved translations, and widens it on request", async () => {
    const { state } = await openTranslationList();
    expect(await state.bibleData.offline.downloadTranslation("AAB")).toBe(true);
    const slot = state.tabsLayout.slots.value[0] as TabSlot;

    await act(async () => {
      await state.selector.openDownloadedTranslations(slot);
    });

    expect(downloadedFilterNote()?.textContent).toContain(
      "Saved on this device"
    );

    act(() => {
      container
        .querySelector<HTMLButtonElement>(
          ".sb-translation-downloaded-filter-show-all"
        )
        ?.click();
    });

    expect(downloadedFilterNote()).toBeNull();
    expect(state.selector.downloadedOnly.value).toBe(false);
  });

  it("doesn't offer to widen a narrowed list's empty search beyond saved translations", async () => {
    const { state } = await openTranslationList();
    expect(await state.bibleData.offline.downloadTranslation("AAB")).toBe(true);
    const slot = state.tabsLayout.slots.value[0] as TabSlot;
    // The view-mode setting most visitors have, which on its own makes an
    // empty search offer to include partial translations.
    state.selector.showAllLanguages.value = "complete";

    await act(async () => {
      await state.selector.openDownloadedTranslations(slot);
    });
    act(() => {
      state.selector.languageQuery.value = "no such translation";
    });

    const list = container.querySelector(".sb-translation-list-empty");
    expect(list?.textContent).toContain("No results found.");
    // That offer would only flip the view-mode setting, which the saved-only
    // list ignores — a button that does nothing.
    expect(list?.textContent).not.toContain("expand your search");
  });

  it("shows no narrowed-list note when the list is opened the usual way", async () => {
    const { state } = await openTranslationList();
    expect(await state.bibleData.offline.downloadTranslation("AAB")).toBe(true);

    expect(container.querySelector(".translation-option")).not.toBeNull();
    expect(downloadedFilterNote()).toBeNull();
  });
});

describe("BibleSelector loading and failure states", () => {
  let container: HTMLDivElement;
  let errorSpy: Mock;
  const catalogUrl = makeUrl("/api/available_translations.json");

  beforeEach(() => {
    jsdom.reconfigure({ url: "https://seedbible.org/?useFreeBibleAPI" });
    localStorage.clear();
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(async () => {
    render(null, container);
    container.remove();
    await new Promise((resolve) => setTimeout(resolve, 0));
    errorSpy.mockRestore();
  });

  /**
   * A first visit: the reader has its own translation's books and the
   * catalog hasn't been fetched. `respond` can take over any request; return
   * undefined to let the usual mocked response through.
   */
  async function createFirstVisit(
    respond: (url: string) => Promise<unknown> | undefined
  ) {
    const state = await createTestSeedBibleState({
      responses: createDefaultSelectorManagerResponseMap(),
    });
    const mockedFetch = globalThis.fetch;
    globalThis.fetch = ((url: string, init?: RequestInit) =>
      respond(String(url)) ??
      mockedFetch(url, init)) as unknown as typeof globalThis.fetch;
    const slot = state.tabsLayout.slots.value[0] as TabSlot;

    act(() => {
      render(
        <BibleSelector
          isOpen={state.selector.isOpen.value}
          onClose={vi.fn()}
          selectorState={state.selector}
          bibleDataManager={state.bibleData}
          app={state.app}
        />,
        container
      );
    });
    return { state, slot };
  }

  /**
   * Opens a tab on a translation whose books haven't loaded. The API caches
   * responses, so the reader's own translation would never reach the network
   * again; a new tab on a translation whose requests are failing is left
   * reading a translation nothing has loaded.
   */
  async function openTabOnUnloadedTranslation(
    state: SeedBibleState,
    translationId: string
  ): Promise<TabSlot> {
    const tab = state.tabs.addTab(undefined, {
      initialTranslationId: translationId,
      initialBookId: "MAT",
      initialChapterNumber: 1,
    });
    const slotId = state.tabsLayout.slots.value[0]!.id;
    state.tabsLayout.openTabInSlot(slotId, tab.id);
    await waitFor(() => tab.readingState.loading.value === false);
    const slot = state.tabsLayout.slots.value.find((s) => s.id === slotId)!;
    expect(slot.tab?.readingState.translationId.value).toBe(translationId);
    return slot;
  }

  function deferred() {
    let resolve!: () => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<void>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  const text = () => container.textContent ?? "";
  const tryAgainButton = () =>
    Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === "Try again"
    );

  it("shows a loading message in place of the books until they arrive", async () => {
    let booksArrive = false;
    const books = deferred();
    const { state } = await createFirstVisit((url) => {
      if (!url.includes("/NIV/")) return undefined;
      return booksArrive
        ? books.promise.then(
            () => createDefaultSelectorManagerResponseMap()[url]
          )
        : Promise.reject(new Error("Network error"));
    });
    const slot = await openTabOnUnloadedTranslation(state, "NIV");
    booksArrive = true;

    let opening!: Promise<void>;
    act(() => {
      opening = state.selector.setOpen(true, slot);
    });
    await waitFor(() => text().includes("Loading books…"));
    expect(container.querySelector("#booktab-MAT")).toBeNull();

    books.resolve();
    await act(async () => {
      await opening;
    });
    await waitFor(() => Boolean(container.querySelector("#booktab-MAT")));
    expect(text()).not.toContain("Loading books…");
  });

  it("explains a failed book load and loads the books on Try again", async () => {
    let booksFail = true;
    const { state } = await createFirstVisit((url) =>
      url.includes("/NIV/") && booksFail
        ? Promise.reject(new Error("Network error"))
        : undefined
    );
    const slot = await openTabOnUnloadedTranslation(state, "NIV");

    await act(async () => {
      await state.selector.setOpen(true, slot);
    });
    await waitFor(() => text().includes("The books couldn't be loaded."));
    expect(container.querySelector("#booktab-MAT")).toBeNull();

    booksFail = false;
    await act(async () => {
      tryAgainButton()!.click();
    });
    await waitFor(() => Boolean(container.querySelector("#booktab-MAT")));
    expect(text()).not.toContain("The books couldn't be loaded.");
  });

  it("shows the translation list is still loading while the catalog downloads", async () => {
    const catalog = deferred();
    const { state, slot } = await createFirstVisit((url) =>
      url === catalogUrl
        ? catalog.promise.then(
            () => createDefaultSelectorManagerResponseMap()[catalogUrl]
          )
        : undefined
    );

    await act(async () => {
      await state.selector.setOpen(true, slot);
      state.selector.selectingTranslation.value = true;
    });
    await waitFor(() => text().includes("Loading translations…"));

    await act(async () => {
      catalog.resolve();
    });
    await waitFor(() => !text().includes("Loading translations…"));
    expect(state.bibleData.catalogStatus.value).toBe("loaded");
  });

  it("says the translation list may be incomplete when the catalog fails, and fills it in on Try again", async () => {
    let catalogFails = true;
    const { state, slot } = await createFirstVisit((url) =>
      url === catalogUrl && catalogFails
        ? Promise.reject(new Error("Network error"))
        : undefined
    );

    await act(async () => {
      await state.selector.setOpen(true, slot);
      state.selector.selectingTranslation.value = true;
    });
    await waitFor(() =>
      text().includes("Couldn't load the full list of translations")
    );
    // The book grid is unaffected: the reader's books are still there.
    expect(state.selector.booksStatus.value).toBe("ready");

    catalogFails = false;
    await act(async () => {
      tryAgainButton()!.click();
    });
    await waitFor(() => state.bibleData.catalogStatus.value === "loaded");
    await waitFor(
      () =>
        !text().includes("Couldn't load the full list of translations") &&
        !text().includes("Loading translations…")
    );
    expect(state.selector.availableTranslations.value.map((t) => t.id)).toEqual(
      expect.arrayContaining(["AAB", "BSB", "NIV"])
    );
  });

  it("explains a picked translation that fails to load, and keeps the list open", async () => {
    const { state, slot } = await createFirstVisit((url) =>
      url.includes("/NIV/")
        ? Promise.reject(new Error("Network error"))
        : undefined
    );

    await act(async () => {
      await state.selector.setOpen(true, slot);
      state.selector.selectingTranslation.value = true;
    });
    await waitFor(() => state.bibleData.catalogStatus.value === "loaded");

    await act(async () => {
      await state.selector.pickTranslation("NIV");
    });
    await waitFor(() => text().includes("NIV couldn't be loaded."));
    expect(state.selector.selectingTranslation.value).toBe(true);
    expect(tryAgainButton()).toBeDefined();
  });
  it("closes only the Apocrypha info popup on Escape, with focus back on its button", async () => {
    const onClose = vi.fn();
    const { selectorState, bibleDataManager, state } =
      await createSelectorFixture();
    selectorState.localSelectedTestament.value = 3;

    act(() => {
      render(
        withWindows(
          state,
          <BibleSelector
            isOpen={true}
            onClose={onClose}
            selectorState={selectorState}
            bibleDataManager={bibleDataManager}
            app={state.app}
          />
        ),
        container
      );
    });

    await waitFor(() =>
      Boolean(
        container.querySelector('button[aria-label="About the Apocrypha"]')
      )
    );
    const infoButton = container.querySelector<HTMLButtonElement>(
      'button[aria-label="About the Apocrypha"]'
    )!;
    act(() => infoButton.focus());
    act(() => {
      infoButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await waitFor(() => Boolean(document.querySelector("#apocrypha-info")));

    const dialog = apocryphaWindow()!;
    expect(dialog.contains(document.activeElement)).toBe(true);

    act(() => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
      );
    });

    await waitFor(() => !document.querySelector("#apocrypha-info"));
    expect(onClose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(
      container.querySelector('button[aria-label="About the Apocrypha"]')
    );
  });
});
