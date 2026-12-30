// @vitest-environment jsdom
import { signal, type Signal } from "@preact/signals";
import { createFriendsManager } from "@packages/seed-bible/seed-bible/managers/FriendsManager";
import type {
  LoginManager,
  SessionEndedEvent,
} from "@packages/seed-bible/seed-bible/managers/LoginManager";
import { CasualOSManager } from "@packages/seed-bible/seed-bible/managers/OsManager";
import {
  applicationServerKeyBytes,
  createPushNotificationsManager,
  PUSH_DEVICE_STORAGE_KEY,
  type CreatePushNotificationsManagerOptions,
  type PushNotificationsManager,
} from "@packages/seed-bible/seed-bible/managers/PushNotificationsManager";
import { fakeSharedPermissions, ME } from "../testUtils/fakeSharedPermissions";
import { stubPageVisibility } from "../testUtils/pageVisibility";

const OTHER_USER = "bbbbbbbb-0000-4000-8000-00000000000b";
const NOTIFIER = "nnnnnnnn-0000-4000-8000-00000000000n";
/** One for each kind of push; the second stands for a later one. */
const ADDRESSES = ["friends", "session-invites"];
const SESSION_KEY = "vSK1.session-key-of-the-signed-in-user";
const CASUALOS = "https://auth.seedbible.org/api/v3/callProcedure";
/** The website, as the iOS and Android apps know it (`publicOrigin`). */
const WEBSITE = "https://seedbible.org";
/** A real VAPID public key's shape: URL-safe base64 of a 65-byte P-256 point. */
const VAPID_KEY =
  "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U";
const DAY_MS = 24 * 60 * 60 * 1000;
const START = Date.UTC(2026, 10, 10, 12);

type Answer = Record<string, unknown> & { success: boolean };

interface FakeSubscription {
  endpoint: string;
  toJSON: () => PushSubscriptionJSON;
  unsubscribe: ReturnType<typeof vi.fn<() => Promise<boolean>>>;
}

/**
 * The browser's side of push: a service worker registration with a push
 * manager, the Notification permission, and the window's `navigator`.
 */
function fakeBrowser() {
  let nextEndpoint = 1;
  const browser = {
    /** False is `pnpm dev`: no worker is ever registered. */
    registered: true,
    /** Registered, but not active yet: a first visit on a slow connection. */
    installing: false,
    hasPushApis: true,
    permission: "default" as NotificationPermission,
    /** What the permission prompt answers when asked. */
    answer: "granted" as NotificationPermission,
    subscription: null as FakeSubscription | null,
    /** Endpoints this browser has ended, oldest first. */
    ended: [] as string[],
    refuseUnsubscribe: false,
    subscribeError: null as Error | null,
    subscribeOptions: [] as PushSubscriptionOptionsInit[],
    container: new EventTarget(),
    requestPermission: vi.fn(async () => {
      if (browser.permission === "default") {
        browser.permission = browser.answer;
      }
      return browser.permission;
    }),
    /** A subscription this browser already has, e.g. from an earlier visit. */
    subscribed: (endpoint = `https://push.example/${nextEndpoint++}`) => {
      const subscription: FakeSubscription = {
        endpoint,
        toJSON: () => ({
          endpoint,
          expirationTime: null,
          keys: { p256dh: `p256dh-${endpoint}`, auth: `auth-${endpoint}` },
        }),
        unsubscribe: vi.fn(async () => {
          if (browser.refuseUnsubscribe) {
            return false;
          }
          if (browser.subscription === subscription) {
            browser.subscription = null;
          }
          browser.ended.push(endpoint);
          return true;
        }),
      };
      browser.subscription = subscription;
      return subscription;
    },
  };

  const pushManager = {
    getSubscription: vi.fn(async () => browser.subscription),
    subscribe: vi.fn(async (options: PushSubscriptionOptionsInit) => {
      browser.subscribeOptions.push(options);
      if (browser.subscribeError) {
        throw browser.subscribeError;
      }
      if (browser.permission !== "granted") {
        throw new DOMException("Permission denied", "NotAllowedError");
      }
      return browser.subscribed();
    }),
  };
  const registration = {
    pushManager,
    get active() {
      return browser.installing ? null : {};
    },
  };

  Object.assign(browser.container, {
    getRegistration: vi.fn(async () =>
      browser.registered ? registration : undefined
    ),
    ready: new Promise(() => {}),
    startMessages: vi.fn(),
  });

  const install = () => {
    Object.defineProperty(navigator, "serviceWorker", {
      value: browser.container,
      configurable: true,
    });
    if (browser.hasPushApis) {
      vi.stubGlobal("PushManager", class {});
      vi.stubGlobal("Notification", {
        get permission() {
          return browser.permission;
        },
        requestPermission: browser.requestPermission,
      });
    }
  };

  return { ...browser, state: browser, pushManager, registration, install };
}

/**
 * The network the manager talks to: our own server's push relay, and the
 * CasualOS records API (one POST endpoint taking `{procedure, input}`).
 */
function fakeNetwork() {
  const calls: { procedure: string; input: Record<string, unknown> }[] = [];
  const relayPosts: { headers: Record<string, string>; body: unknown }[] = [];
  /** Every call to the relay, as the manager addressed it. */
  const relayRequests: { url: string; keepalive: boolean }[] = [];
  const answers: Record<string, (input: Record<string, unknown>) => Answer> = {
    getNotificationsApplicationServerKey: () => ({
      success: true,
      key: VAPID_KEY,
    }),
    recordNotification: () => ({
      success: true,
      recordName: ME,
      address: "friends",
    }),
    subscribeToNotification: () => ({ success: true, subscriptionId: "s-1" }),
    grantPermission: () => ({ success: true }),
    registerPushSubscription: () => ({ success: true }),
  };
  const network = {
    calls,
    relayPosts,
    relayRequests,
    answers,
    config: {
      push: { notifierUserId: NOTIFIER, addresses: ADDRESSES },
    } as unknown,
    /** Set to make reading the relay's config fail. */
    configFailure: null as "http" | "offline" | null,
    /** How many times the relay's config was asked for. */
    configReads: 0,
    relayAnswer: (): Response | Promise<Response> =>
      Response.json({ sent: true }),
    procedures: () => calls.map((c) => c.procedure),
  };

  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    // The website calls the relay on its own origin; the apps call it on the
    // website's.
    const relayPath = url.startsWith(`${WEBSITE}/`)
      ? url.slice(WEBSITE.length)
      : url;
    if (relayPath.startsWith("/api/notifications/")) {
      relayRequests.push({ url, keepalive: init?.keepalive ?? false });
    }
    if (relayPath === "/api/notifications/config") {
      network.configReads++;
      if (network.configFailure === "offline") {
        throw new TypeError("Failed to fetch");
      }
      return network.configFailure === "http"
        ? new Response("Bad gateway", { status: 502 })
        : Response.json(network.config);
    }
    if (relayPath === "/api/notifications/friend-request") {
      expect(init?.method).toBe("POST");
      relayPosts.push({
        headers: init?.headers as Record<string, string>,
        body: JSON.parse(String(init?.body)),
      });
      return network.relayAnswer();
    }
    if (url === CASUALOS) {
      const { procedure, input: procedureInput } = JSON.parse(
        String(init?.body)
      ) as { procedure: string; input: Record<string, unknown> };
      calls.push({ procedure, input: procedureInput });
      const answer = answers[procedure]?.(procedureInput) ?? {
        success: false,
        errorCode: "not_supported",
      };
      return Response.json(answer);
    }
    throw new Error(`Unexpected request to ${url}`);
  });
  vi.stubGlobal("fetch", fetch);
  return network;
}

/** What CasualOS is asked, in order, to set up one kind of push. */
const setUpCalls = (address: string, endpoint: string) => [
  {
    procedure: "recordNotification",
    input: {
      recordName: ME,
      item: {
        address,
        description: expect.any(String),
        markers: ["private"],
      },
    },
  },
  {
    procedure: "subscribeToNotification",
    input: {
      recordName: ME,
      address,
      pushSubscription: {
        endpoint,
        expirationTime: null,
        keys: { p256dh: `p256dh-${endpoint}`, auth: `auth-${endpoint}` },
      },
    },
  },
  {
    procedure: "grantPermission",
    input: {
      recordName: ME,
      permission: {
        subjectType: "user",
        subjectId: NOTIFIER,
        resourceKind: "notification",
        resourceId: address,
        action: "send",
        expireTimeMs: null,
      },
    },
  },
];

const storedDevice = () => {
  const raw = localStorage.getItem(PUSH_DEVICE_STORAGE_KEY);
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
};

const storeDevice = (record: Record<string, unknown>) =>
  localStorage.setItem(PUSH_DEVICE_STORAGE_KEY, JSON.stringify(record));

describe("PushNotificationsManager", () => {
  let os: CasualOSManager;
  let userId: Signal<string | null>;
  let login: LoginManager;
  let sessionEnded: Signal<SessionEndedEvent | null>;
  let browser: ReturnType<typeof fakeBrowser>;
  let network: ReturnType<typeof fakeNetwork>;
  let clock: number;
  const created: PushNotificationsManager[] = [];

  const create = (
    overrides: Partial<CreatePushNotificationsManagerOptions> = {}
  ) => {
    browser.install();
    const push = createPushNotificationsManager({
      os,
      login,
      now: () => clock,
      serviceWorkerTimeoutMs: 20,
      ...overrides,
    });
    created.push(push);
    return push;
  };

  /** Creates the manager and runs the after-first-render step. */
  const start = (
    overrides: Partial<CreatePushNotificationsManagerOptions> = {}
  ) => {
    const push = create(overrides);
    push.hydrate();
    return push;
  };

  const settled = async (push: PushNotificationsManager) => {
    await vi.waitFor(() => {
      expect(push.status.value).not.toBe("checking");
      expect(push.isBusy.value).toBe(false);
    });
    return push.status.value;
  };

  /** A device that turned push on for `owner` earlier. */
  const pushWasOnFor = (
    owner: string,
    overrides: Record<string, unknown> = {}
  ) => {
    browser.state.permission = "granted";
    const subscription = browser.subscribed();
    storeDevice({
      userId: owner,
      endpoint: subscription.endpoint,
      notifierUserId: NOTIFIER,
      addresses: ADDRESSES,
      registeredAtMs: clock - 60_000,
      ...overrides,
    });
    return subscription;
  };

  beforeEach(() => {
    localStorage.clear();
    clock = START;
    os = CasualOSManager();
    os.sessionKey.value = SESSION_KEY;
    userId = signal<string | null>(ME);
    sessionEnded = signal(null);
    login = {
      userId,
      sessionEnded,
      login: vi.fn().mockResolvedValue(null),
      getPublicProfile: vi.fn(async () => ({ name: "Ada", pictureUrl: null })),
    } as unknown as LoginManager;
    browser = fakeBrowser();
    network = fakeNetwork();
  });

  afterEach(() => {
    for (const push of created.splice(0)) {
      push.dispose();
    }
    delete (navigator as { serviceWorker?: unknown }).serviceWorker;
    for (const key of ["userAgent", "maxTouchPoints", "standalone"]) {
      delete (navigator as unknown as Record<string, unknown>)[key];
    }
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe("status", () => {
    it("is checking, and touches nothing, until hydrated", async () => {
      const push = create();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(push.status.value).toBe("checking");
      expect(network.calls).toEqual([]);
      expect(browser.pushManager.getSubscription).not.toHaveBeenCalled();
    });

    it("is unsupported in a browser without service workers", async () => {
      browser.install = () => {};
      const push = start();

      await expect(settled(push)).resolves.toBe("unsupported");
    });

    it("is unsupported where no service worker is ever registered, without waiting forever", async () => {
      browser.state.registered = false;
      const push = start();

      await expect(settled(push)).resolves.toBe("unsupported");
    });

    it("notices a worker that registers after it stopped waiting, as on a slow first visit", async () => {
      let workerReady!: () => void;
      Object.assign(browser.container, {
        ready: new Promise<void>((resolve) => {
          workerReady = resolve;
        }),
      });
      browser.state.registered = false;
      const push = start();
      await expect(settled(push)).resolves.toBe("unsupported");

      browser.state.registered = true;
      workerReady();

      await vi.waitFor(() => expect(push.status.value).toBe("off"));
    });

    it("offers push only once a worker that's still installing is active", async () => {
      let workerReady!: () => void;
      Object.assign(browser.container, {
        ready: new Promise((resolve) => {
          workerReady = () => resolve(browser.registration);
        }),
      });
      browser.state.installing = true;
      const push = start({ serviceWorkerTimeoutMs: 10_000 });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(push.status.value).toBe("checking");

      browser.state.installing = false;
      workerReady();

      await expect(settled(push)).resolves.toBe("off");
    });

    it("is unsupported on a branch preview, even where alpha's worker covers it", async () => {
      const address = window.location.href;
      window.history.replaceState(null, "", "/b/some-branch/abc123");
      try {
        pushWasOnFor(ME);
        const push = start();

        await expect(settled(push)).resolves.toBe("unsupported");
        expect(storedDevice()).toMatchObject({ userId: ME });
      } finally {
        window.history.replaceState(null, "", address);
      }
    });

    it("is unsupported in a browser without the push APIs", async () => {
      browser.state.hasPushApis = false;
      const push = start();

      await expect(settled(push)).resolves.toBe("unsupported");
    });

    describe("on an iPhone or iPad", () => {
      const onAppleMobile = (userAgent: string, touchPoints = 5) => {
        Object.defineProperty(navigator, "userAgent", {
          value: userAgent,
          configurable: true,
        });
        Object.defineProperty(navigator, "maxTouchPoints", {
          value: touchPoints,
          configurable: true,
        });
      };

      it("asks for the Home Screen app in Safari, where push is hidden", async () => {
        onAppleMobile(
          "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"
        );
        browser.state.hasPushApis = false;
        const push = start();

        await expect(settled(push)).resolves.toBe("needs-install");
      });

      it("recognises an iPad that presents itself as a Mac", async () => {
        onAppleMobile(
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15"
        );
        browser.state.hasPushApis = false;
        const push = start();

        await expect(settled(push)).resolves.toBe("needs-install");
      });

      it("offers push in the Home Screen app", async () => {
        onAppleMobile(
          "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15"
        );
        Object.defineProperty(navigator, "standalone", {
          value: true,
          configurable: true,
        });
        const push = start();

        await expect(settled(push)).resolves.toBe("off");
      });

      it("offers nothing when the server has no push relay", async () => {
        onAppleMobile(
          "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15"
        );
        browser.state.hasPushApis = false;
        network.config = { push: null };
        const push = start();

        await expect(settled(push)).resolves.toBe("unconfigured");
      });
    });

    it("is unconfigured when the server has no push relay", async () => {
      network.config = { push: null };
      const push = start();

      await expect(settled(push)).resolves.toBe("unconfigured");
    });

    describe("when the relay's config can't be read", () => {
      it.each(["http", "offline", "malformed"] as const)(
        "keeps checking, rather than say push is off on the server (%s)",
        async (failure) => {
          const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
          if (failure === "malformed") {
            network.config = { push: { notifierUserId: 5 } };
          } else {
            network.configFailure = failure;
          }
          const push = start();

          await vi.waitFor(() =>
            expect(warn).toHaveBeenCalledWith(
              "Could not read the push notification config:",
              expect.anything()
            )
          );
          await new Promise((resolve) => setTimeout(resolve, 0));
          expect(push.status.value).toBe("checking");
        }
      );

      it("reads it again when the app comes back into view, and offers push once it can", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => {});
        const page = stubPageVisibility();
        try {
          network.configFailure = "offline";
          const push = start();
          await vi.waitFor(() => expect(network.configReads).toBe(1));

          network.configFailure = null;
          clock += 30_000;
          page.leaveAndReturn();

          await vi.waitFor(() => expect(push.status.value).toBe("off"));
          expect(network.configReads).toBe(2);
        } finally {
          page.restore();
        }
      });

      it("reads it again at most every 30 seconds", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => {});
        const page = stubPageVisibility();
        try {
          network.configFailure = "offline";
          const push = start();
          await vi.waitFor(() => expect(network.configReads).toBe(1));
          await new Promise((resolve) => setTimeout(resolve, 0));

          clock += 29_000;
          page.leaveAndReturn();
          await new Promise((resolve) => setTimeout(resolve, 0));
          expect(network.configReads).toBe(1);

          clock += 1_000;
          page.leaveAndReturn();
          await vi.waitFor(() => expect(network.configReads).toBe(2));
          expect(push.status.value).toBe("checking");
        } finally {
          page.restore();
        }
      });
    });

    it("is signed-out with nobody signed in", async () => {
      userId.value = null;
      const push = start();

      await expect(settled(push)).resolves.toBe("signed-out");
    });

    it("is denied when notifications are blocked for the site", async () => {
      browser.state.permission = "denied";
      const push = start();

      await expect(settled(push)).resolves.toBe("denied");
    });

    it("is off for a signed-in user who hasn't turned it on here", async () => {
      const push = start();

      await expect(settled(push)).resolves.toBe("off");
    });

    it("is on when this browser's subscription was set up for the signed-in user", async () => {
      pushWasOnFor(ME);
      const push = start();

      await expect(settled(push)).resolves.toBe("on");
      expect(browser.state.ended).toEqual([]);
    });

    it("is off once the browser has dropped the subscription", async () => {
      pushWasOnFor(ME);
      browser.state.subscription = null;
      const push = start();

      await expect(settled(push)).resolves.toBe("off");
      expect(storedDevice()).toBeNull();
    });

    it("notices blocked notifications on coming back to the app", async () => {
      const page = stubPageVisibility();
      try {
        pushWasOnFor(ME);
        const push = start();
        await expect(settled(push)).resolves.toBe("on");

        // Blocked in the browser's site settings, which also ends the
        // subscription.
        page.set("hidden");
        browser.state.permission = "denied";
        browser.state.subscription = null;
        page.set("visible");

        await vi.waitFor(() => expect(push.status.value).toBe("denied"));
        expect(storedDevice()).toBeNull();
      } finally {
        page.restore();
      }
    });
  });

  describe("when the browser can't say whether it has a subscription", () => {
    it("changes nothing, and stays on", async () => {
      const page = stubPageVisibility();
      try {
        const subscription = pushWasOnFor(ME);
        const push = start();
        await expect(settled(push)).resolves.toBe("on");
        const before = storedDevice();
        const checks = browser.pushManager.getSubscription.mock.calls.length;
        browser.pushManager.getSubscription.mockRejectedValueOnce(
          new DOMException("Internal error", "AbortError")
        );

        page.leaveAndReturn();
        await vi.waitFor(() =>
          expect(browser.pushManager.getSubscription).toHaveBeenCalledTimes(
            checks + 1
          )
        );
        await new Promise((resolve) => setTimeout(resolve, 0));
        page.leaveAndReturn();
        await vi.waitFor(() =>
          expect(browser.pushManager.getSubscription).toHaveBeenCalledTimes(
            checks + 2
          )
        );
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(push.status.value).toBe("on");
        expect(storedDevice()).toEqual(before);
        expect(subscription.unsubscribe).not.toHaveBeenCalled();
      } finally {
        page.restore();
      }
    });
  });

  describe("enable()", () => {
    it("subscribes this browser and sets up a private notification per kind of push, which only the notifier can send to", async () => {
      const push = start();
      await settled(push);

      await push.enable();

      expect(push.status.value).toBe("on");
      expect(push.error.value).toBeNull();
      expect(browser.requestPermission).toHaveBeenCalledTimes(1);
      expect(browser.state.subscribeOptions).toEqual([
        {
          userVisibleOnly: true,
          applicationServerKey: applicationServerKeyBytes(VAPID_KEY),
        },
      ]);
      const endpoint = browser.state.subscription!.endpoint;
      expect(network.calls).toEqual([
        { procedure: "getNotificationsApplicationServerKey" },
        ...ADDRESSES.flatMap((address) => setUpCalls(address, endpoint)),
      ]);
      expect(storedDevice()).toEqual({
        userId: ME,
        endpoint,
        notifierUserId: NOTIFIER,
        addresses: ADDRESSES,
        registeredAtMs: START,
      });
    });

    it("converts CasualOS's URL-safe VAPID key to the bytes it encodes", () => {
      const bytes = applicationServerKeyBytes(VAPID_KEY);

      expect(bytes).toHaveLength(65);
      // An uncompressed P-256 point starts with 0x04.
      expect(bytes[0]).toBe(4);
      expect(
        btoa(String.fromCharCode(...bytes))
          .replace(/\+/g, "-")
          .replace(/\//g, "_")
          .replace(/=+$/, "")
      ).toBe(VAPID_KEY);
    });

    it("replaces a subscription this browser already had, which may belong to another account", async () => {
      const leftover = browser.subscribed();
      const push = start();
      await settled(push);

      await push.enable();

      expect(leftover.unsubscribe).toHaveBeenCalled();
      const registered = network.calls.find(
        (c) => c.procedure === "subscribeToNotification"
      )!.input.pushSubscription as { endpoint: string };
      expect(registered.endpoint).not.toBe(leftover.endpoint);
      expect(registered.endpoint).toBe(browser.state.subscription!.endpoint);
      expect(push.status.value).toBe("on");
    });

    it("stops, rather than link the previous subscription to this account, when the browser won't end it", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      browser.state.refuseUnsubscribe = true;
      const leftover = browser.subscribed();
      const push = start();
      await settled(push);

      await push.enable();

      expect(push.status.value).toBe("off");
      expect(push.error.value).toBe("failed");
      expect(browser.pushManager.subscribe).not.toHaveBeenCalled();
      expect(network.procedures()).not.toContain("subscribeToNotification");
      expect(browser.state.subscription).toBe(leftover);
      expect(storedDevice()).toBeNull();
      expect(warn).toHaveBeenCalledWith(
        expect.any(String),
        "the browser kept the previous subscription"
      );
    });

    it("stays off when the person blocks notifications at the prompt", async () => {
      browser.state.answer = "denied";
      const push = start();
      await settled(push);

      await push.enable();

      expect(push.status.value).toBe("denied");
      expect(push.error.value).toBeNull();
      expect(browser.pushManager.subscribe).not.toHaveBeenCalled();
      expect(network.calls).toEqual([]);
    });

    it("says the prompt was dismissed when it was closed without an answer", async () => {
      browser.state.answer = "default";
      const push = start();
      await settled(push);

      await push.enable();

      expect(push.status.value).toBe("off");
      expect(push.error.value).toBe("dismissed");
      expect(network.calls).toEqual([]);
    });

    it("stops offering push when CasualOS can't send it", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      network.answers.getNotificationsApplicationServerKey = () => ({
        success: false,
        errorCode: "not_supported",
      });
      const push = start();
      await settled(push);

      await push.enable();

      expect(push.status.value).toBe("unconfigured");
      expect(push.error.value).toBe("unavailable");
      expect(browser.pushManager.subscribe).not.toHaveBeenCalled();
    });

    it.each([
      "recordNotification",
      "subscribeToNotification",
      "grantPermission",
    ])(
      "doesn't claim to be on when %s fails for any kind of push, and ends the half-made subscription",
      async (failing) => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const lastKind = ADDRESSES.at(-1);
        network.answers[failing] = (input) =>
          JSON.stringify(input).includes(`"${lastKind}"`)
            ? { success: false, errorCode: "server_error" }
            : { success: true };
        const push = start();
        await settled(push);

        await push.enable();

        expect(push.status.value).toBe("off");
        expect(push.error.value).toBe("failed");
        expect(browser.state.subscription).toBeNull();
        expect(browser.state.ended).toHaveLength(1);
        expect(storedDevice()).toBeNull();
        expect(warn).toHaveBeenCalledWith(
          expect.any(String),
          `${failing} (${lastKind}): server_error`
        );
      }
    );

    it("reports a failure when CasualOS can't be reached", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      network.answers.subscribeToNotification = () => {
        throw new Error("unreachable");
      };
      const push = start();
      await settled(push);

      await push.enable();

      expect(push.status.value).toBe("off");
      expect(push.error.value).toBe("failed");
      expect(browser.state.subscription).toBeNull();
    });

    it("reports a failure when the browser won't subscribe", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      browser.state.subscribeError = new DOMException(
        "Registration failed - push service error",
        "AbortError"
      );
      const push = start();
      await settled(push);

      await push.enable();

      expect(push.status.value).toBe("off");
      expect(push.error.value).toBe("failed");
      expect(network.procedures()).not.toContain("recordNotification");
    });

    it("drops a failure to turn on once another tab has turned it on", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      browser.state.subscribeError = new DOMException(
        "Registration failed - push service error",
        "AbortError"
      );
      const push = start();
      await settled(push);
      await push.enable();
      expect(push.error.value).toBe("failed");

      // Another tab on this device turned push on.
      const subscription = browser.subscribed();
      storeDevice({
        userId: ME,
        endpoint: subscription.endpoint,
        notifierUserId: NOTIFIER,
        addresses: ADDRESSES,
        registeredAtMs: clock,
      });
      window.dispatchEvent(
        new StorageEvent("storage", { key: PUSH_DEVICE_STORAGE_KEY })
      );

      await vi.waitFor(() => expect(push.status.value).toBe("on"));
      // The card now offers "Turn off"; "couldn't turn on" no longer applies,
      // and shown there it would read as a failure to turn off.
      expect(push.error.value).toBeNull();
    });

    it("stays off, and says so, when the browser can't save whose it is", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const push = start();
      await settled(push);
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new DOMException("Full", "QuotaExceededError");
      });

      await push.enable();

      expect(push.status.value).toBe("off");
      expect(push.error.value).toBe("failed");
      expect(browser.state.subscription).toBeNull();
    });

    it("can be tried again after a failure", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      network.answers.grantPermission = () => ({
        success: false,
        errorCode: "server_error",
      });
      const push = start();
      await settled(push);
      await push.enable();

      network.answers.grantPermission = () => ({ success: true });
      await push.enable();

      expect(push.status.value).toBe("on");
      expect(push.error.value).toBeNull();
    });

    it("doesn't finish for an account that signed out partway", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      network.answers.subscribeToNotification = () => {
        userId.value = OTHER_USER;
        return { success: true, subscriptionId: "s-1" };
      };
      const push = start();
      await settled(push);

      await push.enable();

      expect(network.procedures()).not.toContain("grantPermission");
      expect(browser.state.subscription).toBeNull();
      expect(storedDevice()).toBeNull();
      await expect(settled(push)).resolves.toBe("off");
      expect(push.error.value).toBeNull();
    });

    it("shows that it's working while it runs", async () => {
      let answerKey!: () => void;
      const keyAnswered = new Promise<void>((resolve) => (answerKey = resolve));
      const realFetch = globalThis.fetch;
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          if (String(input) === CASUALOS) {
            await keyAnswered;
          }
          return realFetch(input, init);
        })
      );
      const push = start();
      await settled(push);

      const enabling = push.enable();
      expect(push.isBusy.value).toBe(true);
      answerKey();
      await enabling;

      expect(push.isBusy.value).toBe(false);
      expect(push.status.value).toBe("on");
    });
  });

  describe("disable()", () => {
    it("ends this browser's subscription and nothing else", async () => {
      const subscription = pushWasOnFor(ME);
      const push = start();
      await expect(settled(push)).resolves.toBe("on");

      await push.disable();

      expect(push.status.value).toBe("off");
      expect(subscription.unsubscribe).toHaveBeenCalled();
      expect(storedDevice()).toBeNull();
      // Unsubscribing the account from its notifications, or taking the notifier's
      // permission away, would end push on the account's other devices too.
      expect(network.calls).toEqual([]);
    });

    it("can be turned on again afterwards", async () => {
      // CasualOS keeps the notifier's permission and refuses a second copy.
      const granted = new Set<string>();
      network.answers.grantPermission = (input) => {
        const permission = JSON.stringify(input);
        if (granted.has(permission)) {
          return { success: false, errorCode: "permission_already_exists" };
        }
        granted.add(permission);
        return { success: true };
      };
      const push = start();
      await settled(push);
      await push.enable();
      expect(push.status.value).toBe("on");
      await push.disable();
      expect(push.status.value).toBe("off");

      await push.enable();

      expect(push.error.value).toBeNull();
      expect(push.status.value).toBe("on");
    });

    it("stays on, and says so, when the browser won't let go of the subscription", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      pushWasOnFor(ME);
      const push = start();
      await settled(push);
      browser.state.refuseUnsubscribe = true;

      await push.disable();

      expect(push.status.value).toBe("on");
      expect(push.error.value).toBe("failed");
    });
  });

  describe("following the account", () => {
    it("ends the subscription when its account signs out", async () => {
      const subscription = pushWasOnFor(ME);
      const push = start();
      await expect(settled(push)).resolves.toBe("on");

      userId.value = null;

      await vi.waitFor(() =>
        expect(subscription.unsubscribe).toHaveBeenCalled()
      );
      expect(push.status.value).toBe("signed-out");
      expect(storedDevice()).toBeNull();
    });

    it("ends the previous account's subscription when another signs in", async () => {
      const subscription = pushWasOnFor(ME);
      const push = start();
      await settled(push);

      userId.value = OTHER_USER;

      await vi.waitFor(() =>
        expect(subscription.unsubscribe).toHaveBeenCalled()
      );
      await expect(settled(push)).resolves.toBe("off");
      expect(storedDevice()).toBeNull();
    });

    it("ends a subscription left by another account before the app opened", async () => {
      const subscription = pushWasOnFor(OTHER_USER);
      const push = start();

      await expect(settled(push)).resolves.toBe("off");
      expect(subscription.unsubscribe).toHaveBeenCalled();
      expect(storedDevice()).toBeNull();
    });

    it("ends a subscription it can't tell the owner of, when signed out", async () => {
      userId.value = null;
      browser.state.permission = "granted";
      const subscription = browser.subscribed();
      const push = start();

      await expect(settled(push)).resolves.toBe("signed-out");
      expect(subscription.unsubscribe).toHaveBeenCalled();
    });

    it("keeps working when ending the old subscription fails", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      browser.state.refuseUnsubscribe = true;
      pushWasOnFor(OTHER_USER);
      const push = start();

      await expect(settled(push)).resolves.toBe("off");
      expect(storedDevice()).toBeNull();
    });
  });

  describe("a session that ended by itself", () => {
    let sessionsEnded = 0;
    const endSession = (reason: SessionEndedEvent["reason"] = "signed_out") => {
      userId.value = null;
      sessionEnded.value = { reason, id: ++sessionsEnded };
    };
    const ended = (subscription: FakeSubscription) =>
      vi.waitFor(() => {
        expect(subscription.unsubscribe).toHaveBeenCalled();
        expect(storedDevice()).toBeNull();
      });
    const nothingMoreHappens = () =>
      new Promise((resolve) => setTimeout(resolve, 20));

    it("ends push, and turns it on again when the same person signs back in", async () => {
      const subscription = pushWasOnFor(ME);
      const push = start();
      await expect(settled(push)).resolves.toBe("on");

      endSession();
      await ended(subscription);
      expect(browser.state.subscription).toBeNull();

      userId.value = ME;
      await vi.waitFor(() => expect(push.status.value).toBe("on"));
      expect(storedDevice()).toMatchObject({ userId: ME });
      expect(browser.requestPermission).not.toHaveBeenCalled();
    });

    it("turns it on again after a reload in between", async () => {
      const subscription = pushWasOnFor(ME);
      const before = start();
      await settled(before);
      endSession();
      await ended(subscription);
      before.dispose();

      sessionEnded.value = null;
      userId.value = ME;
      const push = start();

      await vi.waitFor(() => expect(push.status.value).toBe("on"));
    });

    it("leaves it off when they had signed out themselves, even after an earlier session ended", async () => {
      const first = pushWasOnFor(ME);
      const push = start();
      await settled(push);
      endSession();
      await ended(first);
      userId.value = ME;
      await vi.waitFor(() => expect(push.status.value).toBe("on"));
      const second = browser.state.subscription!;

      userId.value = null;
      await ended(second);
      userId.value = ME;
      await nothingMoreHappens();

      expect(push.status.value).toBe("off");
      expect(browser.state.subscription).toBeNull();
    });

    it("gives nothing to someone else who signs in, nor to the first person after them", async () => {
      const subscription = pushWasOnFor(ME);
      const push = start();
      await settled(push);
      endSession();
      await ended(subscription);

      for (const next of [OTHER_USER, null, ME]) {
        userId.value = next;
        await nothingMoreHappens();
        expect(push.status.value).not.toBe("on");
        expect(browser.state.subscription).toBeNull();
      }
    });

    it("leaves it off after an account was suspended", async () => {
      const subscription = pushWasOnFor(ME);
      const push = start();
      await settled(push);
      endSession("account_suspended");
      await ended(subscription);

      userId.value = ME;
      await nothingMoreHappens();

      expect(push.status.value).toBe("off");
    });

    it("turns it on again when another tab, which didn't notice why, cleans up first", async () => {
      const subscription = pushWasOnFor(ME);
      const otherTab = start({
        login: { ...login, sessionEnded: signal(null) } as LoginManager,
      });
      await settled(otherTab);
      browser.state.installing = true;
      let workerReady!: () => void;
      Object.assign(browser.container, {
        ready: new Promise((resolve) => {
          workerReady = () => resolve(browser.registration);
        }),
      });
      const loadingTab = start({ serviceWorkerTimeoutMs: 10_000 });

      endSession();
      await ended(subscription);
      browser.state.installing = false;
      workerReady();
      await settled(loadingTab);
      userId.value = ME;

      await vi.waitFor(() => expect(loadingTab.status.value).toBe("on"));
      expect(storedDevice()).toMatchObject({ userId: ME });
    });

    it("tries again at the next check when turning it on fails, without an error on the card", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const page = stubPageVisibility();
      try {
        const subscription = pushWasOnFor(ME);
        const push = start();
        await settled(push);
        endSession();
        await ended(subscription);
        browser.state.subscribeError = new Error("push service unreachable");
        userId.value = ME;
        await vi.waitFor(() =>
          expect(browser.pushManager.subscribe).toHaveBeenCalled()
        );
        await nothingMoreHappens();
        expect(push.status.value).toBe("off");
        expect(push.error.value).toBeNull();

        browser.state.subscribeError = null;
        page.leaveAndReturn();

        await vi.waitFor(() => expect(push.status.value).toBe("on"));
      } finally {
        page.restore();
      }
    });
  });

  describe("keeping CasualOS up to date", () => {
    it("registers this browser again once a day", async () => {
      const subscription = pushWasOnFor(ME, { registeredAtMs: START - DAY_MS });
      const push = start();

      await expect(settled(push)).resolves.toBe("on");
      await vi.waitFor(() =>
        expect(network.calls).toEqual([
          {
            procedure: "registerPushSubscription",
            input: { pushSubscription: subscription.toJSON() },
          },
        ])
      );
      expect(storedDevice()).toMatchObject({ registeredAtMs: START });
    });

    it("doesn't register again within the day", async () => {
      pushWasOnFor(ME, { registeredAtMs: START - DAY_MS + 60_000 });
      const push = start();

      await expect(settled(push)).resolves.toBe("on");
      expect(network.calls).toEqual([]);
    });

    it("stays on, and tries again next time, when registering fails", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      network.answers.registerPushSubscription = () => ({
        success: false,
        errorCode: "server_error",
      });
      pushWasOnFor(ME, { registeredAtMs: START - 2 * DAY_MS });
      const push = start();

      await expect(settled(push)).resolves.toBe("on");
      expect(storedDevice()).toMatchObject({
        registeredAtMs: START - 2 * DAY_MS,
      });
    });

    it("registers a subscription the browser renewed", async () => {
      pushWasOnFor(ME, { endpoint: "https://push.example/old" });
      const push = start();

      await expect(settled(push)).resolves.toBe("on");
      expect(network.procedures()).toEqual(["registerPushSubscription"]);
      expect(storedDevice()).toMatchObject({
        endpoint: browser.state.subscription!.endpoint,
      });
    });

    it("sets up a kind of push added since it was turned on, and only that", async () => {
      const { endpoint } = pushWasOnFor(ME, { addresses: ["friends"] });
      const push = start();

      await expect(settled(push)).resolves.toBe("on");
      expect(network.calls).toEqual(setUpCalls("session-invites", endpoint));
      expect(storedDevice()).toMatchObject({ addresses: ADDRESSES });
    });

    it("sets up every kind again when the server's notifier changes", async () => {
      const { endpoint } = pushWasOnFor(ME, { notifierUserId: "old-notifier" });
      const push = start();

      await expect(settled(push)).resolves.toBe("on");
      expect(network.calls).toEqual(
        ADDRESSES.flatMap((address) => setUpCalls(address, endpoint))
      );
      expect(storedDevice()).toMatchObject({
        notifierUserId: NOTIFIER,
        addresses: ADDRESSES,
      });
    });

    it("tries a kind it couldn't set up again at the next check", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      pushWasOnFor(ME, { addresses: ["friends"] });
      network.answers.grantPermission = () => ({
        success: false,
        errorCode: "server_error",
      });
      await expect(settled(start())).resolves.toBe("on");
      expect(storedDevice()).toMatchObject({ addresses: ["friends"] });

      network.answers.grantPermission = () => ({ success: true });
      start();
      await vi.waitFor(() =>
        expect(storedDevice()).toMatchObject({ addresses: ADDRESSES })
      );
    });

    it("stops for an account that signs out while re-registering, rather than carry on as the next one", async () => {
      const subscription = pushWasOnFor(ME, {
        registeredAtMs: START - DAY_MS,
        notifierUserId: "old-notifier",
      });
      network.answers.registerPushSubscription = () => {
        userId.value = OTHER_USER;
        return { success: true };
      };
      const push = start();

      await vi.waitFor(() =>
        expect(subscription.unsubscribe).toHaveBeenCalled()
      );
      await expect(settled(push)).resolves.toBe("off");
      // Granting would have asked CasualOS, with the new account's session,
      // to change the previous account's permissions.
      expect(network.procedures()).toEqual(["registerPushSubscription"]);
      expect(storedDevice()).toBeNull();
    });
  });

  describe("pushes arriving while the app is open", () => {
    it("are passed on, and other worker messages aren't", async () => {
      const onPushReceived = vi.fn();
      const push = start({ onPushReceived });
      await settled(push);

      browser.container.dispatchEvent(
        new MessageEvent("message", { data: { type: "something-else" } })
      );
      browser.container.dispatchEvent(
        new MessageEvent("message", {
          data: { type: "sb-push-received", tag: "friend-request" },
        })
      );

      expect(onPushReceived).toHaveBeenCalledTimes(1);
    });

    it("stop being passed on once disposed", async () => {
      const onPushReceived = vi.fn();
      const push = start({ onPushReceived });
      await settled(push);

      push.dispose();
      browser.container.dispatchEvent(
        new MessageEvent("message", { data: { type: "sb-push-received" } })
      );

      expect(onPushReceived).not.toHaveBeenCalled();
    });
  });

  describe("a push tapped while the app is open", () => {
    /** What the worker sends: the question, and a port for the answer. */
    const askToOpen = () => {
      const answers: unknown[] = [];
      const port = { postMessage: vi.fn((answer) => answers.push(answer)) };
      browser.container.dispatchEvent(
        Object.assign(new Event("message"), {
          data: { type: "sb-open-notifications" },
          ports: [port],
        })
      );
      return answers;
    };

    it("opens the list here and tells the worker, so it doesn't reload the window", async () => {
      const onOpenRequested = vi.fn(() => true);
      const push = start({ onOpenRequested });
      await settled(push);

      const answers = askToOpen();

      expect(onOpenRequested).toHaveBeenCalledTimes(1);
      expect(answers).toEqual([{ opened: true }]);
    });

    it("doesn't answer when there's nothing to open the list with, so the worker reloads the window", async () => {
      const push = start();
      await settled(push);

      expect(askToOpen()).toEqual([]);
    });

    it("says so when this window can't show the list", async () => {
      const push = start({ onOpenRequested: () => false });
      await settled(push);

      expect(askToOpen()).toEqual([{ opened: false }]);
    });

    it("doesn't answer once disposed", async () => {
      const onOpenRequested = vi.fn(() => true);
      const push = start({ onOpenRequested });
      await settled(push);

      push.dispose();

      expect(askToOpen()).toEqual([]);
      expect(onOpenRequested).not.toHaveBeenCalled();
    });
  });

  describe("in the iOS and Android apps", () => {
    const startInApp = (
      overrides: Partial<CreatePushNotificationsManagerOptions> = {}
    ) => start({ publicOrigin: WEBSITE, ...overrides });

    // Android's web view has the service worker API but the app registers no
    // worker, so waiting for one would only delay the answer.
    it("is unsupported straight away, without waiting for a service worker", async () => {
      browser.state.registered = false;
      const push = startInApp({ serviceWorkerTimeoutMs: 60_000 });

      await expect(settled(push)).resolves.toBe("unsupported");
    });

    // The app's own origin (`capacitor://localhost`, `https://localhost`)
    // only exists on the phone.
    it("asks the relay on the website for a friend request push", async () => {
      const push = startInApp();

      await push.notifyFriendRequestSent("sp-42");

      expect(network.relayRequests.map((request) => request.url)).toEqual([
        `${WEBSITE}/api/notifications/config`,
        `${WEBSITE}/api/notifications/friend-request`,
      ]);
      expect(network.relayPosts).toEqual([
        {
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${SESSION_KEY}`,
          },
          body: { requestId: "sp-42" },
        },
      ]);
    });

    it("asks without keepalive, which browsers have refused on a cross-origin call", async () => {
      const push = startInApp();

      await push.notifyFriendRequestSent("sp-42");

      expect(network.relayRequests.at(-1)?.keepalive).toBe(false);
    });
  });

  describe("notifyFriendRequestSent()", () => {
    it("asks the relay to push the request, as the signed-in user", async () => {
      const push = start();

      await push.notifyFriendRequestSent("sp-42");

      expect(network.relayPosts).toEqual([
        {
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${SESSION_KEY}`,
          },
          body: { requestId: "sp-42" },
        },
      ]);
    });

    // On the website the call stays same-origin, so `keepalive` can see it
    // through someone closing the page right after sending.
    it("asks on the website's own origin, surviving the page closing", async () => {
      const push = start();

      await push.notifyFriendRequestSent("sp-42");

      expect(network.relayRequests.at(-1)).toEqual({
        url: "/api/notifications/friend-request",
        keepalive: true,
      });
    });

    it("works in a browser that can't receive pushes itself", async () => {
      browser.install = () => {};
      const push = start();
      await expect(settled(push)).resolves.toBe("unsupported");

      await push.notifyFriendRequestSent("sp-42");

      expect(network.relayPosts).toHaveLength(1);
    });

    it("asks nothing when the server has no push relay", async () => {
      network.config = { push: null };
      const push = start();

      await push.notifyFriendRequestSent("sp-42");

      expect(network.relayPosts).toEqual([]);
    });

    it("still asks when the relay's config couldn't be read", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      network.configFailure = "offline";
      const push = start();

      await push.notifyFriendRequestSent("sp-42");

      expect(network.relayPosts).toHaveLength(1);
    });

    it("asks nothing while signed out", async () => {
      os.sessionKey.value = null;
      const push = start();

      await push.notifyFriendRequestSent("sp-42");

      expect(network.relayPosts).toEqual([]);
    });

    it("logs, and doesn't throw, when the relay refuses", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      network.relayAnswer = () =>
        Response.json({ error: "rate_limited" }, { status: 429 });
      const push = start();

      await expect(push.notifyFriendRequestSent("sp-42")).resolves.toBe(
        undefined
      );
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("429"));
    });

    it("logs, and doesn't throw, when the relay can't be reached", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      network.relayAnswer = () => {
        throw new TypeError("Failed to fetch");
      };
      const push = start();

      await expect(push.notifyFriendRequestSent("sp-42")).resolves.toBe(
        undefined
      );
      expect(warn).toHaveBeenCalled();
    });

    it("is asked for each new friend request sent", async () => {
      const push = start();
      fakeSharedPermissions(os, () => userId.peek());
      const friends = createFriendsManager(os, login, {
        onRequestSent: (requestId) =>
          void push.notifyFriendRequestSent(requestId),
      });

      try {
        const result = await friends.sendRequest({ userId: OTHER_USER });

        await vi.waitFor(() =>
          expect(network.relayPosts).toEqual([
            expect.objectContaining({
              body: {
                requestId: result.status === "sent" ? result.requestId : "",
              },
            }),
          ])
        );
      } finally {
        friends.dispose();
      }
    });
  });
});
