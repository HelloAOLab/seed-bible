import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { CustomizationPeopleView } from "@packages/seed-bible/seed-bible/components/CustomizationEditPane/CustomizationPeopleView";
import {
  createCustomizationsManager,
  type SeedBibleCustomization,
} from "@packages/seed-bible/seed-bible/managers/CustomizationsManager";
import { createCustomizationVariantSelectionsManager } from "@packages/seed-bible/seed-bible/managers/CustomizationVariantSelectionsManager";
import { createCustomizationExtensionPreferencesManager } from "@packages/seed-bible/seed-bible/managers/CustomizationExtensionPreferencesManager";
import {
  CasualOSManager,
  type StudioMember,
  type StudioRole,
} from "@packages/seed-bible/seed-bible/managers/OsManager";
import { createNavigationManager } from "@packages/seed-bible/seed-bible/managers/NavigationManager";
import type { LoginManager } from "@packages/seed-bible/seed-bible/managers/LoginManager";
import type { SettingsManager } from "@packages/seed-bible/seed-bible/managers/SettingsManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import { createTheme } from "@packages/seed-bible/seed-bible/managers/ThemeManager";
import { createCustomContentManager } from "@packages/seed-bible/seed-bible/managers/CustomContentManager";
import { createDiscoverManager } from "@packages/seed-bible/seed-bible/managers/DiscoverManager";
import { createModalManager } from "@packages/seed-bible/seed-bible/managers/ModalManager";
import type { ContentImportService } from "@packages/seed-bible/seed-bible/managers/customContent/importClient";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});

function makeCustomization(
  overrides: Partial<SeedBibleCustomization> = {}
): SeedBibleCustomization {
  return {
    id: "customization_1",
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
    ...overrides,
  };
}

const CY_ID = "1b4e28ba-2fa1-11d2-883f-0016d3cca427";
const UNKNOWN_ID = "00000000-0000-4000-8000-000000000000";

/** Types into the add form's user ID field. */
async function typeUserId(container: HTMLElement, value: string) {
  const input = container.querySelector<HTMLInputElement>(
    "#sb-customization-people-id"
  )!;
  await act(async () => {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return input;
}

async function submitAdd(container: HTMLElement) {
  await act(async () => {
    container
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await settle();
}

/** Waits for pending promises (a member listing, a save) and the re-render after. */
async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

/**
 * The real customizations manager, signed in as `user-1`, with CasualOS
 * itself in memory: studios and their members are what the manager's calls
 * leave behind.
 */
async function renderPeople(
  customization: SeedBibleCustomization,
  studios: { studioId: string; role: StudioRole }[] = [],
  members: StudioMember[] = [],
  /** The import worker; without one there's no importer to warn about. */
  importService: ContentImportService | null = null
) {
  const os = CasualOSManager();
  os.sessionKey.value = "vSK1.user-1-session";
  const studioMembers = new Map<string, StudioMember[]>();
  for (const studio of studios) {
    studioMembers.set(studio.studioId, [...members]);
  }
  vi.spyOn(os, "listStudios").mockImplementation(async () => ({
    success: true,
    studios: studios.map((studio) => ({ ...studio, displayName: "" })),
  }));
  vi.spyOn(os, "listAllDataByMarker").mockImplementation(async (record) => ({
    success: true,
    items:
      record === (customization.studioId ?? "user-1")
        ? [{ address: customization.id, data: customization }]
        : [],
  }));
  vi.spyOn(os, "getData").mockResolvedValue({
    success: false,
    errorCode: "data_not_found",
    errorMessage: "",
  });
  vi.spyOn(os, "recordData").mockResolvedValue({ success: true } as never);
  vi.spyOn(os, "createStudio").mockImplementation(async () => {
    studioMembers.set("studio-new", [
      { userId: "user-1", role: "admin", name: "Ann", email: null },
    ]);
    return { success: true, studioId: "studio-new" };
  });
  const listStudioMembers = vi
    .spyOn(os, "listStudioMembers")
    .mockImplementation(async (studioId) => ({
      success: true,
      members: studioMembers.get(studioId) ?? [],
    }));
  const addStudioMember = vi
    .spyOn(os, "addStudioMemberById")
    .mockImplementation(async (studioId, userId, role) => {
      if (userId === UNKNOWN_ID) {
        return {
          success: false,
          errorCode: "user_not_found",
          errorMessage: "",
        };
      }
      studioMembers.get(studioId)!.push({
        userId,
        role,
        name: "Cy",
        email: "cy@example.com",
      });
      return { success: true };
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
  const customContent = createCustomContentManager({
    os,
    login,
    customizations,
    discover: createDiscoverManager({ modals: createModalManager() }),
    chats: { providers: signal([]) },
    importService,
  });
  const toast = vi.fn();
  const state = {
    customizations,
    customContent,
    login,
    app: { toast },
  } as unknown as SeedBibleState;

  const container = document.createElement("div");
  document.body.appendChild(container);
  act(() => {
    render(<CustomizationPeopleView state={state} />, container);
  });
  await settle();

  const buttonNamed = (name: string) =>
    Array.from(container.querySelectorAll("button")).find(
      (button) =>
        button.textContent?.includes(name) ||
        button.getAttribute("aria-label") === name
    );
  return {
    container,
    customizations,
    toast,
    addStudioMember,
    listStudioMembers,
    buttonNamed,
    cleanup: () => {
      render(null, container);
      container.remove();
    },
  };
}

describe("CustomizationPeopleView", () => {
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

  it("explains what sharing keeps in the creator's account before anything is shared", async () => {
    const view = await renderPeople(
      makeCustomization({ contentRecordName: "seedbible-content-1" })
    );
    cleanup = view.cleanup;

    expect(view.container.textContent).toContain(
      "Only you can edit this Custom Branding."
    );
    expect(view.container.textContent).toContain(
      "The content library stays in your account"
    );
    expect(view.container.textContent).not.toContain("extension keys");
  });

  it("shares the customization, then lists its first member", async () => {
    const view = await renderPeople(makeCustomization());
    cleanup = view.cleanup;

    await act(async () => {
      view.buttonNamed("Share with others")!.click();
    });
    await settle();

    expect(view.customizations.editingCustomization.value?.studioId).toBe(
      "studio-new"
    );
    expect(view.container.textContent).toContain("Ann (you)");
    expect(view.container.textContent).toContain("Manager");
    // Nobody can remove themselves.
    expect(view.buttonNamed("Remove Ann")).toBeUndefined();
  });

  it("lets a Manager add someone by user ID and remove others", async () => {
    const view = await renderPeople(
      makeCustomization({ studioId: "studio-1" }),
      [{ studioId: "studio-1", role: "admin" }],
      [
        { userId: "user-1", role: "admin", name: "Ann", email: null },
        {
          userId: "user-2",
          role: "member",
          name: "Bo",
          email: "bo@example.com",
        },
      ]
    );
    cleanup = view.cleanup;

    expect(view.buttonNamed("Remove Bo")).toBeDefined();

    // Pasted with stray spaces and capitals, as copied from elsewhere.
    const input = await typeUserId(view.container, `  ${CY_ID.toUpperCase()} `);
    await submitAdd(view.container);

    expect(view.addStudioMember).toHaveBeenCalledWith(
      "studio-1",
      CY_ID,
      "member"
    );
    expect(view.container.textContent).toContain("Cy");
    expect(input.value).toBe("");
  });

  it("won't add something that isn't a user ID, such as an email", async () => {
    const view = await renderPeople(
      makeCustomization({ studioId: "studio-1" }),
      [{ studioId: "studio-1", role: "admin" }],
      [{ userId: "user-1", role: "admin", name: "Ann", email: null }]
    );
    cleanup = view.cleanup;

    await typeUserId(view.container, "cy@example.com");
    await submitAdd(view.container);

    expect(view.container.textContent).toContain(
      "That doesn't look like a user ID."
    );
    expect(
      view.buttonNamed("Add")?.hasAttribute("disabled") ||
        view.buttonNamed("Add")?.getAttribute("aria-disabled") === "true"
    ).toBe(true);
    expect(view.addStudioMember).not.toHaveBeenCalled();
  });

  it("tells a Manager when no account has the user ID they added", async () => {
    const view = await renderPeople(
      makeCustomization({ studioId: "studio-1" }),
      [{ studioId: "studio-1", role: "admin" }],
      [{ userId: "user-1", role: "admin", name: "Ann", email: null }]
    );
    cleanup = view.cleanup;

    const input = await typeUserId(view.container, UNKNOWN_ID);
    await submitAdd(view.container);

    expect(view.toast).toHaveBeenCalledWith(
      expect.stringContaining("No Seed Bible account has that user ID")
    );
    // The ID stays, so it can be corrected.
    expect(input.value).toBe(UNKNOWN_ID);
  });

  it("shows an Editor who can edit, without letting them change who can", async () => {
    const view = await renderPeople(
      makeCustomization({ studioId: "studio-1" }),
      [{ studioId: "studio-1", role: "member" }],
      [
        { userId: "user-1", role: "member", name: "Ann", email: null },
        { userId: "user-2", role: "admin", name: "Bo", email: null },
      ]
    );
    cleanup = view.cleanup;

    expect(view.container.textContent).toContain("Bo");
    expect(view.container.querySelector("form")).toBeNull();
    expect(view.buttonNamed("Remove Bo")).toBeUndefined();
  });

  describe("when the importer was taken out of the team", () => {
    const REMOVED = "Seed Bible importer was removed from this team";

    /** A worker that says the importer is out until a Manager puts it back. */
    function importerService() {
      let status: "active" | "removed" = "removed";
      return {
        getStudioImporter: vi.fn(async () => ({ status })),
        restoreStudioImporter: vi.fn(async () => {
          status = "active";
          return { status };
        }),
      } as unknown as ContentImportService;
    }

    it("lets a Manager add it back, then lists the team again", async () => {
      const service = importerService();
      const view = await renderPeople(
        makeCustomization({ studioId: "studio-1" }),
        [{ studioId: "studio-1", role: "admin" }],
        [{ userId: "user-1", role: "admin", name: "Ann", email: null }],
        service
      );
      cleanup = view.cleanup;
      expect(view.container.textContent).toContain(REMOVED);
      expect(service.getStudioImporter).toHaveBeenCalledWith(
        "vSK1.user-1-session",
        "studio-1"
      );
      const listedBefore = view.listStudioMembers.mock.calls.length;

      await act(async () => {
        view.buttonNamed("Add it back")!.click();
      });
      await settle();

      expect(service.restoreStudioImporter).toHaveBeenCalledWith(
        "vSK1.user-1-session",
        "studio-1"
      );
      expect(view.container.textContent).not.toContain(REMOVED);
      expect(view.toast).toHaveBeenCalledWith(
        "The importer is back. Paused imports and feeds will carry on."
      );
      expect(view.listStudioMembers.mock.calls.length).toBeGreaterThan(
        listedBefore
      );
    });

    it("asks an Editor to get a Manager to add it back, without a button", async () => {
      const view = await renderPeople(
        makeCustomization({ studioId: "studio-1" }),
        [{ studioId: "studio-1", role: "member" }],
        [
          { userId: "user-1", role: "member", name: "Ann", email: null },
          { userId: "user-2", role: "admin", name: "Bo", email: null },
        ],
        importerService()
      );
      cleanup = view.cleanup;

      expect(view.container.textContent).toContain(REMOVED);
      expect(view.container.textContent).toContain(
        "Ask a Manager to add the importer back."
      );
      expect(view.buttonNamed("Add it back")).toBeUndefined();
    });

    it("shows nothing about the importer for a branding that isn't shared", async () => {
      const service = importerService();
      const view = await renderPeople(makeCustomization(), [], [], service);
      cleanup = view.cleanup;

      expect(view.container.textContent).not.toContain(REMOVED);
      expect(service.getStudioImporter).not.toHaveBeenCalled();
    });
  });
});
