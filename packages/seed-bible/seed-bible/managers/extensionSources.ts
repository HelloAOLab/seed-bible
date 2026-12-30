import { safeLocalStorage } from "../app/localStorage";
import type { LoginManager } from "./LoginManager";
import {
  getProfileConfigValue,
  saveProfileConfigValue,
} from "./ProfileConfigSync";

const EXTENSION_SOURCES_STORAGE_KEY = "sb-extension-sources";
const EXTENSION_SOURCES_CONFIG_KEY = "extensionSources";

// A tagged, non-fetchable source keeps old clients from loading mutable sets
// when they encounter a store installation in the synced extensionSources map.
export interface RegistryPin {
  baseUrl: string;
  publisherId: string;
  releaseId: string;
}
const prefix = "registry:v1:";
export function registrySource(pin: RegistryPin) {
  return prefix + JSON.stringify(pin);
}

export function isRegistrySource(source?: string) {
  return source?.startsWith("registry:") ?? false;
}

export function parseRegistrySource(source?: string): RegistryPin | null {
  if (!source?.startsWith(prefix)) return null;
  try {
    const pin = JSON.parse(source.slice(prefix.length));
    if (
      typeof pin?.baseUrl === "string" &&
      pin.baseUrl &&
      typeof pin.publisherId === "string" &&
      pin.publisherId &&
      typeof pin.releaseId === "string" &&
      /^[0-9a-f]{64}$/.test(pin.releaseId)
    )
      return pin;
  } catch {
    // Unknown or malformed pins never fall back to direct installation.
  }
  return null;
}

/** Direct set URLs and immutable registry pins share one map across devices. */
export function createExtensionSources(login: LoginManager) {
  const parseExtensionSources = (value: unknown): Record<string, string> => {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return {};
    }
    return Object.fromEntries(
      Object.entries(value).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string"
      )
    );
  };

  const readExtensionSources = (): Record<string, string> => {
    let local: Record<string, string> = {};
    try {
      const raw = safeLocalStorage.getItem(EXTENSION_SOURCES_STORAGE_KEY);
      local = raw ? parseExtensionSources(JSON.parse(raw)) : {};
    } catch (err) {
      console.error("Failed to read extension sources:", err);
    }
    const profile = parseExtensionSources(
      getProfileConfigValue(login.profile.value, EXTENSION_SOURCES_CONFIG_KEY)
    );
    // A stale direct URL on another device must never replace a registry pin.
    for (const [id, source] of Object.entries(local)) {
      if (isRegistrySource(source) && !isRegistrySource(profile[id])) {
        profile[id] = source;
      }
    }
    return { ...local, ...profile };
  };

  // Unknown registry formats still protect hosted extensions from direct
  // replacement. Avoid reading storage for built-in IDs.
  const hasPin = (id: string, sources?: Record<string, string>) =>
    id.includes("#") &&
    isRegistrySource((sources ?? readExtensionSources())[id]);

  const syncProfile = (sources: Record<string, string>) => {
    if (login.userId.peek())
      saveProfileConfigValue(login, EXTENSION_SOURCES_CONFIG_KEY, sources);
  };

  const writeExtensionSources = (sources: Record<string, string>) => {
    try {
      const next = JSON.stringify(sources);
      if (safeLocalStorage.getItem(EXTENSION_SOURCES_STORAGE_KEY) !== next) {
        safeLocalStorage.setItem(EXTENSION_SOURCES_STORAGE_KEY, next);
      }
    } catch (err) {
      console.error("Failed to persist extension sources:", err);
    }
    syncProfile(sources);
  };

  /** Remembers, or forgets, where an extension came from. */
  const updateExtensionSource = (id: string, url: string | null) => {
    const sources = readExtensionSources();
    if ((sources[id] ?? null) === url) {
      return;
    }
    if (url) {
      sources[id] = url;
    } else {
      delete sources[id];
    }
    writeExtensionSources(sources);
  };

  // Never publish a replacement whose next launch would use the old URL.
  // Keep both writes synchronous so a failed migration can restore the pin.
  const commitRegistryRelease = (
    id: string,
    pin: RegistryPin,
    commitStorage: () => void
  ) => {
    const key = EXTENSION_SOURCES_STORAGE_KEY;
    const previous = safeLocalStorage.getItem(key);
    const sources = { ...readExtensionSources(), [id]: registrySource(pin) };
    const next = JSON.stringify(sources);
    if (previous !== next) {
      safeLocalStorage.setItem(key, next);
      if (safeLocalStorage.getItem(key) !== next) {
        throw new Error("Failed to persist registry source.");
      }
    }
    try {
      commitStorage();
    } catch (error) {
      if (previous === null) safeLocalStorage.removeItem(key);
      else safeLocalStorage.setItem(key, previous);
      throw error;
    }
    syncProfile(sources);
  };

  return {
    hasPin,
    read: readExtensionSources,
    write: writeExtensionSources,
    update: updateExtensionSource,
    commitRegistryRelease,
  };
}
