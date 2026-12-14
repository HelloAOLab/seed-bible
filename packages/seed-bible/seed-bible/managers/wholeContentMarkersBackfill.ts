import { effect, type ReadonlySignal } from "@preact/signals";
import { annotationSchema, getAnnotationMarker } from "./AnnotationsManager";
import {
  chapterHighlightsSchema,
  highlightsSyncDomain,
  parseChapterHighlightsAddress,
} from "./HighlightsManager";
import {
  ALL_ANNOTATIONS_MARKER,
  ALL_HIGHLIGHTS_MARKER,
} from "./friendContentMarkers";
import type { CasualOSManager, ListedDataItem } from "./OsManager";

/** Bumped if the markers change again, so the pass runs once more. */
const DONE_KEY_PREFIX = "seed-bible:whole-content-markers:v1:";

/** How many records are re-marked at once. */
const WRITE_BATCH = 4;

export interface BackfillResult {
  /** Records that needed the marker and got it. */
  updated: number;
  /** Records that needed it but couldn't be written; the next run retries. */
  failed: number;
  /** True when an earlier run on this device already finished. */
  skipped: boolean;
}

/**
 * The markers an item in the user's own record should carry, when it is a
 * note or a chapter's highlights still missing its whole-Bible marker.
 * Null for anything else, or for one that already has it.
 */
function missingMarkers(item: ListedDataItem): string[] | null {
  const existing = item.markers ?? [];
  if (parseChapterHighlightsAddress(item.address)) {
    const parsed = chapterHighlightsSchema.safeParse(item.data);
    if (!parsed.success || existing.includes(ALL_HIGHLIGHTS_MARKER)) {
      return null;
    }
    return [
      ...new Set([
        ...existing,
        ...[highlightsSyncDomain.marker(item.address, parsed.data)].flat(),
      ]),
    ];
  }

  const note = annotationSchema.safeParse(item.data);
  if (!note.success || existing.includes(ALL_ANNOTATIONS_MARKER)) {
    return null;
  }
  // Only a note in the default group: one written under another group's
  // marker isn't part of the user's own notes. A listing that came back
  // without markers can't tell the two apart, so it is left alone.
  const chapterMarker = getAnnotationMarker(
    note.data.bookId,
    note.data.chapterNumber
  );
  if (!existing.includes(chapterMarker)) {
    return null;
  }
  return [...existing, ALL_ANNOTATIONS_MARKER];
}

/**
 * Adds the whole-Bible markers (see `friendContentMarkers.ts`) to the notes
 * and highlights the user saved before every write carried them, so friends
 * can find those too. Rewrites each record at its own address with the same
 * data, so nothing is copied and nothing changes for the user.
 *
 * Runs once per account per device: a finished pass is remembered, and one
 * with failures stops there and runs again next time.
 *
 * The listing only says which records need the marker. Each is read again
 * just before it's written back, and that copy is the one written, so an
 * edit made while the pass works through a long list isn't undone. Only an
 * edit landing between that read and its write, one round trip apart, could
 * still be lost.
 */
export async function backfillWholeContentMarkers(
  os: Pick<CasualOSManager, "listAllData" | "getData" | "recordData">,
  userId: string,
  storage: Pick<Storage, "getItem" | "setItem"> | null
): Promise<BackfillResult> {
  const doneKey = `${DONE_KEY_PREFIX}${userId}`;
  if (storage?.getItem(doneKey)) {
    return { updated: 0, failed: 0, skipped: true };
  }

  const { items } = await os.listAllData(userId);
  const pending = items.filter((item) => missingMarkers(item) !== null);

  const remark = async (
    address: string
  ): Promise<"updated" | "unneeded" | "failed"> => {
    const current = await os.getData(userId, address);
    if (!current.success) {
      // Deleted since the listing: nothing left to mark.
      return current.errorCode === "data_not_found" ? "unneeded" : "failed";
    }
    const markers = missingMarkers({
      address,
      data: current.data,
      markers: current.markers,
    });
    if (!markers) {
      return "unneeded";
    }
    const written = await os.recordData(userId, address, current.data, {
      marker: markers,
    });
    return written.success ? "updated" : "failed";
  };

  let updated = 0;
  let failed = 0;
  for (let i = 0; i < pending.length; i += WRITE_BATCH) {
    const results = await Promise.all(
      pending
        .slice(i, i + WRITE_BATCH)
        .map((item) => remark(item.address).catch(() => "failed" as const))
    );
    for (const result of results) {
      if (result === "updated") {
        updated++;
      } else if (result === "failed") {
        failed++;
      }
    }
    // The server may be refusing requests (a rate limit, a lost connection),
    // and those limits also cover the user's own saves, so stop rather than
    // keep firing. The next run's listing skips what this one marked.
    if (failed > 0) {
      break;
    }
  }

  if (failed === 0) {
    storage?.setItem(doneKey, String(Date.now()));
  }
  return { updated, failed, skipped: false };
}

/** How long after sign-in the pass waits, to stay out of startup's way. */
export const BACKFILL_DELAY_MS = 10_000;

/**
 * Runs {@link backfillWholeContentMarkers} for whoever signs in, a little
 * after they do. Signing out or switching account before then cancels it.
 * A pass already running isn't stopped, so signing back in while it works
 * doesn't start a second one for the same account.
 * `storage` may throw (storage blocked), and then the pass runs without
 * remembering it finished, so it runs again next time. Returns a function
 * that stops watching.
 */
export function scheduleWholeContentMarkersBackfill(
  os: Pick<CasualOSManager, "listAllData" | "getData" | "recordData">,
  userId: ReadonlySignal<string | null>,
  storage: () => Pick<Storage, "getItem" | "setItem">
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const running = new Set<string>();
  const stopWatching = effect(() => {
    const signedIn = userId.value;
    clearTimeout(timer);
    if (!signedIn) {
      return;
    }
    timer = setTimeout(() => {
      if (running.has(signedIn)) {
        return;
      }
      running.add(signedIn);
      let store: Pick<Storage, "getItem" | "setItem"> | null = null;
      try {
        store = storage();
      } catch {
        // Blocked: the pass still runs.
      }
      backfillWholeContentMarkers(os, signedIn, store)
        .then(
          (result) => {
            if (!result.skipped) {
              console.info("Added the whole-Bible markers:", result);
            }
          },
          (error) => {
            console.warn("Couldn't add the whole-Bible markers:", error);
          }
        )
        .finally(() => {
          running.delete(signedIn);
        });
    }, BACKFILL_DELAY_MS);
  });
  return () => {
    stopWatching();
    clearTimeout(timer);
  };
}
