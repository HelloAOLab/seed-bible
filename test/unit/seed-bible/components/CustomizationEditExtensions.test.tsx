import { render, type ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { CustomizationEditPane } from "@packages/seed-bible/seed-bible/components/CustomizationEditPane/CustomizationEditPane";
import {
  createCustomizationsManager,
  type CustomizationsManager,
  type SeedBibleCustomization,
} from "@packages/seed-bible/seed-bible/managers/CustomizationsManager";
import { createCustomizationVariantSelectionsManager } from "@packages/seed-bible/seed-bible/managers/CustomizationVariantSelectionsManager";
import { createCustomizationExtensionPreferencesManager } from "@packages/seed-bible/seed-bible/managers/CustomizationExtensionPreferencesManager";
import { createCustomDomainManager } from "@packages/seed-bible/seed-bible/managers/CustomDomainManager";
import { CasualOSManager } from "@packages/seed-bible/seed-bible/managers/OsManager";
import { createNavigationManager } from "@packages/seed-bible/seed-bible/managers/NavigationManager";
import {
  createExtensionManager,
  type ExtensionManager,
} from "@packages/seed-bible/seed-bible/managers/ExtensionManager";
import {
  createLoginManager,
  type LoginManager,
} from "@packages/seed-bible/seed-bible/managers/LoginManager";
import type { SettingsManager } from "@packages/seed-bible/seed-bible/managers/SettingsManager";
import { createGettingStartedManager } from "@packages/seed-bible/seed-bible/managers/GettingStartedManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import { createTheme } from "@packages/seed-bible/seed-bible/managers/ThemeManager";
import { defineExtension } from "@packages/seed-bible/seed-bible/extensions";
import { sourced, useSandboxHarness } from "../managers/sandboxHarness";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const actual = await vi.importActual<
    typeof import("@packages/seed-bible/seed-bible/i18n/I18nManager")
  >("@packages/seed-bible/seed-bible/i18n/I18nManager");
  return {
    ...actual,
    addTranslations: vi.fn(),
    i18n: { language: "en", on: () => {} },
    useI18n: () => ({
      t: (key: string, options?: { defaultValue?: string }) =>
        options?.defaultValue ?? key,
      language: "en",
    }),
  };
});

const SET_URL = "https://files.example.com/set.json";
const OTHER_SET_URL = "https://files.example.com/other-set.json";
const LINKED_ID = sourced("ext.linked");
const OTHER_LINKED_ID = sourced("ext.other");

const baseCustomization: SeedBibleCustomization = {
  id: "customization_1",
  name: "Branded",
  variants: [
    {
      id: "Day",
      name: "Day",
      baseTheme: "light",
      themes: {},
      highlightColors: {},
      createdAt: 1,
      updatedAt: 1,
    },
  ],
  defaultVariantId: "Day",
  logoUrl: null,
  createdAt: 1,
  updatedAt: 1,
  extensionSettings: {},
  extensionSettingDefaults: {},
  extensionSensitiveProxies: {},
};

describe("CustomizationEditPane extensions from links", () => {
  const h = useSandboxHarness();
  let container: HTMLDivElement;
  let modalContainer: HTMLDivElement;
  let modalContent: (() => ComponentChildren) | null;
  let closeModal: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(
      (callback: FrameRequestCallback) => {
        callback(0);
        return 1;
      }
    );
    container = document.createElement("div");
    modalContainer = document.createElement("div");
    document.body.append(container, modalContainer);
    modalContent = null;
    closeModal = vi.fn();
    h.hostSet(SET_URL, [
      await h.publish(defineExtension({}), { id: "ext.linked" }),
    ]);
    h.hostSet(OTHER_SET_URL, [
      await h.publish(defineExtension({}), { id: "ext.other" }),
    ]);
  });

  afterEach(() => {
    render(null, container);
    render(null, modalContainer);
    container.remove();
    modalContainer.remove();
  });

  /** The real managers, with only CasualOS and the network mocked. */
  async function createState(customization = baseCustomization) {
    const os = CasualOSManager();
    vi.spyOn(os, "getData").mockResolvedValue({
      success: false,
      errorCode: "data_not_found",
      errorMessage: "Data not found",
    });
    vi.spyOn(os, "recordData").mockResolvedValue(undefined as never);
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

    const customizations: CustomizationsManager = createCustomizationsManager(
      os,
      login,
      createTheme(settings),
      createNavigationManager({ initialHref: "http://localhost/" }),
      createCustomizationVariantSelectionsManager(os, login),
      createCustomizationExtensionPreferencesManager(os, login)
    );
    customizations.customizations.value = [customization];
    customizations.startEditing(customization.id);

    const extensions: ExtensionManager = createExtensionManager(
      createLoginManager({ os: CasualOSManager() }),
      {
        records: h.records.records,
        requestSandboxConsent: h.consent,
        sandboxFrameConnector: h.connector,
      }
    );
    await extensions.loadExtensionSet(
      {
        id: "built-in",
        extensions: [
          {
            import: async () => ({ default: () => {} }),
            meta: {
              id: "ext.built-in",
              translations: { en: { title: "Built-in", description: "" } },
            },
          },
        ],
      },
      () => false
    );

    const state = {
      customizations,
      customDomains: createCustomDomainManager(os, customizations, null),
      extensions,
      bibleData: { availableTranslations: signal([]) },
      extensionSettings: {},
      modals: {
        openModal: (options: { content: () => ComponentChildren }) => {
          modalContent = options.content;
        },
        closeModal,
      },
      app: { toast: vi.fn(), isMobile: signal(false) },
      customizationEditorSection: signal("extensions"),
      gettingStarted: createGettingStartedManager(null, signal(null)),
    } as unknown as SeedBibleState;
    return { state, customizations, extensions };
  }

  async function flush() {
    for (let i = 0; i < 5; i++) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  }

  function renderExtensionsView(state: SeedBibleState) {
    act(() => {
      render(<CustomizationEditPane state={state} />, container);
    });
  }

  function rowLabels(): string[] {
    return Array.from(
      container.querySelectorAll(".sb-cz-list-row .sb-cz-row-label")
    ).map((label) => label.textContent ?? "");
  }

  async function addLink(url: string) {
    const addButton = Array.from(
      container.querySelectorAll<HTMLButtonElement>("button")
    ).find((b) => b.textContent?.includes("extension-add-link-label"));
    act(() => addButton!.click());
    act(() => {
      render(<>{modalContent!()}</>, modalContainer);
    });
    const input = modalContainer.querySelector("input")!;
    act(() => {
      input.value = url;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      modalContainer
        .querySelector("form")!
        .dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true })
        );
    });
    await flush();
  }

  it("lists a link's extensions under it once added, set to Available, and closes the dialog", async () => {
    const { state, customizations, extensions } = await createState();
    // Found through the viewer's own Settings, not through this customization.
    await extensions.discoverExtensionSet(OTHER_SET_URL);
    renderExtensionsView(state);

    await addLink(SET_URL);

    expect(customizations.editingCustomization.value).toMatchObject({
      extensionSets: [{ url: SET_URL, extensionIds: [LINKED_ID] }],
      extensionSettings: { [LINKED_ID]: "available" },
    });
    expect(closeModal).toHaveBeenCalledWith("customization-extension-add-link");
    expect(rowLabels()).toEqual(
      expect.arrayContaining([SET_URL, LINKED_ID, "ext.built-in"])
    );
    expect(rowLabels()).not.toContain(OTHER_LINKED_ID);
    // Only the sandbox's own consent ever installs it, never adding the link.
    expect(h.consent).not.toHaveBeenCalled();
  });

  it("keeps the dialog open and adds nothing when no extensions are found at the link", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { state, customizations } = await createState();
    renderExtensionsView(state);

    await addLink("https://files.example.com/missing.json");

    expect(
      customizations.editingCustomization.value?.extensionSets ?? []
    ).toEqual([]);
    expect(modalContainer.textContent).toContain("extension-add-link-failed");
    expect(closeModal).not.toHaveBeenCalled();
  });

  it("removing a link clears what was set for its extensions", async () => {
    const { state, customizations } = await createState();
    renderExtensionsView(state);
    await addLink(SET_URL);
    act(() => {
      const select = container.querySelector<HTMLSelectElement>(
        `select[id="sb-customization-extension-${LINKED_ID}"]`
      )!;
      select.value = "auto-installed";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(
      customizations.editingCustomization.value?.extensionSettings
    ).toEqual({ [LINKED_ID]: "auto-installed" });

    act(() =>
      container
        .querySelector<HTMLButtonElement>('button[aria-label="Remove link"]')!
        .click()
    );

    expect(customizations.editingCustomization.value).toMatchObject({
      extensionSets: [],
      extensionSettings: {},
    });
    expect(rowLabels()).not.toContain(SET_URL);
  });

  it("removing a link that no longer loads still clears what was set for its extensions", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const GONE_URL = "https://files.example.com/gone.json";
    const goneId = sourced("ext.gone");
    const { state, customizations, extensions } = await createState({
      ...baseCustomization,
      extensionSets: [{ url: GONE_URL, extensionIds: [goneId] }],
      extensionSettings: {
        [goneId]: "auto-installed",
        "ext.built-in": "hidden",
      },
    });
    // What the app does when the customization goes active; the link 404s.
    await extensions.reconcileInstalledExtensions([goneId], {
      extensionSetUrls: [GONE_URL],
    });
    renderExtensionsView(state);
    expect(container.textContent).toContain(
      "No extensions found at this link right now"
    );

    act(() =>
      container
        .querySelector<HTMLButtonElement>('button[aria-label="Remove link"]')!
        .click()
    );

    expect(customizations.editingCustomization.value).toMatchObject({
      extensionSets: [],
      extensionSettings: { "ext.built-in": "hidden" },
    });
    expect(customizations.activeExtensionIds.value).toEqual([]);
  });
});
