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
import { readRecord } from "./RecordRead";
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
  /** Absent on every passage save written before other kinds existed. */
  type: z.literal("passage").optional(),
  translationId: z.string().min(1),
  bookId: z.string().min(1),
  chapterNumber: z.number().int().positive(),
  verse: saveVerseSchema.optional(),
  createdAt: z.number().int().nonnegative(),
  categories: z.array(z.string().min(1)).min(1),
});

/**
 * A saved playlist: the user's own or anyone else's, filed in folders like a
 * passage. It is a link to the playlist plus the title and cover it had when
 * last seen, so the list can draw it without loading the playlist; the
 * playlist's steps are never copied.
 */
export const playlistSaveSchema = z.object({
  id: z.string().min(1),
  type: z.literal("playlist"),
  playlistRecordName: z.string().min(1),
  playlistId: z.string().min(1),
  title: z.string().nullable(),
  heroImageUrl: z.url().max(2048).nullable().optional(),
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
//
// Loose, so fields a newer version added to a passage save ride along and are
// written back. A `type` other than "passage" marks another kind of save, which
// never reads as a passage even when it happens to carry passage fields.
const persistedSaveSchema = saveSchema
  .extend({
    categories: z.array(z.string().min(1)).optional(),
    category: legacyCategoryFieldSchema.optional(),
    verse: saveVerseSchema.optional(),
  })
  .loose();

/**
 * The part of a save this version relies on when it doesn't recognize the
 * rest: the folders it is filed in, so renaming or deleting a folder still
 * reaches it.
 */
const unrecognizedSaveSchema = z.looseObject({
  categories: z.array(z.string().min(1)),
});

/**
 * The stored `saves` record, read and written by every version of the app.
 *
 * Newer versions may add kinds of save, fields on a save or a folder, and
 * fields on the record itself. An older version keeps whatever it doesn't
 * recognize exactly as stored and writes it back with its own changes, so
 * editing saves on an out-of-date app never deletes what a newer one added.
 * What every version can count on: each save has an `id` and a `categories`
 * list, and each folder has a `name`.
 */
export const savesPayloadSchema = z.looseObject({
  saves: z.array(z.unknown()),
  categories: z.array(saveCategorySchema.loose()).optional(),
  /**
   * The newest `createdAt` the legacy record held when it was copied forward —
   * everything at or below it came across in the migration. Present only for a
   * user who actually migrated. See {@link legacyHighWaterMark}. Removed with
   * the rest of the migration in #1659.
   */
  legacyMigratedThrough: z.number().int().nonnegative().optional(),
});

/** Payload shape at {@link LEGACY_SAVES_ADDRESS}, before the rename. */
const legacySavesPayloadSchema = z.object({
  bookmarks: z.array(persistedSaveSchema),
  categories: z.array(saveCategorySchema).optional(),
});

/** A passage save. */
export type Save = z.infer<typeof saveSchema>;
export type PlaylistSave = z.infer<typeof playlistSaveSchema>;
export type SaveVerse = z.infer<typeof saveVerseSchema>;
export type SaveCategory = z.infer<typeof saveCategorySchema>;
export type SavesPayload = z.infer<typeof savesPayloadSchema>;

/** Any save this version recognizes. */
type SaveEntry = Save | PlaylistSave;

/** What {@link SavesManager.addPlaylistSave} needs from a playlist. */
export interface PlaylistSaveTarget {
  recordName: string;
  id: string;
  title: string | null;
  heroImageUrl?: string | null;
}

/**
 * The part of a playlist's own record that a save keeps a copy of. Read from
 * the record directly, since playlists are public.
 */
const playlistLabelSchema = playlistSaveSchema.pick({
  title: true,
  heroImageUrl: true,
});
type PlaylistLabel = z.infer<typeof playlistLabelSchema>;

/** How many saved playlists are read at once when checking them. */
const PLAYLIST_CHECK_CONCURRENCY = 4;

/** Validates what gets written, keeping fields a newer version added. */
const writtenSaveSchema = z.union([
  saveSchema.loose(),
  playlistSaveSchema.loose(),
]);

type PersistedSave = z.infer<typeof persistedSaveSchema>;
type LegacySavesPayload = z.infer<typeof legacySavesPayloadSchema>;

/**
 * Everything a load produces: the saves and folders the app shows, plus what
 * it keeps without showing (see {@link savesPayloadSchema}).
 */
interface LoadedSaves {
  saves: SaveEntry[];
  categories: SaveCategory[];
  /** Stored saves this version doesn't recognize, exactly as stored. */
  unrecognized: unknown[];
  /** Fields on the record this version doesn't recognize. */
  extras: Record<string, unknown>;
}

function isPlaylistSave(entry: SaveEntry): entry is PlaylistSave {
  return entry.type === "playlist";
}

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

/**
 * Saved playlists in a folder: newest saved first, which is usually the one
 * being looked for. Not by title, which the playlist's owner can change.
 */
export function comparePlaylistSaves(a: PlaylistSave, b: PlaylistSave): number {
  return b.createdAt - a.createdAt;
}

/** The playlist a save points at, as the picker and the playlist page take it. */
export function playlistOfSave(save: PlaylistSave): PlaylistSaveTarget {
  return {
    recordName: save.playlistRecordName,
    id: save.playlistId,
    title: save.title,
    heroImageUrl: save.heroImageUrl ?? null,
  };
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
  save: Pick<Save | PlaylistSave, "categories">,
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
function persistedCategoryNames(item: {
  categories?: string[];
  category?: string | string[];
}): string[] {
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
 *
 * Folders only unrecognized saves are filed in are listed too, so they still
 * show up (and can be renamed or deleted) on a version that can't show what's
 * in them.
 */
function normalizeSaves(
  items: readonly (PersistedSave | PlaylistSave)[],
  persistedCategories: readonly SaveCategory[] | undefined,
  renameCategory: (name: string) => string = (name) => name,
  unrecognized: readonly unknown[] = []
): { saves: SaveEntry[]; categories: SaveCategory[] } {
  const saves: SaveEntry[] = items.map((item) => {
    const categories = normalizeSaveCategories(
      persistedCategoryNames(item).map(renameCategory)
    );
    if (item.type === "playlist") {
      return { ...item, categories };
    }
    const { category: _legacyCategory, ...rest } = item;
    return { ...rest, categories };
  });

  const categories: SaveCategory[] = [];
  const seen = new Set<string>();
  for (const category of persistedCategories ?? []) {
    const name = renameCategory(category.name);
    if (seen.has(name)) continue;
    seen.add(name);
    categories.push({ ...category, name });
  }

  if (!seen.has(DEFAULT_SAVE_CATEGORY)) {
    categories.unshift({ name: DEFAULT_SAVE_CATEGORY });
    seen.add(DEFAULT_SAVE_CATEGORY);
  }

  const filedIn = [
    ...saves.map((save) => save.categories),
    ...unrecognized.map(
      (entry) => unrecognizedSaveSchema.safeParse(entry).data?.categories ?? []
    ),
  ];
  for (const names of filedIn) {
    for (const name of names) {
      if (!seen.has(name)) {
        categories.push({ name });
        seen.add(name);
      }
    }
  }

  return { saves, categories };
}

/**
 * Splits a stored record into what this version shows and what it only keeps.
 */
function loadedFromRecord(record: SavesPayload): LoadedSaves {
  const {
    saves: entries,
    categories,
    legacyMigratedThrough: _legacyMigratedThrough,
    ...extras
  } = record;
  const recognized: (PersistedSave | PlaylistSave)[] = [];
  const unrecognized: unknown[] = [];
  for (const entry of entries) {
    const passage = persistedSaveSchema.safeParse(entry);
    const parsed = passage.success
      ? passage
      : playlistSaveSchema.loose().safeParse(entry);
    if (parsed.success) {
      recognized.push(parsed.data);
    } else {
      unrecognized.push(entry);
    }
  }
  return {
    ...normalizeSaves(recognized, categories, undefined, unrecognized),
    unrecognized,
    extras,
  };
}

/**
 * Applies a folder change to the saves this version doesn't recognize. Only
 * their folder list changes; an entry without one is left exactly as it is.
 * `refile` returns the new folder list, which callers keep non-empty.
 */
function refileUnrecognized(
  entries: readonly unknown[],
  refile: (categories: string[]) => string[]
): unknown[] {
  return entries.map((entry) => {
    const parsed = unrecognizedSaveSchema.safeParse(entry);
    if (!parsed.success) return entry;
    const current = parsed.data.categories;
    const next = refile(current);
    const unchanged =
      next.length === current.length &&
      next.every((name, i) => name === current[i]);
    return unchanged ? entry : { ...parsed.data, categories: next };
  });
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
  /** The current user's passage saves. Empty array when logged out. */
  saves: ReadonlySignal<Save[]>;

  /** The current user's saved playlists. Empty array when logged out. */
  playlistSaves: ReadonlySignal<PlaylistSave[]>;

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
   * sign in, or their stored saves couldn't be loaded (offline, say). Rejects
   * when the write itself fails.
   */
  addSave: (
    translationId: string,
    bookId: string,
    chapterNumber: number,
    options?: { verse?: SaveVerse; categories?: readonly string[] }
  ) => Promise<boolean>;

  /**
   * Files chapter-level saves for every location into `categoryName` in a
   * single write, creating the folder if it's missing. A location already
   * saved at chapter level gets the folder added to its existing save instead
   * of a duplicate. Unlike `addSave` it never asks the user to sign in.
   *
   * Resolves `true` once every location is filed, `false` when signed out or
   * the stored saves couldn't be loaded. Rejects when the write fails.
   */
  fileChaptersInCategory: (
    locations: readonly {
      translationId: string;
      bookId: string;
      chapterNumber: number;
    }[],
    categoryName: string
  ) => Promise<boolean>;

  /** True when the given playlist is saved. Reactive, like `isLocationSaved`. */
  isPlaylistSaved: (recordName: string, playlistId: string) => boolean;

  /** The save for the given playlist, or undefined when it isn't saved. */
  getPlaylistSave: (
    recordName: string,
    playlistId: string
  ) => PlaylistSave | undefined;

  /**
   * Saves a playlist if it isn't saved already, storing its current title and
   * cover beside the link. Signs in, defaults the folder, and resolves or
   * rejects on the same terms as `addSave`.
   */
  addPlaylistSave: (
    playlist: PlaylistSaveTarget,
    options?: { categories?: readonly string[] }
  ) => Promise<boolean>;

  /**
   * Checks a saved playlist against the playlist itself, at most once a
   * session, for a saved playlist that is about to be shown. A new title or
   * cover replaces the stored one, and checks asked for together are stored
   * in one write. A deleted playlist is marked unavailable (see
   * `isPlaylistSaveUnavailable`), and is checked again each time it's shown,
   * in case it was only missing for a moment. A read or write that fails
   * changes nothing, and the check runs again the next time it's asked for.
   */
  checkPlaylistSave: (save: PlaylistSave) => void;

  /**
   * True when a saved playlist's playlist was found deleted the last time it
   * was checked this session. Reactive.
   */
  isPlaylistSaveUnavailable: (id: string) => boolean;

  /**
   * Removes a specific save of any kind by id, from every category it belongs
   * to.
   */
  removeSave: (id: string) => Promise<void>;

  /**
   * Drops a save's (of any kind) membership in a single category. The save
   * itself is only deleted when that category was its last one. No-op when the
   * save id is unknown or it does not belong to the category.
   */
  removeSaveFromCategory: (id: string, categoryName: string) => Promise<void>;

  /**
   * Sets the categories an existing save of any kind belongs to (creating any
   * missing categories). No-op when the save id is unknown, the list is empty,
   * or the membership list is unchanged.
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
}

export function createSavesManager(
  os: CasualOSManager,
  login: LoginManager
): SavesManager {
  /** Every save this version recognizes, of any kind. */
  const entries = signal<SaveEntry[]>([]);
  const categories = signal<SaveCategory[]>([{ name: DEFAULT_SAVE_CATEGORY }]);
  const expandedCategories = signal<ReadonlySet<string>>(
    new Set([DEFAULT_SAVE_CATEGORY])
  );
  const isFilterActive = signal(false);
  const openedFromToolbar = signal(false);
  const loadedUserId = signal<string | null>(null);

  /**
   * This user's {@link legacyHighWaterMark}, once they have migrated. Held here
   * so every later write carries it forward — it is what tells a legacy entry
   * the migration left behind from one a pre-rename tab wrote afterwards.
   */
  const legacyMigratedThrough = signal<number | null>(null);

  /**
   * What the stored record holds that this version doesn't recognize, kept so
   * every write puts it back (see {@link savesPayloadSchema}). Folder changes
   * update the unrecognized saves' folder lists; nothing else touches them.
   */
  let unrecognizedSaves: unknown[] = [];
  let storedExtras: Record<string, unknown> = {};

  /**
   * The load for the current user, while it is still in flight. Mutators wait
   * on it through {@link ensureLoaded} before touching state: a save added
   * during the round trip would otherwise be overwritten when the load
   * applies, and on a migrating user that also costs the copy-forward.
   */
  let loadPromise: Promise<void> | null = null;

  /** Ids of saved playlists whose playlist was found deleted. */
  const unavailablePlaylistSaves = signal<ReadonlySet<string>>(new Set());
  /** Saved playlists checked this session, or being checked now. */
  const checkedPlaylistSaves = new Set<string>();
  /** Checks asked for since the last batch started. */
  let pendingPlaylistChecks: PlaylistSave[] = [];

  const passageSaves: ReadonlySignal<Save[]> = computed(() =>
    entries.value.filter((entry): entry is Save => !isPlaylistSave(entry))
  );
  const playlistSaves: ReadonlySignal<PlaylistSave[]> = computed(() =>
    entries.value.filter(isPlaylistSave)
  );
  const readCategories: ReadonlySignal<SaveCategory[]> = computed(
    () => categories.value
  );
  const readExpanded: ReadonlySignal<ReadonlySet<string>> = computed(
    () => expandedCategories.value
  );

  const writeSaves = async (
    userId: string,
    nextSaves: SaveEntry[],
    nextCategories: SaveCategory[],
    nextUnrecognized: unknown[]
  ): Promise<void> => {
    const migratedThrough = legacyMigratedThrough.value;
    const payload = savesPayloadSchema.parse({
      ...storedExtras,
      saves: [
        ...z.array(writtenSaveSchema).parse(nextSaves),
        ...nextUnrecognized,
      ],
      categories: nextCategories,
      ...(migratedThrough !== null
        ? { legacyMigratedThrough: migratedThrough }
        : {}),
    });
    const result = await os.recordData(userId, STORAGE_ADDRESS, payload, {
      marker: "publicRead",
    });
    // The records client reports a rejected write by *resolving* with
    // `success: false` (`data_too_large`, `not_authorized`, an expired token,
    // a server error), so a write that never landed looks exactly like one
    // that did unless the result is checked. Throwing turns it back into the
    // failure it is, which is what stops the migration reporting success on a
    // copy-forward that was refused.
    if (result && result.success === false) {
      throw new Error(`Failed to write saves: ${result.errorCode}`);
    }
  };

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
   */
  const reportLegacyDivergence = (
    currentSaves: readonly SaveEntry[],
    legacy: LegacySavesPayload | null
  ): void => {
    if (!legacy) return;
    const known = new Set(currentSaves.map((save) => save.id));
    const migratedThrough = legacyMigratedThrough.value;
    const orphanCount = legacy.bookmarks.filter(
      (item) =>
        !known.has(item.id) &&
        (migratedThrough === null || item.createdAt > migratedThrough)
    ).length;
    if (orphanCount === 0) return;
    captureEvent("saves_legacy_record_diverged", {
      orphanCount,
      legacyCount: legacy.bookmarks.length,
      saveCount: currentSaves.length,
    });
  };

  const loadSaves = async (userId: string): Promise<void> => {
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
    if (loadedUserId.value !== userId && login.userId.value !== userId) {
      return;
    }

    const apply = (loaded: LoadedSaves) => {
      unrecognizedSaves = loaded.unrecognized;
      storedExtras = loaded.extras;
      entries.value = loaded.saves;
      categories.value = loaded.categories;
      loadedUserId.value = userId;
    };

    const legacy = readRecord(
      legacyData,
      legacySavesPayloadSchema,
      "legacy saves"
    );
    const current = readRecord(currentData, savesPayloadSchema, "saves");

    if (current.status === "found") {
      const loaded = loadedFromRecord(current.value);
      legacyMigratedThrough.value = current.value.legacyMigratedThrough ?? null;
      apply(loaded);
      reportLegacyDivergence(
        loaded.saves,
        legacy.status === "found" ? legacy.value : null
      );
      return;
    }

    if (current.status === "error" || legacy.status === "error") {
      // A read that failed is not a record that is absent, and the difference
      // is the whole migration. Copying the legacy record forward here would
      // write a pre-migration snapshot over a `saves` record that is very
      // likely still there — every migrated user keeps a readable legacy
      // record until #1659, so one hiccup on the `saves` read would cost them
      // every save made since they migrated. Applying an empty list is no
      // better: it shows the user nothing and lets the next save overwrite a
      // record we never managed to read.
      //
      // So: change nothing, leave the user unloaded, and let the next load
      // (a refresh, or signing back in) try again.
      console.warn(
        "Could not read the saves records; leaving saves untouched until the next load."
      );
      return;
    }

    if (legacy.status === "found") {
      // A pure copy-forward of the legacy payload — nothing from memory folds
      // in. That is what makes it safe for two tabs to migrate the same user at
      // once: identical input, identical output, so whichever write lands last
      // is the same bytes as the other.
      const normalized = normalizeSaves(
        legacy.value.bookmarks,
        legacy.value.categories,
        renameLegacyDefaultCategory
      );
      legacyMigratedThrough.value = legacyHighWaterMark(legacy.value);
      apply({ ...normalized, unrecognized: [], extras: {} });
      try {
        await writeSaves(userId, normalized.saves, normalized.categories, []);
        captureEvent("saves_migrated_from_legacy_bookmarks", {
          saveCount: normalized.saves.length,
          categoryCount: normalized.categories.length,
        });
      } catch (err) {
        // Leave the legacy record alone and retry on the next load rather than
        // surfacing an error — the user still has their saves in memory.
        console.warn("Failed to migrate saves forward:", err);
      }
      return;
    }

    apply({
      saves: [],
      categories: [{ name: DEFAULT_SAVE_CATEGORY }],
      unrecognized: [],
      extras: {},
    });
  };

  const persist = async (
    nextSaves: SaveEntry[],
    nextCategories: SaveCategory[],
    nextUnrecognized: unknown[]
  ): Promise<void> => {
    const userId = login.userId.value;
    if (!userId) {
      console.warn("Cannot persist saves: user is not authenticated.");
      return;
    }
    if (loadedUserId.value !== userId) {
      // The stored record never loaded (see the error branch in `loadSaves`),
      // so what is in memory is not this user's list. Writing it would replace
      // a record we could not read with a nearly empty one. Dropping the
      // change is the recoverable failure; the write is not.
      console.warn(
        "Cannot persist saves: the stored record has not loaded for this user."
      );
      return;
    }
    await writeSaves(userId, nextSaves, nextCategories, nextUnrecognized);
  };

  /**
   * What every mutator waits on before it touches state: the in-flight load,
   * and then a straight answer about whether this user's record is actually
   * loaded.
   *
   * Both halves matter. Waiting alone is what keeps a save made during the
   * initial round trip from being overwritten when the load applies. But a
   * load that *failed* leaves the user unloaded on purpose (see the error
   * branch in `loadSaves`), and in that state `persist` refuses to write —
   * so mutating anyway would fill the star and show a row in the saves panel
   * for something that was never stored, and is gone on the next reload.
   *
   * A failed read is usually transient, and the user's next action is the
   * natural moment to recover from one, so retry the load here rather than
   * making them refresh. Only when that retry still hasn't loaded the record
   * does the caller stand down and leave state untouched.
   */
  const ensureLoaded = async (): Promise<boolean> => {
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
    // Reuse a retry another caller already started rather than firing a third
    // read; the copy-forward is idempotent either way, this just avoids the
    // duplicate request.
    if (loadPromise === pending) {
      loadPromise = loadSaves(userId);
    }
    const retry = loadPromise;
    if (retry) {
      await retry;
    }
    return loadedUserId.value === userId;
  };

  /**
   * Writes run one after another. Each carries the whole list, so if two ran
   * at once an older list could land last and bring back a save the newer
   * one removed.
   */
  let writeQueue: Promise<void> = Promise.resolve();
  let pendingWrites = 0;

  const queueWrite = (
    nextSaves: SaveEntry[],
    nextCategories: SaveCategory[],
    nextUnrecognized: unknown[]
  ): Promise<void> => {
    pendingWrites++;
    const write = writeQueue.then(() =>
      persist(nextSaves, nextCategories, nextUnrecognized)
    );
    writeQueue = write
      .catch(() => {})
      .finally(() => {
        pendingWrites--;
      });
    return write;
  };

  /**
   * After a failed write, waits for the queued writes to finish and then shows
   * what is actually stored. A change made while the stored list is being read
   * wins instead: it writes the whole list it shows, which brings the two back
   * in step.
   */
  const resyncFromStorage = async (): Promise<void> => {
    while (pendingWrites > 0) {
      await writeQueue;
    }
    const userId = login.userId.value;
    if (!userId || loadedUserId.value !== userId) {
      return;
    }
    const shownSaves = entries.value;
    const shownCategories = categories.value;
    let data: Awaited<ReturnType<typeof os.getData>>;
    try {
      data = await os.getData(userId, STORAGE_ADDRESS);
    } catch (error) {
      console.warn("Could not re-read the saves after a failed write.", error);
      return;
    }
    if (
      pendingWrites > 0 ||
      login.userId.value !== userId ||
      entries.value !== shownSaves ||
      categories.value !== shownCategories
    ) {
      return;
    }
    const stored = readRecord(data, savesPayloadSchema, "saves");
    if (stored.status !== "found") {
      return;
    }
    const loaded = loadedFromRecord(stored.value);
    unrecognizedSaves = loaded.unrecognized;
    storedExtras = loaded.extras;
    batch(() => {
      entries.value = loaded.saves;
      categories.value = loaded.categories;
    });
  };

  /**
   * Shows a change straight away, then stores it. If storing fails the list
   * goes back to how it was and the error is passed on, so a caller that
   * reports the failure isn't contradicted by a list that still shows the
   * change. When another change has replaced the list since, going back isn't
   * possible, so the list is re-read from storage once the writes settle.
   */
  const commit = async (
    nextSaves: SaveEntry[],
    nextCategories: SaveCategory[],
    nextUnrecognized: unknown[] = unrecognizedSaves
  ): Promise<void> => {
    const prevSaves = entries.value;
    const prevCategories = categories.value;
    const prevUnrecognized = unrecognizedSaves;
    unrecognizedSaves = nextUnrecognized;
    batch(() => {
      entries.value = nextSaves;
      categories.value = nextCategories;
    });
    try {
      await queueWrite(nextSaves, nextCategories, nextUnrecognized);
    } catch (error) {
      if (
        entries.value === nextSaves &&
        categories.value === nextCategories &&
        unrecognizedSaves === nextUnrecognized
      ) {
        unrecognizedSaves = prevUnrecognized;
        batch(() => {
          entries.value = prevSaves;
          categories.value = prevCategories;
        });
      } else {
        void resyncFromStorage();
      }
      throw error;
    }
  };

  effect(() => {
    const userId = login.userId.value;
    if (!userId) {
      entries.value = [];
      categories.value = [{ name: DEFAULT_SAVE_CATEGORY }];
      expandedCategories.value = new Set([DEFAULT_SAVE_CATEGORY]);
      loadedUserId.value = null;
      legacyMigratedThrough.value = null;
      unrecognizedSaves = [];
      storedExtras = {};
      loadPromise = null;
      isFilterActive.value = false;
      checkedPlaylistSaves.clear();
      pendingPlaylistChecks = [];
      unavailablePlaylistSaves.value = new Set();
      return;
    }
    if (loadedUserId.value === userId) {
      return;
    }
    loadPromise = loadSaves(userId);
    void loadPromise;
  });

  const getSaveForLocation: SavesManager["getSaveForLocation"] = (
    translationId,
    bookId,
    chapterNumber,
    verse
  ) => {
    return passageSaves.value.find((save) =>
      saveMatchesLocation(save, translationId, bookId, chapterNumber, verse)
    );
  };

  const getPlaylistSave: SavesManager["getPlaylistSave"] = (
    recordName,
    playlistId
  ) =>
    playlistSaves.value.find(
      (save) =>
        save.playlistRecordName === recordName && save.playlistId === playlistId
    );

  const isPlaylistSaved: SavesManager["isPlaylistSaved"] = (
    recordName,
    playlistId
  ) => getPlaylistSave(recordName, playlistId) !== undefined;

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

  const ensureCategory = (
    nextCategories: SaveCategory[],
    name: string
  ): SaveCategory[] => {
    if (nextCategories.some((c) => c.name === name)) {
      return nextCategories;
    }
    return [...nextCategories, { name }];
  };

  /**
   * What adding any kind of save shares: sign in, wait for the stored list,
   * then file the entry `make` builds, unless `isSaved` says it already is.
   */
  const addEntry = async (
    isSaved: () => boolean,
    make: (fields: {
      id: string;
      createdAt: number;
      categories: string[];
    }) => SaveEntry,
    requestedCategories: readonly string[] | undefined
  ): Promise<boolean> => {
    if (!login.userId.value) {
      await login.login();
    }
    if (!login.userId.value) {
      return false;
    }
    if (!(await ensureLoaded())) return false;
    if (isSaved()) {
      return true;
    }
    const categoryNames = normalizeSaveCategories(requestedCategories ?? []);
    const newSave = make({
      id: makeSaveId(),
      createdAt: Date.now(),
      categories: categoryNames,
    });
    const nextSaves: SaveEntry[] = [...entries.value, newSave];
    let nextCategories = categories.value;
    for (const name of categoryNames) {
      nextCategories = ensureCategory(nextCategories, name);
    }
    // Auto-expand every category that just received a save so the user sees the
    // new entry without having to click open the folder.
    const nextExpanded = new Set(expandedCategories.value);
    for (const name of categoryNames) {
      nextExpanded.add(name);
    }
    expandedCategories.value = nextExpanded;
    await commit(nextSaves, nextCategories);
    return true;
  };

  const addSave: SavesManager["addSave"] = (
    translationId,
    bookId,
    chapterNumber,
    options
  ) => {
    const verse = options?.verse;
    return addEntry(
      () => isLocationSaved(translationId, bookId, chapterNumber, verse),
      (fields) => ({
        ...fields,
        translationId,
        bookId,
        chapterNumber,
        ...(verse !== undefined ? { verse } : {}),
      }),
      options?.categories
    );
  };

  const fileChaptersInCategory: SavesManager["fileChaptersInCategory"] = async (
    locations,
    categoryName
  ) => {
    if (!login.userId.value) return false;
    if (!(await ensureLoaded())) return false;
    let nextSaves: SaveEntry[] = entries.value;
    let changed = false;
    for (const { translationId, bookId, chapterNumber } of locations) {
      const existing = nextSaves.find(
        (entry): entry is Save =>
          !isPlaylistSave(entry) &&
          saveMatchesLocation(entry, translationId, bookId, chapterNumber)
      );
      if (existing) {
        if (existing.categories.includes(categoryName)) continue;
        nextSaves = nextSaves.map((entry) =>
          entry === existing
            ? {
                ...existing,
                categories: [...existing.categories, categoryName],
              }
            : entry
        );
      } else {
        nextSaves = [
          ...nextSaves,
          {
            id: makeSaveId(),
            createdAt: Date.now(),
            categories: [categoryName],
            translationId,
            bookId,
            chapterNumber,
          },
        ];
      }
      changed = true;
    }
    const nextCategories = ensureCategory(categories.value, categoryName);
    if (!changed && nextCategories === categories.value) return true;
    await commit(nextSaves, nextCategories);
    return true;
  };

  const addPlaylistSave: SavesManager["addPlaylistSave"] = (
    playlist,
    options
  ) =>
    addEntry(
      () => isPlaylistSaved(playlist.recordName, playlist.id),
      (fields) => ({
        ...fields,
        type: "playlist",
        playlistRecordName: playlist.recordName,
        playlistId: playlist.id,
        title: playlist.title,
        heroImageUrl: playlist.heroImageUrl ?? null,
      }),
      options?.categories
    );

  const runPlaylistChecks = async (): Promise<void> => {
    const toCheck = pendingPlaylistChecks;
    pendingPlaylistChecks = [];
    const userId = login.userId.peek();
    const labels = new Map<string, PlaylistLabel>();
    const deleted: string[] = [];
    let nextIndex = 0;
    const worker = async () => {
      while (nextIndex < toCheck.length) {
        const save = toCheck[nextIndex++]!;
        const result = await os
          .getData(save.playlistRecordName, save.playlistId)
          .catch(() => undefined);
        const read = readRecord(result, playlistLabelSchema, "playlist");
        if (read.status === "found") {
          labels.set(save.id, read.value);
        } else if (read.status === "absent") {
          deleted.push(save.id);
          checkedPlaylistSaves.delete(save.id);
        } else {
          checkedPlaylistSaves.delete(save.id);
        }
      }
    };
    await Promise.all(
      Array.from(
        { length: Math.min(PLAYLIST_CHECK_CONCURRENCY, toCheck.length) },
        worker
      )
    );
    if (login.userId.peek() !== userId) return;

    // A playlist found again (it was only missing for a moment) is available.
    const wasUnavailable = unavailablePlaylistSaves.peek();
    const unavailable = new Set(wasUnavailable);
    for (const id of labels.keys()) unavailable.delete(id);
    for (const id of deleted) unavailable.add(id);
    if (
      unavailable.size !== wasUnavailable.size ||
      [...unavailable].some((id) => !wasUnavailable.has(id))
    ) {
      unavailablePlaylistSaves.value = unavailable;
    }
    // Against the list as it is now, since the user may have changed it while
    // the playlists were loading.
    const current = entries.peek();
    let changed = false;
    const next = current.map((entry) => {
      const label = labels.get(entry.id);
      if (!label || !isPlaylistSave(entry)) return entry;
      const heroImageUrl = label.heroImageUrl ?? null;
      if (
        entry.title === label.title &&
        (entry.heroImageUrl ?? null) === heroImageUrl
      ) {
        return entry;
      }
      changed = true;
      return { ...entry, title: label.title, heroImageUrl };
    });
    if (!changed) return;
    try {
      await commit(next, categories.peek());
    } catch (error) {
      console.warn("Could not store saved playlists' new titles.", error);
      // The list is back to the old titles, so look again next time.
      for (const id of labels.keys()) checkedPlaylistSaves.delete(id);
    }
  };

  const checkPlaylistSave: SavesManager["checkPlaylistSave"] = (save) => {
    if (checkedPlaylistSaves.has(save.id)) return;
    checkedPlaylistSaves.add(save.id);
    pendingPlaylistChecks.push(save);
    if (pendingPlaylistChecks.length === 1) {
      // The rows of an opened folder each ask as they appear, all in the same
      // render. Starting the batch a tick later gathers them into one, so
      // their changes are stored in one write.
      void Promise.resolve().then(runPlaylistChecks);
    }
  };

  const isPlaylistSaveUnavailable: SavesManager["isPlaylistSaveUnavailable"] = (
    id
  ) => unavailablePlaylistSaves.value.has(id);

  const removeSave: SavesManager["removeSave"] = async (id) => {
    if (!(await ensureLoaded())) return;
    const next = entries.value.filter((save) => save.id !== id);
    if (next.length === entries.value.length) {
      return;
    }
    await commit(next, categories.value);
  };

  const removeSaveFromCategory: SavesManager["removeSaveFromCategory"] = async (
    id,
    categoryName
  ) => {
    if (!(await ensureLoaded())) return;
    const existing = entries.value.find((save) => save.id === id);
    if (!existing) return;
    if (!existing.categories.includes(categoryName)) return;

    const remaining = existing.categories.filter(
      (name) => name !== categoryName
    );
    const next =
      remaining.length === 0
        ? entries.value.filter((save) => save.id !== id)
        : entries.value.map((save) =>
            save.id === id ? { ...save, categories: remaining } : save
          );
    await commit(next, categories.value);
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

    const existing = entries.value.find((save) => save.id === id);
    if (!existing) return;

    const sameMembership =
      existing.categories.length === nextNames.length &&
      nextNames.every((name) => existing.categories.includes(name));
    if (sameMembership) {
      return;
    }

    let nextCategories = categories.value;
    for (const name of nextNames) {
      nextCategories = ensureCategory(nextCategories, name);
    }
    const nextSaves = entries.value.map((save) =>
      save.id === id ? { ...save, categories: nextNames } : save
    );
    const nextExpanded = new Set(expandedCategories.value);
    for (const name of nextNames) {
      nextExpanded.add(name);
    }
    expandedCategories.value = nextExpanded;
    await commit(nextSaves, nextCategories);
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
    if (categories.value.some((c) => c.name === trimmed)) {
      return;
    }
    const nextCategories = [...categories.value, { name: trimmed }];
    const nextExpanded = new Set(expandedCategories.value);
    nextExpanded.add(trimmed);
    expandedCategories.value = nextExpanded;
    await commit(entries.value, nextCategories);
  };

  const renameCategory: SavesManager["renameCategory"] = async (
    oldName,
    newName
  ) => {
    const trimmed = newName.trim();
    if (!trimmed || trimmed === oldName) return;
    if (!(await ensureLoaded())) return;
    if (!categories.value.some((c) => c.name === oldName)) return;
    if (categories.value.some((c) => c.name === trimmed)) {
      // Target name collides with an existing category — skip to keep names
      // unique (which the rest of the manager relies on for lookup).
      return;
    }
    const nextCategories = categories.value.map((c) =>
      c.name === oldName ? { ...c, name: trimmed } : c
    );
    const renamed = (names: string[]) =>
      names.includes(oldName)
        ? normalizeSaveCategories(
            names.map((n) => (n === oldName ? trimmed : n))
          )
        : names;
    const nextSaves = entries.value.map((save) => {
      const next = renamed(save.categories);
      return next === save.categories ? save : { ...save, categories: next };
    });
    const nextExpanded = new Set(expandedCategories.value);
    if (nextExpanded.delete(oldName)) {
      nextExpanded.add(trimmed);
    }
    expandedCategories.value = nextExpanded;
    await commit(
      nextSaves,
      nextCategories,
      refileUnrecognized(unrecognizedSaves, renamed)
    );
  };

  const deleteCategory: SavesManager["deleteCategory"] = async (name) => {
    if (name === DEFAULT_SAVE_CATEGORY) {
      // The default folder always exists as the landing spot for new saves;
      // treat deletion as a no-op rather than silently moving its contents
      // elsewhere.
      return;
    }
    if (!(await ensureLoaded())) return;
    if (!categories.value.some((c) => c.name === name)) return;
    const nextCategories = categories.value.filter((c) => c.name !== name);
    const nextSaves: SaveEntry[] = [];
    for (const save of entries.value) {
      if (!save.categories.includes(name)) {
        nextSaves.push(save);
        continue;
      }
      const remaining = save.categories.filter((n) => n !== name);
      if (remaining.length === 0) {
        // Sole membership was the deleted folder — drop the save.
        continue;
      }
      nextSaves.push({ ...save, categories: remaining });
    }
    // The delete confirmation only counts saves this version can show, so an
    // unrecognized one the user was never told about moves to the default
    // folder instead of going with this one.
    const nextUnrecognized = refileUnrecognized(unrecognizedSaves, (names) =>
      names.includes(name)
        ? normalizeSaveCategories(names.filter((n) => n !== name))
        : names
    );
    const nextExpanded = new Set(expandedCategories.value);
    nextExpanded.delete(name);
    expandedCategories.value = nextExpanded;
    await commit(nextSaves, nextCategories, nextUnrecognized);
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
      console.log("[saves]", entries.value);
    });
  }

  return {
    saves: passageSaves,
    playlistSaves,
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
    isPlaylistSaved,
    getPlaylistSave,
    addPlaylistSave,
    fileChaptersInCategory,
    checkPlaylistSave,
    isPlaylistSaveUnavailable,
    removeSave,
    removeSaveFromCategory,
    setSaveCategories,
    createCategory,
    renameCategory,
    deleteCategory,
  };
}
