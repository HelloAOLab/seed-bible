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
import {
  fail,
  fakeSharedPermissions,
  ME,
} from "../testUtils/fakeSharedPermissions";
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
    manager = createSessionInvitesManager({
      os,
      login,
      friends,
      openSessionIds,
    });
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
        allIds: [sent.id],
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

  it("leaves out a session already open in a tab, whose invites are answered", async () => {
    const sent = invite("ada", "session-1");
    openSessionIds.value = new Set(["session-1"]);
    await start();
    expect(sessionIds()).toEqual([]);
    expect(manager.answeredInviteIds.value).toEqual([sent.id]);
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

  it("finds an invite from someone who became a friend since the app opened", async () => {
    await start();
    manager.startChecking();
    server.friendsWith("bob");
    invite("bob", "session-1");
    await vi.advanceTimersByTimeAsync(SESSION_INVITE_CHECK_INTERVAL_MS);
    expect(sessionIds()).toEqual(["session-1"]);
  });

  it("checks while a first friend request is waiting to be accepted", async () => {
    server.rows.length = 0;
    const request = server.requestTo("bob");
    await start();
    manager.startChecking();
    Object.assign(request, { status: "accepted", recipientUserId: "bob" });
    invite("bob", "session-1");
    await vi.advanceTimersByTimeAsync(SESSION_INVITE_CHECK_INTERVAL_MS);
    expect(sessionIds()).toEqual(["session-1"]);
  });

  it("reads the friends list only once for a stranger's invite", async () => {
    await start();
    manager.startChecking();
    server.spies.listRecords.mockClear();
    invite("stranger", "session-1");
    await vi.advanceTimersByTimeAsync(3 * SESSION_INVITE_CHECK_INTERVAL_MS);
    expect(server.spies.listRecords).toHaveBeenCalledTimes(1);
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
    const checking = friends.refreshOtherRequests({ createdSinceMs: 0 });
    const sent = invite("ada", "session-1");
    userId.value = null;
    answer([sent]);
    await checking;
    expect(friends.otherRequests.value).toEqual([]);
  });

  describe("sending", () => {
    const invitesOut = () =>
      server.rows.filter(
        (r) => r.requestingUserId === ME && r.status === "requested"
      );

    it("sends one friend an invite that lasts three hours", async () => {
      await start();
      expect(manager.sentInviteStatus("session-1", "ada")).toBe("none");

      const sending = manager.invite("session-1", "ada");
      expect(manager.sentInviteStatus("session-1", "ada")).toBe("sending");
      // A second press while it's on its way.
      await manager.invite("session-1", "ada");
      await sending;

      expect(manager.sentInviteStatus("session-1", "ada")).toBe("sent");
      expect(manager.sentInviteStatus("session-2", "ada")).toBe("none");
      expect(invitesOut()).toEqual([
        expect.objectContaining({
          targetUserId: "ada",
          permissions: [sessionInvitePermission("session-1")],
          expireTimeMs: Date.now() + SESSION_INVITE_LIFETIME_MS,
        }),
      ]);
    });

    it("can be tried again when it fails", async () => {
      await start();
      server.spies.request.mockResolvedValueOnce(fail("server_error") as never);
      await expect(manager.invite("session-1", "ada")).rejects.toThrow();
      expect(manager.sentInviteStatus("session-1", "ada")).toBe("none");

      await manager.invite("session-1", "ada");
      expect(manager.sentInviteStatus("session-1", "ada")).toBe("sent");
    });

    it("knows about, and takes back, invites sent before the app was reopened", async () => {
      await start();
      await manager.invite("session-1", "ada");
      await manager.invite("session-2", "ada");
      manager.dispose();
      friends.dispose();
      await start();
      expect(manager.sentInviteStatus("session-1", "ada")).toBe("sent");

      await manager.withdrawInvites("session-1");
      expect(invitesOut().map((r) => r.permissions)).toEqual([
        [sessionInvitePermission("session-2")],
      ]);
    });

    it("takes back an invite that was still being sent when the session ended", async () => {
      await start();
      const sending = manager.invite("session-1", "ada");
      await manager.withdrawInvites("session-1");
      await sending;
      expect(server.spies.request).toHaveBeenCalledTimes(1);
      expect(invitesOut()).toEqual([]);
    });

    it("doesn't carry over to another account", async () => {
      await start();
      await manager.invite("session-1", "ada");
      userId.value = "someone-else";
      expect(manager.sentInviteStatus("session-1", "ada")).toBe("none");
    });
  });
});
