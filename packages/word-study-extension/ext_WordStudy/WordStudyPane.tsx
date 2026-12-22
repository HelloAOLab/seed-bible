import "./WordStudy.css";
import { useSignal, type Signal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import {
  IconButton,
  MaterialIcon,
  Skeleton,
  SkeletonContainer,
} from "seed-bible/components";
import { useI18n } from "seed-bible/i18n";
import type { InterlinearWord } from "seed-bible/managers";
import type { VerseRef } from "@packages/seed-bible/seed-bible/managers/BibleDataManager";
import type { VerseWordsResult, WordStudyProvider } from "./provider";
import { StackedViewBody, StackedViewTitle } from "./StackedViews";
import { parseStrongsId } from "./strongs";
import type { VersePreviews } from "./versePreviews";
import type { StackNavigation } from "./viewStack";
import {
  formatStudiedReference,
  formatStudiedVerse,
  isRightToLeft,
  languageTag,
  sortWords,
  type StudiedVerse,
  type WordOrder,
  type WordStudyState,
} from "./wordStudyState";

/**
 * The pane header's title: "Word Study" and the reference, or the title of
 * the lexicon card or verse list open over it.
 */
export function WordStudyPaneTitle(props: { state: WordStudyState }) {
  const { state } = props;
  const { t } = useI18n("word-study-extension");
  const stack = state.stack.value;
  const openView = stack[stack.length - 1];

  if (openView) {
    return <StackedViewTitle view={openView} />;
  }

  const reference = formatStudiedReference(state.verses.value);
  return (
    <div className="sb-word-study-title-row">
      <span className="sb-word-study-title">
        {t("word-study", { defaultValue: "Word Study" })}
      </span>
      {reference && (
        <span className="sb-word-study-reference" dir="auto">
          {reference}
        </span>
      )}
    </div>
  );
}

/**
 * The back button, shown at the start of the pane header while a lexicon card
 * or verse list is open. Back steps through the views opened, then to the
 * pane's own content.
 */
export function WordStudyPaneLeading(props: { state: StackNavigation }) {
  const { state } = props;
  const { t } = useI18n("word-study-extension");

  if (state.stack.value.length === 0) {
    return null;
  }

  return (
    <IconButton
      icon={<MaterialIcon className="rtl-mirror">arrow_back</MaterialIcon>}
      label={t("back", { defaultValue: "Back" })}
      onClick={() => state.back()}
    />
  );
}

export interface WordStudyPaneProps {
  provider: WordStudyProvider;
  state: WordStudyState;
  /** Verse text for the list of verses that use a word. */
  previews: VersePreviews;
  /** Navigates the reader to a reference tapped in a definition or verse list. */
  onReferenceClick: (ref: VerseRef) => void;
}

/**
 * The pane body: the selected verses' original words, with the lexicon card
 * or verse list last opened on top of them.
 */
export function WordStudyPane(props: WordStudyPaneProps) {
  const { provider, state, previews, onReferenceClick } = props;
  const { t } = useI18n("word-study-extension");
  const hasOpenView = state.stack.value.length > 0;

  return (
    <div className="sb-word-study-pane">
      {/* Hidden rather than unmounted under a card, so Back returns to the
          same scroll position without reloading anything. */}
      <div className="sb-word-study-scroll" hidden={hasOpenView}>
        <WordOrderToggle order={state.order} />
        {state.verses.value.map((verse) => (
          <VerseWords
            key={`${verse.bookId}-${verse.chapter}-${verse.verse}`}
            provider={provider}
            verse={verse}
            order={state.order.value}
            onOpenEntry={(strongsId) => state.openLexicon(strongsId)}
          />
        ))}
        <p className="sb-word-study-attribution">
          {t("interlinear-attribution", {
            defaultValue:
              "Interlinear data: Berean Standard Bible (public domain)",
          })}
        </p>
      </div>
      <StackedViewBody
        provider={provider}
        views={state}
        previews={previews}
        onReferenceClick={onReferenceClick}
      />
    </div>
  );
}

/** Switches between the original language's word order and the English one. */
export function WordOrderToggle(props: { order: Signal<WordOrder> }) {
  const { t } = useI18n("word-study-extension");
  const current = props.order.value;

  const option = (order: WordOrder, label: string) => (
    <button
      type="button"
      className="sb-word-study-order-option"
      aria-pressed={current === order}
      onClick={() => {
        props.order.value = order;
      }}
    >
      {label}
    </button>
  );

  return (
    <div
      className="sb-word-study-order"
      role="group"
      aria-label={t("word-order", { defaultValue: "Word order" })}
    >
      {option(
        "original",
        t("original-order", { defaultValue: "Original order" })
      )}
      {option("english", t("english-order", { defaultValue: "English order" }))}
    </div>
  );
}

function VerseWords(props: {
  provider: WordStudyProvider;
  verse: StudiedVerse;
  order: WordOrder;
  onOpenEntry: (strongsId: string) => void;
}) {
  const { provider, verse, order, onOpenEntry } = props;
  const { t } = useI18n("word-study-extension");
  const result = useSignal<VerseWordsResult | null>(null);
  const attempt = useSignal(0);
  const attemptNumber = attempt.value;

  useEffect(() => {
    let isCurrent = true;
    result.value = null;
    provider
      .getVerseWords(verse.bookId, verse.chapter, verse.verse)
      .catch((error: unknown): VerseWordsResult => ({ status: "error", error }))
      .then((loaded) => {
        if (isCurrent) {
          result.value = loaded;
        }
      });
    return () => {
      isCurrent = false;
    };
  }, [provider, verse.bookId, verse.chapter, verse.verse, attemptNumber]);

  const loaded = result.value;
  let body;
  if (!loaded) {
    body = (
      <SkeletonContainer
        label={t("loading-words", {
          defaultValue: "Loading the original words",
        })}
        className="sb-word-study-skeleton"
      >
        <Skeleton shape="line" width="90%" />
        <Skeleton shape="line" width="75%" />
        <Skeleton shape="line" width="82%" />
      </SkeletonContainer>
    );
  } else if (loaded.status === "book-unavailable") {
    body = (
      <p className="sb-word-study-message">
        {t("book-unavailable", {
          defaultValue: "Word study isn't available for this book yet.",
        })}
      </p>
    );
  } else if (loaded.status === "verse-unavailable") {
    body = (
      <p className="sb-word-study-message">
        {t("verse-unavailable", {
          defaultValue: "Word study isn't available for this verse.",
        })}
      </p>
    );
  } else if (loaded.status === "error") {
    body = (
      <div className="sb-word-study-message" role="alert">
        <p>
          {t("words-load-failed", {
            defaultValue:
              "Couldn't load the original words. Check your connection and try again.",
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
  } else {
    body = (
      <ol className="sb-word-study-words">
        {sortWords(loaded.words, order).map((word) => (
          <WordRow key={word.pos} word={word} onOpenEntry={onOpenEntry} />
        ))}
      </ol>
    );
  }

  return (
    <section className="sb-word-study-verse">
      <h3 className="sb-word-study-verse-heading" dir="auto">
        {formatStudiedVerse(verse)}
      </h3>
      {body}
    </section>
  );
}

function WordRow(props: {
  word: InterlinearWord;
  onOpenEntry: (strongsId: string) => void;
}) {
  const { word, onOpenEntry } = props;
  const { t } = useI18n("word-study-extension");
  const strongs = word.strongs ? parseStrongsId(word.strongs) : null;

  const details = (
    <>
      <span
        className="sb-word-study-original"
        dir={isRightToLeft(word.language) ? "rtl" : "ltr"}
        lang={languageTag(word.language)}
      >
        {word.text}
      </span>
      <span className="sb-word-study-transliteration">
        {word.transliteration}
      </span>
      <span className="sb-word-study-gloss">{word.gloss ?? "—"}</span>
      {strongs && (
        <span className="sb-word-study-strongs">{strongs.fullId}</span>
      )}
    </>
  );

  return (
    <li className="sb-word-study-word">
      {strongs ? (
        <button
          type="button"
          className="sb-word-study-word-main sb-word-study-word-main--link"
          title={t("open-entry", {
            defaultValue: "Open the lexicon entry for {{word}}",
            word: word.text,
          })}
          onClick={() => onOpenEntry(strongs.fullId)}
        >
          {details}
        </button>
      ) : (
        <div
          className="sb-word-study-word-main"
          title={t("no-strongs", {
            defaultValue:
              "This word has no Strong's number, so it has no lexicon entry.",
          })}
        >
          {details}
        </div>
      )}
      {word.parsingFull && (
        <p className="sb-word-study-parsing-full">{word.parsingFull}</p>
      )}
    </li>
  );
}
