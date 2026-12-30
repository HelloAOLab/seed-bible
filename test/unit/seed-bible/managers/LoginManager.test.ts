// @vitest-environment jsdom
import {
  createLoginManager,
  userProfileSchema,
  type LoginManager,
} from "@packages/seed-bible/seed-bible/managers/LoginManager";
import { saveProfileConfigValue } from "@packages/seed-bible/seed-bible/managers/ProfileConfigSync";
import { CasualOSManager } from "@packages/seed-bible/seed-bible/managers/OsManager";
import { formatV1SessionKey } from "@casual-simulation/aux-common";
import { batch } from "@preact/signals";
import type { Mock } from "vitest";

vi.setConfig({ testTimeout: 5000 });

// The RecordsClient is a Proxy that synthesizes a network call for every
// accessed method, so we replace the whole module with controllable mocks.
const {
  requestLoginMock,
  completeLoginMock,
  getUserInfoMock,
  replaceSessionMock,
  revokeSessionMock,
} = vi.hoisted(() => ({
  requestLoginMock: vi.fn(),
  completeLoginMock: vi.fn(),
  getUserInfoMock: vi.fn(),
  replaceSessionMock: vi.fn(),
  revokeSessionMock: vi.fn(),
}));

vi.mock("@casual-simulation/aux-records/RecordsClient", () => ({
  createRecordsClient: vi.fn(() => ({
    sessionKey: null as string | null,
    requestLogin: requestLoginMock,
    completeLogin: completeLoginMock,
    getUserInfo: getUserInfoMock,
    replaceSession: replaceSessionMock,
    revokeSession: revokeSessionMock,
  })),
}));

const USER_ID = "user-1";
const EMAIL = "alice@example.com";

// A real, parseable session key so the manager's `parsedSessionKey`/`userId`
// computeds resolve to USER_ID (the manager derives the user id from the key).
const SESSION_KEY = formatV1SessionKey(
  USER_ID,
  "session-1",
  "secret-1",
  Date.now() + 1000 * 60 * 60 * 24 * 14 // 2 weeks
);

// The new key returned by a successful session refresh (replaceSession).
const REFRESHED_SESSION_KEY = formatV1SessionKey(
  USER_ID,
  "session-2",
  "secret-2",
  Date.now() + 1000 * 60 * 60 * 24 * 14 // 2 weeks
);

/** Builds a parseable session key that expires `ms` from now. */
function sessionKeyExpiringIn(ms: number, sessionId = "session-1"): string {
  return formatV1SessionKey(USER_ID, sessionId, "secret-1", Date.now() + ms);
}

/** Wait for a condition to become true, polling the microtask/macrotask queue. */
async function waitFor(
  condition: () => boolean,
  timeoutMs = 1000
): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error("Timed out waiting for condition.");
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

/** Lets all currently-queued microtasks/timers flush so promises can settle. */
function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("createLoginManager", () => {
  let os: CasualOSManager;
  let getDataMock: Mock;
  let recordDataMock: Mock;
  let warnSpy: Mock;

  beforeEach(() => {
    localStorage.clear();

    requestLoginMock.mockReset();
    completeLoginMock.mockReset();
    getUserInfoMock.mockReset();
    replaceSessionMock.mockReset();
    revokeSessionMock.mockReset();

    requestLoginMock.mockResolvedValue({
      success: true,
      userId: USER_ID,
      requestId: "request-1",
      address: EMAIL,
      addressType: "email",
      expireTimeMs: Date.now() + 1000 * 60 * 5,
    });
    completeLoginMock.mockResolvedValue({
      success: true,
      userId: USER_ID,
      sessionKey: SESSION_KEY,
      connectionKey: "connection-key-1",
      expireTimeMs: Date.now() + 1000 * 60 * 60,
      metadata: {},
    });
    getUserInfoMock.mockResolvedValue({
      success: true,
      email: EMAIL,
    });
    replaceSessionMock.mockResolvedValue({
      success: true,
      sessionKey: REFRESHED_SESSION_KEY,
      connectionKey: "connection-key-2",
      expireTimeMs: Date.now() + 1000 * 60 * 60,
      metadata: {},
    });

    os = CasualOSManager();

    getDataMock = vi.spyOn(os, "getData").mockResolvedValue({
      success: false,
      errorCode: "data_not_found",
      errorMessage: "No data found for the given key.",
    });
    recordDataMock = vi
      .spyOn(os, "recordData")
      .mockResolvedValue(undefined as never);
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  afterEach(() => {
    localStorage.clear();
    warnSpy.mockRestore();
  });

  /**
   * Persists a session key so a freshly-created manager authenticates on
   * init, and — mirroring the real app's post-mount `hydrateLocalConfig()`
   * call, which always runs well before a user can complete an actual login
   * — hydrates `localConfig` from storage immediately, so login/adoption
   * behavior can be tested against real saved local config the same way it
   * would run in practice.
   */
  function createAuthenticatedManager(): LoginManager {
    localStorage.setItem("sessionKey", SESSION_KEY);
    const manager = createLoginManager({ os });
    manager.hydrateLocalConfig();
    return manager;
  }

  describe("adoptSession", () => {
    it("signs in with a session made elsewhere, as claiming a sample does", async () => {
      const manager = createLoginManager({ os });

      const info = await manager.adoptSession({
        sessionKey: SESSION_KEY,
        connectionKey: "connection-key-1",
      });

      expect(info).toEqual({ id: USER_ID, email: EMAIL });
      expect(manager.userId.value).toBe(USER_ID);
      expect(os.client.sessionKey).toBe(SESSION_KEY);
      await waitFor(() => localStorage.getItem("sessionKey") === SESSION_KEY);
    });

    it("signs out whoever was signed in before", async () => {
      const otherKey = formatV1SessionKey(
        "someone-else",
        "session-9",
        "secret",
        Date.now() + 1000 * 60 * 60 * 24 * 30
      );
      localStorage.setItem("sessionKey", otherKey);
      const manager = createLoginManager({ os });
      revokeSessionMock.mockResolvedValue({ success: true });

      await manager.adoptSession({
        sessionKey: SESSION_KEY,
        connectionKey: "connection-key-1",
      });

      expect(revokeSessionMock).toHaveBeenCalledWith({
        sessionKey: otherKey,
      });
      expect(manager.userId.value).toBe(USER_ID);
    });
  });

  describe("login flow", () => {
    it("login() opens the login UI and waits for user info before resolving", async () => {
      const manager = createLoginManager({ os });

      let resolvedInfo: unknown = "pending";
      const promise = manager.login().then((info) => (resolvedInfo = info));

      // The login UI is opened immediately...
      expect(manager.isLoginOpen.value).toBe(true);

      // ...and the promise does not resolve until the flow completes.
      await flush();
      expect(resolvedInfo).toBe("pending");
      expect(getUserInfoMock).not.toHaveBeenCalled();

      // Complete the flow.
      const request = await manager.requestLoginByEmail(EMAIL);
      if (!request.success)
        throw new Error("expected login request to succeed");
      await manager.submitLoginCode("123456", request);

      await promise;
      expect(resolvedInfo).toEqual({ id: USER_ID, email: EMAIL });
      // The UI is closed once login resolves.
      await waitFor(() => manager.isLoginOpen.value === false);
    });

    it("asks CasualOS for Seed Bible's own accounts on Seed Bible's site", async () => {
      const manager = createLoginManager({ os });

      await manager.requestLoginByEmail(EMAIL);

      expect(requestLoginMock).toHaveBeenCalledWith({
        address: EMAIL,
        addressType: "email",
        comId: "seed-bible",
      });
    });

    it("leaves the accounts to CasualOS on a Custom Branding's own domain", async () => {
      const manager = createLoginManager({ os, onCustomDomain: true });

      await manager.requestLoginByEmail(EMAIL);

      // CasualOS refuses `comId: "seed-bible"` from a domain another studio owns.
      expect(requestLoginMock).toHaveBeenCalledWith({
        address: EMAIL,
        addressType: "email",
      });
    });

    it("login() called twice resolves with the same promise", async () => {
      const manager = createLoginManager({ os });

      const first = manager.login();
      const second = manager.login();

      expect(second).toBe(first);

      // Complete the flow so the shared promise settles cleanly.
      const request = await manager.requestLoginByEmail(EMAIL);
      if (!request.success)
        throw new Error("expected login request to succeed");
      await manager.submitLoginCode("123456", request);

      await expect(first).resolves.toEqual({ id: USER_ID, email: EMAIL });
      await expect(second).resolves.toEqual({ id: USER_ID, email: EMAIL });
    });

    it("completes the login flow: login() -> requestLoginByEmail() -> submitLoginCode()", async () => {
      const manager = createLoginManager({ os });
      const loginPromise = manager.login();

      const request = await manager.requestLoginByEmail(EMAIL);
      expect(requestLoginMock).toHaveBeenCalledWith({
        address: EMAIL,
        addressType: "email",
        comId: "seed-bible",
      });
      if (!request.success)
        throw new Error("expected login request to succeed");

      const completeResult = await manager.submitLoginCode("123456", request);
      expect(completeLoginMock).toHaveBeenCalledWith({
        code: "123456",
        requestId: "request-1",
        userId: USER_ID,
      });
      expect(completeResult.success).toBe(true);

      await expect(loginPromise).resolves.toEqual({
        id: USER_ID,
        email: EMAIL,
      });
      // The session key is propagated to the records client for authenticated calls.
      expect(os.client.sessionKey).toBe(SESSION_KEY);
    });

    it("can cancel the login flow", async () => {
      const manager = createLoginManager({ os });
      const loginPromise = manager.login();
      expect(manager.isLoginOpen.value).toBe(true);

      await manager.cancelLogin();

      await expect(loginPromise).resolves.toBeNull();
      await waitFor(() => manager.isLoginOpen.value === false);
      expect(getUserInfoMock).not.toHaveBeenCalled();
    });
  });

  describe("background authentication on init", () => {
    it("does not load user info when there is no persisted session key", async () => {
      const manager = createLoginManager({ os });
      await flush();

      expect(manager.isLoginOpen.value).toBe(false);
      expect(manager.userInfo.value).toBeNull();
      expect(requestLoginMock).not.toHaveBeenCalled();
      expect(getUserInfoMock).not.toHaveBeenCalled();
    });

    it("loads the user info when a session key is persisted", async () => {
      localStorage.setItem("sessionKey", SESSION_KEY);

      const manager = createLoginManager({ os });

      // The user info is loaded in the background without opening the login UI.
      // (SESSION_KEY expires soon, so it is also reloaded after the init refresh.)
      await waitFor(() => manager.userInfo.value !== null);
      expect(manager.isLoginOpen.value).toBe(false);
      expect(getUserInfoMock).toHaveBeenCalled();
      expect(manager.userInfo.value).toEqual({ id: USER_ID, email: EMAIL });
    });

    it("loads userId and profile when a session key is persisted", async () => {
      getDataMock.mockResolvedValue({ success: true, data: { name: "Alice" } });

      const manager = createAuthenticatedManager();

      await waitFor(() => manager.userId.value === USER_ID);
      await waitFor(() => manager.profile.value?.name === "Alice");

      expect(getDataMock).toHaveBeenCalledWith(USER_ID, "profile");
    });

    it("keeps profile null (does not fabricate a blank) when the load fails transiently", async () => {
      // A server/network error is NOT the same as "no profile exists". If we
      // collapsed it to `{ name: "" }`, the next config write would merge into
      // that blank and wipe the real stored account (the mobile wipe bug).
      getDataMock.mockResolvedValue({
        success: false,
        errorCode: "server_error",
        errorMessage: "boom",
      });

      const manager = createAuthenticatedManager();

      await waitFor(() => manager.userId.value === USER_ID);
      await flush();

      expect(manager.profile.value).toBeNull();
    });

    it("does not overwrite an already-loaded profile when a later reload fails", async () => {
      // posthog being present makes the profile-loading effect depend on
      // userInfo, which is exactly how a session refresh re-triggers a profile
      // reload in production. We drive that same path here.
      const posthogStub = { identify: vi.fn(), setPersonProperties: vi.fn() };
      (globalThis as any).posthog = posthogStub;

      try {
        getDataMock.mockResolvedValue({
          success: true,
          data: { name: "Alice", location: "Earth" },
        });

        const manager = createAuthenticatedManager();
        await waitFor(() => manager.profile.value?.name === "Alice");

        // A subsequent reload (e.g. triggered by a session refresh updating
        // userInfo) fails. The good profile must survive so writes don't merge
        // into a blank.
        getDataMock.mockResolvedValue({
          success: false,
          errorCode: "not_authorized",
          errorMessage: "stale key",
        });

        // Bump userInfo to a new reference to re-run the loading effect, the
        // same way a session refresh does.
        manager.userInfo.value = { id: USER_ID, email: EMAIL };
        await flush();

        expect(manager.profile.value).toEqual({
          name: "Alice",
          location: "Earth",
        });
      } finally {
        delete (globalThis as any).posthog;
      }
    });

    it("drops the previous account's profile when switching accounts and the new load fails", async () => {
      // Switch userId A -> B directly (without logging out, which would clear
      // the profile). If B's profile load then fails transiently, A's profile
      // must NOT linger under B — otherwise a later write would merge A's data
      // into B's record.
      getDataMock.mockResolvedValue({
        success: true,
        data: { name: "Alice", location: "Earth" },
      });

      const manager = createAuthenticatedManager();
      await waitFor(() => manager.profile.value?.name === "Alice");

      getDataMock.mockResolvedValue({
        success: false,
        errorCode: "not_authorized",
        errorMessage: "stale key",
      });

      // Swap the session key to a different account's key. userId is derived
      // from it, so this moves A -> B without passing through a logged-out null.
      os.sessionKey.value = formatV1SessionKey(
        "user-2",
        "session-2",
        "secret-2",
        Date.now() + 1000 * 60 * 60 * 24 * 14
      );
      await waitFor(() => manager.userId.value === "user-2");
      await flush();

      expect(manager.profile.value).toBeNull();
    });

    it("returns a blank default only when the profile genuinely does not exist", async () => {
      getDataMock.mockResolvedValue({
        success: false,
        errorCode: "data_not_found",
        errorMessage: "No data found for the given key.",
      });

      const manager = createLoginManager({ os });

      await expect(manager.getUserProfile(USER_ID)).resolves.toEqual({
        name: "",
      });
    });

    it("throws instead of returning a blank when the load fails transiently", async () => {
      getDataMock.mockResolvedValue({
        success: false,
        errorCode: "server_error",
        errorMessage: "boom",
      });

      const manager = createLoginManager({ os });

      await expect(manager.getUserProfile(USER_ID)).rejects.toThrow();
    });
  });

  describe("session refresh on init", () => {
    it("refreshes the session immediately when it expires within a week", async () => {
      // SESSION_KEY expires in ~1h, which is well within the 1-week window.
      localStorage.setItem("sessionKey", sessionKeyExpiringIn(1000 * 60 * 60));

      createLoginManager({ os });

      await waitFor(() => replaceSessionMock.mock.calls.length > 0);
      expect(replaceSessionMock).toHaveBeenCalledTimes(1);
    });

    it("propagates the new keys and reloads user info on a successful refresh", async () => {
      localStorage.setItem("sessionKey", sessionKeyExpiringIn(1000 * 60 * 60));

      const manager = createLoginManager({ os });

      await waitFor(() => os.sessionKey.value === REFRESHED_SESSION_KEY);

      expect(os.client.sessionKey).toBe(REFRESHED_SESSION_KEY);
      expect(os.sessionKey.value).toBe(REFRESHED_SESSION_KEY);
      expect(os.connectionKey.value).toBe("connection-key-2");

      // User info is reloaded after the refresh.
      await waitFor(() => manager.userInfo.value !== null);
      expect(getUserInfoMock).toHaveBeenCalled();
      expect(manager.userInfo.value).toEqual({ id: USER_ID, email: EMAIL });
    });

    it("logs a warning and keeps the old keys when the refresh fails", async () => {
      replaceSessionMock.mockResolvedValue({
        success: false,
        errorCode: "unacceptable_session_key",
        errorMessage: "nope",
      });
      const sessionKey = sessionKeyExpiringIn(1000 * 60 * 60);
      localStorage.setItem("sessionKey", sessionKey);

      createLoginManager({ os });

      await waitFor(() => replaceSessionMock.mock.calls.length > 0);
      await flush();

      // The existing keys are left untouched when the refresh fails.
      expect(os.sessionKey.value).toBe(sessionKey);
      expect(os.client.sessionKey).toBe(sessionKey);
      expect(warnSpy).toHaveBeenCalledWith(
        "[LoginManager] Failed to refresh session; keeping the existing session key:",
        "unacceptable_session_key",
        "nope"
      );
    });

    it("does not refresh when no session key is persisted", async () => {
      localStorage.setItem(
        "sessionKey",
        sessionKeyExpiringIn(1000 * 60 * 60 * 24 * 8)
      ); // 8 days
      createLoginManager({ os });

      await flush();

      expect(replaceSessionMock).not.toHaveBeenCalled();
    });

    it("does not refresh when the session key is not expiring soon", async () => {
      createLoginManager({ os });

      await flush();

      expect(replaceSessionMock).not.toHaveBeenCalled();
    });
  });

  describe("session refresh scheduling", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    const ONE_WEEK = 7 * 24 * 60 * 60 * 1000;

    beforeEach(() => {
      // Like the server, every refresh hands out a key good for two more weeks.
      let refreshes = 0;
      replaceSessionMock.mockImplementation(async () => ({
        success: true,
        sessionKey: sessionKeyExpiringIn(
          2 * ONE_WEEK,
          `refreshed-${++refreshes}`
        ),
        connectionKey: "connection-key-2",
        expireTimeMs: Date.now() + 2 * ONE_WEEK,
        metadata: {},
      }));
    });

    it("schedules the refresh for a week before expiry instead of firing immediately", async () => {
      // Expires in 14 days, so the refresh should be scheduled ~7 days out.
      localStorage.setItem("sessionKey", sessionKeyExpiringIn(2 * ONE_WEEK));

      createLoginManager({ os });

      // Nothing should fire on init since the key is more than a week from expiry.
      expect(replaceSessionMock).not.toHaveBeenCalled();

      // Advancing to the scheduled time triggers the refresh.
      await vi.advanceTimersByTimeAsync(ONE_WEEK);
      expect(replaceSessionMock).toHaveBeenCalledTimes(1);
    });

    it("schedules the next refresh for the refreshed key", async () => {
      localStorage.setItem("sessionKey", sessionKeyExpiringIn(2 * ONE_WEEK));
      createLoginManager({ os });

      await vi.advanceTimersByTimeAsync(ONE_WEEK);
      expect(replaceSessionMock).toHaveBeenCalledTimes(1);

      // The refreshed key also expires in two weeks, so its turn comes a week later.
      await vi.advanceTimersByTimeAsync(ONE_WEEK - 1000);
      expect(replaceSessionMock).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1000);
      expect(replaceSessionMock).toHaveBeenCalledTimes(2);
    });

    it("schedules a refresh after signing in", async () => {
      completeLoginMock.mockResolvedValue({
        success: true,
        userId: USER_ID,
        sessionKey: sessionKeyExpiringIn(2 * ONE_WEEK),
        connectionKey: "connection-key-1",
        expireTimeMs: Date.now() + 2 * ONE_WEEK,
        metadata: {},
      });
      const manager = createLoginManager({ os });
      const request = await manager.requestLoginByEmail(EMAIL);
      if (!request.success) {
        throw new Error("login request failed");
      }
      await manager.submitLoginCode("123456", request);

      await vi.advanceTimersByTimeAsync(ONE_WEEK);
      expect(replaceSessionMock).toHaveBeenCalledTimes(1);
    });

    it("waits out delays too long for a single timer", async () => {
      // About 24.8 days is the most `setTimeout` can wait; longer delays used to
      // fire at once.
      localStorage.setItem("sessionKey", sessionKeyExpiringIn(6 * ONE_WEEK));
      createLoginManager({ os });

      await vi.advanceTimersByTimeAsync(5 * ONE_WEEK - 1000);
      expect(replaceSessionMock).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1000);
      expect(replaceSessionMock).toHaveBeenCalledTimes(1);
    });
  });

  describe("automatic sign-out when the session is dead", () => {
    /**
     * Drives a forced sign-out through `getUserInfo`, which the manager calls on init
     * whenever a session key is already stored.
     */
    async function signOutViaGetUserInfo(errorCode: string) {
      getUserInfoMock.mockResolvedValue({
        success: false,
        errorCode,
        errorMessage: `${errorCode} happened`,
      });

      const manager = createAuthenticatedManager();
      await waitFor(() => manager.sessionEnded.value !== null);
      return manager;
    }

    it("clears the session when a call reports session_expired", async () => {
      const manager = await signOutViaGetUserInfo("session_expired");

      expect(manager.userId.value).toBe(null);
      expect(manager.userInfo.value).toBe(null);
      expect(os.sessionKey.value).toBe(null);
      expect(os.connectionKey.value).toBe(null);
      expect(localStorage.getItem("sessionKey")).toBe(null);
      expect(localStorage.getItem("connectionKey")).toBe(null);
    });

    it("opens the login screen so the user can sign back in", async () => {
      // Forced sign-out only happens when there was a real session, so offering
      // the login UI is a convenience rather than surprising an anonymous user.
      const manager = await signOutViaGetUserInfo("session_expired");

      expect(manager.isLoginOpen.value).toBe(true);
    });

    it("closes the login screen when the user dismisses it after a forced sign-out", async () => {
      const manager = await signOutViaGetUserInfo("session_expired");
      expect(manager.isLoginOpen.value).toBe(true);

      await manager.cancelLogin();

      expect(manager.isLoginOpen.value).toBe(false);
    });

    it("closes the login screen when the user signs back in after a forced sign-out", async () => {
      const manager = await signOutViaGetUserInfo("session_expired");
      expect(manager.isLoginOpen.value).toBe(true);

      // The forced-sign-out path left getUserInfo returning failure; restore a
      // healthy response so the new login can finish.
      getUserInfoMock.mockResolvedValue({
        success: true,
        email: EMAIL,
        userId: USER_ID,
      });

      const request = await manager.requestLoginByEmail(EMAIL);
      if (!request.success)
        throw new Error("expected login request to succeed");
      await manager.submitLoginCode("123456", request);

      await waitFor(() => manager.userId.value === USER_ID);
      expect(manager.isLoginOpen.value).toBe(false);
    });

    it("does not call revokeSession when signing out for a dead session", async () => {
      // The session is already gone server side, so the round trip could only fail.
      await signOutViaGetUserInfo("session_expired");

      expect(revokeSessionMock).not.toHaveBeenCalled();
    });

    it.each([
      ["session_expired", "signed_out"],
      ["invalid_key", "signed_out"],
      ["user_is_banned", "account_suspended"],
    ])("reports %s to the UI as '%s'", async (errorCode, reason) => {
      const manager = await signOutViaGetUserInfo(errorCode);

      expect(manager.sessionEnded.value?.reason).toBe(reason);
    });

    it.each(["server_error", "not_authorized", "rate_limit_exceeded"])(
      "keeps the session when a call fails with %s",
      async (errorCode) => {
        getUserInfoMock.mockResolvedValue({
          success: false,
          errorCode,
          errorMessage: "transient",
        });

        const manager = createAuthenticatedManager();
        await flush();

        expect(manager.userId.value).toBe(USER_ID);
        expect(os.sessionKey.value).toBe(SESSION_KEY);
        expect(manager.sessionEnded.value).toBe(null);
      }
    );

    it("keeps the session when a call rejects outright", async () => {
      // Offline is not the same as signed out.
      getUserInfoMock.mockRejectedValue(new Error("offline"));

      const manager = createAuthenticatedManager();
      await flush();

      expect(manager.userId.value).toBe(USER_ID);
      expect(os.sessionKey.value).toBe(SESSION_KEY);
      expect(manager.sessionEnded.value).toBe(null);
    });

    it("signs out once when several calls fail at the same time", async () => {
      // A key expiring within the week makes init both refresh and load user info,
      // so two independent requests report the dead session together.
      const deadKey = sessionKeyExpiringIn(1000 * 60 * 60);
      localStorage.setItem("sessionKey", deadKey);
      replaceSessionMock.mockResolvedValue({
        success: false,
        errorCode: "session_expired",
        errorMessage: "gone",
      });
      getUserInfoMock.mockResolvedValue({
        success: false,
        errorCode: "session_expired",
        errorMessage: "gone",
      });

      const manager = createLoginManager({ os });
      await waitFor(() => manager.sessionEnded.value !== null);
      await flush();

      // The incrementing id is the count of forced sign-outs, so it proves the burst
      // collapsed into exactly one.
      expect(manager.sessionEnded.value?.id).toBe(1);
    });

    it("signs out when the session refresh reports the key is dead", async () => {
      localStorage.setItem("sessionKey", sessionKeyExpiringIn(1000 * 60 * 60));
      replaceSessionMock.mockResolvedValue({
        success: false,
        errorCode: "session_expired",
        errorMessage: "gone",
      });

      const manager = createLoginManager({ os });

      await waitFor(() => manager.sessionEnded.value !== null);
      expect(os.sessionKey.value).toBe(null);
      expect(manager.sessionEnded.value?.reason).toBe("signed_out");
    });

    it("does not resurrect the session when a refresh succeeds after a forced sign-out", async () => {
      // The guard reports the dead session before `refreshSession` resumes after its
      // await, so without a mid-flight check the success branch would install a new
      // key for a session we just deliberately dropped.
      localStorage.setItem("sessionKey", sessionKeyExpiringIn(1000 * 60 * 60));
      getUserInfoMock.mockResolvedValue({
        success: false,
        errorCode: "session_expired",
        errorMessage: "gone",
      });

      const manager = createLoginManager({ os });

      await waitFor(() => manager.sessionEnded.value !== null);
      await flush();

      expect(os.sessionKey.value).toBe(null);
      expect(manager.userInfo.value).toBe(null);
    });
  });

  describe("requests that race a session refresh", () => {
    // The server retires the old key the instant it issues the new one, so any
    // request that reaches it with the old key after that point is refused with
    // `invalid_key` — even though the user's session is alive under the new key.
    it("stays signed in and retries with the new key", async () => {
      const oldKey = sessionKeyExpiringIn(1000 * 60 * 60);
      localStorage.setItem("sessionKey", oldKey);

      let finishRefresh: () => void = () => undefined;
      replaceSessionMock.mockImplementation(
        () =>
          new Promise((resolve) => {
            finishRefresh = () =>
              resolve({
                success: true,
                sessionKey: REFRESHED_SESSION_KEY,
                connectionKey: "connection-key-2",
                expireTimeMs: Date.now() + 1000 * 60 * 60,
                metadata: {},
              });
          })
      );
      getUserInfoMock.mockImplementation(function (this: {
        sessionKey: string;
      }) {
        return Promise.resolve(
          this.sessionKey === oldKey
            ? {
                success: false,
                errorCode: "invalid_key",
                errorMessage: "The session key is invalid.",
              }
            : { success: true, email: EMAIL }
        );
      });

      const manager = createLoginManager({ os });
      await waitFor(() => getUserInfoMock.mock.calls.length > 0);
      await flush();
      finishRefresh();

      await waitFor(() => manager.userInfo.value !== null);
      expect(manager.sessionEnded.value).toBe(null);
      expect(os.sessionKey.value).toBe(REFRESHED_SESSION_KEY);
      expect(localStorage.getItem("sessionKey")).toBe(REFRESHED_SESSION_KEY);
      expect(manager.userInfo.value?.email).toBe(EMAIL);
    });
  });

  describe("several tabs on the same device", () => {
    const TWO_WEEKS = 1000 * 60 * 60 * 24 * 14;
    const INVALID_KEY = {
      success: false,
      errorCode: "invalid_key",
      errorMessage: "The session key is invalid.",
    };

    // Keys the fake server has retired. Like the real one, it retires a key the
    // moment a refresh replaces it.
    let revoked: Set<string>;
    let restoreStorage: () => void;

    beforeEach(() => {
      revoked = new Set();
      let issued = 0;
      replaceSessionMock.mockImplementation(function (this: {
        sessionKey: string;
      }) {
        if (revoked.has(this.sessionKey)) {
          return Promise.resolve(INVALID_KEY);
        }
        revoked.add(this.sessionKey);
        issued++;
        return Promise.resolve({
          success: true,
          sessionKey: sessionKeyExpiringIn(TWO_WEEKS, `refreshed-${issued}`),
          connectionKey: `connection-key-refreshed-${issued}`,
          expireTimeMs: Date.now() + TWO_WEEKS,
          metadata: {},
        });
      });
      getUserInfoMock.mockImplementation(function (this: {
        sessionKey: string;
      }) {
        return Promise.resolve(
          revoked.has(this.sessionKey)
            ? INVALID_KEY
            : { success: true, email: EMAIL }
        );
      });
      revokeSessionMock.mockImplementation(
        ({ sessionKey }: { sessionKey: string }) => {
          revoked.add(sessionKey);
          return Promise.resolve({ success: true });
        }
      );

      // Browsers tell every *other* tab about a storage write, a moment later.
      // Here every tab shares one window, so the writing tab hears it too — which
      // it ignores, since storage then already matches what it holds.
      const setItem = Storage.prototype.setItem;
      const removeItem = Storage.prototype.removeItem;
      const announce = (key: string) =>
        setTimeout(() =>
          window.dispatchEvent(
            new StorageEvent("storage", { key, storageArea: localStorage })
          )
        );
      const setSpy = vi
        .spyOn(Storage.prototype, "setItem")
        .mockImplementation(function (this: Storage, key, value) {
          const changed = this.getItem(key) !== value;
          setItem.call(this, key, value);
          if (changed) {
            announce(key);
          }
        });
      const removeSpy = vi
        .spyOn(Storage.prototype, "removeItem")
        .mockImplementation(function (this: Storage, key) {
          const changed = this.getItem(key) !== null;
          removeItem.call(this, key);
          if (changed) {
            announce(key);
          }
        });
      restoreStorage = () => {
        setSpy.mockRestore();
        removeSpy.mockRestore();
      };
    });

    afterEach(() => {
      restoreStorage();
      delete (navigator as { locks?: unknown }).locks;
    });

    /** A minimal Web Locks API: callers asking for the same name take turns. */
    function installWebLocks() {
      const queues = new Map<string, Promise<unknown>>();
      Object.defineProperty(navigator, "locks", {
        configurable: true,
        value: {
          request: (name: string, task: () => Promise<unknown>) => {
            const run = (queues.get(name) ?? Promise.resolve()).then(task);
            queues.set(
              name,
              run.catch(() => undefined)
            );
            return run;
          },
        },
      });
    }

    /** Opens a tab: a manager with its own CasualOS client, sharing storage. */
    function openTab() {
      const tabOs = CasualOSManager();
      vi.spyOn(tabOs, "getData").mockResolvedValue({
        success: false,
        errorCode: "data_not_found",
        errorMessage: "No data found for the given key.",
      });
      vi.spyOn(tabOs, "recordData").mockResolvedValue(undefined as never);
      return { os: tabOs, manager: createLoginManager({ os: tabOs }) };
    }

    it.each([
      ["with Web Locks", true],
      ["without Web Locks", false],
    ])(
      "keeps both tabs signed in when they refresh at the same time (%s)",
      async (_label, withLocks) => {
        if (withLocks) {
          installWebLocks();
        }
        localStorage.setItem(
          "sessionKey",
          sessionKeyExpiringIn(1000 * 60 * 60)
        );

        const a = openTab();
        const b = openTab();

        await waitFor(
          () =>
            a.manager.userInfo.value !== null &&
            b.manager.userInfo.value !== null &&
            a.os.sessionKey.value === b.os.sessionKey.value
        );
        await flush();

        const shared = a.os.sessionKey.value;
        expect(shared).not.toBe(null);
        expect(revoked.has(shared as string)).toBe(false);
        expect(localStorage.getItem("sessionKey")).toBe(shared);
        expect(a.manager.sessionEnded.value).toBe(null);
        if (withLocks) {
          // The second tab waits its turn and takes the first tab's new key.
          expect(replaceSessionMock).toHaveBeenCalledTimes(1);
          expect(b.manager.sessionEnded.value).toBe(null);
        }
        // Without locks the second tab can't see the first one's refresh in
        // flight, so it may briefly sign out before the storage event brings it
        // the new key. What matters is that neither tab is left signed out and
        // the saved key survives.
      }
    );

    it("lets a tab that missed another tab's refresh carry on with the new key", async () => {
      localStorage.setItem("sessionKey", SESSION_KEY);
      const stale = openTab();
      await waitFor(() => stale.manager.userInfo.value !== null);

      // Another tab refreshed, and its storage event hasn't arrived here yet.
      revoked.add(SESSION_KEY);
      const refreshed = sessionKeyExpiringIn(TWO_WEEKS, "session-2");
      restoreStorage();
      localStorage.setItem("sessionKey", refreshed);

      const result = await stale.os.client.getUserInfo({ userId: USER_ID });

      expect(result.success).toBe(true);
      expect(stale.os.sessionKey.value).toBe(refreshed);
      expect(stale.manager.sessionEnded.value).toBe(null);
    });

    it("picks up another tab's refreshed key as soon as it is saved", async () => {
      localStorage.setItem("sessionKey", SESSION_KEY);
      const stale = openTab();
      await waitFor(() => stale.manager.userInfo.value !== null);

      const refreshed = sessionKeyExpiringIn(TWO_WEEKS, "session-2");
      localStorage.setItem("connectionKey", "connection-key-2");
      localStorage.setItem("sessionKey", refreshed);

      await waitFor(() => stale.os.sessionKey.value === refreshed);
      expect(stale.os.connectionKey.value).toBe("connection-key-2");
      expect(stale.manager.userInfo.value?.email).toBe(EMAIL);
    });

    it("signs other tabs in when one tab signs in", async () => {
      const a = openTab();
      const b = openTab();

      const request = await a.manager.requestLoginByEmail(EMAIL);
      if (!request.success) {
        throw new Error("login request failed");
      }
      await a.manager.submitLoginCode("123456", request);

      await waitFor(() => b.manager.userInfo.value !== null);
      expect(b.os.sessionKey.value).toBe(SESSION_KEY);
      expect(b.manager.userId.value).toBe(USER_ID);
    });

    it("signs other tabs out quietly when one tab signs out", async () => {
      localStorage.setItem("sessionKey", SESSION_KEY);
      const a = openTab();
      const b = openTab();
      await waitFor(() => b.manager.userInfo.value !== null);

      await a.manager.logout();

      await waitFor(() => b.os.sessionKey.value === null);
      expect(b.manager.userInfo.value).toBe(null);
      // The tab where it happened already knows; no second notice here.
      expect(b.manager.sessionEnded.value).toBe(null);
      expect(b.manager.isLoginOpen.value).toBe(false);
    });

    it("does not delete another tab's key when it is signed out", async () => {
      localStorage.setItem("sessionKey", SESSION_KEY);
      const stale = openTab();
      await waitFor(() => stale.manager.userInfo.value !== null);

      // Another tab signed in to a different account, and its storage event
      // hasn't arrived here yet. That key is no use to this tab's account.
      const otherAccount = formatV1SessionKey(
        "user-2",
        "session-9",
        "secret-9",
        Date.now() + TWO_WEEKS
      );
      restoreStorage();
      localStorage.setItem("sessionKey", otherAccount);
      revoked.add(SESSION_KEY);

      await stale.os.client.getUserInfo({ userId: USER_ID });

      await waitFor(() => stale.manager.sessionEnded.value !== null);
      expect(stale.os.sessionKey.value).toBe(null);
      expect(localStorage.getItem("sessionKey")).toBe(otherAccount);
    });
  });

  describe("analytics for automatic sign-outs", () => {
    let captureMock: Mock;

    beforeEach(() => {
      captureMock = vi.fn();
      (globalThis as any).posthog = {
        capture: captureMock,
        identify: vi.fn(),
        setPersonProperties: vi.fn(),
      };
    });

    afterEach(() => {
      delete (globalThis as any).posthog;
    });

    function signOutEvents() {
      return captureMock.mock.calls.filter(
        ([name]) => name === "session_auto_signed_out"
      );
    }

    /** The properties of the first sign-out event, failing if none was sent. */
    function firstSignOutProperties(): Record<string, unknown> {
      const call = signOutEvents()[0];
      if (!call) {
        throw new Error("expected a session_auto_signed_out event");
      }
      return call[1];
    }

    /** A promise the test settles by hand, to order concurrent requests. */
    function deferred<T>() {
      let resolve!: (value: T) => void;
      const promise = new Promise<T>((r) => (resolve = r));
      return { promise, resolve };
    }

    it("reports the original session id and the server's error", async () => {
      getUserInfoMock.mockResolvedValue({
        success: false,
        errorCode: "session_expired",
        errorMessage: "The session has expired.",
      });

      const manager = createAuthenticatedManager();
      await waitFor(() => manager.sessionEnded.value !== null);

      expect(signOutEvents()).toEqual([
        [
          "session_auto_signed_out",
          expect.objectContaining({
            reason: "signed_out",
            cause: "session_rejected",
            session_id: "session-1",
            error_code: "session_expired",
            error_message: "The session has expired.",
            failed_request: "getUserInfo",
            refresh_errors: [],
          }),
        ],
      ]);
    });

    it("reports a suspended account", async () => {
      getUserInfoMock.mockResolvedValue({
        success: false,
        errorCode: "user_is_banned",
        errorMessage: "banned",
      });

      const manager = createAuthenticatedManager();
      await waitFor(() => manager.sessionEnded.value !== null);

      expect(firstSignOutProperties()).toMatchObject({
        reason: "account_suspended",
        error_code: "user_is_banned",
      });
    });

    it("includes earlier refresh failures that left the session in place", async () => {
      // A key inside its last week is refreshed at startup. The refresh fails
      // transiently, then a later request finds the session dead.
      localStorage.setItem("sessionKey", sessionKeyExpiringIn(1000 * 60 * 60));
      replaceSessionMock.mockResolvedValue({
        success: false,
        errorCode: "server_error",
        errorMessage: "A server error occurred.",
      });
      const userInfo = deferred<unknown>();
      getUserInfoMock.mockReturnValue(userInfo.promise);

      const manager = createLoginManager({ os });
      await flush();
      userInfo.resolve({
        success: false,
        errorCode: "invalid_key",
        errorMessage: "The session key is invalid.",
      });
      await waitFor(() => manager.sessionEnded.value !== null);

      expect(signOutEvents()).toHaveLength(1);
      expect(firstSignOutProperties()).toMatchObject({
        session_id: "session-1",
        error_code: "invalid_key",
        failed_request: "getUserInfo",
        refresh_errors: [
          {
            error_code: "server_error",
            error_message: "A server error occurred.",
            time: expect.any(String),
          },
        ],
      });
    });

    it("includes a refresh request that failed outright", async () => {
      localStorage.setItem("sessionKey", sessionKeyExpiringIn(1000 * 60 * 60));
      replaceSessionMock.mockRejectedValue(new Error("Failed to fetch"));
      const userInfo = deferred<unknown>();
      getUserInfoMock.mockReturnValue(userInfo.promise);

      const manager = createLoginManager({ os });
      await flush();
      userInfo.resolve({
        success: false,
        errorCode: "session_expired",
        errorMessage: "gone",
      });
      await waitFor(() => manager.sessionEnded.value !== null);

      expect(firstSignOutProperties().refresh_errors).toEqual([
        {
          error_code: "request_failed",
          error_message: "Failed to fetch",
          time: expect.any(String),
        },
      ]);
    });

    it("reports the refresh itself when it is the request that found the session dead", async () => {
      localStorage.setItem("sessionKey", sessionKeyExpiringIn(1000 * 60 * 60));
      replaceSessionMock.mockResolvedValue({
        success: false,
        errorCode: "session_expired",
        errorMessage: "gone",
      });
      getUserInfoMock.mockReturnValue(new Promise(() => undefined));

      const manager = createLoginManager({ os });
      await waitFor(() => manager.sessionEnded.value !== null);

      expect(firstSignOutProperties()).toMatchObject({
        failed_request: "replaceSession",
        error_code: "session_expired",
      });
    });

    it("sends one event when several requests fail at once", async () => {
      localStorage.setItem("sessionKey", sessionKeyExpiringIn(1000 * 60 * 60));
      replaceSessionMock.mockResolvedValue({
        success: false,
        errorCode: "session_expired",
        errorMessage: "gone",
      });
      getUserInfoMock.mockResolvedValue({
        success: false,
        errorCode: "session_expired",
        errorMessage: "gone",
      });

      const manager = createLoginManager({ os });
      await waitFor(() => manager.sessionEnded.value !== null);
      await flush();

      expect(signOutEvents()).toHaveLength(1);
    });

    it("reports a discarded unparseable stored key without a session id", () => {
      localStorage.setItem("sessionKey", "total-garbage");

      createLoginManager({ os });

      expect(signOutEvents()).toEqual([
        [
          "session_auto_signed_out",
          expect.objectContaining({
            cause: "unparseable_session_key",
            session_id: null,
            error_code: null,
          }),
        ],
      ]);
    });

    it("sends nothing when the user signs out on purpose", async () => {
      revokeSessionMock.mockResolvedValue({
        success: false,
        errorCode: "session_expired",
        errorMessage: "gone",
      });

      const manager = createAuthenticatedManager();
      await waitFor(() => manager.userInfo.value !== null);
      await manager.logout();
      await flush();

      expect(signOutEvents()).toEqual([]);
    });

    it("sends nothing while the session is healthy", async () => {
      const manager = createAuthenticatedManager();
      await waitFor(() => manager.userInfo.value !== null);
      await flush();

      expect(signOutEvents()).toEqual([]);
    });
  });

  describe("an unparseable stored session key", () => {
    // Anything not shaped `vSK1.<base64>...` fails to parse. Reading the expiry off
    // that null parse used to throw during construction, and nothing catches it, so a
    // single corrupted character in localStorage meant a blank page the user could not
    // sign out of.
    const CORRUPT_KEY = "total-garbage";

    it("does not throw while constructing the manager", () => {
      localStorage.setItem("sessionKey", CORRUPT_KEY);

      expect(() => createLoginManager({ os })).not.toThrow();
    });

    it("discards the bad key instead of keeping it", () => {
      localStorage.setItem("sessionKey", CORRUPT_KEY);
      localStorage.setItem("connectionKey", "connection-key-1");

      createLoginManager({ os });

      expect(os.sessionKey.value).toBe(null);
      expect(os.connectionKey.value).toBe(null);
      expect(localStorage.getItem("sessionKey")).toBe(null);
      expect(localStorage.getItem("connectionKey")).toBe(null);
    });

    it("does not try to refresh a key it cannot parse", async () => {
      localStorage.setItem("sessionKey", CORRUPT_KEY);

      createLoginManager({ os });
      await flush();

      expect(replaceSessionMock).not.toHaveBeenCalled();
      expect(getUserInfoMock).not.toHaveBeenCalled();
    });

    it("reports the discarded key to the UI as a plain sign-out", () => {
      localStorage.setItem("sessionKey", CORRUPT_KEY);

      const manager = createLoginManager({ os });

      // Nothing expired here, so the message must not say so.
      expect(manager.sessionEnded.value?.reason).toBe("signed_out");
      // Same convenience as any other forced sign-out: they had a stored session.
      expect(manager.isLoginOpen.value).toBe(true);
    });

    it("leaves the user signed out rather than half-authenticated", () => {
      localStorage.setItem("sessionKey", CORRUPT_KEY);

      const manager = createLoginManager({ os });

      expect(manager.userId.value).toBe(null);
      expect(manager.userInfo.value).toBe(null);
    });

    it("still accepts a well-formed key", async () => {
      // Guards against the parse check being too eager and rejecting good keys.
      localStorage.setItem("sessionKey", SESSION_KEY);

      const manager = createLoginManager({ os });
      await waitFor(() => manager.userId.value === USER_ID);

      expect(manager.sessionEnded.value).toBe(null);
      expect(os.sessionKey.value).toBe(SESSION_KEY);
    });
  });

  describe("deliberate sign-out", () => {
    it("does not report a session end when revokeSession says the key expired", async () => {
      // Revoking an already-expired key fails by design. Someone who just pressed
      // "Sign out" must not be told their session expired.
      revokeSessionMock.mockResolvedValue({
        success: false,
        errorCode: "session_expired",
        errorMessage: "already gone",
      });
      const manager = createAuthenticatedManager();
      await waitFor(() => manager.userId.value === USER_ID);

      await manager.logout();
      await flush();

      expect(os.sessionKey.value).toBe(null);
      expect(manager.sessionEnded.value).toBe(null);
      // Deliberate logout is not a forced sign-out — don't push the login UI.
      expect(manager.isLoginOpen.value).toBe(false);
    });

    it("signs out locally even when revokeSession rejects", async () => {
      // Previously the rejection threw past the local clear, leaving the app looking
      // signed in — and the sign-out button calls `logout()` with `void`, so nothing
      // surfaced the error either.
      revokeSessionMock.mockRejectedValue(new Error("offline"));
      const manager = createAuthenticatedManager();
      await waitFor(() => manager.userId.value === USER_ID);

      await expect(manager.logout()).resolves.toBeUndefined();

      expect(os.sessionKey.value).toBe(null);
      expect(manager.userId.value).toBe(null);
      expect(localStorage.getItem("sessionKey")).toBe(null);
      expect(manager.sessionEnded.value).toBe(null);
    });
  });

  it("calls revokeSession on logout", async () => {
    revokeSessionMock.mockResolvedValue({ success: true });
    const manager = createAuthenticatedManager();
    const sessionKey = os.sessionKey.value;

    await waitFor(() => manager.userId.value === USER_ID);

    await manager.logout();

    expect(replaceSessionMock).not.toHaveBeenCalled();
    expect(revokeSessionMock).toHaveBeenCalledWith({ sessionKey: sessionKey });
  });

  describe("localStorage persistence", () => {
    it("persists the session and connection keys after a successful login", async () => {
      const manager = createLoginManager({ os });
      const loginPromise = manager.login();

      const request = await manager.requestLoginByEmail(EMAIL);
      if (!request.success)
        throw new Error("expected login request to succeed");
      await manager.submitLoginCode("123456", request);
      await loginPromise;

      await waitFor(() => localStorage.getItem("sessionKey") === SESSION_KEY);
      expect(localStorage.getItem("sessionKey")).toBe(SESSION_KEY);
      expect(localStorage.getItem("connectionKey")).toBe("connection-key-1");
    });

    it("persists new keys to localStorage when the signals change", async () => {
      createLoginManager({ os });

      os.sessionKey.value = REFRESHED_SESSION_KEY;
      os.connectionKey.value = "connection-key-2";

      await waitFor(
        () => localStorage.getItem("sessionKey") === REFRESHED_SESSION_KEY
      );
      expect(localStorage.getItem("sessionKey")).toBe(REFRESHED_SESSION_KEY);
      expect(localStorage.getItem("connectionKey")).toBe("connection-key-2");
    });

    it("doesn't leave the last session's connection key behind when the new one won't fit", async () => {
      createLoginManager({ os });
      os.sessionKey.value = SESSION_KEY;
      os.connectionKey.value = "connection-key-1";
      await waitFor(
        () => localStorage.getItem("connectionKey") === "connection-key-1"
      );

      const originalSetItem = Storage.prototype.setItem;
      const saves = vi
        .spyOn(Storage.prototype, "setItem")
        .mockImplementation(function (
          this: Storage,
          key: string,
          value: string
        ) {
          if (key === "connectionKey") {
            throw new DOMException("Storage is full", "QuotaExceededError");
          }
          return originalSetItem.call(this, key, value);
        });
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

      try {
        os.sessionKey.value = REFRESHED_SESSION_KEY;
        os.connectionKey.value = "connection-key-2";

        expect(localStorage.getItem("sessionKey")).toBe(REFRESHED_SESSION_KEY);
        expect(localStorage.getItem("connectionKey")).toBeNull();
      } finally {
        saves.mockRestore();
        warn.mockRestore();
      }
    });

    it("clears the persisted keys on logout", async () => {
      const manager = createAuthenticatedManager();

      await waitFor(() => manager.userId.value === USER_ID);

      await manager.logout();

      expect(localStorage.getItem("sessionKey")).toBe(null);
      expect(localStorage.getItem("connectionKey")).toBe(null);
    });
  });

  describe("cachedProfile", () => {
    it("caches a confirmed profile load to localStorage, keyed by user id", async () => {
      getDataMock.mockResolvedValue({ success: true, data: { name: "Erin" } });

      const manager = createAuthenticatedManager();
      await waitFor(() => manager.profile.value?.name === "Erin");

      expect(localStorage.getItem(`sb-profile-cache-${USER_ID}`)).toBe(
        JSON.stringify({ name: "Erin" })
      );
      expect(manager.cachedProfile.value).toEqual({ name: "Erin" });
    });

    it("shows the cached profile immediately, before the network load resolves", async () => {
      getDataMock.mockResolvedValue({ success: true, data: { name: "Erin" } });
      const first = createAuthenticatedManager();
      await waitFor(() => first.profile.value?.name === "Erin");

      // A fresh manager for the same stored session key should see the
      // cached profile right away, even while the network call is stalled.
      getDataMock.mockReturnValue(new Promise(() => undefined));
      const second = createLoginManager({ os });

      await waitFor(() => second.userId.value === USER_ID);
      expect(second.cachedProfile.value).toEqual({ name: "Erin" });
      expect(second.profile.value).toBeNull();
    });

    it("updates the cache immediately when updateProfile() writes locally", async () => {
      const manager = createAuthenticatedManager();
      await waitFor(() => manager.profile.value !== null);

      manager.updateProfile({ name: "Updated" });

      expect(manager.cachedProfile.value).toEqual({
        name: "Updated",
        displayNameAnswered: true,
      });
      expect(localStorage.getItem(`sb-profile-cache-${USER_ID}`)).toBe(
        JSON.stringify({ name: "Updated", displayNameAnswered: true })
      );
    });

    it("clears the cached profile on logout", async () => {
      getDataMock.mockResolvedValue({ success: true, data: { name: "Frank" } });
      const manager = createAuthenticatedManager();
      await waitFor(() => manager.profile.value?.name === "Frank");
      expect(manager.cachedProfile.value).toEqual({ name: "Frank" });

      await manager.logout();

      await waitFor(() => manager.userId.value === null);
      expect(manager.cachedProfile.value).toBeNull();
      // Nulling the signal isn't enough — the stored copy holds the user's
      // name/location/picture, so it must not outlive the session on the
      // device either.
      expect(localStorage.getItem(`sb-profile-cache-${USER_ID}`)).toBeNull();
    });

    it("erases every account's stored profile on logout, not just the current one", async () => {
      // A previous account that switched away without a full logout would
      // otherwise leave its cache behind forever — nothing else evicts these.
      localStorage.setItem(
        "sb-profile-cache-user-2",
        JSON.stringify({ name: "Someone Else", location: "Springfield" })
      );
      getDataMock.mockResolvedValue({ success: true, data: { name: "Frank" } });
      const manager = createAuthenticatedManager();
      await waitFor(() => manager.profile.value?.name === "Frank");

      await manager.logout();

      await waitFor(() => manager.userId.value === null);
      expect(localStorage.getItem(`sb-profile-cache-${USER_ID}`)).toBeNull();
      expect(localStorage.getItem("sb-profile-cache-user-2")).toBeNull();
    });

    it("leaves unrelated storage alone when clearing profile caches on logout", async () => {
      localStorage.setItem("sb-profile-config-local", JSON.stringify({}));
      localStorage.setItem("sb-install-dismissed", "true");
      getDataMock.mockResolvedValue({ success: true, data: { name: "Frank" } });
      const manager = createAuthenticatedManager();
      await waitFor(() => manager.profile.value?.name === "Frank");

      await manager.logout();

      await waitFor(() => manager.userId.value === null);
      expect(localStorage.getItem("sb-profile-config-local")).toBe("{}");
      expect(localStorage.getItem("sb-install-dismissed")).toBe("true");
    });

    it("still logs out when clearing the stored profile caches fails", async () => {
      getDataMock.mockResolvedValue({ success: true, data: { name: "Frank" } });
      const manager = createAuthenticatedManager();
      await waitFor(() => manager.profile.value?.name === "Frank");

      // Throw from the enumeration `clearCachedProfiles` uses to find the
      // cache keys. Spying on `removeItem` instead would also break the
      // unrelated session-key persistence effect, which has never been
      // guarded and would fail this test for the wrong reason.
      const keySpy = vi
        .spyOn(Storage.prototype, "key")
        .mockImplementation(() => {
          throw new Error("storage unavailable");
        });

      try {
        await expect(manager.logout()).resolves.toBeUndefined();
      } finally {
        keySpy.mockRestore();
      }

      await waitFor(() => manager.userId.value === null);
      expect(manager.cachedProfile.value).toBeNull();
    });

    it("clears the cached profile when switching accounts", async () => {
      // Mirrors "drops the previous account's profile when switching accounts
      // and the new load fails" above, but for `cachedProfile`.
      getDataMock.mockResolvedValue({
        success: true,
        data: { name: "Alice" },
      });

      const manager = createAuthenticatedManager();
      await waitFor(() => manager.cachedProfile.value?.name === "Alice");

      getDataMock.mockResolvedValue({
        success: false,
        errorCode: "not_authorized",
        errorMessage: "stale key",
      });

      // Swap the session key to a different account's key without logging
      // out first — moves user-1 -> user-2 directly.
      os.sessionKey.value = formatV1SessionKey(
        "user-2",
        "session-2",
        "secret-2",
        Date.now() + 1000 * 60 * 60 * 24 * 14
      );
      await waitFor(() => manager.userId.value === "user-2");
      await flush();

      expect(manager.cachedProfile.value).toBeNull();
    });

    it("clears a stale cachedProfile when switching accounts while the previous load is still pending", async () => {
      // Pre-seed user-1's cache so `cachedProfile` is non-null before its
      // network load resolves — this is the exact scenario a guard keyed on
      // "is `profileUserId` set" or "is `cachedProfile` null" both miss:
      // `profileUserId` stays null while pending, but `cachedProfile` already
      // holds a non-null value read from the cache.
      localStorage.setItem(
        `sb-profile-cache-${USER_ID}`,
        JSON.stringify({ name: "Alice" })
      );
      getDataMock.mockReturnValue(new Promise(() => undefined));

      const manager = createAuthenticatedManager();
      await waitFor(() => manager.cachedProfile.value?.name === "Alice");
      expect(manager.profile.value).toBeNull();

      os.sessionKey.value = formatV1SessionKey(
        "user-2",
        "session-2",
        "secret-2",
        Date.now() + 1000 * 60 * 60 * 24 * 14
      );
      await waitFor(() => manager.userId.value === "user-2");
      await flush();

      expect(manager.cachedProfile.value).toBeNull();
    });

    it("clears a stale cachedProfile when switching accounts after the previous load already failed", async () => {
      localStorage.setItem(
        `sb-profile-cache-${USER_ID}`,
        JSON.stringify({ name: "Alice" })
      );
      getDataMock.mockResolvedValue({
        success: false,
        errorCode: "not_authorized",
        errorMessage: "stale key",
      });

      const manager = createAuthenticatedManager();
      await waitFor(() => manager.cachedProfile.value?.name === "Alice");
      await flush();
      expect(manager.profile.value).toBeNull();

      os.sessionKey.value = formatV1SessionKey(
        "user-2",
        "session-2",
        "secret-2",
        Date.now() + 1000 * 60 * 60 * 24 * 14
      );
      await waitFor(() => manager.userId.value === "user-2");
      await flush();

      expect(manager.cachedProfile.value).toBeNull();
    });

    it("does not leak a different user's cached profile", async () => {
      localStorage.setItem(
        "sb-profile-cache-user-2",
        JSON.stringify({ name: "Not Erin" })
      );

      const manager = createAuthenticatedManager();
      await waitFor(() => manager.userId.value === USER_ID);

      expect(manager.cachedProfile.value).toBeNull();
    });

    it("ignores malformed JSON in the cache instead of throwing", async () => {
      localStorage.setItem(`sb-profile-cache-${USER_ID}`, "not json");

      const manager = createAuthenticatedManager();
      await waitFor(() => manager.userId.value === USER_ID);

      expect(manager.cachedProfile.value).toBeNull();
    });

    it("ignores schema-invalid cached profile data", async () => {
      localStorage.setItem(
        `sb-profile-cache-${USER_ID}`,
        JSON.stringify({ name: 123 })
      );

      const manager = createAuthenticatedManager();
      await waitFor(() => manager.userId.value === USER_ID);

      expect(manager.cachedProfile.value).toBeNull();
    });

    it("swallows a localStorage.setItem failure instead of throwing", async () => {
      const manager = createAuthenticatedManager();
      await waitFor(() => manager.profile.value !== null);

      const originalSetItem = Storage.prototype.setItem;
      const setItemSpy = vi
        .spyOn(Storage.prototype, "setItem")
        .mockImplementation(function (
          this: Storage,
          key: string,
          value: string
        ) {
          if (key.startsWith("sb-profile-cache-")) {
            throw new DOMException("QuotaExceededError");
          }
          return originalSetItem.call(this, key, value);
        });

      try {
        expect(() =>
          manager.updateProfile({ name: "Persisted?" })
        ).not.toThrow();
        // The in-memory signal still updates even though persistence failed.
        expect(manager.cachedProfile.value).toEqual({
          name: "Persisted?",
          displayNameAnswered: true,
        });
      } finally {
        setItemSpy.mockRestore();
      }
    });
  });

  describe("profile", () => {
    it("login() authenticates and loads the profile", async () => {
      getDataMock.mockResolvedValue({ success: true, data: { name: "Bob" } });

      const manager = createLoginManager({ os });
      const loginPromise = manager.login();

      const request = await manager.requestLoginByEmail(EMAIL);
      if (!request.success)
        throw new Error("expected login request to succeed");
      await manager.submitLoginCode("123456", request);
      await loginPromise;

      await waitFor(() => manager.userId.value === USER_ID);
      await waitFor(() => manager.profile.value?.name === "Bob");

      expect(getDataMock).toHaveBeenCalledWith(USER_ID, "profile");
    });

    it("logout() clears the user state", async () => {
      getDataMock.mockResolvedValue({ success: true, data: { name: "Carol" } });

      const manager = createAuthenticatedManager();

      await waitFor(() => manager.userId.value === USER_ID);
      await waitFor(() => manager.profile.value?.name === "Carol");

      await manager.logout();

      await waitFor(() => manager.userId.value === null);
      await waitFor(() => manager.profile.value === null);
      // login() caches userInfo to skip a redundant login flow while still
      // authenticated; that cache must not survive logout, or a subsequent
      // login() call resolves from the stale cache instead of reopening the
      // login UI.
      expect(manager.userInfo.value).toBeNull();
    });

    it("login() reopens the login UI after a logout", async () => {
      const manager = createAuthenticatedManager();

      await waitFor(() => manager.userId.value === USER_ID);
      await manager.logout();
      await waitFor(() => manager.userId.value === null);

      void manager.login();

      await waitFor(() => manager.isLoginOpen.value === true);
    });

    it("updateProfile() persists the profile when authenticated", async () => {
      const manager = createAuthenticatedManager();

      await waitFor(() => manager.userId.value === USER_ID);
      // Let the initial profile load settle so it does not clobber our update.
      await waitFor(() => manager.profile.value !== null);

      manager.updateProfile({ name: "Updated" });

      expect(manager.profile.value).toEqual({
        name: "Updated",
        displayNameAnswered: true,
      });
      expect(recordDataMock).toHaveBeenCalledWith(
        USER_ID,
        "profile",
        { name: "Updated", displayNameAnswered: true },
        { marker: "publicRead" }
      );
    });

    it("updateProfile() does not persist when unauthenticated", () => {
      const manager = createLoginManager({ os });

      manager.updateProfile({ name: "Ignored" });

      expect(recordDataMock).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(
        "Cannot update profile: no authenticated user"
      );
    });

    it("updateProfile() does not persist while the profile is still loading", async () => {
      // Authenticated, but the profile fetch is still pending (or failed), so
      // `profile.value` is null. Writing now would persist a bare `{ name: "" }`
      // base over the real stored profile — refuse instead.
      getDataMock.mockReturnValue(new Promise(() => undefined));

      const manager = createAuthenticatedManager();
      await waitFor(() => manager.userId.value === USER_ID);
      expect(manager.profile.value).toBeNull();

      manager.updateProfile({ name: "Updated" });

      expect(recordDataMock).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(
        "Cannot update profile: profile has not loaded yet"
      );
    });

    it("serializes profile writes and sends the latest optimistic snapshot", async () => {
      const manager = createAuthenticatedManager();
      await waitFor(() => manager.profile.value !== null);
      const first = Promise.withResolvers<void>();
      const last = Promise.withResolvers<void>();
      recordDataMock
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(last.promise);

      manager.updateProfile({ name: "First" });
      manager.updateProfile({ config: { fontSize: "L" } });
      manager.updateProfile({ name: "Last" });

      const expected = {
        name: "Last",
        displayNameAnswered: true,
        config: { fontSize: "L" },
      };
      expect(manager.profile.value).toEqual(expected);
      expect(recordDataMock).toHaveBeenCalledTimes(1);
      first.resolve();
      await waitFor(() => recordDataMock.mock.calls.length === 2);
      expect(recordDataMock).toHaveBeenLastCalledWith(
        USER_ID,
        "profile",
        expected,
        { marker: "publicRead" }
      );
      expect(manager.isSavingProfile.value).toBe(true);
      last.resolve();
      await waitFor(() => !manager.isSavingProfile.value);
    });

    it("continues with queued edits after a failed write", async () => {
      const manager = createAuthenticatedManager();
      await waitFor(() => manager.profile.value !== null);
      const errorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined);
      recordDataMock.mockRejectedValueOnce(new Error("network down"));
      manager.updateProfile({ name: "First" });
      manager.updateProfile({ name: "Last" });
      await waitFor(() => !manager.isSavingProfile.value);
      expect(recordDataMock).toHaveBeenCalledTimes(2);
      expect(recordDataMock.mock.calls[1]![2].name).toBe("Last");
      errorSpy.mockRestore();
    });

    it("applies an edit batched with a session switch to the new profile only", async () => {
      const manager = createAuthenticatedManager();
      await waitFor(() => manager.profile.value !== null);
      const first = Promise.withResolvers<void>();
      recordDataMock.mockReturnValueOnce(first.promise);
      manager.updateProfile({ name: "First", config: { old: true } });
      getDataMock.mockResolvedValueOnce({
        success: true,
        data: { name: "Second", config: { new: true } },
      });
      batch(() => {
        os.sessionKey.value = formatV1SessionKey(
          "user-2",
          "session-2",
          "secret-2",
          Date.now() + 14 * 86400000
        );
        manager.updateProfile({ name: "Edited" });
      });
      await flush();
      expect(recordDataMock).toHaveBeenLastCalledWith(
        "user-2",
        "profile",
        { name: "Edited", config: { new: true }, displayNameAnswered: true },
        { marker: "publicRead" }
      );
      first.resolve();
      await flush();
      expect(recordDataMock).toHaveBeenCalledTimes(2);
    });

    it("drops queued writes on account change and keeps the new account's saving state independent", async () => {
      const manager = createAuthenticatedManager();
      await waitFor(() => manager.profile.value !== null);
      const first = Promise.withResolvers<void>();
      const second = Promise.withResolvers<void>();
      recordDataMock
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise);
      manager.updateProfile({ name: "First" });
      manager.updateProfile({ name: "Stale" });

      os.sessionKey.value = formatV1SessionKey(
        "user-2",
        "session-2",
        "secret-2",
        Date.now() + 1000 * 60 * 60 * 24 * 14
      );
      await waitFor(
        () =>
          manager.userId.value === "user-2" && manager.profile.value !== null
      );
      expect(manager.isSavingProfile.value).toBe(false);
      manager.updateProfile({ name: "Second" });
      expect(recordDataMock).toHaveBeenLastCalledWith(
        "user-2",
        "profile",
        { name: "Second", displayNameAnswered: true },
        { marker: "publicRead" }
      );
      first.resolve();
      await flush();
      expect(recordDataMock).toHaveBeenCalledTimes(2);
      expect(manager.isSavingProfile.value).toBe(true);
      second.resolve();
      await waitFor(() => !manager.isSavingProfile.value);
    });

    it("isSavingProfile is true while a write is in flight and false once it settles", async () => {
      // Hold the write open so we can observe the in-flight state.
      let resolveWrite: (() => void) | null = null;
      recordDataMock.mockReturnValue(
        new Promise<void>((resolve) => {
          resolveWrite = () => resolve();
        })
      );

      const manager = createAuthenticatedManager();
      await waitFor(() => manager.userId.value === USER_ID);
      await waitFor(() => manager.profile.value !== null);

      expect(manager.isSavingProfile.value).toBe(false);

      manager.updateProfile({ name: "Updated" });

      expect(manager.isSavingProfile.value).toBe(true);

      resolveWrite!();
      await waitFor(() => manager.isSavingProfile.value === false);

      expect(manager.isSavingProfile.value).toBe(false);
    });

    it("isSavingProfile resets to false when a write fails (no unhandled rejection)", async () => {
      const errorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined);
      recordDataMock.mockRejectedValue(new Error("network down"));

      const manager = createAuthenticatedManager();
      await waitFor(() => manager.userId.value === USER_ID);
      await waitFor(() => manager.profile.value !== null);

      manager.updateProfile({ name: "Updated" });

      await waitFor(() => manager.isSavingProfile.value === false);

      expect(manager.isSavingProfile.value).toBe(false);
      expect(errorSpy).toHaveBeenCalledWith(
        "[LoginManager] Failed to persist profile",
        expect.any(Error)
      );
      errorSpy.mockRestore();
    });

    it("getUserProfile() retrieves the user profile from storage", async () => {
      getDataMock.mockResolvedValue({ success: true, data: { name: "Dave" } });

      const manager = createLoginManager({ os });

      const profile = await manager.getUserProfile("custom-user");

      expect(getDataMock).toHaveBeenCalledWith("custom-user", "profile");
      expect(profile).toEqual({ name: "Dave" });
    });

    describe("getPublicProfile()", () => {
      it("reads someone's profile", async () => {
        getDataMock.mockResolvedValue({
          success: true,
          data: { name: "Ada", location: "London" },
        });
        const manager = createLoginManager({ os });

        await expect(manager.getPublicProfile("ada")).resolves.toEqual({
          name: "Ada",
          location: "London",
        });
        expect(getDataMock).toHaveBeenCalledWith("ada", "profile");
      });

      it("gives a blank profile for an account that never saved one, without adopting this device's config", async () => {
        localStorage.setItem(
          "sb-profile-config-local",
          JSON.stringify({ fontSize: "XL" })
        );
        const manager = createLoginManager({ os });
        manager.hydrateLocalConfig();

        await expect(manager.getPublicProfile("ada")).resolves.toEqual({
          name: "",
        });
        expect(recordDataMock).not.toHaveBeenCalled();
        expect(manager.localConfig.value).toEqual({ fontSize: "XL" });
      });

      it("gives null when no account has the ID", async () => {
        getDataMock.mockResolvedValue({
          success: false,
          errorCode: "record_not_found",
          errorMessage: "Record not found.",
        });
        const manager = createLoginManager({ os });

        await expect(manager.getPublicProfile("typo")).resolves.toBeNull();
      });

      it("fails when the profile can't be read", async () => {
        getDataMock.mockResolvedValue({
          success: false,
          errorCode: "server_error",
          errorMessage: "Something went wrong.",
        });
        const manager = createLoginManager({ os });

        await expect(manager.getPublicProfile("ada")).rejects.toThrow(
          "server_error"
        );
      });
    });

    it("identifies the user with PostHog when the user logs in", async () => {
      const mockIdentify = vi.fn();
      const mockSetPersonProperties = vi.fn();
      (globalThis as any).posthog = {
        identify: mockIdentify,
        setPersonProperties: mockSetPersonProperties,
      };

      try {
        const manager = createLoginManager({ os });
        const loginPromise = manager.login();

        const request = await manager.requestLoginByEmail(EMAIL);
        if (!request.success) {
          throw new Error("expected login request to succeed");
        }
        await manager.submitLoginCode("123456", request);
        await loginPromise;

        await waitFor(() => manager.userId.value === USER_ID);

        expect(mockIdentify).toHaveBeenCalledWith(USER_ID);
        expect(mockSetPersonProperties).toHaveBeenCalledWith({ email: EMAIL });
      } finally {
        delete (globalThis as any).posthog;
      }
    });
  });

  describe("localConfig (anonymous device-local config)", () => {
    it("starts empty on construction, matching SSR's lack of localStorage, even with a saved config on disk", () => {
      localStorage.setItem(
        "sb-profile-config-local",
        JSON.stringify({ fontSize: "XL" })
      );

      const manager = createLoginManager({ os });

      expect(manager.localConfig.value).toEqual({});
    });

    it("hydrateLocalConfig() applies a previously-saved local config", () => {
      localStorage.setItem(
        "sb-profile-config-local",
        JSON.stringify({ fontSize: "XL" })
      );

      const manager = createLoginManager({ os });
      manager.hydrateLocalConfig();

      expect(manager.localConfig.value).toEqual({ fontSize: "XL" });
    });

    it("hydrateLocalConfig() merges the disk read under the current in-memory value, not over it", () => {
      localStorage.setItem(
        "sb-profile-config-local",
        JSON.stringify({ fontSize: "XL", uiSize: "L" })
      );
      const manager = createLoginManager({ os });
      manager.hydrateLocalConfig();
      // Sets fontSize in memory (and, via the persist effect, on disk too).
      manager.localConfig.value = { fontSize: "S", uiSize: "L" };

      // Simulate disk changing out from under this instance (e.g. another
      // tab writing concurrently) without going through this manager, so
      // the in-memory value above is untouched by it.
      localStorage.setItem(
        "sb-profile-config-local",
        JSON.stringify({ fontSize: "XL", newKey: "z" })
      );
      manager.hydrateLocalConfig();

      // The in-memory fontSize ("S") wins over disk's stale value ("XL");
      // disk's new key is still picked up; the in-memory-only key survives.
      expect(manager.localConfig.value).toEqual({
        fontSize: "S",
        newKey: "z",
        uiSize: "L",
      });
    });

    it("persists localConfig writes to localStorage", () => {
      const manager = createLoginManager({ os });

      manager.localConfig.value = { fontSize: "L" };

      expect(localStorage.getItem("sb-profile-config-local")).toBe(
        JSON.stringify({ fontSize: "L" })
      );
    });

    it("does not redundantly re-write the store on construction", () => {
      localStorage.setItem(
        "sb-profile-config-local",
        JSON.stringify({ fontSize: "XL" })
      );
      const setItemSpy = vi.spyOn(Storage.prototype, "setItem");

      createLoginManager({ os });

      expect(setItemSpy).not.toHaveBeenCalledWith(
        "sb-profile-config-local",
        expect.anything()
      );

      setItemSpy.mockRestore();
    });

    it("clears local config on login into an existing account, even without adoption", async () => {
      // The account already has a profile, so no adoption happens — but the
      // leftover anonymous config must still be consumed here, or it could
      // later be silently adopted by an unrelated account signing up on this
      // same (possibly shared) device.
      localStorage.setItem(
        "sb-profile-config-local",
        JSON.stringify({ fontSize: "L" })
      );
      getDataMock.mockResolvedValue({
        success: true,
        data: { name: "Existing User" },
      });

      const manager = createAuthenticatedManager();

      await waitFor(() => manager.profile.value?.name === "Existing User");

      expect(manager.localConfig.value).toEqual({});
      expect(localStorage.getItem("sb-profile-config-local")).toBe("{}");
    });

    it("adopts local config into a brand-new account's profile on first login and persists it", async () => {
      localStorage.setItem(
        "sb-profile-config-local",
        JSON.stringify({ fontSize: "L", themeId: "dark" })
      );
      getDataMock.mockResolvedValue({
        success: false,
        errorCode: "data_not_found",
        errorMessage: "No data found for the given key.",
      });

      const manager = createAuthenticatedManager();

      await waitFor(() => manager.profile.value !== null);

      expect(manager.profile.value).toEqual({
        name: "",
        config: { fontSize: "L", themeId: "dark" },
        displayNameAnswered: false,
      });
      expect(recordDataMock).toHaveBeenCalledWith(
        USER_ID,
        "profile",
        {
          name: "",
          config: { fontSize: "L", themeId: "dark" },
          displayNameAnswered: false,
        },
        { marker: "publicRead" }
      );
      // Adoption succeeded, so the local store is cleared — it shouldn't be
      // silently adopted again by a different account on the same device.
      expect(manager.localConfig.value).toEqual({});
      expect(localStorage.getItem("sb-profile-config-local")).toBe("{}");
    });

    it("does not adopt anything when there is no saved local config", async () => {
      getDataMock.mockResolvedValue({
        success: false,
        errorCode: "data_not_found",
        errorMessage: "No data found for the given key.",
      });

      const manager = createAuthenticatedManager();

      await waitFor(() => manager.profile.value !== null);

      expect(manager.profile.value).toEqual({ name: "" });
      expect(recordDataMock).not.toHaveBeenCalled();
    });

    it("asks for a display name once when inventing a brand-new blank profile", async () => {
      getDataMock.mockResolvedValue({
        success: false,
        errorCode: "data_not_found",
        errorMessage: "No data found for the given key.",
      });

      const manager = createAuthenticatedManager();

      await waitFor(() => manager.profile.value !== null);

      expect(manager.needsDisplayNamePrompt.value).toBe(true);

      manager.dismissDisplayNamePrompt();
      expect(manager.needsDisplayNamePrompt.value).toBe(false);
    });

    it("does not ask for a display name when the account already has a profile", async () => {
      getDataMock.mockResolvedValue({
        success: true,
        data: { name: "" },
      });

      const manager = createAuthenticatedManager();

      await waitFor(() => manager.profile.value !== null);

      expect(manager.needsDisplayNamePrompt.value).toBe(false);
    });

    it("clears the display-name prompt when a name is saved", async () => {
      getDataMock.mockResolvedValue({
        success: false,
        errorCode: "data_not_found",
        errorMessage: "No data found for the given key.",
      });

      const manager = createAuthenticatedManager();
      await waitFor(() => manager.profile.value !== null);
      expect(manager.needsDisplayNamePrompt.value).toBe(true);

      manager.updateProfile({ name: "Ada" });
      expect(manager.needsDisplayNamePrompt.value).toBe(false);
      expect(manager.profile.value?.name).toBe("Ada");
    });

    it("keeps the prompt off on a subsequent page load when the user chose Keep default", async () => {
      // First load: brand-new account, no profile record.
      getDataMock.mockResolvedValue({
        success: false,
        errorCode: "data_not_found",
        errorMessage: "No data found for the given key.",
      });

      const manager = createAuthenticatedManager();
      await waitFor(() => manager.profile.value !== null);
      expect(manager.needsDisplayNamePrompt.value).toBe(true);

      // User clicks "Keep default" — this must persist an empty-name profile
      // record so the account is no longer brand-new from the server's view.
      manager.updateProfile({ name: "" });
      expect(manager.needsDisplayNamePrompt.value).toBe(false);
      await waitFor(() => recordDataMock.mock.calls.length > 0);

      // Page reload: the server now returns the saved profile (not data_not_found).
      getDataMock.mockResolvedValue({
        success: true,
        data: { name: "" },
      });
      const manager2 = createAuthenticatedManager();
      await waitFor(() => manager2.profile.value !== null);

      expect(manager2.needsDisplayNamePrompt.value).toBe(false);
    });

    it("keeps the local config in place if persisting the adopted profile fails", async () => {
      localStorage.setItem(
        "sb-profile-config-local",
        JSON.stringify({ fontSize: "L" })
      );
      getDataMock.mockResolvedValue({
        success: false,
        errorCode: "data_not_found",
        errorMessage: "No data found for the given key.",
      });
      recordDataMock.mockRejectedValueOnce(new Error("network error"));

      const manager = createAuthenticatedManager();

      await waitFor(() => manager.profile.value !== null);

      expect(manager.profile.value).toEqual({
        name: "",
        config: { fontSize: "L" },
        displayNameAnswered: false,
      });
      expect(manager.localConfig.value).toEqual({ fontSize: "L" });
      expect(localStorage.getItem("sb-profile-config-local")).toBe(
        JSON.stringify({ fontSize: "L" })
      );
    });

    it("ignores malformed JSON in the local config store", () => {
      localStorage.setItem("sb-profile-config-local", "not json");

      const manager = createLoginManager({ os });

      expect(manager.localConfig.value).toEqual({});
    });

    it("ignores non-object JSON in the local config store", () => {
      localStorage.setItem(
        "sb-profile-config-local",
        JSON.stringify([1, 2, 3])
      );

      const manager = createLoginManager({ os });

      expect(manager.localConfig.value).toEqual({});
    });

    it("ignores an oversized local config store instead of adopting it verbatim", () => {
      // A brand-new account's first login adopts this data verbatim into its
      // profile (see the "adopts local config..." test below) — an
      // oversized/corrupt entry must not become durable account state.
      const oversized = { blob: "x".repeat(60_000) };
      localStorage.setItem(
        "sb-profile-config-local",
        JSON.stringify(oversized)
      );

      const manager = createLoginManager({ os });

      expect(manager.localConfig.value).toEqual({});
    });

    it("ignores a local config store with an implausible number of keys", () => {
      const tooManyKeys: Record<string, string> = {};
      for (let i = 0; i < 200; i++) {
        tooManyKeys[`key-${i}`] = "value";
      }
      localStorage.setItem(
        "sb-profile-config-local",
        JSON.stringify(tooManyKeys)
      );

      const manager = createLoginManager({ os });

      expect(manager.localConfig.value).toEqual({});
    });

    it("swallows a localStorage.setItem failure instead of throwing", () => {
      const manager = createLoginManager({ os });

      const originalSetItem = Storage.prototype.setItem;
      const setItemSpy = vi
        .spyOn(Storage.prototype, "setItem")
        .mockImplementation(function (
          this: Storage,
          key: string,
          value: string
        ) {
          if (key === "sb-profile-config-local") {
            throw new DOMException("QuotaExceededError");
          }
          return originalSetItem.call(this, key, value);
        });

      try {
        expect(() => {
          manager.localConfig.value = { fontSize: "L" };
        }).not.toThrow();
        // The in-memory signal still updates even though persistence failed.
        expect(manager.localConfig.value).toEqual({ fontSize: "L" });
      } finally {
        setItemSpy.mockRestore();
      }
    });
  });

  describe("anonymous edit then login (end-to-end)", () => {
    it("adopts config saved anonymously via saveProfileConfigValue into a brand-new account on first login", async () => {
      getDataMock.mockResolvedValue({
        success: false,
        errorCode: "data_not_found",
        errorMessage: "No data found for the given key.",
      });

      const manager = createLoginManager({ os });
      expect(manager.userId.value).toBeNull();

      // Save a config value the way a real caller (ConfigManager, etc.) would,
      // through the shared helper, rather than seeding localStorage directly.
      await saveProfileConfigValue(manager, "fontSize", "L");
      expect(manager.localConfig.value).toEqual({ fontSize: "L" });

      const loginPromise = manager.login();
      const request = await manager.requestLoginByEmail(EMAIL);
      if (!request.success) {
        throw new Error("expected login request to succeed");
      }
      await manager.submitLoginCode("123456", request);
      await loginPromise;

      await waitFor(() => manager.profile.value !== null);

      expect(manager.profile.value).toEqual({
        name: "",
        config: { fontSize: "L" },
        displayNameAnswered: false,
      });
      expect(recordDataMock).toHaveBeenCalledWith(
        USER_ID,
        "profile",
        { name: "", config: { fontSize: "L" }, displayNameAnswered: false },
        { marker: "publicRead" }
      );
      // Adopted and persisted, so the anonymous local store is now empty.
      expect(manager.localConfig.value).toEqual({});
    });
  });

  describe("uploadProfilePicture()", () => {
    let recordFileMock: Mock;

    beforeEach(() => {
      recordFileMock = vi.spyOn(os, "recordFile") as unknown as Mock;
    });

    /** A real File, matching what the profile picture modal hands the manager. */
    function makeFile(): File {
      return new File([new Uint8Array([1, 2, 3])], "avatar.png", {
        type: "image/png",
      });
    }

    it("does nothing when no user is authenticated", async () => {
      const manager = createLoginManager({ os });

      await manager.uploadProfilePicture(makeFile());

      expect(recordFileMock).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(
        "Cannot upload profile picture: no authenticated user"
      );
    });

    it("uploads the file and saves the URL to the profile on success", async () => {
      const file = makeFile();
      recordFileMock.mockResolvedValue({
        success: true,
        url: "https://example.com/avatar.png",
      });

      const manager = createAuthenticatedManager();
      await waitFor(() => manager.userId.value === USER_ID);

      await manager.uploadProfilePicture(file);

      expect(recordFileMock).toHaveBeenCalledWith(USER_ID, file, {
        mimeType: "image/png",
        marker: "publicRead",
      });
      expect(manager.profile.value?.pictureUrl).toBe(
        "https://example.com/avatar.png"
      );
    });

    it("throws an error and does not update the profile when the upload fails", async () => {
      recordFileMock.mockResolvedValue({
        success: false,
        errorCode: "upload_failed",
        errorMessage: "Upload failed.",
      });

      const manager = createAuthenticatedManager();
      await waitFor(() => manager.userId.value === USER_ID);

      await expect(manager.uploadProfilePicture(makeFile())).rejects.toThrow(
        "Failed to upload profile picture"
      );

      expect(manager.profile.value?.pictureUrl).toBeUndefined();
    });

    it("throws (and skips the file upload) when the profile never loads", async () => {
      // The profile load fails transiently, so profile.value stays null.
      // updateProfile would refuse to persist the URL, so uploading first would
      // report a false success and burn a real file upload. Fail loudly, and
      // before recordFile is ever called.
      getDataMock.mockResolvedValue({
        success: false,
        errorCode: "server_error",
        errorMessage: "boom",
      });
      recordFileMock.mockResolvedValue({
        success: true,
        url: "https://example.com/avatar.png",
      });

      const manager = createAuthenticatedManager();
      await waitFor(() => manager.userId.value === USER_ID);

      await expect(manager.uploadProfilePicture(makeFile())).rejects.toThrow(
        "profile has not loaded"
      );

      expect(recordFileMock).not.toHaveBeenCalled();
      expect(manager.profile.value).toBeNull();
    });
  });
});

describe("userProfileSchema", () => {
  it("validates a profile with only a name", () => {
    const validProfile = {
      name: "Alice",
    };

    const result = userProfileSchema.safeParse(validProfile);
    expect(result).toEqual({
      success: true,
      data: {
        name: "Alice",
      },
    });
  });

  it("validates a profile without a pictureUrl", () => {
    const validProfile = {
      name: "Alice",
      location: "Wonderland",
    };

    const result = userProfileSchema.safeParse(validProfile);
    expect(result).toEqual({
      success: true,
      data: {
        name: "Alice",
        location: "Wonderland",
      },
    });
  });

  it("validates a complete profile", () => {
    const validProfile = {
      name: "Alice",
      location: "Wonderland",
      pictureUrl: "https://example.com/avatar.png",
    };

    const result = userProfileSchema.safeParse(validProfile);
    expect(result).toEqual({
      success: true,
      data: {
        name: "Alice",
        location: "Wonderland",
        pictureUrl: "https://example.com/avatar.png",
      },
    });
  });
});
