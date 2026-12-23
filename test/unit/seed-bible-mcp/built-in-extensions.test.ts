// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { isSandboxedExtensionDir } from "../../../script/lib/vite-plugin-extensions";
import { BUILT_IN_EXTENSIONS } from "../../../workers/seed-bible-mcp/src/built-in-extensions";

const packagesDir = path.resolve(__dirname, "../../../packages");

describe("the MCP server's built-in extension list", () => {
  it("matches the extensions the app bundles", async () => {
    const bundled = [];
    for (const folder of readdirSync(packagesDir)) {
      const dir = path.join(packagesDir, folder);
      const metaPath = path.join(dir, "extension.json");
      if (!existsSync(metaPath) || (await isSandboxedExtensionDir(dir))) {
        continue;
      }
      const meta = JSON.parse(readFileSync(metaPath, "utf-8"));
      const en = meta.translations.en;
      const settings = Object.entries(meta.settings ?? {}).map(
        ([key, definition]) => [
          key,
          {
            ...(definition as object),
            title: en[`setting-${key}-title`],
            description: en[`setting-${key}-description`],
          },
        ]
      );
      bundled.push({
        id: meta.id,
        name: meta.translations.en.title,
        description: meta.translations.en.description,
        settings:
          settings.length > 0 ? Object.fromEntries(settings) : undefined,
      });
    }
    bundled.sort((a, b) => a.id.localeCompare(b.id));

    // When this fails, copy the new entries into
    // workers/seed-bible-mcp/src/built-in-extensions.ts.
    expect(BUILT_IN_EXTENSIONS).toEqual(bundled);
  });
});
