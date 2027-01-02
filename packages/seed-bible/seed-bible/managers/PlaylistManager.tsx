import { PLAYLIST_READING_EXTENSION_ID } from "./playlistReadingExtensionId";
import { z } from "zod";
import type { LoginManager } from "./LoginManager";
import {
  batch,
  computed,
  effect,
  signal,
  untracked,
  type ReadonlySignal,
  type Signal,
} from "@preact/signals";
import { listAllByAddress, type CasualOSManager } from "./OsManager";
import type { ReaderTab, TabsManager } from "./TabsManager";
import { v4 as uuid } from "uuid";
import type { NavigationManager } from "./NavigationManager";
import { parseNumber } from "./Utils";
import type { ModalManager } from "./ModalManager";
import type { ChatsManager } from "./ChatsManager";
import type { I18nManager } from "../i18n";
import { useI18n } from "../i18n/I18nManager";
import { Button } from "../components/Button/Button";
import type {
  BibleReadingExtensionManager,
  ReadingExtensionInstance,
} from "./BibleReadingExtensionManager";
import {
  AIPlaylistItemSchema,
  convertToAiPlaylistItem,
  convertToPlaylistItem,
  generateFunctionTool,
  type GeneratedPlaylist,
} from "./AIManager";
import type { DiscoverManager } from "./DiscoverManager";
import {
  emphasizeVerses,
  type BibleReadingState,
  type InitialBibleReadingOptions,
} from "./BibleReadingManager";
import type {
  AudioPlaybackController,
  AudioPlaybackManager,
} from "./AudioPlaybackManager";
import {
  canonicalBookIndex,
  type BookId,
  type VerseRef as ReaderVerseRef,
} from "./BibleDataManager";
import type { TranslationBookChapter } from "./FreeUseBibleAPI";
import { addCivilDays, civilDateInZone, civilDateToISO } from "./civilDate";
import { savePhotoToGallery } from "./UserGalleryManager";
import {
  clearPlaylistDraft,
  readPlaylistDraft,
  writePlaylistDraft,
} from "./PlaylistDrafts";
import {
  createFriendContentFreshness,
  isFriendContentStale,
  SkippedFriendRead,
  type FriendReadLimiter,
} from "./friendContentFreshness";
import {
  buildSharedPagePath,
  parsePlaylistPagePath,
  parseRecordLocator,
} from "./SharedPagePath";
import { withCustomizationParam } from "./EmbedMode";
import {
  createSharedPageLoader,
  loadSharedPageAuthorName,
  type SharedPage,
  type SharedPageAuthor,
  type SharedPageSeed,
} from "./SharedPageLoader";
import type { LoadedCustomizationLookup } from "./customizationLookup";
import {
  carryOverLinkPreview,
  createLinkPreviewLoader,
  withMediaDuration,
} from "./linkPreview";
import { fetchMediaDuration } from "./mediaDuration";
import {
  createChapterWordCounts,
  READING_WORDS_PER_MINUTE,
} from "./chapterWordCounts";
import {
  bookLengthResolver,
  estimateReadingMinutes,
} from "./ReadingPlansManager";
import { toShareableUrl } from "../app/publicLinks";
import { isContentLibraryRecord, playlistMarker } from "./customContent/schema";
import { contentStoreFor } from "./customContent/osStore";
import { saveCollection } from "./customContent/publish";
import {
  BibleVersePlaylistItem,
  CompareLayoutSchema,
  PlaylistItem,
  PlaylistSchema,
  VerseRefSchema,
  type CompareLayout,
  type Playlist,
  type PlaylistItemData,
  type VerseRef,
} from "./playlistSchema";

export {
  BibleVersePlaylistItem,
  CompareLayoutSchema,
  PlaylistItem,
  PlaylistSchema,
  VerseRefSchema,
};
export type { CompareLayout, Playlist, PlaylistItemData, VerseRef };

function clonePlaylist(playlist: Playlist): Playlist {
  return PlaylistSchema.parse(JSON.parse(JSON.stringify(playlist)));
}

/**
 * Fields the unsaved-changes prompt cares about: name, description, cover, items.
 * Link previews are left out — they are fetched, not edited, so one filling in
 * after the editor opens isn't a change the author needs to be asked about.
 */
function playlistEditorState(playlist: Playlist): string {
  return JSON.stringify({
    title: playlist.title ?? null,
    description: playlist.description ?? null,
    heroImageUrl: playlist.heroImageUrl ?? null,
    items: playlist.items.map((item) =>
      item.type === "link" ? { ...item, preview: undefined } : item
    ),
  });
}

function getPlaylistLocator(playlist: {
  recordName?: string;
  id: string;
}): string {
  return `${playlist.recordName ?? ""}.${playlist.id}`;
}

export type SimplePlaylist = Pick<
  Playlist,
  "id" | "items" | "title" | "description" | "heroImageUrl"
> &
  /**
   * Who made it, when someone did: a saved playlist, or the reading plan a
   * day's queue came from. Absent for a queue no one authored, such as an
   * AI-generated playlist played before it's saved. `customizationLocator`
   * when it's from a Custom Branding's content library, which it's then
   * credited to.
   */
  Partial<Pick<Playlist, "authorUserId" | "customizationLocator">> & {
    /**
     * The record holding what a queue that isn't a playlist record was made
     * from (a reading plan's day), so it's credited like that record. Not
     * `recordName`, which would have play history offer to resume it.
     */
    sourceRecordName?: string;
  };

/** A shared `/{lang}/playlist/...` page's playlist and its author. */
export type PlaylistPage = SharedPage<Playlist>;
/** A completed playlist-page load, embedded by SSR — see `SharedPageSeed`. */
export type PlaylistPageSeed = SharedPageSeed<Playlist>;

/** A saved playlist, the only kind that finishes (see `canFinish`). */
export type FinishedPlaylist = SimplePlaylist & Pick<Playlist, "recordName">;

/**
 * True when a playlist is backed by a record, so a play-history row can reload
 * it later by `{recordName, id}`. Ad-hoc queues (a reading plan's day, say)
 * carry no record name and so can't be resumed from history.
 */
export function isRecordedPlaylist(
  playlist: SimplePlaylist
): playlist is SimplePlaylist & Pick<Playlist, "recordName"> {
  return typeof (playlist as Partial<Playlist>).recordName === "string";
}

/** The kinds of step the editor's "Add a step" menu offers. */
export type NewPlaylistStepKind =
  | "scripture"
  | "note"
  | "video"
  | "link"
  | "question"
  | "compare";

/**
 * One verse or whole-chapter selection to collapse into playlist items.
 * `verse` omitted means the whole chapter, matching {@link VerseRefSchema}.
 */
export interface PlaylistVerseSelection {
  bookId: string;
  chapter: number;
  verse?: number;
}

function comparePlaylistVerseSelections(
  a: PlaylistVerseSelection,
  b: PlaylistVerseSelection
): number {
  const bookDiff = canonicalBookIndex(a.bookId) - canonicalBookIndex(b.bookId);
  if (bookDiff !== 0) {
    return bookDiff;
  }
  if (a.bookId !== b.bookId) {
    return a.bookId.localeCompare(b.bookId);
  }
  if (a.chapter !== b.chapter) {
    return a.chapter - b.chapter;
  }
  // Whole-chapter selections (no verse) sort before verses in that chapter so
  // they never get mixed into a verse run.
  return (a.verse ?? 0) - (b.verse ?? 0);
}

function selectionKey(selection: PlaylistVerseSelection): string {
  return `${selection.bookId}:${selection.chapter}:${selection.verse ?? "chapter"}`;
}

/**
 * True when `curr` is the next verse or chapter after `prev` in reading order.
 * Cross-chapter verse runs only join when `verseCountOf` says `prev` was the
 * last verse of its chapter and `curr` is verse 1 of the next — without that
 * count we cannot tell Genesis 1:5 + 2:1 from a real chapter-boundary range.
 */
function isContinuousPlaylistSelection(
  prev: PlaylistVerseSelection,
  curr: PlaylistVerseSelection,
  verseCountOf?: (bookId: string, chapter: number) => number | undefined
): boolean {
  if (prev.bookId !== curr.bookId) {
    return false;
  }

  const prevIsChapter = prev.verse == null;
  const currIsChapter = curr.verse == null;
  if (prevIsChapter !== currIsChapter) {
    return false;
  }

  if (prevIsChapter) {
    return curr.chapter === prev.chapter + 1;
  }

  if (curr.chapter === prev.chapter) {
    return curr.verse === prev.verse! + 1;
  }

  if (curr.chapter === prev.chapter + 1 && curr.verse === 1) {
    const lastVerse = verseCountOf?.(prev.bookId, prev.chapter);
    return lastVerse != null && prev.verse === lastVerse;
  }

  return false;
}

function playlistItemFromSelectionGroup(
  group: PlaylistVerseSelection[]
): PlaylistItemData {
  const start = group[0]!;
  const end = group[group.length - 1]!;
  const spansChapters = end.chapter !== start.chapter;

  if (start.verse == null) {
    return {
      type: "bible-verse",
      ref: {
        bookId: start.bookId,
        chapter: start.chapter,
        ...(spansChapters ? { endChapter: end.chapter } : {}),
      },
    };
  }

  const spansVerses = spansChapters || end.verse !== start.verse;

  return {
    type: "bible-verse",
    ref: {
      bookId: start.bookId,
      chapter: start.chapter,
      verse: start.verse,
      ...(spansChapters ? { endChapter: end.chapter } : {}),
      ...(spansVerses ? { endVerse: end.verse } : {}),
    },
  };
}

/**
 * Collapses a bag of selected verses (and, later, whole chapters) into one
 * playlist item per contiguous range. Sorted into canonical book order, then
 * chapter, then verse; gaps and book changes start a new item.
 *
 * `verseCountOf` is optional: when the caller knows how many verses a chapter
 * has, a run that ends on that last verse and continues at verse 1 of the next
 * chapter becomes one cross-chapter item (`endChapter` / `endVerse` on
 * {@link VerseRefSchema}).
 */
export function groupVersesIntoPlaylistItems(
  verses: readonly PlaylistVerseSelection[],
  verseCountOf?: (bookId: string, chapter: number) => number | undefined
): PlaylistItemData[] {
  if (verses.length === 0) {
    return [];
  }

  const seen = new Set<string>();
  const unique: PlaylistVerseSelection[] = [];
  for (const verse of verses) {
    const key = selectionKey(verse);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    unique.push(verse);
  }

  unique.sort(comparePlaylistVerseSelections);

  const groups: PlaylistVerseSelection[][] = [];
  let current: PlaylistVerseSelection[] = [];
  for (const verse of unique) {
    const prev = current[current.length - 1];
    if (!prev || isContinuousPlaylistSelection(prev, verse, verseCountOf)) {
      current.push(verse);
    } else {
      groups.push(current);
      current = [verse];
    }
  }
  if (current.length > 0) {
    groups.push(current);
  }

  return groups.map(playlistItemFromSelectionGroup);
}

/**
 * Latest play of a playlist, stored under the user's record so shared playlist
 * links can be reopened later from Discover without keeping the URL. One row
 * per playlist: playing again (resume or start over) overwrites that row
 * instead of appending a session log.
 */
export const PlaylistPlayHistorySchema = z.object({
  id: z.string(),
  recordName: z.string(),
  userId: z.string(),
  playlistId: z.string(),
  playlistRecordName: z.string(),
  playlistTitle: z.string().nullable(),
  playlistDescription: z.string().nullable().optional(),
  playlistHeroImageUrl: z.url().max(2048).nullable().optional(),
  /**
   * Legacy chain to a prior play-session. Kept so stored records still parse;
   * new writes leave it unset. History is one row per playlist now.
   */
  previousHistoryId: z.string().nullable().optional(),
  totalSteps: z.number().int().nonnegative(),
  /** 0-based queue index at last update; `-1` when the queue was empty. */
  currentStep: z.number().int(),
  /** Snapshot of the queue item at `currentStep` for display without reloading. */
  lastItem: PlaylistItem.nullable(),
  startedAtMs: z.number().positive(),
  /** Set when playback stops; `null` while this session is still active. */
  endedAtMs: z.number().positive().nullable().optional(),
  /** Wall-clock ms from `startedAtMs` to the last save (or stop). */
  durationMs: z.number().nonnegative().default(0),
  createdAtMs: z.number().positive(),
  updatedAtMs: z.number().positive(),
});
export type PlaylistPlayHistory = z.infer<typeof PlaylistPlayHistorySchema>;

/**
 * Options for {@link createPlaylistManager}'s `startPlaying`. Pass
 * `history: false` to skip tracking (e.g. reading plans that reuse the
 * playlist player). Pass `sharedOpening: true` when the play came from a
 * shared link, a reload of a playing URL, or the playlist page's Start
 * button; closing the opening text or link then walks into the playlist.
 */
export type StartPlayingOptions = {
  history?: false;
  sharedOpening?: true;
  /**
   * On a phone, goes straight to the starting step rather than to the list
   * of steps (which a shared opening skips too: its page already showed it).
   */
  openItem?: true;
  /**
   * Runs only when playback is actually about to start, including after the
   * user agrees to pause Audio Reader. Cancel does not call it, so a screen
   * can wait to close until then.
   */
  onStart?: () => void;
};

export type PlaylistEditorOptions = {
  /**
   * Another screen opened the editor; backing out of it returns there instead
   * of to the Discover list.
   */
  onBack?: () => void;
  /**
   * The record a new playlist is saved to, when not the signed-in user's own:
   * a Custom Branding's content library, where it starts as a draft.
   */
  recordName?: string;
  /** The Custom Branding that library belongs to (`recordName.id`). */
  customizationLocator?: string;
};

export type PlaylistManager = ReturnType<typeof createPlaylistManager>;
export type PlayingState = ReturnType<typeof createPlayingState>;

const PLAYLIST_PLAY_HISTORY_MARKER = "publicRead:playlistPlayHistory";

/**
 * How long a playlist's page waits for the play history before offering Start
 * Reading anyway. Long enough for a long history on a normal connection, so
 * the button doesn't switch to Continue Reading under the user's finger; a
 * slow or stuck load shouldn't keep them from starting the playlist.
 */
const PLAY_HISTORY_WAIT_MS = 5000;

/**
 * Bound on how many playlists we keep in history. One row per playlist, so
 * this is a cap on distinct playlists, not on play sessions.
 */
export const MAX_PLAYLIST_PLAY_HISTORY = 200;

/** Identity of the playlist a history row refers to (record + id). */
export function playlistPlayHistoryKey(
  entry: Pick<PlaylistPlayHistory, "playlistRecordName" | "playlistId">
): string {
  return `${entry.playlistRecordName}.${entry.playlistId}`;
}

/**
 * Newest play per playlist, newest-first, capped at
 * {@link MAX_PLAYLIST_PLAY_HISTORY}. Used both when loading from the backend
 * and when pruning after a new play so Discover never shows a session log.
 */
export function retainPlaylistPlayHistory(
  entries: PlaylistPlayHistory[]
): PlaylistPlayHistory[] {
  const sorted = [...entries].sort((a, b) => b.startedAtMs - a.startedAtMs);
  const seen = new Set<string>();
  const retained: PlaylistPlayHistory[] = [];
  for (const entry of sorted) {
    const key = playlistPlayHistoryKey(entry);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    retained.push(entry);
    if (retained.length >= MAX_PLAYLIST_PLAY_HISTORY) {
      break;
    }
  }
  return retained;
}

export type PlaylistPlayHistoryDayGroup = {
  dayKey: string;
  entries: PlaylistPlayHistory[];
};

/**
 * Newest-first history rows grouped by calendar day in `timeZone` (the
 * machine zone when omitted). Day keys are `YYYY-MM-DD`.
 */
export function groupPlaylistPlayHistoryByDay(
  entries: PlaylistPlayHistory[],
  timeZone?: string | null
): PlaylistPlayHistoryDayGroup[] {
  const sorted = retainPlaylistPlayHistory(entries);
  const groups = new Map<string, PlaylistPlayHistory[]>();
  const order: string[] = [];
  for (const entry of sorted) {
    const dayKey = civilDateToISO(civilDateInZone(entry.startedAtMs, timeZone));
    const group = groups.get(dayKey);
    if (group) {
      group.push(entry);
      continue;
    }
    groups.set(dayKey, [entry]);
    order.push(dayKey);
  }
  return order.map((dayKey) => ({
    dayKey,
    entries: groups.get(dayKey) ?? [],
  }));
}

/** Which heading a history day group should use. */
export function playlistPlayHistoryDayKind(
  dayKey: string,
  nowMs: number = Date.now(),
  timeZone?: string | null
): "today" | "yesterday" | "date" {
  const today = civilDateToISO(civilDateInZone(nowMs, timeZone));
  if (dayKey === today) {
    return "today";
  }
  const yesterday = civilDateToISO(
    addCivilDays(civilDateInZone(nowMs, timeZone), -1)
  );
  if (dayKey === yesterday) {
    return "yesterday";
  }
  return "date";
}

/** Fraction of the queue reached (0–1), counting every item type. */
export function playlistPlayHistoryPercent(
  entry: Pick<PlaylistPlayHistory, "currentStep" | "totalSteps">
): number {
  if (entry.totalSteps <= 0 || entry.currentStep < 0) {
    return 0;
  }
  const reached = Math.min(entry.currentStep + 1, entry.totalSteps);
  return reached / entry.totalSteps;
}

/** True when the last update was on the final queue item. */
export function isPlaylistPlayHistoryComplete(
  entry: Pick<PlaylistPlayHistory, "currentStep" | "totalSteps">
): boolean {
  return entry.totalSteps > 0 && entry.currentStep >= entry.totalSteps - 1;
}

/** Shown when a history row's playlist cannot be loaded. One string for every caller. */
export function playlistHistoryOpenFailedMessage(t: {
  (key: string, options?: { defaultValue?: string }): string;
}): string {
  return t("playlist-history-open-failed", {
    defaultValue: "Couldn't open that playlist. It may have been deleted.",
  });
}

/**
 * Formats a wall-clock play duration for the history accordion. Kept here so
 * manager tests can assert the same string the UI shows.
 */
export function formatPlaylistPlayDurationMs(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  if (minutes > 0) {
    return `${minutes}m ${seconds}s`;
  }
  return `${seconds}s`;
}

/**
 * Duration shown in Discover: finished sessions use the saved `durationMs`;
 * an still-active session (no `endedAtMs`) is measured live from `startedAtMs`
 * so the accordion stays honest without a backend write every few seconds.
 */
export function playlistPlayHistoryDisplayDurationMs(
  entry: Pick<PlaylistPlayHistory, "startedAtMs" | "endedAtMs" | "durationMs">,
  nowMs: number = Date.now()
): number {
  if (entry.endedAtMs == null) {
    return Math.max(0, nowMs - entry.startedAtMs);
  }
  return entry.durationMs;
}

/**
 * The serializable playback state the playlist reading extension stores in its
 * per-enablement `data`. Kept as plain JSON so it can be mirrored across a
 * shared session (see `SessionsManager`). The live {@link PlayingState} (which
 * holds signals and effects) is built from this and never stored here.
 *
 * `queue` is a copy of the source playlists' items, so it can be reordered or
 * have items added/removed without mutating `playlists`; both are synced.
 */
export interface PlaylistReadingData {
  playlists: SimplePlaylist[];
  queue: PlaylistItemData[];
  step: number;
  /**
   * A passage the current step's note links to that the reader has been taken
   * to, or null when the reader is on the step (see
   * `PlayingState.visitReference`). Synced like the step, so a shared session
   * follows the detour together and anyone can bring everyone back.
   */
  detour?: ReaderVerseRef | null;
}

/**
 * The reading-extension instance the playlist extension returns from
 * `activate()`. It carries the live {@link PlayingState} so `PlaylistManager`
 * can read it off the enabled runtime instead of storing playback itself.
 */
export interface PlaylistReadingExtensionInstance extends ReadingExtensionInstance<PlaylistReadingData> {
  playingState: PlayingState;
}

/** Structural equality via JSON, used to guard the playback sync effects. */
function jsonEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** No book of the Bible (Psalms, the longest) has more than 150 chapters. */
const MAX_CHAPTER_NUMBER = 150;

/**
 * Which of a playlist's items a step of its queue belongs to. Playback steps
 * through the queue, where an item spanning chapters is one step per chapter,
 * so the two are numbered differently. Null when the step is past the end.
 */
export function playlistItemIndexOfStep(
  items: readonly PlaylistItemData[],
  step: number
): number | null {
  let start = 0;
  for (let index = 0; index < items.length; index++) {
    start += expandCrossChapterItem(items[index]!).length;
    if (step < start) {
      return index;
    }
  }
  return null;
}

/**
 * Expands a `bible-verse` item spanning multiple chapters into one item per
 * chapter in the range, so playback (queue stepping, highlighting) advances
 * chapter by chapter instead of only ever visiting the first chapter. Other
 * item types, and bible-verse items that don't cross a chapter boundary, pass
 * through unchanged.
 *
 * Exported because callers that pass a `startIndex` to `startPlaying` have to
 * count that index in the same expanded steps this produces — a list of
 * readings and the queue built from it are not the same length.
 */
export function expandCrossChapterItem(
  item: PlaylistItemData
): PlaylistItemData[] {
  if (item.type !== "bible-verse") {
    return [item];
  }

  // A compare step stays one step: splitting it would lose its second passage.
  if (item.compare) {
    return [item];
  }

  const { ref, translationId, note, noteTitle } = item;
  const endChapter = ref.endChapter;
  if (
    endChapter == null ||
    endChapter <= ref.chapter ||
    endChapter > MAX_CHAPTER_NUMBER
  ) {
    return [item];
  }

  const items: PlaylistItemData[] = [];

  for (let chapter = ref.chapter; chapter <= endChapter; chapter++) {
    if (chapter === ref.chapter) {
      items.push({
        type: "bible-verse",
        translationId,
        // The note is about the whole passage, so it shows once, where the
        // passage starts, rather than again on every chapter of it.
        ...(note != null ? { note } : {}),
        ...(noteTitle != null ? { noteTitle } : {}),
        ref:
          ref.verse != null
            ? {
                bookId: ref.bookId,
                chapter,
                verse: ref.verse,
                toEndOfChapter: true,
              }
            : { bookId: ref.bookId, chapter },
      });
    } else if (chapter === endChapter) {
      items.push({
        type: "bible-verse",
        translationId,
        ref:
          ref.endVerse != null
            ? { bookId: ref.bookId, chapter, verse: 1, endVerse: ref.endVerse }
            : { bookId: ref.bookId, chapter },
      });
    } else {
      // Fully-included middle chapter: whole-chapter reference, no highlight.
      items.push({
        type: "bible-verse",
        translationId,
        ref: { bookId: ref.bookId, chapter },
      });
    }
  }

  return items;
}

/**
 * How long a passage stays highlighted after its note is closed, before the
 * highlight fades.
 */
export const NOTE_CLOSED_HIGHLIGHT_MS = 1500;

/** Whether a queue item is scripture carrying a note (a body, a title, or both). */
export function hasScriptureNote(
  item: PlaylistItemData | null
): item is Extract<PlaylistItemData, { type: "bible-verse" }> {
  return (
    item?.type === "bible-verse" &&
    !!(item.note?.trim() || item.noteTitle?.trim())
  );
}

/**
 * Creates an in-memory playing state for stepping through one or more
 * playlists. The queue is a copy of the source playlists' items, so
 * manipulating it never mutates the underlying playlists.
 *
 * When a `tab` is provided, advancing to a `bible-verse` item navigates that
 * tab's reader to the verse. The tab is the one saved when playback started, so
 * navigation keeps targeting it even if the user later switches tabs.
 */
/**
 * The verses a playlist step covers within one chapter, first to last, or
 * null when the step isn't scripture in that chapter or is the whole chapter.
 * `numberOfVerses` settles a range that runs to the chapter's end.
 */
export function scriptureStepVerses(
  item: PlaylistItemData | null | undefined,
  chapter: { bookId: string; chapter: number; numberOfVerses: number }
): { start: number; end: number } | null {
  if (item?.type !== "bible-verse" || item.compare) {
    return null;
  }
  return passageVerses(item.ref, chapter);
}

type ScripturePlaylistItem = Extract<PlaylistItemData, { type: "bible-verse" }>;

/** Minutes a scripture or compare step's passages take to read, unrounded. */
export type EstimateScriptureMinutes = (item: ScripturePlaylistItem) => number;

/**
 * The most chapters a step can cover and still have its words counted, which
 * means loading them. Past it (a whole book, say) the time is estimated from
 * how many verses there are.
 */
export const MAX_COUNTED_CHAPTERS = 10;

/**
 * The most chapters a list of steps loads to count their words. Steps past it
 * are estimated from how many verses there are, unless their chapters have
 * been loaded anyway, so a long playlist doesn't download all its scripture
 * just to be looked at.
 */
export const MAX_COUNTED_CHAPTERS_IN_LIST = 30;

/** A compare step's passages in order: two at least, as many as it has. */
export function comparePassages(item: ScripturePlaylistItem): VerseRef[] {
  return item.compare
    ? [item.ref, item.compare.ref, ...(item.compare.more ?? [])]
    : [item.ref];
}

/**
 * `item` as a compare step of `passages` (two at least; a shorter list is
 * padded with the first), keeping its note, translation and settings.
 */
export function withComparePassages(
  item: ScripturePlaylistItem,
  passages: VerseRef[]
): ScripturePlaylistItem {
  const [first = item.ref, second = first, ...more] = passages;
  const layout = item.compare?.layout;
  return {
    ...item,
    ref: first,
    compare: {
      ref: second,
      ...(layout ? { layout } : {}),
      ...(more.length > 0 ? { more } : {}),
    },
  };
}

/**
 * The verses a passage covers within one chapter, first to last, or null when
 * it isn't in that chapter or is the whole chapter. `numberOfVerses` settles
 * a range that runs to the chapter's end.
 */
export function passageVerses(
  ref: VerseRef,
  chapter: { bookId: string; chapter: number; numberOfVerses: number }
): { start: number; end: number } | null {
  if (
    ref.bookId !== chapter.bookId ||
    ref.chapter !== chapter.chapter ||
    ref.verse == null
  ) {
    return null;
  }
  const runsToEnd =
    ref.toEndOfChapter ||
    (ref.endChapter != null && ref.endChapter > ref.chapter);
  const end = runsToEnd ? chapter.numberOfVerses : (ref.endVerse ?? ref.verse);
  return { start: ref.verse, end: Math.max(ref.verse, end) };
}

export function createPlayingState(
  sourcePlaylists: SimplePlaylist[],
  /**
   * The tab playback is in, or how to find it. A session's tab is still being
   * set up when a joiner's playback starts, so it can only be found later.
   */
  tabSource: ReaderTab | null | (() => ReaderTab | null) = null,
  onFinish?: () => void,
  /**
   * Makes a reading state one of a compare step's passages after the first is
   * shown in, with what to call to be done with it.
   */
  createCompareReadingState?: (options: InitialBibleReadingOptions) => {
    readingState: BibleReadingState;
    dispose: () => void;
  }
) {
  const findTab = typeof tabSource === "function" ? tabSource : () => tabSource;
  // Untracked, so the effects that call it don't rerun as tabs come and go.
  const resolveTab = () => untracked(findTab);
  const playlists = signal<SimplePlaylist[]>(sourcePlaylists);
  const queue = signal<PlaylistItemData[]>(
    sourcePlaylists.flatMap((playlist) =>
      playlist.items.flatMap(expandCrossChapterItem)
    )
  );
  /**
   * The steps as their author made them, before the queue split the ones
   * covering several chapters. Their times are the author's, and add up to
   * what the playlist's page says. If the queue has had steps added or
   * removed, it's the queue itself.
   */
  const authoredSteps = computed<PlaylistItemData[]>(() => {
    const steps = playlists.value.flatMap((playlist) => playlist.items);
    return steps.flatMap(expandCrossChapterItem).length === queue.value.length
      ? steps
      : queue.value;
  });
  const currentIndex = signal<number>(queue.value.length > 0 ? 0 : -1);

  /** The item at `currentIndex`, or null when the queue is empty. */
  const currentItem = computed<PlaylistItemData | null>(
    () => queue.value[currentIndex.value] ?? null
  );
  const hasNext = computed(() => currentIndex.value < queue.value.length - 1);
  const hasPrevious = computed(() => currentIndex.value > 0);
  /**
   * True on the last item of a saved playlist, where `next()` reports the
   * playlist finished (via `onFinish`) instead of doing nothing. Ad-hoc queues,
   * like a reading plan's day, keep their own progress and have no link to
   * share, so they never finish this way.
   */
  const canFinish = computed(
    () =>
      !!onFinish &&
      queue.value.length > 0 &&
      currentIndex.value === queue.value.length - 1 &&
      !!playlists.value[0] &&
      isRecordedPlaylist(playlists.value[0])
  );
  /** Whether pressing next does anything: moves on, or finishes the playlist. */
  const canPressNext = computed(() => hasNext.value || canFinish.value);
  /**
   * Whether `onFinish` has run since playback last reached the last item. The
   * reader's own next controls (keyboard, swipe) finish the playlist once, then
   * hand back to chapter-by-chapter reading so they don't dead end on the
   * modal. A signal so the swipe preview, which `null`s out the finishing
   * swipe, reloads the real next chapter once it has been shown. Moving to any
   * other item re-arms it.
   */
  const finishPromptShown = signal(false);
  /**
   * Whether the current step's note is open: the desktop popover shown, or the
   * mobile sheet expanded. Every step starts with it open. While it is, the
   * passage stays highlighted; see `setNoteExpanded`.
   */
  const noteExpanded = signal(true);
  /**
   * The passage a note's link took the reader to, while it's showing that
   * rather than the step's own (see `visitReference`), else null. Playback
   * carries on meanwhile; `returnToStep` or moving to any step brings the
   * reader back.
   */
  const detour = signal<ReaderVerseRef | null>(null);
  const awayFromStep = computed(() => detour.value !== null);
  let lastIndex = currentIndex.peek();
  let lastItem = currentItem.peek();
  const disposeRearm = effect(() => {
    const index = currentIndex.value;
    const item = currentItem.value;
    if (index !== lastIndex) {
      lastIndex = index;
      finishPromptShown.value = false;
    }
    // By the item, not its index: a queue edit can shift the step's index
    // without changing the step, or put a different item at the same index.
    // Compared by content, since a shared session delivers the same queue as
    // new objects.
    if (!jsonEqual(item, lastItem)) {
      lastItem = item;
      noteExpanded.value = true;
    }
  });

  let decorationId: string | null = null;
  /**
   * Whether any step has been shown in the reader yet. Until one has, the
   * current step is shown even when the reader already sits on its chapter —
   * starting a playlist from the chapter its first passage is in must still
   * scroll to and highlight that passage.
   */
  let hasShownStep = false;
  /** See `disposeTabWatch`. */
  let showWhenTabFound = false;
  /**
   * Counts navigations (to a step, or to a passage a note links to), so one
   * that finishes loading its chapter after a newer one started leaves the
   * highlight alone rather than putting back a passage that's been left.
   */
  let navigationCount = 0;

  /** Pending removal of a noted passage's highlight after its note closed. */
  let noteClosedTimer: ReturnType<typeof setTimeout> | null = null;

  const disposeDecoration = () => {
    const tab = resolveTab();
    if (noteClosedTimer) {
      clearTimeout(noteClosedTimer);
      noteClosedTimer = null;
    }
    if (tab && decorationId) {
      tab.readingState.removeDecoration(decorationId);
      decorationId = null;
    }
  };

  /**
   * Highlights `item`'s verses in the reader. A passage with a note stays
   * highlighted for as long as its note is open; any other passage's highlight
   * fades on its own after a few seconds.
   */
  const emphasizeItem = (item: PlaylistItemData | null) => {
    const tab = resolveTab();
    // A compare step shows only its passages, so there's nothing to pick out.
    if (
      !tab ||
      item?.type !== "bible-verse" ||
      item.ref.verse == null ||
      item.compare
    ) {
      return;
    }
    disposeDecoration();
    const { ref } = item;
    const loadedChapter = tab.readingState.chapterData.value;
    const chapterDataMatches =
      loadedChapter?.book.id === ref.bookId &&
      loadedChapter?.chapter.number === ref.chapter;
    const endVerse = ref.toEndOfChapter
      ? chapterDataMatches
        ? loadedChapter.numberOfVerses
        : undefined
      : ref.endVerse;

    decorationId = emphasizeVerses(
      tab.readingState,
      {
        book: ref.bookId as BookId,
        chapter: ref.chapter,
        verse: ref.verse,
        endChapter: ref.endChapter,
        endVerse: endVerse,
      },
      undefined,
      {
        // Every participant in a shared session highlights the step for
        // themselves, and each one's highlight follows their own note.
        localOnly: true,
        ...(hasScriptureNote(item)
          ? {
              removeAfterMs: noteExpanded.peek()
                ? null
                : NOTE_CLOSED_HIGHLIGHT_MS,
            }
          : {}),
      }
    );
  };

  /**
   * Opens or closes the current step's note. Closing it lets the passage's
   * highlight fade after {@link NOTE_CLOSED_HIGHLIGHT_MS}; opening it again
   * brings the highlight back.
   */
  const setNoteExpanded = (expanded: boolean): void => {
    if (noteExpanded.peek() === expanded) {
      return;
    }
    noteExpanded.value = expanded;
    const item = currentItem.peek();
    if (!hasScriptureNote(item)) {
      return;
    }
    if (expanded) {
      // While away at a linked passage the step's verses aren't on screen;
      // they're highlighted again on the way back.
      if (!awayFromStep.peek()) {
        emphasizeItem(item);
      }
    } else if (decorationId && !noteClosedTimer) {
      const closing = decorationId;
      noteClosedTimer = setTimeout(() => {
        noteClosedTimer = null;
        if (decorationId === closing) {
          disposeDecoration();
        }
      }, NOTE_CLOSED_HIGHLIGHT_MS);
    }
  };

  /**
   * The reading states a compare step's passages after the first are shown
   * in, beside the tab's own, in order. Made as compare steps need them and
   * kept for later ones; a step with fewer passages lets the rest go.
   */
  const compareReadingStates = signal<readonly BibleReadingState[]>([]);
  let compareReadingStateDisposers: (() => void)[] = [];

  /**
   * Opens all of a compare step's passages: the first in the tab, the rest in
   * {@link compareReadingStates}. The reader shows just the passages from the
   * top, so none is scrolled to or highlighted.
   */
  const openComparePassages = async (
    item: ScripturePlaylistItem
  ): Promise<void> => {
    const tab = resolveTab();
    if (!tab) {
      return;
    }
    const translation =
      item.translationId ?? tab.readingState.translationId.peek();
    const [first, ...others] = comparePassages(item);
    const existing = compareReadingStates.peek();
    const kept = existing.slice(0, others.length);
    const surplus = compareReadingStateDisposers.slice(others.length);
    compareReadingStateDisposers = compareReadingStateDisposers.slice(
      0,
      others.length
    );
    const opening: Promise<void>[] = [];
    const states: BibleReadingState[] = [];
    others.forEach((ref, index) => {
      const open = kept[index];
      if (open) {
        states.push(open);
        opening.push(
          open.selectTranslationAndChapter(translation, ref.bookId, ref.chapter)
        );
      } else if (createCompareReadingState) {
        const created = createCompareReadingState({
          initialTranslationId: translation,
          initialBookId: ref.bookId,
          initialChapterNumber: ref.chapter,
        });
        compareReadingStateDisposers.push(created.dispose);
        states.push(created.readingState);
      }
    });
    if (
      states.length !== existing.length ||
      states.some((state, index) => state !== existing[index])
    ) {
      compareReadingStates.value = states;
    }
    // Only once the reader has stopped showing them.
    for (const dispose of surplus) {
      dispose();
    }
    await Promise.all([
      tab.readingState.selectTranslationAndChapter(
        translation,
        first!.bookId,
        first!.chapter
      ),
      ...opening,
    ]);
  };

  /**
   * Whether a compare step's passages after the first are each open beside
   * the tab's own: the same step can come back with a passage added, taken
   * out or moved (a peer's edited queue), which nothing else would notice.
   * True for any other step, and where there's nowhere to open them.
   */
  const comparePassagesOpen = (item: ScripturePlaylistItem): boolean => {
    if (!item.compare || !createCompareReadingState) {
      return true;
    }
    const others = comparePassages(item).slice(1);
    const open = compareReadingStates.peek();
    return (
      open.length === others.length &&
      others.every(
        (ref, index) =>
          open[index]!.bookId.peek() === ref.bookId &&
          open[index]!.chapterNumber.peek() === ref.chapter
      )
    );
  };

  const navigateToCurrentItem = async () => {
    const tab = resolveTab();
    const navigation = ++navigationCount;
    const item = currentItem.value;
    detour.value = null;
    // Cleared even when the new step isn't scripture: a noted passage's
    // highlight has no timer of its own and would otherwise outlast its step.
    disposeDecoration();
    if (!tab) {
      showWhenTabFound = item?.type === "bible-verse";
      return;
    }
    if (item?.type !== "bible-verse") {
      return;
    }
    hasShownStep = true;
    if (item.compare) {
      await openComparePassages(item);
      return;
    }
    const { ref, translationId } = item;

    // `translationId` is optional on the item; fall back to the tab's current
    // translation. `.peek()` avoids re-navigating when the tab changes it.
    // `ref.chapter` is the start of a chapter range, so a whole-chapter item
    // and a "John 1-3" range both open the first chapter. Verse items also
    // scroll to the start verse; chapter items have no verse to highlight.
    await tab.readingState.selectTranslationAndChapter(
      translationId ?? tab.readingState.translationId.peek(),
      ref.bookId,
      ref.chapter,
      ref.verse != null ? { scrollToVerse: ref.verse } : undefined
    );
    if (navigation !== navigationCount) {
      return;
    }
    emphasizeItem(item);
  };

  /**
   * Moves to a step, ending any detour in the same update, so a shared
   * session never sees the new step paired with the old detour (which would
   * send everyone to that passage before the step's).
   */
  const moveToStep = (index: number): void => {
    batch(() => {
      currentIndex.value = index;
      detour.value = null;
      // Even onto an identical item, which the rearm effect can't tell apart.
      noteExpanded.value = true;
    });
  };

  /**
   * Takes the reader to a passage the current step's note links to, without
   * leaving the playlist: the step, its note and the queue stay as they are,
   * and `returnToStep` brings the reader back. The linked passage gets the
   * usual brief highlight.
   */
  const visitReference = async (ref: ReaderVerseRef): Promise<void> => {
    const tab = resolveTab();
    if (!tab) {
      showWhenTabFound = true;
      return;
    }
    const navigation = ++navigationCount;
    // Only what locates the passage, so it syncs as plain, comparable JSON.
    const target: ReaderVerseRef = {
      book: ref.book,
      chapter: ref.chapter,
      ...(ref.verse != null ? { verse: ref.verse } : {}),
      ...(ref.endChapter != null ? { endChapter: ref.endChapter } : {}),
      ...(ref.endVerse != null ? { endVerse: ref.endVerse } : {}),
    };
    if (!jsonEqual(detour.peek(), target)) {
      detour.value = target;
    }
    disposeDecoration();
    await tab.readingState.selectTranslationAndChapter(
      tab.readingState.translationId.peek(),
      ref.book,
      ref.chapter,
      ref.verse != null ? { scrollToVerse: ref.verse } : undefined
    );
    // Gone elsewhere while the chapter was loading: to another passage or
    // step, or back from this one.
    if (navigation !== navigationCount || !awayFromStep.peek()) {
      return;
    }
    disposeDecoration();
    decorationId = emphasizeVerses(tab.readingState, target, undefined, {
      localOnly: true,
    });
  };

  /** Brings the reader back from a linked passage to the current step. */
  const returnToStep = (): Promise<void> => navigateToCurrentItem();

  /**
   * Advances to the next step. On the last item it calls `onFinish` when
   * `canFinish` allows, and is otherwise a no-op.
   */
  const next = async (): Promise<void> => {
    if (hasNext.value) {
      moveToStep(currentIndex.value + 1);
      await navigateToCurrentItem();
    } else if (canFinish.value) {
      finishPromptShown.value = true;
      onFinish?.();
    }
  };

  /** Goes back to the previous step. No-op at the start of the queue. */
  const previous = async (): Promise<void> => {
    if (hasPrevious.value) {
      moveToStep(currentIndex.value - 1);
      await navigateToCurrentItem();
    }
  };

  /** Jumps to the given index. No-op when the index is out of range. */
  const jumpTo = async (index: number): Promise<void> => {
    if (index >= 0 && index < queue.value.length) {
      moveToStep(index);
      await navigateToCurrentItem();
    }
  };

  /** Appends an item to the end of the queue. */
  const addToQueue = (item: PlaylistItemData): void => {
    queue.value = [...queue.value, ...expandCrossChapterItem(item)];
    if (currentIndex.value < 0) {
      currentIndex.value = 0;
    }
  };

  /**
   * Removes the item at the given index from the queue, keeping
   * `currentIndex` pointed at a sensible item. No-op when out of range.
   */
  const removeFromQueue = (index: number): void => {
    if (index < 0 || index >= queue.value.length) {
      return;
    }
    if (index === currentIndex.value) {
      // The step being shown is going away, so its highlight goes with it, as
      // does any detour its note's link started.
      disposeDecoration();
      detour.value = null;
    }
    const nextQueue = queue.value.filter((_, i) => i !== index);
    let nextIndex = currentIndex.value;
    if (index < nextIndex) {
      // A step before the current one was removed; shift to compensate.
      nextIndex -= 1;
    }
    // Together, so the step never briefly points at the wrong item.
    batch(() => {
      queue.value = nextQueue;
      currentIndex.value =
        nextQueue.length === 0
          ? -1
          : Math.max(0, Math.min(nextIndex, nextQueue.length - 1));
    });
  };

  /**
   * Moves an item within the queue, adjusting `currentIndex` so the
   * currently-playing item stays selected. No-op when either index is out of
   * range.
   */
  const reorderQueue = (from: number, to: number): void => {
    const length = queue.value.length;
    if (from < 0 || from >= length || to < 0 || to >= length || from === to) {
      return;
    }
    const nextQueue = [...queue.value];
    const [moved] = nextQueue.splice(from, 1);
    if (!moved) {
      return;
    }
    nextQueue.splice(to, 0, moved);

    const current = currentIndex.value;
    let nextIndex = current;
    if (current === from) {
      nextIndex = to;
    } else if (from < current && to >= current) {
      nextIndex = current - 1;
    } else if (from > current && to <= current) {
      nextIndex = current + 1;
    }
    // Together, so the step never briefly points at the wrong item.
    batch(() => {
      queue.value = nextQueue;
      currentIndex.value = nextIndex;
    });
  };

  /** Restarts playback from the first item. */
  const reset = async (): Promise<void> => {
    moveToStep(queue.value.length > 0 ? 0 : -1);
    await navigateToCurrentItem();
  };

  /**
   * Applies a full playback snapshot. Used by the playlist reading extension to
   * hydrate from and stay in sync with its serializable `data` (including a
   * queue changed by a session peer). Each field is written only when it
   * differs from the current value, so applying an inbound snapshot doesn't
   * re-trigger the outbound sync effect for unchanged fields.
   */
  // The chapter open kicked off by the latest `setState`. Callers that start
  // playback can await this so a loader stays up until the verse is actually
  // on screen, not merely until the extension has been enabled.
  let settled: Promise<void> = Promise.resolve();

  const setState = async (state: PlaylistReadingData): Promise<void> => {
    const tab = resolveTab();
    if (!jsonEqual(playlists.peek(), state.playlists)) {
      playlists.value = state.playlists;
    }
    const queueChanged = !jsonEqual(queue.peek(), state.queue);
    if (queueChanged) {
      queue.value = state.queue;
    }
    const clampedStep =
      state.queue.length > 0
        ? Math.min(Math.max(Math.floor(state.step), 0), state.queue.length - 1)
        : -1;
    const nextDetour = state.detour ?? null;
    const stepChanged = currentIndex.peek() !== clampedStep;
    const detourChanged = !jsonEqual(detour.peek(), nextDetour);
    // Together, so the outbound sync never sees the new step without its
    // detour and publishes the detour as cleared.
    batch(() => {
      currentIndex.value = clampedStep;
      if (detourChanged) {
        detour.value = nextDetour;
      }
    });
    let navigation: Promise<void> | null = null;
    if (nextDetour) {
      // Following a peer to a passage a note links to — or our own detour
      // coming back around, in which case the reader is already there.
      if (stepChanged || detourChanged) {
        navigation = visitReference(nextDetour);
      }
    } else if (stepChanged || detourChanged) {
      navigation = navigateToCurrentItem();
    } else {
      // Check if navigation is needed to display the current reference
      const current = currentItem.peek();
      if (current?.type === "bible-verse" && tab?.readingState) {
        if (
          !hasShownStep ||
          current.ref.bookId !== tab.readingState.bookId.peek() ||
          current.ref.chapter !== tab.readingState.chapterNumber.peek() ||
          !comparePassagesOpen(current)
        ) {
          navigation = navigateToCurrentItem();
        }
      }
    }
    if (navigation) {
      settled = navigation;
      await navigation;
    }
  };

  // A step (or a passage a note links to) asked for before the tab could be
  // found is shown once it can: a session's tab is set up after its playback
  // starts, and a compare step's second passage needs the tab to open in.
  const disposeTabWatch = effect(() => {
    if (findTab() && showWhenTabFound) {
      showWhenTabFound = false;
      untracked(() => {
        const away = detour.peek();
        void (away ? visitReference(away) : navigateToCurrentItem());
      });
    }
  });

  const whenSettled = (): Promise<void> => settled;

  /** Tears down the navigation effect. Call when playback ends or is replaced. */
  const dispose = (): void => {
    disposeRearm();
    disposeTabWatch();
    disposeDecoration();
    for (const dispose of compareReadingStateDisposers) {
      dispose();
    }
    compareReadingStateDisposers = [];
    compareReadingStates.value = [];
  };

  return {
    playlists,
    queue,
    authoredSteps,
    currentIndex,
    currentItem,
    hasNext,
    hasPrevious,
    canFinish,
    canPressNext,
    finishPromptShown: finishPromptShown as ReadonlySignal<boolean>,
    noteExpanded: noteExpanded as ReadonlySignal<boolean>,
    setNoteExpanded,
    awayFromStep: awayFromStep as ReadonlySignal<boolean>,
    compareReadingStates: compareReadingStates as ReadonlySignal<
      readonly BibleReadingState[]
    >,
    detour: detour as ReadonlySignal<ReaderVerseRef | null>,
    visitReference,
    returnToStep,
    /** The tab playback is in, once it can be found (see `tabSource`). */
    get tab() {
      return findTab();
    },
    next,
    previous,
    jumpTo,
    addToQueue,
    removeFromQueue,
    reorderQueue,
    reset,
    setState,
    whenSettled,
    dispose,
  };
}

/**
 * What playback a URL asks for: the playlist `locator` and the 0-based queue
 * `stepIndex` (null when it names none). Read from a playing playlist's path,
 * `/{lang}/playlist/{locator}/{title}/{step}` (whose step is 1-based), or
 * from the `?playlist=`/`?playlistStep=` params that ad-hoc queues (a reading
 * plan's day) still use and old links carried. Null when the URL asks for no
 * playback, including a playlist's own page without a step.
 */
export function playbackRequestFromUrl(
  url: URL,
  basePath: string
): { locator: string; stepIndex: number | null } | null {
  const page = parsePlaylistPagePath(url.pathname, basePath);
  if (page) {
    return page.step != null
      ? { locator: page.locator, stepIndex: page.step - 1 }
      : null;
  }
  const locator = url.searchParams.get("playlist");
  if (!locator) {
    return null;
  }
  const step = url.searchParams.get("playlistStep");
  return {
    locator,
    stepIndex: step === null ? null : Math.floor(parseNumber(step, 0)),
  };
}

/** One dialog for "this playlist will pause Audio Reader", so a second click updates it instead of stacking another. */
const PLAYLIST_PAUSE_AUDIO_MODAL_ID = "playlist-pause-audio-reader";

function PauseAudioReaderConfirm(props: {
  onCancel: () => void;
  onPlay: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="sb-confirm-delete">
      <p className="sb-confirm-delete-message">
        {t("pause-audio-for-playlist-message", {
          defaultValue:
            "Playing this playlist will pause Audio Reader. When the playlist ends, its controls come back paused where you left off.",
        })}
      </p>
      <div className="sb-confirm-delete-actions">
        <Button variant="secondary" onClick={props.onCancel}>
          {t("cancel")}
        </Button>
        <Button variant="primary" onClick={props.onPlay}>
          {t("play-playlist", { defaultValue: "Play playlist" })}
        </Button>
      </div>
    </div>
  );
}

/** Id under which the playlist-editing tools are registered with `ChatsManager`. */
const PLAYLIST_EDITOR_CHAT_CONTEXT_ID = "playlist-editor";

export function createPlaylistManager(
  os: CasualOSManager,
  login: LoginManager,
  tabs: TabsManager,
  navigation: NavigationManager,
  isMobile: ReadonlySignal<boolean>,
  modals: ModalManager,
  i18n: I18nManager,
  readingExtensionManager: BibleReadingExtensionManager,
  discover: DiscoverManager,
  chats: ChatsManager,
  audioPlayback: Pick<AudioPlaybackManager, "controllerFor">,
  initialPlaylistPageSeed?: PlaylistPageSeed,
  options: {
    /**
     * Limits how many friends' reads run at once. Shared with the other
     * managers that read friends' content, so one limit covers them all.
     * Omitted means a limit of this manager's own.
     */
    friendReads?: FriendReadLimiter;
    /**
     * Asks the user for a chapter (the reader's book selector), calling
     * `onPick` with the one they choose. Nothing is called if they back out.
     * Omitted means new scripture steps start on the chapter being read.
     */
    pickChapter?: (
      onPick: (bookId: string, chapter: number) => void,
      /** The book to start in, when it isn't the one being read. */
      bookId?: string
    ) => void;
    /**
     * The Custom Branding the app already has, so crediting a library's
     * playlist to it doesn't read it again.
     */
    findLoadedCustomization?: LoadedCustomizationLookup;
    /**
     * Loads a chapter, to count the words a scripture step has to read.
     * Omitted means its time is estimated from how many verses it has.
     */
    loadChapter?: (
      translationId: string,
      bookId: string,
      chapter: number
    ) => Promise<TranslationBookChapter>;
  } = {}
) {
  const initialPlaybackRequest = playbackRequestFromUrl(
    navigation.initialUrl,
    navigation.basePath
  );
  /**
   * The playlist the initial URL asked to play, until that load settles.
   * Bridges the gap before playback starts, so the URL sync doesn't take the
   * not-yet-playing state for a request to stop.
   */
  const initialPlaylistLocator = signal(
    initialPlaybackRequest?.locator ?? null
  );
  const userPlaylists = signal<Playlist[]>([]);
  /** Latest play per playlist for the signed-in user, newest first. */
  const userPlaylistHistory = signal<PlaylistPlayHistory[]>([]);

  // view/isDiscoverOpen are owned by DiscoverManager now; these are local
  // aliases so the rest of this function keeps working unchanged.
  const view = discover.view;
  const isDiscoverOpen = discover.isDiscoverOpen;

  /**
   * Set while Discover covers the phone playlist editor, which isn't a pane
   * and so is still open beneath it: the editor keeps its draft, step and URL
   * rather than closing back to where it opened from.
   */
  const editorBehindDiscover = signal(false);
  /** Whether the editor is open, shown or beneath Discover. */
  const isEditorViewOpen = (): boolean =>
    view.value === "create_playlist" ||
    (view.value === "discover" && editorBehindDiscover.value);

  /** The playlist currently being edited/created in the pane, or null. */
  const editingPlaylist = signal<Playlist | null>(null);
  /** Copy of the draft when the editor opened, for unsaved-change detection. */
  const editingPlaylistBaseline = signal<Playlist | null>(null);
  /**
   * Returns to the screen that opened the editor, once the user backs out of
   * it. Null when the editor was opened from the Discover pane itself.
   */
  const editingPlaylistOnBack = signal<(() => void) | null>(null);

  /**
   * The step open in the editor, as an index into the draft; -1 for none,
   * which is the editor's list of steps. The editor opens on that list, and a
   * step opened from it is a page of its own that Back returns from.
   */
  const editorStepIndex = signal(-1);
  /**
   * The open "Add a step" menu and the step new ones go after (-1 puts them
   * first), or null while it's closed.
   */
  const editorAddMenu = signal<{ afterIndex: number } | null>(null);
  /** The scripture step whose verses are being re-picked in the reader. */
  const editorVersePickIndex = signal<number | null>(null);
  /**
   * Phone only: whether the sheet for the playlist's title, description and
   * cover is open.
   */
  const editorDetailsSheetOpen = signal(false);
  /** Phone only: whether the sheet for the open step's settings is open. */
  const editorStepSettingsOpen = signal(false);

  /**
   * Set for the editor's next URL write when it shouldn't cost a Back entry:
   * the open step moving because steps were added or removed around it, or the
   * URL being brought in line with what it already asked for.
   */
  let replaceEditorUrlWrite = false;
  const replaceNextEditorUrlWrite = () => {
    replaceEditorUrlWrite = true;
    queueMicrotask(() => {
      replaceEditorUrlWrite = false;
    });
  };

  const resetEditorUi = () => {
    batch(() => {
      editorStepIndex.value = -1;
      editorAddMenu.value = null;
      editorVersePickIndex.value = null;
      editorDetailsSheetOpen.value = false;
      editorStepSettingsOpen.value = false;
    });
  };

  /**
   * The reading state playback is bound to: the shared-session tab if one
   * exists (so session participants converge on it), otherwise the selected
   * tab. Every playback operation and the URL sync target THIS tab only, so
   * playback on other tabs is never disturbed — switching tabs just changes
   * which reading state the UI reflects, it never stops or starts playback.
   */
  const activeTab = computed<ReaderTab | null>(
    () =>
      tabs.tabs.value.find((tab) => tab.id === tabs.selectedTabId.value) ?? null
  );

  const chapterWordCounts = options.loadChapter
    ? createChapterWordCounts(options.loadChapter)
    : null;

  /**
   * The chapters a step's passages cover, one ref each, and the translation
   * they're read in. Null for a step whose words aren't counted.
   */
  const countedChapters = (item: ScripturePlaylistItem) => {
    const translationId =
      item.translationId ?? activeTab.value?.readingState.translationId.value;
    if (!translationId) {
      return null;
    }
    const refs = comparePassages(item).flatMap((ref) =>
      expandCrossChapterItem({ type: "bible-verse", ref }).flatMap((piece) =>
        piece.type === "bible-verse" ? [piece.ref] : []
      )
    );
    return refs.length <= MAX_COUNTED_CHAPTERS
      ? refs.map((ref) => ({
          ref,
          translationId,
          key: `${translationId}/${ref.bookId}/${ref.chapter}`,
        }))
      : null;
  };

  /**
   * {@link countedChapters} with each one's words counted (see
   * {@link createChapterWordCounts}), loading those whose key `mayLoad` allows.
   */
  const scriptureWordCounts = (
    item: ScripturePlaylistItem,
    mayLoad: (key: string) => boolean
  ) =>
    (chapterWordCounts &&
      countedChapters(item)?.map(({ ref, translationId, key }) => ({
        ref,
        counts: chapterWordCounts.get(
          translationId,
          ref.bookId,
          ref.chapter,
          mayLoad(key)
        ),
      }))) ??
    null;

  /**
   * How long a step's passages take to read, from the words in their verses in
   * the translation it's read in. Until those load (or when they can't), it's
   * what a reading plan would say: an estimate from how many verses there are.
   */
  const estimatePassageMinutes = (
    item: ScripturePlaylistItem,
    mayLoad: (key: string) => boolean
  ): number => {
    const chapters = scriptureWordCounts(item, mayLoad);
    let words: number | null = chapters ? 0 : null;
    for (const { ref, counts } of chapters ?? []) {
      if (!counts || counts === "failed") {
        words = null;
        break;
      }
      const span = passageVerses(ref, {
        bookId: ref.bookId,
        chapter: ref.chapter,
        numberOfVerses: Infinity,
      });
      for (const [verse, count] of counts) {
        if (!span || (verse >= span.start && verse <= span.end)) {
          words = (words ?? 0) + count;
        }
      }
    }
    return words !== null
      ? words / READING_WORDS_PER_MINUTE
      : estimateReadingMinutes(
          comparePassages(item).map((ref) => ({
            item: { type: "bible-verse", ref },
          })),
          bookLengthResolver(
            activeTab.value?.readingState.translationBooks.value?.books ?? []
          )
        );
  };

  /**
   * {@link estimatePassageMinutes} for one step on its own. Reactive, so
   * what's showing the time is updated once the step's text has loaded.
   */
  const estimateScriptureMinutes: EstimateScriptureMinutes = (item) =>
    estimatePassageMinutes(item, () => true);

  /**
   * An {@link estimateScriptureMinutes} for showing the times of `steps`
   * together, which loads at most {@link MAX_COUNTED_CHAPTERS_IN_LIST} of
   * their chapters: the first ones without a time from their author.
   */
  const scriptureEstimatorFor = (
    steps: readonly PlaylistItemData[]
  ): EstimateScriptureMinutes => {
    const loadable = new Set<string>();
    for (const step of steps) {
      if (step.type !== "bible-verse" || step.minutes != null) {
        continue;
      }
      const withStep = new Set(loadable);
      countedChapters(step)?.forEach(({ key }) => withStep.add(key));
      if (withStep.size <= MAX_COUNTED_CHAPTERS_IN_LIST) {
        withStep.forEach((key) => loadable.add(key));
      }
    }
    return (item) => estimatePassageMinutes(item, (key) => loadable.has(key));
  };

  /**
   * Whether a step's {@link estimateScriptureMinutes} is about to change, as
   * the text it's counted from is still loading. Reactive. False once any of
   * it has failed to load, since the estimate is then all there is.
   */
  const isScriptureEstimateLoading = (item: ScripturePlaylistItem): boolean => {
    const chapters = scriptureWordCounts(item, () => true) ?? [];
    return (
      chapters.some(({ counts }) => counts === null) &&
      !chapters.some(({ counts }) => counts === "failed")
    );
  };

  const linkPreviews = createLinkPreviewLoader(
    (url) => os.getLinkPreview(url, i18n.language.peek()),
    {
      fetch: fetchMediaDuration,
      apply: (url, durationSeconds) => {
        const current = editingPlaylist.peek();
        if (!current) {
          return;
        }
        editingPlaylist.value = {
          ...current,
          items: current.items.map((item) =>
            withMediaDuration(item, url, durationSeconds)
          ),
        };
      },
    }
  );

  /**
   * Fetches a preview for a link item just saved into the edited playlist and
   * swaps it in. Matches by object identity, so an item edited or removed
   * while the fetch was in flight is left alone.
   */
  const requestEditingItemPreview = (item: PlaylistItemData) => {
    // A video step still waiting for its link has nothing to preview.
    if (item.type === "link" && !URL.canParse(item.url)) {
      return;
    }
    linkPreviews.request(item, (original, previewed) => {
      const current = editingPlaylist.peek();
      if (!current) {
        return;
      }
      editingPlaylist.value = {
        ...current,
        items: current.items.map((existing) =>
          existing === original ? previewed : existing
        ),
      };
    });
  };

  /**
   * Id of the history row being written for the active play session, or null
   * when nothing is being tracked (signed out, `history: false`, or idle).
   */
  const activePlayHistoryId = signal<string | null>(null);
  const activePlayHistoryStartedAtMs = signal<number | null>(null);

  /**
   * The open step while it's scripture, as a key that only changes when the
   * passage the reader should show does — typing a note into the step leaves
   * it alone, so the reader isn't sent back to the passage on every keystroke.
   */
  const editorScriptureKey = computed<string | null>(() => {
    const tab = activeTab.value;
    const item = editingPlaylist.value?.items[editorStepIndex.value];
    // A compare step is edited in its own editor, not over the reader.
    if (!tab || item?.type !== "bible-verse" || item.compare) {
      return null;
    }
    return JSON.stringify([tab.id, item.ref, item.translationId ?? null]);
  });

  let editorDecoration: { tab: ReaderTab; id: string } | null = null;
  let editorNavigationCount = 0;
  /**
   * True while the editor itself is taking the reader to the open step's
   * passage, so that trip isn't taken for the reader moving elsewhere.
   */
  const editorNavigating = signal(false);
  const clearEditorDecoration = () => {
    if (editorDecoration) {
      editorDecoration.tab.readingState.removeDecoration(editorDecoration.id);
      editorDecoration = null;
    }
  };

  // Opens the open scripture step's chapter in the selected tab and
  // highlights its verses, dimming the rest of the chapter around them.
  effect(() => {
    const key = editorScriptureKey.value;
    const navigation = ++editorNavigationCount;
    untracked(() => {
      clearEditorDecoration();
      const tab = activeTab.peek();
      const item = editingPlaylist.peek()?.items[editorStepIndex.peek()];
      if (!key || !tab || item?.type !== "bible-verse") {
        editorNavigating.value = false;
        return;
      }
      const { ref } = item;
      editorNavigating.value = true;
      void (async () => {
        try {
          await tab.readingState.selectTranslationAndChapter(
            item.translationId ?? tab.readingState.translationId.peek(),
            ref.bookId,
            ref.chapter,
            {
              ...(ref.verse != null ? { scrollToVerse: ref.verse } : {}),
              // Opening the step already made its history entry (its place
              // in the URL); the reader moving to it belongs to that entry.
              replace: true,
            }
          );
        } finally {
          if (navigation === editorNavigationCount) {
            editorNavigating.value = false;
          }
        }
        if (navigation !== editorNavigationCount || ref.verse == null) {
          return;
        }
        // A range running into later chapters is highlighted through the end
        // of the one on screen.
        const lastVerse =
          ref.endChapter != null && ref.endChapter > ref.chapter
            ? (tab.readingState.chapterData.peek()?.numberOfVerses ?? ref.verse)
            : (ref.endVerse ?? ref.verse);
        const verses: number[] = [];
        for (let verse = ref.verse; verse <= lastVerse; verse++) {
          verses.push(verse);
        }
        editorDecoration = {
          tab,
          // The reader's usual diminish (as when playback shows a passage):
          // the rest of the chapter fades, with no fill behind the passage.
          // The editor's own classes ride along for its layout.
          id: tab.readingState.decorateVerses(ref.bookId, ref.chapter, verses, {
            className:
              "sb-verse-decoration-diminish sb-playlist-editor-step-verse",
            containerClassName:
              "sb-chapter-decoration-diminish sb-playlist-editor-step-chapter",
            localOnly: true,
          }),
        };
      })();
    });
  });

  /**
   * The chapter the reader has moved to, by its own navigation, when it isn't
   * the open scripture step's: the chapter Apply would give the step. Null
   * while the reader is on the step's passage (any chapter of a range running
   * across chapters), or while verses are being picked.
   */
  const editorChapterChange = computed<{
    bookId: string;
    chapter: number;
  } | null>(() => {
    if (editorNavigating.value || editorVersePickIndex.value !== null) {
      return null;
    }
    const item = editingPlaylist.value?.items[editorStepIndex.value];
    if (item?.type !== "bible-verse" || item.compare) {
      return null;
    }
    const readingState = activeTab.value?.readingState;
    const bookId = readingState?.bookId.value;
    const chapter = readingState?.chapterNumber.value;
    if (!bookId || !chapter) {
      return null;
    }
    const { ref } = item;
    const lastChapter = Math.max(ref.endChapter ?? ref.chapter, ref.chapter);
    if (
      bookId === ref.bookId &&
      chapter >= ref.chapter &&
      chapter <= lastChapter
    ) {
      return null;
    }
    return { bookId, chapter };
  });

  /** Points the open scripture step at the whole chapter the reader is on. */
  const applyEditorChapterChange = (): void => {
    const change = editorChapterChange.peek();
    const index = editorStepIndex.peek();
    const item = editingPlaylist.peek()?.items[index];
    if (!change || item?.type !== "bible-verse") {
      return;
    }
    updateEditingPlaylistItem(index, {
      ...item,
      ref: { bookId: change.bookId, chapter: change.chapter },
    });
  };

  /**
   * The verses picked in the reader for the step in `editorVersePickIndex`,
   * as the reference Apply would give it, or null before any are picked.
   */
  const editorVersePickRef = computed<VerseRef | null>(() => {
    if (editorVersePickIndex.value === null) {
      return null;
    }
    const selected = activeTab.value?.readingState.selectedVerses.value ?? [];
    const first = selected[0];
    if (!first) {
      return null;
    }
    const numbers = selected
      .filter(
        (s) =>
          s.bookId === first.bookId && s.chapterNumber === first.chapterNumber
      )
      .map((s) => s.verse.number)
      .sort((a, b) => a - b);
    const start = numbers[0]!;
    const end = numbers[numbers.length - 1]!;
    return {
      bookId: first.bookId,
      chapter: first.chapterNumber,
      verse: start,
      ...(end > start ? { endVerse: end } : {}),
    };
  });

  /**
   * The passage Apply would give the open scripture step: the verses being
   * picked for it, or the chapter the reader has moved to. Null when there's
   * nothing to apply.
   */
  const editorPendingRef = computed<VerseRef | null>(() =>
    editorVersePickIndex.value === editorStepIndex.value
      ? editorVersePickRef.value
      : editorChapterChange.value
  );

  // Picking verses in the reader while a scripture step is open is how its
  // passage is changed: the first verse picked starts it, and Apply in the
  // pick bar ends it, as does deselecting every verse.
  effect(() => {
    const selected =
      activeTab.value?.readingState.selectedVerses.value.length ?? 0;
    untracked(() => {
      if (selected === 0) {
        if (editorVersePickIndex.peek() !== null) {
          editorVersePickIndex.value = null;
        }
        return;
      }
      const index = editorStepIndex.peek();
      const item = editingPlaylist.peek()?.items[index];
      if (
        selected > 0 &&
        item?.type === "bible-verse" &&
        !item.compare &&
        editorVersePickIndex.peek() === null
      ) {
        editorVersePickIndex.value = index;
      }
    });
  });

  /**
   * The playback state shown in the UI, or null when the active tab isn't
   * playing. Derived (not stored): playback lives inside the active reading
   * state's playlist-extension enablement, so this reads the live
   * `PlayingState` off that runtime. Switching the selected tab recomputes
   * this — it does not tear anything down.
   */
  /**
   * True from the moment a playlist is asked to play until its first item is
   * on screen. Fetching the playlist and opening the chapter both count —
   * that gap is when the UI shows a loader.
   */
  const openingPlayback = signal(false);
  let openingGeneration = 0;

  const beginOpeningPlayback = () => {
    openingGeneration += 1;
    openingPlayback.value = true;
    return openingGeneration;
  };

  const finishOpeningPlayback = (generation: number) => {
    if (generation === openingGeneration) {
      openingPlayback.value = false;
    }
  };

  const playing = computed<PlayingState | null>(() => {
    const runtime = activeTab.value?.readingState.enabledExtensions.value.find(
      (r) => r.id === PLAYLIST_READING_EXTENSION_ID
    );
    return runtime
      ? (runtime.instance as PlaylistReadingExtensionInstance).playingState
      : null;
  });

  const actualView = computed(() =>
    discover.resolveActualView(!!playing.value)
  );

  const availablePlaylists = computed(() => {
    return userPlaylists;
  });

  /**
   * Opens a step from the list of steps. On a phone the list fills the
   * screen, so it is put away to show the step.
   */
  const openQueueItem = (index: number): void => {
    const state = playing.peek();
    if (!state) {
      return;
    }
    if (isMobile.peek()) {
      view.value = null;
    }
    if (index !== state.currentIndex.peek()) {
      void state.jumpTo(index);
    }
  };

  const savePlaylist = async (playlist: Playlist) => {
    const write = async () => {
      const result = await os.recordData(
        playlist.recordName,
        playlist.id,
        playlist,
        {
          marker: playlistMarker(playlist),
        }
      );
      // A library's playlist is saved from its screen, which reports a
      // refused write instead of showing it as saved.
      if (isContentLibraryRecord(playlist.recordName) && !result.success) {
        throw new Error(`Failed to save playlist: ${result.errorCode}`);
      }
    };
    if (!isContentLibraryRecord(playlist.recordName)) {
      await write();
      return;
    }
    // Discover shows it beside its passages, so their chapters follow.
    await saveCollection(
      contentStoreFor(os),
      playlist.recordName,
      playlist.id,
      playlist,
      write
    );
  };

  const savePlayHistory = async (entry: PlaylistPlayHistory) => {
    const parsed = PlaylistPlayHistorySchema.parse(entry);
    await os.recordData(parsed.recordName, parsed.id, parsed, {
      marker: PLAYLIST_PLAY_HISTORY_MARKER,
    });
  };

  const erasePlayHistory = async (
    entry: PlaylistPlayHistory
  ): Promise<void> => {
    try {
      await os.eraseData(entry.recordName, entry.id);
    } catch (error) {
      console.error("Failed to erase playlist play history:", error);
    }
  };

  /**
   * Drops every history row that is not in `keep`, both in memory (caller
   * updates the signal) and best-effort on the backend. Used after load and
   * after starting a play so leftover sessions for the same playlist (and
   * overflow past the retention cap) never accumulate.
   */
  const prunePlayHistoryOutside = (
    all: PlaylistPlayHistory[],
    keep: PlaylistPlayHistory[]
  ): void => {
    const keepIds = new Set(keep.map((entry) => entry.id));
    for (const entry of all) {
      if (!keepIds.has(entry.id)) {
        void erasePlayHistory(entry);
      }
    }
  };

  const loadPlayHistory = async (
    recordName: string
  ): Promise<PlaylistPlayHistory[]> => {
    // Paginate through every page — a single `listDataByMarker` page is ordered
    // by record address (random UUID), not by recency, so recent plays would
    // silently disappear once history grew past one page.
    const records = await os.listAllDataByMarker(
      recordName,
      PLAYLIST_PLAY_HISTORY_MARKER
    );
    if (records.success === false) {
      throw new Error("Failed to list playlist play history");
    }
    const all = records.items
      .map((record) => PlaylistPlayHistorySchema.safeParse(record.data))
      .filter((r) => r.success)
      .map((r) => r.data);
    const retained = retainPlaylistPlayHistory(all);
    prunePlayHistoryOutside(all, retained);
    return retained;
  };

  const upsertLocalPlayHistory = (entry: PlaylistPlayHistory) => {
    // `.peek()` so callers inside playback effects don't subscribe to the list
    // they are writing (that would trip Preact's cycle detection).
    const key = playlistPlayHistoryKey(entry);
    const without = userPlaylistHistory
      .peek()
      .filter((e) => e.id !== entry.id && playlistPlayHistoryKey(e) !== key);
    userPlaylistHistory.value = retainPlaylistPlayHistory([entry, ...without]);
  };

  /**
   * Writes progress for a history row. Skips the backend write when only the
   * wall-clock duration moved (idle parked on one step) — those are refreshed
   * locally for the Discover accordion and flushed for real on stop / step
   * change. Persistence is otherwise best-effort.
   */
  const persistPlayHistoryPatch = async (
    id: string,
    startedAtMs: number,
    patch: {
      currentStep: number;
      totalSteps: number;
      lastItem: PlaylistItemData | null;
      endedAtMs?: number | null;
    }
  ): Promise<void> => {
    const existing = userPlaylistHistory.peek().find((e) => e.id === id);
    if (!existing) {
      return;
    }
    const now = Date.now();
    // Playing the same playlist again reopens this row before a just-queued
    // finalize write lands; skip that stale "ended" patch so it cannot close
    // the session we just started.
    if (patch.endedAtMs != null && activePlayHistoryId.peek() === id) {
      return;
    }
    const endedAtMs =
      patch.endedAtMs !== undefined ? patch.endedAtMs : existing.endedAtMs;
    const durationMs = Math.max(0, (endedAtMs ?? now) - startedAtMs);
    const next: PlaylistPlayHistory = {
      ...existing,
      currentStep: patch.currentStep,
      totalSteps: patch.totalSteps,
      lastItem: patch.lastItem,
      endedAtMs: endedAtMs ?? null,
      durationMs,
      updatedAtMs: now,
    };

    const stepUnchanged =
      existing.currentStep === patch.currentStep &&
      existing.totalSteps === patch.totalSteps &&
      jsonEqual(existing.lastItem, patch.lastItem);
    const ending =
      patch.endedAtMs !== undefined && patch.endedAtMs !== existing.endedAtMs;

    // Always keep the in-memory row fresh for the accordion; only hit the
    // network when the user actually advanced or the session ended.
    upsertLocalPlayHistory(next);
    if (!ending && stepUnchanged) {
      return;
    }
    try {
      await savePlayHistory(next);
    } catch (error) {
      console.error("Failed to save playlist play history:", error);
    }
  };

  const patchActivePlayHistory = async (patch: {
    currentStep: number;
    totalSteps: number;
    lastItem: PlaylistItemData | null;
    endedAtMs?: number | null;
  }): Promise<void> => {
    const id = activePlayHistoryId.peek();
    const startedAtMs = activePlayHistoryStartedAtMs.peek();
    if (!id || startedAtMs == null) {
      return;
    }
    await persistPlayHistoryPatch(id, startedAtMs, patch);
  };

  /**
   * Opens (or resets) the single history row for this playlist. Playing again
   * overwrites that row with the current session so Discover shows latest
   * progress, not a log of every play. Local list updates first so Discover
   * can show it immediately; the CasualOS write is best-effort. Leftover
   * rows for the same playlist and overflow past the retention cap are erased.
   */
  const beginPlayHistory = async (
    playlist: SimplePlaylist & Pick<Playlist, "recordName">,
    queue: PlaylistItemData[],
    step: number
  ): Promise<void> => {
    const userId = login.userId.peek();
    if (!userId) {
      return;
    }
    const now = Date.now();
    const previous = userPlaylistHistory.peek();
    const existing = previous.find(
      (entry) =>
        playlistPlayHistoryKey(entry) ===
        playlistPlayHistoryKey({
          playlistRecordName: playlist.recordName,
          playlistId: playlist.id,
        })
    );
    const entry = PlaylistPlayHistorySchema.parse({
      id: existing?.id ?? `playlist_history_${uuid()}`,
      recordName: userId,
      userId,
      playlistId: playlist.id,
      playlistRecordName: playlist.recordName,
      playlistTitle: playlist.title,
      playlistDescription: playlist.description,
      playlistHeroImageUrl: playlist.heroImageUrl ?? null,
      previousHistoryId: null,
      totalSteps: queue.length,
      currentStep: step,
      lastItem: queue[step] ?? null,
      startedAtMs: now,
      endedAtMs: null,
      durationMs: 0,
      createdAtMs: existing?.createdAtMs ?? now,
      updatedAtMs: now,
    });
    activePlayHistoryId.value = entry.id;
    activePlayHistoryStartedAtMs.value = now;

    const nextList = retainPlaylistPlayHistory([entry, ...previous]);
    userPlaylistHistory.value = nextList;
    prunePlayHistoryOutside([entry, ...previous], nextList);

    try {
      await savePlayHistory(entry);
    } catch (error) {
      console.error("Failed to save playlist play history:", error);
    }
  };

  /**
   * Snapshots the current active history session (if any), clears the active
   * pointers immediately, then persists the ended row. Clearing first avoids
   * racing a follow-up `beginPlayHistory` that would otherwise see the old id.
   */
  const finalizeActivePlayHistory = (): void => {
    const id = activePlayHistoryId.peek();
    const startedAtMs = activePlayHistoryStartedAtMs.peek();
    const playingState = playing.peek();
    activePlayHistoryId.value = null;
    activePlayHistoryStartedAtMs.value = null;
    if (!id || startedAtMs == null) {
      return;
    }
    const step = playingState?.currentIndex.peek() ?? -1;
    const queue = playingState?.queue.peek() ?? [];
    void persistPlayHistoryPatch(id, startedAtMs, {
      currentStep: step,
      totalSteps: queue.length,
      lastItem: queue[step] ?? null,
      endedAtMs: Date.now(),
    });
  };

  const isHistoryForPlaylist = (
    entry: PlaylistPlayHistory,
    playlist: Pick<Playlist, "id" | "recordName">
  ): boolean =>
    entry.playlistId === playlist.id &&
    entry.playlistRecordName === playlist.recordName;

  /**
   * Drops matching history rows from memory and the backend. Clears the
   * active session pointer first when it points at a dropped row so an
   * in-flight finalize cannot resurrect it.
   */
  const dropPlayHistoryForPlaylist = (
    playlist: Pick<Playlist, "id" | "recordName">
  ): void => {
    const matching = userPlaylistHistory
      .peek()
      .filter((entry) => isHistoryForPlaylist(entry, playlist));
    if (matching.some((entry) => entry.id === activePlayHistoryId.peek())) {
      activePlayHistoryId.value = null;
      activePlayHistoryStartedAtMs.value = null;
    }
    userPlaylistHistory.value = userPlaylistHistory
      .peek()
      .filter((entry) => !isHistoryForPlaylist(entry, playlist));
    for (const entry of matching) {
      void erasePlayHistory(entry);
    }
  };

  /**
   * Removes one play session from Discover history. Playback itself is left
   * running if this was the active row; only tracking stops.
   */
  const removePlayHistory = async (
    entry: PlaylistPlayHistory
  ): Promise<void> => {
    if (activePlayHistoryId.peek() === entry.id) {
      activePlayHistoryId.value = null;
      activePlayHistoryStartedAtMs.value = null;
    }
    userPlaylistHistory.value = userPlaylistHistory
      .peek()
      .filter((existing) => existing.id !== entry.id);
    await erasePlayHistory(entry);
  };

  /**
   * Reports a playlist analytics event for each given playlist, tagging
   * whether the current user authored it. Used to distinguish playback by the
   * creator from playback by someone the playlist was shared with. Accepts
   * `SimplePlaylist` (an unsaved playlist, e.g. an AI-generated one played
   * before it's ever recorded) as well as a full `Playlist` — an unsaved
   * playlist has no `authorUserId` on record, so it's attributed to the
   * current user, the only one who could have been playing it.
   * `extraProperties` are merged in on top of the common `playlistId`/
   * `playlistLocator`/`isCreator` fields, so every playlist event stays
   * queryable by the same base shape in PostHog.
   */
  const capturePlaylistEvent = (
    eventName: string,
    playlists: SimplePlaylist[],
    extraProperties: Record<string, unknown> = {}
  ): void => {
    if (typeof posthog === "undefined" || !posthog) {
      return;
    }
    const userId = login.userId.peek();
    for (const playlist of playlists) {
      const authorUserId = playlist.authorUserId;
      posthog.capture(eventName, {
        playlistId: playlist.id,
        playlistLocator: getPlaylistLocator(playlist),
        isCreator: authorUserId == null || authorUserId === userId,
        ...extraProperties,
      });
    }
  };

  /**
   * Permanently deletes a playlist: erases its record, drops it from
   * `userPlaylists`, clears matching play-history rows, and clears any
   * edit/playback state that referenced it.
   */
  const deletePlaylist = async (playlist: Playlist): Promise<void> => {
    const result = await os.eraseData(playlist.recordName, playlist.id);
    if (!result.success) {
      console.error("Failed to delete playlist:", result);
      throw new Error(`Failed to delete playlist: ${result.errorCode}`);
    }
    userPlaylists.value = userPlaylists.value.filter(
      (p) => p.id !== playlist.id
    );
    if (editingPlaylist.peek()?.id === playlist.id) {
      cancelEditingPlaylist();
    }
    const wasPlaying = !!playing
      .peek()
      ?.playlists.peek()
      .some((p) => p.id === playlist.id);
    // Drop history before stopPlaying so finalize cannot write the rows back.
    dropPlayHistoryForPlaylist(playlist);
    if (wasPlaying) {
      stopPlaying();
    }
  };

  const listPlaylists = async (recordName: string, onPage?: () => void) => {
    // Every page: the server's paging stores return ten records at a time.
    const records = await listAllByAddress(
      (lastAddress) =>
        os.listDataByMarker(recordName, "publicRead:playlists", lastAddress),
      onPage
    );
    // One record that doesn't fit the schema (an older or newer app's, or a
    // damaged one) is skipped, so it can't keep every other playlist from
    // loading.
    const playlists: Playlist[] = [];
    for (const record of records.items) {
      const parsed = PlaylistSchema.safeParse(record.data);
      if (!parsed.success) {
        console.warn(
          `Skipping invalid playlist record ${recordName}/${record.address}:`,
          parsed.error
        );
        continue;
      }
      playlists.push(parsed.data);
    }
    return playlists;
  };

  // Cached playlists for an explicitly-named account, keyed by userId. Only
  // ever populated via `getUserPlaylists` (never for the signed-in user's own
  // list, which lives in `userPlaylists` above), so there's no risk of one
  // account's data leaking into another's view on a sign-in switch — unlike
  // `AnnotationsManager`/`HighlightsManager`, this cache never needs an
  // `explicit`-flag/sweep pair to protect it.
  type UserPlaylistsEntry = {
    data: Signal<Playlist[]>;
    settled: boolean;
    load: Promise<void> | null;
    /** When the last successful read finished. */
    loadedAtMs: number | null;
    /** The last read failed, so coming back to it reads again right away. */
    loadFailed: boolean;
    /** True once the first read has finished, whether or not it worked. */
    firstReadDone: Signal<boolean>;
  };
  const friendFreshness = createFriendContentFreshness(options.friendReads);
  const userPlaylistEntries = new Map<string, UserPlaylistsEntry>();
  // Identity-stable views handed to callers, keyed by userId. Never pruned:
  // evicting one would mint a new computed on the next call, breaking
  // identity for callers still holding the old one.
  const userPlaylistViews = new Map<string, ReadonlySignal<Playlist[]>>();

  const getOrCreateUserPlaylistsEntry = (
    userId: string
  ): UserPlaylistsEntry => {
    let entry = userPlaylistEntries.get(userId);
    if (!entry) {
      const created: UserPlaylistsEntry = {
        data: friendFreshness.trackedSignal<Playlist[]>([], () =>
          refreshUserPlaylists(userId, created)
        ),
        settled: false,
        load: null,
        loadedAtMs: null,
        loadFailed: false,
        firstReadDone: signal(false),
      };
      entry = created;
      userPlaylistEntries.set(userId, entry);
    }
    return entry;
  };

  const loadUserPlaylists = async (
    userId: string,
    entry: UserPlaylistsEntry
  ): Promise<void> => {
    try {
      const loaded = await friendFreshness.read(entry.data, (progress) =>
        listPlaylists(userId, progress)
      );
      // A load that settled the entry while this request was in the air
      // holds newer playlists than this response does.
      if (entry.settled) {
        return;
      }
      entry.data.value = loaded;
      entry.loadedAtMs = Date.now();
      entry.loadFailed = false;
      entry.settled = true;
      entry.firstReadDone.value = true;
    } catch (error) {
      if (!(error instanceof SkippedFriendRead)) {
        console.error(`Failed to load playlists for ${userId}:`, error);
      }
      if (!entry.settled) {
        entry.loadFailed = true;
        // A failed re-read keeps the playlists already shown.
        if (entry.loadedAtMs === null) {
          entry.data.value = [];
        }
        entry.settled = true;
        entry.firstReadDone.value = true;
      }
    }
  };

  /**
   * Reads a friend's playlists again when they're back on screen or the app
   * regains focus (see `createFriendContentFreshness`), keeping the ones
   * already shown until the new list arrives. A read that failed is tried
   * again then too, however recent it was.
   */
  const refreshUserPlaylists = (
    userId: string,
    entry: UserPlaylistsEntry
  ): void => {
    if (
      entry.load ||
      !(entry.loadFailed || isFriendContentStale(entry.loadedAtMs))
    ) {
      return;
    }
    entry.settled = false;
    void ensureUserPlaylistsLoaded(userId, entry);
  };

  const ensureUserPlaylistsLoaded = (
    userId: string,
    entry: UserPlaylistsEntry
  ): Promise<void> | null => {
    if (entry.settled) {
      return entry.load;
    }
    if (!entry.load) {
      entry.load = loadUserPlaylists(userId, entry).finally(() => {
        entry.load = null;
      });
    }
    return entry.load;
  };

  /**
   * Reactive view of one account's playlists, pinned to the account passed
   * in rather than whoever is signed in — this is how a friend's
   * playlists are read. Playlists are stored world-readable
   * (`publicRead:playlists`), so this works for any account and does not
   * require being signed in. Loads lazily on first access, keyed by account.
   */
  const getUserPlaylists = (userId: string): ReadonlySignal<Playlist[]> => {
    let view = userPlaylistViews.get(userId);
    if (!view) {
      view = computed(() => {
        const entry = getOrCreateUserPlaylistsEntry(userId);
        void ensureUserPlaylistsLoaded(userId, entry);
        return entry.data.value;
      });
      userPlaylistViews.set(userId, view);
    }

    // Kick the load eagerly so callers see fresh data as soon as possible,
    // without subscribing this call site to anything (the view itself is
    // what a caller should read to react to it arriving).
    void ensureUserPlaylistsLoaded(
      userId,
      getOrCreateUserPlaylistsEntry(userId)
    );

    return view;
  };

  /**
   * Whether `getUserPlaylists(userId)` has finished its first read, so an
   * empty list means they have none rather than that it's still loading.
   * Doesn't start a read itself.
   */
  const hasReadUserPlaylists = (userId: string): ReadonlySignal<boolean> =>
    getOrCreateUserPlaylistsEntry(userId).firstReadDone;

  /**
   * Loads a single playlist by its `{recordName, id}` locator. Used to open a
   * playlist that isn't the current user's own — e.g. from a shared `?playlist=`
   * link. Playlists are stored with the `publicRead:playlists` marker, so this
   * succeeds without being signed in.
   */
  const loadPlaylist = async (
    recordName: string,
    id: string
  ): Promise<Playlist> => {
    const result = await os.getData(recordName, id);
    if (!result.success) {
      throw new Error(`Failed to load playlist: ${result.errorCode}`);
    }
    return PlaylistSchema.parse(result.data);
  };

  /**
   * Starts creating a new playlist: opens the create view and sets
   * `editingPlaylist` to a fresh, unsaved playlist, optionally pre-filled
   * with the given title/description/items (e.g. an AI-generated playlist).
   * Persisting happens later via `saveEditingPlaylist`. No-op when not
   * signed in.
   */
  const createNewPlaylist = async (
    initial?: Pick<Playlist, "title" | "description" | "items">,
    options?: PlaylistEditorOptions
  ): Promise<Signal<Playlist | null> | null> => {
    let userId = login.userId.value;
    if (!userId) {
      const userInfo = await login.login();
      if (!userInfo) {
        console.warn("Cannot create a playlist while signed out.");
        return null;
      }
      userId = userInfo.id;
    }
    const now = Date.now();
    const recordName = options?.recordName ?? userId;
    const draft = PlaylistSchema.parse({
      id: `playlist_${uuid()}`,
      recordName,
      authorUserId: userId,
      ...(isContentLibraryRecord(recordName)
        ? {
            draft: true,
            ...(options?.customizationLocator
              ? { customizationLocator: options.customizationLocator }
              : {}),
          }
        : {}),
      title: initial?.title ?? null,
      description: initial?.description ?? null,
      heroImageUrl: null,
      items: initial?.items ?? [],
      createdAtMs: now,
      updatedAtMs: now,
    });
    openDraft(draft, clonePlaylist(draft), false);
    editingPlaylistOnBack.value = options?.onBack ?? null;

    return editingPlaylist;
  };

  /**
   * The draft kept for `playlist`, when it was made to the playlist as it's
   * saved now; a draft made to an older version is forgotten instead.
   */
  const currentDraftFor = (playlist: Playlist) => {
    const locator = getPlaylistLocator(playlist);
    const kept = readPlaylistDraft(locator);
    if (kept && kept.baseline.updatedAtMs !== playlist.updatedAtMs) {
      clearPlaylistDraft(locator);
      return null;
    }
    return kept;
  };

  /**
   * Opens a saved playlist in the editor, carrying on from the draft kept for
   * it, if any: as a reload or Back/Forward does, the user being mid-edit.
   */
  const restorePlaylistForEditing = (playlist: Playlist): void => {
    const kept = currentDraftFor(playlist);
    if (kept) {
      // Whether a library's playlist is published is decided by how it's
      // stored now, which publishing from the library can have changed
      // since these edits were kept.
      const withState = (copy: Playlist): Playlist => {
        const { draft: _kept, ...rest } = copy;
        return playlist.draft ? { ...rest, draft: true } : rest;
      };
      openDraft(withState(kept.draft), withState(kept.baseline), true);
    } else {
      openDraft(clonePlaylist(playlist), clonePlaylist(playlist), true);
    }
  };

  /**
   * A playlist the user went to edit that has a draft kept from before, until
   * they choose whether to continue from it or discard it.
   */
  const editorDraftChoice = signal<{
    playlist: Playlist;
    /** When the draft was last edited, when that's known. */
    editedAtMs: number | null;
    /** Where backing out of the editor returns, as `editPlaylist` was asked. */
    onBack: (() => void) | null;
  } | null>(null);

  /**
   * Opens an existing playlist for editing: sets `editingPlaylist` to a copy of
   * the given playlist and switches to the create/edit view. Persisting happens
   * later via `saveEditingPlaylist`. When unsaved edits were kept from before,
   * asks first whether to continue from them (see `editorDraftChoice`).
   */
  const editPlaylist = (
    playlist: Playlist,
    options?: PlaylistEditorOptions
  ): void => {
    const kept = currentDraftFor(playlist);
    if (kept) {
      editorDraftChoice.value = {
        playlist,
        editedAtMs: kept.editedAtMs ?? null,
        onBack: options?.onBack ?? null,
      };
      return;
    }
    restorePlaylistForEditing(playlist);
    editingPlaylistOnBack.value = options?.onBack ?? null;
  };

  /** Opens the playlist being asked about, carrying on from its draft. */
  const continueEditorDraft = (): void => {
    const choice = editorDraftChoice.peek();
    editorDraftChoice.value = null;
    if (choice) {
      restorePlaylistForEditing(choice.playlist);
      editingPlaylistOnBack.value = choice.onBack;
    }
  };

  /** Forgets the draft of the playlist being asked about, and opens it as saved. */
  const discardEditorDraft = (): void => {
    const choice = editorDraftChoice.peek();
    editorDraftChoice.value = null;
    if (choice) {
      clearPlaylistDraft(getPlaylistLocator(choice.playlist));
      restorePlaylistForEditing(choice.playlist);
      editingPlaylistOnBack.value = choice.onBack;
    }
  };

  /**
   * Leaves the playlist being asked about closed, its draft still kept, and
   * goes back to the screen that asked to edit it, which closed to make room
   * for the editor.
   */
  const dismissEditorDraftChoice = (): void => {
    const choice = editorDraftChoice.peek();
    editorDraftChoice.value = null;
    choice?.onBack?.();
  };

  /**
   * Whether the open draft is of a playlist that has been saved, and so has a
   * page of its own for closing the editor to show.
   */
  let editingSaved = false;
  /** `editingSaved`, for the editor to show whether a library's playlist is saved. */
  const editingPlaylistSaved = signal(false);
  /** The playlist whose page the editor is closing to, while it closes. */
  let closingToPage: Playlist | null = null;

  /**
   * The page closing the editor shows for `playlist`. A content library's
   * playlist opened from the library goes back there instead, where its
   * owner publishes and shares it.
   */
  const pageAfterEditor = (playlist: Playlist | null): Playlist | null =>
    playlist &&
    isContentLibraryRecord(playlist.recordName) &&
    editingPlaylistOnBack.peek()
      ? null
      : playlist;

  /**
   * Leaves the editor: for `page`'s page when given (its playlist as saved),
   * else back where the editor opened from.
   */
  const closeEditor = (page: Playlist | null): void => {
    // A playlist with a page closes to it; one without goes back to the
    // screen that opened the editor, when one asked to be returned to.
    const onBack = page ? null : editingPlaylistOnBack.peek();
    // Worked out first: closing the editor forgets where it opened from.
    const next = page || onBack ? null : viewAfterEditor();
    closeEditorUi();
    closingToPage = page;
    try {
      // One history entry for leaving the editor and returning there.
      navigation.batchWrites(() => {
        batch(() => {
          editingPlaylist.value = null;
          editingPlaylistBaseline.value = null;
          editingPlaylistOnBack.value = null;
          view.value = next;
        });
        onBack?.();
      });
    } finally {
      closingToPage = null;
    }
  };

  /**
   * What the pane showed before the editor opened, for leaving it by the
   * browser's Back to return to.
   */
  let viewBeforeEditor: typeof view.value = null;
  /**
   * What closing the editor shows: what it opened over, or Discover when it
   * opened straight onto its path (a reload). Opened from a playlist's page,
   * nothing but that page: a pane over it would close it.
   */
  const viewAfterEditor = (): typeof view.value => {
    const before = urlBeforeEditor ? new URL(urlBeforeEditor) : null;
    if (before && parsePlaylistPagePath(before.pathname, navigation.basePath)) {
      return null;
    }
    return viewBeforeEditor ?? "discover";
  };

  /**
   * Opens `draft` in the editor, measuring changes against `baseline`; `saved`
   * is whether the playlist has been saved before.
   */
  const openDraft = (
    draft: Playlist,
    baseline: Playlist,
    saved: boolean
  ): void => {
    keepDraftNow();
    editingSaved = saved;
    editingPlaylistSaved.value = saved;
    editingPlaylistOnBack.value = null;
    linkPreviews.cancel();
    if (view.peek() !== "create_playlist") {
      viewBeforeEditor = view.peek();
    }
    batch(() => {
      editingPlaylist.value = draft;
      editingPlaylistBaseline.value = baseline;
      resetEditorUi();
      view.value = "create_playlist";
    });
    // Links saved before previews existed, or whose preview missed the save
    // cutoff, get one now so the next save stores it.
    draft.items.forEach(requestEditingItemPreview);
    void linkPreviews.requestMissingDurations(draft.items);
  };

  /**
   * Persists the currently-edited playlist, upserts it into `userPlaylists`,
   * then clears the editor and returns to the discover view. No-op when there
   * is no playlist being edited.
   *
   * A content library's playlist is published by this, unless `draft` is
   * set, which saves it unpublished: only the library's owner can open it.
   */
  const saveEditingPlaylist = async (options?: {
    draft?: boolean;
  }): Promise<void> => {
    await linkPreviews.settle();
    linkPreviews.cancel();
    const current = editingPlaylist.value;
    if (!current) {
      return;
    }
    const invalid = editingPlaylistInvalidSteps();
    if (invalid.length > 0) {
      throw new Error(
        `Step ${invalid[0]! + 1} is incomplete; a playlist saved with it would fail to load.`
      );
    }
    const inLibrary = isContentLibraryRecord(current.recordName);
    const playlist: Playlist = { ...current, updatedAtMs: Date.now() };
    if (inLibrary && options?.draft) {
      playlist.draft = true;
    } else {
      delete playlist.draft;
    }
    await savePlaylist(playlist);
    const exists =
      editingSaved || userPlaylists.value.some((p) => p.id === playlist.id);
    capturePlaylistEvent(
      exists ? "playlist_updated" : "playlist_created",
      [playlist],
      {
        itemCount: playlist.items.length,
        ...(inLibrary ? { library: true } : {}),
      }
    );
    // Only the user's own playlists are listed as theirs.
    if (playlist.recordName === login.userId.peek()) {
      userPlaylists.value = userPlaylists.value.some(
        (p) => p.id === playlist.id
      )
        ? userPlaylists.value.map((p) => (p.id === playlist.id ? playlist : p))
        : [...userPlaylists.value, playlist];
    }
    forgetDraft(getPlaylistLocator(playlist));
    closeEditor(pageAfterEditor(playlist));
  };

  /**
   * Patches the currently-edited playlist's title, description, and/or cover
   * image. No-op when there is no playlist being edited. Persisting happens
   * later via `saveEditingPlaylist`.
   */
  const updateEditingPlaylistMetadata = (
    updates: Partial<Pick<Playlist, "title" | "description" | "heroImageUrl">>
  ): string => {
    const current = editingPlaylist.value;
    if (!current) {
      return "error: no playlist is currently being edited";
    }
    editingPlaylist.value = { ...current, ...updates };
    return "success";
  };

  /**
   * Takes a cover image off every playlist of the user's that shows it, for
   * when the image is being deleted from their gallery — the covers would
   * otherwise point at a file that no longer exists. Each affected playlist is
   * saved without its cover; the ones that save are updated locally even if
   * another fails, and a failure is then re-thrown so the caller knows the
   * image is still in use somewhere. Returns the playlists that were changed.
   */
  const clearHeroImage = async (url: string): Promise<Playlist[]> => {
    const affected = userPlaylists.value.filter((p) => p.heroImageUrl === url);
    const results = await Promise.allSettled(
      affected.map(async (playlist) => {
        const next: Playlist = {
          ...playlist,
          heroImageUrl: null,
          updatedAtMs: Date.now(),
        };
        await savePlaylist(next);
        return next;
      })
    );
    const updated = results.flatMap((result) =>
      result.status === "fulfilled" ? [result.value] : []
    );
    if (updated.length > 0) {
      const byId = new Map(updated.map((p) => [p.id, p]));
      userPlaylists.value = userPlaylists.value.map((p) => byId.get(p.id) ?? p);
    }
    // The editor's copy loses the cover too, or saving the edit would put the
    // dead URL straight back. Its baseline follows so this alone does not
    // register as an unsaved change.
    const editing = editingPlaylist.peek();
    if (editing?.heroImageUrl === url) {
      editingPlaylist.value = { ...editing, heroImageUrl: null };
    }
    const baseline = editingPlaylistBaseline.peek();
    if (baseline?.heroImageUrl === url) {
      editingPlaylistBaseline.value = { ...baseline, heroImageUrl: null };
    }
    const failed = results.find(
      (result): result is PromiseRejectedResult => result.status === "rejected"
    );
    if (failed) {
      console.error("Failed to remove a playlist cover image:", failed.reason);
      throw new Error("Failed to remove the cover image from every playlist");
    }
    return updated;
  };

  /**
   * Appends an item to the currently-edited playlist. No-op when there is no
   * playlist being edited. Persisting happens later via `saveEditingPlaylist`.
   */
  const addEditingPlaylistItem = (item: PlaylistItemData): string => {
    const current = editingPlaylist.value;
    if (!current) {
      return "error: no editing playlist";
    }
    editingPlaylist.value = {
      ...current,
      items: [...current.items, item],
    };
    requestEditingItemPreview(item);
    return "success";
  };

  /**
   * Inserts an item at the given index in the currently-edited playlist. No-op when there is no
   * playlist being edited. Persisting happens later via `saveEditingPlaylist`.
   */
  const insertEditingPlaylistItem = (
    index: number,
    item: PlaylistItemData
  ): string => {
    const current = editingPlaylist.value;
    if (!current) {
      return "error: no editing playlist";
    }
    if (index < 0 || index > current.items.length) {
      return `error: index out of range (0-${current.items.length})`;
    }
    batch(() => {
      editingPlaylist.value = {
        ...current,
        items: [
          ...current.items.slice(0, index),
          item,
          ...current.items.slice(index),
        ],
      };
      // The open step keeps pointing at the same step.
      if (editorStepIndex.peek() >= index) {
        replaceNextEditorUrlWrite();
        editorStepIndex.value += 1;
      }
    });
    requestEditingItemPreview(item);
    return "success";
  };

  /**
   * Replaces the item at the given index in the currently-edited playlist.
   * No-op when there is no playlist being edited or the index is out of range.
   * Persisting happens later via `saveEditingPlaylist`.
   */
  const updateEditingPlaylistItem = (
    index: number,
    item: PlaylistItemData
  ): string => {
    const current = editingPlaylist.value;
    if (!current) {
      return "error: no editing playlist";
    }
    if (index < 0 || index >= current.items.length) {
      return `error: index out of range (0-${current.items.length - 1})`;
    }
    const updated = carryOverLinkPreview(current.items[index], item);
    editingPlaylist.value = {
      ...current,
      items: current.items.map((existing, i) =>
        i === index ? updated : existing
      ),
    };
    requestEditingItemPreview(updated);
    return "success";
  };

  /**
   * Removes the item at the given index from the currently-edited playlist.
   * No-op when there is no playlist being edited. Persisting happens later via
   * `saveEditingPlaylist`.
   */
  const removeEditingPlaylistItem = (index: number): string => {
    const current = editingPlaylist.value;
    if (!current) {
      return "error: no editing playlist";
    }
    batch(() => {
      editingPlaylist.value = {
        ...current,
        items: current.items.filter((_, i) => i !== index),
      };
      // Removing the open step goes back to the list, since the page it was
      // on is gone; any other open step keeps pointing at the same step.
      const open = editorStepIndex.peek();
      if (open >= index) {
        replaceNextEditorUrlWrite();
      }
      if (open === index) {
        editorStepIndex.value = -1;
      } else if (open > index) {
        editorStepIndex.value = open - 1;
      }
      const picking = editorVersePickIndex.peek();
      if (picking === index) {
        editorVersePickIndex.value = null;
      } else if (picking !== null && picking > index) {
        editorVersePickIndex.value = picking - 1;
      }
    });
    return "success";
  };

  /**
   * Moves an item within the currently-edited playlist from one index to
   * another. No-op when there is no playlist being edited, either index is
   * out of range, or the indices are equal. Mirrors `reorderQueue`'s splice
   * semantics, and like `reorderQueue`'s `currentIndex`, the editor's open
   * step follows the item it was on.
   */
  const reorderEditingPlaylistItem = (from: number, to: number): string => {
    const current = editingPlaylist.value;
    if (!current) {
      return "error: no editing playlist";
    }
    const length = current.items.length;
    if (from < 0 || from >= length) {
      return `error: original index out of range (0-${length - 1}) or equal`;
    } else if (to < 0 || to >= length) {
      return `error: target index out of range (0-${length - 1}) or equal`;
    } else if (from === to) {
      return "success";
    }
    const nextItems = [...current.items];
    const [moved] = nextItems.splice(from, 1);
    if (!moved) {
      return "success";
    }
    nextItems.splice(to, 0, moved);
    const follow = (i: number | null): number | null => {
      if (i === null) return null;
      if (i === from) return to;
      if (from < i && to >= i) return i - 1;
      if (from > i && to <= i) return i + 1;
      return i;
    };
    batch(() => {
      editingPlaylist.value = { ...current, items: nextItems };
      // The open step moving isn't a place to go back to.
      replaceNextEditorUrlWrite();
      editorStepIndex.value = follow(editorStepIndex.peek()) ?? -1;
      editorVersePickIndex.value = follow(editorVersePickIndex.peek());
    });
    return "success";
  };

  /** Inserts a copy of a step right after it and opens the copy. */
  const duplicateEditingPlaylistItem = (index: number): string => {
    const item = editingPlaylist.peek()?.items[index];
    if (!item) {
      return "error: no such step";
    }
    const copy = JSON.parse(JSON.stringify(item)) as PlaylistItemData;
    const result = insertEditingPlaylistItem(index + 1, copy);
    if (result === "success") {
      selectEditorStep(index + 1);
    }
    return result;
  };

  /** Opens a step in the editor, ending any verse pick in progress. */
  const selectEditorStep = (index: number): void => {
    const count = editingPlaylist.peek()?.items.length ?? 0;
    if (index < -1 || index >= count) {
      return;
    }
    batch(() => {
      editorStepIndex.value = index;
      editorVersePickIndex.value = null;
      editorStepSettingsOpen.value = false;
    });
  };

  /** Inserts a new step after `afterIndex` and opens it. */
  const insertEditorStep = (item: PlaylistItemData, afterIndex: number) => {
    const index = Math.max(
      0,
      Math.min(afterIndex + 1, editingPlaylist.peek()?.items.length ?? 0)
    );
    batch(() => {
      if (insertEditingPlaylistItem(index, item) !== "success") {
        return;
      }
      editorAddMenu.value = null;
      selectEditorStep(index);
    });
  };

  /**
   * Adds a new step of the given kind after `afterIndex` and opens it. A
   * scripture step covers a whole chapter, which the user picks in the book
   * selector first; no step is added if they back out of it.
   */
  const addEditorStep = (kind: NewPlaylistStepKind, afterIndex: number) => {
    const chapter = activeTab.peek()?.readingState.chapterData.peek();
    const bookId = chapter?.book.id ?? "GEN";
    const chapterNumber = chapter?.chapter.number ?? 1;
    if (kind === "scripture") {
      const addChapter = (pickedBookId: string, pickedChapter: number) =>
        insertEditorStep(
          {
            type: "bible-verse",
            ref: { bookId: pickedBookId, chapter: pickedChapter },
          },
          afterIndex
        );
      if (!options.pickChapter) {
        addChapter(bookId, chapterNumber);
        return;
      }
      editorAddMenu.value = null;
      options.pickChapter(addChapter);
      return;
    }
    const item: PlaylistItemData =
      kind === "compare"
        ? {
            type: "bible-verse",
            ref: { bookId, chapter: chapterNumber },
            compare: { ref: { bookId, chapter: chapterNumber } },
          }
        : kind === "question"
          ? { type: "html", html: "", question: {} }
          : kind === "video" || kind === "link"
            ? // The same step, offered under both names: a link to a video
              // plays, any other opens. An empty link isn't a valid step; the
              // card asks for one and saving refuses until it has it.
              { type: "link", url: "", embed: true }
            : { type: "html", html: "" };
    insertEditorStep(item, afterIndex);
  };

  /**
   * Asks for a new chapter for the compare step at `index`'s passage at
   * `passage` (0 is the first), with the reader's book selector, pointing
   * that passage at the whole chapter picked. Nothing changes if the user
   * backs out.
   */
  const pickEditorComparePassage = (index: number, passage: number): void => {
    const current = editingPlaylist.peek()?.items[index];
    if (current?.type !== "bible-verse" || !current.compare) {
      return;
    }
    const from = comparePassages(current)[passage];
    if (!from) {
      return;
    }
    options.pickChapter?.((bookId, chapter) => {
      const item = editingPlaylist.peek()?.items[index];
      if (item?.type !== "bible-verse" || !item.compare) {
        return;
      }
      const passages = comparePassages(item);
      if (passage >= passages.length) {
        return;
      }
      passages[passage] = { bookId, chapter };
      updateEditingPlaylistItem(index, withComparePassages(item, passages));
    }, from.bookId);
  };

  /**
   * Adds a passage to the end of the compare step at `index`: a whole chapter
   * the user picks in the reader's book selector, or without one, the same
   * chapter as its last passage. Nothing is added if the user backs out.
   */
  const addEditorComparePassage = (index: number): void => {
    const current = editingPlaylist.peek()?.items[index];
    if (current?.type !== "bible-verse" || !current.compare) {
      return;
    }
    const add = (bookId: string, chapter: number) => {
      const item = editingPlaylist.peek()?.items[index];
      if (item?.type !== "bible-verse" || !item.compare) {
        return;
      }
      updateEditingPlaylistItem(
        index,
        withComparePassages(item, [
          ...comparePassages(item),
          { bookId, chapter },
        ])
      );
    };
    const last = comparePassages(current).at(-1)!;
    if (!options.pickChapter) {
      add(last.bookId, last.chapter);
      return;
    }
    options.pickChapter(add, last.bookId);
  };

  /**
   * Takes the passage at `passage` out of the compare step at `index`. A
   * compare step keeps two passages at least, so this does nothing to one
   * with only two.
   */
  const removeEditorComparePassage = (index: number, passage: number): void => {
    const item = editingPlaylist.peek()?.items[index];
    if (item?.type !== "bible-verse" || !item.compare) {
      return;
    }
    const passages = comparePassages(item);
    if (passages.length <= 2 || passage >= passages.length) {
      return;
    }
    passages.splice(passage, 1);
    updateEditingPlaylistItem(index, withComparePassages(item, passages));
  };

  /** Gives the step being picked the verses picked in the reader. */
  const applyEditorVersePick = (): void => {
    const index = editorVersePickIndex.peek();
    const ref = editorVersePickRef.peek();
    const item =
      index === null ? undefined : editingPlaylist.peek()?.items[index];
    batch(() => {
      if (index !== null && ref && item?.type === "bible-verse") {
        updateEditingPlaylistItem(index, { ...item, ref });
      }
      editorVersePickIndex.value = null;
    });
    activeTab.peek()?.readingState.clearSelectedVerses();
  };

  /**
   * The steps that can't be saved as they are (a video step with no link,
   * say), by index. Saving refuses while there are any, since a playlist with
   * an invalid step would fail to load.
   */
  const editingPlaylistInvalidSteps = (): number[] =>
    (editingPlaylist.peek()?.items ?? []).flatMap((item, index) =>
      PlaylistItem.safeParse(item).success ? [] : [index]
    );

  const closeEditorUi = () => {
    clearEditorDecoration();
    batch(() => {
      editorStepIndex.value = -1;
      editorAddMenu.value = null;
      editorVersePickIndex.value = null;
      editorDetailsSheetOpen.value = false;
      editorStepSettingsOpen.value = false;
    });
  };

  /**
   * Discards the current edit and leaves the editor for the playlist's page,
   * as it was last saved; a playlist never saved has none, so that goes back
   * to where the editor opened from.
   */
  const cancelEditingPlaylist = (): void => {
    linkPreviews.cancel();
    const draft = editingPlaylist.peek();
    if (draft) {
      forgetDraft(getPlaylistLocator(draft));
    }
    closeEditor(
      pageAfterEditor(editingSaved ? editingPlaylistBaseline.peek() : null)
    );
  };

  /**
   * Leaves the editor as discarding does, but keeps its unsaved edits in this
   * browser for when the playlist is next opened in the editor.
   */
  const leaveEditorKeepingDraft = (): void => {
    linkPreviews.cancel();
    keepDraftNow();
    closeEditor(
      pageAfterEditor(editingSaved ? editingPlaylistBaseline.peek() : null)
    );
  };

  /**
   * True when the open draft's name, description, cover, or items differ from
   * what they were when the editor opened.
   */
  const isEditingPlaylistDirty = (): boolean => {
    const current = editingPlaylist.peek();
    const baseline = editingPlaylistBaseline.peek();
    if (!current || !baseline) {
      return false;
    }
    return playlistEditorState(current) !== playlistEditorState(baseline);
  };

  /**
   * Uploads a cover image to the current user's record and returns its public
   * URL. The caller is responsible for attaching that URL to the playlist
   * (typically via `updateEditingPlaylistMetadata`). Throws when signed out.
   */
  const uploadHeroImage = async (file: File): Promise<string> => {
    const userId = login.userId.value;
    if (!userId) {
      throw new Error("Cannot upload a cover image while signed out.");
    }
    return (await savePhotoToGallery(os, userId, file)).url;
  };

  /**
   * Audio Reader narration one playlist paused, and where to put that reader
   * back. Kept on the playlist's own reading-extension instance, not here:
   * stopping whatever tab happens to be on screen must not resume it.
   */
  interface PausedNarration {
    readingState: BibleReadingState;
    controller: AudioPlaybackController;
    translationId: string;
    bookId: string | null;
    chapterNumber: number;
  }
  /**
   * Reading states being carried back to the chapter Audio Reader paused on.
   * The playlist extension is already gone by then, so Audio Reader would
   * otherwise treat the move as "this narration has nothing left to follow"
   * and throw the place away.
   */
  const restoringNarration = signal(new Set<BibleReadingState>());
  const rememberPaused = new WeakMap<
    BibleReadingState,
    (items: PausedNarration[]) => void
  >();
  /** The open "pause Audio Reader?" question, if the user has not answered yet. */
  let pauseDecision: { resolve: (agreed: boolean) => void } | null = null;

  const markRestoring = (readingState: BibleReadingState) => {
    if (restoringNarration.peek().has(readingState)) {
      return;
    }
    const next = new Set(restoringNarration.peek());
    next.add(readingState);
    restoringNarration.value = next;
  };

  const clearRestoring = (readingState: BibleReadingState) => {
    if (!restoringNarration.peek().has(readingState)) {
      return;
    }
    const next = new Set(restoringNarration.peek());
    next.delete(readingState);
    restoringNarration.value = next;
  };

  /**
   * True while this reading state's own playlist is on, or while we are
   * putting its reader back. `playing` only describes the tab on screen, so
   * it is the wrong question once the user has switched tabs.
   */
  const holdsReadingState = (readingState: BibleReadingState): boolean =>
    readingState.isExtensionEnabled(PLAYLIST_READING_EXTENSION_ID) ||
    restoringNarration.value.has(readingState);

  // `controllerFor` reads the controllers signal. These helpers run inside
  // the URL-sync effect, and subscribing it would re-check a stale address
  // every time an Audio Reader session starts or ends.
  const controllerFor = (readingState: BibleReadingState) =>
    untracked(() => audioPlayback.controllerFor(readingState));

  const narrationsPlaying = (): PausedNarration[] => {
    const found: PausedNarration[] = [];
    for (const tab of tabs.tabs.peek()) {
      const readingState = tab.readingState;
      const controller = controllerFor(readingState);
      if (!controller?.isPlaying.peek()) {
        continue;
      }
      found.push({
        readingState,
        controller,
        translationId: readingState.translationId.peek(),
        bookId: readingState.bookId.peek(),
        chapterNumber: readingState.chapterNumber.peek(),
      });
    }
    return found;
  };

  const pausePlayingAudioReaders = (): PausedNarration[] => {
    const playingNow = narrationsPlaying();
    for (const item of playingNow) {
      item.controller.pause();
    }
    return playingNow;
  };

  const narrationLeftItsChapter = (
    item: PausedNarration
  ): item is PausedNarration & { bookId: string } => {
    if (item.bookId === null) {
      return false;
    }
    if (controllerFor(item.readingState) !== item.controller) {
      return false;
    }
    return (
      item.readingState.translationId.peek() !== item.translationId ||
      item.readingState.bookId.peek() !== item.bookId ||
      item.readingState.chapterNumber.peek() !== item.chapterNumber
    );
  };

  /**
   * Puts back narration a playlist paused — still paused, at the same place.
   * Runs when that playlist's own extension instance is disposed, which is
   * every way the playlist ends. A tab that has already closed drops its
   * narration. Another playlist still running inherits it, so this one does
   * not talk over that one. After any chapter restore, rewrites the address
   * bar for the owner tab when it is still selected (restore itself uses
   * updateUrl: false so it does not).
   */
  const resumeNarrationHeldBy = (
    owner: BibleReadingState,
    saved: PausedNarration[]
  ) => {
    if (saved.length === 0) {
      return;
    }
    const needsChapter = saved.filter(
      (item) => item.readingState === owner && narrationLeftItsChapter(item)
    );
    for (const item of needsChapter) {
      markRestoring(item.readingState);
    }

    queueMicrotask(() => {
      const open = new Set(tabs.tabs.peek().map((tab) => tab.readingState));
      const live = saved.filter(
        (item) =>
          open.has(item.readingState) &&
          controllerFor(item.readingState) === item.controller
      );
      for (const item of needsChapter) {
        if (!open.has(item.readingState)) {
          clearRestoring(item.readingState);
        }
      }
      if (live.length === 0) {
        return;
      }

      const heir = tabs.tabs
        .peek()
        .find(
          (tab) =>
            tab.readingState !== owner &&
            open.has(tab.readingState) &&
            tab.readingState.isExtensionEnabled(
              PLAYLIST_READING_EXTENSION_ID
            ) &&
            rememberPaused.has(tab.readingState)
        );
      if (heir) {
        rememberPaused.get(heir.readingState)?.(live);
      }

      const toReturn = needsChapter.filter(
        (item): item is PausedNarration & { bookId: string } =>
          item.bookId !== null && open.has(item.readingState)
      );
      const finish = () => {
        // Restore used updateUrl: false so the address bar still shows the
        // playlist chapter. Rewrite it from the restored tab whenever that
        // tab is still selected (replace — no Back entry). Do this while
        // restoring is still marked so a URL-sync stopPlaying bails instead
        // of re-entering endPlaylist. Controllers stay paused: the place is
        // kept, but speech must not start on its own.
        if (toReturn.length > 0 && activeTab.peek()?.readingState === owner) {
          tabs.leaveStaticPage();
        }
        for (const item of toReturn) {
          clearRestoring(item.readingState);
        }
      };

      if (toReturn.length === 0) {
        finish();
        return;
      }
      void Promise.all(
        toReturn.map((item) =>
          item.readingState.selectTranslationAndChapter(
            item.translationId,
            item.bookId,
            item.chapterNumber,
            { updateUrl: false }
          )
        )
      ).finally(finish);
    });
  };

  const settlePauseDecision = (agreed: boolean) => {
    const decision = pauseDecision;
    if (!decision) {
      return;
    }
    pauseDecision = null;
    modals.closeModal(PLAYLIST_PAUSE_AUDIO_MODAL_ID);
    decision.resolve(agreed);
  };

  /**
   * Asks before a playlist takes over Audio Reader. Resolves true immediately
   * when nothing is narrating, and true or false once the user answers.
   * A question already on screen is the same question: the newest start is
   * what Play will run, and every waiter hears the one answer.
   */
  const confirmPauseIfNarrationPlaying = (): Promise<boolean> => {
    if (narrationsPlaying().length === 0) {
      return Promise.resolve(true);
    }
    if (pauseDecision) {
      return new Promise((resolve) => {
        const previous = pauseDecision!.resolve;
        pauseDecision = {
          resolve: (agreed) => {
            previous(agreed);
            resolve(agreed);
          },
        };
      });
    }
    return new Promise((resolve) => {
      pauseDecision = { resolve };
      modals.openModal({
        id: PLAYLIST_PAUSE_AUDIO_MODAL_ID,
        title: {
          key: "pause-audio-for-playlist-title",
          defaultValue: "Pause Audio Reader?",
        },
        useCasualOSApp: false,
        onDismiss: () => settlePauseDecision(false),
        content: () => (
          <PauseAudioReaderConfirm
            onCancel={() => settlePauseDecision(false)}
            onPlay={() => settlePauseDecision(true)}
          />
        ),
      });
    });
  };

  /**
   * Starts playing the given playlist(s) at `initialStep`, by enabling the
   * playlist reading extension on the target tab (a shared-session tab if there
   * is one, otherwise the selected tab) with the playback state as its data. A
   * fresh queue is built from a copy of the playlists' items so it can be
   * reordered/edited without mutating the playlists. The extension owns the live
   * playing state; this manager reads it back via the `playing` computed.
   *
   * When the user is signed in and `options.history` is not `false`, the
   * single history row for the first recorded playlist is opened or reset.
   *
   * Returns the live playing state, or null when there is no tab to play on.
   * Pauses Audio Reader in every tab first. Callers that talk to a person use
   * {@link startPlaying}, which asks before doing this.
   */
  const startPlayingNow = (
    playlist: SimplePlaylist | SimplePlaylist[],
    initialStep = 0,
    options?: StartPlayingOptions
  ): PlayingState | null => {
    const playlists = Array.isArray(playlist) ? playlist : [playlist];
    // Play on the active tab only. Other tabs keep their own playlist
    // playback, so one playlist does not take over another tab's queue.
    // Peeked: this runs from the URL-sync effect, which must not subscribe
    // to the active tab.
    const targetTab = activeTab.peek();
    const paused = targetTab ? pausePlayingAudioReaders() : [];

    const queue = playlists.flatMap((p) =>
      p.items.flatMap(expandCrossChapterItem)
    );
    const step =
      queue.length > 0
        ? Math.min(Math.max(Math.floor(initialStep), 0), queue.length - 1)
        : -1;

    // Ending an existing tracked session before opening the next one keeps
    // duration/endedAt accurate when the user starts another playlist without
    // an explicit stop.
    if (activePlayHistoryId.peek()) {
      finalizeActivePlayHistory();
    }
    capturePlaylistEvent("playlist_played", playlists);

    // On a phone the list of steps comes first, filling the screen.
    view.value =
      isMobile.value && (options?.sharedOpening || options?.openItem)
        ? null
        : "play_playlist";

    targetTab?.readingState.enableExtension(PLAYLIST_READING_EXTENSION_ID, {
      playlists,
      queue,
      step,
    } satisfies PlaylistReadingData);
    if (targetTab && paused.length > 0) {
      rememberPaused.get(targetTab.readingState)?.(paused);
    }
    const generation = beginOpeningPlayback();
    const opened = playing.peek();
    void (opened?.whenSettled() ?? Promise.resolve()).finally(() => {
      finishOpeningPlayback(generation);
    });

    const trackHistory = options?.history !== false;
    const firstPlaylist = playlists[0];
    if (
      trackHistory &&
      firstPlaylist &&
      isRecordedPlaylist(firstPlaylist) &&
      login.userId.peek()
    ) {
      void beginPlayHistory(firstPlaylist, queue, step);
    }

    return playing.peek();
  };

  /**
   * Starts a playlist the user asked for. When Audio Reader is narrating in
   * any tab, asks first and returns null until they answer: Play pauses it
   * and starts, Cancel leaves both alone. A link, reload, or server render
   * goes through {@link startPlayingNow} instead, because nobody is there to
   * answer and playback must not wait.
   */
  const startPlaying = (
    playlist: SimplePlaylist | SimplePlaylist[],
    initialStep = 0,
    options?: StartPlayingOptions
  ): PlayingState | null => {
    const begin = () => {
      options?.onStart?.();
      return startPlayingNow(playlist, initialStep, options);
    };
    if (narrationsPlaying().length === 0) {
      return begin();
    }
    void confirmPauseIfNarrationPlaying().then((agreed) => {
      if (!agreed) {
        return;
      }
      begin();
    });
    return null;
  };

  /**
   * What the active tab is playing, as it stands (its queue as reordered and
   * the step it's on), to carry over to another tab; null when nothing is.
   */
  const playbackToCarry = (): PlaylistReadingData | null => {
    const state = playing.peek();
    if (!state || state.queue.peek().length === 0) {
      return null;
    }
    return {
      playlists: state.playlists.peek(),
      queue: state.queue.peek(),
      step: state.currentIndex.peek(),
    };
  };

  /**
   * Plays what {@link playbackToCarry} took on the active tab, from the same
   * step: the same reading carried on, so not a new play to count.
   */
  const carryPlaybackToActiveTab = (carried: PlaylistReadingData): void => {
    const tab = activeTab.peek();
    if (!tab) {
      return;
    }
    // On a phone, straight on with the step rather than back to the list.
    view.value = isMobile.peek() ? null : "play_playlist";
    tab.readingState.enableExtension(PLAYLIST_READING_EXTENSION_ID, {
      ...carried,
    } satisfies PlaylistReadingData);
    const generation = beginOpeningPlayback();
    void (playing.peek()?.whenSettled() ?? Promise.resolve()).finally(() => {
      finishOpeningPlayback(generation);
    });
  };

  /**
   * Loads a playlist by locator and plays it at `stepIndex` (0-based). Reuses
   * the playlist a playlist page already loaded for the same locator. Resolves
   * once the reader has moved to that step, so the server can render it.
   */
  const startPlayingLocator = async (
    locator: string,
    stepIndex: number | null
  ): Promise<void> => {
    const parsed = parseRecordLocator(locator);
    if (!parsed) {
      console.error("Invalid playlist locator in URL:", locator);
      return;
    }
    const { recordName, address: id } = parsed;
    try {
      const loaded = playlistPageLoader.page.peek();
      const playlist =
        loaded?.locator === locator
          ? loaded.item
          : await loadPlaylist(recordName, id);
      const state = startPlayingNow(playlist, stepIndex ?? 0, {
        sharedOpening: true,
      });
      if (state) {
        await state.jumpTo(state.currentIndex.peek());
      }
    } catch (err) {
      console.error("Failed to load playlist for playback:", err);
    }
  };

  /**
   * The playlist the listener just played to the end of, shown on its own
   * fullscreen page (see `SeedBibleStateManager`), or null.
   */
  const finishedPlaylist = signal<FinishedPlaylist | null>(null);

  const showFinishedPlaylist = (playlist: FinishedPlaylist): void => {
    finishedPlaylist.value = playlist;
  };

  /** The finished page's Done: leaves the page and the playlist. */
  const closeFinishedPlaylist = (): void => {
    finishedPlaylist.value = null;
    stopPlaying();
  };

  /** Takes the finished page away without stopping the playlist. */
  const dismissFinishedPlaylist = (): void => {
    finishedPlaylist.value = null;
  };

  /**
   * Gets a shareable URL for the given playlist: its own
   * `/{lang}/playlist/{locator}/{title}` page, which shows the playlist before
   * anything starts playing.
   */
  const getPlaylistUrl = (
    playlist: Pick<Playlist, "id" | "recordName" | "title">
  ): string =>
    toShareableUrl(
      new URL(
        `${navigation.basePath}${buildSharedPagePath({
          kind: "playlist",
          language: i18n.language.peek(),
          locator: getPlaylistLocator(playlist),
          title: playlist.title,
        })}`,
        navigation.currentUrl.value
      )
    ).toString();

  /**
   * The link to share a playlist by: its page, opening in the Custom Branding
   * whose library it's from, when it is one.
   */
  const getPlaylistShareUrl = (
    playlist: Pick<
      Playlist,
      "id" | "recordName" | "title" | "customizationLocator"
    >
  ): string =>
    withCustomizationParam(
      getPlaylistUrl(playlist),
      playlist.customizationLocator
    );

  /** The list of steps' back button: leaves the playlist. */
  const goBackFromPlayingView = () => {
    stopPlaying();
    // A phone goes back to the reader, not to Discover filling the screen.
    if (isMobile.peek()) {
      view.value = null;
    }
  };

  /**
   * Stops the active tab's playback and returns to the discover view. Only the
   * active reading state is disabled (disposing its live playing state, and in
   * a shared session propagating the stop to participants) — other tabs'
   * playlist playback is left running.
   */
  const endPlaylist = (): void => {
    finalizeActivePlayHistory();
    const tab = activeTab.peek();
    if (tab?.readingState.isExtensionEnabled(PLAYLIST_READING_EXTENSION_ID)) {
      tab.readingState.disableExtension(PLAYLIST_READING_EXTENSION_ID);
    }
    initialPlaylistLocator.value = null;
    // Drop the loader. A later open bumps the generation itself, so a finish
    // from this one can only set the flag false, which this already did.
    openingPlayback.value = false;
    // A playing path only means anything while playing. Left in the address
    // bar, it would be read straight back as a request to play again. Skip
    // when dispose already queued a chapter restore: writing now would stamp
    // the playlist chapter, and finish() rewrites the restored one after.
    const restoringOwner =
      tab != null && restoringNarration.peek().has(tab.readingState);
    if (
      !restoringOwner &&
      parsePlaylistPagePath(
        navigation.currentUrl.peek().pathname,
        navigation.basePath
      )?.step != null
    ) {
      tabs.leaveStaticPage();
    }
    if (view.peek()) {
      view.value = "discover";
    }
  };

  /**
   * Stops the active tab's playlist. Narration that playlist paused comes
   * back paused from the extension instance's dispose, so a stop that arrived
   * because some other tab's address replaced the URL does not resume it.
   * While a chapter restore is in flight, a second stop would run endPlaylist
   * again (and rewrite the address from the playlist chapter) before finish()
   * can write the restored one — so bail until that restore completes.
   */
  const stopPlaying = (): void => {
    const readingState = activeTab.peek()?.readingState;
    if (readingState && restoringNarration.peek().has(readingState)) {
      return;
    }
    endPlaylist();
  };

  /**
   * Loads a history row's playlist and opens its page, as pressing play on it
   * anywhere else does. A session left partway shows there as Continue Reading
   * (see `playlistPageResume`); starting from the page resets the
   * playlist's history row to the new session.
   */
  const playFromHistory = async (entry: PlaylistPlayHistory): Promise<void> => {
    const playlist = await loadPlaylist(
      entry.playlistRecordName,
      entry.playlistId
    );
    openPlaylistPage(playlist);
  };

  const syncPlaylists = async () => {
    if (!login.userId.value) {
      userPlaylists.value = [];
      return;
    }

    try {
      const playlists = await listPlaylists(login.userId.value);
      userPlaylists.value = playlists;
    } catch (error) {
      console.error("Failed to sync playlists:", error);
    }
  };

  /**
   * Whose play history `userPlaylistHistory` holds, once it has finished
   * loading (or failed to). A long history takes several requests, one after
   * another, so a screen that depends on it can say it's still loading.
   */
  const playHistoryLoadedFor = signal<string | null>(null);
  /** Whose play history has taken longer than `PLAY_HISTORY_WAIT_MS`. */
  const playHistoryWaitOverFor = signal<string | null>(null);

  /**
   * True while the signed-in user's play history is still loading, for up to
   * `PLAY_HISTORY_WAIT_MS`.
   */
  const playHistoryLoading = computed(() => {
    const userId = login.userId.value;
    return (
      userId !== null &&
      playHistoryLoadedFor.value !== userId &&
      playHistoryWaitOverFor.value !== userId
    );
  });

  const syncPlayHistory = async () => {
    const userId = login.userId.value;
    if (!userId) {
      userPlaylistHistory.value = [];
      activePlayHistoryId.value = null;
      activePlayHistoryStartedAtMs.value = null;
      playHistoryLoadedFor.value = null;
      playHistoryWaitOverFor.value = null;
      return;
    }

    setTimeout(() => {
      if (login.userId.peek() === userId) {
        playHistoryWaitOverFor.value = userId;
      }
    }, PLAY_HISTORY_WAIT_MS);
    try {
      userPlaylistHistory.value = await loadPlayHistory(userId);
    } catch (error) {
      console.error("Failed to sync playlist play history:", error);
    }
    if (login.userId.peek() === userId) {
      playHistoryLoadedFor.value = userId;
    }
  };

  effect(() => {
    void syncPlaylists();
  });

  effect(() => {
    void syncPlayHistory();
  });

  // Mirror queue position into the active history row whenever it changes.
  // Identical step patches are no-ops for the backend (see persistPlayHistoryPatch),
  // so the write that beginPlayHistory already did is not immediately repeated.
  effect(() => {
    const historyId = activePlayHistoryId.value;
    const playingState = playing.value;
    if (!historyId || !playingState) {
      return;
    }
    const step = playingState.currentIndex.value;
    const queue = playingState.queue.value;
    void patchActivePlayHistory({
      currentStep: step,
      totalSteps: queue.length,
      lastItem: queue[step] ?? null,
    });
  });

  // Duration for an active session is refreshed locally on step changes and
  // flushed to the backend on stop — no idle 5s recordData timer.

  // Registered before the deep-link autoplay check below, since that check can
  // synchronously reach `startPlaying` -> `enableExtension`.
  //
  // Each enablement owns its own live playing state, built here from the
  // serializable `data` the enablement was given. Because `SessionsManager`
  // mirrors that `data` across a shared session, playback (queue + position)
  // stays in sync between participants.
  readingExtensionManager.registerReadingExtension({
    id: PLAYLIST_READING_EXTENSION_ID,
    activate: (ctx): ReadingExtensionInstance => {
      const { readingState } = ctx;
      // Narration this playlist paused. Empty when a later playlist on the
      // same tab finds Audio Reader already paused: the first list stays.
      let pausedByThis: PausedNarration[] = [];
      rememberPaused.set(readingState, (items) => {
        if (items.length === 0) {
          return;
        }
        const seen = new Set(pausedByThis.map((item) => item.readingState));
        const extra = items.filter((item) => !seen.has(item.readingState));
        if (extra.length === 0) {
          return;
        }
        pausedByThis = [...pausedByThis, ...extra];
      });
      // The registry is non-generic (`TData = unknown`); this extension owns the
      // shape it stores, so narrow the data signal to it here.
      const data = ctx.data as Signal<PlaylistReadingData | undefined>;
      const initial: PlaylistReadingData = data.peek() ?? {
        playlists: [],
        queue: [],
        step: 0,
      };

      // The tab this reading state belongs to, so bible-verse items navigate
      // it. Looked up when needed: a session's tab joins `tabs` only after
      // its reading state, and with it this extension, has started.
      const findTab = () =>
        tabs.tabs.value.find((t) => t.readingState === readingState) ?? null;

      const playingState = createPlayingState(
        initial.playlists,
        findTab,
        () => {
          const playlist = playingState.playlists.peek()[0];
          if (playlist && isRecordedPlaylist(playlist)) {
            showFinishedPlaylist(playlist);
          }
        },
        (options) => {
          const second = tabs.createDetachedReadingState(options);
          const tab = untracked(findTab);
          const detach = tab ? tabs.attachReadingState(tab, second) : () => {};
          return {
            readingState: second,
            dispose: () => {
              detach();
              second.dispose();
            },
          };
        }
      );
      // Apply the synced queue + position (a peer's queue may differ from the
      // raw playlist items after add/remove/reorder).
      playingState.setState(initial);

      // Outbound: mirror local playback changes (advance, queue edits) into the
      // serializable `data` so they propagate to session participants. Guarded
      // by a structural compare so it never fights the inbound effect.
      const disposeOut = effect(() => {
        const snapshot: PlaylistReadingData = {
          playlists: playingState.playlists.value,
          queue: playingState.queue.value,
          step: playingState.currentIndex.value,
          detour: playingState.detour.value,
        };
        if (!jsonEqual(data.peek(), snapshot)) {
          data.value = snapshot;
        }
      });

      // Inbound: apply remote `data` changes onto the live playing state.
      // `setState` no-ops per field when unchanged, so this settles without
      // ping-ponging with the outbound effect.
      const disposeIn = effect(() => {
        const next = data.value;
        if (next) {
          // Untracked: applying the state reads the playing state's own
          // signals, and depending on them would re-apply this (by then
          // stale) data whenever playback moved, undoing the move.
          untracked(() => void playingState.setState(next));
        }
      });

      // A saved playlist's path carries the step. A scripture step moves the
      // reader, and that navigation writes the URL; a text or link step
      // doesn't, so it asks for the URL write itself.
      let lastIndex = playingState.currentIndex.peek();
      const disposeStepUrl = effect(() => {
        const index = playingState.currentIndex.value;
        if (index === lastIndex) {
          return;
        }
        lastIndex = index;
        const item = playingState.currentItem.peek();
        if (item && item.type !== "bible-verse") {
          readingState.requestUrlUpdate();
        }
      });

      // Reports a `playlist_finished` event the first time *this client's
      // own* forward navigation reaches the last item in the queue. Hooked
      // onto `next()` itself rather than a reactive effect on `currentIndex`,
      // because `next()` is only ever called by this client's own advance —
      // never by an inbound session sync (which moves the index via
      // `setState` instead, so every synced participant's index can shift
      // without each of them having "finished" anything) and never by a
      // queue edit (`removeFromQueue` clamping the index after the trailing
      // items are deleted doesn't call `next()` either). Comparing the index
      // before/after also rules out a single-item queue's starting position,
      // a deep link that opens directly on the last step, and a redundant
      // press of "next" while already on the last item — none of those are a
      // forward move. Guarded by `hasFiredFinished` so navigating back and
      // forth over the last item doesn't re-report it.
      let hasFiredFinished = false;
      const localNext = playingState.next;
      playingState.next = async (): Promise<void> => {
        const before = playingState.currentIndex.peek();
        await localNext();
        const after = playingState.currentIndex.peek();
        const queueLength = playingState.queue.peek().length;
        if (
          hasFiredFinished ||
          after <= before ||
          queueLength === 0 ||
          after !== queueLength - 1
        ) {
          return;
        }
        hasFiredFinished = true;
        capturePlaylistEvent(
          "playlist_finished",
          playingState.playlists.peek()
        );
      };

      // Playback governs stepping *within* the queue; at its edges the reader's
      // own chapter navigation takes over again. Before this, reaching the last
      // item left next/previous permanently dead — nothing stops playback from
      // the reading plans pane (its player lives in the discover pane, which
      // isn't even open), so the reader simply looked broken with no way out.
      const hasNext = computed(
        () =>
          playingState.hasNext.value ||
          (playingState.canFinish.value &&
            !playingState.finishPromptShown.value) ||
          !!readingState.chapterData.value?.nextChapterApiLink
      );
      const hasPrevious = computed(
        () =>
          playingState.hasPrevious.value ||
          !!readingState.chapterData.value?.previousChapterApiLink
      );

      const instance: PlaylistReadingExtensionInstance = {
        playingState,

        hasNext,
        hasPrevious,

        transformShortSubTitle: ({ data, label }) => {
          const current = data.value;
          const firstPlaylist = current?.playlists[0];
          return firstPlaylist?.title ?? label;
        },

        transformSubTitle: ({ data, label }) => {
          const current = data.value;
          const firstPlaylist = current?.playlists[0];
          return firstPlaylist?.title ?? label;
        },

        // A saved playlist plays at its own path,
        // `/{lang}/playlist/{locator}/{title}/{step}` (step 1-based), in place
        // of the chapter's. Ad-hoc queues have no record to point at, so they
        // keep the chapter's path and the query params below.
        transformUrlPath: ({ pathname }) => {
          const current = data.value;
          const firstPlaylist = current?.playlists[0];
          if (
            !current ||
            !firstPlaylist ||
            !isRecordedPlaylist(firstPlaylist) ||
            current.queue.length === 0
          ) {
            return pathname;
          }
          return buildSharedPagePath({
            kind: "playlist",
            language: i18n.language.peek(),
            locator: getPlaylistLocator(firstPlaylist),
            title: firstPlaylist.title,
            step: Math.max(0, current.step) + 1,
          });
        },

        // Always active (independent of `isShared`): contributes the
        // `playlist`/`playlistStep` query params for an ad-hoc queue's URL,
        // and clears them for a saved playlist, whose path carries both.
        // Falls back to the last-seen locator while nothing is playing so the
        // param doesn't flash-clear during an async deep-link load.
        transformQueryParams: ({ queryParams }) => {
          const current = data.value;
          const firstPlaylist = current?.playlists[0];
          if (firstPlaylist && isRecordedPlaylist(firstPlaylist)) {
            return { ...queryParams, playlist: null, playlistStep: null };
          }
          // Emit `playlistStep` only when a playlist is actually loaded; an
          // enablement with no playlist reads as "nothing playing" (step
          // absent), with `playlist` falling back to the last-seen locator.
          return {
            ...queryParams,
            playlist: firstPlaylist
              ? getPlaylistLocator(firstPlaylist)
              : initialPlaylistLocator.value,
            playlistStep: firstPlaylist ? current!.step.toString() : null,
          };
        },
        // Navigation hooks are unconditional now that playback state is synced:
        // any participant can drive next/previous and it propagates via `data`.
        // These return synchronously when they decline to intervene. Chapter
        // navigation writes its new position before the first `await`, so an
        // `async` hook here would put a microtask in front of every press —
        // enough for two quick presses to compute the same target.
        // At the ends of the queue these fall through to `default` rather than
        // `prevent`, so the reader keeps navigating chapter by chapter once the
        // queue is exhausted instead of going dead (see `hasNext` above). The
        // one exception is the first step past a saved playlist's last item,
        // which shows the finished page instead.
        navigateNext: () => {
          if (playingState.queue.value.length === 0) {
            return { type: "default" };
          }
          if (!playingState.hasNext.value) {
            if (
              !playingState.canFinish.value ||
              playingState.finishPromptShown.value
            ) {
              return { type: "default" };
            }
            return playingState
              .next()
              .then(() => ({ type: "prevent" }) as const);
          }
          return playingState.next().then(() => ({ type: "prevent" }) as const);
        },
        navigatePrevious: () => {
          if (
            playingState.queue.value.length === 0 ||
            !playingState.hasPrevious.value
          ) {
            return { type: "default" };
          }
          return playingState
            .previous()
            .then(() => ({ type: "prevent" }) as const);
        },
        // Keeps the mobile swipe preview honest: while playing, the next chapter
        // is the queue's next scripture step, not the chapter that happens to
        // follow this one. A plan session whose readings jump between books
        // (Genesis 1, then Exodus 2) used to animate in Genesis 2 and then land
        // on Exodus 2 — the swipe looked broken.
        getAdjacentChapter: ({ direction }) => {
          const queue = playingState.queue.value;
          if (queue.length === 0) {
            return undefined; // nothing playing — the reader's own neighbour
          }
          const stepIndex =
            playingState.currentIndex.value + (direction === "next" ? 1 : -1);
          const step = queue[stepIndex];
          if (!step) {
            if (
              direction === "next" &&
              playingState.canFinish.value &&
              !playingState.finishPromptShown.value
            ) {
              // This step shows the finished page and stays put.
              return null;
            }
            // Past the queue's edge, navigation falls through to the reader's
            // own chapter stepping, so preview that instead.
            return undefined;
          }
          if (step.type !== "bible-verse") {
            // A text/link step doesn't move the reader (it opens a modal), so
            // the chapter on screen is what stays. Nothing to preview.
            return null;
          }
          return {
            translationId: step.translationId,
            bookId: step.ref.bookId,
            chapter: step.ref.chapter,
          };
        },
        dispose: () => {
          disposeOut();
          disposeIn();
          disposeStepUrl();
          playingState.dispose();
          // Its Done stops this playback; with the playback gone some other
          // way (stopped, or by a session peer) it would stop the wrong one.
          dismissFinishedPlaylist();
          const paused = pausedByThis;
          pausedByThis = [];
          rememberPaused.delete(readingState);
          resumeNarrationHeldBy(readingState, paused);
        },
      };
      // The registry erases `TData` to `unknown`; the extra `playingState`
      // property and the data-typed hooks are safe here (the hooks read
      // playback from the closure, not `ctx.data`).
      return instance as unknown as ReadingExtensionInstance;
    },
  });

  const playlistPageLoader = createSharedPageLoader({
    os,
    navigation,
    kind: "playlist",
    schema: PlaylistSchema,
    author: (playlist) => playlist,
    initialSeed: initialPlaylistPageSeed,
    findLoadedCustomization: options.findLoadedCustomization,
  });
  const playlistPage = playlistPageLoader.page;

  /**
   * Author names already looked up, so playback doesn't re-read a profile
   * every time it starts. Keyed by everything the name depends on: a
   * library's playlist falls back to its own author's name when its branding
   * has none, so two authors in one library mustn't share an entry. A lookup
   * that found no name isn't kept, so a later playback can try again.
   */
  const authorNameCache = new Map<string, Promise<string | null>>();
  const getAuthorName = (author: SharedPageAuthor): Promise<string | null> => {
    const key = JSON.stringify([
      author.authorUserId,
      author.recordName,
      author.customizationLocator ?? null,
    ]);
    const cached = authorNameCache.get(key);
    if (cached) {
      return cached;
    }
    const lookup = loadSharedPageAuthorName(
      os,
      author,
      options.findLoadedCustomization
    ).then((name) => {
      if (!name) {
        authorNameCache.delete(key);
      }
      return name;
    });
    authorNameCache.set(key, lookup);
    return lookup;
  };

  /**
   * The name the playlist (or reading plan) that's playing is credited to,
   * for the player: its Custom Branding's, or else its author's. Null while
   * it loads, and for queues no one authored or whose author has no name.
   */
  const playingAuthorName = signal<string | null>(null);
  effect(() => {
    const first = playing.value?.playlists.value[0];
    const userId = first?.authorUserId;
    playingAuthorName.value = null;
    if (!first || !userId) {
      return;
    }
    const recordName = isRecordedPlaylist(first)
      ? first.recordName
      : first.sourceRecordName;
    // Without the record it's in, a branding can't be checked to own it, so
    // it's credited to its author.
    const author: SharedPageAuthor = recordName
      ? {
          authorUserId: userId,
          recordName,
          customizationLocator: first.customizationLocator,
        }
      : { authorUserId: userId, recordName: userId };
    // Started from a playlist page, the name is already loaded.
    const page = playlistPage.peek();
    if (
      page?.item.authorUserId === author.authorUserId &&
      page.item.recordName === author.recordName &&
      page.item.customizationLocator === author.customizationLocator &&
      page.authorName
    ) {
      playingAuthorName.value = page.authorName;
      return;
    }
    let current = true;
    void getAuthorName(author).then((name) => {
      if (current) {
        playingAuthorName.value = name;
      }
    });
    return () => {
      current = false;
    };
  });

  /**
   * What pressing play on a playlist does: goes to its shareable page, the
   * same fullscreen page its link opens on, whose Start Reading button starts
   * it. A playlist with no record of its own has no page, so it just plays.
   */
  const openPlaylistPage = (playlist: SimplePlaylist): void => {
    if (!isRecordedPlaylist(playlist)) {
      startPlaying(playlist);
      return;
    }
    const parsed = PlaylistSchema.safeParse(playlist);
    goToPlaylistPage(playlist, parsed.success ? parsed.data : null);
  };

  /**
   * Goes to a playlist's page knowing only where it's stored, as a saved
   * playlist does; the page loads the playlist itself, as from its link.
   */
  const openPlaylistPageFor = (
    playlist: Pick<Playlist, "recordName" | "id" | "title">
  ): void => {
    goToPlaylistPage(playlist, null);
  };

  /** Shows `loaded` straight away when the caller already has it. */
  const goToPlaylistPage = (
    playlist: Pick<Playlist, "recordName" | "id" | "title">,
    loaded: Playlist | null
  ): void => {
    // Read before the page opens, which closes Discover and clears the view.
    const discoverOpenBefore = view.peek() === "discover";
    const addressBefore = navigation.currentUrl.peek().href;
    // As opening the link would, so the page isn't a layer over playback.
    if (playing.peek()) {
      stopPlaying();
    }
    if (loaded) {
      playlistPageLoader.show(getPlaylistLocator(playlist), loaded);
    }
    navigation.pushOpenedInApp(getPlaylistUrl(playlist));
    playlistPageOpenedFrom = {
      backHref: addressBefore,
      discoverOpen: discoverOpenBefore,
    };
  };

  /**
   * The address the last playlist page opened within the app (from My content,
   * Discover) was opened from, and whether Discover was open then. Kept until
   * that address shows again, even while the reader is elsewhere, such as
   * reading from the page.
   */
  let playlistPageOpenedFrom: {
    backHref: string;
    discoverOpen: boolean;
  } | null = null;

  /**
   * The playlist page's Back: goes back to where in the app it was opened
   * from, as the browser's Back would. False, and nothing done, when the history
   * entry before it isn't that place: it was opened from its link, or something
   * opened over it (a popup, the editor) has since been closed.
   */
  const backFromPlaylistPage = (): boolean => {
    if (!navigation.isCurrentEntryOpenedInApp()) {
      return false;
    }
    navigation.go(-1);
    return true;
  };

  // Going back to where the page was opened from, by its Back or the browser's,
  // reopens Discover if it was open then. The address records that too, but
  // each layout only acts on its own parameter (`discover` on a phone, `search`
  // on desktop), so this covers a window that changed layout in between.
  if (!import.meta.env.SSR) {
    effect(() => {
      const href = navigation.currentUrl.value.href;
      untracked(() => {
        const openedFrom = playlistPageOpenedFrom;
        if (!openedFrom || href !== openedFrom.backHref) {
          return;
        }
        playlistPageOpenedFrom = null;
        if (openedFrom.discoverOpen) {
          // Deferred: leaving the page also closes the page's pane in this
          // same update, and the pane -> view effect would clear a view set
          // before then, as its pane is still not open.
          queueMicrotask(() => {
            view.value = "discover";
          });
        }
      });
    });
  }

  /**
   * Where to continue the current playlist page's playlist from, when the
   * user's play history has them partway through it; else null. Past the
   * first step and not finished, since continuing from the first step is
   * just starting. `step` is the queue step to start at; `itemIndex` is the
   * item it belongs to, for the page's list of items. Null as well when the
   * playlist has since lost that step, so the page offers Start Reading.
   */
  const playlistPageResume = computed<{
    step: number;
    itemIndex: number;
  } | null>(() => {
    const page = playlistPage.value;
    if (!page) {
      return null;
    }
    const key = playlistPlayHistoryKey({
      playlistRecordName: page.item.recordName,
      playlistId: page.item.id,
    });
    const entry = userPlaylistHistory.value.find(
      (row) => playlistPlayHistoryKey(row) === key
    );
    if (
      !entry ||
      entry.currentStep <= 0 ||
      isPlaylistPlayHistoryComplete(entry)
    ) {
      return null;
    }
    const itemIndex = playlistItemIndexOfStep(
      page.item.items,
      entry.currentStep
    );
    return itemIndex === null ? null : { step: entry.currentStep, itemIndex };
  });

  const startPlaylistPageAt = (step: number): void => {
    const page = playlistPage.peek();
    if (!page) {
      return;
    }
    // Push a new history entry before playback starts, so Back from playing
    // returns to the playlist's page, its home. Starting first would rewrite
    // the page's own entry into the first step's path (enabling playback
    // replaces the current URL), leaving nothing to go back to. Wait until
    // playback is actually starting: Cancel must leave the user on this page.
    startPlaying(page.item, step, {
      sharedOpening: true,
      onStart: () => tabs.leaveStaticPage({ push: true }),
    });
  };

  /**
   * Starts the current playlist page's playlist from its first item and
   * leaves the playlist page for the reader.
   */
  const startPlaylistPage = (): void => startPlaylistPageAt(0);

  /**
   * Starts the current playlist page's playlist where the user left off
   * (`playlistPageResume`), or from the first item when they hadn't.
   */
  const continuePlaylistPage = (): void =>
    startPlaylistPageAt(playlistPageResume.peek()?.step ?? 0);

  /**
   * The step the URL is playing, 1-based, when it's a playing playlist's own
   * path; null on the playlist's page itself or anywhere else.
   */
  const playlistPageStep = computed<number | null>(
    () =>
      parsePlaylistPagePath(
        navigation.currentUrl.value.pathname,
        navigation.basePath
      )?.step ?? null
  );

  // Inbound (URL -> state) half of the `playlist`/`playlistStep` sync. Reads
  // both params together so pasting a link with a nonzero step while
  // something else is playing resolves to the right playlist *and* step in
  // one coordinated call, rather than racing an async playlist load against a
  // synchronous jump on the (still old) previous playing state.
  //
  // Every playback-state read below uses `.peek()` deliberately: this must be
  // an effect over `navigation.currentUrl` alone. If it also tracked `playing`
  // (etc.), it would re-run every time playback state changes for any reason
  // (e.g. `startPlaying` itself) and, seeing the URL hasn't caught up yet
  // (that happens separately, via `transformQueryParams`/`TabsManager`), would
  // wrongly treat the still-stale URL as an external "stop playback" request.
  //
  // The locator on the URL *before* this change. Closing Profile or playlist
  // history rewrites the URL, and that write can land before playback has
  // put its locator there. A URL that never asked for playback is not a
  // request to stop; leaving one that did (Back, a link without it) is.
  let previousPlaylistLocator: string | null =
    playbackRequestFromUrl(navigation.currentUrl.peek(), navigation.basePath)
      ?.locator ?? null;

  const syncPlayingFromUrl = () => {
    const request = playbackRequestFromUrl(
      navigation.currentUrl.value,
      navigation.basePath
    );
    const priorPlaylistLocator = previousPlaylistLocator;
    previousPlaylistLocator = request?.locator ?? null;

    const playingState = playing.peek();
    const firstPlaylist = playingState?.playlists.peek()[0];
    const locator = playingState
      ? firstPlaylist
        ? getPlaylistLocator(firstPlaylist)
        : null
      : initialPlaylistLocator.peek();

    if ((request?.locator ?? null) === locator) {
      if (
        playingState &&
        request?.stepIndex != null &&
        request.stepIndex !== playingState.currentIndex.peek()
      ) {
        void playingState.jumpTo(request.stepIndex);
      }
      return;
    }

    if (!request) {
      if (playing.peek() && priorPlaylistLocator == null) {
        return;
      }
      stopPlaying();
      return;
    }

    void startPlayingLocator(request.locator, request.stepIndex);
  };

  effect(() => {
    void navigation.currentUrl.value;
    syncPlayingFromUrl();
  });

  let resolveInitialPlayback: () => void = () => {};
  /**
   * Settles once the playback the initial URL asked for has started and the
   * reader has moved to its step (or failed to). The server waits on this so
   * a reload mid-playlist renders the step's chapter, and the client waits on
   * it before hydrating so its first render matches. Resolved immediately
   * when the URL asked for no playback.
   */
  const initialPlaybackPromise = new Promise<void>((resolve) => {
    resolveInitialPlayback = resolve;
  });

  if (initialPlaybackRequest) {
    // A playing path's playlist is what the page loader is already fetching
    // (or was seeded with); waiting for it saves loading it twice.
    const ready =
      parsePlaylistPagePath(navigation.initialUrl.pathname, navigation.basePath)
        ?.step != null
        ? playlistPageLoader.initialLoadPromise
        : Promise.resolve();
    void ready
      .then(() =>
        startPlayingLocator(
          initialPlaybackRequest.locator,
          initialPlaybackRequest.stepIndex
        )
      )
      .finally(() => {
        // The fallback locator only bridges this initial async load. Clear it
        // once settled so a later switch to a non-playing tab (whose URL has
        // no playback in it) isn't misread as a stale request for it.
        initialPlaylistLocator.value = null;
        resolveInitialPlayback();
      });
  } else {
    resolveInitialPlayback();
  }

  /**
   * Starts the playback the URL asks for on the active tab, if that tab
   * isn't already playing it. Restoring saved tabs after mount can replace
   * the tab the initial playback started on, and nothing about the URL
   * changes to trigger the sync above, so the app calls this after restoring.
   */
  const resumePlaybackFromUrl = (): void => {
    if (initialPlaylistLocator.peek()) {
      return; // The initial load is still starting it, on whatever tab is active then.
    }
    const request = playbackRequestFromUrl(
      navigation.currentUrl.peek(),
      navigation.basePath
    );
    if (!request) {
      return;
    }
    const firstPlaylist = playing.peek()?.playlists.peek()[0];
    if (
      firstPlaylist &&
      getPlaylistLocator(firstPlaylist) === request.locator
    ) {
      return;
    }
    void startPlayingLocator(request.locator, request.stepIndex);
  };

  // Unsaved edits are kept in this browser (see `PlaylistDrafts`) as they're
  // made, so a refresh or a closed tab doesn't lose them. Saving or
  // discarding forgets them. Playlists are small, so writing on every change
  // costs little, and leaves nothing unwritten when the page goes.

  /** Keeps the open draft, or forgets it when nothing's changed. */
  function keepDraftNow(): void {
    const draft = editingPlaylist.peek();
    const baseline = editingPlaylistBaseline.peek();
    if (!draft || !baseline) {
      return;
    }
    const locator = getPlaylistLocator(draft);
    if (isEditingPlaylistDirty()) {
      writePlaylistDraft(locator, {
        draft,
        baseline,
        saved: editingSaved,
        editedAtMs: Date.now(),
      });
    } else {
      clearPlaylistDraft(locator);
    }
  }

  function forgetDraft(locator: string): void {
    clearPlaylistDraft(locator);
  }

  if (!import.meta.env.SSR) {
    effect(() => {
      if (!editingPlaylist.value) {
        return;
      }
      void editingPlaylistBaseline.value;
      untracked(keepDraftNow);
    });
  }

  // The editor's place in the URL, under the playlist's own path:
  // `/{lang}/playlist/{locator}/{slug}/edit` for its list of steps, then
  // `…/edit/details`, `…/edit/step/{step}` and `…/edit/step/{step}/settings`
  // (see `SharedPageEditScreen`). Each move pushes a history entry, so Back
  // and Forward step through the editor, and a reload reopens it where it
  // was. The draft itself isn't kept across a reload: a saved playlist
  // reopens as saved, and one never saved reopens empty.

  interface EditorRoute {
    locator: string;
    step: number | null;
    details: boolean;
    settings: boolean;
  }

  const editorRouteFromUrl = (url: URL): EditorRoute | null => {
    const page = parsePlaylistPagePath(url.pathname, navigation.basePath);
    const edit = page?.edit;
    if (!page || !edit) {
      return null;
    }
    return {
      locator: page.locator,
      step: edit.screen === "step" ? edit.step : null,
      details: edit.screen === "details",
      settings: edit.screen === "step" && edit.settings,
    };
  };

  /** The path of the editor screen `route` names. */
  const editorPath = (route: EditorRoute, title: string | null): string =>
    buildSharedPagePath({
      kind: "playlist",
      language: i18n.language.peek(),
      locator: route.locator,
      title,
      edit:
        route.step != null
          ? { screen: "step", step: route.step, settings: route.settings }
          : route.details
            ? { screen: "details" }
            : { screen: "steps" },
    });

  /**
   * Where the URL was when the editor opened (the reader, or the playlist's
   * page), for closing the editor with its own buttons to return to. Null
   * when it opened straight onto its path (a reload, or Forward).
   */
  let urlBeforeEditor: string | null = null;

  /** The editor the URL asks for, while its playlist is still loading. */
  const pendingEditorRoute = signal<EditorRoute | null>(null);
  /**
   * The draft the browser's Back took the editor away from, so Forward can
   * bring it back with its unsaved changes.
   */
  let leftDraft: {
    draft: Playlist;
    baseline: Playlist | null;
    saved: boolean;
  } | null = null;

  /** The open draft, while the editor is showing. */
  const openEditorDraft = () =>
    untracked(isEditorViewOpen) ? editingPlaylist.peek() : null;

  /** Puts the open editor on the step and sheets `route` names. */
  const showEditorRoute = (route: EditorRoute) => {
    const count = editingPlaylist.peek()?.items.length ?? 0;
    // A step that's no longer there (the list changed) is the list.
    const index =
      route.step != null && route.step <= count ? route.step - 1 : -1;
    if (index !== (route.step ?? 0) - 1 || (route.settings && index < 0)) {
      // Writing what's really open corrects the URL rather than moving on.
      replaceNextEditorUrlWrite();
    }
    batch(() => {
      if (editorStepIndex.peek() !== index) {
        selectEditorStep(index);
      }
      editorDetailsSheetOpen.value = route.details;
      editorStepSettingsOpen.value = index >= 0 && route.settings;
    });
  };

  /** Leaves the editor for the browser's Back, keeping its draft for Forward. */
  const leaveEditorForUrl = () => {
    keepDraftNow();
    urlBeforeEditor = null;
    const draft = editingPlaylist.peek();
    leftDraft = draft
      ? { draft, baseline: editingPlaylistBaseline.peek(), saved: editingSaved }
      : null;
    linkPreviews.cancel();
    closeEditorUi();
    batch(() => {
      editingPlaylist.value = null;
      editingPlaylistBaseline.value = null;
      view.value = viewBeforeEditor;
    });
  };

  const openEditorForUrl = (route: EditorRoute) => {
    const parsed = parseRecordLocator(route.locator);
    if (!parsed) {
      // Dropping it corrects the URL rather than moving on.
      replaceNextEditorUrlWrite();
      pendingEditorRoute.value = null;
      return;
    }
    const left = leftDraft;
    if (left && getPlaylistLocator(left.draft) === route.locator) {
      leftDraft = null;
      openDraft(
        left.draft,
        left.baseline ?? clonePlaylist(left.draft),
        left.saved
      );
      showEditorRoute(route);
      return;
    }
    // A playlist never saved has nothing to load, but may have a draft kept.
    // (A saved one's is restored once it's known to be current.)
    const kept = readPlaylistDraft(route.locator);
    if (kept && !kept.saved) {
      openDraft(kept.draft, kept.baseline, false);
      showEditorRoute(route);
      return;
    }
    const saved = userPlaylists
      .peek()
      .find((playlist) => getPlaylistLocator(playlist) === route.locator);
    if (saved) {
      restorePlaylistForEditing(saved);
      showEditorRoute(route);
      return;
    }
    pendingEditorRoute.value = route;
    void loadPlaylist(parsed.recordName, parsed.address)
      .catch(() => null)
      .then((loaded) => {
        const pending = pendingEditorRoute.peek();
        if (pending?.locator !== route.locator) {
          return; // The URL has moved on.
        }
        // Opening it fills in the URL that was already asked for.
        replaceNextEditorUrlWrite();
        batch(() => {
          pendingEditorRoute.value = null;
          if (loaded) {
            restorePlaylistForEditing(loaded);
          } else {
            const now = Date.now();
            const blank = PlaylistSchema.parse({
              id: parsed.address,
              recordName: parsed.recordName,
              authorUserId: parsed.recordName,
              title: null,
              description: null,
              heroImageUrl: null,
              items: [],
              createdAtMs: now,
              updatedAtMs: now,
            });
            openDraft(blank, clonePlaylist(blank), false);
          }
          showEditorRoute(pending);
        });
      });
  };

  const applyEditorRoute = (route: EditorRoute | null) => {
    const open = openEditorDraft();
    if (!route) {
      pendingEditorRoute.value = null;
      if (open) {
        leaveEditorForUrl();
      }
      return;
    }
    if (open && getPlaylistLocator(open) === route.locator) {
      showEditorRoute(route);
      return;
    }
    if (pendingEditorRoute.peek()?.locator === route.locator) {
      pendingEditorRoute.value = route;
      return;
    }
    openEditorForUrl(route);
  };

  if (!import.meta.env.SSR) {
    // URL -> editor first, so a reload's route is waiting before the editor
    // -> URL effect below first runs; otherwise that run would clear it.
    effect(() => {
      const url = navigation.currentUrl.value;
      untracked(() => applyEditorRoute(editorRouteFromUrl(url)));
    });

    effect(() => {
      const draft = isEditorViewOpen() ? editingPlaylist.value : null;
      const pending = pendingEditorRoute.value;
      const step = editorStepIndex.value;
      const details = editorDetailsSheetOpen.value;
      const settings = editorStepSettingsOpen.value;
      // The saved title, not the draft's: the slug shouldn't change, and cost
      // history entries, with every letter typed into the title.
      const title = editingPlaylistBaseline.value?.title ?? null;
      untracked(() => {
        const url = navigation.currentUrl.peek();
        const onEditorPath = !!editorRouteFromUrl(url);
        if (draft) {
          if (!onEditorPath) {
            urlBeforeEditor = url.href;
          }
          const path = editorPath(
            {
              locator: getPlaylistLocator(draft),
              step: step >= 0 ? step + 1 : null,
              details,
              settings: step >= 0 && settings,
            },
            title
          );
          navigation.updatePathAndQueryParams(path, {}, replaceEditorUrlWrite);
        } else if (!pending && onEditorPath) {
          // Closed with its own buttons, or saved: to the playlist's page, or
          // back where it opened from.
          const before = urlBeforeEditor;
          urlBeforeEditor = null;
          const page = closingToPage;
          if (page) {
            // Shown as it now stands rather than as any earlier load had it.
            playlistPageLoader.show(getPlaylistLocator(page), page);
            navigation.push(getPlaylistUrl(page));
          } else if (before) {
            navigation.push(before);
          } else {
            tabs.leaveStaticPage({ push: true });
          }
        }
      });
    });
  }

  /**
   * Builds the AI tools that let a provider edit whatever playlist is
   * currently open in the editor (`editingPlaylist`): add/update/delete items
   * and update the playlist metadata. Each tool reads `editingPlaylist` live
   * at call time, so it always targets the playlist being edited at that
   * moment rather than a fixed snapshot.
   */
  const getEditPlaylistTools = () => {
    const insertPlaylistItemTool = generateFunctionTool({
      name: "insertPlaylistItem",
      description: "Inserts an item into the playlist.",
      parameters: AIPlaylistItemSchema.extend({
        index: z.number(),
      }),
      function: async (args) => {
        try {
          return insertEditingPlaylistItem(
            args.index,
            convertToPlaylistItem(args)
          );
        } catch (err) {
          return `error: ${err instanceof Error ? err.message : String(err)}`;
        }
      },
    });

    const updatePlaylistItemTool = generateFunctionTool({
      name: "updatePlaylistItem",
      description: "Updates an item in the playlist.",
      parameters: AIPlaylistItemSchema.extend({
        index: z.number(),
      }),
      function: async (args) => {
        try {
          return updateEditingPlaylistItem(
            args.index,
            convertToPlaylistItem(args)
          );
        } catch (err) {
          return `error: ${err instanceof Error ? err.message : String(err)}`;
        }
      },
    });

    const movePlaylistItemTool = generateFunctionTool({
      name: "movePlaylistItem",
      description: "Moves an item in the playlist.",
      parameters: z.object({
        originalIndex: z.number(),
        newIndex: z.number(),
      }),
      function: async (args) =>
        reorderEditingPlaylistItem(args.originalIndex, args.newIndex),
    });

    const deletePlaylistItemTool = generateFunctionTool({
      name: "deletePlaylistItem",
      description: "Deletes an item from the playlist.",
      parameters: z.object({
        index: z.number(),
      }),
      function: async (args) => removeEditingPlaylistItem(args.index),
    });

    const updatePlaylistTool = generateFunctionTool({
      name: "updatePlaylistMetadata",
      description: "Updates the playlist metadata (title, description)",
      parameters: z.object({
        title: z.string(),
        description: z.string().nullable(),
      }),
      function: async (args) => {
        const current = editingPlaylist.value;
        if (!current) {
          return "error: no playlist is currently being edited";
        }

        return updateEditingPlaylistMetadata({
          title: args.title,
          description: args.description ?? current.description ?? null,
        });
      },
    });

    const getPlaylistStateTool = generateFunctionTool({
      name: "getPlaylistState",
      description:
        "Returns the current, live contents of the playlist being edited (title, description, and items). Always call this to check the playlist's actual state instead of relying on anything said earlier in the conversation — earlier tool results may no longer be accurate (e.g. if the user undid or discarded a change).",
      parameters: z.object({}),
      function: async () => {
        const current = editingPlaylist.value;
        if (!current) {
          return "error: no playlist is currently being edited";
        }
        return JSON.stringify(buildGeneratedPlaylist(current));
      },
    });

    return [
      updatePlaylistTool.tool,
      insertPlaylistItemTool.tool,
      updatePlaylistItemTool.tool,
      deletePlaylistItemTool.tool,
      movePlaylistItemTool.tool,
      getPlaylistStateTool.tool,
    ];
  };

  /** Converts a `Playlist` into the AI-facing `GeneratedPlaylist` shape. */
  const buildGeneratedPlaylist = (playlist: Playlist): GeneratedPlaylist => ({
    title: playlist.title ?? null,
    description: playlist.description ?? null,
    items: playlist.items.map((i) => convertToAiPlaylistItem(i)),
  });

  // While a playlist is open in the editor, expose the playlist-editing tools
  // to every AI chat via `ChatsManager`, so an AI participant can add/update/
  // remove items and edit the title/description as the user asks. Withdrawn
  // as soon as the user leaves the editor (save or cancel), so the tools
  // aren't offered outside of an actual editing session.
  effect(() => {
    if (!editingPlaylist.value || !isDiscoverOpen.value) {
      chats.removeContext(PLAYLIST_EDITOR_CHAT_CONTEXT_ID);
      return;
    }

    const generatedPlaylist = buildGeneratedPlaylist(editingPlaylist.value);
    const playlistLabel = editingPlaylist.value.title
      ? `"${editingPlaylist.value.title}"`
      : "this untitled playlist";
    chats.addContext({
      id: PLAYLIST_EDITOR_CHAT_CONTEXT_ID,
      label: {
        key: "playlist-editor",
        defaultValue: "Playlist Editor",
      },
      instructions: `The user is currently creating or editing a Bible reading playlist (${playlistLabel}). Use the provided tools to add, update, or remove playlist items, and to update the playlist's title and description, as the user asks. These tools ONLY ever apply to this one open playlist — never use them to satisfy a request for a different or additional playlist; if the user asks to create or edit some other playlist while this one is still open, tell them to close this editor first instead of reusing these tools on the wrong playlist. The snapshot below reflects the playlist's live, current state as of this message, and supersedes anything said earlier in the conversation (e.g. an item that was removed and then restored by cancelling); call getPlaylistState first if you need to confirm the current contents before answering a question about them. Playlist: ${JSON.stringify(generatedPlaylist)}`,
      tools: getEditPlaylistTools(),
    });
  });

  return {
    savePlaylist,
    deletePlaylist,
    clearHeroImage,
    createNewPlaylist,
    editPlaylist,
    saveEditingPlaylist,
    editingPlaylistSaved: editingPlaylistSaved as ReadonlySignal<boolean>,
    updateEditingPlaylistMetadata,
    uploadHeroImage,
    addEditingPlaylistItem,
    insertEditingPlaylistItem,
    updateEditingPlaylistItem,
    removeEditingPlaylistItem,
    reorderEditingPlaylistItem,
    duplicateEditingPlaylistItem,
    cancelEditingPlaylist,
    leaveEditorKeepingDraft,
    editorDraftChoice,
    continueEditorDraft,
    discardEditorDraft,
    dismissEditorDraftChoice,
    isEditingPlaylistDirty,
    editingPlaylistInvalidSteps,
    editorStepIndex,
    editorAddMenu,
    editorVersePickIndex,
    editorVersePickRef,
    editorChapterChange,
    editorPendingRef,
    applyEditorChapterChange,
    editorDetailsSheetOpen,
    editorStepSettingsOpen,
    estimateScriptureMinutes,
    scriptureEstimatorFor,
    isScriptureEstimateLoading,
    selectEditorStep,
    addEditorStep,
    applyEditorVersePick,
    pickEditorComparePassage,
    addEditorComparePassage,
    removeEditorComparePassage,
    playbackToCarry,
    carryPlaybackToActiveTab,
    backFromPlaylistPage,
    listPlaylists,
    getUserPlaylists,
    hasReadUserPlaylists,
    loadPlaylist,
    userPlaylists,
    userPlaylistHistory,
    availablePlaylists,
    view,
    actualView,
    editingPlaylist,
    editingPlaylistOnBack: editingPlaylistOnBack as ReadonlySignal<
      (() => void) | null
    >,
    playing,
    holdsReadingState,
    openingPlayback,
    openQueueItem,
    startPlaying,
    stopPlaying,
    playFromHistory,
    removePlayHistory,
    getPlaylistUrl,
    getPlaylistShareUrl,
    playlistPage,
    playlistPageStep,
    initialPlaybackPromise,
    resumePlaybackFromUrl,
    playingAuthorName,
    playlistPageNotFound: playlistPageLoader.notFound,
    playlistPageLoadFailed: playlistPageLoader.loadFailed,
    playlistPageRetrying: playlistPageLoader.retrying,
    retryPlaylistPage: playlistPageLoader.retry,
    initialPlaylistPageLoadPromise: playlistPageLoader.initialLoadPromise,
    getPlaylistPageSeed: playlistPageLoader.getSeed,
    startPlaylistPage,
    continuePlaylistPage,
    playlistPageResume,
    playHistoryLoading,
    openPlaylistPage,
    openPlaylistPageFor,
    finishedPlaylist:
      finishedPlaylist as ReadonlySignal<FinishedPlaylist | null>,
    closeFinishedPlaylist,
    dismissFinishedPlaylist,
    isDiscoverOpen,
    editorBehindDiscover,
    isEditorViewOpen,
    goBackFromPlayingView,
    isMobile,
  };
}
