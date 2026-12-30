import { useLayoutEffect } from "preact/hooks";
import { useI18n } from "../../i18n/I18nManager";
import type { Playlist } from "../../managers/PlaylistManager";
import {
  ContextMenuItem,
  ContextMenuWithButton,
} from "../ContextMenu/ContextMenu";
import { MaterialIcon } from "../icons";
import {
  PlaylistOverview,
  PlaylistStepRow,
} from "../PlaylistOverview/PlaylistOverview";
import { IconButton } from "../IconButton/IconButton";
import { SaveStarIcon, savePlaylistLabel } from "../Tabs/Tabs";

/**
 * On `<html>` while a signed-in reader's playlist page is still the server's,
 * which says Start Reading whether or not they're partway through. Starting
 * would replace their saved place, so index.html ignores clicks on it until
 * the app has loaded and knows.
 */
export const EARLY_PLAYLIST_ATTR = "data-sb-early-playlist";

/**
 * What a playlist's link (or its play button) opens on, filling the screen:
 * the playlist's overview, with a Start Reading button that starts it, Save
 * and Share at the top, and for its owner a menu to edit or delete it. When
 * the user is partway through it, the button is Continue Reading instead,
 * beside a Start over button.
 */
export function PlaylistPagePane(props: {
  playlist: Playlist;
  authorName: string | null;
  /** A book's name in the reader's translation, for the scripture items. */
  resolveBookName: (bookId: string) => string;
  onStart: () => void;
  /** The address of its first step playing, which `onStart` opens. */
  startHref?: string;
  /** Given when the user is partway through; picks up where they left off. */
  onContinue?: () => void;
  /** The address of the step `onContinue` opens. */
  continueHref?: string;
  /** The item they're partway through, highlighted in the list. */
  resumeItemIndex?: number | null;
  /**
   * While the user's play history is still loading, so whether they're
   * partway through isn't known yet: the button waits rather than saying
   * Start Reading and then changing.
   */
  progressLoading?: boolean;
  onBack: () => void;
  /** Whether the playlist is in the user's saves; fills the star. */
  isSaved: boolean;
  /** Files the playlist in the user's saves, or edits its folders. */
  onSave: () => void;
  onShare: () => void;
  /** Given only to the playlist's owner. */
  onEdit?: () => void;
  onDelete?: () => void;
}) {
  const { playlist, resolveBookName } = props;
  const { t } = useI18n();
  useLayoutEffect(() => {
    document.documentElement.removeAttribute(EARLY_PLAYLIST_ATTR);
  }, []);

  return (
    <PlaylistOverview
      title={
        playlist.title ??
        t("untitled-playlist", { defaultValue: "Untitled playlist" })
      }
      backLabel={t("back", { defaultValue: "Back" })}
      onBack={props.onBack}
      headerActions={
        <>
          <IconButton
            size="lg"
            className={`sb-playlist-page-back sb-playlist-page-save${
              props.isSaved ? " sb-playlist-page-save-saved" : ""
            }`}
            icon={
              <SaveStarIcon isSaved={props.isSaved} size={24} dashedWhenEmpty />
            }
            label={savePlaylistLabel(t, props.isSaved)}
            onClick={props.onSave}
          />
          <IconButton
            size="lg"
            className="sb-playlist-page-back sb-playlist-page-share"
            icon="share"
            label={t("share", { defaultValue: "Share" })}
            onClick={props.onShare}
          />
          {props.onEdit || props.onDelete ? (
            <ContextMenuWithButton
              buttonClassName="sb-playlist-page-menu"
              size="lg"
              label={t("playlist-options", {
                defaultValue: "Playlist options",
              })}
            >
              {props.onEdit ? (
                <ContextMenuItem onClick={props.onEdit}>
                  <MaterialIcon className="sb-context-menu-item-icon">
                    edit
                  </MaterialIcon>
                  {t("edit", { defaultValue: "Edit" })}
                </ContextMenuItem>
              ) : null}
              {props.onDelete ? (
                <ContextMenuItem
                  className="sb-context-menu-item--danger"
                  onClick={props.onDelete}
                >
                  <MaterialIcon className="sb-context-menu-item-icon">
                    delete
                  </MaterialIcon>
                  {t("delete-playlist", { defaultValue: "Delete" })}
                </ContextMenuItem>
              ) : null}
            </ContextMenuWithButton>
          ) : null}
        </>
      }
      heroImageUrl={playlist.heroImageUrl ?? null}
      authorName={props.authorName}
      description={playlist.description?.trim() || null}
      items={playlist.items}
      action={
        props.onContinue
          ? {
              label: t("continue-reading", {
                defaultValue: "Continue Reading",
              }),
              onClick: props.onContinue,
              href: props.continueHref,
            }
          : {
              label: t("start-reading", { defaultValue: "Start Reading" }),
              onClick: props.onStart,
              href: props.startHref,
              disabled: playlist.items.length === 0,
              loading: props.progressLoading,
            }
      }
      secondaryAction={
        props.onContinue
          ? {
              label: t("playlist-page-start-over", {
                defaultValue: "Start over",
              }),
              onClick: props.onStart,
              href: props.startHref,
            }
          : null
      }
    >
      {playlist.items.map((item, index) => (
        <PlaylistStepRow
          key={index}
          item={item}
          resolveBookName={resolveBookName}
          current={index === props.resumeItemIndex}
          ariaCurrent={index === props.resumeItemIndex ? "step" : undefined}
        />
      ))}
    </PlaylistOverview>
  );
}
