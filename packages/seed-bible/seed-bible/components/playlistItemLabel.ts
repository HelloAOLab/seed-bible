import type { useI18n } from "../i18n/I18nManager";
import {
  comparePassages,
  type Playlist,
  type VerseRef,
} from "../managers/PlaylistManager";

type PlaylistItem = Playlist["items"][number];
type Translate = ReturnType<typeof useI18n>["t"];

/**
 * Renders a single playlist item as a plain-text label. Shared by the playlist
 * editor and the play view so both label items identically. A compare step
 * goes by the title its author gave it, else by its passages.
 */
export function playlistItemLabel(
  item: PlaylistItem,
  t: Translate,
  resolveBookName: (bookId: string) => string
): string {
  switch (item.type) {
    case "bible-verse":
      if (!item.compare) {
        return passageLabel(item.ref, resolveBookName);
      }
      return compareStepTitle(item) ?? compareLabel(item, t, resolveBookName);
    case "link":
      return item.title?.trim() || item.preview?.title || item.url;
    case "html":
      return (
        item.title?.trim() ||
        (item.question
          ? t("playlist-step-question", { defaultValue: "Question" })
          : t("playlist-item-html", { defaultValue: "HTML snippet" }))
      );
  }
}

/**
 * A compare step's custom title, which is stored as its note title and names
 * the step; null for any other step or an untitled compare.
 */
export function compareStepTitle(item: PlaylistItem): string | null {
  return (
    (item.type === "bible-verse" && item.compare && item.noteTitle?.trim()) ||
    null
  );
}

/**
 * A scripture step's passages as a label, whatever it's titled: "Compare
 * John 1:1 to Genesis 1:1", or "Compare A, B, and C" with more than two.
 */
export function compareLabel(
  item: Extract<PlaylistItem, { type: "bible-verse" }>,
  t: Translate,
  resolveBookName: (bookId: string) => string
): string {
  if (!item.compare) {
    return passageLabel(item.ref, resolveBookName);
  }
  if (item.compare.more?.length) {
    return t("playlist-compare-label-many", {
      passages: comparePassages(item).map((ref) =>
        passageLabel(ref, resolveBookName)
      ),
      defaultValue: "Compare {{passages, list}}",
    });
  }
  return t("playlist-compare-label", {
    first: passageLabel(item.ref, resolveBookName),
    second: passageLabel(item.compare.ref, resolveBookName),
    defaultValue: "Compare {{first}} to {{second}}",
  });
}

/** A passage as a plain-text label, e.g. "Genesis 1:3-5" or "John 1-3". */
export function passageLabel(
  ref: VerseRef,
  resolveBookName: (bookId: string) => string
): string {
  const { bookId, chapter, verse, endVerse, endChapter, toEndOfChapter } = ref;
  const book = resolveBookName(bookId);
  // No verse means whole chapters are referenced: "Genesis 1" or, with an
  // end chapter, a range like "John 1-3".
  if (verse == null) {
    return endChapter
      ? `${book} ${chapter}-${endChapter}`
      : `${book} ${chapter}`;
  }
  if (endChapter != null && endVerse != null) {
    return `${book} ${chapter}:${verse}-${endChapter}:${endVerse}`;
  }
  // A queue fragment synthesized for a cross-chapter range whose actual
  // end verse isn't known here (it's resolved during navigation).
  if (toEndOfChapter) {
    return `${book} ${chapter}:${verse}-end`;
  }
  return endVerse
    ? `${book} ${chapter}:${verse}-${endVerse}`
    : `${book} ${chapter}:${verse}`;
}
