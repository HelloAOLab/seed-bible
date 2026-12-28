import type { TranslationBook } from "../FreeUseBibleAPI";
import { findChapterPhraseReferences, singleBookNamed } from "./chapterPhrases";
import {
  MAX_BODY_PASSAGES,
  findReferencesInText,
  referenceKey,
} from "./explicitReferences";
import type { PlaylistLookup, PlaylistVideo } from "./importApi";
import type { ContentReference } from "./schema";
import { parseTypedUrl } from "../typedUrl";

/**
 * Importing a YouTube playlist: reading the playlist link the owner pasted,
 * and working out which passage each video covers from its title and
 * description.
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
  const url = parseTypedUrl(trimmed);
  if (!url) {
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
  /** The passages its title and description name. Empty when they name none. */
  references: ContentReference[];
  /**
   * How many of `references`, from the start, its title names. The rest
   * come from its description, which can mention a passage only in passing.
   */
  titlePassages: number;
}

/**
 * Each video's passages. Its title is read first: "Gospel of Mark -
 * Chapter 1" is Mark 1, and "Romans 8" is Romans 8. A title that gives a
 * chapter but no book ("Chapter 3") takes the book the playlist's title
 * names, when it names just one.
 *
 * Chapters spelled out in words are only read from titles here, not from
 * descriptions or every imported title: in a playlist's titles, the series
 * makes "Chapter 3" very likely a Bible chapter, while elsewhere it often
 * isn't ("Acts of Kindness, Chapter 2").
 *
 * Then the passages the full description names outright follow, the most
 * named first, up to {@link MAX_BODY_PASSAGES} in all. A passage named in
 * most of the descriptions that name any is left out: it's the channel's
 * sign-off ("Our verse: John 3:16"), not what the video is about. These are
 * read here because the imported item keeps only the start of a long
 * description, which could cut off the passages.
 */
export function mapPlaylistVideos(
  playlist: Pick<PlaylistLookup, "title" | "videos">,
  books?: TranslationBook[]
): MappedPlaylistVideo[] {
  const playlistBook = singleBookNamed(playlist.title, books);
  const described = playlist.videos.map((video) =>
    findReferencesInText(video.description, { books, mostNamedFirst: true })
  );
  const boilerplate = repeatedPassages(described);
  return playlist.videos.map((video, index) => {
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
    const titlePassages = references.length;
    const limit = Math.max(MAX_BODY_PASSAGES, titlePassages);
    for (const reference of described[index]!) {
      const key = referenceKey(reference);
      if (references.length >= limit) {
        break;
      }
      if (!taken.has(key) && !boilerplate.has(key)) {
        taken.add(key);
        references.push(reference);
      }
    }
    return { ...video, references, titlePassages };
  });
}

/**
 * The passages named in more than half of the descriptions that name any,
 * once there are enough of those for that to say anything (three or more).
 * Descriptions naming nothing aren't counted, or a playlist of short
 * descriptions would hide a sign-off the rest all share.
 */
function repeatedPassages(described: ContentReference[][]): Set<string> {
  const repeated = new Set<string>();
  const naming = described.filter((references) => references.length > 0);
  if (naming.length < 3) {
    return repeated;
  }
  const counts = new Map<string, number>();
  for (const references of naming) {
    for (const reference of references) {
      const key = referenceKey(reference);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  for (const [key, count] of counts) {
    if (count > naming.length / 2) {
      repeated.add(key);
    }
  }
  return repeated;
}
