import { v4 as uuid } from "uuid";
import {
  computed,
  effect,
  signal,
  untracked,
  type ReadonlySignal,
  type Signal,
} from "@preact/signals";
import type { LoginManager } from "../managers/LoginManager";
import type { CasualOSManager } from "./OsManager";
import type { DiscoverManager, DiscoverView } from "./DiscoverManager";
import type { ReaderTab, TabsManager } from "./TabsManager";
import type { TranslationBookChapter } from "./FreeUseBibleAPI";
import { catalogContainsPassage, isFallbackLanding } from "./bookChapters";
import {
  createFriendContentFreshness,
  SkippedFriendRead,
  type FriendReadLimiter,
  isFriendContentStale,
} from "./friendContentFreshness";
import { ALL_ANNOTATIONS_MARKER } from "./friendContentMarkers";
import {
  createRecordSyncManager,
  type CreateRecordSyncManagerOptions,
  type RecordSyncManager,
} from "./RecordSyncManager";
import {
  canonicalize,
  createIndexedDbRecordStore,
  LOCAL_OWNER,
  mergeServerWithLocal,
  pendingRow,
  type ListAllResult,
  type OfflineRecordStore,
  type ServerRecord,
  type StoredRecord,
  type SyncDomain,
} from "./OfflineRecordStore";
import {
  annotationSchema,
  BRANDING_ANNOTATION_MARKER,
  getAnnotationMarker,
  getAnnotationMarkers,
  type Annotation,
  type AnnotationData,
} from "./annotationSchema";

export {
  annotationSchema,
  BRANDING_ANNOTATION_MARKER,
  commentAnnotationSchema,
  getAnnotationMarker,
  getAnnotationMarkers,
  getAnnotationTranslationMarker,
  type Annotation,
  type AnnotationData,
  type CommentAnnotationData,
} from "./annotationSchema";

export interface AnnotationQuery {
  /** Markers to file a saved note under besides its chapter's. */
  markers?: string[];
  /**
   * The record to read/write against: either a bare record name or an
   * actual record key. Both `os.recordData`/`os.eraseData` and
   * `os.listDataByMarker` resolve this through the records server's
   * `recordKeyOrRecordName` handling, so a real key works for listing too,
   * not just for writes.
   */
  recordName?: string;
  group?: string;
}

/**
 * A Custom Branding as a place notes are kept: its content library record,
 * which holds the notes its team writes for everyone who views it.
 */
export interface AnnotationBranding {
  /** The branding's content library record. */
  recordName: string;
  /** Shown as the author of its notes. */
  name: string;
}

/**
 * Where a note is saved, and what to do as it opens and once it's closed:
 * for a new note, and for one opened to edit.
 */
export interface NewAnnotationOptions {
  /**
   * A Custom Branding's content library record to save the note in, rather
   * than with the user's own notes.
   */
  recordName?: string | null;
  /**
   * Runs once the note is saved or cancelled, after Discover has gone back
   * to where it was. Not run when something else replaces the draft.
   */
  onDone?: () => void;
  /**
   * Runs just before the draft opens. Not run when no draft opens: no chapter
   * is open, or the person keeps editing an unsaved note instead.
   */
  onStarted?: () => void;
  /**
   * For a new note: runs instead of opening a draft when there's no chapter
   * open to put it on, so the caller can tell the user.
   */
  onNoChapter?: () => void;
}

export interface AnnotationsManager {
  saveAnnotation: (
    annotation: Annotation,
    query?: AnnotationQuery
  ) => Promise<Annotation>;
  deleteAnnotation: (
    annotationId: string,
    query?: AnnotationQuery
  ) => Promise<void>;
  listAnnotationsForChapter: (
    bookId: string,
    chapterNumber: number,
    query?: AnnotationQuery
  ) => Promise<Annotation[]>;

  /**
   * Every annotation the user has, across the whole Bible, for the "Your
   * content" screen. Unsorted — callers order it themselves.
   *
   * Reads this device's copy first, so signed-out notes are included and a
   * signed-in user who is offline still gets what the device holds (with
   * `complete: false`). With a record override, reads only that record.
   * Only a record's owner may sweep it, so this can't read a friend's notes;
   * those are listed by `ALL_ANNOTATIONS_MARKER`.
   */
  listAllAnnotations: () => Promise<ListAllResult<Annotation>>;

  /**
   * Reactive view of one chapter's annotations, sorted the same way
   * `listAnnotationsForChapter` sorts: from the record override when one was
   * passed to `createAnnotationsManager`, otherwise from the signed-in
   * account's own record. Loads lazily on first access, keyed by the
   * effective record id + bookId/chapterNumber; empty (not loading) only
   * when there's no override and the user is signed out. Stays live-updated
   * by `saveEditingAnnotation`/`deleteAnnotationAndRefresh` below.
   */
  getAnnotationsForChapter: (
    bookId: string,
    chapterNumber: number
  ) => ReadonlySignal<Annotation[]>;

  /**
   * Reactive view of one chapter's annotations for a named account.
   *
   * Unlike {@link AnnotationsManager.getAnnotationsForChapter}, this view is
   * pinned to the account passed in and does not follow the signed-in user —
   * it's how a friend's annotations are read. Annotations are stored
   * world-readable (`publicRead:annotations/{bookId}/{chapterNumber}`), so
   * this works for any account and does not require being signed in.
   */
  getUserAnnotationsForChapter: (
    userId: string,
    bookId: string,
    chapterNumber: number
  ) => ReadonlySignal<Annotation[]>;

  /**
   * A chapter's notes as the signed-in user sees them: their own plus each
   * friend's (see {@link visibleChapterAnnotations}). Reading it during a
   * render or computed subscribes to all of them.
   */
  visibleAnnotationsForChapter: (
    bookId: string,
    chapterNumber: number
  ) => Annotation[];

  /**
   * The same notes as `visibleAnnotationsForChapter`, once every list they
   * come from has finished loading. Resolves to null when any of those lists
   * couldn't be read (offline, say), or while the friends list itself hasn't
   * loaded: a note missing from the result is then not known to be gone, only
   * unseen.
   */
  loadVisibleAnnotationsForChapter: (
    bookId: string,
    chapterNumber: number
  ) => Promise<Annotation[] | null>;

  /** The annotation currently being created/edited in the pane, or null. */
  editingAnnotation: Signal<Annotation | null>;

  /**
   * The Custom Branding record the open note is kept in, or null for the
   * user's own notes. Set for a branding's note being edited as well as a new
   * one being written for it.
   */
  readonly editingRecordName: ReadonlySignal<string | null>;

  /**
   * Changes where the new note being written is saved: a branding's record
   * from `brandings`, or null for the user's own notes. Ignored for a reply
   * or a note that's already saved, which stay where they are.
   */
  setEditingRecordName: (recordName: string | null) => void;

  /**
   * The Custom Brandings the signed-in user can write notes for: ones whose
   * team they're on that have a content library to keep notes in. Empty when
   * signed out.
   */
  readonly brandings: ReadonlySignal<readonly AnnotationBranding[]>;

  /** Whether the user can write, edit and delete notes in a branding's record. */
  canEditBrandingNotes: (recordName: string) => boolean;

  /**
   * The Custom Branding being viewed, when it has a content library whose
   * notes Discover shows; null otherwise.
   */
  readonly activeBranding: ReadonlySignal<AnnotationBranding | null>;

  /**
   * The viewed branding's notes on a chapter, sorted like a chapter's own;
   * empty when no branding with notes is being viewed. Readable by anyone,
   * signed in or not. Reading it during a render subscribes to it.
   */
  brandingAnnotationsForChapter: (
    bookId: string,
    chapterNumber: number
  ) => Annotation[];

  /** Read-only signal indicating whether a new annotation is currently being drafted. */
  readonly isDraftingNewAnnotation: ReadonlySignal<boolean>;

  /**
   * Starts creating a new annotation on the active tab's current chapter and
   * switches the pane to the create/edit view. Pre-fills the verse targeting
   * from the reader's current text selection when one exists for that
   * chapter. No-op (with a console warning) when signed out and login is
   * declined, or when there is no active chapter to attach to.
   *
   * Given a branding's `recordName`, the note is saved there rather than
   * with the user's own notes.
   */
  createNewAnnotation: (options?: NewAnnotationOptions) => Promise<void>;

  /**
   * Starts a reply to `parent` and switches the pane to the create/edit view.
   * The draft covers the same verses as `parent` and is saved wherever the
   * user's own notes go, not in the parent author's record. Replies are one
   * level deep: replying to a reply answers the note at the top of its
   * thread instead. Unlike `createNewAnnotation`, the draft ignores the
   * reader's selection and the active tab, so it stays on the parent's
   * verses while the user moves around. Offers a sign-in the same way
   * `createNewAnnotation` does, and is a no-op (with a console warning) when
   * there is still nowhere to save the reply. Unfolds the thread it answers,
   * so the reply is in view once the composer closes.
   */
  createReply: (parent: Annotation) => Promise<void>;

  /**
   * Ids of the notes whose replies are unfolded in the notes lists. Held here
   * rather than in the list, which is rebuilt every time the composer closes
   * and would otherwise fold every thread back up.
   */
  readonly openThreadIds: ReadonlySignal<ReadonlySet<string>>;

  /** Unfolds or folds the replies under the note `threadId`. */
  setThreadOpen: (threadId: string, open: boolean) => void;

  /**
   * Opens an existing annotation for editing: sets `editingAnnotation` to a
   * copy of it and switches to the create/edit view. A branding's note is
   * opened with its `recordName`, so it's saved back there.
   */
  editAnnotation: (
    annotation: Annotation,
    options?: NewAnnotationOptions
  ) => void;

  /**
   * Persists `editingAnnotation` (upsert), updates the chapter cache, and
   * clears the draft. Returns Discover to the view that was open before the
   * editor: closed when the note was started from the reader, the notes list
   * when it was opened from there, or the playlist player if one was
   * playing. Leaves Discover alone if it has already moved away from the
   * editor. No-op when nothing is being edited. Rethrows on save failure,
   * leaving `editingAnnotation` intact so the caller doesn't lose the draft.
   */
  saveEditingAnnotation: () => Promise<void>;

  /**
   * Discards the current edit and returns Discover to the same view
   * `saveEditingAnnotation` would. When the editor reports unsaved text,
   * asks before discarding (see {@link runAfterLeavingAnnotationEditor}).
   */
  cancelEditingAnnotation: () => void;

  /**
   * Registers how the open annotation form reports unsaved text. The form
   * passes a checker on mount and `null` on unmount. Used by
   * {@link isAnnotationEditorDirty} and {@link runAfterLeavingAnnotationEditor}.
   */
  setAnnotationEditorDirtyCheck: (check: (() => boolean) | null) => void;

  /**
   * True when the annotation editor is open and its dirty checker says the
   * text differs from when editing started. False when nothing is being
   * edited, the form isn't mounted yet, or the checker says clean.
   */
  isAnnotationEditorDirty: () => boolean;

  /**
   * Runs `action` once Discover is no longer on the annotation editor.
   * - Editor not open: runs `action` immediately.
   * - Editor open and clean (empty new note / unchanged existing note):
   *   discards the draft and runs `action`.
   * - Editor open and dirty: asks whether to discard; only on confirm does
   *   it leave and run `action`. Keep-editing leaves the draft alone and
   *   does not run `action`.
   *
   * Prefer this over assigning `discover.view` directly whenever leaving
   * the editor might throw away typed text.
   */
  runAfterLeavingAnnotationEditor: (action: () => void) => void;

  /**
   * Deletes an annotation, updates the chapter cache, and clears the editing
   * draft if it was the one being edited. A branding's note is deleted from
   * its `recordName`. Rethrows on failure.
   */
  deleteAnnotationAndRefresh: (
    annotation: Annotation,
    options?: { recordName?: string | null }
  ) => Promise<void>;

  /**
   * Saves an annotation (upsert) and updates the chapter cache, so it shows
   * up on screen without a reload. Unlike `saveEditingAnnotation`, it leaves
   * the editing draft and the Discover view alone. Rethrows on failure.
   */
  saveAnnotationAndRefresh: (annotation: Annotation) => Promise<Annotation>;

  /**
   * True when a `recordOverride` was passed to `createAnnotationsManager`,
   * so annotations are being read/written against that record instead of
   * the signed-in account's own. The UI uses this to show a banner letting
   * the visitor know where their notes are actually being saved.
   */
  hasRecordOverride: boolean;

  /**
   * Pushes locally-recorded changes to the server and surfaces conflicts.
   *
   * Exposed so the UI can show how much is still waiting to sync and prompt for
   * a decision when a note changed in two places at once.
   */
  sync: RecordSyncManager<Annotation>;

  /**
   * Why a note saved right now would stay on this device instead of reaching
   * the account, or null when it would reach it. Always null under a record
   * override and without a local store, since neither keeps notes on the
   * device.
   */
  localSaveReason: ReadonlySignal<LocalSaveReason | null>;

  /** How many of a chapter's notes are still waiting to reach the server. */
  pendingCountForChapter(bookId: string, chapterNumber: number): number;
}

export type LocalSaveReason = "signed-out" | "offline" | "signed-out-offline";

/** The collection a chapter's annotations are grouped under in the local store. */
export function annotationCollection(
  bookId: string,
  chapterNumber: number
): string {
  return `${bookId}/${chapterNumber}`;
}

/**
 * A stable fingerprint of an annotation's content, excluding `updatedAtMs`.
 * Used to answer "is the server's copy still the one I edited?" for records
 * written before timestamps existed.
 */
export function annotationFingerprint(annotation: Annotation): string {
  const { updatedAtMs: _updatedAtMs, ...data } = annotation.data;
  return canonicalize({ ...annotation, data });
}

function annotationUpdatedAtMs(annotation: Annotation): number | null {
  return typeof annotation.data.updatedAtMs === "number"
    ? annotation.data.updatedAtMs
    : null;
}

export const annotationSyncDomain: SyncDomain<Annotation> = {
  dbName: "seed-bible-annotations",
  parse: (value) => {
    const parsed = annotationSchema.safeParse(value);
    return parsed.success ? parsed.data : null;
  },
  // Timestamps when both sides have one; content otherwise, because records
  // written through the raw save path may carry no timestamp at all.
  sameVersion: (a, b) => {
    const ta = annotationUpdatedAtMs(a);
    const tb = annotationUpdatedAtMs(b);
    return ta !== null && tb !== null
      ? ta === tb
      : annotationFingerprint(a) === annotationFingerprint(b);
  },
  collection: (_address, a) => annotationCollection(a.bookId, a.chapterNumber),
  // Only the user's own notes sync, so every one gets the marker that lists
  // them all together.
  marker: (_address, a) => [...getAnnotationMarkers(a), ALL_ANNOTATIONS_MARKER],
  duplicate: (a) => {
    const copy: Annotation = { ...a, id: `annotation_${uuid()}` };
    return { address: copy.id, payload: copy };
  },
};

/**
 * Resolves the verse numbers an annotation targets: `verseNumbers` when
 * present (the exact, possibly non-contiguous selection), else expanded from
 * `verseNumber`/`endVerseNumber` for annotations saved before that field
 * existed, else empty for a whole-chapter annotation.
 */
export function annotationVerseNumbers(
  annotation: Pick<
    Annotation,
    "verseNumber" | "endVerseNumber" | "verseNumbers"
  >
): number[] {
  if (annotation.verseNumbers && annotation.verseNumbers.length > 0) {
    return annotation.verseNumbers;
  }
  if (annotation.verseNumber == null) {
    return [];
  }
  const end = annotation.endVerseNumber ?? annotation.verseNumber;
  const numbers: number[] = [];
  for (let n = annotation.verseNumber; n <= end; n++) {
    numbers.push(n);
  }
  return numbers;
}

/**
 * Formats verse numbers into a compact label, grouping consecutive runs:
 * `[3, 4, 5]` -> `"3-5"`, `[3, 4, 5, 7]` -> `"3-5,7"`, `[7]` -> `"7"`.
 */
/**
 * Finds the chapter data for an annotation's book/chapter, searching every
 * open tab's currently loaded chapter. Returns null if the annotated chapter
 * isn't loaded in any open tab (e.g. editing a note for a chapter the user
 * has since navigated away from).
 */
export function findAnnotationChapterData(
  annotation: Pick<Annotation, "bookId" | "chapterNumber"> &
    Partial<Pick<Annotation, "translationId">>,
  tabs: TabsManager
): TranslationBookChapter | null {
  const chapters = tabs.tabs.value
    .map((tab) => tab.readingState.chapterData.value)
    .filter(
      (c): c is TranslationBookChapter =>
        c?.book.id === annotation.bookId &&
        c?.chapter.number === annotation.chapterNumber
    );
  // The note's own translation when a tab has it open, so the quoted wording
  // is the one the note was written about.
  const { translationId } = annotation;
  const own = translationId
    ? chapters.find((c) => c.translation.id === translationId)
    : undefined;
  return own ?? chapters[0] ?? null;
}

/**
 * True when any comment in the list was written by someone other than the
 * current user. Used to decide whether author avatars need the animal+color
 * combo so people can tell each other apart.
 */
export function annotationListHasOtherAuthors(
  annotations: readonly Annotation[],
  selfUserId: string | null | undefined
): boolean {
  for (const annotation of annotations) {
    if (annotation.data.type !== "comment") {
      continue;
    }
    const authorId = annotation.data.userId;
    if (authorId && authorId !== selfUserId) {
      return true;
    }
  }
  return false;
}

export function formatAnnotationVerseNumbers(verseNumbers: number[]): string {
  const sorted = Array.from(new Set(verseNumbers)).sort((a, b) => a - b);
  const groups: string[] = [];
  let start = sorted[0];
  let end = sorted[0];
  for (let i = 1; i <= sorted.length; i++) {
    const n = sorted[i];
    if (n !== undefined && end !== undefined && n === end + 1) {
      end = n;
      continue;
    }
    if (start !== undefined && end !== undefined) {
      groups.push(start === end ? `${start}` : `${start}-${end}`);
    }
    start = n;
    end = n;
  }
  return groups.join(",");
}

export interface AnnotationGroup {
  /** Lowest verse number targeted by every annotation in this group, or `null` for a whole-chapter group. */
  startVerseNumber: number | null;
  /** Highest verse number targeted by every annotation in this group, or `null` for a whole-chapter group. */
  endVerseNumber: number | null;
  annotations: Annotation[];
}

function annotationVerseRangeKey(annotation: Annotation): string {
  const verseNumbers = annotationVerseNumbers(annotation);
  if (verseNumbers.length === 0) {
    return "chapter";
  }
  return [...verseNumbers].sort((a, b) => a - b).join(",");
}

/**
 * Groups annotations that target the exact same set of verses (a
 * whole-chapter annotation only groups with other whole-chapter
 * annotations; two annotations that merely share the same start and end
 * verse but differ in between - e.g. `[3, 5]` vs. `[3, 4, 5]` - land in
 * separate groups), sorts within each group oldest-first by `createdAtMs`
 * (a comment thread reads top-to-bottom in the order it was written; ties
 * or missing timestamps keep their incoming relative order), and sorts the
 * groups themselves with whole-chapter groups first, then ascending by
 * start verse, then by end verse.
 */
export function groupAnnotationsByVerseRange(
  annotations: Annotation[]
): AnnotationGroup[] {
  const groups = new Map<string, AnnotationGroup>();

  for (const annotation of annotations) {
    const key = annotationVerseRangeKey(annotation);
    let group = groups.get(key);
    if (!group) {
      const verseNumbers = annotationVerseNumbers(annotation);
      group = {
        startVerseNumber:
          verseNumbers.length > 0 ? Math.min(...verseNumbers) : null,
        endVerseNumber:
          verseNumbers.length > 0 ? Math.max(...verseNumbers) : null,
        annotations: [],
      };
      groups.set(key, group);
    }
    group.annotations.push(annotation);
  }

  for (const group of groups.values()) {
    group.annotations.sort((a, b) => {
      const aTime = a.data.createdAtMs;
      const bTime = b.data.createdAtMs;
      if (typeof aTime === "number" && typeof bTime === "number") {
        return aTime - bTime;
      }
      return 0;
    });
  }

  return Array.from(groups.values()).sort((a, b) => {
    if (a.startVerseNumber == null) {
      return b.startVerseNumber == null ? 0 : -1;
    }
    if (b.startVerseNumber == null) {
      return 1;
    }
    if (a.startVerseNumber !== b.startVerseNumber) {
      return a.startVerseNumber - b.startVerseNumber;
    }
    return (a.endVerseNumber ?? 0) - (b.endVerseNumber ?? 0);
  });
}

interface VerseTargeting {
  verseNumber: number | null;
  endVerseNumber: number | null;
  verseNumbers: number[] | null;
}

/**
 * Derives verse targeting from a tab's current text selection, restricted to
 * the given book/chapter (mirrors how `BibleReaderToolbar` reads
 * `selectedVerses` for highlighting). Empty/non-matching selection means
 * "whole chapter".
 */
function deriveVerseTargeting(
  readingState: ReaderTab["readingState"],
  bookId: string,
  chapterNumber: number
): VerseTargeting {
  const selectedVerseNumbers = Array.from(
    new Set(
      readingState.selectedVerses.value
        .filter((v) => v.bookId === bookId && v.chapterNumber === chapterNumber)
        .map((v) => v.verse.number)
    )
  ).sort((a, b) => a - b);

  if (selectedVerseNumbers.length === 0) {
    return { verseNumber: null, endVerseNumber: null, verseNumbers: null };
  }

  const verseNumber = selectedVerseNumbers[0]!;
  const maxVerseNumber = selectedVerseNumbers[selectedVerseNumbers.length - 1]!;
  return {
    verseNumber,
    endVerseNumber: maxVerseNumber !== verseNumber ? maxVerseNumber : null,
    verseNumbers: selectedVerseNumbers,
  };
}

function verseNumbersEqual(a: number[] | null, b: number[] | null): boolean {
  if (a == null || b == null) {
    return a == null && b == null;
  }
  return a.length === b.length && a.every((n, i) => n === b[i]);
}

/**
 * The notes in a listing of someone's record. Anything else stored there
 * (highlights, bookmarks, playlists) fails the schema and is skipped.
 */
export function annotationsOf(
  items: readonly { data: unknown }[]
): Annotation[] {
  const annotations: Annotation[] = [];
  for (const item of items) {
    const parsed = annotationSchema.safeParse(item.data);
    if (parsed.success) {
      annotations.push(parsed.data);
    }
  }
  return annotations;
}

export function sortAnnotations(annotations: Annotation[]): Annotation[] {
  return [...annotations].sort((a, b) => {
    if (typeof a.order === "number") {
      if (typeof b.order === "number") {
        return a.order - b.order;
      }
      return -1;
    }

    if (typeof b.order === "number") {
      return 1;
    }

    return a.id < b.id ? -1 : 1;
  });
}

/**
 * A chapter's notes as the signed-in user sees them: their own plus each
 * friend's. Reading this during a render subscribes to every one of those
 * lists, so the caller updates as friends' notes arrive.
 *
 * A reply stays in even when the note it answers isn't here (deleted, or by
 * someone who isn't the user's friend); see `buildThreads`.
 */
export function visibleChapterAnnotations(
  annotations: Pick<
    AnnotationsManager,
    "getAnnotationsForChapter" | "getUserAnnotationsForChapter"
  >,
  friendIds: readonly string[],
  bookId: string,
  chapterNumber: number
): Annotation[] {
  const all = [
    ...annotations.getAnnotationsForChapter(bookId, chapterNumber).value,
    ...friendIds.flatMap(
      (userId) =>
        annotations.getUserAnnotationsForChapter(userId, bookId, chapterNumber)
          .value
    ),
  ];
  return sortAnnotations(all);
}

type AnnotationsEntry = {
  /**
   * Effective record id these annotations belong to: the override, the
   * signed-in account, or the signed-out bucket.
   */
  recordId: string;
  /** The chapter these annotations belong to, so a retry knows what to reload. */
  bookId: string;
  chapterNumber: number;
  /** Latest known annotations for this record + chapter. */
  data: Signal<Annotation[]>;
  /** True once a load or a mutation has put real annotations in `data`. */
  settled: boolean;
  /**
   * True when the last load failed.
   *
   * Kept separate from `settled` so a failure is not mistaken for "this chapter
   * has no annotations" — but it still stops the load being retried, because
   * reads happen inside a `computed` and retrying on every read would spin.
   * Cleared when the connection returns, which is the point at which a retry
   * could actually succeed.
   */
  loadFailed: boolean;
  /** In-flight load, shared by concurrent readers. */
  load: Promise<void> | null;
  /**
   * True when this entry was requested for a named account (via
   * `getUserAnnotationsForChapter`) rather than for whoever is signed in.
   *
   * The account-switch sweep drops every entry that isn't the signed-in
   * account's, which is what stops one account's annotations being served to
   * the next. Entries for a friend are never "the signed-in
   * account's", so without this flag every sign-in would evict them and
   * force a re-read.
   */
  explicit: boolean;
  /**
   * Whether the last read, finished or failed, was as a friend's (straight
   * from the server) or as the signed-in user's own (through the local mirror
   * and sync). An explicit entry survives a change of account, so the change
   * can turn it from one into the other; it's then read again the right way.
   * Set when a read starts, so a failed read still records it.
   */
  readAsFriend: boolean;
  /** When the last successful read finished, for re-reading a friend's notes. */
  loadedAtMs: number | null;
};

function entryKey(recordId: string, address: string): string {
  return `${recordId} ${address}`;
}

export interface CreateAnnotationsManagerOptions {
  /**
   * Where changes are recorded before they reach the server.
   *
   * Defaults to IndexedDB. Pass an explicit store to inject a fake in tests, or
   * null to switch offline support off — which is also what happens on its own
   * during SSR and wherever the browser blocks storage, since the IndexedDB
   * factory returns null there.
   */
  store?: OfflineRecordStore<Annotation> | null;
  /** See {@link CreateRecordSyncManagerOptions.confirmAdoption}. */
  confirmAdoption?: CreateRecordSyncManagerOptions<Annotation>["confirmAdoption"];
  /**
   * The signed-in user's friends, whose notes
   * `visibleAnnotationsForChapter` includes. Omitted means only the user's
   * own.
   */
  friendIds?: ReadonlySignal<readonly string[]>;
  /**
   * Whether `friendIds` has been read for the signed-in account. Until it
   * has, an empty list means "not known yet" rather than "no friends".
   * Omitted means the list is always taken as read.
   */
  friendsLoaded?: ReadonlySignal<boolean>;
  /**
   * Limits how many friends' chapters are read at once. Shared with the other
   * managers that read friends' content, so one limit covers them all.
   * Omitted means a limit of this manager's own.
   */
  friendReads?: FriendReadLimiter;
  /**
   * Opens the "Discard your note?" prompt when
   * {@link AnnotationsManager.runAfterLeavingAnnotationEditor} would leave
   * with unsaved text. Production wires this to the unsaved-annotation
   * modal; tests inject a stub (or omit it to discard without asking).
   */
  confirmDiscardUnsavedAnnotation?: (onDiscard: () => void) => void;
  /**
   * Runs whenever the annotation editor is cleared (save, discard, or
   * delete). Used to dismiss a still-open "Discard your note?" prompt so
   * it can't act on an editor that's already gone.
   */
  onAnnotationEditorClosed?: () => void;
  /** See {@link AnnotationsManager.brandings}. Omitted means none. */
  brandings?: ReadonlySignal<readonly AnnotationBranding[]>;
  /**
   * Asks for `brandings` to be read, when a new note is started. They're only
   * read on demand, so the list may not have been needed yet.
   */
  loadBrandings?: () => void;
  /** See {@link AnnotationsManager.activeBranding}. Omitted means none. */
  activeBranding?: ReadonlySignal<AnnotationBranding | null>;
}

/**
 * The note a reply answers, and its author: the reply it answered when it
 * answered one, otherwise the note that started its thread. Null for a note
 * that isn't a reply.
 */
export function answeredNote(
  data: AnnotationData
): { id: string; userId: string | null | undefined } | null {
  if (data.replyToReply) {
    return { id: data.replyToReply, userId: data.replyToReplyUserId };
  }
  if (data.replyTo) {
    return { id: data.replyTo, userId: data.replyToUserId };
  }
  return null;
}

/** A note plus the replies written to it, oldest first. */
export interface AnnotationReplyThread {
  annotation: Annotation;
  replies: Annotation[];
}

/**
 * Splits a verse-range group into threads: each note that isn't a reply,
 * with the replies to it hung underneath. Keeps the group's order for both
 * notes and replies. A reply whose note isn't in the group (deleted, or by
 * someone who isn't the user's friend) stands as a thread of its own, so
 * deleting a note doesn't take everyone's replies to it out of view.
 */
export function buildThreads(group: AnnotationGroup): AnnotationReplyThread[] {
  const noteIds = new Set(
    group.annotations.filter((a) => !a.data.replyTo).map((a) => a.id)
  );
  const hasNote = (a: Annotation) =>
    !!a.data.replyTo && noteIds.has(a.data.replyTo);
  const threads = new Map<string, AnnotationReplyThread>();
  for (const annotation of group.annotations) {
    if (!hasNote(annotation) && !threads.has(annotation.id)) {
      threads.set(annotation.id, { annotation, replies: [] });
    }
  }
  for (const reply of group.annotations) {
    if (hasNote(reply)) {
      threads.get(reply.data.replyTo!)?.replies.push(reply);
    }
  }
  return Array.from(threads.values());
}

/**
 * Creates a new AnnotationsManager instance.
 * @param recordOverride The name of the record or record key to use for annotations, overriding the default behavior of using the signed-in user's ID.
 */
export function createAnnotationsManager(
  os: CasualOSManager,
  login: LoginManager,
  tabs: TabsManager,
  discover: DiscoverManager,
  recordOverride?: string,
  options: CreateAnnotationsManagerOptions = {}
): AnnotationsManager {
  const store =
    options.store === undefined
      ? createIndexedDbRecordStore<Annotation>(annotationSyncDomain.dbName)
      : options.store;
  /**
   * The record a query targets, or null when only the local store can answer.
   *
   * Deliberately does not prompt for login. Prompting mid-save would be wrong
   * offline (the request cannot succeed) and wrong for a signed-out draft (there
   * is a local bucket to write to instead). The only prompt lives in
   * `createNewAnnotation`, for when there is no local store to fall back on.
   *
   * `recordOverride` wins over the signed-in account whenever the query
   * itself doesn't name a record, since it means every annotation for this
   * manager instance should be read from and written to that record.
   */
  const resolveRecordName = (recordName?: string): string | null =>
    recordName ?? recordOverride ?? login.userId.value ?? null;

  /**
   * The bucket local rows belong to: the signed-in account, or the signed-out
   * one. Never null, so a note can always be written somewhere.
   */
  const localOwner = (): string => login.userId.value ?? LOCAL_OWNER;

  /**
   * True when a query targets somebody else's record or a different group,
   * or when this manager instance itself was created with a `recordOverride`
   * — annotations then always belong to that record, never to the local
   * offline queue.
   */
  const isForeignQuery = (query?: AnnotationQuery): boolean =>
    Boolean(query?.recordName || query?.group || recordOverride);

  const saveToServer = async (
    recordName: string,
    parsed: Annotation,
    query?: AnnotationQuery
  ): Promise<void> => {
    const markers = [
      ...getAnnotationMarkers(parsed, query?.group),
      ...(query?.markers ?? []),
    ];
    // A team record's notes don't get the whole-Bible marker: it is for
    // listing a person's own notes.
    const ownNote =
      !isForeignQuery(query) && recordName === login.userId.peek();
    const result = await os.recordData(recordName, parsed.id, parsed, {
      marker: ownNote ? [...markers, ALL_ANNOTATIONS_MARKER] : markers,
    });

    if (!result.success) {
      console.error("Error saving annotation:", result);
      throw new Error(`Error saving annotation: ${result.errorCode}`);
    }
  };

  /**
   * The record a direct write targets, for a note that has no local row: one
   * belonging to another account, or a device whose local store can't hold it.
   */
  const directRecordName = (query?: AnnotationQuery): string => {
    const recordName = resolveRecordName(query?.recordName);
    if (!recordName) {
      throw new Error(
        "Unable to resolve annotation record. User is not authenticated."
      );
    }
    return recordName;
  };

  const saveDirectToServer = async (
    parsed: Annotation,
    query?: AnnotationQuery
  ): Promise<Annotation> => {
    await saveToServer(directRecordName(query), parsed, query);
    return parsed;
  };

  const eraseDirectlyOnServer = async (
    annotationId: string,
    query?: AnnotationQuery
  ): Promise<void> => {
    const result = await os.eraseData(directRecordName(query), annotationId);
    if (!result.success) {
      console.error("Error deleting annotation:", result);
      throw new Error(`Error deleting annotation: ${result.errorCode}`);
    }
  };

  const saveAnnotation = async (
    annotation: Annotation,
    query?: AnnotationQuery
  ): Promise<Annotation> => {
    const now = Date.now();
    // Stamped here rather than only in `saveEditingAnnotation` so every path
    // that persists an annotation gets timestamps — the sync engine's conflict
    // check has nothing to compare without them.
    const parsed = annotationSchema.parse({
      ...annotation,
      data: {
        ...annotation.data,
        createdAtMs: annotation.data.createdAtMs ?? now,
        updatedAtMs: now,
      },
    });

    // Writing into somebody else's record is a direct operation with no local
    // mirror: it isn't this device's note to queue.
    if (isForeignQuery(query) || !store) {
      return saveDirectToServer(parsed, query);
    }

    const owner = localOwner();
    try {
      const existing = await store.get(owner, parsed.id);
      await store.put(
        pendingRow({
          owner,
          address: parsed.id,
          collection: annotationCollection(parsed.bookId, parsed.chapterNumber),
          payload: parsed,
          base: existing?.base ?? null,
          updatedAtMs: now,
        })
      );
    } catch (error) {
      // The local database can become unusable for the rest of this tab's life
      // — another tab upgrading it closes this connection and every reopen at
      // the old version is rejected. Failing every save until the user reloads
      // is worse than giving up the queue and writing straight to the server.
      console.warn("Failed to record an annotation locally.", error);
      return saveDirectToServer(parsed, query);
    }

    // Resolves once the local write lands, so the composer closes cleanly with
    // no connection instead of reporting a failure the user can do nothing
    // about. The push is the sync engine's job from here.
    sync?.notifyLocalChange();
    return parsed;
  };

  const deleteAnnotation = async (
    annotationId: string,
    query?: AnnotationQuery
  ): Promise<void> => {
    if (isForeignQuery(query) || !store) {
      await eraseDirectlyOnServer(annotationId, query);
      return;
    }

    const owner = localOwner();
    try {
      const existing = await store.get(owner, annotationId);

      // Never reached the server, so there is nothing to tombstone — including
      // the create-then-delete-while-offline case, which now costs no requests
      // at all.
      if (existing && existing.base === null) {
        await store.delete(owner, annotationId);
        sync?.notifyLocalChange();
        return;
      }

      await store.put(
        pendingRow({
          owner,
          address: annotationId,
          collection: existing?.collection ?? "",
          payload: null,
          base: existing?.base ?? null,
        })
      );
    } catch (error) {
      // See `saveAnnotation`: a dead local database must not stop a deletion
      // the server can carry out perfectly well.
      console.warn("Failed to record an annotation deletion locally.", error);
      await eraseDirectlyOnServer(annotationId, query);
      return;
    }

    sync?.notifyLocalChange();
  };

  /** Reads every annotation a chapter's marker holds, following pagination. */
  const listFromServer = async (
    recordName: string,
    bookId: string,
    chapterNumber: number,
    query?: AnnotationQuery,
    onPage?: () => void
  ): Promise<Annotation[]> => {
    const marker = getAnnotationMarker(bookId, chapterNumber, query?.group);

    const annotations: Annotation[] = [];
    // Counted apart from `annotations`, which leaves out invalid records.
    let listed = 0;
    let lastAddress: string | undefined;

    while (true) {
      const page = await os.listDataByMarker(recordName, marker, lastAddress);

      if (!page.success) {
        console.error("Error listing annotations:", page);
        throw new Error(`Error listing annotations: ${page.errorCode}`);
      }
      onPage?.();

      if (page.items.length === 0) {
        break;
      }

      for (const item of page.items) {
        const parsed = annotationSchema.safeParse(item.data);
        if (!parsed.success) {
          console.warn("Skipping invalid annotation record:", parsed.error);
          continue;
        }
        annotations.push(parsed.data);
      }

      // Saves asking for the empty page that would otherwise end the loop.
      listed += page.items.length;
      if (listed >= page.totalCount) {
        break;
      }

      lastAddress = page.items[page.items.length - 1]?.address;
    }

    return sortAnnotations(annotations);
  };

  /**
   * Every annotation the user has, across the whole Bible.
   *
   * Sweeps the record rather than listing by `ALL_ANNOTATIONS_MARKER`, so
   * notes saved before that marker existed are found too. Only the items that
   * parse as an annotation are kept; anything else stored there (highlights,
   * bookmarks, playlists) fails the schema and is skipped.
   *
   * The device's rows come first and the server's list is folded over them
   * (see `mergeServerWithLocal`), so a signed-out user sees the notes this
   * device holds, and a signed-in user who can't reach the server sees them
   * too instead of an error. A record override isn't this device's notes, so
   * it reads that record alone, as before.
   */
  const listAllAnnotations = async (): Promise<ListAllResult<Annotation>> => {
    if (recordOverride) {
      return {
        items: await listAllAnnotationsForUser(recordOverride),
        complete: true,
      };
    }

    const userId = login.userId.peek();
    if (!store) {
      return {
        items: userId ? await listAllAnnotationsForUser(userId) : [],
        complete: true,
      };
    }

    if (!userId) {
      const local = await store.listForOwner(LOCAL_OWNER);
      return {
        items: mergeServerWithLocal(null, local).map((r) => r.payload),
        complete: true,
      };
    }

    // A dead local database (see `saveAnnotation`) shouldn't hide the
    // account's notes when the server can still list them.
    let localError: unknown = null;
    const local = await store.listForOwner(userId).catch((error: unknown) => {
      localError = error;
      return [];
    });

    let server: ServerRecord<Annotation>[] | null = null;
    if (sync.isOnline.peek()) {
      try {
        server = (await listAllAnnotationsForUser(userId)).map((a) => ({
          address: a.id,
          payload: a,
        }));
      } catch (error) {
        console.warn("Failed to list annotations from the server.", error);
      }
    }
    if (localError) {
      if (!server) {
        throw localError;
      }
      console.warn(
        "Failed to read annotations stored on this device.",
        localError
      );
    }
    return {
      items: mergeServerWithLocal(server, local).map((r) => r.payload),
      complete: server !== null,
    };
  };

  const listAllAnnotationsForUser = async (
    userId: string
  ): Promise<Annotation[]> => {
    const result = await os.listAllData(userId);
    return annotationsOf(result.items);
  };

  /** The annotations a chapter's local rows represent, tombstones removed. */
  const readLocalChapter = async (
    owner: string,
    bookId: string,
    chapterNumber: number
  ): Promise<Annotation[]> => {
    if (!store) {
      return [];
    }
    const rows = await store.listForCollection(
      owner,
      annotationCollection(bookId, chapterNumber)
    );
    return sortAnnotations(
      rows
        .filter(
          (row): row is StoredRecord<Annotation> & { payload: Annotation } =>
            Boolean(!row.deleted && row.payload)
        )
        .map((row) => row.payload)
    );
  };

  /** Whether the local mirror holds a complete list for a chapter. */
  const hasLocalChapter = async (
    owner: string,
    bookId: string,
    chapterNumber: number
  ): Promise<boolean> => {
    if (!store) {
      return false;
    }
    return (
      (await store.getListed(
        owner,
        annotationCollection(bookId, chapterNumber)
      )) !== null
    );
  };

  /**
   * Loads a chapter's annotations for one specific account, refreshing the
   * mirror from the server when there's a connection.
   *
   * Pinned to an `owner` rather than reading `login.userId` itself, so a load
   * that started under one account can never fold its results into another's
   * rows if the user signs out mid-request.
   */
  const loadChapterForOwner = async (
    owner: string,
    bookId: string,
    chapterNumber: number
  ): Promise<Annotation[]> => {
    // Signed out with nowhere to store anything locally: there are no
    // annotations to show, and `LOCAL_OWNER` is not a record name to ask about.
    if (!store && owner === LOCAL_OWNER) {
      return [];
    }
    if (!store) {
      return listFromServer(owner, bookId, chapterNumber);
    }

    // Signed-out drafts have no server side, and offline there's nothing to ask.
    const canReachServer =
      owner !== LOCAL_OWNER && sync?.isOnline.value !== false;

    if (canReachServer) {
      try {
        const fromServer = await listFromServer(owner, bookId, chapterNumber);
        await store.reconcileCollection(
          owner,
          annotationCollection(bookId, chapterNumber),
          fromServer.map((a) => ({ address: a.id, payload: a })),
          Date.now(),
          annotationSyncDomain
        );
      } catch (error) {
        // Couldn't refresh. The mirror still holds whatever we last knew, which
        // is strictly better than reporting the chapter as empty.
        console.warn("Failed to refresh annotations from the server.", error);
      }
    }

    return readLocalChapter(owner, bookId, chapterNumber);
  };

  const listAnnotationsForChapter = async (
    bookId: string,
    chapterNumber: number,
    query?: AnnotationQuery
  ): Promise<Annotation[]> => {
    if (isForeignQuery(query) || !store) {
      const recordName = resolveRecordName(query?.recordName);
      if (!recordName) {
        throw new Error(
          "Unable to resolve annotation record. User is not authenticated."
        );
      }
      return listFromServer(recordName, bookId, chapterNumber, query);
    }

    return loadChapterForOwner(localOwner(), bookId, chapterNumber);
  };

  // --- Reactive per-chapter cache, mirroring HighlightsManager's pattern ---

  function annotationsCacheAddress(
    bookId: string,
    chapterNumber: number
  ): string {
    return `annotations:${bookId}/${chapterNumber}`;
  }

  function upsertAnnotation(
    list: Annotation[],
    next: Annotation
  ): Annotation[] {
    const exists = list.some((a) => a.id === next.id);
    const merged = exists
      ? list.map((a) => (a.id === next.id ? next : a))
      : [...list, next];
    return sortAnnotations(merged);
  }

  function removeAnnotationById(list: Annotation[], id: string): Annotation[] {
    return list.filter((a) => a.id !== id);
  }

  // Cached annotations, keyed by account + chapter address.
  const entries = new Map<string, AnnotationsEntry>();
  const friendFreshness = createFriendContentFreshness(options.friendReads);
  // Identity-stable per-chapter views handed to callers, keyed by address.
  const views = new Map<string, ReadonlySignal<Annotation[]>>();
  // Per-account views handed to callers that named an account explicitly,
  // keyed by account + address. Same no-pruning rule as `views`.
  const userViews = new Map<string, ReadonlySignal<Annotation[]>>();

  const getOrCreateEntry = (
    recordId: string,
    bookId: string,
    chapterNumber: number,
    explicit = false
  ): AnnotationsEntry => {
    const key = entryKey(
      recordId,
      annotationsCacheAddress(bookId, chapterNumber)
    );
    let entry = entries.get(key);
    if (!entry) {
      const created: AnnotationsEntry = {
        recordId,
        bookId,
        chapterNumber,
        data: friendFreshness.trackedSignal<Annotation[]>([], () =>
          refreshFriendEntry(created)
        ),
        settled: false,
        loadFailed: false,
        load: null,
        explicit,
        readAsFriend: false,
        loadedAtMs: null,
      };
      entry = created;
      entries.set(key, entry);
    } else if (explicit) {
      // The signed-in user can also be read through the explicit path (a
      // caller passing their own id). Once that happens the entry has to
      // survive the sweep like any other explicit entry.
      entry.explicit = true;
    }
    return entry;
  };

  /** Whether an entry holds another account's notes (a friend's). */
  const isFriendEntry = (entry: AnnotationsEntry): boolean =>
    entry.explicit && entry.recordId !== untracked(effectiveRecordId);

  const loadEntry = async (
    recordId: string,
    bookId: string,
    chapterNumber: number,
    entry: AnnotationsEntry
  ): Promise<void> => {
    try {
      // A record override always reads straight from that record — it has no
      // local mirror to fall back on. Otherwise `loadChapterForOwner` covers
      // both the signed-in account and the signed-out local bucket.
      // Another account's annotations (a friend's) are read
      // straight from the server too: the local mirror only holds the
      // signed-in account's own rows for the sync engine.
      const isOtherAccount = isFriendEntry(entry);
      entry.readAsFriend = isOtherAccount;
      const serverOnly = recordOverride ?? (isOtherAccount ? recordId : null);
      const loaded = !serverOnly
        ? await loadChapterForOwner(recordId, bookId, chapterNumber)
        : isOtherAccount
          ? await friendFreshness.read(entry.data, (progress) =>
              listFromServer(
                serverOnly,
                bookId,
                chapterNumber,
                undefined,
                progress
              )
            )
          : await listFromServer(serverOnly, bookId, chapterNumber);
      // A mutation that settled the entry while this request was in the air
      // holds newer annotations than this response does.
      if (entry.settled) {
        return;
      }
      entry.data.value = loaded;
      entry.loadedAtMs = Date.now();
      entry.loadFailed = false;
      // Only authoritative once we know the list is complete: either the server
      // answered, or the mirror has a record of having listed this chapter
      // before. Settling on a guess is what used to make an offline visit stick
      // as "you have no annotations" for the rest of the page's life.
      entry.settled =
        loaded.length > 0 ||
        isOtherAccount ||
        (!recordOverride &&
          (await hasLocalChapter(recordId, bookId, chapterNumber)));
      entry.loadFailed = !entry.settled;
    } catch (error) {
      if (!(error instanceof SkippedFriendRead)) {
        console.error("Failed to load annotations for chapter:", error);
      }
      // `settled` is deliberately left alone, so this is never mistaken for an
      // empty chapter — `loadFailed` is what stops it retrying on every read.
      entry.loadFailed = true;
    }
  };

  /**
   * Reads a friend's chapter again when it's back on screen or the app
   * regains focus (see `createFriendContentFreshness`), keeping the notes
   * already shown until the new list arrives. The signed-in user's own notes
   * are kept current by the sync engine instead.
   */
  const refreshFriendEntry = (entry: AnnotationsEntry): void => {
    if (
      !isFriendEntry(entry) ||
      entry.load ||
      !(entry.loadFailed || isFriendContentStale(entry.loadedAtMs))
    ) {
      return;
    }
    entry.settled = false;
    entry.loadFailed = false;
    void ensureLoaded(entry.recordId, entry.bookId, entry.chapterNumber, entry);
  };

  const ensureLoaded = (
    recordId: string,
    bookId: string,
    chapterNumber: number,
    entry: AnnotationsEntry
  ): Promise<void> | null => {
    if (entry.settled || entry.loadFailed) {
      return entry.load;
    }
    if (!entry.load) {
      entry.load = loadEntry(recordId, bookId, chapterNumber, entry).finally(
        () => {
          entry.load = null;
        }
      );
    }
    return entry.load;
  };

  // The record id the reactive cache keys off: the override when one was
  // passed to `createAnnotationsManager`, otherwise the signed-in account, or
  // the signed-out bucket so drafts written before signing in are still
  // shown. `??` short-circuits before reading `login.userId.value` whenever
  // an override is set, so callers of this from inside a computed()/effect()
  // never subscribe to sign-in state in that case - the override can't
  // change, so there's nothing to react to.
  const effectiveRecordId = (): string =>
    recordOverride ?? login.userId.value ?? LOCAL_OWNER;

  const getOrCreateView = (
    bookId: string,
    chapterNumber: number
  ): ReadonlySignal<Annotation[]> => {
    const address = annotationsCacheAddress(bookId, chapterNumber);
    let view = views.get(address);
    if (!view) {
      view = computed(() => {
        const recordId = effectiveRecordId();
        const entry = getOrCreateEntry(recordId, bookId, chapterNumber);
        void ensureLoaded(recordId, bookId, chapterNumber, entry);
        return entry.data.value;
      });
      views.set(address, view);
    }
    return view;
  };

  // Views pinned to a named account. Kept separate from `views` rather than
  // re-keying it: those views deliberately read `login.userId` so they track
  // the signed-in account, and these deliberately don't.
  const getOrCreateUserView = (
    userId: string,
    bookId: string,
    chapterNumber: number
  ): ReadonlySignal<Annotation[]> => {
    const key = entryKey(
      userId,
      annotationsCacheAddress(bookId, chapterNumber)
    );
    let view = userViews.get(key);
    if (!view) {
      view = computed(() => {
        const entry = getOrCreateEntry(userId, bookId, chapterNumber, true);
        void ensureLoaded(userId, bookId, chapterNumber, entry);
        return entry.data.value;
      });
      userViews.set(key, view);
    }
    return view;
  };

  // Drops every cached entry that no longer belongs to the current record,
  // so signing back in re-reads from the server instead of serving a stale
  // entry left over from a previous session as that same account. A no-op
  // (and never re-runs after the first pass) when a record override is set,
  // since `effectiveRecordId` then never depends on sign-in state.
  let cachedRecordId: string | undefined;
  effect(() => {
    const recordId = effectiveRecordId();
    if (recordId === cachedRecordId) {
      return;
    }
    cachedRecordId = recordId;
    for (const [key, entry] of entries) {
      // Entries for an explicitly named account (a friend's
      // annotations) aren't the signed-in account's data and were never at
      // risk of leaking across a switch, so the sweep leaves them alone.
      if (entry.recordId !== recordId && !entry.explicit) {
        entries.delete(key);
      } else if (
        entry.explicit &&
        (entry.settled || entry.loadFailed) &&
        entry.readAsFriend !== isFriendEntry(entry)
      ) {
        // Signing in as a friend whose notes were on screen, or the reverse.
        // Reset rather than dropped: views still hold this entry.
        entry.settled = false;
        entry.loadFailed = false;
        entry.loadedAtMs = null;
      }
    }
  });

  const getAnnotationsForChapter = (
    bookId: string,
    chapterNumber: number
  ): ReadonlySignal<Annotation[]> => getOrCreateView(bookId, chapterNumber);

  const getUserAnnotationsForChapter = (
    userId: string,
    bookId: string,
    chapterNumber: number
  ): ReadonlySignal<Annotation[]> => {
    const view = getOrCreateUserView(userId, bookId, chapterNumber);

    // Kick the load eagerly, same as `getAnnotationsForChapter`, so callers
    // that read the view later still see it arrive as soon as possible.
    void ensureLoaded(
      userId,
      bookId,
      chapterNumber,
      getOrCreateEntry(userId, bookId, chapterNumber, true)
    );

    return view;
  };

  const noActiveBranding = computed<AnnotationBranding | null>(() => null);
  const activeBranding = options.activeBranding ?? noActiveBranding;

  // Read like a friend's notes: straight from the server, and again once
  // they've been on screen a while. Not during SSR, which wouldn't wait for
  // the read; the browser reads them once the page has loaded. Nor with a
  // `recordOverride`, which every read goes to, so the section would show
  // that record's notes under the branding's name.
  const brandingAnnotationsForChapter = (
    bookId: string,
    chapterNumber: number
  ): Annotation[] => {
    if (import.meta.env.SSR || recordOverride) {
      return [];
    }
    const branding = activeBranding.value;
    return branding
      ? getOrCreateUserView(branding.recordName, bookId, chapterNumber).value
      : [];
  };

  const friendsListLoaded = () =>
    untracked(() => options.friendsLoaded?.value ?? true);

  const loadVisibleAnnotationsForChapter = async (
    bookId: string,
    chapterNumber: number
  ): Promise<Annotation[] | null> => {
    if (!friendsListLoaded()) {
      return null;
    }
    const friendIds = untracked(() => options.friendIds?.value ?? []);
    const ownRecordId = untracked(effectiveRecordId);
    const sources: [string, AnnotationsEntry][] = [
      [ownRecordId, getOrCreateEntry(ownRecordId, bookId, chapterNumber)],
      ...friendIds.map((userId): [string, AnnotationsEntry] => [
        userId,
        getOrCreateEntry(userId, bookId, chapterNumber, true),
      ]),
    ];
    // Callers may not have this chapter on screen, so a friend's copy is
    // otherwise never read again.
    await Promise.all(
      sources.map(([recordId, entry]) => {
        refreshFriendEntry(entry);
        return ensureLoaded(recordId, bookId, chapterNumber, entry);
      })
    );
    if (sources.some(([, entry]) => entry.loadFailed)) {
      return null;
    }
    return untracked(() =>
      visibleChapterAnnotations(manager, friendIds, bookId, chapterNumber)
    );
  };

  const upsertIntoCache = (annotation: Annotation, recordId?: string): void => {
    const cacheRecordId = recordId ?? effectiveRecordId();
    const entry = getOrCreateEntry(
      cacheRecordId,
      annotation.bookId,
      annotation.chapterNumber
    );
    entry.data.value = upsertAnnotation(entry.data.value, annotation);
    entry.settled = true;
  };

  /**
   * `upsertIntoCache` for a note just saved in a branding's record. That
   * chapter's list may not have been read yet, and marking it settled with
   * only this note in it would hide the rest, so it's read too; the note is
   * already on the server by then. One being read already may have been
   * answered before the save, so the note goes back in once it lands.
   */
  const upsertIntoNamedRecordCache = (
    annotation: Annotation,
    recordName: string
  ): void => {
    const { bookId, chapterNumber } = annotation;
    const entry = getOrCreateEntry(recordName, bookId, chapterNumber, true);
    entry.data.value = upsertAnnotation(entry.data.value, annotation);
    if (entry.settled) {
      return;
    }
    entry.loadFailed = false;
    void ensureLoaded(recordName, bookId, chapterNumber, entry)?.finally(() => {
      entry.data.value = upsertAnnotation(entry.data.value, annotation);
    });
  };

  const removeFromCache = (
    annotation: Pick<Annotation, "id" | "bookId" | "chapterNumber">,
    recordId?: string
  ): void => {
    const cacheRecordId = recordId ?? effectiveRecordId();
    const address = annotationsCacheAddress(
      annotation.bookId,
      annotation.chapterNumber
    );
    const entry = entries.get(entryKey(cacheRecordId, address));
    if (!entry) {
      return;
    }
    entry.data.value = removeAnnotationById(entry.data.value, annotation.id);
  };

  /**
   * Removes an annotation from whichever cached chapter holds it.
   *
   * The sync engine knows only the id — a tombstone it pushed carries no
   * chapter, and the annotation it referred to may never have been loaded here —
   * so the chapter has to be found rather than computed.
   */
  const removeFromCacheById = (annotationId: string, owner: string): void => {
    for (const entry of entries.values()) {
      if (entry.recordId !== owner) {
        continue;
      }
      if (entry.data.value.some((a) => a.id === annotationId)) {
        entry.data.value = removeAnnotationById(entry.data.value, annotationId);
      }
    }
  };

  // Created here, rather than by the caller, so it can be handed the cache
  // helpers below — which is also what keeps the dependency one-way and
  // avoids the two modules importing each other.
  const sync = createRecordSyncManager<Annotation>({
    os,
    login,
    store,
    domain: annotationSyncDomain,
    onSynced: (_address, annotation, owner) =>
      upsertIntoCache(annotation, owner),
    onRemoved: (address, owner) => removeFromCacheById(address, owner),
    confirmAdoption: options.confirmAdoption,
  });

  // A chapter whose load failed is retried once there's a connection — the
  // moment a retry could actually work. Waiting for it is what keeps the retry
  // off the read path, where it would re-fire on every read.
  let wasOnline = sync.isOnline.value;
  effect(() => {
    const online = sync.isOnline.value;
    const recovered = online && !wasOnline;
    wasOnline = online;
    if (!recovered) {
      return;
    }
    for (const entry of entries.values()) {
      // A friend's chapter is read again only while it's on screen, below:
      // one per friend for every chapter visited offline would all go at once.
      if (isFriendEntry(entry)) {
        continue;
      }
      // Anything not yet settled is worth another go, whether it failed or was
      // never loaded. Checking `settled` rather than `loadFailed` also covers
      // the case where the connection returned while a failing load was still
      // in flight, which would otherwise leave the entry stuck.
      if (entry.settled || entry.load) {
        continue;
      }
      entry.loadFailed = false;
      // Reloaded rather than just re-armed: clearing the flag alone changes no
      // signal, so a view already showing the failed (empty) result would never
      // notice.
      void ensureLoaded(
        entry.recordId,
        entry.bookId,
        entry.chapterNumber,
        entry
      );
    }
    friendFreshness.refreshOnScreen();
  });

  // --- Editing/view-transition state, mirroring PlaylistManager's pattern ---

  const editingAnnotation = signal<Annotation | null>(null);

  // Null for the user's own notes. Cleared with the draft.
  const editingRecordName = signal<string | null>(null);

  // `NewAnnotationOptions.onDone` of the open draft, run by save and cancel.
  let onDraftDone: (() => void) | null = null;

  const noBrandings = computed<readonly AnnotationBranding[]>(() => []);
  const brandings = options.brandings ?? noBrandings;
  const canEditBrandingNotes = (recordName: string): boolean =>
    brandings.value.some((branding) => branding.recordName === recordName);

  // True only while composing a brand-new annotation (between
  // `createNewAnnotation` and save/cancel) - gates the live-selection sync
  // effect below so re-opening an *existing* annotation for editing never
  // has its saved verse targeting silently overwritten by whatever happens
  // to still be selected in the reader.
  const isDraftingNewAnnotation = signal(false);

  // The tab a draft was started on, so the live-sync effect below keeps
  // tracking that tab's selection even if the user switches to a different
  // open tab while the composer is still up (a normal action - the composer
  // is a docked panel, not a modal).
  const draftTabId = signal<string | null>(null);

  const openThreadIds = signal<ReadonlySet<string>>(new Set());

  const setThreadOpen = (threadId: string, open: boolean): void => {
    const current = openThreadIds.peek();
    if (current.has(threadId) === open) {
      return;
    }
    const next = new Set(current);
    if (open) {
      next.add(threadId);
    } else {
      next.delete(threadId);
    }
    openThreadIds.value = next;
  };

  // The discover view underneath the editor, captured when it opens. Save and
  // cancel put this back so a note started from the reader returns to the
  // chapter, and a note opened from the notes list returns to that list.
  // `null` means Discover was closed.
  let viewBeforeEditing: DiscoverView | null = null;

  // Live dirty check from CreateAnnotationForm while it is mounted. Null when
  // the form isn't up (or hasn't registered yet), which means "not dirty" —
  // the user can't have typed into an editor that isn't on screen.
  let annotationEditorDirtyCheck: (() => boolean) | null = null;

  const rememberViewBeforeEditing = () => {
    const current = discover.view.peek();
    // A second open while the editor is already up keeps the original
    // origin, instead of recording the editor as the place to return to.
    if (current !== "create_annotation") {
      viewBeforeEditing = current;
    }
  };

  const leaveAnnotationEditor = () => {
    isDraftingNewAnnotation.value = false;
    draftTabId.value = null;
    editingAnnotation.value = null;
    editingRecordName.value = null;
    onDraftDone = null;
    annotationEditorDirtyCheck = null;
    if (discover.view.peek() === "create_annotation") {
      discover.view.value = viewBeforeEditing;
    }
    viewBeforeEditing = null;
    options.onAnnotationEditorClosed?.();
  };

  const setAnnotationEditorDirtyCheck = (
    check: (() => boolean) | null
  ): void => {
    annotationEditorDirtyCheck = check;
  };

  const isAnnotationEditorOpen = (): boolean =>
    discover.view.peek() === "create_annotation" &&
    editingAnnotation.peek() !== null;

  const isAnnotationEditorDirty = (): boolean => {
    if (!isAnnotationEditorOpen()) {
      return false;
    }
    return annotationEditorDirtyCheck?.() ?? false;
  };

  const runAfterLeavingAnnotationEditor = (action: () => void): void => {
    if (!isAnnotationEditorOpen()) {
      action();
      return;
    }

    const leaveThenAct = () => {
      // Save/cancel may have already cleared the editor while the prompt
      // was up; only leave when it's still open, then run the deferred work.
      if (isAnnotationEditorOpen()) {
        leaveAnnotationEditor();
      }
      action();
    };

    if (!isAnnotationEditorDirty()) {
      leaveThenAct();
      return;
    }

    const confirm = options.confirmDiscardUnsavedAnnotation;
    if (!confirm) {
      // Tests (and any caller that skips the prompt) discard immediately.
      leaveThenAct();
      return;
    }
    confirm(leaveThenAct);
  };

  const activeTab = computed(
    () =>
      tabs.tabs.value.find((tab) => tab.id === tabs.selectedTabId.value) ?? null
  );

  // Keeps a new annotation's chapter and verse targeting in sync with the
  // reader's live position and text selection for as long as it's being
  // drafted, so the user can navigate and select verses before, during, or
  // after opening the composer and always see (and save) where they are - no
  // manual verse-range controls needed.
  let lastReadingState: ReaderTab["readingState"] | null = null;
  let lastTranslationId: string | null = null;
  let lastBookId: string | null = null;
  let lastChapterNumber: number | null = null;
  let keepDraftUntilSelectionChanges = false;
  effect(() => {
    if (!isDraftingNewAnnotation.value) {
      lastReadingState = null;
      lastTranslationId = null;
      lastBookId = null;
      lastChapterNumber = null;
      keepDraftUntilSelectionChanges = false;
      return;
    }
    const current = editingAnnotation.value;
    if (current?.data.replyTo) {
      // A reply stays on the verses of the note it answers, but records the
      // translation its author is reading, as a new note does.
      const replyTab = activeTab.value;
      const translationId =
        (replyTab && tabs.activeReadingState(replyTab).translationId.value) ||
        current.translationId;
      if (translationId !== current.translationId) {
        editingAnnotation.value = { ...current, translationId };
      }
      return;
    }
    const tabId = draftTabId.value;
    const tab = tabId
      ? (tabs.tabs.value.find((t) => t.id === tabId) ?? null)
      : null;
    if (!current || !tab) {
      return;
    }
    // The passage the user is working in, which in a compare step can be
    // the one shown beside the tab's own.
    const readingState = tabs.activeReadingState(tab);
    // A tab with no chapter loaded (mid-navigation) keeps the draft where it
    // was rather than leaving it with nowhere to be saved.
    const bookId = readingState.bookId.value ?? current.bookId;
    const chapterNumber =
      readingState.chapterNumber.value || current.chapterNumber;
    const translationId =
      readingState.translationId.value || current.translationId;
    const targeting = deriveVerseTargeting(readingState, bookId, chapterNumber);
    const readerTranslationId = readingState.translationId.value;
    const sameReader = readingState === lastReadingState;
    const switchedTranslation =
      sameReader && readerTranslationId !== lastTranslationId;
    const readerMoved =
      sameReader &&
      (bookId !== lastBookId || chapterNumber !== lastChapterNumber);
    const previousPosition = {
      bookId: lastBookId,
      chapterNumber: lastChapterNumber,
    };
    lastReadingState = readingState;
    lastTranslationId = readerTranslationId;
    lastBookId = bookId;
    lastChapterNumber = chapterNumber;
    // A translation switch clears the reader's selection, and when the new
    // translation lacks the draft's passage it also moves the reader: a missing
    // book falls back to the translation's first one, and a missing chapter is
    // clamped. Signing in mid-draft does this when the account prefers another
    // translation. Neither is the user choosing another passage, so the draft
    // stays put until they select verses, navigate, or switch reader. A switch
    // that lands back on the draft's own passage (Back after a fallback) keeps
    // it too, since the user never unselected its verses. A switch that lands
    // anywhere else (Back, or a link to a passage in another translation) was
    // the user's choice, and the draft follows, even when the new translation
    // lacks the draft's passage. Without a catalog there can't have been a
    // fallback, since that needs one. The effect re-runs on every
    // draft edit (including the text written in just before saving), so one
    // run's guard isn't enough.
    if (targeting.verseNumbers !== null || !sameReader) {
      keepDraftUntilSelectionChanges = false;
    } else if (switchedTranslation) {
      const books = readingState.translationBooks.peek()?.books ?? null;
      const backOnDraftPassage =
        bookId === current.bookId && chapterNumber === current.chapterNumber;
      keepDraftUntilSelectionChanges =
        !readerMoved ||
        backOnDraftPassage ||
        (books !== null &&
          !catalogContainsPassage(
            books,
            current.bookId,
            current.chapterNumber
          ) &&
          isFallbackLanding(books, previousPosition, {
            bookId,
            chapterNumber,
          }));
    } else if (readerMoved) {
      keepDraftUntilSelectionChanges = false;
    }
    if (keepDraftUntilSelectionChanges) {
      // The passage and verses stay put, but while the reader still shows the
      // draft's passage the note records the translation it's now read in.
      if (
        current.bookId === bookId &&
        current.chapterNumber === chapterNumber &&
        current.translationId !== translationId
      ) {
        editingAnnotation.value = { ...current, translationId };
      }
      return;
    }
    if (
      current.bookId === bookId &&
      current.chapterNumber === chapterNumber &&
      current.translationId === translationId &&
      current.verseNumber === targeting.verseNumber &&
      current.endVerseNumber === targeting.endVerseNumber &&
      verseNumbersEqual(current.verseNumbers ?? null, targeting.verseNumbers)
    ) {
      return;
    }
    editingAnnotation.value = {
      ...current,
      bookId,
      chapterNumber,
      translationId,
      ...targeting,
    };
  });
  effect(() => {
    if (discover.view.value === "create_annotation") {
      return;
    }
    // Something else took Discover over: the note's not coming back to
    // whatever opened it.
    onDraftDone = null;
    if (isDraftingNewAnnotation.peek()) {
      isDraftingNewAnnotation.value = false;
      draftTabId.value = null;
      editingAnnotation.value = null;
      editingRecordName.value = null;
    }
  });

  const beginNewAnnotationDraft = (
    tab: ReaderTab,
    bookId: string,
    chapterNumber: number,
    translationId: string | null,
    userId: string | null,
    options: NewAnnotationOptions
  ): void => {
    options.onStarted?.();
    const now = Date.now();
    isDraftingNewAnnotation.value = true;
    draftTabId.value = tab.id;
    editingRecordName.value = options.recordName ?? null;
    onDraftDone = options.onDone ?? null;
    // Verse targeting starts null; the sync effect above fills it in
    // immediately from the current selection, then keeps it live.
    editingAnnotation.value = annotationSchema.parse({
      id: `annotation_${uuid()}`,
      bookId,
      chapterNumber,
      translationId,
      verseNumber: null,
      endVerseNumber: null,
      verseNumbers: null,
      data: {
        type: "comment",
        html: "",
        userId,
        createdAtMs: now,
        updatedAtMs: now,
      },
    });
    rememberViewBeforeEditing();
    discover.view.value = "create_annotation";
  };

  const resolveNewNoteAuthor = async (): Promise<{
    userId: string | null;
  } | null> => {
    let userId = login.userId.value;

    // With a local store a signed-out note is kept on the device and adopted
    // when the user signs in, so the editor opens straight away and says so
    // itself. A sign-in is asked for only when there is nowhere local to put the
    // note, and never offline, where it could only fail.
    if (!userId && !recordOverride && !store && sync.isOnline.value) {
      const userInfo = await login.login();
      userId = userInfo?.id ?? null;
    }

    // No account, no record override, and nowhere local to put it: nothing
    // can be written.
    if (!userId && !recordOverride && !store) {
      return null;
    }
    return { userId };
  };

  const createNewAnnotation = async (
    newOptions: NewAnnotationOptions = {}
  ): Promise<void> => {
    options.loadBrandings?.();
    const author = await resolveNewNoteAuthor();

    if (!author) {
      console.warn("Cannot create an annotation while signed out.");
      return;
    }

    const tab = activeTab.value;
    const readingState = tab ? tabs.activeReadingState(tab) : null;
    const bookId = readingState?.bookId.value ?? null;
    const chapterNumber = readingState?.chapterNumber.value ?? null;
    const translationId = readingState?.translationId.value || null;
    if (!tab || !bookId || !chapterNumber) {
      console.warn("Cannot create an annotation: no active chapter.");
      newOptions.onNoChapter?.();
      return;
    }

    // Opening a new draft while another note is mid-edit would otherwise
    // replace it (and drop typed text) without asking.
    runAfterLeavingAnnotationEditor(() => {
      beginNewAnnotationDraft(
        tab,
        bookId,
        chapterNumber,
        translationId,
        author.userId,
        newOptions
      );
    });
  };

  const createReply = async (parent: Annotation): Promise<void> => {
    const {
      id,
      bookId,
      chapterNumber,
      verseNumber,
      endVerseNumber,
      verseNumbers,
      data: { replyTo, replyToUserId, userId },
    } = parent;

    const author = await resolveNewNoteAuthor();

    if (!author) {
      console.warn("Cannot create an annotation while signed out.");
      return;
    }

    const threadId = replyTo ?? id;
    const threadAuthorId = replyTo ? replyToUserId : userId;

    runAfterLeavingAnnotationEditor(() => {
      const now = Date.now();
      isDraftingNewAnnotation.value = true;
      draftTabId.value = null;
      setThreadOpen(threadId, true);

      // The replier's translation, not the thread's: the tag sits beside the
      // reply's author, so it says what they were reading.
      const tab = activeTab.peek();
      editingAnnotation.value = annotationSchema.parse({
        id: `annotation_${uuid()}`,
        bookId,
        chapterNumber,
        translationId:
          (tab && tabs.activeReadingState(tab).translationId.peek()) || null,
        verseNumber,
        endVerseNumber,
        verseNumbers,
        data: {
          type: "comment",
          html: "",
          userId: author.userId,
          replyTo: threadId,
          replyToUserId: threadAuthorId,
          ...(replyTo ? { replyToReply: id, replyToReplyUserId: userId } : {}),
          createdAtMs: now,
          updatedAtMs: now,
        },
      });
      rememberViewBeforeEditing();
      discover.view.value = "create_annotation";
    });
  };

  const beginEditAnnotation = (
    annotation: Annotation,
    editOptions: NewAnnotationOptions
  ): void => {
    editOptions.onStarted?.();
    isDraftingNewAnnotation.value = false;
    draftTabId.value = null;
    editingRecordName.value = editOptions.recordName ?? null;
    onDraftDone = editOptions.onDone ?? null;
    editingAnnotation.value = { ...annotation };
    rememberViewBeforeEditing();
    discover.view.value = "create_annotation";
  };

  const editAnnotation = (
    annotation: Annotation,
    editOptions: NewAnnotationOptions = {}
  ): void => {
    // Same note already open: keep the in-progress text rather than resetting
    // from the saved copy.
    if (
      isAnnotationEditorOpen() &&
      editingAnnotation.peek()?.id === annotation.id
    ) {
      return;
    }
    runAfterLeavingAnnotationEditor(() => {
      beginEditAnnotation(annotation, editOptions);
    });
  };

  const saveEditingAnnotation = async (): Promise<void> => {
    const editing = editingAnnotation.value;
    if (!editing) {
      return;
    }

    // A note written signed out has no author: a draft not yet saved, or one
    // saved on the device, which signing in moves into the account as it was.
    // Saving it while signed in puts it in that account, so it gets them as
    // author, whether it's a new draft or an edit.
    const signedInAs = recordOverride ? null : login.userId.value;
    const current =
      editing.data.userId == null && signedInAs
        ? { ...editing, data: { ...editing.data, userId: signedInAs } }
        : editing;

    // Capture the owner before awaiting the save, since the account may change
    // while IndexedDB operations are in progress.
    const recordId = effectiveRecordId();
    const brandingRecord = editingRecordName.value;

    // Capture the tab and what to do afterwards before leaving the editor
    // resets them.
    const tabId = draftTabId.value;
    const done = onDraftDone;

    // Save first so a failed save preserves the current verse selection.
    if (brandingRecord) {
      const saved = await saveAnnotation(current, {
        recordName: brandingRecord,
        markers: [BRANDING_ANNOTATION_MARKER],
      });
      upsertIntoNamedRecordCache(saved, brandingRecord);
    } else {
      const saved = await saveAnnotation(current);
      upsertIntoCache(saved, recordId);
    }

    // Clear the selected verses after a successful save of a new annotation.
    const tab = tabId
      ? (tabs.tabs.value.find((t) => t.id === tabId) ?? null)
      : null;

    if (tab) {
      tab.readingState.clearSelectedVerses();
    }

    leaveAnnotationEditor();
    done?.();
  };

  const cancelEditingAnnotation = (): void => {
    const done = onDraftDone;
    runAfterLeavingAnnotationEditor(() => done?.());
  };

  const saveAnnotationAndRefresh = async (
    annotation: Annotation
  ): Promise<Annotation> => {
    // Captured before awaiting, for the same reason as `saveEditingAnnotation`.
    const recordId = effectiveRecordId();
    const saved = await saveAnnotation(annotation);
    upsertIntoCache(saved, recordId);
    return saved;
  };

  const deleteAnnotationAndRefresh = async (
    annotation: Annotation,
    deleteOptions: { recordName?: string | null } = {}
  ): Promise<void> => {
    const brandingRecord = deleteOptions.recordName;
    if (brandingRecord) {
      await deleteAnnotation(annotation.id, { recordName: brandingRecord });
      removeFromCache(annotation, brandingRecord);
    } else {
      // Captured before awaiting, for the same reason as
      // `saveEditingAnnotation`.
      const recordId = effectiveRecordId();
      await deleteAnnotation(annotation.id);
      removeFromCache(annotation, recordId);
    }
    // Force-leave: the note is gone, so asking to keep editing it (or a reply
    // to it) would be wrong even if the editor still had unsaved text.
    const editing = editingAnnotation.peek();
    if (
      editing?.id === annotation.id ||
      editing?.data.replyTo === annotation.id
    ) {
      leaveAnnotationEditor();
    }
  };

  const localSaveReason = computed((): LocalSaveReason | null => {
    if (recordOverride || !store) {
      return null;
    }
    const signedOut = !login.userId.value;
    const offline = !sync.isOnline.value;
    if (signedOut && offline) {
      return "signed-out-offline";
    }
    if (signedOut) {
      return "signed-out";
    }
    return offline ? "offline" : null;
  });

  const manager: AnnotationsManager = {
    saveAnnotation,
    saveAnnotationAndRefresh,
    deleteAnnotation,
    listAnnotationsForChapter,
    listAllAnnotations,
    getAnnotationsForChapter,
    getUserAnnotationsForChapter,
    visibleAnnotationsForChapter: (bookId, chapterNumber) =>
      visibleChapterAnnotations(
        manager,
        options.friendIds?.value ?? [],
        bookId,
        chapterNumber
      ),
    loadVisibleAnnotationsForChapter,
    editingAnnotation,
    editingRecordName: computed(() => editingRecordName.value),
    setEditingRecordName: (recordName) => {
      const editing = editingAnnotation.peek();
      // A reply goes with the user's own notes, and a saved note stays in
      // the record it was saved in.
      if (!isDraftingNewAnnotation.peek() || !editing || editing.data.replyTo) {
        return;
      }
      editingRecordName.value = recordName;
    },
    brandings,
    canEditBrandingNotes,
    activeBranding,
    brandingAnnotationsForChapter,
    createNewAnnotation,
    createReply,
    openThreadIds: computed(() => openThreadIds.value),
    setThreadOpen,
    editAnnotation,
    saveEditingAnnotation,
    cancelEditingAnnotation,
    setAnnotationEditorDirtyCheck,
    isAnnotationEditorDirty,
    runAfterLeavingAnnotationEditor,
    deleteAnnotationAndRefresh,
    isDraftingNewAnnotation: computed(() => isDraftingNewAnnotation.value),
    hasRecordOverride: !!recordOverride,
    sync,
    localSaveReason,
    pendingCountForChapter: (bookId, chapterNumber) =>
      sync.pendingCountForCollection(
        annotationCollection(bookId, chapterNumber)
      ),
  };
  return manager;
}
