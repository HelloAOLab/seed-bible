import {
  embedProvider,
  fetchYouTubeDuration,
} from "../components/PlaylistLinkContent/embedPlayback";
import { isAudioFile, resolveLinkMedia } from "./resolveLinkMedia";

/** How long a lookup may take before the length counts as unknown. */
const LOOKUP_TIMEOUT_MS = 5000;

const VIMEO_OEMBED_URL = "https://vimeo.com/api/oembed.json";

/** Lengths looked up this page load, by URL; failed lookups aren't kept. */
const lookups = new Map<string, Promise<number | null>>();

/** The last YouTube lookup, which the next one waits for. */
let lastYouTubeLookup: Promise<unknown> = Promise.resolve();

function validDuration(seconds: unknown): number | null {
  // A live stream's length is Infinity.
  return typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0
    ? seconds
    : null;
}

/** A media file's length, from its own metadata rather than all of it. */
function fetchFileDuration(url: string): Promise<number | null> {
  return new Promise((resolve) => {
    // A video element reads audio files too.
    const element = document.createElement("video");
    const finish = (seconds: number | null) => {
      clearTimeout(timer);
      element.removeAttribute("src");
      // Removing the address doesn't stop the download until this.
      element.load();
      resolve(seconds);
    };
    const timer = setTimeout(() => finish(null), LOOKUP_TIMEOUT_MS);
    element.addEventListener("loadedmetadata", () => finish(element.duration));
    element.addEventListener("error", () => finish(null));
    element.preload = "metadata";
    element.src = url;
  });
}

async function fetchVimeoDuration(url: string): Promise<number | null> {
  const response = await fetch(
    `${VIMEO_OEMBED_URL}?url=${encodeURIComponent(url)}`,
    { signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS) }
  );
  if (!response.ok) {
    return null;
  }
  const data = (await response.json()) as { duration?: number } | null;
  return data?.duration ?? null;
}

async function lookUpDuration(url: string): Promise<number | null> {
  const media = resolveLinkMedia(url);
  if (media.kind === "video" || isAudioFile(url)) {
    return fetchFileDuration(url);
  }
  if (media.kind !== "embed") {
    return null;
  }
  if (embedProvider(media.url) === "vimeo") {
    return fetchVimeoDuration(url);
  }
  // Each of these loads a whole player, so a playlist of many videos does
  // them one at a time.
  const lookup = lastYouTubeLookup.then(() =>
    fetchYouTubeDuration(media.url, LOOKUP_TIMEOUT_MS)
  );
  lastYouTubeLookup = lookup.catch(() => undefined);
  return lookup;
}

/**
 * How many seconds the video or audio a link points at lasts. Null when it's
 * neither, or its length can't be found out. Never rejects.
 */
export function fetchMediaDuration(url: string): Promise<number | null> {
  if (typeof document === "undefined") {
    return Promise.resolve(null);
  }
  const known = lookups.get(url);
  if (known) {
    return known;
  }
  const lookup = lookUpDuration(url)
    .then(validDuration)
    .catch((error) => {
      console.warn("[mediaDuration] Could not find a link's length:", error);
      return null;
    })
    .then((seconds) => {
      if (seconds === null) {
        lookups.delete(url);
      }
      return seconds;
    });
  lookups.set(url, lookup);
  return lookup;
}
