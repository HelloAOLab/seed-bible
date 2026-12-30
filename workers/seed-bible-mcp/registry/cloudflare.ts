import { checkedUrl, IngestionError, type RegistryRuntime } from "./ingest";
import { Buffer } from "node:buffer";
declare const REGISTRY_ARTWORK: Record<string, string>;

export interface Images {
  info(body: ReadableStream): Promise<{
    width?: number;
    height?: number;
    format: string;
    frameCount?: number;
  }>;
  input(body: ReadableStream): {
    transform(options: { width: number }): {
      output(options: { format: string }): Promise<{ response(): Response }>;
    };
  };
}

// The worker uses strictly public fetch with no private network bindings.
// Never forward the caller's headers or follow publisher redirects.
export async function download(url: string, limit: number) {
  const response = await fetch(checkedUrl(url), {
    redirect: "manual",
    signal: AbortSignal.timeout(10000),
  });
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel();
    throw new IngestionError("Use a direct public download without redirects.");
  }
  const reader = response.body.getReader();
  const bytes = new Uint8Array(limit);
  let offset = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) return bytes.subarray(0, offset);
    if (value.length > limit - offset) {
      await reader.cancel();
      throw new IngestionError("Release file exceeds the size limit.");
    }
    bytes.set(value, offset);
    offset += value.length;
  }
}

export function workerRuntime(images: Images): RegistryRuntime {
  return {
    download,
    async artwork(name) {
      const object =
        typeof REGISTRY_ARTWORK === "undefined"
          ? undefined
          : REGISTRY_ARTWORK[name];
      if (!object) throw Error("Missing registry seed artwork");
      return Buffer.from(object, "base64");
    },
    async decodeImage(bytes, format) {
      const stream = () => new Response(new Uint8Array(bytes)).body!;
      const info = await images.info(stream());
      if (
        !info.width ||
        !info.height ||
        info.width * info.height > 16000000 ||
        info.format !== format ||
        (info.frameCount ?? 1) > 1
      )
        throw Error("Invalid image");
      // Force a full decode. Metadata alone can succeed on truncated files.
      const output = await images
        .input(stream())
        .transform({ width: 1 })
        .output({ format: "image/png" });
      const decoded = output.response();
      if (!decoded.ok || !(await decoded.arrayBuffer()).byteLength)
        throw Error("Invalid image");
    },
  };
}
