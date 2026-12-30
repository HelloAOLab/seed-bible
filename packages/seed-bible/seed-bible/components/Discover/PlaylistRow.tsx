import { i18n, useI18n } from "../../i18n";
import type { ModalManager } from "../../managers/ModalManager";
import type {
  FinishedPlaylist,
  Playlist,
  PlaylistManager,
} from "../../managers/PlaylistManager";
import type { AppState } from "../../managers/SeedBibleStateManager";
import {
  EMBED_CUSTOMIZATION_QUERY_PARAM,
  type EmbedThemeChoice,
} from "../../managers/EmbedMode";
import { openLinkShareModal } from "../ShareModal/openLinkShareModal";
import { HeroImageThumb } from "../HeroImageField/HeroImageField";
import { ExpandableText } from "../ExpandableText/ExpandableText";
import {
  ContextMenuItem,
  ContextMenuWithButton,
} from "../ContextMenu/ContextMenu";
import { MaterialIcon } from "../icons";
import { openConfirmDeleteModal } from "../ConfirmDeleteModal/ConfirmDeleteModal";
import { IconButton } from "../IconButton/IconButton";

/**
 * One playlist in a `sb-discover-list`: title, description, a play button,
 * and a menu offering share, edit and delete. A cover thumbnail is shown
 * only when the playlist has one.
 *
 * Used by the profile screen's "Your content" and by friends' playlists in
 * Discover, so a playlist reads the same wherever it is listed. It renders an
 * `<li>`, so a caller has to wrap it in that list.
 */
export function PlaylistRow(props: {
  playlist: Playlist;
  playlists: PlaylistManager;
  modals: ModalManager;
  app: AppState;
  /** Theme presets its share window's Embed offers besides System. */
  embedThemes: { readonly value: readonly EmbedThemeChoice[] } | undefined;
  /**
   * Play and Edit each replace what is on screen — playback takes over, and
   * editing opens the Discover pane beside the reader. A caller showing this
   * row in a fullscreen pane therefore has to close itself first, so it can
   * pass its own handler. Both default to acting on the manager directly,
   * which is what the Discover list wants. Share and delete need no such
   * hook: neither navigates anywhere.
   */
  onPlay?: (playlist: Playlist) => void;
  onEdit?: (playlist: Playlist) => void;
  /** Someone else's playlist: Share stays, Edit and Delete don't. */
  readOnly?: boolean;
}) {
  const { playlist, playlists, modals, app } = props;
  const { t } = useI18n();
  const play =
    props.onPlay ?? ((target: Playlist) => playlists.openPlaylistPage(target));
  const edit =
    props.onEdit ?? ((target: Playlist) => playlists.editPlaylist(target));
  return (
    <li
      className="sb-discover-item sb-discover-item--row sb-playlist-item"
      dir="auto"
      onClick={() => play(playlist)}
    >
      {playlist.heroImageUrl ? (
        <HeroImageThumb url={playlist.heroImageUrl} />
      ) : null}
      <div className="sb-discover-item-main">
        <span className="sb-discover-item-title">
          {playlist.title ??
            t("untitled-playlist", {
              defaultValue: "Untitled playlist",
            })}
        </span>
        {playlist.description ? (
          <ExpandableText
            className="sb-discover-item-description"
            readMoreLabel={t("read-more", {
              defaultValue: "Read more",
            })}
            readLessLabel={t("read-less", {
              defaultValue: "Read less",
            })}
          >
            {playlist.description}
          </ExpandableText>
        ) : null}
      </div>
      <IconButton
        size="sm"
        className="sb-discover-item-play"
        icon="play_arrow"
        label={t("play-playlist", {
          defaultValue: "Play playlist",
        })}
        onClick={(e) => {
          e.stopPropagation();
          play(playlist);
        }}
      />
      <ContextMenuWithButton
        buttonClassName="sb-discover-item-menu"
        label={t("playlist-options", {
          defaultValue: "Playlist options",
        })}
        onClick={(e) => e.stopPropagation()}
      >
        <ContextMenuItem
          onClick={(e) => {
            e.stopPropagation();
            openPlaylistShareModal({
              playlist,
              playlists,
              modals,
              app,
              embedThemes: props.embedThemes,
            });
          }}
        >
          <MaterialIcon className="sb-context-menu-item-icon">
            share
          </MaterialIcon>
          {t("share", { defaultValue: "Share" })}
        </ContextMenuItem>
        {props.readOnly ? null : (
          <>
            <ContextMenuItem
              onClick={(e) => {
                e.stopPropagation();
                edit(playlist);
              }}
            >
              <MaterialIcon className="sb-context-menu-item-icon">
                edit
              </MaterialIcon>
              {t("edit", { defaultValue: "Edit" })}
            </ContextMenuItem>
            <ContextMenuItem
              className="sb-context-menu-item--danger"
              onClick={(e) => {
                e.stopPropagation();
                openDeletePlaylistConfirm(
                  modals,
                  playlists,
                  playlist,
                  app.toast
                );
              }}
            >
              <MaterialIcon className="sb-context-menu-item-icon">
                delete
              </MaterialIcon>
              {t("delete-playlist", { defaultValue: "Delete" })}
            </ContextMenuItem>
          </>
        )}
      </ContextMenuWithButton>
    </li>
  );
}

/**
 * Opens the delete-playlist confirmation modal. `onDeleted` runs once it's
 * gone, for a caller showing the playlist itself.
 */
export function openDeletePlaylistConfirm(
  modals: ModalManager,
  playlists: PlaylistManager,
  playlist: Playlist,
  toast: AppState["toast"],
  onDeleted?: () => void
) {
  openConfirmDeleteModal(modals, {
    id: `delete-playlist-confirm-${playlist.id}`,
    title: {
      key: "delete-playlist-confirm-title",
      defaultValue: "Delete playlist?",
    },
    message: (t) =>
      t("delete-playlist-confirm-message", {
        title:
          playlist.title ??
          t("untitled-playlist", { defaultValue: "Untitled playlist" }),
        defaultValue: 'Delete "{{title}}"? This can\'t be undone.',
      }),
    onConfirm: async () => {
      await playlists.deletePlaylist(playlist);
      onDeleted?.();
    },
    failedMessage: (t) =>
      t("delete-playlist-failed", {
        defaultValue: "Couldn't delete the playlist.",
      }),
    toast,
  });
}

/**
 * Opens the share sheet for a playlist. Starting a session from it plays the
 * playlist in that session, for everyone who joins.
 */
export function openPlaylistShareModal(options: {
  playlist: FinishedPlaylist;
  playlists: PlaylistManager;
  modals: ModalManager;
  app: AppState;
  /** Theme presets its Embed offers besides System. */
  embedThemes: { readonly value: readonly EmbedThemeChoice[] } | undefined;
}) {
  const { playlist, playlists, modals, app } = options;
  const url = playlists.getPlaylistShareUrl(playlist);
  const pageUrl = new URL(url);
  openLinkShareModal({
    id: `share-playlist-${playlist.recordName}-${playlist.id}`,
    modals,
    app,
    url,
    title:
      playlist.title ??
      i18n.t("untitled-playlist", { defaultValue: "Untitled playlist" }),
    kind: "playlist",
    copyTitle: i18n.t("share-copy-playlist-link", {
      defaultValue: "Copy playlist link",
    }),
    copiedMessage: i18n.t("playlist-url-copied", {
      defaultValue: "Playlist URL copied to clipboard",
    }),
    copyFailedMessage: i18n.t("playlist-url-copy-failed", {
      defaultValue: "Couldn't copy the playlist link",
    }),
    onSessionStarted: () => playSharedPlaylist(playlists, playlist),
    // The playlist's page, which an embed's visitors start it from, in the
    // same Custom Branding as the link.
    embed: {
      url: pageUrl,
      customizationLocator: pageUrl.searchParams.get(
        EMBED_CUSTOMIZATION_QUERY_PARAM
      ),
      themes: options.embedThemes,
    },
  });
}

/**
 * What starting a session from a playlist's share window does: plays it
 * rather than opening its page, so everyone who joins lands in the playlist
 * itself. Shared from the finished page, that page would otherwise stay over
 * the new session's playback. Shared while it's already playing, it carries
 * on from the current step instead of starting over.
 */
export function playSharedPlaylist(
  playlists: PlaylistManager,
  playlist: FinishedPlaylist
): void {
  playlists.dismissFinishedPlaylist();
  const playing = playlists.playing.peek()?.playlists.peek()[0];
  const alreadyPlaying =
    playing !== undefined &&
    "recordName" in playing &&
    playing.recordName === playlist.recordName &&
    playing.id === playlist.id;
  if (!alreadyPlaying) {
    playlists.startPlaying(playlist);
  }
}
