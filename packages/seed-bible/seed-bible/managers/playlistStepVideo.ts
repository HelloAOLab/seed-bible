import {
  effect,
  untracked,
  type ReadonlySignal,
  type Signal,
} from "@preact/signals";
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
    | "inlineVideo"
    | "inlineVideoTabId"
    | "playInline"
    | "closeInlineVideo"
    | "lastClosedInlineVideo"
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
   * Whether the reader closed the step's video, or played one of their own
   * over it, leaving the toolbar to offer it again. Set here; setting it to
   * false brings the video back.
   */
  hidden: Signal<boolean>;
  /**
   * The id of the tab playback is in, or null until it's found. Read inside
   * an effect, so a signal it reads makes it look again.
   */
  tabId: () => string | null;
  /** The id of the tab the reader has selected. Read inside an effect too. */
  selectedTabId: () => string | null;
  /** The ids of the tabs on screen. Read inside an effect too. */
  onScreenTabIds: () => readonly string[];
}

/**
 * What became of the playing step's video:
 * - `wanted`: not shown yet, because its tab isn't known, or because the
 *   player holds something else it can't have yet;
 * - `showing`: in the player;
 * - `taken`: another tab put a video of its own in the player (its playlist's
 *   step video, or one the reader played from Discover there);
 * - `dismissed`: the reader closed it, or played a video of their own in its
 *   tab, over it or after another tab took the player.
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
 * player. A playlist takes it when it's empty or still holds that playlist's
 * own video, and otherwise once its tab is selected. One whose video another
 * tab took gets it back the same way, except from a video started in another
 * tab that's on screen too (the other side of a split view), so clicking
 * between the sides doesn't move the player; arriving at a step still shows
 * its video. One whose video the reader closed, or replaced in its own tab,
 * doesn't get it back until it reaches another step or the reader asks for it
 * (see `PlaylistStepVideoOptions.hidden`).
 */
export function startPlaylistStepVideo(
  options: PlaylistStepVideoOptions
): () => void {
  const { discover } = options;
  let shown: DiscoverInlineVideo | null = null;
  // The visit, video and tab the status is about; a new one starts over.
  let stepKey: string | null = null;
  let status: StepVideoStatus = "wanted";
  // The step's video as the player holds it (a step before with the same
  // video can have left its own there), handed again when it takes the player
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
      options.hidden.value = false;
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
      options.hidden.value = false;
    }
    const selected = options.selectedTabId() === tabId;
    const inPlayer = discover.inlineVideo.value;
    const playerTab = discover.inlineVideoTabId.value;

    const wasDismissed = status === "dismissed";
    if (status === "showing") {
      if (inPlayer === shown && playerTab === tabId) {
        return;
      }
      // Closed is closed, even when another tab's playlist has filled the
      // player again since.
      status =
        inPlayer &&
        discover.lastClosedInlineVideo() !== shown &&
        (inPlayer.fromPlaylist || playerTab !== tabId)
          ? "taken"
          : "dismissed";
      shown = null;
    } else if (
      status === "taken" &&
      inPlayer &&
      !inPlayer.fromPlaylist &&
      playerTab === tabId
    ) {
      status = "dismissed";
    }
    let reopened = false;
    if (status === "dismissed") {
      if (!wasDismissed) {
        options.hidden.value = true;
      }
      if (options.hidden.value) {
        return;
      }
      reopened = true;
    }
    if (inPlayer && inPlayer !== shown && !reopened) {
      if (!selected) {
        return;
      }
      if (
        status === "taken" &&
        playerTab !== null &&
        playerTab !== tabId &&
        options.onScreenTabIds().includes(playerTab)
      ) {
        return;
      }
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
        // playing between them, and on the tab: the player tells a closed
        // video by its object, which two tabs on the same video can't share.
        id: `playlist-step:${tabId}:${video.url}`,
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
      stepVideo = shown;
    });
  });

  return () => {
    dispose();
    closeShown();
  };
}
