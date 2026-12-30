import "./lazyPlaylistEditor.css";
import type { ComponentProps } from "preact";
import { useI18n } from "../../i18n/I18nManager";
import type { PlaylistManager } from "../../managers/PlaylistManager";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import { createLazyUi, LazyScreenNotice } from "../LazyScreen/LazyScreen";

type PlaylistEditorUi = typeof import("./playlistEditorUi");

export const playlistEditorUi = createLazyUi<PlaylistEditorUi>(
  "playlist_editor",
  () => import("./playlistEditorUi")
);

function PlaylistEditorNotice(props: { playlists: PlaylistManager }) {
  const { t } = useI18n();
  return (
    <LazyScreenNotice
      ui={playlistEditorUi}
      failedTitle={t("playlist-editor-load-failed-title", {
        defaultValue: "Couldn't open the playlist editor",
      })}
      onClose={() => props.playlists.leaveEditorKeepingDraft()}
      closeWhileLoading
    />
  );
}

/** The editor's side pane, with its Save button at the foot. */
export function LazyPlaylistEditorPanel(
  props: Omit<
    ComponentProps<PlaylistEditorUi["PlaylistEditorPanel"]>,
    "footerActions"
  > & { state: SeedBibleState }
) {
  const { state, ...panelProps } = props;
  const ui = playlistEditorUi.use();
  return ui ? (
    <ui.PlaylistEditorPanel
      {...panelProps}
      footerActions={<ui.PublishButton state={state} />}
    />
  ) : (
    <PlaylistEditorNotice playlists={props.playlists} />
  );
}

/**
 * A reader tab, with the editor over it while `editing`. Until the editor
 * loads, desktop keeps showing the reader, since the side pane says what's
 * happening; a phone has no side pane, so the notice takes the reader's place.
 *
 * Wraps the reader even when nothing is being edited, so that waiting for the
 * editor changes nothing around the reader and doesn't remount it.
 */
export function LazyPlaylistEditorWorkspace(
  props: Omit<
    ComponentProps<PlaylistEditorUi["PlaylistEditorWorkspace"]>,
    "compact"
  > & { editing: boolean }
) {
  const { editing, state, children } = props;
  const ui = playlistEditorUi.use(editing);
  const compact = editing && state.app.isCompactPlaylistEditor.value;
  if (editing && ui) {
    return (
      <ui.PlaylistEditorWorkspace state={state} compact={compact}>
        {children}
      </ui.PlaylistEditorWorkspace>
    );
  }
  return (
    <div
      className={`sb-pane-reader-outer${
        compact ? " sb-playlist-editor-waiting" : ""
      }`}
    >
      {children}
      {compact ? <PlaylistEditorNotice playlists={state.playlists} /> : null}
    </div>
  );
}

export function LazyPlaylistEditorToolbarStack(
  props: ComponentProps<PlaylistEditorUi["PlaylistEditorToolbarStack"]>
) {
  const ui = playlistEditorUi.use();
  return ui ? <ui.PlaylistEditorToolbarStack {...props} /> : null;
}

export function LazyPlaylistStepNoteSheet(
  props: ComponentProps<PlaylistEditorUi["PlaylistStepNoteSheet"]>
) {
  const ui = playlistEditorUi.use();
  return ui ? <ui.PlaylistStepNoteSheet {...props} /> : null;
}

export function LazyPlaylistReaderHint() {
  const ui = playlistEditorUi.use();
  return ui ? <ui.PlaylistReaderHint /> : null;
}
