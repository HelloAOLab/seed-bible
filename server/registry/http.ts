import type { IncomingMessage, ServerResponse } from "node:http";
import { bucketStorage, RegistryError } from "./storage";
import { records } from "./records";
import { createRegistry } from "./registry";
import { IngestionError } from "./ingest";

const prefix = "/extension-registry/v1/";
const types: Record<string, string> = {
  json: "application/json",
  js: "text/plain; charset=utf-8",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
};
export function registryHandler(env: NodeJS.ProcessEnv) {
  const base = env.EXTENSION_REGISTRY_URL?.replace(/\/?$/, "/");
  const bucket = env.REGISTRY_PRIVATE_BUCKET;
  if (!base || !bucket) return null;
  if (
    bucket === env.S3_BUCKET ||
    base !== new URL(base).origin + prefix ||
    !base.startsWith("https://")
  )
    throw Error("Invalid registry hosting configuration");
  const auth = records(env);
  const registry = createRegistry(base, bucketStorage(bucket), auth.journal);
  const origin = env.RECORDS_ORIGIN || "https://seedbible.org";
  return serveRegistry(origin, registry, auth.identify);
}

export function serveRegistry(
  origin: string,
  registry: ReturnType<typeof createRegistry>,
  identify: ReturnType<typeof records>["identify"]
) {
  return async (req: IncomingMessage, res: ServerResponse, path: string) => {
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Type", "application/json");
    try {
      const name = path.slice(prefix.length);
      if (req.method === "GET" && name !== "manage") {
        const data = await registry.read(name);
        res.setHeader("Access-Control-Allow-Origin", "*");
        res.setHeader(
          "Content-Type",
          types[name.split(".").pop()!] || "application/octet-stream"
        );
        res.setHeader(
          "Cache-Control",
          name === "catalog.json"
            ? "no-cache"
            : "public, max-age=31536000, immutable"
        );
        res.end(data);
        return;
      }
      if (name !== "manage" || req.headers.origin !== origin)
        throw new RegistryError(403, "Use the official Seed Bible site.");
      res.setHeader("Access-Control-Allow-Origin", origin);
      if (req.method === "OPTIONS") {
        res.setHeader(
          "Access-Control-Allow-Headers",
          "Authorization, Content-Type"
        );
        res.setHeader("Access-Control-Allow-Methods", "POST");
        res.end();
        return;
      }
      if (
        req.method !== "POST" ||
        !req.headers["content-type"]?.startsWith("application/json")
      )
        throw new RegistryError(400, "Expected JSON.");
      const caller = await identify(
        req.headers.authorization?.match(/^Bearer (.+)$/)?.[1] ?? ""
      );
      const parts: Buffer[] = [];
      let size = 0;
      for await (const part of req) {
        size += part.length;
        if (size > 26 * 1024 * 1024)
          throw new RegistryError(413, "Package exceeds the upload limit.");
        parts.push(part);
      }
      let body;
      try {
        body = JSON.parse(Buffer.concat(parts).toString());
      } catch {
        throw new RegistryError(400, "Invalid request.");
      }
      if (
        body?.action === "preview" &&
        typeof body.path === "string" &&
        typeof body.key === "string"
      ) {
        const bytes = await registry.read(body.path, { key: body.key, caller });
        res.setHeader("Content-Type", "application/octet-stream");
        res.setHeader("Content-Disposition", "attachment");
        res.end(bytes);
        return;
      }
      res.end(JSON.stringify(await registry.run(caller, body)));
    } catch (e) {
      res.statusCode =
        e instanceof RegistryError
          ? e.status
          : e instanceof IngestionError
            ? 400
            : 503;
      res.end(
        JSON.stringify({
          error:
            e instanceof RegistryError || e instanceof IngestionError
              ? e.message
              : "Registry unavailable. Refresh to check the last decision.",
        })
      );
    }
  };
}
export const registryPath = prefix;
