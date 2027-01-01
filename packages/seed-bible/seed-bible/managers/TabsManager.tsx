import {
  computed,
  effect,
  signal,
  untracked,
  type ReadonlySignal,
  type Signal,
} from "@preact/signals";
import { debounce } from "es-toolkit";
import type { BibleDataManager, BookId } from "./BibleDataManager";
import {
  DEFAULT_UI_LANGUAGE,
  buildReadingPath,
  parseReadingPath,
  stripBasePath,
} from "./ReadingUrlPath";
import { isNonReadingPagePath } from "./StaticPagePath";
import { parsePlaylistPagePath } from "./SharedPagePath";
import type { BibleReadingSession } from "../managers/SessionsManager";
import { createChatsManager, type ChatSession } from "./ChatsManager";
import {
  DEFAULT_BOOK_ID,
  DEFAULT_CHAPTER_NUMBER,
  createBibleReadingState,
  getDefaultTranslationForLanguage,
  resolveChapterInBook,
  uiLocaleForDefaultTranslation,
  type BibleReadingState,
  type VerseDecoration,
  type InitialBibleReadingOptions,
  type ReadingNavigationOptions,
  type TranslationWithLanguage,
} from "../managers/BibleReadingManager";
import type { HighlightsManager } from "../managers/HighlightsManager";
import type { LoginManager } from "../managers/LoginManager";
import type { AnnotationsManager } from "../managers/AnnotationsManager";
import { getProfileConfigValue } from "../managers/ProfileConfigSync";
import type { SettingsManager } from "../managers/SettingsManager";

export function formatVerseSelection(verseNumbers: number[]): string | null {
  const sorted = Array.from(new Set(verseNumbers))
    .filter((n) => Number.isFinite(n) && n > 0)
    .sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  if (sorted.length === 1) return String(sorted[0]);
  const isConsecutive = sorted.every(
    (n, i) => i === 0 || n === sorted[i - 1]! + 1
  );
  if (isConsecutive) {
    return `${sorted[0]}-${sorted[sorted.length - 1]}`;
  }
  return sorted.join(",");
}

export function parseVerseSelection(verse: string): number[] {
  const parts = verse.split(",");
  const verseNumbers: number[] = [];
  for (const part of parts) {
    const rangeParts = part.split("-");
    if (rangeParts.length === 1) {
      const n = Number(rangeParts[0]);
      if (Number.isFinite(n) && n > 0) {
        verseNumbers.push(n);
      }
    } else if (rangeParts.length === 2) {
      const start = Number(rangeParts[0]);
      const end = Number(rangeParts[1]);
      if (
        Number.isFinite(start) &&
        Number.isFinite(end) &&
        start > 0 &&
        end >= start
      ) {
        for (let i = start; i <= end; i++) {
          verseNumbers.push(i);
        }
      }
    }
  }

  return verseNumbers;
}
import type { NavigationManager } from "./NavigationManager";
import type { I18nManager } from "../i18n";
import type { DiscoverManager } from "./DiscoverManager";
import type { BibleReadingExtensionManager } from "./BibleReadingExtensionManager";
import { difference } from "es-toolkit";
import {
  normalizeStoredTabsState,
  readAppLastActive,
  recordAbsenceSinceLastVisit,
  readQueryReadingParams,
  readStoredTabsState,
  reconcileStoredTabs,
  type PersistedTab,
  type QueryReadingParams,
} from "./TabsPersistence";
import type { BrandingConfig } from "../app/appConfig";

export interface ReaderTab {
  /** Unique tab identifier (for example: tab-1, tab-2). */
  id: string;
  /** Display title shown in the tabs UI. */
  title: string;
  /** Independent reading state instance owned by this tab. */
  readingState: BibleReadingState;
  /** Attached shared session, if this tab is backed by collaborative state. */
  sharedSession: BibleReadingSession | null;
  /** Attached shared chat for collaborative tabs. */
  sharedChat: ChatSession | null;
  /**
   * When true, this tab only exists to back a tab slot (e.g. a chapter opened
   * in a new panel) and is hidden from the tab strip. It is disposed
   * automatically once no slot references it. Slots are bound to tabs by id,
   * so such a slot still needs a real tab to own its independent reading
   * state.
   */
  slotOnly?: boolean;
  /** When the tab was opened (ms since epoch). */
  createdAt?: number;
  /**
   * When the tab was last selected or moved to another passage (ms since
   * epoch). Drives the inactive-tabs sweep.
   */
  lastUsedAt?: Signal<number>;
}

function getInitialFirstTabBookId(url: URL, basePath: string): string {
  const parsed = parseReadingPath(url.pathname, basePath);
  if (parsed) {
    // An unresolved book flows through as the raw segment (not a fallback
    // default) so the reading state can detect it wasn't found rather than
    // silently loading a default book.
    return parsed.bookId ?? parsed.rawBookSegment;
  }
  return url.searchParams.get("book") ?? DEFAULT_BOOK_ID;
}

// profile.config key the selected translation is persisted under, matching
// the PROFILE_THEME_ID convention in ThemeManager.tsx. Written by
// BibleSelectorManager.tsx when the user explicitly picks a translation from
// the selector; read here to restore it once the profile loads.
export const PROFILE_TRANSLATION_ID = "translationId";

/**
 * How long the reader must stop scrolling before the offset is written to the
 * current history entry. A scroll gesture fires continuously and browsers rate
 * limit `replaceState`, so this debounces down to one write per gesture.
 */
const SCROLL_STAMP_DEBOUNCE_MS = 200;

function getInitialTranslationId(
  url: URL,
  basePath: string,
  language: string,
  brandingDefaultTranslationId?: string
): string {
  const parsed = parseReadingPath(url.pathname, basePath);
  return (
    parsed?.translationId ??
    url.searchParams.get("translationId") ??
    url.searchParams.get("translation") ??
    brandingDefaultTranslationId ??
    getDefaultTranslationForLanguage(language).id
  );
}

function getInitialFirstTabChapter(url: URL, basePath: string): number {
  const parsed = parseReadingPath(url.pathname, basePath);
  if (parsed) {
    return parsed.chapter;
  }

  const value = Math.floor(Number(url.searchParams.get("chapter")));
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_CHAPTER_NUMBER;
}

/**
 * Resolves the UI language that a reading position URL implies: an explicit
 * path segment, the legacy `?lang=` query param, or (if neither is present)
 * null so the caller can decide whether to leave the current language
 * untouched.
 */
function getUrlReadingLanguage(url: URL, basePath: string): string | null {
  const parsed = parseReadingPath(url.pathname, basePath);
  if (parsed) {
    return parsed.language ?? DEFAULT_UI_LANGUAGE;
  }
  return url.searchParams.get("lang");
}

/**
 * Corrects the address bar when the current URL resolves to a real reading
 * position but doesn't spell it canonically — the client-side counterpart of
 * `legacyReadingUrlRedirect` in `entry-ssr.tsx`, for navigation that never
 * made a fresh server request and so never had a chance to be redirected.
 *
 * Same test as the server: rebuild the path from what the URL resolved to and
 * rewrite only if it differs. That covers a typo ("senesis"), an alias
 * ("gen"), other casings ("Genesis"), close typos that fuzzy-match a book
 * slug, and — since the canonical form always includes the language segment —
 * a 3-segment URL missing it entirely. A no-op for a URL that is already
 * canonical, a book that resolves to nothing (the reader shows its own
 * not-found state), or a legacy/non-reading-path URL.
 */
function selfHealNonCanonicalPath(navigation: NavigationManager): void {
  const url = navigation.currentUrl.peek();
  const parsed = parseReadingPath(url.pathname, navigation.basePath);
  if (!parsed || !parsed.bookId) {
    return;
  }

  const language =
    parsed.language !== null
      ? parsed.language.toLowerCase()
      : (uiLocaleForDefaultTranslation(parsed.translationId) ??
        DEFAULT_UI_LANGUAGE);

  const correctedPath = buildReadingPath({
    language,
    translationId: parsed.translationId,
    bookId: parsed.bookId,
    chapter: parsed.chapter,
  });
  if (stripBasePath(url.pathname, navigation.basePath) === correctedPath) {
    return;
  }
  navigation.updatePathAndQueryParams(correctedPath, {}, true);
}

function getInitialHighlightedVerses(url: URL): number[] {
  const value = url.searchParams.get("verse");
  return typeof value === "string"
    ? parseVerseSelection(value)
    : typeof value === "number"
      ? [value]
      : [];
}

/**
 * Reading parameters the visitor's own URL asked for, used to reconcile a
 * deep link against the restored tabs. A canonical reading path (e.g.
 * "/en/AAB/john/3") is the modern form; the legacy `?translation=&book=&chapter=`
 * query params are still honored for links made before the path scheme.
 */
export function readInitialReadingParams(
  url: URL,
  basePath: string
): QueryReadingParams {
  const parsed = parseReadingPath(url.pathname, basePath);
  if (!parsed) {
    return readQueryReadingParams(url);
  }
  return {
    translationId: parsed.translationId,
    // An unresolved book flows through as the raw segment, matching
    // `getInitialFirstTabBookId`, so the reading state can surface a
    // not-found instead of silently landing on a default book.
    bookId: parsed.bookId ?? parsed.rawBookSegment,
    chapter: parsed.chapter,
    specified: true,
    languageOnly: false,
  };
}

export interface InitialTabsOptions {
  translationId: string;
  bookId: string;
  chapter: number;
  highlightedVerses?: number[];
}

export function createInitialTabs(
  dataManager: BibleDataManager,
  highlightsManager: HighlightsManager,
  i18nManager: I18nManager,
  options: InitialTabsOptions,
  discoverManager?: DiscoverManager,
  readingExtensionManager?: BibleReadingExtensionManager,
  getAnnotationsManager?: () => AnnotationsManager | undefined,
  /** Passed through to `createBibleReadingState` — see its parameter of the same name. */
  settingsManager?: SettingsManager
): ReaderTab[] {
  const { translationId, bookId, chapter, highlightedVerses = [] } = options;

  const tab: ReaderTab = {
    id: "tab-1",
    title: "Tab 1",
    readingState: createBibleReadingState(
      dataManager,
      highlightsManager,
      i18nManager,
      {
        initialTranslationId: translationId,
        initialBookId: bookId,
        initialChapterNumber: chapter,
        scrollToVerse: highlightedVerses[0] ?? undefined,
      },
      discoverManager,
      readingExtensionManager,
      getAnnotationsManager,
      settingsManager
    ),
    sharedSession: null,
    sharedChat: null,
    createdAt: Date.now(),
    lastUsedAt: signal(Date.now()),
  };

  if (highlightedVerses.length > 0) {
    tab.readingState.decorateVerses(bookId, chapter, highlightedVerses, {
      className: "sb-verse-decoration-diminish",
      containerClassName: "sb-chapter-decoration-diminish",
      removeAfterMs: 5000,
    });
  }

  return [tab];
}

type NewTabSource = BibleReadingState | BibleReadingSession;

function isBibleReadingSession(
  value: NewTabSource | undefined
): value is BibleReadingSession {
  return !!value && "document" in value && "readingState" in value;
}

function createSharedChatOrNull(
  chatsManager: ReturnType<typeof createChatsManager>,
  session: BibleReadingSession | null
): ChatSession | null {
  if (!session || typeof session.document?.getArray !== "function") {
    return null;
  }

  try {
    return chatsManager.createSharedSession(session);
  } catch {
    return null;
  }
}

/**
 * API surface for creating, selecting, and removing reader tabs.
 *
 * Each tab owns a `BibleReadingState` instance. Tabs can also be backed by a
 * shared reading session, in which case `sharedSession` is set and disposed
 * automatically when the tab is removed.
 */
export interface TabsManager {
  defaultTranslation: TranslationWithLanguage;

  /**
   * The translation a reader would be on with nothing else to go by, for code
   * that needs one while no tab is open: the profile's saved translation, then
   * the active Customization's default, then the branding default, then the
   * default for the current UI language. A deep link's translation only ever
   * applies to the tab it opened, so it isn't considered.
   */
  preferredTranslationId: () => string;

  /** Ordered tab list used by the tabs UI. */
  tabs: Signal<ReaderTab[]>;

  /** ID of the currently selected tab. */
  selectedTabId: Signal<string>;

  /**
   * Adds a new tab and selects it.
   *
   * @param source Optional source used to initialize the tab:
   * - `BibleReadingState`: uses an existing reading state instance.
   * - `BibleReadingSession`: uses the session reading state and stores session metadata.
   * - `undefined`: creates a brand new reading state.
   * @param initialReadingOptions Initial translation/book/chapter for the new
   * reading state. Only used when `source` is undefined; ignored when the tab
   * adopts an existing state. Passing this avoids a race where the new tab's
   * `loadInitialData()` defaults to GEN 1 while the caller's follow-up
   * `selectTranslationAndChapter()` is still in flight.
   * @param tabOptions Extra tab metadata. `slotOnly` marks the tab as hidden
   * from the tab strip; it only backs a tab slot and is disposed when
   * unreferenced.
   * @returns The newly created tab.
   */
  addTab: (
    source?: NewTabSource,
    initialReadingOptions?: InitialBibleReadingOptions,
    tabOptions?: { slotOnly?: boolean }
  ) => ReaderTab;

  /**
   * Creates a reading state that belongs to no tab, for showing another
   * passage beside a tab's own (a playing playlist's compare step). It shows
   * the user's highlights and notes like any tab, but nothing about it is
   * saved or put in the URL. Whoever creates it disposes it.
   */
  createDetachedReadingState: (
    initialReadingOptions?: InitialBibleReadingOptions
  ) => BibleReadingState;

  /**
   * Shows `readingState` inside `tab`, beside the tab's own and any others
   * shown there (a compare step's passages after the first), so the user can
   * work in any of them. Selecting verses in one clears the others'
   * selections, so only one is ever selected. Returns a function that ends
   * this.
   */
  attachReadingState: (
    tab: ReaderTab,
    readingState: BibleReadingState
  ) => () => void;

  /**
   * The reading state in `tab` the user is working in: one shown beside the
   * tab's own when they last selected verses or opened a footnote or note
   * there, else the tab's own. What the verse toolbar, the note editor and
   * Discover act on; chapter navigation stays with the tab's own.
   */
  activeReadingState: (tab: ReaderTab) => BibleReadingState;

  /** Marks one of `tab`'s reading states as the one the user is working in. */
  focusReadingState: (tab: ReaderTab, readingState: BibleReadingState) => void;

  /**
   * Removes a tab by ID.
   *
   * If the tab is associated with a shared session, the session is disposed.
   * If the removed tab was selected, selection falls back to the first tab.
   */
  removeTab: (tabId: string) => void;

  /** Selects a tab by ID. */
  selectTab: (tabId: string) => void;

  /**
   * Writes the currently selected tab's reading position to the URL even
   * while sitting on a static page like "/en/about" — the escape hatch the
   * tab-focus effect itself uses internally, exposed for anything else that
   * needs to explicitly leave a static page (e.g. an About-page pane
   * closing). Replaces the current history entry unless `push`.
   */
  leaveStaticPage: (options?: { push?: boolean }) => void;

  /**
   * Applies the tabs saved in `localStorage` by a previous visit, reconciled
   * against the URL the page was opened with.
   *
   * Construction deliberately builds only the single URL-derived tab, which is
   * exactly what SSR renders (`readStoredTabsState` returns null server-side).
   * A returning visitor's saved tabs would otherwise mount extra `TabRow`s and
   * panes that aren't in the served HTML — the one hydration divergence Preact
   * actually reports, since it runs out of DOM nodes to match against. Call
   * this once from a post-mount effect (see `MainBody` in `app/main.tsx`, via
   * `app.hydrateFromStorage`) so the saved tabs arrive as a normal diffed
   * re-render instead. Idempotent.
   */
  hydrateStoredTabs: () => void;

  /**
   * Whether the profile's saved translation is being written to the URL at this
   * instant. Consumers that watch the URL for "the reader moved" must treat that
   * write as a restore rather than a navigation — it can change the book or
   * chapter (see `applySavedTranslation`) without the reader having gone
   * anywhere.
   *
   * Deliberately a getter rather than a signal: it is only meaningful read
   * synchronously from inside the URL-change effect it exists to inform, and
   * making it reactive would invite subscribers that then re-run on a value
   * guaranteed to be `false` again by the time they saw it.
   */
  isRestoringProfileTranslation: () => boolean;

  /**
   * Stops moving the selected tab to match the URL. Without this, a load that
   * finishes after the app is gone (an SSR render, most often) would look up
   * the URL's translation and load a chapter nobody will see.
   */
  dispose: () => void;
}

/**
 * Creates the tabs manager and wires configBot synchronization for reading tags.
 *
 * Behavior:
 * - Initializes with a single tab seeded from config tags.
 * - Keeps `configBot` reading tags (`translation`, `book`, `chapter`) in sync
 *   with the selected tab's reading state.
 * - Listens for external `configBot` tag changes and updates selected tab
 *   reading state accordingly.
 */
export function createTabs(
  navigation: NavigationManager,
  dataManager: BibleDataManager,
  highlightsManager: HighlightsManager,
  chatsManager: ReturnType<typeof createChatsManager>,
  i18nManager: I18nManager,
  login: LoginManager,
  discoverManager?: DiscoverManager,
  readingExtensionManager?: BibleReadingExtensionManager,
  /**
   * Lazily resolved — see `createBibleReadingState`'s parameter of the same
   * name. `AnnotationsManager` depends on this very `TabsManager`, so it
   * can't exist yet when the first tab below is created; the caller passes a
   * getter that resolves once its own `AnnotationsManager` does.
   */
  getAnnotationsManager?: () => AnnotationsManager | undefined,
  branding?: BrandingConfig,
  /** Passed through to `createBibleReadingState` — see its parameter of the same name. */
  settingsManager?: SettingsManager,
  /**
   * The active Customization's chosen default translation (`CustomizationsManager.
   * activeCustomization.value?.defaultTranslationId`), if any — the same override
   * `branding?.defaultTranslationId` provides for a whole deployment, but scoped to
   * whichever Customization is currently active and, unlike branding, only known
   * asynchronously (a `?customization=...` link resolves over the network, and an
   * editor draft can change at any time). Passed as a signal, not a plain value,
   * so the effect below can apply it the moment it becomes available rather than
   * only at tab-creation time, when it is essentially always still unset.
   */
  activeCustomizationDefaultTranslationId?: ReadonlySignal<string | undefined>
): TabsManager {
  const defaultTranslation = getDefaultTranslationForLanguage(
    i18nManager.defaultLanguage
  );
  // Read from the frozen arrival snapshot rather than the live URL: by the time
  // the profile loads, `commitSelectedTabToUrl` has already rewritten the
  // address bar into the canonical path form, which always includes a
  // translationId path segment (even for the app's own default), so re-parsing
  // the *current* URL later can no longer tell "the visitor's own link named a
  // translation" apart from "the app defaulted it." Used by the profile-restore
  // effect to avoid overriding an explicit deep link. A non-empty `?lang=`
  // counts too: it asks for that language's Bible (see `readQueryReadingParams`).
  const hadExplicitInitialUrlTranslation =
    parseReadingPath(navigation.initialUrl.pathname, navigation.basePath) !==
      null ||
    navigation.initialUrl.searchParams.has("translationId") ||
    navigation.initialUrl.searchParams.has("translation") ||
    !!navigation.initialUrl.searchParams.get("lang");
  selfHealNonCanonicalPath(navigation);

  // Every startup read below comes from `initialUrl` — the frozen snapshot of the
  // URL the page was opened with — rather than the live `currentUrl`. They are
  // the same href at this point, but only the snapshot is guaranteed to stay
  // that way: `currentUrl` is a signal that the reader's own position-to-URL echo
  // (and anything else constructed between the navigation manager and here) can
  // move. Reading one source for all of them also keeps this consistent with the
  // reconcile below, which needs the snapshot to tell "the user linked here" from
  // "the reader wrote its position into the URL".
  const highlightedVerses = getInitialHighlightedVerses(navigation.initialUrl);

  // Builds a reader tab from a persisted descriptor, seeding its reading state
  // so it loads the stored chapter directly (no Genesis 1 flash). The selected
  // tab also picks up any `?verse=` scroll/highlight, matching createInitialTabs.
  const buildRestoredTab = (
    descriptor: PersistedTab,
    index: number,
    selectedId: string
  ): ReaderTab => {
    const isSelected = descriptor.id === selectedId;
    const readingState = createBibleReadingState(
      dataManager,
      highlightsManager,
      i18nManager,
      {
        initialTranslationId: descriptor.translationId,
        initialBookId: descriptor.bookId,
        initialChapterNumber: descriptor.chapterNumber,
        scrollToVerse:
          isSelected && highlightedVerses.length > 0
            ? highlightedVerses[0]
            : undefined,
      },
      discoverManager,
      readingExtensionManager,
      getAnnotationsManager,
      settingsManager
    );

    if (isSelected && highlightedVerses.length > 0 && descriptor.bookId) {
      readingState.decorateVerses(
        descriptor.bookId,
        descriptor.chapterNumber,
        highlightedVerses,
        {
          className: "sb-verse-decoration-diminish",
          containerClassName: "sb-chapter-decoration-diminish",
          removeAfterMs: 5000,
        }
      );
    }

    return {
      id: descriptor.id,
      title: `Tab ${index + 1}`,
      readingState,
      sharedSession: null,
      sharedChat: null,
      slotOnly: descriptor.slotOnly ?? false,
      ...restoredActivity(descriptor),
    };
  };

  // Tabs saved before tabs were timestamped start their clocks now.
  const restoredActivity = (descriptor: PersistedTab) => {
    const now = Date.now();
    return {
      createdAt: descriptor.createdAt ?? now,
      lastUsedAt: signal(descriptor.lastUsedAt ?? now),
    };
  };

  // Always seed the single URL-derived tab, even when `localStorage` holds a
  // whole session's worth of tabs. This is precisely what SSR produces
  // (`readStoredTabsState` returns null with no `window`), and the client's
  // first render has to match it for `hydrate()` to succeed — extra sibling
  // elements are the one divergence Preact reports rather than silently
  // patching. `hydrateStoredTabs` below applies the saved tabs immediately
  // after the first commit.
  const initialTranslationId = getInitialTranslationId(
    navigation.initialUrl,
    navigation.basePath,
    i18nManager.defaultLanguage,
    branding?.defaultTranslationId
  );
  const initialBookId = getInitialFirstTabBookId(
    navigation.initialUrl,
    navigation.basePath
  );
  const initialChapter = getInitialFirstTabChapter(
    navigation.initialUrl,
    navigation.basePath
  );

  const initialTabs = createInitialTabs(
    dataManager,
    highlightsManager,
    i18nManager,
    {
      translationId: initialTranslationId,
      bookId: initialBookId,
      chapter: initialChapter,
      highlightedVerses,
    },
    discoverManager,
    readingExtensionManager,
    getAnnotationsManager,
    settingsManager
  );

  const tabs = signal<ReaderTab[]>(initialTabs);
  const selectedTabId = signal<string>(initialTabs[0]?.id ?? "");
  const selectedTab = computed(
    () => tabs.value.find((tab) => tab.id === selectedTabId.value) ?? null
  );

  let storedTabsHydrated = false;

  // True while `hydrateStoredTabs` is swapping the saved tabs in. That swap
  // changes the selected tab, which is indistinguishable to the tab-focus
  // effect below from the user picking a different tab — and would therefore
  // knock a returning visitor off a static page like "/en/about" (see the
  // guard in `commitSelectedTabToUrl`) purely because they had tabs saved.
  //
  // Cleared in a microtask rather than a `finally`: the effect flushes either
  // during the writes below (unbatched) or when the surrounding `batch()` in
  // `AppState.hydrateFromStorage` ends, which is after this function returns.
  let restoringStoredTabs = false;

  const hydrateStoredTabs = () => {
    if (storedTabsHydrated) {
      return;
    }
    storedTabsHydrated = true;

    const storedState = normalizeStoredTabsState(readStoredTabsState());
    if (!storedState || storedState.tabs.length === 0) {
      return;
    }
    recordAbsenceSinceLastVisit(
      storedState.tabs,
      Date.now(),
      readAppLastActive()
    );

    // Reconciled against `initialUrl`, the frozen arrival snapshot, rather than
    // the live `currentUrl`: by the time this runs the reader has echoed its own
    // position into the address bar in canonical form, which would make "the
    // visitor linked here" indistinguishable from "the app wrote this itself".
    const query: QueryReadingParams = navigation.initialUrl.searchParams.has(
      "sessionId"
    )
      ? {
          translationId: null,
          bookId: null,
          chapter: null,
          specified: false,
          languageOnly: false,
        }
      : readInitialReadingParams(navigation.initialUrl, navigation.basePath);
    const { tabs: descriptors, selectedTabId: restoredSelectedTabId } =
      reconcileStoredTabs(storedState, query, defaultTranslation.id);

    const bootTab = tabs.value[0] ?? null;

    // `reconcileStoredTabs` retargets whichever stored tab it matched to the
    // URL's position, so the selected descriptor names the chapter the boot tab
    // has already loaded (and the server already rendered). Handing that
    // descriptor the boot tab's existing reading state instead of a fresh one is
    // what keeps the reader pane mounted — a new state object would remount
    // `BibleReader` and flash the scripture that just hydrated.
    const reusableDescriptor =
      (bootTab &&
        descriptors.find(
          (descriptor) =>
            descriptor.id === restoredSelectedTabId &&
            !descriptor.slotOnly &&
            descriptor.translationId ===
              bootTab.readingState.translationId.value &&
            descriptor.bookId === bootTab.readingState.bookId.value &&
            descriptor.chapterNumber ===
              bootTab.readingState.chapterNumber.value
        )) ??
      null;

    const nextTabs = descriptors.map((descriptor, index) =>
      bootTab && descriptor === reusableDescriptor
        ? {
            ...bootTab,
            id: descriptor.id,
            title: `Tab ${index + 1}`,
            slotOnly: descriptor.slotOnly ?? false,
            ...restoredActivity(descriptor),
          }
        : buildRestoredTab(descriptor, index, restoredSelectedTabId)
    );

    // No descriptor adopted the boot tab, so its reading state is now
    // unreachable — release it the way `removeTab` would.
    if (bootTab && !reusableDescriptor) {
      bootTab.readingState.dispose();
    }

    restoringStoredTabs = true;
    queueMicrotask(() => {
      restoringStoredTabs = false;
    });
    tabs.value = nextTabs;
    selectedTabId.value = restoredSelectedTabId;
  };

  let disposed = false;

  const syncSelectedTabFromUrl = async () => {
    const selectedTab =
      tabs.value.find((tab) => tab.id === selectedTabId.value) ?? null;

    if (!selectedTab) {
      return;
    }

    selfHealNonCanonicalPath(navigation);

    const requestedTranslation = getInitialTranslationId(
      navigation.currentUrl.value,
      navigation.basePath,
      i18nManager.defaultLanguage
    );
    const requestedBookId = getInitialFirstTabBookId(
      navigation.currentUrl.value,
      navigation.basePath
    );
    const requestedChapter = getInitialFirstTabChapter(
      navigation.currentUrl.value,
      navigation.basePath
    );
    const requestedLanguage = getUrlReadingLanguage(
      navigation.currentUrl.value,
      navigation.basePath
    );
    if (
      requestedLanguage &&
      requestedLanguage !== i18nManager.language.peek()
    ) {
      // Mirrors the old `syncSignalsToUrl` setter this replaces: route
      // through `changeLanguage` (not `requestLanguageChange`) so the
      // translations reload, but nothing is persisted and
      // `applyBibleTranslationForUiLanguage` is not invoked — the
      // translation is already explicit in the URL, so there's nothing to
      // infer from the language change alone.
      void i18nManager.changeLanguage(requestedLanguage);
    }
    // A page of its own (Today, About, a shared playlist or plan) or a
    // playlist's playing path names no chapter, so reading one here would send
    // the reader underneath to the default Genesis 1, where leaving the page
    // would then land. While playing, the playlist moves the reader to the
    // step itself; racing it with this aborts that load and strands the reader
    // on Genesis 1.
    const { pathname } = navigation.currentUrl.value;
    if (
      isNonReadingPagePath(pathname, navigation.basePath) ||
      parsePlaylistPagePath(pathname, navigation.basePath)
    ) {
      return;
    }
    const readingState = selectedTab.readingState;

    const currentCatalog = readingState.translationBooks.value;
    if (!currentCatalog) {
      return;
    }

    // The catalog on screen only answers for its own translation. Back to a
    // passage in another translation can name a book or chapter this one
    // lacks (an NT-only translation has no Genesis), so a different
    // translation is checked against its own catalog instead. A book it
    // lacks lands on its first book, as picking the translation does, and the
    // address is corrected to match; `selectTranslationAndChapter` would
    // otherwise throw and show an error.
    let nextBookId = requestedBookId;
    let nextChapter = requestedChapter;
    let correctsUrl = false;
    if (readingState.translationId.value !== requestedTranslation) {
      const hrefAtRequest = navigation.currentUrl.peek().href;
      const requestedBooks = await dataManager
        .getTranslationBooks(requestedTranslation)
        .then((result) => result.books)
        .catch(() => null);
      if (disposed || navigation.currentUrl.peek().href !== hrefAtRequest) {
        return;
      }
      const firstBook = requestedBooks?.[0];
      if (
        firstBook &&
        !requestedBooks.some((book) => book.id === requestedBookId)
      ) {
        nextBookId = firstBook.id;
        nextChapter = firstBook.firstChapterNumber ?? 1;
        correctsUrl = true;
      }
    } else {
      const selectedBook = currentCatalog.books.find(
        (book) => book.id === requestedBookId
      );
      if (!selectedBook) {
        return;
      }

      nextChapter = resolveChapterInBook(selectedBook, requestedChapter);
      if (
        readingState.bookId.value === requestedBookId &&
        readingState.chapterNumber.value === nextChapter
      ) {
        return;
      }
    }

    console.log("Syncing selected tab reading state to match URL parameters:", {
      requestedTranslation,
      requestedBookId,
      requestedChapter,
    });
    // This navigation originates from the URL, so pass `updateUrl: false` to
    // keep the reading state from pushing the URL we just read back onto the
    // history stack. Restore the scroll this history entry remembered, if any
    // — that's what makes Back land where the reader was, not at the heading.
    // A corrected position is the exception: it replaces the entry, so the
    // address names the chapter actually shown.
    await readingState.selectTranslationAndChapter(
      requestedTranslation,
      nextBookId,
      nextChapter,
      correctsUrl
        ? { updateUrl: true, replace: true }
        : {
            updateUrl: false,
            scrollPosition: navigation.getCurrentScrollPosition(),
          }
    );
  };

  let oldQueryParams: Record<string, string | null> = {};

  // The href of the last URL we wrote ourselves. Writing the URL re-runs the
  // URL->state reader effect below (asynchronously), but the state already
  // matches what we wrote, so the reader skips that href once and clears this.
  // External URL changes (back/forward, deep links) never match, so they still
  // drive the reader.
  let lastSelfWrittenHref: string | null = null;

  const writeUrl = (
    update: Record<string, string | null>,
    replace?: boolean,
    pathname?: string
  ) => {
    if (pathname !== undefined) {
      navigation.updatePathAndQueryParams(pathname, update, replace);
    } else {
      navigation.updateQueryParams(update, replace);
    }
    lastSelfWrittenHref = navigation.currentUrl.peek().href;
  };

  /**
   * Prescriptively writes the selected tab's reading position to the URL, as a
   * single history operation. Called deliberately from navigation events (push)
   * and on tab switch / mount (replace) — never reactively off the underlying
   * position signals, so one navigation produces exactly one history entry.
   */
  const commitSelectedTabToUrl = (
    options: ReadingNavigationOptions & { leaveStaticPage?: boolean } = {}
  ) => {
    // Read all signals untracked: `getUrlQueryParams` touches bookId/chapter/
    // translation/extension signals, and this runs inside a signals effect. If
    // those reads were tracked, the effect would re-run on every position
    // change and re-commit, defeating the prescriptive (one-write-per-nav)
    // design.
    untracked(() => {
      const tab = selectedTab.peek();
      // An extension that owns this tab's address (a playing playlist's
      // `/{lang}/playlist/{locator}/{title}/{step}`) always gets it written,
      // including over its own page's path: that path is the page the tab
      // is showing.
      const pathOverride = tab?.readingState.getUrlPathOverride() ?? null;

      // Never overwrite a static page's own URL (e.g. "/en/about") with the
      // reading position. This runs unconditionally on mount and on every
      // UI-language change (see the effects below); without this guard, the
      // very first hydration of a static page — and any later language
      // switch while on it — would immediately replace the address bar with
      // a reading URL, since a reading tab always exists underneath.
      //
      // A tab's own moves never replace such a page. Only two callers pass
      // `leaveStaticPage` to override this guard and return to the reader: a
      // genuine tab-focus change (see the tab-focus effect below) and the
      // public `leaveStaticPage()`.
      if (
        !pathOverride &&
        !options.leaveStaticPage &&
        isNonReadingPagePath(
          navigation.currentUrl.peek().pathname,
          navigation.basePath
        )
      ) {
        return;
      }

      if (
        !options.replace &&
        typeof options.departingScrollPosition === "number"
      ) {
        // Stamp the chapter we're leaving onto the current entry *before*
        // pushing the destination, so Back can restore this offset.
        navigation.stampCurrentState({
          scrollPosition: options.departingScrollPosition,
        });
      }

      const nextQueryParams: Record<string, string | null> =
        tab?.readingState.getUrlQueryParams(navigation.currentUrl.peek()) ?? {};

      // Keep a shared session's id in the URL so a refresh rejoins it (see
      // `setupInitialSession` in SeedBibleStateManager, which reads this
      // param back on startup) instead of silently dropping the user.
      if (tab?.sharedSession) {
        nextQueryParams.sessionId = tab.sharedSession.id;
      }

      const oldKeys = Object.keys(oldQueryParams);
      const newKeys = Object.keys(nextQueryParams);

      oldQueryParams = nextQueryParams;
      const queryUpdate: Record<string, string | null> = {
        ...nextQueryParams,
      };
      const removedKeys = difference(oldKeys, newKeys);
      for (const key of removedKeys) {
        queryUpdate[key] = null;
      }

      // Book/chapter/translation/language all move into the path (e.g.
      // "/es/spa_onbv/john/3") rather than staying as query params. Setting
      // them to null (rather than just omitting the keys) also strips any
      // stale values left over from a legacy query-param URL that hasn't
      // been redirected yet. Translation is read directly off the reading
      // state below (not `queryUpdate.translation`/`.translationId`)
      // because `getUrlQueryParams` deliberately omits it when it equals
      // the default — wrong for the path, where translation is always
      // present (see the URL scheme's four examples).
      const bookId = queryUpdate.book;
      const chapter = queryUpdate.chapter;
      queryUpdate.book = null;
      queryUpdate.chapter = null;
      queryUpdate.translation = null;
      queryUpdate.translationId = null;

      const rawTranslationId = tab?.readingState.translationId.value;
      const translationId = rawTranslationId
        ? dataManager.buildTranslationId(rawTranslationId)
        : null;

      if (pathOverride) {
        writeUrl(queryUpdate, options.replace, pathOverride);
      } else if (bookId && chapter && translationId) {
        const pathname = buildReadingPath({
          language: i18nManager.language.peek(),
          translationId,
          bookId: bookId as BookId,
          chapter: Number(chapter),
        });
        writeUrl(queryUpdate, options.replace, pathname);
      } else if (!tab && options.leaveStaticPage) {
        // With no tab there is no chapter to name, but the page still has to
        // leave the address, or it would count as open and never close.
        writeUrl(queryUpdate, options.replace, "/");
      } else {
        writeUrl(queryUpdate, options.replace);
      }
    });
  };

  // Subscribe to navigation events for whichever tab is currently selected.
  // Re-runs on tab switch (subscribing to `selectedTab` only, never the raw
  // position signals): tears down the previous tab's subscription, and commits
  // a `replace` so the URL reflects the newly-focused tab without adding a
  // history entry. Real navigations within the tab arrive via `onNavigate` and
  // push a single entry each, except while a page with its own address is
  // showing: a tab's own moves never replace it, so they write nothing.
  let hasFocusedTabBefore = false;
  effect(() => {
    const readingState = selectedTab.value?.readingState;
    if (!readingState) {
      return undefined;
    }

    // The first run is the initial mount — must not clobber a freshly loaded
    // static page's own URL (e.g. "/en/about"), per the guard in
    // `commitSelectedTabToUrl`. Every later run means the selected tab (or
    // its content) actually changed after that — the user picked a different
    // tab, or navigated via search — so it should leave a static page for the
    // position now being shown instead of leaving it stuck behind the URL.
    // Restoring the saved tabs is the exception: it is the tail end of mount,
    // not a navigation, so it must not count as a focus change either. So is
    // the playlist editor, which stays open over whichever tab is selected
    // (it moves that tab to the open step) and reads its screen from the
    // address, so writing the new tab's chapter there would close it.
    const leaveStaticPage =
      hasFocusedTabBefore &&
      !restoringStoredTabs &&
      !parsePlaylistPagePath(
        navigation.currentUrl.peek().pathname,
        navigation.basePath
      )?.edit;

    const dispose = readingState.onNavigate((options) =>
      commitSelectedTabToUrl(options)
    );
    commitSelectedTabToUrl({ replace: true, leaveStaticPage });
    hasFocusedTabBefore = true;
    return dispose;
  });

  // A UI-language change doesn't always fire `onNavigate` above (e.g. the
  // nearest-translation lookup can resolve to the translation already
  // selected), which would otherwise leave the URL's language segment
  // stale. Re-commit on every language change regardless; it's a no-op if
  // nothing in the path/query actually changed.
  effect(() => {
    void i18nManager.language.value;
    commitSelectedTabToUrl({ replace: true });
  });

  // Keep the current history entry's offset up to date while the reader
  // scrolls, so Forward lands where they were just as Back does. A push stamps
  // the entry it leaves (`departingScrollPosition`), but Back/Forward never
  // re-stamps the entry it leaves: without this, going back and then forward
  // again would return to the zero that entry was pushed with.
  const stampScrollPosition = debounce((offset: number) => {
    // A static page's entry is not showing this reading position, so it must
    // not collect the reader's offset.
    if (
      isNonReadingPagePath(
        navigation.currentUrl.peek().pathname,
        navigation.basePath
      )
    ) {
      return;
    }
    navigation.stampCurrentState({ scrollPosition: offset });
  }, SCROLL_STAMP_DEBOUNCE_MS);

  effect(() => {
    const tab = selectedTab.value;
    if (!tab) {
      // Closing the last tab leaves nothing selected. Drop any stamp still
      // waiting, or it lands the closed tab's offset on whatever entry is
      // current when it fires.
      stampScrollPosition.cancel();
      return;
    }

    stampScrollPosition(tab.readingState.scrollPosition.value);
  });

  // Resolves once `readingState` is no longer in the middle of an operation
  // (its own initial load, or any other in-flight navigation). Resolves
  // immediately if it's already idle.
  const waitForIdle = (readingState: BibleReadingState): Promise<void> =>
    new Promise((resolve) => {
      if (!readingState.loading.peek()) {
        resolve();
        return;
      }
      const dispose = effect(() => {
        if (!readingState.loading.value) {
          dispose();
          resolve();
        }
      });
    });

  // True only while `applySavedTranslation` below writes the restored position
  // to the URL. That write can move the book or chapter — a saved translation
  // that lacks the book you're on falls back to its first book, and an
  // out-of-range chapter is clamped — which looks exactly like a navigation to
  // the fullscreen-pane effect in `SeedBibleStateManager`, even though the
  // reader hasn't gone anywhere. Without this, a signed-in reader arriving on
  // Today with a partial saved translation watched it open and then immediately
  // close again. Read synchronously, never subscribed to, so a plain boolean
  // rather than a signal.
  let restoringProfileTranslation = false;

  // Restores the profile's saved translation on the given reading state.
  // `selectTranslationAndChapter` clamps an out-of-range chapter but throws
  // if the current book isn't in the target translation at all (a partial/
  // NT-only translation, for example) — so resolve the saved translation's
  // own book catalog first and fall back to its first book, mirroring the
  // same guard `syncSelectedTabFromUrl` above already applies for the URL
  // path.
  const applySavedTranslation = async (
    readingState: BibleReadingState,
    savedTranslationId: string
  ) => {
    // Snapshot what this reading state was on before any of our awaits below,
    // so a real navigation that happens while we're waiting — the user
    // explicitly picking a different translation, most notably — can be told
    // apart from our own restore having not landed yet.
    const translationIdAtStart = readingState.translationId.peek();

    // A freshly-created tab's `loadInitialData()` is likely still in flight
    // (it's kicked off synchronously at tab construction, well before the
    // profile has had a chance to load over the network) and unconditionally
    // writes its own translation/book/chapter at the end, with no awareness
    // of anything that happened after it started. Racing it here would let
    // that stale write land *after* ours and silently revert the restore —
    // this was reproducible on a bare cold load (no URL params) where the tab
    // starts on the default translation and nothing short-circuits either
    // load. Waiting for the tab to go idle first guarantees our restore is
    // the last write, not a call that gets clobbered by an earlier one still
    // finishing up.
    await waitForIdle(readingState);

    const books = await dataManager
      .getTranslationBooks(savedTranslationId)
      .then((result) => result.books)
      .catch((err) => {
        console.warn(
          "Failed to load books for saved profile translation:",
          savedTranslationId,
          err
        );
        return null;
      });
    if (!books) {
      return;
    }

    // Bail if a real navigation moved this reading state on while we were
    // waiting — most notably the user explicitly picking a different
    // translation via the selector, which should always win over a stale
    // restore. Also bail if the tab itself was closed in the meantime: the
    // reading state is disposed and nothing will ever render it again, so
    // finishing the restore would just be a wasted network round trip and a
    // set of writes nobody observes.
    const stillAttached = tabs
      .peek()
      .some((tab) => tab.readingState === readingState);
    if (
      !stillAttached ||
      readingState.translationId.peek() !== translationIdAtStart
    ) {
      return;
    }

    const currentBookId = readingState.bookId.peek() ?? DEFAULT_BOOK_ID;
    const matchingBook = books.find((book) => book.id === currentBookId);
    const targetBook = matchingBook ?? books[0];
    if (!targetBook) {
      return;
    }

    const nextChapter = resolveChapterInBook(
      targetBook,
      readingState.chapterNumber.peek()
    );

    await readingState.selectTranslationAndChapter(
      savedTranslationId,
      targetBook.id,
      nextChapter,
      { updateUrl: false }
    );

    // Commit the restored translation into the URL right away (a `replace`,
    // not a `push` — this isn't a navigation the user asked for) instead of
    // waiting for the next real navigation to write it via
    // `getUrlQueryParams`. Without this, the URL still has no translation
    // param immediately after restoring, so any unrelated query-param write
    // that happens before the user's first navigation — e.g. an extension
    // opening its own pane on load, which is a real, observed case — looks
    // like an external navigation to the effect below. That effect
    // recomputes the desired translation from the URL, finds none, and
    // reverts this restore straight back to the default.
    if (selectedTab.peek()?.readingState === readingState) {
      // Marked as a restore for the duration of the write: `commitSelectedTabToUrl`
      // updates the URL synchronously and everything watching it runs before this
      // returns, so the flag doesn't need to span the awaits above.
      restoringProfileTranslation = true;
      try {
        commitSelectedTabToUrl({ replace: true });
      } finally {
        restoringProfileTranslation = false;
      }
    }
  };

  // Apply the profile's saved translation to the selected tab, but ONLY when
  // the profile itself changes (login/profile load) — never on URL changes —
  // so it doesn't fight an explicit path-based or `?translation=`/
  // `?translationId=` deep link, or an in-session pick. Mirrors
  // SettingsManager's `lang` profile-sync effect.
  effect(() => {
    const savedTranslationId = getProfileConfigValue(
      login.profile.value,
      PROFILE_TRANSLATION_ID
    );
    if (typeof savedTranslationId !== "string" || !savedTranslationId) {
      return;
    }

    untracked(() => {
      // Checked against the boot-time URL snapshot, not the current one: by
      // the time the profile loads, `commitSelectedTabToUrl` has already
      // rewritten the address bar into the canonical path form, which always
      // includes a translationId segment — even for the app's own default —
      // so re-parsing it here could never distinguish an explicit deep link
      // from a defaulted one.
      if (hadExplicitInitialUrlTranslation) {
        return;
      }

      const readingState = selectedTab.peek()?.readingState;
      if (
        !readingState ||
        readingState.translationId.peek() === savedTranslationId
      ) {
        return;
      }

      void applySavedTranslation(readingState, savedTranslationId);
    });
  });

  // Applies the active Customization's chosen default translation to the
  // selected tab once it becomes known — a share link resolves it over the
  // network, and an editor draft can set/change it at any time. Lower
  // priority than a signed-in reader's own saved translation (the profile
  // effect above always wins when present) and never fights an explicit
  // deep link, matching how `branding?.defaultTranslationId` only ever
  // stands in for Seed Bible's own per-language default.
  // `appliedCustomizationDefaultTranslationId` guards against re-applying the
  // same id after an unrelated draft edit (e.g. renaming the customization)
  // changes `activeCustomization`'s identity without actually changing this
  // field — which would otherwise clobber a translation the previewer picked
  // manually in the meantime.
  let appliedCustomizationDefaultTranslationId: string | null = null;
  effect(() => {
    const targetTranslationId = activeCustomizationDefaultTranslationId?.value;
    if (!targetTranslationId) {
      // No active customization default (deactivated, or cleared) — clear
      // the guard too, so reactivating the same customization (or another
      // with the same default) re-applies it instead of being mistaken for
      // an unrelated identity churn of the still-active one.
      appliedCustomizationDefaultTranslationId = null;
      return;
    }

    untracked(() => {
      if (hadExplicitInitialUrlTranslation) {
        return;
      }
      if (appliedCustomizationDefaultTranslationId === targetTranslationId) {
        return;
      }

      const savedTranslationId = getProfileConfigValue(
        login.profile.value,
        PROFILE_TRANSLATION_ID
      );
      if (typeof savedTranslationId === "string" && savedTranslationId) {
        return;
      }

      const readingState = selectedTab.peek()?.readingState;
      if (!readingState) {
        return;
      }
      appliedCustomizationDefaultTranslationId = targetTranslationId;
      if (readingState.translationId.peek() === targetTranslationId) {
        return;
      }

      void applySavedTranslation(readingState, targetTranslationId);
    });
  });

  // Mirrors the selected tab's *verse selection* into `?verse` so it can be
  // shared/restored. This is selection state, not a navigation — consumers that
  // watch the URL for "the reader moved" must ignore this param (see the
  // fullscreen-pane effect in SeedBibleStateManager).
  effect(() => {
    const params: Record<string, string | null> = {
      verse: null,
    };

    const readingState = selectedTab.value?.readingState;
    if (readingState) {
      const formatted = formatVerseSelection(
        readingState.selectedVerses.value.map((v) => v.verse.number)
      );
      params.verse = formatted;
    }

    writeUrl(params, true);
  });

  const disposeUrlSync = effect(() => {
    const href = navigation.currentUrl.value.href;
    // Skip the URL change we caused ourselves — the reading state already
    // matches it — and clear the marker so a later, genuine navigation back to
    // the same href is not also skipped. Only external changes (back/forward,
    // deep links) drive the reader.
    if (href === lastSelfWrittenHref) {
      lastSelfWrittenHref = null;
      return;
    }
    syncSelectedTabFromUrl();
  });

  // Marks the selected tab used whenever it is selected or moves to another
  // passage, so the inactive-tabs sweep only takes tabs nobody is reading.
  if (!import.meta.env.SSR) {
    effect(() => {
      const tab = selectedTab.value;
      if (!tab?.lastUsedAt) {
        return;
      }
      // Read only to re-run when the tab moves.
      void tab.readingState.translationId.value;
      void tab.readingState.bookId.value;
      void tab.readingState.chapterNumber.value;
      tab.lastUsedAt.value = Date.now();
    });
  }

  const addTab = (
    source?: NewTabSource,
    initialReadingOptions?: InitialBibleReadingOptions,
    tabOptions?: { slotOnly?: boolean }
  ) => {
    const currentTabs = tabs.value;
    let nextNumber = currentTabs.length + 1;
    while (currentTabs.some((tab) => tab.id === `tab-${nextNumber}`)) {
      nextNumber++;
    }
    const sharedSession = isBibleReadingSession(source) ? source : null;
    const sharedChat = createSharedChatOrNull(chatsManager, sharedSession);
    const readingState = !isBibleReadingSession(source) ? source : null;
    const nextTab: ReaderTab = {
      id: `tab-${nextNumber}`,
      title: `Tab ${nextNumber}`,
      readingState:
        sharedSession?.readingState ??
        readingState ??
        createBibleReadingState(
          dataManager,
          highlightsManager,
          i18nManager,
          initialReadingOptions,
          discoverManager,
          readingExtensionManager,
          getAnnotationsManager,
          settingsManager
        ),
      sharedSession,
      sharedChat,
      slotOnly: tabOptions?.slotOnly ?? false,
      createdAt: Date.now(),
      lastUsedAt: signal(Date.now()),
    };
    tabs.value = [...currentTabs, nextTab];
    selectedTabId.value = nextTab.id;
    return nextTab;
  };

  const removeTab = (tabId: string) => {
    const tab = tabs.value.find((t) => t.id === tabId);

    const currentTabIndex = tabs.value.findIndex((t) => t.id === tabId);

    if (tab?.sharedSession) {
      tab.sharedSession.dispose();
    }
    // Release the tab's reading state (disables its extensions, clears timers
    // and internal effects). Safe to call even for session-backed tabs.
    tab?.readingState.dispose();

    const nextTabs = tabs.value.filter((tab) => tab.id !== tabId);

    tabs.value = nextTabs;

    if (selectedTabId.value === tabId) {
      selectedTabId.value =
        nextTabs[currentTabIndex - 1]?.id ?? nextTabs[0]?.id ?? "";
    }
  };

  const selectTab = (tabId: string) => {
    selectedTabId.value = tabId;
  };

  /**
   * Writes the currently selected tab's reading position to the URL even
   * while sitting on a static page like "/en/about" — the escape hatch the
   * tab-focus effect itself uses internally, exposed for anything else that
   * needs to explicitly leave a static page (e.g. an About-page pane
   * closing).
   */
  const leaveStaticPage = (options: { push?: boolean } = {}) => {
    commitSelectedTabToUrl({
      replace: !options.push,
      leaveStaticPage: true,
    });
  };

  const createDetachedReadingState = (
    initialReadingOptions?: InitialBibleReadingOptions
  ): BibleReadingState =>
    createBibleReadingState(
      dataManager,
      highlightsManager,
      i18nManager,
      initialReadingOptions,
      // So its notes and other discovered content show for its passage.
      discoverManager,
      undefined,
      getAnnotationsManager
    );

  const { attachReadingState, activeReadingState, focusReadingState } =
    createAttachedReadingStates();

  const preferredTranslationId = (): string => {
    const savedTranslationId = getProfileConfigValue(
      login.profile.peek(),
      PROFILE_TRANSLATION_ID
    );
    if (typeof savedTranslationId === "string" && savedTranslationId) {
      return savedTranslationId;
    }
    return (
      activeCustomizationDefaultTranslationId?.peek() ||
      branding?.defaultTranslationId ||
      getDefaultTranslationForLanguage(i18nManager.language.peek()).id
    );
  };

  return {
    defaultTranslation,
    preferredTranslationId,
    tabs,
    selectedTabId,
    addTab,
    createDetachedReadingState,
    attachReadingState,
    activeReadingState,
    focusReadingState,
    removeTab,
    selectTab,
    leaveStaticPage,
    hydrateStoredTabs,
    isRestoringProfileTranslation: () => restoringProfileTranslation,
    dispose: () => {
      disposed = true;
      disposeUrlSync();
    },
  };
}

/**
 * Tracks reading states shown inside a tab beside its own (a compare step's
 * passages after the first) and which of a tab's reading states the user is working in.
 * The {@link TabsManager} methods of the same names.
 */
/**
 * Copies `from`'s shareable decorations (those `include` lets through) into
 * `to`, keeping them there as they change, and taking one out of `to` once
 * it's gone from `from`. Decorations kept to this device (`localOnly`) stay
 * where they are.
 */
function copyDecorations(
  from: BibleReadingState,
  to: BibleReadingState,
  include: (decoration: VerseDecoration) => boolean
): () => void {
  // Copied from `from` as of the last pass.
  const copied = new Set<string>();
  const sameDecoration = (x: VerseDecoration, y: VerseDecoration) =>
    JSON.stringify(x) === JSON.stringify(y);
  return effect(() => {
    const source = from.decorations.value.filter(
      (d) => !d.localOnly && include(d)
    );
    untracked(() => {
      const target = new Map(to.decorations.peek().map((d) => [d.id, d]));
      for (const decoration of source) {
        copied.add(decoration.id);
        const existing = target.get(decoration.id);
        if (existing && sameDecoration(existing, decoration)) {
          continue;
        }
        const { id, bookId, chapterNumber, verses, ...input } = decoration;
        to.decorateVerses(bookId, chapterNumber, verses, input, id);
      }
      const present = new Set(source.map((d) => d.id));
      for (const id of [...copied]) {
        if (!present.has(id)) {
          copied.delete(id);
          if (target.has(id)) {
            to.removeDecoration(id);
          }
        }
      }
    });
  });
}

/**
 * Shares a reader shown beside a tab's own (one of a compare step's passages)
 * through the tab's shared session, which publishes only the tab's own
 * decorations: everything decorated beside goes into the tab's own to be
 * published, and what comes in for the chapter beside is copied out to it.
 * Each reader draws only those for the chapter it shows.
 */
export function shareDecorationsWithTab(
  own: BibleReadingState,
  beside: BibleReadingState
): () => void {
  const stopOut = copyDecorations(beside, own, () => true);
  const stopIn = copyDecorations(
    own,
    beside,
    (d) =>
      d.bookId === beside.bookId.value &&
      d.chapterNumber === beside.chapterNumber.value
  );
  return () => {
    stopOut();
    stopIn();
  };
}

export function createAttachedReadingStates(): Pick<
  TabsManager,
  "attachReadingState" | "activeReadingState" | "focusReadingState"
> {
  /**
   * Reading states shown inside a tab beside its own, by tab id, with the
   * one of them the user is working in (null for the tab's own).
   */
  const attachedReadingStates = signal<
    ReadonlyMap<
      string,
      {
        readingStates: readonly BibleReadingState[];
        active: Signal<BibleReadingState | null>;
      }
    >
  >(new Map());

  const attachReadingState = (
    tab: ReaderTab,
    readingState: BibleReadingState
  ): (() => void) => {
    const current = attachedReadingStates.peek().get(tab.id);
    const active = current?.active ?? signal<BibleReadingState | null>(null);
    attachedReadingStates.value = new Map(attachedReadingStates.peek()).set(
      tab.id,
      {
        readingStates: [...(current?.readingStates ?? []), readingState],
        active,
      }
    );
    const stopAttached = effect(() => {
      if (readingState.selectedVerses.value.length > 0) {
        untracked(() => {
          active.value = readingState;
          const others = [
            tab.readingState,
            ...(attachedReadingStates.peek().get(tab.id)?.readingStates ?? []),
          ];
          for (const other of others) {
            if (
              other !== readingState &&
              other.selectedVerses.peek().length > 0
            ) {
              other.clearSelectedVerses();
            }
          }
        });
      }
    });
    // A shared session publishes its tab's decorations, so the other reader's
    // go out through it and peers' come back in to it.
    const stopMirror = tab.sharedSession
      ? shareDecorationsWithTab(tab.readingState, readingState)
      : () => {};
    const stopOwn = effect(() => {
      if (tab.readingState.selectedVerses.value.length > 0) {
        untracked(() => {
          if (active.peek() === readingState) {
            active.value = null;
          }
          if (readingState.selectedVerses.peek().length > 0) {
            readingState.clearSelectedVerses();
          }
        });
      }
    });
    return () => {
      stopAttached();
      stopOwn();
      stopMirror();
      const entry = attachedReadingStates.peek().get(tab.id);
      if (!entry?.readingStates.includes(readingState)) {
        return;
      }
      if (entry.active.peek() === readingState) {
        entry.active.value = null;
      }
      const next = new Map(attachedReadingStates.peek());
      const remaining = entry.readingStates.filter((r) => r !== readingState);
      if (remaining.length > 0) {
        next.set(tab.id, { ...entry, readingStates: remaining });
      } else {
        next.delete(tab.id);
      }
      attachedReadingStates.value = next;
    };
  };

  const activeReadingState = (tab: ReaderTab): BibleReadingState => {
    const attached = attachedReadingStates.value.get(tab.id);
    const active = attached?.active.value;
    return active && attached.readingStates.includes(active)
      ? active
      : tab.readingState;
  };

  const focusReadingState = (
    tab: ReaderTab,
    readingState: BibleReadingState
  ): void => {
    const attached = attachedReadingStates.peek().get(tab.id);
    if (attached) {
      attached.active.value = attached.readingStates.includes(readingState)
        ? readingState
        : null;
    }
  };

  return { attachReadingState, activeReadingState, focusReadingState };
}
