// Runs the MCP server (workers/seed-bible-mcp) locally at
// http://localhost:8787/mcp, with the signed-in /account/mcp endpoint on.
//
//   pnpm mcp:dev                 creates an AUTH_SECRET in .dev.vars the first
//                                time, and keeps it after that
//   pnpm mcp:dev --no-account    leaves /account/mcp off for this run
//   pnpm mcp:dev --new-secret    replaces the secret first, which signs out
//                                every client signed in to the local server
//
// Any other arguments are passed on to `wrangler dev` (e.g. --port 8788).
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

// Keep in step with the version pinned in .github/workflows/cd.yml.
const WRANGLER = "wrangler@4.127.1";
const WORKER_DIR = path.resolve("workers/seed-bible-mcp");
const DEV_VARS = path.join(WORKER_DIR, ".dev.vars");

const args = process.argv.slice(2);
const noAccount = args.includes("--no-account");
const newSecret = args.includes("--new-secret");
const wranglerArgs = args.filter(
  (arg) => arg !== "--no-account" && arg !== "--new-secret"
);

if (noAccount && newSecret) {
  console.error(
    "--no-account and --new-secret can't be used together: the new secret would go unused."
  );
  process.exit(1);
}

function ensureSecret(): void {
  const text = existsSync(DEV_VARS) ? readFileSync(DEV_VARS, "utf8") : "";
  const lines = text ? text.replace(/\r?\n$/, "").split(/\r?\n/) : [];
  // A blank `AUTH_SECRET=` counts as unset to the worker, so it does here too.
  const hasSecret = lines.some((line) => /^AUTH_SECRET=\S/.test(line));
  if (hasSecret && !newSecret) return;

  const secretLine = `AUTH_SECRET=${randomBytes(32).toString("base64")}`;
  const index = lines.findIndex((line) => line.startsWith("AUTH_SECRET="));
  if (index === -1) lines.unshift(secretLine);
  else lines[index] = secretLine;
  writeFileSync(DEV_VARS, lines.join("\n") + "\n");
  console.log(
    hasSecret
      ? "Made a new AUTH_SECRET; clients signed in to the local server must sign in again."
      : `Wrote an AUTH_SECRET to ${path.relative(process.cwd(), DEV_VARS)}, turning on /account/mcp.`
  );
}

if (noAccount) {
  // A blank secret counts as unset, so /account/mcp stays off without
  // touching the one saved in .dev.vars.
  wranglerArgs.push("--var", "AUTH_SECRET:");
  console.log("Starting with /account/mcp off.");
} else {
  ensureSecret();
}

// pnpm sets npm_execpath to itself: its JavaScript file when installed
// through corepack or npm, which runs with node, or its own program when
// installed standalone, which runs directly. Either way there's no shell,
// which Windows would otherwise need to find pnpm.cmd.
const pnpm = process.env.npm_execpath;
if (!pnpm) {
  console.error("Run this with `pnpm mcp:dev`.");
  process.exit(1);
}
const isScript = /\.[cm]?js$/.test(pnpm);
const child = spawn(
  isScript ? process.execPath : pnpm,
  [
    ...(isScript ? [pnpm] : []),
    "dlx",
    WRANGLER,
    "dev",
    "--env",
    "alpha",
    ...wranglerArgs,
  ],
  { cwd: WORKER_DIR, stdio: "inherit" }
);
child.on("error", (err) => {
  console.error(`Couldn't start wrangler: ${err.message}`);
  process.exit(1);
});
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
