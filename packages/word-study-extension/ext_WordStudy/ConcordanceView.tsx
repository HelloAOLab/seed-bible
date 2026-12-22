import { useSignal } from "@preact/signals";
import { useEffect, useMemo, useRef } from "preact/hooks";
import { Button, Skeleton, SkeletonContainer } from "seed-bible/components";
import { useI18n } from "seed-bible/i18n";
import type {
  BookId,
  VerseRef,
} from "@packages/seed-bible/seed-bible/managers/BibleDataManager";
import {
  CONCORDANCE_PAGE_SIZE,
  groupByBook,
  versesPerBook,
  type Concordance,
  type ConcordanceVerse,
  type GlossCount,
} from "./concordance";
import type { OccurrencesResult, WordStudyProvider } from "./provider";
import type { VersePreviews } from "./versePreviews";

/** How many of a word's translations show before "Show all". */
const GLOSSES_SHOWN = 8;

export interface ConcordanceViewProps {
  provider: WordStudyProvider;
  strongsId: string;
  previews: VersePreviews;
  onReferenceClick: (ref: VerseRef) => void;
}

/**
 * Every verse that uses a Strong's number, grouped by book, with how the word
 * is translated. Shows a page of verses at a time, so a word used thousands of
 * times doesn't render (or fetch previews for) every verse at once.
 */
export function ConcordanceView(props: ConcordanceViewProps) {
  const { provider, strongsId, previews, onReferenceClick } = props;
  const { t } = useI18n("word-study-extension");
  const result = useSignal<OccurrencesResult | null>(null);
  const attempt = useSignal(0);
  const attemptNumber = attempt.value;

  useEffect(() => {
    let isCurrent = true;
    result.value = null;
    provider
      .getOccurrences(strongsId)
      .catch(
        (error: unknown): OccurrencesResult => ({ status: "error", error })
      )
      .then((loaded) => {
        if (isCurrent) {
          result.value = loaded;
        }
      });
    return () => {
      isCurrent = false;
    };
  }, [provider, strongsId, attemptNumber]);

  const loaded = result.value;
  if (!loaded) {
    return (
      <SkeletonContainer
        label={t("loading-concordance", {
          defaultValue: "Loading the verses that use this word",
        })}
        className="sb-word-study-skeleton"
      >
        <Skeleton shape="line" width="40%" height="1.5rem" />
        <Skeleton shape="line" width="90%" />
        <Skeleton shape="line" width="80%" />
        <Skeleton shape="line" width="85%" />
      </SkeletonContainer>
    );
  }
  if (loaded.status === "unavailable") {
    return (
      <p className="sb-word-study-message">
        {t("concordance-unavailable", {
          defaultValue: "A list of verses isn't available for this word.",
        })}
      </p>
    );
  }
  if (loaded.status === "error") {
    return (
      <div className="sb-word-study-message" role="alert">
        <p>
          {t("concordance-load-failed", {
            defaultValue:
              "Couldn't load the verses that use this word. Check your connection and try again.",
          })}
        </p>
        <button
          type="button"
          className="sb-word-study-retry"
          onClick={() => {
            attempt.value = attemptNumber + 1;
          }}
        >
          {t("retry", { defaultValue: "Retry" })}
        </button>
      </div>
    );
  }

  return (
    <ConcordanceList
      concordance={loaded.concordance}
      previews={previews}
      onReferenceClick={onReferenceClick}
    />
  );
}

function ConcordanceList(props: {
  concordance: Concordance;
  previews: VersePreviews;
  onReferenceClick: (ref: VerseRef) => void;
}) {
  const { concordance, previews, onReferenceClick } = props;
  const { t } = useI18n("word-study-extension");
  const shown = useSignal(CONCORDANCE_PAGE_SIZE);
  const verseToFocus = useSignal<ConcordanceVerse | null>(null);
  const { verses } = concordance;
  const bookTotals = useMemo(() => versesPerBook(verses), [verses]);
  const groups = groupByBook(verses.slice(0, shown.value));
  const hasMore = verses.length > shown.value;

  useEffect(() => {
    void previews.loadBookNames();
  }, [previews]);

  const showMore = () => {
    const next = shown.value + CONCORDANCE_PAGE_SIZE;
    if (next >= verses.length) {
      // The button is about to go, which would drop keyboard focus back to
      // the top of the page.
      verseToFocus.value = verses[shown.value] ?? null;
    }
    shown.value = next;
  };

  return (
    <div className="sb-word-study-concordance">
      <p className="sb-word-study-concordance-summary">
        <span className="sb-word-study-concordance-count">
          <UsageCount count={concordance.count} />
        </span>
        <span className="sb-word-study-sense-meta">
          {concordance.strongsId}
        </span>
      </p>
      {concordance.glosses.length > 0 && (
        <GlossCounts glosses={concordance.glosses} />
      )}
      <p className="sb-word-study-preview-source">
        {t("preview-source", {
          defaultValue: "Verse text and numbers: Berean Standard Bible (BSB)",
        })}
      </p>
      {groups.map((group) => {
        const bookTotal = bookTotals.get(group.book) ?? 0;
        const bookName = previews.bookName(group.book);
        const canOpen = previews.hasBook(group.book);
        return (
          <section
            key={`${group.book}-${group.verses[0]!.chapter}-${group.verses[0]!.verse}`}
            className="sb-word-study-concordance-book"
          >
            <h4 className="sb-word-study-concordance-book-heading" dir="auto">
              <span>{bookName}</span>
              <span className="sb-word-study-concordance-book-count">
                {t("verse-count", {
                  count: bookTotal,
                  defaultValue:
                    bookTotal === 1 ? "{{count}} verse" : "{{count}} verses",
                })}
              </span>
            </h4>
            {!canOpen && (
              <p className="sb-word-study-book-missing">
                {t("book-not-in-translation", {
                  defaultValue:
                    "This book isn't in the translation you're reading.",
                })}
              </p>
            )}
            <ol className="sb-word-study-occurrences">
              {group.verses.map((verse) => (
                <OccurrenceRow
                  key={`${verse.book}-${verse.chapter}-${verse.verse}`}
                  verse={verse}
                  bookName={bookName}
                  canOpen={canOpen}
                  takesFocus={verse === verseToFocus.value}
                  previews={previews}
                  onReferenceClick={onReferenceClick}
                />
              ))}
            </ol>
          </section>
        );
      })}
      {hasMore && (
        <Button
          size="sm"
          className="sb-word-study-show-more"
          onClick={showMore}
        >
          {t("show-more-verses", { defaultValue: "Show more verses" })}
        </Button>
      )}
      <p className="sb-word-study-attribution">
        {t("interlinear-attribution", {
          defaultValue:
            "Interlinear data: Berean Standard Bible (public domain)",
        })}
      </p>
    </div>
  );
}

/** "word ×218, message ×30, …": how the BSB translates the word, most often first. */
function GlossCounts(props: { glosses: GlossCount[] }) {
  const { glosses } = props;
  const { t } = useI18n("word-study-extension");
  const showAll = useSignal(false);
  const visible = showAll.value ? glosses : glosses.slice(0, GLOSSES_SHOWN);
  const hidden = glosses.length - visible.length;
  const firstRevealed = useRef<HTMLLIElement>(null);

  // "Show all" goes once pressed, so focus moves to what it revealed.
  useEffect(() => {
    if (showAll.value) {
      firstRevealed.current?.focus();
    }
  }, [showAll.value]);

  return (
    <section className="sb-word-study-gloss-counts">
      <h4 className="sb-word-study-sense-group">
        {t("translated-as", { defaultValue: "Translated as" })}
      </h4>
      <ul className="sb-word-study-gloss-count-list">
        {visible.map(({ gloss, count }, index) => (
          <li
            key={gloss}
            ref={index === GLOSSES_SHOWN ? firstRevealed : undefined}
            tabIndex={index === GLOSSES_SHOWN ? -1 : undefined}
            className="sb-word-study-gloss-count"
          >
            {t("gloss-count", {
              defaultValue: "{{gloss}} ×{{times}}",
              gloss,
              times: count,
            })}
          </li>
        ))}
      </ul>
      {hidden > 0 && (
        <button
          type="button"
          className="sb-word-study-strongs-link"
          onClick={() => {
            showAll.value = true;
          }}
        >
          {t("show-all-glosses", {
            defaultValue: "Show all {{total}}",
            total: glosses.length,
          })}
        </button>
      )}
    </section>
  );
}

function OccurrenceRow(props: {
  verse: ConcordanceVerse;
  bookName: string;
  /** False when the reader's translation hasn't got the book to open. */
  canOpen: boolean;
  /** Moves keyboard focus to this row. */
  takesFocus: boolean;
  previews: VersePreviews;
  onReferenceClick: (ref: VerseRef) => void;
}) {
  const { verse, bookName, canOpen, takesFocus, previews, onReferenceClick } =
    props;
  // undefined while loading; null when the text couldn't be had.
  const text = useSignal<string | null | undefined>(undefined);
  const row = useRef<HTMLLIElement>(null);

  useEffect(() => {
    if (takesFocus) {
      row.current?.focus();
    }
  }, [takesFocus]);

  useEffect(() => {
    let isCurrent = true;
    text.value = undefined;
    void previews
      .getVerseText(verse.book, verse.chapter, verse.verse)
      .then((loaded) => {
        if (isCurrent) {
          text.value = loaded;
        }
      });
    return () => {
      isCurrent = false;
    };
  }, [previews, verse.book, verse.chapter, verse.verse]);

  const preview = text.value;
  const content = (
    <>
      <span className="sb-word-study-occurrence-heading">
        <span className="sb-word-study-occurrence-reference" dir="auto">
          {`${bookName} ${verse.chapter}:${verse.verse}`}
        </span>
        {verse.glosses.length > 0 && (
          <span className="sb-word-study-occurrence-gloss">
            {verse.glosses.join(", ")}
          </span>
        )}
      </span>
      {preview && (
        <span className="sb-word-study-occurrence-preview" dir="auto" lang="en">
          {preview}
        </span>
      )}
    </>
  );
  return (
    <li
      ref={row}
      tabIndex={takesFocus ? -1 : undefined}
      className="sb-word-study-occurrence"
    >
      {canOpen ? (
        <button
          type="button"
          className="sb-word-study-occurrence-content sb-word-study-occurrence-link"
          onClick={() =>
            onReferenceClick({
              book: verse.book as BookId,
              chapter: verse.chapter,
              verse: verse.verse,
            })
          }
        >
          {content}
        </button>
      ) : (
        <div className="sb-word-study-occurrence-content">{content}</div>
      )}
      {/* Outside the button: a skeleton is a block, which a button can't hold. */}
      {preview === undefined && <Skeleton shape="line" width="85%" />}
    </li>
  );
}

/** "Used once" or "Used 330 times". */
export function UsageCount(props: { count: number }) {
  const { count } = props;
  const { t } = useI18n("word-study-extension");
  return (
    <>
      {t("usage-count", {
        count,
        defaultValue: count === 1 ? "Used once" : "Used {{count}} times",
      })}
    </>
  );
}
