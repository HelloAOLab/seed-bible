import { signal, type Signal } from "@preact/signals";
import {
  BACKFILL_DELAY_MS,
  backfillWholeContentMarkers,
  scheduleWholeContentMarkersBackfill,
} from "@packages/seed-bible/seed-bible/managers/wholeContentMarkersBackfill";

const ME = "user-1";

function note(id: string, bookId = "GEN", chapterNumber = 1) {
  return {
    id,
    bookId,
    chapterNumber,
    verseNumber: 1,
    data: { type: "comment", html: "<p>hi</p>", createdAtMs: 1000 },
  };
}

interface StoredItem {
  data: unknown;
  markers: string[];
}

/**
 * The user's own record on the records server: listing it whole returns
 * every item with its markers, reading one returns its current copy, and
 * writing an item replaces its data and markers. `afterListing` runs once
 * the listing has been taken, to change the record behind it.
 */
function ownRecord(items: Record<string, StoredItem>) {
  const record = new Map(Object.entries(items));
  let failingAddress: string | null = null;
  let afterListing: ((record: Map<string, StoredItem>) => void) | null = null;
  const getData = vi.fn(async (_recordName: string, address: string) => {
    const item = record.get(address);
    return item
      ? { success: true, data: item.data, markers: item.markers }
      : {
          success: false,
          errorCode: "data_not_found",
          errorMessage: "Data not found",
        };
  });
  const recordData = vi.fn(
    async (
      _recordName: string,
      address: string,
      data: unknown,
      options: { marker?: string | string[] }
    ) => {
      if (address === failingAddress) {
        return { success: false, errorCode: "server_error" };
      }
      record.set(address, {
        data,
        markers: [options.marker ?? []].flat(),
      });
      return { success: true };
    }
  );
  const listAllData = vi.fn(async () => {
    const listing = {
      success: true,
      items: [...record].map(([address, item]) => ({
        address,
        data: item.data,
        markers: item.markers,
      })),
    };
    afterListing?.(record);
    afterListing = null;
    return listing;
  });
  return {
    os: { listAllData, getData, recordData } as unknown as Parameters<
      typeof backfillWholeContentMarkers
    >[0],
    record,
    recordData,
    failWritesTo: (address: string | null) => {
      failingAddress = address;
    },
    /** Changes the record once it has been listed, as another device might. */
    changeAfterListing: (change: (record: Map<string, StoredItem>) => void) => {
      afterListing = change;
    },
  };
}

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
}

describe("backfillWholeContentMarkers", () => {
  it("adds the whole-Bible markers to notes and highlights saved without them", async () => {
    const server = ownRecord({
      "ann-1": {
        data: note("ann-1"),
        markers: ["publicRead:annotations/GEN/1"],
      },
      "highlights:BSB/JHN/3": {
        data: { highlights: [{ verse: 16, colorId: "green" }] },
        markers: ["publicRead:highlights/BSB"],
      },
    });

    const result = await backfillWholeContentMarkers(
      server.os,
      ME,
      memoryStorage()
    );

    expect(result).toEqual({ updated: 2, failed: 0, skipped: false });
    expect(server.record.get("ann-1")).toEqual({
      data: note("ann-1"),
      markers: ["publicRead:annotations/GEN/1", "publicRead:annotations"],
    });
    expect(server.record.get("highlights:BSB/JHN/3")?.markers).toEqual([
      "publicRead:highlights/BSB",
      "publicRead:highlights",
    ]);
  });

  it("leaves alone what already has the marker, and everything else in the record", async () => {
    const server = ownRecord({
      "ann-1": {
        data: note("ann-1"),
        markers: ["publicRead:annotations/GEN/1", "publicRead:annotations"],
      },
      // A note under another group's marker isn't one of the user's notes.
      "ann-2": {
        data: note("ann-2"),
        markers: ["publicRead:team/GEN/1"],
      },
      bookmarks: { data: { bookmarks: [] }, markers: ["publicRead"] },
    });

    const result = await backfillWholeContentMarkers(
      server.os,
      ME,
      memoryStorage()
    );

    expect(result.updated).toBe(0);
    expect(server.recordData).not.toHaveBeenCalled();
  });

  it("runs once per account on a device", async () => {
    const server = ownRecord({
      "ann-1": {
        data: note("ann-1"),
        markers: ["publicRead:annotations/GEN/1"],
      },
    });
    const storage = memoryStorage();

    await backfillWholeContentMarkers(server.os, ME, storage);
    const again = await backfillWholeContentMarkers(server.os, ME, storage);
    const otherAccount = await backfillWholeContentMarkers(
      server.os,
      "user-2",
      storage
    );

    expect(again.skipped).toBe(true);
    expect(otherAccount.skipped).toBe(false);
  });

  it("tries again next time when a record couldn't be written", async () => {
    const server = ownRecord({
      "ann-1": {
        data: note("ann-1"),
        markers: ["publicRead:annotations/GEN/1"],
      },
      "ann-2": {
        data: note("ann-2", "JHN", 3),
        markers: ["publicRead:annotations/JHN/3"],
      },
    });
    const storage = memoryStorage();
    server.failWritesTo("ann-2");

    const first = await backfillWholeContentMarkers(server.os, ME, storage);
    expect(first).toEqual({ updated: 1, failed: 1, skipped: false });

    server.failWritesTo(null);
    const second = await backfillWholeContentMarkers(server.os, ME, storage);
    expect(second).toEqual({ updated: 1, failed: 0, skipped: false });
    expect(server.record.get("ann-2")?.markers).toContain(
      "publicRead:annotations"
    );
  });

  it("keeps a highlight added to a chapter after the listing", async () => {
    const server = ownRecord({
      "highlights:BSB/JHN/3": {
        data: { highlights: [{ verse: 16, colorId: "green" }] },
        markers: ["publicRead:highlights/BSB"],
      },
    });
    const added = {
      highlights: [
        { verse: 16, colorId: "green" },
        { verse: 17, colorId: "blue" },
      ],
    };
    server.changeAfterListing((record) => {
      record.set("highlights:BSB/JHN/3", {
        data: added,
        markers: ["publicRead:highlights/BSB"],
      });
    });

    const result = await backfillWholeContentMarkers(
      server.os,
      ME,
      memoryStorage()
    );

    expect(result).toEqual({ updated: 1, failed: 0, skipped: false });
    expect(server.record.get("highlights:BSB/JHN/3")).toEqual({
      data: added,
      markers: ["publicRead:highlights/BSB", "publicRead:highlights"],
    });
  });

  it("doesn't bring back a note deleted after the listing", async () => {
    const server = ownRecord({
      "ann-1": {
        data: note("ann-1"),
        markers: ["publicRead:annotations/GEN/1"],
      },
    });
    server.changeAfterListing((record) => record.delete("ann-1"));
    const storage = memoryStorage();

    const result = await backfillWholeContentMarkers(server.os, ME, storage);

    expect(result).toEqual({ updated: 0, failed: 0, skipped: false });
    expect(server.record.has("ann-1")).toBe(false);
    // Nothing failed, so it's done.
    expect(
      (await backfillWholeContentMarkers(server.os, ME, storage)).skipped
    ).toBe(true);
  });

  it("leaves a note alone that was saved with the marker after the listing", async () => {
    const server = ownRecord({
      "ann-1": {
        data: note("ann-1"),
        markers: ["publicRead:annotations/GEN/1"],
      },
    });
    server.changeAfterListing((record) =>
      record.set("ann-1", {
        data: note("ann-1"),
        markers: ["publicRead:annotations/GEN/1", "publicRead:annotations"],
      })
    );

    const result = await backfillWholeContentMarkers(
      server.os,
      ME,
      memoryStorage()
    );

    expect(result.updated).toBe(0);
    expect(server.recordData).not.toHaveBeenCalled();
  });

  it("stops at the first failure and finishes the rest next time", async () => {
    const ids = ["ann-1", "ann-2", "ann-3", "ann-4", "ann-5", "ann-6"];
    const server = ownRecord(
      Object.fromEntries(
        ids.map((id, i) => [
          id,
          {
            data: note(id, "GEN", i + 1),
            markers: [`publicRead:annotations/GEN/${i + 1}`],
          },
        ])
      )
    );
    const storage = memoryStorage();
    server.failWritesTo("ann-1");

    const first = await backfillWholeContentMarkers(server.os, ME, storage);
    expect(first).toEqual({ updated: 3, failed: 1, skipped: false });
    expect(server.recordData).toHaveBeenCalledTimes(4);
    expect(server.record.get("ann-6")?.markers).not.toContain(
      "publicRead:annotations"
    );

    server.failWritesTo(null);
    const second = await backfillWholeContentMarkers(server.os, ME, storage);
    expect(second).toEqual({ updated: 3, failed: 0, skipped: false });
    for (const id of ids) {
      expect(server.record.get(id)?.markers).toContain(
        "publicRead:annotations"
      );
    }
  });

  it("tries again next time when a record couldn't be read back", async () => {
    const server = ownRecord({
      "ann-1": {
        data: note("ann-1"),
        markers: ["publicRead:annotations/GEN/1"],
      },
    });
    const getData = vi.mocked(
      (server.os as unknown as { getData: (...args: unknown[]) => unknown })
        .getData
    );
    getData.mockResolvedValueOnce({
      success: false,
      errorCode: "server_error",
      errorMessage: "Server error",
    });
    const storage = memoryStorage();

    const first = await backfillWholeContentMarkers(server.os, ME, storage);
    expect(first).toEqual({ updated: 0, failed: 1, skipped: false });

    const second = await backfillWholeContentMarkers(server.os, ME, storage);
    expect(second).toEqual({ updated: 1, failed: 0, skipped: false });
  });
});

/** What `safeLocalStorage` does where the browser blocks site data. */
const blockedStorage = { getItem: () => null, setItem: () => {} };

describe("scheduleWholeContentMarkersBackfill", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, "info").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const unmarkedNote = () =>
    ownRecord({
      "ann-1": {
        data: note("ann-1"),
        markers: ["publicRead:annotations/GEN/1"],
      },
    });

  function schedule(
    server: ReturnType<typeof ownRecord>,
    userId: Signal<string | null>,
    storage: ReturnType<typeof memoryStorage> = memoryStorage()
  ) {
    const stop = scheduleWholeContentMarkersBackfill(
      server.os,
      userId,
      storage
    );
    onTestFinished(stop);
    return stop;
  }

  const sweptRecords = (server: ReturnType<typeof ownRecord>) =>
    (server.os.listAllData as ReturnType<typeof vi.fn>).mock.calls.map(
      ([recordName]) => recordName
    );

  it("adds the markers a little after sign-in, not straight away", async () => {
    const server = unmarkedNote();
    schedule(server, signal<string | null>(ME));

    await vi.advanceTimersByTimeAsync(BACKFILL_DELAY_MS - 1);
    expect(sweptRecords(server)).toEqual([]);

    await vi.advanceTimersByTimeAsync(1);
    await vi.waitFor(() =>
      expect(server.record.get("ann-1")?.markers).toContain(
        "publicRead:annotations"
      )
    );
    expect(sweptRecords(server)).toEqual([ME]);
  });

  it("does nothing while signed out", async () => {
    const server = unmarkedNote();
    schedule(server, signal<string | null>(null));

    await vi.advanceTimersByTimeAsync(BACKFILL_DELAY_MS * 2);

    expect(sweptRecords(server)).toEqual([]);
  });

  it("doesn't run for someone who signs out before it starts", async () => {
    const server = unmarkedNote();
    const userId = signal<string | null>(ME);
    schedule(server, userId);

    await vi.advanceTimersByTimeAsync(BACKFILL_DELAY_MS / 2);
    userId.value = null;
    await vi.advanceTimersByTimeAsync(BACKFILL_DELAY_MS * 2);

    expect(sweptRecords(server)).toEqual([]);
  });

  it("runs only for the account signed in when it starts", async () => {
    const server = unmarkedNote();
    const userId = signal<string | null>(ME);
    schedule(server, userId);

    await vi.advanceTimersByTimeAsync(BACKFILL_DELAY_MS / 2);
    userId.value = "user-2";
    await vi.advanceTimersByTimeAsync(BACKFILL_DELAY_MS);

    expect(sweptRecords(server)).toEqual(["user-2"]);
  });

  it("still runs when storage is blocked, and runs again at the next sign-in", async () => {
    const server = unmarkedNote();
    const userId = signal<string | null>(ME);
    schedule(server, userId, blockedStorage);

    await vi.advanceTimersByTimeAsync(BACKFILL_DELAY_MS);
    await vi.waitFor(() =>
      expect(server.record.get("ann-1")?.markers).toContain(
        "publicRead:annotations"
      )
    );

    userId.value = null;
    userId.value = ME;
    await vi.advanceTimersByTimeAsync(BACKFILL_DELAY_MS);

    expect(sweptRecords(server)).toEqual([ME, ME]);
  });

  it("doesn't run again at the next sign-in once it has finished", async () => {
    const server = unmarkedNote();
    const userId = signal<string | null>(ME);
    const storage = memoryStorage();
    schedule(server, userId, storage);

    await vi.advanceTimersByTimeAsync(BACKFILL_DELAY_MS);
    await vi.waitFor(() => expect(sweptRecords(server)).toEqual([ME]));

    userId.value = null;
    userId.value = ME;
    await vi.advanceTimersByTimeAsync(BACKFILL_DELAY_MS);

    expect(sweptRecords(server)).toEqual([ME]);
  });

  it("doesn't start a second pass while one is still running for the account", async () => {
    const server = unmarkedNote();
    const listAllData = server.os.listAllData as ReturnType<typeof vi.fn>;
    const list = listAllData.getMockImplementation() as (
      ...args: unknown[]
    ) => Promise<unknown>;
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    listAllData.mockImplementationOnce(async (...args: unknown[]) => {
      await held;
      return list(...args);
    });
    const userId = signal<string | null>(ME);
    // Blocked storage, so a finished pass isn't remembered and could run again.
    schedule(server, userId, blockedStorage);
    await vi.advanceTimersByTimeAsync(BACKFILL_DELAY_MS);
    expect(sweptRecords(server)).toEqual([ME]);

    // Back in while the first pass is still listing.
    userId.value = null;
    userId.value = ME;
    await vi.advanceTimersByTimeAsync(BACKFILL_DELAY_MS);
    expect(sweptRecords(server)).toEqual([ME]);

    // Once it's done, the next sign-in can run one again.
    release();
    await vi.waitFor(() =>
      expect(server.record.get("ann-1")?.markers).toContain(
        "publicRead:annotations"
      )
    );
    userId.value = null;
    userId.value = ME;
    await vi.advanceTimersByTimeAsync(BACKFILL_DELAY_MS);
    expect(sweptRecords(server)).toEqual([ME, ME]);
  });

  it("stops when told to, even with a pass waiting to start", async () => {
    const server = unmarkedNote();
    const stop = schedule(server, signal<string | null>(ME));

    stop();
    await vi.advanceTimersByTimeAsync(BACKFILL_DELAY_MS * 2);

    expect(sweptRecords(server)).toEqual([]);
  });
});
