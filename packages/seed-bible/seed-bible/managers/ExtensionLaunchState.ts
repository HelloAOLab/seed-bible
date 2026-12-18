/**
 * Launch state: a string a link hands to one extension, as
 * `?launch-<id>=<url-encoded string>`, so a website can open its extension
 * at something in particular ("the article about Romans 8"). Any website can
 * write such a link, so the app never reads the string: it only checks its
 * size and passes it on, once, to the extension it names.
 */

/** Prefix of the query parameter that carries launch state. */
export const LAUNCH_PARAM_PREFIX = "launch-";

/**
 * `?via=widget` marks a link made by the "Add to Seed Bible" website widget
 * (`widget/widget.ts`), so its clicks and installs can be counted.
 */
export const LINK_VIA_PARAM = "via";
export const WIDGET_LINK_VIA = "widget";

/**
 * The most characters of launch state passed on. Links much longer than a
 * few KB get cut off by browsers, mail clients and chat apps, so a website
 * can't count on more arriving intact.
 */
export const MAX_LAUNCH_STATE_LENGTH = 2000;

/**
 * The launch state in `url`, keyed by the id each parameter names (an
 * extension's full id, or the id it declares). State over
 * `MAX_LAUNCH_STATE_LENGTH` is left out, with a warning.
 */
export function readLaunchStates(url: URL): Map<string, string> {
  const states = new Map<string, string>();
  for (const [key, value] of url.searchParams) {
    if (!key.startsWith(LAUNCH_PARAM_PREFIX)) {
      continue;
    }
    const id = key.slice(LAUNCH_PARAM_PREFIX.length);
    if (!id) {
      continue;
    }
    if (value.length > MAX_LAUNCH_STATE_LENGTH) {
      console.warn(
        `Ignoring the launch state for extension '${id}': it's ${value.length} characters, over the limit of ${MAX_LAUNCH_STATE_LENGTH}.`
      );
      continue;
    }
    states.set(id, value);
  }
  return states;
}

/** `href` without the query parameters `keys`, or null when it has none of them. */
export function withoutParams(
  href: string,
  keys: Iterable<string>
): string | null {
  const url = new URL(href);
  let changed = false;
  for (const key of keys) {
    if (url.searchParams.has(key)) {
      url.searchParams.delete(key);
      changed = true;
    }
  }
  return changed ? url.href : null;
}

/**
 * `href` without the `launch-<id>` parameters for `ids`, or null when it has
 * none of them.
 */
export function withoutLaunchParams(
  href: string,
  ids: Iterable<string>
): string | null {
  return withoutParams(
    href,
    [...ids].map((id) => `${LAUNCH_PARAM_PREFIX}${id}`)
  );
}

/**
 * Removes the query parameters `keys` from the address bar, without adding
 * a history entry, so reloading the page doesn't act on them again.
 */
export function removeParamsFromAddress(
  keys: Iterable<string>,
  replaceHref: (href: string) => void = replaceBrowserHref
): void {
  if (typeof window === "undefined") {
    return;
  }
  const next = withoutParams(window.location.href, keys);
  if (next) {
    replaceHref(next);
  }
}

export interface LaunchStates {
  /**
   * Takes the launch state for an extension, so nothing else gets it again.
   * `aliases` are other ids the link may name it by (the id it declares,
   * when it comes from the set the link names). Null when there's none.
   */
  take(extensionId: string, aliases?: readonly string[]): string | null;
  /** Drops an extension's launch state, saying why. No-op when it has none. */
  drop(
    extensionId: string,
    aliases: readonly string[] | undefined,
    reason: string
  ): void;
  /** Whether a link gave this extension launch state that's still waiting. */
  has(extensionId: string, aliases?: readonly string[]): boolean;
  /**
   * Whether the link gave this extension launch state at all (within the
   * size limit), even if it's been handed out or dropped since.
   */
  wasGiven(extensionId: string, aliases?: readonly string[]): boolean;
  /**
   * Drops, with a warning, the waiting state whose parameter names an id
   * `matches` accepts.
   */
  dropWhere(matches: (id: string) => boolean, reason: string): void;
}

/**
 * The launch state the page was opened with. Each one is handed out once and
 * then removed from the address bar, so reloading the page doesn't replay it.
 * Over-size state is dropped up front, and removed from the address too.
 */
export function createLaunchStates(
  href: string | null,
  replaceHref: (href: string) => void = replaceBrowserHref
): LaunchStates {
  const url = href ? new URL(href) : null;
  const pending = url ? readLaunchStates(url) : new Map<string, string>();
  const given = new Set(pending.keys());

  const removeFromAddress = (ids: string[]) =>
    removeParamsFromAddress(
      ids.map((id) => `${LAUNCH_PARAM_PREFIX}${id}`),
      replaceHref
    );

  if (url) {
    const oversized = [...url.searchParams.keys()]
      .filter((key) => key.startsWith(LAUNCH_PARAM_PREFIX))
      .map((key) => key.slice(LAUNCH_PARAM_PREFIX.length))
      .filter((id) => id && !pending.has(id));
    removeFromAddress(oversized);
  }

  const keyFor = (extensionId: string, aliases: readonly string[] = []) =>
    [extensionId, ...aliases].find((id) => pending.has(id)) ?? null;

  const take = (extensionId: string, aliases?: readonly string[]) => {
    const key = keyFor(extensionId, aliases);
    if (key === null) {
      return null;
    }
    const state = pending.get(key)!;
    pending.delete(key);
    removeFromAddress([key]);
    return state;
  };

  const warnDropped = (id: string, reason: string) =>
    console.warn(`Dropped the launch state for extension '${id}': ${reason}`);

  return {
    take,
    drop(extensionId, aliases, reason) {
      if (take(extensionId, aliases) !== null) {
        warnDropped(extensionId, reason);
      }
    },
    has: (extensionId, aliases) => keyFor(extensionId, aliases) !== null,
    wasGiven: (extensionId, aliases) =>
      [extensionId, ...(aliases ?? [])].some((id) => given.has(id)),
    dropWhere(matches, reason) {
      const dropped = [...pending.keys()].filter(matches);
      for (const id of dropped) {
        pending.delete(id);
        warnDropped(id, reason);
      }
      removeFromAddress(dropped);
    },
  };
}

function replaceBrowserHref(href: string) {
  window.history.replaceState(window.history.state, "", href);
}
