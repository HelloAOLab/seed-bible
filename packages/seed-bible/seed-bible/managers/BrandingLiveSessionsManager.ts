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
import { webUrlSchema } from "./customizationModel";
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
 * How often a member's device in a running session says it's still running,
 * by refreshing the session's `lastSeenAt`.
 */
export const LIVE_SESSION_HEARTBEAT_MS = 4 * 60 * 1000;

/**
 * How long a running session shows as live without a member's device in it
 * saying so. A session whose end nobody who could mark it saw (the host's
 * device died, or only non-members were left) would otherwise show as live
 * forever. Several heartbeats long, so one missed doesn't hide it.
 */
export const LIVE_SESSION_STALE_MS = 15 * 60 * 1000;

/** How many times ending a session tries to take it off the Today screen. */
const END_ATTEMPTS = 3;

/**
 * A stream link as stored: a public web address or nothing. The setup form
 * only saves those, but a session's details can be written by anyone in it,
 * so what's read back is checked before it's put in a link.
 */
const streamUrlSchema = webUrlSchema.nullable().catch(null);

/** How often an open Today screen checks for sessions starting or ending. */
export const LIVE_NOW_REFRESH_MS = 60_000;

const liveNowSchema = z.object({
  id: z.string().min(1),
  sessionId: z.string().min(1),
  customizationId: z.string().min(1),
  title: z.string(),
  description: z.string().nullable().default(null),
  streamUrl: streamUrlSchema,
  thumbnailUrl: z.string().nullable(),
  startedAt: z.number(),
  /** When a member's device in the session last said it was running. */
  lastSeenAt: z.number().optional(),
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
  streamUrl: streamUrlSchema,
  thumbnailUrl: z.string().nullable(),
  createdAt: z.number(),
  updatedAt: z.number(),
  startedAt: z.number().nullable(),
  startedBy: z.string().nullable(),
  startedByName: z.string().nullable(),
  endedAt: z.number().nullable(),
  /** When a member's device in the session last said it was running. */
  lastSeenAt: z.number().optional(),
});

/** A shared session members prepared or started for a Custom Branding. */
export type BrandingLiveSession = z.infer<typeof liveSessionSchema>;

/**
 * Whether a session marked live has gone quiet: no member's device in it
 * has said it's running for `LIVE_SESSION_STALE_MS`. It may have ended
 * without anyone able to mark it so.
 */
export function isLiveSessionStale(
  session: {
    startedAt: number | null;
    lastSeenAt?: number;
    updatedAt?: number;
  },
  now = Date.now()
): boolean {
  const seen = session.lastSeenAt ?? session.startedAt ?? session.updatedAt;
  return seen === undefined || seen === null
    ? false
    : now - seen > LIVE_SESSION_STALE_MS;
}

/** What a member fills in when setting a session up, or changes later. */
export interface BrandingLiveSessionDetails {
  title: string;
  description: string | null;
  streamUrl: string | null;
  thumbnailUrl: string | null;
}

type BrandingRef = Pick<SeedBibleCustomization, "id" | "studioId">;

/** Where a branding's sessions are kept: its record, and its id there. */
interface BrandingPlace {
  recordName: string;
  customizationId: string;
}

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
  /** The session as stored now, or null when it's gone. */
  get: (
    customization: BrandingRef,
    id: string
  ) => Promise<BrandingLiveSession | null>;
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
   * Keeps a branding session's listing in step with the session while this
   * device is in it: refreshes its `lastSeenAt` every
   * `LIVE_SESSION_HEARTBEAT_MS`, and marks it ended once `endedAt` is set,
   * taking it off the Today screen first. Works on any member's device in
   * the session, so a reload or a co-host taking over doesn't leave it
   * showing as live; on anyone else's it quietly does nothing, since they
   * can't change the branding's list. `onEndFailed` runs when the session
   * ended but may still show on the Today screen. Returns a function that
   * stops it, without marking anything.
   */
  trackSession: (options: {
    /** The session's `customization`, a `recordName.id` locator. */
    customizationLocator: string;
    sessionId: string;
    /** The listing's id, when known; found by `sessionId` otherwise. */
    entryId?: string;
    endedAt: ReadonlySignal<number | null>;
    onEndFailed?: () => void;
  }) => () => void;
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
  const placeOf = (customization: BrandingRef): BrandingPlace => ({
    recordName: recordNameFor(customization),
    customizationId: customization.id,
  });

  const listIn = async (
    place: BrandingPlace
  ): Promise<BrandingLiveSession[]> => {
    const items = await os.listDataWithPrefix(
      place.recordName,
      liveSessionsPrefix(place.customizationId)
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
  const list = (customization: BrandingRef) => listIn(placeOf(customization));

  const eraseLiveNow = async (
    place: BrandingPlace,
    id: string,
    attempts = 1
  ): Promise<void> => {
    let lastError: string | null = null;
    for (let attempt = 0; attempt < attempts; attempt++) {
      const result = await os.eraseData(
        place.recordName,
        liveNowAddress(place.customizationId, id)
      );
      if (result.success || result.errorCode === "data_not_found") {
        return;
      }
      lastError = result.errorMessage ?? null;
    }
    throw new BrandingLiveSessionsError(
      lastError ?? "Failed to update the Today screen",
      "live_now_failed"
    );
  };

  const saveIn = async (
    place: BrandingPlace,
    entry: BrandingLiveSession
  ): Promise<void> => {
    const isLive = entry.status === "live" && !!entry.sessionId;
    // Off the Today screen first, so visitors are never sent to a session
    // the members' list already calls over. When that fails, the list is
    // left as it was, so it still matches what visitors see.
    if (!isLive) {
      await eraseLiveNow(
        place,
        entry.id,
        entry.status === "ended" ? END_ATTEMPTS : 1
      );
    }
    const result = await os.recordData(
      place.recordName,
      liveSessionAddress(place.customizationId, entry.id),
      entry,
      { marker: LIVE_SESSION_MARKER }
    );
    if (!result.success) {
      throw new BrandingLiveSessionsError(
        result.errorMessage ?? "Failed to save the live session",
        result.errorCode ?? null
      );
    }
    if (!isLive) {
      return;
    }
    const publicResult = await os.recordData(
      place.recordName,
      liveNowAddress(place.customizationId, entry.id),
      {
        id: entry.id,
        sessionId: entry.sessionId!,
        customizationId: entry.customizationId,
        title: entry.title,
        description: entry.description,
        streamUrl: entry.streamUrl,
        thumbnailUrl: entry.thumbnailUrl,
        startedAt: entry.startedAt ?? entry.updatedAt,
        lastSeenAt: entry.lastSeenAt ?? entry.startedAt ?? entry.updatedAt,
      } satisfies LiveNowSession,
      { marker: LIVE_NOW_MARKER }
    );
    if (!publicResult.success) {
      throw new BrandingLiveSessionsError(
        publicResult.errorMessage ?? "Failed to update the Today screen",
        "live_now_failed"
      );
    }
  };
  const save = (customization: BrandingRef, entry: BrandingLiveSession) =>
    saveIn(placeOf(customization), entry);

  const getIn = async (
    place: BrandingPlace,
    id: string
  ): Promise<BrandingLiveSession | null> => {
    const result = await os.getData(
      place.recordName,
      liveSessionAddress(place.customizationId, id)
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
    return parsed.success ? parsed.data : null;
  };
  const get = (customization: BrandingRef, id: string) =>
    getIn(placeOf(customization), id);

  const updateIn = async (
    place: BrandingPlace,
    id: string,
    apply: (current: BrandingLiveSession) => BrandingLiveSession | null
  ): Promise<BrandingLiveSession | null> => {
    const current = await getIn(place, id);
    const next = current ? apply(current) : null;
    if (next) {
      await saveIn(place, next);
    }
    return next;
  };
  const update = (
    customization: BrandingRef,
    id: string,
    apply: (current: BrandingLiveSession) => BrandingLiveSession | null
  ) => updateIn(placeOf(customization), id, apply);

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
    const now = Date.now();
    const sessions: LiveNowSession[] = [];
    for (const item of result.items) {
      const parsed = liveNowSchema.safeParse(item.data);
      if (
        parsed.success &&
        parsed.data.customizationId === locator.address &&
        !isLiveSessionStale(parsed.data, now)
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

  const trackSession: BrandingLiveSessionsManager["trackSession"] = ({
    customizationLocator,
    sessionId,
    entryId,
    endedAt,
    onEndFailed,
  }) => {
    const locator = parseRecordLocator(customizationLocator);
    if (!locator) {
      return () => undefined;
    }
    const place: BrandingPlace = {
      recordName: locator.recordName,
      customizationId: locator.address,
    };
    const isThisSession = (current: BrandingLiveSession) =>
      current.status === "live" && current.sessionId === sessionId;
    // Set once the entry is found, or found missing (null).
    let id: string | null | undefined = entryId;
    let left = false;
    let ending = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    let stopWatching: (() => void) | null = null;
    const quiet = () => {
      if (timer !== null) clearInterval(timer);
      timer = null;
      stopWatching?.();
      stopWatching = null;
    };

    // From the stored entry, which other members may have edited since,
    // and not at all if they removed it or another device in the session
    // already marked it.
    const end = (at: number) => {
      if (ending || !id) return;
      ending = true;
      quiet();
      updateIn(place, id, (current) =>
        isThisSession(current)
          ? { ...current, status: "ended", updatedAt: at, endedAt: at }
          : null
      ).catch((error) => {
        console.error("Failed to mark the live session ended:", error);
        onEndFailed?.();
      });
    };

    const begin = () => {
      if (!id) return;
      const at = endedAt.peek();
      if (at !== null) {
        end(at);
        return;
      }
      if (left) return;
      timer = setInterval(() => {
        if (!id) return;
        updateIn(place, id, (current) =>
          isThisSession(current) ? { ...current, lastSeenAt: Date.now() } : null
        ).then(
          (saved) => {
            if (!saved) quiet();
          },
          (error) => {
            console.error("Failed to refresh the live session:", error);
          }
        );
      }, LIVE_SESSION_HEARTBEAT_MS);
      stopWatching = endedAt.subscribe((value) => {
        if (value !== null) end(value);
      });
    };

    if (id) {
      begin();
    } else {
      // Someone who isn't a member can't read the list, and has nothing to
      // keep in step.
      listIn(place).then(
        (entries) => {
          id = entries.find(isThisSession)?.id ?? null;
          begin();
        },
        () => {
          id = null;
        }
      );
    }

    // Leaving a session that has ended (its tab closes as soon as it ends,
    // maybe before the end was seen here) still marks it.
    return () => {
      left = true;
      const at = endedAt.peek();
      if (at !== null) {
        end(at);
      } else {
        quiet();
      }
    };
  };

  return {
    list,
    save,
    get,
    update,
    remove,
    uploadThumbnail,
    listLiveNow,
    watchLiveNow,
    trackSession,
  };
}
