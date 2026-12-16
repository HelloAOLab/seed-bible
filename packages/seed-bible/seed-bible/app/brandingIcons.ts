/**
 * A Custom Branding's app icons: square PNGs made from its logo, which its
 * own domain's web app manifest lists so it can be installed, and which the
 * page uses as its favicon and home-screen icon. The host server draws them
 * (`server/brandingIcons.ts`) when asked; whoever sets the logo (the editor,
 * or the MCP server) asks it, uploads the PNGs to the branding's files and
 * saves their addresses on the branding as `appIcons`.
 */

/** The host server's endpoint that draws a logo's icons. */
export const BRANDING_ICONS_API_PATH = "/api/branding-icons";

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

/** A branding's saved icons, as stored on it. */
export interface AppIcons {
  /** The logo they were made from. Icons for any other logo are out of date. */
  logoUrl: string;
  /** Each icon's uploaded address, by `BrandingIconSpec.file`. */
  files: Record<string, string>;
}

/**
 * The branding's icons by file name, or null when it has none for its
 * current logo: no logo, never made, made from an earlier logo, or missing
 * one.
 */
export function currentAppIcons(branding: {
  logoUrl?: string | null;
  appIcons?: AppIcons;
}): Record<string, string> | null {
  const { logoUrl, appIcons } = branding;
  if (!logoUrl || !appIcons || appIcons.logoUrl !== logoUrl) {
    return null;
  }
  return BRANDING_ICONS.every((icon) => appIcons.files[icon.file])
    ? appIcons.files
    : null;
}

/** Why icons couldn't be made, as the endpoint reports it. */
export type BrandingIconsErrorCode =
  | "invalid_request"
  | "logo_unavailable"
  | "busy"
  | "network_error";

export class BrandingIconsError extends Error {
  constructor(readonly errorCode: BrandingIconsErrorCode) {
    super(`Couldn't make app icons from the logo: ${errorCode}`);
    this.name = "BrandingIconsError";
  }
}

export interface RenderedBrandingIcon {
  file: string;
  png: Uint8Array<ArrayBuffer>;
}

/**
 * How long to wait for the server to draw the icons. It can queue a request
 * while it draws others, but past this something is wrong.
 */
export const BRANDING_ICONS_TIMEOUT_MS = 20_000;

function fromBase64(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Asks the host server at `endpoint` (its {@link BRANDING_ICONS_API_PATH}) to
 * draw the icons for the logo at `logoUrl`. Throws a
 * {@link BrandingIconsError} when it can't.
 */
export async function requestBrandingIcons(
  endpoint: string | URL,
  logoUrl: string,
  fetchImpl: typeof fetch = fetch
): Promise<RenderedBrandingIcon[]> {
  let body: unknown;
  try {
    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ logoUrl }),
      signal: AbortSignal.timeout(BRANDING_ICONS_TIMEOUT_MS),
    });
    body = await response.json();
  } catch {
    throw new BrandingIconsError("network_error");
  }
  const result = body as
    | { success: true; icons: { file: string; png: string }[] }
    | { success: false; errorCode?: BrandingIconsErrorCode }
    | null;
  if (result?.success !== true) {
    throw new BrandingIconsError(result?.errorCode ?? "network_error");
  }
  const byFile = new Map(result.icons.map((icon) => [icon.file, icon.png]));
  return BRANDING_ICONS.map((spec) => {
    const png = byFile.get(spec.file);
    if (typeof png !== "string") {
      throw new BrandingIconsError("network_error");
    }
    return { file: spec.file, png: fromBase64(png) };
  });
}

/**
 * Makes the icons for the logo at `logoUrl` and uploads each with `upload`
 * (into the branding's own files), returning what to save as its
 * `appIcons`.
 */
export async function makeAppIcons(
  endpoint: string | URL,
  logoUrl: string,
  upload: (png: Uint8Array<ArrayBuffer>, file: string) => Promise<string>,
  fetchImpl: typeof fetch = fetch
): Promise<AppIcons> {
  const rendered = await requestBrandingIcons(endpoint, logoUrl, fetchImpl);
  const uploaded = await Promise.all(
    rendered.map(
      async ({ file, png }) => [file, await upload(png, file)] as const
    )
  );
  return { logoUrl, files: Object.fromEntries(uploaded) };
}
