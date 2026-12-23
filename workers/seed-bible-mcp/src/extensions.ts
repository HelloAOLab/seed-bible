// A Custom Branding's extensions, read and changed by the same rules as the
// app's Customize panel (`CustomizationsManager`'s extension edits).

import type {
  DefaultExtensionAvailability,
  ExtensionAvailability,
} from "../../../packages/seed-bible/seed-bible/managers/customizationModel";
import {
  isSensitiveSetting,
  settingConstraintProblems,
  type ExtensionSettingValue,
} from "../../../packages/seed-bible/seed-bible/managers/extensionSettingConstraints";
import { sourcedExtensionId } from "../../../packages/seed-bible/seed-bible/managers/ExtensionPermissions";
import {
  isExtensionSet,
  isUploadedExtension,
} from "../../../packages/seed-bible/seed-bible/managers/extensionSetShape";
import { BrandingEditError, type StoredCustomization } from "./branding";
import {
  BUILT_IN_EXTENSIONS,
  type DescribedSetting,
} from "./built-in-extensions";
import { fetchPublicBytes } from "./images";

/** The tools' names for the app's availabilities. */
export const EXTENSION_MODES = ["available", "auto", "hidden"] as const;
export type ExtensionMode = (typeof EXTENSION_MODES)[number];

const TO_AVAILABILITY: Record<ExtensionMode, ExtensionAvailability> = {
  available: "available",
  auto: "auto-installed",
  hidden: "hidden",
};

function toMode(availability: ExtensionAvailability): ExtensionMode {
  return availability === "auto-installed" ? "auto" : availability;
}

const MAX_EXTENSION_SET_BYTES = 1024 * 1024;

/**
 * Extension links one branding may have. Each is downloaded whenever its
 * extensions are listed, so this keeps that to a handful of requests.
 */
export const MAX_EXTENSION_LINKS = 20;

export interface LinkedExtension {
  id: string;
  name: string;
  description: string;
  settings?: Readonly<Record<string, DescribedSetting>>;
}

/**
 * The extensions an extension link (a hosted extension set, as
 * `seed-bible-extension-scripts publish` makes) offers, with the ids the app
 * knows them by. Throws when the link doesn't load or isn't an extension set,
 * as the app's `discoverExtensionSet` refuses it.
 */
export async function fetchExtensionSet(
  url: string,
  fetchImpl?: typeof fetch
): Promise<LinkedExtension[]> {
  if (!/^https:\/\//i.test(url)) {
    throw new BrandingEditError(
      `"${url}" can't be used: extension links must start with https://.`
    );
  }
  const bytes = await fetchPublicBytes(url, {
    maxBytes: MAX_EXTENSION_SET_BYTES,
    accept: "application/json",
    noun: "extension link",
    fetchImpl,
  });
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new BrandingEditError(
      `${url} isn't an extension link: it didn't answer with JSON.`
    );
  }
  const set = unwrapRecordData(url, body);
  // The app's own check: if any entry fails it, the app ignores the whole
  // set, so readers would get none of its extensions.
  if (!isExtensionSet(set)) {
    const extensions =
      isRecord(set) && Array.isArray(set.extensions) ? set.extensions : null;
    if (!isRecord(set) || typeof set.id !== "string" || !extensions) {
      throw new BrandingEditError(
        `${url} isn't an extension link: what it answered isn't an extension set.`
      );
    }
    const bad = extensions.find((entry) => !isUploadedExtension(entry));
    const badId =
      isRecord(bad) && isRecord(bad.meta) && typeof bad.meta.id === "string"
        ? ` ("${bad.meta.id}")`
        : "";
    throw new BrandingEditError(
      `${url} isn't an extension link Seed Bible can use: one of its extensions${badId} is missing its id, bundle or English name, or has dependencies or autoinstall that aren't valid. Seed Bible ignores the whole set until it's fixed.`
    );
  }
  const offered: LinkedExtension[] = [];
  for (const entry of set.extensions) {
    if (!isUploadedExtension(entry)) continue;
    let id: string;
    try {
      id = sourcedExtensionId(new URL(entry.url, url).href, entry.meta.id);
    } catch {
      // As the app does: an extension whose bundle address can't be read is
      // left out, and the rest of the set still works.
      continue;
    }
    const english = entry.meta.translations.en;
    offered.push({
      id,
      name: english.title,
      description: english.description,
      settings: readSettings(entry.meta.settings, english),
    });
  }
  return offered;
}

/**
 * The settings a linked extension declares. The app's shape check doesn't
 * cover them, so any entry that isn't a setting definition is left out.
 */
function readSettings(
  declared: unknown,
  english: Record<string, string>
): Record<string, DescribedSetting> | undefined {
  if (!isRecord(declared)) return undefined;
  const text = (key: string) =>
    typeof english[key] === "string" ? english[key] : undefined;
  const settings = Object.entries(declared).flatMap(([key, definition]) =>
    isRecord(definition) &&
    ["string", "boolean", "number"].includes(definition.type as string)
      ? [
          [
            key,
            {
              ...definition,
              title: text(`setting-${key}-title`) ?? key,
              description: text(`setting-${key}-description`),
            } as DescribedSetting,
          ] as const,
        ]
      : []
  );
  return settings.length > 0 ? Object.fromEntries(settings) : undefined;
}

/** As the app's `unwrapRecordData`: a set kept in a records server data record arrives wrapped. */
function unwrapRecordData(url: string, body: unknown): unknown {
  if (
    new URL(url).pathname === "/api/v2/records/data" &&
    isRecord(body) &&
    body.success === true
  ) {
    return body.data;
  }
  return body;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

interface ExtensionSetLink {
  url: string;
  extensionIds: string[];
}

function settingsOf(
  c: StoredCustomization
): Record<string, ExtensionAvailability> {
  return isRecord(c.extensionSettings)
    ? (c.extensionSettings as Record<string, ExtensionAvailability>)
    : {};
}

function linksOf(c: StoredCustomization): ExtensionSetLink[] {
  return Array.isArray(c.extensionSets)
    ? (c.extensionSets as ExtensionSetLink[])
    : [];
}

function settingDefaultsOf(
  c: StoredCustomization
): Record<string, Record<string, ExtensionSettingValue>> {
  return isRecord(c.extensionSettingDefaults)
    ? (c.extensionSettingDefaults as Record<
        string,
        Record<string, ExtensionSettingValue>
      >)
    : {};
}

function defaultOf(c: StoredCustomization): DefaultExtensionAvailability {
  return c.defaultExtensionAvailability === "hidden" ? "hidden" : "available";
}

export type ExtensionChange =
  | {
      id: string;
      mode?: ExtensionMode | "default";
      /** The branding's values for the extension's settings; null clears one. */
      settings?: Record<string, ExtensionSettingValue | null>;
    }
  | { url: string; mode?: ExtensionMode };

export interface ExtensionsEdit {
  changes: ExtensionChange[];
  removeLinks: string[];
  defaultMode?: DefaultExtensionAvailability;
}

/**
 * `current` with `changes` applied, refusing any value the app would ignore.
 * `declared` is undefined when the extension's settings couldn't be read;
 * values can still be cleared then.
 */
function applySettingValues(
  extensionId: string,
  declared: Readonly<Record<string, DescribedSetting>> | undefined,
  current: Record<string, ExtensionSettingValue>,
  changes: Record<string, ExtensionSettingValue | null>
): Record<string, ExtensionSettingValue> {
  const next = { ...current };
  for (const [key, value] of Object.entries(changes)) {
    if (value === null && Object.hasOwn(next, key)) {
      delete next[key];
      continue;
    }
    if (!declared) {
      throw new BrandingEditError(
        `The settings of "${extensionId}" couldn't be read: it has none, or its extension link didn't load.`
      );
    }
    const definition = Object.hasOwn(declared, key) ? declared[key] : undefined;
    if (!definition) {
      throw new BrandingEditError(
        `"${extensionId}" has no setting "${key}". Its settings: ${
          Object.keys(declared)
            .filter((k) => !isSensitiveSetting(declared[k]))
            .join(", ") || "none"
        }.`
      );
    }
    if (isSensitiveSetting(definition)) {
      throw new BrandingEditError(
        `"${key}" of "${extensionId}" is a secret, so it can't be set here. Someone who manages the branding can enter it in Seed Bible: Customize → Extensions → the extension's settings.`
      );
    }
    if (value === null) continue;
    const problems = settingConstraintProblems(value, definition);
    if (problems.length > 0) {
      throw new BrandingEditError(
        `"${key}" of "${extensionId}" can't be set: ${problems.join("; ")}.`
      );
    }
    next[key] = value;
  }
  return next;
}

/**
 * `c` with `edit` applied. `fetched` has what each link in `edit.changes`
 * offers, and what the branding's links offer now when an id in
 * `edit.changes` isn't among their saved ids. Changes apply in order, after
 * links are removed, so an id can be set in the same call that links its set.
 */
export function applyExtensionsEdit(
  c: StoredCustomization,
  edit: ExtensionsEdit,
  fetched: ReadonlyMap<string, LinkedExtension[]>
): StoredCustomization {
  let links = linksOf(c);
  const settings = { ...settingsOf(c) };
  const settingDefaults = { ...settingDefaultsOf(c) };

  for (const url of edit.removeLinks) {
    const removed = links.find((link) => link.url === url);
    if (!removed) {
      throw new BrandingEditError(
        `This Custom Branding doesn't link to ${url}. Its extension links: ${links.map((l) => l.url).join(", ") || "none"}.`
      );
    }
    links = links.filter((link) => link !== removed);
    // As in the app: what was set for the link's extensions goes with it,
    // unless another link still offers them.
    const stillLinked = new Set(links.flatMap((link) => link.extensionIds));
    for (const id of removed.extensionIds) {
      if (!stillLinked.has(id)) {
        delete settings[id];
        delete settingDefaults[id];
      }
    }
  }

  for (const change of edit.changes) {
    if ("url" in change) {
      const offered = fetched.get(change.url) ?? [];
      const ids = offered.map((e) => e.id);
      for (const id of ids) {
        if (change.mode) {
          settings[id] = TO_AVAILABILITY[change.mode];
        } else {
          // As in the app: explicit, so a branding whose default is
          // "hidden" still offers what was just linked.
          settings[id] ??= "available";
        }
      }
      const existing = links.find((link) => link.url === change.url);
      const next: ExtensionSetLink = {
        url: change.url,
        extensionIds: [...new Set([...(existing?.extensionIds ?? []), ...ids])],
      };
      if (!existing && links.length >= MAX_EXTENSION_LINKS) {
        throw new BrandingEditError(
          `A Custom Branding can have at most ${MAX_EXTENSION_LINKS} extension links. Remove one with removeLinks before adding ${change.url}.`
        );
      }
      links = existing
        ? links.map((link) => (link === existing ? next : link))
        : [...links, next];
      continue;
    }
    const builtIn = BUILT_IN_EXTENSIONS.find((e) => e.id === change.id);
    const known =
      builtIn !== undefined ||
      links.some((link) => link.extensionIds.includes(change.id));
    if (!known) {
      // An extension its publisher added to a linked set after the link was:
      // listAvailableExtensions shows it, so setting it should work too.
      const offering = links.find((link) =>
        fetched.get(link.url)?.some((e) => e.id === change.id)
      );
      if (!offering) {
        throw new BrandingEditError(
          `"${change.id}" isn't a built-in extension or one from this branding's extension links. Use listAvailableExtensions() for the ids.`
        );
      }
      const next: ExtensionSetLink = {
        ...offering,
        extensionIds: [...offering.extensionIds, change.id],
      };
      links = links.map((link) => (link === offering ? next : link));
    }
    if (change.mode === "default") {
      delete settings[change.id];
    } else if (change.mode) {
      settings[change.id] = TO_AVAILABILITY[change.mode];
    }
    if (change.settings) {
      const source =
        builtIn ??
        links
          .flatMap((link) => fetched.get(link.url) ?? [])
          .find((e) => e.id === change.id);
      settingDefaults[change.id] = applySettingValues(
        change.id,
        source?.settings,
        settingDefaults[change.id] ?? {},
        change.settings
      );
    }
  }

  return {
    ...c,
    extensionSettings: settings,
    extensionSets: links,
    extensionSettingDefaults: settingDefaults,
    ...(edit.defaultMode
      ? { defaultExtensionAvailability: edit.defaultMode }
      : {}),
  };
}

/**
 * When `changes` set an id that's neither built in nor among the ids saved
 * with the branding's links, or the settings of one that isn't built in,
 * downloads those links into `fetched`, so `applyExtensionsEdit` can find what
 * offers it now and which settings it declares. A link that doesn't load is
 * left out; a new id or setting value only it offers is then refused.
 */
export async function fetchLinksForChanges(
  located: { customization: StoredCustomization },
  changes: ExtensionChange[],
  fetched: Map<string, LinkedExtension[]>,
  fetchImpl?: typeof fetch
): Promise<void> {
  const links = linksOf(located.customization);
  const savedIds = new Set(links.flatMap((link) => link.extensionIds));
  const needsLookup = changes.some(
    (change) =>
      "id" in change &&
      !BUILT_IN_EXTENSIONS.some((e) => e.id === change.id) &&
      (!savedIds.has(change.id) || change.settings !== undefined)
  );
  if (!needsLookup) return;
  await Promise.all(
    links
      .filter((link) => !fetched.has(link.url))
      .map(async (link) => {
        try {
          fetched.set(link.url, await fetchExtensionSet(link.url, fetchImpl));
        } catch {
          // Left out: an id only this link offers is refused as unknown.
        }
      })
  );
}

/** A setting's definition and label, and the branding's own value if it has one. */
export type SettingDescription = DescribedSetting & {
  key: string;
  value?: ExtensionSettingValue;
};

export interface ExtensionDescription {
  id: string;
  name: string | null;
  description: string | null;
  builtIn: boolean;
  /** The extension link it comes from; only for ones that aren't built in. */
  link?: string;
  /** How the branding offers it; only when a branding was given. */
  mode?: ExtensionMode;
  /** Whether `mode` comes from the branding's default rather than its own setting. */
  followsDefault?: boolean;
  /** The settings a branding can set; absent when there are none. */
  settings?: SettingDescription[];
}

export interface ExtensionsDescription {
  extensions: ExtensionDescription[];
  defaultMode?: DefaultExtensionAvailability;
  links?: { url: string; error?: string }[];
  notes: string[];
}

const NOTES = [
  'Modes: "available" lists the extension in Settings → Extensions for readers to install themselves; "auto" installs it for every reader while the branding is on; "hidden" doesn\'t offer it.',
  "Settings: an extension's settings list what setCustomBrandingExtensions() can set. A setting's value is the branding's own; without one, readers get its default. A reader's own choice wins over both. API keys and other secrets aren't listed, and are entered in Seed Bible's Customize panel.",
  "Readers still approve the permissions of an extension from a link before it runs, even an auto-installed one.",
  "The iPhone and Android apps only offer built-in extensions; extensions from links work on the web.",
];

/**
 * Every extension a branding can offer, and how `c` offers each one. Without
 * `c`, just the built-in extensions. Each extension link is fetched for its
 * extensions' names unless `fetched` already has it.
 */
export async function describeExtensions(
  c: StoredCustomization | null,
  fetched: Map<string, LinkedExtension[]>,
  fetchImpl?: typeof fetch
): Promise<ExtensionsDescription> {
  const modeOf = (id: string) => {
    if (!c) return {};
    const explicit = settingsOf(c)[id];
    return {
      mode: toMode(explicit ?? defaultOf(c)),
      followsDefault: explicit === undefined,
    };
  };
  const describeSettings = (
    id: string,
    declared: Readonly<Record<string, DescribedSetting>> | undefined
  ): { settings?: SettingDescription[] } => {
    const values = c ? settingDefaultsOf(c)[id] : undefined;
    const settings = Object.entries(declared ?? {})
      .filter(([, definition]) => !isSensitiveSetting(definition))
      .map(([key, definition]) => ({
        key,
        ...definition,
        ...(values && Object.hasOwn(values, key) ? { value: values[key] } : {}),
      }));
    return settings.length > 0 ? { settings } : {};
  };
  const extensions: ExtensionDescription[] = BUILT_IN_EXTENSIONS.map(
    ({ id, name, description, settings }) => ({
      id,
      name,
      description,
      builtIn: true,
      ...modeOf(id),
      ...describeSettings(id, settings),
    })
  );
  if (!c) return { extensions, notes: NOTES };

  const links = await Promise.all(
    linksOf(c).map(async (link) => {
      let offered = fetched.get(link.url);
      let error: string | undefined;
      if (!offered) {
        try {
          offered = await fetchExtensionSet(link.url, fetchImpl);
          fetched.set(link.url, offered);
        } catch (err) {
          error = err instanceof Error ? err.message : String(err);
        }
      }
      return { link, offered: offered ?? [], error };
    })
  );
  const seen = new Set(extensions.map((e) => e.id));
  for (const { link, offered } of links) {
    const ids = new Set([...link.extensionIds, ...offered.map((e) => e.id)]);
    for (const id of ids) {
      if (seen.has(id)) continue;
      seen.add(id);
      const found = offered.find((e) => e.id === id);
      extensions.push({
        id,
        name: found?.name ?? null,
        description: found?.description ?? null,
        builtIn: false,
        link: link.url,
        ...modeOf(id),
        ...describeSettings(id, found?.settings),
      });
    }
  }
  return {
    extensions,
    defaultMode: defaultOf(c),
    links: links.map(({ link, error }) => ({
      url: link.url,
      ...(error ? { error } : {}),
    })),
    notes: NOTES,
  };
}
