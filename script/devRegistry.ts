import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { localHandler } from "./registry/local";
import { samples } from "./registry/samples";

if (process.env.NODE_ENV === "production")
  throw Error("Local registry is development only.");
const root = join(homedir(), ".seed-bible", "dev-registry");
const data = join(root, "data");
if (process.argv.includes("--reset")) {
  rmSync(data, { recursive: true, force: true });
  console.log("Cleared local registry submissions, releases and audit events.");
} else {
  const origin = "https://127.0.0.1:8443";
  process.env.PORT = "8443";
  process.env.EXTENSION_REGISTRY_URL = origin + "/extension-registry/v1/";
  delete process.env.REGISTRY_PRIVATE_BUCKET;
  process.env.VITE_LOCAL_REGISTRY = "true";
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const key = join(root, "key.pem"),
    cert = join(root, "cert.pem");
  try {
    execFileSync(
      "mkcert",
      ["-key-file", key, "-cert-file", cert, "127.0.0.1"],
      { env: { ...process.env, TRUST_STORES: "system" } }
    );
  } catch {
    throw Error(
      "Install mkcert and run mkcert -install once before starting the local registry."
    );
  }
  const folder = join(root, "samples");
  await samples(folder);
  console.log("Upload both files from a version folder in", folder);
  const { startDevServer } = await import("../server/index");
  await startDevServer({
    origin,
    handler: localHandler(data, origin),
    tls: { key: readFileSync(key), cert: readFileSync(cert) },
  });
}
