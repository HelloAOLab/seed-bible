import type { ComponentChildren } from "preact";
import { useEffect } from "preact/hooks";
import { useSignal } from "@preact/signals";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import {
  annotationVerseNumbers,
  answeredNote,
  type Annotation,
} from "../../managers/AnnotationsManager";
import type { StoredHighlight } from "../../managers/HighlightsManager";
import { translationShortName } from "../../managers/BibleDataManager";
import type { LoginManager } from "../../managers/LoginManager";
import type { TodayPassageTarget } from "../../managers/TodayManager";
import {
  annotationPlainText,
  highlightKey,
  type ContentFilter,
} from "../../managers/YourContentManager";
import { AnnotationPreview } from "../Discover/AnnotationsSection";
import { useReplyToLabel } from "../Discover/useReplyToLabel";
import { useI18n, type I18nHook } from "../../i18n";
import "./YourContentPane.css";

/*
 * The parts of the Your content screen that show content rather than manage
 * it: rows, search matching and section headers. A friend's profile page
 * lists their content with the same parts, without the edit and delete
 * menus, which only the owner gets.
 */

/** How many items each section shows before "See all" opens the full list. */
export const PREVIEW_LIMIT = 3;

/** "Genesis 1:1", "Genesis 1:1-3", or "Genesis 1" with no verses. */
export function formatReference(
  bookNames: Map<string, string>,
  bookId: string,
  chapterNumber: number,
  verses: number[]
): string {
  const book = bookNames.get(bookId) ?? bookId;
  const base = `${book} ${chapterNumber}`;
  if (verses.length === 0) {
    return base;
  }
  const first = verses[0];
  const last = verses[verses.length - 1];
  // A contiguous run reads as a range; anything gappier just names its ends.
  return first === last ? `${base}:${first}` : `${base}:${first}-${last}`;
}

/**
 * Expands a stored verse target into its numbers. Highlights and saves
 * record a target the same way — one verse, or an inclusive `[start, end]`.
 */
export function verseNumbersOf(
  verse: number | readonly [number, number] | undefined
): number[] {
  if (verse == null) {
    return [];
  }
  if (typeof verse === "number") {
    return [verse];
  }
  const [start, end] = verse;
  return Array.from({ length: end - start + 1 }, (_, i) => start + i);
}

/**
 * "Nov 02, 2025", or "Nov 02" in `short` form.
 *
 * The short form is for the places the design puts a date inside a chip or a
 * tile, where the year would wrap the line. Undated content gets an empty
 * string rather than "Invalid Date".
 */
export function formatDate(
  ms: number | null | undefined,
  language: string,
  form: "long" | "short" = "long"
): string {
  if (ms == null || !Number.isFinite(ms)) {
    return "";
  }
  return new Date(ms).toLocaleDateString(language, {
    month: "short",
    day: "2-digit",
    ...(form === "long" ? { year: "numeric" } : {}),
  });
}

/**
 * A translation's short name ("VDV" for "arb_vdv"), the way the reader's
 * header gets it: from the translation's book list, which this loads if no
 * tab has (a save made in another translation, say). The id stands in until
 * then, or if it won't load.
 */
export function useTranslationShortName(
  state: SeedBibleState,
  translationId: string
): string {
  const { bibleData } = state;
  const books = bibleData.translationBooks.value.get(translationId);

  useEffect(() => {
    if (!books) {
      void bibleData.getTranslationBooks(translationId).catch(() => {});
    }
  }, [bibleData, translationId, books]);

  return translationShortName(bibleData.translationBooks.value, translationId);
}

/**
 * The text of a verse, fetched on demand.
 *
 * Nothing stores the wording of a highlighted or annotated verse, only its
 * reference — so the quoted line in each card is read back from the
 * translation. Returns an empty string until it arrives (and if it never
 * does), which the cards render as just the reference.
 */
function useVerseText(
  state: SeedBibleState,
  translationId: string | undefined,
  bookId: string,
  chapterNumber: number,
  verse: number | undefined
): string {
  const text = useSignal("");

  useEffect(() => {
    let cancelled = false;
    if (verse == null) {
      text.value = "";
      return;
    }
    const translation = translationId ?? state.today.getDefaultTranslation();
    if (!translation) {
      return;
    }
    void state.today
      .getVerseText(translation, bookId, chapterNumber, verse)
      .then((value) => {
        if (!cancelled) {
          text.value = value ?? "";
        }
      })
      .catch(() => {
        // A verse that won't load just shows as its reference.
      });
    return () => {
      cancelled = true;
    };
  }, [translationId, bookId, chapterNumber, verse]);

  return text.value;
}

/* ---------------------------------------------------------------- search */

/**
 * The search box's test for one item: true when nothing is typed, or when
 * any of the item's fields contains what is. Case is ignored.
 */
export function contentMatcher(
  query: string
): (...fields: (string | null | undefined)[]) => boolean {
  const needle = query.trim().toLowerCase();
  return (...fields) =>
    needle.length === 0 ||
    fields.some((field) => field?.toLowerCase().includes(needle));
}

/**
 * What a reference is searchable by: the reference exactly as its own row
 * prints it, so anything you can read on screen you can type — "John",
 * "John 3" and "John 3:16" all reach a highlight of John 3:16. Plus the raw
 * book id, which is both what a row falls back to before book names have
 * loaded and what someone typing "JHN" means.
 *
 * Matching is substring, as everywhere in this box, so "Psalm 3" also
 * reaches Psalm 30. Narrowing that would mean parsing the query as a
 * reference rather than searching text.
 */
export function referenceFields(
  bookNames: Map<string, string>,
  bookId: string,
  chapterNumber: number,
  verses: number[]
): string[] {
  return [formatReference(bookNames, bookId, chapterNumber, verses), bookId];
}

/** The notes a search finds: by their words or their reference. */
export function searchAnnotations(
  annotations: readonly Annotation[],
  matches: ReturnType<typeof contentMatcher>,
  bookNames: Map<string, string>
): Annotation[] {
  return annotations.filter((a) =>
    matches(
      annotationPlainText(a),
      ...referenceFields(
        bookNames,
        a.bookId,
        a.chapterNumber,
        annotationVerseNumbers(a)
      )
    )
  );
}

/**
 * The highlights a search finds: by reference, or by the words they are of
 * once those have been read back. A range matches on any of its verses,
 * which is what the highlight covers even though its row quotes only the
 * first.
 */
export function searchHighlights(
  highlights: readonly StoredHighlight[],
  matches: ReturnType<typeof contentMatcher>,
  bookNames: Map<string, string>,
  verseText: ReadonlyMap<string, string>
): StoredHighlight[] {
  return highlights.filter((h) =>
    matches(
      ...referenceFields(
        bookNames,
        h.bookId,
        h.chapterNumber,
        verseNumbersOf(h.highlight.verse)
      ),
      verseText.get(highlightKey(h))
    )
  );
}

/** What each filter is called in the filter dropdown. */
export function contentFilterLabel(
  value: ContentFilter,
  t: I18nHook["t"]
): string {
  switch (value) {
    case "all":
      return t("all", { defaultValue: "All" });
    case "annotations":
      return t("annotations", { defaultValue: "Annotations" });
    case "highlights":
      return t("highlights", { defaultValue: "Highlights" });
    case "saves":
      return t("saves", { defaultValue: "Saves" });
    case "bookmarks":
      return t("bookmarks", { defaultValue: "Bookmarks" });
    case "playlists":
      return t("playlists", { defaultValue: "Playlists" });
    case "reading-plans":
      return t("reading-plans", { defaultValue: "Reading plans" });
    case "branding":
      return t("branding", { defaultValue: "Branding" });
    case "images":
      return t("images", { defaultValue: "Images" });
    case "extensions":
      return t("extensions", { defaultValue: "Extensions" });
  }
}

/**
 * How a section shows under the selected filter: "all" gives each section a
 * preview and a "See all" that narrows to it; a chosen section shows in full.
 */
export function contentSections(
  filter: ContentFilter,
  selectFilter: (filter: ContentFilter) => void
) {
  return {
    showing: (section: ContentFilter) => filter === "all" || filter === section,
    limit: (items: readonly unknown[]) =>
      filter === "all" ? Math.min(items.length, PREVIEW_LIMIT) : items.length,
    seeAll: (section: ContentFilter, items: readonly unknown[]) =>
      filter === "all" && items.length > PREVIEW_LIMIT
        ? () => selectFilter(section)
        : undefined,
  };
}

/* ------------------------------------------------------------------ rows */

export function SectionHeader(props: {
  title: string;
  /** Omitted when the section is already showing everything it has. */
  onSeeAll?: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="sb-content-section-head">
      <h3 className="sb-content-section-title">{props.title}</h3>
      {props.onSeeAll ? (
        <button
          type="button"
          className="sb-content-see-all"
          onClick={props.onSeeAll}
        >
          {t("see-all", { defaultValue: "See all" })}
        </button>
      ) : null}
    </div>
  );
}

/** The dot between a card's details, as on the sidebar's tab rows. */
export function MetaSeparator() {
  return (
    <span className="sb-content-meta-sep" aria-hidden="true">
      •
    </span>
  );
}

/** "Reply to {author}" on a reply's card, or just "Reply" when it answers the user's own note. */
function AnnotationReplyLabel(props: {
  replyToUserId: string | null | undefined;
  login: LoginManager;
}) {
  const label = useReplyToLabel(props.replyToUserId, props.login);
  return <span className="sb-content-annotation-reply-to">{label}</span>;
}

/**
 * A note: its date, the verse it's on, and what it says. Opening it goes to
 * the verse, or for a reply to the note it answers. `menu` is the owner's
 * edit and delete menu, left out for someone else's note.
 */
export function AnnotationCard(props: {
  state: SeedBibleState;
  annotation: Annotation;
  onOpenPassage: (target: TodayPassageTarget) => void;
  /** Opens a reply in Discover, under the note it answers. */
  onOpenThread: () => void;
  menu?: ComponentChildren;
}) {
  const { state, annotation } = props;
  const { language } = useI18n();
  const bookNames = state.today.bookNames.value;
  const verses = annotationVerseNumbers(annotation);
  const verseText = useVerseText(
    state,
    undefined,
    annotation.bookId,
    annotation.chapterNumber,
    verses[0]
  );
  const reference = formatReference(
    bookNames,
    annotation.bookId,
    annotation.chapterNumber,
    verses
  );

  const isReply = !!annotation.data.replyTo;
  const open = () => {
    if (isReply) {
      props.onOpenThread();
    } else {
      props.onOpenPassage({
        bookId: annotation.bookId,
        chapter: annotation.chapterNumber,
        verse: verses[0],
      });
    }
  };

  return (
    <div className="sb-content-annotation">
      <div className="sb-content-annotation-head">
        <span className="sb-content-annotation-meta">
          <span className="sb-content-date">
            {formatDate(annotation.data.createdAtMs, language)}
          </span>
          {isReply ? (
            <>
              <MetaSeparator />
              <AnnotationReplyLabel
                replyToUserId={answeredNote(annotation.data)?.userId}
                login={state.login}
              />
            </>
          ) : null}
        </span>
        {props.menu}
      </div>

      <button type="button" className="sb-content-quote" onClick={open}>
        {verseText ? (
          <span className="sb-content-quote-text">{verseText}</span>
        ) : null}
        <span className="sb-content-quote-ref">{reference}</span>
      </button>

      <div className="sb-content-annotation-body">
        <AnnotationPreview html={annotation.data.html} />
      </div>
    </div>
  );
}

/**
 * A highlight: the verse's words in the highlight's colour, its reference
 * and translation, opening the verse in that translation. `menu` is the
 * owner's delete menu, left out for someone else's highlight.
 */
export function HighlightRow(props: {
  state: SeedBibleState;
  stored: StoredHighlight;
  onOpenPassage: (target: TodayPassageTarget) => void;
  menu?: ComponentChildren;
}) {
  const { state, stored } = props;
  const bookNames = state.today.bookNames.value;
  const verses = verseNumbersOf(stored.highlight.verse);
  const translation = useTranslationShortName(state, stored.translationId);
  const verseText = useVerseText(
    state,
    stored.translationId,
    stored.bookId,
    stored.chapterNumber,
    verses[0]
  );

  // Same variable the reader paints highlights with, so a custom colour and a
  // theme's palette both come out right here.
  const color =
    stored.highlight.customColor ??
    `var(--sb-highlight-${stored.highlight.colorId}-color, var(--sb-primary-color))`;
  const reference = formatReference(
    bookNames,
    stored.bookId,
    stored.chapterNumber,
    verses
  );

  return (
    // The menu is a sibling of the quote, as on the annotation card above: a
    // <button> cannot nest inside another one.
    <div className="sb-content-highlight-row">
      <button
        type="button"
        className="sb-content-highlight"
        style={{ borderInlineStartColor: color }}
        onClick={() =>
          props.onOpenPassage({
            bookId: stored.bookId,
            chapter: stored.chapterNumber,
            verse: verses[0],
            translationId: stored.translationId,
          })
        }
      >
        {verseText ? (
          <span className="sb-content-highlight-text">{verseText}</span>
        ) : null}
        <span className="sb-content-highlight-meta">
          <span className="sb-content-highlight-ref">{reference}</span>
          <MetaSeparator />
          <span className="sb-content-highlight-translation">
            {translation}
          </span>
        </span>
      </button>
      {props.menu}
    </div>
  );
}
