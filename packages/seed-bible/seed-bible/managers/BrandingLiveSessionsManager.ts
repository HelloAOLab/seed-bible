import * as z from "zod/v4";
import { effect, signal, type ReadonlySignal } from "@preact/signals";
import type { LoginManager } from "./LoginManager";
import type { CasualOSManager } from "./OsManager";
import {
  customizationRecordName,
  type SeedBibleCustomization,
} from "./CustomizationsManager";
import { parseRecordLocator } from "./SharedPagePath";

/** The longest title a live session can have. */
export const MAX_LIVE_SESSION_TITLE_LENGTH = 100;

/**
 * Members can see every live session in the branding's record; nobody else
 * needs to, so the entries aren't public.
 */
const LIVE_SESSION_MARKER = "private";

/**
 * A running session's public copy, which the branding's Today screen shows to
 * every visitor. It holds only what joining needs, and is erased once the
 * session ends.
 */
const LIVE_NOW_MARKER = "publicRead:seedBibleLiveNow";

/**
 * How long after it started a session still shows on the Today screen. A
 * session whose starter's device went away before marking it ended would
 * otherwise show as live forever.
 */
export const LIVE_NOW_MAX_AGE_MS = 12 * 60 * 60 * 1000;

/** How often an open Today screen checks for sessions starting or ending. */
export const LIVE_NOW_REFRESH_MS = 60_000;

const liveNowSchema = z.object({
  sessionId: z.string().min(1),
  customizationId: z.string().min(1),
  title: z.string(),
  streamUrl: z.string().nullable(),
  startedAt: z.number(),
});

/** A branding's running session, as visitors to its Today screen see it. */
export type LiveNowSession = z.infer<typeof liveNowSchema>;

const liveSessionSchema = z.object({
  sessionId: z.string().min(1),
  customizationId: z.string().min(1),
  title: z.string(),
  streamUrl: z.string().nullable(),
  startedAt: z.number(),
  startedBy: z.string(),
  startedByName: z.string().nullable(),
  endedAt: z.number().nullable(),
});

/** A shared session a member started for a Custom Branding. */
export type BrandingLiveSession = z.infer<typeof liveSessionSchema>;

type BrandingRef = Pick<SeedBibleCustomization, "id" | "studioId">;

function liveSessionsPrefix(customizationId: string): string {
  return `liveSession/${customizationId}/`;
}

function liveSessionAddress(customizationId: string, sessionId: string) {
  return `${liveSessionsPrefix(customizationId)}${sessionId}`;
}

function liveNowAddress(customizationId: string, sessionId: string) {
  return `liveNow/${customizationId}/${sessionId}`;
}

export class BrandingLiveSessionsError extends Error {
  constructor(
    message: string,
    readonly code: string | null = null
  ) {
    super(message);
    this.name = "BrandingLiveSessionsError";
  }
}

export interface BrandingLiveSessionsManager {
  /** The branding's live sessions, newest first. */
  list: (customization: BrandingRef) => Promise<BrandingLiveSession[]>;
  /**
   * Saves a session so the branding's other members see it, and while it's
   * running, so visitors to the branding's Today screen see it too. Throws
   * with code `live_now_failed` when only the Today screen's copy failed.
   */
  save: (
    customization: BrandingRef,
    entry: BrandingLiveSession
  ) => Promise<void>;
  /** Takes a session off the branding's list and its Today screen. */
  remove: (customization: BrandingRef, sessionId: string) => Promise<void>;
  /**
   * The running sessions of the branding a `recordName.id` locator names, as
   * anyone can read them, newest first.
   */
  listLiveNow: (customizationLocator: string) => Promise<LiveNowSession[]>;
  /**
   * Keeps the running sessions of the branding `customizationLocator` names
   * up to date while `active` is true, checking every
   * `LIVE_NOW_REFRESH_MS`. Empty while inactive or without a branding.
   */
  watchLiveNow: (
    customizationLocator: ReadonlySignal<string | null>,
    active: ReadonlySignal<boolean>
  ) => ReadonlySignal<readonly LiveNowSession[]>;
}

export function createBrandingLiveSessionsManager(
  os: CasualOSManager,
  login: Pick<LoginManager, "userId">
): BrandingLiveSessionsManager {
  const recordNameFor = (customization: BrandingRef): string => {
    const userId = login.userId.peek();
    if (!customization.studioId && !userId) {
      throw new BrandingLiveSessionsError("Not signed in", "not_logged_in");
    }
    return customizationRecordName(customization, userId ?? "");
  };

  const list = async (
    customization: BrandingRef
  ): Promise<BrandingLiveSession[]> => {
    const items = await os.listDataWithPrefix(
      recordNameFor(customization),
      liveSessionsPrefix(customization.id)
    );
    const sessions: BrandingLiveSession[] = [];
    for (const item of items) {
      const parsed = liveSessionSchema.safeParse(item.data);
      if (parsed.success) {
        sessions.push(parsed.data);
      }
    }
    return sessions.sort((a, b) => b.startedAt - a.startedAt);
  };

  const save = async (
    customization: BrandingRef,
    entry: BrandingLiveSession
  ): Promise<void> => {
    const result = await os.recordData(
      recordNameFor(customization),
      liveSessionAddress(customization.id, entry.sessionId),
      entry,
      { marker: LIVE_SESSION_MARKER }
    );
    if (!result.success) {
      throw new BrandingLiveSessionsError(
        result.errorMessage ?? "Failed to save the live session",
        result.errorCode ?? null
      );
    }
    const recordName = recordNameFor(customization);
    const address = liveNowAddress(customization.id, entry.sessionId);
    const publicResult =
      entry.endedAt === null
        ? await os.recordData(
            recordName,
            address,
            {
              sessionId: entry.sessionId,
              customizationId: entry.customizationId,
              title: entry.title,
              streamUrl: entry.streamUrl,
              startedAt: entry.startedAt,
            } satisfies LiveNowSession,
            { marker: LIVE_NOW_MARKER }
          )
        : await os.eraseData(recordName, address);
    if (!publicResult.success && publicResult.errorCode !== "data_not_found") {
      throw new BrandingLiveSessionsError(
        publicResult.errorMessage ?? "Failed to update the Today screen",
        "live_now_failed"
      );
    }
  };

  const remove = async (
    customization: BrandingRef,
    sessionId: string
  ): Promise<void> => {
    const recordName = recordNameFor(customization);
    const results = await Promise.all([
      os.eraseData(recordName, liveSessionAddress(customization.id, sessionId)),
      os.eraseData(recordName, liveNowAddress(customization.id, sessionId)),
    ]);
    for (const result of results) {
      if (!result.success && result.errorCode !== "data_not_found") {
        throw new BrandingLiveSessionsError(
          result.errorMessage ?? "Failed to remove the live session",
          result.errorCode ?? null
        );
      }
    }
  };

  const listLiveNow = async (
    customizationLocator: string
  ): Promise<LiveNowSession[]> => {
    const locator = parseRecordLocator(customizationLocator);
    if (!locator) {
      return [];
    }
    const result = await os.listAllDataByMarker(
      locator.recordName,
      LIVE_NOW_MARKER
    );
    if (!result.success) {
      throw new BrandingLiveSessionsError("Failed to list live sessions");
    }
    const oldest = Date.now() - LIVE_NOW_MAX_AGE_MS;
    const sessions: LiveNowSession[] = [];
    for (const item of result.items) {
      const parsed = liveNowSchema.safeParse(item.data);
      if (
        parsed.success &&
        parsed.data.customizationId === locator.address &&
        parsed.data.startedAt >= oldest
      ) {
        sessions.push(parsed.data);
      }
    }
    return sessions.sort((a, b) => b.startedAt - a.startedAt);
  };

  const watchLiveNow = (
    customizationLocator: ReadonlySignal<string | null>,
    active: ReadonlySignal<boolean>
  ): ReadonlySignal<readonly LiveNowSession[]> => {
    const sessions = signal<readonly LiveNowSession[]>([]);
    effect(() => {
      const locator = customizationLocator.value;
      if (!active.value || !locator) {
        sessions.value = [];
        return;
      }
      let stopped = false;
      const refresh = async () => {
        try {
          const next = await listLiveNow(locator);
          if (!stopped) {
            sessions.value = next;
          }
        } catch (error) {
          // Keeps what was showing: a missed check shouldn't hide a session.
          console.error("Failed to check for live sessions:", error);
        }
      };
      void refresh();
      const timer = setInterval(() => void refresh(), LIVE_NOW_REFRESH_MS);
      return () => {
        stopped = true;
        clearInterval(timer);
      };
    });
    return sessions;
  };

  return { list, save, remove, listLiveNow, watchLiveNow };
}
