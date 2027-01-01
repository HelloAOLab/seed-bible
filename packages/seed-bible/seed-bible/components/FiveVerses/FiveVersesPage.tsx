import "../visuallyHidden.inline.css";
import "./FiveVerses.css";
import { useSignal } from "@preact/signals";
import { useEffect, useMemo, useRef } from "preact/hooks";
import { useI18n } from "../../i18n";
import type { TranslationBook } from "../../managers/FreeUseBibleAPI";
import {
  bonusIn,
  chapterLengths,
  emojiFor,
  formatGameDate,
  gameDateToday,
  isNewTestament,
  isPracticeGame,
  maxScore,
  missOf,
  newPracticeGame,
  pointsOf,
  puzzleFor,
  resolveGameDate,
  PART_POINTS,
  scoreOf,
  scoringOf,
  stepCost,
  type Scoring,
  type SectionId,
} from "../../managers/fiveVerses/game";
import {
  VERSES_PER_DAY,
  type PuzzleVerse,
} from "../../managers/fiveVerses/puzzle";
import {
  NOTHING_PICKED,
  parseChallenger,
  type GuessDraft,
} from "../../managers/fiveVerses/FiveVersesManager";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import type { TodayPassageTarget } from "../../managers/TodayManager";
import { prefersReducedMotion } from "../prefersReducedMotion";
import { Button } from "../Button/Button";
import { CloseButton } from "../CloseButton/CloseButton";
import { Confetti } from "../Confetti/Confetti";
import { FilterPills } from "../FilterPills/FilterPills";
import { MaterialIcon } from "../icons";
import { Popover } from "../Popover/Popover";
import { Skeleton, SkeletonContainer } from "../Skeleton/Skeleton";
import {
  BibleBar,
  Bookshelf,
  NumberTiles,
  SectionKey,
  shelfBooks,
} from "./ChoicePicker";
import { ChallengeBanner, FiveVersesResults } from "./FiveVersesResults";
import {
  FiveVersesSettingsButton,
  gameTranslationId,
  SharingNotice,
} from "./FiveVersesSettings";

export const FIVE_VERSES_PANE_ID = "five-verses-pane";

type Translate = ReturnType<typeof useI18n>["t"];

export function FiveVersesPaneTitle() {
  const { t } = useI18n();
  return (
    // The whole name doesn't fit a phone.
    <>{t("five-verses-tab", { defaultValue: "Chapter and Verse" })}</>
  );
}

export function FiveVersesPage(props: {
  state: SeedBibleState;
  /** The day asked for, straight from the address. */
  requestedDate: string;
  /** The score to beat, straight from the address, when opened from a link. */
  challenger: string | null;
  /** The day to go back to from a round of practice. */
  dayBeforePractice: string | null;
  onOpenPassage: (target: TodayPassageTarget) => void;
  onOpenDate: (date: string) => void;
  /** Closes the game as its close button does. */
  onDone: () => void;
}) {
  const { state } = props;
  const { fiveVerses, today } = state;
  const { t, language } = useI18n();
  const date = resolveGameDate(props.requestedDate, gameDateToday());
  const puzzle = useMemo(() => puzzleFor(date), [date]);
  const translationId = gameTranslationId(state);

  const game = fiveVerses.getGame(date);
  const finished = game.guesses.length;
  const isPractice = isPracticeGame(date);
  const day = isPractice ? (props.dayBeforePractice ?? gameDateToday()) : date;
  const userId = state.login.userId.value;
  const challenger = props.challenger
    ? parseChallenger(props.challenger, date)
    : null;
  const result = isPractice
    ? game.completedAtMs === undefined
      ? undefined
      : {
          points: pointsOf(game, date),
          completedAtMs: game.completedAtMs,
        }
    : fiveVerses.results.value[date];
  // Stays on a verse once it's finished, to show the answer, until Next.
  const reached = useSignal(finished);
  // Signing in part-way can swap in a game that hasn't got as far.
  const shown = Math.min(reached.value, finished);

  const books = useSignal<TranslationBook[] | null>(null);
  const retry = useSignal(0);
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
  }, [translationId, retry.value]);

  const bookName = (bookId: string) =>
    books.value?.find((book) => book.id === bookId)?.name ??
    today.bookNames.value.get(bookId) ??
    bookId;

  const isDone = shown >= VERSES_PER_DAY;
  // A day finished on another device has a result here but none of the guesses.
  const finishedElsewhere = !!result && finished < VERSES_PER_DAY;

  const isMobile = state.app.isMobile.value;
  const pane = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The next clue or score should be visible even after a very long grid.
    if (pane.current) pane.current.scrollTop = 0;
  }, [shown, finishedElsewhere]);

  return (
    <div className="sb-five-verses" ref={pane}>
      <div className="sb-five-verses-inner">
        {/* A phone has the name and the buttons below in the pane's title bar. */}
        {!isMobile && (
          <h2 className="sb-visually-hidden">
            <FiveVersesPaneTitle />
          </h2>
        )}
        <header className="sb-five-verses-header">
          <FilterPills
            aria-label={t("five-verses-mode", { defaultValue: "Which game" })}
            value={isPractice ? "practice" : "daily"}
            options={[
              {
                value: "daily",
                label: formatGameDate(day, language),
              },
              {
                value: "practice",
                label: t("five-verses-practice", { defaultValue: "Practice" }),
              },
            ]}
            onChange={(mode) => {
              if ((mode === "practice") === isPractice) return;
              props.onOpenDate(isPractice ? day : newPracticeGame());
            }}
          />
          {!isMobile && (
            <div className="sb-five-verses-controls">
              <FiveVersesSettingsButton state={state} />
              <CloseButton onClose={props.onDone} />
            </div>
          )}
        </header>
        {challenger &&
          !isPractice &&
          !(challenger.userId && challenger.userId === userId) && (
            <ChallengeBanner
              state={state}
              challenger={challenger}
              isPerfect={challenger.score === maxScore(scoringOf(date))}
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
            onDone={props.onDone}
          />
        ) : (
          <>
            {!isPractice && <SharingNotice state={state} />}
            <Progress
              points={pointsOf(game, date)}
              current={Math.min(shown, VERSES_PER_DAY - 1)}
            />
            <VerseRound
              // Each verse starts with nothing picked.
              key={shown}
              state={state}
              date={date}
              answer={puzzle[Math.min(shown, VERSES_PER_DAY - 1)]!}
              guess={game.guesses[shown]}
              points={pointsOf(game, date)[shown] ?? 0}
              books={books.value}
              attempt={retry.value}
              onRetry={() => retry.value++}
              bookName={bookName}
              translationId={translationId}
              isLast={shown >= VERSES_PER_DAY - 1}
              onOpenAnswer={() =>
                props.onOpenPassage({
                  ...puzzle[Math.min(shown, VERSES_PER_DAY - 1)]!,
                  translationId,
                })
              }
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

/** One segment per verse, and the points so far. */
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
            data-state={
              index < props.points.length
                ? "done"
                : index === props.current
                  ? "current"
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

const scrollTo = (block: ScrollLogicalPosition): ScrollIntoViewOptions => ({
  block,
  behavior: prefersReducedMotion() ? "auto" : "smooth",
});

function VerseRound(props: {
  state: SeedBibleState;
  date: string;
  answer: PuzzleVerse;
  /** The guess, once it's in; until then the verse is still to play. */
  guess: PuzzleVerse | undefined;
  points: number;
  books: TranslationBook[] | null;
  attempt: number;
  onRetry: () => void;
  bookName: (bookId: string) => string;
  translationId: string;
  isLast: boolean;
  onNext: () => void;
  /** Opens the answer in the reader, in its chapter. */
  onOpenAnswer: () => void;
}) {
  const { answer, guess, books, bookName, translationId } = props;
  const { fiveVerses } = props.state;
  const { t } = useI18n();
  const loaded = useSignal<VerseText>({ status: "loading" });
  const keyboard = useRef(false);
  const returnChapter = useRef<number | null>(null);
  const returnBook = useRef<string | null>(null);
  const scoring = scoringOf(props.date);
  const draft = fiveVerses.getDraft(props.date);
  const setDraft = (next: GuessDraft) => fiveVerses.setDraft(props.date, next);
  const order = props.state.settings.settings.value.bookOrientation;
  const top = useRef<HTMLDivElement>(null);
  const clue = useRef<HTMLDivElement>(null);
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
  }, [translationId, answer, props.attempt]);

  const { bookId, chapter, verse } = draft;
  const verseCount =
    bookId && chapter !== null ? chapterLengths(bookId)[chapter - 1]! : 0;
  // Where a chapter's verses open, with none picked: a match should always be
  // the player's own choice.
  const middleVerse = Math.ceil(verseCount / 2);
  const current = loaded.value;
  const ready = !!books && current.status !== "loading";
  useEffect(() => {
    if (!ready || guess) return;
    const root = top.current;
    if (!root) return;
    // The verse stays pinned over the top, so whatever is scrolled to stops
    // below it. Unpinned on a short screen.
    const pane = root.closest<HTMLElement>(".sb-five-verses");
    const pinned =
      clue.current && getComputedStyle(clue.current).position === "sticky"
        ? clue.current.offsetHeight
        : 0;
    if (pane) pane.style.scrollPaddingTop = `${pinned}px`;
    if (bookId && !books?.some((book) => book.id === bookId)) {
      // A partial translation may no longer offer the old selection.
      setDraft(NOTHING_PICKED);
      return;
    }
    if (bookId) {
      const panel = picker.current;
      if (!panel) return;
      // The previous tile is gone by the time this effect runs. Remember
      // keyboard activation explicitly, including when returning with Escape.
      const tiles = panel.querySelectorAll<HTMLButtonElement>(
        ".sb-five-verses-number"
      );
      const target =
        verse ?? returnChapter.current ?? (chapter === null ? 1 : middleVerse);
      returnChapter.current = null;
      const tile = tiles[target - 1];
      const byKeyboard = keyboard.current;
      // Only once it's used: this also runs when the shelf first appears, which
      // can be just after the key that opens a book.
      keyboard.current = false;
      if (byKeyboard) tile?.focus({ preventScroll: true });
      const screen = (pane?.clientHeight ?? 0) - pinned;
      if (panel.offsetHeight < screen) {
        panel.scrollIntoView?.(scrollTo("nearest"));
      } else if (chapter === null && !byKeyboard) {
        // Too tall to show whole, so from its top, under the shelf.
        panel.scrollIntoView?.(scrollTo("start"));
      } else {
        tile?.scrollIntoView?.(scrollTo(verse ? "nearest" : "center"));
      }
    } else if (returnBook.current) {
      const book = root.querySelector<HTMLButtonElement>(
        '[data-book="' + returnBook.current + '"]'
      );
      returnBook.current = null;
      book?.focus({ preventScroll: true });
      book?.scrollIntoView?.(scrollTo("nearest"));
    }
  }, [ready, bookId, chapter, !!guess]);
  useEffect(() => {
    if (!guess || !ready) return;
    const pane = top.current?.closest<HTMLElement>(".sb-five-verses");
    if (pane) pane.style.scrollPaddingTop = "";
    const panel = outcome.current;
    panel?.focus({ preventScroll: true });
    panel?.scrollIntoView?.(scrollTo("nearest"));
  }, [!!guess, ready]);

  if (
    !guess &&
    (current.status === "missing" ||
      current.status === "failed" ||
      books?.length === 0)
  ) {
    return (
      <div className="sb-five-verses-notice" role="status">
        <p>
          {current.status === "missing"
            ? t("five-verses-missing", {
                defaultValue:
                  "This translation doesn't have this verse. Pick another one in the game's settings to keep playing.",
              })
            : t("five-verses-load-failed", {
                defaultValue: "Couldn't load the verse.",
              })}
        </p>
        {current.status !== "missing" && (
          <Button onClick={props.onRetry}>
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
    if (guess) return;
    if (picked === bookId) {
      returnBook.current = picked;
      setDraft(NOTHING_PICKED);
      return;
    }
    setDraft(
      chapterLengths(picked).length === 1
        ? { bookId: picked, chapter: 1, verse: null }
        : { ...NOTHING_PICKED, bookId: picked }
    );
  };
  const pickVerse = (picked: number) => {
    setDraft({ bookId, chapter, verse: picked });
  };
  const goBack = () => {
    if (chapter !== null && chapterLengths(bookId!).length > 1) {
      returnChapter.current = chapter;
      setDraft({ ...NOTHING_PICKED, bookId });
    } else {
      returnBook.current = bookId;
      setDraft(NOTHING_PICKED);
    }
  };
  const lockIn = () => {
    if (!guess && bookId && chapter !== null && verse !== null) {
      fiveVerses.guess(props.date, { bookId, chapter, verse });
    }
  };
  const step = chapter === null ? "chapter" : "verse";
  const bonus = bonusIn([props.points], scoring);

  return (
    <div
      className="sb-five-verses-round"
      ref={top}
      onPointerDown={() => {
        keyboard.current = false;
      }}
      onKeyDown={(event) => {
        keyboard.current = true;
        if (
          event.key === "Escape" &&
          bookId &&
          !guess &&
          !event.defaultPrevented
        ) {
          event.stopPropagation();
          event.preventDefault();
          goBack();
        }
      }}
    >
      <div
        className="sb-five-verses-clue"
        data-pinned={guess ? undefined : ""}
        ref={clue}
      >
        <blockquote className="sb-five-verses-verse" dir="auto">
          {current.status === "ready" && current.text}
        </blockquote>
      </div>
      <div className="sb-five-verses-question">
        <h3>
          {guess
            ? t("five-verses-answer", { defaultValue: "Answer" })
            : t("five-verses-question", {
                defaultValue: "Which book is this verse from?",
              })}
        </h3>
        <ScoringHelp scoring={scoring} />
      </div>
      {!guess && fiveVerses.getGame(props.date).guesses.length === 0 && (
        <p className="sb-five-verses-hint">
          {t("five-verses-one-guess", {
            defaultValue:
              "One guess per verse. You can change it until you lock it in.",
          })}
        </p>
      )}
      <Bookshelf
        books={books}
        order={order}
        sizedByLength={fiveVerses.sizesBooksByLength.value}
        picked={bookId}
        onPick={pickBook}
        reveal={
          guess ? { answer: answer.bookId, guess: guess.bookId } : undefined
        }
      >
        {bookId && !guess && (
          <div className="sb-five-verses-picker" ref={picker}>
            <div className="sb-five-verses-trail">
              <strong dir="auto">
                {bookName(bookId)}
                {chapter !== null && ` ${chapter}`}
                {verse !== null && `:${verse}`}
              </strong>
              <span>{promptFor(t, step)}</span>
            </div>
            {chapter === null ? (
              <NumberTiles
                key="chapters"
                label={promptFor(t, "chapter")}
                count={chapterLengths(bookId).length}
                bookId={bookId}
                picked={null}
                onPick={(picked) => {
                  setDraft({ bookId, chapter: picked, verse: null });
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
                  start={middleVerse}
                  onPick={pickVerse}
                />
                <div className="sb-five-verses-slider">
                  <Button
                    shape="pill"
                    aria-label={t("five-verses-previous-verse", {
                      defaultValue: "Previous verse",
                    })}
                    disabled={verse === 1}
                    onClick={() => pickVerse(verse ? verse - 1 : middleVerse)}
                  >
                    −
                  </Button>
                  <input
                    type="range"
                    aria-label={promptFor(t, "verse")}
                    min={1}
                    max={verseCount}
                    value={verse ?? middleVerse}
                    data-empty={verse === null ? "" : undefined}
                    aria-valuetext={
                      verse === null ? promptFor(t, "verse") : undefined
                    }
                    onInput={(event) =>
                      pickVerse(Number(event.currentTarget.value))
                    }
                    // Pressing it right where it rests changes nothing, so no
                    // input event comes.
                    onClick={(event) =>
                      pickVerse(Number(event.currentTarget.value))
                    }
                  />
                  <Button
                    shape="pill"
                    aria-label={t("five-verses-following-verse", {
                      defaultValue: "Following verse",
                    })}
                    disabled={verse === verseCount}
                    onClick={() => pickVerse(verse ? verse + 1 : middleVerse)}
                  >
                    +
                  </Button>
                </div>
              </>
            )}
            <div className="sb-five-verses-confirm">
              <Button size="lg" shape="pill" onClick={goBack}>
                {t("back", { defaultValue: "Back" })}
              </Button>
              {step === "verse" && (
                <Button
                  variant="primary"
                  size="lg"
                  shape="pill"
                  disabled={verse === null}
                  onClick={lockIn}
                >
                  {verse === null
                    ? t("five-verses-lock-in-empty", {
                        defaultValue: "Lock in",
                      })
                    : t("five-verses-lock-in", {
                        guess: `${bookName(bookId!)} ${chapter}:${verse}`,
                        defaultValue: "Lock in {{guess}}",
                      })}
                </Button>
              )}
            </div>
          </div>
        )}
      </Bookshelf>
      <SectionKey order={order} />
      {guess && (
        <div
          className="sb-five-verses-outcome"
          role="status"
          ref={outcome}
          tabIndex={-1}
        >
          {bonus > 0 && <Confetti />}
          <p className="sb-five-verses-outcome-points">
            <strong>{props.points - bonus}</strong>{" "}
            {t("five-verses-of", {
              max: scoring.closeness,
              defaultValue: "of {{max}}",
            })}
          </p>
          <strong className="sb-five-verses-outcome-reference" dir="auto">
            {bookName(answer.bookId)} {answer.chapter}:{answer.verse}
          </strong>
          {bonus === 0 && (
            <p dir="auto">
              {t("five-verses-you-said", {
                guess: `${bookName(guess.bookId)} ${guess.chapter}:${guess.verse}`,
                defaultValue: "You said {{guess}}",
              })}
            </p>
          )}
          <p className={bonus ? "sb-five-verses-outcome-bonus" : undefined}>
            <span aria-hidden="true">{emojiFor(props.points, scoring)}</span>{" "}
            <Distance answer={answer} guess={guess} scoring={scoring} />
          </p>
          <BibleBar answer={answer} guess={guess} order={order} />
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
          <Button variant="ghost" shape="pill" onClick={props.onOpenAnswer}>
            {t("read-book-chapter-button", {
              bookName: bookName(answer.bookId),
              chapterNumber: answer.chapter,
              defaultValue: "Read {{bookName}} {{chapterNumber}}",
            })}
          </Button>
        </div>
      )}
    </div>
  );
}

interface ScoringStep {
  name: string;
  detail?: string;
  points: string;
}

/** For the rules that add up the parts of a guess. */
function scoringSteps(t: Translate, scoring: Scoring): ScoringStep[] {
  const hasFixedSteps = scoring.version === 3;
  const { testament, book, chapter, verse } = PART_POINTS;
  const upTo = (points: number) =>
    t("five-verses-score-up-to", { points, defaultValue: "up to {{points}}" });
  return [
    {
      name: t("five-verses-score-testament", {
        defaultValue: "The right testament",
      }),
      points: String(testament),
    },
    {
      name: t("five-verses-score-book-part", { defaultValue: "The book" }),
      detail: hasFixedSteps
        ? t("five-verses-score-book-step", {
            points: stepCost("book"),
            defaultValue: "{{points}} less for each book away",
          })
        : t("five-verses-score-book-closeness", {
            defaultValue: "By how close it is in the Bible",
          }),
      points: upTo(book),
    },
    {
      name: t("five-verses-score-chapter-part", {
        defaultValue: "The chapter",
      }),
      detail: hasFixedSteps
        ? t("five-verses-score-chapter-step", {
            points: stepCost("chapter"),
            defaultValue:
              "In the right book, {{points}} less for each chapter away",
          })
        : t("five-verses-score-chapter-closeness", {
            defaultValue: "In the right book, by how close it is",
          }),
      points: upTo(chapter),
    },
    {
      name: t("five-verses-score-verse-part", { defaultValue: "The verse" }),
      detail: hasFixedSteps
        ? t("five-verses-score-verse-step", {
            points: stepCost("verse"),
            defaultValue:
              "In the right chapter, {{points}} less for each verse away",
          })
        : t("five-verses-score-verse-closeness", {
            defaultValue: "In the right chapter, by how close it is",
          }),
      points: upTo(verse),
    },
    {
      name: t("five-verses-score-exact", { defaultValue: "The exact verse" }),
      detail: t("five-verses-score-exact-on-top", {
        defaultValue: "A bonus on top",
      }),
      points: `+${scoring.bonus}`,
    },
  ];
}

/** For the rules that go by the most a guess got right. */
function scoringRanges(t: Translate, scoring: Scoring): ScoringStep[] {
  const isFirst = scoring.version === 2;
  return [
    {
      name: t("five-verses-score-exact", { defaultValue: "The exact verse" }),
      detail: t("five-verses-score-exact-detail", {
        bonus: scoring.bonus,
        defaultValue: "With a {{bonus}}-point bonus",
      }),
      points: `${scoring.closeness} + ${scoring.bonus}`,
    },
    {
      name: t("five-verses-score-chapter", {
        defaultValue: "The right chapter",
      }),
      detail: t("five-verses-score-chapter-detail", {
        defaultValue: "More the nearer you are to the verse",
      }),
      points: isFirst ? "180–190" : "191–199",
    },
    {
      name: t("five-verses-score-book", { defaultValue: "The right book" }),
      detail: t("five-verses-score-book-detail", {
        defaultValue: "More the nearer you are to the chapter",
      }),
      points: isFirst ? "140–176" : "152–190",
    },
    {
      name: t("five-verses-score-section", {
        defaultValue: "The right section",
      }),
      detail: t("five-verses-score-section-detail", {
        defaultValue: "Another book of the same color",
      }),
      points: isFirst ? "80" : "105–138",
    },
    {
      name: t("five-verses-score-testament", {
        defaultValue: "The right testament",
      }),
      detail: isFirst
        ? undefined
        : t("five-verses-score-testament-detail", {
            defaultValue: "More the nearer you are to the book",
          }),
      points: isFirst ? "30" : "36–78",
    },
    {
      name: t("five-verses-score-wrong-testament", {
        defaultValue: "The wrong testament",
      }),
      points: "0",
    },
  ];
}

/** Opens over the shelves, so neither it nor they move. */
function ScoringHelp(props: { scoring: Scoring }) {
  const { t, isRtl } = useI18n();
  const open = useSignal(false);
  const button = useRef<HTMLButtonElement>(null);
  const label = t("five-verses-scoring", { defaultValue: "How scoring works" });
  const { closeness } = props.scoring;
  const steps =
    props.scoring.version === 2 || props.scoring.version === 5
      ? scoringRanges(t, props.scoring)
      : scoringSteps(t, props.scoring);
  return (
    <>
      <button
        ref={button}
        type="button"
        className="sb-five-verses-scoring"
        aria-haspopup="dialog"
        aria-expanded={open.value}
        onClick={() => (open.value = !open.value)}
      >
        <MaterialIcon aria-hidden="true">help</MaterialIcon>
        {label}
      </button>
      <Popover
        open={open.value}
        onClose={() => (open.value = false)}
        anchorRef={button}
        returnFocusRef={button}
        className="sb-five-verses-scoring-guide"
        role="dialog"
        aria-label={label}
        dir={isRtl ? "rtl" : "ltr"}
      >
        <p>
          {t("five-verses-score-closer", {
            max: closeness,
            defaultValue:
              "The closer your guess, the more you score, up to {{max}} points a verse.",
          })}
        </p>
        <ul>
          {steps.map(({ name, detail, points }) => (
            <li key={name}>
              <span>
                <strong>{name}</strong>
                {detail && <small>{detail}</small>}
              </span>
              <span className="sb-five-verses-scoring-points" dir="ltr">
                {points}
              </span>
            </li>
          ))}
        </ul>
      </Popover>
    </>
  );
}

function promptFor(t: Translate, step: "chapter" | "verse"): string {
  return step === "chapter"
    ? t("five-verses-pick-chapter", { defaultValue: "Pick a chapter" })
    : t("five-verses-pick-verse", { defaultValue: "Pick a verse" });
}

/** How far off the guess was, in words: what was right, then what wasn't. */
function Distance(props: {
  answer: PuzzleVerse;
  guess: PuzzleVerse;
  scoring: Scoring;
}) {
  const { t } = useI18n();
  const { closeness, bonus } = props.scoring;
  const miss = missOf(props.answer, props.guess);
  switch (miss.by) {
    case "nothing":
      return (
        <>
          {t("five-verses-exact", {
            points: closeness,
            bonus,
            defaultValue: "Exact match! {{points}} + {{bonus}} bonus",
          })}
        </>
      );
    case "verses":
      return (
        <>
          {t("five-verses-off-verses", {
            count: miss.count,
            defaultValue: "Right chapter! {{count}} verses away.",
          })}
        </>
      );
    case "chapters":
      return (
        <>
          {t("five-verses-off-chapters", {
            count: miss.count,
            defaultValue: "Right book! {{count}} chapters away.",
          })}
        </>
      );
    case "books":
      if (!miss.sameTestament) {
        return (
          <>
            {isNewTestament(props.answer.bookId)
              ? t("five-verses-in-new-testament", {
                  defaultValue: "This one's in the New Testament.",
                })
              : t("five-verses-in-old-testament", {
                  defaultValue: "This one's in the Old Testament.",
                })}
          </>
        );
      }
      return (
        <>
          {miss.section
            ? sharedSection(t, miss.section)
            : t("five-verses-same-testament", {
                defaultValue: "Right testament.",
              })}{" "}
          {t("five-verses-books-away", {
            count: miss.count,
            defaultValue: "{{count}} books away.",
          })}
        </>
      );
  }
}

/** Says that both books are in a section. No two are in Acts or Revelation. */
function sharedSection(t: Translate, section: SectionId): string | null {
  switch (section) {
    case "law":
      return t("five-verses-both-law", {
        defaultValue: "Both are in the Law!",
      });
    case "history":
      return t("five-verses-both-history", {
        defaultValue: "Both are books of History!",
      });
    case "wisdom":
      return t("five-verses-both-wisdom", {
        defaultValue: "Both are books of Wisdom!",
      });
    case "major-prophets":
      return t("five-verses-both-major-prophets", {
        defaultValue: "Both are Major Prophets!",
      });
    case "minor-prophets":
      return t("five-verses-both-minor-prophets", {
        defaultValue: "Both are Minor Prophets!",
      });
    case "gospels":
      return t("five-verses-both-gospels", {
        defaultValue: "Both are Gospels!",
      });
    case "pauls-letters":
      return t("five-verses-both-pauls-letters", {
        defaultValue: "Both are Paul's letters!",
      });
    case "other-letters":
      return t("five-verses-both-other-letters", {
        defaultValue: "Both are among the Other Letters!",
      });
    default:
      return null;
  }
}
