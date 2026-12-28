/// <reference types="vitest/config" />
import { defineConfig, searchForWorkspaceRoot } from "vite";
import preact from "@preact/preset-vite";
import path from "path";
import { execSync } from "child_process";
import { existsSync, readdirSync, readFileSync } from "fs";
import { analyzer } from "vite-bundle-analyzer";
import { VitePWA } from "vite-plugin-pwa";
import { patternPlugin } from "./script/lib/vite-plugin-patterns";
import {
  selectAndRelocateCoreAssets,
  selectCoreAssetFiles,
  OFFLINE_LAZY_MODULES,
  type PrecacheManifestEntry,
  type ViteManifestChunk,
} from "./script/lib/precacheManifest";
import {
  extensionsPlugin,
  parseExtraExtensionDirs,
} from "./script/lib/vite-plugin-extensions";
import { htmlMetaAssetsPlugin } from "./script/lib/vite-plugin-html-meta-assets";
import { inlineCriticalCssPlugin } from "./script/lib/vite-plugin-inline-critical-css";
import { nativeShellPlugin } from "./script/lib/vite-plugin-native-shell";
import { registerSwErrorsPlugin } from "./script/lib/vite-plugin-register-sw-errors";
import {
  alphaBuildPlugin,
  alphaManifest,
} from "./script/lib/vite-plugin-alpha-build";
import { BRANCH_MANIFEST_PATH } from "./server/branchAppFiles";

// Directories outside `packages/` that hold an out-of-tree extension under
// active development (see `seed-bible-extension-scripts dev`). Empty by
// default — every normal dev/build run is unaffected. When set, the dev
// server's filesystem allowlist needs to include them too, since Vite checks
// the *realpath* of any `/@fs/`-served file against `server.fs.allow`.
const extraExtensionDirs = parseExtraExtensionDirs();

// Each branch+version deployment gets its OWN copy of its hashed assets, so the
// asset URL is namespaced by branch and build id: assets for a build live at
// `<assetRoot>branches/<branch>/<buildId>/assets/...`, mirroring where that
// build's server.mjs / index.html already live in the artifact store. Baking
// the branch + build id into `base` at build time is what makes each
// deployment's HTML resolve to its own asset copy (no cross-branch sharing).
//
// `ASSET_BASE_URL` is the CDN root (e.g. https://assets.seedbible.com/);
// `DEPLOY_BRANCH` / `DEPLOY_BUILD_ID` are supplied by CI before the build runs.
// When the deploy vars are absent (local dev / plain build) `base` falls back
// to the bare asset root (default "/"), so `pnpm dev` is unaffected.
const assetRoot = withTrailingSlash(process.env.ASSET_BASE_URL ?? "/");
const deployBranch = process.env.DEPLOY_BRANCH?.trim();
const deployBuildId = process.env.DEPLOY_BUILD_ID?.trim();
const assetBaseUrl =
  deployBranch && deployBuildId
    ? `${assetRoot}branches/${deployBranch}/${deployBuildId}/`
    : assetRoot;

// The service worker is versioned-base-hostile: VitePWA bakes `base` into the
// SW scope and registration URLs, so a per-build base would change the SW's
// scope every deploy and break `autoUpdate`. We therefore only emit a service
// worker for builds served at a site's root, and pin its files/scope to the
// site root regardless of where the versioned chunks live. Those are the
// `main` build (or local dev, where no deploy branch is set) and `develop`,
// the root of alpha.seedbible.org. Alpha's worker and manifest have their own
// addresses; see `server/branchAppFiles.ts`.
const isRootBuild = !deployBranch || deployBranch === "main";
const isAlphaBuild = deployBranch === "develop";

const brandingConfig = existsSync(
  path.resolve(__dirname, "seed-bible.branding.json")
)
  ? JSON.parse(
      readFileSync(path.resolve(__dirname, "seed-bible.branding.json"), "utf-8")
    )
  : undefined;

if (brandingConfig) {
  console.log("[vite.config.ts] Using branding config:", brandingConfig);
}

function withTrailingSlash(url: string): string {
  return url.endsWith("/") ? url : `${url}/`;
}

const clientOutDir = "standalone/dist/client";

// `vite build --mode native` builds the web bundle the Capacitor apps in
// `mobile/` ship on the device. That page is loaded from the app's own local
// server, so its assets must stay same-origin (never the CDN `base`), it skips
// the service worker (the app files are already on disk, and iOS's WKWebView
// can't run one from the app's custom scheme anyway), and its index.html has
// no host server to fill it in, so the build does that instead.
const NATIVE_MODE = "native";
const nativeOutDir = "standalone/dist/native";

/**
 * Reads this build's Vite client manifest, which is written before the service
 * worker is compiled, and works out which emitted files the app needs to boot.
 *
 * That ordering holds through vite 8.1 but not 8.3, where the manifest isn't on
 * disk yet when this runs and the build fails. This is why the root and
 * `packages/seed-bible` pin vite to `~8.1.x`. Taking the manifest from the
 * bundle in a plugin hook instead of reading it from disk would lift the pin.
 */
function readCoreAssetFiles(): Set<string> {
  const manifestPath = path.resolve(
    __dirname,
    clientOutDir,
    ".vite/manifest.json"
  );
  const manifest = JSON.parse(readFileSync(manifestPath, "utf-8")) as Record<
    string,
    ViteManifestChunk
  >;
  return selectCoreAssetFiles(manifest, OFFLINE_LAZY_MODULES);
}

/**
 * The `manifestTransforms` hook Workbox calls with the globbed build output.
 *
 * The selection and URL rewriting live in `script/lib/precacheManifest.ts` so
 * they can be unit tested; this only supplies the two build-time inputs and
 * reports anything the transform flagged.
 */
function transformPrecacheManifest(entries: PrecacheManifestEntry[]) {
  const result = selectAndRelocateCoreAssets(entries, {
    coreFiles: readCoreAssetFiles(),
    assetBaseUrl,
  });
  // Returned as `warnings` because that is the hook's contract, and logged here
  // as well: whether the plugin surfaces them is not something to rely on, and a
  // missing core asset breaks offline boot with no other symptom.
  for (const warning of result.warnings) {
    console.warn(`[sw precache] ${warning}`);
  }
  return result;
}

// Baked into the client bundle so a build reports its own version/commit even
// when a stale copy is being served — the value travels inside the JS chunk
// rather than being fetched at request time.
const appVersion = JSON.parse(
  readFileSync(
    path.resolve(__dirname, "packages/seed-bible/package.json"),
    "utf-8"
  )
).version as string;

// CI sets DEPLOY_BUILD_ID to the full commit SHA before `pnpm build` runs (see
// cd.yml); falling back to `git rev-parse` covers local dev/build.
function resolveGitCommit(): string {
  if (deployBuildId) return deployBuildId;
  try {
    return execSync("git rev-parse HEAD").toString().trim();
  } catch {
    return "unknown";
  }
}
const gitCommit = resolveGitCommit();

/**
 * Browser test files that can't run in the jsdom sandbox the rest share (see
 * `test.projects`), each with the reason. These get a process of their own.
 */
const UNSANDBOXED_DOM_TESTS = [
  // Replaces `window.location` to see where the app navigates. A real jsdom
  // window doesn't allow that, and can't follow the navigation either.
  "test/unit/seed-bible/components/DiscoverContentPanel.test.tsx",
  // Replaces `document`, which a real jsdom window doesn't allow either.
  "test/unit/seed-bible/app/ssrEnv.test.ts",
];

/** Folders no test is collected from, wherever in the repo they sit. */
const TEST_EXCLUDED_FOLDERS = ["node_modules", ".git", "obsolete"];

/**
 * The `.test.ts` files that ask for a browser with `// @vitest-environment
 * jsdom` on their first line. Vitest can pick a file's environment from that
 * comment but not its pool, so the files are found here and listed by name.
 * The search covers what the test file patterns do: the whole repo outside
 * `TEST_EXCLUDED_FOLDERS`.
 */
function findBrowserTsTests(folder = ""): string[] {
  return readdirSync(path.resolve(__dirname, folder), {
    withFileTypes: true,
  }).flatMap((entry) => {
    const file = folder ? `${folder}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      return TEST_EXCLUDED_FOLDERS.includes(entry.name)
        ? []
        : findBrowserTsTests(file);
    }
    const asksForBrowser =
      file.endsWith(".test.ts") &&
      readFileSync(path.resolve(__dirname, file), "utf8")
        .slice(0, 200)
        .split("\n", 1)[0]!
        .includes("@vitest-environment jsdom");
    return asksForBrowser ? [file] : [];
  });
}

// Only Vitest needs the list; a build skips the search.
const BROWSER_TS_TESTS = process.env.VITEST ? findBrowserTsTests() : [];

export default defineConfig(({ isSsrBuild, mode }) => ({
  // SSR builds must not treat index.html as an input; only the client build
  // is an HTML/SPA build.
  appType: "custom",
  publicDir: false,
  base: mode === NATIVE_MODE ? "/" : assetBaseUrl,

  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
    __GIT_COMMIT__: JSON.stringify(gitCommit),
    // Read by the service worker (`standalone/sw.ts`) to tell its own build's
    // assets apart from another branch deployment's. vite-plugin-pwa reuses
    // this `define` block when it compiles the worker.
    __ASSET_BASE_URL__: JSON.stringify(assetBaseUrl),

    __BRANDING_CONFIG__: JSON.stringify(brandingConfig),

    // The record holding which extensions are verified (see
    // `managers/ExtensionReviewsManager.tsx`).
    __EXTENSION_REVIEWS_RECORD__: JSON.stringify(
      process.env.EXTENSION_REVIEWS_RECORD_NAME?.trim() || null
    ),
  },

  plugins: [
    preact(),
    patternPlugin(),
    extensionsPlugin(),
    htmlMetaAssetsPlugin(),
    ...inlineCriticalCssPlugin(),
    ...(mode === NATIVE_MODE ? nativeShellPlugin() : []),
    // Only root builds ship a service worker (see `isRootBuild` above).
    ...(isAlphaBuild && mode !== NATIVE_MODE ? [alphaBuildPlugin()] : []),
    ...((isRootBuild || isAlphaBuild) && mode !== NATIVE_MODE
      ? [
          VitePWA({
            registerType: "autoUpdate",
            // Deferred because the default, a plain script in the head, holds up
            // the first paint for a whole round trip just to register the worker.
            injectRegister: isAlphaBuild ? false : "script-defer",
            ...(isAlphaBuild
              ? { manifestFilename: BRANCH_MANIFEST_PATH.slice(1) }
              : {}),
            // A hand-written worker (`standalone/sw.ts`) rather than a
            // generated one: the offline behaviour this deployment needs —
            // per-URL HTML pages (a saved copy, or a content-free shell for
            // people with a downloaded translation; network first for
            // everyone else), and
            // asset caching scoped to this build's own chunks — can't be
            // expressed in `generateSW`'s declarative config.
            strategies: "injectManifest",
            srcDir: "standalone",
            filename: "sw.ts",
            // Pin the SW, its registration script, and the manifest to the site
            // root so they stay at stable, same-origin URLs even though the
            // hashed chunks are served from the versioned absolute CDN `base`.
            base: "/",
            scope: "/",
            injectManifest: {
              // Glob everything cacheable, then let `selectAndRelocateCoreAssets`
              // keep only the core assets — the boot chunks and their CSS, plus
              // images and fonts. Everything the app loads on demand (the other
              // 23 locales, extension chunks) is left to the worker's runtime
              // cache, so installing doesn't pull down the whole app.
              //
              // The web manifest isn't listed: vite-plugin-pwa appends it to the
              // precache list itself. index.html is absent on purpose — the
              // served page is rendered per request by the host, so the built
              // file is only a template; the worker runtime-caches the real
              // response instead.
              globPatterns: [
                "assets/*.{js,css}",
                "assets/*.{png,jpg,jpeg,gif,svg,webp,avif,ico,woff,woff2,ttf,otf,eot}",
              ],
              manifestTransforms: [transformPrecacheManifest],
              // Workbox drops files over 2 MiB from the precache by default,
              // which would silently leave the vendor chunk — the single most
              // important thing to have offline — unprecached.
              maximumFileSizeToCacheInBytes: 16 * 1024 * 1024,
            },
            manifest: {
              id: "seed-bible",
              name: "Seed Bible",
              short_name: "Seed Bible",
              description: "A free, open-source Bible reader and study tool.",
              lang: "en",
              categories: [
                "bible",
                "study",
                "christianity",
                "religion",
                "reference",
                "education",
              ],
              start_url: "/",
              display: "standalone",
              // The splash screen. Keep in sync with LIGHT_THEME `background`
              // in ThemeManager.
              background_color: "#f8fafc",
              // The installed Android app's bottom navigation strip. Chrome
              // paints it from this alone: the page's theme-color meta and
              // color-scheme don't reach it, installed apps aren't drawn
              // edge to edge, and there's no dark-mode variant, so one color
              // serves every theme. DARK_THEME's `background`, because a dark
              // strip under Light reads as a frame, while a white one under
              // Dark is a bright band. (The top status bar does follow
              // <meta name="theme-color">, kept in sync by ThemeManager.)
              theme_color: "#0a0a0a",
              icons: [
                {
                  src: "https://favicon.ao.bot/pwa/pwa-192x192.png",
                  type: "image/png",
                  sizes: "192x192",
                  purpose: "any",
                },
                {
                  src: "https://favicon.ao.bot/pwa/pwa-512x512.png",
                  type: "image/png",
                  sizes: "512x512",
                  purpose: "any",
                },
                {
                  src: "https://favicon.ao.bot/pwa/pwa-maskable-192x192.png",
                  type: "image/png",
                  sizes: "192x192",
                  purpose: "maskable",
                },
                {
                  src: "https://favicon.ao.bot/pwa/pwa-maskable-512x512.png",
                  type: "image/png",
                  sizes: "512x512",
                  purpose: "maskable",
                },
              ],
              screenshots: [
                {
                  src: "https://favicon.ao.bot/pwa/screenshots/laptop/laptop-home.png",
                  sizes: "1020x775",
                  form_factor: "wide",
                  label: "Home screen of the Seed Bible showing Genesis 1",
                },
                {
                  src: "https://favicon.ao.bot/pwa/screenshots/mobile/mobile-home.png",
                  sizes: "369x766",
                  form_factor: "narrow",
                  label: "Home screen of the Seed Bible showing Proverbs 3",
                },
                {
                  src: "https://favicon.ao.bot/pwa/screenshots/laptop/laptop-translations.png",
                  sizes: "1020x775",
                  form_factor: "wide",
                  label:
                    "Translation selection screen showing several English Bible translations",
                },
                {
                  src: "https://favicon.ao.bot/pwa/screenshots/mobile/mobile-translations.png",
                  sizes: "372x776",
                  form_factor: "narrow",
                  label:
                    "Translation selection screen showing several English Bible translations",
                },
                {
                  src: "https://favicon.ao.bot/pwa/screenshots/laptop/laptop-verse-search.png",
                  sizes: "1021x773",
                  form_factor: "wide",
                  label:
                    "Search results for 'for God so loved' showing a result for John 3:16",
                },
                {
                  src: "https://favicon.ao.bot/pwa/screenshots/mobile/mobile-search.png",
                  sizes: "373x776",
                  form_factor: "narrow",
                  label:
                    "Search results for 'for God so loved' showing a result for John 3:16",
                },
              ],
              ...(isAlphaBuild ? alphaManifest(assetBaseUrl) : {}),
            },
          }),
          // Only a root client build has the script this changes.
          ...(isAlphaBuild || isSsrBuild ? [] : [registerSwErrorsPlugin()]),
        ]
      : []),
    // The report would otherwise be written into the native output and
    // shipped inside the app.
    ...(mode === NATIVE_MODE
      ? []
      : [
          analyzer({
            analyzerMode: "static",
            openAnalyzer: false,
          }),
        ]),
  ],

  // Bundle all dependencies into the SSR output instead of leaving them as
  // external Node imports. Several deps in the graph are CJS with named-export
  // usage (e.g. hash.js) or ship extensionless internal imports (the
  // CasualOS packages, e.g. "./BlobPolyfill") that Node's ESM loader rejects
  // when external. Bundling lets Vite handle interop/resolution; any module
  // that touches browser globals at import time is then fixed via SSR guards.
  ssr: {
    noExternal: isSsrBuild ? true : [],
    // noExternal: [
    //   // /^hash\.js$/,
    //   /^@casual-simulation\/aux-common(\/.*)?$/,
    //   /^@casual-simulation\/aux-records(\/.*)?$/,
    //   /^@casual-simulation\/websocket(\/.*)?$/,
    //   /^@casual-simulation\/aux-websocket(\/.*)?$/,
    // ],
  },

  build: isSsrBuild
    ? {
        // SSR bundle: a single Node ESM module exporting render(). The host
        // server loads this from S3 per branch and calls it to produce HTML.
        ssr: "standalone/entry-server.tsx",
        outDir: "standalone/dist/server",
        emptyOutDir: true,
        sourcemap: true,
        rolldownOptions: {
          output: {
            // Deploy uploads only `entry-ssr.js` (as `server.mjs`), and the S3
            // host stages that one file in a temp dir. Any `import()` split
            // into a sibling `assets/*.js` chunk (e.g. the UI locale files or
            // the policy bundles) would be missing there, so inline them all.
            // This makes the bundle several times larger, which is accepted
            // over uploading and staging ~200 chunk files per build.
            codeSplitting: false,
          },
        },
      }
    : {
        // Client build: hashed assets + a manifest mapping the entry to its
        // emitted files. The SSR entry reads the manifest to emit the correct
        // <script>/<link> tags (prefixed with the CDN host).
        outDir: mode === NATIVE_MODE ? nativeOutDir : clientOutDir,
        emptyOutDir: true,
        // Also read back by `readCoreAssetFiles()` to work out which emitted
        // files the service worker should precache.
        manifest: true,
        // Maps would more than double the size of the native app download.
        sourcemap: mode !== NATIVE_MODE,
        rolldownOptions: {
          // `@casual-simulation/aux-common` ships no `sideEffects` field, so
          // every module in it is assumed to have import-time side effects and
          // cannot be tree-shaken away. That matters because `aux-websocket`'s
          // `WebsocketConnectionClient` — which the boot path needs — imports
          // the aux-common package root, and that barrel re-exports
          // `./partitions`, which reaches the Yjs document classes. The result
          // was Yjs + lib0 (~97 KB) sitting in the eager vendor chunk even
          // though the app only touches shared documents behind a dynamic
          // import. Declaring these two directories side-effect-free lets the
          // barrel shake out; anything genuinely imported from them (we use
          // `PartitionAuthSource` at boot and `RemoteYjsSharedDocument`
          // on demand) is still kept, and the one real side effect in the
          // subtree — `import '../BlobPolyfill'` — also reaches the bundle via
          // the package root, which is untouched by this rule.
          treeshake: {
            moduleSideEffects: [
              {
                test: /aux-common[\\/](documents|partitions)[\\/]/,
                sideEffects: false,
              },
            ],
          },
          output: {
            codeSplitting: {
              groups: [
                {
                  test: /(node_modules|\.pnpm)/,
                  name: "vendor",
                  // `$initial` restricts the group to modules a user-defined
                  // entry imports statically (or reaches through a static
                  // import chain). Without it, rolldown reads the `test` above
                  // literally and puts *every* node_modules module in `vendor`
                  // — including ones only reachable via `import()`. Because the
                  // entry statically needs some of `vendor`, the chunk loads
                  // eagerly, so that hoisting silently undid every lazy import
                  // in the app: TipTap/ProseMirror (~500 KB), the transcript
                  // extension's reference parser (~120 KB), and dompurify all
                  // shipped on first paint. Tagging keeps one long-cacheable
                  // vendor chunk for boot-path libraries and lets everything
                  // else land in the lazy chunk that actually needs it.
                  tags: ["$initial"],
                },
                {
                  // Everything of ours the first page needs, in one file (and
                  // one stylesheet). Left alone, rolldown gives each set of
                  // modules a lazy chunk also imports a file of its own, so
                  // every screen moved behind `import()` split the startup
                  // code further (46 files by the second one). Lazy chunks
                  // import what they share from here instead, which is always
                  // loaded by then. It costs no caching: each build's files
                  // have their own URLs, so none outlive a deploy anyway.
                  test: /[\\/]packages[\\/]/,
                  name: "app",
                  tags: ["$initial"],
                },
              ],
            },
          },
        },
      },

  resolve: {
    alias: {
      "https://esm.sh/react-i18next@15.1.2?alias=react:preact/compat,react-dom:preact/compat&external=preact":
        "react-i18next",
      "https://esm.sh/i18next@23.16.8": "i18next",
      // use-sync-external-store (used by react-i18next) is CJS-only; loading
      // it via Node pulls in preact's CJS build, creating a second preact
      // instance. preact/compat ships useSyncExternalStore natively.
      "use-sync-external-store/shim/index.js": "preact/compat",
      "use-sync-external-store/shim": "preact/compat",
      // Keeps every in-repo consumer of the "seed-bible" package specifier
      // (the app, every `*-extension` package) resolving straight to source,
      // matching the `@packages/seed-bible/seed-bible/*` alias below —
      // otherwise this would follow `packages/seed-bible/package.json`'s
      // `exports` (there for external, published consumption) to its built
      // `dist/`, which needs a build step to stay in sync and would silently
      // serve stale code after editing a manager/component. The more specific
      // subpaths must come before the bare `seed-bible` entry: Vite's alias
      // matching (`@rollup/plugin-alias`) treats a `find` string as matching
      // itself *or* anything starting with `${find}/`, so a bare "seed-bible"
      // listed first would also swallow "seed-bible/managers" etc. Mirrored
      // in `tsconfig.json`'s `paths` for type resolution.
      "seed-bible/managers": path.resolve(
        __dirname,
        "packages/seed-bible/seed-bible/managers/index.tsx"
      ),
      "seed-bible/components": path.resolve(
        __dirname,
        "packages/seed-bible/seed-bible/components/index.tsx"
      ),
      "seed-bible/i18n": path.resolve(
        __dirname,
        "packages/seed-bible/seed-bible/i18n/index.tsx"
      ),
      // Before `seed-bible/extensions`, which would otherwise match it as a prefix.
      "seed-bible/extensions/testing": path.resolve(
        __dirname,
        "packages/seed-bible/seed-bible/extensions/testing.tsx"
      ),
      "seed-bible/extensions": path.resolve(
        __dirname,
        "packages/seed-bible/seed-bible/extensions/index.tsx"
      ),
      "seed-bible": path.resolve(
        __dirname,
        "packages/seed-bible/seed-bible/app/api.tsx"
      ),
      "@packages": path.resolve(__dirname, "packages"),
      // ...moduleAliases,
    },
    // Force a single preact instance across the host app and dynamically-loaded
    // extensions. Two copies (the CasualOS SDK pulls in preact 10.28.4 while the
    // app uses the catalog's 10.29.2) break hooks with
    // "Cannot read properties of undefined (reading '__H')".
    // Only packages this project depends on directly belong here: `dedupe`
    // resolves to the copy in the project root `node_modules`, which under
    // pnpm's strict layout only exists for direct dependencies. The
    // prosemirror packages used to be listed and had no effect for exactly
    // that reason — they are pinned in `pnpm-workspace.yaml`'s `overrides`
    // instead, which is the mechanism that reaches transitive dependencies.
    dedupe: [
      "preact",
      "preact/hooks",
      "preact/compat",
      "preact/jsx-runtime",
      "@preact/signals",
      "@preact/signals-core",
    ],
  },

  test: {
    // The environment follows the file extension: a `.test.tsx` file gets a
    // jsdom browser, a `.test.ts` file runs in plain Node. Creating jsdom
    // costs most of a second per file, which is more than many logic-only
    // files spend running their tests. A `.test.ts` file that does need
    // `window` or `document` opts in with `// @vitest-environment jsdom` on
    // its first line.
    //
    // The browser test files share long-lived workers, each file in its own
    // sandbox with its own window and its own copies of the app's modules.
    // That loads Vitest and jsdom once per worker instead of once per file.
    // In a sandbox the global object is the jsdom window itself, so a test
    // there can't do what a real window forbids; see
    // `UNSANDBOXED_DOM_TESTS`. Plain Node test files keep a process each:
    // they are the ones that change `process.env`, start servers and run
    // build tools, and a process is what keeps those from reaching the next
    // file.
    projects: [
      {
        extends: true,
        test: {
          name: "dom",
          include: ["**/*.test.tsx", ...BROWSER_TS_TESTS],
          exclude: UNSANDBOXED_DOM_TESTS,
          environment: "jsdom",
          pool: "vmThreads",
        },
      },
      {
        extends: true,
        test: {
          name: "dom-own-process",
          include: UNSANDBOXED_DOM_TESTS,
          environment: "jsdom",
        },
      },
      {
        extends: true,
        test: {
          name: "node",
          include: ["**/*.test.ts"],
          exclude: [...BROWSER_TS_TESTS, ...UNSANDBOXED_DOM_TESTS],
          environment: "node",
        },
      },
    ],
    globals: true,
    // A sandbox worker is replaced once it holds this much. The default (total
    // memory divided by cores) lets one run long enough that coverage gets
    // slow: each file's coverage report covers every module copy still in the
    // worker's memory, the earlier files' included. Read from here only; a
    // project's own value is ignored.
    vmMemoryLimit: "1GB",
    // Blocks real WebSocket connections, so a test that reaches the network
    // fails in its own file instead of as an unattributed async error.
    setupFiles: ["./test/setup/blockRealSockets.ts", "./test/setup/sandbox.ts"],
    // Inline react-i18next so the use-sync-external-store alias above applies
    // to its imports (aliases don't reach externalized modules, which are
    // loaded directly by Node).
    server: {
      deps: {
        inline: [/react-i18next/],
      },
    },
    exclude: TEST_EXCLUDED_FOLDERS.map((folder) => `**/${folder}/**`),
    // Suites that bootstrap the full SeedBibleState pay a one-time ~6s
    // dynamic import of the entire app graph in their first test. Both limits
    // need the allowance: a suite that builds the state in `beforeEach` is
    // judged by `hookTimeout`, not `testTimeout` (BibleReaderToolbar's first
    // hook lands at ~9.5s, against a 10s default).
    testTimeout: 20000,
    hookTimeout: 20000,
    coverage: {
      provider: "v8",
      reporter: ["text", "html", "lcov", "json-summary"],
      include: ["packages/**/*.{ts,tsx}"],
      exclude: [
        "**/*.test.{ts,tsx}",
        "**/*.d.ts",
        "**/obsolete/**",
        "patterns/**",
      ],
    },
  },

  server: {
    middlewareMode: true,
    // Only set an explicit allowlist when there's actually an external
    // extension directory to add — an explicit `fs.allow` replaces Vite's
    // default rather than merging with it, so the default workspace root is
    // included by hand here to avoid narrowing access for the common case.
    ...(extraExtensionDirs.length > 0
      ? {
          fs: {
            allow: [
              searchForWorkspaceRoot(process.cwd()),
              ...extraExtensionDirs,
            ],
          },
        }
      : {}),
  },
}));
