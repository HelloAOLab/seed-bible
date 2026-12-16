// @vitest-environment jsdom
import type { Annotation } from "@packages/seed-bible/seed-bible/managers/AnnotationsManager";
import type { LoginManager } from "@packages/seed-bible/seed-bible/managers/LoginManager";
import {
  canonicalize,
  createInMemoryRecordStore,
  LOCAL_OWNER,
  MAX_SYNC_ATTEMPTS,
  migrateV1Row,
  pendingRow,
  syncedRow,
  type OfflineRecordStore,
  type StoredRecord,
  type SyncDomain,
} from "@packages/seed-bible/seed-bible/managers/OfflineRecordStore";
import { CasualOSManager } from "@packages/seed-bible/seed-bible/managers/OsManager";
import {
  conflictResolutions,
  createRecordSyncManager,
  type AdoptionChoice,
  type CreateRecordSyncManagerOptions,
  type RecordSyncManager,
} from "@packages/seed-bible/seed-bible/managers/RecordSyncManager";
import { signal } from "@preact/signals";
import type { Mock, Mocked } from "vitest";

const OWNER = "user-1";
const COLLECTION = "GEN/1";

function makeAnnotation(
  id: string,
  overrides: { html?: string; updatedAtMs?: number | null } = {}
): Annotation {
  return {
    id,
    bookId: "GEN",
    chapterNumber: 1,
    verseNumber: 1,
    data: {
      type: "comment",
      html: overrides.html ?? `<p>${id}</p>`,
      createdAtMs: 1_000,
      updatedAtMs:
        overrides.updatedAtMs === undefined ? 2_000 : overrides.updatedAtMs,
    },
  };
}

const testDomain: SyncDomain<Annotation> = {
  dbName: "test",
  parse: (value) => value as Annotation,
  sameVersion: (a, b) =>
    a.data.updatedAtMs != null && b.data.updatedAtMs != null
      ? a.data.updatedAtMs === b.data.updatedAtMs
      : canonicalize({ ...a, data: { ...a.data, updatedAtMs: undefined } }) ===
        canonicalize({ ...b, data: { ...b.data, updatedAtMs: undefined } }),
  collection: () => COLLECTION,
  marker: (_address, a) => [
    `publicRead:annotations/${a.bookId}/${a.chapterNumber}`,
    `publicRead:annotations/BSB/${a.bookId}/${a.chapterNumber}`,
  ],
  duplicate: (a) => ({
    address: `${a.id}-copy`,
    payload: { ...a, id: `${a.id}-copy` },
  }),
};

/** A row holding an unsent edit, based on the given server version. */
function pendingUpsert(
  annotation: Annotation,
  base: Annotation | null,
  overrides: Partial<StoredRecord<Annotation>> = {}
): StoredRecord<Annotation> {
  return {
    ...syncedRow(OWNER, annotation.id, COLLECTION, annotation),
    updatedAtMs: 9_000,
    pendingOp: "upsert",
    base,
    ...overrides,
  };
}

/** A row holding an unsent deletion of the given server version. */
function pendingDelete(
  address: string,
  base: Annotation | null,
  overrides: Partial<StoredRecord<Annotation>> = {}
): StoredRecord<Annotation> {
  return {
    key: `${OWNER}/${address}`,
    owner: OWNER,
    address,
    collection: COLLECTION,
    payload: null,
    base,
    deleted: true,
    updatedAtMs: 9_000,
    pendingOp: "delete",
    attempts: 0,
    ...overrides,
  };
}

function createLoginMock(userId: string | null): Mocked<LoginManager> {
  return {
    authBot: signal(null),
    sessionEnded: signal(null),
    userId: signal(userId),
    connectionId: "conn-1",
    profile: signal(null),
    cachedProfile: signal(null),
    localConfig: signal({}),
    profilePromise: null,
    isProfileLoading: signal(false),
    isSavingProfile: signal(false),
    needsDisplayNamePrompt: signal(false),
    dismissDisplayNamePrompt: vi.fn(),
    login: vi.fn().mockResolvedValue(undefined),
    logout: vi.fn().mockResolvedValue(undefined),
    updateProfile: vi.fn().mockResolvedValue(undefined),
    getUserProfile: vi.fn().mockResolvedValue({ name: "" }),
    uploadProfilePicture: vi.fn().mockResolvedValue(undefined),
    userInfo: signal({ id: userId ?? "", email: "test@example.com" }),
    cancelLogin: vi.fn().mockResolvedValue(undefined),
    isLoginOpen: signal(false),
    requestLoginByEmail: vi
      .fn()
      .mockResolvedValue({ success: true, requestId: "req-1" }),
    submitLoginCode: vi.fn().mockResolvedValue({
      success: true,
      userInfo: { id: userId ?? "", email: "test@example.com" },
    }),
  } as unknown as Mocked<LoginManager>;
}

describe("RecordSyncManager", () => {
  let os: CasualOSManager;
  let getDataMock: Mock;
  let recordDataMock: Mock;
  let eraseDataMock: Mock;
  let login: Mocked<LoginManager>;
  let store: OfflineRecordStore<Annotation>;
  let managers: RecordSyncManager<Annotation>[];

  beforeEach(() => {
    os = CasualOSManager();
    getDataMock = vi.spyOn(os, "getData").mockResolvedValue({
      success: false,
      errorCode: "data_not_found",
    } as never);
    recordDataMock = vi
      .spyOn(os, "recordData")
      .mockResolvedValue({ success: true } as never);
    eraseDataMock = vi
      .spyOn(os, "eraseData")
      .mockResolvedValue({ success: true } as never);
    vi.spyOn(console, "warn").mockImplementation(() => {});

    login = createLoginMock(OWNER);
    store = createInMemoryRecordStore<Annotation>();
    managers = [];
  });

  afterEach(() => {
    for (const manager of managers) {
      manager.dispose();
    }
    vi.restoreAllMocks();
  });

  function createSync(
    overrides: Partial<CreateRecordSyncManagerOptions<Annotation>> = {}
  ): RecordSyncManager<Annotation> {
    const manager = createRecordSyncManager<Annotation>({
      os,
      login,
      store,
      domain: testDomain,
      ...overrides,
    });
    managers.push(manager);
    return manager;
  }

  /** Makes `getData` answer with a specific server state for one address. */
  function serverHas(annotation: Annotation | null): void {
    getDataMock.mockResolvedValue(
      annotation
        ? ({ success: true, data: annotation } as never)
        : ({ success: false, errorCode: "data_not_found" } as never)
    );
  }

  describe("when the server can't be reached though the device says it's online", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("tries again on its own, and stops once the change is sent", async () => {
      vi.useFakeTimers();
      const mine = makeAnnotation("ann-1");
      await store.put(pendingUpsert(mine, null));
      serverHas(null);
      recordDataMock.mockRejectedValueOnce(new Error("Failed to fetch"));
      const sync = createSync();

      await sync.sync();
      expect((await store.get(OWNER, "ann-1"))?.pendingOp).toBe("upsert");

      // No `online` event and no new change: only the retry can send it.
      await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
      expect((await store.get(OWNER, "ann-1"))?.pendingOp).toBeNull();

      const writes = recordDataMock.mock.calls.length;
      await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
      expect(recordDataMock.mock.calls.length).toBe(writes);
    });

    it("keeps trying a change on its own while the server answers with errors, then pauses it and reports the outage", async () => {
      vi.useFakeTimers();
      await store.put(pendingUpsert(makeAnnotation("ann-1"), null));
      serverHas(null);
      recordDataMock.mockResolvedValue({
        success: false,
        errorCode: "server_error",
      });
      const sync = createSync();

      // One save during the outage, and nothing else from the user.
      await sync.sync();
      expect(sync.stalled.value).toBe(false);

      // Retried with a growing wait (30 s, 1, 2 and 4 minutes) until paused.
      await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
      expect(recordDataMock).toHaveBeenCalledTimes(MAX_SYNC_ATTEMPTS);
      expect(sync.stalled.value).toBe(true);
      expect((await store.get(OWNER, "ann-1"))?.pendingOp).toBe("upsert");

      // Paused, it's tried only every 15 minutes, not every few seconds.
      await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
      expect(recordDataMock.mock.calls.length).toBeLessThanOrEqual(
        MAX_SYNC_ATTEMPTS + 4
      );

      recordDataMock.mockResolvedValue({ success: true });
      await vi.advanceTimersByTimeAsync(15 * 60 * 1000);
      expect((await store.get(OWNER, "ann-1"))?.pendingOp).toBeNull();
      expect(sync.stalled.value).toBe(false);
    });

    it("doesn't keep trying while offline", async () => {
      vi.useFakeTimers();
      await store.put(pendingUpsert(makeAnnotation("ann-1"), null));
      serverHas(null);
      recordDataMock.mockRejectedValue(new Error("Failed to fetch"));
      const sync = createSync();

      await sync.sync();
      const attempts = recordDataMock.mock.calls.length;
      window.dispatchEvent(new Event("offline"));
      await vi.advanceTimersByTimeAsync(60 * 60 * 1000);

      expect(recordDataMock.mock.calls.length).toBe(attempts);
      window.dispatchEvent(new Event("online"));
    });
  });

  it("keeps a change the server refused at sign-out, dropping synced records", async () => {
    const onServer = makeAnnotation("ann-1", { updatedAtMs: 1_000 });
    // Edited here, then refused by the server: no longer queued.
    await store.put(
      pendingUpsert(
        makeAnnotation("ann-1", { html: "<p>mine</p>" }),
        onServer,
        {
          pendingOp: null,
        }
      )
    );
    await store.put(
      syncedRow(OWNER, "ann-2", COLLECTION, makeAnnotation("ann-2"))
    );
    createSync();

    login.userId.value = null;
    await vi.waitFor(async () =>
      expect(await store.get(OWNER, "ann-2")).toBeNull()
    );

    // Not queued, but still the user's writing: the next chapter refresh
    // keeps it on screen, so signing out mustn't be what loses it.
    expect((await store.get(OWNER, "ann-1"))?.payload?.data.html).toBe(
      "<p>mine</p>"
    );
  });

  describe("a change an older version stopped sending after server errors", () => {
    /** A row as older versions left it: unsent, but no longer queued. */
    function givenUp(attempts: number) {
      return pendingUpsert(
        makeAnnotation("ann-1", { html: "<p>mine</p>" }),
        makeAnnotation("ann-1", { updatedAtMs: 1_000 }),
        { pendingOp: null, attempts }
      );
    }

    it("is queued and sent again when the account loads", async () => {
      await store.put(givenUp(MAX_SYNC_ATTEMPTS));
      serverHas(makeAnnotation("ann-1", { updatedAtMs: 1_000 }));

      createSync();

      await vi.waitFor(() =>
        expect(recordDataMock).toHaveBeenCalledWith(
          OWNER,
          "ann-1",
          expect.objectContaining({
            data: expect.objectContaining({ html: "<p>mine</p>" }),
          }),
          expect.anything()
        )
      );
      await vi.waitFor(async () =>
        expect((await store.get(OWNER, "ann-1"))?.pendingOp).toBeNull()
      );
    });

    it("sends a deletion it stopped sending, so the note doesn't come back", async () => {
      const onServer = makeAnnotation("ann-1", { updatedAtMs: 1_000 });
      await store.put(
        pendingDelete("ann-1", onServer, {
          pendingOp: null,
          attempts: MAX_SYNC_ATTEMPTS,
        })
      );
      serverHas(onServer);

      createSync();

      await vi.waitFor(() =>
        expect(eraseDataMock).toHaveBeenCalledWith(OWNER, "ann-1")
      );
    });

    it("is told apart from a change the server refused, even one refused after being paused", async () => {
      // Paused after server errors, then refused once the server answered.
      await store.put(pendingUpsert(makeAnnotation("ann-1"), null));
      recordDataMock.mockResolvedValue({
        success: false,
        errorCode: "server_error",
      } as never);
      const sync = createSync();
      for (let i = 0; i < MAX_SYNC_ATTEMPTS; i++) {
        await sync.sync();
      }
      recordDataMock.mockResolvedValue({
        success: false,
        errorCode: "not_authorized",
      } as never);
      window.dispatchEvent(new Event("online"));
      await vi.waitFor(() => expect(sync.refusals.value).toBe(1));
      const tries = recordDataMock.mock.calls.length;

      login.userId.value = null;
      login.userId.value = OWNER;
      await sync.sync();

      expect(recordDataMock).toHaveBeenCalledTimes(tries);
      expect((await store.get(OWNER, "ann-1"))?.pendingOp).toBeNull();
    });
  });

  it("clears its error list when switching straight to another account", async () => {
    await store.put(pendingUpsert(makeAnnotation("ann-1"), null));
    recordDataMock.mockResolvedValue({
      success: false,
      errorCode: "not_authorized",
      errorMessage: "nope",
    } as never);
    const sync = createSync();
    await sync.sync();
    expect(sync.syncErrors.value.size).toBe(1);

    login.userId.value = "user-2";

    expect(sync.syncErrors.value.size).toBe(0);
  });

  it("clears its error list at sign-out, so the next account starts fresh", async () => {
    await store.put(pendingUpsert(makeAnnotation("ann-1"), null));
    recordDataMock.mockResolvedValue({
      success: false,
      errorCode: "not_authorized",
      errorMessage: "nope",
    } as never);
    const sync = createSync();
    await sync.sync();
    expect(sync.syncErrors.value.size).toBe(1);

    login.userId.value = null;

    expect(sync.syncErrors.value.size).toBe(0);
  });

  describe("pending upsert", () => {
    it("keeps a save that lands while a corrupt row is being dropped", async () => {
      await store.put(
        pendingUpsert(makeAnnotation("ann-1"), null, { payload: null })
      );
      const save = pendingUpsert(
        makeAnnotation("ann-1", { html: "<p>new</p>" }),
        null,
        {
          updatedAtMs: 10_000,
        }
      );
      // The save lands on the first store step after the server read.
      const inner = store;
      let armed = false;
      const landSave = async () => {
        if (!armed) return;
        armed = false;
        await inner.put(save);
      };
      getDataMock.mockImplementation(async () => {
        armed = true;
        return { success: false, errorCode: "data_not_found" };
      });
      store = {
        ...inner,
        get: async (...args) => {
          const row = await inner.get(...args);
          await landSave();
          return row;
        },
        update: async (...args) => {
          await landSave();
          return inner.update(...args);
        },
      };

      await createSync().sync();

      expect((await inner.get(OWNER, "ann-1"))?.payload).toEqual(save.payload);
    });

    it("creates a note the server has never seen", async () => {
      const mine = makeAnnotation("ann-1");
      await store.put(pendingUpsert(mine, null));
      serverHas(null);

      await createSync().sync();

      expect(recordDataMock).toHaveBeenCalledWith(OWNER, "ann-1", mine, {
        marker: [
          "publicRead:annotations/GEN/1",
          "publicRead:annotations/BSB/GEN/1",
        ],
      });
      expect((await store.get(OWNER, "ann-1"))?.pendingOp).toBeNull();
    });

    it("updates a note the server still holds unchanged", async () => {
      const base = makeAnnotation("ann-1");
      const mine = makeAnnotation("ann-1", {
        html: "<p>mine</p>",
        updatedAtMs: 9_000,
      });
      await store.put(pendingUpsert(mine, base));
      serverHas(base);

      await createSync().sync();

      expect(recordDataMock).toHaveBeenCalledWith(OWNER, "ann-1", mine, {
        marker: [
          "publicRead:annotations/GEN/1",
          "publicRead:annotations/BSB/GEN/1",
        ],
      });
    });

    it("asks the user when the note changed elsewhere, writing nothing", async () => {
      const base = makeAnnotation("ann-1");
      const theirs = makeAnnotation("ann-1", {
        html: "<p>theirs</p>",
        updatedAtMs: 5_000,
      });
      const mine = makeAnnotation("ann-1", {
        html: "<p>mine</p>",
        updatedAtMs: 9_000,
      });
      await store.put(pendingUpsert(mine, base));
      serverHas(theirs);

      const sync = createSync();
      await sync.sync();

      expect(recordDataMock).not.toHaveBeenCalled();
      expect(sync.conflicts.value).toHaveLength(1);
      expect(sync.conflicts.value[0]?.kind).toBe("edited_elsewhere");
      expect(sync.conflicts.value[0]?.local?.data.html).toBe("<p>mine</p>");
      expect(sync.conflicts.value[0]?.server?.data.html).toBe("<p>theirs</p>");
      // The row's own change stamp, not the payload's `data.updatedAtMs`.
      expect(sync.conflicts.value[0]?.localUpdatedAtMs).toBe(9_000);
    });

    it("asks the user when the note was deleted elsewhere", async () => {
      const base = makeAnnotation("ann-1");
      await store.put(pendingUpsert(makeAnnotation("ann-1"), base));
      serverHas(null);

      const sync = createSync();
      await sync.sync();

      expect(recordDataMock).not.toHaveBeenCalled();
      expect(sync.conflicts.value[0]?.kind).toBe("deleted_elsewhere");
      expect(sync.conflicts.value[0]?.server).toBeNull();
    });

    it("falls back to comparing content when neither side has a timestamp", async () => {
      const base = makeAnnotation("ann-1", { updatedAtMs: null });
      const mine = makeAnnotation("ann-1", {
        html: "<p>mine</p>",
        updatedAtMs: null,
      });
      await store.put(pendingUpsert(mine, base));
      serverHas(base);

      const sync = createSync();
      await sync.sync();

      // Content matches the base, so this is a clean update rather than a clash.
      expect(sync.conflicts.value).toEqual([]);
      expect(recordDataMock).toHaveBeenCalled();
    });

    it("detects a change through content when neither side has a timestamp", async () => {
      const base = makeAnnotation("ann-1", { updatedAtMs: null });
      const theirs = makeAnnotation("ann-1", {
        html: "<p>theirs</p>",
        updatedAtMs: null,
      });
      await store.put(pendingUpsert(makeAnnotation("ann-1"), base));
      serverHas(theirs);

      const sync = createSync();
      await sync.sync();

      expect(sync.conflicts.value[0]?.kind).toBe("edited_elsewhere");
      expect(recordDataMock).not.toHaveBeenCalled();
    });
  });

  describe("pending delete", () => {
    it("converges silently when the note is already gone from the server", async () => {
      await store.put(pendingDelete("ann-1", makeAnnotation("ann-1")));
      serverHas(null);

      const sync = createSync();
      await sync.sync();

      expect(eraseDataMock).not.toHaveBeenCalled();
      expect(sync.conflicts.value).toEqual([]);
      expect(await store.get(OWNER, "ann-1")).toBeNull();
    });

    it("erases a note the server still holds unchanged", async () => {
      const base = makeAnnotation("ann-1");
      await store.put(pendingDelete("ann-1", base));
      serverHas(base);

      await createSync().sync();

      expect(eraseDataMock).toHaveBeenCalledWith(OWNER, "ann-1");
      expect(await store.get(OWNER, "ann-1")).toBeNull();
    });

    it("asks the user when the note was edited elsewhere after being deleted here", async () => {
      const base = makeAnnotation("ann-1");
      const theirs = makeAnnotation("ann-1", {
        html: "<p>theirs</p>",
        updatedAtMs: 5_000,
      });
      await store.put(pendingDelete("ann-1", base));
      serverHas(theirs);

      const sync = createSync();
      await sync.sync();

      expect(eraseDataMock).not.toHaveBeenCalled();
      expect(sync.conflicts.value[0]?.kind).toBe(
        "deleted_locally_edited_elsewhere"
      );
      expect(sync.conflicts.value[0]?.local).toBeNull();
    });

    it("treats an erase of an already-missing record as success", async () => {
      const base = makeAnnotation("ann-1");
      await store.put(pendingDelete("ann-1", base));
      serverHas(base);
      eraseDataMock.mockResolvedValue({
        success: false,
        errorCode: "data_not_found",
      } as never);

      const sync = createSync();
      await sync.sync();

      expect(await store.get(OWNER, "ann-1")).toBeNull();
      expect(sync.syncErrors.value.size).toBe(0);
    });
  });

  describe("conflictResolutions()", () => {
    it("offers all three choices when both versions exist", () => {
      expect(conflictResolutions("edited_elsewhere")).toEqual([
        "keep_mine",
        "keep_theirs",
        "keep_both",
      ]);
    });

    it("omits 'keep both' when there is only one version to keep", () => {
      // Deleted elsewhere: theirs is gone, so there is no second copy to keep.
      expect(conflictResolutions("deleted_elsewhere")).toEqual([
        "keep_mine",
        "keep_theirs",
      ]);
      // Deleted here: ours is gone, same reasoning.
      expect(conflictResolutions("deleted_locally_edited_elsewhere")).toEqual([
        "keep_mine",
        "keep_theirs",
      ]);
    });
  });

  describe("resolveConflict()", () => {
    async function raiseEditConflict(): Promise<{
      sync: RecordSyncManager<Annotation>;
      conflictId: string;
      mine: Annotation;
      theirs: Annotation;
    }> {
      const base = makeAnnotation("ann-1");
      const theirs = makeAnnotation("ann-1", {
        html: "<p>theirs</p>",
        updatedAtMs: 5_000,
      });
      const mine = makeAnnotation("ann-1", {
        html: "<p>mine</p>",
        updatedAtMs: 9_000,
      });
      await store.put(pendingUpsert(mine, base));
      serverHas(theirs);

      const sync = createSync();
      await sync.sync();
      const conflictId = sync.conflicts.value[0]!.id;
      return { sync, conflictId, mine, theirs };
    }

    it("keep_mine overwrites the server with the local version", async () => {
      const { sync, conflictId, mine } = await raiseEditConflict();
      recordDataMock.mockClear();

      await sync.resolveConflict(conflictId, "keep_mine");

      expect(recordDataMock).toHaveBeenCalledWith(OWNER, "ann-1", mine, {
        marker: [
          "publicRead:annotations/GEN/1",
          "publicRead:annotations/BSB/GEN/1",
        ],
      });
      expect(sync.conflicts.value).toEqual([]);
    });

    it("keep_theirs discards the local change and adopts the server version", async () => {
      const { sync, conflictId, theirs } = await raiseEditConflict();
      recordDataMock.mockClear();

      await sync.resolveConflict(conflictId, "keep_theirs");

      expect(recordDataMock).not.toHaveBeenCalled();
      const row = await store.get(OWNER, "ann-1");
      expect(row?.pendingOp).toBeNull();
      expect(row?.payload?.data.html).toBe(theirs.data.html);
      expect(sync.conflicts.value).toEqual([]);
    });

    it("keep_both writes ours under a new address and leaves theirs untouched", async () => {
      const { sync, conflictId, theirs } = await raiseEditConflict();
      recordDataMock.mockClear();
      // The copy is a fresh create, so the pre-write read finds nothing.
      serverHas(null);

      await sync.resolveConflict(conflictId, "keep_both");

      const written = recordDataMock.mock.calls.map((call) => call[1]);
      expect(written).toHaveLength(1);
      expect(written[0]).toBe("ann-1-copy");
      expect(recordDataMock.mock.calls[0]?.[2]).toMatchObject({
        data: { html: "<p>mine</p>" },
      });

      // Theirs survives as the synced copy of the original address. Asserted
      // without a `??` fallback on purpose: `original?.x ?? theirs.x` passes
      // even when the row has been deleted, which is exactly how a bug that
      // wiped it here went unnoticed.
      const original = await store.get(OWNER, "ann-1");
      expect(original).not.toBeNull();
      expect(original?.payload?.data.html).toBe(theirs.data.html);
      expect(original?.pendingOp).toBeNull();
    });

    it("keep_both keeps both notes visible, not just the new one", async () => {
      const { sync, conflictId, theirs } = await raiseEditConflict();
      serverHas(null);

      await sync.resolveConflict(conflictId, "keep_both");

      const rows = await store.listForCollection(OWNER, COLLECTION);
      const bodies = rows
        .map((row) => row.payload?.data.html)
        .sort((a, b) => (a ?? "").localeCompare(b ?? ""));

      expect(bodies).toEqual(["<p>mine</p>", theirs.data.html]);
    });

    it("tells the UI about the surviving note rather than removing it", async () => {
      const onRemoved = vi.fn();
      const onSynced = vi.fn();
      const base = makeAnnotation("ann-1");
      const theirs = makeAnnotation("ann-1", {
        html: "<p>theirs</p>",
        updatedAtMs: 5_000,
      });
      await store.put(
        pendingUpsert(
          makeAnnotation("ann-1", { html: "<p>mine</p>", updatedAtMs: 9_000 }),
          base
        )
      );
      serverHas(theirs);
      const sync = createSync({ onRemoved, onSynced });
      await sync.sync();
      const conflictId = sync.conflicts.value[0]!.id;
      serverHas(null);

      await sync.resolveConflict(conflictId, "keep_both");

      // Reporting it as removed would strip it from the open chapter's view.
      expect(onRemoved).not.toHaveBeenCalledWith("ann-1", OWNER);
      expect(onSynced).toHaveBeenCalledWith("ann-1", theirs, OWNER);
    });

    it("keep_both reports the new copy immediately, without waiting for it to sync", async () => {
      const onSynced = vi.fn();
      const base = makeAnnotation("ann-1");
      const theirs = makeAnnotation("ann-1", {
        html: "<p>theirs</p>",
        updatedAtMs: 5_000,
      });
      await store.put(
        pendingUpsert(
          makeAnnotation("ann-1", { html: "<p>mine</p>", updatedAtMs: 9_000 }),
          base
        )
      );
      serverHas(theirs);
      const sync = createSync({ onSynced });
      await sync.sync();
      const conflictId = sync.conflicts.value[0]!.id;

      // Offline for the resolution itself, so nothing gets pushed - matching
      // the real bug's repro ("choose keep both; stay offline"). Reported
      // only because a push happened to follow would still leave the copy
      // invisible for as long as the device stays offline.
      window.dispatchEvent(new Event("offline"));
      recordDataMock.mockClear();

      await sync.resolveConflict(conflictId, "keep_both");

      expect(recordDataMock).not.toHaveBeenCalled();
      expect(onSynced).toHaveBeenCalledWith(
        "ann-1-copy",
        expect.objectContaining({
          data: expect.objectContaining({ html: "<p>mine</p>" }),
        }),
        OWNER
      );
    });

    it("keep_mine on a deleted-here conflict carries out the deletion", async () => {
      const base = makeAnnotation("ann-1");
      const theirs = makeAnnotation("ann-1", {
        html: "<p>theirs</p>",
        updatedAtMs: 5_000,
      });
      await store.put(pendingDelete("ann-1", base));
      serverHas(theirs);
      const sync = createSync();
      await sync.sync();
      const conflictId = sync.conflicts.value[0]!.id;

      await sync.resolveConflict(conflictId, "keep_mine");

      expect(eraseDataMock).toHaveBeenCalledWith(OWNER, "ann-1");
      expect(await store.get(OWNER, "ann-1")).toBeNull();
    });

    it("keep_theirs on a deleted-elsewhere conflict drops the local copy", async () => {
      await store.put(
        pendingUpsert(makeAnnotation("ann-1"), makeAnnotation("ann-1"))
      );
      serverHas(null);
      const sync = createSync();
      await sync.sync();
      const conflictId = sync.conflicts.value[0]!.id;

      await sync.resolveConflict(conflictId, "keep_theirs");

      expect(await store.get(OWNER, "ann-1")).toBeNull();
      expect(sync.conflicts.value).toEqual([]);
    });

    it("ignores a resolution once the account has changed", async () => {
      const { sync, conflictId } = await raiseEditConflict();
      recordDataMock.mockClear();
      login.userId.value = "someone-else";

      await sync.resolveConflict(conflictId, "keep_mine");

      // Applying it would write one account's note into another's record.
      expect(recordDataMock).not.toHaveBeenCalled();
    });

    it("does nothing for an unknown conflict id", async () => {
      const sync = createSync();

      await sync.resolveConflict("nope", "keep_mine");

      expect(recordDataMock).not.toHaveBeenCalled();
    });

    it("pushes the choice even when answered while its own pass is still running", async () => {
      // The pass keeps working through the other pending rows after raising a
      // conflict, so the prompt can be answered mid-pass. That pass read the
      // queue before the row was unblocked, so joining it is not enough — the
      // resolution has to make it look again or the note is never pushed.
      const base = makeAnnotation("conflicted");
      const theirs = makeAnnotation("conflicted", {
        html: "<p>theirs</p>",
        updatedAtMs: 5_000,
      });
      const mine = makeAnnotation("conflicted", {
        html: "<p>mine</p>",
        updatedAtMs: 9_000,
      });
      await store.put(pendingUpsert(mine, base, { updatedAtMs: 1 }));
      await store.put(
        pendingUpsert(makeAnnotation("slow"), null, { updatedAtMs: 2 })
      );

      const sync = createSync();
      let resolved: Promise<void> | null = null;

      getDataMock.mockImplementation(
        async (_record: string, address: string) => {
          if (address === "conflicted") {
            return { success: true, data: theirs };
          }
          // Reached only after the conflict was raised, so the prompt is
          // answered while this pass is still mid-loop.
          resolved ??= sync.resolveConflict(
            sync.conflicts.value[0]!.id,
            "keep_mine"
          );
          return { success: false, errorCode: "data_not_found" };
        }
      );

      await sync.sync();
      await resolved;

      const written = recordDataMock.mock.calls.map((call) => call[1]);
      expect(written).toContain("conflicted");
      expect((await store.get(OWNER, "conflicted"))?.pendingOp).toBeNull();
    });
  });

  describe("failure handling", () => {
    it("keeps the change pending when the request rejects, and does not throw", async () => {
      await store.put(pendingUpsert(makeAnnotation("ann-1"), null));
      getDataMock.mockRejectedValue(new Error("offline"));

      const sync = createSync();
      await expect(sync.sync()).resolves.toBeUndefined();

      expect((await store.get(OWNER, "ann-1"))?.pendingOp).toBe("upsert");
      expect(recordDataMock).not.toHaveBeenCalled();
    });

    it("stops after one rejection rather than repeating it for every row", async () => {
      await store.put(
        pendingUpsert(makeAnnotation("ann-1"), null, { updatedAtMs: 1 })
      );
      await store.put(
        pendingUpsert(makeAnnotation("ann-2"), null, { updatedAtMs: 2 })
      );
      getDataMock.mockRejectedValue(new Error("offline"));

      await createSync().sync();

      // Only ann-1 was tried. Counted by address rather than in total: the
      // sign-in sync can start its own pass once this one has ended.
      const tried = new Set(getDataMock.mock.calls.map((call) => call[1]));
      expect(tried).toEqual(new Set(["ann-1"]));
    });

    it("gives up on a change the server permanently refuses", async () => {
      await store.put(pendingUpsert(makeAnnotation("ann-1"), null));
      recordDataMock.mockResolvedValue({
        success: false,
        errorCode: "not_authorized",
        errorMessage: "nope",
      } as never);

      const sync = createSync();
      await sync.sync();

      const row = await store.get(OWNER, "ann-1");
      expect(row?.pendingOp).toBeNull();
      expect(sync.syncErrors.value.get("ann-1")).toBe("nope");
    });

    describe("a change paused after repeated server errors", () => {
      afterEach(() => {
        vi.useRealTimers();
      });

      /** Has the server fail on ann-1 until it is paused. */
      async function pauseAnn1(sync: RecordSyncManager<Annotation>) {
        await store.put(pendingUpsert(makeAnnotation("ann-1"), null));
        recordDataMock.mockResolvedValue({
          success: false,
          errorCode: "server_error",
        } as never);
        for (let i = 0; i < MAX_SYNC_ATTEMPTS; i++) {
          await sync.sync();
        }
        await sync.sync();
        expect(recordDataMock).toHaveBeenCalledTimes(MAX_SYNC_ATTEMPTS);
        recordDataMock.mockResolvedValue({ success: true } as never);
      }

      /** The server fails every write to ann-1 and accepts the rest. */
      function serverFailsAnn1() {
        recordDataMock.mockImplementation(async (_owner, address) =>
          address === "ann-1"
            ? { success: false, errorCode: "server_error" }
            : { success: true }
        );
      }
      const ann1Tries = () =>
        recordDataMock.mock.calls.filter((call) => call[1] === "ann-1").length;

      it("doesn't hold up newer edits once resumed, when the server still fails on it", async () => {
        const sync = createSync();
        await pauseAnn1(sync);
        serverFailsAnn1();

        // Another change getting through resumes ann-1, which fails again.
        await store.put(
          pendingUpsert(makeAnnotation("ann-2"), null, { updatedAtMs: 10_000 })
        );
        await sync.sync();
        expect(ann1Tries()).toBe(MAX_SYNC_ATTEMPTS + 1);

        // Paused again after that one try, so it doesn't stand in front of
        // the next edit.
        await store.put(
          pendingUpsert(makeAnnotation("ann-3"), null, { updatedAtMs: 11_000 })
        );
        await sync.sync();

        expect((await store.get(OWNER, "ann-3"))?.pendingOp).toBeNull();
        expect((await store.get(OWNER, "ann-1"))?.pendingOp).toBe("upsert");
      });

      it("keeps being retried every 15 minutes while the server is still down", async () => {
        vi.useFakeTimers();
        const sync = createSync();
        await pauseAnn1(sync);
        serverFailsAnn1();

        // The first retry comes while the server is still failing.
        await vi.advanceTimersByTimeAsync(15 * 60_000);
        expect(ann1Tries()).toBe(MAX_SYNC_ATTEMPTS + 1);

        recordDataMock.mockResolvedValue({ success: true } as never);
        await vi.advanceTimersByTimeAsync(60 * 60_000);

        expect((await store.get(OWNER, "ann-1"))?.pendingOp).toBeNull();
      });

      it("doesn't start a sync after the engine is disposed", async () => {
        vi.useFakeTimers();
        const sync = createSync();
        await pauseAnn1(sync);

        // The timer fires while a pass is in flight, then the engine is
        // disposed before that pass ends.
        let answerAnn2!: () => void;
        const ann2Answered = new Promise<void>((resolve) => {
          answerAnn2 = resolve;
        });
        recordDataMock.mockImplementation(async (_owner, address) => {
          if (address !== "ann-2") return { success: true };
          await ann2Answered;
          return { success: false, errorCode: "server_error" };
        });
        await store.put(
          pendingUpsert(makeAnnotation("ann-2"), null, { updatedAtMs: 10_000 })
        );
        const inFlight = sync.sync();
        await vi.advanceTimersByTimeAsync(15 * 60_000);
        sync.dispose();
        answerAnn2();
        await inFlight;
        await vi.advanceTimersByTimeAsync(0);

        // ann-2 fails, so that pass doesn't resume ann-1: only a new pass
        // started after dispose() could try it.
        expect(ann1Tries()).toBe(MAX_SYNC_ATTEMPTS);
      });

      it("reports being stalled from the first pause until everything is sent, through repeated pauses", async () => {
        vi.useFakeTimers();
        const sync = createSync();
        await store.put(pendingUpsert(makeAnnotation("ann-1"), null));
        recordDataMock.mockResolvedValue({
          success: false,
          errorCode: "server_error",
        } as never);
        const seen: boolean[] = [];
        sync.stalled.subscribe((value) => seen.push(value));

        for (let i = 0; i < MAX_SYNC_ATTEMPTS; i++) {
          await sync.sync();
        }
        expect(sync.stalled.value).toBe(true);

        // Retried while the server is still down, and paused again.
        await vi.advanceTimersByTimeAsync(15 * 60_000);
        expect(sync.stalled.value).toBe(true);

        recordDataMock.mockResolvedValue({ success: true } as never);
        await vi.advanceTimersByTimeAsync(15 * 60_000);

        expect((await store.get(OWNER, "ann-1"))?.pendingOp).toBeNull();
        // Turned on once and off once: never off and on again mid-outage.
        expect(seen).toEqual([false, true, false]);
      });

      it("stops reporting the outage once nothing is paused, even with a conflict still waiting", async () => {
        // ann-0 changed in both places and waits on the user; ann-1 meets the
        // outage.
        await store.put(
          pendingUpsert(
            makeAnnotation("ann-0", { html: "<p>mine</p>" }),
            makeAnnotation("ann-0", { updatedAtMs: 1_000 }),
            { updatedAtMs: 1 }
          )
        );
        getDataMock.mockImplementation(async (_owner, address) =>
          address === "ann-0"
            ? {
                success: true,
                data: makeAnnotation("ann-0", { updatedAtMs: 3_000 }),
              }
            : { success: false, errorCode: "data_not_found" }
        );
        const sync = createSync();
        await pauseAnn1(sync);
        expect(sync.conflicts.value).toHaveLength(1);
        expect(sync.stalled.value).toBe(true);

        window.dispatchEvent(new Event("online"));

        await vi.waitFor(async () =>
          expect((await store.get(OWNER, "ann-1"))?.pendingOp).toBeNull()
        );
        await vi.waitFor(() => expect(sync.stalled.value).toBe(false));
        expect(sync.conflicts.value).toHaveLength(1);
      });

      it("leaves no timer behind when disposed while a pass is finishing", async () => {
        vi.useFakeTimers();
        const sync = createSync();
        await pauseAnn1(sync);

        let answerAnn2!: () => void;
        const ann2Answered = new Promise<void>((resolve) => {
          answerAnn2 = resolve;
        });
        recordDataMock.mockImplementation(async (_owner, address) => {
          if (address !== "ann-2") return { success: true };
          await ann2Answered;
          return { success: false, errorCode: "server_error" };
        });
        await store.put(
          pendingUpsert(makeAnnotation("ann-2"), null, { updatedAtMs: 10_000 })
        );
        const inFlight = sync.sync();
        sync.dispose();
        answerAnn2();
        await inFlight;

        expect(vi.getTimerCount()).toBe(0);
      });

      it("still sends a newer edit to the same record", async () => {
        const sync = createSync();
        await pauseAnn1(sync);

        await store.put(
          pendingUpsert(
            makeAnnotation("ann-1", { html: "<p>newer</p>" }),
            null,
            {
              updatedAtMs: 10_000,
            }
          )
        );
        await sync.sync();

        expect(recordDataMock).toHaveBeenLastCalledWith(
          OWNER,
          "ann-1",
          expect.objectContaining({
            data: expect.objectContaining({ html: "<p>newer</p>" }),
          }),
          expect.anything()
        );
        expect((await store.get(OWNER, "ann-1"))?.pendingOp).toBeNull();
      });

      it("is tried again after a while, with no reconnect", async () => {
        vi.useFakeTimers();
        const sync = createSync();
        await pauseAnn1(sync);

        await vi.advanceTimersByTimeAsync(15 * 60_000);

        expect((await store.get(OWNER, "ann-1"))?.pendingOp).toBeNull();
      });

      it("is tried again when the timer fires while another pass is running, even if that pass stops early", async () => {
        vi.useFakeTimers();
        const sync = createSync();
        await pauseAnn1(sync);

        // ann-2's push is still in the air when the timer fires, and then
        // fails, which stops that pass without going round again.
        let answerAnn2!: () => void;
        const ann2Answered = new Promise<void>((resolve) => {
          answerAnn2 = resolve;
        });
        recordDataMock.mockImplementation(async (_owner, address) => {
          if (address === "ann-2") {
            await ann2Answered;
            return { success: false, errorCode: "server_error" };
          }
          return { success: true };
        });
        await store.put(
          pendingUpsert(makeAnnotation("ann-2"), null, { updatedAtMs: 10_000 })
        );
        const inFlight = sync.sync();
        await vi.advanceTimersByTimeAsync(15 * 60_000);
        answerAnn2();
        await inFlight;
        await vi.advanceTimersByTimeAsync(0);

        await vi.waitFor(async () =>
          expect((await store.get(OWNER, "ann-1"))?.pendingOp).toBeNull()
        );
      });

      it("is tried again when the connection comes back while a pass that skipped it is still running", async () => {
        const sync = createSync();
        await pauseAnn1(sync);

        // The pass has gone past the paused ann-1 and is waiting on ann-2's
        // push when the browser reports it is back online.
        let answerAnn2!: () => void;
        const ann2Answered = new Promise<void>((resolve) => {
          answerAnn2 = resolve;
        });
        recordDataMock.mockImplementation(async (_owner, address) => {
          if (address === "ann-2") {
            await ann2Answered;
          }
          return { success: true };
        });
        await store.put(
          pendingUpsert(makeAnnotation("ann-2"), null, { updatedAtMs: 10_000 })
        );
        const inFlight = sync.sync();
        await vi.waitFor(() =>
          expect(recordDataMock).toHaveBeenLastCalledWith(
            OWNER,
            "ann-2",
            expect.anything(),
            expect.anything()
          )
        );
        window.dispatchEvent(new Event("offline"));
        window.dispatchEvent(new Event("online"));
        answerAnn2();
        await inFlight;

        expect((await store.get(OWNER, "ann-1"))?.pendingOp).toBeNull();
        expect(sync.stalled.value).toBe(false);
      });

      it("is tried again as soon as the server answers another push with a conflict", async () => {
        const sync = createSync();
        await pauseAnn1(sync);

        // ann-2 was edited here and elsewhere, so the server answers with a
        // conflict rather than accepting it.
        const base = makeAnnotation("ann-2", { updatedAtMs: 1_000 });
        await store.put(
          pendingUpsert(
            makeAnnotation("ann-2", { html: "<p>mine</p>" }),
            base,
            {
              updatedAtMs: 10_000,
            }
          )
        );
        getDataMock.mockImplementation(async (_owner, address) =>
          address === "ann-2"
            ? {
                success: true,
                data: makeAnnotation("ann-2", { updatedAtMs: 3_000 }),
              }
            : { success: false, errorCode: "data_not_found" }
        );
        await sync.sync();

        expect(sync.conflicts.value).toHaveLength(1);
        expect((await store.get(OWNER, "ann-1"))?.pendingOp).toBeNull();
      });

      it("isn't paused when saving the pause to the device fails", async () => {
        await store.put(
          pendingUpsert(makeAnnotation("ann-1"), null, {
            attempts: MAX_SYNC_ATTEMPTS - 1,
          })
        );
        recordDataMock.mockResolvedValue({
          success: false,
          errorCode: "server_error",
        } as never);
        const inner = store;
        let failWrites = true;
        store = {
          ...inner,
          update: async (owner, address, change) => {
            if (!failWrites) return inner.update(owner, address, change);
            change(await inner.get(owner, address));
            throw new Error("The transaction was aborted.");
          },
        };
        const sync = createSync();
        await sync.sync();
        failWrites = false;

        await sync.sync();

        // The device never recorded the pause, so the change is tried again.
        expect(recordDataMock).toHaveBeenCalledTimes(2);
      });

      it("is tried again as soon as another change reaches the server", async () => {
        const sync = createSync();
        await pauseAnn1(sync);

        await store.put(
          pendingUpsert(makeAnnotation("ann-2"), null, { updatedAtMs: 10_000 })
        );
        await sync.sync();

        expect((await store.get(OWNER, "ann-1"))?.pendingOp).toBeNull();
        expect((await store.get(OWNER, "ann-2"))?.pendingOp).toBeNull();
      });
    });

    it("doesn't count a refusal when a newer edit was saved during the push", async () => {
      await store.put(pendingUpsert(makeAnnotation("ann-1"), null));
      const newer = pendingUpsert(
        makeAnnotation("ann-1", { html: "<p>newer</p>" }),
        null,
        { updatedAtMs: 10_000 }
      );
      recordDataMock.mockImplementationOnce(async () => {
        await store.put(newer);
        return { success: false, errorCode: "not_authorized" };
      });
      const sync = createSync();

      await sync.sync();

      expect(sync.refusals.value).toBe(0);
      expect((await store.get(OWNER, "ann-1"))?.pendingOp).toBe("upsert");
    });

    it("keeps a change queued after repeated server errors, and sends it on the next reconnect", async () => {
      await store.put(pendingUpsert(makeAnnotation("ann-1"), null));
      recordDataMock.mockResolvedValue({
        success: false,
        errorCode: "server_error",
        errorMessage: "boom",
      } as never);
      const sync = createSync();

      for (let i = 0; i < MAX_SYNC_ATTEMPTS; i++) {
        await sync.sync();
      }
      expect(recordDataMock).toHaveBeenCalledTimes(MAX_SYNC_ATTEMPTS);
      expect((await store.get(OWNER, "ann-1"))?.pendingOp).toBe("upsert");
      expect(sync.syncErrors.value.get("ann-1")).toBe("boom");
      // A server error is not a refusal, so there's nothing to tell the user.
      expect(sync.refusals.value).toBe(0);

      // Paused: further passes leave it alone rather than hammer the server.
      await sync.sync();
      expect(recordDataMock).toHaveBeenCalledTimes(MAX_SYNC_ATTEMPTS);

      recordDataMock.mockResolvedValue({ success: true } as never);
      window.dispatchEvent(new Event("online"));

      await vi.waitFor(async () =>
        expect((await store.get(OWNER, "ann-1"))?.pendingOp).toBeNull()
      );
      expect(sync.syncErrors.value.size).toBe(0);
    });

    it("counts every refusal, including a second one for the same record", async () => {
      recordDataMock.mockResolvedValue({
        success: false,
        errorCode: "not_authorized",
        errorMessage: "nope",
      } as never);
      const sync = createSync();

      await store.put(pendingUpsert(makeAnnotation("ann-1"), null));
      await sync.sync();
      expect(sync.refusals.value).toBe(1);

      await store.put(
        pendingUpsert(makeAnnotation("ann-1", { html: "<p>again</p>" }), null, {
          updatedAtMs: 10_000,
        })
      );
      await sync.sync();
      expect(sync.refusals.value).toBe(2);
    });

    it("leaves a retryable failure pending while attempts remain", async () => {
      await store.put(pendingUpsert(makeAnnotation("ann-1"), null));
      recordDataMock.mockResolvedValue({
        success: false,
        errorCode: "rate_limit_exceeded",
        errorMessage: "slow down",
      } as never);

      await createSync().sync();

      const row = await store.get(OWNER, "ann-1");
      expect(row?.attempts).toBe(1);
      expect(row?.pendingOp).toBe("upsert");
    });

    it.each(["session_expired", "invalid_key", "user_is_banned"])(
      "keeps the change queued when the session ended (%s)",
      async (errorCode) => {
        await store.put(pendingUpsert(makeAnnotation("ann-1"), null));
        recordDataMock.mockResolvedValue({
          success: false,
          errorCode,
          errorMessage: "session over",
        } as never);

        await createSync().sync();

        // `SessionGuard` spots these with `.then`, so the request *resolves*
        // with the failure rather than rejecting. Treating that as a permanent
        // server rejection cleared `pendingOp` and destroyed the edit — signing
        // back in would never retry it.
        const row = await store.get(OWNER, "ann-1");
        expect(row?.pendingOp).toBe("upsert");
        expect(row?.attempts).toBe(0);
      }
    );

    it("stops the pass when the session ended, leaving later rows queued too", async () => {
      await store.put(
        pendingUpsert(makeAnnotation("ann-1"), null, { updatedAtMs: 1 })
      );
      await store.put(
        pendingUpsert(makeAnnotation("ann-2"), null, { updatedAtMs: 2 })
      );
      recordDataMock.mockResolvedValue({
        success: false,
        errorCode: "session_expired",
      } as never);

      await createSync().sync();

      expect((await store.listPending(OWNER)).map((r) => r.address)).toEqual([
        "ann-1",
        "ann-2",
      ]);
    });

    it("does not revert a newer edit when a failed push records its attempt", async () => {
      const started = pendingUpsert(makeAnnotation("ann-1"), null);
      await store.put(started);

      recordDataMock.mockImplementation(async () => {
        // The user saves again while the failing request is in the air.
        await store.put({
          ...started,
          payload: makeAnnotation("ann-1", { html: "<p>v2</p>" }),
          updatedAtMs: started.updatedAtMs + 1,
        });
        return {
          success: false,
          errorCode: "server_error",
          errorMessage: "boom",
        };
      });

      await createSync().sync();

      // The bookkeeping write is a blind overwrite by key, so spreading the
      // pre-push snapshot would have reverted "v2" back to the older content.
      const row = await store.get(OWNER, "ann-1");
      expect(row?.payload?.data.html).toBe("<p>v2</p>");
      expect(row?.pendingOp).toBe("upsert");
    });
  });

  describe("a save landing during a push", () => {
    it("does not overwrite the newer edit with the content it pushed", async () => {
      const started = pendingUpsert(
        makeAnnotation("ann-1", { html: "<p>v1</p>" }),
        null
      );
      await store.put(started);

      recordDataMock.mockImplementation(async () => {
        // Reproduces the everyday "edit, save, edit again on a slow connection"
        // path: the second save lands while the first push is still in flight.
        await store.put({
          ...started,
          payload: makeAnnotation("ann-1", { html: "<p>v2</p>" }),
          updatedAtMs: started.updatedAtMs + 1,
        });
        return { success: true };
      });

      await createSync().sync();

      const row = await store.get(OWNER, "ann-1");
      expect(row?.payload?.data.html).toBe("<p>v2</p>");
    });

    it("keeps the newer edit queued so it still reaches the server", async () => {
      const started = pendingUpsert(
        makeAnnotation("ann-1", { html: "<p>v1</p>" }),
        null
      );
      await store.put(started);

      let injected = false;
      recordDataMock.mockImplementation(async () => {
        if (!injected) {
          injected = true;
          await store.put({
            ...started,
            payload: makeAnnotation("ann-1", { html: "<p>v2</p>" }),
            updatedAtMs: started.updatedAtMs + 1,
          });
        }
        return { success: true };
      });

      await createSync().sync();

      expect((await store.get(OWNER, "ann-1"))?.pendingOp).toBe("upsert");
    });

    it("rebases the newer edit onto what was just pushed, so it is not a conflict", async () => {
      const pushed = makeAnnotation("ann-1", {
        html: "<p>v1</p>",
        updatedAtMs: 7_000,
      });
      const started = pendingUpsert(pushed, null);
      await store.put(started);

      recordDataMock.mockImplementationOnce(async () => {
        await store.put({
          ...started,
          payload: makeAnnotation("ann-1", { html: "<p>v2</p>" }),
          updatedAtMs: started.updatedAtMs + 1,
        });
        return { success: true };
      });

      await createSync().sync();

      // Leaving the stale base in place would make the next pass read our own
      // push back and report it as somebody else's edit.
      const row = await store.get(OWNER, "ann-1");
      expect(row?.base).toEqual(pushed);
    });

    it("does not leave a readable synced row behind when the account signs out mid-push", async () => {
      await store.put(pendingUpsert(makeAnnotation("ann-1"), null));

      recordDataMock.mockImplementation(async () => {
        // Signing out while the push is in the air. `clearSynced` correctly
        // spares the row because it still looks pending at that moment — so the
        // push completing afterwards must not write a synced, readable copy back
        // for an account that has left a possibly shared device.
        login.userId.value = null;
        return { success: true };
      });

      await createSync().sync();

      expect(await store.get(OWNER, "ann-1")).toBeNull();
    });

    it("keeps an unsent edit made during a push even when the account signs out", async () => {
      const started = pendingUpsert(makeAnnotation("ann-1"), null);
      await store.put(started);

      recordDataMock.mockImplementation(async () => {
        await store.put({
          ...started,
          payload: makeAnnotation("ann-1", { html: "<p>v2</p>" }),
          updatedAtMs: started.updatedAtMs + 1,
        });
        login.userId.value = null;
        return { success: true };
      });

      await createSync().sync();

      // Sign-out keeps unsent writing; only synced rows are dropped.
      const row = await store.get(OWNER, "ann-1");
      expect(row?.payload?.data.html).toBe("<p>v2</p>");
      expect(row?.pendingOp).toBe("upsert");
    });
  });

  describe("scoping and scheduling", () => {
    it("never pushes records written while signed out", async () => {
      const store2 = createInMemoryRecordStore<Annotation>();
      await store2.put({
        ...syncedRow(LOCAL_OWNER, "draft", COLLECTION, makeAnnotation("draft")),
        owner: LOCAL_OWNER,
        key: `${LOCAL_OWNER}/draft`,
        pendingOp: "upsert",
        base: null,
      });
      const signedOut = createLoginMock(null);

      const sync = createRecordSyncManager<Annotation>({
        os,
        login: signedOut,
        store: store2,
        domain: testDomain,
      });
      managers.push(sync);
      await sync.sync();

      expect(recordDataMock).not.toHaveBeenCalled();
    });

    it("stops mid-pass when the account changes", async () => {
      await store.put(
        pendingUpsert(makeAnnotation("ann-1"), null, { updatedAtMs: 1 })
      );
      await store.put(
        pendingUpsert(makeAnnotation("ann-2"), null, { updatedAtMs: 2 })
      );
      // Switch accounts as soon as the first row is looked at.
      getDataMock.mockImplementation(async () => {
        login.userId.value = "someone-else";
        return { success: false, errorCode: "data_not_found" };
      });

      await createSync().sync();

      // The first row's write is allowed (it was checked before the switch);
      // the second must not be, since it belongs to an account that has gone.
      expect(recordDataMock.mock.calls.length).toBeLessThanOrEqual(1);
      expect(recordDataMock.mock.calls.every((call) => call[0] === OWNER)).toBe(
        true
      );
    });

    it("shares one pass between concurrent callers", async () => {
      await store.put(pendingUpsert(makeAnnotation("ann-1"), null));
      const sync = createSync();

      await Promise.all([sync.sync(), sync.sync(), sync.sync()]);

      expect(getDataMock).toHaveBeenCalledTimes(1);
    });

    it("does nothing while offline", async () => {
      await store.put(pendingUpsert(makeAnnotation("ann-1"), null));
      const sync = createSync();
      window.dispatchEvent(new Event("offline"));

      await sync.sync();

      expect(getDataMock).not.toHaveBeenCalled();
      expect(sync.isOnline.value).toBe(false);
    });

    it("syncs when the connection comes back", async () => {
      await store.put(pendingUpsert(makeAnnotation("ann-1"), null));
      const sync = createSync();
      window.dispatchEvent(new Event("offline"));
      window.dispatchEvent(new Event("online"));
      await sync.sync();

      expect(sync.isOnline.value).toBe(true);
      expect(recordDataMock).toHaveBeenCalled();
    });

    it("reports how much is still waiting", async () => {
      await store.put(
        pendingUpsert(makeAnnotation("ann-1"), null, { updatedAtMs: 1 })
      );
      await store.put(
        pendingUpsert(makeAnnotation("ann-2"), null, { updatedAtMs: 2 })
      );
      const sync = createSync();

      await sync.refreshPendingCount();
      expect(sync.pendingCount.value).toBe(2);

      await sync.sync();
      expect(sync.pendingCount.value).toBe(0);
    });

    it("scopes the pending count to one collection", async () => {
      await store.put(pendingUpsert(makeAnnotation("ann-1"), null));
      await store.put(
        pendingUpsert(makeAnnotation("ann-2"), null, { collection: "EXO/3" })
      );
      const sync = createSync();

      await sync.refreshPendingCount();

      // Account-wide, both count - but a collection should only see its own.
      expect(sync.pendingCount.value).toBe(2);
      expect(sync.pendingCountForCollection("GEN/1")).toBe(1);
      expect(sync.pendingCountForCollection("EXO/3")).toBe(1);
      expect(sync.pendingCountForCollection("GEN/2")).toBe(0);
    });

    it("stops listening after dispose", async () => {
      const sync = createSync();
      sync.dispose();

      window.dispatchEvent(new Event("offline"));

      expect(sync.isOnline.value).toBe(true);
    });

    it("does nothing at all when there is no local store", async () => {
      const sync = createRecordSyncManager<Annotation>({
        os,
        login,
        store: null,
        domain: testDomain,
      });
      managers.push(sync);

      await sync.sync();

      expect(getDataMock).not.toHaveBeenCalled();
      expect(sync.pendingCount.value).toBe(0);
    });
  });

  describe("rows migrated from the version-1 schema", () => {
    it("pushes a pending note the server still holds unchanged", async () => {
      const mine = makeAnnotation("ann-1", {
        html: "<p>mine</p>",
        updatedAtMs: 9_000,
      });
      const onServer = makeAnnotation("ann-1", { updatedAtMs: 4_000 });
      await store.put(
        migrateV1Row({
          key: `${OWNER}/ann-1`,
          owner: OWNER,
          annotationId: "ann-1",
          bookId: "GEN",
          chapterNumber: 1,
          annotation: mine,
          deleted: false,
          updatedAtMs: 9_000,
          baseUpdatedAtMs: 4_000,
          baseFingerprint: null,
          pendingOp: "upsert",
          attempts: 0,
        }) as StoredRecord<Annotation>
      );
      serverHas(onServer);

      const sync = createSync();
      await sync.sync();

      expect(recordDataMock).toHaveBeenCalledWith(OWNER, "ann-1", mine, {
        marker: [
          "publicRead:annotations/GEN/1",
          "publicRead:annotations/BSB/GEN/1",
        ],
      });
      expect(sync.conflicts.value).toEqual([]);
    });
  });

  describe("adoption on sign-in", () => {
    async function putSignedOutDraft() {
      await store.put({
        ...syncedRow(LOCAL_OWNER, "draft", COLLECTION, makeAnnotation("draft")),
        owner: LOCAL_OWNER,
        key: `${LOCAL_OWNER}/draft`,
        pendingOp: "upsert",
        base: null,
      });
    }

    function signInWith(
      confirmAdoption?: (owner: string) => Promise<AdoptionChoice>
    ) {
      const signedOut = createLoginMock(null);
      const sync = createRecordSyncManager<Annotation>({
        os,
        login: signedOut,
        store,
        domain: testDomain,
        confirmAdoption,
      });
      managers.push(sync);
      signedOut.userId.value = OWNER;
      return sync;
    }

    it("adopts signed-out drafts and pushes them once the user signs in", async () => {
      await putSignedOutDraft();

      signInWith();
      // Let the adoption effect's async work settle.
      await vi.waitFor(() => expect(recordDataMock).toHaveBeenCalled());

      expect(recordDataMock).toHaveBeenCalledWith(
        OWNER,
        "draft",
        expect.objectContaining({ id: "draft" }),
        expect.anything()
      );
      expect(await store.get(LOCAL_OWNER, "draft")).toBeNull();
    });

    it("asks before adopting and adopts on 'add'", async () => {
      await putSignedOutDraft();
      const confirmAdoption = vi.fn().mockResolvedValue("add" as const);

      const sync = signInWith(confirmAdoption);
      await vi.waitFor(() => expect(recordDataMock).toHaveBeenCalled());

      expect(confirmAdoption).toHaveBeenCalledWith(OWNER);
      expect(await store.get(LOCAL_OWNER, "draft")).toBeNull();
      expect(await store.get(OWNER, "draft")).not.toBeNull();
      // What tells a screen listing everything to read again.
      expect(sync.adoptions.value).toBe(1);
    });

    it("deletes signed-out rows on 'discard' without pushing them", async () => {
      await putSignedOutDraft();

      const sync = signInWith(vi.fn().mockResolvedValue("discard" as const));
      await vi.waitFor(() => expect(sync.adoptions.value).toBe(1));

      expect(await store.get(LOCAL_OWNER, "draft")).toBeNull();
      expect(await store.get(OWNER, "draft")).toBeNull();
      expect(recordDataMock).not.toHaveBeenCalled();
    });

    it("leaves signed-out rows in place on 'keep'", async () => {
      await putSignedOutDraft();
      const confirmAdoption = vi.fn().mockResolvedValue("keep" as const);

      const sync = signInWith(confirmAdoption);
      await vi.waitFor(() => expect(confirmAdoption).toHaveBeenCalled());
      await sync.sync();

      expect(await store.get(LOCAL_OWNER, "draft")).not.toBeNull();
      expect(await store.get(OWNER, "draft")).toBeNull();
      expect(recordDataMock).not.toHaveBeenCalled();
      expect(sync.adoptions.value).toBe(0);
    });

    it("does not ask when nothing was written signed out", async () => {
      const confirmAdoption = vi.fn().mockResolvedValue("add" as const);

      const sync = signInWith(confirmAdoption);
      await sync.sync();

      expect(confirmAdoption).not.toHaveBeenCalled();
    });

    // A screen listing everything rereads on each adoption, so a sign-in that
    // moved nothing must not count as one. A deletion made while signed out
    // is still cleared, which is how this knows the adoption has run.
    it("doesn't count a sign-in with nothing written signed out as an adoption", async () => {
      await store.put(
        pendingRow<Annotation>({
          owner: LOCAL_OWNER,
          address: "gone",
          collection: COLLECTION,
          payload: null,
          base: null,
        })
      );

      const sync = signInWith(vi.fn().mockResolvedValue("add" as const));
      await vi.waitFor(async () =>
        expect(await store.get(LOCAL_OWNER, "gone")).toBeNull()
      );

      expect(sync.adoptions.value).toBe(0);
    });

    it("does nothing with the answer if the user signed out while the prompt was open", async () => {
      await putSignedOutDraft();
      let answer: ((choice: AdoptionChoice) => void) | undefined;
      const confirmAdoption = vi.fn(
        () => new Promise<AdoptionChoice>((resolve) => (answer = resolve))
      );

      const signedOut = createLoginMock(null);
      const sync = createRecordSyncManager<Annotation>({
        os,
        login: signedOut,
        store,
        domain: testDomain,
        confirmAdoption,
      });
      managers.push(sync);
      signedOut.userId.value = OWNER;
      await vi.waitFor(() => expect(answer).toBeDefined());
      signedOut.userId.value = null;
      answer?.("add");
      await sync.sync();

      expect(await store.get(LOCAL_OWNER, "draft")).not.toBeNull();
      expect(await store.get(OWNER, "draft")).toBeNull();
      expect(recordDataMock).not.toHaveBeenCalled();
    });

    it("drops synced rows on sign-out but keeps unsent writing", async () => {
      await store.put(
        syncedRow(OWNER, "synced", COLLECTION, makeAnnotation("synced"))
      );
      await store.put(pendingUpsert(makeAnnotation("unsent"), null));
      const sync = createSync();
      await sync.refreshPendingCount();

      login.userId.value = null;
      await vi.waitFor(async () =>
        expect(await store.get(OWNER, "synced")).toBeNull()
      );

      expect(await store.get(OWNER, "unsent")).not.toBeNull();
      expect(sync.pendingCount.value).toBe(0);
    });
  });

  describe("domain.merge", () => {
    it("merges instead of raising a conflict when the domain can", async () => {
      const base = makeAnnotation("ann-1");
      const theirs = makeAnnotation("ann-1", {
        html: "<p>theirs</p>",
        updatedAtMs: 5_000,
      });
      const mine = makeAnnotation("ann-1", {
        html: "<p>mine</p>",
        updatedAtMs: 9_000,
      });
      await store.put(pendingUpsert(mine, base));
      serverHas(theirs);
      const merge = vi.fn(() =>
        makeAnnotation("ann-1", { html: "<p>merged</p>", updatedAtMs: 9_000 })
      );

      const sync = createSync({ domain: { ...testDomain, merge } });
      await sync.sync();

      expect(merge).toHaveBeenCalledWith(base, mine, theirs);
      expect(recordDataMock).toHaveBeenCalledWith(
        OWNER,
        "ann-1",
        expect.objectContaining({
          data: expect.objectContaining({ html: "<p>merged</p>" }),
        }),
        expect.anything()
      );
      expect(sync.conflicts.value).toEqual([]);
      expect((await store.get(OWNER, "ann-1"))?.pendingOp).toBeNull();
    });

    it("erases the record when merge returns null", async () => {
      const base = makeAnnotation("ann-1");
      await store.put(
        pendingUpsert(makeAnnotation("ann-1", { html: "<p>mine</p>" }), base)
      );
      serverHas(
        makeAnnotation("ann-1", { html: "<p>theirs</p>", updatedAtMs: 5_000 })
      );

      await createSync({ domain: { ...testDomain, merge: () => null } }).sync();

      expect(eraseDataMock).toHaveBeenCalledWith(OWNER, "ann-1");
      expect(await store.get(OWNER, "ann-1")).toBeNull();
    });

    it("still raises a conflict when the domain has no merge", async () => {
      const base = makeAnnotation("ann-1");
      await store.put(
        pendingUpsert(makeAnnotation("ann-1", { html: "<p>mine</p>" }), base)
      );
      serverHas(
        makeAnnotation("ann-1", { html: "<p>theirs</p>", updatedAtMs: 5_000 })
      );

      const sync = createSync();
      await sync.sync();

      expect(sync.conflicts.value).toHaveLength(1);
      expect(recordDataMock).not.toHaveBeenCalled();
    });
  });
});
