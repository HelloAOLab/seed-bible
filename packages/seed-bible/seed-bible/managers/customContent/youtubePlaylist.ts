import type { TranslationBook } from "../FreeUseBibleAPI";
import { findChapterPhraseReferences, singleBookNamed } from "./chapterPhrases";
import { findReferencesInText, referenceKey } from "./explicitReferences";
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

/** Whether `id` has the shape of a playlist id, whatever kind of playlist it is. */
export function isPlaylistId(id: string): boolean {
  return PLAYLIST_ID.test(id);
}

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
  return id && isPlaylistId(id) ? id : null;
}

export interface MappedPlaylistVideo extends PlaylistVideo {
  /** The passages its title names. Empty when it names none. */
  references: ContentReference[];
}

/**
 * Each video's passages, read from its title: "Gospel of Mark - Chapter 1"
 * is Mark 1, and "Romans 8" is Romans 8. A title that gives a chapter but
 * no book ("Chapter 3") takes the book the playlist's title names, when it
 * names just one.
 *
 * Chapters spelled out in words are only read here, not from every
 * imported title: in a playlist, the series makes "Chapter 3" very likely
 * a Bible chapter, while in a single title it often isn't ("Acts of
 * Kindness, Chapter 2").
 *
 * Only titles are read here. A video whose title names nothing is left for
 * the usual suggestions after import, which also read its description.
 */
export function mapPlaylistVideos(
  playlist: Pick<PlaylistLookup, "title" | "videos">,
  books?: TranslationBook[]
): MappedPlaylistVideo[] {
  const playlistBook = singleBookNamed(playlist.title, books);
  return playlist.videos.map((video) => {
    const references = findChapterPhraseReferences(video.title, {
      books,
      fallbackBook: playlistBook,
    });
    const taken = new Set(references.map(referenceKey));
    for (const reference of findReferencesInText(video.title, { books })) {
      if (!taken.has(referenceKey(reference))) {
        taken.add(referenceKey(reference));
        references.push(reference);
      }
    }
    return { ...video, references };
  });
}
