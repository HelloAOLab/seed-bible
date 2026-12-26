import { effect, untracked, type ReadonlySignal } from "@preact/signals";
import type { DiscoverInlineVideo, DiscoverManager } from "./DiscoverManager";
import type { PlaylistItemData } from "./playlistSchema";
import { isPlayableVideo } from "./resolveLinkMedia";

/**
 * Whether a scripture step holds a video link that can't play in the inline
 * player. The editor keeps such a link, so its author can see it and fix it,
 * and won't save the playlist until they do.
 */
export function hasUnplayableVideo(item: PlaylistItemData): boolean {
  return (
    item.type === "bible-verse" &&
    !!item.video &&
    !isPlayableVideo(item.video.url)
  );
}

export interface PlaylistStepVideoOptions {
  discover: Pick<
    DiscoverManager,
    "inlineVideo" | "inlineVideoTabId" | "playInline" | "closeInlineVideo"
  >;
  /** The step playing now. */
  currentItem: ReadonlySignal<PlaylistItemData | null>;
  /**
   * Goes up each time the reader arrives at a step (see
   * `PlayingState.stepVisit`), so a video the reader closed stays closed
   * while a queue edit merely moves the step, and comes back with a visit.
   */
  stepVisit: ReadonlySignal<number>;
  /**
   * The id of the tab playback is in, or null until it's found. Read inside
   * an effect, so a signal it reads makes it look again.
   */
  tabId: () => string | null;
  /** The id of the tab the reader has selected. Read inside an effect too. */
  selectedTabId: () => string | null;
}

/**
 * What became of the playing step's video:
 * - `wanted`: not shown yet, because its tab isn't known, or because its tab
 *   is in the background while the player holds something else;
 * - `showing`: in the player;
 * - `taken`: another tab's playlist put its own step's video in the player;
 * - `dismissed`: the reader closed it, or put a video of their own there.
 */
type StepVideoStatus = "wanted" | "showing" | "taken" | "dismissed";

/**
 * Shows a playing scripture step's video in the reader's inline player, paused
 * until the reader presses play, in the tab the playlist plays in. Leaving
 * the step for one without a video closes it, and so does the returned
 * function (playback stopping), but only while the player still shows the
 * video put there: one the reader opened from Discover since is theirs.
 *
 * Every tab playing a playlist runs one of these, and they share the one
 * player, which goes to the selected tab's playlist. A playlist in a
 * background tab only takes the player when it's empty or still holds that
 * playlist's own video. One whose video another playlist took gets it back
 * when its tab is selected again; one whose video the reader closed or
 * replaced doesn't, until it reaches another step.
 */
export function startPlaylistStepVideo(
  options: PlaylistStepVideoOptions
): () => void {
  const { discover } = options;
  let shown: DiscoverInlineVideo | null = null;
  // The visit, video and tab the status is about; a new one starts over.
  let stepKey: string | null = null;
  let status: StepVideoStatus = "wanted";
  // What this step handed the player, handed again when it takes the player
  // back: the player remembers how far a video got by its object, so the
  // video carries on rather than starting over.
  let stepVideo: DiscoverInlineVideo | null = null;

  const closeShown = () => {
    if (shown && discover.inlineVideo.peek() === shown) {
      discover.closeInlineVideo();
    }
    shown = null;
  };

  const dispose = effect(() => {
    const item = options.currentItem.value;
    const visit = options.stepVisit.value;
    const step = item?.type === "bible-verse" ? item : null;
    const video = step?.video;
    if (!step || !video) {
      stepKey = null;
      stepVideo = null;
      untracked(closeShown);
      return;
    }
    const tabId = options.tabId();
    if (tabId == null) {
      return;
    }
    const key = JSON.stringify([visit, video.url, tabId]);
    if (key !== stepKey) {
      stepKey = key;
      status = "wanted";
      stepVideo = null;
    }
    const selected = options.selectedTabId() === tabId;
    const inPlayer = discover.inlineVideo.value;
    const playerTab = discover.inlineVideoTabId.value;

    if (status === "showing") {
      if (inPlayer === shown && playerTab === tabId) {
        return;
      }
      status = inPlayer?.fromPlaylist ? "taken" : "dismissed";
      shown = null;
    }
    if (status === "dismissed") {
      return;
    }
    if (!selected && (status === "taken" || (inPlayer && inPlayer !== shown))) {
      return;
    }

    status = "showing";
    const title = video.preview?.title || step.noteTitle?.trim() || video.url;
    const author = video.preview?.author;
    if (
      !stepVideo ||
      stepVideo.title !== title ||
      stepVideo.author !== author
    ) {
      stepVideo = {
        // Keyed on the link, so a video two steps in a row share keeps
        // playing between them.
        id: `playlist-step:${video.url}`,
        title,
        url: video.url,
        author,
        fromPlaylist: true,
      };
    }
    const handed = stepVideo;
    untracked(() => {
      discover.playInline(handed, { tabId, paused: true });
      shown = discover.inlineVideo.peek();
    });
  });

  return () => {
    dispose();
    closeShown();
  };
}
