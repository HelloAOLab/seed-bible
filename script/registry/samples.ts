import { build } from "esbuild";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

export async function samples(root: string) {
  for (const version of ["1.0.0", "2.0.0"]) {
    const dir = join(root, version);
    await mkdir(dir, { recursive: true });
    const result = await build({
      stdin: {
        resolveDir: process.cwd(),
        contents: `
        import {defineExtension} from "seed-bible/extensions";
        export default defineExtension({
          main: async sb => {
            const title = {key:"hello", defaultValue:"Registry demo ${version}"};
            await sb.tools.registerToolbarTool({
              id:"hello", title, icon:{material:"star"},
              onSelect: async () => {await sb.panes.open({view:"main", placement:"side", title})}
            });
          },
          views: {main: () => "Hello from Registry demo ${version}!"}
        });
      `,
      },
      bundle: true,
      write: false,
      format: "esm",
      jsx: "automatic",
      jsxImportSource: "preact",
      define: { "process.env.NODE_ENV": '"production"' },
    });
    const js = result.outputFiles[0]!.contents;
    const meta = {
      id: "registry-demo",
      version,
      translations: {
        en: {
          title: "Registry demo",
          description: "Open the star tool to check the installed version.",
        },
      },
      permissions: version === "1.0.0" ? [] : ["reading:position"],
      integrity: "sha384-" + createHash("sha384").update(js).digest("base64"),
    };
    await writeFile(join(dir, "demo.js"), js);
    await writeFile(
      join(dir, "extension-set.json"),
      JSON.stringify(
        { id: meta.id, extensions: [{ url: "./demo.js", meta }] },
        null,
        2
      )
    );
  }
}
