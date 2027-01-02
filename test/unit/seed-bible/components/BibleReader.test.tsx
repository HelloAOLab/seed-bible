import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  createAttachedReadingStates,
  type ReaderTab,
} from "@packages/seed-bible/seed-bible/managers/TabsManager";
import { passageChapter } from "@packages/seed-bible/seed-bible/components/PlaylistCompareStep/passageChapter";
import { currentScriptureNoteItem } from "@packages/seed-bible/seed-bible/components/ScriptureNote/ScriptureNote";
import { render, type ComponentProps } from "preact";
import { act, setupRerender, teardown } from "preact/test-utils";
import { computed, signal, type Signal } from "@preact/signals";
import {
  BibleReader,
  resetLastVersePointerTypeForTests,
} from "@packages/seed-bible/seed-bible/components/BibleReader/BibleReader";
import { TabSlotReader } from "@packages/seed-bible/seed-bible/components/TabsLayout";
import {
  type BibleReadingState,
  type BibleSelectedVerse,
  type VisibleVerseRange,
  type SelectedFootnote,
  type VerseDecoration,
} from "@packages/seed-bible/seed-bible/managers/BibleReadingManager";
import type { BibleSelectorState } from "@packages/seed-bible/seed-bible/managers/BibleSelectorManager";
import type { TabSlot } from "@packages/seed-bible/seed-bible/managers/TabsLayoutManager";
import type { SeedBibleCustomization } from "@packages/seed-bible/seed-bible/managers/CustomizationsManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import {
  FreeUseBibleAPI,
  type ChapterVerse,
  type Translation,
  type TranslationBook,
  type TranslationBookChapter,
} from "@packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";
import type { DownloadedTranslation } from "@packages/seed-bible/seed-bible/managers/OfflineTranslationStore";
import { createBibleToolsManager } from "@packages/seed-bible/seed-bible/managers/BibleToolsManager";
import {
  createPlayingState,
  type SimplePlaylist,
} from "@packages/seed-bible/seed-bible/managers/PlaylistManager";
import { vi, type Mock } from "vitest";
import {
  LIGHT_THEME,
  generateThemeCssClasses,
} from "@packages/seed-bible/seed-bible/managers/ThemeManager";
import {
  getContrastRatio,
  MIN_READABLE_CONTRAST_RATIO,
} from "@packages/seed-bible/seed-bible/managers/CustomizationsManager";
import { mockI18nState, resetMockI18n } from "../testUtils/mockI18n";
import { createRealFriendContent } from "../testUtils/realFriendContent";
import type { Annotation } from "@packages/seed-bible/seed-bible/managers/AnnotationsManager";
import {
  createDiscoverManager,
  createModalManager,
  type DiscoverContentResult,
  type DiscoverManager,
  type BibleReadingSession,
  type ReadingExtensionRuntime,
} from "@packages/seed-bible/seed-bible/managers";
import type { BrandingConfig } from "@packages/seed-bible/seed-bible/app/appConfig";
import {
  createBibleDataManager,
  type BibleDataManager,
} from "@packages/seed-bible/seed-bible/managers/BibleDataManager";
import { createInMemoryTranslationStore } from "@packages/seed-bible/seed-bible/managers/OfflineTranslationStore";
import {
  EXAMPLE_API_ENDPOINT,
  aabBooks,
  createResponse,
  createStreamingResponse,
  makeCompleteTranslation,
  nivBooks,
  type WebResponse,
} from "../managers/testUtils/mockBibleApiData";

const i18nDirection = vi.hoisted(() => ({ isRtl: false }));

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager({
    get isRtl() {
      return i18nDirection.isRtl;
    },
  });
});
const testBranding: BrandingConfig = {
  appName: "Test App",
  shortName: "Test",
  logo: "",
  icon: "",
  websiteUrl: "https://example.com",
  disabledToolbarTools: [],
};
type ReaderFixture = {
  slot: TabSlot;
  selectorState: BibleSelectorState;
  readingState: BibleReadingState;
  chapterData: Signal<TranslationBookChapter | null>;
  /**
   * Forces `isChapterContentStale` on or off. Set it to `true` to express
   * "the reader has moved on but the new chapter's text hasn't arrived" —
   * chapter data is still loaded, just for the wrong position, which is not
   * something `chapterData` alone can say.
   */
  contentStale: Signal<boolean | null>;
  highlights: Signal<BibleReadingState["highlights"]["value"]>;
  decorations: Signal<VerseDecoration[]>;
  selectedVerses: BibleReadingState["selectedVerses"];
  selectedFootnote: Signal<SelectedFootnote | null>;
  selectVerse: Mock;
  selectFootnote: Mock;
  setOpen: Mock;
};
function createVerseFlareSession({
  userId = "me",
  connectionId = "connection-me",
  color = "#123456",
  visibility = "hosts-only",
  hostUserId = "host",
  coHostUserIds = [],
  ownerByDecoration = {},
}: {
  userId?: string;
  connectionId?: string;
  color?: string;
  visibility?: "hosts-only" | "everyone" | "none";
  hostUserId?: string | null;
  coHostUserIds?: string[];
  ownerByDecoration?: Record<string, string>;
} = {}) {
  const decorations = signal<VerseDecoration[]>([]);
  const decorateVerses = vi.fn(
    (
      bookId: string,
      chapterNumber: number,
      verses: number[],
      decoration: Partial<VerseDecoration>,
      id: string
    ) => {
      decorations.value = [
        ...decorations.value.filter((existing) => existing.id !== id),
        { ...decoration, id, bookId, chapterNumber, verses } as VerseDecoration,
      ];
      return id;
    }
  );
  const removeSharedDecoration = vi.fn();

  const session = {
    currentUser: signal({
      userId,
      connectionId,
      visual: { color },
    }),
    options: signal({
      hostUserId,
      coHostUserIds,
      verseSelectionEffectVisibility: visibility,
    }),
    removeSharedDecoration,
    readingState: {
      decorations,
      decorateVerses,
    },
    getDecorationOwner: vi.fn(
      (decorationId: string) => ownerByDecoration[decorationId]
    ),
    decorationOwner: vi.fn(
      (decorationId: string) => ownerByDecoration[decorationId] ?? null
    ),
    allUsers: signal([]),
    connectedUsers: signal([]),
    participantPositions: signal(new Map()),
  };

  return { session, decorations, decorateVerses, removeSharedDecoration };
}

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
        { type: "heading", content: ["Creation"] },
        {
          type: "hebrew_subtitle",
          content: ["To the choirmaster."],
        },
        { type: "line_break" },
        {
          type: "verse",
          number: 1,
          content: [
            "In the beginning ",
            { text: "I am the light", wordsOfJesus: true },
            { lineBreak: true },
            { noteId: 7 },
            "God created.",
          ],
        },
        {
          type: "verse",
          number: 2,
          content: [
            { text: "Poetry A", poem: 2 },
            { lineBreak: true },
            { text: "Poetry B", poem: 1 },
          ],
        },
      ],
      footnotes: [{ noteId: 7, text: "Footnote text", caller: "+" }],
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
  const selectVerse = vi.fn();
  const selectFootnote = vi.fn();
  const setOpen = vi.fn(async () => undefined);

  const currentTranslation = computed(
    () => chapterData.value?.translation ?? null
  );
  const contentStale = signal<boolean | null>(null);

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
    chapterDataPromise: Promise.resolve(),
    initialChapterLoadSettled: signal(true),
    initialLoadSettled: computed(() => true),
    initialChapterLoadUnreliable: signal(false),
    isChapterContentStale: computed(
      () => contentStale.value ?? chapterData.value === null
    ),
    defaultTranslation: { id: "BSB", language: "en" },
    discoveredContent: signal([]),
    featuredContent: signal([]),
    discoveredCrossReferences: signal([]),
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
    shortSubTitle: signal<string>("shortSubTitle"),
    shortTitle: signal<string>("shortTitle"),
    subTitle: signal<string>("subTitle"),
    title: signal<string>("title"),
    selectionAnnotations: signal([]),
    pendingAnnotationScrollVerse: signal<number | null>(null),
    visibleVerseRange: signal<VisibleVerseRange | null>(null),
    visibleAreas: signal<ReadonlyMap<string, VisibleVerseRange>>(new Map()),
    selectedVerseEl: signal<HTMLElement | null>(null),
  } as BibleReadingState;

  const selectorState = {
    setOpen,
    selectingTranslation: signal(false),
    openDownloadedTranslations: vi.fn(async () => undefined),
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
    contentStale,
    highlights,
    decorations,
    selectedVerses,
    selectedFootnote,
    selectVerse,
    selectFootnote,
    setOpen,
  };
}

function makeBook(
  id: string,
  name = id,
  numberOfChapters = 50
): TranslationBook {
  return {
    id,
    name,
    commonName: name,
    title: null,
    order: 1,
    numberOfChapters,
    firstChapterNumber: 1,
    firstChapterApiLink: `/api/${id}/1.json`,
    lastChapterNumber: numberOfChapters,
    lastChapterApiLink: `/api/${id}/${numberOfChapters}.json`,
    totalNumberOfVerses: 1,
  };
}

function makeDownloadedTranslation(
  id: string,
  language: string,
  name = id,
  books: TranslationBook[] = [makeBook("GEN", "Genesis")]
): DownloadedTranslation {
  const translation: Translation = {
    id,
    name,
    englishName: name,
    website: "https://example.com",
    licenseUrl: "https://example.com/license",
    shortName: id,
    language,
    textDirection: "ltr",
    availableFormats: ["json"],
    listOfBooksApiLink: `/api/${id}/books.json`,
    numberOfBooks: 66,
    totalNumberOfChapters: 1189,
    totalNumberOfVerses: 31102,
  };
  return {
    translationId: id,
    endpoint: "https://example.com",
    sha256: null,
    downloadedAt: 1,
    sizeBytes: 100,
    numberOfChapters: 10,
    translation,
    books,
  };
}

function createStateWithDownloads(
  downloads: DownloadedTranslation[]
): SeedBibleState {
  return {
    ...createMobileState(),
    bibleData: {
      getPreviousChapter: vi.fn(async () => null),
      getNextChapter: vi.fn(async () => null),
      availableTranslations: signal([]),
      offline: {
        records: signal(
          new Map(downloads.map((entry) => [entry.translationId, entry]))
        ),
      },
    },
  } as unknown as SeedBibleState;
}

/**
 * @param selectorState Wired in as `state.selector` for the mobile chrome's own
 *   entry points into the Bible selector (the header's translation chip).
 */
function createMobileState(selectorState?: BibleSelectorState): SeedBibleState {
  return {
    selector: selectorState,
    app: {
      isMobile: signal(true),
      isMinimalEmbed: signal(false),
      isCompactReader: signal(true),
      effectiveSlots: signal([{ id: "slot-1", tab: null }]),
      effectivePanes: signal([]),
      isDiscoverOpen: signal(false),
      openDiscover: vi.fn(),
      toast: vi.fn(),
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
    saves: {
      isLocationSaved: vi.fn(() => false),
      getSaveForLocation: vi.fn(() => undefined),
      addSave: vi.fn(async () => {}),
    },
    bookmarks: {
      getBookmarksForLocation: vi.fn(() => []),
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
    tabs: { selectedTabId: signal(""), ...createAttachedReadingStates() },
    panes: {} as any,
    modals: { openModal: vi.fn(), closeModal: vi.fn() },
    discover: {
      scrollToAnnotation: signal(null),
      view: signal(null),
      inlineVideo: signal(null),
    },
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
    friends: { friendIds: signal([]) },
    annotations: {
      getAnnotationsForChapter: vi.fn(() => signal([])),
      visibleAnnotationsForChapter: vi.fn(() => []),
      pendingCountForChapter: vi.fn(() => 0),
      brandingAnnotationsForChapter: vi.fn(() => []),
      activeBranding: signal(null),
      runAfterLeavingAnnotationEditor: vi.fn((cb: () => void) => cb()),
      sync: {
        pendingCount: signal(0),
      },
    },
    readingPlans: {
      getReadingPlansForChapter: vi.fn(() => []),
    },
  } as any as SeedBibleState;
}

function dispatchTouch(
  element: Element,
  type: "touchstart" | "touchmove" | "touchend",
  touchPoints: Array<{ clientX: number; clientY: number }>
) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "touches", {
    configurable: true,
    value: touchPoints,
  });
  element.dispatchEvent(event);
}

function renderMobileReader(
  fixture: Pick<ReaderFixture, "slot" | "selectorState" | "readingState">,
  state: SeedBibleState,
  container: HTMLDivElement
) {
  act(() => {
    render(
      <TabSlotReader
        tab={{
          id: "tab-1",
          title: "Tab 1",
          readingState: fixture.readingState,
          sharedSession: null,
          sharedChat: null,
        }}
        state={state}
        slot={fixture.slot}
      />,
      container
    );
  });
}
const { setReducedMotion } = vi.hoisted(() => {
  let matches = false;
  const listeners = new Set<(event: { matches: boolean }) => void>();

  const queryList = {
    get matches() {
      return matches;
    },
    media: "(prefers-reduced-motion: reduce)",
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: (
      event: string,
      listener: (event: { matches: boolean }) => void
    ) => {
      if (event === "change") listeners.add(listener);
    },
    removeEventListener: (
      event: string,
      listener: (event: { matches: boolean }) => void
    ) => {
      if (event === "change") listeners.delete(listener);
    },
    dispatchEvent: () => true,
  };

  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: vi.fn((query: string) =>
      query === "(prefers-reduced-motion: reduce)"
        ? queryList
        : { ...queryList, media: query, matches: false }
    ),
  });

  return {
    reducedMotionQuery: queryList,
    setReducedMotion: (value: boolean) => {
      matches = value;
      listeners.forEach((listener) => listener({ matches: value }));
    },
  };
});

beforeEach(() => {
  setupRerender();
  resetLastVersePointerTypeForTests();
  resetMockI18n();
  i18nDirection.isRtl = false;
});

afterEach(() => {
  teardown();
});

describe("BibleReader", () => {
  let container: HTMLDivElement;
  function renderWithFlare(
    fixture: ReturnType<typeof createFixture>,
    session: ReturnType<typeof createVerseFlareSession>["session"],
    decorations: VerseDecoration[],
    preference: "default" | "enabled" | "disabled" = "default"
  ) {
    fixture.decorations.value = decorations;

    const state = createMobileState(fixture.selectorState);
    state.settings.settings.value = {
      ...state.settings.settings.value,
      verseSelectionEffects: preference,
    };

    act(() => {
      render(
        <BibleReader
          currentSlot={fixture.slot}
          selectorState={fixture.selectorState}
          readingState={fixture.readingState}
          state={state}
          sharedSession={session as any}
        />,
        container
      );
    });
  }
  const flare = (id: string, color = "#ff0000"): VerseDecoration =>
    ({
      id,
      translationId: "BSB",
      bookId: "GEN",
      chapterNumber: 1,
      verses: [1],
      className: "sb-verse-number-flare",
      style: {
        "--sb-selection-flare-color": color,
      },
    }) as VerseDecoration;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    // Detaching the container is not enough: the tree stays mounted, so its
    // effect cleanups never run and a late async update (the reader's skeleton
    // timer, an un-awaited retry) still diffs into a document that Vitest has
    // since torn down — an unhandled "document is not defined" rejection.
    // Unmounting clears the component's parent DOM, which makes preact drop
    // those updates instead.
    act(() => {
      render(null, container);
    });
    container.remove();
  });

  it("shows the opening spinner only on the tab that will play", () => {
    const fixture = createFixture();
    const state = createMobileState(fixture.selectorState);
    (state.app.isDiscoverOpen as { value: boolean }).value = true;
    state.playlists.openingPlayback.value = true;
    state.tabs.selectedTabId.value = "tab-1";
    const slot: TabSlot = {
      ...fixture.slot,
      tab: {
        id: "tab-1",
        title: "Tab 1",
        readingState: fixture.readingState,
        sharedSession: null,
        sharedChat: null,
      },
    };

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={fixture.selectorState}
          readingState={fixture.readingState}
          state={state}
        />,
        container
      );
    });
    expect(container.querySelector(".sb-spinner")).not.toBeNull();

    act(() => {
      state.tabs.selectedTabId.value = "other-tab";
    });
    expect(container.querySelector(".sb-spinner")).toBeNull();
  });

  it("opens the selector when the title is clicked", () => {
    const { slot, selectorState, readingState, setOpen } = createFixture();

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    const title = container.querySelector(".sb-bible-reader-title");
    expect(title).not.toBeNull();

    act(() => {
      title?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(setOpen).toHaveBeenCalledWith(true, slot);
  });

  it("opens the selector on the book list when the title is clicked, even after the translation picker was left open", () => {
    const { slot, selectorState, readingState, setOpen } = createFixture();
    selectorState.selectingTranslation.value = true;

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    act(() => {
      container
        .querySelector(".sb-bible-reader-title")
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(setOpen).toHaveBeenCalledWith(true, slot);
    expect(selectorState.selectingTranslation.value).toBe(false);
  });

  it("opens the translation picker from the header's translation button", async () => {
    const { slot, selectorState, readingState, setOpen } = createFixture();

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    const button = container.querySelector<HTMLButtonElement>(
      "button.sb-bible-reader-translation"
    );
    expect(button).not.toBeNull();
    expect(button?.textContent).toBe("BSB");

    await act(async () => {
      button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(setOpen).toHaveBeenCalledWith(true, slot);
    expect(selectorState.selectingTranslation.value).toBe(true);
  });

  it("shows a not-found state and lets the user jump to the translation's first book when the requested book isn't in the book list", () => {
    const { slot, selectorState, readingState } = createFixture();

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    // The fixture's book (GEN) matches its own translationBooks list, so no
    // not-found state initially.
    expect(container.querySelector(".sb-reader-not-found")).toBeNull();

    act(() => {
      readingState.bookId.value = "NOTABOOK";
    });

    expect(container.querySelector(".sb-reader-not-found")).not.toBeNull();
    expect(
      container.querySelector(".sb-reader-not-found-icon")?.textContent
    ).toBe("search_off");
    // The chapter content Suspense/ChapterContent shouldn't render alongside
    // the not-found state.
    expect(container.querySelector(".sb-chapter-content")).toBeNull();

    const action = container.querySelector(
      ".sb-reader-not-found-action"
    ) as HTMLButtonElement | null;
    expect(action).not.toBeNull();

    act(() => {
      action?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    // The fixture's translationBooks list has one book (GEN, chapter 1).
    expect(readingState.selectChapter).toHaveBeenCalledWith("GEN", 1);
  });

  it("shows a retryable failure state when the chapter fails to load", () => {
    const { slot, selectorState, readingState } = createFixture();
    readingState.error.value = "Failed to fetch";

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    const errorPanel = container.querySelector(".sb-reader-error");
    expect(errorPanel).not.toBeNull();
    expect(errorPanel?.textContent).toContain("Chapter unavailable");
    // The raw failure message is never surfaced to the reader.
    expect(errorPanel?.textContent).not.toContain("Failed to fetch");
    expect(container.querySelector(".sb-chapter-content")).toBeNull();

    const reload = container.querySelector<HTMLButtonElement>(
      ".sb-reader-error-retry"
    );
    expect(reload).not.toBeNull();

    act(() => {
      reload?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(readingState.retryLoad).toHaveBeenCalledTimes(1);
    expect(container.querySelector(".sb-reader-error-switch")).toBeNull();
  });

  it("offers a downloaded translation in the same language when the chapter fails to load", () => {
    const { slot, selectorState, readingState } = createFixture();
    readingState.error.value = "Failed to fetch";
    const state = createStateWithDownloads([
      makeDownloadedTranslation("AAB", "eng", "Accessible Ancients Bible"),
    ]);

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
          state={state}
        />,
        container
      );
    });

    const errorPanel = container.querySelector(".sb-reader-error");
    expect(errorPanel?.textContent).toContain(
      "You have a translation saved on your device that contains Genesis 1."
    );

    const switchButton = container.querySelector<HTMLButtonElement>(
      ".sb-reader-error-switch"
    );
    expect(switchButton?.textContent).toBe(
      "Switch to Accessible Ancients Bible"
    );
    expect(
      container.querySelector("#sb-reader-error-offline-select")
    ).toBeNull();

    act(() => {
      switchButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(readingState.selectTranslationAndChapter).toHaveBeenCalledWith(
      "AAB",
      "GEN",
      1
    );
  });

  it("does not offer a downloaded translation in a different language", () => {
    const { slot, selectorState, readingState } = createFixture();
    readingState.error.value = "Failed to fetch";
    const state = createStateWithDownloads([
      makeDownloadedTranslation("spa_onbv", "spa", "Nueva Biblia Viva"),
    ]);

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
          state={state}
        />,
        container
      );
    });

    expect(container.querySelector(".sb-reader-error-switch")).toBeNull();
    expect(
      container.querySelector(".sb-reader-error")?.textContent
    ).not.toContain("saved on your device");
  });

  it("does not offer the failed translation even when it is downloaded", () => {
    const { slot, selectorState, readingState } = createFixture();
    readingState.error.value = "Failed to fetch";
    const state = createStateWithDownloads([
      makeDownloadedTranslation("BSB", "eng", "Berean Standard Bible"),
    ]);

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
          state={state}
        />,
        container
      );
    });

    expect(container.querySelector(".sb-reader-error-switch")).toBeNull();
  });

  it("offers a download matching the UI language when the requested translation's language is unknown", () => {
    const { slot, selectorState, readingState, chapterData } = createFixture();
    readingState.error.value = "Failed to fetch";
    chapterData.value = null;
    readingState.availableTranslations.value = { translations: [] };
    mockI18nState.language = "es";
    const state = createStateWithDownloads([
      makeDownloadedTranslation("spa_onbv", "spa", "Nueva Biblia Viva"),
    ]);

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
          state={state}
        />,
        container
      );
    });

    expect(
      container.querySelector<HTMLButtonElement>(".sb-reader-error-switch")
        ?.textContent
    ).toBe("Switch to Nueva Biblia Viva");
  });

  it("does not offer a download that does not match the UI language when the requested language is unknown", () => {
    const { slot, selectorState, readingState, chapterData } = createFixture();
    readingState.error.value = "Failed to fetch";
    chapterData.value = null;
    readingState.availableTranslations.value = { translations: [] };
    mockI18nState.language = "es";
    const state = createStateWithDownloads([
      makeDownloadedTranslation("AAB", "eng", "Accessible Ancients Bible"),
    ]);

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
          state={state}
        />,
        container
      );
    });

    expect(container.querySelector(".sb-reader-error-switch")).toBeNull();
  });

  it("does not offer a downloaded translation that does not contain the current book", () => {
    const { slot, selectorState, readingState } = createFixture();
    readingState.error.value = "Failed to fetch";
    readingState.translationId.value = "ENGWEB";
    readingState.bookId.value = "TOB";
    readingState.chapterNumber.value = 3;
    const state = createStateWithDownloads([
      makeDownloadedTranslation("BSB", "eng", "Berean Standard Bible"),
    ]);

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
          state={state}
        />,
        container
      );
    });

    expect(container.querySelector(".sb-reader-error-switch")).toBeNull();
    expect(
      container.querySelector("#sb-reader-error-offline-select")
    ).toBeNull();
    expect(
      container.querySelector(".sb-reader-error")?.textContent
    ).not.toContain("saved on your device");
    expect(readingState.selectTranslationAndChapter).not.toHaveBeenCalled();
  });

  it("lets the reader pick among several same-language downloads from a dropdown", () => {
    const { slot, selectorState, readingState } = createFixture();
    readingState.error.value = "Failed to fetch";
    const state = createStateWithDownloads([
      makeDownloadedTranslation("AAB", "eng", "Accessible Ancients Bible"),
      makeDownloadedTranslation("NIV", "eng", "New International Version"),
    ]);

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
          state={state}
        />,
        container
      );
    });

    const errorPanel = container.querySelector(".sb-reader-error");
    expect(errorPanel?.textContent).toContain(
      "You have 2 translations saved on your device that contain Genesis 1."
    );

    const trigger = container.querySelector<HTMLButtonElement>(
      "#sb-reader-error-offline-select"
    );
    expect(trigger).not.toBeNull();
    expect(trigger?.textContent).toContain("Accessible Ancients Bible");

    act(() => {
      trigger?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(
      container.querySelector(".sb-language-picker-search-input")
    ).not.toBeNull();

    const nivOption = Array.from(
      container.querySelectorAll<HTMLButtonElement>(".sb-language-picker-item")
    ).find((item) => item.textContent?.includes("New International Version"));
    expect(nivOption).not.toBeUndefined();

    act(() => {
      nivOption?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(trigger?.textContent).toContain("New International Version");

    const confirm = container.querySelector<HTMLButtonElement>(
      ".sb-reader-error-switch"
    );
    expect(confirm?.textContent).toBe("Switch");

    act(() => {
      confirm?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(readingState.selectTranslationAndChapter).toHaveBeenCalledWith(
      "NIV",
      "GEN",
      1
    );
  });

  it("keeps the failure state visible while a retry is in flight", async () => {
    const { slot, selectorState, readingState } = createFixture();
    readingState.error.value = "Failed to fetch";

    let resolveRetry: (() => void) | undefined;
    (readingState.retryLoad as Mock).mockImplementation(() => {
      // Mirror the manager: the retry clears `error` as it starts.
      readingState.error.value = null;
      return new Promise<void>((resolve) => {
        resolveRetry = resolve;
      });
    });

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    act(() => {
      container
        .querySelector(".sb-reader-error-retry")
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(container.querySelector(".sb-reader-error")).not.toBeNull();
    expect(
      container.querySelector<HTMLButtonElement>(".sb-reader-error-retry")
        ?.disabled
    ).toBe(true);

    await act(async () => {
      resolveRetry?.();
    });

    expect(container.querySelector(".sb-reader-error")).toBeNull();
    expect(container.querySelector(".sb-chapter-content")).not.toBeNull();
  });

  it("updates the displayed book name when the current book changes", () => {
    const { slot, selectorState, readingState } = createFixture();

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    expect(container.querySelector(".sb-bible-reader-book")?.textContent).toBe(
      "Genesis"
    );

    const exodus = {
      ...readingState.translationBooks.value!.books[0]!,
      id: "EXO",
      name: "Exodus",
      commonName: "Exodus",
      order: 2,
    };

    act(() => {
      (
        readingState.translationBooks as Signal<
          BibleReadingState["translationBooks"]["value"]
        >
      ).value = {
        translation: readingState.translationBooks.value!.translation,
        books: [exodus],
      };
      readingState.bookId.value = "EXO";
    });

    expect(container.querySelector(".sb-bible-reader-book")?.textContent).toBe(
      "Exodus"
    );
  });

  it("shows the new book when the reading state is replaced with one for a different book", () => {
    const first = createFixture();
    const second = createFixture();

    // Point the second reading state at a different book entirely, so that
    // re-rendering with it must recompute the current book rather than keep
    // the first reading state's value.
    const exodus = {
      ...second.readingState.translationBooks.value!.books[0]!,
      id: "EXO",
      name: "Exodus",
      commonName: "Exodus",
      order: 2,
    };
    (
      second.readingState.translationBooks as Signal<
        BibleReadingState["translationBooks"]["value"]
      >
    ).value = {
      translation: second.readingState.translationBooks.value!.translation,
      books: [exodus],
    };
    second.readingState.bookId.value = "EXO";

    act(() => {
      render(
        <BibleReader
          currentSlot={first.slot}
          selectorState={first.selectorState}
          readingState={first.readingState}
        />,
        container
      );
    });

    expect(container.querySelector(".sb-bible-reader-book")?.textContent).toBe(
      "Genesis"
    );

    act(() => {
      render(
        <BibleReader
          currentSlot={second.slot}
          selectorState={second.selectorState}
          readingState={second.readingState}
        />,
        container
      );
    });

    expect(container.querySelector(".sb-bible-reader-book")?.textContent).toBe(
      "Exodus"
    );
  });

  it("shows the loaded chapter's book name, not the raw book id, while the book catalog hasn't arrived yet", () => {
    // The catalog (`translationBooks`) and the chapter fetch load
    // independently (see `loadInitialData`'s comment on the content effect
    // firing off the raw position signals before the catalog-backed check
    // completes) — so it's possible for the chapter to settle, as it has
    // here, while the catalog is still null. Before the fix `currentBook`
    // fell straight back to the raw id ("GEN") in that case; it should fall
    // back to the loaded chapter's own book record instead.
    const { slot, selectorState, readingState } = createFixture();
    (
      readingState.translationBooks as Signal<
        BibleReadingState["translationBooks"]["value"]
      >
    ).value = null;

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    expect(container.querySelector(".sb-bible-reader-book")?.textContent).toBe(
      "Genesis"
    );
  });

  it("dims the previous chapter's verses when navigation starts, without flashing the placeholder", () => {
    const { slot, selectorState, readingState, contentStale } = createFixture();
    contentStale.value = true;

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    // Most navigations resolve well inside the placeholder delay, so this is
    // what a reader normally sees: the old text, dimmed, and nothing moving.
    expect(container.querySelector(".sb-chapter-content-stale")).not.toBeNull();
    expect(container.querySelector(".sb-verse")).not.toBeNull();
    expect(container.querySelector(".sb-chapter-skeleton")).toBeNull();
  });

  it("replaces the dimmed verses with the placeholder once the wait gets long", () => {
    vi.useFakeTimers();
    try {
      const { slot, selectorState, readingState, contentStale } =
        createFixture();
      contentStale.value = true;

      act(() => {
        render(
          <BibleReader
            currentSlot={slot}
            selectorState={selectorState}
            readingState={readingState}
          />,
          container
        );
      });

      expect(container.querySelector(".sb-chapter-skeleton")).toBeNull();

      act(() => {
        vi.advanceTimersByTime(600);
      });

      expect(container.querySelector(".sb-chapter-skeleton")).not.toBeNull();
      // Chapter data is still loaded, just for the position the reader left —
      // those verses must not be on screen under the new chapter's title.
      expect(readingState.chapterData.value).not.toBeNull();
      expect(container.querySelector(".sb-verse")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows the placeholder immediately on a cold start, with no text to dim", () => {
    const { slot, selectorState, readingState, chapterData } = createFixture();
    chapterData.value = null;

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    // Waiting out the delay here would leave the reader looking at an empty
    // pane, since there is no previous chapter to dim.
    expect(container.querySelector(".sb-chapter-skeleton")).not.toBeNull();
  });

  it("shows the verses, not the placeholder, once content matches the position", () => {
    const { slot, selectorState, readingState } = createFixture();

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    expect(container.querySelector(".sb-chapter-skeleton")).toBeNull();
    expect(container.querySelector(".sb-verse")).not.toBeNull();
  });

  it("never renders the loading placeholder server-side", () => {
    // The placeholder would replace the verses in the served HTML, costing a
    // Bible reader its indexable scripture text.
    const { slot, selectorState, readingState, contentStale } = createFixture();
    contentStale.value = true;

    try {
      import.meta.env.SSR = true;

      act(() => {
        render(
          <BibleReader
            currentSlot={slot}
            selectorState={selectorState}
            readingState={readingState}
          />,
          container
        );
      });

      expect(container.querySelector(".sb-chapter-skeleton")).toBeNull();
      expect(container.querySelector(".sb-verse")).not.toBeNull();
    } finally {
      delete import.meta.env.SSR;
    }
  });

  it("clicking a verse selects it with event coordinates", () => {
    const { slot, selectorState, readingState, selectVerse } = createFixture();

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    const verse = container.querySelector(".sb-verse") as HTMLElement | null;
    expect(verse).not.toBeNull();

    act(() => {
      verse?.dispatchEvent(
        new MouseEvent("click", {
          bubbles: true,
          clientX: 12,
          clientY: 34,
        })
      );
    });

    expect(selectVerse).toHaveBeenCalledTimes(1);
    expect(selectVerse).toHaveBeenCalledWith(
      expect.objectContaining({
        bookId: "GEN",
        chapterNumber: 1,
        translationId: "BSB",
        verse: expect.objectContaining({ number: 1 }),
      }),
      12,
      34
    );
  });

  it("clicking a poetry verse's blank space with a mouse (not its rendered text) does not select it", () => {
    // A poetry verse's outer span is `display: block` (`.sb-verse-poetry` in
    // BibleReader.inline.css), so it spans the full content width even when
    // its text — wrapped in the nested `.sb-verse-decorator` — is much
    // narrower. Dispatching directly on the outer span (rather than a child)
    // stands in for a mouse click that lands in that blank margin — no
    // preceding `pointerdown` is dispatched, matching a real mouse click's
    // default (non-"touch") pointer type.
    const { slot, selectorState, readingState, selectVerse } = createFixture();

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    const poetryVerse = container.querySelector(
      ".sb-verse-poetry"
    ) as HTMLElement | null;
    expect(poetryVerse).not.toBeNull();

    act(() => {
      poetryVerse?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(selectVerse).not.toHaveBeenCalled();
  });

  it("tapping a poetry verse's blank space with a touch still selects it", () => {
    // Same blank-space scenario as the mouse case above, but a finger is far
    // less precise than a mouse pointer — there's no "blank space" inside a
    // verse's box a touch could deliberately miss the text into the way a
    // mouse click could. The verse's own click guard should therefore keep
    // the original, forgiving whole-block behavior for a touch.
    const { slot, selectorState, readingState, selectVerse } = createFixture();

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    const poetryVerse = container.querySelector(
      ".sb-verse-poetry"
    ) as HTMLElement | null;
    expect(poetryVerse).not.toBeNull();

    act(() => {
      poetryVerse?.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          pointerType: "touch",
        })
      );
      poetryVerse?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(selectVerse).toHaveBeenCalledTimes(1);
    expect(selectVerse).toHaveBeenCalledWith(
      expect.objectContaining({
        bookId: "GEN",
        chapterNumber: 1,
        verse: expect.objectContaining({ number: 2 }),
      }),
      expect.anything(),
      expect.anything()
    );
  });

  it("clicking a poetry verse's actual text still selects it", () => {
    const { slot, selectorState, readingState, selectVerse } = createFixture();

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    const decorator = container.querySelector(
      ".sb-verse-poetry .sb-verse-decorator"
    ) as HTMLElement | null;
    expect(decorator).not.toBeNull();

    act(() => {
      decorator?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(selectVerse).toHaveBeenCalledTimes(1);
    expect(selectVerse).toHaveBeenCalledWith(
      expect.objectContaining({
        bookId: "GEN",
        chapterNumber: 1,
        verse: expect.objectContaining({ number: 2 }),
      }),
      expect.anything(),
      expect.anything()
    );
  });

  // --- keyboard verse selection ---

  function renderReader(
    fixture: Pick<ReaderFixture, "slot" | "selectorState" | "readingState">
  ) {
    act(() => {
      render(
        <BibleReader
          currentSlot={fixture.slot}
          selectorState={fixture.selectorState}
          readingState={fixture.readingState}
        />,
        container
      );
    });
  }

  function getVerseEl(num: number, root: HTMLElement = container): HTMLElement {
    const el = root.querySelector<HTMLElement>(
      `.sb-verse[data-verse-number="${num}"]`
    );
    if (!el) throw new Error(`verse ${num} not found`);
    return el;
  }

  it("pressing Enter on a prose verse selects it", () => {
    const { slot, selectorState, readingState, selectVerse } = createFixture();
    renderReader({ slot, selectorState, readingState });

    const verseEl = getVerseEl(1);
    act(() => {
      verseEl.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        })
      );
    });

    expect(selectVerse).toHaveBeenCalledTimes(1);
    expect(selectVerse).toHaveBeenCalledWith(
      expect.objectContaining({
        bookId: "GEN",
        chapterNumber: 1,
        verse: expect.objectContaining({ number: 1 }),
      }),
      expect.any(Number),
      expect.any(Number)
    );
  });

  it("pressing Space on a prose verse selects it", () => {
    const { slot, selectorState, readingState, selectVerse } = createFixture();
    renderReader({ slot, selectorState, readingState });

    const verseEl = getVerseEl(1);
    act(() => {
      verseEl.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: " ",
          bubbles: true,
          cancelable: true,
        })
      );
    });

    expect(selectVerse).toHaveBeenCalledTimes(1);
    expect(selectVerse).toHaveBeenCalledWith(
      expect.objectContaining({
        verse: expect.objectContaining({ number: 1 }),
      }),
      expect.any(Number),
      expect.any(Number)
    );
  });

  it("pressing Enter on a poetry verse selects it (bypasses the click guard)", () => {
    // A poetry verse's click guard rejects mouse clicks that land in the
    // verse's blank margin (outside `.sb-verse-decorator`). The keyboard
    // handler bypasses the guard entirely and always selects the verse.
    const { slot, selectorState, readingState, selectVerse } = createFixture();
    renderReader({ slot, selectorState, readingState });

    const poetryVerse = getVerseEl(2); // verse 2 has poetry content in the fixture
    act(() => {
      poetryVerse.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        })
      );
    });

    expect(selectVerse).toHaveBeenCalledTimes(1);
    expect(selectVerse).toHaveBeenCalledWith(
      expect.objectContaining({
        verse: expect.objectContaining({ number: 2 }),
      }),
      expect.any(Number),
      expect.any(Number)
    );
  });

  it("pressing Escape clears the verse selection", () => {
    const { slot, selectorState, readingState, selectedVerses } =
      createFixture();
    // Pre-select verse 1 so there is something to clear.
    selectedVerses.value = [
      {
        bookId: "GEN",
        chapterNumber: 1,
        translationId: "BSB",
        verse: { type: "verse", number: 1, content: [] },
      },
    ];
    renderReader({ slot, selectorState, readingState });

    const verseEl = getVerseEl(1);
    act(() => {
      verseEl.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        })
      );
    });

    expect(selectedVerses.value).toHaveLength(0);
  });

  it("only the first verse has tabIndex=0 on mount (roving tabindex)", () => {
    const { slot, selectorState, readingState } = createFixture();
    renderReader({ slot, selectorState, readingState });

    const verse1 = getVerseEl(1);
    const verse2 = getVerseEl(2);
    expect(verse1.tabIndex).toBe(0);
    expect(verse2.tabIndex).toBe(-1);
  });

  it("ArrowDown reaches the next verse and updates the Tab stop", () => {
    // jsdom has no layout, so offsetParent is always null. The arrow-key
    // handler uses querySelectorAll (not offsetParent), so no spy is needed.
    const { slot, selectorState, readingState } = createFixture();
    renderReader({ slot, selectorState, readingState });

    const verse1 = getVerseEl(1);
    act(() => {
      verse1.focus();
    });

    // Verse 1 has a footnote, which the arrow keys stop on before verse 2.
    const arrowDown = (element: Element) =>
      act(() => {
        element.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "ArrowDown",
            bubbles: true,
            cancelable: true,
          })
        );
      });
    arrowDown(verse1);
    arrowDown(document.activeElement!);

    expect(document.activeElement).toBe(getVerseEl(2));
    // After focus moves, the Tab stop updates on the next render.
    expect(getVerseEl(2).tabIndex).toBe(0);
    expect(getVerseEl(1).tabIndex).toBe(-1);
  });

  describe("keyboard: the verses are one Tab stop", () => {
    const press = (
      element: Element,
      key: string,
      init: KeyboardEventInit = {}
    ) => {
      const event = new KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
        ...init,
      });
      act(() => {
        element.dispatchEvent(event);
      });
      return event;
    };

    const footnoteButton = () =>
      container.querySelector<HTMLButtonElement>(".sb-inline-footnote-button")!;

    const tabStops = () =>
      Array.from(
        container.querySelectorAll<HTMLElement>(
          ".sb-verse, .sb-inline-footnote-button, .sb-verse-number, .sb-note-gutter-marker"
        )
      ).filter((element) => element.tabIndex >= 0);

    it("leaves exactly one Tab stop for the verses, footnotes and note icons", () => {
      const { slot, selectorState, readingState } = createFixture();
      renderReader({ slot, selectorState, readingState });

      expect(footnoteButton().tabIndex).toBe(-1);
      expect(tabStops()).toEqual([getVerseEl(1)]);
    });

    it("moves through verses and footnotes in reading order with the arrow keys", () => {
      const { slot, selectorState, readingState } = createFixture();
      renderReader({ slot, selectorState, readingState });

      act(() => getVerseEl(1).focus());
      press(getVerseEl(1), "ArrowDown");
      expect(document.activeElement).toBe(footnoteButton());

      press(footnoteButton(), "ArrowDown");
      expect(document.activeElement).toBe(getVerseEl(2));

      press(getVerseEl(2), "ArrowUp");
      expect(document.activeElement).toBe(footnoteButton());

      press(footnoteButton(), "ArrowUp");
      expect(document.activeElement).toBe(getVerseEl(1));
    });

    it("keeps the Tab stop on the verse while a footnote has focus", () => {
      const { slot, selectorState, readingState } = createFixture();
      renderReader({ slot, selectorState, readingState });

      act(() => footnoteButton().focus());

      expect(tabStops()).toEqual([getVerseEl(1)]);
    });

    it("Shift+Tab on a footnote steps out of the verses, not onto the verse it belongs to", () => {
      const { slot, selectorState, readingState } = createFixture();
      renderReader({ slot, selectorState, readingState });

      act(() => footnoteButton().focus());
      const event = press(footnoteButton(), "Tab", { shiftKey: true });

      // Focus is put on the verse and the browser's own Shift+Tab goes on from
      // there, to whatever sits before the verses.
      expect(document.activeElement).toBe(getVerseEl(1));
      expect(event.defaultPrevented).toBe(false);
    });

    it("leaves Enter on a footnote to the footnote", () => {
      const { slot, selectorState, readingState, selectVerse } =
        createFixture();
      renderReader({ slot, selectorState, readingState });

      act(() => footnoteButton().focus());
      const event = press(footnoteButton(), "Enter");

      expect(event.defaultPrevented).toBe(false);
      expect(selectVerse).not.toHaveBeenCalled();
    });

    it("keeps Shift+Arrow moving between verses only", () => {
      const { slot, selectorState, readingState } = createFixture();
      renderReader({ slot, selectorState, readingState });

      act(() => getVerseEl(1).focus());
      press(getVerseEl(1), "ArrowDown", { shiftKey: true });

      expect(document.activeElement).toBe(getVerseEl(2));
    });
  });

  it("Shift+ArrowDown stages verses visually without calling selectVerse", () => {
    const { slot, selectorState, readingState, selectVerse } = createFixture();
    renderReader({ slot, selectorState, readingState });

    const verse1 = getVerseEl(1);
    act(() => {
      verse1.focus();
    });

    act(() => {
      verse1.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "ArrowDown",
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        })
      );
    });

    // Focus moved to verse 2 but the toolbar stays hidden — no selectVerse yet.
    expect(document.activeElement).toBe(getVerseEl(2));
    expect(selectVerse).not.toHaveBeenCalled();
    // Both staged verses appear selected in the DOM.
    expect(getVerseEl(1).className).toContain("sb-verse-selected");
    expect(getVerseEl(2).className).toContain("sb-verse-selected");
  });

  it("Shift+ArrowUp stages verses without calling selectVerse", () => {
    const { slot, selectorState, readingState, selectVerse } = createFixture();
    renderReader({ slot, selectorState, readingState });

    const verse2 = getVerseEl(2);
    act(() => {
      verse2.focus();
    });

    act(() => {
      verse2.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "ArrowUp",
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        })
      );
    });

    expect(document.activeElement).toBe(getVerseEl(1));
    expect(selectVerse).not.toHaveBeenCalled();
    expect(getVerseEl(1).className).toContain("sb-verse-selected");
    expect(getVerseEl(2).className).toContain("sb-verse-selected");
  });

  it("Enter after Shift+ArrowDown commits staged verses and opens the toolbar", async () => {
    const { slot, selectorState, readingState, selectVerse } = createFixture();
    renderReader({ slot, selectorState, readingState });

    const fakeToolbar = document.createElement("div");
    fakeToolbar.className = "sb-verse-toolbar";
    const fakeBtn = document.createElement("button");
    fakeToolbar.appendChild(fakeBtn);
    document.body.appendChild(fakeToolbar);

    try {
      const verse1 = getVerseEl(1);
      act(() => {
        verse1.focus();
      });

      // Build a staged selection: verses 1 and 2.
      act(() => {
        verse1.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "ArrowDown",
            shiftKey: true,
            bubbles: true,
            cancelable: true,
          })
        );
      });

      // Confirm with Enter — focus is now on verse 2.
      act(() => {
        getVerseEl(2).dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Enter",
            bubbles: true,
            cancelable: true,
          })
        );
      });

      // Both staged verses are now committed.
      expect(selectVerse).toHaveBeenCalledTimes(2);
      expect(selectVerse).toHaveBeenCalledWith(
        expect.objectContaining({
          verse: expect.objectContaining({ number: 1 }),
        }),
        expect.any(Number),
        expect.any(Number)
      );
      expect(selectVerse).toHaveBeenCalledWith(
        expect.objectContaining({
          verse: expect.objectContaining({ number: 2 }),
        }),
        expect.any(Number),
        expect.any(Number)
      );

      // After commit, focus moves to the toolbar.
      await act(async () => {
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => resolve())
        );
      });
      expect(document.activeElement).toBe(fakeBtn);
    } finally {
      fakeToolbar.remove();
    }
  });

  it("Enter after Shift+ArrowDown skips verses already in selectedVerses", () => {
    const { slot, selectorState, readingState, selectVerse, selectedVerses } =
      createFixture();
    // Verse 1 is already selected before the keyboard operation.
    selectedVerses.value = [
      {
        bookId: "GEN",
        chapterNumber: 1,
        translationId: "BSB",
        verse: { type: "verse", number: 1, content: [] },
      },
    ];
    renderReader({ slot, selectorState, readingState });

    const verse1 = getVerseEl(1);
    act(() => {
      verse1.focus();
    });
    act(() => {
      verse1.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "ArrowDown",
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        })
      );
    });
    act(() => {
      getVerseEl(2).dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        })
      );
    });

    // Only verse 2 is newly committed; verse 1 was already selected.
    expect(selectVerse).toHaveBeenCalledTimes(1);
    expect(selectVerse).toHaveBeenCalledWith(
      expect.objectContaining({
        verse: expect.objectContaining({ number: 2 }),
      }),
      expect.any(Number),
      expect.any(Number)
    );
  });

  it("ArrowUp and ArrowDown prevent default so chapter navigation doesn't fire", () => {
    const { slot, selectorState, readingState } = createFixture();
    renderReader({ slot, selectorState, readingState });

    const verse1 = getVerseEl(1);
    act(() => {
      verse1.focus();
    });

    for (const key of ["ArrowUp", "ArrowDown"]) {
      const event = new KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
      });
      let prevented = false;
      event.preventDefault = () => {
        prevented = true;
      };
      act(() => {
        verse1.dispatchEvent(event);
      });
      expect(prevented).toBe(true);
    }
  });

  it("Shift+ArrowUp after Shift+ArrowDown shrinks the staged selection", () => {
    // Shift+Down from verse 1 stages {1,2}; Shift+Up back stages only {1}.
    const { slot, selectorState, readingState, selectVerse } = createFixture();
    renderReader({ slot, selectorState, readingState });

    const verse1 = getVerseEl(1);
    act(() => {
      verse1.focus();
    });

    // Extend: anchor=1, focus moves to 2, staged={1,2}
    act(() => {
      verse1.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "ArrowDown",
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        })
      );
    });

    expect(getVerseEl(1).className).toContain("sb-verse-selected");
    expect(getVerseEl(2).className).toContain("sb-verse-selected");

    // Shrink: anchor still 1, focus moves back to 1, staged={1}
    act(() => {
      getVerseEl(2).dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "ArrowUp",
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        })
      );
    });

    expect(getVerseEl(1).className).toContain("sb-verse-selected");
    // Verse 2 is no longer in the staged range after shrinking.
    expect(getVerseEl(2).className).not.toContain("sb-verse-selected");
    // Still no selectVerse calls — toolbar still hidden.
    expect(selectVerse).not.toHaveBeenCalled();
  });

  it("staged selection is cleared when focus leaves the chapter content", () => {
    const { slot, selectorState, readingState, selectVerse } = createFixture();
    renderReader({ slot, selectorState, readingState });

    const verse1 = getVerseEl(1);
    act(() => {
      verse1.focus();
    });
    act(() => {
      verse1.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "ArrowDown",
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        })
      );
    });

    expect(getVerseEl(1).className).toContain("sb-verse-selected");

    // Simulate focus moving outside the chapter (relatedTarget = null ≡ outside).
    const contentDiv = verse1.closest<HTMLElement>(".sb-chapter-content")!;
    act(() => {
      contentDiv.dispatchEvent(
        new FocusEvent("focusout", { bubbles: true, relatedTarget: null })
      );
    });

    expect(getVerseEl(1).className).not.toContain("sb-verse-selected");
    expect(selectVerse).not.toHaveBeenCalled();
  });

  it("Enter on a verse focuses the first verse-toolbar button after it renders", async () => {
    // The verse toolbar lives outside ChapterContent, so simulate it by
    // injecting a fake toolbar button into the document. After Enter the
    // handler schedules a requestAnimationFrame to move focus there.
    const { slot, selectorState, readingState } = createFixture();
    renderReader({ slot, selectorState, readingState });

    const fakeToolbar = document.createElement("div");
    fakeToolbar.className = "sb-verse-toolbar";
    const fakeBtn = document.createElement("button");
    fakeToolbar.appendChild(fakeBtn);
    document.body.appendChild(fakeToolbar);

    try {
      const verseEl = getVerseEl(1);
      act(() => {
        verseEl.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Enter",
            bubbles: true,
            cancelable: true,
          })
        );
      });

      // Flush the requestAnimationFrame.
      await act(async () => {
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => resolve())
        );
      });

      expect(document.activeElement).toBe(fakeBtn);
    } finally {
      fakeToolbar.remove();
    }
  });

  it("clicking a footnote button opens the matching note", () => {
    const { slot, selectorState, readingState, selectFootnote, selectVerse } =
      createFixture();

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    const footnoteButton = container.querySelector(
      '.sb-inline-footnote-button[aria-label="Open footnote 7"]'
    ) as HTMLButtonElement | null;
    expect(footnoteButton).not.toBeNull();

    act(() => {
      footnoteButton?.dispatchEvent(
        new MouseEvent("click", {
          bubbles: true,
          clientX: 99,
          clientY: 77,
        })
      );
    });

    expect(selectFootnote).toHaveBeenCalledWith(7);
    expect(selectVerse).not.toHaveBeenCalled();
  });

  it("keeps an inline footnote attached to the preceding word", () => {
    const { slot, selectorState, readingState, chapterData } = createFixture();

    chapterData.value = {
      ...chapterData.value!,
      chapter: {
        ...chapterData.value!.chapter,
        content: [
          {
            type: "verse",
            number: 1,
            content: ["the last words ", { noteId: 7 }, " more"],
          },
        ],
      },
    };

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    const verse = container.querySelector<HTMLElement>(".sb-verse");
    expect(verse).not.toBeNull();

    const footnoteButton = verse!.querySelector<HTMLButtonElement>(
      ".sb-inline-footnote-button"
    );
    expect(footnoteButton).not.toBeNull();

    const text = verse!.textContent ?? "";
    const marker = footnoteButton!.textContent ?? "";
    const markerIndex = text.indexOf(marker);

    expect(markerIndex).toBeGreaterThan(1);
    expect(text[markerIndex - 1]).toBe("\u2060");
    expect(text[markerIndex - 2]).not.toBe(" ");
  });

  it("keeps a footnote after a poetry line break in the preceding poetry line", () => {
    const { slot, selectorState, readingState, chapterData } = createFixture();
    chapterData.value = {
      ...chapterData.value!,
      chapter: {
        ...chapterData.value!.chapter,
        content: [
          {
            type: "verse",
            number: 1,
            content: [
              { text: "line one", poem: 1 },
              { lineBreak: true },
              { noteId: 7 },
              { text: "line two", poem: 1 },
            ],
          },
        ],
      },
    };

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });
    const poetryLines = container.querySelectorAll(".sb-verse-line");
    expect(poetryLines).toHaveLength(2);
    expect(poetryLines[0]?.textContent).toContain("line one");
    expect(poetryLines[1]?.textContent).toContain("line two");
    const footnoteButton = container.querySelector<HTMLButtonElement>(
      '.sb-inline-footnote-button[aria-label="Open footnote 7"]'
    );
    expect(footnoteButton).not.toBeNull();
    expect(poetryLines[0]?.contains(footnoteButton)).toBe(true);
    expect(poetryLines[1]?.contains(footnoteButton)).toBe(false);
  });

  it("marks selected and poetry verses with their CSS classes", () => {
    const { slot, selectorState, readingState, selectedVerses } =
      createFixture();

    selectedVerses.value = [
      {
        bookId: "GEN",
        chapterNumber: 1,
        translationId: "BSB",
        verse: {
          type: "verse",
          number: 2,
          content: [{ text: "Poetry A", poem: 2 }],
        },
      },
    ];

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    const poetryVerse = container.querySelector(".sb-verse-poetry");
    expect(poetryVerse).not.toBeNull();
    expect(poetryVerse?.classList.contains("sb-verse-selected")).toBe(true);
  });

  it("gives words of Jesus inside a highlight the highlight's words-of-Jesus color rule", () => {
    const { slot, selectorState, readingState, highlights } = createFixture();

    highlights.value = {
      highlights: [
        {
          verse: 1,
          colorId: "yellow",
        },
      ],
    };

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    const rule = generateThemeCssClasses(LIGHT_THEME)
      .split("}")
      .find((block) =>
        block.includes("--sb-highlight-yellow-words-of-jesus-font-color")
      );
    const selector = rule?.split("{")[0]?.trim();
    expect(selector).toBeTruthy();

    const wordsOfJesus = container.querySelector(".sb-words-of-jesus");
    expect(wordsOfJesus?.textContent).toContain("I am the light");
    expect(wordsOfJesus?.matches(selector!)).toBe(true);
  });

  it("marks a color-id highlight on a wrapper with data-highlight-fill", () => {
    const { slot, selectorState, readingState, highlights } = createFixture();

    highlights.value = {
      highlights: [
        {
          verse: 1,
          colorId: "yellow",
        },
      ],
    };

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    // The highlight lives on a wrapper whose fill the ribbon layer reads; the
    // verse's own decorator stays clear (the layer paints the color behind it).
    const wrapper = container.querySelector(
      ".sb-highlight-yellow"
    ) as HTMLElement | null;
    expect(wrapper).not.toBeNull();
    expect(wrapper?.getAttribute("data-highlight-fill")).toBe(
      "var(--sb-highlight-yellow-color, transparent)"
    );
    const firstDecorator = container.querySelector(
      ".sb-verse-decorator"
    ) as HTMLElement | null;
    expect(firstDecorator?.classList.contains("sb-highlight-yellow")).toBe(
      false
    );
  });

  it("merges contiguous same-color prose verses into one highlight ribbon", () => {
    const { slot, selectorState, readingState, highlights, chapterData } =
      createFixture();

    chapterData.value = {
      ...chapterData.value!,
      chapter: {
        ...chapterData.value!.chapter,
        content: [
          { type: "verse", number: 1, content: ["First verse. "] },
          { type: "verse", number: 2, content: ["Second verse."] },
        ],
      },
    };

    highlights.value = {
      highlights: [
        { verse: 1, colorId: "yellow" },
        { verse: 2, colorId: "yellow" },
      ],
    };

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    // A single wrapper carries the highlight for the whole run — not the
    // per-verse decorators — so the two verses paint one continuous ribbon.
    const highlightEls = container.querySelectorAll(".sb-highlight-yellow");
    expect(highlightEls.length).toBe(1);
    const wrapper = highlightEls[0] as HTMLElement;
    expect(wrapper.classList.contains("sb-verse-decorator")).toBe(false);
    expect(wrapper.getAttribute("data-highlight-fill")).toBe(
      "var(--sb-highlight-yellow-color, transparent)"
    );
    expect(wrapper.querySelectorAll(".sb-verse").length).toBe(2);
    // The verses' own decorators stay transparent (no highlight of their own).
    const decorators = wrapper.querySelectorAll(".sb-verse-decorator");
    expect(decorators.length).toBe(2);
    decorators.forEach((decorator) =>
      expect(decorator.classList.contains("sb-highlight-yellow")).toBe(false)
    );
  });

  it("does not merge adjacent verses highlighted with different colors", () => {
    const { slot, selectorState, readingState, highlights, chapterData } =
      createFixture();

    chapterData.value = {
      ...chapterData.value!,
      chapter: {
        ...chapterData.value!.chapter,
        content: [
          { type: "verse", number: 1, content: ["First verse. "] },
          { type: "verse", number: 2, content: ["Second verse."] },
        ],
      },
    };

    highlights.value = {
      highlights: [
        { verse: 1, colorId: "yellow" },
        { verse: 2, colorId: "green" },
      ],
    };

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    // Different colors don't share a ribbon: each verse gets its own wrapper.
    const yellowWrapper = container.querySelector(
      ".sb-highlight-yellow"
    ) as HTMLElement | null;
    const greenWrapper = container.querySelector(
      ".sb-highlight-green"
    ) as HTMLElement | null;
    expect(yellowWrapper).not.toBeNull();
    expect(greenWrapper).not.toBeNull();
    expect(yellowWrapper?.querySelectorAll(".sb-verse").length).toBe(1);
    expect(greenWrapper?.querySelectorAll(".sb-verse").length).toBe(1);
  });

  it("carries a custom highlight color as the wrapper fill and font color", () => {
    const { slot, selectorState, readingState, highlights } = createFixture();

    highlights.value = {
      highlights: [
        {
          verse: [1, 2],
          colorId: "custom",
          customColor: "#123456",
          customFontColor: "#abcdef",
        },
      ],
    };

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    // Custom color -> the wrapper carries the raw hex as its fill (for the layer)
    // and the custom font color as inline color; it paints no background itself.
    const wrapper = container.querySelector(
      "[data-highlight-fill]"
    ) as HTMLElement | null;
    expect(wrapper).not.toBeNull();
    expect(wrapper?.getAttribute("data-highlight-fill")).toBe("#123456");
    expect(wrapper?.style.color).toBe("rgb(171, 205, 239)");
    expect(wrapper?.style.backgroundColor).toBe("");
    // The decorator itself has no highlight.
    const firstDecorator = container.querySelector(
      ".sb-verse-decorator"
    ) as HTMLElement | null;
    expect(firstDecorator?.style.backgroundColor).toBe("");
  });

  it("gives words of Jesus inside a dark custom highlight a readable red", () => {
    const { slot, selectorState, readingState, highlights } = createFixture();

    highlights.value = {
      highlights: [
        {
          verse: 1,
          colorId: "yellow",
          customColor: "#6b3434",
          customFontColor: "#ffffff",
        },
      ],
    };

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    const wrapper = container.querySelector(
      '[data-highlight-fill="#6b3434"]'
    ) as HTMLElement | null;
    const wordsOfJesus = wrapper?.querySelector(".sb-words-of-jesus");
    expect(wordsOfJesus?.textContent).toContain("I am the light");
    expect(
      wordsOfJesus?.matches(".sb-highlight-custom .sb-words-of-jesus")
    ).toBe(true);

    const red = wrapper?.style.getPropertyValue(
      "--sb-highlight-custom-words-of-jesus-font-color"
    );
    expect(red).toBeTruthy();
    expect(getContrastRatio(red!, "#6b3434")).toBeGreaterThanOrEqual(
      MIN_READABLE_CONTRAST_RATIO
    );
  });

  it("reacts to highlight signal changes for the current chapter", () => {
    const { slot, selectorState, readingState, highlights } = createFixture();

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    expect(container.querySelector(".sb-highlight-yellow")).toBeNull();

    act(() => {
      highlights.value = {
        highlights: [
          {
            verse: 1,
            colorId: "yellow",
          },
        ],
      };
    });

    expect(container.querySelector(".sb-highlight-yellow")).not.toBeNull();
  });

  it("applies verse decorations on the decorator while the highlight sits on the wrapper", () => {
    const { slot, selectorState, readingState, highlights, decorations } =
      createFixture();

    highlights.value = {
      highlights: [
        {
          verse: 1,
          colorId: "custom",
          customColor: "#123456",
          customFontColor: "#abcdef",
        },
      ],
    };
    decorations.value = [
      {
        id: "decoration-1",
        translationId: "BSB",
        bookId: "GEN",
        chapterNumber: 1,
        verses: [1],
        className: "sb-test-decoration sb-extra-decoration",
        style: {
          color: "rgb(255, 0, 0)",
          borderBottom: "2px solid blue",
        },
      },
    ];

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    const verses = container.querySelectorAll(".sb-verse");
    const firstVerse = verses[0] as HTMLElement | undefined;
    expect(firstVerse).toBeDefined();
    const firstDecorator = firstVerse?.querySelector(
      ".sb-verse-decorator"
    ) as HTMLElement | null;
    expect(firstDecorator).not.toBeNull();
    expect(firstDecorator?.classList.contains("sb-test-decoration")).toBe(true);
    expect(firstDecorator?.classList.contains("sb-extra-decoration")).toBe(
      true
    );
    // Decoration styles apply to the decorator; the highlight background is not
    // here (it is the wrapper's fill), so only decoration styles show.
    expect(firstDecorator?.style.backgroundColor).toBe("");
    expect(firstDecorator?.style.color).toBe("rgb(255, 0, 0)");
    expect(firstDecorator?.style.borderBottom).toBe("2px solid blue");
    const wrapper = container.querySelector(
      "[data-highlight-fill]"
    ) as HTMLElement | null;
    expect(wrapper?.getAttribute("data-highlight-fill")).toBe("#123456");
  });

  it("draws a decoration carrying a preset highlight through the ribbon layer", () => {
    const { slot, selectorState, readingState, decorations } = createFixture();

    decorations.value = [
      {
        id: "shared-highlight:GEN:1:1",
        translationId: "BSB",
        bookId: "GEN",
        chapterNumber: 1,
        verses: [1],
        highlight: { colorId: "yellow" },
      },
    ];

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    // The fill stays a CSS-var reference so each viewer resolves it against
    // their own theme, rather than a color baked in by whoever broadcast it.
    const wrapper = container.querySelector(
      ".sb-highlight-yellow"
    ) as HTMLElement | null;
    expect(wrapper).not.toBeNull();
    expect(wrapper?.getAttribute("data-highlight-fill")).toBe(
      "var(--sb-highlight-yellow-color, transparent)"
    );
  });

  it("draws a decoration carrying a custom highlight color through the ribbon layer", () => {
    const { slot, selectorState, readingState, decorations } = createFixture();

    decorations.value = [
      {
        id: "shared-highlight:GEN:1:1",
        translationId: "BSB",
        bookId: "GEN",
        chapterNumber: 1,
        verses: [1],
        highlight: {
          colorId: "yellow",
          customColor: "#123456",
          customFontColor: "#abcdef",
        },
      },
    ];

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    const wrapper = container.querySelector(
      "[data-highlight-fill]"
    ) as HTMLElement | null;
    expect(wrapper?.getAttribute("data-highlight-fill")).toBe("#123456");
    expect(wrapper?.style.color).toBe("rgb(171, 205, 239)");
  });

  it("merges contiguous verses sharing a decoration highlight into one ribbon", () => {
    const { slot, selectorState, readingState, decorations, chapterData } =
      createFixture();

    chapterData.value = {
      ...chapterData.value!,
      chapter: {
        ...chapterData.value!.chapter,
        content: [
          { type: "verse", number: 1, content: ["First verse. "] },
          { type: "verse", number: 2, content: ["Second verse."] },
        ],
      },
    };
    decorations.value = [
      {
        id: "shared-highlight:GEN:1:1",
        translationId: "BSB",
        bookId: "GEN",
        chapterNumber: 1,
        verses: [1],
        highlight: { colorId: "green" },
      },
      {
        id: "shared-highlight:GEN:1:2",
        translationId: "BSB",
        bookId: "GEN",
        chapterNumber: 1,
        verses: [2],
        highlight: { colorId: "green" },
      },
    ];

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    // One wrapper spanning both verses, so the layer draws a single continuous
    // ribbon rather than two abutting shapes.
    const wrappers = container.querySelectorAll("[data-highlight-fill]");
    expect(wrappers.length).toBe(1);
    expect(wrappers[0]?.getAttribute("data-highlight-key")).toBe("1-2");
  });

  it("uses a custom highlight color even when no font color comes with it", () => {
    const { slot, selectorState, readingState, highlights } = createFixture();

    // The font color is optional in the schema; requiring it meant a highlight
    // like this silently fell back to rendering as its preset color.
    highlights.value = {
      highlights: [{ verse: 1, colorId: "yellow", customColor: "#123456" }],
    };

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    const wrapper = container.querySelector(
      "[data-highlight-fill]"
    ) as HTMLElement | null;
    expect(wrapper?.getAttribute("data-highlight-fill")).toBe("#123456");
    expect(wrapper?.style.color).toBe("");
  });

  it("marks a decoration highlight as a broadcast and leaves a saved one unmarked", () => {
    const { slot, selectorState, readingState, highlights, decorations } =
      createFixture();

    highlights.value = {
      highlights: [{ verse: 1, colorId: "yellow" }],
    };
    decorations.value = [
      {
        id: "shared-highlight:GEN:1:2",
        translationId: "BSB",
        bookId: "GEN",
        chapterNumber: 1,
        verses: [2],
        highlight: { colorId: "green" },
      },
    ];

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    // The ribbon layer reads this off the DOM to decide outline vs solid.
    const wrappers = Array.from(
      container.querySelectorAll("[data-highlight-fill]")
    );
    const marks = wrappers.map((w) => [
      w.getAttribute("data-highlight-fill"),
      w.getAttribute("data-highlight-broadcast"),
    ]);
    expect(marks).toEqual([
      ["var(--sb-highlight-yellow-color, transparent)", null],
      ["var(--sb-highlight-green-color, transparent)", "true"],
    ]);
  });

  it("does not merge a broadcast and a saved highlight of the same color into one run", () => {
    const {
      slot,
      selectorState,
      readingState,
      highlights,
      decorations,
      chapterData,
    } = createFixture();

    chapterData.value = {
      ...chapterData.value!,
      chapter: {
        ...chapterData.value!.chapter,
        content: [
          { type: "verse", number: 1, content: ["First verse. "] },
          { type: "verse", number: 2, content: ["Second verse."] },
        ],
      },
    };

    highlights.value = {
      highlights: [{ verse: 1, colorId: "green" }],
    };
    decorations.value = [
      {
        id: "shared-highlight:GEN:1:2",
        translationId: "BSB",
        bookId: "GEN",
        chapterNumber: 1,
        verses: [2],
        highlight: { colorId: "green" },
      },
    ];

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    // Same color, but one draws solid and the other outlined — merging them into
    // a single continuous ribbon would paint both the same way.
    const wrappers = Array.from(
      container.querySelectorAll("[data-highlight-fill]")
    );
    expect(wrappers.length).toBe(2);
    expect(
      wrappers.map((w) => w.getAttribute("data-highlight-broadcast"))
    ).toEqual([null, "true"]);
  });

  it("lets a decoration highlight win over a saved highlight on the same verse", () => {
    const { slot, selectorState, readingState, highlights, decorations } =
      createFixture();

    highlights.value = {
      highlights: [{ verse: 1, colorId: "yellow" }],
    };
    decorations.value = [
      {
        id: "shared-highlight:GEN:1:1",
        translationId: "BSB",
        bookId: "GEN",
        chapterNumber: 1,
        verses: [1],
        highlight: { colorId: "green" },
      },
    ];

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    const wrapper = container.querySelector(
      "[data-highlight-fill]"
    ) as HTMLElement | null;
    expect(wrapper?.getAttribute("data-highlight-fill")).toBe(
      "var(--sb-highlight-green-color, transparent)"
    );
    expect(wrapper?.classList.contains("sb-highlight-yellow")).toBe(false);
  });

  it("keeps decoration highlights visible when showHighlights is off", () => {
    const { slot, selectorState, readingState, highlights, decorations } =
      createFixture();

    // The setting hides the reader's own saved highlights; a session peer's
    // broadcast is a live signal and stays on screen.
    highlights.value = {
      highlights: [{ verse: 1, colorId: "yellow" }],
    };
    decorations.value = [
      {
        id: "shared-highlight:GEN:1:2",
        translationId: "BSB",
        bookId: "GEN",
        chapterNumber: 1,
        verses: [2],
        highlight: { colorId: "green" },
      },
    ];

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
          scriptureElements={{
            showHeadings: true,
            showVerseNumbers: true,
            showFootnotes: true,
            showHighlights: false,
            showRedLettering: true,
          }}
        />,
        container
      );
    });

    const wrappers = Array.from(
      container.querySelectorAll("[data-highlight-fill]")
    );
    expect(wrappers.map((w) => w.getAttribute("data-highlight-fill"))).toEqual([
      "var(--sb-highlight-green-color, transparent)",
    ]);
  });

  it("ignores a decoration highlight that targets text inside a verse", () => {
    const { slot, selectorState, readingState, decorations } = createFixture();

    // The ribbon layer works per verse-run, so a fragment-targeted highlight
    // can't be drawn as one — it must not swallow the whole verse instead.
    decorations.value = [
      {
        id: "decoration-1",
        translationId: "BSB",
        bookId: "GEN",
        chapterNumber: 1,
        verses: [1],
        targetContent: "beginning",
        highlight: { colorId: "yellow" },
      },
    ];

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    expect(container.querySelector("[data-highlight-fill]")).toBeNull();
  });

  it("displays decorations for any translation when decoration translationId is null", () => {
    const { slot, selectorState, readingState, decorations } = createFixture();

    decorations.value = [
      {
        id: "decoration-any-translation",
        translationId: null,
        bookId: "GEN",
        chapterNumber: 1,
        verses: [1],
        className: "sb-any-translation-decoration",
      },
    ];

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    const firstVerse = container.querySelectorAll(".sb-verse")[0] as
      | HTMLElement
      | undefined;
    const firstDecorator = firstVerse?.querySelector(
      ".sb-verse-decorator"
    ) as HTMLElement | null;

    expect(firstDecorator).not.toBeNull();
    expect(
      firstDecorator?.classList.contains("sb-any-translation-decoration")
    ).toBe(true);
  });

  it("displays multiple decorations on a single verse", () => {
    const { slot, selectorState, readingState, decorations } = createFixture();

    decorations.value = [
      {
        id: "decoration-one",
        translationId: "BSB",
        bookId: "GEN",
        chapterNumber: 1,
        verses: [1],
        className: "sb-decoration-one",
        style: {
          borderBottom: "1px solid red",
        },
      },
      {
        id: "decoration-two",
        translationId: "BSB",
        bookId: "GEN",
        chapterNumber: 1,
        verses: [1],
        className: "sb-decoration-two",
        style: {
          textDecoration: "underline",
        },
      },
    ];

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    const firstVerse = container.querySelectorAll(".sb-verse")[0] as
      | HTMLElement
      | undefined;
    const firstDecorator = firstVerse?.querySelector(
      ".sb-verse-decorator"
    ) as HTMLElement | null;

    expect(firstDecorator).not.toBeNull();
    expect(firstDecorator?.classList.contains("sb-decoration-one")).toBe(true);
    expect(firstDecorator?.classList.contains("sb-decoration-two")).toBe(true);
    expect(firstDecorator?.style.borderBottom).toBe("1px solid red");
    expect(firstDecorator?.style.textDecoration).toBe("underline");
  });

  it("merges decoration classes together for a single verse", () => {
    const { slot, selectorState, readingState, decorations } = createFixture();

    decorations.value = [
      {
        id: "decoration-class-a",
        translationId: "BSB",
        bookId: "GEN",
        chapterNumber: 1,
        verses: [1],
        className: "sb-decoration-class-a",
      },
      {
        id: "decoration-class-b",
        translationId: "BSB",
        bookId: "GEN",
        chapterNumber: 1,
        verses: [1],
        className: "sb-decoration-class-b",
      },
    ];

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    const firstVerse = container.querySelectorAll(".sb-verse")[0] as
      | HTMLElement
      | undefined;
    const firstDecorator = firstVerse?.querySelector(
      ".sb-verse-decorator"
    ) as HTMLElement | null;

    expect(firstDecorator).not.toBeNull();
    expect(firstDecorator?.classList.contains("sb-decoration-class-a")).toBe(
      true
    );
    expect(firstDecorator?.classList.contains("sb-decoration-class-b")).toBe(
      true
    );
  });

  it("displays decorations and highlights together for a single verse", () => {
    const { slot, selectorState, readingState, highlights, decorations } =
      createFixture();

    highlights.value = {
      highlights: [
        {
          verse: 1,
          colorId: "yellow",
        },
      ],
    };
    decorations.value = [
      {
        id: "decoration-highlight-combo",
        translationId: "BSB",
        bookId: "GEN",
        chapterNumber: 1,
        verses: [1],
        className: "sb-decoration-with-highlight",
      },
    ];

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    const firstVerse = container.querySelectorAll(".sb-verse")[0] as
      | HTMLElement
      | undefined;
    const firstDecorator = firstVerse?.querySelector(
      ".sb-verse-decorator"
    ) as HTMLElement | null;

    expect(firstDecorator).not.toBeNull();
    // Decoration on the decorator, highlight on the enclosing wrapper.
    expect(
      firstDecorator?.classList.contains("sb-decoration-with-highlight")
    ).toBe(true);
    expect(firstDecorator?.classList.contains("sb-highlight-yellow")).toBe(
      false
    );
    expect(container.querySelector(".sb-highlight-yellow")).not.toBeNull();
  });

  it("wraps inline verse groups in a verse decorator span", () => {
    const { slot, selectorState, readingState } = createFixture();

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    const firstVerse = container.querySelectorAll(".sb-verse")[0] as
      | HTMLElement
      | undefined;
    const firstDecorator = firstVerse?.querySelector(
      ".sb-verse-decorator"
    ) as HTMLElement | null;

    expect(firstDecorator).not.toBeNull();
    expect(firstDecorator?.querySelector(".sb-verse-number")?.textContent).toBe(
      "1"
    );
    expect(firstDecorator?.textContent).toContain("In the beginning");
  });

  it("wraps poetry lines in verse decorator spans", () => {
    const { slot, selectorState, readingState } = createFixture();

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    const poetryVerse = container.querySelector(
      ".sb-verse-poetry"
    ) as HTMLElement | null;
    expect(poetryVerse).not.toBeNull();

    const poetryLines = poetryVerse?.querySelectorAll(".sb-verse-line");
    expect(poetryLines?.length).toBe(2);

    const poetryDecorators = poetryVerse?.querySelectorAll(
      ".sb-verse-line > .sb-verse-decorator"
    );
    expect(poetryDecorators?.length).toBe(2);
    expect(
      poetryDecorators?.[0]?.querySelector(".sb-verse-number")?.textContent
    ).toBe("2");
  });

  it("applies targetContent decorations only to the matching text", () => {
    const { slot, selectorState, readingState, decorations } = createFixture();

    decorations.value = [
      {
        id: "decoration-piece",
        translationId: "BSB",
        bookId: "GEN",
        chapterNumber: 1,
        verses: [1],
        targetContent: "God created",
        className: "sb-piece-decoration",
        style: {
          backgroundColor: "rgb(1, 2, 3)",
        },
      },
    ];

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    const firstVerse = container.querySelectorAll(".sb-verse")[0] as
      | HTMLElement
      | undefined;
    const firstVerseDecorator = firstVerse?.querySelector(
      ".sb-verse-decorator"
    ) as HTMLElement | null;

    expect(firstVerseDecorator).not.toBeNull();
    expect(firstVerseDecorator?.classList.contains("sb-piece-decoration")).toBe(
      false
    );

    const piece = firstVerse?.querySelector(
      ".sb-piece-decoration"
    ) as HTMLElement | null;
    expect(piece).not.toBeNull();
    expect(piece?.textContent).toBe("God created");
    expect(piece?.style.backgroundColor).toBe("rgb(1, 2, 3)");
  });

  it("applies targetContent only within start/end indexes", () => {
    const { slot, selectorState, readingState, decorations } = createFixture();

    decorations.value = [
      {
        id: "decoration-indexed-target",
        translationId: "BSB",
        bookId: "GEN",
        chapterNumber: 1,
        verses: [1],
        targetContent: "created",
        startIndex: 31,
        endIndex: 43,
        className: "sb-indexed-target-decoration",
      },
    ];

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    const decoratedPieces = Array.from(
      container.querySelectorAll(".sb-indexed-target-decoration")
    ) as HTMLElement[];
    expect(decoratedPieces).toHaveLength(1);
    expect(decoratedPieces[0]?.textContent).toBe("created");
  });

  it("applies start/end-only decoration to just that index range", () => {
    const { slot, selectorState, readingState, decorations } = createFixture();

    decorations.value = [
      {
        id: "decoration-index-range",
        translationId: "BSB",
        bookId: "GEN",
        chapterNumber: 1,
        verses: [1],
        startIndex: 31,
        endIndex: 42,
        className: "sb-index-range-decoration",
      },
    ];

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    const decoratedPieces = Array.from(
      container.querySelectorAll(".sb-index-range-decoration")
    ) as HTMLElement[];
    expect(decoratedPieces).toHaveLength(1);
    expect(decoratedPieces[0]?.textContent).toBe("God created");

    const firstVerseDecorator = container
      .querySelectorAll(".sb-verse")[0]
      ?.querySelector(".sb-verse-decorator") as HTMLElement | null;
    expect(firstVerseDecorator).not.toBeNull();
    expect(
      firstVerseDecorator?.classList.contains("sb-index-range-decoration")
    ).toBe(false);
  });

  it("renders chapter content parts and inline markers", () => {
    const { slot, selectorState, readingState } = createFixture();

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    const heading = container.querySelector(".sb-chapter-heading");
    expect(heading?.textContent).toContain("Creation");

    const verseNumbers = Array.from(
      container.querySelectorAll(".sb-verse-number")
    ).map((element) => element.textContent?.trim());
    expect(verseNumbers).toContain("1");
    expect(verseNumbers).toContain("2");

    const footnoteIndicator = container.querySelector(
      '.sb-inline-footnote-button[aria-label="Open footnote 7"]'
    );
    expect(footnoteIndicator).not.toBeNull();

    expect(container.querySelector(".sb-line-break")).not.toBeNull();

    const verseBreaks = container.querySelectorAll(".sb-verse br");
    expect(verseBreaks.length).toBeGreaterThan(0);

    const subtitle = container.querySelector(".sb-subtitle");
    expect(subtitle?.textContent).toContain("To the choirmaster.");

    const poemLines = container.querySelectorAll(".sb-verse-line");
    expect(poemLines.length).toBe(2);
    expect(container.querySelector(".sb-verse-poetry")?.textContent).toContain(
      "Poetry A"
    );
    expect(container.querySelector(".sb-verse-poetry")?.textContent).toContain(
      "Poetry B"
    );

    const wordsOfJesus = container.querySelector(".sb-words-of-jesus");
    expect(wordsOfJesus).not.toBeNull();
    expect(wordsOfJesus?.textContent).toContain("I am the light");
  });

  it("hides chapter headings when scriptureElements.showHeadings is false", () => {
    const { slot, selectorState, readingState } = createFixture();

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
          scriptureElements={{
            showHeadings: false,
            showVerseNumbers: true,
            showFootnotes: true,
            showHighlights: true,
            showRedLettering: true,
          }}
        />,
        container
      );
    });

    expect(container.querySelector(".sb-chapter-heading")).toBeNull();
  });

  it("hides verse numbers when scriptureElements.showVerseNumbers is false", () => {
    const { slot, selectorState, readingState } = createFixture();

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
          scriptureElements={{
            showHeadings: true,
            showVerseNumbers: false,
            showFootnotes: true,
            showHighlights: true,
            showRedLettering: true,
          }}
        />,
        container
      );
    });

    expect(container.querySelector(".sb-verse-number")).toBeNull();
  });

  function createStateWithAnnotatedVerse(
    bookId: string,
    chapterNumber: number,
    verseNumber: number,
    isMobile = true
  ): SeedBibleState {
    const chapterAnnotations = signal([
      {
        id: "a1",
        bookId,
        chapterNumber,
        verseNumber,
        data: { type: "comment", html: "<p>Note</p>" },
      },
    ]);
    const state = createMobileState();
    return {
      ...state,
      app: {
        ...state.app,
        isMobile: signal(isMobile),
        isCompactReader: signal(isMobile),
      },
      friends: { friendIds: signal([]) },
      annotations: {
        getAnnotationsForChapter: vi.fn(() => chapterAnnotations),
        pendingCountForChapter: vi.fn(() => 0),
        brandingAnnotationsForChapter: vi.fn(() => []),
        activeBranding: signal(null),
        visibleAnnotationsForChapter: vi.fn(() => chapterAnnotations.value),
        runAfterLeavingAnnotationEditor: vi.fn((cb: () => void) => cb()),
      },
    } as any as SeedBibleState;
  }

  it("boxes the verse number of a verse with a covering annotation", () => {
    const { slot, selectorState, readingState } = createFixture();
    const state = createStateWithAnnotatedVerse("GEN", 1, 1);

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
          state={state}
        />,
        container
      );
    });

    const annotatedVerse = container.querySelector(
      '.sb-verse[data-verse-number="1"] .sb-verse-number'
    );
    const plainVerse = container.querySelector(
      '.sb-verse[data-verse-number="2"] .sb-verse-number'
    );
    expect(
      annotatedVerse?.classList.contains("sb-verse-number-annotated")
    ).toBe(true);
    expect(plainVerse?.classList.contains("sb-verse-number-annotated")).toBe(
      false
    );
  });

  it("clicking an annotated verse number on desktop forces the compact discover panel inline and targets its note, without selecting the verse", () => {
    const { slot, selectorState, readingState, selectVerse } = createFixture();
    readingState.discoverContentPanelInline.value = false;
    const state = createStateWithAnnotatedVerse("GEN", 1, 1, false);

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
          state={state}
        />,
        container
      );
    });

    const annotatedVerseNumber = container.querySelector(
      '.sb-verse[data-verse-number="1"] .sb-verse-number-annotated'
    ) as HTMLElement;

    act(() => {
      annotatedVerseNumber.dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });

    expect(readingState.discoverContentPanelInline.value).toBe(true);
    expect(state.discover.scrollToAnnotation.value).toEqual({
      bookId: "GEN",
      chapterNumber: 1,
      verseNumber: 1,
    });
    expect(state.discover.view.value).toBeNull();
    expect(selectVerse).not.toHaveBeenCalled();
  });

  it("clicking an annotated verse number on desktop opens Discover on its note when the compact discover panel is turned off", () => {
    const { slot, selectorState, readingState, selectVerse } = createFixture();
    readingState.discoverContentPanelInline.value = false;
    const state = createStateWithAnnotatedVerse("GEN", 1, 1, false);
    state.settings.settings.value = {
      ...state.settings.settings.value,
      discoveredContent: {
        ...state.settings.settings.value.discoveredContent,
        showContent: false,
      },
    };

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
          state={state}
        />,
        container
      );
    });

    const annotatedVerseNumber = container.querySelector(
      '.sb-verse[data-verse-number="1"] .sb-verse-number-annotated'
    ) as HTMLElement;

    act(() => {
      annotatedVerseNumber.dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });

    expect(state.discover.view.value).toBe("discover");
    expect(state.discover.scrollToAnnotation.value).toEqual({
      bookId: "GEN",
      chapterNumber: 1,
      verseNumber: 1,
    });
    expect(readingState.discoverContentPanelInline.value).toBe(false);
    expect(selectVerse).not.toHaveBeenCalled();
  });

  it("clicking an annotated verse number while the editor is dirty defers the view switch until confirmed", () => {
    const { slot, selectorState, readingState } = createFixture();
    readingState.discoverContentPanelInline.value = false;
    const state = createStateWithAnnotatedVerse("GEN", 1, 1, false);
    state.settings.settings.value = {
      ...state.settings.settings.value,
      discoveredContent: {
        ...state.settings.settings.value.discoveredContent,
        showContent: false,
      },
    };

    // Simulate a dirty editor: capture the deferred action without running it.
    let deferredAction: (() => void) | undefined;
    state.annotations.runAfterLeavingAnnotationEditor = vi.fn(
      (cb: () => void) => {
        deferredAction = cb;
      }
    );

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
          state={state}
        />,
        container
      );
    });

    const annotatedVerseNumber = container.querySelector(
      '.sb-verse[data-verse-number="1"] .sb-verse-number-annotated'
    ) as HTMLElement;

    act(() => {
      annotatedVerseNumber.dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });

    // The guard was called — confirmation is pending.
    expect(
      state.annotations.runAfterLeavingAnnotationEditor
    ).toHaveBeenCalled();
    // The view has NOT changed yet (dialog is showing).
    expect(state.discover.view.value).not.toBe("discover");
    // Simulating "Discard note" runs the deferred action and switches the view.
    act(() => deferredAction!());
    expect(state.discover.view.value).toBe("discover");
    expect(state.discover.scrollToAnnotation.value).toEqual({
      bookId: "GEN",
      chapterNumber: 1,
      verseNumber: 1,
    });
  });

  it("clicking an annotated verse number on mobile leaves the compact discover panel placement alone and selects the verse", () => {
    const { slot, selectorState, readingState, selectVerse } = createFixture();
    readingState.discoverContentPanelInline.value = false;
    const state = createStateWithAnnotatedVerse("GEN", 1, 1, true);

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
          state={state}
        />,
        container
      );
    });

    const annotatedVerseNumber = container.querySelector(
      '.sb-verse[data-verse-number="1"] .sb-verse-number-annotated'
    ) as HTMLElement;

    act(() => {
      annotatedVerseNumber.dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });

    expect(readingState.discoverContentPanelInline.value).toBe(false);
    expect(state.discover.scrollToAnnotation.value).toBeNull();
    expect(readingState.pendingAnnotationScrollVerse.value).toBe(1);
    expect(selectVerse).toHaveBeenCalledTimes(1);
  });

  it("moves the compact discover panel below the content when the placement toggle is off, and keeps it inline when on", () => {
    const { slot, selectorState, readingState } = createFixture();
    const state = createStateWithAnnotatedVerse("GEN", 1, 1, false);

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
          state={state}
        />,
        container
      );
    });

    const content = () => container.querySelector(".sb-bible-reader-content");
    expect(
      content()?.classList.contains("sb-bible-reader-content--discover-below")
    ).toBe(false);

    act(() => {
      readingState.discoverContentPanelInline.value = false;
    });

    expect(
      content()?.classList.contains("sb-bible-reader-content--discover-below")
    ).toBe(true);
  });

  /**
   * Renders a desktop reader whose tab has a discovered cross reference — the
   * minimum the compact discover panel needs to render — with the Discover
   * pane state and the settings exposed so tests can flip them.
   */
  function renderReaderWithDiscoveredContent() {
    const { selectorState, readingState } = createFixture();
    (readingState as any).discoveredCrossReferences = signal([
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
    ]);
    const slot: TabSlot = {
      id: "slot-1",
      tab: { id: "tab-1", readingState } as any,
    };
    const isDiscoverOpen = signal(false);
    const settings = signal({ discoveredContent: { showContent: true } });
    const base = createMobileState();
    const state = {
      ...base,
      app: {
        ...base.app,
        isMobile: signal(false),
        isCompactReader: signal(false),
        isDiscoverOpen,
      },
      discover: { ...base.discover, contentTypes: signal([]) },
      settings: { settings },
    } as any as SeedBibleState;

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
          state={state}
        />,
        container
      );
    });

    const panel = () =>
      container.querySelector(".sb-bible-reader-discover-panel");

    return { panel, isDiscoverOpen, settings };
  }

  it("shows the compact discover panel when the chapter has discovered content", () => {
    const { panel } = renderReaderWithDiscoveredContent();

    expect(panel()).not.toBeNull();
  });

  it("hides the compact discover panel while the Discover pane is open and brings it back when it closes", () => {
    const { panel, isDiscoverOpen } = renderReaderWithDiscoveredContent();

    act(() => {
      isDiscoverOpen.value = true;
    });
    expect(panel()).toBeNull();

    act(() => {
      isDiscoverOpen.value = false;
    });
    expect(panel()).not.toBeNull();
  });

  it("hides the compact discover panel when the showContent setting is disabled", () => {
    const { panel, settings } = renderReaderWithDiscoveredContent();

    act(() => {
      settings.value = { discoveredContent: { showContent: false } };
    });

    expect(panel()).toBeNull();
  });

  /**
   * Renders a reader for `tab-1` with a discovered cross reference (so the
   * compact discover panel shows) and a real DiscoverManager, so tests can
   * play and close an inline video the way an extension would.
   */
  function renderReaderWithInlineVideo(options: {
    compact: boolean;
    selectedTabId?: string;
    /** Tabs shown in the layout's slots; this reader is always `tab-1`. */
    tabsOnScreen?: string[];
  }) {
    const { selectorState, readingState } = createFixture();
    (readingState as any).discoveredCrossReferences = signal([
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
    ]);
    const slot: TabSlot = {
      id: "slot-1",
      tab: { id: "tab-1", readingState } as any,
    };
    const selectedTabId = signal(options.selectedTabId ?? "tab-1");
    const isCompactReader = signal(options.compact);
    const discover = createDiscoverManager({
      modals: createModalManager(),
      selectedTabId: () => selectedTabId.peek(),
      isCompactReader: () => isCompactReader.peek(),
    });
    const base = createMobileState();
    const state = {
      ...base,
      app: {
        ...base.app,
        isMobile: isCompactReader,
        isCompactReader,
        effectiveSlots: signal(
          (options.tabsOnScreen ?? ["tab-1"]).map((id) => ({
            id: `slot-${id}`,
            tab: { id },
          }))
        ),
      },
      tabs: { ...base.tabs, selectedTabId },
      discover,
    } as any as SeedBibleState;

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
          state={state}
        />,
        container
      );
    });

    const player = () => container.querySelector(".sb-inline-video");
    return {
      discover,
      player,
      selectedTabId,
      isCompactReader,
      effectiveSlots: (state.app as any).effectiveSlots,
    };
  }

  const inlineVideo = {
    id: "video-1",
    title: "Genesis Overview",
    author: "Bible Project",
    url: "https://www.youtube.com/watch?v=abc123",
  };

  /**
   * Renders `tab-1`'s reader with the given featured content, on a desktop or
   * a phone, while a Custom Branding called "Grace Church" is active. Results
   * open their media through a real DiscoverManager, as Discover's do.
   */
  function renderReaderWithFeaturedContent(options: {
    compact: boolean;
    featured?: (discover: DiscoverManager) => DiscoverContentResult[];
    brandingName?: string | null;
    isShared?: boolean;
    /** Inside a partner site's embed, or a showcase page's reader frame. */
    embed?: "minimal" | "showcase";
  }) {
    const { selectorState, readingState } = createFixture();
    // An embed always has the compact reader.
    const isCompactReader = signal(options.compact || !!options.embed);
    const discover = createDiscoverManager({
      modals: createModalManager(),
      selectedTabId: () => "tab-1",
      isCompactReader: () => isCompactReader.peek(),
    });
    const featured = signal<DiscoverContentResult[]>(
      options.featured?.(discover) ?? []
    );
    (readingState as any).featuredContent = featured;
    // A cross reference, so the compact Discover panel shows beside the text.
    (readingState as any).discoveredCrossReferences = signal([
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
    ]);
    const slot: TabSlot = {
      id: "slot-1",
      tab: { id: "tab-1", readingState } as any,
    };
    const base = createMobileState();
    const state = {
      ...base,
      app: {
        ...base.app,
        isMobile: isCompactReader,
        isCompactReader,
        isMinimalEmbed: signal(!!options.embed),
        isShowcaseEmbed: signal(options.embed === "showcase"),
        effectiveSlots: signal([{ id: "slot-tab-1", tab: { id: "tab-1" } }]),
      },
      tabs: { ...base.tabs, selectedTabId: signal("tab-1") },
      customizations: {
        activeCustomization: signal(
          options.brandingName === null
            ? null
            : { name: options.brandingName ?? "Grace Church" }
        ),
        activeLogoUrl: signal(null),
      },
      discover,
      settings: {
        settings: signal({ discoveredContent: { showContent: true } }),
      },
    } as any as SeedBibleState;

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
          state={state}
        />,
        container
      );
    });

    const section = () =>
      container.querySelector<HTMLElement>(".sb-featured-content");
    const item = (title: string) =>
      [
        ...container.querySelectorAll<HTMLButtonElement>(
          ".sb-featured-content-item"
        ),
      ].find((button) => button.textContent?.includes(title));
    return { discover, featured, section, item };
  }

  function featuredVideo(discover: DiscoverManager): DiscoverContentResult {
    const media = { url: "https://www.youtube.com/watch?v=abc123" };
    return {
      type: "content",
      featured: true,
      title: "The Good Shepherd",
      description: "Jesus, the shepherd who lays down his life.",
      author: "Pastor Sam",
      reference: { book: "GEN", chapter: 1 },
      media,
      onClick: () =>
        discover.openMedia({
          title: "The Good Shepherd",
          author: "Pastor Sam",
          media,
        }),
    };
  }

  it("puts featured content beside the scripture above the compact Discover panel on desktop, and above the heading for when there's no room beside", () => {
    const { section } = renderReaderWithFeaturedContent({
      compact: false,
      featured: (discover) => [featuredVideo(discover)],
    });

    // CSS shows one of the two, depending on whether the side column sits
    // beside the scripture (BibleReader.inline.css).
    const side = container.querySelector(
      ".sb-bible-reader-content > .sb-bible-reader-side-column > .sb-featured-content--side"
    );
    const discoverPanel = container.querySelector(
      ".sb-bible-reader-side-column > .sb-bible-reader-discover-panel"
    );
    expect(side).not.toBeNull();
    expect(discoverPanel).not.toBeNull();
    expect(
      side!.compareDocumentPosition(discoverPanel!) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(side!.textContent).toContain("The Good Shepherd");

    const top = container.querySelector(
      ".sb-bible-reader > .sb-featured-content--top"
    );
    const header = container.querySelector(".sb-bible-reader-header");
    expect(top).toBe(section());
    expect(
      top!.compareDocumentPosition(header!) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(section()!.getAttribute("aria-label")).toBe("From Grace Church");
    expect(section()!.textContent).toContain("From Grace Church");
    expect(section()!.textContent).toContain("The Good Shepherd");
    expect(section()!.textContent).toContain("Pastor Sam");
  });

  it("shows featured content above the chapter title on a phone", () => {
    const { section } = renderReaderWithFeaturedContent({
      compact: true,
      featured: (discover) => [featuredVideo(discover)],
    });

    const title = container.querySelector(
      ".sb-reader-swipe-panel-current .sb-bible-reader-mobile-content-title"
    );
    expect(title).not.toBeNull();
    expect(section()).not.toBeNull();
    expect(
      section()!.compareDocumentPosition(title!) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it("plays a featured video in the inline player beside the scripture", () => {
    const { item } = renderReaderWithFeaturedContent({
      compact: false,
      featured: (discover) => [featuredVideo(discover)],
    });

    act(() => item("The Good Shepherd")!.click());

    const player = container.querySelector(
      ".sb-bible-reader-side-column .sb-inline-video"
    );
    expect(player).not.toBeNull();
    expect(player!.textContent).toContain("The Good Shepherd");
    expect(new URL(player!.querySelector("iframe")!.src).pathname).toBe(
      "/embed/abc123"
    );
  });

  it("hides featured content while a video plays inline, and brings it back when the video closes", () => {
    for (const compact of [false, true]) {
      const { section, item, discover } = renderReaderWithFeaturedContent({
        compact,
        featured: (discover) => [featuredVideo(discover)],
      });

      act(() => item("The Good Shepherd")!.click());
      expect(container.querySelector(".sb-inline-video")).not.toBeNull();
      expect(section()).toBeNull();

      act(() => discover.closeInlineVideo());
      expect(section()).not.toBeNull();
      act(() => render(null, container));
    }
  });

  it("shows nothing above the heading when nothing is featured, and updates when the chapter's featured content arrives", () => {
    const { section, featured, discover } = renderReaderWithFeaturedContent({
      compact: false,
    });
    expect(section()).toBeNull();

    act(() => {
      featured.value = [featuredVideo(discover)];
    });
    expect(section()).not.toBeNull();
  });

  it("leaves featured content out of a partner site's embed", () => {
    const { section } = renderReaderWithFeaturedContent({
      compact: false,
      embed: "minimal",
      featured: (discover) => [featuredVideo(discover)],
    });

    expect(section()).toBeNull();
  });

  it("shows featured content in a showcase page's frame, and plays its videos there", () => {
    const { section, item } = renderReaderWithFeaturedContent({
      compact: false,
      embed: "showcase",
      featured: (discover) => [featuredVideo(discover)],
    });

    expect(section()!.textContent).toContain("From Grace Church");
    expect(section()!.textContent).toContain("The Good Shepherd");

    act(() => item("The Good Shepherd")!.click());

    const player = container.querySelector(".sb-inline-video");
    expect(player).not.toBeNull();
    expect(player!.textContent).toContain("The Good Shepherd");
  });

  it("titles featured content plainly when the branding has no name", () => {
    const { section } = renderReaderWithFeaturedContent({
      compact: false,
      brandingName: "  ",
      featured: (discover) => [featuredVideo(discover)],
    });

    expect(section()!.getAttribute("aria-label")).toBe("Featured");
  });

  it("plays an inline video beside the scripture, above the compact discover panel, until it's closed", () => {
    const { discover, player } = renderReaderWithInlineVideo({
      compact: false,
    });
    const discoverPanel = container.querySelector(
      ".sb-bible-reader-discover-panel"
    );
    expect(discoverPanel).not.toBeNull();
    expect(player()).toBeNull();

    act(() => discover.playInline(inlineVideo));

    const sideColumn = container.querySelector(
      ".sb-bible-reader-content > .sb-bible-reader-side-column"
    );
    expect(sideColumn?.contains(player())).toBe(true);
    expect(
      player()!.compareDocumentPosition(discoverPanel!) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(player()?.textContent).toContain("Genesis Overview");
    expect(player()?.textContent).toContain("Bible Project");
    const src = new URL(player()!.querySelector("iframe")!.src);
    expect(src.pathname).toBe("/embed/abc123");
    expect(src.searchParams.get("autoplay")).toBe("1");
    // The panel the reader had open stays the same element, so its filter
    // and scroll position survive the video opening.
    expect(sideColumn?.lastElementChild).toBe(discoverPanel);

    const close = player()?.querySelector(
      'button[aria-label="Close video"]'
    ) as HTMLButtonElement;
    act(() => close.click());

    expect(player()).toBeNull();
    expect(discover.inlineVideo.value).toBeNull();
    expect(container.querySelector(".sb-bible-reader-discover-panel")).toBe(
      discoverPanel
    );
  });

  it("plays a direct video file inline in a video element", () => {
    const { discover, player } = renderReaderWithInlineVideo({
      compact: false,
    });

    act(() =>
      discover.playInline({
        ...inlineVideo,
        url: "https://example.com/genesis.mp4",
      })
    );

    expect(player()?.querySelector("video")?.getAttribute("src")).toBe(
      "https://example.com/genesis.mp4"
    );
  });

  it("doesn't play the inline video in a reader whose tab isn't selected", () => {
    const { discover, player } = renderReaderWithInlineVideo({
      compact: false,
      selectedTabId: "tab-2",
    });

    act(() => discover.playInline(inlineVideo));

    expect(player()).toBeNull();
  });

  it("keeps the inline video in the side of a split view it was started from when the other side is selected", () => {
    const { discover, player, selectedTabId } = renderReaderWithInlineVideo({
      compact: false,
      tabsOnScreen: ["tab-1", "tab-2"],
    });

    act(() => discover.playInline(inlineVideo));
    const iframe = player()?.querySelector("iframe");
    expect(iframe).not.toBeNull();

    act(() => {
      selectedTabId.value = "tab-2";
    });

    expect(player()?.querySelector("iframe")).toBe(iframe);
  });

  it("doesn't take over a video started from the other side of a split view when this side is selected", () => {
    const { discover, player, selectedTabId } = renderReaderWithInlineVideo({
      compact: false,
      selectedTabId: "tab-2",
      tabsOnScreen: ["tab-1", "tab-2"],
    });

    act(() => discover.playInline(inlineVideo));
    act(() => {
      selectedTabId.value = "tab-1";
    });

    expect(player()).toBeNull();
  });

  it("keeps the inline video with the tab it started in, even once that tab leaves the screen", () => {
    const { discover, player, selectedTabId, effectiveSlots } =
      renderReaderWithInlineVideo({
        compact: false,
        selectedTabId: "tab-2",
        tabsOnScreen: ["tab-1", "tab-2"],
      });

    act(() => discover.playInline(inlineVideo));
    expect(player()).toBeNull();

    act(() => {
      effectiveSlots.value = [{ id: "slot-tab-1", tab: { id: "tab-1" } }];
      selectedTabId.value = "tab-1";
    });

    expect(player()).toBeNull();
    expect(discover.inlineVideo.value).toEqual(inlineVideo);
  });

  it("waits for a press when a paused inline video is drawn again", () => {
    const { discover, player, isCompactReader } = renderReaderWithInlineVideo({
      compact: true,
    });
    act(() => discover.playInline(inlineVideo));
    const iframe = player()!.querySelector("iframe")!;
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "https://www.youtube.com",
          source: iframe.contentWindow,
          data: JSON.stringify({
            event: "infoDelivery",
            info: { currentTime: 42.9 },
          }),
        })
      );
    });

    act(() => discover.pauseInlineVideo());
    act(() => {
      isCompactReader.value = false;
    });

    const redrawn = new URL(player()!.querySelector("iframe")!.src);
    expect(redrawn.searchParams.get("start")).toBe("42");
    expect(redrawn.searchParams.get("autoplay")).toBeNull();
  });

  function reportYouTubePosition(iframe: HTMLIFrameElement, seconds: number) {
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "https://www.youtube.com",
          source: iframe.contentWindow,
          data: JSON.stringify({
            event: "infoDelivery",
            info: { currentTime: seconds },
          }),
        })
      );
    });
  }

  it("plays a paused inline video again from where it stopped when its card is tapped again", () => {
    const { discover, player } = renderReaderWithInlineVideo({
      compact: true,
    });
    act(() => discover.playInline(inlineVideo));
    const first = player()!.querySelector("iframe")!;
    reportYouTubePosition(first, 42.9);
    act(() => discover.pauseInlineVideo());

    act(() => discover.playInline({ ...inlineVideo }));

    const replayed = player()!.querySelector("iframe")!;
    expect(replayed).not.toBe(first);
    const src = new URL(replayed.src);
    expect(src.searchParams.get("start")).toBe("42");
    expect(src.searchParams.get("autoplay")).toBe("1");
    expect(discover.inlineVideoPaused.value).toBe(false);
  });

  function sendYouTubeState(iframe: HTMLIFrameElement, state: number) {
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "https://www.youtube.com",
          source: iframe.contentWindow,
          data: JSON.stringify({ event: "onStateChange", info: state }),
        })
      );
    });
  }

  it("plays the video again when its card is tapped after the reader paused it with the player's own button", () => {
    const { discover, player } = renderReaderWithInlineVideo({
      compact: false,
    });
    act(() => discover.playInline(inlineVideo));
    const first = player()!.querySelector("iframe")!;
    sendYouTubeState(first, 1);
    reportYouTubePosition(first, 30.2);
    sendYouTubeState(first, 2);

    act(() => discover.playInline({ ...inlineVideo }));

    const replayed = player()!.querySelector("iframe")!;
    expect(replayed).not.toBe(first);
    const src = new URL(replayed.src);
    expect(src.searchParams.get("start")).toBe("30");
    expect(src.searchParams.get("autoplay")).toBe("1");
  });

  it("doesn't start a video the reader paused with the player's own button when the player is drawn again", () => {
    const { discover, player, isCompactReader } = renderReaderWithInlineVideo({
      compact: false,
    });
    act(() => discover.playInline(inlineVideo));
    const iframe = player()!.querySelector("iframe")!;
    sendYouTubeState(iframe, 1);
    sendYouTubeState(iframe, 2);

    act(() => {
      isCompactReader.value = true;
    });

    const redrawn = new URL(player()!.querySelector("iframe")!.src);
    expect(redrawn.searchParams.get("autoplay")).toBeNull();
  });

  it("leaves a playing inline video alone when its card is tapped again", () => {
    const { discover, player } = renderReaderWithInlineVideo({
      compact: true,
    });
    act(() => discover.playInline(inlineVideo));
    const first = player()!.querySelector("iframe")!;

    act(() => discover.playInline({ ...inlineVideo }));

    expect(player()!.querySelector("iframe")).toBe(first);
  });

  it("sends the pause again on each later pause, even when the video never said it started playing again", () => {
    // A site that never answers the page leaves the video marked paused after
    // the reader presses its own play button; later pauses must still reach it.
    const { discover, player } = renderReaderWithInlineVideo({
      compact: true,
    });
    act(() => discover.playInline(inlineVideo));
    const iframe = player()!.querySelector("iframe")!;
    const post = vi.spyOn(iframe.contentWindow!, "postMessage");
    const pausesSent = () =>
      post.mock.calls.filter(([message]) =>
        String(message).includes('"pauseVideo"')
      ).length;

    act(() => discover.pauseInlineVideo());
    act(() => discover.pauseInlineVideo());

    expect(pausesSent()).toBe(2);
  });

  it("carries on from the same moment when turning the phone switches the reader's layout", () => {
    const { discover, player, isCompactReader } = renderReaderWithInlineVideo({
      compact: true,
    });
    act(() => discover.playInline(inlineVideo));
    const iframe = player()!.querySelector("iframe")!;

    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "https://www.youtube.com",
          source: iframe.contentWindow,
          data: JSON.stringify({
            event: "infoDelivery",
            info: { currentTime: 61.4 },
          }),
        })
      );
    });
    act(() => {
      isCompactReader.value = false;
    });

    const resumed = new URL(player()!.querySelector("iframe")!.src);
    expect(resumed.searchParams.get("start")).toBe("61");
    expect(resumed.searchParams.get("autoplay")).toBe("1");
  });

  it("starts the video over when it's closed and played again", () => {
    const { discover, player } = renderReaderWithInlineVideo({
      compact: false,
    });
    act(() => discover.playInline(inlineVideo));
    const iframe = player()!.querySelector("iframe")!;
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "https://www.youtube.com",
          source: iframe.contentWindow,
          data: JSON.stringify({
            event: "infoDelivery",
            info: { currentTime: 30 },
          }),
        })
      );
    });

    act(() => discover.closeInlineVideo());
    act(() => discover.playInline({ ...inlineVideo }));

    const src = new URL(player()!.querySelector("iframe")!.src);
    expect(src.searchParams.get("start")).toBeNull();
  });

  it("puts the inline video above the chapter on a phone without remounting the swipe viewport", () => {
    const { discover, player } = renderReaderWithInlineVideo({
      compact: true,
    });
    const viewport = container.querySelector(".sb-reader-swipe-viewport");
    expect(viewport).not.toBeNull();

    act(() => discover.playInline(inlineVideo));

    const body = container.querySelector(".sb-reader-mobile-body");
    expect(body?.firstElementChild?.contains(player())).toBe(true);
    expect(viewport?.contains(player())).toBe(false);
    expect(container.querySelector(".sb-reader-swipe-viewport")).toBe(viewport);
  });

  it("clicking the mobile header notes button opens the full Discover pane on the earliest annotated verse, even with the compact discover panel turned on", () => {
    const { slot, selectorState, readingState } = createFixture();
    const state = createStateWithAnnotatedVerse("GEN", 1, 3, true);

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
          state={state}
        />,
        container
      );
    });

    const notesButton = container.querySelector(
      ".sb-bible-reader-mobile-header-notes"
    ) as HTMLElement;
    expect(notesButton).not.toBeNull();

    act(() => {
      notesButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(state.settings.settings.value.discoveredContent.showContent).toBe(
      true
    );
    expect(state.discover.view.value).toBe("discover");
    expect(state.discover.scrollToAnnotation.value).toEqual({
      bookId: "GEN",
      chapterNumber: 1,
      verseNumber: 3,
    });
  });

  it("clicking the mobile header notes button opens the full Discover pane on the earliest annotated verse when the compact discover panel is turned off", () => {
    const { slot, selectorState, readingState } = createFixture();
    const state = createStateWithAnnotatedVerse("GEN", 1, 3, true);
    state.settings.settings.value = {
      ...state.settings.settings.value,
      discoveredContent: {
        ...state.settings.settings.value.discoveredContent,
        showContent: false,
      },
    };

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
          state={state}
        />,
        container
      );
    });

    const notesButton = container.querySelector(
      ".sb-bible-reader-mobile-header-notes"
    ) as HTMLElement;
    expect(notesButton).not.toBeNull();

    act(() => {
      notesButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(state.discover.view.value).toBe("discover");
    expect(state.discover.scrollToAnnotation.value).toEqual({
      bookId: "GEN",
      chapterNumber: 1,
      verseNumber: 3,
    });
  });

  it("offers the mobile header notes button for a friend's note when the user has none, and jumps to it", async () => {
    const { slot, selectorState, readingState } = createFixture();
    const mockState = createStateWithAnnotatedVerse("GEN", 1, 3, true);
    const discover = createDiscoverManager({ modals: createModalManager() });

    // The real managers, so the friend's note is loaded from the server the
    // way the app loads it.
    const { login, friends, annotations } = await createRealFriendContent({
      friendIds: ["friend-1"],
      notes: {
        "friend-1": [
          {
            id: "friend-note",
            bookId: "GEN",
            chapterNumber: 1,
            verseNumber: 3,
            data: {
              type: "comment",
              html: "<p>Note</p>",
              userId: "friend-1",
            },
          } as Annotation,
        ],
      },
      discover,
    });

    const state = {
      ...mockState,
      discover,
      login,
      friends,
      annotations,
    } as unknown as SeedBibleState;

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
          state={state}
        />,
        container
      );
    });

    // Renders wait for `act` here (see `setupRerender`), so each check
    // flushes the render the loaded note asked for.
    const notesButton = await vi.waitFor(async () => {
      await act(async () => {});
      const button = container.querySelector(
        ".sb-bible-reader-mobile-header-notes"
      );
      expect(button).not.toBeNull();
      return button as HTMLElement;
    });

    act(() => {
      notesButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(discover.scrollToAnnotation.value).toEqual({
      bookId: "GEN",
      chapterNumber: 1,
      verseNumber: 3,
    });
  });

  it("falls back to opening the full Discover pane when no annotation targets a specific verse", () => {
    const { slot, selectorState, readingState } = createFixture();
    const state = createStateWithAnnotatedVerse("GEN", 1, 3, true);
    // Whole-chapter annotation: no verseNumber, so there's nothing for the
    // compact panel to scroll to.
    (state.annotations.getAnnotationsForChapter as any) = vi.fn(() =>
      signal([
        {
          id: "a1",
          bookId: "GEN",
          chapterNumber: 1,
          data: { type: "comment", html: "<p>Note</p>" },
        },
      ])
    );

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
          state={state}
        />,
        container
      );
    });

    const notesButton = container.querySelector(
      ".sb-bible-reader-mobile-header-notes"
    ) as HTMLElement;
    expect(notesButton).not.toBeNull();

    act(() => {
      notesButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(state.discover.scrollToAnnotation.value).toBeNull();
    expect(state.app.openDiscover).toHaveBeenCalledTimes(1);
  });

  // #1691, #2402: notes are flagged in a gutter beside the text. jsdom does no
  // layout, so the line boxes the markers are placed against are stubbed here.
  describe("note gutter", () => {
    const LINE_HEIGHT = 24;
    let undoStubs: Array<() => void> = [];

    afterEach(() => {
      for (const undo of undoStubs) undo();
      undoStubs = [];
    });

    const rectAt = (top: number, height = LINE_HEIGHT) =>
      ({
        top,
        bottom: top + height,
        left: 0,
        right: 100,
        width: 100,
        height,
        x: 0,
        y: top,
        toJSON() {},
      }) as DOMRect;

    /**
     * jsdom does no layout, so the line boxes the markers are placed against
     * are stubbed: `lines` gives the top of every visual line of a verse, in
     * order. Poetry lines are block-level in the real stylesheet, and that is
     * what makes a poetry verse's own rect one tall box covering the whole
     * verse rather than a box per line — so the block display and both shapes
     * of rect are reproduced here, or the markers would measure nothing like
     * they do in a browser.
     */
    function stubLineBoxes(lines: Record<number, number[]>) {
      const style = document.createElement("style");
      style.textContent =
        ".sb-verse-poetry, .sb-verse-line { display: block; }";
      document.head.appendChild(style);
      undoStubs.push(() => style.remove());

      const elementOf = (node: Node | null) =>
        (node?.nodeType === 1
          ? (node as Element)
          : (node?.parentElement ?? null)) as HTMLElement | null;
      const verseOf = (node: Node | null) =>
        elementOf(node)?.closest<HTMLElement>("[data-verse-number]") ?? null;
      const topsOf = (verse: HTMLElement | null) =>
        lines[Number(verse?.dataset.verseNumber ?? NaN)];

      // A range over inline content reports one rect per visual line — for a
      // poetry verse that means one rect per poetry line element.
      const rangeProto = Range.prototype as unknown as {
        getClientRects?: (this: Range) => DOMRectList;
      };
      // jsdom has no Range.getClientRects at all, so there is usually
      // nothing to put back.
      const previousRangeRects = rangeProto.getClientRects;
      rangeProto.getClientRects = function (this: Range) {
        const verse = verseOf(this.startContainer);
        const tops = topsOf(verse);
        if (!verse || !tops) return [] as unknown as DOMRectList;
        const lineEl = elementOf(this.startContainer)?.closest(
          ".sb-verse-line"
        );
        if (!lineEl)
          return tops.map((top) => rectAt(top)) as unknown as DOMRectList;
        const index = Array.from(
          verse.querySelectorAll(".sb-verse-line")
        ).indexOf(lineEl);
        const top = tops[index];
        return (top === undefined
          ? []
          : [rectAt(top)]) as unknown as DOMRectList;
      };
      undoStubs.push(() => {
        if (previousRangeRects) rangeProto.getClientRects = previousRangeRects;
        else delete rangeProto.getClientRects;
      });

      // The verse element's own rects: one per line for prose, but a single
      // full-height column box for poetry, whose lines are blocks.
      const elementRects = vi
        .spyOn(Element.prototype, "getClientRects")
        .mockImplementation(function (this: Element) {
          const tops = topsOf(this as HTMLElement);
          if (!tops || !(this as HTMLElement).dataset?.verseNumber) {
            return [] as unknown as DOMRectList;
          }
          if (!this.classList.contains("sb-verse-poetry")) {
            return tops.map((top) => rectAt(top)) as unknown as DOMRectList;
          }
          const first = tops[0]!;
          const last = tops[tops.length - 1]! + LINE_HEIGHT;
          return [rectAt(first, last - first)] as unknown as DOMRectList;
        });
      undoStubs.push(() => elementRects.mockRestore());
    }

    /** A state whose chapter carries the given annotations. */
    function annotatedState(
      annotations: Array<Record<string, unknown>>,
      isMobile = true
    ): SeedBibleState {
      const chapterAnnotations = signal(annotations);
      const state = createMobileState();
      return {
        ...state,
        app: {
          ...state.app,
          isMobile: signal(isMobile),
          isCompactReader: signal(isMobile),
        },
        friends: { friendIds: signal([]) },
        annotations: {
          getAnnotationsForChapter: vi.fn(() => chapterAnnotations),
          pendingCountForChapter: vi.fn(() => 0),
          brandingAnnotationsForChapter: vi.fn(() => []),
          activeBranding: signal(null),
          visibleAnnotationsForChapter: vi.fn(() => chapterAnnotations.value),
          runAfterLeavingAnnotationEditor: vi.fn((cb: () => void) => cb()),
        },
      } as any as SeedBibleState;
    }

    const NUMBERS_HIDDEN = {
      showHeadings: true,
      showVerseNumbers: false,
      showFootnotes: true,
      showHighlights: true,
      showRedLettering: true,
    };

    function renderReader(
      state: SeedBibleState,
      fixture: ReaderFixture,
      props: Partial<ComponentProps<typeof BibleReader>> = {}
    ) {
      act(() => {
        render(
          <BibleReader
            currentSlot={fixture.slot}
            selectorState={fixture.selectorState}
            readingState={fixture.readingState}
            state={state}
            {...props}
          />,
          container
        );
      });
    }

    const note = (extra: Record<string, unknown> = {}) => ({
      id: "a1",
      bookId: "GEN",
      chapterNumber: 1,
      verseNumber: 1,
      data: { type: "comment", html: "<p>Note</p>" },
      ...extra,
    });

    it("marks an annotated verse in the gutter, level with its first line", () => {
      stubLineBoxes({ 1: [40] });
      const fixture = createFixture();
      renderReader(annotatedState([note()]), fixture);

      const markers = container.querySelectorAll(".sb-note-gutter-marker");
      expect(markers).toHaveLength(1);
      expect((markers[0] as HTMLElement).style.top).toBe("40px");
      expect(markers[0]?.textContent).toBe("sticky_note_2");
    });

    it("marks a verse that only a friend has a note on", async () => {
      stubLineBoxes({ 1: [40] });
      const fixture = createFixture();

      const discover = createDiscoverManager({ modals: createModalManager() });
      const mockState = {
        ...annotatedState([]),
        discover,
      };

      const { login, friends, annotations } = await createRealFriendContent({
        friendIds: ["friend-1"],
        notes: {
          "friend-1": [
            note({
              id: "friend-note",
              data: {
                type: "comment",
                html: "<p>Note</p>",
                userId: "friend-1",
              },
            }) as Annotation,
          ],
        },
        discover,
      });

      renderReader(
        {
          ...mockState,
          login,
          friends,
          annotations,
        } as unknown as SeedBibleState,
        fixture
      );

      await vi.waitFor(async () => {
        await act(async () => {});
        expect(
          container.querySelectorAll(".sb-note-gutter-marker")
        ).toHaveLength(1);
      });

      const markers = container.querySelectorAll(".sb-note-gutter-marker");
      expect((markers[0] as HTMLElement).style.top).toBe("40px");
    });

    // A verse of poetry is a block of its own lines, so its element rect is
    // the whole verse: measuring that put the marker halfway down verses like
    // Genesis 1:27 instead of beside the verse number.
    it("marks a poetry verse level with its first line, not its middle", () => {
      stubLineBoxes({ 2: [40, 64, 88] });
      const fixture = createFixture();
      renderReader(annotatedState([note({ verseNumber: 2 })]), fixture);

      const marker = container.querySelector(
        ".sb-note-gutter-marker"
      ) as HTMLElement;
      expect(marker).not.toBeNull();
      expect(marker.style.top).toBe("40px");
      expect(marker.style.height).toBe("24px");
    });
    it("marks only the first verse of a note that spans several", () => {
      stubLineBoxes({ 1: [40], 2: [70, 94] });
      const fixture = createFixture();
      renderReader(annotatedState([note({ endVerseNumber: 2 })]), fixture);

      const markers = container.querySelectorAll(".sb-note-gutter-marker");
      expect(markers).toHaveLength(1);
      expect((markers[0] as HTMLElement).style.top).toBe("40px");
    });

    // A compare step shows part of a chapter, so a note can start above it.
    it("marks the first verse shown of a note that starts before the passage", () => {
      stubLineBoxes({ 2: [70] });
      const fixture = createFixture();
      fixture.chapterData.value = passageChapter(fixture.chapterData.value!, {
        bookId: "GEN",
        chapter: 1,
        verse: 2,
      });
      const state = annotatedState([note({ endVerseNumber: 2 })], false);
      renderReader(state, fixture);

      const markers = container.querySelectorAll<HTMLButtonElement>(
        ".sb-note-gutter-marker"
      );
      expect(markers).toHaveLength(1);
      expect(markers[0]?.style.top).toBe("70px");

      act(() => markers[0]!.click());
      expect(state.discover.scrollToAnnotation.value).toMatchObject({
        verseNumber: 2,
      });
    });

    it("doesn't mark a note on verses outside the passage", () => {
      stubLineBoxes({ 2: [70] });
      const fixture = createFixture();
      fixture.chapterData.value = passageChapter(fixture.chapterData.value!, {
        bookId: "GEN",
        chapter: 1,
        verse: 2,
      });
      renderReader(annotatedState([note()], false), fixture);

      expect(container.querySelector(".sb-note-gutter-marker")).toBeNull();
    });

    // A dimmed chapter is the one just left, so its notes can't be opened.
    it("takes clicks on a marker only while its chapter isn't dimmed", () => {
      const style = document.createElement("style");
      style.textContent = readFileSync(
        resolve(
          __dirname,
          "../../../../packages/seed-bible/seed-bible/components/BibleReader/BibleReader.inline.css"
        ),
        "utf8"
      );
      document.head.appendChild(style);
      undoStubs.push(() => style.remove());
      stubLineBoxes({ 1: [40] });
      const fixture = createFixture();
      renderReader(annotatedState([note()], false), fixture);
      const pointerEvents = () =>
        getComputedStyle(container.querySelector(".sb-note-gutter-marker")!)
          .pointerEvents;

      expect(pointerEvents()).toBe("auto");
      act(() => {
        fixture.contentStale.value = true;
      });
      expect(pointerEvents()).toBe("none");
    });

    it("shows one marker when a verse carries several notes", () => {
      stubLineBoxes({ 1: [40] });
      const fixture = createFixture();
      renderReader(annotatedState([note(), note({ id: "a2" })]), fixture);

      expect(container.querySelectorAll(".sb-note-gutter-marker")).toHaveLength(
        1
      );
    });

    // The gutter's indent narrows the text, so a gutter that only opened on
    // annotated chapters reflowed the page on every flip to a bare one.
    it("keeps the gutter open in a chapter with no notes", () => {
      stubLineBoxes({ 1: [40] });
      const fixture = createFixture();
      renderReader(annotatedState([]), fixture);

      expect(container.querySelector(".sb-note-gutter")).not.toBeNull();
      expect(container.querySelector(".sb-note-gutter-marker")).toBeNull();
    });

    // The previous and next chapters sit either side of the current one in
    // the swipe track. Narrower or wider than it, their text would reflow the
    // moment a swipe lands and the preview is swapped for the real chapter.
    it("indents every chapter in the swipe track alike", () => {
      stubLineBoxes({ 1: [40] });
      const fixture = createFixture();
      renderReader(annotatedState([]), fixture);

      const panels = container.querySelectorAll(".sb-chapter-content");
      expect(panels).toHaveLength(3);
      for (const panel of panels) {
        expect(panel.classList).toContain("sb-chapter-content-note-gutter");
      }
    });

    it("indents the loading placeholder like the chapter it stands in for", () => {
      const fixture = createFixture();
      fixture.chapterData.value = null;
      renderReader(annotatedState([]), fixture);

      const skeleton = container.querySelector(".sb-chapter-skeleton");
      expect(skeleton).not.toBeNull();
      expect(skeleton?.classList).toContain("sb-chapter-content-note-gutter");
    });

    // On desktop the markers hang in the margin outside the text, so unlike on
    // mobile the text isn't indented to make room for them.
    it("marks an annotated verse on desktop without indenting the text", () => {
      stubLineBoxes({ 1: [40], 2: [70] });
      const fixture = createFixture();
      renderReader(annotatedState([note({ verseNumber: 2 })], false), fixture);

      const markers = container.querySelectorAll<HTMLElement>(
        ".sb-note-gutter-marker"
      );
      expect(markers).toHaveLength(1);
      expect(markers[0]?.style.top).toBe("70px");
      expect(markers[0]?.getAttribute("aria-label")).toBe("Notes for verse 2");
      expect(
        container.querySelector(".sb-chapter-content-note-gutter")
      ).toBeNull();
    });

    it("opens the note in Discover on desktop, leaving the verse unselected", () => {
      stubLineBoxes({ 1: [40] });
      const fixture = createFixture();
      fixture.readingState.discoverContentPanelInline.value = false;
      const state = annotatedState([note()], false);
      renderReader(state, fixture);

      act(() => {
        container
          .querySelector<HTMLButtonElement>(".sb-note-gutter-marker")!
          .click();
      });

      expect(fixture.readingState.discoverContentPanelInline.value).toBe(true);
      expect(state.discover.scrollToAnnotation.value).toEqual({
        bookId: "GEN",
        chapterNumber: 1,
        verseNumber: 1,
      });
      expect(fixture.selectVerse).not.toHaveBeenCalled();
    });

    // Short verses often start on the same line of a wide desktop column, or on
    // lines closer together than two icons are tall.
    it.each([
      ["on one line", { 1: [40], 2: [40, 64] }],
      ["on lines close together", { 1: [40], 2: [50, 74] }],
    ])("keeps the markers of two verses %s from overlapping", (_, lines) => {
      stubLineBoxes(lines);
      const fixture = createFixture();
      renderReader(
        annotatedState([note(), note({ id: "a2", verseNumber: 2 })], false),
        fixture
      );

      const [first, second] = Array.from(
        container.querySelectorAll<HTMLElement>(".sb-note-gutter-marker")
      ).map((marker) => {
        const top = parseFloat(marker.style.top);
        const height = parseFloat(marker.style.height);
        return { top, height, bottom: top + height };
      });
      // At least as tall as the 18px icon, so neither icon spills out.
      expect(first!.height).toBeGreaterThanOrEqual(18);
      expect(second!.height).toBeGreaterThanOrEqual(18);
      expect(second!.top).toBeGreaterThanOrEqual(first!.bottom);
    });

    it("comes after the scripture for a screen reader", () => {
      stubLineBoxes({ 1: [40] });
      const fixture = createFixture();
      renderReader(annotatedState([note()], false), fixture);

      const verses = container.querySelectorAll(".sb-verse");
      const marker = container.querySelector(".sb-note-gutter-marker")!;
      expect(
        verses[verses.length - 1]!.compareDocumentPosition(marker) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
    });

    it.each([
      ["mobile", true],
      ["desktop", false],
    ])(
      "is the only sign of a note on %s when verse numbers are hidden",
      (_layout, isMobile) => {
        stubLineBoxes({ 1: [40] });
        const fixture = createFixture();
        renderReader(annotatedState([note()], isMobile), fixture, {
          scriptureElements: NUMBERS_HIDDEN,
        });

        expect(
          container.querySelectorAll(".sb-note-gutter-marker")
        ).toHaveLength(1);
        expect(container.querySelector(".sb-verse-number")).toBeNull();
        expect(
          container.querySelector('.sb-verse[data-verse-number="1"]')
            ?.textContent
        ).not.toContain("sticky_note_2");
      }
    );

    describe("from the keyboard", () => {
      const pressOnFocused = (key: string, init: KeyboardEventInit = {}) =>
        act(() => {
          document.activeElement!.dispatchEvent(
            new KeyboardEvent("keydown", {
              key,
              bubbles: true,
              cancelable: true,
              ...init,
            })
          );
        });
      const verse = (verseNumber: number) =>
        container.querySelector<HTMLElement>(
          `.sb-verse[data-verse-number="${verseNumber}"]`
        )!;
      const marker = () =>
        container.querySelector<HTMLElement>(".sb-note-gutter-marker")!;

      // Clicking a marker focuses it, though with verse numbers shown the arrow
      // keys stop on the number rather than on the marker.
      it("carries on from the marker's own verse after a click", () => {
        stubLineBoxes({ 1: [40], 2: [70] });
        const fixture = createFixture();
        renderReader(
          annotatedState([note({ verseNumber: 2 })], false),
          fixture
        );

        act(() => marker().focus());
        pressOnFocused("ArrowUp");
        expect(document.activeElement).toBe(verse(2));

        // Verse 2 is the last thing in the chapter, so there's nowhere to go.
        act(() => marker().focus());
        pressOnFocused("ArrowDown");
        expect(document.activeElement).toBe(marker());
      });

      it("moves down from a clicked marker to what follows its verse number", () => {
        stubLineBoxes({ 1: [40], 2: [70] });
        const fixture = createFixture();
        renderReader(annotatedState([note()], false), fixture);

        act(() => marker().focus());
        pressOnFocused("ArrowDown");
        expect(document.activeElement).toBe(
          container.querySelector(".sb-inline-footnote-button")
        );
      });

      it("makes the marker's verse the Tab stop, and leaves backwards from it", () => {
        stubLineBoxes({ 1: [40], 2: [70] });
        const fixture = createFixture();
        renderReader(
          annotatedState([note({ verseNumber: 2 })], false),
          fixture
        );

        act(() => marker().focus());
        expect(verse(2).tabIndex).toBe(0);
        expect(verse(1).tabIndex).toBe(-1);

        // The browser's own Shift+Tab goes on from the verse.
        pressOnFocused("Tab", { shiftKey: true });
        expect(document.activeElement).toBe(verse(2));
      });

      // The app's own "Up opens search" shortcut listens on the window.
      it.each(["ArrowUp", "ArrowDown"])(
        "Shift+%s on a marker doesn't open search",
        (key) => {
          stubLineBoxes({ 1: [40], 2: [70] });
          const fixture = createFixture();
          const state = annotatedState([note({ verseNumber: 2 })], false);
          const openSearch = vi.fn();
          renderMobileReader(
            fixture,
            {
              ...state,
              sidebar: {
                ...state.sidebar,
                openSearch,
                isSettingsOpen: signal(false),
              },
              selector: { isOpen: signal(false) },
              modals: { ...state.modals, modals: signal([]) },
              tabsLayout: { selectedSlotId: signal(fixture.slot.id) },
            } as unknown as SeedBibleState,
            container
          );

          act(() => marker().focus());
          pressOnFocused(key, { shiftKey: true });
          expect(openSearch).not.toHaveBeenCalled();

          // The shortcut is listening: away from the chapter it does open.
          act(() => marker().blur());
          pressOnFocused("ArrowUp", { shiftKey: true });
          expect(openSearch).toHaveBeenCalledTimes(1);
        }
      );

      it("adds no Tab stop of its own", () => {
        stubLineBoxes({ 1: [40] });
        const fixture = createFixture();
        renderReader(annotatedState([note()], false), fixture);

        expect(marker().tabIndex).toBe(-1);
      });

      it("reaches the marker from its verse with the arrow keys when verse numbers are hidden", () => {
        stubLineBoxes({ 1: [40], 2: [70] });
        const fixture = createFixture();
        renderReader(
          annotatedState([note({ verseNumber: 2 })], false),
          fixture,
          { scriptureElements: NUMBERS_HIDDEN }
        );

        act(() => verse(2).focus());
        pressOnFocused("ArrowDown");
        expect(document.activeElement).toBe(marker());

        pressOnFocused("ArrowUp");
        expect(document.activeElement).toBe(verse(2));
      });

      it("stops on the boxed verse number but not on its marker as well", () => {
        stubLineBoxes({ 1: [40], 2: [70] });
        const fixture = createFixture();
        renderReader(annotatedState([note()], false), fixture);

        act(() => verse(1).focus());
        const visited: Element[] = [];
        while (document.activeElement !== verse(2) && visited.length < 10) {
          pressOnFocused("ArrowDown");
          visited.push(document.activeElement!);
        }
        expect(visited).toContain(
          container.querySelector(".sb-verse-number-annotated")
        );
        expect(visited).not.toContain(marker());
        expect(visited.at(-1)).toBe(verse(2));
      });
    });

    // The note gutter on the end edge and the presence gutter on the start
    // edge share one indent rule, which needs both classes on the content box.
    it("opens beside the presence gutter in a shared session", () => {
      stubLineBoxes({ 1: [40] });
      const fixture = createFixture();
      act(() => {
        render(
          <BibleReader
            currentSlot={fixture.slot}
            selectorState={fixture.selectorState}
            readingState={fixture.readingState}
            state={annotatedState([note()])}
            sharedSession={
              {
                connectedUsers: signal([]),
                participantPositions: signal(new Map()),
                options: signal({ hostUserId: null, allowedNavigators: [] }),
              } as any
            }
          />,
          container
        );
      });

      // The swipe track also renders the neighbouring chapters, which are
      // never in the session, so find the one on screen by its presence class.
      const content = container.querySelector(".sb-chapter-content-presence");
      expect(
        content?.classList.contains("sb-chapter-content-note-gutter")
      ).toBe(true);
      expect(container.querySelector(".sb-presence-gutter")).not.toBeNull();
      expect(container.querySelectorAll(".sb-note-gutter-marker")).toHaveLength(
        1
      );
    });

    it("selects the verse and asks the toolbar to scroll to the note", () => {
      stubLineBoxes({ 1: [40] });
      const fixture = createFixture();
      renderReader(annotatedState([note()]), fixture);

      act(() => {
        (
          container.querySelector(".sb-note-gutter-marker") as HTMLButtonElement
        ).click();
      });

      expect(fixture.selectVerse).toHaveBeenCalledTimes(1);
      expect(fixture.selectVerse.mock.calls[0]?.[0]).toMatchObject({
        bookId: "GEN",
        chapterNumber: 1,
      });
      expect(fixture.readingState.pendingAnnotationScrollVerse.value).toBe(1);
    });
  });
  describe("verse selection effects", () => {
    it("hides the current user's own flare", () => {
      const fixture = createFixture();
      const { session } = createVerseFlareSession({
        userId: "me",
        connectionId: "connection-me",
      });

      renderWithFlare(fixture, session, [
        flare("selected-verse-flare-connection-me"),
      ]);

      const verseNumber = container.querySelector(".sb-verse-number");

      expect(verseNumber?.classList.contains("sb-verse-number-flare")).toBe(
        false
      );
      expect(
        (verseNumber as HTMLElement | null)?.style.getPropertyValue(
          "--sb-selection-flare-color"
        )
      ).toBe("");
    });

    it("shows another user's flare color when effects are enabled", () => {
      const fixture = createFixture();
      const { session } = createVerseFlareSession({
        userId: "me",
        connectionId: "connection-me",
        visibility: "everyone",
        ownerByDecoration: {
          "selected-verse-flare-peer": "connection-peer",
        },
      });

      renderWithFlare(fixture, session, [
        flare("selected-verse-flare-peer", "#ff0000"),
      ]);

      const verseNumber = container.querySelector(
        ".sb-verse-number"
      ) as HTMLElement | null;

      expect(verseNumber).not.toBeNull();
      expect(verseNumber?.classList.contains("sb-verse-number-flare")).toBe(
        true
      );
      expect(
        verseNumber?.style.getPropertyValue("--sb-selection-flare-color")
      ).toBe("#ff0000");
    });
    it("marks another user's flare as ending once they deselect the verse", () => {
      const fixture = createFixture();
      const { session } = createVerseFlareSession({
        visibility: "everyone",
        ownerByDecoration: {
          "selected-verse-flare-peer": "connection-peer",
        },
      });

      renderWithFlare(fixture, session, [
        {
          ...flare("selected-verse-flare-peer", "#ff0000"),
          className: "sb-verse-number-flare sb-verse-number-flare-ending",
        },
      ]);

      const verseNumber = container.querySelector(".sb-verse-number");

      expect(verseNumber?.classList.contains("sb-verse-number-flare")).toBe(
        true
      );
      expect(
        verseNumber?.classList.contains("sb-verse-number-flare-ending")
      ).toBe(true);
    });

    it("does not show an incoming flare when effects are disabled", () => {
      const fixture = createFixture();
      const { session } = createVerseFlareSession({
        visibility: "everyone",
        ownerByDecoration: {
          "selected-verse-flare-peer": "connection-peer",
        },
      });

      renderWithFlare(
        fixture,
        session,
        [flare("selected-verse-flare-peer", "#ff0000")],
        "disabled"
      );

      const verseNumber = container.querySelector(".sb-verse-number");

      expect(verseNumber).not.toBeNull();
      expect(verseNumber?.classList.contains("sb-verse-number-flare")).toBe(
        false
      );
    });
  });

  describe("verse selection effects with reduced motion", () => {
    afterEach(() => {
      setReducedMotion(false);
      vi.restoreAllMocks();
    });

    it('hides incoming flares when preference is "default" and reduced motion is enabled', () => {
      setReducedMotion(true);

      const fixture = createFixture();
      const { session } = createVerseFlareSession({
        visibility: "everyone",
        ownerByDecoration: {
          "selected-verse-flare-peer": "connection-peer",
        },
      });

      renderWithFlare(
        fixture,
        session,
        [flare("selected-verse-flare-peer", "#ff0000")],
        "default"
      );

      const verseNumber = container.querySelector(".sb-verse-number");

      expect(verseNumber).not.toBeNull();
      expect(verseNumber?.classList.contains("sb-verse-number-flare")).toBe(
        false
      );
    });

    it('shows incoming flares when preference is "enabled", even with reduced motion', () => {
      setReducedMotion(true);

      const fixture = createFixture();
      const { session } = createVerseFlareSession({
        visibility: "everyone",
        ownerByDecoration: {
          "selected-verse-flare-peer": "connection-peer",
        },
      });

      renderWithFlare(
        fixture,
        session,
        [flare("selected-verse-flare-peer", "#ff0000")],
        "enabled"
      );

      const verseNumber = container.querySelector(".sb-verse-number");

      expect(verseNumber).not.toBeNull();
      expect(verseNumber?.classList.contains("sb-verse-number-flare")).toBe(
        true
      );
      expect(
        (verseNumber as HTMLElement).style.getPropertyValue(
          "--sb-selection-flare-color"
        )
      ).toBe("#ff0000");
    });
  });

  describe("broadcasting verse selection effects", () => {
    function clickFirstVerse(
      fixture: ReturnType<typeof createFixture>,
      session: ReturnType<typeof createVerseFlareSession>["session"]
    ) {
      act(() => {
        render(
          <BibleReader
            currentSlot={fixture.slot}
            selectorState={fixture.selectorState}
            readingState={fixture.readingState}
            sharedSession={session as any}
          />,
          container
        );
      });

      const verse = container.querySelector(
        '.sb-verse[data-verse-number="1"]'
      ) as HTMLElement | null;

      expect(verse).not.toBeNull();

      act(() => {
        verse?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
    }

    it('does not broadcast a guest selection in "hosts-only" mode', () => {
      const fixture = createFixture();
      const { session, decorateVerses } = createVerseFlareSession({
        userId: "guest",
        connectionId: "connection-guest",
        hostUserId: "host",
        visibility: "hosts-only",
      });

      clickFirstVerse(fixture, session);

      expect(decorateVerses).not.toHaveBeenCalled();
    });

    it('broadcasts a host selection in "hosts-only" mode', () => {
      const fixture = createFixture();
      const { session, decorateVerses } = createVerseFlareSession({
        userId: "host",
        connectionId: "connection-host",
        hostUserId: "host",
        visibility: "hosts-only",
      });

      clickFirstVerse(fixture, session);

      expect(decorateVerses).toHaveBeenCalledWith(
        "GEN",
        1,
        [1],
        expect.objectContaining({
          className: "sb-verse-number-flare",
          removeAfterMs: 8000,
          style: {
            "--sb-selection-flare-color": "#123456",
          },
        }),
        expect.stringMatching(/^selected-verse-flare-connection-host-\d+$/)
      );
    });

    it('broadcasts a co-host selection in "hosts-only" mode', () => {
      const fixture = createFixture();
      const { session, decorateVerses } = createVerseFlareSession({
        userId: "co-host",
        connectionId: "connection-co-host",
        hostUserId: "host",
        coHostUserIds: ["co-host"],
        visibility: "hosts-only",
      });

      clickFirstVerse(fixture, session);

      expect(decorateVerses).toHaveBeenCalled();
    });

    it('broadcasts any participant selection in "everyone" mode', () => {
      const fixture = createFixture();
      const { session, decorateVerses } = createVerseFlareSession({
        userId: "guest",
        connectionId: "connection-guest",
        hostUserId: "host",
        visibility: "everyone",
      });

      clickFirstVerse(fixture, session);

      expect(decorateVerses).toHaveBeenCalled();
    });

    function selectedVerse(
      fixture: ReturnType<typeof createFixture>,
      verseNumber: number
    ): BibleSelectedVerse {
      const chapter = fixture.chapterData.value!;
      const verse = chapter.chapter.content.find(
        (entry): entry is ChapterVerse =>
          entry.type === "verse" && entry.number === verseNumber
      )!;
      return {
        bookId: chapter.book.id,
        chapterNumber: chapter.chapter.number,
        translationId: chapter.translation.id,
        verse,
      };
    }

    it("fades the flare out early when its verse is deselected", () => {
      const fixture = createFixture();
      const { session, decorations } = createVerseFlareSession({
        userId: "host",
        connectionId: "connection-host",
        hostUserId: "host",
      });

      clickFirstVerse(fixture, session);
      act(() => {
        fixture.selectedVerses.value = [selectedVerse(fixture, 1)];
      });
      const [started] = decorations.value;
      expect(started?.className).toBe("sb-verse-number-flare");

      act(() => {
        fixture.selectedVerses.value = [];
      });

      expect(decorations.value).toEqual([
        expect.objectContaining({
          id: started?.id,
          verses: [1],
          className: "sb-verse-number-flare sb-verse-number-flare-ending",
          removeAfterMs: 600,
          style: { "--sb-selection-flare-color": "#123456" },
        }),
      ]);
    });

    it("keeps the flare running while its verse stays selected", () => {
      const fixture = createFixture();
      const { session, decorations } = createVerseFlareSession({
        userId: "host",
        connectionId: "connection-host",
        hostUserId: "host",
      });

      clickFirstVerse(fixture, session);
      act(() => {
        fixture.selectedVerses.value = [selectedVerse(fixture, 1)];
      });
      act(() => {
        fixture.selectedVerses.value = [
          selectedVerse(fixture, 1),
          selectedVerse(fixture, 2),
        ];
      });

      expect(decorations.value).toEqual([
        expect.objectContaining({
          className: "sb-verse-number-flare",
          removeAfterMs: 8000,
        }),
      ]);
    });

    it("leaves an already-finished flare alone when its verse is deselected", () => {
      const fixture = createFixture();
      const { session, decorations, decorateVerses } = createVerseFlareSession({
        userId: "host",
        connectionId: "connection-host",
        hostUserId: "host",
      });

      clickFirstVerse(fixture, session);
      act(() => {
        fixture.selectedVerses.value = [selectedVerse(fixture, 1)];
      });
      decorations.value = [];
      act(() => {
        fixture.selectedVerses.value = [];
      });

      expect(decorateVerses).toHaveBeenCalledTimes(1);
      expect(decorations.value).toEqual([]);
    });

    it('does not broadcast any participant selection in "none" mode', () => {
      const fixture = createFixture();
      const { session, decorateVerses } = createVerseFlareSession({
        userId: "guest",
        connectionId: "connection-guest",
        hostUserId: "host",
        visibility: "none",
      });

      clickFirstVerse(fixture, session);

      expect(decorateVerses).not.toHaveBeenCalled();
    });
  });

  // #1692: in a shared session, each other participant gets a bar down the
  // side of the reader spanning the verses they can see. jsdom does no layout,
  // so the line boxes those bars are measured against are stubbed here.
  describe("session presence", () => {
    let clientRectsSpy: { mockRestore: () => void } | null = null;

    afterEach(() => {
      clientRectsSpy?.mockRestore();
      clientRectsSpy = null;
      vi.unstubAllGlobals();
    });

    /** One 24px line box per verse, at the given offsets. */
    function stubLineBoxes(tops: Record<number, number>) {
      clientRectsSpy = vi
        .spyOn(Element.prototype, "getClientRects")
        .mockImplementation(function (this: Element) {
          const verseNumber = Number(
            (this as HTMLElement).dataset?.verseNumber ?? NaN
          );
          const top = tops[verseNumber];
          if (top === undefined) {
            return [] as unknown as DOMRectList;
          }
          const rect = {
            top,
            bottom: top + 24,
            left: 0,
            right: 100,
            width: 100,
            height: 24,
            x: 0,
            y: top,
            toJSON() {},
          } as DOMRect;
          return [rect] as unknown as DOMRectList;
        });
    }

    /**
     * A 300px-tall screen over a 1000px chapter scrolled `scrolledBy` px down,
     * with the test container as the scroller the gutter follows. jsdom does
     * no layout, so the boxes are stubbed per element. Returns the restore.
     */
    function stubScrolledScreen(scrolledBy: number) {
      const rectSpy = vi
        .spyOn(Element.prototype, "getBoundingClientRect")
        .mockImplementation(function (this: Element) {
          const rect = { left: 0, right: 100, width: 100, x: 0, toJSON() {} };
          if (this === container) {
            return {
              ...rect,
              top: 0,
              bottom: 300,
              height: 300,
              y: 0,
            } as DOMRect;
          }
          if (this.classList.contains("sb-chapter-content")) {
            return {
              ...rect,
              top: -scrolledBy,
              bottom: 1000 - scrolledBy,
              height: 1000,
              y: -scrolledBy,
            } as DOMRect;
          }
          return { ...rect, top: 0, bottom: 0, height: 0, y: 0 } as DOMRect;
        });
      container.style.overflowY = "auto";
      return () => {
        rectSpy.mockRestore();
        container.style.overflowY = "";
      };
    }

    function arrowsOnScreen() {
      return [...container.querySelectorAll(".sb-presence-arrow")].map(
        (arrow) => ({
          direction: arrow.classList.contains("sb-presence-arrow-up")
            ? "up"
            : "down",
          top: (arrow as HTMLElement).style.top,
          lane: (arrow as HTMLElement).style.getPropertyValue(
            "--sb-presence-lane-offset"
          ),
        })
      );
    }

    const visual = {
      defaultIcon: "pets",
      color: "rgb(10, 20, 30)",
      colorName: "blue",
    };

    function createSession(
      users: Array<{
        connectionId: string;
        userId?: string | null;
        isSelf?: boolean;
        name?: string;
        pictureUrl?: string | null;
      }>,
      positions: Record<
        string,
        {
          bookId: string;
          chapterNumber: number;
          firstVerse?: number;
          lastVerse?: number;
        }
      >,
      sessionOptions?: {
        hostUserId?: string | null;
        coHostUserIds?: string[];
        viewingAreaVisibility?: "auto" | "everyone" | "hosts-only";
      }
    ) {
      return {
        connectedUsers: signal(
          users.map((user) => ({
            connectionId: user.connectionId,
            userId: user.userId === undefined ? user.connectionId : user.userId,
            isSelf: user.isSelf ?? false,
            isActive: true,
            joinedAtMs: 0,
            profile: {
              name: user.name ?? user.connectionId,
              pictureUrl: user.pictureUrl ?? null,
            },
            visual,
          }))
        ),
        participantPositions: signal(new Map(Object.entries(positions))),
        options: signal({
          hostUserId: sessionOptions?.hostUserId ?? null,
          coHostUserIds: sessionOptions?.coHostUserIds ?? [],
          allowedNavigators: [],
          viewingAreaVisibility: sessionOptions?.viewingAreaVisibility,
        }),
      } as any;
    }

    function renderReader(
      session: unknown,
      fixture: ReaderFixture,
      state = createMobileState()
    ) {
      act(() => {
        render(
          <BibleReader
            currentSlot={fixture.slot}
            selectorState={fixture.selectorState}
            readingState={fixture.readingState}
            state={state}
            sharedSession={session as any}
          />,
          container
        );
      });
    }

    function markerNames() {
      return [
        ...container.querySelectorAll(".sb-presence-avatars .sb-tab-user-icon"),
      ].map((icon) => icon.getAttribute("title"));
    }

    it("draws a bar spanning the verses another participant can see", () => {
      stubLineBoxes({ 1: 40, 2: 70 });
      const fixture = createFixture();
      renderReader(
        createSession(
          [
            { connectionId: "me", isSelf: true },
            { connectionId: "peer", name: "Mary" },
          ],
          {
            peer: {
              bookId: "GEN",
              chapterNumber: 1,
              firstVerse: 1,
              lastVerse: 2,
            },
          }
        ),
        fixture
      );

      const markers = container.querySelectorAll(".sb-presence-marker");
      expect(markers).toHaveLength(1);
      const marker = markers[0] as HTMLElement;
      // From the top of verse 1's first line to the bottom of verse 2's last.
      expect(marker.style.top).toBe("40px");
      expect(marker.style.height).toBe("54px");
      expect(marker.style.background).toBe("rgb(10, 20, 30)");
      // The avatar sits at the top of the bar.
      const stack = container.querySelector(
        ".sb-presence-avatars"
      ) as HTMLElement;
      expect(stack.style.top).toBe("40px");
      expect(
        stack.querySelector(".sb-tab-user-icon")?.getAttribute("title")
      ).toBe("Mary");
    });

    // The gutter used to open only once somebody else arrived in the chapter,
    // and grew a column per overlapping bar, so the scripture jumped sideways
    // under the reader whenever a peer came, went, or caught up with another.
    it("keeps a fixed gutter open for the whole session, even with nobody else in the chapter", () => {
      stubLineBoxes({ 1: 40, 2: 70 });
      const fixture = createFixture();
      renderReader(
        createSession([{ connectionId: "me", isSelf: true }], {}),
        fixture
      );

      const content = container.querySelector(
        ".sb-chapter-content-presence"
      ) as HTMLElement;
      expect(content).not.toBeNull();
      expect(container.querySelector(".sb-presence-gutter")).not.toBeNull();
      expect(container.querySelector(".sb-presence-marker")).toBeNull();
      // Nothing per-bar is written to the content box, so its indent can't
      // change with the number of people in it.
      expect(content.getAttribute("style")).toBeNull();
    });

    // Two people on the same verses used to be drawn in the same 2px column,
    // so only whoever was painted last could be seen.
    it("puts participants reading the same verses in side-by-side lanes", () => {
      stubLineBoxes({ 1: 40, 2: 70 });
      const fixture = createFixture();
      renderReader(
        createSession(
          [
            { connectionId: "me", isSelf: true },
            { connectionId: "mary", name: "Mary" },
            { connectionId: "john", name: "John" },
          ],
          {
            mary: {
              bookId: "GEN",
              chapterNumber: 1,
              firstVerse: 1,
              lastVerse: 2,
            },
            john: {
              bookId: "GEN",
              chapterNumber: 1,
              firstVerse: 1,
              lastVerse: 2,
            },
          }
        ),
        fixture
      );

      const lanes = [...container.querySelectorAll(".sb-presence-marker")].map(
        (marker) =>
          (marker as HTMLElement).style.getPropertyValue(
            "--sb-presence-lane-offset"
          )
      );

      // Both are on the same verses, so neither may be drawn over the other:
      // one on the centre line, the other beside it.
      expect(lanes.sort()).toEqual(["0", "1"]);
      // Their avatars would land on the same spot, so they share one stack.
      expect(container.querySelectorAll(".sb-presence-avatars")).toHaveLength(
        1
      );
      const stack = container.querySelector(
        ".sb-presence-avatars"
      ) as HTMLElement;
      expect(
        [...stack.querySelectorAll(".sb-tab-user-icon")]
          .map((icon) => icon.getAttribute("title"))
          .sort()
      ).toEqual(["John", "Mary"]);
      expect(stack.querySelector(".sb-presence-avatars-more")).toBeNull();
    });

    // The gutter has room for three bars. Anyone past that keeps their avatar
    // in the stack but has no bar drawn, rather than the gutter growing and
    // pushing the text over.
    it("collapses a crowd on the same verses into three bars and a +N stack", () => {
      stubLineBoxes({ 1: 40, 2: 70 });
      const fixture = createFixture();
      const crowd = ["ann", "bob", "cid", "dee", "eve"];
      renderReader(
        createSession(
          [
            { connectionId: "me", isSelf: true },
            ...crowd.map((id) => ({ connectionId: id, name: id })),
          ],
          Object.fromEntries(
            crowd.map((id) => [
              id,
              { bookId: "GEN", chapterNumber: 1, firstVerse: 1, lastVerse: 2 },
            ])
          ),
          // Six people would otherwise hide everyone but the hosts. This case
          // is about how a crowd on the same verses is drawn.
          { viewingAreaVisibility: "everyone" }
        ),
        fixture
      );

      expect(container.querySelectorAll(".sb-presence-marker")).toHaveLength(3);
      expect(container.querySelectorAll(".sb-presence-avatars")).toHaveLength(
        1
      );
      const stack = container.querySelector(
        ".sb-presence-avatars"
      ) as HTMLElement;
      expect(stack.querySelectorAll(".sb-tab-user-icon")).toHaveLength(3);
      expect(
        stack.querySelector(".sb-presence-avatars-more")?.textContent
      ).toBe("+2");
    });

    // Bars that never overlap share the one lane, so a session spread through a
    // chapter doesn't push the text aside for columns nobody is standing in.
    it("keeps participants in separate parts of the chapter in one lane", () => {
      // Verse 1 ends at 64, verse 2 starts at 70: the two bars never meet.
      stubLineBoxes({ 1: 40, 2: 70 });
      const fixture = createFixture();
      renderReader(
        createSession(
          [
            { connectionId: "me", isSelf: true },
            { connectionId: "mary", name: "Mary" },
            { connectionId: "john", name: "John" },
          ],
          {
            mary: {
              bookId: "GEN",
              chapterNumber: 1,
              firstVerse: 1,
              lastVerse: 1,
            },
            john: {
              bookId: "GEN",
              chapterNumber: 1,
              firstVerse: 2,
              lastVerse: 2,
            },
          }
        ),
        fixture
      );

      const lanes = [...container.querySelectorAll(".sb-presence-marker")].map(
        (marker) =>
          (marker as HTMLElement).style.getPropertyValue(
            "--sb-presence-lane-offset"
          )
      );

      expect(lanes).toEqual(["0", "0"]);
      // Far enough apart that each keeps their own avatar.
      expect(container.querySelectorAll(".sb-presence-avatars")).toHaveLength(
        2
      );
    });

    it("never draws the reader's own position", () => {
      stubLineBoxes({ 1: 40, 2: 70 });
      const fixture = createFixture();
      renderReader(
        createSession([{ connectionId: "me", isSelf: true }], {
          me: { bookId: "GEN", chapterNumber: 1, firstVerse: 1, lastVerse: 2 },
        }),
        fixture
      );

      expect(container.querySelector(".sb-presence-marker")).toBeNull();
      expect(container.querySelector(".sb-presence-avatars")).toBeNull();
    });

    // A peer in another chapter has no verses on this page to point at.
    it("leaves out a participant reading a different chapter", () => {
      stubLineBoxes({ 1: 40, 2: 70 });
      const fixture = createFixture();
      renderReader(
        createSession([{ connectionId: "peer", name: "Mary" }], {
          peer: {
            bookId: "GEN",
            chapterNumber: 2,
            firstVerse: 1,
            lastVerse: 2,
          },
        }),
        fixture
      );

      expect(container.querySelector(".sb-presence-marker")).toBeNull();
      expect(container.querySelector(".sb-presence-avatars")).toBeNull();
    });

    // Positions written before verse ranges existed carry the chapter only.
    it("leaves out a participant who has not reported a verse range", () => {
      stubLineBoxes({ 1: 40, 2: 70 });
      const fixture = createFixture();
      renderReader(
        createSession([{ connectionId: "peer", name: "Mary" }], {
          peer: { bookId: "GEN", chapterNumber: 1 },
        }),
        fixture
      );

      expect(container.querySelector(".sb-presence-marker")).toBeNull();
      expect(container.querySelector(".sb-presence-avatars")).toBeNull();
    });

    // The avatar starts at the top of its owner's bar. Once that scrolls off
    // the top of the screen the avatar is held there, following the reader for
    // as long as the bar does, and arrows at both edges say the bar carries on
    // past them.
    it("pins a participant's avatar to the top of the screen while their verses run past it", () => {
      // The reader is scrolled 200px into the content, and the screen is 300px
      // tall. Line boxes are in screen coordinates: a long range, verse 1 at 40
      // and verse 2 way down at 600 within the content.
      stubLineBoxes({ 1: 40 - 200, 2: 600 - 200 });
      const restoreScreen = stubScrolledScreen(200);
      const rafSpy = vi
        .spyOn(window, "requestAnimationFrame")
        .mockImplementation((callback: FrameRequestCallback) => {
          callback(0);
          return 0;
        });

      try {
        const fixture = createFixture();
        renderReader(
          createSession(
            [
              { connectionId: "me", isSelf: true },
              { connectionId: "peer", name: "Mary" },
            ],
            {
              peer: {
                bookId: "GEN",
                chapterNumber: 1,
                firstVerse: 1,
                lastVerse: 2,
              },
            }
          ),
          fixture
        );
        act(() => {
          container.dispatchEvent(new Event("scroll"));
        });

        // The bar still spans the whole range...
        const marker = container.querySelector(
          ".sb-presence-marker"
        ) as HTMLElement;
        expect(marker.style.top).toBe("40px");
        expect(marker.style.height).toBe("584px");

        // ...but the avatar is held just inside the top of the screen (200px
        // into the content), leaving room for the arrow above it.
        const stack = container.querySelector(
          ".sb-presence-avatars"
        ) as HTMLElement;
        expect(stack.classList.contains("sb-presence-avatars-pinned")).toBe(
          true
        );
        expect(stack.style.top).toBe("214px");

        // The bar runs off both edges of the screen (200px to 500px).
        const arrows = [...container.querySelectorAll(".sb-presence-arrow")];
        expect(
          arrows.map((arrow) =>
            arrow.classList.contains("sb-presence-arrow-up") ? "up" : "down"
          )
        ).toEqual(["up", "down"]);
        expect((arrows[0] as HTMLElement).style.top).toBe("204px");
        expect((arrows[1] as HTMLElement).style.top).toBe("490px");
        expect(
          (arrows[0] as HTMLElement).style.getPropertyValue(
            "--sb-presence-arrow-color"
          )
        ).toBe("rgb(10, 20, 30)");
      } finally {
        restoreScreen();
        rafSpy.mockRestore();
      }
    });

    it("lets a pinned avatar go at the bottom of its bar instead of leaving the verses", () => {
      // Verse 1 at 40, verse 2 at 300 within the content: the bar ends at 324,
      // and the screen starts 310px into the content, so there is no room to
      // pin. Line boxes are stubbed in screen coordinates.
      stubLineBoxes({ 1: 40 - 310, 2: 300 - 310 });
      const restoreScreen = stubScrolledScreen(310);

      try {
        const fixture = createFixture();
        renderReader(
          createSession(
            [
              { connectionId: "me", isSelf: true },
              { connectionId: "peer", name: "Mary" },
            ],
            {
              peer: {
                bookId: "GEN",
                chapterNumber: 1,
                firstVerse: 1,
                lastVerse: 2,
              },
            }
          ),
          fixture
        );

        const stack = container.querySelector(
          ".sb-presence-avatars"
        ) as HTMLElement;
        // Bar bottom (324) minus the avatar's own height (20).
        expect(stack.style.top).toBe("304px");
        expect(stack.classList.contains("sb-presence-avatars-pinned")).toBe(
          false
        );
      } finally {
        restoreScreen();
      }
    });

    // Someone whose verses are all below the screen still needs a sign on
    // screen, or a reader who has fallen behind can't tell where they are.
    it("holds the avatar of someone reading ahead at the bottom of the screen, under a down arrow", () => {
      // Screen is 200px to 500px of the content; the peer is on 700 to 784.
      stubLineBoxes({ 1: 700 - 200, 2: 760 - 200 });
      const restoreScreen = stubScrolledScreen(200);

      try {
        const fixture = createFixture();
        renderReader(
          createSession(
            [
              { connectionId: "me", isSelf: true },
              { connectionId: "peer", name: "Mary" },
            ],
            {
              peer: {
                bookId: "GEN",
                chapterNumber: 1,
                firstVerse: 1,
                lastVerse: 2,
              },
            }
          ),
          fixture
        );

        const stacks = container.querySelectorAll(".sb-presence-avatars");
        expect(stacks).toHaveLength(1);
        const stack = stacks[0] as HTMLElement;
        // Screen bottom (500) less the room kept for the arrow (14) and the
        // avatar's own height (20).
        expect(stack.style.top).toBe("466px");
        expect(stack.classList.contains("sb-presence-avatars-pinned")).toBe(
          true
        );
        expect(
          stack.querySelector(".sb-tab-user-icon")?.getAttribute("title")
        ).toBe("Mary");
        expect(arrowsOnScreen()).toEqual([
          { direction: "down", top: "490px", lane: "0" },
        ]);
        expect(
          (
            container.querySelector(".sb-presence-arrow") as HTMLElement
          ).style.getPropertyValue("--sb-presence-arrow-color")
        ).toBe("rgb(10, 20, 30)");
      } finally {
        restoreScreen();
      }
    });

    it("holds the avatar of someone reading behind at the top of the screen, under an up arrow", () => {
      // Screen is 200px to 500px of the content; the peer is on 40 to 124.
      stubLineBoxes({ 1: 40 - 200, 2: 100 - 200 });
      const restoreScreen = stubScrolledScreen(200);

      try {
        const fixture = createFixture();
        renderReader(
          createSession(
            [
              { connectionId: "me", isSelf: true },
              { connectionId: "peer", name: "Mary" },
            ],
            {
              peer: {
                bookId: "GEN",
                chapterNumber: 1,
                firstVerse: 1,
                lastVerse: 2,
              },
            }
          ),
          fixture
        );

        const stack = container.querySelector(
          ".sb-presence-avatars"
        ) as HTMLElement;
        expect(stack.style.top).toBe("214px");
        expect(stack.classList.contains("sb-presence-avatars-pinned")).toBe(
          true
        );
        expect(arrowsOnScreen()).toEqual([
          { direction: "up", top: "204px", lane: "0" },
        ]);
      } finally {
        restoreScreen();
      }
    });

    // A stack grows downward from its top, so one held at the bottom edge
    // has to be lifted by its full height or it would cover the arrow and
    // run off the screen.
    it("stacks several people reading ahead upward from the bottom of the screen", () => {
      stubLineBoxes({ 1: 700 - 200, 2: 760 - 200 });
      const restoreScreen = stubScrolledScreen(200);

      try {
        const fixture = createFixture();
        renderReader(
          createSession(
            [
              { connectionId: "me", isSelf: true },
              { connectionId: "mary", name: "Mary" },
              { connectionId: "john", name: "John" },
            ],
            {
              mary: {
                bookId: "GEN",
                chapterNumber: 1,
                firstVerse: 1,
                lastVerse: 1,
              },
              john: {
                bookId: "GEN",
                chapterNumber: 1,
                firstVerse: 2,
                lastVerse: 2,
              },
            }
          ),
          fixture
        );

        const stacks = container.querySelectorAll(".sb-presence-avatars");
        expect(stacks).toHaveLength(1);
        const stack = stacks[0] as HTMLElement;
        expect(
          [...stack.querySelectorAll(".sb-tab-user-icon")]
            .map((icon) => icon.getAttribute("title"))
            .sort()
        ).toEqual(["John", "Mary"]);
        // Two avatars are 32px tall (20 + one 12px step), ending 14px above
        // the bottom of the screen at 500.
        expect(stack.style.top).toBe("454px");
        // One arrow for the pair rather than one drawn over another.
        expect(arrowsOnScreen()).toEqual([
          { direction: "down", top: "490px", lane: "0" },
        ]);
      } finally {
        restoreScreen();
      }
    });

    it("points both ways when people are reading on either side of the screen", () => {
      // Screen is 200px to 500px; Mary is on 40 to 64, John on 700 to 724.
      stubLineBoxes({ 1: 40 - 200, 2: 700 - 200 });
      const restoreScreen = stubScrolledScreen(200);

      try {
        const fixture = createFixture();
        renderReader(
          createSession(
            [
              { connectionId: "me", isSelf: true },
              { connectionId: "mary", name: "Mary" },
              { connectionId: "john", name: "John" },
            ],
            {
              mary: {
                bookId: "GEN",
                chapterNumber: 1,
                firstVerse: 1,
                lastVerse: 1,
              },
              john: {
                bookId: "GEN",
                chapterNumber: 1,
                firstVerse: 2,
                lastVerse: 2,
              },
            }
          ),
          fixture
        );

        const stacks = [...container.querySelectorAll(".sb-presence-avatars")];
        expect(
          stacks.map((stack) => ({
            top: (stack as HTMLElement).style.top,
            who: stack
              .querySelector(".sb-tab-user-icon")
              ?.getAttribute("title"),
          }))
        ).toEqual([
          { top: "214px", who: "Mary" },
          { top: "466px", who: "John" },
        ]);
        expect(arrowsOnScreen().map((arrow) => arrow.direction)).toEqual([
          "up",
          "down",
        ]);
      } finally {
        restoreScreen();
      }
    });

    function renderPeople(
      people: Record<string, { firstVerse: number; lastVerse: number }>
    ) {
      const fixture = createFixture();
      renderReader(
        createSession(
          [
            { connectionId: "me", isSelf: true },
            ...Object.keys(people).map((id) => ({
              connectionId: id,
              name: id,
            })),
          ],
          Object.fromEntries(
            Object.entries(people).map(([id, range]) => [
              id,
              { bookId: "GEN", chapterNumber: 1, ...range },
            ])
          )
        ),
        fixture
      );
    }

    function avatarStacks() {
      return [...container.querySelectorAll(".sb-presence-avatars")].map(
        (stack) => ({
          top: (stack as HTMLElement).style.top,
          who: [...stack.querySelectorAll(".sb-tab-user-icon")]
            .map((icon) => icon.getAttribute("title"))
            .sort(),
        })
      );
    }

    // Both arrows would be drawn on the same spot on the centre line, so the
    // one for the person off the screen is left out.
    it("draws one down arrow when a centre-line bar runs off the bottom and someone else is below the screen", () => {
      // Screen is 200px to 500px. Mary's bar runs from 450 to 724, off the
      // bottom; John is on 700 to 724, wholly below.
      stubLineBoxes({ 1: 450 - 200, 2: 700 - 200 });
      const restoreScreen = stubScrolledScreen(200);

      try {
        renderPeople({
          mary: { firstVerse: 1, lastVerse: 2 },
          john: { firstVerse: 2, lastVerse: 2 },
        });

        expect(arrowsOnScreen()).toEqual([
          { direction: "down", top: "490px", lane: "0" },
        ]);
      } finally {
        restoreScreen();
      }
    });

    // An avatar at the very bottom of the screen would sit under the stack
    // lifted above the arrow, so it joins that stack instead.
    it("adds someone whose verses start in the last few pixels of the screen to the stack held at the bottom", () => {
      // Screen is 200px to 500px. John's bar starts at 490, just inside the
      // bottom; Mary is on 700 to 724, wholly below.
      stubLineBoxes({ 1: 490 - 200, 2: 700 - 200 });
      const restoreScreen = stubScrolledScreen(200);

      try {
        renderPeople({
          john: { firstVerse: 1, lastVerse: 1 },
          mary: { firstVerse: 2, lastVerse: 2 },
        });

        // Two avatars are 32px tall, ending 14px above the bottom at 500.
        expect(avatarStacks()).toEqual([
          { top: "454px", who: ["john", "mary"] },
        ]);
      } finally {
        restoreScreen();
      }
    });

    // Lifting the stack at the bottom edge can run it into an avatar just
    // above, which would then be drawn over it, so the two are merged.
    it("merges the stack held at the bottom into an avatar it is lifted into", () => {
      // Screen is 200px to 500px. John's avatar sits at the top of his bar at
      // 440 (440 to 460). Mary and Ann are on 700 to 724, wholly below: their
      // stack is 32px tall, so lifting it above the arrow puts its top at 454,
      // inside John's avatar.
      stubLineBoxes({ 1: 440 - 200, 2: 700 - 200 });
      const restoreScreen = stubScrolledScreen(200);

      try {
        renderPeople({
          john: { firstVerse: 1, lastVerse: 1 },
          mary: { firstVerse: 2, lastVerse: 2 },
          ann: { firstVerse: 2, lastVerse: 2 },
        });

        // Three avatars are 44px tall, which would end at 486 from 442, so the
        // merged stack keeps John's higher top.
        expect(avatarStacks()).toEqual([
          { top: "440px", who: ["ann", "john", "mary"] },
        ]);
      } finally {
        restoreScreen();
      }
    });

    const sameChapter = (ids: string[]) =>
      Object.fromEntries(
        ids.map((id) => [
          id,
          { bookId: "GEN", chapterNumber: 1, firstVerse: 1, lastVerse: 2 },
        ])
      );

    it("shows everyone's place while fewer than four people are here", () => {
      stubLineBoxes({ 1: 40, 2: 70 });
      const fixture = createFixture();
      renderReader(
        createSession(
          [
            { connectionId: "me", isSelf: true },
            { connectionId: "host", name: "Host" },
            { connectionId: "mary", name: "Mary" },
          ],
          sameChapter(["host", "mary"]),
          { hostUserId: "host", viewingAreaVisibility: "auto" }
        ),
        fixture
      );

      expect(markerNames().sort()).toEqual(["Host", "Mary"]);
    });

    it("shows only hosts once four people are here, until the host says otherwise", () => {
      stubLineBoxes({ 1: 40, 2: 70 });
      const fixture = createFixture();
      const session = createSession(
        [
          { connectionId: "me", isSelf: true },
          { connectionId: "host", name: "Host" },
          { connectionId: "cohost", name: "Co-host" },
          { connectionId: "mary", name: "Mary" },
        ],
        sameChapter(["host", "cohost", "mary"]),
        {
          hostUserId: "host",
          coHostUserIds: ["cohost"],
          viewingAreaVisibility: "auto",
        }
      );
      renderReader(session, fixture);

      expect(markerNames().sort()).toEqual(["Co-host", "Host"]);

      act(() => {
        session.options.value = {
          ...session.options.value,
          viewingAreaVisibility: "everyone",
        };
      });

      expect(markerNames().sort()).toEqual(["Co-host", "Host", "Mary"]);
    });

    it("hides other participants when the host chooses hosts only, even in a small session", () => {
      stubLineBoxes({ 1: 40, 2: 70 });
      const fixture = createFixture();
      renderReader(
        createSession(
          [
            { connectionId: "me", isSelf: true },
            { connectionId: "host", name: "Host" },
            { connectionId: "mary", name: "Mary" },
          ],
          sameChapter(["host", "mary"]),
          { hostUserId: "host", viewingAreaVisibility: "hosts-only" }
        ),
        fixture
      );

      expect(markerNames()).toEqual(["Host"]);
      expect(container.querySelector(".sb-presence-gutter")).not.toBeNull();
    });

    it("lets a person choose to see everyone even when the session would show only hosts", () => {
      stubLineBoxes({ 1: 40, 2: 70 });
      const fixture = createFixture();
      const state = createMobileState();
      state.settings.settings.value = {
        ...state.settings.settings.value,
        viewingAreaIndicators: "everyone",
      };
      renderReader(
        createSession(
          [
            { connectionId: "me", isSelf: true },
            { connectionId: "host", name: "Host" },
            { connectionId: "mary", name: "Mary" },
            { connectionId: "john", name: "John" },
          ],
          sameChapter(["host", "mary", "john"]),
          { hostUserId: "host", viewingAreaVisibility: "auto" }
        ),
        fixture,
        state
      );

      expect(markerNames().sort()).toEqual(["Host", "John", "Mary"]);
    });

    it("lets a person choose to see only hosts even when the session is small", () => {
      stubLineBoxes({ 1: 40, 2: 70 });
      const fixture = createFixture();
      const state = createMobileState();
      state.settings.settings.value = {
        ...state.settings.settings.value,
        viewingAreaIndicators: "hosts-only",
      };
      renderReader(
        createSession(
          [
            { connectionId: "me", isSelf: true },
            { connectionId: "host", name: "Host" },
            { connectionId: "mary", name: "Mary" },
          ],
          sameChapter(["host", "mary"]),
          { hostUserId: "host", viewingAreaVisibility: "auto" }
        ),
        fixture,
        state
      );

      expect(markerNames()).toEqual(["Host"]);
    });

    it("keeps the host's hosts-only choice when someone set Everyone for themselves", () => {
      stubLineBoxes({ 1: 40, 2: 70 });
      const fixture = createFixture();
      const state = createMobileState();
      state.settings.settings.value = {
        ...state.settings.settings.value,
        viewingAreaIndicators: "everyone",
      };
      renderReader(
        createSession(
          [
            { connectionId: "me", isSelf: true },
            { connectionId: "host", name: "Host" },
            { connectionId: "mary", name: "Mary" },
          ],
          sameChapter(["host", "mary"]),
          { hostUserId: "host", viewingAreaVisibility: "hosts-only" }
        ),
        fixture,
        state
      );

      expect(markerNames()).toEqual(["Host"]);
    });

    it("lets someone choose hosts only even when the host is showing everyone", () => {
      stubLineBoxes({ 1: 40, 2: 70 });
      const fixture = createFixture();
      const state = createMobileState();
      state.settings.settings.value = {
        ...state.settings.settings.value,
        viewingAreaIndicators: "hosts-only",
      };
      renderReader(
        createSession(
          [
            { connectionId: "me", isSelf: true },
            { connectionId: "host", name: "Host" },
            { connectionId: "mary", name: "Mary" },
          ],
          sameChapter(["host", "mary"]),
          { hostUserId: "host", viewingAreaVisibility: "everyone" }
        ),
        fixture,
        state
      );

      expect(markerNames()).toEqual(["Host"]);
    });

    it("counts a person with two tabs once, so three people still show everyone's place", () => {
      stubLineBoxes({ 1: 40, 2: 70 });
      const fixture = createFixture();
      renderReader(
        createSession(
          [
            { connectionId: "me", userId: "me", isSelf: true },
            { connectionId: "ada-laptop", userId: "ada", name: "Ada" },
            { connectionId: "ada-phone", userId: "ada", name: "Ada" },
            { connectionId: "bob", userId: "bob", name: "Bob" },
          ],
          sameChapter(["ada-laptop", "ada-phone", "bob"]),
          { hostUserId: "me", viewingAreaVisibility: "auto" }
        ),
        fixture
      );

      expect(markerNames().sort()).toEqual(["Ada", "Ada", "Bob"]);
    });

    it("shows everyone when automatic would show only hosts but none of them are here", () => {
      stubLineBoxes({ 1: 40, 2: 70 });
      const fixture = createFixture();
      renderReader(
        createSession(
          [
            { connectionId: "me", isSelf: true },
            { connectionId: "mary", name: "Mary" },
            { connectionId: "john", name: "John" },
            { connectionId: "ann", name: "Ann" },
          ],
          sameChapter(["mary", "john", "ann"]),
          { hostUserId: "host", viewingAreaVisibility: "auto" }
        ),
        fixture
      );

      expect(markerNames().sort()).toEqual(["Ann", "John", "Mary"]);
    });

    it("draws no gutter outside a shared session", () => {
      stubLineBoxes({ 1: 40, 2: 70 });
      const fixture = createFixture();
      act(() => {
        render(
          <BibleReader
            currentSlot={fixture.slot}
            selectorState={fixture.selectorState}
            readingState={fixture.readingState}
            state={createMobileState()}
          />,
          container
        );
      });

      expect(container.querySelector(".sb-presence-gutter")).toBeNull();
    });

    // Joining a session hands the already-mounted reader a session it didn't
    // have: the tab it is rendered in keeps its slot, so the same component
    // instance goes from no session to one full of people.
    it("draws the gutter when a reader that started outside a session is given one", () => {
      stubLineBoxes({ 1: 40, 2: 70 });
      const fixture = createFixture();
      renderReader(null, fixture);

      expect(container.querySelector(".sb-presence-gutter")).toBeNull();

      renderReader(
        createSession(
          [
            { connectionId: "me", isSelf: true },
            { connectionId: "peer", name: "Mary" },
          ],
          {
            peer: {
              bookId: "GEN",
              chapterNumber: 1,
              firstVerse: 1,
              lastVerse: 2,
            },
          }
        ),
        fixture
      );

      expect(container.querySelectorAll(".sb-presence-marker")).toHaveLength(1);
      expect(
        container
          .querySelector(".sb-presence-avatars .sb-tab-user-icon")
          ?.getAttribute("title")
      ).toBe("Mary");
    });

    it("reports the verses on screen so peers can be shown where it is", () => {
      const observed: Element[] = [];
      let fire: ((entries: unknown[]) => void) | null = null;
      vi.stubGlobal(
        "IntersectionObserver",
        class {
          constructor(callback: IntersectionObserverCallback) {
            fire = (entries) =>
              callback(
                entries as IntersectionObserverEntry[],
                this as unknown as IntersectionObserver
              );
          }
          observe(el: Element) {
            observed.push(el);
          }
          unobserve() {}
          disconnect() {}
          takeRecords() {
            return [];
          }
        }
      );

      const fixture = createFixture();
      act(() => {
        render(
          <BibleReader
            currentSlot={fixture.slot}
            selectorState={fixture.selectorState}
            readingState={fixture.readingState}
            state={createMobileState()}
          />,
          container
        );
      });

      expect(observed.length).toBeGreaterThan(0);
      act(() => {
        fire?.([
          { target: observed[0], isIntersecting: true },
          { target: observed[1], isIntersecting: true },
        ]);
      });

      expect(fixture.readingState.visibleVerseRange.value).toEqual({
        first: 1,
        last: 2,
      });

      // Scrolling verse 1 off the top narrows the range rather than keeping a
      // verse nobody can see any more.
      act(() => {
        fire?.([{ target: observed[0], isIntersecting: false }]);
      });
      expect(fixture.readingState.visibleVerseRange.value).toEqual({
        first: 2,
        last: 2,
      });
    });

    it("leaves out a verse hidden under the header until a scroll brings it out", async () => {
      const observed: Element[] = [];
      let fire: ((entries: unknown[]) => void) | null = null;
      vi.stubGlobal(
        "IntersectionObserver",
        class {
          constructor(callback: IntersectionObserverCallback) {
            fire = (entries) =>
              callback(
                entries as IntersectionObserverEntry[],
                this as unknown as IntersectionObserver
              );
          }
          observe(el: Element) {
            observed.push(el);
          }
          unobserve() {}
          disconnect() {}
          takeRecords() {
            return [];
          }
        }
      );

      const fixture = createFixture();
      act(() => {
        render(
          <BibleReader
            currentSlot={fixture.slot}
            selectorState={fixture.selectorState}
            readingState={fixture.readingState}
            state={createMobileState()}
          />,
          container
        );
      });

      const place = (el: Element, top: number, bottom: number) => {
        el.getBoundingClientRect = () =>
          ({ top, bottom, left: 0, right: 300 }) as DOMRect;
      };
      const header = container.querySelector(".sb-bible-reader-mobile-header")!;
      const verseOne = observed[0]!;
      const verseTwo = observed[1]!;
      place(header, 0, 60);
      // Verse 1 is still in the viewport, but only behind the header.
      place(verseOne, 10, 50);
      place(verseTwo, 70, 130);

      act(() => {
        fire?.([
          { target: verseOne, isIntersecting: true },
          { target: verseTwo, isIntersecting: true },
        ]);
      });
      expect(fixture.readingState.visibleVerseRange.value).toEqual({
        first: 2,
        last: 2,
      });

      // Scrolling up a little brings verse 1 out from under the header without
      // it crossing the viewport's edge, so the observer has nothing to say.
      place(verseOne, 40, 90);
      place(verseTwo, 100, 160);
      act(() => {
        window.dispatchEvent(new Event("scroll"));
      });
      await vi.waitFor(() =>
        expect(fixture.readingState.visibleVerseRange.value).toEqual({
          first: 1,
          last: 2,
        })
      );
    });

    // Highlighting a verse re-parents its span into a run wrapper, so Preact
    // throws away the element the observer was watching and builds a new one.
    // The reader used to keep watching the detached element — which duly
    // reports that it has left the screen — and never watch its replacement,
    // so every highlighted verse dropped out of the range it told peers
    // about: someone looking at verses 1-19 with 1-10 highlighted was shown
    // to their session as reading 11-19.
    it("keeps reporting a verse whose element is replaced when it is highlighted", () => {
      const observed = new Set<Element>();
      let fire: ((entries: unknown[]) => void) | null = null;
      vi.stubGlobal(
        "IntersectionObserver",
        class {
          constructor(callback: IntersectionObserverCallback) {
            fire = (entries) =>
              callback(
                entries as IntersectionObserverEntry[],
                this as unknown as IntersectionObserver
              );
          }
          observe(el: Element) {
            observed.add(el);
          }
          unobserve(el: Element) {
            observed.delete(el);
          }
          disconnect() {
            observed.clear();
          }
          takeRecords() {
            return [];
          }
        }
      );

      const fixture = createFixture();
      act(() => {
        render(
          <BibleReader
            currentSlot={fixture.slot}
            selectorState={fixture.selectorState}
            readingState={fixture.readingState}
            state={createMobileState()}
          />,
          container
        );
      });

      const verseOne = () =>
        container.querySelector('.sb-verse[data-verse-number="1"]')!;
      const firstElement = verseOne();

      act(() => {
        fire?.(
          [...observed].map((target) => ({ target, isIntersecting: true }))
        );
      });
      expect(fixture.readingState.visibleVerseRange.value).toEqual({
        first: 1,
        last: 2,
      });

      act(() => {
        fixture.highlights.value = {
          highlights: [{ verse: 1, colorId: "yellow" }],
        };
      });

      // The premise of the bug: this really is a different element now.
      const replacement = verseOne();
      expect(replacement).not.toBe(firstElement);
      expect(firstElement.isConnected).toBe(false);

      // What a real observer does with the element that was taken out of the
      // page, and with the one that took its place.
      act(() => {
        fire?.([{ target: firstElement, isIntersecting: false }]);
      });
      expect(observed.has(replacement)).toBe(true);
      act(() => {
        fire?.([{ target: replacement, isIntersecting: true }]);
      });

      expect(fixture.readingState.visibleVerseRange.value).toEqual({
        first: 1,
        last: 2,
      });
    });
  });

  describe("off-screen highlight notices", () => {
    const restores: Array<() => void> = [];
    let frames: FrameRequestCallback[] = [];

    afterEach(() => {
      while (restores.length > 0) restores.pop()!();
    });

    /** Both verses scrolled out of view above the reader. */
    function scrollVersesAboveView() {
      const rects = vi
        .spyOn(Element.prototype, "getBoundingClientRect")
        .mockImplementation(function (this: Element) {
          const el = this as HTMLElement;
          const verse = Number(el.dataset.verseNumber ?? NaN);
          const [top, bottom] =
            verse === 1
              ? [-200, -150]
              : verse === 2
                ? [-150, -100]
                : el.classList.contains("sb-chapter-content")
                  ? [-300, 3700]
                  : [0, 0];
          return {
            top,
            bottom,
            left: 0,
            right: 320,
            width: 320,
            height: bottom - top,
            x: 0,
            y: top,
            toJSON() {},
          } as DOMRect;
        });
      restores.push(() => rects.mockRestore());
      frames = [];
      const raf = vi
        .spyOn(window, "requestAnimationFrame")
        .mockImplementation((callback) => {
          frames.push(callback);
          return frames.length;
        });
      restores.push(() => raf.mockRestore());
    }

    function flushFrames() {
      while (frames.length > 0) {
        const due = frames;
        frames = [];
        act(() => {
          for (const frame of due) frame(0);
        });
      }
    }

    function sessionWith(owners: Record<string, string | null>) {
      const user = (connectionId: string, name: string, isSelf: boolean) => ({
        connectionId,
        userId: connectionId,
        isSelf,
        isActive: true,
        joinedAtMs: 0,
        profile: { name, pictureUrl: null },
        visual: { defaultIcon: "pets", color: "#60A5FA", colorName: "blue" },
      });
      const users = [
        // createMobileState's own connection.
        user("test-connection", "Me", true),
        user("peer", "Mary", false),
      ];
      return {
        allUsers: signal(users),
        connectedUsers: signal(users),
        participantPositions: signal(new Map()),
        options: signal({ hostUserId: null, allowedNavigators: [] }),
        decorationOwner: (id: string) => owners[id] ?? null,
      } as any;
    }

    function decoration(id: string, verse: number): VerseDecoration {
      return {
        id,
        translationId: null,
        bookId: "GEN",
        chapterNumber: 1,
        verses: [verse],
        highlight: { colorId: "yellow" },
      };
    }

    it("shows no notices in the compact embed, which hides every highlight", () => {
      scrollVersesAboveView();
      const fixture = createFixture();
      fixture.decorations.value = [decoration("from-a-link", 2)];
      const renderWith = (state: SeedBibleState) => {
        act(() => {
          render(
            <BibleReader
              currentSlot={fixture.slot}
              selectorState={fixture.selectorState}
              readingState={fixture.readingState}
              state={state}
            />,
            container
          );
        });
        flushFrames();
      };

      renderWith(createMobileState());
      expect(container.querySelectorAll(".sb-offscreen-cue")).toHaveLength(1);

      act(() => render(null, container));
      const base = createMobileState();
      renderWith({
        ...base,
        app: {
          ...base.app,
          isMinimalEmbed: signal(true),
          isCompactReader: signal(true),
        },
        navigation: {
          currentUrl: signal(
            new URL("http://localhost:3000/en/BSB/genesis/1?embed=true")
          ),
        },
      } as any as SeedBibleState);
      expect(container.querySelector(".sb-offscreen-cues")).toBeNull();
    });

    it("notifies about a peer's highlight but never the reader's own", () => {
      scrollVersesAboveView();
      const fixture = createFixture();
      fixture.highlights.value = {
        highlights: [{ verse: 1, colorId: "green" }],
      };
      fixture.decorations.value = [
        decoration("mine", 1),
        // Not credited to anyone yet: it was just added on this device.
        decoration("mine-unrecorded", 1),
        decoration("marys", 2),
      ];

      act(() => {
        render(
          <BibleReader
            currentSlot={fixture.slot}
            selectorState={fixture.selectorState}
            readingState={fixture.readingState}
            state={createMobileState()}
            sharedSession={sessionWith({
              mine: "test-connection",
              marys: "peer",
            })}
          />,
          container
        );
      });
      flushFrames();

      const pills = container.querySelectorAll(".sb-offscreen-cue");
      expect(
        [...pills].map(
          (pill) => pill.querySelector(".sb-offscreen-cue-text")?.textContent
        )
      ).toEqual(["Highlighted verse 2"]);
      expect(
        pills[0]?.querySelector(".sb-tab-user-icon")?.getAttribute("title")
      ).toBe("Mary");
    });
  });

  it("separates adjacent verses with a space when verse numbers are hidden", () => {
    const { slot, selectorState, readingState, chapterData } = createFixture();

    chapterData.value = {
      ...chapterData.value!,
      chapter: {
        ...chapterData.value!.chapter,
        content: [
          { type: "verse", number: 1, content: ["First verse."] },
          { type: "verse", number: 2, content: ["Second verse."] },
        ],
      },
    };

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
          scriptureElements={{
            showHeadings: true,
            showVerseNumbers: false,
            showFootnotes: true,
            showHighlights: true,
            showRedLettering: true,
          }}
        />,
        container
      );
    });

    const content = container.querySelector(".sb-chapter-content");
    expect(content?.textContent).toContain("First verse. Second verse.");
    // The space sits between the verse spans, so each verse still covers only
    // its own text (highlight ribbons and selection stop at the last glyph).
    const verses = container.querySelectorAll(".sb-verse");
    expect(verses[0]?.textContent).toBe("First verse.");
    expect(verses[1]?.textContent).toBe("Second verse.");
  });

  it("does not add a separating space when verse numbers are shown", () => {
    const { slot, selectorState, readingState, chapterData } = createFixture();

    chapterData.value = {
      ...chapterData.value!,
      chapter: {
        ...chapterData.value!.chapter,
        content: [
          { type: "verse", number: 1, content: ["First verse."] },
          { type: "verse", number: 2, content: ["Second verse."] },
        ],
      },
    };

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    // No separating text node: with numbers on, the gap either side of the
    // number comes from `.sb-verse-number`'s inline margins in
    // BibleReader.css, which `textContent` can't see. So the run-together
    // string below is the correct markup, NOT a mashed-up rendering — adding a
    // literal space here would double the gap. What has to hold is that the
    // number is actually rendered, since it is the thing carrying the margins.
    const content = container.querySelector(".sb-chapter-content");
    expect(content?.textContent).toContain("First verse.2Second verse.");
    expect(container.querySelectorAll(".sb-verse-number")).toHaveLength(2);
  });

  it("separates verses inside one highlight run when verse numbers are hidden", () => {
    const { slot, selectorState, readingState, highlights, chapterData } =
      createFixture();

    chapterData.value = {
      ...chapterData.value!,
      chapter: {
        ...chapterData.value!.chapter,
        content: [
          { type: "verse", number: 1, content: ["First verse."] },
          { type: "verse", number: 2, content: ["Second verse."] },
        ],
      },
    };

    highlights.value = {
      highlights: [
        { verse: 1, colorId: "yellow" },
        { verse: 2, colorId: "yellow" },
      ],
    };

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
          scriptureElements={{
            showHeadings: true,
            showVerseNumbers: false,
            showFootnotes: true,
            showHighlights: true,
            showRedLettering: true,
          }}
        />,
        container
      );
    });

    const wrapper = container.querySelector(
      ".sb-highlight-yellow"
    ) as HTMLElement | null;
    expect(wrapper?.textContent).toBe("First verse. Second verse.");
  });

  it("hides inline footnote buttons and the footnote modal when scriptureElements.showFootnotes is false", () => {
    const { slot, selectorState, readingState, selectedFootnote, chapterData } =
      createFixture();

    selectedFootnote.value = {
      chapter: chapterData.value!,
      verse: {
        type: "verse",
        number: 1,
        content: ["Text"],
      },
      note: { noteId: 7, text: "Footnote text", caller: "+" },
    };

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
          scriptureElements={{
            showHeadings: true,
            showVerseNumbers: true,
            showFootnotes: false,
            showHighlights: true,
            showRedLettering: true,
          }}
        />,
        container
      );
    });

    expect(container.querySelector(".sb-inline-footnote-button")).toBeNull();
    expect(document.querySelector(".sb-footnote-dialog")).toBeNull();
  });

  it("hides highlight classes/styles when scriptureElements.showHighlights is false", () => {
    const { slot, selectorState, readingState, highlights } = createFixture();

    highlights.value = {
      highlights: [
        {
          verse: 1,
          colorId: "custom",
          customColor: "#123456",
          customFontColor: "#abcdef",
        },
      ],
    };

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
          scriptureElements={{
            showHeadings: true,
            showVerseNumbers: true,
            showFootnotes: true,
            showHighlights: false,
            showRedLettering: true,
          }}
        />,
        container
      );
    });

    const firstVerse = container.querySelectorAll(".sb-verse")[0] as
      | HTMLElement
      | undefined;
    const firstDecorator = firstVerse?.querySelector(
      ".sb-verse-decorator"
    ) as HTMLElement | null;

    expect(firstDecorator).not.toBeNull();
    expect(firstDecorator?.className).not.toContain("sb-highlight-");
    expect(firstDecorator?.style.backgroundColor).toBe("");
    expect(firstDecorator?.style.color).toBe("");
    // No highlight wrapper is emitted at all when highlights are hidden.
    expect(container.querySelector("[data-highlight-fill]")).toBeNull();
  });

  it("omits sb-words-of-jesus class when scriptureElements.showRedLettering is false", () => {
    const { slot, selectorState, readingState } = createFixture();

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
          scriptureElements={{
            showHeadings: true,
            showVerseNumbers: true,
            showFootnotes: true,
            showHighlights: true,
            showRedLettering: false,
          }}
        />,
        container
      );
    });

    expect(container.querySelector(".sb-words-of-jesus")).toBeNull();
  });

  it("applies sb-words-of-jesus class when scriptureElements.showRedLettering is true", () => {
    const { slot, selectorState, readingState } = createFixture();

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
          scriptureElements={{
            showHeadings: true,
            showVerseNumbers: true,
            showFootnotes: true,
            showHighlights: true,
            showRedLettering: true,
          }}
        />,
        container
      );
    });

    const wordsOfJesus = container.querySelector(".sb-words-of-jesus");
    expect(wordsOfJesus).not.toBeNull();
    expect(wordsOfJesus?.textContent).toContain("I am the light");
  });

  it("renders an open footnote modal and closes it", () => {
    const {
      slot,
      selectorState,
      readingState,
      selectedFootnote,
      selectFootnote,
      chapterData,
    } = createFixture();

    selectedFootnote.value = {
      chapter: chapterData.value!,
      verse: {
        type: "verse",
        number: 1,
        content: ["Text"],
      },
      note: { noteId: 7, text: "Footnote text", caller: "+" },
    };

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    const dialog = document.querySelector<HTMLElement>(".sb-footnote-dialog");
    expect(dialog?.getAttribute("role")).toBe("dialog");
    expect(dialog?.querySelector(".sb-dialog-title")?.textContent).toContain(
      "Genesis 1:1"
    );
    expect(dialog?.querySelector(".sb-dialog-body")?.textContent).toContain(
      "Footnote text"
    );

    const closeButton =
      dialog?.querySelector<HTMLButtonElement>(".sb-dialog-close");
    expect(closeButton).not.toBeNull();

    act(() => {
      closeButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(selectFootnote).toHaveBeenCalledWith(null);
  });

  it("opens a footnote in a bottom sheet on a phone, and closes it from the sheet", () => {
    const {
      slot,
      selectorState,
      readingState,
      selectedFootnote,
      selectFootnote,
      chapterData,
    } = createFixture();

    selectedFootnote.value = {
      chapter: chapterData.value!,
      verse: { type: "verse", number: 1, content: ["Text"] },
      note: { noteId: 7, text: "Footnote text", caller: "+" },
    };

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
          state={createMobileState(selectorState)}
        />,
        container
      );
    });

    const sheet = document.querySelector<HTMLElement>(
      ".sb-footnote-dialog.sb-bottom-sheet"
    );
    expect(sheet).not.toBeNull();
    expect(document.querySelector(".sb-dialog")).toBeNull();
    expect(sheet?.getAttribute("aria-label")).toBe("Genesis 1:1");
    expect(
      sheet?.querySelector(".sb-bottom-sheet-title")?.textContent
    ).toContain("Genesis 1:1");
    expect(
      sheet?.querySelector(".sb-bottom-sheet-body")?.textContent
    ).toContain("Footnote text");

    act(() => {
      sheet
        ?.querySelector<HTMLButtonElement>(".sb-bottom-sheet-close")
        ?.click();
    });

    expect(selectFootnote).toHaveBeenCalledWith(null);
  });

  describe("closing the phone footnote sheet", () => {
    function renderSheetWithFootnote() {
      const fixture = createFixture();
      fixture.selectedFootnote.value = {
        chapter: fixture.chapterData.value!,
        verse: { type: "verse", number: 1, content: ["Text"] },
        note: fixture.chapterData.value!.chapter.footnotes[0]!,
      };
      act(() => {
        render(
          <BibleReader
            currentSlot={fixture.slot}
            selectorState={fixture.selectorState}
            readingState={fixture.readingState}
            state={createMobileState(fixture.selectorState)}
          />,
          container
        );
      });
      const sheet = () =>
        document.querySelector<HTMLElement>(
          ".sb-footnote-dialog.sb-bottom-sheet"
        );
      // The stylesheet sets this outside reduced motion; tests don't load it.
      sheet()!.style.setProperty("--sb-bottom-sheet-exit-duration", "200ms");
      const startClosing = () =>
        act(() => {
          sheet()!
            .querySelector<HTMLButtonElement>(".sb-bottom-sheet-close")!
            .click();
        });
      const finishSliding = () =>
        act(() => {
          const slid = new Event("transitionend", { bubbles: true });
          Object.defineProperty(slid, "propertyName", { value: "transform" });
          sheet()!.dispatchEvent(slid);
        });
      const tapMarker = () =>
        act(() => {
          container
            .querySelector<HTMLButtonElement>(
              '.sb-inline-footnote-button[aria-label="Open footnote 7"]'
            )!
            .click();
        });
      return { ...fixture, sheet, startClosing, finishSliding, tapMarker };
    }

    it("clears the footnote once the sheet has slid out", () => {
      const { selectFootnote, startClosing, finishSliding } =
        renderSheetWithFootnote();

      startClosing();
      expect(selectFootnote).not.toHaveBeenCalledWith(null);

      finishSliding();
      expect(selectFootnote).toHaveBeenCalledWith(null);
    });

    it("keeps a footnote opened while the previous one slides out", () => {
      const {
        selectedFootnote,
        selectFootnote,
        chapterData,
        sheet,
        startClosing,
        finishSliding,
        tapMarker,
      } = renderSheetWithFootnote();

      startClosing();
      // The chapter stays tappable during the slide: open another footnote.
      tapMarker();
      act(() => {
        selectedFootnote.value = {
          chapter: chapterData.value!,
          verse: { type: "verse", number: 2, content: ["More"] },
          note: { noteId: 8, text: "Second footnote", caller: "+" },
        };
      });
      finishSliding();

      expect(selectFootnote).not.toHaveBeenCalledWith(null);
      expect(sheet()?.textContent).toContain("Second footnote");
    });

    it("keeps the footnote open when its own marker is tapped again during the slide", () => {
      const { selectFootnote, sheet, startClosing, finishSliding, tapMarker } =
        renderSheetWithFootnote();

      startClosing();
      // The same note is selected again, so the footnote itself doesn't change.
      tapMarker();
      finishSliding();

      expect(selectFootnote).toHaveBeenLastCalledWith(7);
      expect(selectFootnote).not.toHaveBeenCalledWith(null);
      expect(sheet()?.textContent).toContain("Footnote text");
    });

    it("closes a footnote opened from its marker when the sheet has no slide", () => {
      const { selectFootnote, sheet, tapMarker } = renderSheetWithFootnote();
      sheet()!.style.removeProperty("--sb-bottom-sheet-exit-duration");

      tapMarker();
      act(() => {
        sheet()!
          .querySelector<HTMLButtonElement>(".sb-bottom-sheet-close")!
          .click();
      });

      expect(selectFootnote).toHaveBeenLastCalledWith(null);
    });

    it("forgets a slide cut short when the sheet goes away", () => {
      const {
        selectedFootnote,
        selectFootnote,
        chapterData,
        sheet,
        startClosing,
        tapMarker,
      } = renderSheetWithFootnote();
      const footnote = selectedFootnote.value;

      // The sheet goes away mid-slide, after a tap, so its slide never ends.
      startClosing();
      tapMarker();
      act(() => {
        selectedFootnote.value = null;
      });
      expect(sheet()).toBeNull();

      // Opened again, with no slide this time, its ✕ still closes it.
      act(() => {
        selectedFootnote.value = { ...footnote!, chapter: chapterData.value! };
      });
      act(() => {
        sheet()!
          .querySelector<HTMLButtonElement>(".sb-bottom-sheet-close")!
          .click();
      });

      expect(selectFootnote).toHaveBeenLastCalledWith(null);
    });
  });

  function renderOpenFootnote(
    change: (fixture: ReaderFixture) => void = () => {}
  ) {
    const fixture = createFixture();
    change(fixture);
    fixture.selectedFootnote.value = {
      chapter: fixture.chapterData.value!,
      verse: null,
      note: { noteId: 7, text: "Footnote text", caller: "+" },
    };
    act(() => {
      render(
        <BibleReader
          currentSlot={fixture.slot}
          selectorState={fixture.selectorState}
          readingState={fixture.readingState}
        />,
        container
      );
    });
    return fixture;
  }

  it("closes the footnote on Escape", () => {
    const { selectFootnote } = renderOpenFootnote();
    const dialog = document.querySelector<HTMLElement>(".sb-footnote-dialog")!;

    act(() => {
      dialog.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
      );
    });

    expect(selectFootnote).toHaveBeenCalledWith(null);
  });

  it("shows the footnote at the reader's text size and in the translation's direction", () => {
    renderOpenFootnote(({ chapterData }) => {
      const chapter = chapterData.value!;
      chapterData.value = {
        ...chapter,
        translation: { ...chapter.translation, textDirection: "rtl" },
      };
    });
    const text = Array.from(
      document.querySelectorAll<HTMLElement>('[role="dialog"] *')
    ).findLast((el) => el.textContent === "Footnote text")!;

    expect(
      text.closest('[class*="sb-reader-font-size-"]')?.classList
    ).toContain("sb-reader-font-size-m");
    expect(text.closest("[dir]")?.getAttribute("dir")).toBe("rtl");
  });

  it("makes scripture references in footnote text clickable", () => {
    const {
      slot,
      selectorState,
      readingState,
      selectedFootnote,
      selectFootnote,
      chapterData,
    } = createFixture();
    const openVerseReference = vi.fn(async () => undefined);
    const state = {
      app: {
        isMobile: signal(false),
        isDiscoverOpen: signal(false),
        openVerseReference,
      },
      tools: createBibleToolsManager(testBranding),
      tabs: { selectedTabId: signal(""), ...createAttachedReadingStates() },
      discover: { scrollToAnnotation: signal(null), inlineVideo: signal(null) },
      playlists: {
        playing: signal(null),
        openingPlayback: signal(false),
        view: signal(null),
        actualView: signal(null),
        isMobile: signal(false),
      },
      features: {
        isFeatureEnabled: vi.fn(() => true),
      },
      settings: {
        settings: signal({ discoveredContent: { showContent: true } }),
      },
      saves: {
        isLocationSaved: vi.fn(() => false),
      },
      bookmarks: {
        getBookmarksForLocation: vi.fn(() => []),
      },
      friends: { friendIds: signal([]) },
      annotations: {
        getAnnotationsForChapter: vi.fn(() => signal([])),
        pendingCountForChapter: vi.fn(() => 0),
        brandingAnnotationsForChapter: vi.fn(() => []),
        activeBranding: signal(null),
        visibleAnnotationsForChapter: vi.fn(() => []),
      },
      readingPlans: { getReadingPlansForChapter: vi.fn(() => []) },
      login: { userId: signal(null), profile: signal(null) },
      os: { connectionId: "test-connection" },
    } as any as SeedBibleState;

    selectedFootnote.value = {
      chapter: chapterData.value!,
      verse: {
        type: "verse",
        number: 1,
        content: ["Text"],
      },
      note: {
        noteId: 7,
        text: "See also John 3:16 and Hab.3.8-15.",
        caller: "+",
      },
    };

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
          state={state}
        />,
        container
      );
    });

    const links = Array.from(
      document.querySelectorAll(".sb-footnote-dialog .sb-verse-reference-link")
    ) as HTMLAnchorElement[];
    expect(links).toHaveLength(2);
    expect(links[0]?.textContent).toBe("John 3:16");
    expect(links[1]?.textContent).toBe("Hab.3.8-15");

    act(() => {
      links[0]?.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
    });

    expect(selectFootnote).toHaveBeenCalledWith(null);
    expect(openVerseReference).toHaveBeenCalledWith({
      book: "JHN",
      chapter: 3,
      verse: 16,
    });
  });

  describe("the header's save button", () => {
    const renderHeader = (state: SeedBibleState) => {
      const { slot, selectorState, readingState } = createFixture();
      act(() => {
        render(
          <BibleReader
            currentSlot={slot}
            selectorState={selectorState}
            readingState={readingState}
            state={state}
          />,
          container
        );
      });
    };

    const saveButton = () =>
      container.querySelector<HTMLButtonElement>(
        ".sb-bible-reader-save-button"
      );
    const bookmarkButton = () =>
      container.querySelector<HTMLButtonElement>(
        ".sb-bible-reader-bookmark-button"
      );

    it("opens the folder picker for the whole chapter", () => {
      const state = createMobileState();
      renderHeader(state);

      expect(saveButton()).not.toBeNull();
      act(() => saveButton()!.click());

      expect(state.modals.openModal).toHaveBeenCalledTimes(1);
      const opened = (state.modals.openModal as Mock).mock.calls[0]![0];
      // The chapter-level id — a verse-scoped save would carry the verse
      // numbers instead.
      expect(opened.id).toBe("save-category-BSB-GEN-1-chapter");
      expect(opened.title).toMatchObject({ key: "add-save-modal" });
    });

    /** The star renders as an SVG, so "filled" is its fill, not a font axis. */
    const starFill = () =>
      saveButton()!.querySelector("svg")!.getAttribute("fill");

    it("edits the existing save when the chapter is already saved", () => {
      // Add mode would be a dead end: addSave ignores a location it already
      // holds, so the folders the user picked were silently discarded.
      const state = createMobileState();
      (state.saves.isLocationSaved as Mock).mockReturnValue(true);
      (state.saves.getSaveForLocation as Mock).mockReturnValue({
        id: "save-7",
      });
      renderHeader(state);

      act(() => saveButton()!.click());

      const opened = (state.modals.openModal as Mock).mock.calls[0]![0];
      expect(opened.id).toBe("save-edit-save-7");
      expect(opened.title).toMatchObject({ key: "edit-save" });
      // Still never a toggle, so aria-pressed would mislead.
      expect(saveButton()!.getAttribute("aria-pressed")).toBeNull();
    });

    it("fills its star only once the chapter is saved", () => {
      const unsaved = createMobileState();
      renderHeader(unsaved);
      expect(starFill()).toBe("none");
      expect(saveButton()!.className).not.toContain("saved");

      const saved = createMobileState();
      (saved.saves.isLocationSaved as Mock).mockReturnValue(true);
      (saved.saves.getSaveForLocation as Mock).mockReturnValue({ id: "s1" });
      renderHeader(saved);
      expect(starFill()).toBe("currentColor");
      expect(saveButton()!.className).toContain(
        "sb-bible-reader-save-button-saved"
      );
    });

    it("shows the bookmark button beside it", () => {
      renderHeader(createMobileState());

      expect(saveButton()).not.toBeNull();
      expect(bookmarkButton()).not.toBeNull();
      expect(bookmarkButton()!.getAttribute("aria-label")).toBe(
        "Bookmark this chapter"
      );
    });

    /**
     * Paths in `root` drawn dashed, wherever the dash pattern was set. Each
     * must carry its own `pathLength`: the dash sizes are fractions of it, and
     * browsers ignore `pathLength` anywhere but the path, which would leave
     * half-pixel dashes that read as a faint solid line.
     */
    const dashedPaths = (root: Element) => {
      const dashed = Array.from(root.querySelectorAll("path")).filter(
        (path) =>
          (path.getAttribute("stroke-dasharray") ??
            path.closest("svg")!.getAttribute("stroke-dasharray")) !== null
      );
      for (const path of dashed) {
        expect(path.getAttribute("pathLength")).not.toBeNull();
      }
      return dashed;
    };

    // A solid empty outline looked just like a white bookmark in the light
    // theme (and a black one in the dark theme): both are a pale ribbon with
    // a thin edge.
    it("dashes the bookmark outline only while nothing is bookmarked here", () => {
      renderHeader(createMobileState());
      expect(dashedPaths(bookmarkButton()!)).toHaveLength(1);

      const bookmarked = createMobileState();
      (bookmarked.bookmarks.getBookmarksForLocation as Mock).mockReturnValue([
        {
          id: "bm-1",
          name: "Reading plan",
          colorId: "white",
          translationId: "BSB",
          bookId: "GEN",
          chapterNumber: 1,
          createdAt: 1000,
          updatedAt: 1000,
        },
      ]);
      renderHeader(bookmarked);
      expect(
        bookmarkButton()!.querySelector("[data-bookmark-color='white']")
      ).not.toBeNull();
      expect(dashedPaths(bookmarkButton()!)).toHaveLength(0);
    });

    it("dashes the save star only while the chapter is unsaved, to match", () => {
      renderHeader(createMobileState());
      expect(dashedPaths(saveButton()!)).toHaveLength(1);

      const saved = createMobileState();
      (saved.saves.isLocationSaved as Mock).mockReturnValue(true);
      (saved.saves.getSaveForLocation as Mock).mockReturnValue({ id: "s1" });
      renderHeader(saved);
      expect(dashedPaths(saveButton()!)).toHaveLength(0);
    });

    // The two header clusters are built separately, and they had drifted:
    // desktop rendered the extension quick tools first, so Save sat to the
    // right of Share there and to the left of it on mobile. Asserting the
    // chapter actions lead in both keeps them from parting again — and holds
    // whether or not any quick tool is currently visible.
    it.each([
      ["desktop", false, ".sb-bible-reader-actions"],
      ["mobile", true, ".sb-bible-reader-mobile-header-actions"],
    ] as const)(
      "puts the save button ahead of the quick tools on %s",
      (_label, isMobile, clusterSelector) => {
        const base = createMobileState();
        renderHeader({
          ...base,
          app: {
            ...base.app,
            isMobile: signal(isMobile),
            isCompactReader: signal(isMobile),
          },
        } as any as SeedBibleState);

        const cluster = container.querySelector(clusterSelector);
        expect(cluster).not.toBeNull();
        expect(cluster!.firstElementChild).toBe(saveButton());
      }
    );
  });

  it("shows translation license notice and website when licenseNotice is present", () => {
    const { slot, selectorState, readingState, chapterData } = createFixture();

    chapterData.value = {
      ...chapterData.value!,
      translation: {
        ...chapterData.value!.translation,
        licenseNotice: "Used by permission. All rights reserved.",
        website: "https://example.org/translation",
      },
    };

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
        />,
        container
      );
    });

    const notice = container.querySelector(".sb-translation-license-notice");
    expect(notice).not.toBeNull();
    expect(notice?.textContent).toContain(
      "Used by permission. All rights reserved."
    );

    const websiteLink = container.querySelector(
      ".sb-translation-website a"
    ) as HTMLAnchorElement | null;
    expect(websiteLink).not.toBeNull();
    expect(websiteLink?.textContent).toBe("https://example.org/translation");
    expect(websiteLink?.getAttribute("href")).toBe(
      "https://example.org/translation"
    );
  });

  // The account avatar moved out of the reader header and back into the
  // bottom bar as the "You" tab (#1554), so the header must not show one.
  it("does not show an account button in the mobile header", () => {
    const { slot, selectorState, readingState } = createFixture();
    const state = createMobileState();

    renderMobileReader({ slot, selectorState, readingState }, state, container);

    expect(
      container.querySelector(".sb-bible-reader-mobile-header-account")
    ).toBeNull();
  });

  // The row follows the app's text direction, so the end is the right in
  // LTR languages and the left in RTL ones.
  describe("the mobile header's back arrow during playlist playback", () => {
    const renderPlaying = (playing: boolean) => {
      const { slot, selectorState, readingState } = createFixture();
      const state = createMobileState(selectorState);
      const stopPlaying = vi.fn();
      const view = signal<string | null>(null);
      Object.assign(state.playlists, {
        view,
        playing: signal(
          playing
            ? createPlayingState(
                [
                  {
                    id: "playlist-1",
                    recordName: "user-1",
                    title: "The Love of Jesus",
                    description: null,
                    items: [{ type: "html", html: "a" }],
                  } as SimplePlaylist,
                ],
                null,
                () => {}
              )
            : null
        ),
        isMobile: signal(true),
        stopPlaying,
      });
      renderMobileReader(
        { slot, selectorState, readingState },
        state,
        container
      );
      const back = container.querySelector<HTMLButtonElement>(
        "button.sb-bible-reader-mobile-header-back"
      );
      return { back, stopPlaying, view };
    };

    it("starts the header row and goes back to the playlist's steps, still playing, when tapped", () => {
      const { back, stopPlaying, view } = renderPlaying(true);

      expect(back).not.toBeNull();
      expect(back?.getAttribute("aria-label")).toBe("Back to the playlist");
      expect(back?.textContent).toBe("arrow_back");
      const header = container.querySelector(".sb-bible-reader-mobile-header")!;
      expect(header.firstElementChild).toBe(back);

      act(() => {
        back!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });

      expect(view.value).toBe("play_playlist");
      expect(stopPlaying).not.toHaveBeenCalled();
    });

    it("is followed by the playing playlist's info, not grouped with the other tools", () => {
      const { back } = renderPlaying(true);

      const info = back?.nextElementSibling;
      expect(info?.querySelector(".sb-quick-toolbar-card")).not.toBeNull();
      expect(info?.textContent).toContain("The Love of Jesus");
      expect(
        container.querySelector(
          ".sb-bible-reader-mobile-header-actions .sb-quick-toolbar-card"
        )
      ).toBeNull();
    });

    // The row is mirrored in RTL, putting the arrow on the right, so it
    // points right.
    it("points the other way in RTL languages", () => {
      i18nDirection.isRtl = true;

      const { back } = renderPlaying(true);

      expect(back?.textContent).toBe("arrow_forward");
    });

    it("isn't shown when no playlist is playing", () => {
      const { back } = renderPlaying(false);

      expect(back).toBeNull();
    });
  });

  it("puts the mobile header's translation button at the end of the row, after settings", () => {
    const { slot, selectorState, readingState } = createFixture();
    const state = createMobileState();

    renderMobileReader({ slot, selectorState, readingState }, state, container);

    const header = container.querySelector(".sb-bible-reader-mobile-header")!;
    const buttons = Array.from(header.querySelectorAll("button"));
    expect(buttons.at(-1)?.className).toBe(
      "sb-bible-reader-mobile-header-translation"
    );
    expect(buttons.at(-2)?.classList).toContain(
      "sb-bible-reader-mobile-header-settings"
    );
  });

  it("opens the translation picker from the mobile header's translation button", async () => {
    const { slot, selectorState, readingState, setOpen } = createFixture();
    const state = createMobileState(selectorState);

    renderMobileReader({ slot, selectorState, readingState }, state, container);

    const button = container.querySelector<HTMLButtonElement>(
      "button.sb-bible-reader-mobile-header-translation"
    );
    expect(button).not.toBeNull();
    expect(button?.textContent).toBe("BSB");
    expect(button?.getAttribute("aria-label")).toBe(
      "Change translation (Berean Standard Bible)"
    );

    await act(async () => {
      button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(setOpen).toHaveBeenCalledWith(
      true,
      expect.objectContaining({ id: "slot-1" })
    );
    expect(selectorState.selectingTranslation.value).toBe(true);
  });

  it("updates readingState.scrollPosition when the chapter scroller scrolls", () => {
    const { slot, selectorState, readingState, chapterData } = createFixture();
    const state = createMobileState();

    chapterData.value = {
      ...chapterData.value!,
      nextChapterApiLink: null,
      previousChapterApiLink: null,
    };

    renderMobileReader({ slot, selectorState, readingState }, state, container);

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

  it("sets the scroller scrollTop from readingState.scrollPosition", () => {
    const { slot, selectorState, readingState, chapterData } = createFixture();
    const state = createMobileState();

    chapterData.value = {
      ...chapterData.value!,
      nextChapterApiLink: null,
      previousChapterApiLink: null,
    };
    readingState.scrollPosition.value = 123;

    renderMobileReader({ slot, selectorState, readingState }, state, container);

    const scroller = container.querySelector(
      ".sb-reader-swipe-panel-current"
    ) as HTMLDivElement | null;
    expect(scroller).not.toBeNull();
    expect(scroller?.scrollTop).toBe(123);
  });

  it("centres a requested verse by scrolling the reader alone, not the page around it", () => {
    const { slot, selectorState, readingState, chapterData } = createFixture();
    const state = createMobileState();

    chapterData.value = {
      ...chapterData.value!,
      nextChapterApiLink: null,
      previousChapterApiLink: null,
    };
    readingState.scrollToVerse.value = 1;

    // jsdom does no layout: the reader shows 400px from 100px down the
    // window, and verse 1 is 40px tall, 700px down.
    const rafSpy = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((callback: FrameRequestCallback) => {
        callback(0);
        return 0;
      });
    const boxSpy = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        const top = this.matches('[data-verse-number="1"]') ? 700 : 100;
        const height = this.matches('[data-verse-number="1"]') ? 40 : 400;
        return { top, height } as DOMRect;
      });
    const heightSpy = vi
      .spyOn(HTMLElement.prototype, "clientHeight", "get")
      .mockReturnValue(400);
    const scrolled: { element: HTMLElement; top: number }[] = [];
    const scrollTopSpy = vi
      .spyOn(HTMLElement.prototype, "scrollTop", "set")
      .mockImplementation(function (this: HTMLElement, top: number) {
        scrolled.push({ element: this, top });
      });
    // Would scroll every page around the reader too, including the page
    // around a showcase frame.
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoView,
    });

    try {
      renderMobileReader(
        { slot, selectorState, readingState },
        state,
        container
      );
    } finally {
      rafSpy.mockRestore();
      boxSpy.mockRestore();
      heightSpy.mockRestore();
      scrollTopSpy.mockRestore();
      delete (HTMLElement.prototype as { scrollIntoView?: unknown })
        .scrollIntoView;
    }

    // 600px further down than the reader's top, less half of what's left
    // around the verse: (400 - 40) / 2.
    const verseScroll = scrolled.filter(({ top }) => top !== 0);
    expect(verseScroll.map(({ top }) => top)).toEqual([420]);
    expect(
      verseScroll[0]!.element.querySelector('[data-verse-number="1"]')
    ).not.toBeNull();
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(readingState.scrollToVerse.value).toBeNull();
  });

  it("does not update readingState.scrollPosition when reading state points at a different chapter", () => {
    const { slot, selectorState, readingState, chapterData } = createFixture();
    const state = createMobileState();

    chapterData.value = {
      ...chapterData.value!,
      nextChapterApiLink: null,
      previousChapterApiLink: null,
    };

    renderMobileReader({ slot, selectorState, readingState }, state, container);

    const scroller = container.querySelector(
      ".sb-reader-swipe-panel-current"
    ) as HTMLDivElement | null;
    expect(scroller).not.toBeNull();

    readingState.chapterNumber.value = 2;

    act(() => {
      if (!scroller) {
        return;
      }
      scroller.scrollTop = 211;
      scroller.dispatchEvent(new Event("scroll"));
    });

    expect(readingState.scrollPosition.value).toBe(0);
  });

  it("registers the scroll listener as passive", () => {
    const { slot, selectorState, readingState, chapterData } = createFixture();
    const state = createMobileState();

    chapterData.value = {
      ...chapterData.value!,
      nextChapterApiLink: null,
      previousChapterApiLink: null,
    };

    const originalAddEventListener = HTMLElement.prototype.addEventListener;
    const addEventListenerSpy = vi.fn(function (
      this: HTMLElement,
      ...args: Parameters<HTMLElement["addEventListener"]>
    ) {
      return originalAddEventListener.apply(this, args);
    });
    Object.defineProperty(HTMLElement.prototype, "addEventListener", {
      configurable: true,
      value: addEventListenerSpy,
    });

    try {
      renderMobileReader(
        { slot, selectorState, readingState },
        state,
        container
      );
    } finally {
      Object.defineProperty(HTMLElement.prototype, "addEventListener", {
        configurable: true,
        value: originalAddEventListener,
      });
    }

    expect(addEventListenerSpy.mock.calls).toContainEqual([
      "scroll",
      expect.any(Function),
      { passive: true },
    ]);
  });

  it("applies and removes the mobile hidden-header class based on scroll direction and threshold", () => {
    const { slot, selectorState, readingState, chapterData } = createFixture();
    const state = createMobileState();

    chapterData.value = {
      ...chapterData.value!,
      nextChapterApiLink: null,
      previousChapterApiLink: null,
    };

    renderMobileReader({ slot, selectorState, readingState }, state, container);

    const scroller = container.querySelector(
      ".sb-reader-swipe-panel-current"
    ) as HTMLDivElement | null;
    expect(scroller).not.toBeNull();

    const mobileHeaderSelector = ".sb-bible-reader-mobile-header";

    act(() => {
      if (!scroller) {
        return;
      }
      scroller.scrollTop = 60;
      scroller.dispatchEvent(new Event("scroll"));
    });

    expect(
      container
        .querySelector(mobileHeaderSelector)
        ?.classList.contains("sb-bible-reader-mobile-header-hidden")
    ).toBe(true);

    act(() => {
      if (!scroller) {
        return;
      }
      scroller.scrollTop = 40;
      scroller.dispatchEvent(new Event("scroll"));
    });

    expect(
      container
        .querySelector(mobileHeaderSelector)
        ?.classList.contains("sb-bible-reader-mobile-header-hidden")
    ).toBe(false);
  });

  it("re-shows the mobile header when the reader reaches the bottom of the chapter", () => {
    const { slot, selectorState, readingState, chapterData } = createFixture();
    const state = createMobileState();

    chapterData.value = {
      ...chapterData.value!,
      nextChapterApiLink: null,
      previousChapterApiLink: null,
    };

    renderMobileReader({ slot, selectorState, readingState }, state, container);

    const scroller = container.querySelector(
      ".sb-reader-swipe-panel-current"
    ) as HTMLDivElement | null;
    expect(scroller).not.toBeNull();

    // jsdom reports 0 for layout metrics, so give the scroller real dimensions
    // that describe a chapter taller than its viewport (600px content, 300px
    // visible) — enough that the reveal logic has something to measure against.
    Object.defineProperty(scroller, "scrollHeight", {
      configurable: true,
      value: 600,
    });
    Object.defineProperty(scroller, "clientHeight", {
      configurable: true,
      value: 300,
    });

    const mobileHeaderSelector = ".sb-bible-reader-mobile-header";
    const isHeaderHidden = () =>
      container
        .querySelector(mobileHeaderSelector)
        ?.classList.contains("sb-bible-reader-mobile-header-hidden");

    // Scrolling down mid-chapter hides the header.
    act(() => {
      if (!scroller) {
        return;
      }
      scroller.scrollTop = 150;
      scroller.dispatchEvent(new Event("scroll"));
    });
    expect(isHeaderHidden()).toBe(true);

    // Scrolling further down to the very bottom (scrollTop + clientHeight
    // reaches scrollHeight) re-shows the header even though the direction is
    // still downward.
    act(() => {
      if (!scroller) {
        return;
      }
      scroller.scrollTop = 300;
      scroller.dispatchEvent(new Event("scroll"));
    });
    expect(isHeaderHidden()).toBe(false);
  });

  it("renders the book name and chapter number as a heading at the top of the mobile content", () => {
    const { slot, selectorState, readingState, chapterData } = createFixture();
    const state = createMobileState();

    chapterData.value = {
      ...chapterData.value!,
      nextChapterApiLink: null,
      previousChapterApiLink: null,
    };

    renderMobileReader({ slot, selectorState, readingState }, state, container);

    const title = container.querySelector(
      ".sb-reader-swipe-panel-current .sb-bible-reader-mobile-content-title"
    );
    expect(title).not.toBeNull();
    expect(title?.querySelector(".sb-bible-reader-book")?.textContent).toBe(
      "Genesis"
    );
    expect(title?.querySelector(".sb-bible-reader-chapter")?.textContent).toBe(
      "1"
    );
  });

  it("opens the book selector when the mobile content title is tapped", () => {
    const { slot, selectorState, readingState, chapterData, setOpen } =
      createFixture();
    const state = createMobileState(selectorState);
    selectorState.selectingTranslation.value = true;

    chapterData.value = {
      ...chapterData.value!,
      nextChapterApiLink: null,
      previousChapterApiLink: null,
    };

    renderMobileReader({ slot, selectorState, readingState }, state, container);

    const title = container.querySelector(
      ".sb-reader-swipe-panel-current .sb-bible-reader-mobile-content-title"
    );
    expect(title).not.toBeNull();

    act(() => {
      title?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(setOpen).toHaveBeenCalledWith(true, slot);
    expect(selectorState.selectingTranslation.value).toBe(false);
  });

  it("makes only the current chapter title tappable on mobile", async () => {
    const { slot, selectorState, readingState, chapterData, setOpen } =
      createFixture();
    const state = createMobileState(selectorState);

    const current = chapterData.value!;
    chapterData.value = {
      ...current,
      nextChapterApiLink: "/api/BSB/GEN/2.json",
      previousChapterApiLink: "/api/BSB/GEN/0.json",
    };
    vi.mocked(readingState.getAdjacentChapter).mockImplementation(
      async (direction) => ({
        ...current,
        chapter: { ...current.chapter, number: direction === "next" ? 2 : 0 },
      })
    );

    renderMobileReader({ slot, selectorState, readingState }, state, container);

    await act(async () => {
      await Promise.resolve();
    });
    const sideTitles = container.querySelectorAll(
      ".sb-reader-swipe-panel-side .sb-bible-reader-mobile-content-title"
    );
    expect(sideTitles).toHaveLength(2);

    act(() => {
      sideTitles.forEach((title) =>
        title.dispatchEvent(new MouseEvent("click", { bubbles: true }))
      );
    });
    expect(setOpen).not.toHaveBeenCalled();

    const tappable = container.querySelectorAll(
      ".sb-bible-reader-mobile-content-title-tappable"
    );
    expect(tappable).toHaveLength(1);
    expect(
      tappable[0]?.closest(".sb-reader-swipe-panel-current")
    ).not.toBeNull();
  });

  it("previews the next chapter again once a finished playlist's modal has been shown", async () => {
    const { slot, selectorState, readingState, chapterData } = createFixture();
    const state = createMobileState(selectorState);
    const playing = createPlayingState(
      [
        {
          id: "playlist-1",
          recordName: "user-1",
          title: "The Love of Jesus",
          description: null,
          items: [{ type: "html", html: "a" }],
        } as SimplePlaylist,
      ],
      null,
      () => {}
    );
    Object.assign(state.playlists, {
      playing: signal(playing),
      isMobile: signal(true),
      view: signal(null),
    });

    const current = chapterData.value!;
    chapterData.value = {
      ...current,
      nextChapterApiLink: "/api/BSB/GEN/2.json",
      previousChapterApiLink: null,
    };
    // Like the playlist extension: the swipe that finishes the playlist
    // previews nothing, and after that the reader's own next chapter.
    vi.mocked(readingState.getAdjacentChapter).mockImplementation(async () =>
      playing.finishPromptShown.value
        ? { ...current, chapter: { ...current.chapter, number: 2 } }
        : null
    );
    const nextPanelTitle = () =>
      container.querySelector(
        ".sb-reader-swipe-panel-side .sb-bible-reader-mobile-content-title"
      )?.textContent ?? null;

    renderMobileReader({ slot, selectorState, readingState }, state, container);
    await act(async () => {
      await Promise.resolve();
    });
    expect(nextPanelTitle()).toBeNull();

    await act(async () => {
      await playing.next();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(nextPanelTitle()).toContain("2");
  });

  it("swiping left on mobile loads the next chapter", async () => {
    const { slot, selectorState, readingState, chapterData } = createFixture();
    const state = createMobileState();

    chapterData.value = {
      ...chapterData.value!,
      nextChapterApiLink: "/api/BSB/GEN/2.json",
      previousChapterApiLink: null,
    };

    vi.useFakeTimers();
    try {
      renderMobileReader(
        { slot, selectorState, readingState },
        state,
        container
      );

      const viewport = container.querySelector(
        ".sb-reader-swipe-viewport"
      ) as HTMLDivElement | null;
      expect(viewport).not.toBeNull();

      act(() => {
        if (!viewport) {
          return;
        }
        dispatchTouch(viewport, "touchstart", [{ clientX: 200, clientY: 30 }]);
        dispatchTouch(viewport, "touchmove", [{ clientX: 80, clientY: 30 }]);
        dispatchTouch(viewport, "touchend", []);
        vi.advanceTimersByTime(251);
      });

      await Promise.resolve();

      expect(readingState.clearSelectedVerses).toHaveBeenCalledTimes(1);
      expect(readingState.loadNextChapter).toHaveBeenCalledTimes(1);
      expect(readingState.loadPreviousChapter).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("swiping right on mobile loads the previous chapter", async () => {
    const { slot, selectorState, readingState, chapterData } = createFixture();
    const state = createMobileState();

    chapterData.value = {
      ...chapterData.value!,
      nextChapterApiLink: null,
      previousChapterApiLink: "/api/BSB/GEN/0.json",
    };

    vi.useFakeTimers();
    try {
      renderMobileReader(
        { slot, selectorState, readingState },
        state,
        container
      );

      const viewport = container.querySelector(
        ".sb-reader-swipe-viewport"
      ) as HTMLDivElement | null;
      expect(viewport).not.toBeNull();

      act(() => {
        if (!viewport) {
          return;
        }
        dispatchTouch(viewport, "touchstart", [{ clientX: 80, clientY: 24 }]);
        dispatchTouch(viewport, "touchmove", [{ clientX: 220, clientY: 24 }]);
        dispatchTouch(viewport, "touchend", []);
        vi.advanceTimersByTime(251);
      });

      await Promise.resolve();

      expect(readingState.clearSelectedVerses).toHaveBeenCalledTimes(1);
      expect(readingState.loadPreviousChapter).toHaveBeenCalledTimes(1);
      expect(readingState.loadNextChapter).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("applies the selection flare to the verse number, not the whole verse", () => {
    const { slot, selectorState, readingState, decorations } = createFixture();

    const { session } = createVerseFlareSession({
      visibility: "everyone",
      ownerByDecoration: {
        "flare-from-other-user": "connection-peer",
      },
    });

    decorations.value = [
      {
        id: "flare-from-other-user",
        translationId: "BSB",
        bookId: "GEN",
        chapterNumber: 1,
        verses: [1],
        className: "sb-verse-number-flare",
        style: {
          "--sb-selection-flare-color": "#ff0000",
        },
      },
    ];

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
          sharedSession={session as unknown as BibleReadingSession}
        />,
        container
      );
    });

    const verse = container.querySelector(".sb-verse");
    const verseNumber = verse?.querySelector(".sb-verse-number");

    expect(verse).not.toBeNull();
    expect(verseNumber).not.toBeNull();
    expect(verseNumber?.classList.contains("sb-verse-number-flare")).toBe(true);
    expect(verse?.classList.contains("sb-verse-number-flare")).toBe(false);
  });
});

describe("BibleReader — compact embed header", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  function createEmbedState(): SeedBibleState {
    const base = createMobileState();
    return {
      ...base,
      app: {
        ...base.app,
        isMinimalEmbed: signal(true),
        isCompactReader: signal(true),
      },
      navigation: {
        currentUrl: signal(
          new URL("http://localhost:3000/en/BSB/genesis/1?embed=true&verse=2")
        ),
      },
    } as any as SeedBibleState;
  }

  function renderEmbedHeader(state: SeedBibleState) {
    const { slot, selectorState, readingState } = createFixture();
    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
          state={state}
        />,
        container
      );
    });
  }

  it("shows only the translation chip, open-in-new-tab, and settings", () => {
    renderEmbedHeader(createEmbedState());

    expect(
      container.querySelector(
        "button.sb-bible-reader-mobile-header-translation"
      )
    ).not.toBeNull();
    expect(
      container.querySelector(".sb-bible-reader-mobile-header-open-tab")
    ).not.toBeNull();
    expect(
      container.querySelector(".sb-bible-reader-mobile-header-settings")
    ).not.toBeNull();
    expect(
      container.querySelector(".sb-bible-reader-mobile-header-close")
    ).toBeNull();

    expect(container.querySelector(".sb-bible-reader-save-button")).toBeNull();
    expect(
      container.querySelector(".sb-bible-reader-mobile-header-notes")
    ).toBeNull();
    expect(
      container.querySelector(".sb-bible-reader-mobile-header-book")
    ).toBeNull();
    expect(
      container.querySelector(".sb-quick-toolbar-mobile-header")
    ).toBeNull();
    expect(container.querySelector(".sb-discover-content-panel")).toBeNull();
  });

  it("does not paint saved or broadcast verse highlights", () => {
    const { slot, selectorState, readingState, highlights, decorations } =
      createFixture();
    highlights.value = {
      highlights: [{ verse: 1, colorId: "yellow" }],
    };
    decorations.value = [
      {
        id: "shared-highlight:GEN:1:2",
        translationId: "BSB",
        bookId: "GEN",
        chapterNumber: 1,
        verses: [2],
        highlight: { colorId: "green" },
      },
    ];

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
          state={createEmbedState()}
          scriptureElements={{
            showHeadings: true,
            showVerseNumbers: true,
            showFootnotes: true,
            showHighlights: true,
            showRedLettering: true,
          }}
        />,
        container
      );
    });

    expect(container.querySelector("[data-highlight-fill]")).toBeNull();
    expect(container.querySelector(".sb-highlight")).toBeNull();
  });

  it("shows the compact Discover panel only beside a full-size reader, never on a phone or in an embed", () => {
    const { slot, selectorState, readingState } = createFixture();
    (
      readingState.discoveredCrossReferences as Signal<
        BibleReadingState["discoveredCrossReferences"]["value"]
      >
    ).value = [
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
    ] as BibleReadingState["discoveredCrossReferences"]["value"];
    slot.tab = {
      id: "tab-1",
      title: "Genesis 1",
      readingState,
      sharedSession: null,
      sharedChat: null,
    };

    const withDiscover = (embedded: boolean, compact = true) => {
      const base = createMobileState();
      return {
        ...base,
        app: {
          ...base.app,
          isMinimalEmbed: signal(embedded),
          isCompactReader: signal(compact),
        },
        discover: {
          scrollToAnnotation: signal(null),
          contentTypes: signal([]),
          inlineVideo: signal(null),
        },
      } as any as SeedBibleState;
    };

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
          state={withDiscover(false, false)}
        />,
        container
      );
    });
    expect(
      container.querySelector(".sb-discover-content-panel")
    ).not.toBeNull();
    expect(container.textContent).toContain("Discover");

    // A phone: the panel would only sit below the text, out of sight.
    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
          state={withDiscover(false)}
        />,
        container
      );
    });
    expect(container.querySelector(".sb-discover-content-panel")).toBeNull();

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
          state={withDiscover(true)}
        />,
        container
      );
    });
    expect(container.querySelector(".sb-discover-content-panel")).toBeNull();
  });

  it("still paints highlights outside an embed", () => {
    const { slot, selectorState, readingState, highlights } = createFixture();
    highlights.value = {
      highlights: [{ verse: 1, colorId: "yellow" }],
    };

    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
          state={createMobileState()}
          scriptureElements={{
            showHeadings: true,
            showVerseNumbers: true,
            showFootnotes: true,
            showHighlights: true,
            showRedLettering: true,
          }}
        />,
        container
      );
    });

    expect(container.querySelector("[data-highlight-fill]")).not.toBeNull();
  });

  function withBrand(
    state: SeedBibleState,
    customization: Partial<SeedBibleCustomization> | null,
    logoUrl: string | null = "https://example.org/logo.png"
  ): SeedBibleState {
    return {
      ...state,
      customizations: {
        activeCustomization: signal(
          customization
            ? { id: "c1", name: "Riverside Church", ...customization }
            : null
        ),
        activeLogoUrl: signal(logoUrl),
        activeCustomizationLocator: signal(null),
      },
    } as any as SeedBibleState;
  }

  it("shows the Custom Branding's logo, which opens its About card", () => {
    renderEmbedHeader(
      withBrand(createEmbedState(), {
        about: { description: "A church on the river." },
      })
    );

    const logo = container.querySelector<HTMLButtonElement>(
      "button.sb-bible-reader-mobile-header-brand"
    );
    expect(logo?.getAttribute("aria-label")).toBe("About Riverside Church");
    expect(logo?.querySelector("img")?.getAttribute("src")).toBe(
      "https://example.org/logo.png"
    );

    act(() => logo!.click());

    expect(document.body.textContent).toContain("A church on the river.");
    act(() => logo!.click());
  });

  it("shows no logo without a Custom Branding, or when it has no logo", () => {
    renderEmbedHeader(withBrand(createEmbedState(), null));
    expect(
      container.querySelector(".sb-bible-reader-mobile-header-brand")
    ).toBeNull();

    renderEmbedHeader(
      withBrand(createEmbedState(), { about: { description: "Hi" } }, null)
    );
    expect(
      container.querySelector(".sb-bible-reader-mobile-header-brand")
    ).toBeNull();
  });

  it("keeps the logo out of the full app's header", () => {
    renderEmbedHeader(
      withBrand(createMobileState(), {
        about: { description: "A church on the river." },
      })
    );
    expect(
      container.querySelector(".sb-bible-reader-mobile-header-brand")
    ).toBeNull();
  });

  it("opens the current chapter in a new tab without the embed param", () => {
    const openSpy = vi.spyOn(window, "open").mockReturnValue(null);
    renderEmbedHeader(createEmbedState());

    const button = container.querySelector<HTMLButtonElement>(
      ".sb-bible-reader-mobile-header-open-tab"
    );
    expect(button).not.toBeNull();
    act(() => button!.click());

    expect(openSpy).toHaveBeenCalledTimes(1);
    const opened = openSpy.mock.calls[0]![0] as string;
    const openedUrl = new URL(opened);
    expect(openedUrl.searchParams.has("embed")).toBe(false);
    expect(openedUrl.pathname).toBe("/en/BSB/genesis/1");
    expect(openedUrl.searchParams.get("verse")).toBe("2");
    expect(openSpy.mock.calls[0]![1]).toBe("_blank");
    openSpy.mockRestore();
  });
});

describe("BibleReader — ways out of a failed chapter load", () => {
  const originalFetch = globalThis.fetch;
  const dataManagers: BibleDataManager[] = [];
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    localStorage.clear();
  });

  afterEach(() => {
    act(() => {
      render(null, container);
    });
    container.remove();
    // The offline manager listens for `online`/`offline`; one case takes the
    // device offline, and a leftover listener would follow later cases around.
    for (const manager of dataManagers.splice(0)) {
      manager.offline.dispose();
    }
    globalThis.fetch = originalFetch;
  });

  /**
   * A reader whose BSB chapter failed to load, backed by a real offline
   * manager — only the network and the storage back end are fakes.
   *
   * AAB has Genesis, like the chapter that failed; NIV has only Matthew.
   */
  async function renderFailedChapter(options: { downloaded?: string[] } = {}) {
    const fixture = createFixture();
    const bsb = fixture.chapterData.value!.translation;
    const url = (path: string) => new URL(path, EXAMPLE_API_ENDPOINT).href;
    const complete = (translation: Translation, books: typeof aabBooks) =>
      createStreamingResponse(
        makeCompleteTranslation({ translation, books: books.books }, 2)
      );
    // Factories, because a streamed body can only be read once.
    const responses: Record<string, () => WebResponse> = {
      [url("api/available_translations.json")]: () =>
        createResponse({
          translations: [bsb, aabBooks.translation, nivBooks.translation],
        }),
      [url("api/AAB/complete.json")]: () =>
        complete(aabBooks.translation, aabBooks),
      [url("api/NIV/complete.json")]: () =>
        complete(nivBooks.translation, nivBooks),
      [url("api/BSB/complete.json")]: () => complete(bsb, aabBooks),
    };
    globalThis.fetch = vi.fn((requested: string) => {
      const response = responses[requested];
      if (!response) {
        return Promise.reject(new Error("Network request failed"));
      }
      return Promise.resolve(response());
    }) as unknown as typeof fetch;

    const dataManager = createBibleDataManager(
      new FreeUseBibleAPI(EXAMPLE_API_ENDPOINT),
      { offlineStore: createInMemoryTranslationStore() }
    );
    dataManagers.push(dataManager);
    await dataManager.offline.ready;
    await dataManager.getTranslations();
    for (const translationId of options.downloaded ?? []) {
      expect(await dataManager.offline.downloadTranslation(translationId)).toBe(
        true
      );
    }

    const state = createMobileState();
    Object.assign(state.bibleData, { offline: dataManager.offline });
    fixture.readingState.error.value = "Failed to fetch";

    act(() => {
      render(
        <BibleReader
          currentSlot={fixture.slot}
          selectorState={fixture.selectorState}
          readingState={fixture.readingState}
          state={state}
        />,
        container
      );
    });

    return { ...fixture, state, offline: dataManager.offline };
  }

  const errorPanel = () => container.querySelector(".sb-reader-error");
  const actionButtons = () => [
    ...container.querySelectorAll<HTMLButtonElement>(".sb-reader-error-action"),
  ];
  const actionButton = (label: string) =>
    actionButtons().find((button) => button.textContent?.includes(label)) ??
    null;
  const clickReload = () =>
    act(async () => {
      container
        .querySelector<HTMLButtonElement>(".sb-reader-error-retry")
        ?.click();
    });

  it("leaves downloading to the rest of the app while online", async () => {
    await renderFailedChapter();

    expect(errorPanel()).not.toBeNull();
    expect(errorPanel()?.textContent?.toLowerCase()).not.toContain("download");
    expect(actionButtons()).toHaveLength(0);
  });

  it("explains that a download would have helped while the device is offline", async () => {
    await renderFailedChapter();

    act(() => {
      window.dispatchEvent(new Event("offline"));
    });

    expect(errorPanel()?.textContent).toContain(
      "Once you're back online, download BSB so this doesn't happen again."
    );

    act(() => {
      window.dispatchEvent(new Event("online"));
    });
  });

  it("still names the translation offline when its book list never loaded", async () => {
    const { chapterData } = await renderFailedChapter();
    // The fixture's `translation` follows the loaded chapter, standing in for
    // the book list: with neither on hand, only the catalog knows the name.
    act(() => {
      chapterData.value = null;
      window.dispatchEvent(new Event("offline"));
    });

    expect(errorPanel()?.textContent).toContain(
      "Once you're back online, download BSB so this doesn't happen again."
    );

    act(() => {
      window.dispatchEvent(new Event("online"));
    });
  });

  it("says nothing about downloading a translation already on the device", async () => {
    await renderFailedChapter({ downloaded: ["BSB"] });

    act(() => {
      window.dispatchEvent(new Event("offline"));
    });

    expect(errorPanel()).not.toBeNull();
    expect(errorPanel()?.textContent).not.toContain("Once you're back online");
    // The translation that just failed is no way out of its own failure.
    expect(actionButton("Choose a saved translation")).toBeNull();

    act(() => {
      window.dispatchEvent(new Event("online"));
    });
  });

  it("opens the translation list narrowed to saved translations", async () => {
    // NIV lacks Genesis, so the panel has no in-place switch to offer.
    const { selectorState, slot } = await renderFailedChapter({
      downloaded: ["NIV"],
    });

    act(() => {
      actionButton("Choose a saved translation")?.click();
    });

    expect(selectorState.openDownloadedTranslations).toHaveBeenCalledWith(slot);
  });

  it("leaves a saved translation with this chapter to the in-panel switch", async () => {
    await renderFailedChapter({ downloaded: ["AAB", "NIV"] });

    const switches = container.querySelectorAll(".sb-reader-error-switch");
    expect(switches).toHaveLength(1);
    expect(switches[0]?.textContent).toContain(aabBooks.translation.name);
    expect(actionButton("Choose a saved translation")).toBeNull();
  });

  it("offers no saved-translation picker when nothing is saved", async () => {
    await renderFailedChapter();

    expect(actionButton("Choose a saved translation")).toBeNull();
  });

  it("suggests downloading once a reload brings the chapter back", async () => {
    const { readingState, offline } = await renderFailedChapter();
    (readingState.retryLoad as Mock).mockImplementation(async () => {
      readingState.error.value = null;
    });

    await clickReload();

    expect(offline.recoveryPrompt.value?.id).toBe("BSB");
  });

  it("suggests nothing for a translation the reader switched to mid-reload", async () => {
    const { readingState, chapterData, offline } = await renderFailedChapter();
    (readingState.retryLoad as Mock).mockImplementation(async () => {
      // The reader picks AAB while BSB is still retrying, and AAB loads.
      readingState.translationId.value = "AAB";
      chapterData.value = {
        ...chapterData.value!,
        translation: aabBooks.translation,
      };
      readingState.error.value = null;
    });

    await clickReload();

    expect(offline.recoveryPrompt.value).toBeNull();
  });

  it("suggests nothing when the reload fails again", async () => {
    const { offline } = await renderFailedChapter();

    // The fixture's retry leaves the error in place.
    await clickReload();

    expect(offline.recoveryPrompt.value).toBeNull();
  });
});

describe("BibleReader — a playing playlist's text and link steps", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  const NOTE = {
    type: "html" as const,
    title: "Before we begin",
    html: "<p>Take a moment with this.</p>",
  };

  function renderStep(
    items: SimplePlaylist["items"],
    options: {
      compact: boolean;
      /** Where a compare step's second passage is shown. */
      compareReadingState?: BibleReadingState;
      /** Where a compare step's passages after the first are shown, in order. */
      compareReadingStates?: BibleReadingState[];
      sharedSession?: unknown;
      /** Gives the tab's chapter something for the compact discover panel. */
      discoveredContent?: boolean;
    }
  ) {
    const { selectorState, readingState } = createFixture();
    if (options.discoveredContent) {
      (
        readingState as { discoveredCrossReferences: Signal<unknown> }
      ).discoveredCrossReferences = signal([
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
      ]);
    }
    const slot: TabSlot = {
      id: "slot-1",
      tab: { id: "tab-1", readingState } as any,
    };
    const besides =
      options.compareReadingStates ??
      (options.compareReadingState ? [options.compareReadingState] : []);
    let made = 0;
    const base = createMobileState(selectorState);
    // Linked to the tab as playback links it, so the reader's handlers can
    // point the verse toolbar at it.
    const playing = createPlayingState(
      [{ id: "p", title: "P", description: null, items } as SimplePlaylist],
      slot.tab as any,
      undefined,
      besides.length > 0
        ? () => {
            const beside = besides[made++ % besides.length]!;
            return {
              readingState: beside,
              dispose: base.tabs.attachReadingState(slot.tab!, beside),
            };
          }
        : undefined
    );
    const state = {
      ...base,
      app: {
        ...base.app,
        isMobile: signal(options.compact),
        isCompactReader: signal(options.compact),
      },
      discover: { ...base.discover, contentTypes: signal([]) },
      playlists: {
        ...base.playlists,
        playing: signal(playing),
        isMobile: signal(options.compact),
      },
    } as any as SeedBibleState;
    stepState = state;
    stepTab = slot.tab!;
    act(() => {
      render(
        <BibleReader
          currentSlot={slot}
          selectorState={selectorState}
          readingState={readingState}
          state={state}
          sharedSession={options.sharedSession as any}
        />,
        container
      );
    });
    return playing;
  }
  /** The app state and tab the last `renderStep` played in. */
  let stepState: SeedBibleState;
  let stepTab: ReaderTab;

  const page = () => container.querySelector(".sb-playlist-step-page");
  const chapterText = () =>
    container.textContent?.includes("In the beginning") ?? false;

  it("shows a note step's title and text where the chapter goes, on a phone", async () => {
    renderStep([NOTE], { compact: true });

    expect(
      page()?.querySelector(".sb-playlist-step-page-title")?.textContent
    ).toBe("Before we begin");
    // Set once it's been sanitized.
    await vi.waitFor(() =>
      expect(page()?.textContent).toContain("Take a moment with this.")
    );
    expect(chapterText()).toBe(false);
    // Nothing of its own to close it or move on: the chapter pill does that.
    expect(page()?.querySelector("button")).toBeNull();
  });

  it("puts a step's title in the reader's heading on desktop, in place of the chapter's", async () => {
    renderStep([NOTE], { compact: false });

    expect(
      container.querySelector(".sb-bible-reader-heading")?.textContent
    ).toBe("Before we begin");
    expect(container.querySelector(".sb-bible-reader-translation")).toBeNull();
    // Set once it's been sanitized.
    await vi.waitFor(() =>
      expect(page()?.textContent).toContain("Take a moment with this.")
    );
    expect(chapterText()).toBe(false);
  });

  it("titles a link step with its page's title when it has none of its own", () => {
    renderStep(
      [
        {
          type: "link",
          url: "https://example.com/talk",
          preview: { title: "A talk on John" },
        },
      ],
      { compact: true }
    );

    expect(
      page()?.querySelector(".sb-playlist-step-page-title")?.textContent
    ).toBe("A talk on John");
  });

  describe("where others in a shared session are", () => {
    const visual = { color: "rgb(10, 20, 30)", animal: "fox" };
    function session(
      peerAreas: Record<string, { first: number; last: number }>
    ) {
      return {
        connectedUsers: signal([
          {
            connectionId: "me",
            userId: "me",
            isSelf: true,
            isActive: true,
            joinedAtMs: 0,
            profile: { name: "Me" },
            visual,
          },
          {
            connectionId: "peer",
            userId: "peer",
            isSelf: false,
            isActive: true,
            joinedAtMs: 0,
            profile: { name: "Mary", pictureUrl: null },
            visual,
          },
        ]),
        participantPositions: signal(
          new Map([
            ["peer", { bookId: "EXO", chapterNumber: 9, areas: peerAreas }],
          ])
        ),
        options: signal({ hostUserId: null, allowedNavigators: [] }),
      };
    }
    const THREE_PARAGRAPHS = {
      type: "html" as const,
      title: "Pray",
      html: "<p>First.</p><p>Second.</p><p>Third.</p>",
    };
    const paragraphs = () => [
      ...container.querySelectorAll(".sb-play-playlist-content-html > p"),
    ];

    /** Lays the note's paragraphs out 30px apart, each 20px tall. */
    function stubParagraphBoxes() {
      vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
        function (this: Element) {
          const index = paragraphs().indexOf(this);
          const top = index >= 0 ? index * 30 : 0;
          return {
            top,
            bottom: index >= 0 ? top + 20 : 0,
            left: 0,
            right: 100,
            width: 100,
            height: index >= 0 ? 20 : 0,
            x: 0,
            y: top,
            toJSON: () => ({}),
          } as DOMRect;
        }
      );
    }

    /**
     * Catches what each observer watches, and reports any of it on screen to
     * the observer watching it.
     */
    function stubIntersections() {
      const observed: Element[] = [];
      const watcher = new Map<Element, (entries: unknown[]) => void>();
      vi.stubGlobal(
        "IntersectionObserver",
        class {
          fire: (entries: unknown[]) => void;
          mine: Element[] = [];
          constructor(callback: IntersectionObserverCallback) {
            this.fire = (entries) =>
              callback(
                entries as IntersectionObserverEntry[],
                this as unknown as IntersectionObserver
              );
          }
          observe(el: Element) {
            observed.push(el);
            this.mine.push(el);
            watcher.set(el, this.fire);
          }
          unobserve() {}
          disconnect() {
            for (const el of this.mine) {
              observed.splice(observed.indexOf(el), 1);
              watcher.delete(el);
            }
            this.mine = [];
          }
          takeRecords() {
            return [];
          }
        }
      );
      return {
        observed,
        show: (...elements: Element[]) =>
          act(() => {
            for (const target of elements) {
              watcher.get(target)?.([{ target, isIntersecting: true }]);
            }
          }),
      };
    }

    afterEach(() => {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });

    it("draws a bar beside the paragraphs of a note another participant on the same step can see", async () => {
      stubParagraphBoxes();
      renderStep([THREE_PARAGRAPHS], {
        compact: true,
        sharedSession: session({ "step-0": { first: 2, last: 3 } }),
      });
      await vi.waitFor(() => expect(paragraphs()).toHaveLength(3));

      // Renders wait for `act` here (see `setupRerender`), so each check
      // flushes the one the measured bar asked for.
      await vi.waitFor(async () => {
        await act(async () => {});
        expect(container.querySelectorAll(".sb-presence-marker")).toHaveLength(
          1
        );
      });
      const marker = container.querySelector(
        ".sb-presence-marker"
      ) as HTMLElement;
      // From the top of the second paragraph to the bottom of the third.
      expect(marker.style.top).toBe("30px");
      expect(marker.style.height).toBe("50px");
    });

    it("draws no bar for a participant on another step", async () => {
      stubParagraphBoxes();
      renderStep([THREE_PARAGRAPHS], {
        compact: true,
        sharedSession: session({ "step-4": { first: 1, last: 3 } }),
      });
      await vi.waitFor(() => expect(paragraphs()).toHaveLength(3));

      expect(container.querySelector(".sb-presence-marker")).toBeNull();
      // The gutter is still open, so the text doesn't shift as people come.
      expect(container.querySelector(".sb-presence-area-open")).not.toBeNull();
    });

    it("tells the session which of a note's paragraphs are on screen", async () => {
      const { observed, show } = stubIntersections();
      const playing = renderStep([THREE_PARAGRAPHS], {
        compact: true,
        sharedSession: session({}),
      });
      await vi.waitFor(() => expect(paragraphs()).toHaveLength(3));
      await vi.waitFor(() => expect(observed).toContain(paragraphs()[2]));

      show(paragraphs()[1]!, paragraphs()[2]!);

      expect(
        playing.tab!.readingState.visibleAreas.value.get("step-0")
      ).toEqual({ first: 2, last: 3 });
    });

    it("counts a question's answer as one block, revealed or not", async () => {
      const { observed } = stubIntersections();
      renderStep(
        [
          {
            type: "html",
            html: "<p>Why?</p>",
            question: { answer: "<p>Because.</p><p>And more.</p>" },
          },
        ],
        { compact: true, sharedSession: session({}) }
      );
      const blocks = () =>
        observed.filter((el) => el.closest(".sb-playlist-step-page"));
      await vi.waitFor(() => expect(blocks()).toHaveLength(2));

      act(() => {
        (
          [...container.querySelectorAll("button")].find(
            (b) => b.textContent === "Show answer"
          ) as HTMLButtonElement
        ).click();
      });
      await vi.waitFor(() =>
        expect(container.textContent).toContain("And more.")
      );

      // Still the question and the answer, so peers who haven't opened it
      // count the same blocks.
      expect(blocks()).toHaveLength(2);
    });

    it("gives a compare step's second passage and its note their own areas", async () => {
      const { observed, show } = stubIntersections();
      const second = createFixture();
      const playing = renderStep(
        [
          {
            type: "bible-verse",
            ref: { bookId: "GEN", chapter: 1, verse: 1 },
            compare: { ref: { bookId: "GEN", chapter: 1, verse: 2 } },
            note: "<p>Notice.</p>",
          },
        ],
        {
          compact: true,
          compareReadingState: second.readingState,
          sharedSession: session({}),
        }
      );
      await act(async () => {
        await playing.jumpTo(0);
      });
      await vi.waitFor(() =>
        expect(container.textContent).toContain("Notice.")
      );

      const secondVerse = container
        .querySelectorAll(".sb-playlist-compare-column")[1]!
        .querySelector(".sb-verse")!;
      const note = container.querySelector(
        ".sb-playlist-compare-note .sb-play-playlist-content-html > p"
      )!;
      await vi.waitFor(() => expect(observed).toContain(note));
      show(secondVerse, note);

      const areas = playing.tab!.readingState.visibleAreas.value;
      expect(areas.get("step-0-second")).toEqual({ first: 2, last: 2 });
      expect(areas.get("step-0-note")).toEqual({ first: 1, last: 1 });
    });

    it("gives a compare step's third passage an area of its own", async () => {
      const { observed, show } = stubIntersections();
      const second = createFixture();
      const third = createFixture();
      const playing = renderStep(
        [
          {
            type: "bible-verse",
            ref: { bookId: "GEN", chapter: 1, verse: 1 },
            compare: {
              ref: { bookId: "GEN", chapter: 1, verse: 1 },
              more: [{ bookId: "GEN", chapter: 1, verse: 2 }],
            },
          },
        ],
        {
          compact: true,
          compareReadingStates: [second.readingState, third.readingState],
          sharedSession: session({}),
        }
      );
      await act(async () => {
        await playing.jumpTo(0);
      });

      const thirdVerse = () =>
        container
          .querySelectorAll(".sb-playlist-compare-column")[2]
          ?.querySelector(".sb-verse");
      await vi.waitFor(() => expect(observed).toContain(thirdVerse()));
      show(thirdVerse()!);

      const areas = playing.tab!.readingState.visibleAreas.value;
      expect(areas.get("step-0-3")).toEqual({ first: 2, last: 2 });
      // Not reported as the second passage's.
      expect(areas.get("step-0-second")).toBeUndefined();
    });

    it("draws no gutter outside a shared session", async () => {
      renderStep([THREE_PARAGRAPHS], { compact: true });
      await vi.waitFor(() => expect(paragraphs()).toHaveLength(3));

      expect(container.querySelector(".sb-presence-area-open")).toBeNull();
      expect(container.querySelector(".sb-presence-gutter")).toBeNull();
    });
  });

  describe("a compare step", () => {
    const COMPARE = {
      type: "bible-verse" as const,
      ref: { bookId: "GEN", chapter: 1, verse: 1 },
      compare: { ref: { bookId: "GEN", chapter: 1, verse: 2 } },
      noteTitle: "Look closer",
      note: "<p>Notice the poetry.</p>",
    };

    async function renderCompare(options: { compact: boolean }) {
      const second = createFixture();
      const playing = renderStep([COMPARE], {
        ...options,
        compareReadingState: second.readingState,
      });
      await act(async () => {
        await playing.jumpTo(0);
      });
      return { second, playing };
    }

    const compare = () => container.querySelector(".sb-playlist-compare");
    const columns = () => [
      ...container.querySelectorAll(".sb-playlist-compare-column"),
    ];

    describe("in a shared session, the second passage's verse flares", () => {
      async function renderInSession(
        flareSession: ReturnType<typeof createVerseFlareSession>["session"]
      ) {
        const second = createFixture();
        const playing = renderStep([COMPARE], {
          compact: true,
          compareReadingState: second.readingState,
          sharedSession: flareSession,
        });
        await act(async () => {
          await playing.jumpTo(0);
        });
        const secondVerse = () =>
          columns()[1]!.querySelector<HTMLElement>(
            '.sb-verse[data-verse-number="2"]'
          )!;
        const tapSecondVerse = () =>
          act(() => {
            // On its words: a poetry verse takes a mouse click only there.
            secondVerse()
              .querySelector(".sb-verse-decorator")!
              .dispatchEvent(new MouseEvent("click", { bubbles: true }));
          });
        await vi.waitFor(() => expect(secondVerse()).not.toBeNull());
        return { second, secondVerse, tapSecondVerse };
      }

      it("go out to the session when a verse there is selected", async () => {
        const { session, decorateVerses } = createVerseFlareSession({
          userId: "host",
          connectionId: "connection-host",
          hostUserId: "host",
        });
        const { tapSecondVerse } = await renderInSession(session);

        tapSecondVerse();

        expect(decorateVerses).toHaveBeenCalledWith(
          "GEN",
          1,
          [2],
          expect.objectContaining({ className: "sb-verse-number-flare" }),
          expect.stringMatching(/^selected-verse-flare-connection-host-\d+$/)
        );
      });

      it("keep running while the verse stays selected there", async () => {
        const { session, decorations } = createVerseFlareSession({
          userId: "host",
          connectionId: "connection-host",
          hostUserId: "host",
        });
        const { second, tapSecondVerse } = await renderInSession(session);
        tapSecondVerse();
        const verse = second.chapterData.value!.chapter.content.find(
          (entry): entry is ChapterVerse =>
            entry.type === "verse" && entry.number === 2
        )!;

        // Selecting in one passage clears the other's selection.
        act(() => {
          second.selectedVerses.value = [
            { bookId: "GEN", chapterNumber: 1, translationId: "BSB", verse },
          ];
        });
        act(() => {
          (
            stepTab.readingState.selectedVerses as typeof second.selectedVerses
          ).value = [];
        });

        expect(decorations.value).toEqual([
          expect.objectContaining({
            verses: [2],
            className: "sb-verse-number-flare",
          }),
        ]);
      });

      it("from a third passage keep running while its verse stays selected, and fade once it isn't", async () => {
        const { session, decorations } = createVerseFlareSession({
          userId: "host",
          connectionId: "connection-host",
          hostUserId: "host",
        });
        const second = createFixture();
        const third = createFixture();
        const playing = renderStep(
          [
            {
              ...COMPARE,
              compare: {
                ref: { bookId: "GEN", chapter: 1, verse: 1 },
                more: [{ bookId: "GEN", chapter: 1, verse: 2 }],
              },
            },
          ],
          {
            compact: true,
            compareReadingStates: [second.readingState, third.readingState],
            sharedSession: session,
          }
        );
        await act(async () => {
          await playing.jumpTo(0);
        });
        const thirdVerse = () =>
          columns()[2]?.querySelector<HTMLElement>(
            '.sb-verse[data-verse-number="2"]'
          );
        await vi.waitFor(() => expect(thirdVerse()).toBeTruthy());
        act(() => {
          thirdVerse()!
            .querySelector(".sb-verse-decorator")!
            .dispatchEvent(new MouseEvent("click", { bubbles: true }));
        });
        const verse = third.chapterData.value!.chapter.content.find(
          (entry): entry is ChapterVerse =>
            entry.type === "verse" && entry.number === 2
        )!;
        act(() => {
          third.selectedVerses.value = [
            { bookId: "GEN", chapterNumber: 1, translationId: "BSB", verse },
          ];
        });
        // Neither of the other passages has it selected.
        act(() => {
          (
            stepTab.readingState.selectedVerses as typeof third.selectedVerses
          ).value = [];
          second.selectedVerses.value = [];
        });

        expect(decorations.value).toEqual([
          expect.objectContaining({
            verses: [2],
            className: "sb-verse-number-flare",
          }),
        ]);

        act(() => {
          third.selectedVerses.value = [];
        });
        // Fading out, as one from the tab's own passage does.
        expect(decorations.value).toEqual([
          expect.objectContaining({
            verses: [2],
            className: "sb-verse-number-flare sb-verse-number-flare-ending",
          }),
        ]);
      });

      it("show a peer's flare there", async () => {
        const { session } = createVerseFlareSession({
          userId: "me",
          connectionId: "connection-me",
          visibility: "everyone",
          ownerByDecoration: { "selected-verse-flare-peer": "connection-peer" },
        });
        const { second, secondVerse } = await renderInSession(session);

        // As a peer's flare reaches it from the session's tab.
        act(() => {
          second.decorations.value = [
            {
              id: "selected-verse-flare-peer",
              translationId: "BSB",
              bookId: "GEN",
              chapterNumber: 1,
              verses: [2],
              className: "sb-verse-number-flare",
              style: { "--sb-selection-flare-color": "#ff0000" },
            } as VerseDecoration,
          ];
        });

        const number = secondVerse().querySelector(".sb-verse-number");
        expect(number?.classList.contains("sb-verse-number-flare")).toBe(true);
      });
    });

    it("shows each passage in its own column, cut to its verses, under the title its author gave it", async () => {
      await renderCompare({ compact: true });

      expect(
        compare()?.querySelector(".sb-playlist-step-page-title")?.textContent
      ).toBe("Look closer");
      expect(
        columns().map(
          (column) =>
            column.querySelector(".sb-playlist-compare-passage")?.textContent
        )
      ).toEqual(["Genesis 1:1", "Genesis 1:2"]);
      const [first, secondColumn] = columns();
      expect(first?.textContent).toContain("In the beginning");
      expect(first?.textContent).not.toContain("Poetry A");
      // The heading right above the first verse comes along with it.
      expect(first?.textContent).toContain("Creation");
      expect(secondColumn?.textContent).toContain("Poetry A");
      expect(secondColumn?.textContent).not.toContain("In the beginning");
      expect(chapterText()).toBe(true);
    });

    it("shows a third passage in a column of its own, and lists all three in its title", async () => {
      const second = createFixture();
      const third = createFixture();
      third.highlights.value = {
        highlights: [{ verse: 1, colorId: "yellow" }],
      };
      const playing = renderStep(
        [
          {
            ...COMPARE,
            noteTitle: undefined,
            compare: {
              ref: { bookId: "GEN", chapter: 1, verse: 2 },
              // The fixture's chapter has two verses; this is all of it.
              more: [{ bookId: "GEN", chapter: 1 }],
            },
          },
        ],
        {
          compact: true,
          compareReadingStates: [second.readingState, third.readingState],
        }
      );
      await act(async () => {
        await playing.jumpTo(0);
      });

      expect(
        compare()?.querySelector(".sb-playlist-step-page-title")?.textContent
      ).toBe("Compare Genesis 1:1, Genesis 1:2, and Genesis 1");
      expect(
        columns().map(
          (column) =>
            column.querySelector(".sb-playlist-compare-passage")?.textContent
        )
      ).toEqual(["Genesis 1:1", "Genesis 1:2", "Genesis 1"]);
      // Laid out up to three to a row.
      expect(
        container.querySelector(".sb-playlist-compare-columns--many")
      ).not.toBeNull();
      const thirdColumn = columns()[2]!;
      expect(thirdColumn.textContent).toContain("In the beginning");
      expect(thirdColumn.textContent).toContain("Poetry A");
      expect(thirdColumn.querySelector(".sb-highlight-yellow")).not.toBeNull();

      // Its verses select in its own reading state.
      const verse = thirdColumn.querySelector(
        '.sb-verse[data-verse-number="1"]'
      )!;
      act(() => {
        (verse.querySelector(".sb-verse-decorator") ?? verse).dispatchEvent(
          new MouseEvent("click", { bubbles: true, clientX: 1, clientY: 2 })
        );
      });
      expect(third.readingState.selectVerse).toHaveBeenCalledWith(
        expect.objectContaining({
          verse: expect.objectContaining({ number: 1 }),
        }),
        1,
        2
      );
      expect(second.readingState.selectVerse).not.toHaveBeenCalled();
    });

    it("keeps two passages two to a row", async () => {
      await renderCompare({ compact: true });

      expect(
        container.querySelector(".sb-playlist-compare-columns")
      ).not.toBeNull();
      expect(
        container.querySelector(".sb-playlist-compare-columns--many")
      ).toBeNull();
    });

    it("draws the second passage with its own highlights, as the reader does", async () => {
      const second = createFixture();
      second.highlights.value = {
        highlights: [{ verse: 2, colorId: "yellow" }],
      };
      const playing = renderStep([COMPARE], {
        compact: true,
        compareReadingState: second.readingState,
      });
      await act(async () => {
        await playing.jumpTo(0);
      });

      const [first, secondColumn] = columns();
      expect(
        secondColumn?.querySelector(".sb-highlight-yellow")
      ).not.toBeNull();
      expect(first?.querySelector(".sb-highlight-yellow")).toBeNull();
    });

    it.each([true, false])(
      "shows its note once, below both passages, and its title only as the page's (compact: %s)",
      async (compact) => {
        await renderCompare({ compact });

        const note = compare()?.querySelector(".sb-playlist-compare-note");
        await vi.waitFor(() =>
          expect(note?.textContent).toContain("Notice the poetry.")
        );
        // After the columns, not beside them.
        expect(
          compare()?.lastElementChild?.classList.contains(
            "sb-playlist-compare-note"
          )
        ).toBe(true);
        expect(container.textContent?.split("Notice the poetry.").length).toBe(
          2
        );
        expect(note?.textContent).not.toContain("Look closer");
        // On a phone the step's pill names it too, so count only the page.
        expect(compare()?.textContent?.split("Look closer").length).toBe(
          compact ? 2 : 1
        );
      }
    );

    it("leaves its note out of the usual note pop-up and sheet, which would repeat it", async () => {
      const { playing } = await renderCompare({ compact: false });

      expect(currentScriptureNoteItem(playing)).toBeNull();
    });

    describe("its second passage", () => {
      const secondColumn = () => columns()[1]!;
      const click = (element: Element | null | undefined) =>
        act(() => {
          element?.dispatchEvent(
            new MouseEvent("click", { bubbles: true, clientX: 5, clientY: 6 })
          );
        });

      it("selects a tapped verse in its own reading state, not the tab's", async () => {
        const { second } = await renderCompare({ compact: true });

        // On its words: a poetry verse takes a mouse click only there.
        click(secondColumn().querySelector(".sb-verse-decorator"));

        expect(second.readingState.selectVerse).toHaveBeenCalledWith(
          expect.objectContaining({
            verse: expect.objectContaining({ number: 2 }),
          }),
          5,
          6
        );
      });

      it("opens its footnotes, and points the verse toolbar and notes at it", async () => {
        // Its second passage is verse 1 here, which has a footnote.
        const second = createFixture();
        const playing = renderStep(
          [
            {
              ...COMPARE,
              compare: { ref: { bookId: "GEN", chapter: 1, verse: 1 } },
            },
          ],
          { compact: true, compareReadingState: second.readingState }
        );
        await act(async () => {
          await playing.jumpTo(0);
        });

        click(
          secondColumn().querySelector(
            '.sb-inline-footnote-button[aria-label="Open footnote 7"]'
          )
        );

        expect(second.readingState.selectFootnote).toHaveBeenCalledWith(7);
        expect(stepState.tabs.activeReadingState(stepTab)).toBe(
          second.readingState
        );

        // Once open, it shows in the same footnote sheet as the tab's own.
        const chapter = second.chapterData.value!;
        act(() => {
          second.selectedFootnote.value = {
            note: chapter.chapter.footnotes[0]!,
            verse: null,
            chapter,
          };
        });
        expect(
          document.querySelector(".sb-footnote-dialog .sb-bottom-sheet-body")
            ?.textContent
        ).toContain("Footnote text");
        click(
          document.querySelector(".sb-footnote-dialog .sb-bottom-sheet-close")
        );
        expect(second.readingState.selectFootnote).toHaveBeenCalledWith(null);
      });

      it("opens a footnote from a third passage, and closes it from the same box", async () => {
        const second = createFixture();
        const third = createFixture();
        const playing = renderStep(
          [
            {
              ...COMPARE,
              compare: {
                ref: { bookId: "GEN", chapter: 1, verse: 2 },
                // Verse 1 has a footnote.
                more: [{ bookId: "GEN", chapter: 1, verse: 1 }],
              },
            },
          ],
          {
            compact: true,
            compareReadingStates: [second.readingState, third.readingState],
          }
        );
        await act(async () => {
          await playing.jumpTo(0);
        });

        click(
          columns()[2]!.querySelector(
            '.sb-inline-footnote-button[aria-label="Open footnote 7"]'
          )
        );

        expect(third.readingState.selectFootnote).toHaveBeenCalledWith(7);
        expect(second.readingState.selectFootnote).not.toHaveBeenCalled();
        expect(stepState.tabs.activeReadingState(stepTab)).toBe(
          third.readingState
        );

        const chapter = third.chapterData.value!;
        act(() => {
          third.selectedFootnote.value = {
            note: chapter.chapter.footnotes[0]!,
            verse: null,
            chapter,
          };
        });
        expect(
          document.querySelector(".sb-footnote-dialog .sb-bottom-sheet-body")
            ?.textContent
        ).toContain("Footnote text");
        click(
          document.querySelector(".sb-footnote-dialog .sb-bottom-sheet-close")
        );
        expect(third.readingState.selectFootnote).toHaveBeenCalledWith(null);
      });

      it("swaps to a footnote tapped in the second passage while the tab's own slides out", async () => {
        // Both passages are verse 1, which has a footnote.
        const second = createFixture();
        const playing = renderStep(
          [
            {
              ...COMPARE,
              compare: { ref: { bookId: "GEN", chapter: 1, verse: 1 } },
            },
          ],
          { compact: true, compareReadingState: second.readingState }
        );
        await act(async () => {
          await playing.jumpTo(0);
        });
        const own = stepTab.readingState as BibleReadingState & {
          selectFootnote: Mock;
          selectedFootnote: Signal<SelectedFootnote | null>;
        };
        act(() => {
          own.selectedFootnote.value = {
            note: { noteId: 7, text: "Own footnote", caller: "+" },
            verse: null,
            chapter: own.chapterData.value!,
          };
        });
        const sheet = () =>
          document.querySelector<HTMLElement>(
            ".sb-footnote-dialog.sb-bottom-sheet"
          )!;
        sheet().style.setProperty("--sb-bottom-sheet-exit-duration", "200ms");

        click(sheet().querySelector(".sb-bottom-sheet-close"));
        click(secondColumn().querySelector(".sb-inline-footnote-button"));
        act(() => {
          second.selectedFootnote.value = {
            note: second.chapterData.value!.chapter.footnotes[0]!,
            verse: null,
            chapter: second.chapterData.value!,
          };
        });
        act(() => {
          const slid = new Event("transitionend", { bubbles: true });
          Object.defineProperty(slid, "propertyName", { value: "transform" });
          sheet().dispatchEvent(slid);
        });

        expect(own.selectFootnote).toHaveBeenCalledWith(null);
        expect(second.readingState.selectFootnote).not.toHaveBeenCalledWith(
          null
        );
      });

      it("lays out a footnote from its second passage in that passage's direction", async () => {
        // A left-to-right tab beside a right-to-left passage.
        const second = createFixture();
        const chapter = second.chapterData.value!;
        second.chapterData.value = {
          ...chapter,
          translation: { ...chapter.translation, textDirection: "rtl" },
        };
        const playing = renderStep(
          [
            {
              ...COMPARE,
              compare: { ref: { bookId: "GEN", chapter: 1, verse: 1 } },
            },
          ],
          { compact: true, compareReadingState: second.readingState }
        );
        await act(async () => {
          await playing.jumpTo(0);
        });

        act(() => {
          second.selectedFootnote.value = {
            note: second.chapterData.value!.chapter.footnotes[0]!,
            verse: null,
            chapter: second.chapterData.value!,
          };
        });

        const text = Array.from(
          document.querySelectorAll<HTMLElement>(".sb-footnote-dialog *")
        ).findLast((el) => el.textContent === "Footnote text")!;
        expect(text.closest("[dir]")?.getAttribute("dir")).toBe("rtl");
      });

      it("hands the verse toolbar back to the tab's own passage when it's used", async () => {
        const { second } = await renderCompare({ compact: true });
        click(secondColumn().querySelector(".sb-verse-decorator"));
        expect(stepState.tabs.activeReadingState(stepTab)).toBe(
          second.readingState
        );

        click(columns()[0]!.querySelector(".sb-inline-footnote-button"));

        expect(stepState.tabs.activeReadingState(stepTab)).toBe(
          stepTab.readingState
        );
      });
    });

    it("puts its title in the reader's heading on desktop", async () => {
      await renderCompare({ compact: false });

      expect(
        container.querySelector(".sb-bible-reader-heading")?.textContent
      ).toBe("Look closer");
      expect(
        compare()?.querySelector(".sb-playlist-step-page-title")
      ).toBeNull();
    });

    it.each([
      ["no title", undefined],
      ["a blank title", "   "],
    ])(
      "is titled Compare … to … when its author gave it %s",
      async (_case, noteTitle) => {
        const playing = renderStep([{ ...COMPARE, noteTitle }], {
          compact: true,
          compareReadingState: createFixture().readingState,
        });
        await act(async () => {
          await playing.jumpTo(0);
        });

        expect(
          compare()?.querySelector(".sb-playlist-step-page-title")?.textContent
        ).toBe("Compare Genesis 1:1 to Genesis 1:2");
      }
    );
  });

  describe("a question step", () => {
    const QUESTION = {
      type: "html" as const,
      html: "<p>What does light reveal?</p>",
      question: {
        hint: "<p>Think about this week.</p>",
        answer: "<p>What was hidden.</p>",
      },
    };
    const button = (label: string) =>
      [...(page()?.querySelectorAll("button") ?? [])].find(
        (b) => b.textContent === label
      );
    const click = (label: string) =>
      act(() => {
        button(label)!.click();
      });

    it("shows the question like a note, with its answer hidden until asked for", async () => {
      renderStep([QUESTION], { compact: true });

      await vi.waitFor(() =>
        expect(page()?.textContent).toContain("What does light reveal?")
      );
      expect(page()?.textContent).not.toContain("What was hidden.");
      expect(button("Show answer")?.getAttribute("aria-expanded")).toBe(
        "false"
      );

      click("Show answer");
      await vi.waitFor(() =>
        expect(page()?.textContent).toContain("What was hidden.")
      );
      expect(button("Hide answer")?.getAttribute("aria-expanded")).toBe("true");

      click("Hide answer");
      expect(page()?.textContent).not.toContain("What was hidden.");
    });

    it("hides its hint behind a button of its own", async () => {
      renderStep([QUESTION], { compact: true });

      click("Show hint");
      await vi.waitFor(() =>
        expect(page()?.textContent).toContain("Think about this week.")
      );
      // The answer stays hidden.
      expect(page()?.textContent).not.toContain("What was hidden.");
    });

    it("offers nothing to reveal when its author gave no hint or answer", async () => {
      renderStep([{ type: "html", html: "<p>Q?</p>", question: {} }], {
        compact: true,
      });

      await vi.waitFor(() => expect(page()?.textContent).toContain("Q?"));
      expect(page()?.querySelector("button")).toBeNull();
    });

    it("starts the next question with its answer hidden again", async () => {
      const playing = renderStep(
        [
          QUESTION,
          {
            ...QUESTION,
            html: "<p>Second?</p>",
            question: { answer: "<p>Second answer.</p>" },
          },
        ],
        { compact: true }
      );
      click("Show answer");

      await act(async () => {
        await playing.next();
      });
      await vi.waitFor(() => expect(page()?.textContent).toContain("Second?"));

      expect(page()?.textContent).not.toContain("Second answer.");
      expect(button("Show answer")).toBeDefined();
    });
  });

  it("shows the chapter on a scripture step", () => {
    renderStep([{ type: "bible-verse", ref: { bookId: "GEN", chapter: 1 } }], {
      compact: true,
    });

    expect(page()).toBeNull();
    expect(chapterText()).toBe(true);
  });
  describe("the compact discover panel", () => {
    const panel = () =>
      container.querySelector(".sb-bible-reader-discover-panel");

    it("shows beside a scripture step", () => {
      renderStep(
        [{ type: "bible-verse", ref: { bookId: "GEN", chapter: 1 } }],
        { compact: false, discoveredContent: true }
      );

      expect(chapterText()).toBe(true);
      expect(panel()).not.toBeNull();
    });

    it.each([
      ["note", NOTE],
      [
        "question",
        {
          type: "html" as const,
          html: "<p>What stands out?</p>",
          question: { answer: "<p>The light.</p>" },
        },
      ],
      [
        "video",
        {
          type: "link" as const,
          url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        },
      ],
      [
        "link",
        {
          type: "link" as const,
          url: "https://example.com/talk",
          preview: { title: "A talk on John" },
        },
      ],
    ])("is left out of a %s step", (_kind, item) => {
      renderStep([item], { compact: false, discoveredContent: true });

      expect(page()).not.toBeNull();
      expect(panel()).toBeNull();
    });

    it("is left out of a note step on a phone too", () => {
      renderStep([NOTE], { compact: true, discoveredContent: true });

      expect(page()).not.toBeNull();
      expect(panel()).toBeNull();
    });

    describe("on a compare step", () => {
      async function renderCompareWithDiscover(inline: boolean) {
        const second = createFixture();
        const playing = renderStep(
          [
            {
              type: "bible-verse",
              ref: { bookId: "GEN", chapter: 1, verse: 1 },
              compare: { ref: { bookId: "GEN", chapter: 1, verse: 2 } },
            },
          ],
          {
            compact: false,
            compareReadingState: second.readingState,
            discoveredContent: true,
          }
        );
        act(() => {
          stepTab.readingState.discoverContentPanelInline.value = inline;
        });
        await act(async () => {
          await playing.jumpTo(0);
        });
        return playing;
      }
      const below = () =>
        container
          .querySelector(".sb-bible-reader-content")
          ?.classList.contains("sb-bible-reader-content--discover-below");

      it("shows below the two passages, even when set to sit beside the reader", async () => {
        await renderCompareWithDiscover(true);

        expect(container.querySelector(".sb-playlist-compare")).not.toBeNull();
        expect(panel()).not.toBeNull();
        expect(below()).toBe(true);
      });

      it("goes back beside the reader once a link takes the reader to another passage", async () => {
        const playing = await renderCompareWithDiscover(true);
        await act(async () => {
          await playing.visitReference({ book: "GEN", chapter: 1 });
        });

        expect(container.querySelector(".sb-playlist-compare")).toBeNull();
        expect(panel()).not.toBeNull();
        expect(below()).toBe(false);
      });
    });
  });
});
