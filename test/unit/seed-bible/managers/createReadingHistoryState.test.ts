// @vitest-environment jsdom
import { signal } from "@preact/signals";
import {
  createReadingHistoryState as createState,
  type ReadingHistoryStateDeps,
  type UserLastReading,
} from "@packages/seed-bible/seed-bible/managers/TodayReadingHistory";
import type { RecordedReading } from "@packages/seed-bible/seed-bible/managers/ReadingHistoryManager";

/** With nothing recorded yet and no translation loaded, unless a test says so. */
function createReadingHistoryState(
  deps: Omit<ReadingHistoryStateDeps, "lastRecorded" | "bookNames"> &
    Partial<ReadingHistoryStateDeps>
) {
  return createState({
    lastRecorded: signal(null),
    bookNames: signal(new Map()),
    ...deps,
  });
}

const NOW = Math.floor(Date.now() / 1000);
const HOUR = 60 * 60;
const DAY = 24 * HOUR;
const STORAGE_KEY = "sb-today-history-A";

const remember = (reading: object) =>
  localStorage.setItem(STORAGE_KEY, JSON.stringify(reading));
const remembered = () => JSON.parse(localStorage.getItem(STORAGE_KEY)!);

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Flush all pending microtasks (a macrotask tick drains the promise queue). */
const flush = () => new Promise<void>((r) => setTimeout(r, 0));

describe("createReadingHistoryState", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("is empty and fetches nothing when there is no user", () => {
    const userId = signal<string | null>(null);
    const refetchTrigger = signal(0);
    const getUserLastReading = vi.fn();

    const { readingHistory, dispose } = createReadingHistoryState({
      userId,
      refetchTrigger,
      getUserLastReading,
    });

    expect(readingHistory.value).toEqual({ status: "empty" });
    expect(getUserLastReading).not.toHaveBeenCalled();
    dispose();
  });

  it("starts on Welcome, then shows the resume card when the user has history", async () => {
    const userId = signal<string | null>("A");
    const refetchTrigger = signal(0);
    const d = deferred<UserLastReading>();
    const getUserLastReading = vi.fn(() => d.promise);

    const { readingHistory, dispose } = createReadingHistoryState({
      userId,
      refetchTrigger,
      getUserLastReading,
    });

    // No remembered history for this account, so Welcome is up while the
    // fetch runs — the personalized page must not paint first.
    expect(readingHistory.value).toEqual({ status: "empty" });
    expect(getUserLastReading).toHaveBeenCalledWith("A", expect.any(Object));

    d.resolve({ bookId: "GEN", chapter: 2, end: NOW });
    await flush();

    expect(readingHistory.value).toEqual({
      status: "ready",
      lastReading: { bookId: "GEN", chapter: 2 },
    });
    expect(remembered()).toEqual({ bookId: "GEN", chapter: 2, end: NOW });
    dispose();
  });

  it("stays on Welcome when the logged-in user has never read", async () => {
    const userId = signal<string | null>("A");
    const refetchTrigger = signal(0);
    const d = deferred<UserLastReading>();
    const getUserLastReading = vi.fn(() => d.promise);

    const { readingHistory, dispose } = createReadingHistoryState({
      userId,
      refetchTrigger,
      getUserLastReading,
    });

    expect(readingHistory.value).toEqual({ status: "empty" });

    d.resolve(undefined);
    await flush();

    expect(readingHistory.value).toEqual({ status: "empty" });
    expect(localStorage.getItem("sb-today-history-A")).toBe("empty");
    dispose();
  });

  it("keeps the personalized layout for an account already known to have history", async () => {
    localStorage.setItem("sb-today-history-A", "ready");
    const userId = signal<string | null>("A");
    const refetchTrigger = signal(0);
    const d = deferred<UserLastReading>();
    const getUserLastReading = vi.fn(() => d.promise);

    const { readingHistory, dispose } = createReadingHistoryState({
      userId,
      refetchTrigger,
      getUserLastReading,
    });

    expect(readingHistory.value).toEqual({ status: "loading" });

    d.resolve({ bookId: "GEN", chapter: 2, end: NOW });
    await flush();

    expect(readingHistory.value).toEqual({
      status: "ready",
      lastReading: { bookId: "GEN", chapter: 2 },
    });
    dispose();
  });

  // Split from the stale-result test below, where the reset had nothing to
  // undo: account A's fetch never resolved there, so the state was still
  // `loading` when the switch happened and the assertion held either way.
  it("clears the previous account's card while the new account loads", async () => {
    const userId = signal<string | null>("A");
    const refetchTrigger = signal(0);
    const dA = deferred<UserLastReading>();
    const dB = deferred<UserLastReading>();
    const getUserLastReading = vi.fn((id: string) =>
      id === "A" ? dA.promise : dB.promise
    );

    const { readingHistory, dispose } = createReadingHistoryState({
      userId,
      refetchTrigger,
      getUserLastReading,
    });

    // A gets all the way to a shown card first, so there is a real position on
    // screen for the switch to clear.
    dA.resolve({ bookId: "GEN", chapter: 9, end: NOW });
    await flush();
    expect(readingHistory.value).toEqual({
      status: "ready",
      lastReading: { bookId: "GEN", chapter: 9 },
    });

    // B's fetch is still in flight. B has no remembered history, so Welcome
    // is up — A's chapter must not stay on screen, and the personalized page
    // must not blink in while we find out.
    userId.value = "B";
    expect(readingHistory.value).toEqual({ status: "empty" });

    dB.resolve({ bookId: "JHN", chapter: 1, end: NOW });
    await flush();
    expect(readingHistory.value).toEqual({
      status: "ready",
      lastReading: { bookId: "JHN", chapter: 1 },
    });
    dispose();
  });

  it("ignores the previous account's result when it lands after the switch", async () => {
    const userId = signal<string | null>("A");
    const refetchTrigger = signal(0);
    const dA = deferred<UserLastReading>();
    const dB = deferred<UserLastReading>();
    const getUserLastReading = vi.fn((id: string) =>
      id === "A" ? dA.promise : dB.promise
    );

    const { readingHistory, dispose } = createReadingHistoryState({
      userId,
      refetchTrigger,
      getUserLastReading,
    });

    expect(readingHistory.value).toEqual({ status: "empty" });

    // Switch to a second account before A's fetch resolves.
    userId.value = "B";

    // B resolves first and becomes the live state.
    dB.resolve({ bookId: "JHN", chapter: 1, end: NOW });
    await flush();
    expect(readingHistory.value).toEqual({
      status: "ready",
      lastReading: { bookId: "JHN", chapter: 1 },
    });

    // A's stale, in-flight fetch must NOT overwrite B's state.
    dA.resolve({ bookId: "GEN", chapter: 9, end: NOW });
    await flush();
    expect(readingHistory.value).toEqual({
      status: "ready",
      lastReading: { bookId: "JHN", chapter: 1 },
    });
    dispose();
  });

  it("returns to empty on sign-out and ignores the previous user's late result", async () => {
    const userId = signal<string | null>("A");
    const refetchTrigger = signal(0);
    const d = deferred<UserLastReading>();
    const getUserLastReading = vi.fn(() => d.promise);

    const { readingHistory, dispose } = createReadingHistoryState({
      userId,
      refetchTrigger,
      getUserLastReading,
    });

    expect(readingHistory.value).toEqual({ status: "empty" });

    userId.value = null;
    expect(readingHistory.value).toEqual({ status: "empty" });

    // A's fetch resolving after sign-out must not resurrect the old position.
    d.resolve({ bookId: "GEN", chapter: 1, end: NOW });
    await flush();
    expect(readingHistory.value).toEqual({ status: "empty" });
    dispose();
  });

  it("refetches without flashing a placeholder when the same user reads on", async () => {
    const userId = signal<string | null>("A");
    const refetchTrigger = signal(0);
    const d1 = deferred<UserLastReading>();
    const d2 = deferred<UserLastReading>();
    let call = 0;
    const getUserLastReading = vi.fn(() =>
      ++call === 1 ? d1.promise : d2.promise
    );

    const { readingHistory, dispose } = createReadingHistoryState({
      userId,
      refetchTrigger,
      getUserLastReading,
    });

    d1.resolve({ bookId: "GEN", chapter: 1, end: NOW });
    await flush();
    expect(readingHistory.value).toEqual({
      status: "ready",
      lastReading: { bookId: "GEN", chapter: 1 },
    });

    // Reading progresses: refetch, but the current card stays visible.
    refetchTrigger.value = 1;
    expect(readingHistory.value).toEqual({
      status: "ready",
      lastReading: { bookId: "GEN", chapter: 1 },
    });
    expect(getUserLastReading).toHaveBeenCalledTimes(2);

    d2.resolve({ bookId: "JHN", chapter: 4, end: NOW });
    await flush();
    expect(readingHistory.value).toEqual({
      status: "ready",
      lastReading: { bookId: "JHN", chapter: 4 },
    });
    dispose();
  });

  it("falls back to empty when the initial load fails", async () => {
    const userId = signal<string | null>("A");
    const refetchTrigger = signal(0);
    const d = deferred<UserLastReading>();
    const getUserLastReading = vi.fn(() => d.promise);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const { readingHistory, dispose } = createReadingHistoryState({
      userId,
      refetchTrigger,
      getUserLastReading,
    });

    d.reject(new Error("boom"));
    await flush();

    expect(readingHistory.value).toEqual({ status: "empty" });
    errSpy.mockRestore();
    dispose();
  });

  it("keeps the current card when a same-user refetch fails", async () => {
    const userId = signal<string | null>("A");
    const refetchTrigger = signal(0);
    const d1 = deferred<UserLastReading>();
    const d2 = deferred<UserLastReading>();
    let call = 0;
    const getUserLastReading = vi.fn(() =>
      ++call === 1 ? d1.promise : d2.promise
    );
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const { readingHistory, dispose } = createReadingHistoryState({
      userId,
      refetchTrigger,
      getUserLastReading,
    });

    d1.resolve({ bookId: "GEN", chapter: 1, end: NOW });
    await flush();
    expect(readingHistory.value).toEqual({
      status: "ready",
      lastReading: { bookId: "GEN", chapter: 1 },
    });

    // Reading progresses; the refetch fails on a transient error. A returning
    // user must NOT be flashed back to Welcome — the existing card stays.
    refetchTrigger.value = 1;
    d2.reject(new Error("network blip"));
    await flush();
    expect(readingHistory.value).toEqual({
      status: "ready",
      lastReading: { bookId: "GEN", chapter: 1 },
    });

    errSpy.mockRestore();
    dispose();
  });

  it("keeps the current card when a same-user refetch returns no history", async () => {
    const userId = signal<string | null>("A");
    const refetchTrigger = signal(0);
    const d1 = deferred<UserLastReading>();
    const d2 = deferred<UserLastReading>();
    let call = 0;
    const getUserLastReading = vi.fn(() =>
      ++call === 1 ? d1.promise : d2.promise
    );

    const { readingHistory, dispose } = createReadingHistoryState({
      userId,
      refetchTrigger,
      getUserLastReading,
    });

    d1.resolve({ bookId: "GEN", chapter: 1, end: NOW });
    await flush();
    expect(readingHistory.value).toEqual({
      status: "ready",
      lastReading: { bookId: "GEN", chapter: 1 },
    });

    // A spurious empty result on a same-user refetch must not erase a
    // known-good position.
    refetchTrigger.value = 1;
    d2.resolve(undefined);
    await flush();
    expect(readingHistory.value).toEqual({
      status: "ready",
      lastReading: { bookId: "GEN", chapter: 1 },
    });

    dispose();
  });

  describe("with a position remembered from an earlier visit", () => {
    const john3 = {
      bookId: "JHN",
      chapter: 3,
      end: NOW - DAY,
      bookName: "John",
    };

    /** Signed in as A, with the history fetch in the test's hands. */
    function visit(deps: Partial<ReadingHistoryStateDeps> = {}) {
      const fetched = deferred<UserLastReading>();
      const userId = signal<string | null>("A");
      const refetchTrigger = signal(0);
      const state = createReadingHistoryState({
        userId,
        refetchTrigger,
        getUserLastReading: () => fetched.promise,
        ...deps,
      });
      return { ...state, fetched, userId, refetchTrigger };
    }

    it("shows the card, book name included, before the fetch returns", () => {
      remember(john3);
      const { readingHistory, dispose } = visit();

      expect(readingHistory.value).toEqual({
        status: "ready",
        lastReading: { bookId: "JHN", chapter: 3, bookName: "John" },
      });
      dispose();
    });

    it("moves to what was read later on another device", async () => {
      remember(john3);
      const { readingHistory, fetched, dispose } = visit();

      fetched.resolve({ bookId: "ROM", chapter: 8, end: NOW - HOUR });
      await flush();

      expect(readingHistory.value).toEqual({
        status: "ready",
        lastReading: { bookId: "ROM", chapter: 8 },
      });
      expect(remembered()).toMatchObject({ bookId: "ROM", chapter: 8 });
      dispose();
    });

    it("isn't replaced by older reading, when the newest can't be reached", async () => {
      remember(john3);
      const { readingHistory, fetched, dispose } = visit();

      fetched.resolve({ bookId: "GEN", chapter: 1, end: NOW - 2 * DAY });
      await flush();

      expect(readingHistory.value).toMatchObject({
        lastReading: { bookId: "JHN", chapter: 3 },
      });
      expect(remembered()).toEqual(john3);
      dispose();
    });

    it("stays when the fetch finds nothing or fails", async () => {
      const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      for (const settle of ["empty", "error"]) {
        remember(john3);
        const { readingHistory, fetched, dispose } = visit();

        if (settle === "empty") fetched.resolve(undefined);
        else fetched.reject(new Error("offline"));
        await flush();

        expect(readingHistory.value).toMatchObject({
          status: "ready",
          lastReading: { bookId: "JHN", chapter: 3 },
        });
        expect(remembered()).toEqual(john3);
        dispose();
      }
      errSpy.mockRestore();
    });

    it("is forgotten on sign-out, leaving only that there is history", () => {
      remember(john3);
      const { readingHistory, userId, dispose } = visit();

      userId.value = null;

      expect(readingHistory.value).toEqual({ status: "empty" });
      expect(localStorage.getItem(STORAGE_KEY)).toBe("ready");
      dispose();
    });

    it("isn't shown to another account", () => {
      remember(john3);
      const { readingHistory, userId, dispose } = visit();

      userId.value = "B";

      expect(readingHistory.value).toEqual({ status: "empty" });
      expect(localStorage.getItem("sb-today-history-B")).toBeNull();
      dispose();
    });

    it("waits for the fetch when it's too old, or dated in the future", () => {
      for (const end of [NOW - 366 * DAY, NOW + DAY]) {
        remember({ ...john3, end });
        const { readingHistory, dispose } = visit();
        expect(readingHistory.value).toEqual({ status: "loading" });
        dispose();
      }
    });

    it("is ignored when what's stored is damaged", () => {
      for (const damaged of ["{", "null", '{"bookId":"JHN"}']) {
        localStorage.setItem(STORAGE_KEY, damaged);
        const { readingHistory, dispose } = visit();
        expect(readingHistory.value).toEqual({ status: "empty" });
        dispose();
      }
    });

    it("follows reading as it's recorded, ready for the next visit", async () => {
      remember(john3);
      const lastRecorded = signal<RecordedReading | null>(null);
      const bookNames = signal(new Map([["ROM", "Romans"]]));
      const first = visit({ lastRecorded, bookNames });

      lastRecorded.value = {
        userId: "A",
        bookId: "ROM",
        chapter: 8,
        end: NOW,
      };
      expect(first.readingHistory.value).toMatchObject({
        lastReading: { bookId: "ROM", chapter: 8 },
      });
      // Asked for before that reading, so it only knows about the one before.
      first.fetched.resolve({ bookId: "JHN", chapter: 3, end: NOW - DAY });
      await flush();
      first.dispose();

      const second = visit();
      expect(second.readingHistory.value).toEqual({
        status: "ready",
        lastReading: { bookId: "ROM", chapter: 8, bookName: "Romans" },
      });
      second.dispose();
    });

    it("follows reading again once a clock that was ahead is corrected", () => {
      const lastRecorded = signal<RecordedReading | null>(null);
      const { readingHistory, dispose } = visit({ lastRecorded });
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        vi.setSystemTime((NOW + DAY) * 1000);
        lastRecorded.value = {
          userId: "A",
          bookId: "GEN",
          chapter: 2,
          end: NOW + DAY,
        };
        expect(readingHistory.value).toMatchObject({
          lastReading: { bookId: "GEN", chapter: 2 },
        });

        vi.setSystemTime(NOW * 1000);
        lastRecorded.value = {
          userId: "A",
          bookId: "JHN",
          chapter: 3,
          end: NOW,
        };

        expect(readingHistory.value).toMatchObject({
          lastReading: { bookId: "JHN", chapter: 3 },
        });
        expect(remembered()).toMatchObject({ bookId: "JHN", chapter: 3 });
      } finally {
        vi.useRealTimers();
        dispose();
      }
    });

    it("doesn't undo further reading in another tab", () => {
      const lastRecorded = signal<RecordedReading | null>(null);
      const { dispose } = visit({ lastRecorded });
      const otherTab = { bookId: "ROM", chapter: 8, end: NOW };
      remember(otherTab);

      lastRecorded.value = {
        userId: "A",
        bookId: "JHN",
        chapter: 4,
        end: NOW - HOUR,
      };

      expect(remembered()).toEqual(otherTab);
      dispose();
    });
  });
});
