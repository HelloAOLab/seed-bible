import {
  mkdtempSync,
  mkdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Project, SyntaxKind } from "ts-morph";
import { afterEach, beforeEach } from "vitest";
import {
  getSourceFileGlob,
  getToolTitleTranslationKeys,
  getTranslationCallKey,
  getTranslationUsageStats,
  getTutorialStepTranslationKeys,
} from "../../../script/getTranslationUsageStats";

/**
 * Runs the extractor over every object literal in a snippet, the same way the
 * usage-stats walk does, and returns the keys it collected.
 */
function extractKeys(source: string): string[] {
  const project = new Project({ useInMemoryFileSystem: true });
  const sourceFile = project.createSourceFile("snippet.ts", source);

  return sourceFile
    .getDescendantsOfKind(SyntaxKind.ObjectLiteralExpression)
    .flatMap((node) => getTutorialStepTranslationKeys(node));
}

describe("getTutorialStepTranslationKeys", () => {
  it("collects the title and body keys of a tutorial step", () => {
    expect(
      extractKeys(`
        const step = {
          id: "tabs",
          target: ".sb-sidebar-tabs-header",
          titleKey: "tutorial.tabsTitle",
          titleDefault: "Switch views",
          bodyKey: "tutorial.tabsBody",
          bodyDefault: "Move between reading and notes.",
        };
      `)
    ).toEqual(["tutorial.tabsTitle", "tutorial.tabsBody"]);
  });

  it("collects keys from every step in a list", () => {
    expect(
      extractKeys(`
        export const STEPS = [
          {
            id: "a",
            titleKey: "tutorial.aTitle",
            titleDefault: "A",
            bodyKey: "tutorial.aBody",
            bodyDefault: "a body",
          },
          {
            id: "b",
            titleKey: "tutorial.bTitle",
            titleDefault: "B",
            bodyKey: "tutorial.bBody",
            bodyDefault: "b body",
          },
        ];
      `)
    ).toEqual([
      "tutorial.aTitle",
      "tutorial.aBody",
      "tutorial.bTitle",
      "tutorial.bBody",
    ]);
  });

  it("reads keys written as template literals without substitutions", () => {
    expect(
      extractKeys(
        "const step = { titleKey: `tutorial.aTitle`, titleDefault: `A`," +
          " bodyKey: `tutorial.aBody`, bodyDefault: `a body` };"
      )
    ).toEqual(["tutorial.aTitle", "tutorial.aBody"]);
  });

  it("ignores unrelated objects that happen to have a titleKey", () => {
    expect(
      extractKeys(`
        const chartConfig = {
          titleKey: "revenue",
          bodyKey: "summary",
        };
      `)
    ).toEqual([]);
  });

  it("ignores a step-shaped object missing one of its default texts", () => {
    expect(
      extractKeys(`
        const step = {
          titleKey: "tutorial.aTitle",
          titleDefault: "A",
          bodyKey: "tutorial.aBody",
        };
      `)
    ).toEqual([]);
  });

  it("ignores an object with only one of the two key properties", () => {
    expect(
      extractKeys(`
        const banner = {
          titleKey: "promo.title",
          titleDefault: "Promo",
        };
      `)
    ).toEqual([]);
  });

  it("ignores computed keys it cannot resolve to a literal", () => {
    expect(
      extractKeys(`
        const suffix = "Title";
        const step = {
          titleKey: \`tutorial.\${suffix}\`,
          titleDefault: "A",
          bodyKey: "tutorial.aBody",
          bodyDefault: "a body",
        };
      `)
    ).toEqual([]);
  });
});

function extractCallKeys(source: string): string[] {
  const project = new Project({ useInMemoryFileSystem: true });
  const sourceFile = project.createSourceFile("snippet.ts", source);

  return sourceFile
    .getDescendantsOfKind(SyntaxKind.CallExpression)
    .flatMap((node) => getTranslationCallKey(node)?.key ?? []);
}

describe("getTranslationCallKey", () => {
  it("collects keys from bare t() calls", () => {
    expect(extractCallKeys(`t("close", { defaultValue: "Close" });`)).toEqual([
      "close",
    ]);
  });

  // A key missed here looks unused, and the unused-keys rule's auto-fix
  // deletes it from en.json.
  it("collects keys from i18n.t() calls on any i18n object", () => {
    expect(
      extractCallKeys(`
        i18n.t("playlist-url-copied", { defaultValue: "Copied" });
        sb.i18n.t("customization-saved");
        state.i18n.t("session-ended");
      `)
    ).toEqual(["playlist-url-copied", "customization-saved", "session-ended"]);
  });

  it("ignores .t() on objects that aren't i18n", () => {
    expect(
      extractCallKeys(`
        app.t("close");
        myi18n.t("close");
      `)
    ).toEqual([]);
  });

  it("ignores keys built at runtime", () => {
    expect(extractCallKeys("i18n.t(`color-${name}`);")).toEqual([]);
  });
});

/** Each call's key as `ns:key`, or just `key` when it's the app's. */
function extractNamespacedCallKeys(
  source: string,
  sandboxExtensionId: string | null = null
): string[] {
  const project = new Project({ useInMemoryFileSystem: true });
  const sourceFile = project.createSourceFile("snippet.tsx", source);

  return sourceFile
    .getDescendantsOfKind(SyntaxKind.CallExpression)
    .flatMap((node) => {
      const call = getTranslationCallKey(node, sandboxExtensionId);
      if (!call) {
        return [];
      }
      return call.namespace ? `${call.namespace}:${call.key}` : call.key;
    });
}

describe("getTranslationCallKey namespaces", () => {
  it("files sb.i18n.t() without an ns under a sandboxed extension's namespace", () => {
    expect(
      extractNamespacedCallKeys(
        `sb.i18n.t("portal-permission-declined");`,
        "sandboxed-example-extension"
      )
    ).toEqual(["sandboxed-example-extension:portal-permission-declined"]);
  });

  it("keeps an explicit ns over the sandboxed extension's own", () => {
    expect(
      extractNamespacedCallKeys(
        `sb.i18n.t("close", { ns: "other" });`,
        "sandboxed-example-extension"
      )
    ).toEqual(["other:close"]);
  });

  it("counts i18n.t() without an ns as the app's outside a sandboxed extension", () => {
    expect(extractNamespacedCallKeys(`state.i18n.t("close");`)).toEqual([
      "close",
    ]);
  });

  it("counts a bare t from useI18n() as the app's, even in a sandboxed extension", () => {
    expect(
      extractNamespacedCallKeys(
        `const { t } = useI18n(); t("close");`,
        "sandboxed-example-extension"
      )
    ).toEqual(["close"]);
  });

  it("counts a lone i18n.t() as the app's, even in a sandboxed extension", () => {
    expect(
      extractNamespacedCallKeys(
        `i18n.t("close");`,
        "sandboxed-example-extension"
      )
    ).toEqual(["close"]);
  });

  it("resolves an ns given as a const string", () => {
    expect(
      extractNamespacedCallKeys(`
        const NS = "find-the-verse-extension";
        state.i18n.t("load-failed", { ns: NS });
      `)
    ).toEqual(["find-the-verse-extension:load-failed"]);
  });

  it("resolves a shorthand ns given as a const string", () => {
    expect(
      extractNamespacedCallKeys(`
        const ns = "find-the-verse-extension";
        state.i18n.t("load-failed", { ns });
      `)
    ).toEqual(["find-the-verse-extension:load-failed"]);
  });

  it("counts a key as the app's when its ns can't be worked out", () => {
    expect(
      extractNamespacedCallKeys(`
        function label(extensionId: string) {
          let ns = "a";
          context.i18n.t("title", { ns: extensionId });
          context.i18n.t("close", { ns });
        }
      `)
    ).toEqual(["title", "close"]);
  });
});

describe("getTranslationUsageStats", () => {
  let root: string;

  const write = (file: string, text: string) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };

  beforeEach(() => {
    root = realpathSync(mkdtempSync(path.join(tmpdir(), "translation-usage-")));
    write(
      "tsconfig.json",
      JSON.stringify({
        compilerOptions: { jsx: "react-jsx", strict: true },
        include: ["packages"],
      })
    );
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("files a sandboxed extension's ns-less keys under its id, in every file of the package", () => {
    write("packages/sandboxed/extension.json", JSON.stringify({ id: "sbx" }));
    write(
      "packages/sandboxed/src/main.tsx",
      `import { defineExtension } from "seed-bible/extensions";
       export default defineExtension((sb) => sb.i18n.t("greeting"));`
    );
    write(
      "packages/sandboxed/src/views/pane.tsx",
      `export const pane = (sb: any) => sb.i18n.t("pane-title");`
    );

    expect(getTranslationUsageStats(root).uniqueTranslationKeys).toEqual([
      "sbx:greeting",
      "sbx:pane-title",
    ]);
  });

  it("counts a call naming the app's own namespace as the app's", () => {
    write("packages/sandboxed/extension.json", JSON.stringify({ id: "sbx" }));
    write(
      "packages/sandboxed/src/main.tsx",
      `import { defineExtension, useI18n } from "seed-bible/extensions";
       export default defineExtension((sb) =>
         sb.i18n.t("loading", { ns: "seed-bible" })
       );
       export function View() {
         const { t } = useI18n("seed-bible");
         return t("close");
       }`
    );

    expect(getTranslationUsageStats(root).uniqueTranslationKeys).toEqual([
      "close",
      "loading",
    ]);
  });

  it("counts a sandboxed extension's keys as the app's when its extension.json won't parse", () => {
    write("packages/sandboxed/extension.json", `{ "id": "sbx", }`);
    write(
      "packages/sandboxed/src/main.tsx",
      `import { defineExtension } from "seed-bible/extensions";
       export default defineExtension((sb) => sb.i18n.t("greeting"));`
    );

    expect(getTranslationUsageStats(root).uniqueTranslationKeys).toEqual([
      "greeting",
    ]);
  });

  // A built-in extension's state.i18n is the app's own i18next, so these read
  // en.json; filing them elsewhere would get the keys deleted from it.
  it("counts a built-in extension's ns-less keys as the app's", () => {
    write("packages/builtin/extension.json", JSON.stringify({ id: "bi" }));
    write(
      "packages/builtin/init.tsx",
      `export const init = (state: any) => state.i18n.t("close");`
    );

    expect(getTranslationUsageStats(root).uniqueTranslationKeys).toEqual([
      "close",
    ]);
  });

  // The build only sandboxes an extension with an `import ... from` the SDK.
  it("counts keys as the app's when the SDK is only imported for side effects", () => {
    write("packages/builtin/extension.json", JSON.stringify({ id: "bi" }));
    write(
      "packages/builtin/init.tsx",
      `import "seed-bible/extensions";
       export const init = (state: any) => state.i18n.t("close");`
    );

    expect(getTranslationUsageStats(root).uniqueTranslationKeys).toEqual([
      "close",
    ]);
  });

  it("ignores an extension.json above the project folder", () => {
    write("extension.json", JSON.stringify({ id: "outside" }));
    write(
      "project/tsconfig.json",
      JSON.stringify({
        compilerOptions: { strict: true },
        include: ["packages"],
      })
    );
    write(
      "project/packages/app/main.ts",
      `import { defineExtension } from "seed-bible/extensions";
       export default defineExtension((sb: any) => sb.i18n.t("close"));`
    );

    expect(
      getTranslationUsageStats(path.join(root, "project")).uniqueTranslationKeys
    ).toEqual(["close"]);
  });
});

function extractTitleKeys(source: string): string[] {
  const project = new Project({ useInMemoryFileSystem: true });
  const sourceFile = project.createSourceFile("snippet.ts", source);

  return sourceFile
    .getDescendantsOfKind(SyntaxKind.ObjectLiteralExpression)
    .flatMap((node) => getToolTitleTranslationKeys(node).map((t) => t.key));
}

describe("getToolTitleTranslationKeys", () => {
  it("collects the key of a title object", () => {
    expect(
      extractTitleKeys(`
        openModal({ title: { key: "share", defaultValue: "Share" } });
      `)
    ).toEqual(["share"]);
  });

  it("collects both keys when the title picks between two objects", () => {
    expect(
      extractTitleKeys(`
        openModal({
          title:
            kind === "session"
              ? { key: "session-qr-modal-title", defaultValue: "Scan to join" }
              : ({ key: "link-qr-scan-to-open", defaultValue: "Scan to open" }),
        });
      `)
    ).toEqual(["session-qr-modal-title", "link-qr-scan-to-open"]);
  });

  it("ignores a title that is a plain string", () => {
    expect(extractTitleKeys(`openModal({ title: "Share" });`)).toEqual([]);
  });
});

describe("getSourceFileGlob", () => {
  // In a glob a backslash escapes the next character, so a Windows path left
  // as it is would match no files, and every en.json key would look unused.
  it("writes a Windows project root with forward slashes", () => {
    expect(getSourceFileGlob("C:\\repo\\seed-bible", path.win32)).toBe(
      "C:/repo/seed-bible/packages/**/*.ts{,x}"
    );
  });

  it("keeps a POSIX project root as it is", () => {
    expect(getSourceFileGlob("/repo/seed-bible", path.posix)).toBe(
      "/repo/seed-bible/packages/**/*.ts{,x}"
    );
  });
});
