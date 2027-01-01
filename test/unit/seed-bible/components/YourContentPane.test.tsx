import type { Mock } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { signal, type Signal } from "@preact/signals";
import { YourContentPane } from "@packages/seed-bible/seed-bible/components/YourContentPane/YourContentPane";
import {
  AppConfigProvider,
  DEFAULT_APP_CONFIG,
  type AppConfig,
} from "@packages/seed-bible/seed-bible/app/appConfig";
import { highlightKey } from "@packages/seed-bible/seed-bible/managers/YourContentManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import type { Annotation } from "@packages/seed-bible/seed-bible/managers/AnnotationsManager";
import type { StoredHighlight } from "@packages/seed-bible/seed-bible/managers/HighlightsManager";
import type {
  PlaylistSave,
  Save,
} from "@packages/seed-bible/seed-bible/managers/SavesManager";
import {
  createBookmarksManager,
  type Bookmark,
  type BookmarksManager,
  type BookmarksPayload,
} from "@packages/seed-bible/seed-bible/managers/BookmarksManager";
import { createInMemoryRecordStore } from "@packages/seed-bible/seed-bible/managers/OfflineRecordStore";
import type { CasualOSManager } from "@packages/seed-bible/seed-bible/managers/OsManager";
import type { LoginManager } from "@packages/seed-bible/seed-bible/managers/LoginManager";
import type { Playlist } from "@packages/seed-bible/seed-bible/managers/PlaylistManager";
import type {
  ContentList,
  ContentLoadStatus,
  ContentSource,
} from "@packages/seed-bible/seed-bible/managers/YourContentManager";
import type { GalleryPhoto } from "@packages/seed-bible/seed-bible/managers/UserGalleryManager";
import { createPublishedExtensionsManager } from "@packages/seed-bible/seed-bible/managers/PublishedExtensionsManager";
import type { SeedBibleCustomization } from "@packages/seed-bible/seed-bible/managers/CustomizationsManager";
import type { Translation } from "@packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";
import { LIGHT_THEME } from "@packages/seed-bible/seed-bible/managers/ThemeManager";
import {
  createReadingPlan,
  createReadingPlanProgress,
  type ReadingPlan,
  type ReadingPlanProgress,
} from "@packages/seed-bible/seed-bible/managers/ReadingPlansManager";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});

function annotation(id: string, html: string, verse = 1): Annotation {
  return {
    id,
    bookId: "GEN",
    chapterNumber: 1,
    verseNumber: verse,
    data: { type: "comment", html, createdAtMs: 1762041600000 },
  } as unknown as Annotation;
}

function highlight(
  bookId: string,
  colorId = "green",
  chapterNumber = 1,
  verse: number | [number, number] = 1
): StoredHighlight {
  return {
    translationId: "BSB",
    bookId,
    chapterNumber,
    highlight: { colorId, verse },
  };
}

function save(id: string, verse?: number): Save {
  return {
    id,
    translationId: "BSB",
    bookId: "PSA",
    chapterNumber: 23,
    verse,
    createdAt: 1761998400000, // Noon UTC, so it reads Nov 1 in every timezone from UTC-11 to UTC+11.
    categories: ["My Saves"],
  } as unknown as Save;
}

function playlist(id: string, title: string, items = 3): Playlist {
  return {
    id,
    recordName: "rec",
    authorUserId: "user-1",
    title,
    description: null,
    items: Array.from({ length: items }, () => ({ type: "text", text: "x" })),
    createdAtMs: 1761868800000,
    updatedAtMs: 1761868800000,
  } as unknown as Playlist;
}

const PLAN_CREATED_MS = 1761868800000;

/**
 * A plan of the user's own, one chapter to read per session. Built with the
 * real factory so it is a plan the calendar maths accept.
 */
function readingPlan(
  address: string,
  title: string | null,
  options: {
    status?: "draft" | "complete";
    sessions?: number;
    description?: string | null;
    createdAtMs?: number;
  } = {}
): ReadingPlan {
  return createReadingPlan(
    "user-1",
    "user-1",
    address,
    options.createdAtMs ?? PLAN_CREATED_MS,
    {
      title,
      description: options.description ?? null,
      status: options.status,
      sessions: Array.from({ length: options.sessions ?? 0 }, (_, i) => ({
        id: `${address}-session-${i + 1}`,
        readings: [
          {
            id: `${address}-reading-${i + 1}`,
            item: {
              type: "bible-verse",
              ref: { bookId: "GEN", chapter: i + 1 },
            },
          },
        ],
      })),
    }
  );
}

/** Progress for a plan the user started the day it was made and has not read from. */
function startedProgress(plan: ReadingPlan): ReadingPlanProgress {
  return createReadingPlanProgress(
    plan,
    "user-1",
    `${plan.address}-progress`,
    PLAN_CREATED_MS
  );
}

/** Progress on a plan with its first `done` sessions read. */
function progressWithSessionsDone(
  plan: ReadingPlan,
  done: number,
  options: { selfPaced?: boolean } = {}
): ReadingPlanProgress {
  const progress = createReadingPlanProgress(
    plan,
    "user-1",
    `${plan.address}-progress`,
    PLAN_CREATED_MS,
    options
  );
  return {
    ...progress,
    sessions: plan.sessions.slice(0, done).map((session, i) => ({
      sessionId: session.id,
      completedReadingIds: session.readings.map((r) => r.id),
      partialChapters: [],
      completedAtMs: PLAN_CREATED_MS + (i + 1) * 1000,
    })),
  };
}

function bookmark(
  id: string,
  name: string,
  overrides: Partial<Bookmark> = {}
): Bookmark {
  return {
    id,
    name,
    colorId: "blue",
    translationId: "BSB",
    bookId: "JHN",
    chapterNumber: 3,
    createdAt: 1761955200000,
    updatedAt: 1761955200000,
    ...overrides,
  };
}

interface StateOptions {
  /** Records under `extension-sets/` in the user's record. */
  publishedSets?: { address: string; data: unknown }[];
  /** Holds the published-extensions listing until `releasePublishedList`. */
  holdPublishedList?: boolean;
  /** Makes listing the published extensions fail. */
  publishedListError?: Error;
  /** Makes erasing a published set fail with this error code. */
  publishedEraseError?: string;
  annotations?: Annotation[];
  highlights?: StoredHighlight[];
  saves?: Save[];
  playlistSaves?: PlaylistSave[];
  /** Ids of saved playlists whose playlist was found deleted. */
  unavailablePlaylistSaves?: string[];
  /** The save folders, in order. Defaults to just "My Saves". */
  saveCategories?: string[];
  /** The bookmarks the records server holds when the screen's user signs in. */
  bookmarks?: Bookmark[];
  /** How many reads of the bookmarks record fail with a server error first. */
  bookmarkReadFailures?: number;
  /** Holds every read of the bookmarks record until `releaseBookmarkReads`. */
  holdBookmarkReads?: boolean;
  /** Makes every write of the bookmarks record fail. */
  bookmarkWriteError?: Error;
  playlists?: Playlist[];
  photos?: GalleryPhoto[];
  privatePhotos?: GalleryPhoto[];
  privatePhotosStatus?: "loading" | "ready" | "failed";
  customizations?: SeedBibleCustomization[];
  /** `null` for a signed-out reader. */
  userId?: string | null;
  /** Profile names by user id, as the records server would return them. */
  profileNames?: Record<string, string>;
  /**
   * A chapter's visible notes once loaded, or null when they couldn't all be
   * read. Defaults to null.
   */
  visibleChapterNotes?: Annotation[] | null;
  unhighlightError?: Error;
  /** Verse wording per highlight key, as the manager would have read it back. */
  highlightVerseText?: Record<string, string>;
  isReadingHighlightVerseText?: boolean;
  status?: ContentLoadStatus;
  /** Where the loaded annotations and highlights came from. */
  source?: ContentSource;
  /** The lists that couldn't be read while the other one could. */
  failedLists?: ContentList[];
  /** Makes the server delete fail, so the optimistic removal has to roll back. */
  deleteError?: Error;
  /** Replies the server fails to delete after deleting their note. */
  /** Full plans; the screen reads them as the list and as the loaded plans. */
  readingPlans?: ReadingPlan[];
  readingPlanProgresses?: ReadingPlanProgress[];
  /** Plans whose contents have loaded; defaults to every plan in `readingPlans`. */
  fullReadingPlans?: ReadingPlan[];
  /** Makes deleting a plan fail, so the screen has to say so. */
  deleteReadingPlanError?: Error;
  /** Makes deleting a customization fail, so the screen has to say so. */
  removeCustomizationError?: Error;
  /** The customization open in the editor, if any. */
  editingCustomization?: SeedBibleCustomization;
  /** Translations whose book lists are already loaded. */
  translations?: Translation[];
  /** Translations the server has, whose book lists load when asked for. */
  serverTranslations?: Translation[];
  /** Book names in a translation's own language, by translation id then book id. */
  bookNamesByTranslation?: Record<string, Record<string, string>>;
}

/** Renders the modal the screen last asked to open, as the modal host would. */
function renderOpenedModal(openModal: ReturnType<typeof vi.fn>) {
  const modal = openModal.mock.calls.at(-1)![0] as {
    content: () => preact.ComponentChildren;
  };
  const dialog = document.createElement("div");
  act(() => render(<>{modal.content()}</>, dialog));
  return dialog;
}

/** Presses a confirmation's Delete button and waits for the delete to settle. */
async function confirmDelete(dialog: HTMLElement) {
  await act(async () => {
    dialog
      .querySelector<HTMLButtonElement>(".sb-session-settings-end")!
      .click();
  });
}

/**
 * A real in-memory store whose saves can be made to fail, the way a full or
 * blocked device storage does.
 */
function bookmarksDeviceStore() {
  const store = createInMemoryRecordStore<BookmarksPayload>();
  let saveError: Error | null = null;
  return {
    store: {
      ...store,
      update: async (...args: Parameters<typeof store.update>) => {
        if (saveError) throw saveError;
        return store.update(...args);
      },
    },
    failSaves: (error: Error) => {
      saveError = error;
    },
  };
}

/**
 * Every bookmarks manager a test made, so their sync managers (and any retry
 * timer a failed upload started) are stopped before the next test.
 */
const bookmarkManagers: BookmarksManager[] = [];

function createState(options: StateOptions = {}) {
  const load = vi.fn(async () => {});
  const removeAnnotation = vi.fn(() => {});
  const restoreAnnotation = vi.fn(() => {});
  const removeSave = vi.fn(async (_id: string) => {});
  const removeSaveFromCategory = vi.fn(
    async (_id: string, _categoryName: string) => {}
  );
  const login = {
    userId: signal(options.userId === undefined ? "user-1" : options.userId),
    login: vi.fn(async () => undefined),
    getUserProfile: vi.fn(async (userId: string) => ({
      name: options.profileNames?.[userId],
    })),
  };
  // Bookmarks run on the real manager; the records server under it is the
  // one boundary faked.
  let savedBookmarks: Bookmark[] | null = options.bookmarks ?? null;
  let bookmarkReadFailures = options.bookmarkReadFailures ?? 0;
  let releaseBookmarkReads = () => {};
  const bookmarkReadsReleased = options.holdBookmarkReads
    ? new Promise<void>((resolve) => {
        releaseBookmarkReads = resolve;
      })
    : Promise.resolve();
  const getBookmarksRecord = vi.fn(async () => {
    await bookmarkReadsReleased;
    if (bookmarkReadFailures > 0) {
      bookmarkReadFailures--;
      return {
        success: false,
        errorCode: "server_error",
        errorMessage: "Server error",
      };
    }
    return savedBookmarks
      ? { success: true, data: { bookmarks: savedBookmarks } }
      : {
          success: false,
          errorCode: "data_not_found",
          errorMessage: "Data not found",
        };
  });
  const writeBookmarksRecord = vi.fn(
    async (
      _userId: string,
      _address: string,
      data: { bookmarks: Bookmark[] }
    ) => {
      if (options.bookmarkWriteError) {
        throw options.bookmarkWriteError;
      }
      savedBookmarks = data.bookmarks;
      return { success: true };
    }
  );
  const deviceStore = bookmarksDeviceStore();
  const bookmarks = createBookmarksManager(
    {
      getData: getBookmarksRecord,
      recordData: writeBookmarksRecord,
    } as unknown as CasualOSManager,
    login as unknown as LoginManager,
    { store: deviceStore.store }
  );
  bookmarkManagers.push(bookmarks);
  const closeModal = vi.fn();
  const removeHighlight = vi.fn((_highlight: StoredHighlight) => {});
  const highlightVerseText = signal<ReadonlyMap<string, string>>(
    new Map(Object.entries(options.highlightVerseText ?? {}))
  );
  const isReadingHighlightVerseText = signal(
    options.isReadingHighlightVerseText ?? false
  );
  const readHighlightVerseText = vi.fn(async () => {});
  const restoreHighlight = vi.fn((_highlight: StoredHighlight) => {});
  const unhighlightVerse = vi.fn(async () => {
    if (options.unhighlightError) {
      throw options.unhighlightError;
    }
  });
  const deleteAnnotationAndRefresh = vi.fn(async (_annotation: Annotation) => {
    if (options.deleteError) {
      throw options.deleteError;
    }
  });
  const deleteReadingPlan = vi.fn(async (_plan: unknown) => {
    if (options.deleteReadingPlanError) {
      throw options.deleteReadingPlanError;
    }
  });
  const openModal = vi.fn();
  const toast = vi.fn();
  const query = signal("");
  const filter = signal("all");
  const syncPhotos = vi.fn(async () => {});
  const loadCustomizations = vi.fn(async () => {});
  const booksOf = (translation: Translation) => ({
    translation,
    books: Object.entries(
      options.bookNamesByTranslation?.[translation.id] ?? {}
    ).map(([id, name]) => ({ id, name })),
  });
  const translationBooks = signal(
    new Map(
      (options.translations ?? []).map((translation) => [
        translation.id,
        booksOf(translation),
      ])
    )
  );
  // Like the real manager: loading a translation's book list caches it.
  const getTranslationBooks = vi.fn(async (translationId: string) => {
    const found = options.serverTranslations?.find(
      (translation) => translation.id === translationId
    );
    if (!found) throw new Error("not found");
    translationBooks.value = new Map(translationBooks.value).set(
      translationId,
      booksOf(found)
    );
    return booksOf(found);
  });
  const editingCustomization = signal(options.editingCustomization ?? null);
  // As the manager does: deleting the one being edited clears the draft.
  const removeCustomization = vi.fn(async (id: string) => {
    if (options.removeCustomizationError) {
      throw options.removeCustomizationError;
    }
    if (editingCustomization.value?.id === id) {
      editingCustomization.value = null;
    }
  });
  const closePane = vi.fn();
  // Published extensions run on the real manager, with the records server
  // faked under it.
  let releasePublishedList = () => {};
  const publishedListReleased = options.holdPublishedList
    ? new Promise<void>((resolve) => {
        releasePublishedList = resolve;
      })
    : Promise.resolve();
  const listDataWithPrefix = vi.fn(async () => {
    if (options.holdPublishedList) await publishedListReleased;
    if (options.publishedListError) throw options.publishedListError;
    return options.publishedSets ?? [];
  });
  const syncPrivatePhotos = vi.fn(async () => {});
  const eraseData = vi.fn(async () =>
    options.publishedEraseError
      ? { success: false, errorCode: options.publishedEraseError }
      : { success: true }
  );
  const eraseFile = vi.fn(async () => ({ success: true }));
  const publishedExtensions = createPublishedExtensionsManager({
    os: { listDataWithPrefix, eraseData, eraseFile } as never,
    login: login as unknown as LoginManager,
    navigation: {
      basePath: "",
      currentUrl: signal(new URL("https://seedbible.org/")),
    } as never,
    recordsEndpoint: "https://records.example.com",
  });

  const state = {
    publishedExtensions,
    yourContent: {
      query,
      filter,
      annotations: signal(options.annotations ?? []),
      highlights: signal(options.highlights ?? []),
      status: signal(options.status ?? "ready"),
      source: signal(options.source ?? "account"),
      failedLists: signal(new Set(options.failedLists ?? [])),
      load,
      removeAnnotation,
      restoreAnnotation,
      resetFilters: vi.fn(() => {}),
      removeHighlight,
      restoreHighlight,
      highlightVerseText,
      isReadingHighlightVerseText,
      readHighlightVerseText,
    },
    highlights: { unhighlightVerse },
    login,
    gallery: {
      photos: signal(options.photos ?? []),
      syncPhotos,
      privatePhotos: signal(options.privatePhotos ?? []),
      privatePhotosStatus: signal(options.privatePhotosStatus ?? "ready"),
      syncPrivatePhotos,
    },
    customizations: {
      customizations: signal(options.customizations ?? []),
      load: loadCustomizations,
      remove: removeCustomization,
      editingCustomization,
      resolveEditingVariantTheme: () => LIGHT_THEME,
      getPreviewVariant: (c: SeedBibleCustomization) => c.variants[0],
      getShareLink: (c: SeedBibleCustomization) =>
        `https://example.com/?customization=${c.id}`,
    },
    bibleData: {
      availableTranslations: signal([]),
      translationBooks,
      getTranslationBooks,
    },
    saves: {
      saves: signal(options.saves ?? []),
      playlistSaves: signal(options.playlistSaves ?? []),
      categories: signal(
        (options.saveCategories ?? ["My Saves"]).map((name) => ({ name }))
      ),
      expandedCategories: signal([]),
      removeSave: removeSave,
      removeSaveFromCategory,
      checkPlaylistSave: vi.fn(),
      isPlaylistSaveUnavailable: (id: string) =>
        (options.unavailablePlaylistSaves ?? []).includes(id),
    },
    bookmarks,
    playlists: {
      userPlaylists: signal(options.playlists ?? []),
      startPlaying: vi.fn(),
      editPlaylist: vi.fn(),
      getPlaylistUrl: vi.fn(() => "https://example.com/playlist"),
      deletePlaylist: vi.fn(async () => {}),
    },
    modals: { openModal, closeModal },
    app: {
      toast,
      isMinimalEmbed: signal(false),
      isMobile: signal(false),
      siteName: signal(""),
    },
    annotations: {
      deleteAnnotationAndRefresh,
      loadVisibleAnnotationsForChapter: vi.fn(
        async () => options.visibleChapterNotes ?? null
      ),
    },
    readingPlans: {
      userReadingPlans: signal(options.readingPlans ?? []),
      fullReadingPlans: signal(
        options.fullReadingPlans ?? options.readingPlans ?? []
      ),
      userReadingPlanProgresses: signal(options.readingPlanProgresses ?? []),
      deleteReadingPlan,
    },
    today: {
      bookNames: signal(
        new Map([
          ["GEN", "Genesis"],
          ["JHN", "John"],
          ["PSA", "Psalm"],
        ])
      ),
      // No verse text in these tests: the cards fall back to the reference,
      // which is what a chapter that isn't downloaded does in the app too.
      getVerseText: vi.fn(async () => undefined),
      getDefaultTranslation: () => "BSB",
    },
    panes: { closePane },
    customizationEditorBack: signal(null),
  } as unknown as SeedBibleState;

  return {
    state,
    closePane,
    removeSave,
    removeSaveFromCategory,
    getBookmarksRecord,
    releaseBookmarkReads: () => releaseBookmarkReads(),
    /** What the records server holds now: the last list written, or the first. */
    savedBookmarks: () => savedBookmarks,
    /** Makes every later save of bookmarks to the device fail. */
    failDeviceSaves: deviceStore.failSaves,
    closeModal,
    readHighlightVerseText,
    highlightVerseText,
    removeHighlight,
    restoreHighlight,
    unhighlightVerse,
    load,
    removeAnnotation,
    restoreAnnotation,
    deleteAnnotationAndRefresh,
    deleteReadingPlan,
    openModal,
    toast,
    query,
    filter,
    syncPhotos,
    syncPrivatePhotos,
    listDataWithPrefix,
    releasePublishedList: () => releasePublishedList(),
    eraseData,
    eraseFile,
    loadCustomizations,
    removeCustomization,
    getTranslationBooks,
  };
}

function customization(id: string, name: string): SeedBibleCustomization {
  return {
    id,
    name,
    variants: [{ id: `${id}-light`, name: "Light", base: "light" }],
    defaultVariantId: `${id}-light`,
    createdAt: 1_762_041_600_000,
    updatedAt: 1_762_041_600_000,
    extensionSettings: {},
    extensionSettingDefaults: {},
    extensionSensitiveProxies: {},
  } as unknown as SeedBibleCustomization;
}

/** A set as `seed-bible-extension-scripts publish` writes it. */
function publishedSet(id: string, title: string, description = "") {
  return {
    address: `extension-sets/${id}`,
    data: {
      id,
      extensions: [
        {
          url: `https://files.example.com/${id}.js`,
          meta: {
            id,
            version: "1.2.0",
            translations: { en: { title, description } },
          },
        },
      ],
    },
  };
}

function photo(
  id: string,
  overrides: Partial<GalleryPhoto> = {}
): GalleryPhoto {
  return {
    id,
    url: `https://example.com/${id}.jpg`,
    createdAtMs: 1_762_041_600_000,
    ...overrides,
  };
}

describe("YourContentPane", () => {
  let container: HTMLDivElement;
  let onOpenPassage: Mock<(target: unknown) => void>;
  let onOpenAnnotationThread: Mock<(annotation: unknown) => void>;
  let onPlayPlaylist: Mock<(playlist: unknown) => void>;
  let onOpenSavedPlaylist: Mock<(save: unknown) => void>;
  let onEditPlaylist: Mock<(playlist: unknown) => void>;
  let onEditAnnotation: Mock<(annotation: unknown) => void>;
  let onCreatePlaylist: Mock<() => void>;
  let onOpenReadingPlan: Mock<(plan: unknown) => void>;
  let onEditReadingPlan: Mock<(plan: unknown) => void>;
  let onCreateReadingPlan: Mock<() => void>;
  let onEditCustomization: Mock<(customizationId: string) => void>;
  let onCreateCustomization: Mock<() => void>;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    onOpenPassage = vi.fn((_target: unknown) => {});
    onOpenAnnotationThread = vi.fn((_annotation: unknown) => {});
    onPlayPlaylist = vi.fn((_playlist: unknown) => {});
    onOpenSavedPlaylist = vi.fn((_save: unknown) => {});
    onEditPlaylist = vi.fn((_playlist: unknown) => {});
    onEditAnnotation = vi.fn((_annotation: unknown) => {});
    onCreatePlaylist = vi.fn(() => {});
    onOpenReadingPlan = vi.fn((_plan: unknown) => {});
    onEditReadingPlan = vi.fn((_plan: unknown) => {});
    onCreateReadingPlan = vi.fn(() => {});
    onEditCustomization = vi.fn((_customizationId: string) => {});
    onCreateCustomization = vi.fn(() => {});
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    for (const manager of bookmarkManagers.splice(0)) {
      manager.sync.dispose();
    }
  });

  function renderPane(state: SeedBibleState, config?: AppConfig) {
    const pane = (
      <YourContentPane
        state={state}
        onOpenPassage={onOpenPassage}
        onOpenAnnotationThread={onOpenAnnotationThread}
        onPlayPlaylist={onPlayPlaylist}
        onOpenSavedPlaylist={onOpenSavedPlaylist}
        onEditPlaylist={onEditPlaylist}
        onEditAnnotation={onEditAnnotation}
        onCreatePlaylist={onCreatePlaylist}
        onOpenReadingPlan={onOpenReadingPlan}
        onEditReadingPlan={onEditReadingPlan}
        onCreateReadingPlan={onCreateReadingPlan}
        onEditCustomization={onEditCustomization}
        onCreateCustomization={onCreateCustomization}
      />
    );
    act(() => {
      render(
        config ? (
          <AppConfigProvider value={config}>{pane}</AppConfigProvider>
        ) : (
          pane
        ),
        container
      );
    });
  }

  /**
   * Renders once the bookmarks manager has finished its sign-in load, so the
   * stored bookmarks are on screen from the first frame.
   */
  async function renderWithBookmarks(state: SeedBibleState) {
    await act(async () => {
      await state.bookmarks.ensureLoaded();
    });
    renderPane(state);
  }

  const sectionTitles = () =>
    Array.from(container.querySelectorAll(".sb-content-section-title")).map(
      (el) => el.textContent
    );

  // Forced, not just asked for: a verse highlighted or annotated in the
  // reader after the first visit would otherwise never appear here, because
  // an already-loaded manager skips an unforced load.
  it("refreshes the content when it opens", () => {
    const { state, load } = createState();
    renderPane(state);

    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith({ force: true });
  });

  it("clears the search with the ×, which shows only once something is typed", () => {
    const { state, query } = createState();
    renderPane(state);
    const clear = () =>
      container.querySelector<HTMLButtonElement>(
        'button[aria-label="Clear search"]'
      );
    expect(clear()).toBeNull();

    act(() => {
      query.value = "psalm";
    });
    act(() => clear()!.click());

    expect(query.value).toBe("");
    expect(clear()).toBeNull();
    expect(document.activeElement).toBe(
      container.querySelector(".sb-content-search input")
    );
  });

  it("shows every section that has something in it", async () => {
    const { state } = createState({
      annotations: [annotation("a", "<p>note</p>")],
      highlights: [highlight("JHN")],
      saves: [save("b1")],
      bookmarks: [bookmark("bm1", "Reading plan")],
      playlists: [playlist("p1", "Morning devotions")],
      readingPlans: [readingPlan("plan-1", "Psalms in a month")],
      customizations: [customization("c1", "Grace Church")],
      photos: [photo("i1")],
    });
    await renderWithBookmarks(state);

    expect(sectionTitles()).toEqual([
      "Annotations",
      "Highlights",
      "Bookmarks",
      "Saves",
      "Playlists",
      "Reading plans",
      "Branding",
      "Images",
    ]);
  });

  describe("branding", () => {
    const cardTitles = () =>
      Array.from(container.querySelectorAll(".sb-cz-card-title")).map(
        (el) => el.textContent
      );

    it("loads the user's customizations when it opens", () => {
      const { state, loadCustomizations } = createState();
      renderPane(state);

      expect(loadCustomizations).toHaveBeenCalledTimes(1);
    });

    it("does not load or show branding for a signed-out reader", () => {
      const { state, loadCustomizations } = createState({
        userId: null,
        customizations: [customization("c1", "Grace Church")],
      });
      renderPane(state);

      expect(loadCustomizations).not.toHaveBeenCalled();
      expect(sectionTitles()).not.toContain("Branding");
    });

    it("previews the first few customizations until See all", () => {
      const { state, filter } = createState({
        customizations: [
          customization("c1", "Grace Church"),
          customization("c2", "Youth group"),
          customization("c3", "Small group"),
          customization("c4", "Family"),
        ],
      });
      renderPane(state);

      expect(cardTitles()).toEqual([
        "Grace Church",
        "Youth group",
        "Small group",
      ]);

      act(() => {
        (
          container.querySelector(".sb-content-see-all") as HTMLButtonElement
        ).click();
      });

      expect(filter.value).toBe("branding");
      expect(cardTitles()).toHaveLength(4);
    });

    it("opens a customization in its editor when its card is clicked", () => {
      const { state } = createState({
        customizations: [customization("c1", "Grace Church")],
      });
      renderPane(state);

      act(() => {
        (
          container.querySelector(".sb-cz-card-open") as HTMLButtonElement
        ).click();
      });

      expect(onEditCustomization).toHaveBeenCalledWith("c1");
    });

    it("matches a search against the customization's name", () => {
      const { state, query } = createState({
        customizations: [
          customization("c1", "Grace Church"),
          customization("c2", "Youth group"),
        ],
      });
      query.value = "youth";
      renderPane(state);

      expect(cardTitles()).toEqual(["Youth group"]);
    });

    /** Opens a card's menu, which portals into `document.body`. */
    const openCardMenu = () => {
      act(() => {
        container
          .querySelector<HTMLButtonElement>(".sb-cz-card-menu button")!
          .dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      return Array.from(
        document.body.querySelectorAll<HTMLElement>(".sb-context-menu-item")
      );
    };

    /** Picks Delete from the card's menu and renders the confirmation. */
    const chooseDelete = (openModal: ReturnType<typeof vi.fn>) => {
      const remove = openCardMenu().find((item) =>
        item.textContent?.includes("Delete")
      );
      if (!remove) throw new Error("Delete was not in the menu.");
      act(() => {
        remove.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      expect(openModal).toHaveBeenCalledTimes(1);
      const modal = openModal.mock.calls[0]![0] as {
        content: () => preact.ComponentChildren;
      };
      const dialog = document.createElement("div");
      act(() => render(<>{modal.content()}</>, dialog));
      return dialog;
    };

    const confirm = async (dialog: HTMLElement) => {
      await act(async () => {
        dialog
          .querySelector<HTMLButtonElement>(".sb-session-settings-end")!
          .click();
      });
    };

    it("offers share and delete in a customization's menu", () => {
      const { state } = createState({
        customizations: [customization("c1", "Grace Church")],
      });
      renderPane(state);

      expect(
        openCardMenu().map(
          (item) =>
            item.querySelector(".sb-context-menu-item-icon")?.textContent
        )
      ).toEqual(["share", "delete"]);
    });

    it("asks before deleting a customization, then deletes it", async () => {
      const { state, openModal, removeCustomization } = createState({
        customizations: [customization("c1", "Grace Church")],
      });
      renderPane(state);

      const dialog = chooseDelete(openModal);
      expect(removeCustomization).not.toHaveBeenCalled();
      expect(dialog.textContent).toContain(
        'Delete Custom Branding "Grace Church"? This can\'t be undone.'
      );

      await confirm(dialog);

      expect(removeCustomization).toHaveBeenCalledWith("c1");
    });

    it("closes the editor when deleting the customization open in it", async () => {
      const grace = customization("c1", "Grace Church");
      const { state, openModal, closePane } = createState({
        customizations: [grace, customization("c2", "Hope Chapel")],
        editingCustomization: grace,
      });
      renderPane(state);

      await confirm(chooseDelete(openModal));

      expect(closePane).toHaveBeenCalledWith("customization-edit-pane");
    });

    it("leaves the editor open when deleting a different customization", async () => {
      const { state, openModal, closePane } = createState({
        customizations: [customization("c1", "Grace Church")],
        editingCustomization: customization("c2", "Hope Chapel"),
      });
      renderPane(state);

      await confirm(chooseDelete(openModal));

      expect(closePane).not.toHaveBeenCalled();
    });

    it("says so when a customization can't be deleted", async () => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const { state, openModal, toast } = createState({
        customizations: [customization("c1", "Grace Church")],
        removeCustomizationError: new Error("server_error"),
      });
      renderPane(state);

      await confirm(chooseDelete(openModal));

      expect(toast).toHaveBeenCalledWith(
        "Couldn't delete the Custom Branding."
      );
    });

    it("says what will show up under the Branding filter when there is none", () => {
      const { state, filter } = createState({ saves: [save("b1")] });
      filter.value = "branding";
      renderPane(state);

      expect(
        container.querySelector(".sb-content-status")?.textContent
      ).toContain("Custom Branding you create");
    });
  });

  describe("bookmarks", () => {
    afterEach(() => {
      // Menus portal into the body, outside the pane's container.
      document.body.innerHTML = "";
    });

    const rows = () =>
      Array.from(
        container.querySelectorAll<HTMLElement>(".sb-content-bookmark-row")
      );
    const names = () =>
      rows().map(
        (row) => row.querySelector(".sb-content-bookmark-name")?.textContent
      );

    /** Opens a bookmark's options menu and picks the item labelled `label`. */
    const choose = (row: HTMLElement, label: string) => {
      act(() => {
        row
          .querySelector<HTMLButtonElement>(".sb-content-save-menu")!
          .dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      const item = Array.from(
        document.body.querySelectorAll<HTMLElement>(".sb-context-menu-item")
      ).find(
        (el) =>
          el.querySelector(":scope > span:not(.sb-context-menu-item-icon)")
            ?.textContent === label
      );
      if (!item) throw new Error(`${label} was not in the menu.`);
      act(() => {
        item.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
    };

    const type = (input: HTMLInputElement, value: string) => {
      act(() => {
        input.value = value;
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };

    it("shows each bookmark's name, chapter and translation", async () => {
      const { state } = createState({
        bookmarks: [bookmark("bm1", "Sermon prep")],
        translations: [
          { id: "BSB", shortName: "BSB" } as unknown as Translation,
        ],
        bookNamesByTranslation: { BSB: { JHN: "John" } },
      });
      await renderWithBookmarks(state);

      const row = rows()[0]!;
      expect(row.querySelector(".sb-content-bookmark-name")?.textContent).toBe(
        "Sermon prep"
      );
      expect(
        row.querySelector(".sb-content-bookmark-chapter")?.textContent
      ).toBe("John 3");
      expect(
        row.querySelector(".sb-content-bookmark-translation")?.textContent
      ).toBe("BSB");
    });

    it("lists the most recently moved bookmark first", async () => {
      const { state } = createState({
        bookmarks: [
          bookmark("old", "Older", { updatedAt: 1000 }),
          bookmark("new", "Newer", { updatedAt: 2000 }),
        ],
      });
      await renderWithBookmarks(state);

      expect(names()).toEqual(["Newer", "Older"]);
    });

    // The reader is on an English translation (today's book names say
    // "John"), but the bookmark was placed in a Spanish one. The sidebar and
    // Today both call it "Juan 3", so this screen must too.
    it("names the book in the bookmark's own translation, not the reader's", async () => {
      const { state, query } = createState({
        bookmarks: [bookmark("bm1", "Estudio", { translationId: "RVR" })],
        translations: [
          { id: "RVR", shortName: "RVR" } as unknown as Translation,
        ],
        bookNamesByTranslation: { RVR: { JHN: "Juan" } },
      });
      await renderWithBookmarks(state);

      expect(
        rows()[0]!.querySelector(".sb-content-bookmark-chapter")?.textContent
      ).toBe("Juan 3");

      act(() => {
        query.value = "juan 3";
      });
      expect(names()).toEqual(["Estudio"]);
    });

    it("loads a translation it doesn't have yet to name a bookmark's book", async () => {
      const { state, getTranslationBooks } = createState({
        bookmarks: [bookmark("bm1", "Estudio", { translationId: "RVR" })],
        serverTranslations: [
          { id: "RVR", shortName: "RVR" } as unknown as Translation,
        ],
        bookNamesByTranslation: { RVR: { JHN: "Juan" } },
      });
      await renderWithBookmarks(state);

      expect(getTranslationBooks).toHaveBeenCalledWith("RVR");
      await vi.waitFor(() =>
        expect(
          rows()[0]!.querySelector(".sb-content-bookmark-chapter")?.textContent
        ).toBe("Juan 3")
      );
    });

    it("opens the bookmarked chapter, in the bookmark's translation", async () => {
      const { state } = createState({
        bookmarks: [bookmark("bm1", "Sermon prep", { translationId: "KJV" })],
      });
      await renderWithBookmarks(state);

      act(() => {
        rows()[0]!
          .querySelector<HTMLButtonElement>(".sb-content-bookmark")!
          .click();
      });

      expect(onOpenPassage).toHaveBeenCalledWith({
        bookId: "JHN",
        chapter: 3,
        translationId: "KJV",
      });
    });

    it("finds a bookmark by its name or by its chapter", async () => {
      const { state, query } = createState({
        bookmarks: [
          bookmark("bm1", "Sermon prep"),
          bookmark("bm2", "Morning", { bookId: "PSA", chapterNumber: 23 }),
        ],
        translations: [
          { id: "BSB", shortName: "BSB" } as unknown as Translation,
        ],
        bookNamesByTranslation: { BSB: { JHN: "John", PSA: "Psalm" } },
      });
      await renderWithBookmarks(state);

      act(() => {
        query.value = "sermon";
      });
      expect(names()).toEqual(["Sermon prep"]);

      act(() => {
        query.value = "psalm 23";
      });
      expect(names()).toEqual(["Morning"]);
    });

    it("previews the first few bookmarks until See all", async () => {
      const { state, filter } = createState({
        bookmarks: ["A", "B", "C", "D"].map((name, i) =>
          bookmark(name, name, { updatedAt: 4000 - i })
        ),
      });
      await renderWithBookmarks(state);
      expect(names()).toEqual(["A", "B", "C"]);

      act(() => {
        container
          .querySelector<HTMLButtonElement>(".sb-content-see-all")!
          .click();
      });

      expect(filter.value).toBe("bookmarks");
      expect(names()).toEqual(["A", "B", "C", "D"]);
    });

    const statusText = () =>
      Array.from(
        container.querySelectorAll(".sb-content-status, .sb-content-loading")
      )
        .map((el) => el.textContent)
        .join(" | ");

    it("says how to place one when the Bookmarks filter has none", async () => {
      const { state, filter } = createState({ saves: [save("s1")] });
      filter.value = "bookmarks";
      await renderWithBookmarks(state);

      await vi.waitFor(() =>
        expect(statusText()).toBe(
          "No bookmarks yet. Use the bookmark button above a chapter to place one."
        )
      );
    });

    it("says it's still loading, not that there are none, while bookmarks load", async () => {
      const { state, filter, releaseBookmarkReads } = createState({
        bookmarks: [bookmark("bm1", "Sermon prep")],
        holdBookmarkReads: true,
      });
      filter.value = "bookmarks";
      renderPane(state);

      expect(statusText()).toContain("Gathering your content…");
      expect(statusText()).not.toContain("No bookmarks yet");

      await act(async () => {
        releaseBookmarkReads();
      });

      await vi.waitFor(() => expect(names()).toEqual(["Sermon prep"]));
      expect(statusText()).toBe("");
    });

    it("says bookmarks couldn't load, and loads them on Try again", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const { state, filter } = createState({
        bookmarks: [bookmark("bm1", "Sermon prep")],
        // The sign-in load and the screen's own retry both fail.
        bookmarkReadFailures: 2,
      });
      filter.value = "bookmarks";
      renderPane(state);

      await vi.waitFor(() =>
        expect(statusText()).toBe(
          "Couldn't load your bookmarks. Please try again.Try again"
        )
      );
      expect(statusText()).not.toContain("No bookmarks yet");

      act(() => {
        container
          .querySelector<HTMLButtonElement>(".sb-content-retry")!
          .click();
      });

      await vi.waitFor(() => expect(names()).toEqual(["Sermon prep"]));
      expect(statusText()).toBe("");
    });

    // Bookmarks load on sign-in; a load that failed then would otherwise
    // leave this section empty for the rest of the session.
    it("shows bookmarks whose load failed at sign-in, by loading them again on open", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const { state, getBookmarksRecord } = createState({
        bookmarks: [bookmark("bm1", "Sermon prep")],
        bookmarkReadFailures: 1,
      });
      // The sign-in load fails, so there is nothing to show yet.
      await vi.waitFor(() =>
        expect(getBookmarksRecord).toHaveBeenCalledTimes(1)
      );
      expect(state.bookmarks.bookmarks.value).toEqual([]);

      renderPane(state);

      await vi.waitFor(() => expect(names()).toEqual(["Sermon prep"]));
    });

    it("doesn't ask for bookmarks when signed out", async () => {
      const { state, getBookmarksRecord } = createState({
        userId: null,
        bookmarks: [bookmark("bm1", "Sermon prep")],
      });
      await renderWithBookmarks(state);

      expect(getBookmarksRecord).not.toHaveBeenCalled();
      expect(rows()).toHaveLength(0);
    });

    it("shows the bookmarks a signed-out visitor made on this device", async () => {
      const { state } = createState({ userId: null });
      await act(async () => {
        await state.bookmarks.createBookmark(
          { name: "Sermon prep", colorId: "orange" },
          { translationId: "BSB", bookId: "JHN", chapterNumber: 3 }
        );
      });
      await renderWithBookmarks(state);

      expect(names()).toEqual(["Sermon prep"]);
    });

    it("lists a signed-out visitor's bookmarks on See all, without asking them to sign in", async () => {
      const { state, filter } = createState({ userId: null, source: "device" });
      await act(async () => {
        for (const name of ["A", "B", "C", "D"]) {
          await state.bookmarks.createBookmark(
            { name, colorId: "orange" },
            { translationId: "BSB", bookId: "JHN", chapterNumber: 3 }
          );
        }
      });
      await renderWithBookmarks(state);

      act(() => {
        container
          .querySelector<HTMLButtonElement>(".sb-content-see-all")!
          .click();
      });

      expect(filter.value).toBe("bookmarks");
      expect(names()).toHaveLength(4);
      expect(container.querySelector(".sb-content-needs-account")).toBeNull();
      expect(container.querySelector(".sb-content-device-card")).not.toBeNull();
    });

    it("asks before deleting a bookmark, then deletes it", async () => {
      const { state, openModal, savedBookmarks } = createState({
        bookmarks: [
          bookmark("bm1", "Sermon prep"),
          bookmark("bm2", "Morning", { updatedAt: 0 }),
        ],
      });
      await renderWithBookmarks(state);

      choose(rows()[0]!, "Delete");
      const dialog = renderOpenedModal(openModal);
      expect(dialog.textContent).toContain(
        'Delete "Sermon prep"? This can\'t be undone.'
      );
      expect(names()).toEqual(["Sermon prep", "Morning"]);

      await confirmDelete(dialog);

      await vi.waitFor(() => expect(names()).toEqual(["Morning"]));
      await vi.waitFor(() =>
        expect(savedBookmarks()!.map((b) => b.name)).toEqual(["Morning"])
      );
    });

    it("does not open the chapter when the options menu is used", async () => {
      const { state } = createState({
        bookmarks: [bookmark("bm1", "Sermon prep")],
      });
      await renderWithBookmarks(state);

      choose(rows()[0]!, "Edit");

      expect(onOpenPassage).not.toHaveBeenCalled();
    });

    it("renames and recolors a bookmark from Edit, then closes", async () => {
      const { state, openModal, closeModal, savedBookmarks } = createState({
        bookmarks: [bookmark("bm1", "Sermon prep")],
      });
      await renderWithBookmarks(state);

      choose(rows()[0]!, "Edit");
      const dialog = renderOpenedModal(openModal);
      const nameInput = dialog.querySelector<HTMLInputElement>(
        'input[aria-label="Bookmark name"]'
      )!;
      expect(nameInput.value).toBe("Sermon prep");

      type(nameInput, "Advent");
      act(() => {
        dialog
          .querySelector<HTMLButtonElement>(
            ".sb-bookmark-form-color[aria-label='Purple']"
          )!
          .click();
      });
      await act(async () => {
        dialog
          .querySelector<HTMLButtonElement>(".sb-bookmark-picker-save")!
          .click();
      });

      await vi.waitFor(() =>
        expect(closeModal).toHaveBeenCalledWith("edit-bookmark-bm1")
      );
      expect(names()).toEqual(["Advent"]);
      expect(savedBookmarks()).toEqual([
        bookmark("bm1", "Advent", { colorId: "purple" }),
      ]);
    });

    it("keeps an edit made while the server can't be reached, for sending later", async () => {
      const { state, openModal, closeModal, toast, savedBookmarks } =
        createState({
          bookmarks: [bookmark("bm1", "Sermon prep")],
          bookmarkWriteError: new Error("offline"),
        });
      vi.spyOn(console, "warn").mockImplementation(() => {});
      await renderWithBookmarks(state);

      choose(rows()[0]!, "Edit");
      const dialog = renderOpenedModal(openModal);
      type(
        dialog.querySelector<HTMLInputElement>(
          'input[aria-label="Bookmark name"]'
        )!,
        "Advent"
      );
      await act(async () => {
        dialog
          .querySelector<HTMLButtonElement>(".sb-bookmark-picker-save")!
          .click();
      });

      await vi.waitFor(() =>
        expect(closeModal).toHaveBeenCalledWith("edit-bookmark-bm1")
      );
      expect(toast).not.toHaveBeenCalled();
      expect(names()).toEqual(["Advent"]);
      expect(savedBookmarks()!.map((b) => b.name)).toEqual(["Sermon prep"]);
    });

    it("keeps the editor open and says so when an edit can't be saved on the device", async () => {
      // Changes queue for the server, so only the device save can fail
      // (storage full, or blocked).
      const { state, openModal, closeModal, toast, failDeviceSaves } =
        createState({ bookmarks: [bookmark("bm1", "Sermon prep")] });
      vi.spyOn(console, "warn").mockImplementation(() => {});
      await renderWithBookmarks(state);
      failDeviceSaves(new Error("QuotaExceededError"));

      choose(rows()[0]!, "Edit");
      const dialog = renderOpenedModal(openModal);
      type(
        dialog.querySelector<HTMLInputElement>(
          'input[aria-label="Bookmark name"]'
        )!,
        "Advent"
      );
      await act(async () => {
        dialog
          .querySelector<HTMLButtonElement>(".sb-bookmark-picker-save")!
          .click();
      });

      await vi.waitFor(() =>
        expect(toast).toHaveBeenCalledWith(
          "Couldn't save your bookmark. Please try again."
        )
      );
      expect(closeModal).not.toHaveBeenCalled();
      expect(
        dialog.querySelector<HTMLInputElement>(
          'input[aria-label="Bookmark name"]'
        )!.value
      ).toBe("Advent");
      expect(names()).toEqual(["Sermon prep"]);
    });
  });

  describe("images", () => {
    const tileSrcs = () =>
      Array.from(
        container.querySelectorAll<HTMLImageElement>(".sb-images-tile img")
      ).map((img) => img.src);

    it("refreshes the uploaded images when it opens", () => {
      const { state, syncPhotos, syncPrivatePhotos } = createState();
      renderPane(state);

      expect(syncPhotos).toHaveBeenCalledTimes(1);
      expect(syncPrivatePhotos).toHaveBeenCalledTimes(1);
    });

    it.each(["images", "all"] as const)(
      "says private images couldn't be loaded, not that there are none, under %s",
      (section) => {
        const { state, filter, syncPrivatePhotos } = createState({
          privatePhotosStatus: "failed",
        });
        filter.value = section;
        renderPane(state);
        expect(container.textContent).toContain("Couldn't load your private");
        expect(container.textContent).not.toContain("will show up here");

        act(() => {
          container
            .querySelector<HTMLButtonElement>(
              ".sb-private-photos-failed button"
            )!
            .click();
        });
        expect(syncPrivatePhotos).toHaveBeenCalledTimes(2);
      }
    );

    it("waits for the private images before saying there are none", () => {
      const { state, filter } = createState({ privatePhotosStatus: "loading" });
      filter.value = "images";
      renderPane(state);

      expect(container.querySelector(".sb-content-loading")).not.toBeNull();
      expect(container.textContent).not.toContain("will show up here");
    });

    it("does not fetch or show images for a signed-out reader", () => {
      const { state, syncPhotos } = createState({
        userId: null,
        photos: [photo("i1")],
      });
      renderPane(state);

      expect(syncPhotos).not.toHaveBeenCalled();
      expect(sectionTitles()).not.toContain("Images");
    });

    it("orders images by upload date, not by when they were last used", () => {
      // The gallery lists most recently used first, so a cover picked again
      // today comes first there, even though it was uploaded first.
      const { state } = createState({
        photos: [
          photo("oldest-reused", { createdAtMs: 1_000, lastUsedAtMs: 9_000 }),
          photo("newest", { createdAtMs: 3_000, lastUsedAtMs: 3_000 }),
          photo("middle", { createdAtMs: 2_000 }),
        ],
      });
      renderPane(state);

      expect(tileSrcs()).toEqual([
        "https://example.com/newest.jpg",
        "https://example.com/middle.jpg",
        "https://example.com/oldest-reused.jpg",
      ]);
    });

    it("lists private images among the others, by date", () => {
      const { state } = createState({
        photos: [photo("cover", { createdAtMs: 2_000 })],
        privatePhotos: [
          photo("family", {
            createdAtMs: 3_000,
            visibility: "private",
            thumbnail: "data:image/jpeg;base64,AAAA",
          }),
        ],
      });
      renderPane(state);

      expect(tileSrcs()).toEqual([
        "data:image/jpeg;base64,AAAA",
        "https://example.com/cover.jpg",
      ]);
    });

    it("previews the first few images until See all", () => {
      const { state, filter } = createState({
        photos: [photo("i1"), photo("i2"), photo("i3"), photo("i4")],
      });
      renderPane(state);

      expect(tileSrcs()).toEqual([
        "https://example.com/i1.jpg",
        "https://example.com/i2.jpg",
        "https://example.com/i3.jpg",
      ]);

      act(() => {
        (
          container.querySelector(".sb-content-see-all") as HTMLButtonElement
        ).click();
      });

      expect(filter.value).toBe("images");
      expect(tileSrcs()).toHaveLength(4);
    });

    it("says what will show up under the Images filter when there are none", () => {
      const { state, filter } = createState({ saves: [save("b1")] });
      filter.value = "images";
      renderPane(state);

      expect(
        container.querySelector(".sb-content-status")?.textContent
      ).toContain("Images you save");
    });

    it("hides images during a search, since they have no text to match", () => {
      const { state, query } = createState({
        photos: [photo("i1")],
        saves: [save("b1")],
      });
      query.value = "Genesis";
      renderPane(state);

      expect(sectionTitles()).not.toContain("Images");
    });
  });

  describe("published extensions", () => {
    const rowTitles = () =>
      Array.from(
        container.querySelectorAll(
          ".sb-content-extension .sb-discover-item-title"
        )
      ).map((el) => el.textContent);

    /** Lets the list the pane asked for on open arrive. */
    const settle = () => act(async () => {});

    const openRowMenu = () => {
      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            ".sb-content-extension .sb-context-menu-button"
          )!
          .dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      return Array.from(
        document.body.querySelectorAll<HTMLElement>(".sb-context-menu-item")
      );
    };

    const choose = (label: string) => {
      const item = openRowMenu().find((el) => el.textContent?.includes(label));
      if (!item) throw new Error(`${label} was not in the menu.`);
      act(() => {
        item.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
    };

    it("lists the extensions the user has published, with their version", async () => {
      const { state, listDataWithPrefix } = createState({
        publishedSets: [
          publishedSet("verse-art", "Verse Art", "Turns verses into art"),
        ],
      });
      renderPane(state);
      await settle();

      expect(listDataWithPrefix).toHaveBeenCalledWith(
        "user-1",
        "extension-sets/"
      );
      expect(sectionTitles()).toContain("Extensions");
      expect(rowTitles()).toEqual(["Verse Art"]);
      expect(
        container.querySelector(".sb-content-extension")?.textContent
      ).toContain("Turns verses into art");
      expect(
        container.querySelector(".sb-content-extension")?.textContent
      ).toContain("Version 1.2.0");
    });

    it("does not look for or show published extensions when signed out", async () => {
      const { state, listDataWithPrefix } = createState({
        userId: null,
        publishedSets: [publishedSet("verse-art", "Verse Art")],
      });
      renderPane(state);
      await settle();

      expect(listDataWithPrefix).not.toHaveBeenCalled();
      expect(sectionTitles()).not.toContain("Extensions");
    });

    it("matches a search against an extension's title and description", async () => {
      const { state, query } = createState({
        publishedSets: [
          publishedSet("verse-art", "Verse Art", "Turns verses into art"),
          publishedSet("maps", "Bible Maps", "Places on a map"),
        ],
      });
      renderPane(state);
      await settle();

      act(() => {
        query.value = "verses into";
      });
      expect(rowTitles()).toEqual(["Verse Art"]);

      act(() => {
        query.value = "maps";
      });
      expect(rowTitles()).toEqual(["Bible Maps"]);
    });

    it("shares a link that offers to install the extension, without a reading session", async () => {
      const writeText = vi.fn(async (_text: string) => {});
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText },
        configurable: true,
      });
      const { state, openModal, toast } = createState({
        publishedSets: [publishedSet("verse-art", "Verse Art")],
      });
      renderPane(state);
      await settle();

      choose("Share");
      const sheet = renderOpenedModal(openModal);
      expect(sheet.textContent).not.toContain("session");

      await act(async () => {
        Array.from(sheet.querySelectorAll<HTMLButtonElement>("button"))
          .find((button) =>
            button.textContent?.includes("Copy extension link")
          )!
          .click();
      });

      const shared = new URL(writeText.mock.calls[0]![0]);
      expect(shared.searchParams.get("extensionSet")).toBe(
        "https://records.example.com/api/v2/records/data?recordName=user-1&address=extension-sets%2Fverse-art"
      );
      expect(shared.searchParams.get("autoinstall-verse-art")).toBe("true");
      await settle();
      expect(toast).toHaveBeenCalledWith("Extension link copied to clipboard");
    });

    it("hands the extension's name to the device's share sheet with the link", async () => {
      const share = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, "share", {
        configurable: true,
        value: share,
      });
      onTestFinished(() => {
        Reflect.deleteProperty(navigator, "share");
      });
      const { state, openModal } = createState({
        publishedSets: [publishedSet("verse-art", "Verse Art")],
      });
      renderPane(state);
      await settle();

      choose("Share");
      const sheet = renderOpenedModal(openModal);
      await act(async () => {
        Array.from(sheet.querySelectorAll<HTMLButtonElement>("button"))
          .find((button) => button.textContent?.includes("Share via…"))!
          .click();
      });

      expect(share).toHaveBeenCalledWith({
        title: "Verse Art",
        url: expect.stringContaining("autoinstall-verse-art=true"),
      });
    });

    it("asks before unpublishing, then erases the set and removes the row", async () => {
      const { state, openModal, eraseData, eraseFile } = createState({
        publishedSets: [publishedSet("verse-art", "Verse Art")],
      });
      renderPane(state);
      await settle();

      choose("Unpublish");
      const dialog = renderOpenedModal(openModal);
      expect(eraseData).not.toHaveBeenCalled();
      expect(dialog.textContent).toContain(
        'Unpublish "Verse Art"? Its link will stop working'
      );

      await confirmDelete(dialog);

      expect(eraseData).toHaveBeenCalledWith(
        "user-1",
        "extension-sets/verse-art"
      );
      expect(eraseFile).toHaveBeenCalledWith(
        "user-1",
        "https://files.example.com/verse-art.js"
      );
      expect(sectionTitles()).not.toContain("Extensions");
    });

    it("says so and keeps the extension when it can't be unpublished", async () => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const { state, openModal, toast } = createState({
        publishedSets: [publishedSet("verse-art", "Verse Art")],
        publishedEraseError: "not_authorized",
      });
      renderPane(state);
      await settle();

      choose("Unpublish");
      await confirmDelete(renderOpenedModal(openModal));

      expect(toast).toHaveBeenCalledWith("Couldn't unpublish the extension.");
      expect(rowTitles()).toEqual(["Verse Art"]);
    });

    it("says what will show up under the Extensions chip when there are none", async () => {
      const { state, filter } = createState({ saves: [save("b1")] });
      filter.value = "extensions";
      renderPane(state);
      await settle();

      expect(
        container.querySelector(".sb-content-status")?.textContent
      ).toContain("Extensions you publish to your account");
    });

    it("under All, waits for the list before saying there's nothing", async () => {
      const { state, releasePublishedList, listDataWithPrefix } = createState({
        holdPublishedList: true,
        publishedSets: [publishedSet("verse-art", "Verse Art")],
      });
      renderPane(state);
      await settle();

      const status = container.querySelector("[role='status']");
      expect(status?.textContent).toContain("Gathering your content");
      expect(container.textContent).not.toContain("will show up here");

      await act(async () => {
        releasePublishedList();
        await listDataWithPrefix.mock.results[0]!.value;
      });

      expect(rowTitles()).toEqual(["Verse Art"]);
      expect(container.textContent).not.toContain("Gathering your content");
    });

    it("under All, doesn't hold up other content while the list loads", async () => {
      const { state } = createState({
        holdPublishedList: true,
        saves: [save("b1")],
      });
      renderPane(state);
      await settle();

      expect(sectionTitles()).toEqual(["Saves"]);
      expect(container.textContent).not.toContain("Gathering your content");
    });

    it("under All, says the list couldn't load and offers to try again", async () => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const { state, listDataWithPrefix } = createState({
        publishedListError: new Error("offline"),
        saves: [save("b1")],
      });
      renderPane(state);
      await settle();

      expect(container.textContent).toContain(
        "Couldn't load your published extensions."
      );
      await act(async () => {
        container
          .querySelector<HTMLButtonElement>(".sb-content-retry")!
          .click();
      });
      expect(listDataWithPrefix).toHaveBeenCalledTimes(2);
    });

    it("labels the menu item Unpublish, since it breaks the link for everyone", async () => {
      const { state } = createState({
        publishedSets: [publishedSet("verse-art", "Verse Art")],
      });
      renderPane(state);
      await settle();

      const labels = openRowMenu().map((item) => item.textContent);
      expect(labels.some((label) => label?.includes("Unpublish"))).toBe(true);
      expect(labels.some((label) => label?.includes("Delete"))).toBe(false);
    });

    it("says the list couldn't load, rather than that there are none, and retries", async () => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const { state, filter, listDataWithPrefix } = createState({
        publishedListError: new Error("offline"),
      });
      filter.value = "extensions";
      renderPane(state);
      await settle();

      const status = container.querySelector(".sb-content-status");
      expect(status?.textContent).toContain(
        "Couldn't load your published extensions."
      );
      expect(status?.textContent).not.toContain("will show up here");

      await act(async () => {
        status!.querySelector<HTMLButtonElement>(".sb-content-retry")!.click();
      });
      expect(listDataWithPrefix).toHaveBeenCalledTimes(2);
    });
  });

  it("leaves out sections the user has nothing in", () => {
    const { state } = createState({ saves: [save("b1")] });
    renderPane(state);

    expect(sectionTitles()).toEqual(["Saves"]);
  });

  it("tells a user with nothing yet what will show up here", async () => {
    const { state } = createState();
    renderPane(state);
    await act(async () => {});

    expect(
      container.querySelector(".sb-content-status")?.textContent
    ).toContain("will show up here");
  });

  describe("signed out", () => {
    const deviceCard = () => container.querySelector(".sb-content-device-card");
    const needsAccount = () =>
      container.querySelector(".sb-content-needs-account");
    const dropdownOptions = () =>
      Array.from(
        container.querySelectorAll<HTMLOptionElement>(
          ".sb-content-filters option"
        )
      ).map((option) => option.value);

    it("shows the notes and highlights saved on this device, and says that's where they are", () => {
      const { state } = createState({
        userId: null,
        source: "device",
        annotations: [annotation("a", "<p>my note</p>")],
        highlights: [highlight("JHN")],
      });
      renderPane(state);

      expect(sectionTitles()).toEqual(["Annotations", "Highlights"]);
      expect(deviceCard()?.textContent).toContain("Saved on this device only");
    });

    it("doesn't show the device card beside a load error", () => {
      const { state } = createState({
        userId: null,
        source: "device",
        status: "error",
      });
      renderPane(state);

      expect(container.querySelector(".sb-content-retry")).not.toBeNull();
      expect(deviceCard()).toBeNull();
    });

    it("doesn't show the device card until the list has loaded", () => {
      const { state } = createState({
        userId: null,
        source: "device",
        status: "loading",
      });
      renderPane(state);

      expect(deviceCard()).toBeNull();
    });

    it("signs in from the device card", () => {
      const { state } = createState({ userId: null, source: "device" });
      renderPane(state);

      act(() => {
        deviceCard()!
          .querySelector<HTMLButtonElement>(".sb-content-sign-in")!
          .click();
      });

      expect(state.login.login).toHaveBeenCalledTimes(1);
    });

    it("says what will show up when the device has nothing yet", () => {
      const { state } = createState({ userId: null, source: "device" });
      renderPane(state);

      expect(container.querySelector(".sb-content-status")?.textContent).toBe(
        "Notes, highlights and bookmarks you make will show up here."
      );
    });

    it("offers only the sections the device keeps in the filter dropdown", () => {
      const { state } = createState({ userId: null, source: "device" });
      renderPane(state);

      expect(dropdownOptions()).toEqual([
        "all",
        "annotations",
        "highlights",
        "bookmarks",
      ]);
    });

    it("says a section picked before signing out needs an account, and signs in from there", () => {
      const { state, filter } = createState({
        userId: null,
        source: "device",
      });
      renderPane(state);

      act(() => {
        filter.value = "saves";
      });

      // Still listed while selected, so the dropdown doesn't go blank.
      expect(dropdownOptions()).toEqual([
        "all",
        "annotations",
        "highlights",
        "bookmarks",
        "saves",
      ]);
      expect(needsAccount()?.textContent).toContain("Saves need an account");
      expect(container.textContent).not.toContain(
        "Passages and playlists you save will show up here."
      );
      // The section's own prompt replaces the card, so there is one button.
      expect(deviceCard()).toBeNull();
      act(() => {
        needsAccount()!
          .querySelector<HTMLButtonElement>(".sb-content-sign-in")!
          .click();
      });
      expect(state.login.login).toHaveBeenCalledTimes(1);
    });

    it("says published extensions need an account rather than that there are none", () => {
      const { state, filter } = createState({
        userId: null,
        source: "device",
      });
      renderPane(state);

      act(() => {
        filter.value = "extensions";
      });

      expect(needsAccount()?.textContent).toContain(
        "Published extensions need an account"
      );
      expect(container.textContent).not.toContain(
        "Extensions you publish to your account will show up here."
      );
    });

    it("says what will show up on a section the device keeps", () => {
      const { state, filter } = createState({ userId: null, source: "device" });
      renderPane(state);

      act(() => {
        filter.value = "annotations";
      });

      expect(needsAccount()).toBeNull();
      expect(deviceCard()).not.toBeNull();
      expect(
        container.querySelector(".sb-content-status")?.textContent
      ).toContain("Notes you write will show up here.");
    });
  });

  it("says it's showing this device's content while offline", () => {
    const { state } = createState({
      source: "device",
      annotations: [annotation("a", "<p>note</p>")],
    });
    renderPane(state);

    expect(
      container.querySelector(".sb-content-device-card")?.textContent
    ).toBe(
      "cloud_offShowing content saved on this deviceConnect to the internet to see everything in your account."
    );
    // The list reloads by itself once the connection is back.
    expect(container.querySelector(".sb-content-device-retry")).toBeNull();
    expect(container.querySelector(".sb-content-sign-in")).toBeNull();
    const options = Array.from(
      container.querySelectorAll<HTMLOptionElement>(
        ".sb-content-filters option"
      )
    ).map((option) => option.value);
    expect(options).toContain("bookmarks");
  });

  describe("signed in, with the account not read and nothing on this device", () => {
    const emptyStatus = () =>
      container.querySelector(".sb-content-status")?.textContent;

    it("says nothing from the account is here, not that the user has made nothing", async () => {
      const { state } = createState({ source: "device" });
      renderPane(state);
      await act(async () => {});

      expect(emptyStatus()).toBe(
        "Nothing from your account is saved on this device yet."
      );
      expect(container.textContent).not.toContain("will show up here");
    });

    it("says the same on a single section", async () => {
      const { state, filter } = createState({ source: "device" });
      renderPane(state);
      await act(async () => {});

      act(() => {
        filter.value = "playlists";
      });

      expect(emptyStatus()).toBe(
        "Nothing from your account is saved on this device yet."
      );
    });

    it("says the same when online but the account couldn't be reached", async () => {
      const { state } = createState({ source: "device-unreachable" });
      renderPane(state);
      await act(async () => {});

      expect(emptyStatus()).toBe(
        "Nothing from your account is saved on this device yet."
      );
    });

    it("says what will show up on a section from its own store when only notes and highlights couldn't be reached", async () => {
      const { state, filter } = createState({ source: "device-unreachable" });
      renderPane(state);
      await act(async () => {});

      act(() => {
        filter.value = "playlists";
      });

      expect(emptyStatus()).toBe("Playlists you create will show up here.");
    });

    it("still says a search matched nothing", async () => {
      const { state, query } = createState({ source: "device" });
      renderPane(state);
      await act(async () => {});

      act(() => {
        query.value = "psalm";
      });

      expect(emptyStatus()).toBe("Nothing matches that search.");
    });
  });

  describe("online, with the account unreachable", () => {
    const retryButton = () =>
      container.querySelector<HTMLButtonElement>(".sb-content-device-retry");

    it("says the account couldn't be reached instead of asking to connect", () => {
      const { state } = createState({
        source: "device-unreachable",
        annotations: [annotation("a", "<p>note</p>")],
      });
      renderPane(state);

      const card = container.querySelector(".sb-content-device-card");
      expect(card?.textContent).toContain(
        "Your account couldn't be reached, so some of your content may be missing."
      );
      expect(card?.textContent).not.toContain("Connect to the internet");
      expect(container.querySelector(".sb-content-sign-in")).toBeNull();
    });

    it("tries the account again from the card", async () => {
      const { state, load } = createState({ source: "device-unreachable" });
      renderPane(state);
      const loadsOnOpen = load.mock.calls.length;

      await act(async () => {
        retryButton()!.click();
      });

      expect(load).toHaveBeenCalledTimes(loadsOnOpen + 1);
      expect(load).toHaveBeenLastCalledWith({ force: true });
    });

    it("shows the retry is running until it finishes", async () => {
      const { state, load } = createState({ source: "device-unreachable" });
      let finish = () => {};
      renderPane(state);
      load.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finish = resolve;
          })
      );

      act(() => {
        retryButton()!.click();
      });
      expect(retryButton()!.getAttribute("aria-busy")).toBe("true");

      await act(async () => {
        finish();
      });
      expect(retryButton()!.getAttribute("aria-busy")).toBeNull();
    });
  });

  it("adds no device card when the account's content loaded", () => {
    const { state } = createState({
      annotations: [annotation("a", "<p>note</p>")],
    });
    renderPane(state);

    expect(container.querySelector(".sb-content-device-card")).toBeNull();
  });

  it("says a failed load failed, rather than showing an empty screen", () => {
    const { state } = createState({ status: "error" });
    renderPane(state);

    const status = container.querySelector(".sb-content-status");
    expect(status?.textContent).toContain("couldn't be loaded");
    expect(container.querySelector(".sb-content-retry")).not.toBeNull();
  });

  it("retries a failed load from the button", () => {
    const { state, load } = createState({ status: "error" });
    renderPane(state);

    act(() => {
      (
        container.querySelector(".sb-content-retry") as HTMLButtonElement
      ).click();
    });

    expect(load).toHaveBeenLastCalledWith({ force: true });
  });

  describe("with one list unreadable and the other loaded", () => {
    const statusText = () =>
      Array.from(container.querySelectorAll(".sb-content-status"))
        .map((status) => status.textContent)
        .join(" ");

    it("says the list failed on its own section, not that there is none", () => {
      const { state, filter } = createState({
        highlights: [highlight("JHN")],
        failedLists: ["annotations"],
      });
      renderPane(state);

      act(() => {
        filter.value = "annotations";
      });

      expect(statusText()).toContain(
        "Couldn't load your annotations. Please try again."
      );
      expect(statusText()).not.toContain("will show up here");
    });

    it("says so under all, beside the list that loaded", () => {
      const { state } = createState({
        annotations: [annotation("a", "<p>note</p>")],
        failedLists: ["highlights"],
      });
      renderPane(state);

      expect(statusText()).toContain(
        "Couldn't load your highlights. Please try again."
      );
      expect(container.querySelector(".sb-content-annotations")).not.toBeNull();
    });

    it("doesn't mention it on a section it isn't part of", () => {
      const { state, filter } = createState({ failedLists: ["highlights"] });
      renderPane(state);

      act(() => {
        filter.value = "playlists";
      });

      expect(statusText()).not.toContain("Couldn't load your highlights");
      expect(statusText()).toContain("Playlists you create will show up here.");
    });

    it("loads both lists again from the button", () => {
      const { state, load } = createState({ failedLists: ["annotations"] });
      renderPane(state);
      load.mockClear();

      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            ".sb-content-annotations-failed .sb-content-retry"
          )!
          .click();
      });

      expect(load).toHaveBeenCalledWith({ force: true });
    });
  });

  it("narrows to one section when a filter is picked from the dropdown", () => {
    const { state, filter } = createState({
      annotations: [annotation("a", "<p>note</p>")],
      saves: [save("b1")],
    });
    renderPane(state);

    const dropdown = container.querySelector<HTMLSelectElement>(
      ".sb-content-filters select"
    );
    if (!dropdown) throw new Error("The filter dropdown did not render.");
    expect(dropdown.getAttribute("aria-label")).toBe("Filter your content");
    expect(Array.from(dropdown.options).map((o) => o.textContent)).toContain(
      "Saves"
    );
    act(() => {
      dropdown.value = "saves";
      dropdown.dispatchEvent(new Event("change", { bubbles: true }));
    });

    expect(filter.value).toBe("saves");
    expect(sectionTitles()).toEqual(["Saves"]);
  });

  it("previews only the first few of a section until See all", () => {
    const { state, filter } = createState({
      saves: [save("b1"), save("b2"), save("b3"), save("b4")],
    });
    renderPane(state);

    expect(container.querySelectorAll(".sb-content-save")).toHaveLength(3);

    act(() => {
      (
        container.querySelector(".sb-content-see-all") as HTMLButtonElement
      ).click();
    });

    expect(filter.value).toBe("saves");
    expect(container.querySelectorAll(".sb-content-save")).toHaveLength(4);
  });

  it("offers no See all when a section already shows everything", () => {
    const { state } = createState({ saves: [save("b1")] });
    renderPane(state);

    expect(container.querySelector(".sb-content-see-all")).toBeNull();
  });

  it("filters by search text across sections", () => {
    const { state, query } = createState({
      annotations: [annotation("a", "<p>a note about light</p>")],
      highlights: [highlight("JHN")],
    });
    renderPane(state);
    expect(sectionTitles()).toEqual(["Annotations", "Highlights"]);

    act(() => {
      query.value = "light";
    });

    expect(sectionTitles()).toEqual(["Annotations"]);
  });

  it("says so when a search matches nothing", async () => {
    const { state, query } = createState({
      saves: [save("b1")],
    });
    renderPane(state);

    act(() => {
      query.value = "nothing here";
    });
    await act(async () => {});

    expect(
      container.querySelector(".sb-content-status")?.textContent
    ).toContain("Nothing matches");
  });

  /**
   * Highlights and saves carry no text of their own, so their reference is
   * all there is to search. It used to be matched as the bare book name, which
   * meant the reference printed on the row — "John 3:16" — found nothing when
   * typed back in.
   */
  describe("searching by reference", () => {
    const highlightRows = () =>
      container.querySelectorAll(".sb-content-highlight-row").length;

    const search = (
      state: SeedBibleState,
      query: Signal<string>,
      text: string
    ) => {
      renderPane(state);
      act(() => {
        query.value = text;
      });
    };

    const johnThree = () =>
      createState({ highlights: [highlight("JHN", "green", 3, 16)] });

    it.each([
      ["the book name alone", "John"],
      ["the book and chapter", "John 3"],
      ["the whole reference", "John 3:16"],
      ["a lowercase reference", "john 3:16"],
      ["the book id, as a row shows before names load", "JHN"],
    ])("finds a highlight by %s", (_label, text) => {
      const { state, query } = johnThree();
      search(state, query, text);

      expect(highlightRows()).toBe(1);
    });

    it("does not match a different chapter of the same book", () => {
      const { state, query } = johnThree();
      search(state, query, "John 4");

      expect(highlightRows()).toBe(0);
    });

    it("does not match a different book", () => {
      const { state, query } = johnThree();
      search(state, query, "Genesis");

      expect(highlightRows()).toBe(0);
    });

    it("matches a verse range by either end", () => {
      const { state, query } = createState({
        highlights: [highlight("JHN", "green", 3, [16, 18])],
      });
      search(state, query, "John 3:16-18");

      expect(highlightRows()).toBe(1);
    });

    it("finds a save by its reference", () => {
      const { state, query } = createState({ saves: [save("b1", 1)] });
      search(state, query, "Psalm 23:1");

      expect(container.querySelectorAll(".sb-content-save-row")).toHaveLength(
        1
      );
    });

    it("finds an annotation by its reference, not only its text", () => {
      const { state, query } = createState({
        annotations: [annotation("a", "<p>a note about light</p>")],
      });
      search(state, query, "Genesis 1");

      expect(sectionTitles()).toEqual(["Annotations"]);
    });

    it("finds a highlight by the words of the verse itself", () => {
      // The row quotes the verse, so the words on screen have to be typable.
      const stored = highlight("JHN", "green", 3, 16);
      const { state, query } = createState({
        highlights: [stored],
        highlightVerseText: {
          [highlightKey(stored)]: "For God so loved the world",
        },
      });
      search(state, query, "so loved");

      expect(highlightRows()).toBe(1);
    });

    it("asks for the verse text on the first search, not on open", () => {
      const { state, query, readHighlightVerseText } = createState({
        highlights: [highlight("JHN", "green", 3, 16)],
      });
      renderPane(state);

      expect(readHighlightVerseText).not.toHaveBeenCalled();

      act(() => {
        query.value = "loved";
      });

      expect(readHighlightVerseText).toHaveBeenCalled();
    });

    it("does not claim nothing matches while the verses are still being read", () => {
      // Otherwise a search shows "Nothing matches that search." and then
      // sprouts results a moment later.
      const { state, query } = createState({
        highlights: [highlight("JHN", "green", 3, 16)],
        isReadingHighlightVerseText: true,
      });
      search(state, query, "so loved");

      expect(container.textContent).not.toContain("Nothing matches");
    });

    it("says nothing matches once the read has finished", async () => {
      const { state, query } = createState({
        highlights: [highlight("JHN", "green", 3, 16)],
        isReadingHighlightVerseText: false,
      });
      search(state, query, "nothing like this");
      await act(async () => {});

      expect(
        container.querySelector(".sb-content-status")?.textContent
      ).toContain("Nothing matches");
    });

    it("matches as a substring, so Psalm 2 also reaches Psalm 23", () => {
      // Pinned deliberately: this box searches text, it does not parse the
      // query as a reference.
      const { state, query } = createState({ saves: [save("b1", 1)] });
      search(state, query, "Psalm 2");

      expect(container.querySelectorAll(".sb-content-save-row")).toHaveLength(
        1
      );
    });
  });

  it("shows each save's translation, like the sidebar", () => {
    const { state } = createState({
      saves: [save("verse", 3), { ...save("chapter"), translationId: "AAB" }],
    });
    renderPane(state);

    const translations = Array.from(
      container.querySelectorAll(".sb-content-save-translation")
    ).map((el) => el.textContent);
    // The whole chapter comes before a verse in it.
    expect(translations).toEqual(["AAB", "BSB"]);
    expect(container.textContent).not.toContain("Verse");
    expect(container.textContent).not.toContain("Chapter");
  });

  describe("save folders", () => {
    /** Each folder's name and the saves listed under it, as on screen. */
    function folders(): { name: string; saves: string[] }[] {
      return Array.from(
        container.querySelectorAll(".sb-content-save-folder")
      ).map((folder) => ({
        name:
          folder.querySelector(".sb-content-save-folder-name")?.textContent ??
          "",
        saves: Array.from(folder.querySelectorAll(".sb-content-save-name")).map(
          (el) => el.textContent ?? ""
        ),
      }));
    }

    it("lists saves under their folder, in the folders' order", () => {
      const { state } = createState({
        saveCategories: ["My Saves", "Advent", "Sermon prep"],
        saves: [
          { ...save("a", 1), categories: ["Sermon prep"] },
          { ...save("b", 2), categories: ["My Saves"] },
          { ...save("c", 3), categories: ["Advent"] },
        ],
      });
      renderPane(state);

      expect(folders()).toEqual([
        { name: "My Saves", saves: ["Psalm 23:2"] },
        { name: "Advent", saves: ["Psalm 23:3"] },
        { name: "Sermon prep", saves: ["Psalm 23:1"] },
      ]);
    });

    it("shows a save in every folder it's filed in", () => {
      const { state } = createState({
        saveCategories: ["My Saves", "Sermon prep"],
        saves: [{ ...save("a", 1), categories: ["My Saves", "Sermon prep"] }],
      });
      renderPane(state);

      expect(folders()).toEqual([
        { name: "My Saves", saves: ["Psalm 23:1"] },
        { name: "Sermon prep", saves: ["Psalm 23:1"] },
      ]);
    });

    function playlistSave(
      id: string,
      title: string,
      createdAt: number
    ): PlaylistSave {
      return {
        id,
        type: "playlist",
        playlistRecordName: "someone-else",
        playlistId: `pl-${id}`,
        title,
        heroImageUrl: null,
        createdAt,
        categories: ["My Saves"],
      };
    }

    it("lists saved playlists after a folder's passages, newest saved first", () => {
      const { state } = createState({
        saves: [save("a", 1)],
        playlistSaves: [
          playlistSave("older", "Advent week 1", 1761998400000),
          playlistSave("newer", "Lent week 1", 1762084800000),
        ],
      });
      renderPane(state);

      expect(folders()).toEqual([
        {
          name: "My Saves",
          saves: ["Psalm 23:1", "Lent week 1", "Advent week 1"],
        },
      ]);
      const metas = Array.from(
        container.querySelectorAll(".sb-content-save-meta")
      ).map((meta) => meta.textContent);
      expect(metas.slice(1)).toEqual(["Nov 02", "Nov 01"]);
    });

    it("marks saved playlists apart from saved passages with an icon", () => {
      const { state } = createState({
        saves: [save("a", 1)],
        playlistSaves: [playlistSave("older", "Advent week 1", 1761998400000)],
      });
      renderPane(state);

      const cards = Array.from(
        container.querySelectorAll<HTMLButtonElement>(".sb-content-save")
      );
      expect(
        cards.map((card) => [
          card.querySelector(".sb-content-save-name")?.textContent,
          card.querySelector('[role="img"]')?.getAttribute("aria-label") ??
            null,
          !!card.querySelector(".sb-content-save-icon"),
        ])
      ).toEqual([
        ["Psalm 23:1", null, true],
        ["Advent week 1", "Playlist", true],
      ]);
    });

    it("opens a saved playlist's page", () => {
      const advent = playlistSave("older", "Advent week 1", 1761998400000);
      const { state } = createState({ playlistSaves: [advent] });
      renderPane(state);

      act(() => {
        (
          container.querySelector(".sb-content-save") as HTMLButtonElement
        ).click();
      });

      expect(onOpenSavedPlaylist).toHaveBeenCalledWith(advent);
    });

    it("asks for each saved playlist it shows to be checked", () => {
      const advent = playlistSave("older", "Advent week 1", 1761998400000);
      const { state } = createState({ playlistSaves: [advent] });
      renderPane(state);

      expect(state.saves.checkPlaylistSave).toHaveBeenCalledWith(advent);
    });

    it("says a deleted playlist is no longer available, and doesn't open it", () => {
      const { state } = createState({
        playlistSaves: [
          playlistSave("gone", "Advent week 1", 1761998400000),
          playlistSave("here", "Lent week 1", 1762084800000),
        ],
        unavailablePlaylistSaves: ["gone"],
      });
      renderPane(state);

      const cards = Array.from(
        container.querySelectorAll<HTMLButtonElement>(".sb-content-save")
      );
      expect(
        cards.map((card) => [
          card.querySelector(".sb-content-save-meta")?.textContent,
          card.disabled,
        ])
      ).toEqual([
        ["Nov 02", false],
        ["No longer available", true],
      ]);
      act(() => {
        cards[1]!.click();
      });
      expect(onOpenSavedPlaylist).not.toHaveBeenCalled();
    });

    it("finds a saved playlist by its title", () => {
      const { state, query } = createState({
        saves: [save("a", 1)],
        playlistSaves: [
          playlistSave("older", "Advent week 1", 1761998400000),
          playlistSave("newer", "Lent week 1", 1762084800000),
        ],
      });
      renderPane(state);

      act(() => {
        query.value = "advent";
      });

      expect(folders()).toEqual([
        { name: "My Saves", saves: ["Advent week 1"] },
      ]);
    });

    it("finds an untitled saved playlist by the name its card shows", () => {
      const untitled = {
        ...playlistSave("untitled", "", 1761998400000),
        title: null,
      };
      const { state, query } = createState({
        saves: [save("a", 1)],
        playlistSaves: [untitled],
      });
      renderPane(state);

      act(() => {
        query.value = "untitled";
      });

      expect(folders()).toEqual([
        { name: "My Saves", saves: ["Untitled playlist"] },
      ]);
    });

    it("leaves out a folder with nothing in it", () => {
      const { state } = createState({
        saveCategories: ["My Saves", "Empty"],
        saves: [save("a", 1)],
      });
      renderPane(state);

      expect(folders().map((f) => f.name)).toEqual(["My Saves"]);
    });

    it("leaves out a folder none of whose saves match the search", () => {
      const { state, query } = createState({
        saveCategories: ["My Saves", "Gospels"],
        saves: [
          { ...save("a", 1), categories: ["My Saves"] },
          {
            ...save("b"),
            bookId: "JHN",
            chapterNumber: 3,
            categories: ["Gospels"],
          },
        ],
      });
      renderPane(state);

      act(() => {
        query.value = "John";
      });

      expect(folders()).toEqual([{ name: "Gospels", saves: ["John 3"] }]);
    });

    it("previews the first few of each folder until See all", () => {
      const inAdvent = (id: string, verse: number): Save => ({
        ...save(id, verse),
        categories: ["Advent"],
      });
      const { state, filter } = createState({
        saveCategories: ["My Saves", "Advent"],
        saves: [
          save("m1", 1),
          inAdvent("a1", 2),
          inAdvent("a2", 3),
          inAdvent("a3", 4),
          inAdvent("a4", 5),
        ],
      });
      renderPane(state);

      expect(folders().map((f) => f.saves.length)).toEqual([1, 3]);

      act(() => {
        (
          container.querySelector(".sb-content-see-all") as HTMLButtonElement
        ).click();
      });

      expect(filter.value).toBe("saves");
      expect(folders().map((f) => f.saves.length)).toEqual([1, 4]);
    });
  });

  it("lists saves in Bible order, not the order they were made", () => {
    const { state } = createState({
      saves: [
        { ...save("john"), bookId: "JHN", chapterNumber: 3 },
        { ...save("psalm"), chapterNumber: 23 },
        { ...save("genesis"), bookId: "GEN", chapterNumber: 1 },
      ],
    });
    renderPane(state);

    expect(
      Array.from(container.querySelectorAll(".sb-content-save-name")).map(
        (el) => el.textContent
      )
    ).toEqual(["Genesis 1", "Psalm 23", "John 3"]);
  });

  it("names a verse range in full, so two that start together don't look alike", () => {
    const { state } = createState({
      saves: [
        save("one", 4),
        { ...save("range"), verse: [4, 6] } as unknown as Save,
      ],
    });
    renderPane(state);

    expect(
      Array.from(container.querySelectorAll(".sb-content-save-name")).map(
        (el) => el.textContent
      )
    ).toEqual(["Psalm 23:4", "Psalm 23:4-6"]);
  });

  it("shows a save's translation and date, but not how many folders it's in", () => {
    const { state } = createState({
      saveCategories: ["My Saves", "Sermon prep"],
      saves: [
        save("one-folder", 1),
        { ...save("two-folders", 2), categories: ["My Saves", "Sermon prep"] },
      ],
    });
    renderPane(state);

    const metas = Array.from(
      container
        .querySelector(".sb-content-save-folder")!
        .querySelectorAll(".sb-content-save-meta")
    );
    expect(metas.map((meta) => meta.textContent)).toEqual([
      "BSB•Nov 01",
      "BSB•Nov 01",
    ]);
    expect(
      metas.map(
        (meta) => meta.querySelectorAll(".material-symbols-outlined").length
      )
    ).toEqual([0, 0]);
  });

  it("names saves by book, chapter and verse", () => {
    const { state } = createState({ saves: [save("b1", 3)] });
    renderPane(state);

    expect(container.querySelector(".sb-content-save-name")?.textContent).toBe(
      "Psalm 23:3"
    );
  });

  it("opens the passage behind a save", () => {
    const { state } = createState({ saves: [save("b1", 3)] });
    renderPane(state);

    act(() => {
      (
        container.querySelector(".sb-content-save") as HTMLButtonElement
      ).click();
    });

    expect(onOpenPassage).toHaveBeenCalledWith({
      bookId: "PSA",
      chapter: 23,
      verse: 3,
      translationId: "BSB",
    });
  });

  it("opens the passage behind a highlight", () => {
    const { state } = createState({ highlights: [highlight("JHN")] });
    renderPane(state);

    act(() => {
      (
        container.querySelector(".sb-content-highlight") as HTMLButtonElement
      ).click();
    });

    expect(onOpenPassage).toHaveBeenCalledWith({
      bookId: "JHN",
      chapter: 1,
      verse: 1,
      translationId: "BSB",
    });
  });

  it("shows a highlight's reference by book name", () => {
    const { state } = createState({ highlights: [highlight("JHN")] });
    renderPane(state);

    expect(
      container.querySelector(".sb-content-highlight-ref")?.textContent
    ).toBe("John 1:1");
  });

  const translation = (id: string, shortName: string) =>
    ({ id, shortName, name: shortName }) as Translation;

  it("shows the short name of the translation a highlight was made in", () => {
    const { state } = createState({
      highlights: [{ ...highlight("JHN"), translationId: "arb_vdv" }],
      translations: [translation("arb_vdv", "VDV")],
    });
    renderPane(state);

    expect(
      container.querySelector(".sb-content-highlight-translation")?.textContent
    ).toBe("VDV");
  });

  it("loads a translation it doesn't know yet to show a save's short name", async () => {
    const { state, getTranslationBooks } = createState({
      saves: [{ ...save("b1"), translationId: "arb_vdv" }],
      serverTranslations: [translation("arb_vdv", "VDV")],
    });
    renderPane(state);

    await act(async () => {
      await Promise.resolve();
    });

    expect(getTranslationBooks).toHaveBeenCalledWith("arb_vdv");
    expect(
      container.querySelector(".sb-content-save-translation")?.textContent
    ).toBe("VDV");
  });

  it("keeps showing the id when the translation can't be loaded", async () => {
    const { state } = createState({
      highlights: [{ ...highlight("JHN"), translationId: "gone" }],
    });
    renderPane(state);
    await act(async () => {
      await Promise.resolve();
    });

    expect(
      container.querySelector(".sb-content-highlight-translation")?.textContent
    ).toBe("gone");
  });

  it("plays a playlist from its play button", () => {
    const list = playlist("p1", "Morning devotions");
    const { state } = createState({ playlists: [list] });
    renderPane(state);

    act(() => {
      container
        .querySelector<HTMLButtonElement>(".sb-discover-item-play")!
        .click();
    });

    expect(onPlayPlaylist).toHaveBeenCalledWith(list);
  });

  // The menu renders through a portal into `document.body`, not inside the
  // pane, so it is looked up there.
  const openPlaylistMenu = () => {
    const trigger = container.querySelector<HTMLButtonElement>(
      ".sb-discover-item-menu"
    );
    if (!trigger)
      throw new Error("The playlist options button did not render.");
    act(() => {
      trigger.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  };

  const menuItems = () =>
    Array.from(
      document.body.querySelectorAll<HTMLElement>(".sb-context-menu-item")
    );

  const openCreateMenu = () => {
    const trigger =
      container.querySelector<HTMLButtonElement>(".sb-content-create");
    if (!trigger) throw new Error("The Create button did not render.");
    act(() => {
      trigger.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  };

  it("puts the Create button ahead of the filter dropdown", () => {
    const { state } = createState();
    renderPane(state);

    const create = container.querySelector(".sb-content-create");
    const dropdown = container.querySelector(".sb-content-filters select");
    if (!create || !dropdown) throw new Error("The toolbar did not render.");
    expect(create.querySelector(".sb-button-label")?.textContent).toBe(
      "Create"
    );
    expect(
      create.compareDocumentPosition(dropdown) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it("offers Playlist, Reading Plan and Custom Branding from the Create menu", () => {
    const { state } = createState();
    renderPane(state);
    openCreateMenu();

    expect(menuItems().map((item) => item.textContent)).toEqual([
      "queue_musicPlaylist",
      "menu_bookReading Plan",
      "paletteCustom Branding",
    ]);
  });

  // Both save to the user's account, which a signed-out user doesn't have.
  it("leaves Reading Plan and Custom Branding out of the Create menu when signed out", () => {
    const { state } = createState({ userId: null });
    renderPane(state);
    openCreateMenu();

    expect(menuItems().map((item) => item.textContent)).toEqual([
      "queue_musicPlaylist",
    ]);
  });

  it("starts a new reading plan from the Create menu", () => {
    const { state } = createState();
    renderPane(state);
    openCreateMenu();

    const item = menuItems()[1];
    if (!item) throw new Error("Reading Plan was not in the menu.");
    act(() => {
      item.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onCreateReadingPlan).toHaveBeenCalledTimes(1);
    expect(onCreatePlaylist).not.toHaveBeenCalled();
  });

  it("starts new custom branding from the Create menu", () => {
    const { state } = createState();
    renderPane(state);
    openCreateMenu();

    const item = menuItems()[2];
    if (!item) throw new Error("Custom Branding was not in the menu.");
    act(() => {
      item.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onCreateCustomization).toHaveBeenCalledTimes(1);
  });

  it("sends Custom Branding to Seed Bible's own site on a Custom Branding's domain", () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    const { state } = createState();
    renderPane(state, {
      ...DEFAULT_APP_CONFIG,
      customDomain: {
        hostname: "bible.grace.test",
        customization: "studio-1.customization_1",
        mainSiteOrigin: "https://seedbible.org",
      },
    });
    openCreateMenu();

    const item = menuItems()[2];
    if (!item) throw new Error("Custom Branding was not in the menu.");
    expect(item.getAttribute("aria-label")).toBe(
      "Custom Branding (opens seedbible.org)"
    );
    act(() => {
      item.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    // Making a branding needs a studio, which CasualOS only creates from
    // Seed Bible's own site.
    expect(onCreateCustomization).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledWith(
      "https://seedbible.org/?content=open",
      "_blank",
      "noopener,noreferrer"
    );
    open.mockRestore();
  });

  it("starts a new playlist from the Create menu", () => {
    const { state } = createState();
    renderPane(state);
    openCreateMenu();

    const item = menuItems()[0];
    if (!item) throw new Error("The Create menu had no items.");
    act(() => {
      item.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onCreatePlaylist).toHaveBeenCalledTimes(1);
  });

  it("edits a playlist from its options menu", () => {
    const list = playlist("p1", "Morning devotions");
    const { state } = createState({ playlists: [list] });
    renderPane(state);
    openPlaylistMenu();

    const edit = menuItems().find((item) => item.textContent?.includes("Edit"));
    if (!edit) throw new Error("Edit was not in the options menu.");
    act(() => {
      edit.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onEditPlaylist).toHaveBeenCalledWith(list);
    // Editing must not also start playback, which the row's own click does.
    expect(onPlayPlaylist).not.toHaveBeenCalled();
  });

  it("offers share, edit and delete, the same as the Discover list", () => {
    const { state } = createState({
      playlists: [playlist("p1", "Morning devotions")],
    });
    renderPane(state);
    openPlaylistMenu();

    // Each label is preceded by its icon's ligature text.
    expect(menuItems().map((item) => item.textContent)).toEqual([
      "shareShare",
      "editEdit",
      "deleteDelete",
    ]);
  });

  it("renders a playlist as a Discover row, with its title", () => {
    const { state } = createState({
      playlists: [playlist("p1", "Morning devotions", 12)],
    });
    renderPane(state);

    const row = container.querySelector(".sb-playlist-item");
    expect(row).not.toBeNull();
    expect(row?.querySelector(".sb-discover-item-title")?.textContent).toBe(
      "Morning devotions"
    );
    expect(row?.querySelector(".sb-hero-thumb")).toBeNull();
    expect(row?.textContent).not.toContain("No image");
  });

  it("shows a cover thumbnail when the playlist has an image", () => {
    const list = playlist("p1", "Morning devotions");
    list.heroImageUrl = "https://example.com/cover.jpg";
    const { state } = createState({ playlists: [list] });
    renderPane(state);

    const thumb = container.querySelector(
      ".sb-playlist-item .sb-hero-thumb"
    ) as HTMLImageElement;
    expect(thumb).not.toBeNull();
    expect(thumb.tagName).toBe("IMG");
    expect(thumb.src).toBe("https://example.com/cover.jpg");
    expect(container.querySelector(".sb-hero-thumb--empty")).toBeNull();
  });

  it("opens an annotation in Discover, not only its passage", () => {
    const note = annotation("a", "<p>note</p>", 5);
    const { state } = createState({ annotations: [note] });
    renderPane(state);

    act(() => {
      (
        container.querySelector(".sb-content-quote") as HTMLButtonElement
      ).click();
    });

    expect(onOpenAnnotationThread).toHaveBeenCalledWith(note);
    expect(onOpenPassage).not.toHaveBeenCalled();
  });

  describe("a note's translation", () => {
    const kjvNote = (): Annotation => ({
      ...annotation("a", "<p>note</p>", 5),
      translationId: "arb_vdv",
    });

    it("quotes the verse in the translation the note was written in, and names it", () => {
      const { state } = createState({
        annotations: [kjvNote()],
        translations: [translation("arb_vdv", "VDV")],
      });
      renderPane(state);

      expect(state.today.getVerseText).toHaveBeenCalledWith(
        "arb_vdv",
        "GEN",
        1,
        5
      );
      expect(
        container.querySelector(".sb-content-quote-translation")?.textContent
      ).toBe("VDV");
    });

    it("opens the note with its translation, so the passage opens in it", () => {
      const { state } = createState({
        annotations: [kjvNote()],
        translations: [translation("arb_vdv", "VDV")],
      });
      renderPane(state);

      act(() => {
        (
          container.querySelector(".sb-content-quote") as HTMLButtonElement
        ).click();
      });

      expect(onOpenAnnotationThread).toHaveBeenCalledWith(
        expect.objectContaining({ id: "a", translationId: "arb_vdv" })
      );
      expect(onOpenPassage).not.toHaveBeenCalled();
    });

    it("quotes an older note that names no translation in the default one, untagged", () => {
      const { state } = createState({
        annotations: [annotation("a", "<p>note</p>", 5)],
      });
      renderPane(state);

      expect(state.today.getVerseText).toHaveBeenCalledWith("BSB", "GEN", 1, 5);
      expect(
        container.querySelector(".sb-content-quote-translation")
      ).toBeNull();
    });
  });

  describe("replies", () => {
    function reply(replyToUserId: string): Annotation {
      const base = annotation("r", "<p>Agreed</p>", 5);
      return {
        ...base,
        data: { ...base.data, replyTo: "parent", replyToUserId },
      } as Annotation;
    }

    const metaText = () =>
      container.querySelector(".sb-content-annotation-meta")?.textContent;

    it("says whose note a reply answers", async () => {
      const { state } = createState({
        annotations: [reply("ana-id")],
        profileNames: { "ana-id": "Ana" },
      });
      renderPane(state);

      await vi.waitFor(() => expect(metaText()).toContain("Reply to Ana"));
    });

    it("says just Reply when it answers the user's own note", async () => {
      const { state } = createState({
        annotations: [reply("user-1")],
        profileNames: { "user-1": "Me" },
      });
      renderPane(state);
      await act(async () => {
        await Promise.resolve();
      });

      expect(metaText()).toContain("Reply");
      expect(metaText()).not.toContain("Reply to");
    });

    it("leaves a note that isn't a reply unlabelled", () => {
      const { state } = createState({
        annotations: [annotation("a", "<p>note</p>")],
      });
      renderPane(state);

      expect(
        container.querySelector(".sb-content-annotation-reply-to")
      ).toBeNull();
    });

    async function clickQuote() {
      await act(async () => {
        (
          container.querySelector(".sb-content-quote") as HTMLButtonElement
        ).click();
      });
    }

    const parent = annotation("parent", "<p>The note</p>", 5);

    it("opens a reply in Discover, like a note", async () => {
      const target = reply("ana-id");
      const { state, openModal } = createState({
        annotations: [target],
        visibleChapterNotes: [parent, target],
      });
      renderPane(state);

      await clickQuote();

      expect(onOpenAnnotationThread).toHaveBeenCalledWith(target);
      expect(onOpenPassage).not.toHaveBeenCalled();
      expect(openModal).not.toHaveBeenCalled();
    });

    it("opens a reply whose note is gone the same way, since Discover still shows it", async () => {
      const target = reply("ana-id");
      const { state, openModal } = createState({
        annotations: [target],
        visibleChapterNotes: [target],
      });
      renderPane(state);

      await clickQuote();

      expect(onOpenAnnotationThread).toHaveBeenCalledWith(target);
      expect(openModal).not.toHaveBeenCalled();
    });
  });

  /**
   * Picks Delete from the first annotation card's menu, and waits for its
   * confirmation, which first counts the note's replies.
   */
  async function chooseAnnotationDelete() {
    act(() => {
      (
        container.querySelector(".sb-content-kebab") as HTMLButtonElement
      ).click();
    });
    const deleteItem = Array.from(
      document.querySelectorAll(".sb-context-menu-item")
    ).find((el) => el.textContent?.includes("Delete")) as HTMLButtonElement;
    await act(async () => {
      deleteItem.click();
    });
  }

  // Once confirmed, deleting hides the card immediately rather than waiting
  // on the server — a note that stays on screen after "Delete" reads as a
  // failure.
  it("asks before deleting an annotation, then removes it from the list and the record", async () => {
    const target = annotation("a", "<p>note</p>");
    const { state, removeAnnotation, deleteAnnotationAndRefresh, openModal } =
      createState({
        annotations: [target],
      });
    renderPane(state);

    await chooseAnnotationDelete();

    expect(removeAnnotation).not.toHaveBeenCalled();
    const dialog = renderOpenedModal(openModal);
    expect(dialog.textContent).toContain(
      "Delete the annotation on Genesis 1:1? This can't be undone."
    );

    await confirmDelete(dialog);

    expect(removeAnnotation).toHaveBeenCalledWith("a");
    expect(deleteAnnotationAndRefresh).toHaveBeenCalledWith(target);
  });

  describe("deleting a note with replies", () => {
    const note = annotation("a", "<p>note</p>");
    function replyTo(id: string, html: string, userId: string): Annotation {
      const base = annotation(id, html);
      return {
        ...base,
        data: { ...base.data, replyTo: "a", userId },
      } as Annotation;
    }
    const myReply = replyTo("my-reply", "<p>Mine</p>", "user-1");
    const friendReply = replyTo("friend-reply", "<p>A friend's</p>", "ana-id");

    it("counts every reply, friends' too, and deletes only the note", async () => {
      const { state, openModal, removeAnnotation, deleteAnnotationAndRefresh } =
        createState({
          annotations: [note, myReply],
          visibleChapterNotes: [note, myReply, friendReply],
        });
      renderPane(state);

      await chooseAnnotationDelete();
      const dialog = renderOpenedModal(openModal);
      expect(dialog.textContent).toContain(
        "Its 2 replies will still be shown."
      );
      expect(dialog.querySelector("input[type=checkbox]")).toBeNull();

      await confirmDelete(dialog);

      expect(deleteAnnotationAndRefresh).toHaveBeenCalledTimes(1);
      expect(deleteAnnotationAndRefresh).toHaveBeenCalledWith(note);
      expect(removeAnnotation).toHaveBeenCalledWith("a");
      expect(removeAnnotation).not.toHaveBeenCalledWith("my-reply");
    });

    it("counts only your own replies when the chapter's notes couldn't be read", async () => {
      const { state, openModal } = createState({
        annotations: [note, myReply],
        visibleChapterNotes: null,
      });
      renderPane(state);

      await chooseAnnotationDelete();

      expect(renderOpenedModal(openModal).textContent).toContain(
        "Its 1 reply will still be shown."
      );
    });
  });

  // A filter for a section with nothing in it used to render nothing at all:
  // the empty message counted every section, and the other sections still
  // had content.
  it("says a chosen section is empty even when other sections aren't", () => {
    const { state, filter } = createState({
      annotations: [annotation("a", "<p>note</p>")],
    });
    renderPane(state);

    act(() => {
      filter.value = "playlists";
    });

    expect(container.querySelector(".sb-content-section")).toBeNull();
    expect(
      container.querySelector(".sb-content-status")?.textContent
    ).toContain("Playlists you create will show up here.");
  });

  it("keeps a search's 'no matches' message when a section is chosen", () => {
    const { state, filter, query } = createState({
      annotations: [annotation("a", "<p>note about light</p>")],
    });
    renderPane(state);

    act(() => {
      filter.value = "annotations";
      query.value = "nothing here";
    });

    expect(
      container.querySelector(".sb-content-status")?.textContent
    ).toContain("Nothing matches");
  });

  // Without the rollback the note vanished from the screen while still
  // sitting in the record.
  it("puts an annotation back and says so when the server delete fails", async () => {
    const target = annotation("a", "<p>note</p>");
    const { state, removeAnnotation, restoreAnnotation, openModal, toast } =
      createState({
        annotations: [target],
        deleteError: new Error("nope"),
      });
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    renderPane(state);

    await chooseAnnotationDelete();
    await confirmDelete(renderOpenedModal(openModal));

    expect(removeAnnotation).toHaveBeenCalledWith("a");
    expect(restoreAnnotation).toHaveBeenCalledWith(target);
    expect(toast).toHaveBeenCalledWith("Couldn't delete the annotation.");
    consoleError.mockRestore();
  });

  it("hands an annotation to the editor from the menu", () => {
    const target = annotation("a", "<p>note</p>");
    const { state } = createState({ annotations: [target] });
    renderPane(state);

    act(() => {
      (
        container.querySelector(".sb-content-kebab") as HTMLButtonElement
      ).click();
    });
    const editItem = Array.from(
      document.querySelectorAll(".sb-context-menu-item")
    ).find((el) => el.textContent?.includes("Edit")) as HTMLButtonElement;
    act(() => {
      editItem.click();
    });

    expect(onEditAnnotation).toHaveBeenCalledWith(target);
  });

  /**
   * Reading plans (issue #1798) sit beside playlists and read the same way: a
   * Discover row that opens the plan, with a menu for edit and delete.
   */
  describe("reading plans", () => {
    const planRows = () =>
      Array.from(container.querySelectorAll<HTMLElement>(".sb-content-plan"));
    const planTitles = () =>
      planRows().map(
        (row) => row.querySelector(".sb-discover-item-title")?.textContent
      );
    const planStatuses = () =>
      planRows().map(
        (row) =>
          row.querySelector(".sb-content-plan-status")?.textContent ?? null
      );

    const openPlanMenu = () => {
      const trigger = container.querySelector<HTMLButtonElement>(
        ".sb-content-plan .sb-discover-item-menu"
      );
      if (!trigger) throw new Error("The plan options button did not render.");
      act(() => {
        trigger.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
    };

    const clickMenuItem = (label: string) => {
      const item = menuItems().find((el) => el.textContent?.includes(label));
      if (!item) throw new Error(`${label} was not in the options menu.`);
      act(() => {
        item.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
    };

    it("lists the user's plans newest first, with where each one is up to", () => {
      const older = readingPlan("plan-1", "Psalms in a month", {
        createdAtMs: PLAN_CREATED_MS - 1000,
      });
      const draft = readingPlan("plan-2", "Gospels", { status: "draft" });
      const { state } = createState({ readingPlans: [older, draft] });
      renderPane(state);

      expect(sectionTitles()).toEqual(["Reading plans"]);
      expect(planTitles()).toEqual(["Gospels", "Psalms in a month"]);
      expect(planStatuses()).toEqual(["Draft", "Not started"]);
    });

    it("shows how far along a started plan is", () => {
      const plan = readingPlan("plan-1", "Genesis", { sessions: 3 });
      const { state } = createState({
        readingPlans: [plan],
        readingPlanProgresses: [startedProgress(plan)],
      });
      renderPane(state);

      expect(planStatuses()).toEqual(["Day 1 of 3"]);
    });

    describe("with the clock a week after the plan began", () => {
      beforeEach(() => {
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(PLAN_CREATED_MS + 7 * 24 * 60 * 60 * 1000);
      });
      afterEach(() => {
        vi.useRealTimers();
      });

      it("marks a plan with every session read as completed", () => {
        const plan = readingPlan("plan-1", "Genesis", { sessions: 3 });
        const { state } = createState({
          readingPlans: [plan],
          readingPlanProgresses: [progressWithSessionsDone(plan, 3)],
        });
        renderPane(state);

        expect(planStatuses()).toEqual(["Completed"]);
      });

      it("counts sessions read for a self-paced plan", () => {
        const plan = readingPlan("plan-1", "Genesis", { sessions: 3 });
        const { state } = createState({
          readingPlans: [plan],
          readingPlanProgresses: [
            progressWithSessionsDone(plan, 1, { selfPaced: true }),
          ],
        });
        renderPane(state);

        expect(planStatuses()).toEqual(["1/3 sessions"]);
      });
    });

    it("leaves out the status of a started plan whose contents haven't loaded", () => {
      const plan = readingPlan("plan-1", "Genesis", { sessions: 3 });
      const { state } = createState({
        readingPlans: [plan],
        readingPlanProgresses: [startedProgress(plan)],
        fullReadingPlans: [],
      });
      renderPane(state);

      expect(planTitles()).toEqual(["Genesis"]);
      expect(planStatuses()).toEqual([null]);
    });

    it("names an untitled plan", () => {
      const { state } = createState({
        readingPlans: [readingPlan("plan-1", null)],
      });
      renderPane(state);

      expect(planTitles()).toEqual(["Untitled plan"]);
    });

    it("opens a plan from its row", () => {
      const plan = readingPlan("plan-1", "Genesis");
      const { state } = createState({ readingPlans: [plan] });
      renderPane(state);

      act(() => {
        planRows()[0]!.click();
      });

      expect(onOpenReadingPlan).toHaveBeenCalledWith(plan);
    });

    it("edits a plan from its options menu, without also opening it", () => {
      const plan = readingPlan("plan-1", "Genesis");
      const { state } = createState({ readingPlans: [plan] });
      renderPane(state);
      openPlanMenu();
      clickMenuItem("Edit");

      expect(onEditReadingPlan).toHaveBeenCalledWith(plan);
      expect(onOpenReadingPlan).not.toHaveBeenCalled();
    });

    it("offers the same menu as the Plans pane, with no Share on a draft", () => {
      const { state } = createState({
        readingPlans: [readingPlan("plan-1", "Genesis")],
      });
      renderPane(state);
      openPlanMenu();

      expect(menuItems().map((item) => item.textContent)).toEqual([
        "shareShare",
        "editEdit",
        "deleteDelete",
      ]);

      act(() => {
        render(null, container);
      });
      const { state: draftState } = createState({
        readingPlans: [readingPlan("plan-2", "Gospels", { status: "draft" })],
      });
      renderPane(draftState);
      openPlanMenu();

      expect(menuItems().map((item) => item.textContent)).toEqual([
        "editEdit",
        "deleteDelete",
      ]);
    });

    /**
     * Renders the confirmation the modal host would show for the last modal
     * opened. Returns the element to click through and a way to clean it up.
     */
    const renderLastModal = (openModal: Mock) => {
      const registration = openModal.mock.calls.at(-1)![0] as {
        content: () => Parameters<typeof render>[0];
      };
      const host = document.createElement("div");
      document.body.appendChild(host);
      act(() => {
        render(registration.content(), host);
      });
      return {
        host,
        cleanup: () => {
          render(null, host);
          host.remove();
        },
      };
    };

    // Deleting erases the plan and the user's progress through it for good,
    // so the menu item alone must not be enough.
    it("asks before deleting a plan, then deletes it", async () => {
      const plan = readingPlan("plan-1", "Genesis");
      const { state, openModal, deleteReadingPlan } = createState({
        readingPlans: [plan],
      });
      renderPane(state);
      openPlanMenu();
      clickMenuItem("Delete");

      expect(deleteReadingPlan).not.toHaveBeenCalled();
      expect(openModal).toHaveBeenCalledTimes(1);

      const modal = renderLastModal(openModal);
      expect(modal.host.textContent).toContain('Delete "Genesis"?');
      act(() => {
        modal.host
          .querySelector<HTMLButtonElement>(".sb-session-settings-end")!
          .click();
      });

      await vi.waitFor(() => {
        expect(deleteReadingPlan).toHaveBeenCalledWith(plan);
      });
      modal.cleanup();
    });

    it("says so when a plan could not be deleted", async () => {
      const plan = readingPlan("plan-1", "Genesis");
      const { state, openModal, toast } = createState({
        readingPlans: [plan],
        deleteReadingPlanError: new Error("nope"),
      });
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      renderPane(state);
      openPlanMenu();
      clickMenuItem("Delete");

      const modal = renderLastModal(openModal);
      act(() => {
        modal.host
          .querySelector<HTMLButtonElement>(".sb-session-settings-end")!
          .click();
      });

      await vi.waitFor(() => {
        expect(toast).toHaveBeenCalledWith("Couldn't delete the reading plan.");
      });
      modal.cleanup();
      consoleError.mockRestore();
    });

    it("finds a plan by its title or description", () => {
      const { state, query } = createState({
        readingPlans: [
          readingPlan("plan-1", "Genesis", { description: "the beginning" }),
          readingPlan("plan-2", "Psalms"),
        ],
      });
      renderPane(state);

      act(() => {
        query.value = "beginning";
      });

      expect(planTitles()).toEqual(["Genesis"]);
    });

    it("previews only the first few plans until See all", () => {
      const { state, filter } = createState({
        readingPlans: ["a", "b", "c", "d"].map((n) =>
          readingPlan(`plan-${n}`, `Plan ${n}`)
        ),
      });
      renderPane(state);

      expect(planRows()).toHaveLength(3);

      act(() => {
        container
          .querySelector<HTMLButtonElement>(".sb-content-see-all")!
          .click();
      });

      expect(filter.value).toBe("reading-plans");
      expect(planRows()).toHaveLength(4);
    });

    it("says the plans section is empty when that filter is chosen", () => {
      const { state, filter } = createState({ saves: [save("b1")] });
      renderPane(state);

      act(() => {
        filter.value = "reading-plans";
      });

      expect(
        container.querySelector(".sb-content-status")?.textContent
      ).toContain("Reading plans you create will show up here.");
    });
  });
});

/**
 * The pills carry the same options menu the saves sidebar gives each
 * save. Remove is not folder-scoped here as it is there: this list is
 * flat, so there is no folder to remove from, and it removes the save
 * outright — the same thing the edit modal's "Remove from all folders" does.
 */
describe("YourContentPane save options", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    document.body.innerHTML = "";
  });

  const renderWithSave = () => {
    const created = createState({ saves: [save("b1")] });
    act(() => {
      render(
        <YourContentPane
          state={created.state}
          onOpenPassage={vi.fn()}
          onOpenAnnotationThread={vi.fn()}
          onPlayPlaylist={vi.fn()}
          onOpenSavedPlaylist={vi.fn()}
          onEditPlaylist={vi.fn()}
          onEditAnnotation={vi.fn()}
          onCreatePlaylist={vi.fn()}
          onOpenReadingPlan={vi.fn()}
          onEditReadingPlan={vi.fn()}
          onCreateReadingPlan={vi.fn()}
          onEditCustomization={vi.fn()}
          onCreateCustomization={vi.fn()}
        />,
        container
      );
    });
    return created;
  };

  // The menu portals into `document.body`, not the pane.
  const openMenu = () => {
    const trigger = container.querySelector<HTMLButtonElement>(
      ".sb-content-save-menu"
    );
    if (!trigger) throw new Error("The save options button did not render.");
    act(() => {
      trigger.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  };

  const menuItems = () =>
    Array.from(
      document.body.querySelectorAll<HTMLElement>(".sb-context-menu-item")
    );
  /** An item's words, without its icon's ligature name. */
  const itemLabel = (item: HTMLElement) =>
    item.querySelector(":scope > span:not(.sb-context-menu-item-icon)")
      ?.textContent;

  it("gives every save an options button", () => {
    renderWithSave();

    expect(container.querySelectorAll(".sb-content-save-menu")).toHaveLength(1);
  });

  it("offers edit and delete, each with an icon", () => {
    renderWithSave();
    openMenu();

    expect(menuItems().map(itemLabel)).toEqual(["Edit", "Delete"]);
    expect(
      menuItems().map(
        (item) => item.querySelector(".sb-context-menu-item-icon")?.textContent
      )
    ).toEqual(["edit", "delete"]);
  });

  /** Picks Delete from the save's menu and renders the confirmation. */
  const chooseDelete = (openModal: ReturnType<typeof vi.fn>) => {
    openMenu();
    const remove = menuItems().find((item) => itemLabel(item) === "Delete");
    if (!remove) throw new Error("Delete was not in the menu.");
    act(() => {
      remove.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(openModal).toHaveBeenCalledTimes(1);
    const modal = openModal.mock.calls[0]![0] as {
      content: () => preact.ComponentChildren;
    };
    const dialog = document.createElement("div");
    act(() => render(<>{modal.content()}</>, dialog));
    return dialog;
  };

  it("asks before deleting a save, then deletes it", async () => {
    const { removeSave, openModal } = renderWithSave();

    const dialog = chooseDelete(openModal);
    expect(removeSave).not.toHaveBeenCalled();
    expect(dialog.textContent).toContain(
      "Delete save for Psalm 23? This can't be undone."
    );

    await act(async () => {
      dialog
        .querySelector<HTMLButtonElement>(".sb-session-settings-end")!
        .click();
    });

    expect(removeSave).toHaveBeenCalledWith("b1");
  });

  it("offers to remove a save that's in several folders from just the one it's listed under", () => {
    const created = createState({
      saveCategories: ["My Saves", "Sermon prep"],
      saves: [{ ...save("b1"), categories: ["My Saves", "Sermon prep"] }],
    });
    act(() => {
      render(
        <YourContentPane
          state={created.state}
          onOpenPassage={vi.fn()}
          onOpenAnnotationThread={vi.fn()}
          onPlayPlaylist={vi.fn()}
          onOpenSavedPlaylist={vi.fn()}
          onEditPlaylist={vi.fn()}
          onEditAnnotation={vi.fn()}
          onCreatePlaylist={vi.fn()}
          onOpenReadingPlan={vi.fn()}
          onEditReadingPlan={vi.fn()}
          onCreateReadingPlan={vi.fn()}
          onEditCustomization={vi.fn()}
          onCreateCustomization={vi.fn()}
        />,
        container
      );
    });

    // The save's card under "Sermon prep", the second folder.
    const menus = container.querySelectorAll<HTMLButtonElement>(
      ".sb-content-save-menu"
    );
    expect(menus).toHaveLength(2);
    act(() => {
      menus[1]!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(menuItems().map(itemLabel)).toEqual(["Edit", "Remove from folder"]);
    expect(
      menuItems().map(
        (item) => item.querySelector(".sb-context-menu-item-icon")?.textContent
      )
    ).toEqual(["edit", "folder_delete"]);

    act(() => {
      menuItems()[1]!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(created.removeSaveFromCategory).toHaveBeenCalledWith(
      "b1",
      "Sermon prep"
    );
    expect(created.removeSave).not.toHaveBeenCalled();
    expect(created.openModal).not.toHaveBeenCalled();
  });

  it("does not open the passage when the options button is used", () => {
    // The pill and the menu are siblings, so the menu must not fall through
    // to the pill's own click.
    const onOpenPassage = vi.fn();
    const created = createState({ saves: [save("b1")] });
    act(() => {
      render(
        <YourContentPane
          state={created.state}
          onOpenPassage={onOpenPassage}
          onOpenAnnotationThread={vi.fn()}
          onPlayPlaylist={vi.fn()}
          onOpenSavedPlaylist={vi.fn()}
          onEditPlaylist={vi.fn()}
          onEditAnnotation={vi.fn()}
          onCreatePlaylist={vi.fn()}
          onOpenReadingPlan={vi.fn()}
          onEditReadingPlan={vi.fn()}
          onCreateReadingPlan={vi.fn()}
          onEditCustomization={vi.fn()}
          onCreateCustomization={vi.fn()}
        />,
        container
      );
    });
    openMenu();

    expect(onOpenPassage).not.toHaveBeenCalled();
  });
});

/**
 * Clearing a highlight follows the same optimistic pattern as deleting an
 * annotation on this screen: drop it from the list at once, then put it back
 * if the server call fails.
 */
describe("YourContentPane clearing a highlight", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    document.body.innerHTML = "";
  });

  const renderWithHighlight = (options: StateOptions = {}) => {
    const created = createState({ highlights: [highlight("JHN")], ...options });
    act(() => {
      render(
        <YourContentPane
          state={created.state}
          onOpenPassage={vi.fn()}
          onOpenAnnotationThread={vi.fn()}
          onPlayPlaylist={vi.fn()}
          onOpenSavedPlaylist={vi.fn()}
          onEditPlaylist={vi.fn()}
          onEditAnnotation={vi.fn()}
          onCreatePlaylist={vi.fn()}
          onOpenReadingPlan={vi.fn()}
          onEditReadingPlan={vi.fn()}
          onCreateReadingPlan={vi.fn()}
          onEditCustomization={vi.fn()}
          onCreateCustomization={vi.fn()}
        />,
        container
      );
    });
    return created;
  };

  const openMenu = () => {
    const trigger = container.querySelector<HTMLButtonElement>(
      ".sb-content-highlight-row .sb-content-kebab"
    );
    if (!trigger)
      throw new Error("The highlight's menu button did not render.");
    act(() => {
      trigger.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  };

  const deleteItem = () => {
    const item = Array.from(
      document.body.querySelectorAll<HTMLElement>(".sb-context-menu-item")
    ).find((candidate) => candidate.textContent?.includes("Delete"));
    if (!item) throw new Error("Delete was not in the menu.");
    return item;
  };

  /** Picks Delete from the highlight's menu and renders the confirmation. */
  const chooseDelete = (openModal: ReturnType<typeof vi.fn>) => {
    openMenu();
    act(() => {
      deleteItem().dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    return renderOpenedModal(openModal);
  };

  it("gives every highlight a menu offering Delete, with an icon", () => {
    renderWithHighlight();
    openMenu();

    expect(
      deleteItem().querySelector(".sb-context-menu-item-icon")?.textContent
    ).toBe("delete");
  });

  it("asks before deleting a highlight, then clears it from the list and on the server", async () => {
    const { removeHighlight, unhighlightVerse, restoreHighlight, openModal } =
      renderWithHighlight();

    const dialog = chooseDelete(openModal);
    expect(removeHighlight).not.toHaveBeenCalled();
    expect(dialog.textContent).toContain(
      "Delete the highlight on John 1:1? This can't be undone."
    );

    await confirmDelete(dialog);

    expect(removeHighlight).toHaveBeenCalledWith(highlight("JHN"));
    expect(unhighlightVerse).toHaveBeenCalledWith("BSB", "JHN", 1, 1);
    expect(restoreHighlight).not.toHaveBeenCalled();
  });

  it("puts the highlight back and says so when the server call fails", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const { removeHighlight, restoreHighlight, openModal, toast } =
      renderWithHighlight({
        unhighlightError: new Error("offline"),
      });

    await confirmDelete(chooseDelete(openModal));

    expect(removeHighlight).toHaveBeenCalled();
    expect(restoreHighlight).toHaveBeenCalledWith(highlight("JHN"));
    expect(toast).toHaveBeenCalledWith("Couldn't delete the highlight.");
    expect(consoleError).toHaveBeenCalled();
  });

  it("does not open the passage when the menu is used", () => {
    const onOpenPassage = vi.fn();
    const created = createState({ highlights: [highlight("JHN")] });
    act(() => {
      render(
        <YourContentPane
          state={created.state}
          onOpenPassage={onOpenPassage}
          onOpenAnnotationThread={vi.fn()}
          onPlayPlaylist={vi.fn()}
          onOpenSavedPlaylist={vi.fn()}
          onEditPlaylist={vi.fn()}
          onEditAnnotation={vi.fn()}
          onCreatePlaylist={vi.fn()}
          onOpenReadingPlan={vi.fn()}
          onEditReadingPlan={vi.fn()}
          onCreateReadingPlan={vi.fn()}
          onEditCustomization={vi.fn()}
          onCreateCustomization={vi.fn()}
        />,
        container
      );
    });
    openMenu();

    expect(onOpenPassage).not.toHaveBeenCalled();
  });
});
