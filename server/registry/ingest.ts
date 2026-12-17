import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { get } from "node:https";
import { isDeepStrictEqual } from "node:util";
import stringify from "@casual-simulation/fast-json-stable-stringify";
import sharp from "sharp";
import * as z from "zod/v4";
import { sourcedExtensionId } from "../../packages/seed-bible/seed-bible/managers/ExtensionPermissions";
import {
  parseRegistryListing,
  parseRegistryRelease,
  registryReleaseId,
  registryBundlePath,
} from "../../packages/seed-bible/seed-bible/managers/extensionRegistrySchema";
import { isFetchableLogoUrl, isPublicAddress } from "../brandingIcons";

const MANIFEST_LIMIT = 256 * 1024;
const BUNDLE_LIMIT = 10 * 1024 * 1024;

export class IngestionError extends Error {}

function checkedUrl(value: string): URL {
  if (!value.trim() || !URL.canParse(value)) {
    throw new IngestionError("Missing or invalid release URL.");
  }
  const url = new URL(value);
  if (
    !isFetchableLogoUrl(url.href) ||
    url.href !== value ||
    url.hostname.endsWith(".") ||
    url.hash ||
    url.search
  ) {
    throw new IngestionError(
      "Provide public HTTPS URLs without credentials or fragments."
    );
  }
  return url;
}

// Connect directly to the checked address. A second lookup by the HTTP
// client could return a different address. Keep the original hostname for
// TLS verification and virtual hosting, and never follow a redirect.
export async function downloadAsset(
  url: string,
  limit: number
): Promise<Uint8Array> {
  const { hostname, pathname, search } = checkedUrl(url);
  const signal = AbortSignal.timeout(10_000);
  const addresses = await lookup(hostname, { all: true });
  const first = addresses[0];
  if (
    !first ||
    addresses.some(
      ({ address, family }) =>
        !isPublicAddress(address) ||
        (family === 6 && !/^[23][0-9a-f]{3}:/i.test(address))
    )
  )
    throw new IngestionError("Release URLs must resolve to public addresses.");
  return new Promise((resolve, reject) => {
    const request = get(
      {
        hostname: first.address,
        servername: hostname,
        path: pathname + search,
        headers: { Host: hostname },
        agent: false,
        signal,
      },
      (response) => {
        if (
          response.statusCode !== 200 ||
          response.headers["content-encoding"]
        ) {
          response.destroy();
          reject(
            new IngestionError(
              "Use a direct public download without redirects or compression."
            )
          );
          return;
        }
        let size = 0;
        const chunks: Buffer[] = [];
        response.on("error", reject);
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > limit) {
            response.destroy(
              new IngestionError("Release file exceeds its size limit.")
            );
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () => resolve(Buffer.concat(chunks)));
      }
    );
    request.on("error", reject);
  });
}

const imagePath = z
  .string()
  .max(255)
  .regex(/^\.\/[A-Za-z0-9][A-Za-z0-9._-]*\.(?:png|jpe?g|webp)$/);
const descriptor = z.strictObject({
  schemaVersion: z.literal(1),
  source: z.string().max(2048),
  listed: z.boolean(),
  extension: z.strictObject({
    url: z
      .string()
      .max(255)
      .regex(/^\.\/[A-Za-z0-9][A-Za-z0-9._-]*\.js$/),
    // The shared release schema validates all other fields after we resolve
    // these package-relative URLs and derive the sourced extension ID.
    meta: z.looseObject({
      id: z
        .string()
        .max(128)
        .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/),
      integrity: z.string().regex(/^sha384-[A-Za-z0-9+/]{64}$/),
      icon: imagePath.optional(),
      screenshots: z
        .array(
          z.strictObject({ src: imagePath, caption: z.string().optional() })
        )
        .optional(),
    }),
  }),
  media: z.record(imagePath, z.string().regex(/^[a-f0-9]{64}$/)),
  editorial: z.strictObject({
    category: z.string(),
    feature: z
      .strictObject({
        rank: z.number(),
        copy: z.record(z.string(), z.string()),
        artwork: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*\.png$/),
      })
      .optional(),
  }),
});

function mediaPath(path: string, digest: string) {
  return "media/" + digest + path.slice(path.lastIndexOf("."));
}

/** Derive the entire candidate release locally. Editorial changes never
 * change its digest or the proof that binds its bytes to the publisher. */
export function parseSubmission(input: unknown, base: string) {
  const parsed = descriptor.safeParse(input);
  if (!parsed.success || !isDeepStrictEqual(input, parsed.data)) {
    throw new IngestionError(
      "Invalid registry metadata. Regenerate the descriptor with the registry command."
    );
  }
  const { source, extension, media, editorial, listed } = parsed.data;
  const url = checkedUrl(source);
  if (
    !/^\/(?:[A-Za-z0-9._~-]+\/)*extension-set\.json$/.test(url.pathname) ||
    !source.endsWith("/extension-set.json")
  ) {
    throw new IngestionError(
      "Use the canonical public HTTPS URL of extension-set.json."
    );
  }
  const publisherId = new URL("./", url).href;
  const bundle = new URL(extension.url, url).href;
  const meta = structuredClone(extension.meta);
  const id = sourcedExtensionId(bundle, meta.id);
  meta.id = id;
  const referenced = new Set<string>();
  function archive(path: string) {
    const digest = media[path];
    if (!digest)
      throw new IngestionError(
        "Every icon and screenshot needs a SHA-256 digest."
      );
    referenced.add(path);
    return base + mediaPath(path, digest);
  }
  if (meta.icon) meta.icon = archive(meta.icon);
  for (const shot of meta.screenshots ?? []) shot.src = archive(shot.src);
  if (referenced.size !== Object.keys(media).length)
    throw new IngestionError("Remove unreferenced media from the descriptor.");
  const release = parseRegistryRelease({
    schemaVersion: 1,
    id,
    publisherId,
    releaseId: "0".repeat(64),
    extension: { url: bundle, meta },
  });
  if (!release)
    throw new IngestionError(
      "Check the version, permissions, network hosts, embedded website origins, settings, translations and media in the manifest."
    );
  const { translations, version, icon } = release.extension.meta;
  for (const { caption } of meta.screenshots ?? []) {
    if (caption && !translations.en[caption]?.trim())
      throw new IngestionError(
        "Screenshot captions need non-empty English translations."
      );
  }
  release.releaseId = registryReleaseId(release);
  const feature = editorial.feature;
  const listing = parseRegistryListing({
    schemaVersion: 1,
    kind: "hosted",
    id,
    publisherId,
    version,
    releaseId: release.releaseId,
    translations,
    ...(icon && { icon }),
    editorial: {
      category: editorial.category,
      ...(feature && {
        feature: { ...feature, artwork: base + "artwork/" + feature.artwork },
      }),
    },
  });
  if (listing?.kind !== "hosted")
    throw new IngestionError("Invalid category or featured listing metadata.");
  const proof = createHash("sha256")
    .update(stringify({ source, extension, media }))
    .digest("hex");
  const bundlePath = registryBundlePath(meta.integrity);
  return {
    source,
    extension,
    media,
    release,
    listing,
    proof,
    bundlePath,
    listed,
    artwork: feature?.artwork,
  };
}

export async function validateImage(
  filename: string,
  bytes: Uint8Array
): Promise<void> {
  // Reject markup before invoking a decoder, even if renamed to a .png.
  const prefix = Buffer.from(bytes.subarray(0, 12));
  const png = prefix
    .subarray(0, 8)
    .equals(Buffer.from("89504e470d0a1a0a", "hex"));
  const jpeg = prefix.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"));
  const webp =
    prefix.toString("ascii", 0, 4) === "RIFF" &&
    prefix.toString("ascii", 8, 12) === "WEBP";
  const format = png ? "png" : jpeg ? "jpeg" : webp ? "webp" : null;
  const suffix = filename.slice(filename.lastIndexOf(".") + 1);
  if (!format || format !== (suffix === "jpg" ? "jpeg" : suffix))
    throw new IngestionError(
      "Image bytes must match their PNG, JPEG or WebP extension."
    );
  try {
    const image = sharp(bytes, {
      limitInputPixels: 16_000_000,
      failOn: "warning",
    });
    const info = await image.metadata();
    if (info.format !== format || (info.pages ?? 1) > 1) throw new Error();
    await image.raw().toBuffer();
  } catch {
    throw new IngestionError(
      "Use a valid, static raster image of at most 16 megapixels."
    );
  }
}

function decode(bytes: Uint8Array) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new IngestionError("Release text files must be valid UTF-8.");
  }
}

function boundedReader(source: string, download: typeof downloadAsset) {
  return async (path: string, limit: number) => {
    const bytes = await download(new URL(path, source).href, limit);
    if (!bytes.length || bytes.length > limit)
      throw new IngestionError("Empty or oversized release file.");
    return bytes;
  };
}

/** Fetch only data, never load submitted code as a module or run its build. */
export async function verifySource(
  submission: ReturnType<typeof parseSubmission>,
  download = downloadAsset
): Promise<Map<string, Uint8Array>> {
  const { source, extension, proof } = submission;
  const read = boundedReader(source, download);
  if (
    decode(await read("./seed-bible-verification.txt", 1024)).trim() !== proof
  )
    throw new IngestionError(
      "Publisher proof does not match this source and release."
    );
  const text = decode(await read(source, MANIFEST_LIMIT));
  let manifest: unknown;
  try {
    manifest = JSON.parse(text);
  } catch {
    throw new IngestionError("Invalid JSON in hosted extension-set.json.");
  }
  if (
    !isDeepStrictEqual(manifest, {
      id: extension.meta.id,
      extensions: [extension],
    })
  )
    throw new IngestionError(
      "Published manifest differs from the reviewed descriptor."
    );
  return verifyAssets(submission, download);
}

/** A previously archived release uses the same byte checks, even when the
 * original site has changed or disappeared. Never mix the two sources. */
export async function verifyAssets(
  submission: ReturnType<typeof parseSubmission>,
  download = downloadAsset,
  archiveBase?: string
): Promise<Map<string, Uint8Array>> {
  const { source, extension, media, bundlePath } = submission;
  const read = boundedReader(archiveBase ?? source, download);
  const code = await read(
    archiveBase ? bundlePath : extension.url,
    BUNDLE_LIMIT
  );
  if (
    "sha384-" + createHash("sha384").update(code).digest("base64") !==
    extension.meta.integrity
  )
    throw new IngestionError("Bundle integrity mismatch.");
  if (/\/[/*][#@]\s*sourceMappingURL\s*=/i.test(decode(code)))
    throw new IngestionError(
      "Publish compiled JavaScript without source maps."
    );
  const assets = new Map<string, Uint8Array>([[bundlePath, code]]);
  for (const [path, digest] of Object.entries(media)) {
    const archived = mediaPath(path, digest);
    const bytes = await read(
      archiveBase ? archived : path,
      path === extension.meta.icon ? 256 * 1024 - 1 : 1024 * 1024 - 1
    );
    if (createHash("sha256").update(bytes).digest("hex") !== digest)
      throw new IngestionError("Media integrity mismatch.");
    await validateImage(path, bytes);
    assets.set(archived, bytes);
  }
  return assets;
}
