import "./styles/sharedComponentStyles";
import "./initPostHog";
import { Main } from "../app/main";
import { render } from "preact";
import { readInjectedConfig } from "../app/appConfig";
import { readInjectedApiResponseSnapshot } from "../app/apiResponseSeed";
import { readInjectedCustomizationSeed } from "../app/customizationSeed";
import { readInjectedFriendLinkSeed } from "../app/friendLinkSeed";
import { readTrustedSharedPageSeeds } from "../app/sharedPageSeeds";
import { readTrustedShowcaseSeed } from "../app/showcaseSeed";
import { createSeedBibleState } from "../managers/SeedBibleStateManager";
import { setDefaultI18n } from "../i18n/I18nManager";
import {
  decideStartupHydration,
  hasServerRenderedContent,
  isRenderedByThisBuild,
  type HydrationDecision,
} from "../app/hydrationGate";
import { hydrateWithFallback } from "../app/hydrateWithFallback";
import { waitForInitialChapterLoads } from "../app/initialChapterLoadWait";
import {
  recordPageLoadOutcome,
  startWebVitalsBreakdownReporting,
} from "../app/webVitalsBreakdown";
import {
  devToolsUnlocked,
  hasDevToolsOn,
  initDevToolsUnlock,
  removeDevToolsFlag,
} from "./devTools/devToolsUnlock";

startWebVitalsBreakdownReporting();

// Fetched only when this browser unlocked the developer tools and left one on.
// The native-build test is spelled out so the bundler can leave the tools out
// of the native apps entirely (see SettingsPage's DeveloperSettingsView).
const devToolsFlagInUrl = initDevToolsUnlock();
if (
  import.meta.env.MODE !== "native" &&
  devToolsUnlocked.peek() &&
  hasDevToolsOn()
) {
  void import("./devTools/devTools")
    .then((m) => m.startDevTools())
    // Offline, or removed by a deploy since the page loaded: the tools just
    // stay off for this page.
    .catch(() => {});
}

// Config (base path + asset host, plus SSR-verification metadata) injected
// by the host server. Reading it on the client is what lets the hydration
// gate below tell a trustworthy SSR document from one it should discard.
const config = readInjectedConfig();

// The API responses the server already fetched to render this page
// (translations, book catalog, chapter content) — seeding the client's own
// API cache with them means the manager creation below doesn't re-fetch data
// the page already contains.
const apiResponseSnapshot = readInjectedApiResponseSnapshot();

// The `?customization=...` load the server already completed, if any —
// seeding the client's own CustomizationsManager with it means the manager
// creation below doesn't re-fetch a record the page already reflects.
const initialCustomizationSeed = readInjectedCustomizationSeed();
// A server running a different build parsed that record with its own code,
// which drops any field it doesn't know, so the seed only stands in for the
// first paint and the client downloads the record again.
const revalidateInitialCustomizationSeed = !isRenderedByThisBuild(
  config,
  __GIT_COMMIT__
);

// Same, for the playlist or reading plan a shared link opens on — but only
// when this build rendered the page, since another build's schema may have
// dropped fields this one shows (see `readTrustedSharedPageSeeds`).
const {
  playlist: initialPlaylistPageSeed,
  readingPlan: initialReadingPlanPageSeed,
} = readTrustedSharedPageSeeds(config, __GIT_COMMIT__);

// Same, for the profile an `?addFriend=` link opens on.
const initialFriendLinkSeed = readInjectedFriendLinkSeed();

// Same, for a showcase page, when this build rendered it.
const initialShowcaseSeed = readTrustedShowcaseSeed(config, __GIT_COMMIT__);

const container = document.getElementById("app") ?? document.body;

console.log("Starting APP");

// Create the app state up front so we can wait for the detected language's
// translations, and every initial tab's chapter load, before the first
// paint. This keeps the initial paint on the correct-language, correct-
// content SSR markup instead of flashing a fallback that a moment later
// gets replaced.
const state = createSeedBibleState({
  config,
  measureViewport: !hasServerRenderedContent(config, container),
  apiResponseSnapshot,
  initialCustomizationSeed,
  revalidateInitialCustomizationSeed,
  initialPlaylistPageSeed,
  initialReadingPlanPageSeed,
  initialFriendLinkSeed,
  initialShowcaseSeed,
});

// So a shared component an extension renders in a root of its own speaks the
// app's language too.
setDefaultI18n(state.i18n);

// The host server sends `?customization=` links on a branded domain elsewhere
// before the page loads, but the service worker can answer a page load
// itself (offline, or from a downloaded translation's saved copy).
if (config.customDomain) {
  void state.customizations
    .customDomainLinkTarget(new URL(window.location.href))
    .then((target) => {
      if (!target) return;
      const next = new URL(target);
      if (next.origin === window.location.origin) {
        window.history.replaceState(window.history.state, "", next);
      } else {
        window.location.replace(next);
      }
    });
}

/**
 * Every initial tab's chapter fetch is already in flight by the time
 * `createSeedBibleState` above returns (see `BibleReadingManager.tsx`'s
 * `loadInitialData`) — this just waits for them, the same promises the SSR
 * render already suspends on internally via `BibleReader`.
 *
 * Bounded by a timeout (see `initialChapterLoadWait.ts`): mounting is gated
 * on this, so an unbounded wait on a stalled fetch would leave the whole app
 * uninteractive — no sidebar, no menus, no tab switching — rather than just
 * the reader subtree waiting on its own Suspense fallback.
 */
function waitForThisPagesChapterLoads() {
  return waitForInitialChapterLoads([
    ...state.tabs.tabs.value.map((tab) => tab.readingState.chapterDataPromise),
    // A reload mid-playlist moves the reader to its step's chapter after the
    // playlist loads; the server rendered that chapter, so wait for it too.
    state.playlists.initialPlaybackPromise,
  ]);
}

void Promise.all([state.i18n.ready, waitForThisPagesChapterLoads()]).then(
  ([, chapterLoads]) => {
    // A timed-out chapter load means this client never finished loading the
    // content the server rendered from, so the first client render can't be
    // trusted to match the markup on screen — render() instead of hydrate(),
    // same as any other gate decline.
    const decision: HydrationDecision =
      chapterLoads === "timed-out"
        ? { hydrate: false, reason: "chapter-load-timed-out" }
        : decideStartupHydration({
            config,
            navigation: state.navigation,
            container,
            clientCommit: __GIT_COMMIT__,
            clientLanguage: state.i18n.language.peek(),
          });

    const app = <Main initialState={state} config={config} />;

    if (decision.hydrate) {
      const result = hydrateWithFallback(app, container);
      recordPageLoadOutcome(
        result.outcome === "hydrated"
          ? "hydrated"
          : result.outcome === "fell-back"
            ? "hydration-fell-back"
            : "hydration-failed"
      );
      if (result.outcome !== "hydrated") {
        console.error(
          "Hydration failed; falling back to a full render():",
          result.hydrateError
        );
        if (typeof posthog !== "undefined" && posthog) {
          posthog.capture("hydration_failed", {
            error:
              result.hydrateError instanceof Error
                ? result.hydrateError.message
                : String(result.hydrateError),
          });
        }
      }
      if (result.outcome === "failed") {
        console.error("Fallback render() also failed:", result.renderError);
        if (typeof posthog !== "undefined" && posthog) {
          posthog.capture("hydration_fallback_failed", {
            error:
              result.renderError instanceof Error
                ? result.renderError.message
                : String(result.renderError),
          });
        }
      }
    } else {
      // Preact does not warn on a hydration mismatch — it silently patches
      // the DOM to match, which can leave stale attributes in place. Falling
      // back to a full render() here is the deliberate, visible alternative
      // whenever the SSR document can't be trusted (see hydrationGate.ts).
      console.warn(
        `Hydration skipped (${decision.reason}); falling back to render().`
      );
      recordPageLoadOutcome(`rendered:${decision.reason}`);
      // No server markup to match, so draw for the real window rather than
      // the server's guess (in the same task, so nothing paints in between).
      state.app.applyViewport();
      render(app, container);
    }

    if (devToolsFlagInUrl) removeDevToolsFlag(state.navigation);
  }
);
