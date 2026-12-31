// @vitest-environment jsdom
import {
  annotationCollection,
  annotationVerseNumbers,
  annotationListHasOtherAuthors,
  buildThreads,
  createAnnotationsManager,
  formatAnnotationVerseNumbers,
  groupAnnotationsByVerseRange,
  type Annotation,
  type AnnotationsManager,
} from "@packages/seed-bible/seed-bible/managers/AnnotationsManager";
import {
  createInMemoryRecordStore,
  LOCAL_OWNER,
  pendingRow,
  syncedRow,
  type OfflineRecordStore,
} from "@packages/seed-bible/seed-bible/managers/OfflineRecordStore";
import { createDiscoverManager } from "@packages/seed-bible/seed-bible/managers/DiscoverManager";
import { createModalManager } from "@packages/seed-bible/seed-bible/managers/ModalManager";
import {
  createLoginManager,
  type LoginManager,
} from "@packages/seed-bible/seed-bible/managers/LoginManager";
import { CasualOSManager } from "@packages/seed-bible/seed-bible/managers/OsManager";
import {
  createAttachedReadingStates,
  type ReaderTab,
  type TabsManager,
} from "@packages/seed-bible/seed-bible/managers/TabsManager";
import { batch, computed, effect, signal, type Signal } from "@preact/signals";
import { stubPageVisibility } from "../testUtils/pageVisibility";
import {
  createFriendReadLimiter,
  FRIEND_READ_TIMEOUT_MS,
} from "@packages/seed-bible/seed-bible/managers/friendContentFreshness";
import type { TranslationBooks } from "@packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";
import type { Mock, Mocked } from "vitest";

function createCommentAnnotation(
  overrides: Partial<Annotation> = {}
): Annotation {
  return {
    id: "ann-1",
    bookId: "GEN",
    chapterNumber: 1,
    verseNumber: 1,
    data: {
      type: "comment",
      html: "<p>Hello</p>",
    },
    ...overrides,
  };
}

function createMockTab(
  overrides: {
    id?: string;
    bookId?: string | null;
    chapterNumber?: number;
    translationId?: string;
    selectedVerses?: Array<{
      bookId: string;
      chapterNumber: number;
      verse: { number: number };
    }>;
  } = {}
): ReaderTab {
  const selectedVerses = signal(overrides.selectedVerses ?? []);

  return {
    id: overrides.id ?? "tab-1",
    readingState: {
      translationBooks: signal<TranslationBooks | null>(null),
      bookId: signal(overrides.bookId === undefined ? "GEN" : overrides.bookId),
      chapterNumber: signal(overrides.chapterNumber ?? 1),
      translationId: signal(overrides.translationId ?? "BSB"),
      selectedVerses,
      clearSelectedVerses: () => {
        selectedVerses.value = [];
      },
    },
  } as unknown as ReaderTab;
}

function createMockTabsManager(
  tab: ReaderTab | null,
  ...moreTabs: ReaderTab[]
): TabsManager {
  return {
    tabs: signal(tab ? [tab, ...moreTabs] : []),
    selectedTabId: signal(tab?.id ?? null),
    ...createAttachedReadingStates(),
  } as unknown as TabsManager;
}

describe("AnnotationsManager", () => {
  let recordDataMock: Mock;
  let eraseDataMock: Mock;
  let listDataByMarkerMock: Mock;
  let login: Mocked<LoginManager>;
  let os: CasualOSManager;
  let tab: ReaderTab;
  let tabs: TabsManager;
  let discover: ReturnType<typeof createDiscoverManager>;

  beforeEach(() => {
    os = CasualOSManager();
    recordDataMock = vi
      .spyOn(os, "recordData")
      .mockResolvedValue({ success: true } as any);
    eraseDataMock = vi
      .spyOn(os, "eraseData")
      .mockResolvedValue({ success: true } as never);
    listDataByMarkerMock = vi
      .spyOn(os, "listDataByMarker")
      .mockResolvedValue({ success: true, items: [] } as never);
    // The sync engine reads the server's copy before writing, so this has to be
    // stubbed or it reaches the real records client.
    vi.spyOn(os, "getData").mockResolvedValue({
      success: false,
      errorCode: "data_not_found",
    } as never);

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
      login: vi.fn().mockResolvedValue(undefined),
      logout: vi.fn().mockResolvedValue(undefined),
      updateProfile: vi.fn().mockResolvedValue(undefined),
      getUserProfile: vi.fn().mockResolvedValue({ name: "" }),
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

    tab = createMockTab();
    tabs = createMockTabsManager(tab);
    discover = createDiscoverManager({ modals: createModalManager() });
  });

  function createManager() {
    return createAnnotationsManager(os, login, tabs, discover);
  }

  it("saveAnnotation() stores annotation using default marker", async () => {
    const manager = createManager();
    const annotation = createCommentAnnotation();

    const saved = await manager.saveAnnotation(annotation);

    expect(saved).toEqual({
      ...annotation,
      data: {
        ...annotation.data,
        createdAtMs: expect.any(Number),
        updatedAtMs: expect.any(Number),
      },
    });
    expect(recordDataMock).toHaveBeenCalledWith("user-1", "ann-1", saved, {
      marker: ["publicRead:annotations/GEN/1", "publicRead:annotations"],
    });
  });

  it("saveAnnotation() stamps timestamps even when the caller supplies none", async () => {
    const manager = createManager();

    // The conflict check has nothing to compare without these, so every path
    // that persists an annotation has to set them — not just the editor flow.
    const saved = await manager.saveAnnotation(createCommentAnnotation());

    expect(saved.data.createdAtMs).toEqual(expect.any(Number));
    expect(saved.data.updatedAtMs).toEqual(expect.any(Number));
  });

  it("saveAnnotation() keeps an existing createdAtMs and refreshes updatedAtMs", async () => {
    const manager = createManager();
    const annotation = createCommentAnnotation({
      data: { type: "comment", html: "<p>Hi</p>", createdAtMs: 1000 },
    });

    const saved = await manager.saveAnnotation(annotation);

    expect(saved.data.createdAtMs).toBe(1000);
    expect(saved.data.updatedAtMs).toBeGreaterThan(1000);
  });

  it("saveAnnotation() supports custom record and marker group", async () => {
    const manager = createManager();
    const annotation = createCommentAnnotation({ id: "ann-2" });

    const saved = await manager.saveAnnotation(annotation, {
      recordName: "shared-record",
      group: "team_notes",
    });

    expect(recordDataMock).toHaveBeenCalledWith(
      "shared-record",
      "ann-2",
      saved,
      {
        marker: ["publicRead:team_notes/GEN/1"],
      }
    );
  });

  it("saveAnnotation() files a note under its translation as well as its chapter", async () => {
    const manager = createManager();

    const saved = await manager.saveAnnotation(
      createCommentAnnotation({ translationId: "KJV" })
    );

    expect(recordDataMock).toHaveBeenCalledWith("user-1", "ann-1", saved, {
      marker: [
        "publicRead:annotations/GEN/1",
        "publicRead:annotations/KJV/GEN/1",
        "publicRead:annotations",
      ],
    });
  });

  it("saveAnnotation() files a note's translation marker under a custom group too", async () => {
    const manager = createManager();

    const saved = await manager.saveAnnotation(
      createCommentAnnotation({ translationId: "KJV" }),
      { recordName: "shared-record", group: "team_notes" }
    );

    expect(recordDataMock).toHaveBeenCalledWith(
      "shared-record",
      "ann-1",
      saved,
      {
        marker: [
          "publicRead:team_notes/GEN/1",
          "publicRead:team_notes/KJV/GEN/1",
        ],
      }
    );
  });

  it("saveAnnotation() files an older note with no translation under no translation's marker", async () => {
    const manager = createManager();
    const older = createCommentAnnotation({
      data: { type: "comment", html: "<p>Edited</p>", createdAtMs: 1000 },
    });

    const saved = await manager.saveAnnotation(older);

    expect(saved.translationId).toBeUndefined();
    expect(recordDataMock).toHaveBeenCalledWith("user-1", "ann-1", saved, {
      marker: ["publicRead:annotations/GEN/1", "publicRead:annotations"],
    });
  });

  it("saveAnnotation() fails rather than prompting to log in when signed out", async () => {
    login.userId.value = null;
    const manager = createManager();

    // Prompting for a sign-in mid-save is wrong: offline the request can't
    // succeed anyway, and with a local store the note belongs on the device
    // until the user chooses to sign in. The prompt lives in
    // `createNewAnnotation`, where the user is present and expecting it.
    await expect(
      manager.saveAnnotation(createCommentAnnotation())
    ).rejects.toThrow("User is not authenticated");
    expect(login.login).not.toHaveBeenCalled();
    expect(recordDataMock).not.toHaveBeenCalled();
  });

  it("deleteAnnotation() deletes the record by annotation id", async () => {
    const manager = createManager();

    await manager.deleteAnnotation("ann-5");

    expect(eraseDataMock).toHaveBeenCalledWith("user-1", "ann-5");
  });

  it("deleteAnnotation() supports record names", async () => {
    const manager = createManager();

    await manager.deleteAnnotation("ann-5", {
      recordName: "shared-record",
    });

    expect(eraseDataMock).toHaveBeenCalledWith("shared-record", "ann-5");
  });

  it("listAnnotationsForChapter() paginates and sorts results", async () => {
    listDataByMarkerMock
      .mockResolvedValueOnce({
        success: true,
        items: [
          {
            address: "a1",
            data: createCommentAnnotation({ id: "b", order: 4 }),
          },
          {
            address: "a2",
            data: createCommentAnnotation({ id: "a", order: 1 }),
          },
        ],
      })
      .mockResolvedValueOnce({
        success: true,
        items: [
          {
            address: "a3",
            data: createCommentAnnotation({ id: "c" }),
          },
        ],
      })
      .mockResolvedValueOnce({
        success: true,
        items: [],
      });

    const manager = createManager();
    const annotations = await manager.listAnnotationsForChapter("GEN", 1);

    expect(listDataByMarkerMock).toHaveBeenNthCalledWith(
      1,
      "user-1",
      "publicRead:annotations/GEN/1",
      undefined
    );
    expect(listDataByMarkerMock).toHaveBeenNthCalledWith(
      2,
      "user-1",
      "publicRead:annotations/GEN/1",
      "a2"
    );
    expect(listDataByMarkerMock).toHaveBeenNthCalledWith(
      3,
      "user-1",
      "publicRead:annotations/GEN/1",
      "a3"
    );

    expect(annotations.map((a) => a.id)).toEqual(["a", "b", "c"]);
  });

  it("listAnnotationsForChapter() skips invalid records", async () => {
    listDataByMarkerMock
      .mockResolvedValueOnce({
        success: true,
        items: [
          {
            address: "a1",
            data: createCommentAnnotation({ id: "valid" }),
          },
          {
            address: "a2",
            data: {
              id: "invalid",
              bookId: "GEN",
              chapterNumber: 1,
              data: {
                type: "unsupported",
              },
            },
          },
        ],
      })
      .mockResolvedValueOnce({ success: true, items: [] });

    const manager = createManager();
    const annotations = await manager.listAnnotationsForChapter("GEN", 1);

    expect(annotations).toHaveLength(1);
    expect(annotations[0]?.id).toBe("valid");
  });

  describe("listAllAnnotations()", () => {
    it("collects annotations from across the whole record", async () => {
      const listAllData = vi.spyOn(os, "listAllData").mockResolvedValue({
        success: true,
        items: [
          {
            address: "ann-1",
            data: createCommentAnnotation({ id: "ann-1", bookId: "GEN" }),
          },
          {
            address: "ann-2",
            data: createCommentAnnotation({
              id: "ann-2",
              bookId: "JHN",
              chapterNumber: 3,
            }),
          },
        ],
      });
      const manager = createManager();

      const annotations = await manager.listAllAnnotations();

      // One sweep of the record, not one request per chapter.
      expect(listAllData).toHaveBeenCalledTimes(1);
      expect(listAllData).toHaveBeenCalledWith("user-1");
      expect(annotations.items.map((a) => a.id)).toEqual(["ann-1", "ann-2"]);
    });

    // The same record holds highlights, bookmarks and playlists. Only the
    // items that parse as an annotation may come back.
    it("steps over records that are not annotations", async () => {
      vi.spyOn(os, "listAllData").mockResolvedValue({
        success: true,
        items: [
          {
            address: "highlights:BSB/GEN/1",
            data: { highlights: [{ colorId: "color-1", verse: 1 }] },
          },
          { address: "bookmarks", data: { bookmarks: [] } },
          { address: "ann-1", data: createCommentAnnotation({ id: "ann-1" }) },
        ],
      });
      const manager = createManager();

      const annotations = await manager.listAllAnnotations();

      expect(annotations.items.map((a) => a.id)).toEqual(["ann-1"]);
    });

    it("returns nothing when signed out", async () => {
      login.userId.value = null;
      const listAllData = vi.spyOn(os, "listAllData");
      const manager = createManager();

      expect(await manager.listAllAnnotations()).toEqual({
        items: [],
        complete: true,
      });
      expect(listAllData).not.toHaveBeenCalled();
    });

    // Rejects rather than answering "no notes", so the Today feed can tell an
    // unreachable record from an empty one.
    it("rejects when the record can't be read", async () => {
      vi.spyOn(os, "listAllData").mockRejectedValue(
        new Error("Error listing data: server_error")
      );
      const manager = createManager();

      await expect(manager.listAllAnnotations()).rejects.toThrow(
        "server_error"
      );
    });
  });

  it("operations throw when login cannot resolve a user record", async () => {
    login.userId.value = null;
    login.login.mockResolvedValue({
      id: "user-after-login",
      email: "test@example.com",
    });
    const manager = createManager();

    await expect(
      manager.saveAnnotation(createCommentAnnotation())
    ).rejects.toThrow("Unable to resolve annotation record");
    await expect(manager.deleteAnnotation("ann-1")).rejects.toThrow(
      "Unable to resolve annotation record"
    );
    await expect(manager.listAnnotationsForChapter("GEN", 1)).rejects.toThrow(
      "Unable to resolve annotation record"
    );
  });

  it("save/delete/list throw when os call fails", async () => {
    recordDataMock.mockResolvedValueOnce({
      success: false,
      errorCode: "server_error",
    });
    eraseDataMock.mockResolvedValueOnce({
      success: false,
      errorCode: "not_allowed",
    });
    listDataByMarkerMock.mockResolvedValueOnce({
      success: false,
      errorCode: "server_error",
    });

    const manager = createManager();

    await expect(
      manager.saveAnnotation(createCommentAnnotation())
    ).rejects.toThrow("Error saving annotation: server_error");
    await expect(manager.deleteAnnotation("ann-1")).rejects.toThrow(
      "Error deleting annotation: not_allowed"
    );
    await expect(manager.listAnnotationsForChapter("GEN", 1)).rejects.toThrow(
      "Error listing annotations: server_error"
    );
  });

  describe("recordOverride", () => {
    function createManagerWithOverride(recordOverride: string) {
      return createAnnotationsManager(
        os,
        login,
        tabs,
        discover,
        recordOverride
      );
    }

    it("hasRecordOverride is false with no override, true with one", () => {
      expect(createManager().hasRecordOverride).toBe(false);
      expect(
        createManagerWithOverride("override-record").hasRecordOverride
      ).toBe(true);
    });

    it("saveAnnotation() uses the record override instead of the signed-in user's id", async () => {
      const manager = createManagerWithOverride("override-record");
      const annotation = createCommentAnnotation();

      const saved = await manager.saveAnnotation(annotation);

      expect(recordDataMock).toHaveBeenCalledWith(
        "override-record",
        "ann-1",
        saved,
        { marker: ["publicRead:annotations/GEN/1"] }
      );
    });

    it("saveAnnotation() still prefers an explicit query.recordName over the record override", async () => {
      const manager = createManagerWithOverride("override-record");
      const annotation = createCommentAnnotation();

      const saved = await manager.saveAnnotation(annotation, {
        recordName: "explicit-record",
      });

      expect(recordDataMock).toHaveBeenCalledWith(
        "explicit-record",
        "ann-1",
        saved,
        { marker: ["publicRead:annotations/GEN/1"] }
      );
    });

    it("saveAnnotation() does not require a signed-in user when a record override is set", async () => {
      login.userId.value = null;
      const manager = createManagerWithOverride("override-record");

      await manager.saveAnnotation(createCommentAnnotation());

      expect(login.login).not.toHaveBeenCalled();
      expect(recordDataMock).toHaveBeenCalledWith(
        "override-record",
        "ann-1",
        expect.any(Object),
        { marker: ["publicRead:annotations/GEN/1"] }
      );
    });

    it("deleteAnnotation() uses the record override instead of the signed-in user's id", async () => {
      const manager = createManagerWithOverride("override-record");

      await manager.deleteAnnotation("ann-5");

      expect(eraseDataMock).toHaveBeenCalledWith("override-record", "ann-5");
    });

    it("listAnnotationsForChapter() uses the record override instead of the signed-in user's id", async () => {
      const manager = createManagerWithOverride("override-record");

      await manager.listAnnotationsForChapter("GEN", 1);

      expect(listDataByMarkerMock).toHaveBeenCalledWith(
        "override-record",
        "publicRead:annotations/GEN/1",
        undefined
      );
    });

    it("getAnnotationsForChapter() loads via the record override, not the signed-in user's id", async () => {
      listDataByMarkerMock
        .mockResolvedValueOnce({
          success: true,
          items: [
            {
              address: "a1",
              data: createCommentAnnotation({ id: "override-note" }),
            },
          ],
        })
        .mockResolvedValueOnce({ success: true, items: [] });

      const manager = createManagerWithOverride("override-record");
      const view = manager.getAnnotationsForChapter("GEN", 1);
      expect(view.value).toEqual([]);

      await vi.waitFor(() => {
        expect(view.value.map((a) => a.id)).toEqual(["override-note"]);
      });

      expect(listDataByMarkerMock).toHaveBeenCalledWith(
        "override-record",
        "publicRead:annotations/GEN/1",
        undefined
      );
    });

    it("getAnnotationsForChapter() surfaces the override record's annotations when signed out, instead of an empty array", async () => {
      login.userId.value = null;
      listDataByMarkerMock
        .mockResolvedValueOnce({
          success: true,
          items: [
            {
              address: "a1",
              data: createCommentAnnotation({ id: "override-note" }),
            },
          ],
        })
        .mockResolvedValueOnce({ success: true, items: [] });

      const manager = createManagerWithOverride("override-record");
      const view = manager.getAnnotationsForChapter("GEN", 1);

      await vi.waitFor(() => {
        expect(view.value.map((a) => a.id)).toEqual(["override-note"]);
      });
    });

    it("saveEditingAnnotation() upserts into the override-keyed cache while signed out, so getAnnotationsForChapter reflects the save immediately", async () => {
      login.userId.value = null;
      const manager = createManagerWithOverride("override-record");
      manager.editAnnotation(createCommentAnnotation({ id: "a1" }));

      await manager.saveEditingAnnotation();

      expect(login.login).not.toHaveBeenCalled();
      expect(
        manager.getAnnotationsForChapter("GEN", 1).value.map((a) => a.id)
      ).toEqual(["a1"]);
    });
  });

  describe("getAnnotationsForChapter", () => {
    it("is empty when signed out", () => {
      login.userId.value = null;
      const manager = createManager();

      expect(manager.getAnnotationsForChapter("GEN", 1).value).toEqual([]);
      expect(listDataByMarkerMock).not.toHaveBeenCalled();
    });

    it("lazily loads via listAnnotationsForChapter on first access", async () => {
      listDataByMarkerMock
        .mockResolvedValueOnce({
          success: true,
          items: [
            { address: "a1", data: createCommentAnnotation({ id: "a1" }) },
          ],
        })
        .mockResolvedValueOnce({ success: true, items: [] });

      const manager = createManager();
      const view = manager.getAnnotationsForChapter("GEN", 1);
      expect(view.value).toEqual([]);

      await vi.waitFor(() => {
        expect(view.value.map((a) => a.id)).toEqual(["a1"]);
      });
    });

    it("returns the same signal identity for repeated calls with the same args", () => {
      const manager = createManager();
      const first = manager.getAnnotationsForChapter("GEN", 1);
      const second = manager.getAnnotationsForChapter("GEN", 1);
      expect(first).toBe(second);
    });

    it("reflects an account switch instead of leaking the previous account's data", async () => {
      listDataByMarkerMock.mockImplementation(
        async (recordName: string, _marker: string, lastAddress?: string) => {
          // Pagination terminates on the second call (`lastAddress` set) —
          // real behavior when there's exactly one page of results.
          if (lastAddress) {
            return { success: true, items: [] };
          }
          return {
            success: true,
            items:
              recordName === "user-1"
                ? [
                    {
                      address: "a1",
                      data: createCommentAnnotation({ id: "user-1-note" }),
                    },
                  ]
                : [
                    {
                      address: "a2",
                      data: createCommentAnnotation({ id: "user-2-note" }),
                    },
                  ],
          };
        }
      );

      const manager = createManager();
      const view = manager.getAnnotationsForChapter("GEN", 1);

      await vi.waitFor(() => {
        expect(view.value.map((a) => a.id)).toEqual(["user-1-note"]);
      });

      login.userId.value = "user-2";

      await vi.waitFor(() => {
        expect(view.value.map((a) => a.id)).toEqual(["user-2-note"]);
      });
    });
  });

  describe("keeping a friend's notes fresh", () => {
    const START = new Date("2026-10-01T10:00:00Z").getTime();
    let friendNotes: ReturnType<typeof createCommentAnnotation>[];
    let stopWatching: (() => void) | null;
    let page: ReturnType<typeof stubPageVisibility>;

    const friendReads = () =>
      listDataByMarkerMock.mock.calls.filter(
        ([recordName, , lastAddress]) =>
          recordName === "friend-user" && lastAddress === undefined
      ).length;
    /** Shows the friend's GEN 1 notes, as a render would. */
    const watch = (manager: ReturnType<typeof createManager>) => {
      const view = manager.getUserAnnotationsForChapter(
        "friend-user",
        "GEN",
        1
      );
      stopWatching = effect(() => void view.value);
      return view;
    };
    const ids = (view: { value: { id: string }[] }) =>
      view.value.map((a) => a.id);
    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(START);
      page = stubPageVisibility();
      friendNotes = [createCommentAnnotation({ id: "friend-note" })];
      stopWatching = null;
      listDataByMarkerMock.mockImplementation(
        async (recordName: string, _marker: string, lastAddress?: string) =>
          recordName === "friend-user" && !lastAddress
            ? {
                success: true,
                items: friendNotes.map((data) => ({ address: data.id, data })),
              }
            : { success: true, items: [] }
      );
    });

    afterEach(() => {
      stopWatching?.();
      page.restore();
      vi.useRealTimers();
    });

    it("reads them again when you come back to the app more than 30 seconds later", async () => {
      const view = watch(createManager());
      await vi.waitFor(() => expect(ids(view)).toEqual(["friend-note"]));

      friendNotes.push(createCommentAnnotation({ id: "new-friend-note" }));
      vi.setSystemTime(START + 31_000);
      page.leaveAndReturn();

      await vi.waitFor(() =>
        expect(ids(view)).toEqual(["friend-note", "new-friend-note"])
      );
      expect(friendReads()).toBe(2);
    });

    it("also reads them again when the window regains focus", async () => {
      const view = watch(createManager());
      await vi.waitFor(() => expect(ids(view)).toEqual(["friend-note"]));

      friendNotes.push(createCommentAnnotation({ id: "new-friend-note" }));
      vi.setSystemTime(START + 31_000);
      window.dispatchEvent(new Event("focus"));

      await vi.waitFor(() =>
        expect(ids(view)).toEqual(["friend-note", "new-friend-note"])
      );
    });

    it("doesn't read them when the page is hidden", async () => {
      const view = watch(createManager());
      await vi.waitFor(() => expect(ids(view)).toEqual(["friend-note"]));

      vi.setSystemTime(START + 31_000);
      page.set("hidden");
      await flush();

      expect(friendReads()).toBe(1);
    });

    it("doesn't read them again within 30 seconds of the last read", async () => {
      const view = watch(createManager());
      await vi.waitFor(() => expect(ids(view)).toEqual(["friend-note"]));

      vi.setSystemTime(START + 10_000);
      page.leaveAndReturn();
      await flush();

      expect(friendReads()).toBe(1);
    });

    it("doesn't read them when you come back while they're off screen", async () => {
      const view = watch(createManager());
      await vi.waitFor(() => expect(ids(view)).toEqual(["friend-note"]));
      stopWatching!();
      stopWatching = null;

      vi.setSystemTime(START + 31_000);
      page.leaveAndReturn();
      await flush();

      expect(friendReads()).toBe(1);
    });

    it("reads them again when they come back on screen more than 30 seconds later", async () => {
      const manager = createManager();
      const view = watch(manager);
      await vi.waitFor(() => expect(ids(view)).toEqual(["friend-note"]));
      stopWatching!();

      friendNotes.push(createCommentAnnotation({ id: "new-friend-note" }));
      vi.setSystemTime(START + 31_000);
      watch(manager);

      await vi.waitFor(() =>
        expect(ids(view)).toEqual(["friend-note", "new-friend-note"])
      );
    });

    it("keeps showing the notes it has when a re-read fails", async () => {
      const view = watch(createManager());
      await vi.waitFor(() => expect(ids(view)).toEqual(["friend-note"]));

      listDataByMarkerMock.mockResolvedValue({
        success: false,
        errorCode: "server_error",
        errorMessage: "Down.",
      });
      vi.setSystemTime(START + 31_000);
      page.leaveAndReturn();
      await vi.waitFor(() => expect(friendReads()).toBe(2));
      await flush();

      expect(ids(view)).toEqual(["friend-note"]);
    });
  });

  describe("reading a friend's chapter", () => {
    /** Lists `items` as one page, then an empty one past its last address. */
    const listOnePage = (items: { address: string; data: unknown }[]) =>
      listDataByMarkerMock.mockImplementation(
        async (_record: string, _marker: string, lastAddress?: string) => ({
          success: true,
          items: lastAddress ? [] : items,
          totalCount: items.length,
        })
      );

    const listingsFor = (record: string) =>
      listDataByMarkerMock.mock.calls.filter(([r]) => r === record);
    const friendListings = () => listingsFor("friend-user");

    it("skips a chapter that leaves the screen while waiting its turn, and reads it once it's back", async () => {
      let finishFriendA!: () => void;
      const friendAReading = new Promise<void>((resolve) => {
        finishFriendA = resolve;
      });
      listDataByMarkerMock.mockImplementation(
        async (record: string, _marker: string, lastAddress?: string) => {
          if (record === "friend-a" && !lastAddress) {
            await friendAReading;
          }
          const id = `${record}-note`;
          return {
            success: true,
            items: lastAddress
              ? []
              : [{ address: id, data: createCommentAnnotation({ id }) }],
            totalCount: 1,
          };
        }
      );
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      const manager = createAnnotationsManager(
        os,
        login,
        tabs,
        discover,
        undefined,
        { friendReads: createFriendReadLimiter(1) }
      );
      const ids = (view: { value: Annotation[] }) =>
        view.value.map((a) => a.id);
      const friendA = manager.getUserAnnotationsForChapter(
        "friend-a",
        "GEN",
        1
      );
      const friendB = manager.getUserAnnotationsForChapter(
        "friend-b",
        "GEN",
        1
      );
      const stopShowingA = effect(() => void friendA.value);
      let stopShowingB = effect(() => void friendB.value);

      try {
        await vi.waitFor(() => expect(listingsFor("friend-a")).toHaveLength(1));
        // Friend B's chapter is swiped past while it waits for friend A's.
        stopShowingB();
        finishFriendA();

        await vi.waitFor(() => expect(ids(friendA)).toEqual(["friend-a-note"]));
        expect(listingsFor("friend-b")).toHaveLength(0);
        expect(consoleError).not.toHaveBeenCalled();

        stopShowingB = effect(() => void friendB.value);
        await vi.waitFor(() => expect(ids(friendB)).toEqual(["friend-b-note"]));
      } finally {
        stopShowingA();
        stopShowingB();
        consoleError.mockRestore();
      }
    });

    it("reads a friend's notes again as their own when you sign in as them", async () => {
      let friendsNoteId = "before";
      listDataByMarkerMock.mockImplementation(
        async (record: string, _marker: string, lastAddress?: string) => ({
          success: true,
          items:
            record === "friend-user" && !lastAddress
              ? [
                  {
                    address: friendsNoteId,
                    data: createCommentAnnotation({ id: friendsNoteId }),
                  },
                ]
              : [],
          totalCount: record === "friend-user" ? 1 : 0,
        })
      );
      const manager = createManager();
      const asFriend = manager.getUserAnnotationsForChapter(
        "friend-user",
        "GEN",
        1
      );
      await vi.waitFor(() =>
        expect(asFriend.value.map((a) => a.id)).toEqual(["before"])
      );
      friendsNoteId = "after";

      // The same device, now signed in as that friend.
      login.userId.value = "friend-user";
      const asThemselves = manager.getAnnotationsForChapter("GEN", 1);

      await vi.waitFor(() =>
        expect(asThemselves.value.map((a) => a.id)).toEqual(["after"])
      );
    });

    // A failed read leaves the entry marked failed, which nothing retries
    // for the signed-in user's own notes once the entry is theirs.
    it("reads a friend's notes as their own when you sign in as them, even after reading them as a friend failed", async () => {
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      listDataByMarkerMock.mockImplementation(
        async (record: string, _marker: string, lastAddress?: string) => ({
          success: true,
          items:
            record === "friend-user" && !lastAddress
              ? [
                  {
                    address: "their-note",
                    data: createCommentAnnotation({ id: "their-note" }),
                  },
                ]
              : [],
          totalCount: record === "friend-user" ? 1 : 0,
        })
      );
      listDataByMarkerMock.mockRejectedValueOnce(new Error("offline"));
      const manager = createManager();
      manager.getUserAnnotationsForChapter("friend-user", "GEN", 1);
      await vi.waitFor(() => expect(consoleError).toHaveBeenCalled());

      // The same device, now signed in as that friend.
      login.userId.value = "friend-user";
      const asThemselves = manager.getAnnotationsForChapter("GEN", 1);

      await vi.waitFor(() =>
        expect(asThemselves.value.map((a) => a.id)).toEqual(["their-note"])
      );
      consoleError.mockRestore();
    });

    it("reads every page of a friend's notes when the whole read takes longer than the timeout", async () => {
      // Each page takes three quarters of the timeout, so the whole read
      // takes longer than it while every page still makes progress.
      const slowPage = () =>
        new Promise((resolve) =>
          setTimeout(resolve, (FRIEND_READ_TIMEOUT_MS * 3) / 4)
        );
      listDataByMarkerMock.mockImplementation(
        async (record: string, _marker: string, lastAddress?: string) => {
          await slowPage();
          const id = lastAddress ? "second" : "first";
          return {
            success: true,
            items:
              record === "friend-user"
                ? [{ address: id, data: createCommentAnnotation({ id }) }]
                : [],
            totalCount: record === "friend-user" ? 2 : 0,
          };
        }
      );
      const manager = createManager();
      vi.useFakeTimers();
      try {
        const view = manager.getUserAnnotationsForChapter(
          "friend-user",
          "GEN",
          1
        );

        await vi.advanceTimersByTimeAsync(FRIEND_READ_TIMEOUT_MS * 2);

        expect(view.value.map((a) => a.id).sort()).toEqual(["first", "second"]);
      } finally {
        vi.useRealTimers();
      }
    });

    it("asks once when the first page holds the whole listing", async () => {
      listOnePage([
        { address: "a1", data: createCommentAnnotation({ id: "a1" }) },
      ]);
      const manager = createManager();

      const view = manager.getUserAnnotationsForChapter(
        "friend-user",
        "GEN",
        1
      );

      await vi.waitFor(() =>
        expect(view.value.map((a) => a.id)).toEqual(["a1"])
      );
      expect(friendListings()).toHaveLength(1);
    });

    it("counts a record it can't read toward the total, so it still stops", async () => {
      listOnePage([
        { address: "a1", data: createCommentAnnotation({ id: "a1" }) },
        { address: "a2", data: { not: "a note" } },
      ]);
      const manager = createManager();

      const view = manager.getUserAnnotationsForChapter(
        "friend-user",
        "GEN",
        1
      );

      await vi.waitFor(() =>
        expect(view.value.map((a) => a.id)).toEqual(["a1"])
      );
      expect(friendListings()).toHaveLength(1);
    });
  });

  describe("visibleAnnotationsForChapter", () => {
    beforeEach(() => {
      listDataByMarkerMock.mockImplementation(
        async (recordName: string, _marker: string, lastAddress?: string) => {
          if (lastAddress) {
            return { success: true, items: [] };
          }
          const id = { "user-1": "my-note", "friend-user": "friend-note" }[
            recordName
          ];
          return {
            success: true,
            items: id
              ? [{ address: id, data: createCommentAnnotation({ id }) }]
              : [],
          };
        }
      );
    });

    const visibleIds = (manager: AnnotationsManager) =>
      computed(() =>
        manager.visibleAnnotationsForChapter("GEN", 1).map((a) => a.id)
      );

    it("includes each friend's notes alongside your own", async () => {
      const manager = createAnnotationsManager(
        os,
        login,
        tabs,
        discover,
        undefined,
        {
          friendIds: signal(["friend-user"]),
        }
      );

      const ids = visibleIds(manager);

      await vi.waitFor(() =>
        expect([...ids.value].sort()).toEqual(["friend-note", "my-note"])
      );
    });

    it("follows the friends list as it changes", async () => {
      const friendIds = signal<string[]>([]);
      const manager = createAnnotationsManager(
        os,
        login,
        tabs,
        discover,
        undefined,
        {
          friendIds,
        }
      );
      const ids = visibleIds(manager);
      await vi.waitFor(() => expect(ids.value).toEqual(["my-note"]));

      friendIds.value = ["friend-user"];
      await vi.waitFor(() =>
        expect([...ids.value].sort()).toEqual(["friend-note", "my-note"])
      );

      friendIds.value = [];
      expect(ids.value).toEqual(["my-note"]);
    });

    it("is only your own notes when no friends list is given", async () => {
      const ids = visibleIds(createManager());

      await vi.waitFor(() => expect(ids.value).toEqual(["my-note"]));
      expect(listDataByMarkerMock).not.toHaveBeenCalledWith(
        "friend-user",
        expect.anything(),
        expect.anything()
      );
    });
  });

  describe("visibleAnnotationsForChapter with replies", () => {
    const reply = (id: string, replyTo: string) =>
      createCommentAnnotation({
        id,
        data: { type: "comment", html: "<p>Reply</p>", replyTo },
      });

    function mockChapterNotes(byUser: Record<string, Annotation[]>) {
      listDataByMarkerMock.mockImplementation(
        async (recordName: string, _marker: string, lastAddress?: string) => {
          if (lastAddress) {
            return { success: true, items: [] };
          }
          return {
            success: true,
            items: (byUser[recordName] ?? []).map((a) => ({
              address: a.id,
              data: a,
            })),
          };
        }
      );
    }

    function visibleIds() {
      const manager = createAnnotationsManager(
        os,
        login,
        tabs,
        discover,
        undefined,
        { friendIds: signal(["friend-user"]) }
      );
      return computed(() =>
        manager
          .visibleAnnotationsForChapter("GEN", 1)
          .map((a) => a.id)
          .sort()
      );
    }

    function createManagerWithFriend() {
      return createAnnotationsManager(os, login, tabs, discover, undefined, {
        friendIds: signal(["friend-user"]),
      });
    }

    describe("loadVisibleAnnotationsForChapter", () => {
      it("waits for your notes and your friends' before answering", async () => {
        mockChapterNotes({
          "user-1": [createCommentAnnotation({ id: "my-note" })],
          "friend-user": [reply("friend-reply", "my-note")],
        });

        const notes =
          await createManagerWithFriend().loadVisibleAnnotationsForChapter(
            "GEN",
            1
          );

        expect(notes?.map((a) => a.id).sort()).toEqual([
          "friend-reply",
          "my-note",
        ]);
      });

      it("keeps a reply whose note is gone", async () => {
        mockChapterNotes({
          "user-1": [reply("my-reply", "deleted-note")],
        });

        const notes =
          await createManagerWithFriend().loadVisibleAnnotationsForChapter(
            "GEN",
            1
          );

        expect(notes?.map((a) => a.id)).toEqual(["my-reply"]);
      });

      it("answers null when a friend's notes couldn't be read, rather than an incomplete list", async () => {
        const errorSpy = vi
          .spyOn(console, "error")
          .mockImplementation(() => {});
        listDataByMarkerMock.mockImplementation(async (recordName: string) =>
          recordName === "friend-user"
            ? { success: false, errorCode: "server_error" }
            : {
                success: true,
                items: [
                  {
                    address: "my-note",
                    data: createCommentAnnotation({ id: "my-note" }),
                  },
                ],
                totalCount: 1,
              }
        );

        const notes =
          await createManagerWithFriend().loadVisibleAnnotationsForChapter(
            "GEN",
            1
          );

        expect(notes).toBeNull();
        errorSpy.mockRestore();
      });

      it("answers null while the friends list hasn't loaded, since a friend's notes may be missing", async () => {
        mockChapterNotes({
          "user-1": [createCommentAnnotation({ id: "my-note" })],
        });
        const manager = createAnnotationsManager(
          os,
          login,
          tabs,
          discover,
          undefined,
          { friendIds: signal([]), friendsLoaded: signal(false) }
        );

        expect(
          await manager.loadVisibleAnnotationsForChapter("GEN", 1)
        ).toBeNull();
      });

      describe("with a friend's chapter read earlier", () => {
        const START = Date.UTC(2026, 10, 1);
        const replyIds = (notes: Annotation[] | null) =>
          notes
            ?.filter((a) => a.data.replyTo)
            .map((a) => a.id)
            .sort();

        beforeEach(() => {
          vi.useFakeTimers({ toFake: ["Date"] });
          vi.setSystemTime(START);
        });

        afterEach(() => {
          vi.useRealTimers();
        });

        it("includes a reply a friend added once that copy is over 30 seconds old", async () => {
          const byUser = {
            "user-1": [createCommentAnnotation({ id: "my-note" })],
            "friend-user": [reply("first-reply", "my-note")],
          };
          mockChapterNotes(byUser);
          const manager = createManagerWithFriend();
          expect(
            replyIds(await manager.loadVisibleAnnotationsForChapter("GEN", 1))
          ).toEqual(["first-reply"]);

          byUser["friend-user"] = [
            reply("first-reply", "my-note"),
            reply("second-reply", "my-note"),
          ];
          vi.setSystemTime(START + 31_000);

          expect(
            replyIds(await manager.loadVisibleAnnotationsForChapter("GEN", 1))
          ).toEqual(["first-reply", "second-reply"]);
        });

        it("tries a friend's read that failed again on the next load", async () => {
          const errorSpy = vi
            .spyOn(console, "error")
            .mockImplementation(() => {});
          let friendReadFails = true;
          listDataByMarkerMock.mockImplementation(
            async (
              recordName: string,
              _marker: string,
              lastAddress?: string
            ) => {
              if (lastAddress) {
                return { success: true, items: [] };
              }
              if (recordName === "friend-user") {
                return friendReadFails
                  ? { success: false, errorCode: "server_error" }
                  : {
                      success: true,
                      items: [
                        {
                          address: "friend-reply",
                          data: reply("friend-reply", "my-note"),
                        },
                      ],
                    };
              }
              const mine = createCommentAnnotation({ id: "my-note" });
              return {
                success: true,
                items: [{ address: mine.id, data: mine }],
              };
            }
          );
          const manager = createManagerWithFriend();
          expect(
            await manager.loadVisibleAnnotationsForChapter("GEN", 1)
          ).toBeNull();

          friendReadFails = false;

          expect(
            replyIds(await manager.loadVisibleAnnotationsForChapter("GEN", 1))
          ).toEqual(["friend-reply"]);
          errorSpy.mockRestore();
        });
      });
    });

    it("keeps a friend's reply to one of your notes", async () => {
      mockChapterNotes({
        "user-1": [createCommentAnnotation({ id: "my-note" })],
        "friend-user": [reply("friend-reply", "my-note")],
      });

      const ids = visibleIds();

      await vi.waitFor(() =>
        expect(ids.value).toEqual(["friend-reply", "my-note"])
      );
    });

    it("keeps a friend's reply to a note you can't see", async () => {
      mockChapterNotes({
        "user-1": [createCommentAnnotation({ id: "my-note" })],
        "friend-user": [
          createCommentAnnotation({ id: "friend-note" }),
          reply("friend-reply", "stranger-note"),
        ],
      });

      const ids = visibleIds();

      await vi.waitFor(() =>
        expect(ids.value).toEqual(["friend-note", "friend-reply", "my-note"])
      );
    });

    it("keeps your reply once the note it answered is gone", async () => {
      mockChapterNotes({
        "user-1": [
          createCommentAnnotation({ id: "my-note" }),
          reply("my-reply", "deleted-note"),
        ],
      });

      const ids = visibleIds();

      await vi.waitFor(() =>
        expect(ids.value).toEqual(["my-note", "my-reply"])
      );
    });
  });

  describe("getUserAnnotationsForChapter", () => {
    const mockPerUserAnnotations = () => {
      listDataByMarkerMock.mockImplementation(
        async (recordName: string, _marker: string, lastAddress?: string) => {
          // Pagination terminates on the second call (`lastAddress` set) —
          // real behavior when there's exactly one page of results.
          if (lastAddress) {
            return { success: true, items: [] };
          }
          if (recordName === "user-1") {
            return {
              success: true,
              items: [
                {
                  address: "a1",
                  data: createCommentAnnotation({ id: "user-1-note" }),
                },
              ],
            };
          }
          if (recordName === "friend-user") {
            return {
              success: true,
              items: [
                {
                  address: "a2",
                  data: createCommentAnnotation({ id: "friend-note" }),
                },
              ],
            };
          }
          return { success: true, items: [] };
        }
      );
    };

    it("reads annotations from the named account's record", async () => {
      mockPerUserAnnotations();
      const manager = createManager();

      const view = manager.getUserAnnotationsForChapter(
        "friend-user",
        "GEN",
        1
      );

      await vi.waitFor(() => {
        expect(view.value.map((a) => a.id)).toEqual(["friend-note"]);
      });

      expect(listDataByMarkerMock).toHaveBeenCalledWith(
        "friend-user",
        "publicRead:annotations/GEN/1",
        undefined
      );
    });

    it("stays pinned to that account when the signed-in account changes", async () => {
      mockPerUserAnnotations();
      const manager = createManager();

      const view = manager.getUserAnnotationsForChapter(
        "friend-user",
        "GEN",
        1
      );
      await vi.waitFor(() => {
        expect(view.value.map((a) => a.id)).toEqual(["friend-note"]);
      });

      login.userId.value = "user-2";

      // Unlike `getAnnotationsForChapter`, this view does not follow the
      // signed-in account — it still shows the friend's annotations.
      expect(view.value.map((a) => a.id)).toEqual(["friend-note"]);
    });

    it("keeps a friend's cached annotations across a sign-in", async () => {
      mockPerUserAnnotations();
      const manager = createManager();

      manager.getUserAnnotationsForChapter("friend-user", "GEN", 1);
      await vi.waitFor(() => {
        expect(listDataByMarkerMock).toHaveBeenCalledWith(
          "friend-user",
          "publicRead:annotations/GEN/1",
          undefined
        );
      });
      const callsAfterFirstLoad = listDataByMarkerMock.mock.calls.length;

      // The account-switch sweep must not evict explicitly-requested entries,
      // or every sign-in would force a re-read of every friend.
      login.userId.value = "user-2";

      manager.getUserAnnotationsForChapter("friend-user", "GEN", 1);
      expect(listDataByMarkerMock.mock.calls.length).toBe(callsAfterFirstLoad);
    });

    it("returns the same signal for repeated calls", () => {
      mockPerUserAnnotations();
      const manager = createManager();

      expect(
        manager.getUserAnnotationsForChapter("friend-user", "GEN", 1)
      ).toBe(manager.getUserAnnotationsForChapter("friend-user", "GEN", 1));
    });

    it("keeps different accounts' annotations separate for the same chapter", async () => {
      mockPerUserAnnotations();
      const manager = createManager();

      const mine = manager.getUserAnnotationsForChapter("user-1", "GEN", 1);
      const theirs = manager.getUserAnnotationsForChapter(
        "friend-user",
        "GEN",
        1
      );

      await vi.waitFor(() => {
        expect(mine.value.map((a) => a.id)).toEqual(["user-1-note"]);
        expect(theirs.value.map((a) => a.id)).toEqual(["friend-note"]);
      });
    });
  });

  describe("createNewAnnotation", () => {
    it("no-ops and warns when signed out and login is declined", async () => {
      login.userId.value = null;
      login.login.mockResolvedValue(null);
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const manager = createManager();

      await manager.createNewAnnotation();

      expect(manager.editingAnnotation.value).toBeNull();
      expect(warn).toHaveBeenCalled();
    });

    it("does not prompt to sign in while offline, where it could only fail", async () => {
      login.userId.value = null;
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const manager = createManager();
      window.dispatchEvent(new Event("offline"));

      await manager.createNewAnnotation();

      // No store here (jsdom has no IndexedDB), so there is nowhere to put the
      // note either — say so rather than opening a sign-in that cannot work.
      expect(login.login).not.toHaveBeenCalled();
      expect(manager.editingAnnotation.value).toBeNull();
      expect(warn).toHaveBeenCalled();
      manager.sync.dispose();
    });

    it("no-ops and warns when there is no active tab", async () => {
      tabs = createMockTabsManager(null);
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const manager = createManager();

      await manager.createNewAnnotation();

      expect(manager.editingAnnotation.value).toBeNull();
      expect(warn).toHaveBeenCalled();
    });

    it("no-ops and warns when the active tab has no chapter loaded", async () => {
      tab = createMockTab({ bookId: null });
      tabs = createMockTabsManager(tab);
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const manager = createManager();

      await manager.createNewAnnotation();

      expect(manager.editingAnnotation.value).toBeNull();
      expect(warn).toHaveBeenCalled();
    });

    it("tells the caller only when there's no chapter to put the note on", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const onNoChapter = vi.fn();

      tabs = createMockTabsManager(null);
      await createManager().createNewAnnotation({ onNoChapter });
      tabs = createMockTabsManager(createMockTab({ bookId: null }));
      await createManager().createNewAnnotation({ onNoChapter });
      expect(onNoChapter).toHaveBeenCalledTimes(2);

      login.userId.value = null;
      login.login.mockResolvedValue(null);
      await createManager().createNewAnnotation({ onNoChapter });
      login.userId.value = "user-1";
      tabs = createMockTabsManager(createMockTab({ bookId: "EXO" }));
      await createManager().createNewAnnotation({ onNoChapter });
      expect(onNoChapter).toHaveBeenCalledTimes(2);
    });

    it("leaves the screen it was started from only once the draft opens", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const onStarted = vi.fn();

      login.userId.value = null;
      login.login.mockResolvedValue(null);
      await createManager().createNewAnnotation({ onStarted });
      expect(onStarted).not.toHaveBeenCalled();

      login.userId.value = "user-1";
      tabs = createMockTabsManager(createMockTab({ bookId: null }));
      await createManager().createNewAnnotation({ onStarted });
      expect(onStarted).not.toHaveBeenCalled();

      tabs = createMockTabsManager(createMockTab({ bookId: "EXO" }));
      const manager = createManager();
      await manager.createNewAnnotation({ onStarted });
      expect(onStarted).toHaveBeenCalledTimes(1);
      expect(manager.editingAnnotation.value).not.toBeNull();
    });

    it("goes back to the screen it was started from once the note is saved or cancelled", async () => {
      const manager = createManager();
      const onDone = vi.fn();

      await manager.createNewAnnotation({ onDone });
      manager.cancelEditingAnnotation();
      expect(onDone).toHaveBeenCalledTimes(1);

      await manager.createNewAnnotation({ onDone });
      const draft = manager.editingAnnotation.value!;
      manager.editingAnnotation.value = {
        ...draft,
        data: { ...draft.data, html: "<p>A note</p>" },
      };
      await manager.saveEditingAnnotation();
      expect(onDone).toHaveBeenCalledTimes(2);
    });

    it("forgets where to go back to when another note is opened over the draft", async () => {
      const manager = createManager();
      const onDone = vi.fn();

      await manager.createNewAnnotation({ onDone });
      manager.editAnnotation(createCommentAnnotation({ id: "other" }));
      manager.cancelEditingAnnotation();

      expect(onDone).not.toHaveBeenCalled();
    });

    it("starts a whole-chapter draft on the active tab's chapter and switches the view", async () => {
      tab = createMockTab({ bookId: "EXO", chapterNumber: 3 });
      tabs = createMockTabsManager(tab);
      const manager = createManager();

      await manager.createNewAnnotation();

      const draft = manager.editingAnnotation.value;
      expect(draft?.bookId).toBe("EXO");
      expect(draft?.chapterNumber).toBe(3);
      expect(draft?.verseNumber).toBeNull();
      expect(draft?.endVerseNumber).toBeNull();
      expect(draft?.verseNumbers).toBeNull();
      expect(draft?.data).toMatchObject({ type: "comment", html: "" });
      expect(discover.view.value).toBe("create_annotation");
    });

    it("targets the passage shown beside the tab's own when its verses are selected, as in a compare step", async () => {
      tab = createMockTab({
        bookId: "GEN",
        chapterNumber: 1,
        selectedVerses: [
          { bookId: "GEN", chapterNumber: 1, verse: { number: 1 } },
        ],
      });
      tabs = createMockTabsManager(tab);
      const second = createMockTab({
        bookId: "JHN",
        chapterNumber: 1,
        selectedVerses: [
          { bookId: "JHN", chapterNumber: 1, verse: { number: 3 } },
        ],
      }).readingState;
      tabs.attachReadingState(tab, second);
      const manager = createManager();

      await manager.createNewAnnotation();

      expect(manager.editingAnnotation.value).toMatchObject({
        bookId: "JHN",
        chapterNumber: 1,
        verseNumber: 3,
      });

      // Selecting in the tab's own passage moves the draft back to it.
      (tab.readingState.selectedVerses as Signal<unknown[]>).value = [
        { bookId: "GEN", chapterNumber: 1, verse: { number: 2 } },
      ];
      expect(manager.editingAnnotation.value).toMatchObject({
        bookId: "GEN",
        chapterNumber: 1,
        verseNumber: 2,
      });
    });

    it("pre-fills verse targeting from the reader's current text selection", async () => {
      tab = createMockTab({
        bookId: "GEN",
        chapterNumber: 1,
        selectedVerses: [
          { bookId: "GEN", chapterNumber: 1, verse: { number: 5 } },
          { bookId: "GEN", chapterNumber: 1, verse: { number: 7 } },
          { bookId: "GEN", chapterNumber: 1, verse: { number: 6 } },
        ],
      });
      tabs = createMockTabsManager(tab);
      const manager = createManager();

      await manager.createNewAnnotation();

      const draft = manager.editingAnnotation.value;
      expect(draft?.verseNumber).toBe(5);
      expect(draft?.endVerseNumber).toBe(7);
      expect(draft?.verseNumbers).toEqual([5, 6, 7]);
    });

    it("preserves gaps in a non-contiguous selection instead of collapsing to a range", async () => {
      tab = createMockTab({
        bookId: "GEN",
        chapterNumber: 1,
        selectedVerses: [
          { bookId: "GEN", chapterNumber: 1, verse: { number: 3 } },
          { bookId: "GEN", chapterNumber: 1, verse: { number: 7 } },
          { bookId: "GEN", chapterNumber: 1, verse: { number: 5 } },
          { bookId: "GEN", chapterNumber: 1, verse: { number: 4 } },
        ],
      });
      tabs = createMockTabsManager(tab);
      const manager = createManager();

      await manager.createNewAnnotation();

      const draft = manager.editingAnnotation.value;
      expect(draft?.verseNumber).toBe(3);
      expect(draft?.endVerseNumber).toBe(7);
      expect(draft?.verseNumbers).toEqual([3, 4, 5, 7]);
    });

    it("ignores selected verses that belong to a different chapter", async () => {
      tab = createMockTab({
        bookId: "GEN",
        chapterNumber: 1,
        selectedVerses: [
          { bookId: "GEN", chapterNumber: 2, verse: { number: 5 } },
        ],
      });
      tabs = createMockTabsManager(tab);
      const manager = createManager();

      await manager.createNewAnnotation();

      const draft = manager.editingAnnotation.value;
      expect(draft?.verseNumber).toBeNull();
      expect(draft?.endVerseNumber).toBeNull();
      expect(draft?.verseNumbers).toBeNull();
    });

    it("keeps a new draft's verse targeting live-synced to the selection while composing", async () => {
      tab = createMockTab({ bookId: "GEN", chapterNumber: 1 });
      tabs = createMockTabsManager(tab);
      const manager = createManager();

      await manager.createNewAnnotation();
      expect(manager.editingAnnotation.value?.verseNumber).toBeNull();

      tab.readingState.selectedVerses.value = [
        { bookId: "GEN", chapterNumber: 1, verse: { number: 5 } },
      ] as never;

      expect(manager.editingAnnotation.value?.verseNumber).toBe(5);
      expect(manager.editingAnnotation.value?.endVerseNumber).toBeNull();
      expect(manager.editingAnnotation.value?.verseNumbers).toEqual([5]);

      tab.readingState.selectedVerses.value = [
        { bookId: "GEN", chapterNumber: 1, verse: { number: 3 } },
        { bookId: "GEN", chapterNumber: 1, verse: { number: 7 } },
        { bookId: "GEN", chapterNumber: 1, verse: { number: 5 } },
      ] as never;

      expect(manager.editingAnnotation.value?.verseNumber).toBe(3);
      expect(manager.editingAnnotation.value?.endVerseNumber).toBe(7);
      expect(manager.editingAnnotation.value?.verseNumbers).toEqual([3, 5, 7]);

      tab.readingState.selectedVerses.value = [];

      expect(manager.editingAnnotation.value?.verseNumber).toBeNull();
      expect(manager.editingAnnotation.value?.endVerseNumber).toBeNull();
      expect(manager.editingAnnotation.value?.verseNumbers).toBeNull();
    });

    describe("when the reader switches translation mid-draft", () => {
      function catalog(...books: Array<[id: string, chapters: number]>) {
        return {
          books: books.map(([id, numberOfChapters]) => ({
            id,
            firstChapterNumber: 1,
            numberOfChapters,
          })),
        } as unknown as TranslationBooks;
      }
      const fullBible = catalog(["GEN", 50], ["EXO", 40], ["JHN", 21]);
      const newTestamentOnly = catalog(["MAT", 28], ["JHN", 21]);

      // Signing in mid-draft does this when the account prefers another
      // translation: the reader moves to it and clears its selection in one
      // go, the same way `BibleReadingManager` applies a new position. The
      // reader's book catalog follows the translation in the same step.
      async function draftOnVerse3ThenSwitchTranslation(
        landsOn: { bookId: string; chapterNumber: number } = {
          bookId: "GEN",
          chapterNumber: 1,
        },
        books: TranslationBooks | null = fullBible,
        startsOn: { bookId: string; chapterNumber: number } = {
          bookId: "GEN",
          chapterNumber: 1,
        }
      ) {
        tab = createMockTab({
          ...startsOn,
          selectedVerses: [{ ...startsOn, verse: { number: 3 } }],
        });
        tabs = createMockTabsManager(tab);
        const manager = createManager();
        await manager.createNewAnnotation();

        batch(() => {
          tab.readingState.translationId.value = "KJV";
          (
            tab.readingState.translationBooks as Signal<TranslationBooks | null>
          ).value = books;
          tab.readingState.bookId.value = landsOn.bookId;
          tab.readingState.chapterNumber.value = landsOn.chapterNumber;
          tab.readingState.clearSelectedVerses();
        });
        return manager;
      }

      /** What the form's Save does: write the text into the draft, then save. */
      async function writeAndSave(
        manager: ReturnType<typeof createManager>,
        html: string
      ) {
        const draft = manager.editingAnnotation.value!;
        manager.editingAnnotation.value = {
          ...draft,
          data: { ...draft.data, html },
        };
        await manager.saveEditingAnnotation();
      }

      it("saves the note on the verse it was started on", async () => {
        const manager = await draftOnVerse3ThenSwitchTranslation();

        await writeAndSave(manager, "<p>Let there be light</p>");

        const [saved] = manager.getAnnotationsForChapter("GEN", 1).value;
        expect(saved).toMatchObject({
          bookId: "GEN",
          chapterNumber: 1,
          verseNumber: 3,
          verseNumbers: [3],
          data: { html: "<p>Let there be light</p>" },
        });
      });

      it("stays on its passage when the new translation lacks the book and the reader falls back to another", async () => {
        // A New Testament-only translation has no Genesis, so the reader lands
        // on its first book instead.
        const manager = await draftOnVerse3ThenSwitchTranslation(
          { bookId: "MAT", chapterNumber: 1 },
          newTestamentOnly
        );

        expect(manager.editingAnnotation.value).toMatchObject({
          bookId: "GEN",
          chapterNumber: 1,
          verseNumbers: [3],
        });

        await writeAndSave(manager, "<p>Let there be light</p>");

        expect(manager.getAnnotationsForChapter("GEN", 1).value).toMatchObject([
          { verseNumber: 3, verseNumbers: [3] },
        ]);
        expect(manager.getAnnotationsForChapter("MAT", 1).value).toEqual([]);
      });

      it("moves to a verse selected in the book the reader fell back to", async () => {
        const manager = await draftOnVerse3ThenSwitchTranslation(
          { bookId: "MAT", chapterNumber: 1 },
          newTestamentOnly
        );

        tab.readingState.selectedVerses.value = [
          { bookId: "MAT", chapterNumber: 1, verse: { number: 5 } },
        ] as never;

        expect(manager.editingAnnotation.value).toMatchObject({
          bookId: "MAT",
          chapterNumber: 1,
          verseNumbers: [5],
        });
      });

      it("keeps its verses when Back returns the reader from the fallback to the note's passage", async () => {
        const manager = await draftOnVerse3ThenSwitchTranslation(
          { bookId: "MAT", chapterNumber: 1 },
          newTestamentOnly
        );

        batch(() => {
          tab.readingState.translationId.value = "BSB";
          (
            tab.readingState.translationBooks as Signal<TranslationBooks | null>
          ).value = fullBible;
          tab.readingState.bookId.value = "GEN";
          tab.readingState.chapterNumber.value = 1;
        });

        await writeAndSave(manager, "<p>Let there be light</p>");

        expect(manager.getAnnotationsForChapter("GEN", 1).value).toMatchObject([
          { translationId: "BSB", verseNumber: 3, verseNumbers: [3] },
        ]);
      });

      it("stays on its passage when the fallback book keeps the reader's chapter number", async () => {
        // Restoring the profile's translation after signing in keeps the
        // chapter number when it falls back to the translation's first book.
        const manager = await draftOnVerse3ThenSwitchTranslation(
          { bookId: "MAT", chapterNumber: 19 },
          newTestamentOnly,
          { bookId: "LEV", chapterNumber: 19 }
        );

        await writeAndSave(manager, "<p>Be holy</p>");

        expect(manager.getAnnotationsForChapter("LEV", 19).value).toMatchObject(
          [{ verseNumber: 3, verseNumbers: [3] }]
        );
        expect(manager.getAnnotationsForChapter("MAT", 19).value).toEqual([]);
      });

      it("follows the reader to a passage chosen in a translation that lacks the note's book", async () => {
        // Back to Matthew 5 read earlier in a New Testament-only translation:
        // the reader didn't fall back, the user went there.
        const manager = await draftOnVerse3ThenSwitchTranslation(
          { bookId: "MAT", chapterNumber: 5 },
          newTestamentOnly,
          { bookId: "LEV", chapterNumber: 19 }
        );

        await writeAndSave(manager, "<p>Blessed are the poor in spirit</p>");

        expect(manager.getAnnotationsForChapter("MAT", 5).value).toMatchObject([
          { verseNumber: null, verseNumbers: null },
        ]);
        expect(manager.getAnnotationsForChapter("LEV", 19).value).toEqual([]);
      });

      it("still follows a verse selected afterwards", async () => {
        const manager = await draftOnVerse3ThenSwitchTranslation();

        tab.readingState.selectedVerses.value = [
          { bookId: "GEN", chapterNumber: 1, verse: { number: 8 } },
        ] as never;
        expect(manager.editingAnnotation.value?.verseNumbers).toEqual([8]);

        // Deselecting by hand from there makes it a whole-chapter note again.
        tab.readingState.clearSelectedVerses();
        expect(manager.editingAnnotation.value?.verseNumbers).toBeNull();
      });

      it("still follows the reader to another chapter", async () => {
        const manager = await draftOnVerse3ThenSwitchTranslation();

        tab.readingState.chapterNumber.value = 2;

        expect(manager.editingAnnotation.value).toMatchObject({
          bookId: "GEN",
          chapterNumber: 2,
          verseNumbers: null,
        });
      });

      it("follows the reader to a passage opened in another translation that also has the note's passage", async () => {
        // Back to a page read in another translation, or a link to a passage
        // in a specific translation: the user chose to go there.
        const manager = await draftOnVerse3ThenSwitchTranslation({
          bookId: "JHN",
          chapterNumber: 3,
        });

        await writeAndSave(manager, "<p>For God so loved the world</p>");

        expect(manager.getAnnotationsForChapter("JHN", 3).value).toMatchObject([
          { verseNumber: null, verseNumbers: null },
        ]);
        expect(manager.getAnnotationsForChapter("GEN", 1).value).toEqual([]);
      });

      it("stays on its passage when the new translation has the book but not its chapter", async () => {
        // Psalm 151 is only in some translations; one without it sends the
        // reader to the book's first chapter.
        tab = createMockTab({
          bookId: "PSA",
          chapterNumber: 151,
          selectedVerses: [
            { bookId: "PSA", chapterNumber: 151, verse: { number: 3 } },
          ],
        });
        tabs = createMockTabsManager(tab);
        const manager = createManager();
        await manager.createNewAnnotation();

        batch(() => {
          tab.readingState.translationId.value = "KJV";
          (
            tab.readingState.translationBooks as Signal<TranslationBooks | null>
          ).value = catalog(["PSA", 150]);
          tab.readingState.chapterNumber.value = 1;
          tab.readingState.clearSelectedVerses();
        });

        expect(manager.editingAnnotation.value).toMatchObject({
          bookId: "PSA",
          chapterNumber: 151,
          verseNumbers: [3],
        });
      });

      it("follows the reader when the new translation's catalog isn't known", async () => {
        const manager = await draftOnVerse3ThenSwitchTranslation(
          { bookId: "JHN", chapterNumber: 3 },
          null
        );

        expect(manager.editingAnnotation.value).toMatchObject({
          bookId: "JHN",
          chapterNumber: 3,
          verseNumbers: null,
        });
      });
    });

    it("keeps syncing against the tab the draft was started on after switching the active tab", async () => {
      const tabA = createMockTab({
        id: "tab-1",
        bookId: "GEN",
        chapterNumber: 1,
        selectedVerses: [
          { bookId: "GEN", chapterNumber: 1, verse: { number: 5 } },
        ],
      });
      const tabB = createMockTab({ id: "tab-2", bookId: "EXO" });
      tabs = createMockTabsManager(tabA, tabB);
      const manager = createManager();

      await manager.createNewAnnotation();
      expect(manager.editingAnnotation.value?.verseNumber).toBe(5);

      tabs.selectedTabId.value = "tab-2";

      expect(manager.editingAnnotation.value?.verseNumber).toBe(5);
      expect(manager.editingAnnotation.value?.endVerseNumber).toBeNull();
      expect(manager.editingAnnotation.value?.verseNumbers).toEqual([5]);

      tabA.readingState.selectedVerses.value = [
        { bookId: "GEN", chapterNumber: 1, verse: { number: 5 } },
        { bookId: "GEN", chapterNumber: 1, verse: { number: 6 } },
      ] as never;

      expect(manager.editingAnnotation.value?.verseNumber).toBe(5);
      expect(manager.editingAnnotation.value?.endVerseNumber).toBe(6);
    });

    it("moves a new draft to the chapter its tab navigates to", async () => {
      tab = createMockTab({
        bookId: "JHN",
        chapterNumber: 4,
        selectedVerses: [
          { bookId: "JHN", chapterNumber: 4, verse: { number: 7 } },
        ],
      });
      tabs = createMockTabsManager(tab);
      const manager = createManager();

      await manager.createNewAnnotation();
      expect(manager.editingAnnotation.value?.verseNumbers).toEqual([7]);

      tab.readingState.chapterNumber.value = 5;
      tab.readingState.selectedVerses.value = [];

      expect(manager.editingAnnotation.value?.bookId).toBe("JHN");
      expect(manager.editingAnnotation.value?.chapterNumber).toBe(5);
      expect(manager.editingAnnotation.value?.verseNumbers).toBeNull();

      tab.readingState.selectedVerses.value = [
        { bookId: "JHN", chapterNumber: 5, verse: { number: 2 } },
      ] as never;

      expect(manager.editingAnnotation.value?.verseNumbers).toEqual([2]);

      tab.readingState.bookId.value = "ACT";
      tab.readingState.chapterNumber.value = 1;

      expect(manager.editingAnnotation.value?.bookId).toBe("ACT");
      expect(manager.editingAnnotation.value?.chapterNumber).toBe(1);
      expect(manager.editingAnnotation.value?.verseNumbers).toBeNull();
    });

    it("keeps a new draft on its last chapter while its tab has no chapter loaded", async () => {
      tab = createMockTab({ bookId: "JHN", chapterNumber: 4 });
      tabs = createMockTabsManager(tab);
      const manager = createManager();

      await manager.createNewAnnotation();
      tab.readingState.bookId.value = null;

      expect(manager.editingAnnotation.value?.bookId).toBe("JHN");
      expect(manager.editingAnnotation.value?.chapterNumber).toBe(4);
    });

    it("stops syncing once the new draft is saved", async () => {
      tab = createMockTab({
        bookId: "GEN",
        chapterNumber: 1,
        selectedVerses: [
          { bookId: "GEN", chapterNumber: 1, verse: { number: 5 } },
        ],
      });
      tabs = createMockTabsManager(tab);
      const manager = createManager();

      await manager.createNewAnnotation();
      await manager.saveEditingAnnotation();

      tab.readingState.selectedVerses.value = [
        { bookId: "GEN", chapterNumber: 1, verse: { number: 9 } },
      ] as never;

      expect(manager.editingAnnotation.value).toBeNull();
    });

    it("stops syncing once the new draft is cancelled", async () => {
      tab = createMockTab({
        bookId: "GEN",
        chapterNumber: 1,
        selectedVerses: [
          { bookId: "GEN", chapterNumber: 1, verse: { number: 5 } },
        ],
      });
      tabs = createMockTabsManager(tab);
      const manager = createManager();

      await manager.createNewAnnotation();
      manager.cancelEditingAnnotation();

      tab.readingState.selectedVerses.value = [
        { bookId: "GEN", chapterNumber: 1, verse: { number: 9 } },
      ] as never;

      expect(manager.editingAnnotation.value).toBeNull();
    });

    it("records the translation the author is reading and files the note under it", async () => {
      tab = createMockTab({
        bookId: "JHN",
        chapterNumber: 3,
        translationId: "KJV",
      });
      tabs = createMockTabsManager(tab);
      const manager = createManager();

      await manager.createNewAnnotation();
      expect(manager.editingAnnotation.value?.translationId).toBe("KJV");
      await manager.saveEditingAnnotation();

      expect(recordDataMock).toHaveBeenCalledWith(
        "user-1",
        expect.any(String),
        expect.objectContaining({ translationId: "KJV" }),
        {
          marker: [
            "publicRead:annotations/JHN/3",
            "publicRead:annotations/KJV/JHN/3",
            "publicRead:annotations",
          ],
        }
      );
    });

    it("records the translation on screen when the reader switches it during a draft", async () => {
      tab = createMockTab({ translationId: "KJV" });
      tabs = createMockTabsManager(tab);
      const manager = createManager();

      await manager.createNewAnnotation();
      tab.readingState.translationId.value = "BSB";

      expect(manager.editingAnnotation.value?.translationId).toBe("BSB");
    });
  });

  describe("createReply", () => {
    const parent = createCommentAnnotation({
      id: "parent",
      verseNumber: 2,
      endVerseNumber: 3,
      verseNumbers: [2, 3],
      data: { type: "comment", html: "<p>Parent</p>", userId: "friend-user" },
    });

    it("starts a draft on the parent's verses that answers it, and switches the view", async () => {
      const manager = createManager();

      await manager.createReply(parent);

      const draft = manager.editingAnnotation.value;
      expect(draft).toMatchObject({
        bookId: "GEN",
        chapterNumber: 1,
        verseNumber: 2,
        endVerseNumber: 3,
        verseNumbers: [2, 3],
        data: {
          type: "comment",
          html: "",
          userId: "user-1",
          replyTo: "parent",
          replyToUserId: "friend-user",
        },
      });
      expect(draft?.id).not.toBe("parent");
      expect(discover.view.value).toBe("create_annotation");
    });

    it("records the translation the replier is reading, not the thread's, and files the reply under it", async () => {
      tab = createMockTab({ translationId: "KJVA" });
      tabs = createMockTabsManager(tab);
      const manager = createManager();

      await manager.createReply({ ...parent, translationId: "BSB" });
      expect(manager.editingAnnotation.value?.translationId).toBe("KJVA");
      await manager.saveEditingAnnotation();

      expect(recordDataMock).toHaveBeenCalledWith(
        "user-1",
        expect.any(String),
        expect.objectContaining({
          translationId: "KJVA",
          data: expect.objectContaining({ replyTo: "parent" }),
        }),
        {
          marker: [
            "publicRead:annotations/GEN/1",
            "publicRead:annotations/KJVA/GEN/1",
            "publicRead:annotations",
          ],
        }
      );
    });

    it("records the replier's translation when the note it answers names none", async () => {
      tab = createMockTab({ translationId: "KJVA" });
      tabs = createMockTabsManager(tab);
      const manager = createManager();

      await manager.createReply(parent);

      expect(manager.editingAnnotation.value?.translationId).toBe("KJVA");
    });

    it("records the translation on screen when the reader switches it during a reply, and stays on the parent's verses", async () => {
      tab = createMockTab({ translationId: "KJVA" });
      tabs = createMockTabsManager(tab);
      const manager = createManager();

      await manager.createReply({ ...parent, translationId: "BSB" });
      tab.readingState.translationId.value = "WEB";

      expect(manager.editingAnnotation.value).toMatchObject({
        translationId: "WEB",
        bookId: "GEN",
        chapterNumber: 1,
        verseNumbers: [2, 3],
      });
    });

    it("keeps a reply's translation when it is edited in another one", async () => {
      tab = createMockTab({ translationId: "WEB" });
      tabs = createMockTabsManager(tab);
      const manager = createManager();

      manager.editAnnotation({
        ...parent,
        id: "a-reply",
        translationId: "KJVA",
        data: { ...parent.data, replyTo: "parent", userId: "user-1" },
      });
      tab.readingState.translationId.value = "BSB";

      expect(manager.editingAnnotation.value?.translationId).toBe("KJVA");
    });

    it("stays in the thread of the note that started it when replying to a reply, and records which reply it answers", async () => {
      const manager = createManager();

      await manager.createReply(
        createCommentAnnotation({
          id: "a-reply",
          data: {
            type: "comment",
            html: "<p>Reply</p>",
            userId: "replier",
            replyTo: "thread-start",
            replyToUserId: "thread-author",
          },
        })
      );

      expect(manager.editingAnnotation.value?.data).toMatchObject({
        replyTo: "thread-start",
        replyToUserId: "thread-author",
        replyToReply: "a-reply",
        replyToReplyUserId: "replier",
      });
    });

    it("records no reply it answers when replying to the note itself", async () => {
      const manager = createManager();

      await manager.createReply(parent);

      expect(
        manager.editingAnnotation.value?.data.replyToReply
      ).toBeUndefined();
    });

    it("unfolds the thread it answers, so the reply shows once the composer closes", async () => {
      const manager = createManager();

      await manager.createReply(parent);
      await manager.createReply(
        createCommentAnnotation({
          id: "a-reply",
          data: {
            type: "comment",
            html: "<p>Reply</p>",
            replyTo: "thread-start",
          },
        })
      );
      manager.cancelEditingAnnotation();

      expect([...manager.openThreadIds.value]).toEqual([
        "parent",
        "thread-start",
      ]);
    });

    it("stays on the parent's verses as the reader's selection changes, even over an unsaved new note", async () => {
      const manager = createManager();
      await manager.createNewAnnotation();

      await manager.createReply(parent);
      tab.readingState.selectedVerses.value = [
        { bookId: "GEN", chapterNumber: 1, verse: { number: 7 } },
      ] as never;

      expect(manager.editingAnnotation.value).toMatchObject({
        verseNumber: 2,
        endVerseNumber: 3,
        verseNumbers: [2, 3],
      });
    });

    it("saves the reply to your own record, where it joins your notes", async () => {
      const manager = createManager();
      await manager.createReply(parent);
      const draft = manager.editingAnnotation.value!;
      manager.editingAnnotation.value = {
        ...draft,
        data: { ...draft.data, html: "<p>Agreed</p>" },
      };

      await manager.saveEditingAnnotation();

      expect(recordDataMock).toHaveBeenCalledWith(
        "user-1",
        draft.id,
        expect.objectContaining({
          data: expect.objectContaining({
            html: "<p>Agreed</p>",
            replyTo: "parent",
          }),
        }),
        {
          marker: [
            "publicRead:annotations/GEN/1",
            "publicRead:annotations/BSB/GEN/1",
            "publicRead:annotations",
          ],
        }
      );
      expect(
        manager
          .getAnnotationsForChapter("GEN", 1)
          .value.map((a) => a.data.replyTo)
      ).toEqual(["parent"]);
    });

    it("no-ops and warns when signed out and login is declined", async () => {
      login.userId.value = null;
      login.login.mockResolvedValue(null);
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const manager = createManager();

      await manager.createReply(parent);

      expect(manager.editingAnnotation.value).toBeNull();
      expect(manager.openThreadIds.value.size).toBe(0);
      expect(warn).toHaveBeenCalled();
    });
  });

  describe("setThreadOpen", () => {
    it("starts with every thread folded", () => {
      const manager = createManager();

      expect(manager.openThreadIds.value.size).toBe(0);
    });

    it("unfolds and folds a thread without touching the others", () => {
      const manager = createManager();

      manager.setThreadOpen("a", true);
      manager.setThreadOpen("b", true);
      manager.setThreadOpen("a", false);

      expect([...manager.openThreadIds.value]).toEqual(["b"]);
    });
  });

  describe("editAnnotation", () => {
    it("copies the annotation into editingAnnotation and switches the view", () => {
      const manager = createManager();
      const annotation = createCommentAnnotation({ id: "existing" });

      manager.editAnnotation(annotation);

      expect(manager.editingAnnotation.value).toEqual(annotation);
      expect(manager.editingAnnotation.value).not.toBe(annotation);
      expect(discover.view.value).toBe("create_annotation");
    });

    it("does not live-sync an existing annotation's verse targeting to the reader's selection", () => {
      tab = createMockTab({
        bookId: "GEN",
        chapterNumber: 1,
        selectedVerses: [
          { bookId: "GEN", chapterNumber: 1, verse: { number: 9 } },
        ],
      });
      tabs = createMockTabsManager(tab);
      const manager = createManager();
      const annotation = createCommentAnnotation({
        id: "existing",
        bookId: "GEN",
        chapterNumber: 1,
        verseNumber: 3,
        endVerseNumber: 5,
      });

      manager.editAnnotation(annotation);

      tab.readingState.selectedVerses.value = [
        { bookId: "GEN", chapterNumber: 1, verse: { number: 12 } },
      ] as never;

      expect(manager.editingAnnotation.value?.verseNumber).toBe(3);
      expect(manager.editingAnnotation.value?.endVerseNumber).toBe(5);
    });

    it("keeps an existing annotation on its own chapter when the reader navigates away", () => {
      tab = createMockTab({ bookId: "GEN", chapterNumber: 1 });
      tabs = createMockTabsManager(tab);
      const manager = createManager();
      const annotation = createCommentAnnotation({
        id: "existing",
        bookId: "GEN",
        chapterNumber: 1,
        verseNumber: 3,
      });

      manager.editAnnotation(annotation);
      tab.readingState.chapterNumber.value = 2;

      expect(manager.editingAnnotation.value?.chapterNumber).toBe(1);
      expect(manager.editingAnnotation.value?.verseNumber).toBe(3);
    });
  });

  describe("saveEditingAnnotation", () => {
    it("no-ops when nothing is being edited", async () => {
      const manager = createManager();

      await manager.saveEditingAnnotation();

      expect(recordDataMock).not.toHaveBeenCalled();
    });

    it("persists, upserts into the chapter cache, clears the draft, and restores the prior discover view", async () => {
      const manager = createManager();
      manager.editAnnotation(createCommentAnnotation({ id: "a1" }));

      await manager.saveEditingAnnotation();

      expect(recordDataMock).toHaveBeenCalledTimes(1);
      expect(manager.editingAnnotation.value).toBeNull();
      expect(discover.view.value).toBeNull();
      expect(
        manager.getAnnotationsForChapter("GEN", 1).value.map((a) => a.id)
      ).toEqual(["a1"]);
    });

    it("closes the discover pane after a new note started from the reader is saved", async () => {
      const manager = createManager();
      expect(discover.view.value).toBeNull();

      await manager.createNewAnnotation();
      expect(discover.view.value).toBe("create_annotation");

      await manager.saveEditingAnnotation();

      expect(recordDataMock).toHaveBeenCalledTimes(1);
      expect(manager.editingAnnotation.value).toBeNull();
      expect(discover.view.value).toBeNull();
    });

    it("returns to the discover list when a new note was started from that list", async () => {
      const manager = createManager();
      discover.view.value = "discover";

      await manager.createNewAnnotation();
      expect(discover.view.value).toBe("create_annotation");

      await manager.saveEditingAnnotation();

      expect(recordDataMock).toHaveBeenCalledTimes(1);
      expect(discover.view.value).toBe("discover");
    });

    it("returns to the discover list when a note opened from that list is saved", async () => {
      const manager = createManager();
      discover.view.value = "discover";
      manager.editAnnotation(createCommentAnnotation({ id: "a1" }));
      expect(discover.view.value).toBe("create_annotation");

      await manager.saveEditingAnnotation();

      expect(recordDataMock).toHaveBeenCalledTimes(1);
      expect(manager.editingAnnotation.value).toBeNull();
      expect(discover.view.value).toBe("discover");
    });

    it("closes the discover pane when an existing note opened from the reader is saved", async () => {
      const manager = createManager();
      expect(discover.view.value).toBeNull();
      manager.editAnnotation(createCommentAnnotation({ id: "a1" }));
      expect(discover.view.value).toBe("create_annotation");

      await manager.saveEditingAnnotation();

      expect(recordDataMock).toHaveBeenCalledTimes(1);
      expect(discover.view.value).toBeNull();
    });

    it("returns to the playlist player after saving a note created while a playlist was playing", async () => {
      const manager = createManager();
      discover.view.value = "play_playlist";

      await manager.createNewAnnotation();
      expect(discover.view.value).toBe("create_annotation");

      await manager.saveEditingAnnotation();

      expect(recordDataMock).toHaveBeenCalledTimes(1);
      expect(manager.editingAnnotation.value).toBeNull();
      expect(discover.view.value).toBe("play_playlist");
    });

    it("leaves the draft intact and rethrows when saving fails", async () => {
      recordDataMock.mockResolvedValueOnce({
        success: false,
        errorCode: "server_error",
      });
      const manager = createManager();
      manager.editAnnotation(createCommentAnnotation({ id: "a1" }));

      await expect(manager.saveEditingAnnotation()).rejects.toThrow();

      expect(manager.editingAnnotation.value?.id).toBe("a1");
    });
    it("preserves the selection and keeps the editor open when saving a new annotation fails", async () => {
      tab = createMockTab({
        bookId: "GEN",
        chapterNumber: 1,
        selectedVerses: [
          { bookId: "GEN", chapterNumber: 1, verse: { number: 5 } },
        ],
      });
      tabs = createMockTabsManager(tab);

      const manager = createManager();
      await manager.createNewAnnotation();

      expect(manager.isDraftingNewAnnotation.value).toBe(true);
      expect(tab.readingState.selectedVerses.value).toHaveLength(1);

      recordDataMock.mockRejectedValueOnce(new Error("Save failed"));

      await expect(manager.saveEditingAnnotation()).rejects.toThrow(
        "Save failed"
      );

      expect(tab.readingState.selectedVerses.value).toHaveLength(1);
      expect(manager.isDraftingNewAnnotation.value).toBe(true);
      expect(manager.editingAnnotation.value).not.toBeNull();
      expect(discover.view.value).toBe("create_annotation");
    });

    it("does not clear the verse selection when saving an existing annotation", async () => {
      tab = createMockTab({
        bookId: "GEN",
        chapterNumber: 1,
        selectedVerses: [
          { bookId: "GEN", chapterNumber: 1, verse: { number: 5 } },
        ],
      });
      tabs = createMockTabsManager(tab);

      const manager = createManager();
      const annotation = createCommentAnnotation({ id: "existing" });

      manager.editAnnotation(annotation);

      await manager.saveEditingAnnotation();

      expect(recordDataMock).toHaveBeenCalledTimes(1);
      expect(tab.readingState.selectedVerses.value).toHaveLength(1);
      expect(tab.readingState.selectedVerses.value[0]?.verse.number).toBe(5);
      expect(manager.editingAnnotation.value).toBeNull();
    });
  });

  describe("cancelEditingAnnotation", () => {
    it("discards the draft and restores the prior discover view", () => {
      const manager = createManager();
      manager.editAnnotation(createCommentAnnotation());

      manager.cancelEditingAnnotation();

      expect(manager.editingAnnotation.value).toBeNull();
      expect(discover.view.value).toBeNull();
    });

    it("closes the discover pane when a new note started from the reader is cancelled", async () => {
      const manager = createManager();
      await manager.createNewAnnotation();
      expect(discover.view.value).toBe("create_annotation");

      manager.cancelEditingAnnotation();

      expect(manager.editingAnnotation.value).toBeNull();
      expect(discover.view.value).toBeNull();
    });

    it("returns to the discover list when cancelling a note opened from that list", () => {
      const manager = createManager();
      discover.view.value = "discover";
      manager.editAnnotation(createCommentAnnotation());

      manager.cancelEditingAnnotation();

      expect(manager.editingAnnotation.value).toBeNull();
      expect(discover.view.value).toBe("discover");
    });

    it("returns to the playlist player after cancelling a note created while a playlist was playing", async () => {
      const manager = createManager();
      discover.view.value = "play_playlist";

      await manager.createNewAnnotation();
      expect(discover.view.value).toBe("create_annotation");

      manager.cancelEditingAnnotation();

      expect(manager.editingAnnotation.value).toBeNull();
      expect(discover.view.value).toBe("play_playlist");
    });

    it("asks before discarding when the editor reports unsaved text", () => {
      const confirmDiscardUnsavedAnnotation = vi.fn();
      const manager = createAnnotationsManager(
        os,
        login,
        tabs,
        discover,
        undefined,
        {
          confirmDiscardUnsavedAnnotation,
        }
      );
      manager.editAnnotation(createCommentAnnotation());
      manager.setAnnotationEditorDirtyCheck(() => true);

      manager.cancelEditingAnnotation();

      expect(confirmDiscardUnsavedAnnotation).toHaveBeenCalledTimes(1);
      expect(manager.editingAnnotation.value).not.toBeNull();
      expect(discover.view.value).toBe("create_annotation");

      // User confirms discard.
      confirmDiscardUnsavedAnnotation.mock.calls[0]![0]!();
      expect(manager.editingAnnotation.value).toBeNull();
      expect(discover.view.value).toBeNull();
    });
  });

  describe("runAfterLeavingAnnotationEditor", () => {
    it("runs the action immediately when the editor is not open", () => {
      const manager = createManager();
      const action = vi.fn();

      manager.runAfterLeavingAnnotationEditor(action);

      expect(action).toHaveBeenCalledTimes(1);
      expect(discover.view.value).toBeNull();
    });

    it("leaves a clean editor and then runs the action", async () => {
      const manager = createManager();
      await manager.createNewAnnotation();
      manager.setAnnotationEditorDirtyCheck(() => false);
      const action = vi.fn(() => {
        discover.view.value = "discover";
      });

      manager.runAfterLeavingAnnotationEditor(action);

      expect(manager.editingAnnotation.value).toBeNull();
      expect(action).toHaveBeenCalledTimes(1);
      expect(discover.view.value).toBe("discover");
    });

    it("asks before leaving a dirty editor, and only then runs the action", () => {
      const confirmDiscardUnsavedAnnotation = vi.fn();
      const manager = createAnnotationsManager(
        os,
        login,
        tabs,
        discover,
        undefined,
        {
          confirmDiscardUnsavedAnnotation,
        }
      );
      manager.editAnnotation(createCommentAnnotation());
      manager.setAnnotationEditorDirtyCheck(() => true);
      const action = vi.fn(() => {
        discover.view.value = "discover";
      });

      manager.runAfterLeavingAnnotationEditor(action);

      expect(action).not.toHaveBeenCalled();
      expect(manager.editingAnnotation.value).not.toBeNull();
      expect(discover.view.value).toBe("create_annotation");

      confirmDiscardUnsavedAnnotation.mock.calls[0]![0]!();

      expect(manager.editingAnnotation.value).toBeNull();
      expect(action).toHaveBeenCalledTimes(1);
      expect(discover.view.value).toBe("discover");
    });

    it("keeps the draft when the discard prompt is dismissed without confirming", () => {
      const confirmDiscardUnsavedAnnotation = vi.fn();
      const manager = createAnnotationsManager(
        os,
        login,
        tabs,
        discover,
        undefined,
        {
          confirmDiscardUnsavedAnnotation,
        }
      );
      manager.editAnnotation(createCommentAnnotation());
      manager.setAnnotationEditorDirtyCheck(() => true);
      const action = vi.fn();

      manager.runAfterLeavingAnnotationEditor(action);

      // Prompt opened; user chose Keep editing (onDiscard never called).
      expect(confirmDiscardUnsavedAnnotation).toHaveBeenCalledTimes(1);
      expect(action).not.toHaveBeenCalled();
      expect(manager.editingAnnotation.value).not.toBeNull();
      expect(discover.view.value).toBe("create_annotation");
    });

    it("treats a missing dirty check as clean so a still-loading editor is not blocked", async () => {
      const confirmDiscardUnsavedAnnotation = vi.fn();
      const manager = createAnnotationsManager(
        os,
        login,
        tabs,
        discover,
        undefined,
        {
          confirmDiscardUnsavedAnnotation,
        }
      );
      await manager.createNewAnnotation();
      const action = vi.fn();

      manager.runAfterLeavingAnnotationEditor(action);

      expect(confirmDiscardUnsavedAnnotation).not.toHaveBeenCalled();
      expect(action).toHaveBeenCalledTimes(1);
      expect(manager.editingAnnotation.value).toBeNull();
    });
  });

  describe("editAnnotation while another note is open", () => {
    it("asks before replacing a dirty draft with a different note", () => {
      const confirmDiscardUnsavedAnnotation = vi.fn();
      const manager = createAnnotationsManager(
        os,
        login,
        tabs,
        discover,
        undefined,
        {
          confirmDiscardUnsavedAnnotation,
        }
      );
      const first = createCommentAnnotation({ id: "a1" });
      const second = createCommentAnnotation({ id: "a2", verseNumber: 2 });
      manager.editAnnotation(first);
      manager.setAnnotationEditorDirtyCheck(() => true);

      manager.editAnnotation(second);

      expect(confirmDiscardUnsavedAnnotation).toHaveBeenCalledTimes(1);
      expect(manager.editingAnnotation.value?.id).toBe("a1");

      confirmDiscardUnsavedAnnotation.mock.calls[0]![0]!();
      expect(manager.editingAnnotation.value?.id).toBe("a2");
    });

    it("is a no-op when the same note is already open", () => {
      const manager = createManager();
      const annotation = createCommentAnnotation({ id: "a1" });
      manager.editAnnotation(annotation);
      manager.setAnnotationEditorDirtyCheck(() => true);

      manager.editAnnotation(annotation);

      expect(manager.editingAnnotation.value?.id).toBe("a1");
      expect(discover.view.value).toBe("create_annotation");
    });
  });

  describe("deleteAnnotationAndRefresh", () => {
    it("removes the annotation from the chapter cache", async () => {
      const manager = createManager();
      manager.editAnnotation(createCommentAnnotation({ id: "a1" }));
      await manager.saveEditingAnnotation();

      await manager.deleteAnnotationAndRefresh(
        createCommentAnnotation({ id: "a1" })
      );

      expect(eraseDataMock).toHaveBeenCalledWith("user-1", "a1");
      expect(manager.getAnnotationsForChapter("GEN", 1).value).toEqual([]);
    });

    it("clears editingAnnotation when the deleted annotation was open", async () => {
      const manager = createManager();
      const annotation = createCommentAnnotation({ id: "a1" });
      manager.editAnnotation(annotation);

      await manager.deleteAnnotationAndRefresh(annotation);

      expect(manager.editingAnnotation.value).toBeNull();
      expect(discover.view.value).toBeNull();
    });

    it("closes a reply being written to the deleted note", async () => {
      const manager = createManager();
      const note = createCommentAnnotation({
        id: "note",
        data: { type: "comment", html: "<p>Note</p>", userId: "user-1" },
      });
      await manager.createReply(note);
      expect(manager.editingAnnotation.value?.data.replyTo).toBe("note");

      await manager.deleteAnnotationAndRefresh(note);

      expect(manager.editingAnnotation.value).toBeNull();
      expect(discover.view.value).toBeNull();
    });

    it("keeps a reply open when a different note is deleted", async () => {
      const manager = createManager();
      await manager.createReply(
        createCommentAnnotation({
          id: "note",
          data: { type: "comment", html: "<p>Note</p>", userId: "user-1" },
        })
      );

      await manager.deleteAnnotationAndRefresh(
        createCommentAnnotation({ id: "other" })
      );

      expect(manager.editingAnnotation.value?.data.replyTo).toBe("note");
    });

    it("does not close discover when the user navigated away from the editor before deleting", async () => {
      // Reproduce: open a note for editing (editor opens in Discover), then
      // navigate Discover away from the editor (view becomes "discover"), then
      // delete the note from the list. leaveAnnotationEditor should not restore
      // viewBeforeEditing because the editor is no longer what is on screen.
      const manager = createManager();
      const annotation = createCommentAnnotation({ id: "a1" });
      manager.editAnnotation(annotation);
      expect(discover.view.value).toBe("create_annotation");

      // User navigates away from the editor within Discover.
      discover.view.value = "discover";

      await manager.deleteAnnotationAndRefresh(annotation);

      expect(manager.editingAnnotation.value).toBeNull();
      expect(discover.view.value).toBe("discover");
    });

    it("rethrows on failure", async () => {
      eraseDataMock.mockResolvedValueOnce({
        success: false,
        errorCode: "not_allowed",
      });
      const manager = createManager();

      await expect(
        manager.deleteAnnotationAndRefresh(createCommentAnnotation())
      ).rejects.toThrow();
    });
  });

  // The default store is IndexedDB, which jsdom doesn't have — so the tests
  // above all exercise the no-store fallback that talks straight to the server.
  // These inject the in-memory store to cover the offline paths.
  describe("with a local store", () => {
    let store: OfflineRecordStore<Annotation>;

    beforeEach(() => {
      store = createInMemoryRecordStore<Annotation>();
    });

    function createOfflineManager() {
      const manager = createAnnotationsManager(
        os,
        login,
        tabs,
        discover,
        undefined,
        { store }
      );
      offlineManagers.push(manager);
      return manager;
    }

    const offlineManagers: ReturnType<typeof createAnnotationsManager>[] = [];
    afterEach(() => {
      for (const manager of offlineManagers) {
        manager.sync.dispose();
      }
      offlineManagers.length = 0;
    });

    /** Lets any in-flight load finish before asserting on it. */
    function settle() {
      return new Promise((resolve) => setTimeout(resolve, 0));
    }

    /** Polls until `check` passes, so no test has to guess at a duration. */
    async function waitForCondition(
      check: () => boolean,
      timeoutMs = 1000
    ): Promise<void> {
      const start = Date.now();
      while (!check()) {
        if (Date.now() - start > timeoutMs) {
          throw new Error("waitForCondition timed out");
        }
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    }

    /** Puts the manager in the state of having no connection. */
    function goOffline() {
      window.dispatchEvent(new Event("offline"));
    }

    /** A row that looks exactly like what the server holds for `annotation`. */
    function annotationSyncedRow(owner: string, annotation: Annotation) {
      return syncedRow(
        owner,
        annotation.id,
        annotationCollection(annotation.bookId, annotation.chapterNumber),
        annotation
      );
    }

    /**
     * Makes `listDataByMarker` return one page of annotations and then stop.
     *
     * `listFromServer` pages until it sees an empty response, so a plain
     * `mockResolvedValue` of a non-empty page would loop forever.
     */
    function serverList(annotations: Annotation[]) {
      listDataByMarkerMock.mockImplementation(
        async (_record: string, _marker: string, lastAddress?: string) =>
          lastAddress
            ? { success: true, items: [] }
            : {
                success: true,
                items: annotations.map((a) => ({ address: a.id, data: a })),
              }
      );
    }

    describe("a note the server refused", () => {
      const onServer = createCommentAnnotation({
        id: "ann-1",
        data: { type: "comment", html: "<p>server</p>", updatedAtMs: 2_000 },
      });

      /** Makes `getData` answer with `annotation`, or with nothing. */
      function serverHolds(annotation: Annotation | null) {
        vi.mocked(os.getData).mockResolvedValue(
          (annotation
            ? { success: true, data: annotation }
            : { success: false, errorCode: "data_not_found" }) as never
        );
        serverList(annotation ? [annotation] : []);
      }

      const htmlInChapter = async (manager: AnnotationsManager) =>
        (await manager.listAnnotationsForChapter("GEN", 1)).map(
          (a) => a.data.type === "comment" && a.data.html
        );

      /** Edits the server's note here and has the server refuse it. */
      async function editRefused() {
        serverHolds(onServer);
        await store.put(annotationSyncedRow("user-1", onServer));
        const manager = createOfflineManager();
        recordDataMock.mockResolvedValueOnce({
          success: false,
          errorCode: "not_authorized",
        });
        await manager.saveAnnotation({
          ...onServer,
          data: { ...onServer.data, html: "<p>mine</p>" },
        });
        await manager.sync.sync();
        expect((await store.get("user-1", "ann-1"))?.pendingOp).toBeNull();
        return manager;
      }

      it("stays when the chapter is reopened online", async () => {
        await editRefused();

        expect(await htmlInChapter(createOfflineManager())).toEqual([
          "<p>mine</p>",
        ]);
      });

      it("survives signing out and back in", async () => {
        const manager = await editRefused();

        login.userId.value = null;
        await settle();
        login.userId.value = "user-1";
        await settle();

        expect(await htmlInChapter(manager)).toEqual(["<p>mine</p>"]);
      });

      it("stays when the note was deleted on another device", async () => {
        await editRefused();
        serverHolds(null);

        expect(await htmlInChapter(createOfflineManager())).toEqual([
          "<p>mine</p>",
        ]);
      });

      it("still lets the server's copy replace a note with nothing refused", async () => {
        await store.put(annotationSyncedRow("user-1", onServer));
        serverHolds({
          ...onServer,
          data: { ...onServer.data, html: "<p>newer</p>", updatedAtMs: 3_000 },
        });

        expect(await htmlInChapter(createOfflineManager())).toEqual([
          "<p>newer</p>",
        ]);
      });

      it.each([
        [
          "edited_elsewhere",
          {
            ...onServer,
            data: {
              ...onServer.data,
              html: "<p>theirs</p>",
              updatedAtMs: 3_000,
            },
          },
        ],
        ["deleted_elsewhere", null],
      ] as const)(
        "asks which to keep when the next edit finds the note %s",
        async (kind, elsewhere) => {
          await editRefused();
          serverHolds(elsewhere);
          const manager = createOfflineManager();
          await manager.listAnnotationsForChapter("GEN", 1);
          const writes = recordDataMock.mock.calls.length;

          await manager.saveAnnotation({
            ...onServer,
            data: { ...onServer.data, html: "<p>mine, again</p>" },
          });
          await manager.sync.sync();

          expect(manager.sync.conflicts.value.map((c) => c.kind)).toEqual([
            kind,
          ]);
          expect(recordDataMock).toHaveBeenCalledTimes(writes);
        }
      );
    });

    it("saves a note with no connection instead of failing", async () => {
      const manager = createOfflineManager();
      goOffline();

      const saved = await manager.saveAnnotation(
        createCommentAnnotation({ id: "offline-1" })
      );

      // Resolving is what lets the composer close cleanly rather than showing
      // an error the user can do nothing about.
      expect(saved.id).toBe("offline-1");
      expect(recordDataMock).not.toHaveBeenCalled();
      expect((await store.get("user-1", "offline-1"))?.pendingOp).toBe(
        "upsert"
      );
    });

    it("shows a note saved offline when the chapter is read back", async () => {
      const manager = createOfflineManager();
      goOffline();
      await manager.saveAnnotation(
        createCommentAnnotation({ id: "offline-1" })
      );

      const listed = await manager.listAnnotationsForChapter("GEN", 1);

      expect(listed.map((a) => a.id)).toEqual(["offline-1"]);
      expect(listDataByMarkerMock).not.toHaveBeenCalled();
    });

    it("coalesces repeated offline edits into one pending change", async () => {
      const manager = createOfflineManager();
      goOffline();
      const annotation = createCommentAnnotation({ id: "offline-1" });

      await manager.saveAnnotation(annotation);
      await manager.saveAnnotation({
        ...annotation,
        data: { ...annotation.data, html: "<p>second</p>" },
      });
      await manager.saveAnnotation({
        ...annotation,
        data: { ...annotation.data, html: "<p>third</p>" },
      });

      expect(await store.listPending("user-1")).toHaveLength(1);
      expect((await store.get("user-1", "offline-1"))?.payload?.data.html).toBe(
        "<p>third</p>"
      );
    });

    it("records a tombstone when deleting a note the server knows about", async () => {
      const manager = createOfflineManager();
      // Pretend the server already has it, so there is something to delete.
      await store.put(
        annotationSyncedRow("user-1", createCommentAnnotation({ id: "known" }))
      );
      goOffline();

      await manager.deleteAnnotation("known");

      const row = await store.get("user-1", "known");
      expect(row?.deleted).toBe(true);
      expect(row?.pendingOp).toBe("delete");
      expect(eraseDataMock).not.toHaveBeenCalled();
    });

    it("hides a note deleted offline from the chapter listing", async () => {
      const manager = createOfflineManager();
      await store.put(
        annotationSyncedRow("user-1", createCommentAnnotation({ id: "known" }))
      );
      goOffline();

      await manager.deleteAnnotation("known");

      expect(await manager.listAnnotationsForChapter("GEN", 1)).toEqual([]);
    });

    it("costs no requests at all to create and then delete a note offline", async () => {
      const manager = createOfflineManager();
      goOffline();

      await manager.saveAnnotation(
        createCommentAnnotation({ id: "throwaway" })
      );
      await manager.deleteAnnotation("throwaway");

      // It never reached the server, so there is nothing to tombstone.
      expect(await store.get("user-1", "throwaway")).toBeNull();
      expect(await store.listPending("user-1")).toEqual([]);
      expect(recordDataMock).not.toHaveBeenCalled();
      expect(eraseDataMock).not.toHaveBeenCalled();
    });

    it("pushes offline work once the connection returns", async () => {
      const manager = createOfflineManager();
      goOffline();
      await manager.saveAnnotation(
        createCommentAnnotation({ id: "offline-1" })
      );

      window.dispatchEvent(new Event("online"));
      await manager.sync.sync();

      expect(recordDataMock).toHaveBeenCalledWith(
        "user-1",
        "offline-1",
        expect.objectContaining({ id: "offline-1" }),
        { marker: ["publicRead:annotations/GEN/1", "publicRead:annotations"] }
      );
      expect(await store.listPending("user-1")).toEqual([]);
    });

    it("pushes a note under both its chapter and its translation markers", async () => {
      const manager = createOfflineManager();
      goOffline();
      await manager.saveAnnotation(
        createCommentAnnotation({ id: "offline-kjv", translationId: "KJV" })
      );

      window.dispatchEvent(new Event("online"));
      await manager.sync.sync();

      expect(recordDataMock).toHaveBeenCalledWith(
        "user-1",
        "offline-kjv",
        expect.objectContaining({ translationId: "KJV" }),
        {
          marker: [
            "publicRead:annotations/GEN/1",
            "publicRead:annotations/KJV/GEN/1",
            "publicRead:annotations",
          ],
        }
      );
    });

    it("writes a signed-out note to the local bucket", async () => {
      login.userId.value = null;
      const manager = createOfflineManager();

      await manager.saveAnnotation(createCommentAnnotation({ id: "draft" }));

      expect(await store.get(LOCAL_OWNER, "draft")).not.toBeNull();
      expect(recordDataMock).not.toHaveBeenCalled();
    });

    it("starts a signed-out draft offline without prompting to sign in", async () => {
      login.userId.value = null;
      const manager = createOfflineManager();
      goOffline();

      await manager.createNewAnnotation();

      // With somewhere local to put it, the note is drafted straight away and
      // becomes the account's when the user signs in later.
      expect(login.login).not.toHaveBeenCalled();
      expect(manager.editingAnnotation.value).not.toBeNull();
    });

    it("starts a signed-out draft online without opening the sign-in prompt", async () => {
      // Driven through a real `LoginManager`, so "no prompt" means the prompt
      // genuinely never opened, not that a mock happened to agree. Signing in
      // is offered inside the editor instead; asking on every note got in the
      // way of people who just wanted to write one.
      const realLogin = createLoginManager({ os });
      const manager = createAnnotationsManager(
        os,
        realLogin,
        tabs,
        discover,
        undefined,
        { store }
      );
      offlineManagers.push(manager);
      expect(manager.sync.isOnline.value).toBe(true);

      await manager.createNewAnnotation();

      expect(realLogin.isLoginOpen.value).toBe(false);
      const draft = manager.editingAnnotation.value;
      expect(draft).not.toBeNull();
      expect(discover.view.value).toBe("create_annotation");

      // And the note the editor was opened for is genuinely kept, under the
      // signed-out bucket, without reaching for a record that doesn't exist.
      await manager.saveEditingAnnotation();

      expect(await store.get(LOCAL_OWNER, draft!.id)).not.toBeNull();
      expect(recordDataMock).not.toHaveBeenCalled();
    });

    it("credits a draft started signed out to the account signed in before saving it", async () => {
      login.userId.value = null;
      const manager = createOfflineManager();
      await manager.createNewAnnotation();
      const draftId = manager.editingAnnotation.value!.id;

      login.userId.value = "user-1";
      await manager.saveEditingAnnotation();

      const saved = await store.get("user-1", draftId);
      expect(saved?.payload?.data.userId).toBe("user-1");
    });

    it("credits a note saved signed out to the account that edits it after signing in", async () => {
      login.userId.value = null;
      const manager = createOfflineManager();
      const note = createCommentAnnotation({
        id: "saved-signed-out",
        data: { type: "comment", html: "<p>Hello</p>", userId: null },
      });
      await manager.saveAnnotation(note);

      // Signing in moves the note into the account as it was, still authorless.
      login.userId.value = "user-1";
      await vi.waitFor(async () => {
        const adopted = await store.get("user-1", note.id);
        expect(adopted?.payload?.data.userId).toBeNull();
      });

      manager.editAnnotation(note);
      await manager.saveEditingAnnotation();

      const saved = await store.get("user-1", note.id);
      expect(saved?.payload?.data.userId).toBe("user-1");
    });

    describe("localSaveReason", () => {
      it("is null while signed in and online, where a note reaches the account", () => {
        const manager = createOfflineManager();

        expect(manager.localSaveReason.value).toBeNull();
      });

      it("names being signed out, and clears once the user signs in", () => {
        login.userId.value = null;
        const manager = createOfflineManager();

        expect(manager.localSaveReason.value).toBe("signed-out");

        login.userId.value = "user-1";
        expect(manager.localSaveReason.value).toBeNull();
      });

      it("names being offline, and clears once the connection returns", () => {
        const manager = createOfflineManager();
        goOffline();

        expect(manager.localSaveReason.value).toBe("offline");

        window.dispatchEvent(new Event("online"));
        expect(manager.localSaveReason.value).toBeNull();
      });

      it("names both when signed out and offline", () => {
        login.userId.value = null;
        const manager = createOfflineManager();
        goOffline();

        expect(manager.localSaveReason.value).toBe("signed-out-offline");

        window.dispatchEvent(new Event("online"));
        expect(manager.localSaveReason.value).toBe("signed-out");
      });

      it("is null under a record override, whose notes are never kept on the device", () => {
        login.userId.value = null;
        const manager = createAnnotationsManager(
          os,
          login,
          tabs,
          discover,
          "team-record",
          { store }
        );
        offlineManagers.push(manager);
        goOffline();

        expect(manager.localSaveReason.value).toBeNull();
      });

      it("is null without a local store, where nothing is kept on the device", () => {
        login.userId.value = null;
        const manager = createAnnotationsManager(
          os,
          login,
          tabs,
          discover,
          undefined,
          { store: null }
        );
        offlineManagers.push(manager);

        expect(manager.localSaveReason.value).toBeNull();
      });
    });

    it("shows signed-out drafts in the chapter listing", async () => {
      login.userId.value = null;
      const manager = createOfflineManager();
      await manager.saveAnnotation(createCommentAnnotation({ id: "draft" }));

      const listed = await manager.listAnnotationsForChapter("GEN", 1);

      expect(listed.map((a) => a.id)).toEqual(["draft"]);
      // `LOCAL_OWNER` is not a record name, so nothing should be asked of the
      // server on this path.
      expect(listDataByMarkerMock).not.toHaveBeenCalled();
    });

    it("retries a failed load once the connection returns, instead of caching it as empty", async () => {
      // A refresh failure leaves the mirror empty but unsettled. The old
      // behaviour settled it, so the chapter read as "you have no annotations"
      // for the rest of the page's life even after the connection came back.
      listDataByMarkerMock.mockRejectedValue(new Error("offline"));
      const manager = createOfflineManager();

      const view = manager.getAnnotationsForChapter("GEN", 1);
      expect(view.value).toEqual([]);
      // Waits for the failed load to finish, not merely to start.
      await settle();
      expect(listDataByMarkerMock).toHaveBeenCalledTimes(1);

      // Reading again must not spin up another request while still failing —
      // reads happen inside a `computed`, so retrying per read would spin.
      expect(view.value).toEqual([]);
      expect(view.value).toEqual([]);
      expect(listDataByMarkerMock).toHaveBeenCalledTimes(1);

      serverList([createCommentAnnotation({ id: "later" })]);
      goOffline();
      window.dispatchEvent(new Event("online"));

      await vi.waitFor(() =>
        expect(view.value.map((a) => a.id)).toEqual(["later"])
      );
    });

    it("reads a friend's chapter again when the connection returns only if it's on screen", async () => {
      listDataByMarkerMock.mockRejectedValue(new Error("offline"));
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      const manager = createOfflineManager();
      goOffline();
      const shown = manager.getUserAnnotationsForChapter("friend-a", "GEN", 1);
      const leftBehind = manager.getUserAnnotationsForChapter(
        "friend-b",
        "GEN",
        2
      );
      const stopShowing = effect(() => void shown.value);
      let stopShowingLeftBehind = effect(() => void leftBehind.value);
      const listingsFor = (record: string) =>
        listDataByMarkerMock.mock.calls.filter(([r]) => r === record).length;

      try {
        await waitForCondition(
          () => listingsFor("friend-a") === 1 && listingsFor("friend-b") === 1
        );
        await settle();
        // Friend B's chapter was visited offline, then left.
        stopShowingLeftBehind();
        listDataByMarkerMock.mockImplementation(
          async (record: string, _marker: string, lastAddress?: string) => {
            const id = `${record}-note`;
            return {
              success: true,
              items: lastAddress
                ? []
                : [{ address: id, data: createCommentAnnotation({ id }) }],
              totalCount: 1,
            };
          }
        );

        window.dispatchEvent(new Event("online"));

        await vi.waitFor(() =>
          expect(shown.value.map((a) => a.id)).toEqual(["friend-a-note"])
        );
        await settle();
        expect(listingsFor("friend-b")).toBe(1);

        stopShowingLeftBehind = effect(() => void leftBehind.value);
        await vi.waitFor(() =>
          expect(leftBehind.value.map((a) => a.id)).toEqual(["friend-b-note"])
        );
      } finally {
        stopShowing();
        stopShowingLeftBehind();
        consoleError.mockRestore();
      }
    });

    it("doesn't show a friend a note their device hasn't sent yet, after switching accounts", async () => {
      // Signed in as the friend, who saves a note offline on this device.
      login.userId.value = "friend-user";
      serverList([createCommentAnnotation({ id: "on-server" })]);
      const manager = createOfflineManager();
      goOffline();
      await manager.saveAnnotation(createCommentAnnotation({ id: "unsent" }));
      // Asked for afresh on every check, as `visibleChapterAnnotations` does
      // on every render: that call is what starts the re-read after the
      // switch. A view held from before the switch and only watched isn't
      // read again, so memoizing that call would reopen this leak.
      const theirNotes = () =>
        manager.getUserAnnotationsForChapter("friend-user", "GEN", 1);
      await waitForCondition(() =>
        theirNotes().value.some((a) => a.id === "unsent")
      );

      // Someone else signs in on the same device and views them as a friend.
      login.userId.value = "user-1";

      await vi.waitFor(() =>
        expect(theirNotes().value.map((a) => a.id)).toEqual(["on-server"])
      );
    });

    it("keeps an unsent edit when the server list is refreshed", async () => {
      const manager = createOfflineManager();
      const mine = createCommentAnnotation({
        id: "ann-1",
        data: { type: "comment", html: "<p>mine</p>" },
      });
      goOffline();
      await manager.saveAnnotation(mine);
      window.dispatchEvent(new Event("online"));

      serverList([
        createCommentAnnotation({
          id: "ann-1",
          data: { type: "comment", html: "<p>theirs</p>" },
        }),
      ]);

      const listed = await manager.listAnnotationsForChapter("GEN", 1);

      // The unsent edit wins locally; deciding between the two is the sync
      // pass's job, not the refresh's.
      expect(listed[0]?.data.html).toBe("<p>mine</p>");
    });

    it("drops a note the server no longer has when refreshing", async () => {
      const manager = createOfflineManager();
      await store.put(
        annotationSyncedRow("user-1", createCommentAnnotation({ id: "gone" }))
      );
      serverList([]);

      const listed = await manager.listAnnotationsForChapter("GEN", 1);

      expect(listed).toEqual([]);
      expect(await store.get("user-1", "gone")).toBeNull();
    });

    it("still writes straight to the server for another account's record", async () => {
      const manager = createOfflineManager();

      await manager.saveAnnotation(createCommentAnnotation({ id: "shared" }), {
        recordName: "shared-record",
        group: "team_notes",
      });

      // Not this device's note to queue.
      expect(recordDataMock).toHaveBeenCalledWith(
        "shared-record",
        "shared",
        expect.anything(),
        { marker: ["publicRead:team_notes/GEN/1"] }
      );
      expect(await store.get("user-1", "shared")).toBeNull();
    });

    it("files a save under the account it started as, not whoever signs in next", async () => {
      const manager = createOfflineManager();
      goOffline();
      manager.editAnnotation(createCommentAnnotation({ id: "alice-note" }));

      // The account changes while the save is mid-flight (two IndexedDB round
      // trips). The durable row was always written correctly; it was the UI
      // cache that re-read the *current* login and filed it under the newcomer.
      const savePromise = manager.saveEditingAnnotation();
      login.userId.value = "user-2";
      await savePromise;

      // Nothing of Alice's may appear in the account now signed in.
      const view = manager.getAnnotationsForChapter("GEN", 1);
      await settle();
      expect(view.value.map((a) => a.id)).not.toContain("alice-note");
      expect(await store.get("user-1", "alice-note")).not.toBeNull();
      expect(await store.get("user-2", "alice-note")).toBeNull();
    });

    it("removes a deleted note from the account it started as", async () => {
      const manager = createOfflineManager();
      const annotation = createCommentAnnotation({ id: "known" });
      await store.put(annotationSyncedRow("user-1", annotation));
      goOffline();

      const deletePromise = manager.deleteAnnotationAndRefresh(annotation);
      login.userId.value = "user-2";
      await deletePromise;

      // The tombstone belongs to user-1, and user-2's view must be unaffected.
      const row = await store.get("user-1", "known");
      expect(row?.deleted).toBe(true);
      expect(await store.get("user-2", "known")).toBeNull();
    });

    it("reports how many changes are waiting", async () => {
      const manager = createOfflineManager();
      goOffline();

      await manager.saveAnnotation(createCommentAnnotation({ id: "a" }));
      await manager.saveAnnotation(
        createCommentAnnotation({ id: "b", verseNumber: 2 })
      );
      await manager.sync.refreshPendingCount();

      expect(manager.sync.pendingCount.value).toBe(2);
    });

    describe("listAllAnnotations()", () => {
      it("lists the notes saved on this device while signed out", async () => {
        login.userId.value = null;
        const listAllData = vi.spyOn(os, "listAllData");
        const manager = createOfflineManager();
        await manager.saveAnnotation(
          createCommentAnnotation({ id: "local-1" })
        );

        const result = await manager.listAllAnnotations();

        expect(result.items.map((a) => a.id)).toEqual(["local-1"]);
        expect(result.complete).toBe(true);
        expect(listAllData).not.toHaveBeenCalled();
      });

      it("lists this device's notes offline instead of failing", async () => {
        const listAllData = vi.spyOn(os, "listAllData");
        const manager = createOfflineManager();
        goOffline();
        await manager.saveAnnotation(createCommentAnnotation({ id: "mine" }));

        const result = await manager.listAllAnnotations();

        expect(result.items.map((a) => a.id)).toEqual(["mine"]);
        expect(result.complete).toBe(false);
        expect(listAllData).not.toHaveBeenCalled();
      });

      it("falls back to this device's notes when the server can't be read", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        vi.spyOn(os, "listAllData").mockRejectedValue(new Error("network"));
        const kept = createCommentAnnotation({ id: "kept" });
        await store.put(annotationSyncedRow("user-1", kept));
        const manager = createOfflineManager();

        const result = await manager.listAllAnnotations();

        expect(result.items).toEqual([kept]);
        expect(result.complete).toBe(false);
        warn.mockRestore();
      });

      it("shows unsent edits and deletions over the server's copy", async () => {
        const original = createCommentAnnotation({ id: "edited" });
        const removed = createCommentAnnotation({ id: "removed" });
        const untouched = createCommentAnnotation({ id: "untouched" });
        vi.spyOn(os, "listAllData").mockResolvedValue({
          success: true,
          items: [original, removed, untouched].map((a) => ({
            address: a.id,
            data: a,
          })),
        });
        const manager = createOfflineManager();
        await settle();
        const edited = {
          ...original,
          data: { ...original.data, html: "<p>Changed offline</p>" },
        };
        await store.put(
          pendingRow({
            owner: "user-1",
            address: edited.id,
            collection: annotationCollection("GEN", 1),
            payload: edited,
            base: original,
          })
        );
        await store.put(
          pendingRow({
            owner: "user-1",
            address: removed.id,
            collection: annotationCollection("GEN", 1),
            payload: null,
            base: removed,
          })
        );

        const result = await manager.listAllAnnotations();

        expect(result.complete).toBe(true);
        expect(
          Object.fromEntries(result.items.map((a) => [a.id, a.data.html]))
        ).toEqual({
          edited: "<p>Changed offline</p>",
          untouched: "<p>Hello</p>",
        });
      });
    });

    describe("when the local database can no longer be opened", () => {
      // What an older tab is left with after a newer one upgrades the database:
      // its connection is closed and every reopen at the old version rejects.
      function useUnusableStore() {
        const closed = () => Promise.reject(new Error("database closed"));
        store = {
          ...createInMemoryRecordStore<Annotation>(),
          get: closed,
          put: closed,
          delete: closed,
        };
      }

      it("saveAnnotation() writes to the server instead of failing", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        useUnusableStore();
        const manager = createOfflineManager();

        const saved = await manager.saveAnnotation(createCommentAnnotation());

        expect(recordDataMock).toHaveBeenCalledWith("user-1", "ann-1", saved, {
          marker: ["publicRead:annotations/GEN/1", "publicRead:annotations"],
        });
        warn.mockRestore();
      });

      it("deleteAnnotation() erases on the server instead of failing", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        useUnusableStore();
        const manager = createOfflineManager();

        await manager.deleteAnnotation("ann-5");

        expect(eraseDataMock).toHaveBeenCalledWith("user-1", "ann-5");
        warn.mockRestore();
      });
    });
  });
  describe("a Custom Branding's notes", () => {
    const LIBRARY = "seedbible-content-lib1";
    const grace = { recordName: LIBRARY, name: "Grace Church" };
    let store: OfflineRecordStore<Annotation>;
    const managers: AnnotationsManager[] = [];

    beforeEach(() => {
      store = createInMemoryRecordStore<Annotation>();
    });
    afterEach(() => {
      for (const manager of managers) {
        manager.sync.dispose();
      }
      managers.length = 0;
    });

    function createBrandingManager(
      options: {
        brandings?: { recordName: string; name: string }[];
        activeBranding?: { recordName: string; name: string } | null;
        loadBrandings?: () => void;
        confirmDiscardUnsavedAnnotation?: (onDiscard: () => void) => void;
        recordOverride?: string;
      } = {}
    ) {
      const manager = createAnnotationsManager(
        os,
        login,
        tabs,
        discover,
        options.recordOverride,
        {
          store,
          brandings: signal(options.brandings ?? [grace]),
          activeBranding: signal(options.activeBranding ?? null),
          loadBrandings: options.loadBrandings,
          confirmDiscardUnsavedAnnotation:
            options.confirmDiscardUnsavedAnnotation,
        }
      );
      managers.push(manager);
      return manager;
    }

    async function writeNote(manager: AnnotationsManager, html: string) {
      manager.editingAnnotation.value = {
        ...manager.editingAnnotation.value!,
        data: { ...manager.editingAnnotation.value!.data, html },
      };
      await manager.saveEditingAnnotation();
    }

    describe("onStarted", () => {
      it("runs as the note opens", async () => {
        const onStarted = vi.fn();
        const manager = createBrandingManager();

        await manager.createNewAnnotation({ recordName: LIBRARY, onStarted });

        expect(onStarted).toHaveBeenCalledTimes(1);
        expect(manager.isDraftingNewAnnotation.value).toBe(true);
      });

      it("runs for a note opened to edit, and onDone once it's saved back to the branding", async () => {
        const onStarted = vi.fn();
        const onDone = vi.fn();
        const manager = createBrandingManager();
        const note = createCommentAnnotation({ id: "brand-note" });

        manager.editAnnotation(note, {
          recordName: LIBRARY,
          onStarted,
          onDone,
        });
        expect(onStarted).toHaveBeenCalledTimes(1);
        expect(manager.editingAnnotation.value?.id).toBe("brand-note");

        await writeNote(manager, "<p>Changed</p>");

        expect(recordDataMock).toHaveBeenCalledWith(
          LIBRARY,
          "brand-note",
          expect.objectContaining({
            data: expect.objectContaining({ html: "<p>Changed</p>" }),
          }),
          expect.anything()
        );
        expect(onDone).toHaveBeenCalledTimes(1);
      });

      it("doesn't run when no chapter is open", async () => {
        tab = createMockTab({ bookId: null });
        tabs = createMockTabsManager(tab);
        vi.spyOn(console, "warn").mockImplementation(() => {});
        const onStarted = vi.fn();
        const manager = createBrandingManager();

        await manager.createNewAnnotation({ recordName: LIBRARY, onStarted });

        expect(onStarted).not.toHaveBeenCalled();
        expect(manager.isDraftingNewAnnotation.value).toBe(false);
      });

      it("doesn't run while the person keeps editing an unsaved note, and runs once they discard it", async () => {
        const confirmDiscardUnsavedAnnotation = vi.fn();
        const manager = createBrandingManager({
          confirmDiscardUnsavedAnnotation,
        });
        manager.editAnnotation(createCommentAnnotation());
        manager.setAnnotationEditorDirtyCheck(() => true);
        const onStarted = vi.fn();

        await manager.createNewAnnotation({ recordName: LIBRARY, onStarted });

        expect(confirmDiscardUnsavedAnnotation).toHaveBeenCalledTimes(1);
        expect(onStarted).not.toHaveBeenCalled();

        confirmDiscardUnsavedAnnotation.mock.calls[0]![0]!();
        expect(onStarted).toHaveBeenCalledTimes(1);
        expect(manager.editingRecordName.value).toBe(LIBRARY);
      });
    });

    it("saves a new note for the branding in its library record, not with the user's own", async () => {
      tab = createMockTab({ bookId: "JHN", chapterNumber: 3 });
      tabs = createMockTabsManager(tab);
      const manager = createBrandingManager();

      await manager.createNewAnnotation();
      manager.setEditingRecordName(LIBRARY);
      await writeNote(manager, "<p>For God so loved</p>");

      expect(recordDataMock).toHaveBeenCalledTimes(1);
      const [recordName, address, saved, options] =
        recordDataMock.mock.calls[0]!;
      expect(recordName).toBe(LIBRARY);
      expect(saved).toMatchObject({
        id: address,
        bookId: "JHN",
        chapterNumber: 3,
        data: { html: "<p>For God so loved</p>", userId: "user-1" },
      });
      // Readers find it by its chapter, the team by the branding marker; it
      // isn't listed among the user's own notes.
      expect(options).toEqual({
        marker: [
          "publicRead:annotations/JHN/3",
          "publicRead:annotations/BSB/JHN/3",
          "seedBibleContentAnnotation",
        ],
      });
      expect(await store.listForCollection("user-1", "JHN/3")).toEqual([]);
      expect(manager.getAnnotationsForChapter("JHN", 3).value).toEqual([]);
      expect(manager.editingAnnotation.value).toBeNull();
      expect(manager.editingRecordName.value).toBeNull();
    });

    it("saves with the user's own notes when no branding is chosen", async () => {
      const manager = createBrandingManager();

      await manager.createNewAnnotation();
      await writeNote(manager, "<p>Mine</p>");

      expect(recordDataMock).not.toHaveBeenCalledWith(
        LIBRARY,
        expect.anything(),
        expect.anything(),
        expect.anything()
      );
      expect(manager.getAnnotationsForChapter("GEN", 1).value).toHaveLength(1);
    });

    it("starts a note for the branding it was asked for, and runs onDone after saving", async () => {
      const onDone = vi.fn();
      const manager = createBrandingManager();

      await manager.createNewAnnotation({ recordName: LIBRARY, onDone });
      expect(manager.editingRecordName.value).toBe(LIBRARY);
      expect(onDone).not.toHaveBeenCalled();

      await writeNote(manager, "<p>Hi</p>");

      expect(recordDataMock.mock.calls[0]![0]).toBe(LIBRARY);
      expect(onDone).toHaveBeenCalledTimes(1);
      expect(discover.view.value).toBeNull();
    });

    it("runs onDone when the note is cancelled, and not when another note replaces it", async () => {
      const onDone = vi.fn();
      const manager = createBrandingManager();

      await manager.createNewAnnotation({ recordName: LIBRARY, onDone });
      await manager.createNewAnnotation();
      expect(manager.editingRecordName.value).toBeNull();
      manager.cancelEditingAnnotation();
      expect(onDone).not.toHaveBeenCalled();

      await manager.createNewAnnotation({ recordName: LIBRARY, onDone });
      manager.cancelEditingAnnotation();
      expect(onDone).toHaveBeenCalledTimes(1);
      expect(manager.editingAnnotation.value).toBeNull();
    });

    it("keeps the draft and its branding when saving fails", async () => {
      recordDataMock.mockResolvedValueOnce({
        success: false,
        errorCode: "not_authorized",
      });
      vi.spyOn(console, "error").mockImplementation(() => {});
      const onDone = vi.fn();
      const manager = createBrandingManager();
      await manager.createNewAnnotation({ recordName: LIBRARY, onDone });

      await expect(writeNote(manager, "<p>Hi</p>")).rejects.toThrow(
        "not_authorized"
      );

      expect(manager.editingAnnotation.value?.data.html).toBe("<p>Hi</p>");
      expect(manager.editingRecordName.value).toBe(LIBRARY);
      expect(onDone).not.toHaveBeenCalled();
    });

    it("asks for the brandings to be read when a note is started", async () => {
      const loadBrandings = vi.fn();
      const manager = createBrandingManager({ loadBrandings });

      await manager.createNewAnnotation();

      expect(loadBrandings).toHaveBeenCalled();
    });

    it("doesn't move a reply or a saved note to a branding", async () => {
      const manager = createBrandingManager();
      const parent = createCommentAnnotation({
        id: "parent",
        data: { type: "comment", html: "<p>Hi</p>", userId: "friend" },
      });

      await manager.createReply(parent);
      manager.setEditingRecordName(LIBRARY);
      expect(manager.editingRecordName.value).toBeNull();
      manager.cancelEditingAnnotation();

      manager.editAnnotation(createCommentAnnotation());
      manager.setEditingRecordName(LIBRARY);
      expect(manager.editingRecordName.value).toBeNull();
    });

    it("says which brandings the user can write notes for", () => {
      const manager = createBrandingManager();

      expect(manager.brandings.value).toEqual([grace]);
      expect(manager.canEditBrandingNotes(LIBRARY)).toBe(true);
      expect(manager.canEditBrandingNotes("seedbible-content-other")).toBe(
        false
      );
    });

    describe("of the branding being viewed", () => {
      function serveLibraryNotes(notes: Annotation[]) {
        listDataByMarkerMock.mockImplementation(
          async (recordName: string, marker: string) =>
            recordName === LIBRARY && marker === "publicRead:annotations/GEN/1"
              ? {
                  success: true,
                  items: notes.map((note) => ({
                    address: note.id,
                    data: note,
                  })),
                  totalCount: notes.length,
                }
              : { success: true, items: [], totalCount: 0 }
        );
      }

      it("are read from its library record by the chapter's marker, signed in or not", async () => {
        login.userId.value = null;
        const note = createCommentAnnotation({ id: "brand-note" });
        serveLibraryNotes([note]);
        const manager = createBrandingManager({
          brandings: [],
          activeBranding: grace,
        });

        manager.brandingAnnotationsForChapter("GEN", 1);

        await vi.waitFor(() => {
          expect(manager.brandingAnnotationsForChapter("GEN", 1)).toEqual([
            note,
          ]);
        });
        // Kept apart from the user's own and their friends' notes.
        expect(manager.visibleAnnotationsForChapter("GEN", 1)).toEqual([]);
      });

      it("aren't shown when the address names a record for every note", async () => {
        // Every read goes to that record, so its notes would show under the
        // branding's name.
        const other = createCommentAnnotation({ id: "other-note" });
        listDataByMarkerMock.mockResolvedValue({
          success: true,
          items: [{ address: other.id, data: other }],
          totalCount: 1,
        });
        const manager = createBrandingManager({
          activeBranding: grace,
          recordOverride: "custom-record",
        });

        manager.brandingAnnotationsForChapter("GEN", 1);
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(manager.brandingAnnotationsForChapter("GEN", 1)).toEqual([]);
      });

      it("are empty when no branding with notes is being viewed", () => {
        serveLibraryNotes([createCommentAnnotation()]);
        const manager = createBrandingManager({ activeBranding: null });

        expect(manager.brandingAnnotationsForChapter("GEN", 1)).toEqual([]);
        expect(listDataByMarkerMock).not.toHaveBeenCalledWith(
          LIBRARY,
          expect.anything(),
          undefined
        );
      });

      it("are empty when the library can't be read", async () => {
        listDataByMarkerMock.mockResolvedValue({
          success: false,
          errorCode: "server_error",
        });
        vi.spyOn(console, "error").mockImplementation(() => {});
        const manager = createBrandingManager({ activeBranding: grace });

        manager.brandingAnnotationsForChapter("GEN", 1);
        await vi.waitFor(() => {
          expect(listDataByMarkerMock).toHaveBeenCalledWith(
            LIBRARY,
            "publicRead:annotations/GEN/1",
            undefined
          );
        });
        await Promise.resolve();

        expect(manager.brandingAnnotationsForChapter("GEN", 1)).toEqual([]);
      });

      it("show a note the team just wrote alongside the ones already there", async () => {
        const existing = createCommentAnnotation({ id: "existing" });
        serveLibraryNotes([existing]);
        const manager = createBrandingManager({ activeBranding: grace });

        await manager.createNewAnnotation({ recordName: LIBRARY });
        await writeNote(manager, "<p>New</p>");

        await vi.waitFor(() => {
          expect(
            manager
              .brandingAnnotationsForChapter("GEN", 1)
              .map((a) => a.data.html)
              .sort()
          ).toEqual(["<p>Hello</p>", "<p>New</p>"]);
        });
      });

      it("are edited back into the library record", async () => {
        const note = createCommentAnnotation({ id: "brand-note" });
        serveLibraryNotes([note]);
        const manager = createBrandingManager({ activeBranding: grace });
        manager.brandingAnnotationsForChapter("GEN", 1);
        await vi.waitFor(() => {
          expect(manager.brandingAnnotationsForChapter("GEN", 1)).toHaveLength(
            1
          );
        });

        manager.editAnnotation(note, { recordName: LIBRARY });
        expect(manager.editingRecordName.value).toBe(LIBRARY);
        await writeNote(manager, "<p>Changed</p>");

        expect(recordDataMock).toHaveBeenCalledWith(
          LIBRARY,
          "brand-note",
          expect.objectContaining({
            data: expect.objectContaining({ html: "<p>Changed</p>" }),
          }),
          expect.anything()
        );
        expect(
          manager
            .brandingAnnotationsForChapter("GEN", 1)
            .map((a) => a.data.html)
        ).toEqual(["<p>Changed</p>"]);
      });

      it("are deleted from the library record", async () => {
        const note = createCommentAnnotation({ id: "brand-note" });
        serveLibraryNotes([note]);
        const manager = createBrandingManager({ activeBranding: grace });
        manager.brandingAnnotationsForChapter("GEN", 1);
        await vi.waitFor(() => {
          expect(manager.brandingAnnotationsForChapter("GEN", 1)).toHaveLength(
            1
          );
        });

        await manager.deleteAnnotationAndRefresh(note, { recordName: LIBRARY });

        expect(eraseDataMock).toHaveBeenCalledWith(LIBRARY, "brand-note");
        expect(manager.brandingAnnotationsForChapter("GEN", 1)).toEqual([]);
      });
    });
  });
});

describe("annotationVerseNumbers", () => {
  it("returns verseNumbers when present, even if it doesn't match verseNumber/endVerseNumber", () => {
    expect(
      annotationVerseNumbers({
        verseNumber: 3,
        endVerseNumber: 7,
        verseNumbers: [3, 4, 5, 7],
      })
    ).toEqual([3, 4, 5, 7]);
  });

  it("expands verseNumber/endVerseNumber into a range when verseNumbers is absent", () => {
    expect(
      annotationVerseNumbers({ verseNumber: 3, endVerseNumber: 5 })
    ).toEqual([3, 4, 5]);
  });

  it("returns a single verse when endVerseNumber is absent", () => {
    expect(
      annotationVerseNumbers({ verseNumber: 5, endVerseNumber: null })
    ).toEqual([5]);
  });

  it("returns an empty array for a whole-chapter annotation", () => {
    expect(
      annotationVerseNumbers({ verseNumber: null, endVerseNumber: null })
    ).toEqual([]);
  });
});

describe("annotationListHasOtherAuthors", () => {
  it("is false when the list is empty or every comment is the current user's", () => {
    expect(annotationListHasOtherAuthors([], "user-1")).toBe(false);
    expect(
      annotationListHasOtherAuthors(
        [
          createCommentAnnotation({
            data: { type: "comment", html: "<p>Hi</p>", userId: "user-1" },
          }),
        ],
        "user-1"
      )
    ).toBe(false);
  });

  it("ignores comments with no author id, including when signed out", () => {
    const noAuthor = createCommentAnnotation({
      data: { type: "comment", html: "<p>Hi</p>", userId: null },
    });
    expect(annotationListHasOtherAuthors([noAuthor], "user-1")).toBe(false);
    expect(annotationListHasOtherAuthors([noAuthor], null)).toBe(false);
  });

  it("is true when any comment was written by someone else", () => {
    expect(
      annotationListHasOtherAuthors(
        [
          createCommentAnnotation({
            data: { type: "comment", html: "<p>Hi</p>", userId: "user-1" },
          }),
          createCommentAnnotation({
            id: "ann-2",
            data: { type: "comment", html: "<p>Yo</p>", userId: "user-2" },
          }),
        ],
        "user-1"
      )
    ).toBe(true);
    expect(
      annotationListHasOtherAuthors(
        [
          createCommentAnnotation({
            data: { type: "comment", html: "<p>Hi</p>", userId: "user-2" },
          }),
        ],
        "user-1"
      )
    ).toBe(true);
  });
});

describe("formatAnnotationVerseNumbers", () => {
  it("formats a single verse", () => {
    expect(formatAnnotationVerseNumbers([7])).toBe("7");
  });

  it("formats a contiguous run as a range", () => {
    expect(formatAnnotationVerseNumbers([3, 4, 5])).toBe("3-5");
  });

  it("groups a range plus a non-contiguous verse", () => {
    expect(formatAnnotationVerseNumbers([3, 4, 5, 7])).toBe("3-5,7");
  });

  it("sorts and dedupes before grouping", () => {
    expect(formatAnnotationVerseNumbers([7, 3, 5, 4, 4])).toBe("3-5,7");
  });
});

describe("groupAnnotationsByVerseRange", () => {
  it("groups annotations that share the same start and end verse", () => {
    const a = createCommentAnnotation({ id: "a", verseNumber: 3 });
    const b = createCommentAnnotation({ id: "b", verseNumber: 3 });

    const groups = groupAnnotationsByVerseRange([a, b]);

    expect(groups).toHaveLength(1);
    expect(groups[0]?.startVerseNumber).toBe(3);
    expect(groups[0]?.endVerseNumber).toBe(3);
    expect(groups[0]?.annotations.map((x) => x.id)).toEqual(["a", "b"]);
  });

  it("splits annotations with a different start or end verse into separate groups", () => {
    const a = createCommentAnnotation({ id: "a", verseNumber: 3 });
    const b = createCommentAnnotation({
      id: "b",
      verseNumber: 3,
      endVerseNumber: 5,
    });
    const c = createCommentAnnotation({ id: "c", verseNumber: 4 });

    const groups = groupAnnotationsByVerseRange([a, b, c]);

    expect(groups).toHaveLength(3);
  });

  it("splits annotations that share a start/end verse but target different verses in between", () => {
    const gapped = createCommentAnnotation({
      id: "gapped",
      verseNumber: 3,
      endVerseNumber: 5,
      verseNumbers: [3, 5],
    });
    const full = createCommentAnnotation({
      id: "full",
      verseNumber: 3,
      endVerseNumber: 5,
      verseNumbers: [3, 4, 5],
    });

    const groups = groupAnnotationsByVerseRange([gapped, full]);

    expect(groups).toHaveLength(2);
  });

  it("groups annotations that target the identical non-contiguous verse set", () => {
    const a = createCommentAnnotation({
      id: "a",
      verseNumber: 3,
      endVerseNumber: 5,
      verseNumbers: [3, 5],
    });
    const b = createCommentAnnotation({
      id: "b",
      verseNumber: 3,
      endVerseNumber: 5,
      verseNumbers: [3, 5],
    });

    const groups = groupAnnotationsByVerseRange([a, b]);

    expect(groups).toHaveLength(1);
    expect(groups[0]?.annotations.map((x) => x.id)).toEqual(["a", "b"]);
  });

  it("groups whole-chapter annotations together, separate from verse-targeted ones", () => {
    const wholeChapterA = createCommentAnnotation({
      id: "a",
      verseNumber: null,
    });
    const wholeChapterB = createCommentAnnotation({
      id: "b",
      verseNumber: null,
    });
    const verseSpecific = createCommentAnnotation({ id: "c", verseNumber: 3 });

    const groups = groupAnnotationsByVerseRange([
      wholeChapterA,
      verseSpecific,
      wholeChapterB,
    ]);

    expect(groups).toHaveLength(2);
    const chapterGroup = groups.find((g) => g.startVerseNumber === null);
    expect(chapterGroup?.annotations.map((x) => x.id)).toEqual(["a", "b"]);
  });

  it("orders groups with whole-chapter first, then ascending by start verse, then end verse", () => {
    const verse7 = createCommentAnnotation({ id: "verse-7", verseNumber: 7 });
    const verse3to5 = createCommentAnnotation({
      id: "verse-3-5",
      verseNumber: 3,
      endVerseNumber: 5,
    });
    const verse3 = createCommentAnnotation({ id: "verse-3", verseNumber: 3 });
    const wholeChapter = createCommentAnnotation({
      id: "chapter",
      verseNumber: null,
    });

    const groups = groupAnnotationsByVerseRange([
      verse7,
      verse3to5,
      verse3,
      wholeChapter,
    ]);

    expect(groups.map((g) => g.annotations[0]?.id)).toEqual([
      "chapter",
      "verse-3",
      "verse-3-5",
      "verse-7",
    ]);
  });

  it("sorts annotations within a group oldest-first by createdAtMs", () => {
    const newer = createCommentAnnotation({
      id: "newer",
      verseNumber: 3,
      data: { type: "comment", html: "", createdAtMs: 200 },
    });
    const older = createCommentAnnotation({
      id: "older",
      verseNumber: 3,
      data: { type: "comment", html: "", createdAtMs: 100 },
    });

    const groups = groupAnnotationsByVerseRange([newer, older]);

    expect(groups[0]?.annotations.map((a) => a.id)).toEqual(["older", "newer"]);
  });

  it("keeps incoming order when createdAtMs is missing on either side", () => {
    const a = createCommentAnnotation({ id: "a", verseNumber: 3 });
    const b = createCommentAnnotation({
      id: "b",
      verseNumber: 3,
      data: { type: "comment", html: "", createdAtMs: 100 },
    });

    const groups = groupAnnotationsByVerseRange([a, b]);

    expect(groups[0]?.annotations.map((x) => x.id)).toEqual(["a", "b"]);
  });
});

describe("buildThreads", () => {
  const note = (id: string, replyTo?: string) =>
    createCommentAnnotation({
      id,
      data: { type: "comment", html: "", replyTo },
    });
  const group = (...annotations: Annotation[]) => ({
    startVerseNumber: 1,
    endVerseNumber: 1,
    annotations,
  });
  const summarize = (threads: ReturnType<typeof buildThreads>) =>
    threads.map((t) => [t.annotation.id, t.replies.map((r) => r.id)]);

  it("hangs each reply under the note it answers, keeping the group's order", () => {
    const threads = buildThreads(
      group(
        note("a"),
        note("b"),
        note("a-1", "a"),
        note("b-1", "b"),
        note("a-2", "a")
      )
    );

    expect(summarize(threads)).toEqual([
      ["a", ["a-1", "a-2"]],
      ["b", ["b-1"]],
    ]);
  });

  it("keeps a note nobody replied to as a thread of its own", () => {
    expect(summarize(buildThreads(group(note("a"))))).toEqual([["a", []]]);
  });

  it("keeps a reply whose note isn't in the group as a thread of its own, in the group's order", () => {
    expect(
      summarize(
        buildThreads(group(note("orphan", "gone"), note("a"), note("a-1", "a")))
      )
    ).toEqual([
      ["orphan", []],
      ["a", ["a-1"]],
    ]);
  });
});
