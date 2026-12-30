import type { ComponentChildren } from "preact";
import { useEffect } from "preact/hooks";
import { useComputed, useSignal } from "@preact/signals";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import type { Annotation } from "../../managers/AnnotationsManager";
import { annotationVerseNumbers } from "../../managers/AnnotationsManager";
import type { StoredHighlight } from "../../managers/HighlightsManager";
import {
  comparePlaylistSaves,
  compareSaves,
  formatSaveVerse,
  playlistOfSave,
  type PlaylistSave,
  type Save,
} from "../../managers/SavesManager";
import type { Playlist } from "../../managers/PlaylistManager";
import type { TodayPassageTarget } from "../../managers/TodayManager";
import {
  formatReadingPlanId,
  getReadingCalendar,
  latestReadingPlanProgress,
  summarizeCalendar,
  type ReadingPlanMetadata,
  type ReadingPlansManager,
} from "../../managers/ReadingPlansManager";
import {
  CONTENT_FILTERS,
  highlightKey,
  type ContentFilter,
  type ContentList,
} from "../../managers/YourContentManager";
import { openDeleteAnnotationConfirm } from "../Discover/AnnotationsSection";
import { PlaylistRow } from "../Discover/PlaylistRow";
import { HeroImageThumb } from "../HeroImageField/HeroImageField";
import type { Bookmark } from "../../managers/BookmarksManager";
import {
  openSaveModalForLocation,
  openSaveModalForPlaylist,
  runSaveChange,
} from "../Tabs/Tabs";
import {
  BookmarkGlyph,
  confirmDeleteBookmark,
  openEditBookmarkModal,
  useBookmarkLocationText,
} from "../Bookmarks/Bookmarks";
import {
  ContextMenuItem,
  ContextMenuWithButton,
} from "../ContextMenu/ContextMenu";
import { MaterialIcon, SeedBibleIcon } from "../icons";
import { SearchBar } from "../SearchBar/SearchBar";
import { openConfirmDeleteModal } from "../ConfirmDeleteModal/ConfirmDeleteModal";
import { LoadingStatus } from "../LoadingStatus/LoadingStatus";
import { ReadingPlanOptionsMenu } from "../ReadingPlansPane/ReadingPlanOptionsMenu";
import { useI18n, type I18nHook } from "../../i18n";
import { useAppConfig } from "../../app/appConfig";
import {
  AnnotationCard,
  contentFilterLabel,
  contentMatcher,
  contentSections,
  formatDate,
  formatReference,
  HighlightRow,
  MetaSeparator,
  PREVIEW_LIMIT,
  referenceFields,
  searchAnnotations,
  searchHighlights,
  SectionHeader,
  verseNumbersOf,
} from "./ContentParts";
import { useTranslationShortName } from "../useTranslationShortName";
import { Select } from "../Select/Select";
import { PrivatePhotosFailed } from "../UserPhoto/PrivatePhotosFailed";
import { UserImagesGrid } from "./UserImages";
import {
  PublishedExtensionsList,
  publishedExtensionText,
} from "./PublishedExtensions";
import { CustomizationCard } from "../CustomizationEditPane/CustomizationCard";
import { EmptyState } from "../EmptyState/EmptyState";
import "../visuallyHidden.inline.css";
import "./YourContentPane.css";
import { Button } from "../Button/Button";

export const YOUR_CONTENT_PANE_ID = "your-content-pane";

/**
 * Sections whose content is stored only on an account, so a signed-out user
 * has none of it. Annotations, highlights and bookmarks aren't here: those are
 * kept on the device until there is an account to add them to.
 */
const ACCOUNT_ONLY_SECTIONS: ReadonlySet<ContentFilter> = new Set([
  "saves",
  "playlists",
  "reading-plans",
  "branding",
  "images",
  "extensions",
]);

export interface YourContentScreenProps {
  state: SeedBibleState;
  /** Opens a passage in the reader and leaves this screen. */
  onOpenPassage: (target: TodayPassageTarget) => void;
  /**
   * Opens the passage a note is on with its thread unfolded and flashed in
   * Discover, and leaves this screen.
   */
  onOpenAnnotationThread: (annotation: Annotation) => void;
  /** Starts a playlist and leaves this screen. */
  onPlayPlaylist: (playlist: Playlist) => void;
  /** Opens a saved playlist's page and leaves this screen. */
  onOpenSavedPlaylist: (save: PlaylistSave) => void;
  /** Opens a playlist in the editor and leaves this screen. */
  onEditPlaylist: (playlist: Playlist) => void;
  /** Opens an annotation in the editor and leaves this screen. */
  onEditAnnotation: (annotation: Annotation) => void;
  /** Opens a new, empty playlist in the editor and leaves this screen. */
  onCreatePlaylist: () => void;
  /**
   * Opens a reading plan in the plans pane and leaves this screen. A draft
   * has nothing to read yet, so the caller is expected to open it where the
   * author left off — the editor — rather than the detail view.
   */
  onOpenReadingPlan: (plan: ReadingPlanMetadata) => void;
  /** Opens a reading plan in the plan editor and leaves this screen. */
  onEditReadingPlan: (plan: ReadingPlanMetadata) => void;
  /** Opens the plan editor on a new reading plan and leaves this screen. */
  onCreateReadingPlan: () => void;
  /** Opens a customization in its editor and leaves this screen. */
  onEditCustomization: (customizationId: string) => void;
  /** Creates a new customization, opens it in the editor and leaves this screen. */
  onCreateCustomization: () => void;
}

/** Pane header title. A component so it can call `useI18n`. */
export function YourContentPaneTitle() {
  const { t } = useI18n();
  return <>{t("your-content", { defaultValue: "Your content" })}</>;
}

/* ---------------------------------------------------------------- sections */

/** One of the user's own notes, with its edit and delete menu. */
function OwnAnnotationCard(props: {
  state: SeedBibleState;
  annotation: Annotation;
  /**
   * How many replies the user wrote to this note: the least the delete
   * dialog can say it has when the chapter's notes can't be read.
   */
  ownReplyCount: number;
  /** Opens the note in Discover, in its thread (a reply, under the note it answers). */
  onOpenThread: () => void;
  onEdit: () => void;
  /** Erases the annotation, once the user has confirmed. */
  onDelete: () => Promise<void>;
}) {
  const { state, annotation } = props;
  const { t } = useI18n();
  const reference = formatReference(
    state.today.bookNames.value,
    annotation.bookId,
    annotation.chapterNumber,
    annotationVerseNumbers(annotation)
  );
  const isReply = !!annotation.data.replyTo;

  // Counts friends' replies as well as the user's own, which only the
  // chapter's notes can tell. When they couldn't all be read, the user's own
  // are the ones known.
  const preparingDelete = useSignal(false);
  const confirmDelete = async () => {
    if (preparingDelete.peek()) {
      return;
    }
    let replyCount = props.ownReplyCount;
    if (!isReply) {
      preparingDelete.value = true;
      try {
        const visible =
          await state.annotations.loadVisibleAnnotationsForChapter(
            annotation.bookId,
            annotation.chapterNumber
          );
        if (visible) {
          replyCount = visible.filter(
            (a) => a.data.replyTo === annotation.id
          ).length;
        }
      } catch (error) {
        console.error("Couldn't count the replies to a note:", error);
      } finally {
        preparingDelete.value = false;
      }
    }
    openDeleteAnnotationConfirm(
      state.modals,
      state.annotations,
      annotation,
      reference,
      state.app.toast,
      {
        replyCount: Math.max(replyCount, props.ownReplyCount),
        erase: props.onDelete,
      }
    );
  };

  return (
    <AnnotationCard
      state={state}
      annotation={annotation}
      onOpenThread={props.onOpenThread}
      menu={
        <ContextMenuWithButton
          icon="more_horiz"
          buttonClassName="sb-content-kebab"
          label={t("more-options", { defaultValue: "More options" })}
        >
          <ContextMenuItem onClick={props.onEdit}>
            <MaterialIcon
              className="sb-context-menu-item-icon"
              aria-hidden="true"
            >
              edit
            </MaterialIcon>
            <span>{t("edit", { defaultValue: "Edit" })}</span>
          </ContextMenuItem>
          <ContextMenuItem onClick={() => void confirmDelete()}>
            <MaterialIcon
              className="sb-context-menu-item-icon"
              aria-hidden="true"
            >
              delete
            </MaterialIcon>
            <span>{t("delete", { defaultValue: "Delete" })}</span>
          </ContextMenuItem>
        </ContextMenuWithButton>
      }
    />
  );
}

/** One of the user's own highlights, with its delete menu. */
function OwnHighlightRow(props: {
  state: SeedBibleState;
  stored: StoredHighlight;
  onOpenPassage: (target: TodayPassageTarget) => void;
  /** Erases the highlight, once the user has confirmed. */
  onClear: () => Promise<void>;
}) {
  const { state, stored } = props;
  const { t } = useI18n();
  const reference = formatReference(
    state.today.bookNames.value,
    stored.bookId,
    stored.chapterNumber,
    verseNumbersOf(stored.highlight.verse)
  );

  const confirmDelete = () =>
    openConfirmDeleteModal(state.modals, {
      id: `delete-highlight-confirm-${highlightKey(stored)}`,
      title: {
        key: "delete-highlight-confirm-title",
        defaultValue: "Delete highlight?",
      },
      message: (t) =>
        t("delete-highlight-confirm-message", {
          reference,
          defaultValue:
            "Delete the highlight on {{reference}}? This can't be undone.",
        }),
      onConfirm: props.onClear,
      failedMessage: (t) =>
        t("delete-highlight-failed", {
          defaultValue: "Couldn't delete the highlight.",
        }),
      toast: state.app.toast,
    });

  return (
    <HighlightRow
      state={state}
      stored={stored}
      onOpenPassage={props.onOpenPassage}
      menu={
        <ContextMenuWithButton
          icon="more_horiz"
          buttonClassName="sb-content-kebab"
          label={t("more-options", { defaultValue: "More options" })}
        >
          <ContextMenuItem onClick={confirmDelete}>
            <MaterialIcon
              className="sb-context-menu-item-icon"
              aria-hidden="true"
            >
              delete
            </MaterialIcon>
            <span>{t("delete", { defaultValue: "Delete" })}</span>
          </ContextMenuItem>
        </ContextMenuWithButton>
      }
    />
  );
}

/**
 * One save in a folder, of any kind: its name and a line of detail, opening
 * what it points at. The menu edits its folders and takes it out of this one.
 * As in the sidebar, a save in several folders is only taken out of this one,
 * and stays in the rest. Only a save in just this folder is deleted, which
 * can't be undone, so that asks first.
 */
function SaveCard(props: {
  state: SeedBibleState;
  save: { id: string; categories: string[] };
  /** The folder this card is listed under. */
  folder: string;
  /** What the card is of, in its delete confirmation. */
  name: string;
  meta: ComponentChildren;
  /** What type of save it is, at a glance; the meta line says it in words. */
  icon: ComponentChildren;
  onOpen: () => void;
  onEdit: () => void;
  /** What it points at is gone, so it can't be opened, only removed. */
  unavailable?: boolean;
}) {
  const { state, save } = props;
  const { t } = useI18n();
  const inOtherFolders = save.categories.length > 1;
  const confirmDelete = () =>
    openConfirmDeleteModal(state.modals, {
      id: `delete-save-confirm-${save.id}`,
      title: { key: "delete-save-confirm-title", defaultValue: "Delete save?" },
      message: (t) =>
        t("delete-save-confirm-message", {
          reference: props.name,
          defaultValue: "Delete save for {{reference}}? This can't be undone.",
        }),
      onConfirm: () => state.saves.removeSave(save.id),
      failedMessage: (t) =>
        t("delete-save-failed", { defaultValue: "Couldn't delete the save." }),
      toast: state.app.toast,
    });

  return (
    // The pill and its menu are siblings inside the surface, because a
    // <button> cannot nest inside another one.
    <div
      className={`sb-content-save-row${
        props.unavailable ? " sb-content-save-row-unavailable" : ""
      }`}
    >
      <button
        type="button"
        className="sb-content-save"
        disabled={props.unavailable}
        onClick={props.onOpen}
      >
        {props.icon}
        <span className="sb-content-save-text">
          <span className="sb-content-save-name" dir="auto">
            {props.name}
          </span>
          <span className="sb-content-save-meta">{props.meta}</span>
        </span>
      </button>
      <ContextMenuWithButton
        buttonClassName="sb-content-save-menu"
        label={t("save-options", { defaultValue: "Save options" })}
      >
        <ContextMenuItem onClick={props.onEdit}>
          <MaterialIcon
            className="sb-context-menu-item-icon"
            aria-hidden="true"
          >
            edit
          </MaterialIcon>
          <span>{t("edit", { defaultValue: "Edit" })}</span>
        </ContextMenuItem>
        {inOtherFolders ? (
          <ContextMenuItem
            onClick={() =>
              runSaveChange(
                state,
                state.saves.removeSaveFromCategory(save.id, props.folder),
                t("remove-from-folder-failed", {
                  defaultValue: "Couldn't remove it from the folder.",
                })
              )
            }
          >
            <MaterialIcon
              className="sb-context-menu-item-icon"
              aria-hidden="true"
            >
              folder_delete
            </MaterialIcon>
            <span>
              {t("remove-from-folder", { defaultValue: "Remove from folder" })}
            </span>
          </ContextMenuItem>
        ) : (
          <ContextMenuItem onClick={confirmDelete}>
            <MaterialIcon
              className="sb-context-menu-item-icon"
              aria-hidden="true"
            >
              delete
            </MaterialIcon>
            <span>{t("delete", { defaultValue: "Delete" })}</span>
          </ContextMenuItem>
        )}
      </ContextMenuWithButton>
    </div>
  );
}

function SavePill(props: {
  state: SeedBibleState;
  save: Save;
  /** The folder this card is listed under. */
  folder: string;
  onOpenPassage: (target: TodayPassageTarget) => void;
}) {
  const { state, save } = props;
  const { language } = useI18n();
  const bookNames = state.today.bookNames.value;
  const verse = verseNumbersOf(save.verse)[0];
  const book = bookNames.get(save.bookId) ?? save.bookId;
  const translation = useTranslationShortName(
    state.bibleData,
    save.translationId
  );
  // The whole range, so two saves that start on the same verse don't look
  // like duplicates.
  const name = `${book} ${save.chapterNumber}${formatSaveVerse(save.verse)}`;

  return (
    <SaveCard
      state={state}
      save={save}
      folder={props.folder}
      name={name}
      icon={
        <SeedBibleIcon
          size={20}
          className="sb-content-save-icon sb-content-save-icon-scripture"
          role={undefined}
          aria-label={undefined}
          aria-hidden="true"
        />
      }
      meta={
        <>
          <span className="sb-content-save-translation">{translation}</span>
          <MetaSeparator />
          <span className="sb-content-save-date">
            {formatDate(save.createdAt, language, "short")}
          </span>
        </>
      }
      onOpen={() =>
        props.onOpenPassage({
          bookId: save.bookId,
          chapter: save.chapterNumber,
          verse,
          translationId: save.translationId,
        })
      }
      onEdit={() =>
        openSaveModalForLocation(state, {
          translationId: save.translationId,
          bookId: save.bookId,
          chapterNumber: save.chapterNumber,
          ...(save.verse !== undefined ? { verse: save.verse } : {}),
        })
      }
    />
  );
}

/** What a saved playlist's card is called, which is also what search matches. */
function savedPlaylistName(save: PlaylistSave, t: I18nHook["t"]): string {
  return (
    save.title ?? t("untitled-playlist", { defaultValue: "Untitled playlist" })
  );
}

/**
 * A saved playlist's card: the playlist icon, which screen readers hear as
 * "Playlist", its title and when it was saved. Showing it checks the playlist
 * for a new title, or for having been deleted, which says so in place of the
 * date.
 */
function SavedPlaylistPill(props: {
  state: SeedBibleState;
  save: PlaylistSave;
  /** The folder this card is listed under. */
  folder: string;
  onOpen: (save: PlaylistSave) => void;
}) {
  const { state, save } = props;
  const { t, language } = useI18n();
  useEffect(() => {
    state.saves.checkPlaylistSave(save);
  }, [save.id]);
  const unavailable = state.saves.isPlaylistSaveUnavailable(save.id);
  return (
    <SaveCard
      state={state}
      save={save}
      folder={props.folder}
      name={savedPlaylistName(save, t)}
      icon={
        <MaterialIcon
          className="sb-content-save-icon"
          role="img"
          aria-label={t("saved-playlist", { defaultValue: "Playlist" })}
        >
          queue_music
        </MaterialIcon>
      }
      meta={
        unavailable ? (
          t("playlist-no-longer-available", {
            defaultValue: "No longer available",
          })
        ) : (
          <span className="sb-content-save-date">
            {formatDate(save.createdAt, language, "short")}
          </span>
        )
      }
      unavailable={unavailable}
      onOpen={() => props.onOpen(save)}
      onEdit={() => openSaveModalForPlaylist(state, playlistOfSave(save))}
    />
  );
}

function BookmarkRow(props: {
  state: SeedBibleState;
  bookmark: Bookmark;
  /** "John 3", named in the bookmark's own translation. */
  chapterText: string;
  onOpenPassage: (target: TodayPassageTarget) => void;
}) {
  const { state, bookmark } = props;
  const { t } = useI18n();
  const translation = useTranslationShortName(
    state.bibleData,
    bookmark.translationId
  );

  return (
    <div className="sb-content-bookmark-row">
      <button
        type="button"
        className="sb-content-bookmark"
        onClick={() =>
          props.onOpenPassage({
            bookId: bookmark.bookId,
            chapter: bookmark.chapterNumber,
            translationId: bookmark.translationId,
          })
        }
      >
        <BookmarkGlyph colorId={bookmark.colorId} size={16} />
        {/* The save card's name and details styles, not BookmarkLabel's, so
            the two kinds of card read alike on this screen. */}
        <span className="sb-content-bookmark-text">
          <span className="sb-content-bookmark-name">{bookmark.name}</span>
          <span className="sb-content-bookmark-meta">
            <span className="sb-content-bookmark-chapter" dir="auto">
              {props.chapterText}
            </span>
            <MetaSeparator />
            <span className="sb-content-bookmark-translation">
              {translation}
            </span>
          </span>
        </span>
      </button>
      <ContextMenuWithButton
        buttonClassName="sb-content-save-menu"
        label={t("bookmark-options-named", {
          defaultValue: "Options for {{name}}",
          name: bookmark.name,
        })}
      >
        <ContextMenuItem onClick={() => openEditBookmarkModal(state, bookmark)}>
          <MaterialIcon
            className="sb-context-menu-item-icon"
            aria-hidden="true"
          >
            edit
          </MaterialIcon>
          <span>{t("edit", { defaultValue: "Edit" })}</span>
        </ContextMenuItem>
        <ContextMenuItem onClick={() => confirmDeleteBookmark(state, bookmark)}>
          <MaterialIcon
            className="sb-context-menu-item-icon"
            aria-hidden="true"
          >
            delete
          </MaterialIcon>
          <span>{t("delete", { defaultValue: "Delete" })}</span>
        </ContextMenuItem>
      </ContextMenuWithButton>
    </div>
  );
}

function ReadingPlanRow(props: {
  state: SeedBibleState;
  plan: ReadingPlanMetadata;
  onOpen: () => void;
  onEdit: () => void;
}) {
  const { state, plan } = props;
  const { t } = useI18n();
  const status = readingPlanStatusLabel(state.readingPlans, plan, t);
  const title =
    plan.title ?? t("untitled-reading-plan", { defaultValue: "Untitled plan" });
  const full =
    state.readingPlans.fullReadingPlans.value.find(
      (p) => p.recordName === plan.recordName && p.address === plan.address
    ) ?? null;

  return (
    // Laid out as a Discover row, like the playlists beside it, so a plan
    // reads the same way a playlist does on this screen.
    <li
      className="sb-discover-item sb-discover-item--row sb-content-plan"
      dir="auto"
      onClick={props.onOpen}
    >
      <HeroImageThumb url={plan.heroImageUrl} />
      <div className="sb-discover-item-main">
        <span className="sb-discover-item-title">{title}</span>
        {status ? (
          <span className="sb-content-plan-status">{status}</span>
        ) : null}
      </div>
      <ReadingPlanOptionsMenu
        readingPlans={state.readingPlans}
        plan={plan}
        // A draft isn't finished, so there's nothing to share yet.
        fullPlan={plan.status === "draft" ? null : full}
        onEdit={props.onEdit}
        modals={state.modals}
        app={state.app}
        toast={state.app.toast}
        buttonClassName="sb-discover-item-menu"
      />
    </li>
  );
}

/**
 * Where the user is with a plan, in a few words: "Draft" for one still being
 * written, "Not started" for one never begun, "Day 3 of 10" (or "2/5
 * sessions" for a self-paced read) while it is under way, and "Completed"
 * once every day is done.
 *
 * Progress is worked out from the full plan, which loads a moment after the
 * list. Until it has, a started plan has no status rather than a wrong one.
 */
function readingPlanStatusLabel(
  readingPlans: ReadingPlansManager,
  plan: ReadingPlanMetadata,
  t: ReturnType<typeof useI18n>["t"]
): string | null {
  if (plan.status === "draft") {
    return t("reading-plan-draft", { defaultValue: "Draft" });
  }
  const planId = formatReadingPlanId(plan.recordName, plan.address);
  const progress = latestReadingPlanProgress(
    readingPlans.userReadingPlanProgresses.value,
    planId
  );
  if (!progress) {
    return t("reading-plan-not-started", { defaultValue: "Not started" });
  }
  const full = readingPlans.fullReadingPlans.value.find(
    (p) => p.recordName === plan.recordName && p.address === plan.address
  );
  if (!full) {
    return null;
  }
  const nowMs = Date.now();
  const summary = summarizeCalendar(
    getReadingCalendar(full, progress, nowMs),
    nowMs,
    progress.timeZone
  );
  if (summary.totalDays > 0 && summary.doneDays === summary.totalDays) {
    return t("reading-plan-completed", { defaultValue: "Completed" });
  }
  if (progress.selfPaced) {
    return t("reading-plan-progress-sessions", {
      defaultValue: "{{done}}/{{total}} sessions",
      done: summary.doneDays,
      total: summary.totalDays,
    });
  }
  return t("plan-day-of", {
    defaultValue: "Day {{day}} of {{total}}",
    day: summary.nextDayNumber ?? summary.doneDays + 1,
    total: summary.totalDays,
  });
}

function SignInButton(props: { state: SeedBibleState }) {
  const { t } = useI18n();
  const signIn = async () => {
    try {
      await props.state.login.login();
    } catch (error) {
      console.error("Sign-in failed:", error);
    }
  };
  return (
    <Button
      variant="primary"
      shape="pill"
      className="sb-content-sign-in"
      onClick={() => void signIn()}
    >
      {t("log-in", { defaultValue: "Log in" })}
    </Button>
  );
}

/** Why the list is only what this device holds. */
type DeviceContentReason = "signed-out" | "offline" | "unreachable";

/**
 * Loads the notes and highlights again, with a spinner while it runs: the
 * reload is quiet, so without one a press would show nothing until it
 * finished.
 */
function RetryLoadButton(props: { state: SeedBibleState; className: string }) {
  const { t } = useI18n();
  const retrying = useSignal(false);
  const retry = () => {
    retrying.value = true;
    void props.state.yourContent.load({ force: true }).finally(() => {
      retrying.value = false;
    });
  };
  return (
    <Button
      shape="pill"
      className={props.className}
      loading={retrying.value}
      onClick={retry}
    >
      {t("try-again", { defaultValue: "Try again" })}
    </Button>
  );
}

/**
 * Says the list is only what this device holds: for a signed-out reader,
 * with a way to sign in; for a signed-in one who is offline, with no action,
 * since the list reloads by itself once the connection comes back; and for
 * a signed-in one who is online but whose account couldn't be read, with a
 * way to try again.
 */
function DeviceContentCard(props: {
  state: SeedBibleState;
  reason: DeviceContentReason;
}) {
  const { t } = useI18n();
  const { reason } = props;
  return (
    <section
      className="sb-content-device-card"
      aria-label={t("your-content-device-card-label", {
        defaultValue: "Where this content is saved",
      })}
    >
      <span className="sb-content-device-card-icon" aria-hidden="true">
        <MaterialIcon>
          {reason === "signed-out"
            ? "devices"
            : reason === "offline"
              ? "cloud_off"
              : "sync_problem"}
        </MaterialIcon>
      </span>
      <div className="sb-content-device-card-text">
        <p className="sb-content-device-card-title">
          {reason === "signed-out"
            ? t("your-content-device-only-title", {
                defaultValue: "Saved on this device only",
              })
            : t("your-content-device-only-offline-title", {
                defaultValue: "Showing content saved on this device",
              })}
        </p>
        <p className="sb-content-device-card-message">
          {reason === "signed-out"
            ? t("your-content-device-only", {
                defaultValue:
                  "Sign in to back up your notes, highlights and bookmarks, and to use saves, playlists and reading plans.",
              })
            : reason === "offline"
              ? t("your-content-device-only-offline", {
                  defaultValue:
                    "Connect to the internet to see everything in your account.",
                })
              : t("your-content-device-only-unreachable", {
                  defaultValue:
                    "Your account couldn't be reached, so some of your content may be missing.",
                })}
        </p>
      </div>
      {reason === "signed-out" ? <SignInButton state={props.state} /> : null}
      {reason === "unreachable" ? (
        <RetryLoadButton
          state={props.state}
          className="sb-content-device-retry"
        />
      ) : null}
    </section>
  );
}

/* ------------------------------------------------------------------ screen */

/**
 * The "Your content" screen (issue #1553): everything the reader has made —
 * annotations, highlights, saves, bookmarks, playlists, reading plans, branding
 * customizations, uploaded images and published extensions — in one place,
 * filtered by a search box and a dropdown.
 *
 * "All" shows the first few of each section with a "See all" that switches
 * the filter dropdown to that one section in full.
 */
export function YourContentPane(props: YourContentScreenProps) {
  const { state, onOpenPassage } = props;
  const {
    yourContent,
    saves,
    bookmarks,
    playlists,
    annotations,
    readingPlans,
    gallery,
    customizations,
    publishedExtensions,
  } = state;
  const { t, language } = useI18n();
  const userId = state.login.userId.value;
  const { customDomain } = useAppConfig();

  // Every open refreshes, so a verse highlighted or annotated in the reader
  // since the last visit shows up. It's quiet when content is already
  // loaded: the lists stay put instead of blanking to a spinner.
  useEffect(() => {
    void yourContent.load({ force: true });
  }, []);

  // Bookmarks load on their own when the user signs in or out; asking again
  // here retries one that failed then. Tracked so the Bookmarks filter can tell "none yet" from
  // "still loading" and "couldn't load" — the list is empty in all three.
  const bookmarksLoad = useSignal<"loading" | "loaded" | "failed">("loading");
  const loadBookmarks = () => {
    bookmarksLoad.value = "loading";
    bookmarks.ensureLoaded().then(
      (loaded) => {
        bookmarksLoad.value = loaded ? "loaded" : "failed";
      },
      () => {
        bookmarksLoad.value = "failed";
      }
    );
  };

  // Uploaded images, customizations, bookmarks and published extensions each
  // have their own store, not what `load` reads. Bookmarks are kept on the
  // device while signed out, so they load either way.
  useEffect(() => {
    if (userId) {
      void gallery.syncPhotos();
      void gallery.syncPrivatePhotos();
      void customizations.load();
      void publishedExtensions.load();
    }
    loadBookmarks();
  }, [userId]);

  // Highlights carry no words of their own, so searching them means reading
  // their chapters back. Kicked off on the first search rather than on open:
  // someone who never types costs nothing, and someone who does pays once.
  // Again when highlights arrive mid-search, which reads only the new ones.
  const searchingContent = yourContent.query.value.trim().length > 0;
  const highlightList = yourContent.highlights.value;
  useEffect(() => {
    if (searchingContent) {
      void yourContent.readHighlightVerseText();
    }
  }, [searchingContent, highlightList]);

  const filter = yourContent.filter.value;
  const status = yourContent.status.value;
  const source = yourContent.source.value;
  const rawQuery = yourContent.query.value;

  const needle = useComputed(() =>
    yourContent.query.value.trim().toLowerCase()
  ).value;

  const matches = contentMatcher(needle);

  const bookNames = state.today.bookNames.value;
  // A bookmark is named in its own translation, as in the sidebar and on
  // Today, rather than in the reader's like the rest of this screen: the same
  // bookmark should read the same wherever it shows.
  const bookmarkLocationText = useBookmarkLocationText(state);

  const visibleAnnotations = searchAnnotations(
    yourContent.annotations.value,
    matches,
    bookNames
  );
  // From the whole list, not the search's matches: a reply still goes with
  // its note when the search hides it.
  const ownReplyCounts = new Map<string, number>();
  for (const annotation of yourContent.annotations.value) {
    const noteId = annotation.data.replyTo;
    if (noteId) {
      ownReplyCounts.set(noteId, (ownReplyCounts.get(noteId) ?? 0) + 1);
    }
  }
  const visibleHighlights = searchHighlights(
    yourContent.highlights.value,
    matches,
    bookNames,
    yourContent.highlightVerseText.value
  );
  // In Bible order. The list arrives in the order the saves were made.
  const visibleSaves = saves.saves.value
    .filter((b) =>
      matches(
        ...referenceFields(
          bookNames,
          b.bookId,
          b.chapterNumber,
          verseNumbersOf(b.verse)
        )
      )
    )
    .sort(compareSaves);
  // Newest saved first. They follow a folder's passages, as in the sidebar.
  const visiblePlaylistSaves = saves.playlistSaves.value
    .filter((save) => matches(savedPlaylistName(save, t)))
    .sort(comparePlaylistSaves);
  const visibleSaveCount = visibleSaves.length + visiblePlaylistSaves.length;
  // One group per folder, in the sidebar's folder order. A save filed in
  // several folders shows in each, as it does in the sidebar. Folders with
  // nothing to show are left out.
  const saveFolders = (() => {
    const all = [...visibleSaves, ...visiblePlaylistSaves];
    const names = saves.categories.value.map((category) => category.name);
    for (const save of all) {
      for (const name of save.categories) {
        if (!names.includes(name)) {
          names.push(name);
        }
      }
    }
    return names
      .map((name) => ({
        name,
        saves: all.filter((save) => save.categories.includes(name)),
      }))
      .filter((folder) => folder.saves.length > 0);
  })();
  // Most recently moved first, as in the sidebar and on Today. The chapter
  // text is worked out once here and handed to the card, since each lookup
  // of a translation not yet loaded also starts a request for it.
  const visibleBookmarks = bookmarks.bookmarks.value
    .map((bookmark) => ({
      bookmark,
      chapterText: bookmarkLocationText(bookmark),
    }))
    .filter(({ bookmark, chapterText }) =>
      matches(bookmark.name, chapterText, bookmark.bookId)
    );
  const visiblePlaylists = playlists.userPlaylists.value.filter((p) =>
    matches(p.title, p.description)
  );
  // Newest first, like annotations. The list arrives in record order, which
  // is no order a reader would recognise.
  const visibleReadingPlans = readingPlans.userReadingPlans.value
    .filter((p) => matches(p.title, p.description))
    .sort((a, b) => b.createdAtMs - a.createdAtMs);
  const visibleCustomizations = userId
    ? customizations.customizations.value.filter((c) => matches(c.name))
    : [];
  // An image has no words to search, so any search hides them all.
  const visibleImages =
    userId && needle.length === 0
      ? [...gallery.photos.value, ...gallery.privatePhotos.value].sort(
          (a, b) => b.createdAtMs - a.createdAtMs
        )
      : [];

  const visibleExtensions = userId
    ? publishedExtensions.published.value.filter((extension) => {
        const { title, description } = publishedExtensionText(
          extension.meta,
          language
        );
        return matches(title, description, extension.meta.id);
      })
    : [];

  const { showing, limit, seeAll } = contentSections(filter, (section) => {
    yourContent.filter.value = section;
  });
  const filterLabel = (value: ContentFilter) => contentFilterLabel(value, t);

  const sectionCounts: Record<Exclude<ContentFilter, "all">, number> = {
    annotations: visibleAnnotations.length,
    highlights: visibleHighlights.length,
    saves: visibleSaveCount,
    bookmarks: visibleBookmarks.length,
    playlists: visiblePlaylists.length,
    "reading-plans": visibleReadingPlans.length,
    branding: visibleCustomizations.length,
    images: visibleImages.length,
    extensions: visibleExtensions.length,
  };

  /**
   * Nothing to show *for the filter that's selected*. Counting every section
   * instead would leave a chosen-but-empty section as a blank screen, because
   * the sections it isn't showing still had content.
   */
  const stillSearching =
    needle.length > 0 && yourContent.isReadingHighlightVerseText.value;

  // Only the Bookmarks filter waits on bookmarks: under "all" they are one
  // section among many, and simply appear when they arrive.
  const onBookmarksChip = filter === "bookmarks";
  const bookmarksPending = onBookmarksChip && bookmarksLoad.value === "loading";
  const bookmarksFailed =
    onBookmarksChip &&
    bookmarksLoad.value === "failed" &&
    sectionCounts.bookmarks === 0;

  // A signed-out user on a section that needs an account gets the sign-in
  // prompt in place of that section's empty message.
  const needsAccount = !userId && ACCOUNT_ONLY_SECTIONS.has(filter);
  // A signed-out list is always only this device's, so it says so wherever
  // it shows one; a signed-in list only once the account couldn't be reached.
  // Either way only once a list has loaded: beside a load error, the card
  // would describe content the screen just said it couldn't read.
  const showDeviceCard =
    status === "ready" && (userId ? source !== "account" : !needsAccount);
  const deviceReason: DeviceContentReason = !userId
    ? "signed-out"
    : source === "device-unreachable"
      ? "unreachable"
      : "offline";

  // Published extensions are waited on under "all" too, but only while
  // nothing else has turned up: otherwise someone whose only content is
  // extensions would be told they have nothing until the list arrives. A
  // failed list is reported under "all" as well, or it would look like none.
  const extensionsStatus = publishedExtensions.status.value;
  const extensionsShown =
    !!userId && (filter === "extensions" || filter === "all");
  const extensionsPending =
    extensionsShown &&
    (extensionsStatus === "loading" || extensionsStatus === "idle") &&
    (filter === "extensions" ||
      (status === "ready" &&
        Object.values(sectionCounts).every((count) => count === 0)));
  const extensionsFailed = extensionsShown && extensionsStatus === "error";

  // Private images are waited on the same way, and a failed list is reported.
  const imagesStatus = gallery.privatePhotosStatus.value;
  const imagesShown =
    !!userId &&
    needle.length === 0 &&
    (filter === "images" || filter === "all") &&
    gallery.privatePhotos.value.length === 0;
  const imagesPending =
    imagesShown &&
    imagesStatus === "loading" &&
    (filter === "images"
      ? sectionCounts.images === 0
      : status === "ready" &&
        Object.values(sectionCounts).every((count) => count === 0));
  const imagesFailed = imagesShown && imagesStatus === "failed";

  // A list that couldn't be read while the other could is reported under
  // "all" and its own section, or its empty section would read as none.
  const failedLists = yourContent.failedLists.value;
  const listFailed = (list: ContentList) =>
    status === "ready" &&
    failedLists.has(list) &&
    (filter === "all" || filter === list);
  const annotationsFailed = listFailed("annotations");
  const highlightsFailed = listFailed("highlights");

  const nothingToShow =
    status === "ready" &&
    !stillSearching &&
    !bookmarksPending &&
    !bookmarksFailed &&
    !needsAccount &&
    !extensionsPending &&
    !extensionsFailed &&
    !imagesPending &&
    !imagesFailed &&
    !annotationsFailed &&
    !highlightsFailed &&
    (filter === "all"
      ? Object.values(sectionCounts).every((count) => count === 0)
      : sectionCounts[filter] === 0);

  const emptyMessage = (): string => {
    if (needle.length > 0) {
      return t("your-content-no-matches", {
        defaultValue: "Nothing matches that search.",
      });
    }
    // The account wasn't read, so "you make will show up here" would tell
    // someone with content in it that they have none. `source` describes only
    // the notes and highlights; the other sections have their own stores,
    // which can't have read the account either while offline, but may have
    // when only the notes and highlights failed.
    const fromSource =
      filter === "all" || filter === "annotations" || filter === "highlights";
    const accountNotRead = fromSource
      ? source !== "account"
      : source === "device";
    if (userId && accountNotRead) {
      return t("your-content-empty-account-not-on-device", {
        defaultValue: "Nothing from your account is saved on this device yet.",
      });
    }
    switch (filter) {
      case "annotations":
        return t("your-content-empty-annotations", {
          defaultValue: "Notes you write will show up here.",
        });
      case "highlights":
        return t("your-content-empty-highlights", {
          defaultValue: "Verses you highlight will show up here.",
        });
      case "saves":
        return t("your-content-empty-saves", {
          defaultValue: "Passages and playlists you save will show up here.",
        });
      case "bookmarks":
        return t("bookmarks-empty", {
          defaultValue:
            "No bookmarks yet. Use the bookmark button above a chapter to place one.",
        });
      case "playlists":
        return t("your-content-empty-playlists", {
          defaultValue: "Playlists you create will show up here.",
        });
      case "reading-plans":
        return t("your-content-empty-reading-plans", {
          defaultValue: "Reading plans you create will show up here.",
        });
      case "branding":
        return t("your-content-empty-branding", {
          defaultValue: "Custom Branding you create will show up here.",
        });
      case "images":
        return t("your-images-empty", {
          defaultValue:
            "Images you save, and covers you upload for playlists and reading plans, will show up here.",
        });
      case "extensions":
        return t("your-content-empty-extensions", {
          defaultValue:
            "Extensions you publish to your account will show up here.",
        });
      case "all":
        return userId
          ? t("your-content-empty", {
              defaultValue:
                "Notes, highlights, bookmarks, saves, playlists and reading plans you make will show up here.",
            })
          : t("your-content-empty-signed-out", {
              defaultValue:
                "Notes, highlights and bookmarks you make will show up here.",
            });
    }
  };

  const needsAccountMessage = (): { title: string; hint: string } => {
    switch (filter) {
      case "saves":
      default:
        return {
          title: t("your-content-needs-account-saves", {
            defaultValue: "Saves need an account",
          }),
          hint: t("your-content-sign-in-saves", {
            defaultValue:
              "Sign in to save passages and find them again on any device.",
          }),
        };
      case "playlists":
        return {
          title: t("your-content-needs-account-playlists", {
            defaultValue: "Playlists need an account",
          }),
          hint: t("your-content-sign-in-playlists", {
            defaultValue:
              "Sign in to create playlists and play them on any device.",
          }),
        };
      case "reading-plans":
        return {
          title: t("your-content-needs-account-reading-plans", {
            defaultValue: "Reading plans need an account",
          }),
          hint: t("your-content-sign-in-reading-plans", {
            defaultValue:
              "Sign in to create reading plans and follow them on any device.",
          }),
        };
      case "branding":
        return {
          title: t("your-content-needs-account-branding", {
            defaultValue: "Custom branding needs an account",
          }),
          hint: t("your-content-sign-in-branding", {
            defaultValue:
              "Sign in to create custom branding for your playlists and reading plans.",
          }),
        };
      case "images":
        return {
          title: t("your-content-needs-account-images", {
            defaultValue: "Images need an account",
          }),
          hint: t("your-content-sign-in-images", {
            defaultValue:
              "Sign in to upload covers for your playlists and reading plans.",
          }),
        };
      case "extensions":
        return {
          title: t("your-content-needs-account-extensions", {
            defaultValue: "Published extensions need an account",
          }),
          hint: t("your-content-sign-in-extensions", {
            defaultValue:
              "Sign in to see and manage the extensions you've published.",
          }),
        };
    }
  };

  const needsAccountCopy = needsAccount ? needsAccountMessage() : null;

  return (
    <div className="sb-content-screen">
      <div className="sb-content-inner">
        <SearchBar
          className="sb-content-search"
          value={rawQuery}
          onInput={(value) => {
            yourContent.query.value = value;
          }}
          placeholder={t("search-placeholder", { defaultValue: "Search..." })}
          aria-label={t("search-your-content", {
            defaultValue: "Search your content",
          })}
        />

        <div className="sb-content-toolbar">
          <ContextMenuWithButton
            buttonClassName="sb-content-create"
            trigger={(menu) => (
              <Button
                {...menu}
                variant="primary"
                size="sm"
                shape="pill"
                icon="add"
              >
                {t("create-playlist", { defaultValue: "Create" })}
              </Button>
            )}
          >
            <ContextMenuItem onClick={props.onCreatePlaylist}>
              <MaterialIcon className="sb-context-menu-item-icon">
                queue_music
              </MaterialIcon>
              {t("create-playlist-menu-item", { defaultValue: "Playlist" })}
            </ContextMenuItem>
            {/* Both save to the user's account, so a signed-out user can't
                keep what they make. */}
            {userId ? (
              <ContextMenuItem onClick={props.onCreateReadingPlan}>
                <MaterialIcon className="sb-context-menu-item-icon">
                  menu_book
                </MaterialIcon>
                {t("create-reading-plan-menu-item", {
                  defaultValue: "Reading Plan",
                })}
              </ContextMenuItem>
            ) : null}
            {/* A Custom Branding's own domain can't make a studio (CasualOS
                only allows that from Seed Bible's own site), and its accounts
                are separate anyway, so brandings are made on the main site. */}
            {customDomain ? (
              <ContextMenuItem
                onClick={() => {
                  window.open(
                    `${customDomain.mainSiteOrigin}/?content=open`,
                    "_blank",
                    "noopener,noreferrer"
                  );
                }}
                aria-label={t("create-custom-branding-on-main-site", {
                  site: new URL(customDomain.mainSiteOrigin).hostname,
                  defaultValue: "Custom Branding (opens {{site}})",
                })}
              >
                <MaterialIcon className="sb-context-menu-item-icon">
                  palette
                </MaterialIcon>
                {t("create-custom-branding-menu-item", {
                  defaultValue: "Custom Branding",
                })}
                <MaterialIcon className="sb-content-create-external-icon">
                  open_in_new
                </MaterialIcon>
              </ContextMenuItem>
            ) : userId ? (
              <ContextMenuItem onClick={props.onCreateCustomization}>
                <MaterialIcon className="sb-context-menu-item-icon">
                  palette
                </MaterialIcon>
                {t("create-custom-branding-menu-item", {
                  defaultValue: "Custom Branding",
                })}
              </ContextMenuItem>
            ) : null}
          </ContextMenuWithButton>

          <span className="sb-content-toolbar-divider" aria-hidden="true" />

          <Select
            size="sm"
            className="sb-content-filters"
            aria-label={t("your-content-filters", {
              defaultValue: "Filter your content",
            })}
            value={filter}
            onValueChange={(value) => {
              yourContent.filter.value = value as ContentFilter;
            }}
          >
            {CONTENT_FILTERS.filter(
              // The selected section stays listed even when locked (it was
              // picked before signing out), or the dropdown would show blank.
              (value) =>
                !!userId ||
                !ACCOUNT_ONLY_SECTIONS.has(value) ||
                value === filter
            ).map((value) => (
              <option key={value} value={value}>
                {filterLabel(value)}
              </option>
            ))}
          </Select>
        </div>

        {status === "loading" ||
        stillSearching ||
        bookmarksPending ||
        extensionsPending ||
        imagesPending ? (
          <LoadingStatus size="pill" className="sb-content-loading">
            {t("loading-your-content", {
              defaultValue: "Gathering your content…",
            })}
          </LoadingStatus>
        ) : null}

        {status === "error" ? (
          <div className="sb-content-status">
            <p>
              {t("your-content-load-failed", {
                defaultValue: "Your content couldn't be loaded.",
              })}
            </p>
            <Button
              shape="pill"
              className="sb-content-retry"
              onClick={() => void yourContent.load({ force: true })}
            >
              {t("try-again", { defaultValue: "Try again" })}
            </Button>
          </div>
        ) : null}

        {imagesFailed ? (
          <PrivatePhotosFailed
            onRetry={() => void gallery.syncPrivatePhotos()}
          />
        ) : null}

        {bookmarksFailed ? (
          <div className="sb-content-status">
            <p>
              {t("bookmarks-load-failed", {
                defaultValue: "Couldn't load your bookmarks. Please try again.",
              })}
            </p>
            <Button
              shape="pill"
              className="sb-content-retry"
              onClick={loadBookmarks}
            >
              {t("try-again", { defaultValue: "Try again" })}
            </Button>
          </div>
        ) : null}

        {extensionsFailed ? (
          <div className="sb-content-status">
            <p>
              {t("published-extensions-load-failed", {
                defaultValue:
                  "Couldn't load your published extensions. Please try again.",
              })}
            </p>
            <Button
              shape="pill"
              className="sb-content-retry"
              onClick={() => void publishedExtensions.load()}
            >
              {t("try-again", { defaultValue: "Try again" })}
            </Button>
          </div>
        ) : null}

        {annotationsFailed ? (
          <div className="sb-content-status sb-content-annotations-failed">
            <p>
              {t("your-content-annotations-load-failed", {
                defaultValue:
                  "Couldn't load your annotations. Please try again.",
              })}
            </p>
            <RetryLoadButton state={state} className="sb-content-retry" />
          </div>
        ) : null}

        {highlightsFailed ? (
          <div className="sb-content-status sb-content-highlights-failed">
            <p>
              {t("your-content-highlights-load-failed", {
                defaultValue:
                  "Couldn't load your highlights. Please try again.",
              })}
            </p>
            <RetryLoadButton state={state} className="sb-content-retry" />
          </div>
        ) : null}

        {showDeviceCard ? (
          <DeviceContentCard state={state} reason={deviceReason} />
        ) : null}

        {nothingToShow ? (
          <p className="sb-content-status">{emptyMessage()}</p>
        ) : null}

        {needsAccountCopy ? (
          <EmptyState
            size="panel"
            className="sb-content-needs-account"
            title={needsAccountCopy.title}
            action={<SignInButton state={state} />}
          >
            {needsAccountCopy.hint}
          </EmptyState>
        ) : null}

        {showing("annotations") && visibleAnnotations.length > 0 ? (
          <section className="sb-content-section">
            <SectionHeader
              title={t("annotations", { defaultValue: "Annotations" })}
              onSeeAll={seeAll("annotations", visibleAnnotations)}
            />
            <div className="sb-content-annotations">
              {visibleAnnotations
                .slice(0, limit(visibleAnnotations))
                .map((annotation) => (
                  <OwnAnnotationCard
                    key={annotation.id}
                    state={state}
                    annotation={annotation}
                    ownReplyCount={ownReplyCounts.get(annotation.id) ?? 0}
                    onOpenThread={() =>
                      props.onOpenAnnotationThread(annotation)
                    }
                    onEdit={() => props.onEditAnnotation(annotation)}
                    onDelete={async () => {
                      // Drop it from the list straight away — waiting on the
                      // server would leave a deleted note on screen. If the
                      // delete then fails, put it back rather than showing a
                      // note as gone that is still there.
                      yourContent.removeAnnotation(annotation.id);
                      try {
                        await annotations.deleteAnnotationAndRefresh(
                          annotation
                        );
                      } catch (error) {
                        yourContent.restoreAnnotation(annotation);
                        throw error;
                      }
                    }}
                  />
                ))}
            </div>
          </section>
        ) : null}

        {showing("highlights") && visibleHighlights.length > 0 ? (
          <section className="sb-content-section">
            <SectionHeader
              title={t("highlights", { defaultValue: "Highlights" })}
              onSeeAll={seeAll("highlights", visibleHighlights)}
            />
            <div className="sb-content-highlights">
              {visibleHighlights
                .slice(0, limit(visibleHighlights))
                .map((stored, index) => (
                  <OwnHighlightRow
                    onClear={async () => {
                      // Same optimistic pattern as deleting an annotation
                      // above: drop it now so a cleared highlight does not sit
                      // on screen waiting for the server, and put it back if
                      // the call fails.
                      yourContent.removeHighlight(stored);
                      try {
                        await state.highlights.unhighlightVerse(
                          stored.translationId,
                          stored.bookId,
                          stored.chapterNumber,
                          stored.highlight.verse
                        );
                      } catch (error) {
                        yourContent.restoreHighlight(stored);
                        throw error;
                      }
                    }}
                    key={`${stored.translationId}/${stored.bookId}/${stored.chapterNumber}/${index}`}
                    state={state}
                    stored={stored}
                    onOpenPassage={onOpenPassage}
                  />
                ))}
            </div>
          </section>
        ) : null}

        {showing("bookmarks") && visibleBookmarks.length > 0 ? (
          <section className="sb-content-section">
            <SectionHeader
              title={t("bookmarks", { defaultValue: "Bookmarks" })}
              onSeeAll={seeAll("bookmarks", visibleBookmarks)}
            />
            <div className="sb-content-bookmarks">
              {visibleBookmarks
                .slice(0, limit(visibleBookmarks))
                .map(({ bookmark, chapterText }) => (
                  <BookmarkRow
                    key={bookmark.id}
                    state={state}
                    bookmark={bookmark}
                    chapterText={chapterText}
                    onOpenPassage={onOpenPassage}
                  />
                ))}
            </div>
          </section>
        ) : null}

        {showing("saves") && visibleSaveCount > 0 ? (
          <section className="sb-content-section">
            <SectionHeader
              title={t("saves", { defaultValue: "Saves" })}
              onSeeAll={
                filter === "all" &&
                saveFolders.some(
                  (folder) => folder.saves.length > PREVIEW_LIMIT
                )
                  ? () => {
                      yourContent.filter.value = "saves";
                    }
                  : undefined
              }
            />
            {saveFolders.map((folder) => (
              <div key={folder.name} className="sb-content-save-folder">
                <h4 className="sb-content-save-folder-title" dir="auto">
                  <MaterialIcon aria-hidden="true">folder</MaterialIcon>
                  <span className="sb-content-save-folder-name">
                    {folder.name}
                  </span>
                  <span className="sb-content-save-folder-size">
                    {folder.saves.length}
                  </span>
                </h4>
                <div className="sb-content-saves">
                  {folder.saves
                    .slice(0, limit(folder.saves))
                    .map((b) =>
                      b.type === "playlist" ? (
                        <SavedPlaylistPill
                          key={b.id}
                          state={state}
                          save={b}
                          folder={folder.name}
                          onOpen={props.onOpenSavedPlaylist}
                        />
                      ) : (
                        <SavePill
                          key={b.id}
                          state={state}
                          save={b}
                          folder={folder.name}
                          onOpenPassage={onOpenPassage}
                        />
                      )
                    )}
                </div>
              </div>
            ))}
          </section>
        ) : null}

        {showing("playlists") && visiblePlaylists.length > 0 ? (
          <section className="sb-content-section">
            <SectionHeader
              title={t("playlists", { defaultValue: "Playlists" })}
              onSeeAll={seeAll("playlists", visiblePlaylists)}
            />
            <ul className="sb-discover-list">
              {visiblePlaylists.slice(0, limit(visiblePlaylists)).map((p) => (
                <PlaylistRow
                  key={p.id}
                  playlist={p}
                  playlists={playlists}
                  modals={state.modals}
                  app={state.app}
                  onPlay={props.onPlayPlaylist}
                  onEdit={props.onEditPlaylist}
                />
              ))}
            </ul>
          </section>
        ) : null}

        {showing("reading-plans") && visibleReadingPlans.length > 0 ? (
          <section className="sb-content-section">
            <SectionHeader
              title={t("reading-plans", { defaultValue: "Reading plans" })}
              onSeeAll={seeAll("reading-plans", visibleReadingPlans)}
            />
            <ul className="sb-discover-list">
              {visibleReadingPlans
                .slice(0, limit(visibleReadingPlans))
                .map((plan) => (
                  <ReadingPlanRow
                    key={formatReadingPlanId(plan.recordName, plan.address)}
                    state={state}
                    plan={plan}
                    onOpen={() => props.onOpenReadingPlan(plan)}
                    onEdit={() => props.onEditReadingPlan(plan)}
                  />
                ))}
            </ul>
          </section>
        ) : null}

        {showing("branding") && visibleCustomizations.length > 0 ? (
          <section className="sb-content-section">
            <SectionHeader
              title={t("branding", { defaultValue: "Branding" })}
              onSeeAll={seeAll("branding", visibleCustomizations)}
            />
            <ul className="sb-cz-card-list">
              {visibleCustomizations
                .slice(0, limit(visibleCustomizations))
                .map((customization) => (
                  <CustomizationCard
                    key={customization.id}
                    state={state}
                    customization={customization}
                    onOpen={() => props.onEditCustomization(customization.id)}
                  />
                ))}
            </ul>
          </section>
        ) : null}

        {showing("images") && visibleImages.length > 0 ? (
          <section className="sb-content-section">
            <SectionHeader
              title={t("images", { defaultValue: "Images" })}
              onSeeAll={seeAll("images", visibleImages)}
            />
            <UserImagesGrid
              state={state}
              photos={visibleImages.slice(0, limit(visibleImages))}
            />
          </section>
        ) : null}

        {showing("extensions") && visibleExtensions.length > 0 ? (
          <section className="sb-content-section">
            <SectionHeader
              title={t("extensions", { defaultValue: "Extensions" })}
              onSeeAll={seeAll("extensions", visibleExtensions)}
            />
            <PublishedExtensionsList
              state={state}
              extensions={visibleExtensions.slice(0, limit(visibleExtensions))}
            />
          </section>
        ) : null}
      </div>
    </div>
  );
}
