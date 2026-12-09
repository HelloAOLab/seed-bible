import { effect, signal } from "@preact/signals";
import {
  createFriendContentManager,
  type CreateFriendContentManagerOptions,
} from "@packages/seed-bible/seed-bible/managers/FriendContentManager";
import { createFriendReadLimiter } from "@packages/seed-bible/seed-bible/managers/friendContentFreshness";
import type { FriendNotesSource } from "@packages/seed-bible/seed-bible/managers/friendContentMarkers";
import type { Annotation } from "@packages/seed-bible/seed-bible/managers/AnnotationsManager";

const ADA = "ada";

function note(
  id: string,
  bookId: string,
  chapterNumber: number,
  createdAtMs: number
): Annotation {
  return {
    id,
    bookId,
    chapterNumber,
    verseNumber: 1,
    data: { type: "comment", html: `<p>${id}</p>`, createdAtMs },
  } as unknown as Annotation;
}

interface FriendRecord {
  /** Notes, with the markers each was saved under. */
  notes?: { note: Annotation; markers: string[] }[];
  /** Highlight records by address, with their markers. */
  highlights?: { address: string; data: unknown; markers: string[] }[];
}

/**
 * The records server, holding each user's record. Lists by marker the way
 * the server does: an exact match on any of an item's markers.
 */
function fakeRecords(records: Record<string, FriendRecord>) {
  let failing = false;
  let running = 0;
  let mostAtOnce = 0;
  const listings: string[] = [];
  let hold: Promise<void> | null = null;
  const listAllDataByMarker = vi.fn(
    async (recordName: string, marker: string, onPage?: () => void) => {
      listings.push(marker);
      running++;
      mostAtOnce = Math.max(mostAtOnce, running);
      try {
        await Promise.resolve();
        if (hold) await hold;
        if (failing) {
          throw new Error("Error listing data: server_error");
        }
        onPage?.();
        const record = records[recordName] ?? {};
        const items = [
          ...(record.notes ?? []).map(({ note: n, markers }) => ({
            address: n.id,
            data: n,
            markers,
          })),
          ...(record.highlights ?? []),
        ].filter((item) => item.markers.includes(marker));
        return {
          success: true,
          items: items.map(({ address, data }) => ({ address, data })),
        };
      } finally {
        running--;
      }
    }
  );
  return {
    os: { listAllDataByMarker },
    listings,
    mostAtOnce: () => mostAtOnce,
    fail: (value: boolean) => {
      failing = value;
    },
    /** Holds every listing until the returned release is called. */
    holdListings: () => {
      let release = () => {};
      hold = new Promise<void>((resolve) => {
        release = () => {
          hold = null;
          resolve();
        };
      });
      return release;
    },
  };
}

const BOOKS = [
  { id: "GEN", numberOfChapters: 3 },
  { id: "JHN", numberOfChapters: 2 },
];

function createManager(
  server: ReturnType<typeof fakeRecords>,
  options: {
    source?: FriendNotesSource;
    friendIds?: string[];
    maxConcurrentReads?: number;
  } = {}
) {
  const friendIds = signal<readonly string[]>(options.friendIds ?? [ADA]);
  const manager = createFriendContentManager({
    os: server.os as unknown as CreateFriendContentManagerOptions["os"],
    friendIds,
    friendsLoaded: signal(true),
    friendReads: createFriendReadLimiter(options.maxConcurrentReads),
    bibleData: {
      getTranslationBooks: vi.fn(async () => ({ books: BOOKS })),
      getCachedTranslationBookChapter: vi.fn(() => undefined),
      getTranslationBookChapter: vi.fn(),
    } as unknown as CreateFriendContentManagerOptions["bibleData"],
    source: () => options.source ?? "whole-marker",
    chapterListTranslation: () => "BSB",
    highlightTranslations: () => ["BSB", "KJV"],
  });
  onTestFinished(() => manager.dispose());
  return { manager, friendIds };
}

/** Shows a friend's content the way a screen does, until the test ends. */
function show(content: { annotations: { value: unknown } }) {
  const stop = effect(() => {
    void content.annotations.value;
  });
  onTestFinished(stop);
  return stop;
}

const adaRecord: FriendRecord = {
  notes: [
    {
      note: note("older", "GEN", 1, 1000),
      markers: ["publicRead:annotations/GEN/1", "publicRead:annotations"],
    },
    {
      note: note("newer", "JHN", 2, 2000),
      markers: ["publicRead:annotations/JHN/2", "publicRead:annotations"],
    },
  ],
  highlights: [
    {
      address: "highlights:BSB/GEN/1",
      data: { highlights: [{ verse: 3, colorId: "green" }] },
      markers: ["publicRead:highlights/BSB", "publicRead:highlights"],
    },
  ],
};

describe("FriendContentManager", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  describe("reading by the whole-Bible markers", () => {
    it("finds a friend's notes, newest first, and highlights in two listings", async () => {
      const server = fakeRecords({ [ADA]: adaRecord });
      const { manager } = createManager(server);
      const content = manager.getFriendContent(ADA);
      show(content);

      await vi.waitFor(() => expect(content.status.value).toBe("ready"));
      expect(content.annotations.value.map((a) => a.id)).toEqual([
        "newer",
        "older",
      ]);
      expect(content.highlights.value).toEqual([
        {
          translationId: "BSB",
          bookId: "GEN",
          chapterNumber: 1,
          highlight: { verse: 3, colorId: "green" },
        },
      ]);
      expect(server.listings.sort()).toEqual([
        "publicRead:annotations",
        "publicRead:highlights",
      ]);
    });

    it("misses notes saved before the markers existed, which only have their chapter's", async () => {
      const server = fakeRecords({
        [ADA]: {
          notes: [
            {
              note: note("old", "GEN", 1, 1000),
              markers: ["publicRead:annotations/GEN/1"],
            },
          ],
        },
      });
      const { manager } = createManager(server);
      const content = manager.getFriendContent(ADA);
      show(content);

      await vi.waitFor(() => expect(content.status.value).toBe("ready"));
      expect(content.annotations.value).toEqual([]);
    });

    it("is ready and empty for a friend with no notes or highlights", async () => {
      const server = fakeRecords({});
      const { manager } = createManager(server);
      const content = manager.getFriendContent(ADA);
      show(content);

      await vi.waitFor(() => expect(content.status.value).toBe("ready"));
      expect(content.annotations.value).toEqual([]);
      expect(content.highlights.value).toEqual([]);
    });

    it("reports a failed read, and reads again when asked", async () => {
      const server = fakeRecords({ [ADA]: adaRecord });
      server.fail(true);
      const { manager } = createManager(server);
      const content = manager.getFriendContent(ADA);
      show(content);

      await vi.waitFor(() => expect(content.status.value).toBe("error"));
      expect(content.annotations.value).toEqual([]);

      server.fail(false);
      content.retry();
      expect(content.status.value).toBe("loading");
      await vi.waitFor(() => expect(content.status.value).toBe("ready"));
      expect(content.annotations.value).toHaveLength(2);
    });

    it("keeps what's shown when a later re-read fails", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      const server = fakeRecords({ [ADA]: adaRecord });
      const { manager } = createManager(server);
      const content = manager.getFriendContent(ADA);
      const stop = show(content);
      await vi.waitFor(() => expect(content.status.value).toBe("ready"));

      stop();
      vi.setSystemTime(Date.now() + 31_000);
      server.fail(true);
      const reads = server.listings.length;
      show(content);
      await vi.waitFor(() =>
        expect(server.listings.length).toBeGreaterThan(reads)
      );
      await Promise.resolve();

      expect(content.status.value).toBe("ready");
      expect(content.annotations.value).toHaveLength(2);
    });

    it("reads again when it comes back on screen, but not within 30 seconds", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      const server = fakeRecords({ [ADA]: adaRecord });
      const { manager } = createManager(server);
      const content = manager.getFriendContent(ADA);
      let stop = show(content);
      await vi.waitFor(() => expect(content.status.value).toBe("ready"));
      const firstReads = server.listings.length;

      stop();
      vi.setSystemTime(Date.now() + 10_000);
      stop = show(content);
      await Promise.resolve();
      await Promise.resolve();
      expect(server.listings).toHaveLength(firstReads);

      stop();
      vi.setSystemTime(Date.now() + 30_000);
      show(content);
      await vi.waitFor(() =>
        expect(server.listings).toHaveLength(firstReads * 2)
      );
    });

    it("drops a friend's content once they're removed", async () => {
      const server = fakeRecords({ [ADA]: adaRecord });
      const { manager, friendIds } = createManager(server);
      const content = manager.getFriendContent(ADA);
      show(content);
      await vi.waitFor(() => expect(content.annotations.value).toHaveLength(2));

      friendIds.value = [];
      expect(content.annotations.value).toEqual([]);
      expect(content.highlights.value).toEqual([]);
    });

    it("ignores a read that lands after the friend was removed", async () => {
      const server = fakeRecords({ [ADA]: adaRecord });
      const release = server.holdListings();
      const { manager, friendIds } = createManager(server);
      const content = manager.getFriendContent(ADA);
      show(content);
      await vi.waitFor(() => expect(server.listings.length).toBeGreaterThan(0));

      friendIds.value = [];
      release();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(content.annotations.value).toEqual([]);
    });

    it("doesn't read until the content is on screen", async () => {
      const server = fakeRecords({ [ADA]: adaRecord });
      const { manager } = createManager(server);
      manager.getFriendContent(ADA);
      await Promise.resolve();
      expect(server.listings).toEqual([]);
    });
  });

  describe("reading chapter by chapter", () => {
    it("lists every chapter's notes and each known translation's highlights", async () => {
      const server = fakeRecords({ [ADA]: adaRecord });
      const { manager } = createManager(server, { source: "per-chapter" });
      const content = manager.getFriendContent(ADA);
      show(content);

      await vi.waitFor(() => expect(content.status.value).toBe("ready"));
      expect(server.listings.sort()).toEqual([
        "publicRead:annotations/GEN/1",
        "publicRead:annotations/GEN/2",
        "publicRead:annotations/GEN/3",
        "publicRead:annotations/JHN/1",
        "publicRead:annotations/JHN/2",
        "publicRead:highlights/BSB",
        "publicRead:highlights/KJV",
      ]);
      expect(content.annotations.value.map((a) => a.id)).toEqual([
        "newer",
        "older",
      ]);
      expect(content.highlights.value).toHaveLength(1);
      expect(content.progress.value).toBeNull();
    });

    it("finds notes saved before the whole-Bible markers existed", async () => {
      const server = fakeRecords({
        [ADA]: {
          notes: [
            {
              note: note("old", "GEN", 1, 1000),
              markers: ["publicRead:annotations/GEN/1"],
            },
          ],
        },
      });
      const { manager } = createManager(server, { source: "per-chapter" });
      const content = manager.getFriendContent(ADA);
      show(content);

      await vi.waitFor(() => expect(content.status.value).toBe("ready"));
      expect(content.annotations.value.map((a) => a.id)).toEqual(["old"]);
    });

    it("never runs more reads at once than the shared limit allows", async () => {
      const server = fakeRecords({ [ADA]: adaRecord });
      const { manager } = createManager(server, {
        source: "per-chapter",
        maxConcurrentReads: 2,
      });
      const content = manager.getFriendContent(ADA);
      show(content);

      await vi.waitFor(() => expect(content.status.value).toBe("ready"));
      expect(server.listings).toHaveLength(7);
      expect(server.mostAtOnce()).toBeLessThanOrEqual(2);
    });

    it("shows how far it has got while it reads", async () => {
      const server = fakeRecords({ [ADA]: adaRecord });
      const release = server.holdListings();
      const { manager } = createManager(server, {
        source: "per-chapter",
        maxConcurrentReads: 1,
      });
      const content = manager.getFriendContent(ADA);
      show(content);

      await vi.waitFor(() =>
        expect(content.progress.value).toEqual({ done: 0, total: 7 })
      );
      release();
      await vi.waitFor(() => expect(content.status.value).toBe("ready"));
      expect(content.progress.value).toBeNull();
    });
  });

  describe("with notes and highlights switched off", () => {
    it("reads nothing and has nothing to show", async () => {
      const server = fakeRecords({ [ADA]: adaRecord });
      const { manager } = createManager(server, { source: "off" });
      const content = manager.getFriendContent(ADA);
      show(content);

      await vi.waitFor(() => expect(content.status.value).toBe("ready"));
      expect(server.listings).toEqual([]);
      expect(content.annotations.value).toEqual([]);
    });
  });
});
