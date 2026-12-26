import "./FiveVerses.css";
import { useSignal } from "@preact/signals";
import { useEffect, useMemo, useRef } from "preact/hooks";
import { useI18n } from "../../i18n";
import type { TranslationBook } from "../../managers/FreeUseBibleAPI";
import { firstChapterOf } from "../../managers/bookChapters";
import type { FiveVersesPassage } from "../../managers/fiveVerses/FiveVersesManager";
import {
  currentStep,
  finishedRounds,
  gameDateToday,
  isPracticeGame,
  marksOf,
  newPracticeGame,
  parseGameDate,
  puzzleFor,
  remainingRange,
  resolveGameDate,
  scoreOf,
  scoreOfMark,
  stepMark,
  STEPS,
  TRIES_PER_STEP,
  type Round,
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
import { Bookshelf, NumberGrid, shelfBooks } from "./ChoicePicker";
import { ChallengeBanner, FiveVersesResults } from "./FiveVersesResults";

export const FIVE_VERSES_PANE_ID = "five-verses-pane";

/** Offered first, ahead of every other translation in the API. */
const FEATURED_TRANSLATIONS = ["AAB", "BSB"];

const EMPTY_ROUND: Round = { book: [], chapter: [], verse: [] };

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
  const finished = finishedRounds(game, puzzle);
  const isPractice = isPracticeGame(date);
  const result = isPractice
    ? game.completedAtMs === undefined
      ? undefined
      : { marks: marksOf(game, puzzle), completedAtMs: game.completedAtMs }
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
              ownScore={result ? scoreOf(result.marks) : null}
            />
          )}
        {result && (isDone || finishedElsewhere) ? (
          <FiveVersesResults
            state={state}
            date={date}
            puzzle={puzzle}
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
              marks={marksOf(game, puzzle)}
              current={Math.min(shown, VERSES_PER_DAY - 1)}
            />
            <VerseRound
              // A new verse or translation starts its choices afresh.
              key={`${shown}:${translationId}`}
              state={state}
              date={date}
              answer={puzzle[Math.min(shown, VERSES_PER_DAY - 1)]!}
              round={game.rounds[shown] ?? EMPTY_ROUND}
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

/** One segment per verse, with the points of the ones already finished. */
function Progress(props: { marks: string[]; current: number }) {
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
            count: scoreOf(props.marks),
            defaultValue: "{{count}} points",
          })}
        </span>
      </span>
      <span className="sb-five-verses-progress-bar" aria-hidden="true">
        {Array.from({ length: VERSES_PER_DAY }, (_, index) => (
          <span
            key={index}
            data-state={
              index === props.current
                ? "current"
                : index < props.marks.length
                  ? "done"
                  : "ahead"
            }
          />
        ))}
      </span>
    </div>
  );
}

type PassageState =
  | { status: "loading" }
  | { status: "ready"; passage: FiveVersesPassage }
  | { status: "missing" }
  | { status: "failed" };

function VerseRound(props: {
  state: SeedBibleState;
  date: string;
  answer: PuzzleVerse;
  round: Round;
  books: TranslationBook[] | null;
  bookName: (bookId: string) => string;
  translationId: string;
  isLast: boolean;
  onNext: () => void;
}) {
  const { answer, round, books, bookName, translationId } = props;
  const { fiveVerses } = props.state;
  const { t } = useI18n();
  const loaded = useSignal<PassageState>({ status: "loading" });
  const attempt = useSignal(0);
  const picked = useSignal<string | number | null>(null);
  const top = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let isActive = true;
    loaded.value = { status: "loading" };
    fiveVerses.getPassage(translationId, answer).then(
      (passage) => {
        if (!isActive) return;
        loaded.value = passage
          ? { status: "ready", passage }
          : { status: "missing" };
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

  const step = currentStep(round, answer);
  // The next step starts at the top again: the shelf is taller than a phone.
  const isFirstRender = useRef(true);
  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    top.current?.scrollIntoView?.({ block: "nearest" });
  }, [step]);

  const current = loaded.value;
  if (current.status === "missing" || current.status === "failed") {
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

  const { passage } = current;
  const answerBook = books.find((book) => book.id === answer.bookId);
  const chapters = answerBook
    ? Array.from(
        { length: answerBook.numberOfChapters },
        (_, index) => firstChapterOf(answerBook) + index
      )
    : [];
  const choices: Record<Step, readonly (string | number)[]> = {
    book: books.map((book) => book.id),
    chapter: chapters,
    verse: passage.verseNumbers,
  };
  const pick = (value: string | number) => {
    picked.value = picked.peek() === value ? null : value;
  };
  const submit = () => {
    const value = picked.peek();
    if (value === null) return;
    picked.value = null;
    fiveVerses.guess(props.date, value);
  };

  const name = bookName(answer.bookId);
  const labelOf = (value: string | number) =>
    step === "book" ? bookName(String(value)) : String(value);

  const range = step
    ? remainingRange(
        round[step].map((guess) => choices[step].indexOf(guess)),
        choices[step].indexOf(step === "book" ? answer.bookId : answer[step])
      )
    : null;
  const isRuledOut = (position: number) =>
    !!range && (position <= range.after || position >= range.before);

  return (
    <div className="sb-five-verses-round" ref={top}>
      <blockquote className="sb-five-verses-verse" dir="auto">
        {passage.text}
      </blockquote>
      <p className="sb-five-verses-feedback" role="status">
        <Feedback
          answer={answer}
          round={round}
          step={step}
          bookName={bookName}
          choices={choices}
        />
      </p>
      {step ? (
        <>
          <div className="sb-five-verses-question">
            <h3>{questionFor(t, step, name, answer.chapter)}</h3>
            <TriesLeft used={round[step].length} />
          </div>
          {step === "book" ? (
            <Bookshelf
              books={books}
              picked={picked.value as string | null}
              onPick={pick}
              isRuledOut={isRuledOut}
            />
          ) : (
            <NumberGrid
              key={step}
              label={questionFor(t, step, name, answer.chapter)}
              numbers={choices[step] as number[]}
              picked={picked.value as number | null}
              onPick={pick}
              isRuledOut={isRuledOut}
            />
          )}
          <div className="sb-five-verses-confirm">
            <Button
              variant="primary"
              size="lg"
              shape="pill"
              disabled={picked.value === null}
              onClick={submit}
            >
              {picked.value === null
                ? promptFor(t, step)
                : t("five-verses-guess", {
                    guess: labelOf(picked.value),
                    defaultValue: "Guess {{guess}}",
                  })}
            </Button>
          </div>
        </>
      ) : (
        <div className="sb-five-verses-answer">
          <strong className="sb-five-verses-answer-reference" dir="auto">
            {name} {answer.chapter}:{answer.verse}
          </strong>
          <span>
            {t("five-verses-points", {
              count: scoreOfMark(
                STEPS.map((each) => stepMark(round, answer, each)).join("")
              ),
              defaultValue: "{{count}} points",
            })}
          </span>
          <Button
            variant="primary"
            size="lg"
            shape="pill"
            onClick={props.onNext}
          >
            {props.isLast
              ? t("five-verses-see-results", { defaultValue: "See results" })
              : t("five-verses-next", { defaultValue: "Next verse" })}
          </Button>
        </div>
      )}
    </div>
  );
}

function questionFor(
  t: Translate,
  step: Step,
  book: string,
  chapter: number
): string {
  switch (step) {
    case "book":
      return t("five-verses-which-book", { defaultValue: "Which book?" });
    case "chapter":
      return t("five-verses-which-chapter", {
        book,
        defaultValue: "Which chapter of {{book}}?",
      });
    case "verse":
      return t("five-verses-which-verse", {
        book,
        chapter,
        defaultValue: "Which verse of {{book}} {{chapter}}?",
      });
  }
}

/** What the confirm button says until something is picked. */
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

function TriesLeft(props: { used: number }) {
  const { t } = useI18n();
  const left = TRIES_PER_STEP - props.used;
  return (
    <span className="sb-five-verses-tries">
      {t("five-verses-tries-left", {
        count: left,
        defaultValue: "{{count}} tries left",
      })}
      <span aria-hidden="true">
        {Array.from({ length: TRIES_PER_STEP }, (_, index) => (
          <span key={index} data-left={index < left} />
        ))}
      </span>
    </span>
  );
}

/** What the last guess showed: earlier, later, found, or out of tries. */
function Feedback(props: {
  answer: PuzzleVerse;
  round: Round;
  step: Step | null;
  bookName: (bookId: string) => string;
  choices: Record<Step, readonly (string | number)[]>;
}) {
  const { answer, round, step, bookName, choices } = props;
  const { t } = useI18n();
  const label = (of: Step, value: string | number) =>
    of === "book" ? bookName(String(value)) : String(value);

  const lastWrong = step ? round[step].at(-1) : undefined;
  if (step && lastWrong !== undefined) {
    const target = step === "book" ? answer.bookId : answer[step];
    const isLater =
      choices[step].indexOf(target) > choices[step].indexOf(lastWrong);
    const guess = label(step, lastWrong);
    return (
      <>
        {isLater
          ? t("five-verses-later", {
              guess,
              defaultValue: "It comes after {{guess}}.",
            })
          : t("five-verses-earlier", {
              guess,
              defaultValue: "It comes before {{guess}}.",
            })}
      </>
    );
  }

  const settled = STEPS[(step ? STEPS.indexOf(step) : STEPS.length) - 1];
  if (!settled) return null;
  if (stepMark(round, answer, settled) !== 0) {
    return <>{t("five-verses-found", { defaultValue: "You found it!" })}</>;
  }
  switch (settled) {
    case "book":
      return (
        <>
          {t("five-verses-missed-book", {
            book: bookName(answer.bookId),
            defaultValue: "It's in {{book}}.",
          })}
        </>
      );
    case "chapter":
      return (
        <>
          {t("five-verses-missed-chapter", {
            chapter: answer.chapter,
            defaultValue: "It's in chapter {{chapter}}.",
          })}
        </>
      );
    case "verse":
      return (
        <>
          {t("five-verses-missed-verse", {
            verse: answer.verse,
            defaultValue: "It's verse {{verse}}.",
          })}
        </>
      );
  }
}
