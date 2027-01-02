import { z } from "zod";
import {
  BibleVersePlaylistItem,
  LinkPlaylistItem,
  PlaylistItem,
  PlaylistSchema,
} from "./playlistSchema";
import { safeLocalStorage } from "../app/localStorage";

/**
 * Unsaved playlist edits, kept in this browser's localStorage so a refresh
 * (or closing the tab) doesn't lose them. One per playlist, keyed by its
 * `{recordName}.{id}` locator.
 */
const DRAFT_KEY_PREFIX = "sb-playlist-draft:v1:";

/**
 * Steps whose link can be any text, such as one still being typed without its
 * https://, or none yet. The playlist format refuses such a link, which would
 * make the whole draft unreadable; saving the playlist still does.
 */
const UnfinishedStep = z.discriminatedUnion("type", [
  BibleVersePlaylistItem.extend({
    video: z.object({ url: z.string() }).optional(),
  }),
  LinkPlaylistItem.extend({ url: z.string() }),
]);

const StoredPlaylistDraftSchema = z.object({
  /** The playlist as edited. */
  draft: PlaylistSchema.extend({
    items: z.array(z.union([PlaylistItem, UnfinishedStep])),
  }),
  /** The playlist as it was when editing began, to tell what changed. */
  baseline: PlaylistSchema,
  /** Whether the playlist had been saved before, so it has a page. */
  saved: z.boolean(),
  /** When it was last edited, to say how old it is. */
  editedAtMs: z.number().optional(),
});

export type StoredPlaylistDraft = z.infer<typeof StoredPlaylistDraftSchema>;

/** The draft kept for `locator`, or null when there's none (or it's unreadable). */
export function readPlaylistDraft(locator: string): StoredPlaylistDraft | null {
  try {
    const raw = safeLocalStorage.getItem(`${DRAFT_KEY_PREFIX}${locator}`);
    if (!raw) {
      return null;
    }
    const parsed = StoredPlaylistDraftSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    // A malformed entry: as if there were none.
    return null;
  }
}

/** Keeps `draft` for `locator`. Best-effort: storage can be full or blocked. */
export function writePlaylistDraft(
  locator: string,
  draft: StoredPlaylistDraft
): void {
  safeLocalStorage.setItem(
    `${DRAFT_KEY_PREFIX}${locator}`,
    JSON.stringify(draft)
  );
}

/** Forgets the draft kept for `locator`, if any. */
export function clearPlaylistDraft(locator: string): void {
  safeLocalStorage.removeItem(`${DRAFT_KEY_PREFIX}${locator}`);
}
