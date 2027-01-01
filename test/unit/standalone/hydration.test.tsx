import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render as ssrRender } from "../../../standalone/entry-ssr";
import { resetSsrApiResponseCacheForTests } from "../../../standalone/ssrApiResponseCache";
import { hydrate, render } from "preact";
import { act } from "preact/test-utils";
import { Main } from "@packages/seed-bible/seed-bible/app/main";
import {
  DEFAULT_APP_CONFIG,
  readInjectedConfig,
  type AppConfig,
} from "@packages/seed-bible/seed-bible/app/appConfig";
import { readInjectedApiResponseSnapshot } from "@packages/seed-bible/seed-bible/app/apiResponseSeed";
import { readInjectedCustomizationSeed } from "@packages/seed-bible/seed-bible/app/customizationSeed";
import { readTrustedShowcaseSeed } from "@packages/seed-bible/seed-bible/app/showcaseSeed";
import { formatV1SessionKey } from "@casual-simulation/aux-common";
import {
  createSeedBibleState,
  type SeedBibleState,
} from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import { SIDEBAR_COLLAPSED_STORAGE_KEY } from "@packages/seed-bible/seed-bible/managers/SidebarManager";
import {
  decideHydration,
  hasServerRenderedContent,
  decideStartupHydration,
} from "@packages/seed-bible/seed-bible/app/hydrationGate";
import { writePlaylistDraft } from "@packages/seed-bible/seed-bible/managers/PlaylistDrafts";
import { PlaylistSchema } from "@packages/seed-bible/seed-bible/managers/PlaylistManager";
import { waitForInitialChapterLoads } from "@packages/seed-bible/seed-bible/app/initialChapterLoadWait";
import {
  aabBooks,
  createDefaultManagerResponseMap,
  makeUrl,
} from "../seed-bible/managers/testUtils/mockBibleApiData";
import {
  DARK_THEME,
  LIGHT_THEME,
} from "@packages/seed-bible/seed-bible/managers/ThemeManager";
import { stubColorScheme } from "../seed-bible/testUtils/stubColorScheme";
import { installSharedDocumentMock } from "../seed-bible/testUtils/createTestSeedBibleState";
import { resetSeedBibleIconIntroForTests } from "@packages/seed-bible/seed-bible/components/icons";

// A signed-in test makes the app read reading history while its state is
// still being built, before a test could stub the client it creates. Every
// client gets a local shared document instead, so that read never reaches
// the network.
vi.mock(
  "@packages/seed-bible/seed-bible/managers/OsManager",
  async (importOriginal) => {
    const original =
      await importOriginal<
        typeof import("@packages/seed-bible/seed-bible/managers/OsManager")
      >();
    return {
      ...original,
      CasualOSManager: (
        ...args: Parameters<typeof original.CasualOSManager>
      ) => {
        const os = original.CasualOSManager(...args);
        installSharedDocumentMock({ os } as Parameters<
          typeof installSharedDocumentMock
        >[0]);
        return os;
      },
    };
  }
);

/**
 * Every app a test hydrated, so it can be taken down after the test. Left
 * running, its timers and loads go on after the file ends, and a redraw they
 * set off once the environment is torn down throws "document is not
 * defined", which fails the whole run.
 */
const hydratedApps: { container: Element; state: SeedBibleState }[] = [];

function hydrateApp(
  state: SeedBibleState,
  config: AppConfig,
  container: Element
) {
  hydratedApps.push({ container, state });
  hydrate(<Main initialState={state} config={config} />, container);
}

/**
 * Unmounts each hydrated app and stops its state's background work. Called
 * first in each `afterEach`, while the test's stubs are still in place, so
 * nothing an app does on its way out reaches the real `fetch` or storage.
 */
function unmountHydratedApps() {
  for (const { container, state } of hydratedApps.splice(0)) {
    render(null, container);
    state.dispose();
  }
}

const TEMPLATE = [
  "<!doctype html><html><head>",
  '<style id="sb-theme-styles"><!-- THEME_STYLE_TAG --></style>',
  '<script type="application/json" id="sb-theme-presets"><!-- THEME_PRESETS_JSON --></script>',
  "<!-- META -->",
  '</head><body><script type="application/json" id="app-config"><!-- CONFIG_JSON --></script>',
  '<script type="application/json" id="app-seed-data"><!-- SEED_JSON --></script>',
  '<script type="application/json" id="app-customization-seed"><!-- CUSTOMIZATION_JSON --></script>',
  '<script type="application/json" id="app-showcase-seed"><!-- SHOWCASE_JSON --></script>',
  '<div id="app"><!-- APP_HTML --></div></body></html>',
].join("");

const PATH = "/en/AAB/genesis/1?useFreeBibleAPI=true";

/**
 * `sb-tabs-state` exactly as `writeStoredTabsState` leaves it, for a visitor
 * whose previous session ended on `tabs`. Used to reproduce the returning-visitor
 * case: the server can never see this (no `localStorage`), so it is the client's
 * job not to let it change the first render.
 */
function seedStoredTabsState(
  tabs: Array<{
    id: string;
    translationId: string;
    bookId: string;
    chapterNumber: number;
  }>,
  options: {
    selectedTabId?: string;
    layout?: string;
    slotTabIds?: string[];
    selectedSlotIndex?: number;
  } = {}
): void {
  localStorage.setItem(
    "sb-tabs-state",
    JSON.stringify({
      version: 1,
      tabs,
      selectedTabId: options.selectedTabId ?? tabs[0]!.id,
      layout: options.layout ?? "single",
      slotTabIds: options.slotTabIds ?? [tabs[0]!.id],
      selectedSlotIndex: options.selectedSlotIndex ?? 0,
    })
  );
}

async function renderSsrDocument(
  path: string = PATH,
  extraResponses: Record<string, Response> = {}
): Promise<string> {
  jsdom.reconfigure({ url: `http://ssr.local${path}` });
  localStorage.clear();
  const responses = createDefaultManagerResponseMap();
  globalThis.fetch = (async (url: string) => {
    const extra = extraResponses[url];
    if (extra) {
      return extra.clone();
    }
    const response = responses[url];
    if (!response) {
      throw new Error(`No mocked response for ${url}`);
    }
    return response;
  }) as typeof globalThis.fetch;
  import.meta.env.SSR = true;
  try {
    const result = (await ssrRender({
      path,
      config: { ...DEFAULT_APP_CONFIG, acceptedLanguages: [] },
      html: TEMPLATE,
    })) as { html: string; notFound?: true; redirectTo?: string };
    if ("redirectTo" in result) {
      throw new Error(`Expected html, got a redirect to ${result.redirectTo}`);
    }
    return result.html;
  } finally {
    delete import.meta.env.SSR;
  }
}

describe("client hydration", () => {
  let originalFetch: typeof globalThis.fetch;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    // The server and client renders share this process, so an icon an earlier
    // test mounted would otherwise make the server draw the intro partway
    // through, and the client (a moment later) draw it finished.
    resetSeedBibleIconIntroForTests();
  });

  afterEach(() => {
    unmountHydratedApps();
    globalThis.fetch = originalFetch;
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  /**
   * Two differences still have to be normalized out before a byte-for-byte
   * comparison is meaningful:
   *
   * 1. `<!--$s-->`/`<!--/$s-->` — markers `preact-render-to-string` wraps around
   *    any component that had to `throw` its data promise (the chapter-load
   *    suspension in `BibleReader.tsx` and `Tabs.tsx`'s `TabRow`), emitted even
   *    once the promise resolved to real content. These are harmless to
   *    `hydrate()`, not merely tolerated: Preact's node matching requires a
   *    candidate with `setAttribute` and a matching `localName`
   *    (`preact/src/diff/index.js`), so a comment node is skipped over rather
   *    than tripped on, and Preact then drops it as unmatched. Verified directly
   *    against `preact/debug` with markers around an element, around text, at
   *    the container root, and nested: zero mismatches reported in all four. So
   *    they are a string-comparison artifact only — do NOT "fix" them by
   *    stripping them from the SSR output.
   *
   * 2. The anonymous "Guest" avatar's icon + color
   *    (`sb-tab-user-icon-animal` in `Tabs.tsx`'s `SelfAvatarVisual`) is
   *    derived from `getConnectedUserVisualKey` → `os.connectionId`
   *    (`OsManager.tsx`), which is a fresh `uuid()` generated independently
   *    by the server's `CasualOSManager()` instance and the client's — so
   *    for a signed-out visitor it is *never* the same value across the
   *    hydration boundary. A genuine hydration hazard, though an
   *    attribute-level one, which Preact neither reports nor corrects. Fixing
   *    it means giving anonymous identity a stable pre-mount default — the same
   *    seed-then-correct pattern used for viewport/settings/tabs. Tracked as a
   *    known gap; normalized here so it doesn't mask an unrelated regression.
   *
   * A third divergence used to be normalized here and is now genuinely fixed:
   * the first-run tutorial offer card (`TutorialPrompt`) was absent from the SSR
   * output but present after hydration, because `TutorialManager`'s auto-start
   * effect flipped `promptVisible` true as soon as the chapter load settled —
   * which on the client happens before `hydrate()` (`app/init.tsx` awaits it),
   * while SSR captured the pre-resolution `false` and never revisited it
   * (`renderToStringAsync` only re-renders the subtree that threw). That put an
   * element in the client tree the served HTML lacked, which IS reported by
   * `hydrate()`. The effect is now armed from a post-mount effect instead
   * (`TutorialManager.armAutoStart`, called by `app.hydrateFromStorage`), so the
   * comparison below covers it rather than normalizing it away.
   */
  function normalizeKnownSsrClientDivergences(html: string): string {
    return html
      .replace(/<!--\/?\$s-->/g, "")
      .replace(
        /(style="border-color:)[^;]+(;background-color:)[^;]+(;?" class="sb-tab-user-icon sb-tab-user-icon-animal"><span class="material-symbols-outlined">)[a-z_]+(<\/span>)/g,
        "$1#normalized$2#normalized$3normalized$4"
      );
  }

  it("hydrates onto the SSR document without changing the DOM", async () => {
    const html = await renderSsrDocument();

    document.open();
    document.write(html);
    document.close();
    // `document.write` re-navigates jsdom's location to "about:blank"; put it
    // back to what the server rendered for, matching a real browser (which
    // never navigates away for its own document.write).
    jsdom.reconfigure({ url: `http://ssr.local${PATH}` });

    const container = document.getElementById("app")!;
    const beforeHtml = container.innerHTML;
    expect(beforeHtml).toContain("Verse 1");

    // Live client: same fetch mocks the server used — a correct hydration
    // should reproduce byte-identical DOM without needing them (the seeded
    // API response cache should already have everything), but leaving them
    // in place matches what a real browser has available too.
    const config = readInjectedConfig();
    const apiResponseSnapshot = readInjectedApiResponseSnapshot();
    const state = createSeedBibleState({
      config,
      apiResponseSnapshot,
      initialCustomizationSeed: readInjectedCustomizationSeed(),
    });

    await Promise.all([
      state.i18n.ready,
      Promise.all(
        state.tabs.tabs.value.map((t) => t.readingState.chapterDataPromise)
      ),
    ]);

    const decision = decideHydration({
      config,
      pathname: location.pathname,
      search: location.search,
      container,
      clientCommit: __GIT_COMMIT__,
    });
    expect(decision).toEqual({ hydrate: true });

    hydrateApp(state, config, container);

    // Preact does not warn on a hydration mismatch — it silently patches the
    // DOM to match what it thinks it should render. This is the actual
    // safety net: any structural difference here (once the two known,
    // pre-existing divergences above are normalized out) means client and
    // server disagreed about something this PR was supposed to fix.
    expect(normalizeKnownSsrClientDivergences(container.innerHTML)).toBe(
      normalizeKnownSsrClientDivergences(beforeHtml)
    );
  });

  /**
   * Puts the SSR document into jsdom and returns the pieces a client needs to
   * hydrate onto it. Split out of the first test so the returning-visitor cases
   * below can seed `localStorage` between the SSR render (which must not see it)
   * and the client's `createSeedBibleState` (which must).
   */
  async function installSsrDocument(
    path: string = PATH,
    extraResponses: Record<string, Response> = {}
  ): Promise<{
    container: HTMLElement;
    beforeHtml: string;
  }> {
    const html = await renderSsrDocument(path, extraResponses);
    document.open();
    document.write(html);
    document.close();
    // `document.write` re-navigates jsdom's location to "about:blank"; put it
    // back to what the server rendered for, matching a real browser.
    jsdom.reconfigure({ url: `http://ssr.local${path}` });
    const container = document.getElementById("app")!;
    return { container, beforeHtml: container.innerHTML };
  }

  async function createClientState() {
    const config = readInjectedConfig();
    const apiResponseSnapshot = readInjectedApiResponseSnapshot();
    const state = createSeedBibleState({ config, apiResponseSnapshot });
    await Promise.all([
      state.i18n.ready,
      Promise.all(
        state.tabs.tabs.value.map((t) => t.readingState.chapterDataPromise)
      ),
    ]);
    return { config, state };
  }

  function countTabRows(container: HTMLElement): number {
    return container.querySelectorAll(".sb-tab-row").length;
  }

  const TODAY_PATH = "/en/today?useFreeBibleAPI=true";

  // The server renders the Today page itself, so the screen a visitor sees
  // before the scripts load is Today, not the reader with Today arriving on
  // top of it a moment later.
  it("server-renders the Today page and hydrates onto it without changing the DOM", async () => {
    const { container, beforeHtml } = await installSsrDocument(TODAY_PATH);
    expect(beforeHtml).toContain("sb-today-welcome-screen");

    const { config, state } = await createClientState();
    expect(state.today.isOpen.value).toBe(true);
    expect(
      decideHydration({
        config,
        pathname: location.pathname,
        search: location.search,
        container,
        clientCommit: __GIT_COMMIT__,
      })
    ).toEqual({ hydrate: true });

    hydrateApp(state, config, container);

    expect(normalizeKnownSsrClientDivergences(container.innerHTML)).toBe(
      normalizeKnownSsrClientDivergences(beforeHtml)
    );
  });

  // Left to the app, the verse would only arrive once it has loaded, which on a
  // slow phone is many seconds later, and push the buttons below it down.
  it("server-renders the Welcome verse already in view", async () => {
    // Kept for the whole process, so an earlier test's John-less book list
    // would be used, and this one's would be by later tests.
    resetSsrApiResponseCacheForTests();
    onTestFinished(() => resetSsrApiResponseCacheForTests());
    const { container } = await installSsrDocument(TODAY_PATH, {
      [makeUrl("/api/AAB/books.json")]: Response.json({
        ...aabBooks,
        books: [
          ...aabBooks.books,
          { ...aabBooks.books[0]!, id: "JHN", name: "John", order: 43 },
        ],
      }),
    });

    const verse = container.querySelector(".sb-today-welcome-screen-verse")!;
    expect(verse.textContent).toContain("In the beginning was the Word");
    expect(
      verse.classList.contains("sb-today-welcome-screen-passage-visible")
    ).toBe(true);
  });

  it.each([
    ["Today", TODAY_PATH],
    ["a chapter", PATH],
  ])(
    "only draws icons on %s that the inlined early icon font has",
    async (_name, path) => {
      const earlyIconsCss = readFileSync(
        resolve(
          __dirname,
          "../../../packages/seed-bible/seed-bible/app/styles/earlyIcons.inline.css"
        ),
        "utf8"
      );
      const early = /Icons: ([^.]+)\./
        .exec(earlyIconsCss)![1]!
        .split(",")
        .map((name) => name.trim());

      const { container } = await installSsrDocument(path);
      const drawn = Array.from(
        container.querySelectorAll(".material-symbols-outlined"),
        (icon) => icon.textContent
      );

      expect(drawn).not.toHaveLength(0);
      // Missing one? Add it to ICONS in script/early-icon-font.py.
      expect(drawn.filter((name) => !early.includes(name!))).toEqual([]);
    }
  );

  // The reader behind Today would otherwise take dozens of Tab presses before
  // the Welcome screen's own buttons. The sidebar and bottom toolbar stay on
  // screen beside Today, so they have to stay usable.
  it("keeps the reader behind the Today page out of reach, but not the sidebar or toolbar", async () => {
    const { container } = await installSsrDocument(TODAY_PATH);
    const isInert = (selector: string) => {
      const element = container.querySelector(selector);
      expect(element).not.toBeNull();
      return element!.closest("[inert]") !== null;
    };

    // Already true in the served HTML, before any script runs.
    expect(isInert(".sb-main-content")).toBe(true);
    expect(isInert(".sb-tabs-sidebar")).toBe(false);
    expect(isInert(".sb-reader-toolbar-button")).toBe(false);

    const { config, state } = await createClientState();
    hydrateApp(state, config, container);

    act(() => {
      state.today.close();
    });

    expect(isInert(".sb-main-content")).toBe(false);
  });

  it("draws a showcase page's desktop frame with the sidebar and toolbar, and its phone frame without", async () => {
    const desktop = (await installSsrDocument(`${PATH}&embed=showcase-desktop`))
      .container;
    expect(desktop.querySelector(".sb-tabs-sidebar")).not.toBeNull();
    expect(desktop.querySelector(".sb-reader-toolbar")).not.toBeNull();
    expect(desktop.querySelector(".sb-embed-minimal")).toBeNull();

    const phone = (await installSsrDocument(`${PATH}&embed=showcase`))
      .container;
    expect(phone.querySelector(".sb-tabs-sidebar")).toBeNull();
    expect(phone.querySelector(".sb-reader-toolbar")).toBeNull();
    expect(phone.querySelector(".sb-embed-minimal")).not.toBeNull();
  });

  // A link to the terms has the server draw them open, so the policy text is
  // in the page before any script runs; the browser must keep that dialog
  // where the server put it rather than drawing its own somewhere else.
  it("server-renders a link to the terms with them open and hydrates onto it without changing the DOM", async () => {
    const { container, beforeHtml } = await installSsrDocument(
      `${PATH}&terms=open`
    );
    expect(beforeHtml).toContain("AO Lab Web Services Terms of Service");

    const { config, state } = await createClientState();
    expect(state.isTermsOpen.value).toBe(true);
    expect(
      decideHydration({
        config,
        pathname: location.pathname,
        search: location.search,
        container,
        clientCommit: __GIT_COMMIT__,
      })
    ).toEqual({ hydrate: true });

    hydrateApp(state, config, container);

    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    expect(normalizeKnownSsrClientDivergences(container.innerHTML)).toBe(
      normalizeKnownSsrClientDivergences(beforeHtml)
    );
  });

  it("hydrates cleanly when the visitor already has this chapter's tab saved", async () => {
    // The reported repro: load a chapter, then refresh. The refresh finds an
    // `sb-tabs-state` entry describing the tab the previous load persisted.
    const { container, beforeHtml } = await installSsrDocument();
    seedStoredTabsState([
      { id: "tab-1", translationId: "AAB", bookId: "GEN", chapterNumber: 1 },
    ]);

    const { config, state } = await createClientState();

    // The saved tab reconciles to the same single tab the URL implies, so the
    // gate is satisfied — and must stay satisfied, since falling back to
    // `render()` for every returning visitor is what the reverted fix did.
    expect(
      decideHydration({
        config,
        pathname: location.pathname,
        search: location.search,
        container,
        clientCommit: __GIT_COMMIT__,
      })
    ).toEqual({ hydrate: true });

    hydrateApp(state, config, container);

    expect(normalizeKnownSsrClientDivergences(container.innerHTML)).toBe(
      normalizeKnownSsrClientDivergences(beforeHtml)
    );
  });

  it("hydrates cleanly with several saved tabs, then restores them after mount", async () => {
    // The structural case: two saved tabs across a split. Restoring them before
    // the first render mounts a second `TabRow` and a second pane that the served
    // HTML never had — extra elements are the one divergence `hydrate()` reports
    // rather than silently patching, so they have to arrive afterwards.
    const { container, beforeHtml } = await installSsrDocument();
    seedStoredTabsState(
      [
        { id: "tab-1", translationId: "AAB", bookId: "GEN", chapterNumber: 1 },
        { id: "tab-2", translationId: "AAB", bookId: "EXO", chapterNumber: 2 },
      ],
      {
        selectedTabId: "tab-1",
        layout: "split-2v",
        slotTabIds: ["tab-1", "tab-2"],
        selectedSlotIndex: 0,
      }
    );
    // A new visit starts with the rail collapsed, and that view does not
    // render tab rows. This check is about the rows, so keep the rail open.
    localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, "false");

    const { config, state } = await createClientState();
    expect(state.tabs.tabs.value).toHaveLength(1);
    expect(countTabRows(container)).toBe(1);

    hydrateApp(state, config, container);

    // The DOM the server sent is still exactly the DOM we have.
    expect(normalizeKnownSsrClientDivergences(container.innerHTML)).toBe(
      normalizeKnownSsrClientDivergences(beforeHtml)
    );

    // ...and only now do the saved tabs appear, via `MainBody`'s post-mount
    // effect calling `app.hydrateFromStorage()`.
    await act(async () => {
      await Promise.resolve();
    });
    await act(async () => {
      await Promise.all(
        state.tabs.tabs.value.map((t) => t.readingState.chapterDataPromise)
      );
    });

    expect(state.tabs.tabs.value.map((t) => t.id)).toEqual(["tab-1", "tab-2"]);
    expect(state.tabsLayout.layout.value).toBe("split-2v");
    expect(countTabRows(container)).toBe(2);
  });

  it("does not overwrite the saved tabs before restoring them", async () => {
    // The managers seed with a single URL-derived tab. Persisting *that* before
    // the restore ran would replace a whole saved session with one tab — the
    // saved tabs destroyed by the act of opening the page.
    await installSsrDocument();
    seedStoredTabsState(
      [
        { id: "tab-1", translationId: "AAB", bookId: "GEN", chapterNumber: 1 },
        { id: "tab-2", translationId: "AAB", bookId: "EXO", chapterNumber: 2 },
      ],
      {
        selectedTabId: "tab-1",
        layout: "split-2v",
        slotTabIds: ["tab-1", "tab-2"],
        selectedSlotIndex: 0,
      }
    );

    const { state } = await createClientState();
    // Let every eager effect settle, including the persistence one.
    await new Promise((resolve) => setTimeout(resolve, 0));

    const stored = JSON.parse(localStorage.getItem("sb-tabs-state")!);
    expect(stored.tabs).toHaveLength(2);

    // Once the restore has run, persisting is correct again.
    state.app.hydrateFromStorage();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(
      JSON.parse(localStorage.getItem("sb-tabs-state")!).tabs
    ).toHaveLength(2);
  });

  // A bare "/" redirects to the Today page, so the root only reaches the
  // reader (and gets its address rewritten to the reading path) with
  // `?today=closed`.
  const ROOT_READER_PATH = "/?today=closed&useFreeBibleAPI=true";

  // The server can't see the session in `localStorage`, so it renders the
  // signed-out account icon. When the profile load wins the race against
  // `hydrate()`, the picture must still arrive as a change after mount:
  // Preact keeps the server's classes while hydrating, which left the photo
  // inside the generic icon's box, square and without its round clip.
  it("rounds a signed-in reader's profile picture that loaded before hydration", async () => {
    const { container } = await installSsrDocument();
    const ssrFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      if (url === "https://auth.seedbible.org/api/v3/callProcedure") {
        const body = JSON.parse(String(init?.body)) as {
          procedure: string;
          input: { address?: string };
        };
        const isProfileRead =
          body.procedure === "getData" && body.input.address === "profile";
        return new Response(
          JSON.stringify(
            isProfileRead
              ? {
                  success: true,
                  data: {
                    name: "Reader",
                    pictureUrl: "https://example.com/reader.png",
                  },
                }
              : {
                  success: false,
                  errorCode: "data_not_found",
                  errorMessage: "Not found",
                }
          ),
          { headers: { "Content-Type": "application/json" } }
        );
      }
      return ssrFetch(url, init);
    }) as typeof globalThis.fetch;
    localStorage.setItem(
      "sessionKey",
      formatV1SessionKey("user-1", "session-1", "secret-1", Date.now() + 864e5)
    );

    const { config, state } = await createClientState();
    await state.login.profilePromise;
    expect(state.login.profile.value?.pictureUrl).toBe(
      "https://example.com/reader.png"
    );

    await act(async () => {
      hydrateApp(state, config, container);
    });

    const pictures = Array.from(
      container.querySelectorAll<HTMLImageElement>(".sb-tab-user-icon-image")
    );
    expect(pictures.length).toBeGreaterThan(0);
    for (const picture of pictures) {
      expect(picture.parentElement?.className).toContain(
        "sb-tab-user-icon-has-image"
      );
    }
  });

  // A returning reader's highlights can come out of the device's copy while
  // startup waits for the chapter, so they're loaded by the time the page is
  // hydrated. The server drew the verses without them, and hydration doesn't
  // add attributes the server's HTML lacks, so the highlight never showed.
  it("paints a highlight that loaded before hydration", async () => {
    const { container } = await installSsrDocument();
    const ssrFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      if (url === "https://auth.seedbible.org/api/v3/callProcedure") {
        const body = JSON.parse(String(init?.body)) as {
          procedure: string;
          input: { address?: string };
        };
        const isHighlightsRead =
          body.procedure === "getData" &&
          body.input.address === "highlights:AAB/GEN/1";
        return new Response(
          JSON.stringify(
            isHighlightsRead
              ? {
                  success: true,
                  data: { highlights: [{ colorId: "color-5", verse: 1 }] },
                }
              : {
                  success: false,
                  errorCode: "data_not_found",
                  errorMessage: "Not found",
                }
          ),
          { headers: { "Content-Type": "application/json" } }
        );
      }
      return ssrFetch(url, init);
    }) as typeof globalThis.fetch;
    localStorage.setItem(
      "sessionKey",
      formatV1SessionKey("user-1", "session-1", "secret-1", Date.now() + 864e5)
    );

    const { config, state } = await createClientState();
    const chapterHighlights = state.highlights.getChapterHighlights(
      "AAB",
      "GEN",
      1
    );
    await waitForCondition(() => chapterHighlights.value.highlights.length > 0);

    await act(async () => {
      hydrateApp(state, config, container);
    });

    await waitForCondition(
      () =>
        container.querySelector(
          '[data-highlight-fill] [data-verse-number="1"]'
        ) !== null
    );
  });

  it("hydrates a load of / even though startup rewrites the address bar to the reading path", async () => {
    const { container, beforeHtml } =
      await installSsrDocument(ROOT_READER_PATH);
    const { config, state } = await createClientState();

    // Startup moved the address bar off "/" ...
    expect(location.pathname).not.toBe("/");
    // ... but the markup on screen was rendered for the arrival URL.
    expect(
      decideStartupHydration({
        config,
        navigation: state.navigation,
        playlists: state.playlists,
        container,
        clientCommit: __GIT_COMMIT__,
        clientLanguage: state.i18n.language.peek(),
      })
    ).toEqual({ hydrate: true });

    hydrateApp(state, config, container);
    expect(normalizeKnownSsrClientDivergences(container.innerHTML)).toBe(
      normalizeKnownSsrClientDivergences(beforeHtml)
    );
  });

  it("still declines when the arrival URL differs from what the server rendered", async () => {
    const { container } = await installSsrDocument(ROOT_READER_PATH);
    jsdom.reconfigure({
      url: "http://ssr.local/en/AAB/exodus/2?useFreeBibleAPI=true",
    });
    const { config, state } = await createClientState();
    expect(
      decideStartupHydration({
        config,
        navigation: state.navigation,
        playlists: state.playlists,
        container,
        clientCommit: __GIT_COMMIT__,
      })
    ).toEqual({ hydrate: false, reason: "url-mismatch" });
  });

  describe("reloading the playlist editor", () => {
    const EDITOR_PATH =
      "/en/playlist/user-1.playlist_new/-/edit/step/1?useFreeBibleAPI=true";

    function keepNeverSavedDraft() {
      const baseline = PlaylistSchema.parse({
        id: "playlist_new",
        recordName: "user-1",
        authorUserId: "user-1",
        title: null,
        description: null,
        heroImageUrl: null,
        items: [],
        createdAtMs: 1,
        updatedAtMs: 1,
      });
      writePlaylistDraft("user-1.playlist_new", {
        baseline,
        draft: PlaylistSchema.parse({
          ...baseline,
          items: [{ type: "html", title: "Step", html: "<p>A kept note</p>" }],
        }),
        saved: false,
      });
    }

    function decide(
      config: AppConfig,
      state: SeedBibleState,
      container: Element
    ) {
      return decideStartupHydration({
        config,
        navigation: state.navigation,
        playlists: state.playlists,
        container,
        clientCommit: __GIT_COMMIT__,
        clientLanguage: state.i18n.language.peek(),
      });
    }

    function elementClasses(container: Element): string[] {
      return Array.from(
        container.querySelectorAll("*"),
        (el) => `${el.localName}.${el.getAttribute("class") ?? ""}`
      );
    }

    it("draws the editor with its own styles when a never-saved draft is restored", async () => {
      const { container } = await installSsrDocument(EDITOR_PATH);
      keepNeverSavedDraft();
      const { config, state } = await createClientState();
      expect(state.playlists.editingPlaylist.value?.items).toHaveLength(1);

      const decision = decide(config, state, container);
      const app = <Main initialState={state} config={config} />;
      const mount = decision.hydrate ? hydrate : render;
      hydratedApps.push({ container, state });
      mount(app, container);
      const mounted = elementClasses(container);
      render(null, container);

      const fresh = document.createElement("div");
      document.body.append(fresh);
      hydratedApps.push({ container: fresh, state });
      render(app, fresh);

      expect(mounted).toEqual(elementClasses(fresh));
      expect(decision).toEqual({ hydrate: false, reason: "editor-open" });
    });

    it("still hydrates while the playlist to edit is loading", async () => {
      const { container } = await installSsrDocument(EDITOR_PATH);
      const answer = globalThis.fetch;
      globalThis.fetch = ((url: string, init?: RequestInit) =>
        init?.method === "POST"
          ? new Promise<Response>(() => {})
          : answer(url, init)) as typeof globalThis.fetch;
      const { config, state } = await createClientState();

      expect(state.playlists.editingPlaylist.value).toBeNull();
      expect(decide(config, state, container)).toEqual({ hydrate: true });
    });
  });

  describe("UI language check", () => {
    async function decideWith(renderedLanguage: string | undefined) {
      const { container } = await installSsrDocument(ROOT_READER_PATH);
      const { config, state } = await createClientState();
      const marked = { ...config };
      if (renderedLanguage === undefined) {
        delete marked.renderedLanguage;
      } else {
        marked.renderedLanguage = renderedLanguage;
      }
      return {
        rendered: config.renderedLanguage,
        decision: decideStartupHydration({
          config: marked,
          navigation: state.navigation,
          playlists: state.playlists,
          container,
          clientCommit: __GIT_COMMIT__,
          clientLanguage: state.i18n.language.peek(),
        }),
      };
    }

    it("records the language the server rendered in", async () => {
      const { rendered } = await decideWith("en");
      expect(rendered).toBe("en");
    });

    it("hydrates when the client's language matches the server's", async () => {
      const { decision } = await decideWith("en");
      expect(decision).toEqual({ hydrate: true });
    });

    it("declines when the client would render in a different language", async () => {
      const { decision } = await decideWith("es");
      expect(decision).toEqual({
        hydrate: false,
        reason: "language-mismatch",
      });
    });

    it("keeps hydrating a cached page that carries no language marker", async () => {
      const { decision } = await decideWith(undefined);
      expect(decision).toEqual({ hydrate: true });
    });
  });

  it("declines to hydrate when the live URL doesn't match what was rendered", async () => {
    const html = await renderSsrDocument();
    document.open();
    document.write(html);
    document.close();

    const config = readInjectedConfig();
    const container = document.getElementById("app")!;

    // Simulate a client that ended up on a different reading position than
    // what the server rendered for (e.g. bfcache restoring a stale page).
    const decision = decideHydration({
      config,
      pathname: "/en/AAB/exodus/2",
      search: "",
      container,
      clientCommit: __GIT_COMMIT__,
    });
    expect(decision).toEqual({ hydrate: false, reason: "url-mismatch" });
  });

  it("declines to hydrate when the SSR chapter load timed out", () => {
    const container = document.createElement("div");
    container.innerHTML = "<div>chrome only, no verse text</div>";
    const config = {
      ...DEFAULT_APP_CONFIG,
      renderedForPath: "/en/AAB/genesis/1",
      renderedByCommit: __GIT_COMMIT__,
      ssrChapterContentSettled: false,
    };

    const decision = decideHydration({
      config,
      pathname: "/en/AAB/genesis/1",
      search: "",
      container,
      clientCommit: __GIT_COMMIT__,
    });
    expect(decision).toEqual({
      hydrate: false,
      reason: "chapter-load-incomplete",
    });
  });

  it("declines to hydrate a shell-only document with no real SSR content", () => {
    const container = document.createElement("div");
    container.innerHTML = "<!-- APP_HTML -->"; // never substituted
    const config = {
      ...DEFAULT_APP_CONFIG,
      renderedForPath: "/",
    };

    const decision = decideHydration({
      config,
      pathname: "/",
      search: "",
      container,
      clientCommit: __GIT_COMMIT__,
    });
    expect(decision).toEqual({ hydrate: false, reason: "no-ssr-content" });
  });

  it("declines to hydrate a config that never went through a real render() at all", () => {
    const container = document.createElement("div");
    container.innerHTML = "<div>some stale build-time snapshot</div>";

    const decision = decideHydration({
      config: DEFAULT_APP_CONFIG, // no renderedForPath
      pathname: "/",
      search: "",
      container,
      clientCommit: __GIT_COMMIT__,
    });
    expect(decision).toEqual({ hydrate: false, reason: "no-ssr-content" });
  });

  // Decides, before the app state exists, whether the first draw can use the
  // real window rather than the server's phone/desktop guess.
  describe("hasServerRenderedContent", () => {
    it("is true for markup the server rendered for this page", () => {
      const container = document.createElement("div");
      container.innerHTML = "<div>Verse 1</div>";

      expect(
        hasServerRenderedContent(
          { ...DEFAULT_APP_CONFIG, renderedForPath: "/en/AAB/genesis/1" },
          container
        )
      ).toBe(true);
    });

    it("is false for a shell whose markup was never filled in", () => {
      const container = document.createElement("div");
      container.innerHTML = "<!-- APP_HTML -->";

      expect(
        hasServerRenderedContent(
          { ...DEFAULT_APP_CONFIG, renderedForPath: "/" },
          container
        )
      ).toBe(false);
    });

    it("is false for a config that never went through a real render()", () => {
      const container = document.createElement("div");
      container.innerHTML = "<div>some stale build-time snapshot</div>";

      expect(hasServerRenderedContent(DEFAULT_APP_CONFIG, container)).toBe(
        false
      );
    });
  });

  it("declines to hydrate when the SSR HTML was rendered by a different commit's bundle", () => {
    // Reproduces the reported bug: a request for a branch outside the host
    // server's `ALLOWED_SSR_BRANCHES` whitelist gets rendered through
    // `DEFAULT_SSR_BRANCH`'s bundle instead (see `server/index.ts`). The
    // requested URL matches exactly, but the DOM was produced by different
    // component code than the one about to hydrate onto it.
    const container = document.createElement("div");
    container.innerHTML = "<div>Verse 1</div>";
    const config = {
      ...DEFAULT_APP_CONFIG,
      renderedForPath: "/en/AAB/genesis/1",
      renderedByCommit: "commit-develop-abc123",
    };

    const decision = decideHydration({
      config,
      pathname: "/en/AAB/genesis/1",
      search: "",
      container,
      clientCommit: "commit-feature-branch-def456",
    });
    expect(decision).toEqual({ hydrate: false, reason: "build-mismatch" });
  });

  it("declines to hydrate when the SSR document carries no renderedByCommit at all", () => {
    // An SSR document with an unverifiable build identity (e.g. a server old
    // enough to predate this field) gets no benefit of the doubt: `undefined`
    // is not treated as "assume it matches", since that's exactly the kind of
    // gap this check exists to close.
    const container = document.createElement("div");
    container.innerHTML = "<div>Verse 1</div>";
    const config = {
      ...DEFAULT_APP_CONFIG,
      renderedForPath: "/en/AAB/genesis/1",
      // No renderedByCommit.
    };

    const decision = decideHydration({
      config,
      pathname: "/en/AAB/genesis/1",
      search: "",
      container,
      clientCommit: "commit-feature-branch-def456",
    });
    expect(decision).toEqual({ hydrate: false, reason: "build-mismatch" });
  });

  it("hydrates when the rendering commit matches the client's own commit", () => {
    const container = document.createElement("div");
    container.innerHTML = "<div>Verse 1</div>";
    const config = {
      ...DEFAULT_APP_CONFIG,
      renderedForPath: "/en/AAB/genesis/1",
      renderedByCommit: "commit-feature-branch-def456",
      ssrChapterContentSettled: true,
    };

    const decision = decideHydration({
      config,
      pathname: "/en/AAB/genesis/1",
      search: "",
      container,
      clientCommit: "commit-feature-branch-def456",
    });
    expect(decision).toEqual({ hydrate: true });
  });

  // The server can't see the device, so it always paints Light. The head
  // `#sb-theme-styles` tag only repaints on a post-mount *change*, so the
  // device's scheme has to arrive after mount. The in-tree `<style>` that
  // `ExternalResourceDependencies` renders must stay empty with no
  // Customization: it sits later in the document, so any theme in it would
  // paint over the head tag.
  it.each([
    ["a first-time visitor on a dark device", null, true, DARK_THEME],
    ["a visitor who saved System on a dark device", "system", true, DARK_THEME],
    ["a visitor who saved Dark on a dark device", "dark", true, DARK_THEME],
    ["a visitor who saved Dark on a light device", "dark", false, DARK_THEME],
    ["a visitor who saved Light on a dark device", "light", true, LIGHT_THEME],
  ])(
    "paints the resolved theme after mount for %s",
    async (_label, savedThemeId, deviceIsDark, expectedTheme) => {
      const { container } = await installSsrDocument();
      stubColorScheme(deviceIsDark);
      if (savedThemeId) {
        localStorage.setItem(
          "sb-profile-config-local",
          JSON.stringify({ themeId: savedThemeId })
        );
      }
      const { config, state } = await createClientState();

      await act(async () => {
        hydrateApp(state, config, container);
      });

      const expected = `--sb-background: ${expectedTheme.variables.background};`;
      const inTreeThemeCss = Array.from(container.querySelectorAll("style"))
        .map((style) => style.innerHTML)
        .filter((css) => css.includes("--sb-background"));
      expect(inTreeThemeCss).toEqual([]);
      expect(document.getElementById("sb-theme-styles")?.textContent).toContain(
        expected
      );
    }
  );
});

describe("client hydration with a shared customization link", () => {
  const CALL_PROCEDURE_URL = "https://auth.seedbible.org/api/v3/callProcedure";
  const LIGHT_VARIANT_COLOR = "#aa1111";
  const DARK_VARIANT_COLOR = "#22bb22";
  const customizationResponse = () =>
    new Response(
      JSON.stringify({
        success: true,
        data: {
          id: "customization_shared",
          name: "Shared",
          variants: [
            {
              id: "variant_light",
              name: "Light",
              baseTheme: "light",
              themes: { primaryColor: LIGHT_VARIANT_COLOR },
              createdAt: 1,
              updatedAt: 1,
            },
            {
              id: "variant_dark",
              name: "Dark",
              baseTheme: "dark",
              themes: { primaryColor: DARK_VARIANT_COLOR },
              createdAt: 1,
              updatedAt: 1,
            },
          ],
          defaultVariantId: "variant_dark",
          logoUrl: null,
          createdAt: 1,
          updatedAt: 1,
        },
      }),
      { headers: { "Content-Type": "application/json" } }
    );
  const path = `${PATH}&customization=owner.customization_shared`;

  let originalFetch: typeof globalThis.fetch;
  beforeEach(() => {
    originalFetch = globalThis.fetch;
    // The server and client renders share this process, so an icon an earlier
    // test mounted would otherwise make the server draw the intro partway
    // through, and the client (a moment later) draw it finished.
    resetSeedBibleIconIntroForTests();
  });
  afterEach(() => {
    unmountHydratedApps();
    globalThis.fetch = originalFetch;
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  // The server renders System on a light device, so it picks the link's
  // light variant. A signed-in account that saved Dark doesn't follow the
  // device, so the link's default (dark) variant applies. Preact leaves a
  // `dangerouslySetInnerHTML` tag alone while hydrating, so the account's
  // theme has to arrive after mount, as a change, to repaint it.
  it("repaints the customization for a signed-in account's cached theme after mount", async () => {
    const html = await renderSsrDocument(path, {
      [CALL_PROCEDURE_URL]: customizationResponse(),
    });
    expect(html).toContain(`--sb-primary-color: ${LIGHT_VARIANT_COLOR};`);
    document.open();
    document.write(html);
    document.close();
    jsdom.reconfigure({ url: `http://ssr.local${path}` });
    const container = document.getElementById("app")!;

    stubColorScheme(false);
    localStorage.setItem(
      "sessionKey",
      formatV1SessionKey("user-1", "session-1", "secret-1", Date.now() + 864e5)
    );
    localStorage.setItem(
      "sb-profile-cache-user-1",
      JSON.stringify({ name: "Reader", config: { themeId: "dark" } })
    );
    const config = readInjectedConfig();
    const state = createSeedBibleState({
      config,
      apiResponseSnapshot: readInjectedApiResponseSnapshot(),
      initialCustomizationSeed: readInjectedCustomizationSeed(),
    });
    await Promise.all([
      state.i18n.ready,
      Promise.all(
        state.tabs.tabs.value.map((t) => t.readingState.chapterDataPromise)
      ),
    ]);

    await act(async () => {
      hydrateApp(state, config, container);
    });

    const inTreeCss = Array.from(container.querySelectorAll("style"))
      .map((style) => style.innerHTML)
      .find((css) => css.includes("--sb-primary-color"));
    expect(inTreeCss).toContain(`--sb-primary-color: ${DARK_VARIANT_COLOR};`);
  });
});

describe("client hydration with a showcase link", () => {
  const CALL_PROCEDURE_URL = "https://auth.seedbible.org/api/v3/callProcedure";
  const SHOWCASE_URL = "https://import.test/showcases/tok_123";
  const path = "/en/showcase/tok_123?useFreeBibleAPI=true";
  const brandingResponse = () =>
    Response.json({
      success: true,
      data: {
        id: "customization_grace",
        name: "Grace Fellowship",
        studioId: "owner",
        variants: [
          {
            id: "variant_light",
            name: "Light",
            themes: { primaryColor: "#aa1111" },
            createdAt: 1,
            updatedAt: 1,
          },
        ],
        defaultVariantId: "variant_light",
        logoUrl: null,
        sample: {
          preparedFor: "Grace Fellowship Church",
          domain: "gracefellowship.org",
          createdBy: "craig",
          createdAt: 1,
        },
        createdAt: 1,
        updatedAt: 1,
      },
    });
  const showcaseResponse = () =>
    Response.json({
      token: "tok_123",
      studioId: "owner",
      brandingId: "customization_grace",
      preparedFor: "Grace Fellowship Church",
      note: "Pastor Dan, we built this from your sermons on John.",
      contact: { name: "Craig", email: null, userId: null },
      passage: null,
      playlist: null,
      readingPlan: null,
      claimed: false,
      createdAt: 1,
      updatedAt: 1,
    });

  let originalFetch: typeof globalThis.fetch;
  beforeEach(() => {
    originalFetch = globalThis.fetch;
    resetSeedBibleIconIntroForTests();
    vi.stubEnv("VITE_CONTENT_IMPORT_URL", "https://import.test");
  });
  afterEach(() => {
    unmountHydratedApps();
    globalThis.fetch = originalFetch;
    localStorage.clear();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  // The page arrives with the showcase drawn and its record beside it, so
  // the browser wakes the same page up instead of showing a spinner while
  // it reads the showcase again.
  it("hydrates the server's showcase without reading it again", async () => {
    const html = await renderSsrDocument(path, {
      [CALL_PROCEDURE_URL]: brandingResponse(),
      [SHOWCASE_URL]: showcaseResponse(),
    });
    document.open();
    document.write(html);
    document.close();
    jsdom.reconfigure({ url: `http://ssr.local${path}` });
    const container = document.getElementById("app")!;
    const beforeHtml = container.innerHTML;
    expect(beforeHtml).toContain(
      "Pastor Dan, we built this from your sermons on John."
    );

    const requested: string[] = [];
    const serverFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
      requested.push(String(input));
      return serverFetch(input, init);
    }) as typeof globalThis.fetch;

    const config = readInjectedConfig();
    const state = createSeedBibleState({
      config,
      apiResponseSnapshot: readInjectedApiResponseSnapshot(),
      initialCustomizationSeed: readInjectedCustomizationSeed(),
      initialShowcaseSeed: readTrustedShowcaseSeed(config, __GIT_COMMIT__),
    });
    expect(state.showcase.value?.status.value).toBe("ready");
    await state.i18n.ready;

    await act(async () => {
      hydrateApp(state, config, container);
    });

    // The Today screen is drawn into its window once the page is running,
    // on purpose: the server can only draw Today's signed-out welcome.
    const todayBox = ".sb-showcase-today";
    expect(
      new DOMParser()
        .parseFromString(beforeHtml, "text/html")
        .querySelector(todayBox)?.innerHTML
    ).toBe("");
    expect(container.querySelector(todayBox)?.textContent).toContain("Jordan");
    const comparable = (markup: string) => {
      const page = new DOMParser().parseFromString(markup, "text/html");
      page.querySelector(todayBox)?.replaceChildren();
      // The stylesheet sizes the previews until the browser has measured
      // them, on purpose: the server can't.
      for (const preview of page.querySelectorAll(".sb-showcase-preview")) {
        preview.classList.remove("sb-showcase-preview-unmeasured");
      }
      return page.body.innerHTML.replace(/<!--\/?\$s-->/g, "");
    };
    expect(comparable(container.innerHTML)).toBe(comparable(beforeHtml));
    expect(requested).not.toContain(SHOWCASE_URL);
  });

  // "Open your Bible" changes the address without reloading the page, so
  // the showcase has to follow the address, not only the one it opened at.
  it("closes the showcase when the app moves on to another page, and shows it again on the way back", async () => {
    const html = await renderSsrDocument(path, {
      [CALL_PROCEDURE_URL]: brandingResponse(),
      [SHOWCASE_URL]: showcaseResponse(),
    });
    document.open();
    document.write(html);
    document.close();
    jsdom.reconfigure({ url: `http://ssr.local${path}` });
    const container = document.getElementById("app")!;
    const config = readInjectedConfig();
    const state = createSeedBibleState({
      config,
      apiResponseSnapshot: readInjectedApiResponseSnapshot(),
      initialCustomizationSeed: readInjectedCustomizationSeed(),
      initialShowcaseSeed: readTrustedShowcaseSeed(config, __GIT_COMMIT__),
    });
    await state.i18n.ready;
    await act(async () => {
      hydrateApp(state, config, container);
    });
    expect(container.querySelector(".sb-showcase")).not.toBeNull();
    expect(state.app.title.value).toBe("Meet the Grace Fellowship Bible");

    await act(async () => {
      state.navigation.push(
        "/en/today?useFreeBibleAPI=true&customization=owner.customization_grace"
      );
    });

    expect(state.showcase.value).toBeNull();
    expect(state.app.title.value).toBe("Today | Grace Fellowship");
    expect(state.app.canonicalUrl.value).toBe("/en/today");
    expect(container.querySelector(".sb-showcase")).toBeNull();
    // Still in the sample's branding, which the showcase chose.
    expect(state.customizations.activeCustomization.value?.id).toBe(
      "customization_grace"
    );

    await act(async () => {
      state.navigation.push(path);
    });

    expect(container.querySelector(".sb-showcase")).not.toBeNull();
  });
});

describe("waitForInitialChapterLoads()", () => {
  it("waits for every initial tab's chapter load", async () => {
    let resolveFirst!: () => void;
    let resolveSecond!: () => void;
    const first = new Promise<void>((resolve) => (resolveFirst = resolve));
    const second = new Promise<void>((resolve) => (resolveSecond = resolve));

    let result: string | null = null;
    void waitForInitialChapterLoads([first, second], 10_000).then((value) => {
      result = value;
    });

    resolveFirst();
    await Promise.resolve();
    expect(result).toBeNull();

    resolveSecond();
    await waitForCondition(() => result !== null);
    expect(result).toBe("settled");
  });

  it("gives up on a chapter load that never settles, so the app can still mount", async () => {
    // A fetch whose connection stays open but never completes. Mounting is
    // gated on this wait (see `app/init.tsx`), so without the bound the whole
    // app — sidebar, menus, tab switching, not just the reader — would stay
    // uninteractive forever.
    const neverSettles = new Promise<void>(() => {});

    const result = await waitForInitialChapterLoads([neverSettles], 5);

    expect(result).toBe("timed-out");
  });

  it("treats a rejected chapter load as settled rather than hanging or throwing", async () => {
    const failed = Promise.reject(new Error("network down"));

    await expect(waitForInitialChapterLoads([failed], 10_000)).resolves.toBe(
      "settled"
    );
  });

  it("doesn't wait at all when there are no initial tabs", async () => {
    await expect(waitForInitialChapterLoads([], 10_000)).resolves.toBe(
      "settled"
    );
  });
});

async function waitForCondition(
  condition: () => boolean,
  timeoutMs = 1000
): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error("Timed out waiting for condition");
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
