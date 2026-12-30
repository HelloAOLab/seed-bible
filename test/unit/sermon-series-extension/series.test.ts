import {
  emptyDraft,
  hasProblems,
  newWeek,
  parseDraft,
  seriesItems,
  seriesProblems,
  weekItems,
  weekProblems,
  type WeekDraft,
} from "@packages/sermon-series-extension/src/series";

const STRINGS: Record<string, string> = {
  "week-heading": "Week {{number}}",
  "week-heading-titled": "Week {{number}}: {{title}}",
  "discussion-step-title": "Discuss",
  "link-step-title": "{{heading}}: sermon",
};

const t = (key: string, options: Record<string, unknown> = {}) =>
  (STRINGS[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_, name: string) =>
    String(options[name])
  );

const week = (fields: Partial<WeekDraft>): WeekDraft => ({
  ...newWeek(),
  bookId: "JHN",
  chapter: "3",
  ...fields,
});

describe("weekProblems", () => {
  it("accepts a passage with just a book and chapter", () => {
    expect(weekProblems(week({}))).toEqual([]);
  });

  it("needs a book and a whole-number chapter", () => {
    expect(weekProblems(week({ bookId: "", chapter: "" }))).toEqual([
      "book",
      "chapter",
    ]);
    expect(weekProblems(week({ chapter: "3.5" }))).toEqual(["chapter"]);
    expect(weekProblems(week({ chapter: "0" }))).toEqual(["chapter"]);
  });

  it("needs verses in order, with a first verse before a last", () => {
    expect(weekProblems(week({ fromVerse: "16", toVerse: "21" }))).toEqual([]);
    expect(weekProblems(week({ fromVerse: "16" }))).toEqual([]);
    expect(weekProblems(week({ fromVerse: "21", toVerse: "16" }))).toEqual([
      "verses",
    ]);
    expect(weekProblems(week({ toVerse: "16" }))).toEqual(["verses"]);
    expect(weekProblems(week({ fromVerse: "a" }))).toEqual(["verses"]);
  });

  it("only takes https links", () => {
    expect(weekProblems(week({ link: "https://example.org/s1" }))).toEqual([]);
    expect(weekProblems(week({ link: "http://example.org/s1" }))).toEqual([
      "link",
    ]);
    expect(weekProblems(week({ link: "example.org" }))).toEqual(["link"]);
    expect(
      weekProblems(week({ link: "https://seedbible.org:x@example.org/" }))
    ).toEqual(["link"]);
  });
});

describe("seriesProblems", () => {
  it("needs a title only for a new series", () => {
    const draft = { ...emptyDraft(), weeks: [week({})] };

    expect(seriesProblems(draft).title).toBe(true);
    expect(
      hasProblems(seriesProblems({ ...draft, target: "playlist-1" }))
    ).toBe(false);
  });
});

describe("weekItems", () => {
  it("makes the passage, discussion and link steps", () => {
    const items = weekItems(
      week({
        title: " New birth ",
        fromVerse: "1",
        toVerse: "21",
        bigIdea: " God gives new life. ",
        questions: "What is new birth?\n\n  Why does it matter? \n",
        link: " https://example.org/sermons/1 ",
      }),
      1,
      t
    );

    expect(items).toEqual([
      {
        type: "passage",
        passage: { bookId: "JHN", chapter: 3, verse: 1, endVerse: 21 },
        noteTitle: "Week 1: New birth",
        note: "God gives new life.",
      },
      {
        type: "note",
        title: "Discuss",
        text: "1. What is new birth?\n2. Why does it matter?",
      },
      {
        type: "link",
        url: "https://example.org/sermons/1",
        title: "Week 1: New birth: sermon",
      },
    ]);
  });

  it("makes only the passage step for a week with nothing else", () => {
    expect(weekItems(week({}), 4, t)).toEqual([
      {
        type: "passage",
        passage: { bookId: "JHN", chapter: 3 },
        noteTitle: "Week 4",
      },
    ]);
  });

  it("reads a range of one verse as that verse", () => {
    expect(weekItems(week({ fromVerse: "16", toVerse: "16" }), 1, t)).toEqual([
      {
        type: "passage",
        passage: { bookId: "JHN", chapter: 3, verse: 16 },
        noteTitle: "Week 1",
      },
    ]);
  });

  it("numbers the weeks in order across the series", () => {
    const items = seriesItems(
      { ...emptyDraft(), weeks: [week({}), week({ bookId: "ROM" })] },
      t
    );

    expect(
      items.map((item) => item.type === "passage" && item.noteTitle)
    ).toEqual(["Week 1", "Week 2"]);
  });
});

describe("parseDraft", () => {
  it("reads back a draft it stored", () => {
    const draft = { ...emptyDraft(), title: "Lent" };

    expect(parseDraft(JSON.parse(JSON.stringify(draft)))).toEqual(draft);
  });

  it("refuses anything that isn't a draft", () => {
    expect(parseDraft(null)).toBeNull();
    expect(parseDraft("draft")).toBeNull();
    expect(parseDraft({ ...emptyDraft(), weeks: [] })).toBeNull();
    expect(parseDraft({ ...emptyDraft(), weeks: [{ title: 3 }] })).toBeNull();
  });
});
