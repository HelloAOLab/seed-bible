import type { Plugin } from "vite";
import { BRANCH_SERVICE_WORKER_PATH } from "../../server/branchServiceWorker";

/**
 * Registers the worker of a build deployed as another host's root branch.
 * Stands in for vite-plugin-pwa's own script, which can only register `/sw.js`.
 * The failure is swallowed because hosts without this worker answer it with
 * an error (see `BRANCH_SERVICE_WORKER_PATH`), and the app works without one.
 */
export function branchServiceWorkerPlugin(): Plugin {
  return {
    name: "vite-plugin-branch-service-worker",
    apply: "build",
    transformIndexHtml: () => [
      {
        tag: "script",
        injectTo: "head",
        children:
          `if ("serviceWorker" in navigator) window.addEventListener("load", () => ` +
          `navigator.serviceWorker.register(${JSON.stringify(BRANCH_SERVICE_WORKER_PATH)}, { scope: "/" }).catch(() => {}));`,
      },
    ],
  };
}
