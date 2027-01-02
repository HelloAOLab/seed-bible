import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { PlayPlaylistView } from "@packages/seed-bible/seed-bible/components/PlayPlaylistView/PlayPlaylistView";
import { PlaylistPagePane } from "@packages/seed-bible/seed-bible/components/PlaylistPagePane/PlaylistPagePane";
import { PlaylistStepRow } from "@packages/seed-bible/seed-bible/components/PlaylistOverview/PlaylistOverview";
import {
  createPlayingState,
  type Playlist,
  type PlaylistItemData,
  type PlaylistManager,
} from "@packages/seed-bible/seed-bible/managers/PlaylistManager";
import type {
  TabsManager,
  ReaderTab,
} from "@packages/seed-bible/seed-bible/managers/TabsManager";
import type { TranslationBook } from "@packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";
import type { ModalManager } from "@packages/seed-bible/seed-bible/managers/ModalManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import { readingPlanDayPlaylist } from "@packages/seed-bible/seed-bible/managers/BibleToolsManager";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});

function createPlaylist(overrides: Partial<Playlist> = {}): Playlist {
  return {
    id: "playlist-1",
    recordName: "user-1",
    authorUserId: "user-1",
    title: "My Playlist",
    description: null,
    items: [],
    createdAtMs: 1,
    updatedAtMs: 1,
    ...overrides,
  };
}

function verseItem(
  overrides: Partial<PlaylistItemData & { type: "bible-verse" }> = {}
): PlaylistItemData {
  return {
    type: "bible-verse",
    ref: { bookId: "GEN", chapter: 1, verse: 1 },
    ...overrides,
  } as PlaylistItemData;
}

function createMockPlaylists(
  playing: ReturnType<typeof createPlayingState> | null,
  authorName: string | null = null,
  openingPlayback = false,
  isMobile = false
): {
  playlists: PlaylistManager;
  goBackFromPlayingView: ReturnType<typeof vi.fn>;
  openQueueItem: ReturnType<typeof vi.fn>;
} {
  const goBackFromPlayingView = vi.fn();
  const openQueueItem = vi.fn();
  return {
    playlists: {
      playing: signal(playing),
      playingAuthorName: signal(authorName),
      openingPlayback: signal(openingPlayback),
      isMobile: signal(isMobile),
      goBackFromPlayingView,
      openQueueItem,
      getPlaylistShareUrl: (playlist: Playlist) =>
        `https://example.com/${playlist.recordName}.${playlist.id}`,
    } as unknown as PlaylistManager,
    goBackFromPlayingView,
    openQueueItem,
  };
}

function book(id: string, name: string): TranslationBook {
  return { id, name, commonName: name } as TranslationBook;
}

function createMockTabs(tab: ReaderTab | null = null): TabsManager {
  return {
    tabs: signal(tab ? [tab] : []),
    selectedTabId: signal(tab?.id ?? null),
  } as unknown as TabsManager;
}

function createMockTab(books: TranslationBook[] = []): ReaderTab {
  return {
    id: "tab-1",
    readingState: {
      translationBooks: signal(
        books.length ? { translation: {}, books } : null
      ),
    },
  } as unknown as ReaderTab;
}

const modals = {} as ModalManager;

/**
 * The app state the view reads saves through. `savedId` is the id of the
 * playing playlist's save, when it has one.
 */
function createState(savedId: string | null = null) {
  const openModal = vi.fn();
  const save = savedId ? { id: savedId } : undefined;
  const state = {
    saves: {
      isPlaylistSaved: () => save !== undefined,
      getPlaylistSave: () => save,
    },
    modals: { openModal },
    app: { toast: vi.fn() },
  } as unknown as SeedBibleState;
  return { state, openModal };
}

describe("PlayPlaylistView", () => {
  let container: HTMLDivElement;
  let state: SeedBibleState;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    state = createState().state;
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  it("renders nothing when nothing is playing", () => {
    const { playlists } = createMockPlaylists(null);
    const tabs = createMockTabs();

    act(() => {
      render(
        <PlayPlaylistView
          playlists={playlists}
          tabs={tabs}
          modals={modals}
          state={state}
        />,
        container
      );
    });

    expect(container.querySelector(".sb-play-playlist")).toBeNull();
  });

  describe("header", () => {
    function renderView(playlists: PlaylistManager) {
      act(() => {
        render(
          <PlayPlaylistView
            playlists={playlists}
            tabs={createMockTabs()}
            modals={modals}
            state={state}
          />,
          container
        );
      });
    }

    it("shows the playing playlist's title, and leaves the playlist from the back button", () => {
      const { playlists, goBackFromPlayingView } = createMockPlaylists(
        createPlayingState([createPlaylist({ title: "Evening Reading" })])
      );
      renderView(playlists);

      expect(
        container.querySelector(".sb-playlist-page-title")?.textContent
      ).toBe("Evening Reading");

      act(() => {
        container
          .querySelector(".sb-playlist-page-back")!
          .dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      expect(goBackFromPlayingView).toHaveBeenCalledTimes(1);
    });

    it("falls back to 'Untitled playlist'", () => {
      const { playlists } = createMockPlaylists(
        createPlayingState([createPlaylist({ title: null })])
      );
      renderView(playlists);

      expect(
        container.querySelector(".sb-playlist-page-title")?.textContent
      ).toBe("Untitled playlist");
    });

    it("shows a spinner while the playlist is still opening", () => {
      const playing = createPlayingState([createPlaylist()]);
      renderView(createMockPlaylists(playing).playlists);
      expect(
        container.querySelector(".sb-playlist-page-title .sb-spinner")
      ).toBeNull();

      renderView(createMockPlaylists(playing, null, true).playlists);
      expect(
        container.querySelector(".sb-playlist-page-title .sb-spinner")
      ).not.toBeNull();
    });

    const saveButton = () =>
      container.querySelector<HTMLButtonElement>(".sb-playlist-page-save");

    it("has a star that saves the playing playlist", () => {
      const created = createState();
      state = created.state;
      renderView(
        createMockPlaylists(createPlayingState([createPlaylist()])).playlists
      );

      expect(saveButton()?.getAttribute("aria-label")).toBe("Save playlist");
      expect(
        saveButton()?.classList.contains("sb-playlist-page-save-saved")
      ).toBe(false);

      act(() => {
        saveButton()!.click();
      });
      expect(created.openModal.mock.calls[0]![0].id).toBe(
        "save-category-playlist-user-1-playlist-1"
      );
    });

    it("fills the star when the playing playlist is saved, and edits that save", () => {
      const created = createState("save-1");
      state = created.state;
      renderView(
        createMockPlaylists(createPlayingState([createPlaylist()])).playlists
      );

      expect(saveButton()?.getAttribute("aria-label")).toBe("Edit save");
      expect(
        saveButton()?.classList.contains("sb-playlist-page-save-saved")
      ).toBe(true);

      act(() => {
        saveButton()!.click();
      });
      expect(created.openModal.mock.calls[0]![0].id).toBe("save-edit-save-1");
    });

    it("has a Share button that opens the playlist's share window", () => {
      const openModal = vi.fn();
      act(() => {
        render(
          <PlayPlaylistView
            playlists={
              createMockPlaylists(createPlayingState([createPlaylist()]))
                .playlists
            }
            tabs={createMockTabs()}
            modals={{ openModal } as unknown as ModalManager}
            state={state}
          />,
          container
        );
      });

      act(() => {
        container
          .querySelector<HTMLButtonElement>(".sb-playlist-page-share")!
          .click();
      });
      expect(openModal.mock.calls[0]![0].id).toBe(
        "share-playlist-user-1-playlist-1"
      );
    });

    it("has no star or Share while a reading plan's day plays", () => {
      // Built the way the reading plans pane builds it, so the buttons show up
      // here if a day's queue ever starts looking like a stored playlist.
      const day = readingPlanDayPlaylist(
        {
          address: "plan-1",
          recordName: "record-1",
          title: "Through the Gospels",
          description: null,
          heroImageUrl: null,
          authorUserId: "someone-else",
        },
        [verseItem()]
      );
      renderView(createMockPlaylists(createPlayingState([day])).playlists);

      expect(container.querySelector(".sb-playlist-page-title")).not.toBeNull();
      expect(saveButton()).toBeNull();
      expect(container.querySelector(".sb-playlist-page-share")).toBeNull();
    });

    it("has no close button; the back button is the way out", () => {
      renderView(
        createMockPlaylists(createPlayingState([createPlaylist()])).playlists
      );

      expect(
        container.querySelector(".sb-discover-panel-header-close")
      ).toBeNull();
      expect(
        container
          .querySelector(".sb-playlist-page-back")
          ?.getAttribute("aria-label")
      ).toBe("Close playlist");
    });
  });

  it("renders one queue item per item and marks the current one", () => {
    const playlist = createPlaylist({
      items: [
        verseItem({ ref: { bookId: "GEN", chapter: 1 } }),
        verseItem({ ref: { bookId: "GEN", chapter: 2 } }),
      ],
    });
    const playing = createPlayingState([playlist]);
    const { playlists } = createMockPlaylists(playing);
    const tabs = createMockTabs();

    act(() => {
      render(
        <PlayPlaylistView
          playlists={playlists}
          tabs={tabs}
          modals={modals}
          state={state}
        />,
        container
      );
    });

    const items = Array.from(
      container.querySelectorAll(".sb-play-playlist-item")
    );
    expect(items).toHaveLength(2);
    expect(items[0]?.classList.contains("sb-playlist-step-row--current")).toBe(
      true
    );
    expect(items[1]?.classList.contains("sb-playlist-step-row--current")).toBe(
      false
    );
    expect(
      items[0]
        ?.querySelector(".sb-playlist-step-row-button")
        ?.getAttribute("aria-current")
    ).toBe("true");
  });

  it("says how many items the playlist has and about how long they take, as its page does", () => {
    const playlist = createPlaylist({
      items: [
        verseItem({ ref: { bookId: "GEN", chapter: 1 }, minutes: 4 }),
        verseItem({ ref: { bookId: "GEN", chapter: 2 } }),
        { type: "html", html: "<p>Pray</p>" },
      ],
    });
    const { playlists } = createMockPlaylists(createPlayingState([playlist]));

    act(() => {
      render(
        <PlayPlaylistView
          playlists={playlists}
          tabs={createMockTabs()}
          modals={modals}
          state={state}
        />,
        container
      );
    });

    expect(
      container.querySelector(".sb-playlist-page-count")?.textContent
    ).toBe("3 items · ~6 min");
  });

  it("describes the playlist exactly as its own page does", () => {
    const playlist = createPlaylist({
      title: "Evening Reading",
      description: "Psalms for the end of the day.",
      heroImageUrl: "https://example.com/cover.jpg",
      items: [
        verseItem({ ref: { bookId: "PSA", chapter: 4 }, minutes: 3 }),
        { type: "html", html: "<p>Pray</p>" },
      ],
    });
    /** What a reader sees of the overview, leaving out the playing list's own controls. */
    const describe = () => ({
      title: container.querySelector(".sb-playlist-page-title")?.textContent,
      cover: container.querySelector("img")?.getAttribute("src"),
      author: container.querySelector(".sb-playlist-page-author")?.textContent,
      description: container.querySelector(".sb-playlist-page-description")
        ?.textContent,
      count: container.querySelector(".sb-playlist-page-count")?.textContent,
      items: [...container.querySelectorAll(".sb-playlist-page-item")].map(
        (row) => ({
          icon: row.querySelector(".sb-discover-item-icon")?.textContent,
          title: row.querySelector(".sb-discover-item-title")?.textContent,
          minutes: row.querySelector(".sb-playlist-page-item-minutes")
            ?.textContent,
        })
      ),
    });

    act(() => {
      render(
        <PlaylistPagePane
          playlist={playlist}
          authorName="Ruth"
          resolveBookName={(bookId) => bookId}
          onStart={() => {}}
          onBack={() => {}}
          isSaved={false}
          onSave={() => {}}
          onShare={() => {}}
        />,
        container
      );
    });
    const page = describe();

    act(() => {
      render(
        <PlayPlaylistView
          playlists={
            createMockPlaylists(createPlayingState([playlist]), "Ruth")
              .playlists
          }
          tabs={createMockTabs()}
          modals={modals}
          state={state}
        />,
        container
      );
    });

    expect(describe()).toEqual(page);
    expect(page.count).toBe("2 items · ~4 min");
  });

  it("ends each step's row with its time estimate, a minute where its author gave none", () => {
    const playlist = createPlaylist({
      items: [
        verseItem({ ref: { bookId: "GEN", chapter: 1 }, minutes: 4 }),
        verseItem({ ref: { bookId: "GEN", chapter: 2 } }),
      ],
    });
    const { playlists } = createMockPlaylists(createPlayingState([playlist]));

    act(() => {
      render(
        <PlayPlaylistView
          playlists={playlists}
          tabs={createMockTabs()}
          modals={modals}
          state={state}
        />,
        container
      );
    });

    const rows = container.querySelectorAll(".sb-play-playlist-item");
    expect(
      rows[0]?.querySelector(".sb-playlist-page-item-minutes")?.textContent
    ).toBe("4 min");
    expect(
      rows[1]?.querySelector(".sb-playlist-page-item-minutes")?.textContent
    ).toBe("1 min");
    // Never what kind of step it is.
    expect(rows[0]?.textContent).toBe("drag_indicatorGEN 14 min");
  });

  it("shows a cover banner when the playing playlist has a hero image", () => {
    const playlist = createPlaylist({
      heroImageUrl: "https://example.com/cover.jpg",
      items: [verseItem()],
    });
    const playing = createPlayingState([playlist]);
    const { playlists } = createMockPlaylists(playing);
    const tabs = createMockTabs();

    act(() => {
      render(
        <PlayPlaylistView
          playlists={playlists}
          tabs={tabs}
          modals={modals}
          state={state}
        />,
        container
      );
    });

    const banner = container.querySelector(
      ".sb-hero-banner img"
    ) as HTMLImageElement;
    expect(banner).not.toBeNull();
    expect(banner.src).toBe("https://example.com/cover.jpg");
    expect(banner.alt).toBe("My Playlist");
    expect(container.querySelector(".sb-hero-banner--empty")).toBeNull();
  });

  it("shows the playlist's author and description above the queue", () => {
    const playlist = createPlaylist({
      description: "Verses about the love of Jesus.",
      items: [verseItem()],
    });
    const { playlists } = createMockPlaylists(
      createPlayingState([playlist]),
      "Ruth"
    );

    act(() => {
      render(
        <PlayPlaylistView
          playlists={playlists}
          tabs={createMockTabs()}
          modals={modals}
          state={state}
        />,
        container
      );
    });

    expect(
      container.querySelector(".sb-playlist-page-author")?.textContent
    ).toBe("By Ruth");
    expect(
      container.querySelector(".sb-playlist-page-description")?.textContent
    ).toContain("Verses about the love of Jesus.");
  });

  it("leaves out the author and description when there are none", () => {
    const playlist = createPlaylist({ items: [verseItem()] });
    const { playlists } = createMockPlaylists(createPlayingState([playlist]));

    act(() => {
      render(
        <PlayPlaylistView
          playlists={playlists}
          tabs={createMockTabs()}
          modals={modals}
          state={state}
        />,
        container
      );
    });

    expect(container.querySelector(".sb-playlist-page-author")).toBeNull();
    expect(container.querySelector(".sb-playlist-page-description")).toBeNull();
  });

  it("hides the cover when the playlist has no image", () => {
    const playlist = createPlaylist({ items: [verseItem()] });
    const playing = createPlayingState([playlist]);
    const { playlists } = createMockPlaylists(playing);
    const tabs = createMockTabs();

    act(() => {
      render(
        <PlayPlaylistView
          playlists={playlists}
          tabs={tabs}
          modals={modals}
          state={state}
        />,
        container
      );
    });

    expect(container.querySelector(".sb-hero-banner")).toBeNull();
    expect(container.querySelector(".sb-hero-banner--empty")).toBeNull();
    expect(container.textContent).not.toContain("No image");
  });

  it("resolves bible-verse item labels using the selected tab's translation books", () => {
    const playlist = createPlaylist({
      items: [verseItem({ ref: { bookId: "GEN", chapter: 1, verse: 1 } })],
    });
    const playing = createPlayingState([playlist]);
    const { playlists } = createMockPlaylists(playing);
    const tab = createMockTab([book("GEN", "Genesis")]);
    const tabs = createMockTabs(tab);

    act(() => {
      render(
        <PlayPlaylistView
          playlists={playlists}
          tabs={tabs}
          modals={modals}
          state={state}
        />,
        container
      );
    });

    expect(
      container.querySelector(
        ".sb-playlist-step-row-button .sb-discover-item-title"
      )?.textContent
    ).toBe("Genesis 1:1");
  });

  it("follows a scripture item's reference with its note title, when it has one", () => {
    const playlist = createPlaylist({
      items: [
        verseItem({
          ref: { bookId: "GEN", chapter: 1, verse: 1 },
          note: "<p>Body</p>",
          noteTitle: "In the beginning",
        }),
        verseItem({ ref: { bookId: "GEN", chapter: 1, verse: 2 } }),
      ],
    });
    const { playlists } = createMockPlaylists(createPlayingState([playlist]));
    const tabs = createMockTabs(createMockTab([book("GEN", "Genesis")]));

    act(() => {
      render(
        <PlayPlaylistView
          playlists={playlists}
          tabs={tabs}
          modals={modals}
          state={state}
        />,
        container
      );
    });

    const labels = Array.from(
      container.querySelectorAll(
        ".sb-playlist-step-row-button .sb-discover-item-title"
      )
    ).map((label) => label.textContent);
    expect(labels).toEqual(["Genesis 1:1 · In the beginning", "Genesis 1:2"]);
  });

  it("names a titled compare step by its title once, with no note tag after it", () => {
    const playlist = createPlaylist({
      items: [
        verseItem({
          ref: { bookId: "GEN", chapter: 1 },
          compare: { ref: { bookId: "GEN", chapter: 2 } },
          noteTitle: "Two creation accounts",
        }),
      ],
    });
    const { playlists } = createMockPlaylists(createPlayingState([playlist]));
    const tabs = createMockTabs(createMockTab([book("GEN", "Genesis")]));

    act(() => {
      render(
        <PlayPlaylistView
          playlists={playlists}
          tabs={tabs}
          modals={modals}
          state={state}
        />,
        container
      );
    });

    expect(
      container.querySelector(
        ".sb-playlist-step-row-button .sb-discover-item-title"
      )!.textContent
    ).toBe("Two creation accounts");
  });

  it("keeps a titled compare step's title after a row label that isn't it", () => {
    act(() => {
      render(
        <ul>
          <PlaylistStepRow
            item={verseItem({
              ref: { bookId: "GEN", chapter: 1 },
              compare: { ref: { bookId: "GEN", chapter: 2 } },
              noteTitle: "Two creation accounts",
            })}
            resolveBookName={(id) => id}
            label="Draft step"
          />
        </ul>,
        container
      );
    });

    expect(
      container.querySelector(".sb-discover-item-title")!.textContent
    ).toBe("Draft step · Two creation accounts");
  });

  it("marks a scripture step that has a video, outside its name and note title", () => {
    act(() => {
      render(
        <ul>
          <PlaylistStepRow
            item={verseItem({
              ref: { bookId: "GEN", chapter: 1 },
              noteTitle: "Light",
              video: { url: "https://www.youtube.com/watch?v=abc123" },
            })}
            resolveBookName={() => "Genesis"}
          />
          <PlaylistStepRow
            item={verseItem({ ref: { bookId: "GEN", chapter: 2 } })}
            resolveBookName={() => "Genesis"}
          />
        </ul>,
        container
      );
    });

    const [withVideo, without] = Array.from(container.querySelectorAll("li"));
    const mark = withVideo!.querySelector(".sb-playlist-step-video-tag");
    expect(mark).not.toBeNull();
    // A screen reader hears what the mark means, not the icon's glyph name.
    expect(mark!.querySelector(".sb-visually-hidden")!.textContent).toBe(
      "Has a video"
    );
    expect(
      mark!
        .querySelector(".material-symbols-outlined")!
        .getAttribute("aria-hidden")
    ).toBe("true");
    expect(
      withVideo!.querySelector(".sb-discover-item-title")!.textContent
    ).toBe("Genesis 1 · Light");
    expect(without!.querySelector(".sb-playlist-step-video-tag")).toBeNull();
  });

  it("doesn't mark a scripture step whose video link can't play", () => {
    act(() => {
      render(
        <ul>
          <PlaylistStepRow
            item={verseItem({
              ref: { bookId: "GEN", chapter: 1 },
              video: { url: "https://example.com/page" },
            })}
            resolveBookName={() => "Genesis"}
          />
        </ul>,
        container
      );
    });

    expect(container.querySelector(".sb-playlist-step-video-tag")).toBeNull();
  });

  it("opens the clicked queue item, including the one already playing", () => {
    const playlist = createPlaylist({
      items: [
        { type: "html", title: "Intro", html: "<p>Intro</p>" },
        verseItem({ ref: { bookId: "GEN", chapter: 2 } }),
        verseItem({ ref: { bookId: "GEN", chapter: 3 } }),
      ],
    });
    const playing = createPlayingState([playlist]);
    const { playlists, openQueueItem } = createMockPlaylists(playing);

    act(() => {
      render(
        <PlayPlaylistView
          playlists={playlists}
          tabs={createMockTabs()}
          modals={modals}
          state={state}
        />,
        container
      );
    });

    const buttons = container.querySelectorAll(".sb-playlist-step-row-button");
    act(() => {
      buttons[2]?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      buttons[0]?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(openQueueItem.mock.calls).toEqual([[2], [0]]);
  });

  it("shows a leading icon per kind of step", () => {
    const playlist = createPlaylist({
      items: [
        verseItem({ ref: { bookId: "GEN", chapter: 1 } }),
        verseItem({
          ref: { bookId: "GEN", chapter: 1 },
          compare: { ref: { bookId: "JHN", chapter: 1 } },
        }),
        { type: "link", url: "https://youtu.be/abc" },
        { type: "link", url: "https://example.com" },
        { type: "html", html: "<p>hi</p>" },
        { type: "html", html: "<p>Why?</p>", question: {} },
      ],
    });
    const playing = createPlayingState([playlist]);
    const { playlists } = createMockPlaylists(playing);
    const tabs = createMockTabs();

    act(() => {
      render(
        <PlayPlaylistView
          playlists={playlists}
          tabs={tabs}
          modals={modals}
          state={state}
        />,
        container
      );
    });

    // Scripture and compare steps have the app's own icon.
    const icons = Array.from(
      container.querySelectorAll(".sb-discover-item-icon")
    ).map((el) =>
      el.classList.contains("sb-playlist-step-icon-scripture")
        ? "seed-bible"
        : el.textContent
    );
    expect(icons).toEqual([
      "seed-bible",
      "seed-bible",
      "videocam",
      "link",
      "description",
      "help",
    ]);
  });

  describe("drag to reorder", () => {
    let offsetHeightSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      offsetHeightSpy = vi
        .spyOn(HTMLLIElement.prototype, "offsetHeight", "get")
        .mockReturnValue(40);
    });

    afterEach(() => {
      offsetHeightSpy.mockRestore();
    });

    it("shows a drag handle for each queue item", () => {
      const playlist = createPlaylist({
        items: [
          verseItem({ ref: { bookId: "GEN", chapter: 1 } }),
          verseItem({ ref: { bookId: "GEN", chapter: 2 } }),
        ],
      });
      const playing = createPlayingState([playlist]);
      const { playlists } = createMockPlaylists(playing);
      const tabs = createMockTabs();

      act(() => {
        render(
          <PlayPlaylistView
            playlists={playlists}
            tabs={tabs}
            modals={modals}
            state={state}
          />,
          container
        );
      });

      const handles = container.querySelectorAll(
        ".sb-discover-item-drag-handle"
      );
      expect(handles).toHaveLength(2);
      expect(handles[0]?.getAttribute("aria-label")).toBe("Drag to reorder");
    });

    it("dragging a queue item's handle reorders the queue and keeps the current item highlighted", () => {
      const playlist = createPlaylist({
        items: [
          verseItem({ ref: { bookId: "GEN", chapter: 1 } }),
          verseItem({ ref: { bookId: "GEN", chapter: 2 } }),
          verseItem({ ref: { bookId: "GEN", chapter: 3 } }),
        ],
      });
      const playing = createPlayingState([playlist]);
      const { playlists } = createMockPlaylists(playing);
      const tabs = createMockTabs();

      act(() => {
        render(
          <PlayPlaylistView
            playlists={playlists}
            tabs={tabs}
            modals={modals}
            state={state}
          />,
          container
        );
      });

      // Currently playing item 0; drag it past item 1.
      const handles = container.querySelectorAll(
        ".sb-discover-item-drag-handle"
      );
      act(() => {
        handles[0]?.dispatchEvent(
          new PointerEvent("pointerdown", {
            bubbles: true,
            pointerId: 1,
            clientY: 0,
          })
        );
        window.dispatchEvent(
          new PointerEvent("pointermove", { pointerId: 1, clientY: 45 })
        );
      });

      expect(playing.queue.value).toEqual([
        verseItem({ ref: { bookId: "GEN", chapter: 2 } }),
        verseItem({ ref: { bookId: "GEN", chapter: 1 } }),
        verseItem({ ref: { bookId: "GEN", chapter: 3 } }),
      ]);
      expect(playing.currentIndex.value).toBe(1);

      const items = Array.from(
        container.querySelectorAll(".sb-play-playlist-item")
      );
      expect(
        items[1]?.classList.contains("sb-playlist-step-row--current")
      ).toBe(true);
    });

    it("clicking a queue item still opens it with the drag handle present", () => {
      const playlist = createPlaylist({
        items: [
          verseItem({ ref: { bookId: "GEN", chapter: 1 } }),
          verseItem({ ref: { bookId: "GEN", chapter: 2 } }),
        ],
      });
      const playing = createPlayingState([playlist]);
      const { playlists, openQueueItem } = createMockPlaylists(playing);
      const tabs = createMockTabs();

      act(() => {
        render(
          <PlayPlaylistView
            playlists={playlists}
            tabs={tabs}
            modals={modals}
            state={state}
          />,
          container
        );
      });

      const buttons = container.querySelectorAll(
        ".sb-playlist-step-row-button"
      );
      act(() => {
        buttons[1]?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });

      expect(openQueueItem).toHaveBeenCalledWith(1);
    });
  });

  describe("Continue Reading button", () => {
    function renderView(playlists: PlaylistManager) {
      act(() => {
        render(
          <PlayPlaylistView
            playlists={playlists}
            tabs={createMockTabs()}
            modals={modals}
            state={state}
          />,
          container
        );
      });
    }

    function startButton(): HTMLButtonElement | null {
      return container.querySelector<HTMLButtonElement>(
        ".sb-playlist-page-start"
      );
    }

    const twoSteps = () =>
      createPlaylist({
        items: [
          verseItem({ ref: { bookId: "GEN", chapter: 1 } }),
          verseItem({ ref: { bookId: "GEN", chapter: 2 } }),
        ],
      });

    it("on a phone, sits below the list and opens the current step", () => {
      const playing = createPlayingState([twoSteps()]);
      playing.currentIndex.value = 1;
      const { playlists, openQueueItem } = createMockPlaylists(
        playing,
        null,
        false,
        true
      );
      renderView(playlists);

      const button = startButton();
      expect(button?.textContent).toBe("Continue Reading");
      // Outside the scrolling list, so it stays put while the list scrolls.
      expect(button?.closest(".sb-playlist-page-body")).toBeNull();

      act(() => {
        button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      expect(openQueueItem).toHaveBeenCalledWith(1);
    });

    const startOverButton = () =>
      container.querySelector<HTMLButtonElement>(
        ".sb-playlist-page-start-secondary"
      );

    it("on a phone, sits beside Start over once past the first step, which goes back to it", () => {
      const playing = createPlayingState([twoSteps()]);
      playing.currentIndex.value = 1;
      const { playlists, openQueueItem } = createMockPlaylists(
        playing,
        null,
        false,
        true
      );
      renderView(playlists);

      expect(
        Array.from(
          container.querySelectorAll(".sb-playlist-page-footer button")
        ).map((button) => button.textContent)
      ).toEqual(["Start over", "Continue Reading"]);

      act(() => {
        startOverButton()!.click();
      });
      expect(openQueueItem).toHaveBeenCalledWith(0);
    });

    it("has no Start over on the first step, where it would do nothing", () => {
      const { playlists } = createMockPlaylists(
        createPlayingState([twoSteps()]),
        null,
        false,
        true
      );
      renderView(playlists);

      expect(startButton()?.textContent).toBe("Continue Reading");
      expect(startOverButton()).toBeNull();
    });

    it("is not shown on wider screens, where the step is already beside the list", () => {
      const { playlists } = createMockPlaylists(
        createPlayingState([twoSteps()])
      );
      renderView(playlists);

      expect(startButton()).toBeNull();
    });

    it("is not shown when the playlist has no steps", () => {
      const { playlists } = createMockPlaylists(
        createPlayingState([createPlaylist({ items: [] })]),
        null,
        false,
        true
      );
      renderView(playlists);

      expect(startButton()).toBeNull();
    });
  });
});
