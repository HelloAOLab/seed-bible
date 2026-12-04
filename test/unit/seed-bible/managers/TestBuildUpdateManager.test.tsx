import { signal } from "@preact/signals";
import {
  createTestBuildUpdateManager,
  DISMISSED_TEST_BUILD_KEY,
  type TestBuild,
  type TestBuildUpdateSource,
} from "@packages/seed-bible/seed-bible/managers/TestBuildUpdateManager";

/** A store whose newest build the test sets, like a new upload landing. */
interface FakeStore {
  newest: TestBuild | null;
  fails: boolean;
  opened: number;
  checks: number;
  source: TestBuildUpdateSource;
}

function createStore(newest: TestBuild | null = null): FakeStore {
  const store: FakeStore = {
    newest,
    fails: false,
    opened: 0,
    checks: 0,
    source: {
      store: "testflight",
      findNewerBuild: async () => {
        store.checks++;
        if (store.fails) throw new Error("offline");
        return store.newest;
      },
      openStore: async () => {
        store.opened++;
      },
    },
  };
  return store;
}

function createStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
}

function createVisibility() {
  const target = new EventTarget() as EventTarget & {
    visibilityState: DocumentVisibilityState;
  };
  target.visibilityState = "visible";
  return {
    target,
    goBackground() {
      target.visibilityState = "hidden";
      target.dispatchEvent(new Event("visibilitychange"));
    },
    comeBack() {
      target.visibilityState = "visible";
      target.dispatchEvent(new Event("visibilitychange"));
    },
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("TestBuildUpdateManager", () => {
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    warn.mockRestore();
  });

  function setup(
    options: {
      newest?: TestBuild | null;
      storage?: ReturnType<typeof createStorage>;
      registered?: boolean;
    } = {}
  ) {
    const store = createStore(options.newest ?? null);
    const source = signal<TestBuildUpdateSource | null>(
      options.registered === false ? null : store.source
    );
    const storage = options.storage ?? createStorage();
    const visibility = createVisibility();
    const manager = createTestBuildUpdateManager({
      source,
      storage,
      visibility: visibility.target as unknown as Document,
    });
    return { manager, store, source, storage, visibility };
  }

  it("offers a newer build as soon as the app starts", async () => {
    const { manager } = setup({ newest: { build: 42, version: "1.21.0" } });
    await flush();

    expect(manager.available.value).toEqual({
      build: 42,
      version: "1.21.0",
      store: "testflight",
    });
  });

  it("offers nothing when the installed build is the newest", async () => {
    const { manager, store } = setup();
    await flush();

    expect(store.checks).toBe(1);
    expect(manager.available.value).toBeNull();
  });

  it("never checks outside a test build, where nothing registers a store", async () => {
    const { manager, store } = setup({
      newest: { build: 42 },
      registered: false,
    });
    await manager.check();

    expect(store.checks).toBe(0);
    expect(manager.available.value).toBeNull();
  });

  it("checks once the native entry point registers its store", async () => {
    const { manager, store, source } = setup({
      newest: { build: 42 },
      registered: false,
    });
    source.value = store.source;
    await flush();

    expect(manager.available.value?.build).toBe(42);
  });

  it("finds a build uploaded while the app was in the background", async () => {
    const { manager, store, visibility } = setup();
    await flush();
    expect(manager.available.value).toBeNull();

    store.newest = { build: 43 };
    visibility.goBackground();
    visibility.comeBack();
    await flush();

    expect(manager.available.value?.build).toBe(43);
  });

  it("keeps the last answer when a check fails", async () => {
    const { manager, store, visibility } = setup({ newest: { build: 42 } });
    await flush();

    store.fails = true;
    visibility.comeBack();
    await flush();

    expect(manager.available.value?.build).toBe(42);
  });

  it("stops offering a dismissed build, across restarts", async () => {
    const storage = createStorage();
    const first = setup({ newest: { build: 42 }, storage });
    await flush();

    first.manager.dismiss();

    expect(first.manager.available.value).toBeNull();
    expect(storage.values.get(DISMISSED_TEST_BUILD_KEY)).toBe("42");

    const restarted = setup({ newest: { build: 42 }, storage });
    await flush();
    expect(restarted.manager.available.value).toBeNull();
  });

  it("offers an even newer build after one was dismissed", async () => {
    const { manager, store, visibility } = setup({ newest: { build: 42 } });
    await flush();
    manager.dismiss();

    store.newest = { build: 43 };
    visibility.comeBack();
    await flush();

    expect(manager.available.value?.build).toBe(43);
  });

  it("opens the store and hides the offer until the app restarts", async () => {
    const storage = createStorage();
    const { manager, store, visibility } = setup({
      newest: { build: 42 },
      storage,
    });
    await flush();

    await manager.openStore();

    expect(store.opened).toBe(1);
    expect(manager.available.value).toBeNull();

    // Back from the store without updating: not asked again straight away.
    visibility.comeBack();
    await flush();
    expect(manager.available.value).toBeNull();

    // Not remembered as dismissed, so a restart offers it again.
    expect(storage.values.has(DISMISSED_TEST_BUILD_KEY)).toBe(false);
    const restarted = setup({ newest: { build: 42 }, storage });
    await flush();
    expect(restarted.manager.available.value?.build).toBe(42);
  });

  it("still works when storage is unavailable", async () => {
    const storage = {
      ...createStorage(),
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    const { manager } = setup({
      newest: { build: 42 },
      storage: storage as unknown as ReturnType<typeof createStorage>,
    });
    await flush();
    expect(manager.available.value?.build).toBe(42);

    manager.dismiss();
    expect(manager.available.value).toBeNull();
  });

  it("stops checking on return to the app once disposed", async () => {
    const { manager, store, visibility } = setup();
    await flush();
    manager.dispose();

    visibility.comeBack();
    await flush();

    expect(store.checks).toBe(1);
  });
});
