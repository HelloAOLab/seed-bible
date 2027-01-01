import { v4 as uuid } from "uuid";
import {
  batch,
  computed,
  effect,
  signal,
  type ReadonlySignal,
  type Signal,
} from "@preact/signals";
import type { CasualOSManager, StudioMember, StudioRole } from "./OsManager";
import type { LoginManager } from "./LoginManager";
import { isMinimalEmbedUrl } from "./EmbedMode";
import {
  findCustomizationByLocator,
  type LoadedCustomizationLookup,
} from "./customizationLookup";
import type { NavigationManager } from "./NavigationManager";
import type { CustomizationVariantSelectionsManager } from "./CustomizationVariantSelectionsManager";
import type { CustomizationExtensionPreferencesManager } from "./CustomizationExtensionPreferencesManager";
import type { ExtensionSettingValue } from "./ExtensionManager";
import type { SensitiveProxyPointer } from "./ExtensionSensitiveSettings";
import {
  applyHighlightOverrides,
  DARK_THEME,
  LIGHT_THEME,
  SYSTEM_THEME_ID,
  type BibleTheme,
  type HighlightOverrides,
  type ThemeColorKey,
  type ThemeFontFamilyKey,
  type ThemeHighlightColor,
  type ThemeManager,
  type ThemeOverrides,
} from "./ThemeManager";
import { toShareableUrl } from "../app/publicLinks";
import {
  BRANDING_ICONS_API_PATH,
  BrandingIconsError,
  currentAppIcons,
  makeAppIcons,
  type AppIcons,
} from "../app/brandingIcons";
import type { AppConfig } from "../app/appConfig";
import {
  CUSTOMIZATION_MARKER,
  followPrimaryColor,
  type ExtensionAvailability,
  type DefaultExtensionAvailability,
  NEW_CUSTOMIZATION_EXTENSION_SETTINGS,
  fillSchemeDefaults,
  CUSTOMIZATION_ICON_IDS,
  type CustomizationIconId,
  type CustomizationIcons,
  SVG_MIME_TYPE,
  getCustomIconFileProblem,
  isCustomizationIconId,
  type CustomizationThemeVariant,
  type CustomizationExtensionSet,
  type SeedBibleCustomization,
  DEFAULT_ROLE_FIELD_MAP,
  getThemeDefaultRole,
  getVariantDefaultRole,
  parseCustomization,
  withoutEmptyAboutParts,
  type BrandAbout,
  buildCustomizationLocator,
  getCustomizationLogoUrl,
} from "./customizationModel";
import type { TodayLayout } from "./todayLayout";

export * from "./customizationModel";

/**
 * The Light or Dark default for `schemeThemeId`. `undefined` for any other
 * theme: the fallback `defaultVariantId` is a separate, later step in
 * `activeVariant`, not a scheme default.
 */
function getSchemeDefaultVariantId(
  customization: SeedBibleCustomization,
  schemeThemeId: string
): string | undefined {
  const role = getThemeDefaultRole(schemeThemeId);
  return role === "fallback"
    ? undefined
    : customization[DEFAULT_ROLE_FIELD_MAP[role]];
}

function resolveDefaultVariant(
  customization: SeedBibleCustomization,
  schemeThemeId: string
): CustomizationThemeVariant | undefined {
  const byId = (id: string | undefined) =>
    id ? customization.variants.find((v) => v.id === id) : undefined;
  return (
    byId(getSchemeDefaultVariantId(customization, schemeThemeId)) ??
    byId(customization.defaultVariantId) ??
    customization.variants[0]
  );
}

function withExtensionSensitiveProxy(
  customization: SeedBibleCustomization,
  extensionId: string,
  proxyId: string,
  pointer: SensitiveProxyPointer | null,
  updatedAt: number
): SeedBibleCustomization {
  const byProxy = { ...customization.extensionSensitiveProxies[extensionId] };
  if (pointer) {
    byProxy[proxyId] = pointer;
  } else {
    delete byProxy[proxyId];
  }
  const next = { ...customization.extensionSensitiveProxies };
  if (Object.keys(byProxy).length === 0) {
    delete next[extensionId];
  } else {
    next[extensionId] = byProxy;
  }
  return {
    ...customization,
    extensionSensitiveProxies: next,
    updatedAt,
  };
}

/** The availability a customization gives extensions it has no explicit entry for. "available" when none is given. */
export function getDefaultExtensionAvailability(
  customization: SeedBibleCustomization | null
): DefaultExtensionAvailability {
  return customization?.defaultExtensionAvailability ?? "available";
}

/** Resolves an extension's effective availability for a customization, falling back to its default when the id has no explicit entry. */
export function getExtensionAvailability(
  customization: SeedBibleCustomization | null,
  extensionId: string
): ExtensionAvailability {
  return (
    customization?.extensionSettings[extensionId] ??
    getDefaultExtensionAvailability(customization)
  );
}

/** Resolves a customization's default for one extension setting, or undefined if it doesn't set one. */
export function getExtensionSettingDefault(
  customization: SeedBibleCustomization | null,
  extensionId: string,
  key: string
): ExtensionSettingValue | undefined {
  return customization?.extensionSettingDefaults[extensionId]?.[key];
}

/** PostHog event/person property holding the `recordName.id` locator of the customization the viewer arrived through. */
export const POSTHOG_CUSTOMIZATION_PROPERTY = "customization_id";

/**
 * Marks the note left at a customization's old address once it has moved
 * into a studio. Not `CUSTOMIZATION_MARKER`, so listing a person's own
 * customizations doesn't find it; still `publicRead`, so share links made
 * before the move can follow it.
 */
export const MOVED_CUSTOMIZATION_MARKER =
  "publicRead:seedBibleCustomizationMoved";

/** Where a customization was found, so its edits are saved back there. */
function customizationRecordName(
  customization: Pick<SeedBibleCustomization, "studioId">,
  ownerId: string
): string {
  return customization.studioId ?? ownerId;
}

/** The time ranges, in days, a customization's analytics can cover. */
export const CUSTOMIZATION_ANALYTICS_RANGES = [7, 30, 90] as const;
export type CustomizationAnalyticsRange =
  (typeof CUSTOMIZATION_ANALYTICS_RANGES)[number];

/** One calendar day of a customization's analytics, in the viewer's time zone. */
export interface CustomizationAnalyticsDay {
  /** `YYYY-MM-DD`. */
  date: string;
  pageViews: number;
  uniqueUsers: number;
  sessions: number;
  /** `null` on a day nobody visited. */
  averageSessionSeconds: number | null;
}

/** What visitors read over the period. Each is `null` when there's nothing to go on yet. */
export interface CustomizationReading {
  /** The book visitors spent the most time in, all of them together. */
  topBook: { bookId: string; seconds: number } | null;
  /** The translation the most people read in. */
  favoriteTranslation: { translationId: string; readers: number } | null;
}

/** One thing from the branding's content library that visitors opened. */
export interface CustomizationContentItem {
  itemId: string;
  /** As it was when last opened. */
  title: string;
  /** `video`, `link`, `playlist` or `readingPlan`. */
  kind: string;
  /** How many people opened it, and how many times in all. */
  openedBy: number;
  opens: number;
  /** How many people played its video, and for how long together. */
  watchedBy: number;
  watchedSeconds: number;
}

/** Visitor numbers for one customization, from people who arrived through its link. */
export interface CustomizationAnalytics {
  days: CustomizationAnalyticsRange;
  pageViews: number;
  /** Different people across the whole period; not the sum of the daily counts. */
  uniqueUsers: number;
  sessions: number;
  /** Average visit length, first to last event, in whole seconds. */
  averageSessionSeconds: number;
  /**
   * Every day of the period, oldest first. Empty from a server that predates
   * daily numbers, which then only has the totals to give.
   */
  daily: CustomizationAnalyticsDay[];
  /** `null` or missing when the server couldn't work it out, or predates it. */
  reading?: CustomizationReading | null;
  /** The most opened library items, most people first. `null` or missing as for `reading`. */
  topContent?: CustomizationContentItem[] | null;
}

/** Why a customization's analytics couldn't be loaded, as the server reports it. */
export type CustomizationAnalyticsErrorCode =
  | "not_configured"
  | "invalid_request"
  | "not_logged_in"
  | "not_authorized"
  | "upstream_error"
  | "network_error";

export class CustomizationAnalyticsError extends Error {
  constructor(public readonly code: CustomizationAnalyticsErrorCode) {
    super(`Couldn't load the customization's analytics: ${code}`);
  }
}

export interface CustomizationSaveConflict {
  customizationId: string;
  /** The copy someone else saved. */
  theirs: SeedBibleCustomization;
}

/** A failed share, membership change or member listing, with CasualOS's error code. */
export class CustomizationSharingError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
    this.name = "CustomizationSharingError";
  }
}

/**
 * Raised when saving a shared customization that someone else saved since
 * it was opened. Saving anyway would silently undo their changes.
 */
export class CustomizationSaveConflictError extends Error {
  constructor() {
    super("Someone else saved this customization since it was opened.");
    this.name = "CustomizationSaveConflictError";
  }
}

/** The customization with each of its uploaded files' URLs passed through `map`. */
function withFileUrls(
  customization: SeedBibleCustomization,
  map: (url: string) => string
): SeedBibleCustomization {
  return {
    ...customization,
    logoUrl: customization.logoUrl
      ? map(customization.logoUrl)
      : customization.logoUrl,
    ...(customization.appIcons
      ? {
          appIcons: {
            logoUrl: map(customization.appIcons.logoUrl),
            files: Object.fromEntries(
              Object.entries(customization.appIcons.files).map(
                ([file, url]) => [file, map(url)]
              )
            ),
          },
        }
      : {}),
    variants: customization.variants.map((variant) =>
      variant.logoUrl ? { ...variant, logoUrl: map(variant.logoUrl) } : variant
    ),
    ...(customization.icons
      ? {
          icons: Object.fromEntries(
            Object.entries(customization.icons).map(([iconId, url]) => [
              iconId,
              map(url),
            ])
          ),
        }
      : {}),
  };
}

/**
 * A brand-new variant starts with no overrides at all — every field is
 * inherited from `baseThemeId` until the user explicitly edits it. This is
 * what makes "has the user overridden this field" a simple presence check
 * (see `buildBibleThemeFromCustomizationTheme`) rather than something that
 * has to be tracked separately from the values themselves.
 */
function buildVariant(
  name: string,
  baseThemeId: string
): CustomizationThemeVariant {
  const now = Date.now();
  return {
    id: `variant_${uuid()}`,
    name,
    baseTheme: baseThemeId,
    themes: {},
    highlightColors: {},
    createdAt: now,
    updatedAt: now,
  };
}

const HEADING_FONT_KEYS: readonly ThemeFontFamilyKey[] = [
  "bookTitleFontFamily",
  "chapterHeadingFontFamily",
  "hebrewSubtitleFontFamily",
];

/**
 * Whether a font field left on "Default" takes the theme's verse font rather
 * than the base theme's own font for that field.
 */
export function defaultFontFollowsVerse(
  key: ThemeFontFamilyKey,
  themes: CustomizationThemeVariant["themes"]
): boolean {
  return !!themes.verseFontFamily && HEADING_FONT_KEYS.includes(key);
}

/**
 * The verse font a theme sets, for each of its headings to start from. Empty
 * when it sets none, so the base theme keeps its own pairing of fonts.
 */
function headingFontsFromVerseFont(
  themes: CustomizationThemeVariant["themes"]
): Partial<Record<ThemeFontFamilyKey, string>> {
  const verseFont = themes.verseFontFamily;
  return verseFont
    ? Object.fromEntries(HEADING_FONT_KEYS.map((key) => [key, verseFont]))
    : {};
}

/**
 * Resolves a customization theme's full, ready-to-render `BibleTheme` by
 * layering its own explicit overrides (`variant.themes`/`highlightColors`)
 * on top of `basePreset`. A field absent from the variant falls through to
 * `basePreset`'s own value unchanged, except that heading fonts follow the
 * variant's verse font when it sets one — this is the one place that
 * inherit-vs-override distinction gets resolved into a concrete value, so
 * `variant.themes`/`highlightColors` should never be read as if either were
 * a complete theme on their own.
 */
export function buildBibleThemeFromCustomizationTheme(
  variant: CustomizationThemeVariant,
  basePreset: BibleTheme
): BibleTheme {
  const withVariables =
    Object.keys(variant.themes).length === 0
      ? basePreset
      : {
          ...basePreset,
          variables: {
            ...basePreset.variables,
            ...headingFontsFromVerseFont(variant.themes),
            ...variant.themes,
          },
        };
  return applyHighlightOverrides(withVariables, variant.highlightColors);
}
export interface CustomizationsManager {
  customizations: Signal<SeedBibleCustomization[]>;
  isLoading: Signal<boolean>;
  /** The signed-in user's role in each of their studios, keyed by studio ID. */
  studioRoles: ReadonlySignal<Record<string, StudioRole>>;
  /** The signed-in user's role in a customization's studio, or null when it isn't shared (or they aren't in it). */
  getStudioRole: (customization: SeedBibleCustomization) => StudioRole | null;
  /**
   * Set when saving the open draft of a shared customization found that
   * someone else saved it since the draft was opened. Saves stop until
   * `resolveSaveConflict` picks a side.
   */
  saveConflict: ReadonlySignal<CustomizationSaveConflict | null>;
  /**
   * Set (with a new `id` each time) when edits still waiting to auto-save as
   * the editor closed couldn't be saved, because someone else saved first.
   * With the editor closed there's no conflict banner, so the app says so.
   */
  editsDroppedAfterClose: ReadonlySignal<{ id: number; name: string } | null>;
  /** Saves the draft over the other copy, or drops the draft's changes for it. */
  resolveSaveConflict: (choice: "keep-mine" | "use-theirs") => Promise<void>;
  /**
   * Goes up each time the open draft is swapped for someone else's copy of
   * the same customization ("use theirs"). Fields that keep what's typed
   * locally key on it, so they show the new copy instead of the old text.
   */
  draftReplacedCount: ReadonlySignal<number>;
  /**
   * Moves one of the user's own customizations into a new studio, with them
   * as its admin, so other people can be added to edit it. Its logo and
   * icons are copied over; sensitive settings and the content library stay
   * in the user's account until they're saved again. The old address keeps
   * a note pointing at the new one, so existing links still work.
   */
  shareWithOthers: (id: string) => Promise<SeedBibleCustomization>;
  /** Everyone in a shared customization's studio. */
  listMembers: (
    customization: SeedBibleCustomization
  ) => Promise<StudioMember[]>;
  /** Adds someone to a shared customization by their user ID. Admins only. */
  addMember: (
    customization: SeedBibleCustomization,
    userId: string,
    role: StudioRole
  ) => Promise<void>;
  /** Removes someone from a shared customization. Admins only, and not themselves. */
  removeMember: (
    customization: SeedBibleCustomization,
    userId: string
  ) => Promise<void>;
  /**
   * The customization currently applied to the live theme, if any. There
   * are exactly two ways for one to become active: the in-progress edit
   * draft, if one is open (so unsaved edits preview live), or a
   * `?customization=...` share link. The draft takes priority, so opening
   * an editor always previews that customization even if a different one
   * was loaded via the URL.
   */
  activeCustomization: ReadonlySignal<SeedBibleCustomization | null>;
  /**
   * `recordName.id` for `activeCustomization`, or null when nothing is
   * active (or a draft is open before the owner is signed in, so there is
   * no record name to build a share link from).
   */
  activeCustomizationLocator: ReadonlySignal<string | null>;
  /**
   * The variant of the active customization currently in effect: the
   * viewer's own pick, else the default for the scheme in effect (the
   * device's when `isFollowingSystemScheme` or the app theme is System,
   * else the app theme's), else `defaultVariantId`, else the first variant.
   * In a minimal embed the link's theme wins over the viewer's pick: its
   * scheme's default, else `defaultVariantId` if based on that theme, else
   * the first variant based on it, else `defaultVariantId`, else the first.
   */
  activeVariant: ReadonlySignal<CustomizationThemeVariant | null>;
  /** Whether the active customization has both a Light-based and a Dark-based variant, and so can follow the device the way the app-wide System theme does. False when nothing is active. */
  canFollowSystemScheme: ReadonlySignal<boolean>;
  /**
   * Whether `activeVariant` is tracking the device right now — the viewer
   * picked the System card (stored as the `SYSTEM_THEME_ID` sentinel in
   * their variant selections), or never picked a variant here and their
   * app-wide theme is System.
   */
  isFollowingSystemScheme: ReadonlySignal<boolean>;
  /**
   * The active variant's colors, session-only: layered on top of the
   * rendered theme by `SeedBibleStateManager`, never written to
   * `SettingsManager` — a refresh always reverts to the user's real theme.
   */
  activeThemeOverrides: ReadonlySignal<ThemeOverrides>;
  /**
   * The active variant's per-highlight-id color overrides, session-only —
   * same lifetime and rendering path as `activeThemeOverrides`, just for
   * highlight colors instead of flat theme variables.
   */
  activeHighlightOverrides: ReadonlySignal<HighlightOverrides>;
  /**
   * The active variant's full, resolved `BibleTheme` — its own overrides
   * combined with its `baseTheme` preset via
   * `buildBibleThemeFromCustomizationTheme`. `null` when nothing is active.
   * This is what `SeedBibleStateManager` actually renders: the active
   * variant's colors are always shown against its own designated base
   * preset (e.g. a "Dark" theme always looks dark), never against whatever
   * the viewer's own personal light/dark theme happens to be.
   */
  activeResolvedTheme: ReadonlySignal<BibleTheme | null>;
  /**
   * The active customization's logo for the theme on screen: `activeVariant`'s
   * own logo, else the customization's default one. Null when nothing is
   * active or neither is set.
   */
  activeLogoUrl: ReadonlySignal<string | null>;
  /**
   * The active customization's logo for each device color scheme, whatever
   * the viewer has picked: the logo of its default Light theme and of its
   * default Dark theme (falling back the way `activeVariant` does for a
   * viewer who hasn't picked one). Used for the favicon, which the browser
   * chooses by the device's scheme. Null when nothing is active.
   */
  activeSchemeLogoUrls: ReadonlySignal<{
    light: string | null;
    dark: string | null;
  } | null>;
  /**
   * What the sidebar's logo sits on in each of those themes, bottom layer
   * first: the theme's page background, then its sidebar's color over it.
   * The favicon puts the logo on the same. Null when nothing is active.
   */
  activeSchemeLogoBackdrops: ReadonlySignal<{
    light: string[];
    dark: string[];
  } | null>;
  /** Resolves a variant's `baseTheme` id to the actual preset, falling back to the viewer's current preset if the id is unrecognized (e.g. a preset was removed). */
  resolveVariantBaseTheme: (variant: CustomizationThemeVariant) => BibleTheme;
  /**
   * The variant that stands for `customization` in a list: its default for
   * the app theme's scheme, else `defaultVariantId`. Ignores the viewer's
   * own variant pick, which only applies to the active customization.
   */
  getPreviewVariant: (
    customization: SeedBibleCustomization
  ) => CustomizationThemeVariant | undefined;
  /**
   * `variant`'s resolved theme (base preset + its own overrides), with any
   * pending `previewEditingVariant*` override layered on top. This is what
   * `activeResolvedTheme` uses, and what `CustomizationEditPane` should use
   * to render a variant it's editing, so a `ColorPicker` drag previews live
   * without touching the draft until the picker commits.
   */
  resolveEditingVariantTheme: (
    variant: CustomizationThemeVariant
  ) => BibleTheme;
  /**
   * The extension ids that should be installed while the active
   * customization is in effect: its own `auto-installed` extensions (minus
   * any the viewer removed), unioned with any `available` extras the viewer
   * added for it via `addExtensionToActiveCustomization`. Empty when
   * nothing is active.
   */
  activeExtensionIds: ReadonlySignal<string[]>;
  /** The extension set links the active customization offers extensions from. Empty when nothing is active. */
  activeExtensionSetUrls: ReadonlySignal<string[]>;
  /**
   * A customization loaded via the `?customization={recordName}.{id}` share
   * link, if any. Used by `activeCustomization` whenever there's no
   * in-progress edit draft open.
   */
  linkedCustomization: ReadonlySignal<SeedBibleCustomization | null>;
  /**
   * Resolves once the initial `?customization=...` load (if any) reaches a
   * terminal outcome: loaded, failed, or (during SSR only) exceeded a
   * deadline. Resolves immediately if there was no `?customization=` param.
   * Throw this in a component to suspend SSR rendering until then.
   *
   * Never rejects — a rejected promise thrown during `renderToStringAsync`
   * surfaces as a render exception and takes down the whole SSR document.
   */
  initialCustomizationLoadPromise: Promise<void>;
  /** True once the initial `?customization=` load has settled — see above. */
  initialCustomizationLoadSettled: ReadonlySignal<boolean>;
  /**
   * True while `activeCustomization` may still change into the link's real
   * branding: the `?customization=` record is being fetched, or a copy that
   * another build put in the page (which may lack newer fields) is being
   * checked against the record. False while an editor draft is open, since
   * the draft is what's shown then.
   */
  activeCustomizationPending: ReadonlySignal<boolean>;
  /**
   * Builds a seed of the initial `?customization=...` load for the client to
   * reuse instead of re-fetching — see `InitialCustomizationSeed`. Called by
   * `entry-ssr.tsx` after rendering settles; null when there was no
   * `?customization=` param, or when the load hadn't actually completed (the
   * SSR-only timeout backstop fired first).
   */
  getInitialCustomizationSeed: () => InitialCustomizationSeed | null;
  /**
   * The local, unpersisted draft of the customization currently open in the
   * editor settings pages, or null when none is open. Edits accumulate here
   * and are only written to CasualOS by `saveEditingCustomization`.
   */
  editingCustomization: Signal<SeedBibleCustomization | null>;
  /** The variant id the variant editor settings page should show. */
  editingVariantId: Signal<string | null>;
  /** Resolves to whether the list was read. */
  load: () => Promise<boolean>;
  /** Loads a customization by its `{recordName}.{id}` locator into `linkedCustomization`. */
  loadByLocator: (locator: string) => Promise<void>;
  /**
   * `linkedCustomization` when `locator` names it, by the address its link
   * asked for or the one it was found at, waiting for it if it's still
   * loading. Null when it's a different customization, or none is linked.
   */
  findLoadedCustomization: LoadedCustomizationLookup;
  /** Creates a new customization with one variant based on the viewer's current preset (no overrides of its own yet). */
  create: () => Promise<SeedBibleCustomization>;
  /** Seeds `editingCustomization` from the persisted record with this id. No-ops if not found. */
  startEditing: (id: string) => void;
  /**
   * Clears `editingCustomization` and `editingVariantId` immediately. Any
   * edit still waiting on the auto-save debounce (see
   * `saveEditingCustomization`) is flushed in the background at the same
   * time, so closing the editor right after a change doesn't drop it.
   */
  stopEditing: () => void;
  /**
   * Same as `stopEditing`, except a pending auto-save is cancelled instead
   * of flushed — the draft's unsaved changes are actually thrown away. Used
   * by the "Discard changes" action of the unsaved-changes confirmation
   * shown when closing the editor with `hasUnsavedChanges` true.
   */
  discardEditingCustomization: () => void;
  /**
   * True while `editingCustomization` differs from what's actually
   * persisted (a pending or in-flight auto-save). `false` when there's no
   * open draft.
   */
  hasUnsavedChanges: ReadonlySignal<boolean>;
  /** Persists `editingCustomization` and upserts it into `customizations`. No-op if there's no draft or the user is signed out. Also called automatically, debounced by 5 seconds, whenever one of the draft mutators below changes the draft. */
  saveEditingCustomization: () => Promise<void>;
  /** Rejects, keeping the customization, if it or one of its sensitive proxies can't be erased. */
  remove: (id: string) => Promise<void>;
  /**
   * Uploads the file as the draft's default logo, or given a `variantId` as
   * that theme's own logo, and immediately persists the draft (unlike every
   * other draft field, which auto-saves only after a short debounce). Does
   * nothing if that theme was deleted while the file uploaded.
   */
  uploadLogo: (file: File, variantId?: string) => Promise<void>;
  /**
   * Uploads an SVG as one of the draft's custom icons and immediately
   * persists the draft, like `uploadLogo`. Throws, without uploading, when
   * `getCustomIconFileProblem` rejects the file.
   */
  uploadIcon: (iconId: CustomizationIconId, file: File) => Promise<void>;
  /** Removes one of the draft's custom icons, restoring the app's own, and immediately persists the draft. No-op with no open draft. */
  removeEditingIcon: (iconId: CustomizationIconId) => Promise<void>;
  /** The active customization's custom icons, limited to ids this build knows. Empty when nothing is active. */
  activeIcons: ReadonlySignal<CustomizationIcons>;
  /**
   * A shareable link to this customization: its own verified domain when it
   * has one, otherwise a Seed Bible link that loads it via `loadByLocator`.
   */
  getShareLink: (customization: SeedBibleCustomization) => string;
  /**
   * On a Custom Branding's own domain, where a page whose address carries a
   * `?customization=` link should go instead, or null when it should stay:
   * the same page without the link for the domain's own branding, another
   * branding's verified domain, or otherwise the same page on Seed Bible's
   * own site. The host server redirects these itself; this covers pages the
   * service worker answered without asking it.
   */
  customDomainLinkTarget: (url: URL) => Promise<string | null>;
  /**
   * Visitor numbers for one of the signed-in user's customizations, counting
   * people who opened its share link. Throws a `CustomizationAnalyticsError`.
   */
  getAnalytics: (
    customization: SeedBibleCustomization,
    days: CustomizationAnalyticsRange
  ) => Promise<CustomizationAnalytics>;
  // Synchronous, draft-only mutators. Each no-ops if `editingCustomization` is
  // null, and otherwise queues a debounced auto-save of the draft.
  updateEditingName: (name: string) => void;
  /** Sets (or clears, given `null`) the draft's default translation. No-op with no open draft. */
  updateEditingDefaultTranslationId: (translationId: string | null) => void;
  /** Sets the draft's website link; null removes it. Takes a URL from `parseWebsiteUrl`. */
  updateEditingWebsiteUrl: (url: string | null) => void;
  /**
   * Changes parts of the draft's About card. A part set to an empty string,
   * an empty list or undefined is removed. Links' URLs must come from
   * `parseWebsiteUrl` and an email from `parseEmailAddress`.
   */
  updateEditingAbout: (changes: Partial<BrandAbout>) => void;
  /** Replaces the draft's Today screen layout; build it with the helpers in `todayLayout.ts`. */
  updateEditingTodayLayout: (layout: TodayLayout) => void;
  /**
   * Points the open draft at a content library record (or at none), and
   * saves it right away: the library already exists by then, so the pointer
   * can't wait for the auto-save debounce.
   */
  setEditingContentRecordName: (recordName: string | null) => Promise<void>;
  /**
   * Sets (or, given null, clears) the draft's verified custom domain and
   * immediately persists it. Share links use the domain once it's set.
   * No-op with no open draft, or when the draft already has this domain.
   */
  updateEditingCustomDomain: (domain: string | null) => Promise<void>;
  /** Clears the draft's default logo, or given a `variantId` that theme's own logo (so it goes back to the default one), and immediately persists it (unlike every other draft field, which auto-saves only after a short debounce). No-op with no open draft. */
  removeEditingLogo: (variantId?: string) => Promise<void>;
  /** Adds a new variant to the draft, based on the viewer's current preset (no overrides of its own yet). */
  addEditingVariant: () => CustomizationThemeVariant | null;
  renameEditingVariant: (variantId: string, name: string) => void;
  /**
   * Changes which built-in preset (`presetId`, one of `theme.themes.value`'s
   * own ids) one variant falls back to for anything it hasn't explicitly
   * overridden — e.g. "base this dark theme on Seed Bible's own Dark
   * preset." The variant's own overrides (`themes`/`highlightColors`) are
   * left completely untouched; only fields the user hasn't customized will
   * visually change. No-ops if there's no open draft or the preset id is
   * unrecognized.
   */
  applyPresetToEditingVariant: (variantId: string, presetId: string) => void;
  setEditingVariantColor: (
    variantId: string,
    key: ThemeColorKey,
    value: string
  ) => void;
  setEditingVariantFont: (
    variantId: string,
    key: ThemeFontFamilyKey,
    value: string
  ) => void;
  /** Patches one highlight id's color overrides on the draft's variant. Fields omitted from `patch` are left as they were. */
  setEditingVariantHighlightColor: (
    variantId: string,
    highlightId: string,
    patch: Partial<ThemeHighlightColor>
  ) => void;
  /** Removes one color/font field's override, reverting it to inherit from the variant's `baseTheme`. No-op with no open draft. */
  resetEditingVariantField: (
    variantId: string,
    key: ThemeColorKey | ThemeFontFamilyKey
  ) => void;
  /** Removes all of one highlight id's overrides, reverting it to inherit from the variant's `baseTheme`. No-op with no open draft. */
  resetEditingVariantHighlightColor: (
    variantId: string,
    highlightId: string
  ) => void;
  /**
   * Live, non-committing preview of one color field on a draft variant —
   * reflected in `resolveEditingVariantTheme` immediately, but never
   * written into `editingCustomization` or auto-saved. Meant to be called
   * on a `ColorPicker`'s `onPreview` while the user drags;
   * `setEditingVariantColor` clears any pending preview for the same
   * variant/key once the color is actually committed.
   */
  previewEditingVariantColor: (
    variantId: string,
    key: ThemeColorKey,
    value: string
  ) => void;
  /** Discards a pending `previewEditingVariantColor`, e.g. on the picker's `onCancel`. */
  clearPreviewEditingVariantColor: (
    variantId: string,
    key: ThemeColorKey
  ) => void;
  /** Same as `previewEditingVariantColor`, for one field of a highlight color. */
  previewEditingVariantHighlightColor: (
    variantId: string,
    highlightId: string,
    patch: Partial<ThemeHighlightColor>
  ) => void;
  /** Discards a pending `previewEditingVariantHighlightColor` field, e.g. on `onCancel`. */
  clearPreviewEditingVariantHighlightField: (
    variantId: string,
    highlightId: string,
    field: keyof ThemeHighlightColor
  ) => void;
  /** Makes the variant the draft's default for its kind (see `getVariantDefaultRole`). No-op for an unknown id. */
  setEditingDefaultVariant: (variantId: string) => void;
  /** Removes a variant from the draft. No-op if it's the only remaining variant. */
  removeEditingVariant: (variantId: string) => void;
  /** Persists the viewer's variant choice for the currently active customization. Pass `SYSTEM_THEME_ID` to follow the device's color scheme instead of pinning one variant. No-op if none is active. */
  selectActiveVariant: (variantId: string) => Promise<void>;
  /** Sets an extension's availability on the draft, or with null, removes its entry so it follows the draft's default. No-op with no open draft. */
  setEditingExtensionAvailability: (
    extensionId: string,
    availability: ExtensionAvailability | null
  ) => void;
  /** Sets the availability the draft gives every extension with no explicit entry. No-op with no open draft. */
  setEditingDefaultExtensionAvailability: (
    availability: DefaultExtensionAvailability
  ) => void;
  /**
   * Adds an extension set link to the draft, or adds more of its
   * extensions to one it has, recording `extensionIds` (extensions found
   * there) under it and making each available unless the draft already sets
   * it. No-op with no open draft.
   */
  addEditingExtensionSetUrl: (url: string, extensionIds: string[]) => void;
  /**
   * Removes an extension set link from the draft, along with the
   * availability and setting defaults of the extensions recorded under it,
   * except any another of its links also supplies. No-op with no open draft.
   */
  removeEditingExtensionSetUrl: (url: string) => void;
  /** The active customization's effective availability for an extension id. "available" when nothing is active; its default when the id has no explicit entry. */
  getActiveExtensionAvailability: (
    extensionId: string
  ) => ExtensionAvailability;
  /** Sets an extension setting's default value on the draft. No-op with no open draft. */
  setEditingExtensionSettingDefault: (
    extensionId: string,
    key: string,
    value: ExtensionSettingValue
  ) => void;
  /** Removes an extension setting's default value from the draft. No-op with no open draft. */
  clearEditingExtensionSettingDefault: (
    extensionId: string,
    key: string
  ) => void;
  /** The active customization's default for an extension setting, or undefined if nothing is active or it sets no default there. */
  /**
   * Records where one of the customization's own sensitive proxies is (or,
   * with null, forgets it) and saves the customization right away, since the
   * proxy record already exists. Updates the edit draft too when it's the
   * same customization. Resolves to whether it was saved.
   */
  setExtensionSensitiveProxy: (
    customizationId: string,
    extensionId: string,
    proxyId: string,
    pointer: SensitiveProxyPointer | null
  ) => Promise<boolean>;
  getActiveExtensionSettingDefault: (
    extensionId: string,
    key: string
  ) => ExtensionSettingValue | undefined;
  /** Installs an extension for the viewer on the active customization: an "available" one as an extra, an "auto-installed" one the viewer removed by putting it back. No-op if none is active or the extension is hidden there. */
  addExtensionToActiveCustomization: (extensionId: string) => Promise<void>;
  /** Uninstalls an extension for the viewer on the active customization: drops an extra, or records that they removed an "auto-installed" one. No-op if none is active. */
  removeExtensionFromActiveCustomization: (
    extensionId: string
  ) => Promise<void>;
}

/**
 * A prior SSR render's completed `?customization=...` load, handed to the
 * client so it can skip re-fetching over `os.getData()` — see
 * `CustomizationsManager.getInitialCustomizationSeed` (which produces this)
 * and `app/customizationSeed.ts` (which reads it back out of the injected
 * HTML on the client).
 */
export interface InitialCustomizationSeed {
  /**
   * The `?customization=...` locator this seed was resolved for. Checked
   * against the page's own `?customization=` param before use — a seed for a
   * different locator (a mismatched or stale cached HTML page, say) must
   * never be applied as if it were this page's own load.
   */
  locator: string;
  /**
   * The customization SSR resolved for `locator`, or null if that load
   * completed and found nothing (an invalid or deleted link). Only ever
   * built from a load that actually completed — see the caller in
   * `entry-ssr.tsx` — never from one the SSR-only timeout backstop cut
   * short, which would incorrectly tell the client "this doesn't exist" for
   * a link that might still resolve.
   *
   * Typed here as already-narrowed, but it crossed a server/client boundary
   * (embedded as JSON in the page) to get here — nothing enforces that shape
   * on the way in. The consumer (`createCustomizationsManager`'s
   * `parseSeedCustomization`) re-validates it through the same
   * `customizationSchema` a fresh fetch goes through before trusting it, so
   * treat this field as untrusted input, not as a guarantee.
   */
  customization: SeedBibleCustomization | null;
}

/** A saved custom domain as a bare host name, or null when it isn't one. */
function normalizeCustomDomain(value: string | undefined): string | null {
  const host = value?.trim().toLowerCase().replace(/\.$/, "");
  return host && /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(host) ? host : null;
}

/** How long a branding link's download is waited on before Today stops waiting. */
const LINKED_CUSTOMIZATION_WAIT_MS = 5000;

export function createCustomizationsManager(
  os: CasualOSManager,
  login: LoginManager,
  theme: ThemeManager,
  navigation: NavigationManager,
  variantSelections: CustomizationVariantSelectionsManager,
  extensionPreferences: CustomizationExtensionPreferencesManager,
  initialCustomizationSeed?: InitialCustomizationSeed,
  /** Apply the seed for the first paint, then download the record again anyway. */
  revalidateInitialCustomizationSeed = false,
  /**
   * Set on a Custom Branding's own domain. Its branding takes the place of
   * the `?customization=` link, so the branding can't be swapped from the URL.
   */
  customDomain: AppConfig["customDomain"] | null = null,
  /**
   * The branding a showcase page names, in place of the `?customization=`
   * link: a showcase's address names only the showcase, and its record names
   * the branding, so this may only be known once the record is read.
   */
  showcaseLocator: string | null | Promise<string | null> = null
): CustomizationsManager {
  const customizations = signal<SeedBibleCustomization[]>([]);
  const isLoading = signal(false);
  const studioRoles = signal<Record<string, StudioRole>>({});
  const saveConflict = signal<CustomizationSaveConflict | null>(null);
  const draftReplacedCount = signal(0);
  const editsDroppedAfterClose = signal<{ id: number; name: string } | null>(
    null
  );
  let editsDroppedAfterCloseCount = 0;
  const editingCustomization = signal<SeedBibleCustomization | null>(null);
  /**
   * The `updatedAt` of the saved copy the open draft is built on. A shared
   * customization whose saved copy has moved on from it was saved by
   * someone else in the meantime.
   */
  let draftBaseUpdatedAt: number | null = null;
  const editingVariantId = signal<string | null>(null);
  /**
   * In-memory-only color overrides from an open `ColorPicker`'s live drag on
   * a variant being edited, keyed by variant id. Never written into
   * `editingCustomization` or auto-saved — `resolveEditingVariantTheme`
   * layers these on top of the draft so a drag previews live (everywhere
   * the variant renders, including the whole app while it's also the
   * active one), and a cancel simply clears the entry.
   */
  const previewVariantOverrides = signal<Record<string, ThemeOverrides>>({});
  /** Same as `previewVariantOverrides`, for highlight colors. */
  const previewVariantHighlightOverrides = signal<
    Record<string, HighlightOverrides>
  >({});
  const linkedCustomization = signal<SeedBibleCustomization | null>(null);
  const linkedCustomizationLocator = signal<string | null>(null);

  const initialCustomizationLoadSettled = signal<boolean>(false);
  const linkedCustomizationLoading = signal<boolean>(false);
  const loadLinkedCustomization = (locator: string): Promise<void> => {
    linkedCustomizationLoading.value = true;
    // A stalled download mustn't hold Today empty for good: past this it
    // shows the default sections, and the branding still applies if it
    // arrives. Not during SSR, which has its own limit and must match the
    // client's first render if it gives up.
    const giveUp = import.meta.env.SSR
      ? null
      : setTimeout(() => {
          linkedCustomizationLoading.value = false;
        }, LINKED_CUSTOMIZATION_WAIT_MS);
    return loadByLocator(locator).finally(() => {
      if (giveUp !== null) {
        clearTimeout(giveUp);
      }
      linkedCustomizationLoading.value = false;
    });
  };
  let resolveInitialCustomizationLoadPromise: () => void = () => {};
  const initialCustomizationLoadPromise = new Promise<void>((resolve) => {
    resolveInitialCustomizationLoadPromise = resolve;
  });

  /**
   * The `?customization=` locator the linked customization was loaded for.
   * Differs from `linkedCustomizationLocator` when the link's address held a
   * note saying the customization moved into a studio.
   */
  let linkedCustomizationRequestedLocator: string | null = null;

  /** The `linkedCustomization` load still running, so others can wait on it. */
  let linkedLoadInFlight: {
    locator: string;
    promise: Promise<SeedBibleCustomization | null>;
  } | null = null;

  const loadByLocator = async (locator: string): Promise<void> => {
    const promise = findByLocator(locator, true).then((found) => {
      if (found) {
        linkedCustomization.value = found.customization;
        linkedCustomizationLocator.value = found.locator;
        linkedCustomizationRequestedLocator = locator;
      }
      return found?.customization ?? null;
    });
    linkedLoadInFlight = { locator, promise };
    try {
      await promise;
    } finally {
      if (linkedLoadInFlight?.promise === promise) {
        linkedLoadInFlight = null;
      }
    }
  };

  const findLoadedCustomization: LoadedCustomizationLookup = (locator) => {
    if (linkedLoadInFlight?.locator === locator) {
      return linkedLoadInFlight.promise;
    }
    const linked = linkedCustomization.peek();
    if (
      linked &&
      (locator === linkedCustomizationLocator.peek() ||
        locator === linkedCustomizationRequestedLocator)
    ) {
      return Promise.resolve(linked);
    }
    return null;
  };

  const findByLocator = (locator: string, followMoves: boolean) =>
    findCustomizationByLocator(os, locator, followMoves);

  /** The branding the page opened with; set once it's known. */
  let initialLocator: string | null = null;

  let initialCustomizationLoadTimer: ReturnType<typeof setTimeout> | null =
    null;
  const settleInitialCustomizationLoad = () => {
    if (initialCustomizationLoadTimer !== null) {
      clearTimeout(initialCustomizationLoadTimer);
      initialCustomizationLoadTimer = null;
    }
    initialCustomizationLoadSettled.value = true;
    resolveInitialCustomizationLoadPromise();
  };

  /**
   * True once the initial `?customization=...` load has actually completed
   * (found, not found, or errored) — unlike `initialCustomizationLoadSettled`
   * above, this is never forced true by the SSR-only timeout backstop below.
   * `getInitialCustomizationSeed` relies on that distinction: seeding the
   * client with "not found" for a load the timeout merely gave up waiting on
   * would incorrectly rule out a customization that might still resolve.
   */
  let initialCustomizationLoadCompleted = false;

  /**
   * Validates a same-locator seed the same way `loadByLocator` validates a
   * freshly-fetched record — `initialCustomizationSeed.customization` is
   * typed as an already-narrowed `SeedBibleCustomization`, but it crossed a
   * server/client boundary (embedded as JSON in the page) to get here, so
   * nothing actually enforces that shape at this point except this parse.
   * Skipping it would let the fetch path and the seed path silently drift
   * apart the next time the schema changes (a new required field, a
   * different variant shape): the fetch path would reject a stale/bad
   * record, while the seed path would wave it through as-is.
   */
  function parseSeedCustomization(
    customization: SeedBibleCustomization
  ): SeedBibleCustomization | null {
    return parseCustomization(customization);
  }

  // During SSR the render blocks on `initialCustomizationLoadPromise`, so
  // an `os.getData()` that never answers would hold the request open
  // indefinitely — `loadByLocator` itself always resolves (its try/catch
  // covers every other failure mode), so this timeout is purely a
  // backstop for that one case. Not armed on the client: the promise is
  // only thrown (to suspend) during SSR (see
  // `ExternalResourceDependencies` in `app/main.tsx`), so on the client
  // it's never awaited and a slow load simply applies the customization
  // late, exactly as it did before this feature existed. Armed once: a
  // showcase's branding is waited on from before its record is read, so
  // reading the showcase and then the branding fits in one timeout.
  const SSR_INITIAL_CUSTOMIZATION_TIMEOUT_MS = 5000;
  let ssrInitialLoadTimeoutArmed = false;
  const armSsrInitialLoadTimeout = (waitingFor: string) => {
    if (!import.meta.env.SSR || ssrInitialLoadTimeoutArmed) {
      return;
    }
    ssrInitialLoadTimeoutArmed = true;
    initialCustomizationLoadTimer = setTimeout(() => {
      console.warn(
        "Timed out waiting for initial customization load:",
        waitingFor
      );
      settleInitialCustomizationLoad();
    }, SSR_INITIAL_CUSTOMIZATION_TIMEOUT_MS);
  };

  const startInitialLoad = (locator: string) => {
    initialLocator = locator;
    const seedForLocator =
      initialCustomizationSeed?.locator === locator
        ? initialCustomizationSeed
        : null;

    // `customization: null` means the seed itself already resolved to "not
    // found" — nothing to validate, that outcome applies as-is. A non-null
    // seed still has to pass the same schema check `loadByLocator` applies to
    // a fresh fetch; an invalid one is treated as no seed at all, falling
    // through to a normal fetch below rather than trusting a shape the
    // schema no longer accepts.
    const validatedSeedCustomization =
      seedForLocator && seedForLocator.customization
        ? parseSeedCustomization(seedForLocator.customization)
        : null;
    const seedIsUsable =
      seedForLocator &&
      (seedForLocator.customization === null || validatedSeedCustomization);

    if (seedIsUsable) {
      // A prior SSR render already resolved this exact locator — apply its
      // result directly instead of repeating the `os.getData()` round trip.
      if (validatedSeedCustomization) {
        linkedCustomization.value = validatedSeedCustomization;
        // A link from before a move into a studio resolves to the studio's
        // copy, the same as `loadByLocator` following the moved note.
        linkedCustomizationLocator.value = validatedSeedCustomization.studioId
          ? buildCustomizationLocator(
              validatedSeedCustomization.studioId,
              validatedSeedCustomization.id
            )
          : locator;
        linkedCustomizationRequestedLocator = locator;
      }
      initialCustomizationLoadCompleted = true;
      settleInitialCustomizationLoad();
      if (revalidateInitialCustomizationSeed) {
        void loadLinkedCustomization(locator);
      }
    } else {
      if (seedForLocator) {
        console.warn(
          "Ignoring an initialCustomizationSeed that failed validation; fetching instead:",
          locator
        );
      }
      void loadLinkedCustomization(locator).then(() => {
        initialCustomizationLoadCompleted = true;
        settleInitialCustomizationLoad();
      });

      armSsrInitialLoadTimeout(locator);
    }
  };

  const requestedLocator =
    customDomain?.customization ??
    showcaseLocator ??
    navigation.initialUrl.searchParams.get("customization");
  if (typeof requestedLocator === "string") {
    startInitialLoad(requestedLocator);
  } else if (requestedLocator) {
    armSsrInitialLoadTimeout("the showcase's branding");
    void requestedLocator.then((locator) => {
      if (locator) {
        startInitialLoad(locator);
      } else {
        settleInitialCustomizationLoad();
      }
    });
  } else {
    settleInitialCustomizationLoad();
  }

  /**
   * Builds a seed of the initial `?customization=...` load for
   * `entry-ssr.tsx` to embed in the page, so the client's own
   * `CustomizationsManager` can skip re-fetching what SSR already resolved —
   * see `InitialCustomizationSeed`. Null when there was no `?customization=`
   * param, or when the load hadn't actually completed by the time this was
   * called (the SSR-only timeout backstop fired first).
   */
  const getInitialCustomizationSeed = (): InitialCustomizationSeed | null => {
    if (!initialLocator || !initialCustomizationLoadCompleted) {
      return null;
    }
    return {
      locator: initialLocator,
      // Compared with the locator the load was asked for, not the one it
      // ended at: a link from before a move into a studio ends at the
      // studio's address, and is still this page's customization.
      customization:
        linkedCustomizationRequestedLocator === initialLocator
          ? linkedCustomization.value
          : null,
    };
  };

  // The only two ways for a customization to become "active" (applied to
  // the live theme): an in-progress edit draft, or a `?customization=...`
  // share link. The draft wins when both are present — nothing is persisted
  // by opening an editor, so previewing your own edits should never be
  // blocked by whatever happened to be loaded from the URL.
  const activeCustomization = computed<SeedBibleCustomization | null>(
    () => editingCustomization.value ?? linkedCustomization.value
  );
  const activeCustomizationPending = computed(
    () =>
      editingCustomization.value === null && linkedCustomizationLoading.value
  );

  const activeCustomizationLocator = computed<string | null>(() => {
    const draft = editingCustomization.value;
    if (draft) {
      const userId = login.userId.value;
      return userId
        ? buildCustomizationLocator(
            customizationRecordName(draft, userId),
            draft.id
          )
        : null;
    }
    if (linkedCustomization.value) {
      return linkedCustomizationLocator.value;
    }
    return null;
  });

  // A super property rides on every later event (pageviews, chapter reads,
  // …), which is what lets analytics be split per customization; the person
  // property only remembers the latest one a signed-in viewer arrived through.
  // Session-scoped (sessionStorage, one tab) rather than `register`'s
  // persistent storage, which would leak the tag into a later plain visit's
  // events, or another tab's, until this effect got round to clearing it.
  // Keyed on the share link rather than `activeCustomizationLocator` so an
  // owner previewing their own draft isn't counted as a visit to it.
  effect(() => {
    const locator = linkedCustomizationLocator.value;
    const userId = login.userId.value;
    if (typeof posthog === "undefined" || !posthog) {
      return;
    }
    if (!locator) {
      posthog.unregister_for_session(POSTHOG_CUSTOMIZATION_PROPERTY);
      return;
    }
    posthog.register_for_session({ [POSTHOG_CUSTOMIZATION_PROPERTY]: locator });
    if (userId) {
      posthog.identify(userId, { [POSTHOG_CUSTOMIZATION_PROPERTY]: locator });
    }
  });

  /**
   * The address the active customization had before it moved into a studio,
   * where a viewer's choices made through that address are still kept.
   */
  const previousActiveLocator = computed<string | null>(() => {
    const customization = activeCustomization.value;
    return customization?.studioId && customization.movedFromRecordName
      ? buildCustomizationLocator(
          customization.movedFromRecordName,
          customization.id
        )
      : null;
  });

  const hasExtensionChoices = (locator: string): boolean =>
    extensionPreferences.extraExtensionIdsByLocator.value[locator] !==
      undefined ||
    extensionPreferences.removedExtensionIdsByLocator.value[locator] !==
      undefined;

  /**
   * Where the viewer's extension choices for the active customization are:
   * its own address, or, until they change one there, its old address.
   */
  const extensionChoicesLocator = computed<string | null>(() => {
    const locator = activeCustomizationLocator.value;
    const previous = previousActiveLocator.value;
    if (!locator || !previous || hasExtensionChoices(locator)) {
      return locator;
    }
    return hasExtensionChoices(previous) ? previous : locator;
  });

  /**
   * Copies the viewer's extension choices from the active customization's
   * old address to its current one before the first change there, which
   * would otherwise hide every choice still under the old address.
   */
  const adoptPreviousExtensionChoices = async (
    locator: string
  ): Promise<void> => {
    const previous = previousActiveLocator.value;
    if (!previous || hasExtensionChoices(locator)) {
      return;
    }
    for (const id of extensionPreferences.getExtraExtensionIds(previous)) {
      await extensionPreferences.addExtraExtensionId(locator, id);
    }
    for (const id of extensionPreferences.getRemovedExtensionIds(previous)) {
      await extensionPreferences.addRemovedExtensionId(locator, id);
    }
  };

  const activeExtensionIds = computed<string[]>(() => {
    const customization = activeCustomization.value;
    if (!customization) {
      return [];
    }
    const locator = extensionChoicesLocator.value;
    const removed = locator
      ? extensionPreferences.getRemovedExtensionIds(locator)
      : [];
    const autoInstalled = Object.entries(customization.extensionSettings)
      .filter(([, availability]) => availability === "auto-installed")
      .map(([id]) => id)
      .filter((id) => !removed.includes(id));
    const extra = locator
      ? extensionPreferences.getExtraExtensionIds(locator)
      : [];
    // An extra id only applies while its availability is still "available" —
    // if the owner later marks it hidden or auto-installed, a stale extra
    // pick from before that change is ignored rather than force-applied.
    const validExtra = extra.filter(
      (id) => getExtensionAvailability(customization, id) === "available"
    );
    return Array.from(new Set([...autoInstalled, ...validExtra]));
  });

  const activeExtensionSetUrls = computed<string[]>(
    () => activeCustomization.value?.extensionSets?.map((set) => set.url) ?? []
  );

  const selectedVariantId = computed<string | null>(() => {
    const locator = activeCustomizationLocator.value;
    const previous = previousActiveLocator.value;
    if (!locator) {
      return null;
    }
    return (
      variantSelections.getSelectedVariantId(locator) ??
      (previous ? variantSelections.getSelectedVariantId(previous) : null)
    );
  });

  const canFollowSystemScheme = computed<boolean>(() => {
    const customization = activeCustomization.value;
    if (!customization) {
      return false;
    }
    return (
      customization.variants.some((v) => v.baseTheme === LIGHT_THEME.id) &&
      customization.variants.some((v) => v.baseTheme === DARK_THEME.id)
    );
  });

  const isFollowingSystemScheme = computed<boolean>(() => {
    if (!canFollowSystemScheme.value) {
      return false;
    }
    // An explicit pick wins, including the System card's own sentinel. Only
    // a viewer who has never picked a variant here inherits their app-wide
    // System preference.
    const selectedId = selectedVariantId.value;
    return selectedId
      ? selectedId === SYSTEM_THEME_ID
      : theme.selectedThemeId.value === SYSTEM_THEME_ID;
  });

  // A boolean, not the URL itself, so the active variant (and the theme built
  // from it) is recomputed only when embed mode flips, not on every navigation.
  const isMinimalEmbed = computed(() =>
    isMinimalEmbedUrl(navigation.currentUrl.value)
  );
  const deviceSchemeThemeId = computed(() =>
    theme.prefersDarkScheme.value ? DARK_THEME.id : LIGHT_THEME.id
  );
  /** The app theme's id, with System resolved to the device's scheme. */
  const appSchemeThemeId = computed(() =>
    theme.selectedThemeId.value === SYSTEM_THEME_ID
      ? deviceSchemeThemeId.value
      : theme.selectedThemeId.value
  );
  const activeVariant = computed<CustomizationThemeVariant | null>(() => {
    const customization = activeCustomization.value;
    if (!customization) {
      return null;
    }
    const byId = (id: string | null | undefined) =>
      id ? customization.variants.find((v) => v.id === id) : undefined;
    // The embed link names the theme. A saved variant pick would leave the
    // preview on one look no matter which theme the link asked for.
    if (isMinimalEmbed.value) {
      const linkThemeId = appSchemeThemeId.value;
      const fallbackDefault = byId(customization.defaultVariantId);
      const linked =
        byId(getSchemeDefaultVariantId(customization, linkThemeId)) ??
        (fallbackDefault?.baseTheme === linkThemeId
          ? fallbackDefault
          : undefined) ??
        customization.variants.find(
          (variant) => variant.baseTheme === linkThemeId
        );
      if (linked) {
        return linked;
      }
      // No variant matches the link's theme (only a light variant, or a
      // branding theme id). The viewer's saved pick is not what a visitor
      // to the embed sees — they get the customization's default.
      return (
        byId(customization.defaultVariantId) ??
        customization.variants[0] ??
        null
      );
    }

    const schemeThemeId = isFollowingSystemScheme.value
      ? deviceSchemeThemeId.value
      : appSchemeThemeId.value;

    return (
      byId(selectedVariantId.value) ??
      resolveDefaultVariant(customization, schemeThemeId) ??
      null
    );
  });

  const getPreviewVariant = (
    customization: SeedBibleCustomization
  ): CustomizationThemeVariant | undefined =>
    resolveDefaultVariant(customization, appSchemeThemeId.value);

  const activeThemeOverrides = computed<ThemeOverrides>(
    () => activeVariant.value?.themes ?? {}
  );

  const activeHighlightOverrides = computed<HighlightOverrides>(
    () => activeVariant.value?.highlightColors ?? {}
  );

  const resolveVariantBaseTheme = (
    variant: CustomizationThemeVariant
  ): BibleTheme =>
    theme.themes.value.find((t) => t.id === variant.baseTheme) ??
    theme.basePresetTheme.value;

  /**
   * `variant`'s resolved theme, with any pending live-drag preview for it
   * layered on top — same merge style `buildBibleThemeFromCustomizationTheme`
   * itself uses (a plain `variables` spread, `applyHighlightOverrides` for
   * highlights), just sourced from `previewVariantOverrides` instead of the
   * variant's own persisted fields.
   */
  const resolveEditingVariantTheme = (
    variant: CustomizationThemeVariant
  ): BibleTheme => {
    const resolved = buildBibleThemeFromCustomizationTheme(
      variant,
      resolveVariantBaseTheme(variant)
    );
    const colorPreview = previewVariantOverrides.value[variant.id];
    const withColorPreview =
      !colorPreview || Object.keys(colorPreview).length === 0
        ? resolved
        : {
            ...resolved,
            variables: { ...resolved.variables, ...colorPreview },
          };
    const highlightPreview = previewVariantHighlightOverrides.value[variant.id];
    return highlightPreview
      ? applyHighlightOverrides(withColorPreview, highlightPreview)
      : withColorPreview;
  };

  const activeResolvedTheme = computed<BibleTheme | null>(() => {
    const variant = activeVariant.value;
    if (!variant) {
      return null;
    }
    return resolveEditingVariantTheme(variant);
  });

  const activeLogoUrl = computed<string | null>(() => {
    const customization = activeCustomization.value;
    return customization
      ? getCustomizationLogoUrl(customization, activeVariant.value)
      : null;
  });

  const activeSchemeLogoUrls = computed(() => {
    const customization = activeCustomization.value;
    if (!customization) {
      return null;
    }
    const logoFor = (schemeThemeId: string) =>
      getCustomizationLogoUrl(
        customization,
        resolveDefaultVariant(customization, schemeThemeId)
      );
    return { light: logoFor(LIGHT_THEME.id), dark: logoFor(DARK_THEME.id) };
  });

  const activeSchemeLogoBackdrops = computed(() => {
    const customization = activeCustomization.value;
    if (!customization) {
      return null;
    }
    const backdropFor = (schemeTheme: BibleTheme) => {
      const variant = resolveDefaultVariant(customization, schemeTheme.id);
      const { background, sidebarBackground } = (
        variant ? resolveEditingVariantTheme(variant) : schemeTheme
      ).variables;
      return sidebarBackground ? [background, sidebarBackground] : [background];
    };
    return { light: backdropFor(LIGHT_THEME), dark: backdropFor(DARK_THEME) };
  });

  /**
   * Whether the open draft (`editingCustomization`) differs from what's
   * actually persisted — i.e. an edit hasn't landed yet, whether because
   * the auto-save debounce is still pending or a write is in flight. Used
   * to decide whether to warn before discarding the draft. `false` when
   * there's no open draft.
   */
  const hasUnsavedChanges = computed<boolean>(() => {
    const draft = editingCustomization.value;
    if (!draft) {
      return false;
    }
    const persisted = customizations.value.find((c) => c.id === draft.id);
    if (!persisted) {
      return true;
    }
    return JSON.stringify(draft) !== JSON.stringify(persisted);
  });

  /**
   * Parses the customizations listed from one record, keeping only those
   * that say they belong there: `studioId` for a studio's record, none for a
   * person's own. A copy claiming another home would be saved somewhere
   * other than where it was found.
   */
  const parseListed = (
    items: { data: unknown }[],
    studioId: string | undefined
  ): SeedBibleCustomization[] => {
    const loaded: SeedBibleCustomization[] = [];
    for (const item of items) {
      const customization = parseCustomization(item.data);
      if (!customization) {
        console.warn("Skipping invalid customization record:", item);
        continue;
      }
      if (customization.studioId !== studioId) {
        console.warn(
          "Skipping a customization record stored outside its own record:",
          customization.id
        );
        continue;
      }
      loaded.push(customization);
    }
    return loaded;
  };

  /**
   * The signed-in user's studios. A failed listing leaves out only the
   * shared customizations; their own still load.
   */
  const loadStudios = async (userId: string) => {
    try {
      const result = await os.listStudios(userId);
      if (result.success) {
        return result.studios;
      }
      console.warn("Failed to list studios:", result.errorCode);
    } catch (error) {
      console.warn("Failed to list studios:", error);
    }
    return [];
  };

  const load = async (): Promise<boolean> => {
    const userId = login.userId.value;
    if (!userId) {
      customizations.value = [];
      studioRoles.value = {};
      return false;
    }

    isLoading.value = true;
    try {
      const [personal, studios] = await Promise.all([
        os.listAllDataByMarker(userId, CUSTOMIZATION_MARKER),
        loadStudios(userId),
      ]);
      const shared = await Promise.all(
        studios.map(async (studio) => {
          try {
            const result = await os.listAllDataByMarker(
              studio.studioId,
              CUSTOMIZATION_MARKER
            );
            return parseListed(result.items, studio.studioId);
          } catch (error) {
            console.error("Failed to load a studio's customizations:", error);
            return [];
          }
        })
      );
      customizations.value = [
        ...parseListed(personal.items, undefined),
        ...shared.flat(),
      ];
      studioRoles.value = Object.fromEntries(
        studios.map((studio) => [studio.studioId, studio.role])
      );
      return true;
    } catch (error) {
      console.error("Failed to load customizations:", error);
      return false;
    } finally {
      isLoading.value = false;
    }
  };

  const persist = (userId: string, record: SeedBibleCustomization) =>
    os.recordData(customizationRecordName(record, userId), record.id, record, {
      marker: CUSTOMIZATION_MARKER,
    });

  /**
   * Keeps a share-link copy of the owner's own customization in step with a
   * save. Without this, closing the editor falls back to the copy fetched
   * when the link loaded, so the owner sees their edits undone until a reload.
   */
  const updateLinkedCopy = (
    userId: string,
    saved: SeedBibleCustomization
  ): void => {
    if (
      linkedCustomizationLocator.value ===
      buildCustomizationLocator(
        customizationRecordName(saved, userId),
        saved.id
      )
    ) {
      linkedCustomization.value = saved;
    }
  };

  // Every draft save and pointer write goes through here, one at a time, so
  // they reach the server in the order they were made: an older copy can't
  // land last and overwrite a newer one, which for a pointer would leave its
  // proxy (and the owner's key) running with nothing pointing at it.
  let writeChain: Promise<unknown> = Promise.resolve();
  const queueWrite = <T,>(run: () => Promise<T>): Promise<T> => {
    const next = writeChain.then(run, run);
    writeChain = next.catch(() => undefined);
    return next;
  };

  const create = async (): Promise<SeedBibleCustomization> => {
    const userId = login.userId.value;
    if (!userId) {
      throw new Error("Cannot create a customization while signed out.");
    }

    const name = `Custom Branding ${customizations.value.length + 1}`;
    // Each one starts in its own studio, so people can be added to it (and
    // its content library is the studio's) without moving it later.
    const studio = await os.createStudio(name);
    if (!studio.success) {
      throw new CustomizationSharingError(
        studio.errorCode,
        `Couldn't create a studio: ${studio.errorMessage}`
      );
    }
    const { studioId } = studio;

    const now = Date.now();
    const preset = theme.basePresetTheme.value;
    const variant = buildVariant(preset.name, preset.id);
    const record: SeedBibleCustomization = fillSchemeDefaults({
      id: `customization_${uuid()}`,
      name,
      studioId,
      variants: [variant],
      defaultVariantId: variant.id,
      logoUrl: null,
      icons: {},
      createdAt: now,
      updatedAt: now,
      extensionSettings: { ...NEW_CUSTOMIZATION_EXTENSION_SETTINGS },
      extensionSets: [],
      extensionSettingDefaults: {},
      extensionSensitiveProxies: {},
    });

    const written = await persist(userId, record);
    if (!written.success) {
      throw new Error(
        `Couldn't save the new customization: ${String(written.errorCode)}`
      );
    }
    studioRoles.value = { ...studioRoles.value, [studioId]: "admin" };
    customizations.value = [...customizations.value, record];
    return record;
  };

  const startEditing = (id: string): void => {
    const existing = customizations.value.find((c) => c.id === id);
    if (!existing) {
      return;
    }
    editingCustomization.value = existing;
    draftBaseUpdatedAt = existing.updatedAt;
    saveConflict.value = null;
  };

  /**
   * Clears `editingCustomization` and `editingVariantId`. Any edit still
   * waiting on the auto-save debounce is flushed first (in the background —
   * this stays synchronous, since callers rely on the draft being gone
   * immediately), so closing the editor right after a change doesn't drop it.
   */
  const stopEditing = (): void => {
    if (autoSaveTimer !== null) {
      const closing = editingCustomization.value;
      void saveEditingCustomization().catch((error) => {
        if (!(error instanceof CustomizationSaveConflictError)) {
          console.error("Failed to auto-save customization:", error);
          return;
        }
        // The editor is gone, so there's no banner to offer the choice.
        if (saveConflict.value?.customizationId === closing?.id) {
          saveConflict.value = null;
        }
        if (closing) {
          editsDroppedAfterClose.value = {
            id: ++editsDroppedAfterCloseCount,
            name: closing.name,
          };
        }
      });
    }
    editingCustomization.value = null;
    editingVariantId.value = null;
    saveConflict.value = null;
  };

  /**
   * Clears `editingCustomization` and `editingVariantId` the same as
   * `stopEditing`, except any edit still waiting on the auto-save debounce
   * is cancelled instead of flushed — the draft's unsaved changes are
   * genuinely thrown away rather than written on the way out. An edit
   * whose auto-save has already started (the 5-second debounce already
   * fired) can't be un-sent and will still land.
   */
  const discardEditingCustomization = (): void => {
    if (autoSaveTimer !== null) {
      clearTimeout(autoSaveTimer);
      autoSaveTimer = null;
    }
    editingCustomization.value = null;
    editingVariantId.value = null;
    saveConflict.value = null;
  };

  /** Files copied into a studio by a share, old URL to new. */
  const copiedFileUrls = new Map<string, string>();

  /**
   * A draft captured before a share that finished while its save waited in
   * the queue, moved to the studio like the share moved the saved copy.
   * Saving it as captured would write it back to the creator's own record,
   * over the note that points to the studio.
   */
  const rehomedAfterShare = (
    draft: SeedBibleCustomization
  ): SeedBibleCustomization => {
    const known = customizations.value.find((c) => c.id === draft.id);
    if (draft.studioId || !known?.studioId) {
      return draft;
    }
    return {
      ...withFileUrls(draft, (url) => copiedFileUrls.get(url) ?? url),
      studioId: known.studioId,
      movedFromRecordName: known.movedFromRecordName,
    };
  };

  /**
   * The copy of a shared customization on the server right now, or null
   * when it can't be read. Only reads; callers decide what a difference
   * means.
   */
  const fetchSharedCopy = async (
    customization: SeedBibleCustomization
  ): Promise<SeedBibleCustomization | null> => {
    if (!customization.studioId) {
      return null;
    }
    try {
      const result = await os.getData(customization.studioId, customization.id);
      if (!result.success) {
        return null;
      }
      return parseCustomization(result.data);
    } catch {
      return null;
    }
  };

  /**
   * Stops a save of a shared customization's draft from overwriting what
   * someone else saved since the draft was opened. Saves still go ahead
   * when the server copy can't be read: the write will say whether that
   * was more than a hiccup.
   */
  const checkForSaveConflict = async (
    draft: SeedBibleCustomization
  ): Promise<void> => {
    if (!draft.studioId || draftBaseUpdatedAt === null) {
      return;
    }
    const theirs = await fetchSharedCopy(draft);
    if (theirs && theirs.updatedAt !== draftBaseUpdatedAt) {
      saveConflict.value = { customizationId: draft.id, theirs };
      throw new CustomizationSaveConflictError();
    }
  };

  /**
   * App icons being made or made this session, by record and logo. A logo
   * the server can't make icons from isn't tried again until the next
   * session, so each auto-save doesn't ask again. A busy server or a lost
   * connection is tried again on the next save.
   */
  const appIconsByLogo = new Map<string, Promise<AppIcons | null>>();

  const appIconsFor = (
    logoUrl: string,
    recordName: string
  ): Promise<AppIcons | null> => {
    const key = `${recordName} ${logoUrl}`;
    let making = appIconsByLogo.get(key);
    if (!making) {
      // The site's own server draws them. The native apps have no server of
      // their own, so they ask the public site's.
      const endpoint = toShareableUrl(
        new URL(BRANDING_ICONS_API_PATH, window.location.href)
      );
      making = makeAppIcons(endpoint, logoUrl, async (png) => {
        const uploaded = await os.recordFile(
          recordName,
          new Blob([png], { type: "image/png" }),
          { mimeType: "image/png", marker: CUSTOMIZATION_MARKER }
        );
        if (!uploaded.success) {
          throw new Error("Failed to upload an app icon.");
        }
        return uploaded.url;
      }).catch((error: unknown) => {
        console.warn("Couldn't make app icons from the logo:", error);
        const lastingFailure =
          error instanceof BrandingIconsError &&
          (error.errorCode === "logo_unavailable" ||
            error.errorCode === "invalid_request");
        if (!lastingFailure) {
          appIconsByLogo.delete(key);
        }
        return null;
      });
      appIconsByLogo.set(key, making);
    }
    return making;
  };

  /**
   * After a save, makes the app icons for the saved logo if it has none (a
   * new logo, or one set before icons existed) and saves them with a second
   * write. The save itself never waits on this: drawing the icons can be
   * slow, and without them the domain just keeps Seed Bible's own icons.
   */
  const addAppIconsAfterSave = async (
    saved: SeedBibleCustomization,
    userId: string
  ): Promise<void> => {
    const { id, logoUrl } = saved;
    if (!logoUrl || currentAppIcons(saved)) {
      return;
    }
    const recordName = customizationRecordName(saved, userId);
    const appIcons = await appIconsFor(logoUrl, recordName);
    if (!appIcons) {
      return;
    }
    await queueWrite(async () => {
      const latest = customizations.value.find((c) => c.id === id);
      // A later save may have changed the logo, made the icons already, or
      // moved the branding to a record these files aren't in.
      if (
        !latest ||
        latest.logoUrl !== logoUrl ||
        currentAppIcons(latest) ||
        customizationRecordName(latest, userId) !== recordName
      ) {
        return;
      }
      const shared = await fetchSharedCopy(latest);
      if (shared && shared.updatedAt !== latest.updatedAt) {
        // Someone else saved since; writing now would undo their changes.
        // Their copy gets icons on its next save.
        return;
      }
      const withIcons: SeedBibleCustomization = {
        ...latest,
        appIcons,
        updatedAt: Date.now(),
      };
      const result = await persist(userId, withIcons);
      if (!result.success) {
        throw new Error(`Failed to save app icons: ${result.errorCode}`);
      }
      customizations.value = customizations.value.map((c) =>
        c.id === id ? withIcons : c
      );
      updateLinkedCopy(userId, withIcons);
      const draft = editingCustomization.value;
      if (draft?.id === id) {
        draftBaseUpdatedAt = withIcons.updatedAt;
        if (draft.logoUrl === logoUrl) {
          editingCustomization.value = { ...draft, appIcons };
        }
      }
    });
  };

  const saveEditingCustomization = async (): Promise<void> => {
    if (autoSaveTimer !== null) {
      clearTimeout(autoSaveTimer);
      autoSaveTimer = null;
    }
    const userId = login.userId.value;
    const current = editingCustomization.value;
    if (!userId || !current) {
      return;
    }

    let saved: SeedBibleCustomization = { ...current, updatedAt: Date.now() };
    if (!saved.logoUrl && saved.appIcons) {
      delete saved.appIcons;
    }
    await queueWrite(async () => {
      saved = rehomedAfterShare(saved);
      await checkForSaveConflict(saved);
      // Nothing local changes unless the server kept the record, so a failed
      // save keeps the draft unsaved instead of looking applied.
      const result = await persist(userId, saved);
      if (!result.success) {
        throw new Error(`Failed to save customization: ${result.errorCode}`);
      }
      customizations.value = customizations.value.some((c) => c.id === saved.id)
        ? customizations.value.map((c) => (c.id === saved.id ? saved : c))
        : [...customizations.value, saved];
      updateLinkedCopy(userId, saved);
      if (editingCustomization.value?.id === saved.id) {
        draftBaseUpdatedAt = saved.updatedAt;
      }
    });
    // Only reflect the write onto the draft if it's still the exact one
    // captured above — a newer edit, or the editor closing, may have
    // changed `editingCustomization` while this (possibly auto-triggered)
    // save was in flight, and must not be clobbered by this now-stale copy.
    if (editingCustomization.value === current) {
      editingCustomization.value = saved;
    }
    void addAppIconsAfterSave(saved, userId).catch((error: unknown) => {
      console.warn("Couldn't save the branding's app icons:", error);
    });
  };

  /** How long to wait after the last edit before auto-saving the draft. */
  const AUTO_SAVE_DEBOUNCE_MS = 5000;
  let autoSaveTimer: ReturnType<typeof setTimeout> | null = null;

  /** Queues a debounced save of the current draft. */
  const scheduleAutoSave = (): void => {
    if (autoSaveTimer !== null) {
      clearTimeout(autoSaveTimer);
    }
    autoSaveTimer = setTimeout(() => {
      autoSaveTimer = null;
      void flushAutoSave();
    }, AUTO_SAVE_DEBOUNCE_MS);
  };

  /**
   * Writes the current draft immediately. Resolves once it has landed.
   * Starts the write synchronously (rather than deferring it into a
   * `.then()`) so it captures `editingCustomization.value` as it is right
   * now — callers like `stopEditing()` clear that signal on the very next
   * line, before this promise has a chance to resolve.
   */
  const flushAutoSave = (): Promise<void> =>
    saveEditingCustomization().catch((error) => {
      if (error instanceof CustomizationSaveConflictError) {
        // `saveConflict` already tells the editor; it's not a failure.
        return;
      }
      console.error("Failed to auto-save customization:", error);
    });

  const resolveSaveConflict = async (
    choice: "keep-mine" | "use-theirs"
  ): Promise<void> => {
    const conflict = saveConflict.value;
    const draft = editingCustomization.value;
    if (!conflict || draft?.id !== conflict.customizationId) {
      saveConflict.value = null;
      return;
    }
    saveConflict.value = null;
    if (choice === "keep-mine") {
      // Saving over their copy is now a choice, not an accident.
      draftBaseUpdatedAt = conflict.theirs.updatedAt;
      await saveEditingCustomization();
      return;
    }
    if (autoSaveTimer !== null) {
      clearTimeout(autoSaveTimer);
      autoSaveTimer = null;
    }
    customizations.value = customizations.value.map((c) =>
      c.id === conflict.theirs.id ? conflict.theirs : c
    );
    editingCustomization.value = conflict.theirs;
    draftReplacedCount.value++;
    draftBaseUpdatedAt = conflict.theirs.updatedAt;
    const userId = login.userId.value;
    if (userId) {
      updateLinkedCopy(userId, conflict.theirs);
    }
  };

  const updateEditingName = (name: string): void => {
    const current = editingCustomization.value;
    if (!current) {
      return;
    }
    editingCustomization.value = { ...current, name, updatedAt: Date.now() };
    scheduleAutoSave();
  };

  const updateEditingDefaultTranslationId = (
    translationId: string | null
  ): void => {
    const current = editingCustomization.value;
    if (!current) {
      return;
    }
    editingCustomization.value = {
      ...current,
      defaultTranslationId: translationId ?? undefined,
      updatedAt: Date.now(),
    };
    scheduleAutoSave();
  };

  const updateEditingWebsiteUrl = (url: string | null): void => {
    const current = editingCustomization.value;
    if (!current) {
      return;
    }
    editingCustomization.value = {
      ...current,
      websiteUrl: url ?? undefined,
      updatedAt: Date.now(),
    };
    scheduleAutoSave();
  };

  const updateEditingAbout = (changes: Partial<BrandAbout>): void => {
    const current = editingCustomization.value;
    if (!current) {
      return;
    }
    const about = withoutEmptyAboutParts({ ...current.about, ...changes });
    const { about: _previous, ...rest } = current;
    editingCustomization.value = {
      ...rest,
      ...(about ? { about } : {}),
      updatedAt: Date.now(),
    };
    scheduleAutoSave();
  };

  const updateEditingTodayLayout = (layout: TodayLayout): void => {
    const current = editingCustomization.value;
    if (!current) {
      return;
    }
    editingCustomization.value = {
      ...current,
      todayLayout: layout,
      updatedAt: Date.now(),
    };
    scheduleAutoSave();
  };

  const setEditingContentRecordName = async (
    recordName: string | null
  ): Promise<void> => {
    const current = editingCustomization.value;
    if (!current) {
      return;
    }
    const withLibrary = (
      customization: SeedBibleCustomization,
      library: string | undefined,
      updatedAt: number
    ): SeedBibleCustomization => {
      const next: SeedBibleCustomization = { ...customization, updatedAt };
      if (library) {
        next.contentRecordName = library;
      } else {
        delete next.contentRecordName;
      }
      return next;
    };
    const previous = current.contentRecordName;
    const saved = await saveFieldChange(
      current.id,
      {
        apply: (customization, updatedAt) =>
          withLibrary(customization, recordName ?? undefined, updatedAt),
        isApplied: (customization) =>
          (customization.contentRecordName ?? null) === recordName,
        undo: (customization, updatedAt) =>
          withLibrary(customization, previous, updatedAt),
      },
      "a customization's content library"
    );
    if (!saved) {
      throw new Error("Failed to save the customization's content library.");
    }
  };

  const addEditingVariant = (): CustomizationThemeVariant | null => {
    const current = editingCustomization.value;
    if (!current) {
      return null;
    }

    const preset = theme.basePresetTheme.value;
    const baseName = preset.name;
    const usedNames = new Set(current.variants.map((v) => v.name));
    const name = usedNames.has(baseName)
      ? `Variant ${current.variants.length + 1}`
      : baseName;
    const variant = buildVariant(name, preset.id);

    editingCustomization.value = fillSchemeDefaults({
      ...current,
      variants: [...current.variants, variant],
      updatedAt: Date.now(),
    });
    scheduleAutoSave();
    return variant;
  };

  /**
   * Changes which built-in preset one variant falls back to for anything it
   * hasn't explicitly overridden — "base" this theme on Light or Dark so it
   * starts from a known-good reference instead of hand-tweaking every
   * field. Every field the user has already customized (present in
   * `themes`/`highlightColors`) is left completely untouched; only the
   * still-inherited fields will visually change. No-ops if there's no open
   * draft, the variant id doesn't match, or `presetId` is unrecognized.
   */
  /**
   * `variant` with its theme overrides set to `themes` (and its base to
   * `baseTheme`), and the colors that follow the primary color brought up to
   * date for the change. `setKey` is a color the user just picked or reset,
   * which stays as they left it.
   */
  const withThemeChange = (
    variant: CustomizationThemeVariant,
    themes: ThemeOverrides,
    options: { setKey?: string; baseTheme?: string } = {}
  ): CustomizationThemeVariant => {
    const next = {
      ...variant,
      baseTheme: options.baseTheme ?? variant.baseTheme,
    };
    return {
      ...next,
      themes: followPrimaryColor({
        previous: variant.themes,
        next: themes,
        previousBase: resolveVariantBaseTheme(variant).variables,
        base: resolveVariantBaseTheme(next).variables,
        setInEdit: (key) => key === options.setKey,
      }),
      updatedAt: Date.now(),
    };
  };

  const applyPresetToEditingVariant = (
    variantId: string,
    presetId: string
  ): void => {
    const current = editingCustomization.value;
    if (!current) {
      return;
    }
    const preset = theme.themes.value.find((t) => t.id === presetId);
    if (!preset) {
      return;
    }

    editingCustomization.value = fillSchemeDefaults({
      ...current,
      variants: current.variants.map((v) =>
        v.id === variantId
          ? withThemeChange(v, v.themes, { baseTheme: preset.id })
          : v
      ),
      updatedAt: Date.now(),
    });
    scheduleAutoSave();
  };

  const renameEditingVariant = (variantId: string, name: string): void => {
    const current = editingCustomization.value;
    if (!current) {
      return;
    }
    editingCustomization.value = {
      ...current,
      variants: current.variants.map((v) =>
        v.id === variantId ? { ...v, name, updatedAt: Date.now() } : v
      ),
      updatedAt: Date.now(),
    };
    scheduleAutoSave();
  };

  const previewEditingVariantColor = (
    variantId: string,
    key: ThemeColorKey,
    value: string
  ): void => {
    previewVariantOverrides.value = {
      ...previewVariantOverrides.value,
      [variantId]: {
        ...previewVariantOverrides.value[variantId],
        [key]: value,
      },
    };
  };

  const clearPreviewEditingVariantColor = (
    variantId: string,
    key: ThemeColorKey
  ): void => {
    const existing = previewVariantOverrides.value[variantId];
    if (!existing || !(key in existing)) return;
    const next = { ...existing };
    delete next[key];
    const nextAll = { ...previewVariantOverrides.value };
    if (Object.keys(next).length === 0) {
      delete nextAll[variantId];
    } else {
      nextAll[variantId] = next;
    }
    previewVariantOverrides.value = nextAll;
  };

  const setEditingVariantColor = (
    variantId: string,
    key: ThemeColorKey,
    value: string
  ): void => {
    const current = editingCustomization.value;
    if (!current) {
      return;
    }
    batch(() => {
      editingCustomization.value = {
        ...current,
        variants: current.variants.map((variant) => {
          if (variant.id !== variantId) {
            return variant;
          }
          // The primary text, secondary and tertiary colors follow the
          // primary color, with readable shades of it, until one is picked
          // by hand; a change to the text or background colors moves them
          // too.
          return withThemeChange(
            variant,
            { ...variant.themes, [key]: value },
            { setKey: key }
          );
        }),
        updatedAt: Date.now(),
      };
      clearPreviewEditingVariantColor(variantId, key);
      scheduleAutoSave();
    });
  };

  const setEditingVariantFont = (
    variantId: string,
    key: ThemeFontFamilyKey,
    value: string
  ): void => {
    const current = editingCustomization.value;
    if (!current) {
      return;
    }
    editingCustomization.value = {
      ...current,
      variants: current.variants.map((variant) =>
        variant.id === variantId
          ? {
              ...variant,
              themes: { ...variant.themes, [key]: value },
              updatedAt: Date.now(),
            }
          : variant
      ),
      updatedAt: Date.now(),
    };
    scheduleAutoSave();
  };

  const previewEditingVariantHighlightColor = (
    variantId: string,
    highlightId: string,
    patch: Partial<ThemeHighlightColor>
  ): void => {
    const existingForVariant =
      previewVariantHighlightOverrides.value[variantId] ?? {};
    const existingForId = existingForVariant[highlightId] ?? {};
    previewVariantHighlightOverrides.value = {
      ...previewVariantHighlightOverrides.value,
      [variantId]: {
        ...existingForVariant,
        [highlightId]: { ...existingForId, ...patch },
      },
    };
  };

  const clearPreviewEditingVariantHighlightField = (
    variantId: string,
    highlightId: string,
    field: keyof ThemeHighlightColor
  ): void => {
    const existingForVariant =
      previewVariantHighlightOverrides.value[variantId];
    const existingForId = existingForVariant?.[highlightId];
    if (!existingForId || !(field in existingForId)) return;
    const nextForId = { ...existingForId };
    delete nextForId[field];
    const nextForVariant = { ...existingForVariant };
    if (Object.keys(nextForId).length === 0) {
      delete nextForVariant[highlightId];
    } else {
      nextForVariant[highlightId] = nextForId;
    }
    const nextAll = { ...previewVariantHighlightOverrides.value };
    if (Object.keys(nextForVariant).length === 0) {
      delete nextAll[variantId];
    } else {
      nextAll[variantId] = nextForVariant;
    }
    previewVariantHighlightOverrides.value = nextAll;
  };

  const setEditingVariantHighlightColor = (
    variantId: string,
    highlightId: string,
    patch: Partial<ThemeHighlightColor>
  ): void => {
    const current = editingCustomization.value;
    if (!current) {
      return;
    }
    batch(() => {
      editingCustomization.value = {
        ...current,
        variants: current.variants.map((variant) => {
          if (variant.id !== variantId) {
            return variant;
          }
          const existing = variant.highlightColors[highlightId] ?? {};
          return {
            ...variant,
            highlightColors: {
              ...variant.highlightColors,
              [highlightId]: { ...existing, ...patch },
            },
            updatedAt: Date.now(),
          };
        }),
        updatedAt: Date.now(),
      };
      for (const field of Object.keys(patch) as (keyof ThemeHighlightColor)[]) {
        clearPreviewEditingVariantHighlightField(variantId, highlightId, field);
      }
      scheduleAutoSave();
    });
  };

  /** Removes one field's override, reverting it to inherit from the variant's `baseTheme`. No-op with no open draft. */
  const resetEditingVariantField = (
    variantId: string,
    key: ThemeColorKey | ThemeFontFamilyKey
  ): void => {
    const current = editingCustomization.value;
    if (!current) {
      return;
    }
    editingCustomization.value = {
      ...current,
      variants: current.variants.map((variant) => {
        if (variant.id !== variantId) {
          return variant;
        }
        const nextThemes = { ...variant.themes };
        delete nextThemes[key];
        return withThemeChange(variant, nextThemes, { setKey: key });
      }),
      updatedAt: Date.now(),
    };
    scheduleAutoSave();
  };

  /** Removes all of one highlight id's overrides, reverting it to inherit from the variant's `baseTheme`. No-op with no open draft. */
  const resetEditingVariantHighlightColor = (
    variantId: string,
    highlightId: string
  ): void => {
    const current = editingCustomization.value;
    if (!current) {
      return;
    }
    editingCustomization.value = {
      ...current,
      variants: current.variants.map((variant) => {
        if (variant.id !== variantId) {
          return variant;
        }
        const nextHighlightColors = { ...variant.highlightColors };
        delete nextHighlightColors[highlightId];
        return {
          ...variant,
          highlightColors: nextHighlightColors,
          updatedAt: Date.now(),
        };
      }),
      updatedAt: Date.now(),
    };
    scheduleAutoSave();
  };

  const setEditingDefaultVariant = (variantId: string): void => {
    const current = editingCustomization.value;
    const variant = current?.variants.find((v) => v.id === variantId);
    if (!current || !variant) {
      return;
    }

    const role = getVariantDefaultRole(variant);
    const fallbackDefault = current.variants.find(
      (v) => v.id === current.defaultVariantId
    );
    const fallbackRole = fallbackDefault
      ? getVariantDefaultRole(fallbackDefault)
      : role;

    editingCustomization.value = {
      ...current,
      [DEFAULT_ROLE_FIELD_MAP[role]]: variantId,
      ...(fallbackRole === role ? { defaultVariantId: variantId } : {}),
      updatedAt: Date.now(),
    };

    scheduleAutoSave();
  };

  const removeEditingVariant = (variantId: string): void => {
    const current = editingCustomization.value;
    if (!current || current.variants.length <= 1) {
      return;
    }
    const removed = current.variants.find((v) => v.id === variantId);
    if (!removed) {
      return;
    }

    const remaining = current.variants.filter((v) => v.id !== variantId);
    const removedRole = getVariantDefaultRole(removed);
    const nextDefaultVariantId =
      current.defaultVariantId === variantId
        ? (
            remaining.find((v) => getVariantDefaultRole(v) === removedRole) ??
            remaining[0]!
          ).id
        : current.defaultVariantId;

    editingCustomization.value = fillSchemeDefaults({
      ...current,
      variants: remaining,
      defaultVariantId: nextDefaultVariantId,
      updatedAt: Date.now(),
    });
    scheduleAutoSave();
  };

  const remove = async (id: string): Promise<void> => {
    const userId = login.userId.value;
    const existing = customizations.value.find((c) => c.id === id);
    if (!userId || !existing) {
      return;
    }

    // The proxies go first: once the record is gone nothing points at them,
    // and a public one would stay usable by anyone who saw its address.
    for (const byProxy of Object.values(existing.extensionSensitiveProxies)) {
      for (const pointer of Object.values(byProxy)) {
        const erased = await os.eraseProxy(pointer.recordName, pointer.address);
        // A key saved before sharing is kept in its creator's own record,
        // which other members of the studio may not erase. Their delete still
        // goes ahead: with the customization gone, nothing points at the key.
        const othersRecord =
          pointer.recordName !== userId &&
          pointer.recordName !== existing.studioId;
        if (
          othersRecord &&
          !erased.success &&
          erased.errorCode === "not_authorized"
        ) {
          console.warn(
            "Left a sensitive proxy kept in another person's record:",
            pointer.recordName
          );
          continue;
        }
        if (!erased.success && erased.errorCode !== "data_not_found") {
          throw new Error(
            `Failed to clear a customization's sensitive settings: ${erased.errorCode}`
          );
        }
      }
    }

    if (existing.studioId) {
      await removeCustomDomains(existing.studioId, id);
    }

    // A studio stays behind once its customization is gone: CasualOS has no
    // way to delete one.
    const result = await os.eraseData(
      customizationRecordName(existing, userId),
      id
    );
    if (!result.success && result.errorCode !== "data_not_found") {
      throw new Error(`Failed to delete customization: ${result.errorCode}`);
    }
    customizations.value = customizations.value.filter((c) => c.id !== id);
    if (editingCustomization.value?.id === id) {
      editingCustomization.value = null;
    }
  };

  /**
   * Takes a deleted customization's own domains out of CasualOS, so they
   * stop pointing at nothing and their names can be used again. Only studio
   * admins can see a studio's domains; anyone else's delete goes ahead
   * without, as does one on a server that has no custom domains.
   */
  const removeCustomDomains = async (
    studioId: string,
    id: string
  ): Promise<void> => {
    const listed = await os.listCustomDomains(studioId);
    if (!listed.success) {
      return;
    }
    const locator = buildCustomizationLocator(studioId, id);
    for (const domain of listed.domains) {
      if (domain.appConfig?.customization !== locator) {
        continue;
      }
      const deleted = await os.deleteCustomDomain(domain.id);
      if (!deleted.success && deleted.errorCode !== "not_found") {
        throw new Error(
          `Failed to remove a customization's domain: ${deleted.errorCode}`
        );
      }
    }
  };

  /**
   * Uploads a file for the open draft and returns the draft as it stands
   * once the upload finishes, along with the file's URL. Null when nothing
   * is being edited, or when the editor was closed or switched to another
   * customization while the upload ran, so the file never lands on a
   * customization it wasn't meant for.
   */
  const uploadCustomizationFile = async (
    file: File,
    mimeType: string,
    label: string
  ): Promise<{ draft: SeedBibleCustomization; url: string } | null> => {
    const userId = login.userId.value;
    if (!userId) {
      throw new Error(`Cannot upload this ${label} while signed out.`);
    }
    const editing = editingCustomization.value;
    const startedFor = editing?.id;
    if (!editing || !startedFor) {
      return null;
    }

    const result = await os.recordFile(
      customizationRecordName(editing, userId),
      file,
      {
        mimeType,
        marker: CUSTOMIZATION_MARKER,
      }
    );
    if (result.success === false) {
      throw new Error(`Failed to upload ${label}.`);
    }

    const draft = editingCustomization.value;
    if (!draft || draft.id !== startedFor) {
      return null;
    }
    return { draft, url: result.url };
  };

  /** `draft` with its default logo, or `variantId`'s, set to `url`. Null when there's no such theme. */
  const withLogo = (
    draft: SeedBibleCustomization,
    variantId: string | undefined,
    url: string | null
  ): SeedBibleCustomization | null => {
    const now = Date.now();
    if (!variantId) {
      return { ...draft, logoUrl: url, updatedAt: now };
    }
    if (!draft.variants.some((v) => v.id === variantId)) {
      return null;
    }
    return {
      ...draft,
      variants: draft.variants.map((v) =>
        v.id === variantId ? { ...v, logoUrl: url, updatedAt: now } : v
      ),
      updatedAt: now,
    };
  };

  const uploadLogo = async (file: File, variantId?: string): Promise<void> => {
    const uploaded = await uploadCustomizationFile(file, file.type, "logo");
    const next = uploaded && withLogo(uploaded.draft, variantId, uploaded.url);
    if (!next) {
      return;
    }
    editingCustomization.value = next;
    await saveEditingCustomization();
  };

  const updateEditingCustomDomain = async (
    domain: string | null
  ): Promise<void> => {
    const current = editingCustomization.value;
    if (!current || (current.customDomain ?? null) === domain) {
      return;
    }
    const { customDomain: _previous, ...rest } = current;
    editingCustomization.value = {
      ...rest,
      ...(domain ? { customDomain: domain } : {}),
      updatedAt: Date.now(),
    };
    await saveEditingCustomization();
  };

  const removeEditingLogo = async (variantId?: string): Promise<void> => {
    const current = editingCustomization.value;
    const next = current && withLogo(current, variantId, null);
    if (!next) {
      return;
    }
    editingCustomization.value = next;
    await saveEditingCustomization();
  };

  const uploadIcon = async (
    iconId: CustomizationIconId,
    file: File
  ): Promise<void> => {
    const problem = getCustomIconFileProblem(file);
    if (problem) {
      throw new Error(`Cannot use this file as an icon: ${problem}.`);
    }
    // Sent as SVG even when the browser gave no type, so the files host
    // serves it as one; masks ignore files without an image type.
    const uploaded = await uploadCustomizationFile(file, SVG_MIME_TYPE, "icon");
    if (!uploaded) {
      return;
    }
    editingCustomization.value = {
      ...uploaded.draft,
      icons: { ...uploaded.draft.icons, [iconId]: uploaded.url },
      updatedAt: Date.now(),
    };
    await saveEditingCustomization();
  };

  const removeEditingIcon = async (
    iconId: CustomizationIconId
  ): Promise<void> => {
    const current = editingCustomization.value;
    if (!current) {
      return;
    }
    const icons = { ...current.icons };
    delete icons[iconId];
    editingCustomization.value = {
      ...current,
      icons,
      updatedAt: Date.now(),
    };
    await saveEditingCustomization();
  };

  // Every draft edit (a name keystroke, a color drag) makes a new
  // `activeCustomization`, so the previous result is handed back whenever
  // the icons themselves are unchanged. Otherwise every icon in the app
  // would re-render on each edit.
  let previousActiveIcons: CustomizationIcons = {};
  const activeIcons = computed<CustomizationIcons>(() => {
    const icons = activeCustomization.value?.icons ?? {};
    const next: CustomizationIcons = Object.fromEntries(
      Object.entries(icons).filter(([id]) => isCustomizationIconId(id))
    );
    const unchanged = CUSTOMIZATION_ICON_IDS.every(
      (id) => previousActiveIcons[id] === next[id]
    );
    if (!unchanged) {
      previousActiveIcons = next;
    }
    return previousActiveIcons;
  });

  const setEditingExtensionAvailability = (
    extensionId: string,
    availability: ExtensionAvailability | null
  ): void => {
    const current = editingCustomization.value;
    if (!current) {
      return;
    }
    // An explicit entry is kept even when it matches the current default, so
    // that the author's choice for this extension survives a later change
    // of the default.
    const nextSettings = { ...current.extensionSettings };
    if (availability === null) {
      delete nextSettings[extensionId];
    } else {
      nextSettings[extensionId] = availability;
    }
    editingCustomization.value = {
      ...current,
      extensionSettings: nextSettings,
      updatedAt: Date.now(),
    };
    scheduleAutoSave();
  };

  const setEditingDefaultExtensionAvailability = (
    availability: DefaultExtensionAvailability
  ): void => {
    const current = editingCustomization.value;
    if (!current) {
      return;
    }
    editingCustomization.value = {
      ...current,
      defaultExtensionAvailability: availability,
      updatedAt: Date.now(),
    };
    scheduleAutoSave();
  };

  const addEditingExtensionSetUrl = (
    url: string,
    extensionIds: string[]
  ): void => {
    const current = editingCustomization.value;
    if (!current) {
      return;
    }
    // Explicit, so a draft whose default is "hidden" still offers what the
    // author just went to the trouble of linking.
    const nextSettings = { ...current.extensionSettings };
    for (const id of extensionIds) {
      nextSettings[id] ??= "available";
    }
    const sets = current.extensionSets ?? [];
    const existing = sets.find((set) => set.url === url);
    const nextSet: CustomizationExtensionSet = {
      url,
      extensionIds: Array.from(
        new Set([...(existing?.extensionIds ?? []), ...extensionIds])
      ),
    };
    editingCustomization.value = {
      ...current,
      extensionSets: existing
        ? sets.map((set) => (set === existing ? nextSet : set))
        : [...sets, nextSet],
      extensionSettings: nextSettings,
      updatedAt: Date.now(),
    };
    scheduleAutoSave();
  };

  const removeEditingExtensionSetUrl = (url: string): void => {
    const current = editingCustomization.value;
    if (!current) {
      return;
    }
    const sets = current.extensionSets ?? [];
    const remaining = sets.filter((set) => set.url !== url);
    const stillLinked = new Set(remaining.flatMap((set) => set.extensionIds));
    const nextSettings = { ...current.extensionSettings };
    const nextDefaults = { ...current.extensionSettingDefaults };
    for (const set of sets) {
      if (set.url !== url) {
        continue;
      }
      for (const id of set.extensionIds) {
        if (!stillLinked.has(id)) {
          delete nextSettings[id];
          delete nextDefaults[id];
        }
      }
    }
    editingCustomization.value = {
      ...current,
      extensionSets: remaining,
      extensionSettings: nextSettings,
      extensionSettingDefaults: nextDefaults,
      updatedAt: Date.now(),
    };
    scheduleAutoSave();
  };

  const getActiveExtensionAvailability = (
    extensionId: string
  ): ExtensionAvailability =>
    getExtensionAvailability(activeCustomization.value, extensionId);

  const setEditingExtensionSettingDefault = (
    extensionId: string,
    key: string,
    value: ExtensionSettingValue
  ): void => {
    const current = editingCustomization.value;
    if (!current) {
      return;
    }
    editingCustomization.value = {
      ...current,
      extensionSettingDefaults: {
        ...current.extensionSettingDefaults,
        [extensionId]: {
          ...current.extensionSettingDefaults[extensionId],
          [key]: value,
        },
      },
      updatedAt: Date.now(),
    };
    scheduleAutoSave();
  };

  const clearEditingExtensionSettingDefault = (
    extensionId: string,
    key: string
  ): void => {
    const current = editingCustomization.value;
    const currentExtensionDefaults =
      current?.extensionSettingDefaults[extensionId];
    if (!current || !currentExtensionDefaults) {
      return;
    }
    const nextExtensionDefaults = { ...currentExtensionDefaults };
    delete nextExtensionDefaults[key];
    editingCustomization.value = {
      ...current,
      extensionSettingDefaults: {
        ...current.extensionSettingDefaults,
        [extensionId]: nextExtensionDefaults,
      },
      updatedAt: Date.now(),
    };
    scheduleAutoSave();
  };

  const getActiveExtensionSettingDefault = (
    extensionId: string,
    key: string
  ): ExtensionSettingValue | undefined =>
    getExtensionSettingDefault(activeCustomization.value, extensionId, key);

  /**
   * Applies one small change to a customization and saves it right away,
   * for changes that point at something already created elsewhere (a proxy,
   * a content library), so the customization must record it now or lose
   * track of it.
   *
   * The draft gets the change too, so a later save of it carries the change
   * instead of dropping it. The write itself starts from the newest saved
   * copy rather than the draft: the draft may hold edits the author hasn't
   * saved yet, and might still discard. For a shared customization that's
   * the server's copy, so the write doesn't undo what someone else saved,
   * and can't hit a save conflict. Their changes aren't in the open draft,
   * so its base stays put and its next save still reports the conflict.
   *
   * The draft and the saved copy share one timestamp, so once the write
   * lands they compare equal and the draft doesn't read as unsaved.
   * Resolves to whether it was saved; a failed write takes the change back
   * off the draft, unless something newer has replaced it there since.
   */
  const saveFieldChange = async (
    customizationId: string,
    change: {
      apply: (
        customization: SeedBibleCustomization,
        updatedAt: number
      ) => SeedBibleCustomization;
      /** Whether `customization` still holds this change. */
      isApplied: (customization: SeedBibleCustomization) => boolean;
      undo: (
        customization: SeedBibleCustomization,
        updatedAt: number
      ) => SeedBibleCustomization;
    },
    label: string
  ): Promise<boolean> => {
    const userId = login.userId.value;
    if (
      !userId ||
      !customizations.value.some((c) => c.id === customizationId)
    ) {
      return false;
    }
    const updatedAt = Date.now();
    const draft = editingCustomization.value;
    if (draft?.id === customizationId) {
      editingCustomization.value = change.apply(draft, updatedAt);
    }
    const written = await queueWrite(async () => {
      const known = customizations.value.find((c) => c.id === customizationId);
      if (!known || login.userId.value !== userId) {
        return false;
      }
      const latest = await fetchSharedCopy(known);
      const saved = latest ?? known;
      const draftWasCurrent =
        draftBaseUpdatedAt !== null && draftBaseUpdatedAt === saved.updatedAt;
      const next = change.apply(saved, updatedAt);
      try {
        const result = await persist(userId, next);
        if (!result.success) {
          console.error(`Failed to save ${label}:`, result.errorCode);
          return false;
        }
      } catch (error) {
        console.error(`Failed to save ${label}:`, error);
        return false;
      }
      customizations.value = customizations.value.map((c) =>
        c.id === customizationId ? next : c
      );
      updateLinkedCopy(userId, next);
      if (
        editingCustomization.value?.id === customizationId &&
        (!next.studioId || draftWasCurrent)
      ) {
        draftBaseUpdatedAt = next.updatedAt;
      }
      // "Use their version" switches to the copy the conflict found, which
      // is now older than this write; it must keep this change too.
      const conflict = saveConflict.value;
      if (conflict?.customizationId === customizationId) {
        saveConflict.value = { ...conflict, theirs: next };
      }
      return true;
    });
    if (!written) {
      const current = editingCustomization.value;
      if (current?.id === customizationId && change.isApplied(current)) {
        editingCustomization.value = change.undo(current, Date.now());
      }
    }
    return written;
  };

  const setExtensionSensitiveProxy = (
    customizationId: string,
    extensionId: string,
    proxyId: string,
    pointer: SensitiveProxyPointer | null
  ): Promise<boolean> => {
    const draft = editingCustomization.value;
    const previous =
      draft?.id === customizationId
        ? (draft.extensionSensitiveProxies[extensionId]?.[proxyId] ?? null)
        : null;
    return saveFieldChange(
      customizationId,
      {
        apply: (customization, updatedAt) =>
          withExtensionSensitiveProxy(
            customization,
            extensionId,
            proxyId,
            pointer,
            updatedAt
          ),
        isApplied: (customization) =>
          (customization.extensionSensitiveProxies[extensionId]?.[proxyId] ??
            null) === pointer,
        undo: (customization, updatedAt) =>
          withExtensionSensitiveProxy(
            customization,
            extensionId,
            proxyId,
            previous,
            updatedAt
          ),
      },
      "a customization's sensitive settings"
    );
  };

  const addExtensionToActiveCustomization = async (
    extensionId: string
  ): Promise<void> => {
    const locator = activeCustomizationLocator.value;
    if (!locator) {
      return;
    }
    const availability = getActiveExtensionAvailability(extensionId);
    if (availability === "hidden") {
      return;
    }
    await adoptPreviousExtensionChoices(locator);
    if (availability === "auto-installed") {
      await extensionPreferences.clearRemovedExtensionId(locator, extensionId);
      return;
    }
    await extensionPreferences.addExtraExtensionId(locator, extensionId);
  };

  const removeExtensionFromActiveCustomization = async (
    extensionId: string
  ): Promise<void> => {
    const locator = activeCustomizationLocator.value;
    if (!locator) {
      return;
    }
    await adoptPreviousExtensionChoices(locator);
    if (getActiveExtensionAvailability(extensionId) === "auto-installed") {
      await extensionPreferences.addRemovedExtensionId(locator, extensionId);
      return;
    }
    await extensionPreferences.removeExtraExtensionId(locator, extensionId);
  };

  const getShareLink = (customization: SeedBibleCustomization): string => {
    // Set only once CasualOS verified the domain, which then always shows
    // this branding, so the link needs nothing more than the domain.
    if (customization.customDomain) {
      return `https://${customization.customDomain}/`;
    }
    const recordName = customizationRecordName(
      customization,
      login.userId.value ?? ""
    );
    return toShareableUrl(
      navigation.linkToBareRoot({
        customization: buildCustomizationLocator(recordName, customization.id),
      })
    ).toString();
  };

  // Mirrors `CustomDomains.customizationRedirect` in `server/customDomains.ts`;
  // the server bundle can't import app code, so a change to one belongs in both.
  const customDomainLinkTarget = async (url: URL): Promise<string | null> => {
    const requested = url.searchParams.get("customization");
    if (!customDomain || requested === null) {
      return null;
    }
    const withoutLink = new URL(url);
    withoutLink.searchParams.delete("customization");
    const ownLocator = customDomain.customization;
    if (requested === ownLocator) {
      return withoutLink.toString();
    }
    const mainSitePage = new URL(
      `${url.pathname}${url.search}${url.hash}`,
      customDomain.mainSiteOrigin
    ).toString();

    const found = await findByLocator(requested, true);
    if (!found) {
      return mainSitePage;
    }
    // A link from before the domain's branding moved into its studio.
    if (found.locator === ownLocator) {
      return withoutLink.toString();
    }
    const hostname = normalizeCustomDomain(found.customization.customDomain);
    if (hostname && (await domainShows(hostname, found.locator))) {
      return `https://${hostname}${withoutLink.pathname}${withoutLink.search}${withoutLink.hash}`;
    }
    return mainSitePage;
  };

  /**
   * Whether CasualOS has `hostname` verified for the studio holding the
   * customization at `locator`, and set to show it. The domain saved on a
   * customization proves nothing by itself: its editors can write anything.
   */
  const domainShows = async (
    hostname: string,
    locator: string
  ): Promise<boolean> => {
    try {
      const domain = await os.getCustomDomain(hostname);
      const config = domain?.appConfig as { customization?: unknown } | null;
      return (
        !!domain &&
        config?.customization === locator &&
        locator.slice(0, locator.lastIndexOf(".")) === domain.studioId
      );
    } catch (error) {
      console.error("Custom domain lookup failed:", hostname, error);
      return false;
    }
  };

  const getAnalytics = async (
    customization: SeedBibleCustomization,
    days: CustomizationAnalyticsRange
  ): Promise<CustomizationAnalytics> => {
    const userId = login.userId.value;
    const sessionKey = os.sessionKey.peek();
    if (!userId || !sessionKey) {
      throw new CustomizationAnalyticsError("not_logged_in");
    }
    // The site's own server holds the analytics key. The native apps have no
    // server of their own, so they ask the public site's.
    const url = toShareableUrl(
      new URL("/api/customization-analytics", window.location.href)
    );
    let body: unknown;
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${sessionKey}`,
        },
        body: JSON.stringify({
          recordName: customizationRecordName(customization, userId),
          id: customization.id,
          movedFromRecordName: customization.studioId
            ? customization.movedFromRecordName
            : undefined,
          days,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        }),
      });
      body = await response.json();
    } catch {
      throw new CustomizationAnalyticsError("network_error");
    }
    const result = body as
      | { success: true; analytics: CustomizationAnalytics }
      | { success: false; errorCode?: CustomizationAnalyticsErrorCode }
      | null;
    if (result?.success === true) {
      return { ...result.analytics, daily: result.analytics.daily ?? [] };
    }
    throw new CustomizationAnalyticsError(
      result?.errorCode ?? "upstream_error"
    );
  };

  const getStudioRole = (
    customization: SeedBibleCustomization
  ): StudioRole | null =>
    customization.studioId
      ? (studioRoles.value[customization.studioId] ?? null)
      : null;

  /**
   * A copy of one of the owner's files in the studio's record, so it stops
   * depending on the owner's account. A file kept somewhere else, or one
   * that can't be copied, keeps its URL: it still shows, it just stays
   * where it was.
   */
  const copyFileToStudio = async (
    url: string,
    userId: string,
    studioId: string
  ): Promise<string> => {
    try {
      if ((await os.getFileRecordName(url)) !== userId) {
        return url;
      }
      const blob = await os.readFile(url);
      if (!blob) {
        return url;
      }
      const copied = await os.recordFile(studioId, blob, {
        mimeType: blob.type || undefined,
        marker: CUSTOMIZATION_MARKER,
      });
      return copied.url;
    } catch (error) {
      console.warn("Couldn't copy a customization file to its studio:", error);
      return url;
    }
  };

  /** Studios made by shares that failed afterwards, by customization ID. */
  const studiosFromFailedShares = new Map<string, string>();

  const shareWithOthers = async (
    id: string
  ): Promise<SeedBibleCustomization> => {
    const userId = login.userId.value;
    if (!userId) {
      throw new CustomizationSharingError(
        "not_logged_in",
        "Sign in to share a customization."
      );
    }
    // Pending edits land first, so the copy that moves has them.
    if (editingCustomization.value?.id === id) {
      await saveEditingCustomization();
    }
    return queueWrite(async () => {
      const existing = customizations.value.find((c) => c.id === id);
      if (!existing) {
        throw new CustomizationSharingError(
          "not_found",
          "That customization isn't loaded."
        );
      }
      if (existing.studioId) {
        return existing;
      }

      // CasualOS can't delete a studio, so one left by a failed attempt is
      // used again rather than making another each time.
      let studioId = studiosFromFailedShares.get(id);
      if (!studioId) {
        const studio = await os.createStudio(existing.name);
        if (!studio.success) {
          throw new CustomizationSharingError(
            studio.errorCode,
            `Couldn't create a studio: ${studio.errorMessage}`
          );
        }
        studioId = studio.studioId;
        studiosFromFailedShares.set(id, studioId);
      }
      const intoStudio = studioId;

      // A Set: a theme can reuse the default logo's file.
      const fileUrls = new Set([
        ...(existing.logoUrl ? [existing.logoUrl] : []),
        ...existing.variants.flatMap((v) => (v.logoUrl ? [v.logoUrl] : [])),
        ...Object.values(existing.icons ?? {}),
        ...Object.values(existing.appIcons?.files ?? {}),
      ]);
      await Promise.all(
        [...fileUrls].map(async (url) => {
          copiedFileUrls.set(
            url,
            await copyFileToStudio(url, userId, intoStudio)
          );
        })
      );
      const moved: SeedBibleCustomization = {
        ...withFileUrls(existing, (url) => copiedFileUrls.get(url) ?? url),
        studioId,
        movedFromRecordName: userId,
        updatedAt: Date.now(),
      };

      const written = await os.recordData(studioId, id, moved, {
        marker: CUSTOMIZATION_MARKER,
      });
      if (!written.success) {
        throw new CustomizationSharingError(
          String(written.errorCode),
          "Couldn't save the customization to its studio."
        );
      }
      // Replacing the owner's copy with a note both stops it being listed as
      // theirs and lets links shared before the move find the studio's copy.
      const note = await os.recordData(
        userId,
        id,
        { movedTo: { recordName: studioId, id } },
        { marker: MOVED_CUSTOMIZATION_MARKER }
      );
      if (!note.success) {
        // Without the note both copies would load; keep only the original.
        await os.eraseData(studioId, id).catch(() => undefined);
        throw new CustomizationSharingError(
          String(note.errorCode),
          "Couldn't move the customization to its studio."
        );
      }
      studiosFromFailedShares.delete(id);

      const oldLocator = buildCustomizationLocator(userId, id);
      customizations.value = customizations.value.map((c) =>
        c.id === id ? moved : c
      );
      studioRoles.value = { ...studioRoles.value, [studioId]: "admin" };
      const draft = editingCustomization.value;
      if (draft?.id === id) {
        // Edits made while the share ran stay in the draft.
        editingCustomization.value = {
          ...rehomedAfterShare(draft),
          updatedAt: moved.updatedAt,
        };
        draftBaseUpdatedAt = moved.updatedAt;
      }
      if (linkedCustomizationLocator.value === oldLocator) {
        linkedCustomization.value = moved;
        linkedCustomizationLocator.value = buildCustomizationLocator(
          studioId,
          id
        );
      }
      return moved;
    });
  };

  const requireStudioId = (customization: SeedBibleCustomization): string => {
    if (!customization.studioId) {
      throw new CustomizationSharingError(
        "not_shared",
        "Only a shared customization has members."
      );
    }
    return customization.studioId;
  };

  const listMembers = async (
    customization: SeedBibleCustomization
  ): Promise<StudioMember[]> => {
    const result = await os.listStudioMembers(requireStudioId(customization));
    if (!result.success) {
      throw new CustomizationSharingError(
        result.errorCode,
        result.errorMessage
      );
    }
    return result.members;
  };

  const addMember = async (
    customization: SeedBibleCustomization,
    userId: string,
    role: StudioRole
  ): Promise<void> => {
    const result = await os.addStudioMemberById(
      requireStudioId(customization),
      userId,
      role
    );
    if (!result.success) {
      throw new CustomizationSharingError(
        result.errorCode,
        result.errorMessage
      );
    }
  };

  const removeMember = async (
    customization: SeedBibleCustomization,
    userId: string
  ): Promise<void> => {
    const result = await os.removeStudioMember(
      requireStudioId(customization),
      userId
    );
    if (!result.success) {
      throw new CustomizationSharingError(
        result.errorCode,
        result.errorMessage
      );
    }
  };

  const selectActiveVariant = async (variantId: string): Promise<void> => {
    const locator = activeCustomizationLocator.value;
    if (!locator) {
      return;
    }
    await variantSelections.selectVariant(locator, variantId);
  };

  return {
    customizations,
    isLoading,
    studioRoles,
    getStudioRole,
    saveConflict,
    editsDroppedAfterClose,
    resolveSaveConflict,
    draftReplacedCount,
    shareWithOthers,
    listMembers,
    addMember,
    removeMember,
    activeCustomization,
    activeCustomizationLocator,
    activeVariant,
    canFollowSystemScheme,
    isFollowingSystemScheme,
    activeThemeOverrides,
    activeHighlightOverrides,
    activeResolvedTheme,
    activeLogoUrl,
    activeSchemeLogoUrls,
    activeSchemeLogoBackdrops,
    resolveVariantBaseTheme,
    getPreviewVariant,
    resolveEditingVariantTheme,
    activeExtensionIds,
    activeExtensionSetUrls,
    linkedCustomization,
    initialCustomizationLoadPromise,
    initialCustomizationLoadSettled,
    activeCustomizationPending,
    getInitialCustomizationSeed,
    editingCustomization,
    editingVariantId,
    load,
    loadByLocator,
    findLoadedCustomization,
    create,
    startEditing,
    stopEditing,
    discardEditingCustomization,
    hasUnsavedChanges,
    saveEditingCustomization,
    remove,
    uploadLogo,
    uploadIcon,
    removeEditingIcon,
    activeIcons,
    getShareLink,
    customDomainLinkTarget,
    getAnalytics,
    updateEditingName,
    updateEditingDefaultTranslationId,
    updateEditingWebsiteUrl,
    updateEditingAbout,
    updateEditingTodayLayout,
    setEditingContentRecordName,
    removeEditingLogo,
    updateEditingCustomDomain,
    addEditingVariant,
    applyPresetToEditingVariant,
    renameEditingVariant,
    setEditingVariantColor,
    setEditingVariantFont,
    setEditingVariantHighlightColor,
    resetEditingVariantField,
    resetEditingVariantHighlightColor,
    previewEditingVariantColor,
    clearPreviewEditingVariantColor,
    previewEditingVariantHighlightColor,
    clearPreviewEditingVariantHighlightField,
    setEditingDefaultVariant,
    removeEditingVariant,
    selectActiveVariant,
    setEditingExtensionAvailability,
    setEditingDefaultExtensionAvailability,
    addEditingExtensionSetUrl,
    removeEditingExtensionSetUrl,
    getActiveExtensionAvailability,
    setEditingExtensionSettingDefault,
    clearEditingExtensionSettingDefault,
    getActiveExtensionSettingDefault,
    setExtensionSensitiveProxy,
    addExtensionToActiveCustomization,
    removeExtensionFromActiveCustomization,
  };
}
