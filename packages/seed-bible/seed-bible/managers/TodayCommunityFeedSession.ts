import {
  effect,
  signal,
  type ReadonlySignal,
  type Signal,
} from "@preact/signals";
import type {
  CommunityFeedItem,
  CommunityFeedKind,
} from "./TodayCommunityFeed";
import {
  createCommunityFeedPager,
  FEED_MIN_ROWS,
  MAX_UNASKED_YEARS,
  type CommunityFeedPager,
  type GetCommunityFeed,
} from "./TodayCommunityFeedPager";
import type { Timespan } from "./TodayReadingHistory";
import { SkippedFriendRead } from "./friendContentFreshness";

/** The history view's rows, and the window and people they were read for. */
export type CommunityFeedHistory = {
  status: "loading" | "ready";
  items: CommunityFeedItem[];
  span?: Timespan;
  membersKey?: string;
};

/**
 * Today's community feed as the reader left it: the rows, how far "See more"
 * reached, the kind pill, and whether History was open on which day. Kept by
 * `TodayManager` rather than the card, which is gone while Today is closed,
 * so coming back (say with Back, from a note opened in the feed) shows the
 * same rows at once instead of starting over.
 */
export interface CommunityFeedSession {
  pager: ReadonlySignal<CommunityFeedPager | null>;
  /**
   * How many older rows "See more" has revealed, counted after `kind`, on top
   * of any shown to reach `FEED_MIN_ROWS`.
   */
  olderShown: Signal<number>;
  kind: Signal<CommunityFeedKind>;
  historyOpen: Signal<boolean>;
  /** Year the timeline shows while no day is picked. */
  year: Signal<number>;
  /** The day picked in the timeline, if any. */
  timespan: Signal<Timespan | undefined>;
  history: ReadonlySignal<CommunityFeedHistory>;
  /**
   * Shows the recent rows for `members`. The ones already loaded for the same
   * people stay up and are refreshed quietly; anyone else gets a fresh start.
   */
  showRecent: (members: readonly string[]) => void;
  /**
   * Loads the history view's rows for `span`. Rows already loaded for the
   * same window and people stay up and are refreshed quietly; otherwise the
   * previous rows stay up while the new ones arrive. Returns a function that
   * drops the result, for when the view moves on first.
   */
  showHistory: (span: Timespan, members: readonly string[]) => () => void;
  /**
   * Forgets everything kept for an earlier signed-in user, `null` for signed
   * out: their rows, and whether History was open on which day. Nothing of
   * one account's community shows for the next, on a shared device or when
   * another tab signs in as someone else. Does nothing for the same user.
   */
  resetFor: (userId: string | null) => void;
  /**
   * Marks the feed as on screen, for as long as the returned function hasn't
   * been called. The COMMUNITY card calls it while it's mounted, which is on
   * the Today page and in the Today layout editor's preview alike.
   */
  beginShowing: () => () => void;
  /** Whether a COMMUNITY card is on screen to show what's read. */
  isShowing: () => boolean;
  dispose: () => void;
}

/** Whether a row belongs under the selected kind pill. */
export function kindFilter(
  kind: CommunityFeedKind
): (item: CommunityFeedItem) => boolean {
  if (kind === "notes") return (item) => item.type === "note";
  if (kind === "reading") return (item) => item.type !== "note";
  return () => true;
}

/** How many older rows it takes to bring the recent ones to the minimum. */
export function missingRows(
  recent: readonly CommunityFeedItem[],
  accept: (item: CommunityFeedItem) => boolean
): number {
  return Math.max(0, FEED_MIN_ROWS - recent.filter(accept).length);
}

const keyOf = (members: readonly string[]) => members.join("\u0000");

export function createCommunityFeedSession(
  getCommunityFeed: GetCommunityFeed
): CommunityFeedSession {
  const pager = signal<CommunityFeedPager | null>(null);
  const olderShown = signal(0);
  const kind = signal<CommunityFeedKind>("all");
  const historyOpen = signal(false);
  const year = signal(new Date().getFullYear());
  const timespan = signal<Timespan | undefined>(undefined);
  const history = signal<CommunityFeedHistory>({
    status: "loading",
    items: [],
  });
  let pagerKey: string | null = null;
  // Whose community all of the above is. Undefined until something is shown.
  let owner: string | null | undefined;
  const showing = signal(0);

  const isShowing = () => showing.peek() > 0;

  // A quiet two weeks is topped up with older rows, once the recent ones have
  // loaded in full: until then the gap isn't known. One row more than is
  // shown, so "See more" is offered only for a row that's there. Notes need
  // nothing fetched; the pager has them all.
  const disposeTopUp = effect(() => {
    const current = pager.value;
    if (showing.value === 0 || historyOpen.value || !current) return;
    if (!current.recentLoaded.value || kind.value === "notes") return;
    const toppedUpKind = kind.value;
    const accept = kindFilter(toppedUpKind);
    const missing = missingRows(current.recent.value, accept);
    // Dropped once another kind is picked, or its remaining years would hold
    // up whatever that kind needs. Picking this one again starts a new one.
    void current.loadOlder(
      missing + 1,
      accept,
      MAX_UNASKED_YEARS,
      () => kind.peek() === toppedUpKind
    );
  });

  const resetFor = (userId: string | null) => {
    if (owner === userId) return;
    owner = userId;
    pager.peek()?.dispose();
    pager.value = null;
    pagerKey = null;
    olderShown.value = 0;
    kind.value = "all";
    historyOpen.value = false;
    year.value = new Date().getFullYear();
    timespan.value = undefined;
    history.value = { status: "loading", items: [] };
  };

  // The member list leads with the signed-in user. Checked here as well as by
  // whoever watches the sign-in, since which of them hears of a new account
  // first isn't fixed; whichever does, the other finds nothing to reset.
  const ownerOf = (members: readonly string[]) => members[0] ?? null;

  const showRecent = (members: readonly string[]) => {
    resetFor(ownerOf(members));
    const key = keyOf(members);
    const current = pager.peek();
    if (current && key === pagerKey && current.refresh()) {
      return;
    }
    current?.dispose();
    pagerKey = key;
    pager.value = createCommunityFeedPager(
      getCommunityFeed,
      new Date(),
      isShowing
    );
    olderShown.value = 0;
  };

  const showHistory = (span: Timespan, members: readonly string[]) => {
    const key = keyOf(members);
    // A new account's history starts closed; this view has nothing to show.
    resetFor(ownerOf(members));
    if (!historyOpen.peek()) return () => {};
    const current = history.peek();
    const quiet =
      current.status === "ready" &&
      current.membersKey === key &&
      current.span?.from === span.from &&
      current.span?.to === span.to;
    let cancelled = false;
    if (!quiet) {
      // The previous rows stay up while the next span loads: a blank card for
      // every day clicked reads as "nothing here" when it isn't.
      history.value = { status: "loading", items: current.items };
    }
    getCommunityFeed(span, {
      crossedPaths: false,
      // A quiet refresh swaps its rows in once they're all there, so the ones
      // on screen don't thin out while friends' are still on their way.
      ...(quiet
        ? {}
        : {
            onProgress: (items: CommunityFeedItem[]) => {
              if (!cancelled) history.value = { status: "loading", items };
            },
          }),
    })
      .then((items) => {
        if (!cancelled) {
          history.value = { status: "ready", items, span, membersKey: key };
        }
      })
      .catch((error: unknown) => {
        // Skipped because no card is showing the feed any more: not a day
        // with nothing in it. What's there stays, for the next showing to
        // ask again.
        if (error instanceof SkippedFriendRead) return;
        console.error("[CommunityFeed] Could not load the history view", error);
        if (!cancelled && !quiet) {
          history.value = { status: "ready", items: [], span, membersKey: key };
        }
      });
    return () => {
      cancelled = true;
    };
  };

  return {
    pager,
    olderShown,
    kind,
    historyOpen,
    year,
    timespan,
    history,
    showRecent,
    showHistory,
    resetFor,
    beginShowing: () => {
      showing.value = showing.peek() + 1;
      let ended = false;
      return () => {
        if (ended) return;
        ended = true;
        showing.value = showing.peek() - 1;
      };
    },
    isShowing,
    dispose: () => {
      disposeTopUp();
      pager.peek()?.dispose();
      pager.value = null;
    },
  };
}
