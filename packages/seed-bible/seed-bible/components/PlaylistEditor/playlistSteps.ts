import type { useI18n } from "../../i18n/I18nManager";
import { countWords } from "../../managers/ChapterText";
import { READING_WORDS_PER_MINUTE } from "../../managers/chapterWordCounts";
import type {
  EstimateScriptureMinutes,
  PlaylistItemData,
  VerseRef,
} from "../../managers/PlaylistManager";
import { isAudioFile, resolveLinkMedia } from "../../managers/resolveLinkMedia";
import { playlistItemLabel } from "../playlistItemLabel";

type Translate = ReturnType<typeof useI18n>["t"];

/**
 * What a step is to the editor. Stored items only come in three types; a
 * question is a note with a `question` field, a compare is scripture with a
 * `compare` field, and video/audio are links to that kind of media.
 */
export type PlaylistStepKind =
  | "scripture"
  | "compare"
  | "note"
  | "question"
  | "video"
  | "audio"
  | "link";

export function playlistStepKind(item: PlaylistItemData): PlaylistStepKind {
  switch (item.type) {
    case "bible-verse":
      return item.compare ? "compare" : "scripture";
    case "html":
      return item.question ? "question" : "note";
    case "link": {
      // A new video step has no link yet; it's still a video step.
      if (!item.url) {
        return "video";
      }
      const media = resolveLinkMedia(item.url);
      if (media.kind === "embed" || media.kind === "video") {
        return "video";
      }
      return isAudioFile(item.url) ? "audio" : "link";
    }
  }
}

/** The step kind's name, as shown in the step list and the card's eyebrow. */
export function playlistStepKindName(
  kind: PlaylistStepKind,
  t: Translate
): string {
  switch (kind) {
    case "scripture":
      return t("playlist-step-scripture", { defaultValue: "Scripture" });
    case "compare":
      return t("playlist-step-compare", { defaultValue: "Compare" });
    case "note":
      return t("playlist-step-note", { defaultValue: "Note" });
    case "question":
      return t("playlist-step-question", { defaultValue: "Question" });
    case "video":
      return t("playlist-step-video", { defaultValue: "Video" });
    case "audio":
      return t("playlist-step-audio", { defaultValue: "Audio" });
    case "link":
      return t("playlist-step-link", { defaultValue: "Link" });
  }
}

/** Plain text of a stored HTML snippet, for labels. */
function htmlToText(html = ""): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

export { compareStepTitle } from "../playlistItemLabel";

/** A step's name in the step list. */
export function playlistStepLabel(
  item: PlaylistItemData,
  t: Translate,
  resolveBookName: (bookId: string) => string
): string {
  const kind = playlistStepKind(item);
  switch (kind) {
    case "scripture":
    case "compare":
      return playlistItemLabel(item, t, resolveBookName);
    case "question":
    case "note": {
      if (item.type !== "html") {
        return "";
      }
      return (
        item.title?.trim() ||
        htmlToText(item.html) ||
        playlistStepKindName(kind, t)
      );
    }
    case "video":
    case "audio":
    case "link":
      return item.type === "link" && (item.title?.trim() || item.preview?.title)
        ? playlistItemLabel(item, t, resolveBookName)
        : item.type === "link" && item.url
          ? item.url
          : playlistStepKindName(kind, t);
  }
}

/** The most minutes a step can be set to take (see `PlaylistStepSettings`). */
export const MAX_STEP_MINUTES = 999;

/** Most of a question's time goes on thinking or talking, not reading it. */
const QUESTION_MINUTES = 4;

/** A video or audio file whose real length isn't known. */
const UNKNOWN_MEDIA_MINUTES = 5;

const LINK_MINUTES = 3;

const readingMinutes = (text: string) =>
  countWords(text) / READING_WORDS_PER_MINUTE;

function estimateStepMinutes(
  item: PlaylistItemData,
  estimateScriptureMinutes: EstimateScriptureMinutes
): number {
  switch (item.type) {
    case "bible-verse":
      return (
        estimateScriptureMinutes(item) + readingMinutes(htmlToText(item.note))
      );
    case "html":
      return item.question
        ? QUESTION_MINUTES
        : readingMinutes(htmlToText(item.html));
    case "link": {
      if (playlistStepKind(item) === "link") {
        return LINK_MINUTES;
      }
      const seconds = item.preview?.durationSeconds;
      return seconds && seconds > 0 ? seconds / 60 : UNKNOWN_MEDIA_MINUTES;
    }
  }
}

/**
 * Minutes a step is expected to take: what its author set, else an estimate
 * from what it is. The estimate is never stored, so it follows later edits to
 * the step.
 */
export function playlistStepMinutes(
  item: PlaylistItemData,
  estimateScriptureMinutes: EstimateScriptureMinutes
): number {
  if (item.minutes != null) {
    return item.minutes;
  }
  const estimate = Math.round(
    estimateStepMinutes(item, estimateScriptureMinutes)
  );
  return Math.min(MAX_STEP_MINUTES, Math.max(1, estimate));
}

/** A step's time as readers see it: "4 min", or "~4 min" for an estimate. */
export function playlistStepMinutesLabel(
  item: PlaylistItemData,
  t: Translate,
  estimateScriptureMinutes: EstimateScriptureMinutes
): string {
  return stepMinutesLabel(
    playlistStepMinutes(item, estimateScriptureMinutes),
    item.minutes == null,
    t
  );
}

/** "4 min", or "~4 min" when it's an estimate. */
export function stepMinutesLabel(
  minutes: number,
  isEstimate: boolean,
  t: Translate
): string {
  return !isEstimate
    ? t("playlist-editor-minutes", {
        minutes,
        defaultValue: "{{minutes}} min",
      })
    : t("playlist-editor-minutes-estimate", {
        minutes,
        defaultValue: "~{{minutes}} min",
      });
}

/** Minutes the whole playlist is expected to take. */
export function playlistTotalMinutes(
  items: readonly PlaylistItemData[],
  estimateScriptureMinutes: EstimateScriptureMinutes
): number {
  return items.reduce(
    (sum, item) => sum + playlistStepMinutes(item, estimateScriptureMinutes),
    0
  );
}

/** A verse reference as readers see it, e.g. "Genesis 1:3–5". */
export function formatVerseRef(
  ref: VerseRef,
  resolveBookName: (bookId: string) => string
): string {
  const book = resolveBookName(ref.bookId);
  if (ref.verse == null) {
    return ref.endChapter
      ? `${book} ${ref.chapter}–${ref.endChapter}`
      : `${book} ${ref.chapter}`;
  }
  if (ref.endChapter != null && ref.endVerse != null) {
    return `${book} ${ref.chapter}:${ref.verse}–${ref.endChapter}:${ref.endVerse}`;
  }
  return ref.endVerse
    ? `${book} ${ref.chapter}:${ref.verse}–${ref.endVerse}`
    : `${book} ${ref.chapter}:${ref.verse}`;
}
