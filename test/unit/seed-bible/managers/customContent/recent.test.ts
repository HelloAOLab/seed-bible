import {
  buildRecentRecord,
  RECENT_ITEMS_PER_CATEGORY,
} from "@packages/seed-bible/seed-bible/managers/customContent/recent";
import type { ContentItem } from "@packages/seed-bible/seed-bible/managers/customContent/schema";

function item(
  id: string,
  createdAt: number,
  overrides: Partial<ContentItem> = {}
): ContentItem {
  return {
    id,
    url: `https://example.org/${id}`,
    status: "published",
    title: id,
    description: "",
    categoryIds: ["sermons"],
    references: [
      {
        book: "JHN",
        chapter: 4,
        verse: 1,
        endVerse: 26,
        source: "owner",
        confidence: 1,
      },
    ],
    createdAt,
    updatedAt: createdAt,
    ...overrides,
  };
}

describe("buildRecentRecord()", () => {
  it("lists published items newest first, with their first passage", () => {
    const record = buildRecentRecord(
      [
        item("old", 1),
        item("draft", 5, { status: "draft" }),
        item("new", 3, { author: "" }),
      ],
      10,
      "Cedar Hill"
    );
    expect(record.updatedAt).toBe(10);
    expect(record.entries.map((entry) => entry.itemId)).toEqual(["new", "old"]);
    expect(record.entries[0]).toMatchObject({
      author: "Cedar Hill",
      reference: { book: "JHN", chapter: 4, verse: 1, endVerse: 26 },
    });
  });

  it("keeps a few of every category, so a quiet category isn't crowded out", () => {
    const busy = Array.from({ length: 20 }, (_, i) =>
      item(`article-${i}`, 100 + i, { categoryIds: ["articles"] })
    );
    const record = buildRecentRecord(
      [...busy, item("sermon", 1), item("loose", 2, { categoryIds: [] })],
      0
    );
    const ids = record.entries.map((entry) => entry.itemId);
    expect(ids.filter((id) => id.startsWith("article-"))).toHaveLength(
      RECENT_ITEMS_PER_CATEGORY
    );
    expect(ids).toContain("sermon");
    expect(ids).toContain("loose");
  });

  it("leaves out the passage of an item that names none", () => {
    const record = buildRecentRecord([item("x", 1, { references: [] })], 0);
    expect(record.entries[0]!.reference).toBeUndefined();
  });
});
