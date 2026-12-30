import { analyze } from "../../../../../script/lib/cssAudit/analyze";
import { renderHtml } from "../../../../../script/lib/cssAudit/html";
import { loadProject } from "../../../../../script/lib/cssAudit/project";
import { fixtureProject, singleSheetProject } from "./fixtureProject";

const audit = async (css: string, component?: string) =>
  analyze(await loadProject(singleSheetProject(css, component)));

const selectors = (group: { rules: { selector: string }[] }) =>
  group.rules.map((rule) => rule.selector);

describe("duplicates", () => {
  it("matches rules whatever their order, spacing and number style", async () => {
    const { duplicates } = await audit(`
      .a { color: #FFF; margin: 0.5rem }
      .b { margin: .5rem; color: #fff; }
      .c { color: #fff; margin: 1rem }
    `);
    expect(duplicates.map(selectors)).toEqual([[".a", ".b"]]);
  });

  it("keeps apart rules where the order of declarations matters", async () => {
    const { duplicates } = await audit(`
      .a { margin: 0; margin-top: 1px }
      .b { margin-top: 1px; margin: 0 }
    `);
    expect(duplicates).toEqual([]);
  });

  it("keeps apart rules under different conditions", async () => {
    const { duplicates } = await audit(`
      .a { color: red }
      @media (hover: hover) { .b { color: red } }
      @media (hover:hover) { .c { color: red } }
    `);
    expect(duplicates.map(selectors)).toEqual([[".b", ".c"]]);
  });

  it("compares nested rules by the selector they end up with", async () => {
    const { duplicates } = await audit(`
      .a { &:hover { color: red } }
      .b { .c & { color: red } }
    `);
    expect(duplicates.map(selectors)).toEqual([[".a:hover", ".c .b"]]);
  });

  it("leaves out selectors that would break a list in some browsers", async () => {
    const { duplicates } = await audit(`
      .a::-webkit-scrollbar { display: none }
      .b::-webkit-scrollbar { display: none }
    `);
    expect(duplicates).toEqual([]);
  });

  it("saves nothing for copies that ship in different stylesheets", async () => {
    const rule = "{ color: red; display: grid; position: absolute }";
    const { duplicates } = await analyze(
      await loadProject(
        fixtureProject({
          "standalone/index.tsx": 'import "../packages/app/main";',
          "packages/app/main.tsx":
            'import "./main.css"; const load = () => import("./later");',
          "packages/app/later.tsx": 'import "./later.css";',
          "packages/app/main.css": `.a ${rule}`,
          "packages/app/later.css": `.b ${rule}`,
        })
      )
    );
    expect(duplicates).toHaveLength(1);
    expect(duplicates[0]).toMatchObject({
      asSelectorList: { minified: 0, gzip: 0 },
      asSharedClass: { minified: 0, gzip: 0 },
    });
  });
});

describe("order conflicts", () => {
  const css = `
    .base { color: red }
    .middle { color: blue }
    .late { color: red }
  `;

  it("warns when combining would swap two rules for one element", async () => {
    const { duplicates } = await audit(
      css,
      'export const App = () => <p className="middle late" />;'
    );
    expect(duplicates[0]!.conflicts).toMatchObject([
      { rule: { selector: ".late" }, with: { selector: ".middle" } },
    ]);
  });

  it("knows a className passed to a component joins its own classes", async () => {
    const { duplicates } = await audit(
      css,
      `const Row = ({ className }) => <p className={\`middle \${className}\`} />;
       export const App = () => <Row className="late" />;`
    );
    expect(duplicates[0]!.conflicts).toHaveLength(1);
  });

  it("stays quiet when no element has both classes", async () => {
    const { duplicates } = await audit(
      css,
      'export const App = () => <p className="middle"><b className="late" /></p>;'
    );
    expect(duplicates[0]!.conflicts).toEqual([]);
  });
});

describe("shared declarations", () => {
  it("finds what several rules have in common and who already has it", async () => {
    const { shared } = await audit(`
      .a { display: flex; align-items: center; gap: 1rem; color: red }
      .x > li { display: flex; align-items: center; gap: 1rem }
      .b { display: flex; align-items: center; gap: 1rem; color: blue }
      .c { display: flex; align-items: center; gap: 1rem }
      .d { display: flex; align-items: center; color: green }
    `);
    expect(shared).toHaveLength(1);
    expect(selectors(shared[0]!)).toEqual([".a", ".x > li", ".b", ".c"]);
    expect(shared[0]!.declarations.toSorted()).toEqual([
      "align-items:center",
      "display:flex",
      "gap:1rem",
    ]);
    expect(shared[0]!.existing?.selector).toBe(".c");
  });

  it("won't pull out a declaration that overrides one left behind", async () => {
    const common = "color: red; top: 0; margin-top: 1px";
    const { shared } = await audit(`
      .a { margin: 0; ${common} }
      .b { margin: 5px; ${common} }
    `);
    expect(shared).toEqual([]);
  });

  it("shows the difference between nearly identical rules", async () => {
    const common = "display: flex; color: red; top: 0; left: 0";
    const { lookalikes } = await audit(`
      .a { ${common}; border-radius: 4px }
      .b { ${common}; border-radius: 6px; opacity: 1 }
    `);
    expect(lookalikes).toMatchObject([
      {
        a: { selector: ".a" },
        b: { selector: ".b" },
        different: [{ prop: "border-radius", a: "4px", b: "6px" }],
        onlyA: [],
        onlyB: ["opacity:1"],
      },
    ]);
  });
});

describe("media queries", () => {
  it("finds a condition repeated in one file and what merging saves", async () => {
    const { media } = await audit(`
      @media (hover: hover) { .a { color: red } }
      .b { top: 0 }
      @media (hover:hover) { .c { color: blue } }
    `);
    expect(media.files).toMatchObject([
      { condition: "@media (hover:hover)", lines: [2, 4], conflicts: [] },
    ]);
    expect(media.files[0]!.saving.minified).toBe(
      "@media(hover:hover){}".length
    );
  });

  it("warns when merging would move a rule past one it competes with", async () => {
    const { media } = await audit(`
      @media (hover: hover) { .a { color: red } }
      .a { color: blue }
      @media (hover: hover) { .c { top: 0 } }
    `);
    expect(media.files[0]!.conflicts).toMatchObject([
      { rule: { selector: ".a", line: 2 }, with: { selector: ".a", line: 3 } },
    ]);
  });

  it("flags breakpoints that clash, not ones that meet cleanly", async () => {
    const { media } = await audit(
      [
        "(max-width: 480px)",
        "(min-width: 481px)",
        "(max-width: 30rem)",
        "(max-width: 768px)",
        "(min-width: 768px)",
      ]
        .map((query, i) => `@media ${query} { .c${i} { top: ${i}px } }`)
        .join("\n")
    );
    expect(media.breakpoints).toEqual([
      { a: "max-width:480px", b: "max-width:30rem", kind: "units" },
      { a: "max-width:768px", b: "min-width:768px", kind: "both-apply" },
    ]);
  });
});

describe("other findings", () => {
  it("counts each property and its values", async () => {
    const { properties } = await audit(
      ".a { color: red } .b { color: red } .c { COLOR: blue }"
    );
    expect(properties).toMatchObject([
      {
        prop: "color",
        count: 3,
        files: 1,
        values: [
          { value: "red", count: 2 },
          { value: "blue", count: 1 },
        ],
      },
    ]);
  });

  it("lists only rules that can't match without an unused class", async () => {
    const { unused } = await audit(
      `.dead .x { top: 0 }
       .live, .dead { top: 1px }
       .live:not(.dead) { top: 2px }`,
      'export const App = () => <p className="live x" />;'
    );
    expect(unused.classes.map((c) => c.name)).toEqual(["dead"]);
    expect(unused.rules.map((r) => r.selector)).toEqual([".dead .x"]);
    expect(unused.saving.minified).toBeGreaterThan(0);
  });

  it("tells copied keyframes from two animations sharing a name", async () => {
    const { keyframes } = await audit(`
      @keyframes in { from { opacity: 0 } }
      @keyframes appear { from { opacity: 0 } }
      @keyframes spin { to { rotate: 1turn } }
      @keyframes spin { to { rotate: 2turn } }
    `);
    expect(keyframes).toMatchObject([
      { kind: "clash", names: ["spin"] },
      { kind: "duplicate", names: ["in", "appear"] },
    ]);
  });

  it("flags animating layout but not transform", async () => {
    const { runtime } = await audit(`
      .a { transition: opacity 1s cubic-bezier(0, 0, 1, 1), width 1s }
      .b { transition: transform 1s }
      .c { transition: all 1s }
    `);
    expect(runtime.map((hint) => [hint.kind, hint.line])).toEqual([
      ["layout-animation", 2],
      ["transition-all", 4],
    ]);
  });

  it("copes with a project that has no stylesheets", async () => {
    const result = await analyze(await loadProject(fixtureProject({})));
    expect(result.bundles).toEqual([]);
    expect(result.combined.every((c) => c.saving.minified === 0)).toBe(true);
  });

  it("can't be broken out of by CSS containing a script tag", async () => {
    const html = renderHtml(
      await audit(`.a::after { content: "</script><script>alert(1)" }`)
    );
    expect(html.match(/<\/script/g)).toHaveLength(1);
  });
});
