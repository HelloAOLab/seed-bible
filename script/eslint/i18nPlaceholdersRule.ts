/* eslint-disable @typescript-eslint/no-explicit-any */
import fs from "node:fs";
import path from "node:path";
import { createRule, getContextFilename } from "./i18nRuleShared";

type MessageIds = "missing_placeholder" | "unknown_placeholder" | "stray_brace";
type Options = [];

export type PlaceholderProblem =
  | { messageId: "missing_placeholder"; name: string }
  | { messageId: "unknown_placeholder"; name: string }
  | { messageId: "stray_brace" };

// i18next interpolation: {{name}}, {{- name}} (unescaped), {{name, format}}.
const PLACEHOLDER = /\{\{-?\s*([^{}\s,]+)\s*(?:,[^{}]*)?\}\}/g;
const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;

function readPlaceholders(text: string): {
  names: Set<string>;
  braces: number;
} {
  const names = new Set<string>();
  const rest = text.replace(PLACEHOLDER, (_match, name: string) => {
    names.add(name);
    return "";
  });
  return { names, braces: (rest.match(/[{}]/g) ?? []).length };
}

/**
 * Compares a translation's placeholders with the English string's.
 * `pluralForm` is the key's plural suffix (`"one"`, `"few"`), or null.
 *
 * Exported for tests.
 */
export function findPlaceholderProblems(
  english: string,
  translation: string,
  pluralForm: string | null
): PlaceholderProblem[] {
  const en = readPlaceholders(english);
  const tr = readPlaceholders(translation);
  if (pluralForm !== null) {
    // i18next passes `count` to every plural form, so any form may use it.
    if (!en.names.has("count")) {
      tr.names.delete("count");
    }
    // These forms can say their number in words ("One note", an Arabic
    // dual). The rest cover many numbers, so they need the digit.
    if (/^(zero|one|two)$/.test(pluralForm)) {
      en.names.delete("count");
      tr.names.delete("count");
    }
  }

  const problems: PlaceholderProblem[] = [];
  for (const name of en.names) {
    if (!tr.names.has(name)) {
      problems.push({ messageId: "missing_placeholder", name });
    }
  }
  for (const name of tr.names) {
    if (!en.names.has(name)) {
      problems.push({ messageId: "unknown_placeholder", name });
    }
  }
  if (tr.braces > en.braces) {
    problems.push({ messageId: "stray_brace" });
  }
  return problems;
}

/**
 * The English string a translation key should match. A plural form English
 * doesn't have (Russian's `_few`) is checked against English's `_other`.
 */
function englishFor(
  english: Map<string, string>,
  key: string
): string | undefined {
  const exact = english.get(key);
  if (exact !== undefined || !PLURAL_SUFFIX.test(key)) {
    return exact;
  }
  const base = key.replace(PLURAL_SUFFIX, "");
  return english.get(`${base}_other`) ?? english.get(base);
}

const getMemberKey = (member: any): string | null =>
  member.name.type === "String" ? member.name.value : member.name.name;

const isObject = (node: any) => node?.type === "Object";

function stringMembers(objectNode: any): Map<string, string> {
  const values = new Map<string, string>();
  for (const member of objectNode.members) {
    const key = getMemberKey(member);
    if (key !== null && member.value.type === "String") {
      values.set(key, member.value.value);
    }
  }
  return values;
}

const englishFiles = new Map<
  string,
  { mtimeMs: number; values: Map<string, string> }
>();

function readEnglishFile(filePath: string): Map<string, string> | null {
  let mtimeMs: number;
  try {
    mtimeMs = fs.statSync(filePath).mtimeMs;
  } catch {
    return null;
  }
  const cached = englishFiles.get(filePath);
  if (cached?.mtimeMs === mtimeMs) {
    return cached.values;
  }
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    // Mid-edit en.json: its own lint run reports the parse error once,
    // rather than this rule throwing for every locale file.
    return null;
  }
  const values = new Map<string, string>();
  for (const [key, value] of Object.entries(json)) {
    if (typeof value === "string") {
      values.set(key, value);
    }
  }
  englishFiles.set(filePath, { mtimeMs, values });
  return values;
}

/**
 * A translation whose `{{placeholders}}` don't match English shows users raw
 * braces, or drops a value such as a count or a name.
 *
 * Checks the app's locale files (`i18n/<locale>.json`, against `en.json` next
 * to them) and the `translations` block of an `extension.json`.
 */
const i18nPlaceholdersRule = createRule<Options, MessageIds>({
  name: "translation-placeholders",
  meta: {
    type: "problem",
    docs: {
      description:
        "Checks that each translation uses the same placeholders as English",
    },
    schema: [],
    messages: {
      missing_placeholder:
        "'{{key}}' ({{locale}}) leaves out the '{{name}}' placeholder English has, so that value never shows.",
      unknown_placeholder:
        "'{{key}}' ({{locale}}) has a '{{name}}' placeholder English doesn't, so users see it as raw text.",
      stray_brace:
        "'{{key}}' ({{locale}}) has a '{' or '}' outside a placeholder, so users see raw braces.",
    },
  },
  defaultOptions: [],

  create(context) {
    const check = (
      english: Map<string, string>,
      translations: any,
      locale: string
    ): void => {
      for (const member of translations.members) {
        const key = getMemberKey(member);
        if (key === null || member.value.type !== "String") {
          continue;
        }
        const englishText = englishFor(english, key);
        if (englishText === undefined) {
          continue;
        }
        for (const problem of findPlaceholderProblems(
          englishText,
          member.value.value,
          key.match(PLURAL_SUFFIX)?.[1] ?? null
        )) {
          context.report({
            node: member.value,
            messageId: problem.messageId,
            data: {
              key,
              locale,
              name: "name" in problem ? problem.name : "",
            },
          });
        }
      }
    };

    const filename = getContextFilename(context);
    let depth = 0;

    return {
      Object(node: any): void {
        depth++;
        if (depth !== 1) {
          return;
        }

        const translationsMember = node.members.find(
          (member: any) => getMemberKey(member) === "translations"
        );
        if (translationsMember) {
          if (!isObject(translationsMember.value)) {
            return;
          }
          const locales = translationsMember.value.members;
          const englishBlock = locales.find(
            (member: any) => getMemberKey(member) === "en"
          );
          if (!englishBlock || !isObject(englishBlock.value)) {
            return;
          }
          const english = stringMembers(englishBlock.value);
          for (const localeMember of locales) {
            const locale = getMemberKey(localeMember);
            if (locale && locale !== "en" && isObject(localeMember.value)) {
              check(english, localeMember.value, locale);
            }
          }
          return;
        }

        if (path.basename(filename) === "en.json") {
          return;
        }
        const english = readEnglishFile(
          path.join(path.dirname(filename), "en.json")
        );
        if (english) {
          check(english, node, path.basename(filename, ".json"));
        }
      },
      "Object:exit"(): void {
        depth--;
      },
    };
  },
});

export default i18nPlaceholdersRule;
