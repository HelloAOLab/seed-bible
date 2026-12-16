/**
 * An address as someone typed it, read as a URL. People often leave off the
 * scheme ("example.org/about"), so one without a scheme is read as https.
 * Null when it still isn't a URL.
 */
export function parseTypedUrl(input: string): URL | null {
  const trimmed = input.trim();
  if (!trimmed) {
    return null;
  }
  try {
    return new URL(
      /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
    );
  } catch {
    return null;
  }
}
