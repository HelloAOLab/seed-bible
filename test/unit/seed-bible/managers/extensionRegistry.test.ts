import { safeLocalStorage } from "@packages/seed-bible/seed-bible/app/ssrEnv";
import {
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
  beforeEach(() => {
    request.mockReset();
    vi.stubGlobal("fetch", request);
    const cache = new Map<string, string>();
    vi.spyOn(safeLocalStorage, "getItem").mockImplementation(
      (key) => cache.get(key) ?? null
    );
    vi.spyOn(safeLocalStorage, "setItem").mockImplementation((key, value) => {
      cache.set(key, value);
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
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
    expect(safeLocalStorage.getItem).not.toHaveBeenCalled();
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
    const registry = create();
    expect(registry.status.value).toBe("stale");
    expect(await registry.getCurrentRelease(id)).toBeNull();
    expect(registry.listings.value).toEqual(catalog.listings);
    expect(create().listings.value).toEqual(catalog.listings);
    expect(createExtensionRegistry(baseUrl + "other/").listings.value).toEqual(
      []
    );
    expect(request).toHaveBeenCalledTimes(2);
  });
  it("discards corrupt cache, retries offline failures, and persists an empty catalog", async () => {
    vi.mocked(safeLocalStorage.getItem).mockReturnValueOnce("{");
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
    expect(create().listings.value).toEqual([]);
    expect(create().status.value).toBe("stale");
  });
  it("keeps validated results in memory when the device cache is full", async () => {
    vi.mocked(safeLocalStorage.setItem).mockImplementation(() => {
      throw new Error("quota");
    });
    request.mockResolvedValueOnce(Response.json(catalog));
    const registry = create();
    expect(await registry.refresh()).toBe(true);
    expect(registry.listings.value).toEqual(catalog.listings);
  });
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
