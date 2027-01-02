import { SHARED_CONTENT_TYPE_DEFINITIONS } from "@packages/seed-bible/seed-bible/managers/DiscoverSharedContentTypes";
import { render } from "preact";
import { act } from "preact/test-utils";
import { batch, signal, type Signal } from "@preact/signals";
import type { Mock } from "vitest";
import { DiscoverContentPanel } from "@packages/seed-bible/seed-bible/components/Discover/DiscoverContentPanel";
import type { ReaderTab } from "@packages/seed-bible/seed-bible/managers/TabsManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import type {
  Annotation,
  AnnotationBranding,
} from "@packages/seed-bible/seed-bible/managers/AnnotationsManager";
import type { PlanMatch } from "@packages/seed-bible/seed-bible/managers/ReadingPlansManager";
import type { Playlist } from "@packages/seed-bible/seed-bible/managers/PlaylistManager";
import type { Friend } from "@packages/seed-bible/seed-bible/managers/FriendsManager";
import {
  createModalManager,
  type ModalManager,
} from "@packages/seed-bible/seed-bible/managers/ModalManager";
import { ME } from "../testUtils/fakeSharedPermissions";
import {
  createDiscoverManager,
  type DiscoverContentTypeDefinition,
} from "@packages/seed-bible/seed-bible/managers/DiscoverManager";
import { createMockChats } from "../testUtils/mockChats";
import { createRealFriendContent } from "../testUtils/realFriendContent";
import {
  createTestSeedBibleState,
  waitForInitialLoad,
} from "../testUtils/createTestSeedBibleState";
import {
  aabBooks,
  createResponse,
  makeChapter,
  makeUrl,
  translations,
} from "../managers/testUtils/mockBibleApiData";
vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});

vi.mock("@packages/seed-bible/seed-bible/managers/Sanitization", () => ({
  setSafeHtml: vi.fn(async (html: string, element: HTMLElement) => {
    element.innerHTML = html;
  }),
}));

const RESULTS_FIXTURE = [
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

function createAnnotation(overrides: Partial<Annotation> = {}): Annotation {
  return {
    id: "ann-1",
    bookId: "GEN",
    chapterNumber: 1,
    data: { type: "comment", html: "<p>A helpful note.</p>" },
    ...overrides,
  } as Annotation;
}
/** One Theographic result as the provider builds it. */
function theographicResult(
  contentType: string,
  title: string,
  verses: number[]
) {
  return {
    type: "content",
    contentType,
    verses,
    title,
    description: "",
    reference: {
      book: "GEN",
      chapter: 1,
      verse: verses[0],
      endVerse: verses[verses.length - 1],
      bookData: { commonName: "Genesis", name: "Genesis" },
    },
    content: <span>{title} card</span>,
  };
}

/** A typed result with a readable card, for tests that only need one. */
function typedResultOf(contentType: string, title: string) {
  return {
    type: "content",
    contentType,
    title,
    description: "",
    reference: { book: "GEN", chapter: 1 },
    content: <span>{title} card</span>,
  };
}

interface MockChapter {
  book: { id: string; name: string };
  chapter: {
    number: number;
    content?: { type: "verse"; number: number; content: string[] }[];
  };
}

function createMockTab(
  overrides: {
    discoveredCrossReferences?: unknown[];
    discoveredContent?: unknown[];
    selectedVerses?: number[];
    chapterData?: MockChapter;
    translationId?: string;
    selectTranslationAndChapter?: ReturnType<typeof vi.fn>;
    decorateVerses?: ReturnType<typeof vi.fn>;
    showSharedSessionHint?: boolean;
    hasHiddenDiscoveredContent?: boolean;
    showDiscoveredContent?: boolean;
    isDiscovering?: boolean;
    showDiscoveryLoader?: boolean;
  } = {}
): ReaderTab {
  const showSharedSessionHint = signal(
    overrides.showSharedSessionHint ?? false
  );
  return {
    id: "tab-1",
    readingState: {
      bookId: signal("GEN"),
      chapterNumber: signal(1),
      chapterData: signal<MockChapter | null>(overrides.chapterData ?? null),
      error: signal<string | null>(null),
      scrollToVerse: signal<number | null>(null),
      translationBooks: signal(null),
      translationId: signal(overrides.translationId ?? "BSB"),
      translation: signal(null),
      selectTranslationAndChapter:
        overrides.selectTranslationAndChapter ??
        vi.fn().mockResolvedValue(undefined),
      decorateVerses: overrides.decorateVerses ?? vi.fn(() => "decoration-1"),
      discoverContentPanelInline: signal(true),
      discoveredCrossReferences: signal(
        overrides.discoveredCrossReferences ?? []
      ),
      discoveredStudyNotes: signal([]),
      discoveredContent: signal(overrides.discoveredContent ?? []),
      featuredContent: signal([]),
      hasHiddenDiscoveredContent: signal(
        overrides.hasHiddenDiscoveredContent ?? false
      ),
      showDiscoveredContent: signal(overrides.showDiscoveredContent ?? true),
      userDismissedHiddenContentWarning: signal(false),
      showSharedSessionHint,
      dismissSharedSessionHint: () => {
        showSharedSessionHint.value = false;
      },
      isDiscovering: signal(overrides.isDiscovering ?? false),
      showDiscoveryLoader: signal(overrides.showDiscoveryLoader ?? false),
      selectedVerses: signal(
        (overrides.selectedVerses ?? []).map((verse) => ({
          verse: { number: verse },
        }))
      ),
    },
  } as unknown as ReaderTab;
}

function createMockState(
  overrides: {
    annotationsForChapter?: Annotation[];
    pendingCountForChapter?: number;
    contentTypes?: DiscoverContentTypeDefinition[];
    readingPlansForChapter?: PlanMatch[];
    /** Friends, each with the playlists they've published. */
    friendPlaylists?: { friend: Friend; playlists: Playlist[] }[];
    /** The open reader tab, which notes read their book names from. */
    tab?: ReaderTab;
    userId?: string | null;
    getUserProfile?: ReturnType<typeof vi.fn>;
    openVerseReference?: ReturnType<typeof vi.fn>;
    modals?: ModalManager;
    hasRecordOverride?: boolean;
    /** Erases a note. */
    deleteAnnotationImpl?: () => Promise<void>;
    /** Notes whose replies the manager already has unfolded. */
    openThreadIds?: string[];
    /** The Custom Branding being viewed, and its notes on the chapter. */
    activeBranding?: AnnotationBranding | null;
    brandingAnnotationsForChapter?: Annotation[];
    /** Records of the brandings whose notes the user can write. */
    editableBrandingRecords?: string[];
  } = {}
): SeedBibleState {
  const friendPlaylists = overrides.friendPlaylists ?? [];
  const openThreadIds = signal<ReadonlySet<string>>(
    new Set(overrides.openThreadIds ?? [])
  );
  const readingPlansForChapter = overrides.readingPlansForChapter ?? [];
  const discover = createDiscoverManager({ modals: createModalManager() });
  for (const definition of overrides.contentTypes ?? []) {
    discover.registerContentType(definition);
  }
  return {
    app: {
      toast: vi.fn(),
      openVerseReference:
        overrides.openVerseReference ?? vi.fn().mockResolvedValue(undefined),
      openDiscover: vi.fn(),
      effectiveSlots: signal([]),
      selectSlot: vi.fn(),
      selectedTab: signal(overrides.tab ?? null),
      selectTab: vi.fn(),
      currentReadingState: signal(null),
    },
    i18n: { defaultLanguage: "en" },
    login: {
      userId: signal(overrides.userId ?? null),
      getUserProfile:
        overrides.getUserProfile ?? vi.fn().mockResolvedValue({ name: "" }),
    },
    tabs: {
      tabs: signal(overrides.tab ? [overrides.tab] : []),
      selectedTabId: signal(overrides.tab?.id ?? null),
      activeReadingState: (tab: ReaderTab) => tab.readingState,
    },
    panes: { closeFullscreenPanes: vi.fn() },
    sidebar: { openChatPanel: vi.fn() },
    chats: createMockChats().chats,
    modals: overrides.modals ?? { openModal: vi.fn(), closeModal: vi.fn() },
    discover,
    bibleData: {
      translationBooks: signal(
        new Map([
          [
            "arb_vdv",
            { translation: { id: "arb_vdv", shortName: "VDV" }, books: [] },
          ],
        ])
      ),
      getTranslationBooks: vi.fn().mockResolvedValue({ books: [] }),
    },
    friends: {
      friends: signal(friendPlaylists.map((entry) => entry.friend)),
      friendIds: signal(friendPlaylists.map((entry) => entry.friend.userId)),
      hasLoaded: signal(true),
      isLoading: signal(false),
    },
    annotations: {
      getAnnotationsForChapter: vi.fn(() =>
        signal(overrides.annotationsForChapter ?? [])
      ),
      getUserAnnotationsForChapter: vi.fn(() => signal([])),
      visibleAnnotationsForChapter: vi.fn(
        () => overrides.annotationsForChapter ?? []
      ),
      // Still loading unless a test settles it.
      loadVisibleAnnotationsForChapter: vi.fn(() => new Promise(() => {})),
      createNewAnnotation: vi.fn().mockResolvedValue(undefined),
      createReply: vi.fn().mockResolvedValue(undefined),
      openThreadIds,
      setThreadOpen: vi.fn((threadId: string, open: boolean) => {
        const next = new Set(openThreadIds.value);
        if (open) {
          next.add(threadId);
        } else {
          next.delete(threadId);
        }
        openThreadIds.value = next;
      }),
      editAnnotation: vi.fn(),
      deleteAnnotationAndRefresh: vi.fn(
        overrides.deleteAnnotationImpl ?? (() => Promise.resolve())
      ),
      hasRecordOverride: overrides.hasRecordOverride ?? false,
      activeBranding: signal(overrides.activeBranding ?? null),
      brandingAnnotationsForChapter: vi.fn(() =>
        overrides.activeBranding
          ? (overrides.brandingAnnotationsForChapter ?? [])
          : []
      ),
      canEditBrandingNotes: vi.fn((recordName: string) =>
        (overrides.editableBrandingRecords ?? []).includes(recordName)
      ),
      pendingCountForChapter: vi.fn(
        () => overrides.pendingCountForChapter ?? 0
      ),
      sync: {
        pendingCount: signal(0),
        conflicts: signal([]),
      },
    },
    readingPlans: {
      getReadingPlansForChapter: vi.fn(() => readingPlansForChapter),
    },
    playlists: {
      createNewPlaylist: vi.fn().mockResolvedValue(undefined),
      getUserPlaylists: vi.fn((userId: string) =>
        signal(
          friendPlaylists.find((entry) => entry.friend.userId === userId)
            ?.playlists ?? []
        )
      ),
    },
  } as unknown as SeedBibleState;
}

describe("DiscoverContentPanel", () => {
  let container: HTMLDivElement;
  const scrollTo = vi.fn();
  let ownScrollTo: PropertyDescriptor | undefined;
  let listScrollStyle: HTMLStyleElement;

  beforeAll(() => {
    ownScrollTo = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "scrollTo"
    );
    Object.defineProperty(HTMLElement.prototype, "scrollTo", {
      configurable: true,
      writable: true,
      value: scrollTo,
    });

    // jsdom loads no stylesheets, so without this the note list wouldn't be a
    // scroll container and nothing would scroll it.
    listScrollStyle = document.createElement("style");
    listScrollStyle.textContent =
      ".sb-discover-content-panel-scroll { overflow-y: auto; }";
    document.head.appendChild(listScrollStyle);
  });

  afterAll(() => {
    listScrollStyle.remove();
    if (ownScrollTo) {
      Object.defineProperty(HTMLElement.prototype, "scrollTo", ownScrollTo);
    } else {
      Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
    }
  });

  const expectListScrolledOnce = () => {
    const list = container.querySelector(".sb-discover-content-panel-scroll");
    expect(list).toBeTruthy();
    expect(scrollTo.mock.contexts).toHaveLength(1);
    expect(scrollTo.mock.contexts[0]).toBe(list);
  };

  /**
   * jsdom has no layout, so every element measures zero and a scroll can't
   * tell one note from another. For the tests of the calling `describe`, lays
   * the notes list's contents out one under the next, each on its own 10px
   * line, in a 100px list. Returns a lookup for the element the list's last
   * scroll centered.
   */
  function useNoteListLayout() {
    const LIST = ".sb-discover-content-panel-scroll";
    const LINE = 10;
    const LIST_HEIGHT = 100;
    // Far enough down that centering any line needs no clamping at the top.
    const FIRST_LINE_TOP = 1000;
    const lineTop = (line: number) => FIRST_LINE_TOP + line * LINE;
    const spies: { mockRestore: () => void }[] = [];

    beforeEach(() => {
      spies.push(
        vi
          .spyOn(Element.prototype, "clientHeight", "get")
          .mockImplementation(function (this: Element) {
            return this.matches(LIST) ? LIST_HEIGHT : 0;
          }),
        vi
          .spyOn(Element.prototype, "scrollHeight", "get")
          .mockImplementation(function (this: Element) {
            return this.matches(LIST) ? 100_000 : 0;
          }),
        vi
          .spyOn(Element.prototype, "getBoundingClientRect")
          .mockImplementation(function (this: Element) {
            const list = this.parentElement?.closest(LIST);
            const top = this.matches(LIST)
              ? 0
              : list
                ? lineTop(Array.from(list.querySelectorAll("*")).indexOf(this))
                : 0;
            const height = this.matches(LIST) ? LIST_HEIGHT : list ? LINE : 0;
            return {
              top,
              bottom: top + height,
              height,
              y: top,
              left: 0,
              right: 0,
              width: 0,
              x: 0,
              toJSON: () => ({}),
            } as DOMRect;
          })
      );
    });

    afterEach(() => {
      spies.splice(0).forEach((spy) => spy.mockRestore());
    });

    return () => {
      const list = scrollTo.mock.contexts.at(-1) as Element | undefined;
      const options = scrollTo.mock.calls.at(-1)?.[0] as
        | ScrollToOptions
        | undefined;
      if (!list?.matches(LIST) || options?.top === undefined) return null;
      return (
        Array.from(list.querySelectorAll("*")).find(
          (_, line) =>
            lineTop(line) + LINE / 2 - LIST_HEIGHT / 2 === options.top
        ) ?? null
      );
    };
  }

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  it("renders nothing when there is no tab", () => {
    act(() => {
      render(
        <DiscoverContentPanel
          variant="compact"
          tab={null}
          state={createMockState()}
        />,
        container
      );
    });

    expect(container.innerHTML).toBe("");
  });

  it("sits in the reader's layout wrapper when compact, but fills the side pane when full", () => {
    const tab = createMockTab({ discoveredCrossReferences: RESULTS_FIXTURE });

    act(() => {
      render(
        <DiscoverContentPanel
          variant="compact"
          tab={tab}
          state={createMockState()}
        />,
        container
      );
    });
    expect(
      container.querySelector(
        ".sb-bible-reader-discover-panel > .sb-discover-content-panel"
      )
    ).not.toBeNull();

    act(() => {
      render(
        <DiscoverContentPanel
          variant="full"
          onClose={vi.fn()}
          tab={tab}
          state={createMockState()}
        />,
        container
      );
    });
    expect(
      container.querySelector(".sb-bible-reader-discover-panel")
    ).toBeNull();
    expect(
      container.querySelector(".sb-discover-content-panel--full")
    ).not.toBeNull();
  });

  it("in the full panel, keeps its header and asks for a tab when there is none", () => {
    const onClose = vi.fn();
    act(() => {
      render(
        <DiscoverContentPanel
          variant="full"
          onClose={onClose}
          tab={null}
          state={createMockState()}
        />,
        container
      );
    });

    expect(
      container.querySelector(".sb-discover-panel-header-title")?.textContent
    ).toContain("Discover");
    expect(container.querySelector(".sb-dcp-create-btn")).not.toBeNull();
    expect(container.textContent).toContain(
      "Select a tab to discover related material."
    );

    act(() => {
      container
        .querySelector(".sb-discover-panel-header-close")!
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("renders the discovered content", () => {
    const tab = createMockTab({ discoveredCrossReferences: RESULTS_FIXTURE });

    act(() => {
      render(
        <DiscoverContentPanel
          variant="compact"
          tab={tab}
          state={createMockState()}
        />,
        container
      );
    });

    const panel = container.querySelector(".sb-discover-content-panel");
    expect(panel).not.toBeNull();
    expect(container.textContent).toContain("Exodus 5:3");
  });

  describe("keyboard", () => {
    const TWO_CARDS = [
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
          {
            type: "cross-reference",
            reference: { chapter: 1, bookData: { name: "Genesis" } },
            crossReference: {
              chapter: 7,
              verse: 1,
              bookData: { commonName: "Exodus", name: "Exodus" },
            },
          },
        ],
      },
    ];

    it("makes the cards one Tab stop that the arrow keys move along", () => {
      const tab = createMockTab({ discoveredCrossReferences: TWO_CARDS });
      act(() => {
        render(
          <DiscoverContentPanel
            variant="compact"
            tab={tab}
            state={createMockState()}
          />,
          container
        );
      });
      const cards = Array.from(
        container.querySelectorAll<HTMLElement>(".sb-discover-item")
      );
      expect(cards).toHaveLength(2);
      expect(cards.map((card) => card.tabIndex)).toEqual([0, -1]);

      cards[0]!.focus();
      const event = new KeyboardEvent("keydown", {
        key: "ArrowDown",
        bubbles: true,
        cancelable: true,
      });
      cards[0]!.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(cards[1]);
    });
  });

  it("shows the shared-session hint above the content until Got it is pressed", () => {
    const tab = createMockTab({
      discoveredCrossReferences: RESULTS_FIXTURE,
      showSharedSessionHint: true,
    });

    act(() => {
      render(
        <DiscoverContentPanel
          variant="compact"
          tab={tab}
          state={createMockState()}
        />,
        container
      );
    });

    const hint = container.querySelector(".sb-dcp-session-hint");
    expect(hint?.textContent).toContain(
      "Only you can see discovered content. Everything else in the session is shared."
    );
    expect(container.textContent).toContain("Exodus 5:3");

    act(() => {
      (
        hint?.querySelector(".sb-dcp-session-hint-dismiss") as HTMLButtonElement
      ).click();
    });

    expect(container.querySelector(".sb-dcp-session-hint")).toBeNull();
    expect(container.textContent).toContain("Exodus 5:3");
  });

  it("hides the notes section when the chapter has no notes", () => {
    const tab = createMockTab({ discoveredCrossReferences: RESULTS_FIXTURE });
    const state = createMockState({ annotationsForChapter: [] });

    act(() => {
      render(
        <DiscoverContentPanel variant="compact" tab={tab} state={state} />,
        container
      );
    });

    expect(
      container.querySelector(".sb-discover-content-panel")
    ).not.toBeNull();
    const sectionTitles = Array.from(
      container.querySelectorAll(".sb-discover-section-title")
    ).map((el) => el.textContent);
    expect(sectionTitles).not.toContain("Notes");
    expect(container.textContent).not.toContain(
      "You don't have any notes for this chapter."
    );
    expect(container.textContent).toContain("Exodus 5:3");
  });

  it("keeps the notes section when a deletion is still waiting to sync", () => {
    const tab = createMockTab({ discoveredCrossReferences: RESULTS_FIXTURE });
    const state = createMockState({
      annotationsForChapter: [],
      pendingCountForChapter: 1,
    });

    act(() => {
      render(
        <DiscoverContentPanel variant="compact" tab={tab} state={state} />,
        container
      );
    });

    const sectionTitles = Array.from(
      container.querySelectorAll(".sb-discover-section-title")
    ).map((el) => el.textContent);
    expect(sectionTitles).toContain("Notes");
    expect(
      container.querySelector(".sb-annotations-pending-sync")?.textContent
    ).toContain("waiting to sync");
    const chipLabels = Array.from(
      container.querySelectorAll(".sb-filter-pill")
    ).map((el) => el.textContent);
    expect(chipLabels).toEqual(["All", "Notes", "Cross Refs"]);
  });

  it("shows the full hidden-content warning when nothing else is showing", () => {
    const tab = createMockTab({ hasHiddenDiscoveredContent: true });
    const state = createMockState({ annotationsForChapter: [] });

    act(() => {
      render(
        <DiscoverContentPanel
          variant="full"
          onClose={vi.fn()}
          tab={tab}
          state={state}
        />,
        container
      );
    });

    expect(container.querySelector(".sb-dcp-hidden-notice")).not.toBeNull();
    expect(container.querySelector(".sb-dcp-hidden-banner")).toBeNull();
  });

  it("shows the hidden-content warning inline when a note deletion is still waiting to sync", () => {
    const tab = createMockTab({ hasHiddenDiscoveredContent: true });
    const state = createMockState({
      annotationsForChapter: [],
      pendingCountForChapter: 1,
    });

    act(() => {
      render(
        <DiscoverContentPanel
          variant="full"
          onClose={vi.fn()}
          tab={tab}
          state={state}
        />,
        container
      );
    });

    expect(container.querySelector(".sb-dcp-hidden-banner")).not.toBeNull();
    expect(container.querySelector(".sb-dcp-hidden-notice")).toBeNull();
  });

  it("renders the tab's notes (annotations) even when there are no other discovered results", () => {
    const tab = createMockTab();
    const state = createMockState({
      annotationsForChapter: [createAnnotation()],
    });

    act(() => {
      render(
        <DiscoverContentPanel variant="compact" tab={tab} state={state} />,
        container
      );
    });

    expect(
      container.querySelector(".sb-discover-content-panel")
    ).not.toBeNull();
    const sectionTitles = Array.from(
      container.querySelectorAll(".sb-discover-section-title")
    ).map((el) => el.textContent);
    expect(sectionTitles).toContain("Notes");
    expect(container.textContent).toContain("A helpful note.");
  });

  it("shows a friend's notes on a chapter where the user has none of their own", async () => {
    const tab = createMockTab();
    const mockState = createMockState();
    // The real managers, so the friend's note is loaded from the server
    // the way the app loads it.
    const { login, friends, annotations } = await createRealFriendContent({
      friendIds: ["friend-1"],
      notes: {
        "friend-1": [
          createAnnotation({
            id: "friend-note",
            data: {
              type: "comment",
              html: "<p>A friend's note.</p>",
              userId: "friend-1",
            },
          } as Partial<Annotation>),
        ],
      },
      discover: mockState.discover,
    });
    const state = {
      ...mockState,
      login,
      friends,
      annotations,
    } as unknown as SeedBibleState;

    act(() => {
      render(
        <DiscoverContentPanel variant="compact" tab={tab} state={state} />,
        container
      );
    });

    await vi.waitFor(() =>
      expect(container.textContent).toContain("A friend's note.")
    );
    const sectionTitles = Array.from(
      container.querySelectorAll(".sb-discover-section-title")
    ).map((el) => el.textContent);
    expect(sectionTitles).toContain("Notes");
  });

  it("in the compact panel, keeps just the search box when the chapter has nothing to show", () => {
    const tab = createMockTab();
    const state = createMockState({ annotationsForChapter: [] });

    act(() => {
      render(
        <DiscoverContentPanel variant="compact" tab={tab} state={state} />,
        container
      );
    });

    expect(container.querySelector(".sb-dcp-search input")).not.toBeNull();
    expect(
      container.querySelector(".sb-discover-content-panel-scroll")?.textContent
    ).toBe("");
  });
  it("in the full panel, leaves out the empty notes section when the chapter has other content", () => {
    const tab = createMockTab({ discoveredCrossReferences: RESULTS_FIXTURE });

    act(() => {
      render(
        <DiscoverContentPanel
          variant="full"
          onClose={vi.fn()}
          tab={tab}
          state={createMockState({ annotationsForChapter: [] })}
        />,
        container
      );
    });

    expect(container.textContent).toContain("Exodus 5:3");
    expect(container.textContent).not.toContain(
      "You don't have any notes for this chapter."
    );
    const chipLabels = Array.from(
      container.querySelectorAll(".sb-filter-pill")
    ).map((el) => el.textContent);
    expect(chipLabels).not.toContain("Notes");
  });

  it("in the full panel, offers to create a note when the chapter has nothing to show", () => {
    const tab = createMockTab();
    const state = createMockState({ annotationsForChapter: [] });

    act(() => {
      render(
        <DiscoverContentPanel
          variant="full"
          onClose={vi.fn()}
          tab={tab}
          state={state}
        />,
        container
      );
    });

    const title = container.querySelector(
      ".sb-discover-panel-header-title"
    )?.textContent;
    expect(title).toContain("Discover");
    expect(title).not.toContain("GEN");
    expect(
      container.querySelector(".sb-discover-panel-header-close")
    ).not.toBeNull();
    expect(container.textContent).toContain(
      "You don't have any notes for this chapter."
    );
    expect(container.textContent).not.toContain(
      "Pick a filter above to see more from this chapter."
    );

    act(() => {
      (
        container.querySelector(
          ".sb-discover-empty-action"
        ) as HTMLButtonElement
      ).dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(state.annotations.createNewAnnotation).toHaveBeenCalledTimes(1);
  });

  it("in the full panel, waits for discovery to finish before offering to create a note", () => {
    const tab = createMockTab({ isDiscovering: true });

    act(() => {
      render(
        <DiscoverContentPanel
          variant="full"
          onClose={vi.fn()}
          tab={tab}
          state={createMockState({ annotationsForChapter: [] })}
        />,
        container
      );
    });

    expect(container.textContent).not.toContain(
      "You don't have any notes for this chapter."
    );
    expect(container.textContent).not.toContain(
      "Pick a filter above to see more from this chapter."
    );
    expect(container.querySelector(".sb-dcp-discovery-loader")).toBeNull();

    act(() => {
      (tab.readingState.isDiscovering as Signal<boolean>).value = false;
    });

    expect(container.textContent).toContain(
      "You don't have any notes for this chapter."
    );
  });

  it("in the full panel, shows a loader after the results that have arrived while discovery continues", () => {
    const tab = createMockTab({
      discoveredCrossReferences: RESULTS_FIXTURE,
      isDiscovering: true,
      showDiscoveryLoader: true,
    });

    act(() => {
      render(
        <DiscoverContentPanel
          variant="full"
          onClose={vi.fn()}
          tab={tab}
          state={createMockState({ annotationsForChapter: [] })}
        />,
        container
      );
    });

    const loader = container.querySelector(".sb-dcp-discovery-loader");
    expect(
      loader?.querySelector('[role="status"]')?.getAttribute("aria-label")
    ).toBe("Loading…");
    const crossReference = Array.from(container.querySelectorAll("*")).find(
      (el) => el.textContent === "Exodus 5:3"
    );
    expect(
      crossReference!.compareDocumentPosition(loader!) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();

    act(() => {
      (tab.readingState.isDiscovering as Signal<boolean>).value = false;
      (tab.readingState.showDiscoveryLoader as Signal<boolean>).value = false;
    });

    expect(container.querySelector(".sb-dcp-discovery-loader")).toBeNull();
    expect(container.textContent).toContain("Exodus 5:3");
  });

  it("shows the discovery loader in the compact panel too", () => {
    const tab = createMockTab({
      discoveredCrossReferences: RESULTS_FIXTURE,
      isDiscovering: true,
      showDiscoveryLoader: true,
    });

    act(() => {
      render(
        <DiscoverContentPanel
          variant="compact"
          tab={tab}
          state={createMockState({ annotationsForChapter: [] })}
        />,
        container
      );
    });

    expect(container.textContent).toContain("Exodus 5:3");
    expect(container.querySelector(".sb-dcp-discovery-loader")).not.toBeNull();
  });

  it("with discovered content turned off, offers to create a note without waiting for discovery", () => {
    const tab = createMockTab({
      showDiscoveredContent: false,
      isDiscovering: true,
      showDiscoveryLoader: true,
    });

    act(() => {
      render(
        <DiscoverContentPanel
          variant="full"
          onClose={vi.fn()}
          tab={tab}
          state={createMockState({ annotationsForChapter: [] })}
        />,
        container
      );
    });

    expect(container.querySelector(".sb-dcp-discovery-loader")).toBeNull();
    expect(container.textContent).toContain(
      "You don't have any notes for this chapter."
    );
  });

  it("only shows filter chips for content that is actually available", () => {
    const tab = createMockTab({ discoveredCrossReferences: RESULTS_FIXTURE });
    const state = createMockState({
      annotationsForChapter: [createAnnotation()],
    });

    act(() => {
      render(
        <DiscoverContentPanel variant="compact" tab={tab} state={state} />,
        container
      );
    });

    const chipLabels = Array.from(
      container.querySelectorAll(".sb-filter-pill")
    ).map((el) => el.textContent);
    expect(chipLabels).toEqual(["All", "Notes", "Cross Refs"]);
  });

  it("hides the filter row entirely when there's only one kind of content", () => {
    const tab = createMockTab();
    const state = createMockState({
      annotationsForChapter: [createAnnotation()],
    });

    act(() => {
      render(
        <DiscoverContentPanel variant="compact" tab={tab} state={state} />,
        container
      );
    });

    expect(container.querySelector(".sb-filter-pills-row")).toBeNull();
  });

  it("clicking a filter chip narrows the panel to only that content type", () => {
    const tab = createMockTab({ discoveredCrossReferences: RESULTS_FIXTURE });
    const state = createMockState({
      annotationsForChapter: [createAnnotation()],
    });

    act(() => {
      render(
        <DiscoverContentPanel variant="compact" tab={tab} state={state} />,
        container
      );
    });

    const chips = Array.from(container.querySelectorAll(".sb-filter-pill"));
    const crossRefsChip = chips.find(
      (el) => el.textContent === "Cross Refs"
    ) as HTMLButtonElement;
    expect(crossRefsChip).toBeTruthy();

    act(() => {
      crossRefsChip.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(crossRefsChip.getAttribute("aria-selected")).toBe("true");
    expect(container.textContent).toContain("Exodus 5:3");
    expect(container.textContent).not.toContain("A helpful note.");
    const sectionTitles = Array.from(
      container.querySelectorAll(".sb-discover-section-title")
    ).map((el) => el.textContent);
    expect(sectionTitles).not.toContain("Notes");
  });

  it("falls back to the 'all' filter when the active filter's content type disappears", () => {
    const tab = createMockTab({ discoveredCrossReferences: RESULTS_FIXTURE });
    const state = createMockState({
      annotationsForChapter: [createAnnotation()],
    });

    act(() => {
      render(
        <DiscoverContentPanel variant="compact" tab={tab} state={state} />,
        container
      );
    });

    const getChip = (label: string) =>
      Array.from(container.querySelectorAll(".sb-filter-pill")).find(
        (el) => el.textContent === label
      ) as HTMLButtonElement;

    act(() => {
      getChip("Cross Refs").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    expect(getChip("Cross Refs").getAttribute("aria-selected")).toBe("true");

    // Simulate navigating to a chapter with no cross references, still
    // rendering into the same container so the component instance (and its
    // activeFilter signal) is preserved rather than remounted.
    const tabWithoutCrossReferences = createMockTab({
      discoveredCrossReferences: [],
    });

    act(() => {
      render(
        <DiscoverContentPanel
          variant="compact"
          tab={tabWithoutCrossReferences}
          state={state}
        />,
        container
      );
    });

    expect(container.querySelector(".sb-filter-pills-row")).toBeNull();
    expect(container.textContent).toContain("A helpful note.");
  });

  it("falls back to the 'all' filter when the last note goes away", () => {
    const tab = createMockTab({
      discoveredCrossReferences: RESULTS_FIXTURE,
      discoveredContent: [
        {
          providerId: "p1",
          results: [{ title: "A related article" }],
        },
      ],
    });
    const annotationsForChapter = signal<Annotation[]>([createAnnotation()]);
    const state = createMockState();
    state.annotations.getAnnotationsForChapter = vi.fn(
      () => annotationsForChapter
    );
    state.annotations.visibleAnnotationsForChapter = vi.fn(
      () => annotationsForChapter.value
    );

    act(() => {
      render(
        <DiscoverContentPanel variant="compact" tab={tab} state={state} />,
        container
      );
    });

    const getChip = (label: string) =>
      Array.from(container.querySelectorAll(".sb-filter-pill")).find(
        (el) => el.textContent === label
      ) as HTMLButtonElement | undefined;

    act(() => {
      getChip("Notes")!.dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    expect(getChip("Notes")!.getAttribute("aria-selected")).toBe("true");

    // A second content type stays so the chip row remains; with only cross
    // references left the row would hide because a single kind of content
    // does not get filter chips.
    act(() => {
      annotationsForChapter.value = [];
      render(
        <DiscoverContentPanel variant="compact" tab={tab} state={state} />,
        container
      );
    });

    expect(getChip("All")!.getAttribute("aria-selected")).toBe("true");
    expect(getChip("Notes")).toBeUndefined();
    expect(container.textContent).toContain("Exodus 5:3");
    expect(container.textContent).toContain("A related article");
  });

  describe("notes in the full panel", () => {
    const genesis1 = {
      translation: { id: "BSB" },
      book: { id: "GEN", name: "Genesis" },
      chapter: { number: 1 },
    };

    function renderFull(tab: ReaderTab, state: SeedBibleState) {
      act(() => {
        render(
          <DiscoverContentPanel
            variant="full"
            onClose={vi.fn()}
            tab={tab}
            state={state}
          />,
          container
        );
      });
    }

    /** Opens the first note's menu, which is portaled to <body>. */
    function openNoteMenu(): HTMLButtonElement[] {
      act(() => {
        container
          .querySelector<HTMLButtonElement>(".sb-annotation-item-menu")!
          .dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      return Array.from(
        document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')
      );
    }

    const groupTitles = () =>
      Array.from(
        container.querySelectorAll(".sb-annotation-group-header-title")
      ).map((el) => el.textContent);

    it("doesn't list the user's own playlists or their playlist history", () => {
      const tab = createMockTab();
      const state = createMockState({ tab });
      renderFull(tab, {
        ...state,
        playlists: {
          ...state.playlists,
          userPlaylists: signal([
            { id: "p1", title: "Evening Reading", items: [] },
          ]),
          userPlaylistHistory: signal([
            { id: "hist-1", playlistTitle: "Shared Study" },
          ]),
        },
      } as unknown as SeedBibleState);

      expect(container.textContent).not.toContain("Evening Reading");
      expect(container.textContent).not.toContain("Shared Study");
      expect(container.textContent).not.toContain("Playlist history");
    });

    it("drops a friend's note once you unfriend them", async () => {
      const tab = createMockTab();
      const mockState = createMockState({ tab });
      const { login, friends, annotations } = await createRealFriendContent({
        friendIds: ["ada"],
        names: { ada: "Ada" },
        notes: {
          ada: [
            createAnnotation({
              id: "a1",
              data: {
                type: "comment",
                html: "<p>Ada's note</p>",
                userId: "ada",
              },
            } as Partial<Annotation>),
          ],
        },
        discover: mockState.discover,
      });
      renderFull(tab, {
        ...mockState,
        login,
        friends,
        annotations,
      } as unknown as SeedBibleState);
      await vi.waitFor(() =>
        expect(container.textContent).toContain("Ada's note")
      );

      await act(() => friends.unfriend("ada"));

      expect(container.textContent).not.toContain("Ada's note");
    });

    it("hides the record-override banner when notes aren't routed through an override", () => {
      const tab = createMockTab();
      renderFull(tab, createMockState({ tab, hasRecordOverride: false }));

      expect(
        container.querySelector(".sb-annotation-override-banner")
      ).toBeNull();
    });

    it("shows the record-override banner when notes are routed through a team record, with a button that reloads the URL without the query param", async () => {
      const tab = createMockTab();
      const state = createMockState({ tab, hasRecordOverride: true });
      const originalLocation = window.location;
      Object.defineProperty(window, "location", {
        value: new URL(
          "https://example.com/read?book=GEN&annotationRecordKey=team-record"
        ),
        writable: true,
        configurable: true,
      });

      try {
        renderFull(tab, state);

        // The banner is lazily loaded, so it only mounts once the dynamic
        // import resolves - which (being a real, unmocked import rather than
        // a pre-resolved one) can take more than a single tick.
        await vi.waitFor(() => {
          expect(
            container.querySelector(".sb-annotation-override-banner")
          ).not.toBeNull();
        });

        const banner = container.querySelector(
          ".sb-annotation-override-banner"
        );
        expect(banner?.textContent).toContain(
          "Notes are being saved and loaded from your team's account."
        );

        const button = container.querySelector(
          ".sb-annotation-override-banner-button"
        ) as HTMLButtonElement;
        expect(button?.textContent).toBe("Save to my account");

        act(() => {
          button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        });

        expect(window.location.href).toBe("https://example.com/read?book=GEN");
      } finally {
        Object.defineProperty(window, "location", {
          value: originalLocation,
          writable: true,
          configurable: true,
        });
      }
    });

    it("says how many changes are waiting to sync, and stays quiet when none are", () => {
      function renderWith(pendingCountForChapter: number): string | null {
        const tab = createMockTab();
        renderFull(tab, createMockState({ tab, pendingCountForChapter }));
        const text =
          container.querySelector(".sb-annotations-pending-sync")
            ?.textContent ?? null;
        render(null, container);
        return text;
      }

      expect(renderWith(0)).toBeNull();
      expect(renderWith(1)).toBe("1 change waiting to sync");
      expect(renderWith(3)).toBe("3 changes waiting to sync");
    });

    it("lists notes with a book/chapter/verse location label and a sanitized preview", () => {
      const tab = createMockTab({ chapterData: genesis1 });
      renderFull(
        tab,
        createMockState({
          tab,
          annotationsForChapter: [
            createAnnotation({
              id: "a1",
              verseNumber: 3,
              data: { type: "comment", html: "<p>Great verse</p>" },
            } as Partial<Annotation>),
          ],
        })
      );

      const items = container.querySelectorAll(".sb-annotation-item");
      expect(items).toHaveLength(1);
      expect(groupTitles()).toEqual(["Genesis 1:3"]);
      expect(
        items[0]?.querySelector(".sb-annotation-item-preview")?.textContent
      ).toBe("Great verse");
    });

    it("names the translation each note was written in, and nothing for a note that doesn't say", () => {
      const tab = createMockTab({ chapterData: genesis1 });
      renderFull(
        tab,
        createMockState({
          tab,
          annotationsForChapter: [
            createAnnotation({
              id: "a1",
              verseNumber: 3,
              translationId: "arb_vdv",
              data: { type: "comment", html: "<p>In Arabic</p>" },
            } as Partial<Annotation>),
            createAnnotation({
              id: "a2",
              verseNumber: 3,
              data: { type: "comment", html: "<p>Older note</p>" },
            } as Partial<Annotation>),
          ],
        })
      );

      const items = [...container.querySelectorAll(".sb-annotation-item")];
      expect(
        items.map(
          (item) =>
            item.querySelector(".sb-annotation-comment-translation")
              ?.textContent ?? null
        )
      ).toEqual(["| VDV", null]);
    });

    it("clicking a verse-reference link inside a note's preview navigates to that reference, without also navigating to the note's own verse", async () => {
      const selectTranslationAndChapter = vi.fn().mockResolvedValue(undefined);
      const openVerseReference = vi.fn().mockResolvedValue(undefined);
      const tab = createMockTab({
        chapterData: genesis1,
        selectTranslationAndChapter,
      });
      renderFull(
        tab,
        createMockState({
          tab,
          openVerseReference,
          annotationsForChapter: [
            createAnnotation({
              id: "a1",
              verseNumber: 3,
              data: {
                type: "comment",
                html: '<p>See <a class="sb-verse-reference-link" href="/read?book=JHN&chapter=3">John 3:16</a></p>',
              },
            } as Partial<Annotation>),
          ],
        })
      );

      const link = container.querySelector(
        ".sb-annotation-item-preview a.sb-verse-reference-link"
      ) as HTMLAnchorElement;
      expect(link).not.toBeNull();

      await act(async () => {
        link.dispatchEvent(
          new MouseEvent("click", { bubbles: true, cancelable: true })
        );
        await Promise.resolve();
      });

      expect(openVerseReference).toHaveBeenCalledWith(
        expect.objectContaining({ book: "JHN", chapter: 3, verse: 16 })
      );
      // The row's own navigate-on-click (to GEN 1:3) must not also fire.
      expect(selectTranslationAndChapter).not.toHaveBeenCalled();
    });

    it("clicking a note navigates to its verse and emphasizes it, without opening it for editing", async () => {
      const selectTranslationAndChapter = vi.fn().mockResolvedValue(undefined);
      const decorateVerses = vi.fn(() => "decoration-1");
      const tab = createMockTab({
        translationId: "BSB",
        chapterData: genesis1,
        selectTranslationAndChapter,
        decorateVerses,
      });
      const state = createMockState({
        tab,
        annotationsForChapter: [
          createAnnotation({
            id: "a1",
            verseNumber: 3,
            endVerseNumber: 5,
          } as Partial<Annotation>),
        ],
      });
      renderFull(tab, state);

      await act(async () => {
        container
          .querySelector(".sb-annotation-item-main")!
          .dispatchEvent(new MouseEvent("click", { bubbles: true }));
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(selectTranslationAndChapter).toHaveBeenCalledWith(
        "BSB",
        "GEN",
        1,
        { scrollToVerse: 3 }
      );
      expect(decorateVerses).toHaveBeenCalledWith(
        "GEN",
        1,
        [3, 4, 5],
        expect.objectContaining({
          className: "sb-verse-decoration-diminish",
          containerClassName: "sb-chapter-decoration-diminish",
          removeAfterMs: 3000,
        })
      );
      expect(state.annotations.editAnnotation).not.toHaveBeenCalled();
    });

    it("clicking a note with a gapped verse selection only emphasizes its actual verses", async () => {
      const decorateVerses = vi.fn(() => "decoration-1");
      const tab = createMockTab({ chapterData: genesis1, decorateVerses });
      renderFull(
        tab,
        createMockState({
          tab,
          annotationsForChapter: [
            createAnnotation({
              id: "a1",
              verseNumber: 3,
              endVerseNumber: 7,
              verseNumbers: [3, 4, 5, 7],
            } as Partial<Annotation>),
          ],
        })
      );

      await act(async () => {
        container
          .querySelector(".sb-annotation-item-main")!
          .dispatchEvent(new MouseEvent("click", { bubbles: true }));
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(decorateVerses).toHaveBeenCalledWith(
        "GEN",
        1,
        [3, 4, 5, 7],
        expect.objectContaining({
          className: "sb-verse-decoration-diminish",
          containerClassName: "sb-chapter-decoration-diminish",
          removeAfterMs: 3000,
        })
      );
    });

    it("clicking a note with no verse targeting doesn't navigate or emphasize anything", async () => {
      const selectTranslationAndChapter = vi.fn().mockResolvedValue(undefined);
      const decorateVerses = vi.fn(() => "decoration-1");
      const tab = createMockTab({
        chapterData: genesis1,
        selectTranslationAndChapter,
        decorateVerses,
      });
      renderFull(
        tab,
        createMockState({
          tab,
          annotationsForChapter: [
            createAnnotation({
              id: "a1",
              verseNumber: null,
            } as Partial<Annotation>),
          ],
        })
      );

      await act(async () => {
        container
          .querySelector(".sb-annotation-item")!
          .dispatchEvent(new MouseEvent("click", { bubbles: true }));
        await Promise.resolve();
      });

      expect(selectTranslationAndChapter).not.toHaveBeenCalled();
      expect(decorateVerses).not.toHaveBeenCalled();
    });

    it("labels notes by book/chapter, verse range, and gapped selection", () => {
      const tab = createMockTab({ chapterData: genesis1 });
      renderFull(
        tab,
        createMockState({
          tab,
          annotationsForChapter: [
            createAnnotation({
              id: "whole",
              verseNumber: null,
            } as Partial<Annotation>),
            createAnnotation({
              id: "range",
              verseNumber: 3,
              endVerseNumber: 5,
            } as Partial<Annotation>),
            createAnnotation({
              id: "gapped",
              verseNumber: 8,
              endVerseNumber: 12,
              verseNumbers: [8, 9, 10, 12],
            } as Partial<Annotation>),
          ],
        })
      );

      expect(groupTitles()).toEqual([
        "Genesis 1",
        "Genesis 1:3-5",
        "Genesis 1:8-10,12",
      ]);
    });

    it("groups notes with the same verse range together and gives each distinct range its own group, ordered by verse", () => {
      const tab = createMockTab({ chapterData: genesis1 });
      renderFull(
        tab,
        createMockState({
          tab,
          annotationsForChapter: [
            createAnnotation({
              id: "verse-7",
              verseNumber: 7,
            } as Partial<Annotation>),
            createAnnotation({
              id: "verse-3-a",
              verseNumber: 3,
            } as Partial<Annotation>),
            createAnnotation({
              id: "chapter-note",
              verseNumber: null,
            } as Partial<Annotation>),
            createAnnotation({
              id: "verse-3-b",
              verseNumber: 3,
            } as Partial<Annotation>),
          ],
        })
      );

      expect(groupTitles()).toEqual([
        "Genesis 1",
        "Genesis 1:3",
        "Genesis 1:7",
      ]);
      const groups = container.querySelectorAll(".sb-annotation-group");
      expect(groups[1]?.querySelectorAll(".sb-annotation-item")).toHaveLength(
        2
      );
    });

    it("collapses and re-expands a group's notes when its header is clicked", () => {
      const tab = createMockTab();
      renderFull(
        tab,
        createMockState({
          tab,
          annotationsForChapter: [
            createAnnotation({
              id: "a1",
              verseNumber: 3,
            } as Partial<Annotation>),
          ],
        })
      );

      const header = container.querySelector(
        ".sb-annotation-group-header"
      ) as HTMLButtonElement;
      expect(header.getAttribute("aria-expanded")).toBe("true");
      expect(container.querySelectorAll(".sb-annotation-item")).toHaveLength(1);

      act(() => {
        header.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      expect(header.getAttribute("aria-expanded")).toBe("false");
      expect(container.querySelectorAll(".sb-annotation-item")).toHaveLength(0);

      act(() => {
        header.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      expect(header.getAttribute("aria-expanded")).toBe("true");
      expect(container.querySelectorAll(".sb-annotation-item")).toHaveLength(1);
    });

    it("scrolls to and briefly highlights the group targeted by discover.scrollToAnnotation, then clears it", () => {
      const tab = createMockTab({ chapterData: genesis1 });
      const state = createMockState({
        tab,
        annotationsForChapter: [
          createAnnotation({
            id: "verse-3",
            verseNumber: 3,
          } as Partial<Annotation>),
          createAnnotation({
            id: "verse-7",
            verseNumber: 7,
          } as Partial<Annotation>),
        ],
      });
      scrollTo.mockClear();
      const rafSpy = vi
        .spyOn(window, "requestAnimationFrame")
        .mockImplementation((callback) => {
          callback(0);
          return 0;
        });
      vi.useFakeTimers();

      try {
        renderFull(tab, state);

        act(() => {
          state.discover.scrollToAnnotation.value = {
            bookId: "GEN",
            chapterNumber: 1,
            verseNumber: 7,
          };
        });

        // Consumed once, immediately.
        expect(state.discover.scrollToAnnotation.value).toBeNull();
        expectListScrolledOnce();

        const groups = container.querySelectorAll(".sb-annotation-group");
        expect(
          groups[0]?.classList.contains("sb-annotation-group--highlighted")
        ).toBe(false);
        expect(
          groups[1]?.classList.contains("sb-annotation-group--highlighted")
        ).toBe(true);

        act(() => {
          vi.advanceTimersByTime(2000);
        });

        expect(
          groups[1]?.classList.contains("sb-annotation-group--highlighted")
        ).toBe(false);
      } finally {
        vi.useRealTimers();
        rafSpy.mockRestore();
      }
    });

    describe("a target naming a note", () => {
      /** Runs `body` with animation frames run at once and timers faked. */
      function withImmediateFrames(body: () => void) {
        scrollTo.mockClear();
        // Timers faked first: faking them replaces requestAnimationFrame too,
        // which would otherwise undo the spy.
        vi.useFakeTimers();
        const rafSpy = vi
          .spyOn(window, "requestAnimationFrame")
          .mockImplementation((callback) => {
            callback(0);
            return 0;
          });
        try {
          body();
        } finally {
          rafSpy.mockRestore();
          vi.useRealTimers();
        }
      }

      const threads = () =>
        Array.from(container.querySelectorAll(".sb-annotation-thread"));
      const isFlashed = (el: Element | undefined) =>
        !!el?.classList.contains("sb-annotation-thread--highlighted");
      const groupFlashed = () =>
        Array.from(container.querySelectorAll(".sb-annotation-group")).some(
          (g) => g.classList.contains("sb-annotation-group--highlighted")
        );
      const scrolledTo = useNoteListLayout();

      it("scrolls to and flashes only that note's thread, not the rest of its group", () => {
        const tab = createMockTab({ chapterData: genesis1 });
        const state = createMockState({
          tab,
          annotationsForChapter: [
            createAnnotation({ id: "first", verseNumber: 3 }),
            createAnnotation({ id: "second", verseNumber: 3 }),
          ],
        });

        withImmediateFrames(() => {
          renderFull(tab, state);

          act(() => {
            state.discover.scrollToAnnotation.value = {
              bookId: "GEN",
              chapterNumber: 1,
              annotationId: "second",
            };
          });

          expect(state.discover.scrollToAnnotation.value).toBeNull();
          const [first, second] = threads();
          expect(isFlashed(first)).toBe(false);
          expect(isFlashed(second)).toBe(true);
          expect(groupFlashed()).toBe(false);
          expect(scrolledTo()).toBe(second);

          act(() => {
            vi.advanceTimersByTime(2000);
          });

          expect(isFlashed(second)).toBe(false);
        });
      });

      it("finds a note on the whole chapter, which has no verse", () => {
        const tab = createMockTab({ chapterData: genesis1 });
        const state = createMockState({
          tab,
          annotationsForChapter: [
            createAnnotation({ id: "verse-note", verseNumber: 3 }),
            createAnnotation({
              id: "chapter-note",
              verseNumber: null,
            } as unknown as Partial<Annotation>),
          ],
        });

        withImmediateFrames(() => {
          renderFull(tab, state);

          act(() => {
            state.discover.scrollToAnnotation.value = {
              bookId: "GEN",
              chapterNumber: 1,
              annotationId: "chapter-note",
            };
          });

          expect(state.discover.scrollToAnnotation.value).toBeNull();
          const flashed = threads().filter(isFlashed);
          expect(flashed).toHaveLength(1);
          expect(
            flashed[0]!
              .querySelector("[data-annotation-id]")
              ?.getAttribute("data-annotation-id")
          ).toBe("chapter-note");
          expect(scrolledTo()).toBe(flashed[0]);
        });
      });

      it("flashes the thread of the note a reply answers, unfolding a collapsed group", () => {
        const tab = createMockTab({ chapterData: genesis1 });
        const state = createMockState({
          tab,
          annotationsForChapter: [
            createAnnotation({ id: "other", verseNumber: 3 }),
            createAnnotation({ id: "parent", verseNumber: 3 }),
            createAnnotation({
              id: "reply",
              verseNumber: 3,
              data: {
                type: "comment",
                html: "<p>Agreed</p>",
                replyTo: "parent",
              },
            } as Partial<Annotation>),
          ],
        });

        withImmediateFrames(() => {
          renderFull(tab, state);
          const header = container.querySelector(
            ".sb-annotation-group-header"
          ) as HTMLButtonElement;
          act(() => {
            header.dispatchEvent(new MouseEvent("click", { bubbles: true }));
          });
          expect(threads()).toHaveLength(0);

          act(() => {
            state.discover.scrollToAnnotation.value = {
              bookId: "GEN",
              chapterNumber: 1,
              annotationId: "reply",
            };
          });

          expect(header.getAttribute("aria-expanded")).toBe("true");
          const [other, parent] = threads();
          expect(isFlashed(other)).toBe(false);
          expect(isFlashed(parent)).toBe(true);
          expect(
            parent!
              .querySelector("[data-annotation-id]")
              ?.getAttribute("data-annotation-id")
          ).toBe("parent");
          expect(groupFlashed()).toBe(false);
        });
      });

      describe("a reply", () => {
        const threadWithReply = () => [
          createAnnotation({ id: "parent", verseNumber: 3 }),
          createAnnotation({
            id: "reply",
            verseNumber: 3,
            data: {
              type: "comment",
              html: "<p>Agreed</p>",
              replyTo: "parent",
            },
          } as Partial<Annotation>),
        ];
        const replyTarget = {
          bookId: "GEN",
          chapterNumber: 1,
          annotationId: "reply",
        };

        it("is scrolled to itself in an unfolded thread, so it shows even when the thread is taller than the panel", () => {
          const tab = createMockTab({ chapterData: genesis1 });
          const state = createMockState({
            tab,
            annotationsForChapter: threadWithReply(),
          });
          state.annotations.setThreadOpen("parent", true);

          withImmediateFrames(() => {
            renderFull(tab, state);
            act(() => {
              state.discover.scrollToAnnotation.value = replyTarget;
            });

            const [thread] = threads();
            expect(isFlashed(thread)).toBe(true);
            expect(scrolledTo()).toBe(
              thread!.querySelector('[data-annotation-id="reply"]')
            );
          });
        });

        it("scrolls to its thread when the thread is folded and the reply isn't drawn", () => {
          const tab = createMockTab({ chapterData: genesis1 });
          const state = createMockState({
            tab,
            annotationsForChapter: threadWithReply(),
          });

          withImmediateFrames(() => {
            renderFull(tab, state);
            act(() => {
              state.discover.scrollToAnnotation.value = replyTarget;
            });

            const [thread] = threads();
            expect(isFlashed(thread)).toBe(true);
            expect(scrolledTo()).toBe(thread);
          });
        });
      });
    });

    it("switches from another filter to Notes and highlights the note targeted by discover.scrollToAnnotation", () => {
      const tab = createMockTab({
        chapterData: genesis1,
        discoveredCrossReferences: RESULTS_FIXTURE,
      });
      const state = createMockState({
        tab,
        annotationsForChapter: [
          createAnnotation({
            id: "verse-3",
            verseNumber: 3,
          } as Partial<Annotation>),
          createAnnotation({
            id: "verse-7",
            verseNumber: 7,
          } as Partial<Annotation>),
        ],
      });
      scrollTo.mockClear();
      const rafSpy = vi
        .spyOn(window, "requestAnimationFrame")
        .mockImplementation((callback) => {
          callback(0);
          return 0;
        });

      try {
        renderFull(tab, state);

        const getChip = (label: string) =>
          Array.from(container.querySelectorAll(".sb-filter-pill")).find(
            (el) => el.textContent === label
          ) as HTMLButtonElement;

        act(() => {
          getChip("Cross Refs").dispatchEvent(
            new MouseEvent("click", { bubbles: true })
          );
        });
        expect(container.querySelector(".sb-annotation-group")).toBeNull();

        act(() => {
          state.discover.scrollToAnnotation.value = {
            bookId: "GEN",
            chapterNumber: 1,
            verseNumber: 7,
          };
        });

        expect(getChip("Notes").getAttribute("aria-selected")).toBe("true");
        expect(container.textContent).not.toContain("Exodus 5:3");
        expect(state.discover.scrollToAnnotation.value).toBeNull();
        expectListScrolledOnce();

        const groups = container.querySelectorAll(".sb-annotation-group");
        expect(
          groups[0]?.classList.contains("sb-annotation-group--highlighted")
        ).toBe(false);
        expect(
          groups[1]?.classList.contains("sb-annotation-group--highlighted")
        ).toBe(true);
      } finally {
        rafSpy.mockRestore();
      }
    });

    it("switches to Notes only in the panel whose tab shows the targeted chapter", () => {
      const genesisTab = createMockTab({
        discoveredCrossReferences: RESULTS_FIXTURE,
      });
      const exodusTab = createMockTab({
        discoveredCrossReferences: RESULTS_FIXTURE,
      });
      exodusTab.readingState.bookId.value = "EXO";
      const state = createMockState({
        tab: genesisTab,
        annotationsForChapter: [
          createAnnotation({
            id: "verse-7",
            verseNumber: 7,
          } as Partial<Annotation>),
        ],
      });
      const exodusContainer = document.createElement("div");
      document.body.appendChild(exodusContainer);

      try {
        act(() => {
          render(
            <DiscoverContentPanel
              variant="compact"
              tab={genesisTab}
              state={state}
            />,
            container
          );
          render(
            <DiscoverContentPanel
              variant="compact"
              tab={exodusTab}
              state={state}
            />,
            exodusContainer
          );
        });

        const getChip = (root: HTMLElement, label: string) =>
          Array.from(root.querySelectorAll(".sb-filter-pill")).find(
            (el) => el.textContent === label
          ) as HTMLButtonElement;

        act(() => {
          getChip(container, "Cross Refs").dispatchEvent(
            new MouseEvent("click", { bubbles: true })
          );
          getChip(exodusContainer, "Cross Refs").dispatchEvent(
            new MouseEvent("click", { bubbles: true })
          );
        });

        act(() => {
          state.discover.scrollToAnnotation.value = {
            bookId: "GEN",
            chapterNumber: 1,
            verseNumber: 7,
          };
        });

        expect(getChip(container, "Notes").getAttribute("aria-selected")).toBe(
          "true"
        );
        expect(
          getChip(exodusContainer, "Cross Refs").getAttribute("aria-selected")
        ).toBe("true");
      } finally {
        render(null, exodusContainer);
        exodusContainer.remove();
      }
    });

    describe("a target raised from another screen", () => {
      const verse7 = createAnnotation({
        id: "verse-7",
        verseNumber: 7,
      } as Partial<Annotation>);
      const target = (tabId?: string) => ({
        bookId: "GEN",
        chapterNumber: 1,
        verseNumber: 7,
        tabId,
      });

      /** Frames queue up as in a browser, so a cleanup can cancel one before it runs. */
      function queueFrames() {
        const frames = new Map<number, FrameRequestCallback>();
        let next = 0;
        const raf = vi
          .spyOn(window, "requestAnimationFrame")
          .mockImplementation((callback) => {
            frames.set(++next, callback);
            return next;
          });
        const caf = vi
          .spyOn(window, "cancelAnimationFrame")
          .mockImplementation((id) => {
            frames.delete(id);
          });
        return {
          flush: () => {
            const pending = [...frames.values()];
            frames.clear();
            act(() => pending.forEach((callback) => callback(0)));
          },
          restore: () => {
            raf.mockRestore();
            caf.mockRestore();
          },
        };
      }

      /** Watches the list, the element scrolling it and the page. */
      function watchScrolls() {
        scrollTo.mockClear();
        const ownScrollBy = Object.getOwnPropertyDescriptor(
          HTMLElement.prototype,
          "scrollBy"
        );
        const elementScrollBy = vi.fn();
        Object.defineProperty(HTMLElement.prototype, "scrollBy", {
          configurable: true,
          writable: true,
          value: elementScrollBy,
        });
        const pageScrollBy = vi
          .spyOn(window, "scrollBy")
          .mockImplementation(() => {});
        return {
          expectNoScroll: () => {
            expect(scrollTo).not.toHaveBeenCalled();
            expect(elementScrollBy).not.toHaveBeenCalled();
            expect(pageScrollBy).not.toHaveBeenCalled();
          },
          restore: () => {
            pageScrollBy.mockRestore();
            if (ownScrollBy) {
              Object.defineProperty(
                HTMLElement.prototype,
                "scrollBy",
                ownScrollBy
              );
            } else {
              Reflect.deleteProperty(HTMLElement.prototype, "scrollBy");
            }
          },
        };
      }

      const group = () =>
        container.querySelector<HTMLElement>(".sb-annotation-group");
      const isHighlighted = () =>
        !!group()?.classList.contains("sb-annotation-group--highlighted");

      it("is handled by the panel once it shows the new tab, not by the tab it showed before on the same chapter", () => {
        const previousTab = createMockTab({ chapterData: genesis1 });
        const newTab = {
          ...createMockTab({ chapterData: genesis1 }),
          id: "tab-2",
        };
        const state = createMockState({
          tab: newTab,
          annotationsForChapter: [verse7],
        });
        vi.useFakeTimers();
        const frames = queueFrames();
        scrollTo.mockClear();

        try {
          renderFull(previousTab, state);

          // As in the app: the new tab is selected and the target raised in
          // one go, before the panel has re-rendered with the new tab.
          act(() => {
            state.discover.scrollToAnnotation.value = target(newTab.id);
            render(
              <DiscoverContentPanel
                variant="full"
                onClose={vi.fn()}
                tab={newTab}
                state={state}
              />,
              container
            );
          });
          frames.flush();

          expect(state.discover.scrollToAnnotation.value).toBeNull();
          expect(group()?.id).toContain("tab-2");
          expectListScrolledOnce();
          expect(isHighlighted()).toBe(true);

          act(() => {
            vi.advanceTimersByTime(2000);
          });
          expect(isHighlighted()).toBe(false);
        } finally {
          frames.restore();
          vi.useRealTimers();
        }
      });

      it("doesn't leave a highlight stuck on when the panel switches tabs mid-flash", () => {
        const firstTab = createMockTab({ chapterData: genesis1 });
        const secondTab = {
          ...createMockTab({ chapterData: genesis1 }),
          id: "tab-2",
        };
        const state = createMockState({
          tab: firstTab,
          annotationsForChapter: [verse7],
        });
        vi.useFakeTimers();
        const frames = queueFrames();

        try {
          renderFull(firstTab, state);
          act(() => {
            state.discover.scrollToAnnotation.value = target();
          });
          expect(isHighlighted()).toBe(true);

          renderFull(secondTab, state);
          act(() => {
            vi.advanceTimersByTime(2000);
          });

          expect(isHighlighted()).toBe(false);
        } finally {
          frames.restore();
          vi.useRealTimers();
        }
      });

      it("waits for the chapter's notes to load instead of being dropped", () => {
        const tab = createMockTab({ chapterData: genesis1 });
        const state = createMockState({ tab });
        const notes = signal<Annotation[]>([]);
        Object.assign(state.annotations, {
          getAnnotationsForChapter: vi.fn(() => notes),
          visibleAnnotationsForChapter: vi.fn(() => notes.value),
        });
        const frames = queueFrames();

        try {
          renderFull(tab, state);
          act(() => {
            state.discover.scrollToAnnotation.value = target(tab.id);
          });
          expect(state.discover.scrollToAnnotation.value).not.toBeNull();

          act(() => {
            notes.value = [verse7];
          });
          frames.flush();

          expect(state.discover.scrollToAnnotation.value).toBeNull();
          expect(isHighlighted()).toBe(true);
        } finally {
          frames.restore();
        }
      });

      describe("while the reader is still placing the chapter", () => {
        const genesis1WithVerses: MockChapter = {
          ...genesis1,
          chapter: {
            number: 1,
            content: [1, 2, 3, 4, 5, 6, 7].map((number) => ({
              type: "verse",
              number,
              content: [`Verse ${number}.`],
            })),
          },
        };
        const noteTarget = (tabId: string) => ({
          bookId: "GEN",
          chapterNumber: 1,
          annotationId: "verse-7",
          tabId,
        });
        const chapterDataOf = (tab: ReaderTab) =>
          tab.readingState.chapterData as unknown as Signal<MockChapter | null>;
        const flashedThread = () =>
          container.querySelector(".sb-annotation-thread--highlighted");
        const scrolledTo = useNoteListLayout();

        it("scrolls to the note only after the chapter arrives and the reader has scrolled to the note's verse, so the note is what's left in view", () => {
          const tab = createMockTab();
          const state = createMockState({
            tab,
            annotationsForChapter: [verse7],
          });
          const frames = queueFrames();
          scrollTo.mockClear();

          try {
            renderFull(tab, state);
            act(() => {
              state.discover.scrollToAnnotation.value = noteTarget(tab.id);
            });
            frames.flush();

            expect(scrollTo).not.toHaveBeenCalled();

            // Published together, as BibleReadingManager does.
            act(() => {
              batch(() => {
                chapterDataOf(tab).value = genesis1WithVerses;
                tab.readingState.scrollToVerse.value = 7;
              });
            });
            frames.flush();

            expect(scrollTo).not.toHaveBeenCalled();
            expect(flashedThread()).toBeNull();

            // What TabsLayout does once the verse is in view.
            act(() => {
              tab.readingState.scrollToVerse.value = null;
            });
            frames.flush();

            expect(state.discover.scrollToAnnotation.value).toBeNull();
            expectListScrolledOnce();
            expect(flashedThread()).not.toBeNull();
            expect(scrolledTo()).toBe(flashedThread());
          } finally {
            frames.restore();
          }
        });

        it("doesn't wait for a verse the chapter doesn't have, which the reader never scrolls to", () => {
          const tab = createMockTab({ chapterData: genesis1WithVerses });
          tab.readingState.scrollToVerse.value = 40;
          const state = createMockState({
            tab,
            annotationsForChapter: [verse7],
          });
          const frames = queueFrames();
          scrollTo.mockClear();

          try {
            renderFull(tab, state);
            act(() => {
              state.discover.scrollToAnnotation.value = noteTarget(tab.id);
            });
            frames.flush();

            expect(state.discover.scrollToAnnotation.value).toBeNull();
            expectListScrolledOnce();
            expect(flashedThread()).not.toBeNull();
          } finally {
            frames.restore();
          }
        });

        it("stops waiting for a verse jump the reader never finishes, and shows the note anyway", () => {
          const tab = createMockTab({ chapterData: genesis1WithVerses });
          tab.readingState.scrollToVerse.value = 7;
          const state = createMockState({
            tab,
            annotationsForChapter: [verse7],
          });
          vi.useFakeTimers();
          const frames = queueFrames();
          scrollTo.mockClear();

          try {
            renderFull(tab, state);
            act(() => {
              state.discover.scrollToAnnotation.value = noteTarget(tab.id);
            });
            frames.flush();

            act(() => {
              vi.advanceTimersByTime(999);
            });
            frames.flush();
            expect(scrollTo).not.toHaveBeenCalled();

            act(() => {
              vi.advanceTimersByTime(1);
            });
            frames.flush();

            expect(state.discover.scrollToAnnotation.value).toBeNull();
            expectListScrolledOnce();
            expect(flashedThread()).not.toBeNull();
            expect(scrolledTo()).toBe(flashedThread());
          } finally {
            frames.restore();
            vi.useRealTimers();
          }
        });

        it("doesn't wait for a chapter that failed to load", () => {
          const tab = createMockTab();
          (tab.readingState.error as Signal<string | null>).value =
            "Chapter not found";
          const state = createMockState({
            tab,
            annotationsForChapter: [verse7],
          });
          const frames = queueFrames();
          scrollTo.mockClear();

          try {
            renderFull(tab, state);
            act(() => {
              state.discover.scrollToAnnotation.value = noteTarget(tab.id);
            });
            frames.flush();

            expect(state.discover.scrollToAnnotation.value).toBeNull();
            expectListScrolledOnce();
            expect(flashedThread()).not.toBeNull();
          } finally {
            frames.restore();
          }
        });
      });

      /** A tab whose chapter has no notes yet, and a way to add some later. */
      function setUpEmptyChapter(options: { friendsLoaded: boolean }) {
        const tab = createMockTab({ chapterData: genesis1 });
        const state = createMockState({ tab, userId: "me" });
        const notes = signal<Annotation[]>([]);
        Object.assign(state.annotations, {
          getAnnotationsForChapter: vi.fn(() => notes),
          visibleAnnotationsForChapter: vi.fn(() => notes.value),
          loadVisibleAnnotationsForChapter: vi.fn(() =>
            Promise.resolve(notes.peek())
          ),
        });
        const friendsLoaded = signal(options.friendsLoaded);
        const friendsLoading = signal(!options.friendsLoaded);
        Object.assign(state.friends, {
          hasLoaded: friendsLoaded,
          isLoading: friendsLoading,
        });
        return { tab, state, notes, friendsLoaded, friendsLoading };
      }

      const settle = () =>
        act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });

      it("is dropped once the chapter's notes have loaded without it, so a note added later doesn't flash", async () => {
        const { tab, state, notes } = setUpEmptyChapter({
          friendsLoaded: true,
        });
        const frames = queueFrames();
        const scrolls = watchScrolls();

        try {
          renderFull(tab, state);
          act(() => {
            state.discover.scrollToAnnotation.value = target(tab.id);
          });
          await settle();

          expect(state.discover.scrollToAnnotation.value).toBeNull();

          act(() => {
            notes.value = [verse7];
          });
          frames.flush();

          expect(isHighlighted()).toBe(false);
          scrolls.expectNoScroll();
        } finally {
          frames.restore();
          scrolls.restore();
        }
      });

      it("keeps waiting while the friends list is still loading, since the note may be a friend's", async () => {
        const { tab, state, notes, friendsLoaded } = setUpEmptyChapter({
          friendsLoaded: false,
        });
        const frames = queueFrames();

        try {
          renderFull(tab, state);
          act(() => {
            state.discover.scrollToAnnotation.value = target(tab.id);
          });
          await settle();

          expect(state.discover.scrollToAnnotation.value).not.toBeNull();

          act(() => {
            notes.value = [verse7];
            friendsLoaded.value = true;
          });
          frames.flush();

          expect(state.discover.scrollToAnnotation.value).toBeNull();
          expect(isHighlighted()).toBe(true);
        } finally {
          frames.restore();
        }
      });

      it("is dropped once the friends list couldn't be read, so a note added later doesn't flash", async () => {
        const { tab, state, notes, friendsLoading } = setUpEmptyChapter({
          friendsLoaded: false,
        });
        const frames = queueFrames();
        const scrolls = watchScrolls();

        try {
          renderFull(tab, state);
          act(() => {
            state.discover.scrollToAnnotation.value = target(tab.id);
          });
          await settle();
          expect(state.discover.scrollToAnnotation.value).not.toBeNull();

          act(() => {
            friendsLoading.value = false;
          });
          await settle();

          expect(state.discover.scrollToAnnotation.value).toBeNull();

          act(() => {
            notes.value = [verse7];
          });
          frames.flush();

          expect(isHighlighted()).toBe(false);
          scrolls.expectNoScroll();
        } finally {
          frames.restore();
          scrolls.restore();
        }
      });

      it("unfolds the targeted group if it was folded", () => {
        const tab = createMockTab({ chapterData: genesis1 });
        const state = createMockState({ tab, annotationsForChapter: [verse7] });
        const frames = queueFrames();

        try {
          renderFull(tab, state);
          const header = container.querySelector<HTMLButtonElement>(
            ".sb-annotation-group-header"
          )!;
          act(() => {
            header.dispatchEvent(new MouseEvent("click", { bubbles: true }));
          });
          expect(header.getAttribute("aria-expanded")).toBe("false");

          act(() => {
            state.discover.scrollToAnnotation.value = target(tab.id);
          });

          expect(header.getAttribute("aria-expanded")).toBe("true");
          expect(
            container.querySelectorAll(".sb-annotation-item")
          ).toHaveLength(1);
        } finally {
          frames.restore();
        }
      });
    });

    it("shows a note's author name resolved from their profile and a formatted updated time", async () => {
      const getUserProfile = vi
        .fn()
        .mockResolvedValue({ name: "Jordan Rivera" });
      const tab = createMockTab();
      renderFull(
        tab,
        createMockState({
          tab,
          getUserProfile,
          annotationsForChapter: [
            createAnnotation({
              id: "a1",
              verseNumber: 3,
              data: {
                type: "comment",
                html: "<p>Hi</p>",
                userId: "user-42",
                userName: "Loading Placeholder",
                updatedAtMs: Date.UTC(2026, 0, 5, 10, 30),
              },
            } as Partial<Annotation>),
          ],
        })
      );

      expect(getUserProfile).toHaveBeenCalledWith("user-42");
      await vi.waitFor(() => {
        expect(
          container.querySelector(".sb-annotation-comment-author-name")
            ?.textContent
        ).toBe("Jordan Rivera");
      });
      const expectedUpdated = new Intl.DateTimeFormat("en", {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(new Date(Date.UTC(2026, 0, 5, 10, 30)));
      expect(
        container.querySelector(".sb-annotation-comment-updated")?.textContent
      ).toBe(`| ${expectedUpdated}`);
    });

    it("shows a note's author avatar from their profile picture, before the name", async () => {
      const getUserProfile = vi.fn().mockResolvedValue({
        name: "Jordan Rivera",
        pictureUrl: "https://example.com/jordan.png",
      });
      const tab = createMockTab();
      renderFull(
        tab,
        createMockState({
          tab,
          getUserProfile,
          annotationsForChapter: [
            createAnnotation({
              id: "a1",
              verseNumber: 3,
              data: { type: "comment", html: "<p>Hi</p>", userId: "user-99" },
            } as Partial<Annotation>),
          ],
        })
      );

      await vi.waitFor(() => {
        expect(
          container
            .querySelector(".sb-tab-user-icon-has-image img")
            ?.getAttribute("src")
        ).toBe("https://example.com/jordan.png");
      });

      const author = container.querySelector(".sb-annotation-comment-author")!;
      const children = Array.from(author.children);
      const avatarIndex = children.findIndex((el) =>
        el.classList.contains("sb-tab-user-icon")
      );
      const nameIndex = children.findIndex((el) =>
        el.classList.contains("sb-annotation-comment-author-name")
      );
      expect(avatarIndex).toBeGreaterThanOrEqual(0);
      expect(avatarIndex).toBeLessThan(nameIndex);
    });

    it("shows a generic account icon on your own notes when nobody else has annotated", () => {
      const tab = createMockTab();
      renderFull(
        tab,
        createMockState({
          tab,
          userId: "user-self",
          annotationsForChapter: [
            createAnnotation({
              id: "a1",
              verseNumber: 3,
              data: { type: "comment", html: "<p>Hi</p>", userId: "user-self" },
            } as Partial<Annotation>),
          ],
        })
      );

      expect(
        container.querySelector(".sb-tab-user-icon-generic")?.textContent
      ).toContain("account_circle");
      expect(container.querySelector(".sb-tab-user-icon-animal")).toBeNull();
    });

    it("shows your profile picture on your own notes even when nobody else has annotated", async () => {
      const getUserProfile = vi.fn().mockResolvedValue({
        name: "Ada",
        pictureUrl: "https://example.com/ada.png",
      });
      const tab = createMockTab();
      renderFull(
        tab,
        createMockState({
          tab,
          userId: "user-self-with-picture",
          getUserProfile,
          annotationsForChapter: [
            createAnnotation({
              id: "a1",
              verseNumber: 3,
              data: {
                type: "comment",
                html: "<p>Hi</p>",
                userId: "user-self-with-picture",
              },
            } as Partial<Annotation>),
          ],
        })
      );

      await vi.waitFor(() => {
        expect(
          container
            .querySelector(".sb-tab-user-icon-has-image img")
            ?.getAttribute("src")
        ).toBe("https://example.com/ada.png");
      });
      expect(container.querySelector(".sb-tab-user-icon-generic")).toBeNull();
      expect(container.querySelector(".sb-tab-user-icon-animal")).toBeNull();
    });

    it("shows the animal fallback on your own notes when other people have also annotated", () => {
      const tab = createMockTab();
      renderFull(
        tab,
        createMockState({
          tab,
          userId: "user-self",
          annotationsForChapter: [
            createAnnotation({
              id: "a1",
              verseNumber: 3,
              data: {
                type: "comment",
                html: "<p>Mine</p>",
                userId: "user-self",
              },
            } as Partial<Annotation>),
            createAnnotation({
              id: "a2",
              verseNumber: 4,
              data: {
                type: "comment",
                html: "<p>Theirs</p>",
                userId: "user-other",
              },
            } as Partial<Annotation>),
          ],
        })
      );

      expect(
        container.querySelectorAll(".sb-tab-user-icon-animal")
      ).toHaveLength(2);
      expect(container.querySelector(".sb-tab-user-icon-generic")).toBeNull();
    });

    it("shows a fallback avatar derived from the user id when another author has no profile picture", () => {
      const tab = createMockTab();
      renderFull(
        tab,
        createMockState({
          tab,
          annotationsForChapter: [
            createAnnotation({
              id: "a1",
              verseNumber: 3,
              data: {
                type: "comment",
                html: "<p>Hi</p>",
                userId: "user-no-picture",
                userName: "No Picture",
              },
            } as Partial<Annotation>),
          ],
        })
      );

      expect(
        container.querySelector(".sb-tab-user-icon-animal")
      ).not.toBeNull();
      expect(container.querySelector(".sb-tab-user-icon-has-image")).toBeNull();
    });

    describe("a Custom Branding's notes", () => {
      const grace: AnnotationBranding = {
        recordName: "seedbible-content-grace",
        name: "Grace Church",
      };
      const brandNote = createAnnotation({
        id: "brand-1",
        data: {
          type: "comment",
          html: "<p>From the pulpit</p>",
          userId: "pastor",
        },
      } as Partial<Annotation>);

      const sectionTitles = () =>
        Array.from(container.querySelectorAll(".sb-discover-section h3")).map(
          (el) => el.textContent
        );
      const brandingSection = () =>
        Array.from(container.querySelectorAll(".sb-discover-section")).find(
          (el) => el.textContent?.includes("Notes from Grace Church")
        ) ?? null;

      it("shows them in a section of their own, as written by the branding, with no Reply", () => {
        const mine = createAnnotation({
          id: "mine",
          data: { type: "comment", html: "<p>My note</p>", userId: "user-1" },
        } as Partial<Annotation>);
        const tab = createMockTab();
        renderFull(
          tab,
          createMockState({
            tab,
            userId: "user-1",
            annotationsForChapter: [mine],
            activeBranding: grace,
            brandingAnnotationsForChapter: [brandNote],
          })
        );

        const section = brandingSection();
        expect(section).not.toBeNull();
        expect(section!.textContent).toContain("From the pulpit");
        expect(section!.textContent).not.toContain("My note");
        expect(
          section!.querySelector(".sb-annotation-comment-author-name")
            ?.textContent
        ).toBe("Grace Church");
        expect(section!.querySelector(".sb-annotation-item-reply")).toBeNull();
        // The user's own notes are still in theirs, and can be replied to.
        const own = Array.from(
          container.querySelectorAll(".sb-discover-section")
        ).find((el) => el.textContent?.includes("My note"))!;
        expect(own).not.toBe(section);
        expect(own.querySelector(".sb-annotation-item-reply")).not.toBeNull();
      });

      it("shows them when the user has no notes of their own", () => {
        const tab = createMockTab();
        renderFull(
          tab,
          createMockState({
            tab,
            activeBranding: grace,
            brandingAnnotationsForChapter: [brandNote],
          })
        );

        expect(brandingSection()).not.toBeNull();
        expect(container.textContent).not.toContain(
          "You don't have any notes for this chapter."
        );
      });

      it("puts them under the Notes chip", () => {
        const tab = createMockTab({
          discoveredContent: [
            { providerId: "p1", results: [{ title: "A related article" }] },
          ],
        });
        const state = createMockState({
          tab,
          activeBranding: grace,
          brandingAnnotationsForChapter: [brandNote],
        });
        renderFull(tab, state);

        const notesChip = Array.from(
          container.querySelectorAll<HTMLButtonElement>(".sb-filter-pill")
        ).find((el) => el.textContent === "Notes")!;
        act(() => {
          notesChip.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        });

        expect(brandingSection()!.textContent).toContain("From the pulpit");
      });

      it("shows no section when the branding has no notes here", () => {
        const tab = createMockTab();
        renderFull(tab, createMockState({ tab, activeBranding: grace }));

        expect(brandingSection()).toBeNull();
        expect(sectionTitles()).not.toContain("Notes from Grace Church");
      });

      it("gives no menu to a reader who isn't on its team", () => {
        const tab = createMockTab();
        renderFull(
          tab,
          createMockState({
            tab,
            userId: "user-1",
            activeBranding: grace,
            brandingAnnotationsForChapter: [brandNote],
          })
        );

        expect(container.querySelector(".sb-annotation-item-menu")).toBeNull();
      });

      it("lets its team edit a note in the branding's record", () => {
        const tab = createMockTab();
        const state = createMockState({
          tab,
          userId: "user-1",
          activeBranding: grace,
          brandingAnnotationsForChapter: [brandNote],
          editableBrandingRecords: [grace.recordName],
        });
        renderFull(tab, state);

        const editItem = openNoteMenu().find((el) =>
          el.textContent?.includes("Edit")
        )!;
        act(() => {
          editItem.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        });

        expect(state.annotations.editAnnotation).toHaveBeenCalledWith(
          brandNote,
          { recordName: grace.recordName }
        );
      });

      it("lets its team delete a note from the branding's record, once confirmed", async () => {
        const modals = createModalManager();
        const tab = createMockTab();
        const state = createMockState({
          tab,
          userId: "user-1",
          modals,
          activeBranding: grace,
          brandingAnnotationsForChapter: [brandNote],
          editableBrandingRecords: [grace.recordName],
        });
        renderFull(tab, state);

        const deleteItem = openNoteMenu().find((el) =>
          el.textContent?.includes("Delete")
        )!;
        act(() => {
          deleteItem.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        });
        const modal = modals.modals.value.find(
          (m) => m.id === "delete-annotation-confirm-brand-1"
        )!;
        const modalContainer = document.createElement("div");
        document.body.appendChild(modalContainer);
        act(() => {
          render(
            modal.content({
              t: (key, options) => (options?.defaultValue as string) ?? key,
            }),
            modalContainer
          );
        });
        await act(async () => {
          modalContainer
            .querySelector(".sb-session-settings-end")!
            .dispatchEvent(new MouseEvent("click", { bubbles: true }));
          await Promise.resolve();
          await Promise.resolve();
        });

        expect(
          state.annotations.deleteAnnotationAndRefresh
        ).toHaveBeenCalledWith(brandNote, { recordName: grace.recordName });

        render(null, modalContainer);
        modalContainer.remove();
      });

      it("shows them in the compact panel too", () => {
        const tab = createMockTab();
        act(() => {
          render(
            <DiscoverContentPanel
              variant="compact"
              tab={tab}
              state={createMockState({
                tab,
                activeBranding: grace,
                brandingAnnotationsForChapter: [brandNote],
              })}
            />,
            container
          );
        });

        expect(brandingSection()!.textContent).toContain("From the pulpit");
      });
    });

    it("edits your note from its menu", () => {
      const annotation = createAnnotation({
        id: "a1",
        data: { type: "comment", html: "<p>Hello</p>", userId: "user-1" },
      } as Partial<Annotation>);
      const tab = createMockTab();
      const state = createMockState({
        tab,
        userId: "user-1",
        annotationsForChapter: [annotation],
      });
      renderFull(tab, state);

      const editItem = openNoteMenu().find((el) =>
        el.textContent?.includes("Edit")
      );
      expect(editItem).not.toBeUndefined();
      act(() => {
        editItem!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });

      expect(state.annotations.editAnnotation).toHaveBeenCalledWith(annotation);
    });

    describe("coming back from editing a note", () => {
      /** Chooses Edit, then swaps the list out and back as the editor does. */
      function editThenReturn(detail: number) {
        const annotation = createAnnotation({
          id: "a1",
          data: { type: "comment", html: "<p>Hello</p>", userId: "user-1" },
        } as Partial<Annotation>);
        const tab = createMockTab();
        const state = createMockState({
          tab,
          userId: "user-1",
          annotationsForChapter: [annotation],
        });
        renderFull(tab, state);
        const editItem = openNoteMenu().find((el) =>
          el.textContent?.includes("Edit")
        )!;
        act(() => {
          editItem.dispatchEvent(
            new MouseEvent("click", { bubbles: true, detail })
          );
        });
        act(() => {
          render(null, container);
        });
        (document.activeElement as HTMLElement | null)?.blur();
        renderFull(tab, state);
      }

      it("puts keyboard focus back on the note", () => {
        editThenReturn(0);
        expect(document.activeElement).toBe(
          container.querySelector(".sb-annotation-item-menu")
        );
      });

      describe("after cancelling a delete", () => {
        function deleteThenClose(
          detail: number,
          closeIt = true,
          whileClosing: () => void = () => {}
        ) {
          vi.spyOn(window, "requestAnimationFrame").mockImplementation(
            (callback: FrameRequestCallback) => {
              callback(0);
              return 1;
            }
          );
          const annotation = createAnnotation({
            id: "a1",
            data: { type: "comment", html: "<p>Hello</p>", userId: "user-1" },
          } as Partial<Annotation>);
          const modals = createModalManager();
          const tab = createMockTab();
          const state = createMockState({
            tab,
            userId: "user-1",
            modals,
            annotationsForChapter: [annotation],
          });
          renderFull(tab, state);
          const deleteItem = openNoteMenu().find((el) =>
            el.textContent?.includes("Delete")
          )!;
          act(() => {
            deleteItem.dispatchEvent(
              new MouseEvent("click", { bubbles: true, detail })
            );
          });
          // The window had focus; closing it leaves nothing focused.
          (document.activeElement as HTMLElement | null)?.blur();
          if (closeIt) {
            act(() => {
              // The window's focus handling, and a deletion, come as it closes.
              whileClosing();
              modals.closeModal("delete-annotation-confirm-a1");
            });
          }
        }

        it("puts keyboard focus back on the note", () => {
          deleteThenClose(0);
          expect(document.activeElement).toBe(
            container.querySelector(".sb-annotation-item-menu")
          );
        });

        it("takes focus from the popup around the list, which the window hands it to", () => {
          const popup = document.createElement("div");
          popup.tabIndex = -1;
          popup.appendChild(container);
          document.body.appendChild(popup);
          deleteThenClose(0, true, () => popup.focus());
          expect(document.activeElement).toBe(
            container.querySelector(".sb-annotation-item-menu")
          );
          popup.remove();
          document.body.appendChild(container);
        });

        it("leaves focus alone when it is on something else in the page", () => {
          const other = document.createElement("button");
          document.body.appendChild(other);
          deleteThenClose(0, true, () => other.focus());
          expect(document.activeElement).toBe(other);
          other.remove();
        });

        it("goes to the list's own Tab stop when the note was deleted", () => {
          deleteThenClose(0, true, () => {
            container.querySelector(".sb-annotation-item")?.remove();
          });
          const stop = container.querySelector<HTMLElement>(
            '.sb-discover-content-panel-scroll [tabindex="0"]'
          );
          expect(stop).not.toBeNull();
          expect(document.activeElement).toBe(stop);
        });

        it("stays near the deleted note instead of going back to the top of the list", () => {
          vi.spyOn(window, "requestAnimationFrame").mockImplementation(
            (callback: FrameRequestCallback) => {
              callback(0);
              return 1;
            }
          );
          const note = (id: string, verseNumber: number) =>
            createAnnotation({
              id,
              verseNumber,
              data: { type: "comment", html: `<p>${id}</p>`, userId: "user-1" },
            } as Partial<Annotation>);
          const modals = createModalManager();
          const tab = createMockTab();
          const state = createMockState({
            tab,
            userId: "user-1",
            modals,
            annotationsForChapter: [
              note("a1", 2),
              note("a2", 5),
              note("a3", 12),
            ],
          });
          renderFull(tab, state);
          const menus = container.querySelectorAll<HTMLElement>(
            ".sb-annotation-item-menu"
          );
          act(() => {
            menus[menus.length - 1]!.dispatchEvent(
              new MouseEvent("click", { bubbles: true })
            );
          });
          const deleteItem = Array.from(
            document.querySelectorAll<HTMLElement>('[role="menuitem"]')
          ).find((el) => el.textContent?.includes("Delete"))!;
          act(() => {
            deleteItem.dispatchEvent(
              new MouseEvent("click", { bubbles: true, detail: 0 })
            );
          });
          (document.activeElement as HTMLElement | null)?.blur();
          const groups = container.querySelectorAll<HTMLElement>(
            ".sb-annotation-group"
          );
          expect(groups).toHaveLength(3);
          act(() => {
            // The last note is deleted, and the window closes.
            groups[2]!.remove();
            modals.closeModal("delete-annotation-confirm-a3");
          });
          expect(document.activeElement).toBe(groups[1]);
        });

        it("uses the note in its own list when the chapter is open in two readers", () => {
          const decoy = document.createElement("div");
          decoy.className = "sb-discover-content-panel-scroll";
          decoy.innerHTML =
            '<div class="sb-annotation-item" data-annotation-id="a1" tabindex="-1"><button class="sb-annotation-item-menu">x</button></div>';
          document.body.prepend(decoy);
          deleteThenClose(0);
          expect(document.activeElement).toBe(
            container.querySelector(".sb-annotation-item-menu")
          );
          decoy.remove();
        });

        it("leaves focus alone after a mouse click", () => {
          deleteThenClose(1);
          expect(document.activeElement).toBe(document.body);
        });

        it("does nothing while the window is still open", () => {
          deleteThenClose(0, false);
          expect(document.activeElement).toBe(document.body);
        });
      });

      it("leaves focus alone after a mouse click", () => {
        editThenReturn(1);
        expect(document.activeElement).toBe(document.body);
      });
    });

    // Notes written while signed out are saved with no author, and keep none
    // once they move to the account on sign-in.
    it("keeps the menu on your own note that has no author", () => {
      const tab = createMockTab();
      renderFull(
        tab,
        createMockState({
          tab,
          userId: "user-1",
          annotationsForChapter: [
            createAnnotation({
              id: "a1",
              data: { type: "comment", html: "<p>Hello</p>", userId: null },
            } as Partial<Annotation>),
          ],
        })
      );

      const labels = openNoteMenu().map((el) => el.textContent);
      expect(labels).toEqual([
        expect.stringContaining("Edit"),
        expect.stringContaining("Delete"),
      ]);
    });

    it("shows no menu on a friend's note, even one naming you as its author", async () => {
      const tab = createMockTab();
      const mockState = createMockState({ tab });
      // The real managers, so the note arrives the way a friend's note does.
      const { login, friends, annotations } = await createRealFriendContent({
        friendIds: ["ada"],
        notes: {
          ada: [
            createAnnotation({
              id: "a1",
              data: { type: "comment", html: "<p>Hello</p>", userId: ME },
            } as Partial<Annotation>),
          ],
        },
        discover: mockState.discover,
      });
      renderFull(tab, {
        ...mockState,
        login,
        friends,
        annotations,
      } as unknown as SeedBibleState);

      await vi.waitFor(() =>
        expect(container.querySelector(".sb-annotation-item")).not.toBeNull()
      );
      expect(container.querySelector(".sb-annotation-item-menu")).toBeNull();
    });

    it("deleting a note from its menu asks first; confirming deletes it and closes the dialog", async () => {
      const annotation = createAnnotation({
        id: "a1",
        data: { type: "comment", html: "<p>Hello</p>", userId: "user-1" },
      } as Partial<Annotation>);
      const modals = createModalManager();
      const tab = createMockTab();
      const state = createMockState({
        tab,
        userId: "user-1",
        modals,
        annotationsForChapter: [annotation],
      });
      renderFull(tab, state);

      const deleteItem = openNoteMenu().find((el) =>
        el.textContent?.includes("Delete")
      )!;
      act(() => {
        deleteItem.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });

      const modal = modals.modals.value.find(
        (m) => m.id === "delete-annotation-confirm-a1"
      );
      expect(modal).not.toBeUndefined();

      const modalContainer = document.createElement("div");
      document.body.appendChild(modalContainer);
      act(() => {
        render(
          modal!.content({
            t: (key, options) => (options?.defaultValue as string) ?? key,
          }),
          modalContainer
        );
      });
      expect(modalContainer.textContent).toContain(
        "Delete the annotation on GEN 1? This can't be undone."
      );
      // Cancel, the first button, takes focus so the keyboard starts in the modal.
      expect(document.activeElement).toBe(
        modalContainer.querySelector(".sb-session-settings-cancel")
      );

      await act(async () => {
        modalContainer
          .querySelector(".sb-session-settings-end")!
          .dispatchEvent(new MouseEvent("click", { bubbles: true }));
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(state.annotations.deleteAnnotationAndRefresh).toHaveBeenCalledWith(
        annotation
      );
      expect(
        modals.modals.value.some((m) => m.id === "delete-annotation-confirm-a1")
      ).toBe(false);

      render(null, modalContainer);
      modalContainer.remove();
    });

    it("says so, but still closes the dialog, when deleting a note fails", async () => {
      const modals = createModalManager();
      const tab = createMockTab();
      const state = createMockState({
        tab,
        userId: "user-1",
        modals,
        deleteAnnotationImpl: () => Promise.reject(new Error("nope")),
        annotationsForChapter: [
          createAnnotation({
            id: "a1",
            data: { type: "comment", html: "<p>Hello</p>", userId: "user-1" },
          } as Partial<Annotation>),
        ],
      });
      renderFull(tab, state);

      const deleteItem = openNoteMenu().find((el) =>
        el.textContent?.includes("Delete")
      )!;
      act(() => {
        deleteItem.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });

      const modal = modals.modals.value.find(
        (m) => m.id === "delete-annotation-confirm-a1"
      )!;
      const modalContainer = document.createElement("div");
      document.body.appendChild(modalContainer);
      act(() => {
        render(modal.content({ t: (key) => key }), modalContainer);
      });

      await act(async () => {
        modalContainer
          .querySelector(".sb-session-settings-end")!
          .dispatchEvent(new MouseEvent("click", { bubbles: true }));
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(state.app.toast).toHaveBeenCalledWith(
        "Couldn't delete the annotation."
      );
      expect(
        modals.modals.value.some((m) => m.id === "delete-annotation-confirm-a1")
      ).toBe(false);

      render(null, modalContainer);
      modalContainer.remove();
    });

    describe("replies", () => {
      const note = createAnnotation({
        id: "note",
        verseNumber: 3,
        data: { type: "comment", html: "<p>The note</p>", createdAtMs: 1 },
      } as Partial<Annotation>);
      const reply = createAnnotation({
        id: "reply",
        verseNumber: 3,
        data: {
          type: "comment",
          html: "<p>The reply</p>",
          replyTo: "note",
          createdAtMs: 2,
        },
      } as Partial<Annotation>);

      const previews = () =>
        Array.from(
          container.querySelectorAll(".sb-annotation-item-preview")
        ).map((el) => el.textContent);

      describe("deleting a note that has them", () => {
        const myReply = createAnnotation({
          id: "my-reply",
          verseNumber: 3,
          data: {
            type: "comment",
            html: "<p>Mine</p>",
            replyTo: "note",
            userId: "user-1",
            createdAtMs: 3,
          },
        } as Partial<Annotation>);
        const friendReply = createAnnotation({
          id: "friend-reply",
          verseNumber: 3,
          data: {
            type: "comment",
            html: "<p>A friend's</p>",
            replyTo: "note",
            userId: "friend-1",
            createdAtMs: 2,
          },
        } as Partial<Annotation>);

        let modalContainer: HTMLDivElement;
        afterEach(() => {
          render(null, modalContainer);
          modalContainer.remove();
        });

        /**
         * Opens the delete confirmation of `note`, which is the user's own,
         * with replies from their record and from friend-1's.
         */
        function openDeleteDialog(
          ownReplies: Annotation[],
          friendReplies: Annotation[]
        ) {
          const modals = createModalManager();
          const tab = createMockTab({ chapterData: genesis1 });
          const state = createMockState({
            tab,
            userId: "user-1",
            modals,
          });
          Object.assign(state.annotations, {
            getAnnotationsForChapter: vi.fn(() =>
              signal([note, ...ownReplies])
            ),
            getUserAnnotationsForChapter: vi.fn(() => signal(friendReplies)),
          });
          Object.assign(state.friends, { friendIds: signal(["friend-1"]) });
          renderFull(tab, state);

          const deleteItem = openNoteMenu().find((el) =>
            el.textContent?.includes("Delete")
          )!;
          act(() => {
            deleteItem.dispatchEvent(
              new MouseEvent("click", { bubbles: true })
            );
          });
          const modal = modals.modals.value.find(
            (m) => m.id === "delete-annotation-confirm-note"
          )!;
          modalContainer = document.createElement("div");
          document.body.appendChild(modalContainer);
          act(() => {
            render(
              modal.content({
                t: (key, options) => (options?.defaultValue as string) ?? key,
              }),
              modalContainer
            );
          });
          return {
            state,
            confirm: () =>
              act(async () => {
                modalContainer
                  .querySelector(".sb-session-settings-end")!
                  .dispatchEvent(new MouseEvent("click", { bubbles: true }));
                await Promise.resolve();
                await Promise.resolve();
              }),
          };
        }

        it("says how many replies it has, and deletes only the note", async () => {
          const { state, confirm } = openDeleteDialog([myReply], [friendReply]);

          expect(modalContainer.textContent).toContain(
            "Its 2 replies will still be shown."
          );
          expect(
            modalContainer.querySelector("input[type=checkbox]")
          ).toBeNull();

          await confirm();

          expect(
            state.annotations.deleteAnnotationAndRefresh
          ).toHaveBeenCalledTimes(1);
          expect(
            state.annotations.deleteAnnotationAndRefresh
          ).toHaveBeenCalledWith(note);
        });
      });

      it("folds a note's replies under it until its replies button is pressed", () => {
        const selectTranslationAndChapter = vi
          .fn()
          .mockResolvedValue(undefined);
        const tab = createMockTab({
          chapterData: genesis1,
          selectTranslationAndChapter,
        });
        renderFull(
          tab,
          createMockState({ tab, annotationsForChapter: [note, reply] })
        );

        expect(groupTitles()).toEqual(["Genesis 1:3"]);
        expect(previews()).toEqual(["The note"]);
        const toggle = container.querySelector<HTMLButtonElement>(
          ".sb-annotation-item-replies"
        )!;
        expect(toggle.textContent).toContain("1 reply");
        expect(toggle.getAttribute("aria-expanded")).toBe("false");

        act(() => {
          toggle.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        });

        expect(previews()).toEqual(["The note", "The reply"]);
        expect(
          container.querySelector(
            ".sb-annotation-replies-list .sb-annotation-item-preview"
          )?.textContent
        ).toBe("The reply");
        expect(toggle.getAttribute("aria-expanded")).toBe("true");
        expect(selectTranslationAndChapter).not.toHaveBeenCalled();
      });

      it("Reply starts a reply to that note, without navigating to its verse", async () => {
        const selectTranslationAndChapter = vi
          .fn()
          .mockResolvedValue(undefined);
        const tab = createMockTab({
          chapterData: genesis1,
          selectTranslationAndChapter,
        });
        const state = createMockState({ tab, annotationsForChapter: [note] });
        renderFull(tab, state);

        await act(async () => {
          container
            .querySelector(".sb-annotation-item-reply")!
            .dispatchEvent(new MouseEvent("click", { bubbles: true }));
          await Promise.resolve();
        });

        expect(state.annotations.createReply).toHaveBeenCalledWith(note);
        expect(selectTranslationAndChapter).not.toHaveBeenCalled();
      });

      it("shows a thread the manager has open already unfolded, as when returning from a reply", () => {
        const tab = createMockTab({ chapterData: genesis1 });
        renderFull(
          tab,
          createMockState({
            tab,
            annotationsForChapter: [note, reply],
            openThreadIds: ["note"],
          })
        );

        expect(previews()).toEqual(["The note", "The reply"]);
        expect(
          container
            .querySelector(".sb-annotation-item-replies")
            ?.getAttribute("aria-expanded")
        ).toBe("true");
      });

      describe("a reply to a reply", () => {
        const friendReply = createAnnotation({
          id: "friend-reply",
          verseNumber: 3,
          data: {
            type: "comment",
            html: "<p>A friend's reply</p>",
            replyTo: "note",
            userId: "replied-friend",
            createdAtMs: 2,
          },
        } as Partial<Annotation>);
        const answer = createAnnotation({
          id: "answer",
          verseNumber: 3,
          data: {
            type: "comment",
            html: "<p>The answer</p>",
            replyTo: "note",
            replyToReply: "friend-reply",
            replyToReplyUserId: "replied-friend",
            createdAtMs: 3,
          },
        } as Partial<Annotation>);

        function renderThread(annotations: Annotation[]) {
          const tab = createMockTab({ chapterData: genesis1 });
          renderFull(
            tab,
            createMockState({
              tab,
              annotationsForChapter: annotations,
              openThreadIds: ["note"],
              getUserProfile: vi.fn(async (userId: string) => ({
                name: userId === "replied-friend" ? "Ana" : "",
              })),
            })
          );
        }

        const repliedTo = () =>
          container.querySelector(".sb-annotation-item-replied-to");

        it("stays one level deep, saying whose reply it answered", async () => {
          renderThread([note, friendReply, answer]);

          expect(previews()).toEqual([
            "The note",
            "A friend's reply",
            "The answer",
          ]);
          expect(
            container.querySelectorAll(".sb-annotation-replies-list")
          ).toHaveLength(1);
          await vi.waitFor(() => {
            expect(repliedTo()?.textContent).toContain("Replied to Ana");
          });
          expect(
            container.querySelectorAll(".sb-annotation-item-replied-to")
          ).toHaveLength(1);
        });

        it("jumps to and flashes the reply it answered when the link is clicked", async () => {
          renderThread([note, friendReply, answer]);
          scrollTo.mockClear();
          const link = await vi.waitFor(() => {
            const el = repliedTo()?.querySelector("button");
            expect(el).toBeTruthy();
            return el!;
          });

          act(() => {
            link.dispatchEvent(new MouseEvent("click", { bubbles: true }));
          });

          const target = container.querySelector<HTMLElement>(
            '[data-annotation-id="friend-reply"]'
          )!;
          expect(target.textContent).toContain("A friend's reply");
          expectListScrolledOnce();
          expect(document.activeElement).toBe(target);
          expect(target.classList).toContain("sb-annotation-item--highlighted");
        });

        it("names the author but links nowhere once the reply it answered is gone", async () => {
          renderThread([note, answer]);

          await vi.waitFor(() => {
            expect(repliedTo()?.textContent).toContain("Replied to Ana");
          });
          expect(repliedTo()?.querySelector("button")).toBeNull();
        });
      });

      describe("whose note is gone", () => {
        const orphan = createAnnotation({
          id: "orphan",
          verseNumber: 5,
          data: {
            type: "comment",
            html: "<p>Orphan</p>",
            replyTo: "deleted-note",
            createdAtMs: 1,
          },
        } as Partial<Annotation>);

        it("shows it as a note of its own, saying the note it answered was removed", () => {
          const tab = createMockTab({ chapterData: genesis1 });
          renderFull(
            tab,
            createMockState({ tab, annotationsForChapter: [note, orphan] })
          );

          expect(groupTitles()).toEqual(["Genesis 1:3", "Genesis 1:5"]);
          expect(previews()).toEqual(["The note", "Orphan"]);
          const orphanItem = container.querySelector(
            '[data-annotation-id="orphan"]'
          )!;
          expect(
            orphanItem.querySelector(".sb-annotation-item-replied-to")
              ?.textContent
          ).toContain("Replied to a note that was removed");
          expect(
            orphanItem.querySelector(".sb-annotation-item-replied-to button")
          ).toBeNull();
          expect(
            container.querySelectorAll(".sb-annotation-item-replied-to")
          ).toHaveLength(1);
        });

        it("links a reply to it back to it, though they're no longer in one thread", () => {
          const answer = createAnnotation({
            id: "answer",
            verseNumber: 5,
            data: {
              type: "comment",
              html: "<p>Answer</p>",
              replyTo: "deleted-note",
              replyToReply: "orphan",
              createdAtMs: 2,
            },
          } as Partial<Annotation>);
          const tab = createMockTab({ chapterData: genesis1 });
          renderFull(
            tab,
            createMockState({ tab, annotationsForChapter: [orphan, answer] })
          );

          expect(previews()).toEqual(["Orphan", "Answer"]);
          const link = container.querySelector<HTMLButtonElement>(
            '[data-annotation-id="answer"] .sb-annotation-item-replied-to button'
          )!;
          act(() => {
            link.click();
          });

          expect(document.activeElement).toBe(
            container.querySelector('[data-annotation-id="orphan"]')
          );
        });
      });
    });
  });

  describe("registered content types", () => {
    // Kept out of "All", as a content library's owner can choose for a
    // category; each result's `content` is the whole card.
    const HIDDEN_TYPES: DiscoverContentTypeDefinition[] = [
      {
        id: "person_profile",
        title: "People",
        hiddenByDefault: true,
        layout: "custom",
      },
      {
        id: "place_profile",
        title: "Places",
        hiddenByDefault: true,
        layout: "custom",
      },
      { id: "event", title: "Events", hiddenByDefault: true, layout: "custom" },
    ];

    const THEOGRAPHIC_FIXTURE = [
      {
        providerId: "theographic",
        results: [
          theographicResult("person_profile", "Aaron", [14, 27]),
          theographicResult("person_profile", "Moses", [1, 14]),
          theographicResult("place_profile", "Egypt", [19]),
        ],
      },
    ];

    const chipLabels = () =>
      Array.from(container.querySelectorAll(".sb-filter-pill")).map(
        (el) => el.textContent
      );

    const getChip = (label: string) =>
      Array.from(container.querySelectorAll(".sb-filter-pill")).find(
        (el) => el.textContent === label
      ) as HTMLButtonElement;

    function renderPanel(
      tab: ReaderTab,
      contentTypes: DiscoverContentTypeDefinition[] = HIDDEN_TYPES
    ) {
      const state = createMockState({
        annotationsForChapter: [createAnnotation()],
        contentTypes,
      });
      act(() => {
        render(
          <DiscoverContentPanel variant="compact" tab={tab} state={state} />,
          container
        );
      });
    }

    it("offers a chip per type that has entries, and no Content chip", () => {
      renderPanel(createMockTab({ discoveredContent: THEOGRAPHIC_FIXTURE }));

      // No Events chip: the fixture has none. No Content chip either — these
      // results have their own types.
      expect(chipLabels()).toEqual(["All", "Notes", "People", "Places"]);
    });

    it("shows a content library's items, people, places and events together under 'All', the long lists last", () => {
      const tab = createMockTab({
        discoveredContent: [
          {
            providerId: "theographic",
            results: [
              theographicResult("person", "Aaron", [14, 27]),
              theographicResult("place", "Egypt", [19]),
              theographicResult("event", "Exodus", [20]),
            ],
          },
          {
            providerId: "library",
            results: [theographicResult("library", "Sermon", [1])],
          },
        ],
      });
      renderPanel(tab, [
        { id: "library", title: "Sermons", layout: "custom", priority: 100 },
        ...SHARED_CONTENT_TYPE_DEFINITIONS.map((definition) => ({
          ...definition,
          layout: "custom" as const,
        })),
      ]);

      expect(getChip("All").getAttribute("aria-selected")).toBe("true");
      const text = container.querySelector(".sb-dcp-sections")!.textContent!;
      const positions = [
        "A helpful note.",
        "Sermon card",
        "Aaron card",
        "Egypt card",
        "Exodus card",
      ].map((content) => text.indexOf(content));
      expect(positions).not.toContain(-1);
      expect(positions).toEqual([...positions].sort((a, b) => a - b));
    });

    it("keeps a type registered as hidden by default out of the 'All' view", () => {
      renderPanel(createMockTab({ discoveredContent: THEOGRAPHIC_FIXTURE }));

      expect(container.textContent).toContain("A helpful note.");
      expect(container.textContent).not.toContain("Aaron card");
      expect(container.textContent).not.toContain("Egypt card");
    });

    it("shows only that type once its chip is picked", () => {
      renderPanel(createMockTab({ discoveredContent: THEOGRAPHIC_FIXTURE }));

      act(() => {
        getChip("People").dispatchEvent(
          new MouseEvent("click", { bubbles: true })
        );
      });

      expect(container.textContent).toContain("Aaron card");
      expect(container.textContent).toContain("Moses card");
      expect(container.textContent).not.toContain("Egypt card");
      expect(container.textContent).not.toContain("A helpful note.");
    });

    it("narrows to the entries named in the selected verse", () => {
      renderPanel(
        createMockTab({
          discoveredContent: THEOGRAPHIC_FIXTURE,
          selectedVerses: [27],
        })
      );

      act(() => {
        getChip("People").dispatchEvent(
          new MouseEvent("click", { bubbles: true })
        );
      });

      // Aaron is in verse 27; Moses (1, 14) is not.
      expect(container.textContent).toContain("Aaron card");
      expect(container.textContent).not.toContain("Moses card");
    });

    it("drops a type's chip when the selected verse has none of it", () => {
      renderPanel(
        createMockTab({
          discoveredContent: THEOGRAPHIC_FIXTURE,
          selectedVerses: [14],
        })
      );

      // Verse 14 has people but no places, so offering a Places chip would
      // open an empty section.
      expect(chipLabels()).toEqual(["All", "Notes", "People"]);
    });

    it("still offers the chip when a hidden type is the only thing there", () => {
      // No notes and one type: "All" plus "People" is only two chips, but
      // "All" hides people, so without the chip they can't be reached.
      const tab = createMockTab({
        discoveredContent: THEOGRAPHIC_FIXTURE,
        selectedVerses: [14],
      });
      const state = createMockState({
        annotationsForChapter: [],
        contentTypes: HIDDEN_TYPES,
      });
      act(() => {
        render(
          <DiscoverContentPanel variant="compact" tab={tab} state={state} />,
          container
        );
      });

      expect(chipLabels()).toEqual(["All", "People"]);

      act(() => {
        getChip("People").dispatchEvent(
          new MouseEvent("click", { bubbles: true })
        );
      });

      expect(container.textContent).toContain("Aaron card");
      expect(container.textContent).toContain("Moses card");
    });

    it("in the full panel, points to the filters rather than the empty notes prompt when everything is behind a chip", () => {
      const tab = createMockTab({ discoveredContent: THEOGRAPHIC_FIXTURE });
      const state = createMockState({
        annotationsForChapter: [],
        contentTypes: HIDDEN_TYPES,
      });

      act(() => {
        render(
          <DiscoverContentPanel
            variant="full"
            onClose={vi.fn()}
            tab={tab}
            state={state}
          />,
          container
        );
      });

      expect(container.textContent).toContain("Pick a filter above");
      expect(container.textContent).not.toContain(
        "You don't have any notes for this chapter."
      );
    });

    it("explains where the content went when it is all there is", () => {
      const tab = createMockTab({ discoveredContent: THEOGRAPHIC_FIXTURE });
      const state = createMockState({
        annotationsForChapter: [],
        contentTypes: HIDDEN_TYPES,
      });

      act(() => {
        render(
          <DiscoverContentPanel variant="compact" tab={tab} state={state} />,
          container
        );
      });

      expect(container.textContent).toContain("Pick a filter above");
    });

    it("shows a type that isn't hidden by default under 'All'", () => {
      renderPanel(createMockTab({ discoveredContent: THEOGRAPHIC_FIXTURE }), [
        { id: "person_profile", title: "People", layout: "custom" },
      ]);

      expect(container.textContent).toContain("Aaron card");
    });

    it("shows results as ordinary content when their type isn't registered", () => {
      // No chips for them, but nothing is hidden either.
      renderPanel(
        createMockTab({ discoveredContent: THEOGRAPHIC_FIXTURE }),
        []
      );

      expect(chipLabels()).toEqual(["All", "Notes", "Content"]);
      expect(container.textContent).toContain("Aaron");
    });

    it("keys chips so a type id can't collide with a built-in filter", () => {
      // A type literally named "content" still gets its own chip, separate
      // from the built-in Content chip for untyped results.
      const tab = createMockTab({
        discoveredContent: [
          {
            providerId: "p1",
            results: [
              typedResultOf("content", "Typed"),
              {
                type: "content",
                title: "Untyped",
                description: "",
                reference: { book: "GEN", chapter: 1 },
              },
            ],
          },
        ],
      });
      renderPanel(tab, [{ id: "content", title: "Typed content" }]);

      expect(chipLabels()).toEqual([
        "All",
        "Notes",
        "Content",
        "Typed content",
      ]);
    });
  });

  describe("friends' playlists", () => {
    const ada: Friend = { userId: "ada", name: "Ada", pictureUrl: null };
    const psalms: Playlist = {
      id: "p1",
      recordName: "ada",
      authorUserId: "ada",
      title: "Psalms of Ascent",
      description: null,
      items: [],
      createdAtMs: 1,
      updatedAtMs: 1,
    };

    const chipLabels = () =>
      Array.from(container.querySelectorAll(".sb-filter-pill")).map(
        (el) => el.textContent
      );
    const sectionTitles = () =>
      Array.from(container.querySelectorAll(".sb-discover-section-title")).map(
        (el) => el.textContent
      );

    function renderFull(tab: ReaderTab, state: SeedBibleState) {
      act(() => {
        render(
          <DiscoverContentPanel
            variant="full"
            onClose={vi.fn()}
            tab={tab}
            state={state}
          />,
          container
        );
      });
    }

    it("in the full panel, lists them under All with a chip of their own, after Notes", () => {
      const tab = createMockTab({ discoveredCrossReferences: RESULTS_FIXTURE });
      renderFull(
        tab,
        createMockState({
          annotationsForChapter: [createAnnotation()],
          friendPlaylists: [{ friend: ada, playlists: [psalms] }],
        })
      );

      expect(chipLabels()).toEqual([
        "All",
        "Notes",
        "Friends' playlists",
        "Cross Refs",
      ]);
      expect(sectionTitles()).toContain("Playlists from your friends");
      expect(
        container.querySelector(".sb-friend-playlists-group-name")?.textContent
      ).toBe("Ada");
      expect(container.textContent).toContain("Psalms of Ascent");
    });

    it("shows only them once their chip is picked", () => {
      const tab = createMockTab({ discoveredCrossReferences: RESULTS_FIXTURE });
      renderFull(
        tab,
        createMockState({
          annotationsForChapter: [createAnnotation()],
          friendPlaylists: [{ friend: ada, playlists: [psalms] }],
        })
      );

      const chip = Array.from(
        container.querySelectorAll(".sb-filter-pill")
      ).find(
        (el) => el.textContent === "Friends' playlists"
      ) as HTMLButtonElement;
      act(() => {
        chip.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });

      expect(chip.getAttribute("aria-selected")).toBe("true");
      expect(sectionTitles()).toEqual(["Playlists from your friends"]);
      expect(container.textContent).toContain("Psalms of Ascent");
      expect(container.textContent).not.toContain("Exodus 5:3");
    });

    it("in the full panel, still shows them when the chapter has nothing else", () => {
      renderFull(
        createMockTab(),
        createMockState({
          friendPlaylists: [{ friend: ada, playlists: [psalms] }],
        })
      );

      expect(sectionTitles()).toContain("Playlists from your friends");
      expect(container.textContent).toContain("Psalms of Ascent");
    });

    it("offers no chip when no friend has a playlist", () => {
      renderFull(
        createMockTab({ discoveredCrossReferences: RESULTS_FIXTURE }),
        createMockState({
          annotationsForChapter: [createAnnotation()],
          friendPlaylists: [{ friend: ada, playlists: [] }],
        })
      );

      expect(chipLabels()).not.toContain("Friends' playlists");
      expect(sectionTitles()).not.toContain("Playlists from your friends");
    });

    it("shows the hidden-content warning inline when they are showing", () => {
      renderFull(
        createMockTab({ hasHiddenDiscoveredContent: true }),
        createMockState({
          annotationsForChapter: [],
          friendPlaylists: [{ friend: ada, playlists: [psalms] }],
        })
      );

      expect(container.querySelector(".sb-dcp-hidden-banner")).not.toBeNull();
      expect(container.querySelector(".sb-dcp-hidden-notice")).toBeNull();
    });

    it("leaves them out of the compact panel", () => {
      act(() => {
        render(
          <DiscoverContentPanel
            variant="compact"
            tab={createMockTab({ discoveredCrossReferences: RESULTS_FIXTURE })}
            state={createMockState({
              annotationsForChapter: [createAnnotation()],
              friendPlaylists: [{ friend: ada, playlists: [psalms] }],
            })}
          />,
          container
        );
      });

      expect(chipLabels()).not.toContain("Friends' playlists");
      expect(sectionTitles()).not.toContain("Playlists from your friends");
      expect(container.textContent).not.toContain("Psalms of Ascent");
    });
  });

  it("in the compact panel, '+ Create' creates an annotation straight away", () => {
    const tab = createMockTab();
    const state = createMockState({
      annotationsForChapter: [createAnnotation()],
    });

    act(() => {
      render(
        <DiscoverContentPanel variant="compact" tab={tab} state={state} />,
        container
      );
    });

    const createButton = container.querySelector(
      ".sb-dcp-create-btn"
    ) as HTMLButtonElement;
    expect(createButton).toBeTruthy();
    expect(createButton.getAttribute("aria-haspopup")).toBeNull();

    act(() => {
      createButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(state.annotations.createNewAnnotation).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });

  it("in the full panel, '+ Create' offers an annotation or a playlist", () => {
    const tab = createMockTab();
    const state = createMockState({
      annotationsForChapter: [createAnnotation()],
    });

    act(() => {
      render(
        <DiscoverContentPanel
          variant="full"
          onClose={vi.fn()}
          tab={tab}
          state={state}
        />,
        container
      );
    });

    const openMenu = () => {
      act(() => {
        container
          .querySelector(".sb-dcp-create-btn")!
          .dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      // The menu is portaled to <body>, outside the render container.
      return Array.from(
        document.querySelectorAll('[role="menuitem"]')
      ) as HTMLButtonElement[];
    };

    let items = openMenu();
    expect(items.map((item) => item.textContent)).toEqual([
      expect.stringContaining("Annotation"),
      expect.stringContaining("Playlist"),
    ]);
    // Opening the menu doesn't create anything by itself.
    expect(state.annotations.createNewAnnotation).not.toHaveBeenCalled();
    expect(state.playlists.createNewPlaylist).not.toHaveBeenCalled();

    act(() => {
      items[0]!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(state.annotations.createNewAnnotation).toHaveBeenCalledTimes(1);

    items = openMenu();
    act(() => {
      items[1]!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(state.playlists.createNewPlaylist).toHaveBeenCalledTimes(1);
  });

  describe("side panel max height", () => {
    let observedElements: Map<Element, () => void>;

    class MockResizeObserver {
      constructor(public cb: () => void) {}
      observe(element: Element) {
        observedElements.set(element, this.cb);
      }
      disconnect() {
        for (const [element, cb] of observedElements) {
          if (cb === this.cb) observedElements.delete(element);
        }
      }
    }

    let scroller: HTMLDivElement;
    let paneRect: { top: number; bottom: number };

    beforeEach(() => {
      observedElements = new Map();
      vi.stubGlobal("ResizeObserver", MockResizeObserver);
      vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
        cb(0);
        return 0;
      });
      vi.stubGlobal("cancelAnimationFrame", () => {});
      vi.stubGlobal("innerHeight", 900);

      // Stand-in for `.sb-pane-reader`: the scrolling pane the panel sticks in.
      scroller = document.createElement("div");
      scroller.style.overflowY = "auto";
      paneRect = { top: 60, bottom: 900 };
      scroller.getBoundingClientRect = () =>
        ({ top: paneRect.top, bottom: paneRect.bottom }) as DOMRect;
      container.remove();
      scroller.appendChild(container);
      document.body.appendChild(scroller);
      document.documentElement.style.setProperty(
        "--sb-reader-bottom-inset",
        "100px"
      );
    });

    afterEach(() => {
      scroller.remove();
      document.documentElement.style.removeProperty("--sb-reader-bottom-inset");
      vi.unstubAllGlobals();
    });

    function renderPanel() {
      act(() => {
        render(
          <DiscoverContentPanel
            variant="compact"
            tab={createMockTab()}
            state={createMockState({
              annotationsForChapter: [createAnnotation()],
            })}
          />,
          container
        );
      });
      return container.querySelector(
        ".sb-discover-content-panel"
      ) as HTMLElement;
    }

    it("caps the panel to the pane area between the tab bar and the bottom toolbar", () => {
      const panel = renderPanel();

      // Pane starts 60px down (tab bar); toolbar covers the bottom 100px.
      expect(panel.style.getPropertyValue("--sb-dcp-side-max-height")).toBe(
        "740px"
      );
    });

    it("caps the panel to a pane that ends above the bottom of the screen", () => {
      paneRect = { top: 60, bottom: 400 };
      const panel = renderPanel();

      expect(panel.style.getPropertyValue("--sb-dcp-side-max-height")).toBe(
        "340px"
      );
    });

    it("re-measures when the bottom toolbar changes height", async () => {
      const panel = renderPanel();

      document.documentElement.style.setProperty(
        "--sb-reader-bottom-inset",
        "300px"
      );
      await act(async () => {
        await Promise.resolve();
      });

      expect(panel.style.getPropertyValue("--sb-dcp-side-max-height")).toBe(
        "540px"
      );
    });

    it("leaves room for the panel's sticky top offset", () => {
      const panel = renderPanel();

      // jsdom doesn't apply the stylesheet's `top: 1rem`, so set it inline and
      // let the pane resize trigger the re-measure.
      panel.style.top = "16px";
      act(() => observedElements.get(scroller)?.());

      // 900 − 100 (toolbar) − 60 (pane top) − 16 (sticky top)
      expect(panel.style.getPropertyValue("--sb-dcp-side-max-height")).toBe(
        "724px"
      );
    });

    it("re-measures when the pane is resized", () => {
      const panel = renderPanel();

      paneRect = { top: 60, bottom: 500 };
      act(() => observedElements.get(scroller)?.());

      expect(panel.style.getPropertyValue("--sb-dcp-side-max-height")).toBe(
        "440px"
      );
    });

    it("re-measures when the window is resized", () => {
      const panel = renderPanel();

      vi.stubGlobal("innerHeight", 700);
      paneRect = { top: 60, bottom: 700 };
      act(() => {
        window.dispatchEvent(new Event("resize"));
      });

      expect(panel.style.getPropertyValue("--sb-dcp-side-max-height")).toBe(
        "540px"
      );
    });

    it("stops measuring once the panel unmounts", () => {
      const panel = renderPanel();

      act(() => render(null, container));

      expect(observedElements.size).toBe(0);
      vi.stubGlobal("innerHeight", 700);
      window.dispatchEvent(new Event("resize"));
      expect(panel.style.getPropertyValue("--sb-dcp-side-max-height")).toBe(
        "740px"
      );
    });

    it("never shrinks the panel below a usable minimum", () => {
      paneRect = { top: 60, bottom: 120 };
      const panel = renderPanel();

      expect(panel.style.getPropertyValue("--sb-dcp-side-max-height")).toBe(
        "192px"
      );
    });

    describe("list cover", () => {
      let reader: HTMLDivElement;
      let headerBottom: number;
      let listRect: { top: number; bottom: number };

      beforeEach(() => {
        // The mobile reader: its header overlays the top of the page scroller.
        reader = document.createElement("div");
        reader.className = "sb-bible-reader";
        const header = document.createElement("div");
        header.className = "sb-bible-reader-mobile-header";
        headerBottom = 0;
        header.getBoundingClientRect = () =>
          ({ bottom: headerBottom }) as DOMRect;
        reader.append(header, scroller);
        document.body.appendChild(reader);
        paneRect = { top: 0, bottom: 900 };
        document.documentElement.style.setProperty(
          "--sb-reader-bottom-chrome",
          "150px"
        );
      });

      afterEach(() => {
        reader.remove();
        document.documentElement.style.removeProperty(
          "--sb-reader-bottom-chrome"
        );
      });

      function renderWithList(rect: { top: number; bottom: number }) {
        listRect = rect;
        const panel = renderPanel();
        const list = panel.querySelector(
          ".sb-discover-content-panel-scroll"
        ) as HTMLElement;
        list.getBoundingClientRect = () =>
          ({ top: listRect.top, bottom: listRect.bottom }) as DOMRect;
        act(() => observedElements.get(scroller)?.());
        return panel;
      }

      it("reports how much of the list is behind the bottom bars", () => {
        const panel = renderWithList({ top: 300, bottom: 1000 });

        // The bars cover everything below 900 − 150 = 750.
        expect(panel.style.getPropertyValue("--sb-dcp-list-cover-bottom")).toBe(
          "250px"
        );
        expect(panel.style.getPropertyValue("--sb-dcp-list-cover-top")).toBe(
          "0px"
        );
      });

      it("reports how much of the list is above the reader header", () => {
        headerBottom = 48;
        const panel = renderWithList({ top: -200, bottom: 600 });

        expect(panel.style.getPropertyValue("--sb-dcp-list-cover-top")).toBe(
          "248px"
        );
        expect(panel.style.getPropertyValue("--sb-dcp-list-cover-bottom")).toBe(
          "0px"
        );
      });

      it("re-measures when the page scrolls", () => {
        const panel = renderWithList({ top: 300, bottom: 1000 });

        listRect = { top: 0, bottom: 700 };
        act(() => {
          scroller.dispatchEvent(new Event("scroll"));
        });

        expect(panel.style.getPropertyValue("--sb-dcp-list-cover-bottom")).toBe(
          "0px"
        );
      });
    });
  });

  describe("scrolling to a note in the panel inside the reader", () => {
    const SCREEN_HEIGHT = 800;
    const LIST_HEIGHT = 400;
    /** The panel's header and filters sit above its list. */
    const STUCK_LIST_TOP = 250;

    const genesis1 = {
      book: { id: "GEN", name: "Genesis" },
      chapter: { number: 1 },
    };

    // jsdom has no layout. These stand in for it: the reader fills the screen
    // and scrolls; the list sits at `listTop(reader.scrollTop)`, which stays
    // put while the panel is stuck beside the text and moves with the reader
    // when the panel flows with the page; `placed` items sit at an offset
    // inside the list's content.
    let readerRoot: HTMLDivElement;
    let reader: HTMLDivElement;
    let listTop: (readerScrollTop: number) => number;
    let listHeight: number;
    let list: HTMLElement | null;
    let placed: Map<Element, { offset: number; height: number }>;
    let headerBox: { element: Element; height: number } | null;
    let pageScroll: ReturnType<typeof vi.spyOn>;
    let rects: ReturnType<typeof vi.spyOn>;

    function makeScrollable(
      element: HTMLElement,
      clientHeight: number,
      scrollHeight: number
    ) {
      let scrollTop = 0;
      Object.defineProperties(element, {
        clientHeight: { configurable: true, get: () => clientHeight },
        scrollHeight: { configurable: true, get: () => scrollHeight },
        scrollTop: {
          configurable: true,
          get: () => scrollTop,
          set: (value: number) => {
            scrollTop = Math.min(
              Math.max(value, 0),
              scrollHeight - clientHeight
            );
          },
        },
      });
    }

    function boxOf(element: Element): { top: number; height: number } {
      if (element === reader) return { top: 0, height: SCREEN_HEIGHT };
      if (element === headerBox?.element) {
        return { top: 0, height: headerBox.height };
      }
      if (!list) return { top: 0, height: 0 };
      const top = listTop(reader.scrollTop);
      if (element === list) return { top, height: listHeight };
      const item = placed.get(element);
      return item
        ? { top: top + item.offset - list.scrollTop, height: item.height }
        : { top: 0, height: 0 };
    }

    beforeEach(() => {
      vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
        cb(0);
        return 0;
      });
      vi.stubGlobal("cancelAnimationFrame", () => {});

      readerRoot = document.createElement("div");
      readerRoot.className = "sb-bible-reader";
      reader = document.createElement("div");
      reader.style.overflowY = "auto";
      makeScrollable(reader, SCREEN_HEIGHT, 4000);
      container.remove();
      reader.appendChild(container);
      readerRoot.appendChild(reader);
      document.body.appendChild(readerRoot);

      list = null;
      placed = new Map();
      headerBox = null;
      listTop = () => STUCK_LIST_TOP;

      rects = vi
        .spyOn(Element.prototype, "getBoundingClientRect")
        .mockImplementation(function (this: Element) {
          const { top, height } = boxOf(this);
          return {
            top,
            bottom: top + height,
            height,
            y: top,
            left: 0,
            right: 0,
            width: 0,
            x: 0,
            toJSON: () => ({}),
          } as DOMRect;
        });
      scrollTo.mockImplementation(function (
        this: HTMLElement,
        options: ScrollToOptions
      ) {
        this.scrollTop = options.top ?? this.scrollTop;
      });
      Object.defineProperty(HTMLElement.prototype, "scrollBy", {
        configurable: true,
        writable: true,
        value(this: HTMLElement, options: ScrollToOptions) {
          this.scrollTop += options.top ?? 0;
        },
      });
      // Like the browser's: centers the element in each scrolling ancestor in
      // turn, measuring it where it is at that moment.
      Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
        configurable: true,
        writable: true,
        value(this: HTMLElement) {
          for (const scroller of [list, reader]) {
            if (!scroller?.contains(this)) continue;
            const outer = scroller.getBoundingClientRect();
            const rect = this.getBoundingClientRect();
            scroller.scrollTop +=
              rect.top + rect.height / 2 - (outer.top + outer.height / 2);
          }
        },
      });
      pageScroll = vi.spyOn(window, "scrollBy").mockImplementation(() => {});
    });

    afterEach(() => {
      readerRoot.remove();
      rects.mockRestore();
      pageScroll.mockRestore();
      scrollTo.mockReset();
      Reflect.deleteProperty(HTMLElement.prototype, "scrollBy");
      Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
      document.documentElement.style.removeProperty("--sb-reader-bottom-inset");
      vi.unstubAllGlobals();
    });

    const notesOn = (verses: number[]) =>
      verses.map((verse) =>
        createAnnotation({
          id: `verse-${verse}`,
          verseNumber: verse,
        } as Partial<Annotation>)
      );

    function renderPanel(
      annotations: Annotation[],
      {
        listVisibleHeight = LIST_HEIGHT,
        listContentHeight = 1200,
        ...stateOverrides
      }: {
        listVisibleHeight?: number;
        listContentHeight?: number;
      } & Parameters<typeof createMockState>[0] = {}
    ) {
      const tab = createMockTab({ chapterData: genesis1 });
      const state = createMockState({
        tab,
        annotationsForChapter: annotations,
        ...stateOverrides,
      });
      act(() => {
        render(
          <DiscoverContentPanel variant="compact" tab={tab} state={state} />,
          container
        );
      });
      list = container.querySelector<HTMLElement>(
        ".sb-discover-content-panel-scroll"
      )!;
      listHeight = listVisibleHeight;
      makeScrollable(list, listHeight, listContentHeight);
      return state;
    }

    const groupAt = (index: number) => {
      const group = container.querySelectorAll(".sb-annotation-group")[index];
      expect(group).toBeTruthy();
      return group!;
    };

    const jumpToVerse = (state: SeedBibleState, verseNumber: number) => {
      act(() => {
        state.discover.scrollToAnnotation.value = {
          bookId: "GEN",
          chapterNumber: 1,
          verseNumber,
        };
      });
    };

    const rectOf = (element: Element) => element.getBoundingClientRect();
    const centerOf = (element: Element) => {
      const rect = rectOf(element);
      return rect.top + rect.height / 2;
    };

    it("keeps the reader still while the same verse's note is jumped to again and again", () => {
      const state = renderPanel(notesOn([3, 7, 12]));
      const first = groupAt(0);
      const middle = groupAt(1);
      const last = groupAt(2);
      placed.set(first, { offset: 0, height: 100 });
      placed.set(middle, { offset: 600, height: 100 });
      placed.set(last, { offset: 1100, height: 100 });
      reader.scrollTop = 500;

      jumpToVerse(state, 7);
      jumpToVerse(state, 7);
      jumpToVerse(state, 7);

      expect(reader.scrollTop).toBe(500);
      expect(pageScroll).not.toHaveBeenCalled();
      expect(centerOf(middle)).toBe(centerOf(list!));
    });

    it.each([
      {
        position: "first",
        verse: 3,
        index: 0,
        offset: 0,
        edge: "top" as const,
      },
      {
        position: "last",
        verse: 12,
        index: 2,
        offset: 1100,
        edge: "bottom" as const,
      },
    ])(
      "stops the list at its $edge for the $position note, keeping the reader still",
      ({ verse, index, offset, edge }) => {
        const state = renderPanel(notesOn([3, 7, 12]));
        const group = groupAt(index);
        placed.set(group, { offset, height: 100 });
        reader.scrollTop = 500;

        jumpToVerse(state, verse);
        jumpToVerse(state, verse);

        expect(reader.scrollTop).toBe(500);
        expect(rectOf(group)[edge]).toBe(rectOf(list!)[edge]);
      }
    );

    it("lines up the top of a verse's notes taller than the screen with the list's, keeping the reader still", () => {
      const state = renderPanel(notesOn([7]), { listContentHeight: 2000 });
      const group = groupAt(0);
      placed.set(group, { offset: 600, height: 900 });
      reader.scrollTop = 500;

      jumpToVerse(state, 7);
      jumpToVerse(state, 7);
      jumpToVerse(state, 7);

      expect(reader.scrollTop).toBe(500);
      expect(pageScroll).not.toHaveBeenCalled();
      expect(rectOf(group).top).toBe(rectOf(list!).top);
    });

    it("centers on screen a note in a panel below the text, scrolling the reader only once", () => {
      const state = renderPanel(notesOn([7]));
      listTop = (readerScrollTop) => 1000 - readerScrollTop;
      const group = groupAt(0);
      placed.set(group, { offset: 600, height: 100 });

      jumpToVerse(state, 7);
      const afterFirst = reader.scrollTop;
      jumpToVerse(state, 7);

      expect(centerOf(group)).toBe(SCREEN_HEIGHT / 2);
      expect(reader.scrollTop).toBe(afterFirst);
    });

    describe("on a phone", () => {
      const HEADER_HEIGHT = 60;
      const TOOLBAR_INSET = 100;
      /** Left above a note too tall to center, below the header. */
      const TALL_NOTE_TOP_GAP = 16;
      /** Halfway between the header and the bottom toolbar. */
      const VISIBLE_CENTER =
        (HEADER_HEIGHT + SCREEN_HEIGHT - TOOLBAR_INSET) / 2;

      beforeEach(() => {
        const header = document.createElement("div");
        header.className = "sb-bible-reader-mobile-header";
        readerRoot.prepend(header);
        headerBox = { element: header, height: HEADER_HEIGHT };
        document.documentElement.style.setProperty(
          "--sb-reader-bottom-inset",
          `${TOOLBAR_INSET}px`
        );
      });

      it("centers between the header and the toolbar a note under the toolbar", () => {
        const state = renderPanel(notesOn([7]), {
          listContentHeight: LIST_HEIGHT,
        });
        listTop = (readerScrollTop) => 370 - readerScrollTop;
        const group = groupAt(0);
        placed.set(group, { offset: 250, height: 100 });

        jumpToVerse(state, 7);

        expect(centerOf(group)).toBe(VISIBLE_CENTER);
      });

      it("centers between the header and the toolbar a note under the header", () => {
        const state = renderPanel(notesOn([7]), {
          listContentHeight: LIST_HEIGHT,
        });
        listTop = (readerScrollTop) => 1020 - readerScrollTop;
        reader.scrollTop = 1000;
        const group = groupAt(0);
        placed.set(group, { offset: 0, height: 100 });

        jumpToVerse(state, 7);

        expect(centerOf(group)).toBe(VISIBLE_CENTER);
      });

      it("shows whole a note nearly as tall as the space between the header and the toolbar", () => {
        const state = renderPanel(notesOn([7]), {
          listVisibleHeight: 700,
          listContentHeight: 700,
        });
        listTop = (readerScrollTop) => 900 - readerScrollTop;
        const group = groupAt(0);
        placed.set(group, { offset: 0, height: 620 });

        jumpToVerse(state, 7);

        expect(rectOf(group).top).toBeGreaterThanOrEqual(HEADER_HEIGHT);
        expect(rectOf(group).bottom).toBeLessThanOrEqual(
          SCREEN_HEIGHT - TOOLBAR_INSET
        );
      });

      it("puts just below the header the top of a note taller than the space between the header and the toolbar", () => {
        const state = renderPanel(notesOn([7]), {
          listVisibleHeight: 750,
          listContentHeight: 750,
        });
        listTop = (readerScrollTop) => 900 - readerScrollTop;
        const group = groupAt(0);
        placed.set(group, { offset: 0, height: 700 });

        jumpToVerse(state, 7);
        jumpToVerse(state, 7);

        expect(rectOf(group).top).toBe(HEADER_HEIGHT + TALL_NOTE_TOP_GAP);
      });

      it("puts just below the header the top of a verse's notes taller than the list, lined up with the list's", () => {
        const state = renderPanel(notesOn([7]), { listContentHeight: 2000 });
        listTop = (readerScrollTop) => 1000 - readerScrollTop;
        const group = groupAt(0);
        placed.set(group, { offset: 600, height: 900 });

        jumpToVerse(state, 7);
        jumpToVerse(state, 7);

        expect(rectOf(group).top).toBe(HEADER_HEIGHT + TALL_NOTE_TOP_GAP);
        expect(rectOf(group).top).toBe(rectOf(list!).top);
      });
    });

    /** A note with a friend's reply and an answer to it, with the answer's
     * link to the reply on screen. */
    async function renderAnsweredReply() {
      const note = createAnnotation({
        id: "note",
        verseNumber: 3,
        data: { type: "comment", html: "<p>The note</p>", createdAtMs: 1 },
      } as Partial<Annotation>);
      const friendReply = createAnnotation({
        id: "friend-reply",
        verseNumber: 3,
        data: {
          type: "comment",
          html: "<p>A friend's reply</p>",
          replyTo: "note",
          userId: "replied-friend",
          createdAtMs: 2,
        },
      } as Partial<Annotation>);
      const answer = createAnnotation({
        id: "answer",
        verseNumber: 3,
        data: {
          type: "comment",
          html: "<p>The answer</p>",
          replyTo: "note",
          replyToReply: "friend-reply",
          replyToReplyUserId: "replied-friend",
          createdAtMs: 3,
        },
      } as Partial<Annotation>);
      renderPanel([note, friendReply, answer], {
        openThreadIds: ["note"],
        getUserProfile: vi.fn(async (userId: string) => ({
          name: userId === "replied-friend" ? "Ana" : "",
        })),
      });
      const target = container.querySelector(
        '[data-annotation-id="friend-reply"]'
      )!;
      placed.set(target, { offset: 600, height: 100 });
      const link = await vi.waitFor(() => {
        const el = container.querySelector<HTMLButtonElement>(
          ".sb-annotation-item-replied-to button"
        );
        expect(el).toBeTruthy();
        return el!;
      });
      return { target, link };
    }

    const click = (element: Element) =>
      act(() => {
        element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });

    it("glides the list to the reply a note answered, keeping the reader still", async () => {
      const { target, link } = await renderAnsweredReply();
      reader.scrollTop = 500;

      click(link);

      expect(reader.scrollTop).toBe(500);
      expect(scrollTo).toHaveBeenCalledWith(
        expect.objectContaining({ behavior: "smooth" })
      );
      expect(centerOf(target)).toBe(centerOf(list!));
    });

    it("moves the list to the reply a note answered at once when the system asks for reduced motion", async () => {
      vi.stubGlobal("matchMedia", (query: string) => ({
        matches: query === "(prefers-reduced-motion: reduce)",
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }));
      const { target, link } = await renderAnsweredReply();

      click(link);

      expect(scrollTo).toHaveBeenCalledWith(
        expect.objectContaining({ behavior: "auto" })
      );
      expect(scrollTo).not.toHaveBeenCalledWith(
        expect.objectContaining({ behavior: "smooth" })
      );
      expect(centerOf(target)).toBe(centerOf(list!));
    });
  });
});

describe("DiscoverContentPanel opening a note", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  function clickNote(variant: "popup" | "compact", onClose = vi.fn()) {
    const tab = createMockTab();
    const state = {
      ...createMockState({
        tab,
        annotationsForChapter: [createAnnotation({ verseNumber: 3 })],
      }),
      settings: {
        settings: signal({ discoveredContent: { showContent: true } }),
      },
    } as unknown as SeedBibleState;
    act(() => {
      render(
        variant === "popup" ? (
          <DiscoverContentPanel
            variant="popup"
            tab={tab}
            state={state}
            onClose={onClose}
          />
        ) : (
          <DiscoverContentPanel variant="compact" tab={tab} state={state} />
        ),
        container
      );
    });
    act(() => {
      container
        .querySelector<HTMLElement>(".sb-annotation-item")!
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    return { tab, onClose };
  }

  // The popup covers the reader, so it steps aside for the verse the note
  // jumps to.
  it("closes the popup while the reader goes to the note's verse", () => {
    const { tab, onClose } = clickNote("popup");

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(tab.readingState.selectTranslationAndChapter).toHaveBeenCalledWith(
      "BSB",
      "GEN",
      1,
      { scrollToVerse: 3 }
    );
  });

  it("leaves the compact panel in place, since it sits beside the text", () => {
    const { tab } = clickNote("compact");

    expect(
      container.querySelector(".sb-discover-content-panel")
    ).not.toBeNull();
    expect(tab.readingState.selectTranslationAndChapter).toHaveBeenCalled();
  });
});

describe("DiscoverContentPanel search", () => {
  let container: HTMLDivElement;
  let ownScrollIntoView: PropertyDescriptor | undefined;

  beforeAll(() => {
    ownScrollIntoView = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "scrollIntoView"
    );
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      writable: true,
      value: vi.fn(),
    });
  });

  afterAll(() => {
    if (ownScrollIntoView) {
      Object.defineProperty(
        HTMLElement.prototype,
        "scrollIntoView",
        ownScrollIntoView
      );
    } else {
      Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
    }
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  /** Ticks real timers inside act() until `check` passes (or gives up). */
  async function waitFor(check: () => boolean, timeoutMs = 2000) {
    const deadline = Date.now() + timeoutMs;
    while (!check()) {
      if (Date.now() > deadline) throw new Error("condition never became true");
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }
  }

  /** A state whose only search provider finds John 3:16. */
  function stateWithVerseSearch(tab: ReaderTab) {
    const state = createMockState({ tab, annotationsForChapter: [] });
    state.discover.registerDiscoverProvider({
      id: "verses",
      title: "Verses",
      description: "",
      discover: () => [],
      search: ({ translationId }) => [
        {
          type: "verse",
          translationId,
          reference: { book: "JHN", chapter: 3, verse: 16 },
          label: "John 3:16",
          text: "For God so loved the world",
        },
      ],
    });
    return state;
  }

  const input = () =>
    container.querySelector<HTMLInputElement>(".sb-dcp-search input")!;

  function type(text: string) {
    input().value = text;
    act(() => {
      input().dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  const resultTitles = () =>
    Array.from(container.querySelectorAll(".sb-search-result-ref")).map(
      (el) => el.textContent
    );

  it("shows search results in place of the chapter's content, and opens a verse in the panel's own tab", async () => {
    const tab = createMockTab({ discoveredCrossReferences: RESULTS_FIXTURE });
    const state = stateWithVerseSearch(tab);

    act(() => {
      render(
        <DiscoverContentPanel variant="compact" tab={tab} state={state} />,
        container
      );
    });
    expect(container.textContent).toContain("Exodus 5:3");

    type("john");
    await waitFor(() => resultTitles().length === 1);
    expect(resultTitles()).toEqual(["John 3:16"]);
    expect(container.textContent).not.toContain("Exodus 5:3");

    act(() => {
      container.querySelector<HTMLElement>(".sb-search-result")!.click();
    });
    await waitFor(
      () =>
        (tab.readingState.selectTranslationAndChapter as Mock).mock.calls
          .length > 0
    );

    expect(tab.readingState.selectTranslationAndChapter).toHaveBeenCalledWith(
      "BSB",
      "JHN",
      3,
      { scrollToVerse: 16 }
    );
    // The box empties, so the panel goes back to discovering the chapter.
    expect(input().value).toBe("");
    expect(container.querySelector(".sb-search-results")).toBeNull();
    expect(container.textContent).toContain("Exodus 5:3");
  });

  it("in the full panel, closes the pane when a result is opened, so the passage can be read", async () => {
    const tab = createMockTab();
    const state = stateWithVerseSearch(tab);
    const onClose = vi.fn();

    act(() => {
      render(
        <DiscoverContentPanel
          variant="full"
          onClose={onClose}
          tab={tab}
          state={state}
        />,
        container
      );
    });

    type("john");
    await waitFor(() => resultTitles().length === 1);
    act(() => {
      input().dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })
      );
    });
    act(() => {
      input().dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
      );
    });

    expect(onClose).toHaveBeenCalledTimes(1);
    await waitFor(
      () =>
        (tab.readingState.selectTranslationAndChapter as Mock).mock.calls
          .length > 0
    );
    expect(tab.readingState.selectTranslationAndChapter).toHaveBeenCalledWith(
      "BSB",
      "JHN",
      3,
      { scrollToVerse: 16 }
    );
  });

  it("says so when nothing matches", async () => {
    const tab = createMockTab();
    const state = createMockState({ tab, annotationsForChapter: [] });
    state.discover.registerDiscoverProvider({
      id: "verses",
      title: "Verses",
      description: "",
      discover: () => [],
      search: () => [],
    });

    act(() => {
      render(
        <DiscoverContentPanel variant="compact" tab={tab} state={state} />,
        container
      );
    });

    type("zzz");
    await waitFor(
      () => container.textContent?.includes("No matching verses.") ?? false
    );
    expect(resultTitles()).toEqual([]);
  });

  it("empties the search box on Escape and brings the chapter's content back", async () => {
    const tab = createMockTab({ discoveredCrossReferences: RESULTS_FIXTURE });
    const state = stateWithVerseSearch(tab);

    act(() => {
      render(
        <DiscoverContentPanel variant="compact" tab={tab} state={state} />,
        container
      );
    });

    type("john");
    await waitFor(() => resultTitles().length === 1);
    act(() => {
      input().dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
      );
    });

    expect(input().value).toBe("");
    expect(resultTitles()).toEqual([]);
    expect(container.textContent).toContain("Exodus 5:3");
    expect(tab.readingState.selectTranslationAndChapter).not.toHaveBeenCalled();
  });
});

describe("DiscoverContentPanel in a split view", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  // The app reads the private API endpoint, not the shared map's default one.
  const PRIVATE_API_ENDPOINT = "https://vmfnri.helloao.org";

  it("plays a video from the side that isn't selected on that side", async () => {
    const state = await createTestSeedBibleState({
      responses: {
        [makeUrl("/api/available_translations.json", PRIVATE_API_ENDPOINT)]:
          createResponse(translations),
        [makeUrl("/api/AAB/books.json", PRIVATE_API_ENDPOINT)]:
          createResponse(aabBooks),
        [makeUrl("/api/AAB/GEN/1.json", PRIVATE_API_ENDPOINT)]: createResponse(
          makeChapter(aabBooks, "GEN", 1)
        ),
      },
    });
    const leftTabId = state.tabs.selectedTabId.value!;
    const rightTab = state.tabs.addTab();
    await waitForInitialLoad(rightTab.readingState, 1000);
    state.tabsLayout.setLayout("split-2v");
    const [leftSlot, rightSlot] = state.tabsLayout.slots.value;
    state.tabsLayout.openTabInSlot(rightSlot!.id, rightTab.id);
    state.app.selectSlot(leftSlot!.id);
    expect(state.tabs.selectedTabId.value).toBe(leftTabId);

    // Like the default content extension: a Discover item whose click plays
    // the video inline.
    state.discover.registerDiscoverProvider({
      id: "test-videos",
      title: "Videos",
      description: "",
      discover: ({ book, chapter }) => [
        {
          type: "content",
          title: "A video",
          description: "",
          reference: { book, chapter },
          onClick: () =>
            state.discover.playInline({
              id: "video-1",
              title: "A video",
              url: "https://www.youtube.com/watch?v=abc123",
            }),
        },
      ],
    });

    // Each side selects its tab when clicked, as TabsLayout's slots do.
    await act(async () => {
      render(
        <>
          {state.app.effectiveSlots.value.map((slot) => (
            <div
              key={slot.id}
              data-slot={slot.id}
              onClickCapture={() => state.app.selectSlot(slot.id)}
            >
              <DiscoverContentPanel
                variant="compact"
                tab={slot.tab}
                state={state}
              />
            </div>
          ))}
        </>,
        container
      );
    });

    const rightItem = () =>
      container.querySelector<HTMLElement>(
        `[data-slot="${rightSlot!.id}"] .sb-discover-item--clickable`
      );
    const deadline = Date.now() + 2000;
    while (!rightItem() && Date.now() < deadline) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    }
    expect(rightItem()).not.toBeNull();

    await act(async () => {
      rightItem()!.click();
    });

    expect(state.discover.inlineVideoTabId.value).toBe(rightTab.id);
    expect(state.tabs.selectedTabId.value).toBe(rightTab.id);
    state.dispose();
  });
});
