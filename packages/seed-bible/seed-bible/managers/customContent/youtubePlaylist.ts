import type { TranslationBook } from "../FreeUseBibleAPI";
import { singleBookNamed } from "./chapterPhrases";
import { findExplicitReferences } from "./explicitReferences";
import type { PlaylistLookup, PlaylistVideo } from "./importApi";
import type { ContentReference } from "./schema";

/**
 * Importing a YouTube playlist: reading the playlist link the owner pasted,
 * and working out which passage each video covers from its title.
 */

const PLAYLIST_ID = /^[\w-]{10,64}$/;
/** Prefixes of the playlists a bare id is accepted for: made by people, or a channel's uploads. */
const BARE_PLAYLIST_ID = /^(?:PL|OL|UU|FL)[\w-]{8,62}$/;
const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
]);

/**
 * The playlist id in a YouTube link: a playlist page
 * (`youtube.com/playlist?list=PL…`), a video watched in a playlist
 * (`watch?v=…&list=PL…`), or the bare id. Null for anything else.
 */
export function parsePlaylistId(input: string): string | null {
  const trimmed = input.trim();
  if (BARE_PLAYLIST_ID.test(trimmed)) {
    return trimmed;
  }
  let url: URL;
  try {
    url = new URL(
      /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
    );
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (!YOUTUBE_HOSTS.has(host)) {
    return null;
  }
  const id = url.searchParams.get("list");
  return id && PLAYLIST_ID.test(id) ? id : null;
}

export interface MappedPlaylistVideo extends PlaylistVideo {
  /** The passages its title names. Empty when it names none. */
  references: ContentReference[];
}

/**
 * Each video's passages, read from its title: "Gospel of Mark - Chapter 1"
 * is Mark 1. A title that gives a chapter but no book ("Chapter 3") takes
 * the book the playlist's title names, when it names just one.
 *
 * Only titles are read here. A video whose title names nothing is left for
 * the usual suggestions after import, which also read its description.
 */
export function mapPlaylistVideos(
  playlist: Pick<PlaylistLookup, "title" | "videos">,
  books?: TranslationBook[]
): MappedPlaylistVideo[] {
  const playlistBook = singleBookNamed(playlist.title, books);
  return playlist.videos.map((video) => ({
    ...video,
    references: findExplicitReferences(
      { title: video.title, description: "" },
      books,
      playlistBook
    ),
  }));
}
