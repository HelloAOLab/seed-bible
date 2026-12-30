import type {
  Declaration,
  SelectorInfo,
  SheetItem,
  StyleRule,
} from "./stylesheet";

/**
 * Properties that set or reset each other, by the name they're filed under.
 * `whole` families hold properties that can all overlap (`border-top` and
 * `border-color` share the top color). In the rest only the shorthand, named
 * like the family, touches the others.
 */
const WHOLE_FAMILIES: [RegExp, string][] = [
  [/^border-.*radius$/, "border-radius"],
  [/^border-(collapse|spacing)$/, "border-table"],
  [/^border(-|$)/, "border"],
  [/^margin(-|$)/, "margin"],
  [/^padding(-|$)/, "padding"],
  [/^scroll-margin(-|$)/, "scroll-margin"],
  [/^scroll-padding(-|$)/, "scroll-padding"],
  [/^(inset(-.*)?|top|right|bottom|left)$/, "inset"],
  [/^(grid-)?((row|column)-)?gap$/, "gap"],
  [/^grid-(area|row|column)(-|$)/, "grid-area"],
  [/^(width|inline-size|height|block-size)$/, "size"],
  [/^min-(width|inline-size|height|block-size)$/, "min-size"],
  [/^max-(width|inline-size|height|block-size)$/, "max-size"],
  [/^(place|align|justify)-items$/, "items"],
  [/^(place|align|justify)-self$/, "self"],
  [/^(place|align|justify)-content$/, "content-alignment"],
];
const SHORTHAND_FAMILIES: [RegExp, string][] = [
  [/^flex-(direction|wrap|flow)$/, "flex-flow"],
  [/^line-height$/, "font"],
  [/^grid-(template|auto)(-|$)/, "grid"],
  [
    /^(background|font|flex|transition|animation|outline|overflow|mask|columns|list-style|text-decoration|overscroll-behavior|container|text-emphasis|white-space)(-|$)/,
    "",
  ],
];

const unprefixed = (prop: string) => prop.replace(/^-(webkit|moz|ms|o)-/, "");

const families = new Map<string, string>();

/** Properties sharing a family may overlap; ones that don't never do. */
function propertyFamily(prop: string): string {
  let family = families.get(prop);
  if (family === undefined) {
    families.set(prop, (family = findFamily(prop)));
  }
  return family;
}

function findFamily(prop: string): string {
  if (prop.startsWith("--")) return prop;
  const name = unprefixed(prop);
  for (const [pattern, family] of WHOLE_FAMILIES) {
    if (pattern.test(name)) return family;
  }
  for (const [pattern, family] of SHORTHAND_FAMILIES) {
    const match = pattern.exec(name);
    if (match) return family || match[1]!;
  }
  return name;
}

const WHOLE = new Set(WHOLE_FAMILIES.map(([, family]) => family));

// `width` and `height` are filed together only for the logical names that can
// mean either; plain width and height never affect each other.
const PHYSICAL_AXIS = /^(?:min-|max-)?(width|height)$/;
const ALIGNMENT_AXIS = /^(align|justify)-/;

/** Whether the order of `a` and `b` can change what an element looks like. */
export function propertiesOverlap(a: string, b: string): boolean {
  if (a === b) return true;
  if (a === "all" || b === "all") {
    return !a.startsWith("--") && !b.startsWith("--");
  }
  const family = propertyFamily(a);
  if (family !== propertyFamily(b)) return false;
  const [left, right] = [unprefixed(a), unprefixed(b)];
  if (left === right) return true;
  for (const axis of [PHYSICAL_AXIS, ALIGNMENT_AXIS]) {
    const [first, second] = [axis.exec(left)?.[1], axis.exec(right)?.[1]];
    if (first && second) return first === second;
  }
  return WHOLE.has(family) || left === family || right === family;
}

export function hasInternalOverlap(declarations: readonly Declaration[]) {
  return declarations.some((a, i) =>
    declarations.slice(i + 1).some((b) => propertiesOverlap(a.prop, b.prop))
  );
}

/**
 * One key for every way of writing the same declarations. Order is ignored
 * unless it matters (`margin: 0` before or after `margin-top: 1rem`).
 */
export function declarationsKey(declarations: readonly Declaration[]): string {
  const keys = declarations.map((d) => d.key);
  if (!hasInternalOverlap(declarations)) keys.sort();
  return keys.join(";");
}

/**
 * Selectors that some browsers don't know. One of them in a comma-separated
 * list makes such a browser drop the whole rule, so they can't be combined.
 */
const FRAGILE_SELECTOR =
  /:-(webkit|moz|ms|o)-|:has\(|::(highlight|details-content|view-transition|picker|scroll-)|:(popover-open|open|user-valid|user-invalid)\b/;

export const canShareSelectorList = (rule: StyleRule) =>
  !rule.selectors.some((selector) => FRAGILE_SELECTOR.test(selector.text));

type Companions = ReadonlyMap<string, ReadonlySet<string>>;

function canMatchSameElement(
  a: SelectorInfo,
  b: SelectorInfo,
  companions: Companions
): boolean {
  if (a.subject.pseudoElement !== b.subject.pseudoElement) return false;
  const [typeA, typeB] = [a.subject.type, b.subject.type];
  if (typeA && typeB && typeA !== "*" && typeB !== "*" && typeA !== typeB) {
    return false;
  }
  // With no class on one side there's nothing to rule a match out by.
  if (!a.subject.classes.length || !b.subject.classes.length) return true;
  return a.subject.classes.some((nameA) =>
    b.subject.classes.some(
      (nameB) => nameA === nameB || companions.get(nameA)?.has(nameB)
    )
  );
}

/**
 * A rule between `from` and `to` whose place relative to `rule` decides which
 * one wins, or `null` if none was found: the rule would sit on the other side
 * of it after moving. It sets an overlapping property with equal specificity
 * and the code can put both on one element.
 *
 * "None found" isn't proof. Classes added outside this repo, or combined in a
 * way the scan can't follow, aren't known here.
 */
export function findOrderConflict(
  items: readonly SheetItem[],
  rule: StyleRule,
  moved: readonly Declaration[],
  from: number,
  to: number,
  companions: Companions
): StyleRule | null {
  for (let i = Math.min(from, to); i <= Math.max(from, to); i++) {
    const other = items[i]!;
    if (other.type !== "rule" || other === rule) continue;
    const overlaps = other.declarations.some((theirs) =>
      moved.some(
        (ours) =>
          theirs.key !== ours.key &&
          theirs.important === ours.important &&
          propertiesOverlap(theirs.prop, ours.prop)
      )
    );
    if (!overlaps) continue;
    const clash = other.selectors.some((a) =>
      rule.selectors.some(
        (b) =>
          a.specificity.every((n, index) => n === b.specificity[index]) &&
          canMatchSameElement(a, b, companions)
      )
    );
    if (clash) return other;
  }
  return null;
}
