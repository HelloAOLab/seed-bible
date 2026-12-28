import { loadProject } from "../../../../../script/lib/cssAudit/project";
import { fixtureProject, singleSheetProject } from "./fixtureProject";

async function statuses(css: string, component: string) {
  const { classes } = await loadProject(singleSheetProject(css, component));
  return Object.fromEntries(
    [...classes.values()].map((entry) => [entry.name, entry.status])
  );
}

describe("class usage", () => {
  it("finds classes in attributes, variables, lists and classList", async () => {
    expect(
      await statuses(
        ".a-one{top:0} .a-two{top:0} .a-three{top:0} .a-four{top:0} .a-five{top:0}",
        `const rowClass = "a-two";
         const classes = ["x"];
         classes.push("a-three");
         document.body.classList.add("a-four");
         export const App = ({ on }) =>
           <p className={on ? "a-one" : "x"}><b class="a-five" /></p>;`
      )
    ).toEqual({
      "a-one": "used",
      "a-two": "used",
      "a-three": "used",
      "a-four": "used",
      "a-five": "used",
    });
  });

  it("reports the file and line of definitions and usages", async () => {
    const { classes } = await loadProject(
      singleSheetProject(
        "\n.sb-card { top: 0 }",
        `\nexport const App = () => <p className="sb-card" />;`
      )
    );
    const app = "packages/seed-bible/seed-bible/app/App";
    expect(classes.get("sb-card")).toMatchObject({
      definitions: [{ file: `${app}.css`, line: 2 }],
      usages: [{ file: `${app}.tsx`, line: 3, kind: "class" }],
    });
  });

  it("matches computed names, and only the ones that fit", async () => {
    expect(
      await statuses(
        ".sb-slot-1{top:0} .sb-slot-2{top:0} .sb-slotted{top:0}",
        "export const App = ({ i }) => <p className={`sb-slot-${i + 1}`} />;"
      )
    ).toEqual({
      "sb-slot-1": "dynamic",
      "sb-slot-2": "dynamic",
      "sb-slotted": "unused",
    });
  });

  it("spells out computed parts whose values are written in place", async () => {
    expect(
      await statuses(
        ".sb-row{top:0} .sb-row-open{top:0} .sb-row-shut{top:0} .sb-row-old{top:0}",
        'export const App = ({ on }) => <p className={`sb-row sb-row-${on ? "open" : "shut"}`} />;'
      )
    ).toEqual({
      "sb-row": "used",
      "sb-row-open": "used",
      "sb-row-shut": "used",
      "sb-row-old": "unused",
    });
  });

  it("keeps a class followed directly by an unknown part", async () => {
    // `extra` is often "" or " another-class".
    expect(
      await statuses(
        ".sb-link{top:0}",
        "export const App = ({ extra }) => <p className={`sb-link${extra}`} />;"
      )
    ).toEqual({ "sb-link": "dynamic" });
  });

  it("isn't fooled by computed ids that could spell any class", async () => {
    expect(
      await statuses(
        ".sb-old-panel{top:0} .sb-old-title{top:0}",
        "const inst = `sb-${name}-${key}`; const id = `${prefix}-title`;"
      )
    ).toEqual({ "sb-old-panel": "unused", "sb-old-title": "unused" });
  });

  it("ignores comments, comparisons and tests", async () => {
    const root = singleSheetProject(
      ".sb-a{top:0} .sb-b{top:0} .open{top:0}",
      `// "sb-a" used to be here
       export const App = ({ mode }) =>
         <p className={mode === "open" ? "x" : ""}>{/* <b className="sb-a" /> */}</p>;`
    );
    const { classes } = await loadProject(root);
    expect(classes.get("sb-a")!.status).toBe("unused");
    expect(classes.get("sb-b")!.status).toBe("unused");
    expect(classes.get("open")!.status).toBe("possible");
  });

  it("tells looking a class up apart from setting it", async () => {
    expect(
      await statuses(
        ".sb-gone{top:0}",
        'document.querySelector(".sb-gone .x");'
      )
    ).toEqual({ "sb-gone": "query-only" });
  });

  it("reads the markup and inline scripts of index.html", async () => {
    const root = fixtureProject({
      "index.html": `<body class="sb-shell">
        <script>document.documentElement.classList.add("sb-pending");</script>`,
      "packages/app/a.css": ".sb-shell{top:0} .sb-pending{top:0}",
    });
    const { classes } = await loadProject(root);
    expect(classes.get("sb-shell")!.usages).toEqual([
      { file: "index.html", line: 1, kind: "class" },
    ]);
    expect(classes.get("sb-pending")!.usages).toEqual([
      { file: "index.html", line: 2, kind: "class" },
    ]);
  });
});

describe("when stylesheets load", () => {
  it("follows imports the way the build does", async () => {
    const root = fixtureProject({
      "tsconfig.json":
        '{ "compilerOptions": { "paths": { "@packages/*": ["./packages/*"] } } }',
      "standalone/index.tsx": 'import "@packages/app/main";',
      "packages/app/main.tsx": `
        import "./base.inline.css";
        import { B } from "./button";
        import type { T } from "./types";
        import list from "virtual:@extensions";
        const load = () => import("./editor");`,
      "packages/app/button.tsx": 'import "./button.css"; export const B = 1;',
      "packages/app/types.ts": 'import "./types.css"; export type T = 1;',
      "packages/app/editor.tsx":
        'import "./editor.css"; import "./button"; import "@packages/shared/picker";',
      "packages/shared/picker.tsx": 'import "./picker.css";',
      "packages/map-extension/extension.json": "{}",
      "packages/map-extension/index.ts":
        'import "./map.css"; import "@packages/shared/picker";',
      "packages/app/base.inline.css": "a{top:0}",
      "packages/app/button.css": "a{top:0}",
      "packages/app/types.css": "a{top:0}",
      "packages/app/editor.css": "a{top:0}",
      "packages/shared/picker.css": "a{top:0}",
      "packages/map-extension/map.css": "a{top:0}",
    });
    const { bundles } = await loadProject(root);
    expect(
      Object.fromEntries(
        bundles.map((b) => [b.id, b.sheets.map((s) => s.file)])
      )
    ).toEqual({
      critical: ["packages/app/base.inline.css"],
      startup: ["packages/app/button.css"],
      "lazy: editor": ["packages/app/editor.css"],
      "lazy: map-extension": ["packages/map-extension/map.css"],
      "lazy: editor + map-extension": ["packages/shared/picker.css"],
      unreached: ["packages/app/types.css"],
    });
  });
});
