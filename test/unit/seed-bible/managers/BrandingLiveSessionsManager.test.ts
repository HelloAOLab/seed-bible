import { signal } from "@preact/signals";
import {
  createBrandingLiveSessionsManager,
  LIVE_NOW_MAX_AGE_MS,
  LIVE_NOW_REFRESH_MS,
  type BrandingLiveSession,
} from "@packages/seed-bible/seed-bible/managers/BrandingLiveSessionsManager";
import { CasualOSManager } from "@packages/seed-bible/seed-bible/managers/OsManager";

const BRANDING = { id: "brand-1", studioId: "studio-1" };

function entry(
  overrides: Partial<BrandingLiveSession> = {}
): BrandingLiveSession {
  return {
    sessionId: "session-a",
    customizationId: "brand-1",
    title: "Sunday service",
    streamUrl: "https://youtube.com/live/abc",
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
  vi.spyOn(os, "eraseData").mockImplementation(async (recordName, address) => {
    const existed = items.delete(key(recordName, address));
    return (
      existed
        ? { success: true }
        : { success: false, errorCode: "data_not_found", errorMessage: "" }
    ) as never;
  });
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
        sessionId: "session-a",
        customizationId: "brand-1",
        title: "Sunday service",
        streamUrl: "https://youtube.com/live/abc",
        startedAt: expect.any(Number),
      },
    ]);
  });

  it("stops showing a session to visitors once it ends, but keeps it in the members' list", async () => {
    const { manager, items } = setup();
    await manager.save(BRANDING, entry());

    await manager.save(BRANDING, entry({ endedAt: 1234 }));

    expect(await manager.listLiveNow("studio-1.brand-1")).toEqual([]);
    expect([...items.values()]).toEqual([
      {
        recordName: "studio-1",
        markers: ["private"],
        data: expect.objectContaining({
          sessionId: "session-a",
          endedAt: 1234,
        }),
      },
    ]);
  });

  it("takes a removed session off the Today screen too", async () => {
    const { manager, items } = setup();
    await manager.save(BRANDING, entry());

    await manager.remove(BRANDING, "session-a");

    expect(items.size).toBe(0);
    expect(await manager.listLiveNow("studio-1.brand-1")).toEqual([]);
  });

  it("shows only this branding's sessions, and not ones started too long ago", async () => {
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
        startedAt: Date.now() - LIVE_NOW_MAX_AGE_MS - 1000,
      })
    );

    const live = await manager.listLiveNow("studio-1.brand-1");
    expect(live.map((session) => session.sessionId)).toEqual(["mine"]);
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

  it("checks for sessions while Today is open, and stops when it closes", async () => {
    vi.useFakeTimers();
    const { manager, listByMarker } = setup();
    const locator = signal<string | null>("studio-1.brand-1");
    const open = signal(false);
    const live = manager.watchLiveNow(locator, open);
    expect(listByMarker).not.toHaveBeenCalled();

    open.value = true;
    await vi.advanceTimersByTimeAsync(0);
    expect(live.value).toEqual([]);

    await manager.save(BRANDING, entry());
    await vi.advanceTimersByTimeAsync(LIVE_NOW_REFRESH_MS);
    expect(live.value.map((session) => session.title)).toEqual([
      "Sunday service",
    ]);

    open.value = false;
    expect(live.value).toEqual([]);
    const calls = listByMarker.mock.calls.length;
    await vi.advanceTimersByTimeAsync(LIVE_NOW_REFRESH_MS * 3);
    expect(listByMarker.mock.calls.length).toBe(calls);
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
});
