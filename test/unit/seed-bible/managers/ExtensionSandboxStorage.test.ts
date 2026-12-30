// @vitest-environment jsdom
import { signal } from "@preact/signals";
import {
  createSandboxStorage,
  MAX_SANDBOX_STORAGE_BYTES,
  mergeSandboxStores,
  sandboxStorageAddress,
  type SandboxStorage,
  type SandboxStorageRecords,
} from "@packages/seed-bible/seed-bible/managers/ExtensionSandboxStorage";
import { SandboxBrokerError } from "@packages/seed-bible/seed-bible/managers/ExtensionSandboxErrors";

/**
 * Stands in for the CasualOS records server: one shared "account" store
 * that every simulated device reads and writes.
 */
function createRecords() {
  const data = new Map<string, { data: unknown; marker?: string }>();
  let failReads = false;
  const calls: string[] = [];
  const records: SandboxStorageRecords = {
    getData: (async (recordName: string, address: string) => {
      calls.push(`get ${recordName} ${address}`);
      if (failReads) {
        return { success: false, errorCode: "server_error" };
      }
      const stored = data.get(`${recordName}/${address}`);
      return stored
        ? { success: true, data: structuredClone(stored.data) }
        : { success: false, errorCode: "data_not_found" };
    }) as unknown as SandboxStorageRecords["getData"],
    recordData: (async (
      recordName: string,
      address: string,
      value: unknown,
      options: { marker?: string }
    ) => {
      calls.push(`record ${recordName} ${address}`);
      data.set(`${recordName}/${address}`, {
        data: structuredClone(value),
        marker: options.marker,
      });
      return { success: true };
    }) as unknown as SandboxStorageRecords["recordData"],
  };
  return {
    records,
    calls,
    stored: (userId: string, extensionId: string) =>
      data.get(`${userId}/${sandboxStorageAddress(extensionId)}`),
    failReads: (fail: boolean) => {
      failReads = fail;
    },
  };
}

describe("sandboxed extension storage sync", () => {
  let account: ReturnType<typeof createRecords>;
  let clock: number;
  const open: SandboxStorage[] = [];

  beforeEach(() => {
    localStorage.clear();
    account = createRecords();
    clock = 1_000;
  });

  afterEach(async () => {
    for (const storage of open.splice(0)) {
      await storage.dispose();
    }
  });

  /**
   * One device's storage for `ext.demo`. Each device has its own
   * localStorage in reality; tests switch devices with `newDevice()`.
   */
  function device(userId: string | null = "user-1") {
    const login = { userId: signal<string | null>(userId) };
    const storage = createSandboxStorage({
      extensionId: "ext.demo",
      login,
      records: account.records,
      pushDelayMs: 0,
      now: () => clock,
    });
    open.push(storage);
    return { storage, login };
  }

  /** Simulates moving to another device: nothing local carries over. */
  async function newDevice(userId: string | null = "user-1") {
    for (const storage of open.splice(0)) {
      await storage.dispose();
    }
    localStorage.clear();
    const next = device(userId);
    await next.storage.sync();
    return next;
  }

  /** Waits for a write's batched push to reach the account. */
  const synced = async (storage: SandboxStorage) => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await storage.sync();
  };

  it("isolates startup writes and discards them without syncing", async () => {
    const { storage } = device();
    storage.set("existing", "old");
    await synced(storage);
    const trial = storage.stage();
    trial.storage.remove("existing");
    trial.storage.set("__proto__", null);
    trial.storage.set("new", "trial");
    expect(trial.storage.keys()).toEqual(["__proto__", "new"]);
    expect(trial.storage.get("existing")).toBeNull();
    expect(trial.storage.get("new")).toBe("trial");
    expect(storage.keys()).toEqual(["existing"]);
    await synced(storage);
    trial.discard();
    expect(() => trial.storage.set("late", true)).toThrow();
    expect(() => trial.commit()).toThrow();
    expect(storage.get("existing")).toBe("old");
    expect((await newDevice()).storage.keys()).toEqual(["existing"]);
  });

  it("commits only startup edits and keeps the running frame connected", async () => {
    const { storage } = device();
    storage.set("remove", true);
    const trial = storage.stage();
    trial.storage.remove("remove");
    trial.storage.set("__proto__", "safe");
    storage.set("concurrent", 2);
    trial.commit();
    expect(storage.get("__proto__")).toBe("safe");
    expect(storage.get("remove")).toBeNull();
    storage.set("concurrent", 3);
    expect(trial.storage.get("concurrent")).toBe(3);
    trial.storage.set("later", true);
    expect(storage.get("later")).toBe(true);
    await synced(storage);
    const next = await newDevice();
    expect(next.storage.get("later")).toBe(true);
    expect(next.storage.get("__proto__")).toBe("safe");
    expect(next.storage.get("remove")).toBeNull();
  });

  it("rechecks quota before committing all edits together", () => {
    const { storage } = device(null);
    const trial = storage.stage();
    const large = "x".repeat(MAX_SANDBOX_STORAGE_BYTES / 2);
    trial.storage.set("small", true);
    trial.storage.set("large", large);
    expect(() => trial.storage.set("extra", large)).toThrow(SandboxBrokerError);
    expect(trial.storage.get("extra")).toBeNull();
    storage.set("concurrent", large);
    expect(() => trial.commit()).toThrow(SandboxBrokerError);
    trial.discard();
    expect(storage.keys()).toEqual(["concurrent"]);
  });

  it("preserves the active copy if the browser rejects the commit", () => {
    const { storage } = device(null);
    storage.set("current", "old");
    const trial = storage.stage();
    trial.storage.set("current", "new");
    trial.storage.set("extra", true);
    const save = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementationOnce(() => {
        throw new DOMException("Storage full", "QuotaExceededError");
      });
    try {
      expect(() => trial.commit()).toThrow("storage is full or blocked");
      trial.discard();
      expect(storage.get("current")).toBe("old");
      expect(storage.get("extra")).toBeNull();
    } finally {
      save.mockRestore();
    }
  });

  it("invalidates startup data when the storage owner changes", () => {
    const { storage, login } = device();
    const trial = storage.stage();
    trial.storage.set("private", "first account");
    login.userId.value = "user-2";
    expect(() => trial.storage.get("private")).toThrow(SandboxBrokerError);
    expect(() => trial.commit()).toThrow(SandboxBrokerError);
    expect(storage.keys()).toEqual([]);
    login.userId.value = "user-1";
    expect(() => trial.commit()).toThrow(SandboxBrokerError);
  });

  it("keeps a signed-out user's storage on the device", async () => {
    const { storage } = device(null);

    storage.set("note", "hi");
    await synced(storage);

    expect(storage.get("note")).toBe("hi");
    expect(account.calls).toEqual([]);
  });

  it("saves a signed-in user's storage to a private record in their account", async () => {
    const { storage } = device();
    await storage.sync();

    clock = 2_000;
    storage.set("note", "hi");
    await synced(storage);

    expect(account.stored("user-1", "ext.demo")).toEqual({
      marker: "private",
      data: { entries: { note: { value: "hi", updatedAtMs: 2_000 } } },
    });
  });

  it("brings it to the user's other devices", async () => {
    const first = device();
    first.storage.set("note", "from the phone");
    await synced(first.storage);

    const { storage } = await newDevice();

    expect(storage.get("note")).toBe("from the phone");
  });

  it("keeps both devices' changes when they change different keys", async () => {
    const phone = device();
    await phone.storage.sync();
    // Switching devices without losing the phone's copy: the laptop has
    // already synced before the phone's change goes out.
    const laptopLogin = { userId: signal<string | null>("user-1") };
    localStorage.clear();
    const laptop = createSandboxStorage({
      extensionId: "ext.demo",
      login: laptopLogin,
      records: account.records,
      pushDelayMs: 0,
      now: () => clock,
    });
    open.push(laptop);
    await laptop.sync();

    phone.storage.set("a", 1);
    laptop.set("b", 2);
    await synced(phone.storage);
    await synced(laptop);

    const { storage } = await newDevice();
    expect(storage.get("a")).toBe(1);
    expect(storage.get("b")).toBe(2);
  });

  it("keeps the newer of two changes to the same key", async () => {
    const first = device();
    clock = 2_000;
    first.storage.set("note", "older");
    await synced(first.storage);

    const second = await newDevice();
    clock = 3_000;
    second.storage.set("note", "newer");
    await synced(second.storage);

    const third = await newDevice();
    expect(third.storage.get("note")).toBe("newer");
  });

  it("doesn't let an older copy bring back a deleted key", async () => {
    const first = device();
    clock = 2_000;
    first.storage.set("note", "x");
    await synced(first.storage);
    const staleCopy = localStorage.getItem(
      "sb-sandbox-storage:ext.demo:user-1"
    );

    const second = await newDevice();
    clock = 3_000;
    second.storage.remove("note");
    await synced(second.storage);

    // The first device comes back with its old copy and syncs.
    await second.storage.dispose();
    localStorage.clear();
    localStorage.setItem("sb-sandbox-storage:ext.demo:user-1", staleCopy!);
    const returning = device();
    await returning.storage.sync();

    expect(returning.storage.get("note")).toBeNull();
    expect(returning.storage.keys()).toEqual([]);
  });

  it("clears the account's copy on uninstall, so other devices drop theirs", async () => {
    const first = device();
    clock = 2_000;
    first.storage.set("note", "x");
    await synced(first.storage);
    const otherDevicesCopy = localStorage.getItem(
      "sb-sandbox-storage:ext.demo:user-1"
    );

    clock = 3_000;
    await first.storage.clear();
    expect(account.stored("user-1", "ext.demo")!.data).toEqual({
      entries: {},
      clearedAtMs: 3_000,
    });

    // Another device still has the data, and syncs afterwards.
    await first.storage.dispose();
    localStorage.clear();
    localStorage.setItem(
      "sb-sandbox-storage:ext.demo:user-1",
      otherDevicesCopy!
    );
    const other = device();
    await other.storage.sync();
    expect(other.storage.get("note")).toBeNull();
    expect(account.stored("user-1", "ext.demo")!.data).toEqual({
      entries: {},
      clearedAtMs: 3_000,
    });

    // Installed again later, it starts empty and keeps what it writes now.
    clock = 4_000;
    other.storage.set("note", "fresh");
    await synced(other.storage);
    const later = await newDevice();
    expect(later.storage.get("note")).toBe("fresh");
  });

  it("keeps each account's storage apart on a shared device", async () => {
    const { storage, login } = device();
    await storage.sync();
    storage.set("note", "Ruth's");
    await synced(storage);

    login.userId.value = null;
    expect(storage.get("note")).toBeNull();

    login.userId.value = "user-2";
    await storage.sync();
    expect(storage.get("note")).toBeNull();
    expect(account.stored("user-2", "ext.demo")).toBeUndefined();

    login.userId.value = "user-1";
    await storage.sync();
    expect(storage.get("note")).toBe("Ruth's");
  });

  it("doesn't write over the account's copy when it couldn't read it", async () => {
    account.failReads(true);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { storage } = device();

    storage.set("note", "offline");
    await synced(storage);

    expect(account.calls.some((call) => call.startsWith("record"))).toBe(false);
    expect(storage.get("note")).toBe("offline");

    account.failReads(false);
    await storage.sync();
    expect(account.stored("user-1", "ext.demo")!.data).toMatchObject({
      entries: { note: { value: "offline" } },
    });
    vi.restoreAllMocks();
  });

  it("sends a write that was waiting when the extension stopped", async () => {
    const login = { userId: signal<string | null>("user-1") };
    const storage = createSandboxStorage({
      extensionId: "ext.demo",
      login,
      records: account.records,
      pushDelayMs: 60_000,
      now: () => clock,
    });
    await storage.sync();

    storage.set("note", "last word");
    await storage.dispose();

    expect(account.stored("user-1", "ext.demo")!.data).toMatchObject({
      entries: { note: { value: "last word" } },
    });
  });

  it("treats names built into JavaScript objects as keys that were never set", async () => {
    const { storage } = device();
    await storage.sync();

    expect(storage.get("toString")).toBeNull();
    expect(storage.get("constructor")).toBeNull();
    expect(storage.get("__proto__")).toBeNull();
    expect(storage.keys()).toEqual([]);

    storage.remove("constructor");
    await synced(storage);

    expect(storage.keys()).toEqual([]);
    expect(account.stored("user-1", "ext.demo")).toBeUndefined();
  });

  it("stores a key named __proto__ like any other, on this device and the next", async () => {
    const first = device();
    first.storage.set("__proto__", { polluted: true });
    first.storage.set("toString", "a value");
    await synced(first.storage);

    expect(first.storage.get("__proto__")).toEqual({ polluted: true });
    expect(first.storage.get("toString")).toBe("a value");
    expect(first.storage.keys().sort()).toEqual(["__proto__", "toString"]);

    const { storage } = await newDevice();

    expect(storage.get("__proto__")).toEqual({ polluted: true });
    expect(storage.get("toString")).toBe("a value");
    storage.remove("__proto__");
    expect(storage.get("__proto__")).toBeNull();
    expect(storage.keys()).toEqual(["toString"]);
  });

  describe("when the browser's storage is full", () => {
    beforeEach(() => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    const fillStorage = () =>
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new DOMException("Storage is full", "QuotaExceededError");
      });

    it("tells a signed-out user's extension, and keeps what was saved", () => {
      const { storage } = device(null);
      storage.set("note", "saved");
      fillStorage();

      expect(() => storage.set("note", "lost on reload")).toThrow(
        SandboxBrokerError
      );
      expect(storage.get("note")).toBe("saved");
    });

    it("still saves a signed-in user's storage to their account", async () => {
      const { storage } = device();
      await storage.sync();
      fillStorage();

      storage.set("note", "hi");
      await synced(storage);

      expect(storage.get("note")).toBe("hi");
      expect(account.stored("user-1", "ext.demo")?.data).toMatchObject({
        entries: { note: { value: "hi" } },
      });
    });
  });

  it("still holds an extension to the size limit", async () => {
    const { storage } = device();
    storage.set("a", "x".repeat(200 * 1024));

    expect(() => storage.set("b", "x".repeat(200 * 1024))).toThrow(
      SandboxBrokerError
    );
    expect(storage.get("b")).toBeNull();
  });

  it("reads what was stored on the device before storage synced", () => {
    localStorage.setItem(
      "sb-sandbox-storage:ext.demo",
      JSON.stringify({ note: "from before" })
    );

    const { storage } = device(null);

    expect(storage.get("note")).toBe("from before");
  });
});

describe("mergeSandboxStores()", () => {
  const day = 24 * 60 * 60 * 1000;

  it("forgets deletes after 90 days", () => {
    const merged = mergeSandboxStores(
      {
        entries: { old: { deletedAtMs: 0 }, recent: { deletedAtMs: 80 * day } },
      },
      { entries: {} },
      100 * day
    );
    expect(merged.entries).toEqual({ recent: { deletedAtMs: 80 * day } });
  });

  it("drops anything from before a clear", () => {
    const merged = mergeSandboxStores(
      { entries: { a: { value: 1, updatedAtMs: 5 } }, clearedAtMs: 10 },
      {
        entries: {
          b: { value: 2, updatedAtMs: 20 },
          c: { value: 3, updatedAtMs: 9 },
        },
      },
      30
    );
    expect(merged).toEqual({
      entries: { b: { value: 2, updatedAtMs: 20 } },
      clearedAtMs: 10,
    });
  });
});
