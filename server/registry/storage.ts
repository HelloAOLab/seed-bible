import { createHash } from "node:crypto";
import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";

export const digest = (data: string | Uint8Array) =>
  createHash("sha256").update(data).digest("hex");
export class RegistryError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message);
  }
}
export function conflict(): never {
  throw new RegistryError(
    409,
    "The registry changed. Refresh before making another decision."
  );
}
export interface Storage {
  read(key: string): Promise<{ bytes: Uint8Array; etag: string } | null>;
  write(key: string, bytes: Uint8Array, etag?: string): Promise<void>;
}
// A dedicated private bucket, never the CDN's origin. Every write is conditional.
export function bucketStorage(Bucket: string): Storage {
  const client = new S3Client({});
  return {
    async read(Key) {
      try {
        const r = await client.send(new GetObjectCommand({ Bucket, Key }));
        if (!r.Body || !r.ETag) throw Error("Incomplete registry object");
        return { bytes: await r.Body.transformToByteArray(), etag: r.ETag };
      } catch (e) {
        if (e instanceof Error && e.name === "NoSuchKey") return null;
        throw e;
      }
    },
    async write(Key, Body, etag) {
      try {
        await client.send(
          new PutObjectCommand({
            Bucket,
            Key,
            Body,
            ChecksumSHA256: createHash("sha256").update(Body).digest("base64"),
            ...(etag ? { IfMatch: etag } : { IfNoneMatch: "*" }),
          })
        );
      } catch (e) {
        if (
          e instanceof Error &&
          ["PreconditionFailed", "ConditionalRequestConflict"].includes(e.name)
        )
          conflict();
        throw e;
      }
    },
  };
}
export async function archive(store: Storage, path: string, bytes: Uint8Array) {
  try {
    await store.write(path, bytes);
  } catch (e) {
    if (!(e instanceof RegistryError && e.status === 409)) throw e;
    const prior = await store.read(path);
    if (!prior || digest(prior.bytes) !== digest(bytes))
      throw Error("Archive conflict");
  }
}
