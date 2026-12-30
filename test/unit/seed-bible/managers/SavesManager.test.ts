// @vitest-environment jsdom
import {
  compareSaves,
  createSavesManager,
  DEFAULT_SAVE_CATEGORY,
  formatSaveVerse,
  normalizeSaveCategories,
  saveBelongsToCategory,
  type Save,
  type SaveCategory,
  type SavesManager,
  type SavesPayload,
} from "@packages/seed-bible/seed-bible/managers/SavesManager";
import type { LoginManager } from "@packages/seed-bible/seed-bible/managers/LoginManager";
import {
  createInMemoryRecordStore,
  type OfflineRecordStore,
} from "@packages/seed-bible/seed-bible/managers/OfflineRecordStore";
import { CasualOSManager } from "@packages/seed-bible/seed-bible/managers/OsManager";
import { effect, signal } from "@preact/signals";
import type { Mock, Mocked } from "vitest";

function createSave(overrides: Partial<Save> = {}): Save {
  return {
    id: "save-1",
    translationId: "BSB",
    bookId: "GEN",
    chapterNumber: 1,
    createdAt: 1000,
    categories: [DEFAULT_SAVE_CATEGORY],
    ...overrides,
  };
}

/** The pre-rename default folder, as it appears in a legacy record. */
const LEGACY_DEFAULT_CATEGORY = "My Bookmarks";

describe("SavesManager", () => {
  let getDataMock: Mock;
  let recordDataMock: Mock;
  let eraseDataMock: Mock;
  let captureMock: Mock;
  let warnSpy: Mock;
  let login: Mocked<LoginManager>;
  let os: CasualOSManager;
  /** The saves kept on the device, shared by every manager in a test. */
  let store: OfflineRecordStore<SavesPayload>;
  /** What the records server holds, by address. */
  let records: Record<string, unknown>;
  let managers: SavesManager[];

  const createManager = () => {
    const manager = createSavesManager(os, login, { store });
    managers.push(manager);
    return manager;
  };

  // A zero-delay timer runs only once the whole microtask queue has drained,
  // however many awaits deep the device-then-server chain is.
  const flushPromises = () =>
    new Promise<void>((resolve) => setTimeout(resolve, 0));

  /** Lets every queued change reach the server. */
  const settle = async (manager: SavesManager) => {
    await flushPromises();
    await manager.sync.sync();
    await flushPromises();
  };

  const NOT_FOUND = {
    success: false,
    errorCode: "data_not_found",
    errorMessage: "Data not found",
  };

  /**
   * Answers reads from {@link records} and keeps every write there, as the
   * records server does. Anything not listed answers the way the server does
   * for a record that isn't there.
   */
  const serveRecords = () => {
    getDataMock.mockImplementation(async (_userId: string, address: string) =>
      records[address] === undefined
        ? NOT_FOUND
        : { success: true, data: records[address] }
    );
    recordDataMock.mockImplementation(
      async (_userId: string, address: string, data: unknown) => {
        records[address] = data;
        return { success: true };
      }
    );
  };

  /** Replaces what the server holds. */
  const setRecords = (next: { saves?: unknown; bookmarks?: unknown }): void => {
    records = { ...next };
    serveRecords();
  };

  /**
   * What the server holds for the saves record. Every save these tests write
   * is a passage save, so the stored list is read as one.
   */
  const savesOnServer = () =>
    records.saves as
      | (Omit<SavesPayload, "saves" | "categories"> & {
          saves: Save[];
          categories: SaveCategory[];
        })
      | undefined;

  beforeEach(() => {
    records = {};
    managers = [];
    store = createInMemoryRecordStore<SavesPayload>();
    os = CasualOSManager();
    getDataMock = vi.spyOn(os, "getData") as unknown as Mock;
    recordDataMock = vi.spyOn(os, "recordData") as unknown as Mock;
    eraseDataMock = vi
      .spyOn(os, "eraseData")
      .mockResolvedValue(undefined as never);
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    captureMock = vi.fn();
    (globalThis as any).posthog = { capture: captureMock };
    serveRecords();

    login = {
      authBot: signal(null),
      sessionEnded: signal(null),
      userId: signal("user-1"),
      connectionId: "conn-1",
      profile: signal(null),
      cachedProfile: signal(null),
      localConfig: signal({}),
      hydrateLocalConfig: vi.fn(),
      isLocalConfigHydrated: signal(false),
      profilePromise: null,
      isProfileLoading: signal(false),
      isSavingProfile: signal(false),
      needsDisplayNamePrompt: signal(false),
      dismissDisplayNamePrompt: vi.fn(),
      updateProfile: vi.fn().mockResolvedValue(undefined),
      login: vi.fn().mockResolvedValue(undefined),
      logout: vi.fn().mockResolvedValue(undefined),
      getUserProfile: vi.fn().mockResolvedValue(null),
      getPublicProfile: vi.fn().mockResolvedValue(null),
      uploadProfilePicture: vi.fn().mockResolvedValue(undefined),
      userInfo: signal({ id: "user-1", email: "test@example.com" }),
      cancelLogin: vi.fn().mockResolvedValue(undefined),
      isLoginOpen: signal(false),
      requestLoginByEmail: vi
        .fn()
        .mockResolvedValue({ success: true, requestId: "req-1" }),
      adoptSession: vi.fn().mockResolvedValue(null),
      submitLoginCode: vi.fn().mockResolvedValue({
        success: true,
        userInfo: { id: "user-1", email: "test@example.com" },
      }),
    };
  });

  afterEach(() => {
    for (const manager of managers) {
      manager.sync.dispose();
    }
    warnSpy.mockRestore();
    delete (globalThis as any).authBot;
    delete (globalThis as any).posthog;
  });

  it("starts empty when logged out", () => {
    login.userId.value = null;

    const manager = createManager();

    expect(manager.saves.value).toEqual([]);
    expect(manager.categories.value).toEqual([{ name: DEFAULT_SAVE_CATEGORY }]);
    expect(Array.from(manager.expandedCategories.value)).toEqual([
      DEFAULT_SAVE_CATEGORY,
    ]);
    expect(manager.isFilterActive.value).toBe(false);
    expect(getDataMock).not.toHaveBeenCalled();
  });

  it("loads persisted saves and normalizes older item shapes", async () => {
    setRecords({
      saves: {
        saves: [
          {
            id: "no-category",
            translationId: "BSB",
            bookId: "GEN",
            chapterNumber: 1,
            createdAt: 1,
          },
          {
            id: "single",
            translationId: "BSB",
            bookId: "EXO",
            chapterNumber: 2,
            createdAt: 2,
            categories: ["Favorites"],
          },
          {
            id: "multi",
            translationId: "BSB",
            bookId: "LEV",
            chapterNumber: 3,
            createdAt: 3,
            categories: ["Favorites", "To Study"],
          },
        ],
      },
    });

    const manager = createManager();
    await flushPromises();

    expect(getDataMock).toHaveBeenCalledWith("user-1", "saves");
    expect(manager.saves.value).toEqual([
      createSave({ id: "no-category", createdAt: 1 }),
      createSave({
        id: "single",
        bookId: "EXO",
        chapterNumber: 2,
        createdAt: 2,
        categories: ["Favorites"],
      }),
      createSave({
        id: "multi",
        bookId: "LEV",
        chapterNumber: 3,
        createdAt: 3,
        categories: ["Favorites", "To Study"],
      }),
    ]);
    expect(manager.categories.value).toEqual([
      { name: DEFAULT_SAVE_CATEGORY },
      { name: "Favorites" },
      { name: "To Study" },
    ]);
  });

  describe("migration from the legacy bookmarks record", () => {
    const legacyRecord = {
      bookmarks: [
        {
          id: "legacy-1",
          translationId: "BSB",
          bookId: "GEN",
          chapterNumber: 1,
          createdAt: 1,
        },
        {
          id: "legacy-2",
          translationId: "BSB",
          bookId: "EXO",
          chapterNumber: 2,
          createdAt: 2,
          category: LEGACY_DEFAULT_CATEGORY,
        },
        {
          id: "legacy-3",
          translationId: "BSB",
          bookId: "LEV",
          chapterNumber: 3,
          createdAt: 3,
          verse: [5, 7],
          category: ["Favorites", "To Study"],
        },
      ],
      categories: [
        { name: LEGACY_DEFAULT_CATEGORY },
        { name: "Favorites" },
        { name: "To Study" },
      ],
    };

    const migratedSaves: Save[] = [
      createSave({ id: "legacy-1", createdAt: 1 }),
      createSave({
        id: "legacy-2",
        bookId: "EXO",
        chapterNumber: 2,
        createdAt: 2,
      }),
      createSave({
        id: "legacy-3",
        bookId: "LEV",
        chapterNumber: 3,
        createdAt: 3,
        verse: [5, 7],
        categories: ["Favorites", "To Study"],
      }),
    ];

    const migratedCategories = [
      { name: DEFAULT_SAVE_CATEGORY },
      { name: "Favorites" },
      { name: "To Study" },
    ];

    /** The newest `createdAt` the legacy record holds. */
    const LEGACY_HIGH_WATER_MARK = 3;

    /** What the copy-forward writes to the saves address. */
    const migratedPayload = {
      saves: migratedSaves,
      categories: migratedCategories,
      legacyMigratedThrough: LEGACY_HIGH_WATER_MARK,
    };

    it("copies a legacy-only record forward to the saves address", async () => {
      setRecords({ bookmarks: legacyRecord });

      const manager = createManager();
      await flushPromises();

      expect(manager.saves.value).toEqual(migratedSaves);
      // The pre-rename default folder becomes the new one, so the user ends up
      // with a single default rather than "My Bookmarks" plus an empty
      // "My Saves".
      expect(manager.categories.value).toEqual(migratedCategories);
      expect(recordDataMock).toHaveBeenCalledTimes(1);
      expect(recordDataMock).toHaveBeenCalledWith(
        "user-1",
        "saves",
        migratedPayload,
        { marker: "publicRead" }
      );
      expect(captureMock).toHaveBeenCalledWith(
        "saves_migrated_from_legacy_bookmarks",
        { saveCount: 3, categoryCount: 3 }
      );
    });

    it("merges a folder the user had already named My Saves", async () => {
      // The pre-rename default maps onto the new default name, so a user who
      // happened to have their own "My Saves" ends up with one folder holding
      // both sets rather than a duplicate.
      setRecords({
        bookmarks: {
          bookmarks: [
            {
              id: "from-default",
              translationId: "BSB",
              bookId: "GEN",
              chapterNumber: 1,
              createdAt: 1,
              category: LEGACY_DEFAULT_CATEGORY,
            },
            {
              id: "from-own-folder",
              translationId: "BSB",
              bookId: "EXO",
              chapterNumber: 2,
              createdAt: 2,
              category: DEFAULT_SAVE_CATEGORY,
            },
          ],
          categories: [
            { name: LEGACY_DEFAULT_CATEGORY },
            { name: DEFAULT_SAVE_CATEGORY },
          ],
        },
      });

      const manager = createManager();
      await flushPromises();

      expect(manager.categories.value).toEqual([
        { name: DEFAULT_SAVE_CATEGORY },
      ]);
      expect(manager.saves.value.map((save) => save.id)).toEqual([
        "from-default",
        "from-own-folder",
      ]);
      for (const save of manager.saves.value) {
        expect(save.categories).toEqual([DEFAULT_SAVE_CATEGORY]);
      }
    });

    it("never erases the legacy record", async () => {
      setRecords({ bookmarks: legacyRecord });

      createManager();
      await flushPromises();

      expect(eraseDataMock).not.toHaveBeenCalled();
      expect(recordDataMock).not.toHaveBeenCalledWith(
        "user-1",
        "bookmarks",
        expect.anything(),
        expect.anything()
      );
    });

    it("prefers an existing saves record and ignores a non-empty legacy one", async () => {
      setRecords({
        saves: {
          saves: [createSave({ id: "current-1", bookId: "JHN" })],
          categories: [{ name: DEFAULT_SAVE_CATEGORY }],
        },
        bookmarks: legacyRecord,
      });

      const manager = createManager();
      await flushPromises();

      expect(manager.saves.value).toEqual([
        createSave({ id: "current-1", bookId: "JHN" }),
      ]);
      expect(manager.categories.value).toEqual([
        { name: DEFAULT_SAVE_CATEGORY },
      ]);
      // Nothing is merged, and nothing is written — the existing record stands.
      expect(recordDataMock).not.toHaveBeenCalled();
    });

    /**
     * Answers each address from a fixture, where a fixture may be a failure
     * result rather than a payload — the case `setRecords` can't express.
     */
    const setReadResults = (results: {
      saves?: unknown;
      bookmarks?: unknown;
    }): void => {
      getDataMock.mockImplementation(
        async (_userId: string, address: string) => {
          const entry = results[address as keyof typeof results];
          if (entry === undefined) {
            return {
              success: false,
              errorCode: "data_not_found",
              errorMessage: "Data not found",
            };
          }
          if (
            entry &&
            typeof entry === "object" &&
            (entry as { success?: unknown }).success === false
          ) {
            return entry;
          }
          return { success: true, data: entry };
        }
      );
    };

    const readFailure = {
      success: false,
      errorCode: "server_error",
      errorMessage: "A server error occurred.",
    };

    it("does not migrate over a saves record it merely failed to read", async () => {
      // The dangerous case: an already-migrated user whose `saves` read
      // hiccups while the legacy read succeeds. Treating that as "no saves
      // record yet" would write their pre-migration snapshot over the real
      // one, losing every save made since they migrated.
      setReadResults({ saves: readFailure, bookmarks: legacyRecord });

      const manager = createManager();
      await flushPromises();

      expect(recordDataMock).not.toHaveBeenCalled();
      expect(captureMock).not.toHaveBeenCalledWith(
        "saves_migrated_from_legacy_bookmarks",
        expect.anything()
      );
      expect(manager.saves.value).toEqual([]);
    });

    it("does not write a save made after a failed load", async () => {
      // In-memory state after a failed read is empty because nothing loaded,
      // not because the user has nothing. Persisting it would replace the
      // record the read never reached.
      setReadResults({ saves: readFailure, bookmarks: legacyRecord });

      const manager = createManager();
      await flushPromises();

      await manager.addSave("BSB", "JHN", 3);

      expect(recordDataMock).not.toHaveBeenCalled();
      // And it is not shown as saved either. Keeping it in memory would fill
      // the star and put a row in the saves panel for something that was
      // never stored, which then disappears on the next reload.
      expect(manager.saves.value).toEqual([]);
      expect(manager.isLocationSaved("BSB", "JHN", 3)).toBe(false);
    });

    it("retries the failed load when the user next saves something", async () => {
      // A failed read is usually transient, and the user's next action is the
      // natural moment to recover from one — otherwise a single blip leaves
      // saves unwritable until a refresh.
      let attempt = 0;
      getDataMock.mockImplementation(
        async (_userId: string, address: string) => {
          if (address !== "saves") {
            return {
              success: false,
              errorCode: "data_not_found",
              errorMessage: "Data not found",
            };
          }
          attempt += 1;
          if (attempt === 1) {
            return readFailure;
          }
          return {
            success: true,
            data: {
              saves: [createSave({ id: "already-filed" })],
              categories: [{ name: DEFAULT_SAVE_CATEGORY }],
            },
          };
        }
      );

      const manager = createManager();
      await flushPromises();

      // Nothing loaded on the first attempt.
      expect(manager.saves.value).toEqual([]);

      await manager.addSave("BSB", "JHN", 3);
      await settle(manager);

      // The retry brought the real record in, so the new save lands on top of
      // it rather than replacing it.
      expect(manager.saves.value.map((save) => save.id)).toEqual([
        "already-filed",
        manager.saves.value[1]!.id,
      ]);
      expect(recordDataMock).toHaveBeenCalledTimes(1);
      expect(recordDataMock.mock.calls[0]![2].saves).toHaveLength(2);
    });

    it("survives a load whose request never gets an answer, and retries it", async () => {
      // `fetch` rejects outright when the connection drops. The load starts
      // from an effect with nothing awaiting it, so a rejection escaping
      // here becomes an uncaught error rather than a failed read.
      let attempt = 0;
      getDataMock.mockImplementation(
        async (_userId: string, address: string) => {
          if (address !== "saves") {
            return {
              success: false,
              errorCode: "data_not_found",
              errorMessage: "Data not found",
            };
          }
          attempt += 1;
          if (attempt === 1) {
            throw new TypeError("Failed to fetch");
          }
          return {
            success: true,
            data: {
              saves: [createSave({ id: "already-filed" })],
              categories: [{ name: DEFAULT_SAVE_CATEGORY }],
            },
          };
        }
      );
      const unhandled: unknown[] = [];
      const onUnhandled = (reason: unknown) => unhandled.push(reason);
      process.on("unhandledRejection", onUnhandled);

      try {
        const manager = createManager();
        await flushPromises();
        await new Promise((resolve) => setImmediate(resolve));

        expect(unhandled).toEqual([]);
        expect(manager.saves.value).toEqual([]);

        await manager.addSave("BSB", "JHN", 3);
        await settle(manager);

        expect(manager.saves.value.map((save) => save.id)).toContain(
          "already-filed"
        );
        expect(recordDataMock.mock.calls[0]![2].saves).toHaveLength(2);
      } finally {
        process.off("unhandledRejection", onUnhandled);
      }
    });

    it("still shows the saves when only the legacy request gets no answer", async () => {
      // The legacy read is only there for a telemetry check. A dropped
      // connection on it must not hold back the `saves` record that arrived.
      getDataMock.mockImplementation(
        async (_userId: string, address: string) => {
          if (address === "bookmarks") {
            throw new TypeError("Failed to fetch");
          }
          return {
            success: true,
            data: {
              saves: [createSave({ id: "already-filed" })],
              categories: [{ name: DEFAULT_SAVE_CATEGORY }],
            },
          };
        }
      );

      const manager = createManager();
      await flushPromises();

      expect(manager.saves.value.map((save) => save.id)).toEqual([
        "already-filed",
      ]);
      expect(recordDataMock).not.toHaveBeenCalled();
    });

    it("reports that nothing was saved while the saves still can't load", async () => {
      // Still offline when the user saves: the retry fails too. The caller
      // has to be told, or it closes the save window as if it worked.
      getDataMock.mockRejectedValue(new TypeError("Failed to fetch"));

      const manager = createManager();
      await flushPromises();

      await expect(manager.addSave("BSB", "JHN", 3)).resolves.toBe(false);
      expect(recordDataMock).not.toHaveBeenCalled();
      expect(manager.isLocationSaved("BSB", "JHN", 3)).toBe(false);
    });

    it("waits rather than starting fresh when the legacy read fails", async () => {
      // Neither address answered usefully, so whether there is a legacy record
      // to copy forward is still unknown. Applying an empty list here would
      // let the next save write a `saves` record and strand the migration.
      setReadResults({ bookmarks: readFailure });

      const manager = createManager();
      await flushPromises();

      await manager.addSave("BSB", "JHN", 3);

      expect(recordDataMock).not.toHaveBeenCalled();
    });

    it("still migrates when the legacy record is the only one there", async () => {
      // The other side of the guard: `data_not_found` on `saves` is an answer,
      // not a failure, so the copy-forward runs exactly as before.
      setReadResults({ bookmarks: legacyRecord });

      const manager = createManager();
      await flushPromises();

      expect(manager.saves.value).toEqual(migratedSaves);
      expect(recordDataMock).toHaveBeenCalledTimes(1);
    });

    it("neither rewrites nor duplicates on the load after a migration", async () => {
      setRecords({ bookmarks: legacyRecord });

      const first = createManager();
      await flushPromises();

      const written = recordDataMock.mock.calls[0]![2];
      recordDataMock.mockClear();
      captureMock.mockClear();

      // Second visit: the record the migration just wrote is now there.
      setRecords({ saves: written, bookmarks: legacyRecord });
      const second = createManager();
      await flushPromises();

      expect(second.saves.value).toEqual(first.saves.value);
      expect(second.categories.value).toEqual(first.categories.value);
      expect(recordDataMock).not.toHaveBeenCalled();
      expect(captureMock).not.toHaveBeenCalledWith(
        "saves_migrated_from_legacy_bookmarks",
        expect.anything()
      );
    });

    it("reports legacy ids that never made it into saves", async () => {
      setRecords({
        saves: {
          saves: [createSave({ id: "legacy-1", createdAt: 1 })],
          categories: [{ name: DEFAULT_SAVE_CATEGORY }],
        },
        bookmarks: legacyRecord,
      });

      createManager();
      await flushPromises();

      expect(captureMock).toHaveBeenCalledWith("saves_legacy_record_diverged", {
        orphanCount: 2,
        legacyCount: 3,
        saveCount: 1,
      });
    });

    it("stays quiet about a save the user deleted after migrating", async () => {
      // "In legacy, absent from saves" describes a deletion just as well as a
      // stale writer. Counting deletions would put a permanent floor under the
      // event for anyone who tidies their saves, and #1659 reads this metric
      // expecting zero to mean "nothing is writing to the old address".
      setRecords({
        saves: {
          ...migratedPayload,
          saves: migratedSaves.filter((save) => save.id !== "legacy-2"),
        },
        bookmarks: legacyRecord,
      });

      createManager();
      await flushPromises();

      expect(captureMock).not.toHaveBeenCalledWith(
        "saves_legacy_record_diverged",
        expect.anything()
      );
    });

    it("reports a bookmark a pre-rename tab wrote after the migration", async () => {
      // The case the event exists for: an entry newer than everything the
      // copy-forward carried over, so it cannot be a migrated save.
      setRecords({
        saves: migratedPayload,
        bookmarks: {
          ...legacyRecord,
          bookmarks: [
            ...legacyRecord.bookmarks,
            {
              id: "written-by-an-old-tab",
              translationId: "BSB",
              bookId: "NUM",
              chapterNumber: 4,
              createdAt: LEGACY_HIGH_WATER_MARK + 1,
              category: LEGACY_DEFAULT_CATEGORY,
            },
          ],
        },
      });

      createManager();
      await flushPromises();

      expect(captureMock).toHaveBeenCalledWith("saves_legacy_record_diverged", {
        orphanCount: 1,
        legacyCount: 4,
        saveCount: 3,
      });
    });

    it("keeps the migration marker on later writes", async () => {
      // The marker only means anything if it survives — every write after the
      // migration has to carry it, or the next load loses the line between a
      // deletion and a stale write.
      setRecords({ bookmarks: legacyRecord });

      const manager = createManager();
      await flushPromises();
      recordDataMock.mockClear();

      await manager.addSave("BSB", "JHN", 3);
      await settle(manager);

      expect(recordDataMock).toHaveBeenCalledTimes(1);
      expect(recordDataMock.mock.calls[0]![2]).toMatchObject({
        legacyMigratedThrough: LEGACY_HIGH_WATER_MARK,
      });
    });

    it("stays quiet when the legacy record adds nothing new", async () => {
      setRecords({
        saves: {
          saves: migratedSaves,
          categories: migratedCategories,
        },
        bookmarks: legacyRecord,
      });

      createManager();
      await flushPromises();

      expect(captureMock).not.toHaveBeenCalledWith(
        "saves_legacy_record_diverged",
        expect.anything()
      );
    });

    it("does not let the load overwrite a save made while it was in flight", async () => {
      let releaseReads = () => {};
      const reads = new Promise<void>((resolve) => {
        releaseReads = resolve;
      });
      getDataMock.mockImplementation(
        async (_userId: string, address: string) => {
          await reads;
          if (records[address] !== undefined) {
            return { success: true, data: records[address] };
          }
          if (address === "bookmarks") {
            return { success: true, data: legacyRecord };
          }
          return {
            success: false,
            errorCode: "data_not_found",
            errorMessage: "Data not found",
          };
        }
      );

      const manager = createManager();
      const adding = manager.addSave("BSB", "JHN", 3);
      await flushPromises();

      // The reads are still out, so nothing has been applied yet.
      expect(manager.saves.value).toEqual([]);

      releaseReads();
      await adding;
      await settle(manager);

      // The migrated saves and the new one both survive, and the copy-forward
      // still happened rather than being skipped.
      expect(manager.saves.value.map((s) => s.id)).toEqual([
        "legacy-1",
        "legacy-2",
        "legacy-3",
        manager.saves.value[3]!.id,
      ]);
      expect(manager.getSaveForLocation("BSB", "JHN", 3)).toBeDefined();
      expect(recordDataMock).toHaveBeenCalledTimes(2);
      expect(recordDataMock).toHaveBeenNthCalledWith(
        1,
        "user-1",
        "saves",
        migratedPayload,
        { marker: "publicRead" }
      );
    });

    it("keeps the migrated saves in memory when the copy-forward write fails", async () => {
      setRecords({ bookmarks: legacyRecord });
      recordDataMock.mockRejectedValue(new Error("offline"));

      const manager = createManager();
      await flushPromises();

      expect(manager.saves.value).toEqual(migratedSaves);
      expect(captureMock).not.toHaveBeenCalledWith(
        "saves_migrated_from_legacy_bookmarks",
        expect.anything()
      );
    });

    it("does not report a migration the records server refused", async () => {
      // The other half of the case above: the client reports a rejected write
      // by *resolving* with `success: false`, not by throwing. An unchecked
      // result made a refused copy-forward indistinguishable from one that
      // landed — and #1659 reads this event to decide when the legacy record
      // is safe to delete, so over-counting it errs toward deleting data that
      // never made it across.
      setRecords({ bookmarks: legacyRecord });
      recordDataMock.mockResolvedValue({
        success: false,
        errorCode: "data_too_large",
        errorMessage: "Data too large.",
      } as never);

      const manager = createManager();
      await flushPromises();

      expect(manager.saves.value).toEqual(migratedSaves);
      expect(captureMock).not.toHaveBeenCalledWith(
        "saves_migrated_from_legacy_bookmarks",
        expect.anything()
      );
    });
  });

  it("adds a save and avoids duplicates", async () => {
    const manager = createManager();
    await flushPromises();

    await manager.addSave("BSB", "GEN", 1);
    await settle(manager);

    expect(manager.isLocationSaved("BSB", "GEN", 1)).toBe(true);
    expect(manager.saves.value).toHaveLength(1);
    expect(recordDataMock).toHaveBeenCalledTimes(1);
    expect(recordDataMock).toHaveBeenCalledWith(
      "user-1",
      "saves",
      {
        saves: [
          expect.objectContaining({
            translationId: "BSB",
            bookId: "GEN",
            chapterNumber: 1,
            categories: [DEFAULT_SAVE_CATEGORY],
          }),
        ],
        categories: [{ name: DEFAULT_SAVE_CATEGORY }],
      },
      { marker: "publicRead" }
    );

    await manager.addSave("BSB", "GEN", 1);
    await settle(manager);

    expect(manager.saves.value).toHaveLength(1);
    expect(recordDataMock).toHaveBeenCalledTimes(1);
  });

  it("saves a whole chapter alongside a verse range in the same chapter", async () => {
    const manager = createManager();
    await flushPromises();

    await manager.addSave("BSB", "ROM", 8, { verse: [28, 30] });
    await manager.addSave("BSB", "ROM", 8);

    expect(manager.saves.value).toHaveLength(2);
    // The chapter-level save is its own entry: a verse-scoped save for the same
    // chapter does not stand in for it.
    expect(manager.getSaveForLocation("BSB", "ROM", 8)?.verse).toBeUndefined();
    expect(
      manager.getSaveForLocation("BSB", "ROM", 8, [28, 30])?.verse
    ).toEqual([28, 30]);
  });

  it("adds a save to multiple categories", async () => {
    const manager = createManager();
    await flushPromises();

    await manager.addSave("BSB", "GEN", 1, {
      categories: [DEFAULT_SAVE_CATEGORY, "Favorites"],
    });

    expect(manager.saves.value[0]?.categories).toEqual([
      DEFAULT_SAVE_CATEGORY,
      "Favorites",
    ]);
    expect(manager.categories.value).toEqual([
      { name: DEFAULT_SAVE_CATEGORY },
      { name: "Favorites" },
    ]);
  });

  it("looks up the save filed at a location", async () => {
    const manager = createManager();
    await flushPromises();

    await manager.addSave("BSB", "GEN", 1);
    await manager.addSave("BSB", "GEN", 1, { verse: 3 });
    await manager.addSave("BSB", "GEN", 1, { verse: [5, 7] });

    const chapter = manager.getSaveForLocation("BSB", "GEN", 1);
    expect(chapter?.verse).toBeUndefined();

    expect(manager.getSaveForLocation("BSB", "GEN", 1, 3)?.id).toBe(
      manager.saves.value.find((s) => s.verse === 3)?.id
    );
    expect(manager.getSaveForLocation("BSB", "GEN", 1, [5, 7])?.verse).toEqual([
      5, 7,
    ]);

    // A verse the user never saved, and a range that only partly overlaps a
    // saved one, both count as misses.
    expect(manager.getSaveForLocation("BSB", "GEN", 1, 4)).toBeUndefined();
    expect(manager.getSaveForLocation("BSB", "GEN", 1, [5, 6])).toBeUndefined();
    expect(manager.getSaveForLocation("BSB", "EXO", 1)).toBeUndefined();
  });

  it("removes a save from every folder it belongs to", async () => {
    const manager = createManager();
    await flushPromises();

    await manager.addSave("BSB", "GEN", 1, {
      categories: ["Favorites", "To Study"],
      verse: 3,
    });
    const id = manager.saves.value[0]!.id;

    await manager.removeSave(id);

    expect(manager.saves.value).toEqual([]);
    expect(manager.getSaveForLocation("BSB", "GEN", 1, 3)).toBeUndefined();
    // The folders themselves outlive the saves stored in them.
    expect(manager.categories.value).toEqual([
      { name: DEFAULT_SAVE_CATEGORY },
      { name: "Favorites" },
      { name: "To Study" },
    ]);
  });

  it("attempts login before adding when unauthenticated", async () => {
    login.userId.value = null;
    login.login.mockImplementation(async () => {
      login.userId.value = "user-2";
      (globalThis as any).authBot = { id: "user-2" };
      return { id: "user-2", email: "test@example.com" };
    });

    const manager = createManager();

    await manager.addSave("BSB", "GEN", 1);
    await settle(manager);

    expect(login.login).toHaveBeenCalledTimes(1);
    expect(manager.saves.value).toHaveLength(1);
    expect(recordDataMock).toHaveBeenCalledWith(
      "user-2",
      "saves",
      expect.any(Object),
      { marker: "publicRead" }
    );
  });

  it("does not persist if login fails to authenticate", async () => {
    login.userId.value = null;

    const manager = createManager();

    await manager.addSave("BSB", "GEN", 1);

    expect(login.login).toHaveBeenCalledTimes(1);
    expect(manager.saves.value).toEqual([]);
    expect(recordDataMock).not.toHaveBeenCalled();
  });

  it("removes a save from one category without touching the others", async () => {
    setRecords({
      saves: {
        saves: [
          createSave({
            categories: [DEFAULT_SAVE_CATEGORY, "Favorites", "To Study"],
          }),
        ],
        categories: [
          { name: DEFAULT_SAVE_CATEGORY },
          { name: "Favorites" },
          { name: "To Study" },
        ],
      },
    });

    const manager = createManager();
    await flushPromises();

    await manager.removeSaveFromCategory("save-1", "Favorites");
    await settle(manager);

    expect(manager.saves.value).toEqual([
      createSave({ categories: [DEFAULT_SAVE_CATEGORY, "To Study"] }),
    ]);
    expect(manager.categories.value).toEqual([
      { name: DEFAULT_SAVE_CATEGORY },
      { name: "Favorites" },
      { name: "To Study" },
    ]);
    expect(recordDataMock).toHaveBeenCalledWith(
      "user-1",
      "saves",
      {
        saves: [
          createSave({ categories: [DEFAULT_SAVE_CATEGORY, "To Study"] }),
        ],
        categories: [
          { name: DEFAULT_SAVE_CATEGORY },
          { name: "Favorites" },
          { name: "To Study" },
        ],
      },
      { marker: "publicRead" }
    );
  });

  it("deletes the save when removing it from its last category", async () => {
    setRecords({
      saves: {
        saves: [createSave({ categories: ["Favorites"] })],
        categories: [{ name: DEFAULT_SAVE_CATEGORY }, { name: "Favorites" }],
      },
    });

    const manager = createManager();
    await flushPromises();

    await manager.removeSaveFromCategory("save-1", "Favorites");

    expect(manager.saves.value).toEqual([]);
    expect(manager.categories.value).toEqual([
      { name: DEFAULT_SAVE_CATEGORY },
      { name: "Favorites" },
    ]);
  });

  it("ignores removal for an unknown save or a category it is not in", async () => {
    setRecords({
      saves: {
        saves: [createSave({ categories: ["Favorites"] })],
        categories: [{ name: DEFAULT_SAVE_CATEGORY }, { name: "Favorites" }],
      },
    });

    const manager = createManager();
    await flushPromises();

    await manager.removeSaveFromCategory("missing", "Favorites");
    await manager.removeSaveFromCategory("save-1", "To Study");
    await settle(manager);

    expect(manager.saves.value).toEqual([
      createSave({ categories: ["Favorites"] }),
    ]);
    expect(recordDataMock).not.toHaveBeenCalled();
  });

  it("creates, renames, and deletes categories with save updates", async () => {
    setRecords({
      saves: {
        saves: [
          createSave({ id: "cat-1", categories: ["To Study"] }),
          createSave({
            id: "cat-2",
            bookId: "EXO",
            categories: ["To Study"],
          }),
          createSave({
            id: "multi-1",
            bookId: "LEV",
            categories: ["To Study", "Favorites"],
          }),
        ],
        categories: [
          { name: DEFAULT_SAVE_CATEGORY },
          { name: "To Study" },
          { name: "Favorites" },
        ],
      },
    });

    const manager = createManager();
    await flushPromises();

    await manager.createCategory("  Later  ");
    expect(manager.categories.value).toEqual([
      { name: DEFAULT_SAVE_CATEGORY },
      { name: "To Study" },
      { name: "Favorites" },
      { name: "Later" },
    ]);

    await manager.renameCategory("To Study", "Deep Study");
    expect(manager.categories.value).toEqual([
      { name: DEFAULT_SAVE_CATEGORY },
      { name: "Deep Study" },
      { name: "Favorites" },
      { name: "Later" },
    ]);
    expect(
      manager.saves.value.every((s) => !s.categories.includes("To Study"))
    ).toBe(true);
    expect(
      manager.saves.value.filter((s) => s.categories.includes("Deep Study"))
        .length
    ).toBe(3);
    expect(
      manager.saves.value.find((s) => s.id === "multi-1")?.categories
    ).toEqual(["Deep Study", "Favorites"]);

    await manager.deleteCategory(DEFAULT_SAVE_CATEGORY);
    expect(
      manager.categories.value.some((c) => c.name === DEFAULT_SAVE_CATEGORY)
    ).toBe(true);

    await manager.deleteCategory("Deep Study");
    expect(manager.categories.value).toEqual([
      { name: DEFAULT_SAVE_CATEGORY },
      { name: "Favorites" },
      { name: "Later" },
    ]);
    // Sole-membership saves are removed; multi-folder keeps what remains.
    expect(manager.saves.value).toEqual([
      createSave({
        id: "multi-1",
        bookId: "LEV",
        categories: ["Favorites"],
      }),
    ]);
  });

  it("sets save categories, creating missing folders as needed", async () => {
    setRecords({
      saves: {
        saves: [
          createSave({ id: "move-1", categories: [DEFAULT_SAVE_CATEGORY] }),
        ],
        categories: [{ name: DEFAULT_SAVE_CATEGORY }, { name: "Favorites" }],
      },
    });

    const manager = createManager();
    await flushPromises();

    await manager.setSaveCategories("move-1", ["Favorites"]);
    expect(manager.saves.value[0]?.categories).toEqual(["Favorites"]);
    expect(manager.expandedCategories.value.has("Favorites")).toBe(true);

    await manager.setSaveCategories("move-1", ["Favorites"]);
    await settle(manager);
    expect(recordDataMock).toHaveBeenCalledTimes(1);

    await manager.setSaveCategories("missing", ["Favorites"]);
    await settle(manager);
    expect(recordDataMock).toHaveBeenCalledTimes(1);

    await manager.setSaveCategories("move-1", ["Favorites", "  Later  "]);
    expect(manager.saves.value[0]?.categories).toEqual(["Favorites", "Later"]);
    expect(manager.categories.value.some((c) => c.name === "Later")).toBe(true);
    expect(manager.expandedCategories.value.has("Later")).toBe(true);
  });

  it("toggles filter and category expansion", () => {
    const manager = createManager();

    expect(manager.isFilterActive.value).toBe(false);
    manager.toggleFilter();
    expect(manager.isFilterActive.value).toBe(true);

    expect(manager.expandedCategories.value.has(DEFAULT_SAVE_CATEGORY)).toBe(
      true
    );
    manager.toggleCategoryExpanded(DEFAULT_SAVE_CATEGORY);
    expect(manager.expandedCategories.value.has(DEFAULT_SAVE_CATEGORY)).toBe(
      false
    );
    manager.toggleCategoryExpanded(DEFAULT_SAVE_CATEGORY);
    expect(manager.expandedCategories.value.has(DEFAULT_SAVE_CATEGORY)).toBe(
      true
    );
  });

  it("creates an empty category without assigning any saves", async () => {
    setRecords({
      saves: {
        saves: [createSave({ id: "existing" })],
        categories: [{ name: DEFAULT_SAVE_CATEGORY }],
      },
    });

    const manager = createManager();
    await flushPromises();

    const beforeSaves = manager.saves.value;
    await manager.createCategory("Empty Folder");

    expect(manager.categories.value).toEqual([
      { name: DEFAULT_SAVE_CATEGORY },
      { name: "Empty Folder" },
    ]);
    // Folder is empty — existing saves are untouched.
    expect(manager.saves.value).toEqual(beforeSaves);
    expect(
      manager.saves.value.every((s) => !s.categories.includes("Empty Folder"))
    ).toBe(true);
    expect(manager.expandedCategories.value.has("Empty Folder")).toBe(true);
  });

  it("persists new categories only when the save is written", async () => {
    const manager = createManager();
    await flushPromises();

    // The modal stages new folder names in local state; nothing is written
    // until Save. On Save, addSave creates missing folders in the same persist
    // as the save itself.
    await manager.addSave("BSB", "GEN", 1, {
      categories: [DEFAULT_SAVE_CATEGORY, "Study Later"],
    });

    expect(manager.saves.value).toHaveLength(1);
    expect(manager.saves.value[0]?.categories).toEqual([
      DEFAULT_SAVE_CATEGORY,
      "Study Later",
    ]);
    expect(manager.categories.value).toEqual([
      { name: DEFAULT_SAVE_CATEGORY },
      { name: "Study Later" },
    ]);
    // Single persist — no orphan empty folder written first.
    await settle(manager);
    expect(recordDataMock).toHaveBeenCalledTimes(1);
  });

  it("setSaveCategories creates missing folders in the same write", async () => {
    setRecords({
      saves: {
        saves: [
          createSave({ id: "edit-1", categories: [DEFAULT_SAVE_CATEGORY] }),
        ],
        categories: [{ name: DEFAULT_SAVE_CATEGORY }],
      },
    });

    const manager = createManager();
    await flushPromises();

    await manager.setSaveCategories("edit-1", [
      DEFAULT_SAVE_CATEGORY,
      "Favorites",
    ]);
    expect(manager.saves.value[0]?.categories).toEqual([
      DEFAULT_SAVE_CATEGORY,
      "Favorites",
    ]);
    expect(manager.categories.value.some((c) => c.name === "Favorites")).toBe(
      true
    );
    await settle(manager);
    expect(recordDataMock).toHaveBeenCalledTimes(1);

    // No-op when the same set is reapplied (order-insensitive).
    await manager.setSaveCategories("edit-1", [
      "Favorites",
      DEFAULT_SAVE_CATEGORY,
    ]);
    await settle(manager);
    expect(recordDataMock).toHaveBeenCalledTimes(1);
  });

  it("normalizes category lists and reports membership", () => {
    expect(normalizeSaveCategories(["Favorites"])).toEqual(["Favorites"]);
    expect(normalizeSaveCategories(["A", "B"])).toEqual(["A", "B"]);
    expect(normalizeSaveCategories(["A", " A ", "B", ""])).toEqual(["A", "B"]);
    expect(normalizeSaveCategories([])).toEqual([DEFAULT_SAVE_CATEGORY]);

    const multi = createSave({ categories: ["A", "B"] });
    const single = createSave({ categories: ["A"] });
    expect(saveBelongsToCategory(multi, "A")).toBe(true);
    expect(saveBelongsToCategory(multi, "C")).toBe(false);
    expect(saveBelongsToCategory(single, "A")).toBe(true);
    expect(saveBelongsToCategory(single, "B")).toBe(false);
  });

  it("drops a save whose last remaining folder is deleted", async () => {
    setRecords({
      saves: {
        saves: [
          createSave({
            id: "collapse-1",
            categories: [DEFAULT_SAVE_CATEGORY, "Favorites"],
          }),
        ],
        categories: [{ name: DEFAULT_SAVE_CATEGORY }, { name: "Favorites" }],
      },
    });

    const manager = createManager();
    await flushPromises();

    await manager.setSaveCategories("collapse-1", ["Favorites"]);
    expect(manager.saves.value[0]?.categories).toEqual(["Favorites"]);

    await manager.deleteCategory("Favorites");
    expect(manager.saves.value).toEqual([]);
  });

  describe("saved playlists", () => {
    const advent = {
      recordName: "someone-else",
      id: "pl-1",
      title: "Advent week 1",
      heroImageUrl: "https://example.com/advent.jpg",
    };

    const storedAdvent = {
      id: "playlist-save-1",
      type: "playlist",
      playlistRecordName: "someone-else",
      playlistId: "pl-1",
      title: "Advent week 1",
      heroImageUrl: null,
      createdAt: 2000,
      categories: ["Sermon prep"],
    };

    /** What reached the server, once the change has synced. */
    const lastWrite = () => records.saves as { saves: unknown[] };

    it("saves a link to a playlist with its title and cover", async () => {
      const manager = createManager();
      await flushPromises();

      const saved = await manager.addPlaylistSave(advent, {
        categories: ["Sermon prep", "Favorites"],
      });

      expect(saved).toBe(true);
      expect(manager.isPlaylistSaved("someone-else", "pl-1")).toBe(true);
      expect(manager.saves.value).toEqual([]);
      expect(manager.categories.value.map((c) => c.name)).toEqual([
        DEFAULT_SAVE_CATEGORY,
        "Sermon prep",
        "Favorites",
      ]);
      await settle(manager);
      expect(lastWrite().saves).toEqual([
        {
          id: expect.any(String),
          type: "playlist",
          playlistRecordName: "someone-else",
          playlistId: "pl-1",
          title: "Advent week 1",
          heroImageUrl: "https://example.com/advent.jpg",
          createdAt: expect.any(Number),
          categories: ["Sermon prep", "Favorites"],
        },
      ]);
    });

    it("files a playlist in the default folder when none is picked", async () => {
      const manager = createManager();
      await flushPromises();

      await manager.addPlaylistSave({ ...advent, heroImageUrl: undefined });

      expect(manager.playlistSaves.value).toEqual([
        expect.objectContaining({
          heroImageUrl: null,
          categories: [DEFAULT_SAVE_CATEGORY],
        }),
      ]);
    });

    it("doesn't save the same playlist twice", async () => {
      const manager = createManager();
      await flushPromises();

      await manager.addPlaylistSave(advent);
      const again = await manager.addPlaylistSave(advent);
      // Same id in someone else's record is a different playlist.
      await manager.addPlaylistSave({ ...advent, recordName: "another-user" });

      expect(again).toBe(true);
      await settle(manager);
      expect(lastWrite().saves).toHaveLength(2);
      expect(
        manager.playlistSaves.value.map((save) => save.playlistRecordName)
      ).toEqual(["someone-else", "another-user"]);
    });

    it("loads saved playlists beside passages, keeping the passage list to passages", async () => {
      setRecords({
        saves: {
          saves: [createSave({ id: "gen-1" }), storedAdvent],
          categories: [{ name: DEFAULT_SAVE_CATEGORY }],
        },
      });

      const manager = createManager();
      await flushPromises();

      expect(manager.saves.value.map((s) => s.id)).toEqual(["gen-1"]);
      expect(manager.playlistSaves.value).toEqual([storedAdvent]);
      expect(manager.getPlaylistSave("someone-else", "pl-1")?.id).toBe(
        "playlist-save-1"
      );
      expect(manager.categories.value.map((c) => c.name)).toEqual([
        DEFAULT_SAVE_CATEGORY,
        "Sermon prep",
      ]);
    });

    it("refiles, renames folders on, and removes a saved playlist", async () => {
      setRecords({
        saves: {
          saves: [storedAdvent],
          categories: [
            { name: DEFAULT_SAVE_CATEGORY },
            { name: "Sermon prep" },
          ],
        },
      });
      const manager = createManager();
      await flushPromises();

      await manager.setSaveCategories("playlist-save-1", [
        "Sermon prep",
        "Favorites",
      ]);
      await manager.renameCategory("Sermon prep", "Advent");
      expect(manager.playlistSaves.value[0]?.categories).toEqual([
        "Advent",
        "Favorites",
      ]);

      await manager.removeSaveFromCategory("playlist-save-1", "Advent");
      expect(manager.playlistSaves.value[0]?.categories).toEqual(["Favorites"]);

      await manager.deleteCategory("Favorites");
      expect(manager.isPlaylistSaved("someone-else", "pl-1")).toBe(false);
      await settle(manager);
      expect(lastWrite().saves).toEqual([]);
    });

    it("removes a saved playlist by id", async () => {
      setRecords({
        saves: {
          saves: [createSave({ id: "gen-1" }), storedAdvent],
          categories: [{ name: DEFAULT_SAVE_CATEGORY }],
        },
      });
      const manager = createManager();
      await flushPromises();

      await manager.removeSave("playlist-save-1");

      expect(manager.playlistSaves.value).toEqual([]);
      expect(manager.saves.value.map((s) => s.id)).toEqual(["gen-1"]);
    });

    it("saves nothing when the user doesn't sign in", async () => {
      login.userId.value = null;
      const manager = createManager();

      const saved = await manager.addPlaylistSave(advent);

      expect(login.login).toHaveBeenCalled();
      expect(saved).toBe(false);
      expect(recordDataMock).not.toHaveBeenCalled();
    });

    it("drops a saved playlist that couldn't be kept", async () => {
      // jsdom has no IndexedDB, so with no store passed in, saves live in
      // memory, which can't hold a change made offline.
      const manager = createSavesManager(os, login);
      managers.push(manager);
      await flushPromises();

      window.dispatchEvent(new Event("offline"));
      try {
        await expect(manager.addPlaylistSave(advent)).rejects.toThrow();
        expect(manager.isPlaylistSaved("someone-else", "pl-1")).toBe(false);
      } finally {
        window.dispatchEvent(new Event("online"));
      }
    });
  });

  describe("checking saved playlists", () => {
    const storedPlaylist = (id: string, title: string | null) => ({
      id: `save-${id}`,
      type: "playlist",
      playlistRecordName: "someone-else",
      playlistId: id,
      title,
      heroImageUrl: null,
      createdAt: 2000,
      categories: [DEFAULT_SAVE_CATEGORY],
    });

    /**
     * The saves record, plus the playlists in "someone-else"'s record. A
     * playlist set to an Error fails to load; one left out isn't there.
     */
    const setPlaylists = (
      saves: unknown[],
      playlists: Record<string, object | Error>
    ) => {
      setRecords({
        saves: { saves, categories: [{ name: DEFAULT_SAVE_CATEGORY }] },
      });
      getDataMock.mockImplementation(
        async (recordName: string, address: string) => {
          if (recordName === "user-1" && address === "saves") {
            return { success: true, data: records.saves };
          }
          const playlist =
            recordName === "someone-else" ? playlists[address] : undefined;
          if (playlist instanceof Error) throw playlist;
          if (!playlist) {
            return {
              success: false,
              errorCode: "data_not_found",
              errorMessage: "Data not found",
            };
          }
          return { success: true, data: playlist };
        }
      );
    };

    const livePlaylist = (title: string | null, heroImageUrl?: string) => ({
      id: "ignored",
      recordName: "someone-else",
      authorUserId: "someone-else",
      title,
      description: null,
      heroImageUrl,
      items: [],
      createdAtMs: 1,
      updatedAtMs: 2,
    });

    const playlistReads = () =>
      getDataMock.mock.calls.filter(([recordName]) => recordName !== "user-1");

    const loadManager = async () => {
      const manager = createManager();
      await flushPromises();
      return manager;
    };

    /** Same, with saves kept in memory only (jsdom has no IndexedDB). */
    const loadMemoryOnlyManager = async () => {
      const manager = createSavesManager(os, login);
      managers.push(manager);
      await flushPromises();
      return manager;
    };

    const checkAll = async (manager: ReturnType<typeof createSavesManager>) => {
      for (const save of manager.playlistSaves.value) {
        manager.checkPlaylistSave(save);
      }
      await flushPromises();
    };

    it("stores a playlist's new title and cover, in one write for the whole folder", async () => {
      setPlaylists(
        [storedPlaylist("a", "Advent"), storedPlaylist("b", "Psalms")],
        {
          a: livePlaylist("Advent week 1", "https://example.com/advent.jpg"),
          b: livePlaylist("Psalms for hard days"),
        }
      );
      const manager = await loadManager();

      await checkAll(manager);

      expect(
        manager.playlistSaves.value.map(({ title, heroImageUrl }) => ({
          title,
          heroImageUrl,
        }))
      ).toEqual([
        {
          title: "Advent week 1",
          heroImageUrl: "https://example.com/advent.jpg",
        },
        { title: "Psalms for hard days", heroImageUrl: null },
      ]);
      await settle(manager);
      expect(recordDataMock).toHaveBeenCalledTimes(1);
      const written = recordDataMock.mock.calls[0]![2] as {
        saves: { title: string }[];
      };
      expect(written.saves.map((save) => save.title)).toEqual([
        "Advent week 1",
        "Psalms for hard days",
      ]);
    });

    it("writes nothing when no playlist changed", async () => {
      setPlaylists([storedPlaylist("a", "Advent")], {
        a: livePlaylist("Advent"),
      });
      const manager = await loadManager();

      await checkAll(manager);

      expect(playlistReads()).toHaveLength(1);
      await settle(manager);
      expect(recordDataMock).not.toHaveBeenCalled();
    });

    it("checks each saved playlist once a session", async () => {
      setPlaylists([storedPlaylist("a", "Advent")], {
        a: livePlaylist("Advent"),
      });
      const manager = await loadManager();

      await checkAll(manager);
      await checkAll(manager);

      expect(playlistReads()).toHaveLength(1);
    });

    it("marks a deleted playlist unavailable and keeps its save", async () => {
      setPlaylists(
        [storedPlaylist("a", "Advent"), storedPlaylist("gone", "Lent")],
        { a: livePlaylist("Advent") }
      );
      const manager = await loadManager();

      await checkAll(manager);

      expect(manager.isPlaylistSaveUnavailable("save-gone")).toBe(true);
      expect(manager.isPlaylistSaveUnavailable("save-a")).toBe(false);
      expect(manager.playlistSaves.value.map((save) => save.title)).toEqual([
        "Advent",
        "Lent",
      ]);
      await settle(manager);
      expect(recordDataMock).not.toHaveBeenCalled();
    });

    it("keeps the stored title when a playlist can't be loaded, and tries again next time", async () => {
      setPlaylists([storedPlaylist("a", "Advent")], {
        a: new Error("offline"),
      });
      const manager = await loadManager();

      await checkAll(manager);

      expect(manager.playlistSaves.value[0]?.title).toBe("Advent");
      expect(manager.isPlaylistSaveUnavailable("save-a")).toBe(false);

      setPlaylists([storedPlaylist("a", "Advent")], {
        a: livePlaylist("Advent week 1"),
      });
      await checkAll(manager);

      expect(manager.playlistSaves.value[0]?.title).toBe("Advent week 1");
    });

    it("keeps a change the user made while the playlists were loading", async () => {
      setPlaylists(
        [storedPlaylist("a", "Advent"), storedPlaylist("b", "Psalms")],
        { a: livePlaylist("Advent week 1"), b: livePlaylist("Psalms") }
      );
      const manager = await loadManager();
      for (const save of manager.playlistSaves.value) {
        manager.checkPlaylistSave(save);
      }

      await manager.removeSave("save-b");
      await flushPromises();

      expect(manager.playlistSaves.value.map((save) => save.title)).toEqual([
        "Advent week 1",
      ]);
      await settle(manager);
      const written = recordDataMock.mock.calls.at(-1)![2] as {
        saves: { id: string }[];
      };
      expect(written.saves.map((save) => save.id)).toEqual(["save-a"]);
    });

    it("keeps the old title when the new one can't be kept, and tries again next time", async () => {
      setPlaylists([storedPlaylist("a", "Advent")], {
        a: livePlaylist("Advent week 1"),
      });
      const manager = await loadMemoryOnlyManager();

      // Offline with no device storage, so the new title can't be kept.
      window.dispatchEvent(new Event("offline"));
      try {
        await checkAll(manager);
        expect(manager.playlistSaves.value[0]?.title).toBe("Advent");
      } finally {
        window.dispatchEvent(new Event("online"));
      }

      await checkAll(manager);

      expect(manager.playlistSaves.value[0]?.title).toBe("Advent week 1");
      await settle(manager);
      const written = recordDataMock.mock.calls.at(-1)![2] as {
        saves: { title: string }[];
      };
      expect(written.saves.map((save) => save.title)).toEqual([
        "Advent week 1",
      ]);
    });

    it("checks a deleted playlist again each time, and opens it once it's back", async () => {
      setPlaylists([storedPlaylist("a", "Advent")], {});
      const manager = await loadManager();
      await checkAll(manager);
      expect(manager.isPlaylistSaveUnavailable("save-a")).toBe(true);

      setPlaylists([storedPlaylist("a", "Advent")], {
        a: livePlaylist("Advent"),
      });
      await checkAll(manager);

      expect(playlistReads()).toHaveLength(2);
      expect(manager.isPlaylistSaveUnavailable("save-a")).toBe(false);
    });

    it("forgets what it found when the user signs out", async () => {
      setPlaylists([storedPlaylist("gone", "Lent")], {});
      const manager = await loadManager();
      await checkAll(manager);
      expect(manager.isPlaylistSaveUnavailable("save-gone")).toBe(true);

      login.userId.value = null;
      login.userId.value = "user-1";
      await flushPromises();

      expect(manager.isPlaylistSaveUnavailable("save-gone")).toBe(false);
      await checkAll(manager);
      expect(playlistReads()).toHaveLength(2);
    });
  });

  describe("a record written by a newer version", () => {
    /** A kind of save this version doesn't know how to show. */
    const futureSave = {
      id: "future-1",
      type: "not-yet-invented",
      target: "somewhere-new",
      createdAt: 2000,
      categories: ["Sermon prep"],
    };

    /** What reached the server, once the change has synced. */
    const lastWrite = () =>
      records.saves as {
        saves: unknown[];
        categories: unknown[];
        [field: string]: unknown;
      };

    it("still shows the saves it recognizes", async () => {
      setRecords({
        saves: {
          saves: [createSave({ id: "gen-1" }), futureSave],
          categories: [{ name: DEFAULT_SAVE_CATEGORY }],
        },
      });

      const manager = createManager();
      await flushPromises();

      expect(manager.saves.value.map((s) => s.id)).toEqual(["gen-1"]);
      // A folder only that save is in still shows, so it can be managed.
      expect(manager.categories.value.map((c) => c.name)).toEqual([
        DEFAULT_SAVE_CATEGORY,
        "Sermon prep",
      ]);
    });

    it("writes back a save it doesn't recognize with every change", async () => {
      setRecords({
        saves: {
          saves: [createSave({ id: "gen-1" }), futureSave],
          categories: [{ name: DEFAULT_SAVE_CATEGORY }],
        },
      });
      const manager = createManager();
      await flushPromises();

      await manager.addSave("BSB", "JHN", 3);
      await manager.removeSave("gen-1");

      await settle(manager);

      expect(lastWrite().saves).toEqual([
        expect.objectContaining({ bookId: "JHN", chapterNumber: 3 }),
        futureSave,
      ]);
    });

    it("leaves a save with a newer type alone even when it names a passage", async () => {
      const passageNote = {
        ...createSave({ id: "note-1" }),
        type: "passage-note",
        note: "Read this one aloud",
      };
      setRecords({
        saves: {
          saves: [passageNote],
          categories: [{ name: DEFAULT_SAVE_CATEGORY }],
        },
      });
      const manager = createManager();
      await flushPromises();

      expect(manager.saves.value).toEqual([]);
      expect(manager.isLocationSaved("BSB", "GEN", 1)).toBe(false);

      await manager.addSave("BSB", "EXO", 1);

      await settle(manager);

      expect(lastWrite().saves).toContainEqual(passageNote);
    });

    it("keeps fields it doesn't recognize on saves, folders and the record", async () => {
      setRecords({
        saves: {
          saves: [
            { ...createSave({ id: "gen-1" }), type: "passage", note: "Hi" },
          ],
          categories: [
            { name: DEFAULT_SAVE_CATEGORY },
            { name: "Favorites", color: "blue" },
          ],
          version: 2,
        },
      });
      const manager = createManager();
      await flushPromises();

      await manager.renameCategory("Favorites", "Loved");

      await settle(manager);

      expect(lastWrite()).toEqual({
        saves: [
          { ...createSave({ id: "gen-1" }), type: "passage", note: "Hi" },
        ],
        categories: [
          { name: DEFAULT_SAVE_CATEGORY },
          { name: "Loved", color: "blue" },
        ],
        version: 2,
      });
    });

    it("renames a folder on the saves it doesn't recognize too", async () => {
      setRecords({
        saves: {
          saves: [futureSave],
          categories: [
            { name: DEFAULT_SAVE_CATEGORY },
            { name: "Sermon prep" },
          ],
        },
      });
      const manager = createManager();
      await flushPromises();

      await manager.renameCategory("Sermon prep", "Advent");

      await settle(manager);

      expect(lastWrite().saves).toEqual([
        { ...futureSave, categories: ["Advent"] },
      ]);
    });

    it("moves a save it can't show to the default folder when its folder is deleted", async () => {
      const alsoElsewhere = {
        ...futureSave,
        id: "future-2",
        categories: ["Sermon prep", "Favorites"],
      };
      setRecords({
        saves: {
          saves: [futureSave, alsoElsewhere],
          categories: [
            { name: DEFAULT_SAVE_CATEGORY },
            { name: "Sermon prep" },
            { name: "Favorites" },
          ],
        },
      });
      const manager = createManager();
      await flushPromises();

      await manager.deleteCategory("Sermon prep");

      // The delete confirmation never counted it, so it isn't deleted unseen.
      await settle(manager);
      expect(lastWrite().saves).toEqual([
        { ...futureSave, categories: [DEFAULT_SAVE_CATEGORY] },
        { ...alsoElsewhere, categories: ["Favorites"] },
      ]);
    });

    it("writes back an entry with no folder list exactly as stored", async () => {
      const malformed = [{ id: "odd-1", categories: "Sermon prep" }, "odd-2"];
      setRecords({
        saves: {
          saves: [...malformed, futureSave],
          categories: [
            { name: DEFAULT_SAVE_CATEGORY },
            { name: "Sermon prep" },
          ],
        },
      });
      const manager = createManager();
      await flushPromises();

      await manager.renameCategory("Sermon prep", "Advent");

      await settle(manager);

      expect(lastWrite().saves).toEqual([
        ...malformed,
        { ...futureSave, categories: ["Advent"] },
      ]);
    });

    it("keeps an unrecognized save in its folder when the delete can't be kept", async () => {
      setRecords({
        saves: {
          saves: [futureSave],
          categories: [
            { name: DEFAULT_SAVE_CATEGORY },
            { name: "Sermon prep" },
          ],
        },
      });
      const manager = createSavesManager(os, login);
      managers.push(manager);
      await flushPromises();

      // Offline with no device storage, so the delete can't be kept.
      window.dispatchEvent(new Event("offline"));
      try {
        await expect(manager.deleteCategory("Sermon prep")).rejects.toThrow();
      } finally {
        window.dispatchEvent(new Event("online"));
      }
      await manager.addSave("BSB", "GEN", 1);

      await settle(manager);

      expect(lastWrite().saves).toContainEqual(futureSave);
    });
  });

  describe("filing chapters in a folder", () => {
    it("files every chapter in one write and creates the folder", async () => {
      const manager = createManager();
      await flushPromises();

      const filed = await manager.fileChaptersInCategory(
        [
          { translationId: "BSB", bookId: "GEN", chapterNumber: 1 },
          { translationId: "BSB", bookId: "JHN", chapterNumber: 3 },
        ],
        "Inactive tabs"
      );

      await settle(manager);

      expect(filed).toBe(true);
      expect(recordDataMock).toHaveBeenCalledTimes(1);
      const payload = savesOnServer()!;
      expect(payload.categories.map((c) => c.name)).toContain("Inactive tabs");
      expect(
        (payload.saves as Save[]).map((s) => [
          s.bookId,
          s.chapterNumber,
          s.categories,
        ])
      ).toEqual([
        ["GEN", 1, ["Inactive tabs"]],
        ["JHN", 3, ["Inactive tabs"]],
      ]);
    });

    it("adds the folder to a chapter that's already saved instead of duplicating it", async () => {
      setRecords({
        saves: {
          saves: [createSave({ id: "existing", categories: ["Favorites"] })],
          categories: [{ name: DEFAULT_SAVE_CATEGORY }, { name: "Favorites" }],
        },
      });
      const manager = createManager();
      await flushPromises();

      await manager.fileChaptersInCategory(
        [{ translationId: "BSB", bookId: "GEN", chapterNumber: 1 }],
        "Inactive tabs"
      );

      expect(manager.saves.value).toEqual([
        createSave({
          id: "existing",
          categories: ["Favorites", "Inactive tabs"],
        }),
      ]);
    });

    it("doesn't ask a signed-out user to sign in, and stores nothing", async () => {
      login.userId.value = null;
      const manager = createManager();

      const filed = await manager.fileChaptersInCategory(
        [{ translationId: "BSB", bookId: "GEN", chapterNumber: 1 }],
        "Inactive tabs"
      );

      expect(filed).toBe(false);
      expect(login.login).not.toHaveBeenCalled();
      expect(recordDataMock).not.toHaveBeenCalled();
    });

    it("keeps the filed chapters on the device when the server refuses them", async () => {
      const manager = createManager();
      await flushPromises();
      recordDataMock.mockResolvedValue({
        success: false,
        errorCode: "server_error",
        errorMessage: "Server error.",
      } as never);

      const filed = await manager.fileChaptersInCategory(
        [{ translationId: "BSB", bookId: "GEN", chapterNumber: 1 }],
        "Inactive tabs"
      );
      await settle(manager);
      expect(filed).toBe(true);
      manager.sync.dispose();

      const reopened = createManager();
      await flushPromises();
      expect(reopened.isLocationSaved("BSB", "GEN", 1)).toBe(true);
      expect(reopened.categories.value.map((c) => c.name)).toContain(
        "Inactive tabs"
      );
    });
  });

  describe("when the records server refuses a change", () => {
    const twoSaves = {
      saves: [createSave({ id: "a" }), createSave({ id: "b", bookId: "EXO" })],
      categories: [{ name: DEFAULT_SAVE_CATEGORY }],
    };
    const refuse = () =>
      recordDataMock.mockResolvedValue({
        success: false,
        errorCode: "not_authorized",
        errorMessage: "Not authorized.",
      });

    it("keeps the change on the device and reports it", async () => {
      setRecords({ saves: twoSaves });
      const manager = createManager();
      await flushPromises();
      refuse();

      await manager.removeSave("a");
      await settle(manager);

      expect(manager.saves.value.map((s) => s.id)).toEqual(["b"]);
      expect(manager.sync.syncErrors.value.size).toBe(1);
      expect(savesOnServer()?.saves.map((s) => s.id)).toEqual(["a", "b"]);
    });

    it("keeps a refused change after reopening, and sends it with the next change", async () => {
      setRecords({ saves: twoSaves });
      const manager = createManager();
      await flushPromises();
      refuse();
      await manager.removeSave("a");
      await settle(manager);
      manager.sync.dispose();

      serveRecords();
      const reopened = createManager();
      await flushPromises();
      expect(reopened.saves.value.map((s) => s.id)).toEqual(["b"]);

      await reopened.addSave("BSB", "PSA", 23);
      await settle(reopened);

      const stored = savesOnServer()!.saves;
      expect(stored.map((s) => s.id)).not.toContain("a");
      expect(stored.map((s) => [s.bookId, s.chapterNumber])).toEqual([
        ["EXO", 1],
        ["PSA", 23],
      ]);
    });
  });

  it("keeps every change made in quick succession", async () => {
    setRecords({
      saves: {
        saves: [
          createSave({ id: "a" }),
          createSave({ id: "b", bookId: "EXO" }),
        ],
        categories: [{ name: DEFAULT_SAVE_CATEGORY }],
      },
    });
    const manager = createManager();
    await flushPromises();

    await Promise.all([manager.removeSave("a"), manager.removeSave("b")]);
    await settle(manager);

    expect(manager.saves.value).toEqual([]);
    expect(savesOnServer()?.saves).toEqual([]);
  });

  it("never writes over a saves record holding a save it can't read", async () => {
    setRecords({
      saves: {
        saves: [createSave()],
        categories: [{ name: DEFAULT_SAVE_CATEGORY }],
      },
    });
    const manager = createManager();
    await flushPromises();
    // Another client wrote a record in a form this one doesn't accept. (A
    // single save it doesn't recognize is kept and written back, so it's
    // the record itself that has to be unreadable.)
    const unreadable = {
      saves: "not a list",
      categories: [{ name: DEFAULT_SAVE_CATEGORY }],
    };
    records.saves = unreadable;

    await manager.addSave("BSB", "PSA", 23);
    await settle(manager);

    expect(recordDataMock).not.toHaveBeenCalled();
    expect(records.saves).toEqual(unreadable);
    // The new save is kept on the device.
    expect(manager.isLocationSaved("BSB", "PSA", 23)).toBe(true);
  });

  const goOffline = () => {
    getDataMock.mockRejectedValue(new TypeError("Failed to fetch"));
    recordDataMock.mockRejectedValue(new TypeError("Failed to fetch"));
    window.dispatchEvent(new Event("offline"));
  };

  const goOnline = () => {
    serveRecords();
    window.dispatchEvent(new Event("online"));
  };

  describe("offline", () => {
    let manager: SavesManager;
    const a = createSave({ id: "a", categories: ["Favorites"] });
    const b = createSave({ id: "b", bookId: "EXO" });
    const folders = [{ name: DEFAULT_SAVE_CATEGORY }, { name: "Favorites" }];
    const ids = (saves: readonly Save[] | undefined) =>
      (saves ?? []).map((save) => save.id).sort();

    /** Writes to the server as another device would. */
    const otherDeviceWrites = (payload: SavesPayload) => {
      records.saves = payload;
    };

    beforeEach(async () => {
      setRecords({ saves: { saves: [a, b], categories: folders } });
      manager = createManager();
      await flushPromises();
      goOffline();
    });

    afterEach(() => {
      // Each manager reads `navigator.onLine` at creation, which jsdom never
      // changes, but the event resets any still listening.
      window.dispatchEvent(new Event("online"));
    });

    it("adds, refiles and removes saves, and manages folders, keeping each on screen", async () => {
      expect(await manager.addSave("BSB", "PSA", 23)).toBe(true);
      await manager.setSaveCategories("b", [
        DEFAULT_SAVE_CATEGORY,
        "Favorites",
      ]);
      await manager.removeSaveFromCategory("b", DEFAULT_SAVE_CATEGORY);
      await manager.removeSave("a");
      await manager.createCategory("Later");
      await manager.renameCategory("Favorites", "Loved");
      await manager.deleteCategory("Later");
      await settle(manager);

      expect(manager.isLocationSaved("BSB", "PSA", 23)).toBe(true);
      expect(manager.saves.value.find((s) => s.id === "b")?.categories).toEqual(
        ["Loved"]
      );
      expect(manager.saves.value.some((s) => s.id === "a")).toBe(false);
      expect(manager.categories.value.map((c) => c.name)).toEqual([
        DEFAULT_SAVE_CATEGORY,
        "Loved",
      ]);
      expect(recordDataMock).not.toHaveBeenCalled();
      expect(manager.sync.pendingCount.value).toBe(1);
    });

    it("shows the device's copy, with unsent changes, when reopened offline", async () => {
      await manager.addSave("BSB", "PSA", 23);
      manager.sync.dispose();
      getDataMock.mockClear();

      const reopened = createManager();
      await flushPromises();

      expect(reopened.isLocationSaved("BSB", "PSA", 23)).toBe(true);
      expect(reopened.saves.value).toHaveLength(3);
      expect(reopened.categories.value).toEqual(folders);

      await reopened.removeSave("b");
      expect(ids(reopened.saves.value)).not.toContain("b");
      expect(recordDataMock).not.toHaveBeenCalled();
    });

    it("sends the queued changes on reconnect when nothing changed elsewhere", async () => {
      await manager.addSave("BSB", "PSA", 23);
      await manager.removeSave("a");

      goOnline();
      await settle(manager);

      expect(savesOnServer()?.saves).toEqual(manager.saves.value);
      expect(ids(savesOnServer()?.saves)).toHaveLength(2);
      expect(ids(savesOnServer()?.saves)).toContain("b");
      expect(manager.sync.pendingCount.value).toBe(0);
    });

    it("combines changes made here with ones made on another device", async () => {
      await manager.addSave("BSB", "PSA", 23);
      await manager.removeSave("a");
      await manager.setSaveCategories("b", [
        DEFAULT_SAVE_CATEGORY,
        "Favorites",
      ]);
      const added = manager.getSaveForLocation("BSB", "PSA", 23)!;
      const elsewhere = createSave({
        id: "c",
        bookId: "LEV",
        categories: ["Elsewhere"],
      });
      otherDeviceWrites({
        saves: [a, b, elsewhere],
        categories: [...folders, { name: "Elsewhere" }],
      });

      goOnline();
      await settle(manager);

      const stored = savesOnServer()!;
      expect(ids(stored.saves)).toEqual(["b", "c", added.id].sort());
      expect(stored.saves.find((s) => s.id === "b")?.categories).toEqual([
        DEFAULT_SAVE_CATEGORY,
        "Favorites",
      ]);
      expect(stored.categories.map((c) => c.name)).toEqual([
        DEFAULT_SAVE_CATEGORY,
        "Favorites",
        "Elsewhere",
      ]);
      expect(manager.saves.value).toEqual(stored.saves);
      expect(manager.categories.value).toEqual(stored.categories);
    });

    it("takes another device's refile of a save this one didn't touch", async () => {
      await manager.addSave("BSB", "PSA", 23);
      otherDeviceWrites({
        saves: [a, { ...b, categories: ["Favorites"] }],
        categories: folders,
      });

      goOnline();
      await settle(manager);

      expect(
        savesOnServer()!.saves.find((s) => s.id === "b")?.categories
      ).toEqual(["Favorites"]);
    });

    it("keeps one save for a passage saved on both devices, in both sets of folders", async () => {
      await manager.addSave("BSB", "PSA", 23, { categories: ["Favorites"] });
      otherDeviceWrites({
        saves: [
          a,
          b,
          createSave({ id: "there", bookId: "PSA", chapterNumber: 23 }),
        ],
        categories: folders,
      });

      goOnline();
      await settle(manager);

      const atPsalm = savesOnServer()!.saves.filter((s) => s.bookId === "PSA");
      expect(atPsalm).toHaveLength(1);
      expect([...atPsalm[0]!.categories].sort()).toEqual(
        [DEFAULT_SAVE_CATEGORY, "Favorites"].sort()
      );

      // So removing it really unsaves the passage.
      await manager.removeSave(
        manager.getSaveForLocation("BSB", "PSA", 23)!.id
      );
      expect(manager.isLocationSaved("BSB", "PSA", 23)).toBe(false);
    });

    it("keeps a save another device filed into a folder deleted here", async () => {
      await manager.deleteCategory("Favorites");
      const filedElsewhere = createSave({
        id: "c",
        bookId: "LEV",
        categories: ["Favorites"],
      });
      otherDeviceWrites({ saves: [a, b, filedElsewhere], categories: folders });

      goOnline();
      await settle(manager);

      const stored = savesOnServer()!;
      // `a` was only in the deleted folder, so it went with it.
      expect(ids(stored.saves)).toEqual(["b", "c"]);
      expect(stored.categories.map((c) => c.name)).toContain("Favorites");
    });

    it("shows changes from another device on reconnect with nothing queued", async () => {
      otherDeviceWrites({
        saves: [a, b, createSave({ id: "c", bookId: "LEV" })],
        categories: folders,
      });

      goOnline();
      await settle(manager);

      expect(ids(manager.saves.value)).toEqual(["a", "b", "c"]);
      expect(recordDataMock).not.toHaveBeenCalled();
    });

    it("never writes over the record while the server can't be read", async () => {
      await manager.removeSave("a");
      await manager.removeSave("b");

      // Back online, but every read of the record fails.
      getDataMock.mockResolvedValue({
        success: false,
        errorCode: "server_error",
        errorMessage: "A server error occurred.",
      });
      recordDataMock.mockResolvedValue({ success: true });
      window.dispatchEvent(new Event("online"));
      await settle(manager);

      expect(recordDataMock).not.toHaveBeenCalled();
      expect(ids(savesOnServer()?.saves)).toEqual(["a", "b"]);
      expect(manager.saves.value).toEqual([]);
      expect(manager.sync.pendingCount.value).toBe(1);
    });

    it("never writes over a server record that isn't a saves list", async () => {
      await manager.removeSave("a");
      records.saves = { saves: "not a list" };

      goOnline();
      await settle(manager);

      expect(recordDataMock).not.toHaveBeenCalled();
      expect(records.saves).toEqual({ saves: "not a list" });
      expect(ids(manager.saves.value)).toEqual(["b"]);
    });
  });

  describe("syncing saved playlists and saves this version doesn't recognize", () => {
    const passage = createSave({ id: "gen-1" });
    const savedPlaylist = (
      id: string,
      categories: string[] = [DEFAULT_SAVE_CATEGORY]
    ) => ({
      id,
      type: "playlist",
      playlistRecordName: "someone-else",
      playlistId: "pl-1",
      title: "Advent",
      heroImageUrl: null,
      createdAt: 2000,
      categories,
    });
    /** A kind of save this version doesn't know how to show. */
    const futureSave = {
      id: "future-1",
      type: "not-yet-invented",
      target: "somewhere-new",
      createdAt: 2000,
      categories: [DEFAULT_SAVE_CATEGORY],
    };
    const folders = [{ name: DEFAULT_SAVE_CATEGORY }];
    const storedSaves = () => (records.saves as { saves: unknown[] }).saves;

    afterEach(() => {
      window.dispatchEvent(new Event("online"));
    });

    it("keeps a playlist's new title when another device changed the list meanwhile", async () => {
      setRecords({
        saves: { saves: [savedPlaylist("save-1")], categories: folders },
      });
      // The playlist itself, which the check reads for its current title.
      records["pl-1"] = { title: "Advent week 1", heroImageUrl: null };
      const manager = createManager();
      await flushPromises();
      // Another device adds a save after this one loaded the list.
      records.saves = {
        saves: [savedPlaylist("save-1"), passage],
        categories: folders,
      };

      manager.checkPlaylistSave(manager.playlistSaves.value[0]!);
      await settle(manager);

      expect(storedSaves()).toEqual([
        expect.objectContaining({ id: "save-1", title: "Advent week 1" }),
        passage,
      ]);
      expect(manager.playlistSaves.value[0]?.title).toBe("Advent week 1");
      expect(manager.saves.value.map((s) => s.id)).toEqual(["gen-1"]);
    });

    it("takes another device's newer title for a playlist this one only refiled", async () => {
      setRecords({
        saves: {
          saves: [savedPlaylist("save-1")],
          categories: [...folders, { name: "Favorites" }],
        },
      });
      const manager = createManager();
      await flushPromises();
      goOffline();
      await manager.setSaveCategories("save-1", ["Favorites"]);
      records.saves = {
        saves: [{ ...savedPlaylist("save-1"), title: "Advent week 1" }],
        categories: [...folders, { name: "Favorites" }],
      };

      goOnline();
      await settle(manager);

      expect(storedSaves()).toEqual([
        expect.objectContaining({
          title: "Advent week 1",
          categories: ["Favorites"],
        }),
      ]);
    });

    it("keeps a save it doesn't recognize that another device added while this one was offline", async () => {
      setRecords({ saves: { saves: [passage], categories: folders } });
      const manager = createManager();
      await flushPromises();
      goOffline();
      await manager.addPlaylistSave({
        recordName: "someone-else",
        id: "pl-1",
        title: "Advent",
      });
      records.saves = { saves: [passage, futureSave], categories: folders };

      goOnline();
      await settle(manager);

      expect(storedSaves()).toEqual([
        passage,
        expect.objectContaining({ type: "playlist", playlistId: "pl-1" }),
        futureSave,
      ]);
      expect(manager.playlistSaves.value).toHaveLength(1);
    });

    it("keeps one save for a playlist saved on both devices, in both sets of folders", async () => {
      setRecords({
        saves: {
          saves: [],
          categories: [...folders, { name: "Favorites" }],
        },
      });
      const manager = createManager();
      await flushPromises();
      goOffline();
      await manager.addPlaylistSave(
        { recordName: "someone-else", id: "pl-1", title: "Advent" },
        { categories: ["Favorites"] }
      );
      records.saves = {
        saves: [savedPlaylist("there")],
        categories: [...folders, { name: "Favorites" }],
      };

      goOnline();
      await settle(manager);

      expect(storedSaves()).toEqual([
        expect.objectContaining({
          id: "there",
          categories: [DEFAULT_SAVE_CATEGORY, "Favorites"],
        }),
      ]);
      expect(manager.playlistSaves.value).toHaveLength(1);
    });
  });

  describe("opening the app offline", () => {
    afterEach(() => {
      window.dispatchEvent(new Event("online"));
    });

    it("refuses changes on a device that has never loaded the saves", async () => {
      setRecords({
        saves: {
          saves: [createSave()],
          categories: [{ name: DEFAULT_SAVE_CATEGORY }],
        },
      });
      // Created first so it sees the connection drop, as an app opened
      // offline does (jsdom's `navigator.onLine` is always true).
      const manager = createManager();
      goOffline();
      await flushPromises();

      // With nothing on the device, an empty list would be a guess, and a
      // change built on it would replace the real record on reconnect.
      expect(await manager.addSave("BSB", "PSA", 23)).toBe(false);
      expect(manager.saves.value).toEqual([]);

      goOnline();
      await settle(manager);
      expect(recordDataMock).not.toHaveBeenCalled();
      expect(manager.saves.value.map((s) => s.id)).toEqual(["save-1"]);
    });

    it("doesn't copy the legacy record forward from what the device holds", async () => {
      setRecords({
        bookmarks: {
          bookmarks: [
            {
              id: "legacy-1",
              translationId: "BSB",
              bookId: "GEN",
              chapterNumber: 1,
              createdAt: 1,
            },
          ],
        },
      });
      const online = createManager();
      await settle(online);
      online.sync.dispose();
      recordDataMock.mockClear();
      captureMock.mockClear();
      goOffline();

      const reopened = createManager();
      await settle(reopened);

      expect(reopened.saves.value.map((s) => s.id)).toEqual(["legacy-1"]);
      expect(recordDataMock).not.toHaveBeenCalled();
      expect(captureMock).not.toHaveBeenCalledWith(
        "saves_migrated_from_legacy_bookmarks",
        expect.anything()
      );
    });

    it("doesn't pass an empty list off as theirs to someone signing back in offline", async () => {
      setRecords({
        saves: {
          saves: [createSave()],
          categories: [{ name: DEFAULT_SAVE_CATEGORY }],
        },
      });
      const manager = createManager();
      await flushPromises();

      // Signing out drops the synced copy from the device.
      login.userId.value = null;
      await flushPromises();
      goOffline();
      login.userId.value = "user-1";
      await flushPromises();

      expect(await manager.addSave("BSB", "PSA", 23)).toBe(false);
      expect(recordDataMock).not.toHaveBeenCalled();
    });
  });

  it("rejects an invalid save without giving up on the device's storage", async () => {
    const manager = createManager();
    await flushPromises();

    await expect(manager.addSave("BSB", "GEN", 0)).rejects.toThrow();

    // Device storage still works, so a change made offline is kept.
    window.dispatchEvent(new Event("offline"));
    try {
      expect(await manager.addSave("BSB", "PSA", 23)).toBe(true);
      expect(manager.isLocationSaved("BSB", "PSA", 23)).toBe(true);
    } finally {
      window.dispatchEvent(new Event("online"));
    }
  });

  it("still says an already-saved passage is saved offline where the browser has no device storage", async () => {
    // jsdom has no IndexedDB, so with no store passed in, saves live in memory.
    const manager = createSavesManager(os, login);
    managers.push(manager);
    await flushPromises();
    await manager.addSave("BSB", "PSA", 23);

    window.dispatchEvent(new Event("offline"));
    try {
      // Nothing would change, so there is nothing that couldn't be kept.
      expect(await manager.addSave("BSB", "PSA", 23)).toBe(true);
      await expect(manager.removeSave("no-such-save")).resolves.toBeUndefined();
      expect(manager.isLocationSaved("BSB", "PSA", 23)).toBe(true);
    } finally {
      window.dispatchEvent(new Event("online"));
    }
  });

  it("builds a change waiting when device storage fails on the reloaded list, not an empty one", async () => {
    setRecords({
      saves: {
        saves: [
          createSave({ id: "a" }),
          createSave({ id: "b", bookId: "EXO" }),
        ],
        categories: [{ name: DEFAULT_SAVE_CATEGORY }],
      },
    });
    // Device storage that works until it doesn't, as IndexedDB can mid-session.
    const device = createInMemoryRecordStore<SavesPayload>();
    let broken = false;
    store = {
      ...device,
      update: (owner, address, change) =>
        broken
          ? Promise.reject(new Error("IndexedDB failed"))
          : device.update(owner, address, change),
    };
    const manager = createManager();
    await flushPromises();
    const shown: string[][] = [];
    const stop = effect(() => {
      shown.push(manager.saves.value.map((save) => save.bookId));
    });

    broken = true;
    const first = manager.addSave("BSB", "PSA", 23);
    const second = manager.addSave("BSB", "JHN", 3);
    await expect(first).rejects.toThrow();
    expect(await second).toBe(true);
    await settle(manager);
    stop();

    // The screen never showed the waiting save on its own.
    expect(shown.filter((books) => !books.includes("GEN"))).toEqual([]);
    expect(manager.saves.value.map((save) => save.bookId).sort()).toEqual(
      ["EXO", "GEN", "JHN"].sort()
    );
  });

  describe("a load that never finishes", () => {
    const folders = [{ name: DEFAULT_SAVE_CATEGORY }];

    it("doesn't hold up the reload when the connection comes back for real", async () => {
      setRecords({
        saves: { saves: [createSave({ id: "a" })], categories: folders },
      });
      const manager = createManager();
      await flushPromises();
      // Back online through a sign-in page that never answers.
      getDataMock.mockImplementation(() => new Promise(() => {}));
      window.dispatchEvent(new Event("offline"));
      window.dispatchEvent(new Event("online"));
      await flushPromises();

      // The real connection returns, and another device saved meanwhile.
      setRecords({
        saves: {
          saves: [
            createSave({ id: "a" }),
            createSave({ id: "b", bookId: "EXO" }),
          ],
          categories: folders,
        },
      });
      window.dispatchEvent(new Event("offline"));
      window.dispatchEvent(new Event("online"));
      await settle(manager);

      expect(manager.saves.value.map((s) => s.id)).toEqual(["a", "b"]);
    });

    it("doesn't hold up the next account's load", async () => {
      getDataMock.mockImplementation(() => new Promise(() => {}));
      const manager = createManager();
      await flushPromises();

      login.userId.value = null;
      setRecords({
        saves: { saves: [createSave({ id: "theirs" })], categories: folders },
      });
      login.userId.value = "user-2";
      await settle(manager);

      expect(manager.saves.value.map((s) => s.id)).toEqual(["theirs"]);
      expect(await manager.addSave("BSB", "PSA", 23)).toBe(true);
    });
  });

  it("refuses offline changes where the browser has no device storage", async () => {
    // jsdom has no IndexedDB, so with no store passed in, saves live in memory.
    const manager = createSavesManager(os, login);
    managers.push(manager);
    await flushPromises();

    window.dispatchEvent(new Event("offline"));
    try {
      // Memory is gone when the tab closes, so the save would look kept and
      // then vanish before it could reach the server.
      await expect(manager.addSave("BSB", "PSA", 23)).rejects.toThrow();
      expect(manager.isLocationSaved("BSB", "PSA", 23)).toBe(false);
    } finally {
      window.dispatchEvent(new Event("online"));
    }
  });

  it("doesn't re-queue a refused copy-forward on every load", async () => {
    setRecords({
      bookmarks: {
        bookmarks: [
          {
            id: "legacy-1",
            translationId: "BSB",
            bookId: "GEN",
            chapterNumber: 1,
            createdAt: 1,
          },
        ],
      },
    });
    recordDataMock.mockResolvedValue({
      success: false,
      errorCode: "data_too_large",
      errorMessage: "Data too large.",
    });
    const first = createManager();
    await settle(first);
    expect(first.sync.syncErrors.value.size).toBe(1);
    first.sync.dispose();

    const reopened = createManager();
    await settle(reopened);

    // Left on the device and not queued again, so the refusal isn't shown
    // on every load. It goes up with the user's next change.
    expect(reopened.sync.syncErrors.value.size).toBe(0);
    expect(reopened.sync.pendingCount.value).toBe(0);
    expect(reopened.saves.value.map((s) => s.id)).toEqual(["legacy-1"]);
  });

  it("reports legacy divergence once, not on every reconnect", async () => {
    setRecords({
      saves: {
        saves: [createSave({ id: "kept" })],
        categories: [{ name: DEFAULT_SAVE_CATEGORY }],
      },
      bookmarks: {
        bookmarks: [
          {
            id: "orphan",
            translationId: "BSB",
            bookId: "GEN",
            chapterNumber: 1,
            createdAt: 1,
          },
        ],
      },
    });
    const manager = createManager();
    await settle(manager);

    for (let i = 0; i < 2; i++) {
      window.dispatchEvent(new Event("offline"));
      window.dispatchEvent(new Event("online"));
      await settle(manager);
    }

    const divergenceEvents = captureMock.mock.calls.filter(
      ([name]) => name === "saves_legacy_record_diverged"
    );
    expect(divergenceEvents).toHaveLength(1);
  });

  it("doesn't let a late copy-forward wipe out a save another tab made", async () => {
    setRecords({
      bookmarks: {
        bookmarks: [
          {
            id: "legacy-1",
            translationId: "BSB",
            bookId: "GEN",
            chapterNumber: 1,
            createdAt: 1,
          },
        ],
      },
    });
    // This tab's first reads answer with what the server held when asked, and
    // are held while another tab migrates and adds a save.
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const answerThenHold = async (_userId: string, address: string) => {
      const answer =
        records[address] === undefined
          ? NOT_FOUND
          : { success: true, data: records[address] };
      await held;
      return answer;
    };
    getDataMock
      .mockImplementationOnce(answerThenHold)
      .mockImplementationOnce(answerThenHold);

    const manager = createManager();
    await flushPromises();
    records.saves = {
      saves: [
        createSave({ id: "legacy-1", createdAt: 1 }),
        createSave({ id: "other-tab", bookId: "PSA", chapterNumber: 23 }),
      ],
      categories: [{ name: DEFAULT_SAVE_CATEGORY }],
      legacyMigratedThrough: 1,
    };

    release();
    await settle(manager);

    expect(
      savesOnServer()!
        .saves.map((s) => s.id)
        .sort()
    ).toEqual(["legacy-1", "other-tab"]);
    expect(manager.isLocationSaved("BSB", "PSA", 23)).toBe(true);
  });

  it("keeps a change on the device without waiting for a stalled reconnect", async () => {
    setRecords({
      saves: {
        saves: [createSave()],
        categories: [{ name: DEFAULT_SAVE_CATEGORY }],
      },
    });
    const manager = createManager();
    await flushPromises();

    // Back online on a connection that never answers (a captive portal).
    getDataMock.mockImplementation(() => new Promise(() => {}));
    window.dispatchEvent(new Event("offline"));
    window.dispatchEvent(new Event("online"));

    let added: boolean | undefined;
    void manager.addSave("BSB", "PSA", 23).then((result) => {
      added = result;
    });
    await flushPromises();

    expect(added).toBe(true);
    expect(manager.isLocationSaved("BSB", "PSA", 23)).toBe(true);
  });

  it("reports the migration once the copy-forward reaches the server", async () => {
    setRecords({
      bookmarks: {
        bookmarks: [
          {
            id: "legacy-1",
            translationId: "BSB",
            bookId: "GEN",
            chapterNumber: 1,
            createdAt: 1,
          },
        ],
      },
    });
    const manager = createManager();
    await settle(manager);

    expect(captureMock).toHaveBeenCalledTimes(1);
    expect(captureMock).toHaveBeenCalledWith(
      "saves_migrated_from_legacy_bookmarks",
      { saveCount: 1, categoryCount: 1 }
    );

    // Later syncs don't report it again.
    await manager.addSave("BSB", "PSA", 23);
    await settle(manager);
    expect(captureMock).toHaveBeenCalledTimes(1);
  });
});

describe("formatSaveVerse", () => {
  it("formats a whole chapter, one verse, and a range", () => {
    expect(formatSaveVerse(undefined)).toBe("");
    expect(formatSaveVerse(4)).toBe(":4");
    expect(formatSaveVerse([4, 6])).toBe(":4-6");
    expect(formatSaveVerse([4, 4])).toBe(":4");
  });
});

describe("compareSaves", () => {
  const at = (
    bookId: string,
    chapterNumber: number,
    verse?: number | [number, number]
  ) =>
    ({
      id: `${bookId}-${chapterNumber}-${String(verse)}`,
      translationId: "BSB",
      bookId,
      chapterNumber,
      verse,
      categories: [DEFAULT_SAVE_CATEGORY],
      createdAt: 1,
    }) as Save;

  it("sorts by book in canonical order, then chapter, then verse", () => {
    const saves = [
      at("JHN", 3),
      at("GEN", 11, [4, 6]),
      at("GEN", 11, 4),
      at("GEN", 11),
      at("GEN", 2),
      at("EXO", 1),
    ];

    expect(saves.sort(compareSaves).map((save) => save.id)).toEqual([
      "GEN-2-undefined",
      "GEN-11-undefined",
      "GEN-11-4",
      "GEN-11-4,6",
      "EXO-1-undefined",
      "JHN-3-undefined",
    ]);
  });
});
