import { render } from "preact";
import { act } from "preact/test-utils";
import { formatV1SessionKey } from "@casual-simulation/aux-common";
import { ShareModal } from "@packages/seed-bible/seed-bible/components/ShareModal/shareModal";
import {
  SESSION_INVITE_CHECK_INTERVAL_MS,
  sessionInvitePermission,
} from "@packages/seed-bible/seed-bible/managers/SessionInvitesManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import type { BibleReadingSession } from "@packages/seed-bible/seed-bible/managers/SessionsManager";
import {
  createTestSeedBibleState,
  installSharedDocumentMock,
} from "../testUtils/createTestSeedBibleState";
import {
  fail,
  fakeSharedPermissions,
  ME,
} from "../testUtils/fakeSharedPermissions";
import { TestHost } from "./TestHost";

const ADA = "adaadaad-0000-4000-8000-000000000001";

describe("inviting friends to a shared session", () => {
  let container: HTMLDivElement;
  let state: SeedBibleState;
  let server: ReturnType<typeof fakeSharedPermissions>;
  let onClose: ReturnType<typeof vi.fn<() => void>>;

  /** Builds the app signed in, with whatever the server holds by now. */
  const start = async (options: { embed?: boolean; friends?: string[] }) => {
    state = await createTestSeedBibleState({ embed: options.embed ?? false });
    installSharedDocumentMock(state);
    server = fakeSharedPermissions(state.os, () => state.login.userId.peek());
    for (const friend of options.friends ?? []) {
      server.friendsWith(friend);
    }
    vi.spyOn(state.login, "getPublicProfile").mockImplementation(
      async (userId) =>
        ({ name: userId === ADA ? "Ada" : "Me", pictureUrl: null }) as never
    );
    state.os.sessionKey.value = formatV1SessionKey(
      ME,
      "session-1",
      "secret-1",
      Date.now() + 60 * 60 * 1000
    );
    await vi.waitFor(() => expect(state.friends.hasLoaded.value).toBe(true));
  };

  beforeEach(() => {
    // Signing in reaches for parts of the account this test doesn't fake.
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    Object.defineProperty(window.navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
    onClose = vi.fn<() => void>();
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    vi.useRealTimers();
    render(null, container);
    container.remove();
    state.os.sessionKey.value = null;
    localStorage.clear();
    vi.restoreAllMocks();
  });

  const openSheet = (session: BibleReadingSession | null) =>
    act(async () => {
      render(
        <TestHost state={state}>
          <ShareModal
            app={state.app}
            modals={state.modals}
            session={session}
            onClose={onClose}
          />
        </TestHost>,
        container
      );
    });
  const button = (label: string) =>
    [...container.querySelectorAll("button")].find((b) =>
      (b.getAttribute("aria-label") ?? b.textContent)?.includes(label)
    );
  const press = (label: string) =>
    act(async () => {
      button(label)!.click();
    });
  const invitesOut = () =>
    server.rows
      .filter((r) => r.requestingUserId === ME && r.status === "requested")
      .map((r) => [r.targetUserId, r.permissions[0]!.marker]);

  it("invites a friend, and takes the invite back when the session ends", async () => {
    await start({ friends: [ADA] });
    const session = await state.app.createSharedSession();
    await openSheet(session);

    await press("Invite Ada");
    await vi.waitFor(() =>
      expect(button("Ada has been invited")).toBeDefined()
    );
    expect(invitesOut()).toEqual([[ADA, `session-invite:${session.id}`]]);
    await press("Ada has been invited");
    expect(invitesOut()).toHaveLength(1);

    const tab = state.tabs.tabs.value.find((t) => t.sharedSession === session)!;
    state.app.closeTab(tab.id);
    await vi.waitFor(() => expect(invitesOut()).toEqual([]));
  });

  it("says so when an invite couldn't be sent, and offers it again", async () => {
    await start({ friends: [ADA] });
    await openSheet(await state.app.createSharedSession());
    server.spies.request.mockResolvedValueOnce(fail("server_error") as never);

    await press("Invite Ada");

    await vi.waitFor(() =>
      expect(state.app.currentToast.value?.message).toBe(
        "Couldn't invite Ada. Try again."
      )
    );
    expect(button("Invite Ada")).toBeDefined();
  });

  it("stays open to invite friends after starting a session from the sheet", async () => {
    await start({ friends: [ADA] });
    await openSheet(null);
    expect(button("Invite Ada")).toBeUndefined();

    await press("Start and share session");

    await vi.waitFor(() => expect(button("Invite Ada")).toBeDefined());
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes after starting a session when there are no friends to invite", async () => {
    await start({ friends: [] });
    await openSheet(null);
    await press("Start and share session");
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(container.textContent).not.toContain("Invite friends");
  });

  describe("looking for new invites", () => {
    const inviteArrivesWithinAMinute = async () => {
      server.requestFrom(ADA, {
        permissions: [sessionInvitePermission("session-1")],
      });
      server.spies.listRequested.mockClear();
      await vi.advanceTimersByTimeAsync(SESSION_INVITE_CHECK_INTERVAL_MS);
      return state.notifications.items.value.some(
        ({ notification }) => notification.kind === "sessionInvite"
      );
    };

    it("lists one that arrives while the app is open", async () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
      await start({ friends: [ADA] });
      await openSheet(null);
      expect(await inviteArrivesWithinAMinute()).toBe(true);
    });

    it("doesn't look in a partner site's embed", async () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
      await start({ friends: [ADA], embed: true });
      await openSheet(null);
      expect(await inviteArrivesWithinAMinute()).toBe(false);
      expect(server.spies.listRequested).not.toHaveBeenCalled();
    });
  });
});
