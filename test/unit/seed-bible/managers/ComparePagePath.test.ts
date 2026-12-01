import {
  MAX_COMPARE_PASSAGES,
  buildComparePageHref,
  formatCompareReference,
  isComparePagePath,
  parseComparePagePath,
} from "@packages/seed-bible/seed-bible/managers/ComparePagePath";
import { parseReadingPath } from "@packages/seed-bible/seed-bible/managers/ReadingUrlPath";
import { isNonReadingPagePath } from "@packages/seed-bible/seed-bible/managers/StaticPagePath";
import { getUrlLanguage } from "@packages/seed-bible/seed-bible/i18n/I18nManager";

const parse = (path: string, basePath = "") =>
  parseComparePagePath(new URL(path, "https://seedbible.org"), basePath);

describe("parseComparePagePath", () => {
  it("parses traditional references joined by +", () => {
    expect(parse("/en/compare/JHN 3+MAT 1+REV 1")).toEqual({
      language: "en",
      layout: "columns",
      passages: [
        { ref: { bookId: "JHN", chapter: 3 }, translationId: null },
        { ref: { bookId: "MAT", chapter: 1 }, translationId: null },
        { ref: { bookId: "REV", chapter: 1 }, translationId: null },
      ],
    });
  });

  it("reads the percent-encoded spaces a browser sends", () => {
    expect(parse("/en/compare/JHN%203+MAT%201")?.passages).toEqual([
      { ref: { bookId: "JHN", chapter: 3 }, translationId: null },
      { ref: { bookId: "MAT", chapter: 1 }, translationId: null },
    ]);
  });

  it("parses OSIS references with a verse range", () => {
    expect(parse("/en/compare/John.3.16-18+1John.3.16")?.passages).toEqual([
      {
        ref: { bookId: "JHN", chapter: 3, verse: 16, endVerse: 18 },
        translationId: null,
      },
      { ref: { bookId: "1JN", chapter: 3, verse: 16 }, translationId: null },
    ]);
  });

  it("parses traditional references with a verse range", () => {
    expect(parse("/en/compare/John 3:16-18+Genesis 1:1")?.passages).toEqual([
      {
        ref: { bookId: "JHN", chapter: 3, verse: 16, endVerse: 18 },
        translationId: null,
      },
      { ref: { bookId: "GEN", chapter: 1, verse: 1 }, translationId: null },
    ]);
  });

  it("mixes both styles in one path", () => {
    expect(
      parse("/en/compare/GEN.1.1-3+John 1:1-3")?.passages.map((p) => p.ref)
    ).toEqual([
      { bookId: "GEN", chapter: 1, verse: 1, endVerse: 3 },
      { bookId: "JHN", chapter: 1, verse: 1, endVerse: 3 },
    ]);
  });

  it("gives each passage the translation at its position in ?translations=", () => {
    expect(
      parse("/en/compare/JHN.3+JHN.3+MAT.1?translations=BSB,,ENGWEBP")?.passages
    ).toEqual([
      { ref: { bookId: "JHN", chapter: 3 }, translationId: "BSB" },
      { ref: { bookId: "JHN", chapter: 3 }, translationId: null },
      { ref: { bookId: "MAT", chapter: 1 }, translationId: "ENGWEBP" },
    ]);
  });

  it("reads the stacked layout, and defaults to columns for anything else", () => {
    expect(parse("/en/compare/JHN.3?layout=stacked")?.layout).toBe("stacked");
    expect(parse("/en/compare/JHN.3?layout=sideways")?.layout).toBe("columns");
  });

  it("skips references it can't read but keeps the page", () => {
    expect(parse("/es/compare/nonsense+JHN.3")).toEqual({
      language: "es",
      layout: "columns",
      passages: [{ ref: { bookId: "JHN", chapter: 3 }, translationId: null }],
    });
    expect(parse("/en/compare/nonsense")?.passages).toEqual([]);
  });

  it(`keeps at most ${MAX_COMPARE_PASSAGES} passages`, () => {
    expect(
      parse("/en/compare/GEN.1+GEN.2+GEN.3+GEN.4+GEN.5")?.passages
    ).toHaveLength(MAX_COMPARE_PASSAGES);
  });

  it("strips the deployment basePath", () => {
    expect(parse("/b/branch/en/compare/JHN.3", "/b/branch")?.passages).toEqual([
      { ref: { bookId: "JHN", chapter: 3 }, translationId: null },
    ]);
  });

  it("returns null for paths that aren't the Compare page", () => {
    expect(parse("/en/about")).toBeNull();
    expect(parse("/en/compare")).toBeNull();
    expect(parse("/en/BSB/john/3")).toBeNull();
    expect(parse("/en/compare/JHN.3/extra")).toBeNull();
  });
});

describe("buildComparePageHref", () => {
  it("writes OSIS references with book ids, joined by +", () => {
    expect(
      buildComparePageHref({
        language: "en",
        passages: [
          { ref: { bookId: "JHN", chapter: 3 }, translationId: null },
          {
            ref: { bookId: "MAT", chapter: 1, verse: 1, endVerse: 5 },
            translationId: null,
          },
        ],
      })
    ).toBe("/en/compare/JHN.3+MAT.1.1-5");
  });

  it("adds translations and a non-default layout as query params", () => {
    expect(
      buildComparePageHref({
        language: "en",
        passages: [
          { ref: { bookId: "JHN", chapter: 3 }, translationId: "BSB" },
          { ref: { bookId: "JHN", chapter: 3 }, translationId: null },
        ],
        layout: "stacked",
      })
    ).toBe("/en/compare/JHN.3+JHN.3?translations=BSB%2C&layout=stacked");
  });

  it("round-trips through parseComparePagePath", () => {
    const passages = [
      {
        ref: {
          bookId: "GEN",
          chapter: 1,
          verse: 1,
          endChapter: 2,
          endVerse: 3,
        },
        translationId: "BSB",
      },
      {
        ref: { bookId: "PSA", chapter: 1, endChapter: 3 },
        translationId: null,
      },
      {
        ref: { bookId: "JUD", chapter: 1, verse: 3 },
        translationId: "ENGWEBP",
      },
    ];
    const href = buildComparePageHref({
      language: "fr",
      passages,
      layout: "stacked",
    });
    expect(parse(href)).toEqual({
      language: "fr",
      layout: "stacked",
      passages,
    });
  });
});

describe("formatCompareReference", () => {
  it("writes each shape of reference", () => {
    expect(formatCompareReference({ bookId: "JHN", chapter: 3 })).toBe("JHN.3");
    expect(
      formatCompareReference({ bookId: "JHN", chapter: 3, verse: 16 })
    ).toBe("JHN.3.16");
    expect(
      formatCompareReference({ bookId: "JHN", chapter: 1, endChapter: 3 })
    ).toBe("JHN.1-3");
    expect(
      formatCompareReference({
        bookId: "JHN",
        chapter: 3,
        verse: 16,
        endChapter: 4,
        endVerse: 2,
      })
    ).toBe("JHN.3.16-4.2");
  });
});

describe("the Compare page among the app's other routes", () => {
  it("isn't read as a short reading path", () => {
    expect(parseReadingPath("/en/compare/3", "")).toBeNull();
    expect(parseReadingPath("/en/compare/JHN.3", "")).toBeNull();
  });

  it("is a page of its own, which the reader must not overwrite", () => {
    expect(isComparePagePath("/en/compare/JHN.3", "")).toBe(true);
    expect(isNonReadingPagePath("/en/compare/JHN.3", "")).toBe(true);
    expect(isNonReadingPagePath("/en/BSB/john/3", "")).toBe(false);
  });

  it("names the UI language in its path", () => {
    expect(
      getUrlLanguage(new URL("https://seedbible.org/es/compare/JHN.3"), "")
    ).toBe("es");
  });
});
