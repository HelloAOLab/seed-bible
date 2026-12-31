import { computed, effect, signal, type ReadonlySignal } from "@preact/signals";
import type { CasualOSManager } from "./OsManager";
import type { NavigationManager } from "./NavigationManager";
import { userProfileSchema } from "./LoginManager";
import {
  findCustomizationByLocator,
  type LoadedCustomizationLookup,
} from "./customizationLookup";
import {
  parseRecordLocator,
  parseSharedPagePath,
  type SharedPageKind,
} from "./SharedPagePath";

/**
 * The record a shared content page (`/{lang}/playlist/...`,
 * `/{lang}/reading-plan/...`) shows, with its author's display name (null
 * when they have none, or their profile couldn't be read).
 */
export interface SharedPage<T> {
  locator: string;
  item: T;
  authorName: string | null;
}

/**
 * A completed shared-page load, embedded by SSR so the client can skip
 * re-fetching it. `item` is null when the load found nothing. It crossed a
 * server/client boundary as JSON, so it is re-validated before use.
 */
export interface SharedPageSeed<T> {
  locator: string;
  item: T | null;
  authorName: string | null;
}

export interface SharedPageLoader<T> {
  /** The record the current page shows, once it has loaded. */
  page: ReadonlySignal<SharedPage<T> | null>;
  /** True when the current page's record was looked up and doesn't exist. */
  notFound: ReadonlySignal<boolean>;
  /**
   * True when the current page's record couldn't be loaded for a reason
   * other than it not existing (a network or server error), so the visitor
   * can be offered a retry rather than being told it's gone. Only ever set
   * on the client: a server render that couldn't load the record embeds no
   * seed, so the client loads it again itself, and putting the error in the
   * server's HTML would contradict whatever that load finds.
   */
  loadFailed: ReadonlySignal<boolean>;
  /** True while a {@link retry} is in flight. */
  retrying: ReadonlySignal<boolean>;
  /** Loads the current page's record again, e.g. after a failed load. */
  retry: () => Promise<void>;
  /**
   * Settles once the initial page's record has loaded (or during SSR, once a
   * timeout gives up on it). SSR waits on this so the page's title, meta and
   * modal describe the record. Resolved immediately when the page didn't
   * start on this kind of shared page.
   */
  initialLoadPromise: Promise<void>;
  /**
   * The initial page's completed load, for `entry-ssr.tsx` to embed. Null
   * when the page isn't this kind of shared page or the load hadn't finished
   * (the SSR timeout fired first) — seeding "not found" for a load that
   * merely timed out would hide a record that exists.
   */
  getSeed: () => SharedPageSeed<T> | null;
  /**
   * Shows `item` on its page without loading it again, for an in-app
   * navigation to the page of a record that's already loaded. Takes effect
   * once the URL is on that page; the author's name is looked up meanwhile.
   */
  show: (locator: string, item: T) => void;
  /**
   * The record of the page the URL is on, for something else that needs it, so
   * the two can't disagree about whether it loaded. Shares the page's read when
   * one is in progress and reads it again for both otherwise. Doesn't wait for
   * the author's name. Null when there's no such record or it can't be read.
   */
  load: (locator: string) => Promise<T | null>;
}

interface Schema<T> {
  safeParse(
    data: unknown
  ): { success: true; data: T } | { success: false; error: unknown };
}

const SSR_SHARED_PAGE_TIMEOUT_MS = 5000;

/**
 * Who a shared playlist or reading plan is credited to: the user who made it,
 * the record it's stored in, and the Custom Branding whose content library
 * it says holds it.
 */
export interface SharedPageAuthor {
  authorUserId: string;
  recordName: string;
  customizationLocator?: string;
}

/**
 * Reads a user's display name from their public profile record. Null when
 * they have none, or it couldn't be read. Read straight from the record
 * rather than through `LoginManager.getUserProfile`, which is written for
 * the signed-in user's own profile.
 */
async function loadProfileName(
  os: CasualOSManager,
  userId: string
): Promise<string | null> {
  try {
    const profile = await os.getData(userId, "profile");
    if (!profile.success) {
      return null;
    }
    const parsed = userProfileSchema.safeParse(profile.data);
    return parsed.success ? parsed.data.name.trim() || null : null;
  } catch (err) {
    console.warn("Failed to load author profile:", err);
    return null;
  }
}

/**
 * The name a shared playlist or reading plan is shown "By": its Custom
 * Branding's name when it's from one's content library, since it's the
 * ministry's and not whoever on its team happened to make it; otherwise its
 * author's display name. Its author writes `customizationLocator`, so the
 * branding is only credited when it's stored in that branding's library;
 * otherwise anyone could put a ministry's name on their own playlist. Falls
 * back to the author when the branding can't be read, or doesn't own the
 * record. Null when neither has a name. `findLoadedCustomization` saves
 * reading the branding again when it's the one the app already has, as it
 * usually is: a library's share links open in its branding.
 */
export async function loadSharedPageAuthorName(
  os: CasualOSManager,
  author: SharedPageAuthor,
  findLoadedCustomization?: LoadedCustomizationLookup
): Promise<string | null> {
  const locator = author.customizationLocator;
  if (locator) {
    const customization = await (findLoadedCustomization?.(locator) ??
      findCustomizationByLocator(os, locator).then(
        (found) => found?.customization ?? null
      ));
    const name =
      customization?.contentRecordName === author.recordName
        ? customization.name.trim()
        : null;
    if (name) {
      return name;
    }
  }
  return loadProfileName(os, author.authorUserId);
}

/**
 * Loads the record behind a shared content page of one `kind` whenever the
 * URL is on one, plus its author's name.
 */
export function createSharedPageLoader<T>(options: {
  os: CasualOSManager;
  navigation: Pick<NavigationManager, "currentUrl" | "initialUrl" | "basePath">;
  kind: SharedPageKind;
  schema: Schema<T>;
  author: (item: T) => SharedPageAuthor;
  initialSeed?: SharedPageSeed<T>;
  /** The branding the app already has, so a library's isn't read again. */
  findLoadedCustomization?: LoadedCustomizationLookup;
}): SharedPageLoader<T> {
  const {
    os,
    navigation,
    kind,
    schema,
    author,
    initialSeed,
    findLoadedCustomization,
  } = options;
  const loadAuthorName = (item: T) =>
    loadSharedPageAuthorName(os, author(item), findLoadedCustomization);

  const locatorFor = (url: URL): string | null => {
    const parsed = parseSharedPagePath(url.pathname, navigation.basePath);
    // The editor loads what it edits itself, and a draft that was never saved
    // isn't missing, so an edit path isn't the page.
    return parsed?.kind === kind && !parsed.edit ? parsed.locator : null;
  };

  const pageLocator = computed(() => locatorFor(navigation.currentUrl.value));

  /**
   * The latest load that actually completed, found or not. A load that
   * errored for any other reason than "not found" leaves this untouched, so
   * it is never mistaken for a missing record.
   */
  const result = signal<SharedPageSeed<T> | null>(null);

  const page = computed<SharedPage<T> | null>(() => {
    const locator = pageLocator.value;
    const current = result.value;
    if (!locator || current?.locator !== locator || !current.item) {
      return null;
    }
    return { locator, item: current.item, authorName: current.authorName };
  });

  const notFound = computed<boolean>(() => {
    const locator = pageLocator.value;
    const current = result.value;
    return !!locator && current?.locator === locator && !current.item;
  });

  /**
   * `item` is null when there's no such record. Resolves to null when the read
   * failed for any other reason.
   */
  const readItem = async (
    locator: string
  ): Promise<{ item: T | null } | null> => {
    const missing = { item: null };
    const parsed = parseRecordLocator(locator);
    if (!parsed) {
      return missing;
    }
    try {
      const record = await os.getData(parsed.recordName, parsed.address);
      if (!record.success) {
        if (record.errorCode === "data_not_found") {
          return missing;
        }
        console.error(`Failed to load ${kind} page:`, record.errorCode);
        return null;
      }
      const itemResult = schema.safeParse(record.data);
      if (!itemResult.success) {
        console.warn(`Invalid ${kind} record for locator:`, locator);
        return missing;
      }
      return { item: itemResult.data };
    } catch (err) {
      console.error(`Failed to load ${kind} page:`, err);
      return null;
    }
  };

  /** Resolves to null when the load failed for a reason other than "not found". */
  const withAuthor = async (
    locator: string,
    read: { item: T | null } | null
  ): Promise<SharedPageSeed<T> | null> => {
    if (!read?.item) {
      return read && { locator, item: null, authorName: null };
    }
    try {
      return {
        locator,
        item: read.item,
        authorName: await loadAuthorName(read.item),
      };
    } catch (err) {
      console.error(`Failed to load ${kind} page:`, err);
      return null;
    }
  };

  const validateSeed = (seed: SharedPageSeed<T>): SharedPageSeed<T> | null => {
    if (seed.item === null) {
      return { locator: seed.locator, item: null, authorName: null };
    }
    const parsed = schema.safeParse(seed.item);
    if (!parsed.success) {
      return null;
    }
    return {
      locator: seed.locator,
      item: parsed.data,
      authorName: typeof seed.authorName === "string" ? seed.authorName : null,
    };
  };

  /** The locator most recently requested, so a URL effect re-run doesn't re-fetch it. */
  let requestedLocator: string | null = null;

  /** The locator whose latest load failed for a reason other than "not found". */
  const failedLocator = signal<string | null>(null);
  const retrying = signal(false);

  /**
   * The newest load, until it completes. An older one that finishes late is
   * ignored, even for the same record: a newer one decides what's shown.
   */
  let loading: {
    locator: string;
    read: Promise<{ item: T | null } | null>;
  } | null = null;

  const request = async (locator: string): Promise<void> => {
    requestedLocator = locator;
    const current = { locator, read: readItem(locator) };
    loading = current;
    const loaded = await withAuthor(locator, await current.read);
    if (loading !== current) {
      return;
    }
    loading = null;
    if (loaded) {
      result.value = loaded;
      failedLocator.value = null;
    } else if (!import.meta.env.SSR) {
      failedLocator.value = locator;
    }
  };

  const load = async (locator: string): Promise<T | null> => {
    if (loading?.locator !== locator) {
      void request(locator);
    }
    return (await loading?.read)?.item ?? null;
  };

  const loadFailed = computed<boolean>(() => {
    const locator = pageLocator.value;
    return (
      !!locator &&
      failedLocator.value === locator &&
      result.value?.locator !== locator
    );
  });

  const retry = async (): Promise<void> => {
    const locator = pageLocator.peek();
    if (!locator || retrying.peek()) {
      return;
    }
    retrying.value = true;
    try {
      await request(locator);
    } finally {
      retrying.value = false;
    }
  };

  const initialLocator = locatorFor(navigation.initialUrl);
  /** Whether the initial load actually finished (unlike the promise, never forced by the SSR timeout). */
  let initialLoadCompleted = false;
  let resolveInitialLoad: () => void = () => {};
  const initialLoadPromise = new Promise<void>((resolve) => {
    resolveInitialLoad = resolve;
  });

  if (initialLocator) {
    const seed =
      initialSeed?.locator === initialLocator
        ? validateSeed(initialSeed)
        : null;
    if (seed) {
      requestedLocator = initialLocator;
      result.value = seed;
      initialLoadCompleted = true;
      resolveInitialLoad();
    } else {
      void request(initialLocator).then(() => {
        initialLoadCompleted = true;
        resolveInitialLoad();
      });
      // Backstop so an `os.getData()` that never answers can't hold an SSR
      // request open; the client never waits on this promise.
      if (import.meta.env.SSR) {
        const timer = setTimeout(() => {
          console.warn(
            `Timed out waiting for ${kind} page load:`,
            initialLocator
          );
          resolveInitialLoad();
        }, SSR_SHARED_PAGE_TIMEOUT_MS);
        void initialLoadPromise.then(() => clearTimeout(timer));
      }
    }
  } else {
    resolveInitialLoad();
  }

  // Later in-app navigations onto a shared page load it the same way.
  effect(() => {
    const locator = pageLocator.value;
    if (locator && locator !== requestedLocator) {
      void request(locator);
    }
  });

  const show = (locator: string, item: T): void => {
    requestedLocator = locator;
    loading = null;
    failedLocator.value = null;
    result.value = { locator, item, authorName: null };
    void loadAuthorName(item).then((authorName) => {
      const current = result.peek();
      if (authorName && current?.locator === locator && current.item === item) {
        result.value = { ...current, authorName };
      }
    });
  };

  const getSeed = (): SharedPageSeed<T> | null => {
    if (!initialLocator || !initialLoadCompleted) {
      return null;
    }
    const current = result.peek();
    return current?.locator === initialLocator ? current : null;
  };

  return {
    page,
    notFound,
    loadFailed,
    retrying,
    retry,
    initialLoadPromise,
    getSeed,
    show,
    load,
  };
}
