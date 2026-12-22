import { effect, untracked, type ReadonlySignal } from "@preact/signals";
import type { DiscoverInlineVideo, DiscoverManager } from "./DiscoverManager";
import type { PlaylistItemData } from "./playlistSchema";

export interface PlaylistStepVideoOptions {
  discover: Pick<
    DiscoverManager,
    "inlineVideo" | "playInline" | "closeInlineVideo"
  >;
  /** The step playing now. */
  currentItem: ReadonlySignal<PlaylistItemData | null>;
  /** Where that step is in the queue. */
  currentIndex: ReadonlySignal<number>;
  /**
   * The id of the tab playback is in, or null until it's found. Read inside
   * an effect, so a signal it reads makes it look again.
   */
  tabId: () => string | null;
}

/**
 * Shows a playing scripture step's video in the reader's inline player, paused
 * until the reader presses play, in the tab the playlist plays in. Leaving
 * the step for one without a video closes it, and so does the returned
 * function (playback stopping), but only while the player still shows the
 * video put there: one the reader opened from Discover since is theirs.
 */
export function startPlaylistStepVideo(
  options: PlaylistStepVideoOptions
): () => void {
  const { discover } = options;
  let shown: DiscoverInlineVideo | null = null;
  // The step, video and tab last shown, so the step's video isn't opened
  // again (after the reader closed it) while the step stays the same.
  let shownFor: string | null = null;

  const closeShown = () => {
    if (shown && discover.inlineVideo.peek() === shown) {
      discover.closeInlineVideo();
    }
    shown = null;
  };

  const dispose = effect(() => {
    const item = options.currentItem.value;
    const index = options.currentIndex.value;
    const step = item?.type === "bible-verse" ? item : null;
    const video = step?.video;
    if (!step || !video) {
      shownFor = null;
      untracked(closeShown);
      return;
    }
    const tabId = options.tabId();
    if (tabId == null) {
      return;
    }
    const key = JSON.stringify([index, video.url, tabId]);
    if (key === shownFor) {
      return;
    }
    shownFor = key;
    untracked(() => {
      discover.playInline(
        {
          // Keyed on the link, so a video two steps in a row share keeps
          // playing between them.
          id: `playlist-step:${video.url}`,
          title: video.preview?.title || step.noteTitle?.trim() || video.url,
          url: video.url,
          author: video.preview?.author,
          fromPlaylist: true,
        },
        { tabId, paused: true }
      );
      shown = discover.inlineVideo.peek();
    });
  });

  return () => {
    dispose();
    closeShown();
  };
}
