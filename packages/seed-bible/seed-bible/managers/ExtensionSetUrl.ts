/**
 * Where an `ExtensionSet` (and the media it links to) may be fetched from:
 * anywhere over HTTPS, or a local development server (see
 * `seed-bible-extension-scripts dev`). Kept free of imports, so the website
 * widget (`widget/widgetCore.ts`) applies the same rule as the app without
 * bundling the app.
 */
export function isExtensionSetUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" ||
      (url.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    );
  } catch {
    return false;
  }
}
