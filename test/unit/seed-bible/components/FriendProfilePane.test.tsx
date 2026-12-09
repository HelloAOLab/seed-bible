import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { FriendProfilePane } from "@packages/seed-bible/seed-bible/components/FriendProfilePane/FriendProfilePane";
import { openPersonProfile } from "@packages/seed-bible/seed-bible/components/FriendsPane/PersonCard";
import {
  createFriendContentManager,
  type CreateFriendContentManagerOptions,
} from "@packages/seed-bible/seed-bible/managers/FriendContentManager";
import { createFriendReadLimiter } from "@packages/seed-bible/seed-bible/managers/friendContentFreshness";
import { createModalManager } from "@packages/seed-bible/seed-bible/managers/ModalManager";
import type { Annotation } from "@packages/seed-bible/seed-bible/managers/AnnotationsManager";
import type { Playlist } from "@packages/seed-bible/seed-bible/managers/PlaylistManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import { createRealFriendContent } from "../testUtils/realFriendContent";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});

const ADA = "ada";

function note(id: string, bookId: string, chapterNumber: number, html: string) {
  return {
    id,
    bookId,
    chapterNumber,
    verseNumber: 1,
    data: { type: "comment", html: `<p>${html}</p>`, createdAtMs: 1000 },
  } as unknown as Annotation;
}

function playlist(id: string, title: string): Playlist {
  return {
    id,
    recordName: ADA,
    authorUserId: ADA,
    title,
    description: null,
    items: [],
    createdAtMs: 1000,
    updatedAtMs: 1000,
  } as unknown as Playlist;
}

interface Options {
  notes?: Annotation[];
  highlights?: { address: string; data: unknown }[];
  playlists?: Playlist[];
  /** Makes reading Ada's notes and highlights fail until set back. */
  failReads?: { value: boolean };
}

/**
 * The page over the real friends and friend-content managers, signed in as
 * a friend of Ada's. The records server, holding Ada's notes, highlights and
 * playlists, is the one thing stood in for.
 */
async function createPage(options: Options = {}) {
  const real = await createRealFriendContent({
    friendIds: [ADA],
    names: { [ADA]: "Ada" },
  });
  const { os, login, friends } = real;
  vi.spyOn(os, "listAllDataByMarker").mockImplementation(
    async (recordName: string, marker: string) => {
      if (options.failReads?.value) {
        throw new Error("Error listing data: server_error");
      }
      const items =
        recordName !== ADA
          ? []
          : marker === "publicRead:annotations"
            ? (options.notes ?? []).map((n) => ({ address: n.id, data: n }))
            : marker === "publicRead:highlights"
              ? (options.highlights ?? [])
              : [];
      return { success: true, items };
    }
  );
  const bibleData = {
    translationBooks: signal(new Map()),
    getTranslationBooks: vi.fn(async () => {
      throw new Error("offline");
    }),
    getCachedTranslationBookChapter: vi.fn(() => undefined),
    getTranslationBookChapter: vi.fn(async () => {
      throw new Error("offline");
    }),
  };
  const friendContent = createFriendContentManager({
    os,
    friendIds: friends.friendIds,
    friendsLoaded: friends.hasLoaded,
    friendReads: createFriendReadLimiter(),
    bibleData:
      bibleData as unknown as CreateFriendContentManagerOptions["bibleData"],
    source: () => "whole-marker",
    chapterListTranslation: () => "BSB",
    highlightTranslations: () => ["BSB"],
  });
  onTestFinished(() => friendContent.dispose());

  const modals = createModalManager();
  const state = {
    login,
    friends,
    friendContent,
    modals,
    navigation: { linkToBareRoot: () => "https://seedbible.org/" },
    app: { toast: vi.fn() },
    bibleData,
    today: {
      bookNames: signal(
        new Map([
          ["GEN", "Genesis"],
          ["JHN", "John"],
        ])
      ),
      getDefaultTranslation: () => "BSB",
      getVerseText: vi.fn(async () => null),
    },
    playlists: {
      getUserPlaylists: (userId: string) =>
        signal(userId === ADA ? (options.playlists ?? []) : []),
    },
    readingPlans: {
      getUserReadingPlanProgresses: () => signal([]),
      getReadingPlanByLocator: () => signal(null),
    },
  } as unknown as SeedBibleState;

  const container = document.createElement("div");
  document.body.appendChild(container);
  const onOpenPassage = vi.fn();
  const onOpenAnnotationThread = vi.fn();
  act(() => {
    render(
      <FriendProfilePane
        state={state}
        userId={ADA}
        onOpenPassage={onOpenPassage}
        onOpenAnnotationThread={onOpenAnnotationThread}
        onPlayPlaylist={vi.fn()}
        onOpenReadingPlan={vi.fn()}
      />,
      container
    );
  });
  onTestFinished(() => {
    act(() => render(null, container));
    container.remove();
  });

  return { container, state, friends, modals, onOpenPassage };
}

const text = (container: HTMLElement) => container.textContent ?? "";

function search(container: HTMLElement, value: string) {
  const input = container.querySelector<HTMLInputElement>(
    'input[aria-label="Search Ada\'s content"]'
  )!;
  act(() => {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("FriendProfilePane", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("shows a friend's notes, highlights and playlists under their name", async () => {
    const { container } = await createPage({
      notes: [note("n1", "JHN", 3, "God so loved")],
      highlights: [
        {
          address: "highlights:BSB/GEN/1",
          data: { highlights: [{ verse: 1, colorId: "green" }] },
        },
      ],
      playlists: [playlist("p1", "Morning psalms")],
    });

    await vi.waitFor(() => expect(text(container)).toContain("God so loved"));
    expect(container.querySelector(".sb-profile-name")?.textContent).toBe(
      "Ada"
    );
    expect(text(container)).toContain("You're friends with Ada.");
    expect(text(container)).toContain("Genesis 1:1");
    expect(text(container)).toContain("Morning psalms");
  });

  it("filters to one kind of content, with no Saves filter", async () => {
    const { container } = await createPage({
      notes: [note("n1", "JHN", 3, "God so loved")],
      playlists: [playlist("p1", "Morning psalms")],
    });
    await vi.waitFor(() => expect(text(container)).toContain("God so loved"));

    const select = container.querySelector<HTMLSelectElement>(
      'select[aria-label="Filter Ada\'s content"]'
    )!;
    expect([...select.options].map((o) => o.value)).toEqual([
      "all",
      "annotations",
      "highlights",
      "playlists",
    ]);

    act(() => {
      select.value = "playlists";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(text(container)).toContain("Morning psalms");
    expect(text(container)).not.toContain("God so loved");
  });

  it("searches their notes by what they say and where they are", async () => {
    const { container } = await createPage({
      notes: [
        note("n1", "JHN", 3, "God so loved"),
        note("n2", "GEN", 1, "In the beginning"),
      ],
    });
    await vi.waitFor(() => expect(text(container)).toContain("God so loved"));

    search(container, "beginning");
    expect(text(container)).toContain("In the beginning");
    expect(text(container)).not.toContain("God so loved");

    search(container, "John 3");
    await vi.waitFor(() => expect(text(container)).toContain("God so loved"));
    expect(text(container)).not.toContain("In the beginning");
  });

  it("opens a note's verse in the reader, with no way to edit or delete it", async () => {
    const { container, onOpenPassage } = await createPage({
      notes: [note("n1", "JHN", 3, "God so loved")],
    });
    await vi.waitFor(() => expect(text(container)).toContain("God so loved"));

    expect(container.querySelector(".sb-content-kebab")).toBeNull();
    act(() => {
      container.querySelector<HTMLButtonElement>(".sb-content-quote")!.click();
    });
    expect(onOpenPassage).toHaveBeenCalledWith({
      bookId: "JHN",
      chapter: 3,
      verse: 1,
    });
  });

  it("says so when a friend has shared nothing", async () => {
    const { container } = await createPage();

    await vi.waitFor(() =>
      expect(text(container)).toContain(
        "Ada hasn't shared any notes, highlights or playlists yet."
      )
    );
  });

  it("offers to try again when their content couldn't be read", async () => {
    const failReads = { value: true };
    const { container } = await createPage({
      notes: [note("n1", "JHN", 3, "God so loved")],
      failReads,
    });

    await vi.waitFor(() =>
      expect(text(container)).toContain(
        "Ada's notes and highlights couldn't be loaded."
      )
    );
    expect(text(container)).not.toContain("hasn't shared");

    failReads.value = false;
    const retry = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "Try again"
    )!;
    act(() => retry.click());
    await vi.waitFor(() => expect(text(container)).toContain("God so loved"));
  });

  it("stops showing their content once they're removed as a friend", async () => {
    const { container, friends } = await createPage({
      notes: [note("n1", "JHN", 3, "God so loved")],
      playlists: [playlist("p1", "Morning psalms")],
    });
    await vi.waitFor(() => expect(text(container)).toContain("God so loved"));

    await act(async () => {
      await friends.unfriend(ADA);
    });

    await vi.waitFor(() =>
      expect(text(container)).toContain(
        "You'll see Ada's notes, highlights and playlists here once you're friends."
      )
    );
    expect(text(container)).not.toContain("God so loved");
    expect(text(container)).not.toContain("Morning psalms");
    expect(text(container)).toContain("Add friend");
  });
});

describe("the profile card's way to a friend's full profile", () => {
  async function openCard(userId: string) {
    const real = await createRealFriendContent({
      friendIds: [ADA],
      names: { [ADA]: "Ada" },
    });
    const modals = createModalManager();
    const openFriendProfile = vi.fn();
    openPersonProfile(
      {
        login: real.login,
        friends: real.friends,
        modals,
        navigation: { linkToBareRoot: () => "https://seedbible.org/" },
        app: { toast: vi.fn() },
        openFriendProfile,
      },
      userId
    );
    const container = document.createElement("div");
    const modal = modals.modals.value.at(-1)!;
    act(() =>
      render(<>{(modal.content as () => preact.VNode)()}</>, container)
    );
    onTestFinished(() => act(() => render(null, container)));
    return { container, modals, openFriendProfile };
  }

  it("opens a friend's full profile and closes the card", async () => {
    const { container, modals, openFriendProfile } = await openCard(ADA);

    const button = await vi.waitFor(() => {
      const found = [...container.querySelectorAll("button")].find(
        (b) => b.textContent === "View full profile"
      );
      expect(found).toBeDefined();
      return found!;
    });
    act(() => button.click());

    expect(openFriendProfile).toHaveBeenCalledWith(ADA);
    expect(modals.modals.value).toEqual([]);
  });

  it("isn't offered for someone who isn't a friend", async () => {
    const { container } = await openCard("stranger");

    await vi.waitFor(() =>
      expect(container.textContent).toContain("Add friend")
    );
    expect(container.textContent).not.toContain("View full profile");
  });
});
