/**
 * How a Custom Branding looks on someone else's website, in the badges and
 * cards that "Add to a website" makes.
 */
import {
  getContrastRatio,
  getCustomizationLogoUrl,
  MIN_READABLE_CONTRAST_RATIO,
  type CustomizationThemeVariant,
  type SeedBibleCustomization,
} from "./customizationModel";
import type { BrandingConfig } from "../app/appConfig";
import { DARK_THEME, LIGHT_THEME } from "./ThemeManager";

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
export function websiteImageUrl(value: string | null | undefined) {
  if (!value) {
    return null;
  }
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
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
  variant: CustomizationThemeVariant | undefined,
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
  customization: SeedBibleCustomization,
  locator: string | null
): WebsiteBranding {
  const { variants } = customization;
  const byId = (id: string | undefined) =>
    id ? variants.find((variant) => variant.id === id) : undefined;
  const usual = byId(customization.defaultVariantId) ?? variants[0];
  const usualIn = (themeId: string) =>
    usual?.baseTheme === themeId ? usual : undefined;
  const light =
    byId(customization.defaultLightVariantId) ?? usualIn(LIGHT_THEME.id);
  const dark =
    byId(customization.defaultDarkVariantId) ?? usualIn(DARK_THEME.id);

  const lightColors = paletteOf(light, LIGHT_WEBSITE_PALETTE);
  const darkColors = paletteOf(dark, DARK_WEBSITE_PALETTE);
  // Branded themes that are neither light nor dark are for both.
  const either =
    lightColors ??
    darkColors ??
    (light || dark ? null : paletteOf(usual, LIGHT_WEBSITE_PALETTE));

  const logoOf = (variant: CustomizationThemeVariant | undefined) =>
    websiteImageUrl(getCustomizationLogoUrl(customization, variant));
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

/** The same for a white-label deployment, which sets no colors here. */
export function getDeploymentWebsiteBranding(
  branding: BrandingConfig
): WebsiteBranding {
  const url = websiteImageUrl(branding.logo);
  return {
    locator: null,
    name: branding.appName,
    logo: url ? { url, darkUrl: null } : null,
    colors: null,
  };
}
