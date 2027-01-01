import { Fragment, type ComponentChildren, type CSSProperties } from "preact";
import { useI18n } from "../../i18n";
import { BOOK_ORDERS } from "../../managers/bookOrders";
import type { TranslationBook } from "../../managers/FreeUseBibleAPI";
import {
  chapterLengths,
  SECTIONS,
  sectionOf,
  type SectionId,
} from "../../managers/fiveVerses/game";
import type { PuzzleVerse } from "../../managers/fiveVerses/puzzle";
import type {
  BookOrientation,
  SettingsManager,
} from "../../managers/SettingsManager";
import { FilterPills } from "../FilterPills/FilterPills";

const CANON = BOOK_ORDERS.traditional.flatMap(({ books }) => books);

/** Scripts whose letters stand upright in a vertical line, unlike Latin's. */
const UPRIGHT_SCRIPT =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/** The books a game can be about. */
export function shelfBooks(
  books: readonly TranslationBook[]
): TranslationBook[] {
  return books.filter((book) => CANON.includes(book.id));
}

/** Chooses the order the books stand in, for the game and the whole app. */
export function BookOrderPicker(props: { settings: SettingsManager }) {
  const { settings } = props;
  const { t } = useI18n();
  return (
    <FilterPills
      className="sb-five-verses-order"
      aria-label={t("book-order", { defaultValue: "Book order" })}
      value={settings.settings.value.bookOrientation}
      options={[
        {
          value: "traditional",
          label: t("contemporary", { defaultValue: "Contemporary" }),
        },
        { value: "tanakh", label: t("tanakh", { defaultValue: "Tanakh" }) },
      ]}
      onChange={settings.setBookOrientation}
    />
  );
}

/** The Bible as shelves of books, one of which can be pulled out. */
export function Bookshelf(props: {
  books: readonly TranslationBook[];
  order: BookOrientation;
  /** Longer books are bigger; otherwise they're all the same size. */
  sizedByLength: boolean;
  picked: string | null;
  /** Shown right under the shelf the picked book stands on. */
  children?: ComponentChildren;
  onPick: (bookId: string) => void;
  /** Once the guess is in: which book it was, and which was guessed. */
  reveal?: { answer: string; guess: string };
}) {
  const { reveal } = props;
  const { t } = useI18n();
  const sections = sectionNames(t);
  const labels = {
    "law-history": t("five-verses-shelf-law-history", {
      defaultValue: "Law and History",
    }),
    "wisdom-prophets": t("five-verses-shelf-wisdom-prophets", {
      defaultValue: "Wisdom and Prophets",
    }),
    "torah-prophets": t("five-verses-shelf-torah-prophets", {
      defaultValue: "Torah and Prophets",
    }),
    "twelve-writings": t("five-verses-shelf-twelve-writings", {
      defaultValue: "The Twelve and Writings",
    }),
    "new-testament": t("new-testament", { defaultValue: "New Testament" }),
  };
  return (
    <div
      className="sb-five-verses-shelves"
      data-sized-by-length={props.sizedByLength || undefined}
    >
      {BOOK_ORDERS[props.order].map(({ id, books: shelf }) => {
        const books = shelf.flatMap((bookId) =>
          props.books.filter((book) => book.id === bookId)
        );
        return books.length === 0 ? null : (
          <Fragment key={id}>
            <div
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
                  data-book={book.id}
                  title={
                    reveal
                      ? undefined
                      : `${book.name} · ${sections[sectionOf(book.id)]}`
                  }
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
                    props.sizedByLength
                      ? ({
                          // Its verses, as a share of about the longest book's.
                          "--sb-five-verses-book-length": (
                            chapterLengths(book.id).reduce(
                              (sum, n) => sum + n,
                              0
                            ) / 2500
                          ).toFixed(3),
                        } as CSSProperties)
                      : undefined
                  }
                  onClick={() => props.onPick(book.id)}
                >
                  <span
                    className="sb-five-verses-book-name"
                    data-upright={UPRIGHT_SCRIPT.test(book.name) || undefined}
                  >
                    {book.name}
                  </span>
                </button>
              ))}
            </div>
            {!reveal &&
              books.some((book) => book.id === props.picked) &&
              props.children}
          </Fragment>
        );
      })}
    </div>
  );
}

function sectionNames(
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
export function SectionKey(props: { order: BookOrientation }) {
  const { t } = useI18n();
  const labels = sectionNames(t);
  return (
    <div className="sb-five-verses-key">
      {SECTIONS.map(({ id }) => (
        <span key={id} data-section={id}>
          {labels[id]}
        </span>
      ))}
      {props.order === "tanakh" && (
        <p>
          {t("five-verses-key-tanakh", {
            defaultValue:
              "Scores go by the Contemporary order, so they match your friends'.",
          })}
        </p>
      )}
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
  /** Where Tab lands while nothing is picked. The first one if left out. */
  start?: number;
  onPick: (value: number) => void;
}) {
  return (
    <div
      className="sb-five-verses-numbers"
      role="group"
      aria-label={props.label}
      data-section={sectionOf(props.bookId)}
      onKeyDown={(event) => {
        if (event.altKey || event.metaKey || event.ctrlKey) return;
        const buttons = Array.from(
          event.currentTarget.querySelectorAll("button")
        );
        const index = buttons.indexOf(event.target as HTMLButtonElement);
        if (index < 0) return;
        // Use the actual layout so arrows follow the tiles at any zoom.
        const columns = buttons.findIndex(
          (button) => button.offsetTop > buttons[0]!.offsetTop
        );
        const row = columns < 0 ? buttons.length : columns;
        const forward =
          getComputedStyle(event.currentTarget).direction === "rtl" ? -1 : 1;
        let next = index;
        switch (event.key) {
          case "Home":
            next = 0;
            break;
          case "End":
            next = buttons.length - 1;
            break;
          case "ArrowRight":
            next += forward;
            break;
          case "ArrowLeft":
            next -= forward;
            break;
          case "ArrowDown":
            next += row;
            break;
          case "ArrowUp":
            next -= row;
            break;
          default:
            return;
        }
        event.preventDefault();
        event.stopPropagation();
        buttons[next]?.focus();
      }}
    >
      {Array.from({ length: props.count }, (_, index) => index + 1).map(
        (number) => (
          <button
            key={number}
            type="button"
            className="sb-five-verses-number"
            tabIndex={number === (props.picked ?? props.start ?? 1) ? 0 : -1}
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
export function BibleBar(props: {
  answer: PuzzleVerse;
  guess: PuzzleVerse;
  order: BookOrientation;
}) {
  const { t } = useI18n();
  const books = BOOK_ORDERS[props.order].flatMap((group) => group.books);
  const versesIn = (bookIds: readonly string[]) =>
    bookIds
      .flatMap((bookId) => chapterLengths(bookId))
      .reduce((total, verses) => total + verses, 0);
  const bibleLength = versesIn(books);
  const percent = (verses: number) => `${(verses / bibleLength) * 100}%`;
  const at = ({ bookId, chapter, verse }: PuzzleVerse) => ({
    insetInlineStart: percent(
      versesIn(books.slice(0, books.indexOf(bookId))) +
        chapterLengths(bookId)
          .slice(0, chapter - 1)
          .reduce((total, verses) => total + verses, 0) +
        verse -
        1
    ),
  });
  return (
    <div className="sb-five-verses-bar" aria-hidden="true">
      <div className="sb-five-verses-bar-track">
        {books.map((bookId) => (
          <span
            key={bookId}
            data-section={sectionOf(bookId)}
            style={{ width: percent(versesIn([bookId])) }}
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
