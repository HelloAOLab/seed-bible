import "./lazyPlaylistEditor.css";
import { signal } from "@preact/signals";
import type { ComponentProps } from "preact";
import { useEffect } from "preact/hooks";
import { captureEvent } from "../../managers/Utils";
import { useI18n } from "../../i18n/I18nManager";
import type { PlaylistManager } from "../../managers/PlaylistManager";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import { Button } from "../Button/Button";
import { retryChunkImport } from "../CreateAnnotationForm/retryChunkImport";
import { EmptyState } from "../EmptyState/EmptyState";
import { LoadingStatus } from "../LoadingStatus/LoadingStatus";

type PlaylistEditorUi = typeof import("./playlistEditorUi");

// Signals rather than `lazy()` and `<Suspense>`: the editor is spread over the
// side pane, the reader and the toolbar, which all have to switch together, and
// a Suspense boundary would remount the reader once more than it does now.
const editorUi = signal<PlaylistEditorUi | null>(null);
const loadFailed = signal(false);
let loading: Promise<void> | null = null;

/** Downloads the editor, if it hasn't been already. Never rejects. */
export function loadPlaylistEditor(isRetry = false): Promise<void> {
  if (editorUi.peek()) {
    return Promise.resolve();
  }
  if (!loading) {
    loadFailed.value = false;
    const load = () => import("./playlistEditorUi");
    loading = (isRetry ? retryChunkImport(load) : load())
      .then((ui) => {
        editorUi.value = ui;
      })
      .catch((error: unknown) => {
        console.error("Failed to load the playlist editor:", error);
        captureEvent("playlist_editor_load_failed", {
          online: navigator.onLine,
          retry: isRetry,
          error: error instanceof Error ? error.message : String(error),
        });
        loadFailed.value = true;
      })
      .finally(() => {
        loading = null;
      });
  }
  return loading;
}

/** The editor's components, loading them once `needed`; null until then. */
function usePlaylistEditorUi(needed = true): PlaylistEditorUi | null {
  useEffect(() => {
    if (needed) {
      // Opening the editor again after a failure is worth another try.
      void loadPlaylistEditor(loadFailed.peek());
    }
  }, [needed]);
  return editorUi.value;
}

/** Stands in for the editor while it loads, or when it couldn't be. */
function PlaylistEditorNotice(props: { playlists: PlaylistManager }) {
  const { t } = useI18n();
  return (
    <div className="sb-playlist-editor-notice">
      {loadFailed.value ? (
        <EmptyState
          size="panel"
          role="alert"
          title={t("playlist-editor-load-failed-title", {
            defaultValue: "Couldn't open the playlist editor",
          })}
          action={
            <div className="sb-playlist-editor-notice-actions">
              <Button
                variant="secondary"
                onClick={() => props.playlists.leaveEditorKeepingDraft()}
              >
                {t("close", { defaultValue: "Close" })}
              </Button>
              <Button
                variant="primary"
                onClick={() => void loadPlaylistEditor(true)}
              >
                {t("try-again", { defaultValue: "Try again" })}
              </Button>
            </div>
          }
        >
          {t("playlist-editor-load-failed-message", {
            defaultValue: "Check your internet connection and try again.",
          })}
        </EmptyState>
      ) : (
        <LoadingStatus size="panel">
          {t("loading", { defaultValue: "Loading…" })}
        </LoadingStatus>
      )}
    </div>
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
  const ui = usePlaylistEditorUi();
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
  const ui = usePlaylistEditorUi(editing);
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
  const ui = usePlaylistEditorUi();
  return ui ? <ui.PlaylistEditorToolbarStack {...props} /> : null;
}

export function LazyPlaylistStepNoteSheet(
  props: ComponentProps<PlaylistEditorUi["PlaylistStepNoteSheet"]>
) {
  const ui = usePlaylistEditorUi();
  return ui ? <ui.PlaylistStepNoteSheet {...props} /> : null;
}

export function LazyPlaylistReaderHint() {
  const ui = usePlaylistEditorUi();
  return ui ? <ui.PlaylistReaderHint /> : null;
}
