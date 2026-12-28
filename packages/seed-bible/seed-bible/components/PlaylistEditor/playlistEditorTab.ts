import type { PlaylistItemData } from "../../managers/PlaylistManager";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import type { ReaderTab } from "../../managers/TabsManager";

export type ScriptureItem = Extract<PlaylistItemData, { type: "bible-verse" }>;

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
