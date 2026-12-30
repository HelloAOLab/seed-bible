import {
  itemType,
  matchesItemFilters,
  matchesNoteFilters,
  NO_FILTERS,
  parsePassageQuery,
  type ItemFilters,
} from "@packages/seed-bible/seed-bible/components/CustomizationEditPane/itemFilterRules";
import type {
  ContentItem,
  ContentReference,
} from "@packages/seed-bible/seed-bible/managers/customContent/schema";
import type { Annotation } from "@packages/seed-bible/seed-bible/managers/annotationSchema";

function item(overrides: Partial<ContentItem> = {}): ContentItem {
  return {
    id: "item",
    url: "https://example.org/sermon",
    status: "draft",
    title: "A sermon",
    description: "",
    categoryIds: [],
    references: [],
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}

function ref(
  book: string,
  chapter: number,
  endChapter?: number
): ContentReference {
  return {
    book,
    chapter,
    ...(endChapter ? { endChapter } : {}),
    source: "owner",
    confidence: 1,
  };
}

function matches(
  target: ContentItem,
  filters: Partial<ItemFilters>,
  categories: string[] = []
) {
  const all = { ...NO_FILTERS, ...filters };
  return matchesItemFilters(target, all, {
    passage: parsePassageQuery(all.passage, undefined),
    categories: new Set(categories),
  });
}

describe("content item filters", () => {
  describe("passages", () => {
    it("reads whole books, chapters and chapter ranges", () => {
      expect(
        parsePassageQuery("John; Romans 5-8; Psalm 23", undefined)
      ).toEqual({
        ranges: [
          { book: "JHN", from: 1, to: Infinity },
          { book: "ROM", from: 5, to: 8 },
          { book: "PSA", from: 23, to: 23 },
        ],
        unrecognized: [],
      });
    });

    it("hands back what it can't read, and filters by the rest", () => {
      const query = parsePassageQuery("John 99; Hezekiah; John 3", undefined);
      expect(query.unrecognized).toEqual(["John 99", "Hezekiah"]);
      expect(query.ranges).toEqual([{ book: "JHN", from: 3, to: 3 }]);
    });

    it("finds items whose chapters overlap the ones asked for", () => {
      const romans6 = item({ references: [ref("ROM", 6)] });
      const romans1to3 = item({ references: [ref("ROM", 1, 3)] });
      const john = item({ references: [ref("JHN", 10)] });

      expect(matches(romans6, { passage: "Romans 5-8" })).toBe(true);
      expect(matches(romans1to3, { passage: "Romans 3-4" })).toBe(true);
      expect(matches(romans1to3, { passage: "Romans 5-8" })).toBe(false);
      expect(matches(john, { passage: "Romans" })).toBe(false);
      expect(matches(john, { passage: "John" })).toBe(true);
    });

    it("finds only items without passages when asked, whatever is typed", () => {
      const bare = item();
      const john = item({ references: [ref("JHN", 10)] });
      expect(matches(bare, { noPassages: true, passage: "John" })).toBe(true);
      expect(matches(john, { noPassages: true, passage: "John" })).toBe(false);
    });
  });

  it("files an item under its first category the library still has, or Other", () => {
    const sermon = item({
      categoryIds: ["cat_gone", "cat_sermons", "cat_video"],
    });
    const orphan = item({ categoryIds: ["cat_gone"] });
    const known = ["cat_sermons", "cat_video"];

    expect(
      matches(sermon, { categories: new Set(["cat_sermons"]) }, known)
    ).toBe(true);
    expect(matches(sermon, { categories: new Set(["cat_video"]) }, known)).toBe(
      false
    );
    expect(matches(orphan, { categories: new Set(["other"]) }, known)).toBe(
      true
    );
  });

  it("searches the title, link and author, ignoring case", () => {
    const target = item({
      title: "The Good Shepherd",
      url: "https://grace.org/sermons/john-10",
      author: "Pastor Ruth",
    });
    expect(matches(target, { search: "shepherd" })).toBe(true);
    expect(matches(target, { search: "JOHN-10" })).toBe(true);
    expect(matches(target, { search: "ruth" })).toBe(true);
    expect(matches(target, { search: "psalm" })).toBe(false);
  });

  it("finds items a feed added under their own source", () => {
    const fromFeed = item({ origin: { kind: "feed", feedId: "feed-1" } });
    expect(matches(fromFeed, { sources: new Set(["feed"] as const) })).toBe(
      true
    );
    expect(matches(fromFeed, { sources: new Set(["manual"] as const) })).toBe(
      false
    );
  });

  it("widens within a filter and narrows across filters", () => {
    const fromPlaylist = item({
      origin: { kind: "playlist", playlistId: "PL1" },
      image: "https://img",
    });
    const byHand = item();

    const sources = new Set(["playlist", "manual"] as const);
    expect(matches(fromPlaylist, { sources })).toBe(true);
    expect(matches(byHand, { sources })).toBe(true);
    expect(
      matches(fromPlaylist, { sources, flags: new Set(["no_image"]) })
    ).toBe(false);
    expect(matches(byHand, { sources, flags: new Set(["no_image"]) })).toBe(
      true
    );
  });
});

describe("item types", () => {
  it("tells videos, audio and other pages apart by where they lead", () => {
    expect(
      itemType(item({ url: "https://www.youtube.com/watch?v=abc123" }))
    ).toBe("video");
    expect(itemType(item({ url: "https://example.org/sermon.mp4" }))).toBe(
      "video"
    );
    expect(itemType(item({ url: "https://example.org/episode-12.MP3" }))).toBe(
      "audio"
    );
    expect(itemType(item({ url: "https://example.org/sermons/grace" }))).toBe(
      "article"
    );
    expect(itemType(item({ url: "not a url" }))).toBe("article");
  });

  it("goes by the video embedded in a page, when there is one", () => {
    expect(
      itemType(
        item({
          url: "https://example.org/sermons/grace",
          mediaUrl: "https://vimeo.com/123456",
        })
      )
    ).toBe("video");
  });

  it("keeps only the chosen types", () => {
    const filters = {
      ...NO_FILTERS,
      types: new Set(["video" as const, "note" as const]),
    };
    const context = {
      passage: parsePassageQuery("", undefined),
      categories: new Set<string>(),
    };
    expect(
      matchesItemFilters(
        item({ url: "https://youtu.be/abc123" }),
        filters,
        context
      )
    ).toBe(true);
    expect(
      matchesItemFilters(
        item({ url: "https://example.org/sermons/grace" }),
        filters,
        context
      )
    ).toBe(false);
  });
});

describe("note filters", () => {
  const note: Annotation = {
    id: "annotation_1",
    bookId: "JHN",
    chapterNumber: 3,
    verseNumber: 16,
    data: { type: "comment", html: "<p>For God so <b>loved</b> the world</p>" },
  };
  const matches = (filters: Partial<ItemFilters>) => {
    const all = { ...NO_FILTERS, ...filters };
    return matchesNoteFilters(note, all, {
      passage: parsePassageQuery(all.passage, undefined),
    });
  };

  it("finds a note by the words in it, not its markup", () => {
    expect(matches({ search: "so loved" })).toBe(true);
    expect(matches({ search: "<b>" })).toBe(false);
  });

  it("finds a note on a chapter the passage filter covers", () => {
    expect(matches({ passage: "John" })).toBe(true);
    expect(matches({ passage: "John 1-3" })).toBe(true);
    expect(matches({ passage: "John 4" })).toBe(false);
    expect(matches({ passage: "Romans" })).toBe(false);
  });

  it("keeps notes when Note is among the chosen types, and only then", () => {
    expect(matches({ types: new Set(["note"]) })).toBe(true);
    expect(matches({ types: new Set(["note", "video"]) })).toBe(true);
    expect(matches({ types: new Set(["video", "article"]) })).toBe(false);
  });

  it("leaves notes out of filters only items can match", () => {
    expect(matches({ categories: new Set(["cat_1"]) })).toBe(false);
    expect(matches({ noPassages: true })).toBe(false);
    expect(matches({ sources: new Set(["manual"]) })).toBe(false);
    expect(matches({ flags: new Set(["no_image"]) })).toBe(false);
  });
});
