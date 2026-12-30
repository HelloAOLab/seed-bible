import { Buffer } from "node:buffer";
import stringify from "@casual-simulation/fast-json-stable-stringify";
import { randomUUID } from "node:crypto";
import * as z from "zod/v4";
import {
  parseSubmission,
  verifyAssets,
  type RegistryRuntime,
  verifySource,
  IngestionError,
} from "./ingest";
import { digest, RegistryError } from "./storage";
import type { Submission } from "../../../packages/seed-bible/seed-bible/registry/contracts";

export const upload = z.strictObject({
  category: z.string(),
  source: z.string().optional(),
  files: z.record(z.string().regex(/^[\w.-]+$/), z.string()),
});
export type Upload = z.infer<typeof upload>;
export function candidate(
  base: string,
  user: string,
  input: Upload,
  publisherBase = base
) {
  if (Object.keys(input.files).length > 11)
    throw new IngestionError(
      "Choose one bundle, its manifest and referenced media."
    );
  const files = new Map(
    Object.entries(input.files).map(([name, value]) => [
      "./" + name,
      Buffer.from(value, "base64"),
    ])
  );
  const set = files.get("./extension-set.json");
  if (!set || set.length > 256 * 1024)
    throw new IngestionError(
      "Select extension-set.json and the compiled files in dist/site."
    );
  let manifest;
  try {
    manifest = JSON.parse(new TextDecoder("utf8", { fatal: true }).decode(set));
  } catch {
    throw new IngestionError("Invalid extension-set.json.");
  }
  const extension = manifest?.extensions?.[0];
  if (
    !extension?.meta?.id ||
    manifest.id !== extension.meta.id ||
    !Array.isArray(manifest.extensions) ||
    manifest.extensions.length !== 1
  )
    throw new IngestionError("Choose one packaged extension.");
  const source =
    input.source ||
    publisherBase + "publishers/" + digest(user) + "/extension-set.json";
  if (input.source && new URL(base).origin === URL.parse(input.source)?.origin)
    throw new IngestionError("Use a separate publisher host.");
  const media = Object.fromEntries(
    [...files]
      .filter(([name]) => /\.(png|webp|jpe?g)$/.test(name))
      .map(([name, bytes]) => [name, digest(bytes)])
  );
  const item = parseSubmission(
    {
      schemaVersion: 1,
      source,
      extension,
      media,
      editorial: { category: input.category },
      listed: true,
    },
    base
  );
  if (
    [...files.keys()].some(
      (name) =>
        name !== "./extension-set.json" &&
        name !== extension.url &&
        !Object.hasOwn(media, name)
    )
  )
    throw new IngestionError(
      "Choose only the manifest, its bundle and referenced images."
    );
  return { item, files };
}
export type Challenge = {
  owner: string;
  proof: string;
  token: string;
  expires: number;
};
export async function freeze(
  runtime: RegistryRuntime,
  base: string,
  user: string,
  input: Upload,
  challenge?: Challenge,
  publisherBase = base
) {
  const { item, files } = candidate(base, user, input, publisherBase);
  if (
    input.source &&
    (!challenge ||
      challenge.owner !== user ||
      challenge.expires < Date.now() ||
      challenge.proof !== item.proof)
  )
    throw new RegistryError(400, "Request a new proof for this release.");
  const assets = input.source
    ? await verifySource({ ...item, proof: challenge!.token }, runtime)
    : await verifyAssets(item, runtime, async (url) => {
        const file = files.get("./" + new URL(url).pathname.split("/").pop());
        if (!file)
          throw new IngestionError(
            "Select the packaged JavaScript file and all referenced images."
          );
        return file;
      });
  const json = Buffer.from(stringify(item.release));
  if (json.length > 1024 * 1024)
    throw new IngestionError("Release exceeds 1 MiB.");
  assets.set("releases/" + item.release.releaseId + ".json", json);
  const submission: Submission = {
    key: randomUUID(),
    owner: user,
    listing: item.listing,
    release: item.release,
    status: "pending",
    submitted: new Date().toISOString(),
  };
  return { submission, assets };
}
