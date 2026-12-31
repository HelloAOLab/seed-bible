interface CapturedEvent {
  event: string;
  properties?: Record<string, unknown>;
}

let readPageViewTitle: (() => string) | null = null;

/**
 * Sets where page views get their title (see `AppState.analyticsTitle`). It's
 * looked up for each one because PostHog records a page view as soon as the
 * address changes, before the page's own title has caught up.
 */
export function setPageViewTitleSource(read: () => string): void {
  readPageViewTitle = read;
}

/**
 * PostHog's `before_send` hook: PostHog titles each page view with
 * `document.title`, which can name a friend or an unsaved playlist, so this
 * swaps in the title meant for analytics.
 */
export function replacePageViewTitle<T extends CapturedEvent>(
  captured: T | null
): T | null {
  if (captured?.event !== "$pageview" || readPageViewTitle === null) {
    return captured;
  }
  return {
    ...captured,
    properties: { ...captured.properties, title: readPageViewTitle() },
  };
}
