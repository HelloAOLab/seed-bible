/**
 * Check the original authority before URL parsing. URL accepts spellings
 * such as extra slashes and encoded host characters that shouldn't be shown
 * to a reader as a different origin. Only DNS names can go into frame-src.
 */
export function normalizeEmbedUrl(value: unknown): URL | null {
  if (
    typeof value !== "string" ||
    value.length > 4096 ||
    /[\s\\\p{Cc}]/u.test(value)
  )
    return null;
  const authority =
    /^https:\/\/([a-z0-9.-]+)(?::[1-9]\d{0,4})?(?=[/?#]|$)/i.exec(value);
  if (!authority) return null;
  const host = authority[1]!;
  const labels = host.split(".");
  if (
    host.length > 253 ||
    labels.length < 2 ||
    labels.some(
      (label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)
    )
  )
    return null;
  try {
    const url = new URL(value);
    // The URL parser canonicalizes alternate numeric IP address formats.
    if (url.hostname !== host.toLowerCase() || /\.\d+$/.test(url.hostname))
      return null;
    return url;
  } catch {
    return null;
  }
}

/** Origins have no path, even one the URL parser would normalize to "/". */
export function normalizeEmbedOrigin(value: unknown): string | null {
  if (typeof value !== "string" || !/^https:\/\/[^/?#]+\/?$/i.test(value))
    return null;
  return normalizeEmbedUrl(value)?.origin ?? null;
}

export function parseEmbedOrigins(
  value: unknown,
  required: boolean,
  optional: boolean
): string[] | null {
  if (optional) return null;
  if (value === undefined) return required ? null : [];
  if (!Array.isArray(value) || value.length > 20) return null;
  if (!required) return value.length === 0 ? [] : null;
  if (value.length === 0) return null;
  const origins = new Set<string>();
  for (const entry of value) {
    const origin = normalizeEmbedOrigin(entry);
    if (!origin) return null;
    origins.add(origin);
  }
  return [...origins];
}
