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
import { CasualOSManager } from "@packages/seed-bible/seed-bible/managers/OsManager";
import { createNavigationManager } from "@packages/seed-bible/seed-bible/managers/NavigationManager";
import type {
  ExtensionListEntry,
  ExtensionSet,
} from "@packages/seed-bible/seed-bible/managers/ExtensionManager";
import type { LoginManager } from "@packages/seed-bible/seed-bible/managers/LoginManager";
import type { SettingsManager } from "@packages/seed-bible/seed-bible/managers/SettingsManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import { createTheme } from "@packages/seed-bible/seed-bible/managers/ThemeManager";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const actual = await vi.importActual<
    typeof import("@packages/seed-bible/seed-bible/i18n/I18nManager")
  >("@packages/seed-bible/seed-bible/i18n/I18nManager");
  return {
    ...actual,
    useI18n: () => ({
      t: (key: string, options?: { defaultValue?: string; ns?: string }) =>
        options?.defaultValue ?? key,
      language: "en",
    }),
  };
});

const SET_URL = "https://files.example.com/set.json";
const LINKED_ID = "https://files.example.com/#ext.linked";
const OTHER_LINKED_ID = "https://elsewhere.example.org/#ext.other";

const customization: SeedBibleCustomization = {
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

const meta = (id: string) => ({
  id,
  translations: { en: { title: id, description: "" } },
});

function entry(
  id: string,
  extension: ExtensionListEntry["extension"]
): ExtensionListEntry {
  return {
    id,
    extension,
    extensionSet: null,
    registration: null,
    installed: false,
    pendingInstallation: false,
  };
}

const builtIn = entry("ext.built-in", {
  import: async () => ({}),
  meta: meta("ext.built-in"),
});
const linked = entry(LINKED_ID, {
  url: "https://files.example.com/linked.js",
  meta: meta(LINKED_ID),
});
// Found through the viewer's own Settings, not through this customization.
const otherLinked = entry(OTHER_LINKED_ID, {
  url: "https://elsewhere.example.org/other.js",
  meta: meta(OTHER_LINKED_ID),
});

function createState() {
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

  const extensionList = signal<ExtensionListEntry[]>([builtIn, otherLinked]);
  const setUrls: Record<string, string> = {
    [OTHER_LINKED_ID]: "https://elsewhere.example.org/set.json",
  };
  const published: ExtensionSet = {
    id: "published",
    extensions: [linked.extension!],
  };
  const discoverExtensionSet = vi.fn(async (url: string) => {
    if (url !== SET_URL) {
      return null;
    }
    setUrls[LINKED_ID] = SET_URL;
    extensionList.value = [...extensionList.value, linked];
    return published;
  });
  const modals: {
    content: (() => ComponentChildren) | null;
    closeModal: ReturnType<typeof vi.fn>;
  } = {
    content: null,
    closeModal: vi.fn(),
  };

  const state = {
    customizations,
    bibleData: { availableTranslations: signal([]) },
    extensions: {
      extensions: extensionList,
      discoverExtensionSet,
      getExtensionSetUrl: (id: string) => setUrls[id] ?? null,
    },
    extensionSettings: {},
    modals: {
      openModal: (options: { content: () => ComponentChildren }) => {
        modals.content = options.content;
      },
      closeModal: modals.closeModal,
    },
    app: { toast: vi.fn(), isMobile: signal(false) },
  } as unknown as SeedBibleState;
  return { state, customizations, discoverExtensionSet, modals };
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}

describe("CustomizationEditPane extensions from links", () => {
  let container: HTMLDivElement;
  let modalContainer: HTMLDivElement;

  beforeEach(() => {
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(
      (callback: FrameRequestCallback) => {
        callback(0);
        return 1;
      }
    );
    container = document.createElement("div");
    modalContainer = document.createElement("div");
    document.body.append(container, modalContainer);
  });

  afterEach(() => {
    render(null, container);
    render(null, modalContainer);
    container.remove();
    modalContainer.remove();
    vi.restoreAllMocks();
  });

  function renderExtensionsView(state: SeedBibleState) {
    act(() => {
      render(<CustomizationEditPane state={state} />, container);
    });
    const openButton = Array.from(
      container.querySelectorAll<HTMLButtonElement>("button.sb-cz-row")
    ).find((b) => b.textContent?.includes("Extensions"));
    // The pane remembers its view between renders.
    if (openButton) {
      act(() => openButton.click());
    }
  }

  function rowLabels(): string[] {
    return Array.from(
      container.querySelectorAll(".sb-cz-list-row .sb-cz-row-label")
    ).map((label) => label.textContent ?? "");
  }

  async function addLink(
    modals: { content: (() => ComponentChildren) | null },
    url: string
  ) {
    const addButton = Array.from(
      container.querySelectorAll<HTMLButtonElement>("button")
    ).find((b) => b.textContent?.includes("extension-add-link-label"));
    act(() => addButton!.click());
    act(() => {
      render(<>{modals.content!()}</>, modalContainer);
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
    await flush();
  }

  it("lists a link's extensions under it once added, set to Available, and leaves out ones found elsewhere", async () => {
    const { state, customizations, discoverExtensionSet, modals } =
      createState();
    renderExtensionsView(state);

    expect(rowLabels()).not.toContain(OTHER_LINKED_ID);

    await addLink(modals, SET_URL);

    expect(discoverExtensionSet).toHaveBeenCalledWith(SET_URL);
    expect(modals.closeModal).toHaveBeenCalledWith(
      "customization-extension-add-link"
    );
    expect(customizations.editingCustomization.value).toMatchObject({
      extensionSetUrls: [SET_URL],
      extensionSettings: { [LINKED_ID]: "available" },
    });
    expect(rowLabels()).toEqual(
      expect.arrayContaining([SET_URL, LINKED_ID, "ext.built-in"])
    );
    expect(rowLabels()).not.toContain(OTHER_LINKED_ID);
  });

  it("doesn't add a link where no extensions could be found", async () => {
    const { state, customizations, modals } = createState();
    renderExtensionsView(state);

    await addLink(modals, "https://files.example.com/missing.json");

    expect(
      customizations.editingCustomization.value?.extensionSetUrls ?? []
    ).toEqual([]);
    expect(modalContainer.textContent).toContain("extension-add-link-failed");
    expect(modals.closeModal).not.toHaveBeenCalled();
  });

  it("removing a link removes it and its extensions' settings", async () => {
    const { state, customizations, modals } = createState();
    renderExtensionsView(state);
    await addLink(modals, SET_URL);
    customizations.setEditingExtensionAvailability(LINKED_ID, "auto-installed");
    await flush();

    const removeButton = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Remove link"]'
    );
    act(() => removeButton!.click());

    expect(customizations.editingCustomization.value).toMatchObject({
      extensionSetUrls: [],
      extensionSettings: {},
    });
    expect(rowLabels()).not.toContain(SET_URL);
  });
});
