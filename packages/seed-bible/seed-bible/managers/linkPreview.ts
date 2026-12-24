import { z } from "zod";
import type { PlaylistItemData } from "./PlaylistManager";
import { safeImageUrl } from "./safeImageUrl";

// Caps keep a page with an enormous og:description from bloating every saved
// playlist and reading plan that links to it.
const MAX_TEXT_LENGTH = 1000;

/**
 * The parts of a page's link preview (its Open Graph tags) that are stored on
 * a link item, so the preview shows without being fetched again.
 */
export const LinkPreviewSchema = z.object({
  title: z.string().optional(),
  description: z.string().optional(),
  // A plain string, not `z.url()`: this is page-supplied data, and one odd
  // value must not make the whole playlist fail to parse. Rendering checks it
  // with `safeImageUrl`.
  imageUrl: z.string().optional(),
  imageAlt: z.string().optional(),
  siteName: z.string().optional(),
  /** Who made it: a video's uploader, say. */
  author: z.string().optional(),
});

export type LinkPreview = z.infer<typeof LinkPreviewSchema>;

/** The subset of the CasualOS link preview response read here. */
export interface LinkPreviewResponse {
  title?: string;
  description?: string;
  imageUrl?: string;
  imageAlt?: string;
  siteName?: string;
  /**
   * The page's tags, by name: YouTube's oEmbed fields (`author_name`) for a
   * YouTube video, the page's meta tags (`author`) for anything else.
   */
  meta?: Record<string, string>;
}

function cleanText(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed.slice(0, MAX_TEXT_LENGTH) : undefined;
}

/**
 * Trims a server link preview down to what gets stored. Returns null when the
 * page offered nothing worth showing (no title, description, or image).
 */
export function toLinkPreview(data: LinkPreviewResponse): LinkPreview | null {
  const preview: LinkPreview = {
    title: cleanText(data.title),
    description: cleanText(data.description),
    imageUrl: safeImageUrl(data.imageUrl),
    imageAlt: cleanText(data.imageAlt),
    siteName: cleanText(data.siteName),
    author: cleanText(data.meta?.author_name ?? data.meta?.author),
  };
  if (!preview.title && !preview.description && !preview.imageUrl) {
    return null;
  }
  return Object.fromEntries(
    Object.entries(preview).filter(([, value]) => value !== undefined)
  ) as LinkPreview;
}

/**
 * The URL whose preview is stored on `item` and the preview stored there: a
 * link item's own, or a scripture item's video. Null for an item with neither.
 */
export function previewedLink(
  item: PlaylistItemData | undefined
): { url: string; preview: LinkPreview | undefined } | null {
  if (item?.type === "link") {
    return { url: item.url, preview: item.preview };
  }
  if (item?.type === "bible-verse" && item.video) {
    return { url: item.video.url, preview: item.video.preview };
  }
  return null;
}

/** `item` with `preview` stored where `previewedLink` reads it from. */
export function withLinkPreview(
  item: PlaylistItemData,
  preview: LinkPreview | undefined
): PlaylistItemData {
  if (item.type === "link") {
    return { ...item, preview };
  }
  if (item.type === "bible-verse" && item.video) {
    return { ...item, video: { ...item.video, preview } };
  }
  return item;
}

/**
 * Keeps an item's stored preview when it is re-saved with the same URL. The
 * editor builds a fresh item from its fields, which would otherwise drop the
 * preview on every edit of a link's title or a passage's note.
 */
export function carryOverLinkPreview(
  previous: PlaylistItemData | undefined,
  next: PlaylistItemData
): PlaylistItemData {
  const before = previewedLink(previous);
  const after = previewedLink(next);
  if (
    previous?.type === next.type &&
    before?.preview &&
    after &&
    !after.preview &&
    before.url === after.url
  ) {
    return withLinkPreview(next, before.preview);
  }
  return next;
}

/** How long a save waits for in-flight previews before going ahead without them. */
const SETTLE_TIMEOUT_MS = 3000;

/**
 * Fetches previews for link items as they are saved into a draft, and lets the
 * draft's final save wait briefly for any still in flight — otherwise a link
 * added just before "Save" would be stored without its preview.
 *
 * A link whose preview couldn't be had isn't asked for again while it stays
 * the same: every edit of a step re-saves it, so typing its note would
 * otherwise send a request per keystroke. Changing the link, even just
 * deleting a character and typing it again, asks again.
 *
 * Once a save has taken its copy of the draft, `cancel` drops whatever is
 * still in flight, and forgets the links that failed. A preview landing after that would change a draft the save
 * has already moved past, and the reading plan wizard autosaves on every
 * change, so it could write the old draft back over the finished plan.
 */
export function createLinkPreviewLoader(
  fetchPreview: (url: string) => Promise<LinkPreview | null>
) {
  const pending = new Set<Promise<void>>();
  const failed = new Set<string>();
  // Bumped by `cancel`; a request only applies if it is still current.
  let generation = 0;

  return {
    /**
     * Starts fetching a preview for `item` when it is a link, or a passage
     * with a video, without one. `apply` receives the item with its preview
     * attached and is responsible for swapping it into the draft (if the item
     * is still there).
     *
     * `replaces` is the item `item` was edited from, if any. When it holds the
     * same link, and that link's preview couldn't be had, nothing is asked.
     */
    request(
      item: PlaylistItemData,
      apply: (original: PlaylistItemData, previewed: PlaylistItemData) => void,
      replaces?: PlaylistItemData
    ): void {
      const link = previewedLink(item);
      if (!link || link.preview) {
        return;
      }
      if (previewedLink(replaces)?.url !== link.url) {
        failed.delete(link.url);
      } else if (failed.has(link.url)) {
        return;
      }
      const startedIn = generation;
      const task = (async () => {
        let preview: LinkPreview | null = null;
        try {
          preview = await fetchPreview(link.url);
        } catch (error) {
          console.warn("[linkPreview] Could not fetch link preview:", error);
        }
        if (startedIn !== generation) {
          return;
        }
        if (preview) {
          apply(item, withLinkPreview(item, preview));
        } else {
          failed.add(link.url);
        }
      })();
      pending.add(task);
      void task.finally(() => pending.delete(task));
    },

    /** Resolves once in-flight previews land, or after a short timeout. */
    async settle(timeoutMs: number = SETTLE_TIMEOUT_MS): Promise<void> {
      if (pending.size === 0) {
        return;
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        Promise.allSettled([...pending]),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, timeoutMs);
        }),
      ]);
      clearTimeout(timer);
    },

    /** Drops the results of every request still in flight, and forgets failures. */
    cancel(): void {
      generation++;
      pending.clear();
      failed.clear();
    },
  };
}
