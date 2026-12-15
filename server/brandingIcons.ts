/**
 * Makes a Custom Branding's app icons from its logo, for its own domain's
 * web app manifest and home-screen icon. A logo can be any shape, size or
 * format, and may be transparent; installable apps need square PNGs of set
 * sizes, a "maskable" one Android can crop to a circle, and an opaque one
 * for iOS. Which icons there are is in `app/brandingIcons.ts`.
 */
import sharp from "sharp";
import {
  BRANDING_ICONS,
  type BrandingIconSpec,
} from "../packages/seed-bible/seed-bible/app/brandingIcons";

/** The largest logo fetched, as for logo uploads in the editor. */
export const MAX_LOGO_BYTES = 5 * 1024 * 1024;
/** Refuses images that would take too much memory to decode. */
const MAX_INPUT_PIXELS = 40_000_000;
/** Logos are worked on at no more than this, which is plenty for 512px icons. */
const WORKING_SIZE = 1024;
const FETCH_TIMEOUT_MS = 10_000;
/** How long a logo that couldn't be made into icons is left before trying again. */
const FAILURE_RETRY_MS = 5 * 60_000;
/** Logos whose icons are kept in memory, about 100 KB each. */
const MAX_CACHED_LOGOS = 100;

type Rgba = { r: number; g: number; b: number; alpha: number };

const TRANSPARENT: Rgba = { r: 0, g: 0, b: 0, alpha: 0 };
const WHITE: Rgba = { r: 255, g: 255, b: 255, alpha: 1 };
/** For a light logo on a transparent background, which would vanish on white. */
const NEAR_BLACK: Rgba = { r: 17, g: 17, b: 17, alpha: 1 };

/**
 * Whether the server may fetch `url` as a logo. A branding's admins can save
 * any address as its logo, so this keeps the server from being pointed at
 * itself or its private network: public https host names only.
 */
export function isFetchableLogoUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" || parsed.port !== "") return false;
  if (parsed.username || parsed.password) return false;
  const host = parsed.hostname.toLowerCase();
  // IP addresses (v6 ones are bracketed), and names that stay inside a network.
  if (host.startsWith("[") || /^[\d.]+$/.test(host)) return false;
  if (!host.includes(".")) return false;
  return !/(^|\.)(localhost|local|internal|localdomain|home\.arpa)$/.test(host);
}

/** Downloads a logo, refusing redirects and anything too big. */
export async function fetchLogo(
  url: string,
  fetchImpl: typeof fetch = fetch
): Promise<Uint8Array> {
  if (!isFetchableLogoUrl(url)) {
    throw new Error(`Not fetching the logo at ${url}`);
  }
  // A redirect could lead anywhere, including where the check above refuses.
  const response = await fetchImpl(url, {
    redirect: "manual",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`The logo answered ${response.status}`);
  }
  const length = Number(response.headers.get("content-length"));
  if (length > MAX_LOGO_BYTES) {
    throw new Error("The logo is too big");
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > MAX_LOGO_BYTES) {
    throw new Error("The logo is too big");
  }
  return bytes;
}

/** The logo as a PNG with transparency, no bigger than `WORKING_SIZE`. */
async function decodeLogo(bytes: Uint8Array): Promise<Buffer> {
  // sharp only takes a Buffer, or a Uint8Array made by this realm's own
  // constructor, which bytes from elsewhere (another worker, a test's DOM)
  // aren't.
  const logo = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const options = { limitInputPixels: MAX_INPUT_PIXELS, pages: 1 };
  const meta = await sharp(logo, options).metadata();
  if (!meta.width || !meta.height) {
    throw new Error("The logo has no size");
  }
  // An SVG is drawn at its own size, often tiny (a 24px icon), so it's
  // drawn larger to stay sharp rather than being blown up afterwards.
  const density =
    meta.format === "svg"
      ? Math.min(
          2400,
          Math.max(72, (72 * WORKING_SIZE) / Math.max(meta.width, meta.height))
        )
      : undefined;
  return sharp(logo, { ...options, density })
    .ensureAlpha()
    .resize(WORKING_SIZE, WORKING_SIZE, {
      fit: "inside",
      withoutEnlargement: meta.format !== "svg",
    })
    .png()
    .toBuffer();
}

export interface LogoBackground {
  /**
   * True when the logo fills its own background (a photo, or a logo on a
   * coloured square), so its icons are extended with that colour.
   */
  filled: boolean;
  /** The colour behind the logo on opaque icons. */
  color: Rgba;
}

/** Relative luminance, 0 (black) to 1 (white). */
function luminance(r: number, g: number, b: number): number {
  const channel = (value: number) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/**
 * The background a logo's icons go on, worked out from the logo: its own
 * edge colour when it fills its background, otherwise white, or near-black
 * for a light logo that would vanish on white.
 */
export async function logoBackground(png: Buffer): Promise<LogoBackground> {
  const { data, info } = await sharp(png)
    .resize(64, 64, { fit: "inside" })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const at = (x: number, y: number) => (y * width + x) * 4;

  let edgePixels = 0;
  let opaqueEdge = 0;
  let edgeR = 0;
  let edgeG = 0;
  let edgeB = 0;
  let inkPixels = 0;
  let inkLuminance = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = at(x, y);
      const [r, g, b, a] = [data[i]!, data[i + 1]!, data[i + 2]!, data[i + 3]!];
      if (a >= 128) {
        inkPixels++;
        inkLuminance += luminance(r, g, b);
      }
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) {
        edgePixels++;
        if (a >= 250) {
          opaqueEdge++;
          edgeR += r;
          edgeG += g;
          edgeB += b;
        }
      }
    }
  }

  if (edgePixels > 0 && opaqueEdge / edgePixels >= 0.9) {
    return {
      filled: true,
      color: {
        r: Math.round(edgeR / opaqueEdge),
        g: Math.round(edgeG / opaqueEdge),
        b: Math.round(edgeB / opaqueEdge),
        alpha: 1,
      },
    };
  }
  const light = inkPixels > 0 && inkLuminance / inkPixels > 0.8;
  return { filled: false, color: light ? NEAR_BLACK : WHITE };
}

/** The logo without the empty or plain margin around it. */
async function trimLogo(png: Buffer): Promise<Buffer> {
  try {
    const { data, info } = await sharp(png)
      .trim({ threshold: 16 })
      .png()
      .toBuffer({ resolveWithObject: true });
    return info.width >= 2 && info.height >= 2 ? data : png;
  } catch {
    // Nothing to trim (a single colour), or a margin trim can't read.
    return png;
  }
}

async function size(png: Buffer): Promise<{ width: number; height: number }> {
  const meta = await sharp(png).metadata();
  return { width: meta.width ?? 1, height: meta.height ?? 1 };
}

/** Whether a logo is close enough to square to fill a square icon edge to edge. */
function nearlySquare({ width, height }: { width: number; height: number }) {
  const ratio = width / height;
  return ratio > 0.9 && ratio < 1.1;
}

/** `png` scaled to fit within `box` × `box`, keeping its shape. */
async function fitWithin(png: Buffer, box: number): Promise<Buffer> {
  const { width, height } = await size(png);
  const scale = box / Math.max(width, height);
  return sharp(png)
    .resize(
      Math.max(1, Math.round(width * scale)),
      Math.max(1, Math.round(height * scale))
    )
    .png()
    .toBuffer();
}

/**
 * `png` scaled so its corners stay inside a centred circle of `diameter`:
 * the safe zone of a maskable icon, which Android may crop to a circle.
 */
async function fitWithinCircle(png: Buffer, diameter: number): Promise<Buffer> {
  const { width, height } = await size(png);
  const scale = diameter / Math.hypot(width, height);
  return sharp(png)
    .resize(
      Math.max(1, Math.round(width * scale)),
      Math.max(1, Math.round(height * scale))
    )
    .png()
    .toBuffer();
}

async function onSquare(
  content: Buffer,
  side: number,
  background: Rgba
): Promise<Buffer> {
  return sharp({
    create: { width: side, height: side, channels: 4, background },
  })
    .composite([{ input: content, gravity: "center" }])
    .png({ compressionLevel: 9 })
    .toBuffer();
}

async function renderIcon(
  spec: BrandingIconSpec,
  logo: { whole: Buffer; trimmed: Buffer; background: LogoBackground },
  wholeIsSquare: boolean
): Promise<Buffer> {
  const { size: side, purpose } = spec;
  const { whole, trimmed, background } = logo;

  // A square logo with its own background already is an icon: fill the
  // square with it rather than shrinking it onto a border of its colour.
  if (purpose !== "maskable" && background.filled && wholeIsSquare) {
    return sharp(whole)
      .resize(side, side, { fit: "cover" })
      .png({ compressionLevel: 9 })
      .toBuffer();
  }
  switch (purpose) {
    case "any":
      return onSquare(
        await fitWithin(trimmed, Math.round(side * 0.88)),
        side,
        background.filled ? background.color : TRANSPARENT
      );
    case "maskable":
      // The safe zone is a circle 80% of the icon wide; a little inside it.
      return onSquare(
        await fitWithinCircle(trimmed, side * 0.76),
        side,
        background.color
      );
    case "apple-touch":
      return onSquare(
        await fitWithin(trimmed, Math.round(side * 0.8)),
        side,
        background.color
      );
  }
}

/** Every branded-domain icon for a logo, by file name. Throws when the logo isn't an image. */
export async function renderBrandingIcons(
  logo: Uint8Array
): Promise<Map<string, Buffer>> {
  const whole = await decodeLogo(logo);
  const [background, trimmed, wholeSize] = await Promise.all([
    logoBackground(whole),
    trimLogo(whole),
    size(whole),
  ]);
  const icons = new Map<string, Buffer>();
  for (const spec of BRANDING_ICONS) {
    icons.set(
      spec.file,
      await renderIcon(
        spec,
        { whole, trimmed, background },
        nearlySquare(wholeSize)
      )
    );
  }
  return icons;
}

/**
 * Branding icons by logo address, made once and kept in memory. A logo's
 * file doesn't change at the same address (uploads are named by their
 * contents), so icons that were made are kept; a logo that couldn't be made
 * into icons is tried again after a few minutes.
 */
export class BrandingIcons {
  private readonly made = new Map<
    string,
    { icons: Map<string, Buffer> | null; at: number }
  >();
  private readonly inFlight = new Map<
    string,
    Promise<Map<string, Buffer> | null>
  >();

  constructor(
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
    private readonly maxLogos = MAX_CACHED_LOGOS
  ) {}

  /** The icons for the logo at `logoUrl`, or null when it can't be made into icons. */
  async get(logoUrl: string): Promise<Map<string, Buffer> | null> {
    const cached = this.made.get(logoUrl);
    if (
      cached &&
      (cached.icons !== null || this.now() - cached.at < FAILURE_RETRY_MS)
    ) {
      // Most recently used last, so the oldest is the one dropped.
      this.made.delete(logoUrl);
      this.made.set(logoUrl, cached);
      return cached.icons;
    }
    const pending = this.inFlight.get(logoUrl);
    if (pending) return pending;

    const making = this.make(logoUrl).finally(() => {
      this.inFlight.delete(logoUrl);
    });
    this.inFlight.set(logoUrl, making);
    return making;
  }

  private async make(logoUrl: string): Promise<Map<string, Buffer> | null> {
    let icons: Map<string, Buffer> | null;
    try {
      icons = await renderBrandingIcons(
        await fetchLogo(logoUrl, this.fetchImpl)
      );
    } catch (err) {
      console.error(`Couldn't make icons from the logo at ${logoUrl}:`, err);
      icons = null;
    }
    this.made.delete(logoUrl);
    this.made.set(logoUrl, { icons, at: this.now() });
    while (this.made.size > this.maxLogos) {
      const oldest = this.made.keys().next().value;
      if (oldest === undefined) break;
      this.made.delete(oldest);
    }
    return icons;
  }
}
