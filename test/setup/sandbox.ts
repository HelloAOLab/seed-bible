import { webcrypto } from "node:crypto";
import * as webStreams from "node:stream/web";
import { setTimeout as nodeSetTimeout } from "node:timers";

/** How long a finished test file's window stays open. */
const CLOSE_DELAY_MS = 1000;

/**
 * Makes up the differences between a sandbox and a process of its own, for a
 * test file that has a jsdom window.
 *
 * In a sandbox the global object is the jsdom window itself, so it has only
 * what jsdom implements: its `crypto` has no `subtle`, and it has no web
 * streams. Real browsers have both, and so does a test in its own process,
 * where the global is Node's with jsdom's names layered on top.
 *
 * A sandbox worker also outlives the files it runs, so work a file leaves
 * running (a lazy import a component started, a load nothing awaited) carries
 * on after it. Against a closed window that work throws, and Vitest fails the
 * whole run for it. Which files do it varies from run to run, since it depends
 * on what was still in flight when the file ended. In a process of its own the
 * same leftovers die with the process. Closing the window a moment late lets
 * them finish; closing it then stops whatever timers remain.
 *
 * That doesn't cover imports: Vitest refuses any that start once the file has
 * ended, window or not. Code that starts one without waiting for it has to
 * handle it failing, as it would for a user whose download failed.
 */
if (process.env.VITEST_VM_POOL && typeof window !== "undefined") {
  const sandbox = globalThis as unknown as Record<string, unknown>;

  Object.defineProperty(sandbox, "crypto", {
    value: webcrypto,
    configurable: true,
    writable: true,
  });

  for (const name of [
    "ReadableStream",
    "WritableStream",
    "TransformStream",
    "TextEncoderStream",
    "TextDecoderStream",
    "CompressionStream",
    "DecompressionStream",
  ] as const) {
    if (typeof sandbox[name] === "undefined") {
      sandbox[name] = webStreams[name];
    }
  }

  // Node's own timer: the window's would be cleared by the close it delays,
  // and a test's fake clock would stop it.
  const close = window.close.bind(window);
  window.close = () => {
    nodeSetTimeout(close, CLOSE_DELAY_MS).unref();
  };
}
