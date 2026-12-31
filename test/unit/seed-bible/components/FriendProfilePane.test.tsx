import { render } from "preact";
import { act } from "preact/test-utils";
import { computed, signal, type Signal } from "@preact/signals";
import {
  FriendProfilePane,
  FriendProfilePaneTitle,
} from "@packages/seed-bible/seed-bible/components/FriendProfilePane/FriendProfilePane";
import { getUserAnimalVisual } from "@packages/seed-bible/seed-bible/managers/UserVisual";
import { openPersonProfile } from "@packages/seed-bible/seed-bible/components/FriendsPane/PersonCard";
import {
  createFriendContentManager,
  type CreateFriendContentManagerOptions,
} from "@packages/seed-bible/seed-bible/managers/FriendContentManager";
import { createFriendReadLimiter } from "@packages/seed-bible/seed-bible/managers/friendContentFreshness";
import { createModalManager } from "@packages/seed-bible/seed-bible/managers/ModalManager";
import type { Annotation } from "@packages/seed-bible/seed-bible/managers/AnnotationsManager";
import type { Playlist } from "@packages/seed-bible/seed-bible/managers/PlaylistManager";
import type {
  ReadingPlan,
  ReadingPlanProgress,
} from "@packages/seed-bible/seed-bible/managers/ReadingPlansManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import { createRealFriendContent } from "../testUtils/realFriendContent";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});

const ADA = "ada0ada0-0000-4000-8000-000000000ada";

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

/** A plan of four one-reading days, `doneDays` of them read, started today. */
function startedPlan(title: string, doneDays: number) {
  const address = title.toLowerCase().replace(/\W+/g, "-");
  const plan = {
    address,
    recordName: "author-1",
    authorUserId: "author-1",
    locale: "en-US",
    title,
    description: null,
    cadenceOptions: [
      {
        id: "daily",
        label: "Daily",
        cadence: { segments: [{ type: "read", days: 1, sessionsPerDay: 1 }] },
      },
    ],
    defaultCadenceId: "daily",
    status: "complete",
    schemaVersion: 1,
    createdAtMs: 1000,
    updatedAtMs: 1000,
    sessions: ["s1", "s2", "s3", "s4"].map((id) => ({
      id: `${address}-${id}`,
      readings: [
        {
          id: `${address}-${id}-r1`,
          item: { type: "bible-verse", ref: { bookId: "JHN", chapter: 1 } },
        },
      ],
    })),
  } as unknown as ReadingPlan;
  const progress = {
    id: `progress-${address}`,
    planId: `rp_${plan.recordName}_${address}`,
    recordName: ADA,
    userId: ADA,
    selectedCadenceId: "daily",
    selfPaced: false,
    startedAtMs: Date.now(),
    timeZone: "utc",
    sessions: plan.sessions.slice(0, doneDays).map((session) => ({
      sessionId: session.id,
      completedReadingIds: session.readings.map((reading) => reading.id),
      partialChapters: [],
      completedAtMs: Date.now(),
    })),
    percentComplete: doneDays / plan.sessions.length,
    totalSessions: plan.sessions.length,
    totalReadings: plan.sessions.length,
    createdAtMs: Date.now(),
    updatedAtMs: Date.now(),
  } as unknown as ReadingPlanProgress;
  return { plan, progress };
}

interface Options {
  notes?: Annotation[];
  highlights?: { address: string; data: unknown }[];
  playlists?: Playlist[];
  /** Makes reading Ada's notes and highlights fail until set back. */
  failReads?: { value: boolean };
  /** Holds back reading Ada's notes and highlights until it settles. */
  holdReads?: Promise<void>;
  /** Ada's reading plans, each with her progress through it. */
  plans?: ReturnType<typeof startedPlan>[];
  /** What a fresh read of Ada's public profile gives back. */
  profile?: () => Promise<unknown>;
  signedOut?: boolean;
  /** The friends list hasn't been read yet. */
  friendsStillLoading?: boolean;
  /** Each chapter's verses, by "BOOK chapter", as the Bible API serves them. */
  chapters?: Record<string, string[]>;
  /** The app has no reader to open a plan beside, so it gives no way to. */
  plansCantOpen?: boolean;
  /** Whether Ada's playlists have been read yet; true when left out. */
  playlistsRead?: Signal<boolean>;
  /** Ada's playlists as a signal, to change them as a read lands. */
  adaPlaylists?: Signal<Playlist[]>;
  /** Ada isn't a friend, nor in any request: the app knows nothing of her. */
  stranger?: boolean;
  /**
   * Ada is in the friends list, but her profile hasn't been read yet, as
   * just after sign-in: her entry has an empty name and picture meanwhile.
   */
  adaProfileUnread?: boolean;
  /** Opens the page for this ID instead of Ada's, as a `?person=` link would. */
  openAs?: string;
}

/**
 * The page over the real friends and friend-content managers, signed in as
 * a friend of Ada's. The records server, holding Ada's notes, highlights and
 * playlists, is the one thing stood in for.
 */
async function createPage(options: Options = {}) {
  const real = await createRealFriendContent({
    friendIds: options.stranger ? [] : [ADA],
    names: { [ADA]: "Ada" },
  });
  const { os, login, friends } = real;
  vi.spyOn(os, "listAllDataByMarker").mockImplementation(
    async (recordName: string, marker: string) => {
      await options.holdReads;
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
  if (options.profile) {
    vi.mocked(login.getPublicProfile).mockImplementation(
      options.profile as never
    );
  }
  if (options.signedOut) {
    login.userId.value = null;
  }
  const bibleData = {
    // What a highlight's translation name is read from.
    translationBooks: signal(new Map()),
    getTranslationBooks: vi.fn(async () => {
      throw new Error("offline");
    }),
    getCachedTranslationBookChapter: vi.fn(() => undefined),
    getTranslationBookChapter: vi.fn(
      async (_translationId: string, bookId: string, chapter: number) => {
        const verses = options.chapters?.[`${bookId} ${chapter}`];
        if (!verses) {
          throw new Error("offline");
        }
        return {
          chapter: {
            content: verses.map((verse, index) => ({
              type: "verse",
              number: index + 1,
              content: [verse],
            })),
          },
        };
      }
    ),
  };
  const friendContent = createFriendContentManager({
    os,
    friendIds: friends.friendIds,
    friendsLoaded: friends.hasLoaded,
    friendReads: createFriendReadLimiter(),
    bibleData:
      bibleData as unknown as CreateFriendContentManagerOptions["bibleData"],
  });
  onTestFinished(() => friendContent.dispose());

  const modals = createModalManager();
  const plans = options.plans ?? [];
  const state = {
    login,
    friends: options.friendsStillLoading
      ? { ...friends, hasLoaded: signal(false) }
      : options.adaProfileUnread
        ? {
            ...friends,
            friends: computed(() =>
              friends.friends.value.map((friend) => ({
                ...friend,
                name: null,
                pictureUrl: null,
              }))
            ),
            hasProfile: () => false,
          }
        : friends,
    friendContent,
    modals,
    navigation: {
      linkToBareRoot: (query: Record<string, string>) =>
        `https://seedbible.org/?${new URLSearchParams(query)}`,
    },
    // What the share sheet reads to leave out what an embed can't do.
    app: {
      toast: vi.fn(),
      isMinimalEmbed: signal(false),
      isMobile: signal(false),
      siteName: signal("Seed Bible"),
    },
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
        userId === ADA && options.adaPlaylists
          ? options.adaPlaylists
          : signal(userId === ADA ? (options.playlists ?? []) : []),
      hasReadUserPlaylists: () => options.playlistsRead ?? signal(true),
    },
    readingPlans: {
      getUserReadingPlanProgresses: (userId: string) =>
        signal(userId === ADA ? plans.map((p) => p.progress) : []),
      getReadingPlanByLocator: (recordName: string, address: string) =>
        signal(
          plans.find(
            ({ plan }) =>
              plan.recordName === recordName && plan.address === address
          )?.plan ?? null
        ),
    },
  } as unknown as SeedBibleState;

  const container = document.createElement("div");
  document.body.appendChild(container);
  const onOpenPassage = vi.fn();
  const onOpenAnnotationThread = vi.fn();
  const onOpenReadingPlan = vi.fn();
  act(() => {
    render(
      <FriendProfilePane
        state={state}
        userId={options.openAs ?? ADA}
        onOpenPassage={onOpenPassage}
        onOpenAnnotationThread={onOpenAnnotationThread}
        onPlayPlaylist={vi.fn()}
        onOpenReadingPlan={
          options.plansCantOpen ? undefined : onOpenReadingPlan
        }
      />,
      container
    );
  });
  onTestFinished(() => {
    act(() => render(null, container));
    container.remove();
  });

  return {
    container,
    state,
    login,
    friends,
    modals,
    onOpenPassage,
    onOpenAnnotationThread,
    onOpenReadingPlan,
  };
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

  it("opens a note in its thread, not the reader, with no way to edit or delete it", async () => {
    const { container, onOpenPassage, onOpenAnnotationThread } =
      await createPage({
        notes: [note("n1", "JHN", 3, "God so loved")],
      });
    await vi.waitFor(() => expect(text(container)).toContain("God so loved"));

    expect(container.querySelector(".sb-content-kebab")).toBeNull();
    act(() => {
      container.querySelector<HTMLButtonElement>(".sb-content-quote")!.click();
    });
    expect(onOpenAnnotationThread).toHaveBeenCalledWith(
      expect.objectContaining({ id: "n1" })
    );
    expect(onOpenPassage).not.toHaveBeenCalled();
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

  it("shows the plan they're furthest along, and opens it", async () => {
    const john = startedPlan("Gospel of John", 1);
    const psalms = startedPlan("Psalms", 2);
    const { container, onOpenReadingPlan } = await createPage({
      plans: [john, psalms],
    });

    const card = await vi.waitFor(() => {
      const found = container.querySelector<HTMLButtonElement>(
        "button.sb-profile-plans"
      );
      expect(found).not.toBeNull();
      return found!;
    });
    expect(card.textContent).toContain("Ada's reading plans");
    expect(card.textContent).toContain("Psalms");
    expect(card.textContent).not.toContain("Gospel of John");

    act(() => card.click());
    expect(onOpenReadingPlan).toHaveBeenCalledWith(psalms.plan);
  });

  it("shows their plan without offering to open it when it can't be opened", async () => {
    const { container } = await createPage({
      plans: [startedPlan("Psalms", 2)],
      plansCantOpen: true,
    });

    await vi.waitFor(() =>
      expect(
        container.querySelector(".sb-profile-plans")?.textContent
      ).toContain("Psalms")
    );
    expect(container.querySelector("button.sb-profile-plans")).toBeNull();
    expect(text(container)).not.toContain("View plan");
  });

  it("says so when they aren't reading a plan", async () => {
    const finished = startedPlan("Gospel of John", 4);
    const { container } = await createPage({ plans: [finished] });

    await vi.waitFor(() =>
      expect(text(container)).toContain("Ada isn't reading a plan right now.")
    );
    expect(container.querySelector("button.sb-profile-plans")).toBeNull();
  });

  it("shows the description and location from their profile", async () => {
    const { container } = await createPage({
      profile: async () => ({
        name: "Ada",
        pictureUrl: null,
        location: "Lagos",
        description: "Reading through John this month.",
      }),
    });

    await vi.waitFor(() =>
      expect(text(container)).toContain("Reading through John this month.")
    );
    expect(text(container)).toContain("Lagos");
  });

  it("rings their avatar in their color, as their small avatar elsewhere", async () => {
    const { container } = await createPage();

    const avatar = container.querySelector<HTMLElement>(".sb-profile-avatar")!;
    expect(avatar.style.getPropertyValue("--sb-profile-avatar-ring")).toBe(
      getUserAnimalVisual(ADA).color
    );
  });

  it("shows their picture, and their initials if it doesn't load", async () => {
    const pictureUrl = `https://example.org/ada "at" (home).png`;
    const { container } = await createPage({
      profile: async () => ({ name: "Ada Obi", pictureUrl }),
    });

    await vi.waitFor(() =>
      expect(
        container.querySelector(".sb-profile-avatar img")?.getAttribute("src")
      ).toBe(pictureUrl)
    );

    act(() => {
      container
        .querySelector(".sb-profile-avatar img")
        ?.dispatchEvent(new Event("error"));
    });
    const avatar = container.querySelector(".sb-profile-avatar");
    expect(avatar?.querySelector("img")).toBeNull();
    expect(avatar?.textContent).toBe("AO");
  });

  it("shows a loading card for someone it doesn't know yet, never a guessed name", async () => {
    let answer!: (profile: unknown) => void;
    const { container } = await createPage({
      stranger: true,
      profile: () => new Promise((resolve) => (answer = resolve)),
    });

    expect(
      container.querySelector('[role="status"][aria-busy="true"]')
    ).not.toBeNull();
    expect(container.querySelector(".sb-skeleton")).not.toBeNull();
    expect(container.querySelector(".sb-profile-name")).toBeNull();
    expect(text(container)).not.toContain("(Anonymous)");
    expect(
      container.querySelector('button[aria-label="Profile options"]')
    ).toBeNull();

    await act(async () => answer({ name: "Ada", pictureUrl: null }));

    await vi.waitFor(() =>
      expect(container.querySelector(".sb-profile-name")?.textContent).toBe(
        "Ada"
      )
    );
    expect(container.querySelector(".sb-skeleton")).toBeNull();
  });

  it("shows a loading card for a friend whose profile hasn't been read yet, not a stand-in name", async () => {
    let answer!: (profile: unknown) => void;
    const { container } = await createPage({
      adaProfileUnread: true,
      profile: () => new Promise((resolve) => (answer = resolve)),
    });

    expect(container.querySelector(".sb-skeleton")).not.toBeNull();
    expect(text(container)).not.toContain("(Anonymous)");

    await act(async () => answer({ name: "Ada", pictureUrl: null }));

    await vi.waitFor(() =>
      expect(container.querySelector(".sb-profile-name")?.textContent).toBe(
        "Ada"
      )
    );
  });

  it.each([
    ["their name once their profile is known", false, "Ada"],
    ["Profile while their profile hasn't been read yet", true, "Profile"],
  ])("titles the page with %s", async (_, adaProfileUnread, title) => {
    const { state } = await createPage({
      adaProfileUnread,
      profile: () => new Promise(() => {}),
    });
    const header = document.createElement("div");
    act(() =>
      render(<FriendProfilePaneTitle state={state} userId={ADA} />, header)
    );
    onTestFinished(() => act(() => render(null, header)));

    expect(header.textContent).toBe(title);
  });

  it("shows a friend's name straight away, while their profile is read again", async () => {
    const { container } = await createPage({
      profile: () => new Promise(() => {}),
    });

    expect(container.querySelector(".sb-profile-name")?.textContent).toBe(
      "Ada"
    );
    expect(container.querySelector(".sb-skeleton")).toBeNull();
  });

  it("says a mangled ID matches no one, without asking the server", async () => {
    const { container, login } = await createPage({ openAs: "ada0ada0-00" });

    expect(text(container)).toContain(
      "We couldn't find anyone with this user ID."
    );
    expect(login.getPublicProfile).not.toHaveBeenCalledWith("ada0ada0-00");
  });

  it("offers to try again when a stranger's profile can't be read, not a guessed name", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    let failing = true;
    const { container } = await createPage({
      stranger: true,
      profile: async () => {
        if (failing) throw new Error("offline");
        return { name: "Ada", pictureUrl: null };
      },
    });

    await vi.waitFor(() =>
      expect(text(container)).toContain("Couldn't load this profile.")
    );
    expect(text(container)).not.toContain("(Anonymous)");
    expect(
      container.querySelector('button[aria-label="Profile options"]')
    ).toBeNull();

    failing = false;
    const retry = [...container.querySelectorAll("button")].find(
      (b) => b.textContent === "Try again"
    )!;
    await act(async () => retry.click());

    await vi.waitFor(() =>
      expect(container.querySelector(".sb-profile-name")?.textContent).toBe(
        "Ada"
      )
    );
  });

  it("says so when no account has the ID, with nothing else to show", async () => {
    const { container } = await createPage({
      profile: async () => null,
    });

    await vi.waitFor(() =>
      expect(text(container)).toContain(
        "We couldn't find anyone with this user ID."
      )
    );
    expect(text(container)).not.toContain("once you're friends");
    expect(text(container)).not.toContain("Add friend");
    expect(
      container.querySelector('button[aria-label="Profile options"]')
    ).toBeNull();
  });

  it("keeps the name from the friends list when their profile can't be read", async () => {
    const { container } = await createPage({
      profile: async () => {
        throw new Error("offline");
      },
    });

    await vi.waitFor(() =>
      expect(text(container)).toContain("Ada hasn't shared")
    );
    expect(container.querySelector(".sb-profile-name")?.textContent).toBe(
      "Ada"
    );
  });

  it("asks to sign in, without reading anything, when signed out", async () => {
    const { container } = await createPage({
      notes: [note("n1", "JHN", 3, "God so loved")],
      signedOut: true,
    });

    // Signed out there are no friends lists, so their profile is read first.
    await vi.waitFor(() =>
      expect(text(container)).toContain(
        "Sign in to see what your friends share."
      )
    );
    await Promise.resolve();
    expect(text(container)).not.toContain("God so loved");
  });

  it("waits for the friends list before deciding what to show", async () => {
    const { container } = await createPage({
      notes: [note("n1", "JHN", 3, "God so loved")],
      friendsStillLoading: true,
    });

    expect(
      container.querySelector(".sb-content-status--loading")
    ).not.toBeNull();
    expect(text(container)).not.toContain("once you're friends");
    expect(
      container.querySelector('input[aria-label="Search Ada\'s content"]')
    ).toBeNull();
  });

  it("finds their highlights by the words of the verse", async () => {
    const { container } = await createPage({
      highlights: [
        {
          address: "highlights:BSB/GEN/1",
          data: { highlights: [{ verse: 1, colorId: "green" }] },
        },
        {
          address: "highlights:BSB/JHN/3",
          data: { highlights: [{ verse: 2, colorId: "green" }] },
        },
      ],
      chapters: {
        "GEN 1": ["In the beginning God created the heavens and the earth."],
        "JHN 3": [
          "Now there was a Pharisee named Nicodemus.",
          "He came to Jesus by night.",
        ],
      },
    });
    await vi.waitFor(() => expect(text(container)).toContain("Genesis 1:1"));

    search(container, "by night");

    await vi.waitFor(() => expect(text(container)).toContain("John 3:2"));
    expect(text(container)).not.toContain("Genesis 1:1");
  });

  it("finds highlights by their words when the search started before they loaded", async () => {
    let release = () => {};
    const holdReads = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { container } = await createPage({
      holdReads,
      highlights: [
        {
          address: "highlights:BSB/JHN/3",
          data: { highlights: [{ verse: 2, colorId: "green" }] },
        },
      ],
      chapters: {
        "JHN 3": [
          "Now there was a Pharisee named Nicodemus.",
          "He came to Jesus by night.",
        ],
      },
    });
    expect(text(container)).toContain("Gathering Ada's content");

    search(container, "by night");
    await act(async () => {
      release();
      await holdReads;
    });

    await vi.waitFor(() => expect(text(container)).toContain("John 3:2"));
  });

  it("waits for their playlists before saying they haven't shared anything", async () => {
    const playlistsRead = signal(false);
    const adaPlaylists = signal<Playlist[]>([]);
    const { container } = await createPage({ playlistsRead, adaPlaylists });
    // Let the read of her notes and highlights (there are none) finish.
    for (let i = 0; i < 5; i++) {
      await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    }

    expect(text(container)).toContain("Gathering Ada's content…");
    expect(text(container)).not.toContain("Ada hasn't shared");

    act(() => {
      adaPlaylists.value = [playlist("p1", "Morning psalms")];
      playlistsRead.value = true;
    });

    await vi.waitFor(() =>
      expect(text(container)).not.toContain("Gathering Ada's content…")
    );
    expect(text(container)).toContain("Morning psalms");
    expect(text(container)).not.toContain("Ada hasn't shared");
  });

  it.each([
    ["annotations", "Ada hasn't written any notes yet."],
    ["highlights", "Ada hasn't highlighted any verses yet."],
    ["playlists", "Ada hasn't made any playlists yet."],
  ])("says when they have no %s", async (filter, message) => {
    const { container } = await createPage();
    await vi.waitFor(() =>
      expect(text(container)).toContain("Ada hasn't shared")
    );

    const select = container.querySelector<HTMLSelectElement>(
      'select[aria-label="Filter Ada\'s content"]'
    )!;
    act(() => {
      select.value = filter;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });

    expect(text(container)).toContain(message);
  });
});

describe("the menu in the corner of their card", () => {
  let writeText: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function openMenu(container: HTMLElement) {
    const trigger = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Profile options"]'
    );
    expect(trigger).not.toBeNull();
    act(() => trigger!.click());
  }
  const menuItem = (label: string) =>
    [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(
      (item) => item.textContent?.includes(label)
    );
  /** Each item's words, without the name of its icon. */
  const menuLabels = () =>
    [...document.querySelectorAll('[role="menuitem"]')].map((item) => {
      const copy = item.cloneNode(true) as Element;
      copy.querySelectorAll(".sb-context-menu-item-icon").forEach((icon) => {
        icon.remove();
      });
      return copy.textContent;
    });

  /** Renders the modal `id` the page opened, as the app's modal host would. */
  function renderModal(state: SeedBibleState, id: string) {
    const modal = state.modals.modals.value.find((m) => m.id === id);
    expect(modal, `the ${id} modal`).toBeDefined();
    const host = document.createElement("div");
    document.body.appendChild(host);
    act(() => render(<>{(modal!.content as () => preact.VNode)()}</>, host));
    onTestFinished(() => {
      act(() => render(null, host));
      host.remove();
    });
    return host;
  }

  it("offers sharing, their user ID and removing them, in place of the friendship line", async () => {
    const { container } = await createPage();
    await vi.waitFor(() =>
      expect(text(container)).toContain("Ada hasn't shared")
    );

    expect(text(container)).not.toContain("You're friends with Ada.");
    expect(
      [...container.querySelectorAll("button")].some(
        (b) => b.textContent === "Remove"
      )
    ).toBe(false);

    openMenu(container);
    expect(menuLabels()).toEqual([
      "Share profile",
      "Copy user ID",
      "Remove friend",
    ]);
  });

  it("copies their user ID", async () => {
    const { container, state } = await createPage();
    openMenu(container);

    await act(async () => menuItem("Copy user ID")!.click());

    expect(writeText).toHaveBeenCalledWith(ADA);
    expect(state.app.toast).toHaveBeenCalledWith("User ID copied to clipboard");
  });

  it("says so when their user ID can't be copied", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    writeText.mockRejectedValue(new Error("denied"));
    const { container, state } = await createPage();
    openMenu(container);

    await act(async () => menuItem("Copy user ID")!.click());

    expect(state.app.toast).toHaveBeenCalledWith(
      "Couldn't copy to your clipboard."
    );
  });

  it("shares a link to their profile page", async () => {
    const { container, state } = await createPage();
    openMenu(container);

    act(() => menuItem("Share profile")!.click());
    const sheet = renderModal(state, `share-person-${ADA}`);
    const shareLink = [...sheet.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Copy profile link")
    );
    await act(async () => shareLink!.click());

    expect(writeText).toHaveBeenCalledWith(
      `https://seedbible.org/?person=${ADA}`
    );
  });

  it("hands their name to the device's share sheet with the link", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: share,
    });
    onTestFinished(() => {
      Reflect.deleteProperty(navigator, "share");
    });
    const { container, state } = await createPage();
    openMenu(container);

    act(() => menuItem("Share profile")!.click());
    const sheet = renderModal(state, `share-person-${ADA}`);
    const shareVia = [...sheet.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Share via…")
    );
    await act(async () => shareVia!.click());

    expect(share).toHaveBeenCalledWith({
      title: "Ada",
      url: `https://seedbible.org/?person=${ADA}`,
    });
  });

  it("removes them after asking, and offers Add friend once that's done", async () => {
    const { container, state } = await createPage();
    await vi.waitFor(() =>
      expect(text(container)).toContain("Ada hasn't shared")
    );
    openMenu(container);

    act(() => menuItem("Remove friend")!.click());
    const confirm = renderModal(state, `remove-friend-${ADA}`);
    const remove = [...confirm.querySelectorAll("button")].find(
      (b) => b.textContent === "Remove"
    )!;
    await act(async () => remove.click());

    await vi.waitFor(() =>
      expect(text(container)).toContain(
        "You'll see Ada's notes, highlights and playlists here once you're friends."
      )
    );
    const addFriend = await vi.waitFor(() => {
      const found = [...container.querySelectorAll("button")].find(
        (b) => b.textContent === "Add friend"
      );
      expect(found?.disabled).toBe(false);
      return found;
    });
    expect(addFriend).toBeDefined();
  });

  it("leaves out Remove friend for someone who isn't a friend", async () => {
    const { container, friends } = await createPage();
    await act(async () => {
      await friends.unfriend(ADA);
    });
    await vi.waitFor(() => expect(text(container)).toContain("Add friend"));

    openMenu(container);

    expect(menuLabels()).toEqual(["Share profile", "Copy user ID"]);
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
      const found = container.querySelector<HTMLButtonElement>(
        'button[aria-label="View Ada\'s full profile"]'
      );
      expect(found).not.toBeNull();
      return found!;
    });
    act(() => button.click());

    expect(openFriendProfile).toHaveBeenCalledWith(ADA);
    expect(modals.modals.value).toEqual([]);
  });
});
