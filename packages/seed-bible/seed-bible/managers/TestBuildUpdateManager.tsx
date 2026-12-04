import { computed, signal, type ReadonlySignal } from "@preact/signals";
import { safeLocalStorage } from "../app/ssrEnv";

/** Where testers install new builds of the native apps. */
export type TestBuildStore = "google-play" | "testflight";

/** A build of the native app that's newer than the one installed. */
export interface TestBuild {
  /** Build number: Android's versionCode, iOS's CFBundleVersion. */
  build: number;
  /** The version people see, e.g. "1.21.0", when the store reports it. */
  version?: string;
}

/**
 * How one platform finds out about newer test builds. Registered by the
 * native app's entry point (`standalone/native.ts`) in test builds only, so
 * the website and store releases never have one.
 */
export interface TestBuildUpdateSource {
  store: TestBuildStore;
  /**
   * The newest build testers can install right now, if it's newer than this
   * one; null when this one is current. Throws when it can't tell.
   */
  findNewerBuild(): Promise<TestBuild | null>;
  /** Opens the store page where the tester installs it. */
  openStore(): Promise<void>;
}

export interface TestBuildUpdate extends TestBuild {
  store: TestBuildStore;
}

export interface TestBuildUpdateManager {
  /** A newer build to offer, or null when there's nothing to show. */
  available: ReadonlySignal<TestBuildUpdate | null>;
  /** Looks for a newer build now. Called on start and on every return to the app. */
  check(): Promise<void>;
  /** Opens the store and hides the offer until the app next starts. */
  openStore(): Promise<void>;
  /** Hides the offer until an even newer build comes out. */
  dismiss(): void;
  dispose(): void;
}

const registeredSource = signal<TestBuildUpdateSource | null>(null);

export function registerTestBuildUpdateSource(
  source: TestBuildUpdateSource
): void {
  registeredSource.value = source;
}

/** The newest build the tester chose "Not now" for. */
export const DISMISSED_TEST_BUILD_KEY = "sb-test-build-dismissed";

type VisibilityTarget = Pick<
  Document,
  "visibilityState" | "addEventListener" | "removeEventListener"
>;

export function createTestBuildUpdateManager(
  options: {
    source?: ReadonlySignal<TestBuildUpdateSource | null>;
    storage?: Pick<Storage, "getItem" | "setItem">;
    /** Re-checks whenever this becomes visible (the app comes back to the front). */
    visibility?: VisibilityTarget | null;
  } = {}
): TestBuildUpdateManager {
  const source = options.source ?? registeredSource;
  const storage = options.storage ?? safeLocalStorage;
  const visibility =
    options.visibility !== undefined
      ? options.visibility
      : typeof document !== "undefined"
        ? document
        : null;

  const newest = signal<TestBuildUpdate | null>(null);
  const dismissedBuild = signal(readDismissedBuild());
  /** Builds the tester went to the store for in this run of the app. */
  const openedBuild = signal(0);

  const available = computed(() => {
    const update = newest.value;
    if (
      !update ||
      update.build <= dismissedBuild.value ||
      update.build <= openedBuild.value
    ) {
      return null;
    }
    return update;
  });

  function readDismissedBuild(): number {
    try {
      return Number(storage.getItem(DISMISSED_TEST_BUILD_KEY)) || 0;
    } catch {
      return 0;
    }
  }

  let inFlight: Promise<void> | null = null;

  function check(): Promise<void> {
    const current = source.value;
    if (!current) return Promise.resolve();
    inFlight ??= (async () => {
      try {
        const build = await current.findNewerBuild();
        newest.value = build ? { ...build, store: current.store } : null;
      } catch (error) {
        // Not installed from the store, offline, or the store didn't answer:
        // keep whatever the last successful check found.
        console.warn(
          "[TestBuildUpdates] Couldn't check for a newer build.",
          error
        );
      } finally {
        inFlight = null;
      }
    })();
    return inFlight;
  }

  async function openStore(): Promise<void> {
    const update = available.value;
    const current = source.value;
    if (!update || !current) return;
    openedBuild.value = update.build;
    await current.openStore();
  }

  function dismiss(): void {
    const update = available.value;
    if (!update) return;
    dismissedBuild.value = update.build;
    try {
      storage.setItem(DISMISSED_TEST_BUILD_KEY, String(update.build));
    } catch {
      // Without storage the offer comes back next time the app starts.
    }
  }

  // The native entry point registers its source after the app has started.
  const disposeSourceWatch = source.subscribe((current) => {
    if (current) void check();
  });

  const onVisibilityChange = () => {
    if (visibility?.visibilityState === "visible") void check();
  };
  visibility?.addEventListener("visibilitychange", onVisibilityChange);

  return {
    available,
    check,
    openStore,
    dismiss,
    dispose: () => {
      disposeSourceWatch();
      visibility?.removeEventListener("visibilitychange", onVisibilityChange);
    },
  };
}
