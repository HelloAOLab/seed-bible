import {
  createCommunityFeedPager,
  type GetCommunityFeed,
} from "@packages/seed-bible/seed-bible/managers/TodayCommunityFeedPager";
import type { CommunityFeedItem } from "@packages/seed-bible/seed-bible/managers/TodayCommunityFeed";
import type { Timespan } from "@packages/seed-bible/seed-bible/managers/TodayReadingHistory";
import { SkippedFriendRead } from "@packages/seed-bible/seed-bible/managers/friendContentFreshness";

/** A Sunday evening, local time. */
const NOW = new Date(2026, 4, 17, 18, 0, 0);
const NOW_SECONDS = Math.floor(NOW.getTime() / 1000);

const localMidnight = (year: number, month: number, day: number) =>
  Math.floor(new Date(year, month, day).getTime() / 1000);

/** Local midnight two weeks before NOW: the start of the recent rows. */
const RECENT_FROM = localMidnight(2026, 4, 3);
const RECENT: Timespan = { from: RECENT_FROM, to: NOW_SECONDS };
/** The older years, newest first, each ending where the next one begins. */
const YEAR_1: Timespan = {
  from: localMidnight(2025, 4, 3),
  to: RECENT_FROM - 1,
};
const YEAR_2: Timespan = {
  from: localMidnight(2024, 4, 3),
  to: YEAR_1.from - 1,
};
const YEAR_3: Timespan = {
  from: localMidnight(2023, 4, 3),
  to: YEAR_2.from - 1,
};

function reading(id: string, time: number): CommunityFeedItem {
  return {
    type: "reading",
    id,
    userId: "me",
    bookId: "JHN",
    chapters: [1],
    time,
  };
}

function note(id: string, time: number): CommunityFeedItem {
  return {
    type: "note",
    id,
    userId: "me",
    bookId: "JHN",
    chapter: 1,
    translationId: null,
    verses: [1],
    html: "<p>note</p>",
    isReply: false,
    time,
  };
}

function rows(prefix: string, count: number, time: number) {
  return Array.from({ length: count }, (_, i) =>
    reading(`${prefix}:${i}`, time - i)
  );
}

/**
 * Stands in for the manager's feed query: answers each span from `bySpan`,
 * keyed by its start, and nothing for a span it doesn't know.
 */
function feedBySpan(bySpan: Map<number, CommunityFeedItem[]>) {
  return vi.fn<GetCommunityFeed>(async (span) => bySpan.get(span.from) ?? []);
}

const ids = (items: CommunityFeedItem[]) => items.map((item) => item.id);

async function settle(pager: {
  loadingRecent: { value: boolean };
  loadingOlder: { value: boolean };
}) {
  await vi.waitFor(() => {
    expect(pager.loadingRecent.value).toBe(false);
    expect(pager.loadingOlder.value).toBe(false);
  });
}

describe("createCommunityFeedPager", () => {
  it("loads everything since local midnight two weeks back, grouping crossed paths", async () => {
    const getFeed = feedBySpan(
      new Map([[RECENT.from, [reading("recent", NOW_SECONDS - 60)]]])
    );

    const pager = createCommunityFeedPager(getFeed, NOW);
    expect(pager.loadingRecent.value).toBe(true);
    await settle(pager);

    expect(getFeed).toHaveBeenCalledWith(
      RECENT,
      expect.objectContaining({ crossedPaths: true })
    );
    expect(ids(pager.recent.value)).toEqual(["recent"]);
  });

  describe("while a member's recent activity is still on its way", () => {
    /**
     * Answers the recent span with `early` straight away as progress, and
     * holds the whole feed (`early` plus `late`) until `finish` is called.
     */
    const heldRecentFeed = (
      early: CommunityFeedItem[],
      late: CommunityFeedItem[]
    ) => {
      let finish = () => {};
      const getFeed = vi.fn<GetCommunityFeed>(async (span, options) => {
        if (span.from !== RECENT.from) return [];
        options.onProgress?.(early);
        await new Promise<void>((resolve) => (finish = resolve));
        return [...late, ...early];
      });
      return { getFeed, finish: () => finish() };
    };

    it("shows what has arrived and still says it's loading", async () => {
      const { getFeed, finish } = heldRecentFeed(
        [reading("mine", NOW_SECONDS - 120)],
        [note("friend", NOW_SECONDS - 60)]
      );

      const pager = createCommunityFeedPager(getFeed, NOW);
      await vi.waitFor(() => expect(ids(pager.recent.value)).toEqual(["mine"]));
      expect(pager.loadingRecent.value).toBe(true);

      finish();
      await settle(pager);
      expect(ids(pager.recent.value)).toEqual(["friend", "mine"]);
    });

    it("ignores it once the pager has been replaced", () => {
      let report: (items: CommunityFeedItem[]) => void = () => {};
      const getFeed = vi.fn<GetCommunityFeed>((span, options) => {
        if (span.from === RECENT.from) {
          report = (items) => options.onProgress?.(items);
        }
        return new Promise(() => {});
      });
      const pager = createCommunityFeedPager(getFeed, NOW);

      pager.dispose();
      report([note("friend", NOW_SECONDS - 60)]);

      expect(pager.recent.value).toEqual([]);
    });
  });

  describe("refresh()", () => {
    const LATER = new Date(NOW.getTime() + 10 * 60 * 1000);
    const LATER_SECONDS = Math.floor(LATER.getTime() / 1000);

    it("keeps the rows shown until the fresh ones have all arrived", async () => {
      let finish: (items: CommunityFeedItem[]) => void = () => {};
      const getFeed = vi.fn<GetCommunityFeed>(async (span) => {
        if (span.from !== RECENT.from) return [];
        if (getFeed.mock.calls.length === 1) {
          return [reading("mine", NOW_SECONDS - 60)];
        }
        return new Promise((resolve) => (finish = resolve));
      });
      const pager = createCommunityFeedPager(getFeed, NOW);
      await settle(pager);

      expect(pager.refresh(LATER)).toBe(true);
      expect(getFeed).toHaveBeenCalledWith(
        { from: RECENT.from, to: LATER_SECONDS },
        { crossedPaths: true }
      );
      expect(ids(pager.recent.value)).toEqual(["mine"]);
      expect(pager.loadingRecent.value).toBe(false);

      finish([
        note("friend", LATER_SECONDS - 30),
        reading("mine", NOW_SECONDS - 60),
      ]);
      await vi.waitFor(() =>
        expect(ids(pager.recent.value)).toEqual(["friend", "mine"])
      );
    });

    it("keeps the rows shown when the refresh fails", async () => {
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      const getFeed = vi.fn<GetCommunityFeed>(async (span) => {
        if (span.from !== RECENT.from) return [];
        if (
          getFeed.mock.calls.filter(([s]) => s.from === RECENT.from).length > 1
        ) {
          throw new Error("offline");
        }
        return [reading("mine", NOW_SECONDS - 60)];
      });
      const pager = createCommunityFeedPager(getFeed, NOW);
      await settle(pager);

      pager.refresh(LATER);
      await vi.waitFor(() => expect(consoleError).toHaveBeenCalled());

      expect(ids(pager.recent.value)).toEqual(["mine"]);
      consoleError.mockRestore();
    });

    // The older stretch "See more" reached, from where it got to up to the
    // recent window, in one fetch.
    const olderStretch = (from: number) => ({ from, to: RECENT.from - 1 });

    it("refreshes the older rows 'See more' loaded, keeping them up until the fresh ones arrive", async () => {
      let finish: (items: CommunityFeedItem[]) => void = () => {};
      let olderCalls = 0;
      const getFeed = vi.fn<GetCommunityFeed>(async (span) => {
        if (span.from !== YEAR_1.from) return [];
        // With one year loaded, the stretch to refresh is that same year.
        olderCalls++;
        if (olderCalls === 1) {
          return [
            note("old-note", YEAR_1.to),
            reading("old-read", YEAR_1.to - 60),
          ];
        }
        return new Promise((resolve) => (finish = resolve));
      });
      const pager = createCommunityFeedPager(getFeed, NOW);
      await settle(pager);
      expect(ids(pager.older.value)).toEqual(["old-note", "old-read"]);

      pager.refresh(LATER);
      await vi.waitFor(() => expect(olderCalls).toBe(2));
      expect(getFeed).toHaveBeenLastCalledWith(olderStretch(YEAR_1.from), {
        crossedPaths: false,
      });
      expect(ids(pager.older.value)).toEqual(["old-note", "old-read"]);

      // The note was deleted meanwhile.
      finish([reading("old-read", YEAR_1.to - 60)]);
      await vi.waitFor(() =>
        expect(ids(pager.older.value)).toEqual(["old-read"])
      );
    });

    it("refreshes as far back as a 'See more' under way reaches", async () => {
      const getFeed = feedBySpan(
        new Map([
          [YEAR_1.from, rows("y1", 3, YEAR_1.to)],
          [YEAR_2.from, rows("y2", 3, YEAR_2.to)],
        ])
      );
      const pager = createCommunityFeedPager(getFeed, NOW);
      await settle(pager);

      const reachingBack = pager.loadOlder(5, () => true);
      pager.refresh(LATER);
      await reachingBack;
      await vi.waitFor(() =>
        expect(getFeed).toHaveBeenCalledWith(olderStretch(YEAR_2.from), {
          crossedPaths: false,
        })
      );
    });

    it("leaves out a gap that was skipped, so the older rows stay the same", async () => {
      const noteTime = localMidnight(2016, 6, 10) + 12 * 60 * 60;
      const activity = [
        reading("in-the-gap", localMidnight(2019, 6, 10)),
        note("ancient", noteTime),
      ];
      const getFeed = vi.fn<GetCommunityFeed>(async (span, options) =>
        activity.filter(
          (item) =>
            item.time >= span.from &&
            item.time <= span.to &&
            (!options.notesOnly || item.type === "note")
        )
      );
      const pager = createCommunityFeedPager(getFeed, NOW);
      await settle(pager);
      await pager.loadOlder(10, () => true);
      expect(ids(pager.older.value)).toEqual(["ancient"]);

      getFeed.mockClear();
      pager.refresh(LATER);
      // Queued behind the refresh, so it's done once this is.
      await pager.loadOlder(0, () => true);

      expect(ids(pager.older.value)).toEqual(["ancient"]);
      const refreshed = getFeed.mock.calls
        .filter(
          ([span, options]) => !options.notesOnly && span.to < RECENT_FROM
        )
        .map(([span]) => span);
      // The two empty years before the gap, then the years from the note back.
      expect(refreshed).toEqual([
        olderStretch(YEAR_2.from),
        {
          from: localMidnight(2013, 6, 11),
          to: localMidnight(2016, 6, 11) - 1,
        },
      ]);
    });

    it("keeps the older rows shown when their refresh fails", async () => {
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      let olderCalls = 0;
      const getFeed = vi.fn<GetCommunityFeed>(async (span) => {
        if (span.from !== YEAR_1.from) return [];
        olderCalls++;
        if (olderCalls === 1) return [note("old-note", YEAR_1.to)];
        throw new Error("offline");
      });
      const pager = createCommunityFeedPager(getFeed, NOW);
      await settle(pager);

      pager.refresh(LATER);
      await vi.waitFor(() => expect(consoleError).toHaveBeenCalled());

      expect(ids(pager.older.value)).toEqual(["old-note"]);
      consoleError.mockRestore();
    });

    // Left before the look-ahead finished, it can't say whether there's
    // anything older, so "See more" would stay up for a feed with nothing.
    it("runs the look-ahead again when it never finished", async () => {
      let lookAheads = 0;
      const getFeed = vi.fn<GetCommunityFeed>(async (span) => {
        if (span.from !== YEAR_1.from) return [];
        lookAheads++;
        if (lookAheads === 1) throw new SkippedFriendRead();
        return [];
      });
      const pager = createCommunityFeedPager(getFeed, NOW);
      await settle(pager);
      expect(pager.mayHaveOlder.value).toBe(true);

      pager.refresh(LATER);

      await vi.waitFor(() => expect(pager.mayHaveOlder.value).toBe(false));
      expect(lookAheads).toBe(2);
    });

    // Without the notes, two empty years look like the start of the history.
    it.each([
      {
        failure: "were skipped",
        readOlder: (): CommunityFeedItem[] => {
          throw new SkippedFriendRead();
        },
      },
      {
        failure: "came back empty offline",
        readOlder: (): CommunityFeedItem[] => [],
      },
    ])(
      "offers older rows again once it finds an old note whose first reads $failure",
      async ({ readOlder }) => {
        const noteTime = localMidnight(2016, 6, 10) + 12 * 60 * 60;
        let failing = true;
        const getFeed = vi.fn<GetCommunityFeed>(async (span, options) => {
          if (failing && !options.crossedPaths) return readOlder();
          return noteTime >= span.from && noteTime <= span.to
            ? [note("ancient", noteTime)]
            : [];
        });
        const pager = createCommunityFeedPager(getFeed, NOW);
        await settle(pager);
        failing = false;
        await pager.loadOlder(1, () => true);
        expect(pager.mayHaveOlder.value).toBe(false);

        pager.refresh(LATER);
        await vi.waitFor(() => expect(pager.mayHaveOlder.value).toBe(true));

        await pager.loadOlder(1, () => true);
        expect(ids(pager.older.value)).toEqual(["ancient"]);
      }
    );

    it("asks nothing more while the first load is still running", () => {
      const getFeed = vi.fn<GetCommunityFeed>(() => new Promise(() => {}));
      const pager = createCommunityFeedPager(getFeed, NOW);
      const calls = getFeed.mock.calls.length;

      expect(pager.refresh(LATER)).toBe(true);
      expect(getFeed.mock.calls.length).toBe(calls);
    });

    it("declines once the recent window has moved to a new day", async () => {
      const pager = createCommunityFeedPager(feedBySpan(new Map()), NOW);
      await settle(pager);

      expect(pager.refresh(new Date(2026, 4, 18, 9, 0, 0))).toBe(false);
    });
  });

  it("looks a year further back up front, without crossed paths", async () => {
    const getFeed = feedBySpan(
      new Map([[YEAR_1.from, [reading("older", YEAR_1.to)]]])
    );

    const pager = createCommunityFeedPager(getFeed, NOW);
    await settle(pager);

    expect(getFeed).toHaveBeenCalledWith(YEAR_1, { crossedPaths: false });
    expect(ids(pager.older.value)).toEqual(["older"]);
    expect(pager.mayHaveOlder.value).toBe(true);
  });

  it("says there is nothing older when no activity is found at all", async () => {
    const pager = createCommunityFeedPager(feedBySpan(new Map()), NOW);
    await settle(pager);

    expect(pager.older.value).toEqual([]);
    expect(pager.mayHaveOlder.value).toBe(false);
  });

  it("reaches back a year at a time until it has enough rows", async () => {
    const getFeed = feedBySpan(
      new Map([
        [YEAR_1.from, rows("y1", 3, YEAR_1.to)],
        [YEAR_2.from, rows("y2", 3, YEAR_2.to)],
        [YEAR_3.from, rows("y3", 3, YEAR_3.to)],
      ])
    );
    const pager = createCommunityFeedPager(getFeed, NOW);
    await settle(pager);

    await pager.loadOlder(5, () => true);

    expect(ids(pager.older.value)).toEqual([
      ...ids(rows("y1", 3, YEAR_1.to)),
      ...ids(rows("y2", 3, YEAR_2.to)),
    ]);
    expect(getFeed).not.toHaveBeenCalledWith(YEAR_3, expect.anything());
  });

  it("counts only the rows the caller accepts", async () => {
    const getFeed = feedBySpan(
      new Map([
        [YEAR_1.from, rows("y1", 4, YEAR_1.to)],
        [YEAR_2.from, [note("y2-note", YEAR_2.to)]],
      ])
    );
    const pager = createCommunityFeedPager(getFeed, NOW);
    await settle(pager);

    await pager.loadOlder(1, (item) => item.type === "note");

    expect(pager.older.value.filter((item) => item.type === "note")).toEqual([
      note("y2-note", YEAR_2.to),
    ]);
  });

  it("looks past a single empty year", async () => {
    const pager = createCommunityFeedPager(
      feedBySpan(new Map([[YEAR_2.from, [reading("old", YEAR_2.to)]]])),
      NOW
    );
    await settle(pager);

    expect(ids(pager.older.value)).toEqual(["old"]);
    expect(pager.mayHaveOlder.value).toBe(true);
  });

  it("skips a longer gap when there is a note on the far side of it", async () => {
    const noteTime = localMidnight(2016, 6, 10) + 12 * 60 * 60;
    const getFeed = vi.fn<GetCommunityFeed>(async (span) =>
      noteTime >= span.from && noteTime <= span.to
        ? [note("ancient", noteTime)]
        : []
    );
    const pager = createCommunityFeedPager(getFeed, NOW);
    await settle(pager);

    expect(ids(pager.older.value)).toEqual(["ancient"]);
    expect(ids(pager.olderNotes.value)).toEqual(["ancient"]);
  });

  it("goes back no further than the years it's given", async () => {
    const getFeed = vi.fn<GetCommunityFeed>(async (span, options) =>
      options.notesOnly ? [] : [reading(`r:${span.from}`, span.to)]
    );
    const pager = createCommunityFeedPager(getFeed, NOW);
    await settle(pager);

    await pager.loadOlder(50, () => true, 3);

    expect(pager.older.value).toHaveLength(3);
    expect(pager.mayHaveOlder.value).toBe(true);
  });

  it("stops at two empty years in a row rather than reaching back forever", async () => {
    const getFeed = feedBySpan(
      new Map([[YEAR_1.from, rows("y1", 2, YEAR_1.to)]])
    );
    const pager = createCommunityFeedPager(getFeed, NOW);
    await settle(pager);

    await pager.loadOlder(10, () => true);

    expect(pager.older.value).toHaveLength(2);
    expect(pager.mayHaveOlder.value).toBe(false);
    const yearsAsked = getFeed.mock.calls.filter(
      ([span, options]) => !options.notesOnly && span.to < RECENT_FROM
    );
    expect(yearsAsked).toHaveLength(3);
  });

  it("asks for the same year again after a failed fetch", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const getFeed = feedBySpan(
      new Map([[YEAR_1.from, rows("y1", 1, YEAR_1.to)]])
    );
    const pager = createCommunityFeedPager(getFeed, NOW);
    await settle(pager);
    getFeed.mockRejectedValueOnce(new Error("offline"));

    await pager.loadOlder(5, () => true);
    expect(pager.loadingOlder.value).toBe(false);
    expect(pager.mayHaveOlder.value).toBe(true);
    expect(consoleError).toHaveBeenCalled();

    await pager.loadOlder(5, () => true);
    const year2Calls = getFeed.mock.calls.filter(
      ([span]) => span.from === YEAR_2.from
    );
    expect(year2Calls).toHaveLength(2);
    consoleError.mockRestore();
  });

  // A friend's notes read is skipped when Today closes before its turn. The
  // pager is kept for coming back, so a year missing those notes mustn't be
  // taken as that year's activity, or "See more" would never show them.
  it("asks again, without a word, for a year whose friend reads were skipped", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    let skipping = true;
    const getFeed = vi.fn<GetCommunityFeed>(async (span) => {
      if (span.from !== YEAR_1.from) return [];
      if (skipping) throw new SkippedFriendRead();
      return [note("friend", YEAR_1.to)];
    });
    const pager = createCommunityFeedPager(getFeed, NOW);
    await settle(pager);

    expect(pager.older.value).toEqual([]);
    expect(pager.mayHaveOlder.value).toBe(true);
    expect(consoleError).not.toHaveBeenCalled();

    skipping = false;
    await pager.loadOlder(1, () => true);
    expect(ids(pager.older.value)).toEqual(["friend"]);
    consoleError.mockRestore();
  });

  it("shows no recent rows, not a crash, when the recent fetch fails", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const getFeed = vi.fn<GetCommunityFeed>(async (span) => {
      if (span.from === RECENT.from) throw new Error("offline");
      return [];
    });

    const pager = createCommunityFeedPager(getFeed, NOW);
    await settle(pager);

    expect(pager.recent.value).toEqual([]);
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it("drops results that arrive after it is disposed", async () => {
    let resolveRecent!: (items: CommunityFeedItem[]) => void;
    const getFeed = vi.fn<GetCommunityFeed>((span) =>
      span.from === RECENT.from
        ? new Promise((resolve) => {
            resolveRecent = resolve;
          })
        : Promise.resolve([])
    );
    const pager = createCommunityFeedPager(getFeed, NOW);

    pager.dispose();
    resolveRecent([reading("late", NOW_SECONDS)]);
    await Promise.resolve();
    await Promise.resolve();

    expect(pager.recent.value).toEqual([]);
  });
});
