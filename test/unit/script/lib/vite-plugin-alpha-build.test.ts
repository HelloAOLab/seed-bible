import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { build } from "vite";
import {
  alphaBuildPlugin,
  alphaManifest,
} from "../../../../script/lib/vite-plugin-alpha-build";

/** Runs a real Vite build of a small page linking the app's touch icon. */
describe("alpha build", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "alpha-build-"));
    for (const [file, content] of [
      ["standalone/img/apple-touch-icon.png", "production icon"],
      ["standalone/img/alpha/apple-touch-icon.png", "alpha icon"],
    ] as const) {
      await mkdir(path.dirname(path.join(root, file)), { recursive: true });
      await writeFile(path.join(root, file), content);
    }
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  async function buildPage(head: string): Promise<string> {
    await writeFile(
      path.join(root, "index.html"),
      `<!doctype html><html><head>${head}</head><body></body></html>`
    );
    await build({
      root,
      base: "https://assets.test/b1/",
      configFile: false,
      logLevel: "silent",
      build: { assetsInlineLimit: 0 },
      plugins: [alphaBuildPlugin()],
    });
    return readFile(path.join(root, "dist/index.html"), "utf8");
  }

  const TOUCH_ICON =
    '<link rel="apple-touch-icon" href="/standalone/img/apple-touch-icon.png" />';

  it("registers alpha's worker, not production's", async () => {
    const html = await buildPage(TOUCH_ICON);

    expect(html).toContain('serviceWorker.register("/branch-sw.js"');
    expect(html).not.toContain('"/sw.js"');
  });

  it("gives iPhones alpha's name and icon", async () => {
    const html = await buildPage(TOUCH_ICON);

    expect(html).toContain(
      '<meta name="apple-mobile-web-app-title" content="SB Alpha">'
    );
    const icon = /rel="apple-touch-icon"[^>]*href="([^"]+)"/.exec(html)?.[1];
    expect(icon).toMatch(/^https:\/\/assets\.test\/b1\//);
    const file = icon!.replace("https://assets.test/b1/", "");
    expect(await readFile(path.join(root, "dist", file), "utf8")).toBe(
      "alpha icon"
    );
  });

  it("ships every icon the manifest lists", async () => {
    await buildPage(TOUCH_ICON);

    const { icons } = alphaManifest("");
    expect(icons.length).toBeGreaterThan(0);
    for (const { src } of icons) {
      expect((await readFile(path.join(root, "dist", src))).length).toBe(
        (
          await readFile(
            path.join(
              "standalone/img/alpha",
              path.basename(src).replace("alpha-", "")
            )
          )
        ).length
      );
    }
  });

  it("fails the build when the page's touch icon can't be replaced", async () => {
    await expect(buildPage("")).rejects.toThrow("apple-touch-icon.png");
  });
});
