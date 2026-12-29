import type { Plugin } from "vite";

const REGISTER_SCRIPT = "registerSW.js";
const REGISTER_CALL = /navigator\.serviceWorker\.register\([^)]*\)/;

/**
 * Makes a failed service worker registration a console warning rather than an
 * unhandled rejection. Some browsers refuse it (in-app browsers, link
 * scanners, a dropped connection), and the app works without a worker.
 */
export function handleRegistrationFailure(script: string): string {
  if (!REGISTER_CALL.test(script)) {
    throw new Error(
      `${REGISTER_SCRIPT} no longer registers the service worker the way this plugin expects.`
    );
  }
  return script.replace(
    REGISTER_CALL,
    (call) =>
      `${call}.catch((error) => console.warn("Service worker registration failed:", error))`
  );
}

/**
 * Applies `handleRegistrationFailure` to the script vite-plugin-pwa generates,
 * which has no option for it. List it after `VitePWA`, which emits the script
 * in the same hook, and only in builds that ship the script.
 */
export function registerSwErrorsPlugin(): Plugin {
  return {
    name: "vite-plugin-register-sw-errors",
    apply: "build",
    enforce: "post",
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        const script = bundle[REGISTER_SCRIPT];
        if (script?.type !== "asset") {
          throw new Error(
            `The build has no ${REGISTER_SCRIPT}, so a failed service worker registration would go unhandled.`
          );
        }
        script.source = handleRegistrationFailure(script.source.toString());
      },
    },
  };
}
