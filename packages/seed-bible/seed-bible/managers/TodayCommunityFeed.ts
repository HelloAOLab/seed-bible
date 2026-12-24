import type { ReadingEvent } from "./ReadingHistoryManager";
import { annotationVerseNumbers, type Annotation } from "./AnnotationsManager";
import type { Timespan } from "./TodayReadingHistory";

/** Which kinds of activity the community feed is filtered to. */
export type CommunityFeedKind = "all" | "notes" | "reading";

/** A note someone wrote on a passage. */
export interface NoteFeedItem {
  type: "note";
  id: string;
  userId: string;
  bookId: string;
  chapter: number;
  /** The translation the note was written in; null for notes that don't say. */
  translationId: string | null;
  /** The verses the note is attached to, ascending; empty for a chapter note. */
  verses: number[];
  html: string;
  /** Whether the note answers another note rather than the passage itself. */
  isReply: boolean;
  /** Unix seconds. */
  time: number;
}

/** Two or more readers who read the same chapters of a book in the window. */
export interface CrossedPathsFeedItem {
  type: "crossed-paths";
  id: string;
  bookId: string;
  /** Ascending, deduplicated. */
  chapters: number[];
  /** Every reader who read all of `chapters`, in the order they were given. */
  userIds: string[];
  /** Unix seconds of the most recent reading in the group. */
  time: number;
}

/** The book one reader spent the most time in on one day. */
export interface ReadingFeedItem {
  type: "reading";
  id: string;
  userId: string;
  bookId: string;
  /** Ascending, deduplicated. */
  chapters: number[];
  /** Unix seconds of the reader's last reading in that book that day. */
  time: number;
}

export type CommunityFeedItem =
  | NoteFeedItem
  | CrossedPathsFeedItem
  | ReadingFeedItem;

export interface CommunityFeedOptions {
  /**
   * Folds chapters that several members read into shared items. Off for
   * older activity, where it would pair readings months apart.
   */
  crossedPaths: boolean;
  /**
   * Leaves reading out, and doesn't fetch it. A member's notes are read whole
   * and kept, while their reading costs a read per member for each year.
   */
  notesOnly?: boolean;
  /**
   * Called with the feed so far whenever a member's reading or notes arrive,
   * so it can be shown before the slowest member's has. The returned promise
   * still settles with the whole feed.
   */
  onProgress?: (items: CommunityFeedItem[]) => void;
}

/**
 * Events shorter than this are not reading. Matches the timeline's threshold
 * (`loadDailyReadingHistory`): a chapter the reader paged through on the way
 * somewhere else would otherwise widen a range to "John 2-9" when they read 2
 * and 9.
 */
export const MIN_FEED_EVENT_SECONDS = 60;

/**
 * How far apart two readings of a chapter can be and still count as crossed
 * paths: "you both read this" means around the same time.
 */
export const CROSSED_PATHS_SECONDS = 2 * 24 * 60 * 60;

/**
 * The start of the local calendar day that holds `seconds`, in unix seconds.
 * Local rather than UTC because "what I read today" is the reader's today.
 */
export function startOfLocalDay(seconds: number): number {
  const date = new Date(seconds * 1000);
  date.setHours(0, 0, 0, 0);
  return Math.floor(date.getTime() / 1000);
}

function sortedUnique(numbers: Iterable<number>): number[] {
  return Array.from(new Set(numbers)).sort((a, b) => a - b);
}

function sortByTimeDesc<T extends { time: number }>(items: T[]): T[] {
  return items.sort((a, b) => b.time - a.time);
}

/**
 * Crossed paths: every chapter that two or more readers read within
 * `CROSSED_PATHS_SECONDS` of each other. Chapters of the same book read by
 * exactly the same set of readers around the same time fold into one item, so
 * "You and Jonah both read Colossians 3" and "... Colossians 4" become
 * "... Colossians 3-4". The item sits in the feed at the most recent of those
 * readings.
 *
 * Readers are keyed by the record their events were fetched under, not by
 * `event.userId`, to match the reader list the caller supplied.
 */
export function groupCrossedPaths(
  eventsByReader: ReadonlyMap<string, readonly ReadingEvent[]>
): CrossedPathsFeedItem[] {
  return findCrossedPaths(eventsByReader).items;
}

/** The crossed paths, and the readings that went into them. */
function findCrossedPaths(
  eventsByReader: ReadonlyMap<string, readonly ReadingEvent[]>
): { items: CrossedPathsFeedItem[]; shared: Set<ReadingEvent> } {
  type Reading = { readerId: string; event: ReadingEvent };
  const readingsByChapter = new Map<string, Reading[]>();
  for (const [readerId, events] of eventsByReader) {
    for (const event of events) {
      const key = `${event.bookId}|${event.chapter}`;
      const readings = readingsByChapter.get(key);
      if (readings) readings.push({ readerId, event });
      else readingsByChapter.set(key, [{ readerId, event }]);
    }
  }

  const readerOrder = [...eventsByReader.keys()];
  const shared = new Set<ReadingEvent>();
  const meetings: {
    bookId: string;
    chapter: number;
    userIds: string[];
    time: number;
  }[] = [];
  for (const readings of readingsByChapter.values()) {
    readings.sort((a, b) => b.event.end - a.event.end);
    let index = 0;
    while (index < readings.length) {
      const { event: latest } = readings[index]!;
      let next = index;
      const readers = new Set<string>();
      while (
        next < readings.length &&
        latest.end - readings[next]!.event.end <= CROSSED_PATHS_SECONDS
      ) {
        readers.add(readings[next]!.readerId);
        next++;
      }
      if (readers.size < 2) {
        // Only this reading is passed over: the same reader's one before it
        // may still be close enough to someone else's.
        index++;
        continue;
      }
      for (const { event } of readings.slice(index, next)) shared.add(event);
      meetings.push({
        bookId: latest.bookId,
        chapter: latest.chapter,
        userIds: readerOrder.filter((id) => readers.has(id)),
        time: latest.end,
      });
      index = next;
    }
  }

  const items: CrossedPathsFeedItem[] = [];
  // Newest first, so the item last opened for a key is the one to fold into.
  const openItems = new Map<string, CrossedPathsFeedItem>();
  for (const meeting of sortByTimeDesc(meetings)) {
    const key = `${meeting.bookId}|${meeting.userIds.join(",")}`;
    const open = openItems.get(key);
    if (open && open.time - meeting.time <= CROSSED_PATHS_SECONDS) {
      open.chapters.push(meeting.chapter);
      continue;
    }
    const item: CrossedPathsFeedItem = {
      type: "crossed-paths",
      id: `crossed-paths:${key}:${startOfLocalDay(meeting.time)}`,
      bookId: meeting.bookId,
      chapters: [meeting.chapter],
      userIds: meeting.userIds,
      time: meeting.time,
    };
    openItems.set(key, item);
    items.push(item);
  }

  for (const item of items) {
    item.chapters = sortedUnique(item.chapters);
  }
  return { items, shared };
}

/**
 * One reader's prominent reading, one item per local calendar day: the book
 * they spent the most time in that day, with every chapter of it they read.
 * The other books they touched that day are left out — a reader who spent half
 * an hour in John 2-5 and five minutes in Romans 3 reads "John 2-5".
 *
 * A day is the day the reading started; a sitting that runs past midnight
 * stays with the day it began. Ties on time go to the book read most recently.
 */
export function groupDailyReading(
  readerId: string,
  events: readonly ReadingEvent[]
): ReadingFeedItem[] {
  type BookDay = { seconds: number; chapters: number[]; latestEnd: number };
  // day start -> book -> totals
  const days = new Map<number, Map<string, BookDay>>();

  for (const event of events) {
    const day = startOfLocalDay(event.start);
    let books = days.get(day);
    if (!books) {
      books = new Map();
      days.set(day, books);
    }
    let book = books.get(event.bookId);
    if (!book) {
      book = { seconds: 0, chapters: [], latestEnd: -Infinity };
      books.set(event.bookId, book);
    }
    book.seconds += Math.max(0, event.end - event.start);
    book.chapters.push(event.chapter);
    book.latestEnd = Math.max(book.latestEnd, event.end);
  }

  const items: ReadingFeedItem[] = [];
  for (const [day, books] of days) {
    let top: { bookId: string; book: BookDay } | undefined;
    for (const [bookId, book] of books) {
      if (
        !top ||
        book.seconds > top.book.seconds ||
        (book.seconds === top.book.seconds &&
          book.latestEnd > top.book.latestEnd)
      ) {
        top = { bookId, book };
      }
    }
    if (!top) continue;
    items.push({
      type: "reading",
      id: `reading:${readerId}:${day}`,
      userId: readerId,
      bookId: top.bookId,
      chapters: sortedUnique(top.book.chapters),
      time: top.book.latestEnd,
    });
  }

  return sortByTimeDesc(items);
}

/** The instant a note was written, in unix seconds, or undefined if unknown. */
function noteTimeSeconds(annotation: Annotation): number | undefined {
  const ms = annotation.data.createdAtMs ?? annotation.data.updatedAtMs;
  return typeof ms === "number" && Number.isFinite(ms)
    ? Math.floor(ms / 1000)
    : undefined;
}

/**
 * The notes written inside `span`, newest first. A note with no timestamp
 * (written before notes recorded one) has no place on a timeline and is left
 * out.
 */
export function noteFeedItems(
  notesByUser: ReadonlyMap<string, readonly Annotation[]>,
  span: Timespan
): NoteFeedItem[] {
  const items: NoteFeedItem[] = [];
  for (const [userId, notes] of notesByUser) {
    for (const note of notes) {
      if (note.data.type !== "comment") continue;
      const time = noteTimeSeconds(note);
      if (time === undefined || time < span.from || time > span.to) continue;
      items.push({
        type: "note",
        id: `note:${userId}:${note.id}`,
        userId,
        bookId: note.bookId,
        chapter: note.chapterNumber,
        translationId: note.translationId ?? null,
        verses: sortedUnique(annotationVerseNumbers(note)),
        html: note.data.html,
        isReply: Boolean(note.data.replyTo),
        time,
      });
    }
  }
  return sortByTimeDesc(items);
}

/**
 * The whole feed for one window, newest first.
 *
 * Reading is shown two ways, per #1848: chapters that several readers share
 * become crossed-paths items (unless `crossedPaths` is off, which the "all"
 * window asks for), and what remains is each reader's prominent book per day.
 * Events shorter than `minDurationSeconds` are ignored throughout.
 *
 * An event belongs to the window its reading started in, the same rule the
 * events query and the timeline's day cells use; filtering on the end instead
 * would drop a sitting that ran past midnight from both days.
 */
export function buildCommunityFeed(input: {
  eventsByReader: ReadonlyMap<string, readonly ReadingEvent[]>;
  notesByUser: ReadonlyMap<string, readonly Annotation[]>;
  span: Timespan;
  crossedPaths: boolean;
  minDurationSeconds?: number;
}): CommunityFeedItem[] {
  const minDuration = input.minDurationSeconds ?? MIN_FEED_EVENT_SECONDS;

  const eventsByReader = new Map<string, ReadingEvent[]>();
  for (const [readerId, events] of input.eventsByReader) {
    eventsByReader.set(
      readerId,
      events.filter(
        (event) =>
          event.end - event.start >= minDuration &&
          event.start >= input.span.from &&
          event.start <= input.span.to
      )
    );
  }

  const crossed = input.crossedPaths
    ? findCrossedPaths(eventsByReader)
    : { items: [], shared: new Set<ReadingEvent>() };
  const daily: ReadingFeedItem[] = [];
  for (const [readerId, events] of eventsByReader) {
    // What a crossed-paths item already shows is dropped before the prominent
    // book is picked, not from the finished daily items: otherwise a day whose
    // top book was all shared would vanish, taking with it a second book
    // nobody else read.
    daily.push(
      ...groupDailyReading(
        readerId,
        events.filter((event) => !crossed.shared.has(event))
      )
    );
  }

  return sortByTimeDesc<CommunityFeedItem>([
    ...noteFeedItems(input.notesByUser, input.span),
    ...crossed.items,
    ...daily,
  ]);
}
