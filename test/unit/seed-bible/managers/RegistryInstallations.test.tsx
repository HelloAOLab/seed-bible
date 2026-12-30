import {
  defineExtension,
  type SandboxContext,
} from "@packages/seed-bible/seed-bible/extensions";
import { createExtensionRegistry } from "@packages/seed-bible/seed-bible/managers/extensionRegistry";
import {
  registryBundlePath,
  registryReleaseId,
  parseRegistryRelease,
  type RegistryListing,
} from "@packages/seed-bible/seed-bible/managers/extensionRegistrySchema";
import {
  parseRegistrySource,
  registrySource,
} from "@packages/seed-bible/seed-bible/managers/extensionSources";
import { extensionReviewAddress } from "@packages/seed-bible/seed-bible/managers/ExtensionReviewsManager";
import { sourced, useSandboxHarness } from "./sandboxHarness";

vi.mock(
  "@packages/seed-bible/seed-bible/i18n/I18nManager",
  async (original) => ({
    ...(await original<object>()),
    addTranslations: vi.fn(),
    i18n: { language: "en", on: () => {} },
  })
);

describe("registry installations", () => {
  const h = useSandboxHarness();
  const id = sourced("guide");
  const baseUrl = "https://store.example.org/subpath/";
  const sources = () =>
    JSON.parse(localStorage.getItem("sb-extension-sources") ?? "{}");
  async function setup(optionalPermissions?: string[]) {
    const main = vi.fn();
    const extension = await h.publish(defineExtension({ main }), {
      id: "guide",
      version: "1",
      ...(optionalPermissions ? { optionalPermissions } : {}),
    });
    extension.meta.id = id;
    const snapshot = parseRegistryRelease({
      schemaVersion: 1,
      id,
      publisherId: "publisher",
      extension,
      releaseId: "0".repeat(64),
    })!;
    snapshot.releaseId = registryReleaseId(snapshot);
    const listing: RegistryListing = {
      schemaVersion: 1,
      kind: "hosted",
      id,
      version: "1",
      publisherId: "publisher",
      releaseId: snapshot.releaseId,
      translations: extension.meta.translations,
      editorial: { category: "visual" },
    };
    const builtin: RegistryListing = {
      schemaVersion: 1,
      kind: "builtin",
      id: "guide",
      editorial: { category: "study" },
    };
    let listed = true;
    h.archiveBundle(
      extension.url,
      baseUrl + registryBundlePath(snapshot.extension.meta.integrity)
    );
    const originalFetch = fetch;
    const readRegistry = vi.fn(async (url: string) => {
      if (url === baseUrl + "catalog.json")
        return Response.json({
          schemaVersion: 1,
          listings: listed ? [builtin, listing] : [builtin],
        });
      if (url === baseUrl + "releases/" + snapshot.releaseId + ".json")
        return Response.json(snapshot);
      return originalFetch(url);
    });
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) =>
        url.startsWith(baseUrl) ? readRegistry(url) : originalFetch(url)
      )
    );
    const registry = createExtensionRegistry(baseUrl);
    const hidden = new Set<string>();
    const manager = h.createManager({
      registry,
      isExtensionHidden: (key) => hidden.has(key),
    });
    return {
      registry,
      manager,
      snapshot,
      listing,
      main,
      readRegistry,
      hidden,
      extension,
      unlist: () => {
        listed = false;
      },
    };
  }

  it("keeps scoped store installs out of the default and restores scoped pins after unlisting", async () => {
    const { manager, registry, main, listing, unlist } = await setup();
    await registry.refresh();
    const install = () =>
      manager.installRegistryExtension(id, listing.releaseId, {
        customization: true,
      });
    expect(await install()).toBe(false);
    await manager.reconcileInstalledExtensions([], { scope: "reader" });
    expect(await install()).toBe(true);
    await manager.reconcileInstalledExtensions([id], { scope: "reader" });
    expect(sources()[id]).toBeUndefined();
    expect(manager.getRegistryCatalog()[0]).toMatchObject({
      installed: true,
      entry: { registryReleaseId: listing.releaseId },
      pin: { releaseId: listing.releaseId },
    });
    unlist();
    await registry.refresh();
    await manager.reconcileInstalledExtensions([], { scope: "reader" });
    expect(manager.getRegistryCatalog()).toEqual([]);
    expect(h.frames).toHaveLength(0);
    await manager.reconcileInstalledExtensions([id], { scope: "reader" });
    expect(main).toHaveBeenCalledTimes(2);
    await manager.reconcileInstalledExtensions(null);
    expect(manager.getRegistryCatalog()).toEqual([]);
    expect(h.frames).toHaveLength(0);
  });

  it("restores the default direct source after switching to the store in a customization", async () => {
    const { manager, listing, link, direct } = await directSetup();
    await manager.reconcileInstalledExtensions([id], { scope: "reader" });
    expect(
      await manager.installRegistryExtension(id, listing.releaseId, {
        customization: true,
      })
    ).toBe(true);
    expect(sources()[id]).toBe(link);
    await manager.reconcileInstalledExtensions(null);
    await vi.waitFor(() => expect(direct).toHaveBeenCalledTimes(2));
    expect(manager.sandboxPermissions.value[id]?.version).toBe("2");
  });

  it("forgets a removed customization pin without losing another profile's provenance", async () => {
    const { manager, listing, link } = await directSetup();
    await manager.reconcileInstalledExtensions([id], { scope: "reader" });
    await manager.installRegistryExtension(id, listing.releaseId, {
      customization: true,
    });
    manager.forgetCustomizationPin(id);
    await manager.reconcileInstalledExtensions([], { scope: "reader" });
    expect(
      JSON.parse(localStorage.getItem("sb-extension-sources:reader") ?? "{}")[
        id
      ]
    ).toBeUndefined();
    expect(sources()[id]).toBe(link);
  });

  it("offers a customization's private set while active without publishing it to discovery", async () => {
    const { manager, hidden } = await setup();
    const link = "https://example.com/private.json";
    const bundle = await h.publish(defineExtension({ main: vi.fn() }), {
      id: "guide",
    });
    h.hostSet(link, [bundle]);
    await manager.discoverExtensionSet(link);
    expect(manager.getRegistryCatalog()).toEqual([]);
    await manager.reconcileInstalledExtensions([], {
      scope: "reader",
      extensionSetUrls: [link],
    });
    expect(manager.getRegistryCatalog()).toMatchObject([
      { id, discoverable: true, installed: false, listing: null },
    ]);
    hidden.add(id);
    expect(manager.getRegistryCatalog()).toEqual([]);
    hidden.clear();
    await manager.reconcileInstalledExtensions([], { scope: "other" });
    expect(manager.getRegistryCatalog()).toEqual([]);
    expect(h.consent).not.toHaveBeenCalled();
  });

  it("inherits a moved customization's pins until the reader changes them", async () => {
    const { manager, main, listing, unlist } = await setup();
    await manager.reconcileInstalledExtensions([], { scope: "owner.reader" });
    await manager.installRegistryExtension(id, listing.releaseId, {
      customization: true,
    });
    await manager.reconcileInstalledExtensions(null);
    unlist();
    const moved = { scope: "studio.reader", previousScope: "owner.reader" };
    await manager.reconcileInstalledExtensions([id], moved);
    expect(main).toHaveBeenCalledTimes(2);
    manager.forgetCustomizationPin(id);
    await manager.reconcileInstalledExtensions([], moved);
    await manager.reconcileInstalledExtensions(null);
    await manager.reconcileInstalledExtensions([id], moved);
    expect(main).toHaveBeenCalledTimes(2);
    expect(manager.getRegistryCatalog()).toEqual([]);
  });

  it.each([true, false])(
    "stops stale target loops and retries shared pins in a new scope (shared: %s)",
    async (shared) => {
      const { manager, registry, main, listing } = await setup();
      const link = "https://example.com/previous.json";
      const other = vi.fn();
      h.hostSet(link, [
        await h.publish(defineExtension({ main: other }), { id: "other" }),
      ]);
      localStorage.setItem(
        "sb-extension-sources",
        JSON.stringify({
          [id]: registrySource({
            releaseId: listing.releaseId,
            publisherId: listing.publisherId,
            baseUrl,
          }),
        })
      );
      let resume!: () => void;
      const gate = new Promise<void>((resolve) => {
        resume = resolve;
      });
      const current = vi
        .spyOn(registry, "getCurrentRelease")
        .mockImplementationOnce(async () => {
          await gate;
          return null;
        });
      const before = manager.reconcileInstalledExtensions(
        [id, sourced("other")],
        { scope: "before", extensionSetUrls: [link] }
      );
      await vi.waitFor(() => expect(current).toHaveBeenCalledOnce());
      const after = manager.reconcileInstalledExtensions(shared ? [id] : [], {
        scope: "after",
      });
      resume();
      await Promise.all([before, after]);
      expect(other).not.toHaveBeenCalled();
      expect(main).toHaveBeenCalledTimes(shared ? 1 : 0);
    }
  );

  it("keeps the running release and its grant when a reader declines a new embed origin", async () => {
    const { manager, snapshot, listing, main } = await setup();
    const maps = "https://maps.example.com";
    const tours = "https://tours.example.com";
    const release = (origins: string[]) => {
      snapshot.extension.meta.permissions = ["embed:external"];
      snapshot.extension.meta.embedOrigins = origins;
      snapshot.releaseId = registryReleaseId(snapshot);
      listing.releaseId = snapshot.releaseId;
      return manager.installRegistryExtension(id, listing.releaseId);
    };

    h.consent.mockImplementationOnce(async (request) => {
      request.onAutoLoadChange!([maps]);
      return true;
    });
    expect(await release([maps])).toBe(true);
    const original = sources()[id];
    h.consent.mockImplementationOnce(async (request) => {
      request.onAutoLoadChange!([tours]);
      return false;
    });
    expect(await release([maps, tours])).toBe(false);
    expect(h.consent).toHaveBeenLastCalledWith(
      expect.objectContaining({
        reason: "update",
        newPermissions: [],
        newEmbedOrigins: [tours],
        registryReleaseId: listing.releaseId,
      })
    );
    expect(manager.sandboxPermissions.value[id]?.embedOrigins).toEqual([maps]);
    expect(manager.sandboxPermissions.value[id]?.autoLoadOrigins).toEqual([
      maps,
    ]);
    expect(sources()[id]).toBe(original);
    expect(main).toHaveBeenCalledOnce();
    expect(h.frames).toHaveLength(1);
    const running = () => main.mock.calls.at(-1)![0] as SandboxContext;
    const open = (url: string) => running().embeds.open({ url, title: "Map" });
    await expect(open(tours)).rejects.toMatchObject({
      code: "permission_denied",
    });
    const originalPane = await open(maps);
    await originalPane.close();

    expect(await release([maps, tours])).toBe(true);
    const approvedPane = await open(tours);
    await approvedPane.close();
    await expect(open("https://other.example.com")).rejects.toMatchObject({
      code: "permission_denied",
    });
    expect(manager.sandboxPermissions.value[id]?.autoLoadOrigins).toEqual([
      maps,
    ]);
    expect(h.consent).toHaveBeenCalledTimes(3);
    expect(manager.sandboxPermissions.value[id]?.embedOrigins).toEqual([
      maps,
      tours,
    ]);
  });

  it("merges only present built-ins and listed hosted identities without executing anything", async () => {
    const { registry, manager, main, hidden, readRegistry } = await setup();
    await registry.refresh();
    expect(manager.getRegistryCatalog().map((item) => item.id)).toEqual([id]);
    await manager.loadExtensionSet(
      {
        id: "bundle",
        extensions: [
          {
            import: async () => ({ default: () => {} }),
            meta: {
              id: "guide",
              translations: { en: { title: "Guide", description: "" } },
            },
          },
        ],
      },
      () => false
    );
    expect(manager.getRegistryCatalog().map((item) => item.id)).toEqual([
      "guide",
      id,
    ]);
    expect(main).not.toHaveBeenCalled();
    readRegistry.mockClear();
    hidden.add(id);
    expect(manager.getRegistryCatalog().map((item) => item.id)).toEqual([
      "guide",
    ]);
    expect(await manager.installRegistryExtension(id)).toBe(false);
    expect(readRegistry).not.toHaveBeenCalled();
  });

  it("ignores a registry source under a built-in ID", async () => {
    const { manager } = await setup();
    localStorage.setItem(
      "sb-extension-sources",
      JSON.stringify({
        guide: registrySource({
          baseUrl,
          publisherId: "publisher",
          releaseId: "a".repeat(64),
        }),
      })
    );
    expect(manager.getRegistryCatalog()).toEqual([]);
  });

  it("saves the installed ID alongside the pin before concurrent reconciliation", async () => {
    const { manager } = await setup();
    const write = Storage.prototype.setItem;
    let reconcile: Promise<void> | undefined;
    let idsAtCommit: string[] = [];
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key,
      value
    ) {
      write.call(this, key, value);
      if (key === "sb-extension-sources" && !reconcile) {
        queueMicrotask(() => {
          idsAtCommit = JSON.parse(
            localStorage.getItem("sb-installed-extensions") ?? "[]"
          );
        });
        reconcile = manager.loadSavedExtensions();
      }
    });
    expect(await manager.installRegistryExtension(id)).toBe(true);
    await reconcile;
    expect(idsAtCommit).toContain(id);
    expect(sources()[id]).toBeDefined();
    expect(h.frames).toHaveLength(1);
  });

  it("declines optional access during provisional startup without showing a prompt", async () => {
    const { manager, main } = await setup(["reading:selection"]);
    let result: unknown;
    main.mockImplementation(async (sb) => {
      h.focusedFrame = h.frames[0]!;
      h.setUserActivation(true);
      result = await sb.permissions.request("reading:selection");
    });
    expect(await manager.installRegistryExtension(id)).toBe(true);
    expect(result).toBe(false);
    expect(h.consent).toHaveBeenCalledOnce();
  });

  it("skips rewriting unchanged local sources during reconciliation", async () => {
    const { manager } = await setup();
    await manager.installRegistryExtension(id);
    const writes = vi.spyOn(Storage.prototype, "setItem");
    await manager.loadSavedExtensions();
    expect(writes).not.toHaveBeenCalledWith(
      "sb-extension-sources",
      expect.any(String)
    );
  });

  it("restores the pinned publisher if the new offer belongs to someone else", async () => {
    const { manager, registry, listing, extension, main, readRegistry } =
      await setup();
    await manager.installRegistryExtension(id);
    const pin = sources()[id];
    h.reload(id);
    const other = parseRegistryRelease({
      schemaVersion: 1,
      id,
      extension,
      publisherId: "other",
      releaseId: "0".repeat(64),
    })!;
    other.releaseId = registryReleaseId(other);
    listing.publisherId = other.publisherId;
    listing.releaseId = other.releaseId;
    readRegistry
      .mockResolvedValueOnce(
        Response.json({ schemaVersion: 1, listings: [listing] })
      )
      .mockResolvedValueOnce(Response.json(other));
    await h.createManager({ registry }).loadSavedExtensions();
    expect(main).toHaveBeenCalledTimes(2);
    expect(sources()[id]).toBe(pin);
  });

  it("downloads only archived bytes even when the publisher replaces the original", async () => {
    const { manager, main, extension } = await setup();
    const replacement = vi.fn();
    await h.publish(
      defineExtension({ main: replacement }),
      { id: "guide", version: "2" },
      extension.url
    );
    expect(await manager.installRegistryExtension(id)).toBe(true);
    expect(main).toHaveBeenCalledOnce();
    expect(replacement).not.toHaveBeenCalled();
    expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).not.toContain(
      extension.url
    );
  });

  it("requires fresh confirmation and ignores stale offers", async () => {
    const { registry, manager, unlist, main } = await setup();
    await registry.refresh();
    expect(await manager.installRegistryExtension(id, "b".repeat(64))).toBe(
      false
    );
    unlist();
    expect(await manager.installRegistryExtension(id)).toBe(false);
    expect(main).not.toHaveBeenCalled();
    expect(manager.getRegistryCatalog()).toEqual([]);
  });

  it("retains unlisted and hidden installations for management until removed", async () => {
    const { registry, manager, listing, unlist, hidden } = await setup();
    await registry.refresh();
    expect(await manager.installRegistryExtension(id, listing.releaseId)).toBe(
      true
    );
    expect(manager.getRegistryCatalog()).toHaveLength(1);
    hidden.add(id);
    expect(manager.getRegistryCatalog()[0]).toMatchObject({
      installed: true,
      discoverable: false,
      listing: null,
    });
    hidden.clear();
    unlist();
    await registry.refresh();
    expect(manager.getRegistryCatalog()[0]).toMatchObject({
      installed: true,
      discoverable: false,
      listing: null,
    });
    manager.unloadExtension(id);
    await vi.waitFor(() => expect(manager.getRegistryCatalog()).toEqual([]));
    expect(sources()[id]).toBeUndefined();
  });

  it("keeps verification on the installed digest while stopped and offline", async () => {
    const { manager, listing, readRegistry } = await setup();
    expect(await manager.installRegistryExtension(id)).toBe(true);
    const checkReview = (current: typeof manager) => {
      const entry = current.getExtensions().find((x) => x.id === id);
      expect(entry).toMatchObject({
        installed: true,
        registryReleaseId: listing.releaseId,
      });
      expect(extensionReviewAddress(id, entry?.registryReleaseId)).toBe(
        "registry/" + listing.releaseId + "/" + id
      );
    };
    manager.unloadExtension(id, { persist: false });
    checkReview(manager);
    h.reload(id);
    readRegistry.mockRejectedValue(new Error("offline"));
    const restored = h.createManager({
      registry: createExtensionRegistry(baseUrl),
    });
    await restored.loadSavedExtensions();
    checkReview(restored);
    restored.unloadExtension(id);
    await vi.waitFor(() =>
      expect(restored.getExtensions().find((x) => x.id === id)).toBeUndefined()
    );
  });

  it("restores the saved release on reload and reconciliation after unlisting", async () => {
    const { manager, registry, main, listing, unlist } = await setup();
    await manager.installRegistryExtension(id);
    expect(parseRegistrySource(sources()[id])).toEqual({
      baseUrl,
      publisherId: "publisher",
      releaseId: listing.releaseId,
    });
    unlist();
    h.reload(id);
    const restored = h.createManager({ registry });
    await restored.loadSavedExtensions();
    expect(main).toHaveBeenCalledTimes(2);
    await restored.reconcileInstalledExtensions([]);
    await restored.reconcileInstalledExtensions(null);
    expect(main).toHaveBeenCalledTimes(3);
  });

  it("restores the pinned artifact on restart when the new manifest is unavailable", async () => {
    const { manager, main, listing, registry, readRegistry } = await setup();
    expect(await manager.installRegistryExtension(id)).toBe(true);
    const pin = sources()[id];
    h.reload(id);
    listing.releaseId = "b".repeat(64);
    listing.version = "2";
    readRegistry.mockClear();
    const restored = h.createManager({ registry });
    await restored.loadSavedExtensions();
    expect(readRegistry.mock.calls.map(([url]) => url)).toContain(
      baseUrl + "releases/" + listing.releaseId + ".json"
    );
    expect(main).toHaveBeenCalledTimes(2);
    expect(restored.sandboxPermissions.value[id]?.version).toBe("1");
    expect(sources()[id]).toBe(pin);
  });

  it("keeps pins bound to the configured directory across registry changes", async () => {
    const { manager, main } = await setup();
    expect(await manager.installRegistryExtension(id)).toBe(true);
    const pin = sources()[id];
    h.reload(id);
    vi.mocked(fetch).mockClear();
    const restored = h.createManager({
      registry: createExtensionRegistry(baseUrl + "other/"),
    });
    await restored.loadSavedExtensions();
    expect(fetch).not.toHaveBeenCalled();
    expect(main).toHaveBeenCalledOnce();
    expect(sources()[id]).toBe(pin);
  });

  it("syncs registry provenance through a profile and restores it on a clean device", async () => {
    const { manager, registry, main, unlist } = await setup();
    h.host.profile.value = { name: "Reader" };
    h.host.userId.value = "reader";
    await manager.installRegistryExtension(id);
    const pin = sources()[id];
    expect(h.host.profile.value.config).toMatchObject({
      extensionSources: { [id]: pin },
      installedExtensions: [id],
    });
    unlist();
    h.reload(id);
    localStorage.clear();
    h.createManager({ registry });
    await vi.waitFor(() => expect(main).toHaveBeenCalledTimes(2));
    expect(sources()[id]).toEqual(pin);
  });

  async function directSetup() {
    const base = await setup();
    const { manager } = base;
    const direct = vi.fn();
    const bundle = await h.publish(defineExtension({ main: direct }), {
      id: "guide",
      version: "2",
    });
    const link = "https://example.com/set.json";
    h.hostSet(link, [bundle]);
    await manager.discoverExtensionSet(link);
    await manager.loadExtension(bundle);
    await vi.waitFor(() => expect(direct).toHaveBeenCalledOnce());
    return { ...base, direct, link, bundle };
  }

  it("stops a provisional first install excluded by a customization", async () => {
    const { manager, main, registry } = await setup();
    await registry.refresh();
    let resume!: () => void;
    main.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resume = resolve;
        })
    );
    const pending = manager.installRegistryExtension(id);
    await vi.waitFor(() => expect(main).toHaveBeenCalledOnce());
    expect(
      manager.getRegistryCatalog().find((item) => item.id === id)?.entry
        ?.pendingInstallation
    ).toBe(true);
    await manager.reconcileInstalledExtensions([]);
    expect(h.frames).toHaveLength(0);
    resume();
    expect(await pending).toBe(false);
    expect(manager.sandboxPermissions.value[id]).toBeUndefined();
    expect(sources()[id]).toBeUndefined();
    expect(localStorage.getItem("sb-extension-grants")).toBeNull();
  });

  it("keeps the direct installation when the registry pin cannot be saved", async () => {
    const { manager, link } = await directSetup();
    expect(sources()[id]).toBe(link);
    const original = Storage.prototype.setItem;
    const spy = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(function (this: Storage, k, v) {
        if (k === "sb-extension-sources") throw new Error("quota");
        original.call(this, k, v);
      });
    try {
      expect(await manager.installRegistryExtension(id)).toBe(false);
      expect(sources()[id]).toBe(link);
      expect(manager.sandboxPermissions.value[id]?.version).toBe("2");
      expect(h.frames).toHaveLength(1);
    } finally {
      spy.mockRestore();
    }
  });

  it.each([true, false])(
    "replaces direct code with a profile pin when unlisted (offline=%s)",
    async (offline) => {
      const { manager, listing, unlist, readRegistry } = await directSetup();
      unlist();
      if (offline) readRegistry.mockRejectedValue(new Error("offline"));
      const pin = registrySource({
        baseUrl,
        publisherId: "publisher",
        releaseId: listing.releaseId,
      });
      h.host.profile.value = {
        name: "Reader",
        config: { installedExtensions: [id], extensionSources: { [id]: pin } },
      };
      h.host.userId.value = "reader";
      await vi.waitFor(() => expect(sources()[id]).toBe(pin));
      if (offline) expect(h.frames).toHaveLength(0);
      else
        await vi.waitFor(() =>
          expect(manager.sandboxPermissions.value[id]?.version).toBe("1")
        );
    }
  );

  it("stops a remotely removed release and allows a fresh install", async () => {
    const { manager } = await setup();
    expect(await manager.installRegistryExtension(id)).toBe(true);
    h.host.profile.value = {
      name: "Reader",
      config: {
        installedExtensions: [],
        installedExtensionsMeta: {
          installedAtMs: {},
          uninstalledAtMs: { [id]: Date.now() + 1000 },
          updatedAtMs: Date.now() + 1000,
        },
      },
    };
    h.host.userId.value = "reader";
    await vi.waitFor(() => expect(sources()[id]).toBeUndefined());
    expect(h.frames).toHaveLength(0);
    expect(await manager.installRegistryExtension(id)).toBe(true);
    expect(sources()[id]).toBeDefined();
  });

  it("keeps a matching direct install separate until explicitly switched, then blocks replacement even without registry configuration", async () => {
    const { manager, registry, main, extension, link, direct, bundle } =
      await directSetup();
    await registry.refresh();
    expect(manager.getRegistryCatalog()[0]).toMatchObject({
      pin: null,
      installed: true,
    });
    expect(main).not.toHaveBeenCalled();
    expect(await manager.installRegistryExtension(id)).toBe(true);
    expect(main).toHaveBeenCalledOnce();
    await manager.discoverExtensionSet(link);
    expect(
      manager.getExtensions().find((entry) => entry.id === id)?.extension
    ).toEqual(extension);
    h.reload(id);
    const disabled = h.createManager();
    await disabled.loadSavedExtensions();
    await disabled.discoverExtensionSet(link);
    expect(await disabled.loadExtension(bundle)).toBe(false);
    expect(direct).toHaveBeenCalledOnce();
    expect(parseRegistrySource(sources()[id])?.baseUrl).toBe(baseUrl);
  });

  it.each(["registry:v1:invalid", "registry:v2:unknown"])(
    "keeps a hosted ID protected when its saved pin cannot be read (%s)",
    async (source) => {
      const { manager, registry, extension, main, readRegistry } =
        await setup();
      localStorage.setItem(
        "sb-extension-sources",
        JSON.stringify({ [id]: source })
      );
      expect(await manager.loadExtension(extension)).toBe(false);
      expect(await manager.installRegistryExtension(id)).toBe(false);
      expect(readRegistry).not.toHaveBeenCalled();
      expect(main).not.toHaveBeenCalled();
      expect(sources()[id]).toBe(source);
      expect(manager.getRegistryCatalog()[0]).toMatchObject({
        id,
        installed: true,
        pin: null,
        discoverable: false,
      });
      await registry.refresh();
      expect(manager.getRegistryCatalog()[0]).toMatchObject({
        id,
        installed: true,
        pin: null,
        discoverable: true,
      });
      manager.unloadExtension(id);
      await vi.waitFor(() => expect(sources()[id]).toBeUndefined());
      expect(manager.getRegistryCatalog()[0]?.installed).toBe(false);
    }
  );

  it.each(["unlisted", "hidden"])(
    "blocks a release %s while the consent prompt is open",
    async (change) => {
      const { manager, main, registry, hidden, unlist } = await setup();
      h.consent.mockImplementationOnce(async () => {
        if (change === "hidden") hidden.add(id);
        else unlist();
        await registry.refresh();
        return true;
      });
      expect(await manager.installRegistryExtension(id)).toBe(false);
      expect(main).not.toHaveBeenCalled();
      expect(sources()[id]).toBeUndefined();
    }
  );

  it("cancels the first install if removed during consent", async () => {
    const { manager, main } = await setup();
    h.consent.mockImplementationOnce(async () => {
      manager.unloadExtension(id);
      return true;
    });
    expect(await manager.installRegistryExtension(id)).toBe(false);
    expect(main).not.toHaveBeenCalled();
    expect(sources()[id]).toBeUndefined();
    expect(h.frames).toHaveLength(0);
  });

  it("does not launch an extension outside the newly active customization", async () => {
    const { manager, main } = await setup();
    h.consent.mockImplementationOnce(async () => {
      await manager.reconcileInstalledExtensions([]);
      return true;
    });
    expect(await manager.installRegistryExtension(id)).toBe(false);
    expect(main).not.toHaveBeenCalled();
    expect(sources()[id]).toBeUndefined();
  });

  it("retains a local pin when signing in to a profile with a stale direct link", async () => {
    const { manager, main } = await setup();
    await manager.installRegistryExtension(id);
    const pin = sources()[id];
    const link = "https://example.org/old-set.json";
    h.host.profile.value = {
      name: "Reader",
      config: { installedExtensions: [id], extensionSources: { [id]: link } },
    };
    h.host.userId.value = "reader";
    await vi.waitFor(() =>
      expect(h.host.profile.value?.config).toMatchObject({
        extensionSources: { [id]: pin },
      })
    );
    expect(main).toHaveBeenCalledOnce();
    expect(sources()[id]).toBe(pin);
    expect(fetch).not.toHaveBeenCalledWith(link, expect.anything());
  });

  it("removes pins for IDs uninstalled on another device before restoring", async () => {
    const { manager, registry } = await setup();
    await manager.installRegistryExtension(id);
    h.reload(id);
    h.host.profile.value = {
      name: "Reader",
      config: {
        installedExtensions: [],
        installedExtensionsMeta: {
          installedAtMs: {},
          uninstalledAtMs: { [id]: Date.now() + 1000 },
          updatedAtMs: Date.now() + 1000,
        },
      },
    };
    const restored = h.createManager({ registry });
    await restored.loadSavedExtensions();
    expect(sources()[id]).toBeUndefined();
    expect(restored.getRegistryCatalog()[0]).toMatchObject({
      id,
      installed: false,
      pin: null,
    });
  });

  it("preserves profile-only pins locally even if the registry is offline", async () => {
    const { manager, readRegistry } = await setup();
    await manager.installRegistryExtension(id);
    const pin = sources()[id];
    h.reload(id);
    localStorage.clear();
    h.host.profile.value = {
      name: "Reader",
      config: { installedExtensions: [id], extensionSources: { [id]: pin } },
    };
    readRegistry.mockRejectedValue(new Error("offline"));
    const restored = h.createManager({
      registry: createExtensionRegistry(baseUrl),
    });
    await restored.loadSavedExtensions();
    expect(sources()[id]).toEqual(pin);
    expect(restored.getRegistryCatalog()[0]).toMatchObject({
      installed: true,
      discoverable: false,
    });
  });

  it("does not install hosted releases in native builds", async () => {
    const { registry, readRegistry } = await setup();
    vi.stubEnv("MODE", "native");
    try {
      const manager = h.createManager({ registry });
      expect(await manager.installRegistryExtension(id)).toBe(false);
      expect(readRegistry).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
