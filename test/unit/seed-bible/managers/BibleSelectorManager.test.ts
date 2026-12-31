// @vitest-environment jsdom
import { createBibleDataManager } from "@packages/seed-bible/seed-bible/managers/BibleDataManager";
import { FreeUseBibleAPI } from "@packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";
import type { Translation } from "@packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";
import type { BibleReadingState } from "@packages/seed-bible/seed-bible/managers/BibleReadingManager";
import {
  type BibleSelectorState,
  createBibleSelectorState,
} from "@packages/seed-bible/seed-bible/managers/BibleSelectorManager";
import { createTabsLayout } from "@packages/seed-bible/seed-bible/managers/TabsLayoutManager";
import type { TabSlot } from "@packages/seed-bible/seed-bible/managers/TabsLayoutManager";
import { createTabs } from "@packages/seed-bible/seed-bible/managers/TabsManager";
import {
  EXAMPLE_API_ENDPOINT,
  type WebResponseMap,
  createExampleManagerResponseMap,
} from "./testUtils/mockBibleApiData";
import { effect, signal } from "@preact/signals";
import {
  makeExampleUrl,
  createResponse,
  translations,
  bsbBooks,
  makeChapter,
  nivBooks,
} from "./testUtils/mockBibleApiData";
import {
  createInMemoryTranslationStore,
  type OfflineTranslationStore,
} from "@packages/seed-bible/seed-bible/managers/OfflineTranslationStore";
import {
  createStreamingResponse,
  makeCompleteTranslation,
} from "./testUtils/mockBibleApiData";
import { createNavigationManager } from "@packages/seed-bible/seed-bible/managers/NavigationManager";
import { createModalManager } from "@packages/seed-bible/seed-bible/managers/ModalManager";
import type { Mock } from "vitest";
import { createI18nManager } from "@packages/seed-bible/seed-bible/i18n";

let webGetMock: Mock;
const originalFetch = globalThis.fetch;

beforeEach(() => {
  window.localStorage.clear();
  // The UI-language switch prompt is once-per-session, so a leftover marker
  // would silently make later tests pass for the wrong reason.
  window.sessionStorage.clear();
  // Each test builds its own NavigationManager from window.location, so start
  // from a clean path instead of inheriting the previous test's reading URL.
  window.history.replaceState(null, "", "/");
  webGetMock = vi.fn();
  globalThis.fetch = webGetMock;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  // Clear URL params written by syncSignalsToUrl (e.g. `?selector=open`) so they
  // don't leak into the next test's selector instance.
  window.history.replaceState(null, "", window.location.pathname);
});

function setWebResponses(responses: WebResponseMap): void {
  webGetMock.mockImplementation((url: string) => {
    const response = responses[url];
    if (!response) {
      throw new Error(`No mocked response for ${url}`);
    }
    return Promise.resolve(response);
  });
}

function createApi(): FreeUseBibleAPI {
  return new FreeUseBibleAPI(EXAMPLE_API_ENDPOINT);
}

function createDataManager(offlineStore?: OfflineTranslationStore) {
  return createBibleDataManager(createApi(), { offlineStore });
}

function createHighlightsManagerMock() {
  return {
    getChapterHighlights: vi.fn().mockReturnValue(signal({ highlights: [] })),
  };
}

function createLoginManagerMock() {
  const userId = signal<string | null>(null);
  const profile = signal<{
    name: string;
    config?: Record<string, unknown>;
  } | null>(null);
  const updateProfile = vi.fn((newData: Record<string, unknown>) => {
    profile.value = {
      ...(profile.value ?? { name: "" }),
      ...newData,
    } as { name: string; config?: Record<string, unknown> };
  });
  // Logged-out writes land here rather than on the profile, so the mock needs
  // it for any code path that saves while signed out.
  const localConfig = signal<Record<string, unknown>>({});
  return { userId, profile, localConfig, profilePromise: null, updateProfile };
}

function createSettingsManagerMock() {
  return {
    settings: signal({
      bookOrientation: "traditional",
    }),
  };
}

function createSidebarManagerMock() {
  return {
    isMobileOpen: signal(false),
    openSidebar: vi.fn(),
  };
}

function createSavesManagerMock() {
  return {
    saves: signal([]),
  };
}

function createI18nManagerMock() {
  return {
    maybePromptUiLanguageSwitch: vi.fn(),
  };
}

function createSelectorState(
  dataManager: ReturnType<typeof createDataManager>,
  tabsManager: ReturnType<typeof createTabs>,
  tabsLayoutManager: ReturnType<typeof createTabsLayout>,
  login: ReturnType<typeof createLoginManagerMock> = createLoginManagerMock(),
  i18n: unknown = createI18nManagerMock()
): BibleSelectorState {
  return createBibleSelectorState(
    dataManager,
    tabsManager,
    tabsLayoutManager,
    createSettingsManagerMock() as any,
    createSidebarManagerMock() as any,
    createSavesManagerMock() as any,
    createNavigationManager(),
    login as any,
    i18n as any,
    createModalManager()
  );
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

async function flushPromises(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

async function waitForInitialLoad(state: BibleReadingState): Promise<void> {
  await waitFor(() => state.loading.value === false);
}

function getDisplayedBookIds(selector: BibleSelectorState): string[] {
  const oldTestament = selector.groupedBooks.value.oldTestament.map(
    (book) => book.id
  );
  const newTestament = selector.groupedBooks.value.newTestament.map(
    (book) => book.id
  );
  return [...oldTestament, ...newTestament];
}

function makeTranslationWithLanguage(props: {
  id: string;
  shortName: string;
  language: string;
  languageEnglishName: string;
}): Translation {
  const { id, shortName, language, languageEnglishName } = props;
  return {
    id,
    name: `${id} Translation`,
    englishName: `${id} Translation`,
    languageEnglishName,
    website: "https://example.com",
    licenseUrl: "https://example.com/license",
    shortName,
    language,
    textDirection: "ltr",
    availableFormats: ["json"],
    listOfBooksApiLink: `/api/${id}/books.json`,
    numberOfBooks: 66,
    totalNumberOfChapters: 1189,
    totalNumberOfVerses: 31102,
  };
}

async function createManagersWithSelectedSlot(
  offlineStore?: OfflineTranslationStore
): Promise<{
  readingState: BibleReadingState;
  slot: TabSlot;
  tabsManager: ReturnType<typeof createTabs>;
  tabsLayoutManager: ReturnType<typeof createTabsLayout>;
  dataManager: ReturnType<typeof createDataManager>;
}> {
  const dataManager = createDataManager(offlineStore);
  const navigation = createNavigationManager();
  const tabsManager = createTabs(
    navigation,
    dataManager,
    createHighlightsManagerMock() as any,
    {} as any,
    createI18nManager(navigation, ["en"]),
    createLoginManagerMock() as any
  );
  const tabsLayoutManager = createTabsLayout(tabsManager, signal(true));

  const slot = tabsLayoutManager.slots.value[0];
  if (!slot?.tab) {
    throw new Error("Expected an initial slot with a tab.");
  }

  const readingState = slot.tab.readingState;
  await waitForInitialLoad(readingState);
  await readingState.selectTranslation("BSB");
  await readingState.selectChapter("GEN", 1);

  return {
    readingState,
    slot,
    tabsManager,
    tabsLayoutManager,
    dataManager,
  };
}

describe("createBibleSelectorState", () => {
  let logSpy: Mock;

  beforeEach(() => {
    logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
  });

  afterEach(() => {
    logSpy.mockRestore();
  });

  it("changes the language view when browser storage is full", async () => {
    setWebResponses(createExampleManagerResponseMap());
    const { dataManager, tabsManager, tabsLayoutManager } =
      await createManagersWithSelectedSlot();
    const selector = createSelectorState(
      dataManager,
      tabsManager,
      tabsLayoutManager
    );
    const saves = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new DOMException("Storage is full", "QuotaExceededError");
      });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    try {
      expect(() => {
        selector.showAllLanguages.value = "popular";
      }).not.toThrow();
      expect(selector.showAllLanguages.value).toBe("popular");
    } finally {
      saves.mockRestore();
      warn.mockRestore();
    }
  });

  it("setOpen() opens the selector and displays books", async () => {
    setWebResponses(createExampleManagerResponseMap());
    const { dataManager, slot, tabsManager, tabsLayoutManager } =
      await createManagersWithSelectedSlot();

    const selector = createSelectorState(
      dataManager,
      tabsManager,
      tabsLayoutManager
    );
    await selector.setOpen(true, slot);

    expect(selector.isOpen.value).toBe(true);
    expect(getDisplayedBookIds(selector)).toEqual(["GEN", "EXO", "MAT"]);
    expect(selector.expandedBookId.value).toBe("GEN");
  });

  describe("when the translation catalog hasn't been downloaded yet", () => {
    let errorSpy: Mock;
    const catalogUrl = makeExampleUrl("/api/available_translations.json");

    beforeEach(() => {
      errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(async () => {
      // Let any background catalog rejection log while the spy is still up.
      await flushPromises();
      errorSpy.mockRestore();
    });

    /**
     * A selector over a reader that has loaded its own translation but, like a
     * real first visit, never the full catalog. `catalogResponse` decides what
     * the catalog request does from here on.
     */
    async function createFirstVisitSelector(
      catalogResponse: () => Promise<unknown>
    ) {
      const responses = createExampleManagerResponseMap();
      setWebResponses(responses);
      const managers = await createManagersWithSelectedSlot();
      const dataManager = createDataManager();
      // Only the reader's translation is known: the reader loads its own books,
      // never the catalog.
      await dataManager.getTranslationBooks(
        managers.slot.tab!.readingState.translationId.value!
      );
      webGetMock.mockImplementation((url: string) =>
        url === catalogUrl ? catalogResponse() : Promise.resolve(responses[url])
      );
      const tabsManager = managers.tabsManager;
      const selector = createSelectorState(
        dataManager,
        tabsManager,
        managers.tabsLayoutManager
      );
      return { ...managers, dataManager, selector, responses };
    }

    it("shows the slot's books even when the catalog fails to load", async () => {
      const { selector, slot } = await createFirstVisitSelector(() =>
        Promise.reject(new Error("Network error"))
      );

      await selector.setOpen(true, slot);

      expect(selector.isOpen.value).toBe(true);
      expect(selector.error.value).toBeNull();
      expect(selector.booksStatus.value).toBe("ready");
      expect(getDisplayedBookIds(selector)).toEqual(["GEN", "EXO", "MAT"]);
      await waitFor(() => selector.catalogStatus.value === "failed");
    });

    it("fills in the translation list once the background catalog download finishes", async () => {
      let resolveCatalog!: () => void;
      const { selector, slot, dataManager, responses } =
        await createFirstVisitSelector(
          () =>
            new Promise((resolve) => {
              resolveCatalog = () => resolve(responses[catalogUrl]);
            })
        );

      await selector.setOpen(true, slot);

      expect(getDisplayedBookIds(selector)).toEqual(["GEN", "EXO", "MAT"]);
      expect(selector.catalogStatus.value).toBe("loading");
      expect(dataManager.catalogLoaded.value).toBe(false);

      resolveCatalog();
      await waitFor(() => selector.catalogStatus.value === "loaded");

      expect(dataManager.catalogLoaded.value).toBe(true);
      expect(selector.availableTranslations.value.map((t) => t.id)).toEqual(
        expect.arrayContaining(translations.translations.map((t) => t.id))
      );
    });

    it("loads the full catalog when the failed download is retried", async () => {
      let catalogFails = true;
      const { selector, slot, responses } = await createFirstVisitSelector(
        () =>
          catalogFails
            ? Promise.reject(new Error("Network error"))
            : Promise.resolve(responses[catalogUrl])
      );

      await selector.setOpen(true, slot);
      await waitFor(() => selector.catalogStatus.value === "failed");

      catalogFails = false;
      selector.retryCatalog();
      await waitFor(() => selector.catalogStatus.value === "loaded");

      expect(selector.availableTranslations.value.map((t) => t.id)).toEqual(
        expect.arrayContaining(translations.translations.map((t) => t.id))
      );
    });
  });

  describe("book grid loading and failure", () => {
    let errorSpy: Mock;

    beforeEach(() => {
      errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(async () => {
      await flushPromises();
      errorSpy.mockRestore();
    });

    async function createSelectorWithUncachedBooks(
      booksResponse: (
        responses: WebResponseMap,
        url: string
      ) => Promise<unknown>
    ) {
      const responses = createExampleManagerResponseMap();
      setWebResponses(responses);
      const managers = await createManagersWithSelectedSlot();
      // A fresh data manager has nothing cached, so the selector has to fetch
      // the slot's books itself.
      const dataManager = createDataManager();
      await dataManager.getTranslations();
      webGetMock.mockImplementation((url: string) =>
        url.endsWith("/books.json")
          ? booksResponse(responses, url)
          : Promise.resolve(responses[url])
      );
      const selector = createSelectorState(
        dataManager,
        managers.tabsManager,
        managers.tabsLayoutManager
      );
      return { ...managers, selector };
    }

    it("opens straight away and reports loading until the books arrive", async () => {
      let resolveBooks!: () => void;
      const { selector, slot } = await createSelectorWithUncachedBooks(
        (responses, url) =>
          new Promise((resolve) => {
            resolveBooks = () => resolve(responses[url]);
          })
      );

      const opening = selector.setOpen(true, slot);

      expect(selector.isOpen.value).toBe(true);
      expect(selector.booksStatus.value).toBe("loading");

      await waitFor(() => resolveBooks !== undefined);
      resolveBooks();
      await opening;

      expect(selector.booksStatus.value).toBe("ready");
      expect(getDisplayedBookIds(selector)).toEqual(["GEN", "EXO", "MAT"]);
    });

    it("keeps showing the books when it reopens on the translation it already has", async () => {
      setWebResponses(createExampleManagerResponseMap());
      const { tabsManager, tabsLayoutManager, dataManager, slot } =
        await createManagersWithSelectedSlot();
      const selector = createSelectorState(
        dataManager,
        tabsManager,
        tabsLayoutManager
      );
      await selector.setOpen(true, slot);
      await selector.setOpen(false);

      const statuses: string[] = [];
      const stop = effect(() => {
        statuses.push(selector.booksStatus.value);
      });
      await selector.setOpen(true, slot);
      stop();

      expect(statuses).toEqual(["ready"]);
    });

    it("reports a failure when the books can't load, and loads them on retry", async () => {
      let booksFail = true;
      const { selector, slot } = await createSelectorWithUncachedBooks(
        (responses, url) =>
          booksFail
            ? Promise.reject(new Error("Network error"))
            : Promise.resolve(responses[url])
      );

      await selector.setOpen(true, slot);

      expect(selector.isOpen.value).toBe(true);
      expect(selector.booksStatus.value).toBe("failed");

      booksFail = false;
      await selector.retryBooks();

      expect(selector.booksStatus.value).toBe("ready");
      expect(selector.error.value).toBeNull();
      expect(getDisplayedBookIds(selector)).toEqual(["GEN", "EXO", "MAT"]);
    });

    it("reports a picked translation that fails to load, and clears it when the retry works", async () => {
      let nivFails = true;
      const { selector, slot } = await createSelectorWithUncachedBooks(
        (responses, url) =>
          nivFails && url.includes("/NIV/")
            ? Promise.reject(new Error("Network error"))
            : Promise.resolve(responses[url])
      );
      await selector.setOpen(true, slot);
      selector.selectingTranslation.value = true;

      await selector.pickTranslation("NIV");

      expect(selector.translationLoad.value).toEqual({
        translationId: "NIV",
        status: "failed",
      });
      // The list stays up so the user can try again or pick another.
      expect(selector.selectingTranslation.value).toBe(true);

      nivFails = false;
      await selector.selectTranslation("NIV");

      expect(selector.translationLoad.value).toBeNull();
      expect(selector.selectedTranslationId.value).toBe("NIV");
    });

    it("keeps the latest translation when an earlier, slower load lands after it", async () => {
      let resolveNiv!: () => void;
      const { selector, slot } = await createSelectorWithUncachedBooks(
        (responses, url) =>
          url.includes("/NIV/")
            ? new Promise((resolve) => {
                resolveNiv = () => resolve(responses[url]);
              })
            : Promise.resolve(responses[url])
      );
      await selector.setOpen(true, slot);
      const slotTranslationId = selector.selectedTranslationId.value;
      selector.selectingTranslation.value = true;

      const slowPick = selector.selectTranslation("NIV");
      await waitFor(() => resolveNiv !== undefined);
      // Reopening on the slot's own translation supersedes the pending pick.
      await selector.setOpen(true, slot);
      resolveNiv();
      await slowPick;

      expect(selector.selectedTranslationId.value).toBe(slotTranslationId);
      expect(selector.loading.value).toBe(false);
    });
  });

  it("syncs the open state to the `selector` URL query param", async () => {
    setWebResponses(createExampleManagerResponseMap());
    const { dataManager, slot, tabsManager, tabsLayoutManager } =
      await createManagersWithSelectedSlot();

    const selector = createSelectorState(
      dataManager,
      tabsManager,
      tabsLayoutManager
    );

    await selector.setOpen(true, slot);
    expect(new URLSearchParams(window.location.search).get("selector")).toBe(
      "open"
    );

    await selector.setOpen(false);
    expect(new URLSearchParams(window.location.search).get("selector")).toBe(
      null
    );
  });

  it("setOpen() opens the selector and expands the current book", async () => {
    setWebResponses(createExampleManagerResponseMap());
    const { dataManager, slot, tabsManager, tabsLayoutManager } =
      await createManagersWithSelectedSlot();

    await slot.tab!.readingState.selectChapter("EXO", 2);

    const selector = createSelectorState(
      dataManager,
      tabsManager,
      tabsLayoutManager
    );
    await selector.setOpen(true, slot);

    expect(selector.isOpen.value).toBe(true);
    expect(getDisplayedBookIds(selector)).toEqual(["GEN", "EXO", "MAT"]);

    expect(selector.expandedBookId.value).toBe("EXO");
    expect(selector.bookData.value?.id).toBe("EXO");
    expect(selector.lastBookClicked.value).toBeGreaterThanOrEqual(0);
    expect(selector.highLightedButtonsID.value[2]).toBe(true);
    expect(selector.currentBookId.value).toBe("EXO");
    expect(selector.currentChapterNumber.value).toBe(2);
  });

  it("setSearch() filters books", async () => {
    setWebResponses(createExampleManagerResponseMap());
    const { dataManager, slot, tabsManager, tabsLayoutManager } =
      await createManagersWithSelectedSlot();

    const selector = createSelectorState(
      dataManager,
      tabsManager,
      tabsLayoutManager
    );

    await selector.setOpen(true, slot);

    expect(selector.isOpen.value).toBe(true);

    selector.setSearch("exo");

    expect(getDisplayedBookIds(selector).length).toBe(1);
    expect(getDisplayedBookIds(selector)).toEqual(["EXO"]);
  });

  it("setExpandedBook() sets expandedBookId", async () => {
    setWebResponses(createExampleManagerResponseMap());
    const { dataManager, slot, tabsManager, tabsLayoutManager } =
      await createManagersWithSelectedSlot();

    const selector = createSelectorState(
      dataManager,
      tabsManager,
      tabsLayoutManager
    );

    await selector.setOpen(true, slot);
    expect(selector.isOpen.value).toBe(true);

    selector.setExpandedBook("EXO");

    expect(selector.expandedBookId.value).toBe("EXO");
  });

  it("selectTranslation() selects the translation and updates the selector state", async () => {
    setWebResponses(createExampleManagerResponseMap());
    const { dataManager, readingState, slot, tabsManager, tabsLayoutManager } =
      await createManagersWithSelectedSlot();

    const selector = createSelectorState(
      dataManager,
      tabsManager,
      tabsLayoutManager
    );

    await selector.setOpen(true, slot);
    expect(selector.isOpen.value).toBe(true);

    await selector.selectTranslation("NIV");

    expect(selector.selectedTranslationId.value).toBe("NIV");

    // Should expand the first book of the selected translation
    expect(selector.expandedBookId.value).toBe("MAT");

    expect(selector.currentTranslationId.value).toBe("NIV");
    expect(selector.currentBookId.value).toBe("MAT");
    expect(selector.currentChapterNumber.value).toBe(1);
    expect(readingState.translationId.value).toBe("NIV");
    expect(readingState.bookId.value).toBe("MAT");
    expect(readingState.chapterNumber.value).toBe(1);
  });

  describe("the saved-translations-only list", () => {
    /** A selector on a device that has NIV saved and AAB not. */
    async function createSelectorWithNivSaved() {
      setWebResponses({
        ...createExampleManagerResponseMap(),
        [makeExampleUrl("/api/NIV/complete.json")]: createStreamingResponse(
          makeCompleteTranslation(nivBooks, 2)
        ),
      });
      const { dataManager, slot, tabsManager, tabsLayoutManager } =
        await createManagersWithSelectedSlot(createInMemoryTranslationStore());
      expect(await dataManager.offline.downloadTranslation("NIV")).toBe(true);

      const selector = createSelectorState(
        dataManager,
        tabsManager,
        tabsLayoutManager
      );
      return { selector, slot };
    }

    const listedTranslationIds = (selector: BibleSelectorState) =>
      selector.filteredApiTranslations.value.flatMap((group) =>
        group.translations.map((translation) => translation.id)
      );

    it("opens the translation list showing only translations saved on the device", async () => {
      const { selector, slot } = await createSelectorWithNivSaved();

      await selector.openDownloadedTranslations(slot);

      expect(selector.isOpen.value).toBe(true);
      expect(selector.selectingTranslation.value).toBe(true);
      expect(listedTranslationIds(selector)).toEqual(["NIV"]);
    });

    it("shows the full list once the translation list is closed and opened again by hand", async () => {
      const { selector, slot } = await createSelectorWithNivSaved();
      await selector.openDownloadedTranslations(slot);

      selector.selectingTranslation.value = false;
      selector.selectingTranslation.value = true;

      expect(listedTranslationIds(selector)).toEqual(
        expect.arrayContaining(["AAB", "NIV"])
      );
    });

    it("shows the full list after the selector is closed and reopened", async () => {
      const { selector, slot } = await createSelectorWithNivSaved();
      await selector.openDownloadedTranslations(slot);

      await selector.setOpen(false);
      await selector.setOpen(true, slot);
      selector.selectingTranslation.value = true;

      expect(listedTranslationIds(selector)).toEqual(
        expect.arrayContaining(["AAB", "NIV"])
      );
    });

    it("leaves the selector on its books when it couldn't open", async () => {
      const { selector } = await createSelectorWithNivSaved();

      // A fresh selector has no slot bound, and none was passed.
      await selector.openDownloadedTranslations();

      expect(selector.isOpen.value).toBe(false);
      // Otherwise the next ordinary open would land on the translation list.
      expect(selector.selectingTranslation.value).toBe(false);
    });

    it("never narrows the list when it is opened the usual way", async () => {
      const { selector, slot } = await createSelectorWithNivSaved();

      await selector.setOpen(true, slot);
      selector.selectingTranslation.value = true;

      expect(listedTranslationIds(selector)).toEqual(
        expect.arrayContaining(["AAB", "NIV"])
      );
    });
  });

  it("pickTranslation() behaves like selectTranslation() and persists the choice to the user's profile", async () => {
    setWebResponses(createExampleManagerResponseMap());
    const { dataManager, readingState, slot, tabsManager, tabsLayoutManager } =
      await createManagersWithSelectedSlot();
    const login = createLoginManagerMock();
    login.userId.value = "user-1";
    login.profile.value = { name: "", config: {} };

    const selector = createSelectorState(
      dataManager,
      tabsManager,
      tabsLayoutManager,
      login
    );

    await selector.setOpen(true, slot);
    await selector.pickTranslation("NIV");

    expect(selector.selectedTranslationId.value).toBe("NIV");
    expect(readingState.translationId.value).toBe("NIV");
    expect(login.updateProfile).toHaveBeenCalledWith({
      config: { translationId: "NIV" },
    });
    expect(login.profile.value).toEqual({
      name: "",
      config: { translationId: "NIV" },
    });
  });

  it("selectTranslation() does not persist to the profile (only an explicit selector pick via pickTranslation() does)", async () => {
    setWebResponses(createExampleManagerResponseMap());
    const { dataManager, slot, tabsManager, tabsLayoutManager } =
      await createManagersWithSelectedSlot();
    const login = createLoginManagerMock();
    login.userId.value = "user-1";
    login.profile.value = { name: "", config: {} };

    const selector = createSelectorState(
      dataManager,
      tabsManager,
      tabsLayoutManager,
      login
    );

    await selector.setOpen(true, slot);
    await selector.selectTranslation("NIV");

    expect(selector.selectedTranslationId.value).toBe("NIV");
    expect(login.updateProfile).not.toHaveBeenCalled();
    expect(login.profile.value).toEqual({ name: "", config: {} });
  });

  it("selectChapter() applies selector translation and chapter to reading state", async () => {
    setWebResponses(createExampleManagerResponseMap());
    const { dataManager, readingState, slot, tabsManager, tabsLayoutManager } =
      await createManagersWithSelectedSlot();

    const selector = createSelectorState(
      dataManager,
      tabsManager,
      tabsLayoutManager
    );

    await selector.setOpen(true, slot);
    await selector.selectTranslation("NIV");

    await selector.selectChapter("MAT", 1);

    expect(readingState.translationId.value).toBe("NIV");
    expect(readingState.bookId.value).toBe("MAT");
    expect(readingState.chapterNumber.value).toBe(1);
  });

  describe("setOpen({onChapterPick})", () => {
    const openForPick = async () => {
      setWebResponses(createExampleManagerResponseMap());
      const managers = await createManagersWithSelectedSlot();
      const selector = createSelectorState(
        managers.dataManager,
        managers.tabsManager,
        managers.tabsLayoutManager
      );
      const onChapterPick = vi.fn();
      await selector.setOpen(true, managers.slot, { onChapterPick });
      return { ...managers, selector, onChapterPick };
    };

    it("reports the pick and closes, leaving the reader where it was", async () => {
      const { selector, readingState, tabsManager, onChapterPick } =
        await openForPick();
      const tabCount = tabsManager.tabs.value.length;
      const position = () => [
        readingState.translationId.value,
        readingState.bookId.value,
        readingState.chapterNumber.value,
      ];
      const before = position();

      await selector.selectChapter("EXO", 2);

      expect(onChapterPick).toHaveBeenCalledExactlyOnceWith("EXO", 2);
      expect(selector.isOpen.value).toBe(false);
      expect(before.slice(1)).not.toEqual(["EXO", 2]);
      expect(position()).toEqual(before);
      expect(tabsManager.tabs.value).toHaveLength(tabCount);
    });

    it("opens no tab for a pick made from a pane without one", async () => {
      const { selector, tabsManager, tabsLayoutManager, onChapterPick } =
        await openForPick();
      await selector.setOpen(false);
      const emptySlot = { ...tabsLayoutManager.slots.value[0]!, tab: null };
      const tabCount = tabsManager.tabs.value.length;

      await selector.setOpen(true, emptySlot, { onChapterPick });
      await selector.selectChapter("EXO", 2);

      expect(onChapterPick).toHaveBeenCalledExactlyOnceWith("EXO", 2);
      expect(tabsManager.tabs.value).toHaveLength(tabCount);
    });

    it("is picking only while open as a picker", async () => {
      const { selector, slot } = await openForPick();
      expect(selector.picking.value).toBe(true);

      await selector.setOpen(false);
      expect(selector.picking.value).toBe(false);

      await selector.setOpen(true, slot);
      expect(selector.picking.value).toBe(false);
    });

    it("drops the pick when the selector closes without one", async () => {
      const { selector, slot, onChapterPick } = await openForPick();

      await selector.setOpen(false);
      await selector.setOpen(true, slot);
      await selector.selectChapter("EXO", 2);

      expect(onChapterPick).not.toHaveBeenCalled();
    });
  });

  it("setOpen({forNewTab}) flips forceNewTab and selectChapter creates a new tab bound to the slot", async () => {
    setWebResponses(createExampleManagerResponseMap());
    const { dataManager, slot, tabsManager, tabsLayoutManager } =
      await createManagersWithSelectedSlot();

    const selector = createSelectorState(
      dataManager,
      tabsManager,
      tabsLayoutManager
    );

    const initialTabCount = tabsManager.tabs.value.length;
    const originalTabId = slot.tab!.id;

    await selector.setOpen(true, slot, { forNewTab: true });
    expect(selector.forceNewTab.value).toBe(true);

    await selector.selectChapter("EXO", 2);

    // A brand new tab is created — the slot's existing tab is not reused.
    expect(tabsManager.tabs.value).toHaveLength(initialTabCount + 1);
    const newTab = tabsManager.tabs.value[initialTabCount]!;
    expect(newTab.id).not.toBe(originalTabId);

    // The new tab is bound to the originally targeted slot.
    const updatedSlot = tabsLayoutManager.slots.value.find(
      (s) => s.id === slot.id
    );
    expect(updatedSlot?.tab?.id).toBe(newTab.id);

    // forceNewTab is cleared, selector closes.
    expect(selector.isOpen.value).toBe(false);
    expect(selector.forceNewTab.value).toBe(false);
  });

  it("selectChapter() opens a new tab when the last tab was closed while the selector was open", async () => {
    setWebResponses(createExampleManagerResponseMap());
    const { dataManager, slot, tabsManager, tabsLayoutManager } =
      await createManagersWithSelectedSlot();
    const selector = createSelectorState(
      dataManager,
      tabsManager,
      tabsLayoutManager
    );
    await selector.setOpen(true, slot);

    tabsManager.removeTab(slot.tab!.id);
    expect(tabsManager.tabs.value).toEqual([]);
    await selector.selectChapter("EXO", 2);

    expect(tabsManager.tabs.value).toHaveLength(1);
    const newTab = tabsManager.tabs.value[0]!;
    expect(newTab.readingState.bookId.value).toBe("EXO");
    expect(newTab.readingState.chapterNumber.value).toBe(2);
    expect(tabsLayoutManager.slots.value[0]?.tab?.id).toBe(newTab.id);
  });

  it("setTargetSlot() switches the slot that the next chapter selection binds to", async () => {
    setWebResponses(createExampleManagerResponseMap());
    const { dataManager, slot, tabsManager, tabsLayoutManager } =
      await createManagersWithSelectedSlot();

    tabsLayoutManager.setLayout("split-2v");
    const otherSlot =
      tabsLayoutManager.slots.value.find((s) => s.id !== slot.id) ?? null;
    expect(otherSlot).not.toBeNull();

    const selector = createSelectorState(
      dataManager,
      tabsManager,
      tabsLayoutManager
    );

    await selector.setOpen(true, slot, { forNewTab: true });
    expect(selector.slot.value?.id).toBe(slot.id);

    selector.setTargetSlot(otherSlot!.id);
    expect(selector.slot.value?.id).toBe(otherSlot!.id);

    await selector.selectChapter("GEN", 1);

    const updatedOtherSlot = tabsLayoutManager.slots.value.find(
      (s) => s.id === otherSlot!.id
    );
    const newTabId = tabsManager.tabs.value.at(-1)!.id;
    expect(updatedOtherSlot?.tab?.id).toBe(newTabId);
  });

  it("offers to switch the UI language when the user picks a translation in another language", async () => {
    const aab = makeTranslationWithLanguage({
      id: "AAB",
      shortName: "AAB",
      language: "eng",
      languageEnglishName: "English",
    });
    const rvr = makeTranslationWithLanguage({
      id: "RVR",
      shortName: "RVR",
      language: "spa",
      languageEnglishName: "Spanish",
    });

    setWebResponses({
      [makeExampleUrl("/api/available_translations.json")]: createResponse({
        translations: [aab, rvr],
      }),
      [makeExampleUrl("/api/AAB/books.json")]: createResponse({
        ...nivBooks,
        translation: aab,
      }),
      [makeExampleUrl("/api/RVR/books.json")]: createResponse({
        ...nivBooks,
        translation: rvr,
      }),
      [makeExampleUrl("/api/AAB/GEN/1.json")]: createResponse(
        makeChapter({ ...bsbBooks, translation: aab }, "GEN", 1)
      ),
    });

    const dataManager = createDataManager();
    const navigation = createNavigationManager();
    const i18n = createI18nManager(navigation, ["en"]);
    await i18n.changeLanguage("en");
    const tabsManager = createTabs(
      navigation,
      dataManager,
      createHighlightsManagerMock() as any,
      {} as any,
      i18n,
      createLoginManagerMock() as any
    );
    const tabsLayoutManager = createTabsLayout(tabsManager, signal(true));
    const slot = tabsLayoutManager.slots.value[0]!;

    const selector = createSelectorState(
      dataManager,
      tabsManager,
      tabsLayoutManager,
      createLoginManagerMock(),
      i18n
    );
    await selector.setOpen(true, slot);

    await selector.pickTranslation("RVR");

    expect(i18n.uiLanguageSwitchPrompt.value?.targetLanguage).toBe("es");
  });

  it("does not offer to switch the UI language for a programmatic translation change", async () => {
    const aab = makeTranslationWithLanguage({
      id: "AAB",
      shortName: "AAB",
      language: "eng",
      languageEnglishName: "English",
    });
    const rvr = makeTranslationWithLanguage({
      id: "RVR",
      shortName: "RVR",
      language: "spa",
      languageEnglishName: "Spanish",
    });

    setWebResponses({
      [makeExampleUrl("/api/available_translations.json")]: createResponse({
        translations: [aab, rvr],
      }),
      [makeExampleUrl("/api/AAB/books.json")]: createResponse({
        ...nivBooks,
        translation: aab,
      }),
      [makeExampleUrl("/api/RVR/books.json")]: createResponse({
        ...nivBooks,
        translation: rvr,
      }),
      [makeExampleUrl("/api/AAB/GEN/1.json")]: createResponse(
        makeChapter({ ...bsbBooks, translation: aab }, "GEN", 1)
      ),
    });

    const dataManager = createDataManager();
    const navigation = createNavigationManager();
    const i18n = createI18nManager(navigation, ["en"]);
    await i18n.changeLanguage("en");
    const tabsManager = createTabs(
      navigation,
      dataManager,
      createHighlightsManagerMock() as any,
      {} as any,
      i18n,
      createLoginManagerMock() as any
    );
    const tabsLayoutManager = createTabsLayout(tabsManager, signal(true));
    const slot = tabsLayoutManager.slots.value[0]!;

    const selector = createSelectorState(
      dataManager,
      tabsManager,
      tabsLayoutManager,
      createLoginManagerMock(),
      i18n
    );
    await selector.setOpen(true, slot);

    await selector.selectTranslation("RVR");

    expect(i18n.uiLanguageSwitchPrompt.value).toBeNull();
  });

  it("groups api translations by language code instead of language english name", async () => {
    const aab = makeTranslationWithLanguage({
      id: "AAB",
      shortName: "AAB",
      language: "eng",
      languageEnglishName: "English",
    });
    const mid = makeTranslationWithLanguage({
      id: "MID",
      shortName: "MID",
      language: "enm",
      languageEnglishName: "English",
    });
    const rvr = makeTranslationWithLanguage({
      id: "RVR",
      shortName: "RVR",
      language: "spa",
      languageEnglishName: "Spanish",
    });

    setWebResponses({
      [makeExampleUrl("/api/available_translations.json")]: createResponse({
        translations: [aab, mid, rvr],
      }),
      [makeExampleUrl("/api/AAB/books.json")]: createResponse({
        ...nivBooks,
        translation: aab,
      }),
      [makeExampleUrl("/api/MID/books.json")]: createResponse({
        ...nivBooks,
        translation: mid,
      }),
      [makeExampleUrl("/api/RVR/books.json")]: createResponse({
        ...nivBooks,
        translation: rvr,
      }),
      [makeExampleUrl("/api/AAB/GEN/1.json")]: createResponse(
        makeChapter(
          {
            ...bsbBooks,
            translation: aab,
          },
          "GEN",
          1
        )
      ),
    });

    const dataManager = createDataManager();
    const navigation = createNavigationManager();
    const tabsManager = createTabs(
      navigation,
      dataManager,
      createHighlightsManagerMock() as any,
      {} as any,
      createI18nManager(navigation, ["en"]),
      createLoginManagerMock() as any
    );
    const tabsLayoutManager = createTabsLayout(tabsManager, signal(true));

    const initialSlot = tabsLayoutManager.slots.value[0]!;
    tabsLayoutManager.slots.value = tabsLayoutManager.slots.value.map((slot) =>
      slot.id === initialSlot.id ? { ...slot, tab: null } : slot
    );
    const tablessSlot = tabsLayoutManager.slots.value[0]!;

    const selector = createSelectorState(
      dataManager,
      tabsManager,
      tabsLayoutManager
    );
    await selector.setOpen(true, tablessSlot);

    expect(
      selector.apiTranslations.value.map((group) => group.language)
    ).toEqual(["eng", "enm", "spa"]);
    expect(
      selector.apiTranslations.value.some(
        (group) => group.language === "english"
      )
    ).toBe(false);

    expect(
      selector.filteredApiTranslations.value.map((group) => group.language)
    ).toEqual(["eng", "enm", "spa"]);

    expect(selector.filteredApiTranslations.value[0]?.languageEnglishName).toBe(
      "English"
    );
    expect(
      selector.filteredApiTranslations.value[0]?.translations
    ).toHaveLength(1);
  });

  it("filters code-grouped translations when searching by language english name", async () => {
    const aab = makeTranslationWithLanguage({
      id: "AAB",
      shortName: "AAB",
      language: "eng",
      languageEnglishName: "English",
    });
    const mid = makeTranslationWithLanguage({
      id: "MID",
      shortName: "MID",
      language: "enm",
      languageEnglishName: "English",
    });
    const rvr = makeTranslationWithLanguage({
      id: "RVR",
      shortName: "RVR",
      language: "spa",
      languageEnglishName: "Spanish",
    });

    setWebResponses({
      [makeExampleUrl("/api/available_translations.json")]: createResponse({
        translations: [aab, mid, rvr],
      }),
      [makeExampleUrl("/api/AAB/books.json")]: createResponse({
        ...nivBooks,
        translation: aab,
      }),
      [makeExampleUrl("/api/MID/books.json")]: createResponse({
        ...nivBooks,
        translation: mid,
      }),
      [makeExampleUrl("/api/RVR/books.json")]: createResponse({
        ...nivBooks,
        translation: rvr,
      }),
      [makeExampleUrl("/api/AAB/GEN/1.json")]: createResponse(
        makeChapter(
          {
            ...bsbBooks,
            translation: aab,
          },
          "GEN",
          1
        )
      ),
    });

    const dataManager = createDataManager();
    const navigation = createNavigationManager();
    const tabsManager = createTabs(
      navigation,
      dataManager,
      createHighlightsManagerMock() as any,
      {} as any,
      createI18nManager(navigation, ["en"]),
      createLoginManagerMock() as any
    );
    const tabsLayoutManager = createTabsLayout(tabsManager, signal(true));

    const initialSlot = tabsLayoutManager.slots.value[0]!;
    tabsLayoutManager.slots.value = tabsLayoutManager.slots.value.map((slot) =>
      slot.id === initialSlot.id ? { ...slot, tab: null } : slot
    );
    const tablessSlot = tabsLayoutManager.slots.value[0]!;

    const selector = createSelectorState(
      dataManager,
      tabsManager,
      tabsLayoutManager
    );
    await selector.setOpen(true, tablessSlot);

    selector.languageQuery.value = "english";

    expect(
      selector.filteredApiTranslations.value.map((group) => group.language)
    ).toEqual(["eng", "enm"]);
  });

  describe("default translation ID (BSB) fallback behavior", () => {
    let nestedLogSpy: Mock;

    beforeEach(() => {
      nestedLogSpy = vi
        .spyOn(console, "log")
        .mockImplementation(() => undefined);
    });

    afterEach(() => {
      nestedLogSpy.mockRestore();
    });

    function createManagersWithTablessSlot() {
      const dataManager = createDataManager();
      const navigation = createNavigationManager();
      const login = createLoginManagerMock();
      const tabsManager = createTabs(
        navigation,
        dataManager,
        createHighlightsManagerMock() as any,
        {} as any,
        createI18nManager(navigation, ["en"]),
        login as any
      );
      const tabsLayoutManager = createTabsLayout(tabsManager, signal(true));

      const initialSlot = tabsLayoutManager.slots.value[0]!;
      tabsLayoutManager.slots.value = tabsLayoutManager.slots.value.map(
        (slot) => (slot.id === initialSlot.id ? { ...slot, tab: null } : slot)
      );
      const tablessSlot = tabsLayoutManager.slots.value[0]!;

      return {
        dataManager,
        login,
        tabsManager,
        tabsLayoutManager,
        tablessSlot,
      };
    }

    it("setOpen() selects the reader's saved translation when no slot has a tab", async () => {
      setWebResponses(createExampleManagerResponseMap());
      const {
        dataManager,
        login,
        tabsManager,
        tabsLayoutManager,
        tablessSlot,
      } = createManagersWithTablessSlot();
      login.profile.value = { name: "", config: { translationId: "NIV" } };

      const selector = createSelectorState(
        dataManager,
        tabsManager,
        tabsLayoutManager
      );
      await selector.setOpen(true, tablessSlot);

      expect(selector.isOpen.value).toBe(true);
      expect(selector.selectedTranslationId.value).toBe("NIV");
    });

    it("setOpen() selects DEFAULT_TRANSLATION_ID (AAB) when no slot has a tab but AAB is in available translations", async () => {
      setWebResponses(createExampleManagerResponseMap());
      const { dataManager, tabsManager, tabsLayoutManager, tablessSlot } =
        createManagersWithTablessSlot();

      const selector = createSelectorState(
        dataManager,
        tabsManager,
        tabsLayoutManager
      );
      await selector.setOpen(true, tablessSlot);

      expect(selector.isOpen.value).toBe(true);
      expect(selector.selectedTranslationId.value).toBe("AAB");
    });

    it("setOpen() uses first available translation when DEFAULT_TRANSLATION_ID (AAB) is not in available translations", async () => {
      setWebResponses({
        [makeExampleUrl("/api/available_translations.json")]: createResponse({
          translations: [translations.translations[1]!],
        }),
        [makeExampleUrl("/api/NIV/books.json")]: createResponse(nivBooks),
      });
      const { dataManager, tabsManager, tabsLayoutManager, tablessSlot } =
        createManagersWithTablessSlot();

      for (const slot of tabsLayoutManager.slots.value) {
        if (slot.tab?.readingState.translationId) {
          expect(slot.tab.readingState.translationId.value).not.toBe("NIV");
        }
      }

      const selector = createSelectorState(
        dataManager,
        tabsManager,
        tabsLayoutManager
      );
      await selector.setOpen(true, tablessSlot);

      expect(selector.isOpen.value).toBe(true);
      expect(selector.selectedTranslationId.value).toBe("NIV");
    });

    it("setOpen() falls back to the default translation's books when the catalog fails to load", async () => {
      const responses = createExampleManagerResponseMap();
      const catalogUrl = makeExampleUrl("/api/available_translations.json");
      webGetMock.mockImplementation((url: string) =>
        url === catalogUrl
          ? Promise.reject(new Error("Network error"))
          : Promise.resolve(responses[url])
      );
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const { tabsManager, tabsLayoutManager, tablessSlot } =
          createManagersWithTablessSlot();
        // Knows no translations at all, so nothing but the default
        // translation's ID is left to go on once the catalog fails.
        const dataManager = createDataManager();

        const selector = createSelectorState(
          dataManager,
          tabsManager,
          tabsLayoutManager
        );
        await selector.setOpen(true, tablessSlot);

        expect(selector.isOpen.value).toBe(true);
        expect(selector.error.value).toBeNull();
        expect(selector.selectedTranslationId.value).toBe(
          tabsManager.defaultTranslation.id
        );
        expect(selector.booksStatus.value).toBe("ready");
        expect(selector.catalogStatus.value).toBe("failed");
      } finally {
        errorSpy.mockRestore();
      }
    });

    it("setOpen() reports loading while it waits for the catalog to choose a translation", async () => {
      const responses = createExampleManagerResponseMap();
      const catalogUrl = makeExampleUrl("/api/available_translations.json");
      setWebResponses(responses);
      const { tabsManager, tabsLayoutManager, tablessSlot } =
        createManagersWithTablessSlot();
      let resolveCatalog!: () => void;
      webGetMock.mockImplementation((url: string) =>
        url === catalogUrl
          ? new Promise((resolve) => {
              resolveCatalog = () => resolve(responses[url]);
            })
          : Promise.resolve(responses[url])
      );
      const selector = createSelectorState(
        createDataManager(),
        tabsManager,
        tabsLayoutManager
      );

      const opening = selector.setOpen(true, tablessSlot);
      await waitFor(() => resolveCatalog !== undefined);
      expect(selector.booksStatus.value).toBe("loading");

      resolveCatalog();
      await opening;
      expect(selector.booksStatus.value).toBe("ready");
    });

    it("setOpen() sets an error when no translations are available", async () => {
      setWebResponses({
        [makeExampleUrl("/api/available_translations.json")]: createResponse({
          translations: [],
        }),
      });
      const { dataManager, tabsManager, tabsLayoutManager, tablessSlot } =
        createManagersWithTablessSlot();

      for (const slot of tabsLayoutManager.slots.value) {
        if (slot.tab?.readingState.translationId) {
          expect(slot.tab.readingState.translationId.value).not.toBe("NIV");
        }
      }

      const selector = createSelectorState(
        dataManager,
        tabsManager,
        tabsLayoutManager
      );

      await selector.setOpen(true, tablessSlot);

      expect(selector.error.value).toBe("No available translations found.");
      expect(selector.isOpen.value).toBe(true);
    });
  });
});
