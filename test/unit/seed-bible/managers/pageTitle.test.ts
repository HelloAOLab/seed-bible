// @vitest-environment jsdom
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
import { readingPlanDayPlaylist } from "@packages/seed-bible/seed-bible/managers/BibleToolsManager";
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
});
