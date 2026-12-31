/**
 * Whether an unhandled error is Vitest failing to hear back about a console
 * message, rather than something going wrong in the code under test.
 *
 * A test file's worker sends each console message to Vitest's main process and
 * expects a reply. When the file ends, the worker rejects every call still
 * waiting for one. Work the file started but didn't wait for (a save, an
 * extension load) can log in that moment, and nothing catches the rejection, so
 * the run fails with every test passing. The message itself was already sent.
 *
 * Only console messages are matched: any other call cut off this way, such as
 * loading a module, means the file really was doing something when it ended.
 *
 * Vitest 5 ignores this rejection itself, so this can go once we're on it.
 */
export function isLateConsoleLogError(error: {
  name?: string;
  message?: string;
}): boolean {
  return (
    error.name === "EnvironmentTeardownError" &&
    error.message ===
      '[vitest-worker]: Closing rpc while "onUserConsoleLog" was pending'
  );
}
