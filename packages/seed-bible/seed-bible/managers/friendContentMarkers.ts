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
 * saved before it existed.
 *
 * When shared data moves to the `friends` marker (#2008), these become
 * `friends:annotations` and `friends:highlights`, and the backfill's done key
 * is bumped so it runs again for the new names. That only works once a
 * friendship grants `list` as well as `read`: listing by a marker is its own
 * permission, and friendships today carry `read` alone.
 */
export const ALL_ANNOTATIONS_MARKER = "publicRead:annotations";
export const ALL_HIGHLIGHTS_MARKER = "publicRead:highlights";
