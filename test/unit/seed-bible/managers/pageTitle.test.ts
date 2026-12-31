// @vitest-environment jsdom
import { signal } from "@preact/signals";
import {
  createTestSeedBibleState,
  waitFor,
  type CreateTestSeedBibleStateOptions,
} from "../testUtils/createTestSeedBibleState";
import {
  aabBooks,
  createResponse,
  makeChapter,
  makeUrl,
  translations,
} from "./testUtils/mockBibleApiData";
import {
  PlaylistSchema,
  type Playlist,
} from "@packages/seed-bible/seed-bible/managers/PlaylistManager";
import {
  readingPlanDayPlaylist,
  type BibleToolContext,
  type QuickToolContext,
} from "@packages/seed-bible/seed-bible/managers/BibleToolsManager";
import { openShareSessionModal } from "@packages/seed-bible/seed-bible/components/Tabs/Tabs";
import { openPlaylistShareModal } from "@packages/seed-bible/seed-bible/components/Discover/PlaylistRow";
import { openReadingPlanShareModal } from "@packages/seed-bible/seed-bible/components/ReadingPlansPane/ReadingPlanOptionsMenu";
import type { BibleReadingSession } from "@packages/seed-bible/seed-bible/managers/SessionsManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import type { ExtensionSet } from "@packages/seed-bible/seed-bible/managers/ExtensionManager";

/** The app defaults to the private API endpoint, so responses key on it. */
const PRIVATE_API_ENDPOINT = "https://vmfnri.helloao.org";

const CALL_PROCEDURE_URL = "https://auth.seedbible.org/api/v3/callProcedure";

/** A translation whose id differs from the abbreviation people know it by. */
const FBV = {
  ...aabBooks.translation,
  id: "eng_fbv",
  name: "Free Bible Version",
  shortName: "FBV",
  listOfBooksApiLink: "/api/eng_fbv/books.json",
};
const fbvBooks = { ...aabBooks, translation: FBV };

function responses() {
  const url = (path: string) => makeUrl(path, PRIVATE_API_ENDPOINT);
  return {
    [url("/api/available_translations.json")]: createResponse({
      translations: [...translations.translations, FBV],
    }),
    [url("/api/AAB/books.json")]: createResponse(aabBooks),
    [url("/api/AAB/GEN/1.json")]: createResponse(
      makeChapter(aabBooks, "GEN", 1)
    ),
    [url("/api/AAB/EXO/2.json")]: createResponse(
      makeChapter(aabBooks, "EXO", 2)
    ),
    [url("/api/eng_fbv/books.json")]: createResponse(fbvBooks),
    [url("/api/eng_fbv/GEN/1.json")]: createResponse(
      makeChapter(fbvBooks, "GEN", 1)
    ),
  };
}

const EXODUS_2 = {
  type: "bible-verse" as const,
  translationId: "AAB",
  ref: { bookId: "EXO", chapter: 2 },
};

function makePlaylist(overrides: Partial<Playlist> = {}): Playlist {
  return PlaylistSchema.parse({
    id: "playlist_1",
    recordName: "owner",
    authorUserId: "owner",
    title: "Exodus Stories",
    description: null,
    items: [{ type: "html", title: "Welcome", html: "<p>Hello</p>" }, EXODUS_2],
    createdAtMs: 1,
    updatedAtMs: 1,
    ...overrides,
  });
}

async function createState(
  path = "/en/AAB/genesis/1",
  options: CreateTestSeedBibleStateOptions = {}
): Promise<SeedBibleState> {
  window.history.replaceState(null, "", path);
  const state = await createTestSeedBibleState({
    responses: responses(),
    todayOpen: "fromUrl",
    ...options,
  });
  await waitFor(
    () =>
      state.app.currentReadingState.value?.tab.readingState.chapterData.value !=
      null,
    2000
  );
  return state;
}

async function createStatePlaying(playlist: Playlist): Promise<SeedBibleState> {
  const state = await createState("/en/AAB/genesis/1", {
    responses: {
      ...responses(),
      // Playing moves the address to the playlist's own, which loads it.
      [CALL_PROCEDURE_URL]: createResponse({ success: true, data: playlist }),
    },
  });
  state.playlists.startPlaying(playlist);
  return state;
}

const title = (state: SeedBibleState) => state.app.title.value;

describe("the page title", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("names the chapter and the translation's abbreviation while reading", async () => {
    const state = await createState("/en/eng_fbv/genesis/1");

    expect(title(state)).toBe("Genesis 1 FBV | Seed Bible");
  });

  it.each([
    ["Profile", (s: SeedBibleState) => s.openProfile()],
    ["Edit profile", (s: SeedBibleState) => s.openEditProfile()],
    ["Playlist History", (s: SeedBibleState) => s.openPlaylistHistory()],
    ["Your content", (s: SeedBibleState) => s.openYourContent()],
    ["Friends", (s: SeedBibleState) => s.openFriends()],
    ["Admin", (s: SeedBibleState) => s.openAdmin()],
    ["Extensions", (s: SeedBibleState) => s.openExtensions()],
  ])("names the %s page, until it closes", async (name, open) => {
    const state = await createState();

    open(state);
    expect(title(state)).toBe(`${name} | Seed Bible`);

    state.panes.closeFullscreenPanes();
    expect(title(state)).toBe("Genesis 1 AAB | Seed Bible");
  });

  it("follows from one full-screen page to the next", async () => {
    const state = await createState();

    state.openProfile();
    state.openFriends();
    expect(title(state)).toBe("Friends | Seed Bible");

    state.openProfile();
    expect(title(state)).toBe("Profile | Seed Bible");
  });

  it("names the page a link opens", async () => {
    const state = await createState("/en/AAB/genesis/1?friends=open");

    expect(title(state)).toBe("Friends | Seed Bible");
  });

  describe("on one extension's page", () => {
    const extensionSet: ExtensionSet = {
      id: "title-test-set",
      extensions: [
        {
          url: "https://ext.example.com/verse-art.js",
          meta: {
            id: "title-test-verse-art",
            translations: { en: { title: "Verse Art", description: "Art" } },
          },
        },
      ],
    };

    it("names the extension, and the list again on going back", async () => {
      const state = await createState();
      await state.extensions.loadExtensionSet(extensionSet, () => false);

      // A linked extension is listed under its id plus where it came from.
      const { id } = state.extensions.extensions.value.find((entry) =>
        entry.id.includes("title-test-verse-art")
      )!;
      state.openExtensions(id);
      expect(title(state)).toBe("Verse Art | Seed Bible");

      state.openExtensions();
      expect(title(state)).toBe("Extensions | Seed Bible");
    });

    it("names the list, which is what shows, when there's no such extension", async () => {
      const state = await createState();

      state.openExtensions("not-an-extension");

      expect(title(state)).toBe("Extensions | Seed Bible");
    });
  });

  describe("while a playlist plays", () => {
    it("names the step and the playlist through every kind of step", async () => {
      const state = await createStatePlaying(
        makePlaylist({
          items: [
            { type: "html", title: "Welcome", html: "<p>Hello</p>" },
            EXODUS_2,
            { type: "html", html: "<p>A note with no title</p>" },
            { type: "html", html: "<p>Why?</p>", question: {} },
            {
              type: "link",
              url: "https://example.com/video",
              preview: { title: "The Bible Project" },
            },
            { ...EXODUS_2, compare: { ref: { bookId: "GEN", chapter: 1 } } },
          ] as Playlist["items"],
        })
      );
      const playing = state.playlists.playing.value!;
      const titles = [title(state)];
      while (playing.hasNext.value) {
        await playing.next();
        titles.push(title(state));
      }

      expect(titles).toEqual([
        "Welcome - Exodus Stories | Seed Bible",
        "Exodus 2 - Exodus Stories | Seed Bible",
        "Exodus Stories | Seed Bible",
        "Question - Exodus Stories | Seed Bible",
        "The Bible Project - Exodus Stories | Seed Bible",
        "Compare Exodus 2 to Genesis 1 - Exodus Stories | Seed Bible",
      ]);

      state.playlists.stopPlaying();
      expect(title(state)).toBe("Exodus 2 AAB | Seed Bible");
    });

    it("names the passage a note's link leads to, then the step again", async () => {
      const state = await createStatePlaying(makePlaylist());
      const playing = state.playlists.playing.value!;

      await playing.visitReference({ book: "EXO", chapter: 2 });
      expect(title(state)).toBe("Exodus 2 - Exodus Stories | Seed Bible");

      playing.returnToStep();
      expect(title(state)).toBe("Welcome - Exodus Stories | Seed Bible");
    });

    it("names only the playlist on its finished page", async () => {
      const state = await createStatePlaying(makePlaylist());
      const playing = state.playlists.playing.value!;
      await playing.next();

      await playing.next();

      expect(state.playlists.finishedPlaylist.value).not.toBeNull();
      expect(title(state)).toBe("Exodus Stories | Seed Bible");
    });

    it("says so when the playlist has no title", async () => {
      const state = await createStatePlaying(makePlaylist({ title: null }));

      expect(title(state)).toBe("Welcome - Untitled playlist | Seed Bible");
    });

    it("gives way to a full-screen page over it", async () => {
      const state = await createStatePlaying(makePlaylist());

      state.openProfile();

      expect(title(state)).toBe("Profile | Seed Bible");
    });

    it("names the chapter and the plan for a reading plan's day", async () => {
      const state = await createState();

      state.playlists.startPlaying(
        readingPlanDayPlaylist(
          {
            address: "plan_1",
            recordName: "owner",
            authorUserId: "owner",
            title: "My Plan",
            description: null,
            heroImageUrl: null,
          },
          [EXODUS_2]
        ),
        0,
        { history: false, openItem: true }
      );
      await waitFor(
        () => state.app.currentReadingState.value?.bookId === "EXO",
        2000
      );

      expect(title(state)).toBe("Exodus 2 - My Plan | Seed Bible");
    });
  });

  describe("while a playlist is edited", () => {
    it("names the editor and the playlist, following its title as it's typed", async () => {
      const state = await createState();

      state.playlists.editPlaylist(makePlaylist());
      expect(title(state)).toBe(
        "Playlist Editor - Exodus Stories | Seed Bible"
      );

      state.playlists.updateEditingPlaylistMetadata({ title: "Out of Egypt" });
      expect(title(state)).toBe("Playlist Editor - Out of Egypt | Seed Bible");

      state.playlists.updateEditingPlaylistMetadata({ title: null });
      expect(title(state)).toBe(
        "Playlist Editor - Untitled playlist | Seed Bible"
      );
    });

    it("gives way to a full-screen page that takes its place", async () => {
      const state = await createState();
      state.playlists.editPlaylist(makePlaylist());

      state.openYourContent();

      expect(title(state)).toBe("Your content | Seed Bible");
    });
  });

  it("never names the About page with a translation of the word that means something else", async () => {
    const state = await createState("/en/about");
    onTestFinished(async () => {
      await state.i18n.changeLanguage("en");
    });

    await state.i18n.changeLanguage("de");

    // German translates the Settings label "About" as "Um", which is "around".
    expect(title(state)).toBe("About | Saat-Bibel");
  });

  describe("on a shared link", () => {
    type ShareFrom = (state: SeedBibleState) => void;

    /** The reader's own Share button. */
    const readerShare: ShareFrom = (state) =>
      state.tools
        .getQuickTools({
          ...state,
          readingState: state.app.selectedTab.value!.readingState,
          surface: "quick-toolbar",
        } as unknown as QuickToolContext)
        .find((tool) => tool.id === "share")!
        .onSelect();

    /** Share, with the first verse of a reader's chapter selected. */
    const verseShareIn = (
      state: SeedBibleState,
      readingState: BibleToolContext["readingState"]
    ) => {
      const { book, chapter, translation } = readingState.chapterData.value!;
      // Selecting a verse that's already selected would unselect it.
      readingState.clearSelectedVerses();
      readingState.selectVerse(
        {
          translationId: translation.id,
          bookId: book.id,
          chapterNumber: chapter.number,
          verse: chapter.content.find((item) => item.type === "verse")!,
        },
        0,
        0
      );
      state.tools
        .getVerseToolbarTools({
          ...state,
          readingState,
        } as unknown as BibleToolContext)
        .find((tool) => tool.id === "share-verse")!
        .onSelect();
    };

    const verseShare: ShareFrom = (state) =>
      verseShareIn(state, state.app.selectedTab.value!.readingState);

    /** A live session read in `readingState`, by default along with the group. */
    const makeSession = (
      readingState: BibleReadingSession["readingState"],
      overrides: Partial<BibleReadingSession> = {}
    ) =>
      ({
        id: "s-1",
        readingState,
        isAwayFromGroup: signal(false),
        ...overrides,
      }) as BibleReadingSession;

    const sessionShare: ShareFrom = (state) =>
      openShareSessionModal(
        state,
        makeSession(state.app.selectedTab.value!.readingState)
      );

    const playlistShare: ShareFrom = (state) =>
      openPlaylistShareModal({
        playlist: makePlaylist({ title: "Shared Playlist" }),
        playlists: state.playlists,
        modals: state.modals,
        app: state.app,
      });

    const planShare: ShareFrom = (state) =>
      openReadingPlanShareModal(
        state.modals,
        state.app,
        { recordName: "owner", address: "plan_1", title: "Shared Plan" },
        "https://seedbible.org/en/plan/owner.plan_1"
      );

    /** Opens the sheet, picks Share via…, and returns what the device gets. */
    async function shareVia(
      state: SeedBibleState,
      openSheet: ShareFrom,
      whileOpen?: () => Promise<unknown>
    ): Promise<ShareData> {
      const share = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, "share", {
        configurable: true,
        value: share,
      });
      onTestFinished(() => {
        Reflect.deleteProperty(navigator, "share");
      });
      openSheet(state);
      const sheet = state.modals.modals.value.at(-1)!.content({
        close: () => {},
      } as never) as unknown as { props: { onShareVia: () => void } };
      await whileOpen?.();
      sheet.props.onShareVia();
      return share.mock.calls[0]![0];
    }

    const CHAPTER = "Genesis 1 AAB | Seed Bible";
    const STEP = "Welcome - Exodus Stories | Seed Bible";
    const places: {
      from: string;
      openSheet: ShareFrom;
      link: string;
      reading: string;
      playing: string;
      /** Set where the link itself changes while a playlist plays. */
      playingLink?: string;
    }[] = [
      {
        from: "the reader",
        openSheet: readerShare,
        link: "/en/AAB/genesis/1",
        reading: CHAPTER,
        playing: STEP,
        playingLink: "/en/playlist/owner.playlist_1/exodus-stories/1",
      },
      {
        from: "selected verses",
        openSheet: verseShare,
        link: "/en/AAB/genesis/1?verse=1",
        reading: CHAPTER,
        playing: CHAPTER,
      },
      {
        from: "a live session",
        openSheet: sessionShare,
        link: "sessionId=s-1",
        reading: CHAPTER,
        playing: STEP,
      },
      {
        from: "a playlist",
        openSheet: playlistShare,
        link: "/playlist/owner.playlist_1",
        reading: "Shared Playlist",
        playing: "Shared Playlist",
      },
      {
        from: "a reading plan",
        openSheet: planShare,
        link: "/plan/owner.plan_1",
        reading: "Shared Plan",
        playing: "Shared Plan",
      },
    ];

    it("names the playlist's step, which the link opens, while a note's link has the reader elsewhere", async () => {
      const state = await createStatePlaying(makePlaylist());

      await state.playlists.playing.value!.visitReference({
        book: "EXO",
        chapter: 2,
      });

      expect(title(state)).toBe("Exodus 2 - Exodus Stories | Seed Bible");
      expect(await shareVia(state, readerShare)).toMatchObject({
        title: STEP,
        url: expect.stringContaining("/exodus-stories/1"),
      });
    });

    it("names the playlist's step after the reader goes to another chapter", async () => {
      const state = await createStatePlaying(
        makePlaylist({
          items: [
            { ...EXODUS_2, ref: { ...EXODUS_2.ref, verse: 1, endVerse: 2 } },
          ] as Playlist["items"],
        })
      );
      const { readingState } = state.app.selectedTab.value!;
      await waitFor(() => readingState.title.value === "Exodus 2", 2000);

      await readingState.selectTranslationAndChapter("AAB", "GEN", 1);

      expect(title(state)).toBe("Genesis 1 - Exodus Stories | Seed Bible");
      expect(await shareVia(state, readerShare)).toMatchObject({
        title: "Exodus 2:1-2 - Exodus Stories | Seed Bible",
        url: expect.stringContaining("/exodus-stories/1"),
      });
    });

    it("names the compared passage a verse is shared from", async () => {
      const state = await createStatePlaying(
        makePlaylist({
          items: [
            {
              ...EXODUS_2,
              compare: { ref: { bookId: "GEN", chapter: 1 } },
            },
          ] as Playlist["items"],
        })
      );
      const { playing } = state.playlists;
      const second = () => playing.value!.compareReadingStates.value[0];
      await waitFor(() => !!second()?.chapterData.value, 2000);
      const first = state.app.selectedTab.value!.readingState;
      await waitFor(() => first.title.value === "Exodus 2", 2000);

      expect(
        await shareVia(state, () => verseShareIn(state, second()!))
      ).toMatchObject({
        title: CHAPTER,
        url: expect.stringContaining("/en/AAB/genesis/1"),
      });
      expect(await shareVia(state, verseShare)).toMatchObject({
        title: "Exodus 2 AAB | Seed Bible",
        url: expect.stringContaining("/en/AAB/exodus/2"),
      });
    });

    it("names what a live session in another tab is reading", async () => {
      const state = await createState();
      const { readingState } = state.app.selectedTab.value!;
      state.app.selectTab(state.tabs.addTab().id);
      await waitFor(
        () => state.app.selectedTab.value?.readingState !== readingState
      );
      await state.app.selectedTab.value!.readingState.selectTranslationAndChapter(
        "AAB",
        "EXO",
        2
      );
      expect(title(state)).toBe("Exodus 2 AAB | Seed Bible");

      const shared = await shareVia(state, () =>
        openShareSessionModal(state, makeSession(readingState))
      );

      expect(shared.title).toBe(CHAPTER);
    });

    it("names where a live session's group is when shared by a guest who has wandered off", async () => {
      const state = await createState("/en/AAB/exodus/2");
      const session = makeSession(state.app.selectedTab.value!.readingState, {
        isAwayFromGroup: signal(true),
        groupPosition: signal({
          translationId: "AAB",
          bookId: "GEN",
          chapterNumber: 1,
        }) as unknown as BibleReadingSession["groupPosition"],
      });

      const shared = await shareVia(state, () =>
        openShareSessionModal(state, session)
      );

      expect(title(state)).toBe("Exodus 2 AAB | Seed Bible");
      expect(shared.title).toBe(CHAPTER);
    });

    it("keeps the title and the link together when the reader moves while the sheet is open", async () => {
      const state = await createState();

      const chapter = await shareVia(state, readerShare, () =>
        state.app.selectedTab.value!.readingState.selectTranslationAndChapter(
          "AAB",
          "EXO",
          2
        )
      );

      expect(title(state)).toBe("Exodus 2 AAB | Seed Bible");
      expect(chapter).toMatchObject({
        title: CHAPTER,
        url: expect.stringContaining("/en/AAB/genesis/1"),
      });
    });

    it("does the same when the playlist moves on while the sheet is open", async () => {
      const state = await createStatePlaying(makePlaylist());

      const step = await shareVia(state, readerShare, () =>
        state.playlists.playing.value!.next()
      );

      expect(title(state)).toBe("Exodus 2 - Exodus Stories | Seed Bible");
      expect(step).toMatchObject({
        title: STEP,
        url: expect.stringContaining("/exodus-stories/1"),
      });
    });

    describe.each(places)("from $from", (place) => {
      const { openSheet, link, reading, playing } = place;

      it("names what the link opens, whatever covers the reader", async () => {
        const state = await createState();
        const expected = { title: reading, url: expect.stringContaining(link) };
        expect(await shareVia(state, openSheet)).toMatchObject(expected);

        state.openProfile();
        expect(title(state)).toBe("Profile | Seed Bible");
        expect(await shareVia(state, openSheet)).toMatchObject(expected);

        state.panes.closeFullscreenPanes();
        state.playlists.editPlaylist(makePlaylist({ title: "Secret draft" }));
        expect(title(state)).toContain("Secret draft");
        expect((await shareVia(state, openSheet)).title).toBe(reading);
      });

      it("names what the link opens while a playlist plays", async () => {
        const state = await createStatePlaying(makePlaylist());

        expect(await shareVia(state, openSheet)).toMatchObject({
          title: playing,
          url: expect.stringContaining(place.playingLink ?? link),
        });
      });
    });
  });

  describe("in analytics", () => {
    it("doesn't name the playlist being edited", async () => {
      const state = await createState();

      state.playlists.editPlaylist(makePlaylist({ title: "My secret draft" }));

      expect(title(state)).toContain("My secret draft");
      expect(state.app.analyticsTitle.value).toBe(
        "Playlist Editor | Seed Bible"
      );
    });

    it("is the tab's title everywhere else", async () => {
      const state = await createState();
      expect(state.app.analyticsTitle.value).toBe("Genesis 1 AAB | Seed Bible");

      state.openFriends();
      expect(state.app.analyticsTitle.value).toBe("Friends | Seed Bible");
    });
  });
});
