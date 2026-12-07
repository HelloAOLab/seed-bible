import { RuleTester, type ESLint, type Rule } from "eslint";
import json from "@eslint/json";
import i18nPlaceholdersRule, {
  findPlaceholderProblems,
} from "../../../../script/eslint/i18nPlaceholdersRule";

describe("findPlaceholderProblems", () => {
  it("accepts a translation with the same placeholders in another order", () => {
    expect(
      findPlaceholderProblems(
        "{{matched}} of {{count}} videos were matched to a passage.",
        "{{count}} में से {{matched}} वीडियो एक अंश से मेल खाते थे।",
        false
      )
    ).toEqual([]);
  });

  it("accepts format and unescaped placeholders", () => {
    expect(
      findPlaceholderProblems(
        "Compare {{passages, list}} by {{- author}}",
        "Comparer {{passages, list}} de {{- author}}",
        false
      )
    ).toEqual([]);
  });

  // The 12 locales fixed in 36e605d41 had the right names but extra braces
  // around them, so comparing names alone misses this.
  it("flags placeholders wrapped in extra braces", () => {
    expect(
      findPlaceholderProblems(
        "{{matched}} of {{count}} videos were matched to a passage.",
        "{{ {{count}} {{matched}} }} वीडियो एक पैराग्राफ से मेल खाते थे।",
        false
      )
    ).toEqual([{ messageId: "stray_brace" }]);
  });

  it("flags a single stray brace", () => {
    expect(
      findPlaceholderProblems(
        "Day {{day}} of {{total}}",
        "{{total}} में से {{day}} }",
        false
      )
    ).toEqual([{ messageId: "stray_brace" }]);
  });

  it("allows braces English has too", () => {
    expect(
      findPlaceholderProblems(
        'Type {"key": "value"} for {{name}}',
        'Tippe {"key": "value"} für {{name}}',
        false
      )
    ).toEqual([]);
  });

  it("flags a placeholder the translation dropped", () => {
    expect(
      findPlaceholderProblems(
        "Add {{name}} as a friend on {{brand}}",
        "Ajouter {{name}} comme ami",
        false
      )
    ).toEqual([{ messageId: "missing_placeholder", name: "brand" }]);
  });

  it("flags a translated placeholder name", () => {
    expect(
      findPlaceholderProblems(
        "Recording: {{seconds}} of {{max}} seconds",
        "रिकॉर्डिंग: {{max}} सेकंड में से {{सेकंड}}",
        false
      )
    ).toEqual([
      { messageId: "missing_placeholder", name: "seconds" },
      { messageId: "unknown_placeholder", name: "सेकंड" },
    ]);
  });

  it("lets a plural form leave out the count", () => {
    expect(
      findPlaceholderProblems("{{count}} notes", "Одна заметка", true)
    ).toEqual([]);
  });

  it("still checks a plural form's other placeholders", () => {
    expect(
      findPlaceholderProblems(
        "Filed {{count}} items under {{category}}.",
        "Un élément classé.",
        true
      )
    ).toEqual([{ messageId: "missing_placeholder", name: "category" }]);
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
      name: "a key English doesn't have is left to the incomplete-translations rule",
      code: manifest({ en: {}, es: { old: "{ {{x}}" } }),
    },
  ],
  invalid: [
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
