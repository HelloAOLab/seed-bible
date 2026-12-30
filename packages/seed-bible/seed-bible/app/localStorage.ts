/**
 * The only place the app touches `localStorage`. Everything saved there goes
 * under a key listed here, so when a browser's storage fills up, anything not
 * listed (left behind by an old version, say) can be cleared to make room.
 *
 * To save something new, add its key to `KEYS`, or to `KEY_PREFIXES` when
 * there is one entry per user, playlist and so on. Leaving a key out is a type
 * error. `index.html`'s inline scripts read some of these before the app loads.
 */

const KEYS = [
  // Sign-in
  "sessionKey",
  "connectionKey",
  "sb-profile-config-local",

  // Bible data
  "availableTranslations",
  "endpoints",
  "showAllLanguages",
  "sb-offline-prompt-shown",
  "sb-translation-first-used",

  // Layout, settings and one-time prompts
  "sb-tabs-state",
  "sb-app-last-active",
  "sb-app-away",
  "sb-inactive-tabs-unseen",
  "sb-inactive-tabs-moved",
  "sb-sidebar-collapsed",
  "sb-chat-panel-expanded",
  "sb-tab-participants-expanded",
  "sb-session-close-confirm-dismissed",
  "sb-reader-settings-early",
  "sb-install-dismissed",
  "sb-christmas-theme-prompt",
  "sb-tutorial-seen",
  "sb-tutorial-opted-out",
  "sb-tutorial-features-seen",
  "sb-today-dismissed-announcements",
  "sb-today-collapsed-church-groups",
  "sb-dev-tools-unlocked",
  "sb-dev-tools",
  "sb-push-user",
  "sb-push-resume-user",

  // Installed extensions
  "sb-installed-extensions",
  "sb-installed-extensions-meta",
  "sb-autoinstall-handled-extensions",
  "sb-extension-sources",
  "sb-extension-grants",

  // Built-in extensions' own settings
  "sb-references-download-prompt",
  "find-the-verse:sound-muted",
  "askedForDonation",
  "interfaceEnabled",
  "currentPage",
  "settings",
  "clientId",
  "deviceCode",
  "broadcasterId",
  "senderId",
  "userAccessToken",
  "prevSeedBibleState",
  "prevHighlights",
  "refInfo",
] as const;

const KEY_PREFIXES = [
  "sb-profile-cache-",
  "sb-today-history-",
  "sb-getting-started:",
  "sb-notifications:",
  "sb-notifications-announced:",
  "sb-playlist-draft:v1:",
  "sb-sandbox-storage:",
  "seed-bible:user-gallery:",
  "seed-bible:content-feed-libraries:",
  "seed-bible:whole-content-markers:v1:",
] as const;

/**
 * Written by PostHog, not by us. Clearing these would make a returning reader
 * look like a new one, or show them a survey they already answered.
 */
const THIRD_PARTY_KEY_PREFIXES = [
  "ph_",
  "__ph_",
  "_postHog",
  "seenSurvey_",
  "abandonedSurvey_",
  "inProgressSurvey_",
  "lastSeenSurveyDate",
] as const;

export type LocalStorageKeyPrefix = (typeof KEY_PREFIXES)[number];

export type LocalStorageKey =
  | (typeof KEYS)[number]
  | `${LocalStorageKeyPrefix}${string}`;

const knownKeys: ReadonlySet<string> = new Set(KEYS);

/** Whether `key` is safe from the clear-out when storage is full. */
export function isKnownKey(key: string): boolean {
  return (
    knownKeys.has(key) ||
    KEY_PREFIXES.some((prefix) => key.startsWith(prefix)) ||
    THIRD_PARTY_KEY_PREFIXES.some((prefix) => key.startsWith(prefix))
  );
}

/** The key without the part naming a user or playlist, which must not leave the device. */
function reportableName(key: LocalStorageKey): string {
  return KEY_PREFIXES.find((prefix) => key.startsWith(prefix)) ?? key;
}

/** Null on the server, and where the browser blocks site data (reading the global throws there). */
function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function allKeys(store: Storage): string[] {
  const keys: string[] = [];
  for (let i = 0; i < store.length; i++) {
    const key = store.key(i);
    if (key !== null) {
      keys.push(key);
    }
  }
  return keys;
}

function isQuotaError(err: unknown): boolean {
  const name = (err as { name?: unknown } | null)?.name;
  return (
    name === "QuotaExceededError" ||
    // Firefox's older name for it.
    name === "NS_ERROR_DOM_QUOTA_REACHED"
  );
}

/** Removes everything saved under a key we don't recognise; returns how many. */
function removeUnknownKeys(store: Storage): number {
  const unknown = allKeys(store).filter((key) => !isKnownKey(key));
  for (const key of unknown) {
    store.removeItem(key);
  }
  if (unknown.length > 0) {
    console.warn(
      "Browser storage is full. Removed entries the app doesn't use:",
      unknown
    );
  }
  return unknown.length;
}

// Some values are saved again on every change, so once a save fails it tends
// to keep failing; one report per page load for each key is enough.
const reported = new Set<string>();

function reportFullStorage(
  store: Storage,
  key: LocalStorageKey,
  value: string,
  err: unknown
) {
  const name = reportableName(key);
  if (reported.has(name)) {
    return;
  }
  reported.add(name);
  try {
    if (typeof posthog === "undefined" || !posthog) {
      return;
    }
    let storedLength = 0;
    for (const storedKey of allKeys(store)) {
      storedLength +=
        storedKey.length + (store.getItem(storedKey)?.length ?? 0);
    }
    posthog.captureException?.(err, {
      source: "localStorage",
      storage_key: name,
      value_length: String(value).length,
      stored_length: storedLength,
    });
  } catch {
    // Reporting must not turn a failed save into a failed app.
  }
}

/**
 * `localStorage` that never throws. Where it is missing (the server) or
 * blocked, reads return null and writes do nothing.
 */
export const safeLocalStorage = {
  getItem(key: LocalStorageKey): string | null {
    try {
      return storage()?.getItem(key) ?? null;
    } catch {
      return null;
    }
  },

  /**
   * Saves `value`, and returns whether it was saved. When storage is full,
   * entries the app doesn't recognise are removed and the save is tried once
   * more. If it still doesn't fit, that is logged and reported, and the app
   * carries on without the saved copy.
   */
  setItem(key: LocalStorageKey, value: string): boolean {
    const store = storage();
    if (!store) {
      return false;
    }
    try {
      try {
        store.setItem(key, value);
      } catch (err) {
        if (!isQuotaError(err) || removeUnknownKeys(store) === 0) {
          throw err;
        }
        store.setItem(key, value);
      }
      return true;
    } catch (err) {
      // PostHog can record the console, so this names the key the same way.
      console.warn(
        `Could not save "${reportableName(key)}" in browser storage:`,
        err
      );
      if (isQuotaError(err)) {
        reportFullStorage(store, key, value, err);
      }
      return false;
    }
  },

  removeItem(key: LocalStorageKey): void {
    try {
      storage()?.removeItem(key);
    } catch {
      // Blocked storage holds nothing to remove.
    }
  },

  /** Removes every entry saved under `prefix`. */
  removeAllWithPrefix(prefix: LocalStorageKeyPrefix): void {
    const store = storage();
    if (!store) {
      return;
    }
    try {
      for (const key of allKeys(store)) {
        if (key.startsWith(prefix)) {
          store.removeItem(key);
        }
      }
    } catch {
      // Blocked storage holds nothing to remove.
    }
  },

  /** Whether a `storage` event is about `localStorage`, not `sessionStorage`. */
  isSourceOf(event: StorageEvent): boolean {
    return event.storageArea !== null && event.storageArea === storage();
  },
};
