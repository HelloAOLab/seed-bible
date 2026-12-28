import { openReadingPlanEditor } from "@packages/seed-bible/seed-bible/components/ReadingPlansPane/ReadingPlansPane";
import { createReadingPlansManager } from "@packages/seed-bible/seed-bible/managers/ReadingPlansManager";
import type { Playlist } from "@packages/seed-bible/seed-bible/managers/PlaylistManager";
import {
  CONTENT_PLAYLIST_DRAFT_MARKER,
  CONTENT_READING_PLAN_DRAFT_MARKER,
  CONTENT_READING_PLAN_DRAFT_METADATA_MARKER,
  PUBLIC_PLAYLIST_MARKER,
  PUBLIC_READING_PLAN_MARKER,
  PUBLIC_READING_PLAN_METADATA_MARKER,
} from "@packages/seed-bible/seed-bible/managers/customContent/schema";
import { signal } from "@preact/signals";
import {
  createApp,
  fakeRecordsServer,
  OWNER,
  waitForCondition,
  type FakeRecordsServer,
} from "./testUtils/customContentApp";

/** Signs in as the owner, creates a Custom Branding and gives it a library. */
async function ownerWithLibrary(server: FakeRecordsServer) {
  const app = createApp(server, { userId: OWNER });
  const created = await app.customizations.create();
  app.customizations.startEditing(created.id);
  await app.customContent.createLibrary();
  await waitForCondition(
    () => app.customContent.collectionsStatus.value === "ready"
  );
  return { ...app, library: app.customContent.recordName.value! };
}

/** The owner's reading plans, talking to the same records server. */
function readingPlansFor(app: ReturnType<typeof createApp>) {
  return createReadingPlansManager(
    app.os,
    { userId: signal(OWNER) } as unknown as Parameters<
      typeof createReadingPlansManager
    >[1],
    {
      tabs: signal([]),
      selectedTabId: signal(null),
    } as unknown as Parameters<typeof createReadingPlansManager>[2],
    {
      currentUrl: signal(new URL("http://localhost/")),
      initialUrl: new URL("http://localhost/"),
      basePath: "",
    } as unknown as Parameters<typeof createReadingPlansManager>[3]
  );
}

function markersAt(
  server: FakeRecordsServer,
  record: string,
  address: string
): string[] | undefined {
  return server.records.get(record)?.get(address)?.markers;
}

/** A playlist as the playlist editor saves it to a library. */
function libraryPlaylist(library: string, draft: boolean): Playlist {
  return {
    id: "playlist_easter",
    recordName: library,
    authorUserId: OWNER,
    title: "Holy Week",
    description: null,
    heroImageUrl: null,
    items: [{ type: "bible-verse", ref: { bookId: "MRK", chapter: 11 } }],
    ...(draft ? { draft: true } : {}),
    createdAtMs: 1,
    updatedAtMs: 1,
  };
}

describe("a content library's playlists and reading plans", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("reading plans", () => {
    it("keeps a new plan as a private draft in the library, then publishes it there", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const plans = readingPlansFor(owner);

      plans.startEditingReadingPlan({ recordName: owner.library });
      plans.updateEditingReadingPlan({ title: "Through Mark" });
      plans.addReadingToEditingPlan({
        type: "bible-verse",
        ref: { bookId: "MRK", chapter: 1 },
      });
      await vi.advanceTimersByTimeAsync(1000);
      const address = plans.editingReadingPlan.value!.plan.address;

      expect(markersAt(server, owner.library, address)).toEqual([
        CONTENT_READING_PLAN_DRAFT_MARKER,
      ]);
      expect(markersAt(server, owner.library, `${address}_metadata`)).toEqual([
        CONTENT_READING_PLAN_DRAFT_METADATA_MARKER,
      ]);
      // Nothing lands in the owner's own record, or in their own plan list.
      expect(server.records.get(OWNER)!.size).toBe(0);
      expect(plans.userReadingPlans.value).toEqual([]);

      await owner.customContent.reloadCollections();
      expect(
        owner.customContent.readingPlans.value.map((p) => [p.title, p.status])
      ).toEqual([["Through Mark", "draft"]]);

      await plans.finishEditingReadingPlan();
      expect(markersAt(server, owner.library, address)).toEqual([
        PUBLIC_READING_PLAN_MARKER,
      ]);
      expect(markersAt(server, owner.library, `${address}_metadata`)).toEqual([
        PUBLIC_READING_PLAN_METADATA_MARKER,
      ]);
      expect(plans.userReadingPlans.value).toEqual([]);
      expect(
        plans.getReadingPlanShareUrl(owner.customContent.readingPlans.value[0]!)
      ).toContain(`/reading-plan/${owner.library}.${address}/`);

      await owner.customContent.reloadCollections();
      expect(owner.customContent.readingPlans.value[0]!.status).toBe(
        "complete"
      );
      vi.useRealTimers();
    });

    it("shares a plan with a link that opens in the library's Custom Branding", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const plans = readingPlansFor(owner);
      const locator = owner.customContent.manifest.value!.customizationLocator;
      plans.startEditingReadingPlan({
        recordName: owner.library,
        customizationLocator: locator,
      });
      plans.updateEditingReadingPlan({ title: "Through Mark" });
      plans.addReadingToEditingPlan({
        type: "bible-verse",
        ref: { bookId: "MRK", chapter: 1 },
      });
      const saved = (await plans.finishEditingReadingPlan())!;
      vi.useRealTimers();

      const url = new URL(plans.getReadingPlanShareUrl(saved));
      expect(url.searchParams.get("customization")).toBe(locator);
      // The list reads it back from what's stored.
      await owner.customContent.reloadCollections();
      expect(
        owner.customContent.readingPlans.value[0]!.customizationLocator
      ).toBe(locator);
    });

    it("gives a playlist saved without its Custom Branding the library's, for its share link", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      await owner.os.recordData(
        owner.library,
        "playlist_easter",
        libraryPlaylist(owner.library, false),
        { marker: PUBLIC_PLAYLIST_MARKER }
      );
      await owner.customContent.reloadCollections();

      expect(owner.customContent.playlists.value[0]!.customizationLocator).toBe(
        owner.customContent.manifest.value!.customizationLocator
      );
    });

    it("takes a published plan back to a private draft, and publishes it again", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const plans = readingPlansFor(owner);
      plans.startEditingReadingPlan({ recordName: owner.library });
      plans.updateEditingReadingPlan({ title: "Psalms of ascent" });
      plans.addReadingToEditingPlan({
        type: "bible-verse",
        ref: { bookId: "PSA", chapter: 120 },
      });
      const { address } = (await plans.finishEditingReadingPlan())!;
      vi.useRealTimers();
      await owner.customContent.reloadCollections();

      await owner.customContent.setReadingPlanPublished(address, false);
      expect(markersAt(server, owner.library, address)).toEqual([
        CONTENT_READING_PLAN_DRAFT_MARKER,
      ]);
      expect(owner.customContent.readingPlans.value[0]!.status).toBe("draft");

      await owner.customContent.setReadingPlanPublished(address, true);
      expect(markersAt(server, owner.library, `${address}_metadata`)).toEqual([
        PUBLIC_READING_PLAN_METADATA_MARKER,
      ]);
      expect(owner.customContent.readingPlans.value[0]!.status).toBe(
        "complete"
      );
    });

    it("won't publish a plan with nothing to read, and leaves it a draft", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const plans = readingPlansFor(owner);
      plans.startEditingReadingPlan({ recordName: owner.library });
      plans.updateEditingReadingPlan({ title: "Not started" });
      await vi.advanceTimersByTimeAsync(1000);
      vi.useRealTimers();
      const address = plans.editingReadingPlan.value!.plan.address;
      await owner.customContent.reloadCollections();

      await expect(
        owner.customContent.setReadingPlanPublished(address, true)
      ).rejects.toMatchObject({ code: "reading_plan_incomplete" });
      expect(markersAt(server, owner.library, address)).toEqual([
        CONTENT_READING_PLAN_DRAFT_MARKER,
      ]);
      expect(owner.customContent.readingPlans.value[0]!.status).toBe("draft");
    });

    it("keeps a once-published plan when its unsaved edits are discarded", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const plans = readingPlansFor(owner);
      plans.startEditingReadingPlan({ recordName: owner.library });
      plans.updateEditingReadingPlan({ title: "Psalms of ascent" });
      plans.addReadingToEditingPlan({
        type: "bible-verse",
        ref: { bookId: "PSA", chapter: 120 },
      });
      const { address } = (await plans.finishEditingReadingPlan())!;
      vi.useRealTimers();
      await owner.customContent.reloadCollections();
      await owner.customContent.setReadingPlanPublished(address, false);

      await openReadingPlanEditor(
        plans,
        owner.customContent.readingPlans.value[0]!
      );
      plans.updateEditingReadingPlan({ title: "Renamed, then thought better" });
      await plans.discardEditingReadingPlan();

      expect(markersAt(server, owner.library, address)).toEqual([
        CONTENT_READING_PLAN_DRAFT_MARKER,
      ]);
      await owner.customContent.reloadCollections();
      expect(
        owner.customContent.readingPlans.value.map((p) => [p.title, p.status])
      ).toEqual([["Psalms of ascent", "draft"]]);
    });

    it("discards a plan that was never published", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const plans = readingPlansFor(owner);
      plans.startEditingReadingPlan({ recordName: owner.library });
      plans.updateEditingReadingPlan({ title: "Not going anywhere" });
      await vi.advanceTimersByTimeAsync(1000);
      vi.useRealTimers();
      const address = plans.editingReadingPlan.value!.plan.address;
      plans.cancelEditingReadingPlan();
      await owner.customContent.reloadCollections();

      await openReadingPlanEditor(
        plans,
        owner.customContent.readingPlans.value[0]!
      );
      await plans.discardEditingReadingPlan();

      expect(server.records.get(owner.library)!.has(address)).toBe(false);
    });

    it("deletes a plan along with its listing", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const plans = readingPlansFor(owner);
      plans.startEditingReadingPlan({ recordName: owner.library });
      plans.updateEditingReadingPlan({ title: "Short-lived" });
      plans.addReadingToEditingPlan({
        type: "bible-verse",
        ref: { bookId: "JHN", chapter: 1 },
      });
      const { address } = (await plans.finishEditingReadingPlan())!;
      vi.useRealTimers();
      await owner.customContent.reloadCollections();

      await owner.customContent.deleteReadingPlan(address);

      const stored = server.records.get(owner.library)!;
      expect(stored.has(address)).toBe(false);
      expect(stored.has(`${address}_metadata`)).toBe(false);
      expect(owner.customContent.readingPlans.value).toEqual([]);
    });

    it("leaves a person's own drafts where and how they always were", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const plans = readingPlansFor(owner);
      plans.startEditingReadingPlan();
      plans.updateEditingReadingPlan({ title: "Mine" });
      await vi.advanceTimersByTimeAsync(1000);
      vi.useRealTimers();
      const address = plans.editingReadingPlan.value!.plan.address;

      expect(markersAt(server, OWNER, address)).toEqual([
        PUBLIC_READING_PLAN_MARKER,
      ]);
      expect(plans.userReadingPlans.value.map((p) => p.address)).toEqual([
        address,
      ]);
    });
  });

  describe("playlists", () => {
    it("lists drafts and published playlists by the marker they're stored under", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      await owner.os.recordData(
        owner.library,
        "playlist_easter",
        libraryPlaylist(owner.library, true),
        { marker: CONTENT_PLAYLIST_DRAFT_MARKER }
      );
      await owner.os.recordData(
        owner.library,
        "playlist_advent",
        { ...libraryPlaylist(owner.library, false), id: "playlist_advent" },
        { marker: PUBLIC_PLAYLIST_MARKER }
      );

      await owner.customContent.reloadCollections();

      expect(
        owner.customContent.playlists.value
          .map((p) => [p.id, p.draft === true])
          .sort()
      ).toEqual([
        ["playlist_advent", false],
        ["playlist_easter", true],
      ]);
    });

    it("publishes a draft so anyone can read it, and unpublishes it back to a private draft", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      await owner.os.recordData(
        owner.library,
        "playlist_easter",
        libraryPlaylist(owner.library, true),
        { marker: CONTENT_PLAYLIST_DRAFT_MARKER }
      );
      await owner.customContent.reloadCollections();

      await owner.customContent.setPlaylistPublished("playlist_easter", true);
      expect(markersAt(server, owner.library, "playlist_easter")).toEqual([
        PUBLIC_PLAYLIST_MARKER,
      ]);
      const stored = server.records.get(owner.library)!.get("playlist_easter")!
        .data as Playlist;
      expect(stored.draft).toBeUndefined();
      expect(owner.customContent.playlists.value[0]!.draft).toBeUndefined();

      await owner.customContent.setPlaylistPublished("playlist_easter", false);
      expect(markersAt(server, owner.library, "playlist_easter")).toEqual([
        CONTENT_PLAYLIST_DRAFT_MARKER,
      ]);
      expect(owner.customContent.playlists.value[0]!.draft).toBe(true);
    });

    it("reports a refused publish and keeps showing the playlist as a draft", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      await owner.os.recordData(
        owner.library,
        "playlist_easter",
        libraryPlaylist(owner.library, true),
        { marker: CONTENT_PLAYLIST_DRAFT_MARKER }
      );
      await owner.customContent.reloadCollections();
      server.failWritesTo.add("playlist_easter");

      await expect(
        owner.customContent.setPlaylistPublished("playlist_easter", true)
      ).rejects.toThrow();
      expect(markersAt(server, owner.library, "playlist_easter")).toEqual([
        CONTENT_PLAYLIST_DRAFT_MARKER,
      ]);
      expect(owner.customContent.playlists.value[0]!.draft).toBe(true);
    });

    it("deletes a playlist", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      await owner.os.recordData(
        owner.library,
        "playlist_easter",
        libraryPlaylist(owner.library, false),
        { marker: PUBLIC_PLAYLIST_MARKER }
      );
      await owner.customContent.reloadCollections();

      await owner.customContent.deletePlaylist("playlist_easter");

      expect(server.records.get(owner.library)!.has("playlist_easter")).toBe(
        false
      );
      expect(owner.customContent.playlists.value).toEqual([]);
    });
  });

  it("shows the list as failed when it can't be read, and loads it on retry", async () => {
    const server = fakeRecordsServer();
    const owner = await ownerWithLibrary(server);
    const listing = vi.mocked(owner.os.listAllDataByMarker);
    const working = listing.getMockImplementation()!;
    listing.mockRejectedValueOnce(new Error("offline"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    await owner.customContent.reloadCollections();
    expect(owner.customContent.collectionsStatus.value).toBe("error");

    listing.mockImplementation(working);
    await owner.customContent.reloadCollections();
    expect(owner.customContent.collectionsStatus.value).toBe("ready");
  });

  it("shows the newest load's list when an older load finishes after it", async () => {
    const server = fakeRecordsServer();
    const owner = await ownerWithLibrary(server);
    const listing = vi.mocked(owner.os.listAllDataByMarker);
    const working = listing.getMockImplementation()!;
    let releaseFirst!: () => void;
    const firstHeld = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    // The first load reads an empty library, then stalls before answering.
    let calls = 0;
    listing.mockImplementation(async (...args) => {
      const result = await working(...args);
      if (calls++ < 4) {
        await firstHeld;
      }
      return result;
    });
    const first = owner.customContent.reloadCollections();
    await waitForCondition(() => calls >= 4);

    await owner.os.recordData(
      owner.library,
      "playlist_easter",
      libraryPlaylist(owner.library, false),
      { marker: PUBLIC_PLAYLIST_MARKER }
    );
    await owner.customContent.reloadCollections();
    expect(owner.customContent.playlists.value.map((p) => p.id)).toEqual([
      "playlist_easter",
    ]);

    releaseFirst();
    await first;
    expect(owner.customContent.playlists.value.map((p) => p.id)).toEqual([
      "playlist_easter",
    ]);
  });

  it("erases the library's playlists and reading plans with the library", async () => {
    const server = fakeRecordsServer();
    const owner = await ownerWithLibrary(server);
    await owner.os.recordData(
      owner.library,
      "playlist_easter",
      libraryPlaylist(owner.library, true),
      { marker: CONTENT_PLAYLIST_DRAFT_MARKER }
    );
    await owner.os.recordData(
      owner.library,
      "plan_1",
      {},
      {
        marker: PUBLIC_READING_PLAN_MARKER,
      }
    );
    await owner.os.recordData(
      owner.library,
      "plan_1_metadata",
      {},
      {
        marker: PUBLIC_READING_PLAN_METADATA_MARKER,
      }
    );

    await owner.customContent.deleteLibrary();

    expect(server.records.get(owner.library)!.size).toBe(0);
  });
});
