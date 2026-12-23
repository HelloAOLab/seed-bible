import {
  CHURCH_GROUP_ID,
  defaultTodayLayout,
  findChurchTodayGroup,
  findFeaturedPlanStartDate,
  flattenTodayLayout,
  insertChurchTodaySection,
  isAnnouncementCurrent,
  moveTodayGroup,
  moveTodayGroupTo,
  moveTodaySection,
  moveTodaySectionTo,
  removeChurchTodaySection,
  resolveTodayLayout,
  setTodaySectionHidden,
  TODAY_LAYOUT_LIMITS,
  todayLayoutSchema,
  updateChurchTodayGroup,
  updateChurchTodaySection,
  type ChurchTodaySection,
  type TodayLayout,
} from "@packages/seed-bible/seed-bible/managers/todayLayout";
import { parseCustomization } from "@packages/seed-bible/seed-bible/managers/customizationModel";

function announcement(id: string, title = id): ChurchTodaySection {
  return { id, type: "announcement", title };
}

/** The layout as ids in order, the group as `[` and `]`. */
function shape(layout: TodayLayout): string[] {
  return flattenTodayLayout(layout).map((slot) => {
    switch (slot.kind) {
      case "groupStart":
        return "[";
      case "groupEnd":
        return "]";
      case "personal":
        return slot.section.type;
      case "church":
        return slot.section.id;
    }
  });
}

const withTwo = (): TodayLayout =>
  insertChurchTodaySection(
    insertChurchTodaySection(defaultTodayLayout(), announcement("a")),
    announcement("b")
  );

describe("todayLayout", () => {
  it("defaults to Seed Bible's order with an empty church group after Resume", () => {
    expect(shape(resolveTodayLayout(undefined))).toEqual([
      "resume",
      "[",
      "]",
      "verseOfTheDay",
      "bookmarks",
      "search",
      "friends",
    ]);
  });

  it("adds new church sections to the end of the group, or before a chosen place", () => {
    expect(shape(withTwo())).toEqual([
      "resume",
      "[",
      "a",
      "b",
      "]",
      "verseOfTheDay",
      "bookmarks",
      "search",
      "friends",
    ]);
    // Index 0 is before Resume, outside the group.
    expect(
      shape(insertChurchTodaySection(withTwo(), announcement("c"), 0))[0]
    ).toBe("c");
  });

  it("moves a church section out of the group past its edge, and back in", () => {
    const out = moveTodaySection(withTwo(), "a", -1);
    expect(shape(out).slice(0, 5)).toEqual(["resume", "a", "[", "b", "]"]);
    expect(shape(moveTodaySection(out, "a", 1))).toEqual(shape(withTwo()));
  });

  it("jumps a built-in section over the whole group", () => {
    const moved = moveTodaySection(withTwo(), "resume", 1);
    expect(shape(moved).slice(0, 5)).toEqual(["[", "a", "b", "]", "resume"]);
    expect(shape(moveTodaySection(moved, "resume", -1))).toEqual(
      shape(withTwo())
    );
  });

  it("drops a dragged section anywhere it can go, in one move", () => {
    // withTwo(): resume [ a b ] verseOfTheDay bookmarks search friends
    // Without "b", index 5 is before bookmarks.
    expect(shape(moveTodaySectionTo(withTwo(), "b", 5))).toEqual([
      "resume",
      "[",
      "a",
      "]",
      "verseOfTheDay",
      "b",
      "bookmarks",
      "search",
      "friends",
    ]);
    // Within the group: without "a", index 3 is the group's end.
    expect(shape(moveTodaySectionTo(withTwo(), "a", 3)).slice(0, 5)).toEqual([
      "resume",
      "[",
      "b",
      "a",
      "]",
    ]);
    // A built-in section to the very top.
    expect(shape(moveTodaySectionTo(withTwo(), "search", 0))[0]).toBe("search");
  });

  it("moves the church group whole, with its sections, past the others", () => {
    // withTwo(): resume [ a b ] verseOfTheDay bookmarks search friends
    // Without the group, index 3 is before search.
    expect(shape(moveTodayGroupTo(withTwo(), 3))).toEqual([
      "resume",
      "verseOfTheDay",
      "bookmarks",
      "[",
      "a",
      "b",
      "]",
      "search",
      "friends",
    ]);
    expect(shape(moveTodayGroupTo(withTwo(), 0)).slice(0, 4)).toEqual([
      "[",
      "a",
      "b",
      "]",
    ]);
    const down = moveTodayGroup(withTwo(), 1);
    expect(shape(down).slice(0, 6)).toEqual([
      "resume",
      "verseOfTheDay",
      "[",
      "a",
      "b",
      "]",
    ]);
    expect(shape(moveTodayGroup(down, -1))).toEqual(shape(withTwo()));
  });

  it("leaves the layout alone when the group can't move", () => {
    const top = moveTodayGroupTo(withTwo(), 0);
    expect(moveTodayGroup(top, -1)).toBe(top);
    const bottom = moveTodayGroupTo(withTwo(), 99);
    expect(moveTodayGroup(bottom, 1)).toBe(bottom);
    const layout = withTwo();
    expect(moveTodayGroupTo(layout, 1)).toBe(layout);
    const noGroup: TodayLayout = [{ type: "resume" }, { type: "search" }];
    expect(moveTodayGroup(noGroup, 1)).toBe(noGroup);
  });

  it("won't drop a built-in section inside the church group", () => {
    const layout = withTwo();
    // Without "search", index 2 is between "[" and "a".
    expect(moveTodaySectionTo(layout, "search", 2)).toBe(layout);
    expect(moveTodaySectionTo(layout, "friends", 4)).toBe(layout);
    expect(moveTodaySectionTo(layout, "missing", 0)).toBe(layout);
  });

  it("leaves the layout alone when a section is already at an end", () => {
    const layout = withTwo();
    expect(moveTodaySection(layout, "friends", 1)).toBe(layout);
    expect(moveTodaySection(layout, "missing", 1)).toBe(layout);
  });

  it("hides, updates and removes sections", () => {
    let layout = setTodaySectionHidden(withTwo(), "search", true);
    layout = updateChurchTodaySection(layout, "a", {
      title: "Christmas",
      body: "",
    });
    layout = removeChurchTodaySection(layout, "b");
    layout = updateChurchTodayGroup(layout, { heading: "Our church" });
    const group = findChurchTodayGroup(layout)!;
    expect(group.heading).toBe("Our church");
    expect(group.sections).toEqual([
      { id: "a", type: "announcement", title: "Christmas" },
    ]);
    expect(layout).toContainEqual({ type: "search", hidden: true });
    expect(CHURCH_GROUP_ID).toBe("churchGroup");
  });

  it("stops adding church sections at the limit", () => {
    let layout = defaultTodayLayout();
    for (let i = 0; i < TODAY_LAYOUT_LIMITS.churchSections + 2; i++) {
      layout = insertChurchTodaySection(layout, announcement(`s${i}`));
    }
    expect(findChurchTodayGroup(layout)!.sections).toHaveLength(
      TODAY_LAYOUT_LIMITS.churchSections
    );
  });

  it("reads a stored layout, dropping only the entries it can't use", () => {
    const parsed = todayLayoutSchema.parse([
      { type: "search" },
      { type: "search" },
      { type: "someFutureSection", id: "x" },
      { id: "n", type: "announcement" },
      {
        type: "churchGroup",
        collapsible: true,
        sections: [
          announcement("a"),
          { id: "r", type: "recentContent", count: 99 },
          { id: "bad", type: "readingPlan", planLocator: 5 },
        ],
      },
    ]);
    expect(shape(parsed)).toEqual([
      "search",
      "n",
      "[",
      "a",
      "r",
      "bad",
      "]",
      "resume",
      "verseOfTheDay",
      "bookmarks",
      "friends",
    ]);
    const group = findChurchTodayGroup(parsed)!;
    // An out-of-range count falls back; a bad plan locator is just unset.
    expect(group.sections[1]).toMatchObject({ count: 3 });
    expect(group.sections[2]).toEqual({ id: "bad", type: "readingPlan" });
    // An announcement saved without a title is kept, as a draft to finish.
    expect(parsed).toContainEqual({ id: "n", type: "announcement", title: "" });
  });

  it("keeps an announcement's empty title when another of its fields changes", () => {
    const layout = updateChurchTodaySection(
      [
        {
          type: "churchGroup",
          collapsible: true,
          sections: [announcement("a", "")],
        },
      ],
      "a",
      { body: "Join us at 6pm" }
    );
    expect(findChurchTodayGroup(layout)!.sections).toEqual([
      { id: "a", type: "announcement", title: "", body: "Join us at 6pm" },
    ]);
    // It's still there once saved and read back.
    expect(
      findChurchTodayGroup(todayLayoutSchema.parse(layout))!.sections
    ).toHaveLength(1);
  });

  it("keeps a branding whose layout is broken, without the layout", () => {
    const customization = parseCustomization({
      id: "customization_1",
      name: "Cedar Hill",
      variants: [
        {
          id: "v",
          name: "Light",
          baseTheme: "light",
          themes: {},
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      defaultVariantId: "v",
      createdAt: 1,
      updatedAt: 1,
      todayLayout: "not a layout",
    });
    expect(customization).not.toBeNull();
    expect(customization!.todayLayout).toBeUndefined();
  });

  it("shows an announcement only between its dates", () => {
    const dates = { startDate: "2026-12-01", endDate: "2026-12-24" };
    expect(isAnnouncementCurrent(dates, "2026-11-30")).toBe(false);
    expect(isAnnouncementCurrent(dates, "2026-12-01")).toBe(true);
    expect(isAnnouncementCurrent(dates, "2026-12-24")).toBe(true);
    expect(isAnnouncementCurrent(dates, "2026-12-25")).toBe(false);
    expect(isAnnouncementCurrent({}, "2030-01-01")).toBe(true);
  });
});

describe("findFeaturedPlanStartDate", () => {
  const layout = (changes: object): TodayLayout => [
    {
      type: "churchGroup",
      collapsible: true,
      sections: [
        {
          id: "p",
          type: "readingPlan",
          planLocator: "rec.year",
          startDate: "2026-10-01",
          ...changes,
        },
      ],
    },
  ];

  it("finds the day the church began a plan it features", () => {
    expect(findFeaturedPlanStartDate(layout({}), "rec.year")).toBe(
      "2026-10-01"
    );
  });

  it("is null for another plan, a hidden section or no date", () => {
    expect(findFeaturedPlanStartDate(layout({}), "rec.other")).toBeNull();
    expect(
      findFeaturedPlanStartDate(layout({ hidden: true }), "rec.year")
    ).toBeNull();
    expect(
      findFeaturedPlanStartDate(layout({ startDate: undefined }), "rec.year")
    ).toBeNull();
  });
});
