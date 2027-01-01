import "./PlaylistEditor.css";
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { useI18n } from "../../i18n/I18nManager";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import type { ReaderTab } from "../../managers/TabsManager";
import type {
  PlaylistItemData,
  PlaylistManager,
} from "../../managers/PlaylistManager";
import { uploadPhotoToGallery } from "../../managers/UserGalleryManager";
import { HeroImageField } from "../HeroImageField/HeroImageField";
import type { ScriptureChapterLoader } from "../PlaylistItemInlinePreview/PlaylistItemInlinePreview";
import { SettingsIcon } from "../icons";
import { PeIcon, StepSettings } from "./editorControls";
import {
  ContextMenuItem,
  ContextMenuWithButton,
} from "../ContextMenu/ContextMenu";
import {
  AddStepMenu,
  AddStepToggle,
  PlaylistEditorBackButton,
  PlaylistStepsSummary,
  usePlaylistDraftStatus,
  useResolveBookName,
} from "./PlaylistEditorPanel";
import { PlaylistCompareEditor } from "./PlaylistCompareEditor";
import { PlaylistStepCard, type StepCardContext } from "./PlaylistStepCard";
import {
  formatVerseRef,
  playlistStepKind,
  playlistStepKindName,
  playlistStepLabel,
  playlistTotalMinutes,
} from "./playlistSteps";
import { Button } from "../Button/Button";
import { photoDeleter } from "../DeletePhotoModal/DeletePhotoModal";
import { BottomSheet } from "../BottomSheet/BottomSheet";
import { TextInput } from "../TextField/TextField";
import { isContentLibraryRecord } from "../../managers/customContent/schema";

type ScriptureItem = Extract<PlaylistItemData, { type: "bible-verse" }>;

/** Whether the playlist editor takes over this reader tab. */
export function isPlaylistEditorTab(
  state: SeedBibleState,
  tab: ReaderTab | null | undefined
): boolean {
  const { playlists } = state;
  return (
    !!tab &&
    playlists.view.value === "create_playlist" &&
    !!playlists.editingPlaylist.value &&
    state.tabs.selectedTabId.value === tab.id
  );
}

/**
 * The open step when it's plain scripture shown over this tab's reader, with
 * its index, or null. Compare steps have their own editor instead.
 */
export function playlistEditorScriptureStep(
  state: SeedBibleState,
  tab: ReaderTab | null | undefined
): { index: number; item: ScriptureItem } | null {
  if (!isPlaylistEditorTab(state, tab)) {
    return null;
  }
  const index = state.playlists.editorStepIndex.value;
  const item = state.playlists.editingPlaylist.value?.items[index];
  return item?.type === "bible-verse" && !item.compare ? { index, item } : null;
}

/** Loads chapters for previews, defaulting to the translation being read. */
function useChapterLoader(state: SeedBibleState): ScriptureChapterLoader {
  const tab =
    state.tabs.tabs.value.find(
      (t) => t.id === state.tabs.selectedTabId.value
    ) ?? null;
  return async (translationId, bookId, chapter) => {
    const translation =
      translationId ?? tab?.readingState.translationId.peek() ?? undefined;
    if (!translation) {
      throw new Error("No translation to preview scripture in.");
    }
    return state.bibleData.getTranslationBookChapter(
      translation,
      bookId,
      chapter
    );
  };
}

/**
 * Duplicate and Delete for the open step. On a phone (`square`), its title
 * bar's Add button, which inserts a new step after it, and a menu with the
 * step's settings and Delete.
 */
function StepActions(props: {
  playlists: PlaylistManager;
  index: number;
  square?: boolean;
}) {
  const { playlists, index, square } = props;
  const { t } = useI18n();
  const duplicate = t("playlist-editor-duplicate", {
    defaultValue: "Duplicate",
  });
  const remove = t("playlist-editor-delete", { defaultValue: "Delete" });
  if (square) {
    const more = t("more", { defaultValue: "More" });
    return (
      <div className="sb-pe-mobile-header-actions">
        <AddStepToggle playlists={playlists} />
        <ContextMenuWithButton
          buttonClassName="sb-pe-step-menu"
          size="lg"
          label={more}
        >
          <ContextMenuItem
            onClick={() => (playlists.editorStepSettingsOpen.value = true)}
          >
            <SettingsIcon
              className="sb-pe-step-menu-settings-icon"
              aria-hidden="true"
            />
            {t("playlist-editor-item-settings", {
              defaultValue: "Item settings",
            })}
          </ContextMenuItem>
          <ContextMenuItem
            className="sb-pe-step-menu-delete"
            onClick={() => playlists.removeEditingPlaylistItem(index)}
          >
            <PeIcon name="trash" />
            {remove}
          </ContextMenuItem>
        </ContextMenuWithButton>
      </div>
    );
  }
  return (
    <div className="sb-pe-toolbar-actions">
      <Button
        variant="ghost"
        size="sm"
        icon={<PeIcon name="copy" />}
        className="sb-pe-toolbar-action"
        onClick={() => playlists.duplicateEditingPlaylistItem(index)}
      >
        {duplicate}
      </Button>
      <Button
        variant="ghost"
        size="sm"
        tone="danger"
        icon={<PeIcon name="trash" />}
        className="sb-pe-toolbar-action"
        onClick={() => playlists.removeEditingPlaylistItem(index)}
      >
        {remove}
      </Button>
    </div>
  );
}

/** The hint the reader's header shows while a scripture step is open. */
export function PlaylistReaderHint() {
  const { t } = useI18n();
  return (
    <span className="sb-pe sb-pe-reader-hint">
      <PeIcon name="info" />
      {t("playlist-editor-reader-hint-text", {
        defaultValue:
          "Tap the first word, then the last, to highlight or comment.",
      })}
    </span>
  );
}

/**
 * The playlist's title, description and cover image, edited in place: in the
 * phone's details sheet, and the desktop's details dialog.
 */
function PlaylistDetailsFields(props: {
  state: SeedBibleState;
  /** Keeps the fields' ids unique when two sets could be on screen. */
  idPrefix: string;
}) {
  const { state, idPrefix } = props;
  const { playlists, modals } = state;
  const { t } = useI18n();
  const editing = playlists.editingPlaylist.value;
  if (!editing) {
    return null;
  }
  const gallery = state.gallery;

  return (
    <>
      <div className="sb-pe-field">
        <label className="sb-pe-field-label" htmlFor={`${idPrefix}-title`}>
          {t("playlist-editor-title", { defaultValue: "Title" })}
        </label>
        <TextInput
          id={`${idPrefix}-title`}
          dir="auto"
          value={editing.title ?? ""}
          placeholder={t("untitled-playlist", {
            defaultValue: "Untitled playlist",
          })}
          onValueInput={(value) => {
            playlists.updateEditingPlaylistMetadata({
              title: value.trim() ? value : null,
            });
          }}
        />
      </div>
      <div className="sb-pe-field">
        <label
          className="sb-pe-field-label"
          htmlFor={`${idPrefix}-description`}
        >
          {t("description", { defaultValue: "Description" })}
        </label>
        <TextInput
          multiline
          id={`${idPrefix}-description`}
          dir="auto"
          rows={3}
          value={editing.description ?? ""}
          placeholder={t("playlist-description_placeholder", {
            defaultValue: "What is this playlist about?",
          })}
          onValueInput={(value) => {
            playlists.updateEditingPlaylistMetadata({
              description: value.trim() ? value : null,
            });
          }}
        />
      </div>
      <div className="sb-pe-field">
        <span className="sb-pe-field-label">
          {t("hero-image", { defaultValue: "Cover image" })}
        </span>
        <HeroImageField
          imageUrl={editing.heroImageUrl}
          modals={modals}
          gallery={gallery}
          photos={gallery?.photos}
          onDeletePhoto={photoDeleter({ ...state, toast: state.app.toast })}
          onUpload={async (file) => {
            const url = await uploadPhotoToGallery(file, {
              gallery,
              os: state.os,
              userId: state.login.userId.value,
              fallbackUpload: playlists.uploadHeroImage,
            });
            playlists.updateEditingPlaylistMetadata({ heroImageUrl: url });
            return url;
          }}
          onSelectPhoto={(url) => {
            playlists.updateEditingPlaylistMetadata({ heroImageUrl: url });
            void gallery?.rememberPhoto(url);
          }}
          onRemove={() =>
            playlists.updateEditingPlaylistMetadata({ heroImageUrl: null })
          }
        />
      </div>
    </>
  );
}

/**
 * Phone only: the sheet the playlist's title opens, for its title,
 * description and cover image.
 */
function PlaylistDetailsSheet(props: { state: SeedBibleState }) {
  const { state } = props;
  const { playlists } = state;
  const { t } = useI18n();
  const close = () => (playlists.editorDetailsSheetOpen.value = false);
  const heading = t("playlist-editor-details", {
    defaultValue: "Playlist details",
  });

  return (
    <BottomSheet
      className="sb-pe-details-sheet"
      label={heading}
      title={heading}
      onClose={close}
    >
      <div className="sb-pe sb-pe-details-sheet-body">
        <PlaylistDetailsFields state={state} idPrefix="sb-pe-details" />
      </div>
    </BottomSheet>
  );
}

/** Phone only: the open step's settings, from its title bar's menu. */
function PlaylistStepSettingsSheet(props: {
  state: SeedBibleState;
  index: number;
  item: PlaylistItemData;
}) {
  const { state, index, item } = props;
  const { playlists } = state;
  const { t } = useI18n();
  const close = () => (playlists.editorStepSettingsOpen.value = false);
  const heading = t("playlist-editor-item-settings", {
    defaultValue: "Item settings",
  });

  return (
    <BottomSheet
      className="sb-pe-details-sheet sb-pe-settings-sheet"
      label={heading}
      title={heading}
      onClose={close}
    >
      <div className="sb-pe sb-pe-details-sheet-body">
        <StepSettings playlists={playlists} index={index} item={item} />
      </div>
    </BottomSheet>
  );
}

const UNFINISHED_STEPS_MODAL_ID = "playlist-unfinished-steps";

/** Why the playlist can't be saved yet: the steps that need finishing. */
function UnfinishedStepsContent(props: { state: SeedBibleState }) {
  const { state } = props;
  const { playlists, modals } = state;
  const { t } = useI18n();
  const resolveBookName = useResolveBookName(state.tabs);
  const editing = playlists.editingPlaylist.value;
  if (!editing) {
    return null;
  }
  const invalid = playlists.editingPlaylistInvalidSteps();
  const close = () => modals.closeModal(UNFINISHED_STEPS_MODAL_ID);

  return (
    <div className="sb-pe sb-pe-review">
      <div className="sb-pe-review-problems" role="alert">
        {t("playlist-editor-incomplete-steps-save", {
          defaultValue: "These steps need finishing before you save:",
        })}
        <ul>
          {invalid.map((index) => (
            <li key={index}>
              <button
                type="button"
                onClick={() => {
                  close();
                  playlists.selectEditorStep(index);
                }}
              >
                {t("playlist-editor-step-link-text", {
                  step: index + 1,
                  label: playlistStepLabel(
                    editing.items[index]!,
                    t,
                    resolveBookName
                  ),
                  defaultValue: "Step {{step}}: {{label}}",
                })}
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div className="sb-pe-review-actions">
        <Button className="sb-pe-review-back" onClick={close}>
          {t("playlist-editor-keep-editing", { defaultValue: "Keep editing" })}
        </Button>
      </div>
    </div>
  );
}

/**
 * Saves the playlist; or, while a step is unfinished (a video step with no
 * link, say), says which, as a playlist saved with one would fail to load.
 * A Custom Branding's playlist can also be saved as a draft, which only the
 * branding's owner can open until it's published.
 */
export function PublishButton(props: { state: SeedBibleState }) {
  const { state } = props;
  const { t } = useI18n();
  const [saving, setSaving] = useState<"draft" | "publish" | null>(null);
  const editing = state.playlists.editingPlaylist.value;
  // Only a library playlist not yet published saves as a draft there; a
  // published one stays published (and its link working) until unpublished
  // from the library.
  const inLibrary = isContentLibraryRecord(editing?.recordName ?? "");
  const canSaveDraft = inLibrary && editing?.draft === true;
  const save = (draft: boolean) => {
    if (state.playlists.editingPlaylistInvalidSteps().length > 0) {
      state.modals.openModal({
        id: UNFINISHED_STEPS_MODAL_ID,
        title: {
          key: "playlist-editor-unfinished-steps",
          defaultValue: "Some steps aren't finished",
        },
        mobileSheet: true,
        content: () => <UnfinishedStepsContent state={state} />,
      });
      return;
    }
    setSaving(draft ? "draft" : "publish");
    state.playlists
      .saveEditingPlaylist({ draft })
      .then(() => {
        if (inLibrary) {
          state.app.toast(
            draft
              ? t("playlist-editor-draft-saved", {
                  defaultValue: "Draft saved",
                })
              : t("playlist-editor-published", {
                  defaultValue: "Playlist published",
                })
          );
        }
      })
      .catch((cause: unknown) => {
        console.error("Failed to save playlist:", cause);
        state.app.toast(
          t("playlist-editor-save-failed", {
            defaultValue: "The playlist couldn't be saved. Try again.",
          })
        );
      })
      .finally(() => setSaving(null));
  };
  return (
    <>
      {canSaveDraft && (
        <Button
          variant="secondary"
          size="lg"
          className="sb-pe-save-draft"
          loading={saving === "draft"}
          disabled={saving !== null}
          onClick={() => save(true)}
        >
          {t("playlist-editor-save-draft", { defaultValue: "Save Draft" })}
        </Button>
      )}
      <Button
        variant="primary"
        size="lg"
        className="sb-pe-publish"
        loading={saving === "publish"}
        disabled={saving === "draft"}
        onClick={() => save(false)}
      >
        {saving === "publish"
          ? t("saving", { defaultValue: "Saving…" })
          : t("playlist-editor-save-and-publish", {
              defaultValue: "Save & Publish",
            })}
      </Button>
    </>
  );
}

const DETAILS_MODAL_ID = "playlist-editor-details";

/**
 * Desktop: the playlist's details (its title, description and cover) in a
 * dialog, opened from its title, as a phone opens them in a sheet.
 */
function PlaylistDetailsModal(props: { state: SeedBibleState }) {
  const { state } = props;
  const { playlists, modals } = state;
  const open = playlists.editorDetailsSheetOpen.value;
  useEffect(() => {
    if (!open) {
      modals.closeModal(DETAILS_MODAL_ID);
      return;
    }
    const close = () => (playlists.editorDetailsSheetOpen.value = false);
    modals.openModal({
      id: DETAILS_MODAL_ID,
      title: {
        key: "playlist-editor-details",
        defaultValue: "Playlist details",
      },
      mobileSheet: true,
      content: () => (
        <div className="sb-pe sb-pe-details-modal">
          <PlaylistDetailsFields state={state} idPrefix="sb-pe-details-modal" />
        </div>
      ),
      footer: ({ t }) => (
        <div className="sb-pe sb-pe-details-modal-footer">
          <Button variant="primary" className="sb-pe-publish" onClick={close}>
            {t("done", { defaultValue: "Done" })}
          </Button>
        </div>
      ),
      onDismiss: close,
    });
  }, [open]);
  // Gone with the editor.
  useEffect(() => () => modals.closeModal(DETAILS_MODAL_ID), []);
  return null;
}

/**
 * While verses are picked in the reader for the open scripture step: which
 * ones, and Apply to give them to the step. Deselecting them hides it.
 */
export function VersePickBar(props: { state: SeedBibleState }) {
  const { playlists } = props.state;
  const { t } = useI18n();
  const index = playlists.editorVersePickIndex.value;
  const ref = playlists.editorVersePickRef.value;
  if (index === null || !ref || ref.verse == null) {
    return null;
  }
  const endVerse = ref.endVerse ?? ref.verse;
  return (
    <div className="sb-pe sb-pe-pickbar" role="status">
      <span>
        {t("playlist-editor-highlight-verses", {
          count: endVerse - ref.verse + 1,
          verses:
            endVerse > ref.verse ? `${ref.verse}-${endVerse}` : `${ref.verse}`,
          defaultValue: "Highlight verses {{verses}}",
        })}
      </span>
      <Button
        variant="primary"
        size="sm"
        shape="pill"
        className="sb-pe-pickbar-apply"
        onClick={() => playlists.applyEditorVersePick()}
      >
        {t("playlist-editor-apply", { defaultValue: "Apply" })}
      </Button>
    </div>
  );
}

/**
 * Shown when the reader has moved off the open scripture step's passage (the
 * chapter pill, the book selector): Apply points the step at the chapter on
 * screen.
 */
export function ChapterChangeBar(props: { state: SeedBibleState }) {
  const { playlists } = props.state;
  const { t } = useI18n();
  const resolveBookName = useResolveBookName(props.state.tabs);
  const change = playlists.editorChapterChange.value;
  if (!change) {
    return null;
  }
  return (
    <div className="sb-pe sb-pe-pickbar sb-pe-chapterbar" role="status">
      <span>
        {t("playlist-editor-use-chapter", {
          step: playlists.editorStepIndex.value + 1,
          passage: formatVerseRef(
            { bookId: change.bookId, chapter: change.chapter },
            resolveBookName
          ),
          defaultValue: "Use {{passage}} for step {{step}}?",
        })}
      </span>
      <Button
        variant="primary"
        size="sm"
        shape="pill"
        className="sb-pe-pickbar-apply"
        onClick={() => playlists.applyEditorChapterChange()}
      >
        {t("playlist-editor-apply", { defaultValue: "Apply" })}
      </Button>
    </div>
  );
}

/**
 * The playlist editor over a reader tab: the open step's toolbar along the
 * top, its card (or the reader itself, for scripture) in the middle, and the
 * editor's actions along the bottom. `children` is the tab's reader, kept
 * mounted while a card covers it so its place in the chapter survives.
 */
export function PlaylistEditorWorkspace(props: {
  state: SeedBibleState;
  compact: boolean;
  children: ComponentChildren;
}) {
  const { state, compact, children } = props;
  const { playlists, tabs, modals } = state;
  const { t } = useI18n();
  const resolveBookName = useResolveBookName(tabs);
  const loadChapter = useChapterLoader(state);
  const editing = playlists.editingPlaylist.value;
  const index = playlists.editorStepIndex.value;
  const status = usePlaylistDraftStatus(playlists);
  const addMenu = playlists.editorAddMenu.value;
  const detailsOpen = playlists.editorDetailsSheetOpen.value;
  if (!editing) {
    return <>{children}</>;
  }
  const item = editing.items[index];
  const kind = item ? playlistStepKind(item) : null;
  const showsCard = !!item && kind !== "scripture";
  const books =
    tabs.tabs.value.find((tab) => tab.id === tabs.selectedTabId.value)
      ?.readingState.translationBooks.value?.books ?? [];
  const ctx: StepCardContext = {
    playlists,
    index,
    count: editing.items.length,
    loadChapter,
    books,
    resolveBookName,
  };
  const card =
    kind === "compare" && item?.type === "bible-verse" ? (
      <PlaylistCompareEditor
        key={index}
        state={state}
        index={index}
        item={item}
        loadChapter={loadChapter}
        resolveBookName={resolveBookName}
        compact={compact}
      />
    ) : showsCard && item ? (
      <div className="sb-pe sb-pe-card-scroll">
        <PlaylistStepCard key={`${index}-${kind}`} ctx={ctx} item={item} />
      </div>
    ) : !item && !compact ? (
      // Desktop's list is in the side pane, so beside it this says what to do.
      <div className="sb-pe sb-pe-card-scroll">
        <div className="sb-pe-card">
          <p className="sb-pe-step-empty">
            {editing.items.length === 0
              ? t("playlist-editor-no-steps", {
                  defaultValue: "No steps yet. Add one to get started.",
                })
              : t("playlist-editor-choose-step", {
                  defaultValue: "Choose a step from the list to edit it.",
                })}
          </p>
        </div>
      </div>
    ) : null;
  // On a phone, the list of steps is a page of its own in the reader's place.
  const onList = compact && !item;
  const workspaceClass = `sb-pane-reader-outer sb-pe-workspace${
    compact ? " sb-pe-workspace--mobile" : ""
  }${compact && !state.app.isCompactReader.value ? " sb-pe-workspace--tablet" : ""}${
    card || onList ? " sb-pe-workspace--card" : ""
  }`;

  if (compact) {
    const playlistTitle =
      editing.title?.trim() ||
      t("untitled-playlist", { defaultValue: "Untitled playlist" });
    return (
      <div className={workspaceClass}>
        <header className="sb-pe sb-pe-mobile-header">
          <PlaylistEditorBackButton playlists={playlists} modals={modals} />
          {item && kind ? (
            <div className="sb-pe-mobile-heading">
              <h2 className="sb-pe-mobile-title">
                <span className="sb-pe-mobile-title-text" dir="auto">
                  {playlistStepLabel(item, t, resolveBookName)}
                </span>
              </h2>
              <p className="sb-pe-mobile-status">
                {t("playlist-editor-step-position", {
                  step: index + 1,
                  count: editing.items.length,
                  kind: playlistStepKindName(kind, t),
                  defaultValue: "Step {{step}} of {{count}} · {{kind}}",
                })}
              </p>
            </div>
          ) : (
            <div className="sb-pe-mobile-heading">
              <h2 className="sb-pe-mobile-title">
                <button
                  type="button"
                  className="sb-pe-mobile-title-button"
                  aria-haspopup="dialog"
                  aria-expanded={detailsOpen}
                  title={t("playlist-editor-edit-details", {
                    defaultValue: "Edit title, description and cover",
                  })}
                  onClick={() =>
                    (playlists.editorDetailsSheetOpen.value = true)
                  }
                >
                  <span className="sb-pe-mobile-title-text" dir="auto">
                    {playlistTitle}
                  </span>
                  <PeIcon name="pencil" />
                </button>
              </h2>
              <p className="sb-pe-mobile-status">
                {t("playlist-editor-mobile-status", {
                  steps: editing.items.length,
                  minutes: playlistTotalMinutes(editing.items),
                  status: status.saved
                    ? status.label
                    : t("playlist-editor-draft", { defaultValue: "Draft" }),
                  defaultValue:
                    "{{steps}} items · {{minutes}} min · {{status}}",
                })}
              </p>
            </div>
          )}
          {item ? (
            <StepActions playlists={playlists} index={index} square />
          ) : (
            <div className="sb-pe-mobile-header-actions">
              <AddStepToggle playlists={playlists} />
            </div>
          )}
          {/* The title bar's Add button opens the menu, on a step's page and
              on the list. */}
          {addMenu ? (
            <AddStepMenu
              playlists={playlists}
              afterIndex={addMenu.afterIndex}
            />
          ) : null}
        </header>
        {children}
        {onList ? (
          <div className="sb-pe sb-pe-list-page">
            <PlaylistStepsSummary playlists={playlists} tabs={tabs} />
          </div>
        ) : (
          card
        )}
        {/* Save belongs to the list; a step's page keeps only the
            verse pick bar here while verses are being picked, or the bar for
            using a chapter the reader has moved to. */}
        {onList ? (
          <div className="sb-pe sb-pe-mobile-bottom">
            <div className="sb-pe-mobile-bottom-row">
              <PublishButton state={state} />
            </div>
          </div>
        ) : // Wider than a phone, the reader's own toolbar is the desktop one,
        // whose stack above it already shows these bars.
        state.app.isCompactReader.value &&
          (playlists.editorVersePickIndex.value !== null ||
            playlists.editorChapterChange.value) ? (
          <div className="sb-pe sb-pe-mobile-bottom">
            <VersePickBar state={state} />
            <ChapterChangeBar state={state} />
          </div>
        ) : null}
        {detailsOpen ? <PlaylistDetailsSheet state={state} /> : null}
        {item && playlists.editorStepSettingsOpen.value ? (
          <PlaylistStepSettingsSheet state={state} index={index} item={item} />
        ) : null}
      </div>
    );
  }

  return (
    <div className={workspaceClass}>
      {item ? (
        <div className="sb-pe sb-pe-toolbar">
          <div className="sb-pe-toolbar-settings">
            <StepSettings playlists={playlists} index={index} item={item} />
          </div>
          <StepActions playlists={playlists} index={index} />
        </div>
      ) : null}
      {children}
      {card}
      <PlaylistDetailsModal state={state} />
    </div>
  );
}
