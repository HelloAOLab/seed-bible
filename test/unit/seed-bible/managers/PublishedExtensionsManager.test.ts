import { signal } from "@preact/signals";
import {
  createPublishedExtensionsManager,
  type PublishedExtension,
} from "@packages/seed-bible/seed-bible/managers/PublishedExtensionsManager";

const ENDPOINT = "https://records.example.com";

/** A set as `seed-bible-extension-scripts publish` writes it. */
function publishedSet(
  id: string,
  overrides: { bundle?: string; icon?: string; version?: string } = {}
) {
  return {
    id,
    extensions: [
      {
        url: overrides.bundle ?? `https://files.example.com/${id}.js`,
        meta: {
          id,
          version: overrides.version ?? "1.0.0",
          translations: {
            en: { title: `Title ${id}`, description: `About ${id}` },
          },
          ...(overrides.icon ? { icon: overrides.icon } : {}),
        },
      },
    ],
  };
}

function setup(
  options: {
    userId?: string | null;
    items?: { address: string; data: unknown }[];
  } = {}
) {
  const userId = signal<string | null>(
    options.userId === undefined ? "user-1" : options.userId
  );
  const items = options.items ?? [];
  const os = {
    listDataWithPrefix: vi.fn(async () => items),
    eraseData: vi.fn(async () => ({ success: true }) as { success: boolean }),
    eraseFile: vi.fn(async () => ({ success: true })),
  };
  const manager = createPublishedExtensionsManager({
    os: os as never,
    login: { userId },
    navigation: {
      basePath: "",
      currentUrl: signal(new URL("https://seedbible.org/GEN/1")),
    } as never,
    recordsEndpoint: ENDPOINT,
  });
  return { manager, os, userId };
}

/** A listing that answers only when the test says so. */
function heldListing() {
  let answer: (items: { address: string; data: unknown }[]) => void = () => {};
  const promise = new Promise<{ address: string; data: unknown }[]>(
    (resolve) => (answer = resolve)
  );
  return { promise, answer };
}

describe("PublishedExtensionsManager", () => {
  it("lists the sets under extension-sets/ in the signed-in user's record", async () => {
    const { manager, os } = setup({
      items: [
        { address: "extension-sets/alpha", data: publishedSet("alpha") },
        { address: "extension-sets/beta", data: publishedSet("beta") },
      ],
    });

    await manager.load();

    expect(os.listDataWithPrefix).toHaveBeenCalledWith(
      "user-1",
      "extension-sets/"
    );
    expect(manager.status.value).toBe("ready");
    expect(manager.published.value.map((p) => p.meta.id)).toEqual([
      "alpha",
      "beta",
    ]);
  });

  it("gives each one the same set link the publish command prints", async () => {
    const { manager } = setup({
      items: [{ address: "extension-sets/alpha", data: publishedSet("alpha") }],
    });

    await manager.load();

    expect(manager.published.value[0]!.setUrl).toBe(
      "https://records.example.com/api/v2/records/data?recordName=user-1&address=extension-sets%2Falpha"
    );
  });

  it("leaves out records under the prefix that aren't a published set", async () => {
    const { manager } = setup({
      items: [
        { address: "extension-sets/broken", data: { hello: "world" } },
        {
          address: "extension-sets/two",
          data: {
            id: "two",
            extensions: [
              ...publishedSet("a").extensions,
              ...publishedSet("b").extensions,
            ],
          },
        },
        { address: "extension-sets/good", data: publishedSet("good") },
      ],
    });

    await manager.load();

    expect(manager.published.value.map((p) => p.meta.id)).toEqual(["good"]);
  });

  it("drops an icon that isn't a safe link", async () => {
    const { manager } = setup({
      items: [
        {
          address: "extension-sets/alpha",
          data: publishedSet("alpha", { icon: "javascript:alert(1)" }),
        },
        {
          address: "extension-sets/beta",
          data: publishedSet("beta", {
            icon: "https://files.example.com/icon.png",
          }),
        },
      ],
    });

    await manager.load();

    expect(manager.published.value.map((p) => p.meta.icon)).toEqual([
      undefined,
      "https://files.example.com/icon.png",
    ]);
  });

  it("lists nothing and asks for nothing while signed out", async () => {
    const { manager, os } = setup({ userId: null });

    await manager.load();

    expect(os.listDataWithPrefix).not.toHaveBeenCalled();
    expect(manager.published.value).toEqual([]);
  });

  it("reports a failed first load as an error, not as having none", async () => {
    const { manager, os } = setup();
    os.listDataWithPrefix.mockRejectedValueOnce(new Error("offline"));

    await manager.load();

    expect(manager.status.value).toBe("error");
  });

  it("keeps the list it has when a refresh fails", async () => {
    const { manager, os } = setup({
      items: [{ address: "extension-sets/alpha", data: publishedSet("alpha") }],
    });
    await manager.load();
    os.listDataWithPrefix.mockRejectedValueOnce(new Error("offline"));

    await manager.load();

    expect(manager.status.value).toBe("ready");
    expect(manager.published.value).toHaveLength(1);
  });

  it("doesn't show one user's extensions after another signs in", async () => {
    const { manager, os, userId } = setup({
      items: [{ address: "extension-sets/alpha", data: publishedSet("alpha") }],
    });
    await manager.load();
    userId.value = "user-2";
    let finish: (items: never[]) => void = () => {};
    os.listDataWithPrefix.mockImplementationOnce(
      () => new Promise((resolve) => (finish = resolve))
    );

    const loading = manager.load();

    expect(manager.published.value).toEqual([]);
    finish([]);
    await loading;
    expect(os.listDataWithPrefix).toHaveBeenLastCalledWith(
      "user-2",
      "extension-sets/"
    );
  });

  it("loads the new account's list when accounts switch during a refresh", async () => {
    const { manager, os, userId } = setup({
      items: [{ address: "extension-sets/alpha", data: publishedSet("alpha") }],
    });
    await manager.load();
    const refresh = heldListing();
    os.listDataWithPrefix.mockImplementationOnce(() => refresh.promise);
    const refreshing = manager.load();

    userId.value = "user-2";
    os.listDataWithPrefix.mockImplementationOnce(async () => [
      { address: "extension-sets/beta", data: publishedSet("beta") },
    ]);
    await manager.load();
    // The first account's refresh comes back last, with its own list.
    refresh.answer([
      { address: "extension-sets/alpha", data: publishedSet("alpha") },
    ]);
    await refreshing;

    expect(os.listDataWithPrefix).toHaveBeenLastCalledWith(
      "user-2",
      "extension-sets/"
    );
    expect(manager.status.value).toBe("ready");
    expect(manager.published.value.map((p) => p.meta.id)).toEqual(["beta"]);
  });

  it("isn't left loading when accounts switch during the first load", async () => {
    const { manager, os, userId } = setup();
    const first = heldListing();
    os.listDataWithPrefix.mockImplementationOnce(() => first.promise);
    const loading = manager.load();

    userId.value = "user-2";
    os.listDataWithPrefix.mockImplementationOnce(async () => [
      { address: "extension-sets/beta", data: publishedSet("beta") },
    ]);
    await manager.load();
    first.answer([]);
    await loading;

    expect(manager.status.value).toBe("ready");
    expect(manager.published.value.map((p) => p.meta.id)).toEqual(["beta"]);
  });

  it("shares a Seed Bible link that offers to install the extension", async () => {
    const { manager } = setup({
      items: [{ address: "extension-sets/alpha", data: publishedSet("alpha") }],
    });
    await manager.load();

    const url = new URL(manager.shareUrl(manager.published.value[0]!));

    expect(url.origin).toBe("https://seedbible.org");
    expect(url.pathname).toBe("/");
    expect(url.searchParams.get("extensionSet")).toBe(
      manager.published.value[0]!.setUrl
    );
    expect(url.searchParams.get("autoinstall-alpha")).toBe("true");
  });

  describe("remove", () => {
    async function loaded(items: { address: string; data: unknown }[]) {
      const context = setup({ items });
      await context.manager.load();
      return context;
    }

    it("erases the set and its bundle, and drops it from the list", async () => {
      const { manager, os } = await loaded([
        { address: "extension-sets/alpha", data: publishedSet("alpha") },
        { address: "extension-sets/beta", data: publishedSet("beta") },
      ]);

      await manager.remove(manager.published.value[0]!);

      expect(os.eraseData).toHaveBeenCalledWith(
        "user-1",
        "extension-sets/alpha"
      );
      expect(os.eraseFile).toHaveBeenCalledWith(
        "user-1",
        "https://files.example.com/alpha.js"
      );
      expect(manager.published.value.map((p) => p.meta.id)).toEqual(["beta"]);
    });

    it("keeps it listed and throws when the set can't be erased", async () => {
      const { manager, os } = await loaded([
        { address: "extension-sets/alpha", data: publishedSet("alpha") },
      ]);
      os.eraseData.mockResolvedValueOnce({
        success: false,
        errorCode: "not_authorized",
      } as never);

      await expect(
        manager.remove(manager.published.value[0]!)
      ).rejects.toThrow();

      expect(os.eraseFile).not.toHaveBeenCalled();
      expect(manager.published.value).toHaveLength(1);
    });

    it("leaves a bundle that another published set still uses", async () => {
      const shared = "https://files.example.com/same.js";
      const { manager, os } = await loaded([
        {
          address: "extension-sets/alpha",
          data: publishedSet("alpha", { bundle: shared }),
        },
        {
          address: "extension-sets/beta",
          data: publishedSet("beta", { bundle: shared }),
        },
      ]);

      await manager.remove(manager.published.value[0]!);

      expect(os.eraseData).toHaveBeenCalled();
      expect(os.eraseFile).not.toHaveBeenCalled();
    });

    it("never erases the icon, which may be a file the user uses elsewhere", async () => {
      const { manager, os } = await loaded([
        {
          address: "extension-sets/alpha",
          data: publishedSet("alpha", {
            icon: "https://files.example.com/cover.png",
          }),
        },
      ]);

      await manager.remove(manager.published.value[0]!);

      expect(os.eraseFile).toHaveBeenCalledTimes(1);
      expect(os.eraseFile).not.toHaveBeenCalledWith(
        "user-1",
        "https://files.example.com/cover.png"
      );
    });

    it("doesn't bring back an extension a refresh read before it was unpublished", async () => {
      const { manager, os } = await loaded([
        { address: "extension-sets/alpha", data: publishedSet("alpha") },
        { address: "extension-sets/beta", data: publishedSet("beta") },
      ]);
      const refresh = heldListing();
      os.listDataWithPrefix.mockImplementationOnce(() => refresh.promise);
      const refreshing = manager.load();

      await manager.remove(manager.published.value[0]!);
      refresh.answer([
        { address: "extension-sets/alpha", data: publishedSet("alpha") },
        { address: "extension-sets/beta", data: publishedSet("beta") },
      ]);
      await refreshing;

      expect(manager.published.value.map((p) => p.meta.id)).toEqual(["beta"]);
    });

    it("refreshes again after an unpublish, rather than reusing the refresh it overtook", async () => {
      const { manager, os } = await loaded([
        { address: "extension-sets/alpha", data: publishedSet("alpha") },
      ]);
      const refresh = heldListing();
      os.listDataWithPrefix.mockImplementationOnce(() => refresh.promise);
      void manager.load();
      await manager.remove(manager.published.value[0]!);

      os.listDataWithPrefix.mockClear();
      await manager.load();

      expect(os.listDataWithPrefix).toHaveBeenCalledTimes(1);
      refresh.answer([]);
    });

    it("leaves a bundle that a record it doesn't list still uses", async () => {
      // Not a set the CLI writes (it has two extensions), so it isn't listed,
      // but erasing the bundle would still break it.
      const shared = "https://files.example.com/same.js";
      const { manager, os } = await loaded([
        {
          address: "extension-sets/alpha",
          data: publishedSet("alpha", { bundle: shared }),
        },
        {
          address: "extension-sets/handmade",
          data: {
            id: "handmade",
            extensions: [
              ...publishedSet("one", { bundle: shared }).extensions,
              ...publishedSet("two").extensions,
            ],
          },
        },
      ]);
      expect(manager.published.value.map((p) => p.meta.id)).toEqual(["alpha"]);

      await manager.remove(manager.published.value[0]!);

      expect(os.eraseData).toHaveBeenCalled();
      expect(os.eraseFile).not.toHaveBeenCalled();
    });

    it("still counts as removed when only the bundle fails to erase", async () => {
      const { manager, os } = await loaded([
        { address: "extension-sets/alpha", data: publishedSet("alpha") },
      ]);
      os.eraseFile.mockRejectedValueOnce(new Error("offline"));

      await expect(
        manager.remove(manager.published.value[0]! as PublishedExtension)
      ).resolves.toBeUndefined();
      expect(manager.published.value).toEqual([]);
    });
  });
});
