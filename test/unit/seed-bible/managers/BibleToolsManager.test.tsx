import { signal, type ReadonlySignal } from "@preact/signals";
import i18next from "i18next";

vi.mock("@packages/seed-bible/seed-bible/components/icons", () => ({
  MaterialIcon: () => null,
  SeedBibleIcon: () => null,
  StopIcon: () => null,
  AskIcon: () => null,
}));

import {
  createBibleToolsManager,
  getReaderShareLink,
  getShareUrl,
  getVerseImagePassage,
  openShareModal,
  readingPlanDayPlaylist,
  type BibleToolContext,
  type QuickToolContext,
} from "@packages/seed-bible/seed-bible/managers/BibleToolsManager";
import {
  createReadingPlan,
  type ReadingPlan,
  type ReadingPlanDraft,
  type ReadingPlansManager,
} from "@packages/seed-bible/seed-bible/managers/ReadingPlansManager";
import type {
  BibleReadingState,
  BibleSelectedVerse,
} from "@packages/seed-bible/seed-bible/managers/BibleReadingManager";
import { formatSelectedVerses } from "@packages/seed-bible/seed-bible/managers/BibleToolsManager";
import {
  createPlayingState,
  type PlaylistItemData,
} from "@packages/seed-bible/seed-bible/managers/PlaylistManager";
import type { BrandingConfig } from "@packages/seed-bible/seed-bible/app/appConfig";
import { extractContentText } from "@packages/seed-bible/seed-bible/managers/ChapterText";
import { createModalManager } from "@packages/seed-bible/seed-bible/managers/ModalManager";
import { injectNativeAppConfig } from "../testUtils/nativeAppConfig";

const CUSTOM_TOOL_ID = "test-toolbar-tool";
const CUSTOM_VERSE_TOOL_ID = "test-verse-toolbar-tool";
const CUSTOM_ITEMS_TOOL_ID = "test-toolbar-tool-items";
const testBranding: BrandingConfig = {
  appName: "Test App",
  shortName: "Test",
  logo: "",
  icon: "",
  websiteUrl: "https://example.com",
  disabledToolbarTools: [],
};

function createMockChats(overrides?: {
  providers?: Array<{ id: string; name?: string }>;
  chats?: unknown[];
  composerDraft?: string;
}) {
  const addParticipant = vi.fn();
  const createdChat = {
    id: "ask-ai-chat",
    addParticipant,
    participants: signal([]),
  };
  return {
    chats: signal(overrides?.chats ?? []),
    providers: signal(overrides?.providers ?? []),
    composerDraft: signal(overrides?.composerDraft ?? ""),
    createLocalSession: vi.fn(() => createdChat),
    selectChat: vi.fn(),
    createdChat,
    addParticipant,
  };
}

function createContext(
  overrides?: Partial<Omit<BibleToolContext, "chats">> & {
    chats?: ReturnType<typeof createMockChats>;
  }
): BibleToolContext {
  const { chats: chatsOverride, ...rest } = overrides ?? {};
  const chats = chatsOverride ?? createMockChats();
  return {
    readingState: {
      chapterData: signal(null),
      loading: signal(false),
      selectedVerses: signal([]),
      clearSelectedVerses: vi.fn(),
      loadPreviousChapter: vi.fn(),
      loadNextChapter: vi.fn(),
      hasNext: signal(false),
      hasPrevious: signal(false),
      translation: signal(null),
      nextChapterPosition: signal(null),
      previousChapterPosition: signal(null),
    } as any,
    sharedSession: null,
    selectorState: {
      setOpen: vi.fn(),
    } as any,
    openSidebar: vi.fn(),
    openSearch: vi.fn(),
    openChat: vi.fn(),
    panesManager: {} as any,
    tabsLayoutManager: {
      slots: signal([]),
      layout: signal("single"),
      selectedSlotId: signal(null),
      selectSlot: vi.fn(),
      setLayout: vi.fn(),
      setSelectedSlotTab: vi.fn(),
      openTabInSlot: vi.fn(),
      openTabInNewSlot: vi.fn(),
      closeSlot: vi.fn(),
    } as any,
    tabs: {} as any,
    toast: vi.fn(),
    chats: chats as any,
    features: {
      isFeatureEnabled: vi.fn(() => signal(true)),
    },
    ...rest,
  };
}

function createQuickToolContext(
  overrides: {
    discoveredCrossReferences?: unknown[];
    discoveredStudyNotes?: unknown[];
    discoveredContent?: unknown[];
    discoverContentPanelInline?: boolean;
    annotationsForChapter?: unknown[];
    isMobile?: boolean;
    isDiscoverOpen?: ReadonlySignal<boolean>;
    settings?: ReadonlySignal<{ discoveredContent: { showContent: boolean } }>;
    readingPlansForChapter?: unknown[];
    pendingAnnotationChangesForChapter?: number;
  } = {}
): QuickToolContext {
  return {
    readingState: {
      bookId: signal("GEN"),
      chapterNumber: signal(1),
      discoveredCrossReferences: signal(
        overrides.discoveredCrossReferences ?? []
      ),
      discoveredStudyNotes: signal(overrides.discoveredStudyNotes ?? []),
      discoveredContent: signal(overrides.discoveredContent ?? []),
      featuredContent: signal([]),
      discoverContentPanelInline: signal(
        overrides.discoverContentPanelInline ?? true
      ),
      hasHiddenDiscoveredContent: signal(false),
      userDismissedHiddenContentWarning: signal(false),
    } as any,
    playlists: {
      playing: signal(null),
      isMobile: signal(false),
    } as any,
    annotations: {
      getAnnotationsForChapter: vi.fn(() =>
        signal(overrides.annotationsForChapter ?? [])
      ),
      pendingCountForChapter: vi.fn(
        () => overrides.pendingAnnotationChangesForChapter ?? 0
      ),
      visibleAnnotationsForChapter: vi.fn(
        () => overrides.annotationsForChapter ?? []
      ),
    } as any,
    features: {
      isFeatureEnabled: vi.fn(() => signal(true)),
    } as any,
    settings: {
      settings:
        overrides.settings ??
        signal({ discoveredContent: { showContent: true } }),
    } as any,
    surface: "quick-toolbar",
    app: {
      isMobile: signal(overrides.isMobile ?? false),
      isDiscoverOpen: overrides.isDiscoverOpen ?? signal(false),
    } as any,
    readingPlans: {
      getReadingPlansForChapter: vi.fn(
        () => overrides.readingPlansForChapter ?? []
      ),
    } as any,
  };
}

function createShareUrlReadingState(overrides?: Partial<BibleReadingState>) {
  return {
    translation: signal({ id: "NIV" }),
    bookId: signal("GEN"),
    chapterNumber: signal(1),
    selectedVerses: signal([]),
    ...overrides,
  };
}

describe("getShareUrl", () => {
  beforeEach(() => {
    jsdom.reconfigure({
      url: "https://example.test/reader?existing=1",
    });
  });

  it("builds a share URL with the current translation, book, chapter, and selected verses", () => {
    const readingState = createShareUrlReadingState({
      selectedVerses: signal([
        {
          bookId: "GEN",
          chapterNumber: 1,
          translationId: "NIV",
          verse: { number: 3 },
        },
        {
          bookId: "GEN",
          chapterNumber: 1,
          translationId: "NIV",
          verse: { number: 1 },
        },
        {
          bookId: "EXO",
          chapterNumber: 1,
          translationId: "NIV",
          verse: { number: 9 },
        },
        {
          bookId: "GEN",
          chapterNumber: 2,
          translationId: "NIV",
          verse: { number: 8 },
        },
      ] as any),
    });

    const url = getShareUrl(readingState as any);

    // The position goes in the path. Handing out `?translation=&book=&chapter=`
    // would produce a link that opens whatever the *path* says instead, since
    // the path is what the app reads first.
    expect(url.toString()).toBe(
      "https://example.test/en/NIV/genesis/1?verse=1%2C3"
    );
  });

  it("points at the public website when shared from the native apps", () => {
    jsdom.reconfigure({ url: "https://localhost/en/NIV/genesis/1" });
    const remove = injectNativeAppConfig();
    try {
      const url = getShareUrl(createShareUrlReadingState() as any);

      expect(url.toString()).toBe("https://seedbible.org/en/NIV/genesis/1");
    } finally {
      remove();
    }
  });

  it("builds supports consecutive verses", () => {
    const readingState = createShareUrlReadingState({
      selectedVerses: signal([
        {
          bookId: "GEN",
          chapterNumber: 1,
          translationId: "NIV",
          verse: { number: 3 },
        },
        {
          bookId: "GEN",
          chapterNumber: 1,
          translationId: "NIV",
          verse: { number: 2 },
        },
        {
          bookId: "GEN",
          chapterNumber: 1,
          translationId: "NIV",
          verse: { number: 1 },
        },
        {
          bookId: "EXO",
          chapterNumber: 1,
          translationId: "NIV",
          verse: { number: 9 },
        },
        {
          bookId: "GEN",
          chapterNumber: 2,
          translationId: "NIV",
          verse: { number: 8 },
        },
      ] as any),
    });

    const url = getShareUrl(readingState as any);

    expect(url.toString()).toBe(
      "https://example.test/en/NIV/genesis/1?verse=1-3"
    );
  });

  it("omits the verse query when no selected verses match the current book and chapter", () => {
    const readingState = createShareUrlReadingState({
      translation: signal(null),
      bookId: signal(null),
      selectedVerses: signal([
        {
          bookId: "EXO",
          chapterNumber: 1,
          translationId: "NIV",
          verse: { number: 4 },
        },
      ] as any),
      defaultTranslation: { id: "AAB", language: "en" },
    });

    const url = getShareUrl(readingState as any);

    // The language segment is always present — the 3-segment form is only a
    // redirect entry point, never something to hand out.
    expect(url.toString()).toBe("https://example.test/en/AAB/genesis/1");
  });

  it("keeps the reading position out of the query string entirely", () => {
    const url = getShareUrl(createShareUrlReadingState() as any);

    for (const stale of ["translation", "translationId", "book", "chapter"]) {
      expect(url.searchParams.has(stale)).toBe(false);
    }
  });

  it("preserves the language the reader is already on", () => {
    jsdom.reconfigure({ url: "https://example.test/es/spa_onbv/john/3" });

    const url = getShareUrl(
      createShareUrlReadingState({
        translation: signal({ id: "spa_onbv" }) as any,
        bookId: signal("JHN") as any,
        chapterNumber: signal(3) as any,
      }) as any
    );

    expect(url.toString()).toBe("https://example.test/es/spa_onbv/john/3");
  });
});

describe("getReaderShareLink", () => {
  beforeAll(async () => {
    await i18next.init({ lng: "en", fallbackLng: "en", resources: {} });
  });

  beforeEach(() => {
    jsdom.reconfigure({ url: "https://example.test/en/NIV/genesis/1" });
  });

  /** A reader whose address an extension (a playing playlist) may own. */
  const readerShowing = (pathOverride: string | null) =>
    createShareUrlReadingState({
      getUrlPathOverride: () => pathOverride,
    } as Partial<BibleReadingState>) as any;

  it("shares the passage, which can be embedded, when the reader shows one", () => {
    const link = getReaderShareLink(readerShowing(null));

    expect(link.url.toString()).toBe("https://example.test/en/NIV/genesis/1");
    expect(link.embeddable).toBe(true);
    expect(link.copyTitle).toBe("Copy chapter link");
  });

  it("shares the playlist step the reader is on, which can't be embedded", () => {
    const link = getReaderShareLink(
      readerShowing("/en/playlist/user-1.playlist-9/psalms/2")
    );

    expect(link.url.toString()).toBe(
      "https://example.test/en/playlist/user-1.playlist-9/psalms/2"
    );
    expect(link.embeddable).toBe(false);
    // Any extension can own the reader's address, so it isn't named further.
    expect(link.copyTitle).toBe("Copy link");
  });

  it("points a playlist step at the public website when shared from the native apps", () => {
    jsdom.reconfigure({ url: "https://localhost/en/NIV/genesis/1" });
    const remove = injectNativeAppConfig();
    try {
      const link = getReaderShareLink(
        readerShowing("/en/playlist/user-1.playlist-9/psalms/2")
      );

      expect(link.url.toString()).toBe(
        "https://seedbible.org/en/playlist/user-1.playlist-9/psalms/2"
      );
    } finally {
      remove();
    }
  });
});

describe("readingPlanDayPlaylist", () => {
  const plan = {
    address: "plan-address",
    recordName: "record-1",
    title: "Through the Psalms",
    description: "Thirty days in the Psalter",
    heroImageUrl: "https://example.com/psalms.jpg",
    authorUserId: "author-1",
  } satisfies Pick<
    ReadingPlan,
    | "address"
    | "recordName"
    | "title"
    | "description"
    | "heroImageUrl"
    | "authorUserId"
  >;
  const items = [
    { type: "verse", reference: { bookId: "PSA", chapter: 1, verse: 1 } },
  ] as unknown as PlaylistItemData[];

  // The player takes its cover art, description and author from the
  // playlist it is handed, so a plan that drops them plays without them.
  it("carries the plan's own presentation into playback", () => {
    expect(readingPlanDayPlaylist(plan, items)).toEqual({
      id: "plan-address",
      title: "Through the Psalms",
      description: "Thirty days in the Psalter",
      heroImageUrl: "https://example.com/psalms.jpg",
      authorUserId: "author-1",
      sourceRecordName: "record-1",
      items,
    });
  });

  // No record name means play history won't offer to resume it — a plan's day
  // is an ad-hoc queue, not a playlist record.
  it("is not a recorded playlist", () => {
    expect(readingPlanDayPlaylist(plan, items)).not.toHaveProperty(
      "recordName"
    );
  });

  it("leaves a plan without a hero image without one", () => {
    expect(
      readingPlanDayPlaylist({ ...plan, heroImageUrl: null }, items)
        .heroImageUrl
    ).toBeNull();
  });
});

describe("createBibleToolsManager", () => {
  afterEach(() => {
    const manager = createBibleToolsManager(testBranding);
    manager.unregisterToolbarTool(CUSTOM_TOOL_ID);
    manager.unregisterToolbarTool(CUSTOM_ITEMS_TOOL_ID);
    manager.unregisterVerseToolbarTool(CUSTOM_VERSE_TOOL_ID);
  });

  it("registerToolbarTool() registers a toolbar tool", () => {
    const manager = createBibleToolsManager(testBranding);
    const context = createContext();

    manager.registerToolbarTool({
      id: CUSTOM_TOOL_ID,
      priority: 50,
      title: "Custom Tool",
      icon: () => <span>icon</span>,
      isVisible: () => true,
      isDisabled: () => false,
      onSelect: vi.fn(),
    });

    const tools = manager.getToolbarTools(context);

    expect(tools.some((tool) => tool.id === CUSTOM_TOOL_ID)).toBe(true);
  });

  it("unregisterToolbarTool() removes a toolbar tool", () => {
    const manager = createBibleToolsManager(testBranding);
    const context = createContext();

    manager.registerToolbarTool({
      id: CUSTOM_TOOL_ID,
      priority: 50,
      title: "Custom Tool",
      icon: () => <span>icon</span>,
      isVisible: () => true,
      onSelect: vi.fn(),
    });

    manager.unregisterToolbarTool(CUSTOM_TOOL_ID);

    const tools = manager.getToolbarTools(context);

    expect(tools.some((tool) => tool.id === CUSTOM_TOOL_ID)).toBe(false);
  });

  it("getToolbarTools() returns visible mapped tools", () => {
    const manager = createBibleToolsManager(testBranding);
    const context = createContext();

    manager.registerToolbarTool({
      id: CUSTOM_TOOL_ID,
      priority: 50,
      title: "Custom Tool",
      icon: () => <span>icon</span>,
      isVisible: () => true,
      isDisabled: () => true,
      onSelect: vi.fn(),
    });

    manager.registerToolbarTool({
      id: `${CUSTOM_TOOL_ID}-hidden`,
      priority: 60,
      title: "Hidden Tool",
      icon: () => <span>icon</span>,
      isVisible: () => false,
      onSelect: vi.fn(),
    });

    const tools = manager.getToolbarTools(context);

    const customTool = tools.find((tool) => tool.id === CUSTOM_TOOL_ID);
    const hiddenTool = tools.find(
      (tool) => tool.id === `${CUSTOM_TOOL_ID}-hidden`
    );
    expect(customTool).toBeDefined();
    expect(customTool?.visible.value).toBe(true);
    expect(customTool?.disabled.value).toBe(true);
    expect(hiddenTool).toBeDefined();
    expect(hiddenTool?.visible.value).toBe(false);

    manager.unregisterToolbarTool(`${CUSTOM_TOOL_ID}-hidden`);
  });

  it("getToolbarTools() supports signal results for visibility and disabled", () => {
    const manager = createBibleToolsManager(testBranding);
    const context = createContext();
    const isVisible = signal(true);
    const isDisabled = signal(false);

    manager.registerToolbarTool({
      id: CUSTOM_TOOL_ID,
      priority: 50,
      title: "Custom Tool",
      icon: () => <span>icon</span>,
      isVisible: () => isVisible,
      isDisabled: () => isDisabled,
      onSelect: vi.fn(),
    });

    let tools = manager.getToolbarTools(context);
    expect(tools.some((tool) => tool.id === CUSTOM_TOOL_ID)).toBe(true);
    expect(
      tools.find((tool) => tool.id === CUSTOM_TOOL_ID)?.disabled.value
    ).toBe(false);

    isDisabled.value = true;
    tools = manager.getToolbarTools(context);
    expect(
      tools.find((tool) => tool.id === CUSTOM_TOOL_ID)?.disabled.value
    ).toBe(true);

    isVisible.value = false;
    tools = manager.getToolbarTools(context);
    expect(tools.some((tool) => tool.id === CUSTOM_TOOL_ID)).toBe(true);
    expect(
      tools.find((tool) => tool.id === CUSTOM_TOOL_ID)?.visible.value
    ).toBe(false);
  });
  it("omits tools listed in disabledToolbarTools", () => {
    const manager = createBibleToolsManager({
      ...testBranding,
      disabledToolbarTools: ["open-discover", "share"],
    });

    const context = createContext();
    const ids = manager.getToolbarTools(context).map((tool) => tool.id);

    expect(ids).not.toContain("open-discover");
    expect(ids).not.toContain("share");
    expect(ids).toContain("previous-chapter");
    expect(manager.listQuickTools().map((tool) => tool.id)).not.toContain(
      "share"
    );
  });

  it("keeps all default tools when disabledToolbarTools is empty", () => {
    const context = createContext();

    const withNone = createBibleToolsManager(testBranding);
    const withSome = createBibleToolsManager({
      ...testBranding,
      disabledToolbarTools: ["open-discover"],
    });

    const withoutDisabled = withNone.getToolbarTools(context);
    const withDisabled = withSome.getToolbarTools(context);

    expect(withoutDisabled.length).toBe(withDisabled.length + 1);
  });

  it("registerVerseToolbarTool() registers a verse toolbar tool", () => {
    const manager = createBibleToolsManager(testBranding);
    const context = createContext();

    manager.registerVerseToolbarTool({
      id: CUSTOM_VERSE_TOOL_ID,
      priority: 10,
      title: "Custom Verse Tool",
      icon: () => <span>icon</span>,
      isVisible: () => true,
      isDisabled: () => false,
      onSelect: vi.fn(),
    });

    const tools = manager.getVerseToolbarTools(context);

    expect(tools.some((tool) => tool.id === CUSTOM_VERSE_TOOL_ID)).toBe(true);
  });

  it("unregisterVerseToolbarTool() removes a verse toolbar tool", () => {
    const manager = createBibleToolsManager(testBranding);
    const context = createContext();

    manager.registerVerseToolbarTool({
      id: CUSTOM_VERSE_TOOL_ID,
      priority: 10,
      title: "Custom Verse Tool",
      icon: () => <span>icon</span>,
      isVisible: () => true,
      onSelect: vi.fn(),
    });

    manager.unregisterVerseToolbarTool(CUSTOM_VERSE_TOOL_ID);

    const tools = manager.getVerseToolbarTools(context);

    expect(tools.some((tool) => tool.id === CUSTOM_VERSE_TOOL_ID)).toBe(false);
  });

  it("getVerseToolbarTools() returns visible mapped tools", () => {
    const manager = createBibleToolsManager(testBranding);
    const context = createContext();

    manager.registerVerseToolbarTool({
      id: CUSTOM_VERSE_TOOL_ID,
      priority: 10,
      title: "Custom Verse Tool",
      icon: () => <span>icon</span>,
      isVisible: () => true,
      isDisabled: () => true,
      onSelect: vi.fn(),
    });

    manager.registerVerseToolbarTool({
      id: `${CUSTOM_VERSE_TOOL_ID}-hidden`,
      priority: 11,
      title: "Hidden Verse Tool",
      icon: () => <span>icon</span>,
      isVisible: () => false,
      onSelect: vi.fn(),
    });

    const tools = manager.getVerseToolbarTools(context);

    const customTool = tools.find((tool) => tool.id === CUSTOM_VERSE_TOOL_ID);
    const hiddenTool = tools.find(
      (tool) => tool.id === `${CUSTOM_VERSE_TOOL_ID}-hidden`
    );
    expect(customTool).toBeDefined();
    expect(customTool?.visible.value).toBe(true);
    expect(customTool?.disabled.value).toBe(true);
    expect(hiddenTool).toBeDefined();
    expect(hiddenTool?.visible.value).toBe(false);

    manager.unregisterVerseToolbarTool(`${CUSTOM_VERSE_TOOL_ID}-hidden`);
  });

  it("getToolbarTools() resolves getItems() in declared order", () => {
    const manager = createBibleToolsManager(testBranding);
    const context = createContext();
    const firstItemOnSelect = vi.fn();
    const secondItemOnSelect = vi.fn();

    manager.registerToolbarTool({
      id: CUSTOM_ITEMS_TOOL_ID,
      priority: 50,
      title: "Custom Items Tool",
      icon: () => <span>icon</span>,
      getItems: () => [
        {
          id: "first-item",
          title: "First",
          icon: () => <span>first</span>,
          onSelect: firstItemOnSelect,
        },
        {
          id: "second-item",
          title: "Second",
          icon: () => <span>second</span>,
          onSelect: secondItemOnSelect,
        },
      ],
    });

    const tool = manager
      .getToolbarTools(context)
      .find((entry) => entry.id === CUSTOM_ITEMS_TOOL_ID);
    const items = tool?.getItems?.();

    expect(tool).toBeDefined();
    expect(items).toBeDefined();
    expect(items?.map((item) => item.id)).toEqual([
      "first-item",
      "second-item",
    ]);

    items?.[0]!.onSelect();
    items?.[1]!.onSelect();

    expect(firstItemOnSelect).toHaveBeenCalledTimes(1);
    expect(secondItemOnSelect).toHaveBeenCalledTimes(1);
  });

  it("registerToolbarTool() throws when both onSelect() and getItems() are provided", () => {
    const manager = createBibleToolsManager(testBranding);

    expect(() => {
      manager.registerToolbarTool({
        id: CUSTOM_ITEMS_TOOL_ID,
        priority: 50,
        title: "Custom Items Tool",
        icon: () => <span>icon</span>,
        onSelect: vi.fn(),
        getItems: () => [],
      });
    }).toThrow(
      `Tool "${CUSTOM_ITEMS_TOOL_ID}" cannot define both onSelect() and getItems().`
    );
  });

  it("tool getItems() throws when an item defines nested getItems()", () => {
    const manager = createBibleToolsManager(testBranding);
    const context = createContext();

    manager.registerToolbarTool({
      id: CUSTOM_ITEMS_TOOL_ID,
      priority: 50,
      title: "Custom Items Tool",
      icon: () => <span>icon</span>,
      getItems: () =>
        [
          {
            id: "nested-item",
            title: "Nested",
            icon: () => <span>nested</span>,
            onSelect: vi.fn(),
            getItems: () => [],
          },
        ] as any,
    });

    const tool = manager
      .getToolbarTools(context)
      .find((entry) => entry.id === CUSTOM_ITEMS_TOOL_ID);

    expect(() => tool?.getItems?.()).toThrow(
      `Tool item "nested-item" in "${CUSTOM_ITEMS_TOOL_ID}" cannot define getItems().`
    );
  });

  describe("getVerseImagePassage", () => {
    const verse = (
      number: number,
      text: string,
      chapterNumber = 23,
      title?: string
    ) => ({
      bookId: "PSA",
      chapterNumber,
      translationId: "BSB",
      verse: {
        type: "verse" as const,
        number,
        content: [...(title ? [{ text: title, descriptive: true }] : []), text],
      },
    });

    function passageOf(
      verses: ReturnType<typeof verse>[],
      translation: Record<string, unknown> | null = {
        id: "BSB",
        name: "Berean Standard Bible",
        shortName: "BSB",
        textDirection: "ltr",
        license: { attribution: "not-required", publicDomain: true },
      },
      /** The translation as the reader has it; null until its books load. */
      loadedTranslation: Record<string, unknown> | null = translation
    ) {
      return getVerseImagePassage({
        chapterData: signal({
          book: { id: "PSA", name: "Psalms" },
          translation,
        }),
        translation: signal(loadedTranslation),
        selectedVerses: signal(verses),
      } as unknown as BibleReadingState);
    }

    it("has the text, reference and translation of one verse", () => {
      expect(passageOf([verse(1, "The LORD is my shepherd;")])).toEqual({
        text: "The LORD is my shepherd;",
        reference: "Psalms 23:1 BSB",
        textDirection: "ltr",
        credit: null,
        fileName: "PSA-23-1",
      });
    });

    it("joins verses in a row, whatever order they were picked in", () => {
      expect(passageOf([verse(2, "Two."), verse(1, "One.")])).toMatchObject({
        text: "One. Two.",
        reference: "Psalms 23:1-2 BSB",
        fileName: "PSA-23-1-2",
      });
    });

    it("marks where verses were skipped", () => {
      expect(
        passageOf([verse(1, "One."), verse(2, "Two."), verse(4, "Four.")])
      ).toMatchObject({
        text: "One. Two. … Four.",
        reference: "Psalms 23:1-2, 4 BSB",
      });
    });

    it("names both chapters when the verses are in two", () => {
      expect(
        // Numbered as if one followed the other.
        passageOf([verse(2, "Next.", 24), verse(1, "Last.")])
      ).toMatchObject({
        text: "Last. … Next.",
        reference: "Psalms 23:1; 24:2 BSB",
      });
    });

    it("leaves a psalm's title out of its first verse", () => {
      expect(
        passageOf([
          verse(1, "The LORD is my shepherd;", 23, "A Psalm of David."),
        ])
      ).toMatchObject({
        text: "The LORD is my shepherd;",
        reference: "Psalms 23:1 BSB",
      });
    });

    it("keeps a title that is numbered as a verse of its own", () => {
      const title = verse(1, "", 51, "Dem Vorsänger. Ein Psalm Davids.");

      expect(passageOf([title])?.text).toBe("Dem Vorsänger. Ein Psalm Davids.");
      expect(
        passageOf([title, verse(2, "Sei mir gnädig, o Gott.", 51)])?.text
      ).toBe("Dem Vorsänger. Ein Psalm Davids. Sei mir gnädig, o Gott.");
    });

    it("doesn't put spaces between Chinese verses", () => {
      expect(
        passageOf([verse(1, "耶和華是我的牧者。"), verse(2, "他使我躺臥。")])
          ?.text
      ).toBe("耶和華是我的牧者。他使我躺臥。");
    });

    it("credits a translation whose license asks for it", () => {
      const translation = {
        name: "الترجمة العربية المشتركة",
        shortName: "GNA2025",
        textDirection: "rtl",
        license: { attribution: "required", publicDomain: false },
      };

      expect(
        passageOf([verse(1, "الرب راعي")], {
          ...translation,
          licenseNotice: " Bible Society in Lebanon ",
        })
      ).toMatchObject({
        credit: "Bible Society in Lebanon",
        textDirection: "rtl",
      });
      expect(passageOf([verse(1, "الرب راعي")], translation)?.credit).toBe(
        "الترجمة العربية المشتركة"
      );
    });

    it("credits a translation whose license isn't known", () => {
      expect(
        passageOf([verse(1, "One.")], { name: "NET Bible", shortName: "NETB" })
          ?.credit
      ).toBe("NET Bible");
    });

    it("has the credit, name and direction before the translation's books have loaded", () => {
      const translation = {
        name: "كتاب الحياة",
        shortName: "NAV",
        textDirection: "rtl",
        license: { attribution: "required", publicDomain: false },
      };

      expect(
        passageOf([verse(1, "الرب راعي")], translation, null)
      ).toMatchObject({
        reference: "Psalms 23:1 NAV",
        credit: "كتاب الحياة",
        textDirection: "rtl",
      });
    });

    it("credits the translation on screen while another one is loading", () => {
      expect(
        passageOf(
          [verse(1, "One.")],
          { name: "NET Bible", shortName: "NETB" },
          {
            name: "Berean Standard Bible",
            shortName: "BSB",
            license: { attribution: "not-required", publicDomain: true },
          }
        )
      ).toMatchObject({ reference: "Psalms 23:1 NETB", credit: "NET Bible" });
    });

    it("is null with nothing selected, or no words in what is", () => {
      expect(passageOf([])).toBeNull();
      expect(passageOf([verse(1, "")])).toBeNull();
    });
  });

  describe("share-verse sheet", () => {
    function createVerseContext(
      overrides?: Partial<BibleReadingState>
    ): BibleToolContext {
      return {
        ...createContext(),
        modals: {
          openModal: vi.fn().mockReturnValue("modal-1"),
          closeModal: vi.fn(),
        } as any,
        app: {
          getPassageShareTitle: () => "Psalms 2 NIV | Seed Bible",
        } as any,
        readingState: {
          chapterData: signal({
            book: { id: "PSA", name: "Psalms" },
          }),
          loading: signal(false),
          translation: signal({ id: "NIV" }),
          bookId: signal("PSA"),
          chapterNumber: signal(2),
          selectedVerses: signal([
            {
              bookId: "PSA",
              chapterNumber: 2,
              translationId: "NIV",
              verse: {
                number: 2,
                content: [
                  "The kings of the earth take their stand ",
                  "and the rulers gather together, ",
                  "against the LORD ",
                  "and against His Anointed One:",
                ],
              },
            },
          ]),
          clearSelectedVerses: vi.fn(),
          loadPreviousChapter: vi.fn(),
          loadNextChapter: vi.fn(),
          ...overrides,
        } as any,
      };
    }

    beforeAll(async () => {
      await i18next.init({ lng: "en", fallbackLng: "en", resources: {} });
    });

    beforeEach(() => {
      (window.navigator as any).clipboard = {
        writeText: vi.fn().mockResolvedValue(undefined),
      };
      (window.navigator as any).share = vi.fn();
    });

    function openVerseShareSheet(context: BibleToolContext) {
      createBibleToolsManager(testBranding)
        .getVerseToolbarTools(context)
        .find((t) => t.id === "share-verse")
        ?.onSelect();
      const openModal = (context.modals as any).openModal;
      return openModal.mock.calls[0][0].content().props;
    }

    it("Copy puts the verse text, with the full book name, ahead of the link", async () => {
      const context = createVerseContext();
      const sheet = openVerseShareSheet(context);

      await sheet.onShareLink();

      expect(window.navigator.clipboard.writeText).toHaveBeenCalledWith(
        `The kings of the earth take their stand and the rulers gather together, against the LORD and against His Anointed One: (Psalms 2:2)\n\n${sheet.shareUrl.href}`
      );
      expect(context.toast).toHaveBeenCalledWith("Copied");
      expect((context.modals as any).closeModal).toHaveBeenCalledWith(
        "modal-1"
      );
    });

    it("opens the image editor with the selected verses, though the toolbar has cleared them", async () => {
      const modals = createModalManager();
      const context = { ...createVerseContext(), modals };
      createBibleToolsManager(testBranding)
        .getVerseToolbarTools(context)
        .find((t) => t.id === "share-verse")
        ?.onSelect();
      const sheet = modals.modals.value[0]!.content({} as never) as any;
      context.readingState.selectedVerses.value = [];

      await sheet.props.onShareAsImage();

      expect(modals.modals.value).toHaveLength(1);
      const editor = modals.modals.value[0]!.content({} as never) as any;
      expect(editor.props.passage).toMatchObject({
        text: "The kings of the earth take their stand and the rulers gather together, against the LORD and against His Anointed One:",
        reference: "Psalms 2:2",
      });
    });

    it("gives the image editor the person's images, and a way to delete them", async () => {
      const modals = createModalManager();
      const gallery = {
        userId: signal("user-1"),
        photos: signal([]),
        savePhoto: vi.fn(),
        rememberPhoto: vi.fn(),
        readPhoto: vi.fn(),
        deletePhoto: vi.fn(),
      };
      const covers = { clearHeroImage: vi.fn() };
      const context = {
        ...createVerseContext(),
        modals,
        gallery,
        playlists: {
          ...covers,
          userPlaylists: signal([]),
          editingPlaylist: signal(null),
        } as never,
        readingPlans: {
          ...covers,
          userReadingPlans: signal([]),
          editingReadingPlan: signal(null),
        } as never,
      };
      createBibleToolsManager(testBranding)
        .getVerseToolbarTools(context)
        .find((t) => t.id === "share-verse")
        ?.onSelect();
      const sheet = modals.modals.value[0]!.content({} as never) as any;
      await sheet.props.onShareAsImage();

      const editor = modals.modals.value[0]!.content({} as never) as any;
      expect(editor.props.library).toBe(gallery);
      editor.props.onDeletePhoto({ id: "photo_1", url: "u", createdAtMs: 1 });
      expect(modals.modals.value.at(-1)!.id).toBe(
        "delete-image-confirm-photo_1"
      );
    });

    it("names a single verse on Copy", () => {
      const sheet = openVerseShareSheet(createVerseContext());

      expect(sheet.copyTitle).toBe("Copy verse");
    });

    it("names several verses on Copy", () => {
      const context = createVerseContext();
      const [verse] = context.readingState.selectedVerses.value;
      context.readingState.selectedVerses.value = [
        verse!,
        {
          ...verse!,
          verse: {
            type: "verse",
            number: 3,
            content: ["Let us break their chains"],
          },
        },
      ];
      const sheet = openVerseShareSheet(context);

      expect(sheet.copyTitle).toBe("Copy verses");
    });

    it("Copy still copies the verses after the toolbar clears the selection", async () => {
      const context = createVerseContext();
      const sheet = openVerseShareSheet(context);

      context.readingState.selectedVerses.value = [];
      await sheet.onShareLink();

      expect(window.navigator.clipboard.writeText).toHaveBeenCalledWith(
        expect.stringContaining("(Psalms 2:2)\n\n")
      );
    });

    it("Copy keeps the sheet open and doesn't say Copied when the clipboard refuses", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      (window.navigator as any).clipboard.writeText = vi
        .fn()
        .mockRejectedValue(new Error("denied"));
      const context = createVerseContext();
      const sheet = openVerseShareSheet(context);

      await sheet.onShareLink();

      expect(context.toast).toHaveBeenCalledWith(
        "Couldn't copy to your clipboard."
      );
      expect(context.toast).not.toHaveBeenCalledWith("Copied");
      expect((context.modals as any).closeModal).not.toHaveBeenCalled();
    });

    it("Copy copies only the link on a sheet opened without verse text", async () => {
      const context = createVerseContext();
      openShareModal(context, new URL("https://example.com/passage"));
      const sheet = (context.modals as any).openModal.mock.calls[0][0].content()
        .props;

      await sheet.onShareLink();

      expect(window.navigator.clipboard.writeText).toHaveBeenCalledWith(
        "https://example.com/passage"
      );
    });

    it("Copy falls back to the book ID when chapter data is unavailable", async () => {
      const context = createVerseContext({
        chapterData: signal(null),
      });
      const sheet = openVerseShareSheet(context);

      await sheet.onShareLink();

      expect(window.navigator.clipboard.writeText).toHaveBeenCalledWith(
        expect.stringContaining("(PSA 2:2)\n\n")
      );
    });

    it("Copy collapses whitespace around non-text parts and poem FormattedText", async () => {
      const context = createVerseContext({
        chapterData: signal({
          book: { id: "GEN", name: "Genesis" },
        } as BibleReadingState["chapterData"]["value"]),
        selectedVerses: signal([
          {
            bookId: "GEN",
            chapterNumber: 1,
            translationId: "BSB",
            verse: {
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
          },
          {
            bookId: "GEN",
            chapterNumber: 1,
            translationId: "BSB",
            verse: {
              type: "verse",
              number: 2,
              content: [
                { text: "Poetry A", poem: 2 },
                { lineBreak: true },
                { text: "Poetry B", poem: 1 },
              ],
            },
          },
        ]),
      });
      const sheet = openVerseShareSheet(context);

      await sheet.onShareLink();

      expect(window.navigator.clipboard.writeText).toHaveBeenCalledWith(
        `In the beginning I am the light God created. Poetry A Poetry B (Genesis 1:1-2)\n\n${sheet.shareUrl.href}`
      );
    });

    it("share-verse uses the full book name instead of the book ID", () => {
      const manager = createBibleToolsManager(testBranding);
      const context = createVerseContext();

      const tool = manager
        .getVerseToolbarTools(context)
        .find((t) => t.id === "share-verse");

      tool?.onSelect();

      const openModal = (context.modals as any).openModal;
      expect(openModal).toHaveBeenCalledTimes(1);

      const shareModal = openModal.mock.calls[0][0].content();
      shareModal.props.onShareVia();

      expect(window.navigator.share).toHaveBeenCalledWith(
        expect.objectContaining({
          text: expect.stringContaining("(Psalms 2:2)"),
        })
      );
      expect(window.navigator.share).toHaveBeenCalledWith(
        expect.objectContaining({
          text: expect.not.stringContaining("(PSA 2:2)"),
        })
      );
    });
  });

  describe("ask-ai verse tool", () => {
    const selectedVerse = {
      bookId: "PSA",
      chapterNumber: 2,
      translationId: "NIV",
      verse: {
        number: 2,
        content: [
          "The kings of the earth take their stand ",
          "and the rulers gather together, ",
          "against the LORD ",
          "and against His Anointed One:",
        ],
      },
    };

    function createAskAiContext(
      chats: ReturnType<typeof createMockChats>,
      readingOverrides?: Record<string, unknown>
    ) {
      return {
        ...createContext({ chats }),
        readingState: {
          chapterData: signal({
            book: { id: "PSA", name: "Psalms" },
          }),
          loading: signal(false),
          translation: signal({ id: "NIV", shortName: "NIV" }),
          bookId: signal("PSA"),
          chapterNumber: signal(2),
          selectedVerses: signal([selectedVerse]),
          clearSelectedVerses: vi.fn(),
          loadPreviousChapter: vi.fn(),
          loadNextChapter: vi.fn(),
          ...readingOverrides,
        } as any,
      };
    }

    function getAskAiTool(context: ReturnType<typeof createAskAiContext>) {
      return createBibleToolsManager(testBranding)
        .getVerseToolbarTools(context)
        .find((tool) => tool.id === "ask-ai");
    }

    it("is listed among verse toolbar tools", () => {
      const manager = createBibleToolsManager(testBranding);
      const listed = manager.listVerseToolbarTools();
      expect(listed.some((tool) => tool.id === "ask-ai")).toBe(true);
      expect(listed.find((tool) => tool.id === "ask-ai")?.title).toEqual({
        key: "ask-ai",
        defaultValue: "Ask AI",
      });
    });

    it("is hidden when no AI providers are registered", () => {
      const context = createAskAiContext(createMockChats());
      expect(getAskAiTool(context)?.visible.value).toBe(false);
    });

    it("is hidden when no verses are selected, even if providers exist", () => {
      const context = createAskAiContext(
        createMockChats({
          providers: [{ id: "apologist", name: "Apologist" }],
        }),
        { selectedVerses: signal([]) }
      );
      expect(getAskAiTool(context)?.visible.value).toBe(false);
    });

    it("is visible when verses are selected and at least one provider exists", () => {
      const context = createAskAiContext(
        createMockChats({ providers: [{ id: "apologist", name: "Apologist" }] })
      );
      expect(getAskAiTool(context)?.visible.value).toBe(true);
    });

    it("returns no picker items when only one agent is available", () => {
      const context = createAskAiContext(
        createMockChats({ providers: [{ id: "apologist", name: "Apologist" }] })
      );
      expect(getAskAiTool(context)?.getItems?.()).toEqual([]);
    });

    it("opens a chat for the only available agent, prefills verses with two newlines, and clears the selection", async () => {
      const chats = createMockChats({
        providers: [{ id: "apologist", name: "Apologist" }],
      });
      const context = createAskAiContext(chats);
      const openChat = vi.fn();
      context.openChat = openChat;

      getAskAiTool(context)?.onSelect();
      await Promise.resolve();

      expect(chats.createLocalSession).toHaveBeenCalledTimes(1);
      expect(chats.addParticipant).toHaveBeenCalledWith("apologist");
      expect(chats.selectChat).toHaveBeenCalledWith("ask-ai-chat");
      expect(openChat).toHaveBeenCalledTimes(1);
      expect(chats.composerDraft.value).toBe(
        `${formatSelectedVerses(context.readingState)}\n\n`
      );
    });

    it("does nothing when the single-agent shortcut is invoked with no selected verses", () => {
      const chats = createMockChats({
        providers: [{ id: "apologist", name: "Apologist" }],
      });
      const context = createAskAiContext(chats, {
        selectedVerses: signal([]),
      });

      getAskAiTool(context)?.onSelect();

      expect(chats.createLocalSession).not.toHaveBeenCalled();
      expect(chats.selectChat).not.toHaveBeenCalled();
      expect(chats.composerDraft.value).toBe("");
      expect(context.readingState.clearSelectedVerses).not.toHaveBeenCalled();
    });

    it("does nothing when the single-agent shortcut is invoked with multiple agents", () => {
      const chats = createMockChats({
        providers: [
          { id: "apologist", name: "Apologist" },
          { id: "scholar", name: "Scholar" },
        ],
      });
      const context = createAskAiContext(chats);

      getAskAiTool(context)?.onSelect();

      expect(chats.createLocalSession).not.toHaveBeenCalled();
      expect(chats.selectChat).not.toHaveBeenCalled();
    });

    it("does nothing when the only provider disappears before the tool is used", () => {
      const chats = createMockChats({
        providers: [{ id: "apologist", name: "Apologist" }],
      });
      const context = createAskAiContext(chats);
      const tool = getAskAiTool(context);
      chats.providers.value = [];

      tool?.onSelect();

      expect(chats.createLocalSession).not.toHaveBeenCalled();
      expect(chats.composerDraft.value).toBe("");
    });

    it("lists each available agent when more than one is registered", () => {
      const context = createAskAiContext(
        createMockChats({
          providers: [
            { id: "apologist", name: "Apologist" },
            { id: "scholar", name: "Scholar" },
          ],
        })
      );

      const items = getAskAiTool(context)?.getItems?.() ?? [];
      expect(items.map((item) => item.id)).toEqual([
        "ask-ai-apologist",
        "ask-ai-scholar",
      ]);
      expect(items.map((item) => item.title)).toEqual(["Apologist", "Scholar"]);
    });

    it("opens a chat for the agent chosen from the picker", async () => {
      const chats = createMockChats({
        providers: [
          { id: "apologist", name: "Apologist" },
          { id: "scholar", name: "Scholar" },
        ],
      });
      const context = createAskAiContext(chats);
      const openChat = vi.fn();
      context.openChat = openChat;

      const scholarItem = getAskAiTool(context)
        ?.getItems?.()
        .find((item) => item.id === "ask-ai-scholar");
      scholarItem?.onSelect();
      await Promise.resolve();

      expect(chats.createLocalSession).toHaveBeenCalledTimes(1);
      expect(chats.addParticipant).toHaveBeenCalledWith("scholar");
      expect(chats.addParticipant).not.toHaveBeenCalledWith("apologist");
      expect(chats.selectChat).toHaveBeenCalledWith("ask-ai-chat");
      expect(openChat).toHaveBeenCalledTimes(1);
      expect(chats.composerDraft.value).toBe(
        `${formatSelectedVerses(context.readingState)}\n\n`
      );
    });

    it("does nothing if the chosen provider is removed before the picker item is used", () => {
      const chats = createMockChats({
        providers: [
          { id: "apologist", name: "Apologist" },
          { id: "scholar", name: "Scholar" },
        ],
      });
      const context = createAskAiContext(chats);
      const scholarItem = getAskAiTool(context)
        ?.getItems?.()
        .find((item) => item.id === "ask-ai-scholar");

      chats.providers.value = [{ id: "apologist", name: "Apologist" } as any];
      scholarItem?.onSelect();

      expect(chats.createLocalSession).not.toHaveBeenCalled();
      expect(chats.composerDraft.value).toBe("");
    });

    it("reuses the most recent local chat that already includes the chosen agent", async () => {
      const addParticipant = vi.fn();
      const olderChat = {
        id: "older-apologist-chat",
        addParticipant: vi.fn(),
        participants: signal([
          { isSelf: true, isAI: false, isRemote: false },
          { isAI: true, isRemote: false, providerId: "apologist" },
        ]),
      };
      const recentChat = {
        id: "recent-apologist-chat",
        addParticipant,
        participants: signal([
          { isSelf: true, isAI: false, isRemote: false },
          { isAI: true, isRemote: false, providerId: "apologist" },
        ]),
      };
      const chats = createMockChats({
        providers: [{ id: "apologist", name: "Apologist" }],
        chats: [olderChat, recentChat],
      });
      const context = createAskAiContext(chats);

      getAskAiTool(context)?.onSelect();
      await Promise.resolve();

      expect(chats.createLocalSession).not.toHaveBeenCalled();
      expect(addParticipant).toHaveBeenCalledWith("apologist");
      expect(chats.selectChat).toHaveBeenCalledWith("recent-apologist-chat");
    });

    it("does not reuse a shared chat or a local chat for a different agent", async () => {
      const sharedChat = {
        id: "shared-chat",
        isShared: true,
        addParticipant: vi.fn(),
        participants: signal([
          { isSelf: true, isAI: false, isRemote: false },
          { isAI: true, isRemote: true, providerId: "apologist" },
        ]),
      };
      const otherAgentChat = {
        id: "scholar-chat",
        addParticipant: vi.fn(),
        participants: signal([
          { isSelf: true, isAI: false, isRemote: false },
          { isAI: true, isRemote: false, providerId: "scholar" },
        ]),
      };
      const chats = createMockChats({
        providers: [{ id: "apologist", name: "Apologist" }],
        chats: [sharedChat, otherAgentChat],
      });
      const context = createAskAiContext(chats);

      getAskAiTool(context)?.onSelect();
      await Promise.resolve();

      expect(chats.createLocalSession).toHaveBeenCalledTimes(1);
      expect(chats.selectChat).toHaveBeenCalledWith("ask-ai-chat");
      expect(sharedChat.addParticipant).not.toHaveBeenCalled();
      expect(otherAgentChat.addParticipant).not.toHaveBeenCalled();
    });

    it("still creates the chat and prefills the draft when openChat is missing", async () => {
      const chats = createMockChats({
        providers: [{ id: "apologist", name: "Apologist" }],
      });
      const context = createAskAiContext(chats);
      delete (context as { openChat?: unknown }).openChat;

      getAskAiTool(context)?.onSelect();
      await Promise.resolve();

      expect(chats.createLocalSession).toHaveBeenCalledTimes(1);
      expect(chats.selectChat).toHaveBeenCalledWith("ask-ai-chat");
      expect(chats.composerDraft.value).toContain("\n\n");
    });

    it("does not throw when the chats mock is missing createLocalSession and composerDraft", () => {
      const context = createAskAiContext({
        chats: signal([]),
        providers: signal([{ id: "apologist", name: "Apologist" }]),
        selectChat: vi.fn(),
      } as any);

      expect(() => getAskAiTool(context)?.onSelect()).not.toThrow();
    });

    it("prefills consecutive verses as one block, then two newlines", () => {
      const chats = createMockChats({
        providers: [{ id: "apologist", name: "Apologist" }],
      });
      const context = createAskAiContext(chats, {
        selectedVerses: signal([
          {
            bookId: "GEN",
            chapterNumber: 1,
            verse: {
              type: "verse",
              number: 1,
              content: [
                "In the beginning God created the heavens and the earth.",
              ],
            },
          },
          {
            bookId: "GEN",
            chapterNumber: 1,
            verse: {
              type: "verse",
              number: 2,
              content: ["Now the earth was formless and empty."],
            },
          },
        ]),
        chapterData: signal({ book: { id: "GEN", name: "Genesis" } }),
        translation: signal({ shortName: "NIV" }),
      });

      getAskAiTool(context)?.onSelect();

      expect(chats.composerDraft.value).toBe(
        "In the beginning God created the heavens and the earth. Now the earth was formless and empty. (Genesis 1:1-2 NIV)\n\n"
      );
    });

    it("keeps blank lines between non-consecutive verse groups and still adds two trailing newlines", () => {
      const chats = createMockChats({
        providers: [{ id: "apologist", name: "Apologist" }],
      });
      const context = createAskAiContext(chats, {
        selectedVerses: signal([
          {
            bookId: "GEN",
            chapterNumber: 1,
            verse: {
              type: "verse",
              number: 1,
              content: [
                "In the beginning God created the heavens and the earth.",
              ],
            },
          },
          {
            bookId: "GEN",
            chapterNumber: 1,
            verse: {
              type: "verse",
              number: 3,
              content: ["And God said, Let there be light."],
            },
          },
        ]),
        chapterData: signal({ book: { id: "GEN", name: "Genesis" } }),
        translation: signal({ shortName: "NIV" }),
      });

      getAskAiTool(context)?.onSelect();

      expect(chats.composerDraft.value).toBe(
        "In the beginning God created the heavens and the earth. (Genesis 1:1 NIV)\n\nAnd God said, Let there be light. (Genesis 1:3 NIV)\n\n"
      );
    });
  });

  describe("formatSelectedVerses", () => {
    function createReadingState(
      selectedVerses: any[],
      overrides?: Partial<BibleReadingState>
    ) {
      return {
        selectedVerses: signal(selectedVerses),
        chapterData: signal({
          book: {
            id: "GEN",
            name: "Genesis",
          },
        } as BibleReadingState["chapterData"]["value"]),
        translation: signal({
          shortName: "NIV",
        }),
        ...overrides,
      } as BibleReadingState;
    }

    it("formats a single verse with the reference at the end", () => {
      const state = createReadingState([
        {
          bookId: "GEN",
          chapterNumber: 1,
          verse: {
            type: "verse",
            number: 1,
            content: [
              "In the beginning God created the heavens and the earth.",
            ],
          },
        },
      ]);

      expect(formatSelectedVerses(state)).toBe(
        "In the beginning God created the heavens and the earth. (Genesis 1:1 NIV)"
      );
    });

    it("formats three consecutive verses with one reference", () => {
      const state = createReadingState([
        {
          bookId: "GEN",
          chapterNumber: 2,
          verse: {
            type: "verse",
            number: 4,
            content: [
              "This is the account of the heavens and the earth when they were created.",
            ],
          },
        },
        {
          bookId: "GEN",
          chapterNumber: 2,
          verse: {
            type: "verse",
            number: 5,
            content: [
              "Now no shrub of the field had yet appeared on the earth.",
            ],
          },
        },
        {
          bookId: "GEN",
          chapterNumber: 2,
          verse: {
            type: "verse",
            number: 6,
            content: [
              "But springs welled up from the earth and watered the whole surface of the ground.",
            ],
          },
        },
      ]);

      expect(formatSelectedVerses(state)).toBe(
        "This is the account of the heavens and the earth when they were created. Now no shrub of the field had yet appeared on the earth. But springs welled up from the earth and watered the whole surface of the ground. (Genesis 2:4-6 NIV)"
      );
    });

    it("formats non-consecutive verses into separate groups", () => {
      const state = createReadingState([
        {
          bookId: "GEN",
          chapterNumber: 2,
          verse: {
            type: "verse",
            number: 4,
            content: [
              "This is the account of the heavens and the earth when they were created.",
            ],
          },
        },
        {
          bookId: "GEN",
          chapterNumber: 2,
          verse: {
            type: "verse",
            number: 8,
            content: [
              "And the LORD God planted a garden in Eden, in the east, where He placed the man He had formed.",
            ],
          },
        },
      ]);

      expect(formatSelectedVerses(state)).toBe(
        "This is the account of the heavens and the earth when they were created. (Genesis 2:4 NIV)\n\nAnd the LORD God planted a garden in Eden, in the east, where He placed the man He had formed. (Genesis 2:8 NIV)"
      );
    });

    it("gives verses from two chapters a reference each, even when their numbers follow on", () => {
      const verse = (chapterNumber: number, number: number, text: string) => ({
        bookId: "GEN",
        chapterNumber,
        verse: { type: "verse" as const, number, content: [text] },
      });

      expect(
        formatSelectedVerses(
          createReadingState([verse(2, 1, "One."), verse(3, 2, "Two.")])
        )
      ).toBe("One. (Genesis 2:1 NIV)\n\nTwo. (Genesis 3:2 NIV)");
    });

    it("formats poem lines like regular text", () => {
      const state = createReadingState(
        [
          {
            bookId: "PSA",
            chapterNumber: 23,
            verse: {
              type: "verse",
              number: 1,
              content: [
                { text: "The LORD is my shepherd,", poem: 1 },
                { lineBreak: true },
                { text: "I shall not want.", poem: 2 },
              ],
            },
          },
        ],
        {
          chapterData: signal({
            book: {
              id: "PSA",
              name: "Psalms",
            },
          } as BibleReadingState["chapterData"]["value"]),
        }
      );

      expect(formatSelectedVerses(state)).toBe(
        "The LORD is my shepherd, I shall not want. (Psalms 23:1 NIV)"
      );
    });

    it("does not introduce extra or missing spaces for poem lines", () => {
      const state = createReadingState(
        [
          {
            bookId: "PSA",
            chapterNumber: 1,
            verse: {
              type: "verse",
              number: 1,
              content: [
                "Blessed ",
                { text: "is the man", poem: 1 },
                { lineBreak: true },
                { text: "who walks not.", poem: 2 },
              ],
            },
          },
        ],
        {
          chapterData: signal({
            book: {
              id: "PSA",
              name: "Psalms",
            },
          } as BibleReadingState["chapterData"]["value"]),
        }
      );

      expect(formatSelectedVerses(state)).toBe(
        "Blessed is the man who walks not. (Psalms 1:1 NIV)"
      );
    });

    it("formats non-English text correctly", () => {
      const state = createReadingState(
        [
          {
            bookId: "GEN",
            chapterNumber: 1,
            verse: {
              type: "verse",
              number: 1,
              content: ["En el principio creó Dios los cielos y la tierra."],
            },
          },
        ],
        {
          chapterData: signal({
            book: {
              id: "GEN",
              name: "Génesis",
            },
          } as BibleReadingState["chapterData"]["value"]),
          translation: signal({
            shortName: "NIV",
          } as BibleReadingState["translation"]["value"]),
        }
      );

      expect(formatSelectedVerses(state)).toBe(
        "En el principio creó Dios los cielos y la tierra. (Génesis 1:1 NIV)"
      );
    });

    it("formats RTL languages correctly", () => {
      const state = createReadingState(
        [
          {
            bookId: "GEN",
            chapterNumber: 1,
            verse: {
              type: "verse",
              number: 1,
              content: [
                "فِي الْبَدْءِ خَلَقَ اللَّهُ السَّمَاوَاتِ وَالْأَرْضَ.",
              ],
            },
          },
        ],
        {
          chapterData: signal({
            book: {
              id: "GEN",
              name: "التكوين",
            },
          } as BibleReadingState["chapterData"]["value"]),
          translation: signal({
            shortName: "NIV",
          } as BibleReadingState["translation"]["value"]),
        }
      );

      expect(formatSelectedVerses(state)).toBe(
        "فِي الْبَدْءِ خَلَقَ اللَّهُ السَّمَاوَاتِ وَالْأَرْضَ. (التكوين 1:1 NIV)"
      );
    });

    it("returns an empty string when there are no selected verses", () => {
      const state = createReadingState([]);

      expect(formatSelectedVerses(state)).toBe("");
    });
  });

  describe("extractVerseContentText", () => {
    it("joins plain strings and formatted text", () => {
      expect(
        extractContentText([
          "In the beginning",
          { text: "was the Word", wordsOfJesus: true },
        ])
      ).toBe("In the beginning was the Word");
    });

    it("drops parts that carry no text of their own", () => {
      expect(
        extractContentText([
          "Jesus wept",
          { noteId: 0 },
          { lineBreak: true },
        ] as never)
      ).toBe("Jesus wept");
    });

    it("collapses whitespace and tightens spacing before punctuation", () => {
      expect(extractContentText(["Hello", ",", "world", "."])).toBe(
        "Hello, world."
      );
    });

    it("returns an empty string for empty content", () => {
      expect(extractContentText([])).toBe("");
    });
  });

  describe("open-chat tool visibility", () => {
    it("is invisible when there are no providers and no chats", () => {
      const manager = createBibleToolsManager(testBranding);
      const context = createContext();

      const tool = manager
        .getToolbarTools(context)
        .find((t) => t.id === "open-chat");

      expect(tool).toBeDefined();
      expect(tool?.visible.value).toBe(false);
    });

    it("is visible when there are providers", () => {
      const manager = createBibleToolsManager(testBranding);
      const context = createContext({
        chats: createMockChats({ providers: [{ id: "provider-1" }] }),
      });

      const tool = manager
        .getToolbarTools(context)
        .find((t) => t.id === "open-chat");

      expect(tool).toBeDefined();
      expect(tool?.visible.value).toBe(true);
    });

    it("is visible when there are chats", () => {
      const manager = createBibleToolsManager(testBranding);
      const context = createContext({
        chats: createMockChats({ chats: [{ id: "chat-1" }] }),
      });

      const tool = manager
        .getToolbarTools(context)
        .find((t) => t.id === "open-chat");

      expect(tool).toBeDefined();
      expect(tool?.visible.value).toBe(true);
    });
  });

  describe("Discover toolbar tool", () => {
    it("is the only way into search: there's no separate Search tool", () => {
      const ids = createBibleToolsManager(testBranding)
        .getToolbarTools(createContext())
        .map((tool) => tool.id);

      expect(ids).toContain("open-discover");
      expect(ids).not.toContain("open-search");
    });

    it("toggles Discover search where the surface can, and otherwise opens it", () => {
      const manager = createBibleToolsManager(testBranding);
      const toggleSearch = vi.fn();
      const withToggle = createContext({ toggleSearch });
      manager
        .getToolbarTools(withToggle)
        .find((tool) => tool.id === "open-discover")
        ?.onSelect();
      expect(toggleSearch).toHaveBeenCalledTimes(1);
      expect(withToggle.openSearch).not.toHaveBeenCalled();

      const withoutToggle = createContext();
      manager
        .getToolbarTools(withoutToggle)
        .find((tool) => tool.id === "open-discover")
        ?.onSelect();
      expect(withoutToggle.openSearch).toHaveBeenCalledTimes(1);
    });
  });

  // The compact panel's own X and the Discover popup's button show and hide
  // it now, so the reader header no longer carries a Discover button.
  it("doesn't put a Discover button in the reader's header", () => {
    const manager = createBibleToolsManager(testBranding);
    const ids = manager
      .getQuickTools(createQuickToolContext())
      .map((tool) => tool.id);

    expect(ids).not.toContain("discover-content-panel");
  });

  describe("next-item tool while a playlist plays", () => {
    const items: PlaylistItemData[] = [
      { type: "html", html: "a" },
      { type: "html", html: "b" },
    ];

    async function nextItemToolOnLastItem(recordName?: string) {
      const onFinish = vi.fn();
      const playing = createPlayingState(
        [
          {
            id: "playlist-1",
            title: "The Love of Jesus",
            description: null,
            items,
            ...(recordName ? { recordName } : {}),
          },
        ],
        null,
        onFinish
      );
      await playing.jumpTo(items.length - 1);
      const context = createContext({
        playlists: { playing: signal(playing) } as any,
      });
      const tool = createBibleToolsManager(testBranding)
        .getToolbarTools(context)
        .find((t) => t.id === "next-item");
      return { tool, onFinish };
    }

    it("stays enabled on a saved playlist's last item and finishes the playlist", async () => {
      const { tool, onFinish } = await nextItemToolOnLastItem("user-1");

      expect(tool?.disabled.value).toBe(false);
      await tool?.onSelect();
      expect(onFinish).toHaveBeenCalledTimes(1);
    });

    it("is disabled on the last item of a queue with no saved playlist", async () => {
      const { tool } = await nextItemToolOnLastItem();

      expect(tool?.disabled.value).toBe(true);
    });
  });

  describe("chapter navigation tools stay enabled while loading (#1414)", () => {
    function createNavigableContext(): ReturnType<typeof createContext> {
      const context = createContext();
      (context.readingState as any).chapterData = signal({
        previousChapterApiLink: "/api/AAB/GEN/1.json",
        nextChapterApiLink: "/api/AAB/GEN/3.json",
      });
      (context.readingState as any).hasNext = signal(true);
      (context.readingState as any).hasPrevious = signal(true);
      // Replaced rather than assigned to: `loading` is a `ReadonlySignal`
      // derived from the in-flight request count, so it has no setter.
      (context.readingState as any).loading = signal(true);
      return context;
    }

    it("does not disable previous-chapter while a request is in flight", () => {
      const manager = createBibleToolsManager(testBranding);
      const context = createNavigableContext();

      const tool = manager
        .getToolbarTools(context)
        .find((t) => t.id === "previous-chapter");

      expect(tool).toBeDefined();
      expect(tool?.disabled.value).toBe(false);
    });

    it("does not disable next-chapter while a request is in flight", () => {
      const manager = createBibleToolsManager(testBranding);
      const context = createNavigableContext();

      const tool = manager
        .getToolbarTools(context)
        .find((t) => t.id === "next-chapter");

      expect(tool).toBeDefined();
      expect(tool?.disabled.value).toBe(false);
    });

    it("does not disable open-selector while a request is in flight", () => {
      const manager = createBibleToolsManager(testBranding);
      const context = createNavigableContext();

      const tool = manager
        .getToolbarTools(context)
        .find((t) => t.id === "open-selector");

      expect(tool).toBeDefined();
      expect(tool?.disabled.value).toBe(false);
    });
  });

  describe("chapter navigation tool hrefs", () => {
    function createLinkableContext(
      overrides: Partial<BibleToolContext> = {}
    ): BibleToolContext {
      const context = createContext();
      (context.readingState as any).translation = signal({
        id: "BSB",
        language: "eng",
      });
      (context.readingState as any).nextChapterPosition = signal({
        translationId: "BSB",
        bookId: "JHN",
        chapterNumber: 4,
      });
      (context.readingState as any).previousChapterPosition = signal({
        translationId: "BSB",
        bookId: "JHN",
        chapterNumber: 2,
      });
      return { ...context, ...overrides };
    }

    function hrefOf(context: BibleToolContext, toolId: string) {
      return (
        createBibleToolsManager()
          .getToolbarTools(context)
          .find((t) => t.id === toolId)?.href.value ?? null
      );
    }

    it("gives the chapter tools canonical addresses", () => {
      const context = createLinkableContext();

      expect(hrefOf(context, "next-chapter")).toBe("/en/BSB/john/4");
      expect(hrefOf(context, "previous-chapter")).toBe("/en/BSB/john/2");
    });

    it("keeps the deployment path prefix", () => {
      const context = createLinkableContext({
        navigation: { basePath: "/b/some-branch" } as any,
      });

      expect(hrefOf(context, "next-chapter")).toBe(
        "/b/some-branch/en/BSB/john/4"
      );
    });

    it("has no href when the adjacent chapter cannot be named", () => {
      const context = createLinkableContext();
      (context.readingState as any).nextChapterPosition = signal(null);

      expect(hrefOf(context, "next-chapter")).toBeNull();
    });

    it("follows the translation's language, not the interface's", () => {
      const context = createLinkableContext();
      (context.readingState as any).translation = signal({
        id: "spa_onbv",
        language: "spa",
      });
      (context.readingState as any).nextChapterPosition = signal({
        translationId: "spa_onbv",
        bookId: "JHN",
        chapterNumber: 4,
      });

      // Same rule as `canonicalUrl`: a Spanish translation read through an
      // English interface is still the Spanish page, so the link points there
      // rather than at a URL that would redirect.
      expect(hrefOf(context, "next-chapter")).toBe("/es/spa_onbv/john/4");
    });

    it("uses the translation's full address for a custom endpoint", () => {
      // `buildTranslationId` is a no-op for official translations but expands a
      // custom-endpoint one into its full URL. `canonicalUrl` applies it, so
      // these links have to as well — otherwise a custom translation's next
      // chapter link would name an id the canonical tag disowns.
      const context = createLinkableContext({
        data: {
          buildTranslationId: (id: string) =>
            `https://custom.example/api/${id}/books.json`,
        } as any,
      });

      expect(hrefOf(context, "next-chapter")).toBe(
        `/en/${encodeURIComponent("https://custom.example/api/BSB/books.json")}/john/4`
      );
    });

    it("leaves tools that only act without an href", () => {
      const context = createLinkableContext();

      expect(hrefOf(context, "open-selector")).toBeNull();
      expect(hrefOf(context, "open-discover")).toBeNull();
    });

    it("falls back to a button while in a shared session", () => {
      // A bare path drops `?sessionId=`, which is what keeps a reader in a
      // shared session — so a real href here would silently open a
      // middle-clicked "Next Chapter" (or a copied link) outside the
      // session it was clicked from. A session is never being crawled, so
      // there's nothing to lose by falling back, same as an unnamed position.
      const context = createLinkableContext({
        sharedSession: {} as any,
      });

      expect(hrefOf(context, "next-chapter")).toBeNull();
      expect(hrefOf(context, "previous-chapter")).toBeNull();
    });
  });

  describe("share tool surfaces", () => {
    function createShareToolbarContext(
      overrides?: Partial<BibleToolContext>
    ): BibleToolContext {
      return {
        ...createContext(),
        modals: {
          openModal: vi.fn().mockReturnValue("modal-1"),
          closeModal: vi.fn(),
        } as any,
        app: {} as any,
        ...overrides,
      };
    }

    function createQuickContext(
      overrides?: Partial<QuickToolContext>
    ): QuickToolContext {
      return {
        readingState: {
          translation: signal({ id: "NIV" }),
          bookId: signal("GEN"),
          chapterNumber: signal(1),
          selectedVerses: signal([]),
          getUrlPathOverride: () => null,
          discoverContentPanelInline: signal(false),
          discoveredCrossReferences: signal([]),
          discoveredStudyNotes: signal([]),
          discoveredContent: signal([]),
          featuredContent: signal([]),
          hasHiddenDiscoveredContent: signal(false),
          userDismissedHiddenContentWarning: signal(false),
        } as any,
        playlists: {
          playing: signal(null),
          isMobile: signal(false),
          actualView: signal(null),
        } as any,
        annotations: {
          getAnnotationsForChapter: () => signal([]),
          pendingCountForChapter: vi.fn(() => 0),
          visibleAnnotationsForChapter: () => [],
        } as any,
        features: {} as any,
        settings: {
          settings: signal({ discoveredContent: { showContent: true } }),
        } as any,
        surface: "quick-toolbar",
        readingPlans: {
          getReadingPlansForChapter: vi.fn(() => []),
        } as any,
        ...overrides,
      };
    }

    it("hides Share on the main toolbar", () => {
      const manager = createBibleToolsManager(testBranding);
      const ids = manager
        .getToolbarTools(
          createShareToolbarContext({ window: { isMobile: false } })
        )
        .map((entry) => entry.id);

      expect(ids).not.toContain("share");
    });

    it("shows Share on the quick toolbar on desktop and mobile", () => {
      const manager = createBibleToolsManager(testBranding);
      const isMobile = signal(false);
      const context = createQuickContext({
        playlists: {
          playing: signal(null),
          isMobile,
          actualView: signal(null),
        } as any,
        modals: { openModal: vi.fn(), closeModal: vi.fn() } as any,
        app: {} as any,
      });

      const tool = manager
        .getQuickTools(context)
        .find((entry) => entry.id === "share");

      expect(tool?.visible.value).toBe(true);

      isMobile.value = true;
      expect(tool?.visible.value).toBe(true);
    });

    it("hides quick-toolbar Share on the mobile navigation bar surface", () => {
      const manager = createBibleToolsManager(testBranding);
      const tool = manager
        .getQuickTools(
          createQuickContext({
            surface: "mobile-navigation-bar",
            playlists: {
              playing: signal(null),
              isMobile: signal(true),
              actualView: signal(null),
            } as any,
            modals: { openModal: vi.fn(), closeModal: vi.fn() } as any,
            app: {} as any,
          })
        )
        .find((entry) => entry.id === "share");

      expect(tool?.visible.value).toBe(false);
    });

    it("opens the share sheet from the quick-toolbar Share button", () => {
      const manager = createBibleToolsManager(testBranding);
      const openModal = vi.fn().mockReturnValue("modal-1");
      const tool = manager
        .getQuickTools(
          createQuickContext({
            playlists: {
              playing: signal(null),
              isMobile: signal(true),
              actualView: signal(null),
            } as any,
            modals: { openModal, closeModal: vi.fn() } as any,
            app: {
              getPassageShareTitle: () => "Genesis 1 NIV | Seed Bible",
            } as any,
          })
        )
        .find((entry) => entry.id === "share");

      tool?.onSelect();

      expect(openModal).toHaveBeenCalledTimes(1);
      expect(openModal.mock.calls[0]?.[0]?.title).toEqual({
        key: "share-sheet-title",
        defaultValue: "Share",
      });
      expect(openModal.mock.calls[0]?.[0]?.mobileSheet).toBe(true);
      expect(openModal.mock.calls[0]?.[0]?.content().props.copyTitle).toBe(
        "Copy chapter link"
      );
    });

    describe("while a saved playlist plays", () => {
      /** The quick-toolbar Share for a reader playing a saved playlist. */
      function shareTool(options: {
        isMobile: boolean;
        actualView: ReturnType<typeof signal<string | null>>;
        pathOverride?: string | null;
      }) {
        const manager = createBibleToolsManager(testBranding);
        const base = createQuickContext();
        return manager
          .getQuickTools(
            createQuickContext({
              readingState: {
                ...base.readingState,
                getUrlPathOverride: () =>
                  options.pathOverride === undefined
                    ? "/en/playlist/user-1.playlist-1/psalms/2"
                    : options.pathOverride,
              } as any,
              playlists: {
                playing: signal(null),
                isMobile: signal(options.isMobile),
                actualView: options.actualView,
              } as any,
              modals: { openModal: vi.fn(), closeModal: vi.fn() } as any,
              app: {} as any,
            })
          )
          .find((entry) => entry.id === "share")!;
      }

      it("hides the reader's Share beside the playlist's steps on a wider screen, which have their own", () => {
        const tool = shareTool({
          isMobile: false,
          actualView: signal("play_playlist"),
        });

        expect(tool.visible.value).toBe(false);
      });

      it("brings it back when the playlist's steps are closed", () => {
        const actualView = signal<string | null>("play_playlist");
        const tool = shareTool({ isMobile: false, actualView });

        actualView.value = null;

        expect(tool.visible.value).toBe(true);
      });

      it("keeps it on a phone, where the steps aren't beside the reader", () => {
        const tool = shareTool({
          isMobile: true,
          actualView: signal("play_playlist"),
        });

        expect(tool.visible.value).toBe(true);
      });

      it("keeps it for a reading plan's day, whose steps have no Share", () => {
        const tool = shareTool({
          isMobile: false,
          actualView: signal("play_playlist"),
          pathOverride: null,
        });

        expect(tool.visible.value).toBe(true);
      });
    });
  });

  describe("add-to-playlist", () => {
    function selectedVerse(bookId: string, chapter: number, number: number) {
      return {
        bookId,
        chapterNumber: chapter,
        translationId: "BSB",
        verse: {
          type: "verse" as const,
          number,
          content: [`verse ${number}`],
        },
      };
    }

    function createPlaylistContext(options: {
      verses: ReturnType<typeof selectedVerse>[];
      existingItems?: PlaylistItemData[];
    }) {
      const clearSelectedVerses = vi.fn();
      const editingPlaylist = signal<{
        id: string;
        title: string;
        items: PlaylistItemData[];
      }>({
        id: "playlist-1",
        title: "Draft",
        items: options.existingItems ?? [],
      });
      const context = {
        ...createContext(),
        readingState: {
          ...createContext().readingState,
          selectedVerses: signal(options.verses),
          clearSelectedVerses,
          chapterData: signal({
            book: { id: "EXO", name: "Exodus" },
            chapter: { number: 26 },
            numberOfVerses: 37,
          }),
        } as any,
        playlists: {
          editingPlaylist,
        } as any,
      };
      return { context, editingPlaylist, clearSelectedVerses };
    }

    it("adds one playlist item for a contiguous verse run", async () => {
      const manager = createBibleToolsManager(testBranding);
      const { context, editingPlaylist } = createPlaylistContext({
        verses: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((n) =>
          selectedVerse("EXO", 26, n)
        ),
      });

      const tool = manager
        .getVerseToolbarTools(context)
        .find((entry) => entry.id === "add-to-playlist");

      await tool?.onSelect();

      expect(editingPlaylist.value.items).toEqual([
        {
          type: "bible-verse",
          ref: { bookId: "EXO", chapter: 26, verse: 1, endVerse: 11 },
        },
      ]);
    });

    it("adds one playlist item per gapped range", async () => {
      const manager = createBibleToolsManager(testBranding);
      const { context, editingPlaylist } = createPlaylistContext({
        verses: [
          ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((n) =>
            selectedVerse("EXO", 26, n)
          ),
          ...[15, 16, 17].map((n) => selectedVerse("EXO", 26, n)),
        ],
      });

      const tool = manager
        .getVerseToolbarTools(context)
        .find((entry) => entry.id === "add-to-playlist");

      await tool?.onSelect();

      expect(editingPlaylist.value.items).toEqual([
        {
          type: "bible-verse",
          ref: { bookId: "EXO", chapter: 26, verse: 1, endVerse: 11 },
        },
        {
          type: "bible-verse",
          ref: { bookId: "EXO", chapter: 26, verse: 15, endVerse: 17 },
        },
      ]);
    });

    it("appends grouped ranges after items already on the playlist", async () => {
      const manager = createBibleToolsManager(testBranding);
      const existing = {
        type: "bible-verse" as const,
        ref: { bookId: "GEN", chapter: 1, verse: 1 },
      };
      const { context, editingPlaylist } = createPlaylistContext({
        verses: [
          selectedVerse("EXO", 26, 4),
          selectedVerse("EXO", 26, 3),
          selectedVerse("EXO", 26, 1),
          selectedVerse("EXO", 26, 2),
        ],
        existingItems: [existing],
      });

      const tool = manager
        .getVerseToolbarTools(context)
        .find((entry) => entry.id === "add-to-playlist");

      await tool?.onSelect();

      expect(editingPlaylist.value.items).toEqual([
        existing,
        {
          type: "bible-verse",
          ref: { bookId: "EXO", chapter: 26, verse: 1, endVerse: 4 },
        },
      ]);
    });

    it("does not change the playlist when nothing is being edited", async () => {
      const manager = createBibleToolsManager(testBranding);
      const clearSelectedVerses = vi.fn();
      const context = {
        ...createContext(),
        readingState: {
          ...createContext().readingState,
          selectedVerses: signal([selectedVerse("EXO", 26, 1)]),
          clearSelectedVerses,
        } as any,
        playlists: {
          editingPlaylist: signal(null),
        } as any,
      };

      const tool = manager
        .getVerseToolbarTools(context)
        .find((entry) => entry.id === "add-to-playlist");

      await tool?.onSelect();

      expect(clearSelectedVerses).not.toHaveBeenCalled();
    });
  });

  describe("add-to-reading-plan", () => {
    function selectedVerse(): BibleSelectedVerse {
      return {
        bookId: "GEN",
        chapterNumber: 1,
        translationId: "BSB",
        verse: {
          type: "verse",
          number: 1,
          content: ["In the beginning"],
        },
      };
    }

    function planContext(options: {
      editing?: boolean;
      verses?: BibleSelectedVerse[];
    }) {
      const draft: ReadingPlanDraft = {
        plan: createReadingPlan(
          "user-1",
          "user-1",
          "plan_1",
          Date.UTC(2026, 0, 1),
          { status: "draft" }
        ),
        selectedSessionIndex: 0,
        persisted: false,
        isNew: true,
      };
      const readingPlans: Pick<ReadingPlansManager, "editingReadingPlan"> = {
        editingReadingPlan: signal(options.editing ? draft : null),
      };
      const context = createContext({
        // Every flag off, so the tool can't be leaning on one to show.
        features: { isFeatureEnabled: vi.fn(() => signal(false)) },
        readingPlans: readingPlans as ReadingPlansManager,
      });
      context.readingState.selectedVerses.value = options.verses ?? [];
      return context;
    }

    function toolFor(context: BibleToolContext) {
      return createBibleToolsManager(testBranding)
        .getVerseToolbarTools(context)
        .find((entry) => entry.id === "add-to-reading-plan");
    }

    it("is visible while a plan draft is open and verses are selected", () => {
      const context = planContext({
        editing: true,
        verses: [selectedVerse()],
      });

      expect(toolFor(context)?.visible.value).toBe(true);
    });

    it("stays hidden when no plan draft is open", () => {
      const context = planContext({
        editing: false,
        verses: [selectedVerse()],
      });

      expect(toolFor(context)?.visible.value).toBe(false);
    });

    it("stays hidden when a draft is open but no verses are selected", () => {
      const context = planContext({ editing: true, verses: [] });

      expect(toolFor(context)?.visible.value).toBe(false);
    });
  });
});

describe("showInEmbedded", () => {
  function embeddedApp(embedded: boolean) {
    return { isMinimalEmbed: signal(embedded) } as any;
  }

  it("hides reader toolbar tools in an embed unless they opt in", () => {
    const manager = createBibleToolsManager(testBranding);
    const embedded = signal(false);
    const context = createContext({
      app: { isMinimalEmbed: embedded } as any,
    });

    const resolved = manager.getToolbarTools(context);
    const visible = (id: string) =>
      resolved.find((tool) => tool.id === id)?.visible.value;

    expect(visible("open-discover")).toBe(true);
    expect(visible("previous-chapter")).toBe(true);
    expect(visible("next-chapter")).toBe(true);
    expect(visible("open-selector")).toBe(true);

    embedded.value = true;

    expect(visible("open-discover")).toBe(false);
    expect(visible("previous-chapter")).toBe(true);
    expect(visible("next-chapter")).toBe(true);
    expect(visible("open-selector")).toBe(true);
  });

  it("keeps only share on the verse toolbar in an embed", () => {
    const manager = createBibleToolsManager(testBranding);
    const context = createContext({ app: embeddedApp(true) });
    context.readingState.selectedVerses.value = [
      { verse: { number: 1 } },
    ] as any;

    const tools = manager.getVerseToolbarTools(context);
    const visible = (id: string) =>
      tools.find((tool) => tool.id === id)?.visible.value;

    expect(visible("share-verse")).toBe(true);
    expect(visible("clear-selection")).toBe(false);
    expect(visible("annotate-verse")).toBe(false);
    expect(visible("ask-ai")).toBe(false);
  });

  it("lets a registered tool opt in, and hides one that does not", () => {
    const manager = createBibleToolsManager(testBranding);
    const context = createContext({ app: embeddedApp(true) });

    manager.registerVerseToolbarTool({
      id: "embed-opt-in",
      priority: 1,
      title: "Shown",
      icon: () => null as any,
      showInEmbedded: true,
      onSelect: vi.fn(),
    });
    manager.registerVerseToolbarTool({
      id: "embed-opt-out",
      priority: 2,
      title: "Hidden",
      icon: () => null as any,
      onSelect: vi.fn(),
    });

    const tools = manager.getVerseToolbarTools(context);
    expect(
      tools.find((tool) => tool.id === "embed-opt-in")?.visible.value
    ).toBe(true);
    expect(
      tools.find((tool) => tool.id === "embed-opt-out")?.visible.value
    ).toBe(false);
  });

  it("hides quick toolbar tools in an embed", () => {
    const manager = createBibleToolsManager(testBranding);
    const context = createQuickToolContext();
    context.app = embeddedApp(true);
    context.modals = {} as any;

    const share = manager
      .getQuickTools(context)
      .find((tool) => tool.id === "share");

    expect(share?.visible.value).toBe(false);
  });

  it("hides below-reader tools in an embed", () => {
    const manager = createBibleToolsManager(testBranding);
    const context = {
      ...createContext({ app: embeddedApp(true) }),
      currentSlot: {} as any,
    };

    const poweredBy = manager
      .getBelowReaderTools(context)
      .find((tool) => tool.id === "powered-by");

    expect(poweredBy?.visible.value).toBe(false);
  });

  it("leaves below-reader tools available outside an embed", () => {
    const manager = createBibleToolsManager(testBranding);
    const context = {
      ...createContext({ app: embeddedApp(false) }),
      currentSlot: {} as any,
    };

    const poweredBy = manager
      .getBelowReaderTools(context)
      .find((tool) => tool.id === "powered-by");

    expect(poweredBy?.visible.value).toBe(true);
  });
});
