import { effect, untracked, type ReadonlySignal } from "@preact/signals";
import type { DiscoverInlineVideo, DiscoverManager } from "./DiscoverManager";

export interface DiscoverVideoReturnOptions {
  discover: Pick<
    DiscoverManager,
    "inlineVideo" | "inlineVideoTabId" | "playInline" | "lastClosedInlineVideo"
  >;
  /** The tabs shown in the reader's slots right now. */
  onScreenTabIds: ReadonlySignal<readonly string[]>;
  /** Every open tab. */
  openTabIds: ReadonlySignal<readonly string[]>;
}

/**
 * Gives a tab back the Discover video that a playlist in another tab replaced
 * with its step's video (see `startPlaylistStepVideo`), paused, once the tab
 * is on screen and no other tab on screen is using the player.
 *
 * A tab's video is forgotten when the reader closes it or its tab, when
 * another video plays in that tab, or when the reader plays the same video in
 * another tab, which moves it there.
 *
 * Returns a function that stops it.
 */
export function startDiscoverVideoReturn(
  options: DiscoverVideoReturnOptions
): () => void {
  const { discover } = options;
  // By tab. These are the player's own objects, handed back as they are: the
  // player remembers how far a video got by its object.
  const replaced = new Map<string, DiscoverInlineVideo>();
  let last: { video: DiscoverInlineVideo; tabId: string } | null = null;

  return effect(() => {
    const video = discover.inlineVideo.value;
    const videoTab = discover.inlineVideoTabId.value;
    const onScreen = options.onScreenTabIds.value;
    const open = options.openTabIds.value;

    if (
      last &&
      !last.video.fromPlaylist &&
      video?.fromPlaylist &&
      discover.lastClosedInlineVideo() !== last.video
    ) {
      replaced.set(last.tabId, last.video);
    }
    last = video && videoTab !== null ? { video, tabId: videoTab } : null;

    for (const [tabId, waiting] of replaced) {
      if (
        tabId === videoTab ||
        waiting.id === video?.id ||
        !open.includes(tabId)
      ) {
        replaced.delete(tabId);
      }
    }

    if (video && (videoTab === null || onScreen.includes(videoTab))) {
      return;
    }
    const tabId = onScreen.find((id) => replaced.has(id));
    const waiting = tabId !== undefined && replaced.get(tabId);
    if (!waiting) {
      return;
    }
    replaced.delete(tabId);
    untracked(() => discover.playInline(waiting, { tabId, paused: true }));
  });
}
