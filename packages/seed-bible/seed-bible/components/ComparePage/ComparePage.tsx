import "./ComparePage.css";
import { useEffect } from "preact/hooks";
import { useI18n } from "../../i18n";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import type { VerseRef } from "../../managers/PlaylistManager";
import { MAX_COMPARE_PASSAGES } from "../../managers/ComparePagePath";
import { toShareableUrl } from "../../app/publicLinks";
import { passageLabel } from "../playlistItemLabel";
import { Button } from "../Button/Button";
import { EmptyState } from "../EmptyState/EmptyState";
import type { ScriptureChapterLoader } from "../PlaylistItemInlinePreview/PlaylistItemInlinePreview";
import {
  ComparePassageColumn,
  ComparePickBar,
  useComparePassagePick,
} from "../PlaylistEditor/ComparePassageEditor";

/** The pane header title for the Compare page (see `SeedBibleStateManager.tsx`). */
export function ComparePaneTitle() {
  const { t } = useI18n();
  return <>{t("compare-page-title-empty", { defaultValue: "Compare" })}</>;
}

/**
 * The Compare page, "/{lang}/compare/{translation}/{references}": up to
 * {@link MAX_COMPARE_PASSAGES} passages side by side, all in one translation,
 * edited the way a playlist's compare step is. A passage's reference opens
 * the book selector for a new chapter, tapping its first and last verse
 * chooses its verses, and passages can be added and removed. Everything it
 * shows lives in the URL, so every change is a URL change and the address is
 * always the page's share link.
 */
export function ComparePage(props: { state: SeedBibleState }) {
  const { state } = props;
  const { app } = state;
  const { t } = useI18n();
  const page = app.comparePage.value;
  const translationId = page?.translationId ?? "";
  const passages = page?.passages ?? [];

  useEffect(() => {
    if (!translationId) {
      return;
    }
    state.bibleData.getTranslationBooks(translationId).catch((error) => {
      console.error("Failed to load the translation's books.", error);
    });
  }, [state, translationId]);
  const books =
    state.bibleData.translationBooks.value.get(translationId)?.books ?? [];
  const resolveBookName = (bookId: string) => {
    const book = books.find((b) => b.id === bookId);
    return book?.name ?? book?.commonName ?? bookId;
  };
  const loadChapter: ScriptureChapterLoader = (
    _translationId,
    bookId,
    chapter
  ) =>
    state.bibleData.getTranslationBookChapter(translationId, bookId, chapter);

  // Read from the URL when applied, not from this render: the book selector
  // answers after the page may have changed.
  const update = (
    change: (current: readonly VerseRef[]) => readonly VerseRef[]
  ) => {
    const current = app.comparePage.peek();
    if (current) {
      app.showComparePage(change(current.passages), { replace: true });
    }
  };
  const pick = useComparePassagePick({
    passages,
    resolveBookName,
    onChange: (index, ref) =>
      update((current) => current.map((p, i) => (i === index ? ref : p))),
  });

  if (!page) {
    return null;
  }

  const addPassage = () => {
    pick.cancel();
    app.pickChapter(
      (bookId, chapter) =>
        update((current) =>
          current.length < MAX_COMPARE_PASSAGES
            ? [...current, { bookId, chapter }]
            : current
        ),
      passages[passages.length - 1]?.bookId
    );
  };

  const copyLink = async () => {
    const url = toShareableUrl(state.navigation.currentUrl.peek()).href;
    try {
      await navigator.clipboard.writeText(url);
    } catch (error) {
      // Also covers no clipboard at all (an insecure origin, some webviews).
      console.error("Failed to copy the compare link.", error);
      app.toast(
        t("compare-page-link-copy-failed", {
          defaultValue: "Couldn't copy the link",
        })
      );
      return;
    }
    app.toast(t("compare-page-link-copied", { defaultValue: "Link copied" }));
  };

  const addButton =
    passages.length < MAX_COMPARE_PASSAGES ? (
      <Button
        variant={passages.length === 0 ? "primary" : "secondary"}
        size="sm"
        icon="add"
        onClick={addPassage}
      >
        {t("compare-page-add-passage", { defaultValue: "Add passage" })}
      </Button>
    ) : null;

  return (
    <div
      className={`sb-pe-compare-editor sb-compare-page${
        app.isMobile.value ? " sb-pe-compare-editor--mobile" : ""
      }`}
    >
      <div className="sb-pe-compare-scroll">
        <article
          className="sb-playlist-step-page sb-playlist-compare sb-pe-compare-page"
          data-passages={passages.length}
        >
          <h2 className="sb-playlist-step-page-title" dir="auto">
            {passages.length > 0
              ? t("compare-page-title", {
                  references: passages
                    .map((passage) => passageLabel(passage, resolveBookName))
                    .join(", "),
                  defaultValue: "Compare {{references}}",
                })
              : t("compare-page-title-empty", { defaultValue: "Compare" })}
          </h2>
          {passages.length === 0 ? (
            <EmptyState
              size="panel"
              title={t("compare-page-empty-title", {
                defaultValue: "Nothing to compare yet",
              })}
              action={addButton}
            >
              {t("compare-page-empty-body", {
                defaultValue: "Add a passage, then another to read beside it.",
              })}
            </EmptyState>
          ) : (
            <>
              <p className="sb-pe sb-pe-compare-hint">
                {t("playlist-editor-compare-hint", {
                  defaultValue:
                    "Tap a passage's first verse, then its last, to choose it. Its reference opens the book selector.",
                })}
              </p>
              <div className="sb-compare-page-actions">
                {addButton}
                <Button
                  variant="secondary"
                  size="sm"
                  icon="link"
                  onClick={() => void copyLink()}
                >
                  {t("compare-page-copy-link", { defaultValue: "Copy link" })}
                </Button>
              </div>
              <div className="sb-playlist-compare-columns">
                {passages.map((passage, index) => (
                  <ComparePassageColumn
                    key={index}
                    passage={passage}
                    translationId={translationId}
                    loadChapter={loadChapter}
                    resolveBookName={resolveBookName}
                    firstPicked={pick.firstPicked(index)}
                    onVerse={(verse) => pick.tapVerse(index, verse)}
                    onChangeChapter={() => {
                      pick.cancel();
                      app.pickChapter(
                        (bookId, chapter) =>
                          update((current) =>
                            current.map((p, i) =>
                              i === index ? { bookId, chapter } : p
                            )
                          ),
                        passage.bookId
                      );
                    }}
                    onRemove={
                      passages.length > 1
                        ? () => {
                            pick.cancel();
                            update((current) =>
                              current.filter((_, i) => i !== index)
                            );
                          }
                        : undefined
                    }
                  />
                ))}
              </div>
            </>
          )}
        </article>
      </div>
      {pick.picking ? (
        <div className="sb-pe-compare-dock">
          <ComparePickBar
            reference={pick.picking.reference}
            onCancel={pick.cancel}
            onJustThis={pick.justThis}
          />
        </div>
      ) : null}
    </div>
  );
}
