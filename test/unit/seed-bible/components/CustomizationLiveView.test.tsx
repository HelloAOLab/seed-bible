import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import {
  CustomizationLiveSetupView,
  CustomizationLiveView,
  editingLiveSession,
} from "@packages/seed-bible/seed-bible/components/CustomizationEditPane/CustomizationLiveView";
import {
  createCustomizationsManager,
  type SeedBibleCustomization,
} from "@packages/seed-bible/seed-bible/managers/CustomizationsManager";
import {
  BrandingLiveSessionsError,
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
import { createModalManager } from "@packages/seed-bible/seed-bible/managers/ModalManager";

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
  const sessionId = overrides.sessionId ?? "session-a";
  return {
    id: overrides.id ?? sessionId ?? "draft-a",
    customizationId: "brand-1",
    status: "live",
    sessionId,
    title: "Sunday service",
    description: null,
    streamUrl: null,
    thumbnailUrl: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    startedAt: Date.now(),
    startedBy: "user-2",
    startedByName: "Bea",
    endedAt: null,
    ...overrides,
  };
}

function makeDraft(
  overrides: Partial<BrandingLiveSession> = {}
): BrandingLiveSession {
  return makeSession({
    id: "draft-a",
    status: "draft",
    sessionId: null,
    title: "Easter service",
    startedAt: null,
    startedBy: null,
    startedByName: null,
    ...overrides,
  });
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
  /** Whether joining a session shows it (the app says why when not). */
  joinFails?: boolean;
  /** How saving a running session's changes fails, if it does. */
  updateFails?: "not_live" | "error";
  /** The draft or running session the setup page was opened on. */
  draft?: BrandingLiveSession;
  /**
   * Whether leaving the editor goes ahead, or is backed out of at its
   * unsaved-changes question.
   */
  backsOutOfLeaving?: boolean;
}) {
  const customization = options.customization ?? makeCustomization();
  const recordName = customization.studioId ?? "user-1";
  const records = new Map<string, Map<string, unknown>>();
  const liveItems = new Map<string, unknown>();
  for (const session of options.sessions ?? []) {
    liveItems.set(
      `liveSession/${session.customizationId}/${session.id}`,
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
  vi.spyOn(os, "getData").mockImplementation(async (record, address) =>
    records.get(record)?.has(address)
      ? ({ success: true, data: records.get(record)!.get(address) } as never)
      : ({
          success: false,
          errorCode: "data_not_found",
          errorMessage: "",
        } as never)
  );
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
  vi.spyOn(os, "recordData").mockImplementation(
    async (record, address, data) => {
      if (!records.has(record)) {
        records.set(record, new Map());
      }
      records.get(record)!.set(address, data);
      return { success: true } as never;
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
  const joinBrandingLiveSession = vi.fn(
    async (_id: string) => !options.joinFails
  );
  const startBrandingLiveSession = vi.fn(async () => {
    if (options.startFails) {
      throw new Error("couldn't connect");
    }
    return { id: "session-new" };
  });
  const updateBrandingLiveSession = vi.fn(async () => {
    if (options.updateFails === "not_live") {
      throw new BrandingLiveSessionsError("over", "not_live");
    }
    if (options.updateFails === "error") {
      throw new Error("offline");
    }
    return options.draft;
  });
  const showCustomizationEditorSection = vi.fn();
  const modals = createModalManager();
  const state = {
    customizations,
    brandingLiveSessions: createBrandingLiveSessionsManager(os, login),
    login,
    tabs: { tabs: signal([]) },
    modals,
    gallery: { photos: signal([]), rememberPhoto: vi.fn() },
    showCustomizationEditorSection,
    app: {
      toast,
      joinBrandingLiveSession,
      startBrandingLiveSession,
      updateBrandingLiveSession,
      selectTab: vi.fn(),
    },
  } as unknown as SeedBibleState;

  editingLiveSession.value = options.draft ?? null;

  /** What the editor did with the last "leave for" request: closed or stayed. */
  let left: Promise<boolean> | null = null;
  const leaveEditorFor = (run: () => Promise<boolean>) => {
    if (!options.backsOutOfLeaving) {
      left = run();
    }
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
    modals,
    joinBrandingLiveSession,
    startBrandingLiveSession,
    updateBrandingLiveSession,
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
    editingLiveSession.value = null;
    vi.restoreAllMocks();
  });

  it("lists the sessions running for the branding apart from past ones, with their stream links", async () => {
    const view = await renderLive({
      view: "live",
      sessions: [
        makeSession({
          sessionId: "session-live",
          title: "Sunday service",
          description: "Reading through John together",
          streamUrl: "https://youtube.com/live/abc",
        }),
        makeSession({
          sessionId: "session-old",
          title: "Last week",
          status: "ended",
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
    expect(liveList.textContent).toContain("Reading through John together");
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

  it("opens a running session's details to change them", async () => {
    const running = makeSession({ sessionId: "session-live" });
    const view = await renderLive({ view: "live", sessions: [running] });
    cleanup = view.cleanup;

    await act(async () => {
      view.buttonNamed("Edit Sunday service")!.click();
    });

    expect(editingLiveSession.value).toEqual(running);
    expect(view.showCustomizationEditorSection).toHaveBeenCalledWith(
      "live-setup"
    );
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
    expect(view.joinBrandingLiveSession).toHaveBeenCalledWith("session-live");
  });

  it("stays in the editor when joining fails", async () => {
    const view = await renderLive({
      view: "live",
      sessions: [makeSession({ sessionId: "session-live" })],
      joinFails: true,
    });
    cleanup = view.cleanup;

    await act(async () => {
      view.buttonNamed("Join")!.click();
    });
    expect(await view.leftEditor()).toBe(false);
  });

  it("won't join or start twice while the first click is still going", async () => {
    const view = await renderLive({
      view: "live",
      sessions: [
        makeSession({ sessionId: "session-live", title: "Sunday" }),
        makeDraft(),
      ],
    });
    cleanup = view.cleanup;
    let finish!: (joined: boolean) => void;
    view.joinBrandingLiveSession.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        })
    );

    await act(async () => {
      view.buttonNamed("Join")!.click();
    });
    expect(view.buttonNamed("Join")!.disabled).toBe(true);
    expect(view.buttonNamed("Start")!.disabled).toBe(true);
    await act(async () => {
      view.buttonNamed("Join")!.click();
      view.buttonNamed("Start")!.click();
    });
    expect(view.joinBrandingLiveSession).toHaveBeenCalledTimes(1);
    expect(view.startBrandingLiveSession).not.toHaveBeenCalled();

    await act(async () => {
      finish(false);
    });
    await settle();
    expect(view.buttonNamed("Join")!.disabled).toBe(false);
  });

  it("lists a session no member has been in for a while with the past ones", async () => {
    const longAgo = Date.now() - 2 * 60 * 60 * 1000;
    const view = await renderLive({
      view: "live",
      sessions: [
        makeSession({
          sessionId: "session-quiet",
          title: "Quiet",
          startedAt: longAgo,
          updatedAt: longAgo,
          lastSeenAt: longAgo,
        }),
      ],
    });
    cleanup = view.cleanup;

    expect(view.container.textContent).toContain("No sessions are running.");
    expect(view.container.textContent).toContain("Past sessions");
    expect(view.container.textContent).toContain(
      "No one who can edit this has been in it since"
    );
  });

  it("takes a session off the list for every member", async () => {
    const view = await renderLive({
      view: "live",
      sessions: [
        makeSession({
          sessionId: "session-old",
          title: "Old",
          status: "ended",
          endedAt: Date.now(),
        }),
      ],
    });
    cleanup = view.cleanup;

    await act(async () => {
      view.buttonNamed("Remove Old from the list")!.click();
    });
    // Asks first, and removes nothing until it's confirmed.
    const modal = view.modals.modals.value.at(-1)!;
    expect(view.records.get(view.recordName)?.size).toBe(1);
    const modalContainer = document.createElement("div");
    document.body.appendChild(modalContainer);
    act(() => {
      render(
        modal.content({
          t: (key, options) => (options?.defaultValue as string) ?? key,
        }),
        modalContainer
      );
    });
    expect(modalContainer.textContent).toContain("Remove Old from the list?");
    await act(async () => {
      modalContainer
        .querySelector<HTMLButtonElement>(".sb-session-settings-end")!
        .click();
    });
    await settle();
    render(null, modalContainer);
    modalContainer.remove();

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

  it("opens a blank setup page for a new session", async () => {
    const view = await renderLive({ view: "live" });
    cleanup = view.cleanup;
    editingLiveSession.value = makeDraft();

    await act(async () => {
      view.buttonNamed("New session")!.click();
    });
    expect(view.showCustomizationEditorSection).toHaveBeenCalledWith(
      "live-setup"
    );
    expect(editingLiveSession.value).toBeNull();
  });

  it("pictures a session by its stream when it has no image of its own", async () => {
    const view = await renderLive({
      view: "live",
      sessions: [
        makeSession({
          sessionId: "session-yt",
          title: "Sunday service",
          streamUrl: "https://youtube.com/live/abc",
        }),
        makeSession({
          sessionId: "session-own",
          title: "Prayer night",
          streamUrl: "https://youtube.com/live/abc",
          thumbnailUrl: "https://files.example/prayer.jpg",
        }),
        makeSession({ sessionId: "session-none", title: "Bible study" }),
      ],
    });
    cleanup = view.cleanup;

    const thumbOf = (title: string) =>
      Array.from(view.container.querySelectorAll(".sb-cz-sessions-session"))
        .find((row) => row.textContent?.includes(title))
        ?.querySelector(".sb-cz-sessions-thumb")
        ?.getAttribute("src");
    expect(thumbOf("Sunday service")).toBe(
      "https://i.ytimg.com/vi/abc/hqdefault.jpg"
    );
    expect(thumbOf("Prayer night")).toBe("https://files.example/prayer.jpg");
    expect(thumbOf("Bible study")).toBeUndefined();
  });

  it("lists drafts apart, where they can't be joined but can be edited or started", async () => {
    const draft = makeDraft({
      thumbnailUrl: "https://files.example/easter.jpg",
    });
    const view = await renderLive({
      view: "live",
      sessions: [draft],
    });
    cleanup = view.cleanup;

    expect(view.container.textContent).toContain("No sessions are running.");
    expect(view.container.textContent).toContain("Drafts");
    const row = view.container.querySelector(".sb-cz-sessions-session")!;
    expect(row.textContent).toContain("Easter service");
    expect(row.textContent).toContain("Draft");
    expect(row.textContent).not.toContain("Join");
    expect(row.querySelector("img")?.getAttribute("src")).toBe(
      "https://files.example/easter.jpg"
    );

    await act(async () => {
      view.buttonNamed("Edit Easter service")!.click();
    });
    expect(editingLiveSession.value).toEqual(draft);
    expect(view.showCustomizationEditorSection).toHaveBeenCalledWith(
      "live-setup"
    );
  });

  it("starts a draft straight from the list, as that same session", async () => {
    const draft = makeDraft({ streamUrl: "https://youtube.com/live/e" });
    const view = await renderLive({ view: "live", sessions: [draft] });
    cleanup = view.cleanup;

    await act(async () => {
      view.buttonNamed("Start")!.click();
    });

    expect(await view.leftEditor()).toBe(true);
    expect(view.startBrandingLiveSession).toHaveBeenCalledWith(
      expect.objectContaining({ id: "brand-1" }),
      {
        title: "Easter service",
        description: null,
        streamUrl: "https://youtube.com/live/e",
        thumbnailUrl: null,
      },
      draft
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
    editingLiveSession.value = null;
    vi.restoreAllMocks();
  });

  it("starts the session with its title and stream link, then leaves the editor", async () => {
    const view = await renderLive({ view: "setup" });
    cleanup = view.cleanup;

    await view.type("Title", "  Sunday service  ");
    await view.type("Description", "Reading through John together\n");
    await view.type("Stream link", "youtube.com/live/abc");
    await view.submit();

    expect(await view.leftEditor()).toBe(true);
    expect(view.startBrandingLiveSession).toHaveBeenCalledWith(
      expect.objectContaining({ id: "brand-1" }),
      {
        title: "Sunday service",
        description: "Reading through John together",
        streamUrl: "https://youtube.com/live/abc",
        thumbnailUrl: null,
      },
      undefined
    );
  });

  it("starts a session without a stream link", async () => {
    const view = await renderLive({ view: "setup" });
    cleanup = view.cleanup;

    await view.type("Title", "Bible study");
    await view.submit();

    expect(view.startBrandingLiveSession).toHaveBeenCalledWith(
      expect.anything(),
      {
        title: "Bible study",
        description: null,
        streamUrl: null,
        thumbnailUrl: null,
      },
      undefined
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

  it("saves a draft for members to finish later, without starting anything", async () => {
    const view = await renderLive({ view: "setup" });
    cleanup = view.cleanup;

    await view.type("Title", "Easter service");
    await act(async () => {
      view.buttonNamed("Save draft")!.click();
    });
    await settle();

    expect(view.startBrandingLiveSession).not.toHaveBeenCalled();
    expect(view.toast).toHaveBeenCalledWith("Draft saved");
    expect(view.showCustomizationEditorSection).toHaveBeenCalledWith("live");
    const saved = [...view.records.get(view.recordName)!.entries()];
    expect(saved).toHaveLength(1);
    const [address, data] = saved[0]!;
    expect(address).toMatch(/^liveSession\/brand-1\//);
    expect(data).toMatchObject({
      status: "draft",
      sessionId: null,
      title: "Easter service",
    });
    // A draft isn't on the Today screen.
    expect(saved.some(([key]) => key.startsWith("liveNow/"))).toBe(false);
  });

  it("won't save over a draft another member started in the meantime", async () => {
    const draft = makeDraft();
    const started = {
      ...draft,
      status: "live" as const,
      sessionId: "their-session",
      startedAt: Date.now(),
    };
    const view = await renderLive({
      view: "setup",
      draft,
      sessions: [started],
    });
    cleanup = view.cleanup;

    await view.type("Title", "Easter Sunday");
    await act(async () => {
      view.buttonNamed("Save draft")!.click();
    });
    await settle();

    expect(view.toast).toHaveBeenCalledWith(
      "Someone else already started or removed this draft"
    );
    expect(view.showCustomizationEditorSection).toHaveBeenCalledWith("live");
    expect(
      view.records.get(view.recordName)!.get("liveSession/brand-1/draft-a")
    ).toEqual(started);
  });

  it("goes back to the list, and says why, when the draft was started elsewhere before Start", async () => {
    const draft = makeDraft();
    const view = await renderLive({ view: "setup", draft, sessions: [draft] });
    cleanup = view.cleanup;
    view.startBrandingLiveSession.mockRejectedValueOnce(
      new BrandingLiveSessionsError("gone", "draft_gone")
    );

    await view.submit();

    expect(await view.leftEditor()).toBe(false);
    expect(view.toast).toHaveBeenCalledWith(
      "Someone else already started or removed this draft"
    );
    expect(view.showCustomizationEditorSection).toHaveBeenCalledWith("live");
  });

  it("can still start after backing out of the question about unsaved branding changes", async () => {
    const view = await renderLive({ view: "setup", backsOutOfLeaving: true });
    cleanup = view.cleanup;

    await view.type("Title", "Sunday service");
    await view.submit();

    expect(view.startBrandingLiveSession).not.toHaveBeenCalled();
    expect(view.buttonNamed("Start session")!.disabled).toBe(false);
    expect(view.buttonNamed("Save draft")!.disabled).toBe(false);
  });

  it("asks for a title before saving a draft", async () => {
    const view = await renderLive({ view: "setup" });
    cleanup = view.cleanup;

    await act(async () => {
      view.buttonNamed("Save draft")!.click();
    });
    await settle();

    expect(view.container.textContent).toContain("Give the session a title.");
    expect(view.records.get(view.recordName)?.size).toBe(0);
  });

  it("opens a draft with what it holds, and keeps it the same draft when saved again", async () => {
    const draft = makeDraft({
      streamUrl: "https://youtube.com/live/e",
      thumbnailUrl: "https://files.example/easter.jpg",
    });
    const view = await renderLive({ view: "setup", draft, sessions: [draft] });
    cleanup = view.cleanup;

    const inputs = view.container.querySelectorAll("input");
    expect(inputs[0]!.value).toBe("Easter service");
    expect(inputs[1]!.value).toBe("https://youtube.com/live/e");
    expect(
      view.container.querySelector(".sb-hero-field-preview img")
    ).not.toBeNull();

    await view.type("Title", "Easter Sunday");
    await act(async () => {
      view.buttonNamed("Save draft")!.click();
    });
    await settle();

    expect(
      view.records.get(view.recordName)!.get("liveSession/brand-1/draft-a")
    ).toMatchObject({
      id: "draft-a",
      title: "Easter Sunday",
      thumbnailUrl: "https://files.example/easter.jpg",
      createdAt: draft.createdAt,
    });
  });

  it("starts an opened draft with its thumbnail, or without it once removed", async () => {
    const draft = makeDraft({
      thumbnailUrl: "https://files.example/easter.jpg",
    });
    const view = await renderLive({ view: "setup", draft });
    cleanup = view.cleanup;

    await act(async () => {
      view.buttonNamed("Remove cover image")!.click();
    });
    await view.submit();

    expect(view.startBrandingLiveSession).toHaveBeenCalledWith(
      expect.anything(),
      {
        title: "Easter service",
        description: null,
        streamUrl: null,
        thumbnailUrl: null,
      },
      draft
    );
    expect(await view.leftEditor()).toBe(true);
    expect(editingLiveSession.value).toBeNull();
  });

  it("adds a stream link to a running session, and goes back to the list", async () => {
    const running = makeSession({
      sessionId: "session-live",
      description: "Reading through John together",
    });
    const view = await renderLive({ view: "setup", draft: running });
    cleanup = view.cleanup;
    // A running session can't be kept as a draft or started again.
    expect(view.buttonNamed("Save draft")).toBeUndefined();
    expect(view.buttonNamed("Start session")).toBeUndefined();

    await view.type("Stream link", "youtube.com/live/abc");
    expect(view.buttonNamed("Save changes")?.type).toBe("submit");
    await view.submit();

    expect(view.updateBrandingLiveSession).toHaveBeenCalledWith(
      expect.objectContaining({ id: "brand-1" }),
      "session-live",
      {
        title: "Sunday service",
        description: "Reading through John together",
        streamUrl: "https://youtube.com/live/abc",
        thumbnailUrl: null,
      }
    );
    expect(view.startBrandingLiveSession).not.toHaveBeenCalled();
    expect(view.showCustomizationEditorSection).toHaveBeenCalledWith("live");
    expect(editingLiveSession.value).toBeNull();
  });

  it("goes back to the list, and says why, when the session ended while being edited", async () => {
    const running = makeSession({ sessionId: "session-live" });
    const view = await renderLive({
      view: "setup",
      draft: running,
      updateFails: "not_live",
    });
    cleanup = view.cleanup;
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    await view.submit();

    expect(view.toast).toHaveBeenCalledWith(
      "This session has ended, so its details can't be changed"
    );
    expect(view.showCustomizationEditorSection).toHaveBeenCalledWith("live");
  });

  it("keeps the changes on screen when they couldn't be saved", async () => {
    const running = makeSession({ sessionId: "session-live" });
    const view = await renderLive({
      view: "setup",
      draft: running,
      updateFails: "error",
    });
    cleanup = view.cleanup;
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    await view.type("Stream link", "youtube.com/live/abc");
    await view.submit();

    expect(view.toast).toHaveBeenCalledWith(
      "Couldn't save the changes. Please try again."
    );
    expect(view.showCustomizationEditorSection).not.toHaveBeenCalled();
    expect(
      view.container.querySelector<HTMLInputElement>('input[type="url"]')!.value
    ).toBe("youtube.com/live/abc");
  });
});
