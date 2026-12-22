import * as z from "zod/v4";
import { todayLayoutSchema, type TodayLayout } from "./todayLayout";
import { parseTypedUrl } from "./typedUrl";
import { CSS_NAMED_COLORS } from "./cssNamedColors";
import type { ExtensionSettingValue } from "./ExtensionManager";
import type { AppIcons } from "../app/brandingIcons";
import {
  sensitiveProxyPointerSchema,
  type SensitiveProxyPointer,
} from "./ExtensionSensitiveSettings";
import {
  DARK_THEME,
  filterValidColorOverrides,
  filterValidFontFamilyOverrides,
  LIGHT_THEME,
  LIGHT_THEME_FONT_DEFAULTS,
  type HighlightOverrides,
  type ThemeColorKey,
  type ThemeFontFamilyKey,
  type ThemeOverrides,
} from "./ThemeManager";

/**
 * What a customization is: its stored shape, how a stored record is read,
 * and the theme fields, icons and colors it can set. Kept apart from
 * `CustomizationsManager` (which re-exports all of it) with no signals or
 * app configuration, so code outside the app — the Seed Bible MCP worker —
 * reads and writes customizations by exactly these rules.
 */
export const CUSTOMIZATION_MARKER = "publicRead:seedBibleCustomization";

/** How a customization is named in links and app configs: `recordName.id`. */
export function buildCustomizationLocator(
  recordName: string,
  id: string
): string {
  return `${recordName}.${id}`;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean;
  const num = parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function rgbToHex([r, g, b]: [number, number, number]): string {
  return (
    "#" +
    [r, g, b]
      .map((c) =>
        Math.round(Math.min(255, Math.max(0, c)))
          .toString(16)
          .padStart(2, "0")
      )
      .join("")
  );
}

function rgbToHsl([r, g, b]: [number, number, number]): [
  number,
  number,
  number,
] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) {
    return [0, 0, l];
  }
  const s = d / (1 - Math.abs(2 * l - 1));
  let h: number;
  if (max === rn) {
    h = ((gn - bn) / d) % 6;
  } else if (max === gn) {
    h = (bn - rn) / d + 2;
  } else {
    h = (rn - gn) / d + 4;
  }
  h *= 60;
  if (h < 0) {
    h += 360;
  }
  return [h, s, l];
}

function hslToRgb([h, s, l]: [number, number, number]): [
  number,
  number,
  number,
] {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r1, g1, b1] =
    h < 60
      ? [c, x, 0]
      : h < 120
        ? [x, c, 0]
        : h < 180
          ? [0, c, x]
          : h < 240
            ? [0, x, c]
            : h < 300
              ? [x, 0, c]
              : [c, 0, x];
  return [(r1 + m) * 255, (g1 + m) * 255, (b1 + m) * 255];
}

/** Lightens a hex color toward white by `amount` (0-1) of its remaining headroom. */
export function lightenColor(hex: string, amount: number): string {
  const [h, s, l] = rgbToHsl(hexToRgb(hex));
  return rgbToHex(hslToRgb([h, s, l + (1 - l) * amount]));
}

/** Darkens a hex color toward black by `amount` (0-1) of its lightness. */
export function darkenColor(hex: string, amount: number): string {
  const [h, s, l] = rgbToHsl(hexToRgb(hex));
  return rgbToHex(hslToRgb([h, s, l * (1 - amount)]));
}

/** A 3- or 6-digit hex color, the form colors are measured and shaded in. */
export function isHexColor(value: unknown): value is string {
  return (
    typeof value === "string" && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value)
  );
}

function parseCssNumber(raw: string, percentOf: number): number | null {
  const match = /^(-?[0-9.]+)(%?)$/.exec(raw);
  if (!match) return null;
  const n = Number(match[1]);
  if (!Number.isFinite(n)) return null;
  return match[2] ? (n / 100) * percentOf : n;
}

/**
 * `value` as a 6-digit hex color, when it's an opaque color: hex (with no
 * see-through alpha), `rgb()`/`hsl()` (alpha 1 or none) or a CSS color name.
 * Null for anything that takes part of its color from what's behind or
 * around it (`transparent`, `inherit`, `currentColor`, partial alpha), which
 * can't be measured on its own.
 */
export function toHexColor(value: string | null | undefined): string | null {
  if (!value) return null;
  const v = value.trim().toLowerCase();
  if (isHexColor(v)) return rgbToHex(hexToRgb(v));
  const hexAlpha = /^#([0-9a-f]{3})f$|^#([0-9a-f]{6})ff$/.exec(v);
  if (hexAlpha) return rgbToHex(hexToRgb(`#${hexAlpha[1] ?? hexAlpha[2]}`));
  const named = CSS_NAMED_COLORS[v];
  if (named) return named;
  const fn = /^(rgba?|hsla?)\((.*)\)$/.exec(v);
  if (!fn) return null;
  const parts = fn[2]!
    .replace(/\s*\/\s*/, " / ")
    .split(/[\s,]+/)
    .filter((p) => p && p !== "/");
  if (parts.length !== 3 && parts.length !== 4) return null;
  if (parts.length === 4 && parseCssNumber(parts[3]!, 1) !== 1) return null;
  if (fn[1]!.startsWith("rgb")) {
    const rgb = parts.slice(0, 3).map((p) => parseCssNumber(p, 255));
    if (rgb.some((c) => c === null)) return null;
    return rgbToHex(rgb as [number, number, number]);
  }
  const h = parseCssNumber(parts[0]!.replace(/deg$/, ""), 360);
  const sat = parseCssNumber(parts[1]!, 1);
  const light = parseCssNumber(parts[2]!, 1);
  if (h === null || sat === null || light === null) return null;
  return rgbToHex(
    hslToRgb([
      ((h % 360) + 360) % 360,
      Math.min(1, Math.max(0, sat)),
      Math.min(1, Math.max(0, light)),
    ])
  );
}

export const SECONDARY_LIGHTEN_AMOUNT = 0.35;
export const TERTIARY_LIGHTEN_AMOUNT = 0.55;

/** Linearizes one sRGB channel (0-255) per the WCAG relative-luminance formula. */
function srgbChannelToLinear(channel: number): number {
  const c = channel / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** WCAG relative luminance (0-1) of a hex color. */
function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  );
}

/** The logo to show while `variant` is the theme in effect: its own, else the customization's default one. */
export function getCustomizationLogoUrl(
  customization: Pick<SeedBibleCustomization, "logoUrl">,
  variant: Pick<CustomizationThemeVariant, "logoUrl"> | null | undefined
): string | null {
  return variant?.logoUrl || customization.logoUrl || null;
}

/**
 * WCAG contrast ratio between two colors, from 1 (identical) to 21 (black on
 * white) — https://www.w3.org/TR/WCAG21/#contrast-minimum. Symmetric: the
 * argument order doesn't matter.
 */
export function getContrastRatio(hexA: string, hexB: string): number {
  const luminanceA = relativeLuminance(hexA);
  const luminanceB = relativeLuminance(hexB);
  const lighter = Math.max(luminanceA, luminanceB);
  const darker = Math.min(luminanceA, luminanceB);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * WCAG AA's minimum contrast ratio for normal-sized text. Below this, text
 * is considered hard to read against its background.
 */
export const MIN_READABLE_CONTRAST_RATIO = 4.5;

/** The hex color `amount` (0-1) of the way from `from` to `to`. */
export function mixColors(from: string, to: string, amount: number): string {
  const a = hexToRgb(from);
  const b = hexToRgb(to);
  return rgbToHex([
    a[0] + (b[0] - a[0]) * amount,
    a[1] + (b[1] - a[1]) * amount,
    a[2] + (b[2] - a[2]) * amount,
  ]);
}

/**
 * The hex `color` as text on `background`, moved toward the theme's own
 * `text` color only as far as it takes to reach
 * {@link MIN_READABLE_CONTRAST_RATIO}. A theme's accent is often picked for
 * buttons, and is too pale to read as words.
 */
export function getReadableTextColor(
  color: string,
  text: string,
  background: string
): string {
  for (let step = 0; step < 10; step++) {
    const mixed = mixColors(color, text, step / 10);
    if (getContrastRatio(mixed, background) >= MIN_READABLE_CONTRAST_RATIO) {
      return mixed;
    }
  }
  return text;
}

// Darkest-last reds for light backgrounds, then lightest-last for dark ones,
// so the first readable pick is the most saturated red that still reads.
const WORDS_OF_JESUS_RED_CANDIDATES = [
  "#c00",
  "#b00",
  "#a00",
  "#900",
  "#800",
  "#700",
  "#ff8080",
  "#ffa0a0",
  "#ffc0c0",
  "#ffe0e0",
];

/**
 * A red for words of Jesus that stays readable on `background` (a hex color),
 * or `undefined` if `background` isn't a hex color. When no red reaches
 * {@link MIN_READABLE_CONTRAST_RATIO} (a mid-tone background), returns the
 * highest-contrast one.
 */
export function getReadableWordsOfJesusColor(
  background: string
): string | undefined {
  if (!/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.test(background)) {
    return undefined;
  }
  const readable = WORDS_OF_JESUS_RED_CANDIDATES.find(
    (red) => getContrastRatio(red, background) >= MIN_READABLE_CONTRAST_RATIO
  );
  if (readable) {
    return readable;
  }
  return WORDS_OF_JESUS_RED_CANDIDATES.reduce((best, red) =>
    getContrastRatio(red, background) > getContrastRatio(best, background)
      ? red
      : best
  );
}

export interface CustomizationContrastPair {
  /** The text/foreground color field. */
  foreground: ThemeColorKey;
  /** The field it's expected to be read against. */
  background: ThemeColorKey;
  /** Human-readable description of the pair, e.g. for a warning tooltip. */
  label: string;
}

/**
 * Every foreground/background color pair in a theme that's meant to hold
 * readable text — e.g. `primaryFontColor` text drawn on a `primaryColor`
 * surface. Used to warn when a customization's colors don't leave enough
 * contrast to stay readable. Deliberately excludes fields with no natural
 * reading pair (`dividerColor`, `selectedVerseTextDecorationColor`) — those
 * aren't backgrounds text sits on top of. A foreground can appear in more
 * than one pair; the first is the one it's mainly read against.
 */
export const CUSTOMIZATION_CONTRAST_PAIRS: CustomizationContrastPair[] = [
  {
    foreground: "primaryFontColor",
    background: "primaryColor",
    label: "Primary text on primary",
  },
  {
    foreground: "secondaryFontColor",
    background: "secondaryColor",
    label: "Secondary text on secondary",
  },
  // The selected tab draws its label in the primary color on the secondary.
  {
    foreground: "primaryColor",
    background: "secondaryColor",
    label: "Primary on secondary (selected tabs)",
  },
  {
    foreground: "dangerFontColor",
    background: "dangerColor",
    label: "Danger text on danger",
  },
  {
    foreground: "dangerColor",
    background: "readerBackground",
    label: "Danger on reader background",
  },
  {
    foreground: "fontColor",
    background: "background",
    label: "Text on app background",
  },
  {
    foreground: "fontColor",
    background: "secondaryColor",
    label: "Text on secondary (toolbar buttons and menus)",
  },
  {
    foreground: "fontColor",
    background: "tertiaryColor",
    label: "Text on tertiary (banners)",
  },
  {
    foreground: "linkColor",
    background: "readerBackground",
    label: "Link on reader background",
  },
  {
    foreground: "linkVisitedColor",
    background: "readerBackground",
    label: "Visited link on reader background",
  },
  {
    foreground: "readerFontColor",
    background: "readerBackground",
    label: "Reader text on reader background",
  },
  {
    foreground: "bookTitleFontColor",
    background: "readerBackground",
    label: "Book title on reader background",
  },
  {
    foreground: "chapterHeadingFontColor",
    background: "readerBackground",
    label: "Chapter heading on reader background",
  },
  {
    foreground: "verseFontColor",
    background: "readerBackground",
    label: "Verse text on reader background",
  },
  {
    foreground: "hebrewSubtitleFontColor",
    background: "readerBackground",
    label: "Hebrew subtitle on reader background",
  },
  {
    foreground: "sidebarFontColor",
    background: "sidebarBackground",
    label: "Sidebar text on sidebar background",
  },
  {
    foreground: "readerToolbarFontColor",
    background: "readerToolbarBackground",
    label: "Reader toolbar text on reader toolbar background",
  },
  {
    foreground: "readerToolbarFloatingButtonFontColor",
    background: "readerToolbarFloatingButtonBackground",
    label: "Floating button text on floating button background",
  },
];

export interface ContrastIssue {
  /** The pair's text color: a theme color key, or `highlightColors.<id>.<field>`. */
  foreground: string;
  /** The pair's background color, named the same way. */
  background: string;
  label: string;
  foregroundColor: string;
  backgroundColor: string;
  ratio: number;
}

interface ContrastTheme {
  variables: Partial<Record<ThemeColorKey, string | null>>;
  highlightColors?: Record<
    string,
    { color?: string; fontColor?: string; wordsOfJesusFontColor?: string }
  >;
}

interface ContrastPair {
  foreground: string;
  background: string;
  label: string;
  foregroundColor: string | null | undefined;
  backgroundColor: string | null | undefined;
}

/** Every pair in `theme` meant to hold text, with the colors it has for each. */
function contrastPairs(theme: ContrastTheme): ContrastPair[] {
  const pairs: ContrastPair[] = CUSTOMIZATION_CONTRAST_PAIRS.map((p) => ({
    foreground: p.foreground,
    background: p.background,
    label: p.label,
    foregroundColor: theme.variables[p.foreground],
    backgroundColor: theme.variables[p.background],
  }));
  for (const [id, h] of Object.entries(theme.highlightColors ?? {})) {
    const name = id.charAt(0).toUpperCase() + id.slice(1);
    pairs.push(
      {
        foreground: `highlightColors.${id}.fontColor`,
        background: `highlightColors.${id}.color`,
        label: `${name} highlight text`,
        foregroundColor: h.fontColor,
        backgroundColor: h.color,
      },
      {
        foreground: `highlightColors.${id}.wordsOfJesusFontColor`,
        background: `highlightColors.${id}.color`,
        label: `${name} highlight words of Jesus`,
        foregroundColor: h.wordsOfJesusFontColor,
        backgroundColor: h.color,
      }
    );
  }
  return pairs;
}

/**
 * The pairs of `theme` that are its own to answer for: with `base` (the
 * theme it's built on), only those with a color that differs from the
 * base's. A pair that's all the base's colors is how Seed Bible itself
 * looks, not something the theme's maker can be asked to fix.
 */
function ownPairs(theme: ContrastTheme, base?: ContrastTheme): ContrastPair[] {
  const pairs = contrastPairs(theme);
  if (!base) return pairs;
  const baseColors = new Map(
    contrastPairs(base).flatMap((p) => [
      [p.foreground, p.foregroundColor],
      [p.background, p.backgroundColor],
    ])
  );
  const same = (key: string, color: string | null | undefined) => {
    const was = baseColors.get(key);
    return (
      color === was ||
      (toHexColor(color) !== null && toHexColor(color) === toHexColor(was))
    );
  };
  return pairs.filter(
    (p) =>
      !same(p.foreground, p.foregroundColor) ||
      !same(p.background, p.backgroundColor)
  );
}

/**
 * Every pair in `theme` meant to hold text — {@link CUSTOMIZATION_CONTRAST_PAIRS}
 * and each highlight's text and words of Jesus on its background — whose
 * contrast is under {@link MIN_READABLE_CONTRAST_RATIO}, worst first. With
 * `base`, pairs whose colors are all the base's own are left out. Colors are
 * measured in any opaque form (hex, `rgb()`, `hsl()`, names); see
 * {@link findUnmeasuredContrastPairs} for the ones that can't be.
 */
export function findContrastIssues(
  theme: ContrastTheme,
  base?: ContrastTheme
): ContrastIssue[] {
  const issues: ContrastIssue[] = [];
  for (const pair of ownPairs(theme, base)) {
    const fg = toHexColor(pair.foregroundColor);
    const bg = toHexColor(pair.backgroundColor);
    if (!fg || !bg) continue;
    const ratio = getContrastRatio(fg, bg);
    if (ratio < MIN_READABLE_CONTRAST_RATIO) {
      issues.push({
        foreground: pair.foreground,
        background: pair.background,
        label: pair.label,
        foregroundColor: fg,
        backgroundColor: bg,
        ratio,
      });
    }
  }
  return issues.sort((a, b) => a.ratio - b.ratio);
}

/**
 * The labels of `theme`'s text pairs (its own, with `base`) that
 * {@link findContrastIssues} can't measure, because a color takes part of its
 * look from elsewhere: `transparent`, `inherit`, `currentColor`, or a
 * see-through alpha.
 */
export function findUnmeasuredContrastPairs(
  theme: ContrastTheme,
  base?: ContrastTheme
): string[] {
  return ownPairs(theme, base)
    .filter(
      (p) => !toHexColor(p.foregroundColor) || !toHexColor(p.backgroundColor)
    )
    .map((p) => p.label);
}

/**
 * `color` with its lightness moved just far enough to be readable on
 * `against` (or have it readable on it), keeping its hue: the smallest move
 * that works, lighter or darker, or with `awayOnly` only away from
 * `against` (for a surface, which shouldn't swap light for dark). Null when
 * even black or white of that hue wouldn't reach
 * {@link MIN_READABLE_CONTRAST_RATIO}, which happens against mid-tones.
 */
export function readableShadeAgainst(
  color: string,
  against: string,
  options: { awayOnly?: boolean } = {}
): string | null {
  if (getContrastRatio(color, against) >= MIN_READABLE_CONTRAST_RATIO) {
    return rgbToHex(hexToRgb(color));
  }
  // On a tie, moving away from `against` keeps more of the original look.
  const lighterFirst = relativeLuminance(color) >= relativeLuminance(against);
  const moves = (
    lighterFirst ? [lightenColor, darkenColor] : [darkenColor, lightenColor]
  ).slice(0, options.awayOnly ? 1 : 2);
  for (let step = 1; step <= 20; step++) {
    for (const move of moves) {
      const shade = move(color, step / 20);
      if (getContrastRatio(shade, against) >= MIN_READABLE_CONTRAST_RATIO) {
        return shade;
      }
    }
  }
  return null;
}

/** The theme colors that follow `primaryColor` until they're set by hand. */
export const PRIMARY_FOLLOWER_KEYS = [
  "primaryFontColor",
  "secondaryColor",
  "tertiaryColor",
] as const satisfies readonly ThemeColorKey[];
export type PrimaryFollowerKey = (typeof PRIMARY_FOLLOWER_KEYS)[number];

/** The colors {@link deriveColorsFromPrimary} works the followers out from. */
const PRIMARY_FOLLOWER_INPUTS = [
  "primaryColor",
  "secondaryFontColor",
  "fontColor",
  "background",
] as const satisfies readonly ThemeColorKey[];

type ColorValues = Partial<Record<ThemeColorKey, string | null>>;

const SHADE_STEP = 0.05;
const MAX_SHADE = 0.95;
// Making the primary color readable on the secondary stops a step short of
// the lightest shade, so the tertiary has a lighter one left. Text keeps the
// whole range, since it has to read.
const MAX_SECONDARY_SHADE_FOR_PRIMARY = 0.9;
/**
 * WCAG's minimum for large text and interface parts. When no secondary shade
 * makes the primary color readable on it, one that gets this far is still
 * worth taking over the usual shade.
 */
const MIN_LARGE_TEXT_CONTRAST_RATIO = 3;

function readable(
  foreground: string | null | undefined,
  background: string,
  minimum = MIN_READABLE_CONTRAST_RATIO
) {
  const fg = toHexColor(foreground);
  return !fg || getContrastRatio(fg, background) >= minimum;
}

/**
 * The colors that go with `primary` in a theme on `base` with `overrides`:
 * a text color readable on it, and secondary and tertiary shades of it that
 * the theme's text reads on. On a light background the shades are lighter
 * than `primary`, on a dark one darker. Each starts at the app's usual shade
 * and moves further only as far as it needs to; when no shade lets the text
 * read, it takes the one the text reads best on. When no secondary shade
 * makes `primary` readable on it (the selected tab's label), it takes the one
 * closest to readable if that reaches 3:1, and otherwise the first the text
 * reads on, so the contrast check can flag the primary color. Empty when
 * `primary` isn't a measurable color.
 */
export function deriveColorsFromPrimary(
  primaryColor: string,
  base: ColorValues,
  overrides: ColorValues
): Partial<Record<PrimaryFollowerKey, string>> {
  const primary = toHexColor(primaryColor);
  if (!primary) return {};
  const effective = { ...base, ...overrides };
  const derived: Partial<Record<PrimaryFollowerKey, string>> = {};

  const baseText = base.primaryFontColor;
  if (toHexColor(baseText)) {
    const candidates = [baseText!, "#ffffff", "#111111"];
    derived.primaryFontColor =
      candidates.find((c) => readable(c, primary)) ??
      candidates.reduce((best, c) =>
        getContrastRatio(toHexColor(c)!, primary) >
        getContrastRatio(toHexColor(best)!, primary)
          ? c
          : best
      );
  }

  const background =
    toHexColor(effective.background) ?? toHexColor(base.background);
  const dark =
    !!background &&
    getContrastRatio(background, "#000000") <
      getContrastRatio(background, "#ffffff");
  const shade = (amount: number) =>
    dark ? darkenColor(primary, amount) : lightenColor(primary, amount);
  const amountsBetween = (start: number, end: number) => {
    const amounts: number[] = [];
    for (let a = start; a <= end + 1e-9; a += SHADE_STEP) {
      amounts.push(Math.round(a * 100) / 100);
    }
    return amounts;
  };

  const secondaryAmounts = amountsBetween(SECONDARY_LIGHTEN_AMOUNT, MAX_SHADE);
  const textContrast = (a: number) =>
    Math.min(
      ...[effective.secondaryFontColor, effective.fontColor].map((c) => {
        const hex = toHexColor(c);
        return hex ? getContrastRatio(hex, shade(a)) : Infinity;
      })
    );
  const textReads = secondaryAmounts.filter(
    (a) => textContrast(a) >= MIN_READABLE_CONTRAST_RATIO
  );
  // When no shade lets the text read, the one it reads best on.
  const textBest = secondaryAmounts.reduce((best, a) =>
    textContrast(a) > textContrast(best) ? a : best
  );
  const forPrimary = textReads.filter(
    (a) => a <= MAX_SECONDARY_SHADE_FOR_PRIMARY
  );
  const closest = forPrimary.reduce<number | undefined>(
    (best, a) =>
      best === undefined ||
      getContrastRatio(primary, shade(a)) >
        getContrastRatio(primary, shade(best))
        ? a
        : best,
    undefined
  );
  const secondaryAmount =
    forPrimary.find((a) => readable(primary, shade(a))) ??
    (closest !== undefined &&
    readable(primary, shade(closest), MIN_LARGE_TEXT_CONTRAST_RATIO)
      ? closest
      : undefined) ??
    textReads[0] ??
    textBest;
  derived.secondaryColor = shade(secondaryAmount);

  const tertiaryAmounts = amountsBetween(
    Math.min(
      MAX_SHADE,
      Math.max(
        TERTIARY_LIGHTEN_AMOUNT,
        secondaryAmount + (TERTIARY_LIGHTEN_AMOUNT - SECONDARY_LIGHTEN_AMOUNT)
      )
    ),
    MAX_SHADE
  );
  derived.tertiaryColor = shade(
    tertiaryAmounts.find((a) => readable(effective.fontColor, shade(a))) ??
      tertiaryAmounts[tertiaryAmounts.length - 1]!
  );
  return derived;
}

/**
 * `next` (a theme's color overrides after an edit) with the colors that
 * follow the primary color brought up to date, as the editor does. A
 * follower still "follows" while it has the value worked out for the theme
 * before the edit (or the lighter shade older versions worked out, or none
 * at all); then it gets the value worked out for the theme after it. One set
 * by hand, or in the same edit (`setInEdit`), is left alone.
 *
 * Call it after any color edit or base theme change: it does nothing unless
 * an input of the derivation changed (the primary color, the text colors,
 * the background or the base). A theme with no primary color of its own
 * keeps the base's colors, so removing the primary color also removes the
 * followers still following it. A text color that comes out as the base
 * theme's own is removed rather than stored.
 */
export function followPrimaryColor<T extends ColorValues>(options: {
  previous: ColorValues;
  next: T;
  previousBase: ColorValues;
  base: ColorValues;
  setInEdit?: (key: PrimaryFollowerKey) => boolean;
}): T {
  const { previous, next, previousBase, base, setInEdit } = options;
  const before = { ...previousBase, ...previous };
  const after = { ...base, ...next };
  const changed =
    previousBase !== base ||
    PRIMARY_FOLLOWER_INPUTS.some((key) => before[key] !== after[key]);
  if (!changed) return next;

  const previousPrimary = before.primaryColor;
  const derivedBefore =
    previous.primaryColor && previousPrimary
      ? deriveColorsFromPrimary(previousPrimary, previousBase, previous)
      : {};
  const legacyPrimary = toHexColor(previous.primaryColor);
  const legacy: Partial<Record<PrimaryFollowerKey, string>> = legacyPrimary
    ? {
        secondaryColor: lightenColor(legacyPrimary, SECONDARY_LIGHTEN_AMOUNT),
        tertiaryColor: lightenColor(legacyPrimary, TERTIARY_LIGHTEN_AMOUNT),
      }
    : {};
  const derivedAfter = next.primaryColor
    ? deriveColorsFromPrimary(next.primaryColor, base, next)
    : {};
  if (next.primaryColor && Object.keys(derivedAfter).length === 0) {
    return next;
  }

  const result: T = { ...next };
  for (const key of PRIMARY_FOLLOWER_KEYS) {
    if (setInEdit?.(key)) continue;
    const current = previous[key];
    const follows =
      current === undefined ||
      current === derivedBefore[key] ||
      current === legacy[key];
    if (!follows) continue;
    const value = derivedAfter[key];
    if (
      value === undefined ||
      (key === "primaryFontColor" && value === base.primaryFontColor)
    ) {
      delete result[key];
    } else {
      result[key] = value as T[typeof key];
    }
  }
  return result;
}

const customizationVariantHighlightColorSchema = z.object({
  color: z.string().optional(),
  fontColor: z.string().optional(),
  wordsOfJesusFontColor: z.string().optional(),
});

const customizationVariantSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  /**
   * Id of the built-in preset (an entry in `theme.themes.value`, e.g.
   * "light"/"dark") this theme falls back to for any field not present in
   * `themes`/`highlightColors` below. Defaults to "light" for records
   * persisted before this field existed — harmless, since those records'
   * `themes`/`highlightColors` were always fully populated at creation
   * time, so there's nothing left for a base theme to fill in.
   */
  baseTheme: z.string().min(1).default("light"),
  /**
   * Color/font overrides explicitly set by the user, keyed by
   * `ThemeColorKey`/`ThemeFontFamilyKey`. A key's absence means "inherit
   * `baseTheme`'s value", not "no value" — see `buildBibleThemeFromCustomizationTheme`.
   */
  themes: z.record(z.string(), z.string()),
  /**
   * Per-highlight-id color overrides, in the same shape as `ThemeManager`'s
   * own `HighlightOverrides` — keyed by highlight id (e.g. "yellow"), each
   * entry a partial `{ color, fontColor, wordsOfJesusFontColor }` patch. A
   * highlight id (or one of its fields) absent here also means "inherit
   * from `baseTheme`."
   */
  highlightColors: z
    .record(z.string(), customizationVariantHighlightColorSchema)
    .default({}),
  // A bad saved address drops just this theme's logo, not the theme.
  logoUrl: z.url().max(1024).optional().nullable().catch(undefined),
  createdAt: z.number(),
  updatedAt: z.number(),
});

/**
 * How a customization treats one extension from the app's known catalog
 * while it's active:
 * - `available`: shown in Settings → Extensions; the viewer may install/uninstall it
 *   themselves, same as outside any customization.
 * - `auto-installed`: force-installed with no prompt while the
 *   customization is active; shown but can't be uninstalled from there.
 * - `hidden`: never offered in Settings → Extensions while the
 *   customization is active. If it's still installed anyway (e.g. as another
 *   extension's dependency) it's listed under Installed and can still be uninstalled.
 */
export const EXTENSION_AVAILABILITY_VALUES = [
  "available",
  "auto-installed",
  "hidden",
] as const;
export type ExtensionAvailability =
  (typeof EXTENSION_AVAILABILITY_VALUES)[number];
const extensionAvailabilitySchema = z.enum(EXTENSION_AVAILABILITY_VALUES);

/**
 * The availabilities a customization may apply to every extension it has no
 * explicit entry for. `auto-installed` is deliberately excluded: it installs
 * with no prompt, so it must only ever follow an author's review of that one
 * extension, never reach one added to the catalog after they last looked.
 * The one exception is the starting entries in
 * `NEW_CUSTOMIZATION_EXTENSION_SETTINGS`: those are reviewed by the Seed Bible
 * team, name specific first-party extensions, and never reach anything added
 * to the catalog later.
 */
export const DEFAULT_EXTENSION_AVAILABILITY_VALUES = [
  "available",
  "hidden",
] as const;
export type DefaultExtensionAvailability =
  (typeof DEFAULT_EXTENSION_AVAILABILITY_VALUES)[number];

/**
 * The per-extension availability a newly created customization starts with,
 * chosen by the Seed Bible team. Only list first-party extensions here, since
 * an `auto-installed` entry installs for every viewer before the author has
 * reviewed it. The author can change any of these afterwards.
 */
export const NEW_CUSTOMIZATION_EXTENSION_SETTINGS: Readonly<
  Record<string, ExtensionAvailability>
> = {
  "example-extension": "hidden",
  ext_audioReader: "auto-installed",
};

function pickSchemeDefault(
  variants: readonly { id: string; baseTheme: string }[],
  baseTheme: string,
  current: string | undefined,
  legacyDefaultId: string
): string | undefined {
  const ofScheme = variants.filter((v) => v.baseTheme === baseTheme);
  if (ofScheme.some((v) => v.id === current)) {
    return current;
  }
  return (ofScheme.find((v) => v.id === legacyDefaultId) ?? ofScheme[0])?.id;
}

export function fillSchemeDefaults<
  T extends {
    variants: readonly { id: string; baseTheme: string }[];
    defaultVariantId: string;
    defaultLightVariantId?: string;
    defaultDarkVariantId?: string;
  },
>(customization: T): T {
  const defaultLightVariantId = pickSchemeDefault(
    customization.variants,
    LIGHT_THEME.id,
    customization.defaultLightVariantId,
    customization.defaultVariantId
  );
  const defaultDarkVariantId = pickSchemeDefault(
    customization.variants,
    DARK_THEME.id,
    customization.defaultDarkVariantId,
    customization.defaultVariantId
  );
  const fallback = customization.variants.find(
    (v) => v.id === customization.defaultVariantId
  );
  const fallbackOfItsKind =
    fallback?.baseTheme === LIGHT_THEME.id
      ? defaultLightVariantId
      : fallback?.baseTheme === DARK_THEME.id
        ? defaultDarkVariantId
        : fallback?.id;
  return {
    ...customization,
    defaultLightVariantId,
    defaultDarkVariantId,
    defaultVariantId:
      fallbackOfItsKind ??
      defaultLightVariantId ??
      defaultDarkVariantId ??
      customization.variants[0]!.id,
  };
}

/**
 * App icons a customization can replace with its own SVG. Each is the icon
 * of one navigation entry, wherever that entry appears (toolbar, mobile tab
 * bar, More menu, sidebar header).
 */
export const CUSTOMIZATION_ICON_IDS = [
  "books",
  "search",
  "today",
  "share",
  "chat",
  "discover",
] as const;
export type CustomizationIconId = (typeof CUSTOMIZATION_ICON_IDS)[number];
/** Uploaded SVG URL per icon id. An id with no entry keeps the app's own icon. */
export type CustomizationIcons = Partial<Record<CustomizationIconId, string>>;

export const MAX_CUSTOM_ICON_BYTES = 256 * 1024;

export const SVG_MIME_TYPE = "image/svg+xml";

/**
 * Whether `file` is an SVG. Some Windows setups and Android file pickers
 * report no type for `.svg` files, so an untyped file is judged by its name.
 */
function isSvgFile(file: File): boolean {
  if (file.type) {
    return file.type === SVG_MIME_TYPE;
  }
  return file.name.toLowerCase().endsWith(".svg");
}

/** Why a file can't be used as a custom icon, or null when it can. */
export function getCustomIconFileProblem(
  file: File
): "not-svg" | "too-large" | null {
  if (!isSvgFile(file)) {
    return "not-svg";
  }
  if (file.size > MAX_CUSTOM_ICON_BYTES) {
    return "too-large";
  }
  return null;
}

export function isCustomizationIconId(id: string): id is CustomizationIconId {
  return (CUSTOMIZATION_ICON_IDS as readonly string[]).includes(id);
}

const MAX_WEBSITE_URL_LENGTH = 1024;

/** Limits on a customization's About card, shared by the editor and the schema. */
export const BRAND_ABOUT_LIMITS = {
  description: 280,
  links: 6,
  linkLabel: 40,
  phone: 40,
  address: 200,
  officeHours: 200,
  services: 8,
  serviceName: 60,
  serviceTime: 100,
} as const;

const webUrlSchema = z
  .url({ protocol: /^https?$/ })
  .max(MAX_WEBSITE_URL_LENGTH);

const brandAboutLinkSchema = z.object({
  label: z.string().max(BRAND_ABOUT_LIMITS.linkLabel),
  url: webUrlSchema,
});

const brandAboutServiceSchema = z.object({
  name: z.string().max(BRAND_ABOUT_LIMITS.serviceName),
  time: z.string().max(BRAND_ABOUT_LIMITS.serviceTime),
});

// Each part falls back on its own, so one bad value (an old or hand-edited
// record) loses only that part of the card.
const brandAboutSchema = z.object({
  description: z
    .string()
    .max(BRAND_ABOUT_LIMITS.description)
    .optional()
    .catch(undefined),
  links: z
    .array(z.unknown())
    .optional()
    .catch(undefined)
    .transform((links) => {
      const valid = (links ?? []).flatMap((link) => {
        const parsed = brandAboutLinkSchema.safeParse(link);
        return parsed.success ? [parsed.data] : [];
      });
      return valid.length
        ? valid.slice(0, BRAND_ABOUT_LIMITS.links)
        : undefined;
    }),
  email: z.email().optional().catch(undefined),
  phone: z.string().max(BRAND_ABOUT_LIMITS.phone).optional().catch(undefined),
  address: z
    .string()
    .max(BRAND_ABOUT_LIMITS.address)
    .optional()
    .catch(undefined),
  officeHours: z
    .string()
    .max(BRAND_ABOUT_LIMITS.officeHours)
    .optional()
    .catch(undefined),
  services: z
    .array(z.unknown())
    .optional()
    .catch(undefined)
    .transform((services) => {
      const valid = (services ?? []).flatMap((service) => {
        const parsed = brandAboutServiceSchema.safeParse(service);
        return parsed.success ? [parsed.data] : [];
      });
      return valid.length
        ? valid.slice(0, BRAND_ABOUT_LIMITS.services)
        : undefined;
    }),
});

/** Longest ministry name a sample can be prepared for. */
export const MAX_SAMPLE_PREPARED_FOR_LENGTH = 200;

/** Email domains, as the claim check compares them: lowercase, no `@`. */
const emailDomainSchema = z
  .string()
  .max(253)
  .regex(/^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/);

const customizationSampleSchema = z.object({
  preparedFor: z.string().min(1).max(MAX_SAMPLE_PREPARED_FOR_LENGTH),
  domain: emailDomainSchema,
  createdBy: z.string().min(1),
  createdAt: z.number(),
});

/** The email domain `value` names ("Grace.org", "@grace.org"), or null when it isn't one. */
export function parseEmailDomain(value: string): string | null {
  const domain = value.trim().toLowerCase().replace(/^@/, "");
  return emailDomainSchema.safeParse(domain).success ? domain : null;
}

/** Whether `email` is an address at exactly `domain`. */
export function isEmailAtDomain(email: string, domain: string): boolean {
  const at = email.lastIndexOf("@");
  return (
    at > 0 &&
    email
      .slice(at + 1)
      .trim()
      .toLowerCase() === domain
  );
}

export const customizationSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    variants: z.array(customizationVariantSchema).min(1),
    defaultLightVariantId: z.string().min(1).optional(),
    defaultDarkVariantId: z.string().min(1).optional(),
    defaultVariantId: z.string().min(1),
    logoUrl: z.url().max(1024).optional().nullable(),
    // A bad saved address drops just the link, not the whole customization.
    websiteUrl: webUrlSchema.optional().catch(undefined),
    about: brandAboutSchema.optional().catch(undefined),
    /** The Today screen's sections. Absent means Seed Bible's own layout. */
    todayLayout: todayLayoutSchema.optional().catch(undefined),
    /**
     * Uploaded SVG URLs replacing app icons, keyed by `CustomizationIconId`.
     * Keys are left as plain strings so a record carrying an icon id this
     * build doesn't know yet still loads; unknown ids are just ignored.
     * Limited to http(s) since the URL ends up in a CSS `url()`.
     */
    icons: z
      .record(z.string(), z.url({ protocol: /^https?$/ }).max(1024))
      .optional(),
    /**
     * The translation viewers of this customization should start reading in,
     * overriding Seed Bible's own per-language default (see
     * `DEFAULT_TRANSLATIONS_BY_LANGUAGE` in `BibleReadingManager`) the same
     * way `BrandingConfig.defaultTranslationId` does for a whole deployment.
     * Absent means "no override — use Seed Bible's normal default."
     */
    defaultTranslationId: z.string().min(1).optional(),
    /**
     * The CasualOS record holding this customization's content library (see
     * `CustomContentManager`). Its own record rather than the owner's, so a
     * large library doesn't fill the owner's personal record. Absent means
     * the customization has no library.
     */
    contentRecordName: z.string().min(1).optional(),
    /**
     * The branding's own domain (e.g. `bible.church.org`), saved once
     * CasualOS has verified it. Links to the branding from another branding's
     * domain go there. Not trusted by itself, since anyone who can edit the
     * branding can write it: readers check it with CasualOS first. A bad
     * value drops just the domain.
     */
    customDomain: z.string().min(1).max(253).optional().catch(undefined),
    /**
     * Square PNG app icons made from the logo when it was set (see
     * `app/brandingIcons.ts`): the domain's web manifest lists them and the
     * page uses them as its favicon. Only good while `logoUrl` is the logo
     * they name. A bad value drops just the icons.
     */
    appIcons: z
      .object({
        logoUrl: z.string().min(1),
        files: z.record(z.string(), z.string().min(1)),
      })
      .optional()
      .catch(undefined),
    /**
     * The CasualOS studio this customization belongs to. Its record (named
     * after the studio) holds the customization, its files and its proxies,
     * and every member of the studio can edit it. Absent means it lives in
     * the record of the one person who made it.
     */
    studioId: z.string().min(1).optional(),
    /**
     * The record a shared customization lived in before it moved into its
     * studio. Viewers' choices made through the old address are kept under
     * it, so they're still found there.
     */
    movedFromRecordName: z.string().min(1).optional(),
    /** Set while this is a sample made for a ministry; claiming it removes this. */
    sample: customizationSampleSchema.optional().catch(undefined),
    createdAt: z.number(),
    updatedAt: z.number(),
    /**
     * Per-extension availability while this customization is active,
     * keyed by extension id: one built into the app, or one from a set in
     * `extensionSets`. An id with no entry here follows
     * `defaultExtensionAvailability`. Only ever written from the select in
     * CustomizationEditExtensionsView.
     */
    extensionSettings: z
      .record(z.string(), extensionAvailabilitySchema)
      .default({}),
    /**
     * The availability of every extension with no entry in
     * `extensionSettings`, including ones added to the catalog later. Absent
     * (records saved before this existed) means `available`.
     */
    defaultExtensionAvailability: z
      .enum(DEFAULT_EXTENSION_AVAILABILITY_VALUES)
      .optional(),
    /**
     * Links to hosted extension sets (see `ExtensionManager`'s
     * `discoverExtensionSet`) whose extensions this customization offers
     * alongside the built-in ones. Their extensions always run sandboxed, so
     * even an `auto-installed` one asks each viewer to approve its
     * permissions before it runs. Each link keeps the ids of the extensions
     * the author was offered from it, so removing the link can clear what
     * was set for them even when the link no longer loads.
     */
    extensionSets: z
      .array(
        z.object({
          url: z.string(),
          extensionIds: z.array(z.string()).default([]),
        })
      )
      .default([]),
    /**
     * Default values this customization sets for extension settings
     * (`ExtensionMeta.settings`), keyed by extension id then setting name.
     * A viewer's own value (see `ExtensionSettingsManager`) always wins over
     * this; this only fills in for a viewer who hasn't set one themselves.
     * Only ever written from the extension settings editor in
     * `CustomizationEditExtensionsView`.
     */
    extensionSettingDefaults: z
      .record(
        z.string(),
        z.record(z.string(), z.union([z.string(), z.boolean(), z.number()]))
      )
      .default({}),
    /**
     * Where this customization's own values for extension sensitive settings
     * are held, keyed by extension id then `sensitive` entry id. Only the
     * addresses: the values live in proxy records in the owner's record, and
     * a viewer's own values (see `ExtensionSensitiveSettings`) win over them.
     * Only ever written by `setExtensionSensitiveProxy`.
     */
    extensionSensitiveProxies: z
      .record(z.string(), z.record(z.string(), sensitiveProxyPointerSchema))
      .default({}),
  })
  .refine((r) => r.variants.some((v) => v.id === r.defaultVariantId), {
    message: "defaultVariantId must reference an existing variant",
  })
  .transform(fillSchemeDefaults);

export interface CustomizationThemeVariant {
  id: string;
  name: string;
  /**
   * Id of the built-in preset (an entry in `theme.themes.value`) this theme
   * falls back to for any field not present in `themes`/`highlightColors`.
   * See `buildBibleThemeFromCustomizationTheme`.
   */
  baseTheme: string;
  /**
   * Color/font overrides explicitly set by the user, in the same shape as
   * `ThemeManager`'s own `ThemeOverrides`. A key's absence means "inherit
   * `baseTheme`'s value" — this is what makes "has the user overridden
   * this field" a simple presence check rather than something tracked
   * separately.
   */
  themes: ThemeOverrides;
  /** Per-highlight-id color overrides, in the same shape as `ThemeManager`'s own `HighlightOverrides`. Absence follows the same inherit-from-`baseTheme` rule as `themes`. */
  highlightColors: HighlightOverrides;
  /** This theme's own logo, shown instead of the customization's `logoUrl` while it's the theme in effect. Absent or null means it uses that one. */
  logoUrl?: string | null;
  createdAt: number;
  updatedAt: number;
}

/**
 * What makes a customization a sample: one prepared for a ministry before
 * they've asked for it, which someone signing in with an address at
 * `domain` can claim.
 */
export interface CustomizationSample {
  /** The ministry it was made for, as the banner names it. */
  preparedFor: string;
  /** Only an address at this email domain can claim it. */
  domain: string;
  /** The user who made it, taken off its team when it's claimed. */
  createdBy: string;
  createdAt: number;
}

/** A hosted extension set a customization links to. */
export interface CustomizationExtensionSet {
  url: string;
  /** The extensions found at `url` that the author has been offered or has set something for. */
  extensionIds: string[];
}

/** A link on a customization's About card. */
export interface BrandAboutLink {
  /** Empty means the card shows the link's site name instead. */
  label: string;
  url: string;
}

/**
 * A regular gathering on a customization's About card, such as a Sunday
 * service. Both parts are as the brand typed them, so they can say things a
 * fixed schedule can't ("First Sunday of the month, 6 PM").
 */
export interface BrandAboutService {
  /** Empty means the card calls it a service. */
  name: string;
  time: string;
}

/** A customization's About card. Every part is optional; absent parts aren't shown. */
export interface BrandAbout {
  description?: string;
  links?: BrandAboutLink[];
  email?: string;
  /** As the brand typed it. */
  phone?: string;
  address?: string;
  /** As the brand typed it, e.g. "Mon–Fri, 9 AM–5 PM". */
  officeHours?: string;
  services?: BrandAboutService[];
}

export interface SeedBibleCustomization {
  id: string;
  name: string;
  /** Named theme variants (e.g. a "Light" and "Dark" pair) authored for this customization. Always has at least 1 entry. */
  variants: CustomizationThemeVariant[];
  /**
   * Id of the variant a viewer who hasn't picked one gets when the scheme in
   * effect is light: the app theme is Light, or it is System and the device
   * prefers light. Must reference a Light-based variant (`baseTheme` is the
   * light preset). Absent when the customization has no Light-based variant.
   */
  defaultLightVariantId?: string;
  /** Same as `defaultLightVariantId`, for the dark scheme and Dark-based variants. */
  defaultDarkVariantId?: string;
  /**
   * Fallback default, used when the scheme in effect has no per-scheme
   * default (e.g. white-label customizations whose variants are all
   * brand-based). Set directly from the editor for brand-based variants;
   * otherwise kept in step with the light or dark default of the kind it
   * already points at, so older builds, which read only this field, follow
   * the author's latest choice. Must reference an existing variant: older
   * builds require it and skip any customization without it.
   */
  defaultVariantId: string;

  /** The brand's default logo, for every theme that doesn't set its own (`CustomizationThemeVariant.logoUrl`). */
  logoUrl?: string | null;
  /** The organization's own website, which the sidebar logo links to. Absent means the logo isn't a link. */
  websiteUrl?: string;
  /** What the brand says about itself, shown when someone taps its logo and on the About page. Absent means nothing to show. */
  about?: BrandAbout;
  /** Which sections the Today screen shows, in what order, including the church's own. Absent means Seed Bible's default. */
  todayLayout?: TodayLayout;
  /** Uploaded SVG URLs replacing app icons. An id with no entry keeps the app's own icon. */
  icons?: CustomizationIcons;
  /**
   * The translation viewers should start reading in while this
   * customization is active, overriding Seed Bible's per-language default.
   * Absent means no override.
   */
  defaultTranslationId?: string;
  /** The record holding this customization's content library. Absent means it has none. */
  contentRecordName?: string;
  /** Its own verified domain, if it has one. Check it with CasualOS before trusting it. */
  customDomain?: string;
  /** App icons made from the logo. Only good while `logoUrl` is the one they name. */
  appIcons?: AppIcons;
  /** The studio this customization belongs to. Absent means it's in its creator's own record. */
  studioId?: string;
  /** The record a shared customization lived in before it moved into its studio. */
  movedFromRecordName?: string;
  /** Set while this is a sample prepared for a ministry that hasn't claimed it yet. */
  sample?: CustomizationSample;
  createdAt: number;
  updatedAt: number;
  /** Per-extension availability while this customization is active. An id with no entry follows `defaultExtensionAvailability`. */
  extensionSettings: Record<string, ExtensionAvailability>;
  /** Availability of every extension with no entry in `extensionSettings`. Absent means "available". */
  defaultExtensionAvailability?: DefaultExtensionAvailability;
  /** Links to hosted extension sets whose extensions this customization offers, each with the ids it supplied. Absent means none. */
  extensionSets?: CustomizationExtensionSet[];
  /** Per-extension setting defaults while this customization is active. An extension/key with no entry has no default here. */
  extensionSettingDefaults: Record<
    string,
    Record<string, ExtensionSettingValue>
  >;
  /** Per-extension sensitive proxies this customization provides. An extension/entry with none here provides nothing. */
  extensionSensitiveProxies: Record<
    string,
    Record<string, SensitiveProxyPointer>
  >;
}

/**
 * Which default a variant can be: the Light or Dark default by its base
 * theme, or the single fallback `defaultVariantId` for a variant based on
 * anything else (a white-label brand theme).
 */
export type VariantDefaultRole = "light" | "dark" | "fallback";

export const DEFAULT_ROLE_FIELD_MAP: Record<
  VariantDefaultRole,
  "defaultLightVariantId" | "defaultDarkVariantId" | "defaultVariantId"
> = {
  light: "defaultLightVariantId",
  dark: "defaultDarkVariantId",
  fallback: "defaultVariantId",
};

export function getThemeDefaultRole(themeId: string): VariantDefaultRole {
  if (themeId === LIGHT_THEME.id) {
    return "light";
  }
  if (themeId === DARK_THEME.id) {
    return "dark";
  }
  return "fallback";
}

export function getVariantDefaultRole(
  variant: CustomizationThemeVariant
): VariantDefaultRole {
  return getThemeDefaultRole(variant.baseTheme);
}

export function isDefaultVariant(
  record: SeedBibleCustomization,
  variant: CustomizationThemeVariant
): boolean {
  return (
    record[DEFAULT_ROLE_FIELD_MAP[getVariantDefaultRole(variant)]] ===
    variant.id
  );
}

function narrowVariants(
  variants: {
    id: string;
    name: string;
    baseTheme: string;
    themes: Record<string, string>;
    highlightColors: HighlightOverrides;
    createdAt: number;
    updatedAt: number;
  }[]
): CustomizationThemeVariant[] {
  return variants.map((variant) => ({
    ...variant,
    themes: {
      ...filterValidColorOverrides(variant.themes),
      ...filterValidFontFamilyOverrides(variant.themes),
    },
  }));
}

/**
 * A website address as the customization's owner typed it, as the URL to
 * save, or null when it isn't a public http(s) site. A bare word like
 * "church" is rejected rather than read as `https://church/`.
 */
export function parseWebsiteUrl(input: string): string | null {
  const url = parseTypedUrl(input);
  if (
    !url ||
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username ||
    url.password ||
    !url.hostname.includes(".") ||
    url.href.length > MAX_WEBSITE_URL_LENGTH
  ) {
    return null;
  }
  return url.href;
}

/**
 * An email address as the customization's owner typed it, trimmed, or null
 * when it isn't one.
 */
export function parseEmailAddress(input: string): string | null {
  const trimmed = input.trim();
  return z.email().safeParse(trimmed).success ? trimmed : null;
}

/** The About card with its empty parts removed, or undefined when nothing is left. */
export function withoutEmptyAboutParts(
  about: BrandAbout
): BrandAbout | undefined {
  const kept = Object.fromEntries(
    Object.entries(about).filter(([, value]) =>
      Array.isArray(value)
        ? value.length > 0
        : typeof value === "string" && value.trim() !== ""
    )
  ) as BrandAbout;
  return Object.keys(kept).length ? kept : undefined;
}

/** Whether the customization has anything to show on its About card besides the website. */
export function hasBrandAbout(customization: { about?: BrandAbout }): boolean {
  return withoutEmptyAboutParts(customization.about ?? {}) !== undefined;
}

/** Data read from a record or a page, as a customization, or null when it isn't one. */
export function parseCustomization(
  data: unknown
): SeedBibleCustomization | null {
  const parsed = customizationSchema.safeParse(data);
  return parsed.success
    ? { ...parsed.data, variants: narrowVariants(parsed.data.variants) }
    : null;
}

export interface CustomizationColorGroup {
  id: string;
  title: string;
  fields: { key: ThemeColorKey; label: string }[];
}

export const CUSTOMIZATION_COLOR_GROUPS: CustomizationColorGroup[] = [
  {
    id: "brand",
    title: "Brand",
    fields: [
      { key: "primaryColor", label: "Primary" },
      { key: "primaryFontColor", label: "Primary text" },
      { key: "secondaryColor", label: "Secondary" },
      { key: "secondaryFontColor", label: "Secondary text" },
      { key: "tertiaryColor", label: "Tertiary" },
      { key: "linkColor", label: "Link" },
      { key: "linkVisitedColor", label: "Visited link" },
      { key: "dangerColor", label: "Danger" },
      { key: "dangerFontColor", label: "Danger text" },
    ],
  },
  {
    id: "surfaces",
    title: "Surfaces",
    fields: [
      { key: "background", label: "App background" },
      { key: "readerBackground", label: "Reader background" },
      { key: "sidebarBackground", label: "Sidebar background" },
      { key: "readerToolbarBackground", label: "Reader toolbar background" },
      {
        key: "readerToolbarFloatingButtonBackground",
        label: "Floating button background",
      },
      { key: "dividerColor", label: "Divider" },
    ],
  },
  {
    id: "text",
    title: "Text",
    fields: [
      { key: "fontColor", label: "Text" },
      { key: "readerFontColor", label: "Reader text" },
      { key: "sidebarFontColor", label: "Sidebar text" },
      { key: "bookTitleFontColor", label: "Book title" },
      { key: "chapterHeadingFontColor", label: "Chapter heading" },
      { key: "verseFontColor", label: "Verse" },
      { key: "hebrewSubtitleFontColor", label: "Hebrew subtitle" },
      { key: "readerToolbarFontColor", label: "Reader toolbar text" },
      {
        key: "readerToolbarFloatingButtonFontColor",
        label: "Floating button text",
      },
    ],
  },
  {
    id: "selection",
    title: "Verse selection",
    fields: [
      {
        key: "selectedVerseTextDecorationColor",
        label: "Selected verse decoration",
      },
    ],
  },
];

export const CUSTOMIZATION_COLOR_FIELDS: {
  key: ThemeColorKey;
  label: string;
}[] = CUSTOMIZATION_COLOR_GROUPS.flatMap((group) => group.fields);

export interface CustomizationFontField {
  key: ThemeFontFamilyKey;
  label: string;
}

export const CUSTOMIZATION_FONT_FIELDS: CustomizationFontField[] = [
  { key: "fontFamily", label: "Default" },
  { key: "bookTitleFontFamily", label: "Book title" },
  { key: "chapterHeadingFontFamily", label: "Chapter heading" },
  { key: "verseFontFamily", label: "Verse" },
  { key: "hebrewSubtitleFontFamily", label: "Hebrew subtitle" },
];

export interface CustomizationFontPreset {
  name: string;
  value: string;
}

export const CUSTOMIZATION_FONT_PRESETS: CustomizationFontPreset[] = [
  { name: "Newsreader", value: "Newsreader, serif" },
  { name: "System UI", value: "system-ui, sans-serif" },
  { name: "Roboto", value: "Roboto, sans-serif" },
  { name: "Open Sans", value: "Open Sans, sans-serif" },
  { name: "Playfair Display", value: "Playfair Display, serif" },
  { name: "Cormorant Garamond", value: "Cormorant Garamond, serif" },
  { name: "Plus Jakarta Sans", value: "Plus Jakarta Sans, sans-serif" },
];

/**
 * The presets for one font field, with a "Default" entry (that field's
 * value in the Seed Bible Light theme) prepended. "Default" is
 * field-specific — unlike the 7 named presets, which apply the exact same
 * value regardless of which of the 5 fields is being edited — so it can't
 * live in `CUSTOMIZATION_FONT_PRESETS` itself.
 */
export function getFontPresetsForField(
  key: ThemeFontFamilyKey
): CustomizationFontPreset[] {
  return [
    { name: "Default", value: LIGHT_THEME_FONT_DEFAULTS[key] },
    ...CUSTOMIZATION_FONT_PRESETS,
  ];
}
/**
 * Builds a font-family CSS value for a manually-typed Google Font name.
 * Restricted to letters/digits/spaces (real font names never need more)
 * both so the stored CSS value can't be broken and so it's safe to later
 * reuse as a Google Fonts API query parameter with no further escaping.
 */
export function buildCustomFontValue(name: string): string {
  const trimmed = name
    .replace(/[^A-Za-z0-9 ]/g, "")
    .trim()
    .replace(/\s+/g, " ");
  return trimmed ? `${trimmed}, sans-serif` : "";
}
