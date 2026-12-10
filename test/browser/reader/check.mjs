import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { readFile, readdir, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { build } from "esbuild";
import puppeteer from "puppeteer";

// Run with: node test/browser/reader/check.mjs [baseline-git-ref]
const baseline = process.argv[2];
const output = path.resolve(
  ".dev/workflow/integrate-bible-core-reader",
  baseline ? "browser-baseline" : "browser-current"
);
const readerPath = path.resolve(
  "packages/seed-bible/seed-bible/components/BibleReader/BibleReader.tsx"
);
await mkdir(output, { recursive: true });
await build({
  entryPoints: ["test/browser/reader/fixture.tsx"],
  bundle: true,
  outdir: output,
  platform: "browser",
  format: "esm",
  jsx: "automatic",
  jsxImportSource: "preact",
  alias: {
    preact: path.resolve("node_modules/preact"),
    "@preact/signals": path.resolve("node_modules/@preact/signals"),
    react: path.resolve("node_modules/preact/compat"),
    "react-dom": path.resolve("node_modules/preact/compat"),
    "use-sync-external-store/shim": path.resolve("node_modules/preact/compat"),
  },
  define: {
    "import.meta.env":
      '{"SSR":false,"DEV":false,"MODE":"production","BASE_URL":"/"}',
    "process.env.NODE_ENV": '"production"',
  },
  loader: {
    ".aux": "text",
    ".svg": "dataurl",
    ".png": "dataurl",
    ".woff2": "dataurl",
  },
  plugins: [
    {
      name: "reader-fixture",
      setup(builder) {
        builder.onResolve({ filter: /^virtual:@extensions$/ }, () => ({
          path: "extensions",
          namespace: "fixture",
        }));
        builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
          contents: "export default []",
        }));
        builder.onLoad(
          { filter: /I18nManager\.tsx$/ },
          async ({ path: filename }) => {
            const locales = (await readdir(path.dirname(filename))).filter(
              (name) => name.endsWith(".json")
            );
            const loaders = `{${locales.map((name) => `${JSON.stringify(`./${name}`)}:()=>import(${JSON.stringify(`./${name}`)})`).join(",")}}`;
            return {
              contents: (await readFile(filename, "utf8")).replace(
                'import.meta.glob("./*.json")',
                loaders
              ),
              loader: "tsx",
              resolveDir: path.dirname(filename),
            };
          }
        );
        if (baseline)
          builder.onLoad(
            { filter: /BibleReader\.tsx$/ },
            ({ path: filename }) =>
              filename === readerPath
                ? {
                    contents: execFileSync(
                      "git",
                      [
                        "show",
                        `${baseline}:packages/seed-bible/seed-bible/components/BibleReader/BibleReader.tsx`,
                      ],
                      { encoding: "utf8" }
                    ),
                    loader: "tsx",
                    resolveDir: path.dirname(filename),
                  }
                : undefined
          );
      },
    },
  ],
});
const html = `<!doctype html><html><head><link rel="stylesheet" href="/fixture.css"><style>body{margin:0;background:white;color:#222}#reader{width:420px;height:900px;overflow:auto;font-family:Arial,sans-serif}output{position:fixed;right:0;top:0}.sb-chapter-content{font-size:20px}</style></head><body><div id="reader"></div><output aria-label="Selected verses"></output><script type="module" src="/fixture.js"></script></body></html>`;
const server = createServer(async (request, response) => {
  try {
    const name =
      request.url === "/fixture.js"
        ? "fixture.js"
        : request.url === "/fixture.css"
          ? "fixture.css"
          : null;
    response.setHeader(
      "Content-Type",
      name?.endsWith(".js")
        ? "text/javascript"
        : name
          ? "text/css"
          : "text/html"
    );
    response.end(name ? await readFile(path.join(output, name)) : html);
  } catch (error) {
    response.statusCode = 500;
    response.end(String(error));
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
let browser;
try {
  browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox"] });
  const page = await browser.newPage();
  await page.setViewport({ width: 900, height: 1000, hasTouch: true });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const address = server.address();
  await page.goto(`http://127.0.0.1:${address.port}`, {
    waitUntil: "networkidle0",
  });
  assert.deepEqual(errors, [], "Reader must render without browser errors");
  await page.waitForSelector('.sb-verse[data-verse-number="3"]');
  await page.waitForSelector(".sb-highlight-ribbon");
  await page.waitForSelector(".sb-presence-marker");
  assert.equal(
    await page.$eval("output", (output) => output.dataset.conversion),
    "passage",
    "The fixture must exercise core conversion, not fallback"
  );
  const geometry = await page.evaluate(() => {
    const verse = document.querySelector('.sb-verse[data-verse-number="1"]');
    const range = document.createRange();
    range.selectNodeContents(verse);
    const lines = Array.from(range.getClientRects()).filter(
      (rect) => rect.width > 0 && rect.height > 0
    );
    const ribbon = document.querySelector(".sb-highlight-ribbon");
    const box = ribbon.getBoundingClientRect();
    const marker = document
      .querySelector(".sb-presence-marker")
      .getBoundingClientRect();
    return {
      text: verse.textContent,
      lines: lines.map(({ x, y, width, height }) => ({ x, y, width, height })),
      ribbon: { x: box.x, y: box.y, width: box.width, height: box.height },
      presence: { y: marker.y, height: marker.height },
      path: ribbon.getAttribute("d"),
      verseCount: document.querySelectorAll(".sb-verse").length,
    };
  });
  assert.equal(geometry.verseCount, 3);
  assert(
    geometry.lines.length > 2,
    "Fixture must wrap across real browser lines"
  );
  assert(
    geometry.ribbon.width > 100 && geometry.ribbon.height > 30,
    "Ribbon must have real nonempty geometry"
  );
  assert(
    !geometry.path.includes("NaN"),
    "Ribbon path must contain finite geometry"
  );
  assert(
    geometry.presence.height > 30,
    "Session marker must cover the poetry verse"
  );
  if (!baseline) {
    const before = JSON.parse(
      await readFile(
        path.resolve(output, "../browser-baseline/result.json"),
        "utf8"
      )
    );
    assert.deepEqual(
      geometry,
      before.geometry,
      "Migrated reader text, ribbon, session marker, and line geometry must match baseline"
    );
  }
  await page.screenshot({
    path: path.join(output, "reader.png"),
    fullPage: true,
  });
  await page.focus('.sb-verse[data-verse-number="3"]');
  await page.keyboard.press("ArrowUp");
  assert.equal(
    await page.evaluate(() =>
      document.activeElement?.getAttribute("data-verse-number")
    ),
    "2"
  );
  await page.keyboard.press("Enter");
  await page.waitForFunction(
    () => document.querySelector("output").textContent === "2"
  );
  await page.keyboard.press("Enter");
  await page.waitForFunction(
    () => document.querySelector("output").textContent === ""
  );
  const margin = await page.$eval(
    '.sb-verse[data-verse-number="2"] .sb-verse-line',
    (line) => {
      const box = line.getBoundingClientRect();
      return { x: box.right - 8, y: box.top + box.height / 2 };
    }
  );
  await page.mouse.click(margin.x, margin.y);
  assert.equal(
    await page.$eval("output", (output) => output.textContent),
    "",
    "Mouse in the poetry margin must not select its verse"
  );
  await page.touchscreen.tap(margin.x, margin.y);
  await page.waitForFunction(
    () => document.querySelector("output").textContent === "2"
  );
  const poetry = await page.$eval(
    '.sb-verse[data-verse-number="2"]',
    (verse) => {
      const ranges = Array.from(verse.querySelectorAll("*"));
      return ranges.map((element) => ({
        tag: element.tagName,
        cls: element.className,
        text: element.textContent,
        rect: element.getBoundingClientRect().toJSON(),
      }));
    }
  );
  await writeFile(
    path.join(output, "result.json"),
    JSON.stringify(
      {
        baseline: baseline ?? null,
        geometry,
        poetry,
        keyboard: "ArrowUp moves focus to verse 2; Enter selects verse 2",
        pointer: "Mouse margin ignored; touch margin selects verse 2",
        errors,
      },
      null,
      2
    )
  );
  console.log(
    JSON.stringify(
      {
        baseline: baseline ?? "current",
        ribbon: geometry.ribbon,
        presence: geometry.presence,
        keyboard: "passed",
        pointer: "passed",
        output,
      },
      null,
      2
    )
  );
} finally {
  await browser?.close();
  await new Promise((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve()))
  );
}
