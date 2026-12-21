import { z } from "zod";
import {
  DEFAULT_BOOK_ID,
  DEFAULT_CHAPTER_NUMBER,
} from "../managers/BibleReadingManager";
import type { TabSlotLayoutId } from "../managers/TabsLayoutManager";

// localStorage key holding the reader's non-ephemeral tab state so it survives a
// browser refresh or a later revisit. Mirrors the pattern in ConfigManager.
export const TABS_STORAGE_KEY = "sb-tabs-state";

// Bump when the persisted shape changes incompatibly; a stored blob with a
// different version is ignored (treated as "no stored state").
const TABS_STORAGE_VERSION = 1;

/**
 * Layout ids accepted from storage. Listed literally here instead of imported
 * from `TabsLayoutManager` because that module imports this one — importing a
 * *value* back from it would create a runtime import cycle. `satisfies` makes a
 * renamed or removed id a compile error, and the layout round-trip test in
 * `TabsPersistence.test.ts` fails to compile when a new `TabSlotLayoutId` is
 * added without being listed here.
 */
const TAB_SLOT_LAYOUT_IDS = [
  "single",
  "split-2v",
  "split-left-two-right",
  "split-3v",
  "grid-2x2",
  "split-4v",
  "stacked-2",
] as const satisfies readonly TabSlotLayoutId[];

/**
 * A single reader tab, reduced to the values worth persisting. Ephemeral state
 * (highlights, decorations, selected verses, scroll position, discovered
 * content, shared sessions) is intentionally omitted.
 */
export const PersistedTabSchema = z.object({
  /** Stable tab id (for example: tab-1). */
  id: z.string(),
  /** Selected translation id. */
  translationId: z.string(),
  /** Selected book id (for example: GEN), or null when unresolved. */
  bookId: z.string().nullable(),
  /** Selected 1-based chapter number. */
  chapterNumber: z.number().int().positive(),
  /**
   * True for a hidden clone that only backs a split-pane slot (never shown in
   * the tab strip). Restored so a split layout comes back intact.
   */
  slotOnly: z.boolean().optional(),
  /**
   * When the tab was opened (ms since epoch). Absent on tabs saved before
   * tabs were timestamped; those are stamped when next restored.
   */
  createdAt: z.number().nonnegative().optional(),
  /** When the tab was last selected or moved (ms since epoch). */
  lastUsedAt: z.number().nonnegative().optional(),
});

export type PersistedTab = z.infer<typeof PersistedTabSchema>;

/** The whole persisted tab state: tabs, selection, and pane layout. */
export const PersistedTabsStateSchema = z.object({
  /**
   * Storage version; a blob stamped with any other version fails to parse and
   * is treated as "no stored state".
   */
  version: z.literal(TABS_STORAGE_VERSION),
  tabs: z.array(PersistedTabSchema),
  /** Id of the selected tab. */
  selectedTabId: z.string(),
  /** Active slot layout preset. */
  layout: z.enum(TAB_SLOT_LAYOUT_IDS),
  /** Tab id occupying each slot, in slot order (null for an empty slot). */
  slotTabIds: z.array(z.string().nullable()),
  /**
   * Index (into `slotTabIds`) of the selected slot, or null. Out-of-range
   * indexes are tolerated here and clamped by the restore code, so a stale
   * index doesn't throw away the rest of an otherwise-valid state.
   */
  selectedSlotIndex: z.number().int().nullable(),
});

export type PersistedTabsState = z.infer<typeof PersistedTabsStateSchema>;

/** Reading parameters read from the URL, before any defaulting. */
export interface QueryReadingParams {
  /** Explicit translation (`translationId` or `translation`), or null. */
  translationId: string | null;
  /** Explicit book id, or null. */
  bookId: string | null;
  /** Explicit chapter number, or null when absent/invalid. */
  chapter: number | null;
  /** True when the URL carried any of translation/book/chapter/lang. */
  specified: boolean;
  /**
   * True when a non-empty `?lang=` is the only reading param. Such a link asks
   * for that language's Bible, not a position, so the reader keeps its place.
   */
  languageOnly: boolean;
}

/**
 * Reads the persisted tab state from localStorage. Returns null during SSR, when
 * nothing is stored, or when the stored blob is malformed or from another
 * version — the caller then falls back to the default single-tab behavior.
 */
export function readStoredTabsState(): PersistedTabsState | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(TABS_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = PersistedTabsStateSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    // Ignore malformed/unavailable storage.
    return null;
  }
}

/** Tab state to persist, without the storage `version` (stamped on write). */
export type PersistableTabsState = Omit<PersistedTabsState, "version">;

/**
 * Persists the tab state, stamping the current storage version.
 * Best-effort: no-op during SSR or on storage errors.
 */
export function writeStoredTabsState(state: PersistableTabsState): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    const payload: PersistedTabsState = {
      ...state,
      version: TABS_STORAGE_VERSION,
    };
    window.localStorage.setItem(TABS_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Best-effort; losing the cache only means a default load next time.
  }
}

/**
 * Renames stored tab ids to a gap-free `tab-1..tab-N` by array order and remaps
 * `selectedTabId` + `slotTabIds` to match.
 *
 * `TabsManager.addTab` derives new ids from `tabs.length + 1`, which would
 * collide with a restored id when the stored ids have gaps (e.g. `tab-1`,
 * `tab-3` after the middle tab was closed). Normalizing on restore keeps ids
 * dense so a subsequent `addTab` can't collide, and gives both managers an
 * identical id space to agree on without sharing mutable state.
 */
export function normalizeStoredTabsState(
  state: PersistedTabsState | null
): PersistedTabsState | null {
  if (!state) {
    return null;
  }

  const idMap = new Map<string, string>();
  const tabs = state.tabs.map((tab, index) => {
    const nextId = `tab-${index + 1}`;
    idMap.set(tab.id, nextId);
    return { ...tab, id: nextId };
  });

  const selectedTabId =
    idMap.get(state.selectedTabId) ?? tabs[0]?.id ?? state.selectedTabId;

  const slotTabIds = state.slotTabIds.map((id) =>
    id === null ? null : (idMap.get(id) ?? null)
  );

  return { ...state, tabs, selectedTabId, slotTabIds };
}

/** How long a tab can go unused before it counts as inactive. */
export const INACTIVE_TAB_AGE_MS = 20 * 24 * 60 * 60 * 1000;

/**
 * How much of a gap between visits to the app still counts as tabs going
 * unused (see {@link recordAbsence}). Short enough that tabs
 * only age while the app is in use, long enough that skipping a weekend
 * doesn't stop them ageing.
 */
export const ABSENCE_GRACE_MS = 2 * 24 * 60 * 60 * 1000;

// localStorage key holding when the app was last open and in the foreground.
const APP_LAST_ACTIVE_KEY = "sb-app-last-active";

/** When the app was last active on this device, or null if never recorded. */
export function readAppLastActive(): number | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const value = Number(window.localStorage.getItem(APP_LAST_ACTIVE_KEY));
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

/** Records that the app is active now. Best-effort. */
export function writeAppLastActive(time: number): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(APP_LAST_ACTIVE_KEY, String(time));
  } catch {
    // Without it, the newest tab use stands in (see below).
  }
}

/** A stretch of time the app wasn't in use, which doesn't age tabs. */
export interface AwayPeriod {
  start: number;
  end: number;
}

// localStorage key holding the {@link AwayPeriod}s, shared by every window so
// they all agree on how old a tab is without changing its stored times.
const APP_AWAY_KEY = "sb-app-away";

// Away periods older than this are dropped; a tab untouched for a year has
// long since been swept, or the sweep is off.
const AWAY_PERIODS_KEPT_MS = 365 * 24 * 60 * 60 * 1000;

const awayPeriodsSchema = z.array(
  z.object({ start: z.number(), end: z.number() })
);

/** The times the app was away, oldest first, without overlaps. */
export function readAwayPeriods(): AwayPeriod[] {
  if (typeof window === "undefined") {
    return [];
  }
  try {
    const raw = window.localStorage.getItem(APP_AWAY_KEY);
    const parsed = awayPeriodsSchema.safeParse(raw ? JSON.parse(raw) : []);
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

/**
 * Records that the app went unused from `since` (when it was last active) to
 * `now`. Only the part past {@link ABSENCE_GRACE_MS} is recorded, so a gap
 * that short still counts in full. Overlapping periods merge, so several
 * windows noticing the same absence count it once. Best-effort.
 */
export function recordAbsence(since: number, now: number): void {
  if (typeof window === "undefined" || now - since <= ABSENCE_GRACE_MS) {
    return;
  }
  const periods = [
    ...readAwayPeriods(),
    { start: since + ABSENCE_GRACE_MS, end: now },
  ].sort((a, b) => a.start - b.start);
  const merged: AwayPeriod[] = [];
  for (const period of periods) {
    const last = merged[merged.length - 1];
    if (last && period.start <= last.end) {
      last.end = Math.max(last.end, period.end);
    } else if (period.end > now - AWAY_PERIODS_KEPT_MS) {
      merged.push({ ...period });
    }
  }
  try {
    window.localStorage.setItem(APP_AWAY_KEY, JSON.stringify(merged));
  } catch {
    // Without it, the time away counts against the tabs.
  }
}

/**
 * Records the absence before this load. `lastActive` is when the app was last
 * open (see {@link readAppLastActive}). Without one, the newest `lastUsedAt`
 * among the stored tabs stands in, since the selected tab is marked used
 * whenever the app opens.
 */
export function recordAbsenceSinceLastVisit(
  tabs: readonly PersistedTab[],
  now: number,
  lastActive: number | null
): void {
  const since =
    lastActive ??
    Math.max(...tabs.map((tab) => tab.lastUsedAt ?? Number.NEGATIVE_INFINITY));
  if (Number.isFinite(since)) {
    recordAbsence(since, now);
  }
}

/**
 * How long the app was in use between `since` and `now`: the time between,
 * less any of the `away` periods. A tab left alone for 5 days before a
 * 19-day holiday counts as 7 days unused, not 24.
 */
export function timeInUseSince(
  since: number,
  now: number,
  away: readonly AwayPeriod[]
): number {
  let time = now - since;
  for (const period of away) {
    time -= Math.max(
      0,
      Math.min(period.end, now) - Math.max(period.start, since)
    );
  }
  return time;
}

/** Reads the reading parameters from a URL without applying any defaults. */
export function readQueryReadingParams(url: URL): QueryReadingParams {
  const translationId =
    url.searchParams.get("translationId") ??
    url.searchParams.get("translation");
  const bookId = url.searchParams.get("book");
  const chapterRaw = url.searchParams.get("chapter");
  const chapterValue = chapterRaw !== null ? Number(chapterRaw) : Number.NaN;
  const chapter =
    Number.isFinite(chapterValue) && chapterValue > 0
      ? Math.floor(chapterValue)
      : null;

  const namesPosition =
    url.searchParams.has("translationId") ||
    url.searchParams.has("translation") ||
    url.searchParams.has("book") ||
    url.searchParams.has("chapter");
  // Same rule as `getUrlLanguage`: an empty `?lang=` changes no language, so
  // it must not count as a reading link either.
  const namesLanguage = !!url.searchParams.get("lang");

  return {
    translationId,
    bookId,
    chapter,
    specified: namesPosition || namesLanguage,
    languageOnly: namesLanguage && !namesPosition,
  };
}

/**
 * Reconciles the stored tabs with the URL's reading parameters, producing the
 * final ordered tab descriptors and the id of the tab to select.
 *
 * Matching, the single-tab update, and new-tab creation only consider *visible*
 * tabs (non-`slotOnly`); hidden slot clones are carried through untouched so a
 * split layout can be rebuilt.
 *
 * Logic:
 * - No reading params in the URL → keep the stored tabs and selection as-is.
 * - Params present → find the first visible tab matching the query translation
 *   (the query's translation, or `defaultTranslationId` when unspecified),
 *   preferring the currently-selected tab when it also matches so a plain
 *   refresh stays on the tab you were reading. Update that tab to the query
 *   book/chapter/translation and select it.
 * - No visible tab matches the translation → update the single visible tab if
 *   there is exactly one, otherwise append a new tab for the query and select it.
 *
 * Missing `book`/`chapter` default to `GEN`/`1`, matching how the app already
 * interprets a deep link — except for a language-only link (`?lang=es`), which
 * keeps the matched tab's book/chapter (or, for a new tab, the selected tab's)
 * and only switches the translation.
 */
export function reconcileStoredTabs(
  state: PersistedTabsState,
  query: QueryReadingParams,
  defaultTranslationId: string
): { tabs: PersistedTab[]; selectedTabId: string } {
  const tabs = state.tabs.map((tab) => ({ ...tab }));

  if (!query.specified) {
    return { tabs, selectedTabId: state.selectedTabId };
  }

  // A link that names no translation targets the *default* translation, not the
  // translation of whichever tab was last selected. So `?book=JHN&chapter=3`
  // lands on (and retargets) the first tab already on the default translation,
  // which may not be the tab the user was reading. That is intentional — it is
  // what step 2.2 of the tab-restore spec asks for — so please don't "fix" it
  // to prefer the selected tab without changing the spec first.
  const targetTranslation = query.translationId ?? defaultTranslationId;
  const targetBook = query.bookId ?? DEFAULT_BOOK_ID;
  const targetChapter = query.chapter ?? DEFAULT_CHAPTER_NUMBER;

  const applyQuery = (tab: PersistedTab): PersistedTab =>
    query.languageOnly
      ? { ...tab, translationId: targetTranslation }
      : {
          ...tab,
          translationId: targetTranslation,
          bookId: targetBook,
          chapterNumber: targetChapter,
        };

  const isVisible = (tab: PersistedTab) => !tab.slotOnly;

  // Prefer the restored selected tab when it is visible and already on the
  // query translation (the plain-refresh case), before falling back to the
  // first visible translation match in order.
  const selectedTab =
    tabs.find((tab) => tab.id === state.selectedTabId) ?? null;
  const matchTab =
    selectedTab &&
    isVisible(selectedTab) &&
    selectedTab.translationId === targetTranslation
      ? selectedTab
      : (tabs.find(
          (tab) => isVisible(tab) && tab.translationId === targetTranslation
        ) ?? null);

  if (matchTab) {
    const index = tabs.indexOf(matchTab);
    tabs[index] = applyQuery(matchTab);
    return { tabs, selectedTabId: tabs[index]!.id };
  }

  const visibleTabs = tabs.filter(isVisible);
  if (visibleTabs.length === 1) {
    const index = tabs.indexOf(visibleTabs[0]!);
    tabs[index] = applyQuery(tabs[index]!);
    return { tabs, selectedTabId: tabs[index]!.id };
  }

  const placeSource =
    query.languageOnly && selectedTab && isVisible(selectedTab)
      ? selectedTab
      : null;
  const newTab: PersistedTab = {
    id: `tab-${tabs.length + 1}`,
    translationId: targetTranslation,
    bookId: placeSource?.bookId ?? targetBook,
    chapterNumber: placeSource?.chapterNumber ?? targetChapter,
  };
  tabs.push(newTab);
  return { tabs, selectedTabId: newTab.id };
}
