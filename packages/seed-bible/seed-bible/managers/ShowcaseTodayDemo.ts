import { computed, effect, signal } from "@preact/signals";
import type { BookmarkStripItem } from "../components/TodayPane/BookmarksSection";
import type {
  TodayLogin,
  TodayScreenProps,
} from "../components/TodayPane/TodayPane";
import type { ShowcasePassage } from "./customContent/importApi";
import type { Friend } from "./FriendsManager";
import type { UserProfile } from "./LoginManager";
import type { ReadingEvent } from "./ReadingHistoryManager";
import {
  buildCommunityFeed,
  startOfLocalDay,
  type CommunityFeedItem,
  type NoteFeedItem,
} from "./TodayCommunityFeed";
import { createCommunityFeedSession } from "./TodayCommunityFeedSession";
import type { TodayManager } from "./TodayManager";
import {
  resolveTodayLayout,
  type PersonalTodaySectionType,
} from "./todayLayout";

const SECONDS_PER_DAY = 24 * 60 * 60;
/** How far back the made-up reading goes: enough to fill the timeline's recent months. */
const DAYS_OF_HISTORY = 120;

/** The made-up reader's account; no real account has an ID like these. */
export const SHOWCASE_DEMO_READER_ID = "showcase-demo-reader";

/** What the demo's people say and are called, in the visitor's language. */
export interface ShowcaseTodayDemoCopy {
  readerName: string;
  friendNames: readonly [string, string, string];
  /** Two friends' notes on the passage, and the reader's own. */
  notes: readonly [string, string, string];
  bookmarkNames: readonly [string, string, string];
}

interface DemoPerson {
  id: string;
  /** Chapters in the order they were read, newest first. */
  chapters: readonly (readonly [string, number])[];
  /** Whether they read `daysAgo` days back. */
  readsOn: (daysAgo: number) => boolean;
  /** The hour of the day they usually read. */
  hour: number;
}

/** `count` chapters of `bookId`, newest first, counting down from `from`. */
function chaptersDown(
  bookId: string,
  from: number,
  count = from
): [string, number][] {
  const chapters: [string, number][] = [];
  for (let chapter = from; chapter >= 1 && chapters.length < count; chapter--) {
    chapters.push([bookId, chapter]);
  }
  return chapters;
}

/** The passage's chapter in a book other than `bookId`, for a friend's own reading. */
function otherBook(bookId: string, preferred: string, fallback: string) {
  return bookId === preferred ? fallback : preferred;
}

function demoPeople(passage: ShowcasePassage): DemoPerson[] {
  const { book, chapter } = passage;
  return [
    {
      // The reader is up to the passage today, having read the book up to it.
      id: SHOWCASE_DEMO_READER_ID,
      chapters: [
        ...chaptersDown(book, chapter),
        ...chaptersDown(otherBook(book, "PSA", "PRO"), 40),
        ...chaptersDown(otherBook(book, "JHN", "MRK"), 21),
      ],
      readsOn: (daysAgo) => daysAgo === 0 || (daysAgo * 5) % 7 < 5,
      hour: 7,
    },
    {
      // Read the same chapter yesterday, so the two crossed paths.
      id: "showcase-demo-friend-1",
      chapters: [
        [book, chapter],
        ...chaptersDown(otherBook(book, "JHN", "LUK"), 21),
        ...chaptersDown(otherBook(book, "ACT", "ROM"), 28),
      ],
      readsOn: (daysAgo) => daysAgo === 1 || (daysAgo * 3) % 5 < 3,
      hour: 21,
    },
    {
      id: "showcase-demo-friend-2",
      chapters: chaptersDown(otherBook(book, "GEN", "EXO"), 50),
      readsOn: (daysAgo) => daysAgo >= 1 && daysAgo % 3 !== 2,
      hour: 6,
    },
    {
      id: "showcase-demo-friend-3",
      chapters: [
        ...chaptersDown(otherBook(book, "PSA", "ISA"), 60),
        ...chaptersDown(otherBook(book, "PRO", "ECC"), 31),
      ],
      readsOn: (daysAgo) => daysAgo % 4 === 2 || daysAgo % 7 === 0,
      hour: 12,
    },
  ];
}

/**
 * Each person's reading over the last few months, oldest first: one chapter
 * on each day they read, at about the same time of day. Nothing lands later
 * than `nowSeconds`.
 */
export function showcaseDemoReadingEvents(
  passage: ShowcasePassage,
  nowSeconds: number
): Map<string, ReadingEvent[]> {
  const byReader = new Map<string, ReadingEvent[]>();
  for (const person of demoPeople(passage)) {
    const events: ReadingEvent[] = [];
    let next = 0;
    for (
      let daysAgo = 0;
      daysAgo < DAYS_OF_HISTORY && next < person.chapters.length;
      daysAgo++
    ) {
      if (!person.readsOn(daysAgo)) continue;
      const [bookId, chapter] = person.chapters[next++]!;
      const day = startOfLocalDay(nowSeconds - daysAgo * SECONDS_PER_DAY);
      const minutes = 6 + ((daysAgo * 7) % 9);
      let start = day + person.hour * 3600 + ((daysAgo * 13) % 40) * 60;
      // Today's reading has already happened, however early it is.
      if (start + minutes * 60 > nowSeconds) {
        start = Math.max(day, nowSeconds - (minutes + 20) * 60);
      }
      events.push({
        bookId,
        chapter,
        userId: person.id,
        start,
        end: start + minutes * 60,
      });
    }
    byReader.set(person.id, events.reverse());
  }
  return byReader;
}

function demoNotes(
  passage: ShowcasePassage,
  copy: ShowcaseTodayDemoCopy,
  nowSeconds: number
): NoteFeedItem[] {
  const firstVerse = Number.parseInt(passage.verses ?? "", 10);
  const verses = Number.isFinite(firstVerse) ? [firstVerse] : [];
  const note = (
    index: number,
    userId: string,
    hoursAgo: number
  ): NoteFeedItem => ({
    type: "note",
    id: `note:${userId}:showcase-demo-${index}`,
    userId,
    bookId: passage.book,
    chapter: passage.chapter,
    translationId: passage.translation,
    verses,
    html: `<p>${escapeHtml(copy.notes[index]!)}</p>`,
    isReply: false,
    time: nowSeconds - hoursAgo * 3600,
  });
  return [
    note(0, "showcase-demo-friend-1", 14),
    note(1, "showcase-demo-friend-3", 50),
    note(2, SHOWCASE_DEMO_READER_ID, 1),
  ];
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * The Today screen as a signed-in reader of the sample would see it, for its
 * showcase page: everything the branding set up for Today is the branding's
 * own, read from `screen`, while the reader, their friends, their reading and
 * their bookmarks are made up. Nothing here reads or writes anyone's account.
 *
 * `screen` is the app's own Today; its clicks are replaced by `open`, which
 * the showcase uses to open the sample in a new tab rather than leave the page.
 */
export function createShowcaseTodayDemo(options: {
  screen: TodayScreenProps;
  passage: ShowcasePassage;
  copy: ShowcaseTodayDemoCopy;
  onOpenPassage: TodayScreenProps["onOpenPassage"];
  /** Opens what Seed Bible features. */
  onOpenFeatured: TodayScreenProps["onOpenFeatured"];
  church: Pick<
    TodayScreenProps["church"],
    "onOpenReadingPlan" | "onOpenFeatured"
  >;
  /** Unix milliseconds; the made-up reading leads up to it. */
  now?: number;
}): {
  props: TodayScreenProps;
  /**
   * Settles once what Today shows (the verse of the day, the books' names)
   * has arrived or failed. Never rejects, but never settles if Today isn't
   * drawn or a request hangs, so the caller needs a time limit.
   */
  whenLoaded: () => Promise<void>;
  dispose: () => void;
} {
  const { screen, passage, copy } = options;
  const nowSeconds = Math.floor((options.now ?? Date.now()) / 1000);
  const eventsByReader = showcaseDemoReadingEvents(passage, nowSeconds);
  const notes = demoNotes(passage, copy, nowSeconds);
  const members = [...eventsByReader.keys()];

  const getCommunityFeed: TodayManager["getCommunityFeed"] = async (
    span,
    { crossedPaths, onProgress }
  ) => {
    const items = [
      ...buildCommunityFeed({
        eventsByReader,
        notesByUser: new Map(),
        span,
        crossedPaths,
      }),
      ...notes.filter((note) => note.time >= span.from && note.time <= span.to),
    ].sort((a: CommunityFeedItem, b: CommunityFeedItem) => b.time - a.time);
    onProgress?.(items);
    return items;
  };
  const communityFeed = createCommunityFeedSession(getCommunityFeed);

  // The sample's translation, so cards name books the way its reader does.
  const translationBooks =
    signal<TodayManager["lastTranslationBooks"]["value"]>(null);
  let disposed = false;
  const booksLoad = screen.today
    .getTranslationBooks(passage.translation)
    .then((books) => {
      if (!disposed) translationBooks.value = { books: books.books };
    })
    .catch(() => {
      // Book ids stand in for names; the rest of Today still shows.
    });

  const loads: Promise<unknown>[] = [booksLoad];
  let verseAsked!: () => void;
  const verseAskedFor = new Promise<void>((resolve) => {
    verseAsked = resolve;
  });

  // Today draws no sections, so asks for no verse, while the branding may
  // still change: a page another build rendered checks its copy again.
  let brandingSettled!: () => void;
  const brandingSettles = new Promise<void>((resolve) => {
    brandingSettled = resolve;
  });
  const disposeBrandingWatch = effect(() => {
    if (!screen.customizationPending.value) brandingSettled();
  });

  const today: TodayManager = {
    ...screen.today,
    getVerseOfTheDay: (date, translationId) => {
      const load = screen.today.getVerseOfTheDay(date, translationId);
      loads.push(load);
      verseAsked();
      return load;
    },
    readingHistory: signal({
      status: "ready",
      lastReading: { bookId: passage.book, chapter: passage.chapter },
    }),
    communityMembers: signal(members),
    getCommunityFeed,
    communityFeed,
    friendReaders: signal<Friend[]>(
      members.slice(1).map((userId, index) => ({
        userId,
        name: copy.friendNames[index]!,
        pictureUrl: null,
      }))
    ),
    lastTranslationBooks: translationBooks,
    lastTranslationId: signal(passage.translation),
    bookNames: computed(
      () =>
        new Map(
          (translationBooks.value?.books ?? []).map((book) => [
            book.id,
            book.name,
          ])
        )
    ),
    translationBooksMap: computed(
      () =>
        new Map(
          (translationBooks.value?.books ?? []).map((book) => [book.id, book])
        )
    ),
    getDefaultTranslation: () => passage.translation,
    getReadingHistoryEvents: async (recordName, startTime, endTime) =>
      (eventsByReader.get(recordName) ?? []).filter(
        (event) => event.start >= startTime && event.start <= endTime
      ),
    // The app's own Today keeps its scroll position; this one has none.
    rememberScrollPosition: () => {},
    trackScrollPosition: () => {},
    returnScrollPosition: () => undefined,
  };

  const profile: UserProfile = { name: copy.readerName };
  const login: TodayLogin = {
    userId: signal(SHOWCASE_DEMO_READER_ID),
    profile: signal(profile),
    cachedProfile: signal(profile),
  };

  const bookmarks: BookmarkStripItem[] = [
    { bookId: passage.book, chapterNumber: passage.chapter, colorId: "orange" },
    {
      bookId: otherBook(passage.book, "PSA", "ISA"),
      chapterNumber: 23,
      colorId: "blue",
    },
    {
      bookId: otherBook(passage.book, "JHN", "LUK"),
      chapterNumber: 15,
      colorId: "green",
    },
  ].map((bookmark, index) => ({
    ...bookmark,
    id: `showcase-demo-bookmark-${index}`,
    name: copy.bookmarkNames[index]!,
    translationId: passage.translation,
  }));

  // Read once, whether the section or `whenLoaded` asks first.
  let featuredLoad: Promise<void> | null = null;
  const loadFeatured = () => (featuredLoad ??= screen.featured.load());

  return {
    props: {
      ...screen,
      featured: { entries: screen.featured.entries, load: loadFeatured },
      onOpenFeatured: options.onOpenFeatured,
      today,
      login,
      bookmarks: signal(bookmarks),
      onOpenPassage: options.onOpenPassage,
      // The demo's people have no profiles to open, and Today can't be left.
      onOpenProfile: undefined,
      onClose: undefined,
      // The bell would show, and open, the visitor's own notifications.
      notifications: undefined,
      onOpenBookSelector: () =>
        options.onOpenPassage({
          bookId: passage.book,
          chapter: passage.chapter,
        }),
      onTakeTour: () => {},
      // The showcase page has its own way to claim the sample.
      onClaimSample: undefined,
      church: { ...screen.church, ...options.church },
    },
    whenLoaded: async () => {
      await brandingSettles;
      const layout = resolveTodayLayout(
        screen.customization.peek()?.todayLayout
      );
      const shows = (type: PersonalTodaySectionType) =>
        layout.some((entry) => entry.type === type && !entry.hidden);
      if (shows("seedBibleFeatured")) loads.push(loadFeatured());
      if (shows("verseOfTheDay")) await verseAskedFor;
      await Promise.allSettled(loads);
    },
    dispose: () => {
      disposed = true;
      disposeBrandingWatch();
      communityFeed.dispose();
    },
  };
}
