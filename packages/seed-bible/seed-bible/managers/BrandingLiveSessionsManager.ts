import * as z from "zod/v4";
import type { LoginManager } from "./LoginManager";
import type { CasualOSManager } from "./OsManager";
import {
  customizationRecordName,
  type SeedBibleCustomization,
} from "./CustomizationsManager";

/** The longest title a live session can have. */
export const MAX_LIVE_SESSION_TITLE_LENGTH = 100;

/**
 * Members can see every live session in the branding's record; nobody else
 * needs to, so the entries aren't public.
 */
const LIVE_SESSION_MARKER = "private";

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
  /** Saves a session so the branding's other members see it. */
  save: (
    customization: BrandingRef,
    entry: BrandingLiveSession
  ) => Promise<void>;
  /** Takes a session off the branding's list. */
  remove: (customization: BrandingRef, sessionId: string) => Promise<void>;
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
  };

  const remove = async (
    customization: BrandingRef,
    sessionId: string
  ): Promise<void> => {
    const result = await os.eraseData(
      recordNameFor(customization),
      liveSessionAddress(customization.id, sessionId)
    );
    if (!result.success && result.errorCode !== "data_not_found") {
      throw new BrandingLiveSessionsError(
        result.errorMessage ?? "Failed to remove the live session",
        result.errorCode ?? null
      );
    }
  };

  return { list, save, remove };
}
