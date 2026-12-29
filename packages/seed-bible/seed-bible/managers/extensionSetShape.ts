// The shape the app accepts for a fetched extension set. Its own module, so
// the account MCP can check an extension link by the same rules without
// bundling the rest of ExtensionManager.

import type {
  ExtensionMeta,
  ExtensionSet,
  ExtensionTranslation,
  UploadedExtension,
} from "./ExtensionManager";

/**
 * Runtime type guard for `ExtensionTranslation`, used by `isExtensionMeta`.
 */
function isExtensionTranslation(value: unknown): value is ExtensionTranslation {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as Partial<ExtensionTranslation>).title === "string" &&
    typeof (value as Partial<ExtensionTranslation>).description === "string"
  );
}

/**
 * Runtime type guard for `ExtensionMeta`, used by `isUploadedExtension`.
 */
function isExtensionMeta(value: unknown): value is ExtensionMeta {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const meta = value as Partial<ExtensionMeta>;
  if (typeof meta.id !== "string") {
    return false;
  }
  if (
    typeof meta.translations !== "object" ||
    meta.translations === null ||
    !isExtensionTranslation(meta.translations.en)
  ) {
    return false;
  }
  if (
    meta.dependencies !== undefined &&
    (!Array.isArray(meta.dependencies) ||
      !meta.dependencies.every((dep) => typeof dep === "string"))
  ) {
    return false;
  }
  if (meta.autoinstall !== undefined && typeof meta.autoinstall !== "boolean") {
    return false;
  }
  return true;
}

/**
 * Runtime type guard for `UploadedExtension` — the only `Extension` variant
 * that can survive a round-trip through `JSON.parse` (`ImportExtension.import`
 * is a function, which JSON can never carry), so this is what a fetched
 * `ExtensionSet`'s entries are checked against.
 */
export function isUploadedExtension(
  value: unknown
): value is UploadedExtension {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as Partial<UploadedExtension>).url === "string" &&
    isExtensionMeta((value as Partial<UploadedExtension>).meta)
  );
}

/**
 * Runtime type guard for a fetched `ExtensionSet`. Used by
 * `discoverExtensionSet` to validate arbitrary JSON from a URL before
 * tracking it — `loadListTranslations` isn't checked since it's
 * function-valued and can never appear in real JSON, so a fetched set simply
 * never has it.
 */
export function isExtensionSet(value: unknown): value is ExtensionSet {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const set = value as Partial<ExtensionSet>;
  return (
    typeof set.id === "string" &&
    Array.isArray(set.extensions) &&
    set.extensions.every(isUploadedExtension)
  );
}
