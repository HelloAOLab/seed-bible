// @vitest-environment jsdom
import {
  chapterHighlightsSchema,
  createHighlightsManager,
  highlightContainsVerse,
  highlightsSyncDomain,
  mergeChapterHighlights,
  parseChapterHighlightsAddress,
  type ChapterHighlight,
  type ChapterHighlights,
} from "@packages/seed-bible/seed-bible/managers/HighlightsManager";
import type { LoginManager } from "@packages/seed-bible/seed-bible/managers/LoginManager";
import {
  createInMemoryRecordStore,
  LOCAL_OWNER,
  pendingRow,
  syncedRow,
  type OfflineRecordStore,
} from "@packages/seed-bible/seed-bible/managers/OfflineRecordStore";
import { CasualOSManager } from "@packages/seed-bible/seed-bible/managers/OsManager";
import { effect, signal } from "@preact/signals";
import { stubPageVisibility } from "../testUtils/pageVisibility";
import type { Mock, Mocked } from "vitest";

describe("HighlightsManager", () => {
  let getDataMock: Mock;
  let recordDataMock: Mock;
  let warnSpy: Mock;
  let login: Mocked<LoginManager>;
  let os: CasualOSManager;
  let store: OfflineRecordStore<ChapterHighlights>;

  const createManager = () => createHighlightsManager(os, login, { store });

  // A zero-delay timer runs only once the whole microtask queue has drained,
  // however many awaits deep the store-then-server load chain is.
  const flushPromises = () =>
    new Promise<void>((resolve) => setTimeout(resolve, 0));

  const createDeferred = <T>() => {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((r) => {
      resolve = r;
    });
    return { promise, resolve };
  };

  beforeEach(() => {
    store = createInMemoryRecordStore<ChapterHighlights>();
    os = CasualOSManager();
    getDataMock = vi.spyOn(os, "getData").mockResolvedValue({
      success: false,
      errorCode: "data_not_found",
      errorMessage: "Data not found",
    });
    recordDataMock = vi
      .spyOn(os, "recordData")
      .mockResolvedValue({ success: true } as never);
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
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
    warnSpy.mockRestore();
  });

  it("getChapterHighlights() returns empty highlights when signed out with nothing saved on the device", async () => {
    login.userId.value = null;
    const manager = createManager();

    const result = manager.getChapterHighlights("BSB", "GEN", 1);

    expect(result.value).toEqual({ highlights: [] });
    expect(getDataMock).not.toHaveBeenCalled();
  });

  it("getChapterHighlights() loads chapter highlights from the user record", async () => {
    getDataMock.mockResolvedValue({
      success: true,
      data: {
        highlights: [
          { colorId: "color-1", verse: 3 },
          { colorId: "color-2", verse: [5, 7] },
        ],
      },
    });
    const manager = createManager();

    const result = manager.getChapterHighlights("BSB", "GEN", 1);
    await flushPromises();

    expect(getDataMock).toHaveBeenCalledWith("user-1", "highlights:BSB/GEN/1");
    expect(result.value).toEqual({
      highlights: [
        { colorId: "color-1", verse: 3 },
        { colorId: "color-2", verse: [5, 7] },
      ],
    });
  });

  it("getChapterHighlights() normalizes overlapping stored highlights", async () => {
    getDataMock.mockResolvedValue({
      success: true,
      data: {
        highlights: [
          { colorId: "color-4", verse: [1, 4] },
          { colorId: "color-5", verse: [3, 5] },
        ],
      },
    });
    const manager = createManager();

    const result = manager.getChapterHighlights("BSB", "GEN", 1);
    await flushPromises();

    expect(result.value).toEqual({
      highlights: [
        { colorId: "color-4", verse: [1, 2] },
        { colorId: "color-5", verse: [3, 5] },
      ],
    });
  });

  it("getChapterHighlights() caches highlights to avoid repeated network calls", async () => {
    getDataMock.mockResolvedValue({
      success: true,
      data: {
        highlights: [{ colorId: "color-1", verse: 3 }],
      },
    });
    const manager = createManager();

    // First call fetches from network
    manager.getChapterHighlights("BSB", "GEN", 1);
    await flushPromises();
    expect(getDataMock).toHaveBeenCalledTimes(1);

    // Second call returns cached result without calling os.getData
    manager.getChapterHighlights("BSB", "GEN", 1);
    await flushPromises();
    expect(getDataMock).toHaveBeenCalledTimes(1);

    // Different chapter makes a new network call
    manager.getChapterHighlights("BSB", "GEN", 2);
    await flushPromises();
    expect(getDataMock).toHaveBeenCalledTimes(2);
  });

  it("getChapterHighlights() reads empty for a chapter with nothing stored yet", async () => {
    // The default mock in beforeEach answers `data_not_found`, which is what
    // the server returns for any chapter the user has never highlighted.
    const manager = createManager();

    const view = manager.getChapterHighlights("BSB", "GEN", 1);
    await flushPromises();

    expect(getDataMock).toHaveBeenCalledWith("user-1", "highlights:BSB/GEN/1");
    expect(view.value).toEqual({ highlights: [] });

    // "Nothing stored" is an answer, so re-reading must not ask again.
    manager.getChapterHighlights("BSB", "GEN", 1);
    await flushPromises();
    expect(getDataMock).toHaveBeenCalledTimes(1);
  });

  it("getChapterHighlights() shares one request between callers that arrive before it answers", async () => {
    const load = createDeferred<{
      success: boolean;
      data: { highlights: { colorId: string; verse: number }[] };
    }>();
    getDataMock.mockReturnValue(load.promise);
    const manager = createManager();

    // Both callers arrive while the request is still on the wire, the way a
    // reader skimming chapters revisits one that is mid-load.
    const first = manager.getChapterHighlights("BSB", "GEN", 1);
    const second = manager.getChapterHighlights("BSB", "GEN", 1);
    await flushPromises();

    expect(getDataMock).toHaveBeenCalledTimes(1);
    // BibleReadingManager reassigns this signal on every navigation, so the
    // same chapter has to keep handing back the same signal.
    expect(second).toBe(first);

    load.resolve({
      success: true,
      data: { highlights: [{ colorId: "color-1", verse: 3 }] },
    });
    await flushPromises();

    expect(first.value).toEqual({
      highlights: [{ colorId: "color-1", verse: 3 }],
    });
  });

  it("getChapterHighlights() returns empty highlights when stored data is invalid", async () => {
    getDataMock.mockResolvedValue({
      success: true,
      data: { highlights: [{ colorId: "#fff" }] },
    });
    const manager = createManager();

    const result = manager.getChapterHighlights("BSB", "GEN", 1);
    await flushPromises();

    expect(result.value).toEqual({ highlights: [] });
    expect(warnSpy).toHaveBeenCalled();
  });

  it("saveChapterHighlights() stores highlights at the chapter address", async () => {
    const manager = createManager();

    await manager.saveChapterHighlights("BSB", "GEN", 1, [
      { colorId: "color-1", verse: 1 },
      { colorId: "color-3", verse: [2, 4] },
    ]);
    await manager.sync.sync();

    expect(recordDataMock).toHaveBeenCalledWith(
      "user-1",
      "highlights:BSB/GEN/1",
      {
        highlights: [
          { colorId: "color-1", verse: 1 },
          { colorId: "color-3", verse: [2, 4] },
        ],
      },
      {
        marker: ["publicRead:highlights/BSB", "publicRead:highlights"],
      }
    );
  });

  it("saveChapterHighlights() saves to the device when signed out, without prompting", async () => {
    login.userId.value = null;
    const manager = createManager();

    await manager.saveChapterHighlights("BSB", "GEN", 1, [
      { colorId: "color-1", verse: 1 },
    ]);

    expect(login.login).not.toHaveBeenCalled();
    expect(recordDataMock).not.toHaveBeenCalled();
    expect(
      (await store.get(LOCAL_OWNER, "highlights:BSB/GEN/1"))?.payload
    ).toEqual({ highlights: [{ colorId: "color-1", verse: 1 }] });
  });

  it("saveChapterHighlights() warns and does not save when signed out with no local storage", async () => {
    login.userId.value = null;
    const manager = createHighlightsManager(os, login, { store: null });

    await manager.saveChapterHighlights("BSB", "GEN", 1, [
      { colorId: "color-1", verse: 1 },
    ]);

    expect(login.login).not.toHaveBeenCalled();
    expect(recordDataMock).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(
      "Unable to save highlights: signed out with no local storage."
    );
  });

  it("saveChapterHighlights() stores normalized highlights without overlap", async () => {
    const manager = createManager();

    await manager.saveChapterHighlights("BSB", "GEN", 1, [
      { colorId: "color-4", verse: [1, 4] },
      { colorId: "color-5", verse: [3, 5] },
    ]);
    await manager.sync.sync();

    expect(recordDataMock).toHaveBeenCalledWith(
      "user-1",
      "highlights:BSB/GEN/1",
      {
        highlights: [
          { colorId: "color-4", verse: [1, 2] },
          { colorId: "color-5", verse: [3, 5] },
        ],
      },
      {
        marker: ["publicRead:highlights/BSB", "publicRead:highlights"],
      }
    );
  });

  it("saveChapterHighlights() updates the cache with saved highlights", async () => {
    getDataMock.mockResolvedValue({
      success: true,
      data: {
        highlights: [{ colorId: "color-1", verse: 3 }],
      },
    });
    const manager = createManager();

    // Load and cache initial highlights
    const initial = manager.getChapterHighlights("BSB", "GEN", 1);
    await flushPromises();
    expect(initial.value).toEqual({
      highlights: [{ colorId: "color-1", verse: 3 }],
    });
    expect(getDataMock).toHaveBeenCalledTimes(1);

    // Save new highlights
    await manager.saveChapterHighlights("BSB", "GEN", 1, [
      { colorId: "color-2", verse: [5, 7] },
    ]);
    await manager.sync.sync();
    expect(recordDataMock).toHaveBeenCalledTimes(1);
    const readsSoFar = getDataMock.mock.calls.length;

    // Subsequent getChapterHighlights call should return cached (saved) highlights without another network call
    const updated = manager.getChapterHighlights("BSB", "GEN", 1);
    await flushPromises();
    expect(updated.value).toEqual({
      highlights: [{ colorId: "color-2", verse: [5, 7] }],
    });
    expect(getDataMock).toHaveBeenCalledTimes(readsSoFar);
  });

  it("saveChapterHighlights() updates local signal before persistence resolves", async () => {
    const manager = createManager();
    const chapterHighlights = manager.getChapterHighlights("BSB", "GEN", 1);

    const savePromise = manager.saveChapterHighlights("BSB", "GEN", 1, [
      { colorId: "color-9", verse: [2, 4] },
    ]);

    // Read before the save resolves: the highlight has to be on screen the
    // moment it is made, not once storage has caught up.
    expect(chapterHighlights.value).toEqual({
      highlights: [{ colorId: "color-9", verse: [2, 4] }],
    });

    await savePromise;
  });

  it("saveChapterHighlights() is not reverted by a load that was already in flight", async () => {
    const pendingLoad = createDeferred<{
      success: boolean;
      data: { highlights: { colorId: string; verse: number }[] };
    }>();
    getDataMock.mockReturnValue(pendingLoad.promise);
    const manager = createManager();

    // Arriving at the chapter starts a load that hasn't come back yet.
    const view = manager.getChapterHighlights("BSB", "GEN", 1);
    await flushPromises();

    // Offline, so nothing is pushed while this runs: the question here is
    // what the load does to the save, not what the server does.
    window.dispatchEvent(new Event("offline"));
    await manager.saveChapterHighlights("BSB", "GEN", 1, [
      { colorId: "color-9", verse: [2, 4] },
    ]);
    expect(view.value).toEqual({
      highlights: [{ colorId: "color-9", verse: [2, 4] }],
    });

    // The load finally answers, with what the server held before the save.
    pendingLoad.resolve({
      success: true,
      data: { highlights: [{ colorId: "stale-color", verse: 8 }] },
    });
    await flushPromises();

    expect(view.value).toEqual({
      highlights: [{ colorId: "color-9", verse: [2, 4] }],
    });
  });

  it("highlightVerse() adds or overrides overlapping highlights", async () => {
    getDataMock.mockResolvedValue({
      success: true,
      data: {
        highlights: [
          { colorId: "color-6", verse: [1, 3] },
          { colorId: "color-6", verse: [5, 7] },
        ],
      },
    });
    const manager = createManager();

    await manager.highlightVerse("BSB", "GEN", 1, {
      colorId: "color-5",
      verse: [3, 6],
    });
    await manager.sync.sync();

    expect(recordDataMock).toHaveBeenCalledWith(
      "user-1",
      "highlights:BSB/GEN/1",
      {
        highlights: [
          { colorId: "color-6", verse: [1, 2] },
          { colorId: "color-5", verse: [3, 6] },
          { colorId: "color-6", verse: 7 },
        ],
      },
      {
        marker: ["publicRead:highlights/BSB", "publicRead:highlights"],
      }
    );
  });

  it("highlightVerse() merges adjacent highlights with identical styling", async () => {
    getDataMock.mockResolvedValue({
      success: true,
      data: {
        highlights: [{ colorId: "color-6", verse: [1, 2] }],
      },
    });
    const manager = createManager();

    await manager.highlightVerse("BSB", "GEN", 1, {
      colorId: "color-6",
      verse: [3, 4],
    });
    await manager.sync.sync();

    expect(recordDataMock).toHaveBeenCalledWith(
      "user-1",
      "highlights:BSB/GEN/1",
      {
        highlights: [{ colorId: "color-6", verse: [1, 4] }],
      },
      {
        marker: ["publicRead:highlights/BSB", "publicRead:highlights"],
      }
    );
  });

  it("highlightVerses() applies a style to multiple verses in a single save", async () => {
    getDataMock.mockResolvedValue({
      success: true,
      data: {
        highlights: [{ colorId: "color-6", verse: [1, 8] }],
      },
    });
    const manager = createManager();

    await manager.highlightVerses("BSB", "GEN", 1, [2, 3, 6], {
      colorId: "custom",
      customColor: "#ffeeaa",
      customFontColor: "#222222",
    });
    await manager.sync.sync();

    expect(recordDataMock).toHaveBeenCalledTimes(1);
    expect(recordDataMock).toHaveBeenCalledWith(
      "user-1",
      "highlights:BSB/GEN/1",
      {
        highlights: [
          { colorId: "color-6", verse: 1 },
          {
            colorId: "custom",
            customColor: "#ffeeaa",
            customFontColor: "#222222",
            verse: [2, 3],
          },
          { colorId: "color-6", verse: [4, 5] },
          {
            colorId: "custom",
            customColor: "#ffeeaa",
            customFontColor: "#222222",
            verse: 6,
          },
          { colorId: "color-6", verse: [7, 8] },
        ],
      },
      {
        marker: ["publicRead:highlights/BSB", "publicRead:highlights"],
      }
    );
  });

  it("unhighlightVerse() removes a verse range and splits impacted highlights", async () => {
    getDataMock.mockResolvedValue({
      success: true,
      data: {
        highlights: [{ colorId: "color-6", verse: [1, 7] }],
      },
    });
    const manager = createManager();

    await manager.unhighlightVerse("BSB", "GEN", 1, [3, 5]);
    await manager.sync.sync();

    expect(recordDataMock).toHaveBeenCalledWith(
      "user-1",
      "highlights:BSB/GEN/1",
      {
        highlights: [
          { colorId: "color-6", verse: [1, 2] },
          { colorId: "color-6", verse: [6, 7] },
        ],
      },
      {
        marker: ["publicRead:highlights/BSB", "publicRead:highlights"],
      }
    );
  });

  it("unhighlightVerse() can remove a single highlighted verse", async () => {
    getDataMock.mockResolvedValue({
      success: true,
      data: {
        highlights: [{ colorId: "color-6", verse: 4 }],
      },
    });
    const manager = createManager();

    await manager.unhighlightVerse("BSB", "GEN", 1, 4);
    await manager.sync.sync();

    expect(recordDataMock).toHaveBeenCalledWith(
      "user-1",
      "highlights:BSB/GEN/1",
      {
        highlights: [],
      },
      {
        marker: ["publicRead:highlights/BSB", "publicRead:highlights"],
      }
    );
  });

  it("unhighlightVerses() removes highlights for multiple verses in a single save", async () => {
    getDataMock.mockResolvedValue({
      success: true,
      data: {
        highlights: [
          { colorId: "color-6", verse: [1, 3] },
          { colorId: "color-7", verse: [5, 8] },
        ],
      },
    });
    const manager = createManager();

    await manager.unhighlightVerses("BSB", "GEN", 1, [2, 3, 6, 7]);
    await manager.sync.sync();

    expect(recordDataMock).toHaveBeenCalledTimes(1);
    expect(recordDataMock).toHaveBeenCalledWith(
      "user-1",
      "highlights:BSB/GEN/1",
      {
        highlights: [
          { colorId: "color-6", verse: 1 },
          { colorId: "color-7", verse: 5 },
          { colorId: "color-7", verse: 8 },
        ],
      },
      {
        marker: ["publicRead:highlights/BSB", "publicRead:highlights"],
      }
    );
  });

  it("unhighlightVerses() does nothing when the device has no highlights for the chapter", async () => {
    login.userId.value = null;

    getDataMock.mockResolvedValue({
      success: true,
      data: {
        highlights: [
          { colorId: "color-6", verse: [1, 3] },
          { colorId: "color-7", verse: [5, 8] },
        ],
      },
    });
    const manager = createManager();

    await manager.unhighlightVerses("BSB", "GEN", 1, [2, 3, 6, 7]);

    expect(recordDataMock).toHaveBeenCalledTimes(0);
    // Signed out, the chapter is read from this device alone, and nothing is
    // saved there — so no highlight covers the verses and there is nothing to
    // write. Prompting would put a login modal in front of someone clearing a
    // highlight that was never in their records — a shared session's broadcast
    // highlight, say.
    expect(login.login).not.toHaveBeenCalled();
    expect(getDataMock).not.toHaveBeenCalled();
  });

  it("unhighlightVerses() does not write when no saved highlight covers the verses", async () => {
    getDataMock.mockResolvedValue({
      success: true,
      data: {
        highlights: [{ colorId: "color-7", verse: [5, 8] }],
      },
    });
    const manager = createManager();

    await manager.unhighlightVerses("BSB", "GEN", 1, [1, 2]);

    // Nothing on these verses to remove, so the write would have stored an
    // unchanged set.
    expect(recordDataMock).not.toHaveBeenCalled();
  });

  it("highlightVerses() does nothing for an empty verse list, without asking the user to sign in", async () => {
    login.userId.value = null;
    const manager = createManager();

    await manager.highlightVerses("BSB", "GEN", 1, [], {
      colorId: "color-9",
    });

    // Bailing out before resolving an account is the point: a stray empty
    // call must not put a login prompt in front of a signed-out reader.
    expect(login.login).not.toHaveBeenCalled();
    expect(getDataMock).not.toHaveBeenCalled();
    expect(recordDataMock).not.toHaveBeenCalled();
  });

  it("unhighlightVerses() does nothing for an empty verse list, without asking the user to sign in", async () => {
    login.userId.value = null;
    const manager = createManager();

    await manager.unhighlightVerses("BSB", "GEN", 1, []);

    expect(login.login).not.toHaveBeenCalled();
    expect(getDataMock).not.toHaveBeenCalled();
    expect(recordDataMock).not.toHaveBeenCalled();
  });

  describe("account switching (regression for #1564)", () => {
    const mockPerUserHighlights = () => {
      getDataMock.mockImplementation(async (recordName: unknown) => {
        if (recordName === "user-1") {
          return {
            success: true,
            data: { highlights: [{ colorId: "user-1-color", verse: 1 }] },
          };
        }
        if (recordName === "user-2") {
          return {
            success: true,
            data: { highlights: [{ colorId: "user-2-color", verse: 2 }] },
          };
        }
        return {
          success: false,
          errorCode: "data_not_found",
          errorMessage: "Data not found",
        };
      });
    };

    it("loads the newly signed-in account's highlights after switching accounts", async () => {
      mockPerUserHighlights();
      const manager = createManager();

      const first = manager.getChapterHighlights("BSB", "GEN", 11);
      await flushPromises();
      expect(first.value).toEqual({
        highlights: [{ colorId: "user-1-color", verse: 1 }],
      });

      // Simulates navigating to a chapter user A had already visited, now
      // signed in as user B.
      login.userId.value = "user-2";
      const second = manager.getChapterHighlights("BSB", "GEN", 11);
      await flushPromises();

      expect(getDataMock).toHaveBeenCalledWith(
        "user-2",
        "highlights:BSB/GEN/11"
      );
      expect(second.value).toEqual({
        highlights: [{ colorId: "user-2-color", verse: 2 }],
      });
    });

    it("updates a view already held by a caller in place when the account changes, without another getChapterHighlights() call", async () => {
      mockPerUserHighlights();
      const manager = createManager();

      // Simulates a reader pane holding the signal for rendering, the way
      // BibleReadingManager's activeChapterHighlights does.
      const view = manager.getChapterHighlights("BSB", "GEN", 12);
      await flushPromises();
      expect(view.value).toEqual({
        highlights: [{ colorId: "user-1-color", verse: 1 }],
      });

      const seen: ChapterHighlights[] = [];
      const dispose = effect(() => {
        seen.push(view.value);
      });

      login.userId.value = "user-2";
      await flushPromises();

      expect(view.value).toEqual({
        highlights: [{ colorId: "user-2-color", verse: 2 }],
      });
      expect(getDataMock).toHaveBeenCalledWith(
        "user-2",
        "highlights:BSB/GEN/12"
      );
      expect(getDataMock).toHaveBeenCalledTimes(2);
      dispose();
    });

    it("clears a held view immediately when the user signs out", async () => {
      getDataMock.mockResolvedValue({
        success: true,
        data: { highlights: [{ colorId: "color-1", verse: 1 }] },
      });
      const manager = createManager();

      const view = manager.getChapterHighlights("BSB", "GEN", 1);
      await flushPromises();
      expect(view.value).toEqual({
        highlights: [{ colorId: "color-1", verse: 1 }],
      });

      login.userId.value = null;

      expect(view.value).toEqual({ highlights: [] });
    });

    it("refetches from the server after signing out and back in as the same account", async () => {
      getDataMock.mockResolvedValue({
        success: true,
        data: { highlights: [{ colorId: "color-1", verse: 1 }] },
      });
      const manager = createManager();

      manager.getChapterHighlights("BSB", "GEN", 1);
      await flushPromises();
      expect(getDataMock).toHaveBeenCalledTimes(1);

      login.userId.value = null;
      login.userId.value = "user-1";

      const view = manager.getChapterHighlights("BSB", "GEN", 1);
      await flushPromises();

      expect(getDataMock).toHaveBeenCalledTimes(2);
      expect(view.value).toEqual({
        highlights: [{ colorId: "color-1", verse: 1 }],
      });
    });

    it("ignores a late response from the previous account after switching", async () => {
      const user1Load = createDeferred<{
        success: boolean;
        data: { highlights: { colorId: string; verse: number }[] };
      }>();
      getDataMock.mockImplementation((recordName: unknown) => {
        if (recordName === "user-1") {
          return user1Load.promise;
        }
        return Promise.resolve({
          success: true,
          data: { highlights: [{ colorId: "user-2-color", verse: 2 }] },
        });
      });
      const manager = createManager();

      const view = manager.getChapterHighlights("BSB", "GEN", 1);
      // user-1's load is now pending and held open by resolveUser1Load.

      // Simulates navigating to the same chapter as user-2.
      login.userId.value = "user-2";
      manager.getChapterHighlights("BSB", "GEN", 1);
      await flushPromises();
      expect(view.value).toEqual({
        highlights: [{ colorId: "user-2-color", verse: 2 }],
      });

      // The stale user-1 request finally resolves after the switch.
      user1Load.resolve({
        success: true,
        data: { highlights: [{ colorId: "user-1-color", verse: 1 }] },
      });
      await flushPromises();

      expect(view.value).toEqual({
        highlights: [{ colorId: "user-2-color", verse: 2 }],
      });
    });

    it("loads highlights once an anonymous session signs in, for a view already held by the caller", async () => {
      getDataMock.mockResolvedValue({
        success: true,
        data: { highlights: [{ colorId: "color-1", verse: 1 }] },
      });
      login.userId.value = null;
      const manager = createManager();

      const view = manager.getChapterHighlights("BSB", "GEN", 1);
      expect(view.value).toEqual({ highlights: [] });
      expect(getDataMock).not.toHaveBeenCalled();

      const seen: ChapterHighlights[] = [];
      const dispose = effect(() => {
        seen.push(view.value);
      });

      login.userId.value = "user-1";
      await flushPromises();

      expect(view.value).toEqual({
        highlights: [{ colorId: "color-1", verse: 1 }],
      });
      expect(getDataMock).toHaveBeenCalledTimes(1);
      dispose();
    });

    it("highlightVerses() saves to the device when signed out, without prompting or reading anybody's record", async () => {
      login.userId.value = null;
      getDataMock.mockResolvedValue({
        success: true,
        data: { highlights: [{ colorId: "color-1", verse: 1 }] },
      });
      const manager = createManager();

      await manager.highlightVerses("BSB", "GEN", 1, [5], {
        colorId: "color-9",
      });

      expect(login.login).not.toHaveBeenCalled();
      expect(getDataMock).not.toHaveBeenCalled();
      expect(recordDataMock).not.toHaveBeenCalled();
      expect(
        (await store.get(LOCAL_OWNER, "highlights:BSB/GEN/1"))?.payload
      ).toEqual({ highlights: [{ colorId: "color-9", verse: 5 }] });
    });

    it("highlightVerses() writes to the account it merged from when the account changes mid-load", async () => {
      const user1Load = createDeferred<{
        success: boolean;
        data: { highlights: { colorId: string; verse: number }[] };
      }>();
      getDataMock.mockImplementation((recordName: unknown) => {
        if (recordName === "user-1") {
          return user1Load.promise;
        }
        return Promise.resolve({
          success: true,
          data: { highlights: [{ colorId: "user-2-color", verse: 9 }] },
        });
      });
      const manager = createManager();

      const highlighting = manager.highlightVerses("BSB", "GEN", 1, [5], {
        colorId: "color-9",
      });

      // The session is invalidated and a different account signs in while
      // user-1's existing highlights are still on the wire.
      login.userId.value = "user-2";
      user1Load.resolve({
        success: true,
        data: { highlights: [{ colorId: "user-1-color", verse: 1 }] },
      });
      await highlighting;

      // user-1's highlights must never be stored in user-2's record. They stay
      // queued under user-1 until that account is signed in again, which is
      // also why nothing is pushed here.
      expect(recordDataMock).not.toHaveBeenCalled();
      expect(await store.get("user-2", "highlights:BSB/GEN/1")).toBeNull();
      expect(
        (await store.get("user-1", "highlights:BSB/GEN/1"))?.payload
      ).toEqual({
        highlights: [
          { colorId: "user-1-color", verse: 1 },
          { colorId: "color-9", verse: 5 },
        ],
      });
    });

    it("unhighlightVerses() writes to the account it merged from when the account changes mid-load", async () => {
      const user1Load = createDeferred<{
        success: boolean;
        data: { highlights: { colorId: string; verse: number[] }[] };
      }>();
      getDataMock.mockImplementation((recordName: unknown) => {
        if (recordName === "user-1") {
          return user1Load.promise;
        }
        return Promise.resolve({
          success: true,
          data: { highlights: [{ colorId: "user-2-color", verse: 9 }] },
        });
      });
      const manager = createManager();

      const unhighlighting = manager.unhighlightVerses("BSB", "GEN", 1, [2]);

      login.userId.value = "user-2";
      user1Load.resolve({
        success: true,
        data: { highlights: [{ colorId: "user-1-color", verse: [1, 3] }] },
      });
      await unhighlighting;

      expect(recordDataMock).not.toHaveBeenCalled();
      expect(await store.get("user-2", "highlights:BSB/GEN/1")).toBeNull();
      expect(
        (await store.get("user-1", "highlights:BSB/GEN/1"))?.payload
      ).toEqual({
        highlights: [
          { colorId: "user-1-color", verse: 1 },
          { colorId: "user-1-color", verse: 3 },
        ],
      });
    });

    it("highlightVerses() warns and does not save when signed out with no local storage", async () => {
      login.userId.value = null;
      const manager = createHighlightsManager(os, login, { store: null });

      await manager.highlightVerses("BSB", "GEN", 1, [5], {
        colorId: "color-9",
      });

      expect(login.login).not.toHaveBeenCalled();
      expect(getDataMock).not.toHaveBeenCalled();
      expect(recordDataMock).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(
        "Unable to save highlights: signed out with no local storage."
      );
    });
  });

  describe("offline and signed-out highlighting (regression for #1591)", () => {
    it("highlightVerse() while signed out saves locally and never prompts for login", async () => {
      login.userId.value = null;
      const manager = createManager();
      const view = manager.getChapterHighlights("BSB", "GEN", 1);

      await manager.highlightVerse("BSB", "GEN", 1, {
        colorId: "c1",
        verse: 3,
      });

      expect(login.login).not.toHaveBeenCalled();
      expect(recordDataMock).not.toHaveBeenCalled();
      expect(view.value).toEqual({
        highlights: [{ colorId: "c1", verse: 3 }],
      });
      expect(
        (await store.get(LOCAL_OWNER, "highlights:BSB/GEN/1"))?.pendingOp
      ).toBe("upsert");
    });

    it("highlightVerse() while offline queues the write and pushes it once back online", async () => {
      const manager = createManager();
      window.dispatchEvent(new Event("offline"));

      await manager.highlightVerse("BSB", "GEN", 1, {
        colorId: "c1",
        verse: 3,
      });
      expect(recordDataMock).not.toHaveBeenCalled();
      expect(
        (await store.get("user-1", "highlights:BSB/GEN/1"))?.pendingOp
      ).toBe("upsert");

      window.dispatchEvent(new Event("online"));
      await manager.sync.sync();

      expect(recordDataMock).toHaveBeenCalledWith(
        "user-1",
        "highlights:BSB/GEN/1",
        { highlights: [{ colorId: "c1", verse: 3 }] },
        { marker: ["publicRead:highlights/BSB", "publicRead:highlights"] }
      );
      expect(
        (await store.get("user-1", "highlights:BSB/GEN/1"))?.pendingOp
      ).toBeNull();
    });

    it("getChapterHighlights() serves a previously visited chapter from the store while offline", async () => {
      getDataMock.mockResolvedValue({
        success: true,
        data: { highlights: [{ colorId: "c1", verse: 3 }] },
      });
      const first = createManager();
      first.getChapterHighlights("BSB", "GEN", 1);
      await flushPromises();

      window.dispatchEvent(new Event("offline"));
      getDataMock.mockRejectedValue(new Error("offline"));
      const second = createManager();
      const view = second.getChapterHighlights("BSB", "GEN", 1);
      await flushPromises();

      expect(view.value).toEqual({
        highlights: [{ colorId: "c1", verse: 3 }],
      });
    });

    it("adopts signed-out highlights on sign-in and merges them with the account's", async () => {
      login.userId.value = null;
      const manager = createManager();
      await manager.highlightVerse("BSB", "GEN", 1, {
        colorId: "mine",
        verse: 3,
      });
      getDataMock.mockResolvedValue({
        success: true,
        data: { highlights: [{ colorId: "theirs", verse: 7 }] },
      });

      login.userId.value = "user-1";
      await flushPromises();
      await manager.sync.sync();

      expect(recordDataMock).toHaveBeenCalledWith(
        "user-1",
        "highlights:BSB/GEN/1",
        {
          highlights: [
            { colorId: "mine", verse: 3 },
            { colorId: "theirs", verse: 7 },
          ],
        },
        { marker: ["publicRead:highlights/BSB", "publicRead:highlights"] }
      );
      expect(manager.getChapterHighlights("BSB", "GEN", 1).value).toEqual({
        highlights: [
          { colorId: "mine", verse: 3 },
          { colorId: "theirs", verse: 7 },
        ],
      });
    });

    it("signing out, highlighting, and signing back in as the same account merges with the account's chapter", async () => {
      getDataMock.mockResolvedValue({
        success: true,
        data: { highlights: [{ colorId: "c1", verse: 3 }] },
      });
      const manager = createManager();
      manager.getChapterHighlights("BSB", "GEN", 1);
      await flushPromises();

      login.userId.value = null;
      await manager.highlightVerse("BSB", "GEN", 1, {
        colorId: "c1",
        verse: 5,
      });
      getDataMock.mockResolvedValue({
        success: true,
        data: {
          highlights: [
            { colorId: "c1", verse: 3 },
            { colorId: "c1", verse: 9 },
          ],
        },
      });
      login.userId.value = "user-1";
      await flushPromises();
      await manager.sync.sync();

      // Verse 3 was never touched locally, so the server's copy of it stands;
      // the server's verse 9 and the signed-out verse 5 both survive.
      expect(recordDataMock).toHaveBeenLastCalledWith(
        "user-1",
        "highlights:BSB/GEN/1",
        {
          highlights: [
            { colorId: "c1", verse: 3 },
            { colorId: "c1", verse: 5 },
            { colorId: "c1", verse: 9 },
          ],
        },
        { marker: ["publicRead:highlights/BSB", "publicRead:highlights"] }
      );
    });

    it("adopting a signed-out chapter over an unsent account row keeps both edits and the server's", async () => {
      login.userId.value = null;
      // An edit the account made before signing out and never pushed. Sign-out
      // keeps it, so signing back in adopts the signed-out chapter on top of it.
      await store.put({
        key: "user-1/highlights:BSB/GEN/1",
        owner: "user-1",
        address: "highlights:BSB/GEN/1",
        collection: "highlights:BSB/GEN/1",
        payload: {
          highlights: [
            { colorId: "c1", verse: 3 },
            { colorId: "c1", verse: 5 },
          ],
        },
        base: { highlights: [{ colorId: "c1", verse: 3 }] },
        deleted: false,
        updatedAtMs: 1_000,
        pendingOp: "upsert",
        attempts: 0,
      });
      const manager = createManager();

      await manager.highlightVerse("BSB", "GEN", 1, {
        colorId: "c1",
        verse: 9,
      });

      getDataMock.mockResolvedValue({
        success: true,
        data: { highlights: [{ colorId: "c1", verse: 3 }] },
      });
      login.userId.value = "user-1";
      await flushPromises();
      await manager.sync.sync();

      // Verse 3 is the server's and untouched; verse 5 is the account's own
      // unsent edit; verse 9 was added signed out. All three reach the server.
      expect(recordDataMock).toHaveBeenLastCalledWith(
        "user-1",
        "highlights:BSB/GEN/1",
        {
          highlights: [
            { colorId: "c1", verse: 3 },
            { colorId: "c1", verse: 5 },
            { colorId: "c1", verse: 9 },
          ],
        },
        { marker: ["publicRead:highlights/BSB", "publicRead:highlights"] }
      );
    });
  });

  describe("a change the server refused", () => {
    const ADDRESS = "highlights:BSB/GEN/1";
    let onServer: ChapterHighlights | null;
    const managers: ReturnType<typeof createManager>[] = [];

    const open = () => {
      const manager = createManager();
      managers.push(manager);
      return manager;
    };

    beforeEach(() => {
      onServer = { highlights: [{ colorId: "c1", verse: 1 }] };
      getDataMock.mockImplementation(async () =>
        onServer
          ? { success: true, data: onServer }
          : { success: false, errorCode: "data_not_found" }
      );
    });

    afterEach(() => {
      for (const manager of managers) manager.sync.dispose();
      managers.length = 0;
    });

    /** Highlights verse 2 and has the server refuse it. */
    const highlightRefused = async () => {
      const manager = open();
      manager.getChapterHighlights("BSB", "GEN", 1);
      await flushPromises();
      recordDataMock.mockResolvedValueOnce({
        success: false,
        errorCode: "not_authorized",
      });
      await manager.highlightVerse("BSB", "GEN", 1, {
        colorId: "c2",
        verse: 2,
      });
      await manager.sync.sync();
      expect((await store.get("user-1", ADDRESS))?.pendingOp).toBeNull();
      return manager;
    };

    const versesOf = (highlights: ChapterHighlights) =>
      highlights.highlights.map((h) => [h.verse, h.colorId]);

    it("stays on screen when the chapter is reopened online", async () => {
      await highlightRefused();

      const view = open().getChapterHighlights("BSB", "GEN", 1);
      await flushPromises();

      expect(versesOf(view.value)).toEqual([
        [1, "c1"],
        [2, "c2"],
      ]);
    });

    it("survives signing out and back in", async () => {
      const manager = await highlightRefused();

      login.userId.value = null;
      await flushPromises();
      login.userId.value = "user-1";
      const view = manager.getChapterHighlights("BSB", "GEN", 1);
      await flushPromises();

      expect(versesOf(view.value)).toEqual([
        [1, "c1"],
        [2, "c2"],
      ]);
    });

    it("is combined with another device's change to a different verse, and sent with the next edit", async () => {
      await highlightRefused();
      onServer = {
        highlights: [
          { colorId: "c1", verse: 1 },
          { colorId: "c3", verse: 5 },
        ],
      };

      const manager = open();
      const view = manager.getChapterHighlights("BSB", "GEN", 1);
      await flushPromises();
      expect(versesOf(view.value)).toEqual([
        [1, "c1"],
        [2, "c2"],
        [5, "c3"],
      ]);
      // Not sent again on its own.
      expect(await store.listPending("user-1")).toEqual([]);

      await manager.highlightVerse("BSB", "GEN", 1, {
        colorId: "c4",
        verse: 7,
      });
      await manager.sync.sync();

      expect(recordDataMock).toHaveBeenLastCalledWith(
        "user-1",
        ADDRESS,
        {
          highlights: [
            { colorId: "c1", verse: 1 },
            { colorId: "c2", verse: 2 },
            { colorId: "c3", verse: 5 },
            { colorId: "c4", verse: 7 },
          ],
        },
        expect.anything()
      );
    });

    it("is dropped when it emptied a chapter the server has since erased", async () => {
      const manager = open();
      manager.getChapterHighlights("BSB", "GEN", 1);
      await flushPromises();
      recordDataMock.mockResolvedValueOnce({
        success: false,
        errorCode: "not_authorized",
      });
      await manager.unhighlightVerse("BSB", "GEN", 1, 1);
      await manager.sync.sync();
      expect((await store.get("user-1", ADDRESS))?.pendingOp).toBeNull();
      onServer = null;

      const view = open().getChapterHighlights("BSB", "GEN", 1);
      await flushPromises();

      expect(view.value.highlights).toEqual([]);
      expect(await store.get("user-1", ADDRESS)).toBeNull();
    });

    it("still replaces a chapter with nothing refused by the server's copy", async () => {
      await store.put(
        syncedRow("user-1", ADDRESS, ADDRESS, {
          highlights: [{ colorId: "old", verse: 9 }],
        })
      );

      const view = open().getChapterHighlights("BSB", "GEN", 1);
      await flushPromises();

      expect(versesOf(view.value)).toEqual([[1, "c1"]]);
    });
  });

  describe("getUserChapterHighlights", () => {
    const mockPerUserHighlights = () => {
      getDataMock.mockImplementation(async (recordName: unknown) => {
        if (recordName === "user-1") {
          return {
            success: true,
            data: { highlights: [{ colorId: "user-1-color", verse: 1 }] },
          };
        }
        if (recordName === "friend-user") {
          return {
            success: true,
            data: { highlights: [{ colorId: "friend-color", verse: 3 }] },
          };
        }
        return {
          success: false,
          errorCode: "data_not_found",
          errorMessage: "Data not found",
        };
      });
    };

    describe("keeping them fresh", () => {
      const START = Date.UTC(2026, 9, 5, 12);
      let page: ReturnType<typeof stubPageVisibility>;
      let stopWatching: (() => void) | undefined;

      beforeEach(() => {
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(START);
        page = stubPageVisibility();
        stopWatching = undefined;
      });
      afterEach(() => {
        stopWatching?.();
        page.restore();
        vi.useRealTimers();
      });

      /** Shows a friend's chapter, as a render would. */
      const watchFriend = async () => {
        const manager = createHighlightsManager(os, login);
        const view = manager.getUserChapterHighlights(
          "friend-user",
          "BSB",
          "GEN",
          1
        );
        stopWatching = effect(() => void view.value);
        await flushPromises();
        return view;
      };
      const friendColors = (view: {
        value: { highlights: { colorId: string }[] };
      }) => view.value.highlights.map((h) => h.colorId);

      it("reads them again when you come back after the first read failed", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        getDataMock.mockResolvedValue({
          success: false,
          errorCode: "server_error",
          errorMessage: "Down",
        });
        const view = await watchFriend();
        expect(friendColors(view)).toEqual([]);
        mockPerUserHighlights();

        // No time passes: a failed read is tried again however recent it was.
        page.leaveAndReturn();

        await vi.waitFor(() =>
          expect(friendColors(view)).toEqual(["friend-color"])
        );
        warn.mockRestore();
      });

      it("reads them again after more than 30 seconds away, not sooner", async () => {
        mockPerUserHighlights();
        const view = await watchFriend();
        expect(friendColors(view)).toEqual(["friend-color"]);
        getDataMock.mockResolvedValue({
          success: true,
          data: { highlights: [{ colorId: "new-friend-color", verse: 3 }] },
        });

        vi.setSystemTime(START + 10_000);
        page.leaveAndReturn();
        await flushPromises();
        expect(friendColors(view)).toEqual(["friend-color"]);

        vi.setSystemTime(START + 31_000);
        page.leaveAndReturn();
        await vi.waitFor(() =>
          expect(friendColors(view)).toEqual(["new-friend-color"])
        );
      });
    });

    it("reads highlights from the named account's record", async () => {
      mockPerUserHighlights();
      const manager = createHighlightsManager(os, login);

      const view = manager.getUserChapterHighlights(
        "friend-user",
        "BSB",
        "GEN",
        1
      );
      await flushPromises();

      expect(getDataMock).toHaveBeenCalledWith(
        "friend-user",
        "highlights:BSB/GEN/1"
      );
      expect(view.value).toEqual({
        highlights: [{ colorId: "friend-color", verse: 3 }],
      });
    });

    it("stays pinned to that account when the signed-in account changes", async () => {
      mockPerUserHighlights();
      const manager = createHighlightsManager(os, login);

      const view = manager.getUserChapterHighlights(
        "friend-user",
        "BSB",
        "GEN",
        1
      );
      await flushPromises();

      login.userId.value = "user-2";
      await flushPromises();

      // Unlike `getChapterHighlights`, this view does not follow the signed-in
      // account — it still shows the friend's highlights.
      expect(view.value).toEqual({
        highlights: [{ colorId: "friend-color", verse: 3 }],
      });
    });

    it("reads a friend's highlights again as their own when you sign in as them", async () => {
      mockPerUserHighlights();
      const manager = createHighlightsManager(os, login);
      manager.getUserChapterHighlights("friend-user", "BSB", "GEN", 1);
      await flushPromises();
      getDataMock.mockResolvedValue({
        success: true,
        data: { highlights: [{ colorId: "changed-since", verse: 3 }] },
      });

      // The same device, now signed in as that friend.
      login.userId.value = "friend-user";
      const asThemselves = manager.getChapterHighlights("BSB", "GEN", 1);

      await vi.waitFor(() =>
        expect(asThemselves.value).toEqual({
          highlights: [{ colorId: "changed-since", verse: 3 }],
        })
      );
    });

    // A failed read leaves the entry settled as failed, which nothing
    // retries for the signed-in user's own highlights once it's theirs.
    it("reads a friend's highlights as their own when you sign in as them, even after reading them as a friend failed", async () => {
      getDataMock.mockRejectedValueOnce(new Error("offline"));
      const manager = createHighlightsManager(os, login);
      manager.getUserChapterHighlights("friend-user", "BSB", "GEN", 1);
      await vi.waitFor(() => expect(warnSpy).toHaveBeenCalled());
      getDataMock.mockResolvedValue({
        success: true,
        data: { highlights: [{ colorId: "their-own", verse: 3 }] },
      });

      // The same device, now signed in as that friend.
      login.userId.value = "friend-user";
      const asThemselves = manager.getChapterHighlights("BSB", "GEN", 1);

      await vi.waitFor(() =>
        expect(asThemselves.value).toEqual({
          highlights: [{ colorId: "their-own", verse: 3 }],
        })
      );
    });

    it("keeps a friend's cached highlights across a sign-in", async () => {
      mockPerUserHighlights();
      const manager = createHighlightsManager(os, login);

      manager.getUserChapterHighlights("friend-user", "BSB", "GEN", 1);
      await flushPromises();
      const callsAfterFirstLoad = getDataMock.mock.calls.length;

      // The account-switch sweep must not evict explicitly-requested entries,
      // or every sign-in would force a re-read of every friend.
      login.userId.value = "user-2";
      await flushPromises();

      manager.getUserChapterHighlights("friend-user", "BSB", "GEN", 1);
      await flushPromises();

      expect(getDataMock.mock.calls.length).toBe(callsAfterFirstLoad);
    });

    it("returns the same signal for repeated calls", () => {
      mockPerUserHighlights();
      const manager = createHighlightsManager(os, login);

      expect(
        manager.getUserChapterHighlights("friend-user", "BSB", "GEN", 1)
      ).toBe(manager.getUserChapterHighlights("friend-user", "BSB", "GEN", 1));
    });

    it("keeps different accounts' highlights separate for the same chapter", async () => {
      mockPerUserHighlights();
      const manager = createHighlightsManager(os, login);

      const mine = manager.getUserChapterHighlights("user-1", "BSB", "GEN", 1);
      const theirs = manager.getUserChapterHighlights(
        "friend-user",
        "BSB",
        "GEN",
        1
      );
      await flushPromises();

      expect(mine.value).toEqual({
        highlights: [{ colorId: "user-1-color", verse: 1 }],
      });
      expect(theirs.value).toEqual({
        highlights: [{ colorId: "friend-color", verse: 3 }],
      });
    });
  });

  describe("listAllHighlights()", () => {
    it("returns nothing when signed out with no local storage", async () => {
      login.userId.value = null;
      const listAllData = vi.spyOn(os, "listAllData");
      const manager = createHighlightsManager(os, login);

      expect(await manager.listAllHighlights()).toEqual({
        items: [],
        complete: true,
      });
      expect(listAllData).not.toHaveBeenCalled();
    });

    it("flattens every chapter's highlights, one entry per highlight", async () => {
      vi.spyOn(os, "listAllData").mockResolvedValue({
        success: true,
        items: [
          {
            address: "highlights:BSB/GEN/1",
            data: {
              highlights: [
                { colorId: "color-1", verse: 1 },
                { colorId: "color-2", verse: [3, 5] },
              ],
            },
          },
          {
            address: "highlights:KJV/JHN/3",
            data: { highlights: [{ colorId: "color-3", verse: 16 }] },
          },
        ],
      });
      const manager = createHighlightsManager(os, login);

      expect((await manager.listAllHighlights()).items).toEqual([
        {
          translationId: "BSB",
          bookId: "GEN",
          chapterNumber: 1,
          highlight: { colorId: "color-1", verse: 1 },
        },
        {
          translationId: "BSB",
          bookId: "GEN",
          chapterNumber: 1,
          highlight: { colorId: "color-2", verse: [3, 5] },
        },
        {
          translationId: "KJV",
          bookId: "JHN",
          chapterNumber: 3,
          highlight: { colorId: "color-3", verse: 16 },
        },
      ]);
    });

    // The record holds annotations, bookmarks and playlists too. Sweeping it
    // must pick out only the highlights and step over everything else.
    it("ignores records that are not highlights", async () => {
      vi.spyOn(os, "listAllData").mockResolvedValue({
        success: true,
        items: [
          { address: "bookmarks", data: { bookmarks: [] } },
          {
            address: "0f0a3b1e-1111-2222-3333-444455556666",
            data: { id: "x", bookId: "GEN", chapterNumber: 1 },
          },
          {
            address: "highlights:BSB/GEN/1",
            data: { highlights: [{ colorId: "color-1", verse: 1 }] },
          },
        ],
      });
      const manager = createHighlightsManager(os, login);

      const { items } = await manager.listAllHighlights();
      expect(items).toHaveLength(1);
      expect(items[0]?.bookId).toBe("GEN");
    });

    it("skips a highlights record whose payload is malformed", async () => {
      vi.spyOn(os, "listAllData").mockResolvedValue({
        success: true,
        items: [
          { address: "highlights:BSB/GEN/1", data: { highlights: "nope" } },
          {
            address: "highlights:BSB/GEN/2",
            data: { highlights: [{ colorId: "color-1", verse: 1 }] },
          },
        ],
      });
      const manager = createHighlightsManager(os, login);

      const { items } = await manager.listAllHighlights();
      expect(items).toHaveLength(1);
      expect(items[0]?.chapterNumber).toBe(2);
      expect(warnSpy).toHaveBeenCalled();
    });

    it("lists the highlights saved on this device while signed out", async () => {
      login.userId.value = null;
      const listAllData = vi.spyOn(os, "listAllData");
      const manager = createManager();
      await manager.highlightVerse("BSB", "GEN", 1, {
        colorId: "color-1",
        verse: 2,
      });

      const result = await manager.listAllHighlights();

      expect(result).toEqual({
        items: [
          {
            translationId: "BSB",
            bookId: "GEN",
            chapterNumber: 1,
            highlight: { colorId: "color-1", verse: 2 },
          },
        ],
        complete: true,
      });
      expect(listAllData).not.toHaveBeenCalled();
    });

    it("lists this device's highlights offline instead of failing", async () => {
      const listAllData = vi.spyOn(os, "listAllData");
      const manager = createManager();
      window.dispatchEvent(new Event("offline"));
      await manager.highlightVerse("BSB", "JHN", 3, {
        colorId: "color-2",
        verse: 16,
      });

      const result = await manager.listAllHighlights();

      expect(result.items.map((h) => h.highlight.verse)).toEqual([16]);
      expect(result.complete).toBe(false);
      expect(listAllData).not.toHaveBeenCalled();
      window.dispatchEvent(new Event("online"));
      manager.sync.dispose();
    });

    it("falls back to this device's highlights when the server can't be read", async () => {
      vi.spyOn(os, "listAllData").mockRejectedValue(new Error("network"));
      await store.put(
        syncedRow("user-1", "highlights:BSB/GEN/1", "highlights:BSB/GEN/1", {
          highlights: [{ colorId: "color-1", verse: 4 }],
        })
      );
      const manager = createManager();

      const result = await manager.listAllHighlights();

      expect(result.items.map((h) => h.highlight.verse)).toEqual([4]);
      expect(result.complete).toBe(false);
    });

    it("shows an unsent change over the server's copy of that chapter", async () => {
      const address = "highlights:BSB/GEN/1";
      vi.spyOn(os, "listAllData").mockResolvedValue({
        success: true,
        items: [
          {
            address,
            data: { highlights: [{ colorId: "color-1", verse: 1 }] },
          },
        ],
      });
      const manager = createManager();
      await flushPromises();
      await store.put(
        pendingRow({
          owner: "user-1",
          address,
          collection: address,
          payload: { highlights: [{ colorId: "color-2", verse: 9 }] },
          base: { highlights: [{ colorId: "color-1", verse: 1 }] },
        })
      );

      const result = await manager.listAllHighlights();

      expect(result.items.map((h) => h.highlight)).toEqual([
        { colorId: "color-2", verse: 9 },
      ]);
      expect(result.complete).toBe(true);
    });
  });
});

describe("parseChapterHighlightsAddress", () => {
  it("reads back the translation, book and chapter", () => {
    expect(parseChapterHighlightsAddress("highlights:BSB/GEN/12")).toEqual({
      translationId: "BSB",
      bookId: "GEN",
      chapterNumber: 12,
    });
  });

  it("rejects addresses belonging to other kinds of record", () => {
    expect(parseChapterHighlightsAddress("bookmarks")).toBeNull();
    expect(parseChapterHighlightsAddress("annotations:GEN/1")).toBeNull();
  });

  it("rejects a highlights address that is missing a part", () => {
    expect(parseChapterHighlightsAddress("highlights:BSB/GEN")).toBeNull();
  });

  it("rejects a non-numeric chapter", () => {
    expect(parseChapterHighlightsAddress("highlights:BSB/GEN/one")).toBeNull();
  });

  // Chapters are numbered from 1, so a 0 or a negative is a malformed
  // address rather than a chapter nobody has highlighted.
  it("rejects a chapter number below 1", () => {
    expect(parseChapterHighlightsAddress("highlights:BSB/GEN/0")).toBeNull();
    expect(parseChapterHighlightsAddress("highlights:BSB/GEN/-3")).toBeNull();
  });
});

describe("highlightContainsVerse", () => {
  it("matches only the verse a single-verse highlight covers", () => {
    const highlight: ChapterHighlight = { colorId: "color-1", verse: 5 };

    expect(highlightContainsVerse(highlight, 4)).toBe(false);
    expect(highlightContainsVerse(highlight, 5)).toBe(true);
    expect(highlightContainsVerse(highlight, 6)).toBe(false);
  });

  it("includes both ends of a range highlight and nothing beyond them", () => {
    const highlight: ChapterHighlight = { colorId: "color-1", verse: [5, 8] };

    expect(highlightContainsVerse(highlight, 4)).toBe(false);
    expect(highlightContainsVerse(highlight, 5)).toBe(true);
    expect(highlightContainsVerse(highlight, 7)).toBe(true);
    expect(highlightContainsVerse(highlight, 8)).toBe(true);
    expect(highlightContainsVerse(highlight, 9)).toBe(false);
  });
});

describe("chapterHighlightsSchema", () => {
  it("validates single-verse and range highlights", () => {
    const result = chapterHighlightsSchema.safeParse({
      highlights: [
        { colorId: "color-1", verse: 6 },
        { colorId: "color-6", verse: [8, 10] },
      ],
    });

    expect(result).toEqual({
      success: true,
      data: {
        highlights: [
          { colorId: "color-1", verse: 6 },
          { colorId: "color-6", verse: [8, 10] },
        ],
      },
    });
  });

  it("validates custom colors", () => {
    const result = chapterHighlightsSchema.safeParse({
      highlights: [
        {
          colorId: "custom",
          customColor: "#00ff00",
          customFontColor: "#000000",
          verse: 6,
        },
        {
          colorId: "custom",
          customColor: "#00ff00",
          customFontColor: "#000000",
          verse: [8, 10],
        },
      ],
    });

    expect(result).toEqual({
      success: true,
      data: {
        highlights: [
          {
            colorId: "custom",
            customColor: "#00ff00",
            customFontColor: "#000000",
            verse: 6,
          },
          {
            colorId: "custom",
            customColor: "#00ff00",
            customFontColor: "#000000",
            verse: [8, 10],
          },
        ],
      },
    });
  });

  it("rejects verse ranges where start is greater than end", () => {
    const result = chapterHighlightsSchema.safeParse({
      highlights: [{ colorId: "color-1", verse: [10, 8] }],
    });

    expect(result.success).toBe(false);
  });
});

describe("mergeChapterHighlights()", () => {
  const c = (
    verse: ChapterHighlight["verse"],
    colorId = "c1"
  ): ChapterHighlight => ({ colorId, verse });
  const hl = (...highlights: ChapterHighlight[]): ChapterHighlights => ({
    highlights,
  });

  it("keeps verses added on both sides", () => {
    expect(mergeChapterHighlights(hl(), hl(c(3)), hl(c(7)))).toEqual(
      hl(c(3), c(7))
    );
  });

  it("lets the local color win when both sides recolored the same verse", () => {
    expect(
      mergeChapterHighlights(
        hl(c(3, "old")),
        hl(c(3, "mine")),
        hl(c(3, "theirs"))
      )
    ).toEqual(hl(c(3, "mine")));
  });

  it("removes a verse removed locally when the server left it alone", () => {
    expect(mergeChapterHighlights(hl(c(3)), hl(), hl(c(3)))).toEqual(hl());
  });

  it("removes a verse removed on the server when the local side left it alone", () => {
    expect(
      mergeChapterHighlights(hl(c(3), c(5)), hl(c(3), c(5)), hl(c(5)))
    ).toEqual(hl(c(5)));
  });

  it("unions when there is no base, with local winning overlaps", () => {
    expect(
      mergeChapterHighlights(
        null,
        hl(c(3, "mine"), c(4)),
        hl(c(3, "theirs"), c(8))
      )
    ).toEqual(hl(c(3, "mine"), c(4), c(8)));
  });

  it("collapses adjacent equal styles back into ranges", () => {
    expect(mergeChapterHighlights(hl(), hl(c([3, 5])), hl(c(6)))).toEqual(
      hl(c([3, 6]))
    );
  });
});

describe("highlightsSyncDomain", () => {
  it("marks a chapter by its translation, and with every other chapter's highlights", () => {
    expect(
      highlightsSyncDomain.marker("highlights:BSB/GEN/1", { highlights: [] })
    ).toEqual(["publicRead:highlights/BSB", "publicRead:highlights"]);
  });

  it("treats two payloads as the same version when they normalize equal", () => {
    expect(
      highlightsSyncDomain.sameVersion(
        { highlights: [{ colorId: "c1", verse: [3, 4] }] },
        {
          highlights: [
            { colorId: "c1", verse: 3 },
            { colorId: "c1", verse: 4 },
          ],
        }
      )
    ).toBe(true);
  });
});
