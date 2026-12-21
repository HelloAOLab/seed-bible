import { existsSync } from "node:fs";
import path from "node:path";

/**
 * The settings files Bun reads at startup that exist in `dir`, lowest
 * priority first. Bun reads them itself before any code runs; this only says
 * which ones it found, so the dev server can tell you.
 */
export function loadedEnvFiles(
  dir: string,
  nodeEnv: string | undefined
): string[] {
  return [".env", `.env.${nodeEnv || "development"}`, ".env.local"].filter(
    (name) => existsSync(path.join(dir, name))
  );
}
