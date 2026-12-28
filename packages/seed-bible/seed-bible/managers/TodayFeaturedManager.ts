import { signal, type ReadonlySignal } from "@preact/signals";
import * as z from "zod/v4";
import { ADMIN_STUDIO_ID } from "./AdminManager";
import type { CasualOSManager } from "./OsManager";
import type { NavigationManager } from "./NavigationManager";
import {
  contentCollectionRefSchema,
  type ContentCollectionRef,
} from "./customContent/schema";
import { PlaylistSchema } from "./playlistSchema";
import { ReadingPlanSchema } from "./ReadingPlansManager";
import { safeImageUrl } from "./safeImageUrl";
import { parseRecordLocator, parseSharedPagePath } from "./SharedPagePath";
import { parseTypedUrl } from "./typedUrl";

/**
 * Where the list is kept: the admin studio's own record, the one named after
 * the studio. CasualOS lets every member of the studio write there, so whoever
 * can open the Admin page can change it.
 */
export const TODAY_FEATURED_RECORD = ADMIN_STUDIO_ID;
export const TODAY_FEATURED_ADDRESS = "todayFeatured";
const TODAY_FEATURED_MARKER = "publicRead";

/**
 * A playlist or reading plan the Seed Bible team features on Today. Its title,
 * description and picture are copied when it's featured, so Today draws the
 * whole section from one read.
 */
const todayFeaturedEntrySchema = contentCollectionRefSchema.extend({
  title: z.string().nullable().catch(null),
  description: z.string().optional().catch(undefined),
  image: z.string().optional().catch(undefined),
});

export type TodayFeaturedEntry = z.infer<typeof todayFeaturedEntrySchema>;

const todayFeaturedRecordSchema = z.object({ entries: z.array(z.unknown()) });

/**
 * - `invalid_link`: the text isn't a link to a playlist or reading plan.
 * - `not_found`: nothing is stored where the link points.
 * - `not_published`: it's a draft, which readers couldn't open.
 * - `failed`: the records server couldn't be reached, or refused the change.
 */
export type TodayFeaturedErrorCode =
  | "invalid_link"
  | "not_found"
  | "not_published"
  | "failed";

export class TodayFeaturedError extends Error {
  constructor(
    readonly code: TodayFeaturedErrorCode,
    message: string
  ) {
    super(message);
    this.name = "TodayFeaturedError";
  }
}

export interface TodayFeaturedManager {
  /** What's featured, in the order it shows; null until it has loaded. */
  entries: ReadonlySignal<readonly TodayFeaturedEntry[] | null>;
  /** Whether the latest load failed. What had already loaded is kept. */
  loadFailed: ReadonlySignal<boolean>;
  load: () => Promise<void>;
  /**
   * Features the playlist or reading plan a share link opens, last. One that's
   * already featured keeps its place and has its details copied again. Throws
   * a `TodayFeaturedError`.
   */
  add: (link: string) => Promise<TodayFeaturedEntry>;
  /** Throws a `TodayFeaturedError`. */
  remove: (locator: string) => Promise<void>;
  /** Moves an entry one place up (-1) or down (1). Throws a `TodayFeaturedError`. */
  move: (locator: string, by: -1 | 1) => Promise<void>;
}

/** Which playlist or reading plan a share link opens, or null for any other text. */
export function parseFeaturedLink(
  link: string,
  basePath: string
): ContentCollectionRef | null {
  const url = parseTypedUrl(link);
  if (!url) {
    return null;
  }
  // A link copied from the live site has no base path, even when pasted into
  // a preview build that does.
  const page =
    parseSharedPagePath(url.pathname, basePath) ??
    parseSharedPagePath(url.pathname, "");
  if (page) {
    return parseRecordLocator(page.locator)
      ? { kind: page.kind, locator: page.locator }
      : null;
  }
  for (const kind of ["playlist", "readingPlan"] as const) {
    const locator = url.searchParams.get(kind);
    if (locator && parseRecordLocator(locator)) {
      return { kind, locator };
    }
  }
  return null;
}

export function createTodayFeaturedManager(
  os: Pick<CasualOSManager, "getData" | "recordData">,
  navigation: Pick<NavigationManager, "basePath">
): TodayFeaturedManager {
  const entries = signal<readonly TodayFeaturedEntry[] | null>(null);
  const loadFailed = signal(false);
  /** Bumped on every save, so a load that began before it can't undo it on screen. */
  let saves = 0;

  const read = async (): Promise<TodayFeaturedEntry[]> => {
    const result = await os.getData(
      TODAY_FEATURED_RECORD,
      TODAY_FEATURED_ADDRESS
    );
    if (!result.success) {
      if (result.errorCode === "data_not_found") {
        return [];
      }
      throw new Error(result.errorMessage);
    }
    return todayFeaturedRecordSchema
      .parse(result.data)
      .entries.flatMap((entry) => {
        const parsed = todayFeaturedEntrySchema.safeParse(entry);
        return parsed.success ? [parsed.data] : [];
      });
  };

  const load = async () => {
    const savesBefore = saves;
    try {
      const loaded = await read();
      if (saves === savesBefore) {
        entries.value = loaded;
      }
      loadFailed.value = false;
    } catch (error) {
      console.warn("Could not load what's featured on Today:", error);
      loadFailed.value = true;
    }
  };

  /**
   * Applies one change to the list as it's stored now, not as this page last
   * saw it, so two admins editing don't undo each other's changes.
   */
  const applyChange = async (
    change: (current: TodayFeaturedEntry[]) => TodayFeaturedEntry[]
  ) => {
    try {
      const next = change(await read());
      const result = await os.recordData(
        TODAY_FEATURED_RECORD,
        TODAY_FEATURED_ADDRESS,
        { entries: next },
        { marker: TODAY_FEATURED_MARKER }
      );
      if (!result.success) {
        throw new Error(result.errorMessage);
      }
      saves++;
      entries.value = next;
      loadFailed.value = false;
    } catch (error) {
      console.error("Could not save what's featured on Today:", error);
      throw new TodayFeaturedError("failed", "Couldn't save the change.");
    }
  };

  let lastChange: Promise<unknown> = Promise.resolve();
  /** Changes run one at a time, so quick clicks each build on the one before. */
  const save = (change: Parameters<typeof applyChange>[0]): Promise<void> => {
    const saved = lastChange.then(() => applyChange(change));
    lastChange = saved.catch(() => undefined);
    return saved;
  };

  const loadEntry = async ({
    kind,
    locator,
  }: ContentCollectionRef): Promise<TodayFeaturedEntry> => {
    const { recordName, address } = parseRecordLocator(locator)!;
    let result: Awaited<ReturnType<typeof os.getData>>;
    try {
      result = await os.getData(recordName, address);
    } catch (error) {
      console.error("Could not read what to feature on Today:", error);
      throw new TodayFeaturedError("failed", "Couldn't read it.");
    }
    if (!result.success) {
      switch (result.errorCode) {
        case "data_not_found":
        case "record_not_found":
          throw new TodayFeaturedError("not_found", result.errorMessage);
        case "not_authorized":
        case "not_logged_in":
          // Playlists and plans are public unless they're a library's drafts.
          throw new TodayFeaturedError("not_published", result.errorMessage);
        default:
          throw new TodayFeaturedError("failed", result.errorMessage);
      }
    }
    const parsed =
      kind === "playlist"
        ? PlaylistSchema.safeParse(result.data)
        : ReadingPlanSchema.safeParse(result.data);
    if (!parsed.success) {
      throw new TodayFeaturedError("not_found", `Not a ${kind}: ${locator}`);
    }
    const item = parsed.data;
    if ("status" in item ? item.status === "draft" : item.draft) {
      throw new TodayFeaturedError("not_published", `A draft: ${locator}`);
    }
    const description = item.description?.trim();
    const image = safeImageUrl(item.heroImageUrl ?? undefined);
    return {
      kind,
      locator,
      title: item.title?.trim() || null,
      ...(description ? { description } : {}),
      ...(image ? { image } : {}),
    };
  };

  const add = async (link: string) => {
    const ref = parseFeaturedLink(link, navigation.basePath);
    if (!ref) {
      throw new TodayFeaturedError("invalid_link", `Can't feature: ${link}`);
    }
    const entry = await loadEntry(ref);
    await save((current) =>
      current.some((other) => other.locator === entry.locator)
        ? current.map((other) =>
            other.locator === entry.locator ? entry : other
          )
        : [...current, entry]
    );
    return entry;
  };

  const remove = (locator: string) =>
    save((current) => current.filter((entry) => entry.locator !== locator));

  const move = (locator: string, by: -1 | 1) =>
    save((current) => {
      const from = current.findIndex((entry) => entry.locator === locator);
      const to = from + by;
      if (from < 0 || to < 0 || to >= current.length) {
        return current;
      }
      const next = [...current];
      [next[from], next[to]] = [next[to]!, next[from]!];
      return next;
    });

  return { entries, loadFailed, load, add, remove, move };
}
