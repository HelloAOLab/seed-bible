import { App } from "@capacitor/app";
import { Capacitor, CapacitorHttp } from "@capacitor/core";
import { AppUpdate } from "@capawesome/capacitor-app-update";
import { readInjectedConfig } from "../packages/seed-bible/seed-bible/app/appConfig";
import { registerTestBuildUpdateSource } from "../packages/seed-bible/seed-bible/managers/TestBuildUpdateManager";
import {
  handleLinkClick,
  openLaunchLinkInApp,
  openLinkInApp,
  type NativeLinkContext,
} from "./nativeLinks";
import {
  createGooglePlayUpdateSource,
  createTestFlightUpdateSource,
  TESTFLIGHT_FEED_PATH,
} from "./nativeTestBuildUpdates";

// Entry point loaded only by the native app build (added to index.html by
// `script/lib/vite-plugin-native-shell.ts`), so the website never downloads
// Capacitor.

function getSessionStorage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

const pageStartedAt = Date.now();
const { publicOrigin } = readInjectedConfig();

if (publicOrigin) {
  const context: NativeLinkContext = {
    publicOrigin,
    currentHref: () => window.location.href,
    reloadAt: (href, { replace }) => {
      // Setting `location` instead would be caught and handled in place by
      // NavigationManager wherever the Navigation API can intercept it.
      // A reload is the one navigation it lets through.
      if (replace) {
        window.history.replaceState(null, "", href);
      } else {
        window.history.pushState(null, "", href);
      }
      window.location.reload();
    },
    storage: getSessionStorage(),
    now: () => Date.now(),
    pageStartedAt,
  };

  // `pushState` rather than `location.assign`: NavigationManager picks up
  // `pushState` on every platform, but it can't catch a `location` change in
  // the iOS app (WebKit won't let `capacitor://` pages intercept navigations),
  // so there the tap would restart the app.
  document.addEventListener("click", (event) => {
    handleLinkClick(event, context, (href) =>
      window.history.pushState(null, "", href)
    );
  });

  void App.addListener("appUrlOpen", ({ url }) => {
    openLinkInApp(url, context);
  });

  void App.getLaunchUrl().then((launch) => {
    if (launch?.url) {
      openLaunchLinkInApp(launch.url, context);
    }
  });
}

/**
 * Lets the app offer newer test builds. Only `develop` builds set
 * `VITE_NATIVE_TEST_BUILD` (see `.github/workflows/native.yml`), so store
 * releases never check.
 */
function startTestBuildUpdates(origin: string | undefined): void {
  const platform = Capacitor.getPlatform();
  if (platform === "android") {
    registerTestBuildUpdateSource(createGooglePlayUpdateSource(AppUpdate));
  } else if (platform === "ios" && origin) {
    const feedUrl = new URL(TESTFLIGHT_FEED_PATH, origin).href;
    registerTestBuildUpdateSource(
      createTestFlightUpdateSource({
        async fetchFeed() {
          // A native request, because the website doesn't send the CORS
          // headers a fetch from the app's `capacitor://` page would need.
          const response = await CapacitorHttp.get({
            url: feedUrl,
            headers: { "cache-control": "no-cache" },
            responseType: "json",
          });
          if (response.status !== 200) {
            throw new Error(`The TestFlight feed answered ${response.status}.`);
          }
          const data: unknown = response.data;
          return typeof data === "string" ? JSON.parse(data) : data;
        },
        installedBuild: async () => (await App.getInfo()).build,
        // Capacitor hands addresses outside the app to iOS, which opens
        // TestFlight.
        openUrl: (url) => void window.open(url, "_blank"),
      })
    );
  }
}

if (import.meta.env.VITE_NATIVE_TEST_BUILD === "true") {
  startTestBuildUpdates(publicOrigin);
}
