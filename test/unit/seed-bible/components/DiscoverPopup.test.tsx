import { render } from "preact";
import { act } from "preact/test-utils";
import { DiscoverPopup } from "@packages/seed-bible/seed-bible/components/Discover/DiscoverPopup";
import { DiscoverContentPanel } from "@packages/seed-bible/seed-bible/components/Discover/DiscoverContentPanel";
import { DISCOVER_PANE_ID } from "@packages/seed-bible/seed-bible/components/Discover/DiscoverPane";
import { openDiscoverNotes } from "@packages/seed-bible/seed-bible/managers/compactDiscoverPanel";
import type { Annotation } from "@packages/seed-bible/seed-bible/managers/AnnotationsManager";
import type { BookId } from "@packages/seed-bible/seed-bible/managers/BibleDataManager";
import type { ChatProvider } from "@packages/seed-bible/seed-bible/managers/ChatsManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import {
  createTestSeedBibleState,
  type CreateTestSeedBibleStateOptions,
} from "../testUtils/createTestSeedBibleState";
import {
  aabBooks,
  createResponse,
  makeChapter,
  makeUrl,
  translations,
} from "../managers/testUtils/mockBibleApiData";
import {
  restoreViewport,
  SIDEWAYS_PHONE,
  stubViewport,
} from "../testUtils/stubViewport";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});

type Provider = Parameters<
  SeedBibleState["discover"]["registerDiscoverProvider"]
>[0];

const DESKTOP = {
  width: 1280,
  height: 800,
  screen: { width: 1920, height: 1080 },
};

describe("DiscoverPopup", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    // jsdom has no layout, so no scrollIntoView for the highlighted result.
    Element.prototype.scrollIntoView = vi.fn();
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    delete (Element.prototype as Partial<Element>).scrollIntoView;
    restoreViewport();
    vi.unstubAllGlobals();
  });

  /** Ticks real timers inside act() until `check` passes (or gives up). */
  async function waitFor(check: () => boolean, timeoutMs = 2000) {
    const deadline = Date.now() + timeoutMs;
    while (!check()) {
      if (Date.now() > deadline) throw new Error("condition never became true");
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }
  }

  /**
   * Opens Discover search on a desktop with only the given providers
   * registered, so the test doesn't depend on the built-in ones reaching the
   * verse index.
   */
  async function openPopup(
    providers: Provider[] = [],
    options?: CreateTestSeedBibleStateOptions
  ) {
    stubViewport(DESKTOP);
    const state = await createTestSeedBibleState(options);
    act(() => state.app.applyViewport());
    for (const provider of state.discover.providers.peek()) {
      state.discover.registerDiscoverProvider(provider)();
    }
    for (const provider of providers) {
      state.discover.registerDiscoverProvider(provider);
    }
    act(() => {
      render(<DiscoverPopup state={state} />, container);
    });
    act(() => state.app.toggleDiscoverSearch());
    return state;
  }

  const popup = () => container.querySelector(".sb-discover-popup");
  const input = () =>
    container.querySelector<HTMLInputElement>(".sb-discover-popup input")!;

  function type(text: string) {
    input().value = text;
    act(() => {
      input().dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  const press = (key: string) =>
    act(() => {
      (document.activeElement ?? input()).dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })
      );
    });

  const titles = () =>
    Array.from(container.querySelectorAll(".sb-search-result-ref")).map(
      (el) => el.textContent
    );

  it("opens the selected tab's Discover panel with its search box focused, and the button closes it again", async () => {
    const state = await openPopup();

    expect(popup()?.getAttribute("role")).toBe("dialog");
    expect(
      popup()?.querySelector(".sb-discover-content-panel--popup")
    ).not.toBeNull();
    expect(document.activeElement).toBe(input());

    act(() => state.app.toggleDiscoverSearch());
    expect(popup()).toBeNull();
  });

  it("empties the search box on the first Escape and closes on the next", async () => {
    await openPopup();
    type("john");

    press("Escape");
    expect(input().value).toBe("");
    expect(popup()).not.toBeNull();

    press("Escape");
    expect(popup()).toBeNull();
  });

  it("closes on a click on the backdrop, but not inside the popup", async () => {
    await openPopup();
    const click = (target: Element) =>
      act(() => {
        target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        target.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });

    click(input());
    expect(popup()).not.toBeNull();

    click(container.querySelector(".sb-discover-popup-overlay")!);
    expect(popup()).toBeNull();
  });

  describe("showing the panel beside the text", () => {
    // Settings are saved to the device, so one test's change would otherwise
    // be the next test's starting point.
    afterEach(() => {
      localStorage.clear();
    });

    const besideButton = () =>
      popup()?.querySelector<HTMLButtonElement>(
        'button[aria-label="Show Discover beside the text"]'
      ) ?? null;
    const showContent = (state: SeedBibleState) =>
      state.settings.settings.value.discoveredContent.showContent;

    it("hides the compact panel with its X, turning off the setting that shows it", async () => {
      stubViewport(DESKTOP);
      const state = await createTestSeedBibleState();
      act(() => {
        render(
          <DiscoverContentPanel
            variant="compact"
            tab={state.app.selectedTab.value}
            state={state}
          />,
          container
        );
      });
      expect(showContent(state)).toBe(true);

      act(() => {
        container
          .querySelector<HTMLButtonElement>(
            'button[aria-label="Hide Discover panel"]'
          )!
          .click();
      });

      expect(showContent(state)).toBe(false);
    });

    it("offers no button while the compact panel already shows beside the text", async () => {
      await openPopup();

      expect(besideButton()).toBeNull();
    });

    it("brings back a hidden compact panel and steps aside so it can be seen", async () => {
      stubViewport(DESKTOP);
      const state = await createTestSeedBibleState();
      state.settings.setDiscoveredContent({ showContent: false });
      act(() => state.app.applyViewport());
      act(() => {
        render(<DiscoverPopup state={state} />, container);
      });
      act(() => state.app.toggleDiscoverSearch());

      act(() => besideButton()!.click());

      expect(showContent(state)).toBe(true);
      expect(popup()).toBeNull();
    });

    it("moves a compact panel that sits below the text back beside it", async () => {
      const state = await openPopup();
      const readingState = state.app.selectedTab.value!.readingState;
      act(() => {
        readingState.discoverContentPanelInline.value = false;
      });

      act(() => besideButton()!.click());

      expect(readingState.discoverContentPanelInline.value).toBe(true);
      expect(state.settings.settings.value.discoverContentPanelInline).toBe(
        true
      );
    });
  });

  describe("asking an AI agent what's typed", () => {
    const agent = (id: string, name: string): ChatProvider => ({
      id,
      name,
      supportsSharedChats: false,
      generateResponse: vi.fn(() => null),
    });
    const askButton = () =>
      popup()?.querySelector<HTMLButtonElement>(
        'button[aria-label="Ask AI"]'
      ) ?? null;
    const agentItems = () =>
      Array.from(
        document.querySelectorAll<HTMLButtonElement>(
          '.sb-context-menu [role="menuitem"]'
        )
      );
    /** What's about to be sent in the open chat. ChatView does the sending. */
    const outgoing = (state: SeedBibleState) => {
      const message = state.chats.outgoingMessage.value;
      return message?.chatId === state.chats.selectedChat.value?.id
        ? message?.text
        : null;
    };
    const agentsInChat = (state: SeedBibleState) =>
      state.chats.selectedChat.value?.participants.value
        .filter((participant) => participant.isAI)
        .map((participant) => participant.name);

    it("offers nothing when no agent is installed", async () => {
      await openPopup();
      type("why did Jesus weep");

      expect(askButton()).toBeNull();
    });

    it("appears once something is typed and an agent is installed, and goes when the agent does", async () => {
      const state = await openPopup();
      let uninstall!: () => void;
      act(() => {
        uninstall = state.chats.registerProvider(agent("a", "Apologist"));
      });
      expect(askButton()).toBeNull();

      type("why did Jesus weep");
      expect(askButton()).not.toBeNull();

      act(() => uninstall());
      expect(askButton()).toBeNull();
    });

    it("opens the only agent's chat with the search text on its way", async () => {
      const state = await openPopup();
      act(() => void state.chats.registerProvider(agent("a", "Apologist")));
      type("  why did Jesus weep ");

      act(() => askButton()!.click());

      expect(popup()).toBeNull();
      expect(state.sidebar.isChatPanelOpen.value).toBe(true);
      expect(agentsInChat(state)).toEqual(["Apologist"]);
      expect(outgoing(state)).toBe("why did Jesus weep");
    });

    it("lists the agents when there are several, and opens the chosen one's chat", async () => {
      const state = await openPopup();
      act(() => {
        state.chats.registerProvider(agent("a", "Apologist"));
        state.chats.registerProvider(agent("b", "Bonfire"));
      });
      type("why did Jesus weep");

      act(() => askButton()!.click());
      expect(agentItems().map((item) => item.textContent)).toEqual([
        "Apologist",
        "Bonfire",
      ]);
      expect(state.sidebar.isChatPanelOpen.value).toBe(false);

      act(() => agentItems()[1]!.click());

      expect(popup()).toBeNull();
      expect(state.sidebar.isChatPanelOpen.value).toBe(true);
      expect(agentsInChat(state)).toEqual(["Bonfire"]);
      expect(outgoing(state)).toBe("why did Jesus weep");
    });

    it("empties the search box of a panel that stays open behind the chat", async () => {
      stubViewport(DESKTOP);
      const state = await createTestSeedBibleState();
      act(() => state.app.applyViewport());
      act(() => {
        state.chats.registerProvider(agent("a", "Apologist"));
        state.chats.registerProvider(agent("b", "Bonfire"));
        render(
          <DiscoverContentPanel
            variant="compact"
            tab={state.app.selectedTab.value}
            state={state}
          />,
          container
        );
      });
      const box = container.querySelector<HTMLInputElement>(
        ".sb-search-bar-input"
      )!;
      box.value = "why did Jesus weep";
      act(() => {
        box.dispatchEvent(new Event("input", { bubbles: true }));
      });

      act(() => {
        container
          .querySelector<HTMLButtonElement>('button[aria-label="Ask AI"]')!
          .click();
      });
      expect(box.value).toBe("why did Jesus weep");
      act(() => agentItems()[0]!.click());

      expect(outgoing(state)).toBe("why did Jesus weep");
      expect(box.value).toBe("");
      expect(container.querySelector(".sb-search-results")).toBeNull();
      expect(agentItems()).toEqual([]);
    });

    it("continues the latest chat with that agent, but not one other agents are in", async () => {
      const state = await openPopup();
      act(() => void state.chats.registerProvider(agent("a", "Apologist")));
      const own = state.chats.createLocalSession();
      own.addParticipant("a");
      type("why did Jesus weep");
      act(() => askButton()!.click());
      expect(state.chats.selectedChat.value?.id).toBe(own.id);

      act(() => {
        state.chats.registerProvider(agent("b", "Bonfire"));
        own.addParticipant("b");
        state.app.toggleDiscoverSearch();
      });
      type("who was Lazarus");
      act(() => askButton()!.click());
      act(() => agentItems()[0]!.click());

      expect(state.chats.selectedChat.value?.id).not.toBe(own.id);
      expect(agentsInChat(state)).toEqual(["Apologist"]);
      expect(outgoing(state)).toBe("who was Lazarus");
    });
  });

  it("steps aside once the reader moves to another chapter behind it", async () => {
    const state = await openPopup();
    const tab = state.app.selectedTab.value!;

    act(() => {
      tab.readingState.chapterNumber.value =
        tab.readingState.chapterNumber.peek() + 1;
    });

    expect(popup()).toBeNull();
  });

  describe("where the reader also moves by itself", () => {
    // Tabs and the open chapter are remembered from one test to the next.
    const forget = () => {
      localStorage.clear();
      window.history.replaceState(null, "", "/");
    };
    beforeEach(forget);
    afterEach(forget);

    /** The app asks the private API endpoint by default. */
    const url = (path: string) => makeUrl(path, "https://vmfnri.helloao.org");
    const withBible = () => ({
      responses: {
        [url("/api/available_translations.json")]: createResponse(translations),
        [url("/api/AAB/books.json")]: createResponse(aabBooks),
        [url("/api/AAB/GEN/1.json")]: createResponse(
          makeChapter(aabBooks, "GEN", 1)
        ),
        [url("/api/AAB/EXO/2.json")]: createResponse(
          makeChapter(aabBooks, "EXO", 2)
        ),
      },
    });

    const shareSession = async (state: SeedBibleState) => {
      await act(async () => {
        const shared = state.tabs.createDetachedReadingState({
          initialTranslationId: "AAB",
          initialBookId: "GEN",
          initialChapterNumber: 1,
          isShared: true,
        });
        shared.turnOnDiscoveredContent();
        state.app.selectTab(state.tabs.addTab(shared).id);
      });
      act(() => state.sidebar.openSearchPanel());
    };

    const playPlaylist = async (state: SeedBibleState) => {
      await act(async () => {
        state.playlists.startPlaying(
          {
            id: "p",
            title: "P",
            description: null,
            items: [
              { bookId: "EXO", chapter: 2 },
              { bookId: "GEN", chapter: 1 },
            ].map((ref) => ({
              type: "bible-verse" as const,
              translationId: "AAB",
              ref,
            })),
          },
          0,
          { history: false }
        );
      });
      const { bookId } = state.app.selectedTab.value!.readingState;
      await waitFor(() => bookId.peek() === "EXO");
      // Starting playback opens its player, which the popup steps aside for.
      await nextFrames();
      act(() => state.sidebar.openSearchPanel());
    };

    /** The popup reacts to the reader on the next frame. */
    const nextFrames = () =>
      act(async () => {
        for (let i = 0; i < 2; i++) {
          await new Promise((resolve) => requestAnimationFrame(resolve));
        }
      });

    const moveToNextChapter = (state: SeedBibleState) => {
      const { chapterNumber } = state.app.selectedTab.value!.readingState;
      chapterNumber.value = chapterNumber.peek() + 1;
    };

    it("stays open with its search when someone else in a shared session changes chapter", async () => {
      const state = await openPopup([], withBible());
      await shareSession(state);
      type("john");

      act(() => moveToNextChapter(state));
      await nextFrames();

      expect(popup()).not.toBeNull();
      expect(input().value).toBe("john");
    });

    it("stays open with its search when a playlist moves on to another chapter", async () => {
      const state = await openPopup([], withBible());
      await playPlaylist(state);
      type("john");

      await act(async () => {
        await state.playlists.playing.value!.next();
      });
      const { bookId } = state.app.selectedTab.value!.readingState;
      await waitFor(() => bookId.peek() === "GEN");
      await nextFrames();

      expect(popup()).not.toBeNull();
      expect(input().value).toBe("john");
    });

    const openVerseHere = (state: SeedBibleState) => {
      const { bookId, chapterNumber } =
        state.app.selectedTab.value!.readingState;
      void state.app.openVerseReference({
        book: bookId.peek() as BookId,
        chapter: chapterNumber.peek()!,
        verse: 1,
      });
    };

    it("stays open when an extension moves the reader without being asked", async () => {
      const state = await openPopup([], withBible());
      await playPlaylist(state);
      type("john");

      await act(() =>
        state.app.openVerseReference(
          { book: "GEN", chapter: 1, verse: 1 },
          { keepDiscoverPopup: true }
        )
      );
      const { bookId } = state.app.selectedTab.value!.readingState;
      await waitFor(() => bookId.peek() === "GEN");
      await nextFrames();

      expect(popup()).not.toBeNull();
      expect(input().value).toBe("john");
    });

    it("stays open when the reader moves by itself just after a card's text is unfolded", async () => {
      // jsdom has no layout, so the text is made to overflow its one line.
      const scrollWidth = vi
        .spyOn(Element.prototype, "scrollWidth", "get")
        .mockReturnValue(500);
      try {
        const state = await openPopup(
          [
            {
              id: "cards",
              title: "Cards",
              description: "",
              discover: ({ book, chapter }) => [
                {
                  type: "content",
                  title: "A card",
                  description: "A long description",
                  reference: { book, chapter },
                },
              ],
            },
          ],
          withBible()
        );
        await shareSession(state);
        const readMore = () =>
          popup()!.querySelector<HTMLElement>(
            ".sb-discover-item .sb-expandable-text-toggle"
          );
        await waitFor(() => readMore() !== null);
        await nextFrames();

        act(() => readMore()!.click());
        act(() => moveToNextChapter(state));
        await nextFrames();

        expect(popup()).not.toBeNull();
      } finally {
        scrollWidth.mockRestore();
      }
    });

    it.each([
      { what: "text that does nothing", part: "p", staysOpen: true },
      {
        what: "a button that moves the reader",
        part: "button",
        staysOpen: false,
      },
    ])(
      "in a card of an extension's own design, a click on $what leaves the popup open: $staysOpen",
      async ({ part, staysOpen }) => {
        let state: SeedBibleState | null = null;
        state = await openPopup(
          [
            {
              id: "cards",
              title: "Cards",
              description: "",
              discover: ({ book, chapter }) => [
                {
                  type: "content",
                  title: "A card",
                  description: "",
                  layout: "custom",
                  reference: { book, chapter },
                  content: (
                    <div className="test-card">
                      <p>Some text</p>
                      <button onClick={() => moveToNextChapter(state!)}>
                        Next chapter
                      </button>
                    </div>
                  ),
                },
              ],
            },
          ],
          withBible()
        );
        await shareSession(state);
        const target = () =>
          popup()!.querySelector<HTMLElement>(`.test-card ${part}`);
        await waitFor(() => target() !== null);
        await nextFrames();

        act(() => target()!.click());
        if (staysOpen) {
          // The host of the session moves on.
          act(() => moveToNextChapter(state!));
        }
        await nextFrames();

        expect(popup() !== null).toBe(staysOpen);
      }
    );

    const openCardPane = (state: SeedBibleState) => {
      state.panes.openPane({
        id: "card-pane",
        title: "References",
        placement: "floating",
        component: () => null,
      });
    };

    it.each([
      {
        where: "a shared session",
        does: "moves the reader to another chapter",
        enter: shareSession,
        onClick: moveToNextChapter,
      },
      {
        where: "a playing playlist",
        does: "moves the reader to another chapter",
        enter: playPlaylist,
        onClick: moveToNextChapter,
      },
      {
        where: "a shared session",
        does: "opens a verse in the chapter being read",
        enter: shareSession,
        onClick: openVerseHere,
      },
      {
        where: "a playing playlist",
        does: "opens a verse in the chapter being read",
        enter: playPlaylist,
        onClick: openVerseHere,
      },
      {
        where: "a shared session",
        does: "opens a pane",
        enter: shareSession,
        onClick: openCardPane,
      },
      {
        where: "a playing playlist",
        does: "opens a pane",
        enter: playPlaylist,
        onClick: openCardPane,
      },
      {
        where: "a playing playlist",
        does: "reuses a pane that's already open",
        enter: async (state: SeedBibleState) => {
          await playPlaylist(state);
          act(() => openCardPane(state));
        },
        onClick: openCardPane,
      },
    ])(
      "steps aside in $where when a card in it $does",
      async ({ enter, onClick }) => {
        let state: SeedBibleState | null = null;
        state = await openPopup(
          [
            {
              id: "cards",
              title: "Cards",
              description: "",
              discover: ({ book, chapter }) => [
                {
                  type: "content",
                  title: "A card",
                  description: "",
                  reference: { book, chapter },
                  onClick: () => onClick(state!),
                },
              ],
            },
          ],
          withBible()
        );
        await enter(state);
        const card = () =>
          container.querySelector<HTMLElement>(
            ".sb-discover-popup .sb-discover-item--clickable"
          );
        await waitFor(() => card() !== null);
        await nextFrames();
        expect(popup()).not.toBeNull();

        act(() => card()!.click());

        await waitFor(() => popup() === null);
      }
    );
  });

  it("steps aside for a video that plays in the reader, even one already playing", async () => {
    const state = await openPopup();
    // What a click on a video's card runs.
    const openVideo = () =>
      act(() =>
        state.discover.openMedia({
          title: "Four Jewish Feasts",
          media: { url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" },
        })
      );

    openVideo();
    expect(popup()).toBeNull();
    expect(state.discover.inlineVideo.value?.title).toBe("Four Jewish Feasts");

    act(() => state.app.toggleDiscoverSearch());
    expect(popup()).not.toBeNull();
    openVideo();
    expect(popup()).toBeNull();
  });

  describe("on desktop, where Discover's content only shows in the popup", () => {
    async function desktopState() {
      stubViewport(DESKTOP);
      const state = await createTestSeedBibleState();
      act(() => state.app.applyViewport());
      act(() => {
        render(<DiscoverPopup state={state} />, container);
      });
      return state;
    }

    const discoverPaneOpen = (state: SeedBibleState) =>
      state.panes.panes.value.some((pane) => pane.id === DISCOVER_PANE_ID);

    const playlist = {
      id: "p",
      title: "P",
      description: null,
      items: [
        {
          type: "bible-verse" as const,
          ref: { bookId: "GEN", chapter: 1, verse: 1 },
        },
      ],
    };

    it("opens the popup at a clicked note's verse instead of the side pane", async () => {
      const state = await desktopState();
      const tab = state.app.selectedTab.value!;
      const target = {
        bookId: tab.readingState.bookId.peek()!,
        chapterNumber: tab.readingState.chapterNumber.peek(),
        verseNumber: 1,
      };

      // What clicking a note's verse number does with the compact panel off.
      act(() => {
        state.discover.view.value = "discover";
        state.discover.scrollToAnnotation.value = target;
      });

      expect(popup()).not.toBeNull();
      expect(discoverPaneOpen(state)).toBe(false);
      expect(state.discover.view.value).toBeNull();
      expect(state.discover.scrollToAnnotation.value).toEqual(target);
    });

    it("opens a clicked note over a playing playlist, leaving the player open and playing", async () => {
      const state = await desktopState();
      await act(async () => {
        state.playlists.startPlaying(playlist, 0, {
          history: false,
          openItem: true,
        });
      });

      act(() => openDiscoverNotes(state));

      expect(popup()).not.toBeNull();
      expect(discoverPaneOpen(state)).toBe(true);
      expect(state.discover.view.value).toBe("play_playlist");
      expect(state.playlists.playing.value).not.toBeNull();
    });

    const note = {
      id: "n",
      bookId: "GEN",
      chapterNumber: 1,
      verseNumber: 1,
      data: { type: "comment", html: "<p>A note</p>" },
    } as Annotation;

    it.each([
      ["over a playing playlist", true],
      ["with nothing playing", false],
    ])("steps aside for the note editor %s", async (_when, playing) => {
      const state = await desktopState();
      if (playing) {
        await act(async () => {
          state.playlists.startPlaying(playlist, 0, {
            history: false,
            openItem: true,
          });
        });
      }
      act(() => openDiscoverNotes(state));
      expect(popup()).not.toBeNull();

      act(() => state.annotations.editAnnotation(note));

      expect(state.discover.view.value).toBe("create_annotation");
      // The popup checks on the next frame.
      await waitFor(() => popup() === null);
    });

    it("opens notes only in the popup from a tab that isn't playing, and brings the player back with its tab", async () => {
      const state = await desktopState();
      const playingTab = state.app.selectedTab.value!;
      await act(async () => {
        state.playlists.startPlaying(playlist, 0, {
          history: false,
          openItem: true,
        });
      });
      act(() => state.app.selectTab(state.tabs.addTab(undefined, {}).id));
      expect(state.playlists.playing.value).toBeNull();

      act(() => openDiscoverNotes(state));

      expect(popup()).not.toBeNull();
      expect(discoverPaneOpen(state)).toBe(false);

      act(() => state.sidebar.closeSearchPanel());
      act(() => state.app.selectTab(playingTab.id));
      expect(state.playlists.playing.value).not.toBeNull();
      expect(state.discover.view.value).toBe("play_playlist");
      expect(discoverPaneOpen(state)).toBe(true);
    });

    it("doesn't offer to show the panel beside the text while a playlist plays, since it's never there", async () => {
      const state = await desktopState();
      const besideButton = () =>
        popup()!.querySelector(
          'button[aria-label="Show Discover beside the text"]'
        );
      act(() => {
        state.app.selectedTab.value!.readingState.discoverContentPanelInline.value = false;
        state.app.toggleDiscoverSearch();
      });
      expect(besideButton()).not.toBeNull();

      await act(async () => {
        state.playlists.startPlaying(playlist, 0, { history: false });
      });
      act(() => state.sidebar.openSearchPanel());

      expect(besideButton()).toBeNull();
    });

    it("opens the popup from a link copied from a phone with Discover open", async () => {
      window.history.replaceState(null, "", "/en/AAB/genesis/1?discover=open");
      const state = await desktopState();

      expect(popup()).not.toBeNull();
      expect(discoverPaneOpen(state)).toBe(false);
      expect(window.location.search).not.toContain("discover=open");
    });

    it("opens and closes the popup from the Discover toggle", async () => {
      const state = await desktopState();

      act(() => state.app.openDiscover());
      expect(popup()).not.toBeNull();
      expect(discoverPaneOpen(state)).toBe(false);

      act(() => state.app.openDiscover());
      expect(popup()).toBeNull();
    });

    it("keeps a playing playlist's player in the side pane, and opens nothing once it stops", async () => {
      const state = await desktopState();
      await act(async () => {
        state.playlists.startPlaying(playlist, 0, {
          history: false,
          openItem: true,
        });
      });
      expect(state.discover.view.value).toBe("play_playlist");
      expect(discoverPaneOpen(state)).toBe(true);

      await act(async () => {
        await state.playlists.stopPlaying();
      });

      expect(discoverPaneOpen(state)).toBe(false);
      expect(state.discover.view.value).toBeNull();
      expect(popup()).toBeNull();
    });
  });

  it("opens the Discover pane, ready to search, instead of a popup in the mobile layout", async () => {
    stubViewport(SIDEWAYS_PHONE);
    const state = await createTestSeedBibleState();
    act(() => state.app.applyViewport());
    act(() => {
      render(<DiscoverPopup state={state} />, container);
    });

    act(() => state.app.toggleDiscoverSearch());

    expect(popup()).toBeNull();
    expect(state.discover.view.value).toBe("discover");
    expect(state.discover.focusSearch.value).toBe(true);

    act(() => state.app.toggleDiscoverSearch());
    expect(state.discover.view.value).toBeNull();
  });

  it("turns a popup opened in the mobile layout into the Discover pane", async () => {
    stubViewport(SIDEWAYS_PHONE);
    const state = await createTestSeedBibleState();
    act(() => state.app.applyViewport());

    act(() => state.sidebar.openSearch());

    expect(state.sidebar.isSearchPanelOpen.value).toBe(false);
    expect(state.discover.view.value).toBe("discover");
  });

  it("moves an open popup into the Discover pane when the window narrows to the mobile layout", async () => {
    const state = await openPopup();
    expect(popup()).not.toBeNull();

    stubViewport(SIDEWAYS_PHONE);
    act(() => state.app.applyViewport());

    expect(popup()).toBeNull();
    expect(state.sidebar.isSearchPanelOpen.value).toBe(false);
    expect(state.discover.view.value).toBe("discover");
  });

  describe("on a phone", () => {
    async function phoneState() {
      stubViewport(SIDEWAYS_PHONE);
      const state = await createTestSeedBibleState();
      act(() => state.app.applyViewport());
      return state;
    }

    /** Goes Back in the browser and waits for the app to see it. */
    async function goBack() {
      const popped = new Promise((resolve) =>
        window.addEventListener("popstate", resolve, { once: true })
      );
      window.history.back();
      await popped;
      await act(async () => {});
    }

    const isPlaying = (state: SeedBibleState) =>
      !!state.playlists.playing.value;

    const playlist = {
      id: "p",
      title: "P",
      description: null,
      items: [
        {
          type: "bible-verse" as const,
          ref: { bookId: "GEN", chapter: 1, verse: 1 },
        },
      ],
    };

    it("lets Back leave a `?search=open` link once its popup has become the Discover pane", async () => {
      const url = new URL(window.location.href);
      url.searchParams.delete("search");
      window.history.replaceState(null, "", `${url.pathname}${url.search}`);
      url.searchParams.set("search", "open");
      window.history.pushState(null, "", `${url.pathname}${url.search}`);

      const state = await phoneState();
      expect(state.discover.view.value).toBe("discover");
      expect(window.location.search).not.toContain("search=open");

      act(() => state.app.closeDiscover());
      await goBack();

      expect(window.location.search).not.toContain("search=open");
      expect(state.sidebar.isSearchPanelOpen.value).toBe(false);
      expect(state.discover.view.value).toBeNull();
    });

    /** Puts the browser on `path` with no query, as the starting page. */
    function startOn(path: string) {
      window.history.replaceState(null, "", path);
    }

    it("closes Discover on Back, staying on the page it was opened over", async () => {
      startOn("/en/AAB/genesis/1");
      const state = await phoneState();

      act(() => state.app.toggleDiscoverSearch());
      expect(state.discover.view.value).toBe("discover");
      expect(window.location.search).toContain("discover=open");

      await goBack();

      expect(state.discover.view.value).toBeNull();
      expect(window.location.pathname).toBe("/en/AAB/genesis/1");
      expect(window.location.search).not.toContain("discover=open");
    });

    it("closes Discover opened from a note the same way", async () => {
      startOn("/en/AAB/genesis/1");
      const state = await phoneState();

      // The reader header's notes button, and a note's verse number.
      act(() => state.app.openDiscover());
      expect(state.discover.view.value).toBe("discover");

      await goBack();

      expect(state.discover.view.value).toBeNull();
      expect(window.location.pathname).toBe("/en/AAB/genesis/1");
    });

    it("doesn't bring Discover back on Back after its X closed it", async () => {
      startOn("/en/AAB/genesis/1");
      const state = await phoneState();
      act(() => state.app.toggleDiscoverSearch());

      act(() => {
        state.panes.closePane(DISCOVER_PANE_ID, "user");
      });
      expect(window.location.search).not.toContain("discover=open");

      await goBack();

      expect(state.discover.view.value).toBeNull();
    });

    it("opens Discover from a link that has it open", async () => {
      startOn("/en/AAB/genesis/1?discover=open");
      const state = await phoneState();

      expect(state.discover.view.value).toBe("discover");
    });

    it("shows Discover over a playing playlist and keeps it playing once Discover closes", async () => {
      const state = await phoneState();
      await act(async () => {
        state.playlists.startPlaying(playlist, 0, {
          history: false,
          openItem: true,
        });
      });
      act(() => {
        state.playlists.view.value = "play_playlist";
      });

      act(() => state.app.toggleDiscoverSearch());
      expect(state.discover.view.value).toBe("discover");
      expect(isPlaying(state)).toBe(true);

      // The X in the Discover pane's header.
      act(() => {
        state.panes.closePane(DISCOVER_PANE_ID, "user");
      });
      expect(state.discover.view.value).toBeNull();
      expect(isPlaying(state)).toBe(true);

      act(() => state.app.toggleDiscoverSearch());
      act(() => state.app.toggleDiscoverSearch());
      expect(state.discover.view.value).toBeNull();
      expect(isPlaying(state)).toBe(true);
    });

    it("still stops the playlist when its own view is closed", async () => {
      const state = await phoneState();
      await act(async () => {
        state.playlists.startPlaying(playlist, 0, {
          history: false,
          openItem: true,
        });
      });
      act(() => {
        state.playlists.view.value = "play_playlist";
      });

      act(() => {
        state.panes.closePane(DISCOVER_PANE_ID, "user");
      });

      expect(isPlaying(state)).toBe(false);
    });

    it("goes back to the playlist editor, draft and all, when Discover opened over it closes", async () => {
      // Where the editor was opened. Closing the editor would put the reader
      // back here, away from the passage the editor shows.
      startOn("/en/AAB/romans/5");
      const state = await phoneState();
      await act(async () => {
        state.playlists.editPlaylist({
          ...playlist,
          recordName: "user-1",
          authorUserId: "user-1",
          createdAtMs: 1,
          updatedAtMs: 1,
        });
      });
      expect(state.app.isCompactPlaylistEditor.value).toBe(true);
      const editorPath = window.location.pathname;

      act(() => state.app.toggleDiscoverSearch());
      expect(state.discover.view.value).toBe("discover");
      // Still under Discover, not closed back to where it opened from.
      expect(window.location.pathname).toBe(editorPath);

      act(() => {
        state.panes.closePane(DISCOVER_PANE_ID, "user");
      });

      expect(state.playlists.view.value).toBe("create_playlist");
      expect(state.playlists.editingPlaylist.value?.id).toBe("p");
      expect(window.location.pathname).toBe(editorPath);
      expect(editorPath).not.toBe("/en/AAB/romans/5");
    });
  });

  it("lists every provider's results under headings, books and verses first", async () => {
    await openPopup([
      {
        id: "books",
        title: "Books",
        description: "",
        discover: () => [],
        search: ({ translationId }) => [
          {
            type: "book",
            translationId,
            book: "JHN",
            name: "John",
            chapter: 3,
          },
        ],
      },
      {
        id: "verses",
        title: "Verses",
        description: "",
        discover: () => [],
        search: ({ translationId }) => [
          {
            type: "verse",
            translationId,
            reference: { book: "JHN", chapter: 3, verse: 16 },
            label: "John 3:16",
            text: "For God so loved the world",
          },
        ],
      },
      {
        id: "sermons",
        title: "Sermons",
        description: "",
        discover: () => [],
        search: () => [
          {
            type: "content",
            title: "Born again",
            description: "A sermon on John 3",
            reference: { book: "JHN", chapter: 3 },
          },
        ],
      },
    ]);

    type("john 3");
    await waitFor(() => titles().length === 3);

    expect(
      Array.from(
        container.querySelectorAll(".sb-search-results-section-title")
      ).map((el) => el.textContent)
    ).toEqual(["Books", "Verses", "Sermons"]);
    expect(titles()).toEqual(["John 3", "John 3:16", "Born again"]);
  });

  it("sets non-scripture results side by side, leaving verses as a list", async () => {
    await openPopup([
      {
        id: "verses",
        title: "Verses",
        description: "",
        discover: () => [],
        search: ({ translationId }) => [
          {
            type: "verse",
            translationId,
            reference: { book: "JHN", chapter: 3, verse: 16 },
            label: "John 3:16",
            text: "For God so loved the world",
          },
        ],
      },
      {
        id: "videos",
        title: "Videos",
        description: "",
        discover: () => [],
        search: () =>
          ["One", "Two", "Three"].map((title) => ({
            type: "content" as const,
            title,
            description: "",
            reference: { book: "JHN", chapter: 3 },
          })),
      },
    ]);

    type("john");
    await waitFor(() => titles().length === 4);

    expect(
      Object.fromEntries(
        Array.from(
          container.querySelectorAll(".sb-search-results-section")
        ).map((section) => [
          section.querySelector(".sb-search-results-section-title")!
            .textContent,
          section.querySelector(".sb-search-results-grid") !== null,
        ])
      )
    ).toEqual({ Verses: false, Videos: true });
  });

  it("runs a result's own action when it's chosen with the keyboard, and closes", async () => {
    const onClick = vi.fn();
    await openPopup([
      {
        id: "verses",
        title: "Verses",
        description: "",
        discover: () => [],
        search: ({ translationId }) => [
          {
            type: "verse",
            translationId,
            reference: { book: "JHN", chapter: 3, verse: 16 },
            label: "John 3:16",
            text: "For God so loved the world",
          },
        ],
      },
      {
        id: "sermons",
        title: "Sermons",
        description: "",
        discover: () => [],
        search: () => [
          {
            type: "content",
            title: "Born again",
            description: "",
            reference: { book: "JHN", chapter: 3 },
            onClick,
          },
        ],
      },
    ]);

    type("john");
    await waitFor(() => titles().length === 2);
    // Down twice crosses from the verses section into the sermons one.
    for (const key of ["ArrowDown", "ArrowDown", "Enter"]) press(key);

    expect(onClick).toHaveBeenCalledTimes(1);
    expect(popup()).toBeNull();
  });

  it("lets a button inside a result's card do its own job without opening the result", async () => {
    const onClick = vi.fn();
    const onSave = vi.fn();
    await openPopup([
      {
        id: "sermons",
        title: "Sermons",
        description: "",
        discover: () => [],
        search: () => [
          {
            type: "content",
            title: "Born again",
            description: "",
            reference: { book: "JHN", chapter: 3 },
            layout: "custom",
            content: (
              <div>
                <span className="card-title">Born again</span>
                <button type="button" onClick={onSave}>
                  <span className="save-label">Save</span>
                </button>
              </div>
            ),
            onClick,
          },
        ],
      },
    ]);

    type("john");
    await waitFor(() => container.querySelector(".save-label") !== null);
    act(() => {
      container.querySelector<HTMLElement>(".save-label")!.click();
    });

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onClick).not.toHaveBeenCalled();
    expect(popup()).not.toBeNull();

    // Anywhere else on the card still opens it.
    act(() => {
      container.querySelector<HTMLElement>(".card-title")!.click();
    });
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("keeps the highlight on the chosen result when another provider's answer lands above it", async () => {
    const onClick = vi.fn();
    let answerVerses!: () => void;
    await openPopup([
      {
        id: "verses",
        title: "Verses",
        description: "",
        discover: () => [],
        search: ({ translationId }) =>
          new Promise((resolve) => {
            answerVerses = () =>
              resolve([
                {
                  type: "verse",
                  translationId,
                  reference: { book: "JHN", chapter: 3, verse: 16 },
                  label: "John 3:16",
                  text: "For God so loved the world",
                },
              ]);
          }),
      },
      {
        id: "sermons",
        title: "Sermons",
        description: "",
        discover: () => [],
        search: () => [
          {
            type: "content",
            title: "Born again",
            description: "",
            reference: { book: "JHN", chapter: 3 },
            onClick,
          },
        ],
      },
    ]);

    type("john");
    await waitFor(() => titles().length === 1);
    press("ArrowDown");

    answerVerses();
    await waitFor(() => titles().length === 2);
    expect(titles()).toEqual(["John 3:16", "Born again"]);
    expect(
      container.querySelector(".sb-search-result-highlighted")?.textContent
    ).toContain("Born again");

    press("Enter");
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("drops a highlight made on the previous search's results once the new results replace them", async () => {
    const opened: string[] = [];
    let answerSecond!: () => void;
    await openPopup([
      {
        id: "sermons",
        title: "Sermons",
        description: "",
        discover: () => [],
        search: ({ query }) => {
          const result = (title: string) => ({
            type: "content" as const,
            title,
            description: "",
            reference: { book: "JHN", chapter: 3 },
            onClick: () => opened.push(title),
          });
          if (query === "john") return [result("Old")];
          return new Promise((resolve) => {
            answerSecond = () => resolve([result("New")]);
          });
        },
      },
    ]);

    type("john");
    await waitFor(() => titles().length === 1);
    type("born");
    // The previous search's result is still on screen; highlight it.
    press("ArrowDown");
    expect(titles()).toEqual(["Old"]);
    await waitFor(() => answerSecond !== undefined);

    answerSecond();
    await waitFor(() => titles()[0] === "New");
    press("Enter");

    expect(opened).toEqual([]);
  });
});
