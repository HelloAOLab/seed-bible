// @vitest-environment jsdom
import {
  createBookmarksManager,
  MAX_BOOKMARKS,
  type Bookmark,
  type BookmarksManager,
  type BookmarksPayload,
} from "@packages/seed-bible/seed-bible/managers/BookmarksManager";
import type { LoginManager } from "@packages/seed-bible/seed-bible/managers/LoginManager";
import {
  createInMemoryRecordStore,
  type OfflineRecordStore,
} from "@packages/seed-bible/seed-bible/managers/OfflineRecordStore";
import { CasualOSManager } from "@packages/seed-bible/seed-bible/managers/OsManager";
import type { AdoptionChoice } from "@packages/seed-bible/seed-bible/managers/RecordSyncManager";
import { signal } from "@preact/signals";
import type { Mock } from "vitest";

const GEN_10 = { translationId: "BSB", bookId: "GEN", chapterNumber: 10 };
const EXO_3 = { translationId: "BSB", bookId: "EXO", chapterNumber: 3 };
const PSA_23 = { translationId: "BSB", bookId: "PSA", chapterNumber: 23 };

function aBookmark(overrides: Partial<Bookmark> = {}): Bookmark {
  return {
    id: "bm-1",
    name: "My bookmark",
    colorId: "orange",
    ...GEN_10,
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

const NOT_FOUND = {
  success: false,
  errorCode: "data_not_found",
  errorMessage: "Data not found",
};

describe("BookmarksManager", () => {
  let getDataMock: Mock;
  let recordDataMock: Mock;
  let warnSpy: Mock;
  let login: LoginManager;
  let os: CasualOSManager;
  /** The bookmarks kept on the device, shared by every manager in a test. */
  let store: OfflineRecordStore<BookmarksPayload>;
  /** What the records server holds, by address. */
  let records: Record<string, unknown>;
  let managers: BookmarksManager[];

  const createManager = (
    options: { confirmAdoption?: () => Promise<AdoptionChoice> } = {}
  ) => {
    const manager = createBookmarksManager(os, login, { store, ...options });
    managers.push(manager);
    return manager;
  };

  // A zero-delay timer runs only once the whole microtask queue has drained,
  // however many awaits deep the store-then-server chain is.
  const flushPromises = () =>
    new Promise<void>((resolve) => setTimeout(resolve, 0));

  /** Lets every queued change reach the server. */
  const settle = async (manager: BookmarksManager) => {
    await flushPromises();
    await manager.sync.sync();
    await flushPromises();
  };

  /** What the server holds for the bookmarks record. */
  const onServer = (): Bookmark[] =>
    (records.readingBookmarks as BookmarksPayload | undefined)?.bookmarks ?? [];

  /** Writes to the server as another device would. */
  const otherDeviceWrites = (bookmarks: Bookmark[]) => {
    records.readingBookmarks = { bookmarks };
  };

  const goOffline = () => {
    getDataMock.mockRejectedValue(new Error("offline"));
    recordDataMock.mockRejectedValue(new Error("offline"));
    window.dispatchEvent(new Event("offline"));
  };

  const serveRecords = () => {
    getDataMock.mockImplementation(async (_userId: string, address: string) =>
      address in records ? { success: true, data: records[address] } : NOT_FOUND
    );
    recordDataMock.mockImplementation(
      async (_userId: string, address: string, data: unknown) => {
        records[address] = data;
        return { success: true };
      }
    );
  };

  const goOnline = () => {
    serveRecords();
    window.dispatchEvent(new Event("online"));
  };

  beforeEach(() => {
    records = {};
    managers = [];
    store = createInMemoryRecordStore<BookmarksPayload>();
    os = CasualOSManager();
    getDataMock = vi.spyOn(os, "getData") as unknown as Mock;
    recordDataMock = vi.spyOn(os, "recordData") as unknown as Mock;
    serveRecords();
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    login = {
      userId: signal<string | null>("user-1"),
      login: vi.fn().mockResolvedValue(undefined),
    } as unknown as LoginManager;
  });

  afterEach(() => {
    for (const manager of managers) {
      manager.sync.dispose();
    }
    warnSpy.mockRestore();
  });

  it("starts empty and reads nothing from the server when signed out", async () => {
    login.userId.value = null;

    const manager = createManager();
    await flushPromises();

    expect(manager.bookmarks.value).toEqual([]);
    expect(await manager.ensureLoaded()).toBe(true);
    expect(getDataMock).not.toHaveBeenCalled();
  });

  it("loads only the readingBookmarks record", async () => {
    // A user with a full saves history must not see it as bookmarks.
    records = {
      readingBookmarks: { bookmarks: [aBookmark()] },
      bookmarks: { bookmarks: [aBookmark({ id: "legacy" })] },
      saves: { saves: [aBookmark({ id: "save" })] },
    };

    const manager = createManager();
    await flushPromises();

    expect(manager.bookmarks.value.map((b) => b.id)).toEqual(["bm-1"]);
    expect(
      new Set(getDataMock.mock.calls.map((call) => call[1] as string))
    ).toEqual(new Set(["readingBookmarks"]));
  });

  it("keeps a change the server refused on the device after reopening, and sends it with the next change", async () => {
    records = {
      readingBookmarks: {
        bookmarks: [aBookmark({ id: "a" }), aBookmark({ id: "b" })],
      },
    };
    const manager = createManager();
    await flushPromises();
    recordDataMock.mockResolvedValue({
      success: false,
      errorCode: "not_authorized",
    });
    await manager.moveBookmark("a", EXO_3);
    await settle(manager);
    manager.sync.dispose();

    serveRecords();
    const reopened = createManager();
    await flushPromises();

    expect(reopened.bookmarks.value.find((bm) => bm.id === "a")).toMatchObject(
      EXO_3
    );

    await reopened.updateBookmark("b", { name: "Renamed", colorId: "red" });
    await settle(reopened);
    expect(onServer()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "a", ...EXO_3 }),
        expect.objectContaining({ id: "b", name: "Renamed" }),
      ])
    );
  });

  describe("when the device's storage can't be used", () => {
    /** Every call fails, as when storage is blocked or another tab upgraded it. */
    const brokenStore = (): OfflineRecordStore<BookmarksPayload> => {
      const fail = async () => {
        throw new Error("The database connection is closing.");
      };
      return {
        listForCollection: fail,
        listForOwner: fail,
        get: fail,
        put: fail,
        delete: fail,
        update: fail,
        listPending: fail,
        getListed: fail,
        reconcileCollection: fail,
        adoptLocalRows: fail,
        discardLocalRows: fail,
        clearSynced: fail,
        requeue: fail,
      };
    };

    it("still loads and saves bookmarks while online", async () => {
      records = { readingBookmarks: { bookmarks: [aBookmark()] } };
      store = brokenStore();
      const manager = createManager();
      await flushPromises();

      expect(await manager.ensureLoaded()).toBe(true);
      expect(manager.bookmarks.value.map((bm) => bm.id)).toEqual(["bm-1"]);

      await manager.moveBookmark("bm-1", EXO_3);
      await settle(manager);
      expect(onServer()).toEqual([expect.objectContaining(EXO_3)]);
    });

    it("says a save failed rather than lose it when storage breaks mid-session", async () => {
      records = { readingBookmarks: { bookmarks: [aBookmark()] } };
      const working = store;
      let broken = false;
      store = {
        ...working,
        update: async (...args) => {
          if (broken) throw new Error("QuotaExceededError");
          return working.update(...args);
        },
      };
      const manager = createManager();
      await flushPromises();
      broken = true;

      await expect(manager.moveBookmark("bm-1", EXO_3)).rejects.toThrow();

      // Trying again works, from a copy reloaded from the server.
      await manager.moveBookmark("bm-1", EXO_3);
      await settle(manager);
      expect(manager.bookmarks.value).toEqual([expect.objectContaining(EXO_3)]);
      expect(onServer()).toEqual([expect.objectContaining(EXO_3)]);
    });
  });

  it("refuses an offline change once bookmarks can only be kept in memory", async () => {
    records = { readingBookmarks: { bookmarks: [aBookmark()] } };
    const working = store;
    let broken = false;
    store = {
      ...working,
      update: async (...args) => {
        if (broken) throw new Error("QuotaExceededError");
        return working.update(...args);
      },
    };
    const manager = createManager();
    await flushPromises();
    broken = true;
    await expect(manager.moveBookmark("bm-1", EXO_3)).rejects.toThrow();
    expect(await manager.ensureLoaded()).toBe(true);

    goOffline();
    try {
      // Memory doesn't survive closing the app, so saying it's saved would
      // be a promise nothing keeps.
      await expect(manager.moveBookmark("bm-1", PSA_23)).rejects.toThrow();
      expect(manager.bookmarks.value[0]).toMatchObject(GEN_10);

      goOnline();
      await manager.moveBookmark("bm-1", PSA_23);
      await settle(manager);
      expect(onServer()).toEqual([expect.objectContaining(PSA_23)]);
    } finally {
      window.dispatchEvent(new Event("online"));
    }
  });

  it("rejects an invalid bookmark without giving up on the device's storage", async () => {
    const manager = createManager();
    await flushPromises();

    await expect(
      manager.createBookmark(
        { name: "Broken", colorId: "red" },
        { ...GEN_10, chapterNumber: 0 }
      )
    ).rejects.toThrow();

    // Device storage still works, so a change made offline is kept.
    goOffline();
    try {
      const created = await manager.createBookmark(
        { name: "Flight", colorId: "blue" },
        PSA_23
      );
      expect(created).not.toBeNull();
      expect(manager.bookmarks.value).toEqual([created]);
    } finally {
      window.dispatchEvent(new Event("online"));
    }
  });

  it("refuses offline changes where the browser has no device storage", async () => {
    // jsdom has no IndexedDB, so with no store passed in, bookmarks live in
    // memory.
    const manager = createBookmarksManager(os, login);
    managers.push(manager);
    await flushPromises();

    goOffline();
    try {
      // Memory is gone when the tab closes, so the bookmark would look kept
      // and then vanish before it could reach the server.
      await expect(
        manager.createBookmark({ name: "Flight", colorId: "blue" }, PSA_23)
      ).rejects.toThrow();
      expect(manager.bookmarks.value).toEqual([]);
    } finally {
      window.dispatchEvent(new Event("online"));
    }
  });

  it("keeps a change on the device without waiting for a stalled reconnect", async () => {
    records = { readingBookmarks: { bookmarks: [aBookmark()] } };
    const manager = createManager();
    await flushPromises();

    // Back online on a connection that never answers (a captive portal).
    getDataMock.mockImplementation(() => new Promise(() => {}));
    window.dispatchEvent(new Event("offline"));
    window.dispatchEvent(new Event("online"));

    let moved = false;
    void manager.moveBookmark("bm-1", EXO_3).then(() => {
      moved = true;
    });
    await flushPromises();

    expect(moved).toBe(true);
    expect(manager.bookmarks.value[0]).toMatchObject(EXO_3);
  });

  it("doesn't let a load that never finishes hold up the reload when the connection comes back", async () => {
    records = { readingBookmarks: { bookmarks: [aBookmark({ id: "a" })] } };
    const manager = createManager();
    await flushPromises();
    // Back online through a sign-in page that never answers.
    getDataMock.mockImplementation(() => new Promise(() => {}));
    window.dispatchEvent(new Event("offline"));
    window.dispatchEvent(new Event("online"));
    await flushPromises();

    // The real connection returns, and another device added one meanwhile.
    records = {
      readingBookmarks: {
        bookmarks: [aBookmark({ id: "a" }), aBookmark({ id: "b" })],
      },
    };
    serveRecords();
    window.dispatchEvent(new Event("offline"));
    window.dispatchEvent(new Event("online"));
    await settle(manager);

    expect(manager.bookmarks.value.map((b) => b.id).sort()).toEqual(["a", "b"]);
  });

  it("shows another device's changes alongside a change the server refused", async () => {
    const a = aBookmark({ id: "a" });
    const b = aBookmark({ id: "b" });
    records = { readingBookmarks: { bookmarks: [a, b] } };
    const manager = createManager();
    await flushPromises();
    recordDataMock.mockResolvedValue({
      success: false,
      errorCode: "not_authorized",
    });
    await manager.moveBookmark("a", EXO_3);
    await settle(manager);
    manager.sync.dispose();

    otherDeviceWrites([a, { ...b, ...PSA_23, updatedAt: 5000 }]);
    serveRecords();
    recordDataMock.mockClear();
    const reopened = createManager();
    await flushPromises();

    const shown = (id: string) =>
      reopened.bookmarks.value.find((bm) => bm.id === id);
    expect(shown("a")).toMatchObject(EXO_3);
    expect(shown("b")).toMatchObject(PSA_23);
    // Not sent again on its own: the server refused it.
    expect(recordDataMock).not.toHaveBeenCalled();

    await reopened.updateBookmark("a", { name: "Renamed", colorId: "red" });
    await settle(reopened);
    expect(onServer()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "a", name: "Renamed", ...EXO_3 }),
        expect.objectContaining({ id: "b", ...PSA_23 }),
      ])
    );
  });

  it("keeps a change the server refused through a sign-out", async () => {
    records = { readingBookmarks: { bookmarks: [aBookmark()] } };
    const manager = createManager();
    await flushPromises();
    recordDataMock.mockResolvedValue({
      success: false,
      errorCode: "not_authorized",
    });
    await manager.moveBookmark("bm-1", EXO_3);
    await settle(manager);

    login.userId.value = null;
    await flushPromises();
    goOffline();
    try {
      login.userId.value = "user-1";
      await flushPromises();

      expect(await manager.ensureLoaded()).toBe(true);
      expect(manager.bookmarks.value[0]).toMatchObject(EXO_3);
    } finally {
      window.dispatchEvent(new Event("online"));
    }
  });

  it("saves to a record the server holds with nothing in it", async () => {
    records = { readingBookmarks: null };
    const manager = createManager();
    await flushPromises();
    expect(manager.bookmarks.value).toEqual([]);

    await manager.createBookmark({ name: "New", colorId: "red" }, EXO_3);
    await settle(manager);

    expect(records.readingBookmarks).toEqual({
      bookmarks: [expect.objectContaining({ name: "New", ...EXO_3 })],
    });
    expect(manager.sync.syncErrors.value.size).toBe(0);
  });

  it("never writes over a list holding a bookmark it can't read", async () => {
    // A bookmark another client wrote in a form this one doesn't accept.
    const broken = { id: "broken", name: "" };
    records = { readingBookmarks: { bookmarks: [aBookmark()] } };
    const manager = createManager();
    await flushPromises();
    records.readingBookmarks = { bookmarks: [aBookmark(), broken] };

    await manager.moveBookmark("bm-1", EXO_3);
    await settle(manager);

    expect(recordDataMock).not.toHaveBeenCalled();
    expect(records.readingBookmarks).toEqual({
      bookmarks: [aBookmark(), broken],
    });
    // The move is kept on the device.
    expect(manager.bookmarks.value[0]).toMatchObject(EXO_3);
  });

  it("orders bookmarks most recently moved first", async () => {
    records = {
      readingBookmarks: {
        bookmarks: [
          aBookmark({ id: "old", updatedAt: 100 }),
          aBookmark({ id: "new", updatedAt: 300 }),
          aBookmark({ id: "mid", updatedAt: 200 }),
        ],
      },
    };

    const manager = createManager();
    await flushPromises();

    expect(manager.bookmarks.value.map((b) => b.id)).toEqual([
      "new",
      "mid",
      "old",
    ]);
  });

  it("creates a bookmark at a chapter and writes it", async () => {
    const manager = createManager();
    await flushPromises();

    const created = await manager.createBookmark(
      { name: "  Reading plan  ", colorId: "blue" },
      GEN_10
    );
    await settle(manager);

    expect(created).toMatchObject({
      name: "Reading plan",
      colorId: "blue",
      ...GEN_10,
    });
    expect(manager.bookmarks.value).toEqual([created]);
    expect(recordDataMock).toHaveBeenCalledWith(
      "user-1",
      "readingBookmarks",
      { bookmarks: [created] },
      { marker: "publicRead" }
    );
  });

  it("refuses a blank name", async () => {
    const manager = createManager();
    await flushPromises();

    const created = await manager.createBookmark(
      { name: "   ", colorId: "blue" },
      GEN_10
    );
    await settle(manager);

    expect(created).toBeNull();
    expect(recordDataMock).not.toHaveBeenCalled();
  });

  describe("the cap", () => {
    const stored = (count: number) =>
      Array.from({ length: count }, (_, i) => aBookmark({ id: `bm-${i}` }));

    it("stops creating at the cap", async () => {
      records = { readingBookmarks: { bookmarks: stored(MAX_BOOKMARKS) } };
      const manager = createManager();
      await flushPromises();

      expect(manager.canCreate.value).toBe(false);
      const created = await manager.createBookmark(
        { name: "One more", colorId: "red" },
        GEN_10
      );
      await settle(manager);

      expect(created).toBeNull();
      expect(manager.bookmarks.value).toHaveLength(MAX_BOOKMARKS);
      expect(recordDataMock).not.toHaveBeenCalled();
    });

    it("never truncates a stored list that is already over the cap", async () => {
      records = {
        readingBookmarks: { bookmarks: stored(MAX_BOOKMARKS + 2) },
      };
      const manager = createManager();
      await flushPromises();

      expect(manager.bookmarks.value).toHaveLength(MAX_BOOKMARKS + 2);

      await manager.moveBookmark("bm-0", EXO_3);
      await settle(manager);

      expect(onServer()).toHaveLength(MAX_BOOKMARKS + 2);
    });
  });

  it("moves a bookmark and brings it to the front", async () => {
    records = {
      readingBookmarks: {
        bookmarks: [
          aBookmark({ id: "a", updatedAt: 100 }),
          aBookmark({ id: "b", updatedAt: 200 }),
        ],
      },
    };
    const manager = createManager();
    await flushPromises();

    await manager.moveBookmark("a", EXO_3);
    await settle(manager);

    const [front] = manager.bookmarks.value;
    expect(front).toMatchObject({ id: "a", ...EXO_3 });
    expect(front!.updatedAt).toBeGreaterThan(200);
    expect(onServer().find((b) => b.id === "a")).toMatchObject(EXO_3);
  });

  it("renames and recolors without moving", async () => {
    records = { readingBookmarks: { bookmarks: [aBookmark()] } };
    const manager = createManager();
    await flushPromises();

    await manager.updateBookmark("bm-1", {
      name: "Sermon prep",
      colorId: "purple",
    });
    await settle(manager);

    const renamed = aBookmark({ name: "Sermon prep", colorId: "purple" });
    expect(manager.bookmarks.value).toEqual([renamed]);
    expect(onServer()).toEqual([renamed]);
  });

  it("deletes a bookmark", async () => {
    records = { readingBookmarks: { bookmarks: [aBookmark()] } };
    const manager = createManager();
    await flushPromises();

    await manager.removeBookmark("bm-1");
    await settle(manager);

    expect(manager.bookmarks.value).toEqual([]);
    expect(onServer()).toEqual([]);
  });

  it("keeps every change made in quick succession", async () => {
    records = {
      readingBookmarks: {
        bookmarks: [aBookmark({ id: "a" }), aBookmark({ id: "b" })],
      },
    };
    const manager = createManager();
    await flushPromises();

    await Promise.all([
      manager.removeBookmark("a"),
      manager.updateBookmark("b", { name: "Renamed", colorId: "red" }),
      manager.createBookmark({ name: "New", colorId: "blue" }, EXO_3),
    ]);
    await settle(manager);

    const names = (list: Bookmark[]) => list.map((b) => b.name).sort();
    expect(names(manager.bookmarks.value)).toEqual(["New", "Renamed"]);
    expect(names(onServer())).toEqual(["New", "Renamed"]);
  });

  describe("lookups by chapter", () => {
    it("returns every bookmark on the chapter, most recently moved first", async () => {
      records = {
        readingBookmarks: {
          bookmarks: [
            aBookmark({ id: "first", updatedAt: 100 }),
            aBookmark({ id: "elsewhere", ...EXO_3, updatedAt: 300 }),
            aBookmark({ id: "latest", updatedAt: 200 }),
          ],
        },
      };
      const manager = createManager();
      await flushPromises();

      expect(
        manager
          .getBookmarksForLocation("BSB", "GEN", 10)
          .map((bookmark) => bookmark.id)
      ).toEqual(["latest", "first"]);
    });

    it("ignores a bookmark on the same chapter in another translation", async () => {
      records = {
        readingBookmarks: {
          bookmarks: [aBookmark({ translationId: "KJV" })],
        },
      };
      const manager = createManager();
      await flushPromises();

      expect(manager.getBookmarksForLocation("BSB", "GEN", 10)).toEqual([]);
    });

    it("returns nothing for an unknown location", () => {
      const manager = createManager();
      expect(manager.getBookmarksForLocation(null, "GEN", 10)).toEqual([]);
    });
  });

  describe("when the record can't be read and the device has no copy", () => {
    beforeEach(() => {
      getDataMock.mockResolvedValue({
        success: false,
        errorCode: "server_error",
        errorMessage: "Server error",
      });
    });

    it("writes nothing rather than replace a record it never saw", async () => {
      const manager = createManager();
      await flushPromises();

      expect(await manager.ensureLoaded()).toBe(false);
      const created = await manager.createBookmark(
        { name: "My bookmark", colorId: "orange" },
        GEN_10
      );
      await settle(manager);

      expect(created).toBeNull();
      expect(recordDataMock).not.toHaveBeenCalled();
    });

    it("recovers on the next action once the read succeeds", async () => {
      const manager = createManager();
      await flushPromises();

      getDataMock.mockResolvedValue({
        success: true,
        data: { bookmarks: [aBookmark()] },
      });

      expect(await manager.ensureLoaded()).toBe(true);
      expect(manager.bookmarks.value.map((b) => b.id)).toEqual(["bm-1"]);
    });
  });

  // Reconnecting starts a reload and a sync pass, and each reads the server.
  // Which read goes out first isn't fixed, so both are held and released in
  // each order: in one of them the upload lands before the reload's older
  // answer comes back.
  it.each([
    ["first", [0, 1]],
    ["second", [1, 0]],
  ] as const)(
    "keeps offline bookmarks on screen when the %s read to go out is answered first",
    async (_label, order) => {
      // A first-time user: the server has no record.
      const manager = createManager();
      await flushPromises();
      goOffline();
      const created = await manager.createBookmark(
        { name: "Flight", colorId: "blue" },
        PSA_23
      );

      goOnline();
      // Each read answers with what the server held when it was asked.
      const held: (() => void)[] = [];
      getDataMock.mockImplementation(
        async (_userId: string, address: string) => {
          const answer =
            address in records
              ? { success: true, data: records[address] }
              : NOT_FOUND;
          if (held.length < 2) {
            await new Promise<void>((resolve) => held.push(resolve));
          }
          return answer;
        }
      );
      try {
        await vi.waitFor(() => expect(held).toHaveLength(2));
        held[order[0]]!();
        await flushPromises();
        held[order[1]]!();
        await settle(manager);

        expect(onServer()).toEqual([created]);
        expect(manager.bookmarks.value).toEqual([created]);
      } finally {
        for (const release of held) release();
        window.dispatchEvent(new Event("online"));
      }
    }
  );

  it("shows a change saved while a reload read the device, when the server can't be read", async () => {
    records = { readingBookmarks: { bookmarks: [aBookmark()] } };
    const inner = store;
    let releaseSave: () => void = () => {};
    let saveHeld: Promise<void> | null = null;
    let releaseRead: () => void = () => {};
    let holdNextRead = false;
    store = {
      ...inner,
      update: async (...args) => {
        if (saveHeld) await saveHeld;
        return inner.update(...args);
      },
      get: async (...args) => {
        const row = await inner.get(...args);
        if (holdNextRead) {
          holdNextRead = false;
          await new Promise<void>((resolve) => {
            releaseRead = resolve;
          });
        }
        return row;
      },
    };
    const manager = createManager();
    await flushPromises();
    goOffline();

    try {
      saveHeld = new Promise((resolve) => {
        releaseSave = resolve;
      });
      const moving = manager.moveBookmark("bm-1", EXO_3);
      await flushPromises();

      // Reconnect starts a reload, whose read of the device is held after it
      // has read the list from before the move.
      holdNextRead = true;
      getDataMock.mockResolvedValue({
        success: false,
        errorCode: "server_error",
      });
      window.dispatchEvent(new Event("online"));
      await flushPromises();

      saveHeld = null;
      releaseSave();
      await moving;
      releaseRead();
      await flushPromises();

      expect(manager.bookmarks.value[0]).toMatchObject(EXO_3);
    } finally {
      releaseSave();
      releaseRead();
    }
  });

  it("doesn't pass an empty list off as theirs to someone signing back in offline", async () => {
    records = { readingBookmarks: { bookmarks: [aBookmark()] } };
    const manager = createManager();
    await flushPromises();
    expect(manager.bookmarks.value).toHaveLength(1);

    login.userId.value = null;
    await flushPromises();
    goOffline();
    try {
      login.userId.value = "user-1";
      await flushPromises();

      expect(await manager.ensureLoaded()).toBe(false);
      expect(
        await manager.createBookmark({ name: "New", colorId: "red" }, EXO_3)
      ).toBeNull();
    } finally {
      window.dispatchEvent(new Event("online"));
    }
  });

  it("lets someone with no bookmarks yet create their first one offline after reopening", async () => {
    // The server has no record: this account has never made a bookmark.
    const online = createManager();
    await flushPromises();
    expect(await online.ensureLoaded()).toBe(true);
    online.sync.dispose();

    goOffline();
    try {
      const reopened = createManager();
      await flushPromises();

      expect(await reopened.ensureLoaded()).toBe(true);
      const created = await reopened.createBookmark(
        { name: "Flight", colorId: "blue" },
        PSA_23
      );
      expect(created).not.toBeNull();
      expect(reopened.bookmarks.value).toEqual([created]);

      goOnline();
      await settle(reopened);
      expect(onServer()).toEqual([created]);
    } finally {
      window.dispatchEvent(new Event("online"));
    }
  });

  describe("offline", () => {
    let manager: BookmarksManager;
    const a = aBookmark({ id: "a", name: "Reading plan", updatedAt: 200 });
    const b = aBookmark({ id: "b", name: "Sermon prep", updatedAt: 100 });

    beforeEach(async () => {
      records = { readingBookmarks: { bookmarks: [a, b] } };
      manager = createManager();
      await flushPromises();
      goOffline();
    });

    afterEach(() => {
      // Each manager reads `navigator.onLine` at creation, which jsdom never
      // changes, but the event resets any still listening.
      window.dispatchEvent(new Event("online"));
    });

    it("creates, moves, renames and deletes, keeping each on screen", async () => {
      const created = await manager.createBookmark(
        { name: "Flight", colorId: "blue" },
        PSA_23
      );
      await manager.moveBookmark("a", EXO_3);
      await manager.updateBookmark("a", { name: "Renamed", colorId: "red" });
      await manager.removeBookmark("b");
      await settle(manager);

      expect(created).not.toBeNull();
      // Unordered: the create and the move can land in the same millisecond.
      expect(manager.bookmarks.value).toHaveLength(2);
      expect(manager.bookmarks.value).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: "a", name: "Renamed", ...EXO_3 }),
          created,
        ])
      );
      expect(recordDataMock).not.toHaveBeenCalled();
      expect(manager.sync.pendingCount.value).toBe(1);
    });

    it("sends the queued changes on reconnect when nothing changed elsewhere", async () => {
      await manager.moveBookmark("a", EXO_3);
      await manager.removeBookmark("b");

      goOnline();
      await settle(manager);

      expect(onServer()).toEqual([
        expect.objectContaining({ id: "a", ...EXO_3 }),
      ]);
      expect(manager.sync.pendingCount.value).toBe(0);
    });

    it("shows the device's copy, with unsent changes, when reopened offline", async () => {
      await manager.moveBookmark("a", EXO_3);
      manager.sync.dispose();

      const reopened = createManager();
      await flushPromises();

      expect(await reopened.ensureLoaded()).toBe(true);
      expect(reopened.bookmarks.value).toEqual([
        expect.objectContaining({ id: "a", ...EXO_3 }),
        b,
      ]);

      await reopened.moveBookmark("b", PSA_23);
      // By id, not position: both moves can land in the same millisecond.
      expect(
        reopened.bookmarks.value.find((bm) => bm.id === "b")
      ).toMatchObject(PSA_23);
    });

    it("keeps both moves when another device moved a different bookmark", async () => {
      await manager.moveBookmark("a", EXO_3);
      otherDeviceWrites([a, { ...b, ...PSA_23, updatedAt: 5000 }]);

      goOnline();
      await settle(manager);

      const expected = [
        expect.objectContaining({ id: "a", ...EXO_3 }),
        expect.objectContaining({ id: "b", ...PSA_23 }),
      ];
      expect(onServer()).toEqual(expect.arrayContaining(expected));
      expect(manager.bookmarks.value).toEqual(expect.arrayContaining(expected));
    });

    it("keeps the later move when the same bookmark moved in both places", async () => {
      await manager.moveBookmark("a", EXO_3);
      const movedHereAt = manager.bookmarks.value[0]!.updatedAt;
      otherDeviceWrites([{ ...a, ...PSA_23, updatedAt: movedHereAt + 1 }, b]);

      goOnline();
      await settle(manager);

      expect(onServer().find((x) => x.id === "a")).toMatchObject(PSA_23);
      expect(manager.bookmarks.value[0]).toMatchObject({ id: "a", ...PSA_23 });
    });

    it("keeps this device's move when it is the later one", async () => {
      await manager.moveBookmark("a", EXO_3);
      otherDeviceWrites([{ ...a, ...PSA_23, updatedAt: 300 }, b]);

      goOnline();
      await settle(manager);

      expect(onServer().find((x) => x.id === "a")).toMatchObject(EXO_3);
    });

    it("keeps a rename here and a move elsewhere of the same bookmark", async () => {
      await manager.updateBookmark("a", { name: "Renamed", colorId: "red" });
      otherDeviceWrites([{ ...a, ...PSA_23, updatedAt: 5000 }, b]);

      goOnline();
      await settle(manager);

      expect(onServer().find((x) => x.id === "a")).toMatchObject({
        name: "Renamed",
        colorId: "red",
        ...PSA_23,
        updatedAt: 5000,
      });
    });

    it("doesn't bring back a bookmark deleted here, and keeps one created elsewhere", async () => {
      await manager.removeBookmark("b");
      const elsewhere = aBookmark({ id: "c", name: "Elsewhere" });
      otherDeviceWrites([a, b, elsewhere]);

      goOnline();
      await settle(manager);

      expect(
        onServer()
          .map((x) => x.id)
          .sort()
      ).toEqual(["a", "c"]);
    });

    it("keeps every bookmark when merging takes the list over the cap", async () => {
      for (let i = 0; i < MAX_BOOKMARKS - 2; i++) {
        await manager.createBookmark(
          { name: `Here ${i}`, colorId: "blue" },
          GEN_10
        );
      }
      otherDeviceWrites([
        a,
        b,
        aBookmark({ id: "there-1" }),
        aBookmark({ id: "there-2" }),
      ]);

      goOnline();
      await settle(manager);

      expect(onServer()).toHaveLength(MAX_BOOKMARKS + 2);
      expect(manager.bookmarks.value).toHaveLength(MAX_BOOKMARKS + 2);
    });

    it("shows changes from another device on reconnect with nothing queued", async () => {
      otherDeviceWrites([{ ...a, ...PSA_23, updatedAt: 5000 }, b]);

      goOnline();
      await settle(manager);

      expect(manager.bookmarks.value[0]).toMatchObject({ id: "a", ...PSA_23 });
    });

    it("keeps the other device's bookmarks when a bookmark is edited while the combined list uploads", async () => {
      const x = await manager.createBookmark(
        { name: "Flight", colorId: "blue" },
        PSA_23
      );
      const y = aBookmark({ id: "y", name: "Elsewhere" });
      otherDeviceWrites([a, b, y]);

      goOnline();
      let finishUpload!: () => void;
      recordDataMock.mockImplementationOnce(
        (_userId: string, address: string, data: unknown) =>
          new Promise((resolve) => {
            finishUpload = () => {
              records[address] = data;
              resolve({ success: true });
            };
          })
      );
      await vi.waitFor(() => expect(recordDataMock).toHaveBeenCalled());

      await manager.updateBookmark(x!.id, { name: "Renamed", colorId: "red" });
      finishUpload();
      await settle(manager);

      expect(
        onServer()
          .map((bm) => bm.name)
          .sort()
      ).toEqual(["Elsewhere", "Reading plan", "Renamed", "Sermon prep"]);
      expect(manager.bookmarks.value).toHaveLength(4);
    });

    it("never writes over a server record that isn't a bookmark list", async () => {
      await manager.moveBookmark("a", EXO_3);
      records.readingBookmarks = { bookmarks: "not a list" };

      goOnline();
      await settle(manager);

      expect(recordDataMock).not.toHaveBeenCalled();
      expect(records.readingBookmarks).toEqual({ bookmarks: "not a list" });
      // The move is still shown from the device.
      expect(manager.bookmarks.value[0]).toMatchObject({ id: "a", ...EXO_3 });
    });

    it("never writes over the record while the server can't be read", async () => {
      await manager.removeBookmark("a");
      await manager.removeBookmark("b");

      // Back online, but every read of the record fails.
      getDataMock.mockResolvedValue({
        success: false,
        errorCode: "server_error",
      });
      recordDataMock.mockResolvedValue({ success: true });
      window.dispatchEvent(new Event("online"));
      await settle(manager);

      expect(recordDataMock).not.toHaveBeenCalled();
      expect(onServer()).toEqual([a, b]);
      expect(manager.sync.pendingCount.value).toBe(1);
    });
  });

  it("doesn't bring the account's bookmarks back after a sign-out mid-save", async () => {
    records = { readingBookmarks: { bookmarks: [aBookmark()] } };
    // A save that has reached the device but whose transaction hasn't
    // reported back yet.
    const inner = store;
    let finishSave!: () => void;
    let saveHeld: Promise<void> | null = null;
    store = {
      ...inner,
      update: async (...args) => {
        await inner.update(...args);
        if (saveHeld) await saveHeld;
      },
    };
    const manager = createManager();
    await flushPromises();
    saveHeld = new Promise<void>((resolve) => {
      finishSave = resolve;
    });

    const moving = manager.moveBookmark("bm-1", EXO_3);
    await flushPromises();
    login.userId.value = null;
    finishSave();
    await moving;

    expect(manager.bookmarks.value).toEqual([]);
    // The unsent move stays on the device for that account.
    expect((await inner.get("user-1", "readingBookmarks"))?.pendingOp).toBe(
      "upsert"
    );
  });

  it("clears bookmarks and closes the panel on sign-out", async () => {
    records = { readingBookmarks: { bookmarks: [aBookmark()] } };
    const manager = createManager();
    await flushPromises();
    manager.isPanelOpen.value = true;

    login.userId.value = null;

    expect(manager.bookmarks.value).toEqual([]);
    expect(manager.isPanelOpen.value).toBe(false);
  });

  describe("signed out", () => {
    /** Creates, moves, renames, recolors and deletes, as a visitor would. */
    const useEveryAction = async (manager: BookmarksManager) => {
      const kept = await manager.createBookmark(
        { name: "Plan", colorId: "orange" },
        GEN_10
      );
      const gone = await manager.createBookmark(
        { name: "Scratch", colorId: "red" },
        PSA_23
      );
      expect(kept).not.toBeNull();
      expect(gone).not.toBeNull();
      await manager.moveBookmark(kept!.id, EXO_3);
      await manager.updateBookmark(kept!.id, {
        name: "Sermon prep",
        colorId: "blue",
      });
      await manager.removeBookmark(gone!.id);
    };

    beforeEach(() => {
      login.userId.value = null;
    });

    it.each([
      ["online", () => undefined],
      ["offline", goOffline],
    ])(
      "keeps every change on the device through a reopen (%s)",
      async (_label, setUp) => {
        setUp();
        try {
          const manager = createManager();
          await flushPromises();

          await useEveryAction(manager);
          await settle(manager);

          const expected = [
            expect.objectContaining({
              name: "Sermon prep",
              colorId: "blue",
              ...EXO_3,
            }),
          ];
          expect(manager.bookmarks.value).toEqual(expected);

          const reopened = createManager();
          await flushPromises();
          expect(reopened.bookmarks.value).toEqual(expected);
          expect(recordDataMock).not.toHaveBeenCalled();
        } finally {
          window.dispatchEvent(new Event("online"));
        }
      }
    );

    it("refuses a change it can't keep on a browser with no device storage", async () => {
      // No store passed, and the test environment has no IndexedDB, so the
      // manager falls back to memory, which a reload would wipe.
      expect(typeof indexedDB).toBe("undefined");
      const manager = createBookmarksManager(os, login);
      managers.push(manager);
      await flushPromises();

      await expect(
        manager.createBookmark({ name: "Plan", colorId: "orange" }, GEN_10)
      ).rejects.toThrow("can't be kept on this device");
      expect(manager.bookmarks.value).toEqual([]);
    });

    it("counts its device changes as not yet on an account", async () => {
      const manager = createManager();
      await flushPromises();

      await manager.createBookmark({ name: "Plan", colorId: "orange" }, GEN_10);
      await vi.waitFor(() => expect(manager.sync.pendingCount.value).toBe(1));
    });

    /** A manager whose visitor has left `names` on the device. */
    const signedOutWith = async (
      names: string[],
      choice: AdoptionChoice | (() => Promise<AdoptionChoice>)
    ) => {
      const confirmAdoption =
        typeof choice === "function" ? choice : () => Promise.resolve(choice);
      const manager = createManager({ confirmAdoption });
      await flushPromises();
      for (const name of names) {
        await manager.createBookmark({ name, colorId: "orange" }, PSA_23);
      }
      return manager;
    };

    it("combines them with the account's when the user adds them, even past the limit", async () => {
      const accountBookmarks = Array.from({ length: MAX_BOOKMARKS }, (_, i) =>
        aBookmark({ id: `acct-${i}`, name: `Account ${i}` })
      );
      records = { readingBookmarks: { bookmarks: accountBookmarks } };
      const confirmAdoption = vi.fn().mockResolvedValue("add");
      const manager = await signedOutWith(["Device"], confirmAdoption);

      login.userId.value = "user-1";
      await settle(manager);

      expect(confirmAdoption).toHaveBeenCalledTimes(1);
      const names = manager.bookmarks.value.map((b) => b.name).sort();
      expect(names).toEqual(
        [...accountBookmarks.map((b) => b.name), "Device"].sort()
      );
      expect(
        onServer()
          .map((b) => b.name)
          .sort()
      ).toEqual(names);
      expect(manager.canCreate.value).toBe(false);

      // Adopted onto the account, so signing out leaves nothing to show.
      login.userId.value = null;
      await flushPromises();
      expect(manager.bookmarks.value).toEqual([]);
    });

    it("shows added bookmarks straight away when signing in offline", async () => {
      const manager = await signedOutWith(["Device"], "add");
      goOffline();
      try {
        login.userId.value = "user-1";
        await flushPromises();

        expect(manager.bookmarks.value.map((b) => b.name)).toEqual(["Device"]);
      } finally {
        window.dispatchEvent(new Event("online"));
      }
    });

    it("removes them from the device when the user doesn't add them", async () => {
      records = { readingBookmarks: { bookmarks: [aBookmark()] } };
      const manager = await signedOutWith(["Device"], "discard");

      login.userId.value = "user-1";
      await settle(manager);
      expect(manager.bookmarks.value.map((b) => b.id)).toEqual(["bm-1"]);
      expect(onServer().map((b) => b.id)).toEqual(["bm-1"]);

      login.userId.value = null;
      await flushPromises();
      expect(manager.bookmarks.value).toEqual([]);
      expect(await store.listPending("local")).toEqual([]);
    });

    it("leaves them on the device, apart from the account, when the user keeps them", async () => {
      records = { readingBookmarks: { bookmarks: [aBookmark()] } };
      const manager = await signedOutWith(["Device"], "keep");

      login.userId.value = "user-1";
      await settle(manager);
      expect(manager.bookmarks.value.map((b) => b.id)).toEqual(["bm-1"]);
      expect(onServer().map((b) => b.id)).toEqual(["bm-1"]);

      login.userId.value = null;
      await flushPromises();
      expect(manager.bookmarks.value.map((b) => b.name)).toEqual(["Device"]);
    });

    it("doesn't ask about a signed-out list the visitor emptied", async () => {
      const confirmAdoption = vi.fn().mockResolvedValue("add");
      const manager = await signedOutWith(["Scratch"], confirmAdoption);
      await manager.removeBookmark(manager.bookmarks.value[0]!.id);

      login.userId.value = "user-1";
      await flushPromises();

      expect(confirmAdoption).not.toHaveBeenCalled();
    });

    it("never shows an account's bookmarks to a signed-out visitor or another account", async () => {
      login.userId.value = "user-1";
      records = { readingBookmarks: { bookmarks: [aBookmark()] } };
      const manager = createManager();
      await flushPromises();
      expect(manager.bookmarks.value).toHaveLength(1);

      login.userId.value = null;
      expect(manager.bookmarks.value).toEqual([]);
      await flushPromises();
      expect(manager.bookmarks.value).toEqual([]);

      getDataMock.mockImplementation(async (userId: string) =>
        userId === "user-2"
          ? NOT_FOUND
          : { success: true, data: records.readingBookmarks }
      );
      login.userId.value = "user-2";
      expect(manager.bookmarks.value).toEqual([]);
      await flushPromises();
      expect(manager.bookmarks.value).toEqual([]);
    });
  });
});
