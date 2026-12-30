import { signal, type ReadonlySignal } from "@preact/signals";
import type {
  CommunityFeedItem,
  CommunityFeedOptions,
} from "./TodayCommunityFeed";
import { startOfLocalDay } from "./TodayCommunityFeed";
import type { Timespan } from "./TodayReadingHistory";
import { SkippedFriendRead } from "./friendContentFreshness";

/**
 * Logs a load that failed, unless it was only skipped because the feed left
 * the screen: nothing went wrong, and it's asked for again on return.
 */
function reportFailure(message: string, error: unknown): void {
  if (!(error instanceof SkippedFriendRead)) console.error(message, error);
}

/** How many more rows each "See more" adds. */
export const FEED_PAGE_SIZE = 8;

/**
 * The fewest rows the feed shows without being asked, as long as there is
 * that much activity: a quiet recent window is topped up with older rows.
 */
export const FEED_MIN_ROWS = 8;

/** How many days back the recent rows reach. */
const RECENT_DAYS = 14;

/**
 * How many years in a row without any activity are taken as the start of the
 * community's history. More than one, so a community coming back after a long
 * break still finds what it did before.
 */
const MAX_EMPTY_YEARS = 2;

/**
 * How many years back the feed looks without being asked. Each one reads every
 * member's reading history, so going further is left to "See more".
 */
export const MAX_UNASKED_YEARS = 3;

const DAY_SECONDS = 24 * 60 * 60;

export type GetCommunityFeed = (
  span: Timespan,
  options: CommunityFeedOptions
) => Promise<CommunityFeedItem[]>;

export interface CommunityFeedPager {
  /**
   * The recent rows, shown without asking: everything since local midnight
   * two weeks back, so they always cover at least the last 14 days and never
   * cut a day in half (a reader's day is one row; splitting it at an exact
   * hour would give that day two rows). Fills in as each member's activity
   * arrives.
   */
  recent: ReadonlySignal<CommunityFeedItem[]>;
  /** Older rows loaded so far, newest first. */
  older: ReadonlySignal<CommunityFeedItem[]>;
  /**
   * Every note older than the recent rows, newest first. Kept apart from
   * `older` because all of a member's notes are read at once anyway: the
   * Notes view needn't go back through years of reading to find them.
   */
  olderNotes: ReadonlySignal<CommunityFeedItem[]>;
  /** True until `olderNotes` has first been filled in, or failed to. */
  loadingOlderNotes: ReadonlySignal<boolean>;
  /**
   * True once the recent rows have loaded in full. Stays false when the load
   * failed or was skipped, where few rows doesn't mean little activity.
   */
  recentLoaded: ReadonlySignal<boolean>;
  /** True until every member's recent activity has arrived. */
  loadingRecent: ReadonlySignal<boolean>;
  /** True while older rows are being fetched, or waiting their turn to be. */
  loadingOlder: ReadonlySignal<boolean>;
  /**
   * False once `MAX_EMPTY_YEARS` in a row come back without any activity and
   * no older note is known of, which is taken as the start of the community's
   * history. True again if a refresh then finds an older note.
   */
  mayHaveOlder: ReadonlySignal<boolean>;
  /**
   * Fetches older years until at least `count` older rows pass `accept`, or
   * the history runs out. Goes no further back than `maxYears` in all, and
   * stops between years once the feed, or by `stillWanted` this load, is no
   * longer wanted. Calls queue rather than overlap.
   */
  loadOlder: (
    count: number,
    accept: (item: CommunityFeedItem) => boolean,
    maxYears?: number,
    stillWanted?: () => boolean
  ) => Promise<void>;
  /**
   * Asks again for everything loaded so far, for a feed being shown again
   * after a while: the recent rows, and the older years "See more" fetched.
   * The rows already there stay until the new ones have all arrived, then
   * are replaced in one go, so nothing blinks out meanwhile. False when the
   * recent window has moved on to a new day since the pager was made: the
   * older years no longer line up with it, so the caller starts afresh.
   */
  refresh: (now?: Date) => boolean;
  /** Drops results still in flight, for a pager that has been replaced. */
  dispose: () => void;
}

/** The local midnight one calendar year before `seconds` (itself a midnight). */
function yearBefore(seconds: number): number {
  const date = new Date(seconds * 1000);
  date.setFullYear(date.getFullYear() - 1);
  return startOfLocalDay(Math.floor(date.getTime() / 1000));
}

/**
 * The community feed as the Today screen shows it by default: the recent rows
 * up front, then older activity a year at a time as the reader asks for more.
 * Crossed paths are grouped only in the recent rows, where "you both read
 * this" means you read it around the same time; in older years it would pair
 * readings months apart.
 *
 * `isWanted` says whether the feed is still on screen; older years aren't
 * fetched while it isn't.
 */
export function createCommunityFeedPager(
  getCommunityFeed: GetCommunityFeed,
  now: Date = new Date(),
  isWanted: () => boolean = () => true
): CommunityFeedPager {
  const nowSeconds = Math.floor(now.getTime() / 1000);
  const recentFrom = startOfLocalDay(nowSeconds - RECENT_DAYS * DAY_SECONDS);

  const recent = signal<CommunityFeedItem[]>([]);
  const older = signal<CommunityFeedItem[]>([]);
  const olderNotes = signal<CommunityFeedItem[]>([]);
  const loadingOlderNotes = signal(true);
  const recentLoaded = signal(false);
  const loadingRecent = signal(true);
  const loadingOlder = signal(false);
  const mayHaveOlder = signal(true);
  let disposed = false;
  let refreshing = false;
  let refreshingOlder = false;
  // Everything before this instant is still unfetched.
  let olderBoundary = recentFrom;
  // The older stretches fetched so far, newest first. Years that follow on
  // from each other are one stretch; a skipped gap starts another.
  const olderSpans: Timespan[] = [];
  let yearsLoaded = 0;
  let emptyYears = 0;
  // Calls to `loadOlder` that had something to fetch and haven't finished.
  let pendingLoads = 0;
  let queue: Promise<void> = Promise.resolve();

  getCommunityFeed(
    { from: recentFrom, to: nowSeconds },
    {
      crossedPaths: true,
      onProgress: (items) => {
        if (!disposed) recent.value = items;
      },
    }
  )
    .then((items) => {
      if (disposed) return;
      recent.value = items;
      recentLoaded.value = true;
    })
    .catch((error: unknown) => {
      // Whatever arrived before it failed stays up; a refresh asks again.
      reportFailure(
        "[CommunityFeedPager] Could not load recent activity",
        error
      );
    })
    .finally(() => {
      if (!disposed) loadingRecent.value = false;
    });

  const readOlderNotes = async (): Promise<void> => {
    try {
      const items = await getCommunityFeed(
        { from: 0, to: recentFrom - 1 },
        { crossedPaths: false, notesOnly: true }
      );
      if (disposed) return;
      olderNotes.value = items;
      // The history may have been taken to end only because these notes
      // couldn't be read at the time, which an offline read doesn't report.
      if (items.some((note) => note.time < olderBoundary)) {
        mayHaveOlder.value = true;
      }
    } catch (error: unknown) {
      // The notes already there stand; the next refresh tries again.
      reportFailure("[CommunityFeedPager] Could not load older notes", error);
    } finally {
      if (!disposed) loadingOlderNotes.value = false;
    }
  };
  let olderNotesRead = readOlderNotes();

  const fetchOlderYear = async (): Promise<void> => {
    const from = yearBefore(olderBoundary);
    const items = await getCommunityFeed(
      { from, to: olderBoundary - 1 },
      { crossedPaths: false }
    );
    if (disposed) return;
    yearsLoaded++;
    const lastSpan = olderSpans.at(-1);
    if (lastSpan?.from === olderBoundary) lastSpan.from = from;
    else olderSpans.push({ from, to: olderBoundary - 1 });
    olderBoundary = from;
    if (items.length > 0) {
      emptyYears = 0;
      older.value = [...older.value, ...items];
      return;
    }
    emptyYears++;
    if (emptyYears < MAX_EMPTY_YEARS) return;

    await olderNotesRead;
    if (disposed) return;
    const nextNote = olderNotes.value.find((note) => note.time < from);
    if (!nextNote) {
      mayHaveOlder.value = false;
      return;
    }
    // Skips the rest of the gap, to the midnight after that note. 26 hours on
    // rather than 24, to be past it even on the long day clocks go back.
    olderBoundary = Math.min(
      from,
      startOfLocalDay(nextNote.time + 26 * 60 * 60)
    );
  };

  const loadOlder: CommunityFeedPager["loadOlder"] = (
    count,
    accept,
    maxYears = Infinity,
    stillWanted = () => true
  ) => {
    // Peeks, as callers may be inside an effect.
    const needsMore = () =>
      !disposed &&
      isWanted() &&
      stillWanted() &&
      mayHaveOlder.peek() &&
      yearsLoaded < maxYears &&
      older.peek().filter(accept).length < count;
    // Said as soon as it's queued: behind a refresh, its turn can be seconds
    // away, and the feed would look finished until then. Not when there's
    // already enough, or "See more" would blink out on every return to Today.
    const pending = needsMore();
    if (pending) {
      pendingLoads++;
      loadingOlder.value = true;
    }
    queue = queue.then(async () => {
      if (disposed) return;
      loadingOlder.value = true;
      try {
        while (needsMore()) await fetchOlderYear();
      } catch (error: unknown) {
        // Left retryable: the next "See more" asks for the same year again.
        reportFailure(
          "[CommunityFeedPager] Could not load older activity",
          error
        );
      } finally {
        if (pending) pendingLoads--;
        if (!disposed) loadingOlder.value = pendingLoads > 0;
      }
    });
    return queue;
  };

  // The first older year is fetched up front, so "See more" only shows when
  // there is something to see and its first click answers at once.
  void loadOlder(1, () => true, MAX_UNASKED_YEARS);

  const refresh: CommunityFeedPager["refresh"] = (later = new Date()) => {
    const laterSeconds = Math.floor(later.getTime() / 1000);
    if (
      startOfLocalDay(laterSeconds - RECENT_DAYS * DAY_SECONDS) !== recentFrom
    ) {
      return false;
    }
    // The first load, or a refresh, is already bringing fresh rows.
    if (disposed || loadingRecent.peek() || refreshing) return true;
    refreshing = true;
    // Nothing was ever loaded in full, so this is still the first load.
    if (!recentLoaded.peek()) loadingRecent.value = true;
    getCommunityFeed(
      { from: recentFrom, to: laterSeconds },
      { crossedPaths: true }
    )
      .then((items) => {
        if (disposed) return;
        recent.value = items;
        recentLoaded.value = true;
      })
      .catch((error: unknown) => {
        // The rows already shown stand; the next refresh tries again.
        reportFailure(
          "[CommunityFeedPager] Could not refresh recent activity",
          error
        );
      })
      .finally(() => {
        refreshing = false;
        if (!disposed) loadingRecent.value = false;
      });
    olderNotesRead = readOlderNotes();
    if (olderBoundary === recentFrom && mayHaveOlder.peek()) {
      // The look-ahead that decides whether "See more" shows never finished
      // (Today closed before it could), so it's run again rather than leave
      // the link up for a feed that may have nothing older.
      void loadOlder(1, () => true, MAX_UNASKED_YEARS);
    } else {
      refreshOlder();
    }
    return true;
  };

  // One fetch for each older stretch loaded so far: a friend's notes are read
  // once for all time anyway, and the recent refresh has just asked for them
  // again, so this mostly adds the older years' reading history. A gap that
  // was skipped stays skipped, or its reading would turn up only on coming
  // back, at the cost of a read per member for every year of it. In the
  // queue, after any "See more" already under way, so the stretches it asks
  // for are the ones whose rows it replaces.
  const refreshOlder = () => {
    if (refreshingOlder) return;
    refreshingOlder = true;
    queue = queue.then(async () => {
      try {
        if (disposed || olderSpans.length === 0) return;
        const stretches = await Promise.all(
          olderSpans.map((span) =>
            getCommunityFeed({ ...span }, { crossedPaths: false })
          )
        );
        if (!disposed) older.value = stretches.flat();
      } catch (error: unknown) {
        // The rows already shown stand; the next refresh tries again.
        reportFailure(
          "[CommunityFeedPager] Could not refresh older activity",
          error
        );
      } finally {
        refreshingOlder = false;
      }
    });
  };

  return {
    recent,
    older,
    olderNotes,
    loadingOlderNotes,
    recentLoaded,
    loadingRecent,
    loadingOlder,
    mayHaveOlder,
    loadOlder,
    refresh,
    dispose: () => {
      disposed = true;
    },
  };
}
