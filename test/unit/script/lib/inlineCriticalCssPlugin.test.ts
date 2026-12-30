import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "vite";
import { inlineCriticalCssPlugin } from "../../../../script/lib/vite-plugin-inline-critical-css";
import { CRITICAL_STYLE_PLACEHOLDER } from "../../../../script/lib/inlineCriticalCss";

describe("inlineCriticalCssPlugin()", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "inline-critical-css-"));
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("keeps the prefix Safari needs, as the regular stylesheet does", async () => {
    writeFileSync(
      join(root, "index.html"),
      `<html><head><style>${CRITICAL_STYLE_PLACEHOLDER}</style></head><body><script type="module" src="/main.js"></script></body></html>`
    );
    writeFileSync(join(root, "main.js"), `import "./button.inline.css";`);
    writeFileSync(
      join(root, "button.inline.css"),
      ".button { user-select: none; }"
    );

    const result = await build({
      root,
      configFile: false,
      logLevel: "silent",
      build: { write: false },
      plugins: inlineCriticalCssPlugin(),
    });

    const { output } = result as {
      output: { fileName: string; source?: unknown }[];
    };
    const html = output.find((file) => file.fileName === "index.html")!.source;
    expect(html).toContain("-webkit-user-select:none");
    expect(html).toContain(";user-select:none");
  });
});
