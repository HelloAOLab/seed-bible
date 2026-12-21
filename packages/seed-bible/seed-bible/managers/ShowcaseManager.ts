import { signal, type ReadonlySignal } from "@preact/signals";
import { z } from "zod";
import type { BookId } from "./BibleDataManager";
import {
  showcaseSchema,
  type Showcase,
  type ShowcasePassage,
} from "./customContent/importApi";
import type { ContentImportService } from "./customContent/importClient";
import { ContentLibraryError } from "./customContent/publish";
import {
  EMBED_CUSTOMIZATION_QUERY_PARAM,
  EMBED_MINIMAL_VALUE,
  EMBED_THEME_QUERY_PARAM,
} from "./EmbedMode";
import { safeLocalStorage } from "../app/ssrEnv";
import { userProfileSchema } from "./LoginManager";
import { PlaylistSchema, type Playlist } from "./PlaylistManager";
import { buildReadingPath } from "./ReadingUrlPath";
import { buildSharedPagePath, parseRecordLocator } from "./SharedPagePath";

/**
 * The query param that opens a sample's showcase page, beside the
 * `customization` param that names the sample:
 * `/?customization={studioId}.{brandingId}&showcase={token}`.
 */
export const SHOWCASE_QUERY_PARAM = "showcase";

const REMEMBERED_SHOWCASE_KEY_PREFIX = "sb-sample-showcase:";

/**
 * Notes that this browser has seen `token`'s showcase for the sample
 * `brandingId`, so the sample's tutorial offer can take its
 * visitor back there. Only kept in this browser: the token also lets its
 * holder delete the sample, so it's never handed to anyone who didn't
 * already have it.
 */
export function rememberShowcase(brandingId: string, token: string): void {
  safeLocalStorage.setItem(REMEMBERED_SHOWCASE_KEY_PREFIX + brandingId, token);
}

/** The token {@link rememberShowcase} noted for this sample, if any. */
export function rememberedShowcase(brandingId: string): string | null {
  return (
    safeLocalStorage.getItem(REMEMBERED_SHOWCASE_KEY_PREFIX + brandingId) ||
    null
  );
}

function forgetShowcase(brandingId: string): void {
  safeLocalStorage.removeItem(REMEMBERED_SHOWCASE_KEY_PREFIX + brandingId);
}

/** Where the page's reader frames open when its showcase names no passage. */
export const DEFAULT_SHOWCASE_PASSAGE: ShowcasePassage = {
  translation: "BSB",
  book: "JHN",
  chapter: 3,
  verses: null,
  label: "John 3",
};

type Translate = (key: string, options: Record<string, unknown>) => string;

/** A branding named "… Bible" isn't given a second "Bible" by the page's titles. */
function namesABible(name: string): boolean {
  return /\bbible$/i.test(name.trim());
}

/** "Meet the Grace Fellowship Bible": the showcase's title and link preview. */
export function showcaseTitle(t: Translate, name: string): string {
  return namesABible(name)
    ? t("showcase-title-named-bible", {
        name,
        defaultValue: "Meet the {{name}}",
      })
    : t("showcase-social-title", {
        name,
        defaultValue: "Meet the {{name}} Bible",
      });
}

/** "Open the Grace Fellowship Bible", on a claimed sample's showcase. */
export function showcaseOpenLabel(t: Translate, name: string): string {
  return namesABible(name)
    ? t("showcase-live-open-named-bible", {
        name,
        defaultValue: "Open the {{name}}",
      })
    : t("showcase-live-open", {
        name,
        defaultValue: "Open the {{name}} Bible",
      });
}

/** The showcase token `url` names, when it also names the branding to show. */
export function showcaseTokenFrom(url: URL): string | null {
  const token = url.searchParams.get(SHOWCASE_QUERY_PARAM)?.trim();
  return token && url.searchParams.get(EMBED_CUSTOMIZATION_QUERY_PARAM)
    ? token
    : null;
}

/**
 * - `loading`: not read yet (or the server couldn't read it, or gave up).
 * - `ready`: read; `claimed` on it says whether the page is a preview or live.
 * - `notFound`: no showcase has this token, or it's for another branding.
 * - `error`: it couldn't be read; trying again may work.
 * - `removed`: the visitor removed the sample from this page just now.
 */
export type ShowcaseStatus =
  | "loading"
  | "ready"
  | "notFound"
  | "error"
  | "removed";

export type ShowcaseRemoveFailure = "claimed" | "failed";

/**
 * A finished read of a showcase, which the server embeds in the page (see
 * `entry-ssr.tsx`'s `<!-- SHOWCASE_JSON -->`) so the browser starts from the
 * page the server drew instead of reading it again. Only a read that
 * settled what the page shows: one that failed is read again in the browser.
 */
export const showcaseSeedSchema = z.object({
  token: z.string(),
  status: z.enum(["ready", "notFound"]),
  showcase: showcaseSchema.nullable(),
  playlist: PlaylistSchema.nullable(),
  contactPicture: z.string().nullable(),
});

export type ShowcaseSeed = z.infer<typeof showcaseSeedSchema>;

/** How long a server render waits for the showcase before drawing it loading. */
const SSR_SHOWCASE_TIMEOUT_MS = 5000;

export interface ShowcaseManager {
  readonly token: string;
  readonly showcase: ReadonlySignal<Showcase | null>;
  readonly status: ReadonlySignal<ShowcaseStatus>;
  /**
   * The playlist the showcase features, once read. Null while it's read,
   * when there's none, and when it can't be opened (deleted, or a draft),
   * so the page leaves it out rather than link somewhere that fails.
   */
  readonly playlist: ReadonlySignal<Playlist | null>;
  /**
   * The contact's profile picture, once read. Null while it's read, and when
   * they have none or it can't be read, so the page shows their initials.
   */
  readonly contactPicture: ReadonlySignal<string | null>;
  /** Set while the sample is being removed. */
  readonly isRemoving: ReadonlySignal<boolean>;
  /**
   * Why the last removal failed: `claimed` when the ministry claimed the
   * sample meanwhile, `failed` for anything else (the page can't reach the
   * worker, or the worker couldn't delete it). The page words both itself;
   * the import client's own messages are for developers.
   */
  readonly removeError: ReadonlySignal<ShowcaseRemoveFailure | null>;
  /**
   * Settles once the first read is done, or at once when the page came with
   * the server's. A server render waits on it, giving up after a few
   * seconds, so the page arrives drawn whole.
   */
  readonly initialLoadPromise: Promise<void>;
  /** The read to embed in a server-rendered page; null if it didn't settle. */
  getSeed(): ShowcaseSeed | null;
  /** Reads the showcase again, as the page's "Try again" does. */
  load(): Promise<void>;
  /** Deletes the sample and its showcase, for a ministry turning it down. */
  remove(): Promise<boolean>;
}

export function createShowcaseManager(deps: {
  token: string;
  /** The branding the page's link names; a showcase for another isn't shown. */
  brandingId: () => string | null;
  service: ContentImportService;
  /** Reads a record, signed in or not (`OsManager.getData`). */
  getData: (
    recordName: string,
    address: string
  ) => Promise<{ success: boolean; data?: unknown }>;
  /** The server's read, from the page; used only if it's for this showcase. */
  initialSeed?: unknown;
}): ShowcaseManager {
  const showcase = signal<Showcase | null>(null);
  const playlist = signal<Playlist | null>(null);
  const contactPicture = signal<string | null>(null);
  const status = signal<ShowcaseStatus>("loading");
  const isRemoving = signal(false);
  const removeError = signal<ShowcaseRemoveFailure | null>(null);

  // Done in the browser, whichever way the read arrived: from the worker, or
  // embedded by the server, which is how the page usually starts.
  const remember = (read: Showcase | null) => {
    if (!import.meta.env.SSR && read && !read.claimed) {
      rememberShowcase(read.brandingId, deps.token);
    }
  };

  const load = async () => {
    try {
      const found = await deps.service.getShowcase(deps.token);
      if (found.brandingId !== deps.brandingId()) {
        status.value = "notFound";
        return;
      }
      showcase.value = found;
      status.value = "ready";
      remember(found);
      const contactUserId = found.contact?.userId;
      await Promise.all([
        found.playlist &&
          readPlaylist(found.playlist).then((read) => {
            playlist.value = read;
          }),
        contactUserId &&
          readPicture(contactUserId).then((read) => {
            contactPicture.value = read;
          }),
      ]);
    } catch (error) {
      if (
        error instanceof ContentLibraryError &&
        error.code === "showcase_not_found"
      ) {
        status.value = "notFound";
        return;
      }
      console.error("Couldn't read the showcase.", error);
      // A server render draws it loading instead, as the browser starts
      // without a read to go on and tries again itself.
      status.value = import.meta.env.SSR ? "loading" : "error";
    }
  };

  const readPlaylist = async (locator: string): Promise<Playlist | null> => {
    const parts = parseRecordLocator(locator);
    if (!parts) {
      return null;
    }
    try {
      const result = await deps.getData(parts.recordName, parts.address);
      const parsed = result.success
        ? PlaylistSchema.safeParse(result.data)
        : null;
      if (parsed?.success && !parsed.data.draft) {
        return parsed.data;
      }
      console.warn(`The showcase's playlist ${locator} can't be opened.`);
    } catch (error) {
      console.warn(`Couldn't read the showcase's playlist ${locator}.`, error);
    }
    return null;
  };

  const readPicture = async (userId: string): Promise<string | null> => {
    try {
      const result = await deps.getData(userId, "profile");
      const parsed = result.success
        ? userProfileSchema.safeParse(result.data)
        : null;
      return (parsed?.success && parsed.data.pictureUrl) || null;
    } catch (error) {
      console.warn(`Couldn't read the showcase contact's profile.`, error);
      return null;
    }
  };

  const remove = async () => {
    removeError.value = null;
    isRemoving.value = true;
    const removed = showcase.value;
    const forget = () => {
      if (removed) {
        forgetShowcase(removed.brandingId);
      }
    };
    try {
      await deps.service.removeShowcase(deps.token);
      forget();
      showcase.value = null;
      status.value = "removed";
      return true;
    } catch (error) {
      const code = error instanceof ContentLibraryError ? error.code : null;
      if (code === "showcase_not_found") {
        // Someone else removed it just now.
        forget();
        showcase.value = null;
        status.value = "removed";
        return true;
      }
      console.error("Couldn't remove the sample.", error);
      removeError.value = code === "sample_claimed" ? "claimed" : "failed";
      return false;
    } finally {
      isRemoving.value = false;
    }
  };

  const seed = showcaseSeedSchema.safeParse(deps.initialSeed);
  const seeded =
    seed.success &&
    seed.data.token === deps.token &&
    (seed.data.status === "notFound" ||
      seed.data.showcase?.brandingId === deps.brandingId());
  // Whether the first read has finished, playlist and picture included, so
  // a server render that gave up waiting doesn't embed half of it.
  let firstLoadDone = false;
  let initialLoadPromise: Promise<void>;
  if (seeded) {
    showcase.value = seed.data.showcase;
    playlist.value = seed.data.playlist;
    contactPicture.value = seed.data.contactPicture;
    status.value = seed.data.status;
    remember(seed.data.showcase);
    firstLoadDone = true;
    initialLoadPromise = Promise.resolve();
  } else {
    const firstLoad = load().then(() => {
      firstLoadDone = true;
    });
    initialLoadPromise = firstLoad;
    if (import.meta.env.SSR) {
      initialLoadPromise = Promise.race([
        firstLoad,
        new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            console.warn("Timed out waiting for the showcase", deps.token);
            resolve();
          }, SSR_SHOWCASE_TIMEOUT_MS);
          void firstLoad.then(() => clearTimeout(timer));
        }),
      ]);
    }
  }

  const getSeed = (): ShowcaseSeed | null => {
    const settled = status.peek();
    return firstLoadDone && (settled === "ready" || settled === "notFound")
      ? {
          token: deps.token,
          status: settled,
          showcase: showcase.peek(),
          playlist: playlist.peek(),
          contactPicture: contactPicture.peek(),
        }
      : null;
  };

  return {
    token: deps.token,
    showcase,
    status,
    playlist,
    contactPicture,
    isRemoving,
    removeError,
    initialLoadPromise,
    getSeed,
    load,
    remove,
  };
}

/**
 * The address a showcase's reader frame loads, from the site's root: the
 * passage in Seed Bible's compact embed, in the sample's branding and the
 * given look. Root-relative, so the server and the browser draw the same.
 */
export function showcaseFrameUrl(options: {
  basePath: string;
  language: string;
  passage: ShowcasePassage;
  themeId: "light" | "dark";
  customizationLocator: string;
}): string {
  const { passage } = options;
  const params = new URLSearchParams();
  if (passage.verses) {
    params.set("verse", passage.verses);
  }
  params.set("embed", EMBED_MINIMAL_VALUE);
  params.set(EMBED_THEME_QUERY_PARAM, options.themeId);
  params.set(EMBED_CUSTOMIZATION_QUERY_PARAM, options.customizationLocator);
  return `${options.basePath}${buildReadingPath({
    language: options.language,
    translationId: passage.translation,
    bookId: passage.book as BookId,
    chapter: passage.chapter,
  })}?${params.toString()}`;
}

/** The sample's own link, from the site's root; `claim` opens "Make it yours". */
export function showcaseBibleUrl(
  basePath: string,
  customizationLocator: string,
  options: { claim?: boolean } = {}
): string {
  const params = new URLSearchParams({
    [EMBED_CUSTOMIZATION_QUERY_PARAM]: customizationLocator,
  });
  if (options.claim) {
    params.set("claim", "1");
  }
  return `${basePath}/?${params.toString()}`;
}

/** A sample's showcase page, from the site's root. */
export function showcasePageUrl(
  basePath: string,
  customizationLocator: string,
  token: string
): string {
  const params = new URLSearchParams({
    [EMBED_CUSTOMIZATION_QUERY_PARAM]: customizationLocator,
    [SHOWCASE_QUERY_PARAM]: token,
  });
  return `${basePath}/?${params.toString()}`;
}

/**
 * A featured playlist's page, from the site's root, opened in the sample's
 * branding so it keeps the sample's look.
 */
export function showcasePlaylistUrl(options: {
  basePath: string;
  language: string;
  playlistLocator: string;
  title: string | null;
  customizationLocator: string;
}): string {
  const params = new URLSearchParams({
    [EMBED_CUSTOMIZATION_QUERY_PARAM]: options.customizationLocator,
  });
  return `${options.basePath}${buildSharedPagePath({
    kind: "playlist",
    language: options.language,
    locator: options.playlistLocator,
    title: options.title,
  })}?${params.toString()}`;
}
