import "./ComparePage.css";
import type { ComponentChildren } from "preact";
import { useEffect } from "preact/hooks";
import { useSignal } from "@preact/signals";
import { useI18n } from "../../i18n";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import type {
  ChapterContent,
  Translation,
  TranslationBook,
  TranslationBookChapter,
} from "../../managers/FreeUseBibleAPI";
import {
  MAX_COMPARE_PASSAGES,
  formatCompareReference,
  type CompareLayout,
  type ComparePassage,
} from "../../managers/ComparePagePath";
import { expandCrossChapterItem } from "../../managers/PlaylistManager";
import type { VerseRef } from "../../managers/PlaylistManager";
import { parseSingleVerseReference } from "../../managers/parseVerseReference";
import { extractContentText } from "../../managers/ChapterText";
import { toShareableUrl } from "../../app/publicLinks";
import { passageChapter } from "../PlaylistCompareStep/passageChapter";
import { passageLabel } from "../playlistItemLabel";
import { Button } from "../Button/Button";
import { IconButton } from "../IconButton/IconButton";
import { TextInput } from "../TextField/TextField";
import { SearchableSelect } from "../SearchableSelect/SearchableSelect";
import { EmptyState } from "../EmptyState/EmptyState";
import { Skeleton, SkeletonContainer } from "../Skeleton/Skeleton";

/** The translation a passage without its own is shown in, before any tab loads. */
const FALLBACK_TRANSLATION_ID = "BSB";

/**
 * Most chapters one passage loads. A range like "Psalms 1-150" would
 * otherwise fetch the whole book; the rest is a click away in the reader.
 */
export const MAX_COMPARE_PASSAGE_CHAPTERS = 10;

/** Placeholder line widths, fixed so a re-render doesn't reshuffle them. */
const SKELETON_LINE_WIDTHS = ["100%", "96%", "88%", "100%", "64%"];

/** The pane header title for the Compare page (see `SeedBibleStateManager.tsx`). */
export function ComparePaneTitle() {
  const { t } = useI18n();
  return <>{t("compare-page-title-empty", { defaultValue: "Compare" })}</>;
}

/**
 * The Compare page, "/{lang}/compare/{references}": up to
 * {@link MAX_COMPARE_PASSAGES} passages side by side (or stacked), each in
 * its own translation. Everything it shows lives in the URL, so every change
 * here is a URL change and the address is always the page's share link.
 */
export function ComparePage(props: { state: SeedBibleState }) {
  const { state } = props;
  const { t } = useI18n();
  // The translation pickers offer every translation, not just the ones
  // opened this session.
  useEffect(() => {
    state.bibleData.getTranslationCatalog().catch((error) => {
      console.error("Failed to load the translation catalog.", error);
    });
  }, [state]);
  const page = state.app.comparePage.value;
  if (!page) {
    return null;
  }
  const { passages, layout } = page;
  const defaultTranslationId =
    state.app.selectedTab.value?.readingState.translationId.value ??
    FALLBACK_TRANSLATION_ID;

  const update = (
    next: readonly ComparePassage[],
    nextLayout: CompareLayout = layout
  ) => state.app.showComparePage(next, { layout: nextLayout, replace: true });

  const copyLink = async () => {
    const url = toShareableUrl(state.navigation.currentUrl.peek()).href;
    try {
      await navigator.clipboard.writeText(url);
    } catch (error) {
      // Also covers no clipboard at all (an insecure origin, some webviews).
      console.error("Failed to copy the compare link.", error);
      state.app.toast(
        t("compare-page-link-copy-failed", {
          defaultValue: "Couldn't copy the link",
        })
      );
      return;
    }
    state.app.toast(
      t("compare-page-link-copied", { defaultValue: "Link copied" })
    );
  };

  return (
    <div className="sb-compare-page" data-layout={layout}>
      <div className="sb-compare-page-toolbar">
        {passages.length > 0 ? (
          <div
            className="sb-compare-page-layout"
            role="group"
            aria-label={t("compare-page-layout", { defaultValue: "Layout" })}
          >
            <IconButton
              icon="view_column"
              label={t("compare-page-layout-columns", {
                defaultValue: "Side by side",
              })}
              pressed={layout === "columns"}
              onClick={() => update(passages, "columns")}
            />
            <IconButton
              icon="view_agenda"
              label={t("compare-page-layout-stacked", {
                defaultValue: "Stacked",
              })}
              pressed={layout === "stacked"}
              onClick={() => update(passages, "stacked")}
            />
          </div>
        ) : null}
        <div className="sb-compare-page-actions">
          {passages.length > 0 && passages.length < MAX_COMPARE_PASSAGES ? (
            <Button
              variant="secondary"
              size="sm"
              icon="add"
              // A copy of the last passage: comparing one passage across
              // translations is then a matter of picking the translation.
              onClick={() =>
                update([
                  ...passages,
                  {
                    ref: passages[passages.length - 1]!.ref,
                    translationId: null,
                  },
                ])
              }
            >
              {t("compare-page-add-passage", { defaultValue: "Add passage" })}
            </Button>
          ) : null}
          {passages.length > 0 ? (
            <Button
              variant="secondary"
              size="sm"
              icon="link"
              onClick={() => void copyLink()}
            >
              {t("compare-page-copy-link", { defaultValue: "Copy link" })}
            </Button>
          ) : null}
        </div>
      </div>
      {passages.length === 0 ? (
        <EmptyState
          className="sb-compare-page-empty"
          size="panel"
          icon="view_column"
          title={t("compare-page-empty-title", {
            defaultValue: "Nothing to compare yet",
          })}
          action={
            <ReferenceInput
              state={state}
              translationId={defaultTranslationId}
              initialRef={null}
              onChange={(ref) => update([{ ref, translationId: null }])}
            />
          }
        >
          {t("compare-page-empty-body", {
            defaultValue:
              "Type a passage, like John 3:16-18 or Genesis 1, to start comparing.",
          })}
        </EmptyState>
      ) : (
        <div className="sb-compare-page-columns">
          {passages.map((passage, index) => (
            <ComparePassageColumn
              key={index}
              state={state}
              passage={passage}
              translationId={passage.translationId ?? defaultTranslationId}
              onChange={(next) =>
                update(passages.map((p, i) => (i === index ? next : p)))
              }
              onRemove={
                passages.length > 1
                  ? () => update(passages.filter((_, i) => i !== index))
                  : null
              }
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** A translation's books, loading them on first use. Null until they arrive. */
function useTranslationBooks(
  state: SeedBibleState,
  translationId: string
): TranslationBook[] | null {
  useEffect(() => {
    state.bibleData.getTranslationBooks(translationId).catch((error) => {
      console.error("Failed to load the translation's books.", error);
    });
  }, [state, translationId]);
  return (
    state.bibleData.translationBooks.value.get(translationId)?.books ?? null
  );
}

function bookNameResolver(books: TranslationBook[] | null) {
  return (bookId: string) => {
    const book = books?.find((b) => b.id === bookId);
    return book?.commonName ?? book?.name ?? bookId;
  };
}

function translationLabel(translation: Translation): string {
  return translation.shortName && translation.shortName !== translation.name
    ? `${translation.shortName} · ${translation.name}`
    : translation.name;
}

function ComparePassageColumn(props: {
  state: SeedBibleState;
  passage: ComparePassage;
  /** The passage's own translation, or the reader's when it has none. */
  translationId: string;
  onChange: (passage: ComparePassage) => void;
  onRemove: (() => void) | null;
}) {
  const { state, passage, translationId, onChange, onRemove } = props;
  const { t } = useI18n();
  const translations = state.bibleData.availableTranslations.value;
  const translation =
    translations.find((item) => item.id === translationId) ?? null;
  const options = translations.map((item) => ({
    id: item.id,
    label: translationLabel(item),
  }));
  // Shown even before the catalog arrives, or when it doesn't list this one.
  if (!translation) {
    options.unshift({ id: translationId, label: translationId });
  }

  return (
    <section className="sb-compare-page-column">
      <div className="sb-compare-page-column-header">
        <ReferenceInput
          state={state}
          translationId={translationId}
          initialRef={passage.ref}
          onChange={(ref) => onChange({ ...passage, ref })}
        />
        {onRemove ? (
          <IconButton
            icon="close"
            size="sm"
            label={t("compare-page-remove-passage", {
              defaultValue: "Remove passage",
            })}
            onClick={onRemove}
          />
        ) : null}
      </div>
      <SearchableSelect
        value={translationId}
        options={options}
        onChange={(id) => onChange({ ...passage, translationId: id })}
        searchPlaceholder={t("search", { defaultValue: "Search" })}
        searchLabel={t("compare-page-search-translations", {
          defaultValue: "Search translations",
        })}
        emptyLabel={t("compare-page-no-translations", {
          defaultValue: "No matching translations",
        })}
      />
      <PassageText
        state={state}
        passageRef={passage.ref}
        translationId={translationId}
        direction={translation?.textDirection ?? "auto"}
      />
    </section>
  );
}

/**
 * The passage's reference as an editable field. A typed reference is read
 * with the translation's own book names as well as English ones, and only
 * replaces the passage once it reads as exactly one passage.
 */
function ReferenceInput(props: {
  state: SeedBibleState;
  translationId: string;
  initialRef: VerseRef | null;
  onChange: (ref: VerseRef) => void;
}) {
  const { state, translationId, initialRef, onChange } = props;
  const { t } = useI18n();
  const books = useTranslationBooks(state, translationId);
  const label = initialRef
    ? passageLabel(initialRef, bookNameResolver(books))
    : "";
  const draft = useSignal<string | null>(null);
  const invalid = useSignal(false);
  const value = draft.value ?? label;

  const commit = () => {
    if (draft.peek() === null) {
      return;
    }
    const ref = parseSingleVerseReference(value, books ?? undefined);
    if (!ref) {
      invalid.value = true;
      return;
    }
    draft.value = null;
    invalid.value = false;
    if (
      !initialRef ||
      formatCompareReference(ref) !== formatCompareReference(initialRef)
    ) {
      onChange(ref);
    }
  };

  return (
    <form
      className="sb-compare-page-reference"
      onSubmit={(event) => {
        event.preventDefault();
        commit();
      }}
    >
      <TextInput
        size="sm"
        value={value}
        invalid={invalid.value}
        aria-label={t("compare-page-passage", { defaultValue: "Passage" })}
        placeholder={t("compare-page-passage-placeholder", {
          defaultValue: "e.g. John 3:16-18",
        })}
        onValueInput={(next) => {
          draft.value = next;
          invalid.value = false;
        }}
        onBlur={commit}
      />
      {invalid.value ? (
        <p className="sb-compare-page-reference-error" role="alert">
          {t("compare-page-passage-invalid", {
            defaultValue: "That doesn't look like a Bible passage.",
          })}
        </p>
      ) : null}
    </form>
  );
}

type PassageLoad =
  | { status: "loading" }
  | { status: "loaded"; chapters: TranslationBookChapter[] }
  | { status: "error" };

/** `ref` split into one single-chapter reference per chapter it covers. */
export function comparePassageChapters(ref: VerseRef): VerseRef[] {
  return expandCrossChapterItem({ type: "bible-verse", ref })
    .flatMap((item) => (item.type === "bible-verse" ? [item.ref] : []))
    .slice(0, MAX_COMPARE_PASSAGE_CHAPTERS);
}

/**
 * The passage's text, loaded on its own so a slow translation never holds up
 * the other columns.
 */
function PassageText(props: {
  state: SeedBibleState;
  passageRef: VerseRef;
  translationId: string;
  direction: "ltr" | "rtl" | "auto";
}) {
  const { state, passageRef, translationId, direction } = props;
  const { t } = useI18n();
  const load = useSignal<PassageLoad>({ status: "loading" });
  const attempt = useSignal(0);
  const refKey = formatCompareReference(passageRef);
  const parts = comparePassageChapters(passageRef);
  const truncated =
    passageRef.endChapter != null &&
    passageRef.endChapter - passageRef.chapter + 1 > parts.length;

  useEffect(() => {
    let cancelled = false;
    load.value = { status: "loading" };
    Promise.all(
      parts.map((part) =>
        state.bibleData.getTranslationBookChapter(
          translationId,
          part.bookId,
          part.chapter
        )
      )
    ).then(
      (chapters) => {
        if (!cancelled) {
          load.value = {
            status: "loaded",
            chapters: chapters.map((chapter, index) =>
              passageChapter(chapter, parts[index]!)
            ),
          };
        }
      },
      (error: unknown) => {
        console.error("Failed to load a passage to compare.", error);
        if (!cancelled) {
          load.value = { status: "error" };
        }
      }
    );
    return () => {
      cancelled = true;
    };
    // `parts` is rebuilt each render; `refKey` stands in for it.
  }, [state, translationId, refKey, attempt.value]);

  const current = load.value;
  if (current.status === "loading") {
    return (
      <SkeletonContainer
        label={t("compare-page-loading", { defaultValue: "Loading passage" })}
        className="sb-compare-page-text"
      >
        {SKELETON_LINE_WIDTHS.map((width, index) => (
          <Skeleton key={index} shape="line" width={width} />
        ))}
      </SkeletonContainer>
    );
  }
  if (current.status === "error") {
    return (
      <div className="sb-compare-page-text sb-compare-page-message">
        <p>
          {t("compare-page-load-failed", {
            defaultValue: "Couldn't load this passage in this translation.",
          })}
        </p>
        <Button size="sm" onClick={() => (attempt.value += 1)}>
          {t("try-again", { defaultValue: "Try again" })}
        </Button>
      </div>
    );
  }
  const shown = current.chapters.filter(
    (chapter) => chapter.chapter.content.length > 0
  );
  if (shown.length === 0) {
    return (
      <p className="sb-compare-page-text sb-compare-page-message">
        {t("compare-page-verses-missing", {
          defaultValue: "These verses aren't in this translation.",
        })}
      </p>
    );
  }
  return (
    <div className="sb-compare-page-text" dir={direction}>
      {shown.map((chapter) => (
        <div key={chapter.chapter.number} className="sb-compare-page-chapter">
          {shown.length > 1 ? (
            <h4 className="sb-compare-page-chapter-number">
              {chapter.chapter.number}
            </h4>
          ) : null}
          <ChapterText content={chapter.chapter.content} />
        </div>
      ))}
      {truncated ? (
        <p className="sb-compare-page-message">
          {t("compare-page-chapters-truncated", {
            count: MAX_COMPARE_PASSAGE_CHAPTERS,
            defaultValue: "Showing the first {{count}} chapters.",
          })}
        </p>
      ) : null}
    </div>
  );
}

/**
 * A chapter's content as plain paragraphs: headings above, a new paragraph at
 * each line break, and each verse led by its number.
 */
function ChapterText(props: { content: ChapterContent[] }) {
  const blocks: ComponentChildren[] = [];
  let paragraph: ComponentChildren[] = [];
  const endParagraph = () => {
    if (paragraph.length > 0) {
      blocks.push(
        <p key={blocks.length} className="sb-compare-page-paragraph">
          {paragraph}
        </p>
      );
      paragraph = [];
    }
  };
  for (const entry of props.content) {
    switch (entry.type) {
      case "heading":
        endParagraph();
        blocks.push(
          <h4 key={blocks.length} className="sb-compare-page-heading">
            {entry.content.join(" ")}
          </h4>
        );
        break;
      case "hebrew_subtitle":
        endParagraph();
        blocks.push(
          <p key={blocks.length} className="sb-compare-page-subtitle">
            {extractContentText(entry.content)}
          </p>
        );
        break;
      case "line_break":
        endParagraph();
        break;
      case "verse":
        paragraph.push(
          <span key={`v${entry.number}`} className="sb-compare-page-verse">
            <sup className="sb-compare-page-verse-number">{entry.number}</sup>
            {extractContentText(entry.content)}{" "}
          </span>
        );
        break;
    }
  }
  endParagraph();
  return <>{blocks}</>;
}
