import type { CSSProperties } from "preact";
import { useI18n } from "../../i18n";
import type { TranslationBook } from "../../managers/FreeUseBibleAPI";
import { BOOK_CHAPTER_VERSE_COUNTS } from "../../managers/bookChapterVerseCounts";

const CANON = Object.keys(BOOK_CHAPTER_VERSE_COUNTS);
const FIRST_NEW_TESTAMENT = CANON.indexOf("MAT");

/**
 * Where each group of books starts (Law, History, Wisdom, Prophets, Gospels
 * and Acts, Letters, Revelation), so a shelf shows them in bands of colour.
 */
const GROUP_STARTS = ["GEN", "JOS", "JOB", "ISA", "MAT", "ROM", "REV"].map(
  (id) => CANON.indexOf(id)
);

function groupOf(bookId: string): number {
  const index = CANON.indexOf(bookId);
  return GROUP_STARTS.filter((start) => start <= index).length - 1;
}

/** The books a game can be about: the ones every shelf has room for. */
export function shelfBooks(
  books: readonly TranslationBook[]
): TranslationBook[] {
  return books.filter((book) => CANON.includes(book.id));
}

interface ChoiceProps<T> {
  picked: T | null;
  onPick: (value: T) => void;
  /** Whether an earlier guess has ruled a choice out, by its position. */
  isRuledOut: (position: number) => boolean;
}

/** The Bible as two shelves of books, one of which can be pulled out. */
export function Bookshelf(
  props: ChoiceProps<string> & { books: readonly TranslationBook[] }
) {
  const { t } = useI18n();
  const shelves = [
    {
      label: t("old-testament", { defaultValue: "Old Testament" }),
      isNew: false,
    },
    {
      label: t("new-testament", { defaultValue: "New Testament" }),
      isNew: true,
    },
  ];
  return (
    <div className="sb-five-verses-shelves">
      {shelves.map(({ label, isNew }) => (
        <div
          key={label}
          className="sb-five-verses-shelf"
          role="group"
          aria-label={label}
        >
          <span className="sb-five-verses-shelf-label" aria-hidden="true">
            {label}
          </span>
          <div className="sb-five-verses-books">
            {props.books.map((book, position) =>
              CANON.indexOf(book.id) >= FIRST_NEW_TESTAMENT === isNew ? (
                <button
                  key={book.id}
                  type="button"
                  className="sb-five-verses-book"
                  data-group={groupOf(book.id)}
                  aria-pressed={props.picked === book.id}
                  disabled={props.isRuledOut(position)}
                  style={
                    {
                      "--sb-five-verses-book-size": Math.min(
                        book.numberOfChapters / 50,
                        1
                      ),
                    } as CSSProperties
                  }
                  onClick={() => props.onPick(book.id)}
                >
                  <span className="sb-five-verses-book-name">{book.name}</span>
                </button>
              ) : null
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

/** A grid of chapter or verse numbers. */
export function NumberGrid(
  props: ChoiceProps<number> & { numbers: readonly number[]; label: string }
) {
  return (
    <div
      className="sb-five-verses-numbers"
      role="group"
      aria-label={props.label}
    >
      {props.numbers.map((number, position) => (
        <button
          key={number}
          type="button"
          className="sb-five-verses-number"
          aria-pressed={props.picked === number}
          disabled={props.isRuledOut(position)}
          onClick={() => props.onPick(number)}
        >
          {number}
        </button>
      ))}
    </div>
  );
}
