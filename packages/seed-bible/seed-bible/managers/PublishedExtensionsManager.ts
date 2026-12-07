import { computed, signal, type ReadonlySignal } from "@preact/signals";
import type { CasualOSManager } from "./OsManager";
import type { LoginManager } from "./LoginManager";
import type { NavigationManager } from "./NavigationManager";
import {
  isExtensionSet,
  withResolvedMedia,
  type ExtensionMeta,
} from "./ExtensionManager";
import { toShareableUrl } from "../app/publicLinks";

/**
 * Where `seed-bible-extension-scripts publish` keeps each set in the
 * publisher's own record: `extension-sets/<extension id>`. Kept in step with
 * `extensionSetAddress` in that package by hand, since it's a Node CLI the
 * app can't import from.
 */
export const EXTENSION_SET_ADDRESS_PREFIX = "extension-sets/";

/** One extension the signed-in user has published to their account. */
export interface PublishedExtension {
  /** The data record holding the set, in the user's own record. */
  address: string;
  /** The link the set is read from: what people add in Settings. */
  setUrl: string;
  /** The bundle's link, as the set names it. */
  bundleUrl: string;
  meta: ExtensionMeta;
}

export type PublishedExtensionsStatus = "idle" | "loading" | "ready" | "error";

export interface PublishedExtensionsManager {
  /** In the order the record lists them, which is by extension id. */
  published: ReadonlySignal<PublishedExtension[]>;
  status: ReadonlySignal<PublishedExtensionsStatus>;
  /**
   * Lists the signed-in user's published extensions. A refresh over a list
   * that's already loaded keeps it on screen while it runs, and keeps it if
   * the refresh fails.
   */
  load: () => Promise<void>;
  /** A link that opens Seed Bible and offers to install the extension. */
  shareUrl: (extension: PublishedExtension) => string;
  /**
   * Unpublishes an extension: its set goes, so the link stops working for
   * everyone, including people who installed from it. Throws, leaving it
   * listed, when the set can't be erased.
   */
  remove: (extension: PublishedExtension) => Promise<void>;
}

/** The plain GET address the records server reads a data record from. */
export function recordDataUrl(
  endpoint: string,
  recordName: string,
  address: string
): string {
  const url = new URL("/api/v2/records/data", endpoint);
  url.searchParams.set("recordName", recordName);
  url.searchParams.set("address", address);
  return url.href;
}

/**
 * Reads one listed record as a published extension, or null for anything
 * that isn't a set the CLI would have written. The CLI writes one extension
 * per set, so a set with more than one, or none, isn't one of its sets.
 */
export function parsePublishedExtension(
  item: { address: string; data: unknown },
  setUrl: string
): PublishedExtension | null {
  if (!isExtensionSet(item.data) || item.data.extensions.length !== 1) {
    return null;
  }
  const extension = item.data.extensions[0]!;
  if (!("url" in extension)) {
    return null;
  }
  let bundleUrl: string;
  try {
    bundleUrl = new URL(extension.url, setUrl).href;
  } catch {
    return null;
  }
  return {
    address: item.address,
    setUrl,
    bundleUrl,
    meta: withResolvedMedia(extension.meta, setUrl),
  };
}

/**
 * The bundle links a listed record names, read loosely: a record that isn't
 * a valid set can still point at a bundle, and erasing that bundle would
 * break it.
 */
function bundleUrlsOf(data: unknown, setUrl: string): string[] {
  const extensions = (data as { extensions?: unknown } | null)?.extensions;
  if (!Array.isArray(extensions)) {
    return [];
  }
  return extensions.flatMap((extension) => {
    const url = (extension as { url?: unknown } | null)?.url;
    if (typeof url !== "string") {
      return [];
    }
    try {
      return [new URL(url, setUrl).href];
    } catch {
      return [];
    }
  });
}

export function createPublishedExtensionsManager(options: {
  os: Pick<CasualOSManager, "listDataWithPrefix" | "eraseData" | "eraseFile">;
  login: Pick<LoginManager, "userId">;
  navigation: Pick<NavigationManager, "basePath" | "currentUrl">;
  /** The records server the user's account lives on. */
  recordsEndpoint: string;
}): PublishedExtensionsManager {
  const { os, login, navigation, recordsEndpoint } = options;
  const published = signal<PublishedExtension[]>([]);
  const status = signal<PublishedExtensionsStatus>("idle");
  /** Whose list `published` holds, so a different user's never shows. */
  let loadedFor: string | null = null;
  /**
   * Every record the last load found under the prefix, including ones that
   * aren't listed because they aren't a set the CLI writes: a bundle is only
   * erased when none of them uses it.
   */
  let listedItems: { address: string; data: unknown }[] = [];
  /** The running load, and whose account it is reading. */
  let inFlight: { userId: string; promise: Promise<void> } | null = null;
  /**
   * Bumped by each load and each unpublish. A load whose number is no longer
   * current has been overtaken, so its result is dropped rather than written
   * over a newer list — such as one an extension was just unpublished from.
   */
  let generation = 0;

  const runLoad = async (userId: string): Promise<void> => {
    const ownGeneration = ++generation;
    const isCurrent = () =>
      ownGeneration === generation && login.userId.peek() === userId;
    const quiet = loadedFor === userId && status.peek() === "ready";
    if (!quiet) {
      published.value = [];
      loadedFor = null;
      status.value = "loading";
    }
    try {
      const items = await os.listDataWithPrefix(
        userId,
        EXTENSION_SET_ADDRESS_PREFIX
      );
      if (!isCurrent()) {
        return;
      }
      listedItems = items;
      published.value = items
        .map((item) =>
          parsePublishedExtension(
            item,
            recordDataUrl(recordsEndpoint, userId, item.address)
          )
        )
        .filter((item): item is PublishedExtension => item !== null);
      loadedFor = userId;
      status.value = "ready";
    } catch (error) {
      console.error("Error listing published extensions:", error);
      if (!quiet && isCurrent()) {
        status.value = "error";
      }
    }
  };

  const load = (): Promise<void> => {
    const userId = login.userId.peek();
    if (!userId) {
      generation++;
      inFlight = null;
      published.value = [];
      listedItems = [];
      status.value = "idle";
      loadedFor = null;
      return Promise.resolve();
    }
    if (inFlight?.userId === userId) {
      return inFlight.promise;
    }
    const promise = runLoad(userId).finally(() => {
      if (inFlight?.promise === promise) {
        inFlight = null;
      }
    });
    inFlight = { userId, promise };
    return promise;
  };

  const shareUrl = (extension: PublishedExtension): string => {
    const url = new URL(
      `${navigation.basePath}/`,
      navigation.currentUrl.peek()
    );
    url.searchParams.set("extensionSet", extension.setUrl);
    url.searchParams.set(`autoinstall-${extension.meta.id}`, "true");
    return toShareableUrl(url).href;
  };

  const remove = async (extension: PublishedExtension): Promise<void> => {
    const userId = login.userId.peek();
    if (!userId) {
      throw new Error("Sign in to remove a published extension.");
    }
    // The set goes first: once it's gone nobody can install the extension,
    // so a bundle that then fails to erase is only wasted space, never a
    // set pointing at code that's missing.
    const erased = await os.eraseData(userId, extension.address);
    if (!erased.success) {
      throw new Error(
        `Couldn't erase ${extension.address}: ${erased.errorCode}`
      );
    }
    // A load that read the list before this erase would put it back.
    generation++;
    inFlight = null;
    published.value = published.value.filter(
      (item) => item.address !== extension.address
    );
    listedItems = listedItems.filter(
      (item) => item.address !== extension.address
    );

    // Files are stored by their contents, so two sets with the same bundle
    // share one file. Images are left alone for the same reason: an icon
    // can be the very file the user also picked as a playlist cover.
    const stillUsed = listedItems.some((item) =>
      bundleUrlsOf(
        item.data,
        recordDataUrl(recordsEndpoint, userId, item.address)
      ).includes(extension.bundleUrl)
    );
    if (!stillUsed) {
      try {
        const result = await os.eraseFile(userId, extension.bundleUrl);
        if (!result.success && result.errorCode !== "file_not_found") {
          console.warn("Couldn't erase a published bundle:", result);
        }
      } catch (error) {
        console.warn("Couldn't erase a published bundle:", error);
      }
    }
  };

  return {
    published: computed(() => published.value),
    status: computed(() => status.value),
    load,
    shareUrl,
    remove,
  };
}
