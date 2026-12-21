import { useCallback, useEffect, useRef } from "preact/hooks";
import type { DiscoverMedia } from "../../managers/DiscoverManager";

/**
 * The most one position update may add. Players send several a second while
 * they play, so a longer gap means the video wasn't playing.
 */
const MAX_STEP_SECONDS = 10;

/**
 * Measures how long a video is really watched. Give the returned function the
 * player's position whenever it's reported; `onWatched` then gets the seconds
 * watched when the player goes away or the page is hidden or closed.
 *
 * Only the video moving forward counts, and never more than the time that
 * passed meanwhile, so pausing, skipping ahead and rewinding add nothing, and
 * a video played at double speed counts the time spent on it.
 */
export function useWatchTime(
  onWatched: DiscoverMedia["onWatched"]
): (position: number) => void {
  const onWatchedRef = useRef(onWatched);
  onWatchedRef.current = onWatched;
  const watched = useRef(0);
  const last = useRef<{ position: number; at: number } | null>(null);

  useEffect(() => {
    const report = (options?: { leavingPage?: boolean }) => {
      const seconds = Math.floor(watched.current);
      if (seconds < 1) return;
      watched.current -= seconds;
      onWatchedRef.current?.(seconds, options);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") report({ leavingPage: true });
    };
    // A video can play on in a hidden tab, and closing that tab only sends this.
    const onPageHide = () => report({ leavingPage: true });
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", onPageHide);
      report();
    };
  }, []);

  return useCallback((position: number) => {
    const now = Date.now();
    if (last.current) {
      const moved = position - last.current.position;
      const passed = (now - last.current.at) / 1000;
      watched.current += Math.max(0, Math.min(moved, passed, MAX_STEP_SECONDS));
    }
    last.current = { position, at: now };
  }, []);
}
