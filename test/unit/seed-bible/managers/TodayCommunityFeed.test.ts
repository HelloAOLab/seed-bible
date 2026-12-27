import {
  buildCommunityFeed,
  groupCrossedPaths,
  groupDailyReading,
  noteFeedItems,
  startOfLocalDay,
  gameFeedItems,
  type GameFeedItem,
} from "@packages/seed-bible/seed-bible/managers/TodayCommunityFeed";
import type { ReadingEvent } from "@packages/seed-bible/seed-bible/managers/ReadingHistoryManager";
import type { GameResults } from "@packages/seed-bible/seed-bible/managers/fiveVerses/game";
import type { Annotation } from "@packages/seed-bible/seed-bible/managers/AnnotationsManager";

/** Noon local time on a fixed day, so no event straddles midnight by accident. */
const DAY = startOfLocalDay(
  Math.floor(new Date(2026, 4, 17, 12).getTime() / 1000)
);
const HOUR = 60 * 60;
const MINUTE = 60;

/** Local day `offset` days after the fixed day, in unix seconds. */
function dayAt(offset: number): number {
  const date = new Date(DAY * 1000);
  date.setDate(date.getDate() + offset);
  return Math.floor(date.getTime() / 1000);
}

function event(
  userId: string,
  bookId: string,
  chapter: number,
  start: number,
  durationSeconds: number
): ReadingEvent {
  return { userId, bookId, chapter, start, end: start + durationSeconds };
}

function note(
  id: string,
  overrides: Partial<Annotation> & {
    createdAtMs?: number | null;
    replyTo?: string | null;
    html?: string;
  } = {}
): Annotation {
  const { createdAtMs, replyTo, html, ...rest } = overrides;
  return {
    id,
    bookId: "COL",
    chapterNumber: 3,
    verseNumber: 12,
    data: {
      type: "comment",
      html: html ?? "<p>Compassion is listed first.</p>",
      createdAtMs: createdAtMs === undefined ? dayAt(0) * 1000 : createdAtMs,
      replyTo,
    },
    ...rest,
  };
}

const WIDE_SPAN = { from: dayAt(-30), to: dayAt(1) };

describe("groupCrossedPaths", () => {
  it("returns nothing when nobody shares a chapter", () => {
    const items = groupCrossedPaths(
      new Map([
        ["a", [event("a", "JHN", 2, dayAt(0) + 8 * HOUR, 10 * MINUTE)]],
        ["b", [event("b", "JHN", 3, dayAt(0) + 9 * HOUR, 10 * MINUTE)]],
      ])
    );
    expect(items).toEqual([]);
  });

  it("joins two readers who read the same chapter", () => {
    const items = groupCrossedPaths(
      new Map([
        ["a", [event("a", "JHN", 2, dayAt(0) + 8 * HOUR, 10 * MINUTE)]],
        ["b", [event("b", "JHN", 2, dayAt(0) + 9 * HOUR, 10 * MINUTE)]],
      ])
    );
    expect(items).toEqual([
      expect.objectContaining({
        type: "crossed-paths",
        bookId: "JHN",
        chapters: [2],
        userIds: ["a", "b"],
      }),
    ]);
  });

  it("places the item at the most recent of the shared readings", () => {
    const later = dayAt(0) + 9 * HOUR;
    const [item] = groupCrossedPaths(
      new Map([
        ["a", [event("a", "JHN", 2, dayAt(0) + 8 * HOUR, 10 * MINUTE)]],
        ["b", [event("b", "JHN", 2, later, 10 * MINUTE)]],
      ])
    );
    expect(item?.time).toBe(later + 10 * MINUTE);
  });

  it("folds chapters of one book read by the same readers into one item", () => {
    const items = groupCrossedPaths(
      new Map([
        [
          "a",
          [
            event("a", "COL", 3, dayAt(0), 10 * MINUTE),
            event("a", "COL", 4, dayAt(0) + HOUR, 10 * MINUTE),
          ],
        ],
        [
          "b",
          [
            event("b", "COL", 4, dayAt(0) + 2 * HOUR, 10 * MINUTE),
            event("b", "COL", 3, dayAt(0) + 3 * HOUR, 10 * MINUTE),
          ],
        ],
      ])
    );
    expect(items).toHaveLength(1);
    expect(items[0]?.chapters).toEqual([3, 4]);
  });

  it("keeps chapters shared by different reader sets apart", () => {
    const items = groupCrossedPaths(
      new Map([
        [
          "a",
          [
            event("a", "COL", 3, dayAt(0), 10 * MINUTE),
            event("a", "COL", 4, dayAt(0), 10 * MINUTE),
          ],
        ],
        ["b", [event("b", "COL", 3, dayAt(0) + HOUR, 10 * MINUTE)]],
        ["c", [event("c", "COL", 4, dayAt(0) + 2 * HOUR, 10 * MINUTE)]],
      ])
    );
    expect(items.map((item) => [item.userIds, item.chapters])).toEqual(
      expect.arrayContaining([
        [["a", "b"], [3]],
        [["a", "c"], [4]],
      ])
    );
    expect(items).toHaveLength(2);
  });

  it("lists readers in the order the caller gave them", () => {
    const [item] = groupCrossedPaths(
      new Map([
        ["me", [event("me", "JHN", 2, dayAt(0) + 2 * HOUR, 10 * MINUTE)]],
        ["b", [event("b", "JHN", 2, dayAt(0), 10 * MINUTE)]],
      ])
    );
    expect(item?.userIds).toEqual(["me", "b"]);
  });

  it("sorts newest first", () => {
    const items = groupCrossedPaths(
      new Map([
        [
          "a",
          [
            event("a", "JHN", 2, dayAt(-1), 10 * MINUTE),
            event("a", "GEN", 6, dayAt(0), 10 * MINUTE),
          ],
        ],
        [
          "b",
          [
            event("b", "JHN", 2, dayAt(-1), 10 * MINUTE),
            event("b", "GEN", 6, dayAt(0), 10 * MINUTE),
          ],
        ],
      ])
    );
    expect(items.map((item) => item.bookId)).toEqual(["GEN", "JHN"]);
  });
});

describe("groupDailyReading", () => {
  it("returns nothing for a reader with no events", () => {
    expect(groupDailyReading("a", [])).toEqual([]);
  });

  it("shows only the book the reader spent the most time in that day", () => {
    const items = groupDailyReading("a", [
      event("a", "JHN", 2, dayAt(0) + 8 * HOUR, 10 * MINUTE),
      event("a", "JHN", 3, dayAt(0) + 8 * HOUR + 10 * MINUTE, 10 * MINUTE),
      event("a", "JHN", 4, dayAt(0) + 8 * HOUR + 20 * MINUTE, 5 * MINUTE),
      event("a", "JHN", 5, dayAt(0) + 8 * HOUR + 25 * MINUTE, 5 * MINUTE),
      event("a", "ROM", 3, dayAt(0) + 10 * HOUR, 5 * MINUTE),
    ]);
    expect(items).toEqual([
      expect.objectContaining({
        type: "reading",
        userId: "a",
        bookId: "JHN",
        chapters: [2, 3, 4, 5],
      }),
    ]);
  });

  it("sums a book's time across its chapters, not per chapter", () => {
    // Romans has the single longest sitting; John has more time in total.
    const items = groupDailyReading("a", [
      event("a", "JHN", 2, dayAt(0) + 8 * HOUR, 8 * MINUTE),
      event("a", "JHN", 3, dayAt(0) + 9 * HOUR, 8 * MINUTE),
      event("a", "ROM", 3, dayAt(0) + 10 * HOUR, 12 * MINUTE),
    ]);
    expect(items.map((item) => item.bookId)).toEqual(["JHN"]);
  });

  it("makes one item per local day", () => {
    const items = groupDailyReading("a", [
      event("a", "JHN", 2, dayAt(0) + 8 * HOUR, 10 * MINUTE),
      event("a", "EXO", 14, dayAt(-1) + 8 * HOUR, 10 * MINUTE),
    ]);
    expect(items.map((item) => item.bookId)).toEqual(["JHN", "EXO"]);
  });

  it("dates the item by the reader's last reading in that book that day", () => {
    const last = dayAt(0) + 10 * HOUR;
    const [item] = groupDailyReading("a", [
      event("a", "JHN", 2, dayAt(0) + 8 * HOUR, 10 * MINUTE),
      event("a", "JHN", 3, last, 10 * MINUTE),
    ]);
    expect(item?.time).toBe(last + 10 * MINUTE);
  });

  it("dedupes a chapter read in several sittings", () => {
    const [item] = groupDailyReading("a", [
      event("a", "JHN", 2, dayAt(0) + 8 * HOUR, 10 * MINUTE),
      event("a", "JHN", 2, dayAt(0) + 12 * HOUR, 10 * MINUTE),
    ]);
    expect(item?.chapters).toEqual([2]);
  });

  it("keeps a sitting that runs past midnight on the day it started", () => {
    const items = groupDailyReading("a", [
      event("a", "JHN", 2, dayAt(1) - 5 * MINUTE, 10 * MINUTE),
    ]);
    expect(items).toHaveLength(1);
    expect(items[0]?.id).toBe(`reading:a:${dayAt(0)}`);
  });

  it("breaks a tie on time toward the book read most recently", () => {
    const items = groupDailyReading("a", [
      event("a", "JHN", 2, dayAt(0) + 8 * HOUR, 10 * MINUTE),
      event("a", "ROM", 3, dayAt(0) + 9 * HOUR, 10 * MINUTE),
    ]);
    expect(items.map((item) => item.bookId)).toEqual(["ROM"]);
  });
});

describe("noteFeedItems", () => {
  it("turns a note into a feed item with its verses and time", () => {
    const items = noteFeedItems(new Map([["a", [note("n1")]]]), WIDE_SPAN);
    expect(items).toEqual([
      {
        type: "note",
        id: "note:a:n1",
        userId: "a",
        bookId: "COL",
        chapter: 3,
        translationId: null,
        verses: [12],
        html: "<p>Compassion is listed first.</p>",
        isReply: false,
        time: dayAt(0),
      },
    ]);
  });

  it("carries the translation a note was written in", () => {
    const [item] = noteFeedItems(
      new Map([["a", [note("n1", { translationId: "KJV" })]]]),
      WIDE_SPAN
    );
    expect(item?.translationId).toBe("KJV");
  });

  it("marks a reply", () => {
    const [item] = noteFeedItems(
      new Map([["a", [note("n1", { replyTo: "n0" })]]]),
      WIDE_SPAN
    );
    expect(item?.isReply).toBe(true);
  });

  it("expands a verse range into sorted verses", () => {
    const [item] = noteFeedItems(
      new Map([
        ["a", [note("n1", { verseNumber: null, verseNumbers: [7, 3, 4] })]],
      ]),
      WIDE_SPAN
    );
    expect(item?.verses).toEqual([3, 4, 7]);
  });

  it("leaves out a note with no timestamp", () => {
    expect(
      noteFeedItems(
        new Map([["a", [note("n1", { createdAtMs: null })]]]),
        WIDE_SPAN
      )
    ).toEqual([]);
  });

  it("leaves out a note written outside the window", () => {
    expect(
      noteFeedItems(
        new Map([["a", [note("n1", { createdAtMs: dayAt(-40) * 1000 })]]]),
        WIDE_SPAN
      )
    ).toEqual([]);
  });

  it("sorts newest first across users", () => {
    const items = noteFeedItems(
      new Map([
        ["a", [note("old", { createdAtMs: dayAt(-2) * 1000 })]],
        ["b", [note("new", { createdAtMs: dayAt(0) * 1000 })]],
      ]),
      WIDE_SPAN
    );
    expect(items.map((item) => item.id)).toEqual(["note:b:new", "note:a:old"]);
  });
});

describe("buildCommunityFeed", () => {
  it("returns nothing for no members", () => {
    expect(
      buildCommunityFeed({
        eventsByReader: new Map(),
        notesByUser: new Map(),
        span: WIDE_SPAN,
        crossedPaths: true,
      })
    ).toEqual([]);
  });

  describe("the guessing game", () => {
    /** Someone's day, finished at an hour of the day `offset` from the fixed one. */
    const played = (points: number[], offset: number, hour: number) => ({
      points,
      completedAtMs: (dayAt(offset) + hour * HOUR) * 1000,
    });
    const GOOD = [200, 200, 200, 200, 200];
    const FAIR = [200, 80, 30, 0, 0];
    const games = (nowOffset: number, span = WIDE_SPAN) =>
      buildCommunityFeed({
        eventsByReader: new Map(),
        notesByUser: new Map(),
        gamesByUser: new Map<string, GameResults>([
          [
            "me",
            {
              "2026-05-17": played(FAIR, 0, 9),
              "2026-05-10": played(GOOD, -7, 9),
            },
          ],
          ["jonah", { "2026-05-17": played(GOOD, 0, 7) }],
          // Two days late.
          ["ruth", { "2026-05-17": played(GOOD, 2, 12) }],
        ]),
        span,
        crossedPaths: true,
        nowMs: (dayAt(nowOffset) + 13 * HOUR) * 1000,
      }) as GameFeedItem[];

    it("is one row a day, with everyone who played that day, best first", () => {
      const [today, weekAgo] = games(0);
      expect(today).toMatchObject({
        date: "2026-05-17",
        isOver: false,
        time: dayAt(0) + 9 * HOUR,
        scores: [
          { userId: "jonah", points: GOOD },
          { userId: "me", points: FAIR },
        ],
      });
      expect(weekAgo).toMatchObject({
        date: "2026-05-10",
        scores: [{ userId: "me", points: GOOD }],
        time: dayAt(-7) + 9 * HOUR,
      });
    });

    it("names a winner only once the day is over everywhere", () => {
      const closes = Date.parse("2026-05-18T12:00:00Z");
      const on = "2026-05-17";
      const rowAt = (nowMs: number, results: Record<string, number>) =>
        gameFeedItems(
          new Map(
            Object.entries(results).map(([userId, completedAtMs]) => [
              userId,
              {
                [on]: { points: userId === "cal" ? GOOD : FAIR, completedAtMs },
              },
            ])
          ),
          { from: 0, to: nowMs / 1000 },
          nowMs
        )[0]!;
      const ann = { ann: closes - 20 * 3600_000, ben: closes - 19 * 3600_000 };

      // Past midnight for most, but Cal, further west, still has time.
      expect(rowAt(closes - 5 * 3600_000, ann).isOver).toBe(false);
      const withCal = { ...ann, cal: closes - 3600_000 };
      const settled = rowAt(closes, withCal);
      expect(settled).toMatchObject({ isOver: true, time: closes / 1000 });
      expect(settled.scores[0]!.userId).toBe("cal");
      // Too late to take it.
      expect(rowAt(closes + 1, { ...ann, cal: closes }).scores).toHaveLength(2);
    });

    it("is in only one stretch of the feed", () => {
      const closes = Date.parse("2026-05-18T12:00:00Z") / 1000;
      const older = { from: dayAt(-30), to: closes - 1 };
      const newer = { from: closes, to: dayAt(3) };
      expect(games(2, older).map(({ date }) => date)).toEqual(["2026-05-10"]);
      expect(games(2, newer).map(({ date }) => date)).toEqual(["2026-05-17"]);
    });
  });

  it("interleaves notes, crossed paths and reading newest first", () => {
    const items = buildCommunityFeed({
      eventsByReader: new Map([
        [
          "me",
          [
            event("me", "COL", 3, dayAt(0) + 8 * HOUR, 10 * MINUTE),
            event("me", "EXO", 14, dayAt(-1) + 8 * HOUR, 10 * MINUTE),
          ],
        ],
        ["jonah", [event("jonah", "COL", 3, dayAt(0) + 9 * HOUR, 10 * MINUTE)]],
      ]),
      notesByUser: new Map([
        ["me", [note("n1", { createdAtMs: (dayAt(0) + 10 * HOUR) * 1000 })]],
      ]),
      span: WIDE_SPAN,
      crossedPaths: true,
    });
    expect(items.map((item) => item.type)).toEqual([
      "note",
      "crossed-paths",
      "reading",
    ]);
    expect(items[2]).toEqual(
      expect.objectContaining({ userId: "me", bookId: "EXO", chapters: [14] })
    );
  });

  it("shows shared chapters once, as crossed paths, not again per reader", () => {
    const items = buildCommunityFeed({
      eventsByReader: new Map([
        ["me", [event("me", "COL", 3, dayAt(0) + 8 * HOUR, 10 * MINUTE)]],
        ["jonah", [event("jonah", "COL", 3, dayAt(0) + 9 * HOUR, 10 * MINUTE)]],
      ]),
      notesByUser: new Map(),
      span: WIDE_SPAN,
      crossedPaths: true,
    });
    expect(items.map((item) => item.type)).toEqual(["crossed-paths"]);
  });

  it("keeps a reader's unshared chapters of a crossed book as their own reading", () => {
    const items = buildCommunityFeed({
      eventsByReader: new Map([
        [
          "me",
          [
            event("me", "COL", 3, dayAt(0) + 8 * HOUR, 10 * MINUTE),
            event(
              "me",
              "COL",
              4,
              dayAt(0) + 8 * HOUR + 10 * MINUTE,
              10 * MINUTE
            ),
          ],
        ],
        ["jonah", [event("jonah", "COL", 3, dayAt(0) + 9 * HOUR, 10 * MINUTE)]],
      ]),
      notesByUser: new Map(),
      span: WIDE_SPAN,
      crossedPaths: true,
    });
    expect(
      items.map((item) => [
        item.type,
        "bookId" in item && item.bookId,
        "chapters" in item && item.chapters,
      ])
    ).toEqual([
      ["crossed-paths", "COL", [3]],
      ["reading", "COL", [4]],
    ]);
  });

  it("falls back to a reader's next book when their top book was all shared", () => {
    const items = buildCommunityFeed({
      eventsByReader: new Map([
        [
          "a",
          [
            event("a", "JHN", 3, dayAt(0) + 8 * HOUR, 30 * MINUTE),
            event("a", "ROM", 3, dayAt(0) + 9 * HOUR, 5 * MINUTE),
          ],
        ],
        ["b", [event("b", "JHN", 3, dayAt(0) + 10 * HOUR, 10 * MINUTE)]],
      ]),
      notesByUser: new Map(),
      span: WIDE_SPAN,
      crossedPaths: true,
    });
    expect(items).toEqual([
      expect.objectContaining({
        type: "crossed-paths",
        bookId: "JHN",
        userIds: ["a", "b"],
      }),
      expect.objectContaining({
        type: "reading",
        userId: "a",
        bookId: "ROM",
        chapters: [3],
      }),
    ]);
  });

  it("leaves a reader outside the crossed paths alone, even in the same book", () => {
    const items = buildCommunityFeed({
      eventsByReader: new Map([
        ["a", [event("a", "COL", 3, dayAt(0) + 8 * HOUR, 10 * MINUTE)]],
        ["b", [event("b", "COL", 3, dayAt(0) + 9 * HOUR, 10 * MINUTE)]],
        ["c", [event("c", "COL", 4, dayAt(0) + 10 * HOUR, 10 * MINUTE)]],
      ]),
      notesByUser: new Map(),
      span: WIDE_SPAN,
      crossedPaths: true,
    });
    expect(
      items.map((item) => [item.type, "userId" in item ? item.userId : null])
    ).toEqual([
      ["reading", "c"],
      ["crossed-paths", null],
    ]);
  });

  it("does not group crossed paths when told not to (the 'all' window)", () => {
    const items = buildCommunityFeed({
      eventsByReader: new Map([
        ["me", [event("me", "COL", 3, dayAt(0) + 8 * HOUR, 10 * MINUTE)]],
        ["jonah", [event("jonah", "COL", 3, dayAt(0) + 9 * HOUR, 10 * MINUTE)]],
      ]),
      notesByUser: new Map(),
      span: WIDE_SPAN,
      crossedPaths: false,
    });
    expect(
      items.map((item) => [item.type, "userId" in item && item.userId])
    ).toEqual([
      ["reading", "jonah"],
      ["reading", "me"],
    ]);
  });

  it("ignores events that start outside the window", () => {
    const items = buildCommunityFeed({
      eventsByReader: new Map([
        ["me", [event("me", "COL", 3, dayAt(-40), 10 * MINUTE)]],
      ]),
      notesByUser: new Map(),
      span: WIDE_SPAN,
      crossedPaths: true,
    });
    expect(items).toEqual([]);
  });

  // The events query and the timeline both file a sitting under the day it
  // started, so picking that day has to show it.
  it("keeps a sitting that runs past midnight in the day it started", () => {
    const items = buildCommunityFeed({
      eventsByReader: new Map([
        ["me", [event("me", "COL", 3, dayAt(1) - 10 * MINUTE, 30 * MINUTE)]],
      ]),
      notesByUser: new Map(),
      span: { from: dayAt(0), to: dayAt(1) - 1 },
      crossedPaths: false,
    });
    expect(items).toEqual([
      expect.objectContaining({ id: `reading:me:${dayAt(0)}`, chapters: [3] }),
    ]);
  });

  it("ignores events too short to be reading", () => {
    const items = buildCommunityFeed({
      eventsByReader: new Map([
        [
          "me",
          [
            event("me", "COL", 3, dayAt(0) + 8 * HOUR, 10 * MINUTE),
            // Paged through on the way to chapter 3.
            event("me", "COL", 9, dayAt(0) + 8 * HOUR - 30, 20),
          ],
        ],
      ]),
      notesByUser: new Map(),
      span: WIDE_SPAN,
      crossedPaths: true,
    });
    expect(items).toEqual([expect.objectContaining({ chapters: [3] })]);
  });

  it("honours a custom minimum duration", () => {
    const items = buildCommunityFeed({
      eventsByReader: new Map([
        ["me", [event("me", "COL", 3, dayAt(0) + 8 * HOUR, 20)]],
      ]),
      notesByUser: new Map(),
      span: WIDE_SPAN,
      crossedPaths: true,
      minDurationSeconds: 0,
    });
    expect(items).toHaveLength(1);
  });
});
