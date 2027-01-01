import { captureEvent } from "../Utils";
import type { ContentCollectionRef, ContentFeaturedEntry } from "./schema";

/** Where in the app a library item was opened from. */
export type ContentOpenedFrom =
  | "discover"
  | "reader_featured"
  | "today_featured"
  | "today_recent";

type TrackedContent = Pick<ContentFeaturedEntry, "itemId" | "title"> & {
  mediaKind?: ContentFeaturedEntry["mediaKind"];
  collection?: ContentCollectionRef;
};

function contentProperties(entry: TrackedContent): Record<string, unknown> {
  return {
    contentItemId: entry.itemId,
    contentTitle: entry.title,
    contentKind:
      entry.collection?.kind ?? (entry.mediaKind === "link" ? "link" : "video"),
  };
}

/** Reports that a visitor opened something from a branding's content library. */
export function trackContentOpened(
  entry: TrackedContent,
  openedFrom: ContentOpenedFrom
): void {
  captureEvent("content_opened", { ...contentProperties(entry), openedFrom });
}

/** What to call with the seconds of a library video each time some are watched. */
export function contentWatchTracker(entry: TrackedContent) {
  return (seconds: number, options?: { leavingPage?: boolean }): void =>
    captureEvent(
      "content_watched",
      { ...contentProperties(entry), seconds },
      options
    );
}
