interface CapturedEvent {
  event: string;
  properties?: Record<string, unknown>;
}

let pageViewTitle: string | null = null;

/** Sets what page views are titled from now on (see `AppState.analyticsTitle`). */
export function setPageViewTitle(title: string): void {
  pageViewTitle = title;
}

/**
 * PostHog's `before_send` hook: PostHog titles each page view with
 * `document.title`, which can name a friend or an unsaved playlist, so this
 * swaps in the title meant for analytics.
 */
export function replacePageViewTitle<T extends CapturedEvent>(
  captured: T | null
): T | null {
  if (captured?.event !== "$pageview" || pageViewTitle === null) {
    return captured;
  }
  return {
    ...captured,
    properties: { ...captured.properties, title: pageViewTitle },
  };
}
