// @vitest-environment jsdom
import {
  TODAY_PANE_ID,
  openTodayAnnotationThread,
  openTodayFeatured,
  openTodayPassage,
} from "@packages/seed-bible/seed-bible/managers/TodayManager";
import type { Annotation } from "@packages/seed-bible/seed-bible/managers/AnnotationsManager";
import type { ReaderTab } from "@packages/seed-bible/seed-bible/managers/TabsManager";
import { TABS_STORAGE_KEY } from "@packages/seed-bible/seed-bible/managers/TabsPersistence";
import type { CommunityFeedItem } from "@packages/seed-bible/seed-bible/managers/TodayCommunityFeed";
import { SkippedFriendRead } from "@packages/seed-bible/seed-bible/managers/friendContentFreshness";
import {
  createTestSeedBibleState,
  waitFor,
} from "../testUtils/createTestSeedBibleState";
import { clearReadingHistoryDocs } from "@packages/seed-bible/seed-bible/managers/ReadingHistoryManager";
import { act } from "preact/test-utils";
import { effect, signal } from "@preact/signals";
import {
  restoreViewport,
  SIDEWAYS_PHONE,
  stubViewport,
} from "../testUtils/stubViewport";
import { formatV1SessionKey } from "@casual-simulation/aux-common";
import type { SharedDocument } from "@casual-simulation/aux-common/documents/SharedDocument";
import { fakeSharedPermissions, ME } from "../testUtils/fakeSharedPermissions";
import {
  aabBooks,
  createDefaultManagerResponseMap,
  createResponse,
  makeChapter,
  makeUrl,
} from "./testUtils/mockBibleApiData";

describe("Today's scroll position", () => {
  // jsdom has no navigation timing, so each test says how the page loaded.
  const pageLoad = (type: NavigationTimingType) =>
    Object.defineProperty(performance, "getEntriesByType", {
      configurable: true,
      value: () => [{ type } as PerformanceNavigationTiming],
    });

  beforeEach(() => {
    window.history.replaceState({ todayScrollPosition: 640 }, "", "/en/today");
  });

  afterEach(() => {
    window.history.replaceState(null, "", "/");
    Reflect.deleteProperty(performance, "getEntriesByType");
  });

  // Opening the search panel (or the phone's menu) adds a step that stays
  // on Today; leaving from it, Today was never pressed.
  it("is saved on each step Today leaves, so Back returns there", async () => {
    pageLoad("navigate");
    window.history.replaceState(null, "", "/en/today");
    const state = await createTestSeedBibleState({ todayOpen: "fromUrl" });
    const back = async (pathname: string) => {
      window.history.back();
      await waitFor(() => window.location.pathname === pathname);
    };

    state.today.trackScrollPosition(700);
    state.navigation.updateQueryParams({ search: "open" });
    state.today.trackScrollPosition(720);
    state.today.close();
    await waitFor(() => window.location.pathname !== "/en/today");

    await back("/en/today");
    expect(window.location.search).toBe("?search=open");
    expect(state.today.returnScrollPosition()).toBe(720);
    await back("/en/today");
    await waitFor(() => window.location.search === "");
    expect(state.today.returnScrollPosition()).toBe(700);
  });

  it("is where the user left it when they come back to the entry", async () => {
    pageLoad("back_forward");
    // Left as the entry is, saved state and all.
    const state = await createTestSeedBibleState({ todayOpen: "fromUrl" });

    expect(state.today.returnScrollPosition()).toBe(640);
  });

  it("starts at the top after a reload", async () => {
    pageLoad("reload");
    // Left as the entry is, saved state and all.
    const state = await createTestSeedBibleState({ todayOpen: "fromUrl" });

    expect(state.today.returnScrollPosition()).toBeUndefined();
  });
});

describe("Today pane wiring", () => {
  const paneIsOpen = (
    state: Awaited<ReturnType<typeof createTestSeedBibleState>>
  ) => state.panes.panes.value.some((pane) => pane.id === TODAY_PANE_ID);

  it("starts closed when the fixture pins it closed", async () => {
    const state = await createTestSeedBibleState();
    expect(state.today.isOpen.value).toBe(false);
    expect(paneIsOpen(state)).toBe(false);
  });

  it("navigates to the Today page and opens its fullscreen pane", async () => {
    window.history.replaceState(null, "", "/en/AAB/genesis/1");
    const state = await createTestSeedBibleState();

    state.today.open();
    await waitFor(() => paneIsOpen(state));

    expect(window.location.pathname).toBe("/en/today");
    const pane = state.panes.panes.value.find(
      (candidate) => candidate.id === TODAY_PANE_ID
    );
    expect(pane?.placement).toBe("fullscreen");
    // Today draws its own close button instead of the pane header's.
    expect(pane?.showHeader).toBe(false);
  });

  it("returns to the reader's position when the screen is closed", async () => {
    window.history.replaceState(null, "", "/en/AAB/genesis/1");
    const state = await createTestSeedBibleState();

    state.today.open();
    await waitFor(() => paneIsOpen(state));

    state.today.close();
    await waitFor(() => !paneIsOpen(state));
    expect(state.today.isOpen.value).toBe(false);
    expect(window.location.pathname).toBe("/en/AAB/genesis/1");
  });

  it("comes back to Today when Back is pressed after leaving it", async () => {
    window.history.replaceState(null, "", "/en/AAB/genesis/1");
    const state = await createTestSeedBibleState();

    state.today.open();
    await waitFor(() => paneIsOpen(state));
    state.today.close();
    await waitFor(() => !paneIsOpen(state));

    window.history.back();
    await waitFor(() => paneIsOpen(state));
    expect(window.location.pathname).toBe("/en/today");
  });

  it("keeps Today in the history when a card opens a passage", async () => {
    window.history.replaceState(null, "", "/en/AAB/genesis/1");
    const state = await createTestSeedBibleState();

    state.today.open();
    await waitFor(() => paneIsOpen(state));
    openTodayPassage(state, state.today, {
      bookId: "GEN",
      chapter: 1,
      translationId: "AAB",
    });
    await waitFor(() => !paneIsOpen(state));
    expect(window.location.pathname).toBe("/en/AAB/genesis/1");

    window.history.back();
    await waitFor(() => paneIsOpen(state));
    expect(window.location.pathname).toBe("/en/today");
  });

  describe("openTodayFeatured", () => {
    it("opens a featured video at its passage and plays it there", async () => {
      window.history.replaceState(null, "", "/en/AAB/genesis/1");
      const state = await createTestSeedBibleState();
      state.today.open();
      await waitFor(() => paneIsOpen(state));

      openTodayFeatured(state, state.today, {
        itemId: "video",
        url: "https://gracecommunity.org/sermons/shepherd",
        mediaUrl: "https://www.youtube.com/watch?v=abc123",
        mediaKind: "embed",
        title: "The Good Shepherd",
        author: "Pastor Dana",
        reference: { book: "JHN", chapter: 10, verse: 11 },
        createdAt: 1,
      });

      await waitFor(() => !paneIsOpen(state));
      const tab = state.tabs.tabs.value.find(
        (candidate) => candidate.id === state.tabs.selectedTabId.value
      )!;
      expect(tab.readingState.bookId.value).toBe("JHN");
      expect(tab.readingState.chapterNumber.value).toBe(10);
      expect(state.discover.inlineVideo.value).toMatchObject({
        title: "The Good Shepherd",
        url: "https://www.youtube.com/watch?v=abc123",
        author: "Pastor Dana",
      });
    });

    it("opens a featured playlist's own page", async () => {
      window.history.replaceState(null, "", "/en/AAB/genesis/1");
      const state = await createTestSeedBibleState();
      state.today.open();
      await waitFor(() => paneIsOpen(state));

      openTodayFeatured(state, state.today, {
        itemId: "playlist.p1",
        url: "/en/playlist/seedbible-content-1.p1",
        title: "Advent songs",
        collection: { kind: "playlist", locator: "seedbible-content-1.p1" },
        createdAt: 1,
      });

      await waitFor(() => !paneIsOpen(state));
      expect(window.location.pathname).toBe(
        "/en/playlist/seedbible-content-1.p1/advent-songs"
      );
      expect(state.discover.inlineVideo.value).toBeNull();
    });
  });

  describe("openTodayPassage tab reuse", () => {
    type State = Awaited<ReturnType<typeof createTestSeedBibleState>>;

    // Open tabs are saved and restored on load, so one test's tabs would
    // otherwise come back in the next.
    beforeEach(() => {
      localStorage.removeItem(TABS_STORAGE_KEY);
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    const openGenesis1 = (state: State) =>
      openTodayPassage(state, state.today, {
        bookId: "GEN",
        chapter: 1,
        translationId: "AAB",
      });

    it("switches to a tab already on that chapter instead of opening another", async () => {
      window.history.replaceState(null, "", "/en/AAB/genesis/1");
      const state = await createTestSeedBibleState();
      const [readerTab] = state.tabs.tabs.value;

      const opened = openGenesis1(state);
      openGenesis1(state);

      expect(opened.id).toBe(readerTab!.id);
      expect(state.tabs.tabs.value).toHaveLength(1);
      expect(state.tabs.selectedTabId.value).toBe(readerTab!.id);
    });

    it("opens a new tab when the open one is on another chapter", async () => {
      window.history.replaceState(null, "", "/en/AAB/genesis/1");
      const state = await createTestSeedBibleState();

      const opened = openTodayPassage(state, state.today, {
        bookId: "EXO",
        chapter: 2,
        translationId: "AAB",
      });

      expect(state.tabs.tabs.value).toHaveLength(2);
      expect(state.tabs.selectedTabId.value).toBe(opened.id);
    });

    it("scrolls a reused tab to the card's verse", async () => {
      // `useFreeBibleAPI` points the app at the endpoint the mocked chapters
      // are keyed by; the scroll waits for the chapter's text.
      window.history.replaceState(
        null,
        "",
        "/en/AAB/genesis/1?useFreeBibleAPI"
      );
      const state = await createTestSeedBibleState();
      const [readerTab] = state.tabs.tabs.value;
      await waitFor(() => !!readerTab!.readingState.chapterData.value);

      const opened = openTodayPassage(state, state.today, {
        bookId: "GEN",
        chapter: 1,
        verse: 3,
        translationId: "AAB",
      });

      expect(opened.id).toBe(readerTab!.id);
      expect(state.tabs.tabs.value).toHaveLength(1);
      await waitFor(() => opened.readingState.scrollToVerse.value === 3);
    });

    it("keeps Today one Back press away after a verse card reuses a tab", async () => {
      window.history.replaceState(
        null,
        "",
        "/en/AAB/genesis/1?useFreeBibleAPI"
      );
      const state = await createTestSeedBibleState();
      const [readerTab] = state.tabs.tabs.value;
      await waitFor(() => !!readerTab!.readingState.chapterData.value);
      state.today.open();
      await waitFor(() => paneIsOpen(state));
      // In use, the tab loaded long before the card is tapped. Moves made in
      // quick succession share one history entry, so without this a stray
      // extra entry from the verse scroll would go unnoticed.
      const now = performance.now.bind(performance);
      vi.spyOn(performance, "now").mockImplementation(() => now() + 60_000);

      openTodayPassage(state, state.today, {
        bookId: "GEN",
        chapter: 1,
        verse: 3,
        translationId: "AAB",
      });
      // The verse lands after a lookup; wait for it so its history write has
      // happened before pressing Back.
      await waitFor(() => readerTab!.readingState.scrollToVerse.value === 3);
      await act(async () => {});

      window.history.back();
      await waitFor(() => paneIsOpen(state));
      expect(window.location.pathname).toBe("/en/today");
    });

    it("focuses the pane already showing the chapter instead of moving it into the focused pane", async () => {
      window.history.replaceState(null, "", "/en/AAB/genesis/1");
      const state = await createTestSeedBibleState();
      const [genesisTab] = state.tabs.tabs.value;
      const exodusTab = state.tabs.addTab(undefined, {
        initialTranslationId: "AAB",
        initialBookId: "EXO",
        initialChapterNumber: 2,
      });
      state.tabsLayout.setLayout("split-2v");
      const [firstSlot, secondSlot] = state.tabsLayout.slots.value;
      state.tabsLayout.openTabInSlot(firstSlot!.id, genesisTab!.id);
      state.tabsLayout.openTabInSlot(secondSlot!.id, exodusTab.id);
      state.tabsLayout.selectSlot(secondSlot!.id);

      openGenesis1(state);

      const tabIdIn = (slotId: string) =>
        state.tabsLayout.slots.value.find((slot) => slot.id === slotId)?.tab
          ?.id;
      expect(tabIdIn(firstSlot!.id)).toBe(genesisTab!.id);
      expect(tabIdIn(secondSlot!.id)).toBe(exodusTab.id);
      expect(state.tabsLayout.selectedSlotId.value).toBe(firstSlot!.id);
      expect(state.tabs.selectedTabId.value).toBe(genesisTab!.id);
    });

    it("reuses a tab in another translation when the card names none", async () => {
      // English defaults to AAB, so a fallback to the default translation
      // would miss this NIV tab.
      window.history.replaceState(null, "", "/en/NIV/matthew/1");
      const state = await createTestSeedBibleState();
      const [readerTab] = state.tabs.tabs.value;
      expect(readerTab!.readingState.translationId.value).toBe("NIV");

      const opened = openTodayPassage(state, state.today, {
        bookId: "MAT",
        chapter: 1,
      });

      expect(opened.id).toBe(readerTab!.id);
      expect(state.tabs.tabs.value).toHaveLength(1);
      expect(opened.readingState.translationId.value).toBe("NIV");
    });

    it("prefers a tab in the default translation when the card names none", async () => {
      window.history.replaceState(null, "", "/en/NIV/matthew/1");
      const state = await createTestSeedBibleState();
      const [nivTab] = state.tabs.tabs.value;
      const aabTab = state.tabs.addTab(undefined, {
        initialTranslationId: "AAB",
        initialBookId: "MAT",
        initialChapterNumber: 1,
      });
      state.app.selectTab(nivTab!.id);

      const opened = openTodayPassage(state, state.today, {
        bookId: "MAT",
        chapter: 1,
      });

      expect(opened.id).toBe(aabTab.id);
      expect(state.tabs.selectedTabId.value).toBe(aabTab.id);
      expect(state.tabs.tabs.value).toHaveLength(2);
    });

    it("scrolls again to a verse the reader couldn't scroll to before", async () => {
      window.history.replaceState(
        null,
        "",
        "/en/AAB/genesis/1?useFreeBibleAPI"
      );
      const state = await createTestSeedBibleState();
      const [readerTab] = state.tabs.tabs.value;
      const { readingState } = readerTab!;
      await waitFor(() => !!readingState.chapterData.value);
      // The reader clears this once it has scrolled; one it couldn't act on
      // stays behind.
      readingState.scrollToVerse.value = 3;
      const requested: (number | null)[] = [];
      const stop = effect(() => {
        requested.push(readingState.scrollToVerse.value);
      });
      requested.length = 0;

      openTodayPassage(state, state.today, {
        bookId: "GEN",
        chapter: 1,
        verse: 3,
        translationId: "AAB",
      });
      stop();

      expect(requested).toContain(3);
    });

    it("opens a card that names no translation in the default one when no tab is on it", async () => {
      window.history.replaceState(null, "", "/en/AAB/genesis/1");
      const state = await createTestSeedBibleState();

      const opened = openTodayPassage(state, state.today, {
        bookId: "EXO",
        chapter: 2,
      });

      expect(state.tabs.tabs.value).toHaveLength(2);
      expect(opened.readingState.translationId.value).toBe("AAB");
    });

    it("stays on the tab the reader is looking at when two tabs show the chapter", async () => {
      window.history.replaceState(null, "", "/en/AAB/genesis/1");
      const state = await createTestSeedBibleState();
      const copy = state.tabs.addTab(undefined, {
        initialTranslationId: "AAB",
        initialBookId: "GEN",
        initialChapterNumber: 1,
      });
      state.app.selectTab(copy.id);

      const opened = openGenesis1(state);

      expect(opened.id).toBe(copy.id);
      expect(state.tabs.selectedTabId.value).toBe(copy.id);
      expect(state.tabs.tabs.value).toHaveLength(2);
    });

    it("keeps the reader's verse selection when a verse card reuses the tab", async () => {
      window.history.replaceState(
        null,
        "",
        "/en/AAB/genesis/1?useFreeBibleAPI"
      );
      const state = await createTestSeedBibleState();
      const [readerTab] = state.tabs.tabs.value;
      const { readingState } = readerTab!;
      await waitFor(() => !!readingState.chapterData.value);
      readingState.selectVerse(
        {
          translationId: "AAB",
          bookId: "GEN",
          chapterNumber: 1,
          verse: { type: "verse", number: 5, content: ["Verse 5"] },
        },
        0,
        0
      );

      openTodayPassage(state, state.today, {
        bookId: "GEN",
        chapter: 1,
        verse: 3,
        translationId: "AAB",
      });

      await waitFor(() => readingState.scrollToVerse.value === 3);
      expect(
        readingState.selectedVerses.value.map((v) => v.verse.number)
      ).toEqual([5]);
    });

    it("never reuses a tab that is playing a playlist", async () => {
      window.history.replaceState(null, "", "/en/AAB/genesis/1");
      const state = await createTestSeedBibleState();
      const [playlistTab] = state.tabs.tabs.value;
      playlistTab!.readingState.enableExtension("playlist");
      expect(playlistTab!.readingState.isExtensionEnabled("playlist")).toBe(
        true
      );

      const opened = openGenesis1(state);

      expect(opened.id).not.toBe(playlistTab!.id);
      expect(state.tabs.tabs.value).toHaveLength(2);
    });

    it("never reuses a tab in a shared session", async () => {
      window.history.replaceState(null, "", "/en/AAB/genesis/1");
      const state = await createTestSeedBibleState();
      const [sessionTab] = state.tabs.tabs.value;
      // The session itself lives in CasualOS. Reuse only looks at whether the
      // tab has one; the rest is what the app's session effects read.
      sessionTab!.sharedSession = {
        id: "session-1",
        readingState: sessionTab!.readingState,
        options: signal({ endedAt: null, hostUserId: null }),
        connectedUsers: signal([]),
        allUsers: signal([]),
        dispose: () => undefined,
      } as unknown as ReaderTab["sharedSession"];

      const opened = openGenesis1(state);

      expect(opened.id).not.toBe(sessionTab!.id);
      expect(state.tabs.tabs.value).toHaveLength(2);
    });
  });

  describe("openTodayAnnotationThread", () => {
    const reply = {
      id: "reply",
      bookId: "EXO",
      chapterNumber: 2,
      verseNumber: 3,
      data: {
        type: "comment",
        html: "<p>Agreed</p>",
        replyTo: "parent",
        replyToUserId: "ana-id",
      },
    } as Annotation;

    type State = Awaited<ReturnType<typeof createTestSeedBibleState>>;

    // Open tabs are saved and restored on load, so one test's tabs would
    // otherwise come back in the next.
    beforeEach(() => {
      localStorage.removeItem(TABS_STORAGE_KEY);
    });

    const selectedTab = (state: State) =>
      state.tabs.tabs.value.find(
        (tab) => tab.id === state.tabs.selectedTabId.value
      )!;

    /** Puts the reader's discover panel below the text, and shows discovered content there or not. */
    const setDiscoverSettings = (state: State, showContent: boolean) => {
      const current = state.settings.settings.value;
      state.settings.settings.value = {
        ...current,
        discoverContentPanelInline: false,
        discoveredContent: { ...current.discoveredContent, showContent },
      };
    };

    it("opens a reply's chapter with its thread unfolded and the reply targeted in Discover", async () => {
      window.history.replaceState(null, "", "/en/AAB/genesis/1");
      const state = await createTestSeedBibleState();
      setDiscoverSettings(state, true);

      openTodayAnnotationThread(state, state.today, reply);

      const tab = selectedTab(state);
      expect(tab.readingState.bookId.value).toBe("EXO");
      expect(tab.readingState.chapterNumber.value).toBe(2);
      expect([...state.annotations.openThreadIds.value]).toEqual(["parent"]);
      expect(state.discover.scrollToAnnotation.value).toEqual({
        bookId: "EXO",
        chapterNumber: 2,
        annotationId: "reply",
        tabId: tab.id,
      });
      expect(tab.readingState.discoverContentPanelInline.value).toBe(true);
    });

    it("opens a note that isn't a reply the same way, unfolding its own thread", async () => {
      window.history.replaceState(null, "", "/en/AAB/genesis/1");
      const state = await createTestSeedBibleState();
      setDiscoverSettings(state, true);
      const note = {
        id: "note",
        bookId: "EXO",
        chapterNumber: 2,
        verseNumber: 3,
        data: { type: "comment", html: "<p>A thought</p>" },
      } as Annotation;

      openTodayAnnotationThread(state, state.today, note);

      const tab = selectedTab(state);
      expect(tab.readingState.chapterNumber.value).toBe(2);
      expect([...state.annotations.openThreadIds.value]).toEqual(["note"]);
      expect(state.discover.scrollToAnnotation.value).toEqual({
        bookId: "EXO",
        chapterNumber: 2,
        annotationId: "note",
        tabId: tab.id,
      });
      expect(tab.readingState.discoverContentPanelInline.value).toBe(true);
    });

    it("targets a reply to a note on the whole chapter, which has no verse", async () => {
      window.history.replaceState(null, "", "/en/AAB/genesis/1");
      const state = await createTestSeedBibleState();
      setDiscoverSettings(state, true);
      const chapterReply = {
        ...reply,
        id: "chapter-reply",
        verseNumber: null,
      } as unknown as Annotation;

      openTodayAnnotationThread(state, state.today, chapterReply);

      const tab = selectedTab(state);
      expect(tab.readingState.bookId.value).toBe("EXO");
      expect(tab.readingState.chapterNumber.value).toBe(2);
      expect([...state.annotations.openThreadIds.value]).toEqual(["parent"]);
      expect(state.discover.scrollToAnnotation.value).toEqual({
        bookId: "EXO",
        chapterNumber: 2,
        annotationId: "chapter-reply",
        tabId: tab.id,
      });
    });

    it("puts the panel beside the note's verse when its chapter is already open", async () => {
      window.history.replaceState(null, "", "/en/AAB/exodus/2");
      const state = await createTestSeedBibleState();
      const [readerTab] = state.tabs.tabs.value;
      setDiscoverSettings(state, true);

      openTodayAnnotationThread(state, state.today, reply);

      expect(state.tabs.tabs.value).toHaveLength(1);
      expect(selectedTab(state).id).toBe(readerTab!.id);
      expect(readerTab!.readingState.discoverContentPanelInline.value).toBe(
        true
      );
    });

    it("opens the chapter in the translation the note was written in", async () => {
      window.history.replaceState(null, "", "/en/AAB/genesis/1");
      const state = await createTestSeedBibleState();
      setDiscoverSettings(state, true);

      openTodayAnnotationThread(state, state.today, {
        ...reply,
        translationId: "BSB",
      });

      expect(selectedTab(state).readingState.translationId.value).toBe("BSB");
    });

    it("opens a note that names no translation in the default one", async () => {
      window.history.replaceState(null, "", "/en/AAB/genesis/1");
      const state = await createTestSeedBibleState();
      setDiscoverSettings(state, true);

      openTodayAnnotationThread(state, state.today, reply);

      expect(selectedTab(state).readingState.translationId.value).toBe(
        state.today.getDefaultTranslation()
      );
    });

    it("opens the Discover popup instead when the compact panel is turned off", async () => {
      window.history.replaceState(null, "", "/en/AAB/genesis/1");
      const state = await createTestSeedBibleState();
      setDiscoverSettings(state, false);

      openTodayAnnotationThread(state, state.today, reply);
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(state.sidebar.isSearchPanelOpen.value).toBe(true);
      expect(window.location.search).toContain("search=open");
      expect(state.discover.view.value).toBeNull();
      expect(
        selectedTab(state).readingState.discoverContentPanelInline.value
      ).toBe(false);
    });

    it("opens full-screen Discover on a phone, even with the compact panel turned on", async () => {
      window.history.replaceState(null, "", "/en/AAB/genesis/1");
      stubViewport(SIDEWAYS_PHONE);
      try {
        const state = await createTestSeedBibleState();
        act(() => state.app.applyViewport());
        setDiscoverSettings(state, true);

        openTodayAnnotationThread(state, state.today, reply);

        expect(state.discover.view.value).toBe("discover");
        expect(state.discover.scrollToAnnotation.value).toMatchObject({
          bookId: "EXO",
          chapterNumber: 2,
          annotationId: "reply",
        });
      } finally {
        restoreViewport();
      }
    });

    it("drops the target when the tab moves to another chapter before Discover shows the note, so it doesn't flash on coming back", async () => {
      window.history.replaceState(null, "", "/en/AAB/genesis/1");
      const state = await createTestSeedBibleState();
      setDiscoverSettings(state, true);

      openTodayAnnotationThread(state, state.today, reply);
      const tab = selectedTab(state);
      await tab.readingState.selectChapter("GEN", 1);

      expect(tab.readingState.chapterNumber.value).toBe(1);
      expect(state.discover.scrollToAnnotation.value).toBeNull();

      await tab.readingState.selectChapter("EXO", 2);

      expect(tab.readingState.chapterNumber.value).toBe(2);
      expect(state.discover.scrollToAnnotation.value).toBeNull();
    });

    it("leaves a later target alone once its own has been replaced", async () => {
      window.history.replaceState(null, "", "/en/AAB/genesis/1");
      const state = await createTestSeedBibleState();
      setDiscoverSettings(state, true);

      openTodayAnnotationThread(state, state.today, reply);
      const tab = selectedTab(state);
      const verseTarget = { bookId: "GEN", chapterNumber: 1, verseNumber: 1 };
      state.discover.scrollToAnnotation.value = verseTarget;
      await tab.readingState.selectChapter("GEN", 1);

      expect(state.discover.scrollToAnnotation.value).toBe(verseTarget);
    });

    it("leaves a note being written open in the Discover pane, so it isn't lost", async () => {
      window.history.replaceState(null, "", "/en/AAB/genesis/1");
      const state = await createTestSeedBibleState();
      setDiscoverSettings(state, false);
      const note = {
        id: "note-being-written",
        bookId: "GEN",
        chapterNumber: 1,
        verseNumber: 1,
        data: { type: "comment", html: "<p>Half a thought</p>" },
      } as Annotation;
      state.annotations.editAnnotation(note);

      openTodayAnnotationThread(state, state.today, reply);

      expect(state.discover.view.value).toBe("create_annotation");
      expect(state.annotations.editingAnnotation.value?.id).toBe(
        "note-being-written"
      );
      const tab = selectedTab(state);
      expect(tab.readingState.bookId.value).toBe("EXO");
      expect([...state.annotations.openThreadIds.value]).toEqual(["parent"]);
      expect(state.discover.scrollToAnnotation.value).toEqual({
        bookId: "EXO",
        chapterNumber: 2,
        annotationId: "reply",
        tabId: tab.id,
      });
    });
  });

  // Removing the pane directly has to clear the open state too, or the toolbar
  // toggle would need two clicks to reopen it.
  it("clears the open state when the pane is closed directly", async () => {
    const state = await createTestSeedBibleState();

    state.today.open();
    await waitFor(() => paneIsOpen(state));

    state.panes.closePane(TODAY_PANE_ID);
    await waitFor(() => state.today.isOpen.value === false);
    expect(paneIsOpen(state)).toBe(false);
  });

  // `todayOpen: "fromUrl"` leaves the URL as the test set it, so these reach
  // the redirect the app applies to a page the server never saw (one the
  // service worker served from its cache).
  it("moves a boot URL with no reading position to the Today page", async () => {
    window.history.replaceState(null, "", "/");

    const state = await createTestSeedBibleState({ todayOpen: "fromUrl" });

    expect(window.location.pathname).toBe("/en/today");
    expect(state.today.isOpen.value).toBe(true);
    expect(paneIsOpen(state)).toBe(true);
  });

  it("moves a legacy ?today=open boot URL to the Today page", async () => {
    window.history.replaceState(null, "", "/en/AAB/exodus/2?today=open");

    const state = await createTestSeedBibleState({ todayOpen: "fromUrl" });

    expect(`${window.location.pathname}${window.location.search}`).toBe(
      "/en/today"
    );
    expect(state.today.isOpen.value).toBe(true);
    expect(paneIsOpen(state)).toBe(true);
  });

  it("stays out of the way when the boot URL already points at a chapter", async () => {
    window.history.replaceState(null, "", "/en/AAB/exodus/2");

    const state = await createTestSeedBibleState({ todayOpen: "fromUrl" });

    expect(state.today.isOpen.value).toBe(false);
    expect(paneIsOpen(state)).toBe(false);
  });

  // Open from construction, with nothing deferred to after mount: the server
  // renders the same URL with Today open, so the client's first render
  // already agrees with it.
  it("is open from construction on the Today page", async () => {
    window.history.replaceState(null, "", "/en/today");

    const state = await createTestSeedBibleState({ todayOpen: "fromUrl" });

    expect(state.today.isOpen.value).toBe(true);
    expect(paneIsOpen(state)).toBe(true);
  });

  // Otherwise a reload would bring the old language back.
  it("moves to the new language's Today page when the UI language changes", async () => {
    const state = await createTestSeedBibleState({ todayOpen: true });
    expect(window.location.pathname).toBe("/en/today");

    await state.i18n.changeLanguage("es");

    await waitFor(() => window.location.pathname === "/es/today");
    expect(paneIsOpen(state)).toBe(true);
    await state.i18n.changeLanguage("en");
  });

  // Reopening must reuse the same component thunk: a fresh one would remount
  // the whole Today tree and throw away its loaded reading history.
  it("keeps a stable component identity across reopens", async () => {
    const state = await createTestSeedBibleState();

    state.today.open();
    await waitFor(() => paneIsOpen(state));
    const first = state.panes.panes.value.find(
      (pane) => pane.id === TODAY_PANE_ID
    )?.component;

    state.today.close();
    await waitFor(() => !paneIsOpen(state));
    state.today.open();
    await waitFor(() => paneIsOpen(state));
    const second = state.panes.panes.value.find(
      (pane) => pane.id === TODAY_PANE_ID
    )?.component;

    expect(second).toBe(first);
  });

  it("does not open Today when the page is a compact embed", async () => {
    const state = await createTestSeedBibleState({ embed: true });

    state.today.open();

    expect(state.today.isOpen.value).toBe(false);
    expect(paneIsOpen(state)).toBe(false);
  });

  it("does not auto-open Today on a bare embed URL", async () => {
    window.history.replaceState(null, "", "/?embed=true");

    const state = await createTestSeedBibleState({
      todayOpen: "fromUrl",
      embed: true,
    });

    expect(state.today.isOpen.value).toBe(false);
    expect(paneIsOpen(state)).toBe(false);
  });
});

describe("Today's Community section", () => {
  const FRIEND = "f00df00d-0000-4000-8000-00000000f00d";
  // People the friends lists know about who aren't friends yet.
  const ASKED_ME = "a5cedace-0000-4000-8000-00000000a5ce";
  const ASKED_BY_ME = "b0b0b0b0-0000-4000-8000-00000000b0b0";

  /** A reading history document holding one finished chapter. */
  const historyDocument = (
    reading: { bookId: string; chapter: number },
    atSeconds: number
  ) => {
    const event = {
      userId: "",
      ...reading,
      start: atSeconds - 60,
      end: atSeconds,
    };
    const events = [{ get: (key: string) => event[key as keyof typeof event] }];
    return {
      getArray: () => ({
        type: { length: events.length, get: (i: number) => events[i] },
      }),
    } as unknown as SharedDocument;
  };

  it("includes friends' reading alongside the user's own, but not people with a request still waiting", async () => {
    const state = await createTestSeedBibleState();
    const nowSeconds = Math.floor(Date.now() / 1000);
    const readings: Record<string, { bookId: string; chapter: number }> = {
      [ME]: { bookId: "JHN", chapter: 3 },
      [FRIEND]: { bookId: "PSA", chapter: 23 },
      [ASKED_ME]: { bookId: "GEN", chapter: 1 },
      [ASKED_BY_ME]: { bookId: "EXO", chapter: 20 },
    };
    const server = fakeSharedPermissions(state.os, () =>
      state.login.userId.peek()
    );
    server.friendsWith(FRIEND);
    server.requestFrom(ASKED_ME);
    server.requestTo(ASKED_BY_ME);
    vi.spyOn(state.os, "getSharedDocument").mockImplementation((async (
      recordName: string
    ) =>
      historyDocument(
        readings[recordName] ?? { bookId: "none", chapter: 0 },
        nowSeconds
      )) as never);
    // Signing in loads saves and settings too; nobody has any here.
    vi.spyOn(state.os, "getData").mockResolvedValue({
      success: false,
      errorCode: "data_not_found",
      errorMessage: "Data not found",
    } as never);
    // Nor any notes, which the feed reads alongside reading history.
    vi.spyOn(state.os, "listAllData").mockResolvedValue({
      success: true,
      items: [],
    });

    await act(async () => {
      state.os.sessionKey.value = formatV1SessionKey(
        ME,
        "session-1",
        "secret-1",
        Date.now() + 1000 * 60 * 60
      );
    });
    try {
      // Waits for the requests too: leaving them out only means something
      // once the app knows about them.
      await waitFor(
        () =>
          state.friends.friendIds.value.includes(FRIEND) &&
          state.friends.incomingRequests.value.some(
            (r) => r.userId === ASKED_ME
          ) &&
          state.friends.outgoingRequests.value.some(
            (r) => r.userId === ASKED_BY_ME
          )
      );

      const feed = await state.today.getCommunityFeed(
        { from: nowSeconds - 3600, to: nowSeconds + 3600 },
        { crossedPaths: true }
      );

      expect(
        feed
          .map((item) =>
            item.type === "reading" ? `${item.userId}:${item.bookId}` : null
          )
          .sort()
      ).toEqual([`${FRIEND}:PSA`, `${ME}:JHN`].sort());
    } finally {
      // Left signed in, the persisted key would sign the next test's state in.
      state.os.sessionKey.value = null;
      localStorage.removeItem("sessionKey");
      vi.restoreAllMocks();
    }
  });

  describe("getCommunityFeed", () => {
    const nowSeconds = Math.floor(Date.now() / 1000);
    const SPAN = { from: nowSeconds - 3600, to: nowSeconds + 3600 };

    const noteRecord = {
      address: "note-1",
      data: {
        id: "note-1",
        bookId: "COL",
        chapterNumber: 3,
        verseNumber: 12,
        data: {
          type: "comment",
          html: "<p>Compassion is listed first.</p>",
          createdAtMs: nowSeconds * 1000,
        },
      },
    };

    let state: Awaited<ReturnType<typeof createTestSeedBibleState>>;
    let server: ReturnType<typeof fakeSharedPermissions>;
    let listAllData: ReturnType<typeof vi.fn>;
    let getSharedDocument: ReturnType<typeof vi.fn>;

    it("reads no reading history when asked for notes only", async () => {
      listAllData.mockResolvedValue({ success: true, items: [noteRecord] });
      await signIn();
      getSharedDocument.mockClear();

      const feed = await state.today.getCommunityFeed(SPAN, {
        crossedPaths: false,
        notesOnly: true,
      });

      expect(feed.map((item) => item.type)).toEqual(["note"]);
      expect(getSharedDocument).not.toHaveBeenCalled();
    });

    const feedTypes = async () =>
      (await state.today.getCommunityFeed(SPAN, { crossedPaths: true })).map(
        (item) => item.type
      );

    const setUp = async () => {
      clearReadingHistoryDocs();
      state = await createTestSeedBibleState();
      server = fakeSharedPermissions(state.os, () => state.login.userId.peek());
      vi.spyOn(state.os, "getData").mockResolvedValue({
        success: false,
        errorCode: "data_not_found",
        errorMessage: "Data not found",
      } as never);
      getSharedDocument = vi
        .spyOn(state.os, "getSharedDocument")
        .mockImplementation((async () =>
          historyDocument({ bookId: "JHN", chapter: 3 }, nowSeconds)) as never);
      listAllData = vi
        .spyOn(state.os, "listAllData")
        .mockResolvedValue({ success: true, items: [noteRecord] });
    };

    beforeEach(setUp);

    afterEach(() => {
      state.os.sessionKey.value = null;
      localStorage.removeItem("sessionKey");
      window.history.replaceState(null, "", "/");
      vi.restoreAllMocks();
    });

    const signIn = async () => {
      await act(async () => {
        state.os.sessionKey.value = formatV1SessionKey(
          ME,
          "session-1",
          "secret-1",
          Date.now() + 1000 * 60 * 60
        );
      });
      await waitFor(() => state.today.communityMembers.value.includes(ME));
      // Signing in sweeps the user's own record for other reasons; only the
      // feed's calls count from here.
      listAllData.mockClear();
      getSharedDocument.mockClear();
    };

    it("shows the user's notes and reading together", async () => {
      await signIn();
      expect((await feedTypes()).sort()).toEqual(["note", "reading"]);
    });

    it("still shows reading when the notes can't be read", async () => {
      await signIn();
      listAllData.mockRejectedValue(new Error("records server down"));
      expect(await feedTypes()).toEqual(["reading"]);
    });

    it("still shows notes when the reading history can't be read", async () => {
      await signIn();
      // Signing in already fetched this year's document for the resume card.
      clearReadingHistoryDocs();
      getSharedDocument.mockRejectedValue(new Error("records server down"));
      expect(await feedTypes()).toEqual(["note"]);
    });

    it("is empty without asking the server when signed out", async () => {
      expect(await feedTypes()).toEqual([]);
      expect(listAllData).not.toHaveBeenCalled();
      expect(getSharedDocument).not.toHaveBeenCalled();
    });

    // Notes have no time-range query, so each fetch sweeps the whole record.
    it("reuses a member's notes when the window changes", async () => {
      await signIn();
      await state.today.getCommunityFeed(SPAN, { crossedPaths: true });
      await state.today.getCommunityFeed(
        { from: SPAN.from - 86400, to: SPAN.to },
        { crossedPaths: true }
      );
      expect(listAllData).toHaveBeenCalledTimes(1);
    });

    it("reads notes afresh each time Today opens, to pick up one just written", async () => {
      await signIn();
      await feedTypes();
      state.today.open();
      await feedTypes();
      expect(listAllData).toHaveBeenCalledTimes(2);
    });

    it("asks for notes again after a failed fetch", async () => {
      await signIn();
      listAllData.mockRejectedValueOnce(new Error("records server down"));
      expect(await feedTypes()).toEqual(["reading"]);
      expect((await feedTypes()).sort()).toEqual(["note", "reading"]);
    });

    it("forgets the feed it kept for a user who signs out", async () => {
      await signIn();
      const feed = state.today.communityFeed;
      feed.showRecent(state.today.communityMembers.peek());
      act(() => {
        feed.historyOpen.value = true;
        feed.kind.value = "notes";
      });

      await act(async () => {
        state.os.sessionKey.value = null;
      });

      expect(feed.historyOpen.value).toBe(false);
      expect(feed.kind.value).toBe("all");
      expect(feed.pager.value).toBeNull();
    });

    // The URL can point the reader's notes at a shared record; the feed's
    // "your notes" must still be the user's own.
    it("shows the user's own notes when the notes are pointed at another record", async () => {
      window.history.replaceState(
        null,
        "",
        "/?annotationRecordKey=group-record"
      );
      await setUp();
      listAllData.mockImplementation(async (recordName: string) => ({
        success: true,
        items:
          recordName === ME
            ? [noteRecord]
            : [{ ...noteRecord, data: { ...noteRecord.data, bookId: "ROM" } }],
      }));
      await signIn();

      const notes = (
        await state.today.getCommunityFeed(SPAN, { crossedPaths: true })
      ).flatMap((item) => (item.type === "note" ? [item.bookId] : []));
      expect(notes).toEqual(["COL"]);
    });

    describe("a friend's notes", () => {
      const friendNote = {
        address: "friend-note",
        data: {
          ...noteRecord.data,
          id: "friend-note",
          bookId: "PSA",
          chapterNumber: 23,
          verseNumber: 1,
        },
      };

      // As the records server answers: only the owner may sweep a record,
      // and a friend's notes are readable by their whole-Bible marker.
      const answerLikeTheServer = (friendNotes: () => Promise<unknown>) => {
        listAllData.mockImplementation(async (recordName: string) => {
          if (recordName !== ME) {
            throw new Error("Error listing data: not_authorized");
          }
          return { success: true, items: [noteRecord] };
        });
        vi.spyOn(state.os, "listAllDataByMarker").mockImplementation((async (
          recordName: string,
          marker: string
        ) =>
          recordName === FRIEND && marker === "publicRead:annotations"
            ? friendNotes()
            : { success: true, items: [] }) as never);
      };

      const signInWithFriend = async () => {
        server.friendsWith(FRIEND);
        await signIn();
        await waitFor(() =>
          state.today.communityMembers.value.includes(FRIEND)
        );
      };

      const noteKeys = (items: CommunityFeedItem[]) =>
        items
          .flatMap((item) =>
            item.type === "note" ? [`${item.userId}:${item.bookId}`] : []
          )
          .sort();

      const feedNotes = async () =>
        noteKeys(
          await state.today.getCommunityFeed(SPAN, { crossedPaths: true })
        );

      it("shows them alongside the user's own", async () => {
        answerLikeTheServer(async () => ({
          success: true,
          items: [friendNote],
        }));
        await signInWithFriend();

        expect(await feedNotes()).toEqual(
          [`${ME}:COL`, `${FRIEND}:PSA`].sort()
        );
      });

      it("reports the user's own notes while a friend's are still loading", async () => {
        let release: (() => void) | undefined;
        answerLikeTheServer(
          () =>
            new Promise((resolve) => {
              release = () => resolve({ success: true, items: [friendNote] });
            })
        );
        await signInWithFriend();
        const reported: string[][] = [];

        const feed = state.today.getCommunityFeed(SPAN, {
          crossedPaths: true,
          onProgress: (items) => reported.push(noteKeys(items)),
        });
        await waitFor(() => release !== undefined && reported.length > 0);

        expect(reported.at(-1)).toEqual([`${ME}:COL`]);
        release!();
        expect(noteKeys(await feed)).toEqual(
          [`${ME}:COL`, `${FRIEND}:PSA`].sort()
        );
      });

      it("costs only that friend's notes when they can't be read", async () => {
        answerLikeTheServer(async () => {
          throw new Error("records server down");
        });
        await signInWithFriend();

        expect(await feedNotes()).toEqual([`${ME}:COL`]);
      });

      it("doesn't wait in full, year after year, on a friend whose reading can't be reached", async () => {
        answerLikeTheServer(async () => ({ success: true, items: [] }));
        await signInWithFriend();
        clearReadingHistoryDocs();
        const asked: { who: string; year: string; timeoutMs: number }[] = [];
        getSharedDocument.mockImplementation((async (
          who: string,
          _name: string,
          year: string,
          { timeoutMs }: { timeoutMs: number }
        ) => {
          asked.push({ who, year, timeoutMs });
          throw new Error("Timeout has occurred");
        }) as never);
        const midYear = (year: number) => {
          const from = Date.UTC(year, 5, 1) / 1000;
          return { from, to: from + 3600 };
        };
        const read = async (year: number) => {
          asked.length = 0;
          await state.today.getCommunityFeed(midYear(year), {
            crossedPaths: false,
          });
          return asked.filter(({ who }) => who === FRIEND);
        };

        const [first] = await read(2024);
        // Another year may still be there, so it's asked for, but briefly.
        const [older] = await read(2023);
        expect(older!.timeoutMs).toBeLessThan(first!.timeoutMs);
        expect(await read(2024)).toEqual([]);
        // The user's own is still asked for in full.
        expect(asked).toEqual([
          { who: ME, year: "2024", timeoutMs: first!.timeoutMs },
        ]);

        state.today.open();
        await waitFor(() => state.today.isOpen.value);
        expect(await read(2024)).toEqual([first]);
      });

      // Older years are fetched one after another, so asking again for each
      // would add up the waits on a friend whose read hangs.
      it("asks once for a friend whose read fails, until Today next opens", async () => {
        const friendNotes = vi.fn(async () => {
          throw new Error("records server down");
        });
        answerLikeTheServer(friendNotes);
        await signInWithFriend();
        friendNotes.mockClear();

        await feedNotes();
        await feedNotes();
        expect(friendNotes).toHaveBeenCalledTimes(1);

        friendNotes.mockResolvedValue({
          success: true,
          items: [friendNote],
        } as never);
        state.today.open();
        await waitFor(() => state.today.isOpen.value);
        expect(await feedNotes()).toEqual(
          [`${ME}:COL`, `${FRIEND}:PSA`].sort()
        );
      });

      // Coming back to Today reads everyone again. A friend whose read fails
      // then (a timeout, the server refusing) keeps the notes already shown,
      // and the rest of the feed still comes in fresh.
      it("keeps the notes it last read for a friend whose next read fails", async () => {
        let failing = false;
        answerLikeTheServer(async () => {
          if (failing) throw new Error("records server down");
          return { success: true, items: [friendNote] };
        });
        await signInWithFriend();
        expect(await feedNotes()).toEqual(
          [`${ME}:COL`, `${FRIEND}:PSA`].sort()
        );

        failing = true;
        const newNote = {
          address: "new-note",
          data: { ...noteRecord.data, id: "new-note", bookId: "ROM" },
        };
        listAllData.mockImplementation(async (recordName: string) => {
          if (recordName !== ME) {
            throw new Error("Error listing data: not_authorized");
          }
          return { success: true, items: [noteRecord, newNote] };
        });
        state.today.open();
        await waitFor(() => state.today.isOpen.value);

        expect(await feedNotes()).toEqual(
          [`${ME}:COL`, `${ME}:ROM`, `${FRIEND}:PSA`].sort()
        );
      });

      it("doesn't keep a friend's last-read notes past a sign-out", async () => {
        let failing = false;
        answerLikeTheServer(async () => {
          if (failing) throw new Error("records server down");
          return { success: true, items: [friendNote] };
        });
        await signInWithFriend();
        expect(await feedNotes()).toEqual(
          [`${ME}:COL`, `${FRIEND}:PSA`].sort()
        );

        failing = true;
        await act(async () => {
          state.os.sessionKey.value = null;
        });
        await waitFor(() => state.today.communityMembers.value.length === 0);
        await signInWithFriend();

        expect(await feedNotes()).toEqual([`${ME}:COL`]);
      });

      // More friends than reads run at once, so the last one waits its turn.
      describe("with a read waiting its turn", () => {
        const FRIENDS = [1, 2, 3, 4, 5].map(
          (n) => `f00df00d-0000-4000-8000-00000000000${n}`
        );
        const LAST = FRIENDS[FRIENDS.length - 1]!;

        /**
         * Asks for the feed, as a COMMUNITY card on screen does, with every
         * friend's notes read held open. Returns the friends whose notes were
         * asked for, a way to take the card off the screen, and a way to let
         * the held reads finish. Today itself stays closed unless a test opens
         * it: the card is what counts.
         */
        const openFeedWithReadsHeld = async (
          onProgress?: (items: CommunityFeedItem[]) => void
        ) => {
          const asked: string[] = [];
          const held: (() => void)[] = [];
          let holding = true;
          vi.spyOn(state.os, "listAllDataByMarker").mockImplementation(((
            recordName: string,
            marker: string
          ) => {
            if (marker !== "publicRead:annotations") {
              return Promise.resolve({ success: true, items: [] });
            }
            asked.push(recordName);
            if (!holding) {
              return Promise.resolve({ success: true, items: [] });
            }
            return new Promise((resolve) =>
              held.push(() => resolve({ success: true, items: [] }))
            );
          }) as never);
          FRIENDS.forEach((id) => server.friendsWith(id));
          const stopShowing = state.today.communityFeed.beginShowing();
          await signIn();
          await waitFor(() =>
            FRIENDS.every((id) =>
              state.today.communityMembers.value.includes(id)
            )
          );
          const feed = state.today.getCommunityFeed(SPAN, {
            crossedPaths: true,
            ...(onProgress ? { onProgress } : {}),
          });
          await waitFor(() => asked.length === FRIENDS.length - 1);
          /** Lets the held reads finish, and says how the feed ended. */
          const release = async () => {
            holding = false;
            while (held.length > 0) held.shift()!();
            return feed.then(
              () => "complete",
              (error: unknown) => error
            );
          };
          return { asked, stopShowing, release };
        };

        it("drops it when the card leaves the screen first", async () => {
          const { asked, stopShowing, release } = await openFeedWithReadsHeld();

          stopShowing();
          const ended = await release();

          expect(asked).not.toContain(LAST);
          // Not a feed with that friend's notes quietly left out, which the
          // kept feed would go on showing after coming back.
          expect(ended).toBeInstanceOf(SkippedFriendRead);

          // Never sent, so unlike a failed read it's asked for next time.
          state.today.communityFeed.beginShowing();
          await state.today.getCommunityFeed(SPAN, { crossedPaths: true });
          expect(asked).toContain(LAST);
        });

        // A partial feed arriving after it failed would replace whatever
        // was shown since.
        it("reports nothing more once it has failed", async () => {
          let releaseMine: () => void = () => {};
          listAllData.mockImplementation((recordName: string) =>
            recordName === ME
              ? new Promise((resolve) => {
                  releaseMine = () =>
                    resolve({ success: true, items: [noteRecord] });
                })
              : Promise.reject(new Error("Error listing data: not_authorized"))
          );
          const reported: CommunityFeedItem[][] = [];
          const { stopShowing, release } = await openFeedWithReadsHeld(
            (items) => reported.push(items)
          );

          stopShowing();
          expect(await release()).toBeInstanceOf(SkippedFriendRead);
          const reportedBeforeFailing = reported.length;
          // The user's own notes, still on their way, arrive after it failed.
          releaseMine();
          await new Promise((resolve) => setTimeout(resolve, 0));

          expect(reported).toHaveLength(reportedBeforeFailing);
        });

        // The Today layout editor's preview shows the card with Today
        // closed; its friends' notes are still wanted there.
        it("still makes it while the card is on screen, with Today closed", async () => {
          const { asked, release } = await openFeedWithReadsHeld();

          expect(state.today.isOpen.value).toBe(false);
          expect(await release()).toBe("complete");
          expect(asked).toContain(LAST);
        });
      });
    });
  });
});

describe("Today's verse of the day", () => {
  const VERSES_URL = makeUrl("/api/d/verse-of-the-day/verses.json");

  // Points the app at the endpoint the mocked responses are keyed by.
  beforeEach(() => {
    window.history.replaceState(null, "", "/?useFreeBibleAPI");
  });

  /** The dataset with a single entry, so whichever day is asked, it's picked. */
  const datasetWith = (verse: {
    book: string;
    chapter: number;
    verse: number;
    endVerse?: number;
  }) =>
    createResponse({
      dataset: { id: "verse-of-the-day" },
      verses: [{ ...verse, categories: ["hope"] }],
    });

  it("returns the day's verse with its text in the requested translation", async () => {
    const state = await createTestSeedBibleState({
      responses: {
        ...createDefaultManagerResponseMap(),
        [VERSES_URL]: datasetWith({ book: "GEN", chapter: 1, verse: 2 }),
      },
    });

    const verse = await state.today.getVerseOfTheDay("2026-10-30", "AAB");

    expect(verse).toEqual({
      bookId: "GEN",
      chapter: 1,
      verse: 2,
      translationId: "AAB",
      translationShortName: "AAB",
      text: "Verse 2",
    });
  });

  // A short name that differs from the id, so reading the id back can't pass.
  it("names the translation by its short name", async () => {
    const chapter = makeChapter(aabBooks, "GEN", 1);
    const state = await createTestSeedBibleState({
      responses: {
        ...createDefaultManagerResponseMap(),
        [makeUrl("/api/AAB/GEN/1.json")]: createResponse({
          ...chapter,
          translation: { ...chapter.translation, shortName: "AncAB" },
        }),
        [VERSES_URL]: datasetWith({ book: "GEN", chapter: 1, verse: 1 }),
      },
    });

    const verse = await state.today.getVerseOfTheDay("2026-10-30", "AAB");

    expect(verse?.translationShortName).toBe("AncAB");
  });

  it("joins the text of every verse in a passage", async () => {
    const state = await createTestSeedBibleState({
      responses: {
        ...createDefaultManagerResponseMap(),
        [VERSES_URL]: datasetWith({
          book: "GEN",
          chapter: 1,
          verse: 1,
          endVerse: 2,
        }),
      },
    });

    const verse = await state.today.getVerseOfTheDay("2026-10-30", "AAB");

    expect(verse?.endVerse).toBe(2);
    expect(verse?.text).toBe("Verse 1 Verse 2");
  });

  it("returns null when the translation doesn't have the verse", async () => {
    const state = await createTestSeedBibleState({
      responses: {
        ...createDefaultManagerResponseMap(),
        [VERSES_URL]: datasetWith({ book: "GEN", chapter: 1, verse: 31 }),
      },
    });

    expect(await state.today.getVerseOfTheDay("2026-10-30", "AAB")).toBeNull();
  });

  it("rejects when the dataset can't be fetched", async () => {
    const state = await createTestSeedBibleState({
      responses: {
        ...createDefaultManagerResponseMap(),
        [VERSES_URL]: createResponse({}, 500, "Internal Server Error"),
      },
    });

    await expect(
      state.today.getVerseOfTheDay("2026-10-30", "AAB")
    ).rejects.toThrow("Status: 500");
  });
});
