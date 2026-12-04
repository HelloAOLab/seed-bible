import type {
  AppUpdateInfo,
  OpenAppStoreOptions,
} from "@capawesome/capacitor-app-update";
import type {
  TestBuild,
  TestBuildUpdateSource,
} from "../packages/seed-bible/seed-bible/managers/TestBuildUpdateManager";

/**
 * Where the native test builds (`develop` builds, see
 * `.github/workflows/native.yml`) find out about newer builds. Wired up by
 * `standalone/native.ts`.
 */

/** `AppUpdateAvailability.UPDATE_AVAILABLE`; a type-only import keeps the plugin out of this file's imports. */
const UPDATE_AVAILABLE = 2;

/** A build number the platform reported as text, or null when it isn't one. */
function parseBuildNumber(value: string | undefined): number | null {
  return value !== undefined && /^\d+$/.test(value) ? Number(value) : null;
}

/**
 * Android: asks Google Play, which knows exactly which build the tester's
 * Internal testing track offers. Only works for an app installed from Play;
 * otherwise the plugin throws and nothing is offered.
 */
export function createGooglePlayUpdateSource(appUpdate: {
  getAppUpdateInfo(): Promise<AppUpdateInfo>;
  openAppStore(options?: OpenAppStoreOptions): Promise<void>;
}): TestBuildUpdateSource {
  return {
    store: "google-play",
    async findNewerBuild() {
      const info = await appUpdate.getAppUpdateInfo();
      const available = parseBuildNumber(info.availableVersionCode);
      const current = parseBuildNumber(info.currentVersionCode);
      if (
        info.updateAvailability !== UPDATE_AVAILABLE ||
        available === null ||
        current === null ||
        available <= current
      ) {
        return null;
      }
      return { build: available };
    },
    openStore: () => appUpdate.openAppStore(),
  };
}

/**
 * What CI publishes once a TestFlight build is installable (see
 * `mobile/scripts/waitForTestFlightBuild.mjs`).
 */
export interface TestFlightFeed {
  build: number;
  version?: string;
  /** Opens the app's page in the TestFlight app. */
  testflightUrl?: string;
}

/** Path on the public website of the file CI keeps up to date. */
export const TESTFLIGHT_FEED_PATH = "/native/testflight.json";

/** Opens the TestFlight app when the feed doesn't name the app's own page. */
const TESTFLIGHT_FALLBACK_URL = "itms-beta://";

export function parseTestFlightFeed(data: unknown): TestFlightFeed | null {
  if (typeof data !== "object" || data === null) return null;
  const { build, version, testflightUrl } = data as Record<string, unknown>;
  if (typeof build !== "number" || !Number.isInteger(build) || build <= 0) {
    return null;
  }
  return {
    build,
    version: typeof version === "string" ? version : undefined,
    // Only TestFlight's own addresses: whatever is in the file gets opened.
    testflightUrl:
      typeof testflightUrl === "string" &&
      /^(itms-beta:\/\/|https:\/\/testflight\.apple\.com\/)/.test(testflightUrl)
        ? testflightUrl
        : undefined,
  };
}

/**
 * iOS: TestFlight has no way for an app to ask about newer builds, so CI
 * writes the newest installable build to a file on the website once Apple has
 * finished processing it, and this compares that with the installed build.
 */
export function createTestFlightUpdateSource(deps: {
  /** Fetches and parses JSON from the feed URL. */
  fetchFeed(): Promise<unknown>;
  /** This install's CFBundleVersion. */
  installedBuild(): Promise<string>;
  openUrl(url: string): void;
}): TestBuildUpdateSource {
  let storeUrl = TESTFLIGHT_FALLBACK_URL;
  return {
    store: "testflight",
    async findNewerBuild(): Promise<TestBuild | null> {
      const [feed, installed] = await Promise.all([
        deps.fetchFeed().then(parseTestFlightFeed),
        deps.installedBuild(),
      ]);
      if (!feed) {
        throw new Error("The TestFlight feed isn't in the expected shape.");
      }
      storeUrl = feed.testflightUrl ?? TESTFLIGHT_FALLBACK_URL;
      const installedNumber = parseBuildNumber(installed);
      if (installedNumber === null) {
        throw new Error(`Unexpected installed build number "${installed}".`);
      }
      if (feed.build <= installedNumber) return null;
      return { build: feed.build, version: feed.version };
    },
    async openStore() {
      deps.openUrl(storeUrl);
    },
  };
}
