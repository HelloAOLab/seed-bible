import {
  christmasSeasonYear,
  isChristmasSeason,
} from "@packages/seed-bible/seed-bible/components/ChristmasDecorations/christmasSeason";

describe("isChristmasSeason", () => {
  it.each([
    ["November 30", new Date(2026, 10, 30), false],
    ["December 1", new Date(2026, 11, 1), true],
    ["Christmas Day", new Date(2026, 11, 25), true],
    ["New Year's Day", new Date(2027, 0, 1), true],
    ["Epiphany, January 6", new Date(2027, 0, 6, 23, 59), true],
    ["January 7", new Date(2027, 0, 7), false],
    ["midsummer", new Date(2026, 6, 1), false],
  ])("%s → %s", (_label, date, expected) => {
    expect(isChristmasSeason(date)).toBe(expected);
  });
});

describe("christmasSeasonYear", () => {
  it("counts early January as part of the season that began in December", () => {
    expect(christmasSeasonYear(new Date(2026, 11, 20))).toBe(2026);
    expect(christmasSeasonYear(new Date(2027, 0, 3))).toBe(2026);
  });
});
