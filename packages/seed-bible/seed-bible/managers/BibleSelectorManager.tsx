import type {
  Translation,
  TranslationBook,
  TranslationBooks,
} from "../managers/FreeUseBibleAPI";
import { safeLocalStorage } from "../app/localStorage";
import type {
  BibleDataManager,
  CatalogStatus,
} from "../managers/BibleDataManager";
import { type BibleReadingState } from "../managers/BibleReadingManager";
import type { TabSlot, TabsLayoutManager } from "../managers/TabsLayoutManager";
import {
  PROFILE_TRANSLATION_ID,
  type TabsManager,
} from "../managers/TabsManager";
import type { LoginManager } from "../managers/LoginManager";
import { saveProfileConfigValue } from "../managers/ProfileConfigSync";
import {
  DEFAULT_POPULAR_LANGUAGES,
  filterTranslationGroups,
  groupTranslationsByLanguage,
  type TranslationLanguageGroup,
  type TranslationViewMode,
} from "../managers/translationGrouping";
import type {
  BookOrientation,
  SettingsManager,
} from "../managers/SettingsManager";
import { createSidebar } from "../managers/SidebarManager";
import type { ModalManager } from "../managers/ModalManager";
import {
  closeApocryphaInfo,
  openApocryphaInfo,
} from "../components/BibleSelector/ApocryphaInfo";
import type { NavigationManager } from "../managers/NavigationManager";
import type { I18nManager } from "../i18n/I18nManager";
import { type SavesManager } from "../managers/SavesManager";
import {
  batch,
  computed,
  effect,
  signal,
  Signal,
  type ReadonlySignal,
} from "@preact/signals";

type SidebarManager = ReturnType<typeof createSidebar>;

/** Optional options used when opening the selector. */
export interface BibleSelectorOptions {
  /** Slot context to bind selector actions to. */
  slot?: TabSlot;
}

/** Options passed to `setOpen` to control selector behavior on open. */
export interface BibleSelectorSetOpenOptions {
  /**
   * When true, the next chapter selection always creates a new tab and binds
   * it to the target slot, even if the slot already has a tab.
   * Cleared automatically when the selector closes.
   */
  forNewTab?: boolean;
  /**
   * Makes the selector a picker: the chapter the user chooses is handed to
   * this instead of opened, and the reader, its tabs and its translation are
   * left as they were. Dropped if the selector closes without a pick.
   */
  onChapterPick?: (bookId: string, chapterNumber: number) => void;
  /**
   * The translation to show, when it isn't the reader's: what's being picked
   * for reads in a translation of its own (the Compare page).
   */
  translationId?: string;
  /**
   * Gets the translation the user switches to, in place of the reader. The
   * selector then closes, as it does when the reader's translation changes.
   * Dropped if the selector closes without a switch.
   */
  onTranslationPick?: (translationId: string) => void;
  /**
   * The book to open on, when it isn't the one the reader is in: what's being
   * picked for is somewhere else in the Bible.
   */
  bookId?: string;
}

export interface GhostBook {
  ghost?: boolean;
}

export type BibleSelectorBookItem = TranslationBook | GhostBook;

export type BooksStatus = "ready" | "loading" | "failed";

export interface TranslationLoad {
  translationId: string;
  status: "loading" | "failed";
}

export type BibleSelectorPsalmsGroups =
  | "1-psalms"
  | "2-psalms"
  | "3-psalms"
  | "4-psalms"
  | "5-psalms";

/**
 * Reactive state + actions for the Bible selector overlay.
 *
 * The selector is slot-aware: chapter selections are applied to the bound
 * slot (or a new tab may be created if the slot has no tab content yet).
 */
/** How long adding a custom translation waits for its address to answer. */
const CUSTOM_TRANSLATION_TIMEOUT_MS = 15_000;

export type CustomTranslationStatus = "idle" | "loading" | "none" | "failed";

export interface BibleSelectorState {
  /** Whether the selector overlay is currently open. */
  isOpen: Signal<boolean>;
  /** Slot currently targeted by selector actions. */
  slot: Signal<TabSlot | null>;
  /** Reading state for the active slot (null when slot has no tab). */
  readingState: ReadonlySignal<BibleReadingState | null>;
  /** Active slot translation ID snapshot. */
  currentTranslationId: ReadonlySignal<string | null>;
  /** Active slot book ID snapshot. */
  currentBookId: ReadonlySignal<string | null>;
  /** Active slot chapter number snapshot. */
  currentChapterNumber: ReadonlySignal<number | null>;

  /** Current book-arrangement orientation (used for section labelling). */
  orientation: ReadonlySignal<BookOrientation>;

  /** Available translations loaded by the data manager. */
  availableTranslations: ReadonlySignal<Translation[]>;

  /** True while selector is loading translation/book data. */
  loading: ReadonlySignal<boolean>;
  /** Last selector error message, if any. */
  error: Signal<string | null>;

  /** What the book grid can show: its books, a loading state, or a failure. */
  booksStatus: ReadonlySignal<BooksStatus>;
  /** Reloads the slot's translation after the book grid failed to load. */
  retryBooks: () => Promise<void>;

  /**
   * Where the full translation catalog's download stands. Until it is
   * `"loaded"`, the translation list holds only the translations the app has
   * already met.
   */
  catalogStatus: ReadonlySignal<CatalogStatus>;
  /** Downloads the translation catalog again after it failed. */
  retryCatalog: () => void;

  /**
   * The translation a change (such as a pick from the list) is loading or
   * failed to load. Null when none is pending or failed. The load the
   * selector runs on open isn't tracked here; `booksStatus` covers that.
   */
  translationLoad: ReadonlySignal<TranslationLoad | null>;

  /** Translation currently selected in the selector UI. */
  selectedTranslationId: Signal<string | null>;
  /** Translation metadata for `selectedTranslationId`. */
  selectedTranslation: Signal<Translation | null>;
  /** Expanded book ID in selector accordions/lists. */
  expandedBookId: Signal<string | null>;
  /** Loaded book metadata for selected translation. */
  selectedTranslationBooks: Signal<TranslationBooks | null>;

  groupedBooks: ReadonlySignal<{
    oldTestament: TranslationBook[];
    newTestament: TranslationBook[];
    apocrypha: TranslationBook[];
  }>;

  search: Signal<string>;

  /**
   * True while the selector is in "create a new tab" mode — chapter
   * selections create a brand new tab and bind it to the target slot
   * instead of reusing the slot's existing tab.
   */
  forceNewTab: Signal<boolean>;

  /** All slots available as targets for the selector. */
  availableSlots: ReadonlySignal<TabSlot[]>;

  /**
   * Opens/closes selector.
   * When opening, optionally rebinds selector to a slot and synchronizes data.
   */
  setOpen: (
    open: boolean,
    slot?: TabSlot,
    options?: BibleSelectorSetOpenOptions
  ) => Promise<void>;

  /** Switches the target slot while the selector is open. */
  setTargetSlot: (slotId: string) => void;

  /** Sets the current selector search query. */
  setSearch: (value: string) => void;

  /** Toggles expanded state for a given book ID. */
  setExpandedBook: (bookId: string) => void;

  /** Loads books for a selected translation in selector UI. */
  selectTranslation: (translationId: string) => Promise<void>;

  /**
   * Explicit user pick from the translation list in the selector UI. Behaves
   * like `selectTranslation`, but also persists the choice to the user's
   * profile so it's restored the next time they open the app. Programmatic
   * translation changes (selector sync on open, language-driven translation
   * switch, custom translation URL addition) should keep using
   * `selectTranslation` instead, since those aren't a deliberate pick from
   * the list.
   */
  pickTranslation: (translationId: string) => Promise<void>;

  /**
   * Applies chapter selection to the bound slot/tab and closes selector.
   * Creates a new tab if needed when the bound slot has no tab content,
   * or when `forceNewTab` is true.
   */
  selectChapter: (bookId: string, chapterNumber: number) => void;

  selectedTestament: Signal<number>;
  apocryphaAvailable: Signal<boolean>;
  selectingTranslation: Signal<boolean>;
  /**
   * True while the selector is open as a picker (`onChapterPick`), so a
   * chapter chosen in it is handed back rather than opened.
   */
  picking: ReadonlySignal<boolean>;
  /**
   * Whether the selector offers a translation switch: always, except for a
   * picker that has nowhere to hand a new translation (`onTranslationPick`).
   */
  canSwitchTranslation: ReadonlySignal<boolean>;
  downloadedOnly: Signal<boolean>;
  openDownloadedTranslations: (slot?: TabSlot) => Promise<void>;
  lastBookClicked: Signal<number>;
  bookData: Signal<TranslationBook | null>;
  chT: Signal<number>;
  localSelectedTestament: Signal<number>;
  highLightedButtonsID: Signal<Record<number, boolean>>;
  currentPsalms: Signal<BibleSelectorPsalmsGroups[]>;
  selectedTestamentData: Signal<TranslationBook[] | null>;
  handleChapterClick: (props: { book: TranslationBook }) => void;
  calcChapterPos: (index: number, separator: number) => number;
  isBook: (book: BibleSelectorBookItem) => book is TranslationBook;
  ghostArray: (
    booksArray: TranslationBook[],
    allowedRows: number
  ) => BibleSelectorBookItem[];
  handleEnter: () => void;
  languageQuery: Signal<string>;
  showCustomTranslation: Signal<boolean>;
  allowedTranslationLimit: Signal<number>;
  apiTranslations: ReadonlySignal<TranslationLanguageGroup[]>;
  showAllLanguages: Signal<TranslationViewMode>;
  listViewMode: ReadonlySignal<TranslationViewMode>;
  /**
   * Applies the visitor's stored translation-list view mode. Seeds to the
   * default to match SSR; call once from a post-mount effect (via
   * `AppState.hydrateFromStorage`).
   */
  hydrateStoredViewMode: () => void;
  showTranslationSettings: Signal<boolean>;
  showTranslationInfo: Signal<{
    translation: Translation;
    position: { x: number; y: number };
  } | null>;
  /**
   * The translation whose offline download the user is being asked to confirm
   * removing, or null when no confirmation is pending.
   */
  pendingOfflineDelete: Signal<Translation | null>;
  inputValue: Signal<string>;
  /**
   * Where adding a custom translation stands: `loading` while the address is
   * being read, `none` when it answered with no translations, `failed` when it
   * could not be read at all.
   */
  customTranslationStatus: Signal<CustomTranslationStatus>;
  filteredApiTranslations: ReadonlySignal<TranslationLanguageGroup[]>;

  /**
   * How many language groups match the current search and view mode before the
   * `allowedTranslationLimit` page size is applied. What "show more" is judged
   * against — the unfiltered catalog total would keep the control on screen
   * long after paging can reveal anything.
   */
  matchingTranslationGroupCount: ReadonlySignal<number>;
  /** Rejects when the address can't be loaded. */
  handleTranslationAddition: () => Promise<void>;
  openTabs: () => void;
  saves: SavesManager;
  /** Opens "About the Apocrypha"; it closes when the selector does. */
  openApocryphaInfo: () => void;
}

function groupBooks(translationBooks: TranslationBooks | null, search: string) {
  if (!translationBooks) {
    return {
      oldTestament: [] as TranslationBook[],
      newTestament: [] as TranslationBook[],
      apocrypha: [] as TranslationBook[],
    };
  }

  const actualSearch = search.replace(/\d+$/, "");
  const loweredSearch = actualSearch.trim().toLowerCase();
  const filteredBooks = loweredSearch
    ? translationBooks.books.filter(
        (book) =>
          book.name.toLowerCase().includes(loweredSearch) ||
          book.commonName.toLowerCase().includes(loweredSearch)
      )
    : translationBooks.books;

  return {
    oldTestament: filteredBooks.filter((book) => book.order <= 39),
    newTestament: filteredBooks.filter(
      (book) => book.order > 39 && book.order <= 66
    ),
    apocrypha: filteredBooks.filter((book) => book.order > 66),
  };
}

/**
 * Creates the Bible selector manager.
 *
 * Behavior summary:
 * - Maintains selector open/close state and slot binding.
 * - Synchronizes selector translation/book context from active slot reading state.
 * - Mirrors open/close state to the `?selector=open` URL param via the
 *   NavigationManager, giving back-button / shareable-URL support.
 * - Computes responsive Old/New Testament rows based on viewport width.
 * - Routes chapter selection into the bound slot/tab reading state.
 */
export function createBibleSelectorState(
  dataManager: BibleDataManager,
  tabsManager: TabsManager,
  tabsLayoutManager: TabsLayoutManager,
  settings: SettingsManager,
  sidebar: SidebarManager,
  saves: SavesManager,
  navigation: NavigationManager,
  login: LoginManager,
  i18n: I18nManager,
  modals: ModalManager
): BibleSelectorState {
  const isOpen = signal(false);
  const slot = signal<TabSlot | null>(null);
  const forceNewTab = signal(false);
  const chapterPick = signal<
    BibleSelectorSetOpenOptions["onChapterPick"] | null
  >(null);
  const picking = computed(() => chapterPick.value !== null);
  const translationPick = signal<
    BibleSelectorSetOpenOptions["onTranslationPick"] | null
  >(null);
  const canSwitchTranslation = computed(
    () => chapterPick.value === null || translationPick.value !== null
  );
  let openOnBookId: string | null = null;
  let openOnTranslationId: string | null = null;
  const availableSlots = computed(() => tabsLayoutManager.slots.value);
  const availableTranslations = computed(
    () => dataManager.availableTranslations.value
  );
  const readingState = computed(() => slot.value?.tab?.readingState ?? null);
  const currentTranslationId = computed(
    () => readingState.value?.translationId.value ?? null
  );
  const currentBookId = computed<string | null>(
    () => readingState.value?.bookId.value ?? null
  );
  const currentChapterNumber = computed<number | null>(
    () => readingState.value?.chapterNumber.value ?? null
  );

  const orientation = computed<BookOrientation>(
    () => settings?.settings.value.bookOrientation ?? "traditional"
  );

  // Loads can overlap (an open's sync and a pick from the list), so `loading`
  // counts them rather than letting whichever finishes first clear it.
  const pendingLoads = signal(0);
  const loading = computed(() => pendingLoads.value > 0);
  const error = signal<string | null>(null);
  const translationLoad = signal<TranslationLoad | null>(null);

  const search = signal("");
  const selectedTranslationId = signal<string | null>(null);
  const selectedTranslationBooks = signal<TranslationBooks | null>(null);
  const selectedTranslation = computed(
    () => selectedTranslationBooks.value?.translation ?? null
  );
  const expandedBookId = signal<string | null>(null);

  const booksStatus = computed<BooksStatus>(() => {
    if (loading.value) return "loading";
    return selectedTranslationBooks.value ? "ready" : "failed";
  });

  const catalogStatus = computed(() => dataManager.catalogStatus.value);

  const loadCatalog = async () => {
    try {
      await dataManager.getTranslations();
    } catch (err) {
      console.error("Failed to load the translation catalog:", err);
      throw err;
    }
  };

  const retryCatalog = () => {
    loadCatalog().catch(() => undefined);
  };

  // Each new sync or pick supersedes the ones before it, so a slow load that
  // lands late can't swap in a translation the user has since moved past.
  let latestSync = 0;
  let latestTranslationLoad = 0;

  const syncStateFromSlot = async () => {
    const sync = ++latestSync;
    pendingLoads.value++;
    error.value = null;

    try {
      const slotTranslationId =
        openOnTranslationId ??
        readingState.value?.translationId.value ??
        // Find the first slot with a translation ID in its reading state
        tabsLayoutManager.slots.value.find(
          (s) => s.tab?.readingState.translationId.value
        )?.tab?.readingState.translationId.value ??
        null;

      // A slot's translation needs no catalog — the reader has usually already
      // cached its books — so only the default/first-available fallback waits
      // on it. Otherwise the catalog loads in the background for the
      // translation list, and a failed or slow download can't leave the books
      // grid empty.
      let catalogFailed = false;
      if (!dataManager.catalogLoaded.value) {
        if (slotTranslationId) {
          retryCatalog();
        } else {
          catalogFailed = await loadCatalog().then(
            () => false,
            () => true
          );
        }
      }

      if (sync !== latestSync) {
        return;
      }

      // With no tab open, the reader's saved or default translation.
      const preferredTranslationId = slotTranslationId
        ? null
        : tabsManager.preferredTranslationId();
      const nextTranslationId =
        slotTranslationId ??
        // Fall back to the preferred translation or first available translation
        dataManager.availableTranslations.value.find(
          (t) => t.id === preferredTranslationId
        )?.id ??
        dataManager.availableTranslations.value[0]?.id ??
        // Without the catalog the preferred translation's ID is still known,
        // so try it rather than give up.
        (catalogFailed ? preferredTranslationId : null);

      if (!nextTranslationId) {
        throw new Error("No available translations found.");
      }

      await loadTranslation(nextTranslationId, { fromSync: true });

      if (sync === latestSync && (openOnBookId ?? currentBookId.value)) {
        expandedBookId.value = openOnBookId ?? currentBookId.value;
      }
    } catch (err) {
      if (sync === latestSync) {
        error.value =
          err instanceof Error
            ? err.message
            : "Failed to load selector translation data.";
      }
      if (typeof process === "object" && process.env.NODE_ENV === "test") {
        console.error("Error syncing Bible selector state from slot:", err);
      }
    } finally {
      pendingLoads.value--;
    }
  };

  const retryBooks = async () => {
    await syncStateFromSlot();
  };

  const setOpen = async (
    open: boolean,
    nextSlot?: TabSlot,
    options?: BibleSelectorSetOpenOptions
  ) => {
    if (open) {
      if (nextSlot) {
        slot.value = nextSlot;
      }

      const effectiveSlot = nextSlot ?? slot.value;
      if (!effectiveSlot) {
        console.warn("No slot available to open Bible selector with.");
        return;
      }

      slot.value = effectiveSlot;
      forceNewTab.value = options?.forNewTab === true;
      chapterPick.value = options?.onChapterPick ?? null;
      translationPick.value = options?.onTranslationPick ?? null;
      openOnBookId = options?.bookId ?? null;
      openOnTranslationId = options?.translationId ?? null;

      // Opened before the sync so a load that has to reach the network shows
      // the panel's loading state instead of a tap that seems to do nothing.
      isOpen.value = true;
      await syncStateFromSlot();
      return;
    }

    forceNewTab.value = false;
    // The translation list and its filters menu each hold a keyboard layer
    // while mounted. The picker stays mounted when hidden, so leaving them
    // open would keep the layers alive and trap Tab and the arrow keys.
    selectingTranslation.value = false;
    showTranslationSettings.value = false;
    isOpen.value = false;
  };

  const setTargetSlot = (slotId: string) => {
    const nextSlot =
      tabsLayoutManager.slots.value.find((s) => s.id === slotId) ?? null;
    if (!nextSlot) {
      return;
    }
    slot.value = nextSlot;
  };

  const openTabs = () => {
    if (sidebar.isMobileOpen.value) {
      console.log("No open tabs");
      return;
    }
    console.log("Open tabs");
    // Both of these are mirrored to the URL by the NavigationManager bindings
    // (`?selector=open` here, `?sidebar=open` in SidebarManager), so closing
    // the selector and opening the drawer is just two query-param updates — no
    // direct history manipulation, and no back-navigation racing the push.
    void setOpen(false);
    // Reached from the book selector, so the tabs header should show a Back
    // arrow that returns here (not a plain Close).
    sidebar.tabsOpenedFromToolbar.value = false;
    sidebar.openSidebar();
  };

  // Mirror the selector's open state to the `?selector=open` query param so the
  // browser back/forward buttons (and shared/bookmarked URLs) drive it, the
  // same way SidebarManager binds `sidebar`. The setter routes through
  // `setOpen` rather than writing `isOpen` directly so opening still binds the
  // slot and loads translation data via `syncStateFromSlot()`.
  navigation.syncSignalsToUrl({
    selector: {
      get value() {
        return isOpen.value ? "open" : null;
      },
      set value(newValue) {
        const shouldOpen = newValue === "open";
        if (shouldOpen !== isOpen.value) {
          void setOpen(shouldOpen);
        }
      },
    },
  });

  effect(() => {
    if (isOpen.value) {
      expandedBookId.value = openOnBookId ?? currentBookId.value;
    } else {
      chapterPick.value = null;
      translationPick.value = null;
      openOnBookId = null;
      openOnTranslationId = null;
      closeApocryphaInfo(modals);
    }
  });

  const groupedBooks = computed(() =>
    groupBooks(selectedTranslationBooks.value, search.value)
  );

  const setSearch = (value: string) => {
    search.value = value;
  };

  const setExpandedBook = (nextBookId: string) => {
    expandedBookId.value =
      expandedBookId.value === nextBookId ? null : nextBookId;
  };

  const handleChapterSelect = async (
    selectedBookId: string,
    chapter: number
  ) => {
    // Taken before the first await: some callers close the selector right
    // after calling this, which drops the pick.
    const pick = chapterPick.peek();
    chapterPick.value = null;
    if (pick) {
      void setOpen(false);
      pick(selectedBookId, chapter);
      return;
    }
    if (!slot.value) {
      return;
    }

    // const selectedTranslationId =
    //   translationId.value ?? activeReadingState.value.translationId.value;
    if (!selectedTranslationId.value) {
      return;
    }

    // Ensure selected-tab synchronization targets this slot, not a stale selection.
    tabsLayoutManager.selectSlot(slot.value.id);

    // The slot was captured when the selector opened, and its tab may have been
    // closed since; a closed tab would take the pick without showing it.
    const slotTab = slot.value.tab;
    const isSlotTabOpen = tabsManager.tabs.value.some(
      (tab) => tab.id === slotTab?.id
    );
    if (slotTab && isSlotTabOpen && !forceNewTab.value) {
      await slotTab.readingState.selectTranslationAndChapter(
        selectedTranslationId.value,
        selectedBookId,
        chapter
      );
      setOpen(false);
      return;
    }

    const newTab = tabsManager.addTab(undefined, {
      initialTranslationId: selectedTranslationId.value,
      initialBookId: selectedBookId,
      initialChapterNumber: chapter,
    });
    tabsLayoutManager.openTabInSlot(slot.value.id, newTab.id);
    setOpen(false);
  };

  /**
   * Loads a translation's books into the selector.
   *
   * `fromSync` is the selector catching up to its slot on open: it only loads
   * the books. Every other caller is changing the translation, so it also
   * resets the list UI and, while the selector is open, moves the slot's tab to
   * the new translation.
   */
  const loadTranslation = async (
    nextTranslationId: string,
    options: { fromSync: boolean }
  ) => {
    const request = ++latestTranslationLoad;
    if (!options.fromSync) {
      // A pick outranks an open's sync that is still waiting on the catalog.
      latestSync++;
    }

    if (nextTranslationId === selectedTranslationId.value) {
      if (!options.fromSync) {
        translationLoad.value = null;
      }
      return;
    }

    pendingLoads.value++;
    error.value = null;
    if (!options.fromSync) {
      translationLoad.value = {
        translationId: nextTranslationId,
        status: "loading",
      };
    }

    try {
      const books = await dataManager.getTranslationBooks(nextTranslationId);
      if (request !== latestTranslationLoad) {
        return;
      }
      const firstBook = books.books[0] ?? null;
      const previousTranslation = selectedTranslation.value;

      selectedTranslationBooks.value = books;

      if (expandedBookId.value) {
        const hasCurrentBook = books.books.some(
          (book) => book.id === expandedBookId.value
        );
        if (!hasCurrentBook) {
          expandedBookId.value = firstBook?.id ?? null;
        }
      } else if (firstBook) {
        expandedBookId.value = firstBook.id;
      }

      selectedTranslationId.value = nextTranslationId;
      if (options.fromSync) {
        return;
      }

      translationLoad.value = null;
      search.value = "";
      languageQuery.value = "";
      selectingTranslation.value = false;
      const handTranslationTo = translationPick.peek();
      if (handTranslationTo && isOpen.value) {
        void setOpen(false);
        handTranslationTo(nextTranslationId);
        return;
      }
      if (previousTranslation && isOpen.value && !chapterPick.peek()) {
        const currentBook = books.books.find(
          (b) => b.id === currentBookId.value
        );
        if (currentBook) {
          await handleChapterSelect(
            currentBook.id,
            currentChapterNumber.value ?? 1
          );
        } else {
          await handleChapterSelect(firstBook?.id ?? "GEN", 1);
        }
      }
    } catch (err) {
      if (request !== latestTranslationLoad) {
        return;
      }
      error.value =
        err instanceof Error
          ? err.message
          : "Failed to load translation books.";
      if (!options.fromSync) {
        translationLoad.value = {
          translationId: nextTranslationId,
          status: "failed",
        };
      }
    } finally {
      pendingLoads.value--;
    }
  };

  const selectTranslation = async (nextTranslationId: string) => {
    await loadTranslation(nextTranslationId, { fromSync: false });
  };

  // The only entry point that should persist to the profile: a deliberate
  // click on a translation in the selector's list (BibleSelector.tsx). Other
  // callers of `selectTranslation` (selector-open sync, language-driven
  // translation switch, custom translation URL addition) are programmatic,
  // not a user pick, and stay unpersisted.
  const pickTranslation = async (nextTranslationId: string) => {
    // Read before the switch, which hands it off and clears it. A translation
    // handed to a picker (the Compare page's) is for what that shows, not the
    // reader's: it isn't saved as theirs, nor a reason to offer a language.
    const handedOff = translationPick.peek() !== null;
    await selectTranslation(nextTranslationId);
    if (handedOff) {
      return;
    }
    void saveProfileConfigValue(
      login,
      PROFILE_TRANSLATION_ID,
      nextTranslationId
    );

    // Only this deliberate-pick path offers to move the UI to the
    // translation's language. Programmatic changes (selector sync on open, a
    // deep link, the language-driven translation switch) aren't the user
    // saying "I want to read in this language", so they shouldn't ask.
    const picked = availableTranslations.value.find(
      (translation) => translation.id === nextTranslationId
    );
    i18n.maybePromptUiLanguageSwitch(picked?.language);
  };

  const languageQuery = signal<string>("");

  const selectedTestament = signal<number>(2);

  const apocryphaAvailable = signal<boolean>(false);

  const defaultTranslations = signal<string[]>([...DEFAULT_POPULAR_LANGUAGES]);

  const apiTranslations = computed<Array<TranslationLanguageGroup>>(() =>
    groupTranslationsByLanguage(availableTranslations.value)
  );

  const allowedTranslationLimit = signal<number>(50);

  const showCustomTranslation = signal<boolean>(false);

  const selectingTranslation = signal<boolean>(false);

  const downloadedOnly = signal<boolean>(false);

  effect(() => {
    if (!selectingTranslation.value || !isOpen.value) {
      downloadedOnly.value = false;
    }
  });

  const openDownloadedTranslations = async (nextSlot?: TabSlot) => {
    // `setOpen` opens synchronously, before its load, so the list can be shown
    // straight away rather than after the books arrive.
    const opening = setOpen(true, nextSlot);
    if (!isOpen.value) {
      return;
    }
    batch(() => {
      selectingTranslation.value = true;
      downloadedOnly.value = true;
    });
    await opening;
  };

  // ─── SideBarBooks State ───────────────────────────────────────────────────────
  // NOTE: These signals are logically local to the single SideBarBooks instance
  // that exists at any given time.  If multiple instances were ever mounted
  // simultaneously they would share state — that matches the original behaviour
  // since the state lived in the single SearchBar render tree.

  const lastBookClicked = signal<number>(-1);

  const bookData = signal<TranslationBook | null>(null);

  const chT = signal<number>(0);

  const localSelectedTestament = signal<number>(2);

  // ─── SideBarChapters State ────────────────────────────────────────────────────
  // NOTE: Same single-instance assumption as SideBarBooks above.

  const highLightedButtonsID = signal<Record<number, boolean>>({});

  const currentPsalms = signal<BibleSelectorPsalmsGroups[]>([
    "1-psalms",
    "2-psalms",
    "3-psalms",
    "4-psalms",
    "5-psalms",
  ]);

  // ─── TranslationModal State ───────────────────────────────────────────────────

  // Seeded to the default rather than read from `localStorage` here, matching
  // SSR (which has none) so the first hydrate pass can't disagree.
  // `hydrateStoredViewMode` applies the stored choice after the first commit —
  // see `AppState.hydrateFromStorage`.
  const showAllLanguages = signal<TranslationViewMode>("complete");

  const hydrateStoredViewMode = () => {
    const stored = safeLocalStorage.getItem(
      "showAllLanguages"
    ) as TranslationViewMode | null;
    if (stored) {
      showAllLanguages.value = stored;
    }
  };

  const showTranslationSettings = signal<boolean>(false);

  const showTranslationInfo = signal<{
    translation: Translation;
    position: { x: number; y: number };
  } | null>(null);

  const pendingOfflineDelete = signal<Translation | null>(null);

  const inputValue = signal<string>("");
  const customTranslationStatus = signal<CustomTranslationStatus>("idle");

  const selectedTestamentData = computed<TranslationBook[]>(() => {
    const grouped = groupedBooks.value;
    if (selectedTestament.value === 0) return grouped.oldTestament;
    if (selectedTestament.value === 1) return grouped.newTestament;
    if (selectedTestament.value === 2)
      return [...grouped.oldTestament, ...grouped.newTestament];
    return grouped.apocrypha;
  });

  // Keep apocryphaAvailable in sync with the computed book data.
  effect(() => {
    const { apocrypha } = groupedBooks.value;
    apocryphaAvailable.value = apocrypha.length > 0;
  });

  /**
   * Adds a custom translation by ID or URL.
   * Reads & writes multiple signals.
   * Formerly an inline async function in SearchBar (not useCallback).
   */
  const handleTranslationAddition = async (): Promise<void> => {
    if (customTranslationStatus.value === "loading") return;
    let inputUrl = inputValue.value.trim();
    if (inputUrl.includes("api/available_translations.json")) {
      inputUrl = inputUrl.replace("api/available_translations.json", "");
    }
    customTranslationStatus.value = "loading";
    // A server that accepts the connection and never answers would keep this
    // loading, and Import locked, until the page is reloaded. Giving up after a
    // while shows the same "couldn't load" message as any other failure. The
    // request itself isn't cancelled, so a late answer still adds its
    // translations to the list; it just no longer selects one. `refresh` makes
    // every try a new request instead of handing back the stuck one.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = Symbol("timed out");
    try {
      const result = await Promise.race([
        dataManager.getTranslations(inputUrl, { refresh: true }),
        new Promise<typeof timedOut>((resolve) => {
          timer = setTimeout(
            () => resolve(timedOut),
            CUSTOM_TRANSLATION_TIMEOUT_MS
          );
        }),
      ]);
      if (result === timedOut) {
        customTranslationStatus.value = "failed";
        return;
      }
      const firstTranslation = result[0];
      if (!firstTranslation) {
        customTranslationStatus.value = "none";
        return;
      }
      customTranslationStatus.value = "idle";
      inputValue.value = "";
      selectTranslation(firstTranslation.id);
    } catch {
      customTranslationStatus.value = "failed";
    } finally {
      clearTimeout(timer);
    }
  };

  /**
   * Navigates to the first match / a specific chapter.
   * Reads `query.value` and `selectedTestamentData.value`.
   * Formerly `useCallback(fn, [query])`.
   */
  const focusOnBook = (props: { chapterNo: number }): void => {
    const { chapterNo } = props;
    const testamentData = selectedTestamentData.value;
    if (testamentData && testamentData[0]) {
      handleChapterSelect(testamentData[0].id, chapterNo || 1);
    }
    isOpen.value = false;
    search.value = "";
  };

  /**
   * Handles Enter key press in the search input.
   * Reads `search.value` and `selectedTestamentData.value`.
   */
  const handleEnter = (): void => {
    const testamentData = selectedTestamentData.value;
    const chapterQueryMatch = search.value.match(/(\d+)$/)?.[0];

    if (!isNaN(Number(chapterQueryMatch)) && testamentData.length === 1) {
      const chapterNo = Number(chapterQueryMatch);
      focusOnBook({ chapterNo });
      return;
    } else if (testamentData[0]) {
      search.value = testamentData[0].name;
      console.log("Auto-filled search with book name:", testamentData[0].name);
      return;
    }
  };

  /**
   * Maps `expandedBookId` onto the SideBarBooks accordion signals
   * (`bookData` / `lastBookClicked` / `chT`) so the open book is actually
   * expanded in the grid. Returns false when the book isn't in the current
   * filtered testament list (e.g. search hid it).
   */
  const applyExpandedBookToSidebar = (bookId: string | null): boolean => {
    if (!bookId) {
      lastBookClicked.value = -1;
      bookData.value = null;
      chT.value = 0;
      return true;
    }

    const { oldTestament, newTestament, apocrypha } = groupedBooks.value;
    const lst = localSelectedTestament.value;

    const findIn = (
      books: TranslationBook[],
      testamentHint = 0
    ): { book: TranslationBook; index: number; cht: number } | null => {
      const index = books.findIndex((book) => book.id === bookId);
      const book = index >= 0 ? books[index] : undefined;
      if (!book) return null;
      return { book, index, cht: testamentHint };
    };

    let match: { book: TranslationBook; index: number; cht: number } | null =
      null;
    if (lst === 0) {
      match = findIn(oldTestament);
    } else if (lst === 1) {
      match = findIn(newTestament);
    } else if (lst === 3) {
      match = findIn(apocrypha);
    } else {
      // All Books view: OT/NT/AP grids render together, so each needs its own
      // hint (0/1/2) — that's how a book's chapter panel opens under the
      // right grid instead of colliding with a different testament's.
      // Single-testament views above never pass a chapterHint at render time,
      // so `cht` is inert there; the default 0 is just a placeholder.
      match =
        findIn(oldTestament, 0) ??
        findIn(newTestament, 1) ??
        findIn(apocrypha, 2);
    }

    if (!match) {
      lastBookClicked.value = -1;
      bookData.value = null;
      chT.value = 0;
      return false;
    }

    bookData.value = match.book;
    lastBookClicked.value = match.index;
    chT.value = match.cht;
    return true;
  };

  // Delegates the toggle to `setExpandedBook` — the `applyExpandedBookToSidebar`
  // effect above is the single place that derives `bookData` / `lastBookClicked`
  // / `chT` from `expandedBookId`, so writing those signals here too would just
  // be a second, immediately-overwritten source of truth.
  const handleChapterClick = (props: { book: TranslationBook }): void => {
    setExpandedBook(props.book.id);
  };

  const calcChapterPos = (index: number, separator: number): number =>
    Math.floor(index / separator) * separator + separator - 1;

  const isBook = (book: BibleSelectorBookItem): book is TranslationBook =>
    typeof book === "object" && !("ghost" in book);

  const ghostArray = (
    booksArray: TranslationBook[],
    allowedRows: number
  ): BibleSelectorBookItem[] => {
    if (allowedRows === 1) return booksArray;
    const booksLength = booksArray.length;
    const additionalElements =
      allowedRows -
      (booksLength % allowedRows === 0
        ? allowedRows
        : booksLength % allowedRows);
    const tempBooksArray: BibleSelectorBookItem[] = [...booksArray];
    for (let i = 0; i < additionalElements; i++) {
      tempBooksArray.push({ ghost: true });
    }
    return [...tempBooksArray];
  };

  effect(() => {
    const tr = selectedTranslation.value;
    const dtr = defaultTranslations.value;
    if (tr) {
      const langCode = tr.language?.toLowerCase();
      const langName =
        tr.languageEnglishName?.toLowerCase() || tr.englishName.toLowerCase();
      const nextDefaults = [...dtr];

      if (langCode && !nextDefaults.includes(langCode)) {
        nextDefaults.push(langCode);
      }

      if (!nextDefaults.includes(langName)) {
        nextDefaults.push(langName);
      }

      if (nextDefaults.length !== dtr.length) {
        defaultTranslations.value = nextDefaults;
      }
    }
  });

  // Keep the chapter accordion in sync with expandedBookId while open.
  // localSelectedTestament / groupedBooks are dependencies so a testament
  // filter or search that still includes the book re-applies the correct index.
  effect(() => {
    if (!isOpen.value) return;
    const bookId = expandedBookId.value;
    // Touch filtered lists so testament/search changes re-run this effect.
    void localSelectedTestament.value;
    void groupedBooks.value;
    applyExpandedBookToSidebar(bookId);
  });

  // When search narrows to a single book, expand it. Do not clear expansion
  // when multiple books are visible — that used to wipe the current book on open.
  effect(() => {
    if (!isOpen.value) return;
    const bd = selectedTestamentData.value;
    if (bd && bd.length === 1 && bd[0]) {
      expandedBookId.value = bd[0].id;
    }
  });

  // Mark the reading-position chapter while its book is expanded.
  effect(() => {
    if (!isOpen.value) return;
    const chapter = currentChapterNumber.value;
    const readingBookId = currentBookId.value;
    const expandedId = bookData.value?.id ?? null;
    if (
      chapter != null &&
      readingBookId != null &&
      expandedId === readingBookId
    ) {
      highLightedButtonsID.value = { [chapter]: true };
    } else {
      highLightedButtonsID.value = {};
    }
  });
  effect(() => {
    const st = selectedTestament.value;
    const bd = selectedTranslationBooks.value?.books;
    const q = search.value;
    if (!bd) return;
    const { oldTestament, newTestament } = groupedBooks.value;
    if (st === 2 || q.length > 0) {
      if (oldTestament.length > 0 && newTestament.length === 0) {
        localSelectedTestament.value = 0;
      } else if (newTestament.length > 0 && oldTestament.length === 0) {
        localSelectedTestament.value = 1;
      } else if (q.length > 0) {
        localSelectedTestament.value = 2;
      } else {
        localSelectedTestament.value = st;
      }
    } else {
      localSelectedTestament.value = st;
    }
  });

  const downloadedApiTranslations = computed(() => {
    const downloaded = dataManager.offline.downloaded.value;
    return apiTranslations.value
      .map((group) => ({
        ...group,
        translations: group.translations.filter((translation) =>
          downloaded.has(translation.id)
        ),
      }))
      .filter((group) => group.translations.length > 0);
  });

  const listViewMode = computed<TranslationViewMode>(() =>
    downloadedOnly.value ? "all" : showAllLanguages.value
  );

  const pagedApiTranslations = computed(() =>
    filterTranslationGroups({
      groups: downloadedOnly.value
        ? downloadedApiTranslations.value
        : apiTranslations.value,
      query: languageQuery.value,
      viewMode: listViewMode.value,
      limit: allowedTranslationLimit.value,
      selectedTranslation: selectedTranslation.value,
      popularLanguages: defaultTranslations.value,
    })
  );

  const filteredApiTranslations = computed<Array<TranslationLanguageGroup>>(
    () => pagedApiTranslations.value.groups
  );

  const matchingTranslationGroupCount = computed(
    () => pagedApiTranslations.value.totalMatching
  );

  // Skip the effect's first, unconditional run. `showAllLanguages` seeds to the
  // SSR-matching default, so writing it back straight away would overwrite the
  // visitor's stored choice with "complete" before `hydrateStoredViewMode` ever
  // got to read it.
  let isFirstViewModeWrite = true;
  effect(() => {
    const viewMode = showAllLanguages.value;
    if (isFirstViewModeWrite) {
      isFirstViewModeWrite = false;
      return;
    }
    safeLocalStorage.setItem("showAllLanguages", viewMode);
  });

  return {
    isOpen,
    slot,
    readingState,
    groupedBooks,
    availableTranslations,
    currentTranslationId,
    currentBookId,
    currentChapterNumber,
    orientation,
    loading,
    error,
    booksStatus,
    retryBooks,
    catalogStatus,
    retryCatalog,
    translationLoad,
    search,
    selectedTranslationId,
    selectedTranslation,
    selectedTranslationBooks,
    expandedBookId,
    forceNewTab,
    availableSlots,
    setOpen,
    setTargetSlot,
    setSearch,
    setExpandedBook,
    selectTranslation,
    pickTranslation,
    selectChapter: handleChapterSelect,
    selectedTestament,
    apocryphaAvailable,
    selectingTranslation,
    picking,
    canSwitchTranslation,
    downloadedOnly,
    openDownloadedTranslations,
    lastBookClicked,
    bookData,
    chT,
    localSelectedTestament,
    highLightedButtonsID,
    currentPsalms,
    selectedTestamentData,
    handleChapterClick,
    calcChapterPos,
    isBook,
    ghostArray,
    handleEnter,
    languageQuery,
    showCustomTranslation,
    allowedTranslationLimit,
    apiTranslations,
    showAllLanguages,
    listViewMode,
    hydrateStoredViewMode,
    showTranslationSettings,
    showTranslationInfo,
    pendingOfflineDelete,
    inputValue,
    customTranslationStatus,
    filteredApiTranslations,
    matchingTranslationGroupCount,
    handleTranslationAddition,
    openTabs,
    saves,
    openApocryphaInfo: () => openApocryphaInfo(modals),
  };
}
