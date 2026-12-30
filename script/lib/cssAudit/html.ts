import type { Audit } from "./analyze";

/**
 * Runs in the report page, so it can't refer to anything in this module. Text
 * only ever reaches the page through `textContent`.
 */
function runReport(audit: Audit) {
  type Cell = string | number | Node;
  interface Column<T> {
    title: string;
    cell: (row: T) => Cell;
    sort: (row: T) => string | number;
    number?: boolean;
  }
  interface Tab {
    title: string;
    count?: number;
    note: string;
    render: () => Node[];
  }

  const el = (tag: string, props: object = {}, ...children: Cell[]) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children.map((c) => (c instanceof Node ? c : String(c))));
    return node;
  };
  const code = (text: string) => el("code", {}, text);
  const at = (ref: { file: string; line: number }) => `${ref.file}:${ref.line}`;
  const number = (value: number) => value.toLocaleString("en-US");
  const saving = (value: number) =>
    el(
      "span",
      { className: value < 0 ? "worse" : "" },
      value < 0 ? `adds ${number(-value)}` : number(value)
    );
  const list = (items: Cell[]) => {
    const SHOWN = 100;
    const nodes = items.slice(0, SHOWN).map((item) => el("li", {}, item));
    if (items.length > SHOWN) {
      nodes.push(el("li", {}, `… and ${items.length - SHOWN} more`));
    }
    return el("ul", {}, ...nodes);
  };
  const details = (summary: Cell, body: () => Node[]) => {
    const node = el("details", {}, el("summary", {}, summary));
    // Built when first opened: there are thousands of these.
    node.addEventListener("toggle", () => node.append(...body()), {
      once: true,
    });
    return node;
  };

  /** A table that can be searched and sorted. */
  const table = <T>(
    rows: readonly T[],
    columns: Column<T>[],
    searchText: (row: T) => string
  ): Node[] => {
    const PAGE = 100;
    let shown = PAGE;
    let sorted: { column: Column<T>; down: boolean } | null = null;
    const searchable = rows.map((row) => ({
      row,
      text: searchText(row).toLowerCase(),
    }));
    const input = el("input", {
      type: "search",
      placeholder: "Filter by name or file",
      ariaLabel: "Filter",
    }) as HTMLInputElement;
    const total = el("span", { className: "muted" });
    const body = el("tbody");
    const moreButton = el("button", { type: "button" }, "Show more");
    const heads = columns.map((column) => {
      const button = el("button", { type: "button" }, column.title);
      const head = el(
        "th",
        { className: column.number ? "number" : "" },
        button
      );
      button.addEventListener("click", () => {
        const down = sorted?.column === column ? !sorted.down : !!column.number;
        sorted = { column, down };
        heads.forEach((other) => other.removeAttribute("aria-sort"));
        head.setAttribute("aria-sort", down ? "descending" : "ascending");
        draw();
      });
      return head;
    });
    const draw = () => {
      const query = input.value.trim().toLowerCase();
      const found = searchable
        .filter(({ text }) => text.includes(query))
        .map(({ row }) => row);
      if (sorted) {
        const { column, down } = sorted;
        found.sort((a, b) => {
          const [x, y] = [column.sort(a), column.sort(b)];
          const order =
            typeof x === "number" && typeof y === "number"
              ? x - y
              : String(x).localeCompare(String(y));
          return down ? -order : order;
        });
      }
      body.replaceChildren(
        ...found
          .slice(0, shown)
          .map((row) =>
            el(
              "tr",
              {},
              ...columns.map((column) =>
                el(
                  "td",
                  { className: column.number ? "number" : "" },
                  column.cell(row)
                )
              )
            )
          )
      );
      total.textContent = `${number(found.length)} of ${number(rows.length)}`;
      moreButton.hidden = found.length <= shown;
    };
    input.addEventListener("input", () => {
      shown = PAGE;
      draw();
    });
    moreButton.addEventListener("click", () => {
      shown += PAGE;
      draw();
    });
    draw();
    return [
      el("div", { className: "bar", hidden: rows.length <= 10 }, input, total),
      el(
        "div",
        { className: "scroll" },
        el("table", {}, el("thead", {}, el("tr", {}, ...heads)), body)
      ),
      moreButton,
    ];
  };

  const numeric = <T>(title: string, get: (row: T) => number): Column<T> => ({
    title,
    number: true,
    cell: (row) => number(get(row)),
    sort: get,
  });
  const savingColumn = <T>(
    title: string,
    get: (row: T) => number
  ): Column<T> => ({ ...numeric(title, get), cell: (row) => saving(get(row)) });
  const text = <T>(
    title: string,
    get: (row: T) => string,
    cell: (row: T) => Cell = get
  ): Column<T> => ({ title, cell, sort: get });

  type Conflicts = Audit["duplicates"][number]["conflicts"];
  const conflictNotes = (conflicts: Conflicts) =>
    conflicts.length
      ? [
          el("p", { className: "worse" }, "Order matters here:"),
          list(
            conflicts.map(
              ({ rule, with: other }) =>
                `${rule.selector} (${at(rule)}) would cross ${other.selector} (${at(other)})`
            )
          ),
        ]
      : [];

  const groups = (rows: Audit["duplicates"]) =>
    table(
      rows,
      [
        text(
          "Declarations",
          (g) => g.declarations.join("; "),
          (g) =>
            details(
              code(
                [...g.context, `{ ${g.declarations.join("; ")} }`].join(" ")
              ),
              () => [
                ...(g.existing
                  ? [
                      el(
                        "p",
                        {},
                        "Already a rule of its own: ",
                        code(g.existing.selector)
                      ),
                    ]
                  : []),
                list(
                  g.rules.map((r) =>
                    el("span", {}, code(r.selector), " ", at(r))
                  )
                ),
                ...conflictNotes(g.conflicts),
              ]
            )
        ),
        numeric("Rules", (g) => g.rules.length),
        numeric("Files", (g) => new Set(g.rules.map((r) => r.file)).size),
        savingColumn("List: minified", (g) => g.asSelectorList.minified),
        savingColumn("List: gzip", (g) => g.asSelectorList.gzip),
        savingColumn("Class: minified", (g) => g.asSharedClass.minified),
        savingColumn("Class: gzip", (g) => g.asSharedClass.gzip),
        numeric("Order risks", (g) => g.conflicts.length),
      ],
      (g) =>
        `${g.declarations.join(";")} ${g.rules.map((r) => `${r.selector} ${r.file}`).join(" ")}`
    );

  const GROUP_NOTE =
    "Bytes saved. “List” writes one rule for many selectors (.a, .b { }). “Class” moves the declarations to one class, before counting the class names that adds to the markup. gzip figures are estimates, within a few dozen bytes.";

  const tabs: Tab[] = [
    {
      title: "Overview",
      note: "What visitors download, and what each kind of change would save if made everywhere at once. The changes overlap, so they don't add up. gzip already squeezes out most repetition, so judge download size by the gzip column.",
      render: () => [
        el("h2", {}, "What each kind of change would save"),
        ...table(
          audit.combined,
          [
            text("Change", (c) => c.change),
            numeric("Places", (c) => c.groups),
            savingColumn("Minified bytes", (c) => c.saving.minified),
            savingColumn("gzip bytes", (c) => c.saving.gzip),
          ],
          (c) => c.change
        ),
        el("h2", {}, "Stylesheets the build ships"),
        ...table(
          audit.bundles,
          [
            text("Stylesheet", (b) => b.id),
            numeric("Files", (b) => b.files),
            numeric("Minified bytes", (b) => b.size.minified),
            numeric("gzip bytes", (b) => b.size.gzip),
          ],
          (b) => b.id
        ),
      ],
    },
    {
      title: "Files",
      count: audit.files.length,
      note: "Critical CSS is in every page's HTML, and startup CSS in the stylesheet every visitor downloads. A big startup file for a feature few people open is a good one to load on demand.",
      render: () =>
        table(
          audit.files,
          [
            text("File", (f) => f.file),
            text(
              "Loads",
              (f) => f.phase,
              (f) => f.bundle
            ),
            numeric("Rules", (f) => f.rules),
            numeric("Declarations", (f) => f.declarations),
            numeric("Minified", (f) => f.size.minified),
            numeric("gzip", (f) => f.size.gzip),
          ],
          (f) => `${f.file} ${f.bundle}`
        ),
    },
    {
      title: "Classes",
      count: audit.classes.length,
      note: "used: written as a class. dynamic: part of the name is computed. possible: only an equal string was found. query-only: looked up but never set. library: set by a library. unused: nothing found, so search before deleting.",
      render: () =>
        table(
          audit.classes,
          [
            text(
              "Class",
              (c) => c.name,
              (c) =>
                details(code(`.${c.name}`), () => [
                  el("p", {}, "Styled in"),
                  list(c.definitions.map(at)),
                  el("p", {}, "Used in"),
                  c.usages.length
                    ? list(c.usages.map((u) => `${at(u)} (${u.kind})`))
                    : el("p", { className: "muted" }, "Nothing found"),
                ])
            ),
            text("Status", (c) => c.status),
            numeric("Rules", (c) => c.definitions.length),
            numeric(
              "Stylesheets",
              (c) => new Set(c.definitions.map((d) => d.file)).size
            ),
            numeric("Usages", (c) => c.usages.length),
          ],
          (c) =>
            `${c.name} ${c.status} ${[...c.definitions, ...c.usages].map((r) => r.file).join(" ")}`
        ),
    },
    {
      title: "Properties",
      count: audit.properties.length,
      note: "Every property, with each value it's given. A property with many near-identical values is a candidate for a design token.",
      render: () =>
        table(
          audit.properties,
          [
            text(
              "Property",
              (p) => p.prop,
              (p) =>
                details(code(p.prop), () => [
                  list(
                    p.values.map((v) =>
                      details(
                        el("span", {}, `${v.count} × `, code(v.value)),
                        () => [list(v.sources.map(at))]
                      )
                    )
                  ),
                ])
            ),
            numeric("Uses", (p) => p.count),
            numeric("Files", (p) => p.files),
            numeric("Values", (p) => p.values.length),
            numeric("Bytes", (p) => p.bytes),
          ],
          (p) => p.prop
        ),
    },
    {
      title: "Duplicates",
      count: audit.duplicates.length,
      note: `Rules with exactly the same declarations. ${GROUP_NOTE}`,
      render: () => groups(audit.duplicates),
    },
    {
      title: "Shared",
      count: audit.shared.length,
      note: `Declarations many rules have in common. Each declaration of a rule is counted in one set only. ${GROUP_NOTE}`,
      render: () => groups(audit.shared),
    },
    {
      title: "Lookalikes",
      count: audit.lookalikes.length,
      note: "Pairs of rules that are nearly the same. Where they differ may be a design choice, or two copies that drifted apart.",
      render: () =>
        table(
          audit.lookalikes,
          [
            text(
              "Rules",
              (l) => l.a.selector,
              (l) =>
                el(
                  "div",
                  {},
                  el("div", {}, code(l.a.selector), " ", at(l.a)),
                  el("div", {}, code(l.b.selector), " ", at(l.b))
                )
            ),
            numeric("Same", (l) => l.shared.length),
            text(
              "Differences",
              (l) => l.different.map((d) => d.prop).join(),
              (l) =>
                list([
                  ...l.different.map((d) => code(`${d.prop}: ${d.a} | ${d.b}`)),
                  ...l.onlyA.map((d) =>
                    el("span", {}, "first only: ", code(d))
                  ),
                  ...l.onlyB.map((d) =>
                    el("span", {}, "second only: ", code(d))
                  ),
                ])
            ),
          ],
          (l) =>
            `${l.a.selector} ${l.a.file} ${l.b.selector} ${l.b.file} ${l.different.map((d) => d.prop).join(" ")}`
        ),
    },
    {
      title: "Media",
      count: audit.media.conditions.length,
      note: "Media, container and supports conditions. Repeats within one file can be merged by hand.",
      render: () => [
        el("h2", {}, "Repeated within one file"),
        ...table(
          audit.media.files,
          [
            text(
              "File",
              (f) => f.file,
              (f) =>
                f.conflicts.length
                  ? details(f.file, () => conflictNotes(f.conflicts))
                  : f.file
            ),
            text(
              "Condition",
              (f) => f.condition,
              (f) => code(f.condition)
            ),
            text("Lines", (f) => f.lines.join(", ")),
            savingColumn("Minified", (f) => f.saving.minified),
            savingColumn("gzip", (f) => f.saving.gzip),
            numeric("Order risks", (f) => f.conflicts.length),
          ],
          (f) => `${f.file} ${f.condition}`
        ),
        el("h2", {}, "All conditions"),
        ...table(
          audit.media.conditions,
          [
            text(
              "Condition",
              (c) => c.condition,
              (c) => details(code(c.condition), () => [list(c.blocks.map(at))])
            ),
            numeric("Blocks", (c) => c.blocks.length),
            numeric("Files", (c) => c.files),
          ],
          (c) => `${c.condition} ${c.blocks.map((b) => b.file).join(" ")}`
        ),
        el("h2", {}, "Breakpoints that probably mean the same"),
        ...table(
          audit.media.breakpoints,
          [
            text(
              "One",
              (b) => b.a,
              (b) => code(b.a)
            ),
            text(
              "Other",
              (b) => b.b,
              (b) => code(b.b)
            ),
            text(
              "Why",
              (b) =>
                ({
                  units: "Same size, different units",
                  near: "A pixel or two apart",
                  "both-apply": "Both true at exactly this width",
                })[b.kind]
            ),
          ],
          (b) => `${b.a} ${b.b}`
        ),
      ],
    },
    {
      title: "Unused",
      count: audit.unused.rules.length,
      note: "Rules that can't match, because nothing in the code seems to use a class they need. Search for the class before deleting: classes set by other repos, saved content or uploaded extensions can't be seen from here.",
      render: () =>
        table(
          audit.unused.rules,
          [
            text(
              "Selector",
              (r) => r.selector,
              (r) => code(r.selector)
            ),
            text("Where", (r) => r.file, at),
            text("Stylesheet", (r) => r.bundle),
          ],
          (r) => `${r.selector} ${r.file} ${r.bundle}`
        ),
    },
    {
      title: "Slow",
      count: audit.runtime.length,
      note: "layout-animation: every frame lays the page out again; transform and opacity don't. transition-all: animates changes nobody meant to. has-selector: more work for the browser when the page changes. Each may well be fine; check it on a slow phone.",
      render: () => [
        ...table(
          audit.runtime,
          [
            text("Kind", (h) => h.kind),
            text(
              "What",
              (h) => h.detail,
              (h) => code(h.detail)
            ),
            text("Where", (h) => h.file, at),
          ],
          (h) => `${h.kind} ${h.detail} ${h.file}`
        ),
        el("h2", {}, "Repeated or clashing @keyframes"),
        ...table(
          audit.keyframes,
          [
            text("Kind", (k) => k.kind),
            text("Names", (k) => k.names.join(", ")),
            text(
              "Where",
              (k) => k.sources.map(at).join(),
              (k) => list(k.sources.map(at))
            ),
          ],
          (k) => `${k.names.join(" ")} ${k.sources.map(at).join(" ")}`
        ),
      ],
    },
  ];

  const nav = document.querySelector("nav")!;
  const main = document.querySelector("main")!;
  const slug = (tab: Tab) => tab.title.toLowerCase();
  const links = tabs.map((tab) =>
    el(
      "a",
      { href: `#${slug(tab)}` },
      tab.title,
      ...(tab.count === undefined
        ? []
        : [el("span", { className: "muted" }, ` ${number(tab.count)}`)])
    )
  );
  nav.append(...links);
  const show = () => {
    const index = Math.max(
      0,
      tabs.findIndex((tab) => `#${slug(tab)}` === location.hash)
    );
    links.forEach((link, i) =>
      i === index
        ? link.setAttribute("aria-current", "page")
        : link.removeAttribute("aria-current")
    );
    const tab = tabs[index]!;
    main.replaceChildren(
      el("p", { className: "note" }, tab.note),
      ...tab.render()
    );
    scrollTo(0, 0);
  };
  addEventListener("hashchange", show);
  show();
}

const STYLE = `
:root { color-scheme: light dark; --text: light-dark(#1f2328, #e6e6e6); --muted: light-dark(#5f6670, #a0a6ad); --line: light-dark(#d9dce0, #3a3e43); --page: light-dark(#fff, #17191c); --soft: light-dark(#f4f5f7, #22252a); --accent: light-dark(#0b5cad, #7db7f5); --bad: light-dark(#b3261e, #ff9a92); }
body { margin: 0; background: var(--page); color: var(--text); font: 0.875rem/1.5 system-ui, sans-serif; }
header { position: sticky; top: 0; z-index: 1; padding: 0.75rem 1.25rem 0; background: var(--page); border-bottom: 1px solid var(--line); }
h1 { margin: 0 0 0.5rem; font-size: 1.125rem; }
h2 { margin: 2rem 0 0.5rem; font-size: 1rem; }
nav { display: flex; gap: 1.25rem; overflow-x: auto; }
nav a { padding: 0.375rem 0; color: inherit; text-decoration: none; white-space: nowrap; border-bottom: 2px solid transparent; }
nav a[aria-current] { border-color: var(--accent); font-weight: 600; }
main { padding: 0.5rem 1.25rem 3rem; }
.note { max-width: 75ch; color: var(--muted); }
.muted { color: var(--muted); font-weight: 400; }
.worse { color: var(--bad); }
.bar { display: flex; gap: 0.75rem; align-items: center; margin: 0.75rem 0; }
input { width: min(24rem, 60vw); padding: 0.375rem 0.625rem; font: inherit; color: inherit; background: var(--soft); border: 1px solid var(--line); border-radius: 0.375rem; }
.scroll { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; }
th, td { padding: 0.375rem 0.75rem 0.375rem 0; text-align: start; vertical-align: top; border-bottom: 1px solid var(--line); }
td { overflow-wrap: anywhere; }
.number { text-align: end; white-space: nowrap; font-variant-numeric: tabular-nums; }
button { padding: 0; font: inherit; font-weight: 600; color: inherit; background: none; border: 0; cursor: pointer; }
main > button { margin-top: 1rem; color: var(--accent); }
th[aria-sort="ascending"] button::after { content: " ↑"; }
th[aria-sort="descending"] button::after { content: " ↓"; }
[hidden] { display: none !important; }
code { font: 0.8125rem/1.5 ui-monospace, monospace; }
summary { cursor: pointer; }
ul { margin: 0.25rem 0; padding-inline-start: 1.25rem; }
`;

/** The whole audit as one page that needs no server or network. */
export function renderHtml(audit: Audit): string {
  // `<` would let a value close the script tag early.
  const data = JSON.stringify(audit).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>CSS audit</title>
<style>${STYLE}</style>
</head>
<body>
<header><h1>CSS audit</h1><nav aria-label="Sections"></nav></header>
<main></main>
<script>
// tsx adds calls to this helper to keep function names.
var __name = (fn) => fn;
(${runReport.toString()})(${data});
</script>
</body>
</html>
`;
}
