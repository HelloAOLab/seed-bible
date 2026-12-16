import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import {
  CustomizationLiveSetupView,
  CustomizationLiveView,
} from "@packages/seed-bible/seed-bible/components/CustomizationEditPane/CustomizationLiveView";
import {
  createCustomizationsManager,
  type SeedBibleCustomization,
} from "@packages/seed-bible/seed-bible/managers/CustomizationsManager";
import {
  createBrandingLiveSessionsManager,
  type BrandingLiveSession,
} from "@packages/seed-bible/seed-bible/managers/BrandingLiveSessionsManager";
import { createCustomizationVariantSelectionsManager } from "@packages/seed-bible/seed-bible/managers/CustomizationVariantSelectionsManager";
import { createCustomizationExtensionPreferencesManager } from "@packages/seed-bible/seed-bible/managers/CustomizationExtensionPreferencesManager";
import { CasualOSManager } from "@packages/seed-bible/seed-bible/managers/OsManager";
import { createNavigationManager } from "@packages/seed-bible/seed-bible/managers/NavigationManager";
import type { LoginManager } from "@packages/seed-bible/seed-bible/managers/LoginManager";
import type { SettingsManager } from "@packages/seed-bible/seed-bible/managers/SettingsManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import { createTheme } from "@packages/seed-bible/seed-bible/managers/ThemeManager";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});

function makeCustomization(
  overrides: Partial<SeedBibleCustomization> = {}
): SeedBibleCustomization {
  return {
    id: "brand-1",
    name: "Grace Church",
    variants: [
      {
        id: "variant-1",
        name: "Light",
        baseTheme: "light",
        themes: {},
        highlightColors: {},
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    defaultVariantId: "variant-1",
    logoUrl: null,
    icons: {},
    createdAt: 1,
    updatedAt: 1,
    extensionSettings: {},
    extensionSettingDefaults: {},
    extensionSensitiveProxies: {},
    studioId: "studio-1",
    ...overrides,
  };
}

function makeSession(
  overrides: Partial<BrandingLiveSession> = {}
): BrandingLiveSession {
  return {
    sessionId: "session-a",
    customizationId: "brand-1",
    title: "Sunday service",
    streamUrl: null,
    startedAt: Date.now(),
    startedBy: "user-2",
    startedByName: "Bea",
    endedAt: null,
    ...overrides,
  };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

/**
 * The real customizations and live-session managers, signed in as `user-1`,
 * with CasualOS's records kept in memory: `records` maps a record name to its
 * data items by address.
 */
async function renderLive(options: {
  view: "live" | "setup";
  customization?: SeedBibleCustomization;
  sessions?: BrandingLiveSession[];
  listFails?: boolean;
  startFails?: boolean;
}) {
  const customization = options.customization ?? makeCustomization();
  const recordName = customization.studioId ?? "user-1";
  const records = new Map<string, Map<string, unknown>>();
  const liveItems = new Map<string, unknown>();
  for (const session of options.sessions ?? []) {
    liveItems.set(
      `liveSession/${session.customizationId}/${session.sessionId}`,
      session
    );
  }
  records.set(recordName, liveItems);

  const os = CasualOSManager();
  os.sessionKey.value = "vSK1.user-1-session";
  vi.spyOn(os, "listStudios").mockResolvedValue({
    success: true,
    studios: customization.studioId
      ? [
          {
            studioId: customization.studioId,
            role: "member",
            displayName: "",
          },
        ]
      : [],
  });
  vi.spyOn(os, "listAllDataByMarker").mockImplementation(async (record) => ({
    success: true,
    items:
      record === recordName
        ? [{ address: customization.id, data: customization }]
        : [],
  }));
  vi.spyOn(os, "getData").mockResolvedValue({
    success: false,
    errorCode: "data_not_found",
    errorMessage: "",
  });
  vi.spyOn(os, "listDataWithPrefix").mockImplementation(
    async (record, prefix) => {
      if (options.listFails) {
        throw new Error("network down");
      }
      return Array.from(records.get(record)?.entries() ?? [])
        .filter(([address]) => address.startsWith(prefix))
        .map(([address, data]) => ({ address, data }));
    }
  );
  const eraseData = vi
    .spyOn(os, "eraseData")
    .mockImplementation(async (record, address) => {
      records.get(record)?.delete(address);
      return { success: true } as never;
    });

  const login = {
    userId: signal("user-1"),
    authBot: signal(null),
    profile: signal(null),
    cachedProfile: signal(null),
    localConfig: signal({}),
  } as unknown as LoginManager;
  const settings = {
    settings: signal({ themeId: "light" }),
  } as unknown as SettingsManager;
  const customizations = createCustomizationsManager(
    os,
    login,
    createTheme(settings),
    createNavigationManager({ initialHref: "http://localhost/" }),
    createCustomizationVariantSelectionsManager(os, login),
    createCustomizationExtensionPreferencesManager(os, login)
  );
  await customizations.load();
  customizations.startEditing(customization.id);

  const toast = vi.fn();
  const joinSharedSession = vi.fn(async (id: string) => ({ id }));
  const startBrandingLiveSession = vi.fn(async () => {
    if (options.startFails) {
      throw new Error("couldn't connect");
    }
    return { id: "session-new" };
  });
  const showCustomizationEditorSection = vi.fn();
  const state = {
    customizations,
    brandingLiveSessions: createBrandingLiveSessionsManager(os, login),
    login,
    tabs: { tabs: signal([]) },
    showCustomizationEditorSection,
    app: {
      toast,
      joinSharedSession,
      startBrandingLiveSession,
      selectTab: vi.fn(),
    },
  } as unknown as SeedBibleState;

  /** What the editor did with the last "leave for" request: closed or stayed. */
  let left: Promise<boolean> | null = null;
  const leaveEditorFor = (run: () => Promise<boolean>) => {
    left = run();
  };

  const container = document.createElement("div");
  document.body.appendChild(container);
  act(() => {
    render(
      options.view === "live" ? (
        <CustomizationLiveView state={state} leaveEditorFor={leaveEditorFor} />
      ) : (
        <CustomizationLiveSetupView
          state={state}
          leaveEditorFor={leaveEditorFor}
        />
      ),
      container
    );
  });
  await settle();

  const buttonNamed = (name: string) =>
    Array.from(container.querySelectorAll("button")).find(
      (button) =>
        button.textContent?.includes(name) ||
        button.getAttribute("aria-label") === name
    );
  const inputLabeled = (label: string) => {
    const labelElement = Array.from(container.querySelectorAll("label")).find(
      (element) => element.textContent?.includes(label)
    )!;
    return container.querySelector<HTMLInputElement>(
      `#${labelElement.htmlFor}`
    )!;
  };
  const type = async (label: string, value: string) => {
    const input = inputLabeled(label);
    await act(async () => {
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const submit = async () => {
    await act(async () => {
      container
        .querySelector("form")!
        .dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true })
        );
    });
    await settle();
  };

  return {
    container,
    records,
    recordName,
    toast,
    eraseData,
    joinSharedSession,
    startBrandingLiveSession,
    showCustomizationEditorSection,
    leftEditor: () => left,
    buttonNamed,
    type,
    submit,
    cleanup: () => {
      render(null, container);
      container.remove();
    },
  };
}

describe("CustomizationLiveView", () => {
  let cleanup: (() => void) | undefined;

  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
  });

  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
    vi.restoreAllMocks();
  });

  it("lists the sessions running for the branding apart from past ones, with their stream links", async () => {
    const view = await renderLive({
      view: "live",
      sessions: [
        makeSession({
          sessionId: "session-live",
          title: "Sunday service",
          streamUrl: "https://youtube.com/live/abc",
        }),
        makeSession({
          sessionId: "session-old",
          title: "Last week",
          startedAt: Date.now() - 7 * 86_400_000,
          endedAt: Date.now() - 7 * 86_400_000 + 3_600_000,
        }),
        // Another branding's session in the same studio isn't this one's.
        makeSession({ sessionId: "session-x", customizationId: "brand-2" }),
      ],
    });
    cleanup = view.cleanup;

    const lists = view.container.querySelectorAll(".sb-cz-sessions-list");
    expect(lists).toHaveLength(2);
    const liveList = lists[0]!;
    const pastList = lists[1]!;
    expect(liveList.textContent).toContain("Sunday service");
    expect(liveList.textContent).toContain("Bea");
    expect(liveList.querySelector("a")?.getAttribute("href")).toBe(
      "https://youtube.com/live/abc"
    );
    expect(pastList.textContent).toContain("Last week");
    // Only a running session can be joined.
    expect(pastList.textContent).not.toContain("Join");
    expect(
      view.container.querySelectorAll(".sb-cz-sessions-session")
    ).toHaveLength(2);
  });

  it("says no sessions are running when the branding has none", async () => {
    const view = await renderLive({ view: "live" });
    cleanup = view.cleanup;

    expect(view.container.textContent).toContain("No sessions are running.");
  });

  it("explains a failed load instead of showing an empty list", async () => {
    const view = await renderLive({ view: "live", listFails: true });
    cleanup = view.cleanup;

    expect(view.container.querySelector("[role=alert]")?.textContent).toBe(
      "Couldn't load this Custom Branding's sessions."
    );
    expect(view.container.textContent).not.toContain(
      "No sessions are running."
    );
  });

  it("joins a running session and leaves the editor for it", async () => {
    const view = await renderLive({
      view: "live",
      sessions: [makeSession({ sessionId: "session-live" })],
    });
    cleanup = view.cleanup;

    await act(async () => {
      view.buttonNamed("Join")!.click();
    });
    expect(await view.leftEditor()).toBe(true);
    expect(view.joinSharedSession).toHaveBeenCalledWith("session-live");
  });

  it("stays in the editor and says so when joining fails", async () => {
    const view = await renderLive({
      view: "live",
      sessions: [makeSession({ sessionId: "session-live" })],
    });
    cleanup = view.cleanup;
    view.joinSharedSession.mockRejectedValueOnce(new Error("gone"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    await act(async () => {
      view.buttonNamed("Join")!.click();
    });
    expect(await view.leftEditor()).toBe(false);
    expect(view.toast).toHaveBeenCalledWith("Couldn't join the shared session");
  });

  it("takes a session off the list for every member", async () => {
    const view = await renderLive({
      view: "live",
      sessions: [makeSession({ sessionId: "session-old", title: "Old" })],
    });
    cleanup = view.cleanup;

    await act(async () => {
      view.buttonNamed("Remove Old from the list")!.click();
    });
    await settle();

    expect(view.container.textContent).toContain("No sessions are running.");
    expect(view.records.get(view.recordName)?.size).toBe(0);
  });

  it("keeps a personal branding's sessions in its owner's record", async () => {
    const view = await renderLive({
      view: "live",
      customization: makeCustomization({ studioId: undefined }),
      sessions: [makeSession({ title: "Just me" })],
    });
    cleanup = view.cleanup;

    expect(view.recordName).toBe("user-1");
    expect(view.container.textContent).toContain("Just me");
  });

  it("opens the setup page to start a session", async () => {
    const view = await renderLive({ view: "live" });
    cleanup = view.cleanup;

    await act(async () => {
      view.buttonNamed("Start a session")!.click();
    });
    expect(view.showCustomizationEditorSection).toHaveBeenCalledWith(
      "live-setup"
    );
  });
});

describe("CustomizationLiveSetupView", () => {
  let cleanup: (() => void) | undefined;

  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
  });

  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
    vi.restoreAllMocks();
  });

  it("starts the session with its title and stream link, then leaves the editor", async () => {
    const view = await renderLive({ view: "setup" });
    cleanup = view.cleanup;

    await view.type("Title", "  Sunday service  ");
    await view.type("Stream link", "youtube.com/live/abc");
    await view.submit();

    expect(await view.leftEditor()).toBe(true);
    expect(view.startBrandingLiveSession).toHaveBeenCalledWith(
      expect.objectContaining({ id: "brand-1" }),
      {
        title: "Sunday service",
        streamUrl: "https://youtube.com/live/abc",
      }
    );
  });

  it("starts a session without a stream link", async () => {
    const view = await renderLive({ view: "setup" });
    cleanup = view.cleanup;

    await view.type("Title", "Bible study");
    await view.submit();

    expect(view.startBrandingLiveSession).toHaveBeenCalledWith(
      expect.anything(),
      { title: "Bible study", streamUrl: null }
    );
  });

  it("asks for a title before starting", async () => {
    const view = await renderLive({ view: "setup" });
    cleanup = view.cleanup;

    await view.type("Title", "   ");
    await view.submit();

    expect(view.container.textContent).toContain("Give the session a title.");
    expect(view.startBrandingLiveSession).not.toHaveBeenCalled();
    expect(view.leftEditor()).toBeNull();
  });

  it("won't start with a stream link that isn't a website", async () => {
    const view = await renderLive({ view: "setup" });
    cleanup = view.cleanup;

    await view.type("Title", "Sunday service");
    await view.type("Stream link", "not a link");
    await view.submit();

    expect(view.container.textContent).toContain("Enter a link to a website");
    expect(view.startBrandingLiveSession).not.toHaveBeenCalled();
  });

  it("stays on the setup page and says so when the session can't start", async () => {
    const view = await renderLive({ view: "setup", startFails: true });
    cleanup = view.cleanup;
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    await view.type("Title", "Sunday service");
    await view.submit();

    expect(await view.leftEditor()).toBe(false);
    expect(view.toast).toHaveBeenCalledWith(
      "Couldn't start the session. Please try again."
    );
  });
});
