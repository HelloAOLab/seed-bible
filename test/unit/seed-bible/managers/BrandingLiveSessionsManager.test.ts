import { signal } from "@preact/signals";
import {
  createBrandingLiveSessionsManager,
  LIVE_NOW_REFRESH_MS,
  LIVE_SESSION_HEARTBEAT_MS,
  LIVE_SESSION_STALE_MS,
  type BrandingLiveSession,
} from "@packages/seed-bible/seed-bible/managers/BrandingLiveSessionsManager";
import { CasualOSManager } from "@packages/seed-bible/seed-bible/managers/OsManager";

const BRANDING = { id: "brand-1", studioId: "studio-1" };

function entry(
  overrides: Partial<BrandingLiveSession> = {}
): BrandingLiveSession {
  const sessionId =
    overrides.sessionId === undefined ? "session-a" : overrides.sessionId;
  return {
    id: sessionId ?? "draft-a",
    customizationId: "brand-1",
    status: "live",
    sessionId,
    title: "Sunday service",
    description: "Reading through John together",
    streamUrl: "https://youtube.com/live/abc",
    thumbnailUrl: "https://files.example/sunday.jpg",
    createdAt: Date.now(),
    updatedAt: Date.now(),
    startedAt: Date.now(),
    startedBy: "user-1",
    startedByName: "Ann",
    endedAt: null,
    ...overrides,
  };
}

/**
 * The manager over CasualOS's records kept in memory, honouring markers the
 * way the server does for a visitor: listing by marker returns only items
 * written with that marker.
 */
function setup() {
  const os = CasualOSManager();
  const items = new Map<
    string,
    { data: unknown; markers: string[]; recordName: string }
  >();
  const key = (recordName: string, address: string) =>
    `${recordName}/${address}`;
  vi.spyOn(os, "recordData").mockImplementation(
    async (recordName, address, data, options) => {
      items.set(key(recordName, address), {
        data,
        markers: [options.marker ?? []].flat(),
        recordName,
      });
      return { success: true } as never;
    }
  );
  vi.spyOn(os, "getData").mockImplementation(
    async (recordName, address) =>
      (items.has(key(recordName, address))
        ? { success: true, data: items.get(key(recordName, address))!.data }
        : {
            success: false,
            errorCode: "data_not_found",
            errorMessage: "",
          }) as never
  );
  vi.spyOn(os, "eraseData").mockImplementation(async (recordName, address) => {
    const existed = items.delete(key(recordName, address));
    return (
      existed
        ? { success: true }
        : { success: false, errorCode: "data_not_found", errorMessage: "" }
    ) as never;
  });
  vi.spyOn(os, "listDataWithPrefix").mockImplementation(
    async (recordName, prefix) =>
      Array.from(items.entries())
        .filter(
          ([itemKey, item]) =>
            item.recordName === recordName &&
            itemKey.startsWith(key(recordName, prefix))
        )
        .map(([address, item]) => ({ address, data: item.data }))
  );
  const listByMarker = vi
    .spyOn(os, "listAllDataByMarker")
    .mockImplementation(async (recordName, marker) => ({
      success: true,
      items: Array.from(items.entries())
        .filter(
          ([, item]) =>
            item.recordName === recordName && item.markers.includes(marker)
        )
        .map(([address, item]) => ({ address, data: item.data })),
    }));
  const manager = createBrandingLiveSessionsManager(os, {
    userId: signal("user-1"),
  });
  return { os, items, manager, listByMarker };
}

describe("BrandingLiveSessionsManager", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("shows a running session to anyone visiting the branding, without who started it", async () => {
    const { manager } = setup();

    await manager.save(BRANDING, entry());

    const live = await manager.listLiveNow("studio-1.brand-1");
    expect(live).toEqual([
      {
        id: "session-a",
        sessionId: "session-a",
        customizationId: "brand-1",
        title: "Sunday service",
        description: "Reading through John together",
        streamUrl: "https://youtube.com/live/abc",
        thumbnailUrl: "https://files.example/sunday.jpg",
        startedAt: expect.any(Number),
        lastSeenAt: expect.any(Number),
      },
    ]);
  });

  it("keeps a draft to members until it is started", async () => {
    const { manager, items } = setup();
    const draft = entry({
      id: "draft-a",
      status: "draft",
      sessionId: null,
      startedAt: null,
      startedBy: null,
      startedByName: null,
    });

    await manager.save(BRANDING, draft);

    expect(await manager.listLiveNow("studio-1.brand-1")).toEqual([]);
    expect(await manager.list(BRANDING)).toEqual([draft]);
    expect([...items.values()].map((item) => item.markers)).toEqual([
      ["private"],
    ]);

    await manager.save(BRANDING, {
      ...draft,
      status: "live",
      sessionId: "session-b",
      startedAt: Date.now(),
    });

    const live = await manager.listLiveNow("studio-1.brand-1");
    expect(live.map((session) => [session.id, session.sessionId])).toEqual([
      ["draft-a", "session-b"],
    ]);
  });

  it("uploads a thumbnail as a file in the branding's record", async () => {
    const { manager, os } = setup();
    const recordFile = vi.spyOn(os, "recordFile").mockResolvedValue({
      success: true,
      url: "https://files.example/t.png",
    } as never);
    const file = new File(["x"], "thumb.png", { type: "image/png" });

    await expect(manager.uploadThumbnail(BRANDING, file)).resolves.toBe(
      "https://files.example/t.png"
    );
    expect(recordFile).toHaveBeenCalledWith(
      "studio-1",
      file,
      expect.objectContaining({ mimeType: "image/png" })
    );
  });

  it("passes on a thumbnail upload that failed", async () => {
    const { manager, os } = setup();
    vi.spyOn(os, "recordFile").mockRejectedValue(new Error("not_authorized"));

    await expect(
      manager.uploadThumbnail(
        BRANDING,
        new File(["x"], "thumb.png", { type: "image/png" })
      )
    ).rejects.toThrow();
  });

  it("stops showing a session to visitors once it ends, but keeps it in the members' list", async () => {
    const { manager, items } = setup();
    await manager.save(BRANDING, entry());

    await manager.save(BRANDING, entry({ status: "ended", endedAt: 1234 }));

    expect(await manager.listLiveNow("studio-1.brand-1")).toEqual([]);
    expect([...items.values()]).toEqual([
      {
        recordName: "studio-1",
        markers: ["private"],
        data: expect.objectContaining({
          sessionId: "session-a",
          status: "ended",
          endedAt: 1234,
        }),
      },
    ]);
  });

  it("changes a running session from what's stored now, on the Today screen too", async () => {
    const { manager } = setup();
    await manager.save(BRANDING, entry({ streamUrl: null }));
    // Another member set a thumbnail after this device last read the list.
    await manager.save(
      BRANDING,
      entry({ streamUrl: null, thumbnailUrl: "https://files.example/new.jpg" })
    );

    const saved = await manager.update(BRANDING, "session-a", (current) => ({
      ...current,
      streamUrl: "https://youtube.com/live/xyz",
    }));

    expect(saved).toMatchObject({
      streamUrl: "https://youtube.com/live/xyz",
      thumbnailUrl: "https://files.example/new.jpg",
    });
    expect(await manager.listLiveNow("studio-1.brand-1")).toEqual([
      expect.objectContaining({
        streamUrl: "https://youtube.com/live/xyz",
        thumbnailUrl: "https://files.example/new.jpg",
      }),
    ]);
  });

  it("changes nothing for a session that's gone, or when told not to", async () => {
    const { manager, items } = setup();
    const apply = vi.fn(() => null);

    await expect(manager.update(BRANDING, "missing", apply)).resolves.toBe(
      null
    );
    expect(apply).not.toHaveBeenCalled();

    await manager.save(BRANDING, entry());
    const before = structuredClone([...items.entries()]);
    await expect(manager.update(BRANDING, "session-a", apply)).resolves.toBe(
      null
    );
    expect([...items.entries()]).toEqual(before);
  });

  it("reads a session saved before it had a description", async () => {
    const { manager, items } = setup();
    const { description: _description, ...older } = entry();
    items.set("studio-1/liveSession/brand-1/session-a", {
      data: older,
      markers: ["private"],
      recordName: "studio-1",
    });

    expect(await manager.list(BRANDING)).toEqual([
      expect.objectContaining({ id: "session-a", description: null }),
    ]);
  });

  it("takes a removed session off the Today screen too", async () => {
    const { manager, items } = setup();
    await manager.save(BRANDING, entry());

    await manager.remove(BRANDING, "session-a");

    expect(items.size).toBe(0);
    expect(await manager.listLiveNow("studio-1.brand-1")).toEqual([]);
  });

  it("shows only this branding's sessions, and not ones nobody has been seen in for a while", async () => {
    const { manager } = setup();
    await manager.save(BRANDING, entry({ sessionId: "mine" }));
    await manager.save(
      { id: "brand-2", studioId: "studio-1" },
      entry({ sessionId: "other-branding", customizationId: "brand-2" })
    );
    await manager.save(
      BRANDING,
      entry({
        sessionId: "forgotten",
        startedAt: Date.now() - LIVE_SESSION_STALE_MS - 1000,
      })
    );
    // Started long ago, but a member's device in it said so just now.
    await manager.save(
      BRANDING,
      entry({
        sessionId: "long-service",
        startedAt: Date.now() - 3 * LIVE_SESSION_STALE_MS,
        lastSeenAt: Date.now(),
      })
    );

    const live = await manager.listLiveNow("studio-1.brand-1");
    expect(live.map((session) => session.sessionId).sort()).toEqual([
      "long-service",
      "mine",
    ]);
  });

  it("doesn't link to a stream that isn't a web address", async () => {
    const { manager, items } = setup();
    await manager.save(BRANDING, entry());
    const stored = items.get("studio-1/liveNow/brand-1/session-a")!;
    stored.data = {
      ...(stored.data as object),
      streamUrl: "javascript:alert(1)",
    };

    const live = await manager.listLiveNow("studio-1.brand-1");
    expect(live).toEqual([expect.objectContaining({ streamUrl: null })]);
  });

  it("keeps an ended session in the list as running when it can't come off the Today screen", async () => {
    const { manager, os, items } = setup();
    await manager.save(BRANDING, entry());
    vi.mocked(os.eraseData).mockResolvedValue({
      success: false,
      errorCode: "server_error",
      errorMessage: "",
    } as never);

    await expect(
      manager.update(BRANDING, "session-a", (current) => ({
        ...current,
        status: "ended",
        endedAt: Date.now(),
      }))
    ).rejects.toMatchObject({ code: "live_now_failed" });

    // Tried a few times before giving up.
    expect(os.eraseData).toHaveBeenCalledTimes(3);
    expect(await manager.list(BRANDING)).toEqual([
      expect.objectContaining({ status: "live" }),
    ]);
    expect(items.has("studio-1/liveNow/brand-1/session-a")).toBe(true);
  });

  it("says when only the Today screen's copy couldn't be written", async () => {
    const { manager, os } = setup();
    vi.mocked(os.recordData)
      .mockResolvedValueOnce({ success: true } as never)
      .mockResolvedValueOnce({
        success: false,
        errorCode: "not_authorized",
        errorMessage: "",
      } as never);

    await expect(manager.save(BRANDING, entry())).rejects.toMatchObject({
      code: "live_now_failed",
    });
  });

  it("checks for sessions while active, and stops, keeping what it saw, while not", async () => {
    vi.useFakeTimers();
    const { manager, listByMarker } = setup();
    const locator = signal<string | null>("studio-1.brand-1");
    const active = signal(false);
    const live = manager.watchLiveNow(locator, active);
    expect(listByMarker).not.toHaveBeenCalled();

    active.value = true;
    await vi.advanceTimersByTimeAsync(0);
    expect(live.value).toEqual([]);

    await manager.save(BRANDING, entry());
    await vi.advanceTimersByTimeAsync(LIVE_NOW_REFRESH_MS);
    expect(live.value.map((session) => session.title)).toEqual([
      "Sunday service",
    ]);

    active.value = false;
    // Still live as far as anyone can tell, so the badge doesn't blink off.
    expect(live.value).toHaveLength(1);
    const calls = listByMarker.mock.calls.length;
    await vi.advanceTimersByTimeAsync(LIVE_NOW_REFRESH_MS * 3);
    expect(listByMarker.mock.calls.length).toBe(calls);
  });

  it("forgets one branding's sessions as soon as another is in use", async () => {
    vi.useFakeTimers();
    const { manager } = setup();
    await manager.save(BRANDING, entry());
    const locator = signal<string | null>("studio-1.brand-1");
    const active = signal(true);
    const watched = manager.watchLiveNow(locator, active);
    await vi.advanceTimersByTimeAsync(0);
    expect(watched.value).toHaveLength(1);

    active.value = false;
    locator.value = "studio-1.brand-2";
    expect(watched.value).toEqual([]);

    locator.value = null;
    expect(watched.value).toEqual([]);
  });

  it("keeps showing what it had when a check fails", async () => {
    vi.useFakeTimers();
    const { manager, listByMarker } = setup();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await manager.save(BRANDING, entry());
    const live = manager.watchLiveNow(signal("studio-1.brand-1"), signal(true));
    await vi.advanceTimersByTimeAsync(0);
    expect(live.value).toHaveLength(1);

    listByMarker.mockRejectedValueOnce(new Error("offline"));
    await vi.advanceTimersByTimeAsync(LIVE_NOW_REFRESH_MS);

    expect(live.value).toHaveLength(1);
  });

  describe("trackSession()", () => {
    /** The session as a member's device in it sees it: running until ended. */
    function track(
      manager: ReturnType<typeof setup>["manager"],
      options: { entryId?: string; onEndFailed?: () => void } = {}
    ) {
      const endedAt = signal<number | null>(null);
      const stop = manager.trackSession({
        customizationLocator: "studio-1.brand-1",
        sessionId: "session-a",
        endedAt,
        ...options,
      });
      return { endedAt, stop };
    }

    it("marks the session ended on any member's device, finding it by the session", async () => {
      const { manager, items } = setup();
      await manager.save(BRANDING, entry({ id: "live_1" }));
      // As after a reload, or on a co-host's device: not told the entry.
      const { endedAt } = track(manager);
      await new Promise((resolve) => setTimeout(resolve, 0));

      endedAt.value = 1234;

      await vi.waitFor(async () =>
        expect(await manager.list(BRANDING)).toEqual([
          expect.objectContaining({
            status: "ended",
            endedAt: 1234,
          }),
        ])
      );
      expect(items.has("studio-1/liveNow/brand-1/live_1")).toBe(false);
      expect(await manager.listLiveNow("studio-1.brand-1")).toEqual([]);
    });

    it("keeps saying the session is running, so it stays on the Today screen past the time limit", async () => {
      vi.useFakeTimers();
      const { manager } = setup();
      await manager.save(BRANDING, entry({ id: "live_1" }));
      track(manager, { entryId: "live_1" });

      await vi.advanceTimersByTimeAsync(LIVE_SESSION_STALE_MS * 2);

      expect(await manager.listLiveNow("studio-1.brand-1")).toEqual([
        expect.objectContaining({ id: "live_1" }),
      ]);
    });

    it("lets a session go from the Today screen once no member's device is in it", async () => {
      vi.useFakeTimers();
      const { manager } = setup();
      await manager.save(BRANDING, entry({ id: "live_1" }));
      const { stop } = track(manager, { entryId: "live_1" });
      await vi.advanceTimersByTimeAsync(LIVE_SESSION_HEARTBEAT_MS);

      stop();
      await vi.advanceTimersByTimeAsync(LIVE_SESSION_STALE_MS + 1000);

      expect(await manager.listLiveNow("studio-1.brand-1")).toEqual([]);
      // Still in the members' list, which says it went quiet.
      expect(await manager.list(BRANDING)).toEqual([
        expect.objectContaining({ status: "live" }),
      ]);
    });

    it("leaves a session another member removed, or started again, alone", async () => {
      const { manager } = setup();
      await manager.save(BRANDING, entry({ id: "live_1" }));
      const { endedAt } = track(manager, { entryId: "live_1" });
      await manager.update(BRANDING, "live_1", (current) => ({
        ...current,
        sessionId: "session-b",
      }));

      endedAt.value = 1234;
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(await manager.list(BRANDING)).toEqual([
        expect.objectContaining({ status: "live", sessionId: "session-b" }),
      ]);
    });

    it("does nothing for someone who can't see the branding's list", async () => {
      const { manager, os } = setup();
      await manager.save(BRANDING, entry({ id: "live_1" }));
      vi.mocked(os.listDataWithPrefix).mockRejectedValue(
        new Error("not_authorized")
      );
      vi.mocked(os.recordData).mockClear();
      const { endedAt } = track(manager);
      await new Promise((resolve) => setTimeout(resolve, 0));

      endedAt.value = 1234;
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(os.recordData).not.toHaveBeenCalled();
    });

    it("says when an ended session may still be on the Today screen", async () => {
      const { manager, os } = setup();
      await manager.save(BRANDING, entry({ id: "live_1" }));
      vi.mocked(os.eraseData).mockResolvedValue({
        success: false,
        errorCode: "server_error",
        errorMessage: "",
      } as never);
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const onEndFailed = vi.fn();
      const { endedAt } = track(manager, { entryId: "live_1", onEndFailed });

      endedAt.value = 1234;

      await vi.waitFor(() => expect(onEndFailed).toHaveBeenCalled());
    });
  });
});
