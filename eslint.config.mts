import globals from "globals";
import pluginJs from "@eslint/js";
import tseslint from "typescript-eslint";
import css from "@eslint/css";
import i18nMissingKeysRule from "./script/eslint/i18nMissingKeysRule";
import i18nUnusedKeysRule from "./script/eslint/i18nUnusedKeysRule";
import i18nIncompleteTranslationsRule from "./script/eslint/i18nIncompleteTranslationsRule";
import i18nExtensionIncompleteTranslationsRule from "./script/eslint/i18nExtensionIncompleteTranslationsRule";
import i18nExtensionKeyFormatRule from "./script/eslint/i18nExtensionKeyFormatRule";
import i18nUntranslatedContentRule from "./script/eslint/i18nUntranslatedContentRule";
import i18nPlaceholdersRule from "./script/eslint/i18nPlaceholdersRule";
import noImmediateStorageAccessRule from "./script/eslint/noImmediateStorageAccessRule";
import json from "@eslint/json";

import { defineConfig, globalIgnores } from "eslint/config";

const cssPlugin = css as unknown as Record<string, unknown>;
const jsonPlugin = json as unknown as Record<string, unknown>;
const i18nPlugin = {
  rules: {
    "translation-missing-keys": i18nMissingKeysRule,
    "i18n-untranslated-content": i18nUntranslatedContentRule,
  },
} as unknown as Record<string, unknown>;

const hydrationPlugin = {
  rules: {
    "no-immediate-storage-access": noImmediateStorageAccessRule,
  },
} as unknown as Record<string, unknown>;

const i18nJsonPlugin = {
  rules: {
    "translation-unused-keys": i18nUnusedKeysRule,
    "translation-incomplete-translations": i18nIncompleteTranslationsRule,
    "translation-extension-incomplete-translations":
      i18nExtensionIncompleteTranslationsRule,
    "translation-extension-key-format": i18nExtensionKeyFormatRule,
    "translation-placeholders": i18nPlaceholdersRule,
  },
} as unknown as Record<string, unknown>;

const noLocalStorage = (message: string) => ({
  "no-restricted-globals": ["error", { name: "localStorage", message }],
  // With no `object`, this catches it on anything: `window`, an alias of it,
  // an iframe's window.
  "no-restricted-properties": ["error", { property: "localStorage", message }],
});

export default defineConfig([
  globalIgnores([
    "**/node_modules/**",
    "**/dist/**",
    "**/typings/**",
    "**/obsolete/**",
    "tsc-silent.config.cjs",
    "jest.config.cjs",
    "babel.config.cjs",
    // Templates rendered into scaffolded projects, not authored source.
    "packages/create-seed-bible-extension/templates/**",
    // Type declarations for the CasualOS runtime, not authored source.
    "patterns/pattern-typings/**",
    // Has comments, which the JSON lint can't parse.
    "standalone/tsconfig.sw.json",
  ]),
  {
    files: ["**/*.{js,mjs,cjs,ts,tsx,jsx}"],
    ...pluginJs.configs.recommended,
  },
  {
    languageOptions: {
      globals: {
        ...globals.browser,
      },
    },
  },
  ...tseslint.configs.recommended,
  // lint css files
  {
    files: ["**/*.css"],
    plugins: {
      css: cssPlugin,
    },
    language: "css/css",
    extends: ["css/recommended"],
    rules: {
      "css/no-important": "warn",
      "css/no-empty-blocks": "warn",
      "css/use-baseline": "warn",
      // `--sb-*` tokens live in base.css/ThemeManager, not each file, so the
      // per-file rule can't resolve them — allow unknown vars to avoid noise.
      "css/no-invalid-properties": ["warn", { allowUnknownVariables: true }],
    },
  },
  {
    // The Seed Bible reader's co-located component CSS (split out of the former
    // app/main.css) intentionally uses not-yet-baseline features; the original
    // monolith disabled this rule at the top of the file, so keep it off here.
    files: [
      "packages/seed-bible/seed-bible/components/**/*.css",
      "packages/seed-bible/seed-bible/app/styles/**/*.css",
    ],
    rules: {
      "css/use-baseline": "off",
    },
  },
  {
    files: ["**/*.json"],
    language: "json/json",
    plugins: {
      json: jsonPlugin,
    },
  },

  // Disabled rules
  {
    files: [
      "packages/**/*.{js,mjs,cjs,ts,tsx,jsx,css}",
      "script/**/*.{js,mjs,cjs,ts,tsx,jsx,css}",
      "test/**/*.{js,mjs,cjs,ts,tsx,jsx,css}",
    ],

    rules: {
      // These rules should be fixed
      "no-constant-binary-expression": "error",
      "no-constant-condition": "error",
      "@typescript-eslint/no-unused-expressions": "error",
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
      "@typescript-eslint/no-explicit-any": "error",
      "no-empty": "error",
      "no-prototype-builtins": "error",
      "no-case-declarations": "error",
      "no-empty-pattern": "error",

      // These rules can be ignored for now
      "prefer-const": [
        "warn",
        {
          destructuring: "all",
          // Allows a closure to read a `let` before its one assignment.
          ignoreReadBeforeAssign: true,
        },
      ],
      "no-useless-escape": "off",
      "no-control-regex": "off",
    },
  },
  {
    files: ["packages/**/*.{js,mjs,cjs,ts,tsx,jsx,ts,tsx}"],
    plugins: {
      "seed-bible-i18n": i18nPlugin,
    },
    rules: {
      "seed-bible-i18n/translation-missing-keys": "error",
      "seed-bible-i18n/i18n-untranslated-content": "warn",
    },
  },
  {
    files: ["packages/seed-bible/seed-bible/i18n/*.json"],
    language: "json/json",
    plugins: {
      json: jsonPlugin,
      "seed-bible-i18n": i18nJsonPlugin,
    },
    rules: {
      "seed-bible-i18n/translation-unused-keys": [
        "warn",
        {
          exemptKeys: [
            "text-section-bookTitle",
            "text-section-heading",
            "text-section-verse",
            "bold",
            "regular",
            "light",
            "1-psalms",
            "2-psalms",
            "3-psalms",
            "4-psalms",
            "5-psalms",
            // No longer used: the sign-in prompt now lists kinds with
            // Intl.ListFormat. Kept until translators drop it from every
            // locale, since only en.json is edited here.
            "adopt-device-content-kind-both",

            // Colors
            "color-emerald",
            "color-blue",
            "color-pink",
            "color-amber",
            "color-violet",
            "color-red",
            "color-green",
            "color-orange",
            "color-cyan",
            "color-rose",
            "color-purple",
            "color-teal",

            // Animal icons
            "animal-forest",
            "animal-park",
            "animal-eco",
            "animal-pets",
            "animal-cruelty_free",
            "animal-local_cafe",
            "animal-local_florist",
            "animal-grass",
            "animal-potted_plant",
            "animal-nature",

            "terms-of-service-policy",
            "privacy-policy-policy",
            "code-of-conduct-policy",

            // The website widget, and the badges on the docs site, which are
            // made from these files (see docs/website-widget.md).
            "widget-badge-open",
            "widget-badge-add",
            "widget-open-short",
            "widget-add-short",
            "widget-read-passage",
            "widget-read-named-passage",
            "widget-description",
            "widget-add-our-extension",
            "widget-dismiss",
          ],
        },
      ],
      "seed-bible-i18n/translation-incomplete-translations": "warn",
      "seed-bible-i18n/translation-placeholders": "error",
    },
  },
  {
    files: ["packages/**/extension.json"],
    language: "json/json",
    plugins: {
      json: jsonPlugin,
      "seed-bible-i18n": i18nJsonPlugin,
    },
    rules: {
      "seed-bible-i18n/translation-extension-incomplete-translations": "warn",
      "seed-bible-i18n/translation-extension-key-format": "error",
      "seed-bible-i18n/translation-placeholders": "error",
    },
  },
  {
    files: [
      "packages/seed-bible/seed-bible/managers/**/*.{ts,tsx}",
      "packages/seed-bible/seed-bible/components/**/*.{ts,tsx}",
      "packages/seed-bible/seed-bible/app/**/*.{ts,tsx}",
    ],
    plugins: {
      "seed-bible-hydration": hydrationPlugin,
    },
    rules: {
      "seed-bible-hydration/no-immediate-storage-access": "error",
    },
  },
  {
    files: ["{packages,standalone}/**/*.{js,mjs,cjs,ts,tsx,jsx}"],
    ignores: ["packages/seed-bible/seed-bible/app/localStorage.ts"],
    rules: noLocalStorage(
      "Use safeLocalStorage from app/localStorage.ts, and add the key there, so a full or blocked localStorage can't break the app."
    ),
  },
  {
    files: ["patterns/**/*.{js,mjs,cjs,ts,tsx,jsx}"],
    rules: noLocalStorage(
      "Patterns run on another origin, where the app's safeLocalStorage can't look after what they save. Keep it in CasualOS instead."
    ),
  },
  {
    files: ["test/**/*.{js,mjs,cjs,ts,tsx,jsx,css}"],
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.vitest,
      },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
    },
  },
]);
