import {
  registryManagementPath,
  createExtensionRegistry,
  readRegistryRelease,
  fetchRegistryBundle,
} from "@packages/seed-bible/seed-bible/managers/extensionRegistry";
import {
  registryReleaseId,
  registryBundlePath,
  type HostedRegistryListing,
  type RegistryListing,
} from "@packages/seed-bible/seed-bible/managers/extensionRegistrySchema";

const baseUrl = "https://example.org/store/";
const id = "https://example.org/tools/#atlas";
const translations = { en: { title: "Atlas", description: "Places on a map" } };
const snapshot = {
  schemaVersion: 1,
  id,
  publisherId: "author",
  extension: {
    url: "https://example.org/tools/atlas.js",
    meta: {
      id,
      version: "1.0",
      integrity: `sha384-${"A".repeat(64)}`,
      translations,
    },
  },
} as const;
const releaseId = registryReleaseId(snapshot);
const release = { ...snapshot, releaseId };
const hosted: HostedRegistryListing = {
  schemaVersion: 1,
  id,
  kind: "hosted",
  version: "1.0",
  publisherId: "author",
  translations,
  releaseId,
  editorial: { category: "visual" },
};
const builtin: RegistryListing = {
  schemaVersion: 1,
  kind: "builtin",
  id: "atlas",
  editorial: { category: "study" },
};
const catalog = { schemaVersion: 1, listings: [builtin, hosted] };
const create = () => createExtensionRegistry(baseUrl);
describe("static registry", () => {
  const request = vi.fn<typeof fetch>();
  const entries = new Map<string, Response>();
  const cache = {
    match: vi.fn(async (url: string) => entries.get(url)?.clone()),
    put: vi.fn(async (url: string, response: Response) => {
      entries.set(url, response);
    }),
  };
  const open = vi.fn(async () => cache);
  const storage = new Map<string, string>();
  const setItem = vi.fn();
  beforeEach(() => {
    entries.clear();
    storage.clear();
    vi.clearAllMocks();
    request.mockReset();
    vi.stubGlobal("fetch", request);
    vi.stubGlobal("caches", { open });
    vi.stubGlobal("localStorage", {
      get length() {
        return storage.size;
      },
      key: (i: number) => [...storage.keys()][i],
      getItem: (key: string) => storage.get(key) ?? null,
      removeItem: (key: string) => storage.delete(key),
      setItem,
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it.each([
    null,
    "",
    "http://example.org",
    "/catalog",
    "https://key@example.org",
    "https://example.org/?key=x",
    "https://example.org/#fragment",
  ])("disables discovery for %s", async (url) => {
    const registry = createExtensionRegistry(url);
    expect(registry.status.value).toBe("disabled");
    expect(await registry.refresh()).toBe(false);
    expect(await registry.getCurrentRelease(id)).toBeNull();
    expect(await registry.getRelease(id, releaseId)).toBeNull();
    expect(open).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });
  it("shares a single anonymous revalidation and requests only the selected manifest", async () => {
    const registry = createExtensionRegistry(baseUrl.slice(0, -1));
    request
      .mockResolvedValueOnce(Response.json(catalog))
      .mockResolvedValueOnce(Response.json(release));
    const refresh = registry.refresh();
    expect(registry.status.value).toBe("loading");
    const current = registry.getCurrentRelease(id, releaseId);
    expect(await refresh).toBe(true);
    expect(await current).toEqual(release);
    expect(registry.status.value).toBe("ready");
    expect(request.mock.calls.map(([url]) => url)).toEqual([
      baseUrl + "catalog.json",
      baseUrl + "releases/" + releaseId + ".json",
    ]);
    for (const [, options] of request.mock.calls)
      expect(options).toMatchObject({
        credentials: "omit",
        referrerPolicy: "no-referrer",
        redirect: "error",
      });
    expect(request.mock.calls[0]![1]?.cache).toBe("no-cache");
  });
  it.each([
    { schemaVersion: 2, listings: [] },
    { ...catalog, listings: [hosted, hosted] },
    { ...catalog, listings: [builtin, { ...hosted, version: "" }] },
    { ...catalog, privateNotes: "no" },
    { listings: [] },
  ])("retains the complete catalog on invalid refresh %#", async (invalid) => {
    request
      .mockResolvedValueOnce(Response.json(catalog))
      .mockResolvedValueOnce(Response.json(invalid));
    await create().refresh();
    await vi.waitFor(() => expect(entries.size).toBe(1));
    const registry = create();
    await vi.waitFor(() => expect(registry.status.value).toBe("stale"));
    expect(await registry.getCurrentRelease(id)).toBeNull();
    expect(registry.listings.value).toEqual(catalog.listings);
    expect(cache.put).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledTimes(2);
  });
  it("discards corrupt cache, retries offline failures, and persists an empty catalog", async () => {
    entries.set(baseUrl + "catalog.json", new Response("{"));
    const registry = create();
    request
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(Response.json(catalog))
      .mockResolvedValueOnce(new Response("truncated"))
      .mockResolvedValueOnce(Response.json({ ...catalog, listings: [] }));
    expect(await registry.refresh()).toBe(false);
    expect(registry.status.value).toBe("error");
    expect(await registry.refresh()).toBe(true);
    expect(await registry.refresh()).toBe(false);
    expect(registry.status.value).toBe("stale");
    expect(await registry.refresh()).toBe(true);
    await vi.waitFor(() => expect(cache.put).toHaveBeenCalledTimes(2));
    const restored = create();
    await vi.waitFor(() => expect(restored.status.value).toBe("stale"));
    expect(restored.listings.value).toEqual([]);
  });
  it("keeps validated results in memory when the device cache is full", async () => {
    cache.put.mockRejectedValueOnce(new Error("quota"));
    request.mockResolvedValueOnce(Response.json(catalog));
    const registry = create();
    expect(await registry.refresh()).toBe(true);
    expect(registry.listings.value).toEqual(catalog.listings);
  });
  it("stores a large catalog outside localStorage and scopes offline reads by URL", async () => {
    const large = {
      ...hosted,
      translations: {
        en: { title: "Atlas", description: "x".repeat(3 * 1024 * 1024) },
      },
    };
    request.mockResolvedValueOnce(
      Response.json({ schemaVersion: 1, listings: [large] })
    );
    expect(await create().refresh()).toBe(true);
    await vi.waitFor(() => expect(entries.size).toBe(1));
    expect(setItem).not.toHaveBeenCalled();
    request.mockRejectedValue(new Error("offline"));
    const restored = create();
    expect(await restored.refresh()).toBe(false);
    await vi.waitFor(() => expect(restored.status.value).toBe("stale"));
    expect(restored.listings.value).toEqual([large]);
    const other = createExtensionRegistry(baseUrl + "other/");
    expect(await other.refresh()).toBe(false);
    expect(other.listings.value).toEqual([]);
  });
  it("migrates only the configured catalog and frees legacy keys without touching reader data", async () => {
    const prefix = "seed-bible:extension-registry:v1:";
    storage.set(prefix + baseUrl, JSON.stringify(catalog));
    storage.set(
      prefix + "https://old.example/",
      JSON.stringify({ ...catalog, listings: [] })
    );
    storage.set("sb-extension-sources", "reader data");
    const registry = create();
    expect(registry.listings.value).toEqual(catalog.listings);
    await vi.waitFor(() => expect(cache.put).toHaveBeenCalledOnce());
    expect([...storage]).toEqual([["sb-extension-sources", "reader data"]]);
    expect(await entries.get(baseUrl + "catalog.json")?.json()).toEqual(
      catalog
    );
  });
  it("allows a failed refresh to finish while offline storage is still opening", async () => {
    const delayed = Promise.withResolvers<Response>();
    cache.match.mockReturnValueOnce(delayed.promise);
    request.mockRejectedValueOnce(new Error("offline"));
    const registry = create();
    expect(await registry.refresh()).toBe(false);
    delayed.resolve(Response.json(catalog));
    await vi.waitFor(() => expect(registry.status.value).toBe("stale"));
    expect(registry.listings.value).toEqual(catalog.listings);
  });
  it("does not let delayed cache reads undo a withdrawal", async () => {
    const delayed = Promise.withResolvers<Response>();
    cache.match.mockReturnValueOnce(delayed.promise);
    request.mockResolvedValueOnce(Response.json({ ...catalog, listings: [] }));
    const registry = create();
    expect(await registry.refresh()).toBe(true);
    const stale = Response.json(catalog);
    delayed.resolve(stale);
    await vi.waitFor(() => expect(stale.bodyUsed).toBe(true));
    expect(registry.status.value).toBe("ready");
    expect(registry.listings.value).toEqual([]);
  });
  it("finishes a download lasting over 15 seconds when bytes keep arriving", async () => {
    vi.useFakeTimers();
    let body!: ReadableStreamDefaultController<Uint8Array>;
    request.mockImplementationOnce(
      async (_, options) =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              body = controller;
              options?.signal?.addEventListener("abort", () =>
                controller.error(new Error("aborted"))
              );
            },
          })
        )
    );
    const download = fetchRegistryBundle(
      baseUrl,
      snapshot.extension.meta.integrity
    );
    for (const byte of [1, 2, 3]) {
      await vi.advanceTimersByTimeAsync(10000);
      body.enqueue(Uint8Array.of(byte));
    }
    body.close();
    expect(new Uint8Array(await download)).toEqual(Uint8Array.of(1, 2, 3));
    expect(vi.getTimerCount()).toBe(0);
  });
  it.each(["headers", "body"])(
    "aborts stalled %s and releases the timer",
    async (phase) => {
      vi.useFakeTimers();
      request.mockImplementationOnce(
        (_, options) =>
          new Promise<Response>((resolve, reject) => {
            const signal = options!.signal!;
            if (phase === "headers")
              signal.addEventListener("abort", () => reject(signal.reason));
            else
              resolve(
                new Response(
                  new ReadableStream({
                    start(controller) {
                      controller.enqueue(Uint8Array.of(1));
                      signal.addEventListener("abort", () =>
                        controller.error(signal.reason)
                      );
                    },
                  })
                )
              );
          })
      );
      const failed = expect(
        fetchRegistryBundle(baseUrl, snapshot.extension.meta.integrity)
      ).rejects.toMatchObject({ name: "AbortError" });
      await vi.advanceTimersByTimeAsync(15000);
      await failed;
      expect(vi.getTimerCount()).toBe(0);
    }
  );
  it("rejects oversize decoded content without relying on response headers", async () => {
    request.mockResolvedValueOnce(
      new Response(" ".repeat(4 * 1024 * 1024) + JSON.stringify(catalog))
    );
    expect(await create().refresh()).toBe(false);
  });
  it("rejects a withdrawal during manifest download", async () => {
    let finish!: (r: Response) => void;
    request
      .mockResolvedValueOnce(Response.json(catalog))
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            finish = resolve;
          })
      )
      .mockResolvedValueOnce(Response.json({ ...catalog, listings: [] }));
    const registry = create();
    const pending = registry.getCurrentRelease(id);
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    await registry.refresh();
    finish(Response.json(release));
    expect(await pending).toBeNull();
  });
  it.each([
    { version: "2" },
    { publisherId: "another" },
    { releaseId: "a".repeat(64) },
  ])("rejects a manifest inconsistent with its offer %#", async (patch) => {
    request
      .mockResolvedValueOnce(
        Response.json({ ...catalog, listings: [{ ...hosted, ...patch }] })
      )
      .mockResolvedValueOnce(Response.json(release));
    expect(await create().getCurrentRelease(id)).toBeNull();
  });
  it("allows a verified restore without a catalog but never substitutes another identity or digest", async () => {
    const registry = create();
    request.mockImplementation(async () => Response.json(release));
    expect(await registry.getRelease(id, releaseId)).toEqual(release);
    expect(await registry.getRelease(id + "x", releaseId)).toBeNull();
    request.mockResolvedValueOnce(
      Response.json({ ...release, publisherId: "changed" })
    );
    expect(await registry.getRelease(id, releaseId)).toBeNull();
    expect(await readRegistryRelease(baseUrl, "../catalog")).toBeNull();
    expect(request).toHaveBeenCalledTimes(3);
  });
  it("binds the bundle path to the entire SRI digest", async () => {
    const integrity =
      "sha256-" +
      btoa(String.fromCharCode(...Array.from({ length: 32 }, (_, i) => i)));
    const path =
      "bundles/000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f.js";
    expect(registryBundlePath(integrity)).toBe(path);
    request.mockResolvedValueOnce(new Response("unavailable", { status: 404 }));
    await expect(fetchRegistryBundle(baseUrl, integrity)).rejects.toThrow();
    expect(request).toHaveBeenCalledWith(
      baseUrl + path,
      expect.objectContaining({ credentials: "omit", redirect: "error" })
    );
  });
});

it("keeps signed-in MCP operations off catalog mirrors", () => {
  const origin = "https://seedbible.org";
  const path = "/extension-registry/v1/";
  expect(registryManagementPath(origin + path, origin)).toBe(path + "manage");
  for (const base of [
    null,
    origin + ".example.org" + path,
    origin + "/mirror/",
  ])
    expect(registryManagementPath(base, origin)).toBeNull();
});
