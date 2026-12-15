import {
  MAX_COMPARE_PASSAGES,
  buildComparePagePath,
  compareBookNameResolver,
  formatCompareReference,
  isComparePagePath,
  parseComparePagePath,
} from "@packages/seed-bible/seed-bible/managers/ComparePagePath";
import { parseReadingPath } from "@packages/seed-bible/seed-bible/managers/ReadingUrlPath";
import { isNonReadingPagePath } from "@packages/seed-bible/seed-bible/managers/StaticPagePath";
import { getUrlLanguage } from "@packages/seed-bible/seed-bible/i18n/I18nManager";

/** Parses `path` as a browser would send it, spaces percent-encoded. */
const parse = (path: string, basePath = "") =>
  parseComparePagePath(
    new URL(path, "https://seedbible.org").pathname,
    basePath
  );

describe("parseComparePagePath", () => {
  it("parses traditional references joined by +", () => {
    expect(parse("/en/compare/BSB/JHN 3+MAT 1+REV 1")).toEqual({
      language: "en",
      translationId: "BSB",
      passages: [
        { bookId: "JHN", chapter: 3 },
        { bookId: "MAT", chapter: 1 },
        { bookId: "REV", chapter: 1 },
      ],
    });
  });

  it("parses OSIS references with a verse range", () => {
    expect(parse("/en/compare/BSB/John.3.16-18+1John.3.16")?.passages).toEqual([
      { bookId: "JHN", chapter: 3, verse: 16, endVerse: 18 },
      { bookId: "1JN", chapter: 3, verse: 16 },
    ]);
  });

  it("parses traditional references with a verse range", () => {
    expect(parse("/en/compare/BSB/John 3:16-18+Genesis 1:1")?.passages).toEqual(
      [
        { bookId: "JHN", chapter: 3, verse: 16, endVerse: 18 },
        { bookId: "GEN", chapter: 1, verse: 1 },
      ]
    );
  });

  it("mixes both styles in one path", () => {
    expect(parse("/en/compare/BSB/GEN.1.1-3+John 1:1-3")?.passages).toEqual([
      { bookId: "GEN", chapter: 1, verse: 1, endVerse: 3 },
      { bookId: "JHN", chapter: 1, verse: 1, endVerse: 3 },
    ]);
  });

  it("skips references it can't read but keeps the page", () => {
    expect(parse("/es/compare/ENGWEBP/nonsense+JHN.3")).toEqual({
      language: "es",
      translationId: "ENGWEBP",
      passages: [{ bookId: "JHN", chapter: 3 }],
    });
    expect(parse("/en/compare/BSB/nonsense")?.passages).toEqual([]);
  });

  it("reads a path with no references as a page with nothing to compare", () => {
    expect(parse("/en/compare/BSB")).toEqual({
      language: "en",
      translationId: "BSB",
      passages: [],
    });
  });

  it(`keeps at most ${MAX_COMPARE_PASSAGES} passages`, () => {
    expect(
      parse("/en/compare/BSB/GEN.1+GEN.2+GEN.3+GEN.4+GEN.5")?.passages
    ).toHaveLength(MAX_COMPARE_PASSAGES);
  });

  it("strips the deployment basePath", () => {
    expect(
      parse("/b/branch/en/compare/BSB/JHN.3", "/b/branch")?.passages
    ).toEqual([{ bookId: "JHN", chapter: 3 }]);
  });

  it("returns null for paths that aren't the Compare page", () => {
    expect(parse("/en/about")).toBeNull();
    expect(parse("/en/compare")).toBeNull();
    expect(parse("/en/BSB/john/3")).toBeNull();
    expect(parse("/en/compare/BSB/JHN.3/extra")).toBeNull();
  });
});

describe("buildComparePagePath", () => {
  it("writes OSIS references with book ids, joined by +", () => {
    expect(
      buildComparePagePath({
        language: "en",
        translationId: "BSB",
        passages: [
          { bookId: "JHN", chapter: 3 },
          { bookId: "MAT", chapter: 1, verse: 1, endVerse: 5 },
        ],
      })
    ).toBe("/en/compare/BSB/JHN.3+MAT.1.1-5");
  });

  it("leaves the references off when there are none", () => {
    expect(
      buildComparePagePath({
        language: "en",
        translationId: "BSB",
        passages: [],
      })
    ).toBe("/en/compare/BSB");
  });

  it("round-trips through parseComparePagePath", () => {
    const passages = [
      { bookId: "GEN", chapter: 1, verse: 1, endChapter: 2, endVerse: 3 },
      { bookId: "PSA", chapter: 1, endChapter: 3 },
      { bookId: "JUD", chapter: 1, verse: 3 },
    ];
    const path = buildComparePagePath({
      language: "fr",
      translationId: "fra_lsg",
      passages,
    });
    expect(parse(path)).toEqual({
      language: "fr",
      translationId: "fra_lsg",
      passages,
    });
  });
});

describe("compareBookNameResolver", () => {
  it("names a book by its common name, then its full name, then its id", () => {
    const resolve = compareBookNameResolver([
      { id: "JHN", name: "The Gospel According to John", commonName: "John" },
      { id: "MAT", name: "Matthew", commonName: "" },
    ]);
    expect(resolve("JHN")).toBe("John");
    expect(resolve("MAT")).toBe("Matthew");
    expect(resolve("REV")).toBe("REV");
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
  it("isn't read as a reading path", () => {
    expect(parseReadingPath("/en/compare/BSB/3", "")).toBeNull();
    expect(parseReadingPath("/en/compare/3", "")).toBeNull();
  });

  it("is a page of its own, which the reader must not overwrite", () => {
    expect(isComparePagePath("/en/compare/BSB/JHN.3", "")).toBe(true);
    expect(isNonReadingPagePath("/en/compare/BSB/JHN.3", "")).toBe(true);
    expect(isNonReadingPagePath("/en/BSB/john/3", "")).toBe(false);
  });

  it("names the UI language in its path", () => {
    expect(
      getUrlLanguage(new URL("https://seedbible.org/es/compare/BSB/JHN.3"), "")
    ).toBe("es");
  });
});
