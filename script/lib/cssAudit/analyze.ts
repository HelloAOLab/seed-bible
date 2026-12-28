import {
  canShareSelectorList,
  declarationsKey,
  findOrderConflict,
  propertiesOverlap,
} from "./cascade";
import type { Bundle, ClassEntry, LoadPhase, Project } from "./project";
import {
  estimateSheet,
  measureSheet,
  type Declaration,
  type SheetItem,
  type SheetSize,
  type SourceRef,
  type StyleRule,
} from "./stylesheet";

/** Fewest declarations rules must share to be worth a shared rule. */
const MIN_SHARED_DECLARATIONS = 3;
const MIN_LOOKALIKE_DECLARATIONS = 4;
/** Share of the properties two lookalikes set that have equal values. */
const MIN_LOOKALIKE_OVERLAP = 0.6;
/** Breakpoints this close are probably meant to be the same. */
const NEAR_BREAKPOINT_PX = 2;
const ROOT_FONT_PX = 16;

export interface RuleRef extends SourceRef {
  selector: string;
  bundle: string;
}

/** Bytes saved; negative when a change makes the file bigger. */
export type Saving = SheetSize;

export interface RuleGroup {
  declarations: string[];
  context: string[];
  rules: RuleRef[];
  /** Bytes of these declarations beyond the first copy, before gzip. */
  repeatedBytes: number;
  /** Effect of writing them once, as one `.a, .b { }` rule. */
  asSelectorList: Saving;
  /**
   * Effect on the CSS of moving them to one shared class. The class
   * then has to be added to the markup, which costs bytes not counted here.
   */
  asSharedClass: Saving;
  /**
   * Why combining them could change how something looks: a rule in between
   * that sets the same thing. Empty when none was found.
   */
  conflicts: { rule: RuleRef; with: RuleRef }[];
  /** An existing rule with exactly these declarations. */
  existing: RuleRef | null;
}

export interface Lookalike {
  a: RuleRef;
  b: RuleRef;
  shared: string[];
  /** Properties both set, to different values. */
  different: { prop: string; a: string; b: string }[];
  onlyA: string[];
  onlyB: string[];
}

export interface ConditionGroup {
  condition: string;
  blocks: (SourceRef & { bundle: string })[];
  files: number;
  /** Blocks that repeat an earlier one in the same file. */
  repeatedInFile: number;
}

/** Two width conditions that probably mean to split the screen at one place. */
export interface BreakpointIssue {
  a: string;
  b: string;
  /**
   * - `units`: the same size written two ways (`30rem` and `480px`).
   * - `near`: the same kind of limit, a pixel or two apart.
   * - `both-apply`: `max-width: 768px` and `min-width: 768px` are both true at
   *   exactly 768px.
   */
  kind: "units" | "near" | "both-apply";
}

export interface MediaReport {
  conditions: ConditionGroup[];
  /** Files that open the same condition more than once. */
  files: {
    file: string;
    condition: string;
    lines: number[];
    saving: Saving;
    conflicts: { rule: RuleRef; with: RuleRef }[];
  }[];
  breakpoints: BreakpointIssue[];
  /** Merging every repeated block, within each file and within each bundle. */
  mergedPerFile: Saving;
  mergedPerBundle: Saving;
}

export interface PropertyEntry {
  prop: string;
  count: number;
  files: number;
  bytes: number;
  /** Most common first. */
  values: { value: string; count: number; sources: SourceRef[] }[];
}

export interface KeyframesIssue {
  names: string[];
  /** `clash`: one name, different animations, so the last to load wins. */
  kind: "duplicate" | "clash";
  sources: (SourceRef & { name: string })[];
}

export interface RuntimeHint extends SourceRef {
  kind: "layout-animation" | "transition-all" | "has-selector";
  detail: string;
}

export interface FileEntry {
  file: string;
  bundle: string;
  phase: LoadPhase;
  size: SheetSize;
  rules: number;
  declarations: number;
}

export interface BundleEntry {
  id: string;
  phase: LoadPhase;
  files: number;
  size: SheetSize;
}

export interface UnusedReport {
  classes: ClassEntry[];
  /** Rules that can't match because they need an unused class. */
  rules: RuleRef[];
  saving: Saving;
}

export interface CombinedChange {
  change: string;
  groups: number;
  saving: Saving;
}

export interface Audit {
  bundles: BundleEntry[];
  files: FileEntry[];
  classes: ClassEntry[];
  /** Classes styled from more than one stylesheet. */
  scattered: ClassEntry[];
  properties: PropertyEntry[];
  duplicates: RuleGroup[];
  shared: RuleGroup[];
  lookalikes: Lookalike[];
  media: MediaReport;
  keyframes: KeyframesIssue[];
  runtime: RuntimeHint[];
  unused: UnusedReport;
  /** What each kind of change saves when made everywhere at once. */
  combined: CombinedChange[];
}

interface WorkingBundle extends Bundle {
  items: SheetItem[];
  size: SheetSize;
  estimatedSize: SheetSize;
}

const bytesOf = (declarations: readonly Declaration[]) =>
  // One separator (`;`) each.
  declarations.reduce((sum, d) => sum + Buffer.byteLength(d.key) + 1, 0);

const subtract = (before: SheetSize, after: SheetSize): Saving => ({
  minified: before.minified - after.minified,
  gzip: before.gzip - after.gzip,
});

const add = (a: Saving, b: Saving): Saving => ({
  minified: a.minified + b.minified,
  gzip: a.gzip + b.gzip,
});

const NOTHING: Saving = { minified: 0, gzip: 0 };

const refTo = (rule: StyleRule, bundle: string): RuleRef => ({
  ...rule.sources[0]!,
  selector: rule.selectors.map((s) => s.text).join(", "),
  bundle,
});

/** A rule, and where it sits in the stylesheet it ships in. */
interface Placed {
  rule: StyleRule;
  bundle: WorkingBundle;
  index: number;
  id: number;
}

interface Grouping {
  declarations: Declaration[];
  members: Placed[];
}

function placedRules(bundles: readonly WorkingBundle[]): Placed[] {
  const out: Placed[] = [];
  for (const bundle of bundles) {
    bundle.items.forEach((rule, index) => {
      if (rule.type === "rule") {
        out.push({ rule, bundle, index, id: out.length });
      }
    });
  }
  return out;
}

const byBundle = (members: readonly Placed[]) =>
  [...Map.groupBy(members, (member) => member.bundle)].filter(
    ([, inBundle]) => inBundle.length > 1
  );

type SharingMethod = "asSelectorList" | "asSharedClass";

/**
 * Writes shared declarations once, where the first member was, and takes them
 * out of every member. Members only combine within a stylesheet, since the
 * copies in another one may not be loaded.
 */
function applyGroupings(
  bundle: WorkingBundle,
  groupings: readonly Grouping[],
  method: SharingMethod
): SheetItem[] {
  const removed = new Map<number, Set<string>>();
  const inserted = new Map<number, StyleRule[]>();
  for (const [number, { declarations, members }] of groupings.entries()) {
    const own = members.filter((member) => member.bundle === bundle);
    if (own.length < 2) continue;
    const first = own.reduce((a, b) => (a.index < b.index ? a : b));
    const selectors = new Map(
      own.flatMap(({ rule }) => rule.selectors.map((s) => [s.text, s]))
    );
    const sharedClass = {
      ...first.rule.selectors[0]!,
      text: `.sb-shared-${number}`,
    };
    inserted.set(first.index, [
      ...(inserted.get(first.index) ?? []),
      {
        type: "rule",
        context: first.rule.context,
        selectors:
          method === "asSharedClass" ? [sharedClass] : [...selectors.values()],
        declarations,
        sources: own.flatMap(({ rule }) => rule.sources),
      },
    ]);
    for (const { index } of own) {
      const keys = removed.get(index) ?? new Set();
      declarations.forEach((d) => keys.add(d.key));
      removed.set(index, keys);
    }
  }
  return bundle.items.flatMap((item, index) => {
    const taken = removed.get(index);
    const before: SheetItem[] = inserted.get(index) ?? [];
    if (!taken || item.type !== "rule") return [...before, item];
    const rest = item.declarations.filter((d) => !taken.has(d.key));
    return rest.length > 0
      ? [...before, { ...item, declarations: rest }]
      : before;
  });
}

const sum = (savings: readonly Saving[]) => savings.reduce(add, NOTHING);

async function savingIn(
  bundle: WorkingBundle,
  after: readonly SheetItem[]
): Promise<Saving> {
  return subtract(bundle.size, await measureSheet(after));
}

async function estimateGrouping(
  grouping: Grouping,
  method: SharingMethod
): Promise<Saving> {
  const savings: Saving[] = [];
  for (const [bundle] of byBundle(grouping.members)) {
    const after = applyGroupings(bundle, [grouping], method);
    savings.push(subtract(bundle.estimatedSize, await estimateSheet(after)));
  }
  return sum(savings);
}

async function measureGroupings(
  groupings: readonly Grouping[],
  method: SharingMethod
): Promise<Saving> {
  const bundles = new Set(
    groupings.flatMap((g) => byBundle(g.members).map(([bundle]) => bundle))
  );
  return sum(
    await Promise.all(
      [...bundles].map((bundle) =>
        savingIn(bundle, applyGroupings(bundle, groupings, method))
      )
    )
  );
}

async function describeGrouping(
  grouping: Grouping,
  companions: Project["companions"]
): Promise<RuleGroup> {
  const { declarations, members } = grouping;
  const conflicts = byBundle(members).flatMap(([bundle, own]) => {
    const first = own.reduce((a, b) => (a.index < b.index ? a : b));
    return own.flatMap(({ rule, index }) => {
      if (index === first.index) return [];
      const other = findOrderConflict(
        bundle.items,
        rule,
        declarations,
        first.index,
        index,
        companions
      );
      return other
        ? [{ rule: refTo(rule, bundle.id), with: refTo(other, bundle.id) }]
        : [];
    });
  });
  const exact = members.filter(
    ({ rule }) => rule.declarations.length === declarations.length
  );
  // A lone class can be reused as it is, unlike `.menu > li`.
  const home =
    exact.find(({ rule }) =>
      rule.selectors.every((s) => /^\.[\w-]+$/.test(s.text))
    ) ?? exact[0];
  return {
    declarations: declarations.map((d) => d.key),
    context: members[0]!.rule.context,
    rules: members.map(({ rule, bundle }) => refTo(rule, bundle.id)),
    repeatedBytes: (members.length - 1) * bytesOf(declarations),
    asSelectorList: await estimateGrouping(grouping, "asSelectorList"),
    asSharedClass: await estimateGrouping(grouping, "asSharedClass"),
    conflicts,
    existing: home ? refTo(home.rule, home.bundle.id) : null,
  };
}

/** Rules with the same declarations under the same conditions. */
function findDuplicates(placed: readonly Placed[]): Grouping[] {
  const groups = Map.groupBy(
    placed.filter(({ rule }) => canShareSelectorList(rule)),
    ({ rule }) =>
      `${rule.context.join(" ")}|${declarationsKey(rule.declarations)}`
  );
  return [...groups.values()]
    .filter((members) => members.length > 1)
    .map((members) => ({
      declarations: members[0]!.rule.declarations,
      members,
    }));
}

/**
 * Declarations of `rule` that could be written in an earlier, shared rule. A
 * property set twice is a fallback for older browsers and has to stay whole.
 */
function movableDeclarations(rule: StyleRule): Declaration[] {
  return rule.declarations.filter(
    (d) => rule.declarations.filter((other) => other.prop === d.prop).length < 2
  );
}

/**
 * Whether pulling `keys` out in front of `rule` keeps its meaning: nothing left
 * behind that used to come first may now override them.
 */
function canPullOut(rule: StyleRule, keys: ReadonlySet<string>): boolean {
  return rule.declarations.every(
    (moved, index) =>
      !keys.has(moved.key) ||
      rule.declarations
        .slice(0, index)
        .every(
          (earlier) =>
            keys.has(earlier.key) ||
            !propertiesOverlap(earlier.prop, moved.prop)
        )
  );
}

/** Pairs of rules in the same context, with the declarations they share. */
function* overlappingPairs(
  placed: readonly Placed[],
  minimum: number
): Generator<[Placed, Placed, Declaration[]]> {
  const holders = new Map<string, number[]>();
  const movable = placed.map(({ rule }) => movableDeclarations(rule));
  const keyIn = (rule: StyleRule, d: Declaration) =>
    `${rule.context.join(" ")}|${d.key}`;
  for (let i = 0; i < placed.length; i++) {
    const { rule } = placed[i]!;
    const counts = new Map<number, number>();
    for (const declaration of movable[i]!) {
      const key = keyIn(rule, declaration);
      const others = holders.get(key);
      if (!others) {
        holders.set(key, [i]);
        continue;
      }
      for (const j of others) counts.set(j, (counts.get(j) ?? 0) + 1);
      others.push(i);
    }
    for (const [j, count] of counts) {
      if (count < minimum) continue;
      const theirs = new Set(movable[j]!.map((d) => d.key));
      yield [
        placed[j]!,
        placed[i]!,
        movable[i]!.filter((d) => theirs.has(d.key)),
      ];
    }
  }
}

/**
 * Sets of declarations many rules have in common, best first. Each is what
 * some pair of rules shares, widened to every rule that has all of it. Picking
 * one takes its declarations out of its rules before looking for the next, so
 * no byte is counted twice.
 */
function findShared(placed: readonly Placed[]): Grouping[] {
  const usable = placed.filter(({ rule }) => canShareSelectorList(rule));
  const contextOf = ({ rule }: Placed) => rule.context.join(" ");
  const candidates = new Map<
    string,
    { context: string; declarations: Declaration[] }
  >();
  for (const [a, , shared] of overlappingPairs(
    usable,
    MIN_SHARED_DECLARATIONS
  )) {
    const context = contextOf(a);
    const id = `${context}|${shared
      .map((d) => d.key)
      .sort()
      .join(";")}`;
    if (!candidates.has(id)) {
      candidates.set(id, { context, declarations: shared });
    }
  }

  const available = new Map<number, Set<string>>();
  const holders = new Map<string, Placed[]>();
  for (const member of usable) {
    const keys = movableDeclarations(member.rule).map((d) => d.key);
    available.set(member.id, new Set(keys));
    for (const key of keys) {
      const id = `${contextOf(member)}|${key}`;
      const list = holders.get(id);
      if (list) list.push(member);
      else holders.set(id, [member]);
    }
  }
  const membersOf = (context: string, declarations: Declaration[]) => {
    const keys = new Set(declarations.map((d) => d.key));
    const rarest = declarations
      .map((d) => holders.get(`${context}|${d.key}`) ?? [])
      .reduce((a, b) => (a.length <= b.length ? a : b));
    return rarest.filter((member) => {
      const left = available.get(member.id)!;
      return (
        declarations.every((d) => left.has(d.key)) &&
        canPullOut(member.rule, keys)
      );
    });
  };

  const queue = [...candidates.values()]
    .map(({ context, declarations }) => {
      const members = membersOf(context, declarations);
      return {
        context,
        declarations,
        score: (members.length - 1) * bytesOf(declarations),
      };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => a.score - b.score);

  const found: Grouping[] = [];
  while (queue.length > 0) {
    const best = queue.pop()!;
    const members = membersOf(best.context, best.declarations);
    if (members.length < 2) continue;
    const score = (members.length - 1) * bytesOf(best.declarations);
    if (score < best.score) {
      // Earlier picks took some of its rules. Scores only ever fall, so put
      // it back in its new place and look again.
      let [low, high] = [0, queue.length];
      while (low < high) {
        const middle = (low + high) >> 1;
        if (queue[middle]!.score < score) low = middle + 1;
        else high = middle;
      }
      queue.splice(low, 0, { ...best, score });
      continue;
    }
    for (const member of members) {
      const left = available.get(member.id)!;
      best.declarations.forEach((d) => left.delete(d.key));
    }
    found.push({ declarations: best.declarations, members });
  }
  return found;
}

/** Pairs of rules that are nearly the same, so probably meant to match. */
function findLookalikes(placed: readonly Placed[]): Lookalike[] {
  const pairs: { score: number; a: Placed; b: Placed; shared: string[] }[] = [];
  for (const [a, b, shared] of overlappingPairs(
    placed,
    MIN_LOOKALIKE_DECLARATIONS
  )) {
    // By property, so one that only changed value counts as one difference.
    const union = new Set(
      [...a.rule.declarations, ...b.rule.declarations].map((d) => d.prop)
    ).size;
    const overlap = shared.length / union;
    if (overlap < MIN_LOOKALIKE_OVERLAP || shared.length === union) continue;
    pairs.push({
      score: bytesOf(shared) * overlap,
      a,
      b,
      shared: shared.map((d) => d.key),
    });
  }
  pairs.sort((x, y) => y.score - x.score);

  const taken = new Set<number>();
  return pairs.flatMap(({ a, b, shared }) => {
    if (taken.has(a.id) || taken.has(b.id)) return [];
    taken.add(a.id).add(b.id);
    const common = new Set(shared);
    const rest = ({ rule }: Placed) =>
      rule.declarations.filter((d) => !common.has(d.key));
    const [restA, restB] = [rest(a), rest(b)];
    const inB = new Map(restB.map((d) => [d.prop, d]));
    const inA = new Set(restA.map((d) => d.prop));
    return [
      {
        a: refTo(a.rule, a.bundle.id),
        b: refTo(b.rule, b.bundle.id),
        shared,
        different: restA.flatMap((d) => {
          const other = inB.get(d.prop);
          return other ? [{ prop: d.prop, a: d.value, b: other.value }] : [];
        }),
        onlyA: restA.filter((d) => !inB.has(d.prop)).map((d) => d.key),
        onlyB: restB.filter((d) => !inA.has(d.prop)).map((d) => d.key),
      },
    ];
  });
}

const CONDITION_RE = /^@(media|container|supports) /;

/**
 * Moves rules with the same conditions together, to where the last of them is,
 * so each condition is written once. `scope` limits which may be combined.
 */
function mergeConditions(
  items: readonly SheetItem[],
  scope: (item: SheetItem) => string
): SheetItem[] {
  const last = new Map<string, number>();
  const groups = new Map<string, SheetItem[]>();
  const keyOf = (item: SheetItem) =>
    item.context.some((condition) => CONDITION_RE.test(condition))
      ? `${scope(item)}|${item.context.join(" ")}`
      : null;
  items.forEach((item, index) => {
    const key = keyOf(item);
    if (key === null) return;
    last.set(key, index);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  });
  return items.flatMap((item, index) => {
    const key = keyOf(item);
    if (key === null) return [item];
    return last.get(key) === index ? groups.get(key)! : [];
  });
}

const fileOf = (item: SheetItem) => item.sources[0]!.file;

function toPx(value: string): number | null {
  const match = /^([\d.]+)(px|r?em)$/.exec(value);
  if (!match) return null;
  return Number(match[1]) * (match[2] === "px" ? 1 : ROOT_FONT_PX);
}

function findBreakpointIssues(conditions: Iterable<string>): BreakpointIssue[] {
  const limits = new Map<
    string,
    { text: string; value: string; max: boolean; px: number }
  >();
  for (const condition of conditions) {
    if (!condition.startsWith("@media")) continue;
    for (const [text, prefix, operator, value] of condition.matchAll(
      /(min-|max-)?width(:|[<>]=?)([\d.]+(?:px|r?em))/g
    )) {
      const px = toPx(value!);
      if (px === null || (!prefix && operator === ":")) continue;
      const max = prefix ? prefix === "max-" : operator!.startsWith("<");
      limits.set(text, { text, value: value!, max, px });
    }
  }
  const sorted = [...limits.values()].sort((a, b) => a.px - b.px);
  return sorted.flatMap((a, index) =>
    sorted.slice(index + 1).flatMap((b): BreakpointIssue[] => {
      const issue = (kind: BreakpointIssue["kind"]) => [
        { a: a.text, b: b.text, kind },
      ];
      if (a.px === b.px) {
        if (a.max !== b.max) return issue("both-apply");
        return a.value === b.value ? [] : issue("units");
      }
      // `max-width: 480px` with `min-width: 481px` is one clean split.
      return a.max === b.max && b.px - a.px <= NEAR_BREAKPOINT_PX
        ? issue("near")
        : [];
    })
  );
}

async function reportMedia(
  bundles: readonly WorkingBundle[],
  companions: Project["companions"]
): Promise<MediaReport> {
  const blocks = bundles.flatMap((bundle) =>
    bundle.sheets.flatMap((sheet) =>
      sheet.blocks
        .filter((block) => CONDITION_RE.test(block.context.at(-1)!))
        .map((block) => ({ ...block, bundle }))
    )
  );
  const conditions = [
    ...Map.groupBy(blocks, (block) => block.context.join(" ")),
  ]
    .map(([condition, group]) => {
      const files = new Set(group.map((block) => block.file)).size;
      return {
        condition,
        blocks: group.map(({ file, line, bundle }) => ({
          file,
          line,
          bundle: bundle.id,
        })),
        files,
        repeatedInFile: group.length - files,
      };
    })
    .sort((a, b) => b.blocks.length - a.blocks.length);

  const files: MediaReport["files"] = [];
  const perFile = Map.groupBy(
    blocks,
    (block) => `${block.file}|${block.context.join(" ")}`
  );
  for (const group of perFile.values()) {
    if (group.length < 2) continue;
    const { file, bundle, context } = group[0]!;
    const condition = context.join(" ");
    const isMember = (item: SheetItem) =>
      fileOf(item) === file && item.context.join(" ") === condition;
    const merged = mergeConditions(bundle.items, (item) =>
      isMember(item) ? "merge" : `keep ${bundle.items.indexOf(item)}`
    );
    const lastIndex = bundle.items.findLastIndex(isMember);
    files.push({
      file,
      condition,
      lines: group.map((block) => block.line),
      saving: await savingIn(bundle, merged),
      conflicts: bundle.items.flatMap((item, index) => {
        if (!isMember(item) || item.type !== "rule") return [];
        const between = bundle.items.map((other) =>
          // The block's own rules move with it and keep their order.
          isMember(other) ? item : other
        );
        const other = findOrderConflict(
          between,
          item,
          item.declarations,
          index,
          lastIndex,
          companions
        );
        return other
          ? [{ rule: refTo(item, bundle.id), with: refTo(other, bundle.id) }]
          : [];
      }),
    });
  }
  files.sort((a, b) => b.lines.length - a.lines.length);

  const measureMerged = async (scope: (item: SheetItem) => string) =>
    sum(
      await Promise.all(
        bundles.map((bundle) =>
          savingIn(bundle, mergeConditions(bundle.items, scope))
        )
      )
    );
  return {
    conditions,
    files,
    breakpoints: findBreakpointIssues(conditions.map((c) => c.condition)),
    mergedPerFile: await measureMerged(fileOf),
    mergedPerBundle: await measureMerged(() => ""),
  };
}

export function mapProperties(items: Iterable<SheetItem>): PropertyEntry[] {
  const uses = [...items].flatMap((item) =>
    item.type === "rule"
      ? item.declarations.map((declaration) => ({
          declaration,
          source: item.sources[0]!,
        }))
      : []
  );
  return [...Map.groupBy(uses, (use) => use.declaration.prop)]
    .map(([prop, group]) => ({
      prop,
      count: group.length,
      files: new Set(group.map((use) => use.source.file)).size,
      bytes: bytesOf(group.map((use) => use.declaration)),
      values: [...Map.groupBy(group, (use) => use.declaration.value)]
        .map(([value, same]) => ({
          value,
          count: same.length,
          sources: same.map((use) => use.source),
        }))
        .sort((a, b) => b.count - a.count),
    }))
    .sort((a, b) => b.bytes - a.bytes);
}

function checkKeyframes(bundles: readonly WorkingBundle[]): KeyframesIssue[] {
  const all = bundles.flatMap((b) => b.sheets.flatMap((s) => s.keyframes));
  const describe = (group: typeof all, kind: KeyframesIssue["kind"]) => ({
    kind,
    names: [...new Set(group.map((k) => k.name))],
    sources: group.map(({ file, line, name }) => ({ file, line, name })),
  });
  const clashes = [...Map.groupBy(all, (k) => k.name).values()]
    .filter((group) => new Set(group.map((k) => k.body)).size > 1)
    .map((group) => describe(group, "clash"));
  const duplicates = [...Map.groupBy(all, (k) => k.body).values()]
    .filter((group) => group.length > 1)
    .map((group) => describe(group, "duplicate"));
  return [...clashes, ...duplicates];
}

/** Properties whose every change makes the browser lay the page out again. */
const LAYOUT_PROPERTIES =
  /^((min|max)-)?(width|height|inline-size|block-size)$|^(top|right|bottom|left|inset.*|margin.*|padding.*|border(-\w+)*-width|font-size|line-height|gap|flex-basis|grid-template.*)$/;

function findRuntimeHints(
  placed: readonly Placed[],
  bundles: readonly WorkingBundle[]
): RuntimeHint[] {
  const hints: RuntimeHint[] = [];
  for (const { rule } of placed) {
    const source = rule.sources[0]!;
    const selector = rule.selectors.map((s) => s.text).join(", ");
    if (rule.selectors.some((s) => s.text.includes(":has("))) {
      hints.push({ ...source, kind: "has-selector", detail: selector });
    }
    for (const { prop, value } of rule.declarations) {
      if (prop !== "transition" && prop !== "transition-property") continue;
      // Commas inside `cubic-bezier()` don't separate transitions.
      const names = value
        .replace(/\([^()]*\)/g, "")
        .split(",")
        .map((part) => part.trim().split(" ")[0]!);
      if (names.includes("all")) {
        hints.push({ ...source, kind: "transition-all", detail: selector });
      }
      const layout = names.filter((name) => LAYOUT_PROPERTIES.test(name));
      if (layout.length > 0) {
        hints.push({
          ...source,
          kind: "layout-animation",
          detail: `${selector} transitions ${layout.join(", ")}`,
        });
      }
    }
  }
  for (const { sheets } of bundles) {
    for (const { file, line, name, props } of sheets.flatMap(
      (sheet) => sheet.keyframes
    )) {
      const layout = props.filter((prop) => LAYOUT_PROPERTIES.test(prop));
      if (layout.length > 0) {
        hints.push({
          file,
          line,
          kind: "layout-animation",
          detail: `@keyframes ${name} animates ${layout.join(", ")}`,
        });
      }
    }
  }
  return hints;
}

async function reportUnused(
  project: Project,
  bundles: readonly WorkingBundle[]
): Promise<UnusedReport> {
  const classes = [...project.classes.values()].filter(
    (entry) => entry.status === "unused"
  );
  const names = new Set(classes.map((entry) => entry.name));
  const isDead = (selector: StyleRule["selectors"][number]) =>
    selector.requiredClasses.some((name) => names.has(name));

  const rules: RuleRef[] = [];
  const savings: Saving[] = [];
  for (const bundle of bundles) {
    const kept = bundle.items.flatMap((item): SheetItem[] => {
      if (item.type !== "rule") return [item];
      const selectors = item.selectors.filter((s) => !isDead(s));
      if (selectors.length === 0) {
        rules.push(refTo(item, bundle.id));
        return [];
      }
      return [{ ...item, selectors }];
    });
    savings.push(await savingIn(bundle, kept));
  }
  return { classes, rules, saving: sum(savings) };
}

/** Enough to keep every zlib thread busy without holding many sheets at once. */
const CONCURRENT_ESTIMATES = 8;

async function describeAll(
  groupings: readonly Grouping[],
  companions: Project["companions"]
) {
  const described: { grouping: Grouping; group: RuleGroup }[] = [];
  for (let i = 0; i < groupings.length; i += CONCURRENT_ESTIMATES) {
    described.push(
      ...(await Promise.all(
        groupings.slice(i, i + CONCURRENT_ESTIMATES).map(async (grouping) => ({
          grouping,
          group: await describeGrouping(grouping, companions),
        }))
      ))
    );
  }
  return described.sort(
    (a, b) => b.group.repeatedBytes - a.group.repeatedBytes
  );
}

async function combineAll(
  change: string,
  described: Awaited<ReturnType<typeof describeAll>>,
  method: SharingMethod
): Promise<CombinedChange> {
  // Naming two long selectors again can cost more than the copy it removes.
  const chosen = described.filter(({ group }) => group[method].minified > 0);
  return {
    change,
    groups: chosen.length,
    saving: await measureGroupings(
      chosen.map(({ grouping }) => grouping),
      method
    ),
  };
}

export async function analyze(project: Project): Promise<Audit> {
  const bundles: WorkingBundle[] = await Promise.all(
    project.bundles.map(async (bundle) => {
      const items = bundle.sheets.flatMap((sheet) => sheet.items);
      return {
        ...bundle,
        items,
        size: await measureSheet(items),
        estimatedSize: await estimateSheet(items),
      };
    })
  );
  const placed = placedRules(bundles);
  const [duplicates, shared, media, unused] = await Promise.all([
    describeAll(findDuplicates(placed), project.companions),
    describeAll(findShared(placed), project.companions),
    reportMedia(bundles, project.companions),
    reportUnused(project, bundles),
  ]);
  const files = await Promise.all(
    bundles.flatMap((bundle) =>
      bundle.sheets.map(async (sheet): Promise<FileEntry> => {
        const rules = sheet.items.filter((item) => item.type === "rule");
        return {
          file: sheet.file,
          bundle: bundle.id,
          phase: bundle.phase,
          size: await measureSheet(sheet.items),
          rules: rules.length,
          declarations: rules.reduce((n, r) => n + r.declarations.length, 0),
        };
      })
    )
  );
  const classes = [...project.classes.values()].sort((a, b) =>
    a.name.localeCompare(b.name)
  );

  return {
    bundles: bundles.map(({ id, phase, sheets, size }) => ({
      id,
      phase,
      files: sheets.length,
      size,
    })),
    files: files.sort((a, b) => b.size.minified - a.size.minified),
    classes,
    scattered: classes
      .filter(
        (entry) => new Set(entry.definitions.map((ref) => ref.file)).size > 1
      )
      .sort((a, b) => b.definitions.length - a.definitions.length),
    properties: mapProperties(bundles.flatMap((b) => b.items)),
    duplicates: duplicates.map(({ group }) => group),
    shared: shared.map(({ group }) => group),
    lookalikes: findLookalikes(placed),
    media,
    keyframes: checkKeyframes(bundles),
    runtime: findRuntimeHints(placed, bundles),
    unused,
    combined: [
      {
        change: "Delete rules for unused classes",
        groups: unused.rules.length,
        saving: unused.saving,
      },
      await combineAll(
        "Combine identical rules into selector lists",
        duplicates,
        "asSelectorList"
      ),
      await combineAll(
        "Move shared declarations into selector lists",
        shared,
        "asSelectorList"
      ),
      await combineAll(
        "Move shared declarations into shared classes (CSS side only)",
        shared,
        "asSharedClass"
      ),
      {
        change: "Merge repeated conditions within each file",
        groups: media.files.length,
        saving: media.mergedPerFile,
      },
      {
        change: "Merge repeated conditions across each stylesheet",
        groups: media.conditions.filter((c) => c.blocks.length > 1).length,
        saving: media.mergedPerBundle,
      },
    ],
  };
}
