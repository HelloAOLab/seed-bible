import {
  computed,
  effect,
  signal,
  untracked,
  type ReadonlySignal,
} from "@preact/signals";
import { safeLocalStorage } from "../../app/localStorage";
import type { BibleDataManager } from "../BibleDataManager";
import { extractContentText } from "../ChapterText";
import {
  createFriendReadLimiter,
  isFriendContentStale,
  type FriendReadLimiter,
} from "../friendContentFreshness";
import { FRIENDS_PERMISSION } from "../FriendsManager";
import type { TranslationBook } from "../FreeUseBibleAPI";
import type { LoginManager } from "../LoginManager";
import type { CasualOSManager } from "../OsManager";
import {
  applyGuess,
  currentStreak,
  gameDateToday,
  isPracticeGame,
  isRealVerse,
  maxScore,
  mergeGameResults,
  parseGameDate,
  parseGameResults,
  resultOf,
  SCORING_VERSION,
  withOtherBuildsDays,
  scoringOf,
  type GameProgress,
  type GameResults,
} from "./game";
import { VERSES_PER_DAY, type PuzzleVerse } from "./puzzle";

/** `?five-verses=<YYYY-MM-DD>`: opens that day's game. */
export const FIVE_VERSES_PARAM = "five-verses";

/**
 * `?challenger=<score>` or `<score>.<userId>`, beside the date: the score to
 * beat, and whose it is. The score is in the link because only friends can
 * read someone's saved results, and a link can reach anyone.
 */
export const FIVE_VERSES_CHALLENGER_PARAM = "challenger";

export function formatChallenger(score: number, userId: string | null): string {
  return userId ? `${score}.${userId}` : String(score);
}

/** Null for anything that isn't a score someone could have on `date`. */
export function parseChallenger(
  text: string,
  date: string
): { score: number; userId: string | null } | null {
  const match = /^(\d{1,4})(?:\.(.+))?$/.exec(text);
  const score = Number(match?.[1]);
  return match && score <= maxScore(scoringOf(date))
    ? { score, userId: match[2] ?? null }
    : null;
}

/**
 * Where a player's finished days are saved in their own record: one item for
 * all of them, so showing a friend's takes a single read. Its marker is also
 * where the choice to share is kept.
 */
export const FIVE_VERSES_ADDRESS = "five-verses/results";
export const SHARED_RESULTS_MARKER = FRIENDS_PERMISSION.marker;
export const PRIVATE_RESULTS_MARKER = "private:fiveVerses";

/** Finished days kept, the last ones finished; about a year of them. */
const MAX_SAVED_RESULTS = 400;

/**
 * Days of guesses kept on the device, to reopen a day and see its verses: the
 * ones played last, whichever days they were for.
 */
const MAX_SAVED_GAMES = 60;

const EMPTY_GAME: GameProgress = { guesses: [] };

/** What has been picked of the next guess so far, a part at a time. */
export interface GuessDraft {
  bookId: string | null;
  chapter: number | null;
  verse: number | null;
}

export const NOTHING_PICKED: GuessDraft = {
  bookId: null,
  chapter: null,
  verse: null,
};

/** By date, in the order they were last played. */
type Games = Record<string, GameProgress>;

/** What the device keeps for one player. */
interface SavedGames {
  games: Games;
  results: GameResults;
}

export interface FiveVersesManager {
  /** How far the player has got on `date`, or in a round of practice. */
  getGame: (date: string) => GameProgress;
  /** Guesses at the day's next verse. There's one guess at each. */
  guess: (date: string, guess: PuzzleVerse) => void;
  /**
   * The guess being put together at the day's next verse. Kept only while the
   * app is open, so that leaving the game for a passage doesn't lose it.
   */
  getDraft: (date: string) => GuessDraft;
  setDraft: (date: string, draft: GuessDraft) => void;
  /** The player's finished days, from this device and their account. */
  results: ReadonlySignal<GameResults>;
  /** Days in a row, as of `today`. */
  streak: (today?: string) => number;
  /** Whether friends can see the player's results. */
  sharing: ReadonlySignal<boolean>;
  /** Resolves to false, with the setting put back, when it couldn't be saved. */
  setSharing: (sharing: boolean) => Promise<boolean>;
  /** Whether the player has yet to be told that friends see their scores. */
  sharingIsNews: ReadonlySignal<boolean>;
  acknowledgeSharing: () => void;
  /** Someone's finished days, or the player's own. Never rejects. */
  getResults: (userId: string) => Promise<GameResults>;
  /** The translation the player picked for the game, if they have. */
  translationId: ReadonlySignal<string | null>;
  setTranslation: (translationId: string) => void;
  /** Whether longer books are bigger on the shelf, rather than all the same. */
  sizesBooksByLength: ReadonlySignal<boolean>;
  setSizesBooksByLength: (byLength: boolean) => void;
  getBooks: (translationId: string) => Promise<TranslationBook[]>;
  /** Null when the translation doesn't have the verse. */
  getVerseText: (
    translationId: string,
    verse: PuzzleVerse
  ) => Promise<string | null>;
  dispose: () => void;
}

const GUEST = "guest";
const sharingSeenKey = (userId: string) =>
  `sb-five-verses:sharing-seen:${userId}` as const;
const storageKey = (userId: string | null) =>
  `sb-five-verses:${userId ?? GUEST}` as const;

/** Null when there's nothing there, or it's damaged. */
function readJson(key: ReturnType<typeof storageKey>): unknown {
  try {
    return JSON.parse(safeLocalStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

function readSaved(userId: string | null): SavedGames {
  const empty: SavedGames = { games: {}, results: {} };
  try {
    const saved = readJson(storageKey(userId)) as
      | (Partial<SavedGames> & { scoring?: unknown })
      | null;
    if (saved?.scoring !== SCORING_VERSION) return empty;
    const games: Games = {};
    for (const [date, game] of Object.entries(saved.games ?? {})) {
      if (
        parseGameDate(date) &&
        Array.isArray(game?.guesses) &&
        game.guesses.length <= VERSES_PER_DAY &&
        game.guesses.every((guess) => !!guess && isRealVerse(guess))
      ) {
        games[date] = game;
      }
    }
    return {
      games,
      results: { ...resultsOf(games), ...parseGameResults(saved) },
    };
  } catch {
    return empty;
  }
}

/**
 * The finished days among `games`. An older preview build drops or misreads the
 * days it can't score when it saves, but keeps their guesses.
 */
function resultsOf(games: Games): GameResults {
  return Object.fromEntries(
    Object.entries(games).flatMap(([date, game]) =>
      game.guesses.length === VERSES_PER_DAY &&
      Number.isFinite(game.completedAtMs)
        ? [
            [
              date,
              resultOf(date, { ...game, completedAtMs: game.completedAtMs! }),
            ],
          ]
        : []
    )
  );
}

function lastPlayed(games: Games): Games {
  return Object.fromEntries(Object.entries(games).slice(-MAX_SAVED_GAMES));
}

function lastFinished(results: GameResults): GameResults {
  return Object.fromEntries(
    Object.entries(results)
      .sort(([, a], [, b]) => b.completedAtMs - a.completedAtMs)
      .slice(0, MAX_SAVED_RESULTS)
  );
}

function sameResults(first: GameResults, second: GameResults): boolean {
  const dates = Object.keys(first);
  return (
    dates.length === Object.keys(second).length &&
    dates.every(
      (date) => first[date]!.completedAtMs === second[date]?.completedAtMs
    )
  );
}

export function createFiveVersesManager(options: {
  os: Pick<CasualOSManager, "getData" | "recordData">;
  login: Pick<LoginManager, "userId">;
  bibleData: Pick<
    BibleDataManager,
    "getTranslationBooks" | "getTranslationBookChapter"
  >;
  /** The limit shared with every other reader of friends' content. */
  friendReads?: FriendReadLimiter;
}): FiveVersesManager {
  const { os, login, bibleData } = options;
  const friendReads = options.friendReads ?? createFriendReadLimiter();

  const saved = signal<SavedGames>({ games: {}, results: {} });
  const sharing = signal(true);
  const translationId = signal<string | null>(null);
  const sizesBooksByLength = signal(false);
  const results = computed(() => saved.value.results);
  // Kept only while the app is open.
  const practice = signal<Games>({});
  const drafts = signal<Record<string, GuessDraft>>({});
  const sharingIsNews = signal(false);

  const store = (next: SavedGames) => {
    const kept: SavedGames = {
      games: lastPlayed(next.games),
      results: lastFinished(next.results),
    };
    saved.value = kept;
    const key = storageKey(login.userId.peek());
    safeLocalStorage.setItem(
      key,
      JSON.stringify({
        scoring: SCORING_VERSION,
        ...kept,
        results: withOtherBuildsDays(readJson(key), kept.results),
      })
    );
  };

  const readRemote = async (
    userId: string
  ): Promise<{
    results: GameResults;
    /** As saved, including the days this build can't read. */
    data: unknown;
    shared: boolean | null;
  }> => {
    const result = await os.getData(userId, FIVE_VERSES_ADDRESS);
    if (result.success) {
      return {
        results: parseGameResults(result.data),
        data: result.data,
        shared: result.markers.includes(SHARED_RESULTS_MARKER),
      };
    }
    if (
      result.errorCode === "data_not_found" ||
      result.errorCode === "record_not_found"
    ) {
      return { results: {}, data: null, shared: null };
    }
    throw new Error(result.errorCode);
  };

  const writeRemote = async (
    userId: string,
    toSave: GameResults,
    shared: boolean
  ) => {
    const result = await os.recordData(
      userId,
      FIVE_VERSES_ADDRESS,
      { scoring: SCORING_VERSION, results: toSave },
      { marker: shared ? SHARED_RESULTS_MARKER : PRIVATE_RESULTS_MARKER }
    );
    if (!result.success) throw new Error(result.errorCode);
  };

  // One at a time, since each reads the saved days before writing them back.
  let queue: Promise<unknown> = Promise.resolve();
  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task);
    queue = run.catch(() => {});
    return run;
  };

  /**
   * Brings the account and this device up to date with each other. `share`
   * changes who can read the results; left out, it stays as it was. Does
   * nothing for an account that has since been signed out of.
   */
  const sync = (userId: string, share?: boolean) =>
    enqueue(async () => {
      const isCurrent = () => login.userId.peek() === userId;
      if (!isCurrent()) return;
      const remote = await readRemote(userId);
      if (!isCurrent()) return;
      const merged = lastFinished(
        mergeGameResults(remote.results, saved.peek().results)
      );
      const shared = share ?? remote.shared ?? true;
      if (share === undefined) sharing.value = shared;
      store({ ...saved.peek(), results: merged });
      const toSave = withOtherBuildsDays(remote.data, merged);
      const hasNews = !sameResults(
        parseGameResults({ scoring: SCORING_VERSION, results: toSave }),
        remote.results
      );
      if (hasNews || (share !== undefined && share !== remote.shared)) {
        try {
          await writeRemote(userId, toSave, shared);
        } catch (error) {
          // Some accounts (a child's, say) may not publish anything. Theirs
          // is still saved, for them alone.
          if (
            share !== undefined ||
            !shared ||
            (error as Error).message !== "not_authorized"
          ) {
            throw error;
          }
          await writeRemote(userId, toSave, false);
          if (isCurrent()) sharing.value = false;
        }
      }
    });

  const syncQuietly = (userId: string) => {
    sync(userId).catch((error: unknown) => {
      // Kept on the device, and tried again on the next finish or visit.
      console.warn("[FiveVerses] Could not save results.", error);
    });
  };

  /**
   * Hands over what a guest played to the account they then sign in to, so
   * their streak carries on. Days the account already has here stay as they are.
   */
  const adoptGuestGame = (own: SavedGames): SavedGames => {
    const guest = readSaved(null);
    safeLocalStorage.removeItem(storageKey(null));
    const isNew = ([date]: [string, unknown]) =>
      !own.games[date] && !own.results[date];
    return {
      games: {
        ...own.games,
        ...Object.fromEntries(Object.entries(guest.games).filter(isNew)),
      },
      results: {
        ...own.results,
        ...Object.fromEntries(Object.entries(guest.results).filter(isNew)),
      },
    };
  };

  // Friends' days as last read, reused for a short while and kept to fall back
  // on when a later read fails.
  const memberResults = new Map<
    string,
    { read: Promise<GameResults>; readAtMs: number }
  >();

  const disposeAccount = effect(() => {
    const userId = login.userId.value;
    untracked(() => {
      memberResults.clear();
      sharing.value = true;
      drafts.value = {};
      sharingIsNews.value =
        !!userId && !safeLocalStorage.getItem(sharingSeenKey(userId));
      translationId.value = safeLocalStorage.getItem(
        "sb-five-verses-translation"
      );
      sizesBooksByLength.value =
        safeLocalStorage.getItem("sb-five-verses-books-by-length") === "true";
      const own = readSaved(userId);
      if (!userId) {
        saved.value = own;
        return;
      }
      store(adoptGuestGame(own));
      syncQuietly(userId);
    });
  });

  const setDraft = (date: string, draft: GuessDraft) => {
    drafts.value = { ...drafts.peek(), [date]: draft };
  };

  const guess = (date: string, value: PuzzleVerse) => {
    setDraft(date, NOTHING_PICKED);
    if (isPracticeGame(date)) {
      const round = practice.peek()[date] ?? EMPTY_GAME;
      practice.value = { [date]: applyGuess(round, value, Date.now()) };
      return;
    }
    const current = saved.peek();
    // Finished on another device, where the guesses themselves stayed.
    if (current.results[date]) return;
    const game = current.games[date] ?? EMPTY_GAME;
    const next = applyGuess(game, value, Date.now());
    if (next === game) return;
    // Taken out first, so that it goes back in as the last one played.
    const { [date]: _, ...others } = current.games;
    const games = { ...others, [date]: next };
    if (next.completedAtMs === undefined) {
      store({ ...current, games });
      return;
    }
    store({
      games,
      results: {
        ...current.results,
        [date]: resultOf(date, { ...next, completedAtMs: next.completedAtMs }),
      },
    });
    const userId = login.userId.peek();
    if (userId) syncQuietly(userId);
  };

  const setSharing = async (next: boolean): Promise<boolean> => {
    const userId = login.userId.peek();
    if (!userId) return false;
    const previous = sharing.peek();
    sharing.value = next;
    try {
      await sync(userId, next);
      return true;
    } catch (error) {
      console.error("[FiveVerses] Could not change sharing.", error);
      if (login.userId.peek() === userId) sharing.value = previous;
      return false;
    }
  };

  const getResults = async (userId: string): Promise<GameResults> => {
    if (userId === login.userId.peek()) return results.peek();
    const cached = memberResults.get(userId);
    if (cached && !isFriendContentStale(cached.readAtMs)) return cached.read;
    const lastRead = cached?.read ?? Promise.resolve({});
    const entry = {
      readAtMs: Date.now(),
      read: friendReads
        .run(
          () => readRemote(userId),
          () => true
        )
        .then((remote) => remote.results)
        .catch((error: unknown) => {
          // A friend who doesn't share refuses the read, which isn't a fault.
          if (
            !["not_authorized", "not_logged_in"].includes(
              (error as Error)?.message
            )
          ) {
            console.warn(
              `[FiveVerses] Could not read ${userId}'s results.`,
              error
            );
            return lastRead;
          }
          return {};
        }),
    };
    memberResults.set(userId, entry);
    return entry.read;
  };

  const getVerseText: FiveVersesManager["getVerseText"] = async (
    translation,
    { bookId, chapter, verse }
  ) => {
    const books = await getBooks(translation);
    const book = books.find((candidate) => candidate.id === bookId);
    if (!book || chapter > book.numberOfChapters) return null;
    const data = await bibleData.getTranslationBookChapter(
      translation,
      bookId,
      chapter
    );
    const found = data.chapter.content
      .filter((item) => item.type === "verse")
      .find((item) => item.number === verse);
    // A psalm's heading would give the book away.
    const text = found
      ? extractContentText(
          found.content.filter(
            (part) =>
              !(
                typeof part === "object" &&
                "descriptive" in part &&
                part.descriptive
              )
          )
        )
      : "";
    return text || null;
  };

  const getBooks = async (translation: string) =>
    (await bibleData.getTranslationBooks(translation)).books;

  return {
    getGame: (date) =>
      (isPracticeGame(date) ? practice.value : saved.value.games)[date] ??
      EMPTY_GAME,
    guess,
    getDraft: (date) => drafts.value[date] ?? NOTHING_PICKED,
    setDraft,
    results,
    streak: (today = gameDateToday()) => currentStreak(results.value, today),
    sharing,
    setSharing,
    sharingIsNews,
    acknowledgeSharing: () => {
      const userId = login.userId.peek();
      if (userId) safeLocalStorage.setItem(sharingSeenKey(userId), "true");
      sharingIsNews.value = false;
    },
    getResults,
    sizesBooksByLength,
    setSizesBooksByLength: (byLength) => {
      sizesBooksByLength.value = byLength;
      safeLocalStorage.setItem(
        "sb-five-verses-books-by-length",
        String(byLength)
      );
    },
    translationId,
    setTranslation: (id) => {
      translationId.value = id;
      safeLocalStorage.setItem("sb-five-verses-translation", id);
    },
    getBooks,
    getVerseText,
    dispose: disposeAccount,
  };
}
