import type { AppUpdateInfo } from "@capawesome/capacitor-app-update";
import {
  createGooglePlayUpdateSource,
  createTestFlightUpdateSource,
  parseTestFlightFeed,
} from "../../../standalone/nativeTestBuildUpdates";

const UPDATE_NOT_AVAILABLE = 1;
const UPDATE_AVAILABLE = 2;

function play(info: Partial<AppUpdateInfo>) {
  const appUpdate = {
    getAppUpdateInfo: vi.fn(
      async (): Promise<AppUpdateInfo> => ({
        currentVersionName: "1.21.0",
        currentVersionCode: "41",
        updateAvailability: UPDATE_NOT_AVAILABLE,
        ...info,
      })
    ),
    openAppStore: vi.fn(async () => {}),
  };
  return { appUpdate, source: createGooglePlayUpdateSource(appUpdate) };
}

describe("Google Play test builds", () => {
  it("reports the newer build Play offers", async () => {
    const { source } = play({
      updateAvailability: UPDATE_AVAILABLE,
      availableVersionCode: "42",
    });

    await expect(source.findNewerBuild()).resolves.toEqual({ build: 42 });
  });

  it("reports nothing when Play has no update", async () => {
    const { source } = play({ availableVersionCode: "41" });

    await expect(source.findNewerBuild()).resolves.toBeNull();
  });

  it("reports nothing when Play's build isn't actually newer", async () => {
    const { source } = play({
      updateAvailability: UPDATE_AVAILABLE,
      availableVersionCode: "41",
    });

    await expect(source.findNewerBuild()).resolves.toBeNull();
  });

  it("reports nothing when Play doesn't say which build it has", async () => {
    const { source } = play({ updateAvailability: UPDATE_AVAILABLE });

    await expect(source.findNewerBuild()).resolves.toBeNull();
  });

  it("fails when the app wasn't installed from Play", async () => {
    const { appUpdate, source } = play({});
    appUpdate.getAppUpdateInfo.mockRejectedValue(
      new Error("Install Error(-10): The app is not owned by any user")
    );

    await expect(source.findNewerBuild()).rejects.toThrow("not owned");
  });

  it("opens the app's Play Store page", async () => {
    const { appUpdate, source } = play({});

    await source.openStore();

    expect(appUpdate.openAppStore).toHaveBeenCalled();
  });
});

describe("parseTestFlightFeed", () => {
  it("reads what CI writes", () => {
    expect(
      parseTestFlightFeed({
        build: 42,
        version: "1.21.0",
        testflightUrl: "itms-beta://beta.itunes.apple.com/v1/app/123",
        publishedAt: "2026-12-04T00:00:00.000Z",
      })
    ).toEqual({
      build: 42,
      version: "1.21.0",
      testflightUrl: "itms-beta://beta.itunes.apple.com/v1/app/123",
    });
  });

  it.each([null, "42", {}, { build: "42" }, { build: 0 }, { build: 4.2 }])(
    "rejects %j",
    (data) => {
      expect(parseTestFlightFeed(data)).toBeNull();
    }
  );

  it("ignores a link that isn't TestFlight's", () => {
    expect(
      parseTestFlightFeed({ build: 42, testflightUrl: "https://example.com" })
        ?.testflightUrl
    ).toBeUndefined();
  });
});

describe("TestFlight test builds", () => {
  function testflight(feed: unknown, installed = "41") {
    const openUrl = vi.fn();
    const source = createTestFlightUpdateSource({
      fetchFeed: async () => feed,
      installedBuild: async () => installed,
      openUrl,
    });
    return { source, openUrl };
  }

  it("reports a newer build from the feed", async () => {
    const { source } = testflight({ build: 42, version: "1.21.0" });

    await expect(source.findNewerBuild()).resolves.toEqual({
      build: 42,
      version: "1.21.0",
    });
  });

  it("reports nothing when the installed build is the newest", async () => {
    const { source } = testflight({ build: 42 }, "42");

    await expect(source.findNewerBuild()).resolves.toBeNull();
  });

  it("reports nothing when the installed build is ahead of the feed", async () => {
    // e.g. installed from TestFlight before CI finished announcing it.
    const { source } = testflight({ build: 42 }, "43");

    await expect(source.findNewerBuild()).resolves.toBeNull();
  });

  it("fails on a feed it can't read", async () => {
    const { source } = testflight("<html>Not found</html>");

    await expect(source.findNewerBuild()).rejects.toThrow();
  });

  it("fails rather than offering an update when the installed build is unreadable", async () => {
    const { source } = testflight({ build: 42 }, "");

    await expect(source.findNewerBuild()).rejects.toThrow();
  });

  it("opens the app's TestFlight page named in the feed", async () => {
    const { source, openUrl } = testflight({
      build: 42,
      testflightUrl: "itms-beta://beta.itunes.apple.com/v1/app/123",
    });
    await source.findNewerBuild();

    await source.openStore();

    expect(openUrl).toHaveBeenCalledWith(
      "itms-beta://beta.itunes.apple.com/v1/app/123"
    );
  });

  it("opens the TestFlight app when the feed doesn't name a page", async () => {
    const { source, openUrl } = testflight({ build: 42 });
    await source.findNewerBuild();

    await source.openStore();

    expect(openUrl).toHaveBeenCalledWith("itms-beta://");
  });
});
