import { v4 as uuid } from "uuid";
import type { Playlist, PlaylistItemData, VerseRef } from "./PlaylistManager";
import { htmlToText, textToHtml } from "./ExtensionSandboxText";
import type {
  SandboxNewPlaylistItem,
  SandboxPlaylist,
  SandboxPlaylistItem,
  SandboxPlaylistSummary,
  SandboxReference,
} from "../extensions/protocol";

/*
 * Playlists as `sb.playlists` reads and writes them: plain text instead of
 * HTML, and only the fields an extension needs, so it never depends on how
 * `PlaylistManager` stores a step.
 */

/** The most steps a playlist an extension writes to may end up with. */
export const MAX_PLAYLIST_ITEMS = 1000;

function toSandboxReference(ref: VerseRef): SandboxReference {
  return {
    bookId: ref.bookId,
    chapter: ref.chapter,
    ...(ref.verse != null ? { verse: ref.verse } : {}),
    ...(ref.endChapter != null ? { endChapter: ref.endChapter } : {}),
    ...(ref.endVerse != null ? { endVerse: ref.endVerse } : {}),
  };
}

function toSandboxPlaylistItem(item: PlaylistItemData): SandboxPlaylistItem {
  switch (item.type) {
    case "bible-verse":
      return {
        type: "passage",
        passage: toSandboxReference(item.ref),
        translationId: item.translationId ?? null,
        note: item.note ? htmlToText(item.note) : null,
        noteTitle: item.noteTitle ?? null,
        compareWith: item.compare
          ? [item.compare.ref, ...(item.compare.more ?? [])].map(
              toSandboxReference
            )
          : [],
      };
    case "html":
      return {
        type: "note",
        title: item.title ?? null,
        text: htmlToText(item.html),
      };
    case "link":
      return {
        type: "link",
        title: item.title ?? item.preview?.title ?? null,
        url: item.url,
      };
  }
}

export function toSandboxPlaylistSummary(
  playlist: Playlist,
  shareUrl: string
): SandboxPlaylistSummary {
  return {
    id: playlist.id,
    title: playlist.title,
    description: playlist.description,
    itemCount: playlist.items.length,
    shareUrl,
    createdAt: playlist.createdAtMs,
    updatedAt: playlist.updatedAtMs,
  };
}

export function toSandboxPlaylist(
  playlist: Playlist,
  shareUrl: string
): SandboxPlaylist {
  return {
    ...toSandboxPlaylistSummary(playlist, shareUrl),
    items: playlist.items.map(toSandboxPlaylistItem),
  };
}

/** A step as the playlist stores it. Its link must already be `https:`. */
export function fromSandboxPlaylistItem(
  item: SandboxNewPlaylistItem
): PlaylistItemData {
  switch (item.type) {
    case "passage":
      return {
        type: "bible-verse",
        ref: toSandboxReference(item.passage),
        ...(item.translationId ? { translationId: item.translationId } : {}),
        ...(item.note ? { note: textToHtml(item.note) } : {}),
        ...(item.noteTitle ? { noteTitle: item.noteTitle } : {}),
      };
    case "note":
      return {
        type: "html",
        ...(item.title ? { title: item.title } : {}),
        html: textToHtml(item.text),
      };
    case "link":
      return {
        type: "link",
        url: new URL(item.url).href,
        ...(item.title ? { title: item.title } : {}),
      };
  }
}

/** A new playlist in `userId`'s own record. */
export function newPlaylist(
  userId: string,
  details: { title: string; description?: string; items: PlaylistItemData[] }
): Playlist {
  const now = Date.now();
  return {
    id: `playlist_${uuid()}`,
    recordName: userId,
    authorUserId: userId,
    title: details.title,
    description: details.description ?? null,
    heroImageUrl: null,
    items: details.items,
    createdAtMs: now,
    updatedAtMs: now,
  };
}
