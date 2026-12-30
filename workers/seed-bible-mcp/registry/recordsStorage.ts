import { Buffer } from "node:buffer";
import { z } from "zod/v4";
import { conflict, digest, type Storage } from "./storage";
import { UNSAFE_UPLOAD_HEADERS } from "../src/seed-bible-records";

const reference = z.object({
  fileName: z.string().min(1),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  size: z
    .int()
    .positive()
    .max(10 * 1024 * 1024),
});
const signed = z.object({
  url: z.url().startsWith("https://"),
  method: z.string(),
  headers: z.record(z.string(), z.string()),
});

// The signed file request is separate from the authenticated Records call.
// Never send the service session to object storage or persist a signed URL.
async function transfer(details: unknown, bytes?: Uint8Array) {
  const { url, method, headers } = signed.parse(details);
  const safe = new Headers();
  for (const [key, value] of Object.entries(headers)) {
    if (!UNSAFE_UPLOAD_HEADERS.has(key.toLowerCase())) safe.set(key, value);
  }
  const result = await fetch(url, {
    method,
    headers: safe,
    redirect: "manual",
    signal: AbortSignal.timeout(30000),
    body: bytes ? new Uint8Array(bytes) : undefined,
  });
  if (!result.ok) throw Error("Registry file transfer failed");
  return result;
}

export function recordsStorage(
  recordName: string | undefined,
  call: (
    procedure: string,
    input: Record<string, unknown>
  ) => Promise<Record<string, unknown>>,
  save: (address: string, data: unknown) => Promise<void>
): Storage {
  const index = "index.json";
  async function lookup(key: string) {
    const result = await call("getData", {
      recordName,
      address: "registry/v1/" + key,
    });
    if (result.success === false && result.errorCode === "data_not_found")
      return null;
    if (result.success !== true || result.data == null)
      throw Error("Registry record unavailable");
    return result.data;
  }
  return {
    async read(key) {
      const data = await lookup(key);
      if (data === null) return null;
      if (key === index) {
        if (typeof data !== "string") throw Error("Invalid registry index");
        const bytes = Buffer.from(data);
        return { bytes, etag: digest(bytes) };
      }
      const ref = reference.parse(data);
      const file = await call("getFile", {
        recordName,
        fileName: ref.fileName,
      });
      if (file.success !== true)
        throw Error("Private registry file unavailable");
      const response = await transfer({
        url: file.requestUrl,
        method: file.requestMethod,
        headers: file.requestHeaders,
      });
      const reader = response.body?.getReader();
      if (!reader) throw Error("Missing registry file");
      const bytes = new Uint8Array(ref.size);
      let offset = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value.byteLength > bytes.length - offset) {
          await reader.cancel();
          throw Error("Registry file exceeds recorded size");
        }
        bytes.set(value, offset);
        offset += value.byteLength;
      }
      if (offset !== ref.size || digest(bytes) !== ref.sha256)
        throw Error("Registry file integrity mismatch");
      return { bytes, etag: ref.sha256 };
    },
    async write(key, bytes, expected) {
      // RegistryWriter serializes the whole operation. This comparison detects
      // stale snapshots, but getData + recordData alone is not an atomic update.
      const prior = await lookup(key);
      const address = "registry/v1/" + key;
      if (key === index) {
        if (prior !== null && typeof prior !== "string")
          throw Error("Invalid registry index");
        if ((prior === null ? undefined : digest(prior)) !== expected)
          conflict();
        await save(address, Buffer.from(bytes).toString("utf8"));
        return;
      }
      if (prior !== null || expected !== undefined) conflict();
      const sha256 = digest(bytes);
      const file = await call("recordFile", {
        recordKey: recordName,
        fileSha256Hex: sha256,
        fileByteLength: bytes.length,
        fileMimeType: "application/octet-stream",
        markers: ["private"],
      });
      let fileName;
      if (file.success === true) {
        const response = await transfer(
          {
            url: file.uploadUrl,
            method: file.uploadMethod,
            headers: file.uploadHeaders,
          },
          bytes
        );
        await response.body?.cancel();
        fileName = file.fileName;
      } else if (file.errorCode === "file_already_exists") {
        fileName = file.existingFileName;
      } else throw Error("Registry file upload refused");
      await save(
        address,
        reference.parse({ fileName, sha256, size: bytes.length })
      );
    },
  };
}
