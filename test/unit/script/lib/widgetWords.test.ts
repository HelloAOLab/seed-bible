import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import en from "@packages/seed-bible/seed-bible/i18n/en.json";
import { WIDGET_WORD_KEYS } from "@packages/seed-bible/seed-bible/widget/widgetWords";
import { readWidgetWords } from "../../../../script/lib/widgetWords";

const translated = (language: string, leftOut?: string) =>
  Object.fromEntries(
    Object.values(WIDGET_WORD_KEYS)
      .filter((key) => key !== leftOut)
      .map((key) => [key, `${language} ${key}`])
  );

describe("readWidgetWords", () => {
  let dir: string;
  const write = (language: string, translations: object) =>
    writeFileSync(
      path.join(dir, `${language}.json`),
      JSON.stringify(translations)
    );

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "widget-words-"));
    write("en", en);
  });
  afterEach(() => rmSync(dir, { recursive: true }));

  it("picks up a language once all of its phrases are translated", () => {
    write("es", translated("es"));
    write("fr", translated("fr", "widget-badge-add"));
    write("de", { ...translated("de"), "widget-dismiss": " " });

    const words = readWidgetWords(dir);

    expect(Object.keys(words).sort()).toEqual(["en", "es"]);
    expect(words.es?.open).toBe("es widget-badge-open");
  });

  it("files a language under the code browsers use", () => {
    write("ind", translated("ind"));

    expect(readWidgetWords(dir).id?.code).toBe("ind");
  });

  it("won't build without English", () => {
    write("en", translated("en", "widget-dismiss"));

    expect(() => readWidgetWords(dir)).toThrow("en.json");
  });

  it("has English words in the app's own files", () => {
    expect(readWidgetWords().en.open).toBe("Open in {{name}}");
  });
});
