import { z } from "zod";
import type { PlaylistItemData } from "./PlaylistManager";
import { resolveLinkMedia } from "./resolveLinkMedia";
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
  /** How long the video or audio it links to lasts, when that's known. */
  durationSeconds: z.number().optional(),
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
 * Keeps a link item's stored preview when it is re-saved with the same URL.
 * The link editor builds a fresh item from its fields, which would otherwise
 * drop the preview on every edit of the title or embed toggle.
 */
export function carryOverLinkPreview(
  previous: PlaylistItemData | undefined,
  next: PlaylistItemData
): PlaylistItemData {
  if (
    next.type === "link" &&
    !next.preview &&
    previous?.type === "link" &&
    previous.preview &&
    previous.url === next.url
  ) {
    return { ...next, preview: previous.preview };
  }
  return next;
}

/**
 * Adds a video or audio file's length to a link item's preview, if the item
 * still links to `url`.
 *
 * A file has no page to preview, so its length is stored alone. A YouTube or
 * Vimeo video without a preview is left without one: its page's preview failed
 * to load, and having any preview would stop that from being tried again.
 */
export function withMediaDuration(
  item: PlaylistItemData,
  url: string,
  durationSeconds: number
): PlaylistItemData {
  if (
    item.type !== "link" ||
    item.url !== url ||
    (!item.preview && resolveLinkMedia(url).kind === "embed")
  ) {
    return item;
  }
  return { ...item, preview: { ...item.preview, durationSeconds } };
}

/** How long a save waits for in-flight previews before going ahead without them. */
const SETTLE_TIMEOUT_MS = 3000;

/**
 * How long a save waits for videos' lengths. Shorter, because one that misses
 * the save only leaves a rougher time estimate, and is looked up again the
 * next time the draft is opened.
 */
const SETTLE_DURATIONS_TIMEOUT_MS = 1000;

/** Resolves once every one of `tasks` has, or after `timeoutMs`. */
async function settleWithin(
  tasks: ReadonlySet<Promise<void>>,
  timeoutMs: number
): Promise<void> {
  if (tasks.size === 0) {
    return;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.allSettled([...tasks]),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, timeoutMs);
    }),
  ]);
  clearTimeout(timer);
}

/**
 * Fetches previews for link items as they are saved into a draft, and lets the
 * draft's final save wait briefly for any still in flight — otherwise a link
 * added just before "Save" would be stored without its preview.
 *
 * Once a save has taken its copy of the draft, `cancel` drops whatever is
 * still in flight. A preview landing after that would change a draft the save
 * has already moved past, and the reading plan wizard autosaves on every
 * change, so it could write the old draft back over the finished plan.
 *
 * With `duration`, a link's playing time is looked up alongside its preview.
 * It's applied separately, by URL, because it can take a few seconds longer:
 * the preview shouldn't wait for it, and the item may be edited meanwhile.
 */
export function createLinkPreviewLoader(
  fetchPreview: (url: string) => Promise<LinkPreview | null>,
  duration?: {
    /** Resolves to null when unknown; must not reject. */
    fetch: (url: string) => Promise<number | null>;
    apply: (url: string, durationSeconds: number) => void;
  }
) {
  const pending = new Set<Promise<void>>();
  const pendingDurations = new Set<Promise<void>>();
  // Bumped by `cancel`; a request only applies if it is still current.
  let generation = 0;

  const track = (tasks: Set<Promise<void>>, task: Promise<void>) => {
    tasks.add(task);
    void task.finally(() => tasks.delete(task));
  };

  return {
    /**
     * Starts fetching a preview for `item` when it is a link without one.
     * `apply` receives the item with its preview attached and is responsible
     * for swapping it into the draft (if the item is still there).
     */
    request(
      item: PlaylistItemData,
      apply: (original: PlaylistItemData, previewed: PlaylistItemData) => void
    ): void {
      if (item.type !== "link" || item.preview) {
        return;
      }
      const startedIn = generation;
      const task = (async () => {
        try {
          const preview = await fetchPreview(item.url);
          if (preview && startedIn === generation) {
            apply(item, { ...item, preview });
          }
        } catch (error) {
          console.warn("[linkPreview] Could not fetch link preview:", error);
        }
      })();
      track(pending, task);
      if (duration) {
        const lookup = duration.fetch(item.url);
        track(
          pendingDurations,
          (async () => {
            const durationSeconds = await lookup;
            // After the preview, which replaces the item it was fetched for.
            await task;
            if (durationSeconds && startedIn === generation) {
              duration.apply(item.url, durationSeconds);
            }
          })()
        );
      }
    },

    /**
     * Looks up the lengths missing from links that already have a preview:
     * ones saved before lengths were stored, or whose length missed the save.
     * One at a time, stopping at `cancel`, and a save doesn't wait for them.
     */
    async requestMissingDurations(
      items: readonly PlaylistItemData[]
    ): Promise<void> {
      if (!duration) {
        return;
      }
      const startedIn = generation;
      const urls = new Set(
        items.flatMap((item) =>
          item.type === "link" &&
          item.preview &&
          item.preview.durationSeconds === undefined
            ? [item.url]
            : []
        )
      );
      for (const url of urls) {
        const durationSeconds = await duration.fetch(url);
        if (startedIn !== generation) {
          return;
        }
        if (durationSeconds) {
          duration.apply(url, durationSeconds);
        }
      }
    },

    /** Resolves once in-flight previews land, or after a short timeout. */
    async settle(timeoutMs: number = SETTLE_TIMEOUT_MS): Promise<void> {
      await Promise.all([
        settleWithin(pending, timeoutMs),
        settleWithin(pendingDurations, SETTLE_DURATIONS_TIMEOUT_MS),
      ]);
    },

    /** Drops the results of every request still in flight. */
    cancel(): void {
      generation++;
      pending.clear();
      pendingDurations.clear();
    },
  };
}
