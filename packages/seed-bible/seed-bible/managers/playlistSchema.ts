// The stored form of a playlist, on its own so code outside the app (the
// MCP server) can read and write playlists without loading the app.
import { z } from "zod";
import { LinkPreviewSchema } from "./linkPreview";
import {
  collectionFeaturedSchema,
  collectionPassagesSchema,
} from "./customContent/schema";

export const VerseRefSchema = z.object({
  bookId: z.string(),
  chapter: z.number().positive(),
  endChapter: z.number().positive().optional(),
  verse: z.number().positive().optional(),
  endVerse: z.number().positive().optional(),
  /**
   * Internal marker set only on queue fragments synthesized by
   * `expandCrossChapterItem` (never written by the playlist editor, never
   * part of a saved item): highlight from `verse` through however many
   * verses this chapter actually has. Resolved lazily in
   * `navigateToCurrentItem` from the chapter data navigation already loads,
   * since the count isn't known synchronously at queue-build time.
   */
  toEndOfChapter: z.boolean().optional(),
});

/**
 * Per-step settings from the playlist editor's toolbar, shared by every item
 * type. All optional, and only ever added as fields, so a playlist saved with
 * them still parses where they aren't known (unknown keys are dropped there).
 */
const PlaylistStepSettings = {
  /** How long the author expects the step to take, in whole minutes. */
  minutes: z.number().int().positive().max(999).optional(),
  /** In a group session, the leader waits for everyone before moving on. */
  pauseForGroup: z.boolean().optional(),
  /** Only the session leader sees this step. */
  leaderOnly: z.boolean().optional(),
};

/** How a compare step lays out its passages for readers. */
export const CompareLayoutSchema = z.enum(["side-by-side", "stacked"]);
export type CompareLayout = z.infer<typeof CompareLayoutSchema>;

export const BibleVersePlaylistItem = z.object({
  type: z.literal("bible-verse"),
  ref: VerseRefSchema,
  translationId: z.string().optional(),
  /**
   * The author's formatted note on the passage (sanitized HTML, like an `html`
   * item). Shown alongside the passage while it plays rather than in a modal.
   */
  note: z.string().optional(),
  /** Optional plain-text heading for the note, shown above it. */
  noteTitle: z.string().optional(),
  /**
   * A video shown with the passage's note, which plays in the reader's inline
   * player. Its preview is fetched when it's saved, as a link item's is.
   */
  video: z
    .object({
      url: z.url(),
      preview: LinkPreviewSchema.optional(),
    })
    .optional(),
  /**
   * Makes this a compare step: `ref` is the first passage and this holds the
   * second, then any after it in `more`. Stored on a scripture item so a
   * reader that doesn't know compare steps still shows the first passage with
   * its note. `more` is separate from `ref` so a reader that only knows two
   * passages still shows the first two.
   */
  compare: z
    .object({
      ref: VerseRefSchema,
      more: z.array(VerseRefSchema).optional(),
      layout: CompareLayoutSchema.optional(),
    })
    .optional(),
  ...PlaylistStepSettings,
});

export const LinkPlaylistItem = z.object({
  type: z.literal("link"),
  title: z.string().optional(),
  url: z.url(),
  /**
   * When true, the play view embeds the URL in an iframe instead of showing
   * an "Open" link. Video URL detection still takes precedence (see
   * {@link resolveLinkMedia}).
   */
  embed: z.boolean().optional(),
  /** The page's title, description, and image, fetched when it was saved. */
  preview: LinkPreviewSchema.optional(),
  /** Shows the video's transcript below it, where one is available. */
  transcript: z.boolean().optional(),
  ...PlaylistStepSettings,
});

export const PlaylistItem = z.discriminatedUnion("type", [
  BibleVersePlaylistItem,
  z.object({
    type: z.literal("html"),
    title: z.string().optional(),
    html: z.string(),
    /**
     * Makes this a question step; `html` holds the question itself, so a
     * reader that doesn't know question steps still shows it as a note.
     */
    question: z
      .object({
        /** HTML, like the question. */
        hint: z.string().optional(),
        /** The author's own answer to the question, as HTML. */
        answer: z.string().optional(),
      })
      .optional(),
    ...PlaylistStepSettings,
  }),
  LinkPlaylistItem,
]);

export const PlaylistSchema = z.object({
  id: z.string(),
  recordName: z.string(),
  authorUserId: z.string(),
  title: z.string().nullable(),
  description: z.string().nullable(),
  /**
   * Public URL of a 4:3 cover image. Optional so playlists saved before this
   * field existed still parse.
   */
  heroImageUrl: z.url().max(2048).nullable().optional(),
  items: z.array(PlaylistItem),
  /**
   * Saved to a Custom Branding's content library but not published: only the
   * library's owner can open it. Only ever set on a library's playlist.
   */
  draft: z.boolean().optional(),
  /**
   * The passages Discover shows it beside once it's published. Only ever
   * set on a library's playlist.
   */
  passages: collectionPassagesSchema,
  /**
   * Shown at the top of the reader on its passages once it's published.
   * Only ever set on a library's playlist.
   */
  featured: collectionFeaturedSchema,
  /**
   * Listed in the Today screen's "Featured content" sections once it's
   * published. Only ever set on a library's.
   */
  featuredOnToday: collectionFeaturedSchema,
  /**
   * The Custom Branding whose content library holds it (`recordName.id`), so
   * its share link opens in that Custom Branding. Only ever set on a
   * library's playlist.
   */
  customizationLocator: z.string().optional(),
  createdAtMs: z.number().positive(),
  updatedAtMs: z.number().positive(),
});

export type Playlist = z.infer<typeof PlaylistSchema>;
export type PlaylistItemData = z.infer<typeof PlaylistItem>;
export type VerseRef = z.infer<typeof VerseRefSchema>;
