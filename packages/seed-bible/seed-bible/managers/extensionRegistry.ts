import { batch, signal, type ReadonlySignal } from "@preact/signals";
import { safeLocalStorage } from "../app/ssrEnv";
import {
  parseRegistryCatalog,
  parseRegistryRelease,
  registryBundlePath,
  verifyRegistryRelease,
  type RegistryListing,
  type RegistryRelease,
} from "./extensionRegistrySchema";

export type RegistryStatus =
  | "disabled"
  | "idle"
  | "loading"
  | "ready"
  | "stale"
  | "error";

export interface ExtensionRegistry {
  baseUrl: string | null;
  /** Includes an authoritative empty response, even during revalidation. */
  hasCatalog: ReadonlySignal<boolean>;
  listings: ReadonlySignal<readonly RegistryListing[]>;
  status: ReadonlySignal<RegistryStatus>;
  refresh(): Promise<boolean>;
  getRelease(id: string, releaseId: string): Promise<RegistryRelease | null>;
  getCurrentRelease(
    id: string,
    expectedReleaseId?: string
  ): Promise<RegistryRelease | null>;
}

function registryBase(value: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      /[?#]/.test(url.href)
    )
      return null;
    if (!url.pathname.endsWith("/")) url.pathname += "/";
    return url.href;
  } catch {
    return null;
  }
}

const MiB = 1024 * 1024;

// Count decoded bytes as they arrive, including when a CDN compresses JSON
// or omits Content-Length. Never follow redirects to another artifact host.
async function readArtifact(url: string, limit: number, cache: RequestCache) {
  const response = await fetch(url, {
    credentials: "omit",
    referrerPolicy: "no-referrer",
    redirect: "error",
    cache,
    signal: AbortSignal.timeout(15000),
  });
  if (response.status !== 200 || !response.body)
    throw new Error("Registry artifact unavailable.");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new Error("Registry artifact exceeds its size limit.");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes.buffer;
}

async function readJson(url: string, limit: number, cache: RequestCache) {
  const bytes = await readArtifact(url, limit, cache);
  return JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  ) as unknown;
}

export async function fetchRegistryBundle(baseUrl: string, integrity: string) {
  const base = registryBase(baseUrl);
  if (!base) throw new Error("Invalid registry URL.");
  return readArtifact(
    base + registryBundlePath(integrity),
    10 * MiB,
    "default"
  );
}

export async function readRegistryRelease(
  baseUrl: string | null,
  releaseId: string
) {
  const base = registryBase(baseUrl);
  if (!base || !/^[a-f0-9]{64}$/.test(releaseId)) return null;
  try {
    const release = parseRegistryRelease(
      await readJson(base + "releases/" + releaseId + ".json", MiB, "default")
    );
    return release?.releaseId === releaseId &&
      (await verifyRegistryRelease(release))
      ? release
      : null;
  } catch {
    return null;
  }
}

function readCatalog(key: string) {
  try {
    return parseRegistryCatalog(
      JSON.parse(safeLocalStorage.getItem(key) ?? "null")
    );
  } catch {
    return null;
  }
}

declare const __EXTENSION_REGISTRY_URL__: string | null;
export function createExtensionRegistry(
  configuredUrl: string | null = typeof __EXTENSION_REGISTRY_URL__ === "string"
    ? __EXTENSION_REGISTRY_URL__
    : null
): ExtensionRegistry {
  const baseUrl = registryBase(configuredUrl);
  const key = `seed-bible:extension-registry:v1:${baseUrl}`;
  const catalog = baseUrl ? readCatalog(key) : null;
  const hasCatalog = signal(!!catalog);
  const listings = signal<readonly RegistryListing[]>(catalog?.listings ?? []);
  const status = signal<RegistryStatus>(
    !baseUrl ? "disabled" : catalog ? "stale" : "idle"
  );
  let pending: Promise<boolean> | undefined;

  // Share one revalidation across simultaneous restores. A successful empty
  // catalog withdraws all offers. A failed one never authorizes a new install.
  function refresh(): Promise<boolean> {
    if (!baseUrl) return Promise.resolve(false);
    if (pending) return pending;
    pending = readJson(baseUrl + "catalog.json", 4 * MiB, "no-cache")
      .then(parseRegistryCatalog)
      .catch(() => null)
      .then((next) => {
        batch(() => {
          pending = undefined;
          if (!next) {
            status.value = hasCatalog.peek() ? "stale" : "error";
            return;
          }
          hasCatalog.value = true;
          listings.value = next.listings;
          status.value = "ready";
          try {
            safeLocalStorage.setItem(key, JSON.stringify(next));
          } catch {
            // Keep the complete in-memory catalog even when storage is full.
          }
        });
        return !!next;
      });
    status.value = "loading";
    return pending;
  }

  async function getRelease(id: string, releaseId: string) {
    const release = await readRegistryRelease(baseUrl, releaseId);
    return release?.id === id ? release : null;
  }

  async function getCurrentRelease(id: string, expectedReleaseId?: string) {
    if (!(await refresh())) return null;
    const find = () => listings.peek().find((item) => item.id === id);
    const listing = find();
    if (
      listing?.kind !== "hosted" ||
      (expectedReleaseId !== undefined &&
        listing.releaseId !== expectedReleaseId)
    )
      return null;
    const release = await getRelease(id, listing.releaseId);
    // A refresh during the manifest request may have withdrawn the offer.
    const latest = find();
    return release &&
      latest?.kind === "hosted" &&
      latest.releaseId === release.releaseId &&
      latest.publisherId === release.publisherId &&
      latest.version === release.extension.meta.version &&
      listing.publisherId === release.publisherId &&
      listing.version === release.extension.meta.version
      ? release
      : null;
  }
  return {
    baseUrl,
    hasCatalog,
    listings,
    status,
    refresh,
    getRelease,
    getCurrentRelease,
  };
}
