import { MAX_SCREENSHOTS } from "../extensions/mediaLimits";
import { effect, signal, type ReadonlySignal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { orderBy, union } from "es-toolkit";
import type { SeedBibleState } from "../managers/SeedBibleStateManager";
import type { LoginManager } from "../managers/LoginManager";
import { addTranslations, i18n } from "../i18n/I18nManager";
import { safeLocalStorage } from "../app/ssrEnv";
import {
  createSandboxStorage,
  type SandboxStorage,
  type SandboxStorageRecords,
} from "./ExtensionSandboxStorage";
import {
  activeGrant,
  extensionSource,
  mergeExtensionGrants,
  missingFromGrant,
  parseExtensionGrants,
  parseSandboxManifest,
  sourcedExtensionId,
  splitSourcedExtensionId,
  type ExtensionGrants,
  type SandboxConsentHandler,
  type SandboxConsentRequest,
  type SandboxUploader,
} from "./ExtensionPermissions";
import type { CasualOSManager } from "./OsManager";
import {
  SANDBOX_PERMISSION_INFO,
  type SandboxPermission,
} from "../extensions/protocol";
import {
  fetchSandboxBundle,
  startSandboxSession,
  type SandboxFrameConnector,
} from "./ExtensionSandboxManager";
import {
  getProfileConfigValue,
  saveProfileConfigValue,
  saveProfileConfigValues,
} from "./ProfileConfigSync";
import {
  createLaunchStates,
  LINK_VIA_PARAM,
  removeParamsFromAddress,
  WIDGET_LINK_VIA,
} from "./ExtensionLaunchState";
import { isExtensionSetUrl } from "./ExtensionSetUrl";
import hash from "hash.js";
import stringify from "@casual-simulation/fast-json-stable-stringify";
import type {
  ExtensionSensitiveProxyDefinition,
  ExtensionSettingDefinition,
} from "./extensionSettingConstraints";

const { sha256 } = hash;

/** How long saved extensions wait for a link's extension set (see `waitForLinkedSet`). */
const LINKED_SET_WAIT_MS = 2000;
/** How long fetching an extension set may take before it's given up on. */
const EXTENSION_SET_FETCH_TIMEOUT_MS = 15_000;

export type CleanupFunction = () => void;
export type ExtensionDependencies = Record<string, object>;

export type ExtensionInitializer = (
  context: SeedBibleState,
  dependencies: ExtensionDependencies
) => Iterable<CleanupFunction, object, void> | object;

export interface ExtensionRegistration {
  id: string;
  /**
   * The IDs of other extensions that this extension depends on. Circular dependencies are not supported.
   *
   * If an extension is not registered yet, but is included in an extension set that was loaded, then it will be loaded and initialized before this extension.
   */
  dependencies?: string[];

  init: ExtensionInitializer;
}

export interface ExtensionTranslation {
  title: string;
  description: string;
  [key: string]: string;
}

/**
 * The types a single extension setting can declare. Modeled on VSCode's
 * `contributes.configuration` (https://code.visualstudio.com/api/references/contribution-points#contributes.configuration),
 * trimmed to what this app supports today.
 */
export type ExtensionSettingType = "string" | "boolean" | "number";

export type {
  ExtensionBooleanSettingDefinition,
  ExtensionNumberSettingDefinition,
  ExtensionSensitiveProxyDefinition,
  ExtensionSensitiveProxyVisibility,
  ExtensionSettingDefinition,
  ExtensionSettingValue,
  ExtensionStringSettingDefinition,
} from "./extensionSettingConstraints";
export {
  firstAcceptableSettingValue,
  isMultipleOf,
  isSensitiveSetting,
  nonSensitiveSettings,
  numberFieldLimits,
  settingValueSatisfiesDefinition,
} from "./extensionSettingConstraints";

export interface ExtensionMeta {
  /**
   * The identifier of this extension, which should be unique across all extensions.
   */
  id: string;

  /**
   * The translations for this extension in different languages.
   */
  translations: {
    en: ExtensionTranslation;
    [lang: string]: ExtensionTranslation;
  };

  /**
   * Optional extension IDs that should be installed before this extension package.
   */
  dependencies?: string[];

  /**
   * Whether to automatically install this extension when loading its extension set.
   * Defaults to false.
   */
  autoinstall?: boolean;

  /**
   * The settings this extension supports, keyed by setting name. A setting's
   * label/description come from the extension's own translations (`t("setting-<key>-title", { ns: id })` /
   * `t("setting-<key>-description", { ns: id })`), not from this object.
   */
  settings?: Record<string, ExtensionSettingDefinition>;

  /**
   * The destinations this extension's sensitive settings may be sent to, keyed
   * by an id that each sensitive setting names in its own `sensitive` field.
   * Several settings can share one entry, so a "Client ID" and an "API key"
   * both reach `api.example.com` on the same request.
   */
  sensitive?: Record<string, ExtensionSensitiveProxyDefinition>;

  /**
   * Sandboxed (URL-loaded) extensions only: this version's number, recorded
   * with the user's grant.
   */
  version?: string;

  /**
   * Sandboxed extensions only: the permissions it needs (see
   * `SANDBOX_PERMISSIONS`). The user approves all of them at install.
   */
  permissions?: string[];

  /**
   * Sandboxed extensions only: permissions it may ask for later, when the
   * feature that needs one is used (`sb.permissions.request`). The install
   * dialog mentions them without granting them.
   */
  optionalPermissions?: string[];

  /**
   * Sandboxed extensions only: every host its frames may contact, like
   * `api.example.com`. Enforced by the frames' Content Security Policy.
   */
  network?: string[];

  /**
   * Sandboxed extensions only, and required for them: the bundle's hash
   * (`sha384-…`, as in HTML's `integrity` attribute), so the code that runs
   * is the code the user agreed to.
   */
  integrity?: string;

  /**
   * A link to a square image standing for the extension, shown in place of
   * its initials. In a fetched `ExtensionSet` it may be relative to the set,
   * and only an https: link (or http://localhost while developing) is kept.
   */
  icon?: string;

  /**
   * Links to images showing the extension, with optional translation keys for
   * captions. In a fetched `ExtensionSet` they may be relative to the set,
   * and only https: links (or http://localhost while developing) are kept.
   */
  screenshots?: { src: string; caption?: string }[];
}

/**
 * Renders an extension's own custom content for its Settings tab in
 * Settings → Extensions, in place of the generic scalar `ExtensionSettingsForm`
 * built from `ExtensionMeta.settings`. For settings that can't be expressed as
 * flat string/boolean/number values (e.g. a repeating list, or a field that
 * shouldn't round-trip through the shared settings record), an extension
 * registers one of these via `ExtensionManager.registerSettingsPanel` instead
 * of declaring `meta.settings`.
 */
export type ExtensionSettingsPanelRenderer = () => ComponentChildren;

export type Extension = UploadedExtension | ImportExtension;

/**
 * A third-party extension, loaded from a URL. It always runs sandboxed (see
 * `ExtensionSandboxManager.tsx`), behind the permissions the user grants:
 * where an extension comes from decides how much it's trusted, never
 * anything it says about itself.
 */
export interface UploadedExtension {
  /**
   * The URL of the extension's bundle, built with `seed-bible/extensions`.
   */
  url: string;

  /**
   * The metadata for this extension. `meta.translations` may be trimmed down
   * to just `title`/`description` per locale — see `loadFullTranslations`.
   */
  meta: ExtensionMeta;

  /**
   * Loads this extension's full per-locale translations (every key, not just
   * `title`/`description`). Optional: extensions whose `meta.translations`
   * is already complete (e.g. fetched over the network rather than bundled)
   * don't need it, and callers fall back to `meta.translations`.
   */
  loadFullTranslations?: () => Promise<ExtensionMeta["translations"]>;
}

/**
 * An extension compiled into the app from this repository (see
 * `vite-plugin-extensions.ts`). It runs in the page with the full
 * `SeedBibleState`; reviewing it in a pull request is what makes that safe.
 */
export interface ImportExtension {
  /**
   * The function to dynamically import the extension module. The resolved
   * module must `export default` a function matching `ExtensionEntryPoint` —
   * the loader calls it explicitly to (re)trigger registration on every
   * install attempt, since ES module evaluation only runs once per
   * specifier.
   */
  import: () => Promise<unknown>;

  /**
   * The metadata for this extension. `meta.translations` may be trimmed down
   * to just `title`/`description` per locale — see `loadFullTranslations`.
   */
  meta: ExtensionMeta;

  /**
   * Loads this extension's full per-locale translations (every key, not just
   * `title`/`description`). Bundled extensions (see `vite-plugin-extensions.ts`)
   * defer everything but `title`/`description` to this dynamic import, so the
   * full translation payload is only fetched once the extension is installed.
   */
  loadFullTranslations?: () => Promise<ExtensionMeta["translations"]>;
}

/**
 * The contract an extension module's default export must satisfy. Calling
 * this function triggers the extension's registration (typically via a
 * `registerExtension(...)` call). It must be safe to call more than once per
 * page load: native ES module evaluation is cached per specifier, so after
 * `unloadExtension()` a later `loadExtension()` call
 * re-invokes this cached function reference rather than re-running the
 * module's top-level code.
 */
export type ExtensionEntryPoint = () =>
  | void
  | CleanupFunction
  | Promise<void | CleanupFunction>;

/**
 * The expected shape of a dynamically-imported extension module: an ES
 * module namespace object with a `default` export matching
 * `ExtensionEntryPoint`.
 */
export interface ExtensionModule {
  default: ExtensionEntryPoint;
}

/**
 * The `title`/`description` every extension in a set offers in one language,
 * keyed by extension id. Extensions with nothing for that language are absent.
 */
export type ExtensionListTranslations = Record<
  string,
  { title: string; description: string }
>;

export interface ExtensionSet {
  /**
   * The ID of this extension set.
   */
  id: string;

  /**
   * The extensions included in this set.
   */
  extensions: Extension[];

  /**
   * Loads the extensions list's `title`/`description` for one language, keyed
   * by language code. Bundled sets (see `vite-plugin-extensions.ts`) supply
   * this so only the reader's own language is downloaded — inlining all 77 in
   * `meta.translations` cost 138 KB in the entry chunk. Optional: sets whose
   * `meta.translations` is already populated (uploaded extensions fetched over
   * the network) don't need it.
   */
  loadListTranslations?: Record<
    string,
    () => Promise<ExtensionListTranslations>
  >;
}

export interface ExtensionListEntry {
  id: string;
  extension: Extension | null;
  extensionSet: ExtensionSet | null;
  registration: ExtensionRegistration | null;
  installed: boolean;
  pendingInstallation: boolean;
}

export class ExtensionInitalizer {
  private static _instance: ExtensionInitalizer | null = null;

  static getInstance() {
    if (!ExtensionInitalizer._instance) {
      ExtensionInitalizer._instance = new ExtensionInitalizer();
    }

    return ExtensionInitalizer._instance;
  }

  private registeredExtensions = new Map<string, ExtensionRegistration>();
  private extensionCleanupFunctions = new Map<string, CleanupFunction[]>();
  private extensionExports = new Map<string, object>();
  private initializedExtensionIds = new Set<string>();
  private extensionContext: SeedBibleState | null = null;
  private expectedRegistrationId: string | null = null;

  constructor() {}

  /**
   * Runs `run` (an extension's entry point) and rejects any
   * `registerExtension()` call it makes under an id other than `id`, before
   * that registration can replace another extension's. Only calls made
   * synchronously inside `run` are checked: several extensions install
   * concurrently, so an expectation held across an `await` would be checked
   * against whichever extension happened to run last.
   */
  runAsExtension<T>(id: string, run: () => T): T {
    const previous = this.expectedRegistrationId;
    this.expectedRegistrationId = id;
    try {
      return run();
    } finally {
      this.expectedRegistrationId = previous;
    }
  }

  isExtensionRegistered(id: string): boolean {
    return this.registeredExtensions.has(id);
  }

  getExtensionExports<T extends object>(id: string): T | null {
    return (this.extensionExports.get(id) as T) ?? null;
  }

  unregisterExtension(id: string): boolean {
    if (!this.registeredExtensions.has(id)) {
      return false;
    }

    this.runCleanupFunctions(id, this.extensionCleanupFunctions.get(id) ?? []);
    this.extensionCleanupFunctions.delete(id);
    this.registeredExtensions.delete(id);
    this.initializedExtensionIds.delete(id);
    this.extensionExports.delete(id);
    return true;
  }

  registerExtension(extension: ExtensionRegistration): CleanupFunction {
    if (!extension?.id || typeof extension.id !== "string") {
      throw new Error("registerExtension() requires a non-empty string id.");
    }

    if (typeof extension.init !== "function") {
      throw new Error(
        "registerExtension() requires an init(context) function."
      );
    }

    const expectedId = this.expectedRegistrationId;
    if (expectedId !== null && extension.id !== expectedId) {
      throw new Error(
        `Extension '${expectedId}' tried to register as '${extension.id}'. Check the id passed to registerExtension().`
      );
    }

    this.registeredExtensions.set(extension.id, extension);

    // Allow a replacement registration for the same id to re-run init.
    this.initializedExtensionIds.delete(extension.id);

    this.tryInitializeRegisteredExtensions();

    return () => this.unregisterExtension(extension.id);
  }

  setupExtensionContext(context: SeedBibleState) {
    this.extensionContext = context;
    this.tryInitializeRegisteredExtensions();
  }

  listRegisteredExtensions() {
    return Array.from(this.registeredExtensions.values());
  }

  private tryInitializeExtension(
    id: string,
    initializationStack: Set<string> = new Set()
  ): boolean {
    if (this.initializedExtensionIds.has(id)) {
      return true;
    }

    if (!this.extensionContext) {
      return false;
    }

    const extension = this.registeredExtensions.get(id);
    if (!extension) {
      return false;
    }

    if (initializationStack.has(id)) {
      console.error(
        `Failed to initialize extension '${id}': circular dependency detected.`
      );
      return false;
    }

    initializationStack.add(id);

    const dependencyExports: ExtensionDependencies = {};
    const dependencyIds = extension.dependencies ?? [];

    for (const dependencyId of dependencyIds) {
      if (!this.registeredExtensions.has(dependencyId)) {
        initializationStack.delete(id);
        return false;
      }

      const dependencyInitialized = this.tryInitializeExtension(
        dependencyId,
        initializationStack
      );
      if (!dependencyInitialized) {
        initializationStack.delete(id);
        return false;
      }

      const dependencyExport = this.extensionExports.get(dependencyId);
      if (!dependencyExport) {
        initializationStack.delete(id);
        return false;
      }

      dependencyExports[dependencyId] = dependencyExport;
    }

    this.initializedExtensionIds.add(id);

    const cleanupFunctions: CleanupFunction[] = [];
    try {
      const cleanupIteratorOrReturn = extension.init(
        this.extensionContext,
        dependencyExports
      );
      if (Symbol.iterator in cleanupIteratorOrReturn) {
        const iterator = cleanupIteratorOrReturn[Symbol.iterator]();
        while (true) {
          const result = iterator.next();
          if (result.done) {
            if (result.value) {
              this.extensionExports.set(id, result.value);
            } else {
              this.extensionExports.set(id, {});
            }
            break;
          }
          cleanupFunctions.push(result.value);
        }
      } else if (cleanupIteratorOrReturn) {
        this.extensionExports.set(id, cleanupIteratorOrReturn);
      } else {
        this.extensionExports.set(id, {});
      }
      if (cleanupFunctions.length > 0) {
        this.extensionCleanupFunctions.set(id, cleanupFunctions);
      }
      initializationStack.delete(id);
      return true;
    } catch (error) {
      this.initializedExtensionIds.delete(id);
      initializationStack.delete(id);
      console.error(`Failed to initialize extension '${id}'.`, error);
      // Undo what the half-finished `init` already set up, as an uninstall
      // would, so a retry doesn't stack a second copy on top of it.
      this.runCleanupFunctions(id, cleanupFunctions);
      return false;
    }
  }

  private runCleanupFunctions(id: string, cleanupFunctions: CleanupFunction[]) {
    for (const cleanup of cleanupFunctions) {
      try {
        cleanup();
      } catch (err) {
        console.error(`Error during cleanup of extension '${id}':`, err);
      }
    }
  }

  private tryInitializeRegisteredExtensions() {
    let madeProgress = true;

    while (madeProgress) {
      madeProgress = false;

      for (const extensionId of this.registeredExtensions.keys()) {
        if (this.initializedExtensionIds.has(extensionId)) {
          continue;
        }

        const initialized = this.tryInitializeExtension(extensionId);
        if (initialized) {
          madeProgress = true;
        }
      }
    }
  }
}

export function getExtensionExports<T extends object>(id: string): T | null {
  return ExtensionInitalizer.getInstance().getExtensionExports<T>(id);
}

export function registerExtension(
  extension: ExtensionRegistration
): CleanupFunction {
  return ExtensionInitalizer.getInstance().registerExtension(extension);
}

export function unregisterExtension(id: string): boolean {
  return ExtensionInitalizer.getInstance().unregisterExtension(id);
}

export function setupExtensionContext(context: SeedBibleState) {
  ExtensionInitalizer.getInstance().setupExtensionContext(context);
}

export type ExtensionManager = ReturnType<typeof createExtensionManager>;

export interface ExtensionManagerOptions {
  /**
   * The source of the default extension set that loadDefaultExtensions() loads.
   * Defaults to no extensions.
   */
  defaultExtensions?: ExtensionSet | null;

  /**
   * Asks the user whether to grant a sandboxed extension what it needs.
   * Without one, sandboxed extensions can only load with a grant the user
   * already gave.
   */
  requestSandboxConsent?: SandboxConsentHandler;

  /** Replaces the iframes sandboxed extensions run in; for tests. */
  sandboxFrameConnector?: SandboxFrameConnector;

  /** How often sandboxed extensions are checked on; for tests. */
  sandboxHeartbeatIntervalMs?: number;

  /**
   * Where sandboxed extensions' `sb.storage` is synced, for a signed-in
   * user (the app passes its `CasualOSManager`). Without it, storage stays
   * on the device.
   */
  records?: SandboxStorageRecords;

  /** How long storage writes are batched before they're synced; for tests. */
  sandboxStoragePushDelayMs?: number;

  /**
   * How long saved extensions wait for the set an `?extensionSet=` link
   * names before they start without it; for tests.
   */
  linkedSetWaitMs?: number;

  /**
   * Tells which bundles were uploaded to Seed Bible's own storage, so their
   * uploader can be named instead of the storage's host (the app passes its
   * `CasualOSManager`).
   */
  fileRecords?: Pick<CasualOSManager, "getFileRecordName">;

  /**
   * Asks a signed-out user to sign in before a link installs an extension,
   * so the install is saved to their account. Settles once they've signed
   * in or closed the prompt; the install goes ahead either way.
   */
  requestSignIn?: () => Promise<unknown>;

  /**
   * Called when a link asks to add an extension from a website and this
   * build can't (see `linkedExtensionsSupported`), so the user is told
   * instead of nothing happening.
   */
  onLinkedExtensionsUnsupported?: () => void;

  /**
   * Shows an extension's page on the Extensions screen: after a widget link
   * without launch state installs or starts it, so the user sees where it
   * went.
   */
  openExtensionPage?: (extensionId: string) => void;

  /** Records an analytics event (the app passes `captureEvent`). */
  captureEvent?: (event: string, properties: Record<string, unknown>) => void;
}

/** What a running sandboxed extension may do, as Settings shows it. */
export interface SandboxPermissionSummary {
  required: SandboxPermission[];
  optional: SandboxPermission[];
  /** What the user has granted (required ones included). */
  granted: SandboxPermission[];
  network: string[];
  version: string | null;
  sourceHost: string;
  uploader?: SandboxUploader;
}

/**
 * Whether an extension runs sandboxed: every URL-loaded one does. Only
 * extensions compiled into the app from this repository run in the page.
 */
export function isSandboxedExtension(
  extension: Extension
): extension is UploadedExtension {
  return "url" in extension && typeof extension.url === "string";
}

/**
 * The extension with a third-party one's id prefixed by its source (see
 * `sourcedExtensionId`), so it can't share an id with an extension built
 * into the app or published from anywhere else. Null, with a warning, for one
 * whose URL isn't valid. Returns the same object when nothing changes.
 */
function withSourcedId<T extends Extension>(extension: T): T | null {
  if (!isSandboxedExtension(extension)) {
    return extension;
  }
  let id: string;
  try {
    id = sourcedExtensionId(extension.url, extension.meta.id);
  } catch {
    console.warn(
      `Ignoring extension '${extension.meta.id}': '${extension.url}' is not a valid URL.`
    );
    return null;
  }
  return id === extension.meta.id
    ? extension
    : { ...extension, meta: { ...extension.meta, id } };
}

/** `withSourcedId` for each of a set's extensions. */
function withSourcedIds(set: ExtensionSet): ExtensionSet {
  const extensions = set.extensions
    .map(withSourcedId)
    .filter((extension): extension is Extension => extension !== null);
  return extensions.every((extension, i) => extension === set.extensions[i])
    ? set
    : { ...set, extensions };
}

/**
 * Runtime type guard for `ExtensionModule`. The actual shape of a
 * dynamically-imported extension module can't be statically verified —
 * `uploaded.import()` and `import(url)` both resolve to whatever the
 * extension package actually exports — so this is checked at the call sites
 * that invoke an extension's default export.
 */
function isExtensionModule(value: unknown): value is ExtensionModule {
  return (
    typeof value === "object" &&
    value !== null &&
    "default" in value &&
    typeof (value as { default: unknown }).default === "function"
  );
}

/**
 * Runtime type guard for `ExtensionTranslation`, used by `isExtensionMeta`.
 */
function isExtensionTranslation(value: unknown): value is ExtensionTranslation {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as Partial<ExtensionTranslation>).title === "string" &&
    typeof (value as Partial<ExtensionTranslation>).description === "string"
  );
}

/**
 * Runtime type guard for `ExtensionMeta`, used by `isUploadedExtension`.
 */
function isExtensionMeta(value: unknown): value is ExtensionMeta {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const meta = value as Partial<ExtensionMeta>;
  if (typeof meta.id !== "string") {
    return false;
  }
  if (
    typeof meta.translations !== "object" ||
    meta.translations === null ||
    !isExtensionTranslation(meta.translations.en)
  ) {
    return false;
  }
  if (
    meta.dependencies !== undefined &&
    (!Array.isArray(meta.dependencies) ||
      !meta.dependencies.every((dep) => typeof dep === "string"))
  ) {
    return false;
  }
  if (meta.autoinstall !== undefined && typeof meta.autoinstall !== "boolean") {
    return false;
  }
  return true;
}

/**
 * Runtime type guard for `UploadedExtension` — the only `Extension` variant
 * that can survive a round-trip through `JSON.parse` (`ImportExtension.import`
 * is a function, which JSON can never carry), so this is what a fetched
 * `ExtensionSet`'s entries are checked against.
 */
function isUploadedExtension(value: unknown): value is UploadedExtension {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as Partial<UploadedExtension>).url === "string" &&
    isExtensionMeta((value as Partial<UploadedExtension>).meta)
  );
}

/**
 * Whether this build can add extensions from a link. Off in the iPhone and
 * Android apps: App Store review doesn't allow an app to run code it didn't
 * ship with and nobody reviewed (guideline 2.5.2), so those apps only offer
 * the built-in extensions. A function, not a constant, so tests can stub the
 * build mode.
 */
export function linkedExtensionsSupported(): boolean {
  return import.meta.env.MODE !== "native";
}

export { isExtensionSetUrl };

export function withResolvedMedia(
  meta: ExtensionMeta,
  setUrl: string
): ExtensionMeta {
  const { icon, screenshots, ...rest } = meta;
  const result: ExtensionMeta = { ...rest };
  const resolve = (src: string): string | undefined => {
    try {
      const resolved = new URL(src, setUrl).href;
      return isExtensionSetUrl(resolved) ? resolved : undefined;
    } catch {
      return undefined;
    }
  };
  if (typeof icon === "string") {
    const resolved = resolve(icon);
    if (resolved) {
      result.icon = resolved;
    }
  }
  if (
    Array.isArray(screenshots) &&
    screenshots.every(
      (entry) =>
        typeof entry === "object" &&
        entry !== null &&
        typeof entry.src === "string" &&
        (entry.caption === undefined || typeof entry.caption === "string")
    )
  ) {
    result.screenshots = screenshots
      .flatMap((entry) => {
        const src = resolve(entry.src);
        return src ? [{ ...entry, src }] : [];
      })
      .slice(0, MAX_SCREENSHOTS);
  }
  return result;
}

/**
 * `seed-bible-extension-scripts publish` keeps a set in a CasualOS data
 * record, so republishing updates it at the same link. Reading a record
 * over HTTP answers with the record wrapped in a result object.
 */
function unwrapRecordData(url: string, body: unknown): unknown {
  if (
    new URL(url).pathname === "/api/v2/records/data" &&
    typeof body === "object" &&
    body !== null &&
    (body as { success?: unknown }).success === true
  ) {
    return (body as { data?: unknown }).data;
  }
  return body;
}

/**
 * Runtime type guard for a fetched `ExtensionSet`. Used by
 * `discoverExtensionSet` to validate arbitrary JSON from a URL before
 * tracking it — `loadListTranslations` isn't checked since it's
 * function-valued and can never appear in real JSON, so a fetched set simply
 * never has it.
 */
export function isExtensionSet(value: unknown): value is ExtensionSet {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const set = value as Partial<ExtensionSet>;
  return (
    typeof set.id === "string" &&
    Array.isArray(set.extensions) &&
    set.extensions.every(isUploadedExtension)
  );
}

/**
 * Per-store metadata for the installed-extensions ID list: when each
 * currently-installed extension was installed, and when this store's ID list
 * was last mutated (an install or uninstall). Used by
 * `mergeInstalledExtensionIds` to tell "this ID is missing because it was
 * never installed here" apart from "this ID is missing because it was
 * uninstalled elsewhere after this store last had it" (see #1454) — a plain
 * union of the two ID sets can't distinguish those, so an uninstall on one
 * device would keep getting undone by a stale copy on another.
 */
export interface InstalledExtensionsMeta {
  installedAtMs: Record<string, number>;
  updatedAtMs: number;
}

export const emptyExtensionsMeta = (): InstalledExtensionsMeta => ({
  installedAtMs: {},
  updatedAtMs: 0,
});

export const parseExtensionsMeta = (
  value: unknown
): InstalledExtensionsMeta => {
  if (
    value &&
    typeof value === "object" &&
    typeof (value as Partial<InstalledExtensionsMeta>).updatedAtMs ===
      "number" &&
    typeof (value as Partial<InstalledExtensionsMeta>).installedAtMs ===
      "object"
  ) {
    const raw = (value as InstalledExtensionsMeta).installedAtMs;
    const installedAtMs: Record<string, number> = {};
    for (const [id, ts] of Object.entries(raw)) {
      if (typeof ts === "number") {
        installedAtMs[id] = ts;
      }
    }
    return {
      installedAtMs,
      updatedAtMs: (value as InstalledExtensionsMeta).updatedAtMs,
    };
  }
  return emptyExtensionsMeta();
};

export interface InstalledExtensionsStoreState {
  ids: Set<string>;
  meta: InstalledExtensionsMeta;
}

export interface MergedInstalledExtensions {
  ids: Set<string>;
  localMeta: InstalledExtensionsMeta;
  profileMeta: InstalledExtensionsMeta;
}

/**
 * Merges the installed-extension IDs saved in local storage with the ones
 * saved in the user's synced profile config.
 *
 * A plain union of the two ID sets (the previous behavior) can't tell "never
 * installed here" apart from "uninstalled elsewhere since this store last had
 * it" — so an uninstall on one device kept getting silently undone by a stale
 * copy of the ID on another (#1454). Instead, for an ID that's only on one
 * side, this compares that side's recorded install time for the ID against
 * the *other* side's `updatedAtMs` (the last time that store's ID list was
 * mutated, by any add or remove): if the other side was updated more
 * recently than this ID was installed, and still doesn't have it, that's
 * treated as an inferred deletion rather than reinstalled.
 *
 * An ID with no recorded install time (e.g. installed before this metadata
 * existed) is treated as installed "just now" for this comparison rather than
 * "long ago" — since `updatedAtMs` is a single scalar per store (bumped by
 * *any* add/remove, not per-extension), treating an unknown install time as
 * old could cause an unrelated, more recent change on the other side to
 * wrongly look like this specific ID was deleted there. This falls back to
 * today's safe adopt-it behavior for such IDs until they're installed or
 * uninstalled again post-fix, which gives them a real timestamp.
 */
export function mergeInstalledExtensionIds(
  local: InstalledExtensionsStoreState,
  profile: InstalledExtensionsStoreState,
  nowMs: number
): MergedInstalledExtensions {
  const resultIds = new Set<string>();
  const localMeta: InstalledExtensionsMeta = {
    installedAtMs: { ...local.meta.installedAtMs },
    updatedAtMs: local.meta.updatedAtMs,
  };
  const profileMeta: InstalledExtensionsMeta = {
    installedAtMs: { ...profile.meta.installedAtMs },
    updatedAtMs: profile.meta.updatedAtMs,
  };

  const allIds = new Set([...local.ids, ...profile.ids]);
  for (const id of allIds) {
    const inLocal = local.ids.has(id);
    const inProfile = profile.ids.has(id);

    if (inLocal && inProfile) {
      resultIds.add(id);
      continue;
    }

    if (inLocal && !inProfile) {
      const installedAt = local.meta.installedAtMs[id] ?? Infinity;
      const profileIsNewer =
        profile.meta.updatedAtMs > 0 && profile.meta.updatedAtMs >= installedAt;
      if (profileIsNewer) {
        // The profile was updated (and still doesn't have this ID) after it
        // was installed locally — infer it was uninstalled elsewhere.
        delete localMeta.installedAtMs[id];
        localMeta.updatedAtMs = nowMs;
        continue;
      }
      // The profile hasn't caught up yet — adopt the local install into it.
      resultIds.add(id);
      profileMeta.installedAtMs[id] = Number.isFinite(installedAt)
        ? installedAt
        : nowMs;
      profileMeta.updatedAtMs = nowMs;
      continue;
    }

    if (!inLocal && inProfile) {
      const installedAt = profile.meta.installedAtMs[id] ?? Infinity;
      const localIsNewer =
        local.meta.updatedAtMs > 0 && local.meta.updatedAtMs >= installedAt;
      if (localIsNewer) {
        delete profileMeta.installedAtMs[id];
        profileMeta.updatedAtMs = nowMs;
        continue;
      }
      resultIds.add(id);
      localMeta.installedAtMs[id] = Number.isFinite(installedAt)
        ? installedAt
        : nowMs;
      localMeta.updatedAtMs = nowMs;
      continue;
    }
  }

  return { ids: resultIds, localMeta, profileMeta };
}

function setsEqual<T>(a: Set<T>, b: Set<T>): boolean {
  return a.size === b.size && [...a].every((value) => b.has(value));
}

export function createExtensionManager(
  login: LoginManager,
  options: ExtensionManagerOptions = {}
) {
  const defaultExtensions = options.defaultExtensions ?? null;
  const knownExtensionsById = new Map<string, Extension>();
  const knownExtensionsSetsByExtensionId = new Map<string, ExtensionSet>();
  const installedExtensionIds = new Set<string>();
  const pendingInstallations = new Map<string, Promise<boolean>>();
  const fullTranslations = new WeakMap<
    object,
    Promise<ExtensionMeta["translations"]>
  >();

  /** Loads all caption and UI translations without installing the extension. */
  const loadExtensionTranslations = (
    extension: Extension
  ): Promise<ExtensionMeta["translations"]> => {
    const id = extension.meta.id;
    const source =
      extension.loadFullTranslations ?? extension.meta.translations;
    const cached = fullTranslations.get(source);
    if (cached) {
      return cached;
    }

    const pending = Promise.resolve()
      .then(() =>
        extension.loadFullTranslations
          ? extension.loadFullTranslations()
          : extension.meta.translations
      )
      .then((translations) => {
        addTranslations(id, translations);
        return translations;
      });
    fullTranslations.set(source, pending);
    pending.catch(() => {
      if (fullTranslations.get(source) === pending) {
        fullTranslations.delete(source);
      }
    });
    return pending;
  };
  // The extension ids an active customization wants installed (see
  // `reconcileInstalledExtensions`), or null when none is active. While set,
  // the viewer's own defaults and saved extensions are left alone.
  let scopedTargetIds: string[] | null = null;
  // The extension set links that customization offers extensions from.
  let scopedExtensionSetUrls: string[] = [];
  // Linked extensions the viewer said "Not now" to while the current
  // customization has been active. Reconciling skips them, or every change to
  // what the customization installs would ask again. Per visit, so they're
  // offered again next time; cleared when another customization goes active.
  const declinedIds = new Set<string>();
  let declineScope: string | null = null;
  // False until some extension set has been loaded. A customization can be
  // active from the very first render (the server resolved it), before the
  // app has loaded the catalog its ids refer to.
  let hasLoadedExtensionSet = false;
  // Whether `loadDefaultExtensions` ran while a customization was active and
  // so skipped the viewer's own defaults, which leaving it still owes them.
  let skippedDefaultLoad = false;

  // Custom settings panels extensions register for themselves, keyed by
  // extension id. Kept here (rather than on `ExtensionSettingsManager`) since
  // it's a property of the extension itself, like `meta.settings` — not of
  // any one viewer's saved values.
  const settingsPanelsSignal = signal<
    Record<string, ExtensionSettingsPanelRenderer>
  >({});

  const registerSettingsPanel = (
    extensionId: string,
    render: ExtensionSettingsPanelRenderer
  ): CleanupFunction => {
    settingsPanelsSignal.value = {
      ...settingsPanelsSignal.value,
      [extensionId]: render,
    };
    return () => {
      // A later registration for the same id (e.g. a reinstall) already
      // replaced this entry — only remove it if it's still the one we added.
      if (settingsPanelsSignal.value[extensionId] !== render) {
        return;
      }
      const next = { ...settingsPanelsSignal.value };
      delete next[extensionId];
      settingsPanelsSignal.value = next;
    };
  };

  /**
   * The localStorage key under which the IDs of the extensions that the user has
   * installed are persisted, so they can be re-loaded automatically on startup.
   */
  const INSTALLED_EXTENSIONS_STORAGE_KEY = "sb-installed-extensions";

  /**
   * Reads the set of persisted installed extension IDs from local storage.
   * Returns an empty set if nothing is stored or the stored value is invalid.
   */
  const readPersistedExtensionIds = (): Set<string> => {
    try {
      const raw = safeLocalStorage.getItem(INSTALLED_EXTENSIONS_STORAGE_KEY);
      if (!raw) {
        return new Set();
      }
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return new Set(parsed.filter((id) => typeof id === "string"));
      }
    } catch (err) {
      console.error("Failed to read persisted installed extensions:", err);
    }
    return new Set();
  };

  /** Writes the given set of installed extension IDs to local storage. */
  const writePersistedExtensionIds = (ids: Set<string>) => {
    try {
      safeLocalStorage.setItem(
        INSTALLED_EXTENSIONS_STORAGE_KEY,
        JSON.stringify([...ids])
      );
    } catch (err) {
      console.error("Failed to persist installed extensions:", err);
    }
  };

  /**
   * The key under which the IDs of the user's installed extensions are stored in
   * the user's profile config, so they sync to the account and are restored on
   * any device the user logs into.
   */
  const INSTALLED_EXTENSIONS_CONFIG_KEY = "installedExtensions";

  const INSTALLED_EXTENSIONS_META_STORAGE_KEY = "sb-installed-extensions-meta";

  /** Reads the installed-extensions sync metadata from local storage. */
  const readPersistedExtensionsMeta = (): InstalledExtensionsMeta => {
    try {
      const raw = safeLocalStorage.getItem(
        INSTALLED_EXTENSIONS_META_STORAGE_KEY
      );
      if (!raw) {
        return emptyExtensionsMeta();
      }
      return parseExtensionsMeta(JSON.parse(raw));
    } catch (err) {
      console.error(
        "Failed to read persisted installed-extensions metadata:",
        err
      );
      return emptyExtensionsMeta();
    }
  };

  /** Writes the given installed-extensions sync metadata to local storage. */
  const writePersistedExtensionsMeta = (meta: InstalledExtensionsMeta) => {
    try {
      safeLocalStorage.setItem(
        INSTALLED_EXTENSIONS_META_STORAGE_KEY,
        JSON.stringify(meta)
      );
    } catch (err) {
      console.error("Failed to persist installed-extensions metadata:", err);
    }
  };

  const INSTALLED_EXTENSIONS_META_CONFIG_KEY = "installedExtensionsMeta";

  /** Reads the installed-extensions sync metadata from the user's profile config. */
  const readProfileExtensionsMeta = (): InstalledExtensionsMeta =>
    parseExtensionsMeta(
      getProfileConfigValue(
        login.profile.value,
        INSTALLED_EXTENSIONS_META_CONFIG_KEY
      )
    );

  /**
   * Writes the given installed-extension IDs and their sync metadata to the
   * user's profile config in a single write (one `login.updateProfile`
   * call), rather than one write per key — the two always change together,
   * so there's no reason for them to reach the server as separate writes.
   */
  const writeProfileExtensionState = (
    ids: Set<string>,
    meta: InstalledExtensionsMeta
  ) => {
    saveProfileConfigValues(login, {
      [INSTALLED_EXTENSIONS_CONFIG_KEY]: [...ids],
      [INSTALLED_EXTENSIONS_META_CONFIG_KEY]: meta,
    });
  };

  /**
   * Waits for an in-flight profile load to settle, if the user is logged in
   * and the profile hasn't resolved yet. Without this, a read of
   * `login.profile.value` taken while the profile is still loading sees an
   * empty profile, and any merge computed from it (e.g. the installed
   * extensions list) then overwrites the real, not-yet-arrived profile data
   * once the pending write actually lands. Resolves synchronously (no
   * microtask hop) when the profile has already loaded or there's nothing to
   * wait for, so callers that don't need to wait aren't forced through an
   * extra async tick.
   */
  const awaitProfileLoaded = (): Promise<void> | void => {
    if (login.userId.value && !login.profile.value && login.profilePromise) {
      return login.profilePromise.then(
        () => undefined,
        () => undefined
      );
    }
  };

  /**
   * Reads the set of installed extension IDs from the logged-in user's profile
   * config. Returns an empty set when logged out, the profile hasn't loaded yet,
   * or the stored value isn't a string array.
   */
  const readProfileExtensionIds = (): Set<string> => {
    const value = getProfileConfigValue(
      login.profile.value,
      INSTALLED_EXTENSIONS_CONFIG_KEY
    );
    if (Array.isArray(value)) {
      return new Set(value.filter((id) => typeof id === "string"));
    }
    return new Set();
  };

  /**
   * The localStorage key under which the IDs of extensions that the
   * `autoinstall` reconciliation in `loadDefaultExtensions` has already acted
   * on are persisted. This is distinct from `INSTALLED_EXTENSIONS_STORAGE_KEY`:
   * that set tracks what's *currently* installed and shrinks on uninstall,
   * while this one only ever grows — it exists so `loadDefaultExtensions`
   * doesn't force-reinstall an `autoinstall: true` extension the user has
   * already uninstalled once, while still auto-installing it the first time
   * for anyone who's never seen it (e.g. a new default extension added in a
   * later release, for existing users).
   */
  const AUTOINSTALL_HANDLED_STORAGE_KEY = "sb-autoinstall-handled-extensions";

  /** Reads the persisted "autoinstall handled" ID set from local storage. */
  const readPersistedHandledExtensionIds = (): Set<string> => {
    try {
      const raw = safeLocalStorage.getItem(AUTOINSTALL_HANDLED_STORAGE_KEY);
      if (!raw) {
        return new Set();
      }
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return new Set(parsed.filter((id) => typeof id === "string"));
      }
    } catch (err) {
      console.error("Failed to read persisted handled extensions:", err);
    }
    return new Set();
  };

  /** Writes the given "autoinstall handled" ID set to local storage. */
  const writePersistedHandledExtensionIds = (ids: Set<string>) => {
    try {
      safeLocalStorage.setItem(
        AUTOINSTALL_HANDLED_STORAGE_KEY,
        JSON.stringify([...ids])
      );
    } catch (err) {
      console.error("Failed to persist handled extensions:", err);
    }
  };

  /**
   * The key under which the "autoinstall handled" ID set is mirrored into the
   * user's profile config, so a returning user doesn't have an `autoinstall`
   * extension they uninstalled on one device reinstalled on another.
   */
  const AUTOINSTALL_HANDLED_CONFIG_KEY = "autoinstallHandledExtensions";

  /** Reads the "autoinstall handled" ID set from the user's profile config. */
  const readProfileHandledExtensionIds = (): Set<string> => {
    const value = getProfileConfigValue(
      login.profile.value,
      AUTOINSTALL_HANDLED_CONFIG_KEY
    );
    if (Array.isArray(value)) {
      return new Set(value.filter((id) => typeof id === "string"));
    }
    return new Set();
  };

  /** Writes the given "autoinstall handled" ID set to the user's profile config. */
  const writeProfileHandledExtensionIds = (ids: Set<string>) => {
    saveProfileConfigValue(login, AUTOINSTALL_HANDLED_CONFIG_KEY, [...ids]);
  };

  /**
   * Where each installed third-party extension came from: the URL of the
   * `ExtensionSet` it was discovered in, by extension id. The app's own set
   * is always loaded, but a discovered one is forgotten on reload, so
   * without this an installed extension would be skipped as unknown the
   * next time the page loads. Kept on the device and in the profile config,
   * like the installed ids themselves.
   */
  const EXTENSION_SOURCES_STORAGE_KEY = "sb-extension-sources";
  const EXTENSION_SOURCES_CONFIG_KEY = "extensionSources";

  /** The set each discovered extension was found in, this visit. */
  const discoveredSetUrlById = new Map<string, string>();
  /**
   * Every extension each set was found to contain, this visit. Kept apart
   * from `discoveredSetUrlById`, which only remembers the last set an id was
   * seen in, so two sets that share an extension both still list it.
   */
  const discoveredIdsBySetUrl = new Map<string, Set<string>>();

  // The page's address as it was opened: the set an `?extensionSet=` link
  // names, and the launch state its `launch-<id>` parameters carry.
  const openedHref =
    typeof window === "undefined" || import.meta.env.SSR
      ? null
      : window.location.href;
  const linkedSetUrl = openedHref
    ? new URL(openedHref).searchParams.get("extensionSet")
    : null;
  const launchStates = createLaunchStates(openedHref);

  /**
   * The other ids a link may name an extension by: the id it declares, but
   * only when it's in the set the link names, the same rule as for
   * `autoinstall-<id>` (see `loadLinkedExtensionSet`).
   */
  const linkAliases = (extensionId: string): string[] => {
    const declaredId = splitSourcedExtensionId(extensionId)?.declaredId;
    return declaredId &&
      linkedSetUrl !== null &&
      discoveredIdsBySetUrl.get(linkedSetUrl)?.has(extensionId)
      ? [declaredId]
      : [];
  };

  // The set an `?extensionSet=` link names, fetched once per visit. Saved
  // extensions wait for it before they start, so one that's in it as well
  // (perhaps saved from another copy of the set) is known to be, and takes
  // launch state the link names by its declared id.
  let linkedSetDiscovery: Promise<ExtensionSet | null> | null = null;
  const discoverLinkedSet = (): Promise<ExtensionSet | null> => {
    if (!linkedSetUrl || !linkedExtensionsSupported()) {
      return Promise.resolve(null);
    }
    linkedSetDiscovery ??= discoverExtensionSet(linkedSetUrl);
    return linkedSetDiscovery;
  };

  /**
   * Waits for the linked set, but not for long: any website can publish a
   * link, and a server that never answers mustn't keep the user's own
   * extensions from starting. One that starts first misses state the link
   * names by its declared id, which `loadLinkedExtensionSet` then drops with
   * a warning.
   */
  const waitForLinkedSet = async (): Promise<void> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      discoverLinkedSet(),
      new Promise<void>((resolve) => {
        timer = setTimeout(
          resolve,
          options.linkedSetWaitMs ?? LINKED_SET_WAIT_MS
        );
      }),
    ]);
    clearTimeout(timer);
  };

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
    return {
      ...local,
      ...parseExtensionSources(
        getProfileConfigValue(login.profile.value, EXTENSION_SOURCES_CONFIG_KEY)
      ),
    };
  };

  const writeExtensionSources = (sources: Record<string, string>) => {
    try {
      safeLocalStorage.setItem(
        EXTENSION_SOURCES_STORAGE_KEY,
        JSON.stringify(sources)
      );
    } catch (err) {
      console.error("Failed to persist extension sources:", err);
    }
    if (login.userId.peek()) {
      saveProfileConfigValue(login, EXTENSION_SOURCES_CONFIG_KEY, sources);
    }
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

  /** Records that the extension with the given ID has been installed. */
  const persistInstalledExtensionId = (id: string): void | Promise<void> => {
    const now = Date.now();
    const discoveredAt = discoveredSetUrlById.get(id);
    if (discoveredAt) {
      void Promise.resolve(awaitProfileLoaded()).then(() =>
        updateExtensionSource(id, discoveredAt)
      );
    }
    const ids = readPersistedExtensionIds();
    if (!ids.has(id)) {
      ids.add(id);
      writePersistedExtensionIds(ids);
      const localMeta = readPersistedExtensionsMeta();
      localMeta.installedAtMs[id] = now;
      localMeta.updatedAtMs = now;
      writePersistedExtensionsMeta(localMeta);
    }

    // Mirror the install into the user's profile config so it follows them
    // across devices. Reads the profile set independently of local storage in
    // case the two have diverged.
    const mirrorToProfile = () => {
      const profileIds = readProfileExtensionIds();
      if (!profileIds.has(id)) {
        profileIds.add(id);
        const profileMeta = readProfileExtensionsMeta();
        profileMeta.installedAtMs[id] = now;
        profileMeta.updatedAtMs = now;
        writeProfileExtensionState(profileIds, profileMeta);
      }
    };

    // Wait for the profile load first when it's still in flight, so this
    // doesn't compute against an empty profile and clobber the real list.
    // When the profile has already loaded, run synchronously — most call
    // sites don't await this, and deferring the write through an extra
    // microtask would make it observable a tick later than the caller.
    const pendingLoad = awaitProfileLoaded();
    if (!pendingLoad) {
      mirrorToProfile();
      return;
    }
    return pendingLoad.then(mirrorToProfile);
  };

  /** Removes the extension with the given ID from the persisted set. */
  const forgetInstalledExtensionId = (id: string): void | Promise<void> => {
    const now = Date.now();
    void Promise.resolve(awaitProfileLoaded()).then(() =>
      updateExtensionSource(id, null)
    );
    const ids = readPersistedExtensionIds();
    if (ids.delete(id)) {
      writePersistedExtensionIds(ids);
      const localMeta = readPersistedExtensionsMeta();
      delete localMeta.installedAtMs[id];
      localMeta.updatedAtMs = now;
      writePersistedExtensionsMeta(localMeta);
    }

    const forgetFromProfile = () => {
      const profileIds = readProfileExtensionIds();
      if (profileIds.delete(id)) {
        const profileMeta = readProfileExtensionsMeta();
        delete profileMeta.installedAtMs[id];
        profileMeta.updatedAtMs = now;
        writeProfileExtensionState(profileIds, profileMeta);
      }
    };

    const pendingLoad = awaitProfileLoaded();
    if (!pendingLoad) {
      forgetFromProfile();
      return;
    }
    return pendingLoad.then(forgetFromProfile);
  };

  /**
   * Records that the `autoinstall` reconciliation has handled the extension
   * with the given ID, so `loadDefaultExtensions` won't force-reinstall it
   * again on a later load. Used directly (rather than via the batch write in
   * `loadDefaultExtensions`) by `unloadExtension`, since extensions that are
   * only ever force-installed as a dependency never
   * carry `autoinstall: true` themselves and so never pass through that
   * batch write at all — this is the only place their uninstall gets
   * recorded into the handled set.
   */
  const persistHandledExtensionId = (id: string): void | Promise<void> => {
    const ids = readPersistedHandledExtensionIds();
    if (!ids.has(id)) {
      ids.add(id);
      writePersistedHandledExtensionIds(ids);
    }

    const mirrorToProfile = () => {
      const profileIds = readProfileHandledExtensionIds();
      if (!profileIds.has(id)) {
        profileIds.add(id);
        writeProfileHandledExtensionIds(profileIds);
      }
    };

    const pendingLoad = awaitProfileLoaded();
    if (!pendingLoad) {
      mirrorToProfile();
      return;
    }
    return pendingLoad.then(mirrorToProfile);
  };

  const computeExtensions = (): ExtensionListEntry[] => {
    const knownExtensionPackages = knownExtensionsById;
    const registeredExtensions =
      ExtensionInitalizer.getInstance().listRegisteredExtensions();
    const allExtensionIds = union(
      Array.from(knownExtensionPackages.keys()),
      registeredExtensions.map((ext) => ext.id)
    );

    return allExtensionIds.map((id) => ({
      id,
      extension: knownExtensionPackages.get(id) ?? null,
      extensionSet: knownExtensionsSetsByExtensionId.get(id) ?? null,
      registration: registeredExtensions.find((ext) => ext.id === id) ?? null,
      installed:
        installedExtensionIds.has(id) ||
        ExtensionInitalizer.getInstance().isExtensionRegistered(id),
      pendingInstallation: pendingInstallations.has(id),
    }));
  };

  const extensionsSignal = signal<ExtensionListEntry[]>([]);
  const refreshExtensionsSignal = () => {
    extensionsSignal.value = computeExtensions();
  };

  // Fetching list strings is a client-only concern, for two reasons. The
  // Settings extensions list is never server-rendered and English is already
  // inline as the fallback, so there is nothing for the server to gain. More
  // importantly `i18n` is the process-wide i18next singleton while this factory
  // runs once per SSR request (`entry-ssr.tsx` → `createSeedBibleState` →
  // here), so on the server both the listener below and the fetch would be
  // per-request writes to state shared by every request — the listener in
  // particular would accumulate for the life of the process.
  const fetchesListTranslations = !import.meta.env.SSR;

  // Sets whose list strings are fetched per language, kept so a later language
  // change can re-fetch for the new one. Nothing removes from this today
  // because there is no path that untracks a set; if one is added, it should
  // delete from here too, or the handler below will keep re-fetching for sets
  // that no longer matter.
  const setsWithListTranslations = new Set<ExtensionSet>();

  /**
   * Registers the extensions list's `title`/`description` for one language.
   *
   * Sets that ship their strings inline (uploaded extensions) already had them
   * registered by the caller; this only covers sets that defer them to a
   * per-language chunk. A set with nothing for `language` is skipped, leaving
   * the list to fall back to each extension's id, which is what
   * `SettingsPage` already renders via `defaultValue`.
   */
  const loadListTranslationsForLanguage = async (
    set: ExtensionSet,
    language: string
  ): Promise<void> => {
    const load = set.loadListTranslations?.[language];
    if (!load) {
      return;
    }
    try {
      const translations = await load();
      for (const [extensionId, translation] of Object.entries(translations)) {
        addTranslations(extensionId, { [language]: translation });
      }
      refreshExtensionsSignal();
    } catch (err) {
      // A missing chunk must not take the Settings page down with it — the
      // list still renders, just with ids instead of titles.
      console.error(
        `Failed to load extension list translations for '${language}'.`,
        err
      );
    }
  };

  if (fetchesListTranslations) {
    i18n.on("languageChanged", (language: string) => {
      for (const set of setsWithListTranslations) {
        void loadListTranslationsForLanguage(set, language);
      }
    });
  }

  const trackExtensionSet = (set: ExtensionSet) => {
    for (const extension of set.extensions) {
      knownExtensionsById.set(extension.meta.id, extension);
    }
    if (fetchesListTranslations && set.loadListTranslations) {
      setsWithListTranslations.add(set);
      void loadListTranslationsForLanguage(set, i18n.language);
    }
    refreshExtensionsSignal();
  };

  const isSatisfiedDependency = (id: string) => {
    const initializer = ExtensionInitalizer.getInstance();
    return (
      installedExtensionIds.has(id) || initializer.isExtensionRegistered(id)
    );
  };

  // /**
  //  * Loads the given extension package by installing it from the provided record name and address. If the installation is successful, the extension ID will be added to the set of installed extensions and an "onExtensionInstalled" event will be shouted with the extension ID as a parameter.
  //  * @param id The ID of the extension to install.
  //  * @param recordName The name of the record that the extension package is stored in.
  //  * @param address The address of the extension package to install.
  //  */
  // const loadExtensionFromPackage = async (
  //   id: string,
  //   recordName: string,
  //   address: string
  // ) => {
  //   if (isSatisfiedDependency(id)) {
  //     return true;
  //   }

  //   try {
  //     const result = await os.installPackage(recordName, address);
  //     if (result.success) {
  //       installedExtensionIds.add(id);
  //      refreshExtensionsSignal();
  //       shout("onExtensionInstalled", id);
  //       console.log(`Successfully installed extension: ${id}`);
  //       return true;
  //     } else {
  //     refreshExtensionsSignal();
  //       console.error(`Failed to install extension ${id}:`, result);
  //       return false;
  //     }
  //   } catch (err) {
  //   refreshExtensionsSignal();
  //     console.error("Failed to install extension:", id, err);
  //     return false;
  //   }
  // };

  /**
   * The localStorage key and profile config key under which the user's
   * grants to sandboxed extensions are kept, so an installed extension
   * reloads without asking again, on this device and on others.
   */
  const EXTENSION_GRANTS_STORAGE_KEY = "sb-extension-grants";
  const EXTENSION_GRANTS_CONFIG_KEY = "extensionGrants";

  const readExtensionGrants = async (): Promise<ExtensionGrants> => {
    await awaitProfileLoaded();
    let local: ExtensionGrants = {};
    try {
      local = parseExtensionGrants(
        JSON.parse(
          safeLocalStorage.getItem(EXTENSION_GRANTS_STORAGE_KEY) ?? "{}"
        )
      );
    } catch (err) {
      console.error("Failed to read extension grants:", err);
    }
    const profile = parseExtensionGrants(
      getProfileConfigValue(login.profile.value, EXTENSION_GRANTS_CONFIG_KEY)
    );
    return mergeExtensionGrants(local, profile);
  };

  const saveExtensionGrant = async (
    id: string,
    entry: ExtensionGrants[string]
  ) => {
    const grants = { ...(await readExtensionGrants()), [id]: entry };
    try {
      safeLocalStorage.setItem(
        EXTENSION_GRANTS_STORAGE_KEY,
        JSON.stringify(grants)
      );
    } catch (err) {
      console.error("Failed to persist extension grants:", err);
    }
    await saveProfileConfigValue(login, EXTENSION_GRANTS_CONFIG_KEY, grants);
  };

  /** What each running sandboxed extension may do, for Settings. */
  const sandboxPermissionsSignal = signal<
    Record<string, SandboxPermissionSummary>
  >({});
  const sandboxedExtensions = new Map<
    string,
    { setGranted: (granted: SandboxPermission[]) => Promise<void> }
  >();
  // Each extension's `sb.storage`, kept across restarts (a Settings change)
  // so writes waiting to sync aren't dropped.
  const sandboxStorages = new Map<string, SandboxStorage>();

  const storageFor = (id: string) => {
    let storage = sandboxStorages.get(id);
    if (!storage) {
      storage = createSandboxStorage({
        extensionId: id,
        login,
        records: options.records,
        pushDelayMs: options.sandboxStoragePushDelayMs,
      });
      sandboxStorages.set(id, storage);
    }
    return storage;
  };

  /**
   * Stops a sandboxed extension without uninstalling it. Its storage stops
   * syncing once anything waiting has been sent.
   */
  const stopSandboxedExtension = (id: string) => {
    const storage = sandboxStorages.get(id);
    sandboxStorages.delete(id);
    void storage?.dispose();
    sandboxedExtensions.delete(id);
    const { [id]: _removed, ...rest } = sandboxPermissionsSignal.peek();
    sandboxPermissionsSignal.value = rest;
    unregisterExtension(id);
  };

  /**
   * Grants or takes back one of a running sandboxed extension's optional
   * permissions, as the user chose in Settings, and restarts it so it runs
   * with exactly that set. Required permissions can't be taken back short
   * of uninstalling. Taking one back also takes back anything that includes
   * it (taking back reading highlights takes back writing them too).
   * Resolves false if there's nothing to change.
   */
  const setOptionalPermission = async (
    id: string,
    permission: SandboxPermission,
    enabled: boolean
  ): Promise<boolean> => {
    const summary = sandboxPermissionsSignal.peek()[id];
    const running = sandboxedExtensions.get(id);
    if (!summary || !running || !summary.optional.includes(permission)) {
      return false;
    }
    const next = enabled
      ? [...new Set([...summary.granted, permission])]
      : summary.granted.filter(
          (p) =>
            p !== permission &&
            !(SANDBOX_PERMISSION_INFO[p].implies ?? []).includes(permission)
        );
    if (
      next.length === summary.granted.length &&
      next.every((p) => summary.granted.includes(p))
    ) {
      return false;
    }
    await running.setGranted(next);
    return true;
  };

  // One consent dialog at a time, in the order they were asked for.
  let consentQueue: Promise<unknown> = Promise.resolve();
  /**
   * Who uploaded a bundle in Seed Bible's own storage, which names the
   * account it's stored under. Undefined for one hosted anywhere else, or
   * when that can't be told; the host is shown instead.
   */
  const describeUploader = async (
    url: string
  ): Promise<SandboxUploader | undefined> => {
    if (!options.fileRecords) {
      return undefined;
    }
    try {
      const recordName = await options.fileRecords.getFileRecordName(url);
      if (!recordName) {
        return undefined;
      }
      const profile = await login.getPublicProfile(recordName).catch((err) => {
        console.warn(`Could not load the profile for ${recordName}:`, err);
        return null;
      });
      return {
        userId: recordName,
        name: profile?.name?.trim() || null,
        pictureUrl: profile?.pictureUrl || null,
      };
    } catch (err) {
      console.warn(`Could not tell who uploaded '${url}':`, err);
      return undefined;
    }
  };

  const askSandboxConsent: SandboxConsentHandler = (request) => {
    const handler = options.requestSandboxConsent;
    if (!handler) {
      console.error(
        `Can't install extension '${request.extensionId}': there's no way to ask for its permissions here.`
      );
      return Promise.resolve(false);
    }
    const answer = consentQueue.then(() => handler(request));
    consentQueue = answer.catch(() => {});
    return answer.catch((err) => {
      console.error("The extension consent dialog failed:", err);
      return false;
    });
  };

  /**
   * Installs a URL-loaded extension into its sandbox: checks its manifest,
   * downloads and verifies its bundle, asks the user for whatever an earlier
   * grant doesn't cover, and registers it so the usual install/uninstall
   * bookkeeping applies. Its `init` starts the sandbox session; uninstalling
   * runs the session's cleanup, which removes everything it registered.
   */
  const installSandboxedExtension = async (
    uploaded: UploadedExtension,
    translations: ExtensionMeta["translations"]
  ): Promise<boolean> => {
    const extensionId = uploaded.meta.id;
    const fail = (reason: unknown) => {
      console.error(`Failed to install extension '${extensionId}':`, reason);
      refreshExtensionsSignal();
      return false;
    };
    if (typeof document === "undefined") {
      return false;
    }
    const parsed = parseSandboxManifest(uploaded.meta);
    if (!parsed.ok) {
      return fail(parsed.error);
    }
    const { manifest } = parsed;

    let source: string;
    let sourceHost: string;
    try {
      source = extensionSource(uploaded.url);
      sourceHost = new URL(uploaded.url).host;
    } catch {
      return fail(`'${uploaded.url}' is not a valid URL.`);
    }

    // Looked up alongside the bundle, and only waited for to ask the user.
    const uploaderPromise = describeUploader(uploaded.url);
    let uploader: SandboxUploader | undefined;

    let code: string;
    try {
      code = await fetchSandboxBundle(uploaded.url, manifest.integrity);
    } catch (err) {
      return fail(err);
    }

    const translation = translations[i18n.language] ?? translations.en;
    const consentBase = {
      extensionId,
      title: translation.title,
      description: translation.description,
      sourceHost,
      version: manifest.version,
      icon: uploaded.meta.icon,
    };
    const askConsent = async (
      request: Omit<SandboxConsentRequest, keyof typeof consentBase>
    ) =>
      askSandboxConsent({
        ...consentBase,
        uploader: await uploaderPromise,
        ...request,
      });
    const previous = activeGrant((await readExtensionGrants())[extensionId]);
    const missing = missingFromGrant(previous, manifest, source);
    // Optional permissions the user granted before, that this version still
    // lists. An update keeps them; one from another source has none.
    const keptOptional =
      previous?.source === source
        ? manifest.optionalPermissions.filter((p) =>
            previous.permissions.includes(p)
          )
        : [];
    let granted: SandboxPermission[] = [
      ...manifest.permissions,
      ...keptOptional,
    ];
    if (
      !previous ||
      previous.source !== source ||
      missing.permissions.length > 0 ||
      missing.network.length > 0
    ) {
      const agreed = await askConsent({
        reason: previous?.source === source ? "update" : "install",
        permissions: manifest.permissions,
        network: manifest.network,
        newPermissions: missing.permissions,
        newNetwork: missing.network,
        optionalPermissions: manifest.optionalPermissions.filter(
          (p) => !keptOptional.includes(p)
        ),
      });
      if (!agreed) {
        if (scopedTargetIds !== null) {
          declinedIds.add(extensionId);
        }
        console.info(`Installing extension '${extensionId}' was declined.`);
        refreshExtensionsSignal();
        return false;
      }
      await saveExtensionGrant(extensionId, {
        permissions: granted,
        network: manifest.network,
        version: manifest.version,
        source,
        grantedAtMs: Date.now(),
      });
    }

    /**
     * Asks the user for optional permissions the running extension wants,
     * and adds them to its saved grant if they agree.
     */
    const requestPermissions = async (
      permissions: SandboxPermission[]
    ): Promise<boolean> => {
      const agreed = await askConsent({
        reason: "request",
        permissions,
        network: [],
        newPermissions: permissions,
        newNetwork: [],
        optionalPermissions: [],
        alreadyAllowed: { permissions: granted, network: manifest.network },
      });
      // Uninstalled while the dialog was open: nothing left to grant to.
      if (!agreed || !installedExtensionIds.has(extensionId)) {
        return false;
      }
      granted = [...new Set([...granted, ...permissions])];
      await saveGranted();
      return true;
    };

    const saveGranted = async () => {
      const current = activeGrant((await readExtensionGrants())[extensionId]);
      await saveExtensionGrant(extensionId, {
        permissions: granted,
        network: current?.network ?? manifest.network,
        version: current?.version ?? manifest.version,
        source: current?.source ?? source,
        grantedAtMs: Date.now(),
      });
      publishPermissions();
    };

    const publishPermissions = () => {
      sandboxPermissionsSignal.value = {
        ...sandboxPermissionsSignal.peek(),
        [extensionId]: {
          required: manifest.permissions,
          optional: manifest.optionalPermissions,
          granted,
          network: manifest.network,
          version: manifest.version,
          sourceHost,
          uploader,
        },
      };
    };

    // Settings shows the host until the uploader is known.
    void uploaderPromise.then((found) => {
      uploader = found;
      if (found && sandboxPermissionsSignal.peek()[extensionId]) {
        publishPermissions();
      }
    });

    const start = () =>
      registerExtension({
        id: extensionId,
        init: function* (context: SeedBibleState) {
          const session = startSandboxSession({
            extensionId,
            title: translation.title,
            translations,
            // Taken, so a restart later in this visit doesn't get it again.
            launchState: launchStates.take(
              extensionId,
              linkAliases(extensionId)
            ),
            granted,
            optional: manifest.optionalPermissions,
            requestPermissions,
            network: manifest.network,
            code,
            context,
            connector: options.sandboxFrameConnector,
            storage: storageFor(extensionId),
            heartbeatIntervalMs: options.sandboxHeartbeatIntervalMs,
            // Stopped for the rest of the visit, but still installed: the
            // next page load starts it again.
            onUnresponsive: () => {
              context.app.toast(
                context.i18n.t("extension-stopped-responding", {
                  name: translation.title,
                })
              );
              stopSandboxedExtension(extensionId);
            },
          });
          yield () => session.destroy();
          return {};
        },
      });

    sandboxedExtensions.set(extensionId, {
      setGranted: async (next) => {
        granted = next;
        await saveGranted();
        // Restarted, so every frame starts over with exactly the new set.
        unregisterExtension(extensionId);
        start();
      },
    });
    publishPermissions();
    start();
    installedExtensionIds.add(extensionId);
    refreshExtensionsSignal();
    console.log(`Successfully installed sandboxed extension: ${extensionId}`);
    return true;
  };

  /**
   * Loads the given extension, along with its dependencies if they are not already registered. If a dependency is not registered but is included in the known extensions map, then it will be loaded first. Circular dependencies are detected and will cause the loading to fail.
   * @param uploaded The extension to load.
   * @param installStack The stack of extensions currently being installed in the chain of dependencies. This is used to detect circular dependencies and should not be provided when calling this function externally.
   */
  const loadExtension = async (
    uploaded: Extension,
    installStack: Set<string> = new Set(),
    options?: { persist?: boolean }
  ) => {
    const sourced = withSourcedId(uploaded);
    if (!sourced) {
      return false;
    }
    uploaded = sourced;
    const extensionId = uploaded.meta.id;
    knownExtensionsById.set(extensionId, uploaded);
    refreshExtensionsSignal();

    if (pendingInstallations.has(extensionId)) {
      return pendingInstallations.get(extensionId)!;
    }

    const installationPromise = (async () => {
      if (isSatisfiedDependency(extensionId)) {
        return true;
      }

      if (installStack.has(extensionId)) {
        console.error(
          `Failed to install extension '${extensionId}': circular dependency detected in extension package metadata.`
        );
        return false;
      }

      installStack.add(extensionId);

      if (isSandboxedExtension(uploaded)) {
        const translations = await loadExtensionTranslations(uploaded);
        const installed = await installSandboxedExtension(
          uploaded,
          translations
        );
        installStack.delete(extensionId);
        return installed;
      }

      const dependencies = uploaded.meta.dependencies ?? [];
      for (const dependencyId of dependencies) {
        if (isSatisfiedDependency(dependencyId)) {
          continue;
        }

        const dependency = knownExtensionsById.get(dependencyId);
        if (!dependency) {
          installStack.delete(extensionId);
          console.error(
            `Failed to install extension '${extensionId}': dependency '${dependencyId}' is not registered and was not found in loaded extension sets.`
          );
          return false;
        }

        const loadedDependency = await loadExtension(
          dependency,
          installStack,
          options
        );
        if (!loadedDependency) {
          installStack.delete(extensionId);
          console.error(
            "Failed to install extension:",
            extensionId,
            "- dependency failed to load:",
            dependencyId
          );
          return false;
        }
      }

      await loadExtensionTranslations(uploaded);

      if ("import" in uploaded && uploaded.import) {
        try {
          const mod: unknown = await uploaded.import();
          if (!isExtensionModule(mod)) {
            console.error(
              `Failed to install extension '${extensionId}': its module does not \`export default\` a function. Extensions must export a default function that triggers registration when called.`
            );
            installStack.delete(extensionId);
            return false;
          }
          const initializer = ExtensionInitalizer.getInstance();
          await initializer.runAsExtension(extensionId, () => mod.default());
          if (!initializer.isExtensionRegistered(extensionId)) {
            console.error(
              `Failed to install extension '${extensionId}': it finished without registering. Its default export must call registerExtension({ id: '${extensionId}', ... }).`
            );
            installStack.delete(extensionId);
            return false;
          }
        } catch (err) {
          // It may have registered under its own id before failing.
          unregisterExtension(extensionId);
          installStack.delete(extensionId);
          console.error("Failed to install extension:", extensionId, err);
          return false;
        }
        installStack.delete(extensionId);
        return true;
      } else {
        console.warn(
          "Extension package is missing installation information (url for package installation). Marking as installed without actually installing:",
          uploaded
        );
      }
      installStack.delete(extensionId);
      return true;
    })();

    pendingInstallations.set(extensionId, installationPromise);
    refreshExtensionsSignal();
    try {
      const result = await installationPromise;
      if (result && options?.persist !== false) {
        await persistInstalledExtensionId(extensionId);
      }
      return result;
    } finally {
      pendingInstallations.delete(extensionId);
      refreshExtensionsSignal();
    }
  };

  /**
   * Loads the extensions from the given extension set.
   * @param set The extension set to load.
   * @param filter The filter function to determine which extensions within the set should be loaded. By default, all extensions in the set will be loaded.
   * @returns A map of the id of each extension that matched `filter` to whether its install succeeded.
   */
  const loadExtensionSet = async (
    set: ExtensionSet,
    filter: (ext: Extension) => boolean = () => true
  ): Promise<Map<string, boolean>> => {
    set = withSourcedIds(set);
    trackExtensionSet(set);
    hasLoadedExtensionSet = true;

    const idsAndPromises: [string, Promise<boolean>][] = [];
    for (const ext of set.extensions) {
      knownExtensionsById.set(ext.meta.id, ext);
      knownExtensionsSetsByExtensionId.set(ext.meta.id, set);
      addTranslations(ext.meta.id, ext.meta.translations);
      refreshExtensionsSignal();
      if (!filter(ext)) {
        continue;
      }
      idsAndPromises.push([ext.meta.id, loadExtension(ext)]);
    }

    const results = await Promise.all(idsAndPromises.map(([, p]) => p));
    const successCount = results.filter((r) => r).length;
    console.log(
      `Finished loading extension set '${set.id}'. Successfully loaded ${successCount} out of ${set.extensions.length} extensions.`
    );
    // shout("onExtensionSetLoaded", set.id);

    return new Map(idsAndPromises.map(([id], index) => [id, results[index]!]));
  };

  /**
   * Fetches an `ExtensionSet` published as JSON at `url` (see
   * `seed-bible-extension-scripts publish`) and tracks its extensions —
   * `loadExtensionSet(set, () => false)`'s existing "list but don't install"
   * behavior — so they show up in the extensions list as available, the same
   * way this app's own bundled set does. Returns the fetched set on success,
   * or `null` (logging why) if the URL doesn't respond, isn't JSON, or isn't
   * shaped like a real `ExtensionSet` — a set's entries must all be
   * `UploadedExtension`s (`{ url, meta }`), since `ImportExtension.import` is
   * a function and can never come from real JSON.
   */
  const discoverExtensionSet = async (
    url: string
  ): Promise<ExtensionSet | null> => {
    // Covers every way in: Settings, `?extensionSet=` links, and the sources
    // remembered from installs on the website, which stay saved (and come
    // back there) but aren't loaded here.
    if (!linkedExtensionsSupported()) {
      return null;
    }
    if (!isExtensionSetUrl(url)) {
      console.error(
        `Failed to discover extension set at '${url}': only https: URLs (or http://localhost while developing) can be added.`
      );
      return null;
    }
    try {
      const response = await fetch(url, {
        credentials: "omit",
        signal: AbortSignal.timeout?.(EXTENSION_SET_FETCH_TIMEOUT_MS),
      });
      if (!response.ok) {
        console.error(
          `Failed to discover extension set at '${url}': ${response.status} ${response.statusText}`
        );
        return null;
      }

      const data = unwrapRecordData(url, await response.json());
      if (!isExtensionSet(data)) {
        console.error(
          `Failed to discover extension set at '${url}': the fetched JSON is not a valid ExtensionSet.`
        );
        return null;
      }

      // Bundle and media URLs may be relative to the set, so a
      // folder from `seed-bible-extension-scripts package` works wherever
      // it's hosted.
      const set = withSourcedIds({
        ...data,
        extensions: data.extensions.map((extension) =>
          "url" in extension
            ? {
                ...extension,
                url: new URL(extension.url, url).href,
                meta: withResolvedMedia(extension.meta, url),
              }
            : extension
        ),
      });
      for (const extension of set.extensions) {
        discoveredSetUrlById.set(extension.meta.id, url);
      }
      discoveredIdsBySetUrl.set(
        url,
        new Set(set.extensions.map((extension) => extension.meta.id))
      );
      await loadExtensionSet(set, () => false);
      return set;
    } catch (err) {
      console.error("Failed to discover extension set:", url, err);
      return null;
    }
  };

  // One fetch per link per visit for the sets a customization links to,
  // since the customization's extensions are reconciled again on every
  // change to what it installs. A failed fetch is forgotten, so a later
  // reconcile tries it again.
  const customizationSetDiscoveries = new Map<
    string,
    Promise<ExtensionSet | null>
  >();
  const discoverCustomizationSets = async (urls: string[]) => {
    if (import.meta.env.SSR) {
      return;
    }
    await Promise.all(
      urls.map((url) => {
        let discovery = customizationSetDiscoveries.get(url);
        if (!discovery) {
          discovery = discoverExtensionSet(url).then((set) => {
            if (!set) {
              customizationSetDiscoveries.delete(url);
            }
            return set;
          });
          customizationSetDiscoveries.set(url, discovery);
        }
        return discovery;
      })
    );
  };

  /** The extensions found at a set's link this visit. Empty if it hasn't loaded. */
  const getExtensionIdsFromSet = (url: string): string[] => [
    ...(discoveredIdsBySetUrl.get(url) ?? []),
  ];

  /**
   * Computes the viewer's true default installed-extension set: the merge
   * of the IDs persisted in local storage with the IDs stored in the
   * logged-in user's profile config via `mergeInstalledExtensionIds` — so
   * extensions installed while logged out are adopted into the account,
   * extensions installed on another device are installed here, and an
   * extension uninstalled on another device (which already reached the
   * profile) is not resurrected by a stale local copy, or vice versa
   * (#1454). The merged set and its sync metadata are written back to
   * whichever store(s) changed. Otherwise read-only, so it's safe to call
   * repeatedly (e.g. from `reconcileInstalledExtensions`) without further
   * side effects beyond that sync.
   */
  const computeSavedExtensionIds = async (): Promise<Set<string>> => {
    await awaitProfileLoaded();
    const localIds = readPersistedExtensionIds();
    const profileIds = readProfileExtensionIds();
    const localMeta = readPersistedExtensionsMeta();
    const profileMeta = readProfileExtensionsMeta();

    const merged = mergeInstalledExtensionIds(
      { ids: localIds, meta: localMeta },
      { ids: profileIds, meta: profileMeta },
      Date.now()
    );
    const savedIds = merged.ids;

    // Write back to whichever store(s) the merge actually changed.
    if (!setsEqual(localIds, savedIds)) {
      writePersistedExtensionIds(savedIds);
      writePersistedExtensionsMeta(merged.localMeta);
    }
    if (!setsEqual(profileIds, savedIds)) {
      writeProfileExtensionState(savedIds, merged.profileMeta);
    }

    return savedIds;
  };

  /**
   * Loads the extensions in the viewer's true default set (see
   * `computeSavedExtensionIds`). Extensions that are already installed are
   * skipped, and IDs that are not part of any known extension set are left
   * in storage (a later build may reintroduce them) but skipped for now.
   */
  /**
   * Fetches the sets that installed third-party extensions came from, so
   * they're known again before they're loaded.
   */
  const rediscoverSavedSources = async (savedIds: Set<string>) => {
    const sources = readExtensionSources();
    const urls = new Set(
      [...savedIds]
        .filter((id) => !knownExtensionsById.has(id) && sources[id])
        .map((id) => sources[id]!)
    );
    await Promise.all([...urls].map((url) => discoverExtensionSet(url)));
  };

  /**
   * Drops, with a warning, the link's launch state that no extension can
   * take: state named by an id that isn't installed, nor declared by an
   * installed extension in the link's `set`.
   */
  const dropUnclaimedLaunchStates = async (
    set: ExtensionSet | null,
    reason: string
  ) => {
    const savedIds = await computeSavedExtensionIds();
    const isInstalled = (id: string) =>
      isSatisfiedDependency(id) || savedIds.has(id);
    const idsNamedBy = (key: string) => [
      key,
      ...(set?.extensions ?? [])
        .map((extension) => extension.meta.id)
        .filter((id) => splitSourcedExtensionId(id)?.declaredId === key),
    ];
    launchStates.dropWhere((key) => !idsNamedBy(key).some(isInstalled), reason);
  };

  /**
   * `?extensionSet=<url>` lists a hosted set's extensions for this visit,
   * the way adding its URL in Settings does. Combined with
   * `autoinstall-<id>=true`, it offers to install that extension: for a
   * sandboxed one, that opens the consent dialog, never more. The link names
   * the set, so `<id>` may be the id an extension in it declares; elsewhere
   * only its full sourced id installs a third-party extension.
   *
   * A signed-out user is asked to sign in first (once per link), so what
   * they install is saved to their account; the install goes ahead whatever
   * they choose. The extension's `launch-<id>` state is handed to it when it
   * starts (see `installSandboxedExtension`); state that can't be is dropped
   * with a warning. A widget link without state opens the extension's page,
   * so the user sees where it went. The link is then removed from the
   * address, so a reload doesn't ask, install or count it again.
   */
  const loadLinkedExtensionSet = async () => {
    if (!openedHref || !linkedSetUrl) {
      return;
    }
    const opened = new URL(openedHref);
    const handledParams = ["extensionSet", LINK_VIA_PARAM];
    // Logged here rather than in `discoverExtensionSet`, which also runs for
    // every source remembered from the website on each start.
    if (!linkedExtensionsSupported()) {
      console.warn(
        `Ignoring ?extensionSet=${linkedSetUrl}: this app can't install extensions from a link.`
      );
      options.onLinkedExtensionsUnsupported?.();
      removeParamsFromAddress(handledParams);
      return;
    }
    const fromWidget =
      opened.searchParams.get(LINK_VIA_PARAM) === WIDGET_LINK_VIA;
    // An `autoinstall-<id>` naming an extension built into the app stays in
    // the address: `loadDefaultExtensions` reads those for itself, perhaps
    // after this has finished.
    const builtInIds = new Set(
      defaultExtensions?.extensions.map((extension) => extension.meta.id)
    );
    const isBuiltInOverride = (key: string) =>
      builtInIds.has(key.slice("autoinstall-".length));
    const set = await discoverLinkedSet();
    if (!set) {
      await dropUnclaimedLaunchStates(
        null,
        "the extension set the link names couldn't be loaded."
      );
      // Its `autoinstall-<id>`s could only name extensions in it.
      removeParamsFromAddress([
        ...handledParams,
        ...[...opened.searchParams.keys()].filter(
          (key) => key.startsWith("autoinstall-") && !isBuiltInOverride(key)
        ),
      ]);
      return;
    }
    let askedToSignIn = false;
    for (const extension of set.extensions) {
      const extensionId = extension.meta.id;
      const declaredId = splitSourcedExtensionId(extensionId)?.declaredId;
      const aliases = declaredId ? [declaredId] : [];
      const autoinstallParams = [extensionId, ...aliases]
        .map((id) => `autoinstall-${id}`)
        .filter((key) => opened.searchParams.get(key) === "true");
      if (autoinstallParams.length === 0) {
        continue;
      }
      handledParams.push(
        ...autoinstallParams.filter((key) => !isBuiltInOverride(key))
      );
      if (
        !askedToSignIn &&
        options.requestSignIn &&
        !login.userId.peek() &&
        !isSatisfiedDependency(extensionId) &&
        !readPersistedExtensionIds().has(extensionId)
      ) {
        askedToSignIn = true;
        await options.requestSignIn().catch((err: unknown) => {
          console.warn("Signing in before installing failed:", err);
        });
      }
      // After signing in, so one saved to their account from another
      // device counts as installed.
      const alreadyInstalled =
        isSatisfiedDependency(extensionId) ||
        (await computeSavedExtensionIds()).has(extensionId);
      if (fromWidget) {
        options.captureEvent?.("extension_widget_link_opened", {
          extension_id: extensionId,
          already_installed: alreadyInstalled,
        });
      }
      const installed = await loadExtension(extension);
      if (!installed) {
        launchStates.drop(extensionId, aliases, "it wasn't installed.");
        continue;
      }
      // An installed extension starts as soon as it loads, taking its state;
      // any still waiting was missed by a copy that was already running.
      launchStates.drop(
        extensionId,
        aliases,
        "it was already running, so it couldn't receive it."
      );
      if (fromWidget && !alreadyInstalled) {
        options.captureEvent?.("extension_widget_install_completed", {
          extension_id: extensionId,
        });
      }
      if (fromWidget && !launchStates.wasGiven(extensionId, aliases)) {
        options.openExtensionPage?.(extensionId);
      }
    }
    await dropUnclaimedLaunchStates(
      set,
      "the link doesn't install it, and it isn't installed."
    );
    removeParamsFromAddress(handledParams);
  };

  const loadSavedExtensions = async () => {
    if (scopedTargetIds !== null) {
      await waitForLinkedSet();
      await reconcileInstalledExtensions(scopedTargetIds, {
        extensionSetUrls: scopedExtensionSetUrls,
        scope: declineScope ?? undefined,
      });
      return;
    }
    const savedIds = await computeSavedExtensionIds();
    await Promise.all([rediscoverSavedSources(savedIds), waitForLinkedSet()]);

    const promises: Promise<boolean>[] = [];
    for (const id of savedIds) {
      if (isSatisfiedDependency(id)) {
        continue;
      }

      const extension = knownExtensionsById.get(id);
      if (!extension) {
        console.warn(
          `Saved extension '${id}' is not available in the known extensions; skipping.`
        );
        continue;
      }

      promises.push(loadExtension(extension));
    }

    await Promise.all(promises);
    // A customization that went active while these were installing gets the
    // final say over what stays installed.
    if (scopedTargetIds !== null) {
      await reconcileInstalledExtensions(scopedTargetIds, {
        extensionSetUrls: scopedExtensionSetUrls,
        scope: declineScope ?? undefined,
      });
    }
  };

  // The page's link is handled once per visit, however many times the
  // defaults load (they load again when a customization is cleared).
  let linkedLoad: Promise<void> | null = null;

  /**
   * Loads the default set of extensions specified in bot tags, then re-loads any
   * extensions the user previously installed (persisted in local storage).
   *
   * `autoinstall: true` extensions are only installed here once ever per user:
   * an id that installs successfully is recorded in the "autoinstall handled"
   * set (merged across local storage and profile config, mirroring
   * `loadSavedExtensions`'s merge below), so a later uninstall of it sticks
   * instead of being undone by the next reload. An id whose install fails is
   * NOT recorded, so it keeps retrying on the next load, same as before this
   * set existed. IDs forced in only because the user hasn't yet declined them
   * (URL `autoinstall-<id>=true` overrides) are intentionally never added to
   * this set, since that's an explicit per-visit action, not the static
   * default-extension reconciliation this set governs.
   */
  const loadDefaultExtensions = async () => {
    if (linkedLoad) {
      await loadDefaultAndSavedExtensions();
      return;
    }
    linkedLoad = loadLinkedExtensionSet();
    const loading = loadDefaultAndSavedExtensions();
    // Launch state no extension has taken by the time the link's and the
    // saved extensions have started never will be: its extension isn't
    // installed, or didn't start. Dropped, so a reload doesn't replay it.
    void Promise.allSettled([linkedLoad, loading]).then(() =>
      launchStates.dropWhere(
        () => true,
        "no extension that could receive it started."
      )
    );
    await loading;
  };

  const loadDefaultAndSavedExtensions = async () => {
    if (!defaultExtensions) {
      console.warn("No available extensions found in bot tags.");
      return;
    }
    console.log("Loading default extension set:", defaultExtensions);

    if (scopedTargetIds !== null) {
      // Only make the catalog known; the customization decides what installs.
      await loadExtensionSet(defaultExtensions, () => false);
      skippedDefaultLoad = true;
      await waitForLinkedSet();
      await reconcileInstalledExtensions(scopedTargetIds, {
        extensionSetUrls: scopedExtensionSetUrls,
        scope: declineScope ?? undefined,
      });
      return;
    }

    await awaitProfileLoaded();
    const localHandledIds = readPersistedHandledExtensionIds();
    const profileHandledIds = readProfileHandledExtensionIds();
    const alreadyHandledIds = new Set([
      ...localHandledIds,
      ...profileHandledIds,
    ]);

    if (alreadyHandledIds.size !== localHandledIds.size) {
      writePersistedHandledExtensionIds(alreadyHandledIds);
    }
    if (alreadyHandledIds.size !== profileHandledIds.size) {
      writeProfileHandledExtensionIds(alreadyHandledIds);
    }

    const url = new URL(window.location.href);
    const isUrlOverride = (ext: Extension) =>
      url.searchParams.get(`autoinstall-${ext.meta.id}`) === "true";
    // A sandboxed extension's `autoinstall` is ignored: it must never install
    // without the user being asked. A URL override still reaches the consent
    // dialog through `loadExtension`.
    const isEligibleForAutoinstall = (ext: Extension) =>
      !isSandboxedExtension(ext) &&
      Boolean(ext.meta.autoinstall) &&
      !alreadyHandledIds.has(ext.meta.id);

    const results = await loadExtensionSet(
      defaultExtensions,
      (ext) => isUrlOverride(ext) || isEligibleForAutoinstall(ext)
    );

    const newlyHandledIds = defaultExtensions.extensions
      .filter(
        (ext) => isEligibleForAutoinstall(ext) && results.get(ext.meta.id)
      )
      .map((ext) => ext.meta.id);

    if (newlyHandledIds.length > 0) {
      const nextHandledIds = new Set([
        ...alreadyHandledIds,
        ...newlyHandledIds,
      ]);
      writePersistedHandledExtensionIds(nextHandledIds);
      writeProfileHandledExtensionIds(nextHandledIds);
    }

    await loadSavedExtensions();
  };

  /**
   * Unloads the extension with the given ID by unregistering it and removing it from the set of installed extensions. An "onExtensionUninstalled" event will be shouted with the extension ID as a parameter.
   * @param id The ID of the extension to unload.
   */
  const unloadExtension = (id: string, options?: { persist?: boolean }) => {
    const known = knownExtensionsById.get(id);
    const uninstallingSandboxed =
      options?.persist !== false &&
      known !== undefined &&
      isSandboxedExtension(known);
    // Taken out before stopping, so its pending writes and the clear below
    // go out in order: a late write must not undo the clear.
    const storageToClear = uninstallingSandboxed ? storageFor(id) : null;
    if (storageToClear) {
      sandboxStorages.delete(id);
    }
    if (sandboxedExtensions.has(id)) {
      stopSandboxedExtension(id);
    }
    unregisterExtension(id);
    installedExtensionIds.delete(id);
    if (options?.persist !== false) {
      void forgetInstalledExtensionId(id);
      // Extensions that are only ever force-installed as a dependency never
      // carry `autoinstall: true` themselves, so
      // `loadDefaultExtensions` never records them in the "handled" set.
      // This is what records their uninstall, so they aren't dragged back
      // in the next time their dependent gets (re)installed.
      void persistHandledExtensionId(id);
      // Reinstalling a sandboxed extension asks again, and starts it fresh.
      if (storageToClear) {
        void storageToClear.clear().then(() => storageToClear.dispose());
        void saveExtensionGrant(id, { revokedAtMs: Date.now() });
      }
    }
    refreshExtensionsSignal();
  };

  /**
   * Swaps the currently-installed extension set to exactly `targetIds`,
   * installing what's missing and uninstalling what's not wanted — all
   * session-only (`persist: false`), so none of it touches the viewer's
   * real default-profile storage. Pass `null` to mean "no customization is
   * active," which reconciles back to the viewer's true default set
   * (`computeSavedExtensionIds()`) rather than an explicit list.
   * `extensionSetUrls` are the customization's links to hosted sets, fetched
   * first so the ids of the extensions in them are known. `scope` names the
   * customization, so declines are only remembered while it stays active.
   */
  const reconcileInstalledExtensions = async (
    targetIds: string[] | null,
    options: { extensionSetUrls?: string[]; scope?: string } = {}
  ): Promise<void> => {
    scopedTargetIds = targetIds;
    scopedExtensionSetUrls =
      targetIds === null ? [] : (options.extensionSetUrls ?? []);
    const scope = targetIds === null ? null : (options.scope ?? null);
    if (scope !== declineScope) {
      declineScope = scope;
      declinedIds.clear();
    }
    if (targetIds !== null && !hasLoadedExtensionSet && defaultExtensions) {
      // Applied by `loadDefaultExtensions` once the catalog is known.
      return;
    }
    await discoverCustomizationSets(scopedExtensionSetUrls);
    if (scopedTargetIds !== targetIds) {
      // A newer reconcile started while the sets were being fetched.
      return;
    }
    const target =
      targetIds === null
        ? await computeSavedExtensionIds()
        : new Set(targetIds);
    // Whatever a wanted extension depends on stays too, or unloading it
    // would break the extension that needs it.
    for (const id of target) {
      for (const dependencyId of knownExtensionsById.get(id)?.meta
        .dependencies ?? []) {
        target.add(dependencyId);
      }
    }
    // Bundled extensions count as installed by being registered, without
    // ever entering `installedExtensionIds`, so check both.
    const current = new Set(
      [...installedExtensionIds, ...knownExtensionsById.keys()].filter(
        isSatisfiedDependency
      )
    );

    for (const id of current) {
      if (!target.has(id)) {
        unloadExtension(id, { persist: false });
      }
    }
    for (const id of target) {
      if (isSatisfiedDependency(id) || declinedIds.has(id)) {
        continue;
      }
      const extension = knownExtensionsById.get(id);
      if (!extension) {
        console.warn(
          `reconcileInstalledExtensions: unknown extension id '${id}'; skipping.`
        );
        continue;
      }
      await loadExtension(extension, undefined, { persist: false });
    }
    if (targetIds === null && skippedDefaultLoad) {
      skippedDefaultLoad = false;
      await loadDefaultExtensions();
    }
  };

  /**
   * Asks again about an extension the viewer declined while a customization
   * is active, now that they've chosen to install it. No-op for one they
   * haven't declined.
   */
  const retryDeclinedExtension = async (id: string): Promise<void> => {
    const extension = knownExtensionsById.get(id);
    if (!declinedIds.delete(id) || !extension) {
      return;
    }
    await loadExtension(extension, undefined, { persist: false });
  };

  /**
   * Gets the list of extensions that have been discovered from loaded extension sets.
   */
  const getExtensions = () => {
    return extensionsSignal.value;
  };

  /**
   * Gets all extensions as a set.
   */
  const getAllExtensionsAsSet = () => {
    const extensionsToDownload = extensionsSignal.value
      .filter((ext) => ext.extension)
      .map((ext) => ext.extension) as UploadedExtension[];
    if (extensionsToDownload.length === 0) {
      console.warn("No extensions available to download.");
      return;
    }

    const orderedExtensions = orderBy(
      extensionsToDownload,
      [(ext) => ext?.meta.id],
      ["asc"]
    );

    const stableJson = stringify(orderedExtensions);
    const hash = sha256().update(stableJson).digest("hex");

    const setData: ExtensionSet = {
      id: `downloaded-extension-set-${hash.slice(0, 8)}`,
      extensions: orderedExtensions,
    };

    return setData;
  };

  // Re-sync the user's saved extensions when they log in. The installed-extension
  // IDs live on the user's profile config, which loads asynchronously after
  // login, so we react to `login.profile` (not just `login.userId`) and sync once
  // per user. Logging out resets the guard so a later login re-syncs; it does not
  // uninstall anything, since extensions remain locally installed and persisted.
  const syncedUserId = signal<string | null>(null);
  effect(() => {
    const userId = login.userId.value;
    const profile = login.profile.value;
    if (!userId) {
      syncedUserId.value = null;
      return;
    }
    if (!profile || syncedUserId.value === userId) {
      return;
    }
    syncedUserId.value = userId;
    void loadSavedExtensions();
  });

  refreshExtensionsSignal();

  return {
    loadDefaultExtensions,
    loadSavedExtensions,
    loadExtensionSet,
    loadExtension,
    loadExtensionTranslations,
    unloadExtension,
    discoverExtensionSet,
    getExtensionIdsFromSet,
    retryDeclinedExtension,
    reconcileInstalledExtensions,

    extensions: extensionsSignal,
    getExtensions,

    getAllExtensionsAsSet,

    registerSettingsPanel,
    sandboxPermissions: sandboxPermissionsSignal as ReadonlySignal<
      Record<string, SandboxPermissionSummary>
    >,
    setOptionalPermission,
    describeUploader,
    settingsPanels: settingsPanelsSignal as ReadonlySignal<
      Record<string, ExtensionSettingsPanelRenderer>
    >,
  };
}
