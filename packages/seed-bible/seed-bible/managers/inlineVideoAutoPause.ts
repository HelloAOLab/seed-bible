import { computed, effect, type ReadonlySignal } from "@preact/signals";
import type { AudioPlaybackManager } from "./AudioPlaybackManager";
import type { DiscoverManager } from "./DiscoverManager";

export interface InlineVideoAutoPauseOptions {
  discover: Pick<
    DiscoverManager,
    | "inlineVideo"
    | "inlineVideoTabId"
    | "inlineVideoPaused"
    | "pauseInlineVideo"
    | "closeInlineVideo"
  >;
  audioPlayback: Pick<AudioPlaybackManager, "isAnyPlaying" | "pauseAll">;
  /**
   * Whether something fills the screen over the reader. On a phone the reader
   * stays on the page under every other screen, so its player keeps playing
   * unless it's paused.
   */
  readerCovered: ReadonlySignal<boolean>;
  /** The tabs shown in the reader's slots right now. */
  onScreenTabIds: ReadonlySignal<readonly string[]>;
  /** Every open tab. */
  openTabIds: ReadonlySignal<readonly string[]>;
  /** The tabs a playlist is playing in, selected or not. */
  playlistTabIds: ReadonlySignal<readonly string[]>;
  /**
   * Whether to pause when the app goes to the background. On a phone that's
   * leaving the app; on desktop it's switching tabs or windows, where letting
   * a video play on while doing something else is the point.
   */
  pauseInBackground: ReadonlySignal<boolean>;
  /** Left out where there's no page (server rendering). */
  document?: Document;
}

/**
 * Pauses the reader's inline video when nobody would want it to keep playing:
 * the reader is covered, its tab leaves the screen, other audio starts (chapter
 * narration, or a playlist in a tab on screen), or the app goes to the
 * background on a phone.
 * Starting the video pauses chapter narration in turn, so the two never play
 * at once. (A playlist isn't paused when the video starts: it's a way of
 * reading, not a sound.)
 *
 * Each rule reacts to its own trigger starting, so the reader can press play
 * again afterwards without being paused straight back. Nothing here resumes
 * the video: when the cause goes away it waits for a press.
 *
 * Returns a function that stops all of it.
 */
export function startInlineVideoAutoPause(
  options: InlineVideoAutoPauseOptions
): () => void {
  const { discover, audioPlayback } = options;
  const pause = () => discover.pauseInlineVideo();

  const ownerTabId = discover.inlineVideoTabId;
  const ownerOnScreen = computed(() => {
    const owner = ownerTabId.value;
    return owner == null || options.onScreenTabIds.value.includes(owner);
  });
  const ownerOpen = computed(() => {
    const owner = ownerTabId.value;
    return owner == null || options.openTabIds.value.includes(owner);
  });
  const videoPlaying = computed(
    () => !!discover.inlineVideo.value && !discover.inlineVideoPaused.value
  );

  let playlistTabs: readonly string[] = [];

  const disposers = [
    effect(() => {
      if (options.readerCovered.value) pause();
    }),
    effect(() => {
      if (!ownerOnScreen.value) pause();
    }),
    // A closed tab's video could never be shown again.
    effect(() => {
      if (!ownerOpen.value) discover.closeInlineVideo();
    }),
    effect(() => {
      if (audioPlayback.isAnyPlaying.value) pause();
    }),
    // Selecting a playlist's tab, such as its side of a split view, isn't a
    // playlist starting. One starting off screen (a group session's host can
    // start one in the session's tab) isn't what the reader is following.
    effect(() => {
      const tabs = options.playlistTabIds.value;
      const onScreen = options.onScreenTabIds.peek();
      const started = tabs.some(
        (id) => !playlistTabs.includes(id) && onScreen.includes(id)
      );
      playlistTabs = tabs;
      if (started) pause();
    }),
    effect(() => {
      if (videoPlaying.value) audioPlayback.pauseAll();
    }),
  ];

  const doc = options.document;
  const onVisibilityChange = () => {
    if (doc?.visibilityState === "hidden" && options.pauseInBackground.peek()) {
      pause();
    }
  };
  doc?.addEventListener("visibilitychange", onVisibilityChange);

  return () => {
    for (const dispose of disposers) dispose();
    doc?.removeEventListener("visibilitychange", onVisibilityChange);
  };
}
