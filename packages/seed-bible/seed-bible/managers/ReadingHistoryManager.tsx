import { debounce } from "es-toolkit";
import type { LoginManager } from "../managers/LoginManager";
import type {
  SharedDocument,
  SharedMap,
} from "@casual-simulation/aux-common/documents/SharedDocument";
import type { CasualOSManager } from "./OsManager";
import type {
  YjsSharedArray,
  YjsSharedMap,
} from "@casual-simulation/aux-common/documents/YjsSharedDocument";
import {
  createIndexedDbReadingHistoryStore,
  readingEventIdentity,
  readingEventYear,
  toReadingEvent,
  type OfflineReadingHistoryStore,
  type RecordReadingSpanInput,
  type StoredReadingEvent,
} from "./OfflineReadingHistoryStore";
import {
  createReadingHistorySyncManager,
  type ReadingHistorySyncManager,
} from "./ReadingHistorySyncManager";

export interface ReadingEvent {
  /**
   * The ID of the book that was read.
   */
  bookId: string;

  /**
   * The number of the chapter that was read.
   */
  chapter: number;

  /**
   * The ID of the user who read the chapter.
   */
  userId: string;

  /**
   * The unix time in seconds when the chapter event was started.
   */
  start: number;

  /**
   * The unix time in seconds when the chapter event was ended.
   */
  end: number;
}

let readingHistoryDocs: Record<string, Promise<SharedDocument>> = {};

export function clearReadingHistoryDocs() {
  readingHistoryDocs = {};
}

/**
 * `undefined` until the first caller asks, so nothing touches IndexedDB during
 * a server render.
 */
let sharedStore: OfflineReadingHistoryStore | null | undefined;

/**
 * The local store the functions in this module use when a caller doesn't name
 * one.
 *
 * A single instance per page load, because it is one database and every reading
 * event on this device belongs in it — `TodayManager` and Scripture Map both
 * call the functions here directly, and each holding its own store would mean
 * each holding its own connection to the same database.
 *
 * Null on a device that can't keep one (server-side rendering, or a browser
 * that blocks storage). Callers fall back to talking to the year document
 * directly, which is what the app did before this store existed.
 */
export function getSharedReadingHistoryStore(): OfflineReadingHistoryStore | null {
  if (sharedStore === undefined) {
    sharedStore = createIndexedDbReadingHistoryStore();
  }
  return sharedStore;
}

/** Resolves an explicit store option against the shared default. */
function resolveStore(
  store: OfflineReadingHistoryStore | null | undefined
): OfflineReadingHistoryStore | null {
  return store === undefined ? getSharedReadingHistoryStore() : store;
}

/** The shared document reading events live in unless a caller names another. */
const DEFAULT_READING_HISTORY_DOCUMENT = "reading_history";

/**
 * What each year document last said about its own connection.
 *
 * Writing an event is a local CRDT edit — `array.push` on a document held in
 * memory — which succeeds whether or not anything is listening at the other
 * end. So a write returning cleanly is no evidence the server received it, and
 * the document's own status report is the only evidence available.
 */
const documentSyncState = new WeakMap<SharedDocument, { synced: boolean }>();

/**
 * Starts following a document's connection, so a write into it can tell whether
 * it was going anywhere.
 *
 * A document with nothing to report — a test double, or any implementation that
 * doesn't publish status — is taken as connected. Only {@link
 * getReadingHistoryDocument} registers documents here, and everything it
 * registers is real.
 */
function trackDocumentSync(doc: SharedDocument): void {
  if (documentSyncState.has(doc)) {
    return;
  }
  const state = { synced: true };
  documentSyncState.set(doc, state);

  const statuses = doc.onStatusUpdated;
  if (!statuses || typeof statuses.subscribe !== "function") {
    return;
  }
  statuses.subscribe({
    next: (status) => {
      if (status.type === "sync") {
        state.synced = status.synced;
      } else if (status.type === "connection" && !status.connected) {
        state.synced = false;
      }
    },
    error: () => {
      state.synced = false;
    },
  });
}

/** Whether a document was still reporting itself synced. */
function isDocumentSynced(doc: SharedDocument): boolean {
  return documentSyncState.get(doc)?.synced !== false;
}

/**
 * Whether this device has a network at all.
 *
 * Asked alongside the document's own report because the two notice different
 * failures, and each is blind to the other's. A document only learns it is
 * disconnected when the websocket fires `close`, and a connection that goes away
 * underneath the socket — wifi switched off, a laptop suspended — leaves it
 * half-open with no close event until a send times out, which can be minutes. By
 * then a reading has been recorded as delivered several times over. This flips
 * the moment the interface goes.
 *
 * It is not sufficient on its own either: it stays true on a captive portal, and
 * it says nothing about a server that is refusing the record. That is what the
 * document's status covers. Together they catch both, and the same expression is
 * what `AnnotationSyncManager` and `OfflineTranslationsManager` already use.
 */
function isBrowserOnline(): boolean {
  return typeof navigator === "undefined" ? true : navigator.onLine !== false;
}

/**
 * Whether an edit to a year's document would go anywhere now.
 *
 * An edit made while it can't is not simply held until the connection returns.
 * The CasualOS client keeps each one as its own unconfirmed update and, on every
 * reconnect, sends each separately until the server confirms it. At one edit per
 * five-second tick, an hour without a connection is hundreds of messages arriving
 * at once, and a server that falls over under them gets them all again, and
 * more, on the next reconnect. So nothing is written until this says yes: the
 * reading waits in the local store, and the replay writes each sitting once.
 */
function canWriteToDocument(doc: SharedDocument): boolean {
  return isBrowserOnline() && isDocumentSynced(doc);
}

/**
 * How long to wait for a year's document before treating it as unreachable.
 *
 * Long enough that an ordinary sync on a slow connection still wins, short
 * enough that the Today screen isn't left blank while it waits.
 *
 * Every caller here is written to carry on when a year can't be reached — fall
 * back to what this device recorded, leave the row queued for the next pass —
 * and none of that can happen while they are still waiting. `getSharedDocument`
 * only settles on a sync that reports itself, so without a deadline the ordinary
 * offline failures never settle at all and those fallbacks never run.
 */
const DOCUMENT_TIMEOUT_MS = 10_000;

/**
 * How long to wait for a year's document when another year of the same record
 * has just gone unanswered. Short, so years read one after another don't each
 * cost the full wait, but not skipped: a year the person never read in can go
 * unanswered while the years around it are there.
 */
const DOCUMENT_TIMEOUT_AFTER_FAILURE_MS = 2_000;

/**
 * Gets the reading history document for the given record name and year.
 * @param recordName The name of the record that the reading history is stored in.
 * @param year The year to get the reading history for.
 * @param marker The marker to use for the reading history document. Use `publicRead` to allow anyone to read, but only users who have access to the record can write. Use `publicWrite` to allow anyone to write. Defaults to `publicRead`.
 * @param name The name of the shared document. Defaults to `reading_history`.
 * @returns A promise that resolves to the reading history document.
 */
function getReadingHistoryDocument(
  os: CasualOSManager,
  recordName: string,
  year: number,
  marker: string = "publicRead",
  name: string = DEFAULT_READING_HISTORY_DOCUMENT,
  timeoutMs: number = DOCUMENT_TIMEOUT_MS
): Promise<SharedDocument> {
  const key = `${recordName}-${name}-${year}`;
  const cached = readingHistoryDocs[key];
  if (cached) {
    return cached;
  }

  const markers = [`${marker}:${name}/${year}`];
  // The failure is dropped from the cache rather than kept. A rejected promise
  // left here poisoned the key for the rest of the page load: one expired
  // session key or dropped connection meant every later read and write of that
  // year failed too, with nothing to retry it.
  const docPromise: Promise<SharedDocument> = os
    .getSharedDocument(recordName, name, `${year}`, {
      markers,
      timeoutMs,
    })
    .then((doc) => {
      trackDocumentSync(doc);
      return doc;
    })
    .catch((error: unknown) => {
      if (readingHistoryDocs[key] === docPromise) {
        delete readingHistoryDocs[key];
      }
      throw error;
    });
  readingHistoryDocs[key] = docPromise;
  return docPromise;
}

/** What a write to a year's document could tell about where it went. */
export interface WriteReadingEventsResult {
  /**
   * Whether the events reached a document that was reporting itself synced.
   *
   * False means they weren't written at all, because the document had no
   * connection under it (see {@link writeReadingEventsToDocument}), or that the
   * connection went while they were being written. Either way the row they came
   * from has to stay queued rather than be marked as the server's problem now.
   */
  synced: boolean;
}

/**
 * Writes events into a year's document, extending an event it already holds
 * rather than adding a second copy of it.
 *
 * Matching on {@link readingEventIdentity} — user, book, chapter and `start` —
 * is what makes this safe to call again with the same event, which is what the
 * replay in `ReadingHistorySyncManager` needs. Extending is one-way: `end` only
 * moves forward, so an event pushed twice out of order can't shrink.
 *
 * Writes nothing while the document isn't connected (see
 * {@link canWriteToDocument}); the events stay queued for the replay.
 */
export async function writeReadingEventsToDocument(
  os: CasualOSManager,
  recordName: string,
  year: number,
  events: readonly ReadingEvent[],
  options: { marker?: string; name?: string } = {}
): Promise<WriteReadingEventsResult> {
  if (events.length === 0) {
    return { synced: true };
  }

  const doc = await getReadingHistoryDocument(
    os,
    recordName,
    year,
    options.marker,
    options.name
  );
  if (!canWriteToDocument(doc)) {
    return { synced: false };
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const array = doc.getArray("events") as YjsSharedArray<SharedMap<any>>;

  const unmatched = new Map<string, ReadingEvent>();
  for (const event of events) {
    unmatched.set(readingEventIdentity(event), event);
  }
  const wantedStarts = new Set(events.map((event) => event.start));

  // Newest first, and stops as soon as everything has been matched. Extending
  // the sitting currently being read is by far the most common call — five
  // seconds apart, all day — and that event is the newest one in the document,
  // so this normally settles on the first comparison rather than walking a
  // year's worth of events every time.
  for (let i = array.length - 1; i >= 0 && unmatched.size > 0; i--) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const map: SharedMap<any> = array.type.get(i);
    // An event the document has never seen matches nothing, so this walk can't
    // stop early — it has to look at every entry before it can conclude the
    // event is new. `start` alone rules out all but a handful of them, and
    // reading one field rather than four is what keeps that affordable on a
    // year holding thousands.
    const start = map.get("start");
    if (!wantedStarts.has(start)) {
      continue;
    }
    const identity = readingEventIdentity({
      userId: map.get("userId"),
      bookId: map.get("bookId"),
      chapter: map.get("chapter"),
      start,
    });
    const event = unmatched.get(identity);
    if (!event) {
      continue;
    }
    if (map.get("end") < event.end) {
      map.set("end", event.end);
    }
    unmatched.delete(identity);
  }

  // Whatever is left is an event the document has never seen.
  for (const event of unmatched.values()) {
    const map = doc.createMap();
    map.set("userId", event.userId);
    map.set("bookId", event.bookId);
    map.set("chapter", event.chapter);
    map.set("start", event.start);
    map.set("end", event.end);
    array.push(map);
  }

  // Asked again after the write: a connection that dropped part-way through is
  // one this write did not get out on either.
  return { synced: canWriteToDocument(doc) };
}

/** Options for {@link saveReadingHistory}. */
export interface SaveReadingHistoryOptions {
  /**
   * How far back this moment may reach to extend a sitting rather than start a
   * new one. Defaults to 30 minutes.
   */
  recencyThresholdSeconds?: number;

  /**
   * The marker to use for the reading history document. Use `publicRead` to
   * allow anyone to read, but only users who have access to the record can
   * write. Use `publicWrite` to allow anyone to write. Defaults to
   * `publicRead`.
   */
  marker?: string;

  /** The name of the shared document. Defaults to `reading_history`. */
  name?: string;

  /**
   * Where the event is recorded before it is pushed. Defaults to the shared
   * store; pass null to write straight to the document.
   */
  store?: OfflineReadingHistoryStore | null;

  /** Injected in tests. Defaults to the wall clock. */
  nowSeconds?: number;
}

/**
 * Saves a reading history event ending at the current moment.
 *
 * If the user has already read the chapter within the last 30 minutes, then the
 * end time of that event is moved up instead of a new event being created.
 *
 * @param userId The ID of the user that the event is for.
 * @param bookId The ID of the book that the event is for.
 * @param chapter The chapter number that was read.
 */
export async function saveReadingHistory(
  os: CasualOSManager,
  recordName: string,
  userId: string,
  bookId: string,
  chapter: number,
  options: SaveReadingHistoryOptions = {}
): Promise<void> {
  const {
    recencyThresholdSeconds = 30 * 60,
    marker,
    name,
    store,
    nowSeconds,
  } = options;
  const currentTimeSeconds = nowSeconds ?? Math.floor(Date.now() / 1000);

  await saveReadingHistorySpan(
    os,
    recordName,
    userId,
    bookId,
    chapter,
    currentTimeSeconds,
    currentTimeSeconds,
    { joinThresholdSeconds: recencyThresholdSeconds, marker, name, store }
  );
}

/** Options for {@link saveReadingHistorySpan}. */
export interface SaveReadingHistorySpanOptions {
  /**
   * How long a gap may sit between an existing event and this span's start for
   * the two to count as one sitting. Defaults to 30 minutes.
   */
  joinThresholdSeconds?: number;

  /** See {@link SaveReadingHistoryOptions.marker}. */
  marker?: string;

  /** The name of the shared document. Defaults to `reading_history`. */
  name?: string;

  /**
   * Where the span is recorded before it is pushed. Defaults to the shared
   * store; pass null to write straight to the document.
   */
  store?: OfflineReadingHistoryStore | null;
}

/**
 * Records the stretch on this device, or null when it can't be.
 *
 * `createIndexedDbReadingHistoryStore` only knows that IndexedDB *exists*; a
 * browser can still refuse to open the database (a private window in some
 * browsers, a sandboxed frame, a user who has blocked site data). That is not a
 * reason to stop recording reading history altogether, so a store failure falls
 * through to writing straight to the year document — what the app did before
 * this store existed, durability aside.
 */
async function recordReadingLocally(
  store: OfflineReadingHistoryStore,
  input: RecordReadingSpanInput
): Promise<StoredReadingEvent | null> {
  try {
    return await store.recordReadingSpan(input);
  } catch (error) {
    console.warn(
      "Could not record reading history on this device. Writing straight to the document instead.",
      error
    );
    return null;
  }
}

/** What became of a span once {@link saveReadingHistorySpan} was done with it. */
export interface SaveReadingHistorySpanResult {
  /**
   * True when the push landed but this device could not record that it had, so
   * the row is still queued and the replay will push it again.
   *
   * The caller is the only thing that knows this happened — the failure is
   * deliberately not thrown, because the reading did reach the server — and the
   * sync manager's pending count is now stale by one. Saying so is what lets it
   * be re-read rather than believed.
   */
  awaitingReplay: boolean;
}

/**
 * Records a stretch of time already spent on a chapter, running from
 * `startTimeSeconds` to `endTimeSeconds`, and pushes it to the server.
 *
 * Recording a stretch rather than a moment is what lets the two writers report
 * what they actually measured. The reader credits the five seconds since its
 * last tick, so time the app slept through is never back-filled. Audio playback
 * can only report listening after the fact, from how far the audio element's own
 * clock advanced, because a locked phone freezes the page and no timer of ours
 * runs.
 *
 * The stretch lands in the local store first, so it survives the tab closing
 * even if the push never goes out. Only then is the year document written, and a
 * failure there leaves the row queued for `ReadingHistorySyncManager` to replay
 * — so the caller can treat this rejecting as "not yet", not as "lost".
 *
 * An existing event for the same chapter is extended when this span continues
 * it. Whether it does is judged from the span's *start*, not from the clock, so
 * a listen that ran longer than `joinThresholdSeconds` still lands on the event
 * it began rather than opening a second one. `end` never moves backwards, so a
 * late-arriving span can't shorten what another writer already recorded.
 *
 * @param startTimeSeconds The unix time in seconds when the span began.
 * @param endTimeSeconds The unix time in seconds when the span ended.
 */
export async function saveReadingHistorySpan(
  os: CasualOSManager,
  recordName: string,
  userId: string,
  bookId: string,
  chapter: number,
  startTimeSeconds: number,
  endTimeSeconds: number,
  options: SaveReadingHistorySpanOptions = {}
): Promise<SaveReadingHistorySpanResult> {
  const { joinThresholdSeconds = 30 * 60, marker, name } = options;
  // A stored row carries no document name, and the replay pushes every row it
  // finds into the default document. So a span headed anywhere else skips the
  // store and writes to its own document directly, which is the arrangement
  // `OfflineReadingHistoryStore` describes.
  const store =
    name === undefined || name === DEFAULT_READING_HISTORY_DOCUMENT
      ? resolveStore(options.store)
      : null;
  const year = readingEventYear(endTimeSeconds);

  const row = store
    ? await recordReadingLocally(store, {
        userId,
        bookId,
        chapter,
        startSeconds: startTimeSeconds,
        endSeconds: endTimeSeconds,
        joinThresholdSeconds,
      })
    : null;

  if (row && store) {
    // The stretch is now safe on this device, so the push is allowed to fail.
    const { synced } = await writeReadingEventsToDocument(
      os,
      recordName,
      row.year,
      [toReadingEvent(row)],
      { marker, name }
    );
    if (!synced) {
      // The edit went into a document with no connection under it. Clearing
      // `pendingOp` here would be recording that the server has an event it has
      // never seen, and nothing would ever push it again.
      return { awaitingReplay: true };
    }
    try {
      await store.markSynced([{ key: row.key, end: row.end }]);
    } catch (error) {
      // The push itself worked, so this must not look like a failed push to the
      // caller. The row simply stays queued and the replay pushes it again,
      // which extends the event it already wrote rather than duplicating it.
      console.warn("Could not mark a reading event as pushed.", error);
      return { awaitingReplay: true };
    }
    return { awaitingReplay: false };
  }

  // Nothing was recorded locally — either this device has no store, or it has
  // one that refused the write. Either way the document is the only place the
  // span can go, so which event it belongs to has to be worked out from what is
  // already in it rather than from a row that doesn't exist.
  const doc = await getReadingHistoryDocument(
    os,
    recordName,
    year,
    marker,
    name
  );
  if (!canWriteToDocument(doc)) {
    // With nowhere to queue it, this span is dropped. If reading on this
    // chapter goes on, the first span written once the document is back
    // extends the event across the gap (within the join threshold); a span
    // that's the last one for its chapter, such as a listen saved when
    // playback ends, is lost.
    console.warn(
      `Reading history for ${bookId} ${chapter} wasn't saved: the document isn't connected and this device can't queue it.`
    );
    return { awaitingReplay: false };
  }
  const array = doc.getArray("events");
  const event = findMostRecentReadingEvent(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    array as YjsSharedArray<SharedMap<any>>,
    userId,
    bookId,
    chapter,
    startTimeSeconds - joinThresholdSeconds
  );
  if (event) {
    if (event.get("end") < endTimeSeconds) {
      event.set("end", endTimeSeconds);
    }
  } else {
    const newEvent = doc.createMap();
    newEvent.set("userId", userId);
    newEvent.set("bookId", bookId);
    newEvent.set("chapter", chapter);
    newEvent.set("start", startTimeSeconds);
    newEvent.set("end", endTimeSeconds);
    array.push(newEvent);
  }

  // Nothing was queued on this device, so there is nothing for a replay to
  // carry across later.
  return { awaitingReplay: false };
}

/**
 * Saves the user's reading history for the given book and chapter.
 * @param bookId The ID of the book.
 * @param chapter The chapter number.
 * @param recencyThresholdSeconds The time in seconds to consider an event recent. Defaults to 30 minutes.
 */
export async function saveUserReadingHistory(
  os: CasualOSManager,
  login: LoginManager,
  bookId: string,
  chapter: number,
  recencyThresholdSeconds: number = 30 * 60
): Promise<void> {
  const userId = login.userId.value;

  if (!userId) {
    // User is not logged in, so we can't save reading history
    return;
  }

  await saveReadingHistory(os, userId, userId, bookId, chapter, {
    recencyThresholdSeconds,
  });
}

/**
 * An interface representing a summary of reading history.
 */
export interface ReadingHistorySummary {
  /**
   * The total number of books that were read over the time period.
   *
   * That is, the number of books that have at least one chapter read, per user.
   *
   * e.g. If user1 read Genesis and Exodus, and user2 read Genesis, then totalBooksRead is 3.
   */
  totalBooksRead: number;

  /**
   * The total number of chapters that were read over the time period.
   *
   * That is, the number of chapters that were read per user.
   *
   * e.g. If user1 read Genesis chapters 1 and 2, and user2 read Genesis chapter 1, then totalChaptersRead is 3.
   */
  totalChaptersRead: number;

  /**
   * The total time spent reading over the time period (in seconds).
   */
  totalTimeSpentReading: number; // in seconds

  /**
   * The per-user reading summaries.
   */
  users: {
    /**
     * The per-user reading summaries.
     */
    [userId: string]: {
      /**
       * The unique number of books that the user read over the time period.
       */
      uniqueBooksRead: number;

      /**
       * The unique number of chapters that the user read over the time period.
       */
      uniqueChaptersRead: number;

      /**
       * The total time the user spent reading over the time period (in seconds).
       */
      totalTimeSpentReading: number; // in seconds

      /**
       * The per-book reading summaries for the user.
       */
      books: {
        [bookId: string]: {
          /**
           * The total number of chapters that the user read in this book over the time period.
           */
          uniqueChaptersRead: number;

          /**
           * The total time the user spent reading this book over the time period (in seconds).
           */
          totalTimeSpentReading: number; // in seconds

          /**
           * The per-chapter reading events for the user in this book.
           */
          chapters: {
            [chapterNumber: number]: ReadingEvent[];
          };
        };
      };
    };
  };

  /**
   * The time of the first event in the summary (in unix seconds).
   */
  startTime: number;

  /**
   * The time of the last event in the summary (in unix seconds).
   */
  endTime: number;
}

/**
 * Gets a time span that goes from the start of today to the end of today in unix seconds.
 */
export function getTodayTimeSpan() {
  const now = new Date();
  const startOfDay =
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) / 1000;
  const endOfDay =
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate(),
      23,
      59,
      59
    ) / 1000; // End of day in unix seconds

  return { start: startOfDay, end: endOfDay };
}

/**
 * Gets a time span that goes from the start of this date one year ago to the end of today in unix seconds.
 */
export function getPastYearTimeSpan() {
  const now = new Date();
  const startOfDay =
    Date.UTC(now.getUTCFullYear() - 1, now.getUTCMonth(), now.getUTCDate()) /
    1000;
  const endOfDay =
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate(),
      23,
      59,
      59
    ) / 1000; // End of day in unix seconds

  return { start: startOfDay, end: endOfDay };
}

/**
 * Gets a time span that goes from the start of this year to the end of today in unix seconds.
 */
export function getCurrentYearTimeSpan() {
  const now = new Date();
  const startOfDay = Date.UTC(now.getUTCFullYear(), 1, 1) / 1000;
  const endOfDay =
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate(),
      23,
      59,
      59
    ) / 1000; // End of day in unix seconds

  return { start: startOfDay, end: endOfDay };
}

/**
 * Gets the reading history summary for the given user for the given time range. Returns null if the user is not logged in.
 * @param startTime The start time in unix seconds to filter the reading history events.
 * @param endTime The end time in unix seconds to filter the reading history events.
 * @returns A promise that resolves to the reading history summary.
 */
export async function getUserReadingHistorySummary(
  os: CasualOSManager,
  login: LoginManager,
  startTime: number,
  endTime: number
): Promise<ReadingHistorySummary | null> {
  const userId = login.userId.value;

  if (!userId) {
    // User is not logged in, so we can't get reading history
    return null;
  }

  return getReadingHistorySummary(os, userId, startTime, endTime);
}

/**
 * Calculates the reading history summary for the given record name and time range.
 * @param recordName The name of the record that the reading history is stored in.
 * @param startTime The start time in unix seconds to filter the reading history events.
 * @param endTime The end time in unix seconds to filter the reading history events.
 * @returns A promise that resolves to the reading history summary.
 */
export async function getReadingHistorySummary(
  os: CasualOSManager,
  recordName: string,
  startTime: number,
  endTime: number
): Promise<ReadingHistorySummary> {
  const events = await getReadingHistoryEvents(
    os,
    recordName,
    startTime,
    endTime
  );
  return calculateReadingHistorySummary(events);
}

/**
 * Gets the reading history events for the given record name and time range.
 *
 * Answers from two places at once: the year documents on the server, and what
 * this device recorded locally. The local rows are why today's reading shows up
 * straight away rather than after a round trip, and why it shows up at all on a
 * load with no connection.
 *
 * A year whose document can't be reached is logged and treated as empty rather
 * than failing the whole read. Before, one unreachable document took the Today
 * screen down with it, even though the reading it was asking about was sitting
 * on the device.
 *
 * @param recordName The name of the record that the reading history is stored in.
 * @param startTime The start time in unix seconds to filter the reading history events.
 * @param endTime The end time in unix seconds to filter the reading history events.
 * @param options.unreachableYears Years of this record already found to be unreachable. They aren't asked for, a year that fails is added, and while there are any the other years get a shorter wait. Left out, every year is asked for in full.
 * @returns A promise that resolves to an iterable of reading events.
 */
export async function getReadingHistoryEvents(
  os: CasualOSManager,
  recordName: string,
  startTime: number,
  endTime: number,
  options: {
    store?: OfflineReadingHistoryStore | null;
    unreachableYears?: Set<number>;
  } = {}
): Promise<Iterable<ReadingEvent>> {
  const store = resolveStore(options.store);
  const { unreachableYears } = options;
  const timeoutMs = unreachableYears?.size
    ? DOCUMENT_TIMEOUT_AFTER_FAILURE_MS
    : DOCUMENT_TIMEOUT_MS;
  const startYear = new Date(startTime * 1000).getUTCFullYear();
  const endYear = new Date(endTime * 1000).getUTCFullYear();
  const allEventPromises: Promise<Iterable<ReadingEvent>>[] = [];
  for (let y = startYear; y <= endYear; y++) {
    if (unreachableYears?.has(y)) continue;
    const events = getYearlyReadingHistoryEvents(
      os,
      recordName,
      y,
      startTime,
      endTime,
      undefined,
      undefined,
      timeoutMs
    ).catch((error: unknown) => {
      unreachableYears?.add(y);
      console.warn(
        `Could not read the ${y} reading history document for ${recordName}. Falling back to what this device has.`,
        error
      );
      return [] as ReadingEvent[];
    });
    allEventPromises.push(events);
  }

  // Keyed on `recordName` because that is the record a user's reading history
  // lives in — so this contributes nothing when the caller is reading somebody
  // else's history, which is the correct answer for a store that only holds
  // this device's own.
  allEventPromises.push(
    readLocalReadingEvents(store, recordName, startTime, endTime)
  );

  const allEvents = await Promise.all(allEventPromises);
  return mergeReadingEvents(allEvents);
}

/** This device's own recorded events for a window, or none if it has no store. */
async function readLocalReadingEvents(
  store: OfflineReadingHistoryStore | null,
  userId: string,
  startTime: number,
  endTime: number
): Promise<ReadingEvent[]> {
  if (!store) {
    return [];
  }
  try {
    const rows = await store.listForWindow(userId, startTime, endTime);
    return rows.map(toReadingEvent);
  } catch (error) {
    console.warn("Could not read locally recorded reading events.", error);
    return [];
  }
}

/**
 * Folds several sources of events into one list, keeping each event once.
 *
 * An event recorded locally and then pushed exists in both places, so without
 * this every summary would count its time twice. Two copies of one event are
 * recognised by {@link readingEventIdentity} and the later `end` wins, which is
 * always the more complete of the two — `end` only moves forward.
 */
export function mergeReadingEvents(
  sources: Iterable<Iterable<ReadingEvent>>
): ReadingEvent[] {
  const byIdentity = new Map<string, ReadingEvent>();
  for (const source of sources) {
    for (const event of source) {
      const identity = readingEventIdentity(event);
      const existing = byIdentity.get(identity);
      if (!existing || existing.end < event.end) {
        byIdentity.set(identity, event);
      }
    }
  }
  return [...byIdentity.values()];
}

/**
 * Gets the reading history events for the given record name and year.
 * @param recordName The name of the record that the reading history is stored in.
 * @param year The year to get the reading history events for.
 * @param startTime The start time in unix seconds to filter the reading history events.
 * @param endTime The end time in unix seconds to filter the reading history events.
 * @param marker The marker to use for the reading history document. Use `publicRead` to allow anyone to read, but only users who have access to the record can write. Use `publicWrite` to allow anyone to write. Defaults to `publicRead`.
 * @param name The name of the shared document. Defaults to `reading_history`.
 * @returns
 */
async function getYearlyReadingHistoryEvents(
  os: CasualOSManager,
  recordName: string,
  year: number,
  startTime: number,
  endTime: number,
  marker?: string,
  name?: string,
  timeoutMs?: number
): Promise<Iterable<ReadingEvent>> {
  const doc = await getReadingHistoryDocument(
    os,
    recordName,
    year,
    marker,
    name,
    timeoutMs
  );
  const events = filter(
    getReadingEvents(doc),
    (e) => e.start >= startTime && e.start < endTime
  );
  return events;
}

/**
 * Filters the given iterable using the provided predicate function.
 * @param iterable The iterable to filter.
 * @param predicate The predicate function to use for filtering.
 */
export function* filter<T>(
  iterable: Iterable<T>,
  predicate: (item: T) => boolean
): Generator<T> {
  for (const item of iterable) {
    if (predicate(item)) {
      yield item;
    }
  }
}

/**
 * Flattens the given iterables into a single iterable.
 * @param iterables The iterables to flatten.
 */
export function* flat<T>(iterables: Iterable<Iterable<T>>): Generator<T> {
  for (const iterable of iterables) {
    for (const item of iterable) {
      yield item;
    }
  }
}

function* getReadingEvents(doc: SharedDocument): Generator<ReadingEvent> {
  const eventsArray =
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (doc.getArray("events") as YjsSharedArray<YjsSharedMap<any>>).type;

  for (let i = 0; i < eventsArray.length; i++) {
    const e = eventsArray.get(i);
    const event: ReadingEvent = {
      userId: e.get("userId"),
      bookId: e.get("bookId"),
      chapter: e.get("chapter"),
      start: e.get("start"),
      end: e.get("end"),
    };

    yield event;
  }
}

/**
 * Calculates the reading history summary from the given reading events.
 * @param events The events to calculate the summary from.
 */
export function calculateReadingHistorySummary(
  events: Iterable<ReadingEvent>
): ReadingHistorySummary {
  const summary: ReadingHistorySummary = {
    totalBooksRead: 0,
    totalChaptersRead: 0,
    totalTimeSpentReading: 0,
    users: {},
    startTime: Infinity,
    endTime: -Infinity,
  };

  for (const event of events) {
    if (event.start < summary.startTime) {
      summary.startTime = event.start;
    }
    if (event.end > summary.endTime) {
      summary.endTime = event.end;
    }
    const length = event.end - event.start;
    summary.totalTimeSpentReading += length;
    const userSummary = (summary.users[event.userId] ??= {
      uniqueBooksRead: 0,
      uniqueChaptersRead: 0,
      totalTimeSpentReading: 0,
      books: {},
    });

    userSummary.totalTimeSpentReading += length;
    const bookSummary = (userSummary.books[event.bookId] ??= {
      uniqueChaptersRead: 0,
      totalTimeSpentReading: 0,
      chapters: {},
    });

    bookSummary.totalTimeSpentReading += length;

    const chapterEvents = (bookSummary.chapters[event.chapter] ??= []);
    chapterEvents.push(event);
  }

  updateSummaryTotals(summary);

  return summary;
}

function updateSummaryTotals(summary: ReadingHistorySummary) {
  // After processing all events, calculate uniqueChaptersRead
  for (const userId in summary.users) {
    const user = summary.users[userId];
    if (!user) {
      continue;
    }
    for (const bookId in user.books) {
      const book = user.books[bookId];
      if (!book) {
        continue;
      }
      user.uniqueBooksRead += 1;
      user.uniqueChaptersRead += Object.keys(book.chapters).length;
      book.uniqueChaptersRead = Object.keys(book.chapters).length;
      summary.totalBooksRead += 1;
    }
    summary.totalChaptersRead += user.uniqueChaptersRead;
  }
}

/**
 * Finds the most recent reading event for the given user, book, and chapter.
 * @param events The list of reading events.
 * @param userId The ID of the user.
 * @param bookId The ID of the book.
 * @param chapter The chapter number.
 * @returns The most recent reading event, or null if no event was found.
 */
function findMostRecentReadingEvent(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  events: YjsSharedArray<SharedMap<any>>,
  userId: string,
  bookId: string,
  chapter: number,
  oldestTime: number
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): SharedMap<any> | null {
  for (let i = events.length - 1; i >= 0; i--) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const event: SharedMap<any> = events.type.get(i);
    if (event.get("end") < oldestTime) {
      break;
    }

    if (
      event.get("userId") === userId &&
      event.get("bookId") === bookId &&
      event.get("chapter") === chapter
    ) {
      return event;
    }
  }
  return null;
}

/** Reading events grouped under a caller-supplied day key. */
export type ReadingEventsByDay = Map<string, ReadingEvent[]>;

/** One summary per day key, over the events in {@link ReadingEventsByDay}. */
export type DailyReadingHistorySummaries = Map<string, ReadingHistorySummary>;

export interface DailyReadingHistory {
  /** Every fetched event, flattened across readers. */
  events: ReadingEvent[];
  /** Only days that had at least one qualifying event appear. */
  eventsByDay: ReadingEventsByDay;
  summariesByDay: DailyReadingHistorySummaries;
  /** Summary over every fetched event, not just the bucketed ones. */
  total: ReadingHistorySummary;
}

const SECONDS_PER_DAY = 60 * 60 * 24;

/**
 * Fetches every reader's events for a window and buckets them into calendar
 * days, summarizing each day and the window as a whole.
 *
 * This is the shape both reading-history timelines need — the Today screen's
 * and Scripture Map's — which had drifted into two near-identical copies of the
 * same loop.
 *
 * Summarizing a year of days is enough work to drop frames, so it yields to the
 * event loop every `yieldEvery` days. That makes this async purely for
 * cooperativeness, not because the work itself needs it.
 *
 * Takes a `fetchEvents` function rather than the `os` client so callers can
 * supply an already-bound fetcher (and tests a plain fake).
 */
export async function loadDailyReadingHistory(options: {
  fetchEvents: (
    readerId: string,
    startSeconds: number,
    endSeconds: number
  ) => Promise<Iterable<ReadingEvent>>;
  readerIds: readonly string[];
  /** Day keys in calendar order, starting at `startSeconds`. */
  dayKeys: readonly string[];
  startSeconds: number;
  endSeconds: number;
  /** Events shorter than this are ignored entirely. Defaults to one minute. */
  minDurationSeconds?: number;
  /** Days summarized between yields. Defaults to 30. */
  yieldEvery?: number;
}): Promise<DailyReadingHistory> {
  const {
    fetchEvents,
    readerIds,
    dayKeys,
    startSeconds,
    endSeconds,
    minDurationSeconds = 60,
    yieldEvery = 30,
  } = options;

  const eventsByDay: ReadingEventsByDay = new Map();
  const summariesByDay: DailyReadingHistorySummaries = new Map();

  if (readerIds.length === 0) {
    return {
      events: [],
      eventsByDay,
      summariesByDay,
      total: calculateReadingHistorySummary([]),
    };
  }

  const perReader = await Promise.all(
    readerIds.map((readerId) => fetchEvents(readerId, startSeconds, endSeconds))
  );
  const events = Array.from(flat(perReader));

  for (const event of events) {
    if (event.end - event.start < minDurationSeconds) {
      continue;
    }

    const dayIndex = Math.floor((event.start - startSeconds) / SECONDS_PER_DAY);
    if (dayIndex < 0 || dayIndex >= dayKeys.length) {
      continue;
    }

    const key = dayKeys[dayIndex];
    if (!key) {
      continue;
    }

    let dayEvents = eventsByDay.get(key);
    if (!dayEvents) {
      dayEvents = [];
      eventsByDay.set(key, dayEvents);
    }
    dayEvents.push(event);
  }

  const yieldToMain = () =>
    new Promise<void>((resolve) => setTimeout(resolve, 0));

  let summarized = 0;
  for (const [dayKey, dayEvents] of eventsByDay) {
    summariesByDay.set(dayKey, calculateReadingHistorySummary(dayEvents));
    summarized++;
    if (summarized % yieldEvery === 0) {
      await yieldToMain();
    }
  }

  await yieldToMain();

  return {
    events,
    eventsByDay,
    summariesByDay,
    total: calculateReadingHistorySummary(events),
  };
}

/**
 * How long a gap may sit between an existing sitting and a stretch of measured
 * time before the two count as separate sittings. Deliberately far shorter than
 * the window `saveReadingHistory` merges across: a measured stretch says exactly
 * when it happened, so anything that does not follow on directly is time
 * nothing was watching, and crediting it would be inventing reading.
 */
const SPAN_JOIN_THRESHOLD_SECONDS = 30;

export interface ReadingHistoryManager {
  /**
   * Marks a chapter as being read right now, stretching the end of the sitting
   * it belongs to up to the present. Anything measuring time the app might not
   * have been watching for wants `saveReadingSpan` instead, since the stretch
   * this covers reaches back however long it has been since the last call.
   */
  saveReadingHistory: (
    bookId: string,
    chapter: number,
    recencyThresholdSeconds?: number
  ) => void;
  /**
   * Credits a chapter with a stretch of time that has already passed, rather
   * than with the moment of the call. Audio playback uses this to record
   * listening the app could not record as it happened, because the page was
   * frozen behind a locked screen for all of it; the reader uses it to credit
   * one tick at a time.
   *
   * A stretch only ever joins a sitting it arrives hard on the heels of, so
   * time nothing was watching through opens a new event rather than being
   * swallowed by the one before it.
   */
  saveReadingSpan: (
    bookId: string,
    chapter: number,
    startTimeSeconds: number,
    endTimeSeconds: number
  ) => void;
  getReadingEvents: (
    startTime: number,
    endTime: number
  ) => Promise<Iterable<ReadingEvent>>;

  /** Replays anything the server hasn't got yet. */
  sync: ReadingHistorySyncManager;

  /** Tears down the sync manager. The app never calls this; tests do. */
  dispose: () => void;
}

export interface CreateReadingHistoryManagerOptions {
  /**
   * Where events are recorded before they are pushed. Defaults to the shared
   * store; pass null to write straight to the year documents.
   */
  store?: OfflineReadingHistoryStore | null;
}

export function createReadingHistoryManager(
  os: CasualOSManager,
  login: LoginManager,
  options: CreateReadingHistoryManagerOptions = {}
): ReadingHistoryManager {
  const store = resolveStore(options.store);

  const sync = createReadingHistorySyncManager({
    login,
    store,
    writeEvents: (recordName, year, events) =>
      writeReadingEventsToDocument(os, recordName, year, events),
  });

  /**
   * Records one stretch for the signed-in user and pushes it, tolerating a push
   * that can't go out.
   *
   * Both entry points below funnel through here so a failure means the same
   * thing for either: the stretch is in the local store, so this is "not pushed
   * yet" rather than "lost", and the replay will carry it across.
   */
  const recordSpanForCurrentUser = async (
    bookId: string,
    chapter: number,
    startTimeSeconds: number,
    endTimeSeconds: number,
    options: SaveReadingHistorySpanOptions
  ): Promise<void> => {
    const userId = login.userId.value;
    if (!userId) {
      // User is not logged in, so we can't save reading history
      return;
    }

    let result: SaveReadingHistorySpanResult;
    try {
      result = await saveReadingHistorySpan(
        os,
        userId,
        userId,
        bookId,
        chapter,
        startTimeSeconds,
        endTimeSeconds,
        { ...options, store }
      );
    } catch (error) {
      // Swallowed because both callers discard this promise, and an unhandled
      // rejection every five seconds was the whole reason the failure went
      // unnoticed before there was anywhere for the stretch to wait.
      console.warn(
        `Could not push reading history for ${bookId} ${chapter} yet.`,
        error
      );
      void sync.refreshPendingCount();
      return;
    }

    // The push landed but this device couldn't write down that it had, so the
    // row is still queued and the count below is stale by one. Without this the
    // straggler waits for a sign-in or an `online` event, because every later
    // push reads the same stale zero and concludes there is nothing to drain.
    if (result.awaitingReplay) {
      await sync.refreshPendingCount();
    }

    // The push getting through proves the year document is reachable, which is
    // the moment a backlog is worth retrying. Waiting for the `online` event
    // would miss a websocket that reconnected without `navigator.onLine` ever
    // changing.
    if (sync.pendingCount.value > 0) {
      void sync.sync();
    }
  };

  const saveReadingHistoryForCurrentUser = debounce(
    async (
      bookId: string,
      chapter: number,
      recencyThresholdSeconds: number = 30 * 60,
      marker?: string,
      name?: string
    ) => {
      const now = Math.floor(Date.now() / 1000);
      await recordSpanForCurrentUser(bookId, chapter, now, now, {
        joinThresholdSeconds: recencyThresholdSeconds,
        marker,
        name,
      });
    },
    300
  );

  const getReadingEventsForCurrentUser = async (
    startTime: number,
    endTime: number
  ): Promise<Iterable<ReadingEvent>> => {
    if (!login.userId.value) {
      return [];
    }

    return getReadingHistoryEvents(os, login.userId.value, startTime, endTime, {
      store,
    });
  };

  const saveReadingSpanForCurrentUser = (
    bookId: string,
    chapter: number,
    startTimeSeconds: number,
    endTimeSeconds: number
  ): void => {
    // Deliberately not debounced, unlike the call above: these arrive at
    // moments the page may not survive (going into the background, playback
    // ending), and each one carries timestamps of its own, so a trailing
    // debounce could drop the very save that records the listening.
    void recordSpanForCurrentUser(
      bookId,
      chapter,
      startTimeSeconds,
      endTimeSeconds,
      { joinThresholdSeconds: SPAN_JOIN_THRESHOLD_SECONDS }
    );
  };

  return {
    saveReadingHistory: saveReadingHistoryForCurrentUser,
    saveReadingSpan: saveReadingSpanForCurrentUser,
    getReadingEvents: getReadingEventsForCurrentUser,
    sync,
    dispose: () => sync.dispose(),
  };
}
