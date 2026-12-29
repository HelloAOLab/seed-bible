/**
 * A Custom Branding's favicon drawn the way its logo shows in the app's
 * sidebar (`BrandLogo`): cropped to fill a circle, on what the sidebar puts
 * behind it, so a logo with a transparent background still reads in the
 * tab. Drawn in the browser; the server's favicon is the square one until
 * then.
 */

/** Pixels across: twice a tab's 32, for sharp screens. */
export const ROUND_FAVICON_SIZE = 64;

/**
 * The logo, fetched afresh. The page has usually shown it already, and a
 * browser can answer from that copy, which lacks the header that lets a
 * canvas read the picture back.
 */
async function fetchLogo(url: string): Promise<ImageBitmap> {
  const response = await fetch(url, { mode: "cors", cache: "reload" });
  if (!response.ok) {
    throw new Error(`Couldn't load ${url}: ${response.status}`);
  }
  return createImageBitmap(await response.blob());
}

/** Each logo fetched once a page, though light and dark favicons both use it. */
const logos = new Map<string, Promise<ImageBitmap>>();

function loadLogo(url: string): Promise<ImageBitmap> {
  let logo = logos.get(url);
  if (!logo) {
    logo = fetchLogo(url);
    logos.set(url, logo);
    // A failure is tried again next time.
    logo.catch(() => logos.delete(url));
  }
  return logo;
}

/**
 * The logo at `logoUrl` cropped to a circle on `backdrop`'s colors (bottom
 * layer first), as a PNG data URL. Null when it can't be drawn: the logo
 * won't load, its host doesn't let other sites read it, or there's no
 * canvas.
 */
export async function drawRoundFavicon(
  logoUrl: string,
  backdrop: readonly string[]
): Promise<string | null> {
  try {
    const image = await loadLogo(logoUrl);
    const size = ROUND_FAVICON_SIZE;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext("2d");
    if (!context || !image.width || !image.height) {
      return null;
    }
    context.beginPath();
    context.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
    context.clip();
    for (const color of backdrop) {
      context.fillStyle = color;
      context.fillRect(0, 0, size, size);
    }
    // Fills the circle and crops the rest, like `object-fit: cover`.
    const scale = Math.max(size / image.width, size / image.height);
    const width = image.width * scale;
    const height = image.height * scale;
    context.drawImage(
      image,
      (size - width) / 2,
      (size - height) / 2,
      width,
      height
    );
    return canvas.toDataURL("image/png");
  } catch {
    return null;
  }
}
