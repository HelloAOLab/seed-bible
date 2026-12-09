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
 * with failures runs again next time. A record edited on another device
 * between this pass reading it and writing it back would lose that edit, so
 * the pass reads and writes in small batches to keep that window short.
 */
export async function backfillWholeContentMarkers(
  os: Pick<CasualOSManager, "listAllData" | "recordData">,
  userId: string,
  storage: Pick<Storage, "getItem" | "setItem"> | null
): Promise<BackfillResult> {
  const doneKey = `${DONE_KEY_PREFIX}${userId}`;
  if (storage?.getItem(doneKey)) {
    return { updated: 0, failed: 0, skipped: true };
  }

  const { items } = await os.listAllData(userId);
  const pending = items.flatMap((item) => {
    const markers = missingMarkers(item);
    return markers ? [{ item, markers }] : [];
  });

  let updated = 0;
  let failed = 0;
  for (let i = 0; i < pending.length; i += WRITE_BATCH) {
    const results = await Promise.all(
      pending.slice(i, i + WRITE_BATCH).map(({ item, markers }) =>
        os
          .recordData(userId, item.address, item.data, { marker: markers })
          .then(
            (result) => result.success,
            () => false
          )
      )
    );
    for (const ok of results) {
      if (ok) {
        updated++;
      } else {
        failed++;
      }
    }
  }

  if (failed === 0) {
    storage?.setItem(doneKey, String(Date.now()));
  }
  return { updated, failed, skipped: false };
}
