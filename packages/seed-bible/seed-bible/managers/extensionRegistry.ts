import { batch, signal, type ReadonlySignal } from "@preact/signals";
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
  // A slow connection can keep making progress for minutes. Only abort
  // when the host stops sending headers or bytes for an entire interval.
  const controller = new AbortController();
  const abort = () => controller.abort();
  let timer = setTimeout(abort, 15_000);
  const resetTimer = () => {
    clearTimeout(timer);
    timer = setTimeout(abort, 15_000);
  };
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    const response = await fetch(url, {
      credentials: "omit",
      referrerPolicy: "no-referrer",
      redirect: "error",
      cache,
      signal: controller.signal,
    });
    if (response.status !== 200 || !response.body)
      throw new Error("Registry artifact unavailable.");
    resetTimer();
    const reader = response.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value.byteLength) continue;
      resetTimer();
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new Error("Registry artifact exceeds its size limit.");
      }
      chunks.push(value);
    }
  } finally {
    clearTimeout(timer);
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

type Catalog = NonNullable<ReturnType<typeof parseRegistryCatalog>>;
const catalogCache = "seed-bible-extension-registry-v1";
const legacyPrefix = "seed-bible:extension-registry:v1:";

async function readCatalog(url: string) {
  try {
    const cache = await caches.open(catalogCache);
    const response = await cache.match(url);
    return response ? parseRegistryCatalog(await response.json()) : null;
  } catch {
    return null;
  }
}

// Release the space occupied by every old registry URL. Keep the current
// snapshot available for offline browsing until the first network refresh.
function takeLegacyCatalog(baseUrl: string) {
  try {
    if (typeof localStorage === "undefined") return null;
    let raw: string | null = null;
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (!key?.startsWith(legacyPrefix)) continue;
      if (key === legacyPrefix + baseUrl) raw = localStorage.getItem(key);
      localStorage.removeItem(key);
    }
    return raw ? parseRegistryCatalog(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

async function saveCatalog(url: string, catalog: Catalog) {
  try {
    const cache = await caches.open(catalogCache);
    await cache.put(url, Response.json(catalog));
  } catch {
    // Private browsing and quota failures must not prevent installation.
  }
}

declare const __EXTENSION_REGISTRY_URL__: string | null;
export function createExtensionRegistry(
  configuredUrl: string | null = typeof __EXTENSION_REGISTRY_URL__ === "string"
    ? __EXTENSION_REGISTRY_URL__
    : null
): ExtensionRegistry {
  const baseUrl = registryBase(configuredUrl);
  const url = baseUrl && baseUrl + "catalog.json";
  const legacy = baseUrl ? takeLegacyCatalog(baseUrl) : null;
  const listings = signal<readonly RegistryListing[]>(legacy?.listings ?? []);
  const status = signal<RegistryStatus>(
    !url ? "disabled" : legacy ? "stale" : "idle"
  );
  const hasCatalog = signal(!!legacy);
  let networkLoaded = false;
  // Serialize migration and refresh writes without blocking live approvals.
  let writes = Promise.resolve();
  const persist = (catalog: Catalog) => {
    if (url) writes = writes.then(() => saveCatalog(url, catalog));
  };
  if (url) {
    void readCatalog(url).then((cached) => {
      // A network refresh can finish before this asynchronous read.
      if (networkLoaded) return;
      if (cached) {
        hasCatalog.value = true;
        batch(() => {
          listings.value = cached.listings;
          if (status.peek() !== "loading") status.value = "stale";
        });
      } else if (legacy) persist(legacy);
    });
  }
  let pending: Promise<boolean> | undefined;

  // Share one revalidation across simultaneous restores. A successful empty
  // catalog withdraws all offers. A failed one never authorizes a new install.
  function refresh(): Promise<boolean> {
    if (!url) return Promise.resolve(false);
    if (pending) return pending;
    pending = readJson(url, 4 * MiB, "no-cache")
      .then(parseRegistryCatalog)
      .catch(() => null)
      .then((next) => {
        batch(() => {
          pending = undefined;
          if (!next) {
            status.value = hasCatalog.peek() ? "stale" : "error";
            return;
          }
          networkLoaded = true;
          hasCatalog.value = true;
          persist(next);
          listings.value = next.listings;
          status.value = "ready";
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

// A public mirror is never a destination for a Seed Bible session key.
// Route this path to the MCP worker on the app's own domain.
export function registryManagementPath(
  base: string | null | undefined,
  origin: string
) {
  return origin.startsWith("https://") &&
    base === origin + "/extension-registry/v1/"
    ? "/extension-registry/v1/manage"
    : null;
}
