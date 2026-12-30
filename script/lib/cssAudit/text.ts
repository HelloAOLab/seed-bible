import type {
  Audit,
  Lookalike,
  PropertyEntry,
  RuleGroup,
  Saving,
} from "./analyze";
import type { ClassEntry } from "./project";
import type { SourceRef } from "./stylesheet";

export const at = ({ file, line }: SourceRef) => `${file}:${line}`;

const shorten = (text: string, length: number) =>
  text.length > length ? `${text.slice(0, length - 1)}…` : text;

const kb = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`;

/** `saves 1.2 KB` or `adds 300 B`, so a change that backfires is obvious. */
export function describeBytes(saved: number): string {
  const size = Math.abs(saved);
  const text = size < 1024 ? `${size} B` : kb(size);
  return saved < 0 ? `adds ${text}` : `saves ${text}`;
}

export const describeSaving = ({ minified, gzip }: Saving) =>
  `${describeBytes(minified)} minified, ${describeBytes(gzip)} gzipped`;

function table(header: string[], rows: string[][]): string {
  const all = [header, ...rows];
  const widths = header.map((_, column) =>
    Math.max(...all.map((row) => row[column]!.length))
  );
  const line = (row: string[]) =>
    row
      .map((cell, column) => cell.padEnd(widths[column]!))
      .join("  ")
      .trimEnd();
  return [
    line(header),
    widths.map((width) => "-".repeat(width)).join("  "),
    ...rows.map(line),
  ].join("\n");
}

function more(total: number, shown: number): string[] {
  return total > shown ? [`… ${total - shown} more (raise --limit)`] : [];
}

export function renderSummary(audit: Audit): string {
  const always = audit.bundles.filter(
    ({ phase }) => phase === "critical" || phase === "startup"
  );
  const startupFiles = audit.files.filter(({ phase }) => phase === "startup");
  const count = (status: ClassEntry["status"]) =>
    audit.classes.filter((entry) => entry.status === status).length;
  const redundantBlocks = audit.media.conditions.reduce(
    (sum, condition) => sum + condition.repeatedInFile,
    0
  );
  return [
    "CSS EVERY VISITOR DOWNLOADS",
    table(
      ["", "files", "minified", "gzipped"],
      always.map(({ id, files, size }) => [
        id === "critical" ? "critical (in every page's HTML)" : id,
        String(files),
        kb(size.minified),
        kb(size.gzip),
      ])
    ),
    "",
    "BIGGEST STARTUP STYLESHEETS (would leave startup if loaded on demand)",
    table(
      ["minified", "gzipped", "file"],
      startupFiles
        .slice(0, 10)
        .map(({ file, size }) => [kb(size.minified), kb(size.gzip), file])
    ),
    "",
    "WHAT EACH KIND OF CHANGE WOULD SAVE, MADE EVERYWHERE AT ONCE",
    table(
      ["change", "places", "minified", "gzipped"],
      audit.combined.map(({ change, groups, saving }) => [
        change,
        String(groups),
        describeBytes(saving.minified),
        describeBytes(saving.gzip),
      ])
    ),
    "These overlap, so they don't add up. gzip already squeezes out most",
    "repetition: judge download size by the last column.",
    "",
    "FINDINGS",
    `${audit.classes.length} classes: ${count("unused")} with no usage found, ` +
      `${audit.scattered.length} styled from more than one file`,
    `${audit.properties.length} properties in use`,
    `${audit.duplicates.length} sets of identical rules`,
    `${audit.shared.length} sets of declarations worth sharing`,
    `${audit.lookalikes.length} pairs of nearly identical rules`,
    `${redundantBlocks} condition blocks repeated within one file`,
    `${audit.keyframes.length} repeated or clashing @keyframes`,
    `${audit.runtime.length} rules that can be slow for the browser to apply`,
  ].join("\n");
}

export function renderGroups(
  groups: readonly RuleGroup[],
  limit: number
): string {
  const blocks = groups.slice(0, limit).map((group, index) => {
    const lines = [
      `${index + 1}. ${group.rules.length} rules, ${group.repeatedBytes} B repeated`,
      ...(group.context.length ? [`   in ${group.context.join(" ")}`] : []),
      `   { ${group.declarations.join("; ")} }`,
      `   as one selector list: ${describeSaving(group.asSelectorList)}`,
      `   as one shared class:  ${describeSaving(group.asSharedClass)} (before markup)`,
      ...(group.existing
        ? [`   already written by itself: ${group.existing.selector}`]
        : []),
      ...group.rules.map(
        (rule) => `   - ${at(rule)}  ${shorten(rule.selector, 70)}`
      ),
      ...group.conflicts.map(
        ({ rule, with: other }) =>
          `   ! moving ${at(rule)} changes its order with ${at(other)} ${shorten(other.selector, 50)}`
      ),
    ];
    return lines.join("\n");
  });
  return [...blocks, ...more(groups.length, limit)].join("\n\n");
}

export function renderLookalikes(
  lookalikes: readonly Lookalike[],
  limit: number
): string {
  const blocks = lookalikes
    .slice(0, limit)
    .map((pair, index) =>
      [
        `${index + 1}. ${pair.shared.length} declarations the same`,
        `   A ${at(pair.a)}  ${shorten(pair.a.selector, 70)}`,
        `   B ${at(pair.b)}  ${shorten(pair.b.selector, 70)}`,
        ...pair.different.map(({ prop, a, b }) => `   ~ ${prop}: ${a} | ${b}`),
        ...pair.onlyA.map((declaration) => `   A only: ${declaration}`),
        ...pair.onlyB.map((declaration) => `   B only: ${declaration}`),
      ].join("\n")
    );
  return [...blocks, ...more(lookalikes.length, limit)].join("\n\n");
}

export function renderMedia({ media }: Audit, limit: number): string {
  return [
    "CONDITIONS",
    table(
      ["blocks", "files", "condition"],
      media.conditions
        .slice(0, limit)
        .map(({ condition, blocks, files }) => [
          String(blocks.length),
          String(files),
          condition,
        ])
    ),
    ...more(media.conditions.length, limit),
    "",
    "REPEATED WITHIN ONE FILE",
    ...media.files.flatMap(({ file, condition, lines, saving, conflicts }) => [
      `${file}`,
      `   ${condition} at lines ${lines.join(", ")}: ${describeSaving(saving)}`,
      ...conflicts.map(
        ({ rule, with: other }) =>
          `   ! moving ${at(rule)} changes its order with ${at(other)}`
      ),
    ]),
    "",
    "BREAKPOINTS THAT PROBABLY MEAN THE SAME",
    ...media.breakpoints.map(({ a, b, kind }) => {
      const why = {
        units: "same size, different units",
        near: "a pixel or two apart",
        "both-apply": "both true at exactly this width",
      }[kind];
      return `${a} and ${b}: ${why}`;
    }),
    "",
    `Merging within each file: ${describeSaving(media.mergedPerFile)}`,
    `Merging across each stylesheet: ${describeSaving(media.mergedPerBundle)}`,
  ].join("\n");
}

export function renderUnused({ unused }: Audit, limit: number): string {
  return [
    `${unused.classes.length} classes with no usage found; ${unused.rules.length} rules need one.`,
    `Deleting those rules: ${describeSaving(unused.saving)}`,
    "Search for a name before deleting it: classes set by other repos, saved",
    "content or uploaded extensions can't be seen from here.",
    "",
    ...unused.classes
      .slice(0, limit)
      .map(
        ({ name, definitions }) =>
          `.${name}  ${definitions.slice(0, 3).map(at).join(", ")}` +
          (definitions.length > 3 ? ` and ${definitions.length - 3} more` : "")
      ),
    ...more(unused.classes.length, limit),
  ].join("\n");
}

export function renderLoad(audit: Audit, limit: number): string {
  return [
    table(
      ["minified", "gzipped", "files", "stylesheet"],
      audit.bundles.map(({ id, files, size }) => [
        kb(size.minified),
        kb(size.gzip),
        String(files),
        id,
      ])
    ),
    "",
    table(
      ["minified", "gzipped", "loads", "file"],
      audit.files
        .slice(0, limit)
        .map(({ file, phase, size }) => [
          kb(size.minified),
          kb(size.gzip),
          phase,
          file,
        ])
    ),
    ...more(audit.files.length, limit),
  ].join("\n");
}

export function renderSlow(audit: Audit, limit: number): string {
  return [
    ...audit.runtime
      .slice(0, limit)
      .map((hint) => `${hint.kind}  ${at(hint)}  ${shorten(hint.detail, 90)}`),
    ...more(audit.runtime.length, limit),
    "",
    "REPEATED OR CLASHING @keyframes",
    ...audit.keyframes.map(
      ({ kind, sources }) =>
        `${kind}: ${sources.map((s) => `${s.name} (${at(s)})`).join(", ")}`
    ),
  ].join("\n");
}

export function renderClass(entry: ClassEntry, limit: number): string {
  return [
    `.${entry.name}  (${entry.status})`,
    "  styled in:",
    ...entry.definitions.slice(0, limit).map((ref) => `    ${at(ref)}`),
    ...more(entry.definitions.length, limit).map((text) => `    ${text}`),
    "  used in:",
    ...(entry.usages.length ? [] : ["    nothing found"]),
    ...entry.usages
      .slice(0, limit)
      .map((usage) => `    ${at(usage)}  ${usage.kind}`),
    ...more(entry.usages.length, limit).map((text) => `    ${text}`),
  ].join("\n");
}

export function renderProperty(entry: PropertyEntry, limit: number): string {
  return [
    `${entry.prop}: ${entry.count} times in ${entry.files} files, ${entry.values.length} different values`,
    ...entry.values
      .slice(0, limit)
      .map(
        ({ value, count, sources }) =>
          `  ${String(count).padStart(4)}  ${shorten(value, 60)}  ${at(sources[0]!)}`
      ),
    ...more(entry.values.length, limit).map((text) => `  ${text}`),
  ].join("\n");
}

export function renderProperties(
  properties: readonly PropertyEntry[],
  limit: number
): string {
  return [
    table(
      ["property", "uses", "files", "values", "bytes"],
      properties
        .slice(0, limit)
        .map(({ prop, count, files, values, bytes }) => [
          prop,
          String(count),
          String(files),
          String(values.length),
          String(bytes),
        ])
    ),
    ...more(properties.length, limit),
  ].join("\n");
}
