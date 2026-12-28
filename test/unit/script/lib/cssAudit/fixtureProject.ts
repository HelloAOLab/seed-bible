import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { onTestFinished } from "vitest";

const APP = "packages/seed-bible/seed-bible/app";

/** Writes a small repo to a temporary folder, removed when the test ends. */
export function fixtureProject(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), "css-audit-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  for (const [file, content] of Object.entries(files)) {
    const target = path.join(root, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  return root;
}

/** A repo whose app is one component with one stylesheet. */
export const singleSheetProject = (css: string, component = "") =>
  fixtureProject({
    "standalone/index.tsx": `import "../${APP}/App";`,
    [`${APP}/App.tsx`]: `import "./App.css";\n${component}`,
    [`${APP}/App.css`]: css,
  });
