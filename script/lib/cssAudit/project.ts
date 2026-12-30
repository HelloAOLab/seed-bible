import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import ts from "typescript";
import { isSandboxedExtensionDir } from "../vite-plugin-extensions";
import {
  dynamicClassPattern,
  HOLE,
  scanHtml,
  scanSource,
  type ClassMention,
  type SourceScan,
  type UsageKind,
} from "./sourceScan";
import {
  parseStylesheet,
  type ParsedStylesheet,
  type SourceRef,
} from "./stylesheet";

/** Folders whose stylesheets are audited, as `pnpm lint` checks them. */
const CSS_FOLDERS = ["packages"];
/** Folders whose code can put one of those classes on an element. */
const CODE_FOLDERS = ["packages", "standalone", "server", "workers"];
const HTML_FILES = ["index.html"];
const APP_ENTRY = "standalone/index.tsx";
const EXTENSIONS_MODULE = "virtual:@extensions";
const SKIPPED_FOLDERS = new Set(["node_modules", "dist", "build-shims"]);

/**
 * Classes that libraries put on elements themselves, so the code never names
 * them and "no usage found" would mean nothing.
 */
const LIBRARY_CLASS_RE =
  /^(leaflet|ProseMirror|tiptap|is-(editor-)?empty|material-symbols)(-|$)/;

/**
 * When the browser gets a stylesheet.
 *
 * - `critical`: a `*.inline.css` file, written into every page's HTML.
 * - `startup`: in the stylesheet every visitor downloads.
 * - `lazy`: in a chunk fetched when a feature or extension needs it.
 * - `unreached`: nothing the web app loads imports it.
 */
export type LoadPhase = "critical" | "startup" | "lazy" | "unreached";

export interface Bundle {
  /** Files with the same id are shipped in the same stylesheet. */
  id: string;
  phase: LoadPhase;
  /** Stylesheets in the order the build joins them. */
  sheets: ParsedStylesheet[];
}

export type ClassStatus =
  | "used"
  | "dynamic"
  | "possible"
  | "query-only"
  | "library"
  | "unused";

export interface ClassUsage extends SourceRef {
  kind: UsageKind;
}

export interface ClassEntry {
  name: string;
  status: ClassStatus;
  definitions: SourceRef[];
  usages: ClassUsage[];
}

export interface Project {
  root: string;
  bundles: Bundle[];
  classes: Map<string, ClassEntry>;
  /** For each class, the classes the code can put on the same element. */
  companions: Map<string, Set<string>>;
}

async function listFiles(root: string, folder: string): Promise<string[]> {
  const start = path.join(root, folder);
  if (!existsSync(start)) return [];
  const entries = await readdir(start, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const relative = path.posix.join(folder, entry.name);
      if (entry.isDirectory()) {
        return SKIPPED_FOLDERS.has(entry.name) ? [] : listFiles(root, relative);
      }
      return entry.isFile() ? [relative] : [];
    })
  );
  return nested.flat().sort();
}

const isCode = (file: string) =>
  /\.[cm]?[jt]sx?$/.test(file) &&
  !/\.(test|spec)\.[jt]sx?$|\.d\.ts$/.test(file);

/** Resolves an import to a repo-relative path; `null` if it leaves the repo. */
function createResolver(root: string) {
  const configPath = path.join(root, "tsconfig.json");
  const config = existsSync(configPath)
    ? ts.readConfigFile(configPath, ts.sys.readFile).config
    : {};
  const options: ts.CompilerOptions = {
    allowJs: true,
    module: ts.ModuleKind.Preserve,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    paths: config.compilerOptions?.paths,
    // What relative `paths` entries are resolved against.
    pathsBasePath: root,
  };
  const cache = ts.createModuleResolutionCache(root, (name) => name, options);
  return (specifier: string, importer: string): string | null => {
    const from = path.join(root, importer);
    const clean = specifier.replace(/\?.*$/, "");
    let resolved: string | undefined;
    if (clean.endsWith(".css")) {
      if (clean.startsWith(".")) {
        resolved = path.resolve(path.dirname(from), clean);
      } else if (clean.startsWith("@packages/")) {
        resolved = path.join(root, "packages", clean.slice(10));
      }
    } else {
      resolved = ts.resolveModuleName(clean, from, options, ts.sys, cache)
        .resolvedModule?.resolvedFileName;
    }
    if (!resolved || !existsSync(resolved)) return null;
    const relative = path.relative(root, resolved).split(path.sep).join("/");
    return relative.startsWith("..") || relative.includes("node_modules/")
      ? null
      : relative;
  };
}

/** The entry file of each extension the app bundles, one chunk per extension. */
async function bundledExtensionEntries(root: string): Promise<string[]> {
  const packages = path.join(root, "packages");
  if (!existsSync(packages)) return [];
  const entries: string[] = [];
  for (const name of (await readdir(packages)).sort()) {
    const dir = path.join(packages, name);
    if (!existsSync(path.join(dir, "extension.json"))) continue;
    if (await isSandboxedExtensionDir(dir)) continue;
    const entry = ["index.ts", "index.tsx"].find((file) =>
      existsSync(path.join(dir, file))
    );
    if (entry) entries.push(`packages/${name}/${entry}`);
  }
  return entries;
}

interface Edges {
  static: string[];
  dynamic: string[];
}

/** `start` and everything it statically imports, in the order they run. */
function staticClosure(
  start: string,
  graph: ReadonlyMap<string, Edges>,
  seen: Set<string>
): string[] {
  if (seen.has(start)) return [];
  seen.add(start);
  const out = (graph.get(start)?.static ?? []).flatMap((next) =>
    staticClosure(next, graph, seen)
  );
  out.push(start);
  return out;
}

/** `packages/x-extension/index.ts` -> `x-extension`; else the file's name. */
function rootLabel(file: string): string {
  const base = path.posix.basename(file).replace(/\.\w+$/, "");
  return base === "index"
    ? path.posix.basename(path.posix.dirname(file))
    : base;
}

/**
 * Sorts the stylesheets into the files the build ships, by following imports
 * the way the bundler does: everything the entry imports loads at startup, and
 * each `import()` starts a chunk. A module several chunks need gets a chunk of
 * its own, so files needed by the same set of chunks travel together.
 */
function assignBundles(
  sheets: ReadonlyMap<string, ParsedStylesheet>,
  graph: ReadonlyMap<string, Edges>
): Bundle[] {
  const bundles = new Map<string, Bundle>();
  const placed = new Set<string>();
  const place = (file: string, id: string, phase: LoadPhase) => {
    const sheet = sheets.get(file);
    if (!sheet || placed.has(file)) return;
    placed.add(file);
    let bundle = bundles.get(id);
    if (!bundle) bundles.set(id, (bundle = { id, phase, sheets: [] }));
    bundle.sheets.push(sheet);
  };

  const atStartup = new Set<string>();
  const startup = staticClosure(APP_ENTRY, graph, atStartup);

  // Every chunk root reachable from the entry, through other chunks too.
  const roots: string[] = [];
  const closures = new Map<string, string[]>();
  const queue = [...startup];
  for (const file of queue) {
    for (const target of graph.get(file)?.dynamic ?? []) {
      if (atStartup.has(target) || closures.has(target)) continue;
      const closure = staticClosure(target, graph, new Set(atStartup));
      closures.set(target, closure);
      roots.push(target);
      queue.push(...closure);
    }
  }
  const neededBy = new Map<string, string[]>();
  for (const root of roots) {
    for (const file of closures.get(root)!) {
      neededBy.set(file, [...(neededBy.get(file) ?? []), root]);
    }
  }

  for (const file of [...startup, ...neededBy.keys()]) {
    if (file.endsWith(".inline.css")) place(file, "critical", "critical");
  }
  for (const file of startup) place(file, "startup", "startup");
  for (const [file, by] of neededBy) {
    place(file, `lazy: ${by.map(rootLabel).sort().join(" + ")}`, "lazy");
  }
  for (const file of sheets.keys()) place(file, "unreached", "unreached");
  return [...bundles.values()];
}

function statusOf(name: string, usages: readonly ClassUsage[]): ClassStatus {
  const has = (kind: UsageKind) => usages.some((usage) => usage.kind === kind);
  if (has("class")) return "used";
  if (has("dynamic")) return "dynamic";
  if (LIBRARY_CLASS_RE.test(name)) return "library";
  if (has("string")) return "possible";
  return has("query") ? "query-only" : "unused";
}

function mapClasses(
  sheets: Iterable<ParsedStylesheet>,
  scans: ReadonlyMap<string, SourceScan>,
  htmlMentions: ReadonlyMap<string, ClassMention[]>
): Pick<Project, "classes" | "companions"> {
  const classes = new Map<string, ClassEntry>();
  for (const sheet of sheets) {
    for (const item of sheet.items) {
      if (item.type !== "rule") continue;
      for (const name of new Set(item.selectors.flatMap((s) => s.classes))) {
        let entry = classes.get(name);
        if (!entry) {
          entry = { name, status: "unused", definitions: [], usages: [] };
          classes.set(name, entry);
        }
        entry.definitions.push(...item.sources);
      }
    }
  }

  const names = [...classes.keys()];
  const expansions = new Map<string, string[]>();
  const matching = ({ token, kind }: ClassMention): string[] => {
    if (!token.includes(HOLE)) return classes.has(token) ? [token] : [];
    const cacheKey = `${kind} ${token}`;
    let found = expansions.get(cacheKey);
    if (!found) {
      const pattern = dynamicClassPattern(token, kind);
      found = pattern ? names.filter((name) => pattern.test(name)) : [];
      expansions.set(cacheKey, found);
    }
    return found;
  };

  const companions = new Map<string, Set<string>>();
  const link = (group: Iterable<string>) => {
    const all = [...group];
    for (const name of all) {
      let set = companions.get(name);
      if (!set) companions.set(name, (set = new Set()));
      for (const other of all) if (other !== name) set.add(other);
    }
  };

  /** Classes a component adds beside the `className` it is given. */
  const componentClasses = new Map<string, Set<string>>();
  const passed: { component: string; classes: Set<string> }[] = [];
  const record = (file: string, mentions: readonly ClassMention[]) => {
    const groups = new Map<number, Set<string>>();
    for (const mention of mentions) {
      const { kind, line, group } = mention;
      for (const name of matching(mention)) {
        classes.get(name)!.usages.push({ file, line, kind });
        if (kind !== "class" && kind !== "dynamic") continue;
        const set = groups.get(group) ?? new Set<string>();
        groups.set(group, set.add(name));
      }
    }
    groups.forEach(link);
    return groups;
  };
  for (const [file, scan] of scans) {
    const groups = record(file, scan.mentions);
    for (const { group, component } of scan.passedTo) {
      const set = groups.get(group);
      if (set) passed.push({ component, classes: set });
    }
    const forwarded = [...scan.forwardingGroups].flatMap((group) => [
      ...(groups.get(group) ?? []),
    ]);
    if (forwarded.length === 0) continue;
    for (const component of scan.declares) {
      const set = componentClasses.get(component) ?? new Set<string>();
      forwarded.forEach((name) => set.add(name));
      componentClasses.set(component, set);
    }
  }
  for (const { component, classes: given } of passed) {
    const own = componentClasses.get(component);
    if (own) link(new Set([...given, ...own]));
  }
  for (const [file, mentions] of htmlMentions) record(file, mentions);

  for (const entry of classes.values()) {
    entry.status = statusOf(entry.name, entry.usages);
  }
  return { classes, companions };
}

export async function loadProject(root: string): Promise<Project> {
  const read = (file: string) => readFile(path.join(root, file), "utf-8");
  const list = async (folders: string[]) =>
    (
      await Promise.all(folders.map((folder) => listFiles(root, folder)))
    ).flat();

  const sheets = new Map<string, ParsedStylesheet>();
  for (const file of await list(CSS_FOLDERS)) {
    if (file.endsWith(".css")) {
      sheets.set(file, parseStylesheet(file, await read(file)));
    }
  }

  const scans = new Map<string, SourceScan>();
  for (const file of (await list(CODE_FOLDERS)).filter(isCode)) {
    scans.set(file, scanSource(file, await read(file)));
  }

  const resolve = createResolver(root);
  const extensions = await bundledExtensionEntries(root);
  const graph = new Map<string, Edges>();
  for (const [file, scan] of scans) {
    const edges: Edges = { static: [], dynamic: [] };
    for (const { specifier, dynamic } of scan.imports) {
      if (specifier === EXTENSIONS_MODULE) {
        edges.dynamic.push(...extensions);
        continue;
      }
      const target = resolve(specifier, file);
      if (target) edges[dynamic ? "dynamic" : "static"].push(target);
    }
    graph.set(file, edges);
  }

  const htmlMentions = new Map<string, ClassMention[]>();
  for (const file of HTML_FILES) {
    if (existsSync(path.join(root, file))) {
      htmlMentions.set(file, scanHtml(await read(file)));
    }
  }

  return {
    root,
    bundles: assignBundles(sheets, graph),
    ...mapClasses(sheets.values(), scans, htmlMentions),
  };
}
