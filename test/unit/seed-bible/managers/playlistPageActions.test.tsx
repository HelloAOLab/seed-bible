import { render } from "preact";
import { formatV1SessionKey } from "@casual-simulation/aux-common";
import { act } from "preact/test-utils";
import {
  createTestSeedBibleState,
  waitFor,
} from "../testUtils/createTestSeedBibleState";
import {
  aabBooks,
  createResponse,
  makeChapter,
  makeUrl,
  translations,
} from "./testUtils/mockBibleApiData";
import {
  PLAYLIST_PAGE_PANE_ID,
  type SeedBibleState,
} from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import {
  PlaylistPlayHistorySchema,
  PlaylistSchema,
} from "@packages/seed-bible/seed-bible/managers/PlaylistManager";
import { I18nProvider } from "@packages/seed-bible/seed-bible/i18n/I18nManager";
import { ModalHost } from "@packages/seed-bible/seed-bible/components/ModalHost/ModalHost";

const PRIVATE_API_ENDPOINT = "https://vmfnri.helloao.org";
const PAGE_PATH = "/en/playlist/owner.playlist_shared/exodus-stories";

const PLAYLIST = PlaylistSchema.parse({
  id: "playlist_shared",
  recordName: "owner",
  authorUserId: "author-1",
  title: "Exodus Stories",
  description: null,
  items: [
    {
      type: "bible-verse",
      translationId: "AAB",
      ref: { bookId: "EXO", chapter: 2 },
    },
    {
      type: "bible-verse",
      translationId: "AAB",
      ref: { bookId: "EXO", chapter: 3 },
    },
    {
      type: "bible-verse",
      translationId: "AAB",
      ref: { bookId: "EXO", chapter: 4 },
    },
  ],
  createdAtMs: 1,
  updatedAtMs: 1,
});

describe("a playlist's page: Share, and its owner's Edit and Delete", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    localStorage.clear();
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    vi.restoreAllMocks();
    localStorage.removeItem("sessionKey");
  });

  async function openPage(userId: string | null, search = "") {
    window.history.replaceState(null, "", `${PAGE_PATH}${search}`);
    const state = await createTestSeedBibleState({
      responses: {
        [makeUrl("/api/available_translations.json", PRIVATE_API_ENDPOINT)]:
          createResponse(translations),
        [makeUrl("/api/AAB/books.json", PRIVATE_API_ENDPOINT)]:
          createResponse(aabBooks),
        [makeUrl("/api/AAB/GEN/1.json", PRIVATE_API_ENDPOINT)]: createResponse(
          makeChapter(aabBooks, "GEN", 1)
        ),
        [makeUrl("/api/AAB/EXO/2.json", PRIVATE_API_ENDPOINT)]: createResponse(
          makeChapter(aabBooks, "EXO", 2)
        ),
        // What signing in asks the records server: nothing found.
        "https://auth.seedbible.org/api/v3/callProcedure": createResponse({
          success: true,
          data: null,
          items: [],
          totalCount: 0,
        }),
      },
      todayOpen: "fromUrl",
      initialPlaylistPageSeed: {
        locator: "owner.playlist_shared",
        item: PLAYLIST,
        authorName: "Ruth",
      },
    });
    if (userId) {
      await act(async () => {
        state.os.sessionKey.value = formatV1SessionKey(
          userId,
          "session-1",
          "secret-1",
          Date.now() + 1000 * 60 * 60
        );
      });
      await waitFor(() => state.login.userId.value === userId, 2000);
    }
    await waitFor(() => pageOpen(state), 2000);
    draw(state);
    return state;
  }

  const pageOpen = (state: SeedBibleState) =>
    state.panes.panes.value.some((pane) => pane.id === PLAYLIST_PAGE_PANE_ID);

  function draw(state: SeedBibleState) {
    const pane = state.panes.panes.value.find(
      (p) => p.id === PLAYLIST_PAGE_PANE_ID
    );
    act(() => {
      render(
        <I18nProvider i18n={state.i18n}>
          {pane?.component() ?? null}
          <ModalHost manager={state.modals} isMobile={state.app.isMobile} />
        </I18nProvider>,
        container
      );
    });
  }

  const header = () => container.querySelector(".sb-playlist-page-header")!;
  const menuButton = () =>
    header().querySelector<HTMLButtonElement>(
      '[aria-label="Playlist options"]'
    );
  const menuItem = (label: string) =>
    Array.from(
      document.querySelectorAll<HTMLElement>(".sb-context-menu-item")
    ).find((item) => item.textContent?.includes(label))!;

  it("opens the share sheet from Share, for anyone", async () => {
    const state = await openPage(null);

    act(() =>
      header().querySelector<HTMLButtonElement>('[aria-label="Share"]')!.click()
    );
    expect(
      state.modals.modals.value.some(
        (modal) =>
          typeof modal.title === "object" &&
          modal.title.key === "share-sheet-title"
      )
    ).toBe(true);
  });

  // On a wider screen the playlist's own Share is the one at hand while it
  // plays, so it's where Embed has to be.
  it("offers to embed the playlist's page from its Share", async () => {
    const state = await openPage(null);

    act(() =>
      header().querySelector<HTMLButtonElement>('[aria-label="Share"]')!.click()
    );
    draw(state);
    const embed = Array.from(document.querySelectorAll("button")).find(
      (button) => button.textContent?.includes("Embed")
    );
    expect(embed?.textContent).toContain("Add this playlist to a website");
    act(() => embed!.click());

    const src = document.querySelector("iframe")?.getAttribute("src") ?? "";
    expect(new URL(src).pathname).toBe(PAGE_PATH);
    expect(new URL(src).searchParams.get("embed")).toBe("minimal");
  });

  it("has no Edit or Delete for someone else's playlist", async () => {
    await openPage("someone-else");

    expect(menuButton()).toBeNull();
  });

  it("has no save star, Edit or Delete in an embed, even for its owner, keeping Start and Share", async () => {
    await openPage("author-1", "?embed=minimal");

    expect(menuButton()).toBeNull();
    expect(header().querySelector(".sb-playlist-page-save")).toBeNull();
    expect(header().querySelector('[aria-label="Share"]')).not.toBeNull();
    expect(container.textContent).toContain("Start Reading");
  });

  describe("with the viewer partway through it", () => {
    /** Gives the signed-in viewer a play-history row at the second step. */
    function partwayThrough(state: SeedBibleState) {
      state.playlists.userPlaylistHistory.value = [
        PlaylistPlayHistorySchema.parse({
          id: "history-1",
          recordName: "reader-1",
          userId: "reader-1",
          playlistId: PLAYLIST.id,
          playlistRecordName: PLAYLIST.recordName,
          playlistTitle: PLAYLIST.title,
          playlistDescription: null,
          playlistHeroImageUrl: null,
          previousHistoryId: null,
          totalSteps: 3,
          currentStep: 1,
          lastItem: PLAYLIST.items[1],
          startedAtMs: 1,
          endedAtMs: 2,
          durationMs: 1,
          createdAtMs: 1,
          updatedAtMs: 2,
        }),
      ];
      draw(state);
    }

    it("offers to continue on the full site", async () => {
      const state = await openPage("reader-1");
      partwayThrough(state);

      expect(container.textContent).toContain("Continue Reading");
    });

    // The viewer's own progress, which an embed doesn't update: showing it
    // there would leave it stuck, inside someone else's page.
    it("only offers to start in an embed", async () => {
      const state = await openPage("reader-1", "?embed=minimal");
      partwayThrough(state);

      expect(container.textContent).toContain("Start Reading");
      expect(container.textContent).not.toContain("Continue Reading");
      expect(container.textContent).not.toContain("Start over");
    });
  });

  it("lets its owner edit it, leaving the page for the editor", async () => {
    const state = await openPage("author-1");

    act(() => menuButton()!.click());
    act(() => menuItem("Edit").click());

    expect(state.playlists.editingPlaylist.value?.id).toBe("playlist_shared");
    await waitFor(() => !pageOpen(state), 2000);
    expect(new URL(window.location.href).pathname).not.toBe(PAGE_PATH);
  });

  it("lets its owner delete it once confirmed, leaving the page", async () => {
    const state = await openPage("author-1");
    const deletePlaylist = vi
      .spyOn(state.playlists, "deletePlaylist")
      .mockResolvedValue();

    act(() => menuButton()!.click());
    act(() => menuItem("Delete").click());
    draw(state);
    expect(deletePlaylist).not.toHaveBeenCalled();
    await act(async () => {
      document
        .querySelector<HTMLButtonElement>(
          ".sb-confirm-delete .sb-delete-button"
        )!
        .click();
    });

    expect(deletePlaylist).toHaveBeenCalledWith(
      expect.objectContaining({ id: "playlist_shared" })
    );
    await waitFor(() => !pageOpen(state), 2000);
  });
});
