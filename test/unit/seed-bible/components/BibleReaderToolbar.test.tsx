import type { ConnectedSessionUser } from "@packages/seed-bible/seed-bible/managers/SessionsManager";
import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { formatV1SessionKey } from "@casual-simulation/aux-common";
import { BibleReaderToolbar } from "@packages/seed-bible/seed-bible/components/BibleReaderToolbar/BibleReaderToolbar";
import { ModalHost } from "@packages/seed-bible/seed-bible/components/ModalHost/ModalHost";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import type { BibleReadingState } from "@packages/seed-bible/seed-bible/managers/BibleReadingManager";
import type { ChapterVerse } from "@packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";
import { TODAY_PANE_ID } from "@packages/seed-bible/seed-bible/managers/TodayManager";
import {
  createTestSeedBibleState,
  waitFor,
} from "../testUtils/createTestSeedBibleState";
import type { Annotation } from "@packages/seed-bible/seed-bible/managers/AnnotationsManager";
import { resetFlingSafeTapForTests } from "@packages/seed-bible/seed-bible/app/flingSafeTap";
import { TestHost } from "./TestHost";
import { fakeSharedPermissions, ME } from "../testUtils/fakeSharedPermissions";
import {
  aabBooks,
  createResponse,
  makeChapter,
  makeUrl,
  translations,
} from "../managers/testUtils/mockBibleApiData";

// The real implementation dynamically imports `dompurify`, which resolves
// after the `act()` that mounts `AnnotationPreview` — mocked synchronously
// here, same as `DiscoverPane.test.tsx`, so its `useEffect` settles inline.
vi.mock("@packages/seed-bible/seed-bible/managers/Sanitization", () => ({
  setSafeHtml: vi.fn(async (html: string, element: HTMLElement) => {
    element.innerHTML = html;
  }),
}));

/** The width `app.isMobile` needs to see for the bottom tab bar to render. */
const MOBILE_VIEWPORT_WIDTH = 400;

// The app defaults to the private API endpoint, so the mocked responses have to
// be keyed on it (the shared default map targets the free-use endpoint).
const PRIVATE_API_ENDPOINT = "https://vmfnri.helloao.org";

function createPrivateEndpointResponses() {
  return {
    [makeUrl("/api/available_translations.json", PRIVATE_API_ENDPOINT)]:
      createResponse(translations),
    [makeUrl("/api/AAB/books.json", PRIVATE_API_ENDPOINT)]:
      createResponse(aabBooks),
    [makeUrl("/api/AAB/GEN/1.json", PRIVATE_API_ENDPOINT)]: createResponse(
      makeChapter(aabBooks, "GEN", 1)
    ),
  };
}

describe("BibleReaderToolbar — verse toolbar vs. fullscreen panes", () => {
  let container: HTMLDivElement;
  let state: SeedBibleState;

  beforeEach(async () => {
    // Mobile viewport: every pane renders fullscreen and the verse toolbar
    // renders as the bottom sheet.
    window.innerWidth = MOBILE_VIEWPORT_WIDTH;
    window.innerHeight = 800;

    container = document.createElement("div");
    document.body.appendChild(container);

    state = await createTestSeedBibleState({
      responses: createPrivateEndpointResponses(),
    });

    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  async function selectFirstVerse() {
    const readingState = state.app.currentReadingState.value!.tab.readingState;
    const chapter = readingState.chapterData.value!;
    const firstVerse = chapter.chapter.content.find(
      (entry): entry is ChapterVerse =>
        !!entry &&
        typeof entry === "object" &&
        (entry as { type?: string }).type === "verse"
    )!;

    await act(async () => {
      readingState.selectVerse(
        {
          bookId: chapter.book.id,
          chapterNumber: chapter.chapter.number,
          verse: firstVerse,
          translationId: chapter.translation.id,
        },
        10,
        10
      );
    });

    return readingState;
  }

  async function renderToolbar() {
    await act(async () => {
      render(
        <TestHost state={state}>
          <BibleReaderToolbar state={state} />
        </TestHost>,
        container
      );
    });
  }

  it("acts on a compare step's second passage while its verses are selected", async () => {
    const tab = state.app.currentReadingState.value!.tab;
    const chapter = tab.readingState.chapterData.value!;
    const second = state.tabs.createDetachedReadingState({
      initialTranslationId: chapter.translation.id,
      initialBookId: chapter.book.id,
      initialChapterNumber: chapter.chapter.number,
    });
    const detach = state.tabs.attachReadingState(tab, second);
    try {
      await waitFor(() => second.chapterData.value !== null, 2000);
      await selectFirstVerse();
      await renderToolbar();
      const verses = second.chapterData.value!.chapter.content.filter(
        (entry): entry is ChapterVerse => entry.type === "verse"
      );
      const verse = verses[1]!;

      await act(async () => {
        second.selectVerse(
          {
            bookId: chapter.book.id,
            chapterNumber: chapter.chapter.number,
            verse,
            translationId: chapter.translation.id,
          },
          10,
          10
        );
      });

      // The toolbar names the second passage's verse, and the tab's own
      // selection made way for it.
      expect(
        container.querySelector(".sb-verse-toolbar-ref-text")?.textContent
      ).toBe(`${chapter.book.name} ${chapter.chapter.number}:${verse.number}`);
      expect(tab.readingState.selectedVerses.value).toEqual([]);

      // Selecting in the tab's own passage takes the toolbar back.
      await selectFirstVerse();
      expect(
        container.querySelector(".sb-verse-toolbar-ref-text")?.textContent
      ).toBe(
        `${chapter.book.name} ${chapter.chapter.number}:${verses[0]!.number}`
      );
      expect(second.selectedVerses.value).toEqual([]);
    } finally {
      detach();
      second.dispose();
    }
  });

  it("keeps an open pane open when the verse selection is cleared", async () => {
    expect(state.app.isMobile.value).toBe(true);

    const readingState = await selectFirstVerse();

    await act(async () => {
      state.panes.openPane({
        placement: "floating",
        title: "Jerusalem",
        component: () => <div className="test-pane-body" />,
      });
    });
    expect(state.panes.panes.value).toHaveLength(1);

    await act(async () => {
      readingState.clearSelectedVerses();
    });

    // Clearing the selection only rewrites the `?verse` param, which is
    // selection state — not a navigation that should reveal the reader.
    expect(state.panes.panes.value).toHaveLength(1);
  });

  it("hides the verse toolbar while a pane fills the screen, and restores it when the pane closes", async () => {
    await selectFirstVerse();
    await renderToolbar();

    expect(container.querySelector(".sb-verse-toolbar")).not.toBeNull();
    // The verse sheet replaces the bottom bar while it is showing.
    expect(container.querySelector(".sb-reader-toolbar-wrap")).toBeNull();

    let pane!: { id: string };
    await act(async () => {
      pane = state.panes.openPane({
        placement: "floating",
        title: "Jerusalem",
        component: () => <div className="test-pane-body" />,
      });
    });

    // Pane covers the reader: the verse sheet steps aside and the bottom bar
    // (which the pane reserves room for) comes back.
    expect(container.querySelector(".sb-verse-toolbar")).toBeNull();
    expect(container.querySelector(".sb-reader-toolbar-wrap")).not.toBeNull();
    // The selection itself is untouched.
    expect(
      state.app.currentReadingState.value!.tab.readingState.selectedVerses.value
    ).toHaveLength(1);

    await act(async () => {
      state.panes.closePane(pane.id, "user");
    });

    expect(container.querySelector(".sb-verse-toolbar")).not.toBeNull();
  });
  it("does not reopen a verse tool menu after the verse selection is cleared", async () => {
    state.tools.registerVerseToolbarTool({
      id: "test-verse-menu-tool",
      priority: 100,
      title: "Test verse tool",
      icon: () => <span>test</span>,
      isVisible: () => true,
      getItems: () => [
        {
          id: "test-verse-menu-item",
          title: "Test item",
          icon: () => <span>item</span>,
          onSelect: vi.fn(),
        },
      ],
    });

    // Keep the tool on the sheet's first row: Highlight, Save, Note, and Share
    // otherwise take every slot ahead of it.
    state.tools.unregisterVerseToolbarTool("share-verse");

    const readingState = await selectFirstVerse();
    await renderToolbar();

    const toolButton = Array.from(
      container.querySelectorAll<HTMLButtonElement>(".sb-verse-toolbar-action")
    ).find((button) => button.getAttribute("aria-label") === "Test verse tool");

    expect(toolButton).not.toBeUndefined();

    await act(async () => {
      toolButton!.click();
    });

    expect(container.querySelector('[role="menu"]')).not.toBeNull();

    await act(async () => {
      readingState.clearSelectedVerses();
    });

    expect(container.querySelector('[role="menu"]')).toBeNull();
    await selectFirstVerse();

    // The old menu must not reopen automatically.
    expect(container.querySelector('[role="menu"]')).toBeNull();
  });

  it("clears the verse selection when a tap lands in empty chapter-content space (not on a verse)", async () => {
    const readingState = await selectFirstVerse();
    await renderToolbar();
    expect(container.querySelector(".sb-verse-toolbar")).not.toBeNull();

    // Stands in for the real `.sb-chapter-content` BibleReader renders (not
    // mounted in this unit test) — its padding, the gaps between verse spans,
    // and section headings all sit inside this container but outside any
    // `.sb-verse` span, and a tap there should count as "outside" the verse.
    const chapterContent = document.createElement("div");
    chapterContent.className = "sb-chapter-content";
    document.body.appendChild(chapterContent);

    try {
      await act(async () => {
        chapterContent.dispatchEvent(
          new window.PointerEvent("pointerdown", { bubbles: true })
        );
      });

      expect(readingState.selectedVerses.value).toHaveLength(0);
    } finally {
      chapterContent.remove();
    }
  });

  it("does not clear the verse selection when a tap lands on a verse's rendered text", async () => {
    const readingState = await selectFirstVerse();
    await renderToolbar();

    // The decorator span is what actually wraps a verse's rendered words (see
    // `.sb-verse-decorator` in `BibleReader.tsx`) — a real tap on the text
    // lands here, not merely somewhere inside the outer `.sb-verse` span.
    const verse = document.createElement("span");
    verse.className = "sb-verse";
    const decorator = document.createElement("span");
    decorator.className = "sb-verse-decorator";
    verse.appendChild(decorator);
    document.body.appendChild(verse);

    try {
      await act(async () => {
        decorator.dispatchEvent(
          new window.PointerEvent("pointerdown", { bubbles: true })
        );
      });

      expect(readingState.selectedVerses.value).toHaveLength(1);
    } finally {
      verse.remove();
    }
  });

  it("clears the verse selection when a mouse tap lands in a poetry verse's blank space (not on its text)", async () => {
    const readingState = await selectFirstVerse();
    await renderToolbar();

    // A poetry verse's outer span is `display: block` (`.sb-verse-poetry` in
    // `BibleReader.inline.css`), so it spans the full content width even when
    // its actual text — wrapped in the nested `.sb-verse-decorator` — is much
    // narrower. Tapping that outer span directly (not the decorator) stands
    // in for a mouse click that lands in the blank margin past a short line,
    // which should count as "outside" the verse, not "on" it — a mouse click
    // is precise enough that missing the text is a deliberate miss.
    const verse = document.createElement("span");
    verse.className = "sb-verse sb-verse-poetry";
    const decorator = document.createElement("span");
    decorator.className = "sb-verse-decorator";
    verse.appendChild(decorator);
    document.body.appendChild(verse);

    try {
      await act(async () => {
        verse.dispatchEvent(
          new window.PointerEvent("pointerdown", {
            bubbles: true,
            pointerType: "mouse",
          })
        );
      });

      expect(readingState.selectedVerses.value).toHaveLength(0);
    } finally {
      verse.remove();
    }
  });

  it("opens no verse sheet over the playlist editor, so tapping its Apply keeps the picked verses", async () => {
    const readingState = state.app.currentReadingState.value!.tab.readingState;
    await act(async () => {
      state.playlists.editPlaylist({
        id: "playlist_1",
        recordName: "user-1",
        authorUserId: "user-1",
        title: "Psalms",
        description: null,
        items: [{ type: "bible-verse", ref: { bookId: "GEN", chapter: 1 } }],
        createdAtMs: 1,
        updatedAtMs: 1,
      });
      state.playlists.selectEditorStep(0);
    });
    await selectFirstVerse();
    await renderToolbar();

    // Picking verses for the step: the editor's pick bar is the way to use
    // them, and the verse sheet stays closed, as on desktop.
    expect(state.playlists.editorVersePickIndex.value).toBe(0);
    expect(container.querySelector(".sb-verse-toolbar")).toBeNull();

    // A finger landing on the pick bar's Apply is outside the verses; it
    // must not clear them before Apply's click can use them.
    const apply = document.createElement("button");
    apply.className = "sb-pe-pickbar-apply";
    document.body.appendChild(apply);
    try {
      await act(async () => {
        apply.dispatchEvent(
          new window.PointerEvent("pointerdown", {
            bubbles: true,
            pointerType: "touch",
          })
        );
      });

      expect(readingState.selectedVerses.value).toHaveLength(1);
      expect(state.playlists.editorVersePickRef.value).not.toBeNull();
    } finally {
      apply.remove();
    }
  });

  it("floats the chapter pill over a playlist scripture step's page, not over the editor's list", async () => {
    await act(async () => {
      state.playlists.editPlaylist({
        id: "playlist_1",
        recordName: "user-1",
        authorUserId: "user-1",
        title: "Psalms",
        description: null,
        items: [
          { type: "bible-verse", ref: { bookId: "GEN", chapter: 1 } },
          { type: "html", html: "<p>Reflect</p>" },
        ],
        createdAtMs: 1,
        updatedAtMs: 1,
      });
    });
    await renderToolbar();

    // The list covers the reader.
    expect(container.querySelector(".sb-reader-floating-nav")).toBeNull();

    await act(async () => state.playlists.selectEditorStep(0));
    expect(container.querySelector(".sb-reader-floating-nav")).not.toBeNull();

    // A note's card covers the reader too.
    await act(async () => state.playlists.selectEditorStep(1));
    expect(container.querySelector(".sb-reader-floating-nav")).toBeNull();
  });

  it("does not clear the verse selection when a touch tap lands in a poetry verse's blank space", async () => {
    const readingState = await selectFirstVerse();
    await renderToolbar();

    // Same blank-space scenario as the mouse case above, but a finger is far
    // less precise than a mouse pointer — there's no "blank space" inside a
    // verse's box that a touch could deliberately miss the text into the way
    // a mouse click could. A touch tap here should keep the original,
    // forgiving behavior of the whole `.sb-verse` block rather than clearing
    // the selection out from under the finger that just placed it.
    const verse = document.createElement("span");
    verse.className = "sb-verse sb-verse-poetry";
    const decorator = document.createElement("span");
    decorator.className = "sb-verse-decorator";
    verse.appendChild(decorator);
    document.body.appendChild(verse);

    try {
      await act(async () => {
        verse.dispatchEvent(
          new window.PointerEvent("pointerdown", {
            bubbles: true,
            pointerType: "touch",
          })
        );
      });

      expect(readingState.selectedVerses.value).toHaveLength(1);
    } finally {
      verse.remove();
    }
  });

  it("does not clear the verse selection when the pane covering the reader is tapped", async () => {
    const readingState = await selectFirstVerse();
    await renderToolbar();

    await act(async () => {
      state.panes.openPane({
        placement: "floating",
        title: "Jerusalem",
        component: () => <div className="test-pane-body" />,
      });
    });

    await act(async () => {
      document.body.dispatchEvent(
        new window.PointerEvent("pointerdown", { bubbles: true })
      );
    });

    expect(readingState.selectedVerses.value).toHaveLength(1);
  });
});

describe("BibleReaderToolbar — verse selection vs. side panes", () => {
  let container: HTMLDivElement;
  let state: SeedBibleState;

  beforeEach(async () => {
    // Desktop viewport: a "side" pane (e.g. Discover) docks beside the
    // reader instead of covering it, so `isVerseToolbarVisible` stays true
    // and the outside-click listener stays attached while the pane is open.
    window.innerWidth = 1200;
    window.innerHeight = 900;

    container = document.createElement("div");
    document.body.appendChild(container);

    state = await createTestSeedBibleState({
      responses: createPrivateEndpointResponses(),
    });

    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  async function selectFirstVerse() {
    const readingState = state.app.currentReadingState.value!.tab.readingState;
    const chapter = readingState.chapterData.value!;
    const firstVerse = chapter.chapter.content.find(
      (entry): entry is ChapterVerse =>
        !!entry &&
        typeof entry === "object" &&
        (entry as { type?: string }).type === "verse"
    )!;

    await act(async () => {
      readingState.selectVerse(
        {
          bookId: chapter.book.id,
          chapterNumber: chapter.chapter.number,
          verse: firstVerse,
          translationId: chapter.translation.id,
        },
        10,
        10
      );
    });

    return readingState;
  }

  async function renderToolbar() {
    await act(async () => {
      render(
        <TestHost state={state}>
          <BibleReaderToolbar state={state} />
        </TestHost>,
        container
      );
    });
  }

  it("does not clear the verse selection when a tap lands inside a side pane docked beside the reader", async () => {
    expect(state.app.isMobile.value).toBe(false);

    const readingState = await selectFirstVerse();
    await renderToolbar();
    expect(container.querySelector(".sb-verse-toolbar")).not.toBeNull();

    await act(async () => {
      state.panes.openPane({
        placement: "side",
        title: "Discover",
        component: () => <div className="test-side-pane-body" />,
      });
    });

    // Stands in for the actual side-pane shell PaneLayout's `SidePane`
    // renders (not mounted in this unit test) - a tap on the real Discover
    // pane (e.g. composing an annotation) lands inside the same wrapper.
    const sidePane = document.createElement("div");
    sidePane.className = "sb-pane-side-shell";
    document.body.appendChild(sidePane);

    try {
      await act(async () => {
        sidePane.dispatchEvent(
          new window.PointerEvent("pointerdown", { bubbles: true })
        );
      });

      expect(readingState.selectedVerses.value).toHaveLength(1);
    } finally {
      sidePane.remove();
    }
  });

  it("does not clear the verse selection when a tap lands in the Discover panel beside the chapter", async () => {
    const readingState = await selectFirstVerse();
    await renderToolbar();

    // Stands in for the compact Discover panel `BibleReader.tsx` renders next
    // to the chapter, e.g. a tap on one of its filter chips.
    const discoverPanel = document.createElement("div");
    discoverPanel.className = "sb-bible-reader-discover-panel";
    const chip = document.createElement("button");
    discoverPanel.appendChild(chip);
    document.body.appendChild(discoverPanel);

    try {
      await act(async () => {
        chip.dispatchEvent(
          new window.PointerEvent("pointerdown", { bubbles: true })
        );
      });

      expect(readingState.selectedVerses.value).toHaveLength(1);
    } finally {
      discoverPanel.remove();
    }
  });

  it("does not clear the verse selection when a tap lands on the inline video player", async () => {
    const readingState = await selectFirstVerse();
    await renderToolbar();

    // Stands in for `InlineVideoPanel`, e.g. a press on its close button.
    const player = document.createElement("section");
    player.className = "sb-inline-video";
    const close = document.createElement("button");
    player.appendChild(close);
    document.body.appendChild(player);

    try {
      await act(async () => {
        close.dispatchEvent(
          new window.PointerEvent("pointerdown", { bubbles: true })
        );
      });

      expect(readingState.selectedVerses.value).toHaveLength(1);
    } finally {
      player.remove();
    }
  });

  it("does not clear the verse selection when a tap lands inside a floating pane", async () => {
    const readingState = await selectFirstVerse();
    await renderToolbar();

    await act(async () => {
      state.panes.openPane({
        placement: "floating",
        title: "Jerusalem",
        component: () => <div className="test-pane-body" />,
      });
    });

    // Stands in for the real overlay pane shell `PaneLayout.tsx` renders for
    // a floating/fullscreen pane (not mounted in this unit test) — it, unlike
    // an ordinary reader tab slot, carries the `-detached` modifier.
    const floatingPane = document.createElement("div");
    floatingPane.className = "sb-pane-shell sb-pane-shell-detached";
    document.body.appendChild(floatingPane);

    try {
      await act(async () => {
        floatingPane.dispatchEvent(
          new window.PointerEvent("pointerdown", { bubbles: true })
        );
      });

      expect(readingState.selectedVerses.value).toHaveLength(1);
    } finally {
      floatingPane.remove();
    }
  });

  it("clears the verse selection when a tap lands in the reader's own tab slot (not on a verse)", async () => {
    const readingState = await selectFirstVerse();
    await renderToolbar();

    // Stands in for the plain `.sb-pane-shell` every reader tab slot renders
    // in `TabsLayout.tsx` — it carries the same base class as a detached
    // overlay pane but none of the `-detached` modifier, so a tap here (on
    // empty reader space, not a verse) should count as "outside" and close
    // the toolbar, not be mistaken for a tap inside a covering pane.
    const readerSlot = document.createElement("div");
    readerSlot.className = "sb-pane-shell sb-pane-slot-1";
    document.body.appendChild(readerSlot);

    try {
      await act(async () => {
        readerSlot.dispatchEvent(
          new window.PointerEvent("pointerdown", { bubbles: true })
        );
      });

      expect(readingState.selectedVerses.value).toHaveLength(0);
    } finally {
      readerSlot.remove();
    }
  });
});

describe("BibleReaderToolbar — clearing highlights", () => {
  let container: HTMLDivElement;
  let state: SeedBibleState;

  beforeEach(async () => {
    window.innerWidth = MOBILE_VIEWPORT_WIDTH;
    window.innerHeight = 800;

    container = document.createElement("div");
    document.body.appendChild(container);

    state = await createTestSeedBibleState({
      responses: createPrivateEndpointResponses(),
    });
    stubRecords();
    signIn();

    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  /**
   * Highlights are stored per user, so a signed-in fixture starts reading and
   * writing records. Nothing here is about the wire format — stub both ends so
   * a chapter loads empty and a save reports success.
   */
  function stubRecords() {
    Object.defineProperty(state.os, "getData", {
      value: vi.fn(async () => null),
      configurable: true,
      writable: true,
    });
    Object.defineProperty(state.os, "recordData", {
      value: vi.fn(async () => ({ success: true })),
      configurable: true,
      writable: true,
    });
  }

  /**
   * Gives the state a signed-in user. `userId` is a computed off the session
   * key, so it can't be assigned — but the managers read `login.userId` off the
   * same object at call time, so swapping the property reaches all of them.
   * Signed in is the default here because it's the case these tests are about;
   * the signed-out ones say so explicitly.
   */
  function signIn(userId: string | null = "user-1") {
    Object.defineProperty(state.login, "userId", {
      value: signal(userId),
      configurable: true,
      writable: true,
    });
  }

  /** Spy on the login prompt so a test can assert it never opens. */
  function watchLoginPrompt() {
    const prompt = vi.fn(async () => null);
    Object.defineProperty(state.login, "login", {
      value: prompt,
      configurable: true,
      writable: true,
    });
    return prompt;
  }

  /**
   * Minimal stand-in for a joined session. The toolbar only reaches for
   * permissions, the highlight duration, and the shared-decoration removal
   * during this flow; `sharedSession` is otherwise handed to lazily-opened
   * modals.
   */
  function attachFakeSession({
    canDecorate = true,
    highlightDurationSeconds = 16 as number | null,
  } = {}) {
    const removeSharedDecoration = vi.fn((decorationId: string) => {
      readingStateOf().removeDecoration(decorationId);
    });
    const options = signal({
      allowedNavigators: null,
      allowedDecorators: canDecorate ? null : ["someone-else"],
      hostUserId: "host-user",
      coHostUserIds: null,
      highlightDurationSeconds,
      shareTranslation: true,
      endedAt: null,
    });
    const tab = state.app.currentReadingState.value!.tab;
    tab.sharedSession = {
      id: "group-abc",
      options,
      localSessionId: signal("user-1"),
      userCanDecorate: () => canDecorate,
      userCanNavigate: () => true,
      isHost: () => canDecorate,
      removeSharedDecoration,
      readingState: tab.readingState,
      allUsers: signal([]),
      connectedUsers: signal([]),
      currentUser: signal(null),
      isAwayFromGroup: signal(false),
      follow: signal(null),
      incomingComeBackRequest: signal(null),
      audioOffer: signal(null),
      leadsSharedAudio: signal(false),
      isListeningAlong: signal(false),
      isListeningOnOwn: signal(false),
      document: {} as never,
      updateOptions: vi.fn(),
      dispose: vi.fn(),
    } as unknown as NonNullable<typeof tab.sharedSession>;
    return { removeSharedDecoration, options };
  }

  function readingStateOf() {
    return state.app.currentReadingState.value!.tab.readingState;
  }

  async function selectFirstVerse() {
    const readingState = readingStateOf();
    const chapter = readingState.chapterData.value!;
    const firstVerse = chapter.chapter.content.find(
      (entry): entry is ChapterVerse =>
        !!entry &&
        typeof entry === "object" &&
        (entry as { type?: string }).type === "verse"
    )!;

    await act(async () => {
      readingState.selectVerse(
        {
          bookId: chapter.book.id,
          chapterNumber: chapter.chapter.number,
          verse: firstVerse,
          translationId: chapter.translation.id,
        },
        10,
        10
      );
    });

    return { readingState, verseNumber: firstVerse.number };
  }

  async function renderToolbar() {
    await act(async () => {
      render(
        <TestHost state={state}>
          <BibleReaderToolbar state={state} />
        </TestHost>,
        container
      );
    });
  }

  async function click(selector: string) {
    const element = container.querySelector<HTMLButtonElement>(selector);
    if (!element) {
      throw new Error(`No element matched ${selector}`);
    }
    await act(async () => {
      element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      // Highlighting is fire-and-forget from the handler and a signed-in save
      // waits on a record read first, so let that chain settle before asserting.
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  /**
   * Opens the highlight colour picker if it is closed. The picker (and the
   * "Clear" button, which lives inside it) auto-closes whenever the
   * selection is cleared, so this has to run again after every highlight —
   * highlighting always clears the selection (#1704).
   */
  async function openPicker() {
    if (!container.querySelector(".sb-verse-toolbar-color-button")) {
      await click(".sb-verse-toolbar-highlight-trigger");
    }
  }

  /** Clicks the first preset colour, opening the picker first if it is closed. */
  async function openPickerAndHighlight() {
    await openPicker();
    await click(".sb-verse-toolbar-color-button");
  }

  const clearButton = () =>
    container.querySelector<HTMLButtonElement>(".sb-verse-toolbar-clear");

  /**
   * The session's broadcast copies only. Other decorations sit on these verses
   * too (the reader diminishes deep-linked verses, for one), and clear neither
   * removes them nor should be enabled by them.
   */
  const broadcastHighlights = () =>
    readingStateOf().decorations.value.filter((decoration) =>
      decoration.id.startsWith("shared-highlight:")
    );

  it("removes the saved highlight when clearing outside a session", async () => {
    const { readingState } = await selectFirstVerse();
    await renderToolbar();
    await openPickerAndHighlight();

    expect(readingState.highlights.value.highlights).toHaveLength(1);

    // Highlighting clears the selection (and with it, the verse toolbar) —
    // reselect the verse and reopen the picker to bring the clear button
    // back before clicking it.
    await selectFirstVerse();
    await openPicker();
    await click(".sb-verse-toolbar-clear");

    expect(readingState.highlights.value.highlights).toHaveLength(0);
  });

  it("clears the verse selection and closes the toolbar after applying a highlight", async () => {
    const { readingState } = await selectFirstVerse();
    await renderToolbar();

    expect(readingState.selectedVerses.value).toHaveLength(1);
    expect(container.querySelector(".sb-verse-toolbar")).not.toBeNull();

    await openPickerAndHighlight();

    expect(readingState.highlights.value.highlights).toHaveLength(1);
    expect(readingState.selectedVerses.value).toHaveLength(0);
    expect(container.querySelector(".sb-verse-toolbar")).toBeNull();
  });

  it("clears the verse selection and closes the toolbar after clearing a highlight", async () => {
    const { readingState } = await selectFirstVerse();
    await renderToolbar();
    await openPickerAndHighlight();
    expect(readingState.highlights.value.highlights).toHaveLength(1);

    // Highlighting already cleared the selection — reselect it and reopen the
    // picker to bring the clear button back.
    await selectFirstVerse();
    expect(container.querySelector(".sb-verse-toolbar")).not.toBeNull();
    await openPicker();

    await click(".sb-verse-toolbar-clear");

    expect(readingState.highlights.value.highlights).toHaveLength(0);
    expect(readingState.selectedVerses.value).toHaveLength(0);
    expect(container.querySelector(".sb-verse-toolbar")).toBeNull();
  });

  it("broadcasts without saving when the session expires highlights", async () => {
    attachFakeSession({ highlightDurationSeconds: 16 });
    const { readingState } = await selectFirstVerse();
    await renderToolbar();
    await openPickerAndHighlight();

    // The timer owns the lifetime. Saving too would outlive the broadcast and
    // leave the author alone in seeing it.
    expect(broadcastHighlights()).toHaveLength(1);
    expect(readingState.highlights.value.highlights).toHaveLength(0);
  });

  it("saves as well as broadcasts when the session keeps highlights forever", async () => {
    attachFakeSession({ highlightDurationSeconds: null });
    const { readingState } = await selectFirstVerse();
    await renderToolbar();
    await openPickerAndHighlight();

    // Nothing expires it, so the author keeps a personal copy for after the
    // session. Participants get the broadcast, not a highlight of their own.
    expect(broadcastHighlights()).toHaveLength(1);
    expect(readingState.highlights.value.highlights).toHaveLength(1);
  });

  it("keeps a personal highlight the author already had when broadcasting with a timer", async () => {
    // Highlight under ∞ (saved), then switch the session to a finite duration
    // and re-highlight the same verse.
    const { options } = attachFakeSession({ highlightDurationSeconds: null });
    const { readingState } = await selectFirstVerse();
    await renderToolbar();
    await openPickerAndHighlight();
    expect(readingState.highlights.value.highlights).toHaveLength(1);

    await act(async () => {
      options.value = { ...options.value, highlightDurationSeconds: 16 };
    });
    // Highlighting cleared the selection made above — reselect the verse to
    // re-highlight it.
    await selectFirstVerse();
    await openPickerAndHighlight();

    // The broadcast covers the saved highlight while it lives and uncovers it
    // on expiry. Deleting it here meant highlighting a verse you had already
    // highlighted destroyed your own colour once the timer ran out.
    expect(readingState.highlights.value.highlights).toHaveLength(1);
    expect(broadcastHighlights()).toHaveLength(1);
  });

  it("broadcasts without prompting a signed-out user to log in, even with no expiry", async () => {
    signIn(null);
    const prompt = watchLoginPrompt();
    attachFakeSession({ highlightDurationSeconds: null });
    const { readingState } = await selectFirstVerse();
    await renderToolbar();
    await openPickerAndHighlight();

    // Broadcasting only needs a connection id. Reaching for the save path would
    // open the login modal over a highlight the session is already carrying.
    expect(broadcastHighlights()).toHaveLength(1);
    expect(readingState.highlights.value.highlights).toHaveLength(0);
    expect(prompt).not.toHaveBeenCalled();
  });

  it("does not prompt a signed-out user to log in when clearing a broadcast-only highlight", async () => {
    signIn(null);
    attachFakeSession({ highlightDurationSeconds: 16 });
    await selectFirstVerse();
    await renderToolbar();
    await openPickerAndHighlight();
    // Highlighting cleared the selection — reselect it and reopen the picker
    // to bring the clear button back.
    await selectFirstVerse();
    await openPicker();

    // Nothing was ever saved, so clearing has no write to make — and asking for
    // an account to undo something that never persisted is pure interruption.
    const prompt = watchLoginPrompt();
    await click(".sb-verse-toolbar-clear");

    expect(broadcastHighlights()).toHaveLength(0);
    expect(prompt).not.toHaveBeenCalled();
  });

  it("does not apply a signed-out highlight this device has nowhere to keep", async () => {
    signIn(null);
    const prompt = watchLoginPrompt();
    // Restricted participant: saving is the only thing highlighting can mean.
    attachFakeSession({ canDecorate: false });
    const { readingState } = await selectFirstVerse();
    await renderToolbar();
    await openPickerAndHighlight();

    // A signed-out highlight normally lands in the device's local store, but
    // there is no IndexedDB here — and a highlight that appears without being
    // saved anywhere is gone on the next load.
    expect(readingState.highlights.value.highlights).toHaveLength(0);
    // Nothing about this is worth a login modal: the highlight is either kept
    // on the device or not made at all.
    expect(prompt).not.toHaveBeenCalled();
  });

  it("saves a personal highlight instead, when not allowed to broadcast", async () => {
    attachFakeSession({ canDecorate: false });
    const { readingState } = await selectFirstVerse();
    await renderToolbar();
    await openPickerAndHighlight();

    // Nobody else sees this one, so it behaves like any highlight made outside
    // a session. Previously a restricted participant got neither branch and
    // highlighting silently did nothing.
    expect(readingState.highlights.value.highlights).toHaveLength(1);
    expect(broadcastHighlights()).toHaveLength(0);
  });

  it("removes the broadcast copy when clearing in a session", async () => {
    const { removeSharedDecoration } = attachFakeSession();
    const { verseNumber } = await selectFirstVerse();
    await renderToolbar();
    await openPickerAndHighlight();

    expect(broadcastHighlights()).toHaveLength(1);

    // Highlighting cleared the selection — reselect it and reopen the picker
    // to bring the clear button back.
    await selectFirstVerse();
    await openPicker();
    await click(".sb-verse-toolbar-clear");

    expect(removeSharedDecoration).toHaveBeenCalledWith(
      `shared-highlight:GEN:1:${verseNumber}`
    );
    expect(broadcastHighlights()).toHaveLength(0);
  });

  it("also clears a personal highlight left on the verses while in a session", async () => {
    // Highlight with no permission to broadcast (saved personally), then gain
    // it — the saved highlight is still on the verse and clear has to take it.
    attachFakeSession({ canDecorate: false });
    const { readingState } = await selectFirstVerse();
    await renderToolbar();
    await openPickerAndHighlight();
    expect(readingState.highlights.value.highlights).toHaveLength(1);

    attachFakeSession({ canDecorate: true });
    await renderToolbar();
    // Highlighting cleared the selection — reselect it and reopen the picker
    // to bring the clear button back.
    await selectFirstVerse();
    await openPicker();
    await click(".sb-verse-toolbar-clear");

    expect(readingState.highlights.value.highlights).toHaveLength(0);
  });

  it("keeps clear enabled for a participant who cannot broadcast", async () => {
    attachFakeSession({ canDecorate: false });
    const { readingState } = await selectFirstVerse();
    await renderToolbar();
    await openPickerAndHighlight();
    // Highlighting cleared the selection — reselect it and reopen the picker
    // so the clear button is showing again to check.
    await selectFirstVerse();
    await openPicker();

    expect(broadcastHighlights()).toHaveLength(0);
    expect(readingState.highlights.value.highlights).toHaveLength(1);
    expect(clearButton()?.disabled).toBe(false);
  });

  it("disables clear in a session once the broadcast copy has expired", async () => {
    attachFakeSession();
    const { readingState, verseNumber } = await selectFirstVerse();
    await renderToolbar();
    await openPickerAndHighlight();
    // Highlighting cleared the selection — reselect it and reopen the picker
    // so the clear button is showing again to check.
    await selectFirstVerse();
    await openPicker();

    // Stand in for the session's highlight timer firing. Nothing was saved, so
    // the verse is genuinely unhighlighted again and there is nothing to clear.
    await act(async () => {
      readingState.removeDecoration(`shared-highlight:GEN:1:${verseNumber}`);
    });

    expect(readingState.highlights.value.highlights).toHaveLength(0);
    expect(clearButton()?.disabled).toBe(true);
  });

  it("leaves clear disabled in a session when nothing is highlighted", async () => {
    attachFakeSession();
    await selectFirstVerse();
    await renderToolbar();
    await click(".sb-verse-toolbar-highlight-trigger");

    expect(clearButton()?.disabled).toBe(true);
  });

  /**
   * Fires an `input` on the custom colour picker's hex field, as typing a
   * value would. The OS-native colour dialog is gone: draft changes stay
   * local until Confirm.
   */
  function typeCustomHex(value: string) {
    const input = document.body.querySelector<HTMLInputElement>(
      ".sb-color-picker-hex"
    );
    if (!input) {
      throw new Error("No element matched .sb-color-picker-hex");
    }
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }

  async function openCustomColorPicker() {
    await openPicker();
    await click(".sb-verse-toolbar-plus-inline, .sb-verse-toolbar-plus");
    await waitFor(
      () => document.body.querySelector(".sb-color-picker-dialog") !== null
    );
  }

  async function confirmCustomColor() {
    const button = document.body.querySelector<HTMLButtonElement>(
      ".sb-color-picker-confirm"
    );
    if (!button) {
      throw new Error("No element matched .sb-color-picker-confirm");
    }
    await act(async () => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  async function cancelCustomColor() {
    const button = document.body.querySelector<HTMLButtonElement>(
      ".sb-color-picker-cancel"
    );
    if (!button) {
      throw new Error("No element matched .sb-color-picker-cancel");
    }
    await act(async () => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  }

  it("does not apply a custom color until Confirm is pressed", async () => {
    const { readingState } = await selectFirstVerse();
    await renderToolbar();
    await openCustomColorPicker();

    await act(async () => {
      typeCustomHex("112233");
    });

    expect(readingState.highlights.value.highlights).toHaveLength(0);
    expect(readingState.selectedVerses.value).toHaveLength(1);
    expect(state.settings.settings.value.customHighlightColors).toEqual([]);
    expect(
      document.body.querySelector(".sb-color-picker-dialog")
    ).not.toBeNull();
  });

  it("applies the custom color, saves it to the palette, and clears the selection on Confirm", async () => {
    const { readingState } = await selectFirstVerse();
    await renderToolbar();
    await openCustomColorPicker();

    await act(async () => {
      typeCustomHex("334455");
    });
    const verseBefore =
      state.navigation.currentUrl.value.searchParams.get("verse");
    await confirmCustomColor();

    expect(readingState.highlights.value.highlights).toHaveLength(1);
    expect(readingState.highlights.value.highlights[0]?.customColor).toBe(
      "#334455"
    );
    expect(state.settings.settings.value.customHighlightColors).toEqual([
      "#334455",
    ]);
    expect(readingState.selectedVerses.value).toHaveLength(0);
    expect(state.navigation.currentUrl.value.searchParams.get("verse")).toBe(
      verseBefore
    );
    expect(document.body.querySelector(".sb-color-picker-dialog")).toBeNull();
    expect(document.body.querySelector(".sb-color-picker-layer")).toBeNull();
    expect(document.getElementById("sb-color-picker-host")).toBeNull();
  });

  it("applies a saved custom swatch when it is pressed", async () => {
    const { readingState } = await selectFirstVerse();
    await renderToolbar();
    await openCustomColorPicker();
    await act(async () => {
      typeCustomHex("334455");
    });
    await confirmCustomColor();

    await selectFirstVerse();
    await openPicker();
    await click('[aria-label="Highlight #334455"]');

    expect(readingState.highlights.value.highlights).toHaveLength(1);
    expect(readingState.highlights.value.highlights[0]?.customColor).toBe(
      "#334455"
    );
    expect(readingState.selectedVerses.value).toHaveLength(0);
  });

  it("keeps only the last 3 custom colors, replacing the 1st then the 2nd", async () => {
    const { readingState } = await selectFirstVerse();
    await renderToolbar();

    for (const hex of ["111111", "222222", "333333", "444444", "555555"]) {
      if (readingState.selectedVerses.value.length === 0) {
        await selectFirstVerse();
      }
      await openCustomColorPicker();
      await act(async () => {
        typeCustomHex(hex);
      });
      await confirmCustomColor();
    }

    expect(state.settings.settings.value.customHighlightColors).toEqual([
      "#444444",
      "#555555",
      "#333333",
    ]);

    await selectFirstVerse();
    await openPicker();
    expect(
      container.querySelector('[aria-label="Highlight #111111"]')
    ).toBeNull();
    expect(
      container.querySelector('[aria-label="Highlight #222222"]')
    ).toBeNull();
    expect(
      container.querySelector('[aria-label="Highlight #444444"]')
    ).not.toBeNull();
    expect(
      container.querySelector('[aria-label="Highlight #555555"]')
    ).not.toBeNull();
    expect(
      container.querySelector('[aria-label="Highlight #333333"]')
    ).not.toBeNull();
  });

  it("leaves the selection untouched when the color picker is cancelled", async () => {
    const { readingState } = await selectFirstVerse();
    await renderToolbar();
    await openCustomColorPicker();

    await act(async () => {
      typeCustomHex("112233");
    });
    await cancelCustomColor();

    expect(readingState.highlights.value.highlights).toHaveLength(0);
    expect(state.settings.settings.value.customHighlightColors).toEqual([]);
    expect(readingState.selectedVerses.value).toHaveLength(1);
    expect(document.body.querySelector(".sb-color-picker-dialog")).toBeNull();
  });

  it("leaves the selection untouched when the color picker closes without confirming", async () => {
    const { readingState } = await selectFirstVerse();
    await renderToolbar();
    await openCustomColorPicker();

    await act(async () => {
      document.body
        .querySelector(".sb-color-picker-backdrop")!
        .dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    });

    expect(readingState.highlights.value.highlights).toHaveLength(0);
    expect(readingState.selectedVerses.value).toHaveLength(1);
  });

  it("does not clear the selection when dragging a color in the custom picker", async () => {
    const { readingState } = await selectFirstVerse();
    await renderToolbar();
    await openCustomColorPicker();

    await act(async () => {
      document.body
        .querySelector(".sb-color-picker-sv")!
        .dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    });

    expect(readingState.selectedVerses.value).toHaveLength(1);
    expect(
      document.body.querySelector(".sb-color-picker-dialog")
    ).not.toBeNull();
  });
});
describe("BibleReaderToolbar — verse tool actions", () => {
  let container: HTMLDivElement;
  let state: SeedBibleState;
  function readingStateOf() {
    return state.app.currentReadingState.value!.tab.readingState;
  }
  function signIn() {
    Object.defineProperty(state.login, "userId", {
      value: signal("user-1"),
      configurable: true,
      writable: true,
    });
  }

  function stubAnnotationRecords() {
    Object.defineProperty(state.os, "getData", {
      value: vi.fn(async () => null),
      configurable: true,
      writable: true,
    });

    Object.defineProperty(state.os, "recordData", {
      value: vi.fn(async () => ({ success: true })),
      configurable: true,
      writable: true,
    });
  }

  async function selectFirstVerse() {
    const readingState = readingStateOf();
    const chapter = readingState.chapterData.value!;
    const firstVerse = chapter.chapter.content.find(
      (entry): entry is ChapterVerse =>
        !!entry &&
        typeof entry === "object" &&
        (entry as { type?: string }).type === "verse"
    )!;

    await act(async () => {
      readingState.selectVerse(
        {
          bookId: chapter.book.id,
          chapterNumber: chapter.chapter.number,
          verse: firstVerse,
          translationId: chapter.translation.id,
        },
        10,
        10
      );
    });

    return { readingState, verseNumber: firstVerse.number };
  }

  async function renderToolbar() {
    await act(async () => {
      render(
        <TestHost state={state}>
          <BibleReaderToolbar state={state} />
        </TestHost>,
        container
      );
    });
  }

  beforeEach(async () => {
    window.innerWidth = MOBILE_VIEWPORT_WIDTH;
    window.innerHeight = 800;

    container = document.createElement("div");
    document.body.appendChild(container);

    state = await createTestSeedBibleState({
      responses: createPrivateEndpointResponses(),
    });

    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });
  it("clears the verse selection and closes the toolbar after clicking a registered verse tool", async () => {
    const onSelect = vi.fn();

    state.tools.registerVerseToolbarTool({
      id: "test-verse-tool",
      priority: 10,
      title: "Test Verse Tool",
      icon: () => <span>tool</span>,
      onSelect,
    });

    const { readingState } = await selectFirstVerse();
    await renderToolbar();

    expect(readingState.selectedVerses.value).toHaveLength(1);
    expect(container.querySelector(".sb-verse-toolbar")).not.toBeNull();

    const toolButton = Array.from(
      container.querySelectorAll<HTMLButtonElement>(".sb-verse-toolbar-action")
    ).find((button) => button.getAttribute("aria-label") === "Test Verse Tool");

    expect(toolButton).not.toBeUndefined();

    await act(async () => {
      toolButton!.click();
    });

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(readingState.selectedVerses.value).toHaveLength(0);
    expect(container.querySelector(".sb-verse-toolbar")).toBeNull();
  });
  it("keeps the verse selection and toolbar when a tool preserves selection", async () => {
    const onSelect = vi.fn();

    state.tools.registerVerseToolbarTool({
      id: "test-preserve-tool",
      priority: 10,
      title: "Test Preserve Tool",
      icon: () => <span>tool</span>,
      preserveSelection: true,
      onSelect,
    });

    const { readingState } = await selectFirstVerse();
    await renderToolbar();

    expect(readingState.selectedVerses.value).toHaveLength(1);
    expect(container.querySelector(".sb-verse-toolbar")).not.toBeNull();

    const toolButton = Array.from(
      container.querySelectorAll<HTMLButtonElement>(".sb-verse-toolbar-action")
    ).find(
      (button) => button.getAttribute("aria-label") === "Test Preserve Tool"
    );

    expect(toolButton).toBeDefined();

    await act(async () => {
      toolButton!.click();
    });

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(readingState.selectedVerses.value).toHaveLength(1);

    // preserveSelection means the selection and toolbar both remain.
    expect(container.querySelector(".sb-verse-toolbar")).not.toBeNull();
  });
  it("keeps the verse selection and toolbar when a verse tool action rejects", async () => {
    const onSelect = vi.fn().mockRejectedValue(new Error("Test action failed"));

    state.tools.registerVerseToolbarTool({
      id: "test-rejected-tool",
      priority: 10,
      title: "Test Rejected Tool",
      icon: () => <span>tool</span>,
      onSelect,
    });

    const { readingState } = await selectFirstVerse();
    await renderToolbar();

    expect(readingState.selectedVerses.value).toHaveLength(1);
    expect(container.querySelector(".sb-verse-toolbar")).not.toBeNull();

    const toolButton = Array.from(
      container.querySelectorAll<HTMLButtonElement>(".sb-verse-toolbar-action")
    ).find(
      (button) => button.getAttribute("aria-label") === "Test Rejected Tool"
    );

    expect(toolButton).not.toBeUndefined();

    await act(async () => {
      toolButton!.click();
    });

    expect(onSelect).toHaveBeenCalledTimes(1);

    // Failed actions must not clear the selection.
    expect(readingState.selectedVerses.value).toHaveLength(1);

    // Toolbar must stay open.
    expect(container.querySelector(".sb-verse-toolbar")).not.toBeNull();
  });
  it("copies the selected verses with their link from the share sheet, after the selection clears", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    (window.navigator as any).clipboard = { writeText };

    const { readingState } = await selectFirstVerse();
    await act(async () => {
      render(
        <TestHost state={state}>
          <BibleReaderToolbar state={state} />
          <ModalHost manager={state.modals} isMobile={state.app.isMobile} />
        </TestHost>,
        container
      );
    });

    const shareButton = Array.from(
      container.querySelectorAll<HTMLButtonElement>(".sb-verse-toolbar-action")
    ).find((button) => button.getAttribute("aria-label") === "Share");
    expect(shareButton).not.toBeUndefined();

    await act(async () => {
      shareButton!.click();
      await Promise.resolve();
    });

    expect(readingState.selectedVerses.value).toHaveLength(0);

    const copyAction = Array.from(
      document.querySelectorAll<HTMLButtonElement>(".sb-share-action")
    ).find(
      (button) =>
        button.querySelector(".sb-share-action-title")?.textContent ===
        "Copy verse"
    );
    expect(copyAction).not.toBeUndefined();

    await act(async () => {
      copyAction!.click();
      await Promise.resolve();
    });

    expect(writeText).toHaveBeenCalledWith(
      "Verse 1 (Genesis 1:1 AAB)\n\nhttp://localhost:3000/en/AAB/genesis/1?verse=1"
    );
    expect(state.app.currentToast.value?.message).toBe("Copied");
  });

  it("clears the verse selection after clicking Save", async () => {
    const { readingState } = await selectFirstVerse();
    await renderToolbar();

    expect(readingState.selectedVerses.value).toHaveLength(1);
    expect(container.querySelector(".sb-verse-toolbar")).not.toBeNull();

    const saveButton = container.querySelector<HTMLButtonElement>(
      ".sb-verse-toolbar-save-trigger"
    );
    expect(saveButton).not.toBeNull();
    await act(async () => {
      saveButton!.click();
    });
    expect(readingState.selectedVerses.value).toHaveLength(0);
    expect(container.querySelector(".sb-verse-toolbar")).toBeNull();
  });

  it("hides the verse toolbar while drafting a new note without clearing the selection", async () => {
    signIn();
    stubAnnotationRecords();

    const { readingState } = await selectFirstVerse();
    await renderToolbar();

    expect(readingState.selectedVerses.value).toHaveLength(1);
    expect(container.querySelector(".sb-verse-toolbar")).not.toBeNull();

    await act(async () => {
      await state.annotations.createNewAnnotation();
    });

    expect(state.annotations.isDraftingNewAnnotation.value).toBe(true);
    expect(state.annotations.editingAnnotation.value).not.toBeNull();

    // Drafting hides the toolbar but must preserve the selected verse.
    expect(readingState.selectedVerses.value).toHaveLength(1);
    expect(container.querySelector(".sb-verse-toolbar")).toBeNull();
  });

  it("restores the verse toolbar when a new note is cancelled", async () => {
    signIn();
    stubAnnotationRecords();

    const { readingState } = await selectFirstVerse();
    await renderToolbar();

    await act(async () => {
      await state.annotations.createNewAnnotation();
    });

    expect(state.annotations.isDraftingNewAnnotation.value).toBe(true);
    expect(readingState.selectedVerses.value).toHaveLength(1);
    expect(container.querySelector(".sb-verse-toolbar")).toBeNull();

    await act(async () => {
      state.annotations.cancelEditingAnnotation();
    });

    expect(state.annotations.isDraftingNewAnnotation.value).toBe(false);
    expect(state.annotations.editingAnnotation.value).toBeNull();

    // Cancelling leaves the selection intact, so the toolbar returns.
    expect(readingState.selectedVerses.value).toHaveLength(1);
    expect(container.querySelector(".sb-verse-toolbar")).not.toBeNull();
  });

  it("clears the verse selection after successfully saving a new note", async () => {
    signIn();
    stubAnnotationRecords();

    const { readingState } = await selectFirstVerse();
    await renderToolbar();

    await act(async () => {
      await state.annotations.createNewAnnotation();
    });

    expect(state.annotations.isDraftingNewAnnotation.value).toBe(true);
    expect(readingState.selectedVerses.value).toHaveLength(1);
    expect(container.querySelector(".sb-verse-toolbar")).toBeNull();

    await act(async () => {
      await state.annotations.saveEditingAnnotation();
    });

    expect(state.annotations.isDraftingNewAnnotation.value).toBe(false);
    expect(state.annotations.editingAnnotation.value).toBeNull();

    // A successful save clears the selection, so the toolbar stays hidden.
    expect(readingState.selectedVerses.value).toHaveLength(0);
    expect(container.querySelector(".sb-verse-toolbar")).toBeNull();
  });
  it("restores the verse toolbar when the annotation editor closes without saving or cancelling", async () => {
    signIn();
    stubAnnotationRecords();

    const { readingState } = await selectFirstVerse();
    await renderToolbar();

    await act(async () => {
      await state.annotations.createNewAnnotation();
    });

    expect(state.annotations.isDraftingNewAnnotation.value).toBe(true);
    expect(state.annotations.editingAnnotation.value).not.toBeNull();
    expect(readingState.selectedVerses.value).toHaveLength(1);
    expect(container.querySelector(".sb-verse-toolbar")).toBeNull();

    // Simulate the editor being closed externally, without invoking Cancel or Save.
    act(() => {
      state.discover.view.value = null;
    });

    expect(state.annotations.isDraftingNewAnnotation.value).toBe(false);
    expect(state.annotations.editingAnnotation.value).toBeNull();

    // Closing the editor must preserve the selection and restore the toolbar.
    expect(readingState.selectedVerses.value).toHaveLength(1);
    expect(container.querySelector(".sb-verse-toolbar")).not.toBeNull();
  });
  it("clears the verse selection after picking a dropdown item", async () => {
    // On the mobile sheet an extension tool lands in the drawer, whose menu
    // only mounts once the drawer is dragged open. The desktop row renders the
    // same menu inline.
    window.innerWidth = 1200;
    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });

    const onSelect = vi.fn();

    state.tools.registerVerseToolbarTool({
      id: "test-dropdown-tool",
      priority: 10,
      title: "Test Dropdown",
      icon: () => <span>tool</span>,
      getItems: () => [
        {
          id: "test-dropdown-item",
          title: "Test Item",
          icon: () => <span>item</span>,
          onSelect,
        },
      ],
    });

    const { readingState } = await selectFirstVerse();
    await renderToolbar();

    expect(readingState.selectedVerses.value).toHaveLength(1);

    const toolButton = Array.from(
      container.querySelectorAll<HTMLButtonElement>(".sb-verse-toolbar-action")
    ).find((button) => button.getAttribute("aria-label") === "Test Dropdown");

    expect(toolButton).toBeDefined();

    // First click opens the dropdown.
    await act(async () => {
      toolButton!.click();
    });

    // The dropdown may be portaled to document.body.
    const menuItem = await vi.waitFor(() => {
      const item = document.body.querySelector<HTMLButtonElement>(
        ".sb-tool-context-menu-item"
      );

      expect(item).not.toBeNull();
      return item!;
    });

    // Opening the dropdown should preserve the selection and toolbar.
    expect(readingState.selectedVerses.value).toHaveLength(1);
    expect(container.querySelector(".sb-verse-toolbar")).not.toBeNull();

    // Picking the item performs the action and clears the selection.
    await act(async () => {
      menuItem.click();
    });

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(readingState.selectedVerses.value).toHaveLength(0);
    expect(container.querySelector(".sb-verse-toolbar")).toBeNull();
  });
});

describe("BibleReaderToolbar mobile More menu", () => {
  let container: HTMLDivElement;
  let originalInnerWidth: number;

  beforeEach(() => {
    originalInnerWidth = window.innerWidth;
    // `viewportWidth` is seeded from `window.innerWidth` when the state is
    // created, so this has to be set before `createTestSeedBibleState`.
    window.innerWidth = MOBILE_VIEWPORT_WIDTH;
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    window.innerWidth = originalInnerWidth;
  });

  async function renderToolbar(): Promise<{
    state: SeedBibleState;
    moreButton: HTMLButtonElement;
  }> {
    const state = await createTestSeedBibleState();

    // `viewportWidth` seeds to match the server's UA-based guess (never
    // `window.innerWidth`) so a hydrate pass can't mismatch — see
    // `SeedBibleStateManager.tsx`. The real correction happens once, from a
    // post-mount effect that calls `applyViewport()`; the closest
    // equivalent here is the same `resize` dispatch the sibling describe
    // block above already uses.
    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });

    await act(async () => {
      render(
        <TestHost state={state}>
          <BibleReaderToolbar state={state} />
        </TestHost>,
        container
      );
    });

    const moreButton = container.querySelector<HTMLButtonElement>(
      ".sb-reader-toolbar-more-anchor button"
    );
    if (!moreButton) {
      throw new Error("The mobile More button did not render.");
    }
    return { state, moreButton };
  }

  const menu = () => container.querySelector(".sb-more-menu");

  async function openMenu(moreButton: HTMLButtonElement): Promise<void> {
    await act(async () => {
      moreButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(menu()).not.toBeNull();
  }

  it("closes when a tap lands outside the menu", async () => {
    const { moreButton } = await renderToolbar();
    await openMenu(moreButton);

    await act(async () => {
      document.body.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true })
      );
    });

    expect(menu()).toBeNull();
  });

  it("stays open while the tap is inside the menu", async () => {
    const { moreButton } = await renderToolbar();
    await openMenu(moreButton);

    const item = container.querySelector(".sb-more-menu-item");
    expect(item).not.toBeNull();

    await act(async () => {
      item!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    });

    // Menu items close the menu through their own click handler, not through the
    // outside-tap listener — so the pointerdown alone must leave it open.
    expect(menu()).not.toBeNull();
  });

  it("lets the dismissing tap through to whatever it landed on", async () => {
    const { moreButton } = await renderToolbar();
    await openMenu(moreButton);

    // Stands in for a verse or a top quick-toolbar button: the tap that closes
    // the menu must still reach its target and do its job.
    const outside = document.createElement("button");
    const onClick = vi.fn();
    outside.addEventListener("click", onClick);
    document.body.appendChild(outside);

    await act(async () => {
      outside.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      outside.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(menu()).toBeNull();
    expect(onClick).toHaveBeenCalledTimes(1);
    outside.remove();
  });

  it("closes on Escape and returns focus to the More button", async () => {
    const { moreButton } = await renderToolbar();
    moreButton.focus();
    await openMenu(moreButton);

    // A keyboard user tabs into the menu before deciding to back out, so focus
    // is inside the popover — which is about to be removed from the document.
    const item =
      container.querySelector<HTMLButtonElement>(".sb-more-menu-item");
    item!.focus();
    expect(document.activeElement).toBe(item);

    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
      );
    });

    expect(menu()).toBeNull();
    // Without this, focus is left on the removed popover and the next Tab press
    // restarts from the top of the document.
    expect(document.activeElement).toBe(moreButton);
  });

  it("does not include Share, which lives in the chapter header on mobile", async () => {
    const { moreButton } = await renderToolbar();
    await openMenu(moreButton);

    const labels = Array.from(
      container.querySelectorAll(".sb-more-menu-label")
    ).map((el) => el.textContent);

    expect(labels).not.toContain("Share");
  });

  it("lists extension tools below Tabs, nearest the More tab, in the default (non-chat-first) More menu", async () => {
    const { state, moreButton } = await renderToolbar();

    await act(async () => {
      state.tools.registerToolbarTool({
        id: "test-extension-tool",
        priority: 50,
        title: "Extension Tool",
        icon: () => <span>ext</span>,
        isVisible: () => true,
        onSelect: vi.fn(),
      });
    });

    await openMenu(moreButton);

    const labels = Array.from(
      container.querySelectorAll(".sb-more-menu-label")
    ).map((el) => el.textContent);

    // The menu opens upwards, and its DOM order is its on-screen order (top
    // to bottom), so the item nearest the More tab comes last.
    const extensionIndex = labels.indexOf("Extension Tool");
    const tabsIndex = labels.indexOf("Tabs");
    expect(extensionIndex).toBeGreaterThanOrEqual(0);
    expect(tabsIndex).toBeGreaterThanOrEqual(0);
    expect(tabsIndex).toBeLessThan(extensionIndex);
  });

  it("stops listening once the menu is closed", async () => {
    const { moreButton } = await renderToolbar();
    await openMenu(moreButton);

    // Close it the ordinary way, by tapping the button again.
    await act(async () => {
      moreButton.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true })
      );
      moreButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(menu()).toBeNull();

    // A later Escape must not be picked up by a listener that should have been
    // torn down — and must not reopen or otherwise disturb anything.
    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
      );
    });

    expect(menu()).toBeNull();
  });
});

describe("BibleReaderToolbar — desktop toolbar and More menu", () => {
  let container: HTMLDivElement;
  let originalInnerWidth: number;
  let originalInnerHeight: number;

  beforeEach(() => {
    originalInnerWidth = window.innerWidth;
    originalInnerHeight = window.innerHeight;
    window.innerWidth = 1200;
    window.innerHeight = 900;
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    window.innerWidth = originalInnerWidth;
    window.innerHeight = originalInnerHeight;
  });

  async function renderToolbar(): Promise<SeedBibleState> {
    const state = await createTestSeedBibleState();
    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(state.app.isMobile.value).toBe(false);

    // Stands in for the tool that used to sit beside Search before Search
    // and Discover became one button, so the bar still holds four tools and
    // one more sends the fourth into More.
    state.tools.registerToolbarTool({
      id: "extra-tool",
      priority: 120,
      title: "Extra Tool",
      icon: () => <span>extra</span>,
      isVisible: () => true,
      onSelect: vi.fn(),
    });

    await act(async () => {
      render(
        <TestHost state={state}>
          <BibleReaderToolbar state={state} />
        </TestHost>,
        container
      );
    });
    return state;
  }

  function registerExtensionTool(
    state: SeedBibleState,
    id: string,
    title: string,
    onSelect: () => void = vi.fn(),
    // Lower than every built-in tool, so priority alone would put it first.
    priority = 1
  ) {
    state.tools.registerToolbarTool({
      id,
      priority,
      title,
      icon: () => <span>{id}</span>,
      isVisible: () => true,
      onSelect,
    });
  }

  const barLabels = () =>
    Array.from(
      container.querySelectorAll(
        ".sb-reader-toolbar-labeled > .sb-reader-toolbar-item > .sb-reader-toolbar-button"
      )
    ).map((el) => el.getAttribute("aria-label"));

  const moreButton = () =>
    container.querySelector<HTMLButtonElement>(
      '.sb-reader-toolbar-labeled button[aria-label="More"]'
    );

  const menuLabels = () =>
    Array.from(container.querySelectorAll(".sb-more-menu-label")).map(
      (el) => el.textContent
    );

  async function openMenu(): Promise<void> {
    const button = moreButton();
    if (!button) throw new Error("The desktop More button did not render.");
    await act(async () => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(container.querySelector(".sb-more-menu")).not.toBeNull();
  }

  it("puts extension tools in the More menu instead of the toolbar", async () => {
    const state = await renderToolbar();

    await act(async () => {
      registerExtensionTool(state, "ext-one", "Extension One");
      registerExtensionTool(state, "ext-two", "Extension Two");
      registerExtensionTool(state, "ext-three", "Extension Three");
    });

    expect(barLabels()).not.toContain("Extension One");
    expect(barLabels()).not.toContain("Extension Two");
    expect(barLabels()).not.toContain("Extension Three");

    await openMenu();
    expect(menuLabels()).toEqual(
      expect.arrayContaining([
        "Extension One",
        "Extension Two",
        "Extension Three",
      ])
    );
  });

  it("leaves out the More button when there is nothing to put in it", async () => {
    const state = await renderToolbar();

    await act(async () => {
      state.tools.unregisterToolbarTool("extra-tool");
    });

    expect(moreButton()).toBeNull();
    expect(barLabels()).toEqual([
      "Previous Chapter",
      "Today",
      "Books",
      "Discover",
      "Next Chapter",
    ]);
  });

  it("runs a tool picked from the More menu and closes the menu", async () => {
    const state = await renderToolbar();
    const onSelect = vi.fn();
    await act(async () => {
      registerExtensionTool(state, "ext-one", "Extension One", onSelect);
    });

    await openMenu();
    const item = Array.from(
      container.querySelectorAll<HTMLButtonElement>(".sb-more-menu-item")
    ).find((el) => el.textContent?.includes("Extension One"));
    if (!item) throw new Error("The extension tool is missing from More.");

    await act(async () => {
      item.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(container.querySelector(".sb-more-menu")).toBeNull();
  });

  it("closes the More menu on Escape and returns focus to the More button", async () => {
    const state = await renderToolbar();
    await act(async () => {
      registerExtensionTool(state, "ext-one", "Extension One");
    });
    await openMenu();

    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
      );
    });

    expect(container.querySelector(".sb-more-menu")).toBeNull();
    expect(document.activeElement).toBe(moreButton());
  });

  it("closes the search panel when Today is opened, as the mobile Today tab does", async () => {
    const state = await renderToolbar();
    await act(async () => {
      state.today.close();
      state.sidebar.openSearchPanel();
    });
    expect(state.sidebar.isSearchPanelOpen.value).toBe(true);

    const today = container.querySelector<HTMLButtonElement>(
      '.sb-reader-toolbar-labeled button[aria-label="Today"]'
    );
    await act(async () => {
      today!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(state.today.isOpen.value).toBe(true);
    expect(state.sidebar.isSearchPanelOpen.value).toBe(false);
  });

  it("shows Chat's unread count on the More button while Chat is inside the closed menu", async () => {
    const state = await renderToolbar();
    await act(async () => {
      const chat = state.chats.createLocalSession();
      chat.appendMessage({ type: "text", text: "Hello" }, ["someone-else"]);
    });
    expect(state.chats.numberOfUnreadMessages.value).toBe(1);

    // Chat is in More, not on the bar, so the badge has to be on More.
    expect(barLabels()).not.toContain("Chat");
    expect(
      moreButton()!.querySelector(".sb-reader-toolbar-unread-indicator")
        ?.textContent
    ).toBe("1");

    // Once the menu is open, the Chat entry carries the badge instead.
    await openMenu();
    expect(
      moreButton()!.querySelector(".sb-reader-toolbar-unread-indicator")
    ).toBeNull();
    expect(
      container.querySelector(".sb-more-menu-unread-indicator")?.textContent
    ).toBe("1");
  });

  it("lists the items of a tool with a submenu in the More menu, and runs the one picked", async () => {
    const state = await renderToolbar();
    const onFirst = vi.fn();
    const onSecond = vi.fn();
    await act(async () => {
      state.tools.registerToolbarTool({
        id: "ext-menu",
        priority: 1,
        title: "Extension Menu",
        icon: () => <span>menu</span>,
        isVisible: () => true,
        getItems: () => [
          {
            id: "first",
            priority: 0,
            title: "First Item",
            icon: () => <span>1</span>,
            onSelect: onFirst,
          },
          {
            id: "second",
            priority: 1,
            title: "Second Item",
            icon: () => <span>2</span>,
            onSelect: onSecond,
          },
        ],
      });
    });

    await openMenu();
    expect(
      Array.from(container.querySelectorAll(".sb-more-menu-group-title")).map(
        (el) => el.textContent
      )
    ).toEqual(["Extension Menu"]);
    expect(menuLabels()).toEqual(
      expect.arrayContaining(["First Item", "Second Item"])
    );

    const second = Array.from(
      container.querySelectorAll<HTMLButtonElement>(".sb-more-menu-item")
    ).find((el) => el.textContent?.includes("Second Item"));
    await act(async () => {
      second!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onSecond).toHaveBeenCalledTimes(1);
    expect(onFirst).not.toHaveBeenCalled();
    expect(container.querySelector(".sb-more-menu")).toBeNull();
  });

  it("shows the fourth tool itself instead of More when only four fit", async () => {
    await renderToolbar();

    expect(moreButton()).toBeNull();
    expect(barLabels()).toEqual([
      "Previous Chapter",
      "Today",
      "Books",
      "Discover",
      "Extra Tool",
      "Next Chapter",
    ]);
  });

  it("swaps the fourth tool for More, holding it and the rest, when there are more than four", async () => {
    const state = await renderToolbar();

    await act(async () => {
      registerExtensionTool(state, "ext-one", "Extension One");
    });

    expect(barLabels()).toEqual([
      "Previous Chapter",
      "Today",
      "Books",
      "Discover",
      "More",
      "Next Chapter",
    ]);
    await openMenu();
    expect(menuLabels()).toEqual(
      expect.arrayContaining(["Extra Tool", "Extension One"])
    );
  });

  it("shows Chat's unread count on the Chat button when Chat fits on the bar", async () => {
    const state = await renderToolbar();
    await act(async () => {
      state.tools.unregisterToolbarTool("extra-tool");
      const chat = state.chats.createLocalSession();
      chat.appendMessage({ type: "text", text: "Hello" }, ["someone-else"]);
    });

    expect(moreButton()).toBeNull();
    expect(barLabels()).toContain("Chat");
    const chatButton = container.querySelector(
      '.sb-reader-toolbar-labeled button[aria-label="Chat"]'
    );
    expect(
      chatButton?.querySelector(".sb-reader-toolbar-unread-indicator")
        ?.textContent
    ).toBe("1");
  });

  it("does not reopen a tool's dropdown by itself after the tool moves into More and back", async () => {
    const state = await renderToolbar();
    await act(async () => {
      state.tools.unregisterToolbarTool("extra-tool");
      state.tools.registerToolbarTool({
        id: "ext-menu",
        priority: 1,
        title: "Extension Menu",
        icon: () => <span>menu</span>,
        isVisible: () => true,
        getItems: () => [
          {
            id: "first",
            priority: 0,
            title: "First Item",
            icon: () => <span>1</span>,
            onSelect: vi.fn(),
          },
        ],
      });
    });
    const menuTool = container.querySelector<HTMLButtonElement>(
      '.sb-reader-toolbar-labeled [data-tool-id="ext-menu"]'
    );
    if (!menuTool) throw new Error("The extension tool is not on the bar.");
    await act(async () => {
      menuTool.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(container.querySelector(".sb-tool-context-menu")).not.toBeNull();

    await act(async () => {
      registerExtensionTool(state, "ext-one", "Extension One");
    });
    expect(barLabels()).not.toContain("Extension Menu");

    await act(async () => {
      state.tools.unregisterToolbarTool("ext-one");
    });
    expect(barLabels()).toContain("Extension Menu");
    expect(container.querySelector(".sb-tool-context-menu")).toBeNull();
  });

  it("does not reopen the More menu by itself after its tools fit on the bar again", async () => {
    const state = await renderToolbar();
    await act(async () => {
      registerExtensionTool(state, "ext-one", "Extension One");
    });
    await openMenu();

    await act(async () => {
      state.tools.unregisterToolbarTool("ext-one");
    });
    expect(moreButton()).toBeNull();

    await act(async () => {
      registerExtensionTool(state, "ext-one", "Extension One");
    });
    expect(moreButton()).not.toBeNull();
    expect(container.querySelector(".sb-more-menu")).toBeNull();
  });

  it("moves focus into the More menu and between its items with the arrow keys", async () => {
    // jsdom has no layout, so every element's `offsetParent` is null, which
    // the keyboard-nav helper reads as "hidden". Give it a parent to find.
    const offsetParent = vi
      .spyOn(HTMLElement.prototype, "offsetParent", "get")
      .mockImplementation(function (this: HTMLElement) {
        return this.parentElement;
      });
    try {
      const state = await renderToolbar();
      await act(async () => {
        registerExtensionTool(state, "ext-one", "Extension One");
      });
      await openMenu();

      const items = Array.from(
        container.querySelectorAll<HTMLButtonElement>(".sb-more-menu-item")
      );
      // The item nearest the More button (the last one) gets focus first.
      expect(document.activeElement).toBe(items[items.length - 1]);

      await act(async () => {
        document.activeElement!.dispatchEvent(
          new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true })
        );
      });
      expect(document.activeElement).toBe(items[items.length - 2]);
    } finally {
      offsetParent.mockRestore();
    }
  });

  it("opens the Today screen from the Today button", async () => {
    const state = await renderToolbar();
    await act(async () => {
      state.today.close();
    });

    const today = container.querySelector<HTMLButtonElement>(
      '.sb-reader-toolbar-labeled button[aria-label="Today"]'
    );
    if (!today) throw new Error("The desktop Today button did not render.");
    await act(async () => {
      today.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(state.today.isOpen.value).toBe(true);
  });

  it("closes the Today screen when the Today button is pressed again", async () => {
    const state = await renderToolbar();
    await act(async () => {
      state.today.close();
    });
    const today = container.querySelector<HTMLButtonElement>(
      '.sb-reader-toolbar-labeled button[aria-label="Today"]'
    );
    if (!today) throw new Error("The desktop Today button did not render.");
    const press = async () => {
      await act(async () => {
        today.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
    };

    await press();
    expect(state.today.isOpen.value).toBe(true);

    await press();
    expect(state.today.isOpen.value).toBe(false);
    expect(
      state.panes.panes.value.some((pane) => pane.id === TODAY_PANE_ID)
    ).toBe(false);
  });

  it("opens the Discover popup from the Discover button, and closes it when pressed again", async () => {
    const state = await renderToolbar();
    const search = container.querySelector<HTMLButtonElement>(
      '.sb-reader-toolbar-labeled button[aria-label="Discover"]'
    );
    if (!search) throw new Error("The desktop Discover button did not render.");
    const press = async () => {
      await act(async () => {
        search.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
    };

    await press();
    expect(state.sidebar.isSearchPanelOpen.value).toBe(true);

    await press();
    expect(state.sidebar.isSearchPanelOpen.value).toBe(false);
  });

  // Only the Discover button toggles; a tool asking for search to be open
  // must not close it.
  it("leaves search open when another tool asks to open it", async () => {
    const state = await renderToolbar();
    await act(async () => {
      state.tools.registerToolbarTool({
        id: "find-it",
        priority: 1,
        title: "Find it",
        icon: () => <span>find-it</span>,
        isVisible: () => true,
        onSelect: (context) => context.openSearch(),
      });
      state.sidebar.openSearchPanel();
    });

    await openMenu();
    const item = Array.from(
      container.querySelectorAll<HTMLButtonElement>(".sb-more-menu-item")
    ).find((el) => el.textContent?.includes("Find it"));
    if (!item) throw new Error("The tool is missing from More.");
    await act(async () => {
      item.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(state.sidebar.isSearchPanelOpen.value).toBe(true);
  });
});

describe("BibleReaderToolbar — mobile Bible tab", () => {
  let container: HTMLDivElement;
  let originalInnerWidth: number;

  beforeEach(() => {
    originalInnerWidth = window.innerWidth;
    window.innerWidth = MOBILE_VIEWPORT_WIDTH;
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    window.innerWidth = originalInnerWidth;
  });

  async function renderToolbar(): Promise<{
    state: SeedBibleState;
    bibleButton: HTMLButtonElement;
  }> {
    const state = await createTestSeedBibleState();

    // `viewportWidth` seeds from the server's UA-based guess, never
    // `window.innerWidth`, so it has to be corrected the same way the real
    // post-mount effect does — see `SeedBibleStateManager.tsx`.
    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });

    await act(async () => {
      render(
        <TestHost state={state}>
          <BibleReaderToolbar state={state} />
        </TestHost>,
        container
      );
    });

    const bibleButton = Array.from(
      container.querySelectorAll<HTMLButtonElement>(
        ".sb-reader-toolbar-mobile-tab-button"
      )
    ).find((button) => button.getAttribute("aria-label") === "Bible");
    if (!bibleButton) {
      throw new Error("The mobile Bible tab did not render.");
    }
    return { state, bibleButton };
  }

  async function tap(button: HTMLButtonElement): Promise<void> {
    await act(async () => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  }

  it("opens the book selector when the Bible text is already showing", async () => {
    const { state, bibleButton } = await renderToolbar();
    expect(state.selector.isOpen.value).toBe(false);

    await tap(bibleButton);

    await waitFor(() => state.selector.isOpen.value === true);
  });

  it("shows the Bible text instead of the selector when another screen covers the reader", async () => {
    const { state, bibleButton } = await renderToolbar();

    await act(async () => {
      state.app.openDiscoverSearch();
    });
    expect(state.app.isDiscoverOpen.value).toBe(true);

    await tap(bibleButton);

    expect(state.app.isDiscoverOpen.value).toBe(false);
    expect(state.selector.isOpen.value).toBe(false);
  });
});

/**
 * Height jsdom reports for the sheet's overflow row. jsdom does no layout, so
 * every element measures 0 and the sheet would believe it has nothing to reveal.
 */
const OVERFLOW_HEIGHT = 120;

describe("BibleReaderToolbar — mobile verse sheet drag", () => {
  let container: HTMLDivElement;
  let state: SeedBibleState;
  let readingState: BibleReadingState;
  let originalScrollHeight: PropertyDescriptor | undefined;
  let originalOffsetHeight: PropertyDescriptor | undefined;
  // The overflow row's content height. jsdom does no layout, so tests set
  // this and the scrollHeight mock below reports it. 120 fits on screen;
  // individual tests raise it to stand in for a long note.
  let overflowContentHeight = 120;
  // Height of the drawer's pinned actions. 0 matches jsdom (unmeasured),
  // which leaves the row pinned. Tests raise it for a bar that can't fit.
  let pinnedRowHeight = 0;

  beforeEach(async () => {
    // Mobile viewport, so the verse toolbar renders as the bottom sheet.
    window.innerWidth = 400;
    window.innerHeight = 800;
    overflowContentHeight = OVERFLOW_HEIGHT;
    pinnedRowHeight = 0;

    originalScrollHeight = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "scrollHeight"
    );
    Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList.contains("sb-verse-toolbar-overflow-row")
          ? overflowContentHeight
          : 0;
      },
    });

    originalOffsetHeight = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "offsetHeight"
    );
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList.contains("sb-verse-toolbar-overflow-pinned")
          ? pinnedRowHeight
          : 0;
      },
    });

    container = document.createElement("div");
    document.body.appendChild(container);

    state = await createTestSeedBibleState({
      responses: createPrivateEndpointResponses(),
    });

    // The default collapsed row is highlight, save, note, and share, leaving
    // the drawer empty. The two extra tools stand in for extension actions
    // that land there.
    for (const id of ["test-extra-one", "test-extra-two"]) {
      state.tools.registerVerseToolbarTool({
        id,
        priority: 500,
        title: id,
        icon: () => <span className="material-symbols-outlined">star</span>,
        onSelect: () => {},
      });
    }

    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    // Settings changed by a test (e.g. turning highlight colors off) persist
    // to the device's saved config and would otherwise reach later suites.
    localStorage.clear();
    if (originalScrollHeight) {
      Object.defineProperty(
        HTMLElement.prototype,
        "scrollHeight",
        originalScrollHeight
      );
    }
    if (originalOffsetHeight) {
      Object.defineProperty(
        HTMLElement.prototype,
        "offsetHeight",
        originalOffsetHeight
      );
    }
  });

  async function renderSheet(options?: { desktop?: boolean }) {
    readingState = state.app.currentReadingState.value!.tab.readingState;
    const chapter = readingState.chapterData.value!;
    const firstVerse = chapter.chapter.content.find(
      (entry): entry is ChapterVerse =>
        !!entry &&
        typeof entry === "object" &&
        (entry as { type?: string }).type === "verse"
    )!;

    await act(async () => {
      readingState.selectVerse(
        {
          bookId: chapter.book.id,
          chapterNumber: chapter.chapter.number,
          verse: firstVerse,
          translationId: chapter.translation.id,
        },
        10,
        10
      );
    });

    await act(async () => {
      render(
        <TestHost state={state}>
          <BibleReaderToolbar state={state} />
        </TestHost>,
        container
      );
    });

    const handle = container.querySelector<HTMLElement>(
      ".sb-bottom-sheet-handle-area"
    );
    if (!options?.desktop && !handle) {
      throw new Error("The verse sheet handle did not render.");
    }
    return handle!;
  }

  const sheet = () =>
    container.querySelector<HTMLElement>(".sb-verse-toolbar-mobile");
  const overflow = () =>
    container.querySelector<HTMLElement>(".sb-verse-toolbar-overflow");
  const hint = () =>
    container.querySelector<HTMLElement>(".sb-verse-toolbar-swipe-hint");

  async function press(handle: HTMLElement, clientY: number) {
    await act(async () => {
      handle.dispatchEvent(
        new window.PointerEvent("pointerdown", {
          pointerId: 1,
          clientY,
          bubbles: true,
          cancelable: true,
        })
      );
    });
  }

  async function moveTo(handle: HTMLElement, clientY: number) {
    await act(async () => {
      handle.dispatchEvent(
        new window.PointerEvent("pointermove", {
          pointerId: 1,
          clientY,
          bubbles: true,
        })
      );
    });
  }

  async function release(handle: HTMLElement, clientY: number) {
    await act(async () => {
      handle.dispatchEvent(
        new window.PointerEvent("pointerup", {
          pointerId: 1,
          clientY,
          bubbles: true,
        })
      );
    });
  }

  const saveTrigger = () =>
    container.querySelector<HTMLButtonElement>(
      ".sb-verse-toolbar-save-trigger"
    );

  it("never announces the save action as a toggle", async () => {
    await renderSheet();

    // Pressing it always opens the folder picker; it never removes a save. An
    // aria-pressed state would announce a toggle that isn't there, and would
    // disagree with the reader star and the tab-row button, which both dropped
    // it for the same reason.
    expect(saveTrigger()).not.toBeNull();
    expect(saveTrigger()!.getAttribute("aria-pressed")).toBeNull();
    expect(saveTrigger()!.getAttribute("aria-label")).toBe("Save");
  });

  it("says the verses are already saved in its label, not a pressed state", async () => {
    vi.spyOn(state.saves, "getSaveForLocation").mockReturnValue({
      id: "save-1",
      translationId: "BSB",
      bookId: "GEN",
      chapterNumber: 1,
      createdAt: 1,
      categories: ["My Saves"],
    });

    await renderSheet();

    expect(saveTrigger()!.getAttribute("aria-label")).toBe("Edit save");
    expect(saveTrigger()!.getAttribute("aria-pressed")).toBeNull();
  });

  // A dashed star means "not saved yet", the same as the reader's empty
  // bookmark and save buttons.
  const starDashes = () =>
    saveTrigger()!.querySelector("svg")!.getAttribute("stroke-dasharray");

  it("dashes its star while the verses aren't saved", async () => {
    await renderSheet();
    expect(starDashes()).not.toBeNull();
  });

  it("draws a solid star once the verses are saved", async () => {
    vi.spyOn(state.saves, "getSaveForLocation").mockReturnValue({
      id: "save-1",
      translationId: "BSB",
      bookId: "GEN",
      chapterNumber: 1,
      createdAt: 1,
      categories: ["My Saves"],
    });
    await renderSheet();
    expect(starDashes()).toBeNull();
  });

  it("hides the swipe hint once the extra actions are gone", async () => {
    // Once Share and the two extra tools are gone, what's left (save, note,
    // copy) fits on one row.
    state.settings.setSelectionUI({ showHighlightColors: false });
    await renderSheet();
    expect(hint()?.textContent).toContain("Swipe up to see more");

    await act(async () => {
      state.tools.unregisterVerseToolbarTool("test-extra-one");
      state.tools.unregisterVerseToolbarTool("test-extra-two");
      state.tools.unregisterVerseToolbarTool("share-verse");
    });

    expect(overflow()).toBeNull();
    expect(hint()).toBeNull();
  });

  it("starts collapsed, with the swipe hint in place of a More button", async () => {
    await renderSheet();

    expect(overflow()?.style.height).toBe("0px");
    expect(hint()).not.toBeNull();
    expect(hint()?.textContent).toContain("Swipe up to see more");
    // The card that used to carry this job is gone — the hint replaced it.
    expect(container.querySelector(".sb-verse-toolbar-more-toggle")).toBeNull();
  });

  const alwaysVisibleLabels = () =>
    [
      ...container.querySelectorAll(
        ".sb-verse-toolbar-cards > .sb-verse-toolbar-action-item .sb-verse-toolbar-action-label"
      ),
    ].map((el) => el.textContent);

  const pinnedLabels = () =>
    [
      ...container.querySelectorAll(
        ".sb-verse-toolbar-overflow-pinned .sb-verse-toolbar-action-label"
      ),
    ].map((el) => el.textContent);

  it("keeps Highlight, Save, Note, and Share on the collapsed row ahead of higher-priority extension tools", async () => {
    state.tools.registerVerseToolbarTool({
      id: "compare-verses",
      priority: 250,
      title: "Compare",
      icon: () => <span className="material-symbols-outlined">compare</span>,
      onSelect: () => {},
    });
    // Sorts before Note and Share by priority, as Ask AI does.
    state.tools.registerVerseToolbarTool({
      id: "test-ask-ai",
      priority: 80,
      title: "Ask AI",
      icon: () => <span className="material-symbols-outlined">star</span>,
      onSelect: () => {},
    });
    const handle = await renderSheet();

    const collapsedRow = ["Highlight", "Save", "Note", "Share"];
    const drawer = ["Compare", "Ask AI", "test-extra-one", "test-extra-two"];
    expect(alwaysVisibleLabels()).toEqual(collapsedRow);

    // In the drawer, but clipped shut until it opens.
    expect(pinnedLabels()).toEqual(drawer);
    expect(overflow()?.className).toContain("sb-verse-toolbar-overflow-closed");

    await press(handle, 500);
    await release(handle, 500);

    expect(overflow()?.className).not.toContain(
      "sb-verse-toolbar-overflow-closed"
    );
    expect(alwaysVisibleLabels()).toEqual(collapsedRow);
    expect(pinnedLabels()).toEqual(drawer);
  });

  it("starts the drawer with the extension tools when Compare is not installed", async () => {
    await renderSheet();

    expect(pinnedLabels()).toEqual(["test-extra-one", "test-extra-two"]);
  });

  it("keeps the drawer's actions pinned when the note still has room below them", async () => {
    overflowContentHeight = 2400;
    pinnedRowHeight = 80;
    const handle = await renderSheet();

    await press(handle, 400);
    await release(handle, 400);

    expect(
      container.querySelector(".sb-verse-toolbar-overflow-pinned")?.className
    ).not.toContain("sb-verse-toolbar-overflow-pinned-inline");
    expect(
      overflow()?.style.getPropertyValue("--sb-verse-sheet-pinned-offset")
    ).toBe("80px");
  });

  it("scrolls the drawer's actions when they are taller than the open drawer", async () => {
    overflowContentHeight = 2400;
    pinnedRowHeight = window.innerHeight;
    const handle = await renderSheet();

    await press(handle, 400);
    await release(handle, 400);

    expect(
      container.querySelector(".sb-verse-toolbar-overflow-pinned")?.className
    ).toContain("sb-verse-toolbar-overflow-pinned-inline");
    // A jump to a note must not clear a bar that is no longer covering the top.
    expect(
      overflow()?.style.getPropertyValue("--sb-verse-sheet-pinned-offset")
    ).toBe("0px");
  });

  it("scrolls the pinned actions when they would leave no room to grab the note", async () => {
    overflowContentHeight = 2400;
    // The open drawer is the viewport minus the unmeasured chrome (200) and
    // the 8px gap above the sheet. This bar fits in that cap but leaves less
    // than a 48px grab below it.
    const maxReveal = window.innerHeight - 200 - 8;
    pinnedRowHeight = maxReveal - 47;
    const handle = await renderSheet();

    await press(handle, 400);
    await release(handle, 400);

    expect(
      container.querySelector(".sb-verse-toolbar-overflow-pinned")?.className
    ).toContain("sb-verse-toolbar-overflow-pinned-inline");
  });

  it("opens a drawer shorter than the snap distance only when the drag reaches its end", async () => {
    overflowContentHeight = 40;
    const handle = await renderSheet();

    await press(handle, 500);
    await moveTo(handle, 500 - 39);
    await release(handle, 500 - 39);

    expect(overflow()?.style.height).toBe("0px");

    await press(handle, 500);
    await moveTo(handle, 500 - 40);
    await release(handle, 500 - 40);

    expect(overflow()?.style.height).toBe("40px");
  });

  it("returns the note to the top when the drawer closes or the verse changes", async () => {
    const handle = await renderSheet();

    await press(handle, 500);
    await release(handle, 500);

    const scroller = overflow()!;
    let scrollTop = 0;
    Object.defineProperty(scroller, "scrollTop", {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = value;
      },
    });
    scrollTop = 180;

    await press(handle, 500);
    await release(handle, 500);

    expect(scrollTop).toBe(0);

    await press(handle, 500);
    await release(handle, 500);
    scrollTop = 180;

    const chapter = readingState.chapterData.value!;
    const secondVerse = chapter.chapter.content.filter(
      (entry): entry is ChapterVerse =>
        !!entry &&
        typeof entry === "object" &&
        (entry as { type?: string }).type === "verse"
    )[1];
    if (!secondVerse) throw new Error("The chapter has no second verse.");

    await act(async () => {
      readingState.selectVerse(
        {
          bookId: chapter.book.id,
          chapterNumber: chapter.chapter.number,
          verse: secondVerse,
          translationId: chapter.translation.id,
        },
        12,
        12
      );
    });

    expect(scrollTop).toBe(0);
    expect(overflow()?.style.height).not.toBe("0px");
  });

  it("expands the sheet when the swipe-up hint is tapped", async () => {
    await renderSheet();
    const hintEl = hint()!;

    expect(overflow()?.style.height).toBe("0px");

    await press(hintEl, 500);
    await release(hintEl, 500);

    expect(overflow()?.style.height).toBe(`${OVERFLOW_HEIGHT}px`);
    // Collapsed in place rather than unmounted, so the sheet doesn't lose its
    // height all at once and drop before the overflow row grows back past it.
    expect(hint()?.style.gridTemplateRows).toBe("0fr");
    expect(hint()?.className).toContain("sb-verse-toolbar-swipe-hint-closed");
  });

  it("shrinks the swipe-up hint in step with the drawer opening", async () => {
    const handle = await renderSheet();

    expect(hint()?.style.gridTemplateRows).toBe("1fr");

    await press(handle, 500);
    await moveTo(handle, 500 - OVERFLOW_HEIGHT / 4);

    expect(hint()?.style.gridTemplateRows).toBe("0.75fr");
    expect(hint()?.className).not.toContain(
      "sb-verse-toolbar-swipe-hint-closed"
    );
  });

  it("opens the drawer by the distance the finger has travelled when dragging the swipe-up hint", async () => {
    await renderSheet();
    const hintEl = hint()!;

    await press(hintEl, 500);
    await moveTo(hintEl, 460);

    // Same drag-tracks-the-finger behavior as the handle itself.
    expect(overflow()?.style.height).toBe("40px");
    expect(sheet()?.className).toContain("sb-verse-sheet-dragging");

    await moveTo(hintEl, 420);
    expect(overflow()?.style.height).toBe("80px");

    await release(hintEl, 420);
    expect(overflow()?.style.height).toBe(`${OVERFLOW_HEIGHT}px`);
  });

  it("expands the sheet when dragged from the panel background, not just the handle", async () => {
    await renderSheet();
    // The panel element itself, rather than the handle or the swipe hint —
    // stands in for a finger landing on empty space in the sheet.
    const panel = sheet()!;

    await press(panel, 500);
    await moveTo(panel, 460);

    expect(overflow()?.style.height).toBe("40px");
    expect(sheet()?.className).toContain("sb-verse-sheet-dragging");

    // Past the fixed snap distance, so releasing settles it fully open.
    await moveTo(panel, 400);
    await release(panel, 400);
    expect(overflow()?.style.height).toBe(`${OVERFLOW_HEIGHT}px`);
  });

  it("does not start the sheet drag when pressing down on a toolbar button", async () => {
    await renderSheet();
    const closeButton = container.querySelector<HTMLElement>(
      ".sb-bottom-sheet-close"
    );
    if (!closeButton) throw new Error("The close button did not render.");

    await press(closeButton, 500);
    await moveTo(closeButton, 460);

    expect(overflow()?.style.height).toBe("0px");
    expect(sheet()?.className).not.toContain("sb-verse-sheet-dragging");
  });

  it("keeps the closed drawer's actions out of the tab order", async () => {
    const handle = await renderSheet();

    // Clipped-but-focusable would let a keyboard land on invisible buttons.
    expect(overflow()?.className).toContain("sb-verse-toolbar-overflow-closed");

    await press(handle, 500);
    await moveTo(handle, 480);

    expect(overflow()?.className).not.toContain(
      "sb-verse-toolbar-overflow-closed"
    );
  });

  it("opens the drawer by the distance the finger has travelled", async () => {
    const handle = await renderSheet();

    await press(handle, 500);
    await moveTo(handle, 460);

    // The point of the rework: the drawer moves with the finger instead of
    // waiting for a threshold and jumping open.
    expect(overflow()?.style.height).toBe("40px");
    expect(sheet()?.className).toContain("sb-verse-sheet-dragging");

    await moveTo(handle, 420);
    expect(overflow()?.style.height).toBe("80px");
  });

  it("never opens the drawer further than its content", async () => {
    const handle = await renderSheet();

    await press(handle, 500);
    await moveTo(handle, 100);

    expect(overflow()?.style.height).toBe(`${OVERFLOW_HEIGHT}px`);
  });

  it("follows the finger back down again mid-drag", async () => {
    const handle = await renderSheet();

    await press(handle, 500);
    await moveTo(handle, 400);
    expect(overflow()?.style.height).toBe("100px");

    await moveTo(handle, 480);
    expect(overflow()?.style.height).toBe("20px");
  });

  it("settles open when released after a short fixed drag", async () => {
    const handle = await renderSheet();

    await press(handle, 500);
    await moveTo(handle, 500 - 50);
    await release(handle, 500 - 50);

    expect(overflow()?.style.height).toBe(`${OVERFLOW_HEIGHT}px`);
    expect(sheet()?.className).not.toContain("sb-verse-sheet-dragging");
    // Nothing left to reveal, so the hint is collapsed out of the way.
    expect(hint()?.style.gridTemplateRows).toBe("0fr");
    expect(hint()?.className).toContain("sb-verse-toolbar-swipe-hint-closed");
  });

  it("falls back closed when released short of that drag", async () => {
    const handle = await renderSheet();

    await press(handle, 500);
    await moveTo(handle, 500 - 49);
    await release(handle, 500 - 49);

    expect(overflow()?.style.height).toBe("0px");
    expect(hint()?.style.gridTemplateRows).toBe("1fr");
  });

  it("closes an open drawer when dragged back down", async () => {
    const handle = await renderSheet();

    // Open it first.
    await press(handle, 500);
    await moveTo(handle, 300);
    await release(handle, 300);
    expect(overflow()?.style.height).toBe(`${OVERFLOW_HEIGHT}px`);

    // Then drag most of the way back down.
    await press(handle, 300);
    await moveTo(handle, 300 + OVERFLOW_HEIGHT);
    expect(overflow()?.style.height).toBe("0px");
    await release(handle, 300 + OVERFLOW_HEIGHT);

    expect(overflow()?.style.height).toBe("0px");
  });

  it("continues straight into the dismiss slide when a single drag from expanded closes the drawer and keeps going", async () => {
    const handle = await renderSheet();

    // Open it first.
    await press(handle, 500);
    await moveTo(handle, 300);
    await release(handle, 300);
    expect(overflow()?.style.height).toBe(`${OVERFLOW_HEIGHT}px`);

    // One continuous drag: closes the drawer, then keeps going and starts
    // sliding the sheet itself away — no release/re-press in between.
    await press(handle, 300);
    await moveTo(handle, 300 + OVERFLOW_HEIGHT + 40);

    expect(overflow()?.style.height).toBe("0px");
    expect(sheet()?.style.transform).toBe("translateY(40px)");

    await release(handle, 300 + OVERFLOW_HEIGHT + 40);
  });

  it("dismisses the selection from one continuous drag starting expanded", async () => {
    const handle = await renderSheet();

    await press(handle, 500);
    await moveTo(handle, 300);
    await release(handle, 300);
    expect(overflow()?.style.height).toBe(`${OVERFLOW_HEIGHT}px`);

    await press(handle, 300);
    await moveTo(handle, 300 + OVERFLOW_HEIGHT + 100);
    await release(handle, 300 + OVERFLOW_HEIGHT + 100);

    expect(readingState.selectedVerses.value).toHaveLength(0);
  });

  it("toggles on a tap that barely moves", async () => {
    const handle = await renderSheet();

    await press(handle, 500);
    await moveTo(handle, 498);
    await release(handle, 498);

    expect(overflow()?.style.height).toBe(`${OVERFLOW_HEIGHT}px`);

    await press(handle, 500);
    await release(handle, 500);

    expect(overflow()?.style.height).toBe("0px");
  });

  it("slides the whole sheet down when dragged down while collapsed", async () => {
    const handle = await renderSheet();

    await press(handle, 500);
    await moveTo(handle, 540);

    // Nothing to close, so the gesture becomes a dismiss and the sheet itself
    // follows the finger.
    expect(sheet()?.style.transform).toBe("translateY(40px)");
    expect(overflow()?.style.height).toBe("0px");
  });

  it("dismisses the selection when the sheet is dragged far enough down", async () => {
    const handle = await renderSheet();

    await press(handle, 500);
    await moveTo(handle, 600);
    await release(handle, 600);

    expect(readingState.selectedVerses.value).toHaveLength(0);
  });

  it("slides the sheet out before ✕ clears the selection", async () => {
    await renderSheet();
    // The stylesheet sets this outside reduced motion; tests don't load it.
    sheet()!.style.setProperty("--sb-bottom-sheet-exit-duration", "200ms");

    await act(async () => {
      container
        .querySelector<HTMLButtonElement>(".sb-bottom-sheet-close")!
        .click();
    });

    expect(sheet()?.style.transform).toBe("translateY(100%)");
    expect(readingState.selectedVerses.value).toHaveLength(1);

    await act(async () => {
      const slid = new Event("transitionend", { bubbles: true });
      Object.defineProperty(slid, "propertyName", { value: "transform" });
      sheet()!.dispatchEvent(slid);
    });

    expect(readingState.selectedVerses.value).toHaveLength(0);
  });

  it("keeps a verse picked while the sheet slides out", async () => {
    await renderSheet();
    sheet()!.style.setProperty("--sb-bottom-sheet-exit-duration", "200ms");
    const chapter = readingState.chapterData.value!;
    // renderSheet selected the first verse; pick the second mid-slide.
    const second = chapter.chapter.content.filter(
      (entry): entry is ChapterVerse =>
        !!entry &&
        typeof entry === "object" &&
        (entry as { type?: string }).type === "verse"
    )[1]!;

    await act(async () => {
      container
        .querySelector<HTMLButtonElement>(".sb-bottom-sheet-close")!
        .click();
    });
    // The chapter stays tappable during the slide.
    await act(async () => {
      readingState.selectVerse(
        {
          bookId: chapter.book.id,
          chapterNumber: chapter.chapter.number,
          verse: second,
          translationId: chapter.translation.id,
        },
        10,
        10
      );
    });
    await act(async () => {
      const slid = new Event("transitionend", { bubbles: true });
      Object.defineProperty(slid, "propertyName", { value: "transform" });
      sheet()!.dispatchEvent(slid);
    });

    expect(
      readingState.selectedVerses.value.map((v) => v.verse.number)
    ).toEqual([second.number]);
    // Back up, showing the verse just picked.
    expect(sheet()!.classList).not.toContain("sb-bottom-sheet-closing");
  });

  it("springs back and keeps the selection when the drag stops short", async () => {
    const handle = await renderSheet();

    await press(handle, 500);
    await moveTo(handle, 530);
    await release(handle, 530);

    expect(readingState.selectedVerses.value).toHaveLength(1);
    expect(sheet()?.style.transform).toBe("");
    expect(overflow()?.style.height).toBe("0px");
  });

  it("restores the starting state when the gesture is cancelled", async () => {
    const handle = await renderSheet();

    await press(handle, 500);
    await moveTo(handle, 380);
    expect(overflow()?.style.height).toBe(`${OVERFLOW_HEIGHT}px`);

    await act(async () => {
      handle.dispatchEvent(
        new window.PointerEvent("pointercancel", {
          pointerId: 1,
          bubbles: true,
        })
      );
    });

    expect(overflow()?.style.height).toBe("0px");
    expect(readingState.selectedVerses.value).toHaveLength(1);
  });

  it("backs out of the highlight colors on Escape before clearing the selection", async () => {
    await renderSheet();
    const highlight = Array.from(
      sheet()!.querySelectorAll<HTMLButtonElement>("button")
    ).find((button) => button.textContent?.includes("Highlight"));
    if (!highlight) throw new Error("The Highlight card did not render.");
    await act(async () => {
      highlight.click();
    });
    const cornerButton = () =>
      container.querySelector<HTMLButtonElement>(".sb-bottom-sheet-close")!;
    expect(cornerButton().getAttribute("aria-label")).toBe("Back");
    // Points the other way in right-to-left languages.
    expect(cornerButton().querySelector(".rtl-mirror")?.textContent).toBe(
      "arrow_back"
    );

    const pressEscape = async () => {
      await act(async () => {
        (document.activeElement ?? document.body).dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Escape",
            bubbles: true,
            cancelable: true,
          })
        );
      });
    };

    // Escape on Back does what clicking it does: back to the actions.
    cornerButton().focus();
    await pressEscape();
    expect(readingState.selectedVerses.value).toHaveLength(1);
    expect(cornerButton().getAttribute("aria-label")).toBe("Close");

    // From the actions, Escape closes the sheet.
    cornerButton().focus();
    await pressEscape();
    expect(readingState.selectedVerses.value).toHaveLength(0);
  });

  it("exposes the handle to keyboards, which have no gesture available", async () => {
    const handle = await renderSheet();

    expect(handle.getAttribute("role")).toBe("button");
    expect(handle.getAttribute("aria-expanded")).toBe("false");
    expect(handle.tabIndex).toBe(0);

    await act(async () => {
      handle.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
      );
    });

    expect(overflow()?.style.height).toBe(`${OVERFLOW_HEIGHT}px`);
    expect(handle.getAttribute("aria-expanded")).toBe("true");

    await act(async () => {
      handle.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })
      );
    });

    expect(overflow()?.style.height).toBe("0px");
  });

  it("opens a tall note after the same short drag, and keeps the drawer on screen", async () => {
    overflowContentHeight = 2400;
    const handle = await renderSheet();

    await press(handle, 700);
    await moveTo(handle, 700 - 50);

    // The drawer grows with the finger, but only up to the viewport — not the
    // full note.
    expect(overflow()?.style.height).toBe("50px");

    await moveTo(handle, 700 - 5000);
    const draggedOpen = parseFloat(overflow()!.style.height);
    expect(draggedOpen).toBeGreaterThan(50);
    expect(draggedOpen).toBeLessThan(overflowContentHeight);
    expect(draggedOpen).toBeLessThanOrEqual(window.innerHeight);
    // Scrolling waits until the gesture settles, so the drag still owns the finger.
    expect(overflow()?.className).not.toContain(
      "sb-verse-toolbar-overflow-scrollable"
    );

    await release(handle, 700 - 5000);

    const settled = parseFloat(overflow()!.style.height);
    expect(settled).toBeGreaterThan(50);
    expect(settled).toBeLessThan(overflowContentHeight);
    expect(settled).toBeLessThanOrEqual(window.innerHeight);
    expect(overflow()?.className).toContain(
      "sb-verse-toolbar-overflow-scrollable"
    );
    expect(sheet()?.className).toContain("sb-verse-sheet-scrollable");
    // The handle stays outside the scrolling region.
    expect(overflow()!.contains(handle)).toBe(false);
  });

  it("does not open a tall note when the drag stops short of the fixed distance", async () => {
    overflowContentHeight = 2400;
    const handle = await renderSheet();

    await press(handle, 700);
    await moveTo(handle, 700 - 49);
    await release(handle, 700 - 49);

    expect(overflow()?.style.height).toBe("0px");
  });

  it("closes a tall note after the same short downward drag", async () => {
    overflowContentHeight = 2400;
    const handle = await renderSheet();

    await press(handle, 400);
    await release(handle, 400);

    const openHeight = parseFloat(overflow()!.style.height);
    expect(openHeight).toBeGreaterThan(50);
    expect(openHeight).toBeLessThan(overflowContentHeight);

    await press(handle, 400);
    await moveTo(handle, 400 + 50);
    await release(handle, 400 + 50);

    expect(overflow()?.style.height).toBe("0px");
  });

  it("lets a tall note scroll instead of dragging the sheet", async () => {
    overflowContentHeight = 2400;
    const handle = await renderSheet();

    await press(handle, 400);
    await release(handle, 400);

    const openHeight = overflow()!.style.height;
    const notes = overflow()!;

    await press(notes, 400);
    await moveTo(notes, 250);

    expect(overflow()?.style.height).toBe(openHeight);
    expect(sheet()?.className).not.toContain("sb-verse-sheet-dragging");
  });

  it("does not rebuild the overflow measure on every drag frame", async () => {
    const originalResizeObserver = globalThis.ResizeObserver;
    let constructions = 0;
    class CountingResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
      constructor() {
        constructions += 1;
      }
    }
    globalThis.ResizeObserver =
      CountingResizeObserver as unknown as typeof ResizeObserver;

    try {
      const handle = await renderSheet();
      const afterMount = constructions;
      expect(afterMount).toBeGreaterThan(0);

      await press(handle, 500);
      await moveTo(handle, 460);
      await moveTo(handle, 420);
      await moveTo(handle, 380);

      expect(constructions).toBe(afterMount);
    } finally {
      if (originalResizeObserver) {
        globalThis.ResizeObserver = originalResizeObserver;
      } else {
        // @ts-expect-error -- restore absence; jsdom has no ResizeObserver
        delete globalThis.ResizeObserver;
      }
    }
  });

  function toolButton(label: string) {
    return [
      ...container.querySelectorAll<HTMLButtonElement>(
        ".sb-verse-toolbar-action"
      ),
    ].find((button) => button.getAttribute("aria-label") === label);
  }

  async function clickButton(button: HTMLButtonElement) {
    await act(async () => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  }

  function registerMenuTool(
    id: string,
    title: string,
    priority: number,
    onSelect: (id: string) => void
  ) {
    state.tools.registerVerseToolbarTool({
      id,
      priority,
      title,
      icon: () => <span className="material-symbols-outlined">star</span>,
      getItems: () => [
        {
          id: `${id}-first`,
          title: "First option",
          icon: () => <span className="material-symbols-outlined">check</span>,
          onSelect: () => onSelect("first"),
        },
        {
          id: `${id}-second`,
          title: "Second option",
          icon: () => <span className="material-symbols-outlined">check</span>,
          onSelect: () => onSelect("second"),
        },
      ],
    });
  }

  function domRect(box: {
    left: number;
    top: number;
    width: number;
    height: number;
  }): DOMRect {
    const { left, top, width, height } = box;
    return {
      x: left,
      y: top,
      left,
      top,
      right: left + width,
      bottom: top + height,
      width,
      height,
      toJSON() {
        return {};
      },
    } as DOMRect;
  }

  /** jsdom doesn't lay out, so the submenu's placement has to be fed rects. */
  function mockMenuRects(
    anchorId: string,
    anchor: { left: number; top: number; width: number; height: number },
    menu: { width: number; height: number }
  ) {
    return vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        if (this.classList.contains("sb-tool-context-menu")) {
          return domRect({
            left: 0,
            top: 0,
            width: menu.width,
            height: menu.height,
          });
        }
        if (this.dataset.verseToolId === anchorId) {
          return domRect(anchor);
        }
        return domRect({ left: 0, top: 0, width: 0, height: 0 });
      });
  }

  it("shows an overflow-row submenu above the sheet, inside the viewport", async () => {
    const onSelect = vi.fn();
    registerMenuTool("overflow-menu", "Overflow menu", 900, onSelect);
    const handle = await renderSheet();

    // Shut, the row is clipped and out of the accessibility tree.
    expect(overflow()?.className).toContain("sb-verse-toolbar-overflow-closed");

    await press(handle, 500);
    await release(handle, 500);
    expect(overflow()?.className).not.toContain(
      "sb-verse-toolbar-overflow-closed"
    );

    // Near the top-left of a 400×800 viewport: not enough room above a 160px
    // menu, and aligning to the card's right edge would run off the left.
    const rects = mockMenuRects(
      "overflow-menu",
      { left: 8, top: 10, width: 80, height: 64 },
      { width: 200, height: 160 }
    );
    try {
      const button = toolButton("Overflow menu");
      expect(button).toBeTruthy();
      expect(button!.closest(".sb-verse-toolbar-overflow")).not.toBeNull();
      await clickButton(button!);

      const menu = document.body.querySelector<HTMLElement>(
        ".sb-tool-context-menu-floating"
      );
      expect(menu).not.toBeNull();
      // Portaled out of the clipping row, which itself stays overflow-clipped.
      expect(overflow()!.contains(menu)).toBe(false);
      expect(menu!.parentElement).toBe(document.body);
      expect(overflow()!.style.overflow).toBe("");

      // Flipped below the card (bottom 74 + 6px gap) and shifted in from the
      // left edge by the 8px viewport pad.
      expect(menu!.style.top).toBe("80px");
      expect(menu!.style.left).toBe("8px");
      expect(parseFloat(menu!.style.top) + 160).toBeLessThanOrEqual(
        window.innerHeight - 8
      );
      expect(parseFloat(menu!.style.left) + 200).toBeLessThanOrEqual(
        window.innerWidth - 8
      );

      const second = [
        ...menu!.querySelectorAll<HTMLButtonElement>(
          ".sb-tool-context-menu-item"
        ),
      ].find((item) => item.textContent?.includes("Second option"));
      expect(second).toBeTruthy();

      await act(async () => {
        second!.dispatchEvent(
          new window.PointerEvent("pointerdown", {
            bubbles: true,
            cancelable: true,
            pointerType: "touch",
          })
        );
      });
      // A tap on the option must not dismiss the sheet out from under it.
      expect(container.querySelector(".sb-verse-toolbar")).not.toBeNull();

      await act(async () => {
        second!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      expect(onSelect).toHaveBeenCalledWith("second");
      expect(
        document.body.querySelector(".sb-tool-context-menu-floating")
      ).toBeNull();
    } finally {
      rects.mockRestore();
    }
  });

  it("shifts an overflow submenu that would cross the right edge, and opens it upward when there is room", async () => {
    registerMenuTool("overflow-menu", "Overflow menu", 900, () => {});
    const handle = await renderSheet();
    await press(handle, 500);
    await release(handle, 500);

    // Card flush with the right edge, with room above a 160px menu.
    const rects = mockMenuRects(
      "overflow-menu",
      { left: 320, top: 500, width: 80, height: 64 },
      { width: 200, height: 160 }
    );
    try {
      await clickButton(toolButton("Overflow menu")!);
      const menu = document.body.querySelector<HTMLElement>(
        ".sb-tool-context-menu-floating"
      );
      // Above the card: top 500 − 160 − 6px gap. Right edge lands on the
      // 8px pad (400 − 8 − 200).
      expect(menu!.style.top).toBe("334px");
      expect(menu!.style.left).toBe("192px");
      expect(parseFloat(menu!.style.top)).toBeGreaterThanOrEqual(8);
      expect(parseFloat(menu!.style.left) + 200).toBeLessThanOrEqual(
        window.innerWidth - 8
      );
    } finally {
      rects.mockRestore();
    }
  });

  it("portals a submenu opened from the pinned overflow row", async () => {
    const onSelect = vi.fn();
    registerMenuTool("compare-verses", "Compare", 250, onSelect);
    const handle = await renderSheet();
    await press(handle, 500);
    await release(handle, 500);

    const button = toolButton("Compare");
    expect(button!.closest(".sb-verse-toolbar-overflow-pinned")).not.toBeNull();
    await clickButton(button!);

    const menu = document.body.querySelector(".sb-tool-context-menu-floating");
    expect(menu).not.toBeNull();
    expect(overflow()!.contains(menu)).toBe(false);

    const item = menu!.querySelector<HTMLButtonElement>(
      ".sb-tool-context-menu-item"
    );
    await act(async () => {
      item!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onSelect).toHaveBeenCalledWith("first");
  });

  it("drops the overflow submenu when the drawer closes, and hides that row again", async () => {
    registerMenuTool("overflow-menu", "Overflow menu", 900, () => {});
    const handle = await renderSheet();
    await press(handle, 500);
    await release(handle, 500);
    await clickButton(toolButton("Overflow menu")!);
    expect(
      document.body.querySelector(".sb-tool-context-menu-floating")
    ).not.toBeNull();

    await press(handle, 500);
    await release(handle, 500);

    expect(
      document.body.querySelector(".sb-tool-context-menu-floating")
    ).toBeNull();
    expect(overflow()?.className).toContain("sb-verse-toolbar-overflow-closed");
    expect(overflow()?.style.height).toBe("0px");
  });

  it("keeps a first-row submenu inline, on the card", async () => {
    const onSelect = vi.fn();
    registerMenuTool("primary-menu", "Primary menu", 1, onSelect);
    // Highlight, Save, Note, then Share fill the sheet ahead of any other tool
    // whatever its priority; dropping Share frees the fourth slot for this
    // tool.
    state.tools.unregisterVerseToolbarTool("share-verse");
    await renderSheet();

    const button = toolButton("Primary menu");
    expect(button!.closest(".sb-verse-toolbar-overflow")).toBeNull();
    expect(button!.closest(".sb-verse-toolbar-cards")).not.toBeNull();
    await clickButton(button!);

    const menu = container.querySelector<HTMLElement>(".sb-tool-context-menu");
    expect(menu).not.toBeNull();
    expect(menu!.classList.contains("sb-tool-context-menu-floating")).toBe(
      false
    );
    expect(
      menu!.parentElement?.classList.contains("sb-verse-toolbar-action-item")
    ).toBe(true);
    expect(
      document.body.querySelector(".sb-tool-context-menu-floating")
    ).toBeNull();

    const item = menu!.querySelector<HTMLButtonElement>(
      ".sb-tool-context-menu-item"
    );
    await act(async () => {
      item!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onSelect).toHaveBeenCalledWith("first");
  });

  it("keeps a desktop submenu inline in the horizontal toolbar", async () => {
    const onSelect = vi.fn();
    registerMenuTool("desktop-menu", "Desktop menu", 1, onSelect);
    window.innerWidth = 1200;
    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });
    await renderSheet({ desktop: true });

    expect(container.querySelector(".sb-verse-toolbar-mobile")).toBeNull();
    expect(container.querySelector(".sb-verse-toolbar-overflow")).toBeNull();

    await clickButton(toolButton("Desktop menu")!);
    const menu = container.querySelector<HTMLElement>(".sb-tool-context-menu");
    expect(menu).not.toBeNull();
    expect(menu!.classList.contains("sb-tool-context-menu-floating")).toBe(
      false
    );
    expect(
      menu!.parentElement?.classList.contains("sb-verse-toolbar-action-item")
    ).toBe(true);

    const item = menu!.querySelector<HTMLButtonElement>(
      ".sb-tool-context-menu-item"
    );
    await act(async () => {
      item!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onSelect).toHaveBeenCalledWith("first");
  });
});

describe("BibleReaderToolbar — mobile verse sheet annotations", () => {
  let container: HTMLDivElement;
  let state: SeedBibleState;
  let originalScrollHeight: PropertyDescriptor | undefined;

  beforeEach(async () => {
    // Mobile viewport, so the verse toolbar renders as the bottom sheet.
    window.innerWidth = 400;
    window.innerHeight = 800;

    originalScrollHeight = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "scrollHeight"
    );
    Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList.contains("sb-verse-toolbar-overflow-row")
          ? OVERFLOW_HEIGHT
          : 0;
      },
    });

    container = document.createElement("div");
    document.body.appendChild(container);

    state = await createTestSeedBibleState({
      responses: createPrivateEndpointResponses(),
    });

    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    if (originalScrollHeight) {
      Object.defineProperty(
        HTMLElement.prototype,
        "scrollHeight",
        originalScrollHeight
      );
    }
  });

  // `selectionAnnotations` now lives on the reading state itself (see
  // `BibleReadingManager.tsx`): it captures `getAnnotationsForChapter` off
  // an `AnnotationsManager` reference the reading state closed over at
  // construction time — reassigning `state.annotations` to a new object (a
  // spread copy) wouldn't reach that closure, so the method is mutated
  // in place on the existing object instead. The chapter was already
  // navigated to during `createTestSeedBibleState` in `beforeEach`, before
  // this mock exists, so swapping the method alone has no effect until
  // something re-runs `applyPosition` — re-selecting the same translation/
  // book/chapter does that unconditionally (see `selectTranslationAndChapter`),
  // which is what re-captures this mock.
  async function mockAnnotationsForChapter(annotations: Annotation[]) {
    const { readingState, chapter } = getFirstVerse();
    const annotationsSignal = signal(annotations);
    state.annotations.getAnnotationsForChapter = vi.fn(() => annotationsSignal);
    await act(async () => {
      await readingState.selectTranslationAndChapter(
        chapter.translation.id,
        chapter.book.id,
        chapter.chapter.number
      );
    });
  }

  function getFirstVerse() {
    const readingState = state.app.currentReadingState.value!.tab.readingState;
    const chapter = readingState.chapterData.value!;
    const firstVerse = chapter.chapter.content.find(
      (entry): entry is ChapterVerse =>
        !!entry &&
        typeof entry === "object" &&
        (entry as { type?: string }).type === "verse"
    )!;
    return { readingState, chapter, firstVerse };
  }

  async function renderSheet() {
    const { readingState, chapter, firstVerse } = getFirstVerse();

    await act(async () => {
      readingState.selectVerse(
        {
          bookId: chapter.book.id,
          chapterNumber: chapter.chapter.number,
          verse: firstVerse,
          translationId: chapter.translation.id,
        },
        10,
        10
      );
    });

    await act(async () => {
      render(
        <TestHost state={state}>
          <BibleReaderToolbar state={state} />
        </TestHost>,
        container
      );
    });

    const handle = container.querySelector<HTMLElement>(
      ".sb-bottom-sheet-handle-area"
    );
    if (!handle) throw new Error("The verse sheet handle did not render.");
    return { handle, chapter, firstVerse };
  }

  const overflow = () =>
    container.querySelector<HTMLElement>(".sb-verse-toolbar-overflow");
  const annotationItems = () =>
    container.querySelectorAll<HTMLElement>(
      ".sb-verse-toolbar-annotations .sb-annotation-item"
    );

  async function press(handle: HTMLElement, clientY: number) {
    await act(async () => {
      handle.dispatchEvent(
        new window.PointerEvent("pointerdown", {
          pointerId: 1,
          clientY,
          bubbles: true,
          cancelable: true,
        })
      );
    });
  }

  async function moveTo(handle: HTMLElement, clientY: number) {
    await act(async () => {
      handle.dispatchEvent(
        new window.PointerEvent("pointermove", {
          pointerId: 1,
          clientY,
          bubbles: true,
        })
      );
    });
  }

  it("hides the annotation while collapsed and shows it once the sheet is expanded", async () => {
    const { chapter, firstVerse } = getFirstVerse();
    await mockAnnotationsForChapter([
      {
        id: "a1",
        bookId: chapter.book.id,
        chapterNumber: chapter.chapter.number,
        verseNumber: firstVerse.number,
        data: { type: "comment", html: "<p>Note</p>" },
      },
    ]);
    const { handle } = await renderSheet();

    expect(annotationItems()).toHaveLength(1);
    expect(overflow()?.className).toContain("sb-verse-toolbar-overflow-closed");

    await press(handle, 500);
    await moveTo(handle, 460);

    expect(overflow()?.className).not.toContain(
      "sb-verse-toolbar-overflow-closed"
    );
    await vi.waitFor(() => {
      expect(annotationItems()[0]?.textContent).toContain("Note");
    });
  });

  it("keeps the edit menu on your own note", async () => {
    const { chapter, firstVerse } = getFirstVerse();
    await mockAnnotationsForChapter([
      {
        id: "a1",
        bookId: chapter.book.id,
        chapterNumber: chapter.chapter.number,
        verseNumber: firstVerse.number,
        data: { type: "comment", html: "<p>Mine</p>" },
      },
    ]);
    await renderSheet();

    expect(annotationItems()).toHaveLength(1);
    expect(
      annotationItems()[0]!.querySelector(".sb-annotation-item-menu")
    ).not.toBeNull();
  });

  it("shows a friend's note on a verse where you have none, without the edit menu", async () => {
    const { chapter, firstVerse } = getFirstVerse();
    await mockAnnotationsForChapter([]);
    const server = fakeSharedPermissions(state.os, () =>
      state.login.userId.peek()
    );
    server.friendsWith("ada");
    vi.spyOn(state.os, "listDataByMarker").mockImplementation((async (
      recordName: string,
      _marker: string,
      lastAddress?: string
    ) =>
      recordName === "ada" && !lastAddress
        ? {
            success: true,
            items: [
              {
                address: "friend-note",
                data: {
                  id: "friend-note",
                  bookId: chapter.book.id,
                  chapterNumber: chapter.chapter.number,
                  verseNumber: firstVerse.number,
                  data: {
                    type: "comment",
                    html: "<p>Ada's note</p>",
                    userId: "ada",
                  },
                },
              },
            ],
          }
        : { success: true, items: [] }) as never);
    // Signing in loads saves and settings too; nobody has any here.
    vi.spyOn(state.os, "getData").mockResolvedValue({
      success: false,
      errorCode: "data_not_found",
      errorMessage: "Data not found",
    } as never);
    await act(async () => {
      state.os.sessionKey.value = formatV1SessionKey(
        ME,
        "session-1",
        "secret-1",
        Date.now() + 1000 * 60 * 60
      );
    });
    try {
      await vi.waitFor(() =>
        expect(state.friends.friendIds.value).toEqual(["ada"])
      );

      await renderSheet();

      // The friend's notes arrive outside `act()`, so the item can be on the
      // page a moment before `AnnotationPreview`'s effect fills in its text.
      await vi.waitFor(() => {
        expect(annotationItems()).toHaveLength(1);
        expect(annotationItems()[0]!.textContent).toContain("Ada's note");
      });
      expect(
        annotationItems()[0]!.querySelector(".sb-annotation-item-menu")
      ).toBeNull();
    } finally {
      // Left signed in, the persisted key would sign the next test's state in.
      state.os.sessionKey.value = null;
      localStorage.removeItem("sessionKey");
    }
  });

  function rectAt(top: number): DOMRect {
    return {
      top,
      left: 0,
      right: 0,
      bottom: top,
      width: 0,
      height: 0,
      x: 0,
      y: top,
      toJSON: () => ({}),
    } as DOMRect;
  }

  function trackScrollTop(scroller: HTMLElement) {
    let scrollTop = 0;
    Object.defineProperty(scroller, "scrollTop", {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = value;
      },
    });
    scroller.getBoundingClientRect = () => rectAt(100);
    return {
      get value() {
        return scrollTop;
      },
      set value(next: number) {
        scrollTop = next;
      },
    };
  }

  async function flushAnimationFrames() {
    await act(async () => {
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      });
    });
  }

  // Highlight, Save, Note, and Share fill the collapsed row, so the drawer
  // only shows pinned actions once a tool lands past them.
  function registerDrawerTool() {
    state.tools.registerVerseToolbarTool({
      id: "test-drawer-tool",
      priority: 500,
      title: "Drawer tool",
      icon: () => <span className="material-symbols-outlined">star</span>,
      onSelect: () => {},
    });
  }

  it("opens a verse marker's note below the pinned actions instead of underneath them", async () => {
    const { readingState, chapter, firstVerse } = getFirstVerse();
    const verses = chapter.chapter.content.filter(
      (entry): entry is ChapterVerse =>
        !!entry &&
        typeof entry === "object" &&
        (entry as { type?: string }).type === "verse"
    );
    const secondVerse = verses[1];
    if (!secondVerse) throw new Error("The chapter has no second verse.");

    await mockAnnotationsForChapter([
      {
        id: "early-note",
        bookId: chapter.book.id,
        chapterNumber: chapter.chapter.number,
        verseNumber: firstVerse.number,
        data: { type: "comment", html: "<p>Earlier</p>" },
      },
      {
        id: "target-note",
        bookId: chapter.book.id,
        chapterNumber: chapter.chapter.number,
        verseNumber: secondVerse.number,
        data: { type: "comment", html: "<p>Target</p>" },
      },
    ]);
    registerDrawerTool();
    await renderSheet();

    const scroll = trackScrollTop(overflow()!);
    const pinned = container.querySelector<HTMLElement>(
      ".sb-verse-toolbar-overflow-pinned"
    );
    if (!pinned) throw new Error("The pinned actions did not render.");
    Object.defineProperty(pinned, "offsetHeight", {
      configurable: true,
      get: () => 80,
    });

    await act(async () => {
      readingState.selectVerse(
        {
          bookId: chapter.book.id,
          chapterNumber: chapter.chapter.number,
          verse: secondVerse,
          translationId: chapter.translation.id,
        },
        12,
        12
      );
      readingState.pendingAnnotationScrollVerse.value = secondVerse.number;
    });

    const group = document.getElementById(
      "sb-verse-toolbar-annotation-group-target-note"
    );
    if (!group) throw new Error("The target note did not render.");
    // 200px below the scrollport: the raw position would tuck the top under
    // the 80px pinned row. The open scroll has to stop short of that.
    group.getBoundingClientRect = () => rectAt(300);

    await flushAnimationFrames();

    expect(scroll.value).toBe(120);
    expect(overflow()?.style.height).not.toBe("0px");
  });

  it("keeps that note in place when the verse change lands after the jump", async () => {
    const { readingState, chapter, firstVerse } = getFirstVerse();
    const verses = chapter.chapter.content.filter(
      (entry): entry is ChapterVerse =>
        !!entry &&
        typeof entry === "object" &&
        (entry as { type?: string }).type === "verse"
    );
    const secondVerse = verses[1];
    if (!secondVerse) throw new Error("The chapter has no second verse.");

    await mockAnnotationsForChapter([
      {
        id: "early-note",
        bookId: chapter.book.id,
        chapterNumber: chapter.chapter.number,
        verseNumber: firstVerse.number,
        data: { type: "comment", html: "<p>Earlier</p>" },
      },
      {
        id: "target-note",
        bookId: chapter.book.id,
        chapterNumber: chapter.chapter.number,
        verseNumber: secondVerse.number,
        data: { type: "comment", html: "<p>Target</p>" },
      },
    ]);
    registerDrawerTool();
    await renderSheet();

    // The note has to already be in the document. The jump looks it up on
    // the animation frames, and those frames run before the selection
    // change re-renders.
    await act(async () => {
      readingState.selectVerse(
        {
          bookId: chapter.book.id,
          chapterNumber: chapter.chapter.number,
          verse: secondVerse,
          translationId: chapter.translation.id,
        },
        12,
        12
      );
    });

    const scroll = trackScrollTop(overflow()!);
    const pinned = container.querySelector<HTMLElement>(
      ".sb-verse-toolbar-overflow-pinned"
    );
    if (!pinned) throw new Error("The pinned actions did not render.");
    Object.defineProperty(pinned, "offsetHeight", {
      configurable: true,
      get: () => 80,
    });
    const group = document.getElementById(
      "sb-verse-toolbar-annotation-group-target-note"
    );
    if (!group) throw new Error("The target note did not render.");
    group.getBoundingClientRect = () => rectAt(300);

    // jsdom flushes the selection effect inside act(), before a real
    // animation frame, so waiting on frames never lets the rewind land on
    // the jump. Running the frames as the signal updates — and only then
    // flushing the effect — is the order a browser can hit.
    const raf = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((callback: FrameRequestCallback) => {
        callback(0);
        return 0;
      });
    try {
      await act(async () => {
        readingState.selectVerse(
          {
            bookId: chapter.book.id,
            chapterNumber: chapter.chapter.number,
            verse: firstVerse,
            translationId: chapter.translation.id,
          },
          10,
          10
        );
        readingState.pendingAnnotationScrollVerse.value = secondVerse.number;
      });
    } finally {
      raf.mockRestore();
    }

    expect(scroll.value).toBe(120);
    expect(overflow()?.style.height).not.toBe("0px");
  });

  it("lines a verse marker's note up with the top of the drawer when the pinned actions scroll with it", async () => {
    const originalOffsetHeight = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "offsetHeight"
    );
    // Taller than the open drawer, so Copy / Compare / Share render inline
    // and scroll with the note instead of covering the top of it.
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList.contains("sb-verse-toolbar-overflow-pinned")
          ? window.innerHeight
          : 0;
      },
    });

    try {
      const { readingState, chapter, firstVerse } = getFirstVerse();
      const verses = chapter.chapter.content.filter(
        (entry): entry is ChapterVerse =>
          !!entry &&
          typeof entry === "object" &&
          (entry as { type?: string }).type === "verse"
      );
      const secondVerse = verses[1];
      if (!secondVerse) throw new Error("The chapter has no second verse.");

      await mockAnnotationsForChapter([
        {
          id: "early-note",
          bookId: chapter.book.id,
          chapterNumber: chapter.chapter.number,
          verseNumber: firstVerse.number,
          data: { type: "comment", html: "<p>Earlier</p>" },
        },
        {
          id: "target-note",
          bookId: chapter.book.id,
          chapterNumber: chapter.chapter.number,
          verseNumber: secondVerse.number,
          data: { type: "comment", html: "<p>Target</p>" },
        },
      ]);
      registerDrawerTool();
      await renderSheet();

      const pinned = container.querySelector<HTMLElement>(
        ".sb-verse-toolbar-overflow-pinned"
      );
      if (!pinned) throw new Error("The pinned actions did not render.");
      expect(pinned.className).toContain(
        "sb-verse-toolbar-overflow-pinned-inline"
      );
      expect(pinned.offsetHeight).toBeGreaterThan(0);

      const scroll = trackScrollTop(overflow()!);

      await act(async () => {
        readingState.selectVerse(
          {
            bookId: chapter.book.id,
            chapterNumber: chapter.chapter.number,
            verse: secondVerse,
            translationId: chapter.translation.id,
          },
          12,
          12
        );
        readingState.pendingAnnotationScrollVerse.value = secondVerse.number;
      });

      const group = document.getElementById(
        "sb-verse-toolbar-annotation-group-target-note"
      );
      if (!group) throw new Error("The target note did not render.");
      // Same 200px gap as the sticky case. Nothing is subtracted, because
      // the pinned row is not covering the top of the scrollport.
      group.getBoundingClientRect = () => rectAt(300);

      await flushAnimationFrames();

      expect(scroll.value).toBe(200);
    } finally {
      if (originalOffsetHeight) {
        Object.defineProperty(
          HTMLElement.prototype,
          "offsetHeight",
          originalOffsetHeight
        );
      }
    }
  });

  it("returns the drawer to the top on the next verse after a marker jump that left the selection unchanged", async () => {
    const { readingState, chapter, firstVerse } = getFirstVerse();
    const verses = chapter.chapter.content.filter(
      (entry): entry is ChapterVerse =>
        !!entry &&
        typeof entry === "object" &&
        (entry as { type?: string }).type === "verse"
    );
    const secondVerse = verses[1];
    if (!secondVerse) throw new Error("The chapter has no second verse.");

    await mockAnnotationsForChapter([
      {
        id: "only-note",
        bookId: chapter.book.id,
        chapterNumber: chapter.chapter.number,
        verseNumber: firstVerse.number,
        data: { type: "comment", html: "<p>Note</p>" },
      },
    ]);
    await renderSheet();

    const scroll = trackScrollTop(overflow()!);
    const group = document.getElementById(
      "sb-verse-toolbar-annotation-group-only-note"
    );
    if (!group) throw new Error("The note did not render.");
    group.getBoundingClientRect = () => rectAt(300);

    await act(async () => {
      readingState.pendingAnnotationScrollVerse.value = firstVerse.number;
    });
    await flushAnimationFrames();
    expect(scroll.value).toBe(200);

    await act(async () => {
      readingState.selectVerse(
        {
          bookId: chapter.book.id,
          chapterNumber: chapter.chapter.number,
          verse: secondVerse,
          translationId: chapter.translation.id,
        },
        12,
        12
      );
    });

    expect(scroll.value).toBe(0);
  });

  it("makes the sheet openable from an annotation alone, even with the default tool cards fitting in one row", async () => {
    const { chapter, firstVerse } = getFirstVerse();
    // The default verse toolbar tools already overflow one row on their own
    // in this environment, so this asserts the weaker but still meaningful
    // claim: with an annotation present, the sheet has something to open.
    await mockAnnotationsForChapter([
      {
        id: "a1",
        bookId: chapter.book.id,
        chapterNumber: chapter.chapter.number,
        verseNumber: firstVerse.number,
        data: { type: "comment", html: "<p>Note</p>" },
      },
    ]);
    const { handle } = await renderSheet();

    expect(handle.tabIndex).toBe(0);
    expect(overflow()).not.toBeNull();
  });

  it("excludes a whole-chapter annotation (no verse targeting) from the expanded sheet", async () => {
    const { chapter } = getFirstVerse();
    await mockAnnotationsForChapter([
      {
        id: "a1",
        bookId: chapter.book.id,
        chapterNumber: chapter.chapter.number,
        verseNumber: null,
        data: { type: "comment", html: "<p>Whole chapter note</p>" },
      },
    ]);
    const { handle } = await renderSheet();

    await press(handle, 500);
    await moveTo(handle, 460);

    expect(annotationItems()).toHaveLength(0);
  });

  it("groups annotations by verse range, like the Discover pane", async () => {
    const { chapter, firstVerse } = getFirstVerse();
    await mockAnnotationsForChapter([
      {
        id: "a1",
        bookId: chapter.book.id,
        chapterNumber: chapter.chapter.number,
        verseNumber: firstVerse.number,
        data: { type: "comment", html: "<p>Just this verse</p>" },
      },
      {
        id: "a2",
        bookId: chapter.book.id,
        chapterNumber: chapter.chapter.number,
        verseNumber: firstVerse.number,
        endVerseNumber: firstVerse.number + 1,
        data: { type: "comment", html: "<p>A short range</p>" },
      },
    ]);
    const { handle } = await renderSheet();

    await press(handle, 500);
    await moveTo(handle, 460);

    const groupTitles = Array.from(
      container.querySelectorAll(
        ".sb-verse-toolbar-annotations .sb-annotation-group-header-title"
      )
    ).map((el) => el.textContent);
    expect(groupTitles).toHaveLength(2);

    await vi.waitFor(() => {
      expect(annotationItems()[0]?.textContent).toContain("Just this verse");
      expect(annotationItems()[1]?.textContent).toContain("A short range");
    });
  });

  it("shows a generic account icon on the current user's notes when nobody else has annotated the selection", async () => {
    state.highlights.getChapterHighlights = vi.fn(() =>
      signal({ highlights: [] })
    );
    state.login.userId = signal("toolbar-user-self");
    state.login.getUserProfile = vi.fn().mockResolvedValue({});

    const { chapter, firstVerse } = getFirstVerse();
    await mockAnnotationsForChapter([
      {
        id: "a1",
        bookId: chapter.book.id,
        chapterNumber: chapter.chapter.number,
        verseNumber: firstVerse.number,
        data: {
          type: "comment",
          html: "<p>Mine</p>",
          userId: "toolbar-user-self",
        },
      },
    ]);
    const { handle } = await renderSheet();

    await press(handle, 500);
    await moveTo(handle, 460);

    await vi.waitFor(() => {
      expect(
        container.querySelector(
          ".sb-verse-toolbar-annotations .sb-tab-user-icon-generic"
        )
      ).not.toBeNull();
    });
    expect(
      container.querySelector(
        ".sb-verse-toolbar-annotations .sb-tab-user-icon-generic"
      )?.textContent
    ).toContain("account_circle");
    expect(
      container.querySelector(
        ".sb-verse-toolbar-annotations .sb-tab-user-icon-animal"
      )
    ).toBeNull();
  });

  it("shows the animal fallback on verse-sheet notes when other people have also annotated the selection", async () => {
    state.highlights.getChapterHighlights = vi.fn(() =>
      signal({ highlights: [] })
    );
    state.login.userId = signal("toolbar-user-self");
    state.login.getUserProfile = vi.fn().mockResolvedValue({});

    const { chapter, firstVerse } = getFirstVerse();
    await mockAnnotationsForChapter([
      {
        id: "a1",
        bookId: chapter.book.id,
        chapterNumber: chapter.chapter.number,
        verseNumber: firstVerse.number,
        data: {
          type: "comment",
          html: "<p>Mine</p>",
          userId: "toolbar-user-self",
        },
      },
      {
        id: "a2",
        bookId: chapter.book.id,
        chapterNumber: chapter.chapter.number,
        verseNumber: firstVerse.number,
        data: {
          type: "comment",
          html: "<p>Theirs</p>",
          userId: "toolbar-user-other",
        },
      },
    ]);
    const { handle } = await renderSheet();

    await press(handle, 500);
    await moveTo(handle, 460);

    await vi.waitFor(() => {
      expect(
        container.querySelectorAll(
          ".sb-verse-toolbar-annotations .sb-tab-user-icon-animal"
        )
      ).toHaveLength(2);
    });
    expect(
      container.querySelector(
        ".sb-verse-toolbar-annotations .sb-tab-user-icon-generic"
      )
    ).toBeNull();
  });
});

describe("BibleReaderToolbar — mobile verse sheet discovered content", () => {
  let container: HTMLDivElement;
  let state: SeedBibleState;
  let originalInnerWidth: number;
  let originalScrollHeight: PropertyDescriptor | undefined;

  beforeEach(() => {
    originalInnerWidth = window.innerWidth;
    window.innerHeight = 800;
    originalScrollHeight = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "scrollHeight"
    );
    Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList.contains("sb-verse-toolbar-overflow-row")
          ? OVERFLOW_HEIGHT
          : 0;
      },
    });
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    window.innerWidth = originalInnerWidth;
    if (originalScrollHeight) {
      Object.defineProperty(
        HTMLElement.prototype,
        "scrollHeight",
        originalScrollHeight
      );
    }
  });

  async function setUp(options: { width?: number; embed?: boolean } = {}) {
    window.innerWidth = options.width ?? MOBILE_VIEWPORT_WIDTH;
    state = await createTestSeedBibleState({
      responses: createPrivateEndpointResponses(),
      embed: options.embed ?? false,
    });
    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });
  }

  function getFirstVerse() {
    const readingState = state.app.currentReadingState.value!.tab.readingState;
    const chapter = readingState.chapterData.value!;
    const firstVerse = chapter.chapter.content.find(
      (entry): entry is ChapterVerse =>
        !!entry &&
        typeof entry === "object" &&
        (entry as { type?: string }).type === "verse"
    )!;
    return { readingState, chapter, firstVerse };
  }

  /**
   * Registers a provider the way an extension would: one result tagged for
   * the first verse, one for the next verse, and one about the whole chapter.
   */
  async function provideContent() {
    const { readingState, chapter, firstVerse } = getFirstVerse();
    const reference = {
      book: chapter.book.id,
      chapter: chapter.chapter.number,
    };
    await act(async () => {
      state.discover.registerContentType({
        id: "test_refs",
        title: "Test references",
        hiddenByDefault: true,
        layout: "custom",
      });
      state.discover.registerDiscoverProvider({
        id: "test-provider",
        title: "Test",
        description: "",
        discover: () => [
          {
            type: "content",
            contentType: "test_refs",
            verses: [firstVerse.number],
            title: "First verse refs",
            description: "",
            reference: { ...reference, verse: firstVerse.number },
            // Like the References card: a header that toggles on a plain div.
            content: (
              <div className="test-card-header" onClick={() => {}}>
                First verse card
              </div>
            ),
          },
          {
            type: "content",
            contentType: "test_refs",
            verses: [firstVerse.number + 1],
            title: "Next verse refs",
            description: "",
            reference: { ...reference, verse: firstVerse.number + 1 },
            content: <span>Next verse card</span>,
          },
          {
            type: "content",
            title: "Chapter overview",
            description: "About the whole chapter",
            reference,
          },
        ],
      });
    });
    await waitFor(() => readingState.discoveredContent.value.length > 0);
  }

  async function renderSheet() {
    const { readingState, chapter, firstVerse } = getFirstVerse();
    await act(async () => {
      readingState.selectVerse(
        {
          bookId: chapter.book.id,
          chapterNumber: chapter.chapter.number,
          verse: firstVerse,
          translationId: chapter.translation.id,
        },
        10,
        10
      );
    });
    await act(async () => {
      render(
        <TestHost state={state}>
          <BibleReaderToolbar state={state} />
        </TestHost>,
        container
      );
    });
    const handle = container.querySelector<HTMLElement>(
      ".sb-bottom-sheet-handle-area"
    );
    if (!handle) throw new Error("The verse sheet handle did not render.");
    return handle;
  }

  function pointer(
    target: HTMLElement,
    type: "pointerdown" | "pointermove" | "pointerup",
    clientY: number
  ) {
    return act(async () => {
      target.dispatchEvent(
        new window.PointerEvent(type, {
          pointerId: 1,
          clientY,
          bubbles: true,
          cancelable: true,
        })
      );
    });
  }

  async function expand(handle: HTMLElement) {
    await pointer(handle, "pointerdown", 500);
    await pointer(handle, "pointermove", 400);
    await pointer(handle, "pointerup", 400);
  }

  const isSheetOpen = () =>
    !container
      .querySelector(".sb-verse-toolbar-overflow")
      ?.className.includes("sb-verse-toolbar-overflow-closed");

  const discovered = () =>
    container.querySelector<HTMLElement>(".sb-verse-toolbar-discovered");

  it("shows the content tagged for the selected verse once the sheet is expanded", async () => {
    await setUp();
    await provideContent();
    const handle = await renderSheet();

    await expand(handle);

    expect(
      container.querySelector(".sb-verse-toolbar-overflow")?.className
    ).not.toContain("sb-verse-toolbar-overflow-closed");
    expect(
      discovered()?.querySelector(".sb-discover-section-title")?.textContent
    ).toBe("Test references (1)");
    expect(discovered()?.textContent).toContain("First verse card");
  });

  it("lets a tap inside a discovered card reach the card instead of toggling the sheet", async () => {
    await setUp();
    await provideContent();
    const handle = await renderSheet();
    await expand(handle);
    expect(isSheetOpen()).toBe(true);

    const header = container.querySelector<HTMLElement>(
      ".sb-verse-toolbar-discovered .test-card-header"
    )!;
    await pointer(header, "pointerdown", 300);

    // A drag would capture the pointer, so the card's own click never fires.
    expect(
      container.querySelector(".sb-verse-toolbar")?.className
    ).not.toContain("sb-verse-sheet-dragging");

    await pointer(header, "pointerup", 300);

    expect(isSheetOpen()).toBe(true);
  });

  it("leaves out content tagged for other verses or for the whole chapter", async () => {
    await setUp();
    await provideContent();
    const handle = await renderSheet();

    await expand(handle);

    expect(discovered()?.textContent).not.toContain("Next verse card");
    expect(discovered()?.textContent).not.toContain("Chapter overview");
  });

  /** Gives the first verse one of the reader's own notes. */
  async function addNote() {
    const { readingState, chapter, firstVerse } = getFirstVerse();
    const annotationsSignal = signal<Annotation[]>([
      {
        id: "a1",
        bookId: chapter.book.id,
        chapterNumber: chapter.chapter.number,
        verseNumber: firstVerse.number,
        data: { type: "comment", html: "<p>My note</p>" },
      },
    ]);
    state.annotations.getAnnotationsForChapter = vi.fn(() => annotationsSignal);
    await act(async () => {
      await readingState.selectTranslationAndChapter(
        chapter.translation.id,
        chapter.book.id,
        chapter.chapter.number
      );
    });
  }

  const notes = () => container.querySelector(".sb-verse-toolbar-annotations");
  const pills = () =>
    Array.from(
      container.querySelectorAll<HTMLButtonElement>(
        ".sb-verse-toolbar-filters .sb-filter-pill"
      )
    );
  const pick = (label: string) =>
    act(async () => {
      pills()
        .find((pill) => pill.textContent === label)!
        .click();
    });

  it("shows the reader's notes before the discovered content", async () => {
    await setUp();
    await addNote();
    await provideContent();
    const handle = await renderSheet();

    await expand(handle);

    expect(notes()).not.toBeNull();
    expect(discovered()).not.toBeNull();
    expect(
      notes()!.compareDocumentPosition(discovered()!) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it("narrows the sheet to the reader's notes or to one kind of content with its pills", async () => {
    await setUp();
    await addNote();
    await provideContent();
    const handle = await renderSheet();
    await expand(handle);

    expect(pills().map((pill) => pill.textContent)).toEqual([
      "All",
      "Notes",
      "Test references",
    ]);

    await pick("Notes");
    expect(notes()?.textContent).toContain("My note");
    expect(discovered()).toBeNull();

    await pick("Test references");
    expect(notes()).toBeNull();
    expect(discovered()?.textContent).toContain("First verse card");

    await pick("All");
    expect(notes()).not.toBeNull();
    expect(discovered()).not.toBeNull();
  });

  it("starts the next verse's sheet on All", async () => {
    await setUp();
    await addNote();
    await provideContent();
    const handle = await renderSheet();
    await expand(handle);
    await pick("Test references");

    const { readingState, chapter, firstVerse } = getFirstVerse();
    await act(async () => {
      readingState.clearSelectedVerses();
    });
    await act(async () => {
      readingState.selectVerse(
        {
          bookId: chapter.book.id,
          chapterNumber: chapter.chapter.number,
          verse: firstVerse,
          translationId: chapter.translation.id,
        },
        10,
        10
      );
    });
    await expand(
      container.querySelector<HTMLElement>(".sb-bottom-sheet-handle-area")!
    );

    expect(
      pills().find((pill) => pill.getAttribute("aria-selected") === "true")
        ?.textContent
    ).toBe("All");
    expect(notes()).not.toBeNull();
  });

  it("has no pills when the verse has only one kind of content and no notes", async () => {
    await setUp();
    await provideContent();
    const handle = await renderSheet();

    await expand(handle);

    expect(discovered()).not.toBeNull();
    expect(pills()).toHaveLength(0);
  });

  it("has pills for two kinds of content, even without notes", async () => {
    await setUp();
    const { readingState, chapter, firstVerse } = getFirstVerse();
    await act(async () => {
      state.discover.registerContentType({
        id: "test_videos",
        title: "Test videos",
        layout: "custom",
      });
      state.discover.registerDiscoverProvider({
        id: "test-video-provider",
        title: "Videos",
        description: "",
        discover: () => [
          {
            type: "content",
            contentType: "test_videos",
            verses: [firstVerse.number],
            title: "First verse video",
            description: "",
            reference: {
              book: chapter.book.id,
              chapter: chapter.chapter.number,
              verse: firstVerse.number,
            },
            content: <span>First verse video card</span>,
          },
        ],
      });
    });
    await provideContent();
    const hasType = (type: string) =>
      readingState.discoveredContent.value.some((group) =>
        group.results.some((result) => result.contentType === type)
      );
    await waitFor(() => hasType("test_videos") && hasType("test_refs"));
    const handle = await renderSheet();
    await expand(handle);

    expect(pills().map((pill) => pill.textContent)).toEqual([
      "All",
      "Test videos",
      "Test references",
    ]);

    await pick("Test videos");
    expect(discovered()?.textContent).toContain("First verse video card");
    expect(discovered()?.textContent).not.toContain("First verse card");
  });

  it("still shows a verse's content when the compact panel is hidden", async () => {
    await setUp();
    await provideContent();
    await act(async () => {
      state.settings.setDiscoveredContent({ showContent: false });
    });
    const handle = await renderSheet();

    await expand(handle);

    expect(discovered()?.textContent).toContain("First verse card");
  });

  it("isn't shown in a compact embed at phone width", async () => {
    await setUp({ embed: true });
    expect(state.app.isMobile.value).toBe(true);
    await provideContent();
    const handle = await renderSheet();

    await expand(handle);

    expect(discovered()).toBeNull();
  });

  it("isn't shown in a wide compact embed, which uses the sheet but isn't mobile", async () => {
    await setUp({ width: 1200, embed: true });
    expect(state.app.isMobile.value).toBe(false);
    await provideContent();
    const handle = await renderSheet();

    await expand(handle);

    expect(discovered()).toBeNull();
  });
});

describe("BibleReaderToolbar floating chapter nav", () => {
  let container: HTMLDivElement;
  let originalInnerWidth: number;

  beforeEach(() => {
    originalInnerWidth = window.innerWidth;
    window.innerWidth = MOBILE_VIEWPORT_WIDTH;
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    window.innerWidth = originalInnerWidth;
    resetFlingSafeTapForTests();
  });

  async function renderToolbar(): Promise<{
    state: SeedBibleState;
    bookLabel: HTMLButtonElement;
  }> {
    const state = await createTestSeedBibleState();

    // `viewportWidth` seeds from the server's UA-based guess, never
    // `window.innerWidth`, so it has to be corrected the same way the real
    // post-mount effect does — see `SeedBibleStateManager.tsx`.
    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });

    await act(async () => {
      render(
        <TestHost state={state}>
          <BibleReaderToolbar state={state} />
        </TestHost>,
        container
      );
    });

    const bookLabel = container.querySelector<HTMLButtonElement>(
      ".sb-reader-floating-nav-label"
    );
    if (!bookLabel) {
      throw new Error("The floating book/chapter label did not render.");
    }
    return { state, bookLabel };
  }

  const TAP_X = 100;
  const TAP_Y = 700;

  function touchEvent(type: "pointerdown" | "pointerup", x: number) {
    return new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerId: 1,
      pointerType: "touch",
      clientX: x,
      clientY: TAP_Y,
    });
  }

  function tap(
    element: HTMLElement,
    options: { withClick?: boolean; releaseX?: number } = {}
  ) {
    element.dispatchEvent(touchEvent("pointerdown", TAP_X));
    element.dispatchEvent(touchEvent("pointerup", options.releaseX ?? TAP_X));
    if (options.withClick) {
      element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    }
  }

  it("opens the book selector on a tap that lands mid-scroll", async () => {
    const { state, bookLabel } = await renderToolbar();
    expect(state.selector.isOpen.value).toBe(false);

    // Chromium spends the tap that halts a momentum scroll on stopping it: the
    // pointer events arrive but no click follows, so a click-only control sits
    // there doing nothing until the page settles.
    await act(async () => {
      // The helper only treats a tap as fling-stop when a scroll was still
      // coasting; without that, it waits for `click`, which this gesture has
      // none of.
      document.body.dispatchEvent(new Event("scroll", { bubbles: false }));
      tap(bookLabel);
    });

    await waitFor(() => state.selector.isOpen.value);
  });

  it("opens the book selector on an ordinary tap", async () => {
    const { state, bookLabel } = await renderToolbar();

    await act(async () => {
      tap(bookLabel, { withClick: true });
    });

    await waitFor(() => state.selector.isOpen.value);
  });

  it("leaves the book selector closed when the tap becomes a swipe", async () => {
    const { state, bookLabel } = await renderToolbar();

    await act(async () => {
      tap(bookLabel, { releaseX: TAP_X + 140 });
      // Let anything the press started settle, so the assertion isn't just
      // beating an open that was on its way.
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(state.selector.isOpen.value).toBe(false);
  });
});

/**
 * On mobile, the toolbar is the only way into the Today screen from the reader, and it had
 * no coverage at all — the migration replaced an install-on-demand path (and a
 * second, divergent copy in the sidebar) with a single `today.open()` call.
 */
describe("BibleReaderToolbar — the mobile Today tab", () => {
  let container: HTMLDivElement;
  let originalInnerWidth: number;

  beforeEach(() => {
    originalInnerWidth = window.innerWidth;
    // Seeded into `viewportWidth` at creation, so it has to precede the state.
    window.innerWidth = MOBILE_VIEWPORT_WIDTH;
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    window.innerWidth = originalInnerWidth;
  });

  async function renderToolbar() {
    const state = await createTestSeedBibleState();
    // `viewportWidth` seeds from the server's UA-based guess, never
    // `window.innerWidth`, so it has to be corrected the same way the real
    // post-mount effect does — see `SeedBibleStateManager.tsx`.
    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });
    await act(async () => {
      render(
        <TestHost state={state}>
          <BibleReaderToolbar state={state} />
        </TestHost>,
        container
      );
    });
    const tab = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Today"]'
    );
    if (!tab) throw new Error("The Today bottom tab did not render.");
    return { state, tab };
  }

  const tapTab = async (tab: HTMLButtonElement) => {
    await act(async () => {
      tab.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  };

  it("opens the Today screen when tapped", async () => {
    const { state, tab } = await renderToolbar();
    expect(state.today.isOpen.value).toBe(false);

    await tapTab(tab);

    expect(state.today.isOpen.value).toBe(true);
  });

  it("highlights itself while Today is open", async () => {
    const { state, tab } = await renderToolbar();
    const isActive = () =>
      container
        .querySelector('button[aria-label="Today"]')!
        .classList.contains("sb-reader-toolbar-mobile-tab-button-active");
    expect(isActive()).toBe(false);

    await tapTab(tab);
    expect(isActive()).toBe(true);

    // Closing from anywhere else has to un-highlight it too: the tab reads the
    // manager signal rather than tracking its own taps.
    await act(async () => state.today.close());
    expect(isActive()).toBe(false);
  });

  it("closes Today when tapped while Today is showing", async () => {
    const { state, tab } = await renderToolbar();

    await tapTab(tab);
    expect(state.today.isOpen.value).toBe(true);

    await tapTab(tab);
    expect(state.today.isOpen.value).toBe(false);
  });

  it("brings Today back to the front, not closed, when the search panel covers it", async () => {
    const { state, tab } = await renderToolbar();
    await tapTab(tab);
    await act(async () => state.sidebar.openSearchPanel());

    await tapTab(tab);

    expect(state.sidebar.isSearchPanelOpen.value).toBe(false);
    expect(state.today.isOpen.value).toBe(true);
  });

  /**
   * An ordering guard. `openTodayScreen` closes what is on screen before
   * calling `today.open()`; swap those two and the close sweeps away the pane
   * Today just opened, so the tab does nothing visible. Both assertions below
   * have to hold at once to rule that out — verified by making the swap.
   *
   * It deliberately does *not* claim to cover `panes.closeAll()`: on a mobile
   * viewport `openPane` treats every pane as fullscreen and already evicts the
   * others, firing their `onClose` the same way, so removing that call changes
   * nothing observable here.
   */
  it("leaves Today as the only thing covering the reader", async () => {
    const { state, tab } = await renderToolbar();

    await act(async () => {
      state.panes.openPane({
        placement: "fullscreen",
        title: "Jerusalem",
        component: () => <div className="test-pane-body" />,
      });
    });
    expect(state.panes.panes.value).toHaveLength(1);

    await tapTab(tab);

    expect(state.today.isOpen.value).toBe(true);
    const ids = state.panes.panes.value.map((pane) => pane.id);
    expect(ids).toContain(TODAY_PANE_ID);
    expect(ids).toHaveLength(1);
  });
});

/**
 * The mobile bottom bar is fixed at five tabs — Today, You, Bible, Discover,
 * More — and everything else (Saves, Chat, Tabs, extension tools) is
 * reached from the More menu. `?chatFirst=true` does not change that set; on
 * mobile it only lifts Chat to the top of the More menu, and on desktop/laptop
 * it keeps Chat in the labeled toolbar (covered by the desktop suite below).
 */
describe("BibleReaderToolbar — the mobile bottom tab bar", () => {
  let container: HTMLDivElement;
  let originalInnerWidth: number;

  beforeEach(() => {
    originalInnerWidth = window.innerWidth;
    window.innerWidth = MOBILE_VIEWPORT_WIDTH;
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    window.innerWidth = originalInnerWidth;
  });

  async function renderToolbar(options: { chatFirst?: boolean | string } = {}) {
    const state = await createTestSeedBibleState({
      chatFirst: options.chatFirst,
    });
    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });
    await act(async () => {
      render(
        <TestHost state={state}>
          <BibleReaderToolbar state={state} />
        </TestHost>,
        container
      );
    });
    return { state };
  }

  const tabButton = (label: string) =>
    container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);

  const tap = async (button: HTMLButtonElement) => {
    await act(async () => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  };

  const mobileTabLabels = () =>
    Array.from(
      container.querySelectorAll(".sb-reader-toolbar-mobile-tab-label")
    ).map((el) => el.textContent);

  const isActive = (label: string) =>
    tabButton(label)!.classList.contains(
      "sb-reader-toolbar-mobile-tab-button-active"
    );

  const openMore = async () => {
    const moreButton = tabButton("More");
    if (!moreButton) throw new Error("The More button did not render.");
    await tap(moreButton);
  };

  const moreMenuLabels = () =>
    Array.from(container.querySelectorAll(".sb-more-menu-label")).map(
      (el) => el.textContent
    );

  const moreMenuItem = (text: string) => {
    const item = Array.from(
      container.querySelectorAll<HTMLButtonElement>(".sb-more-menu-item")
    ).find((candidate) => candidate.textContent?.includes(text));
    if (!item) throw new Error(`"${text}" was not in the More menu.`);
    return item;
  };

  const registerExtensionTool = async (state: SeedBibleState) => {
    await act(async () => {
      state.tools.registerToolbarTool({
        id: "test-extension-tool",
        priority: 50,
        title: "Extension Tool",
        icon: () => <span>ext</span>,
        isVisible: () => true,
        onSelect: vi.fn(),
      });
    });
  };

  it.each([
    ["without chatFirst", undefined],
    ["with chatFirst=true", true],
  ])("shows exactly the five tabs %s", async (_label, chatFirst) => {
    await renderToolbar({ chatFirst });

    expect(mobileTabLabels()).toEqual([
      "Today",
      "You",
      "Bible",
      "Discover",
      "More",
    ]);
  });

  it.each([
    ["without chatFirst", undefined],
    ["with chatFirst=true", true],
  ])(
    "keeps Saves, Chat and Tabs out of the bar %s",
    async (_label, chatFirst) => {
      await renderToolbar({ chatFirst });

      expect(tabButton("Saves")).toBeNull();
      expect(tabButton("Chat")).toBeNull();
      expect(tabButton("Tabs")).toBeNull();
      expect(tabButton("More")).not.toBeNull();
    }
  );

  it("puts Saves and Tabs in the More menu without chatFirst", async () => {
    await renderToolbar();
    await openMore();

    expect(moreMenuLabels()).toContain("Saves");
    expect(moreMenuLabels()).toContain("Tabs");
  });

  it("puts Saves and Tabs in the More menu with chatFirst too", async () => {
    await renderToolbar({ chatFirst: true });
    await openMore();

    expect(moreMenuLabels()).toContain("Saves");
    expect(moreMenuLabels()).toContain("Tabs");
  });

  it("keeps Chat reachable from the More menu under chatFirst", async () => {
    // Chat-first used to hide Chat from this menu because it had a bottom tab
    // of its own. Now that it does not, hiding it would strand chat with no
    // way in at all on mobile.
    await renderToolbar({ chatFirst: true });
    await openMore();

    expect(moreMenuLabels()).toContain("Chat");
  });

  it("keeps Chat in its own place in the More menu under chatFirst", async () => {
    // Chat-first forces chat *visible*; it does not reorder the menu. The
    // tools are priority-ordered and chat keeps its own slot among them,
    // nearer the More tab than the pinned app items. Labels are in on-screen
    // order, top to bottom, so nearer the tab means later.
    const { state } = await renderToolbar({ chatFirst: true });
    await registerExtensionTool(state);
    await openMore();

    const labels = moreMenuLabels();
    expect(labels).toContain("Chat");
    expect(labels.indexOf("Saves")).toBeLessThan(labels.indexOf("Chat"));
    expect(labels.indexOf("Saves")).toBeLessThan(
      labels.indexOf("Extension Tool")
    );
    expect(labels.indexOf("Tabs")).toBeLessThan(labels.indexOf("Saves"));
  });

  it("keeps extension tools nearer the More tab than the pinned app items without chatFirst", async () => {
    const { state } = await renderToolbar();
    await registerExtensionTool(state);
    await openMore();

    // On-screen order, top to bottom: pinned items, then tools.
    const labels = moreMenuLabels();
    expect(labels.indexOf("Saves")).toBeLessThan(
      labels.indexOf("Extension Tool")
    );
    expect(labels.indexOf("Tabs")).toBeLessThan(labels.indexOf("Saves"));
  });

  it("opens the chat panel from the More menu", async () => {
    // Chat-first, because chat's own `isVisible` wants a provider or an
    // existing chat and this state has neither (see the desktop suite).
    const { state } = await renderToolbar({ chatFirst: true });
    expect(state.sidebar.isChatPanelOpen.value).toBe(false);

    await openMore();
    await tap(moreMenuItem("Chat"));

    expect(state.sidebar.isChatPanelOpen.value).toBe(true);
    expect(container.querySelector(".sb-more-menu")).toBeNull();
  });

  it("highlights More while the chat panel is open", async () => {
    // Chat is reached from More, so More is the only tab that can honestly
    // say where the panel covering the reader came from.
    const { state } = await renderToolbar();
    expect(isActive("More")).toBe(false);

    await act(async () => {
      state.sidebar.openChatPanel();
    });
    expect(isActive("More")).toBe(true);

    await act(async () => {
      state.sidebar.closeChatPanel();
    });
    expect(isActive("More")).toBe(false);
  });

  it("opens Saves from the More menu", async () => {
    const { state } = await renderToolbar();

    await openMore();
    await tap(moreMenuItem("Saves"));

    expect(state.sidebar.isMobileOpen.value).toBe(true);
    expect(state.saves.isFilterActive.value).toBe(true);
    expect(container.querySelector(".sb-more-menu")).toBeNull();
  });

  it("highlights More while Saves is open", async () => {
    const { state } = await renderToolbar();

    await openMore();
    await tap(moreMenuItem("Saves"));

    expect(state.saves.isFilterActive.value).toBe(true);
    expect(isActive("More")).toBe(true);
    expect(isActive("Bible")).toBe(false);
  });

  it("closes Chat when opening Saves from More", async () => {
    const { state } = await renderToolbar({ chatFirst: true });

    await openMore();
    await tap(moreMenuItem("Chat"));
    expect(state.sidebar.isChatPanelOpen.value).toBe(true);

    await openMore();
    await tap(moreMenuItem("Saves"));

    expect(state.sidebar.isChatPanelOpen.value).toBe(false);
    expect(state.saves.isFilterActive.value).toBe(true);
  });

  it("closes Chat when opening Discover, Today, or Bible", async () => {
    const { state } = await renderToolbar({ chatFirst: true });
    const searchTab = tabButton("Discover");
    const todayTab = tabButton("Today");
    const bibleTab = tabButton("Bible");
    if (!searchTab || !todayTab || !bibleTab) {
      throw new Error("Expected the mobile bottom tabs to render.");
    }

    const openChatFromMore = async () => {
      await openMore();
      await tap(moreMenuItem("Chat"));
      expect(state.sidebar.isChatPanelOpen.value).toBe(true);
    };

    await openChatFromMore();
    await tap(searchTab);
    expect(state.sidebar.isChatPanelOpen.value).toBe(false);
    expect(state.app.isDiscoverOpen.value).toBe(true);

    await openChatFromMore();
    await tap(todayTab);
    expect(state.sidebar.isChatPanelOpen.value).toBe(false);
    expect(state.today.isOpen.value).toBe(true);

    await openChatFromMore();
    await tap(bibleTab);
    expect(state.sidebar.isChatPanelOpen.value).toBe(false);
  });

  it.each([["1"], ["yes"], ["false"], ["TRUE "], [""], ["TRUE"]])(
    "shows the same five tabs whatever chatFirst=%j says",
    async (value) => {
      await renderToolbar({ chatFirst: value });

      expect(mobileTabLabels()).toEqual([
        "Today",
        "You",
        "Bible",
        "Discover",
        "More",
      ]);
    }
  );
});

describe("BibleReaderToolbar — chat-first desktop / laptop toolbar", () => {
  let container: HTMLDivElement;
  let originalInnerWidth: number;
  let originalInnerHeight: number;

  beforeEach(() => {
    originalInnerWidth = window.innerWidth;
    originalInnerHeight = window.innerHeight;
    window.innerWidth = 1200;
    window.innerHeight = 900;
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    window.innerWidth = originalInnerWidth;
    window.innerHeight = originalInnerHeight;
  });

  async function renderToolbar(options: { chatFirst?: boolean | string } = {}) {
    const state = await createTestSeedBibleState({
      chatFirst: options.chatFirst,
    });
    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(state.app.isMobile.value).toBe(false);

    await act(async () => {
      render(
        <TestHost state={state}>
          <BibleReaderToolbar state={state} />
        </TestHost>,
        container
      );
    });
    return { state };
  }

  const toolbarButton = (label: string) =>
    container.querySelector<HTMLButtonElement>(
      `.sb-reader-toolbar-labeled button[aria-label="${label}"]`
    );

  const labeledLabels = () =>
    Array.from(
      container.querySelectorAll(
        ".sb-reader-toolbar-labeled .sb-reader-toolbar-button-label"
      )
    ).map((el) => el.textContent);

  it("does not render the mobile bottom tab bar", async () => {
    await renderToolbar({ chatFirst: true });

    expect(
      container.querySelector(".sb-reader-toolbar-mobile-layout")
    ).toBeNull();
    expect(
      container.querySelector(".sb-reader-toolbar-mobile-tab-label")
    ).toBeNull();
  });

  it("keeps Chat available and prominent in the labeled toolbar when chatFirst=true", async () => {
    await renderToolbar({ chatFirst: true });

    expect(toolbarButton("Chat")).not.toBeNull();
    // Chat sits ahead of other controllable tools like Discover.
    const labels = labeledLabels();
    const chatIndex = labels.indexOf("Chat");
    const searchIndex = labels.indexOf("Discover");
    expect(chatIndex).toBeGreaterThanOrEqual(0);
    if (searchIndex >= 0) {
      expect(chatIndex).toBeLessThan(searchIndex);
    }
  });

  const barLabels = () =>
    Array.from(
      container.querySelectorAll(
        ".sb-reader-toolbar-labeled > .sb-reader-toolbar-item > .sb-reader-toolbar-button"
      )
    ).map((el) => el.getAttribute("aria-label"));

  it("shows both Chat and Discover, with no More, when they fit", async () => {
    await renderToolbar({ chatFirst: true });

    expect(barLabels()).toEqual([
      "Previous Chapter",
      "Today",
      "Books",
      "Chat",
      "Discover",
      "Next Chapter",
    ]);
  });

  it("keeps Chat on the bar and puts what doesn't fit in More", async () => {
    const { state } = await renderToolbar({ chatFirst: true });
    await act(async () => {
      state.tools.registerToolbarTool({
        id: "ext-one",
        priority: 1,
        title: "Extension One",
        icon: () => <span>ext-one</span>,
        isVisible: () => true,
        onSelect: vi.fn(),
      });
    });

    expect(barLabels()).toEqual(expect.arrayContaining(["Chat", "More"]));
    expect(barLabels()).not.toContain("Discover");

    await act(async () => {
      toolbarButton("More")!.dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    expect(
      Array.from(container.querySelectorAll(".sb-more-menu-label")).map(
        (el) => el.textContent
      )
    ).toEqual(expect.arrayContaining(["Discover", "Extension One"]));
  });

  it("shows Chat even when there are no providers or chats under chat-first", async () => {
    const { state } = await renderToolbar({ chatFirst: true });

    expect(state.chats.providers.value).toHaveLength(0);
    expect(state.chats.chats.value).toHaveLength(0);
    expect(toolbarButton("Chat")).not.toBeNull();
  });

  it("hides Chat on desktop without chatFirst when there are no providers or chats", async () => {
    const { state } = await renderToolbar();

    expect(state.chats.providers.value).toHaveLength(0);
    expect(state.chats.chats.value).toHaveLength(0);
    expect(toolbarButton("Chat")).toBeNull();
  });

  it("opens the chat panel from the desktop Chat button under chat-first", async () => {
    const { state } = await renderToolbar({ chatFirst: true });
    const chatButton = toolbarButton("Chat");
    if (!chatButton) throw new Error("Desktop Chat button did not render.");

    await act(async () => {
      chatButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(state.sidebar.isChatPanelOpen.value).toBe(true);
  });

  it("does not add a Saves bottom tab on desktop under chat-first", async () => {
    await renderToolbar({ chatFirst: true });

    expect(container.querySelector('button[aria-label="Saves"]')).toBeNull();
  });

  it("ignores non-canonical chatFirst values on desktop", async () => {
    await renderToolbar({ chatFirst: "1" });

    expect(toolbarButton("Chat")).toBeNull();
  });
});

describe("BibleReaderToolbar — chat-first viewport resize", () => {
  let container: HTMLDivElement;
  let originalInnerWidth: number;
  let originalInnerHeight: number;

  beforeEach(() => {
    originalInnerWidth = window.innerWidth;
    originalInnerHeight = window.innerHeight;
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    window.innerWidth = originalInnerWidth;
    window.innerHeight = originalInnerHeight;
  });

  async function mountAtWidth(width: number, chatFirst = true) {
    window.innerWidth = width;
    window.innerHeight = width <= 480 ? 800 : 900;
    const state = await createTestSeedBibleState({ chatFirst });
    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });
    await act(async () => {
      render(
        <TestHost state={state}>
          <BibleReaderToolbar state={state} />
        </TestHost>,
        container
      );
    });
    return state;
  }

  async function resizeTo(width: number) {
    window.innerWidth = width;
    window.innerHeight = width <= 480 ? 800 : 900;
    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });
  }

  const openChatFromMoreMenu = async () => {
    const moreButton = container.querySelector<HTMLButtonElement>(
      'button[aria-label="More"]'
    );
    if (!moreButton) throw new Error("The More button did not render.");
    await act(async () => {
      moreButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const chatItem = Array.from(
      container.querySelectorAll<HTMLButtonElement>(".sb-more-menu-item")
    ).find((item) => item.textContent?.includes("Chat"));
    if (!chatItem) throw new Error("Chat was not in the More menu.");
    await act(async () => {
      chatItem.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  };

  it("moves Chat from the More menu into the labeled toolbar when growing to desktop", async () => {
    const state = await mountAtWidth(MOBILE_VIEWPORT_WIDTH);
    expect(state.app.isMobile.value).toBe(true);
    // Mobile keeps its five tabs whatever chat-first says, so Chat is in the
    // More menu rather than the bar.
    expect(
      container.querySelector(
        '.sb-reader-toolbar-mobile-layout button[aria-label="Chat"]'
      )
    ).toBeNull();

    await resizeTo(1200);
    expect(state.app.isMobile.value).toBe(false);
    expect(
      container.querySelector(".sb-reader-toolbar-mobile-layout")
    ).toBeNull();
    expect(
      container.querySelector(
        '.sb-reader-toolbar-labeled button[aria-label="Chat"]'
      )
    ).not.toBeNull();
  });

  it("falls back to the five mobile tabs when shrinking from desktop", async () => {
    const state = await mountAtWidth(1200);
    expect(state.app.isMobile.value).toBe(false);
    expect(
      container.querySelector(
        '.sb-reader-toolbar-labeled button[aria-label="Chat"]'
      )
    ).not.toBeNull();

    await resizeTo(MOBILE_VIEWPORT_WIDTH);
    expect(state.app.isMobile.value).toBe(true);
    expect(
      Array.from(
        container.querySelectorAll(".sb-reader-toolbar-mobile-tab-label")
      ).map((el) => el.textContent)
    ).toEqual(["Today", "You", "Bible", "Discover", "More"]);
  });

  it("keeps the chat panel open across a mobile ↔ desktop resize under chat-first", async () => {
    const state = await mountAtWidth(MOBILE_VIEWPORT_WIDTH);

    await openChatFromMoreMenu();
    expect(state.sidebar.isChatPanelOpen.value).toBe(true);

    await resizeTo(1200);
    expect(state.sidebar.isChatPanelOpen.value).toBe(true);

    await resizeTo(MOBILE_VIEWPORT_WIDTH);
    expect(state.sidebar.isChatPanelOpen.value).toBe(true);
  });
});

describe("BibleReaderToolbar chapter navigation links", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    // Desktop viewport, so the labelled toolbar renders rather than the mobile
    // floating nav.
    window.innerWidth = 1200;
    window.innerHeight = 900;
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  function chapterLinks(root: ParentNode) {
    return Array.from(root.querySelectorAll("a")).map((a) =>
      a.getAttribute("href")
    );
  }

  it("renders the chapter controls as real links", async () => {
    const state = await createTestSeedBibleState({
      responses: createPrivateEndpointResponses(),
    });

    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });

    await act(async () => {
      render(
        <TestHost state={state}>
          <BibleReaderToolbar state={state} />
        </TestHost>,
        container
      );
    });

    const next = container.querySelector(
      'a[aria-label="Next Chapter"]'
    ) as HTMLAnchorElement | null;

    expect(next).not.toBeNull();
    expect(next?.getAttribute("href")).toBe("/en/AAB/genesis/2");

    // Genesis 1 is the start of the catalog, so "previous" has nowhere to go
    // and stays a disabled button rather than becoming a link to nothing.
    expect(
      container.querySelector('a[aria-label="Previous Chapter"]')
    ).toBeNull();
    expect(
      container.querySelector('button[aria-label="Previous Chapter"]')
    ).not.toBeNull();
  });

  it("stays usable without an error when the last tab closes", async () => {
    const state = await createTestSeedBibleState({
      responses: createPrivateEndpointResponses(),
    });
    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });
    await act(async () => {
      render(
        <TestHost state={state}>
          <BibleReaderToolbar state={state} />
        </TestHost>,
        container
      );
    });
    const nextChapterLink = () =>
      container.querySelector('a[aria-label="Next Chapter"]');
    expect(nextChapterLink()).not.toBeNull();

    const errors: string[] = [];
    const onError = (event: ErrorEvent) => {
      event.preventDefault();
      errors.push(event.message);
    };
    window.addEventListener("error", onError);
    try {
      // Not in `act`, which would run the toolbar's effects in a different
      // order from the browser and hide the error.
      state.tabs.removeTab(state.tabs.selectedTabId.value);
      await waitFor(() => nextChapterLink() === null);
      // The effects run after the frame that follows the re-render.
      await new Promise((resolve) =>
        requestAnimationFrame(() => setTimeout(resolve))
      );
    } finally {
      window.removeEventListener("error", onError);
    }

    expect(errors).toEqual([]);
    const button = (label: string) =>
      container.querySelector<HTMLButtonElement>(
        `button[aria-label="${label}"]`
      );
    // There is no chapter to move from, but everything else still works.
    expect(button("Previous Chapter")?.disabled).toBe(true);
    expect(button("Next Chapter")?.disabled).toBe(true);
    expect(button("Books")?.disabled).toBe(false);
    expect(button("Discover")?.disabled).toBe(false);
  });

  it.each([
    ["desktop", 1200, 'button[aria-label="Books"]'],
    ["mobile", MOBILE_VIEWPORT_WIDTH, ".sb-reader-floating-nav-label"],
  ])(
    "opens a new tab for a chapter picked with no tabs open on %s",
    async (_name, width, booksSelector) => {
      window.innerWidth = width;
      const state = await createTestSeedBibleState({
        responses: createPrivateEndpointResponses(),
      });
      await act(async () => {
        window.dispatchEvent(new Event("resize"));
      });
      await act(async () => {
        state.tabs.removeTab(state.tabs.selectedTabId.value);
      });
      expect(state.tabs.tabs.value).toEqual([]);
      await act(async () => {
        render(
          <TestHost state={state}>
            <BibleReaderToolbar state={state} />
          </TestHost>,
          container
        );
      });

      const books = container.querySelector<HTMLButtonElement>(booksSelector);
      expect(books?.textContent).toContain("Books");
      await act(async () => {
        books!.click();
      });
      expect(state.selector.isOpen.value).toBe(true);
      await waitFor(() => state.selector.selectedTranslationId.value !== null);

      await act(async () => {
        await state.selector.selectChapter("GEN", 2);
      });

      expect(state.selector.isOpen.value).toBe(false);
      expect(state.tabs.tabs.value).toHaveLength(1);
      const tab = state.tabs.tabs.value[0]!;
      expect(state.tabs.selectedTabId.value).toBe(tab.id);
      expect(state.tabsLayout.slots.value.map((slot) => slot.tab?.id)).toEqual([
        tab.id,
      ]);
      expect(tab.readingState.bookId.value).toBe("GEN");
      expect(tab.readingState.chapterNumber.value).toBe(2);
    }
  );

  /**
   * Server-renders the toolbar against a state built here rather than by
   * `createTestSeedBibleState`, which awaits the initial load and would settle
   * the very race these tests are about.
   *
   * `holdCatalog` delays the book catalog until after the chapter has landed.
   * That is the ordering the SSR guard has to survive: the two are independent
   * un-awaited requests, and the catalog is only *usually* the faster one.
   */
  async function renderToolbarOnServer({ holdCatalog = false } = {}) {
    const { renderToStringAsync } = await import("preact-render-to-string");
    const { Suspense } = await import("preact/compat");
    const { createSeedBibleState } =
      await import("@packages/seed-bible/seed-bible/managers/SeedBibleStateManager");

    // Installs the fetch mock and initializes i18n. Its own state is discarded:
    // the data manager — and so the catalog cache — is built per state, so
    // nothing it fetched can warm the one under test.
    await createTestSeedBibleState({
      responses: createPrivateEndpointResponses(),
    });

    const responses = createPrivateEndpointResponses();
    const booksUrl = makeUrl("/api/AAB/books.json", PRIVATE_API_ENDPOINT);
    const previousFetch = globalThis.fetch;

    let state: SeedBibleState | null = null;
    let renderStarted = false;
    const chapterHasSettled = () =>
      !!state?.tabs.tabs.value[0]?.readingState.initialChapterLoadSettled.value;

    globalThis.fetch = (async (url: string) => {
      const response = responses[url];
      if (!response) {
        throw new Error(`No mocked response for ${url}`);
      }
      // Held across the whole first render pass, so the guard has to decide
      // while the catalog is genuinely still in flight.
      if (holdCatalog && url === booksUrl) {
        await waitFor(() => renderStarted, 2000);
      }
      return response;
    }) as typeof globalThis.fetch;

    // Set before the state is built: the catalog latch is armed at
    // construction, and the toolbar's suspend is server-only.
    import.meta.env.SSR = true;

    // Same origin as jsdom's document: `TabsManager` echoes the reading
    // position back into the URL on mount, and jsdom rejects a cross-origin
    // `replaceState`. A real server render has no `window` at all, so that
    // write is a no-op there.
    state = createSeedBibleState({
      initialHref: `${window.location.origin}/en/AAB/genesis/1`,
    });

    try {
      await state.i18n.ready;

      // Let the chapter finish first. That is the ordering the SSR guard has to
      // survive, and it is not the default here — the mocked chapter response
      // otherwise lands well after the render has already begun, so the guard
      // would suspend for the right reason by accident and prove nothing.
      if (holdCatalog) {
        await waitFor(chapterHasSettled, 2000);
      }
      renderStarted = true;

      const html = await renderToStringAsync(
        <TestHost state={state}>
          <Suspense fallback={null}>
            <BibleReaderToolbar state={state} />
          </Suspense>
        </TestHost>
      );
      return new DOMParser().parseFromString(html, "text/html");
    } finally {
      delete import.meta.env.SSR;
      globalThis.fetch = previousFetch;
      for (const tab of state.tabs.tabs.value) {
        tab.readingState.dispose();
      }
      state.navigation.dispose();
    }
  }

  it("puts the chapter links in the server-rendered HTML", async () => {
    // The point of the whole feature: a crawler fetching a chapter page has to
    // find a followable link to the next chapter in the markup it is served.
    //
    // The toolbar sits outside the reader's Suspense boundary, so without the
    // SSR suspend it renders in the first synchronous pass — before the book
    // catalog names where "next" leads — and the arrows serialize as disabled
    // buttons with no links out of the page.
    const parsed = await renderToolbarOnServer();

    expect(chapterLinks(parsed)).toContain("/en/AAB/genesis/2");
  });

  it("still server-renders the links when the catalog arrives after the chapter", async () => {
    // The catalog and the chapter are separate, un-awaited requests, so the
    // chapter can win. When it does, the first latch flips while the catalog is
    // still in flight — and a guard watching only that latch stops suspending
    // and serializes a page with no way out of it.
    const parsed = await renderToolbarOnServer({ holdCatalog: true });

    expect(chapterLinks(parsed)).toContain("/en/AAB/genesis/2");
  });
});

describe("BibleReaderToolbar — compact embed", () => {
  let container: HTMLDivElement;
  let originalInnerWidth: number;

  beforeEach(() => {
    originalInnerWidth = window.innerWidth;
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    window.innerWidth = originalInnerWidth;
  });

  async function renderToolbar(options: {
    width: number;
    embed?: boolean | string;
  }) {
    window.innerWidth = options.width;
    const state = await createTestSeedBibleState({
      responses: createPrivateEndpointResponses(),
      embed: options.embed,
    });

    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });

    await act(async () => {
      render(
        <TestHost state={state}>
          <BibleReaderToolbar state={state} />
        </TestHost>,
        container
      );
    });

    return state;
  }

  it.each([
    ["embed=true", true],
    ["embed=minimal", "minimal"],
  ] as const)(
    "shows the floating chapter nav and hides the bottom tabs for %s",
    async (_label, embed) => {
      await renderToolbar({ width: MOBILE_VIEWPORT_WIDTH, embed });

      expect(container.querySelector(".sb-reader-floating-nav")).not.toBeNull();
      expect(
        container.querySelector(".sb-reader-floating-nav-label")
      ).not.toBeNull();
      expect(
        container.querySelector(".sb-reader-toolbar-mobile-tab")
      ).toBeNull();
      expect(container.querySelector(".sb-reader-toolbar")).toBeNull();
    }
  );

  it("has no stop button for a playing playlist on a phone", async () => {
    const state = await renderToolbar({ width: MOBILE_VIEWPORT_WIDTH });
    await act(async () => {
      state.playlists.startPlaying(
        {
          id: "p",
          title: "P",
          description: null,
          items: [
            {
              type: "bible-verse",
              ref: { bookId: "GEN", chapter: 1, verse: 1 },
            },
          ],
        },
        0,
        { history: false, openItem: true }
      );
    });

    expect(
      container.querySelector(".sb-reader-floating-nav-label")?.textContent
    ).toContain("1:1");
    expect(container.querySelector('[aria-label="Stop"]')).toBeNull();
  });

  it("offers the way back and steps through chapters on a phone while a link has the reader away from the step", async () => {
    const state = await renderToolbar({ width: MOBILE_VIEWPORT_WIDTH });
    await act(async () => {
      state.playlists.startPlaying(
        {
          id: "p",
          title: "P",
          description: null,
          items: [
            {
              type: "bible-verse",
              ref: { bookId: "GEN", chapter: 1, verse: 1 },
              note: "<p>A note</p>",
            },
            { type: "bible-verse", ref: { bookId: "GEN", chapter: 2 } },
          ],
        },
        0,
        { history: false, openItem: true }
      );
    });
    const playing = state.playlists.playing.value!;
    const returnBar = () =>
      container.querySelector<HTMLButtonElement>(".sb-playlist-return-bar");
    const nav = () => container.querySelector(".sb-reader-floating-nav")!;
    expect(returnBar()).toBeNull();
    expect(nav().querySelector('[aria-label="Next"]')).not.toBeNull();

    await act(() => playing.visitReference({ book: "EXO", chapter: 3 }));

    expect(returnBar()?.textContent).toContain("Go back to where you were");
    // The bar takes the note sheet's place.
    expect(container.querySelector(".sb-scripture-note-sheet")).toBeNull();
    expect(nav().querySelector('[aria-label="Next"]')).toBeNull();
    expect(nav().querySelector('[aria-label="Next Chapter"]')).not.toBeNull();
    expect(
      nav().querySelector('[aria-label="Previous Chapter"]')
    ).not.toBeNull();

    await act(async () => returnBar()!.click());

    expect(playing.awayFromStep.value).toBe(false);
    expect(returnBar()).toBeNull();
    expect(nav().querySelector('[aria-label="Next"]')).not.toBeNull();
  });

  it("reserves room below the chapter for a playing passage's note sheet", async () => {
    // jsdom does no layout and has no ResizeObserver: stand in for both, with
    // the nav 50px tall and the note sheet above it 300px.
    const originalResizeObserver = globalThis.ResizeObserver;
    const originalOffsetHeight = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "offsetHeight"
    );
    const resizeCallbacks: (() => void)[] = [];
    globalThis.ResizeObserver = class {
      constructor(callback: () => void) {
        resizeCallbacks.push(callback);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
      configurable: true,
      get(this: HTMLElement) {
        if (this.classList.contains("sb-scripture-note-sheet")) return 300;
        if (this.classList.contains("sb-reader-floating-nav")) return 50;
        return 0;
      },
    });
    const inset = () =>
      document.documentElement.style.getPropertyValue(
        "--sb-reader-bottom-inset"
      );

    try {
      const state = await renderToolbar({
        width: MOBILE_VIEWPORT_WIDTH,
        embed: true,
      });
      await act(async () => {
        state.playlists.startPlaying(
          {
            id: "p",
            title: "P",
            description: null,
            items: [
              {
                type: "bible-verse",
                ref: { bookId: "GEN", chapter: 1, verse: 1 },
                note: "<p>A long note</p>",
              },
            ],
          },
          0,
          { history: false, openItem: true }
        );
      });
      expect(
        container.querySelector(".sb-scripture-note-sheet")
      ).not.toBeNull();

      // Nav + note sheet + the 48px breathing gap.
      const deadline = Date.now() + 2000;
      while (inset() !== "398px" && Date.now() < deadline) {
        await act(async () => {
          resizeCallbacks.forEach((callback) => callback());
          await new Promise((resolve) => setTimeout(resolve, 20));
        });
      }
      expect(inset()).toBe("398px");
    } finally {
      if (originalResizeObserver) {
        globalThis.ResizeObserver = originalResizeObserver;
      } else {
        // @ts-expect-error -- restore absence; jsdom has no ResizeObserver
        delete globalThis.ResizeObserver;
      }
      if (originalOffsetHeight) {
        Object.defineProperty(
          HTMLElement.prototype,
          "offsetHeight",
          originalOffsetHeight
        );
      }
      document.documentElement.style.removeProperty("--sb-reader-bottom-inset");
    }
  });

  it("measures the phone's tab bar apart from the chapter pill above it", async () => {
    // Scrolling the reader down slides only the tab bar off the screen, so
    // chrome riding on the pill (the playlist editor's bars) needs its height
    // alone. jsdom does no layout: the pill is 50px, the tab bar 70px.
    const originalResizeObserver = globalThis.ResizeObserver;
    const originalOffsetHeight = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "offsetHeight"
    );
    const resizeCallbacks: (() => void)[] = [];
    globalThis.ResizeObserver = class {
      constructor(callback: () => void) {
        resizeCallbacks.push(callback);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
      configurable: true,
      get(this: HTMLElement) {
        if (this.classList.contains("sb-reader-floating-nav")) return 50;
        if (this.classList.contains("sb-reader-toolbar")) return 70;
        return 0;
      },
    });
    const value = (name: string) =>
      document.documentElement.style.getPropertyValue(name);

    try {
      await renderToolbar({ width: MOBILE_VIEWPORT_WIDTH });
      expect(container.querySelector(".sb-reader-floating-nav")).not.toBeNull();
      expect(container.querySelector(".sb-reader-toolbar")).not.toBeNull();

      const deadline = Date.now() + 2000;
      while (
        value("--sb-reader-bottom-tabs") !== "70px" &&
        Date.now() < deadline
      ) {
        await act(async () => {
          resizeCallbacks.forEach((callback) => callback());
          await new Promise((resolve) => setTimeout(resolve, 20));
        });
      }
      expect(value("--sb-reader-bottom-chrome")).toBe("120px");
      expect(value("--sb-reader-bottom-tabs")).toBe("70px");
    } finally {
      if (originalResizeObserver) {
        globalThis.ResizeObserver = originalResizeObserver;
      } else {
        // @ts-expect-error -- restore absence; jsdom has no ResizeObserver
        delete globalThis.ResizeObserver;
      }
      if (originalOffsetHeight) {
        Object.defineProperty(
          HTMLElement.prototype,
          "offsetHeight",
          originalOffsetHeight
        );
      }
      for (const name of [
        "--sb-reader-bottom-inset",
        "--sb-reader-bottom-chrome",
        "--sb-reader-bottom-tabs",
      ]) {
        document.documentElement.style.removeProperty(name);
      }
    }
  });

  it("keeps the bars' height apart from the phone's verse sheet", async () => {
    // The inline video docked on a sideways phone sizes itself from the bars,
    // so the verse sheet must cover it rather than shrink it. jsdom does no
    // layout: the pill is 50px, the tab bar 70px, the verse sheet 300px.
    const originalResizeObserver = globalThis.ResizeObserver;
    const originalOffsetHeight = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "offsetHeight"
    );
    const resizeCallbacks: (() => void)[] = [];
    globalThis.ResizeObserver = class {
      constructor(callback: () => void) {
        resizeCallbacks.push(callback);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
      configurable: true,
      get(this: HTMLElement) {
        if (this.classList.contains("sb-verse-toolbar-mobile")) return 300;
        if (this.classList.contains("sb-reader-floating-nav")) return 50;
        if (this.classList.contains("sb-reader-toolbar")) return 70;
        return 0;
      },
    });
    const value = (name: string) =>
      document.documentElement.style.getPropertyValue(name);
    const waitForValue = async (name: string, expected: string) => {
      const deadline = Date.now() + 2000;
      while (value(name) !== expected && Date.now() < deadline) {
        await act(async () => {
          resizeCallbacks.forEach((callback) => callback());
          await new Promise((resolve) => setTimeout(resolve, 20));
        });
      }
    };

    try {
      const state = await renderToolbar({ width: MOBILE_VIEWPORT_WIDTH });
      await waitForValue("--sb-reader-bottom-bars", "120px");
      expect(value("--sb-reader-bottom-bars")).toBe("120px");

      const readingState =
        state.app.currentReadingState.value!.tab.readingState;
      const deadline = Date.now() + 2000;
      while (!readingState.chapterData.value && Date.now() < deadline) {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 20));
        });
      }
      const chapter = readingState.chapterData.value!;
      const verse = chapter.chapter.content.find(
        (entry): entry is ChapterVerse => entry.type === "verse"
      )!;
      await act(async () => {
        readingState.selectVerse(
          {
            bookId: chapter.book.id,
            chapterNumber: chapter.chapter.number,
            verse,
            translationId: chapter.translation.id,
          },
          10,
          10
        );
      });
      expect(
        container.querySelector(".sb-verse-toolbar-mobile")
      ).not.toBeNull();

      await waitForValue("--sb-reader-bottom-chrome", "300px");
      expect(value("--sb-reader-bottom-chrome")).toBe("300px");
      expect(value("--sb-reader-bottom-bars")).toBe("120px");
    } finally {
      if (originalResizeObserver) {
        globalThis.ResizeObserver = originalResizeObserver;
      } else {
        // @ts-expect-error -- restore absence; jsdom has no ResizeObserver
        delete globalThis.ResizeObserver;
      }
      if (originalOffsetHeight) {
        Object.defineProperty(
          HTMLElement.prototype,
          "offsetHeight",
          originalOffsetHeight
        );
      }
      for (const name of [
        "--sb-reader-bottom-inset",
        "--sb-reader-bottom-chrome",
        "--sb-reader-bottom-tabs",
        "--sb-reader-bottom-bars",
      ]) {
        document.documentElement.style.removeProperty(name);
      }
    }
  });

  it("reuses the compact chapter nav on a wide viewport too", async () => {
    await renderToolbar({ width: 1000, embed: true });

    expect(container.querySelector(".sb-reader-floating-nav")).not.toBeNull();
    expect(container.querySelector(".sb-reader-toolbar-labeled")).toBeNull();
    expect(container.querySelector(".sb-reader-toolbar-mobile-tab")).toBeNull();
  });

  it("leaves the full toolbar alone when embed is a non-canonical value", async () => {
    await renderToolbar({ width: MOBILE_VIEWPORT_WIDTH, embed: "1" });

    expect(
      container.querySelectorAll(".sb-reader-toolbar-mobile-tab").length
    ).toBeGreaterThan(0);
  });

  it("keeps share on the verse toolbar and drops the other verse actions", async () => {
    const state = await renderToolbar({
      width: MOBILE_VIEWPORT_WIDTH,
      embed: true,
    });
    const readingState = state.app.currentReadingState.value!.tab.readingState;
    const chapter = readingState.chapterData.value!;
    const firstVerse = chapter.chapter.content.find(
      (entry): entry is ChapterVerse =>
        !!entry &&
        typeof entry === "object" &&
        (entry as { type?: string }).type === "verse"
    )!;

    await act(async () => {
      readingState.selectVerse(
        {
          bookId: chapter.book.id,
          chapterNumber: chapter.chapter.number,
          verse: firstVerse,
          translationId: chapter.translation.id,
        },
        10,
        10
      );
    });

    const labels = Array.from(
      container.querySelectorAll(".sb-verse-toolbar-action")
    ).map((button) => button.getAttribute("aria-label"));

    expect(labels).toContain("Share");
    expect(labels).not.toContain("Highlight selection");
    expect(labels).not.toContain("Save");
    expect(labels).not.toContain("Note");
    expect(labels).not.toContain("Cancel");
    // Share fits on the first row, so there is nothing the swipe
    // hint could reveal.
    expect(container.querySelector(".sb-verse-toolbar-overflow")).toBeNull();
    expect(container.querySelector(".sb-verse-toolbar-swipe-hint")).toBeNull();
  });
});

describe("BibleReaderToolbar — a playing passage's hidden note on desktop", () => {
  let container: HTMLDivElement;
  let originalInnerWidth: number;

  beforeEach(() => {
    originalInnerWidth = window.innerWidth;
    window.innerWidth = 1200;
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    window.innerWidth = originalInnerWidth;
  });

  it("has no stop button for a playing playlist", async () => {
    const state = await createTestSeedBibleState();
    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });
    await act(async () => {
      render(
        <TestHost state={state}>
          <BibleReaderToolbar state={state} />
        </TestHost>,
        container
      );
    });
    await act(async () => {
      state.playlists.startPlaying(
        {
          id: "p",
          title: "P",
          description: null,
          items: [
            {
              type: "bible-verse",
              ref: { bookId: "GEN", chapter: 1, verse: 1 },
            },
            {
              type: "bible-verse",
              ref: { bookId: "GEN", chapter: 1, verse: 2 },
            },
          ],
        },
        0,
        { history: false }
      );
    });

    expect(container.querySelector(".sb-reader-toolbar")).not.toBeNull();
    expect(container.querySelector('[aria-label="Next"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="Stop"]')).toBeNull();
  });

  it("offers the way back atop the toolbar and steps through chapters while a link has the reader away from the step", async () => {
    const state = await createTestSeedBibleState();
    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });
    await act(async () => {
      render(
        <TestHost state={state}>
          <BibleReaderToolbar state={state} />
        </TestHost>,
        container
      );
    });
    await act(async () => {
      state.playlists.startPlaying(
        {
          id: "p",
          title: "P",
          description: null,
          items: [
            { type: "bible-verse", ref: { bookId: "GEN", chapter: 1 } },
            { type: "bible-verse", ref: { bookId: "GEN", chapter: 2 } },
          ],
        },
        0,
        { history: false }
      );
    });
    const playing = state.playlists.playing.value!;
    const toolbar = () => container.querySelector(".sb-reader-toolbar")!;
    const returnBar = () =>
      toolbar().querySelector<HTMLButtonElement>(".sb-playlist-return-bar");

    await act(() => playing.visitReference({ book: "EXO", chapter: 3 }));

    expect(returnBar()?.textContent).toContain("Go back to where you were");
    expect(toolbar().classList).toContain("sb-reader-toolbar-has-group-bar");
    expect(container.querySelector('[aria-label="Next"]')).toBeNull();
    expect(
      container.querySelector('[aria-label="Next Chapter"]')
    ).not.toBeNull();

    await act(async () => returnBar()!.click());

    expect(returnBar()).toBeNull();
    expect(container.querySelector('[aria-label="Next"]')).not.toBeNull();
  });

  it("keeps the way back with the playlist's tab, through a visit to another", async () => {
    const state = await createTestSeedBibleState();
    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });
    await act(async () => {
      render(
        <TestHost state={state}>
          <BibleReaderToolbar state={state} />
        </TestHost>,
        container
      );
    });
    const playlistTab = state.tabs.tabs.value[0]!;
    await act(async () => {
      state.playlists.startPlaying(
        {
          id: "p",
          title: "P",
          description: null,
          items: [{ type: "bible-verse", ref: { bookId: "GEN", chapter: 1 } }],
        },
        0,
        { history: false }
      );
    });
    const playing = state.playlists.playing.value!;
    await act(() => playing.visitReference({ book: "EXO", chapter: 3 }));
    const returnBar = () => container.querySelector(".sb-playlist-return-bar");
    expect(returnBar()).not.toBeNull();

    const other = state.tabs.addTab();
    await act(async () => {
      state.tabs.selectedTabId.value = other.id;
    });

    // Not offered here, where it would move a reader that isn't on screen.
    expect(returnBar()).toBeNull();

    await act(async () => {
      state.tabs.selectedTabId.value = playlistTab.id;
    });
    expect(returnBar()).not.toBeNull();
  });

  it("offers Show note on the toolbar itself once the note is hidden", async () => {
    const state = await createTestSeedBibleState();
    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(state.app.isMobile.value).toBe(false);
    await act(async () => {
      render(
        <TestHost state={state}>
          <BibleReaderToolbar state={state} />
        </TestHost>,
        container
      );
    });
    await act(async () => {
      state.playlists.startPlaying(
        {
          id: "p",
          title: "P",
          description: null,
          items: [
            {
              type: "bible-verse",
              ref: { bookId: "GEN", chapter: 1, verse: 1 },
              note: "<p>A note</p>",
            },
          ],
        },
        0,
        { history: false }
      );
    });
    const playing = state.playlists.playing.value!;
    const showNote = () =>
      container.querySelector<HTMLButtonElement>(
        ".sb-reader-toolbar .sb-scripture-note-show-tab"
      );
    expect(showNote()).toBeNull();

    act(() => playing.setNoteExpanded(false));
    expect(showNote()?.textContent).toContain("Show note");

    // The way back takes its spot while a link has the reader elsewhere.
    await act(() => playing.visitReference({ book: "EXO", chapter: 3 }));
    expect(container.querySelector(".sb-playlist-return-bar")).not.toBeNull();
    expect(showNote()).toBeNull();
    await act(async () => {
      container
        .querySelector<HTMLButtonElement>(".sb-playlist-return-bar")!
        .click();
    });
    expect(showNote()?.textContent).toContain("Show note");

    act(() => showNote()!.click());
    expect(playing.noteExpanded.value).toBe(true);
    expect(showNote()).toBeNull();
  });

  it("carries a playlist scripture step's note and bars on the toolbar, and hides on the editor's other pages", async () => {
    const state = await createTestSeedBibleState();
    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(state.app.isMobile.value).toBe(false);
    await act(async () => {
      state.playlists.editPlaylist({
        id: "playlist_1",
        recordName: "user-1",
        authorUserId: "user-1",
        title: "Psalms",
        description: null,
        items: [
          {
            type: "bible-verse",
            ref: { bookId: "GEN", chapter: 1 },
            noteTitle: "Beginnings",
            note: "<p>A note</p>",
          },
          { type: "html", html: "<p>Reflect</p>" },
        ],
        createdAtMs: 1,
        updatedAtMs: 1,
      });
    });
    await act(async () => {
      render(
        <TestHost state={state}>
          <BibleReaderToolbar state={state} />
        </TestHost>,
        container
      );
    });
    const toolbar = () => container.querySelector(".sb-reader-toolbar");

    // The step list covers the reader.
    expect(toolbar()).toBeNull();

    await act(async () => state.playlists.selectEditorStep(0));
    const stack = toolbar()?.querySelector(".sb-pe-toolbar-stack");
    expect(
      stack?.querySelector(".sb-scripture-note-sheet-header")?.textContent
    ).toContain("Beginnings");

    // Picking verses puts the highlight bar above the note.
    const readingState = state.app.currentReadingState.value!.tab.readingState;
    await act(async () => {
      readingState.selectedVerses.value = [
        {
          bookId: "GEN",
          chapterNumber: 1,
          verse: { type: "verse", number: 2, content: [] },
          translationId: "BSB",
        },
      ];
    });
    const children = Array.from(
      toolbar()!.querySelector(".sb-pe-toolbar-stack")!.children
    );
    const pickBar = children.findIndex((el) =>
      el.textContent?.includes("Highlight verse 2")
    );
    const note = children.findIndex((el) =>
      el.classList.contains("sb-pe-note-sheet")
    );
    expect(pickBar).toBeGreaterThanOrEqual(0);
    expect(pickBar).toBeLessThan(note);

    // A note step's card covers the reader.
    await act(async () => state.playlists.selectEditorStep(1));
    expect(toolbar()).toBeNull();
  });
});

describe("BibleReaderToolbar — answers to a playing question in a shared session", () => {
  let container: HTMLDivElement;
  let originalInnerWidth: number;

  beforeEach(() => {
    originalInnerWidth = window.innerWidth;
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    window.innerWidth = originalInnerWidth;
  });

  async function playQuestion(options: { width: number; shared: boolean }) {
    window.innerWidth = options.width;
    const state = await createTestSeedBibleState();
    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });
    const tab = state.app.currentReadingState.value!.tab;
    if (options.shared) {
      tab.sharedSession = {
        id: "group-abc",
        options: signal({
          allowedNavigators: null,
          allowedDecorators: null,
          hostUserId: null,
          coHostUserIds: null,
          highlightDurationSeconds: 16,
          shareTranslation: true,
          endedAt: null,
        }),
        localSessionId: signal("user-me"),
        userCanDecorate: () => true,
        userCanNavigate: () => true,
        isHost: () => false,
        readingState: tab.readingState,
        allUsers: signal([]),
        connectedUsers: signal([]),
        currentUser: signal(null),
        participantPositions: signal(new Map()),
        questionAnswers: signal([
          {
            stepKey: "p#0",
            authorId: "user-maria",
            text: "In the waiting room.",
            updatedAtMs: 1,
            name: "Maria",
            pictureUrl: null,
            visual: {
              color: "#3b6fb6",
              defaultIcon: "pets",
              colorName: "blue",
            },
          },
        ]),
        setQuestionAnswer: vi.fn(),
        // With the group, so its bar stays out of the way.
        isAwayFromGroup: signal(false),
        follow: signal(null),
        incomingComeBackRequest: signal(null),
        audioOffer: signal(null),
        leadsSharedAudio: signal(false),
        isListeningAlong: signal(false),
        isListeningOnOwn: signal(false),
        document: {} as never,
        updateOptions: vi.fn(),
        dispose: vi.fn(),
      } as unknown as NonNullable<typeof tab.sharedSession>;
    }
    await act(async () => {
      render(
        <TestHost state={state}>
          <BibleReaderToolbar state={state} />
        </TestHost>,
        container
      );
    });
    await act(async () => {
      state.playlists.startPlaying(
        {
          id: "p",
          title: "P",
          description: null,
          items: [
            { type: "html", html: "<p>Where?</p>", question: {} },
            { type: "html", html: "<p>Pray</p>" },
          ],
        },
        0,
        { history: false, openItem: true }
      );
    });
    return state;
  }

  const sheet = () => container.querySelector(".sb-question-answers");

  it("rides on a phone's chapter pill", async () => {
    await playQuestion({ width: MOBILE_VIEWPORT_WIDTH, shared: true });

    expect(
      container.querySelector(".sb-reader-floating-nav .sb-question-answers")
        ?.textContent
    ).toContain("1 answer");
  });

  it("stacks above the toolbar on desktop", async () => {
    await playQuestion({ width: 1200, shared: true });

    expect(
      container.querySelector(".sb-reader-toolbar .sb-pe-toolbar-stack")
        ?.textContent
    ).toContain("1 answer");
  });

  it("isn't offered outside a shared session, or on a step that isn't a question", async () => {
    await playQuestion({ width: MOBILE_VIEWPORT_WIDTH, shared: false });
    expect(sheet()).toBeNull();

    render(null, container);
    const shared = await playQuestion({
      width: MOBILE_VIEWPORT_WIDTH,
      shared: true,
    });
    await act(async () => shared.playlists.playing.value!.next());
    expect(sheet()).toBeNull();
  });
});

describe("BibleReaderToolbar — away from the session group", () => {
  let container: HTMLDivElement;
  let originalInnerWidth: number;

  beforeEach(() => {
    originalInnerWidth = window.innerWidth;
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    window.innerWidth = originalInnerWidth;
  });

  /**
   * Puts the selected tab in a session whose group is on Exodus 2. The host is
   * a connected peer; `isAwayFromGroup` stands in for the session's own
   * comparison, which `SessionsManager.test.ts` covers.
   */
  async function renderInSession(
    viewportWidth: number,
    away: boolean,
    {
      askedToComeBack = false,
      offeredAudio = false,
      leadingAudio = false,
      listening = null as "with-group" | "on-own" | null,
      following = null as "active" | "paused" | null,
    } = {}
  ) {
    window.innerWidth = viewportWidth;
    const state = await createTestSeedBibleState({
      responses: createPrivateEndpointResponses(),
    });
    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });

    const tab = state.app.currentReadingState.value!.tab;
    await waitFor(() => !!tab.readingState.translationBooks.value);
    const isAwayFromGroup = signal(away);
    const incomingComeBackRequest = signal(
      askedToComeBack
        ? {
            id: "request-1",
            fromConnectionId: "conn-host",
            fromUserId: "host-user",
            sentAtMs: Date.now(),
          }
        : null
    );
    const rejoinGroup = vi.fn(async () => {
      isAwayFromGroup.value = false;
      incomingComeBackRequest.value = null;
    });
    const dismissComeBackRequest = vi.fn(() => {
      incomingComeBackRequest.value = null;
    });
    const follow = signal<{
      connectionId: string;
      status: "active" | "paused";
    } | null>(
      following ? { connectionId: "conn-host", status: following } : null
    );
    const stopFollowing = vi.fn(() => {
      follow.value = null;
    });
    const resumeFollowing = vi.fn(() => {
      if (follow.value) {
        follow.value = { ...follow.value, status: "active" };
      }
    });
    const audioOffer = signal(
      offeredAudio
        ? {
            playing: true,
            bookId: "EXO",
            chapterNumber: 2,
            translationId: "AAB",
            position: 0,
            unit: "seconds" as const,
            verseNumber: null,
            updatedAtMs: Date.now(),
            id: "audio-1",
            fromConnectionId: "conn-host",
          }
        : null
    );
    const listenAlong = vi.fn(() => {
      audioOffer.value = null;
    });
    const dismissAudioOffer = vi.fn(() => {
      audioOffer.value = null;
    });
    const leadsSharedAudio = signal(leadingAudio);
    const sharedAudio = signal(
      leadingAudio || listening
        ? {
            playing: false,
            bookId: "EXO",
            chapterNumber: 2,
            translationId: "AAB",
            position: 0,
            unit: "seconds" as const,
            verseNumber: null,
            updatedAtMs: Date.now(),
            id: "audio-1",
            fromConnectionId: leadingAudio ? "conn-self" : "conn-host",
          }
        : null
    );
    const isListeningAlong = signal(listening !== null);
    const isListeningOnOwn = signal(listening === "on-own");
    const rejoinGroupAudio = vi.fn(() => {
      isListeningOnOwn.value = false;
    });
    const audioListeners = signal<ConnectedSessionUser[]>([]);
    tab.sharedSession = {
      id: "group-abc",
      options: signal({
        allowedNavigators: ["host-user"],
        allowedDecorators: null,
        hostUserId: "host-user",
        coHostUserIds: null,
        highlightDurationSeconds: 16,
        shareTranslation: true,
        endedAt: null,
      }),
      localSessionId: signal("user-1"),
      userCanDecorate: () => true,
      userCanNavigate: (id: string) => id === "host-user",
      isHost: () => false,
      readingState: tab.readingState,
      allUsers: signal([]),
      connectedUsers: signal([
        {
          isSelf: false,
          connectionId: "conn-host",
          userId: "host-user",
          profile: { name: "Grace" },
          visual: {
            defaultIcon: "pets",
            color: "#8B5CF6",
            colorName: "purple",
          },
          isActive: true,
          joinedAtMs: null,
        },
      ]),
      currentUser: signal(null),
      groupPosition: signal({
        translationId: "AAB",
        bookId: "EXO",
        chapterNumber: 2,
        scrollToVerse: null,
      }),
      isAwayFromGroup,
      rejoinGroup,
      incomingComeBackRequest,
      dismissComeBackRequest,
      follow,
      stopFollowing,
      resumeFollowing,
      audioOffer,
      listenAlong,
      dismissAudioOffer,
      leadsSharedAudio,
      sharedAudio,
      audioListeners,
      isListeningAlong,
      isListeningOnOwn,
      rejoinGroupAudio,
      document: {} as never,
      updateOptions: vi.fn(),
      dispose: vi.fn(),
    } as unknown as NonNullable<typeof tab.sharedSession>;

    await act(async () => {
      render(
        <TestHost state={state}>
          <BibleReaderToolbar state={state} />
        </TestHost>,
        container
      );
    });

    return {
      state,
      rejoinGroup,
      dismissComeBackRequest,
      stopFollowing,
      resumeFollowing,
      listenAlong,
      dismissAudioOffer,
      audioListeners,
      rejoinGroupAudio,
    };
  }

  const groupBar = () =>
    container.querySelector<HTMLElement>(".sb-session-group-bar");

  it("shows where the group is above the chapter nav on mobile and rejoins it", async () => {
    const { rejoinGroup } = await renderInSession(MOBILE_VIEWPORT_WIDTH, true);

    const bar = groupBar();
    expect(bar).not.toBeNull();
    expect(bar!.parentElement?.classList).toContain("sb-reader-floating-nav");
    expect(bar!.textContent).toContain("Group is on Exodus 2");
    // The person leading the group is shown beside the label.
    expect(bar!.querySelectorAll(".sb-session-group-bar-leader")).toHaveLength(
      1
    );

    const rejoin = bar!.querySelector<HTMLButtonElement>(
      ".sb-session-group-bar-rejoin"
    )!;
    expect(rejoin.getAttribute("aria-label")).toBe(
      "Rejoin the group at Exodus 2"
    );
    await act(async () => {
      rejoin.click();
    });

    expect(rejoinGroup).toHaveBeenCalledTimes(1);
    expect(groupBar()).toBeNull();
  });

  /** Plays a two-passage playlist, then follows a link away from its step. */
  async function playAndFollowLink(state: SeedBibleState) {
    await act(async () => {
      state.playlists.startPlaying(
        {
          id: "p",
          title: "P",
          description: null,
          items: [
            { type: "bible-verse", ref: { bookId: "GEN", chapter: 1 } },
            { type: "bible-verse", ref: { bookId: "GEN", chapter: 2 } },
          ],
        },
        0,
        { history: false, openItem: true }
      );
    });
    const playing = state.playlists.playing.value!;
    await waitFor(() => !!playing.tab);
    await act(() => playing.visitReference({ book: "EXO", chapter: 3 }));
    return playing;
  }

  it.each([
    ["desktop, while following someone", 1200, { following: "active" }],
    [
      "a phone, with audio on offer",
      MOBILE_VIEWPORT_WIDTH,
      { offeredAudio: true },
    ],
  ] as const)(
    "keeps the way back to the playlist under the group bar on %s",
    async (_label, width, options) => {
      const { state } = await renderInSession(width, false, options);
      const playing = await playAndFollowLink(state);

      const stack = container.querySelector(".sb-reader-top-bars")!;
      expect(stack).not.toBeNull();
      const [top, bottom] = Array.from(stack.children);
      expect(top!.classList).not.toContain("sb-playlist-return-bar");
      expect(top!.classList).toContain("sb-session-group-bar");
      expect(bottom!.classList).toContain("sb-playlist-return-bar");
      expect(bottom!.textContent).toContain("Go back to where you were");

      await act(async () => (bottom as HTMLButtonElement).click());

      expect(playing.awayFromStep.value).toBe(false);
      expect(container.querySelector(".sb-playlist-return-bar")).toBeNull();
      // The group bar is still there, as it was before the link.
      expect(container.querySelector(".sb-session-group-bar")).not.toBeNull();
    }
  );

  it.each([
    ["desktop", 1200, { following: "active" }],
    ["a phone", MOBILE_VIEWPORT_WIDTH, { offeredAudio: true }],
  ] as const)(
    "reserves room below the chapter for the way back and the group bar on %s",
    async (_label, width, options) => {
      // jsdom does no layout and has no ResizeObserver: stand in for both. The
      // toolbar (and the phone's nav) are 50px, each bar on top of them 40px.
      const originalResizeObserver = globalThis.ResizeObserver;
      const originalOffsetHeight = Object.getOwnPropertyDescriptor(
        HTMLElement.prototype,
        "offsetHeight"
      )!;
      const observers = new Set<{ callback: () => void; seen: Set<Element> }>();
      globalThis.ResizeObserver = class {
        private entry: { callback: () => void; seen: Set<Element> };
        constructor(callback: () => void) {
          this.entry = { callback, seen: new Set() };
          observers.add(this.entry);
        }
        observe(element: Element) {
          this.entry.seen.add(element);
        }
        unobserve(element: Element) {
          this.entry.seen.delete(element);
        }
        disconnect() {
          this.entry.seen.clear();
        }
      } as unknown as typeof ResizeObserver;
      let barHeight = 40;
      Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
        configurable: true,
        get(this: HTMLElement) {
          if (this.classList.contains("sb-reader-top-bars")) {
            return this.children.length * barHeight;
          }
          if (this.classList.contains("sb-session-group-bar")) return barHeight;
          if (
            this.classList.contains("sb-reader-toolbar") ||
            this.classList.contains("sb-reader-floating-nav")
          ) {
            return 50;
          }
          return 0;
        },
      });
      const chrome = () =>
        parseFloat(
          document.documentElement.style.getPropertyValue(
            "--sb-reader-bottom-chrome"
          )
        );

      try {
        const { state } = await renderInSession(width, false, options);
        const hosts = container.querySelectorAll(
          ".sb-reader-toolbar, .sb-reader-floating-nav"
        ).length;
        await waitFor(() => chrome() === hosts * 50 + 40);

        await playAndFollowLink(state);
        const stack = container.querySelector(".sb-reader-top-bars")!;
        expect(stack.children).toHaveLength(2);
        await waitFor(() => chrome() === hosts * 50 + 80);
        expect(chrome()).toBe(hosts * 50 + 80);

        // A long step name wrapping makes the bars taller on their own.
        barHeight = 60;
        await act(async () => {
          for (const { callback, seen } of observers) {
            if (seen.has(stack)) callback();
          }
        });
        await waitFor(() => chrome() === hosts * 50 + 120);
        expect(chrome()).toBe(hosts * 50 + 120);
      } finally {
        if (originalResizeObserver) {
          globalThis.ResizeObserver = originalResizeObserver;
        } else {
          // @ts-expect-error -- restore absence; jsdom has no ResizeObserver
          delete globalThis.ResizeObserver;
        }
        Object.defineProperty(
          HTMLElement.prototype,
          "offsetHeight",
          originalOffsetHeight
        );
        for (const name of ["inset", "chrome", "tabs", "bars"]) {
          document.documentElement.style.removeProperty(
            `--sb-reader-bottom-${name}`
          );
        }
      }
    }
  );

  it("tops the floating toolbar with the group bar on desktop", async () => {
    await renderInSession(1200, true);

    const bar = groupBar();
    expect(bar).not.toBeNull();
    const toolbar = bar!.parentElement!;
    expect(toolbar.classList).toContain("sb-reader-toolbar");
    expect(toolbar.classList).toContain("sb-reader-toolbar-has-group-bar");
    expect(bar!.textContent).toContain("Group is on Exodus 2");
  });

  it("shows a host's request to come back and answers it with Not now", async () => {
    const { dismissComeBackRequest } = await renderInSession(
      MOBILE_VIEWPORT_WIDTH,
      true,
      { askedToComeBack: true }
    );

    const bar = groupBar()!;
    expect(bar.getAttribute("role")).toBe("alert");
    expect(bar.textContent).toContain("Grace asked you to come back");
    expect(bar.textContent).toContain("The group is reading Exodus 2");

    const notNow = Array.from(bar.querySelectorAll("button")).find(
      (button) => button.textContent === "Not now"
    )!;
    await act(async () => {
      notNow.click();
    });

    expect(dismissComeBackRequest).toHaveBeenCalledTimes(1);
    // Back to the plain bar, which still offers the way back.
    expect(groupBar()!.textContent).toContain("Group is on Exodus 2");
    expect(groupBar()!.textContent).not.toContain("asked you to come back");
  });

  it("rejoins the group from a host's request on desktop", async () => {
    const { rejoinGroup } = await renderInSession(1200, true, {
      askedToComeBack: true,
    });

    const rejoin = groupBar()!.querySelector<HTMLButtonElement>(
      ".sb-session-group-bar-rejoin"
    )!;
    expect(rejoin.textContent).toContain("Rejoin group");
    await act(async () => {
      rejoin.click();
    });

    expect(rejoinGroup).toHaveBeenCalledTimes(1);
    expect(groupBar()).toBeNull();
  });

  it("offers the host's audio to a reader with the group, and listens along", async () => {
    const { listenAlong } = await renderInSession(
      MOBILE_VIEWPORT_WIDTH,
      false,
      {
        offeredAudio: true,
      }
    );

    const bar = groupBar()!;
    expect(bar.parentElement?.classList).toContain("sb-reader-floating-nav");
    expect(bar.textContent).toContain("Grace would like to play Exodus 2");
    expect(bar.textContent).toContain("Listen along on this device?");

    const listen = Array.from(bar.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Listen along")
    )!;
    await act(async () => {
      listen.click();
    });

    expect(listenAlong).toHaveBeenCalledTimes(1);
    expect(groupBar()).toBeNull();
  });

  it("turns down the host's audio with Not now on desktop", async () => {
    const { dismissAudioOffer, listenAlong } = await renderInSession(
      1200,
      false,
      { offeredAudio: true }
    );

    const toolbar = () => container.querySelector(".sb-reader-toolbar")!;
    expect(groupBar()!.parentElement).toBe(toolbar());
    expect(toolbar().classList).toContain("sb-reader-toolbar-has-group-bar");

    const notNow = Array.from(groupBar()!.querySelectorAll("button")).find(
      (button) => button.textContent === "Not now"
    )!;
    await act(async () => {
      notNow.click();
    });

    expect(dismissAudioOffer).toHaveBeenCalledTimes(1);
    expect(listenAlong).not.toHaveBeenCalled();
    expect(groupBar()).toBeNull();
    expect(toolbar().classList).not.toContain(
      "sb-reader-toolbar-has-group-bar"
    );
  });

  it("tells a host sharing audio who has joined them", async () => {
    const { audioListeners } = await renderInSession(1200, false, {
      leadingAudio: true,
    });

    const bar = groupBar()!;
    expect(bar.textContent).toContain("You're playing Exodus 2 for everyone");
    expect(bar.textContent).toContain("Waiting for people to listen along");
    expect(bar.querySelectorAll(".sb-tab-user-icon")).toHaveLength(0);

    await act(async () => {
      audioListeners.value = Array.from({ length: 5 }, (_, i) => ({
        isSelf: false,
        connectionId: `conn-${i}`,
        userId: `user-${i}`,
        profile: { name: `Listener ${i}` },
        visual: { defaultIcon: "pets", color: "#8B5CF6", colorName: "purple" },
        isActive: true,
        joinedAtMs: null,
      })) as unknown as ConnectedSessionUser[];
    });

    expect(groupBar()!.textContent).toContain("5 listening along");
    expect(
      groupBar()!.querySelectorAll(".sb-session-group-bar-leader")
    ).toHaveLength(4);
    expect(groupBar()!.textContent).toContain("+1");
  });

  it("tells a listener they're with the group and who controls playback", async () => {
    await renderInSession(1200, false, { listening: "with-group" });

    const bar = groupBar()!;
    expect(bar.textContent).toContain("Listening to Exodus 2 with the group");
    expect(bar.textContent).toContain("Grace controls playback");
    expect(bar.querySelector(".sb-session-group-bar-rejoin")).toBeNull();
  });

  it("offers a listener who went off on their own the way back to the group's audio", async () => {
    const { rejoinGroupAudio } = await renderInSession(
      MOBILE_VIEWPORT_WIDTH,
      false,
      { listening: "on-own" }
    );

    expect(groupBar()!.textContent).toContain("You're listening on your own");
    expect(groupBar()!.textContent).toContain(
      "The group is listening to Exodus 2"
    );
    const rejoin = groupBar()!.querySelector<HTMLButtonElement>(
      ".sb-session-group-bar-rejoin"
    )!;
    expect(rejoin.getAttribute("aria-label")).toBe("Rejoin the group's audio");
    await act(async () => {
      rejoin.click();
    });

    expect(rejoinGroupAudio).toHaveBeenCalledTimes(1);
    expect(groupBar()!.textContent).toContain(
      "Listening to Exodus 2 with the group"
    );
  });

  it("shows who the reader follows in the toolbar on mobile and stops following", async () => {
    const { stopFollowing } = await renderInSession(
      MOBILE_VIEWPORT_WIDTH,
      false,
      { following: "active" }
    );

    const bar = groupBar()!;
    expect(bar.parentElement?.classList).toContain("sb-reader-floating-nav");
    expect(bar.textContent).toContain("Following Grace");
    // No floating note hovering above the toolbar any more.
    expect(document.querySelector(".sb-follow-note")).toBeNull();

    const stop = bar.querySelector<HTMLButtonElement>(
      'button[aria-label="Stop following Grace"]'
    )!;
    await act(async () => {
      stop.click();
    });

    expect(stopFollowing).toHaveBeenCalledTimes(1);
    expect(groupBar()).toBeNull();
  });

  it("puts following ahead of the way back to the group on desktop", async () => {
    await renderInSession(1200, true, { following: "active" });

    const bar = groupBar()!;
    const toolbar = bar.parentElement!;
    expect(toolbar.classList).toContain("sb-reader-toolbar-has-group-bar");
    expect(bar.textContent).toContain("Following Grace");
    expect(bar.textContent).not.toContain("Group is on");
  });

  it("offers to resume or stop after the reader scrolls away from who they follow", async () => {
    const { resumeFollowing, stopFollowing } = await renderInSession(
      1200,
      false,
      { following: "paused" }
    );

    expect(groupBar()!.textContent).toContain("Paused following");
    expect(groupBar()!.textContent).toContain("Grace");
    const resume = groupBar()!.querySelector<HTMLButtonElement>(
      'button[aria-label="Resume following Grace"]'
    )!;
    await act(async () => {
      resume.click();
    });

    expect(resumeFollowing).toHaveBeenCalledTimes(1);
    expect(groupBar()!.textContent).toContain("Following Grace");
    expect(groupBar()!.textContent).not.toContain("Paused");
    expect(stopFollowing).not.toHaveBeenCalled();
  });

  it("shows nothing while the reader is with the group", async () => {
    await renderInSession(1200, false);

    expect(groupBar()).toBeNull();
    expect(
      container
        .querySelector(".sb-reader-toolbar")
        ?.classList.contains("sb-reader-toolbar-has-group-bar")
    ).toBe(false);
  });
});
