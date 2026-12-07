import { Project, SyntaxKind } from "ts-morph";
import {
  getToolTitleTranslationKeys,
  getTranslationCallKey,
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

  // Keys only reached through i18n.t used to look unused, and the
  // auto-fixable unused-keys rule would delete them from en.json.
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
