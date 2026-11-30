import "./Commentary.css";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  Button,
  EmptyState,
  ExpandableText,
  IconButton,
  MaterialIcon,
  SearchBar,
  Skeleton,
  SkeletonContainer,
} from "seed-bible/components";
import { useI18n } from "seed-bible/i18n";
import type { Commentary, CommentaryBookChapter } from "seed-bible/managers";
import {
  chapterCacheKey,
  chapterNotes,
  commentaryCoverage,
  formatNoteReference,
  groupCommentaries,
  languageLabel,
  splitParagraphs,
  type CommentaryLocation,
  type CommentaryState,
} from "./commentaryState";

/**
 * How many lines a note shows before "Read more". The verse the pane was
 * opened on gets room for a typical note in full, but not for the longest
 * (Matthew Henry's run to several screens).
 */
const COLLAPSED_LINES = 4;
const TARGET_LINES = 12;

/** The book's name in the translation being read, so it matches the reader. */
function bookName(state: CommentaryState, bookId: string): string {
  const books =
    state.sourceReadingState.value?.translationBooks.value?.books ?? [];
  const book = books.find((entry) => entry.id === bookId);
  return book?.name ?? book?.commonName ?? bookId;
}

function formatLocation(
  state: CommentaryState,
  location: CommentaryLocation
): string {
  return `${bookName(state, location.bookId)} ${location.chapterNumber}`;
}

/** The link when it's http(s); the API's links end up in an `href`. */
function httpUrl(value: string | undefined): string | null {
  if (!value) {
    return null;
  }
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

/** How much of the Bible a commentary covers: "Whole Bible", "12 of 66 books"… */
function Coverage(props: { commentary: Commentary }) {
  const { t } = useI18n("commentaries-extension");
  const coverage = commentaryCoverage(props.commentary);
  switch (coverage.kind) {
    case "bible":
      return t("coverage-bible", { defaultValue: "Whole Bible" });
    case "new-testament":
      return t("coverage-new-testament", { defaultValue: "New Testament" });
    case "old-testament":
      return t("coverage-old-testament", { defaultValue: "Old Testament" });
    case "books":
      return t("coverage-books", {
        defaultValue: "{{count}} of 66 books",
        count: coverage.count,
      });
  }
}

/** The commentary being shown, from whichever response has its details. */
function currentCommentary(state: CommentaryState): Commentary | null {
  const id = state.commentaryId.value;
  const list = state.commentaries.value;
  if (list?.status === "loaded") {
    const match = list.commentaries.find((entry) => entry.id === id);
    if (match) {
      return match;
    }
  }
  const chapter = state.chapter.value;
  return chapter?.status === "loaded" ? chapter.chapter.commentary : null;
}

/**
 * Paragraphs kept as written, a blank line apart. `dir="auto"` rather than
 * the commentary's `textDirection`, which the API gets wrong for several
 * English commentaries (Tyndale and Matthew Henry are marked "rtl"), turning
 * their punctuation around.
 */
function Prose(props: { paragraphs: string[] }) {
  return (
    <div className="sb-commentary-prose" dir="auto">
      {props.paragraphs.join("\n\n")}
    </div>
  );
}

/** A note folded to a few lines, or to more for the verse it was opened on. */
function NoteText(props: { paragraphs: string[]; isTarget: boolean }) {
  const { t } = useI18n("commentaries-extension");
  return (
    <ExpandableText
      className="sb-commentary-prose"
      lines={props.isTarget ? TARGET_LINES : COLLAPSED_LINES}
      readMoreLabel={t("read-more", { defaultValue: "Read more" })}
      readLessLabel={t("read-less", { defaultValue: "Read less" })}
    >
      {props.paragraphs.join("\n\n")}
    </ExpandableText>
  );
}

/**
 * "Commentary" plus the chapter, or, while choosing one, a back arrow and the
 * picker's name: navigation lives in the pane header, as in Compare.
 */
export function CommentaryPaneTitle(props: { state: CommentaryState }) {
  const { state } = props;
  const { t } = useI18n("commentaries-extension");

  if (state.view.value === "picker") {
    return (
      <div className="sb-discover-title-row">
        <IconButton
          icon={<MaterialIcon className="rtl-mirror">arrow_back</MaterialIcon>}
          label={t("back", { defaultValue: "Back" })}
          onClick={() => {
            state.view.value = "notes";
          }}
        />
        <span className="sb-discover-title">
          {t("choose-commentary", { defaultValue: "Choose a commentary" })}
        </span>
      </div>
    );
  }

  const location = state.location.value;
  return (
    <div className="sb-commentary-title-row">
      <span className="sb-commentary-title">
        {t("commentary", { defaultValue: "Commentary" })}
      </span>
      {location && (
        <span className="sb-commentary-reference" dir="auto">
          {formatLocation(state, location)}
        </span>
      )}
    </div>
  );
}

/** The commentary being read, as a card that opens the picker. */
function SourceCard(props: { state: CommentaryState }) {
  const { state } = props;
  const { t } = useI18n("commentaries-extension");
  const commentary = currentCommentary(state);
  const name = commentary?.name ?? state.commentaryId.value;

  if (!name || !state.location.value) {
    return null;
  }

  return (
    <div className="sb-commentary-bar">
      <button
        type="button"
        className="sb-commentary-source"
        aria-label={t("change-commentary", {
          defaultValue: "Change commentary, currently {{commentary}}",
          commentary: name,
        })}
        onClick={() => {
          state.view.value = "picker";
        }}
      >
        <span className="sb-commentary-source-icon" aria-hidden="true">
          <MaterialIcon>menu_book</MaterialIcon>
        </span>
        <span className="sb-commentary-source-text">
          <span className="sb-commentary-source-name" dir="auto">
            {name}
          </span>
          {commentary && (
            <span className="sb-commentary-source-meta">
              <Coverage commentary={commentary} /> · {languageLabel(commentary)}
            </span>
          )}
        </span>
        <MaterialIcon
          className="sb-commentary-source-chevron"
          aria-hidden="true"
        >
          unfold_more
        </MaterialIcon>
      </button>
    </div>
  );
}

function RetryButton(props: { state: CommentaryState }) {
  const { t } = useI18n("commentaries-extension");
  return (
    <Button variant="secondary" icon="refresh" onClick={props.state.retry}>
      {t("retry", { defaultValue: "Retry" })}
    </Button>
  );
}

/** Placeholder notes in the shape of the real ones, while they load. */
function NotesSkeleton(props: { label: string }) {
  return (
    <SkeletonContainer className="sb-commentary-skeleton" label={props.label}>
      {[0, 1, 2].map((index) => (
        <div key={index} className="sb-commentary-skeleton-note">
          <Skeleton shape="line" width="3rem" />
          <Skeleton shape="line" width="100%" />
          <Skeleton shape="line" width="94%" />
          <Skeleton shape="line" width="70%" />
        </div>
      ))}
    </SkeletonContainer>
  );
}

function NoNotes(props: {
  state: CommentaryState;
  location: CommentaryLocation;
  name: string;
}) {
  const { state, location, name } = props;
  const { t } = useI18n("commentaries-extension");
  return (
    <EmptyState
      size="panel"
      icon="speaker_notes_off"
      title={t("no-notes-title", { defaultValue: "No notes for this chapter" })}
      action={
        <Button
          variant="primary"
          shape="pill"
          icon="swap_horiz"
          onClick={() => {
            state.view.value = "picker";
          }}
        >
          {t("choose-another", { defaultValue: "Choose another commentary" })}
        </Button>
      }
    >
      {t("no-notes-hint", {
        defaultValue: "{{commentary}} doesn't cover {{reference}}.",
        commentary: name,
        reference: formatLocation(state, location),
      })}
    </EmptyState>
  );
}

function ChapterNotes(props: {
  state: CommentaryState;
  chapter: CommentaryBookChapter;
  location: CommentaryLocation;
}) {
  const { state, chapter, location } = props;
  const { t } = useI18n("commentaries-extension");
  const containerRef = useRef<HTMLDivElement>(null);
  const targetVerse = state.targetNoteVerse.value;

  const { commentary } = chapter;
  const notes = useMemo(() => chapterNotes(chapter), [chapter]);
  const bookIntroduction = splitParagraphs(chapter.book.introduction);
  const chapterIntroduction = splitParagraphs(chapter.chapter.introduction);
  const website = httpUrl(commentary.website);
  const license = httpUrl(commentary.licenseUrl);

  useEffect(() => {
    if (targetVerse === null) {
      return;
    }
    containerRef.current
      ?.querySelector(`[data-verse="${targetVerse}"]`)
      ?.scrollIntoView?.({ block: "start" });
  }, [targetVerse]);

  if (notes.length === 0 && chapterIntroduction.length === 0) {
    return <NoNotes state={state} location={location} name={commentary.name} />;
  }

  return (
    <div className="sb-commentary-content" ref={containerRef}>
      {bookIntroduction.length > 0 && (
        <details className="sb-commentary-about">
          <summary>
            <MaterialIcon aria-hidden="true">info</MaterialIcon>
            <span className="sb-commentary-about-label">
              {t("book-introduction", {
                defaultValue: "About {{book}}",
                book: bookName(state, location.bookId),
              })}
            </span>
            <MaterialIcon
              className="sb-commentary-about-chevron"
              aria-hidden="true"
            >
              expand_more
            </MaterialIcon>
          </summary>
          <div className="sb-commentary-about-body">
            <Prose paragraphs={bookIntroduction} />
          </div>
        </details>
      )}

      {chapterIntroduction.length > 0 && (
        <section className="sb-commentary-section">
          <h3 className="sb-commentary-section-title">
            {t("chapter-introduction", { defaultValue: "Introduction" })}
          </h3>
          <NoteText paragraphs={chapterIntroduction} isTarget={false} />
        </section>
      )}

      {notes.length > 0 && (
        <section className="sb-commentary-section">
          <h3 className="sb-commentary-section-title">
            {t("notes", { defaultValue: "Notes" })}
          </h3>
          <ol className="sb-commentary-notes">
            {notes.map((note) => {
              const isTarget = note.verse === targetVerse;
              return (
                <li
                  key={note.verse}
                  data-verse={note.verse}
                  className={
                    "sb-commentary-note" +
                    (isTarget ? " sb-commentary-note--target" : "")
                  }
                >
                  <h4 className="sb-commentary-note-reference">
                    {formatNoteReference(location.chapterNumber, note)}
                  </h4>
                  <NoteText paragraphs={note.paragraphs} isTarget={isTarget} />
                </li>
              );
            })}
          </ol>
        </section>
      )}

      <footer className="sb-commentary-credit">
        <span dir="auto">{commentary.name}</span>
        {(website || license) && (
          <span className="sb-commentary-credit-links">
            {website && (
              <a href={website} target="_blank" rel="noopener noreferrer">
                {t("website", { defaultValue: "Website" })}
              </a>
            )}
            {license && (
              <a href={license} target="_blank" rel="noopener noreferrer">
                {t("license", { defaultValue: "License" })}
              </a>
            )}
          </span>
        )}
      </footer>
    </div>
  );
}

function NotesBody(props: { state: CommentaryState }) {
  const { state } = props;
  const { t } = useI18n("commentaries-extension");
  const location = state.location.value;
  const commentaryId = state.commentaryId.value;
  const list = state.commentaries.value;
  const chapter = state.chapter.value;

  if (!location) {
    return (
      <EmptyState size="panel" icon="menu_book">
        {t("no-chapter", {
          defaultValue: "Open a chapter to read its commentary.",
        })}
      </EmptyState>
    );
  }

  if (!commentaryId && list?.status === "error") {
    return (
      <EmptyState
        size="panel"
        icon="cloud_off"
        title={t("commentaries-load-failed", {
          defaultValue: "Could not load the list of commentaries.",
        })}
        action={<RetryButton state={state} />}
      />
    );
  }

  if (!commentaryId || !chapter || chapter.status === "loading") {
    return (
      <NotesSkeleton
        label={t("loading-commentary", { defaultValue: "Loading commentary" })}
      />
    );
  }

  if (chapter.status === "error") {
    return (
      <EmptyState
        size="panel"
        icon="cloud_off"
        title={t("commentary-load-failed", {
          defaultValue: "Could not load this commentary.",
        })}
        action={<RetryButton state={state} />}
      />
    );
  }

  if (chapter.status === "missing") {
    return (
      <NoNotes
        state={state}
        location={location}
        name={currentCommentary(state)?.name ?? commentaryId}
      />
    );
  }

  return (
    <ChapterNotes state={state} chapter={chapter.chapter} location={location} />
  );
}

/** Every commentary, searchable and grouped by language, to switch to. */
function CommentaryPicker(props: { state: CommentaryState }) {
  const { state } = props;
  const { t } = useI18n("commentaries-extension");
  const [query, setQuery] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const list = state.commentaries.value;
  const currentId = state.commentaryId.value;
  const readerLanguage =
    state.sourceReadingState.value?.translation.value?.language ?? null;

  const commentaries = list?.status === "loaded" ? list.commentaries : null;

  // Opens on the commentary being read, which can be far down the list.
  const listReady = commentaries !== null;
  useEffect(() => {
    if (!listReady) {
      return;
    }
    scrollRef.current
      ?.querySelector('[aria-current="true"]')
      ?.scrollIntoView?.({ block: "center" });
  }, [listReady]);
  const groups = useMemo(
    () =>
      commentaries
        ? groupCommentaries(commentaries, readerLanguage, query)
        : [],
    [commentaries, readerLanguage, query]
  );

  let body;
  if (list?.status === "error") {
    body = (
      <EmptyState
        size="panel"
        icon="cloud_off"
        title={t("commentaries-load-failed", {
          defaultValue: "Could not load the list of commentaries.",
        })}
        action={<RetryButton state={state} />}
      />
    );
  } else if (!commentaries) {
    body = (
      <NotesSkeleton
        label={t("loading-commentaries", {
          defaultValue: "Loading commentaries",
        })}
      />
    );
  } else if (groups.length === 0) {
    body = (
      <EmptyState size="panel" icon="search_off">
        {t("no-matching-commentaries", {
          defaultValue: "No commentaries match your search.",
        })}
      </EmptyState>
    );
  } else {
    body = groups.map((group) => (
      <section key={group.language} className="sb-commentary-section">
        <h3 className="sb-commentary-section-title">{group.label}</h3>
        <ul className="sb-commentary-options">
          {group.commentaries.map((commentary) => {
            const selected = commentary.id === currentId;
            return (
              <li key={commentary.id}>
                <button
                  type="button"
                  className={
                    "sb-commentary-option" +
                    (selected ? " sb-commentary-option--selected" : "")
                  }
                  aria-current={selected ? "true" : undefined}
                  onClick={() => state.selectCommentary(commentary.id)}
                >
                  <span className="sb-commentary-option-text">
                    <span className="sb-commentary-option-name" dir="auto">
                      {commentary.name}
                    </span>
                    <span className="sb-commentary-option-meta">
                      <Coverage commentary={commentary} />
                    </span>
                  </span>
                  {selected && (
                    <MaterialIcon
                      className="sb-commentary-option-check"
                      aria-hidden="true"
                    >
                      check
                    </MaterialIcon>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </section>
    ));
  }

  return (
    <div className="sb-commentary-pane">
      <div className="sb-commentary-bar">
        <SearchBar
          dir="auto"
          value={query}
          onInput={setQuery}
          placeholder={t("search-commentaries", {
            defaultValue: "Search commentaries",
          })}
        />
      </div>
      <div className="sb-commentary-scroll" ref={scrollRef}>
        {body}
      </div>
    </div>
  );
}

/** The pane body: the notes, or the list of commentaries to switch to. */
export function CommentaryPane(props: { state: CommentaryState }) {
  const { state } = props;

  if (state.view.value === "picker") {
    return <CommentaryPicker state={state} />;
  }

  const commentaryId = state.commentaryId.value;
  const location = state.location.value;
  return (
    <div className="sb-commentary-pane">
      <SourceCard state={state} />
      {/* Keyed so a new chapter or commentary starts at the top rather than
          wherever the last one was scrolled to. */}
      <div
        key={
          commentaryId && location
            ? chapterCacheKey(commentaryId, location)
            : "empty"
        }
        className="sb-commentary-scroll"
      >
        <NotesBody state={state} />
      </div>
    </div>
  );
}
