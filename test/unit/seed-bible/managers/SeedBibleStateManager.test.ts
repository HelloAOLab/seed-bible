// @vitest-environment jsdom
import {
  ABOUT_PANE_ID,
  MOBILE_BREAKPOINT,
  PLAYLIST_PAGE_PANE_ID,
  type SeedBibleState,
} from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import { TODAY_PANE_ID } from "@packages/seed-bible/seed-bible/managers/TodayManager";
import { PROFILE_PANE_ID } from "@packages/seed-bible/seed-bible/components/ProfilePane/ProfilePane";
import { PLAYLIST_HISTORY_PANE_ID } from "@packages/seed-bible/seed-bible/components/PlaylistHistoryPane/PlaylistHistoryPane";
import { EXTENSIONS_PANE_ID } from "@packages/seed-bible/seed-bible/components/ExtensionsPage/ExtensionsPage";
import { CUSTOMIZATION_EDIT_PANE_ID } from "@packages/seed-bible/seed-bible/components/CustomizationEditPane/CustomizationCard";
import { CustomizationEditPaneLeading } from "@packages/seed-bible/seed-bible/components/CustomizationEditPane/CustomizationEditPane";
import { confirmDeleteCustomization } from "@packages/seed-bible/seed-bible/components/CustomizationEditPane/CustomizationCard";
import {
  CUSTOMIZATION_MARKER,
  type SeedBibleCustomization,
} from "@packages/seed-bible/seed-bible/managers/CustomizationsManager";
import { BRANDING_ANNOTATION_MARKER } from "@packages/seed-bible/seed-bible/managers/annotationSchema";
import { DISCOVER_PANE_ID } from "@packages/seed-bible/seed-bible/components/Discover/DiscoverPane";
import { DiscoverPopup } from "@packages/seed-bible/seed-bible/components/Discover/DiscoverPopup";
import { READING_PLANS_PANE_ID } from "@packages/seed-bible/seed-bible/managers/BibleToolsManager";
import { YOUR_CONTENT_PANE_ID } from "@packages/seed-bible/seed-bible/components/YourContentPane/YourContentPane";
import { CreateMenu } from "@packages/seed-bible/seed-bible/components/CreateMenu/CreateMenu";
import { FRIEND_PROFILE_PANE_ID } from "@packages/seed-bible/seed-bible/components/FriendProfilePane/FriendProfilePane";
import { FRIENDS_PANE_ID } from "@packages/seed-bible/seed-bible/components/FriendsPane/FriendsPane";
import type { ReadingPlanMetadata } from "@packages/seed-bible/seed-bible/managers/ReadingPlansManager";
import { fakeSharedPermissions } from "../testUtils/fakeSharedPermissions";
import type { VNode } from "preact";
import {
  PlaylistPlayHistorySchema,
  PlaylistSchema,
} from "@packages/seed-bible/seed-bible/managers/PlaylistManager";
import { formatV1SessionKey } from "@casual-simulation/aux-common";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { DEFAULT_APP_CONFIG } from "@packages/seed-bible/seed-bible/app/appConfig";
import type {
  Translation,
  TranslationBooks,
} from "@packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";
import {
  createTestSeedBibleState,
  type CreateTestSeedBibleStateOptions,
  // The local `waitFor` below can't run under fake timers; this one advances them.
  waitFor as waitForUnderFakeTimers,
  waitForInitialLoad,
} from "../testUtils/createTestSeedBibleState";
import {
  aabBooks,
  createResponse,
  makeChapter,
  makeUrl,
  nivBooks,
  translations,
} from "./testUtils/mockBibleApiData";
import { batch, effect, signal } from "@preact/signals";
import type { SharedDocument } from "@casual-simulation/aux-common/documents/SharedDocument";
import type { Mock } from "vitest";
import { BibleReaderToolbar } from "@packages/seed-bible/seed-bible/components/BibleReaderToolbar/BibleReaderToolbar";
import type { UserInfo } from "@packages/seed-bible/seed-bible/managers";
import { waitForCondition } from "../../references-extension/referencesTestState";
import {
  restoreViewport,
  SIDEWAYS_PHONE,
  SIDEWAYS_TABLET,
  stubViewport,
} from "../testUtils/stubViewport";

// App defaults to the private API; shared mock maps target the free-use host.
const PRIVATE_API_ENDPOINT = "https://vmfnri.helloao.org";
const testUser: UserInfo = {
  id: "test-user",
  email: "test@example.com",
};
const SPA_TRANSLATION: Translation = {
  id: "spa_onbv",
  name: "Open Nueva Biblia Viva",
  englishName: "Open Nueva Biblia Viva",
  website: "https://example.com",
  licenseUrl: "https://example.com/license",
  shortName: "ONBV",
  language: "spa",
  textDirection: "ltr",
  availableFormats: ["json"],
  listOfBooksApiLink: "/api/spa_onbv/books.json",
  numberOfBooks: 66,
  totalNumberOfChapters: 1189,
  totalNumberOfVerses: 31102,
};

const HIN_TRANSLATION: Translation = {
  id: "hin_cvb",
  name: "Hindi Contemporary Version",
  englishName: "Hindi Contemporary Version",
  website: "https://example.com",
  licenseUrl: "https://example.com/license",
  shortName: "CVB",
  language: "hin",
  textDirection: "ltr",
  availableFormats: ["json"],
  listOfBooksApiLink: "/api/hin_cvb/books.json",
  numberOfBooks: 66,
  totalNumberOfChapters: 1189,
  totalNumberOfVerses: 31102,
};

function booksForTranslation(
  base: TranslationBooks,
  translation: Translation
): TranslationBooks {
  return {
    translation,
    books: base.books.map((book) => ({
      ...book,
      firstChapterApiLink: `/api/${translation.id}/${book.id}/${book.firstChapterNumber ?? 1}.json`,
      lastChapterApiLink: `/api/${translation.id}/${book.id}/${book.lastChapterNumber}.json`,
    })),
  };
}

function privateUrl(path: string): string {
  return makeUrl(path, PRIVATE_API_ENDPOINT);
}

function createLanguageSwitchResponses(options?: {
  spaBooks?: TranslationBooks;
}): Record<string, ReturnType<typeof createResponse>> {
  const spaBooks =
    options?.spaBooks ?? booksForTranslation(aabBooks, SPA_TRANSLATION);
  const hinBooks = booksForTranslation(aabBooks, HIN_TRANSLATION);

  return {
    [privateUrl("/api/available_translations.json")]: createResponse({
      translations: [
        ...translations.translations,
        SPA_TRANSLATION,
        HIN_TRANSLATION,
      ],
    }),
    [privateUrl("/api/AAB/books.json")]: createResponse(aabBooks),
    [privateUrl("/api/AAB/GEN/1.json")]: createResponse(
      makeChapter(aabBooks, "GEN", 1)
    ),
    [privateUrl("/api/AAB/EXO/2.json")]: createResponse(
      makeChapter(aabBooks, "EXO", 2)
    ),
    [privateUrl("/api/spa_onbv/books.json")]: createResponse(spaBooks),
    [privateUrl("/api/spa_onbv/GEN/1.json")]: createResponse(
      makeChapter(spaBooks, "GEN", 1)
    ),
    [privateUrl("/api/spa_onbv/EXO/2.json")]: createResponse(
      makeChapter(spaBooks, "EXO", 2)
    ),
    [privateUrl("/api/spa_onbv/MAT/1.json")]: createResponse(
      makeChapter(spaBooks, "MAT", 1)
    ),
    [privateUrl("/api/hin_cvb/books.json")]: createResponse(hinBooks),
    [privateUrl("/api/hin_cvb/EXO/2.json")]: createResponse(
      makeChapter(hinBooks, "EXO", 2)
    ),
  };
}

const mockSaveReadingHistory = vi.fn();
const mockSaveReadingSpan = vi.fn();

/**
 * The reader credits reading time as spans of `[from, to]` seconds. Most tests
 * here are about when a span is written, not what is in it.
 */
function anySpanFor(bookId: string, chapter: number) {
  return [bookId, chapter, expect.any(Number), expect.any(Number)] as const;
}
const mockHighlightsManager = {
  getChapterHighlights: vi.fn().mockReturnValue(signal({ highlights: [] })),
  saveChapterHighlights: vi.fn(),
  sync: {
    adoptions: signal(0),
    isOnline: signal(true),
    refusals: signal(0),
    stalled: signal(false),
  },
};
const mockSessionsManager = {
  createSession: vi.fn(),
  joinSession: vi.fn(),
};
// `InvitationsManager` opens a real shared-document WebSocket connection when
// a session is published (`publishSession`, called from
// `createSharedSession()`) — that's fine in the browser, but there's no
// network egress to the records server in this test environment, so the real
// implementation is mocked out here exactly like the other managers below
// that would otherwise touch real state/network during `createSeedBibleState`.
const mockInvitationsManager = {
  availableSessions: signal([]),
  publishSession: vi.fn().mockResolvedValue(undefined),
  unpublishSession: vi.fn().mockResolvedValue(undefined),
  joinAvailableSession: vi.fn().mockResolvedValue(undefined),
  dismissAvailableSession: vi.fn(),
  dispose: vi.fn(),
};

vi.mock(
  "@packages/seed-bible/seed-bible/managers/ReadingHistoryManager",
  () => ({
    createReadingHistoryManager: () => ({
      saveReadingHistory: mockSaveReadingHistory,
      saveReadingSpan: mockSaveReadingSpan,
      getReadingEvents: vi.fn().mockResolvedValue([]),
    }),
  })
);

// Partial: friends' content parses highlights with this module's helpers.
vi.mock(
  "@packages/seed-bible/seed-bible/managers/HighlightsManager",
  async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    createHighlightsManager: () => mockHighlightsManager,
  })
);

// Partial: ChatsManager imports participant-visual helpers from this module, so
// replacing it wholesale breaks any test that creates a chat session.
vi.mock(
  "@packages/seed-bible/seed-bible/managers/SessionsManager",
  async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    createSessionsManager: () => mockSessionsManager,
  })
);

vi.mock("@packages/seed-bible/seed-bible/managers/InvitationsManager", () => ({
  createInvitationsManager: () => mockInvitationsManager,
}));

vi.mock(
  "@packages/seed-bible/seed-bible/i18n/I18nManager",
  async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    I18nProvider: ({ children }: { children: unknown }) => children,
  })
);

vi.mock(
  "@packages/seed-bible/seed-bible/managers/SearchManager",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@packages/seed-bible/seed-bible/managers/SearchManager")
    >()),
    createSearchManager: vi.fn().mockReturnValue({
      searchVerses: vi.fn(),
    }),
  })
);

let logSpy: Mock;

beforeEach(() => {
  logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
  mockSaveReadingHistory.mockReset();
  mockHighlightsManager.getChapterHighlights.mockReset();
  mockHighlightsManager.getChapterHighlights.mockReturnValue(
    signal({ highlights: [] })
  );
  mockHighlightsManager.saveChapterHighlights.mockReset();
  mockSessionsManager.createSession.mockReset();
  mockSessionsManager.joinSession.mockReset();
  mockInvitationsManager.publishSession.mockClear();
  mockInvitationsManager.unpublishSession.mockClear();
  mockInvitationsManager.joinAvailableSession.mockClear();
  mockInvitationsManager.dismissAvailableSession.mockClear();
  mockInvitationsManager.dispose.mockClear();
});

afterEach(() => {
  logSpy.mockRestore();
});

async function waitFor(
  condition: () => boolean,
  timeoutMs = 1000
): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error("Timed out waiting for condition.");
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

async function createState() {
  return createTestSeedBibleState();
}

const MIN_TOAST_MS = 1500;
const FULL_TOAST_MS = 3500;
const TAPPABLE_TOAST_MS = 6000;

/**
 * Every toast message that stays on screen for some time, in the order it was
 * shown. A toast replaced in the same instant it appeared is never painted, so
 * it is left out. Needs fake timers, so that "same instant" means "no timer
 * advanced in between".
 */
function recordShownToasts(state: SeedBibleState) {
  const shown: string[] = [];
  let lastShownAt: number | null = null;
  state.app.currentToast.subscribe((toast) => {
    const now = Date.now();
    if (lastShownAt === now) shown.pop();
    lastShownAt = toast ? now : null;
    if (toast) shown.push(toast.message);
  });
  return shown;
}

function createMockSharedSession(id: string) {
  return {
    id,
    readingState: {
      translationId: signal<string | null>(null),
      bookId: signal<string | null>(null),
      chapterNumber: signal<number | null>(null),
      chapterData: signal(null),
      // TabsManager stamps this onto the history entry so Back/Forward can
      // return the reader to where they were.
      scrollPosition: signal(0),
      selectedVerses: signal([]),
      translationBooks: signal(null),
      selectTranslationAndChapter: vi.fn().mockResolvedValue(undefined),
      getUrlQueryParams: vi.fn().mockReturnValue({}),
      getUrlPathOverride: vi.fn().mockReturnValue(null),
      requestUrlUpdate: vi.fn(),
      // TabsManager subscribes to reading-state navigation events to drive the
      // URL; the mock just returns a no-op unsubscribe.
      onNavigate: vi.fn().mockReturnValue(() => undefined),
      // Reading-extension surface the (derived) playlist `playing` state reads.
      enabledExtensions: signal([]),
      isExtensionEnabled: vi.fn().mockReturnValue(false),
      enableExtension: vi.fn(),
      disableExtension: vi.fn(),
      dispose: vi.fn(),
    },
    document: {} as SharedDocument,
    options: signal({
      allowedNavigators: null,
      allowedDecorators: null,
      hostUserId: null,
      highlightDurationSeconds: 16,
      endedAt: null,
    }),
    connectedUsers: signal([]),
    isSynced: signal(true),
    updateOptions: vi.fn(),
    removeSharedDecoration: vi.fn(),
    dispose: vi.fn(),
  } as any;
}

async function createStateWithOptions(
  options: CreateTestSeedBibleStateOptions
) {
  return createTestSeedBibleState(options);
}

async function createStateWithTwoTabs() {
  const state = await createState();
  const initialSelectedTabId = state.tabs.selectedTabId.value;
  const nextTab = state.tabs.addTab();
  await waitForInitialLoad(nextTab.readingState, 1000);
  state.tabs.selectTab(initialSelectedTabId);
  return state;
}

describe("createSeedBibleState", () => {
  beforeEach(() => {
    localStorage.clear();
    jsdom.reconfigure({
      url: "https://example.com",
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("tells the user once per outage when changes can't reach the account", async () => {
    mockHighlightsManager.sync.stalled.value = false;
    const state = await createState();
    vi.useFakeTimers();
    try {
      const shown = recordShownToasts(state);
      const message =
        "Couldn't reach your account. Your changes are saved on this device and will be sent when it's back.";
      const stalled = mockHighlightsManager.sync.stalled;

      stalled.value = true;
      vi.advanceTimersByTime(FULL_TOAST_MS);
      // Still the same outage: nothing more.
      vi.advanceTimersByTime(60 * 60_000);
      expect(shown.filter((m) => m === message)).toHaveLength(1);

      // Everything was sent, then a later outage starts.
      stalled.value = false;
      stalled.value = true;
      vi.advanceTimersByTime(FULL_TOAST_MS);

      expect(shown.filter((m) => m === message)).toHaveLength(2);
    } finally {
      vi.useRealTimers();
      mockHighlightsManager.sync.stalled.value = false;
    }
  });

  it("tells the user each time the server refuses a highlight, not just the first time", async () => {
    const state = await createState();
    vi.useFakeTimers();
    try {
      const shown = recordShownToasts(state);
      const message =
        "Couldn't save a highlight to your account. It's still on this device.";

      mockHighlightsManager.sync.refusals.value += 1;
      vi.advanceTimersByTime(FULL_TOAST_MS);
      mockHighlightsManager.sync.refusals.value += 1;
      vi.advanceTimersByTime(FULL_TOAST_MS);

      expect(shown.filter((m) => m === message)).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("created with default values", async () => {
    const state = await createState();

    expect(state.settings.settings.value.disablePanels).toBe(false);
    expect(state.app.panelsEnabled.value).toBe(true);

    expect(state.tabs.tabs.value).toHaveLength(1);
    expect(state.tabs.selectedTabId.value).toBe("tab-1");
    expect(state.app.selectedTab.value?.id).toBe("tab-1");

    expect(state.tabsLayout.slots.value).toHaveLength(1);
    expect(state.tabsLayout.slots.value[0]?.tab?.id).toBe("tab-1");
    expect(state.tabsLayout.selectedSlotId.value).toBe(
      state.tabsLayout.slots.value[0]?.id ?? null
    );

    // Custom panes (fullscreen/side/floating) are a separate, initially-empty
    // list — no pane is created just because a tab exists.
    expect(state.panes.panes.value).toHaveLength(0);

    expect(state.selector.isOpen.value).toBe(false);
    expect(state.highlights).toBe(mockHighlightsManager as any);
    expect(state.sessions).toBe(mockSessionsManager);
    expect(typeof state.search.searchVerses).toBe("function");

    expect(state.bibleData.api.endpoint).toBe("https://vmfnri.helloao.org/");
  });

  it("should use the free use bible API if specified in the URL", async () => {
    jsdom.reconfigure({
      url: "https://example.com?useFreeBibleAPI=true",
    });

    const state = await createState();

    expect(state.settings.settings.value.disablePanels).toBe(false);
    expect(state.app.panelsEnabled.value).toBe(true);

    expect(state.tabs.tabs.value).toHaveLength(1);
    expect(state.tabs.selectedTabId.value).toBe("tab-1");
    expect(state.app.selectedTab.value?.id).toBe("tab-1");

    expect(state.tabsLayout.slots.value).toHaveLength(1);
    expect(state.tabsLayout.slots.value[0]?.tab?.id).toBe("tab-1");
    expect(state.tabsLayout.selectedSlotId.value).toBe(
      state.tabsLayout.slots.value[0]?.id ?? null
    );

    expect(state.panes.panes.value).toHaveLength(0);

    expect(state.selector.isOpen.value).toBe(false);
    expect(state.highlights).toBe(mockHighlightsManager as any);
    expect(state.sessions).toBe(mockSessionsManager);
    expect(typeof state.search.searchVerses).toBe("function");

    expect(state.bibleData.api.endpoint).toBe("https://bible.helloao.org/");
  });

  it("always spells out the language segment in the canonical URL", async () => {
    // The three-segment form is a redirect entry point, not a destination, so
    // it must never be advertised as canonical.
    jsdom.reconfigure({ url: "https://example.com?useFreeBibleAPI=true" });
    const state = await createState();
    const readingState = state.tabs.tabs.value[0]!.readingState;
    await waitFor(() => readingState.chapterData.value !== null);

    expect(state.app.canonicalUrl.value).not.toContain("lang=");
    expect(state.app.canonicalUrl.value).toBe("/en/AAB/genesis/1");
  });

  it("keys the canonical URL to the translation, not the reader's UI language", async () => {
    // A French interface over the English AAB is the same scripture as an
    // English one, so both have to point at the single indexable copy rather
    // than each claiming to be canonical.
    jsdom.reconfigure({ url: "https://example.com?useFreeBibleAPI=true" });
    const state = await createState();
    const readingState = state.tabs.tabs.value[0]!.readingState;
    await waitFor(() => readingState.chapterData.value !== null);

    try {
      await state.i18n.changeLanguage("de");
      expect(state.app.canonicalUrl.value).toBe("/en/AAB/genesis/1");
    } finally {
      await state.i18n.changeLanguage("en");
    }
  });

  it("still produces the real canonical URL when the chapter fails to load", async () => {
    // Regression for `<link rel="canonical" href="/">`: this used to key off
    // `chapterData`, so any load failure pointed the page at the site root.
    // Genesis 2 is a real chapter the fixture has no response for, so the
    // position resolves but the fetch fails.
    jsdom.reconfigure({
      url: "https://example.com/en/AAB/genesis/2?useFreeBibleAPI=true",
    });
    const state = await createState();
    const readingState = state.tabs.tabs.value[0]!.readingState;
    await waitFor(() => readingState.error.value !== null);

    expect(readingState.chapterData.value).toBeNull();
    expect(state.app.canonicalUrl.value).toBe("/en/AAB/genesis/2");
  });

  it("selecting a tab selects the tab and switches the slot to display the selected tab", async () => {
    const state = await createStateWithTwoTabs();

    state.tabsLayout.setLayout("split-2v");
    const firstSlot = state.tabsLayout.slots.value[0]!;
    const secondSlot = state.tabsLayout.slots.value[1]!;
    state.tabsLayout.openTabInSlot(secondSlot.id, "tab-2");
    state.tabsLayout.selectSlot(firstSlot.id);

    state.app.selectTab("tab-2");

    const selectedSlot = state.tabsLayout.slots.value.find(
      (slot) => slot.id === state.tabsLayout.selectedSlotId.value
    );

    expect(state.tabs.selectedTabId.value).toBe("tab-2");
    expect(selectedSlot?.tab?.id).toBe("tab-2");
  });

  it("regression #1442: deleting the selected tab displays the remaining tab instead of an empty slot", async () => {
    // Reproduces https://github.com/HelloAOLab/seed-bible/issues/1442:
    // 1. Start with one tab, add a second (auto-selected).
    // 2. Select the second tab explicitly.
    // 3. Delete the second tab.
    // 4. The first tab should become selected AND should actually be shown in
    //    the slot — not leave the slot pointing at the now-removed tab.
    const state = await createState();
    const firstTabId = state.tabs.selectedTabId.value;

    const secondTab = state.tabs.addTab();
    await waitForInitialLoad(secondTab.readingState, 1000);
    state.app.selectTab(secondTab.id);

    expect(state.tabs.selectedTabId.value).toBe(secondTab.id);

    state.tabs.removeTab(secondTab.id);

    expect(state.tabs.selectedTabId.value).toBe(firstTabId);
    expect(state.app.selectedTab.value?.id).toBe(firstTabId);

    const selectedSlot = state.tabsLayout.slots.value.find(
      (slot) => slot.id === state.tabsLayout.selectedSlotId.value
    );
    // Before the fix, the slot that used to show the deleted tab was left
    // empty (tab: null) even though selectedTabId pointed at the first tab.
    expect(selectedSlot?.tab?.id).toBe(firstTabId);
  });

  it("adding a tab opens the bible selector in new-tab mode for the selected slot", async () => {
    const state = await createState();
    const selectedSlotId = state.tabsLayout.selectedSlotId.value;
    const previousTabCount = state.tabs.tabs.value.length;

    state.app.addTab();

    // forceNewTab is set synchronously inside setOpen before the async
    // syncStateFromSlot work; isOpen flips to true only after that work
    // resolves, so wait for it.
    await waitFor(() => state.selector.isOpen.value === true);

    // No tab is created until the user picks a chapter — addTab opens the
    // selector first so the new tab can be seeded with the chosen book.
    expect(state.tabs.tabs.value).toHaveLength(previousTabCount);
    expect(state.selector.forceNewTab.value).toBe(true);
    expect(state.selector.slot.value?.id).toBe(selectedSlotId);
  });

  it("createSharedSession() creates a shared session and adds a tab for its reading state", async () => {
    const state = await createState();
    const previousTabCount = state.tabs.tabs.value.length;
    const sessionReadingState = state.tabs.tabs.value[0]!.readingState;
    const session = {
      id: "session-123",
      readingState: sessionReadingState,
      document: {} as SharedDocument,
      options: signal({
        allowedNavigators: null,
        allowedDecorators: null,
        hostUserId: null,
        highlightDurationSeconds: 16,
        endedAt: null,
      }),
      connectedUsers: signal([]),
      updateOptions: vi.fn(),
      removeSharedDecoration: vi.fn(),
      dispose: vi.fn(),
    };
    mockSessionsManager.createSession.mockResolvedValue(session);

    const result = await state.app.createSharedSession();

    expect(mockSessionsManager.createSession).toHaveBeenCalledTimes(1);
    // Auto-publishes to the shared-sessions registry so friends can see it
    // — through the mock, not the real `InvitationsManager`, which would
    // otherwise open a real WebSocket connection.
    expect(mockInvitationsManager.publishSession).toHaveBeenCalledWith(session);
    expect(result).toBe(session);
    expect(state.tabs.tabs.value).toHaveLength(previousTabCount + 1);
    expect(state.tabs.tabs.value[previousTabCount]?.readingState).toBe(
      sessionReadingState
    );
    expect(state.tabs.tabs.value[previousTabCount]?.sharedSession).toBe(
      session
    );
    expect(state.tabs.selectedTabId.value).toBe(
      state.tabs.tabs.value[previousTabCount]?.id
    );
  });

  it("regression #1589: createSharedSession() starts the session where the active tab is reading", async () => {
    jsdom.reconfigure({ url: "https://example.com?useFreeBibleAPI=true" });
    // Two tabs on different chapters, so a session that read the position off
    // the wrong tab can't look correct by accident.
    const state = await createStateWithTwoTabs();
    const activeTab = state.tabs.tabs.value[1]!;
    await activeTab.readingState.selectTranslationAndChapter("AAB", "EXO", 2);
    state.app.selectTab(activeTab.id);
    mockSessionsManager.createSession.mockResolvedValue(
      createMockSharedSession("session-position")
    );

    await state.app.createSharedSession();

    expect(mockSessionsManager.createSession).toHaveBeenCalledWith({
      initialTranslationId: "AAB",
      initialBookId: "EXO",
      initialChapterNumber: 2,
    });
  });

  it("createSharedSession() carries on with the playlist being played, from the same step", async () => {
    const state = await createState();
    const items = [
      { type: "html" as const, html: "<p>One</p>" },
      { type: "html" as const, html: "<p>Two</p>" },
      { type: "html" as const, html: "<p>Three</p>" },
    ];
    const playlist = {
      id: "p1",
      title: "Evening",
      description: null,
      items,
    };
    const playing = state.playlists.startPlaying(playlist, 0, {
      history: false,
    })!;
    await playing.jumpTo(1);
    // Moved within the queue, as a reorder would.
    playing.reorderQueue(2, 0);
    const session = createMockSharedSession("session-playing");
    mockSessionsManager.createSession.mockResolvedValue(session);

    await state.app.createSharedSession();

    expect(session.readingState.enableExtension).toHaveBeenCalledWith(
      "playlist",
      {
        playlists: [playlist],
        queue: [items[2], items[0], items[1]],
        step: 2,
      }
    );
  });

  it("createSharedSession() plays nothing on the new tab when nothing was playing", async () => {
    const state = await createState();
    const session = createMockSharedSession("session-idle");
    mockSessionsManager.createSession.mockResolvedValue(session);

    await state.app.createSharedSession();

    expect(session.readingState.enableExtension).not.toHaveBeenCalledWith(
      "playlist",
      expect.anything()
    );
  });

  it("createSharedSession() captures a create_session posthog event", async () => {
    const mockPosthogCapture = vi.fn();
    (globalThis as any).posthog = {
      capture: mockPosthogCapture,
      onFeatureFlags: vi.fn(),
      register_for_session: vi.fn(),
      unregister_for_session: vi.fn(),
    };

    try {
      const state = await createState();
      const session = createMockSharedSession("session-create-event");
      mockSessionsManager.createSession.mockResolvedValue(session);

      await state.app.createSharedSession();

      expect(mockPosthogCapture).toHaveBeenCalledWith("create_session", {
        sessionId: "session-create-event",
      });
    } finally {
      delete (globalThis as any).posthog;
    }
  });

  it("joinSharedSession(id) joins a shared session and adds a tab for its reading state", async () => {
    const state = await createStateWithTwoTabs();
    const previousTabCount = state.tabs.tabs.value.length;
    const sessionReadingState = state.tabs.tabs.value[1]!.readingState;
    const session = {
      id: "group-abc",
      readingState: sessionReadingState,
      document: {} as SharedDocument,
      options: signal({
        allowedNavigators: null,
        allowedDecorators: null,
        hostUserId: null,
        highlightDurationSeconds: 16,
        endedAt: null,
      }),
      connectedUsers: signal([]),
      updateOptions: vi.fn(),
      removeSharedDecoration: vi.fn(),
      dispose: vi.fn(),
    };
    mockSessionsManager.joinSession.mockResolvedValue(session);

    const result = await state.app.joinSharedSession("group-abc");

    expect(mockSessionsManager.joinSession).toHaveBeenCalledWith(
      "group-abc",
      undefined
    );
    expect(result).toBe(session);
    expect(state.tabs.tabs.value).toHaveLength(previousTabCount + 1);
    expect(state.tabs.tabs.value[previousTabCount]?.readingState).toBe(
      sessionReadingState
    );
    expect(state.tabs.tabs.value[previousTabCount]?.sharedSession).toBe(
      session
    );
    expect(state.tabs.selectedTabId.value).toBe(
      state.tabs.tabs.value[previousTabCount]?.id
    );
  });

  it("joinSharedSession(id) captures a join_session posthog event", async () => {
    const mockPosthogCapture = vi.fn();
    (globalThis as any).posthog = {
      capture: mockPosthogCapture,
      onFeatureFlags: vi.fn(),
      register_for_session: vi.fn(),
      unregister_for_session: vi.fn(),
    };

    try {
      const state = await createStateWithTwoTabs();
      const session = createMockSharedSession("session-join-event");
      mockSessionsManager.joinSession.mockResolvedValue(session);

      await state.app.joinSharedSession("group-abc");

      expect(mockPosthogCapture).toHaveBeenCalledWith("join_session", {
        sessionId: "session-join-event",
      });
    } finally {
      delete (globalThis as any).posthog;
    }
  });
  it("sets isJoiningSession while a shared session is joining", async () => {
    const session = createMockSharedSession("session-joining");

    let finishJoin!: (joinedSession: typeof session) => void;

    mockSessionsManager.joinSession.mockReturnValue(
      new Promise((resolve) => {
        finishJoin = resolve;
      })
    );

    const state = await createState();

    const joinPromise = state.app.joinSharedSession("session-joining");

    expect(state.app.isJoiningSession.value).toBe(true);

    finishJoin(session);
    await joinPromise;

    expect(state.app.isJoiningSession.value).toBe(false);
  });
  it("resets isJoiningSession when joining a shared session fails", async () => {
    let failJoin!: (error: Error) => void;

    mockSessionsManager.joinSession.mockReturnValue(
      new Promise((_, reject) => {
        failJoin = reject;
      })
    );

    const state = await createState();

    const joinPromise = state.app.joinSharedSession("session-failing");

    expect(state.app.isJoiningSession.value).toBe(true);

    failJoin(new Error("Failed to join session"));

    await expect(joinPromise).rejects.toThrow("Failed to join session");

    expect(state.app.isJoiningSession.value).toBe(false);
  });
  it("keeps isJoiningSession true until all concurrent joins finish", async () => {
    const firstSession = createMockSharedSession("session-1");
    const secondSession = createMockSharedSession("session-2");

    let finishFirst!: (joinedSession: typeof firstSession) => void;
    let finishSecond!: (joinedSession: typeof secondSession) => void;

    mockSessionsManager.joinSession.mockImplementation((id: string) => {
      return new Promise((resolve) => {
        if (id === "session-1") {
          finishFirst = resolve;
        } else {
          finishSecond = resolve;
        }
      });
    });

    const state = await createStateWithTwoTabs();

    const firstJoin = state.app.joinSharedSession("session-1");
    const secondJoin = state.app.joinSharedSession("session-2");

    expect(state.app.isJoiningSession.value).toBe(true);

    finishFirst(firstSession);
    await firstJoin;

    // One join is still pending.
    expect(state.app.isJoiningSession.value).toBe(true);

    finishSecond(secondSession);
    await secondJoin;

    expect(state.app.isJoiningSession.value).toBe(false);
  });

  it("auto-joins a shared session when sessionId is present in the URL", async () => {
    const session = createMockSharedSession("url-session-123");

    let finishJoin!: (joinedSession: typeof session) => void;

    mockSessionsManager.joinSession.mockReturnValue(
      new Promise((resolve) => {
        finishJoin = resolve;
      })
    );

    window.history.replaceState(null, "", "?sessionId=url-session-123");

    try {
      const state = await createStateWithOptions({});

      await waitFor(
        () => mockSessionsManager.joinSession.mock.calls.length === 1
      );

      // The join is still pending, so the loading state must be true.
      expect(state.app.isJoiningSession.value).toBe(true);

      expect(mockSessionsManager.joinSession).toHaveBeenCalledWith(
        "url-session-123",
        undefined
      );

      // Complete the join.
      finishJoin(session);

      await waitFor(() =>
        state.tabs.tabs.value.some((tab) => tab.sharedSession === session)
      );

      expect(state.app.isJoiningSession.value).toBe(false);
      expect(state.tabs.tabs.value).toHaveLength(2);
      expect(state.tabs.tabs.value[1]?.sharedSession).toBe(session);
      expect(state.tabs.selectedTabId.value).toBe("tab-2");
    } finally {
      window.history.replaceState(null, "", window.location.pathname);
    }
  });

  // Regression (#2020): a link carrying both a session and a chapter used to
  // open the chapter in a plain tab and the session, at its own position, in a
  // second one.
  it("opens a session link's chapter in the session tab alone", async () => {
    const session = createMockSharedSession("url-session-456");
    // Held open until the app has loaded, as the real join (a network sync) is.
    let finishJoin!: (joined: typeof session) => void;
    mockSessionsManager.joinSession.mockReturnValue(
      new Promise((resolve) => {
        finishJoin = resolve;
      })
    );

    window.history.replaceState(
      null,
      "",
      "?sessionId=url-session-456&book=EXO&chapter=2&useFreeBibleAPI=true"
    );
    try {
      const state = await createStateWithOptions({});
      finishJoin(session);

      await waitFor(() =>
        state.tabs.tabs.value.some((tab) => tab.sharedSession === session)
      );

      expect(state.tabs.tabs.value).toHaveLength(1);
      expect(mockSessionsManager.joinSession).toHaveBeenCalledWith(
        "url-session-456",
        expect.objectContaining({
          initialBookId: "EXO",
          initialChapterNumber: 2,
        })
      );
      expect(state.tabs.tabs.value[0]?.sharedSession).toBe(session);
      expect(state.tabs.selectedTabId.value).toBe(state.tabs.tabs.value[0]?.id);

      // A tab opened afterwards must not reuse the session tab's id.
      const nextTab = state.tabs.addTab();
      expect(nextTab.id).not.toBe(state.tabs.tabs.value[0]?.id);
    } finally {
      window.history.replaceState(null, "", window.location.pathname);
    }
  });

  it("leaves a returning visitor's saved tabs where they were when a session link names a chapter", async () => {
    window.localStorage.setItem(
      "sb-tabs-state",
      JSON.stringify({
        version: 1,
        tabs: [
          {
            id: "tab-1",
            translationId: "NIV",
            bookId: "MAT",
            chapterNumber: 1,
          },
        ],
        selectedTabId: "tab-1",
        layout: "single",
        slotTabIds: ["tab-1"],
        selectedSlotIndex: 0,
      })
    );
    const session = createMockSharedSession("url-session-789");
    mockSessionsManager.joinSession.mockResolvedValue(session);

    window.history.replaceState(
      null,
      "",
      "?sessionId=url-session-789&book=EXO&chapter=2&useFreeBibleAPI=true"
    );
    try {
      const state = await createStateWithOptions({});

      await waitFor(() =>
        state.tabs.tabs.value.some((tab) => tab.sharedSession === session)
      );

      const savedTabs = state.tabs.tabs.value.filter(
        (tab) => !tab.sharedSession
      );
      expect(
        savedTabs.map((tab) => [
          tab.readingState.translationId.value,
          tab.readingState.bookId.value,
          tab.readingState.chapterNumber.value,
        ])
      ).toEqual([["NIV", "MAT", 1]]);
      expect(state.tabs.selectedTabId.value).toBe(
        state.tabs.tabs.value.find((tab) => tab.sharedSession === session)?.id
      );
    } finally {
      window.history.replaceState(null, "", window.location.pathname);
    }
  });

  it("opens a session link's chapter in a normal tab when a returning visitor can't join the session", async () => {
    window.localStorage.setItem(
      "sb-tabs-state",
      JSON.stringify({
        version: 1,
        tabs: [
          {
            id: "tab-1",
            translationId: "NIV",
            bookId: "MAT",
            chapterNumber: 1,
          },
        ],
        selectedTabId: "tab-1",
        layout: "single",
        slotTabIds: ["tab-1"],
        selectedSlotIndex: 0,
      })
    );
    mockSessionsManager.joinSession.mockRejectedValue(
      new Error("sync timed out")
    );
    vi.spyOn(console, "error").mockImplementation(() => {});

    window.history.replaceState(
      null,
      "",
      "?sessionId=url-session-down&book=EXO&chapter=2&useFreeBibleAPI=true"
    );
    try {
      const state = await createStateWithOptions({});

      await waitFor(
        () =>
          state.app.currentToast.value?.message ===
          "Couldn't join the shared session"
      );
      expect(state.app.isJoiningSession.value).toBe(false);

      const selected = state.tabs.tabs.value.find(
        (tab) => tab.id === state.tabs.selectedTabId.value
      );
      expect(selected?.sharedSession).toBeNull();
      expect(selected?.readingState.bookId.value).toBe("EXO");
      expect(selected?.readingState.chapterNumber.value).toBe(2);
      expect(
        state.tabs.tabs.value.map((tab) => [
          tab.readingState.bookId.value,
          tab.readingState.chapterNumber.value,
        ])
      ).toEqual([
        ["MAT", 1],
        ["EXO", 2],
      ]);
    } finally {
      window.history.replaceState(null, "", window.location.pathname);
    }
  });

  it("keeps a first-time visitor on a session link's chapter, in one tab, when the join fails", async () => {
    mockSessionsManager.joinSession.mockRejectedValue(
      new Error("sync timed out")
    );
    vi.spyOn(console, "error").mockImplementation(() => {});

    window.history.replaceState(
      null,
      "",
      "?sessionId=url-session-down&book=EXO&chapter=2&useFreeBibleAPI=true"
    );
    try {
      const state = await createStateWithOptions({});

      await waitFor(
        () =>
          state.app.currentToast.value?.message ===
          "Couldn't join the shared session"
      );
      expect(state.app.isJoiningSession.value).toBe(false);

      expect(state.tabs.tabs.value).toHaveLength(1);
      const [tab] = state.tabs.tabs.value;
      expect(tab?.sharedSession).toBeNull();
      expect(tab?.readingState.bookId.value).toBe("EXO");
      expect(tab?.readingState.chapterNumber.value).toBe(2);
      expect(state.tabs.selectedTabId.value).toBe(tab?.id);
    } finally {
      window.history.replaceState(null, "", window.location.pathname);
    }
  });

  describe("host-disconnect grace timer", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    const HOST_ID = "host-user-1";
    const hostConnectedUser = {
      userId: HOST_ID,
      connectionId: "host-connection",
      isSelf: false,
    };
    // Our own presence entry. The grace timer only trusts a presence list
    // that includes us — a list missing self means the presence channel
    // itself is broken, not that anyone actually left.
    const selfConnectedUser = {
      userId: "guest-user-1",
      connectionId: "guest-connection",
      isSelf: true,
    };
    const otherGuestConnectedUser = {
      userId: "guest-user-2",
      connectionId: "guest-connection-2",
      isSelf: false,
    };

    function createMockHostedSession(id: string) {
      const session = createMockSharedSession(id);
      session.options.value = {
        ...session.options.value,
        hostUserId: HOST_ID,
      };
      return session;
    }

    async function joinAsHostedSession(state: SeedBibleState, id: string) {
      const session = createMockHostedSession(id);
      // `wrapSessionLifecycle` (invoked by `joinSharedSession` below)
      // replaces `session.dispose` with its own wrapper, so the original
      // spy must be captured before that happens in order to assert on it.
      const originalDispose = session.dispose;
      mockSessionsManager.joinSession.mockResolvedValue(session);
      await state.app.joinSharedSession(id);
      // Seed `sessionsWhereHostWasSeen` — the host must be observed as
      // connected at least once before the disconnect heuristic applies,
      // so joiners don't immediately close their own tab before they even
      // see the host.
      session.connectedUsers.value = [selfConnectedUser, hostConnectedUser];
      return { session, originalDispose };
    }

    it("does not start the disconnect timer while this client's own connection is unsynced", async () => {
      const state = await createStateWithTwoTabs();
      const { session, originalDispose } = await joinAsHostedSession(
        state,
        "session-unsynced"
      );
      const tabId = state.tabs.tabs.value.find(
        (tab) => tab.sharedSession === session
      )!.id;

      // A real drop clears every entry, our own included — see
      // `rebuildRemoteClientsSubscription` in SessionsManager.
      session.isSynced.value = false;
      session.connectedUsers.value = [];

      expect(state.app.currentToast.value?.message).toBe(
        "You lost connection to the session"
      );
      expect(originalDispose).not.toHaveBeenCalled();

      vi.advanceTimersByTime(20_000);

      expect(state.tabs.tabs.value.some((tab) => tab.id === tabId)).toBe(true);
      expect(originalDispose).not.toHaveBeenCalled();
    });

    it("shows a host-disconnected toast and closes the tab after the grace period once synced and the host is still gone", async () => {
      const state = await createStateWithTwoTabs();
      const { session, originalDispose } = await joinAsHostedSession(
        state,
        "session-grace"
      );
      const tabId = state.tabs.tabs.value.find(
        (tab) => tab.sharedSession === session
      )!.id;

      session.connectedUsers.value = [selfConnectedUser];

      expect(state.app.currentToast.value?.message).toBe(
        "The host disconnected from the session"
      );
      expect(originalDispose).not.toHaveBeenCalled();

      vi.advanceTimersByTime(29_999);
      expect(originalDispose).not.toHaveBeenCalled();

      vi.advanceTimersByTime(1);
      expect(originalDispose).toHaveBeenCalledTimes(1);
      expect(state.tabs.tabs.value.some((tab) => tab.id === tabId)).toBe(false);
      expect(state.app.currentToast.value?.message).toBe(
        "The host left — you were removed from the session"
      );
    });

    it("cancels the pending removal and shows a reconnected toast if the host reappears before the grace period elapses", async () => {
      const state = await createStateWithTwoTabs();
      const { session, originalDispose } = await joinAsHostedSession(
        state,
        "session-recover"
      );
      const tabId = state.tabs.tabs.value.find(
        (tab) => tab.sharedSession === session
      )!.id;

      session.connectedUsers.value = [selfConnectedUser];
      vi.advanceTimersByTime(15_000);

      session.connectedUsers.value = [selfConnectedUser, hostConnectedUser];
      expect(state.app.currentToast.value?.message).toBe(
        "The host reconnected to the session"
      );

      vi.advanceTimersByTime(20_000);

      expect(originalDispose).not.toHaveBeenCalled();
      expect(state.tabs.tabs.value.some((tab) => tab.id === tabId)).toBe(true);
    });

    it("does not close the tab if this client's connection goes unsynced while the timer is pending", async () => {
      const state = await createStateWithTwoTabs();
      const { session, originalDispose } = await joinAsHostedSession(
        state,
        "session-resync"
      );
      const tabId = state.tabs.tabs.value.find(
        (tab) => tab.sharedSession === session
      )!.id;

      session.connectedUsers.value = [selfConnectedUser];
      vi.advanceTimersByTime(1000);
      // This client's own connection drops mid-wait (e.g. the phone was
      // backgrounded right after the host first looked gone). The host is
      // still absent from `connectedUsers`, but that reading is no longer
      // trustworthy.
      session.isSynced.value = false;

      vi.advanceTimersByTime(29_000);

      expect(originalDispose).not.toHaveBeenCalled();
      expect(state.tabs.tabs.value.some((tab) => tab.id === tabId)).toBe(true);
    });

    it("suppresses arming the timer for a short window right after the tab returns to the foreground", async () => {
      const state = await createStateWithTwoTabs();
      const { session, originalDispose } = await joinAsHostedSession(
        state,
        "session-resume"
      );

      document.dispatchEvent(new Event("visibilitychange"));

      session.connectedUsers.value = [selfConnectedUser];
      expect(state.app.currentToast.value).toBeNull();

      vi.advanceTimersByTime(4999);
      expect(state.app.currentToast.value).toBeNull();
      expect(originalDispose).not.toHaveBeenCalled();

      // The post-resume grace window has now elapsed, so the effect re-runs
      // and arms the timer.
      vi.advanceTimersByTime(1);
      expect(state.app.currentToast.value?.message).toBe(
        "The host disconnected from the session"
      );

      vi.advanceTimersByTime(30_000);
      expect(originalDispose).toHaveBeenCalledTimes(1);
    });

    // Regression test for the two-device repro in #1346: after the guest
    // backgrounded and resumed, the OS stopped reporting presence entirely
    // (the list went empty and never recovered, self included) while the
    // document itself kept syncing. The host had not left, so the guest must
    // not be ejected on the strength of that empty list.
    it("never closes the tab when the presence list is empty because the presence channel itself is broken", async () => {
      const state = await createStateWithTwoTabs();
      const { session, originalDispose } = await joinAsHostedSession(
        state,
        "session-presence-broken"
      );
      const tabId = state.tabs.tabs.value.find(
        (tab) => tab.sharedSession === session
      )!.id;

      // The document resynced fine (navigation still works)...
      session.isSynced.value = true;
      // ...but presence went silent: nobody is listed, not even ourselves,
      // even though we are obviously still here.
      session.connectedUsers.value = [];

      vi.advanceTimersByTime(120_000);

      expect(originalDispose).not.toHaveBeenCalled();
      expect(state.tabs.tabs.value.some((tab) => tab.id === tabId)).toBe(true);
      expect(state.app.currentToast.value).toBeNull();
    });

    it("shows a host-disconnected toast when only the host leaves and other guests remain", async () => {
      const state = await createStateWithTwoTabs();
      const { session, originalDispose } = await joinAsHostedSession(
        state,
        "session-host-only"
      );

      session.connectedUsers.value = [
        selfConnectedUser,
        hostConnectedUser,
        otherGuestConnectedUser,
      ];
      session.connectedUsers.value = [
        selfConnectedUser,
        otherGuestConnectedUser,
      ];

      expect(state.app.currentToast.value?.message).toBe(
        "The host disconnected from the session"
      );
      expect(originalDispose).not.toHaveBeenCalled();
    });

    it("blames the host, not our own connection, when the other guest leaves first and the host follows", async () => {
      const state = await createStateWithTwoTabs();
      const { session, originalDispose } = await joinAsHostedSession(
        state,
        "session-all-others-gone"
      );

      session.connectedUsers.value = [
        selfConnectedUser,
        hostConnectedUser,
        otherGuestConnectedUser,
      ];

      // The other guest goes first — nothing to announce, the host is here.
      session.connectedUsers.value = [selfConnectedUser, hostConnectedUser];
      expect(state.app.currentToast.value).toBeNull();

      // Then the host goes, leaving us alone. We can still see ourselves, so
      // our own connection is demonstrably fine and the host is who left.
      session.connectedUsers.value = [selfConnectedUser];

      expect(state.app.currentToast.value?.message).toBe(
        "The host disconnected from the session"
      );
      expect(originalDispose).not.toHaveBeenCalled();
    });

    it("shows a you-rejoined toast when other users reappear after our own connection dropped", async () => {
      const state = await createStateWithTwoTabs();
      const { session, originalDispose } = await joinAsHostedSession(
        state,
        "session-we-reconnected"
      );
      const tabId = state.tabs.tabs.value.find(
        (tab) => tab.sharedSession === session
      )!.id;

      session.connectedUsers.value = [
        selfConnectedUser,
        hostConnectedUser,
        otherGuestConnectedUser,
      ];
      const shown = recordShownToasts(state);

      // A real drop takes the whole list with it, our own entry included.
      session.isSynced.value = false;
      session.connectedUsers.value = [];

      session.isSynced.value = true;
      session.connectedUsers.value = [
        selfConnectedUser,
        hostConnectedUser,
        otherGuestConnectedUser,
      ];

      // The drop and the recovery land in the same instant, so the drop toast
      // must still get its turn on screen before the rejoin one.
      expect(state.app.currentToast.value?.message).toBe(
        "You lost connection to the session"
      );
      vi.advanceTimersByTime(MIN_TOAST_MS);
      expect(state.app.currentToast.value?.message).toBe(
        "You rejoined the session"
      );

      vi.advanceTimersByTime(30_000);

      expect(shown).toEqual([
        "You lost connection to the session",
        "You rejoined the session",
      ]);
      expect(originalDispose).not.toHaveBeenCalled();
      expect(state.tabs.tabs.value.some((tab) => tab.id === tabId)).toBe(true);
    });

    it("shows you-lost-connection then you-rejoined toasts when this client's own sync drops and recovers", async () => {
      const state = await createStateWithTwoTabs();
      const { session, originalDispose } = await joinAsHostedSession(
        state,
        "session-sync-drop"
      );
      const shown = recordShownToasts(state);

      session.isSynced.value = false;
      session.connectedUsers.value = [];
      expect(state.app.currentToast.value?.message).toBe(
        "You lost connection to the session"
      );
      expect(originalDispose).not.toHaveBeenCalled();

      session.isSynced.value = true;
      session.connectedUsers.value = [selfConnectedUser, hostConnectedUser];
      vi.advanceTimersByTime(MIN_TOAST_MS);

      expect(shown).toEqual([
        "You lost connection to the session",
        "You rejoined the session",
      ]);
    });

    it("does not show a you-disconnected toast on a remaining host device when another of the host's devices leaves", async () => {
      const state = await createStateWithTwoTabs();
      const session = createMockHostedSession("session-host-other-device");
      const originalDispose = session.dispose;
      mockSessionsManager.joinSession.mockResolvedValue(session);
      await state.app.joinSharedSession("session-host-other-device");

      const hostSelfConnectedUser = {
        userId: HOST_ID,
        connectionId: "host-connection-this-device",
        isSelf: true,
      };
      const hostOtherDeviceConnectedUser = {
        userId: HOST_ID,
        connectionId: "host-connection-other-device",
        isSelf: false,
      };
      session.connectedUsers.value = [
        hostSelfConnectedUser,
        hostOtherDeviceConnectedUser,
      ];

      session.isSynced.value = false;
      session.connectedUsers.value = [hostSelfConnectedUser];

      expect(state.app.currentToast.value).toBeNull();
      expect(originalDispose).not.toHaveBeenCalled();

      session.isSynced.value = true;
      expect(state.app.currentToast.value).toBeNull();
    });

    it("shows you-rejoined instead of host-reconnected when the host reappears right after our own connection recovers", async () => {
      const state = await createStateWithTwoTabs();
      const { session, originalDispose } = await joinAsHostedSession(
        state,
        "session-airplane-rejoin"
      );
      const shown = recordShownToasts(state);

      session.isSynced.value = false;
      session.connectedUsers.value = [];

      // Coming back rebuilds presence from scratch, so we reappear first and
      // the host lands a beat later.
      session.isSynced.value = true;
      session.connectedUsers.value = [selfConnectedUser];
      session.connectedUsers.value = [selfConnectedUser, hostConnectedUser];

      vi.advanceTimersByTime(MIN_TOAST_MS + FULL_TOAST_MS);

      expect(shown).toEqual([
        "You lost connection to the session",
        "You rejoined the session",
      ]);
      expect(originalDispose).not.toHaveBeenCalled();
    });

    it("shows lost, rejoined and host-disconnected in turn when the host flickers in and out while presence is rebuilt", async () => {
      const state = await createStateWithTwoTabs();
      const { session, originalDispose } = await joinAsHostedSession(
        state,
        "session-rejoin-host-flicker"
      );
      const shown = recordShownToasts(state);

      session.isSynced.value = false;
      session.connectedUsers.value = [];

      // The rebuilt list briefly includes the host, then drops them, all
      // before a single timer runs.
      session.isSynced.value = true;
      session.connectedUsers.value = [selfConnectedUser, hostConnectedUser];
      session.connectedUsers.value = [selfConnectedUser];

      expect(state.app.currentToast.value?.message).toBe(
        "You lost connection to the session"
      );
      vi.advanceTimersByTime(MIN_TOAST_MS);
      expect(state.app.currentToast.value?.message).toBe(
        "You rejoined the session"
      );
      vi.advanceTimersByTime(MIN_TOAST_MS);
      expect(state.app.currentToast.value?.message).toBe(
        "The host disconnected from the session"
      );

      vi.advanceTimersByTime(FULL_TOAST_MS);

      expect(shown).toEqual([
        "You lost connection to the session",
        "You rejoined the session",
        "The host disconnected from the session",
      ]);
      expect(originalDispose).not.toHaveBeenCalled();
    });

    it("still shows the you-rejoined toast when the connection recovers during the post-resume window", async () => {
      const state = await createStateWithTwoTabs();
      const { session } = await joinAsHostedSession(
        state,
        "session-resume-rejoin"
      );
      const shown = recordShownToasts(state);

      // We drop while the app is in the foreground, so we are told about it.
      session.isSynced.value = false;
      session.connectedUsers.value = [];
      expect(state.app.currentToast.value?.message).toBe(
        "You lost connection to the session"
      );

      // The phone is locked and unlocked, which opens the resume window that
      // suppresses presence toasts.
      document.dispatchEvent(new Event("visibilitychange"));

      // The connection comes back inside that window. Having already been
      // told we dropped, we must be told we are back.
      session.isSynced.value = true;
      session.connectedUsers.value = [selfConnectedUser, hostConnectedUser];
      vi.advanceTimersByTime(MIN_TOAST_MS);

      expect(shown).toEqual([
        "You lost connection to the session",
        "You rejoined the session",
      ]);
    });

    it("stays silent on recovery when the drop itself was never announced", async () => {
      const state = await createStateWithTwoTabs();
      const { session } = await joinAsHostedSession(
        state,
        "session-resume-silent"
      );

      // Drop detected inside the resume window — no toast is shown.
      document.dispatchEvent(new Event("visibilitychange"));
      session.isSynced.value = false;
      session.connectedUsers.value = [];
      expect(state.app.currentToast.value).toBeNull();

      // The window closes and the connection recovers. Nothing was ever
      // announced, so there is nothing to take back.
      vi.advanceTimersByTime(5000);
      session.isSynced.value = true;
      session.connectedUsers.value = [selfConnectedUser, hostConnectedUser];

      expect(state.app.currentToast.value).toBeNull();
    });

    it("still shows a host-disconnected toast if the host is still gone after our reconnect presence settles", async () => {
      const state = await createStateWithTwoTabs();
      const { session, originalDispose } = await joinAsHostedSession(
        state,
        "session-rejoin-host-still-gone"
      );
      const shown = recordShownToasts(state);

      session.isSynced.value = false;
      session.connectedUsers.value = [];
      session.isSynced.value = true;
      session.connectedUsers.value = [selfConnectedUser];

      vi.advanceTimersByTime(5000);

      expect(shown).toEqual([
        "You lost connection to the session",
        "You rejoined the session",
        "The host disconnected from the session",
      ]);
      expect(originalDispose).not.toHaveBeenCalled();
    });

    it("shows only the latest connection state after our connection flaps repeatedly", async () => {
      const state = await createStateWithTwoTabs();
      const { session } = await joinAsHostedSession(
        state,
        "session-self-flapping"
      );
      const shown = recordShownToasts(state);

      for (let i = 0; i < 5; i++) {
        session.isSynced.value = false;
        session.connectedUsers.value = [];
        vi.advanceTimersByTime(100);
        session.isSynced.value = true;
        session.connectedUsers.value = [selfConnectedUser, hostConnectedUser];
        vi.advanceTimersByTime(100);
      }

      // The first toast keeps its minimum time; the rest of the burst
      // collapses into the single latest state behind it.
      vi.advanceTimersByTime(MIN_TOAST_MS - 1000);
      expect(state.app.currentToast.value?.message).toBe(
        "You rejoined the session"
      );

      vi.advanceTimersByTime(FULL_TOAST_MS);
      expect(state.app.currentToast.value).toBeNull();
      expect(shown).toEqual([
        "You lost connection to the session",
        "You rejoined the session",
      ]);
    });

    it("shows a single you-lost-connection toast when the connection drops again while it is still on screen", async () => {
      const state = await createStateWithTwoTabs();
      const { session } = await joinAsHostedSession(
        state,
        "session-drop-rejoin-drop"
      );
      const shown = recordShownToasts(state);

      session.isSynced.value = false;
      session.connectedUsers.value = [];
      vi.advanceTimersByTime(100);
      session.isSynced.value = true;
      session.connectedUsers.value = [selfConnectedUser, hostConnectedUser];
      vi.advanceTimersByTime(100);
      session.isSynced.value = false;
      session.connectedUsers.value = [];

      vi.advanceTimersByTime(FULL_TOAST_MS - 200 - 1);
      expect(state.app.currentToast.value?.message).toBe(
        "You lost connection to the session"
      );

      vi.advanceTimersByTime(1);
      expect(state.app.currentToast.value).toBeNull();
      expect(shown).toEqual(["You lost connection to the session"]);
    });

    it("shows only the latest host state after the host flaps repeatedly", async () => {
      const state = await createStateWithTwoTabs();
      const { session, originalDispose } = await joinAsHostedSession(
        state,
        "session-host-flapping"
      );
      const shown = recordShownToasts(state);

      for (let i = 0; i < 5; i++) {
        session.connectedUsers.value = [
          selfConnectedUser,
          otherGuestConnectedUser,
        ];
        vi.advanceTimersByTime(100);
        session.connectedUsers.value = [
          selfConnectedUser,
          hostConnectedUser,
          otherGuestConnectedUser,
        ];
        vi.advanceTimersByTime(100);
      }

      vi.advanceTimersByTime(MIN_TOAST_MS - 1000);
      expect(state.app.currentToast.value?.message).toBe(
        "The host reconnected to the session"
      );

      vi.advanceTimersByTime(FULL_TOAST_MS);
      expect(state.app.currentToast.value).toBeNull();
      expect(shown).toEqual([
        "The host disconnected from the session",
        "The host reconnected to the session",
      ]);
      expect(originalDispose).not.toHaveBeenCalled();
    });
  });

  it("tabs can be opened in new slots", async () => {
    const state = await createStateWithTwoTabs();

    state.app.openInNewSlot("tab-2");

    expect(state.tabsLayout.slots.value).toHaveLength(2);
    expect(
      state.tabsLayout.slots.value.some((slot) => slot.tab?.id === "tab-2")
    ).toBe(true);
    expect(state.tabs.selectedTabId.value).toBe("tab-2");
  });

  it("opens an independent, hidden tab in a new slot when the tab is already shown in the current slot", async () => {
    const state = await createState();
    // The single slot shows the selected tab (tab-1).
    expect(state.tabsLayout.slots.value).toHaveLength(1);
    expect(state.tabsLayout.slots.value[0]?.tab?.id).toBe("tab-1");

    state.app.openInNewSlot("tab-1");

    // A second slot appears, bound to a *different* tab so it is not
    // de-duplicated away (would leave an empty slot) and so chapter navigation
    // moves only one slot (independent reading states).
    expect(state.tabsLayout.slots.value).toHaveLength(2);
    const tabIds = state.tabsLayout.slots.value.map(
      (slot) => slot.tab?.id ?? null
    );
    expect(tabIds.every((id) => id !== null)).toBe(true);
    expect(new Set(tabIds).size).toBe(2);

    // The cloned tab is slot-only (hidden from the tab strip): the user still
    // sees a single visible tab.
    const visibleTabs = state.tabs.tabs.value.filter((tab) => !tab.slotOnly);
    expect(visibleTabs).toHaveLength(1);
    expect(visibleTabs[0]?.id).toBe("tab-1");
  });

  it("selecting a slot that has a tab also selects the tab for the slot", async () => {
    const state = await createStateWithTwoTabs();

    state.tabsLayout.setLayout("split-2v");
    const secondSlot = state.tabsLayout.slots.value[1]!;
    state.tabsLayout.openTabInSlot(secondSlot.id, "tab-2");

    state.app.selectSlot(secondSlot.id);

    expect(state.tabsLayout.selectedSlotId.value).toBe(secondSlot.id);
    expect(state.tabs.selectedTabId.value).toBe("tab-2");
  });

  it("selecting a pane only selects it, without affecting the selector or tab selection", async () => {
    const state = await createState();
    const pane = state.panes.openPane({
      placement: "side",
      title: "Test Pane",
      component: () => null,
    });
    const previousSelectedTabId = state.tabs.selectedTabId.value;

    state.app.selectPane(pane.id);

    expect(state.panes.selectedPaneId.value).toBe(pane.id);
    expect(state.tabs.selectedTabId.value).toBe(previousSelectedTabId);
    expect(state.selector.isOpen.value).toBe(false);
  });

  it("selecting a side pane on desktop leaves the Settings sidebar open", async () => {
    const state = await createState();
    state.sidebar.openSettings();
    const pane = state.panes.openPane({
      placement: "side",
      title: "Test Pane",
      component: () => null,
    });

    state.app.selectPane(pane.id);

    expect(state.sidebar.isSettingsOpen.value).toBe(true);
  });

  it("selecting a pane on mobile closes the sidebar drawer, since every pane renders fullscreen there", async () => {
    const state = await createState();
    (state.app.viewportWidth as unknown as { value: number }).value =
      MOBILE_BREAKPOINT;
    state.sidebar.openSidebar();
    state.sidebar.openSettings();
    const pane = state.panes.openPane({
      placement: "side",
      title: "Test Pane",
      component: () => null,
    });

    state.app.selectPane(pane.id);

    expect(state.sidebar.isMobileOpen.value).toBe(false);
    expect(state.sidebar.isSettingsOpen.value).toBe(false);
  });

  it("closes a fullscreen pane when navigating to a new chapter", async () => {
    jsdom.reconfigure({ url: "https://example.com?useFreeBibleAPI=true" });
    const state = await createState();
    const readingState = state.tabs.tabs.value[0]!.readingState;
    await waitFor(() => readingState.chapterData.value !== null);

    state.panes.openPane({
      placement: "fullscreen",
      title: "Fullscreen Pane",
      component: () => null,
    });
    expect(state.panes.panes.value).toHaveLength(1);

    await readingState.selectChapter("EXO", 2);
    await waitFor(() => readingState.bookId.value === "EXO");

    expect(state.panes.panes.value).toHaveLength(0);
  });

  it("keeps a phone's playlist list open while the reader moves to the playlist's first passage", async () => {
    jsdom.reconfigure({ url: "https://example.com?useFreeBibleAPI=true" });
    const state = await createState();
    (state.app.viewportWidth as unknown as { value: number }).value =
      MOBILE_BREAKPOINT;
    const readingState = state.tabs.tabs.value[0]!.readingState;
    await waitFor(() => readingState.chapterData.value !== null);

    state.playlists.startPlaying(
      {
        id: "p",
        title: "Exodus",
        description: null,
        items: [{ type: "bible-verse", ref: { bookId: "EXO", chapter: 2 } }],
      },
      0,
      { history: false }
    );
    await waitFor(() => readingState.bookId.value === "EXO");
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(state.playlists.view.value).toBe("play_playlist");
    expect(
      state.panes.panes.value.some((pane) => pane.id === DISCOVER_PANE_ID)
    ).toBe(true);
  });

  describe("viewport seeding and applyViewport()", () => {
    it("seeds the desktop viewport size when renderedAsMobile is false, ignoring the real window size", async () => {
      const state = await createTestSeedBibleState({
        config: { ...DEFAULT_APP_CONFIG, renderedAsMobile: false },
      });

      expect(state.app.viewportWidth.value).toBe(1000);
      expect(state.app.viewportHeight.value).toBe(1000);
    });

    it("seeds the mobile viewport size when renderedAsMobile is true, ignoring the real window size", async () => {
      const state = await createTestSeedBibleState({
        config: { ...DEFAULT_APP_CONFIG, renderedAsMobile: true },
      });

      expect(state.app.viewportWidth.value).toBe(MOBILE_BREAKPOINT);
      expect(state.app.viewportHeight.value).toBe(800);
    });

    it("applyViewport() corrects the seeded value to the real window size", async () => {
      const state = await createState();
      const originalWidth = window.innerWidth;
      const originalHeight = window.innerHeight;
      try {
        Object.defineProperty(window, "innerWidth", {
          value: 1234,
          configurable: true,
        });
        Object.defineProperty(window, "innerHeight", {
          value: 567,
          configurable: true,
        });

        state.app.applyViewport();

        expect(state.app.viewportWidth.value).toBe(1234);
        expect(state.app.viewportHeight.value).toBe(567);
      } finally {
        Object.defineProperty(window, "innerWidth", {
          value: originalWidth,
          configurable: true,
        });
        Object.defineProperty(window, "innerHeight", {
          value: originalHeight,
          configurable: true,
        });
      }
    });

    // The phone-vs-desktop styles all key off `<html data-sb-app-layout>`.
    it("marks <html> with the layout it starts in, then the one the measured window calls for", async () => {
      const originalWidth = window.innerWidth;
      try {
        const state = await createTestSeedBibleState({
          config: { ...DEFAULT_APP_CONFIG, renderedAsMobile: true },
        });
        expect(document.documentElement.dataset.sbAppLayout).toBe("mobile");

        Object.defineProperty(window, "innerWidth", {
          value: 1234,
          configurable: true,
        });
        state.app.applyViewport();
        expect(document.documentElement.dataset.sbAppLayout).toBe("desktop");

        Object.defineProperty(window, "innerWidth", {
          value: 400,
          configurable: true,
        });
        window.dispatchEvent(new Event("resize"));
        expect(document.documentElement.dataset.sbAppLayout).toBe("mobile");
      } finally {
        Object.defineProperty(window, "innerWidth", {
          value: originalWidth,
          configurable: true,
        });
        document.documentElement.removeAttribute("data-sb-app-layout");
      }
    });

    // `<html>` is shared by everything on the page, so a state that's been
    // disposed must stop writing to it.
    it("stops marking <html> once disposed", async () => {
      try {
        const state = await createTestSeedBibleState({
          config: { ...DEFAULT_APP_CONFIG, renderedAsMobile: false },
        });
        expect(document.documentElement.dataset.sbAppLayout).toBe("desktop");

        state.dispose();
        (state.app.viewportWidth as unknown as { value: number }).value = 400;

        expect(state.app.isMobile.value).toBe(true);
        expect(document.documentElement.dataset.sbAppLayout).toBe("desktop");
      } finally {
        document.documentElement.removeAttribute("data-sb-app-layout");
      }
    });
  });

  describe("phones and tablets held sideways", () => {
    afterEach(() => {
      restoreViewport();
      vi.unstubAllGlobals();
      document.documentElement.removeAttribute("data-sb-app-layout");
    });

    // The server guessed "phone" from the user agent; the app then measures
    // a phone that was already sideways. Width, pointer and screen have to
    // land together, or the phone reads as desktop in between and the
    // drawer closes under the reader's thumb.
    it("keeps a sideways phone in the mobile layout, with the tabs drawer still open", async () => {
      const state = await createTestSeedBibleState({
        config: { ...DEFAULT_APP_CONFIG, renderedAsMobile: true },
      });
      state.sidebar.openSidebar();
      const layouts: boolean[] = [];
      const stop = effect(() => {
        layouts.push(state.app.isMobile.value);
      });

      stubViewport(SIDEWAYS_PHONE);
      state.app.applyViewport();
      stop();

      expect(layouts).toEqual([true]);
      expect(state.sidebar.isMobileOpen.value).toBe(true);
      expect(document.documentElement.dataset.sbAppLayout).toBe("mobile");
    });

    // The showcase page shows a computer's screen in this frame, drawn at a
    // computer's width and shrunk to fit even when that page is on a phone.
    it("keeps a showcase page's desktop frame in the desktop layout on a phone", async () => {
      const state = await createTestSeedBibleState({
        config: { ...DEFAULT_APP_CONFIG, renderedAsMobile: true },
        embed: "showcase-desktop",
      });
      expect(state.app.isMobile.value).toBe(false);

      stubViewport({ ...SIDEWAYS_PHONE, width: 896, height: 560 });
      state.app.applyViewport();

      expect(state.app.isMobile.value).toBe(false);
      expect(document.documentElement.dataset.sbAppLayout).toBe("desktop");
    });

    it("still treats any other embed on a phone as mobile", async () => {
      const state = await createTestSeedBibleState({ embed: "showcase" });

      stubViewport({ ...SIDEWAYS_PHONE, width: 896, height: 560 });
      state.app.applyViewport();

      expect(state.app.isMobile.value).toBe(true);
    });

    it("keeps a sideways tablet in the desktop layout", async () => {
      const state = await createTestSeedBibleState();

      stubViewport(SIDEWAYS_TABLET);
      window.dispatchEvent(new Event("resize"));

      expect(state.app.isMobile.value).toBe(false);
    });

    it("switches layout when the main pointer changes without a resize", async () => {
      const setPointer = stubViewport({ ...SIDEWAYS_PHONE, pointer: "fine" });
      const state = await createTestSeedBibleState();
      state.app.applyViewport();
      expect(state.app.isMobile.value).toBe(false);

      setPointer("coarse");

      expect(state.app.isMobile.value).toBe(true);
    });

    // An iPhone SE held sideways is 667 wide: inside the compact desktop
    // band, whose overlay sidebar and scrim don't belong in the mobile layout.
    it("doesn't treat a sideways phone as a compact desktop window", async () => {
      const state = await createTestSeedBibleState();

      stubViewport({
        width: 667,
        height: 375,
        screen: { width: 375, height: 667 },
        pointer: "coarse",
      });
      state.app.applyViewport();

      expect(state.app.isMobile.value).toBe(true);
      expect(state.app.isCompactDesktop.value).toBe(false);
    });

    it("still treats a desktop window of the same width as compact desktop", async () => {
      const state = await createTestSeedBibleState();

      stubViewport({
        width: 667,
        height: 800,
        screen: { width: 1920, height: 1080 },
      });
      state.app.applyViewport();

      expect(state.app.isMobile.value).toBe(false);
      expect(state.app.isCompactDesktop.value).toBe(true);
    });

    // The native iPad app guesses "phone" (renderedAsMobile) but has no
    // server markup to match, so it starts from the real window rather than
    // drawing the mobile layout first and switching.
    it("starts from the real window, not the server's guess, when asked to measure", async () => {
      stubViewport(SIDEWAYS_TABLET);

      const measured = await createTestSeedBibleState({
        config: { ...DEFAULT_APP_CONFIG, renderedAsMobile: true },
        measureViewport: true,
      });
      expect(measured.app.isMobile.value).toBe(false);
      expect(document.documentElement.dataset.sbAppLayout).toBe("desktop");

      const guessed = await createTestSeedBibleState({
        config: { ...DEFAULT_APP_CONFIG, renderedAsMobile: true },
      });
      expect(guessed.app.isMobile.value).toBe(true);
    });
  });

  it("closes the tabs drawer when the window widens past phone size, so the sidebar can collapse again", async () => {
    const state = await createTestSeedBibleState({
      config: { ...DEFAULT_APP_CONFIG, renderedAsMobile: true },
    });
    state.sidebar.openSidebar();
    expect(state.sidebar.isMobileOpen.value).toBe(true);

    (state.app.viewportWidth as unknown as { value: number }).value = 1200;

    expect(state.sidebar.isMobileOpen.value).toBe(false);
  });

  describe("mobile tab slot restrictions", () => {
    // isMobile is derived from viewportWidth; the returned signal is the same
    // writable instance, so tests drive the mobile layout by writing to it.
    const setViewportWidth = (state: SeedBibleState, width: number) => {
      (state.app.viewportWidth as unknown as { value: number }).value = width;
    };

    it("shows a single slot, never stacked, on mobile", async () => {
      const state = await createState();
      // A four-slot desktop layout leaves four slots in the manager.
      state.tabsLayout.setLayout("grid-2x2");
      expect(state.tabsLayout.slots.value).toHaveLength(4);

      setViewportWidth(state, 400);

      expect(state.app.effectiveSlots.value).toHaveLength(1);
      expect(state.app.effectiveSlotLayout.value).toBe("single");

      // The manager's own layout/slots are left untouched so they are
      // restored on desktop.
      expect(state.tabsLayout.layout.value).toBe("grid-2x2");
      expect(state.tabsLayout.slots.value).toHaveLength(4);
    });

    it("uses the single layout on mobile when only one slot exists", async () => {
      const state = await createState();
      setViewportWidth(state, 400);

      expect(state.app.effectiveSlots.value).toHaveLength(1);
      expect(state.app.effectiveSlotLayout.value).toBe("single");
    });

    it("restores the desktop layout when the viewport grows back", async () => {
      const state = await createState();
      state.tabsLayout.setLayout("grid-2x2");

      setViewportWidth(state, 400);
      expect(state.app.effectiveSlotLayout.value).toBe("single");
      expect(state.app.effectiveSlots.value).toHaveLength(1);

      setViewportWidth(state, 1200);
      expect(state.app.effectiveSlotLayout.value).toBe("grid-2x2");
      expect(state.app.effectiveSlots.value).toHaveLength(4);
    });

    it("shows a single slot matching the selected tab when panels are disabled", async () => {
      const state = await createStateWithTwoTabs();
      state.tabsLayout.setLayout("split-2v");
      const secondSlot = state.tabsLayout.slots.value[1]!;
      state.tabsLayout.openTabInSlot(secondSlot.id, "tab-2");
      state.app.selectTab("tab-2");

      state.settings.setDisablePanels(true);

      expect(state.app.panelsEnabled.value).toBe(false);
      expect(state.app.effectiveSlots.value).toHaveLength(1);
      expect(state.app.effectiveSlots.value[0]?.tab?.id).toBe("tab-2");
    });
  });

  describe("mobile pane placement remap", () => {
    const setViewportWidth = (state: SeedBibleState, width: number) => {
      (state.app.viewportWidth as unknown as { value: number }).value = width;
    };

    it("remaps side/floating panes to fullscreen on mobile without changing the stored placement", async () => {
      const state = await createState();
      const sidePane = state.panes.openPane({
        placement: "side",
        title: "Side Pane",
        component: () => null,
      });

      setViewportWidth(state, 400);

      const effectivePane = state.app.effectivePanes.value.find(
        (pane) => pane.id === sidePane.id
      );
      expect(effectivePane?.placement).toBe("fullscreen");

      // The manager's own stored placement is untouched, so it snaps back
      // when the viewport grows back to a desktop size.
      const storedPane = state.panes.panes.value.find(
        (pane) => pane.id === sidePane.id
      );
      expect(storedPane?.placement).toBe("side");

      setViewportWidth(state, 1200);
      const restoredPane = state.app.effectivePanes.value.find(
        (pane) => pane.id === sidePane.id
      );
      expect(restoredPane?.placement).toBe("side");
    });

    it("leaves fullscreen panes unchanged on mobile", async () => {
      const state = await createState();
      const fullscreenPane = state.panes.openPane({
        placement: "fullscreen",
        title: "Fullscreen Pane",
        component: () => null,
      });

      setViewportWidth(state, 400);

      const effectivePane = state.app.effectivePanes.value.find(
        (pane) => pane.id === fullscreenPane.id
      );
      expect(effectivePane?.placement).toBe("fullscreen");
    });
  });

  describe("reading history autosave", () => {
    let visibilityState: DocumentVisibilityState = "visible";

    beforeEach(() => {
      vi.useFakeTimers();
      visibilityState = "visible";
      // jsdom's own `visibilityState` is read-only, so stand in for it.
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => visibilityState,
      });
    });

    afterEach(() => {
      vi.useRealTimers();
      Reflect.deleteProperty(document, "visibilityState");
    });

    function setVisibility(next: DocumentVisibilityState) {
      visibilityState = next;
      document.dispatchEvent(new Event("visibilitychange"));
    }

    function setSelectedTabChapter(
      state: SeedBibleState,
      bookId: string,
      chapterNumber: number
    ) {
      const tab =
        state.tabs.tabs.value.find(
          (t) => t.id === state.tabs.selectedTabId.value
        ) ?? null;
      expect(tab).not.toBeNull();
      tab!.readingState.chapterData.value = {
        translation: { id: "test-translation", name: "Test Translation" },
        book: { id: bookId, name: "Test Book", abbreviation: bookId },
        chapter: {
          number: chapterNumber,
          id: `${bookId}-${chapterNumber}`,
          reference: `${bookId} ${chapterNumber}`,
        },
        verses: [],
        notes: [],
      } as any;
    }

    it("does not save history when no tab is selected", async () => {
      const state = await createState();
      setSelectedTabChapter(state, "genesis", 1);
      mockSaveReadingSpan.mockClear();

      state.tabs.selectedTabId.value = "missing-tab";

      vi.advanceTimersByTime(6000);
      expect(mockSaveReadingSpan).not.toHaveBeenCalled();
    });

    it("does not save history when chapter data is not available", async () => {
      const state = await createState();
      setSelectedTabChapter(state, "genesis", 1);
      mockSaveReadingSpan.mockClear();

      const selected =
        state.tabs.tabs.value.find(
          (t) => t.id === state.tabs.selectedTabId.value
        ) ?? null;
      expect(selected).not.toBeNull();
      selected!.readingState.chapterData.value = null;

      vi.advanceTimersByTime(6000);
      expect(mockSaveReadingSpan).not.toHaveBeenCalled();
    });

    it("saves first history event after 5 seconds of viewing", async () => {
      const state = await createState();
      setSelectedTabChapter(state, "genesis", 1);
      mockSaveReadingSpan.mockClear();

      vi.advanceTimersByTime(4999);
      expect(mockSaveReadingSpan).not.toHaveBeenCalled();

      vi.advanceTimersByTime(1);
      expect(mockSaveReadingSpan).toHaveBeenCalledTimes(1);
      expect(mockSaveReadingSpan).toHaveBeenLastCalledWith(
        ...anySpanFor("genesis", 1)
      );

      // The span covers the five seconds that just elapsed, rather than
      // marking a single instant or reaching back further than it watched.
      const [, , from, to] = mockSaveReadingSpan.mock.calls[0]!;
      expect(to - from).toBe(5);
    });

    it("stops saving history once the state is disposed", async () => {
      const state = await createState();
      setSelectedTabChapter(state, "genesis", 1);
      mockSaveReadingSpan.mockClear();

      state.dispose();

      vi.advanceTimersByTime(15000);
      expect(mockSaveReadingSpan).not.toHaveBeenCalled();
    });

    it("saves history once for each additional 5 seconds of viewing", async () => {
      const state = await createState();
      setSelectedTabChapter(state, "genesis", 1);
      mockSaveReadingSpan.mockClear();

      vi.advanceTimersByTime(15000);

      expect(mockSaveReadingSpan).toHaveBeenCalledTimes(3);
      expect(mockSaveReadingSpan).toHaveBeenNthCalledWith(
        1,
        ...anySpanFor("genesis", 1)
      );
      expect(mockSaveReadingSpan).toHaveBeenNthCalledWith(
        2,
        ...anySpanFor("genesis", 1)
      );
      expect(mockSaveReadingSpan).toHaveBeenNthCalledWith(
        3,
        ...anySpanFor("genesis", 1)
      );

      // Each tick credits its own five seconds and they run end to end, so a
      // sitting is neither double-counted nor left with holes in it.
      const spans = mockSaveReadingSpan.mock.calls.map(
        ([, , from, to]) => [from, to] as [number, number]
      );
      for (const [from, to] of spans) {
        expect(to - from).toBe(5);
      }
      expect(spans[1]![0]).toBe(spans[0]![1]);
      expect(spans[2]![0]).toBe(spans[1]![1]);
    });

    it("resets autosave interval when selected tab changes", async () => {
      const state = await createState();
      state.tabs.addTab();
      state.tabs.selectedTabId.value = "tab-1";
      setSelectedTabChapter(state, "genesis", 1);

      state.tabs.selectedTabId.value = "tab-2";
      setSelectedTabChapter(state, "exodus", 2);
      mockSaveReadingSpan.mockClear();

      vi.advanceTimersByTime(3000);
      state.tabs.selectedTabId.value = "tab-1";
      setSelectedTabChapter(state, "genesis", 1);

      vi.advanceTimersByTime(2000);
      expect(mockSaveReadingSpan).not.toHaveBeenCalled();

      vi.advanceTimersByTime(3000);
      expect(mockSaveReadingSpan).toHaveBeenCalledTimes(1);
      expect(mockSaveReadingSpan).toHaveBeenLastCalledWith(
        ...anySpanFor("genesis", 1)
      );
    });

    it("resets autosave interval when chapter data changes", async () => {
      const state = await createState();
      setSelectedTabChapter(state, "genesis", 1);
      mockSaveReadingSpan.mockClear();

      vi.advanceTimersByTime(3000);
      setSelectedTabChapter(state, "genesis", 2);

      vi.advanceTimersByTime(2000);
      expect(mockSaveReadingSpan).not.toHaveBeenCalled();

      vi.advanceTimersByTime(3000);
      expect(mockSaveReadingSpan).toHaveBeenCalledTimes(1);
      expect(mockSaveReadingSpan).toHaveBeenLastCalledWith(
        ...anySpanFor("genesis", 2)
      );
    });

    it("stops crediting reading time while the app is in the background", async () => {
      const state = await createState();
      setSelectedTabChapter(state, "genesis", 1);
      vi.advanceTimersByTime(15000);

      setVisibility("hidden");
      mockSaveReadingSpan.mockClear();

      vi.advanceTimersByTime(60000);

      expect(mockSaveReadingSpan).not.toHaveBeenCalled();
    });

    it("credits what came after a background gap, not the gap itself", async () => {
      const state = await createState();
      setSelectedTabChapter(state, "genesis", 1);
      vi.advanceTimersByTime(15000);

      // The phone is locked, sits in a pocket for twenty minutes, and comes
      // back to the same chapter still on screen.
      setVisibility("hidden");
      vi.setSystemTime(Date.now() + 20 * 60 * 1000);
      mockSaveReadingSpan.mockClear();
      setVisibility("visible");
      const resumedAtSeconds = Math.floor(Date.now() / 1000);

      vi.advanceTimersByTime(15000);

      expect(mockSaveReadingSpan).toHaveBeenCalled();
      for (const [, , from, to] of mockSaveReadingSpan.mock.calls) {
        expect(from).toBeGreaterThanOrEqual(resumedAtSeconds);
        expect(to - from).toBeLessThanOrEqual(10);
      }
    });

    it("gives a new visitor on Welcome no credit for the chapter loaded behind it", async () => {
      // The real boot path: a bare URL auto-opens Today over Welcome, and the
      // reader still loads its default chapter (Genesis 1) underneath.
      jsdom.reconfigure({ url: "https://example.com?useFreeBibleAPI=true" });
      mockSaveReadingSpan.mockClear();
      const state = await createStateWithOptions({ todayOpen: "fromUrl" });
      const readingState = state.tabs.tabs.value[0]!.readingState;
      await waitForUnderFakeTimers(
        () => readingState.chapterData.value !== null
      );

      expect(readingState.chapterData.value!.book.id).toBe("GEN");
      expect(readingState.chapterData.value!.chapter.number).toBe(1);
      expect(state.today.isOpen.value).toBe(true);
      expect(state.today.readingHistory.value.status).toBe("empty");

      vi.advanceTimersByTime(60000);

      expect(mockSaveReadingSpan).not.toHaveBeenCalled();
    });

    // A showcase page's desktop frame shows the app's sidebar and toolbar,
    // but is still an embed on the visitor's own origin.
    it.each(["minimal", "showcase-desktop"])(
      "does not credit reading time in an embed=%s frame",
      async (embed) => {
        const state = await createStateWithOptions({ embed });
        setSelectedTabChapter(state, "genesis", 1);
        mockSaveReadingSpan.mockClear();

        vi.advanceTimersByTime(60000);

        expect(mockSaveReadingSpan).not.toHaveBeenCalled();
      }
    );

    it("does not credit the chapter behind Today while Today covers it", async () => {
      const state = await createStateWithOptions({ todayOpen: true });
      expect(state.today.isOpen.value).toBe(true);
      setSelectedTabChapter(state, "genesis", 1);
      mockSaveReadingSpan.mockClear();

      vi.advanceTimersByTime(60000);

      expect(mockSaveReadingSpan).not.toHaveBeenCalled();
    });

    it("starts crediting once Today closes, from the moment it closes", async () => {
      const state = await createStateWithOptions({ todayOpen: true });
      setSelectedTabChapter(state, "genesis", 1);
      vi.advanceTimersByTime(20000);
      mockSaveReadingSpan.mockClear();

      state.today.close();
      await Promise.resolve();
      const closedAtSeconds = Math.floor(Date.now() / 1000);

      vi.advanceTimersByTime(5000);

      expect(mockSaveReadingSpan).toHaveBeenCalledTimes(1);
      expect(mockSaveReadingSpan).toHaveBeenLastCalledWith(
        ...anySpanFor("genesis", 1)
      );
      const [, , from, to] = mockSaveReadingSpan.mock.calls[0]!;
      expect(from).toBeGreaterThanOrEqual(closedAtSeconds);
      expect(to - from).toBe(5);
    });

    it("stops crediting when Today opens over the chapter being read", async () => {
      const state = await createState();
      setSelectedTabChapter(state, "genesis", 1);
      vi.advanceTimersByTime(15000);
      expect(mockSaveReadingSpan).toHaveBeenCalled();

      state.today.open();
      await Promise.resolve();
      expect(state.today.isOpen.value).toBe(true);
      mockSaveReadingSpan.mockClear();

      vi.advanceTimersByTime(60000);

      expect(mockSaveReadingSpan).not.toHaveBeenCalled();
    });

    it("credits at most one tick when the app freezes without reporting itself hidden", async () => {
      const state = await createState();
      setSelectedTabChapter(state, "genesis", 1);
      vi.advanceTimersByTime(15000);
      mockSaveReadingSpan.mockClear();

      // Not every platform fires `visibilitychange` before freezing a page, so
      // the next tick can arrive with twenty minutes of sleep behind it.
      vi.setSystemTime(Date.now() + 20 * 60 * 1000);
      vi.advanceTimersByTime(5000);

      expect(mockSaveReadingSpan).toHaveBeenCalled();
      for (const [, , from, to] of mockSaveReadingSpan.mock.calls) {
        expect(to - from).toBeLessThanOrEqual(10);
      }
    });
  });

  describe("posthog user_chapter_read", () => {
    let mockPosthogCapture: Mock;

    beforeEach(() => {
      vi.useFakeTimers();
      mockPosthogCapture = vi.fn();
      (globalThis as any).posthog = {
        capture: mockPosthogCapture,
        onFeatureFlags: vi.fn(),
        register_for_session: vi.fn(),
        unregister_for_session: vi.fn(),
      };
    });

    afterEach(() => {
      vi.useRealTimers();
      delete (globalThis as any).posthog;
    });

    function setSelectedTabChapter(
      state: SeedBibleState,
      bookId: string,
      chapterNumber: number,
      translationId = "test-translation"
    ) {
      const tab =
        state.tabs.tabs.value.find(
          (t) => t.id === state.tabs.selectedTabId.value
        ) ?? null;
      expect(tab).not.toBeNull();
      tab!.readingState.chapterData.value = {
        translation: { id: translationId, name: "Test Translation" },
        book: { id: bookId, name: "Test Book", abbreviation: bookId },
        chapter: {
          number: chapterNumber,
          id: `${bookId}-${chapterNumber}`,
          reference: `${bookId} ${chapterNumber}`,
        },
        verses: [],
        notes: [],
      } as any;
    }

    it("does nothing if posthog isn't available", async () => {
      delete (globalThis as any).posthog;
      const state = await createState();
      setSelectedTabChapter(state, "genesis", 1);

      vi.advanceTimersByTime(30_000);

      expect(mockPosthogCapture).not.toHaveBeenCalled();
    });

    it("calls capture() after 30 seconds with translationId, bookId, and chapter as a string", async () => {
      const state = await createState();
      setSelectedTabChapter(state, "genesis", 1, "esv");

      vi.advanceTimersByTime(29_999);
      expect(mockPosthogCapture).not.toHaveBeenCalled();

      vi.advanceTimersByTime(1);
      expect(mockPosthogCapture).toHaveBeenCalledTimes(1);
      expect(mockPosthogCapture).toHaveBeenCalledWith("user_chapter_read", {
        translationId: "esv",
        bookId: "genesis",
        chapter: "1",
      });
    });

    it("restarts the timer when the chapter changes", async () => {
      const state = await createState();
      setSelectedTabChapter(state, "genesis", 1, "esv");

      vi.advanceTimersByTime(20_000);
      setSelectedTabChapter(state, "genesis", 2, "esv");

      vi.advanceTimersByTime(29_999);
      expect(mockPosthogCapture).not.toHaveBeenCalled();

      vi.advanceTimersByTime(1);
      expect(mockPosthogCapture).toHaveBeenCalledTimes(1);
      expect(mockPosthogCapture).toHaveBeenCalledWith("user_chapter_read", {
        translationId: "esv",
        bookId: "genesis",
        chapter: "2",
      });
    });
  });

  describe("openVerseReference", () => {
    it("navigates the selected tab to the given book and chapter", async () => {
      const state = await createState();
      const tab = state.tabs.tabs.value[0]!;
      const selectSpy = vi
        .spyOn(tab.readingState, "selectTranslationAndChapter")
        .mockResolvedValue(undefined);

      await state.app.openVerseReference({ book: "GEN", chapter: 2 });

      expect(selectSpy).toHaveBeenCalledWith(expect.any(String), "GEN", 2, {
        scrollToVerse: undefined,
      });
    });

    it("uses the tab's current translationId when navigating", async () => {
      const state = await createState();
      const tab = state.tabs.tabs.value[0]!;
      tab.readingState.translationId.value = "niv";
      const selectSpy = vi
        .spyOn(tab.readingState, "selectTranslationAndChapter")
        .mockResolvedValue(undefined);

      await state.app.openVerseReference({ book: "GEN", chapter: 1 });

      expect(selectSpy).toHaveBeenCalledWith("niv", "GEN", 1, {
        scrollToVerse: undefined,
      });
    });

    it("falls back to DEFAULT_TRANSLATION_ID when the tab has no translationId", async () => {
      const state = await createState();
      const tab = state.tabs.tabs.value[0]!;
      const selectSpy = vi
        .spyOn(tab.readingState, "selectTranslationAndChapter")
        .mockResolvedValue(undefined);

      await state.app.openVerseReference({ book: "EXO", chapter: 3 });

      expect(selectSpy).toHaveBeenCalledWith("AAB", "EXO", 3, {
        scrollToVerse: undefined,
      });
    });

    it("falls back to the first tab when the selected tab id does not match any tab", async () => {
      const state = await createStateWithTwoTabs();
      const firstTab = state.tabs.tabs.value[0]!;
      const secondTab = state.tabs.tabs.value[1]!;
      state.tabs.selectedTabId.value = "nonexistent";
      const firstTabSpy = vi
        .spyOn(firstTab.readingState, "selectTranslationAndChapter")
        .mockResolvedValue(undefined);
      const secondTabSpy = vi
        .spyOn(secondTab.readingState, "selectTranslationAndChapter")
        .mockResolvedValue(undefined);

      await state.app.openVerseReference({ book: "JHN", chapter: 3 });

      expect(firstTabSpy).toHaveBeenCalledTimes(1);
      expect(secondTabSpy).not.toHaveBeenCalled();
    });

    it("passes the verse number as scrollToVerse when navigating", async () => {
      const state = await createState();
      const tab = state.tabs.tabs.value[0]!;
      const selectSpy = vi
        .spyOn(tab.readingState, "selectTranslationAndChapter")
        .mockResolvedValue(undefined);

      await state.app.openVerseReference({
        book: "JHN",
        chapter: 3,
        verse: 16,
      });

      expect(selectSpy).toHaveBeenCalledWith(expect.any(String), "JHN", 3, {
        scrollToVerse: 16,
      });
    });

    it("decorates the verse after navigating when a single verse is specified", async () => {
      const state = await createState();
      const tab = state.tabs.tabs.value[0]!;
      vi.spyOn(
        tab.readingState,
        "selectTranslationAndChapter"
      ).mockResolvedValue(undefined);
      const decorateSpy = vi.spyOn(tab.readingState, "decorateVerses");

      await state.app.openVerseReference({
        book: "JHN",
        chapter: 3,
        verse: 16,
      });

      expect(decorateSpy).toHaveBeenCalledWith("JHN", 3, 16, {
        className: "sb-verse-decoration-diminish",
        containerClassName: "sb-chapter-decoration-diminish",
        removeAfterMs: 3000,
      });
    });

    it("decorates a range of verses when endVerse is specified", async () => {
      const state = await createState();
      const tab = state.tabs.tabs.value[0]!;
      vi.spyOn(
        tab.readingState,
        "selectTranslationAndChapter"
      ).mockResolvedValue(undefined);
      const decorateSpy = vi.spyOn(tab.readingState, "decorateVerses");

      await state.app.openVerseReference({
        book: "PSA",
        chapter: 23,
        verse: 1,
        endVerse: 3,
      });

      expect(decorateSpy).toHaveBeenCalledWith("PSA", 23, [1, 2, 3], {
        className: "sb-verse-decoration-diminish",
        containerClassName: "sb-chapter-decoration-diminish",
        removeAfterMs: 3000,
      });
    });

    it("does not decorate when no verse is specified", async () => {
      const state = await createState();
      const tab = state.tabs.tabs.value[0]!;
      vi.spyOn(
        tab.readingState,
        "selectTranslationAndChapter"
      ).mockResolvedValue(undefined);
      const decorateSpy = vi.spyOn(tab.readingState, "decorateVerses");

      await state.app.openVerseReference({ book: "GEN", chapter: 1 });

      expect(decorateSpy).not.toHaveBeenCalled();
    });

    it("creates a new tab when no tabs exist", async () => {
      const state = await createState();
      const initialTabId = state.tabs.tabs.value[0]!.id;
      state.tabs.removeTab(initialTabId);
      const addTabSpy = vi.spyOn(state.tabs, "addTab");

      await state.app.openVerseReference({
        book: "GEN",
        chapter: 1,
        verse: 1,
      });

      expect(addTabSpy).toHaveBeenCalledWith(undefined, {
        initialBookId: "GEN",
        initialChapterNumber: 1,
        scrollToVerse: 1,
      });
    });
  });

  describe("automatic sign-out toast", () => {
    it("shows nothing while the session is intact", async () => {
      const state = await createState();

      expect(state.app.currentToast.value).toBe(null);
    });

    it("explains a session that ended on its own", async () => {
      const state = await createState();

      state.login.sessionEnded.value = { reason: "signed_out", id: 1 };

      expect(state.app.currentToast.value?.message).toBe(
        "You've been signed out. Please sign in again."
      );
    });

    it("explains a suspended account", async () => {
      const state = await createState();

      state.login.sessionEnded.value = { reason: "account_suspended", id: 1 };

      expect(state.app.currentToast.value?.message).toBe(
        "Your account has been suspended."
      );
    });

    it("shows a fresh toast for a second sign-out with the same reason", async () => {
      // The event carries a monotonic id precisely so this case still notifies: a
      // bare reason string would be `===` the previous value, so the effect would
      // never re-run and the message would be silently swallowed.
      const state = await createState();
      vi.useFakeTimers();
      const shown = recordShownToasts(state);

      state.login.sessionEnded.value = { reason: "signed_out", id: 1 };
      vi.advanceTimersByTime(FULL_TOAST_MS);
      expect(state.app.currentToast.value).toBeNull();

      // Signing out again takes signing back in first, so the second event
      // never lands while the first toast is still up.
      state.login.sessionEnded.value = { reason: "signed_out", id: 2 };

      expect(shown).toEqual([
        "You've been signed out. Please sign in again.",
        "You've been signed out. Please sign in again.",
      ]);
    });

    afterEach(() => {
      vi.useRealTimers();
    });
  });

  describe("toast queue", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("shows a lone toast for the full duration", async () => {
      const state = await createState();

      state.app.toast("Solo");
      vi.advanceTimersByTime(FULL_TOAST_MS - 1);
      expect(state.app.currentToast.value?.message).toBe("Solo");

      vi.advanceTimersByTime(1);
      expect(state.app.currentToast.value).toBeNull();
    });

    it("shows toasts fired in the same tick one after another instead of replacing the first", async () => {
      const state = await createState();

      state.app.toast("A");
      state.app.toast("B");
      expect(state.app.currentToast.value?.message).toBe("A");

      vi.advanceTimersByTime(MIN_TOAST_MS - 1);
      expect(state.app.currentToast.value?.message).toBe("A");

      vi.advanceTimersByTime(1);
      expect(state.app.currentToast.value?.message).toBe("B");

      vi.advanceTimersByTime(FULL_TOAST_MS - 1);
      expect(state.app.currentToast.value?.message).toBe("B");

      vi.advanceTimersByTime(1);
      expect(state.app.currentToast.value).toBeNull();
    });

    it("keeps the current toast until its minimum time when the next one arrives early", async () => {
      const state = await createState();

      state.app.toast("A");
      vi.advanceTimersByTime(1000);
      state.app.toast("B");

      vi.advanceTimersByTime(MIN_TOAST_MS - 1000 - 1);
      expect(state.app.currentToast.value?.message).toBe("A");

      vi.advanceTimersByTime(1);
      expect(state.app.currentToast.value?.message).toBe("B");
    });

    it("dismisses the current toast as soon as the next one arrives once its minimum time has passed", async () => {
      const state = await createState();

      state.app.toast("A");
      vi.advanceTimersByTime(2000);
      state.app.toast("B");
      vi.advanceTimersByTime(0);

      expect(state.app.currentToast.value?.message).toBe("B");
    });

    it("shows a burst in order, each for the minimum time except the last", async () => {
      const state = await createState();
      const shown = recordShownToasts(state);

      for (let i = 1; i <= 5; i++) state.app.toast(`Toast ${i}`);

      vi.advanceTimersByTime(4 * MIN_TOAST_MS);
      expect(state.app.currentToast.value?.message).toBe("Toast 5");

      vi.advanceTimersByTime(FULL_TOAST_MS);
      expect(state.app.currentToast.value).toBeNull();
      expect(shown).toEqual([
        "Toast 1",
        "Toast 2",
        "Toast 3",
        "Toast 4",
        "Toast 5",
      ]);
    });

    it("shows a repeated message as two separate toasts", async () => {
      const state = await createState();

      state.app.toast("Igual");
      state.app.toast("Igual");
      const firstToastId = state.app.currentToast.value?.id;

      vi.advanceTimersByTime(MIN_TOAST_MS);

      expect(state.app.currentToast.value?.message).toBe("Igual");
      expect(state.app.currentToast.value?.id).not.toBe(firstToastId);
    });

    it("drops a waiting toast when a newer one with the same key arrives", async () => {
      const state = await createState();
      const shown = recordShownToasts(state);

      state.app.toast("Other");
      state.app.toast("Offline", { key: "connection" });
      state.app.toast("Online", { key: "connection" });

      vi.advanceTimersByTime(MIN_TOAST_MS);
      expect(state.app.currentToast.value?.message).toBe("Online");

      vi.advanceTimersByTime(FULL_TOAST_MS);
      expect(state.app.currentToast.value).toBeNull();
      expect(shown).toEqual(["Other", "Online"]);
    });

    it("never drops the toast on screen, even when a newer one shares its key", async () => {
      const state = await createState();

      state.app.toast("Offline", { key: "connection" });
      state.app.toast("Online", { key: "connection" });

      vi.advanceTimersByTime(MIN_TOAST_MS - 1);
      expect(state.app.currentToast.value?.message).toBe("Offline");

      vi.advanceTimersByTime(1);
      expect(state.app.currentToast.value?.message).toBe("Online");
    });

    it("moves the superseding toast to the end of the queue", async () => {
      const state = await createState();
      const shown = recordShownToasts(state);

      state.app.toast("Other");
      state.app.toast("Offline", { key: "connection" });
      state.app.toast("Unrelated");
      state.app.toast("Online", { key: "connection" });

      vi.advanceTimersByTime(2 * MIN_TOAST_MS + FULL_TOAST_MS);

      expect(state.app.currentToast.value).toBeNull();
      expect(shown).toEqual(["Other", "Unrelated", "Online"]);
    });

    it("does not queue a keyed toast that repeats the one already on screen", async () => {
      const state = await createState();
      const shown = recordShownToasts(state);

      state.app.toast("Offline", { key: "connection" });
      state.app.toast("Online", { key: "connection" });
      state.app.toast("Offline", { key: "connection" });

      vi.advanceTimersByTime(FULL_TOAST_MS - 1);
      expect(state.app.currentToast.value?.message).toBe("Offline");

      vi.advanceTimersByTime(1);
      expect(state.app.currentToast.value).toBeNull();
      expect(shown).toEqual(["Offline"]);
    });

    it("still queues a repeat of the toast on screen when its key differs", async () => {
      const state = await createState();
      const shown = recordShownToasts(state);

      state.app.toast("Igual", { key: "first" });
      state.app.toast("Igual", { key: "second" });

      vi.advanceTimersByTime(MIN_TOAST_MS + FULL_TOAST_MS);

      expect(state.app.currentToast.value).toBeNull();
      expect(shown).toEqual(["Igual", "Igual"]);
    });

    it("keeps every waiting toast without a key or with a different key", async () => {
      const state = await createState();
      const shown = recordShownToasts(state);

      state.app.toast("Other");
      state.app.toast("Igual");
      state.app.toast("Igual");
      state.app.toast("Offline", { key: "connection" });
      state.app.toast("Host left", { key: "host" });

      vi.advanceTimersByTime(4 * MIN_TOAST_MS + FULL_TOAST_MS);

      expect(state.app.currentToast.value).toBeNull();
      expect(shown).toEqual([
        "Other",
        "Igual",
        "Igual",
        "Offline",
        "Host left",
      ]);
    });

    it("keeps a tappable toast up for its full time even with others waiting", async () => {
      const state = await createState();

      state.app.toast("Link copied", { onClick: vi.fn() });
      state.app.toast("Next");

      vi.advanceTimersByTime(TAPPABLE_TOAST_MS - 1);
      expect(state.app.currentToast.value?.message).toBe("Link copied");

      vi.advanceTimersByTime(1);
      expect(state.app.currentToast.value?.message).toBe("Next");
    });

    it("cuts a plain toast short for a tappable one waiting behind it", async () => {
      const state = await createState();

      state.app.toast("Plain");
      state.app.toast("Link copied", { onClick: vi.fn() });

      vi.advanceTimersByTime(MIN_TOAST_MS);
      expect(state.app.currentToast.value?.message).toBe("Link copied");

      vi.advanceTimersByTime(TAPPABLE_TOAST_MS - 1);
      expect(state.app.currentToast.value?.message).toBe("Link copied");

      vi.advanceTimersByTime(1);
      expect(state.app.currentToast.value).toBeNull();
    });

    it("tapping a toast runs its action, dismisses it and shows the next one", async () => {
      const state = await createState();
      const onClick = vi.fn();

      state.app.toast("Link copied", {
        hint: "Tap to show a QR code",
        onClick,
      });
      state.app.toast("Next");
      expect(state.app.currentToast.value?.hint).toBe("Tap to show a QR code");

      vi.advanceTimersByTime(1000);
      state.app.currentToast.value?.onClick?.();
      vi.advanceTimersByTime(0);

      expect(onClick).toHaveBeenCalledTimes(1);
      expect(state.app.currentToast.value?.message).toBe("Next");

      vi.advanceTimersByTime(FULL_TOAST_MS - 1);
      expect(state.app.currentToast.value?.message).toBe("Next");

      vi.advanceTimersByTime(1);
      expect(state.app.currentToast.value).toBeNull();
    });
  });

  describe("annotationRecordKey", () => {
    it("passes the annotationRecordKey URL param to the annotations manager, so it is used as the record name instead of requiring sign-in", async () => {
      jsdom.reconfigure({
        url: "https://example.com?annotationRecordKey=custom-record",
      });
      const state = await createState();
      const recordDataSpy = vi
        .spyOn(state.os, "recordData")
        .mockResolvedValue({ success: true } as any);
      const loginSpy = vi.spyOn(state.login, "login");

      await state.annotations.saveAnnotation({
        id: "ann-1",
        bookId: "GEN",
        chapterNumber: 1,
        data: { type: "comment", html: "<p>Hi</p>" },
      });

      // Never had to sign in because the override short-circuits the lookup
      // that would otherwise fall back to the signed-in user's id.
      expect(loginSpy).not.toHaveBeenCalled();
      expect(recordDataSpy).toHaveBeenCalledWith(
        "custom-record",
        "ann-1",
        expect.any(Object),
        { marker: ["publicRead:annotations/GEN/1"] }
      );
    });

    it("uses the annotationRecordKey URL param when listing annotations for a chapter", async () => {
      jsdom.reconfigure({
        url: "https://example.com?annotationRecordKey=custom-record",
      });
      const state = await createState();
      const listDataByMarkerSpy = vi
        .spyOn(state.os, "listDataByMarker")
        .mockResolvedValue({ success: true, items: [] } as any);

      await state.annotations.listAnnotationsForChapter("GEN", 1);

      expect(listDataByMarkerSpy).toHaveBeenCalledWith(
        "custom-record",
        "publicRead:annotations/GEN/1",
        undefined
      );
    });

    it("keeps a saved annotation visible in getAnnotationsForChapter - the reactive view the UI actually renders from", async () => {
      jsdom.reconfigure({
        url: "https://example.com?annotationRecordKey=custom-record",
      });
      const state = await createState();
      vi.spyOn(state.os, "recordData").mockResolvedValue({
        success: true,
      } as any);
      const loginSpy = vi.spyOn(state.login, "login");

      state.annotations.editAnnotation({
        id: "ann-1",
        bookId: "GEN",
        chapterNumber: 1,
        data: { type: "comment", html: "<p>Hi</p>" },
      });
      await state.annotations.saveEditingAnnotation();

      // Never had to sign in, and the just-saved note shows up through the
      // same reactive view the annotation pane renders from - not just
      // through the low-level listAnnotationsForChapter/saveAnnotation calls.
      expect(loginSpy).not.toHaveBeenCalled();
      expect(
        state.annotations
          .getAnnotationsForChapter("GEN", 1)
          .value.map((a) => a.id)
      ).toEqual(["ann-1"]);
    });
  });

  // Shared by the pageTitle and meta-description suites: both read signals
  // derived from the selected tab's loaded chapter.
  function setSelectedTabChapter(
    state: SeedBibleState,
    bookId: string,
    bookName: string,
    chapterNumber: number,
    translationName = "Test Translation",
    textDirection: "ltr" | "rtl" = "ltr",
    extra: {
      content?: unknown[];
      shortName?: string;
    } = {}
  ) {
    const tab =
      state.tabs.tabs.value.find(
        (t) => t.id === state.tabs.selectedTabId.value
      ) ?? null;
    expect(tab).not.toBeNull();
    // Batched, and with translationId set to match chapterData.translation.id,
    // so the reading-state effect that watches translationId/bookId/chapterNumber
    // (and re-fetches content whenever they don't match chapterData) sees a
    // fully consistent position and never issues a real network request.
    batch(() => {
      tab!.readingState.translationId.value = "test-translation";
      tab!.readingState.bookId.value = bookId;
      tab!.readingState.chapterNumber.value = chapterNumber;
      tab!.readingState.chapterData.value = {
        translation: {
          id: "test-translation",
          name: translationName,
          shortName: extra.shortName ?? translationName,
          textDirection,
        },
        book: { id: bookId, name: bookName, abbreviation: bookId },
        chapter: {
          number: chapterNumber,
          id: `${bookId}-${chapterNumber}`,
          reference: `${bookName} ${chapterNumber}`,
          content: extra.content,
        },
        verses: [],
        notes: [],
      } as any;
    });
  }

  describe("pageTitle tag", () => {
    it("sets pageTitle from the selected book and chapter", async () => {
      const state = await createState();

      setSelectedTabChapter(state, "genesis", "Genesis", 7, "ESV");

      expect(state.app.title.value).toBe("Genesis 7 - ESV | Seed Bible");
    });

    it("updates pageTitle when the chapter changes", async () => {
      const state = await createState();

      setSelectedTabChapter(state, "genesis", "Genesis", 1, "ESV");
      expect(state.app.title.value).toBe("Genesis 1 - ESV | Seed Bible");

      setSelectedTabChapter(state, "genesis", "Genesis", 2, "ESV");
      expect(state.app.title.value).toBe("Genesis 2 - ESV | Seed Bible");
    });

    it("does not prepend an RTL marker for right-to-left translations when the UI language is left-to-right", async () => {
      const state = await createState();
      setSelectedTabChapter(state, "genesis", "Genesis", 1, "Arabic", "rtl");

      expect(state.app.title.value).toBe(`Genesis 1 - Arabic | Seed Bible`);
    });

    it("prepends an RTL marker when the UI language is right-to-left", async () => {
      const state = await createState();
      const RTLE_CHAR = "\u202B";

      await state.i18n.changeLanguage("ar");
      setSelectedTabChapter(state, "genesis", "Genesis", 1, "AAB");

      expect(state.app.title.value).toBe(
        `${RTLE_CHAR}Genesis 1 - AAB | الكتاب المقدس للبذور`
      );
    });

    it("uses the active customization's name in place of the app name", async () => {
      const state = await createState();
      setSelectedTabChapter(state, "genesis", "Genesis", 7, "ESV");
      expect(state.app.title.value).toBe("Genesis 7 - ESV | Seed Bible");

      state.customizations.editingCustomization.value = {
        id: "customization_test",
        name: "Grandma's Bible",
        variants: [
          {
            id: "variant_test",
            name: "Default",
            baseTheme: "light",
            themes: {},
            highlightColors: {},
            createdAt: 0,
            updatedAt: 0,
          },
        ],
        defaultVariantId: "variant_test",
        logoUrl: null,
        createdAt: 0,
        updatedAt: 0,
        extensionSettings: {},
        extensionSettingDefaults: {},
        extensionSensitiveProxies: {},
      };

      expect(state.app.title.value).toBe("Genesis 7 - ESV | Grandma's Bible");

      state.customizations.editingCustomization.value = null;

      expect(state.app.title.value).toBe("Genesis 7 - ESV | Seed Bible");
    });
  });

  describe("siteName tag", () => {
    it("defaults to the app name", async () => {
      const state = await createState();

      expect(state.app.siteName.value).toBe("Seed Bible");
    });

    it("uses the active customization's name in place of the app name", async () => {
      const state = await createState();

      state.customizations.editingCustomization.value = {
        id: "customization_test",
        name: "Grandma's Bible",
        variants: [
          {
            id: "variant_test",
            name: "Default",
            baseTheme: "light",
            themes: {},
            highlightColors: {},
            createdAt: 0,
            updatedAt: 0,
          },
        ],
        defaultVariantId: "variant_test",
        logoUrl: null,
        createdAt: 0,
        updatedAt: 0,
        extensionSettings: {},
        extensionSettingDefaults: {},
        extensionSensitiveProxies: {},
      };

      expect(state.app.siteName.value).toBe("Grandma's Bible");
    });
  });

  describe("customizationFavicons", () => {
    function variant(id: string, baseTheme: string, logoUrl?: string) {
      return {
        id,
        name: id,
        baseTheme,
        themes: {},
        highlightColors: {},
        ...(logoUrl ? { logoUrl } : {}),
        createdAt: 0,
        updatedAt: 0,
      };
    }

    function brand(options: {
      logoUrl: string | null;
      lightLogo?: string;
      darkLogo?: string;
    }): SeedBibleCustomization {
      return {
        id: "customization_test",
        name: "Grandma's Bible",
        variants: [
          variant("light_theme", "light", options.lightLogo),
          variant("dark_theme", "dark", options.darkLogo),
        ],
        defaultVariantId: "light_theme",
        defaultLightVariantId: "light_theme",
        defaultDarkVariantId: "dark_theme",
        logoUrl: options.logoUrl,
        createdAt: 0,
        updatedAt: 0,
        extensionSettings: {},
        extensionSettingDefaults: {},
        extensionSensitiveProxies: {},
      };
    }

    it("is null with no active customization, or one without any logo", async () => {
      const state = await createState();
      expect(state.app.customizationFavicons.value).toBeNull();

      state.customizations.editingCustomization.value = brand({
        logoUrl: null,
      });

      expect(state.app.customizationFavicons.value).toBeNull();
    });

    it("is one favicon, for every device, when both default themes show the same logo", async () => {
      const state = await createState();

      state.customizations.editingCustomization.value = brand({
        logoUrl: "https://example.com/logo.png",
      });

      expect(state.app.customizationFavicons.value).toEqual([
        { href: "https://example.com/logo.png" },
      ]);
      expect(state.app.socialImage.value?.url).toBe(
        "https://example.com/logo.png"
      );
    });

    it("is one favicon per device color scheme when the default Light and Dark themes show different logos", async () => {
      const state = await createState();

      state.customizations.editingCustomization.value = brand({
        logoUrl: "https://example.com/logo.png",
        darkLogo: "https://example.com/dark.png",
      });

      expect(state.app.customizationFavicons.value).toEqual([
        {
          href: "https://example.com/logo.png",
          media: "(prefers-color-scheme: light)",
        },
        {
          href: "https://example.com/dark.png",
          media: "(prefers-color-scheme: dark)",
        },
      ]);
      // A link preview isn't shown on a dark theme: it takes the light logo.
      expect(state.app.socialImage.value?.url).toBe(
        "https://example.com/logo.png"
      );
    });

    it("gives a scheme whose theme has no logo the other scheme's logo", async () => {
      const state = await createState();

      state.customizations.editingCustomization.value = brand({
        logoUrl: null,
        darkLogo: "https://example.com/dark.png",
      });

      expect(state.app.customizationFavicons.value).toEqual([
        { href: "https://example.com/dark.png" },
      ]);
    });
  });

  describe("customization highlight-color overrides", () => {
    it("layers the active customization variant's highlight overrides onto the rendered theme, leaving untouched ids alone", async () => {
      const state = await createState();

      state.customizations.editingCustomization.value = {
        id: "customization_test",
        name: "Grandma's Bible",
        variants: [
          {
            id: "variant_test",
            name: "Default",
            baseTheme: "light",
            themes: {},
            highlightColors: { yellow: { color: "#123456" } },
            createdAt: 0,
            updatedAt: 0,
          },
        ],
        defaultVariantId: "variant_test",
        logoUrl: null,
        createdAt: 0,
        updatedAt: 0,
        extensionSettings: {},
        extensionSettingDefaults: {},
        extensionSensitiveProxies: {},
      };

      expect(state.theme.themeCssVariables.value).toContain(
        "--sb-highlight-yellow-color: #123456;"
      );
      // An id the customization's variant doesn't override still shows the
      // base theme's own value — the merge is per-id, not a wholesale
      // replace of every highlight color.
      expect(state.theme.themeCssVariables.value).toContain(
        "--sb-highlight-green-color: #a5d6a7;"
      );

      state.customizations.editingCustomization.value = null;

      expect(state.theme.themeCssVariables.value).not.toContain(
        "--sb-highlight-yellow-color: #123456;"
      );
    });
  });

  describe("about page", () => {
    it("recognizes the /{lang}/about URL and branches every meta signal", async () => {
      jsdom.reconfigure({
        url: "https://example.com/en/about?useFreeBibleAPI=true",
      });
      const state = await createState();

      expect(state.app.isAboutPage.value).toBe(true);
      expect(state.app.title.value).toBe("About Seed Bible | Seed Bible");
      expect(state.app.description.value).toBe(
        "Seed Bible is a free Bible app built for reading Scripture together with your family, friends, and community — free forever, no ads or paywalls."
      );
      expect(state.app.socialTitle.value).toBe("About Seed Bible");
      expect(state.app.canonicalUrl.value).toBe("/en/about");
    });

    it("does not treat an ordinary reading URL as the About page", async () => {
      const state = await createState();

      expect(state.app.isAboutPage.value).toBe(false);
      setSelectedTabChapter(state, "genesis", "Genesis", 1, "ESV");
      expect(state.app.title.value).toBe("Genesis 1 - ESV | Seed Bible");
    });

    it("registers a real fullscreen pane while on /en/about", async () => {
      jsdom.reconfigure({
        url: "https://example.com/en/about?useFreeBibleAPI=true",
      });
      const state = await createState();

      const pane = state.panes.panes.value.find(
        (candidate) => candidate.id === ABOUT_PANE_ID
      );
      expect(pane).toBeDefined();
      expect(pane?.placement).toBe("fullscreen");
    });

    // Regression: opening "/en/about" as a returning visitor. Everything the
    // app restores just after mount — the saved tabs, their slot layout, the
    // saved translation, Today's auto-open — has to leave the static page
    // alone. Previously the stored tab won and Today opened on top of it.
    it("stays on the About page for a returning visitor with saved tabs", async () => {
      window.localStorage.clear();
      window.localStorage.setItem(
        "sb-tabs-state",
        JSON.stringify({
          version: 1,
          tabs: [
            {
              id: "tab-1",
              translationId: "AAB",
              bookId: "GEN",
              chapterNumber: 1,
            },
            {
              id: "tab-2",
              translationId: "NIV",
              bookId: "MAT",
              chapterNumber: 1,
            },
          ],
          selectedTabId: "tab-2",
          layout: "split-2v",
          slotTabIds: ["tab-1", "tab-2"],
          selectedSlotIndex: 1,
        })
      );
      jsdom.reconfigure({
        url: "https://example.com/en/about?useFreeBibleAPI=true",
      });

      // `todayOpen: "fromUrl"` because this is precisely about what the real
      // app does with this URL; the helper otherwise pins `?today=closed`.
      const state = await createTestSeedBibleState({ todayOpen: "fromUrl" });

      // Let anything the restores queued run, rather than only asserting on
      // the synchronous outcome. Zero-delay turns, not a fixed wait.
      for (let i = 0; i < 5; i++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }

      expect(new URL(window.location.href).pathname).toBe("/en/about");
      expect(state.app.isAboutPage.value).toBe(true);
      expect(
        state.panes.panes.value.some((pane) => pane.id === ABOUT_PANE_ID)
      ).toBe(true);
      expect(state.today.isOpen.value).toBe(false);

      window.localStorage.clear();
    });

    it("selecting a different tab closes the About pane and leaves the page, per the same rule as any fullscreen pane", async () => {
      window.localStorage.clear();
      window.history.replaceState(null, "", "/en/about");
      window.localStorage.setItem(
        "sb-tabs-state",
        JSON.stringify({
          version: 1,
          tabs: [
            {
              id: "tab-1",
              translationId: "AAB",
              bookId: "GEN",
              chapterNumber: 1,
            },
            {
              id: "tab-2",
              translationId: "NIV",
              bookId: "MAT",
              chapterNumber: 1,
            },
          ],
          selectedTabId: "tab-1",
          layout: "split-2v",
          slotTabIds: ["tab-1", "tab-2"],
          selectedSlotIndex: 0,
        })
      );
      const state = await createState();

      expect(
        state.panes.panes.value.some((pane) => pane.id === ABOUT_PANE_ID)
      ).toBe(true);

      state.app.selectTab("tab-2");

      await waitFor(() => state.app.isAboutPage.value === false);
      expect(
        state.panes.panes.value.some((pane) => pane.id === ABOUT_PANE_ID)
      ).toBe(false);
      expect(new URL(window.location.href).pathname).toBe("/en/NIV/matthew/1");

      window.localStorage.clear();
    });

    it("closing the About pane's own close button leaves the page for the selected tab", async () => {
      jsdom.reconfigure({
        url: "https://example.com/en/about?useFreeBibleAPI=true",
      });
      const state = await createState();

      expect(
        state.panes.panes.value.some((pane) => pane.id === ABOUT_PANE_ID)
      ).toBe(true);

      state.panes.closePane(ABOUT_PANE_ID, "user");

      await waitFor(() => state.app.isAboutPage.value === false);
      expect(
        state.panes.panes.value.some((pane) => pane.id === ABOUT_PANE_ID)
      ).toBe(false);
      expect(new URL(window.location.href).pathname).toBe("/en/AAB/genesis/1");
    });
  });

  describe("meta description", () => {
    const GENESIS_1 = [
      { type: "heading", content: ["The Creation"] },
      {
        type: "verse",
        number: 1,
        content: ["In the beginning God created the heavens and the earth."],
      },
      {
        type: "verse",
        number: 2,
        content: [
          "Now the earth was formless and void, and darkness was over the surface of the deep, and the Spirit of God was hovering over the surface of the waters.",
        ],
      },
    ];

    function graphemeCount(text: string): number {
      return [
        ...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(
          text
        ),
      ].length;
    }

    it("leads with the reference and quotes the chapter", async () => {
      const state = await createState();

      setSelectedTabChapter(
        state,
        "genesis",
        "Genesis",
        1,
        "Berean Standard Bible",
        "ltr",
        {
          content: GENESIS_1,
          shortName: "BSB",
        }
      );

      expect(state.app.description.value).toBe(
        "Genesis 1 (BSB): In the beginning God created the heavens and the earth. Now the earth was formless and void, and darkness was over the surface of the…"
      );
    });

    it("stays within the snippet budget and emits no verse numbers", async () => {
      const state = await createState();

      setSelectedTabChapter(state, "genesis", "Genesis", 1, "BSB", "ltr", {
        content: GENESIS_1,
        shortName: "BSB",
      });

      const description = state.app.description.value;
      expect(graphemeCount(description)).toBeLessThanOrEqual(155);
      // The only digit allowed is the chapter number in the reference.
      expect(description.replace("Genesis 1 (BSB):", "")).not.toMatch(/\d/);
    });

    it("skips the section heading rather than leading with it", async () => {
      const state = await createState();

      setSelectedTabChapter(state, "genesis", "Genesis", 1, "BSB", "ltr", {
        content: GENESIS_1,
        shortName: "BSB",
      });

      expect(state.app.description.value).not.toContain("The Creation");
    });

    it("describes the app, not just its name, when no chapter is loaded", async () => {
      const state = await createState();

      const description = state.app.description.value;

      // Regression guard: this used to emit the bare site name as the
      // description, which tells a search engine nothing.
      expect(description).not.toBe("Seed Bible");
      expect(description).toContain("study the Bible online");
    });

    it("falls back to the reference when the chapter has no quotable text", async () => {
      const state = await createState();

      setSelectedTabChapter(state, "genesis", "Genesis", 1, "BSB", "ltr", {
        content: [{ type: "line_break" }],
        shortName: "BSB",
      });

      expect(state.app.description.value).toBe(
        "Read Genesis 1 in the Seed Bible"
      );
    });

    it("falls back to the reference when chapter content is missing entirely", async () => {
      const state = await createState();

      setSelectedTabChapter(state, "genesis", "Genesis", 1, "BSB");

      expect(state.app.description.value).toBe(
        "Read Genesis 1 in the Seed Bible"
      );
    });

    // Book names come from each translation's own catalog, not a fixed short
    // label, so this branch has no inherent length ceiling either.
    it("bounds the reference-only fallback for a very long book name", async () => {
      const state = await createState();
      const longBookName =
        "The First Book of Moses Commonly Called Genesis Together With Extended Introductory Commentary And Translator Notes For The Attentive Reader Of Scripture";

      setSelectedTabChapter(state, "genesis", longBookName, 1, "BSB", "ltr", {
        content: [{ type: "line_break" }],
        shortName: "BSB",
      });

      const description = state.app.description.value;

      expect(graphemeCount(description)).toBeLessThanOrEqual(155);
      expect(description.endsWith("…")).toBe(true);
    });

    // Only observable with a reordered template: with the citation charged
    // against the budget up front, the excerpt absorbs the cut. Truncating the
    // composed string alone would chop the citation off the end instead.
    it("cuts scripture, not the citation, when the template ends with the citation", async () => {
      const state = await createState();
      const i18next = (await import("i18next")).default;
      const EN_DEFAULT =
        "{{bookName}} {{chapterNumber}} ({{translationName}}): {{excerpt}}";

      i18next.addResource(
        "en",
        "seed-bible",
        "chapter-meta-description",
        "「{{excerpt}}」— {{bookName}} {{chapterNumber}} ({{translationName}})"
      );

      try {
        setSelectedTabChapter(state, "genesis", "Genesis", 1, "Berean", "ltr", {
          content: GENESIS_1,
          shortName: "BSB",
        });

        const description = state.app.description.value;

        expect(description).toContain("— Genesis 1 (BSB)");
        expect(description.endsWith("(BSB)")).toBe(true);
        expect(graphemeCount(description)).toBeLessThanOrEqual(155);
      } finally {
        i18next.addResource(
          "en",
          "seed-bible",
          "chapter-meta-description",
          EN_DEFAULT
        );
      }
    });
  });

  describe("tab state persistence", () => {
    interface StoredTabsState {
      tabs: { id: string; slotOnly?: boolean }[];
      selectedTabId: string;
      layout: string;
      slotTabIds: (string | null)[];
      selectedSlotIndex: number | null;
    }

    const readStoredTabs = (): StoredTabsState =>
      JSON.parse(localStorage.getItem("sb-tabs-state") ?? "null");

    /**
     * Creates state and runs the post-mount storage correction, the way
     * `MainBody` does in the real app. Both are needed here: the managers seed
     * from the URL alone so the client's first render matches the SSR HTML, and
     * until `hydrateFromStorage` has read the stored tabs back, the persistence
     * effect stays blocked so it can't overwrite them with that seed.
     */
    const loadApp = async () => {
      const state = await createState();
      state.app.hydrateFromStorage();
      await new Promise((resolve) => setTimeout(resolve, 0));
      return state;
    };

    // SettingsManager reads the anonymous, device-only config store
    // (`login.localConfig`) from this key, so writing it before a bootstrap is
    // how a test simulates opening the app with panels off/on.
    const setPanelsDisabled = (disablePanels: boolean) =>
      localStorage.setItem(
        "sb-profile-config-local",
        JSON.stringify({ disablePanels })
      );

    const openSecondPane = async (state: SeedBibleState) => {
      const slot = state.tabsLayout.openTabInNewSlot(
        state.tabsLayout.slots.value[0]!.tab!.id
      );
      const clone = state.tabs.tabs.value.find(
        (tab) => tab.id === slot?.tab?.id
      )!;
      await waitForInitialLoad(clone.readingState, 1000);
    };

    it("stores the split layout together with the hidden clone backing it", async () => {
      const state = await loadApp();

      await openSecondPane(state);

      const stored = readStoredTabs();
      expect(stored.layout).toBe("split-2v");
      expect(stored.slotTabIds).toHaveLength(2);
      expect(stored.slotTabIds.every((id) => typeof id === "string")).toBe(
        true
      );
      // The second pane is backed by a hidden clone. Without it in `tabs`, the
      // restored pane would resolve to no tab and come back empty.
      expect(stored.tabs.filter((tab) => tab.slotOnly)).toHaveLength(1);
    });

    it("keeps a stored split through a load with panels disabled", async () => {
      // 1. Build a two-pane split with panels enabled.
      const withPanels = await loadApp();
      await openSecondPane(withPanels);
      expect(readStoredTabs().slotTabIds).toHaveLength(2);

      // 2. Reload with panels disabled.
      setPanelsDisabled(true);
      const panelsOff = await loadApp();
      expect(panelsOff.app.panelsEnabled.value).toBe(false);

      // The rendered view collapses to a single pane...
      expect(panelsOff.app.effectiveSlotLayout.value).toBe("single");
      expect(panelsOff.app.effectiveSlots.value).toHaveLength(1);
      // ...but the layout manager still holds the split, so that is what the
      // persistence effect writes back. Collapsing it here instead would
      // overwrite storage with a single pane and destroy the split for good.
      expect(panelsOff.tabsLayout.layout.value).toBe("split-2v");
      expect(panelsOff.tabsLayout.slots.value).toHaveLength(2);
      expect(readStoredTabs().slotTabIds).toHaveLength(2);

      // 3. Re-enable panels and reload: the split renders again.
      setPanelsDisabled(false);
      const panelsBackOn = await loadApp();
      expect(panelsBackOn.app.panelsEnabled.value).toBe(true);
      expect(panelsBackOn.app.effectiveSlotLayout.value).toBe("split-2v");
      expect(panelsBackOn.app.effectiveSlots.value).toHaveLength(2);
      expect(
        panelsBackOn.app.effectiveSlots.value.map((slot) => slot.tab?.id)
      ).toEqual(readStoredTabs().slotTabIds);
    });

    it.each(["minimal", "showcase-desktop"])(
      "does not write stored tabs from an embed=%s frame",
      async (embed) => {
        const state = await createStateWithOptions({ embed });
        const readingState = state.tabs.tabs.value[0]!.readingState;

        await readingState.selectChapter("EXO", 2);
        await waitForInitialLoad(readingState, 1000);

        expect(localStorage.getItem("sb-tabs-state")).toBeNull();
      }
    );
  });

  describe("UI language Bible translation switch", () => {
    beforeEach(async () => {
      // Language changes share the process-wide i18n instance; reset so each
      // case starts from English defaults rather than the prior test's locale.
      const i18nMod = await import("i18next");
      if (i18nMod.default.isInitialized && i18nMod.default.language !== "en") {
        await i18nMod.default.changeLanguage("en");
      }
    });

    it("keeps the current book and chapter when the new translation has that book", async () => {
      const state = await createStateWithOptions({
        responses: createLanguageSwitchResponses(),
      });
      const readingState = state.tabs.tabs.value[0]!.readingState;

      await readingState.selectChapter("EXO", 2);
      await waitForInitialLoad(readingState, 1000);
      expect(readingState.bookId.value).toBe("EXO");
      expect(readingState.chapterNumber.value).toBe(2);

      await state.i18n.requestLanguageChange("es");
      await waitForInitialLoad(readingState, 1000);

      expect(readingState.translationId.value).toBe("spa_onbv");
      expect(readingState.bookId.value).toBe("EXO");
      expect(readingState.chapterNumber.value).toBe(2);
    });

    it("passes the selected verse through when switching translation", async () => {
      const state = await createStateWithOptions({
        responses: createLanguageSwitchResponses(),
      });
      const readingState = state.tabs.tabs.value[0]!.readingState;

      await readingState.selectChapter("EXO", 2);
      await waitForInitialLoad(readingState, 1000);

      const chapter = readingState.chapterData.value!;
      const verseEntry = chapter.chapter.content.find(
        (entry) =>
          !!entry &&
          typeof entry === "object" &&
          (entry as { type?: string }).type === "verse" &&
          (entry as { number?: number }).number === 2
      );
      expect(verseEntry).toBeTruthy();

      readingState.selectVerse(
        {
          bookId: "EXO",
          chapterNumber: 2,
          verse: verseEntry as (typeof chapter.chapter.content)[number] & {
            type: "verse";
            number: number;
          },
          translationId: "AAB",
        },
        0,
        0
      );
      expect(readingState.selectedVerses.value).toHaveLength(1);

      const selectTranslationAndChapterSpy = vi.spyOn(
        readingState,
        "selectTranslationAndChapter"
      );

      await state.i18n.requestLanguageChange("es");
      await waitForInitialLoad(readingState, 1000);

      expect(selectTranslationAndChapterSpy).toHaveBeenCalledWith(
        "spa_onbv",
        "EXO",
        2,
        { scrollToVerse: 2 }
      );
      expect(readingState.translationId.value).toBe("spa_onbv");
      expect(readingState.bookId.value).toBe("EXO");
      expect(readingState.chapterNumber.value).toBe(2);
    });

    it("falls back to the first book when the new translation lacks the current book", async () => {
      const spaMatOnly = booksForTranslation(nivBooks, SPA_TRANSLATION);
      const state = await createStateWithOptions({
        responses: {
          ...createLanguageSwitchResponses({ spaBooks: spaMatOnly }),
          [privateUrl("/api/AAB/EXO/1.json")]: createResponse(
            makeChapter(aabBooks, "EXO", 1)
          ),
        },
      });
      const readingState = state.tabs.tabs.value[0]!.readingState;

      // Start on a book spa_onbv does not contain.
      await readingState.selectTranslationAndChapter("AAB", "EXO", 1);
      await waitForInitialLoad(readingState, 1000);
      expect(readingState.translationId.value).toBe("AAB");
      expect(readingState.bookId.value).toBe("EXO");

      await state.i18n.requestLanguageChange("es");
      await waitForInitialLoad(readingState, 1000);

      expect(readingState.translationId.value).toBe("spa_onbv");
      expect(readingState.bookId.value).toBe("MAT");
      expect(readingState.chapterNumber.value).toBe(1);
    });

    it("falls back to selectTranslation when the book catalog prefetch fails", async () => {
      const state = await createStateWithOptions({
        responses: createLanguageSwitchResponses(),
      });
      const readingState = state.tabs.tabs.value[0]!.readingState;

      await readingState.selectChapter("EXO", 2);
      await waitForInitialLoad(readingState, 1000);

      const selectTranslationSpy = vi.spyOn(readingState, "selectTranslation");
      const selectTranslationAndChapterSpy = vi.spyOn(
        readingState,
        "selectTranslationAndChapter"
      );
      // First call is the applicator's position-preserving prefetch; later
      // calls (from selectTranslation) should use the real catalog again.
      vi.spyOn(state.bibleData, "getTranslationBooks").mockRejectedValueOnce(
        new Error("network down")
      );

      await expect(
        state.i18n.requestLanguageChange("es")
      ).resolves.toBeUndefined();
      await waitForInitialLoad(readingState, 1000);

      expect(selectTranslationAndChapterSpy).not.toHaveBeenCalled();
      expect(selectTranslationSpy).toHaveBeenCalledWith("spa_onbv");
      expect(readingState.translationId.value).toBe("spa_onbv");
      // Degraded path: first book of the new translation, not EXO 2.
      expect(readingState.bookId.value).toBe("GEN");
      expect(readingState.chapterNumber.value).toBe(1);
    });

    it("keeps the current book and chapter when confirming a nearest-translation fallback", async () => {
      const state = await createStateWithOptions({
        responses: createLanguageSwitchResponses(),
      });
      const readingState = state.tabs.tabs.value[0]!.readingState;

      await readingState.selectChapter("EXO", 2);
      await waitForInitialLoad(readingState, 1000);

      // Gujarati has no Bible text; nearest is Hindi (hin_cvb).
      await state.i18n.requestLanguageChange("gu");
      expect(state.i18n.languageFallbackPrompt.value).toEqual({
        requestedLanguage: "gu",
        fallbackLanguage: "hi",
        fallbackTranslation: { id: "hin_cvb", language: "hin" },
      });

      await state.i18n.confirmLanguageFallback();
      await waitForInitialLoad(readingState, 1000);

      expect(readingState.translationId.value).toBe("hin_cvb");
      expect(readingState.bookId.value).toBe("EXO");
      expect(readingState.chapterNumber.value).toBe(2);
    });
  });

  describe("local chat scripture parsing", () => {
    // English book names resolve with no catalog at all, so an accented Spanish
    // name is the only text that can distinguish "books came from the selected
    // tab" from "the English-only fallback happened to match".
    function localizedSpaBooks(): TranslationBooks {
      const base = booksForTranslation(aabBooks, SPA_TRANSLATION);
      const spanishNames: Record<string, string> = {
        GEN: "Génesis",
        EXO: "Éxodo",
        MAT: "Mateo",
      };
      return {
        ...base,
        books: base.books.map((book) => ({
          ...book,
          name: spanishNames[book.id] ?? book.name,
          commonName: spanishNames[book.id] ?? book.commonName,
        })),
      };
    }

    it("resolves localized book names from the selected tab's translation", async () => {
      const state = await createStateWithOptions({
        responses: createLanguageSwitchResponses({
          spaBooks: localizedSpaBooks(),
        }),
      });
      const readingState = state.tabs.tabs.value[0]!.readingState;
      await readingState.selectTranslationAndChapter("spa_onbv", "GEN", 1);
      await waitForInitialLoad(readingState, 1000);

      const chat = state.chats.createLocalSession();
      await chat.sendMessage({ type: "text", text: "Ver Génesis 1:1" });

      expect(chat.parsedMessages.value[0]).toMatchObject({
        parts: [
          "Ver ",
          {
            type: "verse_reference",
            text: "Génesis 1:1",
            ref: { book: "GEN", chapter: 1, verse: 1 },
          },
        ],
      });
    });

    it("follows the selected tab when the user switches tabs", async () => {
      const state = await createStateWithOptions({
        responses: createLanguageSwitchResponses({
          spaBooks: localizedSpaBooks(),
        }),
      });
      const englishTabId = state.tabs.selectedTabId.value;
      const spanishTab = state.tabs.addTab();
      await waitForInitialLoad(spanishTab.readingState, 1000);
      await spanishTab.readingState.selectTranslationAndChapter(
        "spa_onbv",
        "GEN",
        1
      );
      await waitForInitialLoad(spanishTab.readingState, 1000);

      const chat = state.chats.createLocalSession();
      await chat.sendMessage({ type: "text", text: "Ver Génesis 1:1" });

      expect(chat.parsedMessages.value[0]).toMatchObject({
        parts: [
          "Ver ",
          {
            type: "verse_reference",
            ref: { book: "GEN", chapter: 1, verse: 1 },
          },
        ],
      });

      // Back on the English tab the same text is no longer a reference, which
      // is what proves the books are read from whichever tab is selected.
      state.tabs.selectTab(englishTabId);

      expect(chat.parsedMessages.value[0]).toMatchObject({
        parts: ["Ver Génesis 1:1"],
      });
    });
  });
});
describe("Profile return navigation", () => {
  beforeEach(() => {
    localStorage.clear();
    jsdom.reconfigure({ url: "https://example.com" });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const paneIds = (state: SeedBibleState) =>
    state.panes.panes.value.map((pane) => pane.id);

  it("remembers Today as the return target when Profile opens over Today", async () => {
    const state = await createState();
    state.today.open();
    await Promise.resolve();

    expect(state.today.isOpen.value).toBe(true);

    state.openProfile();
    await Promise.resolve();

    expect(state.isProfileOpen.value).toBe(true);
    expect(state.today.isOpen.value).toBe(false);
    expect(paneIds(state)).toEqual([PROFILE_PANE_ID]);

    state.restoreProfileReturnTarget();
    await Promise.resolve();

    expect(state.isProfileOpen.value).toBe(false);
    expect(state.today.isOpen.value).toBe(true);
    expect(paneIds(state)).toEqual([TODAY_PANE_ID]);
  });

  it("returns to the reader when Profile opens while Today is closed", async () => {
    const state = await createState();

    const selectedTabId = state.tabs.selectedTabId.value;
    const readingState = state.tabs.tabs.value.find(
      (tab) => tab.id === selectedTabId
    )!.readingState;

    const originalBookId = readingState.bookId.value;
    const originalChapter = readingState.chapterNumber.value;

    state.openProfile();
    await Promise.resolve();

    expect(state.isProfileOpen.value).toBe(true);

    state.restoreProfileReturnTarget();
    await Promise.resolve();

    expect(state.isProfileOpen.value).toBe(false);
    expect(state.today.isOpen.value).toBe(false);
    expect(state.tabs.selectedTabId.value).toBe(selectedTabId);
    expect(readingState.bookId.value).toBe(originalBookId);
    expect(readingState.chapterNumber.value).toBe(originalChapter);
    expect(paneIds(state)).not.toContain(PROFILE_PANE_ID);
  });

  it("defaults to the reader when Profile is opened directly from the URL", async () => {
    jsdom.reconfigure({
      url: "https://example.com/?profile=open",
    });

    const state = await createState();
    await Promise.resolve();

    expect(state.isProfileOpen.value).toBe(true);
    expect(paneIds(state)).toContain(PROFILE_PANE_ID);

    state.restoreProfileReturnTarget();
    await Promise.resolve();

    expect(state.isProfileOpen.value).toBe(false);
    expect(state.today.isOpen.value).toBe(false);
    expect(paneIds(state)).not.toContain(PROFILE_PANE_ID);
  });

  it("preserves Today as the return target when Profile is opened again", async () => {
    const state = await createState();

    state.today.open();
    await Promise.resolve();

    state.openProfile();
    await Promise.resolve();

    expect(state.isProfileOpen.value).toBe(true);
    expect(state.today.isOpen.value).toBe(false);

    // Opening Profile again must not overwrite the original target.
    state.openProfile();

    state.restoreProfileReturnTarget();
    await Promise.resolve();

    expect(state.isProfileOpen.value).toBe(false);
    expect(state.today.isOpen.value).toBe(true);
    expect(paneIds(state)).toEqual([TODAY_PANE_ID]);
  });

  it("keeps Profile open and closes Today when sign-in is cancelled", async () => {
    const state = await createState();
    const container = document.createElement("div");
    document.body.appendChild(container);

    try {
      state.today.open();
      await waitForCondition(() => state.today.isOpen.value);

      state.openProfile({ fromToday: true });
      await waitForCondition(() => state.isProfileOpen.value);

      const pane = state.panes.panes.value.find(
        (item) => item.id === PROFILE_PANE_ID
      );
      expect(pane).toBeDefined();

      const Provider = await realI18nProvider();

      act(() => {
        render(
          h(Provider, {
            i18n: state.i18n,
            children: pane!.component(),
          }),
          container
        );
      });

      const loginButton =
        container.querySelector<HTMLButtonElement>(".sb-profile-signin");
      expect(loginButton).not.toBeNull();

      await act(async () => {
        loginButton!.click();
      });

      await act(async () => {
        state.login.cancelLogin();

        await waitForCondition(
          () =>
            state.isProfileOpen.value &&
            !state.today.isOpen.value &&
            state.panes.panes.value.some((item) => item.id === PROFILE_PANE_ID)
        );
      });

      expect(state.isProfileOpen.value).toBe(true);
      expect(state.today.isOpen.value).toBe(false);
      expect(state.panes.panes.value.map((item) => item.id)).toContain(
        PROFILE_PANE_ID
      );
    } finally {
      render(null, container);
      container.remove();
    }
  });

  it("keeps Profile open when sign-in fails", async () => {
    const state = await createState();
    const container = document.createElement("div");
    document.body.appendChild(container);

    const loginSpy = vi
      .spyOn(state.login, "login")
      .mockRejectedValue(new Error("Sign-in failed"));

    const restoreSpy = vi.spyOn(state, "restoreProfileReturnTarget");

    try {
      state.openProfile();
      await waitFor(() => state.isProfileOpen.value);

      const pane = state.panes.panes.value.find(
        (item) => item.id === PROFILE_PANE_ID
      );

      expect(pane).toBeDefined();
      expect(state.isProfileOpen.value).toBe(true);

      // Render the actual Profile pane.
      const Provider = await realI18nProvider();

      act(() => {
        render(
          h(Provider, {
            i18n: state.i18n,
            children: pane!.component(),
          }),
          container
        );
      });

      const loginButton =
        container.querySelector<HTMLButtonElement>(".sb-profile-signin");

      expect(loginButton).not.toBeNull();

      // Trigger the real sign-in button handler.
      await act(async () => {
        loginButton!.click();
      });

      expect(loginSpy).toHaveBeenCalledTimes(1);

      // A failed sign-in must not restore the return target or close Profile.
      expect(restoreSpy).not.toHaveBeenCalled();
      expect(state.isProfileOpen.value).toBe(true);
    } finally {
      render(null, container);
      container.remove();
      loginSpy.mockRestore();
      restoreSpy.mockRestore();
    }
  });
  it("closes Profile and restores the return target after successful sign-in", async () => {
    const state = await createState();
    const container = document.createElement("div");
    document.body.appendChild(container);

    const loginSpy = vi.spyOn(state.login, "login").mockResolvedValue(testUser);

    try {
      // Open Today first so it becomes Profile's return target.
      state.today.open();
      await waitFor(() => state.today.isOpen.value);

      expect(state.today.isOpen.value).toBe(true);

      state.openProfile({ fromToday: true });
      await waitFor(() => state.isProfileOpen.value);

      expect(state.isProfileOpen.value).toBe(true);

      const pane = state.panes.panes.value.find(
        (item) => item.id === PROFILE_PANE_ID
      );
      expect(pane).toBeDefined();

      // Render the actual Profile pane so we can click its Log in button.
      const Provider = await realI18nProvider();

      act(() => {
        render(
          h(Provider, {
            i18n: state.i18n,
            children: pane!.component(),
          }),
          container
        );
      });

      const loginButton =
        container.querySelector<HTMLButtonElement>(".sb-profile-signin");

      expect(loginButton).not.toBeNull();

      // Exercise the real button handler.
      await act(async () => {
        loginButton!.click();

        await waitFor(
          () =>
            !state.isProfileOpen.value &&
            state.today.isOpen.value &&
            state.panes.panes.value.some((item) => item.id === TODAY_PANE_ID)
        );
      });

      expect(loginSpy).toHaveBeenCalledTimes(1);
      expect(state.isProfileOpen.value).toBe(false);
      expect(state.today.isOpen.value).toBe(true);
      expect(state.panes.panes.value.map((item) => item.id)).toEqual([
        TODAY_PANE_ID,
      ]);
    } finally {
      render(null, container);
      container.remove();
      loginSpy.mockRestore();
    }
  });
});

/**
 * Today is a fullscreen pane, and `PanesManager` gives fullscreen panes the
 * whole reader area: opening one closes every other pane, while a *side* pane
 * only replaces the existing side pane and leaves the rest alone. That second
 * rule is what let Reading plans and Discover open underneath Today, where
 * nothing could see them.
 */
describe("opening another screen while Today is up", () => {
  beforeEach(() => {
    localStorage.clear();
    jsdom.reconfigure({ url: "https://example.com" });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const paneIds = (state: SeedBibleState) =>
    state.panes.panes.value.map((pane) => pane.id);

  const openToday = async (state: SeedBibleState) => {
    state.today.open();
    await Promise.resolve();
    expect(paneIds(state)).toContain(TODAY_PANE_ID);
    expect(state.today.isOpen.value).toBe(true);
  };

  it("closes Today when a fullscreen pane opens over it", async () => {
    // A generic pane rather than Profile: this is about Today stepping aside,
    // and Profile carries its own `?profile=` URL binding whose imperative
    // setter behaves differently under jsdom than at boot.
    const state = await createState();
    await openToday(state);

    state.panes.openPane({
      id: "test-fullscreen-pane",
      placement: "fullscreen",
      title: () => null,
      component: () => null,
    });
    await Promise.resolve();

    expect(paneIds(state)).toEqual(["test-fullscreen-pane"]);
    expect(state.today.isOpen.value).toBe(false);
  });
  it("restores Today after opening Profile from the phone toolbar and signing in", async () => {
    const state = await createState();

    // Use the same responsive-state approach as the existing tests.
    (state.app.viewportWidth as unknown as { value: number }).value =
      MOBILE_BREAKPOINT - 1;

    const toolbarContainer = document.createElement("div");
    const profileContainer = document.createElement("div");

    document.body.append(toolbarContainer, profileContainer);

    const loginSpy = vi.spyOn(state.login, "login").mockResolvedValue(testUser);

    try {
      expect(state.app.isMobile.value).toBe(true);

      // Open Today first.
      await act(async () => {
        state.today.open();
        await waitFor(() => state.today.isOpen.value);
      });

      expect(state.today.isOpen.value).toBe(true);

      const Provider = await realI18nProvider();

      // Render the actual toolbar.
      await act(async () => {
        render(
          h(Provider, {
            i18n: state.i18n,
            children: h(BibleReaderToolbar, { state }),
          }),
          toolbarContainer
        );
      });

      // Find and click the mobile You tab.
      const youButton = toolbarContainer.querySelector<HTMLButtonElement>(
        '.sb-reader-toolbar-mobile-tab-button[aria-label="You"]'
      );

      expect(youButton).not.toBeNull();

      await act(async () => {
        youButton!.click();

        await waitFor(
          () => state.isProfileOpen.value && !state.today.isOpen.value
        );
      });

      expect(state.isProfileOpen.value).toBe(true);
      expect(state.today.isOpen.value).toBe(false);

      // Render the Profile pane.
      const profilePane = state.panes.panes.value.find(
        (item) => item.id === PROFILE_PANE_ID
      );

      expect(profilePane).toBeDefined();

      await act(async () => {
        render(
          h(Provider, {
            i18n: state.i18n,
            children: profilePane!.component(),
          }),
          profileContainer
        );
      });

      // Click the actual sign-in button.
      const loginButton =
        profileContainer.querySelector<HTMLButtonElement>(".sb-profile-signin");

      expect(loginButton).not.toBeNull();

      await act(async () => {
        loginButton!.click();

        await waitFor(
          () =>
            !state.isProfileOpen.value &&
            state.today.isOpen.value &&
            state.panes.panes.value.length === 1 &&
            state.panes.panes.value[0]!.id === TODAY_PANE_ID
        );
      });

      // Profile closes and Today is restored after successful sign-in.
      expect(loginSpy).toHaveBeenCalledTimes(1);
      expect(state.isProfileOpen.value).toBe(false);
      expect(state.today.isOpen.value).toBe(true);

      expect(state.panes.panes.value.map((item) => item.id)).toEqual([
        TODAY_PANE_ID,
      ]);
    } finally {
      render(null, toolbarContainer);
      render(null, profileContainer);

      toolbarContainer.remove();
      profileContainer.remove();

      loginSpy.mockRestore();
    }
  });

  it("does not restore Today if Profile is closed before sign-in completes", async () => {
    const state = await createState();
    const container = document.createElement("div");
    document.body.appendChild(container);

    let resolveLogin!: (user: UserInfo | null) => void;

    const loginPromise = new Promise<UserInfo | null>((resolve) => {
      resolveLogin = resolve;
    });

    const loginSpy = vi
      .spyOn(state.login, "login")
      .mockReturnValue(loginPromise);

    try {
      // Today is the return target for Profile.
      state.today.open();
      await waitFor(() => state.today.isOpen.value);

      expect(state.today.isOpen.value).toBe(true);

      state.openProfile({ fromToday: true });
      await waitFor(() => state.isProfileOpen.value);

      expect(state.isProfileOpen.value).toBe(true);
      expect(state.today.isOpen.value).toBe(false);

      const pane = state.panes.panes.value.find(
        (item) => item.id === PROFILE_PANE_ID
      );
      expect(pane).toBeDefined();

      const Provider = await realI18nProvider();

      act(() => {
        render(
          h(Provider, {
            i18n: state.i18n,
            children: pane!.component(),
          }),
          container
        );
      });

      const loginButton =
        container.querySelector<HTMLButtonElement>(".sb-profile-signin");

      expect(loginButton).not.toBeNull();

      // Start sign-in and leave its promise unresolved.
      await act(async () => {
        loginButton!.click();
        await waitFor(() => loginSpy.mock.calls.length === 1);
      });

      expect(loginSpy).toHaveBeenCalledTimes(1);

      // Close Profile while sign-in is still pending.
      await act(async () => {
        state.closeProfile();
        await waitFor(() => !state.isProfileOpen.value);
      });

      expect(state.isProfileOpen.value).toBe(false);
      expect(state.today.isOpen.value).toBe(false);

      // Resolve sign-in after Profile has already closed.
      await act(async () => {
        resolveLogin(testUser);
        await loginPromise;

        await waitFor(
          () => !state.isProfileOpen.value && !state.today.isOpen.value
        );
      });

      // A late login result must not restore the previous return target.
      expect(state.isProfileOpen.value).toBe(false);
      expect(state.today.isOpen.value).toBe(false);
    } finally {
      render(null, container);
      container.remove();
      loginSpy.mockRestore();
    }
  });

  it("opens playlist history as its own screen", async () => {
    const state = await createState();

    state.openPlaylistHistory();
    await Promise.resolve();

    expect(state.isPlaylistHistoryOpen.value).toBe(true);
    expect(paneIds(state)).toEqual([PLAYLIST_HISTORY_PANE_ID]);
  });

  it("opens playlist history from a ?playlist-history=open link", async () => {
    jsdom.reconfigure({
      url: "https://example.com/?playlist-history=open",
    });
    const state = await createState();

    expect(state.isPlaylistHistoryOpen.value).toBe(true);
    expect(paneIds(state)).toEqual([PLAYLIST_HISTORY_PANE_ID]);
  });

  it("clears playlist history when its pane is closed", async () => {
    const state = await createState();
    state.openPlaylistHistory();
    await Promise.resolve();

    state.panes.closePane(PLAYLIST_HISTORY_PANE_ID);
    await Promise.resolve();

    expect(state.isPlaylistHistoryOpen.value).toBe(false);
    expect(paneIds(state)).not.toContain(PLAYLIST_HISTORY_PANE_ID);
  });

  it("returns to Profile from the playlist history back button", async () => {
    const state = await createState();
    state.openProfile();
    await Promise.resolve();
    state.openPlaylistHistory();
    await Promise.resolve();
    expect(state.isProfileOpen.value).toBe(false);
    expect(state.isPlaylistHistoryOpen.value).toBe(true);

    const pane = state.panes.panes.value.find(
      (item) => item.id === PLAYLIST_HISTORY_PANE_ID
    );
    const container = document.createElement("div");
    document.body.appendChild(container);
    try {
      const Provider = await realI18nProvider();
      act(() => {
        render(
          h(Provider, {
            i18n: state.i18n,
            children: pane?.leading?.() ?? null,
          }),
          container
        );
      });
      const back = container.querySelector(
        ".sb-profile-pane-back"
      ) as HTMLButtonElement;
      expect(back).not.toBeNull();
      act(() => {
        back.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
    } finally {
      render(null, container);
      container.remove();
    }

    expect(state.isPlaylistHistoryOpen.value).toBe(false);
    expect(state.isProfileOpen.value).toBe(true);
    expect(paneIds(state)).toEqual([PROFILE_PANE_ID]);
  });
});

describe("the full-screen Extensions page", () => {
  beforeEach(() => {
    localStorage.clear();
    jsdom.reconfigure({ url: "https://example.com" });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const paneIds = (state: SeedBibleState) =>
    state.panes.panes.value.map((pane) => pane.id);
  const query = () => new URL(window.location.href).searchParams;

  /** Renders the pane's back button, returning it (or null when there's none). */
  const renderBackButton = async (
    state: SeedBibleState,
    container: HTMLElement
  ) => {
    const pane = state.panes.panes.value.find(
      (item) => item.id === EXTENSIONS_PANE_ID
    );
    const Provider = await realI18nProvider();
    const Leading = pane?.leading;
    act(() => {
      render(
        h(Provider, {
          i18n: state.i18n,
          children: Leading ? h(Leading, {}) : null,
        }),
        container
      );
    });
    return container.querySelector(
      ".sb-extensions-page-back"
    ) as HTMLButtonElement | null;
  };

  it("stays up when it's opened over Today", async () => {
    const state = await createState();
    state.today.open();
    await Promise.resolve();

    state.openExtensions();
    await Promise.resolve();

    expect(state.isExtensionsOpen.value).toBe(true);
    expect(state.today.isOpen.value).toBe(false);
    expect(paneIds(state)).toEqual([EXTENSIONS_PANE_ID]);
    expect(query().get("extensions")).toBe("open");
  });

  it("puts the open extension's page in the URL", async () => {
    const state = await createState();

    state.openExtensions("demo-extension");
    await Promise.resolve();

    expect(state.extensionsPageEntryId.value).toBe("demo-extension");
    expect(query().get("extensions")).toBe("open");
    expect(query().get("extension")).toBe("demo-extension");
  });

  it("opens at an extension's page from a link", async () => {
    jsdom.reconfigure({
      url: "https://example.com/?extensions=open&extension=demo-extension",
    });
    const state = await createState();

    expect(state.isExtensionsOpen.value).toBe(true);
    expect(state.extensionsPageEntryId.value).toBe("demo-extension");
    expect(paneIds(state)).toEqual([EXTENSIONS_PANE_ID]);
  });

  it("forgets the page when its pane is closed", async () => {
    const state = await createState();
    state.openExtensions("demo-extension");
    await Promise.resolve();

    state.panes.closePane(EXTENSIONS_PANE_ID);
    await Promise.resolve();

    expect(state.isExtensionsOpen.value).toBe(false);
    expect(state.extensionsPageEntryId.value).toBeNull();
    expect(query().get("extensions")).toBeNull();
    expect(query().get("extension")).toBeNull();

    // Reopened, it lists them all rather than going back to that page.
    state.openExtensions();
    await Promise.resolve();
    expect(state.extensionsPageEntryId.value).toBeNull();
  });

  it("goes back from an extension's page to the list", async () => {
    const state = await createState();
    const container = document.createElement("div");
    document.body.appendChild(container);
    try {
      state.openExtensions();
      await Promise.resolve();
      expect(await renderBackButton(state, container)).toBeNull();

      state.openExtensions("demo-extension");
      await Promise.resolve();
      const back = await renderBackButton(state, container);
      expect(back).not.toBeNull();
      act(() => {
        back!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
    } finally {
      render(null, container);
      container.remove();
    }

    expect(state.isExtensionsOpen.value).toBe(true);
    expect(state.extensionsPageEntryId.value).toBeNull();
    expect(query().get("extension")).toBeNull();
  });
});

describe("the full-screen Custom Branding editor", () => {
  beforeEach(() => {
    localStorage.clear();
    jsdom.reconfigure({ url: "https://example.com" });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const BRANDING: SeedBibleCustomization = {
    id: "branding-1",
    name: "Our church",
    variants: ["light-theme", "dark-theme"].map((id) => ({
      id,
      name: id,
      baseTheme: id === "light-theme" ? "light" : "dark",
      themes: {},
      highlightColors: {},
      createdAt: 1,
      updatedAt: 1,
    })),
    defaultVariantId: "light-theme",
    logoUrl: null,
    createdAt: 1,
    updatedAt: 1,
    extensionSettings: {},
    extensionSettingDefaults: {},
    extensionSensitiveProxies: {},
  };

  const editorPane = (state: SeedBibleState) =>
    state.panes.panes.value.find(
      (pane) => pane.id === CUSTOMIZATION_EDIT_PANE_ID
    );
  const query = () => new URL(window.location.href).searchParams;

  async function createEditingState(onBack?: () => void) {
    const state = await createState();
    state.customizations.customizations.value = [BRANDING];
    state.openCustomizationEditor(BRANDING.id, { onBack });
    await Promise.resolve();
    return state;
  }

  /** Renders the pane's back button and clicks it, if there is one. */
  async function clickBack(state: SeedBibleState): Promise<boolean> {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const Provider = await realI18nProvider();
    try {
      act(() => {
        render(
          h(Provider, {
            i18n: state.i18n,
            children: h(CustomizationEditPaneLeading, { state }),
          }),
          container
        );
      });
      const back = container.querySelector("button");
      if (!back) {
        return false;
      }
      act(() => {
        back.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      return true;
    } finally {
      render(null, container);
      container.remove();
    }
  }

  it("opens full-screen over the screen it was opened from", async () => {
    const state = await createState();
    state.openAdmin();
    await Promise.resolve();
    state.customizations.customizations.value = [BRANDING];

    state.openCustomizationEditor(BRANDING.id);
    await Promise.resolve();

    expect(state.panes.panes.value.map((pane) => pane.id)).toEqual([
      CUSTOMIZATION_EDIT_PANE_ID,
    ]);
    expect(editorPane(state)?.placement).toBe("fullscreen");
    expect(state.customizations.editingCustomization.value?.id).toBe(
      BRANDING.id
    );
    expect(query().get("edit-branding")).toBe(BRANDING.id);
  });

  it("puts the section and the theme being edited in the URL", async () => {
    const state = await createEditingState();

    state.showCustomizationEditorSection("people");
    await Promise.resolve();
    expect(query().get("branding-section")).toBe("people");
    expect(query().get("branding-theme")).toBeNull();

    batch(() => {
      state.customizations.editingVariantId.value = "dark-theme";
      state.showCustomizationEditorSection("theme");
    });
    await Promise.resolve();
    expect(query().get("branding-section")).toBe("theme");
    expect(query().get("branding-theme")).toBe("dark-theme");
  });

  it("opens at a theme from a link once the Custom Brandings have loaded", async () => {
    jsdom.reconfigure({
      url: "https://example.com/?edit-branding=branding-1&branding-section=theme&branding-theme=dark-theme",
    });
    const state = await createState();
    expect(editorPane(state)).toBeDefined();
    expect(state.customizationEditorSection.value).toBe("theme");

    state.customizations.customizations.value = [BRANDING];
    await Promise.resolve();

    expect(state.customizations.editingCustomization.value?.id).toBe(
      BRANDING.id
    );
    expect(state.customizations.editingVariantId.value).toBe("dark-theme");
  });

  it("loads the signed-in person's Custom Brandings when a reload lands on the editor", async () => {
    jsdom.reconfigure({
      url: `https://example.com/?edit-branding=${BRANDING.id}`,
    });
    const state = await createState();
    vi.spyOn(state.os, "listAllDataByMarker").mockImplementation((async (
      recordName: string,
      marker: string
    ) => ({
      success: true,
      items:
        recordName === "user-1" && marker === CUSTOMIZATION_MARKER
          ? [{ address: BRANDING.id, data: BRANDING }]
          : [],
    })) as never);
    vi.spyOn(state.os, "listDataByMarker").mockResolvedValue({
      success: true,
      items: [],
    } as never);
    vi.spyOn(state.os, "listStudios").mockResolvedValue({
      success: true,
      studios: [],
    } as never);
    // Signing in loads saved settings; this account has none.
    vi.spyOn(state.os, "getData").mockResolvedValue({
      success: false,
      errorCode: "data_not_found",
      errorMessage: "Data not found",
    } as never);

    state.os.sessionKey.value = formatV1SessionKey(
      "user-1",
      "session-1",
      "secret-1",
      Date.now() + 60 * 60 * 1000
    );

    await waitFor(
      () => state.customizations.editingCustomization.value?.id === BRANDING.id
    );
    expect(editorPane(state)).toBeDefined();
  });

  it("ignores a section in a link that isn't one", async () => {
    jsdom.reconfigure({
      url: "https://example.com/?edit-branding=branding-1&branding-section=nonsense",
    });
    const state = await createState();

    expect(state.customizationEditorSection.value).toBeNull();
  });

  it("forgets the editor and its draft when the pane is closed", async () => {
    const state = await createEditingState();
    state.showCustomizationEditorSection("icons");
    await Promise.resolve();

    state.panes.closePane(CUSTOMIZATION_EDIT_PANE_ID);
    await Promise.resolve();

    expect(state.customizationEditorId.value).toBeNull();
    expect(state.customizationEditorSection.value).toBeNull();
    expect(state.customizations.editingCustomization.value).toBeNull();
    expect(query().get("edit-branding")).toBeNull();
    expect(query().get("branding-section")).toBeNull();
  });

  it("goes back from a theme to the theme list", async () => {
    const onBack = vi.fn();
    const state = await createEditingState(onBack);
    batch(() => {
      state.customizations.editingVariantId.value = "dark-theme";
      state.showCustomizationEditorSection("theme");
    });

    expect(await clickBack(state)).toBe(true);

    expect(state.customizationEditorSection.value).toBe("themes");
    expect(editorPane(state)).toBeDefined();
    expect(onBack).not.toHaveBeenCalled();
  });

  it("goes back out to the screen it was opened from", async () => {
    const onBack = vi.fn();
    const state = await createEditingState(onBack);

    expect(await clickBack(state)).toBe(true);

    expect(editorPane(state)).toBeUndefined();
    expect(state.customizationEditorId.value).toBeNull();
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("asks about unsaved changes before going back out", async () => {
    const onBack = vi.fn();
    const state = await createEditingState(onBack);
    state.customizations.updateEditingName("Our new name");
    expect(state.customizations.hasUnsavedChanges.value).toBe(true);

    await clickBack(state);

    expect(state.modals.modals.value.map((modal) => modal.id)).toContain(
      "customization-unsaved-changes-confirm"
    );
    expect(editorPane(state)).toBeDefined();
    expect(onBack).not.toHaveBeenCalled();
    state.customizations.discardEditingCustomization();
  });

  it("previews each theme in the app when Back and Forward move between them", async () => {
    const state = await createEditingState();
    const selectActiveVariant = vi.spyOn(
      state.customizations,
      "selectActiveVariant"
    );
    const openTheme = async (variantId: string) => {
      batch(() => {
        state.customizations.editingVariantId.value = variantId;
        state.showCustomizationEditorSection("theme");
      });
      await Promise.resolve();
    };
    await openTheme("light-theme");
    state.showCustomizationEditorSection("themes");
    await Promise.resolve();
    await openTheme("dark-theme");
    selectActiveVariant.mockClear();

    // Back to the theme list, then back again to the first theme.
    window.history.back();
    await waitFor(() => query().get("branding-section") === "themes");
    window.history.back();
    await waitFor(() => query().get("branding-theme") === "light-theme");

    expect(state.customizationEditorSection.value).toBe("theme");
    expect(state.customizations.editingVariantId.value).toBe("light-theme");
    expect(selectActiveVariant).toHaveBeenCalledWith("light-theme");

    window.history.forward();
    await waitFor(() => query().get("branding-section") === "themes");
    window.history.forward();
    await waitFor(() => query().get("branding-theme") === "dark-theme");

    expect(state.customizations.editingVariantId.value).toBe("dark-theme");
    expect(selectActiveVariant).toHaveBeenLastCalledWith("dark-theme");
  });

  it("goes back to the screen it was opened from after deleting the Custom Branding", async () => {
    const state = await createState();
    vi.spyOn(state.os, "listAllDataByMarker").mockResolvedValue({
      success: true,
      items: [],
    } as never);
    vi.spyOn(state.os, "listDataByMarker").mockResolvedValue({
      success: true,
      items: [],
    } as never);
    // Signing in loads saved settings; this account has none.
    vi.spyOn(state.os, "getData").mockResolvedValue({
      success: false,
      errorCode: "data_not_found",
      errorMessage: "Data not found",
    } as never);
    vi.spyOn(state.os, "eraseData").mockResolvedValue({
      success: true,
    } as never);
    state.os.sessionKey.value = formatV1SessionKey(
      "user-1",
      "session-1",
      "secret-1",
      Date.now() + 60 * 60 * 1000
    );
    await waitFor(() => state.login.userId.value === "user-1");
    state.customizations.customizations.value = [BRANDING];
    const onBack = vi.fn();
    state.openCustomizationEditor(BRANDING.id, { onBack });
    await Promise.resolve();

    confirmDeleteCustomization(state, BRANDING);
    const modal = state.modals.modals.value.find(
      (item) => item.id === `delete-customization-confirm-${BRANDING.id}`
    );
    const container = document.createElement("div");
    document.body.appendChild(container);
    const Provider = await realI18nProvider();
    try {
      act(() => {
        render(
          h(Provider, {
            i18n: state.i18n,
            children: modal!.content({ t: state.i18n.t }),
          }),
          container
        );
      });
      const deleteButton = container.querySelector(".sb-delete-button");
      act(() => {
        deleteButton!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      await waitFor(() => onBack.mock.calls.length > 0);
    } finally {
      render(null, container);
      container.remove();
    }

    expect(state.customizations.customizations.value).toEqual([]);
    expect(editorPane(state)).toBeUndefined();
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("shows the theme list for a link to a theme that doesn't exist", async () => {
    window.history.replaceState(
      null,
      "",
      `/?edit-branding=${BRANDING.id}&branding-section=theme&branding-theme=deleted-theme`
    );
    const state = await createState();
    state.customizations.customizations.value = [BRANDING];
    await waitFor(
      () => state.customizations.editingCustomization.value?.id === BRANDING.id
    );

    expect(state.customizationEditorSection.value).toBe("themes");
    await waitFor(() => query().get("branding-section") === "themes");
  });

  it("shows the theme list for a link to the theme editor that names no theme", async () => {
    window.history.replaceState(
      null,
      "",
      `/?edit-branding=${BRANDING.id}&branding-section=theme`
    );
    const state = await createState();

    expect(state.customizationEditorSection.value).toBe("themes");
  });

  it("has no back button when there's nowhere to go back to", async () => {
    const state = await createEditingState();

    expect(await clickBack(state)).toBe(false);
  });
});

const PLAYLIST_USER_ID = "user-1";

/**
 * This file stubs `I18nProvider` so it renders children with no context.
 * Profile and the history back button call `useI18n`, so they need the real
 * provider from the unmocked module.
 */
async function realI18nProvider() {
  const actual = await vi.importActual<
    typeof import("@packages/seed-bible/seed-bible/i18n/I18nManager")
  >("@packages/seed-bible/seed-bible/i18n/I18nManager");
  return actual.I18nProvider;
}

function profileHistoryEntry() {
  return PlaylistPlayHistorySchema.parse({
    id: "playlist_history_1",
    recordName: PLAYLIST_USER_ID,
    userId: PLAYLIST_USER_ID,
    playlistId: "playlist-1",
    playlistRecordName: PLAYLIST_USER_ID,
    playlistTitle: "Morning",
    playlistDescription: null,
    previousHistoryId: null,
    totalSteps: 1,
    currentStep: 0,
    lastItem: { type: "html", html: "<p>hi</p>" },
    startedAtMs: 1,
    endedAtMs: null,
    durationMs: 0,
    createdAtMs: 1,
    updatedAtMs: 1,
  });
}

function htmlPlaylist() {
  return PlaylistSchema.parse({
    id: "playlist-1",
    recordName: PLAYLIST_USER_ID,
    authorUserId: PLAYLIST_USER_ID,
    title: "Morning",
    description: null,
    items: [{ type: "html", html: "<p>hi</p>" }],
    createdAtMs: 1,
    updatedAtMs: 1,
  });
}

describe("continuing a playlist from Profile", () => {
  let container: HTMLDivElement;
  let active: SeedBibleState | null = null;

  beforeEach(() => {
    localStorage.clear();
    jsdom.reconfigure({ url: "https://example.com" });
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    if (active) {
      active.os.sessionKey.value = null;
      active = null;
    }
    render(null, container);
    container.remove();
    localStorage.removeItem("sessionKey");
    vi.restoreAllMocks();
  });

  async function signedInProfile(state: SeedBibleState) {
    vi.spyOn(state.os, "listAllDataByMarker").mockResolvedValue({
      success: true,
      items: [],
    } as never);
    vi.spyOn(state.os, "listDataByMarker").mockResolvedValue({
      success: true,
      items: [],
    } as never);
    vi.spyOn(state.os, "recordData").mockResolvedValue({
      success: true,
    } as never);
    vi.spyOn(state.os, "eraseData").mockResolvedValue({
      success: true,
    } as never);
    state.os.sessionKey.value = formatV1SessionKey(
      PLAYLIST_USER_ID,
      "session-1",
      "secret-1",
      Date.now() + 60 * 60 * 1000
    );
    await waitFor(() => state.login.userId.value === PLAYLIST_USER_ID);
    await new Promise((resolve) => setTimeout(resolve, 0));
    state.playlists.userPlaylistHistory.value = [profileHistoryEntry()];
    state.openProfile();
    await Promise.resolve();
    const pane = state.panes.panes.value.find(
      (item) => item.id === PROFILE_PANE_ID
    );
    const Provider = await realI18nProvider();
    act(() => {
      render(
        h(Provider, {
          i18n: state.i18n,
          children: pane?.component() ?? null,
        }),
        container
      );
    });
  }

  function continueButton() {
    return container.querySelector(
      ".sb-profile-playlist-continue"
    ) as HTMLButtonElement;
  }

  it("leaves Profile open and toasts when the playlist cannot be loaded", async () => {
    const state = await createState();
    active = state;
    vi.spyOn(state.os, "getData").mockResolvedValue({
      success: false,
      errorCode: "not_found",
      errorMessage: "not found",
    });
    await signedInProfile(state);

    await act(async () => {
      continueButton().dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await waitFor(
      () =>
        state.app.currentToast.value?.message ===
        "Couldn't open that playlist. It may have been deleted."
    );

    expect(state.isProfileOpen.value).toBe(true);
  });

  it("closes Profile only after the playlist has loaded", async () => {
    const state = await createState();
    active = state;
    let finishLoad: (() => void) | null = null;
    vi.spyOn(state.os, "getData").mockImplementation(
      async (_recordName: string, address: string) => {
        if (address !== "playlist-1") {
          return {
            success: false,
            errorCode: "data_not_found" as const,
            errorMessage: "Data not found",
          };
        }
        return new Promise((resolve) => {
          finishLoad = () => {
            resolve({
              success: true,
              data: htmlPlaylist(),
            } as never);
          };
        });
      }
    );
    await signedInProfile(state);

    act(() => {
      continueButton().dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(state.isProfileOpen.value).toBe(true);

    await act(async () => {
      finishLoad?.();
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(state.isProfileOpen.value).toBe(false);
  });
});

describe("editors opened from Profile and Your content", () => {
  let container: HTMLDivElement;
  let active: SeedBibleState | null = null;

  beforeEach(() => {
    localStorage.clear();
    jsdom.reconfigure({ url: "https://example.com" });
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    if (active) {
      active.os.sessionKey.value = null;
      active = null;
    }
    render(null, container);
    container.remove();
    localStorage.removeItem("sessionKey");
    vi.restoreAllMocks();
  });

  async function signedInDesktopState() {
    const state = await createState();
    active = state;
    (state.app.viewportWidth as unknown as { value: number }).value = 1200;
    vi.spyOn(state.os, "listAllData").mockResolvedValue({
      success: true,
      items: [],
    } as never);
    vi.spyOn(state.os, "listAllDataByMarker").mockResolvedValue({
      success: true,
      items: [],
    } as never);
    vi.spyOn(state.os, "listDataByMarker").mockResolvedValue({
      success: true,
      items: [],
    } as never);
    vi.spyOn(state.os, "getData").mockResolvedValue({
      success: false,
      errorCode: "data_not_found",
      errorMessage: "Data not found",
    } as never);
    vi.spyOn(state.os, "recordData").mockResolvedValue({
      success: true,
    } as never);
    vi.spyOn(state.os, "eraseData").mockResolvedValue({
      success: true,
    } as never);
    state.os.sessionKey.value = formatV1SessionKey(
      PLAYLIST_USER_ID,
      "session-1",
      "secret-1",
      Date.now() + 60 * 60 * 1000
    );
    await waitFor(() => state.login.userId.value === PLAYLIST_USER_ID);
    await new Promise((resolve) => setTimeout(resolve, 0));
    return state;
  }

  async function renderPane(state: SeedBibleState, paneId: string) {
    await waitFor(() => state.panes.panes.value.some((p) => p.id === paneId));
    const pane = state.panes.panes.value.find((p) => p.id === paneId);
    const Provider = await realI18nProvider();
    act(() => {
      render(
        h(Provider, {
          i18n: state.i18n,
          children: pane?.component() ?? null,
        }),
        container
      );
    });
  }

  function click(element: Element | null | undefined) {
    if (!element) throw new Error("Nothing to click.");
    act(() => {
      element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  }

  function playlistEditorBack() {
    return container.querySelector(".sb-pe-panel-header .sb-pe-back");
  }

  // Docked rather than fullscreen, so a plan being built can take verses
  // picked in the reader, the way the playlist editor can.
  it("docks the plans pane beside the reader on desktop", async () => {
    const state = await signedInDesktopState();
    state.openProfile();
    await renderPane(state, PROFILE_PANE_ID);

    click(container.querySelector(".sb-profile-plans"));

    const plansPane = state.app.effectivePanes.value.find(
      (pane) => pane.id === READING_PLANS_PANE_ID
    );
    expect(plansPane?.placement).toBe("side");
    expect(state.isProfileOpen.value).toBe(false);
  });

  // A playlist that's been saved closes to its own page, wherever the editor
  // was opened from.
  it("goes to the playlist's page when backing out of a playlist edited from Your content", async () => {
    const state = await signedInDesktopState();
    state.playlists.userPlaylists.value = [htmlPlaylist()];
    state.openYourContent();
    await renderPane(state, YOUR_CONTENT_PANE_ID);

    click(container.querySelector(".sb-discover-item-menu"));
    click(
      Array.from(document.body.querySelectorAll(".sb-context-menu-item")).find(
        (item) => item.textContent?.includes("Edit")
      )
    );
    expect(state.isYourContentOpen.value).toBe(false);

    await renderPane(state, DISCOVER_PANE_ID);
    click(playlistEditorBack());

    expect(state.playlists.editingPlaylist.value).toBeNull();
    expect(state.isYourContentOpen.value).toBe(false);
    expect(state.playlists.playlistPage.value?.item.id).toBe(htmlPlaylist().id);
  });

  // Discover is a popup on desktop and a pane on a phone.
  const discoverLayouts = [
    {
      layout: "desktop",
      openDiscover: async () => {
        const state = await signedInDesktopState();
        state.sidebar.openSearchPanel();
        return state;
      },
      isDiscoverOpen: (state: SeedBibleState) =>
        state.sidebar.isSearchPanelOpen.value,
    },
    {
      layout: "a phone",
      openDiscover: async () => {
        const state = await signedInDesktopState();
        (state.app.viewportWidth as unknown as { value: number }).value =
          MOBILE_BREAKPOINT;
        state.playlists.view.value = "discover";
        return state;
      },
      isDiscoverOpen: (state: SeedBibleState) =>
        state.panes.panes.value.some((pane) => pane.id === DISCOVER_PANE_ID),
    },
  ];

  it.each(discoverLayouts)(
    "shows Discover again on $layout when Back leaves a playlist page opened from it",
    async ({ openDiscover, isDiscoverOpen }) => {
      const state = await openDiscover();
      await waitFor(() => isDiscoverOpen(state));

      state.playlists.openPlaylistPage(htmlPlaylist());
      await waitFor(() => !isDiscoverOpen(state));

      expect(state.playlists.backFromPlaylistPage()).toBe(true);

      await waitFor(() => isDiscoverOpen(state));
      expect(state.playlists.playlistPage.value).toBeNull();
    }
  );

  it.each(discoverLayouts)(
    "shows Discover again on $layout when Back leaves a playlist opened from playlist history",
    async ({ openDiscover, isDiscoverOpen }) => {
      const state = await openDiscover();
      vi.spyOn(state.os, "getData").mockResolvedValue({
        success: true,
        data: htmlPlaylist(),
      } as never);
      await waitFor(() => isDiscoverOpen(state));

      await state.playlists.playFromHistory(profileHistoryEntry());
      await waitFor(() => !isDiscoverOpen(state));
      expect(state.playlists.playlistPage.value?.item.id).toBe(
        htmlPlaylist().id
      );

      expect(state.playlists.backFromPlaylistPage()).toBe(true);

      await waitFor(() => isDiscoverOpen(state));
      expect(state.playlists.playlistPage.value).toBeNull();
    }
  );

  function buttonWithText(root: ParentNode, text: string) {
    return Array.from(root.querySelectorAll("button")).find((button) =>
      button.textContent?.includes(text)
    );
  }

  it.each(discoverLayouts)(
    "shows Discover again on $layout when Back leaves a playlist page returned to after Start Reading",
    async ({ openDiscover, isDiscoverOpen }) => {
      const state = await openDiscover();
      await waitFor(() => isDiscoverOpen(state));
      state.playlists.openPlaylistPage(htmlPlaylist());
      await renderPane(state, PLAYLIST_PAGE_PANE_ID);

      const pageUrl = state.navigation.currentUrl.value.href;
      click(buttonWithText(container, "Start Reading"));
      await waitFor(
        () =>
          state.playlists.playing.value !== null &&
          state.navigation.currentUrl.value.href !== pageUrl
      );
      window.history.back();
      await waitFor(() => state.navigation.currentUrl.value.href === pageUrl);

      expect(state.playlists.backFromPlaylistPage()).toBe(true);

      await waitFor(() => isDiscoverOpen(state));
      expect(state.playlists.playlistPage.value).toBeNull();
    }
  );

  it("shows Discover again when the window widened from a phone's while the playlist page was open", async () => {
    const [desktop, phone] = discoverLayouts;
    const state = await phone!.openDiscover();
    await waitFor(() => phone!.isDiscoverOpen(state));
    state.playlists.openPlaylistPage(htmlPlaylist());
    await waitFor(() => state.playlists.playlistPage.value !== null);

    (state.app.viewportWidth as unknown as { value: number }).value = 1200;
    expect(state.playlists.backFromPlaylistPage()).toBe(true);

    await waitFor(() => desktop!.isDiscoverOpen(state));
    expect(state.playlists.playlistPage.value).toBeNull();
  });

  it("leaves the playlist page on Back after an edit from it, rather than reopening the editor", async () => {
    const state = await signedInDesktopState();
    (state.app.viewportWidth as unknown as { value: number }).value =
      MOBILE_BREAKPOINT;
    state.openYourContent();
    await waitFor(() => state.isYourContentOpen.value);
    state.playlists.openPlaylistPage(htmlPlaylist());
    await renderPane(state, PLAYLIST_PAGE_PANE_ID);

    click(container.querySelector('[aria-label="Playlist options"]'));
    click(
      Array.from(document.body.querySelectorAll(".sb-context-menu-item")).find(
        (item) => item.textContent?.includes("Edit")
      )
    );
    await waitFor(() => state.playlists.editingPlaylist.value !== null);
    state.playlists.cancelEditingPlaylist();
    await renderPane(state, PLAYLIST_PAGE_PANE_ID);

    click(container.querySelector('[aria-label="Back"]'));

    await waitFor(() => state.playlists.playlistPage.value === null);
    expect(state.playlists.editingPlaylist.value).toBeNull();
    expect(state.navigation.currentUrl.value.pathname).not.toContain("/edit");
  });

  it.each([
    {
      popup: "Discover",
      open: (state: SeedBibleState) => state.sidebar.openSearchPanel(),
      close: (state: SeedBibleState) => state.sidebar.closeSearchPanel(),
      isOpen: (state: SeedBibleState) => state.sidebar.isSearchPanelOpen.value,
    },
    {
      popup: "Settings",
      open: (state: SeedBibleState) => state.sidebar.openSettings(),
      close: (state: SeedBibleState) => state.sidebar.closeSettings(),
      isOpen: (state: SeedBibleState) => state.sidebar.isSettingsOpen.value,
    },
  ])(
    "leaves the playlist page on Back after $popup was opened and closed over it",
    async ({ open, close, isOpen }) => {
      const state = await signedInDesktopState();
      state.openYourContent();
      await waitFor(() => state.isYourContentOpen.value);
      state.playlists.openPlaylistPage(htmlPlaylist());
      await renderPane(state, PLAYLIST_PAGE_PANE_ID);
      const pageUrl = state.navigation.currentUrl.value.href;

      open(state);
      await waitFor(
        () =>
          isOpen(state) && state.navigation.currentUrl.value.href !== pageUrl
      );
      close(state);
      await waitFor(() => state.navigation.currentUrl.value.href === pageUrl);
      click(container.querySelector('[aria-label="Back"]'));

      await waitFor(() => state.playlists.playlistPage.value === null);
      expect(isOpen(state)).toBe(false);
    }
  );

  // One never saved has no page, so it goes back to where it was started.
  it("returns to Your content when backing out of a new playlist started there", async () => {
    const state = await signedInDesktopState();
    state.openYourContent();
    await renderPane(state, YOUR_CONTENT_PANE_ID);

    click(container.querySelector(".sb-content-create"));
    click(
      Array.from(document.body.querySelectorAll(".sb-context-menu-item")).find(
        (item) => item.textContent?.includes("Playlist")
      )
    );
    await waitFor(() => state.playlists.editingPlaylist.value !== null);
    expect(state.isYourContentOpen.value).toBe(false);

    await renderPane(state, DISCOVER_PANE_ID);
    click(playlistEditorBack());

    expect(state.playlists.editingPlaylist.value).toBeNull();
    expect(state.isYourContentOpen.value).toBe(true);
  });

  it("stays in Discover when backing out of a playlist edited from Discover", async () => {
    const state = await signedInDesktopState();
    state.playlists.editPlaylist(htmlPlaylist());
    await renderPane(state, DISCOVER_PANE_ID);

    click(playlistEditorBack());

    expect(state.playlists.editingPlaylist.value).toBeNull();
    expect(state.isYourContentOpen.value).toBe(false);
  });

  /** On a phone, where Discover is a pane; on desktop it's a popup. */
  async function phoneStateInDiscover() {
    const state = await signedInDesktopState();
    (state.app.viewportWidth as unknown as { value: number }).value =
      MOBILE_BREAKPOINT;
    state.app.openDiscover();
    await renderPane(state, DISCOVER_PANE_ID);
    return state;
  }

  async function desktopStateInDiscoverPopup() {
    const state = await signedInDesktopState();
    state.app.openDiscover();
    const Provider = await realI18nProvider();
    act(() => {
      render(
        h(Provider, {
          i18n: state.i18n,
          children: h(DiscoverPopup, { state }),
        }),
        container
      );
    });
    return state;
  }

  const isPopupShown = () =>
    container.querySelector(".sb-discover-popup") !== null;

  function pickFromCreateMenu(buttonSelector: string, label: string) {
    click(container.querySelector(buttonSelector));
    click(
      Array.from(document.body.querySelectorAll(".sb-context-menu-item")).find(
        (item) => item.textContent?.includes(label)
      )
    );
  }

  /** Renders a pane's header Back button and clicks it. */
  async function clickPaneBack(state: SeedBibleState, paneId: string) {
    const pane = state.panes.panes.value.find((p) => p.id === paneId);
    const Provider = await realI18nProvider();
    act(() => {
      render(
        h(Provider, {
          i18n: state.i18n,
          children: pane?.leading?.() ?? null,
        }),
        container
      );
    });
    click(container.querySelector('button[aria-label="Back"]'));
  }

  const clickReadingPlansBack = (state: SeedBibleState) =>
    clickPaneBack(state, READING_PLANS_PANE_ID);

  /**
   * The plans pane remembers what it was showing between visits, and so
   * between tests: one that ends in the editor has to put it back on the list.
   */
  async function resetReadingPlansPane(state: SeedBibleState) {
    act(() => {
      state.openReadingPlans();
    });
    await clickReadingPlansBack(state);
  }

  const isPaneOpen = (state: SeedBibleState, paneId: string) =>
    state.panes.panes.value.some((p) => p.id === paneId);

  /** The pane's own close (X), which closes it without going anywhere. */
  function closePaneWithX(state: SeedBibleState, paneId: string) {
    act(() => {
      state.panes.closePane(paneId, "user");
    });
  }

  it("starts a new reading plan from Your content, with Back returning there", async () => {
    const state = await signedInDesktopState();
    state.openYourContent();
    await renderPane(state, YOUR_CONTENT_PANE_ID);

    pickFromCreateMenu(".sb-content-create", "Reading Plan");

    expect(state.isYourContentOpen.value).toBe(false);
    expect(state.readingPlans.editingReadingPlan.value?.isNew).toBe(true);

    await clickReadingPlansBack(state);

    expect(state.isYourContentOpen.value).toBe(true);
    expect(isPaneOpen(state, READING_PLANS_PANE_ID)).toBe(false);
  });

  it("only closes a reading plan started from Your content when its X is used", async () => {
    const state = await signedInDesktopState();
    state.openYourContent();
    await renderPane(state, YOUR_CONTENT_PANE_ID);

    pickFromCreateMenu(".sb-content-create", "Reading Plan");
    closePaneWithX(state, READING_PLANS_PANE_ID);

    expect(isPaneOpen(state, READING_PLANS_PANE_ID)).toBe(false);
    expect(state.isYourContentOpen.value).toBe(false);

    await resetReadingPlansPane(state);
  });

  it("starts a note from Your content in the reader's Discover pane", async () => {
    const state = await signedInDesktopState();
    state.openYourContent();
    await renderPane(state, YOUR_CONTENT_PANE_ID);

    pickFromCreateMenu(".sb-content-create", "Annotation");

    await waitFor(() => state.annotations.editingAnnotation.value !== null);
    expect(state.isYourContentOpen.value).toBe(false);
    expect(state.discover.view.value).toBe("create_annotation");

    act(() => state.annotations.cancelEditingAnnotation());

    expect(state.annotations.editingAnnotation.value).toBeNull();
    expect(state.isYourContentOpen.value).toBe(true);
  });

  // The plans pane takes the Discover pane's place, so Back has to bring
  // Discover back.
  it("returns to Discover when backing out of a reading plan started there", async () => {
    const state = await phoneStateInDiscover();

    pickFromCreateMenu(".sb-dcp-create-btn", "Reading Plan");

    expect(state.readingPlans.editingReadingPlan.value?.isNew).toBe(true);

    await clickReadingPlansBack(state);

    expect(state.readingPlans.editingReadingPlan.value).toBeNull();
    expect(isPaneOpen(state, READING_PLANS_PANE_ID)).toBe(false);
    expect(isPaneOpen(state, DISCOVER_PANE_ID)).toBe(true);
  });

  // On a phone the playlist editor takes the Discover pane's place, so backing
  // out has to bring Discover back.
  it("goes back to the Discover list from a playlist started in Discover", async () => {
    const state = await phoneStateInDiscover();

    pickFromCreateMenu(".sb-dcp-create-btn", "Playlist");
    await waitFor(() => state.playlists.editingPlaylist.value !== null);
    act(() => state.playlists.cancelEditingPlaylist());

    expect(state.playlists.editingPlaylist.value).toBeNull();
    expect(state.discover.view.value).toBe("discover");
    expect(isPaneOpen(state, DISCOVER_PANE_ID)).toBe(true);
  });

  // The popup covers the reader and every editor, so it has to get out of the
  // way, and closing an editor on desktop goes back to the reader.
  it.each([
    {
      label: "Annotation",
      opened: (state: SeedBibleState) =>
        state.annotations.editingAnnotation.value !== null,
      back: async (state: SeedBibleState) =>
        act(() => state.annotations.cancelEditingAnnotation()),
    },
    {
      label: "Playlist",
      opened: (state: SeedBibleState) =>
        state.playlists.editingPlaylist.value !== null,
      back: async (state: SeedBibleState) =>
        act(() => state.playlists.cancelEditingPlaylist()),
    },
    {
      label: "Reading Plan",
      opened: (state: SeedBibleState) =>
        isPaneOpen(state, READING_PLANS_PANE_ID),
      back: (state: SeedBibleState) => clickReadingPlansBack(state),
    },
    {
      label: "Custom Branding",
      opened: (state: SeedBibleState) =>
        isPaneOpen(state, CUSTOMIZATION_EDIT_PANE_ID),
      back: (state: SeedBibleState) =>
        clickPaneBack(state, CUSTOMIZATION_EDIT_PANE_ID),
    },
  ])(
    "closes the Discover popup for a new $label, with Back returning to the reader",
    async ({ label, opened, back }) => {
      const state = await desktopStateInDiscoverPopup();
      serverMakesStudios(state);
      expect(isPopupShown()).toBe(true);

      pickFromCreateMenu(".sb-dcp-create-btn", label);
      await waitFor(() => opened(state));
      expect(isPopupShown()).toBe(false);

      await back(state);

      expect(opened(state)).toBe(false);
      expect(state.sidebar.isSearchPanelOpen.value).toBe(false);
      expect(state.discover.view.value).toBeNull();
    }
  );

  /** The "+ Create" menu as the reader's compact Discover panel has it. */
  async function renderReaderMenu(state: SeedBibleState) {
    const Provider = await realI18nProvider();
    act(() => {
      render(
        h(Provider, {
          i18n: state.i18n,
          children: h(CreateMenu, { state, className: "sb-dcp-create-btn" }),
        }),
        container
      );
    });
  }

  // Started from the reader itself (the compact Discover panel), backing out
  // just closes the editor, rather than opening the Discover pane.
  it("goes back to the reader from a playlist or plan started in the reader", async () => {
    const state = await signedInDesktopState();

    await renderReaderMenu(state);
    pickFromCreateMenu(".sb-dcp-create-btn", "Playlist");
    await waitFor(() => state.playlists.editingPlaylist.value !== null);
    await renderPane(state, DISCOVER_PANE_ID);
    click(playlistEditorBack());

    expect(state.playlists.editingPlaylist.value).toBeNull();
    expect(state.discover.view.value).toBeNull();

    await renderReaderMenu(state);
    pickFromCreateMenu(".sb-dcp-create-btn", "Reading Plan");
    await clickReadingPlansBack(state);

    expect(isPaneOpen(state, READING_PLANS_PANE_ID)).toBe(false);
    expect(state.discover.view.value).toBeNull();
  });

  // The plans screen makes only plans, so its button starts one straight away
  // and is labelled for it, unlike the "+ Create" menus.
  it("labels the plans list's button '+ New plan' and starts a plan without a menu", async () => {
    const state = await signedInDesktopState();
    state.openProfile();
    await renderPane(state, PROFILE_PANE_ID);
    click(container.querySelector(".sb-profile-plans"));

    const pane = state.panes.panes.value.find(
      (p) => p.id === READING_PLANS_PANE_ID
    );
    const Provider = await realI18nProvider();
    act(() => {
      render(
        h(Provider, {
          i18n: state.i18n,
          children: pane?.header?.() ?? null,
        }),
        container
      );
    });
    const button = container.querySelector(".sb-reading-plans-create");

    expect(button?.textContent).toBe("addNew plan");
    // Its name is what it says, so voice control finds it by "New plan".
    expect(button?.hasAttribute("aria-label")).toBe(false);
    expect(button?.getAttribute("aria-haspopup")).toBeNull();

    click(button);

    expect(state.readingPlans.editingReadingPlan.value?.isNew).toBe(true);
    expect(document.body.querySelector(".sb-context-menu-item")).toBeNull();

    await resetReadingPlansPane(state);
  });

  /** Each new Custom Branding gets its own studio on the server first. */
  function serverMakesStudios(state: SeedBibleState) {
    vi.spyOn(state.os, "createStudio").mockResolvedValue({
      success: true,
      studioId: "studio-1",
    });
  }

  it("returns to Discover from Custom Branding's Back, but its X only closes it", async () => {
    const state = await phoneStateInDiscover();
    serverMakesStudios(state);

    pickFromCreateMenu(".sb-dcp-create-btn", "Custom Branding");
    await waitFor(
      () => state.customizations.editingCustomization.value !== null
    );
    expect(isPaneOpen(state, CUSTOMIZATION_EDIT_PANE_ID)).toBe(true);
    expect(state.customizations.customizations.value).toHaveLength(1);

    // A new one's tour starts in General. On a phone, Back goes from there to
    // the editor's list of sections first.
    await waitFor(() => state.customizationEditorSection.value === "general");
    await clickPaneBack(state, CUSTOMIZATION_EDIT_PANE_ID);
    expect(isPaneOpen(state, CUSTOMIZATION_EDIT_PANE_ID)).toBe(true);
    await clickPaneBack(state, CUSTOMIZATION_EDIT_PANE_ID);

    expect(isPaneOpen(state, CUSTOMIZATION_EDIT_PANE_ID)).toBe(false);
    expect(isPaneOpen(state, DISCOVER_PANE_ID)).toBe(true);

    await renderPane(state, DISCOVER_PANE_ID);
    pickFromCreateMenu(".sb-dcp-create-btn", "Custom Branding");
    await waitFor(() => isPaneOpen(state, CUSTOMIZATION_EDIT_PANE_ID));
    closePaneWithX(state, CUSTOMIZATION_EDIT_PANE_ID);

    expect(isPaneOpen(state, CUSTOMIZATION_EDIT_PANE_ID)).toBe(false);
    expect(isPaneOpen(state, DISCOVER_PANE_ID)).toBe(false);
  });

  /**
   * Your content reloads the Custom Branding list when it opens. With no
   * records on the fake server, a reload finishing after one is created
   * would drop it from the list, so this waits for the reload first.
   */
  async function renderYourContentLoaded(state: SeedBibleState) {
    await renderPane(state, YOUR_CONTENT_PANE_ID);
    await waitFor(() => !state.customizations.isLoading.value);
  }

  it("returns to Your content from Custom Branding's Back, but its X only closes it", async () => {
    const state = await signedInDesktopState();
    serverMakesStudios(state);
    state.openYourContent();
    await renderYourContentLoaded(state);

    pickFromCreateMenu(".sb-content-create", "Custom Branding");
    await waitFor(
      () => state.customizations.editingCustomization.value !== null
    );
    expect(state.isYourContentOpen.value).toBe(false);

    await clickPaneBack(state, CUSTOMIZATION_EDIT_PANE_ID);

    expect(state.isYourContentOpen.value).toBe(true);

    await renderYourContentLoaded(state);
    pickFromCreateMenu(".sb-content-create", "Custom Branding");
    await waitFor(() => isPaneOpen(state, CUSTOMIZATION_EDIT_PANE_ID));
    closePaneWithX(state, CUSTOMIZATION_EDIT_PANE_ID);

    expect(isPaneOpen(state, CUSTOMIZATION_EDIT_PANE_ID)).toBe(false);
    expect(state.isYourContentOpen.value).toBe(false);
  });

  it("says so when Custom Branding can't be created", async () => {
    const state = await phoneStateInDiscover();
    vi.spyOn(state.os, "createStudio").mockRejectedValue(new Error("offline"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const toast = vi.spyOn(state.app, "toast");

    pickFromCreateMenu(".sb-dcp-create-btn", "Custom Branding");

    await waitFor(() => toast.mock.calls.length > 0);
    expect(toast).toHaveBeenCalledWith(
      "Couldn't create your Custom Branding. Please try again."
    );
    expect(isPaneOpen(state, CUSTOMIZATION_EDIT_PANE_ID)).toBe(false);
    // Nothing was made, so the user stays where they pressed Create.
    expect(isPaneOpen(state, DISCOVER_PANE_ID)).toBe(true);
  });

  it("makes one Custom Branding when it's picked again while the first is being made", async () => {
    const state = await signedInDesktopState();
    let finishStudio!: () => void;
    const createStudio = vi.spyOn(state.os, "createStudio").mockReturnValue(
      new Promise((resolve) => {
        finishStudio = () => resolve({ success: true, studioId: "studio-1" });
      })
    );
    state.openYourContent();
    await renderYourContentLoaded(state);

    pickFromCreateMenu(".sb-content-create", "Custom Branding");
    pickFromCreateMenu(".sb-content-create", "Custom Branding");
    finishStudio();
    await waitFor(() => isPaneOpen(state, CUSTOMIZATION_EDIT_PANE_ID));

    expect(createStudio).toHaveBeenCalledTimes(1);
    expect(state.customizations.customizations.value).toHaveLength(1);

    // Once it's made, picking it again makes another.
    closePaneWithX(state, CUSTOMIZATION_EDIT_PANE_ID);
    createStudio.mockResolvedValue({ success: true, studioId: "studio-2" });
    state.openYourContent();
    await renderYourContentLoaded(state);
    pickFromCreateMenu(".sb-content-create", "Custom Branding");
    await waitFor(() => state.customizations.customizations.value.length === 2);
  });

  /** A dialog's button, found by its text; dialogs are drawn from the state. */
  async function clickInDialog(state: SeedBibleState, label: string) {
    const dialog = state.modals.modals.value.at(-1);
    if (!dialog) throw new Error("No dialog is open.");
    const Provider = await realI18nProvider();
    act(() => {
      render(
        h(Provider, {
          i18n: state.i18n,
          children: dialog.content({ t: state.i18n.t }),
        }),
        container
      );
    });
    click(buttonWithText(container, label));
  }

  async function startUnsavedNote(state: SeedBibleState) {
    await act(async () => {
      await state.annotations.createNewAnnotation();
    });
    // The note form reports typed text through this.
    state.annotations.setAnnotationEditorDirtyCheck(() => true);
    expect(state.annotations.isAnnotationEditorDirty()).toBe(true);
  }

  /** Holds the server's answer to a new Custom Branding until `finish`. */
  function serverMakesStudiosSlowly(state: SeedBibleState) {
    let finish!: () => void;
    vi.spyOn(state.os, "createStudio").mockReturnValue(
      new Promise((resolve) => {
        finish = () => resolve({ success: true, studioId: "studio-1" });
      })
    );
    return { finish: () => finish() };
  }

  it("shows the Create button as busy while a Custom Branding is being made", async () => {
    const state = await signedInDesktopState();
    const createStudio = vi.spyOn(state.os, "createStudio");
    const server = serverMakesStudiosSlowly(state);
    await renderReaderMenu(state);
    const isBusy = () =>
      container
        .querySelector(".sb-dcp-create-btn")
        ?.getAttribute("aria-busy") === "true";
    expect(isBusy()).toBe(false);

    pickFromCreateMenu(".sb-dcp-create-btn", "Custom Branding");
    expect(isBusy()).toBe(true);

    await waitFor(() => createStudio.mock.calls.length > 0);
    server.finish();
    await waitFor(() => isPaneOpen(state, CUSTOMIZATION_EDIT_PANE_ID));
    await waitFor(() => !isBusy());
  });

  it("frees the Create button again when a Custom Branding can't be made", async () => {
    const state = await signedInDesktopState();
    vi.spyOn(state.os, "createStudio").mockRejectedValue(new Error("offline"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const toast = vi.spyOn(state.app, "toast");
    await renderReaderMenu(state);

    pickFromCreateMenu(".sb-dcp-create-btn", "Custom Branding");
    await waitFor(() => toast.mock.calls.length > 0);

    await waitFor(
      () =>
        !container.querySelector<HTMLButtonElement>(".sb-dcp-create-btn")
          ?.disabled
    );
  });

  it("asks before a finished Custom Branding replaces a note being written, and can keep the note", async () => {
    const state = await signedInDesktopState();
    const createStudio = vi.spyOn(state.os, "createStudio");
    const server = serverMakesStudiosSlowly(state);
    await renderReaderMenu(state);
    pickFromCreateMenu(".sb-dcp-create-btn", "Custom Branding");
    await waitFor(() => createStudio.mock.calls.length > 0);
    await startUnsavedNote(state);

    server.finish();
    await waitFor(() => state.modals.modals.value.length > 0);
    expect(isPaneOpen(state, CUSTOMIZATION_EDIT_PANE_ID)).toBe(false);
    await clickInDialog(state, "Keep editing");

    expect(state.annotations.editingAnnotation.value).not.toBeNull();
    expect(isPaneOpen(state, CUSTOMIZATION_EDIT_PANE_ID)).toBe(false);
    // Still made, and waiting in Your content.
    expect(state.customizations.customizations.value).toHaveLength(1);
  });

  it("opens the finished Custom Branding once the note being written is discarded", async () => {
    const state = await signedInDesktopState();
    const createStudio = vi.spyOn(state.os, "createStudio");
    const server = serverMakesStudiosSlowly(state);
    await renderReaderMenu(state);
    pickFromCreateMenu(".sb-dcp-create-btn", "Custom Branding");
    await waitFor(() => createStudio.mock.calls.length > 0);
    await startUnsavedNote(state);

    server.finish();
    await waitFor(() => state.modals.modals.value.length > 0);
    await clickInDialog(state, "Discard note");

    expect(state.annotations.editingAnnotation.value).toBeNull();
    expect(isPaneOpen(state, CUSTOMIZATION_EDIT_PANE_ID)).toBe(true);
  });

  // The Discover popup opens over a note without closing it.
  it.each(["Playlist", "Reading Plan"])(
    "asks before a new %s started in the Discover popup replaces a note being written",
    async (label) => {
      const state = await signedInDesktopState();
      await startUnsavedNote(state);
      await renderReaderMenu(state);

      pickFromCreateMenu(".sb-dcp-create-btn", label);

      expect(state.modals.modals.value).toHaveLength(1);
      expect(state.annotations.editingAnnotation.value).not.toBeNull();
      expect(state.playlists.editingPlaylist.value).toBeNull();
      expect(isPaneOpen(state, READING_PLANS_PANE_ID)).toBe(false);
    }
  );

  it("numbers a Custom Branding started from Discover after the ones already in the account", async () => {
    const state = await phoneStateInDiscover();
    serverMakesStudios(state);
    const existing: SeedBibleCustomization = {
      id: "branding-1",
      name: "Custom Branding 1",
      variants: [
        {
          id: "light-theme",
          name: "Light",
          baseTheme: "light",
          themes: {},
          highlightColors: {},
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      defaultVariantId: "light-theme",
      logoUrl: null,
      createdAt: 1,
      updatedAt: 1,
      extensionSettings: {},
      extensionSettingDefaults: {},
      extensionSensitiveProxies: {},
    };
    vi.spyOn(state.os, "listAllDataByMarker").mockImplementation((async (
      recordName: string,
      marker: string
    ) => ({
      success: true,
      items:
        recordName === PLAYLIST_USER_ID && marker === CUSTOMIZATION_MARKER
          ? [{ address: existing.id, data: existing }]
          : [],
    })) as never);
    // Discover doesn't read the list itself.
    expect(state.customizations.customizations.value).toHaveLength(0);

    pickFromCreateMenu(".sb-dcp-create-btn", "Custom Branding");
    await waitFor(() => isPaneOpen(state, CUSTOMIZATION_EDIT_PANE_ID));

    expect(
      state.customizations.customizations.value.map((c) => c.name)
    ).toEqual(["Custom Branding 1", "Custom Branding 2"]);
  });

  /** A published plan open in the editor. */
  function editPublishedPlan(state: SeedBibleState) {
    state.readingPlans.startEditingReadingPlan();
    const { plan } = state.readingPlans.editingReadingPlan.value!;
    state.readingPlans.editExistingReadingPlan({
      ...plan,
      title: "Psalms",
      status: "complete",
    });
  }

  it("asks before a new reading plan replaces unsaved edits to a published one", async () => {
    const state = await signedInDesktopState();
    editPublishedPlan(state);
    state.readingPlans.updateEditingReadingPlan({ title: "Psalms in May" });
    await renderReaderMenu(state);
    const title = () =>
      state.readingPlans.editingReadingPlan.value?.plan.title ?? null;

    pickFromCreateMenu(".sb-dcp-create-btn", "Reading Plan");
    expect(title()).toBe("Psalms in May");
    await clickInDialog(state, "Keep changes");

    expect(state.modals.modals.value).toHaveLength(0);
    expect(title()).toBe("Psalms in May");

    await renderReaderMenu(state);
    pickFromCreateMenu(".sb-dcp-create-btn", "Reading Plan");
    await clickInDialog(state, "Discard changes");

    expect(state.modals.modals.value).toHaveLength(0);
    expect(title()).toBeNull();
    expect(state.readingPlans.editingReadingPlan.value?.isNew).toBe(true);
    expect(isPaneOpen(state, READING_PLANS_PANE_ID)).toBe(true);

    await resetReadingPlansPane(state);
  });

  it("starts a new reading plan without asking when the published one open wasn't changed", async () => {
    const state = await signedInDesktopState();
    editPublishedPlan(state);
    await renderReaderMenu(state);

    pickFromCreateMenu(".sb-dcp-create-btn", "Reading Plan");

    expect(state.modals.modals.value).toHaveLength(0);
    expect(state.readingPlans.editingReadingPlan.value?.isNew).toBe(true);

    await resetReadingPlansPane(state);
  });

  it("says so when a reading plan is started with no chapter open", async () => {
    const state = await phoneStateInDiscover();
    const toast = vi.spyOn(state.app, "toast");
    act(() => {
      for (const tab of state.tabs.tabs.peek()) {
        state.tabs.removeTab(tab.id);
      }
    });

    pickFromCreateMenu(".sb-dcp-create-btn", "Reading Plan");

    expect(toast).toHaveBeenCalledWith(
      "Open a chapter to start a reading plan."
    );
    expect(isPaneOpen(state, READING_PLANS_PANE_ID)).toBe(false);
  });

  it("returns to the Discover list, not the player, from a plan started there while a playlist plays", async () => {
    const state = await phoneStateInDiscover();
    state.playlists.startPlaying(htmlPlaylist());
    act(() => {
      state.discover.view.value = "discover";
    });
    await renderPane(state, DISCOVER_PANE_ID);

    pickFromCreateMenu(".sb-dcp-create-btn", "Reading Plan");
    await clickReadingPlansBack(state);

    expect(state.playlists.playing.value).not.toBeNull();
    expect(state.discover.view.value).toBe("discover");
  });

  it("says so when a note is started from Your content with no chapter open", async () => {
    const state = await signedInDesktopState();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const toast = vi.spyOn(state.app, "toast");
    act(() => {
      for (const tab of state.tabs.tabs.peek()) {
        state.tabs.removeTab(tab.id);
      }
    });
    state.openYourContent();
    await renderPane(state, YOUR_CONTENT_PANE_ID);

    pickFromCreateMenu(".sb-content-create", "Annotation");

    await waitFor(() => toast.mock.calls.length > 0);
    expect(toast).toHaveBeenCalledWith(
      "Open a chapter to add an annotation to it."
    );
    expect(state.annotations.editingAnnotation.value).toBeNull();
    expect(state.isYourContentOpen.value).toBe(true);
  });
});

describe("closing the Discover pane while a playlist plays", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    localStorage.clear();
    jsdom.reconfigure({ url: "https://example.com" });
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    vi.restoreAllMocks();
  });

  async function playInDiscoverPane() {
    const state = await createState();
    state.playlists.startPlaying(htmlPlaylist());
    await waitFor(
      () =>
        state.playlists.actualView.value === "play_playlist" &&
        state.panes.panes.value.some((pane) => pane.id === DISCOVER_PANE_ID)
    );
    return state;
  }

  it("has no close button, and stops playback from its back button, closing the pane", async () => {
    const state = await playInDiscoverPane();
    const pane = state.panes.panes.value.find(
      (item) => item.id === DISCOVER_PANE_ID
    );
    const Provider = await realI18nProvider();
    act(() => {
      render(
        h(Provider, {
          i18n: state.i18n,
          children: pane?.component() ?? null,
        }),
        container
      );
    });

    expect(
      container.querySelector(".sb-discover-panel-header-close")
    ).toBeNull();
    act(() => {
      container
        .querySelector('[aria-label="Close playlist"]')!
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    await waitFor(() => state.playlists.playing.value === null);
    // On desktop Discover's own content only shows in its popup, which
    // stopping a playlist doesn't open.
    expect(state.playlists.view.value).toBeNull();
    expect(
      state.panes.panes.value.some((pane) => pane.id === DISCOVER_PANE_ID)
    ).toBe(false);
    expect(state.sidebar.isSearchPanelOpen.value).toBe(false);
  });

  it("keeps playing when the pane is closed by the app rather than the user", async () => {
    const state = await playInDiscoverPane();

    state.panes.closePane(DISCOVER_PANE_ID);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(state.playlists.playing.value).not.toBeNull();
  });
});

describe("translation suggestions", () => {
  const partialOnly: Translation = {
    id: "partial_only",
    name: "Only Partial",
    englishName: "Only Partial",
    website: "https://example.com",
    licenseUrl: "https://example.com/license",
    shortName: "PART",
    language: "zzz",
    textDirection: "ltr",
    availableFormats: ["json"],
    listOfBooksApiLink: "/api/partial_only/books.json",
    numberOfBooks: 1,
    totalNumberOfChapters: 1,
    totalNumberOfVerses: 1,
  };

  function toolNamed(state: SeedBibleState, name: string) {
    const tool = state.chats.context.value.tools?.find(
      (entry) => entry.name === name
    );
    if (!tool) {
      throw new Error(`${name} was not registered`);
    }
    return tool;
  }

  it("searches the full catalog when a chapter load has only merged one translation", async () => {
    const state = await createStateWithOptions({
      responses: createLanguageSwitchResponses(),
    });
    state.bibleData.catalogLoaded.value = false;
    state.bibleData.availableTranslations.value = [partialOnly];

    const result = (await toolNamed(state, "searchTranslations").function({
      query: "AAB",
    })) as { translations: { id: string }[] };

    expect(result.translations.map((hit) => hit.id)).toContain("AAB");
    expect(result.translations.map((hit) => hit.id)).not.toContain(
      "partial_only"
    );
  });

  it("reports an error when no chat can show the banner", async () => {
    const state = await createStateWithOptions({
      responses: createLanguageSwitchResponses(),
    });
    const other = state.chats.createLocalSession();
    state.chats.selectChat(other.id);

    await expect(
      toolNamed(state, "suggestTranslation").function(
        { id: "AAB" },
        { chatId: "missing-chat" }
      )
    ).resolves.toBe("error: No chat is open.");
    expect(other.translationSuggestion.value).toBeNull();
  });

  it("shows the banner on the calling chat even when another chat is selected", async () => {
    const state = await createStateWithOptions({
      responses: createLanguageSwitchResponses(),
    });
    state.chats.registerProvider({
      id: "ai-first",
      name: "First",
      supportsSharedChats: false,
      generateResponse: async () => null,
    });
    state.chats.registerProvider({
      id: "ai-second",
      name: "Second",
      supportsSharedChats: false,
      generateResponse: async () => null,
    });
    const chatA = state.chats.createLocalSession();
    const chatB = state.chats.createLocalSession();
    chatA.addParticipant("ai-first");
    chatA.addParticipant("ai-second");
    state.chats.selectChat(chatB.id);

    await toolNamed(state, "suggestTranslation").function(
      { id: "AAB", unavailable: "NIV" },
      { chatId: chatA.id, providerId: "ai-second" }
    );

    expect(chatA.translationSuggestion.value).toMatchObject({
      id: "AAB",
      shortName: "AAB",
      unavailable: "NIV",
    });
    expect(chatA.messages.value).toEqual([]);
    expect(chatB.translationSuggestion.value).toBeNull();
  });
});

describe("tapping a push while the app is open", () => {
  /** Has the worker ask this window to open the list; returns its answers. */
  async function askToOpen(createIt: () => Promise<SeedBibleState>) {
    // What `navigator.serviceWorker` is in the production build.
    const worker = Object.assign(new EventTarget(), {
      getRegistration: async () => undefined,
      ready: new Promise(() => {}),
      startMessages: () => {},
    });
    Object.defineProperty(navigator, "serviceWorker", {
      value: worker,
      configurable: true,
    });
    const state = await createIt();
    try {
      state.app.hydrateFromStorage();
      const answers: unknown[] = [];
      worker.dispatchEvent(
        Object.assign(new Event("message"), {
          data: { type: "sb-open-notifications" },
          ports: [{ postMessage: (answer: unknown) => answers.push(answer) }],
        })
      );
      return { answers, isFeedOpen: state.notifications.isFeedOpen.value };
    } finally {
      state.dispose();
      delete (navigator as { serviceWorker?: unknown }).serviceWorker;
    }
  }

  it("opens the notifications list in this window, and tells the service worker so it doesn't reload it", async () => {
    expect(await askToOpen(createState)).toEqual({
      answers: [{ opened: true }],
      isFeedOpen: true,
    });
  });

  it("has the service worker take a showcase page to the list, since that page can't show it", async () => {
    vi.stubEnv("VITE_CONTENT_IMPORT_URL", "https://import.example.com");
    jsdom.reconfigure({ url: "https://example.com/en/showcase/abc" });
    try {
      const result = await askToOpen(async () => {
        const state = await createTestSeedBibleState({ todayOpen: "fromUrl" });
        expect(state.showcase.value).not.toBeNull();
        return state;
      });

      expect(result).toEqual({
        answers: [{ opened: false }],
        isFeedOpen: false,
      });
    } finally {
      vi.unstubAllEnvs();
      jsdom.reconfigure({ url: "https://example.com" });
    }
  });
});

describe("announcing new notifications", () => {
  /** Opens the app at `url`, on a device that last ran an older version. */
  async function openAfterUpdate(url: string) {
    vi.stubEnv("VITE_CONTENT_IMPORT_URL", "https://import.example.com");
    localStorage.setItem(
      "sb-notifications:signed-out",
      JSON.stringify({
        seen: {},
        dismissed: {},
        appVersion: {
          version: "0.0.1",
          previousVersion: null,
          sinceMs: Date.now() - 1000,
        },
      })
    );
    jsdom.reconfigure({ url });
    const state = await createTestSeedBibleState({ todayOpen: "fromUrl" });
    try {
      state.app.hydrateFromStorage();
      await vi.waitFor(() =>
        expect(state.notifications.unreadCount.value).toBe(1)
      );
      return {
        toast: state.app.currentToast.value?.message,
        announced: localStorage.getItem(
          "sb-notifications-announced:signed-out"
        ),
      };
    } finally {
      state.dispose();
    }
  }

  afterEach(() => {
    vi.unstubAllEnvs();
    localStorage.clear();
    jsdom.reconfigure({ url: "https://example.com" });
  });

  it("shows a toast in the reader", async () => {
    const { toast, announced } = await openAfterUpdate("https://example.com/");
    expect(toast).toContain("updated");
    expect(announced).not.toBeNull();
  });

  it("isn't used up on a showcase page, which draws no toasts", async () => {
    expect(
      await openAfterUpdate("https://example.com/en/showcase/abc")
    ).toEqual({ toast: undefined, announced: null });
  });
});

describe("pausing the inline video when the reader is covered", () => {
  const video = {
    id: "video-1",
    title: "Genesis Overview",
    url: "https://www.youtube.com/watch?v=abc123",
  };

  async function phoneStateWithVideo() {
    const state = await createState();
    (state.app.viewportWidth as unknown as { value: number }).value =
      MOBILE_BREAKPOINT;
    expect(state.app.isCompactReader.value).toBe(true);
    state.discover.playInline(video);
    expect(state.discover.inlineVideoPaused.value).toBe(false);
    return state;
  }

  it.each([
    [
      "a pane opens (Today, You, Discover, an extension's screen)",
      (state: SeedBibleState) =>
        state.panes.openPane({
          placement: "side",
          title: "Test Pane",
          component: () => null,
        }),
    ],
    [
      "the settings screen opens",
      (state: SeedBibleState) => {
        state.sidebar.openSettings();
        state.sidebar.openSidebar();
      },
    ],
    [
      "the translation or book picker opens",
      (state: SeedBibleState) =>
        state.selector.setOpen(true, state.app.effectiveSlots.value[0]),
    ],
    [
      "the chat opens",
      (state: SeedBibleState) => state.sidebar.openChatPanel(),
    ],
  ])("pauses it on a phone when %s", async (_label, cover) => {
    const state = await phoneStateWithVideo();

    await cover(state);

    expect(state.discover.inlineVideoPaused.value).toBe(true);
    state.dispose();
  });

  it("pauses it on a phone when the app goes to the background, but not on desktop", async () => {
    let visibility: DocumentVisibilityState = "visible";
    const visibilityState = vi
      .spyOn(document, "visibilityState", "get")
      .mockImplementation(() => visibility);
    try {
      const desktop = await createState();
      desktop.discover.playInline(video);
      const phone = await phoneStateWithVideo();

      visibility = "hidden";
      document.dispatchEvent(new Event("visibilitychange"));

      expect(phone.discover.inlineVideoPaused.value).toBe(true);
      expect(desktop.discover.inlineVideoPaused.value).toBe(false);
      phone.dispose();
      desktop.dispose();
    } finally {
      visibilityState.mockRestore();
    }
  });

  it("keeps it playing on desktop when a pane opens beside the reader", async () => {
    const state = await createState();
    expect(state.app.isCompactReader.value).toBe(false);
    state.discover.playInline(video);

    state.panes.openPane({
      placement: "side",
      title: "Test Pane",
      component: () => null,
    });

    expect(state.discover.inlineVideoPaused.value).toBe(false);
    state.dispose();
  });
});

describe("a friend's full profile", () => {
  const ADA = "ada0ada0-0000-4000-8000-000000000ada";
  let container: HTMLDivElement;
  let active: SeedBibleState | null = null;

  beforeEach(() => {
    localStorage.clear();
    jsdom.reconfigure({ url: "https://example.com" });
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    if (active) {
      active.os.sessionKey.value = null;
      active = null;
    }
    render(null, container);
    container.remove();
    localStorage.removeItem("sessionKey");
    vi.restoreAllMocks();
  });

  const paneIds = (state: SeedBibleState) =>
    state.panes.panes.value.map((pane) => pane.id);
  const findPane = (state: SeedBibleState, id: string) =>
    state.panes.panes.value.find((pane) => pane.id === id);

  function adaNote() {
    return {
      id: "ada-note",
      bookId: "EXO",
      chapterNumber: 2,
      verseNumber: 1,
      data: { type: "comment", html: "<p>Drawn out of the water</p>" },
    };
  }

  function adaPlaylist() {
    return PlaylistSchema.parse({
      id: "ada-playlist",
      recordName: ADA,
      authorUserId: ADA,
      title: "Ada's mornings",
      description: null,
      items: [{ type: "html", html: "<p>hi</p>" }],
      createdAtMs: 1,
      updatedAtMs: 1,
    });
  }

  /**
   * Signed in as a friend of Ada's, who has one note and one playlist. The
   * records server is the one thing stood in for.
   */
  async function signedInWithAda(
    options: CreateTestSeedBibleStateOptions = {}
  ) {
    const state = await createTestSeedBibleState(options);
    active = state;
    fakeSharedPermissions(state.os, () =>
      state.login.userId.peek()
    ).friendsWith(ADA, PLAYLIST_USER_ID);
    vi.spyOn(state.login, "getPublicProfile").mockResolvedValue({
      name: "Ada",
      pictureUrl: null,
    } as never);
    vi.spyOn(state.os, "listAllData").mockResolvedValue({
      success: true,
      items: [],
    } as never);
    vi.spyOn(state.os, "listAllDataByMarker").mockImplementation((async (
      recordName: string,
      marker: string
    ) => ({
      success: true,
      items:
        recordName === ADA && marker === "publicRead:annotations"
          ? [{ address: adaNote().id, data: adaNote() }]
          : [],
    })) as never);
    vi.spyOn(state.os, "listDataByMarker").mockImplementation((async (
      recordName: string,
      marker: string,
      lastAddress?: string
    ) => {
      const items =
        recordName === ADA && marker === "publicRead:playlists" && !lastAddress
          ? [{ address: adaPlaylist().id, data: adaPlaylist() }]
          : [];
      return { success: true, items, totalCount: items.length };
    }) as never);
    vi.spyOn(state.os, "getData").mockResolvedValue({
      success: false,
      errorCode: "data_not_found",
      errorMessage: "Data not found",
    } as never);
    state.os.sessionKey.value = formatV1SessionKey(
      PLAYLIST_USER_ID,
      "session-1",
      "secret-1",
      Date.now() + 60 * 60 * 1000
    );
    await waitFor(() => state.login.userId.value === PLAYLIST_USER_ID);
    await state.friends.refresh();
    await waitFor(() => state.friends.friendIds.value.includes(ADA));
    return state;
  }

  async function renderInto(
    node: preact.ComponentChild,
    state: SeedBibleState
  ) {
    const Provider = await realI18nProvider();
    act(() => {
      render(h(Provider, { i18n: state.i18n, children: node }), container);
    });
  }

  function click(element: Element | null | undefined) {
    if (!element) throw new Error("Nothing to click.");
    act(() => {
      element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  }

  it("opens from a ?person= link", async () => {
    jsdom.reconfigure({ url: `https://example.com/?person=${ADA}` });

    const state = await createState();
    await Promise.resolve();

    expect(state.friendProfileUserId.value).toBe(ADA);
    expect(paneIds(state)).toContain(FRIEND_PROFILE_PANE_ID);
  });

  it("shows your own Profile for a ?person= link with your own ID, once signed in", async () => {
    jsdom.reconfigure({
      url: `https://example.com/?person=${PLAYLIST_USER_ID}`,
    });
    const entries = window.history.length;

    const state = await signedInWithAda();
    await waitFor(() => state.isProfileOpen.value);

    expect(state.friendProfileUserId.value).toBeNull();
    expect(paneIds(state)).not.toContain(FRIEND_PROFILE_PANE_ID);
    const query = new URL(window.location.href).searchParams;
    expect(query.get("profile")).toBe("open");
    expect(query.has("person")).toBe(false);
    // Replaced, so Back doesn't return to the link and bounce forward again.
    expect(window.history.length).toBe(entries);
  });

  // A shared profile link carries no reading position. Bounced through Today
  // first, it left a Today entry behind the profile for Back to land on.
  it("opens a shared ?person= link over the reader, not through Today", async () => {
    jsdom.reconfigure({ url: `https://example.com/?person=${ADA}` });
    const entries = window.history.length;

    const state = await createTestSeedBibleState({ todayOpen: "fromUrl" });
    for (let i = 0; i < 5; i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    expect(state.friendProfileUserId.value).toBe(ADA);
    expect(state.today.isOpen.value).toBe(false);
    expect(window.location.pathname).not.toContain("/today");
    expect(window.history.length).toBe(entries);
  });

  it("shows your own Profile for your own shared ?person= link, with nothing to bounce back to", async () => {
    jsdom.reconfigure({
      url: `https://example.com/?person=${PLAYLIST_USER_ID}`,
    });
    const entries = window.history.length;

    const state = await signedInWithAda({ todayOpen: "fromUrl" });
    await waitFor(() => state.isProfileOpen.value);

    expect(window.location.pathname).not.toContain("/today");
    expect(new URL(window.location.href).searchParams.has("person")).toBe(
      false
    );
    expect(window.history.length).toBe(entries);
  });

  it("leaves Today when opened from it, and Back returns there", async () => {
    const state = await createTestSeedBibleState({ todayOpen: true });
    await waitFor(() => state.today.isOpen.value);
    const entries = window.history.length;

    state.openFriendProfile(ADA);
    await waitFor(
      () => new URL(window.location.href).searchParams.get("person") === ADA
    );
    for (let i = 0; i < 5; i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(state.today.isOpen.value).toBe(false);
    expect(window.location.pathname).not.toContain("/today");
    // One step, so one Back undoes it: no Today-with-the-profile in between.
    expect(window.history.length).toBe(entries + 1);

    window.history.back();
    await waitFor(() => state.today.isOpen.value);
    expect(window.location.pathname).toContain("/today");
    expect(new URL(window.location.href).searchParams.has("person")).toBe(
      false
    );
  });

  it("is reflected in the URL while open, and leaves it once closed", async () => {
    const state = await createState();

    state.openFriendProfile(ADA);
    await waitFor(() =>
      new URL(window.location.href).searchParams.has("person")
    );
    expect(new URL(window.location.href).searchParams.get("person")).toBe(ADA);
    expect(paneIds(state)).toEqual([FRIEND_PROFILE_PANE_ID]);

    state.panes.closePane(FRIEND_PROFILE_PANE_ID);
    await waitFor(
      () => !new URL(window.location.href).searchParams.has("person")
    );
    expect(state.friendProfileUserId.value).toBeNull();
  });

  it("goes back to Friends when it was opened from there", async () => {
    const state = await createState();
    state.openFriends();
    await Promise.resolve();

    state.openFriendProfile(ADA);
    await Promise.resolve();
    expect(state.isFriendsOpen.value).toBe(false);

    await renderInto(
      findPane(state, FRIEND_PROFILE_PANE_ID)?.leading?.() ?? null,
      state
    );
    click(container.querySelector(".sb-profile-pane-back"));
    await Promise.resolve();

    expect(state.friendProfileUserId.value).toBeNull();
    expect(state.isFriendsOpen.value).toBe(true);
    expect(paneIds(state)).toEqual([FRIENDS_PANE_ID]);
  });

  it("has no back button when the browser's Back brings it back", async () => {
    const state = await createState();
    state.openFriends();
    await Promise.resolve();
    state.openFriendProfile(ADA);
    await Promise.resolve();
    await renderInto(
      findPane(state, FRIEND_PROFILE_PANE_ID)?.leading?.() ?? null,
      state
    );
    click(container.querySelector(".sb-profile-pane-back"));
    await waitFor(
      () => new URL(window.location.href).searchParams.get("friends") === "open"
    );

    window.history.back();
    await waitFor(() => state.friendProfileUserId.value === ADA);

    expect(findPane(state, FRIEND_PROFILE_PANE_ID)?.leading).toBeUndefined();
  });

  it("has no back button when it wasn't opened from Friends", async () => {
    const state = await createState();

    state.openFriendProfile(ADA);
    await Promise.resolve();

    expect(findPane(state, FRIEND_PROFILE_PANE_ID)?.leading).toBeUndefined();
  });

  it("closes and goes to the verse when one of their notes is opened", async () => {
    const state = await signedInWithAda();
    state.openFriendProfile(ADA);
    await Promise.resolve();
    await renderInto(
      findPane(state, FRIEND_PROFILE_PANE_ID)!.component(),
      state
    );
    await waitFor(
      () => !!container.textContent?.includes("Drawn out of the water")
    );

    click(container.querySelector(".sb-content-quote"));

    expect(state.friendProfileUserId.value).toBeNull();
    expect(paneIds(state)).not.toContain(FRIEND_PROFILE_PANE_ID);
    const readingState = state.tabs.tabs.value.find(
      (tab) => tab.id === state.tabs.selectedTabId.value
    )!.readingState;
    await waitFor(
      () =>
        readingState.bookId.value === "EXO" &&
        readingState.chapterNumber.value === 2
    );
  });

  it("closes and opens the playlist when one of their playlists is played", async () => {
    const state = await signedInWithAda();
    state.openFriendProfile(ADA);
    await Promise.resolve();
    await renderInto(
      findPane(state, FRIEND_PROFILE_PANE_ID)!.component(),
      state
    );
    await waitFor(() => !!container.textContent?.includes("Ada's mornings"));

    click(container.querySelector(".sb-playlist-item"));

    expect(state.friendProfileUserId.value).toBeNull();
    expect(state.playlists.playlistPage.value?.item.id).toBe("ada-playlist");
  });

  /** What the page's reading plans card is given to open their plan with. */
  const planOpener = (state: SeedBibleState) =>
    (
      findPane(state, FRIEND_PROFILE_PANE_ID)!.component() as VNode<{
        onOpenReadingPlan?: (plan: ReadingPlanMetadata) => void;
      }>
    ).props.onOpenReadingPlan;

  /** Opens one of Ada's plans from her page, then presses the plans' Back. */
  async function visitTheirPlan(state: SeedBibleState) {
    planOpener(state)!({
      address: "plan-1",
      recordName: ADA,
      authorUserId: ADA,
      locale: "en",
      title: "Gospels in 30 days",
      description: null,
    } as ReadingPlanMetadata);
    await Promise.resolve();
    expect(paneIds(state)).toContain(READING_PLANS_PANE_ID);

    await renderInto(
      findPane(state, READING_PLANS_PANE_ID)?.leading?.(),
      state
    );
    await waitFor(() => !!container.querySelector(".sb-rp-pane-back"));
    click(container.querySelector(".sb-rp-pane-back"));
    await Promise.resolve();
    render(null, container);
  }

  it("still goes back to Friends after a visit to one of their reading plans", async () => {
    const state = await signedInWithAda();
    state.openFriends();
    await Promise.resolve();
    state.openFriendProfile(ADA);
    await Promise.resolve();

    await visitTheirPlan(state);
    expect(state.friendProfileUserId.value).toBe(ADA);

    await renderInto(
      findPane(state, FRIEND_PROFILE_PANE_ID)?.leading?.() ?? null,
      state
    );
    click(container.querySelector(".sb-profile-pane-back"));
    await Promise.resolve();

    expect(state.friendProfileUserId.value).toBeNull();
    expect(state.isFriendsOpen.value).toBe(true);
  });

  it("doesn't offer to open their plan when there's no reader to open it beside", async () => {
    const state = await signedInWithAda();
    state.openFriendProfile(ADA);
    await Promise.resolve();
    expect(planOpener(state)).toBeTypeOf("function");

    for (const tab of state.tabs.tabs.value) {
      state.tabs.removeTab(tab.id);
    }

    expect(planOpener(state)).toBeUndefined();
  });

  it("comes back to their page from one of their reading plans", async () => {
    const state = await signedInWithAda();
    state.openFriendProfile(ADA);
    await Promise.resolve();

    await visitTheirPlan(state);

    expect(state.friendProfileUserId.value).toBe(ADA);
    expect(paneIds(state)).toContain(FRIEND_PROFILE_PANE_ID);
    expect(paneIds(state)).not.toContain(READING_PLANS_PANE_ID);
  });
});

describe("a Custom Branding's notes", () => {
  beforeEach(() => {
    localStorage.clear();
    jsdom.reconfigure({ url: "https://example.com" });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const LIBRARY = "seedbible-content-1";
  const BRANDING: SeedBibleCustomization = {
    id: "branding-1",
    name: "Grace Church",
    contentRecordName: LIBRARY,
    variants: ["light-theme", "dark-theme"].map((id) => ({
      id,
      name: id,
      baseTheme: id === "light-theme" ? "light" : "dark",
      themes: {},
      highlightColors: {},
      createdAt: 1,
      updatedAt: 1,
    })),
    defaultVariantId: "light-theme",
    logoUrl: null,
    createdAt: 1,
    updatedAt: 1,
    extensionSettings: {},
    extensionSettingDefaults: {},
    extensionSensitiveProxies: {},
  };

  /**
   * Signs in as a member of BRANDING's team, with the records server
   * answering its reads. `failFirst` makes the first read of the user's
   * brandings fail, as it does offline.
   */
  async function signIn(state: SeedBibleState, { failFirst = false } = {}) {
    let fail = failFirst;
    vi.spyOn(state.os, "listStudios").mockResolvedValue({
      success: true,
      studios: [],
    } as never);
    vi.spyOn(state.os, "listAllDataByMarker").mockImplementation(
      async (_recordName, marker) => {
        if (marker !== CUSTOMIZATION_MARKER) {
          return { success: true, items: [] } as never;
        }
        if (fail) {
          fail = false;
          throw new Error("offline");
        }
        return {
          success: true,
          items: [{ address: BRANDING.id, data: BRANDING }],
        } as never;
      }
    );
    vi.spyOn(state.os, "listDataByMarker").mockResolvedValue({
      success: true,
      items: [],
    } as never);
    vi.spyOn(state.os, "getData").mockResolvedValue({
      success: false,
      errorCode: "data_not_found",
      errorMessage: "Data not found",
    } as never);
    state.os.sessionKey.value = formatV1SessionKey(
      "user-1",
      "session-1",
      "secret-1",
      Date.now() + 60 * 60 * 1000
    );
    await waitFor(() => state.login.userId.value === "user-1");
  }

  it("lets a team member edit the branding's notes as soon as they view it", async () => {
    const state = await createState();
    await signIn(state);

    state.customizations.editingCustomization.value = BRANDING;

    await waitForCondition(() =>
      state.annotations.canEditBrandingNotes(LIBRARY)
    );
  });

  it("tries the list of brandings again when a new note starts after it failed to load", async () => {
    const state = await createState();
    await signIn(state, { failFirst: true });

    state.customizations.editingCustomization.value = BRANDING;
    await waitForCondition(() => !state.customizations.isLoading.value);
    await Promise.resolve();
    expect(state.annotations.brandings.value).toEqual([]);

    await state.annotations.createNewAnnotation();

    await waitForCondition(
      () => state.annotations.brandings.value.length === 1
    );
    expect(state.annotations.brandings.value).toEqual([
      { recordName: LIBRARY, name: "Grace Church" },
    ]);
  });

  it("closes the branding editor once New note opens a note for its library", async () => {
    const state = await createState();
    await signIn(state);
    state.customizations.customizations.value = [BRANDING];
    state.openCustomizationEditor(BRANDING.id);
    await Promise.resolve();

    state.createLibraryAnnotation();
    // Until the note opens (here, once the sign-in check settles), the editor
    // stays: if no note opens, there's nothing to close it for.
    expect(state.customizationEditorId.value).toBe(BRANDING.id);
    await waitForCondition(
      () => state.annotations.isDraftingNewAnnotation.value
    );

    expect(state.customizationEditorId.value).toBeNull();
    expect(state.annotations.editingRecordName.value).toBe(LIBRARY);
  });

  const NOTE = {
    id: "annotation_1",
    bookId: "EXO",
    chapterNumber: 2,
    verseNumber: 3,
    data: { type: "comment" as const, html: "<p>All things</p>" },
  };

  it("opens one of the library's notes in the reader, and goes back to the library once it's saved", async () => {
    const state = await createState();
    await signIn(state);
    const recordData = vi
      .spyOn(state.os, "recordData")
      .mockResolvedValue({ success: true } as never);
    state.customizations.customizations.value = [BRANDING];
    state.openCustomizationEditor(BRANDING.id);
    await Promise.resolve();
    const tab = state.tabs.tabs.value[0]!;
    const selectChapter = vi
      .spyOn(tab.readingState, "selectTranslationAndChapter")
      .mockResolvedValue(undefined);

    state.editLibraryAnnotation(NOTE);

    expect(state.customizationEditorId.value).toBeNull();
    expect(state.annotations.editingAnnotation.value?.id).toBe(NOTE.id);
    expect(state.annotations.editingRecordName.value).toBe(LIBRARY);
    // The reader goes to the note's passage, which the editor covered.
    expect(selectChapter).toHaveBeenCalledWith(expect.any(String), "EXO", 2, {
      scrollToVerse: 3,
    });

    await state.annotations.saveEditingAnnotation();

    expect(recordData).toHaveBeenCalledWith(
      LIBRARY,
      NOTE.id,
      expect.anything(),
      expect.anything()
    );
    expect(state.customizationEditorId.value).toBe(BRANDING.id);
    expect(state.customizationEditorSection.value).toBe("content");
  });

  it("deletes one of the library's notes, then reads its notes again", async () => {
    const state = await createState();
    await signIn(state);
    const eraseData = vi
      .spyOn(state.os, "eraseData")
      .mockResolvedValue({ success: true } as never);
    await state.customContent.openLibrary(LIBRARY);
    const listAll = vi.mocked(state.os.listAllDataByMarker);
    listAll.mockClear();

    await state.deleteLibraryAnnotation(NOTE);

    expect(eraseData).toHaveBeenCalledWith(LIBRARY, NOTE.id);
    expect(listAll).toHaveBeenCalledWith(LIBRARY, BRANDING_ANNOTATION_MARKER);
  });
});
