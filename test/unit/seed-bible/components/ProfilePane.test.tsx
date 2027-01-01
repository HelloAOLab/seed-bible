import type { Mock } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { signal, type Signal } from "@preact/signals";
import { ProfilePane } from "@packages/seed-bible/seed-bible/components/ProfilePane/ProfilePane";
import { getUserAnimalVisual } from "@packages/seed-bible/seed-bible/managers/UserVisual";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import type {
  ReadingPlan,
  ReadingPlanMetadata,
  ReadingPlanProgress,
} from "@packages/seed-bible/seed-bible/managers/ReadingPlansManager";
import type { PlaylistPlayHistory } from "@packages/seed-bible/seed-bible/managers/PlaylistManager";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});

interface StateOptions {
  userId?: string | null;
  name?: string | null;
  pictureUrl?: string | null;
  email?: string | null;
  location?: string | null;
  description?: string | null;
  friendIds?: string[];
  /** Whether the user is in the admin studio. */
  isAdmin?: boolean;
  /** How many friend requests are waiting for an answer. */
  incomingRequestCount?: number;
  /** Whether the app is drawn in a frame on someone's page. */
  isEmbed?: boolean;
  /** An embed drawn without the app's sidebar. */
  isCompactEmbed?: boolean;
  /** How many notifications the bell counts as unread. */
  unreadCount?: number;
  /** Plan metadata, full plans and progress, as the manager would hold them. */
  plans?: {
    metas: ReadingPlanMetadata[];
    full: ReadingPlan[];
    progresses: ReadingPlanProgress[];
  };
  playlistHistory?: PlaylistPlayHistory[];
}

// A fixed "now" so the plan card's day maths doesn't move with the clock.
const NOW_MS = Date.UTC(2026, 5, 17, 9, 0, 0);

/** Four one-reading sessions, read one a day. */
function planFixture(
  overrides: {
    address?: string;
    title?: string | null;
    status?: "draft" | "complete";
  } = {}
): { meta: ReadingPlanMetadata; full: ReadingPlan } {
  const address = overrides.address ?? "plan-1";
  const meta = {
    address,
    recordName: "record-1",
    authorUserId: "author-1",
    locale: "en-US",
    title: overrides.title === undefined ? "Gospel of John" : overrides.title,
    description: null,
    cadenceOptions: [
      {
        id: "daily",
        label: "Daily",
        cadence: { segments: [{ type: "read", days: 1, sessionsPerDay: 1 }] },
      },
    ],
    defaultCadenceId: "daily",
    status: overrides.status ?? "complete",
    schemaVersion: 1,
    createdAtMs: NOW_MS,
    updatedAtMs: NOW_MS,
  } as unknown as ReadingPlanMetadata;

  const full = {
    ...meta,
    sessions: ["s1", "s2", "s3", "s4"].map((id) => ({
      id: `${address}-${id}`,
      readings: [
        {
          id: `${address}-${id}-r1`,
          item: {
            type: "bible-verse",
            ref: { bookId: "JHN", chapter: 1, verse: 1 },
          },
        },
      ],
    })),
  } as unknown as ReadingPlan;

  return { meta, full };
}

function historyEntry(
  overrides: Partial<PlaylistPlayHistory> = {}
): PlaylistPlayHistory {
  return {
    id: "hist-1",
    recordName: "user-1",
    userId: "user-1",
    playlistId: "playlist-1",
    playlistRecordName: "user-1",
    playlistTitle: "Morning Psalms",
    playlistDescription: null,
    previousHistoryId: null,
    totalSteps: 4,
    currentStep: 1,
    lastItem: null,
    startedAtMs: 1_000,
    endedAtMs: null,
    durationMs: 0,
    createdAtMs: 1_000,
    updatedAtMs: 1_000,
    ...overrides,
  };
}

/**
 * Progress for `plan` started today, with its first `doneDays` days read.
 * The time zone is fixed so a day boundary doesn't depend on the machine's.
 */
function progressFixture(
  plan: ReadingPlan,
  doneDays: number
): ReadingPlanProgress {
  return {
    id: `progress-${plan.address}`,
    planId: `rp_${plan.recordName}_${plan.address}`,
    recordName: plan.recordName,
    userId: "user-1",
    selectedCadenceId: "daily",
    selfPaced: false,
    startedAtMs: NOW_MS,
    timeZone: "utc",
    sessions: plan.sessions.slice(0, doneDays).map((session) => ({
      sessionId: session.id,
      completedReadingIds: session.readings.map((reading) => reading.id),
      partialChapters: [],
      completedAtMs: NOW_MS,
    })),
    percentComplete: doneDays / plan.sessions.length,
    totalSessions: plan.sessions.length,
    totalReadings: plan.sessions.length,
    createdAtMs: NOW_MS,
    updatedAtMs: NOW_MS,
  } as unknown as ReadingPlanProgress;
}

function createState(options: StateOptions = {}) {
  const {
    userId = "user-1",
    name = "Craig Anders",
    pictureUrl = null,
    email = "craig@example.org",
    location = null,
    description = null,
  } = options;

  const logout = vi.fn(async () => {});
  const login = vi.fn(async () => null);
  const openFeed = vi.fn(() => {});
  const openSettings = vi.fn(() => {});

  const state = {
    login: {
      userId: signal(userId) as Signal<string | null>,
      profile: signal(
        name == null && pictureUrl == null
          ? null
          : { name, pictureUrl, location, description }
      ),
      userInfo: signal(email == null ? null : { id: userId, email }),
      logout,
      login,
    },
    // By default the user has no plans, so the card falls back to its prompt.
    readingPlans: {
      userReadingPlans: signal(options.plans?.metas ?? []),
      fullReadingPlans: signal(options.plans?.full ?? []),
      userReadingPlanProgresses: signal(options.plans?.progresses ?? []),
    },
    playlists: {
      userPlaylistHistory: signal(options.playlistHistory ?? []),
    },
    notifications: {
      unreadCount: signal(options.unreadCount ?? 0),
      openFeed,
    },
    openSettings,
    os: { connectionId: "conn-1" },
    app: {
      toast: vi.fn(),
      isMinimalEmbed: signal(options.isEmbed ?? false),
      isCompactEmbed: signal(options.isCompactEmbed ?? false),
    },
    admin: { hasAccess: signal(options.isAdmin ?? false) },
    friends: {
      friendIds: signal(options.friendIds ?? []),
      incomingRequests: signal(
        Array.from({ length: options.incomingRequestCount ?? 0 }, (_, i) => ({
          id: `request-${i}`,
          userId: `requester-${i}`,
        }))
      ),
    },
  } as unknown as SeedBibleState;

  return { state, logout, login, openFeed, openSettings };
}

describe("ProfilePane", () => {
  let container: HTMLDivElement;
  let onClose: Mock<() => void>;
  let onEditProfile: Mock<() => void>;
  let onOpenReadingPlans: Mock<() => void>;
  let onOpenPlaylistHistory: Mock<() => void>;
  let onContinuePlaylist: Mock<
    (entry: PlaylistPlayHistory) => void | Promise<void>
  >;
  let onOpenYourContent: Mock<() => void>;
  let onOpenFriends: Mock<() => void>;
  let onOpenAdmin: Mock<() => void>;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    onClose = vi.fn(() => {});
    onEditProfile = vi.fn(() => {});
    onOpenReadingPlans = vi.fn(() => {});
    onOpenPlaylistHistory = vi.fn(() => {});
    onContinuePlaylist = vi.fn(() => {});
    onOpenYourContent = vi.fn(() => {});
    onOpenFriends = vi.fn(() => {});
    onOpenAdmin = vi.fn(() => {});
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  function renderPane(state: SeedBibleState) {
    act(() => {
      render(
        <ProfilePane
          state={state}
          onClose={onClose}
          onEditProfile={onEditProfile}
          onOpenReadingPlans={onOpenReadingPlans}
          onOpenPlaylistHistory={onOpenPlaylistHistory}
          onContinuePlaylist={onContinuePlaylist}
          onOpenYourContent={onOpenYourContent}
          onOpenFriends={onOpenFriends}
          onOpenAdmin={onOpenAdmin}
        />,
        container
      );
    });
  }

  describe.each([
    { who: "signed in", userId: "user-1" },
    { who: "signed out", userId: null },
  ])("the header, $who", ({ userId }) => {
    const button = (label: string) =>
      container.querySelector<HTMLButtonElement>(
        `button[aria-label="${label}"]`
      )!;

    it("names the screen for screen readers only", () => {
      renderPane(createState({ userId }).state);

      const heading = container.querySelector("h1");
      expect(heading?.textContent).toBe("Profile");
      expect(heading?.classList.contains("sb-visually-hidden")).toBe(true);
    });

    it("opens notifications from the bell, which counts the unread ones", () => {
      const { state, openFeed } = createState({ userId, unreadCount: 3 });
      renderPane(state);

      const bell = button("Notifications, 3 unread");
      expect(bell.textContent).toContain("3");
      act(() => bell.click());

      expect(openFeed).toHaveBeenCalledTimes(1);
      expect(onClose).not.toHaveBeenCalled();
    });

    it("has no bell in an embed, where the list never opens", () => {
      renderPane(createState({ userId, isEmbed: true }).state);

      expect(
        container.querySelector('button[aria-label^="Notifications"]')
      ).toBeNull();
      expect(button("Close")).not.toBeNull();
    });

    it("has no settings button in a compact embed, which has no sidebar", () => {
      renderPane(
        createState({ userId, isEmbed: true, isCompactEmbed: true }).state
      );

      expect(
        container.querySelector('button[aria-label="Settings"]')
      ).toBeNull();
      expect(button("Close")).not.toBeNull();
    });

    it("opens Settings from its button", () => {
      const { state, openSettings } = createState({ userId });
      renderPane(state);

      act(() => button("Settings").click());

      expect(openSettings).toHaveBeenCalledTimes(1);
      expect(onClose).not.toHaveBeenCalled();
    });

    it("closes from its close button", () => {
      renderPane(createState({ userId }).state);

      act(() => button("Close").click());

      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it("shows the signed-in user's name", () => {
    const { state } = createState({ name: "Craig Anders" });
    renderPane(state);

    expect(container.querySelector(".sb-profile-name")?.textContent).toBe(
      "Craig Anders"
    );
  });

  it("shows the user's email", () => {
    const { state } = createState({ email: "craig@example.org" });
    renderPane(state);

    expect(container.querySelector(".sb-profile-email")?.textContent).toContain(
      "craig@example.org"
    );
  });

  it("shows the location beside the email when the user has set one", () => {
    const { state } = createState({ location: "Austin, TX" });
    renderPane(state);

    const location = container.querySelector(".sb-profile-location");
    expect(location?.textContent).toContain("Austin, TX");
    // The pin icon marks it as a location rather than more of the email.
    expect(location?.textContent).toContain("location_on");
  });

  it("leaves out the location line when the user has not set one", () => {
    const { state } = createState({ location: null });
    renderPane(state);

    expect(container.querySelector(".sb-profile-location")).toBeNull();
    expect(container.querySelector(".sb-profile-email")).not.toBeNull();
  });

  it("shows the description below the name", () => {
    const { state } = createState({ description: "Reading through Psalms." });
    renderPane(state);

    const description = container.querySelector(".sb-profile-description");
    expect(description?.textContent).toContain("Reading through Psalms.");
  });

  it("leaves out the description when the user has not set one", () => {
    const { state } = createState({ description: null });
    renderPane(state);

    expect(container.querySelector(".sb-profile-description")).toBeNull();
  });

  it("offers no Read more for a description that fits on its line", () => {
    const { state } = createState({ description: "Reading through Psalms." });
    renderPane(state);

    expect(container.querySelector(".sb-expandable-text-toggle")).toBeNull();
  });

  it("collapses a description written as several lines to its first", () => {
    // Whether a single line is too wide is a measurement, and jsdom has no
    // layout to measure (see ExpandableText.test.tsx). A description with
    // real line breaks needs no measurement, so it is what exercises the
    // wiring here.
    const { state } = createState({
      description: "Reading through Psalms.\nOne a morning before work.",
    });
    renderPane(state);

    const description = container.querySelector(".sb-profile-description");
    expect(description?.textContent).toContain("Reading through Psalms.");
    expect(description?.textContent).not.toContain("before work");

    const toggle = container.querySelector(
      ".sb-expandable-text-toggle"
    ) as HTMLButtonElement;
    expect(toggle.textContent).toBe("Read more");

    act(() => {
      toggle.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(description?.textContent).toContain("before work");
  });

  it("falls back to initials when the user has no profile picture", () => {
    const { state } = createState({ name: "Craig Anders" });
    renderPane(state);

    const avatar = container.querySelector(".sb-profile-avatar");
    expect(avatar?.textContent).toBe("CA");
    expect(avatar?.querySelector("img")).toBeNull();
  });

  it("uses one initial for a single-word name", () => {
    const { state } = createState({ name: "Craig" });
    renderPane(state);

    expect(container.querySelector(".sb-profile-avatar")?.textContent).toBe(
      "C"
    );
  });

  it("shows the profile picture instead of initials when there is one", () => {
    const { state } = createState({ pictureUrl: "https://example.org/me.png" });
    renderPane(state);

    const avatar = container.querySelector(".sb-profile-avatar") as HTMLElement;
    expect(avatar.textContent).toBe("");
    expect(avatar.querySelector("img")?.getAttribute("src")).toBe(
      "https://example.org/me.png"
    );
  });

  it("shows a picture whose address has spaces, quotes or brackets", () => {
    const pictureUrl = `https://example.org/my "best" (photo).png`;
    const { state } = createState({ pictureUrl });
    renderPane(state);

    expect(
      container.querySelector(".sb-profile-avatar img")?.getAttribute("src")
    ).toBe(pictureUrl);
  });

  it("falls back to initials when the picture doesn't load", () => {
    const { state } = createState({
      name: "Craig Anders",
      pictureUrl: "https://example.org/gone.png",
    });
    renderPane(state);

    act(() => {
      container
        .querySelector(".sb-profile-avatar img")
        ?.dispatchEvent(new Event("error"));
    });

    const avatar = container.querySelector(".sb-profile-avatar");
    expect(avatar?.querySelector("img")).toBeNull();
    expect(avatar?.textContent).toBe("CA");
  });

  // Changing the picture is part of editing, on the edit screen; the card
  // keeps one way in, its pencil.
  it("rings your avatar in your color, as your small avatar elsewhere", () => {
    const { state } = createState({ userId: "user-7" });
    renderPane(state);

    const avatar = container.querySelector<HTMLElement>(".sb-profile-avatar")!;
    expect(avatar.style.getPropertyValue("--sb-profile-avatar-ring")).toBe(
      getUserAnimalVisual("user-7").color
    );
  });

  it("offers no picture editing on the profile card itself", () => {
    const { state } = createState({ pictureUrl: "https://example.org/me.png" });
    renderPane(state);

    expect(container.querySelector(".sb-profile-avatar-button")).toBeNull();
    expect(container.querySelector(".sb-profile-avatar-edit")).toBeNull();
    expect(container.querySelector(".sb-profile-avatar img")).not.toBeNull();
  });

  it("opens the edit screen from the pencil on the profile card", () => {
    const { state } = createState();
    renderPane(state);

    act(() => {
      (
        container.querySelector(".sb-profile-card-edit") as HTMLButtonElement
      ).click();
    });

    expect(onEditProfile).toHaveBeenCalledTimes(1);
  });

  describe("the menu beside the pencil", () => {
    let writeText: ReturnType<typeof vi.fn>;
    beforeEach(() => {
      writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText },
        configurable: true,
      });
    });

    const openMenu = () => {
      const trigger = container.querySelector<HTMLButtonElement>(
        '.sb-profile-card-actions button[aria-label="Profile options"]'
      );
      expect(trigger).not.toBeNull();
      act(() => trigger!.click());
    };
    const menuItems = () => [
      ...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
    ];

    it("offers sharing your profile and copying your user ID, and nothing to remove", () => {
      const { state } = createState();
      renderPane(state);
      openMenu();

      const labels = menuItems().map((item) => item.textContent ?? "");
      expect(labels).toHaveLength(2);
      expect(labels[0]).toContain("Share profile");
      expect(labels[1]).toContain("Copy user ID");
    });

    it("copies your own user ID", async () => {
      const { state } = createState({ userId: "user-7" });
      renderPane(state);
      openMenu();

      await act(async () => menuItems()[1]!.click());

      expect(writeText).toHaveBeenCalledWith("user-7");
      expect(state.app.toast).toHaveBeenCalledWith(
        "User ID copied to clipboard"
      );
    });
  });

  it("opens the edit screen from the name too", () => {
    const { state } = createState();
    renderPane(state);

    act(() => {
      (
        container.querySelector(".sb-profile-name-button") as HTMLButtonElement
      ).click();
    });

    expect(onEditProfile).toHaveBeenCalledTimes(1);
  });

  // The labelled button was replaced by the pencil above.
  it("no longer offers an account settings button", () => {
    const { state } = createState();
    renderPane(state);

    expect(container.querySelector(".sb-profile-account-button")).toBeNull();
  });

  it("hides playlist history until a playlist has been played", () => {
    const { state } = createState();
    renderPane(state);

    expect(container.querySelector(".sb-profile-playlist-history")).toBeNull();
    expect(container.textContent).not.toContain("View all");
  });

  it("features the latest playlist on the history card and continues it", () => {
    const older = historyEntry({
      id: "older",
      playlistTitle: "Older study",
      startedAtMs: 1_000,
      currentStep: 0,
    });
    const latest = historyEntry({
      id: "latest",
      playlistTitle: "Morning Psalms",
      startedAtMs: 5_000,
      currentStep: 1,
      totalSteps: 4,
    });
    const { state } = createState({ playlistHistory: [older, latest] });
    renderPane(state);

    const card = container.querySelector(
      ".sb-profile-playlist-history"
    ) as HTMLElement;
    const plans = container.querySelector(".sb-profile-plans");
    expect(card).not.toBeNull();
    expect(
      plans!.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(card.textContent).toContain("My playlist history");
    expect(card.textContent).toContain("Morning Psalms");
    expect(card.textContent).not.toContain("Older study");
    expect(card.textContent).toContain("Continue latest playlist");
    expect(card.textContent).toContain("View all");

    const fill = card.querySelector(".sb-profile-progress-fill") as HTMLElement;
    expect(fill.style.width).toBe("50%");

    act(() => {
      (
        card.querySelector(".sb-profile-playlist-continue") as HTMLButtonElement
      ).click();
    });
    expect(onContinuePlaylist).toHaveBeenCalledWith(latest);
    expect(onOpenPlaylistHistory).not.toHaveBeenCalled();
  });

  it("shows a small spinner while the latest playlist is opening", async () => {
    let resolvePlay: () => void = () => {};
    onContinuePlaylist.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolvePlay = resolve;
        })
    );
    const { state } = createState({
      playlistHistory: [historyEntry({ playlistTitle: "Morning Psalms" })],
    });
    renderPane(state);

    const button = container.querySelector(
      ".sb-profile-playlist-continue"
    ) as HTMLButtonElement;
    act(() => {
      button.click();
    });

    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.querySelector(".sb-spinner")).not.toBeNull();
    expect(onContinuePlaylist).toHaveBeenCalledTimes(1);

    act(() => {
      button.click();
    });
    expect(onContinuePlaylist).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolvePlay();
    });
    expect(button.getAttribute("aria-busy")).toBe("false");
    expect(button.querySelector(".sb-spinner")).toBeNull();
  });

  it("clears the spinner when the latest playlist cannot be opened", async () => {
    onContinuePlaylist.mockRejectedValueOnce(new Error("missing"));
    const { state } = createState({
      playlistHistory: [historyEntry({ playlistTitle: "Morning Psalms" })],
    });
    renderPane(state);

    const button = container.querySelector(
      ".sb-profile-playlist-continue"
    ) as HTMLButtonElement;
    await act(async () => {
      button.click();
    });

    expect(button.querySelector(".sb-spinner")).toBeNull();
    expect(button.getAttribute("aria-busy")).toBe("false");
  });

  it("opens the full history from View all without continuing", () => {
    const { state } = createState({
      playlistHistory: [historyEntry({ playlistTitle: "Morning Psalms" })],
    });
    renderPane(state);

    const viewAll = container.querySelector(
      ".sb-profile-playlist-history .sb-profile-plans-link"
    ) as HTMLButtonElement;
    act(() => {
      viewAll.click();
    });

    expect(onOpenPlaylistHistory).toHaveBeenCalledTimes(1);
    expect(onContinuePlaylist).not.toHaveBeenCalled();
  });

  it("offers replay when the latest playlist is finished", () => {
    const { state } = createState({
      playlistHistory: [
        historyEntry({ currentStep: 3, totalSteps: 4, playlistTitle: "Done" }),
      ],
    });
    renderPane(state);

    const card = container.querySelector(".sb-profile-playlist-history");
    expect(card?.textContent).toContain("Replay latest playlist");
    expect(card?.textContent).toContain("Done");
  });

  it("opens the your content screen from its row", () => {
    const { state } = createState();
    renderPane(state);

    const row = Array.from(container.querySelectorAll(".sb-profile-row")).find(
      (el) => el.textContent?.includes("Your content")
    ) as HTMLButtonElement;

    act(() => {
      row.click();
    });

    expect(onOpenYourContent).toHaveBeenCalledTimes(1);
  });

  describe("admin row", () => {
    const adminRow = () =>
      Array.from(container.querySelectorAll(".sb-profile-row")).find(
        (row) =>
          row.querySelector(".sb-profile-row-title")?.textContent === "Admin"
      ) as HTMLButtonElement | undefined;

    it("is hidden from people outside the admin studio", () => {
      const { state } = createState();
      renderPane(state);

      expect(adminRow()).toBeUndefined();
    });

    it("opens the admin page for admins", () => {
      const { state } = createState({ isAdmin: true });
      renderPane(state);

      act(() => adminRow()!.click());

      expect(onOpenAdmin).toHaveBeenCalledTimes(1);
    });
  });

  describe("friends row", () => {
    const friendsRow = () =>
      Array.from(container.querySelectorAll(".sb-profile-row")).find(
        (row) =>
          row.querySelector(".sb-profile-row-title")?.textContent === "Friends"
      ) as HTMLButtonElement | undefined;
    const subtitle = () =>
      friendsRow()?.querySelector(".sb-profile-row-subtitle")?.textContent;

    it("opens the friends screen", () => {
      const { state } = createState();
      renderPane(state);

      act(() => friendsRow()!.click());

      expect(onOpenFriends).toHaveBeenCalledTimes(1);
    });

    it("invites the user to add friends when they have none", () => {
      const { state } = createState();
      renderPane(state);

      expect(subtitle()).toBe("Add friends and see what they're reading");
    });

    it("counts friends, and requests waiting for an answer", () => {
      const { state } = createState({
        friendIds: ["ada", "bob"],
        incomingRequestCount: 1,
      });
      renderPane(state);

      expect(subtitle()).toBe("2 friends · 1 request");
    });

    it("uses the singular for one friend", () => {
      const { state } = createState({ friendIds: ["ada"] });
      renderPane(state);

      expect(subtitle()).toBe("1 friend");
    });
  });

  it("signs the user out from the sign out button", () => {
    const { state, logout } = createState();
    renderPane(state);

    const button = container.querySelector(
      ".sb-profile-logout"
    ) as HTMLButtonElement;
    // Named and iconed to match the account settings page's own button, so
    // read the label span past the icon's ligature text.
    expect(button.textContent).toBe("logoutSign out");
    act(() => {
      button.click();
    });

    expect(logout).toHaveBeenCalledTimes(1);
  });

  it("prompts a signed-out visitor to log in instead of showing a profile", () => {
    const { state, login } = createState({
      userId: null,
      name: null,
      email: null,
    });
    renderPane(state);

    expect(container.querySelector(".sb-profile-logout")).toBeNull();
    expect(container.querySelector(".sb-profile-card-edit")).toBeNull();
    expect(container.querySelector(".sb-profile-playlist-history")).toBeNull();

    const button = container.querySelector(
      ".sb-profile-signin"
    ) as HTMLButtonElement;
    expect(button.textContent).toBe("Log in");
    act(() => {
      button.click();
    });

    expect(login).toHaveBeenCalledTimes(1);
  });

  // Highlights, notes and bookmarks made signed out are kept on the device, so
  // a signed-out visitor needs a way in to see and manage them.
  it("opens the your content screen for a signed-out visitor", () => {
    const { state } = createState({ userId: null, name: null, email: null });
    renderPane(state);

    const row = Array.from(container.querySelectorAll(".sb-profile-row")).find(
      (el) => el.textContent?.includes("Your content")
    ) as HTMLButtonElement | undefined;
    expect(row?.textContent).toContain(
      "Highlights, notes and bookmarks saved on this device"
    );

    act(() => {
      row?.click();
    });

    expect(onOpenYourContent).toHaveBeenCalledTimes(1);
  });

  it("invites the user to start a plan when they have none in progress", () => {
    const { state } = createState();
    renderPane(state);

    const card = container.querySelector(".sb-profile-plans");
    expect(card).not.toBeNull();
    expect(card?.textContent).toContain("You haven't started a plan yet.");
    // Nothing to show progress for, so no bar is drawn.
    expect(container.querySelector(".sb-profile-progress")).toBeNull();
  });

  it("opens the plans pane from the plans card", () => {
    const { state } = createState();
    renderPane(state);

    act(() => {
      (
        container.querySelector(".sb-profile-plans") as HTMLButtonElement
      ).click();
    });

    expect(onOpenReadingPlans).toHaveBeenCalledTimes(1);
  });

  describe("with a plan in progress", () => {
    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW_MS);
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("features the plan with its day, total and progress bar", () => {
      const { meta, full } = planFixture();
      const { state } = createState({
        plans: {
          metas: [meta],
          full: [full],
          progresses: [progressFixture(full, 1)],
        },
      });
      renderPane(state);

      const card = container.querySelector(".sb-profile-plans");
      expect(card?.textContent).toContain("Gospel of John");
      // One of four days read, so the next one to read is day 2.
      expect(card?.textContent).toContain("Day 2 of 4");

      const bar = container.querySelector(
        ".sb-profile-progress"
      ) as HTMLElement;
      expect(bar.getAttribute("aria-valuenow")).toBe("2");
      expect(bar.getAttribute("aria-valuemax")).toBe("4");
      expect(
        (bar.querySelector(".sb-profile-progress-fill") as HTMLElement).style
          .width
      ).toBe("25%");
      // Today's reading is done, so the streak reads one day.
      expect(
        container.querySelector(".sb-profile-plans-stats")?.textContent
      ).toBe("Day 2 of 4 · local_fire_department1");
    });

    it("falls back to a placeholder when the plan has no title", () => {
      const { meta, full } = planFixture({ title: null });
      const { state } = createState({
        plans: {
          metas: [meta],
          full: [full],
          progresses: [progressFixture(full, 1)],
        },
      });
      renderPane(state);

      expect(
        container.querySelector(".sb-profile-plans-name")?.textContent
      ).toBe("Untitled plan");
    });

    // A draft is the user's own unfinished plan, not something to read.
    it("ignores a draft plan and features the published one", () => {
      const draft = planFixture({ address: "draft-1", status: "draft" });
      const published = planFixture({
        address: "plan-2",
        title: "Psalms in a month",
      });
      const { state } = createState({
        plans: {
          metas: [draft.meta, published.meta],
          full: [draft.full, published.full],
          progresses: [
            // The draft is further along, so it would win if it counted.
            progressFixture(draft.full, 3),
            progressFixture(published.full, 1),
          ],
        },
      });
      renderPane(state);

      expect(
        container.querySelector(".sb-profile-plans-name")?.textContent
      ).toBe("Psalms in a month");
    });

    it("invites a new plan once every plan is finished", () => {
      const { meta, full } = planFixture();
      const { state } = createState({
        plans: {
          metas: [meta],
          full: [full],
          progresses: [progressFixture(full, 4)],
        },
      });
      renderPane(state);

      expect(container.querySelector(".sb-profile-progress")).toBeNull();
      expect(
        container.querySelector(".sb-profile-plans")?.textContent
      ).toContain("You haven't started a plan yet.");
    });
  });
});
