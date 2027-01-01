// @vitest-environment jsdom
import { signal } from "@preact/signals";
import type { Mock } from "vitest";
import {
  createInactiveTabsManager,
  INACTIVE_TABS_CATEGORY,
} from "@packages/seed-bible/seed-bible/managers/InactiveTabsManager";
import { createTabs } from "@packages/seed-bible/seed-bible/managers/TabsManager";
import { createTabsLayout } from "@packages/seed-bible/seed-bible/managers/TabsLayoutManager";
import {
  createSavesManager,
  type SavesPayload,
} from "@packages/seed-bible/seed-bible/managers/SavesManager";
import { createInMemoryRecordStore } from "@packages/seed-bible/seed-bible/managers/OfflineRecordStore";
import { createSettings } from "@packages/seed-bible/seed-bible/managers/SettingsManager";
import { createFeaturesManager } from "@packages/seed-bible/seed-bible/managers/FeaturesManager";
import { createBibleDataManager } from "@packages/seed-bible/seed-bible/managers/BibleDataManager";
import { FreeUseBibleAPI } from "@packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";
import { CasualOSManager } from "@packages/seed-bible/seed-bible/managers/OsManager";
import {
  createNavigationManager,
  type NavigationManager,
} from "@packages/seed-bible/seed-bible/managers/NavigationManager";
import { createI18nManager } from "@packages/seed-bible/seed-bible/i18n/I18nManager";
import type {
  LoginManager,
  UserProfile,
} from "@packages/seed-bible/seed-bible/managers/LoginManager";
import {
  EXAMPLE_API_ENDPOINT,
  createExampleManagerResponseMap,
} from "./testUtils/mockBibleApiData";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 18);
const originalFetch = globalThis.fetch;

interface StoredTab {
  bookId: string;
  chapterNumber: number;
  /** Days since the tab was opened and last used. */
  idleDays: number;
}

/** Stores tabs as a previous visit left them; the first is selected. */
function storeTabs(tabs: StoredTab[], slotTabIds: string[] = ["tab-1"]) {
  window.localStorage.setItem(
    "sb-tabs-state",
    JSON.stringify({
      version: 1,
      tabs: tabs.map((tab, index) => ({
        id: `tab-${index + 1}`,
        translationId: "AAB",
        bookId: tab.bookId,
        chapterNumber: tab.chapterNumber,
        createdAt: NOW - tab.idleDays * DAY,
        lastUsedAt: NOW - tab.idleDays * DAY,
      })),
      selectedTabId: "tab-1",
      layout: slotTabIds.length > 1 ? "split-2v" : "single",
      slotTabIds,
      selectedSlotIndex: 0,
    })
  );
}

describe("InactiveTabsManager", () => {
  let navigation: NavigationManager;
  let os: CasualOSManager;
  let recordDataMock: Mock;
  let captureMock: Mock;
  let warnSpy: Mock;
  let logSpy: Mock;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    window.history.replaceState(null, "", "/");
    const responses = createExampleManagerResponseMap();
    globalThis.fetch = vi.fn((url: string) => {
      const response = responses[url];
      if (!response) throw new Error(`No mocked response for ${url}`);
      return Promise.resolve(response);
    }) as unknown as typeof fetch;

    os = CasualOSManager();
    vi.spyOn(os, "getData").mockResolvedValue({
      success: false,
      errorCode: "data_not_found",
      errorMessage: "Data not found",
    } as never);
    recordDataMock = vi
      .spyOn(os, "recordData")
      .mockResolvedValue(undefined as never) as unknown as Mock;
    captureMock = vi.fn();
    (globalThis as any).posthog = { capture: captureMock };
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
  });

  afterEach(() => {
    navigation?.dispose();
    window.history.replaceState(null, "", "/");
    window.localStorage.clear();
    globalThis.fetch = originalFetch;
    delete (globalThis as any).posthog;
    warnSpy.mockRestore();
    logSpy.mockRestore();
    vi.useRealTimers();
  });

  function setup(
    options: {
      signedIn?: boolean;
      config?: Record<string, unknown>;
      experiment?: boolean;
      deviceStorage?: boolean;
    } = {}
  ) {
    const {
      signedIn = true,
      config = {},
      experiment = true,
      deviceStorage = true,
    } = options;
    const profile = signal<UserProfile | null>(
      signedIn ? ({ name: "Reader", config } as UserProfile) : null
    );
    const login = {
      userId: signal(signedIn ? "user-1" : null),
      profile,
      cachedProfile: signal(null),
      localConfig: signal({}),
      isLocalConfigHydrated: signal(true),
      profilePromise: null,
      login: vi.fn().mockResolvedValue(undefined),
      updateProfile: vi.fn(async (next: Partial<UserProfile>) => {
        profile.value = { ...profile.value!, ...next };
      }),
    } as unknown as LoginManager;

    navigation = createNavigationManager();
    const i18n = createI18nManager(navigation, ["en"]);
    const data = createBibleDataManager(
      new FreeUseBibleAPI(EXAMPLE_API_ENDPOINT)
    );
    const tabs = createTabs(
      navigation,
      data,
      {
        getChapterHighlights: vi.fn(() => signal({ highlights: [] })),
      } as any,
      {} as any,
      i18n,
      login
    );
    const tabsLayout = createTabsLayout(tabs, signal(true));
    const saves = createSavesManager(
      os,
      login,
      // jsdom has no IndexedDB, so leaving this out means no device storage.
      deviceStorage ? { store: createInMemoryRecordStore<SavesPayload>() } : {}
    );
    const settings = createSettings(os, login, navigation);
    const features = createFeaturesManager({
      isFeatureEnabled: () => experiment,
      onFeatureFlags: (callback) =>
        callback(experiment ? ["inactive-tabs"] : []),
    });

    const ready = signal(false);
    const manager = createInactiveTabsManager({
      tabs,
      tabsLayout,
      saves,
      login,
      settings,
      features,
      ready,
    });

    const load = () => {
      tabs.hydrateStoredTabs();
      tabsLayout.hydrateStoredLayout();
      ready.value = true;
    };
    const openChapters = () =>
      tabs.tabs.value
        .filter((tab) => !tab.slotOnly)
        .map(
          (tab) =>
            `${tab.readingState.bookId.value} ${tab.readingState.chapterNumber.value}`
        );

    return {
      manager,
      tabs,
      tabsLayout,
      saves,
      settings,
      login,
      profile,
      load,
      openChapters,
    };
  }

  async function waitFor(condition: () => boolean, timeoutMs = 1000) {
    const start = performance.now();
    while (!condition()) {
      if (performance.now() - start > timeoutMs) {
        throw new Error("Timed out waiting for condition.");
      }
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  /** Lets any sweep that started finish its write. */
  const settle = async () => {
    for (let i = 0; i < 20; i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  };

  it("moves tabs unused for over 20 days into the Inactive tabs folder and closes them", async () => {
    storeTabs([
      { bookId: "GEN", chapterNumber: 1, idleDays: 1 },
      { bookId: "EXO", chapterNumber: 2, idleDays: 25 },
      { bookId: "GEN", chapterNumber: 2, idleDays: 10 },
    ]);
    const { manager, saves, load, openChapters } = setup();

    load();
    await waitFor(() => manager.movedCount.value > 0);

    expect(openChapters()).toEqual(["GEN 1", "GEN 2"]);
    expect(manager.movedCount.value).toBe(1);
    expect(
      saves.saves.value.map((save) => [
        save.bookId,
        save.chapterNumber,
        save.categories,
      ])
    ).toEqual([["EXO", 2, [INACTIVE_TABS_CATEGORY]]]);
    expect(recordDataMock).toHaveBeenCalledTimes(1);
  });

  it("keeps the selected tab and tabs shown in a panel however old they are", async () => {
    storeTabs(
      [
        { bookId: "GEN", chapterNumber: 1, idleDays: 1 },
        { bookId: "EXO", chapterNumber: 2, idleDays: 25 },
        { bookId: "GEN", chapterNumber: 2, idleDays: 30 },
      ],
      ["tab-1", "tab-2"]
    );
    const { manager, load, openChapters } = setup();

    load();
    await waitFor(() => manager.movedCount.value > 0);

    expect(openChapters()).toEqual(["GEN 1", "EXO 2"]);
  });

  it("leaves a signed-out reader's tabs alone", async () => {
    storeTabs([
      { bookId: "GEN", chapterNumber: 1, idleDays: 1 },
      { bookId: "EXO", chapterNumber: 2, idleDays: 25 },
    ]);
    const { manager, load, openChapters } = setup({ signedIn: false });

    load();
    await settle();

    expect(openChapters()).toEqual(["GEN 1", "EXO 2"]);
    expect(manager.movedCount.value).toBe(0);
    expect(recordDataMock).not.toHaveBeenCalled();
  });

  it("leaves tabs alone when the user turned the sweep off", async () => {
    storeTabs([
      { bookId: "GEN", chapterNumber: 1, idleDays: 1 },
      { bookId: "EXO", chapterNumber: 2, idleDays: 25 },
    ]);
    const { load, openChapters } = setup({
      config: { moveInactiveTabs: false },
    });

    load();
    await settle();

    expect(openChapters()).toEqual(["GEN 1", "EXO 2"]);
    expect(recordDataMock).not.toHaveBeenCalled();
  });

  it("leaves tabs alone outside the experiment", async () => {
    storeTabs([
      { bookId: "GEN", chapterNumber: 1, idleDays: 1 },
      { bookId: "EXO", chapterNumber: 2, idleDays: 25 },
    ]);
    const original = import.meta.env.DEV;
    (import.meta.env as Record<string, unknown>).DEV = false;
    try {
      const { load, openChapters } = setup({ experiment: false });

      load();
      await settle();

      expect(openChapters()).toEqual(["GEN 1", "EXO 2"]);
      expect(recordDataMock).not.toHaveBeenCalled();
    } finally {
      (import.meta.env as Record<string, unknown>).DEV = original;
    }
  });

  it("leaves tabs alone when the app hasn't been opened for over 20 days", async () => {
    // Every tab, the selected one included, was last used 30+ days ago.
    storeTabs([
      { bookId: "GEN", chapterNumber: 1, idleDays: 30 },
      { bookId: "EXO", chapterNumber: 2, idleDays: 35 },
    ]);
    const { manager, load, openChapters } = setup();

    load();
    await settle();

    expect(openChapters()).toEqual(["GEN 1", "EXO 2"]);
    expect(manager.movedCount.value).toBe(0);
  });

  it("keeps the tabs open when the device can't store the save", async () => {
    storeTabs([
      { bookId: "GEN", chapterNumber: 1, idleDays: 1 },
      { bookId: "EXO", chapterNumber: 2, idleDays: 25 },
    ]);
    const { manager, load, openChapters } = setup({ deviceStorage: false });

    load();
    await settle();

    expect(openChapters()).toEqual(["GEN 1", "EXO 2"]);
    expect(manager.movedCount.value).toBe(0);
  });

  it("opens the folder from the notice and remembers the explanation was read", async () => {
    storeTabs([
      { bookId: "GEN", chapterNumber: 1, idleDays: 1 },
      { bookId: "EXO", chapterNumber: 2, idleDays: 25 },
    ]);
    const { manager, saves, login, load } = setup();
    load();
    await waitFor(() => manager.movedCount.value > 0);

    manager.openFolder();

    expect(saves.isFilterActive.value).toBe(true);
    expect(saves.expandedCategories.value.has(INACTIVE_TABS_CATEGORY)).toBe(
      true
    );
    expect(manager.movedCount.value).toBe(0);
    expect(manager.explained.value).toBe(false);

    manager.markExplained();
    await waitFor(() => manager.explained.value);
    expect(login.profile.value?.config).toMatchObject({
      inactiveTabsExplained: true,
    });
  });
  it("doesn't sweep when the reader signs in after the page loaded", async () => {
    storeTabs([
      { bookId: "GEN", chapterNumber: 1, idleDays: 1 },
      { bookId: "EXO", chapterNumber: 2, idleDays: 25 },
    ]);
    const { login, profile, load, openChapters } = setup({ signedIn: false });
    load();
    await settle();

    (login.userId as { value: string | null }).value = "user-1";
    profile.value = { name: "Reader", config: {} } as UserProfile;
    await settle();

    expect(openChapters()).toEqual(["GEN 1", "EXO 2"]);
    expect(recordDataMock).not.toHaveBeenCalled();
  });

  it("follows the profile's setting even before the settings have caught up", async () => {
    storeTabs([
      { bookId: "GEN", chapterNumber: 1, idleDays: 1 },
      { bookId: "EXO", chapterNumber: 2, idleDays: 25 },
    ]);
    const { settings, load, openChapters } = setup({
      config: { moveInactiveTabs: false },
    });
    // The settings still hold the default, as they do for the moment between
    // the profile arriving and the settings re-reading it.
    settings.settings.value = {
      ...settings.settings.value,
      moveInactiveTabs: true,
    };

    load();
    await settle();

    expect(openChapters()).toEqual(["GEN 1", "EXO 2"]);
    expect(recordDataMock).not.toHaveBeenCalled();
  });

  it("sweeps for a reader who used the app daily without reloading it", async () => {
    // No tab was selected or moved for 25 days, but the app was open
    // yesterday, so those days count against the unused tab.
    storeTabs([
      { bookId: "GEN", chapterNumber: 1, idleDays: 25 },
      { bookId: "EXO", chapterNumber: 2, idleDays: 30 },
    ]);
    window.localStorage.setItem("sb-app-last-active", String(NOW - DAY));
    const { manager, load, openChapters } = setup();

    load();
    await waitFor(() => manager.movedCount.value > 0);

    expect(openChapters()).toEqual(["GEN 1"]);
  });

  it("records that the app is active once the tabs have loaded", async () => {
    window.localStorage.setItem("sb-app-last-active", String(NOW - DAY));
    const { load } = setup();

    load();

    expect(window.localStorage.getItem("sb-app-last-active")).toBe(String(NOW));
  });

  it("closes in this window the tabs another window moved", async () => {
    storeTabs([
      { bookId: "GEN", chapterNumber: 1, idleDays: 1 },
      { bookId: "EXO", chapterNumber: 2, idleDays: 25 },
      { bookId: "GEN", chapterNumber: 2, idleDays: 25 },
    ]);
    const { load, openChapters } = setup({ signedIn: false });
    load();
    await settle();

    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "sb-inactive-tabs-moved",
        newValue: JSON.stringify([
          { translationId: "AAB", bookId: "EXO", chapterNumber: 2 },
        ]),
      })
    );

    expect(openChapters()).toEqual(["GEN 1", "GEN 2"]);
  });

  it("leaves open a tab at a moved chapter that this window used recently", async () => {
    storeTabs([
      { bookId: "GEN", chapterNumber: 1, idleDays: 1 },
      { bookId: "EXO", chapterNumber: 2, idleDays: 1 },
    ]);
    const { load, openChapters } = setup({ signedIn: false });
    load();
    await settle();

    // The other window moved its own old tab at EXO 2, under the same id.
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "sb-inactive-tabs-moved",
        newValue: JSON.stringify([
          {
            id: "tab-2",
            translationId: "AAB",
            bookId: "EXO",
            chapterNumber: 2,
          },
        ]),
      })
    );

    expect(openChapters()).toEqual(["GEN 1", "EXO 2"]);
  });

  it("closes the moved tabs in a window that loaded before the sweeping window's long absence", async () => {
    storeTabs([
      { bookId: "GEN", chapterNumber: 1, idleDays: 25 },
      { bookId: "EXO", chapterNumber: 2, idleDays: 50 },
    ]);
    // This window loaded while the app was in use, so its tabs keep their
    // stored times.
    window.localStorage.setItem("sb-app-last-active", String(NOW - DAY));
    const here = setup({ signedIn: false });
    const hereNavigation = navigation;
    here.load();
    await settle();

    // The other window loads after 25 days away, so it pauses its tabs'
    // clocks before sweeping, and its times no longer match this window's.
    window.localStorage.setItem("sb-app-last-active", String(NOW - 25 * DAY));
    const there = setup();
    there.load();
    await waitFor(() => there.manager.movedCount.value > 0);
    expect(there.openChapters()).toEqual(["GEN 1"]);

    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "sb-inactive-tabs-moved",
        newValue: window.localStorage.getItem("sb-inactive-tabs-moved"),
      })
    );

    expect(here.openChapters()).toEqual(["GEN 1"]);
    hereNavigation.dispose();
  });

  it("leaves a shared reading session open when another window moves a tab at its chapter", async () => {
    storeTabs([
      { bookId: "GEN", chapterNumber: 1, idleDays: 1 },
      { bookId: "EXO", chapterNumber: 2, idleDays: 1 },
    ]);
    const { tabs, load, openChapters } = setup({ signedIn: false });
    load();
    await settle();
    // A session at EXO 2, joined weeks ago in a tab that isn't selected. It
    // borrows tab 2's reading state, being at the same chapter.
    const dispose = vi.fn();
    const sessionTab = tabs.addTab({
      id: "session-1",
      document: {},
      readingState: tabs.tabs.value[1]!.readingState,
      dispose,
    } as never);
    sessionTab.createdAt = NOW - 25 * DAY;
    sessionTab.lastUsedAt!.value = NOW - 25 * DAY;
    tabs.selectTab("tab-1");

    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "sb-inactive-tabs-moved",
        newValue: JSON.stringify([
          { translationId: "AAB", bookId: "EXO", chapterNumber: 2 },
        ]),
      })
    );

    expect(openChapters()).toEqual(["GEN 1", "EXO 2", "EXO 2"]);
    expect(dispose).not.toHaveBeenCalled();
  });

  describe("a window left open while the reader is away", () => {
    const HOUR = 60 * 60 * 1000;
    let visibility: DocumentVisibilityState;

    beforeEach(() => {
      // The hourly heartbeat runs on these timers, and is what fires first
      // when a sleeping computer wakes. Faking them drops each test's timers
      // afterwards, so earlier tests' windows don't answer here.
      vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
      vi.setSystemTime(NOW);
      visibility = "visible";
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => visibility,
      });
    });

    afterEach(() => {
      delete (document as { visibilityState?: unknown }).visibilityState;
    });

    /** Wakes the computer `days` after load; the next heartbeat runs. */
    const wakeAfter = (days: number) => {
      vi.setSystemTime(NOW + days * DAY - HOUR);
      vi.advanceTimersByTime(HOUR);
    };
    const touch = () => document.dispatchEvent(new Event("pointerdown"));
    /** Opens the app in a new window, which sweeps on load. */
    const reopen = async () => {
      const firstNavigation = navigation;
      const there = setup();
      there.load();
      await settle();
      firstNavigation.dispose();
      return there.openChapters();
    };
    const storeTwoTabs = () =>
      storeTabs([
        { bookId: "GEN", chapterNumber: 1, idleDays: 1 },
        { bookId: "EXO", chapterNumber: 2, idleDays: 15 },
      ]);

    it("doesn't count the time away when the computer slept", async () => {
      storeTwoTabs();
      setup({ signedIn: false }).load();
      await settle();

      wakeAfter(21);
      touch();

      // EXO 2 counts as 17 days unused: 15 before, then 2 of the 21 away.
      expect(await reopen()).toEqual(["GEN 1", "EXO 2"]);
    });

    it("doesn't count the time away when a locked computer stayed awake", async () => {
      storeTwoTabs();
      setup({ signedIn: false }).load();
      await settle();

      // The page stays visible and the heartbeat keeps running throughout.
      vi.advanceTimersByTime(21 * DAY);
      touch();

      expect(await reopen()).toEqual(["GEN 1", "EXO 2"]);
    });

    it("counts the time when another window was in use meanwhile", async () => {
      storeTwoTabs();
      setup({ signedIn: false }).load();
      await settle();

      window.localStorage.setItem(
        "sb-app-last-active",
        String(NOW + 21 * DAY - 2 * HOUR)
      );
      wakeAfter(21);
      touch();

      expect(await reopen()).toEqual(["GEN 1"]);
    });

    it("counts an absence once when a page loaded in the background is shown", async () => {
      storeTabs([
        { bookId: "GEN", chapterNumber: 1, idleDays: 25 },
        { bookId: "EXO", chapterNumber: 2, idleDays: 45 },
      ]);
      window.localStorage.setItem("sb-app-last-active", String(NOW - 25 * DAY));
      visibility = "hidden";
      setup({ signedIn: false }).load();
      await settle();

      vi.setSystemTime(NOW + HOUR);
      visibility = "visible";
      document.dispatchEvent(new Event("visibilitychange"));

      // 23 of the 25 days away don't count, once: EXO 2 is 22 days unused.
      expect(await reopen()).toEqual(["GEN 1"]);
    });
  });

  it("counts reading in a second panel as using that tab", async () => {
    storeTabs(
      [
        { bookId: "GEN", chapterNumber: 1, idleDays: 1 },
        { bookId: "EXO", chapterNumber: 2, idleDays: 15 },
      ],
      ["tab-1", "tab-2"]
    );
    const { tabs, load } = setup({ signedIn: false });
    load();
    await settle();
    const panelTab = tabs.tabs.value.find(
      (tab) => tab.readingState.bookId.value === "EXO"
    )!;

    vi.setSystemTime(NOW + DAY);
    await panelTab.readingState.selectTranslationAndChapter("AAB", "GEN", 2);
    await waitFor(() => panelTab.readingState.bookId.value === "GEN");

    expect(panelTab.lastUsedAt!.value).toBe(NOW + DAY);
  });

  it("keeps telling the user about moved tabs until they dismiss the notice", async () => {
    storeTabs([
      { bookId: "GEN", chapterNumber: 1, idleDays: 1 },
      { bookId: "EXO", chapterNumber: 2, idleDays: 25 },
    ]);
    const first = setup();
    first.load();
    await waitFor(() => first.manager.movedCount.value > 0);
    navigation.dispose();

    // The next load, before the user saw the notice.
    const second = setup();
    second.load();
    expect(second.manager.movedCount.value).toBe(1);

    second.manager.dismissNotice();
    navigation.dispose();
    const third = setup();
    third.load();
    expect(third.manager.movedCount.value).toBe(0);
  });
});
