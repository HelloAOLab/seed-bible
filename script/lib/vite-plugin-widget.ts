import path from "path";
import { build, type Plugin } from "vite";

/** Where site owners load the widget from (see `docs/website-widget.md`). */
export const WIDGET_FILE_NAME = "widget.js";

const WIDGET_ENTRY = path.resolve(
  import.meta.dirname,
  "../../packages/seed-bible/seed-bible/widget/widget.ts"
);

/**
 * Bundles the "Add to Seed Bible" website widget into one classic script.
 * It runs on other people's pages, so it can't be an ES module (it reads
 * `document.currentScript`, which modules don't have) and can't share the
 * app's chunks.
 */
export async function buildWidget(): Promise<string> {
  const result = await build({
    configFile: false,
    logLevel: "silent",
    build: {
      write: false,
      minify: true,
      lib: {
        entry: WIDGET_ENTRY,
        formats: ["iife"],
        name: "SeedBibleWidget",
        fileName: () => WIDGET_FILE_NAME,
      },
    },
  });
  const outputs = Array.isArray(result) ? result : [result];
  for (const output of outputs) {
    if ("output" in output) {
      const chunk = output.output.find((file) => file.type === "chunk");
      if (chunk && chunk.type === "chunk") {
        return chunk.code;
      }
    }
  }
  throw new Error("Building the website widget produced no script.");
}

/**
 * Serves `/widget.js`: built on each request by the dev server, and written
 * to the root of the client build, which CI copies to the site root.
 */
export function widgetPlugin(): Plugin {
  return {
    name: "vite-plugin-widget",
    configureServer(server) {
      server.middlewares.use(`/${WIDGET_FILE_NAME}`, (_req, res, next) => {
        buildWidget().then(
          (code) => {
            res.setHeader("content-type", "text/javascript; charset=utf-8");
            res.setHeader("cache-control", "no-cache");
            res.end(code);
          },
          (err: unknown) => next(err)
        );
      });
    },
    async generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: WIDGET_FILE_NAME,
        source: await buildWidget(),
      });
    },
  };
}
