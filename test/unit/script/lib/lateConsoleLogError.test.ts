import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { startVitest } from "vitest/node";
import { isLateConsoleLogError } from "../../../../script/lib/lateConsoleLogError";

describe("isLateConsoleLogError", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), "late-console-log-"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  /**
   * Runs one passing test file that leaves `leftover` running after it, and
   * returns the unhandled errors Vitest counts against the run.
   */
  async function unhandledErrorsFrom(leftover: string, filter: boolean) {
    writeFileSync(
      path.join(root, "leftover.test.js"),
      `import { setInterval } from "node:timers";
       it("passes", () => { ${leftover} });`
    );
    const vitest = await startVitest("test", [], {
      root,
      config: false,
      watch: false,
      globals: true,
      reporters: [
        {
          // Replies late, as a main process busy with a full run does.
          async onUserConsoleLog() {
            await new Promise((resolve) => setTimeout(resolve, 100));
          },
        },
      ],
      onUnhandledError: (error) =>
        filter && isLateConsoleLogError(error) ? false : undefined,
    });
    const errors = vitest.state.getUnhandledErrors() as Error[];
    await vitest.close();
    return errors.map((error) => error.message);
  }

  const KEEPS_LOGGING = `setInterval(() => console.log("late"), 1);`;

  it("matches the error Vitest raises for a message logged as a file ends", async () => {
    expect(await unhandledErrorsFrom(KEEPS_LOGGING, false)).toContain(
      '[vitest-worker]: Closing rpc while "onUserConsoleLog" was pending'
    );
    expect(await unhandledErrorsFrom(KEEPS_LOGGING, true)).toEqual([]);
  });

  it("still reports a real error thrown after a file's tests finish", async () => {
    const errors = await unhandledErrorsFrom(
      `${KEEPS_LOGGING} setInterval(() => { throw new Error("real bug"); }, 1);`,
      true
    );

    expect(errors).toContain("real bug");
  });

  it("doesn't match another call cut off when a file ends", () => {
    expect(
      isLateConsoleLogError({
        name: "EnvironmentTeardownError",
        message: '[vitest-worker]: Closing rpc while "fetch" was pending',
      })
    ).toBe(false);
  });
});
