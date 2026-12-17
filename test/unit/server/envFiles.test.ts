// @vitest-environment node
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { loadedEnvFiles } from "../../../server/envFiles";

describe("loadedEnvFiles", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "env-files-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("finds nothing in a folder without settings files", () => {
    expect(loadedEnvFiles(dir, undefined)).toEqual([]);
  });

  it("lists the files Bun reads, lowest priority first, for the environment in use", async () => {
    for (const name of [
      ".env.local",
      ".env",
      ".env.development",
      ".env.production",
      ".env.example",
    ]) {
      await writeFile(path.join(dir, name), "");
    }

    expect(loadedEnvFiles(dir, undefined)).toEqual([
      ".env",
      ".env.development",
      ".env.local",
    ]);
    expect(loadedEnvFiles(dir, "production")).toEqual([
      ".env",
      ".env.production",
      ".env.local",
    ]);
  });
});
