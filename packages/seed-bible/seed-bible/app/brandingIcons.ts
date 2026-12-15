/**
 * The app icons a Custom Branding's own domain serves, made by the host
 * server from the branding's logo (`server/brandingIcons.ts`). Shared with
 * the page, which links the favicon and apple-touch-icon to them, so both
 * name the same files.
 */

/** Where a branded domain serves its icons. */
export const BRANDING_ICON_PATH_PREFIX = "/branding-icons/";

export type BrandingIconPurpose = "any" | "maskable" | "apple-touch";

export interface BrandingIconSpec {
  file: string;
  /** Width and height in pixels. */
  size: number;
  /**
   * `any`: the logo as it is, centred on a square. `maskable`: kept inside
   * the circle Android may crop to, on a solid background. `apple-touch`:
   * opaque, since iOS fills transparency with black.
   */
  purpose: BrandingIconPurpose;
}

export const BRANDING_ICONS: readonly BrandingIconSpec[] = [
  { file: "icon-192.png", size: 192, purpose: "any" },
  { file: "icon-512.png", size: 512, purpose: "any" },
  { file: "maskable-192.png", size: 192, purpose: "maskable" },
  { file: "maskable-512.png", size: 512, purpose: "maskable" },
  { file: "apple-touch-icon.png", size: 180, purpose: "apple-touch" },
];

/** The favicon: big enough for any tab or bookmark, small to download. */
export const BRANDING_FAVICON_FILE = "icon-192.png";
export const BRANDING_APPLE_TOUCH_ICON_FILE = "apple-touch-icon.png";

/**
 * A short fingerprint of the logo's address. It goes in each icon's URL so
 * a new logo gets new URLs: the service worker and browsers keep same-origin
 * images for weeks, and an installed app would otherwise keep the old icon.
 */
export function brandingLogoVersion(logoUrl: string): string {
  // FNV-1a: tiny, and only has to tell one logo address from the next.
  let hash = 0x811c9dc5;
  for (let i = 0; i < logoUrl.length; i++) {
    hash ^= logoUrl.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

/** A branded domain's icon, for a branding whose logo is `logoUrl`. */
export function brandingIconUrl(file: string, logoUrl: string): string {
  return `${BRANDING_ICON_PATH_PREFIX}${file}?v=${brandingLogoVersion(logoUrl)}`;
}
