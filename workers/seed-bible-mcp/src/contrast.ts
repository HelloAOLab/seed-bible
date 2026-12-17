// Text contrast in a branding's themes: each pair of colors meant to hold
// text that falls under WCAG AA's 4.5:1, with the color key to change and a
// readable value for it, so an agent can fix it without looking at the app.
import {
  findContrastIssues,
  getContrastRatio,
  MIN_READABLE_CONTRAST_RATIO,
  readableShadeAgainst,
  type ContrastIssue,
} from "../../../packages/seed-bible/seed-bible/managers/customizationModel";
import {
  applyHighlightOverrides,
  type BibleTheme,
} from "../../../packages/seed-bible/seed-bible/managers/ThemeManager";
import type { StoredVariant } from "./branding";

export interface ContrastWarning {
  /** What the pair is, e.g. "Primary on secondary (selected tabs)". */
  pair: string;
  foreground: { key: string; color: string };
  background: { key: string; color: string };
  /** Rounded down to one decimal, so 4.46 never reads as 4.5. */
  ratio: number;
  /** The color key to change. */
  change: string;
  /** The shade of `change`'s hue nearest its current color that reaches the readable contrast, or null when none does. */
  nearestContrastFixedColor: string | null;
  detail: string;
}

// Shades of the primary color the theme derives: a text color is better
// left alone, since it's read on every surface, not just this one.
const SURFACES = new Set(["secondaryColor", "tertiaryColor"]);

/** How to set `key` with updateCustomBrandingTheme. */
function howToSet(key: string, value: string): string {
  const highlight = /^highlightColors\.([^.]+)\.([^.]+)$/.exec(key);
  return highlight
    ? `highlightColors: { ${highlight[1]}: { ${highlight[2]}: "${value}" } }`
    : `colors: { ${key}: "${value}" }`;
}

function warningFor(issue: ContrastIssue): ContrastWarning {
  const fg = { key: issue.foreground, color: issue.foregroundColor };
  const bg = { key: issue.background, color: issue.backgroundColor };
  // The brand color itself stays put when its own shade can make room.
  const order =
    SURFACES.has(bg.key) || fg.key === "primaryColor" ? [bg, fg] : [fg, bg];
  let change = order[0]!;
  let nearestContrastFixedColor: string | null = null;
  for (const side of order) {
    const other = side === fg ? bg : fg;
    const shade = readableShadeAgainst(side.color, other.color, {
      awayOnly: SURFACES.has(side.key),
    });
    if (shade) {
      change = side;
      nearestContrastFixedColor = shade;
      break;
    }
  }
  const ratio = Math.floor(issue.ratio * 10) / 10;
  const measured = `${issue.label}: ${fg.key} ${fg.color} on ${bg.key} ${bg.color} is ${ratio}:1, under ${MIN_READABLE_CONTRAST_RATIO}:1.`;
  const fix = nearestContrastFixedColor
    ? ` The nearest shade of ${change.key} that reaches ${MIN_READABLE_CONTRAST_RATIO}:1 is ${nearestContrastFixedColor} (${getContrastRatio(nearestContrastFixedColor, (change === fg ? bg : fg).color).toFixed(1)}:1), set with ${howToSet(change.key, nearestContrastFixedColor)}.`
    : ` No shade of either color reaches ${MIN_READABLE_CONTRAST_RATIO}:1 against the other.`;
  return {
    pair: issue.label,
    foreground: fg,
    background: bg,
    ratio,
    change: change.key,
    nearestContrastFixedColor,
    detail: measured + fix,
  };
}

/** The colors `variant` shows on `base`: its overrides over the base's own. */
export function resolveVariantTheme(
  variant: StoredVariant,
  base: BibleTheme
): BibleTheme {
  return applyHighlightOverrides(
    { ...base, variables: { ...base.variables, ...variant.themes } },
    variant.highlightColors ?? {}
  );
}

/** Whether `variant` sets `key` (a theme color key or `highlightColors.<id>.<field>`) itself. */
function setsColor(variant: StoredVariant, key: string): boolean {
  const highlight = /^highlightColors\.([^.]+)\.([^.]+)$/.exec(key);
  if (highlight) {
    const entry = variant.highlightColors?.[highlight[1]!] as
      | Record<string, string | undefined>
      | undefined;
    return entry?.[highlight[2]!] !== undefined;
  }
  return variant.themes[key] !== undefined;
}

/**
 * Each pair of `variant`'s colors meant to hold text that isn't readable,
 * worst first. Only pairs the theme sets at least one color of: a pair that's
 * all the base theme's own is how Seed Bible itself looks, not something the
 * branding can be asked to fix.
 */
export function themeContrastWarnings(
  variant: StoredVariant,
  base: BibleTheme
): ContrastWarning[] {
  return findContrastIssues(resolveVariantTheme(variant, base))
    .filter(
      (issue) =>
        setsColor(variant, issue.foreground) ||
        setsColor(variant, issue.background)
    )
    .map(warningFor);
}
