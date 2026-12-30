import type { Mock } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { signal, type Signal } from "@preact/signals";
import {
  SocialSection,
  formatFeedTime,
} from "@packages/seed-bible/seed-bible/components/TodayPane/SocialSection";
import { TimeProvider } from "@packages/seed-bible/seed-bible/components/TodayPane/TimeContext";
import type { BibleTheme } from "@packages/seed-bible/seed-bible/managers/ThemeManager";
import type { UserProfile } from "@packages/seed-bible/seed-bible/managers/LoginManager";
import type {
  CommunityFeedItem,
  CommunityFeedOptions,
} from "@packages/seed-bible/seed-bible/managers/TodayCommunityFeed";
import type { Friend } from "@packages/seed-bible/seed-bible/managers/FriendsManager";
import type { TranslationBooks } from "@packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";
import { todayStub, loginStub } from "../../testUtils/todayStubs";
import { SkippedFriendRead } from "@packages/seed-bible/seed-bible/managers/friendContentFreshness";
import {
  createCommunityFeedSession,
  type CommunityFeedSession,
} from "@packages/seed-bible/seed-bible/managers/TodayCommunityFeedSession";
import { mockI18nState, mockTranslate } from "../../testUtils/mockI18n";
import { getUserAnimalVisual } from "@packages/seed-bible/seed-bible/managers/SessionsManager";
import { visualAnonymousLabel } from "@packages/seed-bible/seed-bible/managers/Utils";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../../testUtils/mockI18n");
  return mockI18nManager();
});

// The timeline hook reads TimeContext and fetches a year of history, so it is
// stood in for — the timeline has its own suite. Its component is stubbed too so
// these tests can assert only whether the section renders it.
vi.mock(
  "@packages/seed-bible/seed-bible/components/TodayPane/useReadingHistoryTimeline",
  () => ({
    useReadingHistoryTimeline: vi.fn(() => ({
      itemsData: [],
      timelineRef: { current: null },
      footer: {},
    })),
  })
);

/** The clock every test runs at: a Sunday evening, local time. */
const NOW = vi.hoisted(() => new Date(2026, 4, 17, 18, 0, 0));
const NOW_SECONDS = vi.hoisted(() => Math.floor(NOW.getTime() / 1000));
const HOUR = 60 * 60;
const DAY = 24 * HOUR;

const localMidnight = (year: number, month: number, day: number) =>
  Math.floor(new Date(year, month, day).getTime() / 1000);
/** Where the recent rows start: local midnight two weeks before `NOW`. */
const RECENT_FROM = localMidnight(2026, 4, 3);
/** Where each older year "See more" reaches into starts. */
const YEAR_1_FROM = localMidnight(2025, 4, 3);
const YEAR_2_FROM = localMidnight(2024, 4, 3);
const YEAR_3_FROM = localMidnight(2023, 4, 3);

/** The day a timeline click selects: the day before `NOW`. */
const SELECTED_DAY = vi.hoisted(() => {
  const day = new Date(NOW);
  day.setDate(day.getDate() - 1);
  day.setHours(0, 0, 0, 0);
  const from = Math.floor(day.getTime() / 1000);
  return { from, to: from + 24 * 60 * 60 - 1 };
});

// Clicking a day inside the timeline is the *only* thing that narrows the
// window while "all" is selected, so the stub exposes that one interaction
// rather than rendering an inert element. Its second button stands in for a
// click that clears the selection, which the real timeline does on
// `handleItemClick(null)`. Everything else about the timeline belongs to its
// own suite.
vi.mock(
  "@packages/seed-bible/seed-bible/components/ReadingHistoryTimeline/ReadingHistoryTimeline",
  async () => {
    const { useSocialSectionContext } =
      await import("@packages/seed-bible/seed-bible/components/TodayPane/SocialSectionContext");
    return {
      ReadingHistoryTimeline: () => {
        const { selectDay } = useSocialSectionContext();
        return (
          <div data-testid="timeline">
            <button
              data-testid="pick-day"
              onClick={() => selectDay(SELECTED_DAY)}
            />
            <button
              data-testid="clear-day"
              onClick={() => selectDay(undefined)}
            />
          </div>
        );
      },
    };
  }
);

const { useHorizontalScroll } = vi.hoisted(() => ({
  useHorizontalScroll: vi.fn(),
}));

vi.mock(
  "@packages/seed-bible/seed-bible/components/useHorizontalScroll",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    useHorizontalScroll,
  })
);

const ME = "user-1";
const JONAH = "user-2";
const RUTH = "user-3";

function noteItem(
  overrides: Partial<Extract<CommunityFeedItem, { type: "note" }>> = {}
): CommunityFeedItem {
  return {
    type: "note",
    id: "note:1",
    userId: ME,
    bookId: "COL",
    chapter: 3,
    translationId: null,
    verses: [12],
    html: "<p>Compassion is listed first, before patience.</p>",
    isReply: false,
    time: NOW_SECONDS - HOUR,
    ...overrides,
  };
}

function crossedPathsItem(
  overrides: Partial<Extract<CommunityFeedItem, { type: "crossed-paths" }>> = {}
): CommunityFeedItem {
  return {
    type: "crossed-paths",
    id: "crossed:1",
    bookId: "COL",
    chapters: [3],
    userIds: [JONAH, ME],
    time: NOW_SECONDS - 2 * HOUR,
    ...overrides,
  };
}

function readingItem(
  overrides: Partial<Extract<CommunityFeedItem, { type: "reading" }>> = {}
): CommunityFeedItem {
  return {
    type: "reading",
    id: "reading:1",
    userId: JONAH,
    bookId: "EXO",
    chapters: [14, 15, 16],
    time: NOW_SECONDS - DAY,
    ...overrides,
  };
}

function friend(overrides: Partial<Friend> = {}): Friend {
  return {
    userId: JONAH,
    name: "Jonah",
    pictureUrl: null,
    ...overrides,
  };
}

describe("SocialSection", () => {
  let container: HTMLDivElement;
  let getCommunityFeed: Mock<
    (
      span: { from: number; to: number },
      options: CommunityFeedOptions
    ) => Promise<CommunityFeedItem[]>
  >;
  let communityMembers: Signal<string[]>;
  let friendReaders: Signal<Friend[]>;
  let onOpenPassage: Mock;
  let onOpenProfile: Mock;
  let bookNames: Signal<Map<string, string>>;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    container = document.createElement("div");
    document.body.appendChild(container);
    mockI18nState.language = "en";
    getCommunityFeed = vi.fn(async () => []);
    communityMembers = signal([ME]);
    friendReaders = signal([friend(), friend({ userId: RUTH, name: "Ruth" })]);
    onOpenPassage = vi.fn();
    onOpenProfile = vi.fn();
    bookNames = signal(
      new Map([
        ["COL", "Colossians"],
        ["EXO", "Exodus"],
      ])
    );
  });

  afterEach(() => {
    act(() => render(null, container));
    communityFeed?.dispose();
    container.remove();
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  // The real session, over the stubbed feed query: it holds what the card
  // shows across renders.
  let communityFeed: CommunityFeedSession;

  function setup(
    options: {
      signedIn?: boolean;
      profileName?: string;
      /** Shows the card again over the feed it showed last, as Today does. */
      returning?: boolean;
    } = {}
  ) {
    const signedIn = options.signedIn ?? true;
    if (!options.returning) {
      // This test's own query, so a fetch left running when it ends can't
      // land in the next test's.
      const query = getCommunityFeed;
      communityFeed = createCommunityFeedSession((span, feedOptions) =>
        query(span, feedOptions)
      );
    }
    if (!signedIn) {
      communityMembers.value = [];
    }
    const today = todayStub({
      getCommunityFeed,
      communityFeed,
      communityMembers,
      friendReaders,
      bookNames,
      translationBooks: signal(
        new Map([
          [
            "arb_vdv",
            {
              translation: { id: "arb_vdv", shortName: "VDV" },
              books: [],
            } as unknown as TranslationBooks,
          ],
        ])
      ),
      getTranslationBooks: vi.fn(() => new Promise<TranslationBooks>(() => {})),
    });
    const login = loginStub({
      userId: signal(signedIn ? ME : null),
      profile: signal(
        signedIn ? ({ name: options.profileName ?? "Me" } as UserProfile) : null
      ),
    });
    act(() =>
      render(
        <TimeProvider>
          <SocialSection
            today={today}
            login={login}
            theme={signal({ variables: {} } as unknown as BibleTheme)}
            onOpenPassage={onOpenPassage}
            onOpenProfile={onOpenProfile}
          />
        </TimeProvider>,
        container
      )
    );
  }

  const q = <T extends Element = Element>(sel: string) =>
    container.querySelector<T>(sel);
  const qa = (sel: string) => Array.from(container.querySelectorAll(sel));
  const heading = () => q(".sb-today-titled-section-header > h5")!.textContent;
  const historyButton = () =>
    q<HTMLButtonElement>(".sb-today-feed-history-button")!;
  const seeMoreLink = () => q<HTMLButtonElement>(".sb-today-feed-see-more");
  const kindButtons = () => qa(".sb-filter-pill") as HTMLButtonElement[];
  const selectedKind = () => q(".sb-filter-pill--selected")!.textContent;
  const rows = () => qa(".sb-today-feed-row");
  const sentences = () =>
    qa(".sb-today-feed-sentence").map((el) => el.textContent);
  const emptyText = () => q(".sb-today-feed-empty")?.textContent ?? null;

  function selectKind(label: string) {
    const button = kindButtons().find((b) => b.textContent === label)!;
    act(() => button.click());
  }

  async function toggleHistory() {
    act(() => historyButton().click());
    await flush();
  }

  async function seeMore() {
    act(() => seeMoreLink()!.click());
    await flush();
  }

  async function pickDay() {
    act(() => q<HTMLButtonElement>("[data-testid='pick-day']")!.click());
    await flush();
  }

  async function flush() {
    await act(async () => {
      for (let i = 0; i < 40; i++) {
        await Promise.resolve();
      }
    });
  }

  /** Answers the recent window and each older year from the given rows. */
  function feedBySpan(feeds: {
    recent?: CommunityFeedItem[];
    years?: CommunityFeedItem[][];
  }) {
    const years = [YEAR_1_FROM, YEAR_2_FROM, YEAR_3_FROM];
    getCommunityFeed.mockImplementation(async (span, options) => {
      if (options.notesOnly) {
        return (feeds.years ?? []).flat().filter((i) => i.type === "note");
      }
      if (span.from === RECENT_FROM) return feeds.recent ?? [];
      const index = years.indexOf(span.from);
      return index >= 0 ? (feeds.years?.[index] ?? []) : [];
    });
  }

  /** `count` reading rows from an older year, newest first. */
  function olderRows(prefix: string, count: number, time: number) {
    return Array.from({ length: count }, (_, i) =>
      readingItem({ id: `${prefix}:${i}`, time: time - i * HOUR })
    );
  }

  /** `count` reading rows from the last two weeks, newest first. */
  const recentRows = (count: number) =>
    olderRows("recent", count, NOW_SECONDS - HOUR);

  const recentCalls = () =>
    getCommunityFeed.mock.calls.filter(([span]) => span.from === RECENT_FROM);

  // ─── the section itself ────────────────────────────────────────────────────

  describe("the section", () => {
    it("renders the community heading and a closed history button", () => {
      setup();
      expect(heading()).toBe("COMMUNITY");
      expect(historyButton().getAttribute("aria-label")).toBe("History");
      expect(historyButton().getAttribute("aria-pressed")).toBe("false");
    });

    // Friends' notes it asked for are read only while a card shows them, on
    // the Today page or in the layout editor's preview.
    it("counts as showing the feed only while it's on screen", () => {
      setup();
      expect(communityFeed.isShowing()).toBe(true);

      act(() => render(null, container));
      expect(communityFeed.isShowing()).toBe(false);
    });

    it("has no 'see all' link or time-frame dropdown", () => {
      setup();
      expect(q(".sb-today-titled-section-header > button")).toBeNull();
      expect(q(".sb-today-feed-timeframe-button")).toBeNull();
    });
  });

  // ─── kind filter ───────────────────────────────────────────────────────────

  describe("kind filter", () => {
    it("renders All, Notes and Reading, with All selected", () => {
      setup();
      expect(kindButtons().map((b) => b.textContent)).toEqual([
        "All",
        "Notes",
        "Reading",
      ]);
      expect(selectedKind()).toBe("All");
      expect(kindButtons()[0]!.getAttribute("aria-selected")).toBe("true");
    });

    it("scrolls the pill row horizontally with the wheel", () => {
      setup();
      expect(useHorizontalScroll).toHaveBeenCalled();
    });

    it("shows only notes under Notes", async () => {
      feedBySpan({
        recent: [noteItem(), crossedPathsItem(), readingItem()],
      });
      setup();
      await flush();

      selectKind("Notes");

      expect(selectedKind()).toBe("Notes");
      expect(rows()).toHaveLength(1);
      expect(q(".sb-today-feed-row-note")).not.toBeNull();
    });

    it("shows crossed paths and reading, but not notes, under Reading", async () => {
      feedBySpan({
        recent: [noteItem(), crossedPathsItem(), readingItem()],
      });
      setup();
      await flush();

      selectKind("Reading");

      expect(rows()).toHaveLength(2);
      expect(q(".sb-today-feed-row-note")).toBeNull();
    });

    it("filters without asking the manager again", async () => {
      feedBySpan({ recent: [noteItem(), readingItem()] });
      setup();
      await flush();
      const callsBefore = getCommunityFeed.mock.calls.length;

      selectKind("Notes");
      selectKind("Reading");

      expect(getCommunityFeed).toHaveBeenCalledTimes(callsBefore);
    });
  });

  // ─── recent activity ───────────────────────────────────────────────────────

  describe("recent activity", () => {
    it("asks for everything since midnight two weeks back, grouping crossed paths", () => {
      setup();
      expect(getCommunityFeed).toHaveBeenCalledWith(
        { from: RECENT_FROM, to: NOW_SECONDS },
        expect.objectContaining({ crossedPaths: true })
      );
    });

    it("shows only the recent rows until asked for more, when there are enough", async () => {
      feedBySpan({
        recent: recentRows(9),
        years: [olderRows("older", 3, YEAR_1_FROM + DAY)],
      });
      setup();
      await flush();

      expect(rows()).toHaveLength(9);
      expect(seeMoreLink()).not.toBeNull();
    });

    it("tops up a quiet two weeks to eight rows with older ones", async () => {
      feedBySpan({
        recent: [readingItem({ id: "recent" })],
        years: [
          olderRows("year1", 3, YEAR_1_FROM + 100 * DAY),
          olderRows("year2", 12, YEAR_2_FROM + 100 * DAY),
        ],
      });
      setup();
      await flush();

      expect(rows()).toHaveLength(8);
      expect(seeMoreLink()).not.toBeNull();
    });

    it("tops up with the selected kind, however much there is of the other", async () => {
      feedBySpan({
        recent: recentRows(9),
        years: [
          olderRows("year1", 3, YEAR_1_FROM + 100 * DAY),
          [noteItem({ id: "note:old", time: YEAR_2_FROM + DAY })],
        ],
      });
      setup();
      await flush();

      selectKind("Notes");
      await flush();

      expect(qa(".sb-today-feed-row-note")).toHaveLength(1);
      expect(rows()).toHaveLength(1);
    });

    it("fills Notes without fetching any more years of reading", async () => {
      const years = Array.from({ length: 10 }, (_, i) =>
        localMidnight(2025 - i, 4, 3)
      );
      getCommunityFeed.mockImplementation(async (span, options) => {
        if (options.notesOnly) {
          return [noteItem({ id: "note:old", time: years[6]! + DAY })];
        }
        if (span.from === RECENT_FROM) return recentRows(9);
        return years.includes(span.from)
          ? olderRows(`y${span.from}`, 9, span.from + 100 * DAY)
          : [];
      });
      setup();
      await flush();
      const callsBefore = getCommunityFeed.mock.calls.length;

      selectKind("Notes");
      await flush();

      expect(rows()).toHaveLength(1);
      expect(getCommunityFeed).toHaveBeenCalledTimes(callsBefore);
      expect(seeMoreLink()).toBeNull();
    });

    it("doesn't say it's empty while older rows are still on their way", async () => {
      let finish: (items: CommunityFeedItem[]) => void = () => {};
      getCommunityFeed.mockImplementation((span) =>
        span.from === YEAR_1_FROM
          ? new Promise((resolve) => (finish = resolve))
          : Promise.resolve([])
      );
      setup();
      await flush();

      expect(emptyText()).toBeNull();
      expect(q(".sb-today-feed-skeleton")).not.toBeNull();

      await act(async () => finish([readingItem({ time: YEAR_1_FROM + DAY })]));
      await flush();

      expect(rows()).toHaveLength(1);
      expect(q(".sb-today-feed-skeleton")).toBeNull();
    });

    it("refetches when the member list changes", async () => {
      setup();
      await flush();

      act(() => {
        communityMembers.value = [ME, JONAH];
      });
      await flush();

      expect(recentCalls()).toHaveLength(2);
    });

    it("shows the empty state once the recent rows come back empty", async () => {
      setup();
      expect(emptyText()).toBeNull();
      await flush();
      expect(emptyText()).toBe("No activity in this time frame yet.");
    });

    it("words the empty state for the selected kind", async () => {
      setup();
      await flush();
      selectKind("Notes");
      expect(emptyText()).toBe("No notes in this time frame yet.");
      selectKind("Reading");
      expect(emptyText()).toBe("No reading in this time frame yet.");
    });

    it("shows the empty state, not a crash, when the fetch fails", async () => {
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      getCommunityFeed.mockRejectedValue(new Error("offline"));
      setup();
      await flush();

      expect(emptyText()).toBe("No activity in this time frame yet.");
      expect(consoleError).toHaveBeenCalled();
      consoleError.mockRestore();
    });

    describe("while it's still loading", () => {
      const skeleton = () => q(".sb-today-feed-skeleton");
      const loadingLine = () => q(".sb-today-feed-loading");

      /**
       * Reports `early` as the recent rows that have arrived, and holds the
       * rest back until the returned function is called with them.
       */
      function holdRecent(early: CommunityFeedItem[]) {
        let finish: (items: CommunityFeedItem[]) => void = () => {};
        getCommunityFeed.mockImplementation((span, options) => {
          if (span.from !== RECENT_FROM) return Promise.resolve([]);
          if (early.length > 0) options.onProgress?.(early);
          return new Promise((resolve) => (finish = resolve));
        });
        return async (items: CommunityFeedItem[]) => {
          await act(async () => {
            finish(items);
            await Promise.resolve();
          });
          await flush();
        };
      }

      it("draws placeholder rows, not the empty state, before anything arrives", async () => {
        holdRecent([]);
        setup();
        await flush();

        expect(skeleton()).not.toBeNull();
        expect(skeleton()!.getAttribute("aria-busy")).toBe("true");
        expect(skeleton()!.textContent).toBe("Loading activity…");
        expect(emptyText()).toBeNull();
        expect(rows()).toHaveLength(0);
      });

      it("shows the rows that have arrived, under a line saying more are coming", async () => {
        holdRecent([readingItem()]);
        setup();
        await flush();

        expect(rows()).toHaveLength(1);
        expect(skeleton()).toBeNull();
        expect(loadingLine()!.textContent).toContain("Loading more activity…");
        // Above the list, where a long list can't push it out of sight.
        expect(
          loadingLine()!.compareDocumentPosition(q(".sb-today-feed-list")!) &
            Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
      });

      it("drops the loading line once everyone's activity is in", async () => {
        const finish = holdRecent([readingItem()]);
        setup();
        await flush();

        await finish([noteItem(), readingItem()]);

        expect(rows()).toHaveLength(2);
        expect(loadingLine()).toBeNull();
        expect(skeleton()).toBeNull();
      });

      it("doesn't say there are no notes while notes may still be coming", async () => {
        holdRecent([readingItem()]);
        setup();
        await flush();

        selectKind("Notes");

        expect(emptyText()).toBeNull();
        expect(skeleton()).not.toBeNull();
      });
    });
  });

  // ─── see more ──────────────────────────────────────────────────────────────

  describe("'See more'", () => {
    it("is hidden when there is no older activity", async () => {
      feedBySpan({ recent: [readingItem()] });
      setup();
      await flush();

      expect(seeMoreLink()).toBeNull();
    });

    it("reveals eight older rows per click until there are no more", async () => {
      feedBySpan({
        recent: recentRows(8),
        years: [olderRows("older", 12, YEAR_1_FROM + 100 * DAY)],
      });
      setup();
      await flush();
      expect(seeMoreLink()!.textContent).toBe("See more");

      await seeMore();
      expect(rows()).toHaveLength(8 + 8);
      expect(seeMoreLink()).not.toBeNull();

      await seeMore();
      expect(rows()).toHaveLength(8 + 12);
      expect(seeMoreLink()).toBeNull();
    });

    it("keeps reaching further back as long as there is more activity", async () => {
      feedBySpan({
        recent: recentRows(8),
        years: [
          olderRows("year1", 3, YEAR_1_FROM + 100 * DAY),
          olderRows("year2", 8, YEAR_2_FROM + 100 * DAY),
        ],
      });
      setup();
      await flush();

      await seeMore();
      expect(rows()).toHaveLength(8 + 8);

      await seeMore();
      expect(rows()).toHaveLength(8 + 11);
      expect(seeMoreLink()).toBeNull();
      expect(getCommunityFeed).toHaveBeenCalledWith(
        expect.objectContaining({ from: YEAR_3_FROM }),
        { crossedPaths: false }
      );
    });

    it("adds eight rows on top of the ones a quiet feed was topped up with", async () => {
      feedBySpan({
        recent: [readingItem({ id: "recent" })],
        years: [olderRows("older", 20, YEAR_1_FROM + 100 * DAY)],
      });
      setup();
      await flush();
      expect(rows()).toHaveLength(8);

      await seeMore();
      expect(rows()).toHaveLength(8 + 8);
    });

    it("is hidden when topping up has already shown everything", async () => {
      feedBySpan({
        recent: recentRows(3),
        years: [olderRows("older", 5, YEAR_1_FROM + 100 * DAY)],
      });
      setup();
      await flush();

      expect(rows()).toHaveLength(8);
      expect(seeMoreLink()).toBeNull();
    });

    it("counts the rows of the selected kind", async () => {
      const notes = (prefix: string, count: number, time: number) =>
        Array.from({ length: count }, (_, i) =>
          noteItem({ id: `${prefix}:${i}`, time: time - i * HOUR })
        );
      feedBySpan({
        recent: notes("recent", 8, NOW_SECONDS - HOUR),
        years: [
          [
            ...olderRows("older", 10, YEAR_1_FROM + 100 * DAY),
            ...notes("old-note", 1, YEAR_1_FROM + DAY),
          ],
        ],
      });
      setup();
      await flush();
      selectKind("Notes");

      await seeMore();

      expect(qa(".sb-today-feed-row-note")).toHaveLength(9);
      expect(rows()).toHaveLength(9);
      expect(seeMoreLink()).toBeNull();
    });

    describe("in a feed with fewer than eight rows in three years", () => {
      /** Shows three rows, then clicks "See more" with year 4 held open. */
      async function seeMoreWithYear4Held() {
        let finish: (items: CommunityFeedItem[]) => void = () => {};
        const note = noteItem({ id: "y1", time: YEAR_1_FROM + DAY });
        const answers = new Map([
          [RECENT_FROM, [noteItem({ id: "recent" })]],
          [YEAR_1_FROM, [note]],
          [YEAR_3_FROM, [noteItem({ id: "y3", time: YEAR_3_FROM + DAY })]],
        ]);
        getCommunityFeed.mockImplementation((span, options) =>
          !options.notesOnly && span.from === localMidnight(2022, 4, 3)
            ? new Promise((resolve) => (finish = resolve))
            : Promise.resolve(
                options.notesOnly ? [] : (answers.get(span.from) ?? [])
              )
        );
        setup();
        await flush();
        expect(rows()).toHaveLength(3);
        await seeMore();
        return (items: CommunityFeedItem[]) => finish(items);
      }

      it("stays up, busy, while it loads", async () => {
        const finish = await seeMoreWithYear4Held();

        expect(seeMoreLink()?.getAttribute("aria-busy")).toBe("true");
        expect(q(".sb-today-feed-loading")).toBeNull();

        await act(async () =>
          finish([readingItem({ time: localMidnight(2022, 4, 4) })])
        );
        await flush();
        expect(rows()).toHaveLength(4);
      });

      it("doesn't call another kind empty while its rows are still loading", async () => {
        const finish = await seeMoreWithYear4Held();

        selectKind("Reading");
        await flush();

        expect(emptyText()).toBeNull();
        expect(q(".sb-today-feed-skeleton")).not.toBeNull();

        await act(async () =>
          finish([readingItem({ time: localMidnight(2022, 4, 4) })])
        );
        await flush();
        expect(rows()).toHaveLength(1);
      });
    });

    it("isn't held up by a top-up for a kind no longer picked", async () => {
      let finish: (items: CommunityFeedItem[]) => void = () => {};
      const notes = Array.from({ length: 8 }, (_, i) =>
        noteItem({ id: `recent:${i}`, time: NOW_SECONDS - (i + 1) * HOUR })
      );
      const oldNote = noteItem({ id: "old", time: YEAR_1_FROM + DAY });
      getCommunityFeed.mockImplementation(async (span, options) => {
        if (options.notesOnly) return [oldNote];
        if (span.from === RECENT_FROM) return notes;
        if (span.from === YEAR_1_FROM) return [oldNote];
        if (span.from === YEAR_2_FROM) {
          return new Promise((resolve) => (finish = resolve));
        }
        return [];
      });
      setup();
      await flush();
      selectKind("Reading");
      await flush();
      expect(q(".sb-today-feed-skeleton")).not.toBeNull();

      selectKind("All");
      await flush();
      expect(seeMoreLink()).not.toBeNull();

      await act(async () => finish([]));
      await flush();
      expect(
        getCommunityFeed.mock.calls.filter(([s]) => s.from === YEAR_3_FROM)
      ).toHaveLength(0);
    });

    it("starts over from the recent rows when the kind changes", async () => {
      feedBySpan({
        recent: recentRows(8),
        years: [olderRows("older", 12, YEAR_1_FROM + 100 * DAY)],
      });
      setup();
      await flush();
      await seeMore();

      selectKind("Reading");

      expect(rows()).toHaveLength(8);
    });
  });

  // ─── history ───────────────────────────────────────────────────────────────

  describe("coming back to Today", () => {
    /** Today closes, taking the card with it, and opens again. */
    async function closeAndReopen() {
      act(() => render(null, container));
      setup({ returning: true });
    }

    it("shows the rows it had at once, and refreshes them quietly", async () => {
      feedBySpan({ recent: [readingItem()] });
      setup();
      await flush();
      let finish: (items: CommunityFeedItem[]) => void = () => {};
      getCommunityFeed.mockImplementation((span) =>
        span.from === RECENT_FROM
          ? new Promise((resolve) => (finish = resolve))
          : Promise.resolve([])
      );

      await closeAndReopen();

      expect(rows()).toHaveLength(1);
      expect(q(".sb-today-feed-skeleton")).toBeNull();
      expect(q(".sb-today-feed-loading")).toBeNull();
      expect(recentCalls()).toHaveLength(2);

      await act(async () => {
        finish([noteItem(), readingItem()]);
        await Promise.resolve();
      });
      expect(rows()).toHaveLength(2);
    });

    it("doesn't say it's empty while a top-up waits behind the refresh", async () => {
      const feeds = {
        recent: Array.from({ length: 8 }, (_, i) =>
          noteItem({ id: `recent:${i}`, time: NOW_SECONDS - (i + 1) * HOUR })
        ),
        years: [
          [noteItem({ id: "old-note", time: YEAR_1_FROM + DAY })],
          [readingItem({ time: YEAR_2_FROM + DAY })],
        ],
      };
      feedBySpan(feeds);
      setup();
      await flush();
      const answer = getCommunityFeed.getMockImplementation()!;
      let finishRefresh: () => void = () => {};
      getCommunityFeed.mockImplementation(async (span, options) => {
        if (span.from === YEAR_1_FROM) {
          await new Promise<void>((resolve) => (finishRefresh = resolve));
        }
        return answer(span, options);
      });

      await closeAndReopen();
      await flush();
      // Nothing to fetch for All, so the refresh stays quiet.
      expect(seeMoreLink()).not.toBeNull();
      selectKind("Reading");
      await flush();

      expect(emptyText()).toBeNull();
      expect(q(".sb-today-feed-skeleton")).not.toBeNull();

      await act(async () => finishRefresh());
      await flush();
      expect(rows()).toHaveLength(1);
    });

    it("keeps the older rows 'See more' revealed", async () => {
      feedBySpan({
        recent: recentRows(8),
        years: [olderRows("older", 12, YEAR_1_FROM + 100 * DAY)],
      });
      setup();
      await flush();
      await seeMore();
      expect(rows()).toHaveLength(8 + 8);

      await closeAndReopen();
      await flush();

      expect(rows()).toHaveLength(8 + 8);
      expect(seeMoreLink()).not.toBeNull();
    });

    it("keeps the kind picked", async () => {
      feedBySpan({ recent: [noteItem(), readingItem()] });
      setup();
      await flush();
      selectKind("Notes");

      await closeAndReopen();

      expect(selectedKind()).toBe("Notes");
      expect(rows()).toHaveLength(1);
    });

    it("keeps History open on the day picked, its rows still showing", async () => {
      setup();
      await flush();
      await toggleHistory();
      getCommunityFeed.mockResolvedValue([noteItem()]);
      await pickDay();
      getCommunityFeed.mockImplementation(() => new Promise(() => {}));

      await closeAndReopen();

      expect(historyButton().getAttribute("aria-pressed")).toBe("true");
      expect(q(".sb-today-date-label")!.textContent).toBe("May 16, 2026");
      expect(rows()).toHaveLength(1);
      expect(q(".sb-today-feed-loading")).toBeNull();
    });

    describe("after someone else signs in", () => {
      const OTHER = "user-9";

      /** History open on a day with a friend's note in it. */
      async function showHistoryWithAFriendsNote() {
        communityMembers.value = [ME, JONAH];
        setup();
        await flush();
        await toggleHistory();
        getCommunityFeed.mockResolvedValue([noteItem({ userId: JONAH })]);
        await pickDay();
        expect(rows()).toHaveLength(1);
        getCommunityFeed.mockImplementation(() => new Promise(() => {}));
      }

      it("shows none of the last account's community on coming back", async () => {
        await showHistoryWithAFriendsNote();
        act(() => render(null, container));

        // What TodayManager does as the signed-in user changes.
        communityFeed.resetFor(OTHER);
        communityMembers.value = [OTHER];
        setup({ returning: true });

        expect(historyButton().getAttribute("aria-pressed")).toBe("false");
        expect(rows()).toHaveLength(0);
        expect(q(".sb-today-feed-skeleton")).not.toBeNull();
      });

      it("clears it from the screen when another tab signs in as them", async () => {
        await showHistoryWithAFriendsNote();

        act(() => {
          communityMembers.value = [OTHER];
        });
        await flush();

        expect(historyButton().getAttribute("aria-pressed")).toBe("false");
        expect(rows()).toHaveLength(0);
      });
    });

    it("keeps History's rows when their quiet refresh fails", async () => {
      setup();
      await flush();
      await toggleHistory();
      getCommunityFeed.mockResolvedValue([noteItem({ userId: JONAH })]);
      await pickDay();
      getCommunityFeed.mockRejectedValue(new Error("records server down"));
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});

      await closeAndReopen();
      await flush();

      expect(rows()).toHaveLength(1);
      expect(emptyText()).toBeNull();
      consoleError.mockRestore();
    });

    it("starts over when the people in the feed have changed", async () => {
      feedBySpan({ recent: [readingItem()] });
      setup();
      await flush();
      getCommunityFeed.mockImplementation(() => new Promise(() => {}));

      act(() => {
        communityMembers.value = [ME, RUTH];
      });
      await closeAndReopen();
      await flush();

      expect(rows()).toHaveLength(0);
      expect(q(".sb-today-feed-skeleton")).not.toBeNull();
    });
  });

  describe("history", () => {
    const yearSpan = () => {
      const yearStart = new Date(NOW);
      yearStart.setFullYear(NOW.getFullYear() - 1);
      yearStart.setHours(0, 0, 0, 0);
      const yearEnd = new Date(NOW);
      yearEnd.setHours(23, 59, 59, 999);
      return {
        from: Math.floor(yearStart.getTime() / 1000),
        to: Math.floor(yearEnd.getTime() / 1000),
      };
    };

    it("is closed to begin with, with no activity grid", () => {
      setup();
      expect(q("[data-testid='timeline']")).toBeNull();
      expect(q(".sb-today-date-label")).toBeNull();
    });

    it("opens the activity grid on the whole timeline year, without crossed paths", async () => {
      setup();
      await toggleHistory();

      expect(historyButton().getAttribute("aria-pressed")).toBe("true");
      expect(q("[data-testid='timeline']")).not.toBeNull();
      expect(q(".sb-today-date-label")).toBeNull();
      expect(getCommunityFeed).toHaveBeenCalledWith(
        yearSpan(),
        expect.objectContaining({ crossedPaths: false })
      );
    });

    it("has no 'See more' link", async () => {
      feedBySpan({
        recent: recentRows(8),
        years: [olderRows("older", 3, YEAR_1_FROM + DAY)],
      });
      setup();
      await flush();
      expect(seeMoreLink()).not.toBeNull();

      await toggleHistory();

      expect(seeMoreLink()).toBeNull();
    });

    it("narrows the feed to a picked day and labels it", async () => {
      setup();
      await toggleHistory();

      await pickDay();

      expect(getCommunityFeed).toHaveBeenLastCalledWith(
        SELECTED_DAY,
        expect.objectContaining({ crossedPaths: false })
      );
      expect(q(".sb-today-date-label")!.textContent).toBe("May 16, 2026");
    });

    it("widens back to the year when the day is cleared", async () => {
      setup();
      await toggleHistory();
      await pickDay();

      act(() => q<HTMLButtonElement>("[data-testid='clear-day']")!.click());
      await flush();

      expect(getCommunityFeed).toHaveBeenLastCalledWith(
        yearSpan(),
        expect.objectContaining({ crossedPaths: false })
      );
      expect(q(".sb-today-date-label")).toBeNull();
    });

    it("formats the day label in the active language", async () => {
      mockI18nState.language = "fr";
      setup();
      await toggleHistory();

      await pickDay();

      expect(q(".sb-today-date-label")!.textContent).toBe("16 mai 2026");
    });

    it("keeps the current rows up while the next day loads", async () => {
      setup();
      await flush();
      getCommunityFeed.mockResolvedValueOnce([readingItem()]);
      await toggleHistory();
      getCommunityFeed.mockImplementationOnce(() => new Promise(() => {}));

      await pickDay();

      expect(rows()).toHaveLength(1);
      expect(emptyText()).toBeNull();
    });

    it("shows a picked day's rows as they arrive, under a loading line", async () => {
      setup();
      await flush();
      await toggleHistory();
      getCommunityFeed.mockImplementation((_span, options) => {
        options.onProgress?.([noteItem()]);
        return new Promise(() => {});
      });

      await pickDay();

      expect(rows()).toHaveLength(1);
      expect(q(".sb-today-feed-row-note")).not.toBeNull();
      expect(q(".sb-today-feed-loading")).not.toBeNull();
    });

    it("keeps the day's rows when a load is skipped, rather than calling it empty", async () => {
      setup();
      await flush();
      getCommunityFeed.mockResolvedValue([readingItem()]);
      await toggleHistory();
      getCommunityFeed.mockImplementation((_span, options) => {
        options.onProgress?.([readingItem()]);
        return Promise.reject(new SkippedFriendRead());
      });

      await pickDay();

      expect(rows()).toHaveLength(1);
      expect(emptyText()).toBeNull();
    });

    it("ignores a stale result after the day changes", async () => {
      setup();
      await flush();
      let resolveYear!: (items: CommunityFeedItem[]) => void;
      getCommunityFeed.mockImplementationOnce(
        () =>
          new Promise<CommunityFeedItem[]>((resolve) => {
            resolveYear = resolve;
          })
      );
      getCommunityFeed.mockResolvedValue([readingItem()]);
      await toggleHistory();

      await pickDay();
      await act(async () => {
        resolveYear([noteItem(), noteItem({ id: "note:2" })]);
        await Promise.resolve();
      });

      expect(rows()).toHaveLength(1);
      expect(q(".sb-today-feed-row-reading")).not.toBeNull();
    });

    it("returns to recent activity when closed, and reopens on the whole year", async () => {
      setup();
      await toggleHistory();
      await pickDay();

      await toggleHistory();
      expect(historyButton().getAttribute("aria-pressed")).toBe("false");
      expect(q("[data-testid='timeline']")).toBeNull();
      expect(recentCalls()).toHaveLength(2);

      await toggleHistory();
      expect(getCommunityFeed).toHaveBeenLastCalledWith(
        yearSpan(),
        expect.objectContaining({ crossedPaths: false })
      );
    });
  });

  // ─── rows ──────────────────────────────────────────────────────────────────

  describe("note rows", () => {
    it("say who noted on which verse, and quote the note", async () => {
      feedBySpan({ recent: [noteItem()] });
      setup();
      await flush();

      expect(sentences()).toEqual(["You noted on Colossians 3:12"]);
      expect(q(".sb-today-feed-name")!.textContent).toBe("You");
      expect(q(".sb-today-feed-reference")!.textContent).toBe(
        "Colossians 3:12"
      );
      expect(q(".sb-today-feed-note-text")!.textContent).toBe(
        "Compassion is listed first, before patience."
      );
    });

    it("name a friend by their profile name, not 'You'", async () => {
      communityMembers.value = [ME, JONAH];
      feedBySpan({ recent: [noteItem({ userId: JONAH })] });
      setup();
      await flush();

      expect(sentences()).toEqual(["Jonah noted on Colossians 3:12"]);
    });

    it("name a friend with no profile name by their avatar's color and animal", async () => {
      const unnamed = "abcdef123456";
      communityMembers.value = [ME, unnamed];
      friendReaders.value = [friend({ userId: unnamed, name: null })];
      feedBySpan({ recent: [noteItem({ userId: unnamed })] });
      setup();
      await flush();

      const visual = getUserAnimalVisual(unnamed);
      const name = visualAnonymousLabel(visual, mockTranslate);
      expect(sentences()).toEqual([`${name} noted on Colossians 3:12`]);
    });

    it("say 'replied' for a reply", async () => {
      feedBySpan({ recent: [noteItem({ isReply: true })] });
      setup();
      await flush();

      expect(sentences()).toEqual(["You replied on Colossians 3:12"]);
    });

    it("show a verse range and a chapter-only note", async () => {
      feedBySpan({
        recent: [
          noteItem({ id: "a", verses: [3, 4, 5, 7] }),
          noteItem({ id: "b", verses: [] }),
        ],
      });
      setup();
      await flush();

      expect(
        qa(".sb-today-feed-reference").map((el) => el.textContent)
      ).toEqual(["Colossians 3:3-5,7", "Colossians 3"]);
    });

    it("leave out the quote when the note has no text", async () => {
      feedBySpan({ recent: [noteItem({ html: "<p></p>" })] });
      setup();
      await flush();

      expect(q(".sb-today-feed-note-text")).toBeNull();
    });

    it("open the noted verse when the reference is clicked", async () => {
      feedBySpan({ recent: [noteItem()] });
      setup();
      await flush();

      act(() => q<HTMLButtonElement>(".sb-today-feed-reference")!.click());

      expect(onOpenPassage).toHaveBeenCalledWith({
        bookId: "COL",
        chapter: 3,
        verse: 12,
      });
    });

    it("name the translation the note was written in beside its verse", async () => {
      feedBySpan({
        recent: [
          noteItem({ id: "a", translationId: "arb_vdv" }),
          noteItem({ id: "b", translationId: null }),
        ],
      });
      setup();
      await flush();

      expect(
        qa(".sb-today-feed-reference").map((el) => el.textContent)
      ).toEqual(["Colossians 3:12 • VDV", "Colossians 3:12"]);
    });

    it("open a note's verse in the translation it was written in", async () => {
      feedBySpan({ recent: [noteItem({ translationId: "arb_vdv" })] });
      setup();
      await flush();

      act(() => q<HTMLButtonElement>(".sb-today-feed-reference")!.click());

      expect(onOpenPassage).toHaveBeenCalledWith({
        bookId: "COL",
        chapter: 3,
        verse: 12,
        translationId: "arb_vdv",
      });
    });

    it("show the clock time for something from today", async () => {
      feedBySpan({ recent: [noteItem()] });
      setup();
      await flush();

      expect(q(".sb-today-feed-time")!.textContent).toBe("5:00 PM");
    });

    it("put the time at the end of the row, like the other rows", async () => {
      feedBySpan({ recent: [noteItem(), readingItem()] });
      setup();
      await flush();

      const timeParent = (row: string) =>
        q(`${row} .sb-today-feed-time`)!.parentElement;
      expect(timeParent(".sb-today-feed-row-note")).toBe(
        q(".sb-today-feed-row-note")
      );
      expect(timeParent(".sb-today-feed-row-reading")).toBe(
        q(".sb-today-feed-row-reading")
      );
    });
  });

  describe("opening someone's profile", () => {
    const nameButtons = () =>
      qa(".sb-today-feed-person") as HTMLButtonElement[];
    const pictureButtons = () =>
      qa(".sb-today-feed-avatar-button") as HTMLButtonElement[];

    it("opens a friend's profile card from their name", async () => {
      communityMembers.value = [ME, JONAH];
      feedBySpan({ recent: [noteItem({ userId: JONAH })] });
      setup();
      await flush();

      expect(nameButtons().map((b) => b.getAttribute("aria-label"))).toEqual([
        "View Jonah's profile",
      ]);
      act(() => nameButtons()[0]!.click());

      expect(onOpenProfile).toHaveBeenCalledWith(JONAH);
      expect(sentences()).toEqual(["Jonah noted on Colossians 3:12"]);
    });

    it("opens it from their picture, which stays out of the keyboard's way", async () => {
      communityMembers.value = [ME, JONAH];
      feedBySpan({ recent: [readingItem()] });
      setup();
      await flush();

      const [picture] = pictureButtons();
      expect(picture!.tabIndex).toBe(-1);
      expect(picture!.getAttribute("aria-hidden")).toBe("true");
      act(() => picture!.click());

      expect(onOpenProfile).toHaveBeenCalledWith(JONAH);
    });

    it("leaves the user's own name and picture as they are", async () => {
      feedBySpan({ recent: [noteItem()] });
      setup();
      await flush();

      expect(nameButtons()).toHaveLength(0);
      expect(pictureButtons()).toHaveLength(0);
      expect(q(".sb-today-feed-name")!.textContent).toBe("You");
      expect(qa(".sb-tab-user-icon")).toHaveLength(1);
    });

    it("gives each friend who read the same chapter their own name to click", async () => {
      communityMembers.value = [ME, JONAH, RUTH];
      feedBySpan({
        recent: [crossedPathsItem({ userIds: [JONAH, ME, RUTH] })],
      });
      setup();
      await flush();

      expect(sentences()).toEqual([
        "You, Jonah, and Ruth all read Colossians 3",
      ]);
      expect(nameButtons().map((b) => b.textContent)).toEqual([
        "Jonah",
        "Ruth",
      ]);
      expect(pictureButtons()).toHaveLength(2);

      act(() => nameButtons()[1]!.click());
      expect(onOpenProfile).toHaveBeenCalledWith(RUTH);
    });
  });

  describe("crossed-paths rows", () => {
    it("put 'You' first and say 'both read'", async () => {
      communityMembers.value = [ME, JONAH];
      feedBySpan({ recent: [crossedPathsItem()] });
      setup();
      await flush();

      expect(sentences()).toEqual(["You and Jonah both read Colossians 3"]);
      expect(qa(".sb-tab-user-icon")).toHaveLength(2);
    });

    it("say 'all read' for three or more", async () => {
      communityMembers.value = [ME, JONAH, RUTH];
      feedBySpan({
        recent: [crossedPathsItem({ userIds: [JONAH, ME, RUTH] })],
      });
      setup();
      await flush();

      expect(sentences()).toEqual([
        "You, Jonah, and Ruth all read Colossians 3",
      ]);
    });

    it("show a chapter range", async () => {
      communityMembers.value = [ME, JONAH];
      feedBySpan({ recent: [crossedPathsItem({ chapters: [3, 4] })] });
      setup();
      await flush();

      expect(q(".sb-today-feed-reference")!.textContent).toBe("Colossians 3-4");
    });

    it("open the first shared chapter when the reference is clicked", async () => {
      communityMembers.value = [ME, JONAH];
      feedBySpan({ recent: [crossedPathsItem({ chapters: [3, 4] })] });
      setup();
      await flush();

      act(() => q<HTMLButtonElement>(".sb-today-feed-reference")!.click());

      expect(onOpenPassage).toHaveBeenCalledWith({ bookId: "COL", chapter: 3 });
    });

    it("still draw an avatar for a reader whose profile is unknown", async () => {
      // `communityMembers` is just me, but the feed names a second reader.
      feedBySpan({ recent: [crossedPathsItem()] });
      setup();
      await flush();

      expect(qa(".sb-tab-user-icon")).toHaveLength(2);
    });
  });

  describe("reading rows", () => {
    it("say who read what", async () => {
      communityMembers.value = [ME, JONAH];
      feedBySpan({ recent: [readingItem()] });
      setup();
      await flush();

      expect(sentences()).toEqual(["Jonah read Exodus 14-16"]);
    });

    it("fall back to the book id when the name is unknown", async () => {
      feedBySpan({
        recent: [readingItem({ userId: ME, bookId: "PHM", chapters: [1] })],
      });
      setup();
      await flush();

      expect(sentences()).toEqual(["You read PHM 1"]);
    });

    it("relabel when the translation's book names arrive", async () => {
      feedBySpan({
        recent: [readingItem({ userId: ME, bookId: "PHM", chapters: [1] })],
      });
      setup();
      await flush();

      act(() => {
        bookNames.value = new Map([...bookNames.value, ["PHM", "Philemon"]]);
      });

      expect(sentences()).toEqual(["You read Philemon 1"]);
    });

    it("say 'Yesterday' for something from yesterday", async () => {
      feedBySpan({ recent: [readingItem({ userId: ME })] });
      setup();
      await flush();

      expect(q(".sb-today-feed-time")!.textContent).toBe("Yesterday");
    });

    it("open the first chapter when the reference is clicked", async () => {
      feedBySpan({ recent: [readingItem({ userId: ME })] });
      setup();
      await flush();

      act(() => q<HTMLButtonElement>(".sb-today-feed-reference")!.click());

      expect(onOpenPassage).toHaveBeenCalledWith({
        bookId: "EXO",
        chapter: 14,
      });
    });
  });

  describe("row order", () => {
    it("keeps the manager's order", async () => {
      feedBySpan({
        recent: [noteItem(), crossedPathsItem(), readingItem()],
      });
      setup();
      await flush();

      expect(
        rows().map((row) =>
          row.className.includes("sb-today-feed-row-note")
            ? "note"
            : row.className.includes("sb-today-feed-row-crossed-paths")
              ? "crossed-paths"
              : "reading"
        )
      ).toEqual(["note", "crossed-paths", "reading"]);
    });
  });
});

describe("formatFeedTime", () => {
  const t = mockTranslate;
  const nowMs = NOW.getTime();

  it("gives the clock time for today", () => {
    expect(formatFeedTime(nowMs - 2 * HOUR * 1000, "en", t, nowMs)).toBe(
      "4:00 PM"
    );
  });

  it("says 'Yesterday' for yesterday, however late in the day", () => {
    const lateYesterday = new Date(NOW);
    lateYesterday.setDate(lateYesterday.getDate() - 1);
    lateYesterday.setHours(23, 59);
    expect(formatFeedTime(lateYesterday.getTime(), "en", t, nowMs)).toBe(
      "Yesterday"
    );
  });

  it("gives the date for anything older this year", () => {
    expect(formatFeedTime(nowMs - 10 * DAY * 1000, "en", t, nowMs)).toBe(
      "May 7"
    );
  });

  it("adds the year for another year", () => {
    expect(formatFeedTime(nowMs - 400 * DAY * 1000, "en", t, nowMs)).toBe(
      "Apr 12, 2025"
    );
  });
});
