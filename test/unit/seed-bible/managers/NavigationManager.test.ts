// @vitest-environment jsdom
import { effect, signal } from "@preact/signals";
import {
  createNavigationManager as createUntrackedNavigationManager,
  type NavigationManager,
  type NavigationManagerOptions,
} from "@packages/seed-bible/seed-bible/managers/NavigationManager";

const liveManagers: NavigationManager[] = [];

/**
 * Every manager patches the shared `window.history` and listens for
 * `popstate`, so one left alive keeps reacting to the navigations of every
 * test that follows. Creating them through here disposes them afterwards.
 */
function createNavigationManager(
  options?: NavigationManagerOptions
): NavigationManager {
  const navigation = createUntrackedNavigationManager(options);
  liveManagers.push(navigation);
  return navigation;
}

afterEach(() => {
  // Newest first: each manager's teardown only unwinds its own `history`
  // patch while it is still the outermost one.
  for (const navigation of liveManagers.splice(0).reverse()) {
    navigation.dispose();
  }
  window.history.replaceState(null, "", window.location.pathname);
});

describe("createNavigationManager updateQueryParams", () => {
  it("does not push a new history entry when the requested params already match the URL", () => {
    const navigation = createNavigationManager();
    navigation.updateQueryParams({ book: "GEN", chapter: "1" });
    const historyLengthAfterFirstPush = window.history.length;

    // Same values again — nothing actually changed, so this must not push.
    navigation.updateQueryParams({ book: "GEN", chapter: "1" });

    expect(window.history.length).toBe(historyLengthAfterFirstPush);
  });

  it("pushes exactly one history entry per distinct navigation, even across repeated calls with unrelated re-runs", () => {
    const navigation = createNavigationManager();
    const historyLengthBefore = window.history.length;

    // Simulates the "switch tab" case: params change once...
    navigation.updateQueryParams({ book: "2KI", chapter: "15" });
    // ...then an effect re-runs (e.g. from an unrelated signal write) with
    // the same resolved params, which previously still pushed a duplicate.
    navigation.updateQueryParams({ book: "2KI", chapter: "15" });
    navigation.updateQueryParams({ book: "2KI", chapter: "15" });

    expect(window.history.length).toBe(historyLengthBefore + 1);

    // Switching to another tab/chapter is one more distinct navigation.
    navigation.updateQueryParams({ book: "JOL", chapter: "1" });
    navigation.updateQueryParams({ book: "JOL", chapter: "1" });

    expect(window.history.length).toBe(historyLengthBefore + 2);
  });

  it("still pushes when a param actually changes", () => {
    const navigation = createNavigationManager();
    const historyLengthBefore = window.history.length;

    navigation.updateQueryParams({ book: "GEN", chapter: "1" });
    navigation.updateQueryParams({ book: "GEN", chapter: "2" });

    expect(window.history.length).toBe(historyLengthBefore + 2);
  });
});

describe("createNavigationManager updatePathAndQueryParams", () => {
  it("sets the pathname and query params in one history entry", () => {
    const navigation = createNavigationManager();
    const historyLengthBefore = window.history.length;

    navigation.updatePathAndQueryParams("/genesis/1", { translation: "KJV" });

    expect(window.history.length).toBe(historyLengthBefore + 1);
    expect(navigation.currentUrl.value.pathname).toBe("/genesis/1");
    expect(navigation.currentUrl.value.searchParams.get("translation")).toBe(
      "KJV"
    );
  });

  it("does not push when neither the pathname nor the params actually change", () => {
    const navigation = createNavigationManager();
    navigation.updatePathAndQueryParams("/genesis/1", { translation: "KJV" });
    const historyLengthAfterFirstPush = window.history.length;

    navigation.updatePathAndQueryParams("/genesis/1", { translation: "KJV" });

    expect(window.history.length).toBe(historyLengthAfterFirstPush);
  });

  it("prefixes the pathname with basePath", () => {
    const navigation = createNavigationManager({
      basePath: "/b/some-branch",
    });

    navigation.updatePathAndQueryParams("/genesis/1", {});

    expect(navigation.currentUrl.value.pathname).toBe(
      "/b/some-branch/genesis/1"
    );
  });
});

describe("createNavigationManager dispose", () => {
  it("stops writing to the URL", () => {
    const navigation = createNavigationManager();
    navigation.updatePathAndQueryParams("/genesis/1", {});
    const hrefAfterLastLiveWrite = window.location.href;

    navigation.dispose();
    navigation.updatePathAndQueryParams("/exodus/2", { translation: "KJV" });
    navigation.push("/leviticus/3");
    navigation.replace("/numbers/4");

    // Effects elsewhere hold onto the manager and keep calling these long
    // after the state owning it is finished. A disposed manager must not act
    // on them — otherwise it drags the live manager off its own page.
    expect(window.location.href).toBe(hrefAfterLastLiveWrite);
  });

  it("stops reacting to URL changes made by anyone else", () => {
    const navigation = createNavigationManager();
    const urlBefore = navigation.currentUrl.value.href;

    navigation.dispose();
    window.history.pushState(null, "", "/somewhere-else");

    expect(navigation.currentUrl.value.href).toBe(urlBefore);
  });

  it("restores the history methods it wrapped", () => {
    const pushStateBefore = window.history.pushState;
    const replaceStateBefore = window.history.replaceState;

    const navigation = createNavigationManager();
    expect(window.history.pushState).not.toBe(pushStateBefore);

    navigation.dispose();

    expect(window.history.pushState).toBe(pushStateBefore);
    expect(window.history.replaceState).toBe(replaceStateBefore);
  });

  it("leaves a later manager's wrapper alone when disposed out of order", () => {
    const first = createNavigationManager();
    const second = createNavigationManager();
    const secondsWrapper = window.history.pushState;

    // `first` is no longer the outermost wrapper, so unwinding it would throw
    // `second`'s away and leave that manager deaf to its own writes.
    first.dispose();

    expect(window.history.pushState).toBe(secondsWrapper);

    second.updatePathAndQueryParams("/genesis/1", {});
    expect(second.currentUrl.value.pathname).toBe("/genesis/1");
    // ...while the disposed one still ignores what it sees.
    expect(first.currentUrl.value.pathname).not.toBe("/genesis/1");
  });

  // A state outlives its manager (tests leave them behind, and effects keep
  // running), so a URL-bound setting changed afterwards must not be snapped
  // back to the URL the manager last saw — an effect that changes it again
  // in response would loop forever.
  it("stops syncing signals with the URL", () => {
    const navigation = createNavigationManager();
    const panel = signal<string | null>("open");
    navigation.syncSignalsToUrl({ panel });
    expect(navigation.currentUrl.value.searchParams.get("panel")).toBe("open");

    navigation.dispose();
    panel.value = null;

    expect(panel.value).toBeNull();
  });

  it("is safe to call twice", () => {
    const navigation = createNavigationManager();

    navigation.dispose();
    expect(() => navigation.dispose()).not.toThrow();
  });
});

describe("createNavigationManager batchWrites", () => {
  it("folds several URL writes into one history entry", () => {
    const navigation = createNavigationManager();
    navigation.updatePathAndQueryParams("/genesis/1", { sidebar: "open" });
    const historyLengthBefore = window.history.length;

    // One user action, two things that mirror to the URL: the reader moves and
    // the sidebar that launched it closes.
    navigation.batchWrites(() => {
      navigation.updatePathAndQueryParams("/exodus/2", {}, true);
      navigation.updateQueryParams({ sidebar: null });
    });

    expect(window.history.length).toBe(historyLengthBefore + 1);
    expect(window.location.pathname).toBe("/exodus/2");
    expect(window.location.search).toBe("");
  });

  it("replaces when every write in the batch replaces, pushes when any pushes", () => {
    const navigation = createNavigationManager();
    navigation.updatePathAndQueryParams("/genesis/1", {});
    const historyLengthBefore = window.history.length;

    navigation.batchWrites(() => {
      navigation.replace("/exodus/2");
      navigation.replace("/exodus/3");
    });
    expect(window.history.length).toBe(historyLengthBefore);
    expect(window.location.pathname).toBe("/exodus/3");

    navigation.batchWrites(() => {
      navigation.replace("/leviticus/1");
      navigation.push("/leviticus/2");
    });
    expect(window.history.length).toBe(historyLengthBefore + 1);
    expect(window.location.pathname).toBe("/leviticus/2");
  });

  it("publishes each batched write to currentUrl right away", () => {
    const navigation = createNavigationManager();
    const seen: string[] = [];

    navigation.batchWrites(() => {
      navigation.updatePathAndQueryParams("/genesis/1", { sidebar: "open" });
      // State bound to the URL reads `currentUrl`, not `window.location`, and
      // has to see the pending write — otherwise it reverts the change that is
      // still being batched.
      seen.push(navigation.currentUrl.value.search);
      navigation.updateQueryParams({ sidebar: null });
      seen.push(navigation.currentUrl.value.search);
    });

    expect(seen).toEqual(["?sidebar=open", ""]);
  });

  it("writes nothing when the batch changes nothing", () => {
    const navigation = createNavigationManager();
    navigation.updatePathAndQueryParams("/genesis/1", { book: "GEN" });
    const hrefBefore = window.location.href;
    const historyLengthBefore = window.history.length;

    navigation.batchWrites(() => {
      navigation.updateQueryParams({ book: "GEN" });
    });

    expect(window.location.href).toBe(hrefBefore);
    expect(window.history.length).toBe(historyLengthBefore);
  });

  it("writes nothing when the batch ends back where it started", () => {
    const navigation = createNavigationManager();
    navigation.updatePathAndQueryParams("/genesis/1", { sidebar: "open" });
    const hrefBefore = window.location.href;
    const historyLengthBefore = window.history.length;

    // Each write is measured against the live, mid-batch URL, so both halves
    // of a round trip look like real changes. Only the batch as a whole can
    // tell that the URL never actually moved.
    navigation.batchWrites(() => {
      navigation.updateQueryParams({ sidebar: null });
      navigation.updateQueryParams({ sidebar: "open" });
    });

    expect(window.location.href).toBe(hrefBefore);
    expect(window.history.length).toBe(historyLengthBefore);
  });

  it("returns the callback's value and flushes even when it throws", () => {
    const navigation = createNavigationManager();
    navigation.updatePathAndQueryParams("/genesis/1", {});

    expect(navigation.batchWrites(() => "done")).toBe("done");

    expect(() =>
      navigation.batchWrites(() => {
        navigation.push("/exodus/2");
        throw new Error("boom");
      })
    ).toThrow("boom");
    // The write already happened as far as the rest of the app is concerned —
    // leaving it unflushed would leave `currentUrl` describing a URL the
    // browser never got.
    expect(window.location.pathname).toBe("/exodus/2");
  });
});

describe("createNavigationManager linkToBareRoot", () => {
  it("resets the path to root and drops query params, keeping only the given ones", () => {
    const navigation = createNavigationManager({
      initialHref: "http://localhost/en/BSB/genesis/1?foo=bar",
    });

    const link = navigation.linkToBareRoot({ customization: "user-1.abc" });

    expect(link).toBe("http://localhost/?customization=user-1.abc");
  });

  it('resets the path to basePath, not "/", when a deployment prefix is set', () => {
    const navigation = createNavigationManager({
      initialHref: "http://localhost/b/some-branch/en/BSB/genesis/1",
      basePath: "/b/some-branch",
    });

    const link = navigation.linkToBareRoot({ customization: "user-1.abc" });

    expect(link).toBe(
      "http://localhost/b/some-branch?customization=user-1.abc"
    );
  });

  it("resets the path even when the current URL is already at root", () => {
    const navigation = createNavigationManager({
      initialHref: "http://localhost/?language=en&translation=BSB",
    });

    const link = navigation.linkToBareRoot({ customization: "user-1.abc" });

    expect(link).toBe("http://localhost/?customization=user-1.abc");
  });

  it("sets multiple params when given multiple keys", () => {
    const navigation = createNavigationManager({
      initialHref: "http://localhost/en/BSB/genesis/1",
    });

    const link = navigation.linkToBareRoot({ a: "1", b: "2" });

    expect(link).toBe("http://localhost/?a=1&b=2");
  });

  it("omits keys whose value is null", () => {
    const navigation = createNavigationManager({
      initialHref: "http://localhost/en/BSB/genesis/1",
    });

    const link = navigation.linkToBareRoot({ a: "1", b: null });

    expect(link).toBe("http://localhost/?a=1");
  });

  it("produces a bare origin+root link when every given value is null", () => {
    const navigation = createNavigationManager({
      initialHref: "http://localhost/en/BSB/genesis/1?stale=1",
    });

    const link = navigation.linkToBareRoot({ a: null });

    expect(link).toBe("http://localhost/");
  });

  it("does not mutate currentUrl", () => {
    const navigation = createNavigationManager({
      initialHref: "http://localhost/en/BSB/genesis/1",
    });
    const hrefBefore = navigation.currentUrl.value.href;

    navigation.linkToBareRoot({ customization: "user-1.abc" });

    expect(navigation.currentUrl.value.href).toBe(hrefBefore);
  });
});

describe("createNavigationManager nested batchWrites", () => {
  it("flushes once, when the outermost batch ends", () => {
    const navigation = createNavigationManager();
    navigation.updatePathAndQueryParams("/genesis/1", { sidebar: "open" });
    const historyLengthBefore = window.history.length;

    // Actions compose: opening a save batches its own writes and calls
    // into `selectTab`, which batches too.
    navigation.batchWrites(() => {
      navigation.updatePathAndQueryParams("/exodus/2", {}, true);
      navigation.batchWrites(() => {
        navigation.updateQueryParams({ sidebar: null });
      });
      expect(window.location.pathname).toBe("/genesis/1");
    });

    expect(window.history.length).toBe(historyLengthBefore + 1);
    expect(window.location.pathname).toBe("/exodus/2");
    expect(window.location.search).toBe("");
  });
});

describe("createNavigationManager history state", () => {
  it("stamps scroll on the current entry and starts the next push at 0", () => {
    const navigation = createNavigationManager();
    navigation.push("/genesis/1");

    navigation.stampCurrentState({ scrollPosition: 420 });
    expect(navigation.getCurrentScrollPosition()).toBe(420);

    navigation.push("/exodus/2");
    expect(navigation.getCurrentScrollPosition()).toBe(0);
    expect(window.location.pathname).toBe("/exodus/2");
  });

  it("keeps Today's scroll on its own entry, for Back to find, but not the next", () => {
    const navigation = createNavigationManager();
    navigation.push("/en/today");

    navigation.stampCurrentState({ todayScrollPosition: 900 });
    expect(navigation.getCurrentScrollPosition("todayScrollPosition")).toBe(
      900
    );
    // The reader's own offset is a separate thing.
    expect(navigation.getCurrentScrollPosition()).toBe(0);

    navigation.push("/genesis/1");
    expect(
      navigation.getCurrentScrollPosition("todayScrollPosition")
    ).toBeUndefined();
    navigation.push("/en/today");
    expect(
      navigation.getCurrentScrollPosition("todayScrollPosition")
    ).toBeUndefined();
  });

  it("knows a page opened in the app by its own entry, not another at the same address", async () => {
    const navigation = createNavigationManager();
    navigation.pushOpenedInApp("/page");
    expect(navigation.isCurrentEntryOpenedInApp()).toBe(true);

    navigation.push("/page?search=open");
    navigation.push("/page");
    expect(navigation.isCurrentEntryOpenedInApp()).toBe(false);

    window.history.go(-2);
    await vi.waitFor(() =>
      expect(navigation.isCurrentEntryOpenedInApp()).toBe(true)
    );
    expect(window.location.pathname + window.location.search).toBe("/page");
  });

  it("marks a page opened in the app among other writes in a batch", () => {
    const navigation = createNavigationManager();
    navigation.batchWrites(() => {
      navigation.pushOpenedInApp("/page");
      navigation.updateQueryParam("sidebar", "open");
    });
    expect(navigation.isCurrentEntryOpenedInApp()).toBe(true);

    navigation.batchWrites(() => navigation.push("/elsewhere"));
    expect(navigation.isCurrentEntryOpenedInApp()).toBe(false);
  });

  describe("saveScrollPositionOnLeave", () => {
    const back = async (href: string) => {
      window.history.back();
      await vi.waitFor(() =>
        expect(window.location.pathname + window.location.search).toBe(href)
      );
    };
    const todayScroll = (navigation: NavigationManager) =>
      navigation.getCurrentScrollPosition("todayScrollPosition");

    it("saves a page's place on the entry it's leaving, not the new one", async () => {
      const navigation = createNavigationManager();
      navigation.push("/en/today");
      navigation.saveScrollPositionOnLeave("todayScrollPosition", 700);

      navigation.push("/genesis/1");
      expect(todayScroll(navigation)).toBeUndefined();

      await back("/en/today");
      expect(todayScroll(navigation)).toBe(700);
    });

    // Opening the search panel adds a step that stays on the same page.
    it("saves it on each step that stays on the page", async () => {
      const navigation = createNavigationManager();
      navigation.push("/en/today");
      navigation.saveScrollPositionOnLeave("todayScrollPosition", 700);
      navigation.push("/en/today?search=open");
      navigation.saveScrollPositionOnLeave("todayScrollPosition", 720);
      navigation.push("/genesis/1");

      await back("/en/today?search=open");
      expect(todayScroll(navigation)).toBe(720);
      await back("/en/today");
      expect(todayScroll(navigation)).toBe(700);
    });

    it("doesn't save a page's place on the pages after it", async () => {
      const navigation = createNavigationManager();
      navigation.push("/en/today");
      navigation.saveScrollPositionOnLeave("todayScrollPosition", 700);
      navigation.push("/genesis/1");
      navigation.push("/exodus/1");

      await back("/genesis/1");
      expect(todayScroll(navigation)).toBeUndefined();
    });

    it("saves nothing once it's cleared, or when the entry is replaced", async () => {
      const navigation = createNavigationManager();
      navigation.push("/en/today");
      navigation.saveScrollPositionOnLeave("todayScrollPosition", 700);

      navigation.replace("/en/today?search=open");
      expect(todayScroll(navigation)).toBeUndefined();

      navigation.saveScrollPositionOnLeave("todayScrollPosition", undefined);
      navigation.push("/genesis/1");
      await back("/en/today?search=open");
      expect(todayScroll(navigation)).toBeUndefined();
    });

    it("keeps each offset when two are saved for the page", async () => {
      const navigation = createNavigationManager();
      navigation.push("/en/today");
      navigation.saveScrollPositionOnLeave("todayScrollPosition", 700);
      navigation.saveScrollPositionOnLeave("scrollPosition", 300);
      navigation.push("/genesis/1");

      await back("/en/today");
      expect(todayScroll(navigation)).toBe(700);
      expect(navigation.getCurrentScrollPosition()).toBe(300);
    });

    // A batch shows its new address straight away; saving the place of the
    // page being left, as the batch's push is made, mustn't set it back.
    it("keeps the new address while a batch leaves the page", () => {
      const navigation = createNavigationManager();
      navigation.push("/en/today");
      navigation.saveScrollPositionOnLeave("todayScrollPosition", 700);
      const seen: string[] = [];
      const stop = effect(() => {
        seen.push(navigation.currentUrl.value.pathname);
      });

      navigation.batchWrites(() => navigation.push("/en/john/3"));
      stop();

      expect(seen).toEqual(["/en/today", "/en/john/3"]);
      expect(window.location.pathname).toBe("/en/john/3");
    });
  });

  it("does not stamp after dispose", () => {
    const navigation = createNavigationManager();
    navigation.push("/genesis/1");
    navigation.dispose();

    navigation.stampCurrentState({ scrollPosition: 420 });
    expect(navigation.getCurrentScrollPosition()).toBe(0);
  });

  // jsdom has no Navigation API, so the rest of the suite exercises the
  // `popstate` path. Chrome does have one, and its `navigate` event fires
  // *before* the history entry is swapped in — publishing the URL from there
  // made the reader restore the offset of the entry it was leaving.
  describe("with the Navigation API present", () => {
    function installNavigationApi() {
      const target = new EventTarget() as EventTarget & {
        addEventListener: EventTarget["addEventListener"];
      };
      Object.defineProperty(window, "navigation", {
        value: target,
        configurable: true,
        writable: true,
      });
      // jsdom swallows what a listener throws, so the fake keeps a copy of
      // what a real browser would have thrown.
      const thrown: unknown[] = [];
      const interceptOptions: ({ focusReset?: string } | undefined)[] = [];
      return {
        target,
        thrown,
        /** The options of every `intercept()` call. */
        interceptOptions,
        /** Fires a `navigate` event; returns whether it was intercepted. */
        dispatch: (
          url: string,
          navigationType: string,
          canIntercept = true
        ): boolean => {
          let intercepted = false;
          const event = Object.assign(new Event("navigate"), {
            destination: { url, getState: () => undefined },
            navigationType,
            downloadRequest: null,
            canIntercept,
            intercept: (options?: { focusReset?: string }) => {
              interceptOptions.push(options);
              if (!canIntercept) {
                const error = new DOMException(
                  "Event is not interceptable",
                  "SecurityError"
                );
                thrown.push(error);
                throw error;
              }
              intercepted = true;
            },
          });
          target.dispatchEvent(event);
          return intercepted;
        },
        remove: () => {
          delete (window as { navigation?: unknown }).navigation;
        },
      };
    }

    afterEach(() => {
      delete (window as { navigation?: unknown }).navigation;
    });

    it("leaves back/forward to popstate, so the offset is read after the entry is current", () => {
      const api = installNavigationApi();
      const navigation = createNavigationManager();
      navigation.push("/genesis/1");
      navigation.stampCurrentState({ scrollPosition: 420 });
      navigation.push("/exodus/2");

      const before = navigation.currentUrl.peek().href;

      // A traverse announces the destination while the browser still sits on
      // the entry being left. Acting on it here would read this entry's
      // offset for the destination.
      api.dispatch(new URL("/genesis/1", before).href, "traverse");

      expect(navigation.currentUrl.peek().href).toBe(before);
      expect(navigation.getCurrentScrollPosition()).toBe(0);

      navigation.dispose();
      api.remove();
    });

    it("still publishes a same-origin navigation that is not a traverse", () => {
      const api = installNavigationApi();
      const navigation = createNavigationManager();
      navigation.push("/genesis/1");

      const destination = new URL(
        "/leviticus/3",
        navigation.currentUrl.peek().href
      ).href;
      const intercepted = api.dispatch(destination, "push");

      expect(navigation.currentUrl.peek().href).toBe(destination);
      expect(intercepted).toBe(true);

      navigation.dispose();
      api.remove();
    });

    // Without this the browser moves focus to the page body when the
    // intercepted navigation finishes. The reader saves its scroll offset with
    // a replaceState while someone arrows through verses, so focus (and the
    // Shift+Arrow selection that depends on it) was dropped mid-navigation.
    it("keeps keyboard focus where it is when it handles a navigation", () => {
      const api = installNavigationApi();
      const navigation = createNavigationManager();
      navigation.push("/genesis/1");

      const url = navigation.currentUrl.peek().href;
      api.dispatch(url, "replace");

      expect(api.interceptOptions).toEqual([{ focusReset: "manual" }]);

      navigation.dispose();
      api.remove();
    });

    // The native apps open a link handed to them by the OS by moving to its
    // address and reloading, so that things read only at startup (a session
    // to join, a customization) take effect. Intercepting the reload turned
    // it into an in-page update and skipped them.
    it("lets a reload really reload instead of handling it in place", () => {
      const api = installNavigationApi();
      const navigation = createNavigationManager();
      navigation.push("/genesis/1");
      const before = navigation.currentUrl.peek().href;

      const intercepted = api.dispatch(
        new URL("/?sessionId=abc", before).href,
        "reload"
      );

      expect(intercepted).toBe(false);
      expect(navigation.currentUrl.peek().href).toBe(before);

      navigation.dispose();
      api.remove();
    });

    // WebKit reports every navigation in the iOS app (a `capacitor://` page)
    // as not interceptable, and `intercept()` then throws a SecurityError.
    it.each(["push", "replace"])(
      "leaves alone a %s the browser says can't be intercepted",
      (navigationType) => {
        const api = installNavigationApi();
        const navigation = createNavigationManager();
        navigation.push("/genesis/1");

        const intercepted = api.dispatch(
          new URL("/exodus/2", navigation.currentUrl.peek().href).href,
          navigationType,
          false
        );

        expect(api.thrown).toEqual([]);
        expect(intercepted).toBe(false);
        // The browser carries out this navigation itself, so the app must
        // not announce it as if it had already happened in place.
        expect(navigation.currentUrl.peek().pathname).toBe("/genesis/1");

        navigation.dispose();
        api.remove();
      }
    );
  });
});
