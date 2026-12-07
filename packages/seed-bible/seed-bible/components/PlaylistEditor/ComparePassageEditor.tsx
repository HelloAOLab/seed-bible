import "./PlaylistEditor.css";
import "../PlaylistStepPage/PlaylistStepPage.css";
import "../PlaylistCompareStep/PlaylistCompareStep.css";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { useI18n } from "../../i18n/I18nManager";
import { extractContentText } from "../../managers/ChapterText";
import type { TranslationBookChapter } from "../../managers/FreeUseBibleAPI";
import { passageVerses, type VerseRef } from "../../managers/PlaylistManager";
import { MaterialIcon } from "../icons";
import { IconButton } from "../IconButton/IconButton";
import { LoadingStatus } from "../LoadingStatus/LoadingStatus";
import type { ScriptureChapterLoader } from "../PlaylistItemInlinePreview/PlaylistItemInlinePreview";
import { passageLabel } from "../playlistItemLabel";
import { Button } from "../Button/Button";

/*
 * The parts of a compare step's editor that the Compare page shares: each
 * passage under its reference (which opens the book selector), tapping a
 * first and last verse to choose the passage's verses, and the bar asking
 * for the last one.
 */

/** How many verses either side of a passage show, faded, to extend it into. */
const CONTEXT_VERSES = 2;
/** How many more each "Earlier verses" or "Later verses" shows. */
const MORE_VERSES = 5;

/**
 * A key for each passage that stays with it as others are added or taken
 * out: its reference, numbered when the same one appears more than once.
 * Keying by position instead would hand a removed passage's "earlier/later
 * verses" to the one that moves into its place.
 */
export function keysByReference(passages: readonly VerseRef[]): string[] {
  const seen = new Map<string, number>();
  return passages.map((ref) => {
    const base = [
      ref.bookId,
      ref.chapter,
      ref.verse ?? "",
      ref.endVerse ?? "",
      ref.endChapter ?? "",
      ref.toEndOfChapter ? "end" : "",
    ].join("-");
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return `${base}#${count}`;
  });
}

/** The first verse tapped in one of the passages, until the last is. */
export interface ComparePassagePick {
  /** Which passage, by its index. */
  index: number;
  verse: number;
  /** The tapped verse as a reference, e.g. "John 3:16". */
  reference: string;
}

/**
 * Tapping verses to choose a passage's verses: the first tap starts the
 * passage, the second (in the same passage) ends it, and `onChange` gets the
 * passage those two make.
 */
export function useComparePassagePick(options: {
  passages: readonly VerseRef[];
  resolveBookName: (bookId: string) => string;
  onChange: (index: number, ref: VerseRef) => void;
}) {
  const { passages, resolveBookName, onChange } = options;
  const [pick, setPick] = useState<{ index: number; verse: number } | null>(
    null
  );

  const choose = (index: number, from: number, to: number) => {
    const ref = passages[index];
    setPick(null);
    if (!ref) {
      return;
    }
    const start = Math.min(from, to);
    const end = Math.max(from, to);
    onChange(index, {
      bookId: ref.bookId,
      chapter: ref.chapter,
      verse: start,
      ...(end > start ? { endVerse: end } : {}),
    });
  };

  const current = pick ? passages[pick.index] : undefined;
  const picking: ComparePassagePick | null =
    pick && current
      ? {
          ...pick,
          reference: passageLabel(
            {
              bookId: current.bookId,
              chapter: current.chapter,
              verse: pick.verse,
            },
            resolveBookName
          ),
        }
      : null;

  return {
    picking,
    /** The verse first tapped in passage `index`, or null. */
    firstPicked: (index: number) => (pick?.index === index ? pick.verse : null),
    tapVerse: (index: number, verse: number) => {
      if (pick?.index === index) {
        choose(index, pick.verse, verse);
      } else {
        setPick({ index, verse });
      }
    },
    cancel: () => setPick(null),
    /** Makes the passage being picked just its first tapped verse. */
    justThis: () => {
      if (pick) {
        choose(pick.index, pick.verse, pick.verse);
      }
    },
  };
}

/**
 * One passage: its reference, which opens the book selector for a new
 * chapter, over its verses, which choose the verses it covers.
 */
export function ComparePassageColumn(props: {
  passage: VerseRef;
  translationId: string | undefined;
  loadChapter: ScriptureChapterLoader;
  resolveBookName: (bookId: string) => string;
  /** The verse first tapped here, until the last is. */
  firstPicked: number | null;
  onVerse: (verse: number) => void;
  onChangeChapter: () => void;
  /** Shows a button that removes the passage, when given. */
  onRemove?: () => void;
}) {
  const { passage, resolveBookName, onRemove } = props;
  const { t } = useI18n();
  const label = passageLabel(passage, resolveBookName);
  return (
    <section className="sb-playlist-compare-column">
      <h3
        className="sb-playlist-compare-passage sb-pe-compare-heading"
        dir="auto"
      >
        <button
          type="button"
          className="sb-pe-compare-reference"
          aria-label={t("playlist-editor-compare-change-chapter", {
            passage: label,
            defaultValue: "{{passage}}: choose a different chapter",
          })}
          onClick={props.onChangeChapter}
        >
          {label}
          <MaterialIcon className="sb-pe-compare-reference-icon">
            expand_more
          </MaterialIcon>
        </button>
        {onRemove ? (
          <IconButton
            icon="close"
            size="sm"
            className="sb-pe-compare-remove"
            label={t("playlist-editor-compare-remove", {
              passage: label,
              defaultValue: "Remove {{passage}}",
            })}
            onClick={onRemove}
          />
        ) : null}
      </h3>
      <PassageVerses
        // A new chapter starts with the usual few verses around it.
        key={`${passage.bookId}-${passage.chapter}`}
        passage={passage}
        translationId={props.translationId}
        loadChapter={props.loadChapter}
        firstPicked={props.firstPicked}
        onVerse={props.onVerse}
      />
    </section>
  );
}

/**
 * Asks for the last verse of the passage being picked. On one line where it
 * fits; where it doesn't (a long reference, a narrow phone), the instruction
 * centred over its two buttons, side by side.
 */
export function ComparePickBar(props: {
  reference: string;
  onCancel: () => void;
  onJustThis: () => void;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const [stacked, setStacked] = useState(false);

  // Whether it fits on one line can only be measured, by laying it out on one.
  useLayoutEffect(() => {
    const bar = ref.current;
    if (!bar || typeof ResizeObserver === "undefined") {
      return;
    }
    const measure = () => {
      bar.classList.remove(STACKED_PICKBAR);
      const overflows = bar.scrollWidth > bar.clientWidth;
      // Set here as well as by the render, which only writes it on a change.
      bar.classList.toggle(STACKED_PICKBAR, overflows);
      setStacked(overflows);
    };
    measure();
    // The dock, not the bar, whose own height changes with its layout.
    const observer = new ResizeObserver(measure);
    observer.observe(bar.parentElement ?? bar);
    return () => observer.disconnect();
  }, [props.reference]);

  return (
    <div
      ref={ref}
      className={`sb-pe sb-pe-pickbar sb-pe-compare-pickbar${
        stacked ? ` ${STACKED_PICKBAR}` : ""
      }`}
      role="status"
    >
      <span>
        {t("playlist-editor-compare-pick-last", {
          defaultValue: "Now tap the last verse",
        })}
      </span>
      <Button
        size="sm"
        shape="pill"
        className="sb-pe-pickbar-cancel"
        onClick={props.onCancel}
      >
        {t("cancel", { defaultValue: "Cancel" })}
      </Button>
      <Button
        variant="primary"
        size="sm"
        shape="pill"
        className="sb-pe-pickbar-apply"
        onClick={props.onJustThis}
      >
        {t("playlist-editor-compare-just", {
          reference: props.reference,
          defaultValue: "Just {{reference}}",
        })}
      </Button>
    </div>
  );
}

const STACKED_PICKBAR = "sb-pe-compare-pickbar--stacked";

/**
 * A passage's verses, with a few either side of it faded: tapping any of them
 * is how the passage is changed. A whole-chapter passage shows the chapter.
 */
function PassageVerses(props: {
  passage: VerseRef;
  translationId: string | undefined;
  loadChapter: ScriptureChapterLoader;
  firstPicked: number | null;
  onVerse: (verse: number) => void;
}) {
  const { passage, translationId, firstPicked, onVerse } = props;
  const { t } = useI18n();
  const [chapter, setChapter] = useState<
    TranslationBookChapter | "error" | null
  >(null);
  const [extra, setExtra] = useState({ before: 0, after: 0 });
  // The loader is a new function on every render; the chapter only needs
  // loading again when the passage moves to another one.
  const loadRef = useRef(props.loadChapter);
  loadRef.current = props.loadChapter;

  useEffect(() => {
    let cancelled = false;
    setChapter(null);
    loadRef
      .current(translationId, passage.bookId, passage.chapter)
      .then((loaded) => {
        if (!cancelled) setChapter(loaded);
      })
      .catch(() => {
        if (!cancelled) setChapter("error");
      });
    return () => {
      cancelled = true;
    };
  }, [translationId, passage.bookId, passage.chapter]);

  if (chapter === "error") {
    return (
      <p className="sb-pe-compare-status">
        {t("playlist-editor-passage-failed", {
          defaultValue: "This passage couldn't be loaded.",
        })}
      </p>
    );
  }
  if (!chapter) {
    return (
      <div className="sb-pe-compare-status">
        <LoadingStatus>
          {t("loading", { defaultValue: "Loading…" })}
        </LoadingStatus>
      </div>
    );
  }

  const verses = chapter.chapter.content.flatMap((entry) =>
    entry.type === "verse"
      ? [{ number: entry.number, text: extractContentText(entry.content) }]
      : []
  );
  const lastVerse = verses[verses.length - 1]?.number ?? 0;
  const span = passageVerses(passage, {
    bookId: chapter.book.id,
    chapter: chapter.chapter.number,
    numberOfVerses: chapter.numberOfVerses,
  }) ?? { start: 1, end: lastVerse };
  const from = Math.max(1, span.start - CONTEXT_VERSES - extra.before);
  const to = Math.min(lastVerse, span.end + CONTEXT_VERSES + extra.after);
  const shown = verses.filter((v) => v.number >= from && v.number <= to);

  return (
    <div className="sb-pe-compare-verses">
      {from > 1 ? (
        <button
          type="button"
          className="sb-pe sb-pe-compare-more"
          onClick={() =>
            setExtra({ ...extra, before: extra.before + MORE_VERSES })
          }
        >
          {t("playlist-editor-compare-earlier", {
            defaultValue: "Earlier verses",
          })}
        </button>
      ) : null}
      <p className="sb-pe-compare-text" dir="auto">
        {shown.map((verse) => {
          const inPassage =
            verse.number >= span.start && verse.number <= span.end;
          return (
            <span
              key={verse.number}
              role="button"
              tabIndex={0}
              aria-pressed={inPassage}
              className={`sb-pe-compare-verse${
                inPassage ? "" : " sb-pe-compare-verse--outside"
              }${verse.number === firstPicked ? " sb-pe-compare-verse--picked" : ""}`}
              onClick={() => onVerse(verse.number)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onVerse(verse.number);
                }
              }}
            >
              <sup className="sb-pe-compare-verse-number">{verse.number}</sup>
              {verse.text}{" "}
            </span>
          );
        })}
      </p>
      {to < lastVerse ? (
        <button
          type="button"
          className="sb-pe sb-pe-compare-more"
          onClick={() =>
            setExtra({ ...extra, after: extra.after + MORE_VERSES })
          }
        >
          {t("playlist-editor-compare-later", {
            defaultValue: "Later verses",
          })}
        </button>
      ) : null}
    </div>
  );
}
