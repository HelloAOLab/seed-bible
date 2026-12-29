// @vitest-environment jsdom
import { signal, type Signal } from "@preact/signals";
import {
  createFriendsManager,
  type FriendsManager,
} from "@packages/seed-bible/seed-bible/managers/FriendsManager";
import type { LoginManager } from "@packages/seed-bible/seed-bible/managers/LoginManager";
import { CasualOSManager } from "@packages/seed-bible/seed-bible/managers/OsManager";
import {
  createSessionInvitesManager,
  SESSION_INVITE_CHECK_INTERVAL_MS,
  SESSION_INVITE_LIFETIME_MS,
  sessionInvitePermission,
  type SessionInvitesManager,
} from "@packages/seed-bible/seed-bible/managers/SessionInvitesManager";
import { fakeSharedPermissions, ME } from "../testUtils/fakeSharedPermissions";
import { stubPageVisibility } from "../testUtils/pageVisibility";

describe("SessionInvitesManager", () => {
  let os: CasualOSManager;
  let userId: Signal<string | null>;
  let openSessionIds: Signal<ReadonlySet<string>>;
  let server: ReturnType<typeof fakeSharedPermissions>;
  let friends: FriendsManager;
  let manager: SessionInvitesManager;

  beforeEach(() => {
    vi.useFakeTimers();
    os = CasualOSManager();
    userId = signal<string | null>(ME);
    openSessionIds = signal(new Set());
    server = fakeSharedPermissions(os, () => userId.peek());
    server.friendsWith("ada");
  });

  /** Signs in, with whatever the server holds by now, and loads it. */
  const start = async () => {
    const login = {
      userId,
      getPublicProfile: vi.fn(async () => ({ name: "Ada", pictureUrl: null })),
    } as unknown as LoginManager;
    friends = createFriendsManager(os, login);
    manager = createSessionInvitesManager({ login, friends, openSessionIds });
    await vi.advanceTimersByTimeAsync(0);
  };

  afterEach(() => {
    manager.dispose();
    friends.dispose();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const invite = (from: string, sessionId: string, createdAtMs = Date.now()) =>
    server.requestFrom(from, {
      permissions: [sessionInvitePermission(sessionId)],
      createdAtMs,
      expireTimeMs: createdAtMs + SESSION_INVITE_LIFETIME_MS,
    });
  const sessionIds = () => manager.invites.value.map((i) => i.sessionId);

  it("lists a friend's invite with who sent it", async () => {
    const sent = invite("ada", "session-1");
    await start();

    expect(manager.invites.value).toEqual([
      {
        id: sent.id,
        sessionId: "session-1",
        from: expect.objectContaining({ userId: "ada", name: "Ada" }),
        createdAtMs: sent.createdAtMs,
      },
    ]);
    // It isn't a friend request too.
    expect(friends.incomingRequests.value).toEqual([]);
  });

  it("ignores invites from people who aren't friends", async () => {
    invite("stranger", "session-1");
    await start();
    expect(friends.hasLoaded.value).toBe(true);
    expect(sessionIds()).toEqual([]);
  });

  it("ignores other requests from friends, and ones bundling more in", async () => {
    server.requestFrom("ada", {
      permissions: [
        { ...sessionInvitePermission("x"), marker: "something-else" },
      ],
    });
    server.requestFrom("ada", {
      permissions: [
        sessionInvitePermission("session-1"),
        { ...sessionInvitePermission("x"), marker: "private" },
      ],
    });
    await start();
    expect(sessionIds()).toEqual([]);
  });

  it("lists one invite per session, the newest, and newest sessions first", async () => {
    const now = Date.now();
    invite("ada", "session-1", now - 3000);
    invite("ada", "session-2", now - 2000);
    const again = invite("ada", "session-1", now - 1000);
    await start();
    expect(sessionIds()).toEqual(["session-1", "session-2"]);
    expect(manager.invites.value[0]!.id).toBe(again.id);
  });

  it("leaves out a session already open in a tab", async () => {
    invite("ada", "session-1");
    openSessionIds.value = new Set(["session-1"]);
    await start();
    expect(sessionIds()).toEqual([]);
    openSessionIds.value = new Set();
    expect(sessionIds()).toEqual(["session-1"]);
  });

  it("drops an invite when it expires, with nothing else happening", async () => {
    invite("ada", "session-1");
    await start();
    const seen: string[][] = [];
    const stop = manager.invites.subscribe((list) =>
      seen.push(list.map((i) => i.sessionId))
    );
    await vi.advanceTimersByTimeAsync(SESSION_INVITE_LIFETIME_MS);
    stop();
    expect(seen).toEqual([["session-1"], []]);
  });

  it("finds a new invite within a minute, and drops a withdrawn one", async () => {
    await start();
    manager.startChecking();
    const sent = invite("ada", "session-1");
    expect(sessionIds()).toEqual([]);

    await vi.advanceTimersByTimeAsync(SESSION_INVITE_CHECK_INTERVAL_MS);
    expect(sessionIds()).toEqual(["session-1"]);

    sent.status = "revoked";
    await vi.advanceTimersByTimeAsync(SESSION_INVITE_CHECK_INTERVAL_MS);
    expect(sessionIds()).toEqual([]);
  });

  it("keeps what it has when a check fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    invite("ada", "session-1");
    await start();
    manager.startChecking();
    server.spies.listRequested.mockRejectedValueOnce(new Error("offline"));
    await vi.advanceTimersByTimeAsync(SESSION_INVITE_CHECK_INTERVAL_MS);
    expect(sessionIds()).toEqual(["session-1"]);
  });

  it("doesn't check while the page is hidden or nobody is signed in", async () => {
    await start();
    manager.startChecking();
    server.spies.listRequested.mockClear();

    const page = stubPageVisibility("hidden");
    await vi.advanceTimersByTimeAsync(SESSION_INVITE_CHECK_INTERVAL_MS);
    expect(server.spies.listRequested).not.toHaveBeenCalled();
    page.restore();

    userId.value = null;
    await vi.advanceTimersByTimeAsync(SESSION_INVITE_CHECK_INTERVAL_MS);
    expect(server.spies.listRequested).not.toHaveBeenCalled();
  });

  it("drops a check's answer that lands after signing out", async () => {
    await start();
    let answer!: (rows: typeof server.rows) => void;
    server.spies.listRequested.mockReturnValueOnce(
      new Promise((resolve) => (answer = resolve))
    );
    const checking = friends.refreshOtherRequests();
    const sent = invite("ada", "session-1");
    userId.value = null;
    answer([sent]);
    await checking;
    expect(friends.otherRequests.value).toEqual([]);
  });
});
