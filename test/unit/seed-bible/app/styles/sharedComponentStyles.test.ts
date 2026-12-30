import { existsSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";

const root = resolve(
  __dirname,
  "../../../../../packages/seed-bible/seed-bible"
);

/** `modules` and the other components they're built from. */
function withInnerComponents(modules: string[]): string[] {
  const files = new Set<string>();
  const visit = (path: string) => {
    const file = [`${path}.tsx`, `${path}.ts`].find(existsSync);
    if (!file || files.has(file) || !file.startsWith(`${root}/components/`)) {
      return;
    }
    files.add(file);
    const source = readFileSync(file, "utf8");
    // Not `import type`, which brings in no code or CSS.
    for (const [, from] of source.matchAll(
      /^import (?!type\b)[^;]*?from "(\.[^"]+)";/gm
    )) {
      visit(resolve(dirname(file), from!));
    }
  };
  modules.forEach(visit);
  return [...files];
}

/** The non-inlined stylesheets a file imports, relative to the app's folder. */
function stylesheetImports(file: string): string[] {
  return [...readFileSync(file, "utf8").matchAll(/^import "([^"]+\.css)";/gm)]
    .map((match) => relative(root, resolve(dirname(file), match[1]!)))
    .filter((path) => !path.endsWith(".inline.css"));
}

describe("shared component stylesheets", () => {
  const listFile = resolve(root, "app/styles/sharedComponentStyles.ts");
  const listed = stylesheetImports(listFile);

  it("lists every shared component's, so screens can override them", () => {
    const index = resolve(root, "components/index.tsx");
    const modules = [
      ...readFileSync(index, "utf8").matchAll(/from "(\.[^"]+)"/g),
    ].map((match) => resolve(dirname(index), match[1]!));
    const used = withInnerComponents(modules).flatMap(stylesheetImports);

    expect(used).toContain("components/TextField/TextField.css");
    expect(used).toContain("components/Field/Field.css");
    expect(used.filter((path) => !listed.includes(path))).toEqual([]);
  });

  it("are imported before anything else at startup", () => {
    const firstImport = /^import .*$/m.exec(
      readFileSync(resolve(root, "app/init.tsx"), "utf8")
    )?.[0];
    expect(firstImport).toBe('import "./styles/sharedComponentStyles";');
  });
});
