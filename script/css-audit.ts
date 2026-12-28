import { InvalidArgumentError, program } from "commander";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { analyze, mapProperties, type Audit } from "./lib/cssAudit/analyze";
import { renderHtml } from "./lib/cssAudit/html";
import { loadProject } from "./lib/cssAudit/project";
import {
  renderClass,
  renderGroups,
  renderLoad,
  renderLookalikes,
  renderMedia,
  renderProperties,
  renderProperty,
  renderSlow,
  renderSummary,
  renderUnused,
} from "./lib/cssAudit/text";

const ROOT = path.resolve(import.meta.dirname, "..");

function positiveInteger(value: string): number {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1) {
    throw new InvalidArgumentError("Must be a whole number above zero.");
  }
  return number;
}

/** Matches a name against a pattern where `*` stands for anything. */
function namePattern(pattern: string): RegExp {
  const escaped = pattern
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`^${escaped.join(".*")}$`);
}

const audit = async (): Promise<Audit> => analyze(await loadProject(ROOT));

program
  .name("css-audit")
  .description(
    "Maps where CSS classes and properties are used, and finds CSS that could be shared, merged, loaded later or deleted."
  )
  .action(async () => {
    console.log(renderSummary(await audit()));
    console.log(
      "\nMore: pnpm css-audit <load|unused|duplicates|shared|lookalikes|media|slow>" +
        "\n      pnpm css-audit report   (everything, as a page you can search)"
    );
  });

program
  .command("report")
  .description("Write everything found to an HTML page and a JSON file.")
  .option("--out <folder>", "Folder to write to.", "css-audit")
  .action(async ({ out }: { out: string }) => {
    const result = await audit();
    const folder = path.resolve(out);
    await mkdir(folder, { recursive: true });
    const html = path.join(folder, "index.html");
    const json = path.join(folder, "audit.json");
    await Promise.all([
      writeFile(html, renderHtml(result), "utf-8"),
      writeFile(json, JSON.stringify(result, null, 2), "utf-8"),
    ]);
    console.log(`${renderSummary(result)}\n\nWrote ${html}\nWrote ${json}`);
  });

program
  .command("class <name>")
  .description("Where a class is styled and used. `*` matches anything.")
  .option("--limit <n>", "How many places to list.", positiveInteger, 20)
  .action(async (name: string, { limit }: { limit: number }) => {
    const { classes } = await loadProject(ROOT);
    const pattern = namePattern(name.replace(/^\./, ""));
    const found = [...classes.values()].filter((c) => pattern.test(c.name));
    if (found.length === 0) program.error(`No stylesheet styles "${name}".`);
    console.log(found.map((entry) => renderClass(entry, limit)).join("\n\n"));
  });

program
  .command("property [name]")
  .description("How often each property is used, or one property's values.")
  .option("--limit <n>", "How many rows to list.", positiveInteger, 30)
  .action(async (name: string | undefined, { limit }: { limit: number }) => {
    const { bundles } = await loadProject(ROOT);
    const properties = mapProperties(
      bundles.flatMap((b) => b.sheets.flatMap((sheet) => sheet.items))
    );
    if (!name) {
      console.log(renderProperties(properties, limit));
      return;
    }
    const pattern = namePattern(name);
    const found = properties.filter((entry) => pattern.test(entry.prop));
    if (found.length === 0) program.error(`No stylesheet sets "${name}".`);
    console.log(
      found.map((entry) => renderProperty(entry, limit)).join("\n\n")
    );
  });

interface FindingOptions {
  limit: number;
  file?: string;
}

/** A command listing one kind of finding, optionally only near some files. */
function finding(
  name: string,
  description: string,
  render: (result: Audit, options: FindingOptions) => string,
  { byFile = false } = {}
) {
  const command = program
    .command(name)
    .description(description)
    .option("--limit <n>", "How many to list.", positiveInteger, 20);
  if (byFile) {
    command.option(
      "--file <text>",
      "Only those involving a file whose path contains this."
    );
  }
  command.action(async (options: FindingOptions) => {
    console.log(render(await audit(), options));
  });
}

const touches = (refs: { file: string }[], file: string | undefined) =>
  !file || refs.some((ref) => ref.file.includes(file));

finding("load", "Which stylesheets load when, and how big they are.", (a, o) =>
  renderLoad(a, o.limit)
);
finding("unused", "Classes nothing in the code seems to use.", (a, o) =>
  renderUnused(a, o.limit)
);
finding(
  "duplicates",
  "Rules with exactly the same declarations.",
  (a, { limit, file }) =>
    renderGroups(
      a.duplicates.filter((group) => touches(group.rules, file)),
      limit
    ),
  { byFile: true }
);
finding(
  "shared",
  "Declarations that many rules have in common.",
  (a, { limit, file }) =>
    renderGroups(
      a.shared.filter((group) => touches(group.rules, file)),
      limit
    ),
  { byFile: true }
);
finding(
  "lookalikes",
  "Pairs of rules that are nearly the same, and how they differ.",
  (a, { limit, file }) =>
    renderLookalikes(
      a.lookalikes.filter((pair) => touches([pair.a, pair.b], file)),
      limit
    ),
  { byFile: true }
);
finding("media", "Repeated media, container and supports blocks.", (a, o) =>
  renderMedia(a, o.limit)
);
finding("slow", "Rules that can be slow for the browser to apply.", (a, o) =>
  renderSlow(a, o.limit)
);

program.parseAsync().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
