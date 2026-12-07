import {
  isShownToReader,
  normalizeContentLanguage,
  parseLanguage,
  sameLanguage,
} from "@packages/seed-bible/seed-bible/managers/customContent/language";

describe("sameLanguage", () => {
  it.each([
    ["es", "spa"],
    ["es", "es-MX"],
    ["he", "iw"],
    ["fil", "tl"],
    ["zh", "cmn"],
    ["SPA", "spa"],
  ])("treats %s and %s as one language", (a, b) => {
    expect(sameLanguage(a, b)).toBe(true);
  });

  it.each([
    ["es", "eng"],
    ["es", "pt"],
    ["en", "fr"],
  ])("tells %s and %s apart", (a, b) => {
    expect(sameLanguage(a, b)).toBe(false);
  });
});

describe("isShownToReader", () => {
  it("shows an item in another language only when set to always show", () => {
    expect(isShownToReader({ language: "es" }, ["en", "eng"])).toBe(false);
    expect(
      isShownToReader({ language: "es", filter: "always" }, ["en", "eng"])
    ).toBe(true);
  });

  it("shows an item when either of the reader's languages matches", () => {
    expect(isShownToReader({ language: "es" }, ["spa", "en"])).toBe(true);
    expect(isShownToReader({ language: "es" }, ["eng", "es"])).toBe(true);
  });

  it("shows an item with no language, or to a reader whose languages aren't known", () => {
    expect(isShownToReader({}, ["en"])).toBe(true);
    expect(isShownToReader({ language: "es" }, ["", ""])).toBe(true);
  });
});

describe("normalizeContentLanguage", () => {
  it.each([
    ["es", "es"],
    ["es-ES", "es"],
    ["en_US", "en"],
    ["PT-br", "pt"],
    ["spa", "es"],
    ["heb", "he"],
    // Common Crawl lists the main language first.
    ["spa,eng", "es"],
    // A language the app has no translation for keeps its own code.
    ["ha", "ha"],
    ["hau", "hau"],
  ])("reads %s as %s", (raw, expected) => {
    expect(normalizeContentLanguage(raw)).toBe(expected);
  });

  it.each(["", "  ", "und", "zxx", "mul", "english", "x-klingon", null])(
    "finds no language in %j",
    (raw) => {
      expect(normalizeContentLanguage(raw)).toBeNull();
    }
  );
});

describe("parseLanguage", () => {
  it.each([
    ["es", "es"],
    ["Spanish", "es"],
    ["Español", "es"],
    ["espanol", "es"],
    ["  french ", "fr"],
    ["Deutsch", "de"],
    ["Portuguese", "pt"],
  ])("reads %j as %s", (typed, expected) => {
    expect(parseLanguage(typed)).toBe(expected);
  });

  it("finds nothing in what isn't a language", () => {
    expect(parseLanguage("Sermons")).toBeNull();
    expect(parseLanguage("")).toBeNull();
  });
});
