import { createAttachedReadingStates } from "@packages/seed-bible/seed-bible/managers/TabsManager";
import { render } from "preact";
import { act } from "preact/test-utils";
import { createDiscoverManager } from "@packages/seed-bible/seed-bible/managers/DiscoverManager";
import { createModalManager } from "@packages/seed-bible/seed-bible/managers/ModalManager";
import { batch, computed, signal, type Signal } from "@preact/signals";
import {
  PANEL_PCT,
  TabSlotReader,
} from "@packages/seed-bible/seed-bible/components/TabsLayout";
import type {
  BibleReadingState,
  VisibleVerseRange,
  SelectedFootnote,
  VerseDecoration,
} from "@packages/seed-bible/seed-bible/managers/BibleReadingManager";
import type { BibleSelectorState } from "@packages/seed-bible/seed-bible/managers/BibleSelectorManager";
import type { TabSlot } from "@packages/seed-bible/seed-bible/managers/TabsLayoutManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import type { TranslationBookChapter } from "@packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";
import { createBibleToolsManager } from "@packages/seed-bible/seed-bible/managers/BibleToolsManager";
import type { Mock } from "vitest";
import type { ReadingExtensionRuntime } from "@packages/seed-bible/seed-bible/managers";
import type { BrandingConfig } from "@packages/seed-bible/seed-bible/app/appConfig";

type ReaderFixture = {
  slot: TabSlot;
  selectorState: BibleSelectorState;
  readingState: BibleReadingState;
  chapterData: Signal<TranslationBookChapter | null>;
  highlights: Signal<BibleReadingState["highlights"]["value"]>;
  decorations: Signal<VerseDecoration[]>;
  selectedVerses: BibleReadingState["selectedVerses"];
  selectedFootnote: Signal<SelectedFootnote | null>;
  discoveredCrossReferences: Signal<unknown[]>;
  selectVerse: Mock;
  selectFootnote: Mock;
  setOpen: Mock;
};

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } =
    await import("../../../unit/seed-bible/testUtils/mockI18n");
  return mockI18nManager();
});
const testBranding: BrandingConfig = {
  appName: "Test App",
  shortName: "Test",
  logo: "",
  icon: "",
  websiteUrl: "https://example.com",
  disabledToolbarTools: [],
};

function createFixture(): ReaderFixture {
  const chapterData = signal<TranslationBookChapter | null>({
    translation: {
      id: "BSB",
      name: "Berean Standard Bible",
      englishName: "Berean Standard Bible",
      website: "https://example.com",
      licenseUrl: "https://example.com/license",
      shortName: "BSB",
      language: "eng",
      textDirection: "ltr",
      availableFormats: ["json"],
      listOfBooksApiLink: "/api/BSB/books.json",
      numberOfBooks: 66,
      totalNumberOfChapters: 1189,
      totalNumberOfVerses: 31102,
    },
    book: {
      id: "GEN",
      name: "Genesis",
      commonName: "Genesis",
      title: null,
      order: 1,
      numberOfChapters: 50,
      firstChapterNumber: 1,
      firstChapterApiLink: "/api/BSB/GEN/1.json",
      lastChapterNumber: 50,
      lastChapterApiLink: "/api/BSB/GEN/50.json",
      totalNumberOfVerses: 1533,
    },
    thisChapterLink: "/api/BSB/GEN/1.json",
    thisChapterAudioLinks: {},
    thisChapterAudioTimings: {},
    nextChapterApiLink: "/api/BSB/GEN/2.json",
    nextChapterAudioLinks: {},
    nextChapterAudioTimings: {},
    previousChapterApiLink: null,
    previousChapterAudioLinks: null,
    previousChapterAudioTimings: null,
    numberOfVerses: 2,
    chapter: {
      number: 1,
      content: [
        {
          type: "verse",
          number: 1,
          content: ["In the beginning God created."],
        },
      ],
      footnotes: [],
    },
  });

  const selectedVerses = signal<BibleReadingState["selectedVerses"]["value"]>(
    []
  );
  const highlights = signal<BibleReadingState["highlights"]["value"]>({
    highlights: [],
  });
  const decorations = signal<VerseDecoration[]>([]);
  const selectedFootnote = signal<SelectedFootnote | null>(null);
  const discoveredCrossReferences = signal<unknown[]>([]);
  const selectVerse = vi.fn();
  const selectFootnote = vi.fn();
  const setOpen = vi.fn(async () => undefined);

  const currentTranslation = computed(
    () => chapterData.value?.translation ?? null
  );

  const readingState = {
    translationId: signal("BSB"),
    bookId: signal("GEN"),
    chapterNumber: signal(1),
    availableTranslations: signal({
      translations: [chapterData.value!.translation],
    }),
    translationBooks: signal({
      translation: chapterData.value!.translation,
      books: [chapterData.value!.book],
    }),
    translation: currentTranslation,
    chapterData,
    selectedVerses,
    selectedFootnote,
    decorations,
    loading: signal(false),
    scrollPosition: signal(0),
    scrollToVerse: signal<number | null>(null),
    readAlongVerse: signal<{ verse: number } | null>(null),
    error: signal<string | null>(null),
    failedTranslationId: signal<string | null>(null),
    retryLoad: vi.fn(async () => undefined),
    selectVerse,
    selectFootnote,
    highlightSelectedVerses: vi.fn(async () => undefined),
    unhighlightSelectedVerses: vi.fn(async () => undefined),
    decorateVerses: vi.fn(() => "decoration-1"),
    removeDecoration: vi.fn(),
    clearSelectedVerses: vi.fn(),
    selectTranslation: vi.fn(async () => undefined),
    selectBook: vi.fn(async () => undefined),
    selectChapter: vi.fn(async () => undefined),
    loadPreviousChapter: vi.fn(async () => undefined),
    loadNextChapter: vi.fn(async () => undefined),
    hasNext: computed(() => !!chapterData.value?.nextChapterApiLink),
    hasPrevious: computed(() => !!chapterData.value?.previousChapterApiLink),
    nextChapterPosition: computed(() => null),
    previousChapterPosition: computed(() => null),
    getAdjacentChapter: vi.fn(async () => null),
    selectTranslationAndChapter: vi.fn(async () => undefined),
    highlights,
    defaultTranslation: { id: "BSB", language: "en" },
    chapterDataPromise: Promise.resolve(),
    initialChapterLoadSettled: signal(true),
    initialLoadSettled: computed(() => true),
    initialChapterLoadUnreliable: signal(false),
    isChapterContentStale: computed(() => chapterData.value === null),
    discoveredContent: signal([]),
    featuredContent: signal([]),
    discoveredCrossReferences,
    discoveredStudyNotes: signal([]),
    isDiscovering: signal(false),
    showDiscoveryLoader: signal(false),
    discoverContentPanelInline: signal(true),
    disableExtension: vi.fn(async () => undefined),
    enableExtension: vi.fn(async () => undefined),
    isShared: signal(false),
    showDiscoveredContent: signal(true),
    userDismissedHiddenContentWarning: signal(false),
    turnOnDiscoveredContent: vi.fn(),
    hasHiddenDiscoveredContent: signal(false),
    dismissHiddenContentWarning: vi.fn(),
    showSharedSessionHint: signal(false),
    dismissSharedSessionHint: vi.fn(),
    dispose: vi.fn(async () => undefined),
    enabledExtensions: signal<ReadingExtensionRuntime[]>([]),
    isExtensionEnabled: vi.fn(() => false),
    getUrlQueryParams: vi.fn(() => ({})),
    getUrlPathOverride: vi.fn(() => null),
    requestUrlUpdate: vi.fn(),
    onNavigate: vi.fn(() => () => {}),
    shortSubTitle: signal<string>(""),
    shortTitle: signal<string>(""),
    subTitle: signal<string>(""),
    title: signal<string>(""),
    selectionAnnotations: signal([]),
    pendingAnnotationScrollVerse: signal<number | null>(null),
    visibleVerseRange: signal<VisibleVerseRange | null>(null),
    visibleAreas: signal<ReadonlyMap<string, VisibleVerseRange>>(new Map()),
    selectedVerseEl: signal<HTMLElement | null>(null),
  } as BibleReadingState;

  const selectorState = {
    setOpen,
    selectingTranslation: signal(false),
  } as any as BibleSelectorState;

  const slot: TabSlot = {
    id: "slot-1",
    tab: null,
  };

  return {
    slot,
    selectorState,
    readingState,
    chapterData,
    highlights,
    decorations,
    selectedVerses,
    selectedFootnote,
    discoveredCrossReferences,
    selectVerse,
    selectFootnote,
    setOpen,
  };
}

function createSavesStub() {
  return {
    isLocationSaved: vi.fn(() => false),
    getSaveForLocation: vi.fn(() => undefined),
    addSave: vi.fn(async () => true),
  };
}

function createBookmarksStub() {
  return {
    getBookmarksForLocation: vi.fn(() => []),
  };
}

function createMobileState(): SeedBibleState {
  const discover = createDiscoverManager({ modals: createModalManager() });
  return {
    app: {
      isMobile: signal(true),
      effectiveSlots: signal([{ id: "slot-1", tab: null }]),
      effectivePanes: signal([]),
      isDiscoverOpen: discover.isDiscoverOpen,
    },
    selector: {
      selectingTranslation: signal(false),
      setOpen: vi.fn(async () => undefined),
    },
    bibleData: {
      getPreviousChapter: vi.fn(async () => null),
      getNextChapter: vi.fn(async () => null),
    },
    sidebar: {
      openSettings: vi.fn(),
      openSidebar: vi.fn(),
      openSettingsToView: vi.fn(),
    },
    login: {
      userId: signal<string | null>(null),
      profile: signal<{ name?: string; pictureUrl?: string } | null>(null),
      getUserProfile: vi.fn().mockResolvedValue({ name: "" }),
    },
    os: {
      connectionId: "test-connection",
    },
    tools: createBibleToolsManager(testBranding),
    saves: createSavesStub(),
    bookmarks: createBookmarksStub(),
    tabs: createAttachedReadingStates() as any,
    panes: {} as any,
    modals: { openModal: vi.fn(), closeModal: vi.fn() },
    discover,
    playlists: {
      playing: signal(null),
      openingPlayback: signal(false),
      view: signal(null),
      actualView: signal(null),
      isMobile: signal(false),
    },
    features: {
      isFeatureEnabled: vi.fn(() => signal(true)),
    },
    settings: {
      settings: signal({ discoveredContent: { showContent: true } }),
    },
    friends: { friends: signal([]), friendIds: signal([]) },
    annotations: {
      getAnnotationsForChapter: vi.fn(() => signal([])),
      visibleAnnotationsForChapter: vi.fn(() => []),
      pendingCountForChapter: vi.fn(() => 0),
      sync: {
        pendingCount: signal(0),
      },
    },
    readingPlans: {
      getReadingPlansForChapter: vi.fn(() => []),
    },
  } as any as SeedBibleState;
}

function createDesktopState(): SeedBibleState {
  const discover = createDiscoverManager({ modals: createModalManager() });
  return {
    app: {
      isMobile: signal(false),
      effectiveSlots: signal([{ id: "slot-1", tab: null }]),
      effectivePanes: signal([]),
      isDiscoverOpen: discover.isDiscoverOpen,
    },
    selector: {
      selectingTranslation: signal(false),
      setOpen: vi.fn(async () => undefined),
    },
    bibleData: {
      getPreviousChapter: vi.fn(async () => null),
      getNextChapter: vi.fn(async () => null),
    },
    sidebar: {
      openSettings: vi.fn(),
      openSidebar: vi.fn(),
    },
    login: {
      userId: signal<string | null>(null),
      profile: signal<{ name?: string; pictureUrl?: string } | null>(null),
      getUserProfile: vi.fn().mockResolvedValue({ name: "" }),
    },
    os: {
      connectionId: "test-connection",
    },
    tools: createBibleToolsManager(testBranding),
    saves: createSavesStub(),
    bookmarks: createBookmarksStub(),
    tabs: createAttachedReadingStates() as any,
    panes: {} as any,
    modals: { openModal: vi.fn(), closeModal: vi.fn() },
    discover,
    playlists: {
      playing: signal(null),
      openingPlayback: signal(false),
      view: signal(null),
      actualView: signal(null),
      isMobile: signal(false),
    },
    features: {
      isFeatureEnabled: vi.fn(() => signal(true)),
    },
    settings: {
      settings: signal({ discoveredContent: { showContent: true } }),
    },
    friends: { friends: signal([]), friendIds: signal([]) },
    annotations: {
      getAnnotationsForChapter: vi.fn(() => signal([])),
      visibleAnnotationsForChapter: vi.fn(() => []),
      pendingCountForChapter: vi.fn(() => 0),
      sync: {
        pendingCount: signal(0),
      },
    },
    readingPlans: {
      getReadingPlansForChapter: vi.fn(() => []),
    },
  } as any as SeedBibleState;
}

function renderTabSlotReader(
  slot: TabSlot,
  readingState: BibleReadingState,
  state: SeedBibleState,
  container: HTMLDivElement
) {
  // Mirrors production (TabsLayout renders `<TabSlotReader tab={slot.tab} />`)
  // so components that read `currentSlot.tab` (e.g. DiscoverContentPanel via
  // BibleReader) see the same tab object the test configured.
  const tab = {
    id: "tab-1",
    title: "Tab 1",
    readingState,
    sharedSession: null,
    sharedChat: null,
  };
  slot.tab = tab;
  act(() => {
    render(<TabSlotReader tab={tab} state={state} slot={slot} />, container);
  });
}

function dispatchTouch(
  element: Element,
  type: "touchstart" | "touchmove" | "touchend" | "touchcancel",
  touchPoints: Array<{ clientX: number; clientY: number }>,
  timeStamp?: number
) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "touches", {
    configurable: true,
    value: touchPoints,
  });
  if (timeStamp !== undefined) {
    Object.defineProperty(event, "timeStamp", {
      configurable: true,
      value: timeStamp,
    });
  }
  element.dispatchEvent(event);
}

// The transforms that park the track over the centre and next-chapter panels,
// built from the component's own constant so the float formatting matches.
const CENTRE_PANEL_TRANSFORM = `translateX(${-PANEL_PCT}%)`;
const NEXT_PANEL_TRANSFORM = `translateX(${-PANEL_PCT * 2}%)`;

/**
 * Records every write to an element's `scrollTop`. These tests assert on the
 * writes themselves, which the stored value alone cannot reveal.
 */
function recordScrollTopWrites(element: HTMLElement): number[] {
  const writes: number[] = [];
  let stored = 0;
  Object.defineProperty(element, "scrollTop", {
    configurable: true,
    get: () => stored,
    set: (value: number) => {
      stored = value;
      writes.push(value);
    },
  });
  return writes;
}

describe("TabSlotReader integration", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  it("saves scroll position in non-mobile layout", () => {
    const { slot, readingState } = createFixture();
    const state = createDesktopState();

    renderTabSlotReader(slot, readingState, state, container);

    const scroller = container.querySelector(
      ".sb-pane-reader"
    ) as HTMLDivElement | null;
    expect(scroller).not.toBeNull();

    act(() => {
      if (!scroller) {
        return;
      }
      scroller.scrollTop = 64;
      scroller.dispatchEvent(new Event("scroll"));
    });

    expect(readingState.scrollPosition.value).toBe(64);
  });

  it("saves scroll position in mobile layout", () => {
    const { slot, readingState, chapterData } = createFixture();
    const state = createMobileState();

    chapterData.value = {
      ...chapterData.value!,
      nextChapterApiLink: null,
      previousChapterApiLink: null,
    };

    renderTabSlotReader(slot, readingState, state, container);

    const scroller = container.querySelector(
      ".sb-reader-swipe-panel-current"
    ) as HTMLDivElement | null;
    expect(scroller).not.toBeNull();

    act(() => {
      if (!scroller) {
        return;
      }
      scroller.scrollTop = 87;
      scroller.dispatchEvent(new Event("scroll"));
    });

    expect(readingState.scrollPosition.value).toBe(87);
  });

  it("scrolls from empty mobile header space without stealing selector taps", () => {
    const { slot, readingState } = createFixture();
    const state = createMobileState();
    renderTabSlotReader(slot, readingState, state, container);
    const panel = container.querySelector<HTMLElement>(
      ".sb-reader-swipe-panel-current"
    )!;
    panel.scrollTo = vi.fn();
    const tap = (suffix: string) => {
      const target = container.querySelector<HTMLElement>(
        ".sb-bible-reader-mobile-header" + suffix
      )!;
      act(() => target.click());
    };

    tap("-book");
    tap("-translation");
    expect(state.selector.setOpen).toHaveBeenCalledTimes(2);
    expect(panel.scrollTo).not.toHaveBeenCalled();

    for (const suffix of ["", "-text", "-title", "-actions"]) {
      tap(suffix);
    }
    expect(panel.scrollTo).toHaveBeenCalledTimes(4);
    expect(panel.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "smooth" });
  });

  it.each([true, false])(
    "tracks the iOS document offset with standalone=%s",
    (standalone) => {
      const { slot, readingState } = createFixture();
      const root = document.documentElement;
      readingState.scrollPosition.value = 180;
      vi.stubGlobal("navigator", { ...navigator, standalone });
      try {
        renderTabSlotReader(slot, readingState, createMobileState(), container);
        const panel = container.querySelector<HTMLElement>(
          ".sb-reader-swipe-panel-current"
        )!;
        expect(root.classList.contains("sb-ios-reader-scroll")).toBe(true);
        const scrollTo = vi.fn();
        const previous = root.scrollTo;
        root.scrollTo = scrollTo;
        try {
          container
            .querySelector<HTMLElement>(".sb-bible-reader-mobile-header-text")!
            .click();
          expect(scrollTo).toHaveBeenCalledWith(
            expect.objectContaining({ top: 0 })
          );
        } finally {
          root.scrollTo = previous;
        }
        expect(root.scrollTop).toBe(180);
        expect(panel.scrollTop).toBe(0);

        for (const offset of [400, 0, 230, 0]) {
          act(() => {
            root.scrollTop = offset;
            window.dispatchEvent(new Event("scroll"));
          });
          expect(readingState.scrollPosition.value).toBe(offset);
        }
        act(() => render(null, container));
        expect(root.classList.contains("sb-ios-reader-scroll")).toBe(false);
      } finally {
        root.scrollTop = 0;
        vi.unstubAllGlobals();
      }
    }
  );

  it("restores slot scroll position in non-mobile layout", () => {
    const { slot, readingState } = createFixture();
    const state = createDesktopState();
    readingState.scrollPosition.value = 245;

    renderTabSlotReader(slot, readingState, state, container);

    const scroller = container.querySelector(
      ".sb-pane-reader"
    ) as HTMLDivElement | null;
    expect(scroller).not.toBeNull();
    expect(scroller?.scrollTop).toBe(245);
  });

  it("restores slot scroll position in mobile layout", () => {
    const { slot, readingState, chapterData } = createFixture();
    const state = createMobileState();
    readingState.scrollPosition.value = 133;

    chapterData.value = {
      ...chapterData.value!,
      nextChapterApiLink: null,
      previousChapterApiLink: null,
    };

    renderTabSlotReader(slot, readingState, state, container);

    const scroller = container.querySelector(
      ".sb-reader-swipe-panel-current"
    ) as HTMLDivElement | null;
    expect(scroller).not.toBeNull();
    expect(scroller?.scrollTop).toBe(133);
  });

  it("returns the reader to the top the moment navigation starts, before the new text arrives", () => {
    const { slot, readingState } = createFixture();
    const state = createDesktopState();

    renderTabSlotReader(slot, readingState, state, container);

    const scroller = container.querySelector(
      ".sb-pane-reader"
    ) as HTMLDivElement | null;
    expect(scroller).not.toBeNull();

    // The reader is partway down the chapter they're reading.
    act(() => {
      if (!scroller) {
        return;
      }
      scroller.scrollTop = 420;
      scroller.dispatchEvent(new Event("scroll"));
    });
    expect(readingState.scrollPosition.value).toBe(420);

    // Navigate. This is what `applyPosition` writes: the scroll reset and the
    // new position together, in one batch, with no content for it yet.
    act(() => {
      batch(() => {
        readingState.scrollPosition.value = 0;
        readingState.chapterNumber.value = 2;
      });
    });

    // Still showing the old chapter's text, so the reader would otherwise be
    // left mid-page with the new chapter's title scrolled off above.
    expect(readingState.chapterData.value?.chapter.number).toBe(1);
    expect(scroller?.scrollTop).toBe(0);
  });

  /**
   * Runs `renderReader` with a stand-in layout (jsdom has none): the reader
   * shows 400px from 100px down the window, and verse 1 is 40px tall, 700px
   * down. Returns every non-zero `scrollTop` the reader set, and whether
   * anything called `scrollIntoView`, which would also scroll the page
   * around the reader (a showcase page around its reader frame).
   */
  function captureVerseScroll(renderReader: () => void) {
    const rafSpy = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((callback: FrameRequestCallback) => {
        callback(0);
        return 0;
      });
    const isVerse = (element: HTMLElement) =>
      element.matches('[data-verse-number="1"]');
    const boxSpy = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        return isVerse(this)
          ? ({ top: 700, height: 40 } as DOMRect)
          : ({ top: 100, height: 400 } as DOMRect);
      });
    const heightSpy = vi
      .spyOn(HTMLElement.prototype, "clientHeight", "get")
      .mockReturnValue(400);
    const scrolled: { element: HTMLElement; top: number }[] = [];
    const scrollTopSpy = vi
      .spyOn(HTMLElement.prototype, "scrollTop", "set")
      .mockImplementation(function (this: HTMLElement, top: number) {
        if (top !== 0) {
          scrolled.push({ element: this, top });
        }
      });
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoView,
    });
    try {
      renderReader();
    } finally {
      rafSpy.mockRestore();
      boxSpy.mockRestore();
      heightSpy.mockRestore();
      scrollTopSpy.mockRestore();
      delete (HTMLElement.prototype as { scrollIntoView?: unknown })
        .scrollIntoView;
    }
    return { scrolled, scrollIntoView };
  }

  /** Verse 1 centred in the reader: 600px down, less (400 - 40) / 2. */
  function expectVerseCentredInReader(
    result: ReturnType<typeof captureVerseScroll>
  ) {
    expect(result.scrolled.map(({ top }) => top)).toEqual([420]);
    expect(
      result.scrolled[0]!.element.querySelector('[data-verse-number="1"]')
    ).not.toBeNull();
    expect(result.scrollIntoView).not.toHaveBeenCalled();
  }

  it("scroll-to-verse centres the verse by scrolling the reader alone in non-mobile layout", () => {
    const { slot, readingState } = createFixture();
    const state = createDesktopState();
    readingState.scrollToVerse.value = 1;

    const result = captureVerseScroll(() =>
      renderTabSlotReader(slot, readingState, state, container)
    );

    expectVerseCentredInReader(result);
    expect(readingState.scrollToVerse.value).toBeNull();
  });

  it("scroll-to-verse centres the verse by scrolling the reader alone in mobile layout", () => {
    const { slot, readingState, chapterData } = createFixture();
    const state = createMobileState();
    readingState.scrollToVerse.value = 1;

    chapterData.value = {
      ...chapterData.value!,
      nextChapterApiLink: null,
      previousChapterApiLink: null,
    };

    const result = captureVerseScroll(() =>
      renderTabSlotReader(slot, readingState, state, container)
    );

    expectVerseCentredInReader(result);
    expect(readingState.scrollToVerse.value).toBeNull();
  });

  it("the user can swipe to the right to go to the previous chapter in mobile layout for left-to-right text", () => {
    vi.useFakeTimers();
    const { slot, readingState, chapterData } = createFixture();
    const state = createMobileState();

    chapterData.value = {
      ...chapterData.value!,
      previousChapterApiLink: "/api/BSB/GEN/0.json",
      nextChapterApiLink: "/api/BSB/GEN/2.json",
      translation: {
        ...chapterData.value!.translation,
        textDirection: "ltr",
      },
    };

    try {
      renderTabSlotReader(slot, readingState, state, container);

      const viewport = container.querySelector(
        ".sb-reader-swipe-viewport"
      ) as HTMLDivElement | null;
      expect(viewport).not.toBeNull();

      act(() => {
        if (!viewport) {
          return;
        }
        dispatchTouch(viewport, "touchstart", [{ clientX: 100, clientY: 50 }]);
        dispatchTouch(viewport, "touchmove", [{ clientX: 220, clientY: 50 }]);
        dispatchTouch(viewport, "touchend", []);
        vi.advanceTimersByTime(250);
      });

      expect(readingState.loadPreviousChapter).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("the user can swipe to the left to go to the next chapter in mobile layout for left-to-right text", () => {
    vi.useFakeTimers();
    const { slot, readingState, chapterData } = createFixture();
    const state = createMobileState();

    chapterData.value = {
      ...chapterData.value!,
      previousChapterApiLink: "/api/BSB/GEN/0.json",
      nextChapterApiLink: "/api/BSB/GEN/2.json",
      translation: {
        ...chapterData.value!.translation,
        textDirection: "ltr",
      },
    };

    try {
      renderTabSlotReader(slot, readingState, state, container);

      const viewport = container.querySelector(
        ".sb-reader-swipe-viewport"
      ) as HTMLDivElement | null;
      expect(viewport).not.toBeNull();

      act(() => {
        if (!viewport) {
          return;
        }
        dispatchTouch(viewport, "touchstart", [{ clientX: 220, clientY: 50 }]);
        dispatchTouch(viewport, "touchmove", [{ clientX: 100, clientY: 50 }]);
        dispatchTouch(viewport, "touchend", []);
        vi.advanceTimersByTime(250);
      });

      expect(readingState.loadNextChapter).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("the user can swipe to the right to go to the next chapter in mobile layout for right-to-left text", () => {
    vi.useFakeTimers();
    const { slot, readingState, chapterData } = createFixture();
    const state = createMobileState();

    chapterData.value = {
      ...chapterData.value!,
      previousChapterApiLink: "/api/BSB/GEN/0.json",
      nextChapterApiLink: "/api/BSB/GEN/2.json",
      translation: {
        ...chapterData.value!.translation,
        textDirection: "rtl",
      },
    };

    try {
      renderTabSlotReader(slot, readingState, state, container);

      const viewport = container.querySelector(
        ".sb-reader-swipe-viewport"
      ) as HTMLDivElement | null;
      expect(viewport).not.toBeNull();

      act(() => {
        if (!viewport) {
          return;
        }
        dispatchTouch(viewport, "touchstart", [{ clientX: 100, clientY: 50 }]);
        dispatchTouch(viewport, "touchmove", [{ clientX: 220, clientY: 50 }]);
        dispatchTouch(viewport, "touchend", []);
        vi.advanceTimersByTime(250);
      });

      expect(readingState.loadNextChapter).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("the user can swipe to the left to go to the previous chapter in mobile layout for right-to-left text", () => {
    vi.useFakeTimers();
    const { slot, readingState, chapterData } = createFixture();
    const state = createMobileState();

    chapterData.value = {
      ...chapterData.value!,
      previousChapterApiLink: "/api/BSB/GEN/0.json",
      nextChapterApiLink: "/api/BSB/GEN/2.json",
      translation: {
        ...chapterData.value!.translation,
        textDirection: "rtl",
      },
    };

    try {
      renderTabSlotReader(slot, readingState, state, container);

      const viewport = container.querySelector(
        ".sb-reader-swipe-viewport"
      ) as HTMLDivElement | null;
      expect(viewport).not.toBeNull();

      act(() => {
        if (!viewport) {
          return;
        }
        dispatchTouch(viewport, "touchstart", [{ clientX: 220, clientY: 50 }]);
        dispatchTouch(viewport, "touchmove", [{ clientX: 100, clientY: 50 }]);
        dispatchTouch(viewport, "touchend", []);
        vi.advanceTimersByTime(250);
      });

      expect(readingState.loadPreviousChapter).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not load a previous chapter on right swipe in left-to-right text when no previous chapter exists", () => {
    vi.useFakeTimers();
    const { slot, readingState, chapterData } = createFixture();
    const state = createMobileState();

    chapterData.value = {
      ...chapterData.value!,
      previousChapterApiLink: null,
      nextChapterApiLink: "/api/BSB/GEN/2.json",
      translation: {
        ...chapterData.value!.translation,
        textDirection: "ltr",
      },
    };

    try {
      renderTabSlotReader(slot, readingState, state, container);

      const viewport = container.querySelector(
        ".sb-reader-swipe-viewport"
      ) as HTMLDivElement | null;
      expect(viewport).not.toBeNull();

      act(() => {
        if (!viewport) {
          return;
        }
        dispatchTouch(viewport, "touchstart", [{ clientX: 100, clientY: 50 }]);
        dispatchTouch(viewport, "touchmove", [{ clientX: 220, clientY: 50 }]);
        dispatchTouch(viewport, "touchend", []);
        vi.advanceTimersByTime(250);
      });

      expect(readingState.loadPreviousChapter).not.toHaveBeenCalled();
      expect(readingState.clearSelectedVerses).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not load a next chapter on left swipe in left-to-right text when no next chapter exists", () => {
    vi.useFakeTimers();
    const { slot, readingState, chapterData } = createFixture();
    const state = createMobileState();

    chapterData.value = {
      ...chapterData.value!,
      previousChapterApiLink: "/api/BSB/GEN/0.json",
      nextChapterApiLink: null,
      translation: {
        ...chapterData.value!.translation,
        textDirection: "ltr",
      },
    };

    try {
      renderTabSlotReader(slot, readingState, state, container);

      const viewport = container.querySelector(
        ".sb-reader-swipe-viewport"
      ) as HTMLDivElement | null;
      expect(viewport).not.toBeNull();

      act(() => {
        if (!viewport) {
          return;
        }
        dispatchTouch(viewport, "touchstart", [{ clientX: 220, clientY: 50 }]);
        dispatchTouch(viewport, "touchmove", [{ clientX: 100, clientY: 50 }]);
        dispatchTouch(viewport, "touchend", []);
        vi.advanceTimersByTime(250);
      });

      expect(readingState.loadNextChapter).not.toHaveBeenCalled();
      expect(readingState.clearSelectedVerses).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not load a next chapter on right swipe in right-to-left text when no next chapter exists", () => {
    vi.useFakeTimers();
    const { slot, readingState, chapterData } = createFixture();
    const state = createMobileState();

    chapterData.value = {
      ...chapterData.value!,
      previousChapterApiLink: "/api/BSB/GEN/0.json",
      nextChapterApiLink: null,
      translation: {
        ...chapterData.value!.translation,
        textDirection: "rtl",
      },
    };

    try {
      renderTabSlotReader(slot, readingState, state, container);

      const viewport = container.querySelector(
        ".sb-reader-swipe-viewport"
      ) as HTMLDivElement | null;
      expect(viewport).not.toBeNull();

      act(() => {
        if (!viewport) {
          return;
        }
        dispatchTouch(viewport, "touchstart", [{ clientX: 100, clientY: 50 }]);
        dispatchTouch(viewport, "touchmove", [{ clientX: 220, clientY: 50 }]);
        dispatchTouch(viewport, "touchend", []);
        vi.advanceTimersByTime(250);
      });

      expect(readingState.loadNextChapter).not.toHaveBeenCalled();
      expect(readingState.clearSelectedVerses).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not load a previous chapter on left swipe in right-to-left text when no previous chapter exists", () => {
    vi.useFakeTimers();
    const { slot, readingState, chapterData } = createFixture();
    const state = createMobileState();

    chapterData.value = {
      ...chapterData.value!,
      previousChapterApiLink: null,
      nextChapterApiLink: "/api/BSB/GEN/2.json",
      translation: {
        ...chapterData.value!.translation,
        textDirection: "rtl",
      },
    };

    try {
      renderTabSlotReader(slot, readingState, state, container);

      const viewport = container.querySelector(
        ".sb-reader-swipe-viewport"
      ) as HTMLDivElement | null;
      expect(viewport).not.toBeNull();

      act(() => {
        if (!viewport) {
          return;
        }
        dispatchTouch(viewport, "touchstart", [{ clientX: 220, clientY: 50 }]);
        dispatchTouch(viewport, "touchmove", [{ clientX: 100, clientY: 50 }]);
        dispatchTouch(viewport, "touchend", []);
        vi.advanceTimersByTime(250);
      });

      expect(readingState.loadPreviousChapter).not.toHaveBeenCalled();
      expect(readingState.clearSelectedVerses).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  // A swipe is the same navigation as a toolbar chevron press and must reach
  // the reading state the same way, with no options of its own. Forcing
  // `replace` here would bypass the coalescing in `emitPositionNavigate` that
  // keeps a fast skim down to one Back press, and — worse — overwrite the
  // entry for the chapter the reader is leaving, so Back skips it entirely.
  it("navigates on swipe exactly as the toolbar chevrons do, without overriding how the URL is written", () => {
    vi.useFakeTimers();
    const { slot, readingState, chapterData } = createFixture();
    const state = createMobileState();

    chapterData.value = {
      ...chapterData.value!,
      nextChapterApiLink: "/api/BSB/GEN/2.json",
      translation: {
        ...chapterData.value!.translation,
        textDirection: "ltr",
      },
    };

    try {
      renderTabSlotReader(slot, readingState, state, container);

      const viewport = container.querySelector(
        ".sb-reader-swipe-viewport"
      ) as HTMLDivElement | null;
      expect(viewport).not.toBeNull();

      act(() => {
        if (!viewport) {
          return;
        }
        dispatchTouch(viewport, "touchstart", [{ clientX: 220, clientY: 50 }]);
        dispatchTouch(viewport, "touchmove", [{ clientX: 100, clientY: 50 }]);
        dispatchTouch(viewport, "touchend", []);
        vi.advanceTimersByTime(250);
      });

      expect(readingState.loadNextChapter).toHaveBeenCalledWith();
    } finally {
      vi.useRealTimers();
    }
  });

  // Committing the navigation mid-animation swaps the panels' contents under a
  // moving track, which reads as a glaring jump. Nothing about the history
  // entry depends on the timing (see the commitSwipe comment in TabsLayout), so
  // the slide is allowed to finish first.
  it("waits for the slide animation to finish before navigating", () => {
    vi.useFakeTimers();
    const { slot, readingState, chapterData } = createFixture();
    const state = createMobileState();

    chapterData.value = {
      ...chapterData.value!,
      nextChapterApiLink: "/api/BSB/GEN/2.json",
      translation: {
        ...chapterData.value!.translation,
        textDirection: "ltr",
      },
    };

    try {
      renderTabSlotReader(slot, readingState, state, container);

      const viewport = container.querySelector(
        ".sb-reader-swipe-viewport"
      ) as HTMLDivElement | null;
      expect(viewport).not.toBeNull();

      act(() => {
        if (!viewport) {
          return;
        }
        dispatchTouch(viewport, "touchstart", [{ clientX: 220, clientY: 50 }]);
        dispatchTouch(viewport, "touchmove", [{ clientX: 100, clientY: 50 }]);
        dispatchTouch(viewport, "touchend", []);
      });

      // Part-way through the slide, the reader must not have moved yet.
      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(readingState.loadNextChapter).not.toHaveBeenCalled();

      act(() => {
        vi.advanceTimersByTime(50);
      });
      expect(readingState.loadNextChapter).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  // The browser can claim a gesture part-way through (a system edge gesture, a
  // second finger). `touchend` never arrives, so the track has to be put back
  // by `touchcancel` or it stays parked where the finger left it.
  it("recentres the track and navigates nowhere when the browser cancels the gesture", () => {
    vi.useFakeTimers();
    const { slot, readingState, chapterData } = createFixture();
    const state = createMobileState();

    chapterData.value = {
      ...chapterData.value!,
      nextChapterApiLink: "/api/BSB/GEN/2.json",
      translation: {
        ...chapterData.value!.translation,
        textDirection: "ltr",
      },
    };

    try {
      renderTabSlotReader(slot, readingState, state, container);

      const viewport = container.querySelector(
        ".sb-reader-swipe-viewport"
      ) as HTMLDivElement | null;
      const track = container.querySelector(
        ".sb-reader-swipe-track"
      ) as HTMLDivElement | null;
      expect(viewport).not.toBeNull();
      expect(track).not.toBeNull();

      act(() => {
        if (!viewport) {
          return;
        }
        dispatchTouch(viewport, "touchstart", [{ clientX: 220, clientY: 50 }]);
        dispatchTouch(viewport, "touchmove", [{ clientX: 100, clientY: 50 }]);
        dispatchTouch(viewport, "touchcancel", []);
        vi.advanceTimersByTime(250);
      });

      expect(readingState.loadNextChapter).not.toHaveBeenCalled();
      expect(track?.style.transform).toBe(CENTRE_PANEL_TRANSFORM);
    } finally {
      vi.useRealTimers();
    }
  });

  // A track left on its own GPU layer let Android Chrome keep stale tiles of
  // the outgoing chapter painted over the end of the new one after a swipe.
  it("puts the track on its own layer only while a finger drags it sideways", async () => {
    vi.useFakeTimers();
    const { slot, readingState, chapterData } = createFixture();
    const state = createMobileState();

    chapterData.value = {
      ...chapterData.value!,
      nextChapterApiLink: "/api/BSB/GEN/2.json",
      translation: {
        ...chapterData.value!.translation,
        textDirection: "ltr",
      },
    };

    try {
      renderTabSlotReader(slot, readingState, state, container);

      const viewport = container.querySelector(
        ".sb-reader-swipe-viewport"
      ) as HTMLDivElement;
      const track = container.querySelector(
        ".sb-reader-swipe-track"
      ) as HTMLDivElement;

      act(() => {
        dispatchTouch(viewport, "touchstart", [{ clientX: 200, clientY: 300 }]);
        dispatchTouch(viewport, "touchmove", [{ clientX: 200, clientY: 100 }]);
        dispatchTouch(viewport, "touchend", []);
      });
      expect(track.style.willChange).toBe("");

      act(() => {
        dispatchTouch(viewport, "touchstart", [{ clientX: 220, clientY: 50 }]);
        dispatchTouch(viewport, "touchmove", [{ clientX: 100, clientY: 50 }]);
      });
      expect(track.style.willChange).toBe("transform");

      act(() => {
        dispatchTouch(viewport, "touchend", []);
      });
      expect(track.style.willChange).toBe("");

      // Through the slide, the navigation and the recentre that follows.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250 + 1000);
      });
      expect(readingState.loadNextChapter).toHaveBeenCalledTimes(1);
      expect(track.style.transform).toBe(CENTRE_PANEL_TRANSFORM);
      expect(track.style.willChange).toBe("");

      // The browser takes the gesture over mid-drag.
      act(() => {
        dispatchTouch(viewport, "touchstart", [{ clientX: 220, clientY: 50 }]);
        dispatchTouch(viewport, "touchmove", [{ clientX: 150, clientY: 50 }]);
        dispatchTouch(viewport, "touchcancel", []);
      });
      expect(track.style.willChange).toBe("");

      // A second finger lands mid-drag: another touchstart, no touchcancel.
      act(() => {
        dispatchTouch(viewport, "touchstart", [{ clientX: 220, clientY: 50 }]);
        dispatchTouch(viewport, "touchmove", [{ clientX: 150, clientY: 50 }]);
        dispatchTouch(viewport, "touchstart", [{ clientX: 150, clientY: 60 }]);
        dispatchTouch(viewport, "touchend", []);
      });
      expect(track.style.willChange).toBe("");
    } finally {
      vi.useRealTimers();
    }
  });

  // Swipe parks an inline translateX on the track. Switching to the larger
  // layout must not reuse that node as desktop content, or the chapter sits
  // partly offscreen.
  it("does not leave the reader shifted offscreen after swiping and switching to a larger layout", () => {
    vi.useFakeTimers();
    const { slot, readingState, chapterData } = createFixture();
    const state = createMobileState();

    chapterData.value = {
      ...chapterData.value!,
      previousChapterApiLink: "/api/BSB/GEN/0.json",
      nextChapterApiLink: "/api/BSB/GEN/2.json",
      translation: {
        ...chapterData.value!.translation,
        textDirection: "ltr",
      },
    };

    try {
      renderTabSlotReader(slot, readingState, state, container);

      const viewport = container.querySelector(
        ".sb-reader-swipe-viewport"
      ) as HTMLDivElement | null;
      expect(viewport).not.toBeNull();

      act(() => {
        if (!viewport) {
          return;
        }
        dispatchTouch(viewport, "touchstart", [{ clientX: 220, clientY: 50 }]);
        dispatchTouch(viewport, "touchmove", [{ clientX: 100, clientY: 50 }]);
        dispatchTouch(viewport, "touchend", []);
        vi.advanceTimersByTime(250);
      });

      expect(readingState.loadNextChapter).toHaveBeenCalledTimes(1);

      act(() => {
        (state.app.isMobile as Signal<boolean>).value = false;
      });

      expect(container.querySelector(".sb-reader-swipe-track")).toBeNull();
      expect(
        container.querySelector(".sb-bible-reader-content")
      ).not.toBeNull();

      const content = container.querySelector(
        ".sb-bible-reader-content"
      ) as HTMLDivElement | null;
      const main = container.querySelector(
        ".sb-bible-reader-main-content"
      ) as HTMLDivElement | null;
      expect(content?.style.transform).toBe("");
      expect(main?.style.transform).toBe("");
    } finally {
      vi.useRealTimers();
    }
  });

  // Navigation does not wait on the download, so the *centre* panel still holds
  // the outgoing chapter while the new one is in flight. Recentring straight
  // away is what made a swipe flash the chapter the reader just left.
  it("rests on the swiped-to preview until the new chapter's text arrives, instead of recentring onto the outgoing chapter", async () => {
    vi.useFakeTimers();
    const { slot, readingState, chapterData } = createFixture();
    const state = createMobileState();

    let settleNavigation: () => void = () => {};
    readingState.loadNextChapter = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          settleNavigation = resolve;
        })
    );

    chapterData.value = {
      ...chapterData.value!,
      previousChapterApiLink: "/api/BSB/GEN/0.json",
      nextChapterApiLink: "/api/BSB/GEN/2.json",
      translation: {
        ...chapterData.value!.translation,
        textDirection: "ltr",
      },
    };

    try {
      renderTabSlotReader(slot, readingState, state, container);

      const viewport = container.querySelector(
        ".sb-reader-swipe-viewport"
      ) as HTMLDivElement;
      const track = container.querySelector(
        ".sb-reader-swipe-track"
      ) as HTMLDivElement;

      act(() => {
        dispatchTouch(viewport, "touchstart", [{ clientX: 220, clientY: 50 }]);
        dispatchTouch(viewport, "touchmove", [{ clientX: 100, clientY: 50 }]);
        dispatchTouch(viewport, "touchend", []);
        vi.advanceTimersByTime(250);
      });

      expect(readingState.loadNextChapter).toHaveBeenCalledTimes(1);
      expect(track.style.transform).toBe(NEXT_PANEL_TRANSFORM);

      settleNavigation();
      await act(async () => {
        await Promise.resolve();
      });

      expect(track.style.transform).toBe(CENTRE_PANEL_TRANSFORM);
    } finally {
      vi.useRealTimers();
    }
  });

  // The cap is what keeps the promise of navigation that never waits on a
  // download: a slow chapter must not strand the reader on a static,
  // unscrollable preview panel.
  it("recentres anyway once the settle budget runs out, even if the chapter is still downloading", async () => {
    vi.useFakeTimers();
    const { slot, readingState, chapterData } = createFixture();
    const state = createMobileState();

    // Never resolves — stands in for a chapter still on its way.
    readingState.loadNextChapter = vi.fn(() => new Promise<void>(() => {}));

    chapterData.value = {
      ...chapterData.value!,
      previousChapterApiLink: "/api/BSB/GEN/0.json",
      nextChapterApiLink: "/api/BSB/GEN/2.json",
      translation: {
        ...chapterData.value!.translation,
        textDirection: "ltr",
      },
    };

    try {
      renderTabSlotReader(slot, readingState, state, container);

      const viewport = container.querySelector(
        ".sb-reader-swipe-viewport"
      ) as HTMLDivElement;
      const track = container.querySelector(
        ".sb-reader-swipe-track"
      ) as HTMLDivElement;

      act(() => {
        dispatchTouch(viewport, "touchstart", [{ clientX: 220, clientY: 50 }]);
        dispatchTouch(viewport, "touchmove", [{ clientX: 100, clientY: 50 }]);
        dispatchTouch(viewport, "touchend", []);
        vi.advanceTimersByTime(250);
      });

      expect(track.style.transform).toBe(NEXT_PANEL_TRANSFORM);

      await act(async () => {
        vi.advanceTimersByTime(250);
        await Promise.resolve();
      });

      expect(track.style.transform).toBe(CENTRE_PANEL_TRANSFORM);
    } finally {
      vi.useRealTimers();
    }
  });

  // A reader who swipes again while the previous chapter is still settling owns
  // the track; the pending commit must not yank it back mid-gesture.
  it("hands the track to a new gesture started while a commit is still waiting", async () => {
    vi.useFakeTimers();
    const { slot, readingState, chapterData } = createFixture();
    const state = createMobileState();

    let settleNavigation: () => void = () => {};
    readingState.loadNextChapter = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          settleNavigation = resolve;
        })
    );

    chapterData.value = {
      ...chapterData.value!,
      previousChapterApiLink: "/api/BSB/GEN/0.json",
      nextChapterApiLink: "/api/BSB/GEN/2.json",
      translation: {
        ...chapterData.value!.translation,
        textDirection: "ltr",
      },
    };

    try {
      renderTabSlotReader(slot, readingState, state, container);

      const viewport = container.querySelector(
        ".sb-reader-swipe-viewport"
      ) as HTMLDivElement;
      const track = container.querySelector(
        ".sb-reader-swipe-track"
      ) as HTMLDivElement;

      act(() => {
        dispatchTouch(viewport, "touchstart", [{ clientX: 220, clientY: 50 }]);
        dispatchTouch(viewport, "touchmove", [{ clientX: 100, clientY: 50 }]);
        dispatchTouch(viewport, "touchend", []);
        vi.advanceTimersByTime(250);
      });

      expect(track.style.transform).toBe(NEXT_PANEL_TRANSFORM);

      // A second gesture takes over: touching down recentres immediately, then
      // the drag follows the finger from there.
      act(() => {
        dispatchTouch(viewport, "touchstart", [{ clientX: 220, clientY: 50 }]);
      });
      expect(track.style.transform).toBe(CENTRE_PANEL_TRANSFORM);

      act(() => {
        dispatchTouch(viewport, "touchmove", [{ clientX: 180, clientY: 50 }]);
      });
      const draggedTransform = track.style.transform;
      expect(draggedTransform).not.toBe(CENTRE_PANEL_TRANSFORM);

      // The superseded commit settling must not disturb the gesture in flight.
      settleNavigation();
      await act(async () => {
        await Promise.resolve();
      });

      expect(track.style.transform).toBe(draggedTransform);
    } finally {
      vi.useRealTimers();
    }
  });

  // Attaching a scroll listener must never move the reader: when the two shared
  // one effect, every re-render re-attached the scroller and rewrote
  // `scrollTop`, yanking a partly scrolled chapter back to its saved offset.
  it.each([
    ["mobile", createMobileState, ".sb-reader-swipe-panel-current"],
    ["non-mobile", createDesktopState, ".sb-pane-reader"],
  ])(
    "does not move the reader when an ordinary re-render re-attaches the scroller in %s layout",
    (_label, createState, selector) => {
      const { slot, readingState, chapterData } = createFixture();

      renderTabSlotReader(slot, readingState, createState(), container);

      const writes = recordScrollTopWrites(
        container.querySelector(selector) as HTMLDivElement
      );

      // The reader is partway down the chapter.
      readingState.scrollPosition.value = 500;

      // A plain re-render at the same position: same chapter, new object
      // identity. This is what content settling and a preview resolving do.
      act(() => {
        chapterData.value = { ...chapterData.value! };
      });

      expect(writes).toEqual([]);
    }
  );

  it("still restores the saved scroll offset when the reader's position changes", () => {
    const { slot, readingState } = createFixture();

    renderTabSlotReader(slot, readingState, createMobileState(), container);

    const writes = recordScrollTopWrites(
      container.querySelector(
        ".sb-reader-swipe-panel-current"
      ) as HTMLDivElement
    );
    readingState.scrollPosition.value = 120;

    // Navigating is the one thing that should move the scroller on its own.
    act(() => {
      readingState.chapterNumber.value = 2;
    });

    expect(writes).toEqual([120]);
  });

  it("re-applies the saved scroll offset when the matching chapter text arrives", () => {
    const { slot, readingState, chapterData } = createFixture();

    renderTabSlotReader(slot, readingState, createDesktopState(), container);

    const rafSpy = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((callback: FrameRequestCallback) => {
        callback(0);
        return 0;
      });

    try {
      const writes = recordScrollTopWrites(
        container.querySelector(".sb-pane-reader") as HTMLDivElement
      );

      act(() => {
        batch(() => {
          readingState.scrollPosition.value = 320;
          readingState.chapterNumber.value = 2;
        });
      });
      expect(writes).toEqual([320]);

      act(() => {
        chapterData.value = {
          ...chapterData.value!,
          chapter: { ...chapterData.value!.chapter, number: 2 },
        };
      });

      expect(writes).toEqual([320, 320]);
    } finally {
      rafSpy.mockRestore();
    }
  });

  // Replays a capture from a real device. A touchmove generated during the
  // previous swipe was delivered 1.2s late, in the middle of the next gesture,
  // carrying the coordinate the finger had back then — which threw the track
  // ~200px sideways for a single frame.
  it("ignores a touch sample delivered late from a previous gesture", () => {
    const { slot, readingState, chapterData } = createFixture();
    const state = createMobileState();

    chapterData.value = {
      ...chapterData.value!,
      previousChapterApiLink: "/api/BSB/GEN/0.json",
      nextChapterApiLink: "/api/BSB/GEN/2.json",
      translation: { ...chapterData.value!.translation, textDirection: "ltr" },
    };

    renderTabSlotReader(slot, readingState, state, container);

    const viewport = container.querySelector(
      ".sb-reader-swipe-viewport"
    ) as HTMLDivElement;
    const track = container.querySelector(
      ".sb-reader-swipe-track"
    ) as HTMLDivElement;

    const offsets: number[] = [];
    let transform = "";
    Object.defineProperty(track, "style", {
      configurable: true,
      value: new Proxy(track.style, {
        set(target, prop, value) {
          if (prop === "transform") {
            transform = value;
            const px = /([-\d.]+)px/.exec(value);
            if (px) offsets.push(Number(px[1]));
            return true;
          }
          (target as any)[prop] = value;
          return true;
        },
        get(target, prop) {
          if (prop === "transform") return transform;
          const v = (target as any)[prop];
          return typeof v === "function" ? v.bind(target) : v;
        },
      }),
    });

    act(() => {
      dispatchTouch(
        viewport,
        "touchstart",
        [{ clientX: 381, clientY: 50 }],
        11828
      );
      dispatchTouch(
        viewport,
        "touchmove",
        [{ clientX: 372, clientY: 50 }],
        11860
      );
      // The stale sample: generated at 10638, during the previous gesture.
      dispatchTouch(
        viewport,
        "touchmove",
        [{ clientX: 218, clientY: 50 }],
        10638
      );
      dispatchTouch(
        viewport,
        "touchmove",
        [{ clientX: 369, clientY: 50 }],
        11865
      );
      dispatchTouch(
        viewport,
        "touchmove",
        [{ clientX: 367, clientY: 50 }],
        11870
      );
    });

    // The finger never moved more than 14px from where it started, so nothing
    // near the stale sample's 163px should ever reach the track.
    expect(offsets.every((offset) => Math.abs(offset) <= 14)).toBe(true);
  });

  describe("bottom toolbar while something covers the reader", () => {
    function scrollReaderDown() {
      const scroller = container.querySelector(
        ".sb-reader-swipe-panel-current"
      ) as HTMLDivElement;
      act(() => {
        scroller.scrollTop = 200;
        scroller.dispatchEvent(new Event("scroll"));
      });
    }

    function renderScrolledDownMobileReader(state: SeedBibleState) {
      const { slot, readingState } = createFixture();
      renderTabSlotReader(slot, readingState, state, container);
      scrollReaderDown();
    }

    afterEach(() => {
      document.body.classList.remove("sb-scroll-hide-bars");
    });

    it("hides the bottom toolbar while the user scrolls down the chapter", () => {
      renderScrolledDownMobileReader(createMobileState());

      expect(document.body.classList.contains("sb-scroll-hide-bars")).toBe(
        true
      );
    });

    it("brings the bottom toolbar back when the AI chat opens", () => {
      const state = createMobileState();
      const isChatPanelOpen = signal(false);
      (state.sidebar as any).isChatPanelOpen = isChatPanelOpen;
      renderScrolledDownMobileReader(state);

      act(() => {
        isChatPanelOpen.value = true;
      });

      expect(document.body.classList.contains("sb-scroll-hide-bars")).toBe(
        false
      );
    });

    it("brings the bottom toolbar back when a pane opens", () => {
      const state = createMobileState();
      const panes = signal<unknown[]>([]);
      (state as any).panes = { panes };
      renderScrolledDownMobileReader(state);

      act(() => {
        panes.value = [{ id: "compare" }];
      });

      expect(document.body.classList.contains("sb-scroll-hide-bars")).toBe(
        false
      );
    });

    it("keeps the bottom toolbar when the reader scrolls down behind an open pane", () => {
      const state = createMobileState();
      (state as any).panes = { panes: signal<unknown[]>([{ id: "discover" }]) };
      const { slot, readingState } = createFixture();
      renderTabSlotReader(slot, readingState, state, container);

      scrollReaderDown();

      expect(document.body.classList.contains("sb-scroll-hide-bars")).toBe(
        false
      );
    });

    it("keeps the bottom toolbar when the reader scrolls down behind the AI chat", () => {
      const state = createMobileState();
      (state.sidebar as any).isChatPanelOpen = signal(true);
      const { slot, readingState } = createFixture();
      renderTabSlotReader(slot, readingState, state, container);

      scrollReaderDown();

      expect(document.body.classList.contains("sb-scroll-hide-bars")).toBe(
        false
      );
    });
  });

  describe("discover content panel placement", () => {
    const crossReferenceFixture = [
      {
        providerId: "p1",
        results: [
          {
            type: "cross-reference",
            reference: { chapter: 1, bookData: { name: "Genesis" } },
            crossReference: {
              chapter: 5,
              verse: 3,
              bookData: { commonName: "Exodus", name: "Exodus" },
            },
          },
        ],
      },
    ];

    it("renders the panel inside the reader's own scroll on desktop", () => {
      const { slot, readingState, discoveredCrossReferences } = createFixture();
      discoveredCrossReferences.value = crossReferenceFixture;
      const state = createDesktopState();

      renderTabSlotReader(slot, readingState, state, container);

      const panel = container.querySelector(".sb-discover-content-panel");
      expect(panel).not.toBeNull();
      expect(panel?.closest(".sb-pane-reader")).not.toBeNull();
    });

    it("leaves the panel out of the reader on a phone, where Discover is only full screen", () => {
      const { slot, readingState, discoveredCrossReferences } = createFixture();
      discoveredCrossReferences.value = crossReferenceFixture;
      const state = createMobileState();

      renderTabSlotReader(slot, readingState, state, container);

      expect(
        container.querySelector(".sb-reader-swipe-panel-current")
      ).not.toBeNull();
      expect(container.querySelector(".sb-discover-content-panel")).toBeNull();
    });

    it("still shows the panel, with its search box, when there is nothing discovered for the chapter", () => {
      const { slot, readingState } = createFixture();
      const state = createDesktopState();

      renderTabSlotReader(slot, readingState, state, container);

      expect(
        container.querySelector(".sb-discover-content-panel .sb-dcp-search")
      ).not.toBeNull();
    });

    it("hides the panel while the full Discover pane is open and brings it back when it closes", () => {
      const { slot, readingState, discoveredCrossReferences } = createFixture();
      discoveredCrossReferences.value = crossReferenceFixture;
      const state = createDesktopState();

      renderTabSlotReader(slot, readingState, state, container);
      expect(
        container.querySelector(".sb-discover-content-panel")
      ).not.toBeNull();

      act(() => {
        state.discover.view.value = "discover";
      });
      expect(container.querySelector(".sb-discover-content-panel")).toBeNull();

      act(() => {
        state.discover.view.value = null;
      });
      expect(
        container.querySelector(".sb-discover-content-panel")
      ).not.toBeNull();
    });
  });

  describe("discover-content-panel quick tool placement", () => {
    const crossReferenceFixture = [
      {
        providerId: "p1",
        results: [
          {
            type: "cross-reference",
            reference: { chapter: 1, bookData: { name: "Genesis" } },
            crossReference: {
              chapter: 5,
              verse: 3,
              bookData: { commonName: "Exodus", name: "Exodus" },
            },
          },
        ],
      },
    ];

    it("keeps the panel beside the scripture text by default (tool on)", () => {
      const { slot, readingState, discoveredCrossReferences } = createFixture();
      discoveredCrossReferences.value = crossReferenceFixture;
      const state = createDesktopState();

      renderTabSlotReader(slot, readingState, state, container);

      const content = container.querySelector(".sb-bible-reader-content");
      expect(content).not.toBeNull();
      expect(
        content?.classList.contains("sb-bible-reader-content--discover-below")
      ).toBe(false);
      expect(
        container.querySelector(".sb-discover-content-panel")
      ).not.toBeNull();
    });

    it("forces the panel below the scripture text, after the license notice, when the tool is off", () => {
      const { slot, readingState, discoveredCrossReferences } = createFixture();
      discoveredCrossReferences.value = crossReferenceFixture;
      (readingState.translation.value as any).licenseNotice =
        "Used by permission.";
      readingState.discoverContentPanelInline.value = false;
      const state = createDesktopState();

      renderTabSlotReader(slot, readingState, state, container);

      const content = container.querySelector(".sb-bible-reader-content");
      expect(
        content?.classList.contains("sb-bible-reader-content--discover-below")
      ).toBe(true);

      // Below the text, not hidden.
      const panel = container.querySelector(".sb-discover-content-panel");
      expect(panel).not.toBeNull();

      // Placed after the license notice in document order.
      const license = container.querySelector(".sb-translation-license-notice");
      expect(license).not.toBeNull();
      expect(
        !!(
          license!.compareDocumentPosition(panel!) &
          Node.DOCUMENT_POSITION_FOLLOWING
        )
      ).toBe(true);
    });
  });
});
