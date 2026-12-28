/**
 * Shared `useI18n()` stub for component tests.
 *
 * Tests assert against each call site's `defaultValue` — the English source of
 * truth — rather than the translation key, so a rendered string in an assertion
 * reads the way the user sees it.
 *
 * `vi.mock` factories are hoisted above imports, so a factory cannot reference a
 * normally-imported helper. Reach this module with a dynamic `import()` inside
 * the factory instead:
 *
 * ```ts
 * vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
 *   const { mockI18nManager } = await import("../testUtils/mockI18n");
 *   return mockI18nManager();
 * });
 * ```
 *
 * To vary the language per test, import {@link mockI18nState} normally — a
 * top-level import and the dynamic import above resolve to the same module
 * instance — and assign to it before rendering:
 *
 * ```ts
 * import { mockI18nState } from "../testUtils/mockI18n";
 * mockI18nState.language = "fr";
 * ```
 */

const DEFAULT_LANGUAGE = "en";

/** Mutable stub state. Assign to it to drive a language-dependent assertion. */
export const mockI18nState = { language: DEFAULT_LANGUAGE };

/**
 * Per-key translation overrides. Assign one to stand in for a real locale's
 * string — useful where the point of the test is that the *translation* owns
 * something the code used to hardcode, such as punctuation or word order.
 */
export const mockI18nTranslations: Record<string, string> = {};

/** Restores the defaults. Call from `beforeEach` in tests that mutate state. */
export function resetMockI18n() {
  mockI18nState.language = DEFAULT_LANGUAGE;
  for (const key of Object.keys(mockI18nTranslations)) {
    delete mockI18nTranslations[key];
  }
}

/** English plural suffix, matching i18next's `_one` / `_other` keys. */
function englishPluralSuffix(count: unknown): "_one" | "_other" | null {
  if (typeof count !== "number" || !Number.isFinite(count)) {
    return null;
  }
  return count === 1 ? "_one" : "_other";
}

/**
 * Stand-in for i18next's `t`: returns the call site's `defaultValue` with any
 * `{{param}}` placeholders substituted (and `{{param, list}}` for an array). An entry in
 * {@link mockI18nTranslations} wins over the `defaultValue`, the way a real
 * locale's string does.
 *
 * When `count` is set, a `_one` / `_other` override or `defaultValue_one` /
 * `defaultValue_other` wins the way i18next's plural keys do. English rules:
 * 1 is `_one`, anything else is `_other`.
 *
 * Falls back to the key when a call site has no `defaultValue`, so a missing one
 * shows up as a key in an assertion rather than as an empty string.
 */
export function mockTranslate(
  key: string,
  options?: Record<string, unknown>
): string {
  const suffix = englishPluralSuffix(options?.count);
  const pluralKey = suffix ? `${key}${suffix}` : null;
  let text =
    (pluralKey ? mockI18nTranslations[pluralKey] : undefined) ??
    mockI18nTranslations[key] ??
    (suffix
      ? (options?.[`defaultValue${suffix}`] as string | undefined)
      : undefined) ??
    (options?.defaultValue as string | undefined) ??
    key;
  for (const [name, value] of Object.entries(options ?? {})) {
    if (name === "defaultValue" || name.startsWith("defaultValue_")) continue;
    text = text.replaceAll(`{{${name}}}`, String(value));
    // i18next's built-in list format: "A, B, and C" in the language.
    if (Array.isArray(value)) {
      text = text.replaceAll(
        `{{${name}, list}}`,
        new Intl.ListFormat(mockI18nState.language).format(value.map(String))
      );
    }
  }
  return text;
}

/**
 * The stub `useI18n`. It deliberately exposes only `t` and `language` — the
 * fields tests actually read. Pass `overrides` for anything more (`isRtl`, say)
 * rather than widening this for one caller.
 */
function stubUseI18n(overrides: Record<string, unknown>) {
  return () => ({
    t: mockTranslate,
    // A getter, so a test can reassign `mockI18nState.language` after the
    // module is mocked and still have the next render observe it.
    get language() {
      return mockI18nState.language;
    },
    ...overrides,
  });
}

/**
 * Replacement module for `vi.mock`ing `i18n/I18nManager`, with every other
 * export left real.
 *
 * Shared components import `useI18n` from `i18n/I18nContext` instead, which
 * this doesn't reach; mock that with {@link mockI18nContext}.
 */
export async function mockI18nManager(
  overrides: Record<string, unknown> = {}
): Promise<Record<string, unknown>> {
  const actual = await vi.importActual<
    typeof import("@packages/seed-bible/seed-bible/i18n/I18nManager")
  >("@packages/seed-bible/seed-bible/i18n/I18nManager");

  return {
    ...actual,
    // i18next only gains its add-strings methods once initialised, which tests
    // skip; the stub `t` answers with each call's `defaultValue` regardless.
    addTranslations: () => undefined,
    useI18n: stubUseI18n(overrides),
  };
}

/**
 * Replacement module for `vi.mock`ing `i18n/I18nContext`, where `useI18n`
 * lives. `I18nManager` passes it through, so this stubs it for both imports.
 */
export async function mockI18nContext(
  overrides: Record<string, unknown> = {}
): Promise<Record<string, unknown>> {
  const actual = await vi.importActual<
    typeof import("@packages/seed-bible/seed-bible/i18n/I18nContext")
  >("@packages/seed-bible/seed-bible/i18n/I18nContext");

  return { ...actual, useI18n: stubUseI18n(overrides) };
}
