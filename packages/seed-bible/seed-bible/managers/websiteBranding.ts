/**
 * How a Custom Branding looks on someone else's website, in the badges and
 * cards that "Add to a website" makes. The website widget (`widget/`) uses it
 * there too, so it imports nothing that would drag in the app.
 */
import { getContrastRatio, MIN_READABLE_CONTRAST_RATIO } from "./colorContrast";
import {
  fillSchemeDefaults,
  getCustomizationLogoUrl,
} from "./customizationThemes";
import type { BrandingConfig } from "../app/appConfig";

/** Four `#rrggbb` colors. */
export interface WebsitePalette {
  background: string;
  text: string;
  button: string;
  buttonText: string;
}

export interface WebsiteBranding {
  /** `recordName.id` of the Custom Branding, or null for the deployment's. */
  locator: string | null;
  /** What to call Seed Bible, as in "Open in Grace Church Bible". */
  name: string;
  logo: { url: string; darkUrl: string | null } | null;
  colors: { light: WebsitePalette; dark: WebsitePalette } | null;
}

export const LIGHT_WEBSITE_PALETTE: WebsitePalette = {
  background: "#ffffff",
  text: "#161616",
  button: "#0b0b0b",
  buttonText: "#ffffff",
};
export const DARK_WEBSITE_PALETTE: WebsitePalette = {
  background: "#1b1b1b",
  text: "#f4f4f4",
  button: "#ffffff",
  buttonText: "#111111",
};

/** A picture's address, if a page on `https:` can show it. */
export function websiteImageUrl(
  value: string | null | undefined,
  base?: string
) {
  if (!value) {
    return null;
  }
  try {
    const url = new URL(value, base);
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

/** The parts of a customization that show on a website. */
interface WebsiteCustomization {
  name: string;
  logoUrl?: string | null;
  variants: {
    id: string;
    baseTheme: string;
    themes: {
      background?: unknown;
      fontColor?: unknown;
      primaryColor?: unknown;
      primaryFontColor?: unknown;
    };
    logoUrl?: string | null;
  }[];
  defaultVariantId: string;
  defaultLightVariantId?: string;
  defaultDarkVariantId?: string;
}

/** `value` as `#rrggbb`, or null when it isn't a plain, solid color. */
function toHex(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const text = value.trim().toLowerCase();
  if (/^#[0-9a-f]{3}$/.test(text)) {
    return text.replace(/[0-9a-f]/g, "$&$&");
  }
  if (/^#[0-9a-f]{6}(ff)?$/.test(text)) {
    return text.slice(0, 7);
  }
  const rgb = /^rgb\((\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})\)$/.exec(text);
  return (
    rgb &&
    `#${rgb
      .slice(1)
      .map((n) => Math.min(255, Number(n)).toString(16).padStart(2, "0"))
      .join("")}`
  );
}

function readableOn(background: string, color: string): string {
  if (getContrastRatio(background, color) >= MIN_READABLE_CONTRAST_RATIO) {
    return color;
  }
  return getContrastRatio("#ffffff", background) >=
    getContrastRatio("#111111", background)
    ? "#ffffff"
    : "#111111";
}

/**
 * The colors `variant` sets, over Seed Bible's own, or null when it sets none.
 * Text that would be hard to read becomes black or white.
 */
function paletteOf(
  variant: WebsiteCustomization["variants"][number] | undefined,
  usual: WebsitePalette
): WebsitePalette | null {
  const background = toHex(variant?.themes.background);
  const text = toHex(variant?.themes.fontColor);
  const button = toHex(variant?.themes.primaryColor);
  if (!background && !text && !button) {
    return null;
  }
  const page = background ?? usual.background;
  const bar = button ?? usual.button;
  return {
    background: page,
    text: readableOn(page, text ?? usual.text),
    button: bar,
    buttonText: readableOn(
      bar,
      toHex(variant?.themes.primaryFontColor) ?? usual.buttonText
    ),
  };
}

/** `customization`'s name, logo and colors, as its own readers see them. */
export function getCustomizationWebsiteBranding(
  customization: WebsiteCustomization,
  locator: string | null
): WebsiteBranding {
  const { variants } = customization;
  const byId = (id: string | undefined) =>
    id ? variants.find((variant) => variant.id === id) : undefined;
  const usual = byId(customization.defaultVariantId) ?? variants[0];
  const usualIn = (themeId: string) =>
    usual?.baseTheme === themeId ? usual : undefined;
  const light = byId(customization.defaultLightVariantId) ?? usualIn("light");
  const dark = byId(customization.defaultDarkVariantId) ?? usualIn("dark");

  const lightColors = paletteOf(light, LIGHT_WEBSITE_PALETTE);
  const darkColors = paletteOf(dark, DARK_WEBSITE_PALETTE);
  // Branded themes that are neither light nor dark are for both.
  const either =
    lightColors ??
    darkColors ??
    (light || dark ? null : paletteOf(usual, LIGHT_WEBSITE_PALETTE));

  const logoOf = (
    variant: WebsiteCustomization["variants"][number] | undefined
  ) => websiteImageUrl(getCustomizationLogoUrl(customization, variant));
  const lightLogo = logoOf(light ?? dark ?? usual);
  const darkLogo = logoOf(dark ?? light ?? usual);
  const url = lightLogo ?? darkLogo;

  const name = customization.name.trim();
  return {
    locator,
    // As in the app's tutorial. One named "… Bible" isn't given a second.
    name: /\bbible$/i.test(name) ? name : `${name} Bible`,
    logo: url ? { url, darkUrl: darkLogo !== url ? darkLogo : null } : null,
    // A theme without colors of its own looks like Seed Bible's. Where there's
    // no such theme, everyone gets the other one.
    colors: either && {
      light: lightColors ?? (light ? LIGHT_WEBSITE_PALETTE : either),
      dark: darkColors ?? (dark ? DARK_WEBSITE_PALETTE : either),
    },
  };
}

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null;
const textOf = (value: unknown) =>
  typeof value === "string" && value.trim() ? value : undefined;

/**
 * The same from the customization's stored record, for code that can't bring
 * the app's schema with it. Null when the record isn't one.
 */
export function readWebsiteBranding(
  record: unknown,
  locator: string
): WebsiteBranding | null {
  if (!isObject(record) || !Array.isArray(record.variants)) {
    return null;
  }
  const name = textOf(record.name);
  const variants = record.variants.filter(isObject).map((variant) => ({
    id: textOf(variant.id) ?? "",
    baseTheme: textOf(variant.baseTheme) ?? "light",
    themes: isObject(variant.themes) ? variant.themes : {},
    // One that can't be shown is left out, so the main logo is used.
    logoUrl: websiteImageUrl(textOf(variant.logoUrl)),
  }));
  if (!name || variants.length === 0) {
    return null;
  }
  return getCustomizationWebsiteBranding(
    fillSchemeDefaults({
      name,
      logoUrl: textOf(record.logoUrl),
      variants,
      defaultVariantId: textOf(record.defaultVariantId) ?? "",
      defaultLightVariantId: textOf(record.defaultLightVariantId),
      defaultDarkVariantId: textOf(record.defaultDarkVariantId),
    }),
    locator
  );
}

/**
 * The same for a white-label deployment, which sets no colors here. Its logo
 * can be a path on `siteUrl`, which another website couldn't show as it is.
 */
export function getDeploymentWebsiteBranding(
  branding: BrandingConfig,
  siteUrl: string
): WebsiteBranding {
  const url = websiteImageUrl(branding.logo, siteUrl);
  return {
    locator: null,
    name: branding.appName,
    logo: url ? { url, darkUrl: null } : null,
    colors: null,
  };
}
