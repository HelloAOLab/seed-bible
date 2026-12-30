import { computed, effect, signal, type ReadonlySignal } from "@preact/signals";
import type { CasualOSManager } from "./OsManager";
import type { LoginManager } from "./LoginManager";
import type { Friend, FriendsManager } from "./FriendsManager";
import type { NavigationManager } from "./NavigationManager";
import type {
  DiscoverManager,
  DiscoverProviderSearchResults,
  DiscoverScrollTarget,
} from "./DiscoverManager";
import type { BibleDataManager } from "./BibleDataManager";
import type { ReaderTab } from "./TabsManager";
import { findReusableTab, showReusedTab } from "./readerTabReuse";
import type { SeedBibleState } from "./SeedBibleStateManager";
import {
  getReadingHistoryEvents,
  type ReadingEvent,
} from "./ReadingHistoryManager";
import { getDefaultTranslationForLanguage } from "./BibleReadingManager";
import { hasReadingUrlPosition } from "./ReadingUrlPath";
import {
  buildStaticPagePath,
  isNonReadingPagePath,
  parseStaticPagePath,
} from "./StaticPagePath";
import { isMinimalEmbedUrl } from "./EmbedMode";
import type { Translation, TranslationBooks } from "./FreeUseBibleAPI";
import {
  annotationsOf,
  annotationVerseNumbers,
  type Annotation,
} from "./AnnotationsManager";
import {
  createFriendReadLimiter,
  SkippedFriendRead,
  type FriendReadLimiter,
} from "./friendContentFreshness";
import { ALL_ANNOTATIONS_MARKER } from "./friendContentMarkers";
import {
  buildCommunityFeed,
  type CommunityFeedItem,
  type CommunityFeedOptions,
} from "./TodayCommunityFeed";
import {
  createCommunityFeedSession,
  type CommunityFeedSession,
} from "./TodayCommunityFeedSession";
import {
  createReadingHistoryState,
  getUserLastReading as queryUserLastReading,
  type ReadingHistoryState,
  type Timespan,
} from "./TodayReadingHistory";
import { PERSON_PARAM } from "../components/FriendsPane/friendLinks";
import { buildSharedPagePath } from "./SharedPagePath";
import type { ContentFeaturedEntry } from "./customContent/schema";

/**
 * Id of the Today pane. Exported because `readerVisible` and the toolbar both
 * need to recognise it, and a stray copy of the literal is how the two open
 * paths drifted apart while Today was an extension.
 */
export const TODAY_PANE_ID = "today-screen-pane";

/**
 * How long the community feed reuses a member's notes. Long enough to click
 * around the timeline on one fetch, short enough that a friend's new note
 * turns up while Today is left open.
 */
const NOTES_CACHE_MS = 5 * 60 * 1000;

/** The verse of the day, with its text in the translation it was asked for. */
export interface TodayVerseOfTheDay {
  bookId: string;
  chapter: number;
  verse: number;
  /** The last verse of the passage. Omitted when it is a single verse. */
  endVerse?: number;
  translationId: string;
  /** The translation's abbreviation, such as "BSB". */
  translationShortName: string;
  text: string;
}

/** Books the reader currently has loaded, in the shape Today's cards want. */
type TranslationBookSummary = {
  id: string;
  name: string;
  commonName?: string;
  numberOfChapters: number;
};

/**
 * Whether `pathname` is the Today page, "/{lang}/today".
 */
export function isTodayPagePath(pathname: string, basePath: string): boolean {
  return parseStaticPagePath(pathname, basePath)?.page === "today";
}

/**
 * Query params that only mean something on a reading URL, so a redirect to
 * the Today page drops them along with the reading path.
 */
const READING_ONLY_PARAMS = [
  "book",
  "chapter",
  "translation",
  "translationId",
  "lang",
  "verse",
];

/**
 * Whether a visit to `url` should land on the Today page instead. A compact
 * embed (`?embed=minimal` / `?embed=true`) never does — that chrome has no
 * Today surface. Otherwise the legacy `?today=` param wins when present
 * (`open` lands on Today, anything else stays put), and with no param only a
 * URL that points nowhere in particular lands there: not a reading position,
 * a static page such as "/en/about", a shared playlist page, a
 * shared-session invite, or a shared profile (`?person=`), which opens over
 * the reader and would otherwise leave Today behind it in the history.
 *
 * Shared by the server (which answers with a redirect) and the client (which
 * rewrites the address before the app is built, for a page the service
 * worker served from its cache without asking the server).
 */
export function shouldRedirectToTodayPage(url: URL, basePath: string): boolean {
  if (isMinimalEmbedUrl(url) || isTodayPagePath(url.pathname, basePath)) {
    return false;
  }
  const requested = url.searchParams.get("today");
  if (requested !== null) {
    return requested === "open";
  }
  return !(
    hasReadingUrlPosition(url, basePath) ||
    // The legacy query-param form of a reading position, which the server
    // folds into a reading path before this is asked.
    url.searchParams.has("book") ||
    isNonReadingPagePath(url.pathname, basePath) ||
    url.searchParams.has("sessionId") ||
    url.searchParams.has(PERSON_PARAM)
  );
}

/**
 * Where `url` should redirect to show the Today page — "/{lang}/today",
 * keeping any query params that aren't about a reading position — or null
 * when it should be left alone (see `shouldRedirectToTodayPage`).
 */
export function getTodayPageRedirect(
  url: URL,
  basePath: string,
  language: string
): string | null {
  if (!shouldRedirectToTodayPage(url, basePath)) {
    return null;
  }
  const params = new URLSearchParams(url.search);
  params.delete("today");
  for (const key of READING_ONLY_PARAMS) {
    params.delete(key);
  }
  const query = params.toString();
  return `${basePath}${buildStaticPagePath({ language, page: "today" })}${
    query ? `?${query}` : ""
  }`;
}

export interface TodayManager {
  /** Whether the Today page ("/{lang}/today") is the current URL. */
  isOpen: ReadonlySignal<boolean>;
  /**
   * Three-state gate: `loading` renders placeholders, `empty` renders Welcome,
   * `ready` renders the resume card.
   */
  readingHistory: ReadonlySignal<ReadingHistoryState>;
  /**
   * The readers whose notes and reading the community feed shows: the
   * signed-in user, then their friends. Empty when signed out.
   */
  communityMembers: ReadonlySignal<string[]>;
  /**
   * Everything the community members did inside `span`, newest first. With
   * `crossedPaths` on, chapters that several members read fold into shared
   * items; the "all" window turns it off.
   */
  getCommunityFeed: (
    span: Timespan,
    options: CommunityFeedOptions
  ) => Promise<CommunityFeedItem[]>;
  /**
   * The community feed as Today last showed it, kept while Today is closed so
   * coming back shows it at once.
   */
  communityFeed: CommunityFeedSession;
  /** The signed-in user's friends, for naming them in the community feed. */
  friendReaders: ReadonlySignal<Friend[]>;
  /** Book id -> display name for the translation the reader has loaded. */
  bookNames: ReadonlySignal<Map<string, string>>;
  /**
   * Last non-null translation books/id. Latched because Today reads them while
   * the reader is between chapters, where the live values blink to null.
   */
  lastTranslationBooks: ReadonlySignal<{
    books: TranslationBookSummary[];
  } | null>;
  lastTranslationId: ReadonlySignal<string | undefined>;
  translationBooksMap: ReadonlySignal<Map<string, TranslationBookSummary>>;
  /**
   * Searches every search provider (books, verses, and whatever extensions
   * add) in the reader's translation; see {@link DiscoverManager.search}.
   */
  search: (
    query: string,
    signal: AbortSignal
  ) => AsyncIterable<DiscoverProviderSearchResults>;
  /** Plain text of a single verse, or undefined when not found. */
  getVerseText: (
    translationId: string,
    bookId: string,
    chapter: number,
    verse: number
  ) => Promise<string | undefined>;
  /**
   * The verse of the day for a `YYYY-MM-DD` date from the "verse-of-the-day"
   * dataset, with its text in `translationId`. Null when the dataset has no
   * verse for the day or the translation doesn't have its text.
   */
  getVerseOfTheDay: (
    date: string,
    translationId: string
  ) => Promise<TodayVerseOfTheDay | null>;
  getDefaultTranslation: () => string | undefined;
  getReadingHistoryEvents: (
    recordName: string,
    startTime: number,
    endTime: number
  ) => Promise<Iterable<ReadingEvent>>;
  getTranslationBooks: (translation: string) => Promise<TranslationBooks>;
  /** Every translation's book list loaded so far, by translation id. */
  translationBooks: ReadonlySignal<Map<string, TranslationBooks>>;
  /**
   * Saves how far down Today is scrolled on its history entry, so coming
   * Back to it can land there. Needed only for leaving with Back or Forward,
   * which add no entry: any other way out saves the position set with
   * `trackScrollPosition` just before it leaves.
   */
  rememberScrollPosition: (top: number) => void;
  /**
   * Where Today is scrolled to now, kept up to date while it's on screen so
   * whatever leaves it saves the exact spot; undefined once it's gone.
   */
  trackScrollPosition: (top: number | undefined) => void;
  /**
   * Where Today was scrolled when the user left it, if they've come Back to
   * that visit; undefined for a fresh visit, which starts at the top.
   */
  returnScrollPosition: () => number | undefined;
  /** Navigates to the Today page, as a new history entry. */
  open: () => void;
  /**
   * Leaves the Today page for the reader's current position, as a new
   * history entry so Back returns to Today. A no-op off the Today page.
   */
  close: () => void;
  /** Tears down the internal effects. The app never calls this; tests do. */
  dispose: () => void;
}

/** Whether this page load was the user reloading the page. */
function wasPageReloaded(): boolean {
  if (typeof performance === "undefined") return false;
  const [entry] = performance.getEntriesByType?.("navigation") ?? [];
  return (entry as PerformanceNavigationTiming | undefined)?.type === "reload";
}

export function createTodayManager(options: {
  os: CasualOSManager;
  login: LoginManager;
  friends: Pick<FriendsManager, "friends" | "friendIds">;
  navigation: NavigationManager;
  discover: Pick<DiscoverManager, "search">;
  bibleData: BibleDataManager;
  /** The limit shared with every other reader of friends' content. */
  friendReads?: FriendReadLimiter;
  /** UI language used to pick a default translation when nothing is loaded. */
  defaultLanguage: string;
  /** The live UI language, which names the Today page's path. */
  language: ReadonlySignal<string>;
  /**
   * Writes the reader's position back into the URL in place of the Today
   * page. Supplied by the caller because the tabs that own that position are
   * built after this manager's dependencies.
   */
  leaveTodayPage: () => void;
  /**
   * The reader's current position. Read for its reactivity (to revalidate the
   * resume card) and for the active translation/language.
   */
  currentReadingState: ReadonlySignal<{
    tab: ReaderTab;
    translationId: string | null;
  } | null>;
}): TodayManager {
  const {
    os,
    login,
    friends,
    navigation,
    discover,
    bibleData,
    currentReadingState,
    friendReads = createFriendReadLimiter(),
  } = options;

  const fetchReadingHistoryEvents = (
    recordName: string,
    startTime: number,
    endTime: number
  ) => getReadingHistoryEvents(os, recordName, startTime, endTime);

  const { readingHistory, dispose: disposeReadingHistory } =
    createReadingHistoryState({
      userId: login.userId,
      refetchTrigger: currentReadingState,
      getUserLastReading: (userId, range) =>
        queryUserLastReading(fetchReadingHistoryEvents, userId, range),
    });

  const communityMembers = computed(() => {
    const userId = login.userId.value;
    if (!userId) return [];
    const friendIds = friends.friendIds.value.filter((id) => id !== userId);
    return [userId, ...friendIds];
  });

  // Each member's notes as last read successfully, this session. A read that
  // fails falls back to them rather than to none, so a friend whose record
  // can't be read keeps the notes already shown instead of dropping out of a
  // refresh, and everyone else's still come in fresh. Not cleared when Today
  // opens, only when the member list changes.
  const lastReadNotes = new Map<string, Annotation[]>();

  // Notes have no time-range query, so each fetch reads all of a member's
  // notes. Kept per member so clicking from day to day on the timeline
  // filters what was already fetched instead of sweeping every record again.
  // Cleared when the member list changes and whenever Today opens (see below),
  // so a note the user just wrote in the reader is there when they come back.
  const notesCache = new Map<
    string,
    { notes: Promise<Annotation[]>; fetchedAtMs: number }
  >();
  const getMemberNotes = (memberId: string): Promise<Annotation[]> => {
    const cached = notesCache.get(memberId);
    if (cached && Date.now() - cached.fetchedAtMs < NOTES_CACHE_MS) {
      return cached.notes;
    }
    // Only a record's owner may sweep it, so a friend's notes are listed by
    // the marker every note carries (see `friendContentMarkers.ts`). Notes
    // saved before that marker existed show once the friend's app backfills it.
    // The user's own record is swept by id rather than through the notes
    // manager, whose `annotationRecordKey` override would put another record's
    // notes under the user's name.
    const isOwn = memberId === login.userId.peek();
    const listing = isOwn
      ? os.listAllData(memberId)
      : friendReads.run(
          (progress) =>
            os.listAllDataByMarker(memberId, ALL_ANNOTATIONS_MARKER, progress),
          // A read still queued once no COMMUNITY card is on screen, or for
          // someone no longer a friend, would only hold up the reader's own
          // friend reads. A card, not the Today page: the Today layout
          // editor's preview shows one with Today closed.
          () =>
            communityFeed.isShowing() &&
            communityMembers.peek().includes(memberId)
        );
    const notes = listing.then((result) => {
      const read = annotationsOf(result.items);
      lastReadNotes.set(memberId, read);
      return read;
    });
    const entry = { notes, fetchedAtMs: Date.now() };
    notesCache.set(memberId, entry);
    // The user's own failed read isn't kept, so the next window asks again. A
    // friend's is, for as long as a read that worked: the feed fetches older
    // years one after another, and a friend whose read hangs until it times
    // out would hold up every one of them. A skipped read never went out, so
    // it isn't kept either.
    notes.catch((error: unknown) => {
      if (!isOwn && !(error instanceof SkippedFriendRead)) return;
      if (notesCache.get(memberId) === entry) {
        notesCache.delete(memberId);
      }
    });
    return notes;
  };

  // The years of each friend's reading history that couldn't be reached, kept
  // as long as their notes are. The feed fetches older years one after
  // another, so each would otherwise wait on that friend all over again. The
  // user's own history is always asked for in full.
  const unreachableHistory = new Map<
    string,
    { years: Set<number>; sinceMs: number }
  >();
  const unreachableYearsOf = (memberId: string): Set<number> | undefined => {
    if (memberId === login.userId.peek()) return undefined;
    const known = unreachableHistory.get(memberId);
    if (known && Date.now() - known.sinceMs < NOTES_CACHE_MS) {
      return known.years;
    }
    const years = new Set<number>();
    unreachableHistory.set(memberId, { years, sinceMs: Date.now() });
    return years;
  };

  const getCommunityFeed = async (
    span: Timespan,
    { crossedPaths, notesOnly, onProgress }: CommunityFeedOptions
  ): Promise<CommunityFeedItem[]> => {
    const members = communityMembers.peek();

    // One member's unreachable record costs that member's fresh rows, not the
    // feed.
    const eventsByReader = new Map<string, ReadingEvent[]>();
    const notesByUser = new Map<string, Annotation[]>();
    const build = () =>
      buildCommunityFeed({ eventsByReader, notesByUser, span, crossedPaths });
    // Once the feed has failed, members still on their way report nothing:
    // a partial feed arriving late would replace whatever was shown since.
    let failed = false;
    // A member who brought nothing doesn't change the feed, so there's
    // nothing new to show.
    const arrived = (count: number) => {
      if (!failed && onProgress && count > 0) onProgress(build());
    };
    const reads = Promise.all([
      ...(notesOnly ? [] : members).map((memberId) =>
        getReadingHistoryEvents(os, memberId, span.from, span.to, {
          unreachableYears: unreachableYearsOf(memberId),
        })
          .then((events) => {
            const list = Array.from(events);
            eventsByReader.set(memberId, list);
            arrived(list.length);
          })
          .catch((error: unknown) => {
            console.warn(
              `[TodayManager] Could not read ${memberId}'s reading history for the community feed.`,
              error
            );
            eventsByReader.set(memberId, []);
          })
      ),
      ...members.map((memberId) =>
        getMemberNotes(memberId)
          .then((notes) => {
            notesByUser.set(memberId, notes);
            arrived(notes.length);
          })
          .catch((error: unknown) => {
            // Skipped because Today closed, or they stopped being a friend,
            // before their turn: not "no notes". The feed that's missing them
            // fails as a whole, so it's asked for again rather than kept
            // short.
            if (error instanceof SkippedFriendRead) throw error;
            console.warn(
              `[TodayManager] Could not read ${memberId}'s notes for the community feed.`,
              error
            );
            const last = lastReadNotes.get(memberId) ?? [];
            notesByUser.set(memberId, last);
            arrived(last.length);
          })
      ),
    ]);
    try {
      await reads;
    } catch (error) {
      failed = true;
      throw error;
    }

    return build();
  };

  const communityFeed = createCommunityFeedSession(getCommunityFeed);
  // Right away, not when Today next shows the feed: what's kept is drawn
  // the moment the card appears, before it asks for anything.
  const disposeFeedOwner = effect(() => {
    communityFeed.resetFor(login.userId.value);
  });

  // A reload keeps the entry's saved state, so it would look like coming
  // Back; it's a fresh visit, though, and starts Today at the top.
  if (wasPageReloaded()) {
    navigation.stampCurrentState({ todayScrollPosition: undefined });
  }

  // Latched so Today's cards keep their book names while the reader is between
  // chapters — the live signals blink to null during a translation switch, and
  // a snapshot taken then would render bare book ids.
  const lastTranslationBooks = signal<{
    books: TranslationBookSummary[];
  } | null>(null);
  const disposeTranslationBooks = effect(() => {
    const books =
      currentReadingState.value?.tab.readingState.translationBooks.value ??
      null;
    if (books !== null) {
      lastTranslationBooks.value = books;
    }
  });

  const lastTranslationId = signal<string | undefined>(undefined);
  const disposeTranslationId = effect(() => {
    const translationId =
      currentReadingState.value?.tab.readingState.translationId.value ?? null;
    if (translationId !== null) {
      lastTranslationId.value = translationId;
    }
  });

  const translationBooksMap = computed(
    () =>
      new Map(
        (lastTranslationBooks.value?.books ?? []).map((book) => [book.id, book])
      )
  );

  const bookNames = computed(
    () =>
      new Map(
        (lastTranslationBooks.value?.books ?? []).map((book) => [
          book.id,
          book.name,
        ])
      )
  );

  const getDefaultTranslation = () =>
    currentReadingState.value?.tab.readingState.defaultTranslation.id ??
    getDefaultTranslationForLanguage(options.defaultLanguage).id;

  const search = (
    query: string,
    signal: AbortSignal
  ): AsyncIterable<DiscoverProviderSearchResults> => {
    const readingState = currentReadingState.peek();
    const defaultTranslation = getDefaultTranslationForLanguage(
      options.defaultLanguage
    );
    return discover.search({
      query: query.trim(),
      translationId: readingState?.translationId ?? defaultTranslation.id,
      language:
        readingState?.tab.readingState.translation.peek()?.language ??
        defaultTranslation.language,
      signal,
    });
  };

  /**
   * Plain text of verses `from` through `to`, with the translation it came
   * from, or undefined when none of the verses exist.
   */
  const getPassage = async (
    translationId: string,
    bookId: string,
    chapter: number,
    from: number,
    to: number
  ): Promise<{ text: string; translation: Translation } | undefined> => {
    const chapterData = await bibleData.getTranslationBookChapter(
      translationId,
      bookId,
      chapter
    );

    const verses = chapterData.chapter.content.flatMap((item) =>
      item.type === "verse" && item.number >= from && item.number <= to
        ? [item]
        : []
    );
    if (verses.length === 0) return undefined;

    const text = verses
      .flatMap((verse) => verse.content)
      .map((part) =>
        typeof part === "string" ? part : "text" in part ? part.text : ""
      )
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    return { text, translation: chapterData.translation };
  };

  const getVerseText = async (
    translationId: string,
    bookId: string,
    chapter: number,
    verse: number
  ): Promise<string | undefined> =>
    (await getPassage(translationId, bookId, chapter, verse, verse))?.text;

  const getVerseOfTheDay = async (
    date: string,
    translationId: string
  ): Promise<TodayVerseOfTheDay | null> => {
    const picked = await bibleData.api.getVerseOfTheDay(date);
    if (!picked) return null;

    const passage = await getPassage(
      translationId,
      picked.book,
      picked.chapter,
      picked.verse,
      picked.endVerse ?? picked.verse
    );
    if (!passage?.text) return null;

    return {
      bookId: picked.book,
      chapter: picked.chapter,
      verse: picked.verse,
      ...(picked.endVerse !== undefined ? { endVerse: picked.endVerse } : {}),
      translationId,
      translationShortName: passage.translation.shortName || translationId,
      text: passage.text,
    };
  };

  // Derived from the path, so the server and the client's first render agree
  // on it without any deferral: the server renders the Today page for
  // "/{lang}/today" just as it renders the reader for a chapter.
  const isOpen = computed(() =>
    isTodayPagePath(navigation.currentUrl.value.pathname, navigation.basePath)
  );

  const disposeNotesCache = effect(() => {
    // eslint-disable-next-line @typescript-eslint/no-unused-expressions
    communityMembers.value;
    // eslint-disable-next-line @typescript-eslint/no-unused-expressions
    isOpen.value;
    notesCache.clear();
    unreachableHistory.clear();
  });
  // Someone no longer in the feed, or another account's friends, aren't
  // kept for it.
  const disposeLastReadNotes = effect(() => {
    // eslint-disable-next-line @typescript-eslint/no-unused-expressions
    communityMembers.value;
    lastReadNotes.clear();
  });

  const open = () => {
    const current = navigation.currentUrl.peek();
    if (
      isMinimalEmbedUrl(current) ||
      isTodayPagePath(current.pathname, navigation.basePath)
    ) {
      return;
    }
    navigation.updatePathAndQueryParams(
      buildStaticPagePath({
        language: options.language.peek(),
        page: "today",
      }),
      {}
    );
  };
  const close = () => {
    if (isOpen.peek()) {
      options.leaveTodayPage();
    }
  };

  return {
    isOpen,
    readingHistory,
    communityMembers,
    getCommunityFeed,
    communityFeed,
    friendReaders: friends.friends,
    bookNames,
    lastTranslationBooks,
    lastTranslationId,
    translationBooksMap,
    search,
    getVerseText,
    getVerseOfTheDay,
    getDefaultTranslation,
    getReadingHistoryEvents: fetchReadingHistoryEvents,
    getTranslationBooks: (translation: string) =>
      bibleData.getTranslationBooks(translation),
    translationBooks: bibleData.translationBooks,
    rememberScrollPosition: (top) =>
      navigation.stampCurrentState({ todayScrollPosition: top }),
    // Has navigation save Today's place onto its entry the moment anything
    // leaves it for a new one: a feed row, a search result, the menu, its
    // close button. Waiting for Today to close would be too late; by then
    // the current entry is the page it went to.
    trackScrollPosition: (top) => {
      const onToday = isTodayPagePath(
        navigation.currentUrl.peek().pathname,
        navigation.basePath
      );
      navigation.saveScrollPositionOnLeave(
        "todayScrollPosition",
        onToday ? top : undefined
      );
    },
    returnScrollPosition: () =>
      navigation.getCurrentScrollPosition("todayScrollPosition"),
    open,
    close,
    dispose: () => {
      disposeReadingHistory();
      disposeTranslationBooks();
      disposeTranslationId();
      disposeNotesCache();
      disposeLastReadNotes();
      disposeFeedOwner();
      navigation.saveScrollPositionOnLeave("todayScrollPosition", undefined);
      communityFeed.dispose();
    },
  };
}

/** Where in scripture a Today card wants to send the reader. */
export interface TodayPassageTarget {
  bookId: string;
  chapter: number;
  verse?: number;
  /**
   * Left out, an open tab on the chapter is reused in whatever translation it
   * is in (one in the reader's default translation first), and a new tab
   * opens in the default translation.
   */
  translationId?: string;
}

/**
 * Opens a passage in the reader and leaves Today, switching to an open tab
 * already on that chapter (see `findReusableTab`) rather than opening another.
 *
 * Every Today card that navigates wants both halves, so they are one action —
 * a card that opened a chapter without closing Today would leave the reader
 * hidden behind a fullscreen pane.
 *
 * A standalone function rather than a `TodayManager` method: it spans `tabs`,
 * `tabsLayout` and `app`, none of which exist when `createTodayManager` runs.
 */
export function openTodayPassage(
  state: SeedBibleState,
  today: TodayManager,
  { bookId, chapter, verse, translationId }: TodayPassageTarget
): ReaderTab {
  // First, so leaving Today pushes a history entry that selecting the new tab
  // below then rewrites in place: Back returns to Today instead of skipping it.
  today.close();
  const defaultTranslationId = today.getDefaultTranslation();
  const existing = findReusableTab(state, {
    translationId,
    preferredTranslationId: defaultTranslationId,
    bookId,
    chapterNumber: chapter,
  });
  const tab =
    existing ??
    state.tabs.addTab(undefined, {
      initialBookId: bookId,
      initialChapterNumber: chapter,
      initialTranslationId: translationId ?? defaultTranslationId,
      scrollToVerse: verse,
    });
  // `scrollToVerse` only scrolls; the highlight is a separate decoration
  // (same pattern as the reader's search panel).
  if (verse !== undefined) {
    tab.readingState.decorateVerses(bookId, chapter, verse, {
      className: "sb-verse-decoration-diminish",
      containerClassName: "sb-chapter-decoration-diminish",
      removeAfterMs: 3000,
    });
  }
  if (existing) {
    showReusedTab(state, existing, verse);
    return tab;
  }
  const slotId = state.tabsLayout.selectedSlotId.value;
  if (slotId) {
    state.tabsLayout.openTabInSlot(slotId, tab.id);
  }
  state.app.selectTab(tab.id);
  return tab;
}

/**
 * Opens something a branding's library features, from Today. A playlist or
 * reading plan opens its own page. A link or video opens beside the passage
 * it's about, as in the reader's featured block: a video plays there, and
 * anything else opens in a pop-up over it.
 */
export function openTodayFeatured(
  state: SeedBibleState,
  today: TodayManager,
  entry: ContentFeaturedEntry
): void {
  if (entry.collection) {
    today.close();
    state.navigation.push(
      buildSharedPagePath({
        kind: entry.collection.kind,
        language: state.i18n.language.peek(),
        locator: entry.collection.locator,
        title: entry.title,
      })
    );
    return;
  }
  if (entry.reference) {
    openTodayPassage(state, today, {
      bookId: entry.reference.book,
      chapter: entry.reference.chapter,
      verse: entry.reference.verse,
    });
  }
  state.discover.openMedia({
    title: entry.title,
    author: entry.author,
    media: { url: entry.mediaUrl ?? entry.url, playInline: entry.playInline },
  });
}

/**
 * Opens the passage a note is on, like `openTodayPassage`, in the note's
 * translation when it has one, and shows the note in Discover: its thread
 * unfolded, scrolled to and flashed. Works the same for notes and replies, on
 * a verse or on the whole chapter.
 */
export function openTodayAnnotationThread(
  state: SeedBibleState,
  today: TodayManager,
  annotation: Annotation
): void {
  const { bookId, chapterNumber, translationId } = annotation;
  const tab = openTodayPassage(state, today, {
    bookId,
    chapter: chapterNumber,
    verse: annotationVerseNumbers(annotation)[0],
    ...(translationId ? { translationId } : {}),
  });

  state.annotations.setThreadOpen(
    annotation.data.replyTo ?? annotation.id,
    true
  );
  // A phone shows Discover only full screen, never beside the text.
  if (
    state.settings.settings.value.discoveredContent.showContent &&
    !state.app.isCompactReader.value
  ) {
    tab.readingState.discoverContentPanelInline.value = true;
  } else if (state.discover.view.peek() !== "create_annotation") {
    // Switching away from the note editor would throw away what's being
    // written. The thread is still unfolded and targeted, so it shows once
    // the note is saved or cancelled and Discover returns to its notes.
    state.discover.view.value = "discover";
  }
  const target: DiscoverScrollTarget = {
    bookId,
    chapterNumber,
    annotationId: annotation.id,
    tabId: tab.id,
  };
  state.discover.scrollToAnnotation.value = target;
  // The target waits for the chapter's text and notes, which can take a while.
  // If the tab moves to another chapter meanwhile, the note is no longer
  // wanted, and would otherwise flash whenever the tab came back. Watched here
  // rather than in Discover's notes list, which isn't drawn until the
  // chapter's notes have loaded.
  effect(function () {
    if (state.discover.scrollToAnnotation.value !== target) {
      this.dispose();
      return;
    }
    const { readingState } = tab;
    if (
      readingState.bookId.value !== bookId ||
      readingState.chapterNumber.value !== chapterNumber
    ) {
      state.discover.scrollToAnnotation.value = null;
    }
  });
}
