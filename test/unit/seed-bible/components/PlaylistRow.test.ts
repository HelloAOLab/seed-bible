import { signal } from "@preact/signals";
import { playSharedPlaylist } from "@packages/seed-bible/seed-bible/components/Discover/PlaylistRow";
import {
  createPlayingState,
  type Playlist,
  type PlaylistManager,
} from "@packages/seed-bible/seed-bible/managers/PlaylistManager";

function createPlaylist(overrides: Partial<Playlist> = {}): Playlist {
  return {
    id: "playlist-1",
    recordName: "someone-else",
    authorUserId: "someone-else",
    title: "Evening Reading",
    description: null,
    items: [
      { type: "html", html: "a" },
      { type: "html", html: "b" },
    ],
    createdAtMs: 1,
    updatedAtMs: 1,
    ...overrides,
  };
}

/** The playlist manager, as far as starting a shared session touches it. */
function createPlaylists(
  playing: ReturnType<typeof createPlayingState> | null
) {
  const startPlaying = vi.fn();
  const dismissFinishedPlaylist = vi.fn();
  const playlists = {
    playing: signal(playing),
    startPlaying,
    dismissFinishedPlaylist,
  } as unknown as PlaylistManager;
  return { playlists, startPlaying, dismissFinishedPlaylist };
}

describe("starting a session from a playlist's share window", () => {
  it("plays the playlist when nothing is playing", () => {
    const playlist = createPlaylist();
    const { playlists, startPlaying, dismissFinishedPlaylist } =
      createPlaylists(null);

    playSharedPlaylist(playlists, playlist);

    expect(dismissFinishedPlaylist).toHaveBeenCalled();
    expect(startPlaying).toHaveBeenCalledWith(playlist);
  });

  it("carries on from the current step when that playlist is already playing", () => {
    const playlist = createPlaylist();
    const { playlists, startPlaying } = createPlaylists(
      createPlayingState([playlist])
    );

    playSharedPlaylist(playlists, playlist);

    expect(startPlaying).not.toHaveBeenCalled();
  });

  it("plays the shared playlist in place of a different one that's playing", () => {
    const playlist = createPlaylist();
    const { playlists, startPlaying } = createPlaylists(
      createPlayingState([createPlaylist({ id: "other" })])
    );

    playSharedPlaylist(playlists, playlist);

    expect(startPlaying).toHaveBeenCalledWith(playlist);
  });
});
