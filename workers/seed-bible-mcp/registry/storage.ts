import { createHash } from "node:crypto";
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
