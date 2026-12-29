import "./ComparePage.css";
import { useEffect } from "preact/hooks";
import { useI18n } from "../../i18n";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import type { VerseRef } from "../../managers/PlaylistManager";
import {
  MAX_COMPARE_PASSAGES,
  compareBookNameResolver,
} from "../../managers/ComparePagePath";
import { toShareableUrl } from "../../app/publicLinks";
import { passageLabel } from "../playlistItemLabel";
import { Button } from "../Button/Button";
import { IconButton } from "../IconButton/IconButton";
import { EmptyState } from "../EmptyState/EmptyState";
import { PaneHeader } from "../PaneHeader/PaneHeader";
import { ShareIcon } from "../../managers/BibleToolsManager";
import { openLinkShareModal } from "../ShareModal/openLinkShareModal";
import { compareColumnsClass } from "../PlaylistCompareStep/PlaylistCompareStep";
import type { ScriptureChapterLoader } from "../PlaylistItemInlinePreview/PlaylistItemInlinePreview";
import {
  ComparePassageColumn,
  ComparePickBar,
  keysByReference,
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
 * chooses its verses, and passages can be added and removed. The book
 * selector's translation switch changes the page's translation. Everything it
 * shows lives in the URL, so every change is a URL change and the address is
 * always the page's share link.
 *
 * On a phone it carries the reader's header (share, and the translation chip
 * that opens the translation list); on desktop, the usual pane header.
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
  const resolveBookName = compareBookNameResolver(books);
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

  const passageKeys = keysByReference(passages);

  const title =
    passages.length > 0
      ? t("compare-page-title", {
          references: passages
            .map((passage) => passageLabel(passage, resolveBookName))
            .join(", "),
          defaultValue: "Compare {{references}}",
        })
      : t("compare-page-title-empty", { defaultValue: "Compare" });

  const isMobile = app.isMobile.value;
  const translation =
    state.bibleData.availableTranslations.value.find(
      (item) => item.id === translationId
    ) ?? null;
  const translationLabel = translation?.shortName ?? translationId;

  /**
   * Opens the book selector on the page's translation, handing the chapter
   * picked to `onPick` and a translation switched to back to the page.
   */
  const openSelector = (
    onPick: (bookId: string, chapter: number) => void,
    options: { bookId?: string; selectingTranslation?: boolean } = {}
  ) => {
    pick.cancel();
    app.pickChapter(onPick, {
      ...options,
      translationId,
      onTranslationPick: (next) =>
        app.showComparePage(app.comparePage.peek()?.passages ?? [], {
          translationId: next,
          replace: true,
        }),
    });
  };
  const addChapter = (bookId: string, chapter: number) =>
    update((current) =>
      current.length < MAX_COMPARE_PASSAGES
        ? [...current, { bookId, chapter }]
        : current
    );
  const addPassage = () =>
    openSelector(addChapter, { bookId: passages[passages.length - 1]?.bookId });

  const share = () =>
    openLinkShareModal({
      id: "share-compare-page",
      modals: state.modals,
      app,
      url: toShareableUrl(state.navigation.currentUrl.peek()).href,
      title: title,
      kind: "compare",
      copyTitle: t("share-copy-compare-link", {
        defaultValue: "Copy comparison link",
      }),
      // A session follows the reader, not this page, so it would share
      // something else.
      hideSession: true,
      copiedMessage: t("compare-page-link-copied", {
        defaultValue: "Comparison link copied",
      }),
      copyFailedMessage: t("compare-page-link-copy-failed", {
        defaultValue: "Couldn't copy the comparison link",
      }),
    });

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
        isMobile ? " sb-pe-compare-editor--mobile" : ""
      }`}
    >
      {isMobile ? (
        // The reader's own mobile header, with what applies to the page.
        <div className="sb-bible-reader-mobile-header sb-compare-page-mobile-header">
          <IconButton
            className="sb-bible-reader-mobile-header-back"
            icon={state.i18n.isRtl.value ? "arrow_forward" : "arrow_back"}
            label={t("compare-page-back", { defaultValue: "Back to reading" })}
            onClick={app.closeComparePage}
          />
          <div className="sb-bible-reader-mobile-header-text" />
          <div className="sb-bible-reader-mobile-header-actions">
            <IconButton
              icon={<ShareIcon />}
              label={t("share", { defaultValue: "Share" })}
              onClick={share}
            />
            <button
              type="button"
              className="sb-bible-reader-mobile-header-translation"
              aria-label={t("change-translation", {
                name: translation?.name ?? translationLabel,
                defaultValue: "Change translation ({{name}})",
              })}
              // Opened for its translation list: a chapter tapped after
              // backing out of it to the books changes nothing.
              onClick={() =>
                openSelector(() => undefined, { selectingTranslation: true })
              }
            >
              {translationLabel}
            </button>
          </div>
        </div>
      ) : (
        <PaneHeader title={ComparePaneTitle} onClose={app.closeComparePage} />
      )}
      <div className="sb-pe-compare-scroll">
        <article
          className={`sb-playlist-step-page sb-playlist-compare sb-pe-compare-page${
            passages.length > 2 ? " sb-pe-compare-page--wide" : ""
          }`}
        >
          <h2 className="sb-playlist-step-page-title" dir="auto">
            {title}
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
                {isMobile ? null : (
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={<ShareIcon />}
                    onClick={share}
                  >
                    {t("share", { defaultValue: "Share" })}
                  </Button>
                )}
              </div>
              <div className={compareColumnsClass(passages.length)}>
                {passages.map((passage, index) => (
                  <ComparePassageColumn
                    key={passageKeys[index]}
                    passage={passage}
                    translationId={translationId}
                    loadChapter={loadChapter}
                    resolveBookName={resolveBookName}
                    firstPicked={pick.firstPicked(index)}
                    onVerse={(verse) => pick.tapVerse(index, verse)}
                    onChangeChapter={() =>
                      openSelector(
                        (bookId, chapter) =>
                          update((current) =>
                            current.map((p, i) =>
                              i === index ? { bookId, chapter } : p
                            )
                          ),
                        { bookId: passage.bookId }
                      )
                    }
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
