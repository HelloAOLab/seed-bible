import {
  batch,
  computed,
  effect,
  signal,
  type ReadonlySignal,
  type Signal,
} from "@preact/signals";
import * as z from "zod/v4";
import type { LoginManager } from "../managers/LoginManager";
import type { CasualOSManager } from "./OsManager";
import {
  canonicalize,
  createInMemoryRecordStore,
  createIndexedDbRecordStore,
  pendingRow,
  syncedRow,
  withMemoryFallback,
  type OfflineRecordStore,
  type StoredRecord,
  type SyncDomain,
} from "./OfflineRecordStore";
import { readRecord } from "./RecordRead";
import {
  createRecordSyncManager,
  type RecordSyncManager,
} from "./RecordSyncManager";
import { captureEvent } from "./Utils";
import { canonicalBookIndex } from "./BibleDataManager";

/**
 * Verse target for a save: a single verse number or an inclusive `[start, end]`
 * range. Absent when the save refers to a whole chapter.
 */
export const saveVerseSchema = z.union([
  z.number().int().positive(),
  z
    .tuple([z.number().int().positive(), z.number().int().positive()])
    .refine(([start, end]) => start <= end, {
      message: "Verse range start must be less than or equal to end.",
    }),
]);

/**
 * Schema for one save entry.
 *
 * A save is an archival reference to a Bible location (translation + book +
 * chapter, optionally narrowed to a single verse or `[start, end]` range) that
 * a user filed away from a tab, the reader header, or the verse toolbar. The
 * passage a save points at never changes — refiling it between categories is
 * expected, repointing it is not. Saves are persisted per user under the
 * `"saves"` storage key so they survive across sessions / devices and are
 * restored when the user logs back in. Each save belongs to one or more
 * categories (folders); newly added saves land in the default category unless
 * the user picks others.
 */
export const saveSchema = z.object({
  id: z.string().min(1),
  translationId: z.string().min(1),
  bookId: z.string().min(1),
  chapterNumber: z.number().int().positive(),
  verse: saveVerseSchema.optional(),
  createdAt: z.number().int().nonnegative(),
  categories: z.array(z.string().min(1)).min(1),
});

export const saveCategorySchema = z.object({
  name: z.string().min(1),
});

/**
 * Pre-rename category field: a single folder name or a list of them. Read
 * only — `normalizeSaves` folds it into `categories` on load.
 */
const legacyCategoryFieldSchema = z.union([
  z.string().min(1),
  z.array(z.string().min(1)).min(1),
]);

// Persisted shape accepts payloads that predate the `categories` array, the
// `verse` field, and the `categories` list. We normalize them on load before
// they ever surface to the rest of the app.
const persistedSaveSchema = saveSchema.extend({
  categories: z.array(z.string().min(1)).optional(),
  category: legacyCategoryFieldSchema.optional(),
  verse: saveVerseSchema.optional(),
});

/** Canonical payload, used when writing. */
export const savesPayloadSchema = z.object({
  saves: z.array(saveSchema),
  categories: z.array(saveCategorySchema),
  /**
   * The newest `createdAt` the legacy record held when it was copied forward —
   * everything at or below it came across in the migration. Present only for a
   * user who actually migrated. See {@link legacyHighWaterMark}. Removed with
   * the rest of the migration in #1659.
   */
  legacyMigratedThrough: z.number().int().nonnegative().optional(),
});

/** Tolerant read-side view of the same record. */
const persistedSavesPayloadSchema = z.object({
  saves: z.array(persistedSaveSchema),
  categories: z.array(saveCategorySchema).optional(),
  legacyMigratedThrough: z.number().int().nonnegative().optional(),
});

/** Payload shape at {@link LEGACY_SAVES_ADDRESS}, before the rename. */
const legacySavesPayloadSchema = z.object({
  bookmarks: z.array(persistedSaveSchema),
  categories: z.array(saveCategorySchema).optional(),
});

export type Save = z.infer<typeof saveSchema>;
export type SaveVerse = z.infer<typeof saveVerseSchema>;
export type SaveCategory = z.infer<typeof saveCategorySchema>;
export type SavesPayload = z.infer<typeof savesPayloadSchema>;

type PersistedSave = z.infer<typeof persistedSaveSchema>;
type LegacySavesPayload = z.infer<typeof legacySavesPayloadSchema>;

const STORAGE_ADDRESS = "saves";

/**
 * Where saves lived before they were called saves. Read-only: a user with no
 * `saves` record yet has this one copied forward to {@link STORAGE_ADDRESS},
 * after which nothing writes here again. The record itself is never erased, so
 * a rollback costs nothing. Removed in #1659.
 */
const LEGACY_SAVES_ADDRESS = "bookmarks";

/** Category every new save lands in if none is specified. */
export const DEFAULT_SAVE_CATEGORY = "My Saves";

/**
 * The default folder's pre-rename name. The copy-forward maps it onto
 * {@link DEFAULT_SAVE_CATEGORY} so a migrated user ends up with one default
 * folder instead of a full "My Bookmarks" sitting beside an empty "My Saves".
 */
const LEGACY_DEFAULT_SAVE_CATEGORY = "My Bookmarks";

/**
 * Cleans a list of category names for storage: trims, drops blanks and
 * duplicates, and falls back to the default category when nothing is left (a
 * save with no folder would have nowhere to live).
 */
export function normalizeSaveCategories(
  categories: readonly string[]
): string[] {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const raw of categories) {
    const name = raw.trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    unique.push(name);
  }
  return unique.length === 0 ? [DEFAULT_SAVE_CATEGORY] : unique;
}

/** ":4" or ":4-6" after a save's chapter; "" for a whole-chapter save. */
export function formatSaveVerse(verse: SaveVerse | undefined): string {
  if (verse === undefined) return "";
  if (typeof verse === "number") return `:${verse}`;
  return verse[0] === verse[1] ? `:${verse[0]}` : `:${verse[0]}-${verse[1]}`;
}

/**
 * Bible order: book, then chapter, then verse (a whole chapter before its
 * verses, a shorter range before a longer one from the same verse).
 */
export function compareSaves(a: Save, b: Save): number {
  const book = canonicalBookIndex(a.bookId) - canonicalBookIndex(b.bookId);
  if (book !== 0) return book;
  if (a.bookId !== b.bookId) return a.bookId.localeCompare(b.bookId);
  if (a.chapterNumber !== b.chapterNumber) {
    return a.chapterNumber - b.chapterNumber;
  }
  const [aStart, aEnd] = verseBounds(a.verse);
  const [bStart, bEnd] = verseBounds(b.verse);
  return aStart - bStart || aEnd - bEnd;
}

/** A save's verses as `[start, end]`; a whole chapter is `[0, 0]`. */
function verseBounds(verse: SaveVerse | undefined): [number, number] {
  if (verse === undefined) return [0, 0];
  if (typeof verse === "number") return [verse, verse];
  return [verse[0], verse[1]];
}

/**
 * True when `save` is a member of the given category name.
 */
export function saveBelongsToCategory(
  save: Save,
  categoryName: string
): boolean {
  return save.categories.includes(categoryName);
}

function makeSaveId(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  return `save-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function saveMatchesChapter(
  save: Save,
  translationId: string | null | undefined,
  bookId: string | null | undefined,
  chapterNumber: number | null | undefined
): boolean {
  if (!translationId || !bookId || !chapterNumber) {
    return false;
  }
  return (
    save.translationId === translationId &&
    save.bookId === bookId &&
    save.chapterNumber === chapterNumber
  );
}

/**
 * True when `save` targets the exact same chapter + verse(s) as the given
 * location. A save with no `verse` field only matches a chapter-level
 * location query (verse=undefined).
 */
function saveMatchesLocation(
  save: Save,
  translationId: string | null | undefined,
  bookId: string | null | undefined,
  chapterNumber: number | null | undefined,
  verse?: SaveVerse
): boolean {
  if (!saveMatchesChapter(save, translationId, bookId, chapterNumber)) {
    return false;
  }
  return versesEqual(save.verse, verse);
}

function versesEqual(
  a: SaveVerse | undefined,
  b: SaveVerse | undefined
): boolean {
  if (a === undefined && b === undefined) return true;
  if (a === undefined || b === undefined) return false;
  if (typeof a === "number" && typeof b === "number") return a === b;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a[0] === b[0] && a[1] === b[1];
  }
  return false;
}

/** The category names a persisted item carries, in either storage form. */
function persistedCategoryNames(item: PersistedSave): string[] {
  if (item.categories !== undefined) {
    return item.categories;
  }
  if (item.category === undefined) {
    return [];
  }
  return typeof item.category === "string" ? [item.category] : item.category;
}

/**
 * Migrates raw persisted items and folders into the current shape:
 *   - the single-name-or-list `category` field folds into `categories`
 *   - items without any category get assigned the default
 *   - any category referenced by an item but missing from `categories`
 *     gets appended, preserving order
 *   - the default category is always present (added first if absent) so the
 *     user can drop saves into it on first run
 *
 * `renameCategory` lets the legacy copy-forward map the old default folder name
 * onto the new one; it is identity for records already at `saves`.
 */
function normalizeSaves(
  items: readonly PersistedSave[],
  persistedCategories: readonly SaveCategory[] | undefined,
  renameCategory: (name: string) => string = (name) => name
): { saves: Save[]; categories: SaveCategory[] } {
  const saves: Save[] = items.map((item) => {
    const { category: _legacyCategory, ...rest } = item;
    return {
      ...rest,
      categories: normalizeSaveCategories(
        persistedCategoryNames(item).map(renameCategory)
      ),
    };
  });

  const categories: SaveCategory[] = [];
  const seen = new Set<string>();
  for (const category of persistedCategories ?? []) {
    const name = renameCategory(category.name);
    if (seen.has(name)) continue;
    seen.add(name);
    categories.push({ name });
  }

  if (!seen.has(DEFAULT_SAVE_CATEGORY)) {
    categories.unshift({ name: DEFAULT_SAVE_CATEGORY });
    seen.add(DEFAULT_SAVE_CATEGORY);
  }

  for (const save of saves) {
    for (const name of save.categories) {
      if (!seen.has(name)) {
        categories.push({ name });
        seen.add(name);
      }
    }
  }

  return { saves, categories };
}

/** Maps the pre-rename default folder name onto the current one. */
function renameLegacyDefaultCategory(name: string): string {
  return name === LEGACY_DEFAULT_SAVE_CATEGORY ? DEFAULT_SAVE_CATEGORY : name;
}

/**
 * The newest `createdAt` in a legacy payload — the line between what the
 * migration carried over and anything written to the legacy record afterwards.
 *
 * A pure function of the payload (no clock, no ids), which is what keeps the
 * copy-forward byte-identical between two tabs racing it.
 */
function legacyHighWaterMark(legacy: LegacySavesPayload): number {
  return legacy.bookmarks.reduce(
    (newest, item) => Math.max(newest, item.createdAt),
    0
  );
}

export interface SavesManager {
  /** All saves for the current user. Empty array when logged out. */
  saves: ReadonlySignal<Save[]>;

  /** Ordered list of save categories (folders). */
  categories: ReadonlySignal<SaveCategory[]>;

  /**
   * Names of categories the user has expanded in the sidebar. Held in memory
   * only — not persisted, since the user's view preference resets per session.
   */
  expandedCategories: ReadonlySignal<ReadonlySet<string>>;

  /**
   * Whether the saves list is currently open in the sidebar — when true, the
   * sidebar shows the saves list instead of the open tabs list. The name is
   * kept for backwards compatibility with the header toggle.
   */
  isFilterActive: Signal<boolean>;

  /**
   * Whether the saves view was opened from the bottom toolbar (as opposed to
   * the Tabs header toggle). On mobile this decides the header's leading
   * button: a Close (X) that dismisses the whole drawer when opened from the
   * toolbar, versus a Back arrow that returns to the Tabs list otherwise.
   */
  openedFromToolbar: Signal<boolean>;

  /** Toggles the saves view on/off. */
  toggleFilter: () => void;

  /** Closes the saves view. Used after navigating from a save. */
  closeView: () => void;

  /** Toggles whether a category is expanded in the sidebar. */
  toggleCategoryExpanded: (name: string) => void;

  /**
   * Returns true if a save exists for the given location. When `verse` is
   * omitted, only chapter-level saves (no verse field) count as a match.
   * Reactive — re-evaluates when `saves` or login state changes.
   */
  isLocationSaved: (
    translationId: string | null | undefined,
    bookId: string | null | undefined,
    chapterNumber: number | null | undefined,
    verse?: SaveVerse
  ) => boolean;

  /**
   * Returns the save filed at the given location, or undefined when there is
   * none. Matches on the same rules as `isLocationSaved` — callers that need
   * the save's id (to edit its folders, say) use this instead of re-deriving
   * the match themselves.
   */
  getSaveForLocation: (
    translationId: string | null | undefined,
    bookId: string | null | undefined,
    chapterNumber: number | null | undefined,
    verse?: SaveVerse
  ) => Save | undefined;

  /**
   * Adds the given location as a save if not already filed.
   * Requires the user to be logged in; will trigger login otherwise.
   * Defaults to the default category when none is provided. Pass `verse` to
   * scope the save to a single verse or `[start, end]` range.
   *
   * Resolves `true` when the location is saved afterwards (including when it
   * already was), and `false` when nothing could be saved: the user didn't
   * sign in, or their saves couldn't be read from this device or the server
   * (offline on a device that has never loaded them, say). Rejects when the
   * change can't be kept on the device. Reaching the server happens later.
   */
  addSave: (
    translationId: string,
    bookId: string,
    chapterNumber: number,
    options?: { verse?: SaveVerse; categories?: readonly string[] }
  ) => Promise<boolean>;

  /** Removes a specific save by id, from every category it belongs to. */
  removeSave: (id: string) => Promise<void>;

  /**
   * Drops a save's membership in a single category. The save itself is only
   * deleted when that category was its last one. No-op when the save id is
   * unknown or it does not belong to the category.
   */
  removeSaveFromCategory: (id: string, categoryName: string) => Promise<void>;

  /**
   * Sets the categories an existing save belongs to (creating any missing
   * categories). No-op when the save id is unknown, the list is empty, or the
   * membership list is unchanged.
   */
  setSaveCategories: (
    id: string,
    categories: readonly string[]
  ) => Promise<void>;

  /** Creates a new (empty) category. No-op if one with that name exists. */
  createCategory: (name: string) => Promise<void>;

  /**
   * Renames a category and updates every save that belongs to it. No-op if the
   * target name is already taken (other than by the category itself).
   */
  renameCategory: (oldName: string, newName: string) => Promise<void>;

  /**
   * Deletes a category. Saves that only belonged to it are removed; saves that
   * also belong to other categories keep those memberships. The default
   * category cannot be deleted — it stays as the always-available landing
   * folder.
   */
  deleteCategory: (name: string) => Promise<void>;

  /**
   * Sends changes made on this device to the server. Every change is kept on
   * the device first, so saves and folders can be added, refiled, renamed and
   * deleted offline; the queued list is merged with the server's, save by
   * save, on reconnect.
   */
  sync: RecordSyncManager<SavesPayload>;
}

export interface CreateSavesManagerOptions {
  /**
   * Where saves are kept on the device before they reach the server. Defaults
   * to IndexedDB, or to memory where the browser has none (SSR, some private
   * windows) — there changes still queue and sync while the page is open,
   * they just don't survive a reload. Tests pass their own.
   */
  store?: OfflineRecordStore<SavesPayload>;
}

/** What a user with no saves record has: no saves, and the default folder. */
function emptySavesPayload(): SavesPayload {
  return { saves: [], categories: [{ name: DEFAULT_SAVE_CATEGORY }] };
}

/** A stored record in its current shape, older item shapes folded in. */
function toSavesPayload(
  persisted: z.infer<typeof persistedSavesPayloadSchema>
): SavesPayload {
  return {
    ...normalizeSaves(persisted.saves, persisted.categories),
    ...(persisted.legacyMigratedThrough !== undefined
      ? { legacyMigratedThrough: persisted.legacyMigratedThrough }
      : {}),
  };
}

/**
 * The copy-forward of a legacy record. A pure function of the payload — no
 * clock, no ids — which is what lets two tabs race it safely: identical input,
 * identical output, so whichever write lands last is the same as the other.
 */
function copyLegacyForward(legacy: LegacySavesPayload): SavesPayload {
  return {
    ...normalizeSaves(
      legacy.bookmarks,
      legacy.categories,
      renameLegacyDefaultCategory
    ),
    legacyMigratedThrough: legacyHighWaterMark(legacy),
  };
}

/** `current` with its lists replaced, everything else (the marker) kept. */
function withLists(
  current: SavesPayload,
  saves: Save[],
  categories: SaveCategory[]
): SavesPayload {
  return savesPayloadSchema.parse({ ...current, saves, categories });
}

/** `categories` with any of `names` it lacks appended. */
function withCategories(
  categories: SaveCategory[],
  names: readonly string[]
): SaveCategory[] {
  let next = categories;
  for (const name of names) {
    if (!next.some((c) => c.name === name)) {
      next = [...next, { name }];
    }
  }
  return next;
}

export function createSavesManager(
  os: CasualOSManager,
  login: LoginManager,
  options: CreateSavesManagerOptions = {}
): SavesManager {
  const indexedDbStore =
    options.store ??
    createIndexedDbRecordStore<SavesPayload>(savesSyncDomain.dbName);
  /**
   * Set when saves are kept in memory: the browser has no IndexedDB (some
   * private windows), or it failed mid-session.
   */
  let inMemoryOnly = indexedDbStore === null;
  const deviceStore = withMemoryFallback(
    indexedDbStore ?? createInMemoryRecordStore<SavesPayload>(),
    // The new store starts empty: reload into it before any change is built
    // on it (mutations wait for the load through `ensureLoaded`).
    () => {
      inMemoryOnly = true;
      const userId = login.userId.peek();
      if (!userId) return;
      if (loadedUserId.peek() === null) {
        startLoad(userId);
      } else {
        // The sign-in effect watches this and starts the reload itself;
        // starting one here as well would run two loads side by side.
        loadedUserId.value = null;
      }
    }
  );
  // Sign-out clears synced rows through this, from the sync engine. A change
  // the server refused is no longer queued, so it would go too, but the user
  // was told it's still on this device and `loadSaves` combines it back in
  // when they return — the same rule bookmarks follow.
  const store: OfflineRecordStore<SavesPayload> = {
    ...deviceStore,
    clearSynced: (owner) =>
      deviceStore.clearSynced(owner, holdsUnacceptedChange),
  };

  const saves = signal<Save[]>([]);
  const categories = signal<SaveCategory[]>([{ name: DEFAULT_SAVE_CATEGORY }]);
  const expandedCategories = signal<ReadonlySet<string>>(
    new Set([DEFAULT_SAVE_CATEGORY])
  );
  const isFilterActive = signal(false);
  const openedFromToolbar = signal(false);

  /**
   * The user whose list is on screen, read from the device or the server.
   * Mutators refuse to run until it matches the signed-in user (see
   * {@link ensureLoaded}): with neither copy readable, what's in memory is
   * not this user's list, and a change built on it would replace theirs.
   */
  const loadedUserId = signal<string | null>(null);

  /**
   * The load for the current user while it is in flight. Mutators wait on it
   * (see {@link ensureLoaded}) so a change made during the round trip isn't
   * overwritten when the load lands.
   */
  let loadPromise: Promise<void> | null = null;

  /**
   * Runs store read-modify-writes and screen refreshes one at a time.
   *
   * A change is built from the stored row's payload and saved with that same
   * row's base, so the sync merge can tell what this device changed. Building
   * it from what's on screen instead could pair an older list with a newer
   * base, and the merge would read the other device's additions as deletions
   * made here. Refreshes go through the same queue so one can't show a row
   * from before a change that was already applied.
   */
  let queue: Promise<unknown> = Promise.resolve();
  const enqueue = <R,>(task: () => Promise<R>): Promise<R> => {
    const run = queue.then(task, task);
    queue = run.catch(() => undefined);
    return run;
  };

  const readSaves: ReadonlySignal<Save[]> = computed(() => saves.value);
  const readCategories: ReadonlySignal<SaveCategory[]> = computed(
    () => categories.value
  );
  const readExpanded: ReadonlySignal<ReadonlySet<string>> = computed(
    () => expandedCategories.value
  );

  const show = (payload: SavesPayload): void => {
    batch(() => {
      saves.value = payload.saves;
      categories.value = payload.categories;
    });
  };

  /** Shows what the device holds for this user, if they're still signed in. */
  const showRow = (
    userId: string,
    row: StoredRecord<SavesPayload> | null
  ): void => {
    if (login.userId.peek() !== userId) return;
    show(row?.payload ?? emptySavesPayload());
  };

  const refreshFromStore = (userId: string): Promise<void> =>
    enqueue(async () => {
      showRow(userId, await store.get(userId, STORAGE_ADDRESS));
    });

  /** Started by the sync engine, which doesn't wait on it. */
  const refreshAfterSync = (userId: string): void => {
    refreshFromStore(userId).catch((error: unknown) => {
      console.warn("Could not show the synced saves.", error);
    });
  };

  /**
   * Copy-forwards queued for the sync engine, by user, with what each carried.
   * The migration is reported once the engine lands it, never before: #1659
   * reads this event to decide when the legacy record is safe to drop, so
   * counting a copy the server refused errs toward deleting data that never
   * made it across. Held for the session only, so a copy sent after a reload
   * goes unreported, which errs the safe way.
   */
  const migrationsInFlight = new Map<
    string,
    { saveCount: number; categoryCount: number }
  >();
  const reportMigrationLanded = (owner: string): void => {
    const counts = migrationsInFlight.get(owner);
    if (!counts) return;
    migrationsInFlight.delete(owner);
    captureEvent("saves_migrated_from_legacy_bookmarks", counts);
  };

  const sync = createRecordSyncManager<SavesPayload>({
    os,
    login,
    store,
    domain: savesSyncDomain,
    onSynced: (_address, _payload, owner) => {
      reportMigrationLanded(owner);
      refreshAfterSync(owner);
    },
    onRemoved: (_address, owner) => refreshAfterSync(owner),
  });

  /**
   * Flags the one case the migration deliberately does not handle: a tab still
   * running pre-rename code writing to the legacy record after this user has
   * already migrated. Those writes are invisible to the new client (never
   * destroyed — the legacy record is kept), and #1659 uses this event to decide
   * when contracting is safe.
   *
   * "In legacy, absent from saves" on its own does not mean a stale writer —
   * it is also exactly what a save the user deleted after migrating looks like.
   * Counting those would put a permanent floor under the event: every migrated
   * user who ever deletes a save would report divergence on every load from
   * then on, and #1659 could no longer read zero as "nothing is writing to the
   * old address".
   *
   * So an entry only counts when it is newer than everything the migration
   * carried over ({@link legacyHighWaterMark}) — a deleted save was in the
   * legacy record before the copy-forward, a stale writer's entry was created
   * after it. Still an upper bound, since a stale tab that edits an entry
   * already there keeps its original `createdAt` and goes unnoticed. Users who
   * never migrated have no marker, and fall back to counting every orphan.
   *
   * Checked once per user per session: loads also run on every reconnect, and
   * counting each one would inflate the metric for anyone on a flaky
   * connection.
   */
  const divergenceCheckedFor = new Set<string>();
  const reportLegacyDivergence = (
    userId: string,
    current: SavesPayload,
    legacy: LegacySavesPayload | null
  ): void => {
    if (!legacy || divergenceCheckedFor.has(userId)) return;
    divergenceCheckedFor.add(userId);
    const known = new Set(current.saves.map((save) => save.id));
    const migratedThrough = current.legacyMigratedThrough;
    const orphanCount = legacy.bookmarks.filter(
      (item) =>
        !known.has(item.id) &&
        (migratedThrough === undefined || item.createdAt > migratedThrough)
    ).length;
    if (orphanCount === 0) return;
    captureEvent("saves_legacy_record_diverged", {
      orphanCount,
      legacyCount: legacy.bookmarks.length,
      saveCount: current.saves.length,
    });
  };

  const loadSaves = async (userId: string): Promise<void> => {
    const local = await store.get(userId, STORAGE_ADDRESS);
    if (login.userId.peek() !== userId) return;
    if (local) {
      // Through the queue, so a change saved since the read above isn't
      // hidden behind the older list.
      await refreshFromStore(userId);
      if (login.userId.peek() !== userId) return;
      loadedUserId.value = userId;
    }

    if (!sync.isOnline.peek()) {
      if (!local) {
        console.warn(
          "Offline with no copy of the saves on this device; leaving saves untouched until the next load."
        );
      }
      return;
    }

    // The legacy record is fetched even when `saves` exists, purely so
    // `reportLegacyDivergence` can run. Both reads go out together, so the
    // extra address costs a request but no added latency.
    //
    // A request that never got an answer (offline, a dropped connection)
    // rejects instead of returning a failure. Each is caught on its own and
    // read as `undefined`, which `readRecord` reports as an error — so a
    // dropped legacy read can't hold back a `saves` record that did arrive.
    const read = (address: string) =>
      os.getData(userId, address).catch((error: unknown) => {
        console.warn(`Could not reach the ${address} record:`, error);
        return undefined;
      });
    const [currentData, legacyData] = await Promise.all([
      read(STORAGE_ADDRESS),
      read(LEGACY_SAVES_ADDRESS),
    ]);
    if (login.userId.peek() !== userId) return;
    const current = readRecord(
      currentData,
      persistedSavesPayloadSchema,
      "saves"
    );
    const legacy = readRecord(
      legacyData,
      legacySavesPayloadSchema,
      "legacy saves"
    );

    /**
     * What to fold into the device's copy: the server's list, or a copy of
     * the legacy record still to be sent there.
     */
    let found: { list: SavesPayload; isLegacyCopy: boolean };
    if (current.status === "found") {
      found = { list: toSavesPayload(current.value), isLegacyCopy: false };
      reportLegacyDivergence(
        userId,
        found.list,
        legacy.status === "found" ? legacy.value : null
      );
    } else if (current.status === "error" || legacy.status === "error") {
      // A read that failed is not a record that is absent, and the difference
      // is the whole migration. Copying the legacy record forward here would
      // write a pre-migration snapshot over a `saves` record that is very
      // likely still there — every migrated user keeps a readable legacy
      // record until #1659, so one hiccup on the `saves` read would cost them
      // every save made since they migrated. Storing an empty list is no
      // better: it would be sent over a record we never managed to read.
      //
      // So: keep whatever the device holds, and let the next load (coming
      // back online, the next change, a refresh) try again. With no copy on
      // the device either, the user stays unloaded and changes are refused.
      if (!local) {
        console.warn(
          "Could not read the saves records; leaving saves untouched until the next load."
        );
      }
      return;
    } else if (legacy.status === "found") {
      // Only ever from a real server read that found no `saves` record — never
      // from what the device holds.
      found = { list: copyLegacyForward(legacy.value), isLegacyCopy: true };
    } else {
      found = { list: emptySavesPayload(), isLegacyCopy: false };
    }
    const { list: onServer, isLegacyCopy } = found;

    let queuedCopy: SavesPayload | null = null;
    await store.update(userId, STORAGE_ADDRESS, (row) => {
      // Changed since the read above, so newer than the server's answer: a
      // sync pass (started by the same reconnect or sign-in) may have uploaded
      // it and marked it synced. Checked in the same step as the write, so
      // nothing can land in between.
      if (canonicalize(row) !== canonicalize(local)) return undefined;
      // Unsent changes are left for the sync pass to merge.
      if (row?.pendingOp) return undefined;
      if (isLegacyCopy) {
        // A copy the server already refused is left as it is: queueing it
        // again would raise the sync-failure toast on every load. It goes up
        // with the user's next change, like any refused change.
        if (row && holdsUnacceptedChange(row)) return undefined;
        // Sent by the sync engine rather than written straight to the server.
        // With no base, the engine reads the server first and merges with
        // whatever is there, so a copy that lands after another tab's (and
        // after a save made in that tab) can't wipe that save out.
        const payload = row?.payload
          ? mergeSaves(null, row.payload, onServer)
          : onServer;
        queuedCopy = payload;
        return pendingRow({
          owner: userId,
          address: STORAGE_ADDRESS,
          collection: STORAGE_ADDRESS,
          payload,
          base: null,
        });
      }
      if (row && holdsUnacceptedChange(row)) {
        // A change the server refused: no longer queued, and the user was told
        // it's still on this device. Combined with the server's list so other
        // devices' changes show too, and based on that list so the user's next
        // change sends it as an ordinary edit. Not queued: the server refused
        // it, so it isn't sent again on its own.
        return {
          ...row,
          payload: mergeSaves(row.base, row.payload, onServer),
          base: onServer,
        };
      }
      return syncedRow(userId, STORAGE_ADDRESS, STORAGE_ADDRESS, onServer);
    });
    // What was actually queued, which can hold more than the legacy copy.
    const queued = queuedCopy as SavesPayload | null;
    if (queued) {
      migrationsInFlight.set(userId, {
        saveCount: queued.saves.length,
        categoryCount: queued.categories.length,
      });
    }
    await refreshFromStore(userId);
    if (login.userId.peek() === userId) {
      loadedUserId.value = userId;
      if (queued) {
        sync.notifyLocalChange();
      }
    }
  };

  /**
   * Starts a load as the current one. A failure is logged rather than thrown:
   * callers either don't wait (the effects below) or go by whether the user
   * ended up loaded (`ensureLoaded`).
   */
  const startLoad = (userId: string): Promise<void> => {
    const load = loadSaves(userId).catch((error: unknown) => {
      console.warn("Could not load saves.", error);
    });
    loadPromise = load;
    return load;
  };

  /**
   * What every mutator waits on before it touches state: the in-flight load,
   * and then a straight answer about whether this user's list is actually
   * loaded, from the device or the server.
   *
   * A failed load with no copy on the device leaves the user unloaded on
   * purpose (see `loadSaves`). That is usually transient, and the user's next
   * action is the natural moment to recover from it, so retry the load here
   * rather than making them refresh. Only when that retry still hasn't loaded
   * anything does the caller stand down and leave state untouched.
   */
  const ensureLoaded = async (): Promise<boolean> => {
    // Already showing this user's list (from the device or the server): a
    // change can go straight on top of it. Waiting for a reload here would
    // hold every change on the network after each reconnect, and the reload
    // already leaves a row changed since it started alone.
    const signedIn = login.userId.value;
    if (signedIn && loadedUserId.value === signedIn) {
      return true;
    }
    const pending = loadPromise;
    if (pending) {
      await pending;
    }
    const userId = login.userId.value;
    if (!userId) {
      return false;
    }
    if (loadedUserId.value === userId) {
      return true;
    }
    // Share a retry another caller already started rather than firing another.
    if (loadPromise === pending) {
      startLoad(userId);
    }
    const retry = loadPromise;
    if (retry) {
      await retry;
    }
    return loadedUserId.value === userId;
  };

  effect(() => {
    const userId = login.userId.value;
    if (!userId) {
      saves.value = [];
      categories.value = [{ name: DEFAULT_SAVE_CATEGORY }];
      expandedCategories.value = new Set([DEFAULT_SAVE_CATEGORY]);
      loadedUserId.value = null;
      loadPromise = null;
      isFilterActive.value = false;
      return;
    }
    if (loadedUserId.value === userId) {
      return;
    }
    startLoad(userId);
  });

  // Coming back online reads the server again, so saves changed on another
  // device show up even when this one has nothing queued for the sync to merge.
  let wasOnline = sync.isOnline.peek();
  effect(() => {
    const online = sync.isOnline.value;
    const cameOnline = online && !wasOnline;
    wasOnline = online;
    const userId = login.userId.peek();
    if (cameOnline && userId) {
      startLoad(userId);
    }
  });

  /**
   * Applies `change` to the device's copy of the list, shows it, and queues it
   * for the server. `change` returns null to leave the list as it is. Resolves
   * whether anything changed; rejects when the change couldn't be kept.
   */
  const mutate = (
    change: (current: SavesPayload) => SavesPayload | null
  ): Promise<boolean> =>
    enqueue(async () => {
      const userId = login.userId.peek();
      if (!userId) return false;
      if (inMemoryOnly && !sync.isOnline.peek()) {
        // Memory is gone when the app closes, and offline the change can't
        // reach the server first, so it would look saved and then vanish.
        // Failing tells the user it didn't stick.
        throw new Error(
          "Saves can't be kept on this device; offline changes can't be saved."
        );
      }
      let next: SavesPayload | null = null;
      let unchanged: SavesPayload | null = null;
      let invalid: { error: unknown } | null = null;
      await store.update(userId, STORAGE_ADDRESS, (row) => {
        if (login.userId.peek() !== userId) return undefined;
        const current = row?.payload ?? emptySavesPayload();
        try {
          next = change(current);
        } catch (error) {
          // Bad input (a save the schema rejects), not a storage failure.
          // Thrown out of here it would reject the store write, and the
          // fallback would read that as broken storage and move saves to
          // memory for the rest of the session.
          invalid = { error };
          return undefined;
        }
        if (!next) {
          unchanged = current;
          return undefined;
        }
        return pendingRow({
          owner: userId,
          address: STORAGE_ADDRESS,
          collection: STORAGE_ADDRESS,
          payload: next,
          base: row?.base ?? null,
          // Strictly later than the row it replaces: the sync engine spots a
          // change made during a push by this stamp, and two changes inside
          // one millisecond would otherwise look like the same one.
          updatedAtMs: Math.max(Date.now(), (row?.updatedAtMs ?? 0) + 1),
        });
      });
      const failed = invalid as { error: unknown } | null;
      if (failed) throw failed.error;
      const applied = next as SavesPayload | null;
      const seen = unchanged as SavesPayload | null;
      if (!applied) {
        // Nothing to change, judged from the stored list. The screen can lag
        // it (a sync's refresh may still be queued behind this), so show what
        // the decision was made from: callers like `addSave` read the screen
        // to say whether the passage is saved.
        if (seen && login.userId.peek() === userId) show(seen);
        return false;
      }
      // A sign-out while the save finished has already emptied the screen; the
      // saved row stays on the device for that account, as unsent changes do.
      if (login.userId.peek() !== userId) return true;
      show(applied);
      sync.notifyLocalChange();
      return true;
    });

  const expand = (names: readonly string[]): void => {
    const next = new Set(expandedCategories.value);
    for (const name of names) {
      next.add(name);
    }
    expandedCategories.value = next;
  };

  const getSaveForLocation: SavesManager["getSaveForLocation"] = (
    translationId,
    bookId,
    chapterNumber,
    verse
  ) => {
    return saves.value.find((save) =>
      saveMatchesLocation(save, translationId, bookId, chapterNumber, verse)
    );
  };

  const isLocationSaved: SavesManager["isLocationSaved"] = (
    translationId,
    bookId,
    chapterNumber,
    verse
  ) => {
    return (
      getSaveForLocation(translationId, bookId, chapterNumber, verse) !==
      undefined
    );
  };

  const addSave: SavesManager["addSave"] = async (
    translationId,
    bookId,
    chapterNumber,
    options
  ) => {
    if (!login.userId.value) {
      await login.login();
    }
    if (!login.userId.value) {
      return false;
    }
    if (!(await ensureLoaded())) return false;
    const verse = options?.verse;
    const categoryNames = normalizeSaveCategories(options?.categories ?? []);
    const added = await mutate((current) => {
      const alreadySaved = current.saves.some((save) =>
        saveMatchesLocation(save, translationId, bookId, chapterNumber, verse)
      );
      if (alreadySaved) return null;
      const newSave: Save = {
        id: makeSaveId(),
        translationId,
        bookId,
        chapterNumber,
        createdAt: Date.now(),
        categories: categoryNames,
        ...(verse !== undefined ? { verse } : {}),
      };
      return withLists(
        current,
        [...current.saves, newSave],
        withCategories(current.categories, categoryNames)
      );
    });
    if (added) {
      // Every category that just received a save opens, so the user sees the
      // new entry without having to click open the folder.
      expand(categoryNames);
      return true;
    }
    return isLocationSaved(translationId, bookId, chapterNumber, verse);
  };

  const removeSave: SavesManager["removeSave"] = async (id) => {
    if (!(await ensureLoaded())) return;
    await mutate((current) => {
      const next = current.saves.filter((save) => save.id !== id);
      return next.length === current.saves.length
        ? null
        : withLists(current, next, current.categories);
    });
  };

  const removeSaveFromCategory: SavesManager["removeSaveFromCategory"] = async (
    id,
    categoryName
  ) => {
    if (!(await ensureLoaded())) return;
    await mutate((current) => {
      const existing = current.saves.find((save) => save.id === id);
      if (!existing || !existing.categories.includes(categoryName)) {
        return null;
      }
      const remaining = existing.categories.filter(
        (name) => name !== categoryName
      );
      const next =
        remaining.length === 0
          ? current.saves.filter((save) => save.id !== id)
          : current.saves.map((save) =>
              save.id === id ? { ...save, categories: remaining } : save
            );
      return withLists(current, next, current.categories);
    });
  };

  const setSaveCategories: SavesManager["setSaveCategories"] = async (
    id,
    nextCategoryNames
  ) => {
    // An empty list is a no-op rather than a delete: a save with no folder has
    // nowhere to live, and callers that mean "delete" have `removeSave`.
    if (nextCategoryNames.length === 0) return;
    if (!(await ensureLoaded())) return;
    const nextNames = normalizeSaveCategories(nextCategoryNames);
    const changed = await mutate((current) => {
      const existing = current.saves.find((save) => save.id === id);
      if (!existing || sameNames(existing.categories, nextNames)) return null;
      return withLists(
        current,
        current.saves.map((save) =>
          save.id === id ? { ...save, categories: nextNames } : save
        ),
        withCategories(current.categories, nextNames)
      );
    });
    if (changed) {
      expand(nextNames);
    }
  };

  const toggleFilter = () => {
    isFilterActive.value = !isFilterActive.value;
  };

  const closeView = () => {
    isFilterActive.value = false;
    openedFromToolbar.value = false;
  };

  const toggleCategoryExpanded: SavesManager["toggleCategoryExpanded"] = (
    name
  ) => {
    const next = new Set(expandedCategories.value);
    if (next.has(name)) {
      next.delete(name);
    } else {
      next.add(name);
    }
    expandedCategories.value = next;
  };

  const createCategory: SavesManager["createCategory"] = async (name) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    if (!(await ensureLoaded())) return;
    const created = await mutate((current) =>
      current.categories.some((c) => c.name === trimmed)
        ? null
        : withLists(current, current.saves, [
            ...current.categories,
            { name: trimmed },
          ])
    );
    if (created) {
      expand([trimmed]);
    }
  };

  const renameCategory: SavesManager["renameCategory"] = async (
    oldName,
    newName
  ) => {
    const trimmed = newName.trim();
    if (!trimmed || trimmed === oldName) return;
    if (!(await ensureLoaded())) return;
    const renamed = await mutate((current) => {
      if (!current.categories.some((c) => c.name === oldName)) return null;
      // Target name collides with an existing category — skip to keep names
      // unique (which the rest of the manager relies on for lookup).
      if (current.categories.some((c) => c.name === trimmed)) return null;
      const nextCategories = current.categories.map((c) =>
        c.name === oldName ? { ...c, name: trimmed } : c
      );
      const nextSaves = current.saves.map((save) =>
        save.categories.includes(oldName)
          ? {
              ...save,
              categories: normalizeSaveCategories(
                save.categories.map((n) => (n === oldName ? trimmed : n))
              ),
            }
          : save
      );
      return withLists(current, nextSaves, nextCategories);
    });
    if (renamed) {
      const nextExpanded = new Set(expandedCategories.value);
      if (nextExpanded.delete(oldName)) {
        nextExpanded.add(trimmed);
      }
      expandedCategories.value = nextExpanded;
    }
  };

  const deleteCategory: SavesManager["deleteCategory"] = async (name) => {
    if (name === DEFAULT_SAVE_CATEGORY) {
      // The default folder always exists as the landing spot for new saves;
      // treat deletion as a no-op rather than silently moving its contents
      // elsewhere.
      return;
    }
    if (!(await ensureLoaded())) return;
    const deleted = await mutate((current) => {
      if (!current.categories.some((c) => c.name === name)) return null;
      const nextSaves: Save[] = [];
      for (const save of current.saves) {
        if (!save.categories.includes(name)) {
          nextSaves.push(save);
          continue;
        }
        const remaining = save.categories.filter((n) => n !== name);
        // Sole membership was the deleted folder — drop the save.
        if (remaining.length > 0) {
          nextSaves.push({ ...save, categories: remaining });
        }
      }
      return withLists(
        current,
        nextSaves,
        current.categories.filter((c) => c.name !== name)
      );
    });
    if (deleted) {
      const nextExpanded = new Set(expandedCategories.value);
      nextExpanded.delete(name);
      expandedCategories.value = nextExpanded;
    }
  };

  // Dev-only: mirrors the list to the console whenever it changes, so folder
  // membership is visible while working on Saves without opening the record.
  // The live manager is also on `window.__seedBible.saves` (see app/main.tsx).
  //
  // Excluded from SSR (no `window`) and from vitest, which also runs as DEV —
  // without the mode check every suite that builds a SeedBibleState logs.
  if (
    import.meta.env.DEV &&
    import.meta.env.MODE !== "test" &&
    typeof window !== "undefined"
  ) {
    effect(() => {
      console.log("[saves]", saves.value);
    });
  }

  return {
    saves: readSaves,
    categories: readCategories,
    expandedCategories: readExpanded,
    isFilterActive,
    openedFromToolbar,
    toggleFilter,
    closeView,
    toggleCategoryExpanded,
    isLocationSaved,
    getSaveForLocation,
    addSave,
    removeSave,
    removeSaveFromCategory,
    setSaveCategories,
    createCategory,
    renameCategory,
    deleteCategory,
    sync,
  };
}

/** Whether a row's list differs from the server version it was based on. */
function holdsUnacceptedChange(
  row: StoredRecord<SavesPayload> | null
): boolean {
  if (!row?.payload) return false;
  return !row.base || !savesSyncDomain.sameVersion(row.payload, row.base);
}

/** Same folder names, in any order. */
function sameNames(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((name) => b.includes(name));
}

/** The passage a save points at; two saves with the same key are duplicates. */
function saveLocationKey(save: Save): string {
  return JSON.stringify([
    save.translationId,
    save.bookId,
    save.chapterNumber,
    save.verse ?? null,
  ]);
}

/**
 * Which folders a save that exists both here and on the server ends up in.
 * Whichever side refiled it wins; when both did, this device's choice wins,
 * being the one reaching the server last. With no base (nothing was on the
 * server when the change was made) neither side's folders are dropped.
 */
function mergeSaveCategories(
  before: Save | undefined,
  here: Save,
  there: Save
): string[] {
  if (!before) {
    return normalizeSaveCategories([...there.categories, ...here.categories]);
  }
  return sameNames(here.categories, before.categories)
    ? there.categories
    : here.categories;
}

/**
 * Three-way merge of a user's saves and folders, item by item.
 *
 * Every save and folder lives in one record, so without this any change made
 * on two devices while one was offline would collide over the whole list.
 * `base` is the server list this device's changes were made on top of, so
 * comparing `local` against it says what changed here: a save or folder
 * missing from base was added here, one missing from local was removed here.
 * A removal on either side wins over a refile on the other. A null base keeps
 * everything from both sides.
 *
 * Folders are matched by name, so a rename reads as the old name removed and
 * the new one added. A save another device filed into a folder removed or
 * renamed here keeps that folder rather than being dropped with it: the folder
 * comes back (see `normalizeSaves`) so nothing the user saved is lost.
 *
 * The same passage saved on both devices becomes one save in both sets of
 * folders, rather than two saves that would leave the star filled after one
 * is removed.
 */
export function mergeSaves(
  base: SavesPayload | null,
  local: SavesPayload | null,
  server: SavesPayload | null
): SavesPayload {
  const byId = (payload: SavesPayload | null) =>
    new Map((payload?.saves ?? []).map((save) => [save.id, save]));
  const baseById = byId(base);
  const localById = byId(local);
  const serverById = byId(server);

  const merged: Save[] = [];
  const indexByLocation = new Map<string, number>();
  const keep = (save: Save) => {
    const key = saveLocationKey(save);
    const index = indexByLocation.get(key);
    if (index === undefined) {
      indexByLocation.set(key, merged.length);
      merged.push(save);
      return;
    }
    const first = merged[index]!;
    merged[index] = {
      ...first,
      categories: normalizeSaveCategories([
        ...first.categories,
        ...save.categories,
      ]),
    };
  };

  // Server order first, then what was added here, as a new save lands last.
  for (const id of new Set([...serverById.keys(), ...localById.keys()])) {
    const before = baseById.get(id);
    const here = localById.get(id);
    const there = serverById.get(id);
    if (before && (!here || !there)) continue;
    if (here && there) {
      keep({ ...there, categories: mergeSaveCategories(before, here, there) });
    } else {
      const only = here ?? there;
      if (only) keep(only);
    }
  }

  const names = (payload: SavesPayload | null) =>
    (payload?.categories ?? []).map((category) => category.name);
  const baseNames = new Set(names(base));
  const localNames = new Set(names(local));
  const serverNames = new Set(names(server));
  const folders: SaveCategory[] = [];
  // This device's folder order, then folders only the server has.
  for (const name of new Set([...names(local), ...names(server)])) {
    const removed =
      baseNames.has(name) && (!localNames.has(name) || !serverNames.has(name));
    if (!removed) folders.push({ name });
  }

  const migratedThrough =
    server?.legacyMigratedThrough ??
    local?.legacyMigratedThrough ??
    base?.legacyMigratedThrough;
  return {
    ...normalizeSaves(merged, folders),
    ...(migratedThrough !== undefined
      ? { legacyMigratedThrough: migratedThrough }
      : {}),
  };
}

export const savesSyncDomain: SyncDomain<SavesPayload> = {
  dbName: "seed-bible-saves",
  // All of a user's saves are in this one record, so a list that doesn't
  // parse (even one bad entry) is never written over.
  keepUnreadable: true,
  parse: (value) => {
    const parsed = persistedSavesPayloadSchema.safeParse(value);
    return parsed.success ? toSavesPayload(parsed.data) : null;
  },
  sameVersion: (a, b) => {
    const sorted = (payload: SavesPayload) => ({
      ...payload,
      saves: [...payload.saves].sort((x, y) => x.id.localeCompare(y.id)),
    });
    return canonicalize(sorted(a)) === canonicalize(sorted(b));
  },
  collection: () => STORAGE_ADDRESS,
  marker: () => "publicRead",
  merge: mergeSaves,
};
