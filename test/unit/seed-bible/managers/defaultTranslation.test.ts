import { describe, expect, it } from "vitest";
import {
  getDefaultTranslationForLanguage,
  getNearestBibleTranslationForUiLanguage,
} from "@packages/seed-bible/seed-bible/managers/defaultTranslation";
import type { Translation } from "@packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";

function translation(id: string, language: string): Translation {
  return {
    id,
    name: id,
    englishName: id,
    website: "",
    licenseUrl: "",
    shortName: id,
    language,
    textDirection: "ltr",
    availableFormats: ["json"],
    listOfBooksApiLink: `/api/${id}/books.json`,
    numberOfBooks: 66,
    totalNumberOfChapters: 1189,
  };
}

describe("getDefaultTranslationForLanguage", () => {
  it("gives a language's preferred translation, even before the catalog loads", () => {
    expect(getDefaultTranslationForLanguage("es")).toEqual({
      id: "spa_onbv",
      language: "spa",
    });
    expect(getDefaultTranslationForLanguage("en").id).toBe("AAB");
  });

  it("keeps the preferred translation when the catalog has it", () => {
    const catalog = [
      translation("spa_r09", "spa"),
      translation("spa_onbv", "spa"),
    ];
    expect(getDefaultTranslationForLanguage("es", new Set(), catalog).id).toBe(
      "spa_onbv"
    );
  });

  it("uses another translation in the language when the catalog lacks the preferred one", () => {
    const catalog = [translation("BSB", "eng"), translation("spa_r09", "spa")];
    expect(getDefaultTranslationForLanguage("es", new Set(), catalog).id).toBe(
      "spa_r09"
    );
  });

  it("finds a translation in the catalog for a language with no preferred one", () => {
    // German has no preferred translation; its codes include "deu".
    const catalog = [translation("BSB", "eng"), translation("deu_l12", "deu")];
    expect(getDefaultTranslationForLanguage("de", new Set(), catalog)).toEqual({
      id: "deu_l12",
      language: "deu",
    });
  });

  it("falls back to a related language's default (Gujarati → Hindi)", () => {
    const nearest = getNearestBibleTranslationForUiLanguage("gu", [
      translation("hin_cvb", "hin"),
    ]);
    expect(nearest).toEqual({
      translation: { id: "hin_cvb", language: "hin" },
      resolvedUiLanguage: "hi",
      usedFallback: true,
    });
  });

  it("uses the AAB as the last resort", () => {
    const nearest = getNearestBibleTranslationForUiLanguage("xx", [
      translation("spa_onbv", "spa"),
    ]);
    expect(nearest).toEqual({
      translation: { id: "AAB", language: "eng" },
      resolvedUiLanguage: "en",
      usedFallback: true,
    });
  });
});
