import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { serveRegistry } from "./http";
import { nativeRuntime } from "./native";
import {
  createRegistry,
  type Journal,
} from "../../workers/seed-bible-mcp/registry/registry";
import {
  conflict,
  digest,
  RegistryError,
  type Storage,
} from "../../workers/seed-bible-mcp/registry/storage";

// Only the loopback launcher imports this adapter. Keep private files outside
// Vite's workspace and map object keys to opaque filenames.
export function localStorage(root: string): Storage {
  mkdirSync(root, { recursive: true, mode: 0o700 });
  function read(key: string) {
    try {
      const bytes = readFileSync(join(root, digest(key)));
      return { bytes, etag: digest(bytes) };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }
  return {
    async read(key) {
      return read(key);
    },
    async write(key, bytes, expected) {
      // No yield between compare and atomic replacement on this single server.
      if (read(key)?.etag !== expected) conflict();
      const temp = join(root, randomUUID());
      writeFileSync(temp, bytes, { mode: 0o600 });
      renameSync(temp, join(root, digest(key)));
    },
  };
}

export function localHandler(root: string, origin: string) {
  const journal: Journal = async (event) => {
    const name = randomUUID() + ".json";
    writeFileSync(join(root, name), JSON.stringify(event, null, 2), {
      flag: "wx",
      mode: 0o600,
    });
    return name;
  };
  const registry = createRegistry(
    origin + "/extension-registry/v1/",
    localStorage(root),
    journal,
    nativeRuntime,
    "https://registry.invalid/"
  );
  return serveRegistry(origin, registry, async (token) => {
    if (token !== "local-publisher" && token !== "local-admin")
      throw new RegistryError(401, "Choose a local registry identity.");
    return { user: token, admin: token === "local-admin" };
  });
}
