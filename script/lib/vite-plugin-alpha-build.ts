import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import { BRANCH_SERVICE_WORKER_PATH } from "../../server/branchAppFiles";

const APPLE_TOUCH_ICON = "/standalone/img/apple-touch-icon.png";
const ALPHA_IMG_DIR = "/standalone/img/alpha";
const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../.."
);

/** Short enough that a phone doesn't cut it off under the icon. */
const ALPHA_SHORT_NAME = "SB Alpha";

const ALPHA_ICONS = [192, 512].map((size) => ({
  size,
  source: `icon-${size}.png`,
  output: `assets/alpha-icon-${size}.png`,
}));

/** What alpha's web app manifest says differently from production's. */
export function alphaManifest(assetBaseUrl: string) {
  return {
    name: "Seed Bible Alpha",
    short_name: ALPHA_SHORT_NAME,
    icons: ALPHA_ICONS.flatMap(({ size, output }) =>
      ["any", "maskable"].map((purpose) => ({
        src: `${assetBaseUrl}${output}`,
        type: "image/png",
        sizes: `${size}x${size}`,
        purpose,
      }))
    ),
  };
}

/**
 * What makes a `develop` build alpha's own installable app, so it can sit next
 * to production's on a home screen: its icons, the name and icon iPhones read
 * from the page rather than the manifest, and its service worker.
 *
 * The worker's registration stands in for vite-plugin-pwa's own script, which
 * can only register `/sw.js`. Its failure is swallowed because hosts without
 * this worker answer with an error (see `server/branchAppFiles.ts`), and the
 * app works without one.
 */
export function alphaBuildPlugin(): Plugin {
  return {
    name: "vite-plugin-alpha-build",
    apply: "build",
    buildStart() {
      // The icons are only named in the manifest, which Vite doesn't read.
      for (const { source, output } of ALPHA_ICONS) {
        this.emitFile({
          type: "asset",
          fileName: output,
          source: readFileSync(path.join(REPO_ROOT, ALPHA_IMG_DIR, source)),
        });
      }
    },
    transformIndexHtml: {
      // Before Vite's own pass, which emits the icon and rewrites its address.
      order: "pre",
      handler(html) {
        if (!html.includes(APPLE_TOUCH_ICON)) {
          throw new Error(
            `index.html no longer links ${APPLE_TOUCH_ICON}, so alpha would install with production's icon on iPhones.`
          );
        }
        return {
          html: html.replace(
            APPLE_TOUCH_ICON,
            `${ALPHA_IMG_DIR}/apple-touch-icon.png`
          ),
          tags: [
            {
              tag: "meta",
              injectTo: "head",
              attrs: {
                name: "apple-mobile-web-app-title",
                content: ALPHA_SHORT_NAME,
              },
            },
            {
              tag: "script",
              injectTo: "head",
              children:
                `if ("serviceWorker" in navigator) window.addEventListener("load", () => ` +
                `navigator.serviceWorker.register(${JSON.stringify(BRANCH_SERVICE_WORKER_PATH)}, { scope: "/" }).catch(() => {}));`,
            },
          ],
        };
      },
    },
  };
}
