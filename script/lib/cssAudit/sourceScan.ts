import ts from "typescript";

/**
 * How sure we are that a string in the code puts a class on an element.
 *
 * - `class`: written where a class name goes (`className`, `classList.add`, a
 *   variable or function with "class" in its name, `class="..."` in HTML).
 * - `dynamic`: as `class`, but part of the name is computed
 *   (`sb-button-${size}`), so it stands for every class that fits.
 * - `string`: some other string that happens to equal the class name. It may
 *   be a class passed along in a variable, or an unrelated word.
 * - `query`: only looks for the class (`querySelector`, `closest`), which
 *   doesn't put it on anything.
 */
export type UsageKind = "class" | "dynamic" | "string" | "query";

export interface ClassMention {
  /** The class name; computed parts are `HOLE`. */
  token: string;
  kind: UsageKind;
  line: number;
  /** Mentions with the same group can end up on the same element. */
  group: number;
}

export interface SourceImport {
  specifier: string;
  dynamic: boolean;
}

export interface SourceScan {
  mentions: ClassMention[];
  imports: SourceImport[];
  /** Groups that add the `className` their component was given. */
  forwardingGroups: Set<number>;
  /** `<Component className="...">`: group, and the component's name. */
  passedTo: { group: number; component: string }[];
  /** Names of the functions and variables the file declares at its top level. */
  declares: Set<string>;
}

/** Stands for a part of a class name that is only known at run time. */
export const HOLE = "\0";

const MAX_VARIANTS = 64;
const CLASS_NAME_RE = /class/i;
const QUERY_METHODS = new Set([
  "querySelector",
  "querySelectorAll",
  "closest",
  "matches",
  "getElementsByClassName",
  "contains",
]);
const CLASS_LIST_WRITERS = new Set(["add", "remove", "toggle", "replace"]);

function combine(left: string[], right: string[]): string[] {
  const out = left.flatMap((a) =>
    right.map((b) =>
      // `${index + 1}` is one unknown part, not two.
      a.endsWith(HOLE) && b.startsWith(HOLE) ? a + b.slice(1) : a + b
    )
  );
  return out.length > MAX_VARIANTS ? [HOLE] : out;
}

/**
 * Every string `node` can produce, as far as its source shows. An unknown part
 * becomes a `HOLE`, so `` `a${on ? " b" : ""}` `` gives `"a b"` and `"a"`
 * rather than a pattern that would match any class starting with "a".
 */
function possibleStrings(
  node: ts.Expression,
  constants: ReadonlyMap<string, string>
): string[] {
  const recurse = (child: ts.Expression) => possibleStrings(child, constants);
  if (ts.isStringLiteralLike(node)) return [node.text];
  if (ts.isIdentifier(node)) return [constants.get(node.text) ?? HOLE];
  if (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node)
  ) {
    return recurse(node.expression);
  }
  if (ts.isConditionalExpression(node)) {
    return [...recurse(node.whenTrue), ...recurse(node.whenFalse)];
  }
  if (ts.isTemplateExpression(node)) {
    let out = [node.head.text];
    for (const span of node.templateSpans) {
      out = combine(combine(out, recurse(span.expression)), [
        span.literal.text,
      ]);
    }
    return out;
  }
  if (ts.isBinaryExpression(node)) {
    switch (node.operatorToken.kind) {
      case ts.SyntaxKind.PlusToken:
        return combine(recurse(node.left), recurse(node.right));
      case ts.SyntaxKind.AmpersandAmpersandToken:
        return ["", ...recurse(node.right)];
      case ts.SyntaxKind.BarBarToken:
      case ts.SyntaxKind.QuestionQuestionToken:
        return [...recurse(node.left), ...recurse(node.right)];
    }
  }
  return [HOLE];
}

function calleeName(node: ts.CallExpression): string {
  const callee = node.expression;
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text;
  return ts.isIdentifier(callee) ? callee.text : "";
}

function isClassListCall(node: ts.CallExpression): boolean {
  return (
    ts.isPropertyAccessExpression(node.expression) &&
    ts.isPropertyAccessExpression(node.expression.expression) &&
    node.expression.expression.name.text === "classList"
  );
}

const COMPARISONS = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
]);

type Position = "class" | "string" | "query";

export function scanSource(fileName: string, text: string): SourceScan {
  const source = ts.createSourceFile(
    fileName,
    text,
    ts.ScriptTarget.Latest,
    true,
    /x$/.test(fileName) ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  );
  const scan: SourceScan = {
    mentions: [],
    imports: [],
    forwardingGroups: new Set(),
    passedTo: [],
    declares: new Set(),
  };
  const constants = new Map<string, string>();
  for (const statement of source.statements) {
    if (ts.isVariableStatement(statement)) {
      for (const { name, initializer } of statement.declarationList
        .declarations) {
        if (!ts.isIdentifier(name)) continue;
        scan.declares.add(name.text);
        if (initializer && ts.isStringLiteralLike(initializer)) {
          constants.set(name.text, initializer.text);
        }
      }
    } else if (ts.isFunctionDeclaration(statement) && statement.name) {
      scan.declares.add(statement.name.text);
    }
  }

  let lastGroup = 0;
  const addStrings = (
    node: ts.Node,
    strings: string[],
    position: Position,
    group: number
  ) => {
    const line =
      source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
    const seen = new Set<string>();
    for (const value of strings) {
      const found =
        position === "query"
          ? // A selector, or the bare name `classList.contains` takes.
            value.includes(".")
            ? Array.from(value.matchAll(/\.([\w-]+)/g), (m) => m[1]!)
            : value.split(/\s+/)
          : value.split(/\s+/);
      for (const token of found) {
        if (!/[a-z]/i.test(token) || seen.has(token)) continue;
        seen.add(token);
        const kind =
          position === "class" && token.includes(HOLE) ? "dynamic" : position;
        scan.mentions.push({ token, kind, line, group });
      }
      if (position === "string" && value.includes("class=")) {
        for (const token of classAttributesIn(value)) {
          scan.mentions.push({ token, kind: "class", line, group });
        }
      }
    }
  };

  /** Where a child of `node` sits, given where `node` does. */
  const positionInside = (node: ts.Node, current: Position): Position => {
    if (ts.isJsxAttribute(node)) {
      return CLASS_NAME_RE.test(node.name.getText(source)) ? "class" : "string";
    }
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      return "string";
    }
    if (ts.isCallExpression(node)) {
      const name = calleeName(node);
      if (isClassListCall(node)) {
        return CLASS_LIST_WRITERS.has(name) ? "class" : "query";
      }
      if (QUERY_METHODS.has(name) && current !== "class") return "query";
      // `classes.push("sb-open")` as well as `joinClassNames("sb-open")`.
      return CLASS_NAME_RE.test(node.expression.getText(source).slice(0, 80))
        ? "class"
        : current;
    }
    if (
      (ts.isVariableDeclaration(node) ||
        ts.isPropertyAssignment(node) ||
        ts.isFunctionDeclaration(node) ||
        ts.isEnumDeclaration(node)) &&
      node.name &&
      CLASS_NAME_RE.test(node.name.getText(source))
    ) {
      return "class";
    }
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      /\.className$/.test(node.left.getText(source))
    ) {
      return "class";
    }
    return current;
  };

  const visit = (node: ts.Node, position: Position, group: number) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const typeOnly = ts.isImportDeclaration(node)
        ? node.importClause?.phaseModifier === ts.SyntaxKind.TypeKeyword
        : node.isTypeOnly;
      if (
        !typeOnly &&
        node.moduleSpecifier &&
        ts.isStringLiteral(node.moduleSpecifier)
      ) {
        scan.imports.push({
          specifier: node.moduleSpecifier.text,
          dynamic: false,
        });
      }
      return;
    }
    if (ts.isTypeNode(node)) return;
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword
    ) {
      const specifier = node.arguments[0];
      if (specifier && ts.isStringLiteralLike(specifier)) {
        scan.imports.push({ specifier: specifier.text, dynamic: true });
      }
      return;
    }

    const inner = positionInside(node, position);
    let innerGroup = group;
    // Each className attribute, class-named variable, or call is one element's
    // worth of classes; anything nested inside belongs to the same one.
    if (inner !== position || ts.isJsxAttribute(node)) innerGroup = ++lastGroup;
    if (ts.isJsxAttribute(node) && inner === "class") {
      const tag = node.parent.parent.tagName.getText(source).split(".").at(-1)!;
      if (/^[A-Z]/.test(tag)) {
        scan.passedTo.push({ group: innerGroup, component: tag });
      }
    }
    if (
      inner === "class" &&
      ts.isIdentifier(node) &&
      node.text === "className" &&
      !ts.isJsxAttribute(node.parent)
    ) {
      scan.forwardingGroups.add(innerGroup);
    }

    if (ts.isStringLiteralLike(node)) {
      addStrings(node, [node.text], position, group);
      return;
    }
    if (ts.isIdentifier(node) && inner === "class") {
      const value = constants.get(node.text);
      if (value !== undefined) addStrings(node, [value], inner, innerGroup);
      return;
    }
    if (
      ts.isTemplateExpression(node) ||
      (ts.isBinaryExpression(node) &&
        node.operatorToken.kind === ts.SyntaxKind.PlusToken)
    ) {
      addStrings(node, possibleStrings(node, constants), inner, innerGroup);
      // The computed parts can hold whole class strings of their own.
      if (ts.isTemplateExpression(node)) {
        for (const span of node.templateSpans) {
          visit(span.expression, inner, innerGroup);
        }
        return;
      }
    }
    // `mode === "open" ? "sb-a" : "sb-b"`: "open" is compared, not applied.
    if (inner === "class" && ts.isConditionalExpression(node)) {
      visit(node.condition, "string", 0);
      visit(node.whenTrue, inner, innerGroup);
      visit(node.whenFalse, inner, innerGroup);
      return;
    }
    if (inner === "class" && ts.isBinaryExpression(node)) {
      if (COMPARISONS.has(node.operatorToken.kind)) {
        visit(node.left, "string", 0);
        visit(node.right, "string", 0);
        return;
      }
      if (node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
        visit(node.left, "string", 0);
        visit(node.right, inner, innerGroup);
        return;
      }
    }
    ts.forEachChild(node, (child) => visit(child, inner, innerGroup));
  };
  visit(source, "string", 0);
  return scan;
}

function classAttributesIn(html: string): string[] {
  return Array.from(
    html.matchAll(/\bclass=(?:"([^"]*)"|'([^']*)')/g),
    (match) => (match[1] ?? match[2] ?? "").split(/\s+/)
  )
    .flat()
    .filter((token) => /[a-z]/i.test(token));
}

/** The classes an HTML page sets, in its markup and its inline scripts. */
export function scanHtml(text: string): ClassMention[] {
  const mentions: ClassMention[] = text.split("\n").flatMap((line, index) =>
    classAttributesIn(line).map((token) => ({
      token,
      kind: "class" as const,
      line: index + 1,
      group: index,
    }))
  );
  const scripts = text.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi);
  for (const { 0: tag, 1: attributes, 2: body, index } of scripts) {
    if (!body || /\btype=["'][^"']*json/i.test(attributes ?? "")) continue;
    const bodyStart = index + tag.indexOf(">") + 1;
    const linesBefore = text.slice(0, bodyStart).split("\n").length - 1;
    for (const mention of scanSource("inline.js", body).mentions) {
      mentions.push({
        ...mention,
        line: mention.line + linesBefore,
        // Keeps these groups apart from the markup's and other scripts'.
        group: mention.group + index * 1000 + text.length,
      });
    }
  }
  return mentions;
}

/**
 * A regular expression for a computed class name, or `null` when so little of
 * it is fixed that it would match unrelated classes: `sb-${id}` fits nearly
 * every class in the app. Outside a class position the name also has to start
 * with fixed text, or an element id like `${id}-title` would count as a use of
 * every `...-title` class.
 */
export function dynamicClassPattern(
  token: string,
  kind: UsageKind
): RegExp | null {
  const fixed = token.split(HOLE);
  if (kind !== "class" && kind !== "dynamic" && !fixed[0]) return null;
  const specific = fixed.some((part, index) => {
    const own = index === 0 ? part.replace(/^sb-/, "") : part;
    return own.replace(/[^a-z]/gi, "").length >= 3 && part.includes("-");
  });
  if (!specific) return null;
  const source = fixed
    .map((part, index) => {
      const literal = part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (index === fixed.length - 1) return literal;
      // `sb-size-${size}` always adds something. `sb-row${extra}` may add
      // nothing, or a space and another class, so "sb-row" itself fits too.
      return `${literal}[\\w-]${part === "" || part.endsWith("-") ? "+" : "*"}`;
    })
    .join("");
  return new RegExp(`^${source}$`);
}
