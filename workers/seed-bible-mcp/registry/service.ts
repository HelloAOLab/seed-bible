import { RegistryError } from "./storage";
import { IngestionError } from "./ingest";
import type { createRegistry, Caller } from "./registry";

export const prefix = "/extension-registry/v1/";
const types: Record<string, string> = {
  json: "application/json",
  js: "text/plain; charset=utf-8",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
};
export function failure(error: unknown) {
  return error instanceof RegistryError || error instanceof IngestionError
    ? {
        status: error instanceof RegistryError ? error.status : 400,
        error: error.message,
      }
    : {
        status: 503,
        error: "Registry unavailable. Refresh to check the last decision.",
      };
}

export function registryService(
  origin: string,
  registry: ReturnType<typeof createRegistry>,
  identify: (key: string) => Promise<Caller>
) {
  async function execute(key: string, command: unknown) {
    const caller = await identify(key);
    return registry.run(caller, command);
  }
  async function handle(request: Request) {
    const headers = new Headers({
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    });
    try {
      const url = new URL(request.url);
      const name = url.pathname.slice(prefix.length);
      if (url.origin !== origin || !url.pathname.startsWith(prefix))
        throw new RegistryError(404, "Unknown registry.");
      if (request.method === "GET" && name !== "manage") {
        const data = await registry.read(name);
        headers.set("Access-Control-Allow-Origin", "*");
        headers.set(
          "Content-Type",
          types[name.split(".").pop()!] || "application/octet-stream"
        );
        headers.set(
          "Cache-Control",
          name === "catalog.json"
            ? "no-cache"
            : "public, max-age=31536000, immutable"
        );
        return new Response(new Uint8Array(data), { headers });
      }
      if (
        name !== "manage" ||
        request.method !== "POST" ||
        request.headers.get("origin") !== origin
      )
        throw new RegistryError(403, "Use the official Seed Bible site.");
      if (
        !request.headers.get("content-type")?.startsWith("application/json") ||
        !request.body
      )
        throw new RegistryError(400, "Expected JSON.");
      const key =
        request.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1] ?? "";
      const caller = await identify(key);
      const reader = request.body.getReader();
      const chunks: Uint8Array<ArrayBuffer>[] = [];
      let size = 0;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 26 * 1024 * 1024) {
          await reader.cancel();
          throw new RegistryError(413, "Package exceeds the upload limit.");
        }
        chunks.push(value);
      }
      const body = await new Response(new Blob(chunks))
        .json()
        .catch(() => null);
      if (
        body?.action === "preview" &&
        typeof body.path === "string" &&
        typeof body.key === "string"
      ) {
        const data = await registry.read(body.path, { caller, key: body.key });
        headers.set("Content-Type", "application/octet-stream");
        headers.set("Content-Disposition", "attachment");
        return new Response(new Uint8Array(data), { headers });
      }
      return Response.json(await registry.run(caller, body), { headers });
    } catch (e) {
      const { status, error } = failure(e);
      return Response.json({ error }, { status, headers });
    }
  }
  return { execute, handle };
}
