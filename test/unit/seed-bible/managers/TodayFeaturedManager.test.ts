import {
  createTodayFeaturedManager,
  parseFeaturedLink,
} from "@packages/seed-bible/seed-bible/managers/TodayFeaturedManager";
import {
  fakeTodayFeaturedRecords,
  GOSPELS_LINK,
  planRecord,
  playlistRecord,
  PSALMS_LINK,
} from "../testUtils/fakeTodayFeaturedRecords";

const PSALMS = "ann.playlist_psalms";
const GOSPELS = "ann.plan_gospels";
const entry = (locator: string) => ({
  kind: "playlist",
  locator,
  title: locator,
});

function setup(featured?: unknown[]) {
  const records = fakeTodayFeaturedRecords(featured);
  const manager = createTodayFeaturedManager(records.os, { basePath: "" });
  const shown = () => manager.entries.value?.map((item) => item.locator);
  return { ...records, manager, shown };
}

describe("parseFeaturedLink", () => {
  it.each([
    [PSALMS_LINK, { kind: "playlist", locator: PSALMS }],
    [GOSPELS_LINK, { kind: "readingPlan", locator: GOSPELS }],
    // Playing at a step, in a branding, without the scheme.
    [
      `seedbible.org/es/playlist/${PSALMS}/x/3?customization=a.b`,
      { kind: "playlist", locator: PSALMS },
    ],
    [
      `https://seedbible.org/?readingPlan=${GOSPELS}`,
      { kind: "readingPlan", locator: GOSPELS },
    ],
    [
      `https://preview.example.com/branches/x/en/playlist/${PSALMS}`,
      { kind: "playlist", locator: PSALMS },
    ],
  ])("reads %s", (link, expected) => {
    expect(parseFeaturedLink(link, "/branches/x")).toEqual(expected);
  });

  it.each([
    "",
    "psalms",
    "https://seedbible.org/en/AAB/PSA/23",
    "https://seedbible.org/en/playlist/no-dot",
  ])("refuses %j", (link) => {
    expect(parseFeaturedLink(link, "")).toBeNull();
  });
});

describe("TodayFeaturedManager", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("loads an empty list when nothing was ever featured", async () => {
    const { manager } = setup();
    await manager.load();
    expect(manager.entries.value).toEqual([]);
    expect(manager.loadFailed.value).toBe(false);
  });

  it("skips stored entries it can't read", async () => {
    const { manager, shown } = setup([{ kind: "sermon" }, entry("a.1")]);
    await manager.load();
    expect(shown()).toEqual(["a.1"]);
  });

  it("features a playlist and a plan for everyone, with their details", async () => {
    const { manager, storedLocators, storedMarker } = setup();

    await manager.add(PSALMS_LINK);
    await manager.add(GOSPELS_LINK);

    expect(storedLocators()).toEqual([PSALMS, GOSPELS]);
    expect(storedMarker()).toBe("publicRead");
    expect(manager.entries.value).toEqual([
      {
        kind: "playlist",
        locator: PSALMS,
        title: "Psalms of hope",
        description: "Seven psalms for a hard week.",
        image: "https://example.com/psalms.jpg",
      },
      { kind: "readingPlan", locator: GOSPELS, title: "The Gospels" },
    ]);
  });

  it("updates one that's already featured instead of listing it twice", async () => {
    const { manager, data, storedLocators } = setup();
    await manager.add(PSALMS_LINK);
    await manager.add(GOSPELS_LINK);
    data.set(
      "ann/playlist_psalms",
      playlistRecord("playlist_psalms", { title: "Renamed" })
    );

    await manager.add(PSALMS_LINK);

    expect(storedLocators()).toEqual([PSALMS, GOSPELS]);
    expect(manager.entries.value![0]!.title).toBe("Renamed");
  });

  it("says why something can't be featured, and saves nothing", async () => {
    const { manager, data, recordData, getData } = setup();
    data.set("ann/plan_draft", planRecord("plan_draft", "draft"));
    data.set(
      "ann/playlist_draft",
      playlistRecord("playlist_draft", { draft: true })
    );
    const code = (link: string) =>
      manager.add(link).then(
        () => null,
        (error: { code?: string }) => error.code
      );

    expect(await code("hello")).toBe("invalid_link");
    expect(await code("https://seedbible.org/en/playlist/ann.gone")).toBe(
      "not_found"
    );
    // A plan's record under a playlist's address.
    expect(await code(`https://seedbible.org/en/playlist/${GOSPELS}`)).toBe(
      "not_found"
    );
    expect(
      await code("https://seedbible.org/en/reading-plan/ann.plan_draft")
    ).toBe("not_published");
    expect(
      await code("https://seedbible.org/en/playlist/ann.playlist_draft")
    ).toBe("not_published");
    getData.mockRejectedValueOnce(new Error("offline"));
    expect(await code(PSALMS_LINK)).toBe("failed");
    expect(recordData).not.toHaveBeenCalled();
  });

  it("reorders and removes, stopping at the ends", async () => {
    const { manager, storedLocators } = setup([
      entry("a.1"),
      entry("a.2"),
      entry("a.3"),
    ]);

    await manager.move("a.3", -1);
    expect(storedLocators()).toEqual(["a.1", "a.3", "a.2"]);
    await manager.move("a.1", -1);
    await manager.move("a.2", 1);
    expect(storedLocators()).toEqual(["a.1", "a.3", "a.2"]);
    await manager.remove("a.3");
    expect(storedLocators()).toEqual(["a.1", "a.2"]);
  });

  it("applies each of several quick changes to the one before", async () => {
    const { manager, storedLocators } = setup([
      entry("a.1"),
      entry("a.2"),
      entry("a.3"),
    ]);
    await Promise.all([
      manager.remove("a.1"),
      manager.move("a.3", -1),
      manager.add(PSALMS_LINK),
    ]);
    expect(storedLocators()).toEqual(["a.3", "a.2", PSALMS]);
  });

  it("keeps what another admin featured since this page loaded", async () => {
    const { manager, storeFeatured, storedLocators } = setup([entry("a.1")]);
    await manager.load();
    storeFeatured([entry("a.1"), entry("a.2")]);

    await manager.add(PSALMS_LINK);

    expect(storedLocators()).toEqual(["a.1", "a.2", PSALMS]);
  });

  it("doesn't overwrite the list when it couldn't be read first", async () => {
    const { manager, getData, recordData } = setup([entry("a.1")]);
    getData.mockResolvedValueOnce({
      success: false,
      errorCode: "server_error",
      errorMessage: "",
    });
    await expect(manager.remove("a.1")).rejects.toMatchObject({
      code: "failed",
    });
    expect(recordData).not.toHaveBeenCalled();
  });

  it("keeps the list on screen when a change is refused or a reload fails", async () => {
    const { manager, getData, recordData, shown } = setup([entry("a.1")]);
    await manager.load();

    recordData.mockResolvedValueOnce({
      success: false,
      errorCode: "not_authorized",
    });
    await expect(manager.remove("a.1")).rejects.toMatchObject({
      code: "failed",
    });
    expect(shown()).toEqual(["a.1"]);

    getData.mockRejectedValueOnce(new Error("offline"));
    await manager.load();
    expect(shown()).toEqual(["a.1"]);
    expect(manager.loadFailed.value).toBe(true);
  });
});
