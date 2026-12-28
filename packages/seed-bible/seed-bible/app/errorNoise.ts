interface CapturedEvent {
  event: string;
  properties?: Record<string, unknown>;
}

/**
 * Errors that reach the page's global handlers without coming from the app, so
 * nothing here can fix them. Match on the whole message where possible: a
 * loose pattern would hide real bugs.
 */
const NOISE_PATTERNS: readonly RegExp[] = [
  // The browser saying it put off some resize callbacks to the next frame.
  // Nothing is lost.
  /^ResizeObserver loop (completed with undelivered notifications\.?|limit exceeded)$/,
  // Thrown by embedded Windows browsers (CefSharp), which link scanners such
  // as Outlook's use to open the page.
  /Object Not Found Matching Id:\d+, MethodName:\w+, ParamCount:\d+$/,
  // A browser extension messaging a part of itself that isn't running.
  /^No Listener: tabs:outgoing\.message\.ready$/,
];

/**
 * PostHog's `before_send` hook: returning null drops the event. An error is
 * only dropped when every message in its cause chain is known noise.
 */
export function dropErrorNoise<T extends CapturedEvent>(
  captured: T | null
): T | null {
  if (captured?.event !== "$exception") {
    return captured;
  }
  const exceptions = captured.properties?.$exception_list;
  if (!Array.isArray(exceptions) || exceptions.length === 0) {
    return captured;
  }
  const isNoise = exceptions.every((exception: { value?: unknown } | null) => {
    const message = exception?.value;
    return (
      typeof message === "string" &&
      NOISE_PATTERNS.some((pattern) => pattern.test(message))
    );
  });
  return isNoise ? null : captured;
}
