import { computed, effect, signal } from "@preact/signals";
import { toShareableUrl } from "../app/publicLinks";

export type NavigationDestination = number | string | URL;

/** Fields this app stores on `history.state`. Other keys are left untouched. */
export interface NavigationHistoryStatePatch {
  scrollPosition?: number;
  /**
   * How far down the Today page was when it was left, so coming Back to it
   * lands there. Cleared on every new entry, so opening Today afresh starts
   * at the top.
   */
  todayScrollPosition?: number | undefined;
  /**
   * Set on an entry a page was opened with from inside the app, so the entry
   * before it is where it was opened from and the page's own Back can go
   * there. Cleared on every other new entry: closing a popup or the editor adds
   * one at the page's address, but with the popup or the editor before it.
   */
  openedInApp?: boolean | undefined;
}

/** The scroll offsets an entry can carry: the reader's, and Today's. */
export type HistoryScrollKey = "scrollPosition" | "todayScrollPosition";

function toAbsoluteUrl(url: string | URL): string {
  if (typeof window === "undefined") {
    return String(url);
  }

  return new URL(String(url), window.location.href).toString();
}

function asHistoryStateObject(state: unknown): Record<string, unknown> {
  if (state !== null && typeof state === "object" && !Array.isArray(state)) {
    return { ...(state as Record<string, unknown>) };
  }
  return {};
}

function mergeHistoryState(
  state: unknown,
  patch: NavigationHistoryStatePatch
): Record<string, unknown> {
  return { ...asHistoryStateObject(state), ...patch };
}

function readScrollPositionFromHistoryState(
  state: unknown,
  key: HistoryScrollKey = "scrollPosition"
): number | undefined {
  const value = asHistoryStateObject(state)[key];
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return undefined;
  }
  return value;
}

export interface SimpleSignal<T> {
  get value(): T;
  set value(newValue: T);
}

export interface NavigationManagerOptions {
  /**
   * Full initial URL. Supplied during SSR (where `window` is unavailable) so
   * the manager can seed `currentUrl` from the request; on the client it
   * defaults to `window.location.href`.
   */
  initialHref?: string;
  /** Deployment path prefix (e.g. "/d/branch-develop"); empty for root. */
  basePath?: string;
}

export function createNavigationManager(
  options: NavigationManagerOptions = {}
) {
  // On the server there is no `window` — fall back to the supplied initial
  // href (or a neutral placeholder) so the manager can be constructed during
  // SSR. The placeholder origin is irrelevant: initial state is derived from
  // the URL's path/query, which we control.
  const initialHref =
    options.initialHref ??
    (typeof window !== "undefined"
      ? window.location.href
      : "http://localhost/");
  const currentUrl = signal<URL>(new URL(initialHref));

  // A frozen snapshot of the URL exactly as the page was first loaded, before
  // any in-app navigation — including the reader's own book/chapter -> URL
  // echo (see TabsManager) — has a chance to mutate `currentUrl`. Extensions
  // load asynchronously, well after that echo has already run, so anything
  // that needs to tell "the user linked here on purpose" apart from "the
  // reader wrote its default position into the URL" must check this instead
  // of the live `currentUrl`.
  const initialUrl = new URL(initialHref);

  const basePath = options.basePath ?? "";

  // Keep root-absolute navigations inside the deployment's path prefix.
  // Relative navigations already resolve against the current location (which
  // includes the prefix), so they are left untouched.
  const applyBasePath = (url: string | URL): string | URL => {
    if (!basePath || typeof url !== "string") return url;
    if (
      !url.startsWith("/") ||
      url.startsWith(basePath + "/") ||
      url === basePath
    ) {
      return url;
    }
    return `${basePath}${url}`;
  };

  // Set by `dispose()`. Everything this manager installs on `window` is global
  // and shared, so a disposed manager must go inert rather than keep reacting
  // to navigations that are no longer its business.
  let disposed = false;
  const teardowns: (() => void)[] = [];

  // True while a push saves a page's place onto the entry being left
  // (`saveScrollPositionOnLeave`). That write doesn't change the address,
  // and at the end of a batch the browser still shows the old address while
  // `currentUrl` already shows the new one: syncing then would set it back
  // for a moment.
  let savingScrollPositions = false;
  const syncCurrentUrl = () => {
    if (disposed || savingScrollPositions || typeof window === "undefined") {
      return;
    }

    // Skip redundant writes so effects that depend on currentUrl don't
    // re-run (or cycle) when the location hasn't actually changed.
    if (currentUrl.peek().href === window.location.href) {
      return;
    }

    console.log("Sync URL:", window.location.href);
    currentUrl.value = new URL(window.location.href);
  };

  if (typeof window !== "undefined") {
    const onLocationChange = () => {
      syncCurrentUrl();
    };

    window.addEventListener("popstate", onLocationChange);
    window.addEventListener("hashchange", onLocationChange);
    teardowns.push(() => {
      window.removeEventListener("popstate", onLocationChange);
      window.removeEventListener("hashchange", onLocationChange);
    });

    // Keep the untouched references as well as bound copies to call through:
    // restoring must put back the exact function that was there, or repeated
    // create/dispose cycles leave a new bound layer behind every time.
    const previousPushState = window.history.pushState;
    const originalPushState = previousPushState.bind(window.history);
    const patchedPushState = ((
      data: unknown,
      unused: string,
      url?: string | URL | null
    ) => {
      originalPushState(data, unused, url);
      syncCurrentUrl();
    }) as History["pushState"];
    window.history.pushState = patchedPushState;

    const previousReplaceState = window.history.replaceState;
    const originalReplaceState = previousReplaceState.bind(window.history);
    const patchedReplaceState = ((
      data: unknown,
      unused: string,
      url?: string | URL | null
    ) => {
      originalReplaceState(data, unused, url);
      syncCurrentUrl();
    }) as History["replaceState"];
    window.history.replaceState = patchedReplaceState;

    teardowns.push(() => {
      // Only unwind our own patch. If something else has since wrapped these
      // methods, ours is no longer the outermost layer and restoring the
      // original would silently throw that wrapper away — leave it in place
      // and rely on the `disposed` guard in `syncCurrentUrl` to make it inert.
      if (window.history.pushState === patchedPushState) {
        window.history.pushState = previousPushState;
      }
      if (window.history.replaceState === patchedReplaceState) {
        window.history.replaceState = previousReplaceState;
      }
    });

    const isNavigationToSameOrigin = (url: string | null | undefined) => {
      if (!url) return true;
      return (
        new URL(url, window.location.href).origin === window.location.origin
      );
    };

    // The Navigation API is not available in all browsers (or in jsdom);
    // the popstate/pushState/replaceState hooks above cover those cases.
    if (typeof window.navigation !== "undefined") {
      const onNavigate = (event: NavigateEvent) => {
        // A reload is left alone so it really reloads: intercepting it would
        // turn it into an in-page update, and things only read while the app
        // starts (a session to join, a customization) would be skipped. The
        // native apps rely on this to open links handed to them by the OS.
        // `canIntercept` is false in the iOS app, whose `capacitor://` origin
        // WebKit treats as opaque, and `intercept()` there throws.
        if (
          disposed ||
          !event.canIntercept ||
          event.downloadRequest ||
          event.navigationType === "reload" ||
          !isNavigationToSameOrigin(event.destination?.url)
        ) {
          return;
        }

        const destination = new URL(
          event.destination?.url ?? window.location.href
        );
        // Back/forward is left to the `popstate` listener above. This event
        // fires *before* the browser swaps the history entry in, so
        // `window.location` and `window.history.state` both still describe the
        // entry being left — and the destination's own classic state is not
        // readable from here (`destination.getState()` returns the Navigation
        // API's state, which `pushState` never writes). Publishing the URL now
        // would run the URL->state effects against the departing entry's
        // scroll offset, restoring the reader one navigation behind. `popstate`
        // fires once the entry is current, where both reads are correct.
        if (event.navigationType !== "traverse") {
          if (currentUrl.peek().href !== destination.href) {
            currentUrl.value = destination;
          }
        }
        // By default the browser moves focus to the page body once an
        // intercepted navigation finishes. In-page URL writes happen while the
        // reader is being used (the scroll offset is saved as you scroll), so
        // that would drop keyboard focus — and a Shift+Arrow verse selection
        // with it. Focus stays where the user left it.
        event.intercept({ focusReset: "manual" });
      };
      window.navigation.addEventListener("navigate", onNavigate);
      teardowns.push(() => {
        window.navigation?.removeEventListener("navigate", onNavigate);
      });
    }
  }

  /**
   * Detaches this manager from the shared `window`, in both directions: it
   * stops listening for history changes, unwinds its `pushState`/
   * `replaceState` wrappers, and stops writing — `push`/`replace`/`go` become
   * no-ops. Both halves are needed. Effects elsewhere in the app hold onto
   * this manager and keep calling `push` long after the state that owns it is
   * finished, so removing the listeners alone would still leave it writing.
   *
   * The app builds one state for the life of the page and never needs this.
   * Tests build many, and without a teardown every past manager keeps fighting
   * the current one over the single `window.location` they all share.
   */
  const dispose = () => {
    if (disposed) {
      return;
    }
    disposed = true;
    for (const teardown of teardowns.splice(0)) {
      teardown();
    }
  };

  // Non-zero while a `batchWrites()` call is in progress. Writes made inside
  // one are folded into `pendingHref` and land as a single history operation
  // when the outermost batch ends.
  let batchDepth = 0;
  let pendingHref: string | null = null;
  let pendingIsPush = false;
  let pendingOpenedInApp = false;

  /**
   * Runs `fn`, collapsing every URL write it makes — directly or through the
   * signal effects it triggers — into one history entry. The batch pushes if
   * any write inside it asked to push, and replaces otherwise.
   *
   * One user action often changes two things that both mirror to the URL: for
   * example tapping a save in the mobile sidebar moves the reader (a
   * `replace`, since it's a tab switch) *and* dismisses the sidebar (a `push`,
   * removing `?sidebar=open`). Left unbatched those are two history writes:
   * the reader's `replace` overwrites the entry that opened the sidebar — so
   * "back" no longer leads where the user came from — and the sidebar's `push`
   * adds a second entry for the same destination, which makes pressing back
   * look like it does nothing.
   */
  const batchWrites = <T,>(fn: () => T): T => {
    // Where the URL stood before the outermost batch opened. Each write inside
    // the batch is only checked for changes against the live, mid-batch URL, so
    // a value that is set and then reverted looks like two real changes — and
    // would flush a history write for a URL identical to the one already shown.
    const startHref = batchDepth === 0 ? currentUrl.peek().href : null;
    batchDepth++;
    try {
      return fn();
    } finally {
      batchDepth--;
      if (batchDepth === 0) {
        const href = pendingHref;
        const isPush = pendingIsPush;
        const openedInApp = pendingOpenedInApp;
        pendingHref = null;
        pendingIsPush = false;
        pendingOpenedInApp = false;
        if (href !== null && href !== startHref) {
          writeHistory(href, isPush, openedInApp);
        }
      }
    }
  };

  // Before `writeHistory`, which may run while the manager is being made.
  const scrollPositionsOnLeave = new Map<
    HistoryScrollKey,
    { pathname: string; value: number }
  >();

  const writeHistory = (
    url: string | URL,
    isPush: boolean,
    openedInApp = false
  ) => {
    if (disposed || typeof window === "undefined") {
      return;
    }

    const href = toAbsoluteUrl(applyBasePath(url));

    if (batchDepth > 0) {
      pendingHref = href;
      pendingIsPush = pendingIsPush || isPush;
      pendingOpenedInApp = pendingOpenedInApp || openedInApp;
      // Publish the write immediately even though history hasn't been touched
      // yet. Everything downstream — later writes in the same batch, and the
      // URL -> state effects in `syncSignalsToUrl` — reads `currentUrl`, and if
      // it still showed the pre-batch URL those effects would revert the very
      // state changes being batched (a closed sidebar would reopen because the
      // URL still said `?sidebar=open`).
      currentUrl.value = new URL(href);
      return;
    }

    console.log(isPush ? "Push URL:" : "Replace URL:", url);
    if (isPush) {
      // Still on the entry being left, so what's saved lands on it.
      const leaving: NavigationHistoryStatePatch = {};
      for (const [key, saved] of scrollPositionsOnLeave) {
        if (saved.pathname === window.location.pathname) {
          leaving[key] = saved.value;
        }
      }
      if (Object.keys(leaving).length > 0) {
        savingScrollPositions = true;
        try {
          stampCurrentState(leaving);
        } finally {
          savingScrollPositions = false;
        }
      }
      // A push copies the current entry's state unless we zero scroll here:
      // `stampCurrentState` just wrote the departing chapter's offset onto
      // that entry, and the destination should start at the heading.
      window.history.pushState(
        mergeHistoryState(window.history.state, {
          scrollPosition: 0,
          todayScrollPosition: undefined,
          openedInApp: openedInApp || undefined,
        }),
        "",
        href
      );
    } else {
      window.history.replaceState(window.history.state, "", href);
    }
  };

  /**
   * Sets the offset to save under `key` on the page now showing when it's
   * left for a new history entry, so Back to it finds its place whichever
   * way the user leaves; `undefined` saves nothing. It's saved only while
   * the entry being left is still that page, and Back and Forward add no
   * entry, so they save nothing. Each key keeps its own offset, so two
   * pages using this don't replace each other's. It takes the offset itself
   * and not a function to call, so nothing but this manager runs while an
   * entry is being added.
   */
  const saveScrollPositionOnLeave = (
    key: HistoryScrollKey,
    value: number | undefined
  ) => {
    if (value === undefined) {
      scrollPositionsOnLeave.delete(key);
    } else {
      scrollPositionsOnLeave.set(key, {
        pathname: currentUrl.peek().pathname,
        value,
      });
    }
  };

  /**
   * Merges `patch` into the current history entry's state without changing
   * the URL. Used to remember the chapter's scroll offset on the entry we
   * are about to leave, so Back can restore it. Must not go through
   * `writeHistory` / `batchWrites`: those fold URL writes, and a stamp
   * folded into a later push would land the departing scroll on the
   * destination instead of the origin.
   */
  const stampCurrentState = (patch: NavigationHistoryStatePatch) => {
    if (disposed || typeof window === "undefined") {
      return;
    }

    window.history.replaceState(
      mergeHistoryState(window.history.state, patch),
      "",
      window.location.href
    );
  };

  const getCurrentScrollPosition = (
    key: HistoryScrollKey = "scrollPosition"
  ): number | undefined => {
    if (typeof window === "undefined") {
      return undefined;
    }
    return readScrollPositionFromHistoryState(window.history.state, key);
  };

  const push = (url: string | URL) => {
    writeHistory(url, true);
  };

  /**
   * Pushes a page opened from inside the app, whose own Back goes to where it
   * was opened from. See `isCurrentEntryOpenedInApp`.
   */
  const pushOpenedInApp = (url: string | URL) => {
    writeHistory(url, true, true);
  };

  /** Whether the entry now showing was added by `pushOpenedInApp`. */
  const isCurrentEntryOpenedInApp = (): boolean =>
    typeof window !== "undefined" &&
    asHistoryStateObject(window.history.state).openedInApp === true;

  const replace = (url: string | URL) => {
    writeHistory(url, false);
  };

  const go = (destination: NavigationDestination) => {
    if (disposed || typeof window === "undefined") {
      return;
    }

    if (typeof destination === "number") {
      console.log("Go history by:", destination);
      window.history.go(destination);
      return;
    }

    console.log("Go to destination:", destination);
    push(destination);
  };

  const updateQueryParam = (key: string, value: string | null) => {
    // peek() so effects that call updateQueryParam don't subscribe to
    // currentUrl — they would re-run on the very write they cause.
    const current = currentUrl.peek();
    if (current.searchParams.get(key) === value) {
      return;
    }

    const next = new URL(current);
    if (!value) {
      next.searchParams.delete(key);
    } else {
      next.searchParams.set(key, value);
    }
    console.log(`Updating URL query param: ${key} =`, value);
    push(next);
  };

  /**
   * Updates the given query parameters in the URL and pushes a new history entry.
   * @param update The update object containing query parameters to be updated.
   * @param replaceState Whether to replace the current history entry instead of pushing a new one. Defaults to false.
   * @returns
   */
  const updateQueryParams = (
    update: Record<string, string | null>,
    replaceState: boolean = false
  ) => {
    // peek() so effects that call updateQueryParam don't subscribe to
    // currentUrl — they would re-run on the very write they cause.
    const current = currentUrl.peek();
    const next = new URL(current);
    let hasChanges = false;
    for (const [key, value] of Object.entries(update)) {
      if (current.searchParams.get(key) === value) {
        continue;
      }
      hasChanges = true;

      if (!value) {
        next.searchParams.delete(key);
      } else {
        next.searchParams.set(key, value);
      }
      console.log(`Updating URL query param: ${key} =`, value);
    }

    if (!hasChanges) {
      return;
    }

    if (replaceState) {
      replace(next);
    } else {
      push(next);
    }
  };

  /**
   * Sets the pathname and updates the given query parameters in one history
   * operation. `pathname` should be root-absolute and WITHOUT the deployment
   * prefix — it is prefixed with `basePath` here, mirroring how `currentUrl`
   * always includes that prefix.
   */
  const updatePathAndQueryParams = (
    pathname: string,
    update: Record<string, string | null>,
    replaceState: boolean = false
  ) => {
    const current = currentUrl.peek();
    const nextPathname = `${basePath}${pathname}`;
    let hasChanges = current.pathname !== nextPathname;

    const next = new URL(current);
    next.pathname = nextPathname;

    for (const [key, value] of Object.entries(update)) {
      if (current.searchParams.get(key) === value) {
        continue;
      }
      hasChanges = true;

      if (!value) {
        next.searchParams.delete(key);
      } else {
        next.searchParams.set(key, value);
      }
    }

    if (!hasChanges) {
      return;
    }

    if (replaceState) {
      replace(next);
    } else {
      push(next);
    }
  };

  const syncSignalsToUrl = (
    signals: Record<string, SimpleSignal<string | null>>
  ) => {
    if (import.meta.env.SSR) {
      // Don't allow syncing signals to the URL during SSR, as it would be meaningless
      // and could cause errors between different requests.
      return () => {};
    }

    const cleanup1 = effect(() => {
      const update: Record<string, string | null> = {};
      for (const [key, signal] of Object.entries(signals)) {
        const requestedValue = signal.value;
        update[key] = requestedValue;
      }
      updateQueryParams(update);
    });

    const cleanup2 = effect(() => {
      console.log("[syncSignalsToUrl] URL changed:", currentUrl.value.href);
      const url = currentUrl.value;

      for (const [key, signal] of Object.entries(signals)) {
        const newRequestedValue = url.searchParams.get(key);
        if (newRequestedValue !== signal.value) {
          signal.value = newRequestedValue;
        }
      }
    });

    // A disposed manager stops tracking the URL, so these would keep
    // restoring each signal from a URL that no longer changes.
    const stop = () => {
      cleanup1();
      cleanup2();
    };
    teardowns.push(stop);
    return stop;
  };

  const linkToQuery = (query: Record<string, string | null>) => {
    const url = new URL(currentUrl.value);
    for (const [key, value] of Object.entries(query)) {
      if (value === null) {
        url.searchParams.delete(key);
      } else {
        url.searchParams.set(key, value);
      }
    }
    return url.toString();
  };

  /**
   * Like `linkToQuery`, but drops the current URL entirely first, keeping
   * only the origin and the deployment root (`basePath`, or "/") — for
   * links that should carry only the parameters passed in (e.g. a
   * customization share link), not whatever the current page happens to
   * have. The reading position (language, translation, book, chapter) lives
   * in the URL *path* now, not the query string — see `ReadingUrlPath.ts` —
   * so a link that must not leak the sharer's current reading position has
   * to drop the path too, not just the query.
   */
  const linkToBareRoot = (query: Record<string, string | null>) => {
    const url = new URL(currentUrl.value);
    url.pathname = basePath || "/";
    url.search = "";
    for (const [key, value] of Object.entries(query)) {
      if (value !== null) {
        url.searchParams.set(key, value);
      }
    }
    return url.toString();
  };

  return {
    currentUrl: computed(() => currentUrl.value),
    initialUrl,
    basePath,
    go,
    replace,
    push,
    pushOpenedInApp,
    isCurrentEntryOpenedInApp,
    stampCurrentState,
    saveScrollPositionOnLeave,
    getCurrentScrollPosition,
    batchWrites,
    updateQueryParam,
    updateQueryParams,
    updatePathAndQueryParams,
    syncSignalsToUrl,
    linkToQuery,
    linkToBareRoot,
    /**
     * Makes a link built from this page work for whoever receives it: in the
     * native apps the page is served from `localhost`, so the link is moved
     * onto the public site. Use it for any link meant for someone else.
     */
    toShareableUrl,
    dispose,
  };
}

export type NavigationManager = ReturnType<typeof createNavigationManager>;
