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
   * `PlayingState.stepVisit`), so a queue edit that merely moves the step
   * doesn't count as leaving it.
   */
  stepVisit: ReadonlySignal<number>;
  /**
   * Whether the step's video is in the player rather than the step's popup.
   * Setting it to true plays the video there; it goes back to false here once
   * the video has left the player.
   */
  inPlayer: Signal<boolean>;
  /** The reader closed the step's video, or played one of their own over it. */
  onDismissed?: () => void;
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
 * Where the playing step's video is:
 * - `popup`: with the step's note, waiting for the reader to play it;
 * - `showing`: in the player;
 * - `taken`: another tab put a video of its own in the player (its playlist's
 *   step video, or one the reader played from Discover there).
 */
type StepVideoStatus = "popup" | "showing" | "taken";

/**
 * Plays a scripture step's video in the reader's inline player, in the tab the
 * playlist plays in, once the reader asks for it (`inPlayer`). Leaving the
 * step closes it, unless the next step has the same video, and so does the
 * returned function (playback stopping), but only while the player still shows
 * the video put there: one the reader opened from Discover since is theirs.
 *
 * Every tab playing a playlist runs one of these, and they share the one
 * player. One whose video another tab took gets it back, paused, when the
 * player empties or its own tab is selected, except from a video started in
 * another tab that's on screen too (the other side of a split view), so
 * clicking between the sides doesn't move the player. One whose video the
 * reader closed, or replaced in its own tab, waits to be asked again.
 */
export function startPlaylistStepVideo(
  options: PlaylistStepVideoOptions
): () => void {
  const { discover, inPlayer } = options;
  let shown: DiscoverInlineVideo | null = null;
  // The visit and video the status is about; a new one starts over.
  let stepKey: string | null = null;
  let status: StepVideoStatus = "popup";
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
      status = "popup";
      inPlayer.value = false;
      untracked(closeShown);
      return;
    }
    const key = JSON.stringify([visit, video.url]);
    if (key !== stepKey) {
      stepKey = key;
      const carriesOn =
        status === "showing" &&
        shown?.url === video.url &&
        discover.inlineVideo.peek() === shown;
      if (!carriesOn) {
        status = "popup";
        inPlayer.value = false;
        stepVideo = null;
        untracked(closeShown);
      }
    }
    const asked = inPlayer.value && status !== "showing";
    const tabId = options.tabId();
    if (tabId == null) {
      return;
    }
    const selected = options.selectedTabId() === tabId;
    const playerVideo = discover.inlineVideo.value;
    const playerTab = discover.inlineVideoTabId.value;

    if (status === "showing") {
      if (playerVideo === shown && playerTab === tabId) {
        return;
      }
      // Closed is closed, even when another tab's playlist has filled the
      // player again since.
      const taken =
        !!playerVideo &&
        discover.lastClosedInlineVideo() !== shown &&
        (playerVideo.fromPlaylist || playerTab !== tabId);
      status = taken ? "taken" : "popup";
      shown = null;
      inPlayer.value = false;
      if (!taken) {
        untracked(() => options.onDismissed?.());
      }
    } else if (
      status === "taken" &&
      playerVideo &&
      !playerVideo.fromPlaylist &&
      playerTab === tabId
    ) {
      status = "popup";
    }
    if (!asked) {
      if (status !== "taken") {
        return;
      }
      if (
        playerVideo &&
        (!selected ||
          (playerTab !== null &&
            playerTab !== tabId &&
            options.onScreenTabIds().includes(playerTab)))
      ) {
        return;
      }
    }

    status = "showing";
    inPlayer.value = true;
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
      discover.playInline(handed, { tabId, paused: !asked });
      shown = discover.inlineVideo.peek();
      stepVideo = shown;
    });
  });

  return () => {
    dispose();
    closeShown();
  };
}
