import {
  MAX_PLAYLIST_VIDEOS,
  type PlaylistLookup,
  type PlaylistVideo,
} from "../../../packages/seed-bible/seed-bible/managers/customContent/importApi";
import type { WorkerDeps } from "./deps";
import { HttpError } from "./http";
import type { Env } from "./platform";

/**
 * Listing a YouTube playlist's videos with the YouTube Data API, for the
 * editor to show before anything is imported. The API needs a key, which
 * is the worker's (`YOUTUBE_API_KEY`), so it never reaches the browser.
 * Each page of 50 videos costs one unit of the key's daily quota.
 */

const API = "https://www.googleapis.com/youtube/v3";
const PAGE_SIZE = 50;

/**
 * Lookups kept for a while, so pressing "Find videos" again, or several
 * people looking up the same playlist, doesn't spend the key's quota again.
 * Per worker instance, which is enough to stop repeats in quick succession.
 */
export const PLAYLIST_CACHE_MS = 10 * 60 * 1000;
const MAX_CACHED_PLAYLISTS = 100;
const cache = new Map<string, { lookup: PlaylistLookup; until: number }>();

/** Forgets every cached lookup. For tests, whose workers share this module. */
export function clearPlaylistCache(): void {
  cache.clear();
}

interface Thumbnails {
  [size: string]: { url?: string } | undefined;
}

interface PlaylistResponse {
  items?: {
    snippet?: {
      title?: string;
      description?: string;
      channelTitle?: string;
    };
  }[];
}

interface PlaylistItemsResponse {
  nextPageToken?: string;
  items?: {
    snippet?: {
      title?: string;
      description?: string;
      position?: number;
      videoOwnerChannelTitle?: string;
      thumbnails?: Thumbnails;
      resourceId?: { kind?: string; videoId?: string };
    };
    status?: { privacyStatus?: string };
  }[];
}

interface ApiError {
  error?: { code?: number; errors?: { reason?: string }[] };
}

function bestThumbnail(thumbnails: Thumbnails | undefined): string | undefined {
  for (const size of ["high", "medium", "standard", "default"]) {
    const url = thumbnails?.[size]?.url;
    if (url?.startsWith("https://")) {
      return url;
    }
  }
  return undefined;
}

async function get<T>(
  deps: WorkerDeps,
  path: string,
  params: Record<string, string>
): Promise<T> {
  const url = new URL(`${API}/${path}`);
  for (const [name, value] of Object.entries(params)) {
    url.searchParams.set(name, value);
  }
  let response: Response;
  try {
    response = await deps.fetch(url.toString());
  } catch (error) {
    console.error("Couldn't reach the YouTube API:", error);
    throw new HttpError(
      502,
      "youtube_unavailable",
      "YouTube couldn't be reached."
    );
  }
  const json = (await response.json().catch(() => null)) as
    | (T & ApiError)
    | null;
  if (!response.ok || !json) {
    const reason = json?.error?.errors?.[0]?.reason;
    if (response.status === 404 || reason === "playlistNotFound") {
      throw new HttpError(
        404,
        "playlist_not_found",
        "That playlist doesn't exist, or it's private."
      );
    }
    console.error(
      "The YouTube API refused a request:",
      response.status,
      reason
    );
    throw new HttpError(
      502,
      "youtube_unavailable",
      "YouTube didn't answer as expected."
    );
  }
  return json;
}

/** The playlist's title and its public videos, in playlist order, cached for {@link PLAYLIST_CACHE_MS}. */
export async function lookUpPlaylist(
  env: Env,
  deps: WorkerDeps,
  playlistId: string
): Promise<PlaylistLookup> {
  const key = env.YOUTUBE_API_KEY;
  if (!key) {
    throw new HttpError(
      503,
      "playlist_unavailable",
      "Importing YouTube playlists isn't set up on this server."
    );
  }
  const cached = cache.get(playlistId);
  if (cached && cached.until > deps.now()) {
    return cached.lookup;
  }
  const lookup = await fetchPlaylist(deps, key, playlistId);
  cache.delete(playlistId);
  if (cache.size >= MAX_CACHED_PLAYLISTS) {
    // Maps keep insertion order, so the first entry is the oldest.
    cache.delete(cache.keys().next().value!);
  }
  cache.set(playlistId, { lookup, until: deps.now() + PLAYLIST_CACHE_MS });
  return lookup;
}

async function fetchPlaylist(
  deps: WorkerDeps,
  key: string,
  playlistId: string
): Promise<PlaylistLookup> {
  const playlist = await get<PlaylistResponse>(deps, "playlists", {
    part: "snippet",
    id: playlistId,
    key,
  });
  const snippet = playlist.items?.[0]?.snippet;
  if (!snippet) {
    throw new HttpError(
      404,
      "playlist_not_found",
      "That playlist doesn't exist, or it's private."
    );
  }

  const videos: PlaylistVideo[] = [];
  // A playlist can hold the same video more than once; it's listed once.
  const seen = new Set<string>();
  let capped = false;
  let pageToken: string | undefined;
  do {
    const page = await get<PlaylistItemsResponse>(deps, "playlistItems", {
      part: "snippet,status",
      playlistId,
      maxResults: String(PAGE_SIZE),
      key,
      ...(pageToken ? { pageToken } : {}),
    });
    for (const item of page.items ?? []) {
      const video = item.snippet;
      const videoId = video?.resourceId?.videoId;
      // Private and deleted videos stay listed with placeholder titles and
      // no channel; nobody else can watch them.
      if (
        !video ||
        !videoId ||
        !/^[\w-]+$/.test(videoId) ||
        item.status?.privacyStatus === "private" ||
        !video.videoOwnerChannelTitle ||
        seen.has(videoId)
      ) {
        continue;
      }
      if (videos.length >= MAX_PLAYLIST_VIDEOS) {
        capped = true;
        break;
      }
      seen.add(videoId);
      const thumbnail = bestThumbnail(video.thumbnails);
      videos.push({
        videoId,
        url: `https://www.youtube.com/watch?v=${videoId}`,
        title: video.title ?? "",
        description: video.description ?? "",
        position: video.position ?? videos.length,
        ...(thumbnail ? { thumbnail } : {}),
        channelTitle: video.videoOwnerChannelTitle,
      });
    }
    pageToken = page.nextPageToken;
  } while (pageToken && !capped);

  return {
    id: playlistId,
    title: snippet.title ?? "",
    description: snippet.description ?? "",
    ...(snippet.channelTitle ? { channelTitle: snippet.channelTitle } : {}),
    videos: videos.sort((a, b) => a.position - b.position),
    capped,
  };
}
