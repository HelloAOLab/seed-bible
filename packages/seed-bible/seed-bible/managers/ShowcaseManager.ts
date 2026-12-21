import { effect, signal, type ReadonlySignal } from "@preact/signals";
import { z } from "zod";
import type { BookId } from "./BibleDataManager";
import {
  showcaseSchema,
  type Showcase,
  type ShowcasePassage,
} from "./customContent/importApi";
import type { ContentImportService } from "./customContent/importClient";
import { ContentLibraryError } from "./customContent/publish";
import { buildCustomizationLocator } from "./customizationModel";
import {
  EMBED_CUSTOMIZATION_QUERY_PARAM,
  EMBED_SHOWCASE_DESKTOP_VALUE,
  EMBED_SHOWCASE_VALUE,
  EMBED_THEME_QUERY_PARAM,
} from "./EmbedMode";
import { safeLocalStorage } from "../app/ssrEnv";
import { userProfileSchema } from "./LoginManager";
import { PlaylistSchema, type Playlist } from "./PlaylistManager";
import { buildReadingPath } from "./ReadingUrlPath";
import {
  buildSharedPagePath,
  parseRecordLocator,
  type SharedPageKind,
} from "./SharedPagePath";
import { buildStaticPagePath } from "./StaticPagePath";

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
export function namesABible(name: string): boolean {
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

/**
 * Whether the branding a read showcase names is missing once the app is done
 * loading it: deleted, or a custom domain's own, which can't be swapped. The
 * page then says the preview isn't available.
 */
export function isShowcaseBrandingGone(
  showcase: Showcase | null,
  customization: { id: string } | null,
  customizationSettled: boolean
): boolean {
  return (
    showcase !== null &&
    customizationSettled &&
    customization?.id !== showcase.brandingId
  );
}

export interface ShowcaseMeta {
  /** The browser tab's title. */
  title: string;
  /** The title a link preview shows (`og:title`, `twitter:title`). */
  socialTitle: string;
  /** `<meta name="description">` and the link preview's text. */
  description: string;
}

/**
 * A showcase page's title and description, for each state the page draws:
 * named after the sample once both are read, and saying so when the
 * preview is gone. `siteName` ends the tab title where the title doesn't
 * already name the Bible.
 */
export function showcaseMeta(
  t: Translate,
  options: {
    status: ShowcaseStatus;
    showcase: Showcase | null;
    /** The sample's name, once its branding has loaded. */
    name: string | null;
    brandingGone: boolean;
    siteName: string;
  }
): ShowcaseMeta {
  const { status, showcase, name, siteName } = options;
  const withSite = (title: string, description: string): ShowcaseMeta => ({
    title: `${title} | ${siteName}`,
    socialTitle: title,
    description,
  });
  if (status === "removed") {
    return withSite(
      t("showcase-removed-title", {
        defaultValue: "This preview has been removed",
      }),
      t("showcase-removed-text", {
        defaultValue:
          "The sample Bible and this page are gone for good. Thank you for taking a look.",
      })
    );
  }
  if (status === "notFound" || (status === "ready" && options.brandingGone)) {
    return withSite(
      t("showcase-not-found-title", {
        defaultValue: "This preview isn't available",
      }),
      t("showcase-not-found-text", {
        defaultValue:
          "It may have been removed, or the link may be incomplete.",
      })
    );
  }
  const preparedBy = t("showcase-meta-description", {
    defaultValue: "A private preview prepared by AO Lab",
  });
  if (status === "error") {
    return withSite(
      t("showcase-error-title", {
        defaultValue: "This preview couldn't be loaded",
      }),
      preparedBy
    );
  }
  if (status === "loading" || !showcase || !name) {
    return withSite(
      t("showcase-meta-title", { defaultValue: "A private preview" }),
      preparedBy
    );
  }
  const title = showcaseTitle(t, name);
  const ministry = showcase.preparedFor.trim();
  return {
    title,
    socialTitle: title,
    description: showcase.claimed
      ? t("showcase-live-meta-description", {
          ministry: ministry || name,
          defaultValue: "Claimed by {{ministry}}. This Bible is now live.",
        })
      : ministry
        ? t("showcase-meta-description-for", {
            ministry,
            defaultValue:
              "A private preview prepared for {{ministry}} by AO Lab: your name, your colors and your teaching beside the text.",
          })
        : preparedBy,
  };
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
 * A read of a showcase, which the server embeds in the page (see
 * `entry-ssr.tsx`'s `<!-- SHOWCASE_JSON -->`) so the browser starts from the
 * page the server drew instead of reading it again. Only a read that
 * settled what the page shows: one that failed is read again in the browser.
 * It's embedded even when the server gave up waiting on the playlist and
 * the contact's picture (`complete: false`), since the record alone names
 * the branding the page was drawn in; the browser then reads the rest.
 */
export const showcaseSeedSchema = z.object({
  token: z.string(),
  status: z.enum(["ready", "notFound"]),
  showcase: showcaseSchema.nullable(),
  playlist: PlaylistSchema.nullable(),
  contactPicture: z.string().nullable(),
  complete: z.boolean(),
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
  /**
   * The read to embed in a server-rendered page; null if the record wasn't
   * read. `complete` is false while the playlist or picture are still read.
   */
  getSeed(): ShowcaseSeed | null;
  /** Reads the showcase again, as the page's "Try again" does. */
  load(): Promise<void>;
  /** Deletes the sample and its showcase, for a ministry turning it down. */
  remove(): Promise<boolean>;
}

export function createShowcaseManager(deps: {
  token: string;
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
      showcase.value = found;
      status.value = "ready";
      remember(found);
      await loadExtras(found);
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

  /** The playlist and the contact's picture, which `found` only names. */
  const loadExtras = async (found: Showcase) => {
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
  const seeded = seed.success && seed.data.token === deps.token;
  // Whether the first read has finished, playlist and picture included, so
  // a server render that gave up waiting says its seed is partial.
  let firstLoadDone = false;
  let initialLoadPromise: Promise<void>;
  if (seeded) {
    const { showcase: found } = seed.data;
    showcase.value = found;
    playlist.value = seed.data.playlist;
    contactPicture.value = seed.data.contactPicture;
    status.value = seed.data.status;
    remember(found);
    if (seed.data.complete || !found) {
      firstLoadDone = true;
      initialLoadPromise = Promise.resolve();
    } else {
      initialLoadPromise = loadExtras(found).then(() => {
        firstLoadDone = true;
      });
    }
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
    return settled === "ready" || settled === "notFound"
      ? {
          token: deps.token,
          status: settled,
          showcase: showcase.peek(),
          playlist: playlist.peek(),
          contactPicture: contactPicture.peek(),
          complete: firstLoadDone,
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
 * The branding a showcase page is drawn in (`{studioId}.{brandingId}`), which
 * its record names: at once when the showcase is already read (the server's
 * read came with the page), else once it is. Null when there's no showcase.
 * A server render settles with the first read, or when it gives up waiting;
 * a browser whose first read failed waits for "Try again" to succeed.
 */
export function showcaseCustomizationLocator(
  manager: ShowcaseManager
): string | null | Promise<string | null> {
  const locatorOf = () => {
    const found = manager.showcase.peek();
    return found
      ? buildCustomizationLocator(found.studioId, found.brandingId)
      : null;
  };
  const isSettled = (status: ShowcaseStatus) =>
    status === "ready" || status === "notFound" || status === "removed";
  if (isSettled(manager.status.peek())) {
    return locatorOf();
  }
  if (import.meta.env.SSR) {
    return manager.initialLoadPromise.then(locatorOf);
  }
  return new Promise((resolve) => {
    const dispose = effect(() => {
      if (isSettled(manager.status.value)) {
        resolve(locatorOf());
        queueMicrotask(() => dispose());
      }
    });
  });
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
  /** A desktop frame shows the app's sidebar and toolbar; a phone's doesn't. */
  device: "desktop" | "phone";
}): string {
  const { passage } = options;
  const params = new URLSearchParams();
  if (passage.verses) {
    params.set("verse", passage.verses);
  }
  params.set(
    "embed",
    options.device === "desktop"
      ? EMBED_SHOWCASE_DESKTOP_VALUE
      : EMBED_SHOWCASE_VALUE
  );
  params.set(EMBED_THEME_QUERY_PARAM, options.themeId);
  params.set(EMBED_CUSTOMIZATION_QUERY_PARAM, options.customizationLocator);
  return `${options.basePath}${buildReadingPath({
    language: options.language,
    translationId: passage.translation,
    bookId: passage.book as BookId,
    chapter: passage.chapter,
  })}?${params.toString()}`;
}

/**
 * The sample's Today page, from the site's root, in its branding; `claim`
 * opens "Make it yours".
 */
export function showcaseBibleUrl(options: {
  basePath: string;
  language: string;
  customizationLocator: string;
  claim?: boolean;
}): string {
  const params = new URLSearchParams({
    [EMBED_CUSTOMIZATION_QUERY_PARAM]: options.customizationLocator,
  });
  if (options.claim) {
    params.set("claim", "1");
  }
  return `${options.basePath}${buildStaticPagePath({
    language: options.language,
    page: "today",
  })}?${params.toString()}`;
}

/**
 * A playlist or reading plan's page, from the site's root, opened in the
 * sample's branding so it keeps the sample's look.
 */
export function showcaseSharedPageUrl(options: {
  basePath: string;
  language: string;
  kind: SharedPageKind;
  locator: string;
  title: string | null;
  customizationLocator: string;
}): string {
  const params = new URLSearchParams({
    [EMBED_CUSTOMIZATION_QUERY_PARAM]: options.customizationLocator,
  });
  return `${options.basePath}${buildSharedPagePath({
    kind: options.kind,
    language: options.language,
    locator: options.locator,
    title: options.title,
  })}?${params.toString()}`;
}

/** A passage in the sample's reader, from the site's root. */
export function showcasePassageUrl(options: {
  basePath: string;
  language: string;
  translationId: string;
  bookId: string;
  chapter: number;
  verse?: number;
  customizationLocator: string;
}): string {
  const params = new URLSearchParams();
  if (options.verse !== undefined) {
    params.set("verse", String(options.verse));
  }
  params.set(EMBED_CUSTOMIZATION_QUERY_PARAM, options.customizationLocator);
  return `${options.basePath}${buildReadingPath({
    language: options.language,
    translationId: options.translationId,
    bookId: options.bookId as BookId,
    chapter: options.chapter,
  })}?${params.toString()}`;
}
