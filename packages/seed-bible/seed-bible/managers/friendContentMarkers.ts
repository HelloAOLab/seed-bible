/**
 * Markers that gather all of one person's notes, or all their highlights,
 * under one name, so a friend's profile page can list them in one go.
 *
 * Notes are otherwise marked per chapter and highlights per translation, and
 * the records server matches a marker exactly, so without these a friend's
 * notes would take one listing per chapter of the Bible (1,189). Only the
 * owner may list a record without a marker, which rules out sweeping a
 * friend's record the way Your content sweeps your own.
 *
 * Every note and highlight in the user's own record carries one of these
 * beside its usual marker (see `annotationSyncDomain` and
 * `highlightsSyncDomain`), and `backfillWholeContentMarkers` adds it to ones
 * saved before it existed. When shared data moves to the `friends` marker
 * (#2008), these are the two lines to change.
 */
export const ALL_ANNOTATIONS_MARKER = "publicRead:annotations";
export const ALL_HIGHLIGHTS_MARKER = "publicRead:highlights";

/**
 * How a friend's profile page finds their notes and highlights. Temporary:
 * the three ways are kept side by side to compare them, and the losers go
 * before this ships.
 *
 * - `whole-marker`: lists {@link ALL_ANNOTATIONS_MARKER} and
 *   {@link ALL_HIGHLIGHTS_MARKER}, two listings in all. Finds only what the
 *   friend saved, or had backfilled, on a version that writes those markers.
 * - `per-chapter`: lists every chapter's notes marker (1,189 listings) and
 *   the highlights marker of each translation this device knows about. Needs
 *   nothing from the friend's app, at the cost of the requests.
 * - `off`: doesn't read notes or highlights; the page shows playlists only.
 */
export type FriendNotesSource = "whole-marker" | "per-chapter" | "off";

export const FRIEND_NOTES_SOURCES: readonly FriendNotesSource[] = [
  "whole-marker",
  "per-chapter",
  "off",
];

/** The query parameter that picks a {@link FriendNotesSource} for comparing. */
export const FRIEND_NOTES_SOURCE_PARAM = "friend-notes";

export const DEFAULT_FRIEND_NOTES_SOURCE: FriendNotesSource = "whole-marker";

export function parseFriendNotesSource(
  value: string | null | undefined
): FriendNotesSource {
  return (
    FRIEND_NOTES_SOURCES.find((source) => source === value) ??
    DEFAULT_FRIEND_NOTES_SOURCE
  );
}
