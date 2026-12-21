import { computed, effect, signal, type ReadonlySignal } from "@preact/signals";
import { z } from "zod";
import type { FeaturesManager } from "./FeaturesManager";
import type { LoginManager } from "./LoginManager";
import {
  getProfileConfigValue,
  saveProfileConfigValue,
} from "./ProfileConfigSync";
import type { SavesManager } from "./SavesManager";
import {
  PROFILE_MOVE_INACTIVE_TABS,
  type SettingsManager,
} from "./SettingsManager";
import type { TabsLayoutManager } from "./TabsLayoutManager";
import type { ReaderTab, TabsManager } from "./TabsManager";
import {
  type AwayPeriod,
  INACTIVE_TAB_AGE_MS,
  readAppLastActive,
  readAwayPeriods,
  recordAbsence,
  timeInUseSince,
  writeAppLastActive,
} from "./TabsPersistence";
import { captureEvent } from "./Utils";

/** The PostHog flag the sweep runs behind while it's an experiment. */
export const INACTIVE_TABS_FEATURE_FLAG = "inactive-tabs";

/** The saves folder inactive tabs are moved into. */
export const INACTIVE_TABS_CATEGORY = "Inactive tabs";

/** profile.config key set once the user has read the folder's explanation. */
const PROFILE_INACTIVE_TABS_EXPLAINED = "inactiveTabsExplained";

/**
 * How long after load the sweep may still start, while the profile and the
 * experiment flag arrive. Past this the user is reading, and tabs vanishing
 * from under them would be a surprise, so the sweep waits for the next load.
 */
export const SWEEP_WINDOW_MS = 15_000;

/**
 * How often an open, visible app records that it's still in use, as long as
 * the reader has clicked, typed or scrolled since the last time.
 */
const ACTIVE_HEARTBEAT_MS = 60 * 60 * 1000;

/**
 * localStorage key: how many moved tabs the user hasn't been told about yet.
 * Kept until the notice is dismissed or the folder opened, so a sweep while
 * the sidebar is collapsed is still reported when it's next opened.
 */
const UNSEEN_COUNT_KEY = "sb-inactive-tabs-unseen";

/**
 * localStorage key: the tabs the last sweep moved. Another window of the app
 * still holds them, and would write them back into the shared tab list; it
 * hears this key change and closes them too. Tabs are matched on chapter, not
 * id, since each window renumbers its tabs on load, and only closed if they're
 * inactive in this window too.
 */
const MOVED_TABS_KEY = "sb-inactive-tabs-moved";

const movedTabsSchema = z.array(
  z.object({
    translationId: z.string(),
    bookId: z.string(),
    chapterNumber: z.number(),
  })
);
type MovedTab = z.infer<typeof movedTabsSchema>[number];

/**
 * The tabs the sweep may move: shown in the tab strip, not a shared session,
 * on a resolved chapter, and both opened and last used more than
 * {@link INACTIVE_TAB_AGE_MS} of app use ago, not counting the `away` periods.
 * Tabs in `keepIds` (the selected tab and any shown in a panel) always stay.
 */
export function findInactiveTabs(
  tabs: readonly ReaderTab[],
  keepIds: ReadonlySet<string>,
  now: number,
  away: readonly AwayPeriod[] = []
): ReaderTab[] {
  const old = (time: number | undefined) =>
    time !== undefined && timeInUseSince(time, now, away) > INACTIVE_TAB_AGE_MS;
  return tabs.filter(
    (tab) =>
      !tab.slotOnly &&
      !tab.sharedSession &&
      !keepIds.has(tab.id) &&
      tab.readingState.bookId.peek() !== null &&
      old(tab.createdAt) &&
      old(tab.lastUsedAt?.peek())
  );
}

export interface InactiveTabsManager {
  /**
   * How many moved tabs the user hasn't been told about, for the sidebar
   * notice; 0 once it's dismissed or the folder is opened.
   */
  movedCount: ReadonlySignal<number>;
  /** Hides the sidebar notice. */
  dismissNotice: () => void;
  /** Shows the saves list with the Inactive tabs folder open. */
  openFolder: () => void;
  /** Whether the user has read the folder's explanation. */
  explained: ReadonlySignal<boolean>;
  /** Records that the user has read the folder's explanation. */
  markExplained: () => void;
  /** Whether the sweep is available at all (the experiment is on). */
  available: ReadonlySignal<boolean>;
}

function readUnseenCount(): number {
  try {
    const value = Number(window.localStorage.getItem(UNSEEN_COUNT_KEY));
    return Number.isInteger(value) && value > 0 ? value : 0;
  } catch {
    return 0;
  }
}

function writeUnseenCount(count: number): void {
  try {
    if (count > 0) {
      window.localStorage.setItem(UNSEEN_COUNT_KEY, String(count));
    } else {
      window.localStorage.removeItem(UNSEEN_COUNT_KEY);
    }
  } catch {
    // Best-effort; the notice still shows for this load.
  }
}

/**
 * Moves tabs nobody has used for a while into the "Inactive tabs" saves
 * folder when the app loads, so open tabs don't pile up. The tabs are kept
 * as saves rather than deleted, and only closed once the save has stored.
 *
 * Only for readers signed in when the page loaded, since saves belong to an
 * account: a signed-out reader's tabs are left alone, and signing in later
 * doesn't sweep mid-visit. A long absence from the app doesn't age tabs (see
 * `pauseTabClocksDuringAbsence`).
 */
export function createInactiveTabsManager(deps: {
  tabs: TabsManager;
  tabsLayout: TabsLayoutManager;
  saves: SavesManager;
  login: LoginManager;
  settings: SettingsManager;
  features: FeaturesManager;
  /** True once the stored tabs are restored, and the page isn't an embed. */
  ready: ReadonlySignal<boolean>;
}): InactiveTabsManager {
  const { tabs, tabsLayout, saves, login, settings, features, ready } = deps;
  const available = features.isFeatureEnabled(INACTIVE_TABS_FEATURE_FLAG);
  const movedCount = signal(0);

  const explained = computed(
    () =>
      getProfileConfigValue(
        login.profile.value,
        PROFILE_INACTIVE_TABS_EXPLAINED
      ) === true
  );

  const setMovedCount = (count: number) => {
    movedCount.value = count;
    writeUnseenCount(count);
  };

  const api: InactiveTabsManager = {
    movedCount,
    dismissNotice: () => setMovedCount(0),
    openFolder: () => {
      setMovedCount(0);
      saves.isFilterActive.value = true;
      if (!saves.expandedCategories.peek().has(INACTIVE_TABS_CATEGORY)) {
        saves.toggleCategoryExpanded(INACTIVE_TABS_CATEGORY);
      }
    },
    explained,
    markExplained: () => {
      void saveProfileConfigValue(login, PROFILE_INACTIVE_TABS_EXPLAINED, true);
    },
    available,
  };

  if (typeof window === "undefined") {
    return api;
  }

  const keptTabIds = () => {
    const keepIds = new Set<string>([tabs.selectedTabId.peek()]);
    for (const slot of tabsLayout.slots.peek()) {
      if (slot.tab) keepIds.add(slot.tab.id);
    }
    return keepIds;
  };

  const tabsToMove = (now: number) =>
    findInactiveTabs(tabs.tabs.peek(), keptTabIds(), now, readAwayPeriods());

  const describeMoved = (tab: ReaderTab): MovedTab => ({
    translationId: tab.readingState.translationId.peek(),
    bookId: tab.readingState.bookId.peek()!,
    chapterNumber: tab.readingState.chapterNumber.peek(),
  });

  const sweep = async () => {
    const now = Date.now();
    const inactive = tabsToMove(now);
    if (inactive.length === 0) return;

    const filed = await saves.fileChaptersInCategory(
      inactive.map(describeMoved),
      INACTIVE_TABS_CATEGORY
    );
    if (!filed) return;

    // The write takes a moment. A tab the user went to meanwhile stays open
    // (it's saved in the folder too, which does no harm).
    const stillInactive = new Set(tabsToMove(now));
    const moved = inactive.filter((tab) => stillInactive.has(tab));
    if (moved.length === 0) return;
    const movedTabs = moved.map(describeMoved);
    for (const tab of moved) {
      tabs.removeTab(tab.id);
    }
    try {
      window.localStorage.setItem(MOVED_TABS_KEY, JSON.stringify(movedTabs));
    } catch {
      // Another open window may then write these tabs back; they're saved
      // in the folder either way.
    }
    setMovedCount(movedCount.peek() + moved.length);
    captureEvent("inactive_tabs_moved", { count: moved.length });
  };

  /**
   * Records that the app is in use. A page left open counts as visible on a
   * locked screen or a sleeping computer, so a long gap since any window last
   * did this was really time away, and is recorded as such.
   */
  const markActive = () => {
    if (document.visibilityState !== "visible") return;
    const now = Date.now();
    const since = readAppLastActive();
    if (since !== null) recordAbsence(since, now);
    writeAppLastActive(now);
  };

  // A locked but awake computer leaves the page visible, so the heartbeat
  // only counts while the reader is clicking, typing or scrolling. The first
  // input after a quiet spell counts at once, so a return is noticed then.
  let lastInputAt = Date.now();
  const noteInput = () => {
    const now = Date.now();
    const wasQuiet = now - lastInputAt >= ACTIVE_HEARTBEAT_MS;
    lastInputAt = now;
    if (wasQuiet) markActive();
  };

  // Whoever was signed in when the stored tabs loaded; undefined until then.
  const userAtLoad = signal<string | null | undefined>(undefined);
  const sweepWindowOpen = signal(true);
  let swept = false;

  effect(() => {
    if (!ready.value || userAtLoad.peek() !== undefined) return;
    userAtLoad.value = login.userId.peek();
    movedCount.value = readUnseenCount();
    setTimeout(() => {
      sweepWindowOpen.value = false;
    }, SWEEP_WINDOW_MS);

    // Records that the app is in use, so time it sits unopened can be told
    // apart from time a tab goes unused (see `recordAbsence`). Runs after the
    // stored tabs have recorded the absence before this load.
    lastInputAt = Date.now();
    markActive();
    document.addEventListener("visibilitychange", () => {
      lastInputAt = Date.now();
      markActive();
    });
    for (const type of ["pointerdown", "keydown", "wheel", "scroll"]) {
      document.addEventListener(type, noteInput, {
        capture: true,
        passive: true,
      });
    }
    setInterval(() => {
      if (Date.now() - lastInputAt < ACTIVE_HEARTBEAT_MS) markActive();
    }, ACTIVE_HEARTBEAT_MS);
  });

  effect(() => {
    const loadedAs = userAtLoad.value;
    if (swept || !loadedAs) return;
    if (!sweepWindowOpen.value || !available.value) return;
    if (login.userId.value !== loadedAs) return;
    // Waits for the profile, and reads the setting from it directly, so a
    // sweep turned off on another device never runs on the default.
    const profile = login.profile.value;
    if (!profile) return;
    const saved = getProfileConfigValue(profile, PROFILE_MOVE_INACTIVE_TABS);
    const enabled =
      typeof saved === "boolean"
        ? saved
        : settings.settings.value.moveInactiveTabs;
    if (!enabled) return;
    swept = true;
    sweep().catch((error: unknown) => {
      console.warn("Could not move inactive tabs:", error);
    });
  });

  // Another window swept: close the same tabs here, unless they're in use.
  window.addEventListener("storage", (event) => {
    if (event.key !== MOVED_TABS_KEY || !event.newValue) return;
    let parsed: MovedTab[];
    try {
      const result = movedTabsSchema.safeParse(JSON.parse(event.newValue));
      if (!result.success) return;
      parsed = result.data;
    } catch {
      return;
    }
    const inactive = tabsToMove(Date.now());
    for (const moved of parsed) {
      const index = inactive.findIndex(
        (tab) =>
          tab.readingState.translationId.peek() === moved.translationId &&
          tab.readingState.bookId.peek() === moved.bookId &&
          tab.readingState.chapterNumber.peek() === moved.chapterNumber
      );
      if (index === -1) continue;
      const [match] = inactive.splice(index, 1);
      tabs.removeTab(match!.id);
    }
  });

  // Tabs shown side by side in panels are all being read, so each counts as
  // used whenever any of them moves; the selected tab alone is handled by
  // TabsManager.
  effect(() => {
    const shown = tabsLayout.slots.value
      .map((slot) => slot.tab)
      .filter((tab): tab is ReaderTab => !!tab);
    if (shown.length < 2) return;
    for (const tab of shown) {
      void tab.readingState.translationId.value;
      void tab.readingState.bookId.value;
      void tab.readingState.chapterNumber.value;
    }
    const now = Date.now();
    for (const tab of shown) {
      if (tab.lastUsedAt) tab.lastUsedAt.value = now;
    }
  });

  return api;
}
