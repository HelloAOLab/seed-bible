import "./FiveVerses.css";
import { useSignal } from "@preact/signals";
import { useEffect, useMemo, useRef } from "preact/hooks";
import { useI18n } from "../../i18n";
import type { TranslationBook } from "../../managers/FreeUseBibleAPI";
import {
  chapterLengths,
  gameDateToday,
  isPracticeGame,
  missOf,
  newPracticeGame,
  parseGameDate,
  pointsOf,
  puzzleFor,
  resolveGameDate,
  scoreOf,
  STEPS,
  VERSE_POINTS,
  type Step,
} from "../../managers/fiveVerses/game";
import {
  VERSES_PER_DAY,
  type PuzzleVerse,
} from "../../managers/fiveVerses/puzzle";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import type { TodayPassageTarget } from "../../managers/TodayManager";
import { Button } from "../Button/Button";
import { FilterPills } from "../FilterPills/FilterPills";
import { SearchableSelect } from "../SearchableSelect/SearchableSelect";
import { Skeleton, SkeletonContainer } from "../Skeleton/Skeleton";
import {
  BibleBar,
  Bookshelf,
  NumberTiles,
  SectionKey,
  shelfBooks,
} from "./ChoicePicker";
import { ChallengeBanner, FiveVersesResults } from "./FiveVersesResults";

export const FIVE_VERSES_PANE_ID = "five-verses-pane";

/** Offered first, ahead of every other translation in the API. */
const FEATURED_TRANSLATIONS = ["AAB", "BSB"];

type Translate = ReturnType<typeof useI18n>["t"];

export function FiveVersesPaneTitle() {
  const { t } = useI18n();
  return (
    <>{t("five-verses", { defaultValue: "Chapter and Verse Guessing Game" })}</>
  );
}

/** "December 26", in the reader's language. */
export function formatGameDate(date: string, language: string): string {
  const parsed = parseGameDate(date);
  return parsed
    ? new Intl.DateTimeFormat(language, {
        month: "long",
        day: "numeric",
      }).format(new Date(parsed.year, parsed.month - 1, parsed.day))
    : date;
}

export function FiveVersesPage(props: {
  state: SeedBibleState;
  /** The day asked for, straight from the address. */
  requestedDate: string;
  /** Whose score to beat, or the score itself, when opened from a link. */
  challenger: string | null;
  onOpenPassage: (target: TodayPassageTarget) => void;
  onOpenDate: (date: string) => void;
}) {
  const { state, challenger } = props;
  const { fiveVerses, today, bibleData } = state;
  const { t, language } = useI18n();
  const date = resolveGameDate(props.requestedDate, gameDateToday());
  const puzzle = useMemo(() => puzzleFor(date), [date]);
  const translationId =
    fiveVerses.translationId.value ??
    today.lastTranslationId.value ??
    today.getDefaultTranslation() ??
    FEATURED_TRANSLATIONS[0]!;

  const game = fiveVerses.getGame(date);
  const finished = game.guesses.length;
  const isPractice = isPracticeGame(date);
  const result = isPractice
    ? game.completedAtMs === undefined
      ? undefined
      : {
          points: pointsOf(game, puzzle),
          completedAtMs: game.completedAtMs,
        }
    : fiveVerses.results.value[date];
  // Stays on a verse once it's finished, to show the answer, until Next.
  const reached = useSignal(finished);
  // Signing in part-way can swap in a game that hasn't got as far.
  const shown = Math.min(reached.value, finished);

  const books = useSignal<TranslationBook[] | null>(null);
  useEffect(() => {
    let isActive = true;
    books.value = null;
    fiveVerses.getBooks(translationId).then(
      (loaded) => {
        if (isActive) books.value = shelfBooks(loaded);
      },
      (error: unknown) => {
        console.warn("[FiveVerses] Could not load the book list.", error);
        if (isActive) books.value = [];
      }
    );
    return () => {
      isActive = false;
    };
  }, [translationId]);

  useEffect(() => {
    // The full list, for the translation picker. Without it the picker still
    // offers the featured ones.
    bibleData.getTranslations().catch((error: unknown) => {
      console.warn("[FiveVerses] Could not load the translations.", error);
    });
  }, []);

  const bookName = (bookId: string) =>
    books.value?.find((book) => book.id === bookId)?.name ??
    today.bookNames.value.get(bookId) ??
    bookId;

  const isDone = shown >= VERSES_PER_DAY;
  // A day finished on another device has a result here but none of the guesses.
  const finishedElsewhere = !!result && finished < VERSES_PER_DAY;

  return (
    <div className="sb-five-verses">
      <div className="sb-five-verses-inner">
        <header className="sb-five-verses-header">
          <FilterPills
            aria-label={t("five-verses-mode", { defaultValue: "Which game" })}
            value={isPractice ? "practice" : "daily"}
            options={[
              {
                value: "daily",
                label: formatGameDate(
                  isPractice ? gameDateToday() : date,
                  language
                ),
              },
              {
                value: "practice",
                label: t("five-verses-practice", { defaultValue: "Practice" }),
              },
            ]}
            onChange={(mode) => {
              if ((mode === "practice") === isPractice) return;
              props.onOpenDate(
                isPractice ? gameDateToday() : newPracticeGame()
              );
            }}
          />
          <TranslationPicker
            state={state}
            value={translationId}
            onChange={fiveVerses.setTranslation}
          />
        </header>
        {challenger &&
          !isPractice &&
          challenger !== state.login.userId.value && (
            <ChallengeBanner
              state={state}
              challenger={challenger}
              date={date}
              ownScore={result ? scoreOf(result.points) : null}
            />
          )}
        {result && (isDone || finishedElsewhere) ? (
          <FiveVersesResults
            state={state}
            date={date}
            puzzle={puzzle}
            guesses={game.guesses}
            result={result}
            bookName={bookName}
            onOpenVerse={(verse) =>
              props.onOpenPassage({ ...verse, translationId })
            }
            onOpenDate={props.onOpenDate}
          />
        ) : (
          <>
            <Progress
              points={pointsOf(game, puzzle)}
              current={Math.min(shown, VERSES_PER_DAY - 1)}
            />
            <VerseRound
              // Each verse starts with nothing picked.
              key={shown}
              state={state}
              date={date}
              answer={puzzle[Math.min(shown, VERSES_PER_DAY - 1)]!}
              guess={game.guesses[shown]}
              points={pointsOf(game, puzzle)[shown] ?? 0}
              worth={VERSE_POINTS[shown]!}
              books={books.value}
              bookName={bookName}
              translationId={translationId}
              isLast={shown >= VERSES_PER_DAY - 1}
              onNext={() => {
                reached.value = finished;
              }}
            />
          </>
        )}
      </div>
    </div>
  );
}

function TranslationPicker(props: {
  state: SeedBibleState;
  value: string;
  onChange: (translationId: string) => void;
}) {
  const { t } = useI18n();
  const catalog = props.state.bibleData.availableTranslations.value;
  const options = useMemo(() => {
    const byId = new Map(catalog.map((entry) => [entry.id, entry]));
    const ids = new Set([
      ...FEATURED_TRANSLATIONS,
      props.value,
      ...catalog.map((entry) => entry.id),
    ]);
    return [...ids].map((id) => {
      const entry = byId.get(id);
      return {
        id,
        label: entry ? `${entry.shortName || id} · ${entry.name}` : id,
      };
    });
  }, [catalog, props.value]);
  return (
    <div
      className="sb-five-verses-translation"
      role="group"
      aria-label={t("translation", { defaultValue: "Translation" })}
    >
      <SearchableSelect
        value={props.value}
        options={options}
        onChange={props.onChange}
        searchPlaceholder={t("five-verses-search-translations", {
          defaultValue: "Search translations",
        })}
        emptyLabel={t("five-verses-no-translations", {
          defaultValue: "No translations found",
        })}
      />
    </div>
  );
}

/** One segment per verse, as long as it is worth, and the points so far. */
function Progress(props: { points: number[]; current: number }) {
  const { t } = useI18n();
  return (
    <div className="sb-five-verses-progress">
      <span className="sb-five-verses-progress-label">
        {t("five-verses-progress", {
          current: props.current + 1,
          total: VERSES_PER_DAY,
          defaultValue: "Verse {{current}} of {{total}}",
        })}
        <span>
          {t("five-verses-points", {
            count: scoreOf(props.points),
            defaultValue: "{{count}} points",
          })}
        </span>
      </span>
      <span className="sb-five-verses-progress-bar" aria-hidden="true">
        {Array.from({ length: VERSES_PER_DAY }, (_, index) => (
          <span
            key={index}
            style={{ flexGrow: VERSE_POINTS[index] }}
            data-state={
              index === props.current
                ? "current"
                : index < props.points.length
                  ? "done"
                  : "ahead"
            }
          />
        ))}
      </span>
    </div>
  );
}

type VerseText =
  | { status: "loading" }
  | { status: "ready"; text: string }
  | { status: "missing" }
  | { status: "failed" };

/** What has been picked so far, a part at a time. */
interface Draft {
  bookId: string | null;
  chapter: number | null;
  verse: number | null;
}

const NOTHING_PICKED: Draft = { bookId: null, chapter: null, verse: null };

/** A chapter opens on its middle verse, the safest guess at one. */
function withChapter(bookId: string, chapter: number): Draft {
  const verses = chapterLengths(bookId)[chapter - 1]!;
  return { bookId, chapter, verse: Math.ceil(verses / 2) };
}

function VerseRound(props: {
  state: SeedBibleState;
  date: string;
  answer: PuzzleVerse;
  /** The guess, once it's in; until then the verse is still to play. */
  guess: PuzzleVerse | undefined;
  points: number;
  worth: number;
  books: TranslationBook[] | null;
  bookName: (bookId: string) => string;
  translationId: string;
  isLast: boolean;
  onNext: () => void;
}) {
  const { answer, guess, worth, books, bookName, translationId } = props;
  const { fiveVerses } = props.state;
  const { t } = useI18n();
  const loaded = useSignal<VerseText>({ status: "loading" });
  const attempt = useSignal(0);
  const draft = useSignal<Draft>(NOTHING_PICKED);
  const top = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLDivElement>(null);
  const outcome = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let isActive = true;
    loaded.value = { status: "loading" };
    fiveVerses.getVerseText(translationId, answer).then(
      (text) => {
        if (!isActive) return;
        loaded.value = text ? { status: "ready", text } : { status: "missing" };
      },
      (error: unknown) => {
        console.warn("[FiveVerses] Could not load the verse.", error);
        if (isActive) loaded.value = { status: "failed" };
      }
    );
    return () => {
      isActive = false;
    };
  }, [translationId, answer, attempt.value]);

  useEffect(() => {
    // From the last verse's outcome, at the bottom of a tall page.
    top.current?.scrollIntoView?.({ block: "nearest" });
  }, []);

  const { bookId, chapter, verse } = draft.value;
  useEffect(() => {
    // The chapters open under a shelf taller than a phone.
    if (bookId) {
      picker.current?.scrollIntoView?.({
        block: "nearest",
        behavior: "smooth",
      });
    }
  }, [bookId, chapter]);
  useEffect(() => {
    if (guess) {
      outcome.current?.scrollIntoView?.({
        block: "nearest",
        behavior: "smooth",
      });
    }
  }, [!guess]);

  const current = loaded.value;
  if (!guess && (current.status === "missing" || current.status === "failed")) {
    return (
      <div className="sb-five-verses-notice" role="status">
        <p>
          {current.status === "missing"
            ? t("five-verses-missing", {
                defaultValue:
                  "This translation doesn't have today's verse. Pick another one above to keep playing.",
              })
            : t("five-verses-load-failed", {
                defaultValue: "Couldn't load the verse.",
              })}
        </p>
        {current.status === "failed" && (
          <Button onClick={() => attempt.value++}>
            {t("try-again", { defaultValue: "Try again" })}
          </Button>
        )}
      </div>
    );
  }
  if (current.status === "loading" || !books) {
    return (
      <SkeletonContainer
        className="sb-five-verses-verse"
        label={t("five-verses-loading", { defaultValue: "Loading the verse…" })}
      >
        <Skeleton shape="line" width="90%" />
        <Skeleton shape="line" width="75%" />
        <Skeleton shape="line" width="40%" />
      </SkeletonContainer>
    );
  }

  const pickBook = (picked: string) => {
    draft.value =
      chapterLengths(picked).length === 1
        ? withChapter(picked, 1)
        : { ...NOTHING_PICKED, bookId: picked };
  };
  const verseCount =
    bookId && chapter !== null ? chapterLengths(bookId)[chapter - 1]! : 0;
  const pickVerse = (picked: number) => {
    draft.value = { bookId, chapter, verse: picked };
  };
  const goBack = () => {
    draft.value =
      chapter !== null && chapterLengths(bookId!).length > 1
        ? { ...NOTHING_PICKED, bookId }
        : NOTHING_PICKED;
  };
  const lockIn = () => {
    if (bookId && chapter !== null && verse !== null) {
      fiveVerses.guess(props.date, { bookId, chapter, verse });
    }
  };
  const step: Step = STEPS[bookId === null ? 0 : chapter === null ? 1 : 2]!;

  return (
    <div className="sb-five-verses-round" ref={top}>
      <blockquote className="sb-five-verses-verse" dir="auto">
        {current.status === "ready" && current.text}
      </blockquote>
      <div className="sb-five-verses-question">
        <h3>
          {t("five-verses-question", { defaultValue: "Where does it live?" })}
        </h3>
        <span>
          {t("five-verses-worth", {
            count: worth,
            defaultValue: "Worth {{count}} points",
          })}
        </span>
      </div>
      <Bookshelf
        books={books}
        picked={bookId}
        onPick={pickBook}
        reveal={
          guess ? { answer: answer.bookId, guess: guess.bookId } : undefined
        }
      />
      <SectionKey />
      {guess ? (
        <div className="sb-five-verses-outcome" role="status" ref={outcome}>
          <p className="sb-five-verses-outcome-points">
            <strong>{props.points}</strong>{" "}
            {t("five-verses-of", {
              max: worth,
              defaultValue: "of {{max}}",
            })}
          </p>
          <strong className="sb-five-verses-outcome-reference" dir="auto">
            {bookName(answer.bookId)} {answer.chapter}:{answer.verse}
          </strong>
          <p>
            <Distance answer={answer} guess={guess} bookName={bookName} />
          </p>
          <BibleBar answer={answer} guess={guess} />
          <Button
            variant="primary"
            size="lg"
            shape="pill"
            onClick={props.onNext}
          >
            {props.isLast
              ? t("five-verses-see-score", { defaultValue: "See your score" })
              : t("five-verses-next", { defaultValue: "Next verse" })}
          </Button>
        </div>
      ) : (
        <>
          {bookId && (
            <div className="sb-five-verses-picker" ref={picker}>
              <div className="sb-five-verses-trail">
                <Button shape="pill" size="sm" onClick={goBack}>
                  {t("back", { defaultValue: "Back" })}
                </Button>
                <span dir="auto">
                  {bookName(bookId)}
                  {chapter !== null && ` ${chapter}:${verse}`}
                </span>
              </div>
              {chapter === null ? (
                <NumberTiles
                  key="chapters"
                  label={promptFor(t, "chapter")}
                  count={chapterLengths(bookId).length}
                  bookId={bookId}
                  picked={null}
                  onPick={(picked) => {
                    draft.value = withChapter(bookId, picked);
                  }}
                />
              ) : (
                <>
                  <NumberTiles
                    key="verses"
                    label={promptFor(t, "verse")}
                    count={verseCount}
                    bookId={bookId}
                    picked={verse}
                    onPick={pickVerse}
                  />
                  <div className="sb-five-verses-slider">
                    <Button
                      shape="pill"
                      aria-label={t("five-verses-previous-verse", {
                        defaultValue: "Previous verse",
                      })}
                      disabled={verse === 1}
                      onClick={() => pickVerse(verse! - 1)}
                    >
                      −
                    </Button>
                    <input
                      type="range"
                      aria-label={promptFor(t, "verse")}
                      min={1}
                      max={verseCount}
                      value={verse!}
                      onInput={(event) =>
                        pickVerse(Number(event.currentTarget.value))
                      }
                    />
                    <Button
                      shape="pill"
                      aria-label={t("five-verses-following-verse", {
                        defaultValue: "Following verse",
                      })}
                      disabled={verse === verseCount}
                      onClick={() => pickVerse(verse! + 1)}
                    >
                      +
                    </Button>
                  </div>
                </>
              )}
            </div>
          )}
          <div className="sb-five-verses-confirm">
            <Button
              variant="primary"
              size="lg"
              shape="pill"
              disabled={step !== "verse"}
              onClick={lockIn}
            >
              {step === "verse"
                ? t("five-verses-lock-in", {
                    guess: `${bookName(bookId!)} ${chapter}:${verse}`,
                    defaultValue: "Lock in {{guess}}",
                  })
                : promptFor(t, step)}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

function promptFor(t: Translate, step: Step): string {
  switch (step) {
    case "book":
      return t("five-verses-pick-book", {
        defaultValue: "Pull a book off the shelf",
      });
    case "chapter":
      return t("five-verses-pick-chapter", { defaultValue: "Pick a chapter" });
    case "verse":
      return t("five-verses-pick-verse", { defaultValue: "Pick a verse" });
  }
}

/** How far off the guess was, in words. */
function Distance(props: {
  answer: PuzzleVerse;
  guess: PuzzleVerse;
  bookName: (bookId: string) => string;
}) {
  const { answer, guess, bookName } = props;
  const { t } = useI18n();
  const miss = missOf(answer, guess);
  switch (miss.by) {
    case "nothing":
      return (
        <>
          {t("five-verses-exact", {
            defaultValue: "Dead on. That's the exact verse.",
          })}
        </>
      );
    case "verses":
      return (
        <>
          {t("five-verses-off-verses", {
            count: miss.count,
            defaultValue: "Right chapter, {{count}} verses off.",
          })}
        </>
      );
    case "chapters":
      return (
        <>
          {t("five-verses-off-chapters", {
            count: miss.count,
            defaultValue: "Right book, {{count}} chapters off.",
          })}
        </>
      );
    case "books":
      return (
        <>
          {t("five-verses-off-books", {
            count: miss.count,
            guess: bookName(guess.bookId),
            answer: bookName(answer.bookId),
            defaultValue: "{{guess}} is {{count}} books from {{answer}}.",
          })}
        </>
      );
  }
}
