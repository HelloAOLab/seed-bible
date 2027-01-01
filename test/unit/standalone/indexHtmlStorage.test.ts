import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { isKnownKey } from "@packages/seed-bible/seed-bible/app/localStorage";

/**
 * `index.html`'s inline scripts run before the app loads, so they can't use
 * `safeLocalStorage`, and lint doesn't see them. This holds them to the same
 * rules: they only read, and only keys listed in `app/localStorage.ts`.
 */

const READ_ONLY_MEMBERS = new Set(["getItem", "key", "length"]);

function inlineScripts(html: string): string[] {
  return [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
    (match) => match[1]!
  );
}

/**
 * Lists the keys (or the literal start of them) a script reads, and anything
 * it does with storage beyond reading a key that can be worked out from here.
 */
function inspectStorageUse(script: string) {
  const source = ts.createSourceFile(
    "inline.js",
    script,
    ts.ScriptTarget.Latest,
    true
  );
  const nodes: ts.Node[] = [];
  const collect = (node: ts.Node) => {
    nodes.push(node);
    ts.forEachChild(node, collect);
  };
  collect(source);

  const keys = new Set<string>();
  const problems: string[] = [];

  const isStorage = (node: ts.Node) =>
    (ts.isIdentifier(node) &&
      node.text === "localStorage" &&
      !(
        ts.isPropertyAccessExpression(node.parent) && node.parent.name === node
      )) ||
    (ts.isPropertyAccessExpression(node) && node.name.text === "localStorage");

  // `var storage = win.localStorage`
  const aliases = new Set<string>();
  for (const node of nodes) {
    if (
      ts.isVariableDeclaration(node) &&
      node.initializer &&
      isStorage(node.initializer) &&
      ts.isIdentifier(node.name)
    ) {
      aliases.add(node.name.text);
    }
  }

  const resolveKey = (key: ts.Expression): void => {
    let start = key;
    while (ts.isBinaryExpression(start)) {
      start = start.left;
    }
    if (ts.isStringLiteralLike(start)) {
      keys.add(start.text);
      return;
    }
    if (ts.isIdentifier(key)) {
      const name = key.text;
      // A helper's parameter: the keys are what the helper is called with.
      const helper = ts.findAncestor(
        key,
        (node): node is ts.FunctionLikeDeclaration =>
          ts.isFunctionLike(node) &&
          node.parameters.some((p) => p.name.getText() === name)
      );
      if (helper) {
        const index = helper.parameters.findIndex(
          (p) => p.name.getText() === name
        );
        const helperName = (
          ts.isVariableDeclaration(helper.parent) ? helper.parent : helper
        ).name?.getText();
        const calls = nodes.filter(
          (node): node is ts.CallExpression =>
            ts.isCallExpression(node) &&
            node.expression.getText() === helperName
        );
        if (calls.length > 0) {
          calls.forEach((call) => resolveKey(call.arguments[index]!));
          return;
        }
      }
      // A key found by looping over storage, checked with
      // `key.indexOf("prefix") === 0`.
      const prefix = new RegExp(
        `\\b${name}\\.indexOf\\("([^"]+)"\\) === 0`
      ).exec(script)?.[1];
      if (prefix) {
        keys.add(prefix);
        return;
      }
    }
    problems.push(`reads a key this test can't work out: ${key.getText()}`);
  };

  for (const node of nodes) {
    const isAlias =
      ts.isIdentifier(node) &&
      aliases.has(node.text) &&
      !(ts.isVariableDeclaration(node.parent) && node.parent.name === node) &&
      !(
        ts.isPropertyAccessExpression(node.parent) && node.parent.name === node
      );
    if (!isStorage(node) && !isAlias) {
      continue;
    }
    const { parent } = node;
    if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) {
      continue;
    }
    if (
      !ts.isPropertyAccessExpression(parent) ||
      !READ_ONLY_MEMBERS.has(parent.name.text)
    ) {
      problems.push(`does more than read storage: ${parent.getText()}`);
      continue;
    }
    if (parent.name.text === "getItem") {
      if (ts.isCallExpression(parent.parent)) {
        resolveKey(parent.parent.arguments[0]!);
      } else {
        problems.push(`passes getItem around: ${parent.parent.getText()}`);
      }
    }
  }
  return { keys: [...keys], problems };
}

describe("index.html's inline scripts and localStorage", () => {
  const html = readFileSync(resolve(process.cwd(), "index.html"), "utf8");
  const results = inlineScripts(html).map(inspectStorageUse);

  it("only read from it", () => {
    expect(results.flatMap((result) => result.problems)).toEqual([]);
  });

  it("only read keys the app keeps when storage is full", () => {
    const keys = results.flatMap((result) => result.keys);

    // Guards against the check quietly finding nothing.
    expect(keys).toEqual(
      expect.arrayContaining([
        "sessionKey",
        "sb-sidebar-collapsed",
        "sb-profile-cache-",
        "sb-reader-settings-early-2",
      ])
    );
    expect(keys.filter((key) => !isKnownKey(key))).toEqual([]);
  });

  it.each([
    [`localStorage.setItem("sessionKey", "x");`],
    [`window.localStorage.removeItem("sessionKey");`],
    [`localStorage.sessionKey = "x";`],
    [`localStorage["sessionKey"] = "x";`],
    [`var s = window.localStorage; s.setItem("sessionKey", "x");`],
    [`save(localStorage);`],
    [`localStorage.getItem(someKey);`],
  ])("would catch %s", (script) => {
    expect(inspectStorageUse(script).problems).toHaveLength(1);
  });

  it("would catch an unlisted key read through a helper", () => {
    const { keys } = inspectStorageUse(`
      var read = function (key) { return localStorage.getItem(key); };
      read("not-listed");
    `);
    expect(keys.filter((key) => !isKnownKey(key))).toEqual(["not-listed"]);
  });
});
