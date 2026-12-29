// Seed Bible Custom Brandings ("customizations" in the app's code): reading
// them by the app's own rules (`customizationModel`, `ThemeManager`), and the
// edits the MCP tools make to them.
//
// Edits always start from the record as stored and only change the fields
// they're about, so fields a newer app writes are kept when this worker saves.

import type { AppIcons } from "../../../packages/seed-bible/seed-bible/app/brandingIcons";
import {
  buildCustomFontValue,
  CUSTOMIZATION_COLOR_FIELDS,
  CUSTOMIZATION_COLOR_GROUPS,
  CUSTOMIZATION_FONT_FIELDS,
  CUSTOMIZATION_FONT_PRESETS,
  CUSTOMIZATION_ICON_IDS,
  DEFAULT_ROLE_FIELD_MAP,
  fillSchemeDefaults,
  getThemeDefaultRole,
  MIN_READABLE_CONTRAST_RATIO,
  followPrimaryColor,
  NEW_CUSTOMIZATION_EXTENSION_SETTINGS,
  parseCustomization as parseAppCustomization,
  PRIMARY_FOLLOWER_KEYS,
  withoutEmptyAboutParts,
  type BrandAbout,
  type CustomizationSample,
  type VariantDefaultRole,
} from "../../../packages/seed-bible/seed-bible/managers/customizationModel";
import {
  DARK_THEME,
  DEFAULT_HIGHLIGHT_IDS,
  LIGHT_THEME,
  resolveThemeColor,
  type BibleTheme,
  type ThemeColorKey,
  type ThemeFontFamilyKey,
  type ThemeHighlightColor,
} from "../../../packages/seed-bible/seed-bible/managers/ThemeManager";

import { themeContrastWarnings } from "./contrast";

export const SEED_BIBLE_ORIGIN = "https://seedbible.org";

export const COLOR_KEYS: readonly ThemeColorKey[] =
  CUSTOMIZATION_COLOR_FIELDS.map((f) => f.key);
export const FONT_KEYS: readonly ThemeFontFamilyKey[] =
  CUSTOMIZATION_FONT_FIELDS.map((f) => f.key);

export const HIGHLIGHT_FIELDS = [
  "color",
  "fontColor",
  "wordsOfJesusFontColor",
] as const satisfies readonly (keyof ThemeHighlightColor)[];
export type HighlightField = (typeof HIGHLIGHT_FIELDS)[number];
export type HighlightColors = Partial<Record<HighlightField, string>>;

export const MAX_LOGO_BYTES = 5 * 1024 * 1024;

/** The built-in themes a Custom Branding theme is based on. */
const BASE_THEMES: Record<"light" | "dark", BibleTheme> = {
  light: LIGHT_THEME,
  dark: DARK_THEME,
};

/**
 * A stored theme. Like the app's `CustomizationThemeVariant`, but with the
 * fields and theme keys this worker doesn't know about kept.
 */
export interface StoredVariant {
  id: string;
  name: string;
  baseTheme: string;
  themes: Record<string, string>;
  highlightColors: Record<string, HighlightColors>;
  /** This theme's own logo, shown instead of the branding's `logoUrl` while the theme is on. */
  logoUrl?: string | null;
  createdAt: number;
  updatedAt: number;
  [key: string]: unknown;
}

/**
 * A stored Custom Branding. Like the app's `SeedBibleCustomization`, but with
 * the fields this worker doesn't know about kept.
 */
export interface StoredCustomization {
  id: string;
  name: string;
  variants: StoredVariant[];
  defaultVariantId: string;
  defaultLightVariantId?: string;
  defaultDarkVariantId?: string;
  logoUrl?: string | null;
  websiteUrl?: string;
  about?: BrandAbout;
  /** Set while it's a sample nobody has claimed. */
  sample?: CustomizationSample;
  icons?: Record<string, string>;
  defaultTranslationId?: string;
  contentRecordName?: string;
  studioId?: string;
  /** The branding's own domain, set once CasualOS has verified it. */
  customDomain?: string;
  /** App icons made from the logo (`app/brandingIcons.ts`). */
  appIcons?: AppIcons;
  createdAt: number;
  updatedAt: number;
  [key: string]: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/**
 * A stored record as a Custom Branding, or null when the app wouldn't load
 * it. What the app reads comes from the app's parse; everything else is
 * carried over from the record so saving doesn't drop it.
 */
export function parseCustomization(data: unknown): StoredCustomization | null {
  const parsed = parseAppCustomization(data);
  if (!parsed || !isRecord(data) || !Array.isArray(data.variants)) {
    return null;
  }
  const rawVariants: unknown[] = data.variants;
  return {
    ...data,
    ...parsed,
    variants: parsed.variants.map((variant, i) => {
      const raw = rawVariants[i];
      const stored = isRecord(raw) ? raw : {};
      return {
        ...stored,
        ...variant,
        // The app's parse validated these as strings, then kept only the
        // keys it knows.
        themes: {
          ...(stored.themes as Record<string, string>),
          ...variant.themes,
        },
        highlightColors: {
          ...(stored.highlightColors as Record<string, HighlightColors>),
          ...variant.highlightColors,
        },
      };
    }),
  };
}

/** The record a Custom Branding is saved in: its studio's, or its creator's own. */
export function customizationRecordName(
  customization: Pick<StoredCustomization, "studioId">,
  ownerId: string
): string {
  return customization.studioId ?? ownerId;
}

/** The link that opens Seed Bible with a Custom Branding applied. */
export function shareLink(recordName: string, id: string): string {
  const url = new URL("/", SEED_BIBLE_ORIGIN);
  url.searchParams.set("customization", `${recordName}.${id}`);
  return url.toString();
}

/**
 * The link that opens a sample with its "Make it yours" claim open. A sample
 * can be claimed from its ordinary link too; this one just starts there.
 */
export function claimLink(recordName: string, id: string): string {
  const url = new URL(shareLink(recordName, id));
  url.searchParams.set("claim", "1");
  return url.toString();
}

export type BrandingKind = "standard" | "sample";

export function kindOf(c: StoredCustomization): BrandingKind {
  return c.sample ? "sample" : "standard";
}

export function newVariant(
  id: string,
  name: string,
  baseTheme: "light" | "dark",
  now: number
): StoredVariant {
  return {
    id,
    name,
    baseTheme,
    themes: {},
    highlightColors: {},
    createdAt: now,
    updatedAt: now,
  };
}

/** A new Custom Branding, as the app's create flow makes one. */
export function newCustomization(options: {
  id: string;
  name: string;
  studioId: string;
  variant: StoredVariant;
  now: number;
}): StoredCustomization {
  return fillSchemeDefaults({
    id: options.id,
    name: options.name,
    studioId: options.studioId,
    variants: [options.variant],
    defaultVariantId: options.variant.id,
    logoUrl: null,
    icons: {},
    createdAt: options.now,
    updatedAt: options.now,
    extensionSettings: { ...NEW_CUSTOMIZATION_EXTENSION_SETTINGS },
    extensionSets: [],
    extensionSettingDefaults: {},
    extensionSensitiveProxies: {},
  });
}

// Colors ------------------------------------------------------------------

/**
 * A CSS color value safe to store, or null when it isn't one. Hex colors,
 * `rgb()`/`hsl()` functions and color keywords are accepted; anything that
 * could break out of a CSS declaration isn't.
 */
export function normalizeColor(value: string): string | null {
  const trimmed = value.trim();
  if (/^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  if (
    /^(rgb|rgba|hsl|hsla)\(\s*[-+0-9.%,\s/a-z]+\)$/i.test(trimmed) &&
    trimmed.length <= 64
  ) {
    return trimmed;
  }
  if (/^[a-z]{3,30}$/i.test(trimmed)) {
    return trimmed.toLowerCase() === "currentcolor"
      ? "currentColor"
      : trimmed.toLowerCase();
  }
  return null;
}

/**
 * A font-family value safe to store, or null when it isn't one. A preset
 * name ("Newsreader") becomes its full value; any other single font name
 * becomes "<name>, sans-serif" as in the app's custom font field, and is
 * loaded from Google Fonts. A full stack ("Lora, Georgia, serif") is kept.
 */
export function normalizeFont(value: string): string | null {
  const trimmed = value.trim();
  const preset = CUSTOMIZATION_FONT_PRESETS.find(
    (p) =>
      p.name.toLowerCase() === trimmed.toLowerCase() ||
      p.value.toLowerCase() === trimmed.toLowerCase()
  );
  if (preset) return preset.value;
  if (trimmed.includes(",")) {
    const parts = trimmed
      .split(",")
      .map((p) => p.trim().replace(/^["']|["']$/g, ""))
      .filter(Boolean);
    if (
      parts.length === 0 ||
      parts.some((p) => !/^[A-Za-z0-9 -]{1,60}$/.test(p))
    ) {
      return null;
    }
    return parts.join(", ");
  }
  return trimmed.length <= 60 ? buildCustomFontValue(trimmed) || null : null;
}

// Theme edits ---------------------------------------------------------------

export class BrandingEditError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BrandingEditError";
  }
}

export interface ThemeEdit {
  name?: string;
  baseTheme?: "light" | "dark";
  /** Color overrides; null resets one to the base theme's value. */
  colors?: Partial<Record<string, string | null>>;
  /** Font overrides; null resets one to the base theme's value. */
  fonts?: Partial<Record<string, string | null>>;
  /** Highlight overrides by highlight id; null resets the whole highlight. */
  highlightColors?: Partial<
    Record<string, Partial<Record<string, string | null>> | null>
  >;
}

export function baseThemeOf(
  variant: Pick<StoredVariant, "baseTheme">
): BibleTheme {
  return variant.baseTheme === "dark" ? BASE_THEMES.dark : BASE_THEMES.light;
}

/**
 * `variant` with `edit` applied. As in the app, setting the primary color
 * also moves the primary text, secondary and tertiary colors along with it,
 * picking ones that stay readable, unless they've been set to something else
 * (or are set in the same edit). Changing the text or background colors or
 * the base theme moves them too, since a dark base takes darker shades than
 * a light one.
 */
export function applyThemeEdit(
  variant: StoredVariant,
  edit: ThemeEdit,
  now: number
): StoredVariant {
  const themes = { ...variant.themes };
  const highlightColors = { ...variant.highlightColors };
  const next: StoredVariant = { ...variant };

  if (edit.name !== undefined) {
    const name = edit.name.trim();
    if (!name) throw new BrandingEditError("A theme name can’t be empty.");
    next.name = name;
  }
  if (edit.baseTheme !== undefined) {
    next.baseTheme = edit.baseTheme;
  }

  for (const [key, raw] of Object.entries(edit.colors ?? {})) {
    if (!(COLOR_KEYS as readonly string[]).includes(key)) {
      throw new BrandingEditError(
        `"${key}" isn't a theme color. Use one of: ${COLOR_KEYS.join(", ")}.`
      );
    }
    if (raw === null || raw === undefined) {
      delete themes[key];
      continue;
    }
    const value = normalizeColor(raw);
    if (!value) {
      throw new BrandingEditError(
        `"${raw}" isn't a color for ${key}. Use a hex color such as "#1e40af".`
      );
    }
    themes[key] = value;
  }

  const followed = followPrimaryColor({
    previous: variant.themes,
    next: themes,
    previousBase: baseThemeOf(variant).variables,
    base: baseThemeOf(next).variables,
    setInEdit: (key) => !!edit.colors && key in edit.colors,
  });
  for (const key of PRIMARY_FOLLOWER_KEYS) {
    const value = followed[key];
    if (value === undefined) delete themes[key];
    else themes[key] = value;
  }

  for (const [key, raw] of Object.entries(edit.fonts ?? {})) {
    if (!(FONT_KEYS as readonly string[]).includes(key)) {
      throw new BrandingEditError(
        `"${key}" isn't a theme font. Use one of: ${FONT_KEYS.join(", ")}.`
      );
    }
    if (raw === null || raw === undefined) {
      delete themes[key];
      continue;
    }
    const value = normalizeFont(raw);
    if (!value) {
      throw new BrandingEditError(
        `"${raw}" isn't a font for ${key}. Use a font name such as "Lora" or one of: ${CUSTOMIZATION_FONT_PRESETS.map((p) => p.name).join(", ")}.`
      );
    }
    themes[key] = value;
  }

  for (const [id, patch] of Object.entries(edit.highlightColors ?? {})) {
    if (!(DEFAULT_HIGHLIGHT_IDS as readonly string[]).includes(id)) {
      throw new BrandingEditError(
        `"${id}" isn't a highlight color. Use one of: ${DEFAULT_HIGHLIGHT_IDS.join(", ")}.`
      );
    }
    if (patch === null || patch === undefined) {
      delete highlightColors[id];
      continue;
    }
    const entry: HighlightColors = { ...highlightColors[id] };
    for (const [field, raw] of Object.entries(patch)) {
      if (!(HIGHLIGHT_FIELDS as readonly string[]).includes(field)) {
        throw new BrandingEditError(
          `"${field}" isn't part of a highlight color. Use: ${HIGHLIGHT_FIELDS.join(", ")}.`
        );
      }
      const f = field as HighlightField;
      if (raw === null || raw === undefined) {
        delete entry[f];
        continue;
      }
      const value = normalizeColor(raw);
      if (!value) {
        throw new BrandingEditError(
          `"${raw}" isn't a color for the ${id} highlight's ${field}.`
        );
      }
      entry[f] = value;
    }
    if (Object.keys(entry).length === 0) {
      delete highlightColors[id];
    } else {
      highlightColors[id] = entry;
    }
  }

  next.themes = themes;
  next.highlightColors = highlightColors;
  next.updatedAt = now;
  return next;
}

/**
 * Makes `variantId` the default theme for its kind: the Light default for a
 * Light-based theme, the Dark default for a Dark-based one. As in the app,
 * the fallback default follows along when it was of the same kind.
 */
export function setDefaultVariant(
  customization: StoredCustomization,
  variantId: string
): StoredCustomization {
  const variant = customization.variants.find((v) => v.id === variantId);
  if (!variant) {
    throw new BrandingEditError(`There's no theme with id "${variantId}".`);
  }
  const role = getThemeDefaultRole(variant.baseTheme);
  const fallback = customization.variants.find(
    (v) => v.id === customization.defaultVariantId
  );
  const fallbackRole = fallback
    ? getThemeDefaultRole(fallback.baseTheme)
    : role;
  return {
    ...customization,
    [DEFAULT_ROLE_FIELD_MAP[role]]: variantId,
    ...(fallbackRole === role ? { defaultVariantId: variantId } : {}),
  };
}

/** `customization` without the theme `variantId`. A branding keeps at least one theme. */
export function removeVariant(
  customization: StoredCustomization,
  variantId: string
): StoredCustomization {
  const removed = customization.variants.find((v) => v.id === variantId);
  if (!removed) {
    throw new BrandingEditError(`There's no theme with id "${variantId}".`);
  }
  if (customization.variants.length <= 1) {
    throw new BrandingEditError(
      "A Custom Branding needs at least one theme, so its last theme can’t be deleted."
    );
  }
  const remaining = customization.variants.filter((v) => v.id !== variantId);
  const removedRole = getThemeDefaultRole(removed.baseTheme);
  const defaultVariantId =
    customization.defaultVariantId === variantId
      ? (
          remaining.find(
            (v) => getThemeDefaultRole(v.baseTheme) === removedRole
          ) ?? remaining[0]!
        ).id
      : customization.defaultVariantId;
  return fillSchemeDefaults({
    ...customization,
    variants: remaining,
    defaultVariantId,
  });
}

// About card ----------------------------------------------------------------

/** A change to the About card. Absent parts stay; null clears one. */
export interface AboutEdit {
  website?: string | null;
  description?: string | null;
  links?: { label?: string; url: string }[] | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  officeHours?: string | null;
  services?: { name?: string; time: string }[] | null;
}

/** `c` with `edit` applied to its website and About card, as the app's editor saves them. */
export function applyAboutEdit(
  c: StoredCustomization,
  edit: AboutEdit
): StoredCustomization {
  const next: StoredCustomization = { ...c };
  if (edit.website !== undefined) {
    const website = edit.website?.trim();
    if (website) {
      next.websiteUrl = website;
    } else {
      delete next.websiteUrl;
    }
  }
  const changes: BrandAbout = {};
  const text = (value: string | null | undefined) =>
    value === undefined ? undefined : (value?.trim() ?? "");
  for (const key of [
    "description",
    "email",
    "phone",
    "address",
    "officeHours",
  ] as const) {
    const value = text(edit[key]);
    if (value !== undefined) changes[key] = value;
  }
  if (edit.links !== undefined) {
    changes.links = (edit.links ?? []).map((link) => ({
      label: link.label?.trim() ?? "",
      url: link.url.trim(),
    }));
  }
  if (edit.services !== undefined) {
    changes.services = (edit.services ?? []).map((service) => ({
      name: service.name?.trim() ?? "",
      time: service.time.trim(),
    }));
  }
  // The app's own rule: empty parts are dropped, and an empty card is none.
  const about = withoutEmptyAboutParts({ ...c.about, ...changes });
  delete next.about;
  return about ? { ...next, about } : next;
}

export function describeAbout(located: LocatedCustomization) {
  const { customization: c } = located;
  return {
    brandingId: c.id,
    name: c.name,
    website: c.websiteUrl ?? null,
    about: c.about ?? {},
  };
}

// Descriptions for the tools ---------------------------------------------

export type BrandingRole = "owner" | "admin" | "member";

export interface LocatedCustomization {
  customization: StoredCustomization;
  /** The record it's saved in. */
  recordName: string;
  /** The signed-in user's role: its creator ("owner"), or a studio admin or member. */
  role: BrandingRole;
}

function defaultRolesOf(
  customization: StoredCustomization,
  variant: StoredVariant
): VariantDefaultRole[] {
  const roles: VariantDefaultRole[] = [];
  if (customization.defaultLightVariantId === variant.id) roles.push("light");
  if (customization.defaultDarkVariantId === variant.id) roles.push("dark");
  if (customization.defaultVariantId === variant.id) roles.push("fallback");
  return roles;
}

function pick(
  source: Record<string, string>,
  keys: readonly string[]
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of keys) {
    if (typeof source[key] === "string") out[key] = source[key];
  }
  return out;
}

/** The theme `themeId` names, by id or by exact name (any case). */
export function findVariant(
  customization: StoredCustomization,
  themeId: string
): StoredVariant {
  const variant =
    customization.variants.find((v) => v.id === themeId) ??
    customization.variants.find(
      (v) => v.name.toLowerCase() === themeId.toLowerCase()
    );
  if (!variant) {
    throw new BrandingEditError(
      `This Custom Branding has no theme "${themeId}". Its themes: ${customization.variants.map((v) => `${v.name} (${v.id})`).join(", ")}.`
    );
  }
  return variant;
}

export function describeVariant(
  customization: StoredCustomization,
  variant: StoredVariant
) {
  const base = baseThemeOf(variant);
  const colors = pick(variant.themes, COLOR_KEYS);
  return {
    id: variant.id,
    name: variant.name,
    baseTheme: variant.baseTheme,
    defaultFor: defaultRolesOf(customization, variant),
    /** Null means the theme shows the branding's own logo. */
    logoUrl: variant.logoUrl ?? null,
    colors,
    fonts: pick(variant.themes, FONT_KEYS),
    highlightColors: variant.highlightColors,
    /** Text that falls under the readable contrast, worst first. */
    contrastWarnings: themeContrastWarnings(variant, base),
    /** The theme's main colors as they'll look, overrides or not. */
    effective: {
      primaryColor: colors.primaryColor ?? base.variables.primaryColor,
      secondaryColor: colors.secondaryColor ?? base.variables.secondaryColor,
      background: colors.background ?? base.variables.background,
      readerBackground:
        colors.readerBackground ?? base.variables.readerBackground,
      fontColor: colors.fontColor ?? base.variables.fontColor,
      fontFamily: variant.themes.fontFamily ?? base.variables.fontFamily,
    },
    updatedAt: new Date(variant.updatedAt).toISOString(),
  };
}

export function summarizeCustomization(located: LocatedCustomization) {
  const { customization: c, recordName, role } = located;
  return {
    id: c.id,
    name: c.name,
    role,
    shared: !!c.studioId,
    logoUrl: c.logoUrl ?? null,
    defaultTranslationId: c.defaultTranslationId ?? null,
    themes: c.variants.map((v) => ({
      id: v.id,
      name: v.name,
      logoUrl: v.logoUrl ?? null,
    })),
    customDomain: c.customDomain ?? null,
    // The verified domain always shows this branding, so its link needs
    // nothing more, as in the app.
    link: c.customDomain
      ? `https://${c.customDomain}/`
      : shareLink(recordName, c.id),
    kind: kindOf(c),
    ...(c.sample
      ? {
          preparedFor: c.sample.preparedFor,
          claimDomain: c.sample.domain,
          claimLink: claimLink(recordName, c.id),
        }
      : {}),
    updatedAt: new Date(c.updatedAt).toISOString(),
  };
}

export function describeCustomization(located: LocatedCustomization) {
  const { customization: c } = located;
  const extensionSettings = isRecord(c.extensionSettings)
    ? (c.extensionSettings as Record<string, string>)
    : {};
  const extensionSets = Array.isArray(c.extensionSets)
    ? (c.extensionSets as { url?: unknown }[])
        .map((s) => s?.url)
        .filter((u): u is string => typeof u === "string")
    : [];
  const sharedKeys = isRecord(c.extensionSensitiveProxies)
    ? Object.keys(c.extensionSensitiveProxies)
    : [];
  return {
    ...summarizeCustomization(located),
    website: c.websiteUrl ?? null,
    about: c.about ?? {},
    icons: pick(c.icons ?? {}, CUSTOMIZATION_ICON_IDS),
    themes: c.variants.map((v) => describeVariant(c, v)),
    defaultThemes: {
      light: c.defaultLightVariantId ?? null,
      dark: c.defaultDarkVariantId ?? null,
      fallback: c.defaultVariantId,
    },
    extensions: {
      defaultAvailability:
        typeof c.defaultExtensionAvailability === "string"
          ? c.defaultExtensionAvailability
          : "available",
      settings: extensionSettings,
      extensionSetUrls: extensionSets,
      extensionsWithSharedKeys: sharedKeys,
    },
    hasContentLibrary: !!c.contentRecordName,
    createdAt: new Date(c.createdAt).toISOString(),
  };
}

/** What the theme tools accept, with each base theme's values. */
export function describeThemeOptions() {
  return {
    baseThemes: Object.values(BASE_THEMES).map((t) => ({
      id: t.id,
      name: t.name,
    })),
    colors: CUSTOMIZATION_COLOR_GROUPS.map((g) => ({
      group: g.title,
      fields: g.fields.map((f) => ({
        key: f.key,
        label: f.label,
        light: resolveThemeColor(LIGHT_THEME.variables, f.key),
        dark: resolveThemeColor(DARK_THEME.variables, f.key),
      })),
    })),
    fonts: CUSTOMIZATION_FONT_FIELDS.map((f) => ({
      key: f.key,
      label: f.label,
      default: LIGHT_THEME.variables[f.key],
    })),
    fontPresets: CUSTOMIZATION_FONT_PRESETS,
    highlightColors: DEFAULT_HIGHLIGHT_IDS.map((id) => ({
      id,
      light: LIGHT_THEME.highlightColors[id],
      dark: DARK_THEME.highlightColors[id],
    })),
    highlightFields: {
      color: "Background of a highlighted verse",
      fontColor: "Text of a highlighted verse",
      wordsOfJesusFontColor: "Words of Jesus in a highlighted verse",
    },
    icons: CUSTOMIZATION_ICON_IDS,
    notes: [
      "A theme only stores what it overrides; everything else comes from its base theme (light or dark).",
      "Setting primaryColor also sets primaryFontColor to a text color readable on it, and secondaryColor and tertiaryColor to shades of it that text reads on (lighter on a light base, darker on a dark one), unless they were set to something else or are set in the same call.",
      `Text should have a contrast of at least ${MIN_READABLE_CONTRAST_RATIO}:1 with what it sits on. getCustomBranding and the theme tools list each theme's contrastWarnings, with the nearest shade of one of its colors that reaches it.`,
      "liveColor and liveFontColor (the ring and badge on the logo while a session is live) follow primaryColor and primaryFontColor until they're set.",
      "Readers using the Light app theme get the Light default theme, and readers using Dark get the Dark default.",
      "Fonts that aren’t presets are loaded from Google Fonts by name.",
    ],
  };
}
