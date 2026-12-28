import { RuleTester, type ESLint, type Rule } from "eslint";
import json from "@eslint/json";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import i18nPlaceholdersRule, {
  findPlaceholderProblems,
} from "../../../../script/eslint/i18nPlaceholdersRule";

describe("findPlaceholderProblems", () => {
  it("accepts a translation with the same placeholders in another order", () => {
    expect(
      findPlaceholderProblems(
        "{{matched}} of {{count}} videos were matched to a passage.",
        "{{count}} में से {{matched}} वीडियो एक अंश से मेल खाते थे।",
        null
      )
    ).toEqual([]);
  });

  it("accepts format and unescaped placeholders", () => {
    expect(
      findPlaceholderProblems(
        "Compare {{passages, list}} by {{- author}}",
        "Comparer {{passages, list}} de {{- author}}",
        null
      )
    ).toEqual([]);
  });

  // Every name is right here, so only counting braces catches it.
  it("flags placeholders wrapped in extra braces", () => {
    expect(
      findPlaceholderProblems(
        "{{matched}} of {{count}} videos were matched to a passage.",
        "{{ {{count}} {{matched}} }} वीडियो एक पैराग्राफ से मेल खाते थे।",
        null
      )
    ).toEqual([{ messageId: "stray_brace" }]);
  });

  it("flags a single stray brace", () => {
    expect(
      findPlaceholderProblems(
        "Day {{day}} of {{total}}",
        "{{total}} में से {{day}} }",
        null
      )
    ).toEqual([{ messageId: "stray_brace" }]);
  });

  it("allows braces English has too", () => {
    expect(
      findPlaceholderProblems(
        'Type {"key": "value"} for {{name}}',
        'Tippe {"key": "value"} für {{name}}',
        null
      )
    ).toEqual([]);
  });

  it("flags a placeholder the translation dropped", () => {
    expect(
      findPlaceholderProblems(
        "Add {{name}} as a friend on {{brand}}",
        "Ajouter {{name}} comme ami",
        null
      )
    ).toEqual([{ messageId: "missing_placeholder", name: "brand" }]);
  });

  it("flags a translated placeholder name", () => {
    expect(
      findPlaceholderProblems(
        "Recording: {{seconds}} of {{max}} seconds",
        "रिकॉर्डिंग: {{max}} सेकंड में से {{सेकंड}}",
        null
      )
    ).toEqual([
      { messageId: "missing_placeholder", name: "seconds" },
      { messageId: "unknown_placeholder", name: "सेकंड" },
    ]);
  });

  it("lets a _one form say its number in words", () => {
    expect(
      findPlaceholderProblems("{{count}} notes", "Одна заметка", "one")
    ).toEqual([]);
  });

  it("lets a _two form say its number in words", () => {
    expect(
      findPlaceholderProblems("{{count}} notes", "ملاحظتان", "two")
    ).toEqual([]);
  });

  it("flags an _other form that leaves out the count", () => {
    expect(
      findPlaceholderProblems("{{count}} themes", "Thèmes", "other")
    ).toEqual([{ messageId: "missing_placeholder", name: "count" }]);
  });

  it("flags a _few form that leaves out the count", () => {
    expect(
      findPlaceholderProblems("{{count}} verses", "Несколько стихов", "few")
    ).toEqual([{ messageId: "missing_placeholder", name: "count" }]);
  });

  it("lets a plural form show a count English words differently", () => {
    expect(
      findPlaceholderProblems(
        "The save in another folder will stay there.",
        "{{count}} сохранение в другой папке останется там.",
        "one"
      )
    ).toEqual([]);
    expect(
      findPlaceholderProblems(
        "Saves in other folders will stay there.",
        "{{count}} сохранения в других папках останутся там.",
        "few"
      )
    ).toEqual([]);
  });

  it("still checks a plural form's other placeholders", () => {
    expect(
      findPlaceholderProblems(
        "Filed {{count}} items under {{category}}.",
        "Un élément classé.",
        "one"
      )
    ).toEqual([{ messageId: "missing_placeholder", name: "category" }]);
  });

  it("checks a non-plural key's count like any other placeholder", () => {
    expect(
      findPlaceholderProblems(
        "{{count}} of {{max}} characters",
        "{{max}}",
        null
      )
    ).toEqual([{ messageId: "missing_placeholder", name: "count" }]);
  });
});

// See `noImmediateStorageAccessRule.test.ts` for why the cast.
const rule = i18nPlaceholdersRule as unknown as Rule.RuleModule;

const ruleTester = new RuleTester({
  // `@eslint/json`'s plugin type and eslint's differ in name only, as in
  // `eslint.config.mts`.
  plugins: { json: json as unknown as ESLint.Plugin },
  language: "json/json",
});

RuleTester.describe = describe;
RuleTester.it = it;

const manifest = (translations: Record<string, Record<string, string>>) =>
  JSON.stringify({ id: "verse-art", translations }, null, 2);

// A locale file is checked against the en.json beside it on disk.
const localeDir = (english: string): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "i18n-placeholders-"));
  fs.writeFileSync(path.join(dir, "en.json"), english);
  return dir;
};
const goodEnglishDir = localeDir(
  JSON.stringify({ "plan-day-of": "Day {{day}} of {{total}}" })
);
const brokenEnglishDir = localeDir('{ "plan-day-of": "Day {{day}}", }');

afterAll(() => {
  fs.rmSync(goodEnglishDir, { recursive: true, force: true });
  fs.rmSync(brokenEnglishDir, { recursive: true, force: true });
});

ruleTester.run("translation-placeholders", rule, {
  valid: [
    {
      name: "matching placeholders in an extension's translations",
      code: manifest({
        en: { position: "Verse {{verse}} of {{total}}" },
        es: { position: "Versículo {{verse}} de {{total}}" },
      }),
    },
    {
      name: "a plural form English doesn't have, checked against _other",
      code: manifest({
        en: { verses_one: "{{count}} verse", verses_other: "{{count}} verses" },
        ru: {
          verses_one: "{{count}} стих",
          verses_few: "{{count}} стиха",
          verses_other: "{{count}} стихов",
        },
      }),
    },
    {
      name: "a locale file whose en.json doesn't parse is skipped, not a crash",
      filename: path.join(brokenEnglishDir, "hi.json"),
      code: JSON.stringify({ "plan-day-of": "{ {{total}} }" }),
    },
    {
      name: "a key English doesn't have is left to the incomplete-translations rule",
      code: manifest({ en: {}, es: { old: "{ {{x}}" } }),
    },
  ],
  invalid: [
    {
      name: "stray braces in a locale file, checked against the en.json beside it",
      filename: path.join(goodEnglishDir, "hi.json"),
      code: JSON.stringify({ "plan-day-of": "{{total}} में से {{day}} }" }),
      errors: [
        {
          messageId: "stray_brace",
          data: { key: "plan-day-of", locale: "hi", name: "" },
        },
      ],
    },
    {
      name: "stray braces in an extension's translation",
      code: manifest({
        en: { position: "Verse {{verse}} of {{total}}" },
        az: { position: "{ {{total}} {{verse}} }" },
      }),
      errors: [
        {
          messageId: "stray_brace",
          data: { key: "position", locale: "az", name: "" },
        },
      ],
    },
    {
      name: "a Russian _few form with a renamed placeholder",
      code: manifest({
        en: { verses_other: "{{count}} verses in {{book}}" },
        ru: { verses_few: "{{count}} стиха в {{книга}}" },
      }),
      errors: [
        {
          messageId: "missing_placeholder",
          data: { key: "verses_few", locale: "ru", name: "book" },
        },
        {
          messageId: "unknown_placeholder",
          data: { key: "verses_few", locale: "ru", name: "книга" },
        },
      ],
    },
  ],
});
