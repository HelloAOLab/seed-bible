import { batch } from "@preact/signals";
import { PLAYLIST_READING_EXTENSION_ID } from "./playlistReadingExtensionId";
import type { SeedBibleState } from "./SeedBibleStateManager";
import type { ReaderTab } from "./TabsManager";

/**
 * Whether the compact Discover panel is allowed in this tab's reader at all,
 * whatever the settings say: never in a shared session or while a playlist
 * plays. Asks the tab itself, since `playlists.playing` only describes the
 * selected tab and a split view shows others too.
 */
export function allowsCompactDiscoverPanel(tab: ReaderTab | null): boolean {
  return (
    !tab ||
    (!tab.readingState.isShared.value &&
      !tab.readingState.isExtensionEnabled(PLAYLIST_READING_EXTENSION_ID))
  );
}

/**
 * Whether the compact Discover panel has a place in this tab's reader. A phone
 * has no room beside the text, and below it the panel is out of sight, so
 * there Discover is only the full-screen pane.
 */
export function hasCompactDiscoverPanel(
  state: SeedBibleState,
  tab: ReaderTab | null
): boolean {
  return (
    !state.app.isCompactReader.value &&
    state.settings.settings.value.discoveredContent.showContent &&
    allowsCompactDiscoverPanel(tab)
  );
}

/**
 * Shows Discover's notes where there's no compact panel to show them in: the
 * popup on desktop, the full-screen pane on a phone.
 */
export function openDiscoverNotes(state: SeedBibleState): void {
  const view = state.discover.view.peek();
  // On desktop, moving from the playlist player or editor to the "discover"
  // view only closes them, so the popup is opened over them instead.
  if (
    !state.app.isMobile.peek() &&
    (view === "play_playlist" || view === "create_playlist")
  ) {
    batch(() => {
      // Once a tab that isn't playing is selected, the player's pane shows
      // Discover's content too, and would take the note meant for the popup.
      if (view === "play_playlist" && !state.playlists.playing.peek()) {
        state.discover.view.value = null;
      }
      state.discover.focusSearch.value = false;
      state.sidebar.openSearchPanel();
    });
    return;
  }
  state.discover.view.value = "discover";
}
