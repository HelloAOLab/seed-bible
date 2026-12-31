import { findTranslation } from "@packages/seed-bible/seed-bible/managers/customContent/translation";

const CATALOG = [
  // The API leaves `shortName` out for a translation that has none.
  { id: "nld_", language: "nld" },
  { id: "spa_rvg", shortName: "RVG", language: "spa" },
  { id: "eng_wbt", shortName: "WBT", language: "eng" },
  { id: "fra_wbt", shortName: "WBT", language: "fra" },
];

describe("findTranslation", () => {
  it("finds a translation by id or short name, in any letter case", () => {
    expect(findTranslation("SPA_RVG", CATALOG)?.id).toBe("spa_rvg");
    expect(findTranslation("rvg", CATALOG)?.id).toBe("spa_rvg");
    expect(findTranslation("nld_", CATALOG)?.id).toBe("nld_");
  });

  it("finds nothing for a shared short name, an unknown one or a blank", () => {
    expect(findTranslation("WBT", CATALOG)).toBeNull();
    expect(findTranslation("NIV", CATALOG)).toBeNull();
    expect(findTranslation(" ", CATALOG)).toBeNull();
  });
});
