import type { RefObject } from "preact";
import { useEffect, useRef } from "preact/hooks";

export interface EmbedPlaybackOptions {
  /** Start playing as soon as the player loads. */
  autoplay?: boolean;
  /** Seconds into the video to start from. */
  startAt?: number;
  /**
   * Turn on YouTube's message channel, which {@link useEmbedMessages} uses to
   * learn the position and when the video plays, and {@link pauseEmbed} to
   * pause it.
   */
  enableMessages?: boolean;
}

const YOUTUBE_ORIGIN = "https://www.youtube.com";
const VIMEO_ORIGIN = "https://player.vimeo.com";

/** YouTube's player state codes for "playing" and "paused". */
const YOUTUBE_PLAYING = 1;
const YOUTUBE_PAUSED = 2;

/**
 * How long, and how often, to keep asking YouTube to start sending messages.
 * The player inside the frame isn't always ready for the first ask, so
 * YouTube's own IFrame API script also repeats it until the player answers.
 */
const YOUTUBE_LISTEN_RETRY_MS = 250;
const YOUTUBE_LISTEN_GIVE_UP_MS = 5000;

export type EmbedProvider = "youtube" | "vimeo";

function isYouTubeEmbed(url: URL): boolean {
  return url.origin === YOUTUBE_ORIGIN && url.pathname.startsWith("/embed/");
}

/** Which video site an embed URL from `resolveLinkMedia` plays on, if a known one. */
export function embedProvider(embedUrl: string): EmbedProvider | null {
  try {
    const url = new URL(embedUrl);
    if (isYouTubeEmbed(url)) return "youtube";
    if (url.origin === VIMEO_ORIGIN) return "vimeo";
  } catch {
    // Not a URL; not a known provider.
  }
  return null;
}

/**
 * Adds autoplay, a start time and the message channel to a YouTube or Vimeo
 * embed URL from `resolveLinkMedia`. Other URLs come back unchanged.
 */
export function withEmbedPlayback(
  embedUrl: string,
  options: EmbedPlaybackOptions
): string {
  let url: URL;
  try {
    url = new URL(embedUrl);
  } catch {
    return embedUrl;
  }
  const startAt = Math.floor(options.startAt ?? 0);

  if (isYouTubeEmbed(url)) {
    if (options.autoplay) url.searchParams.set("autoplay", "1");
    if (startAt > 0) url.searchParams.set("start", String(startAt));
    if (options.enableMessages && typeof window !== "undefined") {
      url.searchParams.set("enablejsapi", "1");
      url.searchParams.set("origin", window.location.origin);
    }
    return url.toString();
  }

  if (url.origin === VIMEO_ORIGIN) {
    if (options.autoplay) url.searchParams.set("autoplay", "1");
    if (startAt > 0) url.hash = `t=${startAt}s`;
    return url.toString();
  }

  return embedUrl;
}

/** A direct video file's URL, starting `startAt` seconds in (a media fragment). */
export function withVideoStart(videoUrl: string, startAt?: number): string {
  const start = Math.floor(startAt ?? 0);
  return start > 0 ? `${videoUrl.split("#")[0]}#t=${start}` : videoUrl;
}

function post(
  iframe: HTMLIFrameElement,
  provider: EmbedProvider,
  message: object
) {
  iframe.contentWindow?.postMessage(
    JSON.stringify(message),
    provider === "youtube" ? YOUTUBE_ORIGIN : VIMEO_ORIGIN
  );
}

/**
 * Asks an embedded YouTube or Vimeo player to pause, keeping its place. A
 * YouTube embed only listens when its URL turned on the message channel
 * (`enableMessages`).
 */
export function pauseEmbed(iframe: HTMLIFrameElement, provider: EmbedProvider) {
  if (provider === "youtube") {
    post(iframe, provider, { event: "command", func: "pauseVideo", args: [] });
  } else {
    post(iframe, provider, { method: "pause" });
  }
}

/** Asks a YouTube player to start sending its messages to the page. */
function askYouTubeToListen(iframe: HTMLIFrameElement) {
  post(iframe, "youtube", { event: "listening", id: 1, channel: "widget" });
}

/**
 * A YouTube video's length in seconds, or null when it's live, can't be played
 * here, or the player doesn't say within `timeoutMs`.
 *
 * YouTube only tells its own player the length without an API key, so this
 * loads that player out of sight, never playing it, and removes it after.
 */
export function fetchYouTubeDuration(
  embedUrl: string,
  timeoutMs: number
): Promise<number | null> {
  return new Promise((resolve) => {
    const iframe = document.createElement("iframe");
    const finish = (seconds: number | null) => {
      clearInterval(retry);
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      iframe.remove();
      resolve(seconds);
    };
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== YOUTUBE_ORIGIN) return;
      if (event.source !== iframe.contentWindow) return;
      let message: {
        event?: unknown;
        info?:
          | { duration?: unknown; videoData?: { isLive?: unknown } | null }
          | number
          | null;
      } | null;
      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }
      if (message?.event === "onError") {
        finish(null);
        return;
      }
      const info = message?.info;
      if (!info || typeof info !== "object") return;
      // A live stream's "duration" is how long ago it began, not a length.
      if (info.videoData?.isLive === true) {
        finish(null);
        return;
      }
      // Zero until the player knows it.
      if (typeof info.duration === "number" && info.duration > 0) {
        finish(info.duration);
      }
    };
    const retry = setInterval(
      () => askYouTubeToListen(iframe),
      YOUTUBE_LISTEN_RETRY_MS
    );
    const timer = setTimeout(() => finish(null), timeoutMs);
    window.addEventListener("message", onMessage);
    iframe.style.display = "none";
    iframe.setAttribute("aria-hidden", "true");
    iframe.referrerPolicy = "strict-origin-when-cross-origin";
    iframe.src = withEmbedPlayback(embedUrl, { enableMessages: true });
    document.body.append(iframe);
  });
}

/**
 * Listens to an embedded YouTube or Vimeo player: `onTime` gets YouTube's
 * playback position as it plays (Vimeo's isn't asked for), `onPlay` runs
 * whenever either starts or resumes playing, and `onPause` whenever it's
 * paused, by the page or by the player's own controls.
 *
 * Uses the messages the players send to the page once asked to, which is
 * what their own API scripts do under the hood. Loading those scripts instead
 * would run the sites' code on our origin, next to the reader's session. If a
 * player never answers, nothing is reported.
 */
export function useEmbedMessages(
  iframeRef: RefObject<HTMLIFrameElement>,
  provider: EmbedProvider | null,
  handlers: {
    onTime?: (seconds: number) => void;
    onPlay?: () => void;
    onPause?: () => void;
  }
) {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  const enabled = !!(handlers.onTime || handlers.onPlay || handlers.onPause);

  useEffect(() => {
    const iframe = iframeRef.current;
    if (!iframe || !provider || !enabled) return;

    let answered = false;
    // YouTube repeats its state in every status update, so a late "playing"
    // can land just after a pause was sent. Only a change of state counts.
    let youtubeState: unknown = null;
    const youtubeStateIs = (state: unknown) => {
      if (state === youtubeState) return;
      youtubeState = state;
      if (state === YOUTUBE_PLAYING) handlersRef.current.onPlay?.();
      if (state === YOUTUBE_PAUSED) handlersRef.current.onPause?.();
    };
    let retry: ReturnType<typeof setInterval> | undefined;
    const stopRetrying = () => {
      if (retry !== undefined) clearInterval(retry);
      retry = undefined;
    };

    const startListening = () => {
      if (provider === "youtube") {
        answered = false;
        stopRetrying();
        askYouTubeToListen(iframe);
        const startedAt = Date.now();
        retry = setInterval(() => {
          if (answered || Date.now() - startedAt > YOUTUBE_LISTEN_GIVE_UP_MS) {
            stopRetrying();
            return;
          }
          askYouTubeToListen(iframe);
        }, YOUTUBE_LISTEN_RETRY_MS);
      } else {
        post(iframe, provider, { method: "addEventListener", value: "play" });
        post(iframe, provider, { method: "addEventListener", value: "pause" });
      }
    };

    const onMessage = (event: MessageEvent) => {
      const origin = provider === "youtube" ? YOUTUBE_ORIGIN : VIMEO_ORIGIN;
      if (event.origin !== origin) return;
      if (event.source !== iframe.contentWindow) return;
      let data: unknown = event.data;
      if (typeof data === "string") {
        try {
          data = JSON.parse(data);
        } catch {
          return;
        }
      }
      if (!data || typeof data !== "object") return;
      const message = data as { event?: unknown; info?: unknown };

      if (provider === "vimeo") {
        // Vimeo is ready for listeners only once it says so.
        if (message.event === "ready") startListening();
        if (message.event === "play") handlersRef.current.onPlay?.();
        if (message.event === "pause") handlersRef.current.onPause?.();
        return;
      }

      answered = true;
      stopRetrying();
      if (message.event === "onStateChange") {
        youtubeStateIs(message.info);
        return;
      }
      // Other events carry a bare number as their info (an error code, a
      // playback rate), so only an object can hold a state or a position.
      if (!message.info || typeof message.info !== "object") return;
      const info = message.info as {
        currentTime?: unknown;
        playerState?: unknown;
      };
      if ("playerState" in info) youtubeStateIs(info.playerState);
      const currentTime = info.currentTime;
      if (typeof currentTime === "number" && Number.isFinite(currentTime)) {
        handlersRef.current.onTime?.(currentTime);
      }
    };

    window.addEventListener("message", onMessage);
    iframe.addEventListener("load", startListening);
    // In case the player loaded before this ran.
    startListening();
    return () => {
      stopRetrying();
      window.removeEventListener("message", onMessage);
      iframe.removeEventListener("load", startListening);
    };
  }, [iframeRef, provider, enabled]);
}
