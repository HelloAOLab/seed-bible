import postcss, {
  type AtRule,
  type ChildNode,
  type Container,
  type Rule,
} from "postcss";
import selectorParser from "postcss-selector-parser";
import { transform } from "esbuild";
import { promisify } from "node:util";
import { gzip } from "node:zlib";

/** Where something is written: a repo-relative path and a 1-based line. */
export interface SourceRef {
  file: string;
  line: number;
}

export interface Declaration {
  prop: string;
  value: string;
  important: boolean;
  /** `prop:value`, normalized, so equal declarations have equal keys. */
  key: string;
}

/** What the last part of a selector says about the element it styles. */
export interface SelectorSubject {
  classes: string[];
  type: string | null;
  pseudoElement: string | null;
}

export interface SelectorInfo {
  text: string;
  specificity: [number, number, number];
  subject: SelectorSubject;
  /** Every class anywhere in the selector. */
  classes: string[];
  /**
   * Classes that must exist for the selector to match anything: the ones
   * outside `:not()`, `:is()` and the like.
   */
  requiredClasses: string[];
}

/** One style rule, with CSS nesting already flattened as the build does. */
export interface StyleRule {
  type: "rule";
  /** The at-rules around it, outermost first: `["@media (hover:hover)"]`. */
  context: string[];
  selectors: SelectorInfo[];
  declarations: Declaration[];
  /** Usually one place; several once equal rules have been combined. */
  sources: SourceRef[];
}

/** CSS that isn't a style rule (`@keyframes`, `@font-face`, `@property`). */
export interface RawCss {
  type: "raw";
  context: string[];
  css: string;
  sources: SourceRef[];
}

export type SheetItem = StyleRule | RawCss;

export interface Keyframes extends SourceRef {
  name: string;
  body: string;
  /** Properties the animation changes. */
  props: string[];
}

/** One `@media`/`@container`/`@supports` block as written. */
export interface ConditionBlock extends SourceRef {
  /** The block's whole normalized context, itself included. */
  context: string[];
}

export interface ParsedStylesheet {
  file: string;
  items: SheetItem[];
  keyframes: Keyframes[];
  blocks: ConditionBlock[];
}

/** At-rules whose content is rules that should be compared like any other. */
const CONDITIONAL_AT_RULES = new Set([
  "media",
  "container",
  "supports",
  "layer",
  "starting-style",
]);

function normalizeValue(value: string): string {
  // Spaces inside a quoted string are part of what it says.
  if (/["']/.test(value)) return value.trim();
  return value
    .replace(/\s+/g, " ")
    .replace(/\s*,\s*/g, ",")
    .replace(/\(\s+/g, "(")
    .replace(/\s+\)/g, ")")
    .replace(/(^|[\s,(-])0+(\.\d)/g, "$1$2")
    .replace(/#[0-9a-f]{3,8}\b/gi, (hex) => hex.toLowerCase())
    .trim();
}

export function normalizeCondition(name: string, params: string): string {
  const normalized = params
    .replace(/\s+/g, " ")
    .replace(/\s*:\s*/g, ":")
    .replace(/\s*([<>]=?)\s*/g, "$1")
    .replace(/\(\s+/g, "(")
    .replace(/\s+\)/g, ")")
    .trim()
    .toLowerCase();
  return `@${name.toLowerCase()} ${normalized}`.trim();
}

function toDeclaration(
  prop: string,
  value: string,
  important: boolean
): Declaration {
  // Custom property names are case-sensitive; ordinary ones aren't.
  const name = prop.startsWith("--") ? prop : prop.toLowerCase();
  const normalized = normalizeValue(value);
  return {
    prop: name,
    value: normalized,
    important,
    key: `${name}:${normalized}${important ? "!important" : ""}`,
  };
}

type Specificity = [number, number, number];

function compareSpecificity(a: Specificity, b: Specificity): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

const PSEUDO_CLASSES_TAKING_SELECTORS = new Set([
  ":is",
  ":not",
  ":has",
  ":where",
  ":matches",
  ":host",
  ":nth-child",
  ":nth-last-child",
]);

const LEGACY_PSEUDO_ELEMENTS = new Set([
  ":before",
  ":after",
  ":first-line",
  ":first-letter",
]);

function isPseudoElement(node: selectorParser.Pseudo): boolean {
  return node.value.startsWith("::") || LEGACY_PSEUDO_ELEMENTS.has(node.value);
}

function specificityOf(selector: selectorParser.Selector): Specificity {
  const total: Specificity = [0, 0, 0];
  for (const node of selector.nodes) {
    if (node.type === "id") total[0]++;
    else if (node.type === "class" || node.type === "attribute") total[1]++;
    else if (node.type === "tag") total[2]++;
    else if (node.type === "pseudo") {
      if (isPseudoElement(node)) {
        total[2]++;
        continue;
      }
      const name = node.value.toLowerCase();
      if (name === ":where") continue;
      const takesArgs =
        PSEUDO_CLASSES_TAKING_SELECTORS.has(name) && node.nodes.length > 0;
      const counts =
        !takesArgs || name.startsWith(":nth") || name === ":host" ? 1 : 0;
      total[1] += counts;
      if (takesArgs && !name.startsWith(":nth")) {
        const most = node.nodes
          .map(specificityOf)
          .sort(compareSpecificity)
          .at(-1);
        if (most) most.forEach((n, i) => (total[i as 0 | 1 | 2] += n));
      }
    }
  }
  return total;
}

function describeSelector(text: string): SelectorInfo {
  const selector = selectorParser().astSync(text).nodes[0]!;
  const classes = new Set<string>();
  selector.walkClasses((node) => void classes.add(node.value));

  const subject: SelectorSubject = {
    classes: [],
    type: null,
    pseudoElement: null,
  };
  const requiredClasses: string[] = [];
  for (const node of selector.nodes) {
    if (node.type === "combinator") {
      subject.classes = [];
      subject.type = null;
      subject.pseudoElement = null;
    } else if (node.type === "class") {
      subject.classes.push(node.value);
      requiredClasses.push(node.value);
    } else if (node.type === "tag") {
      subject.type = node.value.toLowerCase();
    } else if (node.type === "pseudo" && isPseudoElement(node)) {
      subject.pseudoElement = node.value.replace(/^:+/, "").toLowerCase();
    }
  }
  return {
    text,
    specificity: specificityOf(selector),
    subject,
    classes: [...classes],
    requiredClasses,
  };
}

/** Splits a rule's nested selectors out against its parent's, as `&` does. */
function resolveSelectors(rule: Rule, parents: string[] | null): string[] {
  const own = rule.selectors.map((s) => s.replace(/\s+/g, " ").trim());
  if (!parents) return own;
  return parents.flatMap((parent) =>
    own.map((child) =>
      child.includes("&") ? child.replaceAll("&", parent) : `${parent} ${child}`
    )
  );
}

export function parseStylesheet(file: string, css: string): ParsedStylesheet {
  const root = postcss.parse(css, { from: file });
  const sheet: ParsedStylesheet = {
    file,
    items: [],
    keyframes: [],
    blocks: [],
  };

  const refOf = (node: ChildNode): SourceRef => ({
    file,
    line: node.source?.start?.line ?? 1,
  });

  const addRule = (
    node: ChildNode,
    container: Container,
    selectors: string[],
    context: string[]
  ) => {
    const declarations = container.nodes!.flatMap((child) =>
      child.type === "decl"
        ? [toDeclaration(child.prop, child.value, child.important ?? false)]
        : []
    );
    if (declarations.length === 0) return;
    sheet.items.push({
      type: "rule",
      context,
      selectors: selectors.map(describeSelector),
      declarations,
      sources: [refOf(node)],
    });
  };

  const visitAtRule = (
    node: AtRule,
    parents: string[] | null,
    context: string[]
  ) => {
    const name = node.name.toLowerCase();
    if (CONDITIONAL_AT_RULES.has(name) && node.nodes) {
      const inner = [...context, normalizeCondition(name, node.params)];
      sheet.blocks.push({ ...refOf(node), context: inner });
      if (parents) addRule(node, node, parents, inner);
      visit(node, parents, inner);
      return;
    }
    if (name.endsWith("keyframes")) {
      const props = new Set<string>();
      const steps: string[] = [];
      node.walkRules((step) => {
        const declarations: string[] = [];
        step.walkDecls((decl) => {
          const { prop, key } = toDeclaration(
            decl.prop,
            decl.value,
            decl.important ?? false
          );
          props.add(prop);
          declarations.push(key);
        });
        steps.push(
          `${step.selector.replace(/\s+/g, "")}{${declarations.join(";")}}`
        );
      });
      sheet.keyframes.push({
        ...refOf(node),
        name: node.params.trim(),
        body: steps.join(""),
        props: [...props],
      });
    }
    sheet.items.push({
      type: "raw",
      context,
      css: node.toString(),
      sources: [refOf(node)],
    });
  };

  const visit = (
    container: Container,
    parents: string[] | null,
    context: string[]
  ) => {
    for (const node of container.nodes ?? []) {
      if (node.type === "rule") {
        const selectors = resolveSelectors(node, parents);
        addRule(node, node, selectors, context);
        visit(node, selectors, context);
      } else if (node.type === "atrule") {
        visitAtRule(node, parents, context);
      }
    }
  };
  visit(root, null, []);
  return sheet;
}

const printed = new WeakMap<SheetItem, string>();

function printItem(item: SheetItem): string {
  if (item.type === "raw") return item.css;
  let text = printed.get(item);
  if (text === undefined) {
    const selectors = item.selectors.map((s) => s.text).join(",");
    text = `${selectors}{${item.declarations.map((d) => d.key).join(";")}}`;
    printed.set(item, text);
  }
  return text;
}

/** Writes a sheet back out, sharing one at-rule block between neighbors. */
export function printSheet(items: readonly SheetItem[]): string {
  const out: string[] = [];
  let open: string[] = [];
  const setContext = (next: string[]) => {
    let shared = 0;
    while (shared < open.length && open[shared] === next[shared]) shared++;
    out.push("}".repeat(open.length - shared));
    for (const condition of next.slice(shared)) out.push(`${condition}{`);
    open = next;
  };
  for (const item of items) {
    setContext(item.context);
    out.push(printItem(item));
  }
  setContext([]);
  return out.join("");
}

export interface SheetSize {
  /** Minified bytes. */
  minified: number;
  /** Minified bytes after gzip: about what a visitor downloads. */
  gzip: number;
}

const gzipAsync = promisify(gzip);

const sizeOf = async (css: string): Promise<SheetSize> => ({
  minified: Buffer.byteLength(css),
  gzip: (await gzipAsync(css)).length,
});

/** The sheet's size as the build would ship it. */
export async function measureSheet(
  items: readonly SheetItem[]
): Promise<SheetSize> {
  const { code } = await transform(printSheet(items), {
    loader: "css",
    minify: true,
    logLevel: "silent",
  });
  return sizeOf(code);
}

/**
 * The size without running the minifier, many times faster. `printSheet`
 * leaves little to minify, so this is only a touch high, and the difference
 * between two versions of a sheet comes out nearly the same.
 */
export const estimateSheet = (items: readonly SheetItem[]) =>
  sizeOf(printSheet(items));
