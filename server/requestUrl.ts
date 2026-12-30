import type { ServerResponse } from "node:http";

/**
 * Parses the address in a request line, answering the request here (and
 * returning `null`) when it isn't one the rest of the server can work with:
 *
 *  - A path starting with several slashes gets a redirect to the same path
 *    with one. To a URL parser, `//name/page` means "`/page` on the host
 *    `name`", so it throws on a bare `//`, reads the wrong path from the
 *    rest, and a redirect echoing such a path would leave the site.
 *  - Anything else the parser rejects gets a 400.
 */
export function parseRequestUrl(
  rawUrl: string,
  res: ServerResponse
): URL | null {
  // The parser reads a backslash as a slash.
  const singleSlashUrl = rawUrl.replace(/^[/\\]{2,}/, "/");

  let parsed: URL;
  try {
    parsed = new URL(singleSlashUrl, "http://localhost");
  } catch {
    res.writeHead(400, { "content-type": "text/plain" });
    res.end("Bad request");
    return null;
  }

  // Checked again after parsing, which turns `/.//name` into `//name`.
  if (singleSlashUrl !== rawUrl || parsed.pathname.startsWith("//")) {
    const pathname = parsed.pathname.replace(/^\/+/, "/");
    res.writeHead(308, { location: `${pathname}${parsed.search}` });
    res.end();
    return null;
  }

  return parsed;
}

/**
 * Whether a `/b/<branch>/<buildId>` path segment could name a deployment.
 * These names become file paths and S3 keys, so anything that could point
 * outside the deployment's own folder (`..%2F..`) must be turned away. The
 * deploy workflow only ever uses these characters, so names are checked as
 * they appear in the address and never decoded.
 */
export function isDeploymentName(segment: string): boolean {
  return /^[\w.-]+$/.test(segment) && segment !== "." && segment !== "..";
}
