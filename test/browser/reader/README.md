This isolated browser fixture renders the real `BibleReader` with chapter and reading-interface inputs, without contacting a scripture API or CasualOS. It checks actual text/ribbon/session geometry, keyboard selection, and mouse versus touch poetry targets. It uses the repository's existing esbuild and Puppeteer dependencies. The runner's locale imports and Preact aliases match the app build; extension discovery is empty because this fixture supplies its decorations directly.

Run the baseline first, then the current implementation, using a local installed Puppeteer browser:

```sh
node test/browser/reader/check.mjs f8bf32f27
node test/browser/reader/check.mjs
```

If Puppeteer's expected browser is unavailable, set `PUPPETEER_EXECUTABLE_PATH` to an installed Chrome executable. Results, screenshot, and bundles go to the ignored `.dev/workflow/integrate-bible-core-reader/browser-{baseline,current}/` directories. The current run requires baseline results and compares text, all text rectangles, ribbon SVG path and bounds, and session marker position/height exactly. Both runs also exercise real keyboard, mouse, and touch input. The ephemeral local server and isolated browser close after each run; no existing development stack is used.
