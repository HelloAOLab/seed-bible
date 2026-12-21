import { formatListParts } from "@packages/seed-bible/seed-bible/i18n/I18nContext";

/** Reassembles the parts, with each item drawn as `[item]`. */
const drawn = (items: string[], language: string) =>
  formatListParts(items, language)
    .map((part) =>
      part.type === "item" ? `[${items[part.index]}]` : part.value
    )
    .join("");

describe("formatListParts", () => {
  it("joins the items the way the language lists them", () => {
    expect(drawn(["You", "Jonah"], "en")).toBe("[You] and [Jonah]");
    expect(drawn(["You", "Jonah", "Ruth"], "en")).toBe(
      "[You], [Jonah], and [Ruth]"
    );
    expect(drawn(["Tú", "Jonás", "Rut"], "es")).toBe("[Tú], [Jonás] y [Rut]");
  });

  it("names each item by its place in the list, even when two read the same", () => {
    const parts = formatListParts(["Sam", "Sam"], "en");

    expect(
      parts.flatMap((part) => (part.type === "item" ? [part.index] : []))
    ).toEqual([0, 1]);
  });

  it("is a single item on its own", () => {
    expect(formatListParts(["Jonah"], "en")).toEqual([
      { type: "item", index: 0 },
    ]);
  });
});
