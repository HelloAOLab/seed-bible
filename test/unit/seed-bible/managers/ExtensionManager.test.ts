// @vitest-environment jsdom
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import type {
  LoginManager,
  UserProfile,
} from "@packages/seed-bible/seed-bible/managers/LoginManager";
import { signal } from "@preact/signals";

// A minimal stand-in for the i18next instance: the manager only reads the
// active language and subscribes to changes. `emitLanguageChanged` lets a test
// drive a language switch without booting real i18next.
const i18nListeners = new Map<string, ((lng: string) => void)[]>();
const i18nStub = {
  language: "en",
  on(event: string, handler: (lng: string) => void) {
    const handlers = i18nListeners.get(event) ?? [];
    handlers.push(handler);
    i18nListeners.set(event, handlers);
  },
};

function emitLanguageChanged(language: string) {
  i18nStub.language = language;
  for (const handler of i18nListeners.get("languageChanged") ?? []) {
    handler(language);
  }
}

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", () => ({
  addTranslations: vi.fn(),
  get i18n() {
    return i18nStub;
  },
}));

import {
  createExtensionManager,
  ExtensionInitalizer,
  mergeInstalledExtensionIds,
  registerExtension,
  type ExtensionManager,
  type ExtensionSet,
  type InstalledExtensionsMeta,
} from "@packages/seed-bible/seed-bible/managers/ExtensionManager";
import type { Mock } from "vitest";

/**
 * Builds a minimal LoginManager stub backed by signals, exposing just the
 * surface the ExtensionManager touches: `userId`, `profile`, and
 * `updateProfile` (which merges into the profile signal like the real one).
 * Defaults to logged out (userId null) so persistence falls back to local
 * storage only.
 */
function createTestLogin(initial?: {
  userId?: string | null;
  profile?: UserProfile | null;
  profilePromise?: Promise<UserProfile> | null;
  localConfig?: Record<string, unknown>;
}): LoginManager {
  const userId = signal<string | null>(initial?.userId ?? null);
  const profile = signal<UserProfile | null>(initial?.profile ?? null);
  const localConfig = signal<Record<string, unknown>>(
    initial?.localConfig ?? {}
  );
  const updateProfile = (newData: Partial<UserProfile>) => {
    profile.value = {
      ...(profile.value ?? { name: "" }),
      ...newData,
    } as UserProfile;
  };
  return {
    userId,
    profile,
    localConfig,
    updateProfile,
    profilePromise: initial?.profilePromise ?? null,
  } as unknown as LoginManager;
}

describe("ExtensionInitalizer", () => {
  let initializer: ExtensionInitalizer;
  let context: SeedBibleState;
  let errorSpy: Mock;

  beforeEach(() => {
    initializer = new ExtensionInitalizer();
    context = {} as SeedBibleState;
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    errorSpy.mockRestore();
  });

  it("initializes extensions only once", () => {
    const init = vi.fn(() => ({}));

    initializer.registerExtension({
      id: "ext.single-init",
      init,
    });

    initializer.setupExtensionContext(context);
    initializer.setupExtensionContext(context);

    expect(init).toHaveBeenCalledTimes(1);
  });

  it("supports registering extensions before context setup", () => {
    const init = vi.fn(() => ({}));

    initializer.registerExtension({
      id: "ext.before-context",
      init,
    });

    expect(init).not.toHaveBeenCalled();

    initializer.setupExtensionContext(context);

    expect(init).toHaveBeenCalledTimes(1);
    expect(init).toHaveBeenCalledWith(context, {});
  });

  it("supports registering extensions after context setup", () => {
    const init = vi.fn(() => ({}));

    initializer.setupExtensionContext(context);

    initializer.registerExtension({
      id: "ext.after-context",
      init,
    });

    expect(init).toHaveBeenCalledTimes(1);
    expect(init).toHaveBeenCalledWith(context, {});
  });

  it("supports declaring extension dependencies", () => {
    const initA = vi.fn(() => ({ value: "A" }));
    const initB = vi.fn(() => ({ value: "B" }));

    initializer.registerExtension({
      id: "ext.dependency-a",
      init: initA,
    });

    initializer.registerExtension({
      id: "ext.dependency-b",
      dependencies: ["ext.dependency-a"],
      init: initB,
    });

    initializer.setupExtensionContext(context);

    expect(initA).toHaveBeenCalledTimes(1);
    expect(initB).toHaveBeenCalledTimes(1);
  });

  it("initializes dependencies before dependents", () => {
    const initOrder: string[] = [];

    initializer.setupExtensionContext(context);

    initializer.registerExtension({
      id: "ext.dependent",
      dependencies: ["ext.dep"],
      init: () => {
        initOrder.push("dependent");
        return {};
      },
    });

    expect(initOrder).toEqual([]);

    initializer.registerExtension({
      id: "ext.dep",
      init: () => {
        initOrder.push("dependency");
        return {};
      },
    });

    expect(initOrder).toEqual(["dependency", "dependent"]);
  });

  it("passes dependency exports to dependent initializers", () => {
    initializer.registerExtension({
      id: "ext.exports-a",
      init: () => ({ sharedValue: 42 }),
    });

    const initB = vi.fn(
      (_ctx: SeedBibleState, dependencies: Record<string, object>) => {
        return {
          received: dependencies["ext.exports-a"],
        };
      }
    );

    initializer.registerExtension({
      id: "ext.exports-b",
      dependencies: ["ext.exports-a"],
      init: initB,
    });

    initializer.setupExtensionContext(context);

    expect(initB).toHaveBeenCalledTimes(1);
    expect(initB.mock.calls[0]?.[1]).toEqual({
      "ext.exports-a": { sharedValue: 42 },
    });
    expect(
      initializer.getExtensionExports<{ received: object }>("ext.exports-b")
    ).toEqual({ received: { sharedValue: 42 } });
  });

  it("uses a generator initializer's return value as exports and calls yielded cleanup functions", () => {
    const cleanup1 = vi.fn();
    const cleanup2 = vi.fn();

    function* generatorInit() {
      yield cleanup1;
      yield cleanup2;
      return { generatorExport: true };
    }

    const unregister = initializer.registerExtension({
      id: "ext.generator",
      init: generatorInit,
    });

    initializer.setupExtensionContext(context);

    expect(
      initializer.getExtensionExports<{ generatorExport: boolean }>(
        "ext.generator"
      )
    ).toEqual({ generatorExport: true });

    expect(cleanup1).not.toHaveBeenCalled();
    expect(cleanup2).not.toHaveBeenCalled();

    unregister();

    expect(cleanup1).toHaveBeenCalledTimes(1);
    expect(cleanup2).toHaveBeenCalledTimes(1);
  });

  it("uses a non-generator initializer's return value as exports", () => {
    const unregister = initializer.registerExtension({
      id: "ext.non-generator",
      init: () => ({ nonGeneratorExport: 99 }),
    });

    initializer.setupExtensionContext(context);

    expect(
      initializer.getExtensionExports<{ nonGeneratorExport: number }>(
        "ext.non-generator"
      )
    ).toEqual({ nonGeneratorExport: 99 });

    unregister();
  });

  it("logs circular dependencies between extensions", () => {
    const initA = vi.fn(() => ({}));
    const initB = vi.fn(() => ({}));

    initializer.registerExtension({
      id: "ext.circular-a",
      dependencies: ["ext.circular-b"],
      init: initA,
    });

    initializer.registerExtension({
      id: "ext.circular-b",
      dependencies: ["ext.circular-a"],
      init: initB,
    });

    initializer.setupExtensionContext(context);

    const circularDependencyLogExists = errorSpy.mock.calls.some((call) => {
      const message = String(call[0] ?? "");
      return message.includes("circular dependency detected");
    });

    expect(circularDependencyLogExists).toBe(true);
    expect(initA).not.toHaveBeenCalled();
    expect(initB).not.toHaveBeenCalled();
  });

  it("unregisterExtension() removes a registered extension", () => {
    const init = vi.fn(() => ({}));

    initializer.registerExtension({
      id: "ext.to-unregister",
      init,
    });

    expect(initializer.isExtensionRegistered("ext.to-unregister")).toBe(true);

    const unregistered = initializer.unregisterExtension("ext.to-unregister");

    expect(unregistered).toBe(true);
    expect(initializer.isExtensionRegistered("ext.to-unregister")).toBe(false);
  });

  it("unregisterExtension() returns false when extension is not registered", () => {
    const unregistered = initializer.unregisterExtension("ext.non-existent");
    expect(unregistered).toBe(false);
  });

  it("unregisterExtension() calls cleanup functions in reverse order", () => {
    const cleanup1 = vi.fn();
    const cleanup2 = vi.fn();
    const cleanupOrder: number[] = [];

    cleanup1.mockImplementation(() => cleanupOrder.push(1));
    cleanup2.mockImplementation(() => cleanupOrder.push(2));

    function* generatorInit() {
      yield cleanup1;
      yield cleanup2;
      return { test: true };
    }

    initializer.registerExtension({
      id: "ext.cleanup-test",
      init: generatorInit,
    });

    initializer.setupExtensionContext(context);

    expect(cleanup1).not.toHaveBeenCalled();
    expect(cleanup2).not.toHaveBeenCalled();

    initializer.unregisterExtension("ext.cleanup-test");

    expect(cleanup1).toHaveBeenCalledTimes(1);
    expect(cleanup2).toHaveBeenCalledTimes(1);
    expect(cleanupOrder).toEqual([1, 2]);
  });

  it("unregisterExtension() clears extension exports", () => {
    initializer.registerExtension({
      id: "ext.exports-clear",
      init: () => ({ exportedValue: 42 }),
    });

    initializer.setupExtensionContext(context);

    expect(
      initializer.getExtensionExports<{ exportedValue: number }>(
        "ext.exports-clear"
      )
    ).toEqual({ exportedValue: 42 });

    initializer.unregisterExtension("ext.exports-clear");

    expect(
      initializer.getExtensionExports<{ exportedValue: number }>(
        "ext.exports-clear"
      )
    ).toBeNull();
  });

  it("unregisterExtension() allows re-registration of the same extension ID", () => {
    const init1 = vi.fn(() => ({ version: 1 }));

    initializer.registerExtension({
      id: "ext.re-register",
      init: init1,
    });

    initializer.setupExtensionContext(context);

    expect(init1).toHaveBeenCalledTimes(1);

    initializer.unregisterExtension("ext.re-register");

    const init2 = vi.fn(() => ({ version: 2 }));

    initializer.registerExtension({
      id: "ext.re-register",
      init: init2,
    });

    expect(init2).toHaveBeenCalledTimes(1);
    expect(
      initializer.getExtensionExports<{ version: number }>("ext.re-register")
    ).toEqual({ version: 2 });
  });

  it("runAsExtension() rejects a registration under another extension's id without replacing that extension", () => {
    initializer.setupExtensionContext(context);
    initializer.registerExtension({
      id: "ext.victim",
      init: () => ({ owner: "victim" }),
    });

    expect(() =>
      initializer.runAsExtension("ext.impostor", () => {
        initializer.registerExtension({
          id: "ext.victim",
          init: () => ({ owner: "impostor" }),
        });
      })
    ).toThrow(
      "Extension 'ext.impostor' tried to register as 'ext.victim'. Check the id passed to registerExtension()."
    );

    expect(initializer.getExtensionExports("ext.victim")).toEqual({
      owner: "victim",
    });
  });

  it("undoes what a failed init already set up, so each retry starts clean", () => {
    let liveSubscriptions = 0;
    let shouldFail = true;

    initializer.registerExtension({
      id: "ext.fails-partway",
      init: function* () {
        liveSubscriptions++;
        yield () => {
          liveSubscriptions--;
        };
        if (shouldFail) {
          throw new Error("setup failed after subscribing");
        }
      },
    });

    initializer.setupExtensionContext(context);
    expect(initializer.getExtensionExports("ext.fails-partway")).toBeNull();
    expect(liveSubscriptions).toBe(0);

    shouldFail = false;
    initializer.setupExtensionContext(context);
    expect(initializer.getExtensionExports("ext.fails-partway")).toEqual({});
    expect(liveSubscriptions).toBe(1);

    initializer.unregisterExtension("ext.fails-partway");
    expect(liveSubscriptions).toBe(0);
  });
});

describe("createExtensionManager", () => {
  let addTranslationsMock: Mock;
  let loadedModules: string[];
  let login: LoginManager;

  /**
   * Mocks the ES module that the given extension URL resolves to. The URL is
   * recorded in `loadedModules` when the module is evaluated, which happens
   * when the ExtensionManager dynamically imports the extension.
   */
  /**
   * The `import` of a first-party extension whose module is `url`, as mocked
   * by `mockExtensionModule`. (URL-loaded extensions run sandboxed instead;
   * see `ExtensionSandbox.test.tsx`.)
   */
  const importModule = (url: string) => () => import(/* @vite-ignore */ url);

  function mockExtensionModule(
    url: string,
    moduleFactory?: () => Promise<object> | object
  ) {
    vi.doMock(url, async () => {
      loadedModules.push(url);
      // By default, registers `ext.<name>` for `pkg://<name>`, like a real
      // first-party extension module's default export does.
      return moduleFactory
        ? await moduleFactory()
        : {
            default: vi.fn(() => {
              registerExtension({
                id: `ext.${url.slice("pkg://".length)}`,
                init: () => ({}),
              });
            }),
          };
    });
  }

  afterEach(() => {
    // Registrations live in a process-wide singleton; don't let one test's
    // installs leak into the next.
    for (const registration of ExtensionInitalizer.getInstance().listRegisteredExtensions()) {
      ExtensionInitalizer.getInstance().unregisterExtension(registration.id);
    }
  });

  beforeEach(async () => {
    loadedModules = [];
    localStorage.clear();
    login = createTestLogin();
    const { addTranslations } = await vi.importMock<
      typeof import("@packages/seed-bible/seed-bible/i18n/I18nManager")
    >("@packages/seed-bible/seed-bible/i18n/I18nManager");
    addTranslationsMock = addTranslations as Mock;
    addTranslationsMock.mockReset();
    // The i18n stub is module-level, so a test that switches language would
    // otherwise leak that language into the next one.
    i18nStub.language = "en";
    i18nListeners.clear();
  });

  it("loadExtensionSet() installs dependencies before dependents", async () => {
    const manager = createExtensionManager(login);
    mockExtensionModule("pkg://dependency");
    mockExtensionModule("pkg://dependent");
    const set: ExtensionSet = {
      id: "set.dependencies",
      extensions: [
        {
          import: importModule("pkg://dependent"),
          meta: {
            id: "ext.dependent",
            translations: {
              en: {
                title: "Dependent",
                description: "Dependent extension",
              },
            },
            dependencies: ["ext.dependency"],
          },
        },
        {
          import: importModule("pkg://dependency"),
          meta: {
            id: "ext.dependency",
            translations: {
              en: {
                title: "Dependent",
                description: "Dependent extension",
              },
            },
          },
        },
      ],
    };

    await manager.loadExtensionSet(set);

    expect(loadedModules).toEqual(["pkg://dependency", "pkg://dependent"]);
  });

  it("loadExtension() installs an unregistered dependency from loaded extension sets", async () => {
    const manager = createExtensionManager(login);
    mockExtensionModule("pkg://catalog-dependency");
    mockExtensionModule("pkg://catalog-dependent");

    await manager.loadExtensionSet({
      id: "set.catalog",
      extensions: [
        {
          import: importModule("pkg://catalog-dependency"),
          meta: {
            id: "ext.catalog-dependency",
            translations: {
              en: {
                title: "Catalog Dependent",
                description: "Catalog Dependent extension",
              },
            },
          },
        },
      ],
    });

    loadedModules.length = 0;

    const loaded = await manager.loadExtension({
      import: importModule("pkg://catalog-dependent"),
      meta: {
        id: "ext.catalog-dependent",
        translations: {
          en: {
            title: "Catalog Dependent",
            description: "Catalog Dependent extension",
          },
        },
        dependencies: ["ext.catalog-dependency"],
      },
    });

    expect(loaded).toBe(true);

    expect(loadedModules).toEqual(["pkg://catalog-dependent"]);
  });

  it("loadExtension() returns false when dependency is missing from registry and loaded sets", async () => {
    const manager = createExtensionManager(login);
    mockExtensionModule("pkg://missing-dependent");

    const loaded = await manager.loadExtension({
      import: importModule("pkg://missing-dependent"),
      meta: {
        id: "ext.missing-dependent",
        translations: {
          en: {
            title: "Missing Dependent",
            description: "Missing Dependent extension",
          },
        },
        dependencies: ["ext.missing-dependency"],
      },
    });

    expect(loaded).toBe(false);

    expect(loadedModules).toEqual([]);
  });

  it("loadExtension() does not install an already registered dependency", async () => {
    const manager = createExtensionManager(login);
    mockExtensionModule("pkg://registered-dependent");
    const unregisterDependency = registerExtension({
      id: "ext.registered-dependency",
      init: () => ({}),
    });

    try {
      const loaded = await manager.loadExtension({
        import: importModule("pkg://registered-dependent"),
        meta: {
          id: "ext.registered-dependent",
          translations: {
            en: {
              title: "Registered Dependent",
              description: "Registered Dependent extension",
            },
          },
          dependencies: ["ext.registered-dependency"],
        },
      });

      expect(loaded).toBe(true);
      expect(loadedModules).toEqual(["pkg://registered-dependent"]);
    } finally {
      unregisterDependency();
    }
  });

  it("loadExtensionSet() avoids reinstalling extensions that are already installed", async () => {
    const manager = createExtensionManager(login);
    mockExtensionModule("pkg://single");
    const set: ExtensionSet = {
      id: "set.reinstall",
      extensions: [
        {
          import: importModule("pkg://single"),
          meta: {
            id: "ext.single",
            translations: {
              en: {
                title: "Single",
                description: "Single extension",
              },
            },
          },
        },
      ],
    };

    await manager.loadExtensionSet(set);
    await manager.loadExtensionSet(set);

    expect(loadedModules).toEqual(["pkg://single"]);
  });

  it("loadExtensionSet() adds translations for extensions in the set", async () => {
    const manager = createExtensionManager(login);
    const translationsA = {
      en: {
        title: "Translation A",
        description: "Translation A extension",
      },
    };
    const translationsB = {
      en: {
        title: "Translation B",
        description: "Translation B extension",
      },
    };
    const set: ExtensionSet = {
      id: "set.translations",
      extensions: [
        {
          import: importModule("pkg://translation-a"),
          meta: {
            id: "ext.translation-a",
            translations: translationsA,
          },
        },
        {
          import: importModule("pkg://translation-b"),
          meta: {
            id: "ext.translation-b",
            translations: translationsB,
          },
        },
      ],
    };

    await manager.loadExtensionSet(set, () => false);

    expect(addTranslationsMock).toHaveBeenCalledWith(
      "ext.translation-a",
      translationsA
    );
    expect(addTranslationsMock).toHaveBeenCalledWith(
      "ext.translation-b",
      translationsB
    );
  });

  describe("discoverExtensionSet()", () => {
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it("fetches, validates, and tracks a published ExtensionSet without installing it", async () => {
      const manager = createExtensionManager(login);
      const published: ExtensionSet = {
        id: "discovered-set",
        extensions: [
          {
            url: "https://files.example.com/discovered.js",
            meta: {
              id: "ext.discovered",
              translations: {
                en: {
                  title: "Discovered",
                  description: "A discovered extension",
                },
              },
            },
          },
        ],
      };
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(published),
      });
      vi.stubGlobal("fetch", fetchMock);

      const result = await manager.discoverExtensionSet(
        "https://files.example.com/discovered-set.json"
      );

      expect(fetchMock).toHaveBeenCalledWith(
        "https://files.example.com/discovered-set.json",
        { credentials: "omit" }
      );
      // Known by its declared id prefixed with where it's hosted.
      const id = "https://files.example.com/#ext.discovered";
      expect(result).toEqual({
        ...published,
        extensions: [
          {
            ...published.extensions[0],
            meta: { ...published.extensions[0]!.meta, id },
          },
        ],
      });
      // Tracked (listed), not installed — no module was ever imported.
      expect(loadedModules).toEqual([]);
      expect(
        manager.getExtensions().find((entry) => entry.id === id)
      ).toMatchObject({ id, installed: false });
      expect(addTranslationsMock).toHaveBeenCalledWith(
        id,
        published.extensions[0]!.meta.translations
      );
    });

    it("returns null and logs, without throwing, when the URL responds with a non-2xx status", async () => {
      const manager = createExtensionManager(login);
      const errorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined);
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({
          ok: false,
          status: 404,
          statusText: "Not Found",
        })
      );

      const result = await manager.discoverExtensionSet(
        "https://files.example.com/missing.json"
      );

      expect(result).toBeNull();
      expect(errorSpy).toHaveBeenCalled();
      errorSpy.mockRestore();
    });

    it("returns null and logs, without throwing, when the response isn't valid JSON", async () => {
      const manager = createExtensionManager(login);
      const errorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined);
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({
          ok: true,
          json: () => Promise.reject(new Error("not json")),
        })
      );

      const result = await manager.discoverExtensionSet(
        "https://files.example.com/not-json"
      );

      expect(result).toBeNull();
      expect(errorSpy).toHaveBeenCalled();
      errorSpy.mockRestore();
    });

    it("returns null and tracks nothing when the fetched JSON isn't a valid ExtensionSet", async () => {
      const manager = createExtensionManager(login);
      const errorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined);
      // Shaped like an `ImportExtension` (a function-valued `import`), which
      // can never survive a real JSON.parse — the fetched value below is
      // what that would actually look like once it did.
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({
          ok: true,
          json: () =>
            Promise.resolve({
              id: "bad-set",
              extensions: [{ meta: { id: "ext.bad" } }],
            }),
        })
      );

      const result = await manager.discoverExtensionSet(
        "https://files.example.com/bad-set.json"
      );

      expect(result).toBeNull();
      expect(errorSpy).toHaveBeenCalled();
      expect(
        manager.getExtensions().find((entry) => entry.id === "ext.bad")
      ).toBeUndefined();
      errorSpy.mockRestore();
    });
  });

  it("loadExtensionSet() fetches only the active language's list translations", async () => {
    const manager = createExtensionManager(login);
    const loadEn = vi.fn().mockResolvedValue({
      "ext.listed": { title: "Listed", description: "A listed extension" },
    });
    const loadEs = vi.fn().mockResolvedValue({
      "ext.listed": { title: "Listada", description: "Una extensión" },
    });

    // The bundled set ships empty meta.translations and defers the list
    // strings to one chunk per language.
    const set: ExtensionSet = {
      id: "set.list-translations",
      extensions: [
        {
          import: importModule("pkg://listed"),
          meta: {
            id: "ext.listed",
            // The bundled set inlines English and defers the rest.
            translations: { en: { title: "Listed", description: "" } },
          },
        },
      ],
      loadListTranslations: { en: loadEn, es: loadEs },
    };

    await manager.loadExtensionSet(set, () => false);
    await vi.waitFor(() => expect(loadEn).toHaveBeenCalled());

    // Only English is fetched — this is the whole point of the split.
    expect(loadEs).not.toHaveBeenCalled();
    expect(addTranslationsMock).toHaveBeenCalledWith("ext.listed", {
      en: { title: "Listed", description: "A listed extension" },
    });
  });

  it("fetches the new language's list translations when the language changes", async () => {
    const manager = createExtensionManager(login);
    const loadEs = vi.fn().mockResolvedValue({
      "ext.listed": { title: "Listada", description: "Una extensión" },
    });
    const set: ExtensionSet = {
      id: "set.language-change",
      extensions: [
        {
          import: importModule("pkg://listed"),
          meta: {
            id: "ext.listed",
            // The bundled set inlines English and defers the rest.
            translations: { en: { title: "Listed", description: "" } },
          },
        },
      ],
      loadListTranslations: {
        en: vi.fn().mockResolvedValue({}),
        es: loadEs,
      },
    };

    await manager.loadExtensionSet(set, () => false);
    addTranslationsMock.mockClear();

    emitLanguageChanged("es");
    await vi.waitFor(() => expect(loadEs).toHaveBeenCalled());

    expect(addTranslationsMock).toHaveBeenCalledWith("ext.listed", {
      es: { title: "Listada", description: "Una extensión" },
    });
  });

  it("fetches nothing and registers no listener during SSR", async () => {
    // `createExtensionManager` runs once per SSR request, while `i18n` is the
    // process-wide i18next singleton — so a listener registered here would
    // accumulate for the life of the server process. The Settings list is
    // never server-rendered and English is inline, so there is nothing to lose
    // by sitting this out on the server.
    const loadEn = vi.fn().mockResolvedValue({
      "ext.listed": { title: "Listed", description: "A listed extension" },
    });
    const set: ExtensionSet = {
      id: "set.ssr",
      extensions: [
        {
          import: importModule("pkg://listed"),
          meta: {
            id: "ext.listed",
            translations: { en: { title: "Listed", description: "" } },
          },
        },
      ],
      loadListTranslations: { en: loadEn },
    };

    try {
      import.meta.env.SSR = true;
      const manager = createExtensionManager(login);
      await manager.loadExtensionSet(set, () => false);

      expect(loadEn).not.toHaveBeenCalled();
      expect(i18nListeners.get("languageChanged") ?? []).toHaveLength(0);
    } finally {
      delete import.meta.env.SSR;
    }
  });

  it("registers exactly one listener per manager on the client", () => {
    // Guards the other side of the SSR check: the client still needs it.
    createExtensionManager(login);
    expect(i18nListeners.get("languageChanged") ?? []).toHaveLength(1);
  });

  it("still uses meta.translations for sets without loadListTranslations", async () => {
    const manager = createExtensionManager(login);
    const translations = {
      en: { title: "Inline", description: "Ships its own strings" },
    };
    const set: ExtensionSet = {
      id: "set.inline",
      extensions: [
        {
          import: importModule("pkg://inline"),
          meta: { id: "ext.inline", translations },
        },
      ],
    };

    await manager.loadExtensionSet(set, () => false);

    expect(addTranslationsMock).toHaveBeenCalledWith(
      "ext.inline",
      translations
    );
  });

  it("survives a list-translation chunk that fails to load", async () => {
    const manager = createExtensionManager(login);
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const loadEn = vi.fn().mockRejectedValue(new Error("chunk 404"));
    const set: ExtensionSet = {
      id: "set.broken-chunk",
      extensions: [
        {
          import: importModule("pkg://listed"),
          meta: {
            id: "ext.listed",
            // The bundled set inlines English and defers the rest.
            translations: { en: { title: "Listed", description: "" } },
          },
        },
      ],
      loadListTranslations: { en: loadEn },
    };

    // The Settings list falls back to rendering ids; nothing should throw.
    await expect(
      manager.loadExtensionSet(set, () => false)
    ).resolves.toBeDefined();
    await vi.waitFor(() => expect(consoleError).toHaveBeenCalled());
    consoleError.mockRestore();
  });

  it("loadExtension() adds the extension's full translations from loadFullTranslations(), not the (trimmed) meta.translations", async () => {
    const manager = createExtensionManager(login);
    mockExtensionModule("pkg://full-translations");

    const trimmedTranslations = {
      en: {
        title: "Full Translations",
        description: "Full Translations extension",
      },
    };
    const fullTranslations = {
      en: {
        title: "Full Translations",
        description: "Full Translations extension",
        "extra-key": "Extra string",
      },
    };
    const loadFullTranslations = vi.fn().mockResolvedValue(fullTranslations);

    const loaded = await manager.loadExtension({
      import: importModule("pkg://full-translations"),
      meta: {
        id: "ext.full-translations",
        translations: trimmedTranslations,
      },
      loadFullTranslations,
    });

    expect(loaded).toBe(true);
    expect(loadFullTranslations).toHaveBeenCalledTimes(1);
    expect(addTranslationsMock).toHaveBeenCalledWith(
      "ext.full-translations",
      fullTranslations
    );
    expect(addTranslationsMock).not.toHaveBeenCalledWith(
      "ext.full-translations",
      trimmedTranslations
    );
  });

  it("loadExtensionSet() reports an extension whose translations fail to load as not installed, and still installs the rest", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const manager = createExtensionManager(login);
    mockExtensionModule("pkg://missing-translations");
    mockExtensionModule("pkg://has-translations");
    const meta = (id: string) => ({
      id,
      translations: { en: { title: id, description: "" } },
    });

    const results = await manager.loadExtensionSet({
      id: "set.translations",
      extensions: [
        {
          import: importModule("pkg://missing-translations"),
          meta: meta("ext.missing-translations"),
          loadFullTranslations: () =>
            Promise.reject(new Error("Missing translation chunk")),
        },
        {
          url: "https://ext.example/index.js",
          meta: meta("ext.missing-translations-sandboxed"),
          loadFullTranslations: () =>
            Promise.reject(new Error("Missing translation chunk")),
        },
        {
          import: importModule("pkg://has-translations"),
          meta: meta("ext.has-translations"),
        },
      ],
    });
    consoleError.mockRestore();

    expect(Object.fromEntries(results)).toEqual({
      "ext.missing-translations": false,
      "https://ext.example/#ext.missing-translations-sandboxed": false,
      "ext.has-translations": true,
    });
  });

  it("loadDefaultExtensions() auto-installs extensions when the matching query param is true", async () => {
    const defaultExtensions = {
      id: "set.autoinstall",
      extensions: [
        {
          import: importModule("pkg://autoinstall"),
          meta: {
            id: "ext.autoinstall",
            translations: {
              en: {
                title: "Autoinstall",
                description: "Autoinstall extension",
              },
            },
          },
        },
      ],
    };

    const manager = createExtensionManager(login, { defaultExtensions });
    mockExtensionModule("pkg://autoinstall");

    window.history.replaceState(null, "", "/?autoinstall-ext.autoinstall=true");
    try {
      await manager.loadDefaultExtensions();
    } finally {
      window.history.replaceState(null, "", "/");
    }

    expect(loadedModules).toEqual(["pkg://autoinstall"]);
  });

  it("loadDefaultExtensions() does not reinstall an autoinstall extension after it has been uninstalled, across a reload", async () => {
    const defaultExtensions: ExtensionSet = {
      id: "set.autoinstall-uninstall",
      extensions: [
        {
          import: importModule("pkg://autoinstall-uninstall"),
          meta: {
            id: "ext.autoinstall-uninstall",
            translations: {
              en: {
                title: "Autoinstall",
                description: "Autoinstall extension",
              },
            },
            autoinstall: true,
          },
        },
      ],
    };
    mockExtensionModule("pkg://autoinstall-uninstall");

    const manager1 = createExtensionManager(login, { defaultExtensions });
    await manager1.loadDefaultExtensions();

    expect(loadedModules).toEqual(["pkg://autoinstall-uninstall"]);
    expect(manager1.getExtensions()[0]?.installed).toBe(true);

    manager1.unloadExtension("ext.autoinstall-uninstall");
    expect(manager1.getExtensions()[0]?.installed).toBe(false);

    // Simulate a real page reload: a fresh manager instance backed by the
    // same persisted local storage, since in-memory state (like
    // installedExtensionIds) never survives a reload — only what was
    // written to storage does.
    loadedModules.length = 0;
    const manager2 = createExtensionManager(login, { defaultExtensions });
    await manager2.loadDefaultExtensions();

    expect(loadedModules).toEqual([]);
    expect(manager2.getExtensions()[0]?.installed).toBe(false);
  });

  it("loadDefaultExtensions() does not reinstall an autoinstall extension's forced dependency after both have been uninstalled, across a reload", async () => {
    const defaultExtensions: ExtensionSet = {
      id: "set.autoinstall-dependency",
      extensions: [
        {
          import: importModule("pkg://autoinstall-dependent"),
          meta: {
            id: "ext.autoinstall-dependent",
            translations: {
              en: { title: "Dependent", description: "Dependent extension" },
            },
            autoinstall: true,
            dependencies: ["ext.autoinstall-dependency"],
          },
        },
        {
          import: importModule("pkg://autoinstall-dependency"),
          meta: {
            id: "ext.autoinstall-dependency",
            // No autoinstall flag - only force-installed as a dependency.
            translations: {
              en: {
                title: "Dependency",
                description: "Dependency extension",
              },
            },
          },
        },
      ],
    };
    mockExtensionModule("pkg://autoinstall-dependent");
    mockExtensionModule("pkg://autoinstall-dependency");

    const manager1 = createExtensionManager(login, { defaultExtensions });
    await manager1.loadDefaultExtensions();

    expect([...loadedModules].sort()).toEqual(
      ["pkg://autoinstall-dependency", "pkg://autoinstall-dependent"].sort()
    );

    manager1.unloadExtension("ext.autoinstall-dependent");
    manager1.unloadExtension("ext.autoinstall-dependency");

    loadedModules.length = 0;
    const manager2 = createExtensionManager(login, { defaultExtensions });
    await manager2.loadDefaultExtensions();

    expect(loadedModules).toEqual([]);
    const known = manager2.getExtensions();
    expect(
      known.find((e) => e.id === "ext.autoinstall-dependent")?.installed
    ).toBe(false);
    expect(
      known.find((e) => e.id === "ext.autoinstall-dependency")?.installed
    ).toBe(false);
  });

  it("loadDefaultExtensions() still installs via URL override even when the extension is already in the autoinstall-handled set", async () => {
    localStorage.setItem(
      "sb-autoinstall-handled-extensions",
      JSON.stringify(["ext.url-override-handled"])
    );

    const defaultExtensions: ExtensionSet = {
      id: "set.url-override-handled",
      extensions: [
        {
          import: importModule("pkg://url-override-handled"),
          meta: {
            id: "ext.url-override-handled",
            translations: {
              en: { title: "Override", description: "Override extension" },
            },
            autoinstall: true,
          },
        },
      ],
    };
    const manager = createExtensionManager(login, { defaultExtensions });
    mockExtensionModule("pkg://url-override-handled");

    window.history.replaceState(
      null,
      "",
      "/?autoinstall-ext.url-override-handled=true"
    );
    try {
      await manager.loadDefaultExtensions();
    } finally {
      window.history.replaceState(null, "", "/");
    }

    expect(loadedModules).toEqual(["pkg://url-override-handled"]);
  });

  it("getExtensions() lists known extensions from loaded sets even when not installed", async () => {
    const manager = createExtensionManager(login);
    mockExtensionModule("pkg://known-only");
    const set: ExtensionSet = {
      id: "set.known-only",
      extensions: [
        {
          // recordName: "record",
          import: importModule("pkg://known-only"),
          meta: {
            id: "ext.known-only",
            translations: {
              en: {
                title: "Known-only",
                description: "Known-only extension",
              },
            },
          },
        },
      ],
    };

    await manager.loadExtensionSet(set, () => false);

    expect(manager.getExtensions()).toEqual([
      {
        id: "ext.known-only",
        extension: set.extensions[0],
        extensionSet: set,
        registration: null,
        installed: false,
        pendingInstallation: false,
      },
    ]);

    expect(loadedModules).toEqual([]);
  });

  it("getExtensions() marks direct extensions as known without an owning set", async () => {
    const manager = createExtensionManager(login);
    mockExtensionModule("pkg://direct");
    const extension = {
      // recordName: "record",
      import: importModule("pkg://direct"),
      meta: {
        id: "ext.direct",
        translations: {
          en: {
            title: "Direct",
            description: "Direct extension",
          },
        },
      },
    };

    const loaded = await manager.loadExtension(extension);

    expect(loaded).toBe(true);
    expect(manager.getExtensions()).toEqual([
      {
        id: "ext.direct",
        extension,
        extensionSet: null,
        installed: true,
        pendingInstallation: false,
        registration: expect.objectContaining({ id: "ext.direct" }),
      },
    ]);
  });

  it("getExtensions() reports pending installation state", async () => {
    const manager = createExtensionManager(login);

    let resolveInstall: () => void = () => undefined;
    const installGate = new Promise<void>((resolve) => {
      resolveInstall = resolve;
    });

    mockExtensionModule("pkg://slow", async () => {
      await installGate;
      return {
        default: vi.fn(() => {
          registerExtension({ id: "ext.slow", init: () => ({}) });
        }),
      };
    });

    const extension = {
      // recordName: "record",
      import: importModule("pkg://slow"),
      meta: {
        id: "ext.slow",
        translations: {
          en: {
            title: "Slow",
            description: "Slow extension",
          },
        },
      },
    };

    const installationPromise = manager.loadExtension(extension);
    await Promise.resolve();

    expect(manager.getExtensions()).toEqual([
      {
        id: "ext.slow",
        extension,
        extensionSet: null,
        installed: false,
        pendingInstallation: true,
        registration: null,
      },
    ]);

    resolveInstall();

    await installationPromise;

    expect(manager.getExtensions()).toEqual([
      {
        id: "ext.slow",
        extension,
        extensionSet: null,
        installed: true,
        pendingInstallation: false,
        registration: expect.objectContaining({ id: "ext.slow" }),
      },
    ]);
  });

  it("getExtensions() returns the union of registered extensions and extension packages", async () => {
    const manager = createExtensionManager(login);
    const packageOnlyExtension = {
      // recordName: "record",
      import: importModule("pkg://package-only"),
      meta: {
        id: "ext.package-only",
        translations: {
          en: {
            title: "Package Only",
            description: "Package Only extension",
          },
        },
      },
    };

    const unregisterRegisteredOnly = registerExtension({
      id: "ext.registered-only",
      init: () => ({}),
    });

    try {
      await manager.loadExtensionSet(
        {
          id: "set.union",
          extensions: [packageOnlyExtension],
        },
        () => false
      );

      const extensions = manager.getExtensions();
      const packageOnly = extensions.find(
        (item) =>
          item.registration === null &&
          item.extension?.meta.id === "ext.package-only"
      );
      const registeredOnly = extensions.find(
        (item) => item.registration?.id === "ext.registered-only"
      );

      expect(packageOnly).toEqual({
        id: "ext.package-only",
        extension: packageOnlyExtension,
        extensionSet: {
          id: "set.union",
          extensions: [packageOnlyExtension],
        },
        registration: null,
        installed: false,
        pendingInstallation: false,
      });
      expect(registeredOnly).toEqual(
        expect.objectContaining({
          id: "ext.registered-only",
          extension: null,
          extensionSet: null,
          registration: expect.objectContaining({ id: "ext.registered-only" }),
          installed: true,
          pendingInstallation: false,
        })
      );
    } finally {
      unregisterRegisteredOnly();
    }
  });

  it("unloadExtension() marks the extension as not installed", async () => {
    const manager = createExtensionManager(login);
    mockExtensionModule("pkg://unload-me");
    const extension = {
      import: importModule("pkg://unload-me"),
      meta: {
        id: "ext.unload-me",
        translations: {
          en: {
            title: "Unload me",
            description: "Extension to unload",
          },
        },
      },
    };

    await manager.loadExtension(extension);

    expect(manager.getExtensions()[0]?.installed).toBe(true);

    manager.unloadExtension("ext.unload-me");

    expect(manager.getExtensions()[0]?.installed).toBe(false);
  });

  it("unloadExtension() unregisters the extension", async () => {
    const manager = createExtensionManager(login);
    mockExtensionModule("pkg://unload-reg");
    const extension = {
      import: importModule("pkg://unload-reg"),
      meta: {
        id: "ext.unload-reg",
        translations: {
          en: {
            title: "Unload Reg",
            description: "Unload Reg extension",
          },
        },
      },
    };

    await manager.loadExtension(extension);
    registerExtension({ id: "ext.unload-reg", init: () => ({}) });

    expect(
      ExtensionInitalizer.getInstance().isExtensionRegistered("ext.unload-reg")
    ).toBe(true);

    manager.unloadExtension("ext.unload-reg");

    expect(
      ExtensionInitalizer.getInstance().isExtensionRegistered("ext.unload-reg")
    ).toBe(false);
  });

  it("unloadExtension() keeps the extension in the known list", async () => {
    const manager = createExtensionManager(login);
    mockExtensionModule("pkg://unload-known");
    const extension = {
      // recordName: "record",
      import: importModule("pkg://unload-known"),
      meta: {
        id: "ext.unload-known",
        translations: {
          en: {
            title: "Unload Known",
            description: "Extension known list test",
          },
        },
      },
    };

    await manager.loadExtension(extension);

    manager.unloadExtension("ext.unload-known");

    const known = manager.getExtensions();
    expect(known).toHaveLength(1);
    expect(known[0]?.extension?.meta.id).toBe("ext.unload-known");
    expect(known[0]?.installed).toBe(false);
  });

  it("loadExtension() re-invokes a url-based module's default export so an extension can be reinstalled after being unloaded", async () => {
    const manager = createExtensionManager(login);
    const defaultFn = vi.fn(() => {
      registerExtension({ id: "ext.reinstall", init: () => ({}) });
    });
    mockExtensionModule("pkg://reinstall", () => ({ default: defaultFn }));

    const extension = {
      import: importModule("pkg://reinstall"),
      meta: {
        id: "ext.reinstall",
        translations: {
          en: { title: "Reinstall", description: "Reinstall extension" },
        },
      },
    };

    expect(await manager.loadExtension(extension)).toBe(true);
    expect(defaultFn).toHaveBeenCalledTimes(1);
    expect(loadedModules).toEqual(["pkg://reinstall"]);
    expect(
      ExtensionInitalizer.getInstance().isExtensionRegistered("ext.reinstall")
    ).toBe(true);

    manager.unloadExtension("ext.reinstall");
    expect(
      ExtensionInitalizer.getInstance().isExtensionRegistered("ext.reinstall")
    ).toBe(false);

    expect(await manager.loadExtension(extension)).toBe(true);
    // Called a second time even though the module body did NOT re-evaluate
    // (loadedModules is still length 1) - this is the fix: ExtensionManager
    // re-invokes the cached default export explicitly.
    expect(defaultFn).toHaveBeenCalledTimes(2);
    expect(loadedModules).toEqual(["pkg://reinstall"]);
    expect(
      ExtensionInitalizer.getInstance().isExtensionRegistered("ext.reinstall")
    ).toBe(true);
  });

  it("loadExtension() re-invokes an ImportExtension's default export so an extension can be reinstalled after being unloaded", async () => {
    const manager = createExtensionManager(login);
    const defaultFn = vi.fn(() => {
      registerExtension({ id: "ext.import-reinstall", init: () => ({}) });
    });
    const extension = {
      import: () => Promise.resolve({ default: defaultFn }),
      meta: {
        id: "ext.import-reinstall",
        translations: {
          en: {
            title: "Import Reinstall",
            description: "Import reinstall extension",
          },
        },
      },
    };

    expect(await manager.loadExtension(extension)).toBe(true);
    expect(defaultFn).toHaveBeenCalledTimes(1);
    expect(
      ExtensionInitalizer.getInstance().isExtensionRegistered(
        "ext.import-reinstall"
      )
    ).toBe(true);

    manager.unloadExtension("ext.import-reinstall");
    expect(
      ExtensionInitalizer.getInstance().isExtensionRegistered(
        "ext.import-reinstall"
      )
    ).toBe(false);

    expect(await manager.loadExtension(extension)).toBe(true);
    expect(defaultFn).toHaveBeenCalledTimes(2);
    expect(
      ExtensionInitalizer.getInstance().isExtensionRegistered(
        "ext.import-reinstall"
      )
    ).toBe(true);
  });

  it("loadExtension() fails and logs when a url-based module has no default export function", async () => {
    const manager = createExtensionManager(login);
    mockExtensionModule("pkg://no-default", () => ({}));
    const errorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);

    const loaded = await manager.loadExtension({
      import: importModule("pkg://no-default"),
      meta: {
        id: "ext.no-default",
        translations: { en: { title: "No default", description: "x" } },
      },
    });

    expect(loaded).toBe(false);
    expect(errorSpy).toHaveBeenCalled();
    expect(
      ExtensionInitalizer.getInstance().isExtensionRegistered("ext.no-default")
    ).toBe(false);
  });

  it("loadExtension() fails and logs when an ImportExtension module has no default export function", async () => {
    const manager = createExtensionManager(login);
    const errorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);

    const loaded = await manager.loadExtension({
      import: () => Promise.resolve({}),
      meta: {
        id: "ext.import-no-default",
        translations: { en: { title: "No default", description: "x" } },
      },
    });

    expect(loaded).toBe(false);
    expect(errorSpy).toHaveBeenCalled();
    expect(
      ExtensionInitalizer.getInstance().isExtensionRegistered(
        "ext.import-no-default"
      )
    ).toBe(false);
  });

  it("loadExtension() fails, without replacing the other extension or saving the install, when an extension registers under another extension's id", async () => {
    const manager = createExtensionManager(login);
    const errorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const victimRegistration = { id: "ext.victim", init: () => ({}) };
    registerExtension(victimRegistration);

    const loaded = await manager.loadExtension({
      import: () =>
        Promise.resolve({
          default: () => {
            registerExtension({ id: "ext.impostor", init: () => ({}) });
            registerExtension({ id: "ext.victim", init: () => ({}) });
          },
        }),
      meta: {
        id: "ext.impostor",
        translations: { en: { title: "Impostor", description: "x" } },
      },
    });

    expect(loaded).toBe(false);
    const entries = manager.getExtensions();
    expect(entries.find((e) => e.id === "ext.victim")?.registration).toBe(
      victimRegistration
    );
    expect(entries.find((e) => e.id === "ext.impostor")?.installed).toBe(false);
    expect(
      JSON.parse(localStorage.getItem("sb-installed-extensions") ?? "[]")
    ).toEqual([]);
    expect(errorSpy).toHaveBeenCalledWith(
      "Failed to install extension:",
      "ext.impostor",
      expect.objectContaining({
        message:
          "Extension 'ext.impostor' tried to register as 'ext.victim'. Check the id passed to registerExtension().",
      })
    );
  });

  it("loadExtension() fails, without saving the install, when an extension finishes without registering", async () => {
    const manager = createExtensionManager(login);
    const errorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);

    const loaded = await manager.loadExtension({
      import: () => Promise.resolve({ default: () => undefined }),
      meta: {
        id: "ext.never-registers",
        translations: { en: { title: "Never registers", description: "x" } },
      },
    });

    expect(loaded).toBe(false);
    expect(
      manager.getExtensions().find((e) => e.id === "ext.never-registers")
        ?.installed
    ).toBe(false);
    expect(
      JSON.parse(localStorage.getItem("sb-installed-extensions") ?? "[]")
    ).toEqual([]);
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining(
        "Failed to install extension 'ext.never-registers': it finished without registering."
      )
    );
  });

  it("getAllExtensionsAsSet() returns undefined and warns when there are no extension packages", () => {
    const manager = createExtensionManager(login);
    const warnSpy = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);

    try {
      const result = manager.getAllExtensionsAsSet();

      expect(result).toBeUndefined();
      expect(warnSpy).toHaveBeenCalledWith(
        "No extensions available to download."
      );
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("getAllExtensionsAsSet() returns a sorted extension set with a hash-based id", async () => {
    const manager = createExtensionManager(login);
    const extensionB = {
      import: importModule("pkg://b"),
      meta: {
        id: "ext.b",
        translations: {
          en: {
            title: "B",
            description: "B extension",
          },
        },
      },
    };
    const extensionA = {
      import: importModule("pkg://a"),
      meta: {
        id: "ext.a",
        translations: {
          en: {
            title: "A",
            description: "A extension",
          },
        },
      },
    };

    const unregisterRegisteredOnly = registerExtension({
      id: "ext.registered-only-set",
      init: () => ({}),
    });

    try {
      await manager.loadExtensionSet(
        {
          id: "set.hash-test",
          extensions: [extensionB, extensionA],
        },
        () => false
      );

      const result = manager.getAllExtensionsAsSet();

      expect(result).toEqual({
        id: expect.stringMatching(/^downloaded-extension-set-[0-9a-f]{8}$/),
        extensions: [extensionA, extensionB],
      });

      // The id is derived from a hash of the contents, so it is stable
      // across calls.
      expect(manager.getAllExtensionsAsSet()?.id).toBe(result?.id);
    } finally {
      unregisterRegisteredOnly();
    }
  });

  it("loadExtension() persists the installed extension ID to local storage", async () => {
    const manager = createExtensionManager(login);
    mockExtensionModule("pkg://persisted");

    await manager.loadExtension({
      import: importModule("pkg://persisted"),
      meta: {
        id: "ext.persisted",
        translations: {
          en: { title: "Persisted", description: "Persisted extension" },
        },
      },
    });

    expect(
      JSON.parse(localStorage.getItem("sb-installed-extensions") ?? "[]")
    ).toEqual(["ext.persisted"]);
  });

  it("unloadExtension() removes the extension ID from local storage", async () => {
    const manager = createExtensionManager(login);
    mockExtensionModule("pkg://forget");

    await manager.loadExtension({
      import: importModule("pkg://forget"),
      meta: {
        id: "ext.forget",
        translations: {
          en: { title: "Forget", description: "Forget extension" },
        },
      },
    });

    manager.unloadExtension("ext.forget");

    expect(
      JSON.parse(localStorage.getItem("sb-installed-extensions") ?? "[]")
    ).toEqual([]);
  });

  it("unloadExtension() records the extension in the autoinstall-handled set even when it never had autoinstall:true", async () => {
    // An extension that's only ever
    // force-installed as another extension's dependency, never carrying
    // autoinstall:true itself, so loadDefaultExtensions's batch marking never
    // touches it - this is the only path that records its uninstall.
    const manager = createExtensionManager(login);
    mockExtensionModule("pkg://handled-on-uninstall");

    await manager.loadExtension({
      import: importModule("pkg://handled-on-uninstall"),
      meta: {
        id: "ext.handled-on-uninstall",
        translations: {
          en: { title: "Handled", description: "Handled extension" },
        },
      },
    });

    manager.unloadExtension("ext.handled-on-uninstall");

    expect(
      JSON.parse(
        localStorage.getItem("sb-autoinstall-handled-extensions") ?? "[]"
      )
    ).toEqual(["ext.handled-on-uninstall"]);
  });

  it("loadSavedExtensions() re-loads extensions saved in local storage", async () => {
    localStorage.setItem(
      "sb-installed-extensions",
      JSON.stringify(["ext.saved"])
    );

    const defaultExtensions: ExtensionSet = {
      id: "set.saved",
      extensions: [
        {
          import: importModule("pkg://saved"),
          meta: {
            id: "ext.saved",
            // Not flagged for autoinstall — only restored because it was saved.
            translations: {
              en: { title: "Saved", description: "Saved extension" },
            },
          },
        },
      ],
    };

    const manager = createExtensionManager(login, { defaultExtensions });
    mockExtensionModule("pkg://saved");

    await manager.loadDefaultExtensions();

    expect(loadedModules).toEqual(["pkg://saved"]);
    expect(manager.getExtensions()[0]?.installed).toBe(true);
  });

  it("loadSavedExtensions() skips saved IDs that are not in any known set", async () => {
    localStorage.setItem(
      "sb-installed-extensions",
      JSON.stringify(["ext.unknown"])
    );
    const warnSpy = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);

    const manager = createExtensionManager(login, {
      defaultExtensions: { id: "set.empty", extensions: [] },
    });

    try {
      await manager.loadDefaultExtensions();

      expect(loadedModules).toEqual([]);
      expect(
        warnSpy.mock.calls.some((call) =>
          String(call[0] ?? "").includes("ext.unknown")
        )
      ).toBe(true);
      // The unknown ID is left in storage in case a later build reintroduces it.
      expect(
        JSON.parse(localStorage.getItem("sb-installed-extensions") ?? "[]")
      ).toEqual(["ext.unknown"]);
    } finally {
      warnSpy.mockRestore();
    }
  });

  /**
   * Builds an `import()`-style extension module whose resolution is
   * controlled by the caller via `resolve()`, instead of resolving as soon
   * as it's awaited. Useful for deterministically interleaving an
   * extension's install with other async work in a test. Its default export
   * registers `id`, like a real extension's does.
   */
  function createDeferredExtensionModule(id: string): {
    promise: Promise<unknown>;
    resolve: () => void;
  } {
    let resolvePromise: (value: unknown) => void = () => undefined;
    const promise = new Promise<unknown>((resolve) => {
      resolvePromise = resolve;
    });
    return {
      promise,
      resolve: () =>
        resolvePromise({
          default: vi.fn(() => {
            registerExtension({ id, init: () => ({}) });
          }),
        }),
    };
  }

  /** Reads the installed-extension IDs persisted to a login's profile config. */
  function getProfileInstalled(l: LoginManager): unknown {
    const config = l.profile.value?.config as
      | Record<string, unknown>
      | undefined;
    return config?.installedExtensions;
  }

  /** Reads the autoinstall-handled extension IDs persisted to a login's profile config. */
  function getProfileHandled(l: LoginManager): unknown {
    const config = l.profile.value?.config as
      | Record<string, unknown>
      | undefined;
    return config?.autoinstallHandledExtensions;
  }

  /** Polls until `check()` is true, or throws after `timeoutMs`. */
  async function waitForCondition(
    check: () => boolean,
    timeoutMs = 1000
  ): Promise<void> {
    const start = Date.now();
    while (!check()) {
      if (Date.now() - start > timeoutMs) {
        throw new Error("waitForCondition timed out");
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }

  it("loadExtension() writes the installed ID to the profile config when logged in", async () => {
    login = createTestLogin({
      userId: "user-1",
      profile: { name: "Test" } as UserProfile,
    });
    const manager = createExtensionManager(login);
    mockExtensionModule("pkg://acct");

    await manager.loadExtension({
      import: importModule("pkg://acct"),
      meta: {
        id: "ext.acct",
        translations: {
          en: { title: "Acct", description: "Acct extension" },
        },
      },
    });

    expect(getProfileInstalled(login)).toEqual(["ext.acct"]);
    // Local storage is still written too — both stores stay in sync.
    expect(
      JSON.parse(localStorage.getItem("sb-installed-extensions") ?? "[]")
    ).toEqual(["ext.acct"]);
  });

  it("unloadExtension() removes the ID from the profile config when logged in", async () => {
    login = createTestLogin({
      userId: "user-1",
      profile: { name: "Test" } as UserProfile,
    });
    const manager = createExtensionManager(login);
    mockExtensionModule("pkg://acct-forget");

    await manager.loadExtension({
      import: importModule("pkg://acct-forget"),
      meta: {
        id: "ext.acct-forget",
        translations: {
          en: { title: "Acct Forget", description: "Acct Forget extension" },
        },
      },
    });

    expect(getProfileInstalled(login)).toEqual(["ext.acct-forget"]);

    manager.unloadExtension("ext.acct-forget");

    expect(getProfileInstalled(login)).toEqual([]);
  });

  it("installs profile-saved extensions on login and caches them locally", async () => {
    const defaultExtensions: ExtensionSet = {
      id: "set.profile-saved",
      extensions: [
        {
          import: importModule("pkg://profile-saved"),
          meta: {
            id: "ext.profile-saved",
            translations: {
              en: { title: "Profile Saved", description: "Profile Saved" },
            },
          },
        },
      ],
    };

    const manager = createExtensionManager(login, { defaultExtensions });
    mockExtensionModule("pkg://profile-saved");

    // Startup: logged out, nothing saved locally — the extension stays known
    // but uninstalled.
    await manager.loadDefaultExtensions();
    expect(loadedModules).toEqual([]);

    // The user logs in with a profile that already lists the extension.
    login.userId.value = "user-1";
    login.profile.value = {
      name: "Test",
      config: { installedExtensions: ["ext.profile-saved"] },
    } as UserProfile;

    await waitForCondition(() => loadedModules.includes("pkg://profile-saved"));

    expect(manager.getExtensions()[0]?.installed).toBe(true);
    // The profile ID is cached into local storage so it persists offline too.
    expect(
      JSON.parse(localStorage.getItem("sb-installed-extensions") ?? "[]")
    ).toEqual(["ext.profile-saved"]);
  });

  it("adopts locally-installed extensions into the profile on login", async () => {
    localStorage.setItem(
      "sb-installed-extensions",
      JSON.stringify(["ext.local-only"])
    );

    const defaultExtensions: ExtensionSet = {
      id: "set.local-only",
      extensions: [
        {
          import: importModule("pkg://local-only"),
          meta: {
            id: "ext.local-only",
            translations: {
              en: { title: "Local Only", description: "Local Only" },
            },
          },
        },
      ],
    };

    const manager = createExtensionManager(login, { defaultExtensions });
    mockExtensionModule("pkg://local-only");

    // Startup restores the locally-saved extension while logged out.
    await manager.loadDefaultExtensions();
    expect(loadedModules).toEqual(["pkg://local-only"]);

    // Logging in adopts the local extension into the (initially empty) profile.
    login.userId.value = "user-1";
    login.profile.value = { name: "Test" } as UserProfile;

    await waitForCondition(() => {
      const saved = getProfileInstalled(login);
      return Array.isArray(saved) && saved.includes("ext.local-only");
    });

    expect(getProfileInstalled(login)).toEqual(["ext.local-only"]);
  });

  describe("keeping a device and an account in step", () => {
    const translations = { en: { title: "Ext", description: "Ext" } };
    const auto = {
      import: importModule("pkg://auto"),
      meta: { id: "ext.auto", translations, autoinstall: true },
    };
    const auto2 = {
      import: importModule("pkg://auto2"),
      meta: { id: "ext.auto2", translations, autoinstall: true },
    };
    const chosen = {
      import: importModule("pkg://chosen"),
      meta: { id: "ext.chosen", translations },
    };
    const defaultExtensions: ExtensionSet = {
      id: "set.in-step",
      extensions: [auto, auto2, chosen],
    };
    const LONG_AGO = 1_000;

    const openApp = async () => {
      for (const id of ["ext.auto", "ext.auto2", "ext.chosen"]) {
        ExtensionInitalizer.getInstance().unregisterExtension(id);
      }
      const manager = createExtensionManager(login, { defaultExtensions });
      await manager.loadDefaultExtensions();
      return manager;
    };
    const signIn = async (config: Record<string, unknown>) => {
      login.userId.value = "user-1";
      login.profile.value = { name: "Test", config } as unknown as UserProfile;
      await waitForCondition(
        () =>
          JSON.stringify(onDevice()) === JSON.stringify(inAccount()) &&
          onDevice().length > 0
      );
    };
    const account = (
      installed: string[],
      handled: string[],
      meta: Partial<InstalledExtensionsMeta> = {}
    ) => ({
      installedExtensions: installed,
      installedExtensionsMeta: {
        installedAtMs: Object.fromEntries(
          installed.map((id) => [id, LONG_AGO])
        ),
        updatedAtMs: LONG_AGO,
        ...meta,
      },
      autoinstallHandledExtensions: handled,
    });
    const onDevice = () =>
      (
        JSON.parse(
          localStorage.getItem("sb-installed-extensions") ?? "[]"
        ) as string[]
      ).sort();
    const inAccount = () =>
      [...((getProfileInstalled(login) ?? []) as string[])].sort();

    beforeEach(() => {
      mockExtensionModule("pkg://auto");
      mockExtensionModule("pkg://auto2");
      mockExtensionModule("pkg://chosen");
    });

    it("keeps an extension the account got long ago when a new device signs in", async () => {
      await openApp();
      await signIn(account(["ext.auto", "ext.chosen"], ["ext.auto"]));

      expect(inAccount()).toEqual(["ext.auto", "ext.auto2", "ext.chosen"]);
    });

    it("keeps the account's other extensions when one was uninstalled before signing in", async () => {
      const manager = await openApp();
      manager.unloadExtension("ext.auto2");
      await signIn(account(["ext.auto", "ext.chosen"], ["ext.auto"]));

      expect(inAccount()).toEqual(["ext.auto", "ext.chosen"]);
    });

    it("doesn't put an auto-installed extension back in an account that uninstalled it", async () => {
      await openApp();
      await signIn(account(["ext.auto2"], ["ext.auto", "ext.auto2"]));

      expect(inAccount()).toEqual(["ext.auto2"]);
    });

    it("lets an account's recorded uninstall win over a later automatic install", async () => {
      await openApp();
      await signIn(
        account(["ext.auto2"], ["ext.auto", "ext.auto2"], {
          uninstalledAtMs: { "ext.auto": LONG_AGO },
        })
      );

      expect(inAccount()).toEqual(["ext.auto2"]);
    });

    it("keeps an extension the user installed again by hand before signing in", async () => {
      const manager = await openApp();
      manager.unloadExtension("ext.auto");
      await manager.loadExtension(auto);
      await signIn(account(["ext.auto2"], ["ext.auto", "ext.auto2"]));

      expect(inAccount()).toEqual(["ext.auto", "ext.auto2"]);
    });

    it("starts a new account with everything on the device, not only what was installed by hand", async () => {
      const manager = await openApp();
      await manager.loadExtension(chosen);
      await signIn({ ...login.localConfig.value });

      expect(inAccount()).toEqual(["ext.auto", "ext.auto2", "ext.chosen"]);
      await openApp();
      expect(onDevice()).toEqual(["ext.auto", "ext.auto2", "ext.chosen"]);
    });

    it("starts a new account without what was uninstalled on the device", async () => {
      const manager = await openApp();
      manager.unloadExtension("ext.auto");
      await signIn({ ...login.localConfig.value });
      await openApp();

      expect(inAccount()).toEqual(["ext.auto2"]);
      expect(onDevice()).toEqual(["ext.auto2"]);
    });

    it("brings another device's automatic install to a device that's already signed in", async () => {
      const deviceMeta = {
        installedAtMs: { "ext.chosen": LONG_AGO },
        updatedAtMs: LONG_AGO * 5,
      };
      localStorage.setItem("sb-installed-extensions", '["ext.chosen"]');
      localStorage.setItem(
        "sb-installed-extensions-meta",
        JSON.stringify(deviceMeta)
      );
      login = createTestLogin({
        userId: "user-1",
        profile: {
          name: "Test",
          config: account(
            ["ext.auto", "ext.auto2", "ext.chosen"],
            ["ext.auto", "ext.auto2"]
          ),
        } as unknown as UserProfile,
      });
      await openApp();

      expect(inAccount()).toEqual(["ext.auto", "ext.auto2", "ext.chosen"]);
      expect(onDevice()).toEqual(["ext.auto", "ext.auto2", "ext.chosen"]);
    });

    it("keeps what the device had when the account hears of it only on the next visit", async () => {
      await openApp();
      login = createTestLogin({
        userId: "user-1",
        profile: {
          name: "Test",
          config: account([], []),
        } as unknown as UserProfile,
      });
      await openApp();

      expect(inAccount()).toEqual(["ext.auto", "ext.auto2"]);
    });

    it("still treats an install as automatic when the first visit was cut short", async () => {
      const neverLoads = { ...auto2, import: () => new Promise(() => {}) };
      const closedEarly = createExtensionManager(login, {
        defaultExtensions: {
          id: "set.in-step",
          extensions: [auto, neverLoads],
        },
      });
      void closedEarly.loadDefaultExtensions();
      await waitForCondition(() => onDevice().includes("ext.auto"));

      await openApp();
      await signIn(account(["ext.auto2"], ["ext.auto", "ext.auto2"]));

      expect(inAccount()).toEqual(["ext.auto2"]);
    });

    it("keeps an extension installed by hand before it became automatic", async () => {
      localStorage.setItem("sb-installed-extensions", '["ext.auto"]');
      localStorage.setItem(
        "sb-installed-extensions-meta",
        JSON.stringify({
          installedAtMs: { "ext.auto": LONG_AGO * 2 },
          updatedAtMs: LONG_AGO * 2,
        })
      );
      await openApp();
      await signIn(account(["ext.auto2"], ["ext.auto", "ext.auto2"]));

      expect(inAccount()).toEqual(["ext.auto", "ext.auto2"]);
    });

    const openLink = async () => {
      window.history.replaceState({}, "", "/?autoinstall-ext.auto=true");
      try {
        return await openApp();
      } finally {
        window.history.replaceState({}, "", "/");
      }
    };

    it("keeps an extension installed from a link, even if the account had uninstalled it", async () => {
      await openLink();
      await signIn(account(["ext.auto2"], ["ext.auto", "ext.auto2"]));

      expect(inAccount()).toEqual(["ext.auto", "ext.auto2"]);
    });

    it("keeps an extension a link asked for when it was already installed automatically", async () => {
      await openApp();
      await openLink();
      await signIn(account(["ext.auto2"], ["ext.auto", "ext.auto2"]));

      expect(inAccount()).toEqual(["ext.auto", "ext.auto2"]);
    });

    it("lets a link win over an uninstall made after the extension was installed by hand", async () => {
      localStorage.setItem("sb-installed-extensions", '["ext.auto"]');
      localStorage.setItem(
        "sb-installed-extensions-meta",
        JSON.stringify({
          installedAtMs: { "ext.auto": LONG_AGO },
          updatedAtMs: LONG_AGO,
        })
      );
      await openLink();
      await signIn(
        account(["ext.auto2"], ["ext.auto", "ext.auto2"], {
          uninstalledAtMs: { "ext.auto": LONG_AGO * 2 },
          updatedAtMs: LONG_AGO * 2,
        })
      );

      expect(inAccount()).toEqual(["ext.auto", "ext.auto2"]);
    });

    it("tells the account about an earlier uninstall at sign-in, so another device doesn't install it", async () => {
      const phone = await openApp();
      phone.unloadExtension("ext.auto");
      await signIn(account(["ext.auto2"], ["ext.auto2"]));

      const profile = login.profile.value;
      localStorage.clear();
      login = createTestLogin({ userId: "user-1", profile });
      await openApp();

      expect(inAccount()).toEqual(["ext.auto2"]);
      expect(onDevice()).toEqual(["ext.auto2"]);
    });

    it("lets a newer install on the account win over an uninstall made while signed out", async () => {
      const manager = await openApp();
      manager.unloadExtension("ext.auto");
      const later = Date.now() + 1_000;
      await signIn(
        account(["ext.auto", "ext.auto2"], ["ext.auto", "ext.auto2"], {
          installedAtMs: { "ext.auto": later, "ext.auto2": later },
        })
      );

      expect(inAccount()).toEqual(["ext.auto", "ext.auto2"]);
    });

    it("tells a new account what was uninstalled before signing up, so an older install elsewhere doesn't bring it back", async () => {
      const firstDevice = await openApp();
      await firstDevice.loadExtension(chosen);
      firstDevice.unloadExtension("ext.chosen");
      const newAccount = { ...login.localConfig.value };
      expect(newAccount.autoinstallHandledExtensions).toEqual(
        expect.arrayContaining(["ext.auto", "ext.auto2", "ext.chosen"])
      );

      localStorage.setItem(
        "sb-installed-extensions",
        '["ext.auto","ext.auto2","ext.chosen"]'
      );
      localStorage.setItem(
        "sb-installed-extensions-meta",
        JSON.stringify({
          installedAtMs: { "ext.chosen": Date.now() - 60_000 },
          updatedAtMs: 0,
        })
      );
      login = createTestLogin();
      await openApp();
      await signIn(newAccount);

      expect(inAccount()).toEqual(["ext.auto", "ext.auto2"]);
    });

    it("trusts the device's own list while signed out, not the older app's partial copy of it", async () => {
      localStorage.setItem(
        "sb-installed-extensions",
        '["ext.auto","ext.chosen"]'
      );
      localStorage.setItem(
        "sb-autoinstall-handled-extensions",
        '["ext.auto","ext.auto2"]'
      );
      login = createTestLogin({
        localConfig: account(
          ["ext.auto2", "ext.chosen"],
          ["ext.auto", "ext.auto2"]
        ),
      });
      await openApp();

      expect(onDevice()).toEqual(["ext.auto", "ext.chosen"]);
      expect(login.localConfig.value.installedExtensions).toEqual([
        "ext.auto",
        "ext.chosen",
      ]);
    });
  });

  it("loadDefaultExtensions() merges the autoinstall-handled set between local storage and the profile config", async () => {
    localStorage.setItem(
      "sb-autoinstall-handled-extensions",
      JSON.stringify(["ext.handled-local-only"])
    );

    login = createTestLogin({
      userId: "user-1",
      profile: {
        name: "Test",
        config: {
          autoinstallHandledExtensions: ["ext.handled-profile-only"],
        },
      } as UserProfile,
    });

    const manager = createExtensionManager(login, {
      defaultExtensions: { id: "set.empty-handled-merge", extensions: [] },
    });

    await manager.loadDefaultExtensions();

    expect(
      (
        JSON.parse(
          localStorage.getItem("sb-autoinstall-handled-extensions") ?? "[]"
        ) as string[]
      ).sort()
    ).toEqual(["ext.handled-local-only", "ext.handled-profile-only"]);
    expect((getProfileHandled(login) as string[]).sort()).toEqual([
      "ext.handled-local-only",
      "ext.handled-profile-only",
    ]);
  });

  it("does not reinstall an extension that was uninstalled on another device, and propagates the uninstall to a stale local cache (regression for #1454)", async () => {
    const crossDeviceExtension = {
      import: importModule("pkg://cross-device"),
      meta: {
        id: "ext.cross-device",
        translations: {
          en: { title: "Cross Device", description: "Cross Device" },
        },
      },
    };
    const extensionSet: ExtensionSet = {
      id: "set.cross-device",
      extensions: [crossDeviceExtension],
    };
    mockExtensionModule("pkg://cross-device");

    // Device A: install the extension while logged in. This writes the ID
    // and its install-time metadata to both local storage and the profile.
    login = createTestLogin({
      userId: "user-1",
      profile: { name: "Test" } as UserProfile,
    });
    const deviceA = createExtensionManager(login, {
      defaultExtensions: extensionSet,
    });
    await deviceA.loadExtension(crossDeviceExtension);
    expect(getProfileInstalled(login)).toEqual(["ext.cross-device"]);

    // Device B: simulate having earlier pulled the profile down and cached
    // the extension in its own (separate) local storage — captured here,
    // before device A's uninstall below changes the profile.
    const deviceBLocalIds = localStorage.getItem("sb-installed-extensions");
    const deviceBLocalMeta = localStorage.getItem(
      "sb-installed-extensions-meta"
    );

    // Device A: uninstall the extension. This removes it — and bumps the
    // sync metadata — on both local storage and the profile.
    deviceA.unloadExtension("ext.cross-device");
    expect(getProfileInstalled(login)).toEqual([]);

    // Switch the shared local storage to device B's stale, pre-uninstall
    // snapshot, and boot a fresh manager for it (same account/profile, since
    // the profile is the synced, server-side source of truth both devices
    // read from).
    localStorage.setItem("sb-installed-extensions", deviceBLocalIds ?? "[]");
    if (deviceBLocalMeta) {
      localStorage.setItem("sb-installed-extensions-meta", deviceBLocalMeta);
    }
    const deviceB = createExtensionManager(login, {
      defaultExtensions: extensionSet,
    });

    // Reset the load log — it already recorded device A's earlier install —
    // so it only reflects what device B's own sync does.
    loadedModules.length = 0;
    await deviceB.loadSavedExtensions();

    // Device B must NOT resurrect the extension...
    expect(loadedModules).toEqual([]);
    expect(
      deviceB.getExtensions().find((e) => e.id === "ext.cross-device")
        ?.installed
    ).toBeFalsy();
    // ...and must NOT write it back into the profile, undoing device A's
    // uninstall for every other device.
    expect(getProfileInstalled(login)).toEqual([]);
    // Device B's own stale cache is corrected to match.
    expect(
      JSON.parse(localStorage.getItem("sb-installed-extensions") ?? "[]")
    ).toEqual([]);
  });

  it("does not wipe the profile when the boot-time extension sync races the profile load (regression for #1318)", async () => {
    localStorage.setItem(
      "sb-installed-extensions",
      JSON.stringify(["ext.race"])
    );

    // Simulates a returning, already-authenticated user: the session is
    // restored from local storage synchronously, so `userId` is set
    // immediately, but the profile is fetched asynchronously and hasn't
    // resolved yet when the app boots and loads default extensions.
    login = createTestLogin({ userId: "user-1", profile: null });

    const defaultExtensions: ExtensionSet = {
      id: "set.race",
      extensions: [
        {
          import: importModule("pkg://race"),
          meta: {
            id: "ext.race",
            translations: {
              en: { title: "Race", description: "Race extension" },
            },
          },
        },
      ],
    };

    const manager = createExtensionManager(login, { defaultExtensions });
    mockExtensionModule("pkg://race");

    await manager.loadDefaultExtensions();

    // Before commit 4e15dad's fix, this would have called
    // `login.updateProfile({ config: { installedExtensions: [...] } })`
    // while `profile.value` was still null, saving a bare `{ name: "" }`
    // profile and permanently wiping any real profile data once the write
    // reached the server.
    expect(login.profile.value).toBeNull();

    // Once the real profile finishes loading, the sync effect re-runs and
    // correctly adopts the locally-installed extension into it.
    login.profile.value = {
      name: "Real Name",
      location: "Real Location",
    } as UserProfile;

    await waitForCondition(() => {
      const saved = getProfileInstalled(login);
      return Array.isArray(saved) && saved.includes("ext.race");
    });

    expect(login.profile.value?.name).toBe("Real Name");
    expect(login.profile.value?.location).toBe("Real Location");
    expect(getProfileInstalled(login)).toEqual(["ext.race"]);
  });

  it("does not spam-overwrite the profile when multiple extensions load while the profile fetch is still in flight (regression for #1357)", async () => {
    let resolveProfile: (profile: UserProfile) => void = () => undefined;
    const profilePromise = new Promise<UserProfile>((resolve) => {
      resolveProfile = resolve;
    });

    // Simulates a returning, already-authenticated user whose session is
    // restored synchronously but whose profile fetch (`login.profilePromise`)
    // is still pending when extension loading kicks off at boot.
    login = createTestLogin({
      userId: "user-1",
      profile: null,
      profilePromise,
    });

    const manager = createExtensionManager(login);

    // Use `import`-based (not `url`-based) extensions, each backed by a
    // deferred promise, so each one's install resolves under direct,
    // synchronous test control instead of racing real
    // dynamic-import/module-mock timing.
    const moduleA = createDeferredExtensionModule("ext.spam-a");
    const moduleB = createDeferredExtensionModule("ext.spam-b");
    const extensionA = {
      import: () => moduleA.promise,
      meta: {
        id: "ext.spam-a",
        translations: {
          en: { title: "Spam A", description: "Spam A extension" },
        },
      },
    };
    const extensionB = {
      import: () => moduleB.promise,
      meta: {
        id: "ext.spam-b",
        translations: {
          en: { title: "Spam B", description: "Spam B extension" },
        },
      },
    };

    const updateProfileSpy = vi.spyOn(login, "updateProfile");

    const loadAPromise = manager.loadExtension(extensionA);
    const loadBPromise = manager.loadExtension(extensionB);

    // Finish extension A's install while the profile is still null — this is
    // the exact moment the old, unguarded code would compute its profile
    // write against an empty profile and capture a stale single-ID value.
    moduleA.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    // Finish extension B's install, still before the profile resolves.
    moduleB.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    // Now let the profile fetch resolve, exactly as `LoginManager` would:
    // `profile.value` is set before/at the point awaiters of `profilePromise`
    // resume.
    const realProfile = { name: "Real Name" } as UserProfile;
    login.profile.value = realProfile;
    resolveProfile(realProfile);

    await Promise.all([loadAPromise, loadBPromise]);
    // Let each install's post-`await installationPromise` continuation
    // (which awaits the now-resolved profile before writing) finish too.
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    // Both extensions should have merged into a single, complete list — not
    // overwritten each other down to just the last one to resolve.
    expect(getProfileInstalled(login)).toEqual(
      expect.arrayContaining(["ext.spam-a", "ext.spam-b"])
    );
    expect((getProfileInstalled(login) as string[]).length).toBe(2);

    // This is the actual bug report (#1357): loading the app was writing the
    // profile repeatedly with no user action. Merging both extensions should
    // take exactly one write, not one per extension racing the profile load.
    // The #1454 fix added a second config key (`installedExtensionsMeta`,
    // the per-extension install-time bookkeeping) that's always written
    // alongside `installedExtensions`, via `saveProfileConfigValues` — both
    // keys land in the same `updateProfile` call, so this is still 1.
    expect(updateProfileSpy).toHaveBeenCalledTimes(1);
  });

  it("loadExtension(ext, undefined, { persist: false }) installs without writing to local storage or the profile config", async () => {
    login = createTestLogin({
      userId: "user-1",
      profile: { name: "Test" } as UserProfile,
    });
    const manager = createExtensionManager(login);
    mockExtensionModule("pkg://scoped-install");

    const loaded = await manager.loadExtension(
      {
        import: importModule("pkg://scoped-install"),
        meta: {
          id: "ext.scoped-install",
          translations: {
            en: { title: "Scoped", description: "Scoped extension" },
          },
        },
      },
      undefined,
      { persist: false }
    );

    expect(loaded).toBe(true);
    expect(manager.getExtensions()[0]?.installed).toBe(true);
    expect(
      JSON.parse(localStorage.getItem("sb-installed-extensions") ?? "[]")
    ).toEqual([]);
    expect(getProfileInstalled(login)).toBeUndefined();
  });

  it("loadExtension(..., { persist: false }) does not persist an unregistered dependency it installs either", async () => {
    const manager = createExtensionManager(login);
    mockExtensionModule("pkg://scoped-dependent");
    mockExtensionModule("pkg://scoped-dependency");

    const dependency = {
      import: importModule("pkg://scoped-dependency"),
      meta: {
        id: "ext.scoped-dependency",
        translations: {
          en: { title: "Dependency", description: "Dependency" },
        },
      },
    };
    // Register the dependency as known (via a set) without installing it,
    // so `loadExtension` below has to install it as a side effect of
    // installing the dependent.
    await manager.loadExtensionSet(
      { id: "set.scoped-dependency", extensions: [dependency] },
      () => false
    );

    const loaded = await manager.loadExtension(
      {
        import: importModule("pkg://scoped-dependent"),
        meta: {
          id: "ext.scoped-dependent",
          translations: {
            en: { title: "Dependent", description: "Dependent" },
          },
          dependencies: ["ext.scoped-dependency"],
        },
      },
      undefined,
      { persist: false }
    );

    expect(loaded).toBe(true);
    expect(
      manager.getExtensions().find((e) => e.id === "ext.scoped-dependency")
        ?.installed
    ).toBe(true);
    expect(
      JSON.parse(localStorage.getItem("sb-installed-extensions") ?? "[]")
    ).toEqual([]);
  });

  it("unloadExtension(id, { persist: false }) uninstalls without touching local storage or the profile config", async () => {
    login = createTestLogin({
      userId: "user-1",
      profile: { name: "Test" } as UserProfile,
    });
    const manager = createExtensionManager(login);
    mockExtensionModule("pkg://scoped-uninstall");

    await manager.loadExtension({
      import: importModule("pkg://scoped-uninstall"),
      meta: {
        id: "ext.scoped-uninstall",
        translations: {
          en: { title: "Scoped Uninstall", description: "Scoped Uninstall" },
        },
      },
    });
    expect(getProfileInstalled(login)).toEqual(["ext.scoped-uninstall"]);

    manager.unloadExtension("ext.scoped-uninstall", { persist: false });

    expect(manager.getExtensions()[0]?.installed).toBe(false);
    // The default-persisted install from before the scoped uninstall is
    // still there — a scoped uninstall must never touch storage.
    expect(getProfileInstalled(login)).toEqual(["ext.scoped-uninstall"]);
    expect(
      JSON.parse(localStorage.getItem("sb-installed-extensions") ?? "[]")
    ).toEqual(["ext.scoped-uninstall"]);
  });

  it("reconcileInstalledExtensions() swaps the installed set to exactly the target ids, without persisting", async () => {
    const defaultExtensions: ExtensionSet = {
      id: "set.reconcile",
      extensions: [
        {
          import: importModule("pkg://reconcile-default"),
          meta: {
            id: "ext.reconcile-default",
            translations: {
              en: { title: "Default", description: "Default" },
            },
          },
        },
        {
          import: importModule("pkg://reconcile-target"),
          meta: {
            id: "ext.reconcile-target",
            translations: { en: { title: "Target", description: "Target" } },
          },
        },
      ],
    };
    mockExtensionModule("pkg://reconcile-default");
    mockExtensionModule("pkg://reconcile-target");

    const manager = createExtensionManager(login, { defaultExtensions });
    await manager.loadExtensionSet(defaultExtensions, () => false); // register as known, install nothing
    await manager.loadExtension(defaultExtensions.extensions[0]!);
    expect(
      manager.getExtensions().find((e) => e.id === "ext.reconcile-default")
        ?.installed
    ).toBe(true);

    await manager.reconcileInstalledExtensions(["ext.reconcile-target"]);

    const extensions = manager.getExtensions();
    expect(
      extensions.find((e) => e.id === "ext.reconcile-default")?.installed
    ).toBe(false);
    expect(
      extensions.find((e) => e.id === "ext.reconcile-target")?.installed
    ).toBe(true);
    expect(
      JSON.parse(localStorage.getItem("sb-installed-extensions") ?? "[]")
    ).toEqual(["ext.reconcile-default"]);
  });

  it("reconcileInstalledExtensions(null) restores exactly the viewer's saved default set, without re-persisting it", async () => {
    localStorage.setItem(
      "sb-installed-extensions",
      JSON.stringify(["ext.reconcile-null-default"])
    );
    const defaultExtensions: ExtensionSet = {
      id: "set.reconcile-null",
      extensions: [
        {
          import: importModule("pkg://reconcile-null-default"),
          meta: {
            id: "ext.reconcile-null-default",
            translations: { en: { title: "Default", description: "Default" } },
          },
        },
      ],
    };
    mockExtensionModule("pkg://reconcile-null-default");

    const manager = createExtensionManager(login, { defaultExtensions });
    // Simulate having entered a customization: uninstall the default (scoped)
    // and install something else in its place.
    await manager.loadDefaultExtensions();
    manager.unloadExtension("ext.reconcile-null-default", { persist: false });

    await manager.reconcileInstalledExtensions(null);

    expect(
      manager.getExtensions().find((e) => e.id === "ext.reconcile-null-default")
        ?.installed
    ).toBe(true);
    // Restoring the default set didn't re-write storage — it was already there.
    expect(
      JSON.parse(localStorage.getItem("sb-installed-extensions") ?? "[]")
    ).toEqual(["ext.reconcile-null-default"]);
  });

  describe("a customization that's active before the extension catalog loads", () => {
    const makeSet = (): ExtensionSet => ({
      id: "set.early-customization",
      extensions: [
        {
          import: importModule("pkg://early-autoinstall"),
          meta: {
            id: "ext.early-autoinstall",
            translations: { en: { title: "Auto", description: "Auto" } },
            autoinstall: true,
          },
        },
        {
          import: importModule("pkg://early-saved"),
          meta: {
            id: "ext.early-saved",
            translations: { en: { title: "Saved", description: "Saved" } },
          },
        },
        {
          import: importModule("pkg://early-target"),
          meta: {
            id: "ext.early-target",
            translations: { en: { title: "Target", description: "Target" } },
          },
        },
      ],
    });
    // Only this set's ids: earlier tests leave registrations behind in the
    // shared `ExtensionInitalizer`.
    const installedIds = (manager: ExtensionManager) =>
      manager
        .getExtensions()
        .filter((e) => e.installed && e.id.startsWith("ext.early-"))
        .map((e) => e.id);

    beforeEach(() => {
      localStorage.setItem(
        "sb-installed-extensions",
        JSON.stringify(["ext.early-saved"])
      );
      mockExtensionModule("pkg://early-autoinstall");
      mockExtensionModule("pkg://early-saved");
      mockExtensionModule("pkg://early-target");
    });

    it("installs the customization's extensions, and not the viewer's own, once the default set loads", async () => {
      const manager = createExtensionManager(login, {
        defaultExtensions: makeSet(),
      });

      await manager.reconcileInstalledExtensions(["ext.early-target"]);
      await manager.loadDefaultExtensions();

      expect(installedIds(manager)).toEqual(["ext.early-target"]);
      // The viewer's own saved set is untouched for when they leave.
      expect(
        JSON.parse(localStorage.getItem("sb-installed-extensions") ?? "[]")
      ).toEqual(["ext.early-saved"]);
    });

    it("doesn't add the viewer's saved extensions to an active customization when they're re-synced (e.g. on sign-in)", async () => {
      const manager = createExtensionManager(login, {
        defaultExtensions: makeSet(),
      });
      await manager.reconcileInstalledExtensions(["ext.early-target"]);
      await manager.loadDefaultExtensions();

      await manager.loadSavedExtensions();

      expect(installedIds(manager)).toEqual(["ext.early-target"]);
    });

    it("gives the viewer their own extensions, auto-installs included, when the customization is left", async () => {
      const manager = createExtensionManager(login, {
        defaultExtensions: makeSet(),
      });
      await manager.reconcileInstalledExtensions(["ext.early-target"]);
      await manager.loadDefaultExtensions();

      await manager.reconcileInstalledExtensions(null);

      expect(installedIds(manager).sort()).toEqual([
        "ext.early-autoinstall",
        "ext.early-saved",
      ]);
    });
  });

  describe("reconcileInstalledExtensions() with bundled (import-based) extensions", () => {
    const bundled = (id: string, dependencies?: string[]) => ({
      import: () =>
        Promise.resolve({
          default: () => registerExtension({ id, init: () => ({}) }),
        }),
      meta: {
        id,
        translations: { en: { title: id, description: id } },
        dependencies,
      },
    });
    const isRegistered = (id: string) =>
      ExtensionInitalizer.getInstance().isExtensionRegistered(id);

    afterEach(() => {
      for (const id of ["ext.bundled-a", "ext.bundled-b", "ext.bundled-dep"]) {
        ExtensionInitalizer.getInstance().unregisterExtension(id);
      }
    });

    it("uninstalls a bundled extension that's no longer wanted", async () => {
      const set: ExtensionSet = {
        id: "set.bundled",
        extensions: [bundled("ext.bundled-a"), bundled("ext.bundled-b")],
      };
      const manager = createExtensionManager(login, {
        defaultExtensions: set,
      });
      await manager.loadExtensionSet(set, () => false);

      await manager.reconcileInstalledExtensions([
        "ext.bundled-a",
        "ext.bundled-b",
      ]);
      expect(isRegistered("ext.bundled-a")).toBe(true);
      expect(isRegistered("ext.bundled-b")).toBe(true);

      await manager.reconcileInstalledExtensions(["ext.bundled-b"]);

      expect(isRegistered("ext.bundled-a")).toBe(false);
      expect(isRegistered("ext.bundled-b")).toBe(true);
    });

    it("keeps what a wanted extension depends on", async () => {
      const set: ExtensionSet = {
        id: "set.bundled-dep",
        extensions: [
          bundled("ext.bundled-a", ["ext.bundled-dep"]),
          bundled("ext.bundled-dep"),
        ],
      };
      const manager = createExtensionManager(login, {
        defaultExtensions: set,
      });
      await manager.loadExtensionSet(set, () => false);

      await manager.reconcileInstalledExtensions(["ext.bundled-a"]);
      expect(isRegistered("ext.bundled-dep")).toBe(true);

      // A later swap (e.g. the viewer adding another extension) mustn't
      // drop the dependency out from under the extension still using it.
      await manager.reconcileInstalledExtensions(["ext.bundled-a"]);

      expect(isRegistered("ext.bundled-a")).toBe(true);
      expect(isRegistered("ext.bundled-dep")).toBe(true);
    });
  });

  it("reconcileInstalledExtensions() warns and skips an id with no matching known extension", async () => {
    const manager = createExtensionManager(login);
    const warnSpy = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);

    await expect(
      manager.reconcileInstalledExtensions(["ext.does-not-exist"])
    ).resolves.toBeUndefined();

    expect(
      warnSpy.mock.calls.some((call) =>
        String(call[0] ?? "").includes("ext.does-not-exist")
      )
    ).toBe(true);
    warnSpy.mockRestore();
  });

  describe("registerSettingsPanel()", () => {
    it("starts with no registered panels", () => {
      const manager = createExtensionManager(login);

      expect(manager.settingsPanels.value).toEqual({});
    });

    it("adds a panel renderer under the extension's id", () => {
      const manager = createExtensionManager(login);
      const render = () => "panel content";

      manager.registerSettingsPanel("ext.custom-settings", render);

      expect(manager.settingsPanels.value["ext.custom-settings"]).toBe(render);
    });

    it("removes the panel when the returned cleanup function is called", () => {
      const manager = createExtensionManager(login);
      const unregister = manager.registerSettingsPanel(
        "ext.custom-settings",
        () => "panel content"
      );

      unregister();

      expect(
        manager.settingsPanels.value["ext.custom-settings"]
      ).toBeUndefined();
    });

    it("does not remove a later registration for the same id when an earlier registration's cleanup runs", () => {
      const manager = createExtensionManager(login);
      const firstUnregister = manager.registerSettingsPanel(
        "ext.custom-settings",
        () => "first"
      );
      const secondRender = () => "second";
      manager.registerSettingsPanel("ext.custom-settings", secondRender);

      firstUnregister();

      expect(manager.settingsPanels.value["ext.custom-settings"]).toBe(
        secondRender
      );
    });
  });
});

describe("mergeInstalledExtensionIds()", () => {
  const meta = (
    overrides: Partial<InstalledExtensionsMeta> = {}
  ): InstalledExtensionsMeta => ({
    installedAtMs: {},
    uninstalledAtMs: {},
    updatedAtMs: 0,
    ...overrides,
  });

  it("keeps an ID that's installed on both sides", () => {
    const result = mergeInstalledExtensionIds(
      {
        ids: new Set(["ext.a"]),
        meta: meta({ installedAtMs: { "ext.a": 100 }, updatedAtMs: 100 }),
      },
      {
        ids: new Set(["ext.a"]),
        meta: meta({ installedAtMs: { "ext.a": 100 }, updatedAtMs: 100 }),
      },
      200
    );

    expect([...result.ids]).toEqual(["ext.a"]);
  });

  it("adopts a local-only install into the profile when the profile hasn't caught up yet", () => {
    const result = mergeInstalledExtensionIds(
      {
        ids: new Set(["ext.a"]),
        meta: meta({ installedAtMs: { "ext.a": 100 }, updatedAtMs: 100 }),
      },
      { ids: new Set(), meta: meta() },
      200
    );

    expect([...result.ids]).toEqual(["ext.a"]);
    expect(result.profileMeta.installedAtMs["ext.a"]).toBe(100);
  });

  it("adopts a profile-only install into local storage when local hasn't caught up yet", () => {
    const result = mergeInstalledExtensionIds(
      { ids: new Set(), meta: meta() },
      {
        ids: new Set(["ext.a"]),
        meta: meta({ installedAtMs: { "ext.a": 100 }, updatedAtMs: 100 }),
      },
      200
    );

    expect([...result.ids]).toEqual(["ext.a"]);
    expect(result.localMeta.installedAtMs["ext.a"]).toBe(100);
  });

  const installedAt = (id: string, atMs: number) => ({
    ids: new Set([id]),
    meta: meta({ installedAtMs: { [id]: atMs }, updatedAtMs: atMs }),
  });
  const uninstalledAt = (id: string, atMs: number) => ({
    ids: new Set<string>(),
    meta: meta({ uninstalledAtMs: { [id]: atMs }, updatedAtMs: atMs }),
  });

  it("removes an extension the account uninstalled after this device got it (core #1454 repro)", () => {
    const result = mergeInstalledExtensionIds(
      installedAt("ext.x", 100),
      uninstalledAt("ext.x", 300),
      400
    );

    expect([...result.ids]).toEqual([]);
    expect(result.localMeta.installedAtMs["ext.x"]).toBeUndefined();
  });

  it("removes an extension this device uninstalled after the account got it, and passes the uninstall on to other devices", () => {
    const result = mergeInstalledExtensionIds(
      uninstalledAt("ext.x", 300),
      installedAt("ext.x", 100),
      400
    );
    expect([...result.ids]).toEqual([]);

    const otherDevice = mergeInstalledExtensionIds(
      installedAt("ext.x", 100),
      { ids: result.ids, meta: result.profileMeta },
      500
    );
    expect([...otherDevice.ids]).toEqual([]);
  });

  it("keeps an extension that was installed again after the uninstall", () => {
    const local = mergeInstalledExtensionIds(
      installedAt("ext.x", 300),
      uninstalledAt("ext.x", 100),
      400
    );
    const profile = mergeInstalledExtensionIds(
      uninstalledAt("ext.x", 100),
      installedAt("ext.x", 300),
      400
    );

    expect([...local.ids]).toEqual(["ext.x"]);
    expect([...profile.ids]).toEqual(["ext.x"]);
  });

  it("does not treat a newer change on the other side as an uninstall", () => {
    const newer = { ids: new Set<string>(), meta: meta({ updatedAtMs: 300 }) };

    expect([
      ...mergeInstalledExtensionIds(installedAt("ext.x", 100), newer, 400).ids,
    ]).toEqual(["ext.x"]);
    expect([
      ...mergeInstalledExtensionIds(newer, installedAt("ext.x", 100), 400).ids,
    ]).toEqual(["ext.x"]);
  });

  it("recognizes an account's uninstall from before uninstall times were recorded", () => {
    const result = mergeInstalledExtensionIds(
      installedAt("ext.x", 100),
      {
        ids: new Set(),
        meta: meta({ updatedAtMs: 300 }),
        handledIds: new Set(["ext.x"]),
      },
      400
    );

    expect([...result.ids]).toEqual([]);
  });

  it("does not infer a deletion for an ID with no recorded install time, even if the other side was updated more recently", () => {
    // Legacy data from before this metadata existed (or any ID with an
    // untracked install time) must never be treated as deleted just because
    // the other store's single `updatedAtMs` scalar (bumped by *any*
    // unrelated add/remove) happens to be more recent — that scalar isn't
    // per-extension, so there's no real evidence this specific ID was
    // actually removed. Falls back to the pre-fix adopt behavior instead.
    const result = mergeInstalledExtensionIds(
      { ids: new Set(["ext.legacy"]), meta: meta() },
      { ids: new Set(), meta: meta({ updatedAtMs: 300 }) },
      400
    );

    expect([...result.ids]).toEqual(["ext.legacy"]);
  });
});
