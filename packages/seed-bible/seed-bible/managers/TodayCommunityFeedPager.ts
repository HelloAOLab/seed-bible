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

const DAY_SECONDS = 24 * 60 * 60;

export type GetCommunityFeed = (
  span: Timespan,
  options: CommunityFeedOptions
) => Promise<CommunityFeedItem[]>;

export interface CommunityFeedPager {
  /**
   * The recent rows, shown without asking: everything since local midnight
   * two days back, so they always cover at least the last 48 hours and never
   * cut a day in half (a reader's day is one row; splitting it at an exact
   * hour would give that day two rows). Fills in as each member's activity
   * arrives.
   */
  recent: ReadonlySignal<CommunityFeedItem[]>;
  /** Older rows loaded so far, newest first. */
  older: ReadonlySignal<CommunityFeedItem[]>;
  /** True until every member's recent activity has arrived. */
  loadingRecent: ReadonlySignal<boolean>;
  /** True while older rows are being fetched. */
  loadingOlder: ReadonlySignal<boolean>;
  /**
   * False once a whole year comes back without any activity, which is taken
   * as the start of the community's history.
   */
  mayHaveOlder: ReadonlySignal<boolean>;
  /**
   * Fetches older years until at least `count` older rows pass `accept`, or
   * the history runs out. Calls queue rather than overlap.
   */
  loadOlder: (
    count: number,
    accept: (item: CommunityFeedItem) => boolean
  ) => Promise<void>;
  /**
   * Asks again for everything loaded so far, for a feed being shown again
   * after a while: the recent rows, and the older stretch "See more" reached.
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
 */
export function createCommunityFeedPager(
  getCommunityFeed: GetCommunityFeed,
  now: Date = new Date()
): CommunityFeedPager {
  const nowSeconds = Math.floor(now.getTime() / 1000);
  const recentFrom = startOfLocalDay(nowSeconds - 2 * DAY_SECONDS);

  const recent = signal<CommunityFeedItem[]>([]);
  const older = signal<CommunityFeedItem[]>([]);
  const loadingRecent = signal(true);
  const loadingOlder = signal(false);
  const mayHaveOlder = signal(true);
  let disposed = false;
  let refreshing = false;
  let refreshingOlder = false;
  // Everything before this instant is still unfetched.
  let olderBoundary = recentFrom;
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
      if (!disposed) recent.value = items;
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

  const fetchOlderYear = async (): Promise<boolean> => {
    const from = yearBefore(olderBoundary);
    const items = await getCommunityFeed(
      { from, to: olderBoundary - 1 },
      { crossedPaths: false }
    );
    if (disposed) return false;
    olderBoundary = from;
    if (items.length === 0) {
      mayHaveOlder.value = false;
      return false;
    }
    older.value = [...older.value, ...items];
    return true;
  };

  const loadOlder: CommunityFeedPager["loadOlder"] = (count, accept) => {
    queue = queue.then(async () => {
      if (disposed) return;
      loadingOlder.value = true;
      try {
        while (
          !disposed &&
          mayHaveOlder.value &&
          older.value.filter(accept).length < count
        ) {
          if (!(await fetchOlderYear())) break;
        }
      } catch (error: unknown) {
        // Left retryable: the next "See more" asks for the same year again.
        reportFailure(
          "[CommunityFeedPager] Could not load older activity",
          error
        );
      } finally {
        if (!disposed) loadingOlder.value = false;
      }
    });
    return queue;
  };

  // The first older year is fetched up front, so "See more" only shows when
  // there is something to see and its first click answers at once.
  void loadOlder(1, () => true);

  const refresh: CommunityFeedPager["refresh"] = (later = new Date()) => {
    const laterSeconds = Math.floor(later.getTime() / 1000);
    if (startOfLocalDay(laterSeconds - 2 * DAY_SECONDS) !== recentFrom) {
      return false;
    }
    // The first load, or a refresh, is already bringing fresh rows.
    if (disposed || loadingRecent.peek() || refreshing) return true;
    refreshing = true;
    // Strict: a friend whose read fails would otherwise come back with no
    // rows, and replace the ones on screen with a feed missing them.
    getCommunityFeed(
      { from: recentFrom, to: laterSeconds },
      { crossedPaths: true, strict: true }
    )
      .then((items) => {
        if (!disposed) recent.value = items;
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
      });
    if (olderBoundary === recentFrom && mayHaveOlder.peek()) {
      // The look-ahead that decides whether "See more" shows never finished
      // (Today closed before it could), so it's run again rather than leave
      // the link up for a feed that may have nothing older.
      void loadOlder(1, () => true);
    } else {
      refreshOlder();
    }
    return true;
  };

  // One fetch for the whole older stretch loaded so far: a friend's notes are
  // read once for all time anyway, and the recent refresh has just asked for
  // them again, so this mostly adds the older years' reading history. In the
  // queue, after any "See more" already under way, so the stretch it asks
  // for is the one whose rows it replaces.
  const refreshOlder = () => {
    if (refreshingOlder) return;
    refreshingOlder = true;
    queue = queue.then(async () => {
      try {
        if (disposed || olderBoundary >= recentFrom) return;
        const items = await getCommunityFeed(
          { from: olderBoundary, to: recentFrom - 1 },
          { crossedPaths: false, strict: true }
        );
        if (!disposed) older.value = items;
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
