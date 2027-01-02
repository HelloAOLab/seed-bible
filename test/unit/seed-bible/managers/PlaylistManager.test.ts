// @vitest-environment jsdom
import { createI18nManager } from "@packages/seed-bible/seed-bible/i18n";
import { I18nProvider } from "@packages/seed-bible/seed-bible/i18n/I18nManager";
import { FRIEND_READ_TIMEOUT_MS } from "@packages/seed-bible/seed-bible/managers/friendContentFreshness";
import {
  CasualOSManager,
  createModalManager,
  createNavigationManager,
} from "@packages/seed-bible/seed-bible/managers";
import {
  createBibleReadingExtensionManager,
  type ReadingExtensionRuntime,
} from "@packages/seed-bible/seed-bible/managers/BibleReadingExtensionManager";
import {
  PlaylistItem,
  PlaylistSchema,
  PlaylistPlayHistorySchema,
  createPlaylistManager,
  type StartPlayingOptions,
  comparePassages,
  withComparePassages,
  createPlayingState,
  expandCrossChapterItem,
  groupVersesIntoPlaylistItems,
  formatPlaylistPlayDurationMs,
  groupPlaylistPlayHistoryByDay,
  isPlaylistPlayHistoryComplete,
  playlistPlayHistoryDayKind,
  playlistPlayHistoryPercent,
  retainPlaylistPlayHistory,
  MAX_PLAYLIST_PLAY_HISTORY,
  NOTE_CLOSED_HIGHLIGHT_MS,
  type Playlist,
  type PlaylistItemData,
  type PlaylistPlayHistory,
  type PlaylistPageSeed,
  type PlaylistReadingData,
  type PlaylistReadingExtensionInstance,
  type SimplePlaylist,
} from "@packages/seed-bible/seed-bible/managers/PlaylistManager";
import { readingPlanDayPlaylist } from "@packages/seed-bible/seed-bible/managers/BibleToolsManager";
import type { LoadedCustomizationLookup } from "@packages/seed-bible/seed-bible/managers/customizationLookup";
import { parseCustomization } from "@packages/seed-bible/seed-bible/managers/customizationModel";
import type { IdentifiedLocalChatContext } from "@packages/seed-bible/seed-bible/managers/ChatsManager";
import type { TranslationBookChapter } from "@packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";
import type { VerseRef } from "@packages/seed-bible/seed-bible/managers/BibleDataManager";
import type { BibleSelectedVerse } from "@packages/seed-bible/seed-bible/managers/BibleReadingManager";
import { createDiscoverManager } from "@packages/seed-bible/seed-bible/managers/DiscoverManager";
import { createAudioPlaybackManager } from "@packages/seed-bible/seed-bible/managers/AudioPlaybackManager";
import type { AudioPlaybackController } from "@packages/seed-bible/seed-bible/managers/AudioPlaybackManager";
import { ModalHost } from "@packages/seed-bible/seed-bible/components/ModalHost/ModalHost";
import { computed, effect, signal, type Signal } from "@preact/signals";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { stubPageVisibility } from "../testUtils/pageVisibility";
import { forgetPlaylistDrafts } from "../testUtils/createTestSeedBibleState";
import {
  readPlaylistDraft,
  writePlaylistDraft,
} from "@packages/seed-bible/seed-bible/managers/PlaylistDrafts";
import type { Mock } from "vitest";
import { CONTENT_PLAYLIST_DRAFT_MARKER } from "@packages/seed-bible/seed-bible/managers/customContent/schema";
import { injectNativeAppConfig } from "../testUtils/nativeAppConfig";
import type { ReaderTab } from "@packages/seed-bible/seed-bible/managers/TabsManager";

const START_MS = Date.UTC(2026, 5, 17, 13, 45, 0);
const MARKER = "publicRead:playlists";
const HISTORY_MARKER = "publicRead:playlistPlayHistory";

function makePlaylist(overrides: Partial<Playlist> = {}): Playlist {
  return PlaylistSchema.parse({
    id: "playlist-1",
    recordName: "user-1",
    authorUserId: "user-1",
    title: "My Playlist",
    description: null,
    items: [],
    createdAtMs: START_MS,
    updatedAtMs: START_MS,
    ...overrides,
  });
}

function makeHistory(
  overrides: Partial<PlaylistPlayHistory> = {}
): PlaylistPlayHistory {
  return PlaylistPlayHistorySchema.parse({
    id: "playlist_history_1",
    recordName: "user-1",
    userId: "user-1",
    playlistId: "playlist-1",
    playlistRecordName: "user-1",
    playlistTitle: "My Playlist",
    playlistDescription: null,
    previousHistoryId: null,
    totalSteps: 2,
    currentStep: 0,
    lastItem: { type: "html", html: "<p>hi</p>" },
    startedAtMs: START_MS,
    endedAtMs: null,
    durationMs: 0,
    createdAtMs: START_MS,
    updatedAtMs: START_MS,
    ...overrides,
  });
}

describe("Playlist schemas", () => {
  it("parses each playlist item variant", () => {
    expect(() =>
      PlaylistItem.parse({
        type: "bible-verse",
        ref: { bookId: "GEN", chapter: 1, verse: 1 },
      })
    ).not.toThrow();
    expect(() =>
      PlaylistItem.parse({ type: "html", html: "<p>hi</p>" })
    ).not.toThrow();
    expect(() =>
      PlaylistItem.parse({ type: "link", url: "https://example.com" })
    ).not.toThrow();
  });

  it("keeps a question step's hint and answer when it's saved and loaded", () => {
    const question = {
      type: "html",
      html: "<p>Where is God?</p>",
      question: { hint: "Look back", answer: "Everywhere" },
    };
    expect(PlaylistItem.parse(question)).toEqual(question);
  });

  it("rejects an unknown item type and a malformed link", () => {
    expect(() => PlaylistItem.parse({ type: "nope" })).toThrow();
    expect(() =>
      PlaylistItem.parse({ type: "link", url: "not-a-url" })
    ).toThrow();
  });

  it("parses a playlist carrying items of mixed types", () => {
    const playlist = makePlaylist({
      items: [
        { type: "bible-verse", ref: { bookId: "JHN", chapter: 3, verse: 16 } },
        { type: "link", url: "https://example.com" },
      ],
    });
    expect(playlist.items).toHaveLength(2);
  });

  it("parses a playlist without a cover image (legacy records)", () => {
    const playlist = PlaylistSchema.parse({
      id: "playlist-1",
      recordName: "user-1",
      authorUserId: "user-1",
      title: "My Playlist",
      description: null,
      items: [],
      createdAtMs: START_MS,
      updatedAtMs: START_MS,
    });
    expect(playlist.heroImageUrl).toBeUndefined();
  });

  it("parses a playlist with a cover image", () => {
    const playlist = makePlaylist({
      heroImageUrl: "https://example.com/cover.jpg",
    });
    expect(playlist.heroImageUrl).toBe("https://example.com/cover.jpg");
  });

  it("rejects a cover image that is not a URL", () => {
    expect(() =>
      makePlaylist({ heroImageUrl: "not-a-url" as unknown as string })
    ).toThrow();
  });
});

describe("playlist play history helpers", () => {
  it("computes percent complete from the current step", () => {
    expect(playlistPlayHistoryPercent({ currentStep: 0, totalSteps: 4 })).toBe(
      0.25
    );
    expect(playlistPlayHistoryPercent({ currentStep: 3, totalSteps: 4 })).toBe(
      1
    );
    expect(playlistPlayHistoryPercent({ currentStep: -1, totalSteps: 0 })).toBe(
      0
    );
  });

  it("treats the last queue index as complete", () => {
    expect(
      isPlaylistPlayHistoryComplete({ currentStep: 2, totalSteps: 3 })
    ).toBe(true);
    expect(
      isPlaylistPlayHistoryComplete({ currentStep: 1, totalSteps: 3 })
    ).toBe(false);
  });

  it("formats wall-clock durations", () => {
    expect(formatPlaylistPlayDurationMs(5_000)).toBe("5s");
    expect(formatPlaylistPlayDurationMs(65_000)).toBe("1m 5s");
    expect(formatPlaylistPlayDurationMs(3_661_000)).toBe("1h 1m");
  });

  it("keeps one newest session per playlist, capped", () => {
    const older = makeHistory({
      id: "h-old",
      playlistId: "p1",
      startedAtMs: START_MS,
    });
    const newer = makeHistory({
      id: "h-new",
      playlistId: "p1",
      startedAtMs: START_MS + 10_000,
    });
    const other = makeHistory({
      id: "h-other",
      playlistId: "p2",
      startedAtMs: START_MS + 5_000,
    });
    expect(
      retainPlaylistPlayHistory([older, newer, other]).map((e) => e.id)
    ).toEqual(["h-new", "h-other"]);

    const many = Array.from({ length: MAX_PLAYLIST_PLAY_HISTORY + 5 }, (_, i) =>
      makeHistory({
        id: `h-${i}`,
        playlistId: `playlist-${i}`,
        startedAtMs: START_MS + i,
      })
    );
    const retained = retainPlaylistPlayHistory(many);
    expect(retained).toHaveLength(MAX_PLAYLIST_PLAY_HISTORY);
    expect(retained[0]!.id).toBe(`h-${MAX_PLAYLIST_PLAY_HISTORY + 4}`);
    expect(retained.at(-1)!.id).toBe("h-5");
  });

  it("groups the latest play of each playlist by calendar day", () => {
    const today = makeHistory({
      id: "h-today",
      playlistId: "p-today",
      startedAtMs: Date.UTC(2026, 5, 17, 13, 45, 0),
    });
    const yesterday = makeHistory({
      id: "h-yesterday",
      playlistId: "p-yesterday",
      startedAtMs: Date.UTC(2026, 5, 16, 8, 0, 0),
    });
    const older = makeHistory({
      id: "h-older",
      playlistId: "p-older",
      startedAtMs: Date.UTC(2026, 5, 10, 12, 0, 0),
    });
    const groups = groupPlaylistPlayHistoryByDay(
      [older, today, yesterday],
      "UTC"
    );
    expect(groups.map((g) => g.dayKey)).toEqual([
      "2026-06-17",
      "2026-06-16",
      "2026-06-10",
    ]);
    expect(groups[0]!.entries.map((e) => e.id)).toEqual(["h-today"]);
    expect(
      playlistPlayHistoryDayKind(
        "2026-06-17",
        Date.UTC(2026, 5, 17, 18, 0, 0),
        "UTC"
      )
    ).toBe("today");
    expect(
      playlistPlayHistoryDayKind(
        "2026-06-16",
        Date.UTC(2026, 5, 17, 18, 0, 0),
        "UTC"
      )
    ).toBe("yesterday");
    expect(
      playlistPlayHistoryDayKind(
        "2026-06-10",
        Date.UTC(2026, 5, 17, 18, 0, 0),
        "UTC"
      )
    ).toBe("date");
  });
});

type LoginArg = Parameters<typeof createPlaylistManager>[1];
type TabsArg = Parameters<typeof createPlaylistManager>[2];
type ChatsArg = Parameters<typeof createPlaylistManager>[9];
type TabArg = ReaderTab | null;

/** A minimal `ChatsManager` fake exposing just the context registration surface. */
function makeChats(): {
  chats: ChatsArg;
  addContext: Mock;
  removeContext: Mock;
} {
  const addContext = vi.fn();
  const removeContext = vi.fn();
  const chats = { addContext, removeContext } as unknown as ChatsArg;
  return { chats, addContext, removeContext };
}

/**
 * The reading-extension registry shared by the fake reading states and the
 * manager under test, so enabling the "playlist" extension on a tab resolves
 * the definition the manager registered. Set in the `createPlaylistManager`
 * `beforeEach`; unused by the standalone `createPlayingState` tests.
 */
let sharedReadingExtensionManager:
  | ReturnType<typeof createBibleReadingExtensionManager>
  | undefined;

/**
 * Builds a fake reading state that actually enables/disables reading
 * extensions (via {@link sharedReadingExtensionManager}), so `manager.playing`
 * — which now derives from the tab's enabled "playlist" runtime — resolves.
 * Also provides the stubs `createPlayingState`'s navigation effect touches.
 */
function makeReadingState(
  selectTranslationAndChapter: Mock,
  translationId = "BSB"
) {
  const runtimes = signal(new Map<string, ReadingExtensionRuntime>());
  const self: any = {
    selectTranslationAndChapter,
    translationId: signal(translationId),
    // `setState` compares the current item's ref against these to decide whether
    // a re-navigation is needed when the step is unchanged.
    bookId: signal<string | null>(null),
    chapterNumber: signal<number>(1),
    // `navigateToCurrentItem` reads this to resolve a `toEndOfChapter`
    // fragment's real end verse; defaults to null (unloaded), settable per
    // test via `tab.readingState.chapterData.value = {...}`.
    chapterData: signal<TranslationBookChapter | null>(null),
    // The playlist editor picks a scripture step's verses from these.
    selectedVerses: signal<BibleSelectedVerse[]>([]),
    clearSelectedVerses: vi.fn(() => {
      self.selectedVerses.value = [];
    }),
    decorateVerses: vi.fn(() => "decoration-1"),
    removeDecoration: vi.fn(),
    requestUrlUpdate: vi.fn(),
    enabledExtensions: computed(() => Array.from(runtimes.value.values())),
    isExtensionEnabled: (id: string) => runtimes.value.has(id),
    enableExtension: (id: string, data?: unknown) => {
      const existing = runtimes.value.get(id);
      if (existing) {
        if (data !== undefined) {
          existing.data.value = data;
        }
        return;
      }
      const definition = sharedReadingExtensionManager?.getReadingExtension(id);
      if (!definition) {
        return;
      }
      const dataSignal = signal<unknown>(data);
      const instance = definition.activate({
        readingState: self,
        data: dataSignal,
        isShared: signal(false),
      });
      const next = new Map(runtimes.value);
      next.set(id, { id, definition, instance, data: dataSignal });
      runtimes.value = next;
    },
    disableExtension: (id: string) => {
      const runtime = runtimes.value.get(id);
      if (!runtime) {
        return;
      }
      runtime.instance.dispose?.();
      const next = new Map(runtimes.value);
      next.delete(id);
      runtimes.value = next;
    },
  };
  return self;
}

/** Builds a mock reader tab whose reading state records navigation calls. */
function makeTab(
  id: string,
  selectTranslationAndChapter: Mock,
  translationId = "BSB"
): NonNullable<TabArg> {
  return {
    id,
    title: id,
    readingState: makeReadingState(selectTranslationAndChapter, translationId),
    sharedSession: null,
  } as unknown as NonNullable<TabArg>;
}

/** Builds a mock TabsManager with a single, selected tab. */
function makeTabs(tab: NonNullable<TabArg>): TabsArg {
  return {
    tabs: signal([tab]),
    selectedTabId: signal(tab.id),
    leaveStaticPage: vi.fn(),
  } as unknown as TabsArg;
}

/**
 * Builds a mock reader tab along with directly-referenceable
 * `enableExtension`/`disableExtension` mocks, for tests asserting on those
 * calls specifically (mirrors `makeTab`, which doesn't expose them directly).
 */
function makeTabWithExtensionMocks(
  id: string,
  selectTranslationAndChapter: Mock
): {
  tab: NonNullable<TabArg>;
  enableExtension: Mock;
  disableExtension: Mock;
} {
  const readingState = makeReadingState(selectTranslationAndChapter);
  // Wrap the real enable/disable so tests can assert on the calls while the
  // extension still actually activates (which is what `manager.playing` reads).
  const realEnable = readingState.enableExtension;
  const realDisable = readingState.disableExtension;
  const enableExtension = vi.fn((extId: string, data?: unknown) =>
    realEnable(extId, data)
  );
  const disableExtension = vi.fn((extId: string) => realDisable(extId));
  readingState.enableExtension = enableExtension;
  readingState.disableExtension = disableExtension;
  const tab = {
    id,
    title: id,
    readingState,
    sharedSession: null,
  } as unknown as NonNullable<TabArg>;
  return { tab, enableExtension, disableExtension };
}

/** The record a test branding's content library is stored in. */
const LIBRARY_RECORD = "content_1";

/** A Custom Branding record, as its content library's playlists point at it. */
function brandingRecord(name: string, contentRecordName = LIBRARY_RECORD) {
  return {
    id: "customization_1",
    name,
    contentRecordName,
    variants: [
      {
        id: "variant-1",
        name: "Light",
        baseTheme: "light",
        themes: {},
        highlightColors: {},
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    defaultVariantId: "variant-1",
    logoUrl: null,
    icons: {},
    createdAt: 1,
    updatedAt: 1,
  };
}

describe("createPlaylistManager", () => {
  let recordDataMock: Mock;
  let listDataByMarkerMock: Mock;
  let listAllDataByMarkerMock: Mock;
  let getDataMock: Mock;
  let eraseDataMock: Mock;
  let recordFileMock: Mock;
  let loginMock: Mock;
  let getLinkPreviewMock: Mock;
  let selectTranslationAndChapterMock: Mock;
  let warnSpy: Mock;
  let errorSpy: Mock;
  let userId: ReturnType<typeof signal<string | null>>;

  const flush = async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  };

  /**
   * The `navigation`/`readingExtensionManager` instances used by the most
   * recent `makeManager()` call, for tests that need to reach into URL sync
   * or the registered extension without changing every existing call site.
   */
  let lastNavigation: ReturnType<typeof createNavigationManager>;
  /**
   * Every navigation a test made, torn down after it. Each one's manager
   * follows the URL (the editor's place is kept there), so one left over from
   * an earlier test would answer this test's URL with its own.
   */
  const liveNavigations: ReturnType<typeof createNavigationManager>[] = [];
  let lastReadingExtensionManager: ReturnType<
    typeof createBibleReadingExtensionManager
  >;
  /** The fake `ChatsManager`'s `addContext`/`removeContext` spies from the most recent `makeManager()` call. */
  /** The `ModalManager` from the most recent `makeManager()` call. */
  let lastModals: ReturnType<typeof createModalManager>;
  let lastI18n: ReturnType<typeof createI18nManager>;
  /** The manager the most recent `makeManager()` call made. */
  let lastManager: ReturnType<typeof createPlaylistManager>;
  /** The phone/desktop switch from the most recent `makeManager()` call. */
  let lastIsMobile: ReturnType<typeof signal<boolean>>;
  let lastChatsAddContext: Mock;
  let lastChatsRemoveContext: Mock;
  let lastAudioPlayback: ReturnType<typeof createAudioPlaybackManager>;
  /** The Discover manager, holding the inline player, from the most recent `makeManager()` call. */
  let lastDiscover: ReturnType<typeof createDiscoverManager>;

  const makeManager = (
    id: string | null = "user-1",
    tabsManager?: TabsArg,
    initialHref?: string,
    initialPlaylistPageSeed?: PlaylistPageSeed,
    pickChapter?: (onPick: (bookId: string, chapter: number) => void) => void,
    findLoadedCustomization?: LoadedCustomizationLookup
  ) => {
    userId = signal<string | null>(id);
    const os = CasualOSManager();
    Object.assign(os, {
      recordData: recordDataMock,
      // The server always says how many records a listing holds. A mocked
      // page that leaves the total out stands for the whole listing.
      listDataByMarker: async (...args: unknown[]) => {
        const page = await listDataByMarkerMock(...args);
        return page?.success && page.totalCount === undefined
          ? { ...page, totalCount: page.items.length }
          : page;
      },
      listAllDataByMarker: listAllDataByMarkerMock,
      getData: getDataMock,
      eraseData: eraseDataMock,
      recordFile: recordFileMock,
    });
    const login = { userId, login: loginMock } as unknown as LoginArg;
    // Stubbed on the SDK client (a proxy, so assigned rather than spied on)
    // so OsManager's own link preview handling still runs.
    (os.client as unknown as { getLinkPreview: unknown }).getLinkPreview =
      getLinkPreviewMock;
    const tabs =
      tabsManager ??
      makeTabs(makeTab("tab-1", selectTranslationAndChapterMock));
    const navigation = createNavigationManager(
      initialHref ? { initialHref } : undefined
    );
    liveNavigations.push(navigation);
    const isMobile = signal(false);
    lastIsMobile = isMobile;
    const modals = createModalManager();
    lastModals = modals;
    const i18n = createI18nManager(navigation, ["en"]);
    lastI18n = i18n;
    // Reuse the registry the fake reading states share, so the extension the
    // manager registers is the one those tabs can enable.
    const readingExtensionManager = sharedReadingExtensionManager!;
    const { chats, addContext, removeContext } = makeChats();
    lastNavigation = navigation;
    lastReadingExtensionManager = readingExtensionManager;
    const discover = createDiscoverManager({ modals: createModalManager() });
    lastDiscover = discover;
    lastChatsAddContext = addContext;
    lastChatsRemoveContext = removeContext;
    const audioPlayback = createAudioPlaybackManager();
    lastAudioPlayback = audioPlayback;
    lastManager = createPlaylistManager(
      os,
      login,
      tabs,
      navigation,
      isMobile,
      modals,
      i18n,
      readingExtensionManager,
      discover,
      chats,
      audioPlayback,
      initialPlaylistPageSeed,
      { pickChapter, findLoadedCustomization }
    );
    return lastManager;
  };

  beforeEach(() => {
    recordDataMock = vi.fn().mockResolvedValue(undefined);
    listDataByMarkerMock = vi
      .fn()
      .mockResolvedValue({ success: true, items: [] });
    listAllDataByMarkerMock = vi
      .fn()
      .mockResolvedValue({ success: true, items: [] });
    getDataMock = vi.fn().mockResolvedValue({ success: true, data: null });
    eraseDataMock = vi.fn().mockResolvedValue({ success: true });
    recordFileMock = vi.fn().mockResolvedValue({
      success: true,
      url: "https://example.com/hero.jpg",
    });
    loginMock = vi.fn().mockResolvedValue(null);
    getLinkPreviewMock = vi.fn().mockResolvedValue({
      success: false,
      errorCode: "not_supported",
      errorMessage: "Link previews are not supported.",
    });
    selectTranslationAndChapterMock = vi.fn().mockResolvedValue(undefined);
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    sharedReadingExtensionManager = createBibleReadingExtensionManager();
  });

  afterEach(() => {
    warnSpy.mockRestore();
    errorSpy.mockRestore();
    // Newest first: each wraps the history methods of the one before it.
    for (const navigation of liveNavigations.splice(0).reverse()) {
      navigation.dispose();
    }
    // Clear the path and query params written by URL sync (a playlist's page
    // path, playback params) so they don't leak into the next test's initial
    // navigation state.
    window.history.replaceState(null, "", "/");
    forgetPlaylistDrafts();
  });

  it("syncs the user's playlists on creation", async () => {
    const playlist = makePlaylist();
    listDataByMarkerMock.mockResolvedValue({
      success: true,
      items: [{ data: playlist }],
    });

    const manager = makeManager("user-1");
    await flush();

    expect(listDataByMarkerMock).toHaveBeenCalledWith(
      "user-1",
      MARKER,
      undefined
    );
    expect(manager.userPlaylists.value).toEqual([playlist]);
  });

  describe("a playlist record that doesn't match the schema", () => {
    // Missing its items, so it can't be read as a playlist.
    const invalid = { id: "playlist_bad", recordName: "user-1", title: "Bad" };

    it("is skipped, and the user's other playlists still load", async () => {
      const first = makePlaylist({ id: "playlist_a" });
      const second = makePlaylist({ id: "playlist_b" });
      listDataByMarkerMock.mockResolvedValue({
        success: true,
        items: [
          { address: "playlist_a", data: first },
          { address: "playlist_bad", data: invalid },
          { address: "playlist_b", data: second },
        ],
      });

      const manager = makeManager("user-1");
      await flush();

      expect(manager.userPlaylists.value).toEqual([first, second]);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining("user-1/playlist_bad"),
        expect.anything()
      );
    });

    it("is skipped, and a friend's other playlists still load", async () => {
      const manager = makeManager("user-1");
      await flush();
      const friendPlaylist = makePlaylist({
        id: "playlist_friend",
        recordName: "friend-user",
      });
      listDataByMarkerMock.mockResolvedValue({
        success: true,
        items: [
          { address: "playlist_bad", data: invalid },
          { address: "playlist_friend", data: friendPlaylist },
        ],
      });

      const view = manager.getUserPlaylists("friend-user");

      await vi.waitFor(() => expect(view.value).toEqual([friendPlaylist]));
    });

    it("leaves an empty list when none of them match", async () => {
      listDataByMarkerMock.mockResolvedValue({
        success: true,
        items: [{ address: "playlist_bad", data: invalid }],
      });

      const manager = makeManager("user-1");
      await flush();

      expect(manager.userPlaylists.value).toEqual([]);
    });
  });

  describe("clearHeroImage", () => {
    const COVER = "https://example.com/cover.jpg";
    const OTHER_COVER = "https://example.com/other.jpg";

    it("saves each playlist using the cover without it and updates the list", async () => {
      const withCover = makePlaylist({ id: "p-1", heroImageUrl: COVER });
      const other = makePlaylist({ id: "p-2", heroImageUrl: OTHER_COVER });
      listDataByMarkerMock.mockResolvedValue({
        success: true,
        items: [{ data: withCover }, { data: other }],
      });
      const manager = makeManager("user-1");
      await flush();
      recordDataMock.mockClear();

      const updated = await manager.clearHeroImage(COVER);

      expect(updated.map((p) => p.id)).toEqual(["p-1"]);
      expect(recordDataMock).toHaveBeenCalledTimes(1);
      const saved = recordDataMock.mock.calls[0]![2] as Playlist;
      expect(saved.id).toBe("p-1");
      expect(saved.heroImageUrl).toBeNull();
      expect(saved.updatedAtMs).toBeGreaterThanOrEqual(withCover.updatedAtMs);
      const byId = new Map(manager.userPlaylists.value.map((p) => [p.id, p]));
      expect(byId.get("p-1")?.heroImageUrl).toBeNull();
      expect(byId.get("p-2")?.heroImageUrl).toBe(OTHER_COVER);
    });

    it("saves nothing when no playlist uses the cover", async () => {
      listDataByMarkerMock.mockResolvedValue({
        success: true,
        items: [{ data: makePlaylist({ heroImageUrl: OTHER_COVER }) }],
      });
      const manager = makeManager("user-1");
      await flush();
      recordDataMock.mockClear();

      await expect(manager.clearHeroImage(COVER)).resolves.toEqual([]);
      expect(recordDataMock).not.toHaveBeenCalled();
    });

    it("takes the cover off the playlist being edited without marking it changed", async () => {
      const playlist = makePlaylist({ id: "p-1", heroImageUrl: COVER });
      listDataByMarkerMock.mockResolvedValue({
        success: true,
        items: [{ data: playlist }],
      });
      const manager = makeManager("user-1");
      await flush();
      manager.editPlaylist(playlist);

      await manager.clearHeroImage(COVER);

      expect(manager.editingPlaylist.value?.heroImageUrl).toBeNull();
      // The saved copy lost its cover too, so there is nothing left to save.
      expect(manager.isEditingPlaylistDirty()).toBe(false);
    });

    it("updates the playlists that saved and re-throws when one fails", async () => {
      listDataByMarkerMock.mockResolvedValue({
        success: true,
        items: [
          { data: makePlaylist({ id: "p-1", heroImageUrl: COVER }) },
          { data: makePlaylist({ id: "p-2", heroImageUrl: COVER }) },
        ],
      });
      const manager = makeManager("user-1");
      await flush();
      recordDataMock.mockImplementation(async (_record: string, id: string) => {
        if (id === "p-2") {
          throw new Error("offline");
        }
      });

      await expect(manager.clearHeroImage(COVER)).rejects.toThrow(
        "Failed to remove the cover image from every playlist"
      );

      const byId = new Map(manager.userPlaylists.value.map((p) => [p.id, p]));
      expect(byId.get("p-1")?.heroImageUrl).toBeNull();
      expect(byId.get("p-2")?.heroImageUrl).toBe(COVER);
    });
  });

  it("does not list playlists when signed out", async () => {
    makeManager(null);
    await flush();
    expect(listDataByMarkerMock).not.toHaveBeenCalled();
  });

  it("clears playlists when the user logs out", async () => {
    listDataByMarkerMock.mockResolvedValue({
      success: true,
      items: [{ data: makePlaylist() }],
    });
    const manager = makeManager("user-1");
    await flush();
    expect(manager.userPlaylists.value).toHaveLength(1);

    userId.value = null;
    await flush();

    expect(manager.userPlaylists.value).toEqual([]);
  });

  it("logs and keeps playlists empty when listing fails", async () => {
    listDataByMarkerMock.mockResolvedValue({
      success: false,
      errorCode: "not_authorized",
      errorMessage: "nope",
    });
    const manager = makeManager("user-1");
    await flush();

    expect(manager.userPlaylists.value).toEqual([]);
    expect(errorSpy).toHaveBeenCalled();
  });

  it("savePlaylist records the playlist under the playlists marker", async () => {
    const manager = makeManager("user-1");
    await flush();
    const playlist = makePlaylist({ id: "playlist-x" });

    await manager.savePlaylist(playlist);

    expect(recordDataMock).toHaveBeenCalledWith(
      "user-1",
      "playlist-x",
      playlist,
      { marker: MARKER }
    );
  });

  it("deletePlaylist erases the record, matching history, and drops it from userPlaylists", async () => {
    listDataByMarkerMock.mockResolvedValue({
      success: true,
      items: [{ data: makePlaylist({ id: "playlist-a" }) }],
    });
    listAllDataByMarkerMock.mockResolvedValue({
      success: true,
      items: [
        {
          data: makeHistory({
            id: "hist-playlist-a",
            playlistId: "playlist-a",
            playlistRecordName: "user-1",
          }),
        },
        {
          data: makeHistory({
            id: "hist-other",
            playlistId: "playlist-other",
            playlistRecordName: "user-1",
          }),
        },
      ],
    });
    const manager = makeManager("user-1");
    await flush();
    expect(manager.userPlaylists.value).toHaveLength(1);
    expect(manager.userPlaylistHistory.value).toHaveLength(2);

    await manager.deletePlaylist(
      makePlaylist({ id: "playlist-a", recordName: "user-1" })
    );
    await flush();

    expect(eraseDataMock).toHaveBeenCalledWith("user-1", "playlist-a");
    expect(eraseDataMock).toHaveBeenCalledWith("user-1", "hist-playlist-a");
    expect(eraseDataMock).not.toHaveBeenCalledWith("user-1", "hist-other");
    expect(manager.userPlaylists.value).toEqual([]);
    expect(manager.userPlaylistHistory.value.map((e) => e.id)).toEqual([
      "hist-other",
    ]);
  });

  it("deletePlaylist throws and keeps the playlist when erase fails", async () => {
    listDataByMarkerMock.mockResolvedValue({
      success: true,
      items: [{ data: makePlaylist({ id: "playlist-a" }) }],
    });
    const manager = makeManager("user-1");
    await flush();
    eraseDataMock.mockResolvedValueOnce({
      success: false,
      errorCode: "not_authorized",
    });

    await expect(
      manager.deletePlaylist(makePlaylist({ id: "playlist-a" }))
    ).rejects.toThrow("Failed to delete playlist: not_authorized");
    expect(manager.userPlaylists.value).toHaveLength(1);
  });

  describe("more than one page of playlists", () => {
    // The server's paging stores return ten records at a time, counting the
    // whole listing in `totalCount` on every page.
    const twelvePlaylists = Array.from({ length: 12 }, (_, i) =>
      makePlaylist({ id: `playlist-${String(i).padStart(2, "0")}` })
    );
    const servePagesOfTen = () =>
      listDataByMarkerMock.mockImplementation(
        async (_record: string, _marker: string, lastAddress?: string) => {
          const after = twelvePlaylists.filter(
            (p) => !lastAddress || p.id > lastAddress
          );
          return {
            success: true,
            items: after.slice(0, 10).map((p) => ({ address: p.id, data: p })),
            totalCount: twelvePlaylists.length,
          };
        }
      );

    it("lists all of your own playlists", async () => {
      servePagesOfTen();

      const manager = makeManager("user-1");

      await vi.waitFor(() =>
        expect(manager.userPlaylists.value).toHaveLength(12)
      );
    });

    it("lists all of a friend's playlists when the whole read takes longer than the timeout", async () => {
      const manager = makeManager("user-1");
      await flush();
      servePagesOfTen();
      const servePage = listDataByMarkerMock.getMockImplementation()!;
      // Each page takes three quarters of the timeout, so the whole read
      // takes longer than it while every page still makes progress.
      const slowPage = () =>
        new Promise((resolve) =>
          setTimeout(resolve, (FRIEND_READ_TIMEOUT_MS * 3) / 4)
        );
      listDataByMarkerMock.mockImplementation(async (...args: unknown[]) => {
        await slowPage();
        return servePage(...args);
      });
      vi.useFakeTimers();
      try {
        const view = manager.getUserPlaylists("friend-user");

        await vi.advanceTimersByTimeAsync(FRIEND_READ_TIMEOUT_MS * 2);

        expect(view.value.map((p) => p.id)).toEqual(
          twelvePlaylists.map((p) => p.id)
        );
      } finally {
        vi.useRealTimers();
      }
    });

    it("lists all of a friend's playlists", async () => {
      const manager = makeManager("user-1");
      await flush();
      servePagesOfTen();

      const view = manager.getUserPlaylists("friend-user");

      await vi.waitFor(() =>
        expect(view.value.map((p) => p.id)).toEqual(
          twelvePlaylists.map((p) => p.id)
        )
      );
    });
  });

  it("listPlaylists parses records on success and throws on failure", async () => {
    const manager = makeManager("user-1");
    await flush();
    const playlist = makePlaylist();

    listDataByMarkerMock.mockResolvedValueOnce({
      success: true,
      items: [{ data: playlist }],
    });
    await expect(manager.listPlaylists("user-1")).resolves.toEqual([playlist]);

    listDataByMarkerMock.mockResolvedValueOnce({
      success: false,
      errorCode: "err",
      errorMessage: "boom",
    });
    await expect(manager.listPlaylists("user-1")).rejects.toThrow(
      "Error listing data: err"
    );
  });

  describe("getUserPlaylists", () => {
    const mockPerUserPlaylists = () => {
      listDataByMarkerMock.mockImplementation(async (recordName: unknown) => {
        if (recordName === "user-1") {
          return {
            success: true,
            items: [
              {
                data: makePlaylist({
                  id: "user-1-playlist",
                  recordName: "user-1",
                  authorUserId: "user-1",
                }),
              },
            ],
          };
        }
        if (recordName === "friend-user") {
          return {
            success: true,
            items: [
              {
                data: makePlaylist({
                  id: "friend-playlist",
                  recordName: "friend-user",
                  authorUserId: "friend-user",
                }),
              },
            ],
          };
        }
        return { success: true, items: [] };
      });
    };

    describe("keeping them fresh", () => {
      const START = new Date("2026-10-01T10:00:00Z").getTime();
      let stopWatching: (() => void) | undefined;
      let page: ReturnType<typeof stubPageVisibility>;

      beforeEach(() => {
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(START);
        page = stubPageVisibility();
        stopWatching = undefined;
      });
      afterEach(() => {
        stopWatching?.();
        page.restore();
        vi.useRealTimers();
      });

      /** Shows the friend's playlists, as a render would. */
      const watchFriend = async () => {
        mockPerUserPlaylists();
        const manager = makeManager("user-1");
        await flush();
        const view = manager.getUserPlaylists("friend-user");
        stopWatching = effect(() => void view.value);
        await flush();
        expect(view.value.map((p) => p.id)).toEqual(["friend-playlist"]);
        return view;
      };

      it("reads them again when you come back to the app more than 30 seconds later", async () => {
        const view = await watchFriend();
        listDataByMarkerMock.mockImplementation(async (recordName: unknown) =>
          recordName === "friend-user"
            ? {
                success: true,
                items: [
                  {
                    data: makePlaylist({
                      id: "new-friend-playlist",
                      recordName: "friend-user",
                      authorUserId: "friend-user",
                    }),
                  },
                ],
              }
            : { success: true, items: [] }
        );

        vi.setSystemTime(START + 31_000);
        page.leaveAndReturn();

        await vi.waitFor(() =>
          expect(view.value.map((p) => p.id)).toEqual(["new-friend-playlist"])
        );
      });

      /** Shows a friend whose first read fails, as a render would. */
      const watchFriendWhoseReadFails = async () => {
        listDataByMarkerMock.mockImplementation(async (recordName: unknown) =>
          recordName === "friend-user"
            ? {
                success: false,
                errorCode: "server_error",
                errorMessage: "Down.",
              }
            : { success: true, items: [] }
        );
        const manager = makeManager("user-1");
        await flush();
        const view = manager.getUserPlaylists("friend-user");
        stopWatching = effect(() => void view.value);
        await flush();
        expect(view.value).toEqual([]);
        return view;
      };

      it("reads them again when you come back to the app after the first read failed", async () => {
        const view = await watchFriendWhoseReadFails();
        mockPerUserPlaylists();

        // No time passes: a failed read is tried again however recent it was.
        page.leaveAndReturn();

        await vi.waitFor(() =>
          expect(view.value.map((p) => p.id)).toEqual(["friend-playlist"])
        );
      });

      it("reads them again when they come back on screen after the first read failed", async () => {
        const view = await watchFriendWhoseReadFails();
        stopWatching?.();
        mockPerUserPlaylists();

        stopWatching = effect(() => void view.value);

        await vi.waitFor(() =>
          expect(view.value.map((p) => p.id)).toEqual(["friend-playlist"])
        );
      });

      it("keeps showing the playlists it has when a re-read fails", async () => {
        const view = await watchFriend();
        listDataByMarkerMock.mockResolvedValue({
          success: false,
          errorCode: "server_error",
          errorMessage: "Down.",
        });

        vi.setSystemTime(START + 31_000);
        page.leaveAndReturn();
        await vi.waitFor(() => expect(errorSpy).toHaveBeenCalled());
        await flush();

        expect(view.value.map((p) => p.id)).toEqual(["friend-playlist"]);
      });
    });

    it("reads playlists from the named account's record", async () => {
      mockPerUserPlaylists();
      const manager = makeManager("user-1");
      await flush();

      const view = manager.getUserPlaylists("friend-user");
      await flush();

      expect(listDataByMarkerMock).toHaveBeenCalledWith(
        "friend-user",
        MARKER,
        undefined
      );
      expect(view.value.map((p) => p.id)).toEqual(["friend-playlist"]);
    });

    it("returns the same signal for repeated calls", async () => {
      mockPerUserPlaylists();
      const manager = makeManager("user-1");
      await flush();

      expect(manager.getUserPlaylists("friend-user")).toBe(
        manager.getUserPlaylists("friend-user")
      );
    });

    it("keeps different accounts' playlists separate", async () => {
      mockPerUserPlaylists();
      const manager = makeManager("user-1");
      await flush();

      const mine = manager.getUserPlaylists("user-1");
      const theirs = manager.getUserPlaylists("friend-user");
      await flush();

      expect(mine.value.map((p) => p.id)).toEqual(["user-1-playlist"]);
      expect(theirs.value.map((p) => p.id)).toEqual(["friend-playlist"]);
    });

    it("settles to an empty list without throwing when the account's playlists can't be loaded", async () => {
      const manager = makeManager("user-1");
      await flush();
      listDataByMarkerMock.mockResolvedValueOnce({
        success: false,
        errorCode: "not_authorized",
        errorMessage: "nope",
      });

      const view = manager.getUserPlaylists("broken-user");
      await flush();

      expect(view.value).toEqual([]);
      expect(errorSpy).toHaveBeenCalled();
    });

    it("says when an account's first read is done, so empty means none", async () => {
      mockPerUserPlaylists();
      const manager = makeManager("user-1");
      await flush();

      const read = manager.hasReadUserPlaylists("friend-user");
      expect(read.value).toBe(false);
      manager.getUserPlaylists("friend-user");
      await flush();

      expect(read.value).toBe(true);
    });

    it("counts a failed first read as done, rather than loading forever", async () => {
      const manager = makeManager("user-1");
      await flush();
      listDataByMarkerMock.mockResolvedValueOnce({
        success: false,
        errorCode: "not_authorized",
        errorMessage: "nope",
      });

      manager.getUserPlaylists("broken-user");
      await flush();

      expect(manager.hasReadUserPlaylists("broken-user").value).toBe(true);
    });
  });

  it("loadPlaylist fetches by locator and parses the record on success", async () => {
    const manager = makeManager("user-1");
    await flush();
    const playlist = makePlaylist({ id: "playlist-9", recordName: "user-9" });
    getDataMock.mockResolvedValueOnce({ success: true, data: playlist });

    await expect(manager.loadPlaylist("user-9", "playlist-9")).resolves.toEqual(
      playlist
    );
    expect(getDataMock).toHaveBeenCalledWith("user-9", "playlist-9");
  });

  describe("a compare step with more than two passages, saved and loaded", () => {
    const threePassages: PlaylistItemData = {
      type: "bible-verse",
      ref: { bookId: "GEN", chapter: 15, verse: 6 },
      translationId: "KJV",
      noteTitle: "Faith counted as righteousness",
      note: "<p>Three writers.</p>",
      compare: {
        ref: { bookId: "ROM", chapter: 4, verse: 3 },
        more: [
          { bookId: "JAS", chapter: 2, verse: 23 },
          { bookId: "GAL", chapter: 3, verse: 6 },
        ],
      },
    };

    it("comes back with every passage, in order", async () => {
      const manager = makeManager("user-1");
      await flush();
      const playlist = makePlaylist({
        id: "playlist-x",
        items: [threePassages],
      });

      await manager.savePlaylist(playlist);
      // As the records server stores and returns it.
      const stored = JSON.parse(
        JSON.stringify(recordDataMock.mock.calls[0]![2])
      );
      getDataMock.mockResolvedValueOnce({ success: true, data: stored });
      const loaded = await manager.loadPlaylist("user-1", "playlist-x");

      expect(loaded.items[0]).toEqual(threePassages);
      const item = loaded.items[0]!;
      expect(item.type === "bible-verse" && comparePassages(item)).toEqual([
        { bookId: "GEN", chapter: 15, verse: 6 },
        { bookId: "ROM", chapter: 4, verse: 3 },
        { bookId: "JAS", chapter: 2, verse: 23 },
        { bookId: "GAL", chapter: 3, verse: 6 },
      ]);
    });

    it("keeps the first two where a version that only knows two passages reads them", async () => {
      const manager = makeManager("user-1");
      await flush();

      await manager.savePlaylist(
        makePlaylist({ id: "playlist-x", items: [threePassages] })
      );

      const saved = recordDataMock.mock.calls[0]![2] as Playlist;
      expect(saved.items[0]).toMatchObject({
        ref: { bookId: "GEN", chapter: 15, verse: 6 },
        compare: { ref: { bookId: "ROM", chapter: 4, verse: 3 } },
      });
    });

    it("loads a compare step saved before there could be more than two", async () => {
      const manager = makeManager("user-1");
      await flush();
      const older = makePlaylist({
        id: "playlist-old",
        items: [
          {
            type: "bible-verse",
            ref: { bookId: "JHN", chapter: 1 },
            compare: { ref: { bookId: "GEN", chapter: 1 } },
          },
        ],
      });
      getDataMock.mockResolvedValueOnce({ success: true, data: older });

      const loaded = await manager.loadPlaylist("user-9", "playlist-old");

      const item = loaded.items[0]!;
      expect(item.type === "bible-verse" && comparePassages(item)).toEqual([
        { bookId: "JHN", chapter: 1 },
        { bookId: "GEN", chapter: 1 },
      ]);
    });

    it("refuses a playlist whose extra passage isn't a passage", async () => {
      const manager = makeManager("user-1");
      await flush();
      // Valid, then broken as a bad write might leave it: no chapter.
      const bad = JSON.parse(
        JSON.stringify(
          makePlaylist({ id: "playlist-bad", items: [threePassages] })
        )
      );
      bad.items[0].compare.more[1] = { bookId: "GAL" };
      getDataMock.mockResolvedValueOnce({ success: true, data: bad });

      await expect(
        manager.loadPlaylist("user-9", "playlist-bad")
      ).rejects.toThrow();
    });
  });

  it("loadPlaylist throws when the record cannot be fetched", async () => {
    const manager = makeManager("user-1");
    await flush();
    getDataMock.mockResolvedValueOnce({
      success: false,
      errorCode: "not_found",
    });

    await expect(
      manager.loadPlaylist("user-9", "playlist-missing")
    ).rejects.toThrow("Failed to load playlist: not_found");
  });

  it("loadPlaylist throws when the record data is not a valid playlist", async () => {
    const manager = makeManager("user-1");
    await flush();
    getDataMock.mockResolvedValueOnce({
      success: true,
      data: { nope: true },
    });

    await expect(
      manager.loadPlaylist("user-9", "playlist-bad")
    ).rejects.toThrow();
  });

  it("createNewPlaylist opens the create view with a fresh empty playlist", async () => {
    const manager = makeManager("user-1");
    await flush();
    recordDataMock.mockClear();

    await manager.createNewPlaylist();

    const editing = manager.editingPlaylist.value!;
    expect(editing).not.toBeNull();
    expect(editing.id).toMatch(/^playlist_/);
    expect(editing.recordName).toBe("user-1");
    expect(editing.authorUserId).toBe("user-1");
    expect(editing.title).toBeNull();
    expect(editing.description).toBeNull();
    expect(editing.items).toEqual([]);
    expect(editing.heroImageUrl).toBeNull();
    expect(manager.view.value).toBe("create_playlist");
    // Creating a draft does not persist anything yet.
    expect(recordDataMock).not.toHaveBeenCalled();
  });

  it("createNewPlaylist prompts a signed-out user to log in and uses the returned id", async () => {
    loginMock.mockResolvedValue({ id: "user-2" });
    const manager = makeManager(null);
    await flush();

    await manager.createNewPlaylist();

    expect(loginMock).toHaveBeenCalled();
    expect(manager.editingPlaylist.value!.recordName).toBe("user-2");
    expect(manager.editingPlaylist.value!.authorUserId).toBe("user-2");
    expect(manager.view.value).toBe("create_playlist");
  });

  it("createNewPlaylist is a no-op when login is cancelled", async () => {
    loginMock.mockResolvedValue(null);
    const manager = makeManager(null);
    await flush();

    await manager.createNewPlaylist();

    expect(manager.editingPlaylist.value).toBeNull();
    expect(manager.view.value).toBe(null);
    expect(warnSpy).toHaveBeenCalled();
  });

  it("saveEditingPlaylist is a no-op when nothing is being edited", async () => {
    const manager = makeManager("user-1");
    await flush();
    recordDataMock.mockClear();

    await manager.saveEditingPlaylist();

    expect(recordDataMock).not.toHaveBeenCalled();
    expect(manager.view.value).toBe(null);
  });

  it("saveEditingPlaylist persists a new draft, appends it, and resets the editor", async () => {
    const manager = makeManager("user-1");
    await flush();
    await manager.createNewPlaylist();
    manager.editingPlaylist.value = {
      ...manager.editingPlaylist.value!,
      title: "Favorites",
    };
    const draftId = manager.editingPlaylist.value!.id;
    recordDataMock.mockClear();
    const NOW = START_MS + 60_000;
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(NOW);

    await manager.saveEditingPlaylist();
    nowSpy.mockRestore();

    const call = recordDataMock.mock.calls.at(-1)!;
    expect(call[0]).toBe("user-1");
    expect(call[1]).toBe(draftId);
    expect(call[3]).toEqual({ marker: MARKER });
    expect((call[2] as Playlist).title).toBe("Favorites");
    expect((call[2] as Playlist).updatedAtMs).toBe(NOW);

    expect(manager.userPlaylists.value).toHaveLength(1);
    expect(manager.userPlaylists.value[0]!.id).toBe(draftId);
    expect(manager.editingPlaylist.value).toBeNull();
    // On to the new playlist's page, with nothing over it.
    expect(manager.view.value).toBeNull();
    expect(window.location.pathname).toBe(
      `/en/playlist/user-1.${draftId}/favorites`
    );
    expect(manager.playlistPage.value?.item.title).toBe("Favorites");
  });

  describe("a Custom Branding's playlist", () => {
    const LIBRARY = "seedbible-content-1234";

    /** Opens a new playlist for the library, as its content screen does. */
    const startLibraryPlaylist = async (onBack = vi.fn()) => {
      const manager = makeManager("user-1");
      await flush();
      recordDataMock.mockResolvedValue({ success: true });
      await manager.createNewPlaylist(undefined, {
        recordName: LIBRARY,
        onBack,
      });
      manager.updateEditingPlaylistMetadata({ title: "Holy Week" });
      recordDataMock.mockClear();
      return { manager, onBack };
    };

    it("saves a draft to the library, readable only by its owner, and returns to the library", async () => {
      const { manager, onBack } = await startLibraryPlaylist();

      await manager.saveEditingPlaylist({ draft: true });

      const [record, , data, options] = recordDataMock.mock.calls.at(-1)!;
      expect(record).toBe(LIBRARY);
      expect(options).toEqual({ marker: CONTENT_PLAYLIST_DRAFT_MARKER });
      expect((data as Playlist).draft).toBe(true);
      expect((data as Playlist).authorUserId).toBe("user-1");
      // It's the library's, so the owner's own list doesn't gain it.
      expect(manager.userPlaylists.value).toEqual([]);
      expect(manager.editingPlaylist.value).toBeNull();
      expect(onBack).toHaveBeenCalledTimes(1);
    });

    it("publishes it with the public marker, dropping the draft flag", async () => {
      const { manager } = await startLibraryPlaylist();

      await manager.saveEditingPlaylist();

      const [record, , data, options] = recordDataMock.mock.calls.at(-1)!;
      expect(record).toBe(LIBRARY);
      expect(options).toEqual({ marker: MARKER });
      expect((data as Playlist).draft).toBeUndefined();
    });

    it("keeps the editor open when the library refuses the save", async () => {
      const { manager, onBack } = await startLibraryPlaylist();
      recordDataMock.mockResolvedValue({
        success: false,
        errorCode: "not_authorized",
      });

      await expect(
        manager.saveEditingPlaylist({ draft: true })
      ).rejects.toThrow();

      expect(manager.editingPlaylist.value?.title).toBe("Holy Week");
      expect(onBack).not.toHaveBeenCalled();
    });

    /** A library playlist as saved, with unsaved edits kept in this browser. */
    const withKeptEdits = (stored: { draft: boolean }) => {
      const saved: Playlist = {
        ...makePlaylist({ id: "playlist-lib", title: "Holy Week" }),
        recordName: LIBRARY,
        ...(stored.draft ? { draft: true } : {}),
      };
      // The edits were kept while the playlist was still a draft.
      const keptBaseline: Playlist = { ...saved, draft: true };
      writePlaylistDraft(`${LIBRARY}.playlist-lib`, {
        draft: { ...keptBaseline, title: "Holy Week, revised" },
        baseline: keptBaseline,
        saved: true,
        editedAtMs: 1,
      });
      return saved;
    };

    it("goes back to the library when asked about kept edits and closed without choosing", async () => {
      const manager = makeManager("user-1");
      await flush();
      const onBack = vi.fn();

      manager.editPlaylist(withKeptEdits({ draft: true }), { onBack });
      expect(manager.editorDraftChoice.value).not.toBeNull();
      manager.dismissEditorDraftChoice();

      expect(manager.editingPlaylist.value).toBeNull();
      expect(onBack).toHaveBeenCalledTimes(1);
    });

    it("continues kept edits as published when the playlist was published since", async () => {
      const manager = makeManager("user-1");
      await flush();
      const onBack = vi.fn();

      manager.editPlaylist(withKeptEdits({ draft: false }), { onBack });
      manager.continueEditorDraft();

      expect(manager.editingPlaylist.value?.title).toBe("Holy Week, revised");
      expect(manager.editingPlaylist.value?.draft).toBeUndefined();
      // Choosing isn't backing out.
      expect(onBack).not.toHaveBeenCalled();
    });

    it("shares a library's playlist with a link that opens in its Custom Branding", async () => {
      const manager = makeManager("user-1");
      await flush();
      recordDataMock.mockResolvedValue({ success: true });
      await manager.createNewPlaylist(undefined, {
        recordName: LIBRARY,
        customizationLocator: "studio-1.grace",
      });
      manager.updateEditingPlaylistMetadata({ title: "Holy Week" });
      await manager.saveEditingPlaylist();

      const [, , saved] = recordDataMock.mock.calls.at(-1)!;
      const url = new URL(manager.getPlaylistShareUrl(saved as Playlist));
      expect(url.pathname).toContain(`/playlist/${LIBRARY}.`);
      expect(url.searchParams.get("customization")).toBe("studio-1.grace");
    });

    it("shares a person's own playlist without a Custom Branding", async () => {
      const manager = makeManager("user-1");
      await flush();
      const url = new URL(
        manager.getPlaylistShareUrl(makePlaylist({ title: "Mine" }))
      );
      expect(url.searchParams.has("customization")).toBe(false);
    });

    it("can't make a person's own playlist a draft: it's public once saved", async () => {
      const manager = makeManager("user-1");
      await flush();
      await manager.createNewPlaylist();
      recordDataMock.mockClear();

      await manager.saveEditingPlaylist({ draft: true });

      const [record, , data, options] = recordDataMock.mock.calls.at(-1)!;
      expect(record).toBe("user-1");
      expect(options).toEqual({ marker: MARKER });
      expect((data as Playlist).draft).toBeUndefined();
      expect(manager.userPlaylists.value).toHaveLength(1);
    });
  });

  it("saveEditingPlaylist updates an existing playlist in place", async () => {
    listDataByMarkerMock.mockResolvedValue({
      success: true,
      items: [{ data: makePlaylist({ id: "playlist-1", title: "Old" }) }],
    });
    const manager = makeManager("user-1");
    await flush();
    expect(manager.userPlaylists.value).toHaveLength(1);

    manager.editingPlaylist.value = makePlaylist({
      id: "playlist-1",
      title: "New",
    });
    await manager.saveEditingPlaylist();

    expect(manager.userPlaylists.value).toHaveLength(1);
    expect(manager.userPlaylists.value[0]!.title).toBe("New");
  });

  it("updateEditingPlaylistMetadata patches the draft title and description", async () => {
    const manager = makeManager("user-1");
    await flush();
    await manager.createNewPlaylist();

    expect(manager.updateEditingPlaylistMetadata({ title: "Favorites" })).toBe(
      "success"
    );
    expect(
      manager.updateEditingPlaylistMetadata({
        description: "Verses I keep coming back to",
      })
    ).toBe("success");

    expect(manager.editingPlaylist.value!.title).toBe("Favorites");
    expect(manager.editingPlaylist.value!.description).toBe(
      "Verses I keep coming back to"
    );
    expect(manager.editingPlaylist.value!.items).toEqual([]);
  });

  it("updateEditingPlaylistMetadata can set and clear a cover image", async () => {
    const manager = makeManager("user-1");
    await flush();
    await manager.createNewPlaylist();

    expect(
      manager.updateEditingPlaylistMetadata({
        heroImageUrl: "https://example.com/cover.jpg",
      })
    ).toBe("success");
    expect(manager.editingPlaylist.value!.heroImageUrl).toBe(
      "https://example.com/cover.jpg"
    );

    expect(manager.updateEditingPlaylistMetadata({ heroImageUrl: null })).toBe(
      "success"
    );
    expect(manager.editingPlaylist.value!.heroImageUrl).toBeNull();
  });

  it("saveEditingPlaylist persists a cover image", async () => {
    const manager = makeManager("user-1");
    await flush();
    await manager.createNewPlaylist();
    manager.updateEditingPlaylistMetadata({
      title: "Favorites",
      heroImageUrl: "https://example.com/cover.jpg",
    });
    recordDataMock.mockClear();

    await manager.saveEditingPlaylist();

    const saved = recordDataMock.mock.calls.at(-1)![2] as Playlist;
    expect(saved.heroImageUrl).toBe("https://example.com/cover.jpg");
    expect(manager.userPlaylists.value[0]!.heroImageUrl).toBe(
      "https://example.com/cover.jpg"
    );
  });

  it("uploadHeroImage stores the file and returns its public URL", async () => {
    const file = new File([new Uint8Array([1, 2, 3])], "cover.jpg", {
      type: "image/jpeg",
    });
    const manager = makeManager("user-1");
    await flush();

    recordDataMock.mockClear();
    await expect(manager.uploadHeroImage(file)).resolves.toBe(
      "https://example.com/hero.jpg"
    );
    expect(recordFileMock).toHaveBeenCalledWith("user-1", file, {
      mimeType: "image/jpeg",
      marker: "publicRead",
    });
    expect(recordDataMock).toHaveBeenCalledWith(
      "user-1",
      expect.stringMatching(/^photo_/),
      expect.objectContaining({ url: "https://example.com/hero.jpg" }),
      { marker: "publicRead:userGallery" }
    );
  });

  it("uploadHeroImage throws when signed out", async () => {
    const manager = makeManager(null);
    await flush();

    await expect(
      manager.uploadHeroImage(
        new File([new Uint8Array([1])], "cover.jpg", { type: "image/jpeg" })
      )
    ).rejects.toThrow("Cannot upload a cover image while signed out.");
    expect(recordFileMock).not.toHaveBeenCalled();
  });

  it("uploadHeroImage throws when the file upload fails", async () => {
    recordFileMock.mockResolvedValue({
      success: false,
      errorCode: "upload_failed",
    });
    const manager = makeManager("user-1");
    await flush();

    await expect(
      manager.uploadHeroImage(
        new File([new Uint8Array([1])], "cover.jpg", { type: "image/jpeg" })
      )
    ).rejects.toThrow("Failed to upload file");
  });

  it("updateEditingPlaylistMetadata reports an error when nothing is being edited", async () => {
    const manager = makeManager("user-1");
    await flush();

    expect(manager.updateEditingPlaylistMetadata({ title: "Too late" })).toBe(
      "error: no playlist is currently being edited"
    );
  });

  it("saveEditingPlaylist persists a description change", async () => {
    const manager = makeManager("user-1");
    await flush();
    await manager.createNewPlaylist();
    manager.updateEditingPlaylistMetadata({
      title: "Favorites",
      description: "Verses I keep coming back to",
    });
    recordDataMock.mockClear();

    await manager.saveEditingPlaylist();

    const saved = recordDataMock.mock.calls.at(-1)![2] as Playlist;
    expect(saved.description).toBe("Verses I keep coming back to");
    expect(manager.userPlaylists.value[0]!.description).toBe(
      "Verses I keep coming back to"
    );
  });

  it("addEditingPlaylistItem appends an item to the current draft", async () => {
    const manager = makeManager("user-1");
    await flush();
    await manager.createNewPlaylist();

    manager.addEditingPlaylistItem({
      type: "bible-verse",
      ref: { bookId: "JHN", chapter: 3, verse: 16 },
    });
    manager.addEditingPlaylistItem({
      type: "link",
      url: "https://example.com",
    });

    expect(manager.editingPlaylist.value!.items).toEqual([
      { type: "bible-verse", ref: { bookId: "JHN", chapter: 3, verse: 16 } },
      { type: "link", url: "https://example.com" },
    ]);
  });

  it("addEditingPlaylistItem is a no-op when nothing is being edited", async () => {
    const manager = makeManager("user-1");
    await flush();

    manager.addEditingPlaylistItem({ type: "html", html: "hi" });

    expect(manager.editingPlaylist.value).toBeNull();
  });

  it("reorderEditingPlaylistItem moves an item within the draft", async () => {
    const manager = makeManager("user-1");
    await flush();
    await manager.createNewPlaylist();

    manager.addEditingPlaylistItem({
      type: "bible-verse",
      ref: { bookId: "JHN", chapter: 3, verse: 16 },
    });
    manager.addEditingPlaylistItem({
      type: "link",
      url: "https://example.com",
    });
    manager.addEditingPlaylistItem({ type: "html", html: "<p>hi</p>" });

    manager.reorderEditingPlaylistItem(0, 2);

    expect(manager.editingPlaylist.value!.items).toEqual([
      { type: "link", url: "https://example.com" },
      { type: "html", html: "<p>hi</p>" },
      { type: "bible-verse", ref: { bookId: "JHN", chapter: 3, verse: 16 } },
    ]);
  });

  it("reorderEditingPlaylistItem ignores out-of-range or no-op reorders", async () => {
    const manager = makeManager("user-1");
    await flush();
    await manager.createNewPlaylist();

    manager.addEditingPlaylistItem({ type: "html", html: "<p>a</p>" });
    manager.addEditingPlaylistItem({ type: "html", html: "<p>b</p>" });
    const before = manager.editingPlaylist.value!.items;

    manager.reorderEditingPlaylistItem(0, 0);
    manager.reorderEditingPlaylistItem(5, 0);
    manager.reorderEditingPlaylistItem(0, 5);

    expect(manager.editingPlaylist.value!.items).toBe(before);
  });

  it("reorderEditingPlaylistItem is a no-op when nothing is being edited", async () => {
    const manager = makeManager("user-1");
    await flush();

    manager.reorderEditingPlaylistItem(0, 1);

    expect(manager.editingPlaylist.value).toBeNull();
  });

  describe("the playlist editor's steps", () => {
    const steps: Playlist["items"] = [
      { type: "bible-verse", ref: { bookId: "GEN", chapter: 1, verse: 2 } },
      { type: "html", html: "<p>Between</p>" },
      { type: "link", url: "https://example.com/talk" },
    ];

    const pickVerse = (number: number): BibleSelectedVerse => ({
      bookId: "GEN",
      chapterNumber: 1,
      verse: { type: "verse", number, content: [] },
      translationId: "BSB",
    });

    const openEditor = async (
      pickChapter?: (onPick: (bookId: string, chapter: number) => void) => void
    ) => {
      const tab = makeTab("tab-1", selectTranslationAndChapterMock);
      const manager = makeManager(
        "user-1",
        makeTabs(tab),
        undefined,
        undefined,
        pickChapter
      );
      await flush();
      manager.editPlaylist(makePlaylist({ items: steps }));
      await flush();
      return { manager, tab };
    };

    it("opens on its list of steps, with no step open", async () => {
      const { manager } = await openEditor();
      expect(manager.editorStepIndex.value).toBe(-1);

      manager.selectEditorStep(1);
      manager.editPlaylist(makePlaylist({ items: [] }));
      expect(manager.editorStepIndex.value).toBe(-1);
    });

    it("opens the open scripture step's chapter in the reader", async () => {
      const { manager } = await openEditor();
      manager.selectEditorStep(0);
      await flush();

      expect(selectTranslationAndChapterMock).toHaveBeenLastCalledWith(
        "BSB",
        "GEN",
        1,
        { scrollToVerse: 2, replace: true }
      );
    });

    it("marks the open step's verses with the reader's usual diminish, not a coloured highlight", async () => {
      const { manager, tab } = await openEditor();
      const decorateVerses = tab.readingState.decorateVerses as unknown as Mock;
      decorateVerses.mockClear();

      manager.selectEditorStep(0);
      await flush();

      expect(decorateVerses).toHaveBeenCalledTimes(1);
      const [book, chapter, verses, decoration] = decorateVerses.mock.calls[0]!;
      expect([book, chapter, verses]).toEqual(["GEN", 1, [2]]);
      expect(decoration.className.split(" ")).toContain(
        "sb-verse-decoration-diminish"
      );
      expect(decoration.containerClassName.split(" ")).toContain(
        "sb-chapter-decoration-diminish"
      );
      expect(decoration.highlight).toBeUndefined();
    });

    it("keeps the same step open when an earlier one is removed or moved", async () => {
      const { manager } = await openEditor();
      manager.selectEditorStep(2);

      manager.removeEditingPlaylistItem(0);
      expect(manager.editorStepIndex.value).toBe(1);
      expect(manager.editingPlaylist.value!.items[1]!.type).toBe("link");

      manager.reorderEditingPlaylistItem(1, 0);
      expect(manager.editorStepIndex.value).toBe(0);
      expect(manager.editingPlaylist.value!.items[0]!.type).toBe("link");
    });

    it("goes back to the list when the open step is removed", async () => {
      const { manager } = await openEditor();
      manager.selectEditorStep(1);

      manager.removeEditingPlaylistItem(1);

      expect(manager.editorStepIndex.value).toBe(-1);
      expect(manager.editingPlaylist.value!.items.map((i) => i.type)).toEqual([
        "bible-verse",
        "link",
      ]);
    });

    it("duplicates a step right after itself and opens the copy", async () => {
      const { manager } = await openEditor();

      manager.duplicateEditingPlaylistItem(1);

      const items = manager.editingPlaylist.value!.items;
      expect(items).toHaveLength(4);
      expect(items[2]).toEqual(items[1]);
      expect(items[2]).not.toBe(items[1]);
      expect(manager.editorStepIndex.value).toBe(2);
    });

    it("adds every kind of step as an item type the saved format already has", async () => {
      const { manager } = await openEditor();

      for (const kind of [
        "scripture",
        "note",
        "video",
        "question",
        "compare",
      ] as const) {
        manager.addEditorStep(kind, 0);
        expect(manager.editorStepIndex.value).toBe(1);
      }

      const added = manager.editingPlaylist.value!.items.slice(1, 6);
      // Newest first, since each went in right after step 1.
      expect(added.map((item) => item.type)).toEqual([
        "bible-verse",
        "html",
        "link",
        "html",
        "bible-verse",
      ]);
      expect(added[0]).toMatchObject({ compare: { ref: { bookId: "GEN" } } });
      expect(added[1]).toMatchObject({ question: {} });
    });

    describe("a compare step's passages", () => {
      const openCompare = async (
        passages: { bookId: string; chapter: number; verse?: number }[],
        pickChapter?: (
          onPick: (bookId: string, chapter: number) => void
        ) => void
      ) => {
        const { manager } = await openEditor(pickChapter);
        const [first, second, ...more] = passages;
        manager.updateEditingPlaylistItem(0, {
          type: "bible-verse",
          ref: first!,
          noteTitle: "Faith",
          compare: { ref: second!, ...(more.length ? { more } : {}) },
        });
        return manager;
      };
      const passagesOf = (manager: Awaited<ReturnType<typeof openCompare>>) => {
        const item = manager.editingPlaylist.value!.items[0]!;
        return item.type === "bible-verse" ? comparePassages(item) : [];
      };

      it("adds a passage of the chapter picked after the others, keeping the note", async () => {
        let onPick: ((bookId: string, chapter: number) => void) | undefined;
        const manager = await openCompare(
          [
            { bookId: "GEN", chapter: 15, verse: 6 },
            { bookId: "ROM", chapter: 4, verse: 3 },
          ],
          (pick) => {
            onPick = pick;
          }
        );

        manager.addEditorComparePassage(0);
        expect(passagesOf(manager)).toHaveLength(2);
        onPick!("JAS", 2);
        manager.addEditorComparePassage(0);
        onPick!("HEB", 11);

        expect(passagesOf(manager)).toEqual([
          { bookId: "GEN", chapter: 15, verse: 6 },
          { bookId: "ROM", chapter: 4, verse: 3 },
          { bookId: "JAS", chapter: 2 },
          { bookId: "HEB", chapter: 11 },
        ]);
        expect(manager.editingPlaylist.value!.items[0]).toMatchObject({
          noteTitle: "Faith",
        });
        expect(manager.editingPlaylistInvalidSteps()).toEqual([]);
      });

      it("adds the last passage's chapter when there's no book selector", async () => {
        const manager = await openCompare([
          { bookId: "GEN", chapter: 15 },
          { bookId: "ROM", chapter: 4, verse: 3 },
        ]);

        manager.addEditorComparePassage(0);

        expect(passagesOf(manager)[2]).toEqual({ bookId: "ROM", chapter: 4 });
      });

      it("points the third passage at a newly picked chapter", async () => {
        let onPick: ((bookId: string, chapter: number) => void) | undefined;
        const manager = await openCompare(
          [
            { bookId: "GEN", chapter: 15 },
            { bookId: "ROM", chapter: 4 },
            { bookId: "JAS", chapter: 2, verse: 23 },
          ],
          (pick) => {
            onPick = pick;
          }
        );

        manager.pickEditorComparePassage(0, 2);
        onPick!("GAL", 3);

        expect(passagesOf(manager)).toEqual([
          { bookId: "GEN", chapter: 15 },
          { bookId: "ROM", chapter: 4 },
          { bookId: "GAL", chapter: 3 },
        ]);
      });

      it("removes any passage while at least two remain", async () => {
        const manager = await openCompare([
          { bookId: "GEN", chapter: 15 },
          { bookId: "ROM", chapter: 4 },
          { bookId: "JAS", chapter: 2 },
        ]);

        manager.removeEditorComparePassage(0, 0);
        expect(passagesOf(manager)).toEqual([
          { bookId: "ROM", chapter: 4 },
          { bookId: "JAS", chapter: 2 },
        ]);
        expect(manager.editingPlaylist.value!.items[0]).not.toHaveProperty(
          "compare.more"
        );

        manager.removeEditorComparePassage(0, 1);
        expect(passagesOf(manager)).toEqual([
          { bookId: "ROM", chapter: 4 },
          { bookId: "JAS", chapter: 2 },
        ]);
      });
    });

    it("asks for a chapter before adding a scripture step, then adds that whole chapter", async () => {
      let onPick: ((bookId: string, chapter: number) => void) | undefined;
      const { manager } = await openEditor((pick) => {
        onPick = pick;
      });
      manager.editorAddMenu.value = { afterIndex: 2 };

      manager.addEditorStep("scripture", 2);

      // Nothing is added until a chapter is picked.
      expect(onPick).toBeDefined();
      expect(manager.editingPlaylist.value!.items).toHaveLength(steps.length);
      expect(manager.editorAddMenu.value).toBeNull();

      onPick!("PSA", 104);

      expect(manager.editingPlaylist.value!.items).toHaveLength(
        steps.length + 1
      );
      expect(manager.editingPlaylist.value!.items[3]).toEqual({
        type: "bible-verse",
        ref: { bookId: "PSA", chapter: 104 },
      });
      expect(manager.editorStepIndex.value).toBe(3);
      expect(manager.editorVersePickIndex.value).toBeNull();
      await flush();
      expect(selectTranslationAndChapterMock).toHaveBeenLastCalledWith(
        "BSB",
        "PSA",
        104,
        { replace: true }
      );
    });

    it("adds nothing when the chapter is picked after the editor has closed", async () => {
      let onPick: ((bookId: string, chapter: number) => void) | undefined;
      const { manager } = await openEditor((pick) => {
        onPick = pick;
      });

      manager.addEditorStep("scripture", 0);
      manager.cancelEditingPlaylist();
      onPick!("PSA", 104);

      expect(manager.editingPlaylist.value).toBeNull();
    });

    it("starts a new scripture step on the chapter being read when there's no chapter picker", async () => {
      const { manager, tab } = await openEditor();
      tab.readingState.chapterData.value = {
        book: { id: "PSA" },
        chapter: { number: 104 },
      } as unknown as TranslationBookChapter;

      manager.addEditorStep("scripture", 2);

      expect(manager.editingPlaylist.value!.items[3]).toEqual({
        type: "bible-verse",
        ref: { bookId: "PSA", chapter: 104 },
      });
      expect(manager.editorVersePickIndex.value).toBeNull();
    });

    describe("moving the reader off a scripture step's chapter", () => {
      // Like the real reader, navigating moves its position.
      const openOnStep = async () => {
        const opened = await openEditor();
        const { readingState } = opened.tab;
        selectTranslationAndChapterMock.mockImplementation(
          async (_translation: string, bookId: string, chapter: number) => {
            readingState.bookId.value = bookId;
            readingState.chapterNumber.value = chapter;
          }
        );
        opened.manager.selectEditorStep(0);
        await flush();
        return opened;
      };

      it("offers the chapter moved to, and Apply points the step at that whole chapter", async () => {
        const { manager, tab } = await openOnStep();
        expect(manager.editorChapterChange.value).toBeNull();

        tab.readingState.chapterNumber.value = 2;

        expect(manager.editorChapterChange.value).toEqual({
          bookId: "GEN",
          chapter: 2,
        });

        manager.applyEditorChapterChange();
        await flush();

        expect(manager.editingPlaylist.value!.items[0]).toEqual({
          type: "bible-verse",
          ref: { bookId: "GEN", chapter: 2 },
        });
        expect(manager.editorChapterChange.value).toBeNull();
      });

      it("offers nothing while the editor itself is taking the reader to the step", async () => {
        const { manager, tab } = await openEditor();
        tab.readingState.bookId.value = "EXO";
        tab.readingState.chapterNumber.value = 5;
        let arrive!: () => void;
        selectTranslationAndChapterMock.mockImplementation(
          (_translation: string, bookId: string, chapter: number) =>
            new Promise<void>((resolve) => {
              arrive = () => {
                tab.readingState.bookId.value = bookId;
                tab.readingState.chapterNumber.value = chapter;
                resolve();
              };
            })
        );

        manager.selectEditorStep(0);
        await flush();
        // Still on Exodus 5 while Genesis 1 loads: not a move by the reader.
        expect(manager.editorChapterChange.value).toBeNull();

        arrive();
        await flush();
        expect(manager.editorChapterChange.value).toBeNull();
      });

      it("offers nothing while verses are being picked", async () => {
        const { manager, tab } = await openOnStep();
        tab.readingState.chapterNumber.value = 2;

        manager.editorVersePickIndex.value = 0;
        expect(manager.editorChapterChange.value).toBeNull();
      });
    });

    it("gives the open scripture step the verses picked in the reader on Apply", async () => {
      const { manager, tab } = await openEditor();
      manager.selectEditorStep(0);

      tab.readingState.selectedVerses.value = [pickVerse(5), pickVerse(3)];
      expect(manager.editorVersePickIndex.value).toBe(0);
      expect(manager.editorVersePickRef.value).toEqual({
        bookId: "GEN",
        chapter: 1,
        verse: 3,
        endVerse: 5,
      });

      manager.applyEditorVersePick();

      expect(manager.editingPlaylist.value!.items[0]).toEqual({
        type: "bible-verse",
        ref: { bookId: "GEN", chapter: 1, verse: 3, endVerse: 5 },
      });
      expect(manager.editorVersePickIndex.value).toBeNull();
      expect(tab.readingState.selectedVerses.value).toEqual([]);
    });

    it("ends the verse pick, leaving the step's passage alone, once every verse is deselected", async () => {
      const { manager, tab } = await openEditor();
      manager.selectEditorStep(0);

      tab.readingState.selectedVerses.value = [pickVerse(7)];
      expect(manager.editorVersePickIndex.value).toBe(0);

      tab.readingState.selectedVerses.value = [];

      expect(manager.editorVersePickIndex.value).toBeNull();
      expect(manager.editorVersePickRef.value).toBeNull();
      expect(manager.editingPlaylist.value!.items[0]).toEqual(steps[0]);
    });

    it("refuses to save a step that would make the playlist fail to load", async () => {
      const { manager } = await openEditor();
      manager.addEditorStep("video", 2);

      expect(manager.editingPlaylistInvalidSteps()).toEqual([3]);
      await expect(manager.saveEditingPlaylist()).rejects.toThrow(/Step 4/);
      expect(recordDataMock).not.toHaveBeenCalled();
      expect(manager.editingPlaylist.value).not.toBeNull();
    });

    it("refuses to save a scripture step whose video link can't play, until it's fixed", async () => {
      const { manager } = await openEditor();
      const scripture = steps[0] as Extract<
        PlaylistItemData,
        { type: "bible-verse" }
      >;

      manager.updateEditingPlaylistItem(0, {
        ...scripture,
        video: { url: "https://example.com/page" },
      });

      expect(manager.editingPlaylistInvalidSteps()).toEqual([0]);
      await expect(manager.saveEditingPlaylist()).rejects.toThrow(/Step 1/);
      expect(recordDataMock).not.toHaveBeenCalled();

      manager.updateEditingPlaylistItem(0, {
        ...scripture,
        video: { url: "https://www.youtube.com/watch?v=abc123" },
      });

      expect(manager.editingPlaylistInvalidSteps()).toEqual([]);
    });

    it("saves step settings alongside the steps", async () => {
      const { manager } = await openEditor();
      manager.updateEditingPlaylistItem(1, {
        type: "html",
        html: "<p>Between</p>",
        minutes: 3,
        pauseForGroup: true,
      });

      await manager.saveEditingPlaylist();

      const saved = recordDataMock.mock.calls.at(-1)![2] as Playlist;
      expect(saved.items[1]).toEqual({
        type: "html",
        html: "<p>Between</p>",
        minutes: 3,
        pauseForGroup: true,
      });
      expect(PlaylistSchema.parse(saved).items[1]).toEqual(saved.items[1]);
    });
  });

  it("cancelEditingPlaylist discards the draft and returns to discover", async () => {
    const manager = makeManager("user-1");
    await flush();
    await manager.createNewPlaylist();
    expect(manager.editingPlaylist.value).not.toBeNull();
    recordDataMock.mockClear();

    manager.cancelEditingPlaylist();

    expect(manager.editingPlaylist.value).toBeNull();
    expect(manager.view.value).toBe("discover");
    expect(recordDataMock).not.toHaveBeenCalled();
  });

  it("isEditingPlaylistDirty is false for an untouched new playlist", async () => {
    const manager = makeManager("user-1");
    await flush();
    await manager.createNewPlaylist();

    expect(manager.isEditingPlaylistDirty()).toBe(false);
  });

  it("isEditingPlaylistDirty is true after the name, description, cover, or items change", async () => {
    const manager = makeManager("user-1");
    await flush();
    await manager.createNewPlaylist();

    manager.updateEditingPlaylistMetadata({ title: "Evening" });
    expect(manager.isEditingPlaylistDirty()).toBe(true);

    manager.cancelEditingPlaylist();
    await manager.createNewPlaylist();
    manager.updateEditingPlaylistMetadata({ description: "Notes" });
    expect(manager.isEditingPlaylistDirty()).toBe(true);

    manager.cancelEditingPlaylist();
    await manager.createNewPlaylist();
    manager.updateEditingPlaylistMetadata({
      heroImageUrl: "https://example.com/cover.jpg",
    });
    expect(manager.isEditingPlaylistDirty()).toBe(true);

    manager.cancelEditingPlaylist();
    await manager.createNewPlaylist();
    manager.addEditingPlaylistItem({
      type: "html",
      title: "Intro",
      html: "<p>Hi</p>",
    });
    expect(manager.isEditingPlaylistDirty()).toBe(true);
  });

  it("isEditingPlaylistDirty is false after editing an existing playlist without changing it", async () => {
    const manager = makeManager("user-1");
    await flush();
    const playlist = makePlaylist({
      title: "Kept",
      description: "Same",
      heroImageUrl: "https://example.com/cover.jpg",
      items: [{ type: "html", title: "Intro", html: "<p>Hi</p>" }],
    });
    manager.editPlaylist(playlist);

    expect(manager.isEditingPlaylistDirty()).toBe(false);
    manager.updateEditingPlaylistMetadata({ title: "Changed" });
    expect(manager.isEditingPlaylistDirty()).toBe(true);
    manager.updateEditingPlaylistMetadata({ title: "Kept" });
    expect(manager.isEditingPlaylistDirty()).toBe(false);
  });

  describe("link previews", () => {
    const previewResponse = (overrides: Record<string, unknown> = {}) => ({
      success: true,
      cachedUntilMs: START_MS + 60_000,
      title: "The Bible Project",
      description: "Animated videos about every book of the Bible.",
      imageUrl: "https://example.com/og.png",
      siteName: "BibleProject",
      meta: {},
      ...overrides,
    });

    const startEditing = async () => {
      const manager = makeManager("user-1");
      await flush();
      await manager.createNewPlaylist();
      return manager;
    };

    const savedItems = () =>
      (recordDataMock.mock.calls.at(-1)![2] as Playlist).items;

    it("fetches a saved link's preview and stores it with the playlist", async () => {
      getLinkPreviewMock.mockResolvedValue(previewResponse());
      const manager = await startEditing();

      manager.addEditingPlaylistItem({
        type: "link",
        url: "https://example.com/video",
      });
      await flush();

      expect(getLinkPreviewMock).toHaveBeenCalledWith({
        url: "https://example.com/video",
        locale: "en",
      });
      expect(manager.editingPlaylist.value!.items).toEqual([
        {
          type: "link",
          url: "https://example.com/video",
          preview: {
            title: "The Bible Project",
            description: "Animated videos about every book of the Bible.",
            imageUrl: "https://example.com/og.png",
            siteName: "BibleProject",
          },
        },
      ]);

      await manager.saveEditingPlaylist();
      expect(savedItems()[0]).toMatchObject({
        preview: { title: "The Bible Project" },
      });
    });

    it("waits for a preview still in flight when the playlist is saved", async () => {
      let respond!: (value: unknown) => void;
      getLinkPreviewMock.mockReturnValue(
        new Promise((resolve) => {
          respond = resolve;
        })
      );
      const manager = await startEditing();

      manager.addEditingPlaylistItem({
        type: "link",
        url: "https://example.com/late",
      });
      const saving = manager.saveEditingPlaylist();
      respond(previewResponse({ title: "Arrived in time" }));
      await saving;

      expect(savedItems()).toEqual([
        expect.objectContaining({
          url: "https://example.com/late",
          preview: expect.objectContaining({ title: "Arrived in time" }),
        }),
      ]);
    });

    it("saves a link without a preview when the server can't preview it", async () => {
      const manager = await startEditing();

      manager.addEditingPlaylistItem({
        type: "link",
        url: "https://example.com/private",
      });
      await manager.saveEditingPlaylist();

      expect(savedItems()).toEqual([
        { type: "link", url: "https://example.com/private" },
      ]);
    });

    it("saves a link without a preview when the request errors", async () => {
      getLinkPreviewMock.mockRejectedValue(new Error("offline"));
      const manager = await startEditing();

      manager.addEditingPlaylistItem({
        type: "link",
        url: "https://example.com/offline",
      });
      await manager.saveEditingPlaylist();

      expect(savedItems()).toEqual([
        { type: "link", url: "https://example.com/offline" },
      ]);
    });

    it("keeps the preview when a link is edited without changing its URL", async () => {
      getLinkPreviewMock.mockResolvedValue(previewResponse());
      const manager = await startEditing();
      manager.addEditingPlaylistItem({
        type: "link",
        url: "https://example.com/video",
      });
      await flush();
      getLinkPreviewMock.mockClear();

      // The link editor rebuilds the item from its fields, with no preview.
      manager.updateEditingPlaylistItem(0, {
        type: "link",
        url: "https://example.com/video",
        title: "My title",
      });

      // Checked straight away: the preview is carried over, not re-fetched.
      expect(manager.editingPlaylist.value!.items[0]).toMatchObject({
        title: "My title",
        preview: { title: "The Bible Project" },
      });
      await flush();
      expect(getLinkPreviewMock).not.toHaveBeenCalled();
      expect(manager.editingPlaylist.value!.items[0]).toMatchObject({
        title: "My title",
        preview: { title: "The Bible Project" },
      });
    });

    it("fetches a new preview when a link's URL changes", async () => {
      getLinkPreviewMock.mockResolvedValue(previewResponse());
      const manager = await startEditing();
      manager.addEditingPlaylistItem({
        type: "link",
        url: "https://example.com/video",
      });
      await flush();

      getLinkPreviewMock.mockResolvedValue(
        previewResponse({ title: "Another page" })
      );
      manager.updateEditingPlaylistItem(0, {
        type: "link",
        url: "https://example.com/other",
      });
      await flush();

      expect(manager.editingPlaylist.value!.items[0]).toMatchObject({
        url: "https://example.com/other",
        preview: { title: "Another page" },
      });
    });

    it("doesn't bring back a link removed while its preview was loading", async () => {
      let respond!: (value: unknown) => void;
      getLinkPreviewMock.mockReturnValue(
        new Promise((resolve) => {
          respond = resolve;
        })
      );
      const manager = await startEditing();
      manager.addEditingPlaylistItem({ type: "html", html: "<p>keep</p>" });
      manager.addEditingPlaylistItem({
        type: "link",
        url: "https://example.com/gone",
      });

      manager.removeEditingPlaylistItem(1);
      respond(previewResponse());
      await flush();

      expect(manager.editingPlaylist.value!.items).toEqual([
        { type: "html", html: "<p>keep</p>" },
      ]);
    });

    it("saves without the preview once Save stops waiting for it", async () => {
      // Never answers: the cutoff is the only thing that lets Save finish.
      getLinkPreviewMock.mockReturnValue(new Promise(() => undefined));
      const manager = await startEditing();
      vi.useFakeTimers();
      try {
        manager.addEditingPlaylistItem({
          type: "link",
          url: "https://example.com/hangs",
        });
        let saved = false;
        const saving = manager.saveEditingPlaylist().then(() => {
          saved = true;
        });

        await vi.advanceTimersByTimeAsync(2900);
        expect(saved).toBe(false);
        await vi.advanceTimersByTimeAsync(100);
        await saving;

        expect(savedItems()).toEqual([
          { type: "link", url: "https://example.com/hangs" },
        ]);
        expect(manager.editingPlaylist.value).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    it("ignores a preview that lands after the playlist was saved", async () => {
      let respond!: (value: unknown) => void;
      getLinkPreviewMock.mockReturnValue(
        new Promise((resolve) => {
          respond = resolve;
        })
      );
      const manager = await startEditing();
      vi.useFakeTimers();
      try {
        manager.addEditingPlaylistItem({
          type: "link",
          url: "https://example.com/late",
        });
        const saving = manager.saveEditingPlaylist();
        await vi.advanceTimersByTimeAsync(3000);
        await saving;
        // Reopened straight away: the late preview must not land in it either.
        manager.editPlaylist(manager.userPlaylists.value[0]!);
        const writes = recordDataMock.mock.calls.length;

        respond(previewResponse());
        await vi.advanceTimersByTimeAsync(0);

        expect(recordDataMock.mock.calls.length).toBe(writes);
        expect(manager.userPlaylists.value[0]!.items).toEqual([
          { type: "link", url: "https://example.com/late" },
        ]);
      } finally {
        vi.useRealTimers();
      }
    });

    it("fetches previews for links that don't have one when a playlist is opened for editing", async () => {
      getLinkPreviewMock.mockResolvedValue(previewResponse());
      const manager = makeManager("user-1");
      await flush();
      manager.editPlaylist(
        makePlaylist({
          items: [
            { type: "link", url: "https://example.com/old" },
            {
              type: "link",
              url: "https://example.com/has-one",
              preview: { title: "Already here" },
            },
          ],
        })
      );
      await flush();

      expect(getLinkPreviewMock).toHaveBeenCalledTimes(1);
      expect(
        manager.editingPlaylist.value!.items.map(
          (item) => item.type === "link" && item.preview?.title
        )
      ).toEqual(["The Bible Project", "Already here"]);
      // Filled in, not edited: closing shouldn't ask about unsaved changes.
      expect(manager.isEditingPlaylistDirty()).toBe(false);

      await manager.saveEditingPlaylist();
      expect(savedItems()[0]).toMatchObject({
        preview: { title: "The Bible Project" },
      });
    });

    describe("of a scripture step's video", () => {
      const VIDEO_URL = "https://www.youtube.com/watch?v=abc123";
      const scripture = {
        type: "bible-verse" as const,
        ref: { bookId: "GEN", chapter: 1 },
      };

      it("fetches the video's preview and saves it with the step", async () => {
        getLinkPreviewMock.mockResolvedValue(
          previewResponse({ title: "Creation", meta: { author_name: "BP" } })
        );
        const manager = await startEditing();

        manager.addEditingPlaylistItem({
          ...scripture,
          video: { url: VIDEO_URL },
        });
        await flush();

        expect(getLinkPreviewMock).toHaveBeenCalledWith({
          url: VIDEO_URL,
          locale: "en",
        });
        expect(manager.editingPlaylist.value!.items[0]).toMatchObject({
          video: {
            url: VIDEO_URL,
            preview: { title: "Creation", author: "BP" },
          },
        });

        await manager.saveEditingPlaylist();
        expect(savedItems()[0]).toMatchObject({
          video: { url: VIDEO_URL, preview: { title: "Creation" } },
        });
      });

      it("keeps the video's preview when the step's note is edited", async () => {
        getLinkPreviewMock.mockResolvedValue(previewResponse());
        const manager = await startEditing();
        manager.addEditingPlaylistItem({
          ...scripture,
          video: { url: VIDEO_URL },
        });
        await flush();
        getLinkPreviewMock.mockClear();

        manager.updateEditingPlaylistItem(0, {
          ...scripture,
          note: "<p>Light</p>",
          video: { url: VIDEO_URL },
        });

        expect(manager.editingPlaylist.value!.items[0]).toMatchObject({
          note: "<p>Light</p>",
          video: { preview: { title: "The Bible Project" } },
        });
        await flush();
        expect(getLinkPreviewMock).not.toHaveBeenCalled();
      });

      it("doesn't count the video's preview filling in as an unsaved change", async () => {
        getLinkPreviewMock.mockResolvedValue(previewResponse());
        const manager = makeManager("user-1");
        await flush();
        manager.editPlaylist(
          makePlaylist({ items: [{ ...scripture, video: { url: VIDEO_URL } }] })
        );
        await flush();

        expect(manager.editingPlaylist.value!.items[0]).toMatchObject({
          video: { preview: { title: "The Bible Project" } },
        });
        expect(manager.isEditingPlaylistDirty()).toBe(false);
      });
    });

    it("drops an image URL that isn't http(s)", async () => {
      getLinkPreviewMock.mockResolvedValue(
        previewResponse({ imageUrl: "javascript:alert(1)" })
      );
      const manager = await startEditing();

      manager.addEditingPlaylistItem({
        type: "link",
        url: "https://example.com/video",
      });
      await flush();

      const item = manager.editingPlaylist.value!.items[0]!;
      expect(item.type === "link" && item.preview).toEqual({
        title: "The Bible Project",
        description: "Animated videos about every book of the Bible.",
        siteName: "BibleProject",
      });
    });

    it("asks the server only once for a URL used twice", async () => {
      getLinkPreviewMock.mockResolvedValue(previewResponse());
      const manager = await startEditing();

      manager.addEditingPlaylistItem({
        type: "link",
        url: "https://example.com/video",
      });
      manager.addEditingPlaylistItem({
        type: "link",
        url: "https://example.com/video",
      });
      await flush();

      expect(getLinkPreviewMock).toHaveBeenCalledTimes(1);
      expect(
        manager.editingPlaylist.value!.items.map(
          (item) => item.type === "link" && item.preview?.title
        )
      ).toEqual(["The Bible Project", "The Bible Project"]);
    });

    describe("a video whose preview can't be had", () => {
      const VIDEO_URL = "https://www.youtube.com/watch?v=abc123";
      const step = (
        extra: Partial<Extract<PlaylistItemData, { type: "bible-verse" }>> = {}
      ): PlaylistItemData => ({
        type: "bible-verse",
        ref: { bookId: "GEN", chapter: 1 },
        video: { url: VIDEO_URL },
        ...extra,
      });

      // The server can't preview it: the default `getLinkPreviewMock` answer.
      const failedOnce = async () => {
        const manager = await startEditing();
        manager.addEditingPlaylistItem(step());
        await flush();
        expect(getLinkPreviewMock).toHaveBeenCalledTimes(1);
        return manager;
      };

      it("isn't asked for again while only the step's note changes", async () => {
        const manager = await failedOnce();

        for (const noteTitle of ["L", "Li", "Lig", "Ligh", "Light"]) {
          manager.updateEditingPlaylistItem(0, step({ noteTitle }));
          await flush();
        }

        expect(getLinkPreviewMock).toHaveBeenCalledTimes(1);
      });

      it("is asked for again once its link changes, even back to the same one", async () => {
        const manager = await failedOnce();

        // The box cleared, then the link typed back in.
        manager.updateEditingPlaylistItem(0, step({ video: undefined }));
        manager.updateEditingPlaylistItem(0, step());
        await flush();

        expect(getLinkPreviewMock).toHaveBeenCalledTimes(2);
      });

      it("is asked for again the next time the playlist is edited", async () => {
        const playlist = makePlaylist({ items: [step()] });
        const manager = makeManager("user-1");
        await flush();
        manager.editPlaylist(playlist);
        await flush();
        expect(getLinkPreviewMock).toHaveBeenCalledTimes(1);

        manager.cancelEditingPlaylist();
        manager.editPlaylist(playlist);
        await flush();

        expect(getLinkPreviewMock).toHaveBeenCalledTimes(2);
      });
    });

    it("isn't asked for a step video link that can't play", async () => {
      const manager = await startEditing();

      for (const url of ["https://example.com/page", "not a link"]) {
        manager.addEditingPlaylistItem({
          type: "bible-verse",
          ref: { bookId: "GEN", chapter: 1 },
          video: { url },
        });
      }
      await flush();

      expect(getLinkPreviewMock).not.toHaveBeenCalled();
    });
  });

  describe("chat AI context", () => {
    /** Finds a registered tool by name from the most recent `addContext` call. */
    const getTool = (name: string) => {
      const call = lastChatsAddContext.mock.calls.at(
        -1
      )?.[0] as IdentifiedLocalChatContext;
      const tool = call.tools?.find((t) => t.name === name);
      if (!tool) {
        throw new Error(`Tool "${name}" was not registered`);
      }
      return tool;
    };

    it("registers the playlist-editing tools once the editor opens", async () => {
      const manager = makeManager("user-1");
      await flush();
      expect(lastChatsAddContext).not.toHaveBeenCalled();

      await manager.createNewPlaylist();

      expect(lastChatsAddContext).toHaveBeenCalledTimes(1);
      const context = lastChatsAddContext.mock.calls[0]![0];
      expect(context.id).toBe("playlist-editor");
      expect(context.tools.map((t: { name: string }) => t.name).sort()).toEqual(
        [
          "insertPlaylistItem",
          "movePlaylistItem",
          "deletePlaylistItem",
          "updatePlaylistItem",
          "updatePlaylistMetadata",
          "getPlaylistState",
        ].sort()
      );
    });

    it("withdraws the tools when the editor closes via cancel", async () => {
      const manager = makeManager("user-1");
      await flush();
      await manager.createNewPlaylist();
      // The registration effect also fires once at manager creation (while
      // nothing is being edited yet), so reset the spy to isolate the call
      // that matters: the one triggered by leaving the editor.
      lastChatsRemoveContext.mockClear();

      manager.cancelEditingPlaylist();

      expect(lastChatsRemoveContext).toHaveBeenCalledWith("playlist-editor");
    });

    it("withdraws the tools when the editor closes via save", async () => {
      const manager = makeManager("user-1");
      await flush();
      await manager.createNewPlaylist();

      await manager.saveEditingPlaylist();

      expect(lastChatsRemoveContext).toHaveBeenCalledWith("playlist-editor");
    });

    it("does not register tools when no playlist is being edited", async () => {
      const manager = makeManager("user-1");
      await flush();

      expect(manager.editingPlaylist.value).toBeNull();
      expect(lastChatsAddContext).not.toHaveBeenCalled();
    });

    it("the registered tools operate on whatever playlist is currently being edited", async () => {
      const manager = makeManager("user-1");
      await flush();
      await manager.createNewPlaylist();

      await getTool("insertPlaylistItem").function({
        index: 0,
        type: "link",
        bibleVerse: null,
        link: { title: null, url: "https://example.com" },
        html: null,
      });
      expect(manager.editingPlaylist.value!.items).toEqual([
        { type: "link", url: "https://example.com" },
      ]);

      await getTool("updatePlaylistMetadata").function({
        title: "My AI Playlist",
        description: "Made with AI",
      });
      expect(manager.editingPlaylist.value!.title).toBe("My AI Playlist");
      expect(manager.editingPlaylist.value!.description).toBe("Made with AI");

      await getTool("deletePlaylistItem").function({ index: 0 });
      expect(manager.editingPlaylist.value!.items).toEqual([]);
    });

    it("getPlaylistState reflects the current live contents of the playlist being edited", async () => {
      const manager = makeManager("user-1");
      await flush();
      await manager.createNewPlaylist();

      await getTool("insertPlaylistItem").function({
        index: 0,
        type: "link",
        bibleVerse: null,
        link: { title: null, url: "https://example.com" },
        html: null,
      });
      await getTool("updatePlaylistMetadata").function({
        title: "My AI Playlist",
        description: "Made with AI",
      });

      const state = JSON.parse(
        (await getTool("getPlaylistState").function({})) as string
      );
      expect(state).toEqual({
        title: "My AI Playlist",
        description: "Made with AI",
        items: [
          {
            type: "link",
            bibleVerse: null,
            link: { title: null, url: "https://example.com" },
            html: null,
          },
        ],
      });
    });

    it("keeps a scripture note through the AI tools", async () => {
      const manager = makeManager("user-1");
      await flush();
      await manager.createNewPlaylist();
      manager.addEditingPlaylistItem({
        type: "bible-verse",
        ref: { bookId: "JHN", chapter: 3, verse: 16 },
        note: "<p><strong>Love</strong> first</p>",
        noteTitle: "Love first",
      });

      const state = JSON.parse(
        (await getTool("getPlaylistState").function({})) as string
      );
      expect(state.items[0].bibleVerse.note).toBe(
        "<p><strong>Love</strong> first</p>"
      );
      expect(state.items[0].bibleVerse.noteTitle).toBe("Love first");

      // The AI edits the reference and hands the note back with it.
      await getTool("updatePlaylistItem").function({
        ...state.items[0],
        index: 0,
        bibleVerse: {
          ...state.items[0].bibleVerse,
          ref: { ...state.items[0].bibleVerse.ref, endVerse: 17 },
        },
      });

      expect(manager.editingPlaylist.value!.items).toEqual([
        {
          type: "bible-verse",
          ref: { bookId: "JHN", chapter: 3, verse: 16, endVerse: 17 },
          note: "<p><strong>Love</strong> first</p>",
          noteTitle: "Love first",
        },
      ]);
    });

    describe("an AI edit of a step", () => {
      const VIDEO_URL = "https://www.youtube.com/watch?v=abc123";

      /**
       * Opens a playlist holding `item`, then has the AI read the step back
       * and hand it over again, changed by `edit`, as an AI editing it would.
       */
      async function editByAi(
        item: PlaylistItemData,
        edit: (
          seen: Record<string, unknown> & { type: string }
        ) => Record<string, unknown>
      ) {
        const manager = makeManager("user-1");
        await flush();
        await manager.createNewPlaylist();
        manager.addEditingPlaylistItem(item);
        const state = JSON.parse(
          (await getTool("getPlaylistState").function({})) as string
        );
        await getTool("updatePlaylistItem").function({
          ...edit(state.items[0]),
          index: 0,
        });
        return manager.editingPlaylist.value!.items[0]!;
      }

      it("keeps what the AI never sees on a scripture step", async () => {
        const step = await editByAi(
          {
            type: "bible-verse",
            ref: { bookId: "JHN", chapter: 3, verse: 16 },
            translationId: "BSB",
            note: "<p>A long note about love.</p>",
            video: { url: VIDEO_URL, preview: { title: "Love" } },
            compare: { ref: { bookId: "ROM", chapter: 5, verse: 8 } },
            minutes: 5,
            pauseForGroup: true,
            leaderOnly: true,
          },
          (seen) => ({
            ...seen,
            bibleVerse: {
              ...(seen.bibleVerse as object),
              note: "<p>Love.</p>",
            },
          })
        );

        expect(step).toEqual({
          type: "bible-verse",
          ref: { bookId: "JHN", chapter: 3, verse: 16 },
          translationId: "BSB",
          note: "<p>Love.</p>",
          video: { url: VIDEO_URL, preview: { title: "Love" } },
          compare: { ref: { bookId: "ROM", chapter: 5, verse: 8 } },
          minutes: 5,
          pauseForGroup: true,
          leaderOnly: true,
        });
      });

      it("keeps a question's hint and answer", async () => {
        const step = await editByAi(
          {
            type: "html",
            title: "Think",
            html: "<p>What does this mean?</p>",
            question: {
              hint: "<p>Look at verse 2.</p>",
              answer: "<p>Love.</p>",
            },
          },
          (seen) => ({
            ...seen,
            html: { title: "Think it over", html: "<p>What does it mean?</p>" },
          })
        );

        expect(step).toEqual({
          type: "html",
          title: "Think it over",
          html: "<p>What does it mean?</p>",
          question: { hint: "<p>Look at verse 2.</p>", answer: "<p>Love.</p>" },
        });
      });

      it("keeps a link's embed and transcript settings", async () => {
        const step = await editByAi(
          {
            type: "link",
            title: "Talk",
            url: VIDEO_URL,
            embed: true,
            transcript: true,
            preview: { title: "The talk" },
          },
          (seen) => ({ ...seen, link: { title: "The talk", url: VIDEO_URL } })
        );

        expect(step).toEqual({
          type: "link",
          title: "The talk",
          url: VIDEO_URL,
          embed: true,
          transcript: true,
          preview: { title: "The talk" },
        });
      });

      it("still lets the AI clear a note", async () => {
        const step = await editByAi(
          {
            type: "bible-verse",
            ref: { bookId: "JHN", chapter: 3, verse: 16 },
            note: "<p>A note.</p>",
            noteTitle: "Love",
            video: { url: VIDEO_URL },
          },
          (seen) => ({
            ...seen,
            bibleVerse: {
              ...(seen.bibleVerse as object),
              note: null,
              noteTitle: null,
            },
          })
        );

        expect(step).toEqual({
          type: "bible-verse",
          ref: { bookId: "JHN", chapter: 3, verse: 16 },
          video: { url: VIDEO_URL },
        });
      });

      it("drops a link's old preview when the AI changes its address", async () => {
        const step = await editByAi(
          {
            type: "link",
            url: VIDEO_URL,
            preview: { title: "The talk" },
          },
          (seen) => ({
            ...seen,
            link: { title: null, url: "https://example.com/other" },
          })
        );

        expect(step).toMatchObject({
          type: "link",
          url: "https://example.com/other",
        });
        expect(
          (step as { preview?: { title?: string } }).preview?.title
        ).not.toBe("The talk");
      });

      it("carries nothing over when the AI changes the step's type", async () => {
        const step = await editByAi(
          {
            type: "bible-verse",
            ref: { bookId: "JHN", chapter: 3, verse: 16 },
            video: { url: VIDEO_URL },
            minutes: 5,
          },
          () => ({
            type: "html",
            bibleVerse: null,
            link: null,
            html: { title: null, html: "<p>Pray.</p>" },
          })
        );

        expect(step).toEqual({ type: "html", html: "<p>Pray.</p>" });
      });
    });

    it("getPlaylistState reports an error when nothing is being edited", async () => {
      const manager = makeManager("user-1");
      await flush();
      await manager.createNewPlaylist();
      const getPlaylistState = getTool("getPlaylistState");
      manager.cancelEditingPlaylist();

      await expect(getPlaylistState.function({})).resolves.toBe(
        "error: no playlist is currently being edited"
      );
    });

    it("insertPlaylistItem inserts each AI item type at the given index", async () => {
      const manager = makeManager("user-1");
      await flush();
      await manager.createNewPlaylist();
      const insertPlaylistItem = getTool("insertPlaylistItem");

      await insertPlaylistItem.function({
        index: 0,
        type: "bible-verse",
        bibleVerse: {
          ref: {
            bookId: "JHN",
            chapter: 3,
            verse: 16,
            endChapter: null,
            endVerse: null,
          },
        },
        link: null,
        html: null,
      });
      await insertPlaylistItem.function({
        index: 1,
        type: "html",
        bibleVerse: null,
        link: null,
        html: { title: "Note", html: "<p>hi</p>" },
      });
      // Inserting at 0 again pushes both earlier items back.
      await insertPlaylistItem.function({
        index: 0,
        type: "link",
        bibleVerse: null,
        link: { title: null, url: "https://example.com" },
        html: null,
      });

      expect(manager.editingPlaylist.value!.items).toEqual([
        { type: "link", url: "https://example.com" },
        { type: "bible-verse", ref: { bookId: "JHN", chapter: 3, verse: 16 } },
        { type: "html", title: "Note", html: "<p>hi</p>" },
      ]);
    });

    it("insertPlaylistItem reports an error for an out-of-range index", async () => {
      const manager = makeManager("user-1");
      await flush();
      await manager.createNewPlaylist();
      const insertPlaylistItem = getTool("insertPlaylistItem");

      await expect(
        insertPlaylistItem.function({
          index: 5,
          type: "html",
          bibleVerse: null,
          link: null,
          html: { title: null, html: "<p>hi</p>" },
        })
      ).resolves.toBe("error: index out of range (0-0)");
      expect(manager.editingPlaylist.value!.items).toEqual([]);
    });

    it("insertPlaylistItem reports an error instead of throwing when the type's matching field is missing", async () => {
      const manager = makeManager("user-1");
      await flush();
      await manager.createNewPlaylist();
      const insertPlaylistItem = getTool("insertPlaylistItem");

      await expect(
        insertPlaylistItem.function({
          index: 0,
          type: "bible-verse",
          bibleVerse: null,
          link: null,
          html: null,
        })
      ).resolves.toBe(
        'error: Item has type "bible-verse" but no bibleVerse was provided.'
      );
      expect(manager.editingPlaylist.value!.items).toEqual([]);
    });

    it("updatePlaylistItem reports an error instead of throwing when the type's matching field is missing", async () => {
      const manager = makeManager("user-1");
      await flush();
      await manager.createNewPlaylist();
      const insertPlaylistItem = getTool("insertPlaylistItem");
      await insertPlaylistItem.function({
        index: 0,
        type: "link",
        bibleVerse: null,
        link: { title: null, url: "https://example.com" },
        html: null,
      });
      const updatePlaylistItem = getTool("updatePlaylistItem");

      await expect(
        updatePlaylistItem.function({
          index: 0,
          type: "html",
          bibleVerse: null,
          link: null,
          html: null,
        })
      ).resolves.toBe('error: Item has type "html" but no html was provided.');
      expect(manager.editingPlaylist.value!.items).toEqual([
        { type: "link", url: "https://example.com" },
      ]);
    });

    it("insertPlaylistItem reports an error when nothing is being edited", async () => {
      const manager = makeManager("user-1");
      await flush();
      await manager.createNewPlaylist();
      const insertPlaylistItem = getTool("insertPlaylistItem");
      manager.cancelEditingPlaylist();

      await expect(
        insertPlaylistItem.function({
          index: 0,
          type: "html",
          bibleVerse: null,
          link: null,
          html: { title: null, html: "<p>hi</p>" },
        })
      ).resolves.toBe("error: no editing playlist");
    });

    it("movePlaylistItem reorders items in the currently-edited playlist", async () => {
      const manager = makeManager("user-1");
      await flush();
      await manager.createNewPlaylist();
      manager.addEditingPlaylistItem({ type: "html", html: "<p>a</p>" });
      manager.addEditingPlaylistItem({ type: "html", html: "<p>b</p>" });
      manager.addEditingPlaylistItem({ type: "html", html: "<p>c</p>" });
      const movePlaylistItem = getTool("movePlaylistItem");

      await expect(
        movePlaylistItem.function({ originalIndex: 0, newIndex: 2 })
      ).resolves.toBe("success");

      expect(manager.editingPlaylist.value!.items).toEqual([
        { type: "html", html: "<p>b</p>" },
        { type: "html", html: "<p>c</p>" },
        { type: "html", html: "<p>a</p>" },
      ]);
    });

    it("movePlaylistItem reports an error for an out-of-range index", async () => {
      const manager = makeManager("user-1");
      await flush();
      await manager.createNewPlaylist();
      manager.addEditingPlaylistItem({ type: "html", html: "<p>a</p>" });
      const movePlaylistItem = getTool("movePlaylistItem");

      await expect(
        movePlaylistItem.function({ originalIndex: 0, newIndex: 5 })
      ).resolves.toBe("error: target index out of range (0-0) or equal");
      expect(manager.editingPlaylist.value!.items).toEqual([
        { type: "html", html: "<p>a</p>" },
      ]);
    });

    it("movePlaylistItem reports an error when nothing is being edited", async () => {
      const manager = makeManager("user-1");
      await flush();
      await manager.createNewPlaylist();
      const movePlaylistItem = getTool("movePlaylistItem");
      manager.cancelEditingPlaylist();

      await expect(
        movePlaylistItem.function({ originalIndex: 0, newIndex: 1 })
      ).resolves.toBe("error: no editing playlist");
    });

    it("updatePlaylistMetadata reports an error when nothing is being edited", async () => {
      const manager = makeManager("user-1");
      await flush();
      await manager.createNewPlaylist();
      const updatePlaylistMetadata = getTool("updatePlaylistMetadata");
      manager.cancelEditingPlaylist();

      await expect(
        updatePlaylistMetadata.function({
          title: "Too late",
          description: null,
        })
      ).resolves.toBe("error: no playlist is currently being edited");
    });
  });

  it("startPlaying returns null when there is no active tab to play on", async () => {
    const tabs = {
      tabs: signal([]),
      selectedTabId: signal(""),
    } as unknown as TabsArg;
    const manager = makeManager("user-1", tabs);
    await flush();
    const playlist = makePlaylist({
      items: [{ type: "html", html: "<p>hi</p>" }],
    });

    const result = manager.startPlaying(playlist);

    expect(result).toBeNull();
    expect(manager.playing.value).toBeNull();
  });

  describe("startPlaying while Audio Reader is playing", () => {
    const listen = (
      readingState: NonNullable<TabArg>["readingState"],
      position: number
    ) => {
      const isPlaying = signal(true);
      const currentTime = signal(position);
      const play = vi.fn(() => {
        isPlaying.value = true;
      });
      const pause = vi.fn(() => {
        isPlaying.value = false;
      });
      const stop = vi.fn();
      const controller: AudioPlaybackController = {
        unit: "seconds",
        isPlaying,
        currentTime,
        duration: signal<number | null>(100),
        play,
        pause,
        seek: vi.fn(),
        stop,
      };
      lastAudioPlayback.show(readingState, controller);
      return { isPlaying, currentTime, controller, play, pause, stop };
    };

    const renderPauseDialog = () => {
      const container = document.createElement("div");
      document.body.appendChild(container);
      act(() => {
        render(
          h(I18nProvider, {
            i18n: lastI18n,
            children: h(ModalHost, {
              manager: lastModals,
              isMobile: signal(false),
            }),
          }),
          container
        );
      });
      const click = (label: string) => {
        const button = Array.from(container.querySelectorAll("button")).find(
          (candidate) => candidate.textContent === label
        );
        expect(button).toBeTruthy();
        act(() => {
          button!.click();
        });
      };
      return {
        click,
        cleanup: () => {
          render(null, container);
          container.remove();
        },
      };
    };

    const htmlPlaylist = () =>
      makePlaylist({
        items: [{ type: "html", html: "<p>hi</p>" }],
      });

    it("asks before pausing, and Cancel leaves Audio Reader playing", async () => {
      const tab = makeTab("tab-1", selectTranslationAndChapterMock);
      const manager = makeManager("user-1", makeTabs(tab));
      await flush();
      const audio = listen(tab.readingState, 12);

      const result = manager.startPlaying(htmlPlaylist());
      expect(result).toBeNull();
      expect(manager.playing.value).toBeNull();
      expect(
        lastModals.modals.value.some(
          (modal) => modal.id === "playlist-pause-audio-reader"
        )
      ).toBe(true);
      expect(audio.pause).not.toHaveBeenCalled();
      expect(audio.isPlaying.value).toBe(true);

      const dialog = renderPauseDialog();
      try {
        dialog.click("Cancel");
      } finally {
        dialog.cleanup();
      }
      await flush();

      expect(manager.playing.value).toBeNull();
      expect(audio.pause).not.toHaveBeenCalled();
      expect(audio.isPlaying.value).toBe(true);
    });

    it("pauses every tab on confirm and leaves them paused at that place when the playlist ends", async () => {
      const first = makeTab("tab-1", selectTranslationAndChapterMock);
      const second = makeTab("tab-2", selectTranslationAndChapterMock);
      const tabs = makeTabs(first);
      tabs.tabs.value = [first, second];
      const manager = makeManager("user-1", tabs);
      await flush();
      const here = listen(first.readingState, 12);
      const elsewhere = listen(second.readingState, 34);

      expect(manager.startPlaying(htmlPlaylist())).toBeNull();
      const dialog = renderPauseDialog();
      try {
        dialog.click("Play playlist");
      } finally {
        dialog.cleanup();
      }
      await flush();

      expect(manager.playing.value).not.toBeNull();
      expect(here.pause).toHaveBeenCalledTimes(1);
      expect(elsewhere.pause).toHaveBeenCalledTimes(1);
      expect(here.stop).not.toHaveBeenCalled();
      expect(elsewhere.stop).not.toHaveBeenCalled();
      expect(here.currentTime.value).toBe(12);
      expect(elsewhere.currentTime.value).toBe(34);
      expect(here.isPlaying.value).toBe(false);
      expect(elsewhere.isPlaying.value).toBe(false);
      expect(lastAudioPlayback.controllerFor(first.readingState)).toBe(
        here.controller
      );
      expect(lastAudioPlayback.controllerFor(second.readingState)).toBe(
        elsewhere.controller
      );

      manager.stopPlaying();
      await flush();

      expect(here.play).not.toHaveBeenCalled();
      expect(elsewhere.play).not.toHaveBeenCalled();
      expect(here.isPlaying.value).toBe(false);
      expect(elsewhere.isPlaying.value).toBe(false);
      expect(here.currentTime.value).toBe(12);
      expect(elsewhere.currentTime.value).toBe(34);
    });

    it("goes back to the chapter Audio Reader paused in, still paused", async () => {
      const tab = makeTab("tab-1", selectTranslationAndChapterMock);
      tab.readingState.bookId.value = "JHN";
      tab.readingState.chapterNumber.value = 3;
      const manager = makeManager("user-1", makeTabs(tab));
      await flush();
      const audio = listen(tab.readingState, 12);

      expect(manager.startPlaying(htmlPlaylist())).toBeNull();
      const dialog = renderPauseDialog();
      try {
        dialog.click("Play playlist");
      } finally {
        dialog.cleanup();
      }
      await flush();

      tab.readingState.bookId.value = "GEN";
      tab.readingState.chapterNumber.value = 1;
      selectTranslationAndChapterMock.mockClear();

      manager.stopPlaying();
      await flush();

      expect(selectTranslationAndChapterMock).toHaveBeenCalledWith(
        "BSB",
        "JHN",
        3,
        { updateUrl: false }
      );
      expect(audio.play).not.toHaveBeenCalled();
      expect(audio.currentTime.value).toBe(12);
      expect(audio.isPlaying.value).toBe(false);
    });

    it("writes the restored Audio Reader chapter to the address bar after Stop", async () => {
      const tab = makeTab("tab-1", selectTranslationAndChapterMock);
      tab.readingState.bookId.value = "JHN";
      tab.readingState.chapterNumber.value = 3;
      selectTranslationAndChapterMock.mockImplementation(
        async (
          _translationId: string,
          bookId: string,
          chapterNumber: number
        ) => {
          tab.readingState.bookId.value = bookId;
          tab.readingState.chapterNumber.value = chapterNumber;
        }
      );
      const tabs = makeTabs(tab);
      const manager = makeManager(
        "user-1",
        tabs,
        "http://localhost:3000/en/BSB/john/3"
      );
      // leaveStaticPage in production reads the selected tab and replaces the
      // address; the harness stub must do the same so we can assert the URL.
      (tabs.leaveStaticPage as Mock).mockImplementation(() => {
        const bookId = tab.readingState.bookId.peek();
        const chapter = tab.readingState.chapterNumber.peek();
        const translationId = tab.readingState.translationId.peek();
        if (!bookId) {
          return;
        }
        lastNavigation.replace(
          `/en/${translationId}/${bookId === "JHN" ? "john" : "genesis"}/${chapter}`
        );
      });
      await flush();
      listen(tab.readingState, 12);

      expect(manager.startPlaying(htmlPlaylist())).toBeNull();
      const dialog = renderPauseDialog();
      try {
        dialog.click("Play playlist");
      } finally {
        dialog.cleanup();
      }
      await flush();

      // Playlist moved the reader (and address) to another book.
      tab.readingState.bookId.value = "GEN";
      tab.readingState.chapterNumber.value = 1;
      lastNavigation.replace("/en/BSB/genesis/1");
      expect(lastNavigation.currentUrl.value.pathname).toBe(
        "/en/BSB/genesis/1"
      );

      manager.stopPlaying();
      await flush();

      expect(tab.readingState.bookId.value).toBe("JHN");
      expect(tab.readingState.chapterNumber.value).toBe(3);
      expect(lastNavigation.currentUrl.value.pathname).toBe("/en/BSB/john/3");
      expect(tabs.leaveStaticPage).toHaveBeenCalled();
    });

    it("does not rewrite the address bar when a background playlist ends and restores", async () => {
      const first = makeTab("tab-1", selectTranslationAndChapterMock);
      const second = makeTab("tab-2", selectTranslationAndChapterMock);
      first.readingState.bookId.value = "JHN";
      first.readingState.chapterNumber.value = 3;
      selectTranslationAndChapterMock.mockImplementation(
        async (
          _translationId: string,
          bookId: string,
          chapterNumber: number
        ) => {
          first.readingState.bookId.value = bookId;
          first.readingState.chapterNumber.value = chapterNumber;
        }
      );
      const tabs = makeTabs(first);
      tabs.tabs.value = [first, second];
      const manager = makeManager(
        "user-1",
        tabs,
        "http://localhost:3000/en/BSB/john/3"
      );
      await flush();
      listen(first.readingState, 12);

      expect(manager.startPlaying(htmlPlaylist())).toBeNull();
      const dialog = renderPauseDialog();
      try {
        dialog.click("Play playlist");
      } finally {
        dialog.cleanup();
      }
      await flush();

      first.readingState.bookId.value = "GEN";
      first.readingState.chapterNumber.value = 1;
      // Looking at another tab when the background playlist ends.
      tabs.selectedTabId.value = second.id;
      lastNavigation.replace("/en/BSB/exodus/2");
      (tabs.leaveStaticPage as Mock).mockClear();

      first.readingState.disableExtension("playlist");
      await flush();

      expect(first.readingState.bookId.value).toBe("JHN");
      expect(first.readingState.chapterNumber.value).toBe(3);
      expect(tabs.leaveStaticPage).not.toHaveBeenCalled();
      expect(lastNavigation.currentUrl.value.pathname).toBe("/en/BSB/exodus/2");
    });

    it("switching tabs does not resume Audio Reader or move the playlist's chapter", async () => {
      const first = makeTab("tab-1", selectTranslationAndChapterMock);
      const second = makeTab("tab-2", selectTranslationAndChapterMock);
      const tabs = makeTabs(first);
      tabs.tabs.value = [first, second];
      const manager = makeManager("user-1", tabs);
      await flush();
      const audio = listen(first.readingState, 12);
      first.readingState.bookId.value = "JHN";
      first.readingState.chapterNumber.value = 3;

      expect(manager.startPlaying(htmlPlaylist())).toBeNull();
      const dialog = renderPauseDialog();
      try {
        dialog.click("Play playlist");
      } finally {
        dialog.cleanup();
      }
      await flush();
      first.readingState.bookId.value = "GEN";
      first.readingState.chapterNumber.value = 1;
      selectTranslationAndChapterMock.mockClear();

      tabs.selectedTabId.value = second.id;
      const url = new URL(lastNavigation.currentUrl.value);
      url.searchParams.set("book", "EXO");
      url.searchParams.delete("playlist");
      url.searchParams.delete("playlistStep");
      lastNavigation.push(url.toString());
      await flush();

      expect(first.readingState.isExtensionEnabled("playlist")).toBe(true);
      expect(audio.play).not.toHaveBeenCalled();
      expect(audio.isPlaying.value).toBe(false);
      expect(selectTranslationAndChapterMock).not.toHaveBeenCalled();
    });

    it("stopping another tab's playlist does not resume narration this one paused", async () => {
      const first = makeTab("tab-1", selectTranslationAndChapterMock);
      const second = makeTab("tab-2", selectTranslationAndChapterMock);
      const tabs = makeTabs(first);
      tabs.tabs.value = [first, second];
      const manager = makeManager("user-1", tabs);
      await flush();
      const audio = listen(first.readingState, 12);

      expect(manager.startPlaying(htmlPlaylist())).toBeNull();
      const dialog = renderPauseDialog();
      try {
        dialog.click("Play playlist");
      } finally {
        dialog.cleanup();
      }
      await flush();

      tabs.selectedTabId.value = second.id;
      manager.startPlaying(
        makePlaylist({ id: "other", items: [{ type: "html", html: "b" }] })
      );
      manager.stopPlaying();
      await flush();

      expect(first.readingState.isExtensionEnabled("playlist")).toBe(true);
      expect(audio.play).not.toHaveBeenCalled();
      expect(audio.isPlaying.value).toBe(false);
    });

    it("leaves Audio Reader paused when the playlist extension goes away without Stop", async () => {
      const tab = makeTab("tab-1", selectTranslationAndChapterMock);
      const manager = makeManager("user-1", makeTabs(tab));
      await flush();
      const audio = listen(tab.readingState, 12);

      expect(manager.startPlaying(htmlPlaylist())).toBeNull();
      const dialog = renderPauseDialog();
      try {
        dialog.click("Play playlist");
      } finally {
        dialog.cleanup();
      }
      await flush();
      expect(audio.play).not.toHaveBeenCalled();

      tab.readingState.disableExtension("playlist");
      await flush();

      expect(audio.play).not.toHaveBeenCalled();
      expect(audio.isPlaying.value).toBe(false);
      expect(audio.currentTime.value).toBe(12);
    });

    it("drops the paused narration when its tab is already closed", async () => {
      const tab = makeTab("tab-1", selectTranslationAndChapterMock);
      const tabs = makeTabs(tab);
      const manager = makeManager("user-1", tabs);
      await flush();
      const audio = listen(tab.readingState, 12);

      expect(manager.startPlaying(htmlPlaylist())).toBeNull();
      const dialog = renderPauseDialog();
      try {
        dialog.click("Play playlist");
      } finally {
        dialog.cleanup();
      }
      await flush();

      manager.stopPlaying();
      tabs.tabs.value = [];
      await flush();

      expect(audio.play).not.toHaveBeenCalled();
      expect(audio.isPlaying.value).toBe(false);
    });

    it("leaves the playlist page in place until the user agrees to pause Audio Reader", async () => {
      const tab = makeTab("tab-1", selectTranslationAndChapterMock);
      const tabs = makeTabs(tab);
      const leaveStaticPage = tabs.leaveStaticPage as Mock;
      const manager = makeManager(
        null,
        tabs,
        "http://localhost:3000/en/playlist/user-1.playlist-1/my-playlist",
        {
          locator: "user-1.playlist-1",
          item: htmlPlaylist(),
          authorName: null,
        }
      );
      await flush();
      listen(tab.readingState, 12);

      manager.startPlaylistPage();
      await flush();

      expect(leaveStaticPage).not.toHaveBeenCalled();
      expect(manager.playing.value).toBeNull();

      const dialog = renderPauseDialog();
      try {
        dialog.click("Cancel");
      } finally {
        dialog.cleanup();
      }
      await flush();
      expect(leaveStaticPage).not.toHaveBeenCalled();
      expect(manager.playing.value).toBeNull();
    });

    it("leaves the playlist page once the user agrees, and then starts", async () => {
      const tab = makeTab("tab-1", selectTranslationAndChapterMock);
      const tabs = makeTabs(tab);
      const leaveStaticPage = tabs.leaveStaticPage as Mock;
      const manager = makeManager(
        null,
        tabs,
        "http://localhost:3000/en/playlist/user-1.playlist-1/my-playlist",
        {
          locator: "user-1.playlist-1",
          item: htmlPlaylist(),
          authorName: null,
        }
      );
      await flush();
      listen(tab.readingState, 12);

      manager.startPlaylistPage();
      const dialog = renderPauseDialog();
      try {
        dialog.click("Play playlist");
      } finally {
        dialog.cleanup();
      }
      await flush();

      expect(leaveStaticPage).toHaveBeenCalledWith({ push: true });
      expect(manager.playing.value).not.toBeNull();
    });

    it("does not re-check the playlist URL when an Audio Reader session starts", async () => {
      const tab = makeTab("tab-1", selectTranslationAndChapterMock);
      const playlist = makePlaylist({
        items: [{ type: "html", html: "<p>hi</p>" }],
      });
      getDataMock.mockResolvedValue({ success: true, data: playlist });
      const manager = makeManager(
        "user-1",
        makeTabs(tab),
        "http://localhost:3000/?playlist=user-1.playlist-1&playlistStep=1"
      );
      await flush();
      expect(manager.playing.value).not.toBeNull();

      const audio = listen(tab.readingState, 12);
      await flush();

      expect(audio.pause).not.toHaveBeenCalled();
      expect(manager.playing.value).not.toBeNull();
      expect(tab.readingState.isExtensionEnabled("playlist")).toBe(true);
    });
  });

  it("startPlaying prefers always uses the selected tab", async () => {
    const tabs = makeTabs(makeTab("tab-1", selectTranslationAndChapterMock));
    tabs.tabs.value = [
      ...tabs.tabs.value,
      {
        ...makeTab("tab-2", selectTranslationAndChapterMock),
        sharedSession: { id: "session-1" } as any,
      },
    ];
    tabs.selectedTabId.value = "tab-1";
    const manager = makeManager("user-1", tabs);

    await flush();
    const playlist = makePlaylist({
      items: [{ type: "html", html: "<p>hi</p>" }],
    });

    expect(manager.playing.value).toBeNull();

    manager.startPlaying(playlist);
    expect(manager.playing.value).not.toBeNull();
    expect(manager.playing.value?.queue.value).toEqual(playlist.items);
    expect(manager.playing.value?.playlists.value).toEqual([playlist]);
    expect(manager.view.value).toBe("play_playlist");
    // The currently selected tab is saved into the playing state.
    expect(manager.playing.value?.tab?.id).toBe("tab-1");

    manager.stopPlaying();
    expect(manager.playing.value).toBeNull();
    expect(manager.view.value).toBe("discover");
  });

  it("startPlaying scrolls to the first passage when the reader is already on its chapter", async () => {
    const tab = makeTab("tab-1", selectTranslationAndChapterMock);
    tab.readingState.bookId.value = "JHN";
    tab.readingState.chapterNumber.value = 3;
    const manager = makeManager("user-1", makeTabs(tab));
    await flush();

    manager.startPlaying(
      makePlaylist({
        items: [
          {
            type: "bible-verse",
            ref: { bookId: "JHN", chapter: 3, verse: 16 },
          },
        ],
      })
    );
    await flush();

    expect(selectTranslationAndChapterMock).toHaveBeenCalledWith(
      "BSB",
      "JHN",
      3,
      { scrollToVerse: 16 }
    );
  });

  it("startPlaying builds a playing state and stopPlaying clears it", async () => {
    const manager = makeManager("user-1");
    await flush();
    const playlist = makePlaylist({
      items: [{ type: "html", html: "<p>hi</p>" }],
    });

    expect(manager.playing.value).toBeNull();

    manager.startPlaying(playlist);
    expect(manager.playing.value).not.toBeNull();
    expect(manager.playing.value?.queue.value).toEqual(playlist.items);
    expect(manager.playing.value?.playlists.value).toEqual([playlist]);
    expect(manager.view.value).toBe("play_playlist");
    // The currently selected tab is saved into the playing state.
    expect(manager.playing.value?.tab?.id).toBe("tab-1");

    manager.stopPlaying();
    expect(manager.playing.value).toBeNull();
    expect(manager.view.value).toBe("discover");
  });

  describe("a playing scripture step's video", () => {
    const VIDEO_URL = "https://www.youtube.com/watch?v=abc123";
    const OTHER_VIDEO_URL = "https://vimeo.com/76979871";
    const videoStep = (url: string, chapter = 1): PlaylistItemData => ({
      type: "bible-verse",
      ref: { bookId: "GEN", chapter },
      video: { url },
    });

    it("plays in the playlist's tab once asked for, and goes when playback stops", async () => {
      const manager = makeManager("user-1");
      await flush();

      manager.startPlaying(makePlaylist({ items: [videoStep(VIDEO_URL)] }));
      const playing = manager.playing.value!;
      expect(lastDiscover.inlineVideo.value).toBeNull();
      expect(playing.noteExpanded.value).toBe(true);

      playing.playStepVideo();

      // Its popup makes way for the player.
      expect(playing.noteExpanded.value).toBe(false);
      expect(lastDiscover.inlineVideo.value).toMatchObject({
        url: VIDEO_URL,
        fromPlaylist: true,
      });
      expect(lastDiscover.inlineVideoPaused.value).toBe(false);
      expect(lastDiscover.inlineVideoTabId.value).toBe("tab-1");

      manager.stopPlaying();

      expect(lastDiscover.inlineVideo.value).toBeNull();
    });

    it("closes when playback moves on to a step without one", async () => {
      const manager = makeManager("user-1");
      await flush();
      manager.startPlaying(
        makePlaylist({
          items: [
            videoStep(VIDEO_URL),
            { type: "bible-verse", ref: { bookId: "GEN", chapter: 2 } },
          ],
        })
      );
      manager.playing.value!.playStepVideo();
      expect(lastDiscover.inlineVideo.value?.url).toBe(VIDEO_URL);

      await manager.playing.value!.next();

      expect(lastDiscover.inlineVideo.value).toBeNull();
    });

    /**
     * Plays a queue of a step without a video, the step with one, and one
     * more without, stands on the video step, and has the reader close it.
     */
    async function closeOnSecondStep(
      third: PlaylistItemData = {
        type: "bible-verse",
        ref: { bookId: "GEN", chapter: 3 },
      }
    ) {
      const manager = makeManager("user-1");
      await flush();
      manager.startPlaying(
        makePlaylist({
          items: [
            { type: "bible-verse", ref: { bookId: "GEN", chapter: 1 } },
            videoStep(VIDEO_URL, 2),
            third,
          ],
        })
      );
      const playing = manager.playing.value!;
      await playing.next();
      playing.playStepVideo();
      expect(lastDiscover.inlineVideo.value?.url).toBe(VIDEO_URL);
      lastDiscover.closeInlineVideo();
      expect(playing.noteExpanded.value).toBe(false);
      return playing;
    }

    it("stays closed while a queue edit moves its step down", async () => {
      const playing = await closeOnSecondStep();

      playing.reorderQueue(2, 0);

      expect(playing.currentIndex.value).toBe(2);
      expect(lastDiscover.inlineVideo.value).toBeNull();
    });

    it("stays closed while a queue edit moves its step up", async () => {
      const playing = await closeOnSecondStep();

      playing.removeFromQueue(0);

      expect(playing.currentIndex.value).toBe(0);
      expect(lastDiscover.inlineVideo.value).toBeNull();
    });

    it("is offered in the open popup again when the reader leaves its step and returns", async () => {
      const playing = await closeOnSecondStep();

      await playing.next();
      await playing.previous();

      expect(playing.noteExpanded.value).toBe(true);
      expect(playing.stepVideoInPlayer.value).toBe(false);
      expect(lastDiscover.inlineVideo.value).toBeNull();
    });

    it("is offered in the next step's open popup when that step is the same", async () => {
      const playing = await closeOnSecondStep(videoStep(VIDEO_URL, 2));

      await playing.next();

      expect(playing.noteExpanded.value).toBe(true);
      expect(lastDiscover.inlineVideo.value).toBeNull();
    });

    it("doesn't open a popup in the reader's face when they close a video that carried on into this step", async () => {
      const manager = makeManager("user-1");
      await flush();
      manager.startPlaying(
        makePlaylist({
          items: [videoStep(VIDEO_URL, 1), videoStep(VIDEO_URL, 2)],
        })
      );
      const playing = manager.playing.value!;
      playing.playStepVideo();
      await playing.next();
      expect(lastDiscover.inlineVideo.value?.url).toBe(VIDEO_URL);

      lastDiscover.closeInlineVideo();

      expect(playing.stepVideoInPlayer.value).toBe(false);
      expect(playing.noteExpanded.value).toBe(false);
    });

    it("comes back to a tab's playlist when that tab is selected again", async () => {
      const first = makeTab("tab-1", selectTranslationAndChapterMock);
      const second = makeTab("tab-2", selectTranslationAndChapterMock);
      const tabsManager = makeTabs(first);
      tabsManager.tabs.value = [first, second];
      const manager = makeManager("user-1", tabsManager);
      await flush();

      manager.startPlaying(
        makePlaylist({ id: "a", items: [videoStep(VIDEO_URL)] })
      );
      manager.playing.value!.playStepVideo();
      tabsManager.selectedTabId.value = "tab-2";
      manager.startPlaying(
        makePlaylist({ id: "b", items: [videoStep(OTHER_VIDEO_URL)] })
      );
      manager.playing.value!.playStepVideo();
      expect(lastDiscover.inlineVideo.value?.url).toBe(OTHER_VIDEO_URL);
      expect(lastDiscover.inlineVideoTabId.value).toBe("tab-2");

      tabsManager.selectedTabId.value = "tab-1";

      expect(lastDiscover.inlineVideo.value?.url).toBe(VIDEO_URL);
      expect(lastDiscover.inlineVideoTabId.value).toBe("tab-1");
    });
  });

  it("startPlaying expands a cross-chapter item into one queue item per chapter", async () => {
    const manager = makeManager("user-1");
    await flush();
    const playlist = makePlaylist({
      items: [
        {
          type: "bible-verse",
          ref: {
            bookId: "GEN",
            chapter: 1,
            verse: 2,
            endChapter: 3,
            endVerse: 4,
          },
        },
      ],
    });

    manager.startPlaying(playlist);

    expect(manager.playing.value?.queue.value).toEqual([
      {
        type: "bible-verse",
        translationId: undefined,
        ref: { bookId: "GEN", chapter: 1, verse: 2, toEndOfChapter: true },
      },
      {
        type: "bible-verse",
        translationId: undefined,
        ref: { bookId: "GEN", chapter: 2 },
      },
      {
        type: "bible-verse",
        translationId: undefined,
        ref: { bookId: "GEN", chapter: 3, verse: 1, endVerse: 4 },
      },
    ]);
    // The saved playlist itself is untouched by expansion.
    expect(manager.playing.value?.playlists.value).toEqual([playlist]);
  });

  it("startPlaying accepts multiple playlists", async () => {
    const manager = makeManager("user-1");
    await flush();
    const a = makePlaylist({ id: "a", items: [{ type: "html", html: "a" }] });
    const b = makePlaylist({ id: "b", items: [{ type: "html", html: "b" }] });

    manager.startPlaying([a, b]);

    expect(manager.playing.value?.queue.value).toEqual([
      ...a.items,
      ...b.items,
    ]);
  });

  it("enables the playlist reading extension on the target tab when playback starts, and disables it on stop", async () => {
    const { tab, enableExtension, disableExtension } =
      makeTabWithExtensionMocks("tab-1", selectTranslationAndChapterMock);
    const manager = makeManager("user-1", makeTabs(tab));
    await flush();
    const playlist = makePlaylist({
      items: [{ type: "html", html: "<p>hi</p>" }],
    });

    manager.startPlaying(playlist);
    expect(enableExtension).toHaveBeenCalledWith("playlist", {
      playlists: [playlist],
      queue: playlist.items,
      step: 0,
    });
    expect(disableExtension).not.toHaveBeenCalled();

    manager.stopPlaying();
    expect(disableExtension).toHaveBeenCalledWith("playlist");
  });

  it("keeps other tabs' playback when starting playback on a different tab (isolation)", async () => {
    const first = makeTabWithExtensionMocks(
      "tab-1",
      selectTranslationAndChapterMock
    );
    const second = makeTabWithExtensionMocks(
      "tab-2",
      selectTranslationAndChapterMock
    );
    const tabsManager = makeTabs(first.tab);
    tabsManager.tabs.value = [first.tab, second.tab];
    const manager = makeManager("user-1", tabsManager);
    await flush();

    tabsManager.selectedTabId.value = "tab-1";
    const a = makePlaylist({ id: "a", items: [{ type: "html", html: "a" }] });
    manager.startPlaying(a);
    expect(first.enableExtension).toHaveBeenCalledWith("playlist", {
      playlists: [a],
      queue: a.items,
      step: 0,
    });

    tabsManager.selectedTabId.value = "tab-2";
    const b = makePlaylist({ id: "b", items: [{ type: "html", html: "b" }] });
    manager.startPlaying(b);

    // Starting on tab-2 leaves tab-1's playback running: each reading state
    // owns its own playback.
    expect(first.disableExtension).not.toHaveBeenCalled();
    expect(second.enableExtension).toHaveBeenCalledWith("playlist", {
      playlists: [b],
      queue: b.items,
      step: 0,
    });
    expect(first.tab.readingState.isExtensionEnabled("playlist")).toBe(true);
    expect(second.tab.readingState.isExtensionEnabled("playlist")).toBe(true);
  });

  it("stopPlaying only stops the active tab, leaving other tabs playing", async () => {
    const first = makeTabWithExtensionMocks(
      "tab-1",
      selectTranslationAndChapterMock
    );
    const second = makeTabWithExtensionMocks(
      "tab-2",
      selectTranslationAndChapterMock
    );
    const tabsManager = makeTabs(first.tab);
    tabsManager.tabs.value = [first.tab, second.tab];
    const manager = makeManager("user-1", tabsManager);
    await flush();

    tabsManager.selectedTabId.value = "tab-1";
    manager.startPlaying(
      makePlaylist({ id: "a", items: [{ type: "html", html: "a" }] })
    );
    tabsManager.selectedTabId.value = "tab-2";
    manager.startPlaying(
      makePlaylist({ id: "b", items: [{ type: "html", html: "b" }] })
    );

    // Stop while tab-2 is active: only tab-2 stops.
    manager.stopPlaying();
    expect(second.disableExtension).toHaveBeenCalledWith("playlist");
    expect(first.disableExtension).not.toHaveBeenCalled();
    expect(first.tab.readingState.isExtensionEnabled("playlist")).toBe(true);
  });

  it("switching to a non-playing tab does not stop another tab's playback (just changes the UI)", async () => {
    const playingTab = makeTabWithExtensionMocks(
      "tab-1",
      selectTranslationAndChapterMock
    );
    const otherTab = makeTabWithExtensionMocks(
      "tab-2",
      selectTranslationAndChapterMock
    );
    const tabsManager = makeTabs(playingTab.tab);
    tabsManager.tabs.value = [playingTab.tab, otherTab.tab];
    const manager = makeManager("user-1", tabsManager);
    await flush();

    tabsManager.selectedTabId.value = "tab-1";
    manager.startPlaying(
      makePlaylist({ items: [{ type: "html", html: "a" }] })
    );
    expect(manager.playing.value).not.toBeNull();

    // Switch to the non-playing tab; the UI stops reflecting playback...
    tabsManager.selectedTabId.value = "tab-2";
    expect(manager.playing.value).toBeNull();

    // ...and even when the URL loses its `playlist` param (as TabsManager would
    // when flushing the non-playing tab), tab-1's playback is untouched.
    const url = new URL(lastNavigation.currentUrl.value);
    url.searchParams.set("book", "EXO"); // force a URL change so the sync runs
    url.searchParams.delete("playlist");
    url.searchParams.delete("playlistStep");
    lastNavigation.push(url.toString());
    await flush();

    expect(playingTab.tab.readingState.isExtensionEnabled("playlist")).toBe(
      true
    );
    expect(playingTab.disableExtension).not.toHaveBeenCalled();

    // Switching back reflects the still-running playback again.
    tabsManager.selectedTabId.value = "tab-1";
    expect(manager.playing.value).not.toBeNull();
  });

  describe("playlist play history", () => {
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.setSystemTime(START_MS);
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("creates a history entry when playback starts while signed in", async () => {
      const manager = makeManager("user-1");
      await flush();
      recordDataMock.mockClear();

      const playlist = makePlaylist({
        items: [
          { type: "html", html: "a" },
          { type: "html", html: "b" },
        ],
      });
      manager.startPlaying(playlist);
      await flush();

      expect(manager.userPlaylistHistory.value).toHaveLength(1);
      const entry = manager.userPlaylistHistory.value[0]!;
      expect(entry.playlistId).toBe(playlist.id);
      expect(entry.currentStep).toBe(0);
      expect(entry.totalSteps).toBe(2);
      expect(entry.previousHistoryId).toBeNull();
      expect(recordDataMock).toHaveBeenCalledWith(
        "user-1",
        entry.id,
        expect.objectContaining({
          playlistId: playlist.id,
          totalSteps: 2,
        }),
        { marker: HISTORY_MARKER }
      );

      manager.stopPlaying();
      await flush();
    });

    it("does not create history when signed out", async () => {
      const manager = makeManager(null);
      await flush();
      recordDataMock.mockClear();

      manager.startPlaying(
        makePlaylist({ items: [{ type: "html", html: "a" }] })
      );
      await flush();

      expect(manager.userPlaylistHistory.value).toEqual([]);
      expect(
        recordDataMock.mock.calls.some(
          (call) => call[3]?.marker === HISTORY_MARKER
        )
      ).toBe(false);

      manager.stopPlaying();
    });

    it("skips history when startPlaying is called with history: false", async () => {
      const manager = makeManager("user-1");
      await flush();
      recordDataMock.mockClear();

      manager.startPlaying(
        makePlaylist({ items: [{ type: "html", html: "a" }] }),
        0,
        { history: false }
      );
      await flush();

      expect(manager.userPlaylistHistory.value).toEqual([]);
      manager.stopPlaying();
    });

    it("updates currentStep as playback advances and finalizes on stop", async () => {
      const manager = makeManager("user-1");
      await flush();

      const playlist = makePlaylist({
        items: [
          { type: "html", html: "a" },
          { type: "html", html: "b" },
          { type: "link", url: "https://example.com" },
        ],
      });
      manager.startPlaying(playlist);
      await flush();

      await manager.playing.value!.next();
      await flush();

      expect(manager.userPlaylistHistory.value[0]!.currentStep).toBe(1);
      expect(manager.userPlaylistHistory.value[0]!.lastItem).toEqual({
        type: "html",
        html: "b",
      });

      vi.setSystemTime(START_MS + 12_000);
      manager.stopPlaying();
      await flush();

      const entry = manager.userPlaylistHistory.value[0]!;
      expect(entry.endedAtMs).toBe(START_MS + 12_000);
      expect(entry.durationMs).toBe(entry.endedAtMs! - entry.startedAtMs);
      expect(entry.currentStep).toBe(1);
    });

    it("continuing from history opens the page, whose Continue Reading resumes at the saved step on the same playlist row", async () => {
      const prior = makeHistory({
        id: "hist-prior",
        currentStep: 1,
        totalSteps: 3,
        startedAtMs: START_MS - 60_000,
        endedAtMs: START_MS - 1_000,
        durationMs: 59_000,
        updatedAtMs: START_MS - 1_000,
      });
      listAllDataByMarkerMock.mockResolvedValue({
        success: true,
        items: [{ data: prior }],
      });
      const playlist = makePlaylist({
        items: [
          { type: "html", html: "a" },
          { type: "html", html: "b" },
          { type: "html", html: "c" },
        ],
      });
      getDataMock.mockResolvedValue({ success: true, data: playlist });

      const manager = makeManager("user-1");
      await flush();
      expect(manager.userPlaylistHistory.value).toHaveLength(1);

      await manager.playFromHistory(prior);
      await flush();
      expect(manager.playing.value).toBeNull();
      expect(manager.playlistPage.value?.item).toEqual(playlist);
      expect(manager.playlistPageResume.value?.step).toBe(1);

      manager.continuePlaylistPage();
      await flush();

      expect(manager.playing.value?.currentIndex.value).toBe(1);
      expect(manager.userPlaylistHistory.value).toHaveLength(1);
      const resumed = manager.userPlaylistHistory.value[0]!;
      expect(resumed.id).toBe(prior.id);
      expect(resumed.currentStep).toBe(1);
      expect(resumed.endedAtMs).toBeNull();
      expect(resumed.durationMs).toBe(0);
      expect(resumed.startedAtMs).toBeGreaterThan(prior.startedAtMs);
      expect(eraseDataMock).not.toHaveBeenCalledWith("user-1", prior.id);

      manager.stopPlaying();
      await flush();
    });

    it("replaying from history and pressing Start Reading starts at step 0 and resets the same playlist row", async () => {
      const prior = makeHistory({
        id: "hist-done",
        currentStep: 2,
        totalSteps: 3,
        endedAtMs: START_MS,
      });
      listAllDataByMarkerMock.mockResolvedValue({
        success: true,
        items: [{ data: prior }],
      });
      const playlist = makePlaylist({
        items: [
          { type: "html", html: "a" },
          { type: "html", html: "b" },
          { type: "html", html: "c" },
        ],
      });
      getDataMock.mockResolvedValue({ success: true, data: playlist });

      const manager = makeManager("user-1");
      await flush();

      await manager.playFromHistory(prior);
      await flush();
      expect(manager.playlistPageResume.value).toBeNull();
      manager.startPlaylistPage();
      await flush();

      expect(manager.playing.value?.currentIndex.value).toBe(0);
      expect(manager.userPlaylistHistory.value).toHaveLength(1);
      const reset = manager.userPlaylistHistory.value[0]!;
      expect(reset.id).toBe(prior.id);
      expect(reset.currentStep).toBe(0);
      expect(reset.endedAtMs).toBeNull();
      expect(reset.previousHistoryId).toBeNull();

      manager.stopPlaying();
      await flush();
    });

    it("syncs stored history on login and clears it on logout", async () => {
      const stored = makeHistory({ id: "hist-stored" });
      listAllDataByMarkerMock.mockResolvedValue({
        success: true,
        items: [{ data: stored }],
      });

      const manager = makeManager("user-1");
      await flush();
      expect(listAllDataByMarkerMock).toHaveBeenCalledWith(
        "user-1",
        HISTORY_MARKER
      );
      expect(manager.userPlaylistHistory.value).toEqual([stored]);

      userId.value = null;
      await flush();
      expect(manager.userPlaylistHistory.value).toEqual([]);
    });

    it("loads all pages and keeps one newest session per playlist", async () => {
      const older = makeHistory({
        id: "hist-old",
        playlistId: "playlist-1",
        startedAtMs: START_MS,
      });
      const newer = makeHistory({
        id: "hist-new",
        playlistId: "playlist-1",
        startedAtMs: START_MS + 60_000,
      });
      const other = makeHistory({
        id: "hist-other",
        playlistId: "playlist-2",
        playlistRecordName: "user-1",
        startedAtMs: START_MS + 30_000,
      });
      listAllDataByMarkerMock.mockResolvedValue({
        success: true,
        items: [{ data: older }, { data: newer }, { data: other }],
      });

      const manager = makeManager("user-1");
      await flush();

      expect(manager.userPlaylistHistory.value.map((e) => e.id)).toEqual([
        "hist-new",
        "hist-other",
      ]);
      expect(eraseDataMock).toHaveBeenCalledWith("user-1", older.id);
    });

    it("does not write history to the backend while idle on the same step", async () => {
      const manager = makeManager("user-1");
      await flush();

      const playlist = makePlaylist({
        items: [
          { type: "html", html: "a" },
          { type: "html", html: "b" },
        ],
      });
      manager.startPlaying(playlist);
      await flush();

      const historyWrites = () =>
        recordDataMock.mock.calls.filter(
          (call) => call[3]?.marker === HISTORY_MARKER
        );
      const writesAfterStart = historyWrites().length;
      expect(writesAfterStart).toBeGreaterThanOrEqual(1);

      recordDataMock.mockClear();
      vi.setSystemTime(START_MS + 30_000);
      // Re-trigger the mirror effect with the same step (simulates idle ticks /
      // redundant effect runs). No step change → no backend write.
      await manager.playing.value!.jumpTo(0);
      await flush();
      expect(historyWrites()).toHaveLength(0);

      await manager.playing.value!.next();
      await flush();
      expect(historyWrites().length).toBeGreaterThanOrEqual(1);

      manager.stopPlaying();
      await flush();
    });

    it("starting a playlist again resets that playlist's history to the new session", async () => {
      const prior = makeHistory({
        id: "hist-prior",
        playlistId: "playlist-1",
        currentStep: 1,
        totalSteps: 2,
        startedAtMs: START_MS,
        endedAtMs: START_MS,
        durationMs: 5_000,
      });
      listAllDataByMarkerMock.mockResolvedValue({
        success: true,
        items: [{ data: prior }],
      });

      const manager = makeManager("user-1");
      await flush();
      eraseDataMock.mockClear();

      vi.setSystemTime(START_MS + 60_000);
      manager.startPlaying(
        makePlaylist({
          id: "playlist-1",
          items: [
            { type: "html", html: "a" },
            { type: "html", html: "b" },
          ],
        })
      );
      await flush();

      expect(manager.userPlaylistHistory.value).toHaveLength(1);
      const reset = manager.userPlaylistHistory.value[0]!;
      expect(reset.id).toBe(prior.id);
      expect(reset.currentStep).toBe(0);
      expect(reset.endedAtMs).toBeNull();
      expect(reset.durationMs).toBe(0);
      expect(reset.startedAtMs).toBe(START_MS + 60_000);
      expect(eraseDataMock).not.toHaveBeenCalledWith("user-1", prior.id);

      manager.stopPlaying();
      await flush();
    });

    it("playing a different playlist keeps the first playlist's history row", async () => {
      const prior = makeHistory({
        id: "hist-prior",
        playlistId: "playlist-1",
        startedAtMs: START_MS,
        endedAtMs: START_MS,
      });
      listAllDataByMarkerMock.mockResolvedValue({
        success: true,
        items: [{ data: prior }],
      });

      const manager = makeManager("user-1");
      await flush();

      manager.startPlaying(
        makePlaylist({
          id: "playlist-2",
          items: [{ type: "html", html: "a" }],
        })
      );
      await flush();

      expect(manager.userPlaylistHistory.value).toHaveLength(2);
      expect(
        manager.userPlaylistHistory.value.map((e) => e.playlistId)
      ).toEqual(["playlist-2", "playlist-1"]);
      expect(
        manager.userPlaylistHistory.value.some((e) => e.id === prior.id)
      ).toBe(true);

      manager.stopPlaying();
      await flush();
    });

    it("removePlayHistory drops the session from memory and the backend", async () => {
      const stored = makeHistory({ id: "hist-stored" });
      listAllDataByMarkerMock.mockResolvedValue({
        success: true,
        items: [{ data: stored }],
      });
      const manager = makeManager("user-1");
      await flush();
      eraseDataMock.mockClear();

      await manager.removePlayHistory(stored);
      await flush();

      expect(manager.userPlaylistHistory.value).toEqual([]);
      expect(eraseDataMock).toHaveBeenCalledWith("user-1", stored.id);
    });
  });

  describe("playlist reading extension", () => {
    /**
     * Activates the registered "playlist" reading extension in isolation, with
     * the given per-enablement `data`. The returned instance owns its own live
     * playing state, built from that data.
     *
     * A real-ish reading state is passed because the instance's
     * `hasNext`/`hasPrevious` consult its `chapterData` (the queue's edges fall
     * through to the reader's own chapter navigation). `chapterData` starts null
     * — no chapter loaded — so those read purely off the queue unless a test
     * sets it.
     */
    const activateExtension = (
      data?: PlaylistReadingData,
      isShared = false,
      readingState: any = makeReadingState(vi.fn())
    ): PlaylistReadingExtensionInstance => {
      const definition =
        lastReadingExtensionManager.getReadingExtension("playlist");
      if (!definition) {
        throw new Error('"playlist" reading extension was not registered');
      }
      return definition.activate({
        readingState,
        data: signal(data),
        isShared: signal(isShared),
      }) as unknown as PlaylistReadingExtensionInstance;
    };

    it("finds a joined session's tab once it opens, though playback started in it first", async () => {
      // A session's tab is built around its reading state, and the session's
      // playback starts in that reading state before the tab is in `tabs`.
      const tabsList = signal<NonNullable<TabArg>[]>([]);
      makeManager("user-1", {
        tabs: tabsList,
        selectedTabId: signal(null),
        leaveStaticPage: vi.fn(),
      } as unknown as TabsArg);
      await flush();
      const tab = makeTab("session-tab", selectTranslationAndChapterMock);
      const instance = activateExtension(
        {
          playlists: [makePlaylist()],
          queue: [
            { type: "html", html: "<p>Where?</p>", question: {} },
            { type: "bible-verse", ref: { bookId: "JHN", chapter: 3 } },
          ],
          step: 0,
        },
        true,
        tab.readingState
      );
      const playing = instance.playingState;
      expect(playing.tab).toBeNull();

      tabsList.value = [tab];

      expect(playing.tab).toBe(tab);
      await playing.next();
      expect(selectTranslationAndChapterMock).toHaveBeenCalledWith(
        "BSB",
        "JHN",
        3,
        undefined
      );
    });

    it("opens a compare step's passages once a joined session's tab opens", async () => {
      // As after a reload in a session: playback lands on a compare step
      // before the session's tab is among the open tabs.
      const tabsList = signal<NonNullable<TabArg>[]>([]);
      const second = makeReadingState(vi.fn());
      makeManager("user-1", {
        tabs: tabsList,
        selectedTabId: signal(null),
        leaveStaticPage: vi.fn(),
        createDetachedReadingState: vi.fn(() => second),
        attachReadingState: vi.fn(() => () => {}),
      } as unknown as TabsArg);
      await flush();
      const tab = makeTab("session-tab", selectTranslationAndChapterMock);
      const instance = activateExtension(
        {
          playlists: [makePlaylist()],
          queue: [
            { type: "html", html: "<p>Intro</p>" },
            {
              type: "bible-verse",
              ref: { bookId: "EXO", chapter: 3, verse: 14 },
              compare: { ref: { bookId: "JHN", chapter: 10, verse: 30 } },
            },
          ],
          step: 1,
        },
        true,
        tab.readingState
      );
      const playing = instance.playingState;
      await flush();
      expect(playing.compareReadingStates.value).toEqual([]);

      tabsList.value = [tab];
      await flush();

      expect(playing.compareReadingStates.value).toEqual([second]);
      expect(selectTranslationAndChapterMock).toHaveBeenCalledWith(
        "BSB",
        "EXO",
        3
      );
    });

    it("navigateNext/navigatePrevious default when nothing is playing", async () => {
      makeManager("user-1");
      await flush();
      const instance = activateExtension();

      // The hooks are async now (they await the playing state's navigation).
      expect(await instance.navigateNext!({} as any)).toEqual({
        type: "default",
      });
      expect(await instance.navigatePrevious!({} as any)).toEqual({
        type: "default",
      });
    });

    /**
     * A queue no record backs, like a reading plan's day. It has no link to
     * share, so reaching its end hands straight back to chapter navigation
     * without a finished page.
     */
    const makeAdHocPlaylist = (
      overrides: Partial<Playlist> = {}
    ): SimplePlaylist => {
      const { recordName: _recordName, ...rest } = makePlaylist(overrides);
      return rest;
    };

    const isFinishedPageUp = () => lastManager.finishedPlaylist.value !== null;

    it("navigateNext/navigatePrevious advance the queue and hand back over at the bounds", async () => {
      makeManager("user-1");
      await flush();
      const playlist = makeAdHocPlaylist({
        items: [
          { type: "html", html: "a" },
          { type: "html", html: "b" },
        ],
      });
      const instance = activateExtension({
        playlists: [playlist],
        queue: playlist.items,
        step: 0,
      });

      // At the start of the queue there is nothing to step back to, so the
      // reader's own chapter navigation takes over ("default", not "prevent" —
      // preventing here left the reader with dead controls and no way out).
      expect(await instance.navigatePrevious!({} as any)).toEqual({
        type: "default",
      });
      // Advancing is handled by the playing state itself (which drives the
      // reader), so the hook returns "prevent" to stop the reader's own
      // chapter navigation rather than "handled".
      expect(await instance.navigateNext!({} as any)).toEqual({
        type: "prevent",
      });
      expect(instance.playingState.currentIndex.value).toBe(1);
      // Past the end of the queue, likewise back to normal navigation.
      expect(await instance.navigateNext!({} as any)).toEqual({
        type: "default",
      });
      expect(instance.playingState.currentIndex.value).toBe(1);
      expect(isFinishedPageUp()).toBe(false);
    });

    it("navigateNext past a saved playlist's last item shows the finished page once, then hands back to chapter navigation", async () => {
      makeManager("user-1");
      await flush();
      const playlist = makePlaylist({
        items: [
          { type: "html", html: "a" },
          { type: "html", html: "b" },
        ],
      });
      const instance = activateExtension({
        playlists: [playlist],
        queue: playlist.items,
        step: 1,
      });

      expect(instance.hasNext!.value).toBe(true);
      expect(await instance.navigateNext!({} as any)).toEqual({
        type: "prevent",
      });
      expect(isFinishedPageUp()).toBe(true);
      expect(instance.playingState.currentIndex.value).toBe(1);

      // Pressing on doesn't trap the reader on the page.
      lastManager.dismissFinishedPlaylist();
      expect(await instance.navigateNext!({} as any)).toEqual({
        type: "default",
      });
      expect(isFinishedPageUp()).toBe(false);

      // Stepping off the last item and back re-arms the page.
      await instance.navigatePrevious!({} as any);
      await instance.navigateNext!({} as any);
      expect(isFinishedPageUp()).toBe(false);
      expect(await instance.navigateNext!({} as any)).toEqual({
        type: "prevent",
      });
      expect(isFinishedPageUp()).toBe(true);
    });

    it("does not preview a chapter for the swipe that shows the finished page", async () => {
      makeManager("user-1");
      await flush();
      const playlist = makePlaylist({ items: [{ type: "html", html: "a" }] });
      const instance = activateExtension({
        playlists: [playlist],
        queue: playlist.items,
        step: 0,
      });

      expect(
        instance.getAdjacentChapter!({ direction: "next" } as any)
      ).toBeNull();
      await instance.navigateNext!({} as any);
      // Once shown, the swipe moves on to the reader's own next chapter. The
      // reader only asks again when something it watches changes, which is
      // what the reactive flag is for.
      expect(instance.playingState.finishPromptShown.value).toBe(true);
      expect(
        instance.getAdjacentChapter!({ direction: "next" } as any)
      ).toBeUndefined();
    });

    it("turns next off on the Bible's last chapter once the finished page has been shown", async () => {
      makeManager("user-1");
      await flush();
      const readingState = makeReadingState(vi.fn());
      // Revelation 22: a chapter with nothing after it.
      readingState.chapterData.value = {
        nextChapterApiLink: null,
        previousChapterApiLink: "/api/previous.json",
      } as any;
      const playlist = makePlaylist({ items: [{ type: "html", html: "a" }] });
      const instance = activateExtension(
        { playlists: [playlist], queue: playlist.items, step: 0 },
        false,
        readingState
      );

      expect(instance.hasNext!.value).toBe(true);
      await instance.navigateNext!({} as any);
      expect(isFinishedPageUp()).toBe(true);
      expect(instance.hasNext!.value).toBe(false);
    });

    it("hasNext/hasPrevious fall back to the loaded chapter's own links at the queue's edges", async () => {
      makeManager("user-1");
      await flush();
      const readingState = makeReadingState(vi.fn());
      const playlist = makeAdHocPlaylist({
        items: [{ type: "html", html: "a" }],
      });
      const instance = activateExtension(
        { playlists: [playlist], queue: playlist.items, step: 0 },
        false,
        readingState
      );

      // A single-item queue: no step before or after it.
      expect(instance.hasNext!.value).toBe(false);
      expect(instance.hasPrevious!.value).toBe(false);

      // With a chapter loaded that has neighbours, the reader can still move —
      // which is what keeps next/previous alive after a plan session ends.
      readingState.chapterData.value = {
        nextChapterApiLink: "/api/next.json",
        previousChapterApiLink: "/api/previous.json",
      } as any;
      expect(instance.hasNext!.value).toBe(true);
      expect(instance.hasPrevious!.value).toBe(true);
    });

    it("keeps navigateNext/navigatePrevious (and transformQueryParams) even for a shared reading state", async () => {
      makeManager("user-1");
      await flush();
      // Navigation is now synced, so the hooks are active regardless of sharing.
      const instance = activateExtension(undefined, true);

      expect(typeof instance.navigateNext).toBe("function");
      expect(typeof instance.navigatePrevious).toBe("function");
      expect(typeof instance.transformQueryParams).toBe("function");
    });

    it("transformQueryParams falls back to the initial URL locator (no step fallback) while nothing is playing", async () => {
      makeManager(
        "user-1",
        undefined,
        "http://localhost:3000/?playlist=user-1.playlist-1"
      );
      // No flush(): the construction-time deep-link autoplay is still async
      // and hasn't resolved yet, so this enablement has no playlist data.
      const instance = activateExtension();

      const result = instance.transformQueryParams!({
        readingState: {} as any,
        data: signal(undefined) as any,
        queryParams: {},
      });

      expect(result.playlist).toBe("user-1.playlist-1");
      expect(result.playlistStep).toBeNull();
    });

    it("a saved playlist plays at its own path, with the step 1-based and no playlist query params", async () => {
      makeManager("user-1");
      await flush();
      const playlist = makePlaylist({
        id: "playlist-9",
        title: "Psalms for Hard Days",
        items: [
          { type: "html", html: "a" },
          { type: "html", html: "b" },
        ],
      });
      const instance = activateExtension({
        playlists: [playlist],
        queue: playlist.items,
        step: 1,
      });

      expect(
        instance.transformUrlPath!({
          readingState: {} as any,
          data: signal(undefined) as any,
          pathname: null,
        })
      ).toBe("/en/playlist/user-1.playlist-9/psalms-for-hard-days/2");
      expect(
        instance.transformQueryParams!({
          readingState: {} as any,
          data: signal(undefined) as any,
          queryParams: { book: "GEN" },
        })
      ).toEqual({ book: "GEN", playlist: null, playlistStep: null });
    });

    it("an ad-hoc queue (no saved record) keeps the chapter's path and query params", async () => {
      makeManager("user-1");
      await flush();
      const queue = [
        { type: "html" as const, html: "a" },
        { type: "html" as const, html: "b" },
      ];
      const instance = activateExtension({
        playlists: [
          { id: "plan-1", title: "Day 1", description: null, items: queue },
        ],
        queue,
        step: 1,
      });

      expect(
        instance.transformUrlPath!({
          readingState: {} as any,
          data: signal(undefined) as any,
          pathname: null,
        })
      ).toBeNull();
      expect(
        instance.transformQueryParams!({
          readingState: {} as any,
          data: signal(undefined) as any,
          queryParams: { book: "GEN" },
        })
      ).toEqual({ book: "GEN", playlist: ".plan-1", playlistStep: "1" });
    });

    it("subTitle/shortSubTitle use the first playlist's title while playing", async () => {
      makeManager("user-1");
      await flush();
      const playlist = makePlaylist({
        id: "playlist-9",
        title: "Morning Devotional",
        items: [{ type: "html", html: "a" }],
      });
      const instance = activateExtension({
        playlists: [playlist],
        queue: playlist.items,
        step: 0,
      });

      const ctx = {
        readingState: {} as any,
        data: signal({
          playlists: [playlist],
          queue: playlist.items,
          step: 0,
        }) as any,
        label: "Genesis 1",
      };

      expect(instance.transformSubTitle!(ctx)).toBe("Morning Devotional");
      expect(instance.transformShortSubTitle!(ctx)).toBe("Morning Devotional");
    });

    it("subTitle/shortSubTitle fall back to the default label when nothing is playing", async () => {
      makeManager("user-1");
      await flush();
      const instance = activateExtension();

      const ctx = {
        readingState: {} as any,
        data: signal(undefined) as any,
        label: "Genesis 1",
      };

      expect(instance.transformSubTitle!(ctx)).toBe("Genesis 1");
      expect(instance.transformShortSubTitle!(ctx)).toBe("Genesis 1");
    });

    it("subTitle/shortSubTitle fall back to the default label when the first playlist has no title", async () => {
      makeManager("user-1");
      await flush();
      const playlist = makePlaylist({
        title: null,
        items: [{ type: "html", html: "a" }],
      });
      const instance = activateExtension();

      const ctx = {
        readingState: {} as any,
        data: signal({
          playlists: [playlist],
          queue: playlist.items,
          step: 0,
        }) as any,
        label: "Genesis 1",
      };

      expect(instance.transformSubTitle!(ctx)).toBe("Genesis 1");
      expect(instance.transformShortSubTitle!(ctx)).toBe("Genesis 1");
    });

    it("mirrors local navigation into the serializable data (outbound sync)", async () => {
      makeManager("user-1");
      await flush();
      const playlist = makePlaylist({
        items: [
          { type: "html", html: "a" },
          { type: "html", html: "b" },
        ],
      });
      const data = signal<unknown>({
        playlists: [playlist],
        queue: playlist.items,
        step: 0,
      });
      const definition =
        lastReadingExtensionManager.getReadingExtension("playlist")!;
      const instance = definition.activate({
        readingState: { requestUrlUpdate: vi.fn() } as any,
        data,
        isShared: signal(false),
      }) as unknown as PlaylistReadingExtensionInstance;

      // Advancing the queue writes the new step back into `data`.
      await instance.playingState.next();
      expect((data.value as PlaylistReadingData).step).toBe(1);
    });

    it("applies remote data changes onto the live playing state (inbound sync)", async () => {
      makeManager("user-1");
      await flush();
      const playlist = makePlaylist({
        items: [
          { type: "html", html: "a" },
          { type: "html", html: "b" },
          { type: "html", html: "c" },
        ],
      });
      const data = signal<unknown>({
        playlists: [playlist],
        queue: playlist.items,
        step: 0,
      });
      const definition =
        lastReadingExtensionManager.getReadingExtension("playlist")!;
      const instance = definition.activate({
        readingState: { requestUrlUpdate: vi.fn() } as any,
        data,
        isShared: signal(false),
      }) as unknown as PlaylistReadingExtensionInstance;

      // A peer removes the first item and moves to step 1.
      data.value = {
        playlists: [playlist],
        queue: playlist.items.slice(1),
        step: 1,
      } satisfies PlaylistReadingData;

      expect(instance.playingState.queue.value).toEqual(
        playlist.items.slice(1)
      );
      expect(instance.playingState.currentIndex.value).toBe(1);
    });

    describe("a passage a note links to, in a shared session", () => {
      const noted: PlaylistItemData = {
        type: "bible-verse",
        ref: { bookId: "JHN", chapter: 3, verse: 16 },
        note: '<p>See <a class="sb-verse-reference-link">Romans 5:8</a></p>',
      };
      const romans: VerseRef = { book: "ROM", chapter: 5, verse: 8 };

      const playlistData = (tab: NonNullable<TabArg>) =>
        tab.readingState.enabledExtensions.value.find(
          (runtime) => runtime.id === "playlist"
        )!.data as Signal<PlaylistReadingData>;

      /**
       * Plays `items` on a tab and returns the playlist runtime's `data`, which
       * `SessionsManager` mirrors between participants: writing to it is what a
       * peer's change looks like on arrival.
       */
      async function playShared(items: PlaylistItemData[]) {
        const tab = makeTab("tab-1", selectTranslationAndChapterMock);
        const manager = makeManager("user-1", makeTabs(tab));
        await flush();
        manager.startPlaying(makePlaylist({ items }));
        await flush();
        const data = playlistData(tab);
        selectTranslationAndChapterMock.mockClear();
        return { tab, manager, data, playing: manager.playing.value! };
      }

      const lastChapterShown = () =>
        selectTranslationAndChapterMock.mock.calls.at(-1)?.slice(1, 3);

      it("shares the detour, and its own echo leaves the reader there", async () => {
        const { data, playing } = await playShared([noted]);

        await playing.visitReference(romans);
        await flush();
        expect(data.value.detour).toEqual(romans);

        // The session sends the same state back as a fresh object.
        data.value = JSON.parse(JSON.stringify(data.value));
        await flush();

        expect(playing.awayFromStep.value).toBe(true);
        expect(selectTranslationAndChapterMock).toHaveBeenCalledTimes(1);
        expect(lastChapterShown()).toEqual(["ROM", 5]);
      });

      it("follows a peer to the passage, and back when anyone returns", async () => {
        const { data, playing } = await playShared([noted]);

        data.value = { ...data.value, detour: romans };
        await flush();
        expect(lastChapterShown()).toEqual(["ROM", 5]);
        expect(playing.awayFromStep.value).toBe(true);

        data.value = { ...data.value, detour: null };
        await flush();
        expect(lastChapterShown()).toEqual(["JHN", 3]);
        expect(playing.awayFromStep.value).toBe(false);
      });

      it("takes someone joining mid-detour to the passage, not the step", async () => {
        const tab = makeTab("tab-1", selectTranslationAndChapterMock);
        const manager = makeManager("user-1", makeTabs(tab));
        await flush();
        const playlist = makePlaylist({ items: [noted] });

        tab.readingState.enableExtension("playlist", {
          playlists: [playlist],
          queue: playlist.items,
          step: 0,
          detour: romans,
        } satisfies PlaylistReadingData);
        await flush();

        expect(lastChapterShown()).toEqual(["ROM", 5]);
        expect(manager.playing.value?.awayFromStep.value).toBe(true);
        expect(playlistData(tab).value.detour).toEqual(romans);
      });

      it("never shares the next step paired with the old detour", async () => {
        const { data, playing } = await playShared([
          noted,
          { ...noted, ref: { bookId: "JHN", chapter: 4, verse: 1 } },
        ]);
        await playing.visitReference(romans);
        await flush();
        const shared: PlaylistReadingData[] = [];
        const stop = effect(() => {
          shared.push(data.value);
        });

        await playing.next();
        await flush();
        stop();

        // Otherwise peers would be sent to Romans before step 2's passage.
        expect(
          shared.filter((state) => state.step === 1 && state.detour)
        ).toEqual([]);
        expect(data.value).toMatchObject({ step: 1, detour: null });
      });

      it("keeps each reader's highlights to themselves", async () => {
        const { tab, playing } = await playShared([noted]);
        const decorateVerses = tab.readingState
          .decorateVerses as unknown as Mock;
        decorateVerses.mockClear();

        await playing.visitReference(romans);
        await playing.returnToStep();

        const books = decorateVerses.mock.calls.map(([book]) => book);
        expect(books[0]).toBe("ROM");
        expect(new Set(books.slice(1))).toEqual(new Set(["JHN"]));
        for (const [, , , decoration] of decorateVerses.mock.calls) {
          expect(decoration).toMatchObject({ localOnly: true });
        }
      });

      it("ends the detour when its step is removed from the queue", async () => {
        const { data, playing } = await playShared([
          noted,
          { type: "html", html: "<p>b</p>" },
        ]);
        await playing.visitReference(romans);

        playing.removeFromQueue(0);
        await flush();

        expect(playing.awayFromStep.value).toBe(false);
        expect(data.value.detour).toBeNull();
      });
    });
  });

  it("resolves the playlist and step from a single coordinated URL change, even while another playlist is already playing", async () => {
    const manager = makeManager("user-1");
    await flush();
    manager.startPlaying(
      makePlaylist({ id: "first", items: [{ type: "html", html: "a" }] })
    );
    expect(manager.playing.value?.currentIndex.value).toBe(0);

    const second = makePlaylist({
      id: "second",
      recordName: "user-2",
      items: [
        { type: "html", html: "x" },
        { type: "html", html: "y" },
        { type: "html", html: "z" },
      ],
    });
    getDataMock.mockResolvedValueOnce({ success: true, data: second });

    const url = new URL(lastNavigation.currentUrl.value);
    url.search = "";
    url.searchParams.set("playlist", "user-2.second");
    url.searchParams.set("playlistStep", "2");
    lastNavigation.push(url.toString());
    await flush();

    expect(getDataMock).toHaveBeenCalledWith("user-2", "second");
    expect(manager.playing.value?.playlists.value).toEqual([second]);
    expect(manager.playing.value?.currentIndex.value).toBe(2);
  });

  it("stops playback when the playlist URL param is cleared", async () => {
    const playlist = makePlaylist({
      id: "playlist-1",
      items: [{ type: "html", html: "a" }],
    });
    getDataMock.mockResolvedValue({ success: true, data: playlist });

    const manager = makeManager(
      "user-1",
      undefined,
      "http://localhost:3000/?playlist=user-1.playlist-1"
    );
    await flush();
    expect(manager.playing.value).not.toBeNull();

    const url = new URL(lastNavigation.currentUrl.value);
    url.searchParams.delete("playlist");
    url.searchParams.delete("playlistStep");
    lastNavigation.push(url.toString());
    await flush();

    expect(manager.playing.value).toBeNull();
  });

  it("does not stop playback when a URL change never had a playlist param", async () => {
    const manager = makeManager("user-1");
    await flush();
    manager.startPlaying(
      makePlaylist({ items: [{ type: "html", html: "a" }] })
    );
    expect(manager.playing.value).not.toBeNull();

    // Closing Profile rewrites the query string (for example dropping
    // `profile=open`) before playback has written `playlist`. That must not
    // be read as "stop".
    const url = new URL(lastNavigation.currentUrl.value);
    url.searchParams.set("profile", "open");
    lastNavigation.push(url.toString());
    await flush();

    expect(manager.playing.value).not.toBeNull();
  });

  it("shows that a playlist is still opening until its first chapter is ready", async () => {
    let resolveChapter: () => void = () => {};
    selectTranslationAndChapterMock.mockReturnValue(
      new Promise<void>((resolve) => {
        resolveChapter = resolve;
      })
    );
    const manager = makeManager("user-1");
    await flush();

    manager.startPlaying(
      makePlaylist({
        items: [
          {
            type: "bible-verse",
            ref: { bookId: "JHN", chapter: 3, verse: 16 },
          },
        ],
      })
    );

    expect(manager.openingPlayback.value).toBe(true);
    // A `.finally()` on an already-resolved promise still runs later. Flush
    // first so this fails if the loader ignores the chapter load.
    await flush();
    expect(manager.openingPlayback.value).toBe(true);

    resolveChapter();
    await flush();

    expect(manager.openingPlayback.value).toBe(false);
  });

  it("keeps the loader up for a second playlist after the first chapter resolves", async () => {
    const resolvers: Array<() => void> = [];
    selectTranslationAndChapterMock.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolvers.push(resolve);
        })
    );
    const manager = makeManager("user-1");
    await flush();
    const verse = {
      type: "bible-verse" as const,
      ref: { bookId: "JHN", chapter: 3, verse: 16 },
    };

    manager.startPlaying(makePlaylist({ id: "a", items: [verse] }));
    await flush();
    const firstBatch = resolvers.length;
    expect(firstBatch).toBeGreaterThan(0);
    expect(manager.openingPlayback.value).toBe(true);

    manager.startPlaying(
      makePlaylist({
        id: "b",
        items: [{ ...verse, ref: { bookId: "GEN", chapter: 1, verse: 1 } }],
      })
    );
    await flush();
    expect(manager.openingPlayback.value).toBe(true);

    for (let i = 0; i < firstBatch; i++) {
      resolvers[i]!();
    }
    await flush();
    expect(manager.openingPlayback.value).toBe(true);

    for (let i = firstBatch; i < resolvers.length; i++) {
      resolvers[i]!();
    }
    await flush();
    expect(manager.openingPlayback.value).toBe(false);
  });

  it("clears the loader on stop, and a late chapter resolve does not hide the next open", async () => {
    const resolvers: Array<() => void> = [];
    selectTranslationAndChapterMock.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolvers.push(resolve);
        })
    );
    const manager = makeManager("user-1");
    await flush();
    const verse = {
      type: "bible-verse" as const,
      ref: { bookId: "JHN", chapter: 3, verse: 16 },
    };

    manager.startPlaying(makePlaylist({ id: "a", items: [verse] }));
    await flush();
    const stoppedBatch = resolvers.length;
    expect(stoppedBatch).toBeGreaterThan(0);
    expect(manager.openingPlayback.value).toBe(true);

    manager.stopPlaying();
    expect(manager.openingPlayback.value).toBe(false);

    manager.startPlaying(
      makePlaylist({
        id: "b",
        items: [{ ...verse, ref: { bookId: "GEN", chapter: 1, verse: 1 } }],
      })
    );
    await flush();
    expect(manager.openingPlayback.value).toBe(true);

    for (let i = 0; i < stoppedBatch; i++) {
      resolvers[i]!();
    }
    await flush();
    expect(manager.openingPlayback.value).toBe(true);

    for (let i = stoppedBatch; i < resolvers.length; i++) {
      resolvers[i]!();
    }
    await flush();
    expect(manager.openingPlayback.value).toBe(false);
  });

  it("playFromHistory opens the playlist's page, leaving the reader where it is", async () => {
    const playlist = makePlaylist({
      items: [
        {
          type: "bible-verse",
          ref: { bookId: "JHN", chapter: 3, verse: 16 },
        },
        { type: "html", html: "b" },
      ],
    });
    getDataMock.mockResolvedValue({ success: true, data: playlist });
    const manager = makeManager("user-1");
    await flush();

    await manager.playFromHistory(
      makeHistory({ currentStep: 1, totalSteps: 2 })
    );
    await flush();

    expect(manager.playlistPage.value?.item).toEqual(playlist);
    expect(manager.playing.value).toBeNull();
    expect(selectTranslationAndChapterMock).not.toHaveBeenCalled();
    expect(manager.openingPlayback.value).toBe(false);
  });

  describe("pressing play on a playlist", () => {
    it("goes to its shareable page without loading the playlist again", async () => {
      const manager = makeManager("user-1");
      await flush();
      const playlist = makePlaylist({
        title: "Evening Reading",
        items: [{ type: "html", html: "a" }],
      });
      getDataMock.mockClear();

      manager.openPlaylistPage(playlist);
      await flush();

      expect(lastNavigation.currentUrl.value.toString()).toBe(
        manager.getPlaylistUrl(playlist)
      );
      expect(manager.playlistPage.value?.item).toEqual(playlist);
      expect(manager.playing.value).toBeNull();
      expect(getDataMock).not.toHaveBeenCalledWith(
        playlist.recordName,
        playlist.id
      );
    });

    it("starts from the first step when the page's Start Reading is pressed", async () => {
      const manager = makeManager("user-1");
      await flush();
      const playlist = makePlaylist({
        items: [
          { type: "html", html: "a" },
          { type: "html", html: "b" },
        ],
      });

      manager.openPlaylistPage(playlist);
      await flush();
      manager.startPlaylistPage();
      await flush();

      expect(manager.playing.value?.playlists.value).toEqual([playlist]);
      expect(manager.playing.value?.currentIndex.value).toBe(0);
    });

    it("stops what's playing, as opening a playlist's link does", async () => {
      const manager = makeManager("user-1");
      await flush();
      manager.startPlaying(
        makePlaylist({ id: "first", items: [{ type: "html", html: "a" }] })
      );
      await flush();

      manager.openPlaylistPage(
        makePlaylist({ id: "second", items: [{ type: "html", html: "b" }] })
      );
      await flush();

      expect(manager.playing.value).toBeNull();
      expect(manager.playlistPage.value?.item.id).toBe("second");
    });

    it("goes to a saved playlist's page knowing only where it's stored, and loads it there", async () => {
      const playlist = makePlaylist({
        title: "Evening Reading",
        items: [{ type: "html", html: "a" }],
      });
      getDataMock.mockResolvedValue({ success: true, data: playlist });
      const manager = makeManager("user-1");
      await flush();

      manager.openPlaylistPageFor({
        recordName: playlist.recordName,
        id: playlist.id,
        title: playlist.title,
      });
      await flush();

      expect(lastNavigation.currentUrl.value.toString()).toBe(
        manager.getPlaylistUrl(playlist)
      );
      expect(manager.playlistPage.value?.item).toEqual(playlist);
      expect(getDataMock).toHaveBeenCalledWith(
        playlist.recordName,
        playlist.id
      );
    });

    describe("when the user is partway through it", () => {
      const threeSteps = (): Playlist["items"] => [
        { type: "html", html: "a" },
        { type: "html", html: "b" },
        { type: "html", html: "c" },
      ];

      /** Opens the playlist's page with `rows` as the user's play history. */
      async function openPageWithHistory(rows: PlaylistPlayHistory[]) {
        listAllDataByMarkerMock.mockResolvedValue({
          success: true,
          items: rows.map((data) => ({ data })),
        });
        const manager = makeManager("user-1");
        await flush();
        manager.openPlaylistPage(makePlaylist({ items: threeSteps() }));
        await flush();
        return manager;
      }

      it("points at the item they were on when an item spans chapters", async () => {
        listAllDataByMarkerMock.mockResolvedValue({
          success: true,
          items: [{ data: makeHistory({ currentStep: 3, totalSteps: 5 }) }],
        });
        const manager = makeManager("user-1");
        await flush();
        // John 1–3 plays as three steps, one per chapter, so step 3 is the
        // second item.
        manager.openPlaylistPage(
          makePlaylist({
            items: [
              {
                type: "bible-verse",
                ref: { bookId: "JHN", chapter: 1, endChapter: 3 },
              },
              { type: "html", html: "b" },
              { type: "html", html: "c" },
            ],
          })
        );
        await flush();

        expect(manager.playlistPageResume.value).toEqual({
          step: 3,
          itemIndex: 1,
        });
      });

      it("offers to continue from the step they were on", async () => {
        const manager = await openPageWithHistory([
          makeHistory({ currentStep: 1, totalSteps: 3 }),
        ]);

        expect(manager.playlistPageResume.value?.step).toBe(1);

        manager.continuePlaylistPage();
        await flush();
        expect(manager.playing.value?.currentIndex.value).toBe(1);
      });

      it("starts over from the first step when asked", async () => {
        const manager = await openPageWithHistory([
          makeHistory({ currentStep: 1, totalSteps: 3 }),
        ]);

        manager.startPlaylistPage();
        await flush();
        expect(manager.playing.value?.currentIndex.value).toBe(0);
      });

      it("doesn't offer to continue a playlist they finished, never started, or only began", async () => {
        const finished = await openPageWithHistory([
          makeHistory({ currentStep: 2, totalSteps: 3 }),
        ]);
        expect(finished.playlistPageResume.value).toBeNull();

        const neverPlayed = await openPageWithHistory([]);
        expect(neverPlayed.playlistPageResume.value).toBeNull();

        const onFirstStep = await openPageWithHistory([
          makeHistory({ currentStep: 0, totalSteps: 3 }),
        ]);
        expect(onFirstStep.playlistPageResume.value).toBeNull();
      });

      it("doesn't offer to continue from a step the playlist no longer has", async () => {
        // They stopped on step 5 of 6; the owner has since cut it to three.
        const manager = await openPageWithHistory([
          makeHistory({ currentStep: 4, totalSteps: 6 }),
        ]);

        expect(manager.playlistPageResume.value).toBeNull();
      });

      it("goes by this playlist's history, not another one's", async () => {
        const manager = await openPageWithHistory([
          makeHistory({
            playlistRecordName: "someone-else",
            currentStep: 1,
            totalSteps: 3,
          }),
        ]);

        expect(manager.playlistPageResume.value).toBeNull();
      });
    });

    describe("the user's play history loading", () => {
      it("is loading until the history arrives", async () => {
        let resolveHistory: (value: unknown) => void = () => {};
        listAllDataByMarkerMock.mockReturnValue(
          new Promise((resolve) => {
            resolveHistory = resolve;
          })
        );
        const manager = makeManager("user-1");
        await flush();
        expect(manager.playHistoryLoading.value).toBe(true);

        resolveHistory({ success: true, items: [] });
        await flush();
        expect(manager.playHistoryLoading.value).toBe(false);
      });

      it("stops loading when the history can't be read", async () => {
        listAllDataByMarkerMock.mockRejectedValue(new Error("offline"));
        const manager = makeManager("user-1");
        await flush();

        expect(manager.playHistoryLoading.value).toBe(false);
      });

      it("stops waiting after five seconds, and still offers to continue once the history arrives", async () => {
        let resolveHistory: (value: unknown) => void = () => {};
        listAllDataByMarkerMock.mockReturnValue(
          new Promise((resolve) => {
            resolveHistory = resolve;
          })
        );
        vi.useFakeTimers();
        try {
          const manager = makeManager("user-1");
          await vi.advanceTimersByTimeAsync(0);
          manager.openPlaylistPage(
            makePlaylist({
              items: [
                { type: "html", html: "a" },
                { type: "html", html: "b" },
                { type: "html", html: "c" },
              ],
            })
          );
          await vi.advanceTimersByTimeAsync(4900);
          expect(manager.playHistoryLoading.value).toBe(true);

          await vi.advanceTimersByTimeAsync(100);
          expect(manager.playHistoryLoading.value).toBe(false);
          expect(manager.playlistPageResume.value).toBeNull();

          resolveHistory({
            success: true,
            items: [{ data: makeHistory({ currentStep: 1, totalSteps: 3 }) }],
          });
          await vi.advanceTimersByTimeAsync(0);
          expect(manager.playlistPageResume.value?.step).toBe(1);
        } finally {
          vi.useRealTimers();
        }
      });

      it("isn't loading for someone signed out, who has none", async () => {
        const manager = makeManager(null);
        await flush();

        expect(manager.playHistoryLoading.value).toBe(false);
      });
    });

    it("just plays a playlist that has no record, so no page", async () => {
      const manager = makeManager("user-1");
      await flush();
      const adHoc = {
        id: "plan-day",
        title: "Day 1",
        description: null,
        items: [{ type: "html" as const, html: "a" }],
      };

      manager.openPlaylistPage(adHoc);
      await flush();

      expect(manager.playing.value?.playlists.value).toEqual([adHoc]);
      expect(manager.playlistPage.value).toBeNull();
    });
  });

  it("playFromHistory opens the page for a finished session and an unfinished one alike", async () => {
    const playlist = makePlaylist({
      items: [
        { type: "html", html: "a" },
        { type: "html", html: "b" },
        { type: "html", html: "c" },
      ],
    });
    getDataMock.mockResolvedValue({ success: true, data: playlist });
    const manager = makeManager("user-1");
    await flush();

    await manager.playFromHistory(
      makeHistory({ currentStep: 2, totalSteps: 3 })
    );
    await flush();
    expect(manager.playing.value).toBeNull();
    expect(manager.playlistPage.value?.item).toEqual(playlist);

    await manager.playFromHistory(
      makeHistory({ currentStep: 1, totalSteps: 3 })
    );
    await flush();
    expect(manager.playing.value).toBeNull();
    expect(manager.playlistPage.value?.item).toEqual(playlist);
  });

  describe("moving between a playing playlist's steps and its list", () => {
    const items = (): Playlist["items"] => [
      { type: "html", title: "Welcome", html: "<p>Welcome</p>" },
      { type: "bible-verse", ref: { bookId: "JHN", chapter: 3, verse: 16 } },
      { type: "html", title: "Reflect", html: "<p>Reflect</p>" },
    ];
    // Text and link steps show in the reader (see `PlaylistStepPage`), never
    // in a pop-up.
    const popUps = () => lastModals.modals.value.map((m) => m.id);

    const playOnPhone = async (options?: StartPlayingOptions) => {
      const manager = makeManager("user-1");
      await flush();
      lastIsMobile.value = true;
      manager.startPlaying(makePlaylist({ items: items() }), 0, options);
      return manager;
    };

    it("starts on a phone at the list of steps, with nothing popped up over it", async () => {
      const manager = await playOnPhone();

      expect(manager.view.value).toBe("play_playlist");
      expect(manager.playing.value?.currentIndex.value).toBe(0);
      expect(popUps()).toEqual([]);
    });

    it("puts the list away on a phone to open the tapped step", async () => {
      const manager = await playOnPhone();

      // The step playback is already on, a text step: it's in the reader.
      manager.openQueueItem(0);
      expect(manager.view.value).toBeNull();
      expect(manager.playing.value?.currentIndex.value).toBe(0);
      expect(popUps()).toEqual([]);

      // Back to the list, then another step.
      manager.view.value = "play_playlist";
      manager.openQueueItem(1);
      await flush();
      expect(manager.view.value).toBeNull();
      expect(manager.playing.value?.currentIndex.value).toBe(1);
      expect(selectTranslationAndChapterMock).toHaveBeenCalledWith(
        "BSB",
        "JHN",
        3,
        { scrollToVerse: 16 }
      );
    });

    it("goes straight to the step on a phone when asked to, as resuming does", async () => {
      const manager = await playOnPhone({ openItem: true });

      expect(manager.view.value).toBeNull();
      expect(manager.playing.value?.currentIndex.value).toBe(0);
      expect(popUps()).toEqual([]);
    });

    it("pops nothing up for text and link steps as playback moves through them", async () => {
      const manager = makeManager("user-1");
      await flush();
      manager.startPlaying(
        makePlaylist({
          items: [
            ...items(),
            { type: "link", url: "https://youtu.be/abc", title: "Watch" },
          ],
        })
      );
      const playing = manager.playing.value!;

      await playing.next();
      await playing.next();
      await playing.next();

      expect(playing.currentIndex.value).toBe(3);
      expect(popUps()).toEqual([]);
    });

    it("leaves the playlist from the list's back button, back to the reader on a phone", async () => {
      const manager = await playOnPhone();

      manager.goBackFromPlayingView();

      expect(manager.playing.value).toBeNull();
      expect(manager.view.value).toBeNull();
    });

    it("leaves the playlist from the list's back button on desktop, back to Discover", async () => {
      const manager = makeManager("user-1");
      await flush();
      manager.startPlaying(makePlaylist({ items: items() }));
      expect(manager.view.value).toBe("play_playlist");

      manager.goBackFromPlayingView();

      expect(manager.playing.value).toBeNull();
      expect(manager.view.value).toBe("discover");
    });
  });

  describe("a finished playlist's page", () => {
    it("comes up when next is pressed on a saved playlist's last item, and not before", async () => {
      const manager = makeManager("user-1");
      await flush();
      const playlist = makePlaylist({
        items: [
          { type: "html", html: "a" },
          { type: "html", html: "b" },
        ],
      });

      manager.startPlaying(playlist);
      const playing = manager.playing.value!;
      expect(playing.canFinish.value).toBe(false);

      await playing.next();
      expect(playing.currentIndex.value).toBe(1);
      expect(manager.finishedPlaylist.value).toBeNull();
      expect(playing.canFinish.value).toBe(true);

      await playing.next();
      expect(playing.currentIndex.value).toBe(1);
      expect(manager.finishedPlaylist.value?.id).toBe(playlist.id);
      // Nothing pops up over it: the app shows it as a page of its own.
      expect(lastModals.modals.value).toEqual([]);
    });

    /** Plays a two-item saved playlist through to its finished page. */
    const finishPlaylist = async () => {
      const manager = makeManager("user-1");
      await flush();
      const playlist = makePlaylist({
        items: [
          { type: "html", html: "a" },
          { type: "html", html: "b" },
        ],
      });
      manager.startPlaying(playlist);
      await manager.playing.value!.next();
      await manager.playing.value!.next();
      return manager;
    };

    it("stops playback from its Done", async () => {
      const manager = await finishPlaylist();

      manager.closeFinishedPlaylist();

      expect(manager.playing.value).toBeNull();
      expect(manager.finishedPlaylist.value).toBeNull();
    });

    it("keeps playing when the page is only put away", async () => {
      const manager = await finishPlaylist();
      expect(manager.finishedPlaylist.value).not.toBeNull();

      manager.dismissFinishedPlaylist();

      expect(manager.finishedPlaylist.value).toBeNull();
      expect(manager.playing.value!.currentIndex.value).toBe(1);
    });

    it("goes away when playback ends some other way, so its Done can't stop a later playback", async () => {
      const manager = await finishPlaylist();
      expect(manager.finishedPlaylist.value).not.toBeNull();

      manager.stopPlaying();

      expect(manager.finishedPlaylist.value).toBeNull();
    });

    it("never comes up for a queue with no saved playlist behind it, like a reading plan's day", async () => {
      const manager = makeManager("user-1");
      await flush();
      const { recordName: _recordName, ...adHoc } = makePlaylist({
        items: [{ type: "html", html: "a" }],
      });

      manager.startPlaying(adHoc, 0, { history: false });
      const playing = manager.playing.value!;
      expect(playing.canFinish.value).toBe(false);

      await playing.next();
      expect(manager.finishedPlaylist.value).toBeNull();
    });

    it("does not come up for a session peer whose position reaches the end via sync", async () => {
      const manager = makeManager("user-1");
      await flush();
      const playlist = makePlaylist({
        items: [
          { type: "html", html: "a" },
          { type: "html", html: "b" },
        ],
      });

      manager.startPlaying(playlist);
      const playing = manager.playing.value!;
      await playing.setState({
        playlists: [playlist],
        queue: playlist.items,
        step: 1,
      });

      expect(playing.currentIndex.value).toBe(1);
      expect(manager.finishedPlaylist.value).toBeNull();

      // The same position does finish the playlist once this client presses
      // next itself, so it was the sync that didn't.
      await playing.next();
      expect(manager.finishedPlaylist.value).not.toBeNull();
    });
  });

  describe("getPlaylistUrl", () => {
    it("links to the playlist's own page, named after its title", async () => {
      const manager = makeManager(
        "user-1",
        undefined,
        "http://localhost:3000/en/AAB/john/3?sessionId=abc&verse=4"
      );
      await flush();

      const url = new URL(
        manager.getPlaylistUrl(makePlaylist({ title: "Psalms for Hard Days" }))
      );

      expect(url.pathname).toBe(
        "/en/playlist/user-1.playlist-1/psalms-for-hard-days"
      );
      expect(url.search).toBe("");
    });

    it("points at the public website when shared from the native apps", async () => {
      const manager = makeManager(
        "user-1",
        undefined,
        "https://localhost/en/AAB/john/3"
      );
      await flush();
      const remove = injectNativeAppConfig();
      try {
        expect(manager.getPlaylistUrl(makePlaylist({ title: "Psalms" }))).toBe(
          "https://seedbible.org/en/playlist/user-1.playlist-1/psalms"
        );
      } finally {
        remove();
      }
    });

    it("leaves the title segment off an untitled playlist", async () => {
      const manager = makeManager(
        "user-1",
        undefined,
        "http://localhost:3000/en/AAB/john/3"
      );
      await flush();

      const url = new URL(
        manager.getPlaylistUrl(makePlaylist({ title: null }))
      );

      expect(url.pathname).toBe("/en/playlist/user-1.playlist-1");
    });
  });

  describe("playlist page", () => {
    const PAGE_HREF =
      "http://localhost:3000/en/playlist/user-1.playlist-1/my-playlist";
    const LIBRARY_PAGE_HREF =
      "http://localhost:3000/en/playlist/content_1.playlist-1/my-playlist";

    const respondWith = (
      responses: Record<string, { success: boolean; [key: string]: unknown }>
    ) => {
      getDataMock.mockImplementation(async (recordName: string, id: string) => {
        return (
          responses[`${recordName}/${id}`] ?? {
            success: false,
            errorCode: "data_not_found",
          }
        );
      });
    };

    it("loads the playlist and its author's name", async () => {
      const playlist = makePlaylist({ authorUserId: "author-1" });
      respondWith({
        "user-1/playlist-1": { success: true, data: playlist },
        "author-1/profile": { success: true, data: { name: "Ruth" } },
      });

      const manager = makeManager("user-1", undefined, PAGE_HREF);
      await manager.initialPlaylistPageLoadPromise;

      expect(manager.playlistPage.value).toEqual({
        locator: "user-1.playlist-1",
        item: playlist,
        authorName: "Ruth",
      });
      expect(manager.playlistPageNotFound.value).toBe(false);
      expect(manager.getPlaylistPageSeed()).toEqual({
        locator: "user-1.playlist-1",
        item: playlist,
        authorName: "Ruth",
      });
    });

    it("shows the playlist without an author when the author has no profile", async () => {
      const playlist = makePlaylist({ authorUserId: "author-1" });
      respondWith({ "user-1/playlist-1": { success: true, data: playlist } });

      const manager = makeManager("user-1", undefined, PAGE_HREF);
      await manager.initialPlaylistPageLoadPromise;

      expect(manager.playlistPage.value?.item).toEqual(playlist);
      expect(manager.playlistPage.value?.authorName).toBeNull();
    });

    it("credits a playlist from a branding's content library to the branding, not whoever made it", async () => {
      const playlist = makePlaylist({
        authorUserId: "author-1",
        recordName: LIBRARY_RECORD,
        customizationLocator: "studio-1.customization_1",
      });
      respondWith({
        "content_1/playlist-1": { success: true, data: playlist },
        "author-1/profile": { success: true, data: { name: "Ruth" } },
        "studio-1/customization_1": {
          success: true,
          data: brandingRecord("Grace Church"),
        },
      });

      const manager = makeManager("user-1", undefined, LIBRARY_PAGE_HREF);
      await manager.initialPlaylistPageLoadPromise;

      expect(manager.playlistPage.value?.authorName).toBe("Grace Church");
      expect(manager.getPlaylistPageSeed()?.authorName).toBe("Grace Church");
    });

    it("follows a branding that moved into a studio to credit it", async () => {
      const playlist = makePlaylist({
        authorUserId: "author-1",
        recordName: LIBRARY_RECORD,
        customizationLocator: "owner-1.customization_1",
      });
      respondWith({
        "content_1/playlist-1": { success: true, data: playlist },
        "author-1/profile": { success: true, data: { name: "Ruth" } },
        "owner-1/customization_1": {
          success: true,
          data: { movedTo: { recordName: "studio-1", id: "customization_1" } },
        },
        "studio-1/customization_1": {
          success: true,
          data: brandingRecord("Grace Church"),
        },
      });

      const manager = makeManager("user-1", undefined, LIBRARY_PAGE_HREF);
      await manager.initialPlaylistPageLoadPromise;

      expect(manager.playlistPage.value?.authorName).toBe("Grace Church");
    });

    it("credits a playlist to the branding the page is already showing without reading it again", async () => {
      const playlist = makePlaylist({
        authorUserId: "author-1",
        recordName: LIBRARY_RECORD,
        customizationLocator: "studio-1.customization_1",
      });
      respondWith({
        "content_1/playlist-1": { success: true, data: playlist },
        "author-1/profile": { success: true, data: { name: "Ruth" } },
      });
      const showing = parseCustomization(brandingRecord("Grace Church"));
      const findLoaded = (locator: string) =>
        locator === "studio-1.customization_1"
          ? Promise.resolve(showing)
          : null;

      const manager = makeManager(
        "user-1",
        undefined,
        LIBRARY_PAGE_HREF,
        undefined,
        undefined,
        findLoaded
      );
      await manager.initialPlaylistPageLoadPromise;

      expect(manager.playlistPage.value?.authorName).toBe("Grace Church");
      expect(getDataMock).not.toHaveBeenCalledWith(
        "studio-1",
        "customization_1"
      );
    });

    it("reads a playlist's branding itself when the page is showing a different one", async () => {
      const playlist = makePlaylist({
        authorUserId: "author-1",
        recordName: LIBRARY_RECORD,
        customizationLocator: "studio-1.customization_1",
      });
      respondWith({
        "content_1/playlist-1": { success: true, data: playlist },
        "studio-1/customization_1": {
          success: true,
          data: brandingRecord("Grace Church"),
        },
      });

      const manager = makeManager(
        "user-1",
        undefined,
        LIBRARY_PAGE_HREF,
        undefined,
        undefined,
        () => null
      );
      await manager.initialPlaylistPageLoadPromise;

      expect(manager.playlistPage.value?.authorName).toBe("Grace Church");
    });

    it("credits a playlist to its author when the branding it names doesn't hold it", async () => {
      // Its author wrote another ministry's branding into their own playlist.
      const playlist = makePlaylist({
        authorUserId: "author-1",
        recordName: "user-1",
        customizationLocator: "studio-1.customization_1",
      });
      respondWith({
        "user-1/playlist-1": { success: true, data: playlist },
        "author-1/profile": { success: true, data: { name: "Ruth" } },
        "studio-1/customization_1": {
          success: true,
          data: brandingRecord("Grace Church"),
        },
      });

      const manager = makeManager("user-1", undefined, PAGE_HREF);
      await manager.initialPlaylistPageLoadPromise;

      expect(manager.playlistPage.value?.authorName).toBe("Ruth");
    });

    it("falls back to the author's name when the playlist's branding can't be read", async () => {
      const playlist = makePlaylist({
        authorUserId: "author-1",
        recordName: LIBRARY_RECORD,
        customizationLocator: "studio-1.customization_1",
      });
      respondWith({
        "content_1/playlist-1": { success: true, data: playlist },
        "author-1/profile": { success: true, data: { name: "Ruth" } },
      });

      const manager = makeManager("user-1", undefined, LIBRARY_PAGE_HREF);
      await manager.initialPlaylistPageLoadPromise;

      expect(manager.playlistPage.value?.authorName).toBe("Ruth");
    });

    it("reports a playlist that doesn't exist as not found", async () => {
      respondWith({});

      const manager = makeManager(null, undefined, PAGE_HREF);
      await manager.initialPlaylistPageLoadPromise;

      expect(manager.playlistPage.value).toBeNull();
      expect(manager.playlistPageNotFound.value).toBe(true);
      expect(manager.getPlaylistPageSeed()).toEqual({
        locator: "user-1.playlist-1",
        item: null,
        authorName: null,
      });
    });

    it("does not call a failed load not found, and seeds nothing for it", async () => {
      respondWith({
        "user-1/playlist-1": { success: false, errorCode: "server_error" },
      });

      const manager = makeManager(null, undefined, PAGE_HREF);
      await manager.initialPlaylistPageLoadPromise;

      expect(manager.playlistPage.value).toBeNull();
      expect(manager.playlistPageNotFound.value).toBe(false);
      expect(manager.playlistPageLoadFailed.value).toBe(true);
      expect(manager.getPlaylistPageSeed()).toBeNull();
    });

    it("loads the playlist when trying again after a failed load", async () => {
      respondWith({
        "user-1/playlist-1": { success: false, errorCode: "server_error" },
      });
      const manager = makeManager(null, undefined, PAGE_HREF);
      await manager.initialPlaylistPageLoadPromise;
      expect(manager.playlistPageLoadFailed.value).toBe(true);

      const playlist = makePlaylist();
      respondWith({ "user-1/playlist-1": { success: true, data: playlist } });
      const retry = manager.retryPlaylistPage();
      expect(manager.playlistPageRetrying.value).toBe(true);
      await retry;

      expect(manager.playlistPageRetrying.value).toBe(false);
      expect(manager.playlistPageLoadFailed.value).toBe(false);
      expect(manager.playlistPage.value?.item).toEqual(playlist);
    });

    it("stays failed when trying again fails again", async () => {
      getDataMock.mockRejectedValue(new Error("offline"));
      const manager = makeManager(null, undefined, PAGE_HREF);
      await manager.initialPlaylistPageLoadPromise;

      await manager.retryPlaylistPage();

      expect(manager.playlistPageLoadFailed.value).toBe(true);
      expect(manager.playlistPageNotFound.value).toBe(false);
      expect(manager.playlistPageRetrying.value).toBe(false);
    });

    it("uses a matching seed instead of fetching", async () => {
      const playlist = makePlaylist();
      const manager = makeManager(null, undefined, PAGE_HREF, {
        locator: "user-1.playlist-1",
        item: playlist,
        authorName: "Ruth",
      });

      expect(manager.playlistPage.value).toEqual({
        locator: "user-1.playlist-1",
        item: playlist,
        authorName: "Ruth",
      });
      await flush();
      expect(getDataMock).not.toHaveBeenCalledWith("user-1", "playlist-1");
    });

    it("fetches instead of trusting a seed that fails validation", async () => {
      const playlist = makePlaylist();
      respondWith({ "user-1/playlist-1": { success: true, data: playlist } });

      const manager = makeManager(null, undefined, PAGE_HREF, {
        locator: "user-1.playlist-1",
        item: { title: "not a playlist" } as unknown as Playlist,
        authorName: "Ruth",
      });
      await manager.initialPlaylistPageLoadPromise;

      expect(manager.playlistPage.value?.item).toEqual(playlist);
    });

    it("ignores a seed for a different playlist", async () => {
      const playlist = makePlaylist();
      respondWith({ "user-1/playlist-1": { success: true, data: playlist } });

      const manager = makeManager(null, undefined, PAGE_HREF, {
        locator: "user-2.playlist-9",
        item: makePlaylist({ id: "playlist-9", recordName: "user-2" }),
        authorName: null,
      });
      await manager.initialPlaylistPageLoadPromise;

      expect(manager.playlistPage.value?.item).toEqual(playlist);
    });

    it("loads nothing off a playlist page", async () => {
      const manager = makeManager(
        null,
        undefined,
        "http://localhost:3000/en/AAB/john/3"
      );
      await manager.initialPlaylistPageLoadPromise;

      expect(manager.playlistPage.value).toBeNull();
      expect(manager.playlistPageNotFound.value).toBe(false);
      expect(manager.getPlaylistPageSeed()).toBeNull();
    });

    it("starting plays the playlist from its first item", async () => {
      const playlist = makePlaylist({
        items: [
          { type: "bible-verse", ref: { bookId: "PSA", chapter: 23 } },
          { type: "bible-verse", ref: { bookId: "JHN", chapter: 3 } },
        ],
      });
      const tabs = makeTabs(makeTab("tab-1", selectTranslationAndChapterMock));
      const manager = makeManager(null, tabs, PAGE_HREF, {
        locator: "user-1.playlist-1",
        item: playlist,
        authorName: null,
      });

      manager.startPlaylistPage();
      await flush();

      expect(manager.playing.value?.currentIndex.value).toBe(0);
      expect(manager.playing.value?.queue.value).toEqual(playlist.items);
      expect(selectTranslationAndChapterMock).toHaveBeenCalledWith(
        "BSB",
        "PSA",
        23,
        undefined
      );
    });

    it("looks up the author's name for the playlist that's playing, once per author", async () => {
      respondWith({
        "author-1/profile": { success: true, data: { name: "Ruth" } },
      });
      const manager = makeManager(
        null,
        undefined,
        "http://localhost:3000/en/AAB/john/3"
      );
      const playlist = makePlaylist({
        authorUserId: "author-1",
        items: [{ type: "bible-verse", ref: { bookId: "JHN", chapter: 3 } }],
      });

      manager.startPlaying(playlist);
      await flush();
      expect(manager.playingAuthorName.value).toBe("Ruth");

      manager.stopPlaying();
      expect(manager.playingAuthorName.value).toBeNull();
      manager.startPlaying(playlist);
      await flush();

      expect(manager.playingAuthorName.value).toBe("Ruth");
      expect(
        getDataMock.mock.calls.filter(([, address]) => address === "profile")
      ).toHaveLength(1);
    });

    it("looks up the author of a reading plan day's queue", async () => {
      respondWith({
        "author-1/profile": { success: true, data: { name: "Ruth" } },
      });
      const manager = makeManager(
        null,
        undefined,
        "http://localhost:3000/en/AAB/john/3"
      );

      manager.startPlaying(
        readingPlanDayPlaylist(
          {
            address: "plan-1",
            recordName: "record-1",
            title: "Advent",
            description: null,
            heroImageUrl: null,
            authorUserId: "author-1",
          },
          [{ type: "bible-verse", ref: { bookId: "JHN", chapter: 3 } }]
        ),
        0,
        { history: false }
      );
      await flush();

      expect(manager.playingAuthorName.value).toBe("Ruth");
    });

    it("has no author for a queue nobody authored", async () => {
      const manager = makeManager(
        null,
        undefined,
        "http://localhost:3000/en/AAB/john/3"
      );

      manager.startPlaying({
        id: "plan-1",
        title: "Day 1",
        description: null,
        items: [{ type: "bible-verse", ref: { bookId: "JHN", chapter: 3 } }],
      });
      await flush();

      expect(manager.playingAuthorName.value).toBeNull();
      expect(getDataMock).not.toHaveBeenCalledWith(
        expect.anything(),
        "profile"
      );
    });

    it("reuses the author name a playlist page already loaded", async () => {
      const playlist = makePlaylist({
        authorUserId: "author-1",
        items: [{ type: "bible-verse", ref: { bookId: "JHN", chapter: 3 } }],
      });
      const manager = makeManager(null, undefined, PAGE_HREF, {
        locator: "user-1.playlist-1",
        item: playlist,
        authorName: "Ruth",
      });

      manager.startPlaylistPage();
      await flush();

      expect(manager.playingAuthorName.value).toBe("Ruth");
      expect(getDataMock).not.toHaveBeenCalledWith("author-1", "profile");
    });

    it("credits a playing playlist from a branding's content library to the branding", async () => {
      respondWith({
        "author-1/profile": { success: true, data: { name: "Ruth" } },
        "studio-1/customization_1": {
          success: true,
          data: brandingRecord("Grace Church"),
        },
      });
      const manager = makeManager(
        null,
        undefined,
        "http://localhost:3000/en/AAB/john/3"
      );

      manager.startPlaying(
        makePlaylist({
          authorUserId: "author-1",
          recordName: LIBRARY_RECORD,
          customizationLocator: "studio-1.customization_1",
          items: [{ type: "bible-verse", ref: { bookId: "JHN", chapter: 3 } }],
        })
      );
      await flush();
      expect(manager.playingAuthorName.value).toBe("Grace Church");

      // The same person's own playlist is still credited to them.
      manager.stopPlaying();
      manager.startPlaying(
        makePlaylist({
          id: "playlist-2",
          authorUserId: "author-1",
          items: [{ type: "bible-verse", ref: { bookId: "JHN", chapter: 3 } }],
        })
      );
      await flush();
      expect(manager.playingAuthorName.value).toBe("Ruth");
    });

    it("credits a playing library playlist to the branding already showing without reading it again", async () => {
      respondWith({
        "author-1/profile": { success: true, data: { name: "Ruth" } },
      });
      const showing = parseCustomization(brandingRecord("Grace Church"));
      const manager = makeManager(
        null,
        undefined,
        "http://localhost:3000/en/AAB/john/3",
        undefined,
        undefined,
        (locator) =>
          locator === "studio-1.customization_1"
            ? Promise.resolve(showing)
            : null
      );

      manager.startPlaying(
        makePlaylist({
          authorUserId: "author-1",
          recordName: LIBRARY_RECORD,
          customizationLocator: "studio-1.customization_1",
          items: [{ type: "bible-verse", ref: { bookId: "JHN", chapter: 3 } }],
        })
      );
      await flush();

      expect(manager.playingAuthorName.value).toBe("Grace Church");
      expect(getDataMock).not.toHaveBeenCalledWith(
        "studio-1",
        "customization_1"
      );
    });

    it("keeps each author's own name for a library's playlists when its branding can't be read", async () => {
      respondWith({
        "alice/profile": { success: true, data: { name: "Alice" } },
        "bob/profile": { success: true, data: { name: "Bob" } },
      });
      const manager = makeManager(
        null,
        undefined,
        "http://localhost:3000/en/AAB/john/3"
      );
      const libraryPlaylist = (id: string, authorUserId: string) =>
        makePlaylist({
          id,
          authorUserId,
          recordName: LIBRARY_RECORD,
          customizationLocator: "studio-1.customization_1",
          items: [{ type: "bible-verse", ref: { bookId: "JHN", chapter: 3 } }],
        });

      manager.startPlaying(libraryPlaylist("playlist-1", "alice"));
      await flush();
      expect(manager.playingAuthorName.value).toBe("Alice");

      manager.stopPlaying();
      manager.startPlaying(libraryPlaylist("playlist-2", "bob"));
      await flush();
      expect(manager.playingAuthorName.value).toBe("Bob");
    });

    it("credits a playing playlist to its author when the branding it names doesn't hold it", async () => {
      respondWith({
        "author-1/profile": { success: true, data: { name: "Ruth" } },
        "studio-1/customization_1": {
          success: true,
          data: brandingRecord("Grace Church"),
        },
      });
      const manager = makeManager(
        null,
        undefined,
        "http://localhost:3000/en/AAB/john/3"
      );

      manager.startPlaying(
        makePlaylist({
          authorUserId: "author-1",
          recordName: "author-1",
          customizationLocator: "studio-1.customization_1",
          items: [{ type: "bible-verse", ref: { bookId: "JHN", chapter: 3 } }],
        })
      );
      await flush();

      expect(manager.playingAuthorName.value).toBe("Ruth");
    });

    it("credits a library reading plan day's queue to its branding", async () => {
      respondWith({
        "author-1/profile": { success: true, data: { name: "Ruth" } },
        "studio-1/customization_1": {
          success: true,
          data: brandingRecord("Grace Church"),
        },
      });
      const manager = makeManager(
        null,
        undefined,
        "http://localhost:3000/en/AAB/john/3"
      );

      manager.startPlaying(
        readingPlanDayPlaylist(
          {
            address: "plan-1",
            recordName: LIBRARY_RECORD,
            title: "Advent",
            description: null,
            heroImageUrl: null,
            authorUserId: "author-1",
            customizationLocator: "studio-1.customization_1",
          },
          [{ type: "bible-verse", ref: { bookId: "JHN", chapter: 3 } }]
        ),
        0,
        { history: false }
      );
      await flush();

      expect(manager.playingAuthorName.value).toBe("Grace Church");
    });

    describe("playing at the playlist's own path", () => {
      const STEP_HREF =
        "http://localhost:3000/en/playlist/user-1.playlist-1/my-playlist/2";
      const twoSteps = () =>
        makePlaylist({
          items: [
            { type: "bible-verse", ref: { bookId: "GEN", chapter: 1 } },
            { type: "bible-verse", ref: { bookId: "EXO", chapter: 2 } },
          ],
        });

      it("starts at the path's step (1-based), reusing the playlist the page loaded", async () => {
        const manager = makeManager(null, undefined, STEP_HREF, {
          locator: "user-1.playlist-1",
          item: twoSteps(),
          authorName: null,
        });

        await manager.initialPlaybackPromise;

        expect(manager.playing.value?.currentIndex.value).toBe(1);
        expect(selectTranslationAndChapterMock).toHaveBeenLastCalledWith(
          "BSB",
          "EXO",
          2,
          undefined
        );
        expect(getDataMock).not.toHaveBeenCalledWith("user-1", "playlist-1");
      });

      it("starts playback again on a tab that replaced the one it started on", async () => {
        const tabs = makeTabs(
          makeTab("boot-tab", selectTranslationAndChapterMock)
        );
        const manager = makeManager(null, tabs, STEP_HREF, {
          locator: "user-1.playlist-1",
          item: twoSteps(),
          authorName: null,
        });
        await manager.initialPlaybackPromise;

        // What restoring saved tabs does when none of them is the boot tab.
        const restored = makeTab(
          "restored-tab",
          selectTranslationAndChapterMock
        );
        tabs.tabs.value = [restored];
        tabs.selectedTabId.value = "restored-tab";
        expect(manager.playing.value).toBeNull();

        manager.resumePlaybackFromUrl();
        await flush();

        expect(manager.playing.value?.currentIndex.value).toBe(1);
        expect(restored.readingState.isExtensionEnabled("playlist")).toBe(true);
      });

      it("doesn't restart playback that's already playing the URL's playlist", async () => {
        const manager = makeManager(null, undefined, STEP_HREF, {
          locator: "user-1.playlist-1",
          item: twoSteps(),
          authorName: null,
        });
        await manager.initialPlaybackPromise;
        const before = manager.playing.value;

        manager.resumePlaybackFromUrl();
        await flush();

        expect(manager.playing.value).toBe(before);
      });
    });

    it("loads a playlist page the app navigates to after startup", async () => {
      const playlist = makePlaylist();
      respondWith({ "user-1/playlist-1": { success: true, data: playlist } });
      const manager = makeManager(
        null,
        undefined,
        "http://localhost:3000/en/AAB/john/3"
      );
      await manager.initialPlaylistPageLoadPromise;
      expect(getDataMock).not.toHaveBeenCalledWith("user-1", "playlist-1");

      const url = new URL(lastNavigation.currentUrl.value);
      url.pathname = "/en/playlist/user-1.playlist-1/my-playlist";
      lastNavigation.push(url.toString());
      await flush();

      expect(manager.playlistPage.value?.item).toEqual(playlist);
    });

    describe("during a server render", () => {
      beforeEach(() => {
        vi.useFakeTimers();
        import.meta.env.SSR = true;
      });

      afterEach(() => {
        vi.useRealTimers();
        delete import.meta.env.SSR;
      });

      it("stops waiting on a load that never answers after 5 seconds, without calling the playlist missing", async () => {
        getDataMock.mockImplementation(() => new Promise(() => {}));
        const manager = makeManager(null, undefined, PAGE_HREF);
        let released = false;
        void manager.initialPlaylistPageLoadPromise.then(() => {
          released = true;
        });

        await vi.advanceTimersByTimeAsync(4999);
        expect(released).toBe(false);

        await vi.advanceTimersByTimeAsync(1);
        expect(released).toBe(true);
        // Seeding "not found" here would tell the client a playlist that
        // might exist doesn't, so there is no seed at all.
        expect(manager.getPlaylistPageSeed()).toBeNull();
        expect(manager.playlistPageNotFound.value).toBe(false);
        expect(manager.playlistPage.value).toBeNull();
      });

      it("doesn't show a failed load in the server's HTML, since the client retries it", async () => {
        respondWith({
          "user-1/playlist-1": { success: false, errorCode: "server_error" },
        });
        const manager = makeManager(null, undefined, PAGE_HREF);
        await vi.advanceTimersByTimeAsync(0);
        await manager.initialPlaylistPageLoadPromise;

        expect(manager.playlistPageLoadFailed.value).toBe(false);
        expect(manager.getPlaylistPageSeed()).toBeNull();
      });
    });
  });

  describe("unsaved drafts", () => {
    const STEPS = [
      { type: "html" as const, html: "<p>Think</p>" },
      { type: "html" as const, html: "<p>Ask</p>", question: {} },
    ];
    /** A fresh page load at `pathname`, with the last one's manager gone. */
    const reloadAt = (pathname: string) => {
      lastNavigation.dispose();
      window.history.replaceState(null, "", pathname);
      return makeManager("user-1", undefined, window.location.href);
    };

    it("keeps a saved playlist's unsaved edits through a reload", async () => {
      getDataMock.mockResolvedValue({
        success: true,
        data: makePlaylist({ items: STEPS }),
      });
      const manager = makeManager("user-1");
      await flush();
      manager.editPlaylist(makePlaylist({ items: STEPS }));
      manager.updateEditingPlaylistMetadata({ title: "Not saved yet" });
      manager.selectEditorStep(1);

      const reloaded = reloadAt(window.location.pathname);

      await vi.waitFor(() =>
        expect(reloaded.editingPlaylist.value?.title).toBe("Not saved yet")
      );
      expect(reloaded.isEditingPlaylistDirty()).toBe(true);
      expect(reloaded.editorStepIndex.value).toBe(1);
    });

    it("keeps a step's half-typed video link through a reload, along with the other edits", async () => {
      const scripture = {
        type: "bible-verse" as const,
        ref: { bookId: "GEN", chapter: 1 },
      };
      const items = [scripture, ...STEPS];
      getDataMock.mockResolvedValue({
        success: true,
        data: makePlaylist({ items }),
      });
      const manager = makeManager("user-1");
      await flush();
      manager.editPlaylist(makePlaylist({ items }));
      manager.updateEditingPlaylistMetadata({ title: "Not saved yet" });
      const halfTyped = {
        ...scripture,
        video: { url: "youtube.com/watch?v=abc" },
      };
      manager.updateEditingPlaylistItem(0, halfTyped);

      const reloaded = reloadAt(window.location.pathname);

      await vi.waitFor(() =>
        expect(reloaded.editingPlaylist.value?.title).toBe("Not saved yet")
      );
      expect(reloaded.editingPlaylist.value?.items).toEqual([
        halfTyped,
        ...STEPS,
      ]);
    });

    it("won't save a playlist without its published video after a reload while the link was being replaced", async () => {
      const items = [
        {
          type: "bible-verse" as const,
          ref: { bookId: "GEN", chapter: 1 },
          video: {
            url: "https://www.youtube.com/watch?v=abc123",
            preview: { title: "Creation" },
          },
        },
      ];
      getDataMock.mockResolvedValue({
        success: true,
        data: makePlaylist({ items }),
      });
      const manager = makeManager("user-1");
      await flush();
      manager.editPlaylist(makePlaylist({ items }));
      manager.updateEditingPlaylistItem(0, {
        ...items[0]!,
        video: { url: "youtube.com/watch?v=abc" },
      });

      const reloaded = reloadAt(window.location.pathname);
      await vi.waitFor(() =>
        expect(reloaded.editingPlaylist.value).not.toBeNull()
      );
      recordDataMock.mockClear();
      await expect(reloaded.saveEditingPlaylist()).rejects.toThrow(
        "Step 1 is incomplete"
      );

      expect(recordDataMock).not.toHaveBeenCalled();
      expect(reloaded.editingPlaylist.value?.items[0]).toMatchObject({
        video: { url: "youtube.com/watch?v=abc" },
      });
    });

    it.each([
      ["with no link yet", ""],
      ["whose link is half typed", "youtube.com/watch?v=abc"],
    ])(
      "keeps a video step %s through a reload, along with the other edits",
      async (_label, url) => {
        getDataMock.mockResolvedValue({
          success: true,
          data: makePlaylist({ items: STEPS }),
        });
        const manager = makeManager("user-1");
        await flush();
        manager.editPlaylist(makePlaylist({ items: STEPS }));
        manager.updateEditingPlaylistMetadata({ title: "Not saved yet" });
        manager.addEditorStep("video", 2);
        const added = manager.editingPlaylist.value!.items[2]!;
        if (added.type !== "link") throw new Error("Expected a link item");
        manager.updateEditingPlaylistItem(2, { ...added, url });
        const items = manager.editingPlaylist.value!.items;

        const reloaded = reloadAt(window.location.pathname);

        await vi.waitFor(() =>
          expect(reloaded.editingPlaylist.value?.title).toBe("Not saved yet")
        );
        expect(items).toHaveLength(3);
        expect(reloaded.editingPlaylist.value?.items).toEqual(items);
        await expect(reloaded.saveEditingPlaylist()).rejects.toThrow(
          "Step 3 is incomplete"
        );
      }
    );

    it("keeps a playlist that was never saved through a reload", async () => {
      getDataMock.mockResolvedValue({
        success: false,
        errorCode: "data_not_found",
      });
      const manager = makeManager("user-1");
      await flush();
      await manager.createNewPlaylist();
      manager.updateEditingPlaylistMetadata({ title: "Brand new" });
      manager.insertEditingPlaylistItem(0, STEPS[0]!);
      const id = manager.editingPlaylist.value!.id;

      const reloaded = reloadAt(window.location.pathname);

      await vi.waitFor(() =>
        expect(reloaded.editingPlaylist.value?.title).toBe("Brand new")
      );
      expect(reloaded.editingPlaylist.value).toMatchObject({
        id,
        items: [STEPS[0]],
      });
    });

    it("forgets the draft once it's saved, or discarded", async () => {
      const manager = makeManager("user-1");
      await flush();
      manager.editPlaylist(makePlaylist({ items: STEPS }));
      manager.updateEditingPlaylistMetadata({ title: "Saving this" });
      expect(readPlaylistDraft("user-1.playlist-1")?.draft.title).toBe(
        "Saving this"
      );

      await manager.saveEditingPlaylist();
      expect(readPlaylistDraft("user-1.playlist-1")).toBeNull();

      manager.editPlaylist(makePlaylist({ items: STEPS }));
      manager.updateEditingPlaylistMetadata({ title: "Not this" });
      manager.cancelEditingPlaylist();
      expect(readPlaylistDraft("user-1.playlist-1")).toBeNull();
    });

    it("keeps nothing while nothing's changed", async () => {
      const manager = makeManager("user-1");
      await flush();
      manager.editPlaylist(makePlaylist({ items: STEPS }));
      manager.updateEditingPlaylistMetadata({ title: "Changed" });
      manager.updateEditingPlaylistMetadata({ title: "My Playlist" });

      expect(readPlaylistDraft("user-1.playlist-1")).toBeNull();
    });

    it("drops a draft made to an older version of the playlist", async () => {
      const manager = makeManager("user-1");
      await flush();
      manager.editPlaylist(makePlaylist({ items: STEPS }));
      manager.updateEditingPlaylistMetadata({ title: "Stale edit" });
      expect(readPlaylistDraft("user-1.playlist-1")).not.toBeNull();

      // Saved since, somewhere else.
      manager.editPlaylist(
        makePlaylist({ items: STEPS, updatedAtMs: START_MS + 1 })
      );

      expect(manager.editingPlaylist.value?.title).toBe("My Playlist");
      expect(manager.isEditingPlaylistDirty()).toBe(false);
      expect(readPlaylistDraft("user-1.playlist-1")).toBeNull();
    });
  });

  describe("the playlist page's Back", () => {
    it("goes back to where in the app the page was opened from", async () => {
      window.history.replaceState(null, "", "/en/AAB/exodus/2?content=open");
      const manager = makeManager("user-1", undefined, window.location.href);
      await flush();
      manager.openPlaylistPage(makePlaylist());
      expect(window.location.pathname).toBe(
        "/en/playlist/user-1.playlist-1/my-playlist"
      );

      expect(manager.backFromPlaylistPage()).toBe(true);

      await vi.waitFor(() =>
        expect(window.location.pathname + window.location.search).toBe(
          "/en/AAB/exodus/2?content=open"
        )
      );
    });

    it("leaves a page opened from its link to close as before", async () => {
      window.history.replaceState(
        null,
        "",
        "/en/playlist/user-1.playlist-1/my-playlist"
      );
      const manager = makeManager("user-1", undefined, window.location.href);
      await flush();

      expect(manager.backFromPlaylistPage()).toBe(false);
      expect(window.location.pathname).toBe(
        "/en/playlist/user-1.playlist-1/my-playlist"
      );
    });
  });

  describe("the editor's place in the URL", () => {
    const STEPS = [
      { type: "bible-verse" as const, ref: { bookId: "GEN", chapter: 1 } },
      { type: "html" as const, html: "<p>Think</p>" },
      { type: "html" as const, html: "<p>Ask</p>", question: {} },
    ];
    const path = () => window.location.pathname;
    const reloadAt = (pathname: string) => {
      window.history.replaceState(null, "", pathname);
      return makeManager("user-1", undefined, window.location.href);
    };

    it("puts each screen at its own path under the playlist's", async () => {
      const manager = makeManager("user-1");
      await flush();

      manager.editPlaylist(makePlaylist({ items: STEPS }));
      expect(path()).toBe("/en/playlist/user-1.playlist-1/my-playlist/edit");

      manager.selectEditorStep(2);
      expect(path()).toBe(
        "/en/playlist/user-1.playlist-1/my-playlist/edit/step/3"
      );
      manager.editorStepSettingsOpen.value = true;
      expect(path()).toBe(
        "/en/playlist/user-1.playlist-1/my-playlist/edit/step/3/settings"
      );

      manager.selectEditorStep(-1);
      manager.editorDetailsSheetOpen.value = true;
      expect(path()).toBe(
        "/en/playlist/user-1.playlist-1/my-playlist/edit/details"
      );
    });

    it("keeps the slug of the saved title while the title is edited", async () => {
      const manager = makeManager("user-1");
      await flush();
      manager.editPlaylist(makePlaylist({ items: STEPS }));
      const push = vi.spyOn(window.history, "pushState");

      manager.updateEditingPlaylistMetadata({ title: "Something else" });

      expect(path()).toBe("/en/playlist/user-1.playlist-1/my-playlist/edit");
      expect(push).not.toHaveBeenCalled();
      push.mockRestore();
    });

    it("gives a new, untitled draft a placeholder slug", async () => {
      const manager = makeManager("user-1");
      await flush();

      await manager.createNewPlaylist();
      const id = manager.editingPlaylist.value!.id;

      expect(path()).toBe(`/en/playlist/user-1.${id}/-/edit`);
    });

    it("closes to the playlist's page, as it was saved", async () => {
      window.history.replaceState(null, "", "/en/AAB/exodus/2");
      const manager = makeManager("user-1", undefined, window.location.href);
      await flush();
      manager.view.value = "discover";
      manager.editPlaylist(makePlaylist({ items: STEPS }));
      manager.updateEditingPlaylistMetadata({ title: "Not kept" });
      manager.selectEditorStep(1);

      manager.cancelEditingPlaylist();

      expect(path()).toBe("/en/playlist/user-1.playlist-1/my-playlist");
      expect(manager.view.value).toBeNull();
      expect(manager.playlistPage.value?.item.title).toBe("My Playlist");
    });

    it("closes a playlist that was never saved back to where it opened from", async () => {
      window.history.replaceState(null, "", "/en/AAB/exodus/2");
      const manager = makeManager("user-1", undefined, window.location.href);
      await flush();
      await manager.createNewPlaylist();

      manager.cancelEditingPlaylist();

      expect(path()).toBe("/en/AAB/exodus/2");
    });

    it("returns to the playlist's page, with nothing over it, when it was opened from there", async () => {
      getDataMock.mockResolvedValue({
        success: true,
        data: makePlaylist({ items: STEPS }),
      });
      const manager = reloadAt("/en/playlist/user-1.playlist-1/my-playlist");
      await vi.waitFor(() => expect(manager.playlistPage.value).not.toBeNull());
      manager.view.value = "discover";

      manager.editPlaylist(makePlaylist({ items: STEPS }));
      expect(manager.playlistPage.value).toBeNull();
      manager.cancelEditingPlaylist();

      expect(path()).toBe("/en/playlist/user-1.playlist-1/my-playlist");
      expect(manager.view.value).toBeNull();
      expect(manager.playlistPage.value).not.toBeNull();
    });

    it("reopens a saved playlist on the step a reload left it on", async () => {
      getDataMock.mockResolvedValue({
        success: true,
        data: makePlaylist({ items: STEPS }),
      });

      const manager = reloadAt(
        "/en/playlist/user-1.playlist-1/my-playlist/edit/step/2"
      );

      await vi.waitFor(() =>
        expect(manager.editingPlaylist.value?.items).toHaveLength(3)
      );
      expect(getDataMock).toHaveBeenCalledWith("user-1", "playlist-1");
      expect(manager.view.value).toBe("create_playlist");
      expect(manager.editorStepIndex.value).toBe(1);
      expect(manager.playlistPage.value).toBeNull();
      expect(path()).toBe(
        "/en/playlist/user-1.playlist-1/my-playlist/edit/step/2"
      );
    });

    it("reopens a draft that was never saved, empty, on its list", async () => {
      getDataMock.mockResolvedValue({
        success: false,
        errorCode: "data_not_found",
      });

      const manager = reloadAt(
        "/en/playlist/user-1.playlist_new/-/edit/step/2"
      );

      await vi.waitFor(() =>
        expect(manager.editingPlaylist.value?.id).toBe("playlist_new")
      );
      expect(manager.editingPlaylist.value).toMatchObject({
        recordName: "user-1",
        items: [],
      });
      // An unsaved draft isn't a missing playlist.
      expect(manager.playlistPageNotFound.value).toBe(false);
      // Its steps went with it, so the step it was on is gone too.
      expect(manager.editorStepIndex.value).toBe(-1);
      await vi.waitFor(() =>
        expect(path()).toBe("/en/playlist/user-1.playlist_new/-/edit")
      );
    });

    it("goes back through the editor's screens, and forward to the same unsaved draft", async () => {
      const manager = makeManager("user-1");
      await flush();
      manager.editPlaylist(makePlaylist({ items: STEPS }));
      manager.updateEditingPlaylistMetadata({ title: "Not saved yet" });
      manager.selectEditorStep(2);

      window.history.back();
      await vi.waitFor(() => expect(manager.editorStepIndex.value).toBe(-1));
      expect(manager.view.value).toBe("create_playlist");

      window.history.back();
      await vi.waitFor(() => expect(manager.editingPlaylist.value).toBeNull());
      expect(manager.view.value).not.toBe("create_playlist");

      window.history.forward();
      await vi.waitFor(() =>
        expect(manager.editingPlaylist.value?.title).toBe("Not saved yet")
      );
      expect(manager.isEditingPlaylistDirty()).toBe(true);

      window.history.forward();
      await vi.waitFor(() => expect(manager.editorStepIndex.value).toBe(2));
    });

    it("doesn't add a history entry when steps move around the open one", async () => {
      const manager = makeManager("user-1");
      await flush();
      manager.editPlaylist(makePlaylist({ items: STEPS }));
      manager.selectEditorStep(2);
      const push = vi.spyOn(window.history, "pushState");

      manager.removeEditingPlaylistItem(0);
      await flush();
      manager.reorderEditingPlaylistItem(1, 0);
      await flush();

      expect(path()).toBe(
        "/en/playlist/user-1.playlist-1/my-playlist/edit/step/1"
      );
      expect(push).not.toHaveBeenCalled();
      push.mockRestore();
    });
  });

  describe("playlist analytics", () => {
    let mockPosthogCapture: Mock;

    beforeEach(() => {
      mockPosthogCapture = vi.fn();
      (globalThis as any).posthog = { capture: mockPosthogCapture };
    });

    afterEach(() => {
      delete (globalThis as any).posthog;
    });

    it("captures playlist_created when saving a new draft", async () => {
      const manager = makeManager("user-1");
      await flush();
      await manager.createNewPlaylist();
      const draftId = manager.editingPlaylist.value!.id;

      await manager.saveEditingPlaylist();

      expect(mockPosthogCapture).toHaveBeenCalledWith("playlist_created", {
        playlistId: draftId,
        playlistLocator: `user-1.${draftId}`,
        isCreator: true,
        itemCount: 0,
      });
    });

    it("captures playlist_updated when saving an existing playlist", async () => {
      listDataByMarkerMock.mockResolvedValue({
        success: true,
        items: [{ data: makePlaylist({ id: "playlist-1" }) }],
      });
      const manager = makeManager("user-1");
      await flush();

      manager.editingPlaylist.value = makePlaylist({
        id: "playlist-1",
        title: "New",
      });
      await manager.saveEditingPlaylist();

      expect(mockPosthogCapture).toHaveBeenCalledWith("playlist_updated", {
        playlistId: "playlist-1",
        playlistLocator: "user-1.playlist-1",
        isCreator: true,
        itemCount: 0,
      });
    });

    it("captures playlist_played with isCreator true for the user's own playlist", async () => {
      const manager = makeManager("user-1");
      await flush();
      const playlist = makePlaylist({ authorUserId: "user-1" });

      manager.startPlaying(playlist);

      expect(mockPosthogCapture).toHaveBeenCalledWith("playlist_played", {
        playlistId: playlist.id,
        playlistLocator: `${playlist.recordName}.${playlist.id}`,
        isCreator: true,
      });
    });

    it("reports a reading plan day as not the viewer's own when someone else wrote the plan", async () => {
      const manager = makeManager("user-1");
      await flush();

      manager.startPlaying(
        readingPlanDayPlaylist(
          {
            address: "plan-1",
            recordName: "record-1",
            title: "Advent",
            description: null,
            heroImageUrl: null,
            authorUserId: "user-2",
          },
          [{ type: "bible-verse", ref: { bookId: "JHN", chapter: 3 } }]
        ),
        0,
        { history: false }
      );

      expect(mockPosthogCapture).toHaveBeenCalledWith(
        "playlist_played",
        expect.objectContaining({ playlistId: "plan-1", isCreator: false })
      );
    });

    it("captures playlist_played with isCreator false for a playlist shared by someone else", async () => {
      const manager = makeManager("user-1");
      await flush();
      const playlist = makePlaylist({ authorUserId: "user-2" });

      manager.startPlaying(playlist);

      expect(mockPosthogCapture).toHaveBeenCalledWith("playlist_played", {
        playlistId: playlist.id,
        playlistLocator: `${playlist.recordName}.${playlist.id}`,
        isCreator: false,
      });
    });

    it("captures playlist_finished once playback reaches the last item, and not again on revisit", async () => {
      const manager = makeManager("user-1");
      await flush();
      const playlist = makePlaylist({
        authorUserId: "user-2",
        items: [
          { type: "html", html: "a" },
          { type: "html", html: "b" },
        ],
      });

      manager.startPlaying(playlist);
      mockPosthogCapture.mockClear(); // drop the "played" capture from startPlaying

      await manager.playing.value!.next();

      expect(mockPosthogCapture).toHaveBeenCalledWith("playlist_finished", {
        playlistId: playlist.id,
        playlistLocator: `${playlist.recordName}.${playlist.id}`,
        isCreator: false,
      });
      expect(mockPosthogCapture).toHaveBeenCalledTimes(1);

      // Navigating back to the last item again does not re-report it.
      await manager.playing.value!.previous();
      await manager.playing.value!.next();
      expect(mockPosthogCapture).toHaveBeenCalledTimes(1);
    });

    it("does not capture playlist_finished when a single-item playlist starts (start-at-last is not the same as finishing)", async () => {
      const manager = makeManager("user-1");
      await flush();
      const playlist = makePlaylist({ items: [{ type: "html", html: "a" }] });

      manager.startPlaying(playlist);

      // "played" fires for the start; "finished" must not, since nothing was
      // actually played through — the queue just happens to be one item long,
      // so its start and its end are the same index.
      expect(mockPosthogCapture).toHaveBeenCalledWith(
        "playlist_played",
        expect.anything()
      );
      expect(mockPosthogCapture).not.toHaveBeenCalledWith(
        "playlist_finished",
        expect.anything()
      );
    });

    it("does not capture playlist_finished when a deep link opens directly on the last step", async () => {
      const playlist = makePlaylist({
        id: "playlist-1",
        items: [
          { type: "html", html: "a" },
          { type: "html", html: "b" },
          { type: "html", html: "c" },
        ],
      });
      getDataMock.mockResolvedValue({ success: true, data: playlist });

      // The URL opens straight on step 2 (the last item) via a shared link,
      // rather than the user navigating there.
      makeManager(
        "user-1",
        undefined,
        "http://localhost:3000/?playlist=user-1.playlist-1&playlistStep=2"
      );
      await flush();

      expect(mockPosthogCapture).not.toHaveBeenCalledWith(
        "playlist_finished",
        expect.anything()
      );
    });

    it("does not capture playlist_finished when removing trailing items clamps the current index to the new last item", async () => {
      const manager = makeManager("user-1");
      await flush();
      const playlist = makePlaylist({
        items: [
          { type: "html", html: "a" },
          { type: "html", html: "b" },
          { type: "html", html: "c" },
          { type: "html", html: "d" },
        ],
      });

      manager.startPlaying(playlist);
      mockPosthogCapture.mockClear(); // drop the "played" capture from startPlaying
      await manager.playing.value!.next();
      await manager.playing.value!.next();
      expect(manager.playing.value!.currentIndex.value).toBe(2);

      // Deleting the trailing item shrinks the queue so index 2 becomes the
      // new last index, without the user ever advancing into it.
      manager.playing.value!.removeFromQueue(3);
      expect(manager.playing.value!.queue.value).toHaveLength(3);
      expect(manager.playing.value!.currentIndex.value).toBe(2);

      expect(mockPosthogCapture).not.toHaveBeenCalledWith(
        "playlist_finished",
        expect.anything()
      );
    });

    it("captures playlist_finished only for the participant that advances, not for a peer whose index moves via session sync", async () => {
      makeManager("user-1");
      await flush();
      const playlist = makePlaylist({
        authorUserId: "user-2",
        items: [
          { type: "html", html: "a" },
          { type: "html", html: "b" },
        ],
      });
      // Both participants' enablements are mirrored onto the same `data`
      // signal, the same way `SessionsManager` keeps a shared session's
      // participants in sync.
      const sharedData = signal<unknown>({
        playlists: [playlist],
        queue: playlist.items,
        step: 0,
      });
      const definition =
        lastReadingExtensionManager.getReadingExtension("playlist")!;
      const participantA = definition.activate({
        readingState: { requestUrlUpdate: vi.fn() } as any,
        data: sharedData,
        isShared: signal(true),
      }) as unknown as PlaylistReadingExtensionInstance;
      const participantB = definition.activate({
        readingState: { requestUrlUpdate: vi.fn() } as any,
        data: sharedData,
        isShared: signal(true),
      }) as unknown as PlaylistReadingExtensionInstance;
      mockPosthogCapture.mockClear();

      // A advances locally into the last item...
      await participantA.playingState.next();
      // ...which propagates to B purely via the synced `data`...
      expect(participantB.playingState.currentIndex.value).toBe(1);

      // ...but only A actually finished playback; B's move was an inbound sync.
      expect(mockPosthogCapture).toHaveBeenCalledTimes(1);
      expect(mockPosthogCapture).toHaveBeenCalledWith("playlist_finished", {
        playlistId: playlist.id,
        playlistLocator: `${playlist.recordName}.${playlist.id}`,
        isCreator: false,
      });
    });

    it("does not throw and does not report playback events when posthog is unavailable", async () => {
      delete (globalThis as any).posthog;
      const manager = makeManager("user-1");
      await flush();
      const playlist = makePlaylist({
        items: [
          { type: "html", html: "a" },
          { type: "html", html: "b" },
        ],
      });

      expect(() => manager.startPlaying(playlist)).not.toThrow();
      await expect(manager.playing.value!.next()).resolves.toBeUndefined();

      expect(mockPosthogCapture).not.toHaveBeenCalled();
    });
  });
});

describe("createPlayingState", () => {
  const item = (n: number): PlaylistItemData => ({
    type: "html",
    html: `<p>${n}</p>`,
  });

  const makeItems = (count: number): PlaylistItemData[] =>
    Array.from({ length: count }, (_, i) => item(i));

  it("copies items into the queue without mutating the source playlist", () => {
    const items = makeItems(3);
    const playlist = makePlaylist({ items });
    const state = createPlayingState([playlist]);

    expect(state.queue.value).toEqual(items);

    state.addToQueue(item(99));
    state.removeFromQueue(0);

    expect(playlist.items).toEqual(items);
    expect(playlist.items).toHaveLength(3);
  });

  it("flattens items across multiple playlists in order", () => {
    const a = makePlaylist({ id: "a", items: [item(0), item(1)] });
    const b = makePlaylist({ id: "b", items: [item(2)] });
    const state = createPlayingState([a, b]);

    expect(state.queue.value).toEqual([item(0), item(1), item(2)]);
    expect(state.playlists.value).toEqual([a, b]);
  });

  it("defaults currentIndex to 0 and exposes the current item", () => {
    const state = createPlayingState([makePlaylist({ items: makeItems(3) })]);

    expect(state.currentIndex.value).toBe(0);
    expect(state.currentItem.value).toEqual(item(0));
  });

  it("uses currentIndex -1 and a null current item for an empty queue", () => {
    const state = createPlayingState([makePlaylist({ items: [] })]);

    expect(state.currentIndex.value).toBe(-1);
    expect(state.currentItem.value).toBeNull();
    expect(state.hasNext.value).toBe(false);
    expect(state.hasPrevious.value).toBe(false);
  });

  it("clamps next()/previous() at the queue bounds", async () => {
    const state = createPlayingState([makePlaylist({ items: makeItems(3) })]);

    expect(state.hasPrevious.value).toBe(false);
    await state.previous();
    expect(state.currentIndex.value).toBe(0);

    await state.next();
    expect(state.currentIndex.value).toBe(1);
    await state.next();
    expect(state.currentIndex.value).toBe(2);
    expect(state.hasNext.value).toBe(false);
    await state.next();
    expect(state.currentIndex.value).toBe(2);
  });

  it("jumps to an in-range index and ignores out-of-range jumps", async () => {
    const state = createPlayingState([makePlaylist({ items: makeItems(3) })]);

    await state.jumpTo(2);
    expect(state.currentIndex.value).toBe(2);
    await state.jumpTo(5);
    expect(state.currentIndex.value).toBe(2);
    await state.jumpTo(-1);
    expect(state.currentIndex.value).toBe(2);
  });

  it("appends to the queue and activates an empty queue", () => {
    const state = createPlayingState([makePlaylist({ items: [] })]);

    state.addToQueue(item(0));
    expect(state.queue.value).toEqual([item(0)]);
    expect(state.currentIndex.value).toBe(0);
  });

  it("shifts currentIndex when removing an earlier item", async () => {
    const state = createPlayingState([makePlaylist({ items: makeItems(4) })]);
    await state.jumpTo(2);

    state.removeFromQueue(0);

    expect(state.queue.value).toEqual([item(1), item(2), item(3)]);
    expect(state.currentIndex.value).toBe(1);
    expect(state.currentItem.value).toEqual(item(2));
  });

  it("clamps currentIndex when removing the last (current) item", async () => {
    const state = createPlayingState([makePlaylist({ items: makeItems(3) })]);
    await state.jumpTo(2);

    state.removeFromQueue(2);

    expect(state.currentIndex.value).toBe(1);
    expect(state.currentItem.value).toEqual(item(1));
  });

  it("resets currentIndex to -1 when the queue becomes empty", () => {
    const state = createPlayingState([makePlaylist({ items: [item(0)] })]);

    state.removeFromQueue(0);

    expect(state.queue.value).toEqual([]);
    expect(state.currentIndex.value).toBe(-1);
    expect(state.currentItem.value).toBeNull();
  });

  it("keeps the current item selected when reordering", async () => {
    const state = createPlayingState([makePlaylist({ items: makeItems(4) })]);
    await state.jumpTo(1); // currently on item(1)

    // Move item(1) to the end; currentIndex should follow it.
    state.reorderQueue(1, 3);
    expect(state.queue.value).toEqual([item(0), item(2), item(3), item(1)]);
    expect(state.currentIndex.value).toBe(3);
    expect(state.currentItem.value).toEqual(item(1));
  });

  it("shifts currentIndex when a reorder moves items across it", async () => {
    const state = createPlayingState([makePlaylist({ items: makeItems(4) })]);
    await state.jumpTo(2); // currently on item(2)

    // Move a leading item to after the current one; current shifts left.
    state.reorderQueue(0, 3);
    expect(state.queue.value).toEqual([item(1), item(2), item(3), item(0)]);
    expect(state.currentIndex.value).toBe(1);
    expect(state.currentItem.value).toEqual(item(2));
  });

  it("ignores out-of-range or no-op reorders", () => {
    const state = createPlayingState([makePlaylist({ items: makeItems(3) })]);
    const before = state.queue.value;

    state.reorderQueue(0, 0);
    state.reorderQueue(5, 0);
    state.reorderQueue(0, 5);

    expect(state.queue.value).toBe(before);
  });

  it("reset() returns to the first item", async () => {
    const state = createPlayingState([makePlaylist({ items: makeItems(3) })]);
    await state.jumpTo(2);

    await state.reset();

    expect(state.currentIndex.value).toBe(0);
  });

  it("setState replaces playlists/queue and clamps the step into range", async () => {
    const a = makePlaylist({ id: "a", items: makeItems(3) });
    const state = createPlayingState([a]);
    const b = makePlaylist({ id: "b", items: makeItems(2) });

    await state.setState({ playlists: [b], queue: b.items, step: 5 });

    expect(state.playlists.value).toEqual([b]);
    expect(state.queue.value).toEqual(b.items);
    // step is clamped to the last index of the new queue
    expect(state.currentIndex.value).toBe(1);
  });

  it("setState uses currentIndex -1 for an empty queue", async () => {
    const state = createPlayingState([makePlaylist({ items: makeItems(3) })]);

    await state.setState({ playlists: [], queue: [], step: 0 });

    expect(state.queue.value).toEqual([]);
    expect(state.currentIndex.value).toBe(-1);
  });

  describe("tab navigation", () => {
    const verse = (
      bookId: string,
      chapter: number,
      v: number,
      translationId?: string
    ): PlaylistItemData => ({
      type: "bible-verse",
      ref: { bookId, chapter, verse: v },
      translationId,
    });

    it("stores the provided tab", () => {
      const nav = vi.fn().mockResolvedValue(undefined);
      const tab = makeTab("tab-1", nav);
      const state = createPlayingState(
        [makePlaylist({ items: makeItems(2) })],
        tab
      );
      expect(state.tab).toBe(tab);
    });

    it("does not navigate on creation (navigation is explicit, not effect-driven)", () => {
      const nav = vi.fn().mockResolvedValue(undefined);
      const tab = makeTab("tab-1", nav);
      createPlayingState(
        [makePlaylist({ items: [verse("JHN", 3, 16, "WEB")] })],
        tab
      );

      // The old effect navigated to the first verse on creation; navigation is
      // now driven only by explicit next/previous/jumpTo/reset/setState calls.
      expect(nav).not.toHaveBeenCalled();
    });

    it("navigates to the current verse when jumping to it", async () => {
      const nav = vi.fn().mockResolvedValue(undefined);
      const tab = makeTab("tab-1", nav);
      const state = createPlayingState(
        [
          makePlaylist({
            items: [verse("GEN", 1, 1), verse("JHN", 3, 16, "WEB")],
          }),
        ],
        tab
      );

      await state.jumpTo(1);

      expect(nav).toHaveBeenCalledTimes(1);
      expect(nav).toHaveBeenCalledWith("WEB", "JHN", 3, { scrollToVerse: 16 });
    });

    it("navigates when setState moves to a different step", async () => {
      const nav = vi.fn().mockResolvedValue(undefined);
      const tab = makeTab("tab-1", nav, "WEB");
      const playlist = makePlaylist({
        items: [verse("GEN", 1, 1), verse("JHN", 3, 16, "WEB")],
      });
      const state = createPlayingState([playlist], tab);

      // This is how playback performs its initial navigation in production: the
      // reading extension hydrates the live state via setState.
      await state.setState({
        playlists: [playlist],
        queue: playlist.items,
        step: 1,
      });

      expect(nav).toHaveBeenCalledWith("WEB", "JHN", 3, { scrollToVerse: 16 });
    });

    it("falls back to the tab's current translation when the item has none", async () => {
      const nav = vi.fn().mockResolvedValue(undefined);
      const tab = makeTab("tab-1", nav, "BSB");
      const state = createPlayingState(
        [makePlaylist({ items: [verse("GEN", 1, 1)] })],
        tab
      );

      await state.jumpTo(0);

      expect(nav).toHaveBeenCalledWith("BSB", "GEN", 1, { scrollToVerse: 1 });
    });

    it("re-navigates when advancing to another verse", async () => {
      const nav = vi.fn().mockResolvedValue(undefined);
      const tab = makeTab("tab-1", nav, "BSB");
      const state = createPlayingState(
        [makePlaylist({ items: [verse("GEN", 1, 1), verse("EXO", 2, 3)] })],
        tab
      );

      await state.next();

      expect(nav).toHaveBeenCalledTimes(1);
      expect(nav).toHaveBeenCalledWith("BSB", "EXO", 2, { scrollToVerse: 3 });
    });

    it("next() resolves only after chapter navigation completes", async () => {
      let resolveNav: (() => void) | undefined;
      const nav = vi
        .fn()
        .mockReturnValue(new Promise<void>((r) => (resolveNav = r)));
      const tab = makeTab("tab-1", nav, "BSB");
      const state = createPlayingState(
        [makePlaylist({ items: [verse("GEN", 1, 1), verse("EXO", 2, 3)] })],
        tab
      );

      let settled = false;
      const done = state.next().then(() => {
        settled = true;
      });

      // Let any synchronous microtasks flush; the promise must still be pending
      // because chapter navigation hasn't resolved.
      await Promise.resolve();
      expect(nav).toHaveBeenCalledWith("BSB", "EXO", 2, { scrollToVerse: 3 });
      expect(settled).toBe(false);

      resolveNav!();
      await done;
      expect(settled).toBe(true);
    });

    it("does not navigate for non-verse items", async () => {
      const nav = vi.fn().mockResolvedValue(undefined);
      const tab = makeTab("tab-1", nav, "BSB");
      const state = createPlayingState(
        [
          makePlaylist({
            items: [verse("GEN", 1, 1), { type: "html", html: "<p>x</p>" }],
          }),
        ],
        tab
      );

      await state.next(); // now on the html item

      expect(nav).not.toHaveBeenCalled();
    });

    it("does nothing when no tab is provided", async () => {
      const state = createPlayingState([
        makePlaylist({ items: [verse("GEN", 1, 1), verse("EXO", 2, 3)] }),
      ]);
      // No tab, no throw; navigation simply doesn't happen.
      await expect(state.next()).resolves.toBeUndefined();
      expect(state.tab).toBeNull();
    });

    it("highlights the full verse range, including the end verse", async () => {
      const nav = vi.fn().mockResolvedValue(undefined);
      const tab = makeTab("tab-1", nav, "BSB");
      const decorateVerses = tab.readingState.decorateVerses as unknown as Mock;
      const state = createPlayingState(
        [
          makePlaylist({
            items: [
              {
                type: "bible-verse",
                ref: { bookId: "EXO", chapter: 5, verse: 2, endVerse: 5 },
              },
            ],
          }),
        ],
        tab
      );

      await state.jumpTo(0);

      expect(nav).toHaveBeenCalledWith("BSB", "EXO", 5, { scrollToVerse: 2 });
      expect(decorateVerses).toHaveBeenCalledWith(
        "EXO",
        5,
        [2, 3, 4, 5],
        expect.any(Object)
      );
    });

    describe("highlight of a passage with a note", () => {
      /**
       * Swaps the tab's decoration stubs for a live set that, like the real
       * reading state, drops a decoration once its `removeAfterMs` elapses.
       */
      function trackHighlights(tab: NonNullable<TabArg>) {
        const live = new Set<string>();
        let next = 0;
        tab.readingState.decorateVerses = vi.fn(
          (
            _book: string,
            _chapter: number,
            _verses: number[],
            decoration: { removeAfterMs?: number }
          ) => {
            const id = `decoration-${next++}`;
            live.add(id);
            if (decoration.removeAfterMs) {
              setTimeout(() => live.delete(id), decoration.removeAfterMs);
            }
            return id;
          }
        ) as never;
        tab.readingState.removeDecoration = vi.fn((id: string) =>
          live.delete(id)
        ) as never;
        return live;
      }

      const noted: PlaylistItemData = {
        type: "bible-verse",
        ref: { bookId: "JHN", chapter: 3, verse: 16 },
        note: "<p>Love</p>",
      };

      beforeEach(() => {
        vi.useFakeTimers();
      });

      afterEach(() => {
        vi.useRealTimers();
      });

      it("stays while the note is open, and fades 1.5s after it closes", async () => {
        const tab = makeTab("tab-1", vi.fn().mockResolvedValue(undefined));
        const live = trackHighlights(tab);
        const state = createPlayingState(
          [makePlaylist({ items: [noted] })],
          tab
        );

        await state.jumpTo(0);
        vi.advanceTimersByTime(60_000);
        expect(live.size).toBe(1);

        state.setNoteExpanded(false);
        vi.advanceTimersByTime(NOTE_CLOSED_HIGHLIGHT_MS - 1);
        expect(live.size).toBe(1);
        vi.advanceTimersByTime(1);
        expect(live.size).toBe(0);
      });

      it("comes back when the note is opened again", async () => {
        const tab = makeTab("tab-1", vi.fn().mockResolvedValue(undefined));
        const live = trackHighlights(tab);
        const state = createPlayingState(
          [makePlaylist({ items: [noted] })],
          tab
        );
        await state.jumpTo(0);

        state.setNoteExpanded(false);
        vi.advanceTimersByTime(NOTE_CLOSED_HIGHLIGHT_MS);
        expect(live.size).toBe(0);

        state.setNoteExpanded(true);
        vi.advanceTimersByTime(60_000);
        expect(live.size).toBe(1);
      });

      it("reopens the note, and keeps the highlight, on the next noted step", async () => {
        const tab = makeTab("tab-1", vi.fn().mockResolvedValue(undefined));
        const live = trackHighlights(tab);
        const state = createPlayingState(
          [makePlaylist({ items: [noted, { ...noted, note: "<p>More</p>" }] })],
          tab
        );
        await state.jumpTo(0);
        state.setNoteExpanded(false);

        await state.next();

        expect(state.noteExpanded.value).toBe(true);
        vi.advanceTimersByTime(60_000);
        expect(live.size).toBe(1);
      });

      it("stays closed when a queue edit only shifts the step's position", async () => {
        const tab = makeTab("tab-1", vi.fn().mockResolvedValue(undefined));
        const live = trackHighlights(tab);
        const text: PlaylistItemData = { type: "html", html: "<p>Hi</p>" };
        const state = createPlayingState(
          [makePlaylist({ items: [text, noted, text] })],
          tab
        );
        await state.jumpTo(1);
        state.setNoteExpanded(false);
        vi.advanceTimersByTime(NOTE_CLOSED_HIGHLIGHT_MS);

        state.reorderQueue(0, 2);

        expect(state.currentIndex.value).toBe(0);
        expect(state.noteExpanded.value).toBe(false);
        expect(live.size).toBe(0);
      });

      it("opens for a different item that takes the closed step's place", async () => {
        const tab = makeTab("tab-1", vi.fn().mockResolvedValue(undefined));
        const state = createPlayingState(
          [makePlaylist({ items: [noted, { ...noted, note: "<p>More</p>" }] })],
          tab
        );
        await state.jumpTo(0);
        state.setNoteExpanded(false);

        state.removeFromQueue(0);

        expect(state.currentIndex.value).toBe(0);
        expect(state.noteExpanded.value).toBe(true);
      });

      it("is cleared when playback moves on to a step that isn't scripture", async () => {
        const tab = makeTab("tab-1", vi.fn().mockResolvedValue(undefined));
        const live = trackHighlights(tab);
        const state = createPlayingState(
          [
            makePlaylist({
              items: [noted, { type: "html", html: "<p>Hi</p>" }],
            }),
          ],
          tab
        );
        await state.jumpTo(0);

        await state.next();

        expect(live.size).toBe(0);
      });

      /**
       * A navigation stub whose chapter loads finish only when the test says,
       * in any order.
       */
      function slowChapters() {
        const loads: (() => void)[] = [];
        const nav = vi.fn(
          () => new Promise<void>((resolve) => loads.push(resolve))
        );
        return { nav, loads };
      }

      /** The books of the highlights still showing. */
      function liveBooks(tab: NonNullable<TabArg>, live: Set<string>) {
        const calls = (tab.readingState.decorateVerses as unknown as Mock).mock
          .calls;
        return [...live].map(
          (id) => calls[Number(id.replace("decoration-", ""))]![0]
        );
      }

      it("isn't put back on a step that was left while its chapter loaded", async () => {
        const { nav, loads } = slowChapters();
        const tab = makeTab("tab-1", nav);
        const live = trackHighlights(tab);
        const state = createPlayingState(
          [
            makePlaylist({
              items: [noted, { type: "html", html: "<p>Next</p>" }],
            }),
          ],
          tab
        );

        const first = state.jumpTo(0);
        await state.next();
        loads[0]!();
        await first;

        vi.advanceTimersByTime(60_000);
        expect(live.size).toBe(0);
      });

      it("shows only the latest of two note links followed in quick succession", async () => {
        const { nav, loads } = slowChapters();
        const tab = makeTab("tab-1", nav);
        const live = trackHighlights(tab);
        const state = createPlayingState(
          [makePlaylist({ items: [noted] })],
          tab
        );
        const step = state.jumpTo(0);
        loads[0]!();
        await step;

        const romans = state.visitReference({
          book: "ROM",
          chapter: 5,
          verse: 8,
        });
        const genesis = state.visitReference({
          book: "GEN",
          chapter: 1,
          verse: 1,
        });
        loads[2]!();
        await genesis;
        loads[1]!();
        await romans;

        expect(liveBooks(tab, live)).toEqual(["GEN"]);
      });

      it("leaves a passage without a note to fade on its usual timer", async () => {
        const tab = makeTab("tab-1", vi.fn().mockResolvedValue(undefined));
        const live = trackHighlights(tab);
        const state = createPlayingState(
          [makePlaylist({ items: [{ ...noted, note: undefined }] })],
          tab
        );

        await state.jumpTo(0);
        vi.advanceTimersByTime(3000);

        expect(live.size).toBe(0);
      });
    });

    it("highlights a grouped range the same way as an authored range item", async () => {
      const nav = vi.fn().mockResolvedValue(undefined);
      const tab = makeTab("tab-1", nav, "BSB");
      const decorateVerses = tab.readingState.decorateVerses as unknown as Mock;
      const [rangeItem] = groupVersesIntoPlaylistItems([
        { bookId: "EXO", chapter: 26, verse: 1 },
        { bookId: "EXO", chapter: 26, verse: 2 },
        { bookId: "EXO", chapter: 26, verse: 3 },
        { bookId: "EXO", chapter: 26, verse: 11 },
        { bookId: "EXO", chapter: 26, verse: 4 },
        { bookId: "EXO", chapter: 26, verse: 5 },
        { bookId: "EXO", chapter: 26, verse: 6 },
        { bookId: "EXO", chapter: 26, verse: 7 },
        { bookId: "EXO", chapter: 26, verse: 8 },
        { bookId: "EXO", chapter: 26, verse: 9 },
        { bookId: "EXO", chapter: 26, verse: 10 },
      ]);
      const state = createPlayingState(
        [makePlaylist({ items: rangeItem ? [rangeItem] : [] })],
        tab
      );

      await state.jumpTo(0);

      expect(nav).toHaveBeenCalledWith("BSB", "EXO", 26, { scrollToVerse: 1 });
      expect(decorateVerses).toHaveBeenCalledWith(
        "EXO",
        26,
        [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
        expect.any(Object)
      );
    });

    it("loads a whole-chapter item without highlighting verses", async () => {
      const nav = vi.fn().mockResolvedValue(undefined);
      const tab = makeTab("tab-1", nav, "BSB");
      const decorateVerses = tab.readingState.decorateVerses as unknown as Mock;
      const state = createPlayingState(
        [
          makePlaylist({
            items: [
              { type: "bible-verse", ref: { bookId: "JHN", chapter: 3 } },
            ],
          }),
        ],
        tab
      );

      await state.jumpTo(0);

      expect(nav).toHaveBeenCalledWith("BSB", "JHN", 3, undefined);
      expect(decorateVerses).not.toHaveBeenCalled();
    });

    it("loads the first chapter of a chapter range without highlighting verses", async () => {
      const nav = vi.fn().mockResolvedValue(undefined);
      const tab = makeTab("tab-1", nav, "BSB");
      const decorateVerses = tab.readingState.decorateVerses as unknown as Mock;
      const state = createPlayingState(
        [
          makePlaylist({
            items: [
              {
                type: "bible-verse",
                ref: { bookId: "JHN", chapter: 1, endChapter: 3 },
              },
            ],
          }),
        ],
        tab
      );

      await state.jumpTo(0);

      expect(nav).toHaveBeenCalledWith("BSB", "JHN", 1, undefined);
      expect(decorateVerses).not.toHaveBeenCalled();
    });

    it("dispose removes the active verse decoration", async () => {
      const nav = vi.fn().mockResolvedValue(undefined);
      const tab = makeTab("tab-1", nav, "BSB");
      const decorateVerses = tab.readingState.decorateVerses as unknown as Mock;
      decorateVerses.mockReturnValue("dec-1");
      const state = createPlayingState(
        [makePlaylist({ items: [verse("GEN", 1, 1)] })],
        tab
      );

      await state.jumpTo(0); // navigate to the verse, creating a decoration
      expect(decorateVerses).toHaveBeenCalled();

      state.dispose();

      expect(tab.readingState.removeDecoration).toHaveBeenCalledWith("dec-1");
    });
  });

  describe("cross-chapter expansion", () => {
    it("expands a verse-anchored cross-chapter range into one item per chapter", () => {
      const state = createPlayingState([
        makePlaylist({
          items: [
            {
              type: "bible-verse",
              ref: {
                bookId: "GEN",
                chapter: 1,
                verse: 2,
                endChapter: 3,
                endVerse: 4,
              },
            },
          ],
        }),
      ]);

      expect(state.queue.value).toEqual([
        {
          type: "bible-verse",
          translationId: undefined,
          ref: { bookId: "GEN", chapter: 1, verse: 2, toEndOfChapter: true },
        },
        {
          type: "bible-verse",
          translationId: undefined,
          ref: { bookId: "GEN", chapter: 2 },
        },
        {
          type: "bible-verse",
          translationId: undefined,
          ref: { bookId: "GEN", chapter: 3, verse: 1, endVerse: 4 },
        },
      ]);
    });

    it("expands a pure chapter range (no verse anchor) into whole-chapter items", () => {
      const state = createPlayingState([
        makePlaylist({
          items: [
            {
              type: "bible-verse",
              ref: { bookId: "JHN", chapter: 1, endChapter: 3 },
            },
          ],
        }),
      ]);

      expect(state.queue.value).toEqual([
        {
          type: "bible-verse",
          translationId: undefined,
          ref: { bookId: "JHN", chapter: 1 },
        },
        {
          type: "bible-verse",
          translationId: undefined,
          ref: { bookId: "JHN", chapter: 2 },
        },
        {
          type: "bible-verse",
          translationId: undefined,
          ref: { bookId: "JHN", chapter: 3 },
        },
      ]);
    });

    it("keeps a scripture note and its title on the passage's first chapter only", () => {
      const state = createPlayingState([
        makePlaylist({
          items: [
            {
              type: "bible-verse",
              ref: { bookId: "JHN", chapter: 1, verse: 14, endChapter: 3 },
              note: "<p>The Word became flesh</p>",
              noteTitle: "Incarnation",
            },
          ],
        }),
      ]);

      expect(
        state.queue.value.map((item) =>
          item.type === "bible-verse" ? [item.note, item.noteTitle] : null
        )
      ).toEqual([
        ["<p>The Word became flesh</p>", "Incarnation"],
        [undefined, undefined],
        [undefined, undefined],
      ]);
    });

    it("keeps a scripture step's video on the passage's first chapter only", () => {
      const video = { url: "https://www.youtube.com/watch?v=abc123" };
      const state = createPlayingState([
        makePlaylist({
          items: [
            {
              type: "bible-verse",
              ref: { bookId: "JHN", chapter: 1, verse: 14, endChapter: 3 },
              video,
            },
          ],
        }),
      ]);

      expect(
        state.queue.value.map((item) =>
          item.type === "bible-verse" ? item.video : null
        )
      ).toEqual([video, undefined, undefined]);
    });

    it("does not expand when endChapter equals chapter", () => {
      const item: PlaylistItemData = {
        type: "bible-verse",
        ref: {
          bookId: "GEN",
          chapter: 1,
          verse: 2,
          endChapter: 1,
          endVerse: 4,
        },
      };
      const state = createPlayingState([makePlaylist({ items: [item] })]);

      expect(state.queue.value).toEqual([item]);
    });

    it("does not expand non-bible-verse items", () => {
      const item: PlaylistItemData = { type: "html", html: "<p>hi</p>" };
      const state = createPlayingState([makePlaylist({ items: [item] })]);

      expect(state.queue.value).toEqual([item]);
    });

    it("does not expand when endChapter exceeds the maximum possible chapter number", () => {
      const item: PlaylistItemData = {
        type: "bible-verse",
        ref: { bookId: "GEN", chapter: 1, endChapter: 999 },
      };
      const state = createPlayingState([makePlaylist({ items: [item] })]);

      expect(state.queue.value).toEqual([item]);
    });

    it("addToQueue also expands a cross-chapter item", () => {
      const state = createPlayingState([makePlaylist({ items: [] })]);

      state.addToQueue({
        type: "bible-verse",
        ref: { bookId: "GEN", chapter: 1, endChapter: 2 },
      });

      expect(state.queue.value).toEqual([
        {
          type: "bible-verse",
          translationId: undefined,
          ref: { bookId: "GEN", chapter: 1 },
        },
        {
          type: "bible-verse",
          translationId: undefined,
          ref: { bookId: "GEN", chapter: 2 },
        },
      ]);
    });

    it("resolves the toEndOfChapter highlight from the loaded chapter data", async () => {
      const nav = vi.fn().mockResolvedValue(undefined);
      const tab = makeTab("tab-1", nav, "BSB");
      const decorateVerses = tab.readingState.decorateVerses as unknown as Mock;
      tab.readingState.chapterData.value = {
        book: { id: "GEN" },
        chapter: { number: 1, numberOfVerses: 31 },
        numberOfVerses: 31,
      } as any;
      const state = createPlayingState(
        [
          makePlaylist({
            items: [
              {
                type: "bible-verse",
                ref: { bookId: "GEN", chapter: 1, verse: 29, endChapter: 2 },
              },
            ],
          }),
        ],
        tab
      );

      await state.jumpTo(0); // the first fragment: GEN 1:29, toEndOfChapter

      expect(decorateVerses).toHaveBeenCalledWith(
        "GEN",
        1,
        [29, 30, 31],
        expect.any(Object)
      );
    });

    it("falls back to a single-verse highlight when chapter data hasn't loaded yet", async () => {
      const nav = vi.fn().mockResolvedValue(undefined);
      const tab = makeTab("tab-1", nav, "BSB");
      const decorateVerses = tab.readingState.decorateVerses as unknown as Mock;
      // chapterData defaults to null in the fixture: simulates navigation
      // not having resolved chapter data yet.
      const state = createPlayingState(
        [
          makePlaylist({
            items: [
              {
                type: "bible-verse",
                ref: { bookId: "GEN", chapter: 1, verse: 29, endChapter: 2 },
              },
            ],
          }),
        ],
        tab
      );

      await state.jumpTo(0);

      expect(decorateVerses).toHaveBeenCalledWith(
        "GEN",
        1,
        [29],
        expect.any(Object)
      );
    });

    it("falls back to a single-verse highlight when chapter data belongs to a different chapter (stale fetch)", async () => {
      const nav = vi.fn().mockResolvedValue(undefined);
      const tab = makeTab("tab-1", nav, "BSB");
      const decorateVerses = tab.readingState.decorateVerses as unknown as Mock;
      // Simulates a failed fetch: `chapterData` still holds a previous,
      // unrelated chapter rather than being cleared.
      tab.readingState.chapterData.value = {
        book: { id: "GEN" },
        chapter: { number: 9, numberOfVerses: 29 },
        numberOfVerses: 29,
      } as any;
      const state = createPlayingState(
        [
          makePlaylist({
            items: [
              {
                type: "bible-verse",
                ref: { bookId: "GEN", chapter: 1, verse: 29, endChapter: 2 },
              },
            ],
          }),
        ],
        tab
      );

      await state.jumpTo(0);

      expect(decorateVerses).toHaveBeenCalledWith(
        "GEN",
        1,
        [29],
        expect.any(Object)
      );
    });
  });
});

describe("a compare step's passages", () => {
  const scripture: Extract<PlaylistItemData, { type: "bible-verse" }> = {
    type: "bible-verse",
    ref: { bookId: "GEN", chapter: 15, verse: 6 },
    translationId: "KJV",
    note: "<p>Notice.</p>",
    noteTitle: "Faith",
    minutes: 4,
    pauseForGroup: true,
  };
  const ROM = { bookId: "ROM", chapter: 4, verse: 3 };
  const JAS = { bookId: "JAS", chapter: 2, verse: 23 };
  const GAL = { bookId: "GAL", chapter: 3, verse: 6 };

  it("are just the passage for a step that isn't a compare", () => {
    expect(comparePassages(scripture)).toEqual([scripture.ref]);
  });

  it("are the first, the second, then any more, in order", () => {
    expect(
      comparePassages({ ...scripture, compare: { ref: ROM, more: [JAS, GAL] } })
    ).toEqual([scripture.ref, ROM, JAS, GAL]);
  });

  it("can be set to more than two, keeping the step's note, translation and settings", () => {
    const item = withComparePassages(
      { ...scripture, compare: { ref: ROM, layout: "stacked" } },
      [ROM, JAS, GAL]
    );

    expect(item).toEqual({
      ...scripture,
      ref: ROM,
      compare: { ref: JAS, layout: "stacked", more: [GAL] },
    });
    expect(PlaylistItem.safeParse(item).success).toBe(true);
  });

  it("leaves no empty list of more behind when set back to two", () => {
    const item = withComparePassages(
      { ...scripture, compare: { ref: ROM, more: [JAS] } },
      [scripture.ref, JAS]
    );

    expect(item.compare).toEqual({ ref: JAS });
  });

  it("make a plain scripture step a compare, padding a single passage to two", () => {
    expect(withComparePassages(scripture, [JAS]).compare).toEqual({ ref: JAS });
    expect(withComparePassages(scripture, [JAS])).toMatchObject({ ref: JAS });
    expect(withComparePassages(scripture, []).compare).toEqual({
      ref: scripture.ref,
    });
  });

  it("leaves the step it was given as it was", () => {
    const original = { ...scripture, compare: { ref: ROM, more: [JAS] } };
    const copy = JSON.parse(JSON.stringify(original));

    withComparePassages(original, [GAL, ROM]);

    expect(original).toEqual(copy);
  });
});

describe("playing a compare step", () => {
  const compareStep = (
    first: VerseRefLike,
    second: VerseRefLike,
    translationId?: string,
    more?: VerseRefLike[]
  ): PlaylistItemData => ({
    type: "bible-verse",
    ref: first,
    compare: { ref: second, ...(more ? { more } : {}) },
    ...(translationId ? { translationId } : {}),
  });
  type VerseRefLike = { bookId: string; chapter: number; verse?: number };

  /** Keeps a reading state's book and chapter where it's sent, as a real one does. */
  function followsNavigation(readingState: {
    bookId: { value: string | null };
    chapterNumber: { value: number };
  }) {
    return vi.fn(
      async (_translation: string, bookId: string, chapter: number) => {
        readingState.bookId.value = bookId;
        readingState.chapterNumber.value = chapter;
      }
    );
  }
  function readingStateAt(options: unknown) {
    const navigate = vi.fn();
    const readingState = { ...makeReadingState(navigate), dispose: vi.fn() };
    navigate.mockImplementation(followsNavigation(readingState));
    const { initialBookId, initialChapterNumber } = options as {
      initialBookId: string;
      initialChapterNumber: number;
    };
    readingState.bookId.value = initialBookId;
    readingState.chapterNumber.value = initialChapterNumber;
    return { readingState, navigate };
  }

  function play(items: PlaylistItemData[]) {
    const tabNavigate = vi.fn();
    const tab = makeTab("tab-1", tabNavigate);
    tabNavigate.mockImplementation(followsNavigation(tab.readingState));
    const secondNavigate = vi.fn();
    const second = {
      ...makeReadingState(secondNavigate),
      dispose: vi.fn(),
    };
    secondNavigate.mockImplementation(followsNavigation(second));
    // The first one made is `second`; any after it are new each time.
    const made: (typeof second)[] = [];
    const createCompareReadingState = vi.fn((options: unknown) => {
      let readingState = second;
      if (made.length === 0) {
        const { initialBookId, initialChapterNumber } = options as {
          initialBookId: string;
          initialChapterNumber: number;
        };
        second.bookId.value = initialBookId;
        second.chapterNumber.value = initialChapterNumber;
      } else {
        readingState = readingStateAt(options).readingState;
      }
      made.push(readingState);
      return { readingState, dispose: readingState.dispose };
    });
    const playing = createPlayingState(
      [makePlaylist({ items })],
      tab as any,
      undefined,
      createCompareReadingState as any
    );
    return {
      playing,
      tab,
      tabNavigate,
      second,
      secondNavigate,
      createCompareReadingState,
      made,
    };
  }

  it("opens the first passage in the tab and the second beside it, in the step's translation", async () => {
    const { playing, tabNavigate, second, createCompareReadingState } = play([
      compareStep(
        { bookId: "JHN", chapter: 1, verse: 1 },
        { bookId: "GEN", chapter: 1, verse: 1 },
        "KJV"
      ),
    ]);

    await playing.jumpTo(0);

    // Not scrolled to: the reader shows just the passage, from its top.
    expect(tabNavigate).toHaveBeenCalledWith("KJV", "JHN", 1);
    expect(createCompareReadingState).toHaveBeenCalledWith({
      initialTranslationId: "KJV",
      initialBookId: "GEN",
      initialChapterNumber: 1,
    });
    expect(playing.compareReadingStates.value).toEqual([second]);
  });

  it("opens every passage after the first beside the tab's own, in order", async () => {
    const { playing, tabNavigate, createCompareReadingState, made } = play([
      compareStep(
        { bookId: "JHN", chapter: 1 },
        { bookId: "GEN", chapter: 1 },
        "KJV",
        [
          { bookId: "PSA", chapter: 33 },
          { bookId: "HEB", chapter: 11 },
        ]
      ),
    ]);

    await playing.jumpTo(0);

    expect(tabNavigate).toHaveBeenCalledWith("KJV", "JHN", 1);
    expect(createCompareReadingState.mock.calls.map(([o]) => o)).toEqual([
      {
        initialTranslationId: "KJV",
        initialBookId: "GEN",
        initialChapterNumber: 1,
      },
      {
        initialTranslationId: "KJV",
        initialBookId: "PSA",
        initialChapterNumber: 33,
      },
      {
        initialTranslationId: "KJV",
        initialBookId: "HEB",
        initialChapterNumber: 11,
      },
    ]);
    expect(playing.compareReadingStates.value).toEqual(made);
  });

  it("lets go of the passages a later compare step doesn't need, and makes more for one that needs them", async () => {
    const { playing, made, second, createCompareReadingState } = play([
      compareStep(
        { bookId: "JHN", chapter: 1 },
        { bookId: "GEN", chapter: 1 },
        undefined,
        [{ bookId: "PSA", chapter: 33 }]
      ),
      compareStep({ bookId: "MAT", chapter: 5 }, { bookId: "LUK", chapter: 6 }),
      compareStep(
        { bookId: "ROM", chapter: 3 },
        { bookId: "GAL", chapter: 2 },
        undefined,
        [{ bookId: "JAS", chapter: 2 }]
      ),
    ]);

    await playing.jumpTo(0);
    const third = made[1]!;
    await playing.next();

    expect(third.dispose).toHaveBeenCalled();
    expect(second.dispose).not.toHaveBeenCalled();
    expect(playing.compareReadingStates.value).toEqual([second]);

    await playing.next();

    expect(createCompareReadingState).toHaveBeenCalledTimes(3);
    expect(createCompareReadingState).toHaveBeenLastCalledWith({
      initialTranslationId: "BSB",
      initialBookId: "JAS",
      initialChapterNumber: 2,
    });
    expect(playing.compareReadingStates.value).toEqual([second, made[2]]);
  });

  it("reuses the second passage's reading state for the next compare step", async () => {
    const { playing, secondNavigate, createCompareReadingState } = play([
      compareStep({ bookId: "JHN", chapter: 1 }, { bookId: "GEN", chapter: 1 }),
      compareStep({ bookId: "MAT", chapter: 5 }, { bookId: "LUK", chapter: 6 }),
    ]);

    await playing.jumpTo(0);
    await playing.next();

    expect(createCompareReadingState).toHaveBeenCalledTimes(1);
    expect(secondNavigate).toHaveBeenCalledWith("BSB", "LUK", 6);
  });

  it("opens a passage added to the playing step when a peer's queue brings it", async () => {
    const step = compareStep(
      { bookId: "JHN", chapter: 1 },
      { bookId: "GEN", chapter: 1 }
    );
    const { playing, createCompareReadingState, made } = play([step]);
    await playing.jumpTo(0);

    const grown = compareStep(
      { bookId: "JHN", chapter: 1 },
      { bookId: "GEN", chapter: 1 },
      undefined,
      [{ bookId: "PSA", chapter: 33 }]
    );
    await playing.setState({
      playlists: playing.playlists.value,
      queue: [grown],
      step: 0,
    });

    expect(createCompareReadingState).toHaveBeenLastCalledWith({
      initialTranslationId: "BSB",
      initialBookId: "PSA",
      initialChapterNumber: 33,
    });
    expect(playing.compareReadingStates.value).toEqual(made);
    expect(made).toHaveLength(2);
  });

  it("lets go of a passage taken out of the playing step, and follows one that moved", async () => {
    const { playing, made, secondNavigate } = play([
      compareStep(
        { bookId: "JHN", chapter: 1 },
        { bookId: "GEN", chapter: 1 },
        undefined,
        [{ bookId: "PSA", chapter: 33 }]
      ),
    ]);
    await playing.jumpTo(0);
    const third = made[1]!;

    await playing.setState({
      playlists: playing.playlists.value,
      queue: [
        compareStep(
          { bookId: "JHN", chapter: 1 },
          { bookId: "EXO", chapter: 3 }
        ),
      ],
      step: 0,
    });

    expect(third.dispose).toHaveBeenCalled();
    expect(playing.compareReadingStates.value).toEqual([made[0]]);
    expect(secondNavigate).toHaveBeenLastCalledWith("BSB", "EXO", 3);
  });

  it("leaves the passages alone when the playing step comes back unchanged", async () => {
    const step = compareStep(
      { bookId: "JHN", chapter: 1 },
      { bookId: "GEN", chapter: 1 }
    );
    const { playing, tabNavigate, secondNavigate } = play([step]);
    await playing.jumpTo(0);
    tabNavigate.mockClear();
    secondNavigate.mockClear();

    await playing.setState({
      playlists: playing.playlists.value,
      queue: [step],
      step: 0,
    });

    expect(tabNavigate).not.toHaveBeenCalled();
    expect(secondNavigate).not.toHaveBeenCalled();
  });

  it("highlights neither passage, since only the passages are shown", async () => {
    const { playing, tab, second } = play([
      compareStep(
        { bookId: "JHN", chapter: 1, verse: 1 },
        { bookId: "GEN", chapter: 1, verse: 1 }
      ),
    ]);

    await playing.jumpTo(0);

    expect(tab.readingState.decorateVerses).not.toHaveBeenCalled();
    expect(second.decorateVerses).not.toHaveBeenCalled();
  });

  it("lets go of the second passage's reading state when playback ends", async () => {
    const { playing, second } = play([
      compareStep({ bookId: "JHN", chapter: 1 }, { bookId: "GEN", chapter: 1 }),
    ]);
    await playing.jumpTo(0);

    playing.dispose();

    expect(second.dispose).toHaveBeenCalled();
    expect(playing.compareReadingStates.value).toEqual([]);
  });

  it("keeps a compare step whose first passage spans chapters as one step", () => {
    const item = compareStep(
      {
        bookId: "JHN",
        chapter: 1,
        verse: 1,
        endChapter: 2,
        endVerse: 5,
      } as any,
      { bookId: "GEN", chapter: 1 }
    );

    expect(expandCrossChapterItem(item)).toEqual([item]);
  });
});
