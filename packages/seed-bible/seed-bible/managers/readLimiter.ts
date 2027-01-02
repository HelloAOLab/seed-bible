/**
 * How long a limited read can go without progress before it's
 * given up on: 20 seconds. On a stalled connection a read can hang without
 * ever failing, and a few of those would hold every place, stopping every
 * read that shares the limit. A read that arrives in several pages counts each
 * page as progress, so a long but moving read isn't cut off.
 */
export const READ_TIMEOUT_MS = 20 * 1000;

/**
 * The reason a read waiting for its turn was never made: what it was for left
 * the screen first (a chapter swiped past, say). Callers treat it as a failed
 * read, so it's made once that content is back on screen.
 */
export class SkippedRead extends Error {
  constructor() {
    super("Skipped a read whose content left the screen");
    this.name = "SkippedRead";
  }
}

export type ReadLimiter = ReturnType<typeof createReadLimiter>;

/**
 * Runs reads at most `maxConcurrent` at a time, in the order they were asked
 * for.
 */
export function createReadLimiter(maxConcurrent: number) {
  let running = 0;
  const waiting: (() => void)[] = [];

  const startWaiting = () => {
    while (running < maxConcurrent && waiting.length > 0) {
      waiting.shift()!();
    }
  };

  /**
   * Runs `read` once there's room. A read that had to wait is skipped, with a
   * {@link SkippedRead}, if `stillWanted` says no by the time its turn
   * comes. One with room straight away always runs: it was asked for during
   * the render that's about to show it. `read` is handed a `progress` to
   * call as each page arrives, which restarts its timeout.
   */
  const run = <T>(
    read: (progress: () => void) => Promise<T>,
    stillWanted: () => boolean = () => true
  ) =>
    new Promise<T>((resolve, reject) => {
      const start = (waited: boolean) => {
        if (waited && !stillWanted()) {
          reject(new SkippedRead());
          return;
        }
        running++;
        // A read given up on still finishes in the background; its answer
        // is just ignored. Callers treat this like any failed read and try
        // again later.
        let timeout: ReturnType<typeof setTimeout> | undefined;
        let finished = false;
        let timedOut!: (error: Error) => void;
        const restartTimeout = () => {
          // A read given up on can still report pages afterwards.
          if (finished) {
            return;
          }
          clearTimeout(timeout);
          timeout = setTimeout(
            () => timedOut(new Error("Timed out waiting for a read")),
            READ_TIMEOUT_MS
          );
        };
        Promise.race([
          Promise.resolve().then(() => read(restartTimeout)),
          new Promise<never>((_, rejectRace) => {
            timedOut = rejectRace;
            restartTimeout();
          }),
        ])
          .then(resolve, reject)
          .finally(() => {
            finished = true;
            clearTimeout(timeout);
            running--;
            startWaiting();
          });
      };
      if (running < maxConcurrent) {
        start(false);
      } else {
        waiting.push(() => start(true));
      }
    });

  return { run };
}
