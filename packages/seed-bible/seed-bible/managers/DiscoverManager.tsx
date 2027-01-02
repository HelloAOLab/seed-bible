import type { JSX, VNode } from "preact";
import {
  batch,
  computed,
  signal,
  type ReadonlySignal,
  type Signal,
} from "@preact/signals";
import type { TranslatableTitle } from "./BibleToolsManager";
import { SHARED_CONTENT_TYPE_DEFINITIONS } from "./DiscoverSharedContentTypes";
import type { ModalManager } from "./ModalManager";
import { isPlayableVideo } from "./resolveLinkMedia";
import { PlaylistLinkContent } from "../components/PlaylistLinkContent/PlaylistLinkContent";

export type DiscoverView =
  | null
  | "discover"
  | "create_playlist"
  | "play_playlist"
  | "create_annotation";

export interface DiscoverContext {
  translationId: string;
  book: string;
  chapter: number;
  language: string;
}

export interface DiscoverReference {
  book: string;
  chapter: number;
  endChapter?: number;
  verse?: number;
  endVerse?: number;
}

export type DiscoverResult =
  | DiscoverContentResult
  | DiscoverCrossReferenceResult
  | DiscoverStudyNoteResult;

/**
 * A kind of discovered content, named by whoever contributes it — for example
 * `"person_profile"`. Deliberately an open string: extensions bring their own
 * kinds, and core only learns about one when it is registered with
 * {@link DiscoverManager.registerContentType}.
 */
export type DiscoverContentType = string;

/**
 * How core should present one kind of discovered content: the filter chip and
 * section it gets, and whether it shows up in the "All" view.
 *
 * Results only get this treatment while their type is registered. A result
 * whose `contentType` nobody has registered is shown as ordinary content, so
 * an extension that forgets to register — or is uninstalled mid-session —
 * never makes content silently disappear.
 */
export interface DiscoverContentTypeDefinition {
  /** Matched against {@link DiscoverContentResult.contentType}. */
  id: DiscoverContentType;

  /** Label for the type's filter chip and section heading. */
  title: TranslatableTitle;

  /**
   * Keeps this type out of the "All" view, so it only shows once the reader
   * picks its chip. A type that merely has a lot of results should use a high
   * `priority` instead, so readers still find it under "All".
   */
  hiddenByDefault?: boolean;

  /**
   * `"standard"` (the default) lays results out like any other content:
   * image, title, description, then `content`. `"custom"` renders only each
   * result's `content`, for providers whose `content` is already the whole
   * card, title included.
   */
  layout?: "standard" | "custom";

  /** Chip and section order among registered types; lower comes first. */
  priority?: number;
}

/** Where a registered type sorts when it doesn't say. */
const DEFAULT_CONTENT_TYPE_PRIORITY = 500;

/**
 * The media a discovered item links to. Describing it, instead of handling
 * the click, lets core open every source's media the same way: a video plays
 * in the reader (see {@link DiscoverManager.playInline}) and anything else
 * opens in a pop-up.
 */
export interface DiscoverMedia {
  /** A YouTube or Vimeo link, a direct video file, or any other web page. */
  url: string;
  /**
   * `false` opens a video in a pop-up instead of playing it in the reader.
   * Has no effect on a link that isn't a video, which always opens in a
   * pop-up.
   */
  playInline?: boolean;
}

/** Whether clicking `media` plays it in the reader rather than a pop-up. */
export function playsInline(media: DiscoverMedia): boolean {
  if (media.playInline === false) return false;
  return isPlayableVideo(media.url);
}

export interface DiscoverContentResult {
  type: "content";
  contentType?: DiscoverContentType;
  verses?: readonly number[];
  title: string;
  description: string;
  reference: DiscoverReference;
  content?: JSX.Element | VNode;
  /** The person or organization that created the content, e.g. "Bible Project". Results without one are grouped under a generic "Content" section. */
  author?: string;
  /** A preview image URL, shown above the item's title. */
  image?: string;
  /**
   * What the item links to. When set, core opens it on click (see
   * {@link DiscoverMedia}) and `onClick` is ignored.
   */
  media?: DiscoverMedia;
  /**
   * How long the video runs, shown in a corner of its preview image. Ignored
   * unless the item is a video (its `media` is one, or its `contentType` is
   * the shared `"video"` type) with an `image`.
   */
  durationSeconds?: number;
  /** Called when the item's card is clicked, unless it has `media`. */
  onClick?: () => void;
  /**
   * Shown at the top of the reader, above the chapter heading, instead of
   * among the Discover results. Only the active Custom Branding's content
   * library sets it, for the items its owner featured; the reader titles them
   * "From" the branding's name.
   */
  featured?: boolean;
  /**
   * Overrides the type's {@link DiscoverContentTypeDefinition.layout} for
   * this result, so a provider whose `content` is already the whole card can
   * share a section with providers whose results use the standard layout.
   */
  layout?: "standard" | "custom";
}

export interface DiscoverCrossReferenceResult {
  type: "cross-reference";
  reference: DiscoverReference;
  crossReference: DiscoverReference;
}

export interface DiscoverStudyNoteResult {
  type: "study-note";
  reference: DiscoverReference;
  content: JSX.Element | VNode;
}

/** What a provider's {@link DiscoverProvider.search} is asked. */
export interface DiscoverSearchContext {
  /** What the reader typed, trimmed. Never empty. */
  query: string;
  /** The translation the reader has open, or the default one. */
  translationId: string;
  /** That translation's language, as an ISO 639-3 code like `"eng"`. */
  language: string;
  /**
   * Aborted once the reader types something else or closes search, so a
   * provider can cancel a request whose answer nobody will see.
   */
  signal: AbortSignal;
}

/** A verse that matches a search. Selecting it opens the verse. */
export interface DiscoverVerseResult {
  type: "verse";
  translationId: string;
  /** The verse, or a range of verses, to open. */
  reference: DiscoverReference;
  /** How the translation writes the reference, like "John 3:16". */
  label: string;
  /** The verse's text. */
  text: string;
}

/** A book, or one of its chapters, that matches a search. */
export interface DiscoverBookResult {
  type: "book";
  translationId: string;
  book: string;
  /** The book's name, like "Genesis". */
  name: string;
  /** The chapter the query named; without one the book opens at its start. */
  chapter?: number;
}

/**
 * What a search can turn up: anything the Discover panel can show, plus
 * verses and books.
 */
export type DiscoverSearchResult =
  | DiscoverResult
  | DiscoverVerseResult
  | DiscoverBookResult;

/**
 * A source of material for the Discover panel and, optionally, for search. A
 * provider with nothing to show for a chapter, only search results, returns
 * an empty list from `discover`.
 */
export interface DiscoverProvider {
  id: string;
  title: string;
  description: string;
  /** Results for the chapter being read, shown in the Discover panel. */
  discover: (
    context: DiscoverContext
  ) => Promise<DiscoverResult[]> | DiscoverResult[];
  /**
   * Results for what the reader typed into search, best match first.
   * Called once per search (after typing pauses), and not cached.
   */
  search?: (
    context: DiscoverSearchContext
  ) => Promise<DiscoverSearchResult[]> | DiscoverSearchResult[];
}

export interface DiscoverProviderResults {
  providerId: string;
  results: DiscoverResult[];
}

/** One provider's answer to a search. */
export interface DiscoverProviderSearchResults {
  providerId: string;
  results: DiscoverSearchResult[];
  /** Set when the provider failed; `results` is then empty. */
  error?: unknown;
}

/**
 * A note, or the notes on a verse, to scroll the Discover pane's annotations
 * list to once it's open.
 */
export interface DiscoverScrollTarget {
  bookId: string;
  chapterNumber: number;
  /**
   * The note to show: its thread (the note it answers, when it's a reply) is
   * scrolled to and flashed. Works for notes on the whole chapter too, which
   * have no verse. Takes precedence over `verseNumber`.
   */
  annotationId?: string;
  /** The verse whose group of notes is scrolled to and flashed. */
  verseNumber?: number;
  /**
   * The tab whose panel should act on the target. Set when the target is
   * raised together with a switch to a new tab: the panel is mounted per
   * reader slot, not per tab, so until it re-renders it still shows the
   * previous tab, which may be on the same chapter and would take the target
   * for itself. Omitted, any panel showing the chapter acts on it.
   */
  tabId?: string;
}

/**
 * A video the reader chose to watch beside the scripture instead of in a
 * modal. See {@link DiscoverManager.playInline}.
 */
export interface DiscoverInlineVideo {
  /** Identifies the video; playing the same id again leaves the player as is. */
  id: string;
  title: string;
  /** A YouTube or Vimeo watch link, or a direct video file. */
  url: string;
  /** Shown under the title, e.g. "Bible Project". */
  author?: string;
  /**
   * Part of a playing playlist's step rather than picked from Discover, so
   * it shows even in a reader that doesn't show Discover's library (a
   * minimal embed).
   */
  fromPlaylist?: boolean;
}

export interface PlayInlineOptions {
  /** The tab whose reader shows the video; the selected tab when left out. */
  tabId?: string | null;
  /**
   * Opens the player ready but paused, waiting for a press. A video that's
   * already open is left playing or paused as it is.
   */
  paused?: boolean;
}

export interface DiscoverManager {
  /**
   * Adds a provider, replacing any earlier one with the same `id`. Returns a
   * function that removes it again — `yield` it from an extension's `init` so
   * uninstalling the extension takes its results with it. The chapter on
   * screen is rediscovered either way, rather than waiting for the reader to
   * navigate.
   */
  registerDiscoverProvider: (provider: DiscoverProvider) => () => void;

  /** Every registered provider, in registration order. */
  providers: ReadonlySignal<readonly DiscoverProvider[]>;

  /**
   * Declares a kind of discovered content, replacing any earlier definition
   * with the same `id`. Returns a function that removes it again.
   */
  registerContentType: (
    definition: DiscoverContentTypeDefinition
  ) => () => void;

  /**
   * Registers the shared content types ("People", "Videos" and so on; see
   * `SHARED_CONTENT_TYPES`) for as long as at least one caller holds them, and returns the
   * release — `yield` it from an extension's `init`. Counted rather than
   * registered per caller, so that with two providers using them, removing
   * one doesn't take the sections away from the other. Releasing twice is
   * safe.
   */
  retainSharedContentTypes: () => () => void;

  /** Registered content types, sorted by `priority` then registration order. */
  contentTypes: ReadonlySignal<readonly DiscoverContentTypeDefinition[]>;

  discover: (
    context: DiscoverContext
  ) => AsyncIterable<DiscoverProviderResults>;
  /**
   * Asks every provider with a `search` at once and yields each answer as it
   * arrives, so fast providers show before slow ones. Every provider yields
   * exactly once: a failed one yields with `error` set rather than ending the
   * search. Nothing is yielded once `context.signal` is aborted.
   */
  search: (
    context: DiscoverSearchContext
  ) => AsyncIterable<DiscoverProviderSearchResults>;
  /**
   * Providers that have already answered for this chapter, in registration
   * order. Does not start a lookup. An empty `results` array means that
   * provider answered and had nothing; a lookup still in flight is omitted.
   */
  cachedResults: (context: DiscoverContext) => DiscoverProviderResults[];
  /**
   * UI locale cached answers were built in. A change drops every stored
   * answer: providers render card text in that locale when `discover()` runs,
   * and `DiscoverContext.language` is the Bible translation, not this.
   */
  setUiLanguage: (language: string) => void;
  /** Which sub-view of the discover pane is shown, or null when closed. */
  view: Signal<DiscoverView>;
  /** True whenever `view` is non-null, i.e. the discover pane is open. */
  isDiscoverOpen: ReadonlySignal<boolean>;
  /**
   * Set when Discover is opened to search (the toolbar's Discover button on
   * mobile): the Discover pane's search box takes focus as it opens, and
   * clears this.
   */
  focusSearch: Signal<boolean>;
  /**
   * Collapses "play_playlist" back to "discover" when nothing is actually
   * playing. Takes a plain boolean (rather than owning a playback signal
   * itself) because DiscoverManager is constructed before PlaylistManager's
   * playback state exists.
   */
  resolveActualView: (isPlaying: boolean) => DiscoverView;
  /**
   * Set when an annotated verse number is clicked on desktop, or a note is
   * opened from another screen; consumed once by the annotations section to
   * scroll to that note or verse group, then cleared.
   */
  scrollToAnnotation: Signal<DiscoverScrollTarget | null>;

  /**
   * The video playing in the reader's inline player, or null when none is.
   * It stays open across chapter changes until the reader closes it.
   */
  inlineVideo: ReadonlySignal<DiscoverInlineVideo | null>;
  /**
   * The tab that was selected when the video started. Its reader keeps the
   * player while it's on screen, so clicking into the other side of a split
   * view doesn't move the player and restart it.
   */
  inlineVideoTabId: ReadonlySignal<string | null>;
  /**
   * Plays a video in the reader instead of a modal: beside the scripture on
   * wide screens and phones held sideways, above it on phones held upright.
   * Replaces whatever video was playing there. Playing the video that's
   * already open from another tab moves it to that tab. It also closes the
   * Discover popup, and on a phone the Discover pane, which would otherwise
   * cover the player, unless the video opens paused.
   */
  playInline: (video: DiscoverInlineVideo, options?: PlayInlineOptions) => void;
  /** Closes the inline player. */
  closeInlineVideo: () => void;
  /**
   * The video the inline player last closed, if any, until that same video is
   * played again. Whatever fills the
   * player straight after (another tab's playlist putting its step's video
   * back) can't hide that this one was closed rather than replaced.
   */
  lastClosedInlineVideo: () => DiscoverInlineVideo | null;
  /**
   * Whether the inline video is paused: by the app (the reader was covered,
   * the video's tab left the screen, something else started playing, the app
   * went to the background) or by the reader with the player's own controls.
   * A paused player that is drawn again doesn't start by itself, and tapping
   * the video again plays it.
   */
  inlineVideoPaused: ReadonlySignal<boolean>;
  /** Pauses the inline video (see {@link inlineVideoPaused}). */
  pauseInlineVideo: () => void;
  /**
   * Goes up on every {@link pauseInlineVideo}, even one that finds the video
   * already paused: the player sends its pause again, in case it was started
   * without telling the page (a video site that never answers its messages).
   */
  inlineVideoPauses: ReadonlySignal<number>;
  /**
   * Goes up whenever a play starts the inline video, including tapping it
   * again while it's paused. The reader rebuilds the player when it changes,
   * so the new one starts playing from where the last one was.
   */
  inlineVideoStarts: ReadonlySignal<number>;
  /** Records that the inline video is playing again, e.g. the reader pressed play. */
  markInlineVideoPlaying: () => void;
  /**
   * Records that the player paused itself, e.g. the reader pressed its pause
   * button. Unlike {@link pauseInlineVideo} nothing is sent back to it.
   */
  markInlineVideoPaused: () => void;
  /**
   * Opens a discovered item's {@link DiscoverContentResult.media}: plays a
   * video in the reader, or opens anything else in a pop-up. Clicking a
   * result with `media` already does this.
   */
  openMedia: (
    item: Pick<DiscoverContentResult, "title" | "author"> & {
      media: DiscoverMedia;
    }
  ) => void;
}

/** How many distinct chapters (including UI locale) stay cached per session. */
const MAX_CACHED_CHAPTERS = 50;

function discoverContextKey(
  context: DiscoverContext,
  uiLanguage: string
): string {
  return JSON.stringify([
    context.translationId,
    context.book,
    context.chapter,
    context.language,
    uiLanguage,
  ]);
}

interface DiscoverCacheEntry {
  promise: Promise<DiscoverResult[]>;
  /** Set once `promise` resolves. Absent while the lookup is in flight. */
  results?: DiscoverResult[];
}

/**
 * Replaces the entry with `item`'s id, or appends it, and returns an unregister
 * that only removes *that* entry. The identity check matters: when a
 * reinstalled extension replaces its provider, the old install's cleanup
 * running late must not take the new one down with it.
 */
function registerById<T extends { id: string }>(
  list: Signal<readonly T[]>,
  item: T
): () => void {
  const existingIndex = list.peek().findIndex((entry) => entry.id === item.id);
  if (existingIndex >= 0) {
    const next = [...list.peek()];
    next[existingIndex] = item;
    list.value = next;
  } else {
    list.value = [...list.peek(), item];
  }

  return () => {
    if (list.peek().includes(item)) {
      list.value = list.peek().filter((entry) => entry !== item);
    }
  };
}

/**
 * What the manager uses when a discovered item is opened. The tab and layout
 * are functions rather than signals because they are set up after this
 * manager, which the tabs manager needs.
 */
export interface DiscoverManagerOptions {
  selectedTabId?: () => string | null;
  isCompactReader?: () => boolean;
  /** Closes the desktop Discover popup, if it's open. */
  closeDiscoverPopup?: () => void;
  /** Where media that doesn't play inline opens. */
  modals: Pick<ModalManager, "openModal">;
}

export function createDiscoverManager(
  options: DiscoverManagerOptions
): DiscoverManager {
  const providers = signal<readonly DiscoverProvider[]>([]);
  const registeredContentTypes = signal<
    readonly DiscoverContentTypeDefinition[]
  >([]);
  const contentTypes = computed(() =>
    [...registeredContentTypes.value].sort(
      (a, b) =>
        (a.priority ?? DEFAULT_CONTENT_TYPE_PRIORITY) -
        (b.priority ?? DEFAULT_CONTENT_TYPE_PRIORITY)
    )
  );
  let sharedContentTypeHolders = 0;
  let unregisterSharedContentTypes: (() => void) | null = null;
  const view = signal<DiscoverView>(null);
  const isDiscoverOpen = computed(() => !!view.value);
  const focusSearch = signal(false);
  const scrollToAnnotation = signal<DiscoverScrollTarget | null>(null);
  const inlineVideo = signal<DiscoverInlineVideo | null>(null);
  const inlineVideoTabId = signal<string | null>(null);
  let lastClosedInlineVideo: DiscoverInlineVideo | null = null;
  const inlineVideoPaused = signal(false);
  const inlineVideoPauses = signal(0);
  const inlineVideoStarts = signal(0);
  // One answer per provider per chapter. Later registrations and a return
  // visit reuse it; a failed lookup is dropped so the next visit can retry.
  // `chapterOrder` is oldest first and caps how many chapter keys we keep,
  // because a result can hold a JSX tree for the whole session otherwise.
  const resultsByProvider = new Map<string, Map<string, DiscoverCacheEntry>>();
  const chapterOrder: string[] = [];
  let uiLanguage = "";

  function rememberChapter(key: string): void {
    const existing = chapterOrder.indexOf(key);
    if (existing >= 0) {
      chapterOrder.splice(existing, 1);
    }
    chapterOrder.push(key);
    while (chapterOrder.length > MAX_CACHED_CHAPTERS) {
      const evict = chapterOrder.shift();
      if (!evict) break;
      for (const byChapter of resultsByProvider.values()) {
        byChapter.delete(evict);
      }
    }
  }

  function setUiLanguage(language: string): void {
    if (language === uiLanguage) return;
    uiLanguage = language;
    resultsByProvider.clear();
    chapterOrder.length = 0;
  }

  function resolveActualView(isPlaying: boolean): DiscoverView {
    if (view.value === "play_playlist" && !isPlaying) {
      return "discover";
    }
    return view.value;
  }

  function loadProvider(
    provider: DiscoverProvider,
    context: DiscoverContext
  ): DiscoverCacheEntry {
    let byChapter = resultsByProvider.get(provider.id);
    if (!byChapter) {
      byChapter = new Map();
      resultsByProvider.set(provider.id, byChapter);
    }
    const key = discoverContextKey(context, uiLanguage);
    const existing = byChapter.get(key);
    if (existing) {
      rememberChapter(key);
      return existing;
    }

    const chapterCache = byChapter;
    const produced = provider.discover(context);
    const entry: DiscoverCacheEntry = {
      promise: Promise.resolve(produced),
    };
    // The callbacks run after this function stores `entry`, so they can tell
    // a later replacement of this provider from the lookup they belong to.
    entry.promise = entry.promise.then(withMediaClicks).then(
      (results) => {
        if (chapterCache.get(key) === entry) {
          entry.results = results;
        }
        return results;
      },
      (error: unknown) => {
        if (chapterCache.get(key) === entry) {
          chapterCache.delete(key);
        }
        throw error;
      }
    );
    chapterCache.set(key, entry);
    rememberChapter(key);
    return entry;
  }

  function playInline(
    video: DiscoverInlineVideo,
    playOptions: PlayInlineOptions = {}
  ): void {
    const { paused = false } = playOptions;
    if (lastClosedInlineVideo === video) {
      // Open again, so another video taking its place replaces it.
      lastClosedInlineVideo = null;
    }
    batch(() => {
      // A paused video waits for the reader, so it doesn't take the screen.
      if (!paused) {
        options.closeDiscoverPopup?.();
        if (options.isCompactReader?.()) {
          view.value = null;
        }
      }
      const tabId =
        playOptions.tabId !== undefined
          ? playOptions.tabId
          : (options.selectedTabId?.() ?? null);
      const current = inlineVideo.peek();
      if (current?.id === video.id) {
        // The same video can be listed by two sources under different titles:
        // show the one just clicked. The player is keyed on the id and the
        // start count, so this doesn't reload it.
        if (
          current.title !== video.title ||
          current.author !== video.author ||
          current.fromPlaylist !== video.fromPlaylist
        ) {
          inlineVideo.value = video;
        }
        const moved = tabId !== inlineVideoTabId.peek();
        if (paused) {
          if (moved) inlineVideoTabId.value = tabId;
          return;
        }
        // Played again from another tab's Discover panel it moves there, and
        // tapped again while paused it plays; playing already, it's left be.
        if (!moved && !inlineVideoPaused.peek()) return;
        inlineVideoTabId.value = tabId;
        inlineVideoPaused.value = false;
        inlineVideoStarts.value = inlineVideoStarts.peek() + 1;
        return;
      }
      inlineVideoTabId.value = tabId;
      inlineVideo.value = video;
      inlineVideoPaused.value = paused;
      inlineVideoStarts.value = inlineVideoStarts.peek() + 1;
    });
  }

  const openMedia: DiscoverManager["openMedia"] = ({
    title,
    author,
    media,
  }) => {
    // The URL is the identity: two sources listing the same video share the
    // player rather than restarting it.
    const id = `discover-media:${media.url}`;
    if (playsInline(media)) {
      playInline({ id, title, url: media.url, author });
      return;
    }
    options.modals.openModal({
      id,
      title,
      content: () => <PlaylistLinkContent url={media.url} title={title} />,
    });
  };

  /** Gives each result with `media` the click that opens it. */
  function withMediaClicks<T extends DiscoverSearchResult>(results: T[]): T[] {
    return results.map((result) => {
      if (result.type !== "content" || !result.media) return result;
      const media = result.media;
      return {
        ...result,
        onClick: () =>
          openMedia({ title: result.title, author: result.author, media }),
      };
    });
  }

  async function* search(
    context: DiscoverSearchContext
  ): AsyncIterable<DiscoverProviderSearchResults> {
    const { signal } = context;

    const answer = async (
      providerId: string,
      search: NonNullable<DiscoverProvider["search"]>
    ): Promise<DiscoverProviderSearchResults> => {
      try {
        const results = await search(context);
        return { providerId, results: withMediaClicks(results) };
      } catch (error) {
        if (!signal.aborted) {
          console.error(
            `Search provider "${providerId}" failed for "${context.query}"`,
            error
          );
        }
        return { providerId, results: [], error };
      }
    };

    const remaining = new Map<string, Promise<DiscoverProviderSearchResults>>();
    for (const provider of providers.peek()) {
      if (provider.search) {
        remaining.set(provider.id, answer(provider.id, provider.search));
      }
    }

    // Ends the wait as soon as the search is cancelled, even if a provider
    // never answers.
    const cancelled = new Promise<null>((resolve) => {
      if (signal.aborted) resolve(null);
      signal.addEventListener("abort", () => resolve(null), { once: true });
    });

    while (remaining.size > 0) {
      const next = await Promise.race([...remaining.values(), cancelled]);
      if (next === null || signal.aborted) return;
      remaining.delete(next.providerId);
      yield next;
    }
  }

  function cachedResults(context: DiscoverContext): DiscoverProviderResults[] {
    const key = discoverContextKey(context, uiLanguage);
    const ready: DiscoverProviderResults[] = [];
    for (const provider of providers.value) {
      const entry = resultsByProvider.get(provider.id)?.get(key);
      if (!entry || entry.results === undefined) {
        continue;
      }
      ready.push({ providerId: provider.id, results: entry.results });
    }
    return ready;
  }

  return {
    registerDiscoverProvider(provider: DiscoverProvider): () => void {
      const previous = providers
        .peek()
        .find((entry) => entry.id === provider.id);
      // A replacement can answer differently for chapters this id already
      // answered. The same provider object registered again keeps its cache.
      if (previous && previous !== provider) {
        resultsByProvider.delete(provider.id);
      }
      const unregister = registerById(providers, provider);
      return () => {
        const removingCurrent = providers.peek().includes(provider);
        unregister();
        if (removingCurrent) {
          resultsByProvider.delete(provider.id);
        }
      };
    },
    providers,

    registerContentType(definition: DiscoverContentTypeDefinition) {
      return registerById(registeredContentTypes, definition);
    },
    retainSharedContentTypes() {
      if (sharedContentTypeHolders++ === 0) {
        const unregisters = SHARED_CONTENT_TYPE_DEFINITIONS.map((definition) =>
          registerById(registeredContentTypes, definition)
        );
        unregisterSharedContentTypes = () =>
          unregisters.forEach((unregister) => unregister());
      }
      let released = false;
      return () => {
        if (released) {
          return;
        }
        released = true;
        if (--sharedContentTypeHolders === 0) {
          unregisterSharedContentTypes?.();
          unregisterSharedContentTypes = null;
        }
      };
    },
    contentTypes,

    search,
    cachedResults,
    setUiLanguage,
    view,
    isDiscoverOpen,
    focusSearch,
    resolveActualView,
    scrollToAnnotation,

    inlineVideo,
    inlineVideoTabId,
    playInline,
    closeInlineVideo() {
      lastClosedInlineVideo = inlineVideo.peek() ?? lastClosedInlineVideo;
      batch(() => {
        inlineVideo.value = null;
        inlineVideoTabId.value = null;
        inlineVideoPaused.value = false;
      });
    },
    lastClosedInlineVideo: () => lastClosedInlineVideo,
    inlineVideoPaused,
    inlineVideoPauses,
    inlineVideoStarts,
    pauseInlineVideo() {
      if (!inlineVideo.peek()) return;
      batch(() => {
        inlineVideoPaused.value = true;
        inlineVideoPauses.value = inlineVideoPauses.peek() + 1;
      });
    },
    markInlineVideoPaused() {
      if (inlineVideo.peek()) inlineVideoPaused.value = true;
    },
    markInlineVideoPlaying() {
      if (inlineVideo.peek()) inlineVideoPaused.value = false;
    },
    openMedia,

    async *discover(
      context: DiscoverContext
    ): AsyncIterable<DiscoverProviderResults> {
      // Each promise carries a reference to itself so we can remove it from
      // the set after it wins the race, without needing index bookkeeping.
      type Tagged = Promise<{
        promise: Promise<DiscoverResult[]>;
        value: DiscoverProviderResults;
      }>;

      const remaining = new Map<Promise<DiscoverResult[]>, Tagged>();

      for (const provider of providers.peek()) {
        // One provider's failure is its own. A rejection here used to reject
        // the whole race, so every provider that had not answered yet was
        // dropped and the rejection surfaced as unhandled.
        let promise: Promise<DiscoverResult[]>;
        try {
          promise = loadProvider(provider, context).promise;
        } catch (error) {
          console.error(
            `Discover provider "${provider.id}" failed for ${context.book} ${context.chapter}`,
            error
          );
          promise = Promise.resolve([]);
        }
        const tagged: Tagged = promise.then(
          (results) => ({
            promise,
            value: { providerId: provider.id, results },
          }),
          (error: unknown) => {
            console.error(
              `Discover provider "${provider.id}" failed for ${context.book} ${context.chapter}`,
              error
            );
            return {
              promise,
              value: { providerId: provider.id, results: [] },
            };
          }
        );
        remaining.set(promise, tagged);
      }

      while (remaining.size > 0) {
        const { promise, value } = await Promise.race(remaining.values());
        remaining.delete(promise);
        yield value;
      }
    },
  };
}
