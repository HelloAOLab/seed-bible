// @vitest-environment-options {"url":"https://seedbible.org/"}
import { localCatalog } from "./extensionCatalogFixture";
import { createExtensionRegistry } from "@packages/seed-bible/seed-bible/managers/extensionRegistry";
import { mergeRegistryCatalog } from "@packages/seed-bible/seed-bible/managers/registryCatalog";
import { render, type ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { ExtensionsPage } from "@packages/seed-bible/seed-bible/components/ExtensionsPage/ExtensionsPage";
import {
  ExtensionInitalizer,
  type ExtensionListEntry,
} from "@packages/seed-bible/seed-bible/managers/ExtensionManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import {
  createExtensionReviewsManager,
  type ExtensionReviewsManager,
} from "@packages/seed-bible/seed-bible/managers/ExtensionReviewsManager";
import { createModalManager } from "@packages/seed-bible/seed-bible/managers/ModalManager";

const ui = vi.hoisted(() => ({ language: "en" }));

// Return the defaultValue (or key), as the other component tests do, with
// the extension's own title and description from its namespace.
vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const actual = await vi.importActual<
    typeof import("@packages/seed-bible/seed-bible/i18n/I18nManager")
  >("@packages/seed-bible/seed-bible/i18n/I18nManager");
  return {
    ...actual,
    useI18n: () => ({
      t: (
        key: string,
        options?: {
          defaultValue?: string;
          ns?: string;
          host?: string;
          date?: string;
        }
      ) => {
        if (options?.ns) {
          return key === "title" ? options.ns : "";
        }
        if (options?.date) {
          return `${key} ${options.date}`;
        }
        if (key === "extension-consent-from") {
          return `From ${options?.host}`;
        }
        return options?.defaultValue ?? key;
      },
      language: ui.language,
    }),
  };
});

function builtIn(id: string, installed: boolean): ExtensionListEntry {
  return {
    id,
    extension: {
      import: () => Promise.resolve({ default: () => {} }),
      meta: { id, translations: { en: { title: id, description: "" } } },
    } as unknown as ExtensionListEntry["extension"],
    extensionSet: null,
    registration: null,
    installed,
    pendingInstallation: false,
  };
}

function linked(id: string, installed: boolean): ExtensionListEntry {
  return {
    ...builtIn(id, installed),
    extension: {
      url: `https://ext.example.com/${id}/bundle.js`,
      meta: {
        id,
        version: "1.2.0",
        translations: { en: { title: id, description: "" } },
        permissions: ["reading:position"],
        optionalPermissions: ["notes:read"],
        network: [],
        integrity: "sha384-AAAA",
      },
    },
  };
}

function createMockState(entries: ExtensionListEntry[]) {
  const pageEntryId = signal<string | null>(null);
  const state = {
    extensionsPageEntryId: pageEntryId,
    openExtensions: vi.fn((extensionId: string | null = null) => {
      pageEntryId.value = extensionId;
    }),
    extensions: {
      extensions: signal<ExtensionListEntry[]>(entries),
      getRegistryCatalog: (): ReturnType<typeof localCatalog> =>
        localCatalog(
          state.extensions.extensions.value,
          state.customizations.getActiveExtensionAvailability
        ),
      loadExtension: vi.fn().mockResolvedValue(undefined),
      unloadExtension: vi.fn(),
      settingsPanels: signal<Record<string, () => ComponentChildren>>({}),
      sandboxPermissions: signal<Record<string, unknown>>({}),
      setOptionalPermission: vi.fn(),
      describeUploader: vi.fn().mockResolvedValue(undefined),
      discoverExtensionSet: vi.fn().mockResolvedValue(null),
    },
    friends: {
      friendIds: signal<string[]>([]),
      isLoading: signal(false),
    },
    customizations: {
      activeCustomization: signal(null),
      getActiveExtensionAvailability: vi.fn().mockReturnValue("available"),
    },
    login: {
      userId: signal<string | null>("user-1"),
      login: vi.fn().mockResolvedValue(null),
    },
    modals: {
      openModal: vi.fn(),
      closeModal: vi.fn(),
    },
    extensionSettings: {
      valuesByExtensionId: signal({}),
      hasSaveError: () => false,
      getValue: vi.fn(),
      setValue: vi.fn().mockResolvedValue(undefined),
      clearValue: vi.fn().mockResolvedValue(undefined),
      getUnusedSensitiveProxies: () => [],
    },
  };
  return state as typeof state & SeedBibleState;
}

const extensionDocsUrl =
  "https://bible.helloao.org/docs/seed-bible/extensions/";

describe("ExtensionsPage", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    const registeredSpy = vi
      .spyOn(ExtensionInitalizer.getInstance(), "isExtensionRegistered")
      .mockReturnValue(true);
    onTestFinished(() => registeredSpy.mockRestore());
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  function renderPage(
    entries: ExtensionListEntry[],
    extensionReviews?: ExtensionReviewsManager
  ) {
    const state = createMockState(entries);
    if (extensionReviews) {
      state.extensionReviews = extensionReviews;
    }
    act(() => {
      render(<ExtensionsPage state={state} />, container);
    });
    return state;
  }

  /** Each section's heading, and the name and byline of each card in it. */
  const sections = () =>
    [...container.querySelectorAll(".sb-extensions-page-section")].map(
      (section) => ({
        title: section.querySelector("h2")?.textContent,
        cards: [...section.querySelectorAll(".sb-extensions-card")].map(
          (card) =>
            `${card.querySelector(".sb-extensions-card-name")?.firstChild?.textContent} · ${card.querySelector(".sb-extensions-card-source")?.textContent}`
        ),
      })
    );
  const clickFilter = (label: string) => {
    const button = [
      ...container.querySelectorAll<HTMLButtonElement>(
        ".sb-extensions-page-filter"
      ),
    ].find((item) => item.textContent?.startsWith(label));
    expect(button).toBeTruthy();
    act(() => button!.click());
  };
  const filterCounts = () =>
    [...container.querySelectorAll(".sb-extensions-page-filter")].map(
      (item) => item.textContent
    );
  const button = (selector: string) =>
    container.querySelector<HTMLButtonElement>(selector);

  it("loads private submissions on demand and returns focus to the filtered catalog", async () => {
    const state = createMockState([builtIn("audio", true)]);
    Object.assign(state, { os: { sessionKey: signal("secret") } });
    const registry = {
      baseUrl: "https://external.example.org/",
      status: signal("ready"),
    };
    Object.assign(state.extensions, { registry });
    const request = vi.fn(async () =>
      Response.json({ submissions: [], listings: [], revision: 1, hidden: [] })
    );
    vi.stubGlobal("fetch", request);
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    act(() => render(<ExtensionsPage state={state} />, container));
    const trigger = () => button(".sb-store-publisher-trigger");
    expect(trigger()).toBeNull();
    registry.baseUrl = location.origin + "/extension-registry/v1/";
    clickFilter("Installed");
    expect(request).not.toHaveBeenCalled();
    await act(async () => trigger()!.click());
    expect(request).toHaveBeenCalledWith(
      "/extension-registry/v1/manage",
      expect.objectContaining({ body: '{"action":"mine"}' })
    );
    expect(document.activeElement).toBe(
      container.querySelector(".sb-store-publisher h1")
    );
    expect(container.querySelector('input[type="file"]')).toBeTruthy();
    act(() => button(".sb-store-publisher > button")!.click());
    expect(document.activeElement).toBe(trigger());
    expect(
      button(".sb-extensions-page-filter[aria-pressed=true]")?.textContent
    ).toContain("Installed");
    expect(container.querySelector(".sb-registry-panel")).toBeNull();
  });

  it("shows the installed and available extensions as cards, saying where each is from", () => {
    renderPage([
      builtIn("audio", true),
      linked("verse-art", false),
      builtIn("maps", false),
    ]);

    expect(sections()).toEqual([
      { title: "Installed", cards: ["audio · extension-info-built-in"] },
      {
        title: "Available",
        cards: [
          "verse-art · From ext.example.com",
          "maps · extension-info-built-in",
        ],
      },
    ]);
  });

  it("filters by whether it's installed and by who made it, with counts", () => {
    renderPage([
      builtIn("audio", true),
      linked("verse-art", false),
      builtIn("maps", false),
    ]);

    expect(filterCounts()).toEqual([
      "extensions-page-filter-all3",
      "Installed1",
      "Available2",
      "extensions-page-filter-built-in2",
      "extensions-page-filter-linked1",
    ]);

    clickFilter("extensions-page-filter-linked");
    expect(sections()).toEqual([
      { title: "Available", cards: ["verse-art · From ext.example.com"] },
    ]);

    clickFilter("Installed");
    expect(sections()).toEqual([
      { title: "Installed", cards: ["audio · extension-info-built-in"] },
    ]);
  });

  it("says when nothing matches a search", () => {
    renderPage([builtIn("audio", true)]);
    const input = container.querySelector<HTMLInputElement>(
      'input[type="search"]'
    )!;

    act(() => {
      input.value = "nothing like it";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });

    expect(sections()).toEqual([]);
    expect(container.querySelector('[role="status"]')?.textContent).toBe(
      "extensions-search-no-matches"
    );
  });

  it("clears a search with the ×, which shows only once something is typed", () => {
    renderPage([builtIn("audio", true)]);
    const input = container.querySelector<HTMLInputElement>(
      'input[type="search"]'
    )!;
    const clear = () =>
      container.querySelector<HTMLButtonElement>(".sb-search-clear-button");
    expect(clear()).toBeNull();

    act(() => {
      input.value = "nothing like it";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => clear()!.click());

    expect(input.value).toBe("");
    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      "(1)"
    );
    expect(sections()).not.toEqual([]);
    expect(clear()).toBeNull();
    expect(document.activeElement).toBe(input);
  });

  it("opens an extension's page from its card", () => {
    const state = renderPage([
      builtIn("audio", true),
      linked("verse-art", false),
    ]);

    act(() =>
      [...container.querySelectorAll<HTMLButtonElement>(".sb-extensions-card")]
        .find((card) => card.textContent?.includes("verse-art"))!
        .click()
    );

    expect(state.openExtensions).toHaveBeenCalledWith("verse-art");
    expect(
      container.querySelector(".sb-extension-info-title")?.textContent
    ).toBe("verse-art");
    expect(container.querySelector(".sb-extensions-card")).toBeNull();
  });

  it("installs from a page laid out with Install beside the extension", () => {
    const state = renderPage([linked("verse-art", false)]);
    act(() => state.openExtensions("verse-art"));

    const install = button(
      ".sb-extension-info-hero-actions .sb-extension-info-install"
    );
    expect(install).not.toBeNull();
    // What it can do is listed before it's installed, and nothing to manage.
    expect(
      container.querySelector(".sb-extension-consent-card")
    ).not.toBeNull();
    expect(container.querySelector('[role="tab"]')).toBeNull();

    act(() => install!.click());

    expect(state.extensions.loadExtension).toHaveBeenCalledWith(
      linked("verse-art", false).extension
    );
  });

  it("puts an installed extension's tabs down the side, with Uninstall at the top", () => {
    const state = renderPage([linked("verse-art", true)]);
    act(() => {
      state.extensions.sandboxPermissions.value = {
        "verse-art": {
          required: ["reading:position"],
          optional: ["notes:read"],
          granted: ["reading:position"],
          network: [],
          version: "1.2.0",
          sourceHost: "ext.example.com",
        },
      };
      state.openExtensions("verse-art");
    });

    const tablist = container.querySelector('[role="tablist"]');
    expect(tablist?.getAttribute("aria-orientation")).toBe("vertical");
    expect(
      [...tablist!.querySelectorAll('[role="tab"]')].map((tab) => tab.id)
    ).toEqual([
      "sb-extension-info-tab-about",
      "sb-extension-info-tab-permissions",
    ]);

    const uninstall = button(
      ".sb-extension-info-hero .sb-extension-info-uninstall"
    );
    expect(uninstall?.textContent).toBe("Uninstall");
    act(() => uninstall!.click());

    expect(state.extensions.unloadExtension).toHaveBeenCalledWith("verse-art");
  });

  it("links to the extension documentation from the web toolbar", () => {
    renderPage([builtIn("audio", true)]);

    const docsLink = container.querySelector(
      ".sb-extensions-page-toolbar-actions a"
    );
    expect(docsLink?.getAttribute("href")).toBe(extensionDocsUrl);
  });

  it("offers no way to add extensions from a link in the iPhone and Android apps", () => {
    vi.stubEnv("MODE", "native");
    onTestFinished(() => void vi.unstubAllEnvs());
    renderPage([builtIn("audio", true)]);

    const actions = [
      ...container.querySelectorAll(".sb-extensions-page-toolbar-actions > *"),
    ];
    // With only built-in extensions, "Made by" has nothing to choose between.
    expect(filterCounts()).toEqual([
      "extensions-page-filter-all1",
      "Installed1",
      "Available0",
    ]);
    expect(container.textContent).not.toContain("extensions-page-made-by");
    // Only the link to the docs is left.
    expect(actions.map((el) => el.getAttribute("href"))).toEqual([
      extensionDocsUrl,
    ]);
  });

  it("uses only approved picks in rank order and falls back to initials when artwork fails", () => {
    const state = createMockState([]);
    const hosted = (id: string, rank: number) => ({
      id,
      entry: null,
      pin: null,
      installed: false,
      discoverable: true,
      listing: {
        kind: "hosted",
        id,
        releaseId: "a".repeat(64),
        translations: {
          en: { title: "River Guide", description: "Study locations" },
        },
        editorial: {
          category: "visual",
          feature: {
            rank,
            artwork: "https://example.org/art.png",
            copy: { en: "Explore rivers" },
          },
        },
      },
    });
    const local = (id: string, discoverable: boolean) => ({
      id,
      entry: builtIn(id, !discoverable),
      pin: null,
      installed: !discoverable,
      hidden: !discoverable,
      discoverable,
      listing: null,
    });
    Object.assign(state.extensions, {
      getRegistryCatalog: () => [
        hosted("second", 2),
        local("bible-stack", true),
        local("find-the-verse-extension", false),
        hosted("first", 1),
      ],
    });
    act(() => render(<ExtensionsPage state={state} />, container));
    expect(
      [...container.querySelectorAll<HTMLElement>("[data-pick]")].map(
        (el) => el.dataset.pick
      )
    ).toEqual(["first", "second"]);
    const first = button('[data-pick="first"]')!;
    act(() => {
      first.querySelector("img")!.dispatchEvent(new Event("error"));
    });
    expect(first.querySelector(".sb-extension-consent-tile")?.textContent).toBe(
      "RG"
    );
    expect(filterCounts()[0]).toBe("extensions-page-filter-all2");
    expect(button('[data-store-id="find-the-verse-extension"]')).toBeTruthy();
    expect(state.extensions.loadExtension).not.toHaveBeenCalled();
  });

  it("combines available and category filters and keeps them when returning from details", () => {
    const state = renderPage([
      builtIn("bible-stack", false),
      builtIn("scripture-map", true),
      builtIn("find-the-verse-extension", false),
    ]);
    act(() => button(".sb-store-category")!.click());
    clickFilter("Available");
    const card = button(".sb-extensions-card")!;
    expect(card.dataset.storeId).toBe("bible-stack");
    expect(container.querySelectorAll(".sb-extensions-card")).toHaveLength(1);
    act(() => {
      card.focus();
      card.click();
    });
    act(() => state.openExtensions());
    expect(document.activeElement).toBe(button(".sb-extensions-card"));
    expect(container.querySelector(".sb-featured")).toBeNull();
    expect(filterCounts().slice(0, 3)).toEqual([
      "extensions-page-filter-all2",
      "Installed1",
      "Available1",
    ]);
    act(() => button(".sb-store-results button")!.click());
    expect(document.activeElement).toBe(container.querySelector("input"));
    expect(container.querySelectorAll("[data-pick]")).toHaveLength(2);
  });

  it("uses regional fallback for listing and featured text and normalizes localized searches", () => {
    ui.language = "fr-CA";
    onTestFinished(() => {
      ui.language = "en";
    });
    const state = createMockState([]);
    const id = "https://example.org/author/#guide";
    const listing = {
      kind: "hosted",
      id,
      releaseId: "b".repeat(64),
      editorial: {
        category: "study",
        feature: {
          rank: 1,
          artwork: "https://example.org/feature.png",
          copy: { en: "Try this", fr: "À découvrir" },
        },
      },
      translations: {
        en: { title: "Tour", description: "Places" },
        fr: { title: "Parcours", description: "Rivières et lieux" },
      },
    };
    Object.assign(state.extensions, {
      getRegistryCatalog: () => [
        {
          id,
          listing,
          pin: null,
          installed: false,
          entry: null,
          discoverable: true,
        },
      ],
    });
    act(() => render(<ExtensionsPage state={state} />, container));
    expect(button("[data-pick]")?.textContent).toContain("À découvrir");
    const input = container.querySelector("input")!;
    act(() => {
      input.value = "RIVIE\u0300RES";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(button(".sb-extensions-card")?.textContent).toContain("Parcours");
    expect(button("[data-pick]")).toBeNull();
  });

  it("uses bundled artwork without a network request or retry when no registry is configured", async () => {
    const state = createMockState([builtIn("bible-stack", false)]);
    const registry = createExtensionRegistry(null);
    Object.assign(state.extensions, { registry });
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    onTestFinished(() => fetchSpy.mockRestore());
    await act(async () => {
      render(<ExtensionsPage state={state} />, container);
      await registry.refresh();
    });
    expect(
      container.querySelector(".sb-featured img")?.getAttribute("src")
    ).toBeTruthy();
    expect(container.querySelector(".sb-store-status")).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
  it("refreshes the static catalog, retains stale editorial choices and withdraws them on an empty response", async () => {
    const baseUrl = "https://catalog.example.org/reader/";
    const entries = [
      builtIn("bible-stack", false),
      builtIn("find-the-verse-extension", false),
    ];
    const state = createMockState(entries);
    const catalog = {
      schemaVersion: 1,
      listings: [
        {
          schemaVersion: 1,
          kind: "builtin",
          id: "find-the-verse-extension",
          editorial: {
            category: "study",
            feature: {
              rank: 0,
              copy: { en: "Try the game" },
              artwork: baseUrl + "game.png",
            },
          },
        },
      ],
    };
    const fetchCatalog = vi
      .fn()
      .mockResolvedValueOnce(Response.json(catalog))
      .mockRejectedValueOnce(new Error("Offline"))
      .mockResolvedValueOnce(Response.json({ schemaVersion: 1, listings: [] }));
    const entriesByUrl = new Map<string, Response>();
    vi.stubGlobal("caches", {
      open: async () => ({
        match: async (url: string) => entriesByUrl.get(url)?.clone(),
        put: async (url: string, response: Response) => {
          entriesByUrl.set(url, response);
        },
      }),
    });
    vi.stubGlobal("fetch", fetchCatalog);
    onTestFinished(() => {
      vi.unstubAllGlobals();
      localStorage.clear();
    });
    let registry = createExtensionRegistry(baseUrl);
    const extensions = {
      registry,
      getRegistryCatalog: () =>
        mergeRegistryCatalog(entries, registry.listings.value, {}, () => false),
    };
    Object.assign(state.extensions, extensions);
    act(() => render(<ExtensionsPage state={state} />, container));
    const picks = () =>
      [...container.querySelectorAll<HTMLElement>("[data-pick]")].map(
        (el) => el.dataset.pick
      );
    expect(picks()).toEqual([]);
    expect(button('[data-store-id="bible-stack"]')).toBeTruthy();
    let initial: Promise<boolean>;
    act(() => {
      initial = registry.refresh();
    });
    expect(registry.status.value).toBe("loading");
    expect(button('[data-store-id="bible-stack"]')).toBeTruthy();
    expect(picks()).toEqual([]);
    await act(async () => {
      await initial;
    });
    expect(fetchCatalog.mock.calls[0]?.[0]).toBe(baseUrl + "catalog.json");
    expect(picks()).toEqual(["find-the-verse-extension"]);
    expect(
      container.querySelector(".sb-featured img")?.getAttribute("src")
    ).toBe(baseUrl + "game.png");
    expect(container.textContent).toContain("Try the game");
    act(() => render(null, container));
    registry = createExtensionRegistry(baseUrl);
    Object.assign(state.extensions, { registry });
    act(() => render(<ExtensionsPage state={state} />, container));
    await act(async () => {
      await registry.refresh();
    });
    await vi.waitFor(() => expect(registry.status.value).toBe("stale"));
    expect(picks()).toEqual(["find-the-verse-extension"]);
    await act(async () => {
      button(".sb-store-status button")!.click();
      await registry.refresh();
    });
    expect(registry.status.value).toBe("ready");
    expect(picks()).toEqual([]);
    expect(button('[data-store-id="bible-stack"]')).toBeNull();
    expect(container.querySelector(".sb-store-status")).toBeNull();
    expect(state.extensions.loadExtension).not.toHaveBeenCalled();
    expect(fetchCatalog).toHaveBeenCalledTimes(3);
    // The empty snapshot is authoritative during a retry and after a cold restart.
    act(() => render(null, container));
    registry = createExtensionRegistry(baseUrl);
    Object.assign(state.extensions, { registry });
    act(() => render(<ExtensionsPage state={state} />, container));
    await vi.waitFor(() => expect(registry.status.value).toBe("stale"));
    expect(picks()).toEqual([]);
    fetchCatalog.mockRejectedValueOnce(new Error("Offline"));
    let retry: Promise<boolean>;
    act(() => {
      retry = registry.refresh();
    });
    expect(registry.status.value).toBe("loading");
    expect(picks()).toEqual([]);
    await act(async () => {
      await retry;
    });
    await vi.waitFor(() => expect(registry.status.value).toBe("stale"));
    expect(button('[data-store-id="bible-stack"]')).toBeNull();
  });

  it("never promotes a hidden pick or revives a bundled pick omitted by the catalog", () => {
    const entries = [
      builtIn("bible-stack", false),
      builtIn("find-the-verse-extension", true),
    ];
    const state = createMockState(entries);
    const listings = [
      {
        schemaVersion: 1,
        kind: "builtin",
        id: "find-the-verse-extension",
        editorial: {
          category: "games",
          feature: {
            rank: 1,
            copy: { en: "Play" },
            artwork: "https://example.org/game.png",
          },
        },
      },
    ] as const;
    Object.assign(state.extensions, {
      registry: {
        status: signal("ready"),
        hasCatalog: signal(true),
        listings: signal(listings),
      },
      getRegistryCatalog: () =>
        mergeRegistryCatalog(
          entries,
          listings,
          {},
          (id) => id === "find-the-verse-extension"
        ),
    });
    act(() => render(<ExtensionsPage state={state} />, container));
    expect(container.querySelector(".sb-featured")).toBeNull();
    expect(filterCounts()[0]).toBe("extensions-page-filter-all0");
    clickFilter("Installed");
    expect(button(".sb-extensions-card")?.dataset.storeId).toBe(
      "find-the-verse-extension"
    );
  });

  it("searches installed direct and unlisted entries on All without exposing hidden matches", () => {
    const entries = [
      linked("guide-direct", true),
      { ...linked("guide-store", true), registryReleaseId: "a".repeat(64) },
      linked("guide-hidden", true),
    ];
    const state = createMockState(entries);
    Object.assign(state.extensions, {
      getRegistryCatalog: () =>
        mergeRegistryCatalog(entries, [], {}, (id) => id === "guide-hidden"),
    });
    act(() => render(<ExtensionsPage state={state} />, container));
    const input = container.querySelector("input")!;
    act(() => {
      input.value = "guide";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(filterCounts().slice(0, 3)).toEqual([
      "extensions-page-filter-all2",
      "Installed3",
      "Available0",
    ]);
    expect(button('[data-store-id="guide-direct"]')).toBeTruthy();
    expect(button('[data-store-id="guide-store"]')).toBeTruthy();
    expect(button('[data-store-id="guide-hidden"]')).toBeNull();
    clickFilter("Installed");
    expect(button('[data-store-id="guide-hidden"]')).toBeTruthy();
  });

  it("clears a removed detail during refresh and does not reopen it when it returns", () => {
    const entry = linked("guide", true);
    const state = createMockState([entry]);
    Object.assign(state.extensions, {
      registry: { status: signal("loading") },
      getRegistryCatalog: () =>
        mergeRegistryCatalog(
          state.extensions.extensions.value,
          [],
          {},
          () => false
        ),
    });
    act(() => render(<ExtensionsPage state={state} />, container));
    act(() => button('[data-store-id="guide"]')!.click());
    expect(state.extensionsPageEntryId.value).toBe("guide");
    act(() => {
      state.extensions.extensions.value = [];
    });
    expect(state.extensionsPageEntryId.value).toBeNull();
    act(() => {
      state.extensions.extensions.value = [entry];
    });
    expect(button('[data-store-id="guide"]')).toBeTruthy();
  });

  it("waits for the initial catalog before clearing a missing deep link", () => {
    const state = createMockState([]);
    const status = signal("idle");
    Object.assign(state.extensions, { registry: { status } });
    state.openExtensions("guide");
    act(() => render(<ExtensionsPage state={state} />, container));
    expect(container.textContent).not.toContain("No extensions available.");
    act(() => {
      status.value = "loading";
    });
    expect(state.extensionsPageEntryId.value).toBe("guide");
    act(() => {
      status.value = "ready";
    });
    expect(state.extensionsPageEntryId.value).toBeNull();
  });

  it("keeps an unsupported saved release removable without opening another version", () => {
    const id = "https://example.org/author/#guide";
    const state = createMockState([]);
    const getRelease = vi.fn();
    Object.assign(state.extensions, {
      registry: {
        baseUrl: "https://registry.example.org/",
        status: signal("ready"),
        getRelease,
      },
      getRegistryCatalog: () =>
        mergeRegistryCatalog(
          [],
          [],
          { [id]: "registry:v2:unknown" },
          () => false
        ),
    });
    act(() => render(<ExtensionsPage state={state} />, container));
    expect(container.textContent).toContain("extensions-store-source");
    act(() => button(".sb-extensions-card")!.click());
    expect(container.textContent).toContain("store-release-unavailable");
    expect(getRelease).not.toHaveBeenCalled();
    act(() => button(".sb-extension-info-uninstall")!.click());
    expect(state.extensions.unloadExtension).toHaveBeenCalledWith(id);
  });

  it("keeps offline pins distinct from the listing for a replacement release", () => {
    const state = createMockState([]);
    const id = "https://example.org/author/#guide";
    const pin = {
      baseUrl: "https://catalog.example.org/",
      releaseId: "a".repeat(64),
      publisherId: "publisher",
    };
    const listing = {
      kind: "hosted",
      id,
      releaseId: "b".repeat(64),
      icon: "https://example.org/new.png",
      editorial: { category: "tools" },
      translations: {
        en: { title: "Next release", description: "New version" },
      },
    };
    Object.assign(state.extensions, {
      getRegistryCatalog: () => [
        { id, listing, pin, installed: true, entry: null, discoverable: true },
      ],
    });
    act(() => render(<ExtensionsPage state={state} />, container));
    expect(
      container.querySelector(".sb-extensions-card-name")?.textContent
    ).toBe("guide");
    expect(container.textContent).not.toContain("New version");
    expect(container.querySelector(".sb-extensions-card img")).toBeNull();
    expect(container.textContent).toContain("extensions-store-source");
  });
  it("keeps local entries usable while loading, offline or showing cached data, and retries", () => {
    const state = createMockState([builtIn("audio", true)]);
    const registry = { status: signal("loading"), refresh: vi.fn() };
    Object.assign(state.extensions, { registry });
    act(() => render(<ExtensionsPage state={state} />, container));
    expect(container.textContent).toContain("extensions-store-loading");
    expect(button(".sb-store-status button")).toBeNull();
    for (const status of ["error", "stale"]) {
      act(() => {
        registry.status.value = status;
      });
      expect(container.textContent).toContain(
        status === "error"
          ? "extensions-store-offline"
          : "extensions-store-stale"
      );
      expect(button(".sb-extensions-card")).toBeTruthy();
      act(() => button(".sb-store-status button")!.click());
    }
    expect(registry.refresh).toHaveBeenCalledTimes(2);
  });

  it("removes manual link entry on the web", () => {
    renderPage([builtIn("audio", true)]);
    expect(container.textContent).not.toContain("extensions-page-add-link");
    expect(
      container.querySelector(
        '.sb-extensions-add-link-button, input[type="url"]'
      )
    ).toBeNull();
  });

  describe("verification", () => {
    const flush = () => act(async () => {});
    const VERIFIED_AT = new Date(2026, 9, 30, 14, 5).getTime();
    let modalContainer: HTMLDivElement;

    beforeEach(() => {
      modalContainer = document.createElement("div");
      document.body.appendChild(modalContainer);
    });

    afterEach(() => {
      render(null, modalContainer);
      modalContainer.remove();
    });

    /** The reviews record as the records server answers for it. */
    function createReviews(
      stored: Record<string, unknown>,
      options: { admin?: boolean; refuseWrites?: boolean } = {}
    ) {
      const os = {
        getData: vi.fn(async (_recordName: string, address: string) =>
          address in stored
            ? { success: true, data: stored[address] }
            : { success: false, errorCode: "data_not_found" }
        ),
        recordData: vi.fn(
          async (_recordKey: string, address: string, data: unknown) => {
            if (options.refuseWrites) {
              return { success: false, errorCode: "not_authorized" };
            }
            stored[address] = data;
            return { success: true };
          }
        ),
        isRecordAdmin: vi.fn().mockResolvedValue(options.admin ?? false),
      };
      const reviews = createExtensionReviewsManager(
        os as unknown as Parameters<typeof createExtensionReviewsManager>[0],
        { userId: signal<string | null>("user-1") },
        "seed-bible-reviews"
      );
      return { os, reviews };
    }

    /** Opens verse-art's page with a real modal manager behind it. */
    async function openVerseArt(reviews: ExtensionReviewsManager) {
      const state = renderPage([linked("verse-art", false)], reviews);
      const modals = createModalManager();
      state.modals = modals as unknown as typeof state.modals;
      act(() => state.openExtensions("verse-art"));
      await flush();
      return modals;
    }

    /** Shows whichever modal is open, as the app's modal host would. */
    async function renderModal(modals: ReturnType<typeof createModalManager>) {
      const modal = modals.modals.value.at(-1);
      act(() => {
        render(
          modal ? <>{modal.content({ t: (key) => key })}</> : null,
          modalContainer
        );
      });
      await flush();
    }

    const badges = (root: ParentNode) =>
      [...root.querySelectorAll(".sb-extension-review-badge")].map(
        (badge) => badge.textContent
      );
    const notice = () =>
      container.querySelector(".sb-extension-consent-notice")?.textContent;
    const buttonNamed = (root: ParentNode, label: string) =>
      [...root.querySelectorAll<HTMLButtonElement>("button")].find((item) =>
        item.textContent?.includes(label)
      );
    const field = <T extends HTMLElement>(name: string) =>
      modalContainer.querySelector<T>(`[name="${name}"]`)!;
    const type = (
      element: HTMLInputElement | HTMLTextAreaElement,
      value: string
    ) =>
      act(() => {
        element.value = value;
        element.dispatchEvent(new Event("input", { bubbles: true }));
      });
    /** Submits the modal's form and lets both of its writes settle. */
    const submit = async () => {
      act(() => {
        modalContainer
          .querySelector("form")!
          .dispatchEvent(
            new Event("submit", { bubbles: true, cancelable: true })
          );
      });
      for (let i = 0; i < 5; i++) {
        await flush();
      }
    };

    const cardBadges = () =>
      Object.fromEntries(
        [...container.querySelectorAll(".sb-extensions-card")].map((card) => [
          card.querySelector(".sb-extensions-card-name")?.firstChild
            ?.textContent,
          badges(card),
        ])
      );
    const hover = (badge: Element) =>
      act(() => {
        badge.dispatchEvent(new Event("pointerenter"));
      });
    const tooltip = () =>
      document.body.querySelector(".sb-extension-review-tooltip");

    it("marks the cards of verified extensions", async () => {
      const { reviews } = createReviews({
        "verse-art": { verified: true, verifiedAtMs: VERIFIED_AT },
      });
      renderPage([linked("verse-art", false), linked("other", false)], reviews);
      await flush();

      expect(cardBadges()).toEqual({
        "verse-art": ["verifiedextension-review-verified"],
        other: [],
      });
    });

    it("shows only a matching release badge and clears it immediately after an update", async () => {
      const approved = "a".repeat(64);
      const update = "b".repeat(64);
      const { reviews } = createReviews({
        "verse-art": { verified: true },
        ["registry/" + approved + "/verse-art"]: { verified: true },
      });
      const entry = linked("verse-art", true);
      const state = renderPage(
        [{ ...entry, registryReleaseId: approved }],
        reviews
      );
      await flush();
      expect(cardBadges()["verse-art"]).toEqual([
        "verifiedextension-review-verified",
      ]);
      act(() => {
        state.extensions.extensions.value = [
          { ...entry, registryReleaseId: update },
        ];
      });
      expect(cardBadges()["verse-art"]).toEqual([]);
      await flush();
      act(() => state.openExtensions("verse-art"));
      await flush();
      expect(notice()).toBe("infoextension-consent-unreviewed");
    });

    it("keeps a reviewer's release verification and notes separate from the direct ID", async () => {
      const stored: Record<string, unknown> = {
        "verse-art": { verified: true },
      };
      const { reviews } = createReviews(stored, { admin: true });
      const registryReleaseId = "a".repeat(64);
      const state = renderPage(
        [{ ...linked("verse-art", true), registryReleaseId }],
        reviews
      );
      const modals = createModalManager();
      state.modals = modals as unknown as typeof state.modals;
      act(() => state.openExtensions("verse-art"));
      await flush();
      act(() =>
        buttonNamed(container, "extension-review-mark-verified")!.click()
      );
      await renderModal(modals);
      type(field<HTMLInputElement>("verifiedAt"), "2026-10-30T14:05");
      type(
        field<HTMLTextAreaElement>("internalNotes"),
        "Checked the approved snapshot."
      );
      await submit();
      const address = "registry/" + registryReleaseId + "/verse-art";
      expect(stored[address]).toMatchObject({
        verified: true,
        verifiedAtMs: VERIFIED_AT,
      });
      expect(stored["internal/" + address]).toMatchObject({
        internalNotes: "Checked the approved snapshot.",
      });
      expect(stored["verse-art"]).toEqual({ verified: true });
    });

    it("marks every built-in extension verified, even with no reviews record", async () => {
      renderPage([builtIn("audio", true), builtIn("maps", false)]);
      await flush();

      expect(cardBadges()).toEqual({
        audio: ["verifiedextension-review-verified"],
        maps: ["verifiedextension-review-verified"],
      });
      hover(container.querySelector(".sb-extension-review-badge")!);
      expect(tooltip()?.textContent).toBe("extension-review-verified-built-in");
    });

    it("keeps a built-in extension verified whatever the record says", async () => {
      const { os, reviews } = createReviews({ maps: { verified: false } });
      renderPage([builtIn("maps", false)], reviews);
      await flush();

      expect(cardBadges()).toEqual({
        maps: ["verifiedextension-review-verified"],
      });
      expect(os.getData).not.toHaveBeenCalled();
    });

    it("gives admins nothing to change on a built-in extension's page", async () => {
      const { reviews } = createReviews({}, { admin: true });
      const state = renderPage([builtIn("maps", false)], reviews);
      act(() => state.openExtensions("maps"));
      await flush();

      expect(badges(container)).toEqual(["verifiedextension-review-verified"]);
      expect(
        container.querySelector(".sb-extension-review-controls")
      ).toBeNull();
    });

    it("shows when it was verified and the public notes on hovering over the mark", async () => {
      const { reviews } = createReviews({
        "verse-art": {
          verified: true,
          verifiedAtMs: VERIFIED_AT,
          publicNotes: "Published by the Verse Art team.",
        },
      });
      renderPage([linked("verse-art", false)], reviews);
      await flush();
      const badge = container.querySelector(".sb-extension-review-badge")!;

      act(() => {
        badge.dispatchEvent(new Event("pointerenter"));
      });
      const tooltip = () =>
        document.body.querySelector(".sb-extension-review-tooltip");
      expect(tooltip()?.textContent).toBe(
        "extension-review-verified-on Oct 30, 2026" +
          "Published by the Verse Art team."
      );

      act(() => {
        badge.dispatchEvent(new Event("pointerleave"));
      });
      expect(tooltip()).toBeNull();
    });

    it("says a verified extension has been verified, instead of warning", async () => {
      const { reviews } = createReviews({
        "verse-art": { verified: true, verifiedAtMs: VERIFIED_AT },
      });
      await openVerseArt(reviews);

      expect(notice()).toBe("verifiedextension-consent-verified");
    });

    it("warns about an extension nobody has verified", async () => {
      const { reviews } = createReviews({});
      await openVerseArt(reviews);

      expect(notice()).toBe("infoextension-consent-unreviewed");
    });

    it("hides the verification controls from anyone but an admin", async () => {
      const { reviews } = createReviews({});
      await openVerseArt(reviews);

      expect(
        container.querySelector(".sb-extension-review-controls")
      ).toBeNull();
    });

    it("names each box in the verification form by its label, with the hints read out with it", async () => {
      const { reviews } = createReviews({}, { admin: true });
      const modals = await openVerseArt(reviews);
      act(() =>
        buttonNamed(container, "extension-review-mark-verified")!.click()
      );
      await renderModal(modals);

      const box = (name: string) =>
        field<HTMLInputElement | HTMLTextAreaElement>(name);
      expect(box("verifiedAt").labels?.[0]?.textContent).toContain(
        "extension-review-modal-verified-at"
      );
      expect(box("publicNotes").labels?.[0]?.textContent).toContain(
        "extension-review-modal-public-notes"
      );
      expect(box("internalNotes").tagName).toBe("TEXTAREA");
      const hint = (name: string) =>
        document.getElementById(
          box(name).getAttribute("aria-describedby")!.split(" ")[0]!
        )?.textContent;
      expect(hint("publicNotes")).toContain(
        "extension-review-modal-public-notes-hint"
      );
      expect(hint("internalNotes")).toContain(
        "extension-review-modal-internal-notes-hint"
      );
    });

    it("lets an admin mark an extension verified, with when and their notes", async () => {
      const stored: Record<string, unknown> = {};
      const { os, reviews } = createReviews(stored, { admin: true });
      const modals = await openVerseArt(reviews);
      expect(
        container.querySelector(".sb-extension-review-controls input")
      ).toBeNull();

      act(() =>
        buttonNamed(container, "extension-review-mark-verified")!.click()
      );
      await renderModal(modals);

      type(field<HTMLInputElement>("verifiedAt"), "2026-10-30T14:05");
      type(
        field<HTMLTextAreaElement>("publicNotes"),
        "Published by the Verse Art team."
      );
      type(
        field<HTMLTextAreaElement>("internalNotes"),
        "Checked the publisher's domain."
      );
      await submit();

      expect(stored["verse-art"]).toMatchObject({
        verified: true,
        verifiedAtMs: VERIFIED_AT,
        publicNotes: "Published by the Verse Art team.",
      });
      expect(stored["internal/verse-art"]).toMatchObject({
        internalNotes: "Checked the publisher's domain.",
      });
      expect(os.recordData).toHaveBeenCalledWith(
        "seed-bible-reviews",
        "internal/verse-art",
        expect.anything(),
        { marker: "private" }
      );
      expect(modals.modals.value).toEqual([]);
      expect(badges(container)).toEqual(["verifiedextension-review-verified"]);
      expect(notice()).toBe("verifiedextension-consent-verified");
      expect(
        container.querySelector(".sb-extension-review-controls-note")
          ?.textContent
      ).toBe("extension-review-admin-verified-on Oct 30, 2026");
    });

    it("fills in an existing verification when an admin edits it", async () => {
      const { reviews } = createReviews(
        {
          "verse-art": {
            verified: true,
            verifiedAtMs: VERIFIED_AT,
            publicNotes: "Published by the Verse Art team.",
          },
          "internal/verse-art": {
            internalNotes: "Checked the publisher's domain.",
          },
        },
        { admin: true }
      );
      const modals = await openVerseArt(reviews);

      act(() => buttonNamed(container, "extension-review-edit")!.click());
      await renderModal(modals);

      expect(field<HTMLInputElement>("verifiedAt").value).toBe(
        "2026-10-30T14:05"
      );
      expect(field<HTMLTextAreaElement>("publicNotes").value).toBe(
        "Published by the Verse Art team."
      );
      expect(field<HTMLTextAreaElement>("internalNotes").value).toBe(
        "Checked the publisher's domain."
      );
    });

    it("won't save over internal notes it couldn't read", async () => {
      const { os, reviews } = createReviews({}, { admin: true });
      os.getData.mockImplementation(
        async (_recordName: string, address: string) =>
          address.startsWith("internal/")
            ? { success: false, errorCode: "server_error" }
            : { success: false, errorCode: "data_not_found" }
      );
      const modals = await openVerseArt(reviews);

      act(() =>
        buttonNamed(container, "extension-review-mark-verified")!.click()
      );
      await renderModal(modals);

      expect(modalContainer.querySelector('[role="alert"]')?.textContent).toBe(
        "extension-review-modal-internal-notes-failed"
      );
      expect(
        buttonNamed(modalContainer, "extension-review-mark-verified")!.disabled
      ).toBe(true);
    });

    it("keeps the modal open and says so when the record refuses", async () => {
      const { reviews } = createReviews(
        {},
        { admin: true, refuseWrites: true }
      );
      const modals = await openVerseArt(reviews);

      act(() =>
        buttonNamed(container, "extension-review-mark-verified")!.click()
      );
      await renderModal(modals);
      await submit();
      await renderModal(modals);

      expect(modals.modals.value).toHaveLength(1);
      expect(modalContainer.querySelector('[role="alert"]')?.textContent).toBe(
        "extension-review-admin-save-failed"
      );
      expect(badges(container)).toEqual([]);
    });

    it("lets an admin take the mark away", async () => {
      const stored: Record<string, unknown> = {
        "verse-art": { verified: true, verifiedAtMs: VERIFIED_AT },
      };
      const { reviews } = createReviews(stored, { admin: true });
      await openVerseArt(reviews);

      await act(async () => {
        buttonNamed(container, "extension-review-unverify")!.click();
      });
      await flush();

      expect(stored["verse-art"]).toMatchObject({ verified: false });
      expect(badges(container)).toEqual([]);
      expect(notice()).toBe("infoextension-consent-unreviewed");
    });

    const controlsNote = () =>
      container.querySelector(".sb-extension-review-controls-note")
        ?.textContent;

    it("doesn't offer to verify an extension until its verification has loaded", async () => {
      const { os, reviews } = createReviews(
        {
          "verse-art": {
            verified: true,
            verifiedAtMs: VERIFIED_AT,
            publicNotes: "Published by the Verse Art team.",
          },
        },
        { admin: true }
      );
      let answer!: () => void;
      const realGetData = os.getData.getMockImplementation()!;
      os.getData.mockImplementationOnce(
        (recordName: string, address: string) =>
          new Promise((resolve) => {
            answer = () => resolve(realGetData(recordName, address));
          })
      );
      await openVerseArt(reviews);

      expect(controlsNote()).toBe("extension-review-admin-loading");
      expect(
        buttonNamed(container, "extension-review-mark-verified")
      ).toBeUndefined();

      answer();
      await flush();
      await flush();

      expect(controlsNote()).toBe(
        "extension-review-admin-verified-on Oct 30, 2026"
      );
      expect(buttonNamed(container, "extension-review-edit")).toBeDefined();
    });

    it("says when an extension's verification couldn't be checked, and tries again", async () => {
      const { os, reviews } = createReviews(
        { "verse-art": { verified: true, verifiedAtMs: VERIFIED_AT } },
        { admin: true }
      );
      os.getData.mockImplementationOnce(async () => {
        throw new Error("offline");
      });
      await openVerseArt(reviews);

      expect(
        container.querySelector(".sb-extension-review-controls [role='alert']")
          ?.textContent
      ).toBe("extension-review-admin-load-failed");
      expect(
        buttonNamed(container, "extension-review-mark-verified")
      ).toBeUndefined();

      await act(async () => {
        buttonNamed(container, "try-again")!.click();
      });
      await flush();

      expect(controlsNote()).toBe(
        "extension-review-admin-verified-on Oct 30, 2026"
      );
    });

    it("shows when and why it was verified on the page, for anyone who can't hover", async () => {
      const { reviews } = createReviews({
        "verse-art": {
          verified: true,
          verifiedAtMs: VERIFIED_AT,
          publicNotes: "Published by the Verse Art team.",
        },
      });
      await openVerseArt(reviews);

      expect(
        container.querySelector(".sb-extension-review-detail")?.textContent
      ).toBe(
        "extension-review-verified-on Oct 30, 2026" +
          "Published by the Verse Art team."
      );
    });

    it("opens the mark's details on keyboard focus and on a tap, on the extension's page", async () => {
      const { reviews } = createReviews({
        "verse-art": {
          verified: true,
          verifiedAtMs: VERIFIED_AT,
          publicNotes: "Published by the Verse Art team.",
        },
      });
      await openVerseArt(reviews);
      const badge = container.querySelector<HTMLElement>(
        ".sb-extension-info-title-row .sb-extension-review-badge"
      )!;
      const description = document.getElementById(
        badge.getAttribute("aria-describedby")!
      );

      expect(badge.getAttribute("tabindex")).toBe("0");
      expect(description?.textContent).toBe(
        "extension-review-verified-on Oct 30, 2026. " +
          "Published by the Verse Art team."
      );

      act(() => badge.focus());
      expect(tooltip()).not.toBeNull();
      act(() => badge.blur());
      expect(tooltip()).toBeNull();

      act(() => badge.click());
      expect(tooltip()).not.toBeNull();
      act(() => badge.click());
      expect(tooltip()).toBeNull();
    });
  });
});
