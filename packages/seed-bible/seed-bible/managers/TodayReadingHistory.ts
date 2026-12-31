import { signal, effect, type ReadonlySignal } from "@preact/signals";
import * as z from "zod/v4";
import type { ReadingEvent, RecordedReading } from "./ReadingHistoryManager";
import { safeLocalStorage } from "../app/localStorage";

/** An inclusive window of unix seconds. */
export type Timespan = { from: number; to: number };

/** A concrete resume position: the last book/chapter a user was reading. */
export type LastReading = {
  bookId: string;
  chapter: number;
  /**
   * The book's name as this device last showed it, for the moment before the
   * reader's translation has loaded and can name it. Only on a position
   * remembered from an earlier visit.
   */
  bookName?: string;
};

/** A resume position and when it was read, so two can be told apart by age. */
export type TimedReading = {
  bookId: string;
  chapter: number;
  /** The unix time in seconds the reading ended. */
  end: number;
};

/** The result of a last-reading lookup — a position, or `undefined` if none. */
export type UserLastReading = TimedReading | undefined;

/**
 * The Today screen's reading-history gate as a three-state status, replacing
 * the old `LastReading | undefined` that conflated "still loading" with "no
 * history". `loading` and `ready` both render the personalized layout
 * (`loading` shows placeholders); only `empty` renders the Welcome page.
 *
 * - `loading` — this account is known to have history but its position isn't
 *   remembered here, and the fetch that finds it is still in flight.
 * - `empty`   — no userId, no history last visit, or the fetch confirmed none.
 *   Welcome is up immediately, so the personalized page never blinks in first.
 * - `ready`   — there is a resume position: remembered from last time, just
 *   read, or found by the fetch.
 */
export type ReadingHistoryState =
  | { status: "loading" }
  | { status: "empty" }
  | { status: "ready"; lastReading: LastReading };

/**
 * Reads one reader's events out of the shared reading-history store. Taken as a
 * parameter rather than reaching for `OsManager` directly so the queries below
 * stay pure functions a test can drive with a plain array.
 */
export type FetchReadingEvents = (
  recordName: string,
  startTime: number,
  endTime: number
) => Promise<Iterable<ReadingEvent>>;

/** The latest position a reader reached inside `span`, if they read at all. */
export async function getUserLastReading(
  fetchEvents: FetchReadingEvents,
  userId: string,
  span: Timespan
): Promise<UserLastReading> {
  let latest: ReadingEvent | undefined = undefined;
  for (const event of await fetchEvents(userId, span.from, span.to)) {
    if (!latest || latest.end < event.end) {
      latest = event;
    }
  }

  if (!latest) return undefined;
  return { bookId: latest.bookId, chapter: latest.chapter, end: latest.end };
}

/**
 * The window the community timeline draws for `year`: the twelve months that
 * end on today's date in that year, so the current year ends today and an
 * earlier year ends on the same calendar day. Shared by the timeline's year
 * map and the feed's "all" window, which have to agree on what a year covers.
 */
export function getTimelineYearWindow(
  year: number,
  now: Date = new Date()
): { startDate: Date; endDate: Date } {
  const startDate = new Date(now);
  const endDate = new Date(now);
  endDate.setFullYear(year);
  endDate.setHours(23, 59, 59, 999);
  startDate.setFullYear(year - 1);
  startDate.setHours(0, 0, 0, 0);
  return { startDate, endDate };
}

/** `getTimelineYearWindow` as inclusive unix seconds, for an events query. */
export function getTimelineYearTimespan(
  year: number,
  now: Date = new Date()
): Timespan {
  const { startDate, endDate } = getTimelineYearWindow(year, now);
  return {
    from: Math.floor(startDate.getTime() / 1000),
    to: Math.floor(endDate.getTime() / 1000),
  };
}

export interface ReadingHistoryStateDeps {
  /** The current user id, synchronously known from the cached session key. */
  userId: ReadonlySignal<string | null>;
  /**
   * Any signal whose changes should re-fetch the resume position (the user's
   * live reading state). Read only for its reactivity — the value is unused.
   */
  refetchTrigger: ReadonlySignal<unknown>;
  /** The latest reading recorded on this device since the page loaded. */
  lastRecorded: ReadonlySignal<RecordedReading | null>;
  /** Book id -> display name; empty until a translation has loaded. */
  bookNames: ReadonlySignal<ReadonlyMap<string, string>>;
  getUserLastReading: (
    userId: string,
    range: Timespan
  ) => Promise<UserLastReading>;
}

const DAY_SECONDS = 24 * 60 * 60;
const ONE_YEAR_SECONDS = 365 * DAY_SECONDS;

/**
 * Per-account memory of the last history result, one entry per account that
 * has signed in here:
 *
 * - a `RememberedReading` as JSON — the resume card shows it straight away.
 * - "ready" — the account has history, but the position isn't kept here.
 *   Placeholders show while the fetch finds it.
 * - "empty", or no entry — starts on Welcome, so a signed-in user with
 *   nothing to resume never sees the personalized page blink in first.
 *
 * Written only after a real result; a failed fetch must not teach the next
 * visit the wrong screen. Sign-out turns a position back into "ready": where
 * someone was reading shouldn't stay readable on a shared device, but dropping
 * the entry would make their next sign-in flash Welcome.
 */
const HISTORY_KNOWN_KEY_PREFIX = "sb-today-history-";

const rememberedReadingSchema = z.object({
  bookId: z.string().min(1),
  chapter: z.number().int(),
  end: z.number(),
  bookName: z.string().optional(),
});

type RememberedReading = z.infer<typeof rememberedReadingSchema>;

type KnownHistory = "ready" | "empty" | RememberedReading;

function nowInSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

function readKnownHistory(userId: string): KnownHistory | null {
  const value = safeLocalStorage.getItem(
    `${HISTORY_KNOWN_KEY_PREFIX}${userId}`
  );
  if (value === null || value === "ready" || value === "empty") {
    return value;
  }
  try {
    const reading = rememberedReadingSchema.parse(JSON.parse(value));
    // Older than the fetch looks back, or from the future (the device's clock
    // was wrong), which would outrank every real reading until then.
    const now = nowInSeconds();
    return reading.end > now || reading.end < now - ONE_YEAR_SECONDS
      ? "ready"
      : reading;
  } catch {
    return null;
  }
}

function writeKnownHistory(userId: string, known: KnownHistory): void {
  safeLocalStorage.setItem(
    `${HISTORY_KNOWN_KEY_PREFIX}${userId}`,
    typeof known === "string" ? known : JSON.stringify(known)
  );
}

/** Drops the position kept for an account, but not that it has history. */
function forgetPosition(userId: string): void {
  const known = readKnownHistory(userId);
  if (known !== null && known !== "empty") {
    writeKnownHistory(userId, "ready");
  }
}

/**
 * Owns the Today screen's reading-history gate. It derives the first-paint
 * branch from `userId` plus what was last remembered for that account:
 *
 * - `userId === null` → `empty` (Welcome), no fetch.
 * - A position is remembered → `ready` immediately. The fetch still runs, and
 *   replaces it only with something read later (on another device, say).
 * - The account is only known to have history → `loading` (the personalized
 *   placeholders), then `ready` when the fetch lands. A returning reader never
 *   sees Welcome while that loads.
 * - Otherwise → `empty` (Welcome) immediately, including a signed-in user
 *   we have not seen before. The fetch still runs; a position promotes the
 *   screen to `ready` when it arrives.
 *
 * Reading recorded on this device moves the position too, and is remembered as
 * it happens rather than when the visit ends: a phone can close the app
 * without warning, and a fetch only sees a chapter some time after it's opened.
 *
 * Cross-account safety: on every `userId` change the previous account's
 * position is dropped before the new fetch resolves, and any in-flight fetch
 * whose userId is no longer current is ignored — so account A's result can
 * never overwrite account B's state. A same-user refetch (reading progressed)
 * keeps the current card visible while revalidating.
 *
 * The returned `dispose` tears down the internal effects.
 */
export function createReadingHistoryState(deps: ReadingHistoryStateDeps): {
  readingHistory: ReadonlySignal<ReadingHistoryState>;
  dispose: () => void;
} {
  const readingHistory = signal<ReadingHistoryState>({ status: "loading" });

  // The latest position known for the current account. Whenever it is set,
  // `readingHistory` is `ready` and shows it.
  const latest = signal<(RememberedReading & { userId: string }) | null>(null);

  const showReading = (userId: string, reading: RememberedReading) => {
    const previous = latest.peek();
    // One dated in the future was recorded while the device's clock was wrong,
    // and would outrank every real reading until then.
    if (
      previous &&
      previous.end > reading.end &&
      previous.end <= nowInSeconds()
    ) {
      return;
    }
    const { bookId, chapter, end } = reading;
    const bookName =
      reading.bookName ??
      (previous?.bookId === bookId ? previous.bookName : undefined);
    latest.value = { userId, bookId, chapter, end, bookName };
    // Reading on in the same chapter only moves `end`, which nobody sees.
    if (
      !previous ||
      previous.bookId !== bookId ||
      previous.chapter !== chapter
    ) {
      readingHistory.value = {
        status: "ready",
        lastReading: { bookId, chapter, ...(bookName ? { bookName } : {}) },
      };
    }
  };

  // The userId the effect last acted on. The initial `undefined` (never a real
  // value) forces the first run to be treated as a change.
  let lastSeenUserId: string | null | undefined = undefined;

  const disposeFetch = effect(() => {
    const userId = deps.userId.value;
    // Re-run when reading progresses so the resume position stays fresh.
    // eslint-disable-next-line @typescript-eslint/no-unused-expressions
    deps.refetchTrigger.value;

    const userChanged = userId !== lastSeenUserId;
    if (userChanged) {
      latest.value = null;
      if (lastSeenUserId) forgetPosition(lastSeenUserId);
    }
    lastSeenUserId = userId;

    if (!userId) {
      // Signed out: back to Welcome, dropping the previous account's position.
      readingHistory.value = { status: "empty" };
      return;
    }

    // Only reset when the account itself changed; a plain reading-progress
    // refetch keeps the current card visible (no flicker). A known reader
    // gets their card, or placeholders for it. Anyone else gets Welcome
    // immediately — showing the personalized page and then swapping it for
    // Welcome is the blink.
    if (userChanged) {
      const known = readKnownHistory(userId);
      if (known === "ready") {
        readingHistory.value = { status: "loading" };
      } else if (known === "empty" || known === null) {
        readingHistory.value = { status: "empty" };
      } else {
        showReading(userId, known);
      }
    }

    const requestedUserId = userId;
    const now = nowInSeconds();

    void deps
      .getUserLastReading(userId, { from: now - ONE_YEAR_SECONDS, to: now })
      .then((result) => {
        // Ignore a result for a user who is no longer current.
        if (deps.userId.peek() !== requestedUserId) return;
        if (result) {
          showReading(requestedUserId, result);
        } else if (userChanged && !latest.peek()) {
          // Fresh load / account switch with no history → Welcome.
          readingHistory.value = { status: "empty" };
          writeKnownHistory(requestedUserId, "empty");
        }
        // Empty with a card already showing: keep it rather than erasing a
        // known-good position. History that can't be reached, as when offline,
        // comes back empty too.
      })
      .catch((err) => {
        if (deps.userId.peek() !== requestedUserId) return;
        console.error(
          "[TodayManager] getUserLastReading failed for userId",
          userId,
          err
        );
        // Only surface Welcome when there is no card to keep. On a same-user
        // refetch, a transient error must NOT flash a returning user back to
        // Welcome. An account switch has already dropped the previous
        // account's card, so what's showing is this account's own.
        if (userChanged && !latest.peek()) {
          readingHistory.value = { status: "empty" };
        }
      });
  });

  const disposeRecorded = effect(() => {
    const recorded = deps.lastRecorded.value;
    if (recorded && recorded.userId === deps.userId.peek()) {
      const { userId, bookId, chapter, end } = recorded;
      showReading(userId, { bookId, chapter, end });
    }
  });

  const disposeRemember = effect(() => {
    const reading = latest.value;
    if (!reading) return;
    const { userId, bookId, chapter, end } = reading;
    const bookName = deps.bookNames.value.get(bookId) ?? reading.bookName;
    // Another tab may have read further since.
    const known = readKnownHistory(userId);
    if (known !== null && typeof known !== "string" && known.end > end) return;
    writeKnownHistory(userId, { bookId, chapter, end, bookName });
  });

  return {
    readingHistory,
    dispose: () => {
      disposeFetch();
      disposeRecorded();
      disposeRemember();
    },
  };
}
