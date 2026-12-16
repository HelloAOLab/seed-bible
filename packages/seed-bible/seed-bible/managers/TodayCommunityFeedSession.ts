import { signal, type ReadonlySignal, type Signal } from "@preact/signals";
import type {
  CommunityFeedItem,
  CommunityFeedKind,
} from "./TodayCommunityFeed";
import {
  createCommunityFeedPager,
  type CommunityFeedPager,
  type GetCommunityFeed,
} from "./TodayCommunityFeedPager";
import type { Timespan } from "./TodayReadingHistory";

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
  /** How many older rows "See more" has revealed, counted after `kind`. */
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
  dispose: () => void;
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

  const showRecent = (members: readonly string[]) => {
    const key = keyOf(members);
    const current = pager.peek();
    if (current && key === pagerKey && current.refresh()) {
      return;
    }
    current?.dispose();
    pagerKey = key;
    pager.value = createCommunityFeedPager(getCommunityFeed);
    olderShown.value = 0;
  };

  const showHistory = (span: Timespan, members: readonly string[]) => {
    const key = keyOf(members);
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
    dispose: () => {
      pager.peek()?.dispose();
      pager.value = null;
    },
  };
}
