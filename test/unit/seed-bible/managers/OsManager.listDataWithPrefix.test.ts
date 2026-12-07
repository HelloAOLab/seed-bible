import { CasualOSManager } from "@packages/seed-bible/seed-bible/managers/OsManager";

describe("CasualOSManager.listDataWithPrefix()", () => {
  let os: ReturnType<typeof CasualOSManager>;

  beforeEach(() => {
    os = CasualOSManager();
  });

  /**
   * A record as the records server serves it: items sorted by address, a few
   * at a time, each page starting after the address asked for. Assigned
   * rather than spied on, since the records client is a proxy.
   */
  const stubRecord = (
    addresses: string[],
    options: { pageSize?: number; failOnCall?: number } = {}
  ) => {
    const sorted = [...addresses].sort();
    const pageSize = options.pageSize ?? 2;
    const listData = vi.fn(
      async ({ address }: { recordName: string; address?: string }) => {
        if (listData.mock.calls.length === options.failOnCall) {
          return { success: false, errorCode: "server_error" };
        }
        const after = sorted.filter((a) => !address || a > address);
        return {
          success: true,
          items: after
            .slice(0, pageSize)
            .map((a) => ({ address: a, data: { at: a } })),
          totalCount: sorted.length,
        };
      }
    );
    (os.client as unknown as { listData: unknown }).listData = listData;
    return listData;
  };

  it("returns only the items under the prefix, across pages", async () => {
    stubRecord([
      "annotations/1",
      "extension-sets/a",
      "extension-sets/b",
      "extension-sets/c",
      "profile",
      "reading-history",
    ]);

    const items = await os.listDataWithPrefix("user-1", "extension-sets/");

    expect(items).toEqual([
      { address: "extension-sets/a", data: { at: "extension-sets/a" } },
      { address: "extension-sets/b", data: { at: "extension-sets/b" } },
      { address: "extension-sets/c", data: { at: "extension-sets/c" } },
    ]);
  });

  it("stops at the first address past the prefix instead of reading the rest of the record", async () => {
    const listData = stubRecord(
      [
        "extension-sets/a",
        "profile",
        ...Array.from({ length: 50 }, (_, i) => `zz-${i}`),
      ],
      { pageSize: 2 }
    );

    await os.listDataWithPrefix("user-1", "extension-sets/");

    expect(listData).toHaveBeenCalledTimes(1);
  });

  it("returns nothing when no item is under the prefix", async () => {
    stubRecord(["annotations/1", "profile"]);

    expect(await os.listDataWithPrefix("user-1", "extension-sets/")).toEqual(
      []
    );
  });

  it("throws when a page fails, rather than returning a partial list as complete", async () => {
    stubRecord(["extension-sets/a", "extension-sets/b", "extension-sets/c"], {
      pageSize: 2,
      failOnCall: 2,
    });

    await expect(
      os.listDataWithPrefix("user-1", "extension-sets/")
    ).rejects.toThrow("server_error");
  });

  it("stops if the server keeps sending the same page", async () => {
    const listData = vi.fn(async () => ({
      success: true,
      items: [{ address: "extension-sets/a", data: 1 }],
      // More than it sends, so only the repeat guard can end the listing.
      totalCount: 99,
    }));
    (os.client as unknown as { listData: unknown }).listData = listData;

    const items = await os.listDataWithPrefix("user-1", "extension-sets/");

    expect(items).toEqual([{ address: "extension-sets/a", data: 1 }]);
    expect(listData).toHaveBeenCalledTimes(2);
  });
});
