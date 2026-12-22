// @vitest-environment jsdom
import { batch, effect, signal } from "@preact/signals";
import {
  ABANDONED_AUDIO_GRACE_MS,
  COME_BACK_REQUEST_COOLDOWN_MS,
  countSessionPeople,
  GROUP_MOVE_GRACE_MS,
  createSessionsManager,
  getUserAnimalVisual,
  isConnectedUserHost,
  resolveViewingAreaVisibility,
  sharedAudioClockNow,
  type BibleReadingSession,
  type SharedAudioPlayback,
  type SessionOptions,
} from "@packages/seed-bible/seed-bible/managers/SessionsManager";
import {
  createBibleReadingState,
  type VisibleVerseRange,
} from "@packages/seed-bible/seed-bible/managers/BibleReadingManager";
import type { TranslationBookChapter } from "@packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";
import type {
  VerseDecoration,
  VerseDecorationInput,
} from "@packages/seed-bible/seed-bible/managers/BibleReadingManager";
import type { UserProfile } from "@packages/seed-bible/seed-bible/managers/LoginManager";
import { CasualOSManager } from "@packages/seed-bible/seed-bible/managers/OsManager";
import type { Mock } from "vitest";
import type { SharedDocument } from "@casual-simulation/aux-common/documents/SharedDocument";
import {
  createI18nManager,
  type I18nManager,
} from "@packages/seed-bible/seed-bible/i18n";
import { createNavigationManager } from "@packages/seed-bible/seed-bible/managers/NavigationManager";
import { createBibleReadingExtensionManager } from "@packages/seed-bible/seed-bible/managers/BibleReadingExtensionManager";
import {
  createDiscoverManager,
  type DiscoverManager,
} from "@packages/seed-bible/seed-bible/managers/DiscoverManager";
import { createModalManager } from "@packages/seed-bible/seed-bible/managers/ModalManager";

vi.mock("@packages/seed-bible/seed-bible/managers/BibleReadingManager", () => ({
  createBibleReadingState: vi.fn(),
}));

vi.mock("uuid", () => ({
  v4: vi.fn(),
}));

type MockChangesSubscriber = () => void;
type TestRemoteClientEvent = {
  type: "client_connected" | "client_disconnected";
  isSelf: boolean;
  client: {
    connectionId: string;
    userId: string | null;
  };
};
type MockRemoteClientSubscriber = (event: TestRemoteClientEvent) => void;

function createMockRemoteClientsObservable() {
  const subscribers = new Set<MockRemoteClientSubscriber>();

  return {
    subscribe: vi.fn((handler: MockRemoteClientSubscriber) => {
      subscribers.add(handler);
      return {
        unsubscribe: () => subscribers.delete(handler),
      };
    }),
    emit: (event: TestRemoteClientEvent) => {
      for (const subscriber of subscribers) {
        subscriber(event);
      }
    },
  };
}

function createMockStatusUpdatedObservable() {
  const subscribers = new Set<
    (status: { type: string; synced?: boolean }) => void
  >();

  return {
    subscribe: vi.fn(
      (handler: (status: { type: string; synced?: boolean }) => void) => {
        subscribers.add(handler);
        return {
          unsubscribe: () => subscribers.delete(handler),
        };
      }
    ),
    emit: (status: { type: string; synced?: boolean }) => {
      for (const subscriber of subscribers) {
        subscriber(status);
      }
    },
  };
}

function createMockSharedMap(initial: Record<string, unknown> = {}) {
  const store = new Map<string, unknown>(Object.entries(initial));
  const subscribers = new Set<MockChangesSubscriber>();
  let emitOnSet = false;

  const map = {
    get: vi.fn((key: string) => store.get(key)),
    set: vi.fn((key: string, value: unknown) => {
      store.set(key, value);
      if (emitOnSet) {
        for (const subscriber of subscribers) {
          subscriber();
        }
      }
    }),
    delete: vi.fn((key: string) => {
      store.delete(key);
      if (emitOnSet) {
        for (const subscriber of subscribers) {
          subscriber();
        }
      }
    }),
    forEach: vi.fn(
      (callback: (value: unknown, key: string, map: unknown) => void) => {
        for (const [key, value] of store.entries()) {
          callback(value, key, map);
        }
      }
    ),
    changes: {
      subscribe: vi.fn((handler: MockChangesSubscriber) => {
        subscribers.add(handler);
        return {
          unsubscribe: () => subscribers.delete(handler),
        };
      }),
    },
    emitChange: () => {
      for (const subscriber of subscribers) {
        subscriber();
      }
    },
    setEmitOnSet: (enabled: boolean) => {
      emitOnSet = enabled;
    },
  };

  return map;
}

function createMockReadingState() {
  const translationId = signal<string | null>("BSB");
  const bookId = signal<string | null>("GEN");
  const chapterNumber = signal<number>(1);
  const scrollToVerse = signal<number | null>(null);
  const visibleVerseRange = signal<VisibleVerseRange | null>(null);
  const visibleAreas = signal<ReadonlyMap<string, VisibleVerseRange>>(
    new Map()
  );
  const chapterData = signal<any>(null);
  const decorations = signal<VerseDecoration[]>([]);

  const decorateVerses = vi.fn(
    (
      nextBookId: string,
      nextChapterNumber: number,
      verses: number | number[],
      decoration: VerseDecorationInput,
      id: string = `decoration-${Math.random()}`
    ) => {
      const verseNumbers = Array.isArray(verses) ? verses : [verses];
      const nextDecoration: VerseDecoration = {
        id,
        bookId: nextBookId,
        chapterNumber: nextChapterNumber,
        verses: verseNumbers,
        ...decoration,
        translationId: decoration.translationId ?? null,
      };

      decorations.value = [
        ...decorations.value.filter((item) => item.id !== id),
        nextDecoration,
      ];

      return id;
    }
  );

  const removeDecoration = vi.fn((decorationId: string) => {
    decorations.value = decorations.value.filter(
      (decoration) => decoration.id !== decorationId
    );
  });

  const enabledExtensions = signal<any[]>([]);
  const enableExtension = vi.fn((id: string, data?: unknown) => {
    const existing = enabledExtensions.value.find(
      (runtime) => runtime.id === id
    );
    if (existing) {
      existing.data.value = data;
      return;
    }
    enabledExtensions.value = [
      ...enabledExtensions.value,
      { id, data: signal(data) },
    ];
  });
  const disableExtension = vi.fn((id: string) => {
    enabledExtensions.value = enabledExtensions.value.filter(
      (runtime) => runtime.id !== id
    );
  });

  return {
    translationId,
    bookId,
    chapterNumber,
    scrollToVerse,
    visibleVerseRange,
    visibleAreas,
    chapterData,
    decorations,
    translationBooks: signal<any>(null),
    loading: signal<boolean>(false),
    error: signal<string | null>(null),
    decorateVerses,
    removeDecoration,
    enabledExtensions,
    enableExtension,
    disableExtension,
    isExtensionEnabled: (id: string) =>
      enabledExtensions.value.some((runtime) => runtime.id === id),
    selectTranslationAndChapter: vi.fn(
      async (
        nextTranslationId: string,
        nextBookId: string,
        nextChapterNumber: number,
        options?: {
          scrollToVerse?: number;
        }
      ) => {
        // Batched, like the real `applyPosition`: subscribers must never
        // observe a half-written position (e.g. the new translation against
        // the old book), because that combination matches nothing and makes
        // sync logic think the reader navigated somewhere of their own accord.
        batch(() => {
          translationId.value = nextTranslationId;
          bookId.value = nextBookId;
          chapterNumber.value = nextChapterNumber;
          scrollToVerse.value = options?.scrollToVerse ?? null;
          chapterData.value = createMockChapterData(
            nextTranslationId,
            nextBookId,
            nextChapterNumber
          );
        });
      }
    ),
  } as any;
}

function createMockChapterData(
  translationId: string,
  bookId: string,
  chapterNumber: number
): TranslationBookChapter {
  return {
    translation: {
      id: translationId,
      name: `${translationId} Name`,
      textDirection: "ltr",
    },
    book: {
      id: bookId,
      name: `${bookId} Name`,
      abbreviation: bookId,
    },
    chapter: {
      number: chapterNumber,
      id: `${bookId}-${chapterNumber}`,
      reference: `${bookId} ${chapterNumber}`,
      content: [],
      footnotes: [],
    },
    verses: [],
    notes: [],
  } as any;
}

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

function deferred<T>() {
  let resolve: (value: T | PromiseLike<T>) => void = () => undefined;
  let reject: (reason?: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/**
 * Waits out the trailing debounce on publishing the local position to peers
 * (`PUBLISH_DEBOUNCE_MS` in SessionsManager, 150ms).
 *
 * Needed by every assertion about the shared map — including the negative ones.
 * Without it, "was not published" passes for the wrong reason: nothing is
 * published synchronously any more.
 */
async function flushPublishDebounce(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 250));
}

/**
 * Waits out the longer trailing debounce on publishing the visible verse range
 * (`RANGE_PUBLISH_DEBOUNCE_MS` in SessionsManager, 500ms).
 */
async function flushRangePublishDebounce(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 700));
}

/**
 * Yields to the macrotask queue `count` times, letting any pending work run.
 *
 * Used to prove the *absence* of a self-sustaining sync loop: take a
 * measurement, idle for a while, and assert nothing moved. Counting macrotasks
 * rather than microtasks is deliberate — a runaway loop that only ever awaits
 * resolved promises would starve `setTimeout` entirely and hang the suite.
 */
async function idleTicks(count: number): Promise<void> {
  for (let i = 0; i < count; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

describe("SessionsManager", () => {
  let getSharedDocumentMock: Mock;
  let sampleServerTimeMock: Mock;
  let mockMap: ReturnType<typeof createMockSharedMap>;
  let mockOptionsMap: ReturnType<typeof createMockSharedMap>;
  let mockDecorationsMap: ReturnType<typeof createMockSharedMap>;
  let mockRemoteClients: ReturnType<typeof createMockRemoteClientsObservable>;
  let mockStatusUpdated: ReturnType<typeof createMockStatusUpdatedObservable>;
  let mockDocument: {
    getMap: Mock;
    transact: Mock;
    unsubscribe: Mock;
    remoteClients: {
      subscribe: Mock;
    };
    onStatusUpdated: {
      subscribe: Mock;
    };
  };
  let mockDataManager: Record<string, never>;
  let mockLoginManager: {
    getUserProfile: Mock;
    userId: ReturnType<typeof signal<string | null>>;
    profile: ReturnType<typeof signal<UserProfile | null>>;
  };
  let mockUserProfilesMap: ReturnType<typeof createMockSharedMap>;
  let mockReadingPositionsMap: ReturnType<typeof createMockSharedMap>;
  let mockExtensionsMap: ReturnType<typeof createMockSharedMap>;
  let mockAudioMap: ReturnType<typeof createMockSharedMap>;
  let mockAudioListenersMap: ReturnType<typeof createMockSharedMap>;
  let mockQuestionAnswersMap: ReturnType<typeof createMockSharedMap>;
  let mockComeBackRequestsMap: ReturnType<typeof createMockSharedMap>;
  let mockHighlightsManager: {
    getChapterHighlights: Mock;
  };
  let uuidCount = 0;
  let uuid: Mock;
  let i18n: I18nManager;
  let discoverManager: DiscoverManager;

  let os: CasualOSManager;
  let clearBranchDeviceCacheSpy: Mock;

  beforeEach(async () => {
    const { v4: uuidMock } = await vi.importMock("uuid");
    uuid = uuidMock as Mock;
    uuid.mockImplementation(() => `uuid-${uuidCount++}`);
    uuid.mockReturnValueOnce("test-config-bot-id");

    // `os` is real here — only `getSharedDocument` is stubbed — so every other
    // method it exposes has to be safe to call. Stubbed for the whole file
    // rather than per-describe: any test that drives a sync recovery reaches
    // this, and reaching the real one used to build the inst client and open
    // a websocket to auth.seedbible.org. That connection resolving mid-run
    // fails the suite with an unhandled error even when every test passes.
    os = CasualOSManager();

    // Stub the cache purge for every test, not just the presence ones: the
    // real one lazily builds the inst client, which opens a websocket to the
    // live server. Any test that takes a session through a resync (sync false
    // then true) reaches it, and the connection outlives the test — landing as
    // an unhandled error in whichever test is running when it completes.
    clearBranchDeviceCacheSpy = vi
      .spyOn(os, "clearBranchDeviceCache")
      .mockImplementation(() => undefined) as unknown as Mock;
    mockMap = createMockSharedMap();
    mockOptionsMap = createMockSharedMap();
    mockDecorationsMap = createMockSharedMap();
    mockUserProfilesMap = createMockSharedMap();
    mockReadingPositionsMap = createMockSharedMap();
    mockExtensionsMap = createMockSharedMap();
    mockAudioMap = createMockSharedMap();
    mockAudioListenersMap = createMockSharedMap();
    mockQuestionAnswersMap = createMockSharedMap();
    mockComeBackRequestsMap = createMockSharedMap();
    mockRemoteClients = createMockRemoteClientsObservable();
    mockStatusUpdated = createMockStatusUpdatedObservable();
    mockDocument = {
      getMap: vi.fn((name: string) => {
        if (name === "options") {
          return mockOptionsMap;
        }

        if (name === "decorations") {
          return mockDecorationsMap;
        }

        if (name === "user_profiles") {
          return mockUserProfilesMap;
        }

        if (name === "reading_positions") {
          return mockReadingPositionsMap;
        }

        if (name === "reading_extensions") {
          return mockExtensionsMap;
        }

        if (name === "audio_playback") {
          return mockAudioMap;
        }

        if (name === "audio_listeners") {
          return mockAudioListenersMap;
        }

        if (name === "question_answers") {
          return mockQuestionAnswersMap;
        }

        if (name === "come_back_requests") {
          return mockComeBackRequestsMap;
        }

        return mockMap;
      }),
      transact: vi.fn((callback: () => void) => callback()),
      unsubscribe: vi.fn(),
      remoteClients: {
        subscribe: mockRemoteClients.subscribe,
      },
      onStatusUpdated: {
        subscribe: mockStatusUpdated.subscribe,
      },
    };

    getSharedDocumentMock = vi
      .spyOn(os, "getSharedDocument")
      .mockResolvedValue(mockDocument as unknown as SharedDocument);
    // The real implementation lazily builds an inst client, which opens a
    // real websocket connection — stub it everywhere so a sync-status test
    // that flips false→true (which triggers a presence rebuild) can't
    // trigger a real network connection whose async events fire after the
    // test has finished and crash an unrelated, later test.
    vi.spyOn(os, "clearBranchDeviceCache").mockImplementation(() => undefined);
    // Same reason: the server clock samples over that websocket. Unanswered,
    // the clock stays unsynced unless a test answers it.
    sampleServerTimeMock = vi
      .spyOn(os, "sampleServerTime")
      .mockImplementation(() => new Promise(() => undefined));
    mockDataManager = {};
    mockLoginManager = {
      getUserProfile: vi.fn(async (userId: string) => ({
        name: `Profile ${userId}`,
      })),
      userId: signal<string | null>(null),
      profile: signal<UserProfile | null>(null),
    };
    mockHighlightsManager = {
      getChapterHighlights: vi.fn().mockReturnValue(signal({ highlights: [] })),
    };
    i18n = createI18nManager(createNavigationManager(), ["en"]);
    discoverManager = createDiscoverManager({ modals: createModalManager() });

    (createBibleReadingState as Mock).mockImplementation(() =>
      createMockReadingState()
    );
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("createSession() creates a session with a UUID and loads session_data in a public inst", async () => {
    uuid.mockReturnValueOnce("123");
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.createSession();

    // expect(spy).toHaveBeenCalled();
    expect(getSharedDocumentMock).toHaveBeenCalledWith(
      null,
      "session-123",
      "session_data",
      { timeoutMs: 10000 }
    );
    expect(session.id).toBe("session-123");
  });

  it("createSession() stores the default session options, with only the host allowed to navigate", async () => {
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );

    const session = await manager.createSession();

    expect(mockDocument.getMap).toHaveBeenCalledWith("options");
    expect(mockOptionsMap.set).toHaveBeenCalledWith("allowedNavigators", [
      "test-config-bot-id",
    ]);
    expect(mockOptionsMap.set).toHaveBeenCalledWith("allowedDecorators", null);
    expect(session.options.value).toEqual({
      allowedNavigators: ["test-config-bot-id"],
      allowedDecorators: null,
      hostUserId: "test-config-bot-id",
      highlightDurationSeconds: 16,
      endedAt: null,
      shareTranslation: false,
      coHostUserIds: [],
      verseSelectionEffectVisibility: "hosts-only",
      followMode: "everyone",
      viewingAreaVisibility: "auto",
    });
  });

  it("createSession(startPosition) builds the session's reader at that position", async () => {
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );

    await manager.createSession({
      initialTranslationId: "BSB",
      initialBookId: "LUK",
      initialChapterNumber: 21,
    });

    // Seeded at construction rather than navigated to afterwards, so the
    // session's reader never loads the default book first.
    expect(createBibleReadingState).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.anything(),
      {
        initialTranslationId: "BSB",
        initialBookId: "LUK",
        initialChapterNumber: 21,
        isShared: true,
      },
      discoverManager,
      undefined,
      undefined,
      undefined
    );
  });

  it("createSession(startPosition) publishes the start position without waiting for the publish debounce", async () => {
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );

    await manager.createSession({
      initialTranslationId: "BSB",
      initialBookId: "LUK",
      initialChapterNumber: 21,
    });

    // Deliberately no `flushPublishDebounce()`: until the map holds a position
    // there is nothing for a joiner to load, so they would settle on the
    // default book and publish that back over the host.
    expect(mockMap.set).toHaveBeenCalledWith("translationId", "BSB");
    expect(mockMap.set).toHaveBeenCalledWith("bookId", "LUK");
    expect(mockMap.set).toHaveBeenCalledWith("chapterNumber", 21);
  });

  it("createSession() without a start position leaves the shared position empty", async () => {
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );

    await manager.createSession();

    expect(mockMap.set).not.toHaveBeenCalled();
  });

  it("joinSession(id) loads and returns a session with the given ID", async () => {
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");

    expect(getSharedDocumentMock).toHaveBeenCalledWith(
      null,
      "group-abc",
      "session_data",
      { timeoutMs: 10000 }
    );
    expect(session.id).toBe("group-abc");
  });

  it("joinSession(id, startPosition) starts a session nobody has navigated yet at that position", async () => {
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );

    await manager.joinSession("group-abc", {
      initialTranslationId: "BSB",
      initialBookId: "EXO",
      initialChapterNumber: 10,
    });

    expect(createBibleReadingState).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.anything(),
      {
        initialTranslationId: "BSB",
        initialBookId: "EXO",
        initialChapterNumber: 10,
        isShared: true,
      },
      discoverManager,
      undefined,
      undefined,
      undefined
    );
    // Published straight away, so the next joiner opens Exodus 10 too.
    expect(mockMap.set).toHaveBeenCalledWith("translationId", "BSB");
    expect(mockMap.set).toHaveBeenCalledWith("bookId", "EXO");
    expect(mockMap.set).toHaveBeenCalledWith("chapterNumber", 10);
  });

  it("joinSession(id, startPosition) follows a session that already has a position", async () => {
    mockMap = createMockSharedMap({
      translationId: "BSB",
      bookId: "GEN",
      chapterNumber: 3,
      shareTranslation: true,
    });
    mockDocument.getMap.mockReturnValue(mockMap);
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );

    const session = await manager.joinSession("group-abc", {
      initialTranslationId: "BSB",
      initialBookId: "EXO",
      initialChapterNumber: 10,
    });

    // The reader is not opened at the link's chapter first...
    expect(createBibleReadingState).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.anything(),
      { isShared: true },
      discoverManager,
      undefined,
      undefined,
      undefined
    );
    // ...but at the session's, and the group is not pulled to the link's.
    expect(
      session.readingState.selectTranslationAndChapter
    ).toHaveBeenCalledWith("BSB", "GEN", 3, undefined);
    expect(mockMap.set).not.toHaveBeenCalledWith("bookId", expect.anything());
    expect(mockMap.set).not.toHaveBeenCalledWith(
      "chapterNumber",
      expect.anything()
    );
  });

  it("joinSession(id) does not set default options in the options map", async () => {
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );

    const session = await manager.joinSession("group-abc");

    expect(mockDocument.getMap).toHaveBeenCalledWith("options");
    expect(mockOptionsMap.set).not.toHaveBeenCalledWith(
      "allowedNavigators",
      null
    );
    expect(mockOptionsMap.set).not.toHaveBeenCalledWith(
      "allowedDecorators",
      null
    );
    expect(session.options.value).toEqual({
      allowedNavigators: null,
      allowedDecorators: null,
      hostUserId: null,
      highlightDurationSeconds: 16,
      endedAt: null,
      shareTranslation: false,
      coHostUserIds: [],
      verseSelectionEffectVisibility: "hosts-only",
      followMode: "everyone",
      viewingAreaVisibility: "auto",
    });
  });

  it("joinSession(id) preserves existing options from the options map", async () => {
    mockOptionsMap = createMockSharedMap({
      allowedNavigators: ["user-1", "conn-2"],
    });
    mockDocument.getMap.mockImplementation((name: string) => {
      if (name === "options") {
        return mockOptionsMap;
      }

      return mockMap;
    });

    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );

    const session = await manager.joinSession("group-abc");

    expect(session.options.value).toEqual({
      allowedNavigators: ["user-1", "conn-2"],
      allowedDecorators: null,
      hostUserId: null,
      highlightDurationSeconds: 16,
      endedAt: null,
      shareTranslation: false,
      coHostUserIds: [],
      verseSelectionEffectVisibility: "hosts-only",
      followMode: "everyone",
      viewingAreaVisibility: "auto",
    });
    expect(mockOptionsMap.set).not.toHaveBeenCalled();
  });

  it("updates the options signal when the shared options map changes", async () => {
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");

    mockOptionsMap.get.mockImplementation((key: string) => {
      if (key === "allowedNavigators") {
        return ["user-1", "conn-2"];
      }

      if (key === "verseSelectionEffectVisibility") {
        return "everyone";
      }

      return null;
    });
    mockOptionsMap.emitChange();

    await waitFor(
      () => session.options.value.allowedNavigators?.[0] === "user-1"
    );

    expect(session.options.value).toEqual({
      allowedNavigators: ["user-1", "conn-2"],
      allowedDecorators: null,
      hostUserId: null,
      highlightDurationSeconds: null,
      endedAt: null,
      shareTranslation: false,
      coHostUserIds: [],
      verseSelectionEffectVisibility: "everyone",
      followMode: "everyone",
      viewingAreaVisibility: "auto",
    });
  });
  it("updateOptions(newOptions) updates verse selection effect visibility", async () => {
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );

    const session = await manager.joinSession("group-abc");

    mockOptionsMap.setEmitOnSet(true);

    session.updateOptions({
      verseSelectionEffectVisibility: "everyone",
    });

    expect(mockOptionsMap.set).toHaveBeenCalledWith(
      "verseSelectionEffectVisibility",
      "everyone"
    );

    expect(session.options.value.verseSelectionEffectVisibility).toBe(
      "everyone"
    );
  });

  it.each(["hosts-only", "everyone", "none"] as const)(
    "preserves verse selection effect visibility when updating options to %s",
    async (visibility) => {
      const manager = createSessionsManager(
        os,
        mockDataManager as any,
        mockLoginManager as any,
        mockHighlightsManager as any,
        i18n,
        discoverManager
      );

      const session = await manager.joinSession("group-abc");

      mockOptionsMap.setEmitOnSet(true);

      // Change away from the default first, so the hosts-only case
      // also exercises an actual update.
      session.updateOptions({
        verseSelectionEffectVisibility:
          visibility === "hosts-only" ? "everyone" : "hosts-only",
      });

      mockOptionsMap.set.mockClear();

      session.updateOptions({
        verseSelectionEffectVisibility: visibility,
      });

      expect(session.options.value.verseSelectionEffectVisibility).toBe(
        visibility
      );

      expect(mockOptionsMap.set).toHaveBeenCalledWith(
        "verseSelectionEffectVisibility",
        visibility
      );
    }
  );
  it.each(["hosts-only", "everyone", "none"] as const)(
    "loads verse selection effect visibility %s from shared options",
    async (visibility) => {
      mockOptionsMap = createMockSharedMap({
        verseSelectionEffectVisibility: visibility,
      });

      mockDocument.getMap.mockImplementation((name: string) => {
        if (name === "options") return mockOptionsMap;
        if (name === "decorations") return mockDecorationsMap;
        if (name === "user_profiles") return mockUserProfilesMap;
        if (name === "reading_positions") return mockReadingPositionsMap;
        if (name === "reading_extensions") return mockExtensionsMap;
        return mockMap;
      });

      const manager = createSessionsManager(
        os,
        mockDataManager as any,
        mockLoginManager as any,
        mockHighlightsManager as any,
        i18n,
        discoverManager
      );

      const session = await manager.joinSession("group-abc");

      expect(session.options.value.verseSelectionEffectVisibility).toBe(
        visibility
      );
    }
  );
  it("updates verse selection effect visibility when the shared options map changes", async () => {
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );

    const session = await manager.joinSession("group-abc");

    mockOptionsMap.get.mockImplementation((key: string) => {
      if (key === "verseSelectionEffectVisibility") {
        return "everyone";
      }

      return null;
    });

    mockOptionsMap.emitChange();

    await waitFor(
      () => session.options.value.verseSelectionEffectVisibility === "everyone"
    );

    expect(session.options.value.verseSelectionEffectVisibility).toBe(
      "everyone"
    );
  });

  describe("viewing area visibility", () => {
    it.each([
      ["default", "auto", 3, "everyone"],
      ["default", "auto", 4, "hosts-only"],
      ["default", "auto", 5, "hosts-only"],
      ["default", undefined, 1, "everyone"],
      ["default", "everyone", 10, "everyone"],
      ["default", "hosts-only", 1, "hosts-only"],
      ["everyone", "hosts-only", 10, "hosts-only"],
      ["hosts-only", "everyone", 2, "hosts-only"],
      ["everyone", "auto", 8, "everyone"],
      ["hosts-only", "auto", 2, "hosts-only"],
    ] as const)(
      "preference %s with session %s and %i people shows %s",
      (preference, sessionVisibility, count, expected) => {
        expect(
          resolveViewingAreaVisibility(sessionVisibility, count, preference)
        ).toBe(expected);
      }
    );

    it("shows everyone when hosts only would apply but no host is connected", () => {
      expect(resolveViewingAreaVisibility("auto", 6, "default", false)).toBe(
        "everyone"
      );
      expect(
        resolveViewingAreaVisibility("hosts-only", 2, "everyone", false)
      ).toBe("everyone");
      expect(
        resolveViewingAreaVisibility("hosts-only", 6, "default", true)
      ).toBe("hosts-only");
    });

    it("counts one person with two tabs as one person, and each signed-out guest separately", () => {
      expect(
        countSessionPeople([
          { userId: "ada", connectionId: "laptop" },
          { userId: "ada", connectionId: "phone" },
          { userId: null, connectionId: "guest" },
          { userId: null, connectionId: "guest-2" },
        ])
      ).toBe(3);
    });

    it("recognizes a host by user id and a co-host by connection id", () => {
      const options = {
        hostUserId: "host",
        coHostUserIds: ["co-connection"],
      } as SessionOptions;

      expect(
        isConnectedUserHost(options, {
          userId: "host",
          connectionId: "other",
        })
      ).toBe(true);
      expect(
        isConnectedUserHost(options, {
          userId: "someone",
          connectionId: "co-connection",
        })
      ).toBe(true);
      expect(
        isConnectedUserHost(options, {
          userId: "guest",
          connectionId: "guest-connection",
        })
      ).toBe(false);
    });

    it("createSession() stores automatic viewing areas", async () => {
      const manager = createSessionsManager(
        os,
        mockDataManager as any,
        mockLoginManager as any,
        mockHighlightsManager as any,
        i18n,
        discoverManager
      );

      const session = await manager.createSession();

      expect(mockOptionsMap.set).toHaveBeenCalledWith(
        "viewingAreaVisibility",
        "auto"
      );
      expect(session.options.value.viewingAreaVisibility).toBe("auto");
    });

    it.each(["auto", "everyone", "hosts-only"] as const)(
      "loads viewing area visibility %s from shared options",
      async (visibility) => {
        mockOptionsMap = createMockSharedMap({
          viewingAreaVisibility: visibility,
        });
        mockDocument.getMap.mockImplementation((name: string) => {
          if (name === "options") return mockOptionsMap;
          if (name === "decorations") return mockDecorationsMap;
          if (name === "user_profiles") return mockUserProfilesMap;
          if (name === "reading_positions") return mockReadingPositionsMap;
          if (name === "reading_extensions") return mockExtensionsMap;
          return mockMap;
        });

        const manager = createSessionsManager(
          os,
          mockDataManager as any,
          mockLoginManager as any,
          mockHighlightsManager as any,
          i18n,
          discoverManager
        );
        const session = await manager.joinSession("group-abc");

        expect(session.options.value.viewingAreaVisibility).toBe(visibility);
      }
    );

    it("falls back to automatic when the stored viewing area visibility is unrecognized", async () => {
      mockOptionsMap = createMockSharedMap({
        viewingAreaVisibility: "all",
      });
      mockDocument.getMap.mockImplementation((name: string) => {
        if (name === "options") return mockOptionsMap;
        return mockMap;
      });

      const manager = createSessionsManager(
        os,
        mockDataManager as any,
        mockLoginManager as any,
        mockHighlightsManager as any,
        i18n,
        discoverManager
      );
      const session = await manager.joinSession("group-abc");

      expect(session.options.value.viewingAreaVisibility).toBe("auto");
    });

    it("updateOptions writes viewing area visibility without clearing the other options", async () => {
      const manager = createSessionsManager(
        os,
        mockDataManager as any,
        mockLoginManager as any,
        mockHighlightsManager as any,
        i18n,
        discoverManager
      );
      const session = await manager.joinSession("group-abc");
      mockOptionsMap.setEmitOnSet(true);

      session.updateOptions({ viewingAreaVisibility: "hosts-only" });

      expect(mockOptionsMap.set).toHaveBeenCalledWith(
        "viewingAreaVisibility",
        "hosts-only"
      );
      expect(session.options.value.viewingAreaVisibility).toBe("hosts-only");
      expect(session.options.value.verseSelectionEffectVisibility).toBe(
        "hosts-only"
      );
      expect(session.options.value.shareTranslation).toBe(false);
    });
  });

  it("updateOptions(newOptions) writes options to the shared options map", async () => {
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");

    mockOptionsMap.setEmitOnSet(true);

    session.updateOptions({
      allowedNavigators: ["user-1", "conn-2"],
    });

    expect(mockOptionsMap.set).toHaveBeenCalledWith("allowedNavigators", [
      "user-1",
      "conn-2",
    ]);
    expect(session.options.value).toEqual({
      allowedNavigators: ["user-1", "conn-2"],
      allowedDecorators: null,
      hostUserId: null,
      highlightDurationSeconds: 16,
      endedAt: null,
      shareTranslation: false,
      coHostUserIds: [],
      verseSelectionEffectVisibility: "hosts-only",
      followMode: "everyone",
      viewingAreaVisibility: "auto",
    });
  });

  it("does not sync reading state changes when the current user is not an allowed navigator", async () => {
    mockLoginManager.userId.value = "user-blocked";

    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");

    mockOptionsMap.setEmitOnSet(true);

    session.updateOptions({
      allowedNavigators: ["user-allowed", "conn-self"],
    });

    mockMap.set.mockClear();
    mockReadingPositionsMap.set.mockClear();

    session.readingState.translationId.value = "NIV";
    session.readingState.bookId.value = "EXO";
    session.readingState.chapterNumber.value = 8;
    await flushPublishDebounce();

    expect(mockMap.set).not.toHaveBeenCalled();
    // Presence is not navigation: a participant who may not move the session
    // for everyone still reports where they themselves are, or peers would
    // render them at the session's position instead of their own.
    expect(mockReadingPositionsMap.set).toHaveBeenCalledWith(os.connectionId, {
      bookId: "EXO",
      chapterNumber: 8,
    });
  });

  it("does not sync reading state changes when the current connection is not an allowed navigator", async () => {
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");

    mockOptionsMap.setEmitOnSet(true);

    session.updateOptions({
      allowedNavigators: ["conn-allowed"],
    });

    mockMap.set.mockClear();
    mockReadingPositionsMap.set.mockClear();

    session.readingState.translationId.value = "NIV";
    session.readingState.bookId.value = "EXO";
    session.readingState.chapterNumber.value = 8;
    await flushPublishDebounce();

    expect(mockMap.set).not.toHaveBeenCalled();
    expect(mockReadingPositionsMap.set).toHaveBeenCalledWith(os.connectionId, {
      bookId: "EXO",
      chapterNumber: 8,
    });
  });

  describe("being away from the group", () => {
    /**
     * Joins a session whose group is on John 3, as a reader who may not move
     * the group (only "conn-allowed" can).
     */
    async function joinAsFollower() {
      mockMap = createMockSharedMap({
        translationId: "BSB",
        bookId: "JHN",
        chapterNumber: 3,
      });
      const manager = createSessionsManager(
        os,
        mockDataManager as any,
        mockLoginManager as any,
        mockHighlightsManager as any,
        i18n,
        discoverManager
      );
      const session = await manager.joinSession("group-abc");
      mockOptionsMap.setEmitOnSet(true);
      session.updateOptions({
        allowedNavigators: ["conn-allowed"],
        hostUserId: "host-user",
      });
      await waitFor(
        () => session.options.value.allowedNavigators?.[0] === "conn-allowed"
      );
      return session;
    }

    /** A request addressed to this reader arriving from `fromUserId`. */
    function receiveComeBackRequest(id: string, fromUserId = "host-user") {
      mockComeBackRequestsMap.set(os.connectionId, {
        id,
        fromConnectionId: "conn-host",
        fromUserId,
        sentAtMs: Date.now(),
      });
      mockComeBackRequestsMap.emitChange();
    }

    function wanderOff(session: BibleReadingSession) {
      session.readingState.bookId.value = "ROM";
      session.readingState.chapterNumber.value = 8;
    }

    it("shows a host's request to a follower who is away until they say not now", async () => {
      const session = await joinAsFollower();
      wanderOff(session);

      receiveComeBackRequest("request-1");
      expect(session.incomingComeBackRequest.value).toMatchObject({
        id: "request-1",
        fromUserId: "host-user",
      });

      session.dismissComeBackRequest();
      expect(session.incomingComeBackRequest.value).toBeNull();

      // Asking again is a new request, so it shows again.
      receiveComeBackRequest("request-2");
      expect(session.incomingComeBackRequest.value?.id).toBe("request-2");
    });

    it("answers the request by rejoining the group", async () => {
      const session = await joinAsFollower();
      wanderOff(session);
      receiveComeBackRequest("request-1");

      await session.rejoinGroup();

      expect(session.readingState.bookId.value).toBe("JHN");
      expect(session.incomingComeBackRequest.value).toBeNull();
      // Wandering off again doesn't bring the answered request back.
      wanderOff(session);
      expect(session.incomingComeBackRequest.value).toBeNull();
    });

    it("ignores a request from someone who isn't a host", async () => {
      const session = await joinAsFollower();
      wanderOff(session);

      receiveComeBackRequest("request-1", "someone-else");

      expect(session.incomingComeBackRequest.value).toBeNull();
    });

    it("drops a request that arrives while the follower is with the group", async () => {
      const session = await joinAsFollower();

      receiveComeBackRequest("request-1");
      wanderOff(session);

      expect(session.incomingComeBackRequest.value).toBeNull();
    });

    it("ignores a request that was waiting before the follower joined", async () => {
      mockComeBackRequestsMap = createMockSharedMap({
        [os.connectionId]: {
          id: "old-request",
          fromConnectionId: "conn-host",
          fromUserId: "host-user",
          sentAtMs: Date.now() - 60_000,
        },
      });
      const session = await joinAsFollower();
      wanderOff(session);

      expect(session.incomingComeBackRequest.value).toBeNull();
    });

    it("lets a host ask a participant to come back", async () => {
      const session = await joinAsFollower();
      session.updateOptions({ hostUserId: os.connectionId });
      await waitFor(() => session.options.value.hostUserId === os.connectionId);

      session.askToComeBack("conn-peer");

      expect(mockComeBackRequestsMap.set).toHaveBeenCalledWith(
        "conn-peer",
        expect.objectContaining({
          fromConnectionId: os.connectionId,
          id: expect.any(String),
          sentAtMs: expect.any(Number),
        })
      );
    });

    /**
     * Joins as the host of a group on John 3, with two followers: Ana on John
     * 3 with the group and Priya off on Psalm 23.
     */
    async function joinAsHostWithFollowers() {
      const session = await joinAsFollower();
      session.updateOptions({ hostUserId: os.connectionId });
      await waitFor(() => session.options.value.hostUserId === os.connectionId);
      for (const connectionId of ["conn-ana", "conn-priya"]) {
        mockRemoteClients.emit({
          type: "client_connected",
          isSelf: false,
          client: { connectionId, userId: null },
        });
      }
      await waitFor(() => session.connectedUsers.value.length === 2);
      moveParticipant("conn-ana", "JHN", 3);
      moveParticipant("conn-priya", "PSA", 23);
      return session;
    }

    function moveParticipant(
      connectionId: string,
      bookId: string,
      chapterNumber: number
    ) {
      mockReadingPositionsMap.set(connectionId, { bookId, chapterNumber });
      mockReadingPositionsMap.emitChange();
    }

    function moveGroup(chapterNumber: number) {
      mockMap.set("chapterNumber", chapterNumber);
      mockMap.emitChange();
    }

    const awayIds = (session: BibleReadingSession) =>
      [...session.participantsAwayFromGroup.value].sort();

    it("doesn't count followers as away while they catch up with the group's move", async () => {
      const session = await joinAsHostWithFollowers();
      expect(awayIds(session)).toEqual(["conn-priya"]);

      vi.useFakeTimers();
      try {
        moveGroup(4);

        // Ana's reader hasn't reported chapter 4 yet.
        expect(session.groupPosition.value.chapterNumber).toBe(4);
        expect(awayIds(session)).toEqual(["conn-priya"]);

        moveParticipant("conn-ana", "JHN", 4);
        vi.advanceTimersByTime(GROUP_MOVE_GRACE_MS);
        expect(awayIds(session)).toEqual(["conn-priya"]);
      } finally {
        vi.useRealTimers();
      }
    });

    it("keeps a follower a page or two behind with the group while the host turns several pages", async () => {
      const session = await joinAsHostWithFollowers();

      vi.useFakeTimers();
      try {
        moveGroup(4);
        vi.advanceTimersByTime(GROUP_MOVE_GRACE_MS - 1000);
        moveGroup(5);
        vi.advanceTimersByTime(GROUP_MOVE_GRACE_MS - 1000);

        expect(awayIds(session)).toEqual(["conn-priya"]);
      } finally {
        vi.useRealTimers();
      }
    });

    it("counts a follower as away once the group has moved on without them", async () => {
      const session = await joinAsHostWithFollowers();

      vi.useFakeTimers();
      try {
        moveGroup(4);
        vi.advanceTimersByTime(GROUP_MOVE_GRACE_MS);

        expect(awayIds(session)).toEqual(["conn-ana", "conn-priya"]);
      } finally {
        vi.useRealTimers();
      }
    });

    it("counts a follower who heads somewhere else right after the group moves as away at once", async () => {
      const session = await joinAsHostWithFollowers();

      moveGroup(4);
      moveParticipant("conn-ana", "ROM", 8);

      expect(awayIds(session)).toEqual(["conn-ana", "conn-priya"]);
    });

    it("never counts a peer who may move the group as away", async () => {
      const session = await joinAsHostWithFollowers();

      session.updateOptions({ allowedNavigators: ["conn-priya"] });
      await waitFor(
        () => session.options.value.allowedNavigators?.[0] === "conn-priya"
      );

      expect(awayIds(session)).toEqual([]);
    });

    it("counts this reader as away by the same rule as their own group bar", async () => {
      const session = await joinAsFollower();
      mockRemoteClients.emit({
        type: "client_connected",
        isSelf: true,
        client: { connectionId: os.connectionId, userId: null },
      });
      await waitFor(() => session.connectedUsers.value.length === 1);

      wanderOff(session);

      expect(session.isAwayFromGroup.value).toBe(true);
      expect(awayIds(session)).toEqual([os.connectionId]);
    });

    function receiveRequestFor(connectionId: string, sentAtMs: number) {
      mockComeBackRequestsMap.set(connectionId, {
        id: `request-${sentAtMs}`,
        fromConnectionId: "conn-cohost",
        fromUserId: "host-user",
        sentAtMs,
      });
      mockComeBackRequestsMap.emitChange();
    }

    it.each([
      ["behind", -20_000],
      ["ahead of", 60_000],
    ])(
      "waits 30 seconds to ask again even when the sender's clock runs %s ours",
      async (_direction, senderClockOffsetMs) => {
        const session = await joinAsFollower();

        vi.useFakeTimers();
        try {
          receiveRequestFor("conn-priya", Date.now() + senderClockOffsetMs);
          expect(session.comeBackCooldownRemainingMs("conn-priya")).toBe(
            COME_BACK_REQUEST_COOLDOWN_MS
          );

          vi.advanceTimersByTime(COME_BACK_REQUEST_COOLDOWN_MS - 1000);
          expect(session.comeBackCooldownRemainingMs("conn-priya")).toBe(1000);

          vi.advanceTimersByTime(1000);
          expect(session.comeBackCooldownRemainingMs("conn-priya")).toBe(0);
        } finally {
          vi.useRealTimers();
        }
      }
    );

    it("starts the wait to ask again as soon as this host asks", async () => {
      const session = await joinAsHostWithFollowers();
      mockComeBackRequestsMap.setEmitOnSet(true);

      session.askToComeBack("conn-priya");

      expect(session.comeBackCooldownRemainingMs("conn-priya")).toBeGreaterThan(
        COME_BACK_REQUEST_COOLDOWN_MS - 1000
      );
      expect(session.comeBackCooldownRemainingMs("conn-ana")).toBe(0);
    });

    it("lets hosts ask again straight away about a request sent before they joined", async () => {
      mockComeBackRequestsMap = createMockSharedMap({
        "conn-priya": {
          id: "old-request",
          fromConnectionId: "conn-cohost",
          fromUserId: "host-user",
          // Looks fresh by the sender's clock, which can't be trusted.
          sentAtMs: Date.now(),
        },
      });
      const session = await joinAsFollower();

      expect(session.comeBackCooldownRemainingMs("conn-priya")).toBe(0);
    });

    it("doesn't let someone who isn't a host ask anyone to come back", async () => {
      const session = await joinAsFollower();

      session.askToComeBack("conn-peer");

      expect(mockComeBackRequestsMap.set).not.toHaveBeenCalled();
    });

    it("reports a follower who reads another chapter as away, and rejoin takes them back", async () => {
      const session = await joinAsFollower();
      expect(session.readingState.bookId.value).toBe("JHN");
      expect(session.isAwayFromGroup.value).toBe(false);

      session.readingState.bookId.value = "ROM";
      session.readingState.chapterNumber.value = 8;

      expect(session.isAwayFromGroup.value).toBe(true);
      expect(session.groupPosition.value).toMatchObject({
        bookId: "JHN",
        chapterNumber: 3,
      });

      await session.rejoinGroup();

      expect(session.readingState.bookId.value).toBe("JHN");
      expect(session.readingState.chapterNumber.value).toBe(3);
      expect(session.isAwayFromGroup.value).toBe(false);
    });

    it("never reports someone who may navigate as away", async () => {
      mockMap = createMockSharedMap({
        translationId: "BSB",
        bookId: "JHN",
        chapterNumber: 3,
      });
      const manager = createSessionsManager(
        os,
        mockDataManager as any,
        mockLoginManager as any,
        mockHighlightsManager as any,
        i18n,
        discoverManager
      );
      const session = await manager.joinSession("group-abc");

      session.readingState.bookId.value = "ROM";
      session.readingState.chapterNumber.value = 8;

      expect(session.isAwayFromGroup.value).toBe(false);
    });

    it("follows the group's position as the hosts move it", async () => {
      const session = await joinAsFollower();

      mockMap.set("chapterNumber", 4);
      mockMap.emitChange();

      expect(session.groupPosition.value).toMatchObject({
        bookId: "JHN",
        chapterNumber: 4,
      });
      await waitFor(() => session.readingState.chapterNumber.value === 4);
    });

    it("stops carrying a follower along with the hosts once they've broken off", async () => {
      const session = await joinAsFollower();
      wanderOff(session);

      moveGroup(4);
      await idleTicks(5);

      expect(session.groupPosition.value.chapterNumber).toBe(4);
      expect(session.readingState.bookId.value).toBe("ROM");
      expect(session.readingState.chapterNumber.value).toBe(8);
      expect(session.isAwayFromGroup.value).toBe(true);
    });

    it("keeps a follower apart from the group after they find their own way back, until they rejoin", async () => {
      const session = await joinAsFollower();
      wanderOff(session);
      session.readingState.bookId.value = "JHN";
      session.readingState.chapterNumber.value = 3;

      expect(session.isAwayFromGroup.value).toBe(true);

      moveGroup(4);
      await idleTicks(5);
      expect(session.readingState.chapterNumber.value).toBe(3);
      expect(session.isAwayFromGroup.value).toBe(true);

      await session.rejoinGroup();
      expect(session.readingState.chapterNumber.value).toBe(4);
      expect(session.isAwayFromGroup.value).toBe(false);

      // Back with the group, the hosts' moves carry them along again.
      moveGroup(5);
      await waitFor(() => session.readingState.chapterNumber.value === 5);
      expect(session.isAwayFromGroup.value).toBe(false);
    });

    it("takes a follower who broke off back to the group when they're allowed to move it, instead of moving the group to them", async () => {
      const session = await joinAsFollower();
      wanderOff(session);
      moveGroup(5);

      session.updateOptions({ allowedNavigators: null });
      await waitFor(() => session.options.value.allowedNavigators === null);
      await waitFor(() => session.readingState.chapterNumber.value === 5);
      await flushPublishDebounce();

      expect(session.readingState.bookId.value).toBe("JHN");
      expect(mockMap.get("bookId")).toBe("JHN");
      expect(mockMap.get("chapterNumber")).toBe(5);
      expect(mockMap.set).not.toHaveBeenCalledWith("bookId", "ROM");
      expect(session.isAwayFromGroup.value).toBe(false);
    });

    it("tells everyone that a follower has broken off, even once they're back on the group's chapter", async () => {
      const session = await joinAsFollower();
      wanderOff(session);
      session.readingState.bookId.value = "JHN";
      session.readingState.chapterNumber.value = 3;
      await flushPublishDebounce();

      expect(mockReadingPositionsMap.get(os.connectionId)).toMatchObject({
        bookId: "JHN",
        chapterNumber: 3,
        leftGroup: true,
      });

      await session.rejoinGroup();
      await flushPublishDebounce();

      expect(mockReadingPositionsMap.get(os.connectionId)).not.toHaveProperty(
        "leftGroup"
      );
    });

    it("shows hosts a follower who broke off as away while they're on the group's chapter", async () => {
      const session = await joinAsHostWithFollowers();

      mockReadingPositionsMap.set("conn-ana", {
        bookId: "JHN",
        chapterNumber: 3,
        leftGroup: true,
      });
      mockReadingPositionsMap.emitChange();

      expect(awayIds(session)).toEqual(["conn-ana", "conn-priya"]);
    });

    it("shows a host's request to a follower who broke off and is back on the group's chapter", async () => {
      const session = await joinAsFollower();
      wanderOff(session);
      session.readingState.bookId.value = "JHN";
      session.readingState.chapterNumber.value = 3;

      receiveComeBackRequest("request-1");

      expect(session.incomingComeBackRequest.value?.id).toBe("request-1");
    });

    it("still gives a follower who broke off the translation the group switches to", async () => {
      const session = await joinAsFollower();
      session.updateOptions({ shareTranslation: true });
      await waitFor(() => session.options.value.shareTranslation === true);
      wanderOff(session);

      mockMap.set("translationId", "WEB");
      mockMap.set("chapterNumber", 4);
      mockMap.emitChange();

      await waitFor(() => session.readingState.translationId.value === "WEB");
      expect(session.readingState.bookId.value).toBe("ROM");
      expect(session.readingState.chapterNumber.value).toBe(8);
      expect(session.isAwayFromGroup.value).toBe(true);
    });

    it("still carries a follower along after one of the hosts' chapters fails to load", async () => {
      const session = await joinAsFollower();
      const select = session.readingState
        .selectTranslationAndChapter as unknown as Mock;
      select.mockRejectedValueOnce(new Error("offline"));

      moveGroup(4);
      await waitFor(() => session.readingState.error.value === "offline");
      expect(session.readingState.chapterNumber.value).toBe(3);

      moveGroup(5);
      await waitFor(() => session.readingState.chapterNumber.value === 5);
      expect(session.isAwayFromGroup.value).toBe(false);
    });

    it("doesn't report a follower as away while the hosts' new chapter is still loading", async () => {
      const session = await joinAsFollower();
      const load = deferred<void>();
      const select = session.readingState
        .selectTranslationAndChapter as unknown as Mock;
      const realSelect = select.getMockImplementation()!;
      select.mockImplementationOnce(async (...args: unknown[]) => {
        await load.promise;
        return realSelect(...args);
      });

      mockMap.set("chapterNumber", 4);
      mockMap.emitChange();

      // The group has moved on but this reader is still on chapter 3.
      expect(session.groupPosition.value.chapterNumber).toBe(4);
      expect(session.readingState.chapterNumber.value).toBe(3);
      expect(session.isAwayFromGroup.value).toBe(false);

      load.resolve();
      await waitFor(() => session.readingState.chapterNumber.value === 4);
      expect(session.isAwayFromGroup.value).toBe(false);
    });
  });

  it("syncs local decorations to the shared decorations map", async () => {
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");

    mockOptionsMap.setEmitOnSet(true);

    session.readingState.decorateVerses(
      "GEN",
      1,
      [1, 2],
      {
        className: "remote-cursor",
        preserveOnChapterChange: true,
        translationId: "BSB",
      },
      "decoration-local"
    );

    await waitFor(() => mockDecorationsMap.set.mock.calls.length > 0);

    expect(mockDecorationsMap.set).toHaveBeenCalledWith(
      JSON.stringify(["test-config-bot-id", "decoration-local"]),
      expect.objectContaining({
        id: "decoration-local",
        translationId: "BSB",
        bookId: "GEN",
        chapterNumber: 1,
        verses: [1, 2],
        className: "remote-cursor",
        preserveOnChapterChange: true,
      })
    );
  });

  it("syncs removeAfterMs for local decorations to the shared decorations map", async () => {
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");

    mockOptionsMap.setEmitOnSet(true);

    session.readingState.decorateVerses(
      "GEN",
      1,
      [5],
      {
        className: "temp-decoration",
        removeAfterMs: 1500,
      },
      "decoration-local-timeout"
    );

    await waitFor(() => mockDecorationsMap.set.mock.calls.length > 0);

    expect(mockDecorationsMap.set).toHaveBeenCalledWith(
      JSON.stringify(["test-config-bot-id", "decoration-local-timeout"]),
      expect.objectContaining({
        id: "decoration-local-timeout",
        removeAfterMs: 1500,
      })
    );
  });

  it("keeps local-only decorations out of the shared decorations map", async () => {
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");

    mockOptionsMap.setEmitOnSet(true);

    session.readingState.decorateVerses(
      "GEN",
      1,
      [3],
      { className: "playlist-emphasis", localOnly: true },
      "decoration-local-only"
    );
    session.readingState.decorateVerses(
      "GEN",
      1,
      [4],
      { className: "shared-emphasis" },
      "decoration-shared"
    );

    await waitFor(() =>
      mockDecorationsMap.set.mock.calls.some(
        ([key]) =>
          key === JSON.stringify(["test-config-bot-id", "decoration-shared"])
      )
    );

    expect(mockDecorationsMap.set).not.toHaveBeenCalledWith(
      JSON.stringify(["test-config-bot-id", "decoration-local-only"]),
      expect.anything()
    );
    expect(session.readingState.decorations.value.map((d) => d.id)).toContain(
      "decoration-local-only"
    );
  });

  it("does not sync decoration changes when the current user is not an allowed decorator", async () => {
    mockLoginManager.userId.value = "user-blocked";

    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");

    mockOptionsMap.setEmitOnSet(true);
    session.updateOptions({
      allowedDecorators: ["user-allowed", "test-config-bot-id"],
    });

    mockDecorationsMap.set.mockClear();
    mockDecorationsMap.delete.mockClear();
    mockDocument.transact.mockClear();

    session.readingState.decorateVerses(
      "GEN",
      1,
      [1],
      {
        className: "blocked-local-decoration",
      },
      "decoration-blocked-user"
    );

    expect(mockDecorationsMap.set).not.toHaveBeenCalled();
    expect(mockDecorationsMap.delete).not.toHaveBeenCalled();
    expect(mockDocument.transact).not.toHaveBeenCalled();
  });

  it("does not sync decoration changes when the current connection is not an allowed decorator", async () => {
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");

    mockOptionsMap.setEmitOnSet(true);
    session.updateOptions({
      allowedDecorators: ["conn-allowed"],
    });

    mockDecorationsMap.set.mockClear();
    mockDecorationsMap.delete.mockClear();
    mockDocument.transact.mockClear();

    session.readingState.decorateVerses(
      "GEN",
      1,
      [1],
      {
        className: "blocked-connection-decoration",
      },
      "decoration-blocked-connection"
    );

    expect(mockDecorationsMap.set).not.toHaveBeenCalled();
    expect(mockDecorationsMap.delete).not.toHaveBeenCalled();
    expect(mockDocument.transact).not.toHaveBeenCalled();
  });

  it("applies shared decorations from other users to the reading state", async () => {
    mockMap = createMockSharedMap({
      translationId: "BSB",
      bookId: "GEN",
      chapterNumber: 1,
    });

    const remoteDecoration: VerseDecoration = {
      id: "decoration-remote",
      translationId: "BSB",
      bookId: "GEN",
      chapterNumber: 1,
      verses: [3],
      className: "other-user-decoration",
    };

    mockDecorationsMap = createMockSharedMap({
      [JSON.stringify(["conn-other", "decoration-remote"])]: remoteDecoration,
    });
    mockDocument.getMap.mockImplementation((name: string) => {
      if (name === "options") {
        return mockOptionsMap;
      }

      if (name === "decorations") {
        return mockDecorationsMap;
      }

      return mockMap;
    });

    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");

    await waitFor(() => session.readingState.decorations.value.length === 1);

    expect(session.readingState.decorations.value).toEqual([remoteDecoration]);
  });

  it("applies a shared decoration's highlight to the reading state", async () => {
    mockMap = createMockSharedMap({
      translationId: "BSB",
      bookId: "GEN",
      chapterNumber: 1,
    });

    // `toSessionDecorationInput` copies fields one at a time, so a decoration
    // field that isn't listed there reaches nobody.
    const remoteDecoration: VerseDecoration = {
      id: "shared-highlight:GEN:1:3",
      translationId: "BSB",
      bookId: "GEN",
      chapterNumber: 1,
      verses: [3],
      highlight: { colorId: "green" },
    };

    mockDecorationsMap = createMockSharedMap({
      [JSON.stringify(["conn-other", "shared-highlight:GEN:1:3"])]:
        remoteDecoration,
    });
    mockDocument.getMap.mockImplementation((name: string) => {
      if (name === "options") {
        return mockOptionsMap;
      }

      if (name === "decorations") {
        return mockDecorationsMap;
      }

      return mockMap;
    });

    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");

    await waitFor(() => session.readingState.decorations.value.length === 1);

    expect(session.readingState.decorations.value[0]?.highlight).toEqual({
      colorId: "green",
    });
  });

  it("applies removeAfterMs from shared decorations", async () => {
    mockMap = createMockSharedMap({
      translationId: "BSB",
      bookId: "GEN",
      chapterNumber: 1,
    });

    const remoteDecoration: VerseDecoration = {
      id: "decoration-remote-timeout",
      translationId: "BSB",
      bookId: "GEN",
      chapterNumber: 1,
      verses: [4],
      className: "other-user-timeout-decoration",
      removeAfterMs: 2500,
    };

    mockDecorationsMap = createMockSharedMap({
      [JSON.stringify(["conn-other", "decoration-remote-timeout"])]:
        remoteDecoration,
    });
    mockDocument.getMap.mockImplementation((name: string) => {
      if (name === "options") {
        return mockOptionsMap;
      }

      if (name === "decorations") {
        return mockDecorationsMap;
      }

      return mockMap;
    });

    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");

    await waitFor(() => session.readingState.decorations.value.length === 1);

    expect(session.readingState.decorations.value).toEqual([remoteDecoration]);
  });

  it("keeps decorations from different users in the shared document at the same time", async () => {
    mockMap = createMockSharedMap({
      translationId: "BSB",
      bookId: "GEN",
      chapterNumber: 1,
    });

    const remoteDecoration: VerseDecoration = {
      id: "decoration-remote",
      translationId: "BSB",
      bookId: "GEN",
      chapterNumber: 1,
      verses: [2],
      className: "remote-decoration",
    };

    mockDecorationsMap = createMockSharedMap({
      [JSON.stringify(["conn-other", "decoration-remote"])]: remoteDecoration,
    });
    mockDocument.getMap.mockImplementation((name: string) => {
      if (name === "options") {
        return mockOptionsMap;
      }

      if (name === "decorations") {
        return mockDecorationsMap;
      }

      return mockMap;
    });

    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");

    session.readingState.decorateVerses(
      "GEN",
      1,
      [1],
      {
        className: "local-decoration",
      },
      "decoration-local"
    );

    await waitFor(
      () =>
        session.readingState.decorations.value.some(
          (decoration) => decoration.id === "decoration-remote"
        ) &&
        mockDecorationsMap.set.mock.calls.some(
          (call) =>
            call[0] ===
            JSON.stringify(["test-config-bot-id", "decoration-local"])
        )
    );

    expect(session.readingState.decorations.value).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "decoration-local" }),
        expect.objectContaining({ id: "decoration-remote" }),
      ])
    );
  });

  it("loads existing reading state from the shared document", async () => {
    mockMap = createMockSharedMap({
      translationId: "NIV",
      bookId: "EXO",
      chapterNumber: 4,
      // Translation only propagates when sharing is enabled.
      shareTranslation: true,
    });
    mockDocument.getMap.mockReturnValue(mockMap);

    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");

    expect(
      session.readingState.selectTranslationAndChapter
    ).toHaveBeenCalledWith("NIV", "EXO", 4, undefined);

    expect(session.readingState.translationId.value).toBe("NIV");
    expect(session.readingState.bookId.value).toBe("EXO");
    expect(session.readingState.chapterNumber.value).toBe(4);
  });

  it("loads existing scrollToVerse from the shared document", async () => {
    mockMap = createMockSharedMap({
      translationId: "NIV",
      bookId: "EXO",
      chapterNumber: 4,
      scrollToVerse: 12,
      // Translation only propagates when sharing is enabled.
      shareTranslation: true,
    });
    mockDocument.getMap.mockReturnValue(mockMap);

    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");

    expect(
      session.readingState.selectTranslationAndChapter
    ).toHaveBeenCalledWith("NIV", "EXO", 4, {
      scrollToVerse: 12,
    });
  });

  it("syncs reading state changes to the shared document", async () => {
    // Translation only propagates when sharing is enabled.
    mockOptionsMap.set("shareTranslation", true);
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");

    batch(() => {
      session.readingState.translationId.value = "NIV";
      session.readingState.bookId.value = "EXO";
      session.readingState.chapterNumber.value = 8;
      session.readingState.scrollToVerse.value = 6;
    });
    await flushPublishDebounce();

    expect(mockMap.set).toHaveBeenCalledWith("translationId", "NIV");
    expect(mockMap.set).toHaveBeenCalledWith("bookId", "EXO");
    expect(mockMap.set).toHaveBeenCalledWith("chapterNumber", 8);
    expect(mockMap.set).toHaveBeenCalledWith("scrollToVerse", 6);
    expect(mockDocument.transact).toHaveBeenCalled();
  });

  it("does not update the shared document when only scrollToVerse changes", async () => {
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");

    // Let the initial position publish land first, so the shared map already
    // agrees on book and chapter. Without this the write below is not
    // "scrollToVerse only" — it is the reader's whole position arriving late.
    await flushPublishDebounce();
    mockMap.set.mockClear();
    mockDocument.transact.mockClear();

    session.readingState.scrollToVerse.value = 9;
    await flushPublishDebounce();

    expect(mockMap.set).not.toHaveBeenCalled();
    expect(mockDocument.transact).not.toHaveBeenCalled();
  });

  it("publishes a burst of local navigations as one transaction, and does not loop on the echo", async () => {
    mockMap.setEmitOnSet(true);
    // Translation only propagates when sharing is enabled.
    mockOptionsMap.set("shareTranslation", true);

    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");

    mockMap.set.mockClear();
    mockDocument.transact.mockClear();

    session.readingState.translationId.value = "NIV";
    session.readingState.bookId.value = "EXO";
    session.readingState.chapterNumber.value = 8;
    await flushPublishDebounce();

    // Three position changes, but one shared-document write of where the
    // reader ended up: the shared document never shrinks, so a fast skim must
    // not leave a transaction per chapter in it. Two transactions total — the
    // reading state, and our own presence entry, which coalesces the same way.
    expect(mockDocument.transact).toHaveBeenCalledTimes(2);
    expect(mockMap.set).toHaveBeenCalledTimes(3);
    expect(mockReadingPositionsMap.set).toHaveBeenCalledTimes(1);
    expect(session.readingState.translationId.value).toBe("NIV");
    expect(session.readingState.bookId.value).toBe("EXO");
    expect(session.readingState.chapterNumber.value).toBe(8);
  });

  it("applies shared document changes to the session reading state", async () => {
    // Translation only propagates when sharing is enabled.
    mockOptionsMap.set("shareTranslation", true);
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = (await manager.joinSession(
      "group-abc"
    )) as BibleReadingSession;

    mockMap.get.mockImplementation((key: string) => {
      if (key === "translationId") {
        return "ESV";
      }
      if (key === "bookId") {
        return "PSA";
      }
      if (key === "chapterNumber") {
        return 23;
      }
      return null;
    });

    mockMap.emitChange();

    await waitFor(
      () =>
        session.readingState.chapterData.value?.book?.id === "PSA" &&
        session.readingState.chapterData.value?.chapter?.number === 23
    );

    expect(session.readingState.translationId.value).toBe("ESV");
    expect(session.readingState.bookId.value).toBe("PSA");
    expect(session.readingState.chapterNumber.value).toBe(23);
  });

  it("keeps the current reading state book when the shared session book ID is null", async () => {
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = (await manager.joinSession(
      "group-abc"
    )) as BibleReadingSession;

    // The mock reading state starts on GEN.
    expect(session.readingState.bookId.value).toBe("GEN");

    // A peer publishes session data with no book (bookId null) but a new
    // chapter. Because the book is missing, canLoadSessionData() is false, so
    // the state is applied field-by-field instead of through a full chapter
    // load — this is the branch that falls back to the local book ID.
    mockMap.get.mockImplementation((key: string) => {
      if (key === "chapterNumber") {
        return 5;
      }
      // bookId (and everything else) is absent from the shared session.
      return null;
    });

    mockMap.emitChange();

    // The chapter change proves the fallback branch actually ran.
    await waitFor(() => session.readingState.chapterNumber.value === 5);

    // The book ID is null in the shared session, so it falls back to the
    // book the reader was already on rather than being cleared.
    expect(session.readingState.bookId.value).toBe("GEN");

    // Applying that partial position writes the chapter signal directly while
    // the "don't echo remote state" flag is held. The publish effect runs
    // during that window, and if it bails out before reading any signal it
    // loses every dependency and never fires again — so local navigation must
    // still reach the shared document afterwards.
    mockMap.get.mockImplementation((key: string) =>
      key === "chapterNumber" ? 5 : null
    );
    // Drain any publish already armed from joining, so the assertion below can
    // only be satisfied by a publish the local navigation itself triggered.
    await flushPublishDebounce();
    mockMap.set.mockClear();

    session.readingState.chapterNumber.value = 42;
    await flushPublishDebounce();

    expect(mockMap.set).toHaveBeenCalledWith("chapterNumber", 42);
  });

  it("applies a partial remote position in one batch", async () => {
    // The reading state's content loader watches all three position signals.
    // Written one at a time they are three separate changes, so the loader runs
    // three times for one remote update — starting and cancelling a request
    // each time, and in between asking for the new translation against the old
    // book and chapter, a position no peer ever navigated to.
    mockOptionsMap.set("shareTranslation", true);

    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = (await manager.joinSession(
      "group-abc"
    )) as BibleReadingSession;

    // Stands in for the real content loader: the same three tracked reads.
    let loaderRuns = 0;
    const stopLoader = effect(() => {
      void session.readingState.translationId.value;
      void session.readingState.bookId.value;
      void session.readingState.chapterNumber.value;
      loaderRuns++;
    });
    loaderRuns = 0;

    // A translation and a chapter but no book, so canLoadSessionData() is false
    // and the position is applied field by field rather than through a chapter
    // load. Two of the three signals genuinely change.
    mockMap.get.mockImplementation((key: string) => {
      if (key === "translationId") {
        return "ESV";
      }
      if (key === "chapterNumber") {
        return 5;
      }
      return null;
    });
    mockMap.emitChange();

    await waitFor(() => session.readingState.chapterNumber.value === 5);

    expect(session.readingState.translationId.value).toBe("ESV");
    expect(loaderRuns).toBe(1);

    stopLoader();
  });

  it("keeps local selection when user changes chapter during remote sync", async () => {
    const chapterDeferred = deferred<any>();
    // Translation only propagates when sharing is enabled.
    mockOptionsMap.set("shareTranslation", true);

    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");
    (session.readingState.selectTranslationAndChapter as Mock).mockReturnValue(
      chapterDeferred.promise
    );

    mockMap.get.mockImplementation((key: string) => {
      if (key === "translationId") return "ESV";
      if (key === "bookId") return "MAT";
      if (key === "chapterNumber") return 5;
      return null;
    });
    mockMap.emitChange();

    session.readingState.translationId.value = "NIV";
    session.readingState.bookId.value = "JHN";
    session.readingState.chapterNumber.value = 3;

    chapterDeferred.resolve(createMockChapterData("ESV", "MAT", 5));
    await chapterDeferred.promise;

    await waitFor(
      () =>
        mockMap.set.mock.calls.some(
          (call) => call[0] === "translationId" && call[1] === "NIV"
        ) && session.readingState.translationId.value === "NIV"
    );

    expect(session.readingState.translationId.value).toBe("NIV");
    expect(session.readingState.bookId.value).toBe("JHN");
    expect(session.readingState.chapterNumber.value).toBe(3);
  });

  it("skips remote chapters a peer has already moved past", async () => {
    // A peer skimming chapters must cost us one chapter load, not one per
    // chapter they touched. Remote positions are applied one at a time, and
    // whatever arrives during an application is collapsed to just the newest —
    // so the chapters they passed through are never loaded or displayed.
    const firstApply = deferred<void>();

    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");

    const select = session.readingState.selectTranslationAndChapter as Mock;
    const applyChapter = (chapterNumber: number) => {
      batch(() => {
        session.readingState.translationId.value = "ESV";
        session.readingState.bookId.value = "MAT";
        session.readingState.chapterNumber.value = chapterNumber;
        session.readingState.chapterData.value = createMockChapterData(
          "ESV",
          "MAT",
          chapterNumber
        );
      });
    };
    // Hold the first application open so the rest of the burst piles up behind
    // it, then apply normally.
    select
      .mockImplementationOnce(async () => {
        await firstApply.promise;
        applyChapter(1);
      })
      .mockImplementation(
        async (_translationId: string, _bookId: string, chapter: number) => {
          applyChapter(chapter);
        }
      );

    const publishRemote = (chapterNumber: number) => {
      mockMap.get.mockImplementation((key: string) => {
        if (key === "translationId") return "ESV";
        if (key === "bookId") return "MAT";
        if (key === "chapterNumber") return chapterNumber;
        return null;
      });
      mockMap.emitChange();
    };

    publishRemote(1);
    publishRemote(2);
    publishRemote(3);

    firstApply.resolve();
    await waitFor(() => session.readingState.chapterNumber.value === 3);
    await idleTicks(10);

    // Chapter 2 was superseded while chapter 1 was still being applied, so it
    // was never requested at all.
    const requestedChapters = select.mock.calls.map((call) => call[2]);
    expect(requestedChapters).toEqual([1, 3]);
    expect(session.readingState.chapterData.value?.chapter?.number).toBe(3);
  });

  it("stops syncing once a burst of remote navigations has been applied", async () => {
    // Regression guard for the freeze/out-of-memory crash: two remote syncs
    // overlapping was enough to leave the follower spinning forever, because
    // each stale sync invalidated the other on completion and spawned a
    // replacement. Symptom in the browser was a frozen tab whose heap climbed
    // until it crashed.
    mockOptionsMap.set("shareTranslation", true);
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");

    const select = session.readingState.selectTranslationAndChapter as Mock;
    // Applying a chapter takes a macrotask, so overlapping syncs are possible
    // and any resulting loop yields rather than hanging the suite.
    select.mockImplementation(
      async (
        nextTranslationId: string,
        nextBookId: string,
        nextChapterNumber: number
      ) => {
        await new Promise((resolve) => setTimeout(resolve, 0));
        batch(() => {
          session.readingState.translationId.value = nextTranslationId;
          session.readingState.bookId.value = nextBookId;
          session.readingState.chapterNumber.value = nextChapterNumber;
          session.readingState.chapterData.value = createMockChapterData(
            nextTranslationId,
            nextBookId,
            nextChapterNumber
          );
        });
      }
    );

    const publishRemote = (chapterNumber: number) => {
      mockMap.get.mockImplementation((key: string) => {
        if (key === "translationId") return "ESV";
        if (key === "bookId") return "MAT";
        if (key === "chapterNumber") return chapterNumber;
        return null;
      });
      mockMap.emitChange();
    };

    // A peer flips two chapters faster than either one can be applied.
    publishRemote(1);
    publishRemote(2);

    await waitFor(() => session.readingState.chapterNumber.value === 2);
    await idleTicks(15);
    const callsAfterSettling = select.mock.calls.length;

    // Nothing new has arrived, so nothing more should happen.
    await idleTicks(30);

    expect(select.mock.calls.length).toBe(callsAfterSettling);
    expect(session.readingState.chapterNumber.value).toBe(2);
  });

  it("dispose() unsubscribes from the shared document", async () => {
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");

    session.dispose();

    expect(mockDocument.unsubscribe).toHaveBeenCalled();
  });

  it("isSynced starts true and tracks the document's sync status updates", async () => {
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");

    // getSharedDocument() already awaited the first sync before resolving,
    // so a freshly joined session starts out trusted.
    expect(session.isSynced.value).toBe(true);

    mockStatusUpdated.emit({ type: "sync", synced: false });
    expect(session.isSynced.value).toBe(false);

    mockStatusUpdated.emit({ type: "sync", synced: true });
    expect(session.isSynced.value).toBe(true);

    // Other status message types (e.g. "connection") don't affect it.
    mockStatusUpdated.emit({ type: "connection" });
    expect(session.isSynced.value).toBe(true);
  });

  it("dispose() unsubscribes from the status-updated observable", async () => {
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");

    session.dispose();
    mockStatusUpdated.emit({ type: "sync", synced: false });

    // The subscription was torn down by dispose(), so this emission after
    // teardown should not reach the (now-stale) signal.
    expect(session.isSynced.value).toBe(true);
  });

  // Regression coverage for #1346: after the local connection drops and
  // recovers, the OS suppresses the peer list it re-sends, so presence would
  // stay empty forever (self included) unless the subscription is rebuilt and
  // the OS's stale peer cache is cleared first.
  describe("presence recovery after a reconnect", () => {
    async function joinSession() {
      const manager = createSessionsManager(
        os,
        mockDataManager as any,
        mockLoginManager as any,
        mockHighlightsManager as any,
        i18n,
        discoverManager
      );
      return manager.joinSession("group-abc");
    }

    it("rebuilds the presence subscription and clears the stale peer cache when the connection recovers", async () => {
      const session = await joinSession();
      expect(mockRemoteClients.subscribe).toHaveBeenCalledTimes(1);

      // The connection drops: the OS reports every peer as gone, ourselves
      // included, which is what empties the list.
      mockRemoteClients.emit({
        type: "client_disconnected",
        isSelf: true,
        client: { connectionId: "test-config-bot-id", userId: null },
      });
      mockStatusUpdated.emit({ type: "sync", synced: false });
      await waitFor(() => session.connectedUsers.value.length === 0);

      mockStatusUpdated.emit({ type: "sync", synced: true });

      expect(clearBranchDeviceCacheSpy).toHaveBeenCalledWith(
        null,
        "group-abc",
        "session_data"
      );
      expect(mockRemoteClients.subscribe).toHaveBeenCalledTimes(2);
    });

    it("repopulates connected users from the peer list replayed after the rebuild", async () => {
      const session = await joinSession();

      mockStatusUpdated.emit({ type: "sync", synced: false });
      mockStatusUpdated.emit({ type: "sync", synced: true });

      // The fresh watch request gets the full current peer list back, which
      // the re-established subscription now receives.
      mockRemoteClients.emit({
        type: "client_connected",
        isSelf: true,
        client: { connectionId: "test-config-bot-id", userId: null },
      });
      mockRemoteClients.emit({
        type: "client_connected",
        isSelf: false,
        client: { connectionId: "host-conn", userId: "host-user" },
      });

      await waitFor(() => session.connectedUsers.value.length === 2);
      expect(session.connectedUsers.value.some((user) => user.isSelf)).toBe(
        true
      );
      expect(
        session.connectedUsers.value.map((user) => user.connectionId).sort()
      ).toEqual(["host-conn", "test-config-bot-id"]);
    });

    it("does not rebuild on the initial sync, which already delivered a peer list", async () => {
      await joinSession();
      expect(mockRemoteClients.subscribe).toHaveBeenCalledTimes(1);

      mockStatusUpdated.emit({ type: "sync", synced: true });

      expect(clearBranchDeviceCacheSpy).not.toHaveBeenCalled();
      expect(mockRemoteClients.subscribe).toHaveBeenCalledTimes(1);
    });

    it("stops tracking presence after dispose(), including across a rebuild", async () => {
      const session = await joinSession();

      mockStatusUpdated.emit({ type: "sync", synced: false });
      mockStatusUpdated.emit({ type: "sync", synced: true });
      session.dispose();

      mockRemoteClients.emit({
        type: "client_connected",
        isSelf: false,
        client: { connectionId: "late-conn", userId: "late-user" },
      });

      // The rebuilt subscription (not just the original one) must be the one
      // dispose() tore down.
      expect(
        session.connectedUsers.value.some(
          (user) => user.connectionId === "late-conn"
        )
      ).toBe(false);
    });
  });

  it("tracks connected users from remoteClients and loads profiles for authenticated users", async () => {
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");

    mockRemoteClients.emit({
      type: "client_connected",
      isSelf: false,
      client: {
        connectionId: "conn-1",
        userId: "user-1",
      },
    });

    mockRemoteClients.emit({
      type: "client_connected",
      isSelf: false,
      client: {
        connectionId: "conn-2",
        userId: null,
      },
    });

    await waitFor(() => session.connectedUsers.value.length === 2);

    expect(mockLoginManager.getUserProfile).toHaveBeenCalledWith("user-1");
    expect(session.connectedUsers.value).toEqual(
      expect.arrayContaining([
        {
          connectionId: "conn-1",
          userId: "user-1",
          profile: {
            name: "Profile user-1",
          },
          isSelf: false,
          isActive: true,
          visual: getUserAnimalVisual("user-1"),
          joinedAtMs: null,
        },
        {
          connectionId: "conn-2",
          userId: null,
          profile: null,
          isSelf: false,
          isActive: true,
          visual: getUserAnimalVisual("conn-2"),
          joinedAtMs: null,
        },
      ])
    );

    expect(session.allUsers.value).toEqual(
      expect.arrayContaining([
        {
          connectionId: "conn-1",
          userId: "user-1",
          profile: {
            name: "Profile user-1",
          },
          isSelf: false,
          isActive: true,
          visual: getUserAnimalVisual("user-1"),
          joinedAtMs: null,
        },
        {
          connectionId: "conn-2",
          userId: null,
          profile: null,
          isSelf: false,
          isActive: true,
          visual: getUserAnimalVisual("conn-2"),
          joinedAtMs: null,
        },
      ])
    );
  });

  it("removes disconnected users from the connected users list", async () => {
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");

    mockRemoteClients.emit({
      type: "client_connected",
      isSelf: false,
      client: {
        connectionId: "conn-1",
        userId: "user-1",
      },
    });

    await waitFor(() => session.connectedUsers.value.length === 1);

    mockRemoteClients.emit({
      type: "client_disconnected",
      isSelf: false,
      client: {
        connectionId: "conn-1",
        userId: "user-1",
      },
    });

    await waitFor(() => session.connectedUsers.value.length === 0);

    expect(session.allUsers.value).toEqual(
      expect.arrayContaining([
        {
          connectionId: "conn-1",
          userId: "user-1",
          profile: {
            name: "Profile user-1",
          },
          isSelf: false,
          isActive: false,
          visual: getUserAnimalVisual("user-1"),
          joinedAtMs: null,
        },
      ])
    );
  });

  describe("answers to a playlist's question steps", () => {
    const join = async () => {
      const manager = createSessionsManager(
        os,
        mockDataManager as any,
        mockLoginManager as any,
        mockHighlightsManager as any,
        i18n,
        discoverManager
      );
      return manager.joinSession("group-abc");
    };
    const peerAnswer = (overrides: Record<string, unknown> = {}) => ({
      stepKey: "p1#2",
      authorId: "user-maria",
      text: "In the waiting room.",
      updatedAtMs: 100,
      name: "Maria",
      pictureUrl: null,
      visual: { color: "#3b6fb6", defaultIcon: "pets", colorName: "blue" },
      ...overrides,
    });

    it("shares this participant's answer under their name, and takes it back when blanked", async () => {
      mockLoginManager.userId.value = "user-me";
      mockLoginManager.profile.value = { name: "Kal" };
      mockQuestionAnswersMap.setEmitOnSet(true);
      const session = await join();
      mockRemoteClients.emit({
        type: "client_connected",
        isSelf: true,
        client: { connectionId: "test-config-bot-id", userId: "user-me" },
      });
      await waitFor(() => session.currentUser.value?.profile != null);

      session.setQuestionAnswer("p1#2", "  A neighbour drove me to work.  ");

      expect(session.questionAnswers.value).toEqual([
        expect.objectContaining({
          stepKey: "p1#2",
          authorId: "user-me",
          text: "A neighbour drove me to work.",
          name: session.currentUser.value!.profile!.name,
        }),
      ]);
      expect(mockQuestionAnswersMap.get("p1#2|user-me")).toEqual(
        expect.objectContaining({ text: "A neighbour drove me to work." })
      );

      // Sharing again replaces it rather than adding a second.
      session.setQuestionAnswer("p1#2", "Changed my mind.");
      expect(session.questionAnswers.value.map((a) => a.text)).toEqual([
        "Changed my mind.",
      ]);

      session.setQuestionAnswer("p1#2", "   ");
      expect(session.questionAnswers.value).toEqual([]);
      expect(mockQuestionAnswersMap.get("p1#2|user-me")).toBeUndefined();
    });

    it("shows a late joiner the answers already given, oldest first", async () => {
      mockQuestionAnswersMap.set(
        "p1#2|user-daniel",
        peerAnswer({
          authorId: "user-daniel",
          name: "Daniel",
          updatedAtMs: 300,
        })
      );
      mockQuestionAnswersMap.set("p1#2|user-maria", peerAnswer());

      const session = await join();

      expect(session.questionAnswers.value.map((a) => a.name)).toEqual([
        "Maria",
        "Daniel",
      ]);
    });

    it("picks up answers peers share later", async () => {
      const session = await join();

      mockQuestionAnswersMap.set("p1#2|user-maria", peerAnswer());
      mockQuestionAnswersMap.emitChange();

      expect(session.questionAnswers.value.map((a) => a.text)).toEqual([
        "In the waiting room.",
      ]);
    });

    it("ignores a malformed answer, one filed under someone else's name, and a picture that isn't a web address", async () => {
      mockQuestionAnswersMap.set("p1#2|user-x", { stepKey: "p1#2" });
      // Claims to be Maria's but sits under another author's key.
      mockQuestionAnswersMap.set("p1#2|user-daniel", peerAnswer());
      mockQuestionAnswersMap.set(
        "p1#3|user-maria",
        peerAnswer({ stepKey: "p1#3", pictureUrl: "javascript:alert(1)" })
      );

      const session = await join();

      expect(session.questionAnswers.value).toEqual([
        expect.objectContaining({ stepKey: "p1#3", pictureUrl: null }),
      ]);
    });
  });

  it("exposes each participant's own broadcast position, not the session's", async () => {
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");

    mockRemoteClients.emit({
      type: "client_connected",
      isSelf: false,
      client: {
        connectionId: "conn-1",
        userId: "user-1",
      },
    });

    await waitFor(() => session.connectedUsers.value.length === 1);

    mockReadingPositionsMap.set("conn-1", { bookId: "REV", chapterNumber: 22 });
    mockReadingPositionsMap.emitChange();

    await waitFor(() => session.participantPositions.value.has("conn-1"));

    expect(session.participantPositions.value.get("conn-1")).toEqual({
      bookId: "REV",
      chapterNumber: 22,
    });
    // The local reader never left GEN 1, so a peer's position that tracked the
    // session's reading state would report GEN 1 for them too.
    expect(session.readingState.bookId.value).toBe("GEN");
  });

  it("ignores malformed position entries", async () => {
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");

    mockRemoteClients.emit({
      type: "client_connected",
      isSelf: false,
      client: {
        connectionId: "conn-1",
        userId: "user-1",
      },
    });

    await waitFor(() => session.connectedUsers.value.length === 1);

    mockReadingPositionsMap.set("conn-1", { bookId: null, chapterNumber: 0 });
    mockReadingPositionsMap.emitChange();
    await idleTicks(3);

    expect(session.participantPositions.value.has("conn-1")).toBe(false);
  });

  it("drops position entries for participants that are no longer connected", async () => {
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");

    mockRemoteClients.emit({
      type: "client_connected",
      isSelf: false,
      client: {
        connectionId: "conn-1",
        userId: "user-1",
      },
    });

    await waitFor(() => session.connectedUsers.value.length === 1);

    mockReadingPositionsMap.set("conn-1", { bookId: "REV", chapterNumber: 22 });
    mockReadingPositionsMap.emitChange();
    await waitFor(() => session.participantPositions.value.has("conn-1"));

    mockRemoteClients.emit({
      type: "client_disconnected",
      isSelf: false,
      client: {
        connectionId: "conn-1",
        userId: "user-1",
      },
    });

    // The entry itself lingers in a document that never shrinks, so being gone
    // has to be decided by connectivity.
    await waitFor(() => !session.participantPositions.value.has("conn-1"));
  });

  it("broadcasts the local position and drops the entry on dispose", async () => {
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");

    await flushPublishDebounce();

    expect(mockReadingPositionsMap.set).toHaveBeenCalledWith(os.connectionId, {
      bookId: "GEN",
      chapterNumber: 1,
    });

    session.dispose();

    expect(mockReadingPositionsMap.delete).toHaveBeenCalledWith(
      os.connectionId
    );
  });

  it("publishes the verses on screen alongside the chapter", async () => {
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");

    await flushPublishDebounce();
    mockReadingPositionsMap.set.mockClear();

    session.readingState.visibleVerseRange.value = { first: 3, last: 9 };
    await flushRangePublishDebounce();

    expect(mockReadingPositionsMap.set).toHaveBeenCalledWith(os.connectionId, {
      bookId: "GEN",
      chapterNumber: 1,
      firstVerse: 3,
      lastVerse: 9,
    });
  });

  it("publishes what else is on screen, like a playlist note's paragraphs, alongside the chapter", async () => {
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");

    await flushPublishDebounce();
    mockReadingPositionsMap.set.mockClear();

    session.readingState.visibleAreas.value = new Map([
      ["step-2", { first: 1, last: 3 }],
    ]);
    await flushRangePublishDebounce();

    expect(mockReadingPositionsMap.set).toHaveBeenCalledWith(os.connectionId, {
      bookId: "GEN",
      chapterNumber: 1,
      areas: { "step-2": { first: 1, last: 3 } },
    });
  });

  it("reads where a participant is in what else they have on screen, skipping anything malformed", async () => {
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");
    mockRemoteClients.emit({
      type: "client_connected",
      isSelf: false,
      client: { connectionId: "conn-1", userId: "user-1" },
    });
    await waitFor(() => session.connectedUsers.value.length === 1);

    mockReadingPositionsMap.set("conn-1", {
      bookId: "GEN",
      chapterNumber: 1,
      firstVerse: 2,
      lastVerse: 4,
      areas: {
        "step-2": { first: 2, last: 5 },
        "step-2-second": { first: 9, last: 3 },
        "step-2-note": "nonsense",
      },
    });
    mockReadingPositionsMap.emitChange();
    await waitFor(() => session.participantPositions.value.has("conn-1"));

    expect(session.participantPositions.value.get("conn-1")).toEqual({
      bookId: "GEN",
      chapterNumber: 1,
      firstVerse: 2,
      lastVerse: 4,
      areas: { "step-2": { first: 2, last: 5 } },
    });
  });

  // Scrolling changes the range continuously, so a settled scroll has to leave
  // one entry in a document that never shrinks — not one per verse it passed.
  it("publishes one entry for a scroll that passes several verses", async () => {
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");

    await flushPublishDebounce();
    mockReadingPositionsMap.set.mockClear();

    for (let first = 1; first <= 5; first++) {
      session.readingState.visibleVerseRange.value = {
        first,
        last: first + 4,
      };
    }
    await flushRangePublishDebounce();

    expect(mockReadingPositionsMap.set).toHaveBeenCalledTimes(1);
    expect(mockReadingPositionsMap.set).toHaveBeenCalledWith(os.connectionId, {
      bookId: "GEN",
      chapterNumber: 1,
      firstVerse: 5,
      lastVerse: 9,
    });
  });

  // A navigation is always chased by verse-range changes as the old chapter's
  // verses leave the screen and the new one's are measured. Those follow-ups
  // used to re-arm the timer on the slow scroll window, so a chapter change
  // reached peers at roughly 500ms instead of 150ms.
  it("publishes a chapter change on the navigation window, not the scroll one", async () => {
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");

    await flushPublishDebounce();

    // Settle on a range first, so the teardown below is a real change.
    session.readingState.visibleVerseRange.value = { first: 1, last: 5 };
    await flushRangePublishDebounce();
    mockReadingPositionsMap.set.mockClear();

    session.readingState.chapterNumber.value = 2;
    // The reader's observer tears down with the chapter it was watching.
    session.readingState.visibleVerseRange.value = null;

    await flushPublishDebounce();
    expect(mockReadingPositionsMap.set).toHaveBeenCalledWith(os.connectionId, {
      bookId: "GEN",
      chapterNumber: 2,
    });

    // And with the navigation out, scrolling goes back to the longer window.
    mockReadingPositionsMap.set.mockClear();
    session.readingState.visibleVerseRange.value = { first: 4, last: 8 };
    await flushPublishDebounce();
    expect(mockReadingPositionsMap.set).not.toHaveBeenCalled();
    await flushRangePublishDebounce();
    expect(mockReadingPositionsMap.set).toHaveBeenCalledWith(os.connectionId, {
      bookId: "GEN",
      chapterNumber: 2,
      firstVerse: 4,
      lastVerse: 8,
    });
  });

  // Somebody whose tab is in the background isn't looking at any verses, so
  // peers shouldn't be shown a bar for them. They stay in the session at their
  // chapter, and the bar comes back when the tab does.
  it("withholds the verse range while the tab is hidden, and restores it when shown", async () => {
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");
    await flushPublishDebounce();

    session.readingState.visibleVerseRange.value = { first: 3, last: 9 };
    await flushRangePublishDebounce();
    mockReadingPositionsMap.set.mockClear();

    let visibilityState: DocumentVisibilityState = "hidden";
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => visibilityState,
    });
    try {
      document.dispatchEvent(new Event("visibilitychange"));
      // Promptly, on the navigation window, not the scroll one.
      await flushPublishDebounce();
      expect(mockReadingPositionsMap.set).toHaveBeenCalledWith(
        os.connectionId,
        { bookId: "GEN", chapterNumber: 1 }
      );

      mockReadingPositionsMap.set.mockClear();
      visibilityState = "visible";
      document.dispatchEvent(new Event("visibilitychange"));
      await flushPublishDebounce();
      expect(mockReadingPositionsMap.set).toHaveBeenCalledWith(
        os.connectionId,
        { bookId: "GEN", chapterNumber: 1, firstVerse: 3, lastVerse: 9 }
      );
    } finally {
      delete (document as { visibilityState?: unknown }).visibilityState;
      session.dispose();
    }
  });

  it("reports a peer's verse range with their position", async () => {
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");

    mockRemoteClients.emit({
      type: "client_connected",
      isSelf: false,
      client: { connectionId: "conn-1", userId: "user-1" },
    });
    await waitFor(() => session.connectedUsers.value.length === 1);

    mockReadingPositionsMap.set("conn-1", {
      bookId: "REV",
      chapterNumber: 22,
      firstVerse: 2,
      lastVerse: 6,
    });
    mockReadingPositionsMap.emitChange();
    await waitFor(() => session.participantPositions.value.has("conn-1"));

    expect(session.participantPositions.value.get("conn-1")).toEqual({
      bookId: "REV",
      chapterNumber: 22,
      firstVerse: 2,
      lastVerse: 6,
    });
  });

  // A half-written or back-to-front range would draw a marker in the wrong
  // place, so the chapter is kept and the range dropped.
  it("keeps the chapter but drops an unusable verse range", async () => {
    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");

    mockRemoteClients.emit({
      type: "client_connected",
      isSelf: false,
      client: { connectionId: "conn-1", userId: "user-1" },
    });
    await waitFor(() => session.connectedUsers.value.length === 1);

    mockReadingPositionsMap.set("conn-1", {
      bookId: "REV",
      chapterNumber: 22,
      firstVerse: 9,
      lastVerse: 2,
    });
    mockReadingPositionsMap.emitChange();
    await waitFor(() => session.participantPositions.value.has("conn-1"));

    expect(session.participantPositions.value.get("conn-1")).toEqual({
      bookId: "REV",
      chapterNumber: 22,
    });
  });

  it("joins with inactive users seeded from user_profiles map", async () => {
    mockUserProfilesMap.set("conn-old", {
      userId: "user-old",
      profile: {
        name: "Old User",
      },
    });

    const manager = createSessionsManager(
      os,
      mockDataManager as any,
      mockLoginManager as any,
      mockHighlightsManager as any,
      i18n,
      discoverManager
    );
    const session = await manager.joinSession("group-abc");

    await waitFor(() =>
      session.allUsers.value.some((user) => user.connectionId === "conn-old")
    );

    expect(session.connectedUsers.value).toHaveLength(0);
    expect(session.allUsers.value).toEqual(
      expect.arrayContaining([
        {
          connectionId: "conn-old",
          userId: "user-old",
          profile: {
            name: "Old User",
          },
          isSelf: false,
          isActive: false,
          visual: getUserAnimalVisual("user-old"),
          joinedAtMs: null,
        },
      ])
    );
  });

  describe("reading extension sync", () => {
    function createManagerWith(
      registry: ReturnType<typeof createBibleReadingExtensionManager>
    ) {
      return createSessionsManager(
        os,
        mockDataManager as any,
        mockLoginManager as any,
        mockHighlightsManager as any,
        i18n,
        discoverManager,
        registry
      );
    }

    it("writes locally enabled extensions and their data into the shared map", async () => {
      const registry = createBibleReadingExtensionManager();
      registry.registerReadingExtension({ id: "x", activate: () => ({}) });
      const session = await createManagerWith(registry).createSession();

      session.readingState.enableExtension("x", { v: 1 });

      expect(mockExtensionsMap.set).toHaveBeenCalledWith("x", {
        enabled: true,
        data: { v: 1 },
      });
    });

    it("enables extensions present in the shared map when joining", async () => {
      mockExtensionsMap.set("x", { enabled: true, data: { v: 2 } });
      const registry = createBibleReadingExtensionManager();
      registry.registerReadingExtension({ id: "x", activate: () => ({}) });

      const session = await createManagerWith(registry).joinSession("abc");

      expect(session.readingState.enableExtension).toHaveBeenCalledWith("x", {
        v: 2,
      });
      expect(session.readingState.isExtensionEnabled("x")).toBe(true);
    });

    it("skips shared extensions that are not registered locally", async () => {
      mockExtensionsMap.set("y", { enabled: true, data: {} });
      const registry = createBibleReadingExtensionManager();

      const session = await createManagerWith(registry).joinSession("abc");

      expect(session.readingState.enableExtension).not.toHaveBeenCalled();
      expect(session.readingState.isExtensionEnabled("y")).toBe(false);
    });

    it("round-trips playlist playback data (playlists + queue + step) through the shared map", async () => {
      const registry = createBibleReadingExtensionManager();
      registry.registerReadingExtension({
        id: "playlist",
        activate: () => ({}),
      });
      const session = await createManagerWith(registry).createSession();

      // The playlist extension stores its playback state here; it must survive
      // the JSON-based mirror unchanged so peers rebuild the same playback.
      const data = {
        playlists: [
          {
            id: "playlist-1",
            recordName: "user-1",
            authorUserId: "user-1",
            title: "P",
            description: null,
            items: [{ type: "html", html: "a" }],
            createdAtMs: 1,
            updatedAtMs: 1,
          },
        ],
        queue: [{ type: "html", html: "a" }],
        step: 0,
      };

      session.readingState.enableExtension("playlist", data);

      expect(mockExtensionsMap.set).toHaveBeenCalledWith("playlist", {
        enabled: true,
        data,
      });
    });

    it("does not sync extension data (e.g. playlist advance) when the current user is not an allowed navigator", async () => {
      mockLoginManager.userId.value = "user-blocked";
      const registry = createBibleReadingExtensionManager();
      registry.registerReadingExtension({
        id: "playlist",
        activate: () => ({}),
      });
      const session =
        await createManagerWith(registry).joinSession("group-abc");

      mockOptionsMap.setEmitOnSet(true);
      session.updateOptions({
        allowedNavigators: ["user-allowed", "conn-self"],
      });

      mockExtensionsMap.set.mockClear();

      // Simulates a restricted (non-host) participant advancing a playlist:
      // its outbound `data` mirror must not reach the shared map, the same
      // restriction that already applies to ordinary chapter navigation.
      session.readingState.enableExtension("playlist", { step: 1 });

      expect(mockExtensionsMap.set).not.toHaveBeenCalled();
    });

    it("disables an extension when it is removed from the shared map", async () => {
      mockExtensionsMap.setEmitOnSet(true);
      mockExtensionsMap.set("x", { enabled: true, data: {} });
      const registry = createBibleReadingExtensionManager();
      registry.registerReadingExtension({ id: "x", activate: () => ({}) });

      const session = await createManagerWith(registry).joinSession("abc");
      expect(session.readingState.isExtensionEnabled("x")).toBe(true);

      mockExtensionsMap.delete("x");

      expect(session.readingState.disableExtension).toHaveBeenCalledWith("x");
      expect(session.readingState.isExtensionEnabled("x")).toBe(false);
    });
  });

  describe("following a participant", () => {
    async function join() {
      const manager = createSessionsManager(
        os,
        mockDataManager as any,
        mockLoginManager as any,
        mockHighlightsManager as any,
        i18n,
        discoverManager
      );
      return manager.joinSession("group-abc");
    }

    async function connect(
      session: BibleReadingSession,
      connectionId: string,
      userId: string
    ) {
      mockRemoteClients.emit({
        type: "client_connected",
        isSelf: false,
        client: { connectionId, userId },
      });
      await waitFor(() =>
        session.connectedUsers.value.some(
          (user) => user.connectionId === connectionId
        )
      );
    }

    function publishPosition(
      connectionId: string,
      position: {
        bookId: string;
        chapterNumber: number;
        firstVerse?: number;
        lastVerse?: number;
        following?: string;
      }
    ) {
      mockReadingPositionsMap.set(connectionId, position);
      mockReadingPositionsMap.emitChange();
    }

    it("follows the first verse a person is reading, without moving the session there", async () => {
      const session = await join();
      await connect(session, "conn-1", "user-1");
      publishPosition("conn-1", {
        bookId: "REV",
        chapterNumber: 22,
        firstVerse: 4,
        lastVerse: 9,
      });
      await waitFor(
        () => session.participantPositions.value.get("conn-1")?.firstVerse === 4
      );

      // Let the session publish its own starting chapter first, so the
      // assertion below is about follow and not about that earlier write.
      await flushPublishDebounce();
      mockMap.set.mockClear();
      (session.readingState.selectTranslationAndChapter as Mock).mockClear();

      expect(session.followUser("conn-1")).toBe(true);
      await waitFor(() => session.followScroll.value?.verse === 4);

      expect(session.follow.value).toEqual({
        connectionId: "conn-1",
        status: "active",
      });
      expect(session.followAnchor.value).toBe(4);
      expect(
        session.readingState.selectTranslationAndChapter
      ).toHaveBeenCalledWith("BSB", "REV", 22, { updateUrl: false });

      await flushPublishDebounce();
      expect(mockMap.set).not.toHaveBeenCalled();
    });

    describe("going to a participant once", () => {
      const revelation = {
        bookId: "REV",
        chapterNumber: 22,
        firstVerse: 4,
        lastVerse: 9,
      };

      const exodus = {
        bookId: "EXO",
        chapterNumber: 3,
        firstVerse: 2,
        lastVerse: 6,
      };
      let getTranslationBooks: Mock;

      beforeEach(() => {
        getTranslationBooks = vi.fn(async () => ({
          books: [
            { id: "GEN", firstChapterNumber: 1, numberOfChapters: 50 },
            { id: "EXO", firstChapterNumber: 1, numberOfChapters: 40 },
            { id: "MAL", firstChapterNumber: 1, numberOfChapters: 3 },
            { id: "JHN", firstChapterNumber: 1, numberOfChapters: 21 },
            { id: "REV", firstChapterNumber: 1, numberOfChapters: 22 },
          ],
        }));
        Object.assign(mockDataManager, { getTranslationBooks });
      });

      async function addReaderAt(
        session: BibleReadingSession,
        connectionId: string,
        position: typeof revelation
      ) {
        await connect(session, connectionId, `user-${connectionId}`);
        publishPosition(connectionId, position);
        await waitFor(() =>
          session.participantPositions.value.has(connectionId)
        );
      }

      function open(
        session: BibleReadingSession,
        bookId: string,
        chapterNumber: number
      ) {
        batch(() => {
          session.readingState.bookId.value = bookId;
          session.readingState.chapterNumber.value = chapterNumber;
        });
      }

      /** Makes the next chapter load show its position, then hang. */
      function holdNextLoad(session: BibleReadingSession) {
        let release!: () => void;
        const held = new Promise<void>((resolve) => (release = resolve));
        (
          session.readingState.selectTranslationAndChapter as Mock
        ).mockImplementationOnce(
          async (_translation: string, bookId: string, chapter: number) => {
            open(session, bookId, chapter);
            await held;
          }
        );
        return release;
      }

      async function joinWithReaderAt(position: typeof revelation) {
        const session = await join();
        await connect(session, "conn-1", "user-1");
        publishPosition("conn-1", position);
        await waitFor(() => session.participantPositions.value.has("conn-1"));
        await flushPublishDebounce();
        mockMap.set.mockClear();
        return session;
      }

      it("opens their chapter and verse without following them or moving the group", async () => {
        const session = await joinWithReaderAt(revelation);

        await session.goToParticipant("conn-1");

        expect(session.readingState.bookId.value).toBe("REV");
        expect(session.readingState.chapterNumber.value).toBe(22);
        expect(session.followScroll.value?.verse).toBe(4);
        expect(session.follow.value).toBeNull();
        await flushPublishDebounce();
        expect(mockMap.set).not.toHaveBeenCalled();

        // They read on; a one-time jump stays put.
        publishPosition("conn-1", { ...revelation, chapterNumber: 21 });
        await flushPublishDebounce();
        expect(session.readingState.chapterNumber.value).toBe(22);

        // The reader's own next move still takes the group along.
        session.readingState.bookId.value = "EXO";
        session.readingState.chapterNumber.value = 3;
        await flushPublishDebounce();
        expect(mockMap.set).toHaveBeenCalledWith("bookId", "EXO");
      });

      it("only scrolls when they're on the same chapter, and forgets the jump once done", async () => {
        const session = await joinWithReaderAt(revelation);
        await session.goToParticipant("conn-1");
        session.completeFollowScroll(session.followScroll.value!.token);
        expect(session.followScroll.value).toBeNull();

        const select = session.readingState.selectTranslationAndChapter as Mock;
        select.mockClear();
        publishPosition("conn-1", {
          ...revelation,
          firstVerse: 12,
          lastVerse: 18,
        });
        await session.goToParticipant("conn-1");

        expect(select).not.toHaveBeenCalled();
        expect(session.followScroll.value?.verse).toBe(12);
      });

      it("works while following is turned off", async () => {
        const session = await joinWithReaderAt(revelation);
        mockOptionsMap.setEmitOnSet(true);
        session.updateOptions({ followMode: "off" });

        await session.goToParticipant("conn-1");

        expect(session.readingState.bookId.value).toBe("REV");
      });

      it("ends a follow of someone else, but keeps following the same person", async () => {
        const session = await joinWithReaderAt(revelation);
        await connect(session, "conn-2", "user-2");
        publishPosition("conn-2", {
          bookId: "EXO",
          chapterNumber: 3,
          firstVerse: 2,
          lastVerse: 6,
        });
        await waitFor(() => session.participantPositions.value.has("conn-2"));
        session.followUser("conn-2");
        await waitFor(() => session.followScroll.value?.verse === 2);

        await session.goToParticipant("conn-2");
        expect(session.follow.value).toEqual({
          connectionId: "conn-2",
          status: "active",
        });

        await session.goToParticipant("conn-1");
        expect(session.follow.value).toBeNull();
        expect(session.readingState.bookId.value).toBe("REV");
      });

      it("ends up at the last person pressed when two are pressed quickly", async () => {
        const session = await joinWithReaderAt(revelation);
        await connect(session, "conn-2", "user-2");
        publishPosition("conn-2", {
          bookId: "EXO",
          chapterNumber: 3,
          firstVerse: 2,
          lastVerse: 6,
        });
        await waitFor(() => session.participantPositions.value.has("conn-2"));

        await Promise.all([
          session.goToParticipant("conn-1"),
          session.goToParticipant("conn-2"),
        ]);

        expect(session.readingState.bookId.value).toBe("EXO");
        expect(session.followScroll.value?.verse).toBe(2);
        await flushPublishDebounce();
        expect(mockMap.set).not.toHaveBeenCalled();
      });

      /**
       * Makes the next chapter load fail as the real reader's does: it moves
       * to the chapter, then reports the failed download in `error` without
       * throwing, with the old chapter's text still in `chapterData`.
       */
      function failNextLoad(session: BibleReadingSession) {
        (
          session.readingState.selectTranslationAndChapter as Mock
        ).mockImplementationOnce(
          async (_translation: string, bookId: string, chapter: number) => {
            open(session, bookId, chapter);
            await Promise.resolve();
            session.readingState.error.value = "Failed to fetch";
          }
        );
      }

      it("reports a chapter that can't be downloaded, without moving the group there", async () => {
        const session = await joinWithReaderAt(revelation);
        failNextLoad(session);

        expect(await session.goToParticipant("conn-1")).toBe("failed");

        expect(session.followScroll.value).toBeNull();
        await flushPublishDebounce();
        expect(mockMap.set).not.toHaveBeenCalled();
      });

      it("tries the download again when the same person is pressed again", async () => {
        const session = await joinWithReaderAt(revelation);
        failNextLoad(session);
        await session.goToParticipant("conn-1");

        expect(await session.goToParticipant("conn-1")).toBe("arrived");

        expect(session.followScroll.value?.verse).toBe(4);
        await flushPublishDebounce();
        expect(mockMap.set).not.toHaveBeenCalled();
      });

      it("goes back to the person being followed when the download fails", async () => {
        const session = await joinWithReaderAt(revelation);
        await addReaderAt(session, "conn-2", exodus);
        session.followUser("conn-2");
        await waitFor(() => session.followScroll.value?.verse === 2);
        failNextLoad(session);

        expect(await session.goToParticipant("conn-1")).toBe("failed");

        await waitFor(() => session.readingState.bookId.value === "EXO");
        expect(session.follow.value).toEqual({
          connectionId: "conn-2",
          status: "active",
        });
        await flushPublishDebounce();
        expect(mockMap.set).not.toHaveBeenCalled();
      });

      it("lets a host take the group to a chapter they once jumped to", async () => {
        const session = await joinWithReaderAt(revelation);
        await session.goToParticipant("conn-1");
        open(session, "GEN", 1);
        await flushPublishDebounce();
        expect(mockMap.set).not.toHaveBeenCalled();

        open(session, "REV", 22);
        await flushPublishDebounce();

        expect(mockMap.set).toHaveBeenCalledWith("bookId", "REV");
      });

      it("lets a host take the group to a jumped-to chapter after a co-host moved them off it", async () => {
        const session = await joinWithReaderAt(revelation);
        await session.goToParticipant("conn-1");
        // The host's own translation, as in a session they started.
        mockMap.set("translationId", "BSB");
        mockMap.set("bookId", "EXO");
        mockMap.set("chapterNumber", 3);
        mockMap.emitChange();
        await waitFor(() => session.readingState.bookId.value === "EXO");
        await flushPublishDebounce();
        mockMap.set.mockClear();

        open(session, "REV", 22);
        await flushPublishDebounce();

        expect(mockMap.set).toHaveBeenCalledWith("bookId", "REV");
      });

      it("downloads the chapter when only another translation's text is showing", async () => {
        const session = await joinWithReaderAt(revelation);
        await session.goToParticipant("conn-1");
        // A translation switch whose text failed to download.
        session.readingState.translationId.value = "NIV";
        session.readingState.error.value = "Failed to fetch";
        const select = session.readingState.selectTranslationAndChapter as Mock;
        select.mockClear();

        expect(await session.goToParticipant("conn-1")).toBe("arrived");

        expect(select).toHaveBeenCalledWith("NIV", "REV", 22);
      });

      it("keeps a jump private when the reader then follows someone whose place isn't known", async () => {
        const session = await joinWithReaderAt(revelation);
        await connect(session, "conn-2", "user-2");
        const release = holdNextLoad(session);
        const jump = session.goToParticipant("conn-1");
        await waitFor(() => session.readingState.bookId.value === "REV");

        expect(session.followUser("conn-2")).toBe(true);
        release();
        await jump;
        await flushPublishDebounce();

        expect(session.follow.value?.connectionId).toBe("conn-2");
        expect(mockMap.set).not.toHaveBeenCalled();
      });

      it("doesn't leave a participant marked away when a failed jump takes them back", async () => {
        const session = await joinWithReaderAt(revelation);
        await addReaderAt(session, "conn-2", exodus);
        mockOptionsMap.setEmitOnSet(true);
        session.updateOptions({
          allowedNavigators: ["conn-2"],
          hostUserId: "conn-2",
        });
        mockMap.set("bookId", "EXO");
        mockMap.set("chapterNumber", 3);
        mockMap.emitChange();
        await waitFor(() => session.readingState.bookId.value === "EXO");
        session.followUser("conn-2");
        await waitFor(() => session.followScroll.value?.verse === 2);
        expect(session.isAwayFromGroup.value).toBe(false);
        failNextLoad(session);

        expect(await session.goToParticipant("conn-1")).toBe("failed");
        await waitFor(() => session.readingState.bookId.value === "EXO");

        expect(session.isAwayFromGroup.value).toBe(false);
      });

      it("reports a chapter that can't be opened for the person already followed", async () => {
        const session = await joinWithReaderAt(revelation);
        session.followUser("conn-1");
        await waitFor(() => session.followScroll.value?.verse === 4);
        open(session, "GEN", 1);
        await waitFor(() => session.follow.value?.status === "paused");

        publishPosition("conn-1", {
          ...revelation,
          bookId: "MAL",
          chapterNumber: 4,
        });
        expect(await session.goToParticipant("conn-1")).toBe("unavailable");
        expect(session.readingState.bookId.value).toBe("GEN");

        publishPosition("conn-1", { ...revelation, chapterNumber: 21 });
        failNextLoad(session);
        expect(await session.goToParticipant("conn-1")).toBe("failed");

        // Pressing again downloads it, and picks the follow back up.
        expect(await session.goToParticipant("conn-1")).toBe("arrived");
        expect(session.follow.value).toEqual({
          connectionId: "conn-1",
          status: "active",
        });
        expect(session.followScroll.value?.verse).toBe(4);
      });

      it("still takes the group to a chapter opened while a jump is loading", async () => {
        const session = await joinWithReaderAt(revelation);
        const release = holdNextLoad(session);
        const jump = session.goToParticipant("conn-1");
        await waitFor(() => session.readingState.bookId.value === "REV");

        open(session, "JHN", 5);
        release();

        expect(await jump).toBe("cancelled");
        await flushPublishDebounce();
        expect(mockMap.set).toHaveBeenCalledWith("bookId", "JHN");
        expect(mockMap.set).not.toHaveBeenCalledWith("bookId", "REV");
        expect(session.followScroll.value).toBeNull();
      });

      it("keeps a follow private when it starts while a jump is loading", async () => {
        const session = await joinWithReaderAt(revelation);
        await addReaderAt(session, "conn-2", exodus);
        const release = holdNextLoad(session);
        const jump = session.goToParticipant("conn-1");
        await waitFor(() => session.readingState.bookId.value === "REV");

        session.followUser("conn-2");
        await waitFor(() => session.readingState.bookId.value === "EXO");
        release();
        await jump;
        // Anything that makes the session look again at what to publish.
        session.readingState.scrollToVerse.value = 4;
        await flushPublishDebounce();

        expect(session.follow.value?.connectionId).toBe("conn-2");
        expect(mockMap.set).not.toHaveBeenCalled();
      });

      it("stays put when their chapter isn't in this reader's translation", async () => {
        const session = await joinWithReaderAt({
          ...revelation,
          bookId: "MAL",
          chapterNumber: 4,
        });

        expect(await session.goToParticipant("conn-1")).toBe("unavailable");

        expect(session.readingState.bookId.value).toBe("GEN");
        expect(
          session.readingState.selectTranslationAndChapter
        ).not.toHaveBeenCalledWith("BSB", "MAL", 4);
        await flushPublishDebounce();
        expect(mockMap.set).not.toHaveBeenCalled();
      });

      it("keeps an earlier jump's chapter private when two later ones fail", async () => {
        const session = await joinWithReaderAt(revelation);
        await addReaderAt(session, "conn-2", exodus);
        await addReaderAt(session, "conn-3", { ...exodus, bookId: "JHN" });
        await session.goToParticipant("conn-1");
        getTranslationBooks.mockRejectedValue(new Error("offline"));
        (
          session.readingState.selectTranslationAndChapter as Mock
        ).mockResolvedValue(undefined);

        const results = await Promise.all([
          session.goToParticipant("conn-2"),
          session.goToParticipant("conn-3"),
        ]);
        session.readingState.scrollToVerse.value = 4;
        await flushPublishDebounce();

        expect(results).toEqual(["cancelled", "failed"]);
        expect(session.readingState.bookId.value).toBe("REV");
        expect(mockMap.set).not.toHaveBeenCalled();
      });

      it("keeps the current follow when the jump fails, and catches up with it", async () => {
        const session = await joinWithReaderAt(revelation);
        await addReaderAt(session, "conn-2", exodus);
        session.followUser("conn-2");
        await waitFor(() => session.followScroll.value?.verse === 2);
        let fail!: (error: Error) => void;
        getTranslationBooks.mockReturnValueOnce(
          new Promise((_resolve, reject) => (fail = reject))
        );

        const jump = session.goToParticipant("conn-1");
        publishPosition("conn-2", { ...exodus, chapterNumber: 4 });
        fail(new Error("offline"));

        expect(await jump).toBe("failed");
        expect(session.follow.value).toEqual({
          connectionId: "conn-2",
          status: "active",
        });
        await waitFor(() => session.readingState.chapterNumber.value === 4);
      });

      it("does nothing for someone whose place isn't known", async () => {
        const session = await joinWithReaderAt(revelation);
        const before = session.readingState.bookId.value;

        await session.goToParticipant("conn-unknown");

        expect(session.readingState.bookId.value).toBe(before);
        expect(session.followScroll.value).toBeNull();
      });
    });

    it("moves back up with the leader while their old top verse is still on screen", async () => {
      const session = await join();
      await connect(session, "conn-1", "user-1");
      publishPosition("conn-1", {
        bookId: "GEN",
        chapterNumber: 1,
        firstVerse: 13,
        lastVerse: 22,
      });
      await waitFor(() => session.participantPositions.value.has("conn-1"));

      expect(session.followUser("conn-1")).toBe(true);
      await waitFor(() => session.followScroll.value?.verse === 13);
      session.readingState.visibleVerseRange.value = { first: 13, last: 18 };

      // The leader scrolls up a little. Verse 13 is still in their view, but
      // their view now starts at 10, so the follower's must too.
      publishPosition("conn-1", {
        bookId: "GEN",
        chapterNumber: 1,
        firstVerse: 10,
        lastVerse: 19,
      });

      await waitFor(() => session.followScroll.value?.verse === 10);
      expect(session.followAnchor.value).toBe(10);
      expect(session.follow.value?.status).toBe("active");
    });

    it("still moves up a verse when its own range already claims that verse", async () => {
      const session = await join();
      await connect(session, "conn-1", "user-1");
      publishPosition("conn-1", {
        bookId: "GEN",
        chapterNumber: 1,
        firstVerse: 10,
        lastVerse: 19,
      });
      await waitFor(() => session.participantPositions.value.has("conn-1"));
      expect(session.followUser("conn-1")).toBe(true);
      await waitFor(() => session.followScroll.value?.verse === 10);

      // Verse 10 is at the top, but the end of verse 9 shares its first line,
      // so the reader counts 9 as on screen too.
      session.readingState.visibleVerseRange.value = { first: 9, last: 16 };
      const token = session.followScroll.value!.token;

      publishPosition("conn-1", {
        bookId: "GEN",
        chapterNumber: 1,
        firstVerse: 9,
        lastVerse: 18,
      });

      await waitFor(() => (session.followScroll.value?.token ?? 0) > token);
      expect(session.followScroll.value?.verse).toBe(9);
    });

    it("pulls a hand scroll that stayed inside the leader's range back to their top verse when they move", async () => {
      const session = await join();
      await connect(session, "conn-1", "user-1");
      publishPosition("conn-1", {
        bookId: "GEN",
        chapterNumber: 1,
        firstVerse: 10,
        lastVerse: 20,
      });
      await waitFor(() => session.participantPositions.value.has("conn-1"));

      expect(session.followUser("conn-1")).toBe(true);
      await waitFor(() => session.followAnchor.value === 10);

      session.setFollowScrollGesture(true);
      session.readingState.visibleVerseRange.value = { first: 13, last: 18 };
      session.noteFollowScroll();
      session.setFollowScrollGesture(false);

      publishPosition("conn-1", {
        bookId: "GEN",
        chapterNumber: 1,
        firstVerse: 12,
        lastVerse: 22,
      });

      await waitFor(() => session.followScroll.value?.verse === 12);
      expect(session.follow.value?.status).toBe("active");
      expect(session.followAnchor.value).toBe(12);
    });

    it("won't follow someone who is already following this reader", async () => {
      const session = await join();
      await connect(session, "conn-1", "user-1");
      publishPosition("conn-1", {
        bookId: "GEN",
        chapterNumber: 1,
        following: os.connectionId,
      });
      await waitFor(
        () =>
          session.participantPositions.value.get("conn-1")?.following ===
          os.connectionId
      );

      const peer = session.connectedUsers.value.find(
        (user) => user.connectionId === "conn-1"
      )!;
      expect(session.canFollowUser(peer)).toBe(false);
      expect(session.followUser("conn-1")).toBe(false);
      expect(session.follow.value).toBeNull();

      // Once they stop, following them is allowed again.
      publishPosition("conn-1", { bookId: "GEN", chapterNumber: 1 });
      await waitFor(() => session.canFollowUser(peer));
      expect(session.followUser("conn-1")).toBe(true);
    });

    it("won't close a loop through someone who follows a person following this reader", async () => {
      const session = await join();
      await connect(session, "conn-1", "user-1");
      await connect(session, "conn-2", "user-2");
      // conn-1 follows conn-2, who follows us.
      publishPosition("conn-2", {
        bookId: "GEN",
        chapterNumber: 1,
        following: os.connectionId,
      });
      publishPosition("conn-1", {
        bookId: "GEN",
        chapterNumber: 1,
        following: "conn-2",
      });
      await waitFor(
        () =>
          session.participantPositions.value.get("conn-1")?.following ===
          "conn-2"
      );

      expect(session.followUser("conn-1")).toBe(false);
      expect(session.follow.value).toBeNull();
    });

    it("tells the others who it follows", async () => {
      const session = await join();
      await connect(session, "conn-1", "user-1");
      publishPosition("conn-1", { bookId: "GEN", chapterNumber: 1 });
      await waitFor(() => session.participantPositions.value.has("conn-1"));

      session.followUser("conn-1");
      await waitFor(
        () =>
          (
            mockReadingPositionsMap.get(os.connectionId) as
              | { following?: string }
              | undefined
          )?.following === "conn-1"
      );

      session.stopFollowing();
      await waitFor(
        () =>
          !!mockReadingPositionsMap.get(os.connectionId) &&
          (
            mockReadingPositionsMap.get(os.connectionId) as {
              following?: string;
            }
          ).following === undefined
      );
    });

    it("breaks a follow loop two people started at once on the same side for both of them", async () => {
      // Connection ids sort as "0…" < ours < "~…", so the peer whose id sorts
      // after ours is the one who lets go, and the one before it keeps going.
      for (const [peer, weLetGo] of [
        ["0-peer", true],
        ["~-peer", false],
      ] as const) {
        const session = await join();
        await connect(session, peer, `user-${peer}`);
        publishPosition(peer, { bookId: "GEN", chapterNumber: 1 });
        await waitFor(() => session.participantPositions.value.has(peer));
        expect(session.followUser(peer)).toBe(true);

        // Their follow of us lands after ours went out.
        publishPosition(peer, {
          bookId: "GEN",
          chapterNumber: 1,
          following: os.connectionId,
        });
        await waitFor(
          () =>
            session.participantPositions.value.get(peer)?.following ===
            os.connectionId
        );
        if (weLetGo) {
          await waitFor(() => session.follow.value === null);
        } else {
          await flushPublishDebounce();
          expect(session.follow.value?.connectionId).toBe(peer);
        }
        session.dispose();
      }
    });

    it("pauses after a hand scroll stays outside the leader, and resume jumps back", async () => {
      const session = await join();
      await connect(session, "conn-1", "user-1");
      publishPosition("conn-1", {
        bookId: "GEN",
        chapterNumber: 1,
        firstVerse: 10,
        lastVerse: 20,
      });
      await waitFor(() => session.participantPositions.value.has("conn-1"));
      session.followUser("conn-1");
      await waitFor(() => session.followAnchor.value === 10);

      // The alignment that just ran must not count as the user leaving.
      session.readingState.visibleVerseRange.value = { first: 30, last: 35 };
      session.noteFollowScroll();
      await new Promise((resolve) => setTimeout(resolve, 250));
      expect(session.follow.value?.status).toBe("active");

      session.setFollowScrollGesture(true);
      session.noteFollowScroll();
      expect(session.follow.value?.status).toBe("active");
      await new Promise((resolve) => setTimeout(resolve, 250));
      expect(session.follow.value).toEqual({
        connectionId: "conn-1",
        status: "paused",
      });

      session.setFollowScrollGesture(false);
      const token = session.followScroll.value?.token ?? 0;
      session.resumeFollowing();
      await waitFor(() => (session.followScroll.value?.token ?? 0) > token);
      expect(session.follow.value?.status).toBe("active");
      expect(session.followScroll.value?.verse).toBe(10);
    });

    it("publishes a chapter the user opens themselves after following", async () => {
      const session = await join();
      await connect(session, "conn-1", "user-1");
      publishPosition("conn-1", {
        bookId: "REV",
        chapterNumber: 22,
        firstVerse: 1,
        lastVerse: 5,
      });
      await waitFor(() => session.participantPositions.value.has("conn-1"));
      session.followUser("conn-1");
      await waitFor(() => session.readingState.bookId.value === "REV");

      mockMap.set.mockClear();
      session.readingState.bookId.value = "EXO";
      session.readingState.chapterNumber.value = 3;
      await flushPublishDebounce();

      expect(session.follow.value?.status).toBe("paused");
      expect(mockMap.set).toHaveBeenCalledWith("bookId", "EXO");
      expect(mockMap.set).toHaveBeenCalledWith("chapterNumber", 3);
    });

    it("publishes the followed chapter again after stopping, leaving, and coming back", async () => {
      const session = await join();
      await connect(session, "conn-1", "user-1");
      publishPosition("conn-1", {
        bookId: "REV",
        chapterNumber: 22,
        firstVerse: 1,
        lastVerse: 5,
      });
      await waitFor(() => session.participantPositions.value.has("conn-1"));
      await flushPublishDebounce();
      mockMap.set.mockClear();

      session.followUser("conn-1");
      await waitFor(() => session.readingState.chapterNumber.value === 22);
      await flushPublishDebounce();
      expect(mockMap.set).not.toHaveBeenCalled();

      session.stopFollowing();
      // Still on the chapter follow opened. The lock from that move has to
      // be gone, or this publish — and a later return to it — is dropped.
      session.readingState.scrollToVerse.value = 8;
      await flushPublishDebounce();
      expect(mockMap.set).toHaveBeenCalledWith("bookId", "REV");
      expect(mockMap.set).toHaveBeenCalledWith("chapterNumber", 22);

      mockMap.set.mockClear();
      session.readingState.bookId.value = "EXO";
      session.readingState.chapterNumber.value = 3;
      await flushPublishDebounce();
      expect(mockMap.set).toHaveBeenCalledWith("bookId", "EXO");
      expect(mockMap.set).toHaveBeenCalledWith("chapterNumber", 3);

      mockMap.set.mockClear();
      session.readingState.bookId.value = "REV";
      session.readingState.chapterNumber.value = 22;
      await flushPublishDebounce();
      expect(mockMap.set).toHaveBeenCalledWith("bookId", "REV");
      expect(mockMap.set).toHaveBeenCalledWith("chapterNumber", 22);
    });

    it("publishes a return to the chapter follow locked after the reader leaves it", async () => {
      const session = await join();
      await connect(session, "conn-1", "user-1");
      publishPosition("conn-1", {
        bookId: "REV",
        chapterNumber: 22,
        firstVerse: 1,
        lastVerse: 5,
      });
      await waitFor(() => session.participantPositions.value.has("conn-1"));
      await flushPublishDebounce();
      mockMap.set.mockClear();

      session.followUser("conn-1");
      await waitFor(() => session.readingState.chapterNumber.value === 22);

      session.readingState.bookId.value = "EXO";
      session.readingState.chapterNumber.value = 3;
      await flushPublishDebounce();
      expect(session.follow.value?.status).toBe("paused");
      expect(mockMap.set).toHaveBeenCalledWith("chapterNumber", 3);

      mockMap.set.mockClear();
      session.readingState.bookId.value = "REV";
      session.readingState.chapterNumber.value = 22;
      await flushPublishDebounce();
      expect(mockMap.set).toHaveBeenCalledWith("bookId", "REV");
      expect(mockMap.set).toHaveBeenCalledWith("chapterNumber", 22);
    });

    it("keeps tracking the group's chapter while following, without jumping there", async () => {
      const session = await join();
      await connect(session, "conn-1", "user-1");
      publishPosition("conn-1", {
        bookId: "GEN",
        chapterNumber: 1,
        firstVerse: 1,
        lastVerse: 5,
      });
      await waitFor(() => session.participantPositions.value.has("conn-1"));
      session.followUser("conn-1");
      await waitFor(() => session.follow.value?.status === "active");

      const select = session.readingState.selectTranslationAndChapter as Mock;
      select.mockClear();
      mockMap.set("bookId", "JHN");
      mockMap.set("chapterNumber", 5);
      mockMap.emitChange();

      expect(session.groupPosition.value).toMatchObject({
        bookId: "JHN",
        chapterNumber: 5,
      });
      expect(session.readingState.bookId.value).toBe("GEN");
      expect(session.readingState.chapterNumber.value).toBe(1);
      expect(select).not.toHaveBeenCalled();

      session.stopFollowing();
      expect(session.readingState.bookId.value).toBe("GEN");
      expect(session.readingState.chapterNumber.value).toBe(1);
    });

    it("scrolls back when the leader's view shrinks past a hand-chosen verse", async () => {
      const session = await join();
      await connect(session, "conn-1", "user-1");
      publishPosition("conn-1", {
        bookId: "GEN",
        chapterNumber: 1,
        firstVerse: 10,
        lastVerse: 20,
      });
      await waitFor(() => session.participantPositions.value.has("conn-1"));
      session.followUser("conn-1");
      await waitFor(() => session.followScroll.value?.verse === 10);

      session.setFollowScrollGesture(true);
      session.readingState.visibleVerseRange.value = { first: 15, last: 18 };
      session.noteFollowScroll();
      expect(session.followAnchor.value).toBe(15);

      const token = session.followScroll.value?.token ?? 0;
      publishPosition("conn-1", {
        bookId: "GEN",
        chapterNumber: 1,
        firstVerse: 10,
        lastVerse: 13,
      });
      session.setFollowScrollGesture(false);

      await waitFor(() => session.followAnchor.value === 10);
      expect(session.follow.value?.status).toBe("active");
      expect(session.followScroll.value?.verse).toBe(10);
      expect(session.followScroll.value?.token ?? 0).toBeGreaterThan(token);
    });

    it("stays in follow when the leader's chapter fails to load, and retries the next one", async () => {
      const session = await join();
      await connect(session, "conn-1", "user-1");
      publishPosition("conn-1", {
        bookId: "REV",
        chapterNumber: 22,
        firstVerse: 1,
        lastVerse: 5,
      });
      await waitFor(() => session.participantPositions.value.has("conn-1"));

      const select = session.readingState.selectTranslationAndChapter as Mock;
      select.mockRejectedValueOnce(new Error("offline"));
      session.followUser("conn-1");
      await waitFor(() => select.mock.calls.length >= 1);
      await select.mock.results[0]?.value?.catch(() => undefined);

      // A later signal change for the same position must not look like the
      // reader scrolled away, and must not request the chapter again.
      publishPosition("conn-1", {
        bookId: "REV",
        chapterNumber: 22,
        firstVerse: 1,
        lastVerse: 5,
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(session.follow.value?.status).toBe("active");
      expect(session.readingState.bookId.value).toBe("GEN");
      expect(select.mock.calls.length).toBe(1);

      publishPosition("conn-1", {
        bookId: "EXO",
        chapterNumber: 4,
        firstVerse: 1,
        lastVerse: 3,
      });
      await waitFor(() => session.readingState.bookId.value === "EXO");
      expect(session.readingState.chapterNumber.value).toBe(4);
      expect(session.follow.value?.status).toBe("active");
    });

    it("lets anyone follow anyone until the host says otherwise", async () => {
      const session = await join();
      await connect(session, "conn-1", "user-1");
      expect(session.options.value.followMode).toBe("everyone");
      expect(session.followUser("conn-1")).toBe(true);
      expect(session.followUser("missing")).toBe(false);
      expect(session.followUser(os.connectionId)).toBe(false);

      session.updateOptions({
        followMode: "hosts-only",
        hostUserId: "host-user",
      });
      expect(session.follow.value).toBeNull();
      expect(session.followUser("conn-1")).toBe(false);

      await connect(session, "host-conn", "host-user");
      expect(session.followUser("host-conn")).toBe(true);

      session.stopFollowing();
      session.updateOptions({ coHostUserIds: ["user-1"] });
      expect(session.followUser("conn-1")).toBe(true);
    });

    it("follows the host on join when that policy is on, and not the host themselves", async () => {
      const session = await join();
      session.updateOptions({
        followMode: "auto-host",
        hostUserId: "host-user",
      });
      expect(session.follow.value).toBeNull();

      await connect(session, "host-conn", "host-user");
      await waitFor(() => session.follow.value?.connectionId === "host-conn");

      session.stopFollowing();
      expect(session.follow.value).toBeNull();
      await connect(session, "other-conn", "other-user");
      expect(session.follow.value).toBeNull();
    });

    it("does not auto-follow when the local user is the host", async () => {
      mockLoginManager.userId.value = "host-user";
      const session = await join();
      session.updateOptions({
        followMode: "auto-host",
        hostUserId: "host-user",
      });
      mockRemoteClients.emit({
        type: "client_connected",
        isSelf: true,
        client: { connectionId: os.connectionId, userId: "host-user" },
      });
      await waitFor(() =>
        session.connectedUsers.value.some((user) => user.isSelf)
      );
      expect(session.follow.value).toBeNull();
    });

    it("drops follow when the mode turns it off or the person leaves", async () => {
      const session = await join();
      await connect(session, "conn-1", "user-1");
      session.followUser("conn-1");
      expect(session.follow.value?.connectionId).toBe("conn-1");

      mockRemoteClients.emit({
        type: "client_disconnected",
        isSelf: false,
        client: { connectionId: "conn-1", userId: "user-1" },
      });
      await waitFor(() => session.connectedUsers.value.length === 0);
      expect(session.follow.value).toBeNull();

      await connect(session, "conn-1", "user-1");
      session.followUser("conn-1");
      session.updateOptions({ followMode: "off" });
      expect(session.follow.value).toBeNull();
      expect(session.followUser("conn-1")).toBe(false);
    });

    it("loads an unknown follow mode as everyone", async () => {
      mockOptionsMap = createMockSharedMap({ followMode: "sideways" });
      mockDocument.getMap.mockImplementation((name: string) => {
        if (name === "options") return mockOptionsMap;
        if (name === "decorations") return mockDecorationsMap;
        if (name === "user_profiles") return mockUserProfilesMap;
        if (name === "reading_positions") return mockReadingPositionsMap;
        if (name === "reading_extensions") return mockExtensionsMap;
        return mockMap;
      });

      const session = await join();
      expect(session.options.value.followMode).toBe("everyone");
    });
  });

  describe("shared audio playback", () => {
    const playing = {
      playing: true,
      bookId: "GEN",
      chapterNumber: 1,
      translationId: "BSB",
      position: 12.5,
      unit: "seconds" as const,
      verseNumber: null,
    };

    function manager() {
      return createSessionsManager(
        os,
        mockDataManager as any,
        mockLoginManager as any,
        mockHighlightsManager as any,
        i18n,
        discoverManager
      );
    }

    it("lets the host publish play and pause, and ignores an identical repeat", async () => {
      const session = await manager().createSession();

      const started = session.publishAudioPlayback(playing);
      expect(started).toMatchObject(playing);
      if (!started) throw new Error("expected a shared audio command");
      expect(started.id).toEqual(expect.any(String));
      expect(session.sharedAudio.value).toEqual(started);
      expect(mockAudioMap.set).toHaveBeenCalledWith("current", started);

      const paused = session.publishAudioPlayback({
        ...playing,
        playing: false,
        position: 20,
      });
      expect(paused).toMatchObject({
        playing: false,
        position: 20,
      });
      if (!paused) throw new Error("expected a shared audio command");
      expect(paused.id).not.toBe(started.id);

      mockAudioMap.set.mockClear();
      expect(
        session.publishAudioPlayback({
          ...playing,
          playing: false,
          position: 20,
        })
      ).toBe(paused);
      expect(mockAudioMap.set).not.toHaveBeenCalled();
    });

    it("lets the host clear shared audio", async () => {
      const session = await manager().createSession();
      session.publishAudioPlayback(playing);

      expect(session.publishAudioPlayback(null)).toBeNull();
      expect(session.sharedAudio.value).toBeNull();
      expect(mockAudioMap.delete).toHaveBeenCalledWith("current");

      mockAudioMap.delete.mockClear();
      expect(session.publishAudioPlayback(null)).toBeNull();
      expect(mockAudioMap.delete).not.toHaveBeenCalled();
    });

    it("ignores playback published by someone who is not the host or a co-host", async () => {
      mockOptionsMap.set("hostUserId", "someone-else");
      const session = await manager().joinSession("group-abc");

      expect(session.publishAudioPlayback(playing)).toBe(false);
      expect(mockAudioMap.set).not.toHaveBeenCalled();
      expect(session.sharedAudio.value).toBeNull();
    });

    it("lets a co-host publish playback", async () => {
      mockOptionsMap.set("hostUserId", "someone-else");
      mockOptionsMap.set("coHostUserIds", [os.connectionId]);
      const session = await manager().joinSession("group-abc");

      expect(session.publishAudioPlayback(playing)).toMatchObject({
        playing: true,
      });
    });

    it("loads audio that is already in the session and follows later changes", async () => {
      mockAudioMap = createMockSharedMap({
        current: { ...playing, updatedAtMs: 50, id: "host:4" },
      });
      const session = await manager().joinSession("group-abc");

      expect(session.sharedAudio.value).toMatchObject({
        playing: true,
        position: 12.5,
        id: "host:4",
      });

      mockAudioMap.setEmitOnSet(true);
      mockAudioMap.set("current", {
        ...playing,
        playing: false,
        position: 3,
        updatedAtMs: 80,
        id: "host:5",
      });

      expect(session.sharedAudio.value).toMatchObject({
        playing: false,
        position: 3,
        id: "host:5",
      });

      mockAudioMap.delete("current");
      expect(session.sharedAudio.value).toBeNull();
    });

    async function joinWithHostAudio() {
      const session = await manager().joinSession("group-abc");
      session.readingState.bookId.value = "GEN";
      session.readingState.chapterNumber.value = 1;
      mockAudioMap.setEmitOnSet(true);
      const play = (id: string, overrides: Record<string, unknown> = {}) =>
        mockAudioMap.set("current", {
          ...playing,
          updatedAtMs: Date.now(),
          id,
          fromConnectionId: "host-connection",
          ...overrides,
        });
      return { session, play };
    }

    it("offers the host's audio on the reader's chapter until they answer", async () => {
      const { session, play } = await joinWithHostAudio();
      expect(session.audioOffer.value).toBeNull();

      play("host:1");
      expect(session.audioOffer.value).toMatchObject({
        id: "host:1",
        fromConnectionId: "host-connection",
      });
      expect(session.isListeningAlong.value).toBe(false);

      session.listenAlong();
      expect(session.isListeningAlong.value).toBe(true);
      expect(session.audioOffer.value).toBeNull();

      // Following the host's next seek needs no new answer.
      play("host:2", { position: 40 });
      expect(session.audioOffer.value).toBeNull();
      expect(session.isListeningAlong.value).toBe(true);
    });

    it("offers audio the host has set up paused", async () => {
      const { session, play } = await joinWithHostAudio();

      play("host:1", { playing: false, position: 0 });

      expect(session.audioOffer.value).toMatchObject({
        id: "host:1",
        playing: false,
      });
    });

    it("does not offer another chapter's audio, or the reader's own", async () => {
      const { session, play } = await joinWithHostAudio();

      play("host:2", { bookId: "EXO", chapterNumber: 3 });
      expect(session.audioOffer.value).toBeNull();

      play("own:1", { fromConnectionId: os.connectionId });
      expect(session.audioOffer.value).toBeNull();
    });

    it("stays quiet about a chapter turned down, until the host stops and plays again", async () => {
      const { session, play } = await joinWithHostAudio();
      play("host:1");

      session.dismissAudioOffer();
      expect(session.audioOffer.value).toBeNull();
      play("host:2", { position: 30 });
      expect(session.audioOffer.value).toBeNull();

      mockAudioMap.delete("current");
      play("host:3");
      expect(session.audioOffer.value).toMatchObject({ id: "host:3" });
    });

    it("ends the audio session when the host stops, so everyone is asked again", async () => {
      const { session, play } = await joinWithHostAudio();
      play("host:1");
      session.listenAlong();
      session.listenOnOwn();

      mockAudioMap.delete("current");
      expect(session.isListeningAlong.value).toBe(false);
      expect(session.isListeningOnOwn.value).toBe(false);

      play("host:2");
      expect(session.audioOffer.value).toMatchObject({ id: "host:2" });
    });

    it("stops listening along without asking again for that chapter", async () => {
      const { session, play } = await joinWithHostAudio();
      play("host:1");
      session.listenAlong();

      session.stopListeningAlong();

      expect(session.isListeningAlong.value).toBe(false);
      expect(session.audioOffer.value).toBeNull();
    });

    it("tells everyone who is listening along, and stops when they do", async () => {
      const { session, play } = await joinWithHostAudio();
      play("host:1");

      session.listenAlong();
      expect(mockAudioListenersMap.get(os.connectionId)).toBe(true);

      session.stopListeningAlong();
      expect(mockAudioListenersMap.get(os.connectionId)).toBeUndefined();

      session.listenAlong();
      session.dispose();
      expect(mockAudioListenersMap.get(os.connectionId)).toBeUndefined();
    });

    it("drops this reader from the listeners when the host stops the audio", async () => {
      const { session, play } = await joinWithHostAudio();
      play("host:1");
      session.listenAlong();

      mockAudioMap.delete("current");

      expect(mockAudioListenersMap.get(os.connectionId)).toBeUndefined();
    });

    it("keeps a listener joined while the host only pauses", async () => {
      const { session, play } = await joinWithHostAudio();
      play("host:1");
      session.listenAlong();

      play("host:2", { playing: false, position: 20 });

      expect(session.isListeningAlong.value).toBe(true);
      expect(session.audioOffer.value).toBeNull();
    });

    it("goes off on its own only while listening along, and rejoins", async () => {
      const { session, play } = await joinWithHostAudio();
      play("host:1");

      session.listenOnOwn();
      expect(session.isListeningOnOwn.value).toBe(false);

      session.listenAlong();
      session.listenOnOwn();
      expect(session.isListeningOnOwn.value).toBe(true);
      expect(session.isListeningAlong.value).toBe(true);

      session.rejoinGroupAudio();
      expect(session.isListeningOnOwn.value).toBe(false);
      expect(session.isListeningAlong.value).toBe(true);
    });

    it("is no longer on its own once it stops listening along", async () => {
      const { session, play } = await joinWithHostAudio();
      play("host:1");
      session.listenAlong();
      session.listenOnOwn();

      session.stopListeningAlong();
      expect(session.isListeningOnOwn.value).toBe(false);

      session.listenAlong();
      expect(session.isListeningOnOwn.value).toBe(false);
    });

    it("shows the host who has joined, leaving out anyone who disconnected", async () => {
      const session = await manager().createSession();
      expect(session.publishAudioPlayback(playing)).not.toBe(false);
      expect(session.leadsSharedAudio.value).toBe(true);
      for (const connectionId of ["conn-ruth", "conn-boaz"]) {
        mockRemoteClients.emit({
          type: "client_connected",
          isSelf: false,
          client: { connectionId, userId: null },
        });
      }
      await waitFor(() => session.connectedUsers.value.length === 2);

      mockAudioListenersMap.setEmitOnSet(true);
      mockAudioListenersMap.set("conn-ruth", true);
      // Listening once, but no longer in the session.
      mockAudioListenersMap.set("conn-gone", true);

      expect(
        session.audioListeners.value.map((user) => user.connectionId)
      ).toEqual(["conn-ruth"]);

      mockAudioListenersMap.delete("conn-ruth");
      expect(session.audioListeners.value).toEqual([]);
    });

    it("does not count someone else's audio as this host's own", async () => {
      const { session, play } = await joinWithHostAudio();
      play("host:1");

      expect(session.leadsSharedAudio.value).toBe(false);
    });

    /** A server whose clock runs `offsetMs` ahead of this device's. */
    function answerTimeRequests(offsetMs: number) {
      let jitter = 0;
      sampleServerTimeMock.mockImplementation(async () => {
        jitter = (jitter + 3) % 7;
        const clientRequestTime = Date.now();
        const latency = 20 + jitter;
        return {
          clientRequestTime,
          serverReceiveTime: clientRequestTime + latency + offsetMs,
          serverTransmitTime: clientRequestTime + latency + offsetMs,
          currentTime: clientRequestTime + 2 * latency,
        };
      });
    }

    it("stamps shared audio with the server's time once the clock has synced", async () => {
      answerTimeRequests(90_000);
      const session = await manager().createSession();
      await waitFor(() => session.serverNow() !== null);
      expect(session.serverNow()! - Date.now()).toBeGreaterThan(89_900);
      expect(session.serverNow()! - Date.now()).toBeLessThan(90_100);

      const written = session.publishAudioPlayback(playing);

      expect(written).toMatchObject({ clock: "server" });
      if (!written) throw new Error("expected a shared audio command");
      expect(written.updatedAtMs - Date.now()).toBeGreaterThan(89_900);
      expect(mockAudioMap.set).toHaveBeenCalledWith("current", written);
    });

    it("stamps a scheduled start a moment ahead on the server's clock", async () => {
      answerTimeRequests(90_000);
      const session = await manager().createSession();
      await waitFor(() => session.serverNow() !== null);
      const startAt = session.serverNow()! + 1000;

      const written = session.publishAudioPlayback(playing, {
        atServerMs: startAt,
      });

      expect(written).toMatchObject({ updatedAtMs: startAt, clock: "server" });
    });

    it("can't schedule a start before the clock has synced, so starts now", async () => {
      const session = await manager().createSession();
      const before = Date.now();

      const written = session.publishAudioPlayback(playing, {
        atServerMs: before + 60_000,
      });

      if (!written) throw new Error("expected a shared audio command");
      expect(written.clock).toBeUndefined();
      expect(written.updatedAtMs).toBeLessThanOrEqual(Date.now());
    });

    it("stamps shared audio with this device's time until the clock has synced", async () => {
      const session = await manager().createSession();
      expect(session.serverNow()).toBeNull();

      const before = Date.now();
      const written = session.publishAudioPlayback(playing);

      if (!written) throw new Error("expected a shared audio command");
      expect(written.clock).toBeUndefined();
      expect(written.updatedAtMs).toBeGreaterThanOrEqual(before);
      expect(written.updatedAtMs).toBeLessThanOrEqual(Date.now());
    });

    it("reads which clock a command was stamped with", async () => {
      mockAudioMap = createMockSharedMap({
        current: {
          ...playing,
          updatedAtMs: 50,
          id: "host:server",
          clock: "server",
        },
      });
      const session = await manager().joinSession("group-abc");

      expect(session.sharedAudio.value?.clock).toBe("server");
    });

    it("doesn't ask the server for the time until a session opens", async () => {
      answerTimeRequests(0);
      const sessions = manager();
      expect(sampleServerTimeMock).not.toHaveBeenCalled();

      const session = await sessions.createSession();

      await waitFor(() => session.serverNow() !== null);
      expect(sampleServerTimeMock).toHaveBeenCalled();
    });

    /** Live presence with just this reader in it (and anyone in `others`). */
    async function presence(
      session: BibleReadingSession,
      others: string[] = []
    ) {
      mockRemoteClients.emit({
        type: "client_connected",
        isSelf: true,
        client: { connectionId: os.connectionId, userId: null },
      });
      for (const connectionId of others) {
        mockRemoteClients.emit({
          type: "client_connected",
          isSelf: false,
          client: { connectionId, userId: null },
        });
      }
      await waitFor(
        () => session.connectedUsers.value.length === others.length + 1
      );
    }

    /** Audio stored by a connection, like the host's before it reloaded. */
    function storedAudio(fromConnectionId: string, id = "old:1") {
      mockAudioMap.setEmitOnSet(true);
      mockAudioMap.set("current", {
        ...playing,
        updatedAtMs: Date.now(),
        id,
        fromConnectionId,
      });
    }

    it("doesn't offer audio whose writer has left the session", async () => {
      const { session } = await joinWithHostAudio();
      await presence(session, ["host-connection"]);
      storedAudio("host-connection");
      expect(session.audioOffer.value).not.toBeNull();

      mockRemoteClients.emit({
        type: "client_disconnected",
        isSelf: false,
        client: { connectionId: "host-connection", userId: null },
      });
      await waitFor(() => session.connectedUsers.value.length === 1);

      expect(session.audioOffer.value).toBeNull();
    });

    it("lets a host clear audio left playing by a connection that has gone", async () => {
      const session = await manager().createSession();
      await presence(session);
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        // Written by this host before it reloaded, as another connection.
        storedAudio("host-before-reload");
        expect(session.sharedAudio.value?.id).toBe("old:1");

        await vi.advanceTimersByTimeAsync(ABANDONED_AUDIO_GRACE_MS - 1);
        expect(session.sharedAudio.value).not.toBeNull();

        await vi.advanceTimersByTimeAsync(1);
        expect(session.sharedAudio.value).toBeNull();
        expect(mockAudioMap.get("current")).toBeUndefined();
      } finally {
        vi.useRealTimers();
      }
    });

    it("leaves audio alone whose writer comes back within the grace period", async () => {
      const session = await manager().createSession();
      await presence(session);
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        storedAudio("co-host-connection");
        await vi.advanceTimersByTimeAsync(ABANDONED_AUDIO_GRACE_MS / 2);
        mockRemoteClients.emit({
          type: "client_connected",
          isSelf: false,
          client: { connectionId: "co-host-connection", userId: null },
        });
        await vi.advanceTimersByTimeAsync(ABANDONED_AUDIO_GRACE_MS);

        expect(session.sharedAudio.value?.id).toBe("old:1");
      } finally {
        vi.useRealTimers();
      }
    });

    it("never has a guest clear someone else's audio", async () => {
      const { session } = await joinWithHostAudio();
      await presence(session);
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        storedAudio("host-connection");
        await vi.advanceTimersByTimeAsync(ABANDONED_AUDIO_GRACE_MS * 2);

        expect(session.sharedAudio.value?.id).toBe("old:1");
      } finally {
        vi.useRealTimers();
      }
    });

    it("stamps the host's connection on what it publishes", async () => {
      const session = await manager().createSession();

      expect(session.publishAudioPlayback(playing)).toMatchObject({
        fromConnectionId: os.connectionId,
      });
    });

    it("ignores a shared audio value it cannot read", async () => {
      const session = await manager().createSession();
      session.publishAudioPlayback(playing);
      mockAudioMap.setEmitOnSet(true);

      mockAudioMap.set("current", { playing: "yes" });

      expect(session.sharedAudio.value).toMatchObject({ playing: true });
      expect(session.sharedAudio.value?.id).toEqual(expect.any(String));
    });

    it("gives a new id after a stop, and again when playback restarts at its old position", async () => {
      const session = await manager().createSession();
      vi.useFakeTimers();
      vi.setSystemTime(1_000_000);
      try {
        const started = session.publishAudioPlayback({
          ...playing,
          position: 0,
        });
        if (!started) throw new Error("expected a shared audio command");
        vi.advanceTimersByTime(100);
        expect(session.publishAudioPlayback({ ...playing, position: 0 })).toBe(
          started
        );

        vi.advanceTimersByTime(2 * 60 * 1000);
        const restarted = session.publishAudioPlayback({
          ...playing,
          position: 0,
        });
        if (!restarted) throw new Error("expected a shared audio command");
        expect(restarted).not.toBe(started);
        expect(restarted.id).not.toBe(started.id);

        expect(session.publishAudioPlayback(null)).toBeNull();
        const again = session.publishAudioPlayback({
          ...playing,
          position: 0,
        });
        if (!again) throw new Error("expected a shared audio command");
        expect(again.id).not.toBe(restarted.id);
        expect(session.sharedAudio.value).toEqual(again);
      } finally {
        vi.useRealTimers();
      }
    });

    it("publishes when the verse changes even if the clock position does not", async () => {
      const session = await manager().createSession();
      const started = session.publishAudioPlayback(playing);
      const moved = session.publishAudioPlayback({
        ...playing,
        verseNumber: 3,
      });
      if (!started || !moved) {
        throw new Error("expected a shared audio command");
      }
      expect(moved.id).not.toBe(started.id);
      expect(session.sharedAudio.value?.verseNumber).toBe(3);
    });

    it("reads an audio change that arrived while the first chapter was loading", async () => {
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let selectStarted: Promise<unknown> | null = null;
      (createBibleReadingState as Mock).mockImplementation(() => {
        const state = createMockReadingState();
        const select = state.selectTranslationAndChapter;
        state.selectTranslationAndChapter = vi.fn(
          async (...args: unknown[]) => {
            const pending = gate.then(() => select(...args));
            selectStarted = pending;
            return pending;
          }
        );
        return state;
      });

      mockMap = createMockSharedMap({
        translationId: "BSB",
        bookId: "GEN",
        chapterNumber: 1,
      });
      mockAudioMap = createMockSharedMap({
        current: { ...playing, updatedAtMs: 10, id: "host:1" },
      });

      const joining = manager().joinSession("group-abc");
      await vi.waitFor(() => {
        expect(selectStarted).not.toBeNull();
      });

      mockAudioMap.set("current", {
        ...playing,
        playing: false,
        position: 4,
        verseNumber: 2,
        updatedAtMs: 20,
        id: "host:2",
      });
      release();

      const session = await joining;
      expect(session.sharedAudio.value).toMatchObject({
        id: "host:2",
        playing: false,
        verseNumber: 2,
      });
    });
  });
});

describe("sharedAudioClockNow", () => {
  const command: SharedAudioPlayback = {
    playing: true,
    bookId: "GEN",
    chapterNumber: 1,
    translationId: "BSB",
    position: 0,
    unit: "seconds",
    verseNumber: null,
    updatedAtMs: 0,
    id: "a",
  };

  it("reads a server-stamped command against the server's time", () => {
    expect(sharedAudioClockNow({ ...command, clock: "server" }, 123_456)).toBe(
      123_456
    );
  });

  it("reads a device-stamped command against this device's clock", () => {
    const before = Date.now();
    const now = sharedAudioClockNow(command, 123_456);
    expect(now).toBeGreaterThanOrEqual(before);
    expect(now).toBeLessThanOrEqual(Date.now());
  });

  it("falls back to this device's clock while its own hasn't synced", () => {
    const before = Date.now();
    const now = sharedAudioClockNow({ ...command, clock: "server" }, null);
    expect(now).toBeGreaterThanOrEqual(before);
  });
});
