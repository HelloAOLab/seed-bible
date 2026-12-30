import { lookup } from "node:dns/promises";
import { get } from "node:https";
import sharp from "sharp";
import { readFile } from "node:fs/promises";
import { isPublicAddress } from "../../server/brandingIcons";
import {
  checkedUrl,
  IngestionError,
  type RegistryRuntime,
} from "../../workers/seed-bible-mcp/registry/ingest";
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

export const nativeRuntime: RegistryRuntime = {
  download: downloadAsset,
  async artwork(name) {
    const svg = await readFile(
      new URL(
        "../../packages/seed-bible/seed-bible/registry/artwork/" + name,
        import.meta.url
      )
    );
    return sharp(svg).resize(720).png().toBuffer();
  },
  async decodeImage(bytes, format) {
    const image = sharp(bytes, {
      limitInputPixels: 16_000_000,
      failOn: "warning",
    });
    const info = await image.metadata();
    if (info.format !== format || (info.pages ?? 1) > 1) throw new Error();
    await image.raw().toBuffer();
  },
};
