import type {
  CustomDomainDnsRecord,
  StudioCustomDomain,
} from "./customDomainSetup";
import type { SharedDocument } from "@casual-simulation/aux-common/documents/SharedDocument";
import { createRecordsClient } from "@casual-simulation/aux-records/RecordsClient";
import { SocketManager as WebsocketManager } from "@casual-simulation/websocket";
import { WebsocketConnectionClient } from "@casual-simulation/aux-websocket";
import stringify from "@casual-simulation/fast-json-stable-stringify";
import { isArrayBuffer } from "es-toolkit";
import { v4 as uuid } from "uuid";
import type { RecordFileFailure } from "@casual-simulation/aux-records";
import { InstRecordsClient } from "@casual-simulation/aux-common/websockets/InstRecordsClient";
import type { TimeSample } from "@casual-simulation/timesync";
import { PartitionAuthSource } from "@casual-simulation/aux-common/partitions/PartitionAuthSource";
import { AuthenticatedConnectionClient } from "@casual-simulation/aux-common/websockets/AuthenticatedConnectionClient";
import { computed, effect, signal } from "@preact/signals";
import { parseSessionKey } from "@casual-simulation/aux-common";
import type { SharedMarkerPermission } from "@casual-simulation/aux-common";
import { sha256 } from "hash.js";
import { first, firstValueFrom, timeout } from "rxjs";
import { guardRecordsClient } from "./SessionGuard";
import type {
  SessionInvalidatedEvent,
  SessionReplacementResolver,
} from "./SessionGuard";
import { toLinkPreview, type LinkPreview } from "./linkPreview";
import { watchWebsocketAuth } from "./websocketAuth";

export type CasualOSManager = ReturnType<typeof CasualOSManager>;

export type {
  FatalSessionErrorCode,
  SessionInvalidatedEvent,
} from "./SessionGuard";
export { FATAL_SESSION_ERROR_CODES } from "./SessionGuard";

export interface UserInfo {
  id: string;
  email: string;
}

/** A browser's push subscription, as `PushSubscription.toJSON()` gives it. */
export interface PushSubscriptionInfo {
  endpoint: string;
  expirationTime?: number | null;
  keys: Record<string, string>;
}

/**
 * A studio admin may manage its members and create records in it; a member
 * may read and write the data, files and proxies in its records.
 */
export type StudioRole = "admin" | "member";

export interface StudioMembership {
  studioId: string;
  displayName: string;
  role: StudioRole;
}

export type StudioResult<T extends object> =
  | ({ success: true } & T)
  | { success: false; errorCode: string; errorMessage: string };

/**
 * One studio procedure's answer in the shape callers use: the SDK's
 * success, reshaped by `onSuccess`, or its failure with a plain string code.
 */
function toStudioResult<
  R extends
    | { success: true }
    | { success: false; errorCode: unknown; errorMessage: string },
  T extends object,
>(
  result: R,
  onSuccess: (result: Extract<R, { success: true }>) => T
): StudioResult<T> {
  if (result.success) {
    return {
      success: true,
      ...onSuccess(result as Extract<R, { success: true }>),
    };
  }
  const failure = result as Extract<R, { success: false }>;
  return {
    success: false,
    errorCode: String(failure.errorCode),
    errorMessage: failure.errorMessage,
  };
}

export interface StudioMember {
  userId: string;
  role: StudioRole;
  name: string | null;
  email: string | null;
}

/**
 * The `beforeinstallprompt` event fired by Chromium browsers when the app is
 * eligible for installation. Not part of the standard TS DOM lib, so we declare
 * the shape we rely on here.
 */
interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{
    outcome: "accepted" | "dismissed";
    platform: string;
  }>;
  prompt(): Promise<void>;
}

const UNSAFE_HEADERS = new Set([
  "accept-encoding",
  "referer",
  "sec-fetch-dest",
  "sec-fetch-mode",
  "sec-fetch-site",
  "origin",
  "sec-ch-ua-platform",
  "user-agent",
  "sec-ch-ua-mobile",
  "sec-ch-ua",
  "content-length",
  "connection",
  "host",
]);

/**
 * Waits for a freshly-connected shared document to report itself synced, and
 * lets go of it if that never happens.
 *
 * The ordinary failures never report anything at all: an expired session or a
 * refused record turns the status to `authorization: false`, and a dropped
 * connection turns it to `sync: false`. Neither errors and neither completes the
 * stream, so with no deadline this waits for the rest of the page load — and so
 * does whoever asked for the document. A caller that can carry on without it
 * passes `timeoutMs` to turn that silence into a failure it can handle.
 *
 * Either way the document is already connected and watching its branch by the
 * time this runs, and a document nobody is going to be handed has to be
 * released: otherwise it keeps that watch for the rest of the page load, and a
 * caller that retries leaves another one behind on every attempt.
 */
export async function awaitDocumentSync(
  doc: Pick<SharedDocument, "onStatusUpdated" | "unsubscribe">,
  timeoutMs?: number
): Promise<void> {
  const synced = doc.onStatusUpdated.pipe(
    first((s) => s.type === "sync" && s.synced)
  );

  try {
    await firstValueFrom(
      timeoutMs === undefined
        ? synced
        : synced.pipe(timeout({ first: timeoutMs }))
    );
  } catch (error) {
    doc.unsubscribe();
    throw error;
  }
}

export type ProxyRequestMethod =
  | "GET"
  | "POST"
  | "PUT"
  | "PATCH"
  | "DELETE"
  | "HEAD"
  | "OPTIONS";

type ProxyResult<T> =
  | ({ success: true } & T)
  | { success: false; errorCode: string; errorMessage: string };

/**
 * The CasualOS proxy record procedures. Newer than the SDK version this app
 * pins, so its client has no types for them; the client forwards any method
 * name to the server as a procedure call, so they work all the same.
 */
interface ProxyProcedures {
  recordProxy(input: {
    recordName: string;
    item: {
      address: string;
      host: string;
      data: Record<string, string>;
      markers: string[];
    };
  }): Promise<ProxyResult<{ recordName: string; address: string }>>;
  eraseProxy(input: {
    recordName: string;
    address: string;
  }): Promise<ProxyResult<object>>;
  proxyRequest(input: {
    recordName: string;
    address: string;
    path: string;
    method: ProxyRequestMethod;
    body?: unknown;
  }): Promise<
    ProxyResult<{
      response: {
        statusCode: number;
        headers: Record<string, string>;
        body: string | null;
      };
    }>
  >;
}

export type {
  CustomDomainDnsRecord,
  StudioCustomDomain,
} from "./customDomainSetup";

/**
 * CasualOS's custom-domain procedures. They answer with `genericResult`, so
 * a list comes back as `items`. `updateCustomDomainAppConfig` is newer than
 * the SDK version this app pins; the client forwards any method name as a
 * procedure call, so it works all the same.
 */
interface CustomDomainProcedures {
  listCustomDomains(input: {
    studioId: string;
  }): Promise<ProxyResult<{ domains: StudioCustomDomain[] }>>;
  addCustomDomain(input: {
    studioId: string;
    domain: string;
  }): Promise<ProxyResult<{ items: CustomDomainDnsRecord[] }>>;
  verifyCustomDomain(input: {
    customDomainId: string;
  }): Promise<ProxyResult<object>>;
  deleteCustomDomain(input: {
    customDomainId: string;
  }): Promise<ProxyResult<object>>;
  updateCustomDomainAppConfig(input: {
    customDomainId: string;
    appConfig: Record<string, unknown> | null;
  }): Promise<ProxyResult<object>>;
}

/**
 * Collects every page of a listing that pages by number from 0 and reports a
 * total, as the shared-permission listings do (unlike `listData`, which pages
 * by address). Throws when a page fails, matching `listAllData`.
 */
async function listAllPages<T>(
  label: string,
  fetchPage: (
    page: number
  ) => Promise<
    | { success: true; items: T[]; totalCount: number }
    | { success: false; errorCode: string }
  >,
  /** Stops at the page where this first finds what it's after. */
  isFound?: (item: T) => boolean
): Promise<T[]> {
  const all: T[] = [];
  let previousPage: string | null = null;
  for (let page = 0; ; page++) {
    const result = await fetchPage(page);
    if (!result.success) {
      console.error(`Error listing ${label}:`, result);
      throw new Error(`Error listing ${label}: ${result.errorCode}`);
    }
    // A server that ignores `page` sends the first page every time, and
    // without a total to reach, that would never end.
    const thisPage = JSON.stringify(result.items);
    if (thisPage === previousPage) {
      return all;
    }
    previousPage = thisPage;
    all.push(...result.items);
    // Stopping on an empty page too means a total that shrinks while we page
    // (someone revoking mid-listing) can't keep us asking for pages forever.
    if (
      result.items.length === 0 ||
      all.length >= result.totalCount ||
      (isFound && result.items.some(isFound))
    ) {
      return all;
    }
  }
}

/** One item of a data listing. `markers` is kept when the server sends it. */
export interface ListedDataItem {
  address: string;
  data: unknown;
  markers?: string[];
}

/**
 * Reads every page of a data listing, each continuing after the last address
 * the one before it returned. Throws on a failed page. `onPage` is called as
 * each page arrives.
 *
 * `startAfter` begins the listing past an address instead of at the start,
 * and the listing ends at the first item `stopAt` returns true for, leaving
 * that item out. Together they read one stretch of a record: pages come
 * sorted by address, which is what lets each continue after the last.
 */
export async function listAllByAddress(
  fetchPage: (lastAddress: string | undefined) => Promise<
    | {
        success: true;
        items: ListedDataItem[];
        totalCount: number;
      }
    | { success: false; errorCode: string }
  >,
  onPage?: () => void,
  options: {
    startAfter?: string;
    stopAt?: (item: ListedDataItem) => boolean;
  } = {}
): Promise<{ success: true; items: ListedDataItem[] }> {
  const allItems: ListedDataItem[] = [];
  let lastAddress: string | undefined = options.startAfter;

  while (true) {
    const page = await fetchPage(lastAddress);

    if (!page.success) {
      console.error("Error listing data:", page);
      throw new Error(`Error listing data: ${page.errorCode}`);
    }
    onPage?.();

    if (page.items.length === 0) {
      break;
    }

    for (const item of page.items) {
      // An item not past the cursor means the server ignored it and would
      // send the same page forever.
      if (lastAddress !== undefined && item.address <= lastAddress) {
        return { success: true, items: allItems };
      }
      if (options.stopAt?.(item)) {
        return { success: true, items: allItems };
      }
      allItems.push(
        item.markers
          ? { address: item.address, data: item.data, markers: item.markers }
          : { address: item.address, data: item.data }
      );
    }

    // Saves asking for the empty page that would otherwise end the loop.
    // Depending on the server's store, `totalCount` is either every item
    // listed or only those after `lastAddress`; reaching it means this was
    // the last page either way.
    if (allItems.length >= page.totalCount) {
      break;
    }

    lastAddress = page.items[page.items.length - 1]?.address;
  }

  return { success: true, items: allItems };
}

export function CasualOSManager(
  endpoint: string = "https://auth.seedbible.org"
) {
  const rawClient = createRecordsClient(endpoint);
  const connectionId = uuid();
  let currentWakeLock: WakeLockSentinel | null = null;

  // Captured `beforeinstallprompt` event, used to trigger the native PWA
  // install dialog on Chromium browsers. Only available once the browser deems
  // the app installable (never on iOS Safari, or if already installed).
  let deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
  if (typeof window !== "undefined") {
    window.addEventListener("beforeinstallprompt", (event) => {
      // Prevent the browser's default mini-infobar so we can trigger the
      // prompt from our own onboarding UI instead.
      event.preventDefault();
      deferredInstallPrompt = event as BeforeInstallPromptEvent;
    });
    window.addEventListener("appinstalled", () => {
      // The event is single-use and no longer valid once installed.
      deferredInstallPrompt = null;
    });
  }

  let instRecordsClient: InstRecordsClient | null = null;
  let authSource: PartitionAuthSource | null = null;

  /** Record sweeps still running, so concurrent callers share one. */
  const listAllDataInFlight = new Map<
    string,
    Promise<{ success: boolean; items: ListedDataItem[] }>
  >();

  /** Link previews fetched this page load, keyed by locale and URL. */
  const linkPreviews = new Map<string, Promise<LinkPreview | null>>();

  const sessionKey = signal<string | null>(null);
  const connectionKey = signal<string | null>(null);

  const parsedSessionKey = computed(() => {
    const parsed = parseSessionKey(sessionKey.value);
    if (parsed) {
      return {
        userId: parsed[0],
        sessionId: parsed[1],
        sessionSecret: parsed[2],
        expireTimeMs: parsed[3],
      };
    } else {
      return null;
    }
  });

  /**
   * Fires when the records/auth API reports that our session key is dead — expired,
   * unrecognised, or the account is banned. `LoginManager` watches this and clears
   * the local session; `OsManager` makes no decision about the UI.
   */
  const sessionInvalidated = signal<SessionInvalidatedEvent | null>(null);
  let sessionInvalidatedCount = 0;

  let resolveSessionReplacement: SessionReplacementResolver | null = null;

  /**
   * Lets `LoginManager` say whether a key has been swapped for a newer one — by a
   * refresh in this tab or in another tab. Requests refused because the server
   * already retired their key are then retried with the new key instead of signing
   * the user out.
   */
  const setSessionReplacementResolver = (
    resolver: SessionReplacementResolver | null
  ) => {
    resolveSessionReplacement = resolver;
  };

  const client = guardRecordsClient(rawClient, {
    getSessionKey: () => sessionKey.peek(),
    getSessionReplacement: (key) => resolveSessionReplacement?.(key) ?? null,
    onSessionInvalidated: (errorCode, { method, errorMessage }) => {
      console.warn(`[OsManager] The session is no longer valid: ${errorCode}`);
      sessionInvalidated.value = {
        errorCode,
        method,
        errorMessage,
        id: ++sessionInvalidatedCount,
      };
    },
  });

  function getInstClient(): InstRecordsClient {
    if (!instRecordsClient) {
      const url = new URL("wss://auth.seedbible.org");
      const manager = new WebsocketManager(url);
      manager.init();
      const client = new WebsocketConnectionClient(manager.socket);
      const authSource = getAuthSource();
      const connection = new AuthenticatedConnectionClient(client, authSource);
      instRecordsClient = new InstRecordsClient(connection);

      connection.connect();
    }

    return instRecordsClient;
  }

  function getAuthSource(): PartitionAuthSource {
    if (!authSource) {
      authSource = new PartitionAuthSource();
      watchWebsocketAuth({
        authSource,
        connectionKey,
        connectionId,
        getSessionKey: () => sessionKey.peek(),
        getSessionReplacement: (key) =>
          resolveSessionReplacement?.(key) ?? null,
        onSessionRejected: (errorCode, errorMessage) => {
          sessionInvalidated.value = {
            errorCode,
            method: "websocketLogin",
            errorMessage,
            id: ++sessionInvalidatedCount,
          };
        },
      });
    }

    return authSource;
  }

  async function getSharedDocument(
    recordName: string | null,
    inst: string,
    docName: string,
    options?: { markers?: string[]; timeoutMs?: number }
  ): Promise<SharedDocument> {
    const client = getInstClient();
    const authSource = getAuthSource();
    // Shared documents are the only thing in the app that needs Yjs (~77 KB
    // with lib0), and they only come into play for multiplayer sessions — so
    // the module is fetched here rather than at boot. This function is already
    // async and already waits on a network sync, so the extra await is free.
    const { RemoteYjsSharedDocument } =
      await import("@casual-simulation/aux-common/documents/RemoteYjsSharedDocument");
    const doc = new RemoteYjsSharedDocument(client, authSource, {
      recordName,
      inst,
      branch: `doc/${docName}`,
      markers: options?.markers ? options.markers : undefined,
    });

    doc.connect();

    await awaitDocumentSync(doc, options?.timeoutMs);

    return doc;
  }

  /**
   * Starts watching for the server to confirm it has stored every change
   * made so far to a shared document (`getSharedDocument`'s `recordName`,
   * `inst` and `docName`). The server's confirmation is only taken in while
   * the document is open, and a change it never confirmed isn't sent again
   * until the document is next opened, so keep the document open until
   * `saved` resolves. Call it before making the change; `stop` ends the
   * watch, as when nothing was changed and there's nothing to confirm.
   */
  function watchSharedDocumentSaved(
    recordName: string | null,
    inst: string,
    docName: string
  ): { saved: Promise<void>; stop: () => void } {
    const branch = `doc/${docName}`;
    let resolve!: () => void;
    const saved = new Promise<void>((done) => {
      resolve = done;
    });
    const subscription = getInstClient().onSyncUpdatesEvent.subscribe(
      (event) => {
        if (
          event.type === "synced" &&
          event.recordName === recordName &&
          event.inst === inst &&
          event.branch === branch
        ) {
          subscription.unsubscribe();
          resolve();
        }
      }
    );
    return { saved, stop: () => subscription.unsubscribe() };
  }

  /**
   * Forgets which peers the inst client thinks are connected to a shared
   * document's branch, so the next `repo/watch_branch_devices` is treated as
   * a fresh start.
   *
   * Workaround for a CasualOS client bug that permanently breaks presence
   * after a dropped connection: when the local socket goes down,
   * `InstRecordsClient` synthesizes a disconnect for every peer it knows
   * about but never removes them from its own `_connectedDevices` cache. On
   * reconnect it does re-request the device list, and the server does send
   * the full list back — but every replayed "connected" message is then
   * filtered out as a duplicate against that stale cache, so no peer (not
   * even ourselves) is ever reported as present again for the life of the
   * session. Clearing the cache first lets the replayed list through.
   *
   * Reaches into a private field, so it's written to quietly do nothing if a
   * future SDK version changes shape rather than throwing.
   */
  function clearBranchDeviceCache(
    recordName: string | null,
    inst: string,
    docName: string
  ): void {
    const internals = getInstClient() as unknown as {
      _connectedDevices?: Map<string, unknown>;
    };
    // Mirrors the SDK's own branch cache key: `${recordName ?? ""}/${inst}/${branch}`.
    const key = `${recordName ?? ""}/${inst}/doc/${docName}`;
    internals._connectedDevices?.delete?.(key);
  }

  effect(() => {
    client.sessionKey = sessionKey.value as string;
  });

  const fetchSentPage = async (page: number) => {
    const result = await client.listSentSharedPermissions({ page });
    return result.success
      ? {
          success: true as const,
          items: result.sharedPermissions,
          totalCount: result.totalCount,
        }
      : result;
  };

  const listDataByMarker = async (
    // Despite the field's name, the records server resolves this the same
    // way it does a write's `recordKey` - either a bare record name or an
    // actual record key both work.
    recordName: string,
    marker: string,
    lastAddress?: string
  ) => {
    const result = await client.listData({
      recordName,
      marker,
      address: lastAddress,
    });

    return result;
  };

  return {
    client,
    connectionId,
    sessionKey,
    parsedSessionKey,
    connectionKey,
    clearBranchDeviceCache,
    sessionInvalidated,
    setSessionReplacementResolver,

    /**
     * The studio that owns a verified custom domain, and the public
     * `appConfig` its admins stored on it; `null` for a domain CasualOS
     * doesn't have verified. Throws when CasualOS can't be asked. A plain
     * request because the SDK in use predates `GET /api/v2/domains`.
     */
    getCustomDomain: async (
      hostname: string
    ): Promise<{ studioId: string; appConfig: unknown } | null> => {
      const url = new URL("/api/v2/domains", endpoint);
      url.searchParams.set("hostname", hostname);
      const response = await fetch(url);
      if (response.status === 404) {
        return null;
      }
      if (!response.ok) {
        throw new Error(`Custom domain lookup answered ${response.status}`);
      }
      const body = (await response.json()) as {
        success?: boolean;
        studioId?: unknown;
        appConfig?: unknown;
      };
      return body.success === true && typeof body.studioId === "string"
        ? { studioId: body.studioId, appConfig: body.appConfig ?? null }
        : null;
    },

    getData: async (recordName: string, address: string) => {
      const result = await client.getData({
        recordName,
        address,
      });

      return result;
    },

    recordData: async (
      recordKey: string,
      address: string,
      data: unknown,
      /** One marker or several; reading needs permission on any one of them. */
      options: { marker?: string | string[] }
    ) => {
      const markers = options.marker ? [options.marker].flat() : [];
      console.log(
        `Recording data for record ${recordKey} at address ${address} with markers ${markers.join(", ")}:`,
        data
      );
      return await client.recordData({
        recordKey,
        address,
        data,
        markers:
          markers.length > 0 ? (markers as [string, ...string[]]) : undefined,
      });
    },

    eraseData: async (recordKey: string, address: string) => {
      return client.eraseData({
        recordKey,
        address,
      });
    },

    /**
     * Creates a record owned by `ownerId`, which must be the signed-in user.
     * Fails with `record_already_exists` when the name is taken, and with
     * `subscription_limit_reached` when the owner's plan allows no more.
     */
    createRecord: (recordName: string, ownerId: string) =>
      client.createRecord({ recordName, ownerId }),

    /**
     * Creates a record owned by a studio rather than a person. Only an admin
     * of the studio may, and the studio's plan must allow another record.
     */
    createStudioRecord: (recordName: string, studioId: string) =>
      client.createRecord({ recordName, studioId }),

    /**
     * Creates a studio with the signed-in user as its admin. A studio also
     * gets a record named after its ID, which its members share.
     */
    createStudio: async (
      displayName: string
    ): Promise<StudioResult<{ studioId: string }>> =>
      toStudioResult(await client.createStudio({ displayName }), (result) => ({
        studioId: result.studioId,
      })),

    /** Every studio the signed-in user belongs to, with their role in it. */
    listStudios: async (
      userId: string
    ): Promise<StudioResult<{ studios: StudioMembership[] }>> =>
      toStudioResult(await client.listStudios({ userId }), (result) => ({
        studios: result.studios.map((studio) => ({
          studioId: studio.studioId,
          displayName: studio.displayName,
          role: studio.role,
        })),
      })),

    listStudioMembers: async (
      studioId: string
    ): Promise<StudioResult<{ members: StudioMember[] }>> =>
      toStudioResult(
        await client.listStudioMembers({ studioId }),
        (result) => ({
          members: result.members.map((member) => ({
            userId: member.userId,
            role: member.role,
            name: member.user.displayName || member.user.name || null,
            email: member.user.email ?? null,
          })),
        })
      ),

    /**
     * Adds someone to a studio by their user ID. Only a studio admin may.
     * Fails with `user_not_found` when no account has that ID. There's no
     * by-email version: the server looks emails up outside the Seed Bible
     * comID (casual-simulation/casualos#890), so it can add a different
     * account that shares the address.
     */
    addStudioMemberById: async (
      studioId: string,
      userId: string,
      role: StudioRole
    ): Promise<StudioResult<object>> =>
      toStudioResult(
        await client.addStudioMember({ studioId, addedUserId: userId, role }),
        () => ({})
      ),

    /**
     * Removes someone from a studio. Only a studio admin may, and not
     * themselves: CasualOS refuses that, so a studio can't lose its last admin.
     */
    removeStudioMember: async (
      studioId: string,
      userId: string
    ): Promise<StudioResult<object>> =>
      toStudioResult(
        await client.removeStudioMember({ studioId, removedUserId: userId }),
        () => ({})
      ),

    /** A studio's comID, or null when it has none. */
    getStudioComId: async (
      studioId: string
    ): Promise<StudioResult<{ comId: string | null }>> =>
      toStudioResult(await client.getStudio({ studioId }), (result) => ({
        comId: result.studio.comId ?? null,
      })),

    /**
     * Asks for a comID for a studio. Studio admins only. Answers `approved`
     * when the studio's plan lets CasualOS give it out straight away, or
     * `pending` when someone at CasualOS has to approve it.
     */
    requestStudioComId: async (
      studioId: string,
      comId: string
    ): Promise<StudioResult<{ status: "approved" | "pending" }>> =>
      toStudioResult(
        await client.requestStudioComId({ studioId, comId }),
        // The pinned SDK's types predate `status`. Without it nothing says
        // the request is waiting, so it's taken as done.
        (result) => ({
          status:
            (result as { status?: string }).status === "pending"
              ? "pending"
              : "approved",
        })
      ),

    /** A studio's custom domains. Studio admins only. */
    listCustomDomains: async (
      studioId: string
    ): Promise<StudioResult<{ domains: StudioCustomDomain[] }>> =>
      toStudioResult(
        await (client as unknown as CustomDomainProcedures).listCustomDomains({
          studioId,
        }),
        (result) => ({ domains: result.domains })
      ),

    /**
     * Starts setting up a custom domain for a studio, answering with the DNS
     * records its owner has to add. Studio admins only, and the studio's plan
     * must include custom domains: without it CasualOS answers
     * `not_authorized`, the same as for someone who isn't an admin.
     */
    addCustomDomain: async (
      studioId: string,
      domain: string
    ): Promise<StudioResult<{ records: CustomDomainDnsRecord[] }>> =>
      toStudioResult(
        await (client as unknown as CustomDomainProcedures).addCustomDomain({
          studioId,
          domain,
        }),
        (result) => ({ records: result.items })
      ),

    /**
     * Asks CasualOS to look up a domain's DNS records now. Fails with
     * `not_found` while the records it asked for aren't there yet.
     */
    verifyCustomDomain: async (
      customDomainId: string
    ): Promise<StudioResult<object>> =>
      toStudioResult(
        await (client as unknown as CustomDomainProcedures).verifyCustomDomain({
          customDomainId,
        }),
        () => ({})
      ),

    deleteCustomDomain: async (
      customDomainId: string
    ): Promise<StudioResult<object>> =>
      toStudioResult(
        await (client as unknown as CustomDomainProcedures).deleteCustomDomain({
          customDomainId,
        }),
        () => ({})
      ),

    /**
     * Sets the public settings apps on the domain read from CasualOS's
     * domain lookup; `null` clears them. Anyone can read them, so they must
     * never hold anything secret.
     */
    updateCustomDomainAppConfig: async (
      customDomainId: string,
      appConfig: Record<string, unknown> | null
    ): Promise<StudioResult<object>> =>
      toStudioResult(
        await (
          client as unknown as CustomDomainProcedures
        ).updateCustomDomainAppConfig({ customDomainId, appConfig }),
        () => ({})
      ),

    /**
     * Removes an uploaded file, given the URL `recordFile` returned for it.
     * The SDK's own result type for this procedure leaves out the success
     * case, so the shape callers can rely on is spelled out here.
     */
    eraseFile: async (
      recordKey: string,
      fileUrl: string
    ): Promise<{
      success: boolean;
      errorCode?: string;
      errorMessage?: string;
    }> => {
      const result: unknown = await client.eraseFile({
        recordKey,
        fileUrl,
      });
      return result as {
        success: boolean;
        errorCode?: string;
        errorMessage?: string;
      };
    },

    listDataByMarker,

    /**
     * Creates or replaces a proxy record: a host plus values the server
     * attaches to each request it forwards there. The values are never sent
     * back to the browser, and replacing a proxy replaces all of its `data`.
     */
    recordProxy: (
      recordName: string,
      address: string,
      host: string,
      data: Record<string, string>,
      options: { marker: string }
    ) =>
      (client as unknown as ProxyProcedures).recordProxy({
        recordName,
        item: { address, host, data, markers: [options.marker] },
      }),

    eraseProxy: (recordName: string, address: string) =>
      (client as unknown as ProxyProcedures).eraseProxy({
        recordName,
        address,
      }),

    /**
     * Sends a request through a proxy record. The server fills in the proxy's
     * values and forwards it to the proxy's host; `path` is appended to it.
     */
    proxyRequest: (
      recordName: string,
      address: string,
      request: { path: string; method: ProxyRequestMethod; body?: unknown }
    ) =>
      (client as unknown as ProxyProcedures).proxyRequest({
        recordName,
        address,
        ...request,
      }),

    listAllDataByMarker: async (
      recordName: string,
      marker: string,
      onPage?: () => void
    ): Promise<{
      success: boolean;
      items: { address: string; data: unknown }[];
    }> => {
      return listAllByAddress(
        (lastAddress) => listDataByMarker(recordName, marker, lastAddress),
        onPage
      );
    },

    /**
     * Every data item in a record whose address starts with `prefix`.
     *
     * Listing pages by "addresses after this one", which only works because
     * the server returns a record's items sorted by address. So the items
     * under a prefix sit together: this starts at the prefix and stops at the
     * first address past it, rather than sweeping the whole record the way
     * {@link listAllData} does. Throws when a page fails.
     */
    listDataWithPrefix: async (
      recordName: string,
      prefix: string
    ): Promise<{ address: string; data: unknown }[]> =>
      (
        await listAllByAddress(
          (lastAddress) =>
            client.listData({ recordName, address: lastAddress }),
          undefined,
          {
            startAfter: prefix,
            stopAt: (item) => !item.address.startsWith(prefix),
          }
        )
      ).items,

    /**
     * Every data item in a record, paged by address.
     *
     * The marker-scoped listing above can't answer "everything of mine",
     * because some of what the app writes is marked per chapter — annotations
     * carry `publicRead:annotations/{book}/{chapter}`, so collecting them all
     * by marker would mean 1,189 requests. `listData` takes no marker and
     * walks the record itself, which is one paged sweep instead.
     *
     * Callers get raw `{ address, data }` and are expected to recognise their
     * own items, either by an address prefix or by parsing `data` with their
     * schema. Only items the caller may read come back.
     *
     * Concurrent sweeps of the same record share one set of requests: several
     * callers want different slices of the same items — annotations and
     * highlights, say — and each doing its own sweep would page the whole
     * record twice for the same answer.
     */
    listAllData: (
      recordName: string
    ): Promise<{
      success: boolean;
      items: ListedDataItem[];
    }> => {
      const existing = listAllDataInFlight.get(recordName);
      if (existing) {
        return existing;
      }

      const sweep = listAllByAddress((lastAddress) =>
        client.listData({ recordName, address: lastAddress })
      ).finally(() => {
        listAllDataInFlight.delete(recordName);
      });

      listAllDataInFlight.set(recordName, sweep);
      return sweep;
    },

    /**
     * Asks another user to share `permissions` both ways: once they accept,
     * each of them holds them in the other's record. The set is granted,
     * rejected and revoked together.
     *
     * A target is required. An untargeted request can be accepted by whoever
     * reaches it first, so it would hand the grant to anyone holding its ID.
     */
    requestSharedPermission: (
      recordName: string,
      permissions: SharedMarkerPermission[],
      target: { userId: string } | { email: string },
      options?: { expireTimeMs?: number }
    ) =>
      client.requestSharedPermission({
        recordName,
        permissions,
        targetUserId: "userId" in target ? target.userId : undefined,
        targetUserEmail: "email" in target ? target.email : undefined,
        expireTimeMs: options?.expireTimeMs,
      }),

    /**
     * Accepts a request sent to the signed-in user, granting the requester the
     * permission in `recordName` (the accepter's own record).
     *
     * Accepting a request that is already accepted reports success without
     * granting anything, so success alone doesn't prove a new share exists.
     */
    acceptSharedPermission: (sharedPermissionId: string, recordName: string) =>
      client.acceptSharedPermission({ sharedPermissionId, recordName }),

    /** Declines a request sent to the signed-in user. */
    rejectSharedPermission: (sharedPermissionId: string) =>
      client.rejectSharedPermission({ sharedPermissionId }),

    /**
     * Ends a share from either side, removing the grant from both records. The
     * requester can also use it to withdraw a request nobody has accepted yet.
     */
    revokeSharedPermission: (sharedPermissionId: string) =>
      client.revokeSharedPermission({ sharedPermissionId }),

    /** Every accepted share the signed-in user is part of, as the other party's record. */
    listAllSharedRecords: () =>
      listAllPages("shared records", async (page) => {
        const result = await client.listSharedRecords({ page });
        return result.success
          ? {
              success: true,
              items: result.sharedRecords,
              totalCount: result.totalCount,
            }
          : result;
      }),

    /** Every request the signed-in user has sent, in any status. */
    listAllSentSharedPermissions: () =>
      listAllPages("sent shared permissions", fetchSentPage),

    /**
     * One request the signed-in user sent, found by ID, or null. The server
     * has no lookup by ID, so this pages the sent list (newest first) only as
     * far as the request, which for one just sent is the first page.
     */
    findSentSharedPermission: async (id: string) => {
      const sent = await listAllPages(
        "sent shared permissions",
        fetchSentPage,
        (permission) => permission.id === id
      );
      return sent.find((permission) => permission.id === id) ?? null;
    },

    /**
     * Every request ever sent to the signed-in user, in any status. Callers
     * wanting what still needs an answer must keep `status: "requested"` and
     * drop expired ones themselves; an expired request keeps that status.
     */
    listAllRequestedSharedPermissions: () =>
      listAllPages("requested shared permissions", async (page) => {
        const result = await client.listRequestedSharedPermissions({ page });
        return result.success
          ? {
              success: true,
              items: result.sharedPermissions,
              totalCount: result.totalCount,
            }
          : result;
      }),

    /** The records server's VAPID public key, for subscribing to push. */
    getPushApplicationServerKey: () =>
      client.getNotificationsApplicationServerKey(),

    /**
     * Creates or replaces a notification devices can subscribe to. Its marker
     * decides who may subscribe: `private` means only the record's owner.
     */
    recordNotification: (
      recordName: string,
      address: string,
      options: { description: string; marker: string }
    ) =>
      client.recordNotification({
        recordName,
        item: {
          address,
          description: options.description,
          markers: [options.marker],
        },
      }),

    /**
     * Subscribes the signed-in user to a notification and links this device
     * to them; every device linked to the user receives it. Subscribing again
     * just links the device.
     */
    subscribeToNotification: (
      recordName: string,
      address: string,
      pushSubscription: PushSubscriptionInfo
    ) =>
      client.subscribeToNotification({
        recordName,
        address,
        pushSubscription,
      }),

    /** Links this device's push subscription to the signed-in user. */
    registerPushSubscription: (pushSubscription: PushSubscriptionInfo) =>
      client.registerPushSubscription({ pushSubscription }),

    /**
     * Lets `userId` send the notification at `address` in `recordName` (the
     * signed-in user's own record), and do nothing else there.
     */
    grantNotificationSendPermission: (
      recordName: string,
      address: string,
      userId: string
    ) =>
      client.grantPermission({
        recordName,
        permission: {
          subjectType: "user",
          subjectId: userId,
          resourceKind: "notification",
          resourceId: address,
          action: "send",
          expireTimeMs: null,
        },
      }),

    /**
     * Fetches a page's link preview (title, description, image) from the
     * records server. Resolves null when the page has nothing to show or the
     * server can't preview it. Successful lookups are reused for the rest of
     * the page load; failures aren't, so a later save can try again.
     */
    getLinkPreview: (
      url: string,
      locale?: string
    ): Promise<LinkPreview | null> => {
      const key = `${locale ?? ""} ${url}`;
      const cached = linkPreviews.get(key);
      if (cached) {
        return cached;
      }
      const request = (async () => {
        const result = await client.getLinkPreview({ url, locale });
        if (!result.success) {
          console.warn(
            `[OsManager] No link preview for ${url}: ${result.errorCode}`
          );
          linkPreviews.delete(key);
          return null;
        }
        return toLinkPreview(result);
      })();
      request.catch(() => linkPreviews.delete(key));
      linkPreviews.set(key, request);
      return request;
    },

    /**
     * The record a file in the records server's own storage was uploaded
     * to, or null for a URL anywhere else. The server is asked, rather than
     * the URL's host trusted, since storage hosts differ between servers.
     */
    getFileRecordName: async (fileUrl: string): Promise<string | null> => {
      const result = await client.getFile({ fileUrl });
      if (!result.success) {
        return null;
      }
      // Stored files live at `<storage>/<recordName>/<fileName>`.
      const [recordName] = new URL(fileUrl).pathname.split("/").filter(Boolean);
      return recordName ? decodeURIComponent(recordName) : null;
    },

    /**
     * Whether the signed-in user administers `recordName`: its owner, an
     * admin of its studio, or someone given its admin role. Only they may
     * list a record's permissions, so a listing that succeeds says so
     * without changing anything.
     */
    isRecordAdmin: async (recordName: string): Promise<boolean> => {
      try {
        const result = await client.listPermissions({ recordName });
        return result.success;
      } catch {
        return false;
      }
    },

    /**
     * Reads a file stored on the records server through the signed request
     * the server hands out for it, or null for a URL it doesn't store.
     */
    readFile: async (fileUrl: string): Promise<Blob | null> => {
      const result = await client.getFile({ fileUrl });
      if (!result.success) {
        return null;
      }
      const headers = { ...result.requestHeaders };
      for (const header of UNSAFE_HEADERS) {
        delete headers[header];
      }
      const response = await fetch(result.requestUrl, {
        method: result.requestMethod,
        headers,
        // An <img> showing the same file may have cached it without the CORS
        // headers a fetch needs, which would make the read fail.
        cache: "no-store",
      });
      if (!response.ok) {
        throw new Error(
          `Failed to read file. (${response.status} ${response.statusText})`
        );
      }
      return response.blob();
    },

    recordFile: async (
      recordKey: string,
      data: object | string | number | boolean,
      options: { mimeType?: string; marker?: string }
    ) => {
      const result = await uploadFile(
        recordKey,
        data,
        client,
        options.marker ? [options.marker] : undefined,
        options.mimeType
      );
      return {
        success: true,
        url: result.fileUrl,
      };
    },

    requestWakeLock: async () => {
      if ("wakeLock" in navigator) {
        try {
          currentWakeLock = await navigator.wakeLock.request("screen");
          currentWakeLock.addEventListener("release", () => {
            console.log("Wake Lock was released");
            currentWakeLock = null;
          });
          console.log("Wake Lock is active");
          return currentWakeLock;
        } catch (err) {
          console.error(`Unable to acquire Wake Lock:`, err);
        }
      }
      return null;
    },

    disableWakeLock: async () => {
      if (currentWakeLock) {
        await currentWakeLock.release();
        currentWakeLock = null;
        console.log("Wake Lock released");
      }
    },

    getSharedDocument,
    watchSharedDocumentSaved,

    /**
     * Times one round trip to the records server over the inst websocket,
     * for estimating how far this device's clock is from the server's (see
     * `ServerClock`). Waits for the connection if it isn't open yet.
     */
    sampleServerTime: (): Promise<TimeSample> =>
      getInstClient().sampleServerTime(),

    promptToInstallPWA: async (): Promise<{
      outcome: "accepted" | "dismissed";
      platform: string;
    }> => {
      if (!deferredInstallPrompt) {
        // No captured event: the browser doesn't support programmatic install
        // (e.g. iOS Safari), the app is already installed, or the prompt has
        // already been consumed.
        throw new Error("PWA installation is not available on this device");
      }

      const promptEvent = deferredInstallPrompt;
      // The event can only be used once — clear it before awaiting the choice.
      deferredInstallPrompt = null;

      await promptEvent.prompt();
      return promptEvent.userChoice;
    },
  };
}

/**
 * Uploads a file to the records server. Returns the URL of the file that was uploaded.
 * @param recordNameOrKey The name or key of the record to upload to.
 * @param data The data to upload
 * @param sessionKey The session key to use for authentication.
 */
export async function uploadFile(
  recordNameOrKey: string,
  data: object | string | number | boolean,
  client: ReturnType<typeof createRecordsClient>,
  markers: string[] = ["publicRead"],
  providedMimeType?: string
) {
  // Pinned to `ArrayBuffer` (rather than the default `ArrayBufferLike`) so it
  // satisfies `fetch`'s `BodyInit` when uploaded below. All three branches
  // already produce a plain-ArrayBuffer-backed view.
  let encodedData: Uint8Array<ArrayBuffer>;
  let mimeType: string;
  if (isArrayBuffer(data)) {
    encodedData = new Uint8Array(data);
    mimeType = providedMimeType || "application/octet-stream";
  } else if (data instanceof Blob) {
    encodedData = await data.bytes();
    mimeType = providedMimeType || data.type || "application/octet-stream";
  } else {
    const json = stringify(data);
    encodedData = new TextEncoder().encode(json);
    mimeType = providedMimeType || "application/json";
  }
  const byteLength = encodedData.byteLength;
  const hash = getHash(encodedData);

  const recordFileResult = await client.recordFile({
    recordKey: recordNameOrKey,
    fileSha256Hex: hash,
    fileMimeType: mimeType,
    fileByteLength: byteLength,
    markers: markers as [string, ...string[]],
  });

  let fileUrl: string;
  if (recordFileResult.success === false) {
    if (recordFileResult.errorCode !== "file_already_exists") {
      throw new Error(
        "Failed to record file: " +
          recordFileResult.errorCode +
          " " +
          recordFileResult.errorMessage
      );
    } else {
      fileUrl = (recordFileResult as RecordFileFailure).existingFileUrl!;
    }
  } else {
    const method = recordFileResult.uploadMethod;
    const url = (fileUrl = recordFileResult.uploadUrl);
    const headers = { ...recordFileResult.uploadHeaders };

    for (const header of UNSAFE_HEADERS) {
      delete headers[header];
    }

    const uploadResult = await fetch(url, {
      method,
      headers,
      body: encodedData,
    });

    if (!uploadResult.ok) {
      throw new Error(
        `Failed to upload file. (${uploadResult.status} ${uploadResult.statusText})`
      );
    } else {
      console.log("Successfully uploaded AUX file.");
    }
  }

  return {
    fileUrl,
    sha256Hash: hash,
  };
}

function getHash(buffer: Uint8Array): string {
  return sha256().update(buffer).digest("hex");
}
