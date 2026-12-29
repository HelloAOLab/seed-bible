import * as z from "zod/v4";
import { effect, signal, type ReadonlySignal } from "@preact/signals";
import type { LoginManager } from "./LoginManager";
import type { CasualOSManager } from "./OsManager";
import {
  CUSTOMIZATION_MARKER,
  customizationRecordName,
  type SeedBibleCustomization,
} from "./CustomizationsManager";
import { parseRecordLocator } from "./SharedPagePath";
import { videoThumbnailUrl } from "./resolveLinkMedia";

/** The longest title a live session can have. */
export const MAX_LIVE_SESSION_TITLE_LENGTH = 100;

/** The longest description a live session can have. */
export const MAX_LIVE_SESSION_DESCRIPTION_LENGTH = 500;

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
  id: z.string().min(1),
  sessionId: z.string().min(1),
  customizationId: z.string().min(1),
  title: z.string(),
  description: z.string().nullable().default(null),
  streamUrl: z.string().nullable(),
  thumbnailUrl: z.string().nullable(),
  startedAt: z.number(),
});

/** A branding's running session, as visitors to its Today screen see it. */
export type LiveNowSession = z.infer<typeof liveNowSchema>;

/**
 * The picture to show for a session: its own, or else the one the video
 * site shows for its stream (see `videoThumbnailUrl`). Null when it has
 * neither.
 */
export function liveSessionThumbnail(session: {
  thumbnailUrl: string | null;
  streamUrl: string | null;
}): string | null {
  return (
    session.thumbnailUrl ??
    (session.streamUrl ? videoThumbnailUrl(session.streamUrl) : null)
  );
}

/**
 * Where a branding's session is: being prepared (`draft`, seen only by
 * members), running (`live`, also on the Today screen), or over (`ended`).
 */
export const BRANDING_LIVE_SESSION_STATUSES = [
  "draft",
  "live",
  "ended",
] as const;

const liveSessionSchema = z.object({
  /** Stays the same from draft to ended. */
  id: z.string().min(1),
  customizationId: z.string().min(1),
  status: z.enum(BRANDING_LIVE_SESSION_STATUSES),
  /** The shared session people join; null until it starts. */
  sessionId: z.string().min(1).nullable(),
  title: z.string(),
  description: z.string().nullable().default(null),
  streamUrl: z.string().nullable(),
  thumbnailUrl: z.string().nullable(),
  createdAt: z.number(),
  updatedAt: z.number(),
  startedAt: z.number().nullable(),
  startedBy: z.string().nullable(),
  startedByName: z.string().nullable(),
  endedAt: z.number().nullable(),
});

/** A shared session members prepared or started for a Custom Branding. */
export type BrandingLiveSession = z.infer<typeof liveSessionSchema>;

/** What a member fills in when setting a session up, or changes later. */
export interface BrandingLiveSessionDetails {
  title: string;
  description: string | null;
  streamUrl: string | null;
  thumbnailUrl: string | null;
}

type BrandingRef = Pick<SeedBibleCustomization, "id" | "studioId">;

function liveSessionsPrefix(customizationId: string): string {
  return `liveSession/${customizationId}/`;
}

function liveSessionAddress(customizationId: string, sessionId: string) {
  return `${liveSessionsPrefix(customizationId)}${sessionId}`;
}

function liveNowAddress(customizationId: string, id: string) {
  return `liveNow/${customizationId}/${id}`;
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
  /** The branding's sessions, drafts included, most recently changed first. */
  list: (customization: BrandingRef) => Promise<BrandingLiveSession[]>;
  /**
   * Saves a session so the branding's other members see it, and while it's
   * live, so visitors to the branding's Today screen see it too. Throws
   * with code `live_now_failed` when only the Today screen's copy failed.
   */
  save: (
    customization: BrandingRef,
    entry: BrandingLiveSession
  ) => Promise<void>;
  /**
   * Saves what `apply` makes of the session as it's stored now, so a change
   * made elsewhere in the meantime isn't lost. Nothing is saved when `apply`
   * returns null or the session is gone, and the result is null then.
   */
  update: (
    customization: BrandingRef,
    id: string,
    apply: (current: BrandingLiveSession) => BrandingLiveSession | null
  ) => Promise<BrandingLiveSession | null>;
  /** Takes a session off the branding's list and its Today screen. */
  remove: (customization: BrandingRef, id: string) => Promise<void>;
  /**
   * Stores an image in the branding's record, where anyone can see it, and
   * returns its URL for a session's thumbnail.
   */
  uploadThumbnail: (customization: BrandingRef, file: File) => Promise<string>;
  /**
   * The running sessions of the branding a `recordName.id` locator names, as
   * anyone can read them, newest first.
   */
  listLiveNow: (customizationLocator: string) => Promise<LiveNowSession[]>;
  /**
   * Keeps the running sessions of the branding `customizationLocator` names
   * up to date while `active` is true, checking every
   * `LIVE_NOW_REFRESH_MS`, and as last seen while it's false. Empty without
   * a branding, and until the first check for a new one.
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
    return sessions.sort((a, b) => b.updatedAt - a.updatedAt);
  };

  const save = async (
    customization: BrandingRef,
    entry: BrandingLiveSession
  ): Promise<void> => {
    const result = await os.recordData(
      recordNameFor(customization),
      liveSessionAddress(customization.id, entry.id),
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
    const address = liveNowAddress(customization.id, entry.id);
    const publicResult =
      entry.status === "live" && entry.sessionId
        ? await os.recordData(
            recordName,
            address,
            {
              id: entry.id,
              sessionId: entry.sessionId,
              customizationId: entry.customizationId,
              title: entry.title,
              description: entry.description,
              streamUrl: entry.streamUrl,
              thumbnailUrl: entry.thumbnailUrl,
              startedAt: entry.startedAt ?? entry.updatedAt,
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

  const update = async (
    customization: BrandingRef,
    id: string,
    apply: (current: BrandingLiveSession) => BrandingLiveSession | null
  ): Promise<BrandingLiveSession | null> => {
    const result = await os.getData(
      recordNameFor(customization),
      liveSessionAddress(customization.id, id)
    );
    if (!result.success) {
      if (result.errorCode === "data_not_found") {
        return null;
      }
      throw new BrandingLiveSessionsError(
        result.errorMessage ?? "Failed to read the live session",
        result.errorCode ?? null
      );
    }
    const parsed = liveSessionSchema.safeParse(result.data);
    if (!parsed.success) {
      return null;
    }
    const next = apply(parsed.data);
    if (next) {
      await save(customization, next);
    }
    return next;
  };

  const remove = async (
    customization: BrandingRef,
    id: string
  ): Promise<void> => {
    const recordName = recordNameFor(customization);
    const results = await Promise.all([
      os.eraseData(recordName, liveSessionAddress(customization.id, id)),
      os.eraseData(recordName, liveNowAddress(customization.id, id)),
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

  const uploadThumbnail = async (
    customization: BrandingRef,
    file: File
  ): Promise<string> => {
    const result = await os.recordFile(recordNameFor(customization), file, {
      mimeType: file.type,
      marker: CUSTOMIZATION_MARKER,
    });
    return result.url;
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
    let shownFor: string | null = null;
    effect(() => {
      const locator = customizationLocator.value;
      if (locator !== shownFor) {
        shownFor = locator;
        sessions.value = [];
      }
      // While inactive what was last seen stays, so coming back to the page
      // doesn't blink the branding's live badge off until the next check.
      if (!active.value || !locator) {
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

  return {
    list,
    save,
    update,
    remove,
    uploadThumbnail,
    listLiveNow,
    watchLiveNow,
  };
}
