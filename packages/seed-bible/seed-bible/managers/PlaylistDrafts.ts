import { z } from "zod";
import { PlaylistSchema, type Playlist } from "./PlaylistManager";
import { safeLocalStorage } from "../app/localStorage";

/**
 * Unsaved playlist edits, kept in this browser's localStorage so a refresh
 * (or closing the tab) doesn't lose them. One per playlist, keyed by its
 * `{recordName}.{id}` locator.
 */
const DRAFT_KEY_PREFIX = "sb-playlist-draft:v1:";

// Built on first use: PlaylistManager imports this module, so its schema
// isn't defined yet while this one first loads.
const storedPlaylistDraftSchema = () =>
  z.object({
    /** The playlist as edited. */
    draft: PlaylistSchema,
    /** The playlist as it was when editing began, to tell what changed. */
    baseline: PlaylistSchema,
    /** Whether the playlist had been saved before, so it has a page. */
    saved: z.boolean(),
    /** When it was last edited, to say how old it is. */
    editedAtMs: z.number().optional(),
  });

export type StoredPlaylistDraft = z.infer<
  ReturnType<typeof storedPlaylistDraftSchema>
>;

/** The draft kept for `locator`, or null when there's none (or it's unreadable). */
export function readPlaylistDraft(locator: string): StoredPlaylistDraft | null {
  try {
    const raw = safeLocalStorage.getItem(`${DRAFT_KEY_PREFIX}${locator}`);
    if (!raw) {
      return null;
    }
    const parsed = storedPlaylistDraftSchema().safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    // A malformed entry: as if there were none.
    return null;
  }
}

type PlaylistItem = Playlist["items"][number];

const hasUnfinishedVideoLink = (item: PlaylistItem) =>
  item.type === "bible-verse" &&
  !!item.video &&
  !z.url().safeParse(item.video.url).success;

/**
 * `playlist` without the step video links the playlist format would refuse,
 * such as one still being typed without its https://. One of those would make
 * the whole kept draft unreadable, losing every edit in it rather than just
 * the half-typed link.
 */
function withoutUnfinishedVideoLinks(playlist: Playlist): Playlist {
  if (!playlist.items.some(hasUnfinishedVideoLink)) {
    return playlist;
  }
  return {
    ...playlist,
    items: playlist.items.map((item) => {
      if (item.type !== "bible-verse" || !hasUnfinishedVideoLink(item)) {
        return item;
      }
      const { video: _video, ...rest } = item;
      return rest;
    }),
  };
}

/** Keeps `draft` for `locator`. Best-effort: storage can be full or blocked. */
export function writePlaylistDraft(
  locator: string,
  draft: StoredPlaylistDraft
): void {
  safeLocalStorage.setItem(
    `${DRAFT_KEY_PREFIX}${locator}`,
    JSON.stringify({
      ...draft,
      draft: withoutUnfinishedVideoLinks(draft.draft),
    })
  );
}

/** Forgets the draft kept for `locator`, if any. */
export function clearPlaylistDraft(locator: string): void {
  safeLocalStorage.removeItem(`${DRAFT_KEY_PREFIX}${locator}`);
}
