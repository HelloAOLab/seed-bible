import type { CSSProperties } from "preact";
import { useI18n } from "../../i18n";
import type { TranslationBook } from "../../managers/FreeUseBibleAPI";
import {
  BOOK_SPANS,
  chapterLengths,
  groupOf,
  placeInBible,
  SECTIONS,
  sectionOf,
  type SectionId,
} from "../../managers/fiveVerses/game";
import type { PuzzleVerse } from "../../managers/fiveVerses/puzzle";

const CANON = BOOK_SPANS.map(({ bookId }) => bookId);

const SHELVES = [
  { id: "law-history", from: "GEN" },
  { id: "wisdom-prophets", from: "JOB" },
  { id: "new-testament", from: "MAT" },
] as const;

/** The books a game can be about, in the order they stand on the shelf. */
export function shelfBooks(
  books: readonly TranslationBook[]
): TranslationBook[] {
  return books
    .filter((book) => CANON.includes(book.id))
    .sort((a, b) => CANON.indexOf(a.id) - CANON.indexOf(b.id));
}

/** The Bible as shelves of books, one of which can be pulled out. */
export function Bookshelf(props: {
  books: readonly TranslationBook[];
  picked: string | null;
  onPick: (bookId: string) => void;
  /** Once the guess is in: which book it was, and which was guessed. */
  reveal?: { answer: string; guess: string };
}) {
  const { reveal } = props;
  const { t } = useI18n();
  const labels = {
    "law-history": t("five-verses-shelf-law-history", {
      defaultValue: "Law and History",
    }),
    "wisdom-prophets": t("five-verses-shelf-wisdom-prophets", {
      defaultValue: "Wisdom and Prophets",
    }),
    "new-testament": t("new-testament", { defaultValue: "New Testament" }),
  };
  return (
    <div className="sb-five-verses-shelves">
      {SHELVES.map(({ id }) => {
        const books = props.books.filter(
          (book) => groupOf(SHELVES, book.id).id === id
        );
        return books.length === 0 ? null : (
          <div
            key={id}
            className="sb-five-verses-books"
            role="group"
            aria-label={labels[id]}
          >
            {books.map((book) => (
              <button
                key={book.id}
                type="button"
                className="sb-five-verses-book"
                data-section={sectionOf(book.id)}
                data-mark={
                  book.id === reveal?.answer
                    ? "answer"
                    : book.id === reveal?.guess
                      ? "guess"
                      : undefined
                }
                aria-pressed={!reveal && props.picked === book.id}
                disabled={!!reveal}
                style={
                  {
                    // Bigger books take more of the shelf.
                    "--sb-five-verses-book-length": Math.sqrt(
                      chapterLengths(book.id).reduce((sum, n) => sum + n, 0) /
                        2500
                    ).toFixed(2),
                  } as CSSProperties
                }
                onClick={() => props.onPick(book.id)}
              >
                <span className="sb-five-verses-book-name">{book.name}</span>
              </button>
            ))}
          </div>
        );
      })}
    </div>
  );
}

export function sectionNames(
  t: ReturnType<typeof useI18n>["t"]
): Record<SectionId, string> {
  return {
    law: t("five-verses-section-law", { defaultValue: "Law" }),
    history: t("five-verses-section-history", { defaultValue: "History" }),
    wisdom: t("five-verses-section-wisdom", { defaultValue: "Wisdom" }),
    "major-prophets": t("five-verses-section-major-prophets", {
      defaultValue: "Major Prophets",
    }),
    "minor-prophets": t("five-verses-section-minor-prophets", {
      defaultValue: "Minor Prophets",
    }),
    gospels: t("five-verses-section-gospels", { defaultValue: "Gospels" }),
    acts: t("five-verses-section-acts", { defaultValue: "Acts" }),
    "pauls-letters": t("five-verses-section-pauls-letters", {
      defaultValue: "Paul's Letters",
    }),
    "other-letters": t("five-verses-section-other-letters", {
      defaultValue: "Other Letters",
    }),
    revelation: t("five-verses-section-revelation", {
      defaultValue: "Revelation",
    }),
  };
}

/** What the shelf's colours stand for. */
export function SectionKey() {
  const { t } = useI18n();
  const labels = sectionNames(t);
  return (
    <div className="sb-five-verses-key">
      {SECTIONS.map(({ id }) => (
        <span key={id} data-section={id}>
          {labels[id]}
        </span>
      ))}
    </div>
  );
}

/** Tiles for the chapters of a book, or the verses of a chapter. */
export function NumberTiles(props: {
  label: string;
  /** Tiles run from 1 to here. */
  count: number;
  bookId: string;
  picked: number | null;
  onPick: (value: number) => void;
}) {
  return (
    <div
      className="sb-five-verses-numbers"
      role="group"
      aria-label={props.label}
      data-section={sectionOf(props.bookId)}
    >
      {Array.from({ length: props.count }, (_, index) => index + 1).map(
        (number) => (
          <button
            key={number}
            type="button"
            className="sb-five-verses-number"
            aria-pressed={props.picked === number}
            onClick={() => props.onPick(number)}
          >
            {number}
          </button>
        )
      )}
    </div>
  );
}

/**
 * The whole Bible as one bar, with the answer and the guess where they fall.
 * Decorative: the distance is written out beside it.
 */
export function BibleBar(props: { answer: PuzzleVerse; guess: PuzzleVerse }) {
  const { t } = useI18n();
  const at = (verse: PuzzleVerse) => ({
    insetInlineStart: `${placeInBible(verse) * 100}%`,
  });
  return (
    <div className="sb-five-verses-bar" aria-hidden="true">
      <div className="sb-five-verses-bar-track">
        {BOOK_SPANS.map(({ bookId, share }) => (
          <span
            key={bookId}
            data-section={sectionOf(bookId)}
            style={{ width: `${share * 100}%` }}
          />
        ))}
        <i data-mark="guess" style={at(props.guess)} />
        <i data-mark="answer" style={at(props.answer)} />
      </div>
      <div className="sb-five-verses-bar-key">
        <span data-mark="answer">
          {t("five-verses-answer", { defaultValue: "Answer" })}
        </span>
        <span data-mark="guess">
          {t("five-verses-your-guess", { defaultValue: "Your guess" })}
        </span>
      </div>
    </div>
  );
}
