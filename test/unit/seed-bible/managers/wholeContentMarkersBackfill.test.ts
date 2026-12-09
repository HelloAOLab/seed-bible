import { backfillWholeContentMarkers } from "@packages/seed-bible/seed-bible/managers/wholeContentMarkersBackfill";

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
 * every item with its markers, and writing an item replaces its markers.
 */
function ownRecord(items: Record<string, StoredItem>) {
  const record = new Map(Object.entries(items));
  let failingAddress: string | null = null;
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
  const listAllData = vi.fn(async () => ({
    success: true,
    items: [...record].map(([address, item]) => ({
      address,
      data: item.data,
      markers: item.markers,
    })),
  }));
  return {
    os: { listAllData, recordData } as unknown as Parameters<
      typeof backfillWholeContentMarkers
    >[0],
    record,
    recordData,
    failWritesTo: (address: string | null) => {
      failingAddress = address;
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
});
