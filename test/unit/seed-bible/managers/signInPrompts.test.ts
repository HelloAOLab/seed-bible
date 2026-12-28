// @vitest-environment jsdom
import { formatV1SessionKey } from "@casual-simulation/aux-common";
import type { BookmarksPayload } from "@packages/seed-bible/seed-bible/managers/BookmarksManager";
import { createInMemoryRecordStore } from "@packages/seed-bible/seed-bible/managers/OfflineRecordStore";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import {
  createTestSeedBibleState,
  waitFor,
} from "../testUtils/createTestSeedBibleState";

/**
 * Signing in to a new account, on a device with bookmarks made while signed
 * out, gives the app two questions to ask: whether to add the bookmarks to the
 * account, and what name to show. Only one may follow from the sign-in.
 */
describe("what signing in asks", () => {
  let state: SeedBibleState;

  async function createState() {
    state = await createTestSeedBibleState({
      bookmarksStore: createInMemoryRecordStore<BookmarksPayload>(),
    });
    vi.spyOn(state.os, "getData").mockResolvedValue({
      success: false,
      errorCode: "data_not_found",
      errorMessage: "Data not found",
    } as never);
    vi.spyOn(state.os, "recordData").mockResolvedValue({
      success: true,
    } as never);
    vi.spyOn(state.os, "listAllDataByMarker").mockResolvedValue({
      success: true,
      items: [],
    } as never);
    vi.spyOn(state.os, "listDataByMarker").mockResolvedValue({
      success: true,
      items: [],
    } as never);
  }

  function signIn() {
    state.os.sessionKey.value = formatV1SessionKey(
      "user-1",
      "session-1",
      "secret-1",
      Date.now() + 60 * 60 * 1000
    );
  }

  const asksToAdopt = () =>
    state.modals.modals.value.some((m) => m.id === "adopt-device-content");
  const asksForName = () => state.displayNamePromptVisible.value;

  beforeEach(async () => {
    window.localStorage.clear();
    window.localStorage.setItem("sb-tutorial-seen", "true");
    window.localStorage.setItem("sb-install-dismissed", "true");
    await createState();
  });

  afterEach(() => {
    vi.useRealTimers();
    state.bookmarks.sync.dispose();
    state.highlights.sync.dispose();
    state.annotations.sync.dispose();
    state.os.sessionKey.value = null;
    vi.restoreAllMocks();
  });

  it("asks one of the two questions, and not the other once it's answered", async () => {
    await state.bookmarks.createBookmark(
      { name: "Mornings", colorId: "orange" },
      { translationId: "AAB", bookId: "GEN", chapterNumber: 1 }
    );
    signIn();

    await waitFor(() => asksToAdopt() || asksForName(), 3000);
    expect(state.login.needsDisplayNamePrompt.value).toBe(true);
    expect([asksToAdopt(), asksForName()]).toEqual([true, false]);

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    state.modals.closeModal("adopt-device-content");
    await vi.advanceTimersByTimeAsync(10_000);

    expect(asksToAdopt()).toBe(false);
    expect(asksForName()).toBe(false);
    // Nor does anything else take the chance.
    expect(state.prompts.active.value).toBeNull();
  });

  it("asks for a name once the sign-in dialog has closed", async () => {
    state.login.isLoginOpen.value = true;
    signIn();
    await waitFor(() => state.login.needsDisplayNamePrompt.value, 3000);
    expect(asksForName()).toBe(false);

    state.login.isLoginOpen.value = false;
    await waitFor(asksForName, 3000);

    state.login.updateProfile({ name: "Ada" });
    expect(asksForName()).toBe(false);
  });
});
