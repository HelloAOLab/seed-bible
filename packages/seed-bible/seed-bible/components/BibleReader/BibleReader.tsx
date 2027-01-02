import { TooltipTrigger } from "../TooltipTrigger/TooltipTrigger";
import "./BibleReader.inline.css";
import "./BibleReader.css";
import {
  type Translation,
  type TranslationBookChapter,
  type ChapterVerse,
} from "../../managers/FreeUseBibleAPI";
import {
  Fragment,
  type ComponentChild,
  type ComponentChildren,
  type JSX,
  type RefObject,
} from "preact";
import {
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useLayoutEffect,
  useState,
} from "preact/compat";
import {
  computed,
  effect,
  signal,
  useComputed,
  type ReadonlySignal,
  type Signal,
} from "@preact/signals";
import {
  adjacentInlineRect,
  buildRibbonPath,
  collectLineRects,
  type RibbonRect,
  RIBBON_RADIUS_EM,
  RIBBON_PAD_X_EM,
} from "../../app/highlightRibbon";
import type {
  BibleReadingState,
  BibleSelectedVerse,
  VerseDecoration,
  VerseDecorationInput,
  VisibleVerseRange,
} from "../../managers/BibleReadingManager";
import type {
  ChapterHighlight,
  ChapterHighlights,
} from "../../managers/HighlightsManager";
import type { BibleSelectorState } from "../../managers/BibleSelectorManager";
import { CURRENT_PLAYLIST_TOOL_ID } from "../../managers/BibleToolsManager";
import type { TabSlot } from "../../managers/TabsLayoutManager";
import type { VerseSelectionEffects } from "../../managers/SettingsManager";
import { getReadableWordsOfJesusColor } from "../../managers/CustomizationsManager";
import type { ScriptureElementsBehavior } from "../../managers/SettingsManager";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import {
  annotationVerseNumbers,
  visibleChapterAnnotations,
  type Annotation,
  type AnnotationsManager,
} from "../../managers/AnnotationsManager";
import type { FriendsManager } from "../../managers/FriendsManager";
import {
  countSessionPeople,
  isConnectedUserHost,
  getConnectedUserVisualKey,
  resolveViewingAreaVisibility,
  type BibleReadingSession,
  type ParticipantReadingPosition,
  type ConnectionSessionUserVisual,
} from "../../managers/SessionsManager";
import { Avatar, getUserDisplayName } from "../Avatar/Avatar";
import { useI18n } from "../../i18n/I18nManager";
import { MobileSettingsSheet } from "../../components/MobileSettingsSheet/MobileSettingsSheet";
import { MobileSessionParticipants } from "../../components/SessionParticipants/SessionParticipants";
import { QuickToolbar } from "../../components/QuickToolbar/QuickToolbar";
import { Skeleton, SkeletonContainer } from "../Skeleton/Skeleton";
import { Spinner } from "../Spinner/Spinner";
import {
  SaveStarIcon,
  openSaveModalForLocation,
  saveChapterLabel,
} from "../Tabs/Tabs";
import {
  BookmarkStackIcon,
  bookmarkButtonLabel,
  openBookmarkModal,
} from "../Bookmarks/Bookmarks";
import { VerseReferenceText } from "../../app/verseReferenceLink";
import { flingSafeTapHandlers } from "../../app/flingSafeTap";
import { DiscoverContentPanel } from "../Discover/DiscoverContentPanel";
import { InlineVideoPanel } from "../Discover/InlineVideoPanel";
import { FeaturedContent } from "../FeaturedContent/FeaturedContent";
import { usePublishPaneHeight } from "./usePublishPaneHeight";
import { usePublishSlotHeight } from "./usePublishSlotHeight";
import { useWidthAtLeast } from "./useWidthAtLeast";
import {
  ReturnToStepButton,
  ScriptureNotePopover,
} from "../ScriptureNote/ScriptureNote";
import {
  PlaylistStepPage,
  playlistStepPageTitle,
} from "../PlaylistStepPage/PlaylistStepPage";
import { PlaylistCompareStep } from "../PlaylistCompareStep/PlaylistCompareStep";
import { passageChapter } from "../PlaylistCompareStep/passageChapter";
import { passageLabel, playlistItemLabel } from "../playlistItemLabel";
import {
  comparePassages,
  type PlaylistItemData,
  type VerseRef as PlaylistVerseRef,
} from "../../managers/PlaylistManager";
import { findOfflineTranslationFallbacks } from "../../managers/offlineTranslationFallback";
import { SearchableSelect } from "../SearchableSelect/SearchableSelect";
import { urlWithoutEmbedParam } from "../../managers/EmbedMode";
import { OffscreenHighlightCueLayer } from "./OffscreenHighlightCueLayer";
import { durationMs } from "../../app/styles/sharedTokens";
import {
  collectHighlightCueMarks,
  decorationHighlightsByVerse,
  hasContentTargeting,
  type HighlightCueAuthor,
} from "./offscreenHighlightCues";
import {
  findScrollContainer,
  measureReaderViewport,
  measureVisibleReaderBounds,
  type ReaderViewport,
} from "./readerViewport";
import {
  isPlaylistEditorTab,
  PlaylistReaderHint,
} from "../PlaylistEditor/PlaylistEditorWorkspace";
import { Dialog } from "../Dialog/Dialog";
import { BottomSheet } from "../BottomSheet/BottomSheet";
import { Button } from "../Button/Button";
import { BrandLogo } from "../BrandAbout/BrandLogo";
import { IconButton } from "../IconButton/IconButton";

interface ReaderChapterActionProps {
  state: SeedBibleState;
  translationId: string | null;
  bookId: string | null;
  chapterNumber: number | null;
}

/**
 * Files the chapter currently shown in the reader. Sits in the top-right
 * action cluster and opens the same folder picker a verse selection does, so
 * one press archives the whole chapter into an existing or new folder.
 *
 * The star fills once a chapter-level save exists, and pressing a filled star
 * edits that save's folders rather than filing a second copy. Either way it is
 * not a toggle — removing a save is done from the saves panel.
 */
function ReaderSaveButton(props: ReaderChapterActionProps) {
  const { state, translationId, bookId, chapterNumber } = props;
  const { t } = useI18n();
  const canSave = !!(translationId && bookId && chapterNumber);
  const isSaved =
    canSave &&
    state.saves.isLocationSaved(translationId, bookId, chapterNumber);

  return (
    <IconButton
      className={`sb-bible-reader-save-button${
        isSaved ? " sb-bible-reader-save-button-saved" : ""
      }`}
      icon={<SaveStarIcon isSaved={isSaved} dashedWhenEmpty />}
      label={saveChapterLabel(t, isSaved)}
      onClick={() => {
        if (!canSave || !translationId || !bookId || !chapterNumber) {
          return;
        }
        openSaveModalForLocation(state, {
          translationId,
          bookId,
          chapterNumber,
        });
      }}
      disabled={!canSave}
    />
  );
}

/**
 * Offers downloaded translations the reader can switch to after a chapter
 * load fails. One match is a switch button; two or more are chosen from the
 * same searchable picker Settings uses for language. The message above this
 * stays generic. These controls are what name the translations.
 */
function OfflineFallbackSwitch(props: {
  translations: Translation[];
  onSwitch: (translation: Translation) => void;
}) {
  const { translations, onSwitch } = props;
  const { t } = useI18n();
  const [selectedId, setSelectedId] = useState(translations[0]?.id ?? "");
  const selected =
    translations.find((item) => item.id === selectedId) ?? translations[0];
  if (!selected) {
    return null;
  }

  return translations.length === 1 ? (
    <Button
      variant="secondary"
      className="sb-reader-error-switch"
      onClick={() => onSwitch(selected)}
    >
      {t("chapter-unavailable-offline-switch-action", {
        defaultValue: "Switch to {{name}}",
        name: selected.name,
      })}
    </Button>
  ) : (
    <div className="sb-reader-error-offline-pick">
      <label
        className="sb-reader-error-offline-label"
        htmlFor="sb-reader-error-offline-select"
      >
        {t("chapter-unavailable-offline-switch-choose", {
          defaultValue: "Choose a saved translation",
        })}
      </label>
      <SearchableSelect
        id="sb-reader-error-offline-select"
        value={selected.id}
        options={translations.map((item) => ({
          id: item.id,
          label: item.name,
        }))}
        onChange={setSelectedId}
        searchPlaceholder={t("search", { defaultValue: "Search" })}
        emptyLabel={t("chapter-unavailable-offline-switch-empty", {
          defaultValue: "No matching translations",
        })}
      />
      <Button
        variant="secondary"
        className="sb-reader-error-switch"
        onClick={() => onSwitch(selected)}
      >
        {t("chapter-unavailable-offline-switch-confirm", {
          defaultValue: "Switch",
        })}
      </Button>
    </div>
  );
}

/**
 * Opens the bookmark modal for the chapter in the reader. The icon shows what
 * is already here: a dashed outline for nothing (a solid one would pass for a
 * white bookmark), the bookmark's own color for one,
 * and a fan of colors for several — only bookmarks in this translation count.
 */
function ReaderBookmarkButton(props: ReaderChapterActionProps) {
  const { state, translationId, bookId, chapterNumber } = props;
  const { t } = useI18n();
  const canBookmark = !!(translationId && bookId && chapterNumber);
  const bookmarksHere = state.bookmarks.getBookmarksForLocation(
    translationId,
    bookId,
    chapterNumber
  );
  const label = bookmarkButtonLabel(t, bookmarksHere);

  return (
    <IconButton
      className={`sb-bible-reader-bookmark-button${
        bookmarksHere.length > 0 ? " sb-bible-reader-bookmark-button-set" : ""
      }`}
      icon={<BookmarkStackIcon bookmarks={bookmarksHere} dashedWhenEmpty />}
      label={label}
      onClick={() => {
        if (!translationId || !bookId || !chapterNumber) {
          return;
        }
        void openBookmarkModal(state, { translationId, bookId, chapterNumber });
      }}
      disabled={!canBookmark}
    />
  );
}

interface ChapterNotesButtonProps {
  state: SeedBibleState;
  bookId: string | null;
  chapterNumber: number | null;
}

/**
 * Shows the note count for the chapter currently in view; hidden entirely
 * when the chapter has no annotations. Opens the full-screen Discover pane
 * scrolled to (and highlighting) the earliest annotated verse's group — see
 * `AnnotationsSection`'s `scrollToAnnotation` consumer — or just opens it when
 * none of the chapter's annotations target a specific verse.
 */
function ChapterNotesButton(props: ChapterNotesButtonProps) {
  const { state, bookId, chapterNumber } = props;
  const { t } = useI18n();
  const chapterAnnotations =
    bookId && chapterNumber
      ? visibleChapterAnnotations(
          state.annotations,
          state.friends.friendIds.value,
          bookId,
          chapterNumber
        )
      : [];
  const noteCount = chapterAnnotations.length;

  if (noteCount === 0) {
    return null;
  }

  const label = t("chapter-notes-count", {
    defaultValue: "{{count}} notes for this chapter",
    count: noteCount,
  });

  const annotatedVerseNumbers = chapterAnnotations.flatMap((annotation) =>
    annotationVerseNumbers(annotation)
  );
  const firstAnnotatedVerse =
    annotatedVerseNumbers.length > 0
      ? Math.min(...annotatedVerseNumbers)
      : null;

  return (
    <TooltipTrigger>
      <button
        type="button"
        className="sb-bible-reader-mobile-header-notes"
        // Mirrors the account button below: stop the tap here so the reader
        // pane wrapper's pointerdown handler doesn't interfere.
        onPointerDown={(e: PointerEvent) => e.stopPropagation()}
        onClick={(e: MouseEvent) => {
          e.stopPropagation();
          if (firstAnnotatedVerse === null || !bookId || !chapterNumber) {
            // No verse to scroll to: toggle Discover open, guarded so an open
            // editor gets a chance to save before the view changes.
            state.annotations.runAfterLeavingAnnotationEditor(() => {
              state.app.openDiscover();
            });
            return;
          }
          // Don't yank Discover off an unsaved note — ask first, then show
          // the notes list (and scroll) once the editor is clear.
          state.annotations.runAfterLeavingAnnotationEditor(() => {
            state.discover.view.value = "discover";
            state.discover.scrollToAnnotation.value = {
              bookId,
              chapterNumber,
              verseNumber: firstAnnotatedVerse,
            };
          });
        }}
        aria-label={label}
      >
        <span className="material-symbols-outlined" aria-hidden="true">
          sticky_note_2
        </span>
        <span className="sb-bible-reader-mobile-header-notes-count">
          {noteCount}
        </span>
      </button>
    </TooltipTrigger>
  );
}

interface VerseLine {
  indentLevel: number;
  parts: ChapterVerse["content"];
}

function getPoemIndentLevel(part: ChapterVerse["content"][0]) {
  if (
    part &&
    typeof part === "object" &&
    "text" in part &&
    typeof part.text === "string" &&
    typeof part.poem === "number" &&
    part.poem > 0
  ) {
    return part.poem;
  }

  return null;
}
// Move a footnote before an immediately preceding line break so the marker
// stays attached to the text it belongs to instead of starting on the next line.
function reorderFootnoteBeforeLineBreak(
  content: ChapterVerse["content"]
): ChapterVerse["content"] {
  let reorderedContent: ChapterVerse["content"] | undefined;

  for (let index = 0; index < content.length - 1; index += 1) {
    const currentPart = content[index]!;
    const nextPart = content[index + 1]!;

    if (isLineBreakPart(currentPart) && isFootnotePart(nextPart)) {
      reorderedContent ??= [...content];

      reorderedContent[index] = nextPart;
      reorderedContent[index + 1] = currentPart;

      index += 1;
    }
  }

  return reorderedContent ?? content;
}
function isLineBreakPart(
  part: ChapterVerse["content"][0] | undefined
): boolean {
  return (
    !!part &&
    typeof part === "object" &&
    "lineBreak" in part &&
    part.lineBreak === true
  );
}

function isFootnotePart(part: ChapterVerse["content"][0] | undefined) {
  return (
    !!part &&
    typeof part === "object" &&
    "noteId" in part &&
    typeof part.noteId === "number"
  );
}

type VerseSegment =
  | { type: "inline"; parts: ChapterVerse["content"] }
  | { type: "poetry"; lines: VerseLine[] };

interface ContentDecorationRange {
  start: number;
  end: number;
  className: string;
  style?: JSX.CSSProperties;
}

function getInlineText(part: ChapterVerse["content"][0]): string {
  if (typeof part === "string") {
    return part;
  }

  if (part && typeof part === "object" && "text" in part) {
    return typeof part.text === "string" ? part.text : "";
  }

  return "";
}

function getVersePlainText(content: ChapterVerse["content"]): string {
  return content.map((part) => getInlineText(part)).join("");
}
/** Keep in sync with the `sb-verse-number-flare` animation duration. */
const VERSE_FLARE_DURATION_MS = 8000;
/** Keep in sync with the `sb-verse-number-flare-ending` animation duration. */
const VERSE_FLARE_ENDING_MS = 600;

/** A verse-selection flare this reader started and may need to end early. */
interface BroadcastVerseFlare {
  decorationId: string;
  bookId: string;
  chapterNumber: number;
  verseNumber: number;
  color: string;
}

function verseFlareDecoration(
  color: string,
  ending: boolean
): VerseDecorationInput {
  return {
    className: ending
      ? "sb-verse-number-flare sb-verse-number-flare-ending"
      : "sb-verse-number-flare",
    style: {
      "--sb-selection-flare-color": color,
    } as JSX.CSSProperties,
    removeAfterMs: ending ? VERSE_FLARE_ENDING_MS : VERSE_FLARE_DURATION_MS,
  };
}

function broadcastSelectedVerse(
  session: BibleReadingSession,
  bookId: string,
  chapterNumber: number,
  verseNumber: number
): BroadcastVerseFlare | null {
  const user = session.currentUser.value;
  if (!user) return null;
  const options = session.options.value;
  const visibility = options.verseSelectionEffectVisibility ?? "hosts-only";
  if (visibility === "none") return null;
  if (visibility === "hosts-only" && !isConnectedUserHost(options, user)) {
    return null;
  }
  const connectionId = user.connectionId ?? user.userId ?? "anonymous";

  // Generate a unique ID for each selection so repeated clicks
  // are recognized as new decorations and restart the flare animation.
  const decorationId = `selected-verse-flare-${connectionId}-${Date.now()}`;
  session.readingState.decorateVerses(
    bookId,
    chapterNumber,
    [verseNumber],
    verseFlareDecoration(user.visual.color, false),
    decorationId
  );

  return {
    decorationId,
    bookId,
    chapterNumber,
    verseNumber,
    color: user.visual.color,
  };
}

/**
 * Swaps a still-running flare for a short fade-out. Re-decorating under the
 * same id replaces it (and its removal timer) for every session peer.
 */
function endVerseFlare(
  session: BibleReadingSession,
  flare: BroadcastVerseFlare
) {
  session.readingState.decorateVerses(
    flare.bookId,
    flare.chapterNumber,
    [flare.verseNumber],
    verseFlareDecoration(flare.color, true),
    flare.decorationId
  );
}

/**
 * A highlight resolved for one verse, plus where it came from. `broadcast` is
 * true for a highlight carried by a decoration — a session peer's, or an
 * extension's — as opposed to one the reader saved themselves.
 */
interface ResolvedHighlight {
  highlight: ChapterHighlight;
  broadcast: boolean;
}

function toContentDecorationRanges(
  verseText: string,
  decorations: VerseDecoration[]
): ContentDecorationRange[] {
  const verseLength = verseText.length;

  const clampIndex = (value: number) =>
    Math.max(0, Math.min(verseLength, Math.floor(value)));

  return decorations.flatMap((decoration) => {
    const className = decoration.className?.trim() ?? "";
    const style = decoration.style;

    const hasStart = typeof decoration.startIndex === "number";
    const hasEnd = typeof decoration.endIndex === "number";
    const windowStart = hasStart ? clampIndex(decoration.startIndex!) : 0;
    const windowEnd = hasEnd ? clampIndex(decoration.endIndex!) : verseLength;

    if (windowEnd <= windowStart) {
      return [];
    }

    const targetContent = decoration.targetContent?.trim();
    if (!targetContent) {
      return [
        {
          start: windowStart,
          end: windowEnd,
          className,
          style,
        },
      ];
    }

    const windowText = verseText.slice(windowStart, windowEnd);
    const ranges: ContentDecorationRange[] = [];
    let searchStart = 0;

    while (searchStart <= windowText.length) {
      const matchStartInWindow = windowText.indexOf(targetContent, searchStart);
      if (matchStartInWindow === -1) {
        break;
      }

      const absoluteStart = windowStart + matchStartInWindow;
      ranges.push({
        start: absoluteStart,
        end: absoluteStart + targetContent.length,
        className,
        style,
      });
      searchStart = matchStartInWindow + targetContent.length;
    }

    return ranges;
  });
}

function splitVerseIntoSegments(
  content: ChapterVerse["content"]
): VerseSegment[] {
  const segments: VerseSegment[] = [];
  let currentInlineParts: ChapterVerse["content"] = [];
  let currentPoetryLines: VerseLine[] = [];
  let currentPoetryLine: VerseLine = { indentLevel: 0, parts: [] };
  let inPoetry = false;

  const pushCurrentPoetryLine = () => {
    if (currentPoetryLine.parts.length > 0) {
      currentPoetryLines.push({
        indentLevel: currentPoetryLine.indentLevel,
        parts: [...currentPoetryLine.parts],
      });
      currentPoetryLine = {
        indentLevel: currentPoetryLine.indentLevel,
        parts: [],
      };
    }
  };

  const flushPoetry = () => {
    pushCurrentPoetryLine();
    if (currentPoetryLines.length > 0) {
      segments.push({ type: "poetry", lines: currentPoetryLines });
      currentPoetryLines = [];
    }
    currentPoetryLine = { indentLevel: 0, parts: [] };
    inPoetry = false;
  };

  const flushInline = () => {
    if (currentInlineParts.length > 0) {
      segments.push({ type: "inline", parts: currentInlineParts });
      currentInlineParts = [];
    }
  };

  for (const part of content) {
    const isFootnote = isFootnotePart(part);
    const indentLevel = getPoemIndentLevel(part);
    const isLineBreak = isLineBreakPart(part);

    if (isFootnote) {
      if (inPoetry) {
        currentPoetryLine.parts.push(part);
      } else {
        currentInlineParts.push(part);
      }
      continue;
    }

    if (indentLevel !== null) {
      if (!inPoetry) {
        flushInline();
        inPoetry = true;
      }
      if (
        currentPoetryLine.parts.length > 0 &&
        currentPoetryLine.indentLevel !== indentLevel
      ) {
        pushCurrentPoetryLine();
      }
      currentPoetryLine.indentLevel = indentLevel;
      currentPoetryLine.parts.push(part);
    } else if (isLineBreak) {
      if (inPoetry) {
        pushCurrentPoetryLine();
      } else {
        currentInlineParts.push(part);
      }
    } else {
      if (inPoetry) {
        flushPoetry();
      }
      currentInlineParts.push(part);
    }
  }

  if (inPoetry) {
    flushPoetry();
  } else {
    flushInline();
  }
  return segments;
}

/** Controls inside the text that the arrow keys reach instead of Tab. */
const CHAPTER_TEXT_CONTROLS =
  ".sb-inline-footnote-button, .sb-verse-number[role='button']";

/** Those, and the note markers beside the text. */
const CHAPTER_ARROW_CONTROLS = `${CHAPTER_TEXT_CONTROLS}, .sb-note-gutter-marker`;

/**
 * Everything the arrow keys step through in a chapter, in reading order. A
 * note's marker sits outside its verse in the DOM, so it's put in after the
 * verse here, and only when the verse has no number to open the note from:
 * otherwise the two would be the same stop twice.
 */
function chapterArrowItems(content: HTMLElement | null): HTMLElement[] {
  if (!content) return [];
  const items = content.querySelectorAll<HTMLElement>(
    `.sb-verse[data-verse-number], ${CHAPTER_TEXT_CONTROLS}`
  );
  return Array.from(items).flatMap((item) => {
    const verseNumber = item.dataset.verseNumber;
    if (!verseNumber || item.querySelector(".sb-verse-number")) return [item];
    const marker = content.querySelector<HTMLElement>(
      `.sb-note-gutter-marker[data-note-verse="${verseNumber}"]`
    );
    return marker ? [item, marker] : [item];
  });
}

/**
 * The verse `element` is in, or the one a note marker is for: markers sit
 * beside the text rather than inside their verse.
 */
function verseElementFor(
  element: HTMLElement | null,
  content: HTMLElement | null
): HTMLElement | null {
  const markedVerse = element?.closest<HTMLElement>(".sb-note-gutter-marker")
    ?.dataset.noteVerse;
  return (
    (markedVerse
      ? content?.querySelector<HTMLElement>(
          `.sb-verse[data-verse-number="${markedVerse}"]`
        )
      : element?.closest<HTMLElement>(".sb-verse[data-verse-number]")) ?? null
  );
}

/** The small ⓘ after a verse that opens its footnote. */
function FootnoteButton(props: {
  noteId: number;
  onOpen: (noteId: number) => void;
}) {
  const { t } = useI18n();
  return (
    <TooltipTrigger>
      <button
        className="sb-inline-footnote-button"
        // Part of the verses' single Tab stop; the arrow keys reach it.
        tabIndex={-1}
        aria-label={t("open-footnote", {
          noteId: props.noteId,
          defaultValue: "Open footnote {{noteId}}",
        })}
        onClick={(event: MouseEvent) => {
          event.stopPropagation();
          props.onOpen(props.noteId);
        }}
      >
        <span className="material-symbols-outlined">info</span>
      </button>
    </TooltipTrigger>
  );
}

function renderInlineContent(
  part: ChapterVerse["content"][0],
  index: number,
  onOpenFootnote: (noteId: number) => void,
  showHeadings: boolean,
  showFootnotes: boolean,
  showRedLettering: boolean,
  contentRanges: ContentDecorationRange[] = [],
  partStartIndex = 0,
  isBeforeFootnote = false
) {
  const splitTextByDecorations = (text: string) => {
    const partEndIndex = partStartIndex + text.length;
    const ranges = contentRanges
      .filter(
        (range) => range.end > partStartIndex && range.start < partEndIndex
      )
      .map((range) => ({
        start: Math.max(0, range.start - partStartIndex),
        end: Math.min(text.length, range.end - partStartIndex),
        className: range.className,
        style: range.style,
      }))
      .sort((left, right) => {
        if (left.start !== right.start) {
          return left.start - right.start;
        }
        return left.end - right.end;
      });

    if (ranges.length === 0) {
      return [
        {
          text,
          className: "",
          style: undefined as JSX.CSSProperties | undefined,
        },
      ];
    }

    const boundaries = new Set<number>([0, text.length]);
    for (const range of ranges) {
      boundaries.add(range.start);
      boundaries.add(range.end);
    }

    const sortedBoundaries = Array.from(boundaries).sort((a, b) => a - b);
    const segments: Array<{
      text: string;
      className: string;
      style?: JSX.CSSProperties;
    }> = [];

    for (let i = 0; i < sortedBoundaries.length - 1; i += 1) {
      const segmentStart = sortedBoundaries[i]!;
      const segmentEnd = sortedBoundaries[i + 1]!;
      if (segmentStart === segmentEnd) {
        continue;
      }

      const segmentText = text.slice(segmentStart, segmentEnd);
      if (!segmentText) {
        continue;
      }

      const activeRanges = ranges.filter(
        (range) => segmentStart >= range.start && segmentEnd <= range.end
      );
      const className = activeRanges
        .map((range) => range.className)
        .filter((name) => name.length > 0)
        .join(" ");
      const style = activeRanges.reduce<JSX.CSSProperties | undefined>(
        (merged, range) => {
          if (!range.style) {
            return merged;
          }

          return {
            ...(merged ?? {}),
            ...range.style,
          };
        },
        undefined
      );

      segments.push({
        text: segmentText,
        className,
        style,
      });
    }

    return segments;
  };

  if (typeof part === "string") {
    const text = isBeforeFootnote ? part.trimEnd() : part;
    const segments = splitTextByDecorations(text);
    return (
      <span key={index}>
        {segments.map((segment, segmentIndex) => (
          <span
            key={`${index}-${segmentIndex}`}
            className={segment.className}
            style={segment.style}
          >
            {segment.text}
          </span>
        ))}
      </span>
    );
  }

  if (!part || typeof part !== "object") {
    return null;
  }

  if ("text" in part && typeof part.text === "string") {
    let className = "";
    if (part.wordsOfJesus && showRedLettering) {
      className += " sb-words-of-jesus";
    }
    const text = isBeforeFootnote ? part.text.trimEnd() : part.text;
    const segments = splitTextByDecorations(text);
    return (
      <span key={index} className={className.trim()}>
        {segments.map((segment, segmentIndex) => (
          <span
            key={`${index}-${segmentIndex}`}
            className={segment.className}
            style={segment.style}
          >
            {(index > 0 ? " " : "") + segment.text}
          </span>
        ))}
      </span>
    );
  }

  if ("heading" in part && typeof part.heading === "string") {
    if (!showHeadings) {
      return null;
    }
    return <strong key={index}>{part.heading}</strong>;
  }

  if (isLineBreakPart(part)) {
    return <br key={index} />;
  }

  if ("noteId" in part && typeof part.noteId === "number") {
    if (!showFootnotes) {
      return <span key={index}> </span>;
    }
    return (
      <span key={index} className="sb-inline-footnote">
        {/* A word joiner: no visible gap, but the marker can't wrap away
            from the word it annotates. */}
        {"\u2060"}
        <FootnoteButton noteId={part.noteId} onOpen={onOpenFootnote} />
      </span>
    );
  }

  return null;
}

/**
 * Pointer type of the most recent `pointerdown` on a poetry verse's outer
 * span, read by that same verse's `onClick` guard below to decide how
 * forgiving its tap region is. Module scope rather than a ref: `renderVerseNode`
 * is a plain helper re-created on every call, not a component, so it has
 * nowhere of its own to persist state between the pointerdown and the click
 * that follows it (same reasoning as the module-scope state in
 * `app/flingSafeTap.ts`).
 */
let lastVersePointerType = "";

/** Clears the module-scope pointer-type state so tests cannot leak it between cases. */
export function resetLastVersePointerTypeForTests() {
  lastVersePointerType = "";
}

function renderChapterContent(
  chapterData: TranslationBookChapter | null,
  onVerseClick: (verse: BibleSelectedVerse, event: MouseEvent) => void,
  selectedVerses: BibleSelectedVerse[],
  onOpenFootnote: (noteId: number, verse: ChapterVerse | null) => void,
  highlights: ChapterHighlight[],
  decorations: VerseDecoration[],
  chapterAnnotations: Annotation[],
  scriptureElements: ScriptureElementsBehavior,
  onAnnotationVerseClick: (
    verse: BibleSelectedVerse,
    verseNumber: number,
    event: MouseEvent
  ) => void,
  sharedSession?: BibleReadingSession | null,
  verseSelectionEffects: VerseSelectionEffects = "default",
  prefersReducedMotionValue?: boolean,
  hideHighlights = false,
  /**
   * The verse number that owns tabIndex=0 (roving-tabindex pattern). When
   * null the first verse in the chapter gets tabIndex=0 so the chapter is
   * always reachable by Tab. All other verses get tabIndex=-1 so the whole
   * chapter costs one Tab stop instead of one per verse.
   */
  rovingVerseNumber: number | null = null,
  /**
   * Verse numbers staged for selection via Shift+Arrow. These get the same
   * visual highlight as selected verses but do NOT go into selectedVerses
   * until the user confirms with Enter/Space, so the verse toolbar stays
   * hidden while the selection is being built.
   */
  stagedVerseNums: ReadonlySet<number> = new Set()
) {
  if (!chapterData) {
    return null;
  }

  const getVerseDecorations = (verseNumber: number) => {
    return decorations.filter(
      (decoration) =>
        (!decoration.translationId ||
          decoration.translationId === chapterData.translation.id) &&
        decoration.bookId === chapterData.book.id &&
        decoration.chapterNumber === chapterData.chapter.number &&
        decoration.verses.includes(verseNumber)
    );
  };
  const getVerseFlare = (
    verseNumber: number
  ): { color: string; ending: boolean } | undefined => {
    if (
      !shouldShowVerseSelectionEffects(
        verseSelectionEffects,
        prefersReducedMotionValue
      )
    ) {
      return undefined;
    }

    const session = sharedSession;
    const currentUser = session?.currentUser?.value;

    if (!session || !currentUser) {
      return undefined;
    }

    const currentConnectionId =
      currentUser.connectionId ?? currentUser.userId ?? "anonymous";

    const visibility =
      session.options.value.verseSelectionEffectVisibility ?? "hosts-only";

    if (visibility === "none") {
      return undefined;
    }

    const flare = getVerseDecorations(verseNumber).find((decoration) => {
      if (!decoration.className?.includes("sb-verse-number-flare")) {
        return false;
      }
      const owner = session.getDecorationOwner(decoration.id);

      if (!owner) {
        return false;
      }

      // Hosts-only: accept flares from the primary host or a co-host.
      if (visibility === "hosts-only") {
        const ownerUser = session.connectedUsers.value.find(
          (user) => user.connectionId === owner
        );

        if (
          !ownerUser ||
          !isConnectedUserHost(session.options.value, ownerUser)
        ) {
          return false;
        }
      }

      return owner !== currentConnectionId;
    });

    const color = flare?.style?.["--sb-selection-flare-color"];

    return typeof color === "string"
      ? {
          color,
          ending:
            flare?.className
              ?.split(/\s+/)
              .includes("sb-verse-number-flare-ending") ?? false,
        }
      : undefined;
  };

  const decorationHighlights = decorationHighlightsByVerse(decorations, {
    translationId: chapterData.translation.id,
    bookId: chapterData.book.id,
    chapterNumber: chapterData.chapter.number,
  });

  // `showHighlights` hides the reader's *saved* highlights. Decoration
  // highlights are a live signal from a session peer or an extension, so they
  // stay visible either way — as they did when they were plain CSS.
  //
  // `broadcast` distinguishes the two for rendering: a decoration highlight is
  // drawn as an outline, a saved one as a solid ribbon. A broadcast covers the
  // reader's own highlight rather than replacing it, so the outline is what
  // says "this isn't yours, and yours is still underneath".
  const getVerseHighlight = (verseNumber: number): ResolvedHighlight | null => {
    // Embeds (including the share-sheet preview of one) must not paint
    // highlights. A signed-in viewer's own highlights would show there, and
    // a visitor of the embed does not have them.
    if (hideHighlights) {
      return null;
    }

    const decorated = decorationHighlights.get(verseNumber);
    if (decorated) {
      return { highlight: decorated, broadcast: true };
    }

    if (!scriptureElements.showHighlights) {
      return null;
    }

    for (const highlight of highlights) {
      if (typeof highlight.verse === "number") {
        if (highlight.verse === verseNumber) {
          return { highlight, broadcast: false };
        }
        continue;
      }

      const [start, end] = highlight.verse;
      if (verseNumber >= start && verseNumber <= end) {
        return { highlight, broadcast: false };
      }
    }

    return null;
  };

  // The highlight background is drawn behind the text by the ribbon layer (see
  // ChapterContent), so a highlighted run's wrapper paints no background itself.
  // It only carries the readable font color and a `fill` (a CSS-var reference for
  // preset colors, or the custom hex) that the layer reads back off the DOM.
  const getHighlightPresentation = (resolved: ResolvedHighlight | null) => {
    if (!resolved) {
      return {
        className: "",
        style: undefined as JSX.CSSProperties | undefined,
        fill: null as string | null,
        broadcast: false,
      };
    }

    const { highlight, broadcast } = resolved;

    // A custom colour stands on its own — the font colour is optional and the
    // text inherits when it's absent. Requiring both meant a highlight with
    // only a custom colour silently rendered as its preset instead.
    if (highlight.customColor) {
      const wordsOfJesusColor = getReadableWordsOfJesusColor(
        highlight.customColor
      );
      const style: JSX.CSSProperties = {};
      if (highlight.customFontColor) {
        style.color = highlight.customFontColor;
      }
      if (wordsOfJesusColor) {
        style["--sb-highlight-custom-words-of-jesus-font-color"] =
          wordsOfJesusColor;
      }
      return {
        className: "sb-highlight sb-highlight-custom",
        style: Object.keys(style).length > 0 ? style : undefined,
        fill: highlight.customColor,
        broadcast,
      };
    }

    // The `transparent` fallback matters: a colorId with no matching theme
    // variable would otherwise make `fill` invalid at computed-value time, and
    // `fill` inherits down to its initial value of black — a solid black bar
    // behind the verse. Colour ids don't all come from our own picker (an
    // extension can pass one through from a chat message), so an unrecognised
    // one has to fail invisible.
    return {
      className: `sb-highlight sb-highlight-${highlight.colorId}`,
      style: undefined as JSX.CSSProperties | undefined,
      fill: `var(--sb-highlight-${highlight.colorId}-color, transparent)`,
      broadcast,
    };
  };

  const getDecorationPresentation = (verseDecorations: VerseDecoration[]) => {
    const matchingDecorations = verseDecorations.filter((decoration) => {
      if (hasContentTargeting(decoration)) {
        return false;
      }

      // Verse-selection flares are handled by the verse number,
      // not by the wrapper around the entire verse.
      if (decoration.className?.includes("sb-verse-number-flare")) {
        return false;
      }
      return true;
    });

    return matchingDecorations.reduce(
      (presentation, decoration) => ({
        className: decoration.className
          ? `${presentation.className} ${decoration.className}`
          : presentation.className,
        style: decoration.style
          ? {
              ...(presentation.style ?? {}),
              ...decoration.style,
            }
          : presentation.style,
      }),
      {
        className: "",
        style: undefined as JSX.CSSProperties | undefined,
      }
    );
  };

  // Also keys on `broadcast`, so a broadcast highlight never merges into one run
  // with a saved highlight of the same colour — they draw differently.
  const getHighlightColorKey = (resolved: ResolvedHighlight | null) => {
    if (!resolved) {
      return null;
    }
    const { highlight, broadcast } = resolved;
    const prefix = broadcast ? "broadcast:" : "";
    if (highlight.customColor) {
      return `${prefix}custom:${highlight.customColor}:${highlight.customFontColor ?? ""}`;
    }
    return `${prefix}${highlight.colorId}`;
  };

  // Only matches an annotation to the verse number it *starts* at (the
  // lowest verse it targets), not every verse it spans — a Genesis 1:3-6
  // note marks verse 3 only, not 4, 5, and 6 too.
  const getVerseAnnotations = (verseNumber: number): Annotation[] =>
    chapterAnnotations.filter((annotation) => {
      const verseNumbers = annotationVerseNumbers(annotation);
      return (
        verseNumbers.length > 0 && Math.min(...verseNumbers) === verseNumber
      );
    });

  // Renders a verse's number when shown, boxed if the verse has a covering
  // annotation. An annotated number is clickable, jumping straight to its note.
  // With verse numbers hidden, the marker beside the text still shows the note.
  const renderVerseNumber = (
    verseNumber: number,
    verse: BibleSelectedVerse,
    flare?: { color: string; ending: boolean }
  ) => {
    if (!scriptureElements.showVerseNumbers) {
      return null;
    }

    const hasAnnotation = getVerseAnnotations(verseNumber).length > 0;

    const flareClass = flare
      ? flare.ending
        ? "sb-verse-number-flare sb-verse-number-flare-ending"
        : "sb-verse-number-flare"
      : "";
    const flareStyle = flare
      ? ({ "--sb-selection-flare-color": flare.color } as JSX.CSSProperties)
      : undefined;

    const handleAnnotationClick = (event: MouseEvent) =>
      onAnnotationVerseClick(verse, verseNumber, event);

    return (
      <sup
        className={[
          "sb-verse-number",
          hasAnnotation ? "sb-verse-number-annotated" : "",
          flareClass,
        ]
          .filter(Boolean)
          .join(" ")}
        style={flareStyle}
        onClick={hasAnnotation ? handleAnnotationClick : undefined}
        onKeyDown={
          hasAnnotation
            ? (event: KeyboardEvent) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  (event.currentTarget as HTMLElement).click();
                }
              }
            : undefined
        }
        role={hasAnnotation ? "button" : undefined}
        // Part of the verses' single Tab stop; the arrow keys reach it.
        tabIndex={hasAnnotation ? -1 : undefined}
      >
        {verseNumber}
      </sup>
    );
  };

  // Tracks whether the next verse call is the first one in the chapter so we
  // can assign it tabIndex=0 when no specific rovingVerseNumber is set.
  let isFirstVerse = true;

  // Renders a single verse's `<span class="sb-verse">`. The highlight background
  // is never painted here — an enclosing run wrapper (below) carries it and the
  // ribbon layer draws it behind the text. Verse decorations still apply here.
  const renderVerseNode = (value: ChapterVerse, entryIndex: number) => {
    const verse: BibleSelectedVerse = {
      bookId: chapterData.book.id,
      chapterNumber: chapterData.chapter.number,
      verse: value,
      translationId: chapterData.translation.id,
    };
    const verseFlare = getVerseFlare(value.number);
    const isSelected =
      selectedVerses.some(
        (v) =>
          v.verse.number === value.number &&
          v.bookId === chapterData.book.id &&
          v.chapterNumber === chapterData.chapter.number
      ) || stagedVerseNums.has(value.number);
    const content = reorderFootnoteBeforeLineBreak(value.content);
    const segments = splitVerseIntoSegments(content);
    const hasPoetry = segments.some((s) => s.type === "poetry");
    const verseDecorations = getVerseDecorations(value.number);
    const decorationPresentation = getDecorationPresentation(verseDecorations);
    const contentDecorations = verseDecorations.filter((decoration) =>
      hasContentTargeting(decoration)
    );
    const contentRanges = toContentDecorationRanges(
      getVersePlainText(value.content),
      contentDecorations
    );
    let currentTextOffset = 0;
    const getPartTextStartIndex = (part: ChapterVerse["content"][0]) => {
      const startIndex = currentTextOffset;
      currentTextOffset += getInlineText(part).length;
      return startIndex;
    };
    const verseClassName = [
      "sb-verse",
      hasPoetry ? "sb-verse-poetry" : "",
      isSelected ? "sb-verse-selected" : "",
    ]
      .filter(Boolean)
      .join(" ");
    const verseDecoratorClassName = [
      "sb-verse-decorator",
      decorationPresentation.className.trim(),
    ]
      .filter(Boolean)
      .join(" ");
    const verseDecoratorStyle = {
      ...(decorationPresentation.style ?? {}),
    };

    // Roving-tabindex: exactly one verse in the chapter has tabIndex=0 at a
    // time. When rovingVerseNumber is null, the first verse gets it by
    // default so the chapter always has one reachable Tab stop.
    const verseIsRoving =
      rovingVerseNumber != null
        ? rovingVerseNumber === value.number
        : isFirstVerse;
    if (isFirstVerse) isFirstVerse = false;

    if (hasPoetry) {
      return (
        <span
          key={`verse-${entryIndex}`}
          className={verseClassName}
          data-verse-number={value.number}
          onPointerDown={(event: PointerEvent) => {
            lastVersePointerType = event.pointerType;
          }}
          onClick={(event: MouseEvent) => {
            // Poetry lines are `display: block` so each one spans the full
            // content width — a tap in the blank margin past a short line's
            // last word still lands inside this outer span even though it's
            // nowhere near the verse's actual text. On a mouse, where a
            // precise miss is unambiguous, only a click that reaches an
            // actual `.sb-verse-decorator` (the inline span the rendered
            // words themselves sit in) counts as selecting the verse — the
            // reader's outside-click handling (`BibleReaderToolbar.tsx`) is
            // then free to treat the rest of the block as a dismiss. A touch
            // tap is far less precise, though, and there's no in-between
            // "blank space" for a finger to miss into that a mouse pointer
            // couldn't also land on deliberately — so a touch keeps the
            // original, forgiving behavior of the whole block.
            const target = event.target as HTMLElement | null;
            const verseTapSelector =
              lastVersePointerType === "touch"
                ? ".sb-verse"
                : ".sb-verse-decorator";
            if (!target?.closest(verseTapSelector)) return;
            onVerseClick(verse, event);
          }}
          style={{
            cursor: "pointer",
          }}
          role="button"
          tabIndex={verseIsRoving ? 0 : -1}
        >
          {segments.map((segment, segIndex) => {
            if (segment.type === "inline") {
              return (
                <span
                  key={`verse-${entryIndex}-seg-${segIndex}-inline`}
                  className={verseDecoratorClassName}
                  style={verseDecoratorStyle}
                >
                  {segIndex === 0 &&
                    renderVerseNumber(value.number, verse, verseFlare)}
                  {segment.parts.map((part, partIndex) =>
                    renderInlineContent(
                      part,
                      segIndex * 10000 + partIndex,
                      (noteId) => onOpenFootnote(noteId, value),
                      scriptureElements.showHeadings,
                      scriptureElements.showFootnotes,
                      scriptureElements.showRedLettering,
                      contentRanges,
                      getPartTextStartIndex(part),
                      isFootnotePart(segment.parts[partIndex + 1])
                    )
                  )}
                </span>
              );
            }
            return segment.lines.map((line, lineIndex) => (
              <span
                key={`verse-${entryIndex}-seg-${segIndex}-line-${lineIndex}`}
                className="sb-verse-line"
                style={{
                  paddingInlineStart:
                    line.indentLevel > 0
                      ? `${line.indentLevel * 30}px`
                      : undefined,
                }}
              >
                <span
                  className={verseDecoratorClassName}
                  style={verseDecoratorStyle}
                >
                  {segIndex === 0 &&
                    lineIndex === 0 &&
                    renderVerseNumber(value.number, verse, verseFlare)}
                  {line.parts.map((part, partIndex) =>
                    renderInlineContent(
                      part,
                      partIndex,
                      (noteId) => onOpenFootnote(noteId, value),
                      scriptureElements.showHeadings,
                      scriptureElements.showFootnotes,
                      scriptureElements.showRedLettering,
                      contentRanges,
                      getPartTextStartIndex(part),
                      isFootnotePart(line.parts[partIndex + 1])
                    )
                  )}
                </span>
              </span>
            ));
          })}
        </span>
      );
    }

    return (
      <span
        key={`verse-${entryIndex}`}
        className={verseClassName}
        data-verse-number={value.number}
        onClick={(event: MouseEvent) => {
          onVerseClick(verse, event);
        }}
        style={{
          cursor: "pointer",
        }}
        role="button"
        tabIndex={verseIsRoving ? 0 : -1}
      >
        <span className={verseDecoratorClassName} style={verseDecoratorStyle}>
          {renderVerseNumber(value.number, verse, verseFlare)}
          {content.map((part, index) =>
            renderInlineContent(
              part,
              index,
              (noteId) => onOpenFootnote(noteId, value),
              scriptureElements.showHeadings,
              scriptureElements.showFootnotes,
              scriptureElements.showRedLettering,
              contentRanges,
              getPartTextStartIndex(part),
              isFootnotePart(content[index + 1])
            )
          )}
        </span>
      </span>
    );
  };

  const isVerseEntry = (entry: unknown): entry is ChapterVerse =>
    !!entry &&
    typeof entry === "object" &&
    (entry as { type?: unknown }).type === "verse" &&
    typeof (entry as ChapterVerse).number === "number" &&
    Array.isArray((entry as ChapterVerse).content);

  const entries = chapterData.chapter.content;
  const nodes: (JSX.Element | null)[] = [];

  // Verse text carries no leading/trailing spaces of its own — with numbers on,
  // the number's own margins are what keep one verse off the back of the
  // previous one. Hide the numbers and adjacent verses collide
  // ("...had your fill.Do not work..."), so emit a real space between them.
  // It sits between the verse spans rather than inside one, so highlight
  // ribbons and verse selection still stop at a verse's own glyphs, and it
  // collapses away at a line break like any other space.
  const needsVerseSpacing = !scriptureElements.showVerseNumbers;
  let previousWasVerse = false;

  // Keyed so the separator is a first-class sibling of the keyed verses it sits
  // between, rather than an unkeyed string mixed in among them. A fragment adds
  // nothing to the DOM — what renders is the bare text node either way.
  const verseSeparator = (key: string) => <Fragment key={key}> </Fragment>;

  for (let i = 0; i < entries.length; ) {
    const entry = entries[i];

    if (!entry || typeof entry !== "object") {
      nodes.push(null);
      i += 1;
      continue;
    }

    if (entry.type === "heading" && Array.isArray(entry.content)) {
      if (!scriptureElements.showHeadings) {
        nodes.push(null);
        i += 1;
        continue;
      }
      const heading = (entry.content as unknown[])
        .filter((item) => typeof item === "string")
        .join(" ");
      nodes.push(
        <h3 key={`heading-${i}`} className="sb-chapter-heading">
          {heading}
        </h3>
      );
      previousWasVerse = false;
      i += 1;
      continue;
    }

    if (entry.type === "line_break") {
      nodes.push(<div key={`break-${i}`} className="sb-line-break" />);
      previousWasVerse = false;
      i += 1;
      continue;
    }

    if (entry.type === "hebrew_subtitle" && Array.isArray(entry.content)) {
      nodes.push(
        <p key={`subtitle-${i}`} className="sb-subtitle">
          {entry.content.map((part, index) =>
            renderInlineContent(
              part,
              index,
              (noteId) => onOpenFootnote(noteId, null),
              scriptureElements.showHeadings,
              scriptureElements.showFootnotes,
              scriptureElements.showRedLettering,
              [],
              0,
              isFootnotePart(entry.content[index + 1])
            )
          )}
        </p>
      );
      previousWasVerse = false;
      i += 1;
      continue;
    }

    if (isVerseEntry(entry)) {
      const highlight = getVerseHighlight(entry.number);
      const colorKey = getHighlightColorKey(highlight);

      if (needsVerseSpacing && previousWasVerse) {
        nodes.push(verseSeparator(`space-${i}`));
      }
      previousWasVerse = true;

      if (colorKey === null) {
        nodes.push(renderVerseNode(entry, i));
        i += 1;
        continue;
      }

      const isPoetry = splitVerseIntoSegments(entry.content).some(
        (s) => s.type === "poetry"
      );

      // Every highlighted unit is wrapped in a `display: contents` element that
      // carries the fill (for the ribbon layer) and font color. Contiguous
      // same-color PROSE verses are grouped into one wrapper so the layer draws
      // a single continuous ribbon across them. Poetry stays one verse per
      // wrapper: its indented lines already read as a connected shape, and
      // merging block-level verses would be visually noisy.
      const runIndices = [i];
      let j = i + 1;
      if (!isPoetry) {
        while (j < entries.length) {
          const next = entries[j];
          if (!isVerseEntry(next)) {
            break;
          }
          const nextKey = getHighlightColorKey(getVerseHighlight(next.number));
          const nextIsPoetry = splitVerseIntoSegments(next.content).some(
            (s) => s.type === "poetry"
          );
          if (nextKey !== colorKey || nextIsPoetry) {
            break;
          }
          runIndices.push(j);
          j += 1;
        }
      }

      const presentation = getHighlightPresentation(highlight);
      // Ribbon key: the run's verse range. Stable across reflow/recolor (same
      // verses -> same key -> reused), so those don't churn the element; fades
      // are decided from coverage, not this key (see `measureRibbons`). `i` is
      // the run's first entry; its last is runIndices' tail.
      const firstVerse = (entries[i] as ChapterVerse).number;
      const lastIdx = runIndices[runIndices.length - 1]!;
      const lastVerse = (entries[lastIdx] as ChapterVerse).number;
      const runKey = `${firstVerse}-${lastVerse}`;
      nodes.push(
        <span
          key={`highlight-run-${i}`}
          className={presentation.className}
          style={presentation.style}
          data-highlight-fill={presentation.fill ?? undefined}
          data-highlight-key={runKey}
          data-highlight-broadcast={presentation.broadcast ? "true" : undefined}
        >
          {runIndices.flatMap((idx, runIndex) => {
            const verseNode = renderVerseNode(
              entries[idx] as ChapterVerse,
              idx
            );
            // Same separator as between top-level verses; inside a run it falls
            // within the ribbon, which is correct — the whole run is one fill.
            return needsVerseSpacing && runIndex > 0
              ? [verseSeparator(`space-${idx}`), verseNode]
              : [verseNode];
          })}
        </span>
      );
      i = j;
      continue;
    }

    nodes.push(null);
    i += 1;
  }

  return nodes;
}

interface BibleReaderProps {
  currentSlot: TabSlot;
  readingState: BibleReadingState;
  selectorState: BibleSelectorState;
  scriptureElements?: ScriptureElementsBehavior;
  state?: SeedBibleState;
  mobileChrome?: BibleReaderMobileChromeProps;
  /** The shared session backing this tab, if any — drives the mobile header
   * participants stack. Null/undefined for a normal, non-shared tab. */
  sharedSession?: BibleReadingSession | null;

  readingPlanBelongs?: ComponentChildren;
}

export interface BibleReaderMobileChromeProps {
  isScrolled: boolean;
  prevChapterPreview: TranslationBookChapter | null;
  nextChapterPreview: TranslationBookChapter | null;
  showMobileSettings: boolean;
  onOpenMobileSettings: () => void;
  onCloseMobileSettings: () => void;
  onOpenAllSettings: () => void;
  // Plain refs: these only need `.current` filled in, which Preact does for a
  // ref object on its own.
  swipeViewportRef: RefObject<HTMLDivElement>;
  swipeTrackRef: RefObject<HTMLDivElement>;
  // A callback because it feeds component state, not just a ref.
  currentScrollerRefCallback: (el: HTMLDivElement | null) => void;
  /**
   * Rendered inside the scrolling chapter panel, after the passage. On mobile
   * the panel is the scroll container, so anything placed here is reached by
   * scrolling to the end of the chapter rather than sitting over the text.
   */
  belowContent?: ComponentChildren;
}

function renderStaticChapterContent(
  chapter: TranslationBookChapter | null,
  scriptureElements: ScriptureElementsBehavior
) {
  if (!chapter) return null;
  return renderChapterContent(
    chapter,
    () => {},
    [],
    () => {},
    [],
    [],
    [],
    scriptureElements,
    () => {}
  );
}

// One drawn highlight ribbon. `key` is the run's verse range ("5-8"); `first`/
// `last` are it as numbers (coverage checks). `enter` = fade in (a new highlight,
// not a reshape); `exiting` = fading out before removal.
interface Ribbon {
  key: string;
  d: string;
  fill: string;
  broadcast: boolean;
  first: number;
  last: number;
  enter: boolean;
  exiting: boolean;
}
/** How long the ribbon fade runs (the CSS uses the same token). */
const RIBBON_FADE_MS = durationMs("--sb-duration-slow");

/**
 * How long the chapter the reader has left stays on screen, dimmed, before the
 * placeholder takes over.
 *
 * Swapping to the placeholder the instant you navigate reads as a flicker on a
 * fast connection, where the new text lands in well under this. Dimming costs
 * nothing and moves nothing, so it carries the common case; the placeholder is
 * only for waits long enough that dimmed text starts to look stuck.
 *
 * Does not apply on a cold start — with no chapter on screen there is nothing
 * to dim, so the placeholder shows straight away.
 */
export const CHAPTER_SKELETON_DELAY_MS = 500;

/**
 * Bar widths for the chapter loading placeholder, one array per paragraph.
 *
 * Hand-picked rather than random so the placeholder is identical on every
 * render — a fresh set each time would shimmer *and* reflow — and so it reads
 * as ragged prose rather than a block.
 *
 * Deliberately more paragraphs than the tallest reading pane needs. The two
 * failure modes are not symmetric: falling short leaves visible dead space
 * below the bars, while overshooting spills below the fold where nobody sees
 * it (the pane scrolls internally, and scroll position resets on every chapter
 * change). Tuning the fill is editing this one array — no measurement, and no
 * reflow on a placeholder that remounts on every navigation.
 */
const CHAPTER_SKELETON_PARAGRAPHS = [
  ["97%", "92%", "99%", "88%", "71%"],
  ["94%", "99%", "90%", "96%", "58%"],
  ["99%", "89%", "95%", "93%", "77%"],
  ["91%", "98%", "87%", "96%", "64%"],
  ["96%", "93%", "99%", "85%", "80%"],
  ["98%", "90%", "94%", "97%", "52%"],
  ["93%", "99%", "91%", "88%", "74%"],
  ["95%", "96%", "98%", "89%", "68%"],
] as const;

/** A note marker beside the text, placed against a measured line box. */
interface NoteMarker {
  verseNumber: number;
  /** Offset from the top of the chapter content box, in px. */
  top: number;
  height: number;
}

/** Mirrored by `--sb-note-icon-size` in the stylesheet. */
const NOTE_ICON_REM = 1.125;

/**
 * Places a marker for each of `lines`, the first line box of every verse with
 * a note, in verse order.
 *
 * Each icon is centred on its line. Short verses can start on the same line,
 * or on lines too close together for all their icons, so one that would cover
 * the icon above it moves down to just below that instead. The clickable box
 * around an icon is as tall as its line where there's room, and stops halfway
 * to a neighbour where there isn't.
 */
function placeNoteMarkers(
  lines: { verseNumber: number; top: number; bottom: number }[],
  iconSize: number
): NoteMarker[] {
  let above = -Infinity;
  const iconTops = lines.map((line) => {
    const top = Math.max((line.top + line.bottom - iconSize) / 2, above);
    above = top + iconSize;
    return top;
  });
  return lines.map((line, index) => {
    const top = iconTops[index]!;
    const gapAbove = top - ((iconTops[index - 1] ?? -Infinity) + iconSize);
    const gapBelow = (iconTops[index + 1] ?? Infinity) - (top + iconSize);
    const lineRoom = line.bottom - line.top - iconSize;
    const extra = Math.max(0, Math.min(lineRoom, gapAbove, gapBelow) / 2);
    return {
      verseNumber: line.verseNumber,
      top: top - extra,
      height: iconSize + 2 * extra,
    };
  });
}

/**
 * One other participant's place in this chapter, ready to draw: the verses
 * they can see plus what identifies them. Built in the reader from the shared
 * session and measured into a bar by ChapterContent (#1692).
 */
export interface ParticipantPresence {
  connectionId: string;
  displayName: string;
  imageUrl: string | null;
  visual: ConnectionSessionUserVisual;
  firstVerse: number;
  lastVerse: number;
}

/** A presence bar, placed against measured line boxes. */
interface PresenceMarker {
  connectionId: string;
  displayName: string;
  imageUrl: string | null;
  visual: ConnectionSessionUserVisual;
  /** Offset from the top of the chapter content box, in px. */
  top: number;
  height: number;
  /**
   * Which column of the gutter this bar sits in. People reading the same
   * verses would otherwise be drawn on top of each other, hiding everyone but
   * whoever was painted last, so bars whose spans overlap are dealt out into
   * side-by-side lanes. Zero whenever nobody overlaps. A lane at or beyond
   * `PRESENCE_MAX_LANES` has no room in the gutter and draws no bar.
   */
  lane: number;
}

/**
 * Deals presence bars into lanes so people reading the same verses stand
 * beside each other instead of hiding one another. Taking them top-down and
 * putting each in the first lane whose previous occupant has already ended
 * uses no more lanes than there are people genuinely overlapping at once, so
 * a session spread through a chapter keeps everyone on the centre line. Ties
 * break on connection id to keep a lane from changing hands between two bars
 * that start on the same line. Sorts `markers` in place.
 */
function assignPresenceLanes(markers: PresenceMarker[]): void {
  markers.sort(
    (a, b) => a.top - b.top || a.connectionId.localeCompare(b.connectionId)
  );
  const laneBottoms: number[] = [];
  for (const marker of markers) {
    const bottom = marker.top + marker.height;
    const free = laneBottoms.findIndex((end) => marker.top >= end);
    const lane = free === -1 ? laneBottoms.length : free;
    laneBottoms[lane] = Math.max(laneBottoms[lane] ?? 0, bottom);
    marker.lane = lane;
  }
}

/**
 * What a set of placed bars looks like, so the measure -> setState ->
 * re-render -> measure cycle can settle instead of looping.
 */
function presenceSignature(markers: PresenceMarker[]): string {
  return markers
    .map(
      (m) =>
        `${m.connectionId}:${Math.round(m.top)}:${Math.round(m.height)}:${m.lane}:${m.imageUrl ?? ""}`
    )
    .join("|");
}

/**
 * How many bars fit side by side in the presence gutter. The gutter is a fixed
 * width so the text never shifts as people come and go, which leaves a fourth
 * person on the same verses nowhere to draw a bar: they keep their place in
 * the avatar stack and only the bar is left out.
 */
const PRESENCE_MAX_LANES = 3;
/**
 * Where each lane sits relative to the gutter's centre line, in bar widths
 * with gaps. Lane zero is centred so a lone bar lines up under its avatar, and
 * later lanes fill in on either side of it.
 */
const PRESENCE_LANE_OFFSETS = [0, 1, -1] as const;
/** Avatars a stack shows before collapsing the rest into a "+N" chip. */
const PRESENCE_MAX_STACK_AVATARS = 3;
/**
 * Pixel geometry of the gutter's avatars and arrows. The stacks and arrows
 * are placed in JavaScript against measured verse positions, so these are
 * mirrored by the matching `--sb-presence-*` variables in the stylesheet.
 */
const PRESENCE_AVATAR_PX = 20;
/** Vertical distance between one avatar of a stack and the next. */
const PRESENCE_STACK_STEP_PX = 12;
/** Room kept above a pinned stack for the "continues above" arrow. */
const PRESENCE_PIN_INSET_PX = 14;
const PRESENCE_ARROW_PX = 6;
const PRESENCE_EDGE_INSET_PX = 4;

/**
 * One or more avatars drawn together at a point in the gutter. Avatars that
 * would land on top of one another (their owners' verses start on the same
 * line, or several bars are pinned at the top of the screen at once) are
 * collapsed into a single stack, the way the mobile participants list does.
 */
interface PresenceAvatarStack {
  key: string;
  /** Offset from the top of the chapter content box, in px. */
  top: number;
  /**
   * Held at the top of the screen because its owners' verses start above it.
   * A pinned stack is re-placed on every scroll frame, so it must not glide.
   */
  pinned: boolean;
  markers: PresenceMarker[];
}

interface PresenceArrow {
  key: string;
  direction: "up" | "down";
  top: number;
  lane: number;
  color: string;
}

/** Height of a stack of `count` avatars, counting its "+N" chip. */
function presenceStackHeight(count: number): number {
  const shown = Math.min(count, PRESENCE_MAX_STACK_AVATARS);
  const rows = shown + (count > shown ? 1 : 0);
  return PRESENCE_AVATAR_PX + (rows - 1) * PRESENCE_STACK_STEP_PX;
}

/**
 * Which side of the screen a bar lies wholly beyond, or null while any of it
 * is on screen.
 */
function presenceOffscreenSide(
  marker: PresenceMarker,
  viewport: ReaderViewport | null
): "above" | "below" | null {
  if (!viewport) return null;
  if (marker.top + marker.height <= viewport.top) return "above";
  if (marker.top >= viewport.bottom) return "below";
  return null;
}

/**
 * Anchors each participant's avatar to the top of their bar, then holds it at
 * the top of the screen once that has scrolled out of view, so the avatar
 * follows the reader down the page for as long as its owner's verses do. It
 * lets go at the bottom of the bar rather than leaving the verses it belongs
 * to. Avatars that end up overlapping are merged into one stack.
 *
 * Someone whose verses are entirely off the screen would otherwise have no
 * avatar in view at all, so theirs is held at the edge they are beyond (#1961)
 * — just inside the top for someone behind the reader, just inside the bottom
 * for someone ahead — beside an arrow pointing their way.
 */
function stackPresenceAvatars(
  markers: PresenceMarker[],
  viewport: ReaderViewport | null
): PresenceAvatarStack[] {
  const anchored = markers.map((marker) => {
    const lowest = marker.top + marker.height - PRESENCE_AVATAR_PX;
    const side = presenceOffscreenSide(marker, viewport);
    let top = marker.top;
    let pinned = false;
    if (viewport) {
      const pinTop = viewport.top + PRESENCE_PIN_INSET_PX;
      if (side === "above") {
        top = pinTop;
        pinned = true;
      } else if (side === "below") {
        top = viewport.bottom - PRESENCE_PIN_INSET_PX - PRESENCE_AVATAR_PX;
        pinned = true;
      } else if (pinTop > marker.top && pinTop <= lowest) {
        top = pinTop;
        pinned = true;
      } else if (pinTop > lowest && lowest > marker.top) {
        top = lowest;
      }
    }
    return { marker, top, pinned, below: side === "below" };
  });
  anchored.sort(
    (a, b) =>
      a.top - b.top ||
      a.marker.connectionId.localeCompare(b.marker.connectionId)
  );

  const stacks: PresenceAvatarStack[] = [];
  // Bottom edge of the stack being built, below which the next avatar is on
  // its own again.
  let reach = -Infinity;
  // Index of the stack holding the people below the screen, if any.
  let belowIndex = -1;
  for (const entry of anchored) {
    const current = stacks[stacks.length - 1];
    if (current && entry.top < reach) {
      current.markers.push(entry.marker);
      if (entry.below) belowIndex = stacks.length - 1;
      reach = current.top + presenceStackHeight(current.markers.length);
      continue;
    }
    stacks.push({
      key: "",
      top: entry.top,
      pinned: entry.pinned,
      markers: [entry.marker],
    });
    if (entry.below) belowIndex = stacks.length - 1;
    reach = entry.top + PRESENCE_AVATAR_PX;
  }

  // A stack grows downward, which at the bottom edge would run it over the
  // arrow and off the screen, so the one held there is lifted by its own
  // height instead. Anything still lower (a bar starting in the last few
  // pixels of the screen) joins it, and so does any stack the lift runs into.
  const edge = stacks[belowIndex];
  if (viewport && edge) {
    const floor = viewport.bottom - PRESENCE_PIN_INSET_PX;
    for (const later of stacks.splice(belowIndex + 1)) {
      edge.markers.push(...later.markers);
    }
    edge.pinned = true;
    edge.top = Math.min(
      edge.top,
      floor - presenceStackHeight(edge.markers.length)
    );
    for (
      let previous = stacks[stacks.length - 2];
      previous;
      previous = stacks[stacks.length - 2]
    ) {
      if (
        previous.top + presenceStackHeight(previous.markers.length) <=
        edge.top
      ) {
        break;
      }
      stacks.splice(stacks.length - 2, 1);
      edge.markers.unshift(...previous.markers);
      edge.top = Math.min(
        previous.top,
        floor - presenceStackHeight(edge.markers.length)
      );
    }
  }

  for (const stack of stacks) {
    stack.key = stack.markers.map((m) => m.connectionId).join("+");
  }
  return stacks;
}

/**
 * A small arrow at the top or bottom edge of the screen for every bar that
 * carries on past it, so the reader can tell that a participant sees more than
 * the part of their bar on this screen. Only bars with a lane to draw in get
 * one, since there is nothing on screen for the arrow to continue.
 *
 * People entirely off the screen get one arrow per edge instead, on the
 * centre line beside the avatars held there, in the colour of whoever is
 * nearest. It is left out where a bar on the centre line already has an arrow
 * at that edge, since the two would be drawn on the same spot.
 */
function placePresenceArrows(
  markers: PresenceMarker[],
  viewport: ReaderViewport | null
): PresenceArrow[] {
  if (!viewport) return [];
  const arrows: PresenceArrow[] = [];
  let nearestAbove: PresenceMarker | null = null;
  let nearestBelow: PresenceMarker | null = null;
  for (const marker of markers) {
    const side = presenceOffscreenSide(marker, viewport);
    if (side === "above") {
      if (
        !nearestAbove ||
        marker.top + marker.height > nearestAbove.top + nearestAbove.height
      ) {
        nearestAbove = marker;
      }
      continue;
    }
    if (side === "below") {
      if (!nearestBelow || marker.top < nearestBelow.top) {
        nearestBelow = marker;
      }
      continue;
    }
    if (marker.lane >= PRESENCE_MAX_LANES) continue;
    const bottom = marker.top + marker.height;
    if (marker.top < viewport.top && bottom > viewport.top) {
      arrows.push({
        key: `${marker.connectionId}:up:${marker.lane}`,
        direction: "up",
        top: viewport.top + PRESENCE_EDGE_INSET_PX,
        lane: marker.lane,
        color: marker.visual.color,
      });
    }
    if (bottom > viewport.bottom && marker.top < viewport.bottom) {
      arrows.push({
        key: `${marker.connectionId}:down:${marker.lane}`,
        direction: "down",
        top: viewport.bottom - PRESENCE_EDGE_INSET_PX - PRESENCE_ARROW_PX,
        lane: marker.lane,
        color: marker.visual.color,
      });
    }
  }
  const centreArrow = (direction: PresenceArrow["direction"]) =>
    arrows.some((arrow) => arrow.direction === direction && arrow.lane === 0);
  // Keyed like the arrow a centre-line bar has while it runs off that edge, so
  // when the last of that person's verses leaves the screen the arrow stays
  // put instead of fading out and back in. An arrow in a side lane has a
  // different key, so it fades out while this one fades in on the centre
  // line rather than sliding across.
  if (nearestAbove && !centreArrow("up")) {
    arrows.push({
      key: `${nearestAbove.connectionId}:up:0`,
      direction: "up",
      top: viewport.top + PRESENCE_EDGE_INSET_PX,
      lane: 0,
      color: nearestAbove.visual.color,
    });
  }
  if (nearestBelow && !centreArrow("down")) {
    arrows.push({
      key: `${nearestBelow.connectionId}:down:0`,
      direction: "down",
      top: viewport.bottom - PRESENCE_EDGE_INSET_PX - PRESENCE_ARROW_PX,
      lane: 0,
      color: nearestBelow.visual.color,
    });
  }
  return arrows;
}

/**
 * The gutter down the start edge of the chapter showing where the other
 * participants are (#1692): a bar per person spanning the verses they can
 * see, their avatar at the top of it (held on screen as the reader scrolls
 * past), and arrows where a bar runs off the screen. Someone reading well
 * ahead of or behind the reader has their avatar held at that edge of the
 * screen with an arrow pointing their way (#1961).
 *
 * Its own component so that following the scroll only re-renders the gutter.
 * The viewport is re-measured on every scroll frame, and doing that in
 * ChapterContent would re-render the whole chapter's text each time.
 */
function PresenceGutter({
  markers,
  chapterKey,
  contentRef,
}: {
  markers: PresenceMarker[];
  chapterKey: string;
  contentRef: RefObject<HTMLDivElement>;
}) {
  const [viewport, setViewport] = useState<ReaderViewport | null>(null);
  const scrollerRef = useRef<HTMLElement | null>(null);

  const measure = () => {
    const content = contentRef.current;
    if (!content) return;
    const next = measureReaderViewport(content, scrollerRef.current);
    setViewport((prev) =>
      prev && prev.top === next.top && prev.bottom === next.bottom ? prev : next
    );
  };
  const measureRef = useRef(measure);
  measureRef.current = measure;

  // Declared before the per-render measurement below so the scroller is known
  // by the time the first viewport is read, instead of a page-sized guess that
  // the next frame has to correct.
  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!content) return;
    scrollerRef.current = findScrollContainer(content);
    const target: EventTarget = scrollerRef.current ?? window;
    let frame: number | null = null;
    const schedule = () => {
      if (frame !== null) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        measureRef.current();
      });
    };
    target.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      target.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [contentRef]);

  // After every render: the markers only change once the content has been
  // laid out, and the viewport has to be read against that same layout.
  useLayoutEffect(() => {
    measureRef.current();
  });

  const stacks = stackPresenceAvatars(markers, viewport);
  const arrows = placePresenceArrows(markers, viewport);

  return (
    <div className="sb-presence-gutter" aria-hidden="true">
      {markers
        .filter((marker) => marker.lane < PRESENCE_MAX_LANES)
        .map((marker) => (
          <div
            // Keyed by chapter as well as owner so a navigation gives every
            // bar a fresh element. A bar glides between positions within a
            // chapter (see the transition in the stylesheet), and the whole
            // page's text is replaced on a navigation — a bar left to travel
            // from its old verses to its new ones would be gliding across
            // scripture it was never measured against.
            key={`${chapterKey}:${marker.connectionId}`}
            className="sb-presence-marker"
            style={{
              top: `${marker.top}px`,
              height: `${marker.height}px`,
              background: marker.visual.color,
              "--sb-presence-lane-offset": PRESENCE_LANE_OFFSETS[marker.lane],
            }}
          />
        ))}
      {arrows.map((arrow) => (
        <span
          key={`${chapterKey}:${arrow.key}`}
          className={`sb-presence-arrow sb-presence-arrow-${arrow.direction}`}
          style={{
            top: `${arrow.top}px`,
            "--sb-presence-lane-offset": PRESENCE_LANE_OFFSETS[arrow.lane],
            "--sb-presence-arrow-color": arrow.color,
          }}
        />
      ))}
      {stacks.map((stack) => {
        const shown = stack.markers.slice(0, PRESENCE_MAX_STACK_AVATARS);
        const overflow = stack.markers.length - shown.length;
        return (
          <div
            key={`${chapterKey}:${stack.key}`}
            className={`sb-presence-avatars${
              stack.pinned ? " sb-presence-avatars-pinned" : ""
            }`}
            style={{ top: `${stack.top}px` }}
          >
            {shown.map((marker) => (
              <span key={marker.connectionId} className="sb-presence-avatar">
                <Avatar
                  imageUrl={marker.imageUrl}
                  visual={marker.visual}
                  title={marker.displayName}
                />
              </span>
            ))}
            {overflow > 0 && (
              <span className="sb-presence-avatars-more">+{overflow}</span>
            )}
          </div>
        );
      })}
    </div>
  );
}

interface ChapterContentProps {
  chapterData: ReadonlySignal<TranslationBookChapter | null>;
  chapterDataPromise: Promise<void>;
  initialChapterLoadSettled: ReadonlySignal<boolean>;
  selectedVerses: Signal<BibleSelectedVerse[]>;
  highlights: ReadonlySignal<ChapterHighlights>;
  decorations: ReadonlySignal<VerseDecoration[]>;
  annotations?: AnnotationsManager;
  /** Whose notes besides the user's own get verse markers. */
  friends?: FriendsManager;
  selectVerse: (
    verse: BibleSelectedVerse,
    selectionX: number,
    selectionY: number
  ) => void;
  /**
   * When set, ChapterContent stores the verse span element here on each
   * keyboard-driven verse selection so BibleReaderToolbar can return focus to
   * the right span without a querySelector that breaks in compare/split mode.
   */
  selectedVerseEl?: Signal<HTMLElement | null>;
  selectVersesFromTextSelection: () => void;
  justConvertedSelectionRef: { current: boolean };
  selectFootnote: (noteId: number | null) => void;
  scriptureElements: ScriptureElementsBehavior;
  onAnnotationVerseClick: (
    verse: BibleSelectedVerse,
    verseNumber: number,
    event: MouseEvent
  ) => void;
  /**
   * True while this is the chapter the reader has *left* — shown dimmed until
   * the chapter they navigated to arrives.
   */
  isStale?: boolean;
  /**
   * Where the note markers go: a phone's text runs nearly to the screen's
   * edges, so it's indented to make room for them (#1691); on desktop they sit
   * in the blank margin outside the text (#2402).
   */
  isMobile?: boolean;
  /**
   * Other participants reading this same chapter in a shared session, drawn as
   * bars beside the text. Undefined outside a session, which closes the gutter
   * altogether; inside one the gutter stays open even while the list is empty,
   * so the text never shifts as people arrive in and leave the chapter.
   */
  presence?: ParticipantPresence[];
  /**
   * Called as the reader scrolls with the span of verses on screen, or null
   * when none are. Drives the presence this client publishes.
   */
  onVisibleVersesChange?: (range: VisibleVerseRange | null) => void;
  sharedSession?: BibleReadingSession | null;
  onHostVerseClick: (verse: BibleSelectedVerse) => void;
  verseSelectionEffects: VerseSelectionEffects;
  prefersReducedMotionValue?: boolean;
  /**
   * Who made each highlight, so the off-screen bubbles can show their avatar
   * and leave out the reader's own.
   */
  highlightAuthors?: {
    isOwn: (decorationId: string) => boolean;
    of: (decorationId: string) => HighlightCueAuthor | null;
  };
  /**
   * Skip every verse highlight, saved and broadcast. Used by the compact
   * embed so the page does not show highlights the visitor does not have.
   */
  hideHighlights?: boolean;
  /**
   * Leave out the reader's saved highlights while the page is still the
   * server's. They come from the device or the account, which the server
   * never sees, so drawing them during hydration would put them on elements
   * the server rendered without them, where Preact doesn't add them.
   */
  hideSavedHighlights?: boolean;
}

/**
 * The blocks of a presence area, in reading order: each child of an element
 * marked `data-presence-units` (a note's paragraphs, say), and each element
 * marked `data-presence-unit` as one whole (a question's hidden answer, a
 * video). Every participant renders a step the same way, so a block's place
 * in this list names the same text for all of them; a block inside one that
 * counts as a whole is part of it, so an answer only one person has revealed
 * doesn't shift everyone else's count.
 */
function presenceUnits(area: HTMLElement): HTMLElement[] {
  return Array.from(
    area.querySelectorAll<HTMLElement>(
      "[data-presence-units] > *, [data-presence-unit]"
    )
  ).filter((el) => {
    const whole = el.parentElement?.closest("[data-presence-unit]");
    return !whole || !area.contains(whole);
  });
}

/**
 * Content other than a chapter's verses (a playing playlist's note,
 * question or video) with the same presence gutter a chapter has in a shared
 * session (#1692): it reports which of its blocks are on screen, numbered from
 * 1 (see `presenceUnits`), and draws a bar beside the blocks each other
 * participant on the same area can see. Outside a session (`presence`
 * undefined) it's just its children, with no gutter.
 */
export function PresenceArea(props: {
  areaKey: string;
  presence: ParticipantPresence[] | undefined;
  onVisibleChange: (range: VisibleVerseRange | null) => void;
  children: ComponentChildren;
}) {
  const { areaKey, presence, onVisibleChange } = props;
  const contentRef = useRef<HTMLDivElement>(null);
  const [markers, setMarkers] = useState<PresenceMarker[]>([]);
  const signatureRef = useRef("");
  const inSession = presence !== undefined;

  const measure = () => {
    const area = contentRef.current;
    if (!area) return;
    const units = presenceUnits(area);
    const box = area.getBoundingClientRect();
    const next: PresenceMarker[] = [];
    for (const participant of presence ?? []) {
      // Blocks past this reader's last (an answer they've revealed shows
      // more of it) end at this reader's last block.
      const first = units[participant.firstVerse - 1];
      const last = units[Math.min(participant.lastVerse, units.length) - 1];
      if (!first || !last) continue;
      const top = first.getBoundingClientRect().top - box.top;
      const bottom = last.getBoundingClientRect().bottom - box.top;
      if (bottom <= top) continue;
      next.push({
        connectionId: participant.connectionId,
        displayName: participant.displayName,
        imageUrl: participant.imageUrl,
        visual: participant.visual,
        top,
        height: bottom - top,
        lane: 0,
      });
    }
    assignPresenceLanes(next);
    const signature = presenceSignature(next);
    if (signature === signatureRef.current) return;
    signatureRef.current = signature;
    setMarkers(next);
  };
  const measureRef = useRef(measure);
  measureRef.current = measure;
  useLayoutEffect(() => {
    measureRef.current();
  });

  // The blocks are re-found whenever they change (a note's text arrives
  // after it's sanitized, and revealing an answer adds to it), and the bars
  // re-measured against them. Which are on screen is watched where the
  // browser can say.
  useEffect(() => {
    const area = contentRef.current;
    if (!area || !inSession) {
      return;
    }
    let units: HTMLElement[] = [];
    const visible = new Set<HTMLElement>();
    const report = () => {
      let first = Infinity;
      let last = -Infinity;
      units.forEach((unit, index) => {
        if (!visible.has(unit)) return;
        first = Math.min(first, index + 1);
        last = Math.max(last, index + 1);
      });
      onVisibleChange(first === Infinity ? null : { first, last });
    };
    const intersections =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver((entries) => {
            for (const entry of entries) {
              const el = entry.target as HTMLElement;
              if (entry.isIntersecting && el.isConnected) {
                visible.add(el);
              } else {
                visible.delete(el);
              }
            }
            report();
          });
    const sync = () => {
      units = presenceUnits(area);
      if (intersections) {
        intersections.disconnect();
        visible.clear();
        for (const unit of units) {
          intersections.observe(unit);
        }
      }
      measureRef.current();
    };
    const mutations =
      typeof MutationObserver === "undefined"
        ? null
        : new MutationObserver(sync);
    mutations?.observe(area, { childList: true, subtree: true });
    const resizes =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => measureRef.current());
    resizes?.observe(area);
    sync();
    return () => {
      mutations?.disconnect();
      intersections?.disconnect();
      resizes?.disconnect();
      onVisibleChange(null);
    };
  }, [inSession, onVisibleChange]);

  return (
    <div
      ref={contentRef}
      className={`sb-presence-area${inSession ? " sb-presence-area-open" : ""}`}
    >
      {props.children}
      {inSession ? (
        <PresenceGutter
          markers={markers}
          chapterKey={areaKey}
          contentRef={contentRef}
        />
      ) : null}
    </div>
  );
}

/**
 * One of a compare step's passages: a chapter cut down to `passage`, drawn as
 * the reader draws any chapter so its highlights and notes show.
 */
function PassageContent(
  props: ChapterContentProps & { passage: PlaylistVerseRef }
) {
  const { passage, chapterData, ...rest } = props;
  // The page is rebuilt for each step, so `passage` is fixed for its life.
  const passageData = useComputed(() => {
    const chapter = chapterData.value;
    return chapter ? passageChapter(chapter, passage) : null;
  });
  return <ChapterContent {...rest} chapterData={passageData} />;
}

function ChapterContent(props: ChapterContentProps) {
  const {
    chapterData,
    chapterDataPromise,
    initialChapterLoadSettled,
    selectedVerses,
    highlights,
    decorations,
    annotations,
    friends,
    selectVerse,
    selectFootnote,
    selectVersesFromTextSelection,
    justConvertedSelectionRef,
    scriptureElements,
    onAnnotationVerseClick,
    isMobile = false,
    presence,
    onVisibleVersesChange,
    sharedSession,
    onHostVerseClick,
    verseSelectionEffects,
    prefersReducedMotionValue,
    highlightAuthors,
    hideHighlights = false,
    hideSavedHighlights = false,
    selectedVerseEl,
  } = props;

  const { t } = useI18n();
  const currentChapter = chapterData.value;
  const chapterAnnotations =
    currentChapter && annotations
      ? visibleChapterAnnotations(
          annotations,
          friends?.friendIds.value ?? [],
          currentChapter.book.id,
          currentChapter.chapter.number
        )
      : [];

  const contentRef = useRef<HTMLDivElement>(null);

  // Roving-tabindex state: the verse number whose span holds tabIndex=0.
  // Null means "auto" — renderChapterContent gives it to the first verse.
  const [rovingVerseNumber, setRovingVerseNumber] = useState<number | null>(
    null
  );

  // Verse numbers staged by Shift+Arrow. They render highlighted (like
  // selected) but do not enter selectedVerses until Enter confirms, so the
  // verse toolbar stays hidden while the user is building the selection.
  const [stagedVerseNums, setStagedVerseNums] = useState<ReadonlySet<number>>(
    () => new Set()
  );
  // The verse the Shift+Arrow selection started from. Recomputing from anchor
  // → current on every Shift+Arrow press makes the range shrink correctly when
  // the user reverses direction (Shift+Down, Shift+Down, Shift+Up → 2 verses).
  const [shiftAnchorVerseNum, setShiftAnchorVerseNum] = useState<number | null>(
    null
  );

  // Reset to "auto-first" whenever the reader moves to a different chapter so
  // the new chapter's first verse always starts as the Tab entry point.
  useEffect(() => {
    let lastChapterId = "";
    return effect(() => {
      const data = chapterData.value;
      const id = data
        ? `${data.translation.id}:${data.book.id}:${data.chapter.number}`
        : "";
      if (id !== lastChapterId) {
        lastChapterId = id;
        setRovingVerseNumber(null);
        setStagedVerseNums(new Set());
        setShiftAnchorVerseNum(null);
      }
    });
  }, []);

  // Keyboard handler on the chapter content container. Handles:
  //   Enter / Space       — confirm selection and open verse toolbar
  //   Escape              — clear everything, keep focus on the verse
  //   ArrowUp/Down        — move between verses
  //   Shift+ArrowUp/Down  — build a staged multi-verse selection without
  //                         opening the toolbar; Enter then confirms it
  const handleChapterKeyDown = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement | null;
    const verseEl = verseElementFor(target, contentRef.current);

    // The verses, their note icons and their footnote buttons are one Tab stop
    // (the verse holding tabIndex=0); the arrow keys move through all of them.
    if (
      target &&
      target !== verseEl &&
      target.matches(CHAPTER_ARROW_CONTROLS)
    ) {
      if (event.key === "Tab" && event.shiftKey && verseEl) {
        // Shift+Tab would otherwise land on the verse this control belongs to,
        // still inside the section. Moving focus there first makes the browser
        // continue from the verse, so it leaves the section backwards.
        verseEl.focus({ preventScroll: true });
        return;
      }
      if (
        (event.key === "ArrowUp" || event.key === "ArrowDown") &&
        !event.shiftKey &&
        !event.altKey &&
        !event.ctrlKey &&
        !event.metaKey
      ) {
        const items = chapterArrowItems(contentRef.current);
        // A marker whose verse shows its number isn't a stop of its own, but a
        // click still focuses it. The number is the same note, so go on from
        // there.
        const from = items.includes(target)
          ? target
          : verseEl?.querySelector<HTMLElement>(".sb-verse-number");
        const next =
          from &&
          items[items.indexOf(from) + (event.key === "ArrowDown" ? 1 : -1)];
        event.preventDefault();
        next?.focus();
      }
      return;
    }

    // Only intercept keys whose target IS the verse span itself. Buttons and
    // other focusable elements inside the verse (footnote ⓘ, note icon) must
    // keep their native keyboard behaviour — Enter on a footnote should open
    // the footnote, not select the verse.
    if (!verseEl || target !== verseEl) return;

    if (event.key === "Escape") {
      event.preventDefault();
      setStagedVerseNums(new Set());
      setShiftAnchorVerseNum(null);
      selectedVerses.value = [];
      return;
    }

    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      const data = chapterData.value;
      if (!data) return;

      // If the user built a staged selection with Shift+Arrow, commit all
      // staged verses at once and open the toolbar. Skip verses already in
      // selectedVerses so we don't toggle them back off.
      if (stagedVerseNums.size > 0) {
        const content = contentRef.current;
        let firstStagedEl: HTMLElement | null = null;
        for (const num of stagedVerseNums) {
          const alreadySelected = selectedVerses.value.some(
            (v) =>
              v.verse.number === num &&
              v.bookId === data.book.id &&
              v.chapterNumber === data.chapter.number
          );
          if (alreadySelected) continue;
          const verseData = data.chapter.content.find(
            (e): e is ChapterVerse =>
              !!e &&
              typeof e === "object" &&
              (e as { type?: unknown }).type === "verse" &&
              (e as ChapterVerse).number === num
          );
          if (!verseData) continue;
          const verse: BibleSelectedVerse = {
            bookId: data.book.id,
            chapterNumber: data.chapter.number,
            verse: verseData,
            translationId: data.translation.id,
          };
          const el = content?.querySelector<HTMLElement>(
            `.sb-verse[data-verse-number="${num}"]`
          );
          if (el && !firstStagedEl) firstStagedEl = el;
          const rect = el?.getBoundingClientRect() ?? new DOMRect();
          selectVerse(verse, rect.left + rect.width / 2, rect.top);
          onHostVerseClick(verse);
        }
        if (firstStagedEl && selectedVerseEl)
          selectedVerseEl.value = firstStagedEl;
        setStagedVerseNums(new Set());
        setShiftAnchorVerseNum(null);
        requestAnimationFrame(() => {
          document
            .querySelector<HTMLElement>(
              ".sb-verse-toolbar button:not([disabled])"
            )
            ?.focus();
        });
        return;
      }

      const verseNum = parseInt(verseEl.dataset.verseNumber ?? "", 10);
      if (isNaN(verseNum)) return;
      const verseData = data.chapter.content.find(
        (e): e is ChapterVerse =>
          !!e &&
          typeof e === "object" &&
          (e as { type?: unknown }).type === "verse" &&
          (e as ChapterVerse).number === verseNum
      );
      if (!verseData) return;
      const verse: BibleSelectedVerse = {
        bookId: data.book.id,
        chapterNumber: data.chapter.number,
        verse: verseData,
        translationId: data.translation.id,
      };
      // Anchor the verse toolbar at the top-centre of the focused verse span,
      // the same way a mouse click passes event.clientX / clientY.
      const rect = verseEl.getBoundingClientRect();
      const wasSelected = selectedVerses.value.some(
        (v) =>
          v.verse.number === verseNum &&
          v.bookId === data.book.id &&
          v.chapterNumber === data.chapter.number
      );
      if (selectedVerseEl) selectedVerseEl.value = verseEl;
      selectVerse(verse, rect.left + rect.width / 2, rect.top);
      if (!wasSelected) {
        onHostVerseClick(verse);
      }
      // Move focus into the verse toolbar once it renders on the next frame.
      requestAnimationFrame(() => {
        document
          .querySelector<HTMLElement>(
            ".sb-verse-toolbar button:not([disabled])"
          )
          ?.focus();
      });
      return;
    }

    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      const content = contentRef.current;
      if (!content) return;
      // Plain arrows step through everything in the section (verse, then its
      // note icon and footnotes, then the next verse). Shift+arrow builds a
      // selection, so it only ever moves between verses.
      const stops = event.shiftKey
        ? Array.from(
            content.querySelectorAll<HTMLElement>(
              ".sb-verse[data-verse-number]"
            )
          )
        : chapterArrowItems(content);
      const currentIdx = stops.indexOf(verseEl);
      const nextIdx =
        event.key === "ArrowDown" ? currentIdx + 1 : currentIdx - 1;
      if (nextIdx < 0 || nextIdx >= stops.length) return;

      const nextEl = stops[nextIdx]!;
      nextEl.focus();
      if (!nextEl.matches(".sb-verse[data-verse-number]")) {
        if (stagedVerseNums.size > 0) setStagedVerseNums(new Set());
        if (shiftAnchorVerseNum !== null) setShiftAnchorVerseNum(null);
        return;
      }

      if (event.shiftKey) {
        // Staged verses: highlighted but not yet in selectedVerses — toolbar
        // stays hidden until Enter confirms. Recompute as the full range from
        // anchor → destination so reversing direction shrinks the selection.
        const currentNum = parseInt(verseEl.dataset.verseNumber ?? "", 10);
        const nextNum = parseInt(nextEl.dataset.verseNumber ?? "", 10);
        if (!isNaN(currentNum) && !isNaN(nextNum)) {
          // Set anchor on the first Shift+Arrow of a new gesture.
          const anchor = shiftAnchorVerseNum ?? currentNum;
          if (shiftAnchorVerseNum === null) setShiftAnchorVerseNum(currentNum);

          // Collect all verse numbers between anchor and destination in DOM order.
          const allVerseNums = Array.from(
            content.querySelectorAll<HTMLElement>(
              ".sb-verse[data-verse-number]"
            )
          )
            .map((el) => parseInt(el.dataset.verseNumber ?? "", 10))
            .filter((n) => !isNaN(n));
          const anchorIdx = allVerseNums.indexOf(anchor);
          const destIdx = allVerseNums.indexOf(nextNum);
          if (anchorIdx !== -1 && destIdx !== -1) {
            const lo = Math.min(anchorIdx, destIdx);
            const hi = Math.max(anchorIdx, destIdx);
            setStagedVerseNums(new Set(allVerseNums.slice(lo, hi + 1)));
          }
        }
      } else {
        // Plain arrow clears any staged selection.
        if (stagedVerseNums.size > 0) setStagedVerseNums(new Set());
        if (shiftAnchorVerseNum !== null) setShiftAnchorVerseNum(null);
      }
    }
  };

  // Clear the staged Shift+Arrow selection whenever focus leaves the chapter
  // (Tab away, mouse click outside) so a stale highlight can't unexpectedly
  // commit on a later Enter.
  const handleChapterFocusOut = (event: FocusEvent) => {
    const relatedTarget = event.relatedTarget as HTMLElement | null;
    if (!contentRef.current?.contains(relatedTarget)) {
      setStagedVerseNums(new Set());
      setShiftAnchorVerseNum(null);
    }
  };

  // A mouse click on the chapter also clears staged state so a pointer-driven
  // selection doesn't inherit an unconfirmed keyboard range.
  const handleChapterClick = () => {
    if (stagedVerseNums.size > 0) {
      setStagedVerseNums(new Set());
      setShiftAnchorVerseNum(null);
    }
  };

  // Keep rovingVerseNumber in sync whenever a verse gains focus (from arrow
  // key navigation, a mouse click that also focuses, or assistive tech).
  const handleChapterFocusIn = (event: FocusEvent) => {
    const verseEl = verseElementFor(
      event.target as HTMLElement | null,
      contentRef.current
    );
    if (!verseEl) return;
    const verseNum = parseInt(verseEl.dataset.verseNumber ?? "", 10);
    if (!isNaN(verseNum)) {
      setRovingVerseNumber(verseNum);
    }
  };

  const [ribbons, setRibbons] = useState<Ribbon[]>([]);
  // What's on screen (including ribbons fading out) so the reconcile can diff.
  const renderedRef = useRef<Ribbon[]>([]);
  // Fade-out removal timers, keyed by ribbon key.
  const exitTimers = useRef<Map<string, number>>(new Map());
  // Verses highlighted (any color) last measure; distinguishes new from reshaped.
  const prevCoverageRef = useRef<Set<number>>(new Set());
  // Identity of the chapter last measured. This component is reused across
  // navigation, so on a change we reset the bookkeeping above — otherwise the
  // previous chapter's ribbons would fade out at stale positions or be matched
  // against this chapter's.
  const chapterIdRef = useRef("");
  const signatureRef = useRef("");

  // Drop a ribbon after its fade-out.
  const removeRibbon = (key: string) => {
    exitTimers.current.delete(key);
    renderedRef.current = renderedRef.current.filter((r) => r.key !== key);
    setRibbons(renderedRef.current);
  };

  // Measure the highlighted runs' live text geometry and turn each into a
  // rounded ribbon path drawn behind the text by the SVG layer. Runs after
  // every render (highlights/chapter/settings changes re-render this component)
  // and on reflow via the ResizeObserver below. The signature guard keeps the
  // measure -> setState -> re-render cycle from looping.
  const measureRibbons = () => {
    const content = contentRef.current;
    if (!content) return;

    // This component is reused as the reader navigates. When the chapter changes,
    // drop the previous chapter's ribbon bookkeeping so its ribbons don't fade
    // out at stale positions or get matched against this chapter's runs.
    const chapter = chapterData.value;
    const chapterId = chapter
      ? `${chapter.translation.id}:${chapter.book.id}:${chapter.chapter.number}`
      : "";
    if (chapterId !== chapterIdRef.current) {
      chapterIdRef.current = chapterId;
      renderedRef.current = [];
      prevCoverageRef.current = new Set();
      signatureRef.current = "";
      exitTimers.current.forEach((id) => clearTimeout(id));
      exitTimers.current.clear();
    }

    const box = content.getBoundingClientRect();
    const style = getComputedStyle(content);
    const fontSize = parseFloat(style.fontSize) || 16;
    const radius = RIBBON_RADIUS_EM * fontSize;
    const padX = RIBBON_PAD_X_EM * fontSize;
    // Line pitch (slot height) so a run's outer edges fill their line slots and
    // adjacent ribbons meet with no leading gap. Only used for single-line runs;
    // multi-line runs derive the pitch from their measured lines. Guard against a
    // non-px / "normal" computed line-height by falling back to ~1.5em.
    const computedPitch = parseFloat(style.lineHeight);
    const linePitch = computedPitch > fontSize ? computedPitch : fontSize * 1.5;
    const rtl = style.direction === "rtl";

    // Phase 1: measure every highlighted run's per-line geometry. `leadPad` /
    // `trailPad` default to padX and may be dropped to 0 below where the run's
    // edge sits alongside another verse's text on the same line.
    const runs = Array.from(
      content.querySelectorAll<HTMLElement>("[data-highlight-fill]")
    )
      .map((el, index) => ({
        el,
        key: el.getAttribute("data-highlight-key") || `i${index}`,
        fill: el.getAttribute("data-highlight-fill") ?? "",
        broadcast: el.getAttribute("data-highlight-broadcast") === "true",
        lines: collectLineRects(el, box.left, box.top),
        leadPad: padX,
        trailPad: padX,
      }))
      .filter((run) => run.fill !== "" && run.lines.length > 0);

    // Phase 2: where a run begins or ends mid-line — with another verse's text
    // right beside it on the same visual line — its horizontal pad would reach
    // over into that text. This happens whenever a highlighted verse starts (or
    // ends) partway along a line, whether the neighbour is a plain unhighlighted
    // verse ("...had your fill. ²⁷Do not work...") or a differently-colored
    // highlight abutting on the same line. Drop the pad on just that facing edge
    // so the ribbon stops at its own glyphs and leaves the verse-number margin as
    // a clean gutter. Every edge that faces a line break or the page margin keeps
    // its pad. `adjacentInlineRect` reports the neighbouring text on each side;
    // lead/trail map to the correct physical edge for RTL inside buildRibbonPath.
    const sharesLine = (r: RibbonRect, line: RibbonRect) =>
      r.top < line.bottom - 2 && r.bottom > line.top + 2;
    for (const run of runs) {
      const first = run.lines[0]!;
      const last = run.lines[run.lines.length - 1]!;
      const before = adjacentInlineRect(run.el, "before", box.left, box.top);
      const after = adjacentInlineRect(run.el, "after", box.left, box.top);
      if (before && sharesLine(before, first)) run.leadPad = 0;
      if (after && sharesLine(after, last)) run.trailPad = 0;
    }

    const next: Array<{
      key: string;
      d: string;
      fill: string;
      broadcast: boolean;
      first: number;
      last: number;
    }> = [];
    for (const run of runs) {
      const d = buildRibbonPath(run.lines, radius, padX, linePitch, {
        leadPad: run.leadPad,
        trailPad: run.trailPad,
        rtl,
      });
      if (!d) continue;
      // Split the "5-8" range back to numbers for the coverage checks below, and
      // prefix the chapter so keys never collide across chapters.
      const dash = run.key.indexOf("-");
      const first = dash >= 0 ? Number(run.key.slice(0, dash)) : NaN;
      const last = dash >= 0 ? Number(run.key.slice(dash + 1)) : NaN;
      next.push({
        key: `${chapterId}:${run.key}`,
        d,
        fill: run.fill,
        broadcast: run.broadcast,
        first,
        last,
      });
    }

    const signature = JSON.stringify(next);
    if (signature === signatureRef.current) return;
    signatureRef.current = signature;

    // Reconcile with what's on screen. A run fades in only if none of its verses
    // were highlighted before, and fades out only if none are highlighted now;
    // otherwise it just reshaped (edit/reflow) -> snap.
    const liveCoverage = new Set<number>();
    for (const r of next) {
      for (let v = r.first; v <= r.last; v++) liveCoverage.add(v);
    }
    const prevCoverage = prevCoverageRef.current;
    const prevLiveKeys = new Set(
      renderedRef.current.filter((p) => !p.exiting).map((p) => p.key)
    );
    const liveKeys = new Set(next.map((r) => r.key));

    const result: Ribbon[] = next.map((r) => {
      const timer = exitTimers.current.get(r.key);
      if (timer !== undefined) {
        // Re-highlighted mid-fade — cancel its removal.
        clearTimeout(timer);
        exitTimers.current.delete(r.key);
      }
      // New key + no verse highlighted before = genuinely new -> fade in; a
      // reused key or already-highlighted verses (reshape) snaps.
      let enter = !prevLiveKeys.has(r.key);
      if (enter) {
        for (let v = r.first; v <= r.last; v++) {
          if (prevCoverage.has(v)) {
            enter = false;
            break;
          }
        }
      }
      return {
        key: r.key,
        d: r.d,
        fill: r.fill,
        broadcast: r.broadcast,
        first: r.first,
        last: r.last,
        enter,
        exiting: false,
      };
    });

    for (const prev of renderedRef.current) {
      if (liveKeys.has(prev.key)) continue;
      if (prev.exiting) {
        // Already fading out — keep it until its timer fires.
        if (exitTimers.current.has(prev.key)) result.push(prev);
        continue;
      }
      // Verses still highlighted elsewhere = reshaped/merged -> drop now, no
      // fade; otherwise it's a real removal -> fade out.
      let stillCovered = false;
      for (let v = prev.first; v <= prev.last; v++) {
        if (liveCoverage.has(v)) {
          stillCovered = true;
          break;
        }
      }
      if (stillCovered) continue;
      result.push({ ...prev, enter: false, exiting: true });
      const key = prev.key;
      exitTimers.current.set(
        key,
        window.setTimeout(() => removeRibbon(key), RIBBON_FADE_MS + 50)
      );
    }

    renderedRef.current = result;
    prevCoverageRef.current = liveCoverage;
    setRibbons(result);
  };

  const chapterKey = currentChapter
    ? `${currentChapter.translation.id}:${currentChapter.book.id}:${currentChapter.chapter.number}`
    : "";

  // What this reader can see, reported as it scrolls. An IntersectionObserver
  // finds the verses near the screen, so a scroll never measures the whole
  // chapter. Of those, only the ones clear of the header floating over the
  // top and the toolbar over the bottom count: a verse hidden under either
  // isn't being read, and someone following this reader is sent to the first
  // verse reported here. That edge moves without crossing the viewport's, so
  // a scroll re-checks just the near-screen verses, once a frame.
  // Re-armed per chapter, because the verse elements are replaced wholesale.
  //
  // Which verses are on screen is tracked per element rather than per verse
  // number, and the observed set is re-synced after every render (through
  // `syncVersesRef`, called from the layout effect below). Highlighting a
  // verse re-parents its span into a run wrapper, so Preact swaps the element
  // out: the detached one reports that it left the screen while its
  // replacement is not observed at all. Keyed by number that dropped every
  // highlighted verse from the range, so a reader looking at verses 1-19 with
  // 1-10 highlighted told its peers it was on 11-19.
  const syncVersesRef = useRef<() => void>(() => {});
  useEffect(() => {
    const content = contentRef.current;
    if (
      !content ||
      !onVisibleVersesChange ||
      typeof IntersectionObserver === "undefined"
    ) {
      return;
    }

    const visible = new Map<Element, number>();
    const observed = new Set<Element>();
    const scroller = findScrollContainer(content);
    const report = () => {
      const bounds = measureVisibleReaderBounds(content, scroller, {
        toToolbar: true,
      });
      const range = (uncovered: boolean) => {
        let first = Infinity;
        let last = -Infinity;
        for (const [el, verseNumber] of visible) {
          if (uncovered) {
            const rect = el.getBoundingClientRect();
            if (rect.bottom <= bounds.top || rect.top >= bounds.bottom) {
              continue;
            }
          }
          if (verseNumber < first) first = verseNumber;
          if (verseNumber > last) last = verseNumber;
        }
        return first === Infinity ? null : { first, last };
      };
      // Header and toolbar covering every verse still on screen (a very short
      // window) would otherwise read as nothing in view at all.
      onVisibleVersesChange(range(true) ?? range(false));
    };
    let reportFrame = 0;
    const onScroll = () => {
      if (reportFrame) return;
      reportFrame = requestAnimationFrame(() => {
        reportFrame = 0;
        report();
      });
    };
    const scrollTarget: HTMLElement | Window = scroller ?? window;
    scrollTarget.addEventListener("scroll", onScroll, { passive: true });

    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const el = entry.target as HTMLElement;
        const verseNumber = Number(el.dataset.verseNumber ?? NaN);
        if (
          entry.isIntersecting &&
          el.isConnected &&
          Number.isFinite(verseNumber)
        ) {
          visible.set(el, verseNumber);
        } else {
          visible.delete(el);
        }
      }
      report();
    });

    const sync = () => {
      let dropped = false;
      for (const el of observed) {
        if (el.isConnected) continue;
        observer.unobserve(el);
        observed.delete(el);
        dropped = visible.delete(el) || dropped;
      }
      for (const el of content.querySelectorAll<HTMLElement>(
        ".sb-verse[data-verse-number]"
      )) {
        if (observed.has(el)) continue;
        observed.add(el);
        observer.observe(el);
      }
      // Every newly observed element gets an entry from the observer, which
      // reports on their behalf. A verse that only went away does not.
      if (dropped) report();
    };
    syncVersesRef.current = sync;
    sync();

    return () => {
      syncVersesRef.current = () => {};
      observer.disconnect();
      scrollTarget.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(reportFrame);
      onVisibleVersesChange(null);
    };
  }, [chapterKey, onVisibleVersesChange]);

  const [presenceMarkers, setPresenceMarkers] = useState<PresenceMarker[]>([]);
  // Signature of the last markers written to state, so the measure -> setState
  // -> re-render -> measure cycle settles instead of looping.
  const presenceSignatureRef = useRef("");

  // A participant's bar spans from the top of the first verse they can see to
  // the bottom of the last, measured from the live line boxes so it follows
  // the text however it wraps.
  const measurePresence = () => {
    const content = contentRef.current;
    if (!content) return;

    const next: PresenceMarker[] = [];
    if (presence && presence.length > 0) {
      const box = content.getBoundingClientRect();
      for (const participant of presence) {
        const firstEl = content.querySelector<HTMLElement>(
          `.sb-verse[data-verse-number="${participant.firstVerse}"]`
        );
        const lastEl = content.querySelector<HTMLElement>(
          `.sb-verse[data-verse-number="${participant.lastVerse}"]`
        );
        const firstRects = firstEl?.getClientRects();
        const lastRects = lastEl?.getClientRects();
        const firstRect = firstRects?.[0];
        const lastRect = lastRects?.[lastRects.length - 1];
        if (!firstRect || !lastRect) continue;
        const top = firstRect.top - box.top;
        const bottom = lastRect.bottom - box.top;
        if (bottom <= top) continue;
        next.push({
          connectionId: participant.connectionId,
          displayName: participant.displayName,
          imageUrl: participant.imageUrl,
          visual: participant.visual,
          top,
          height: bottom - top,
          lane: 0,
        });
      }
    }

    assignPresenceLanes(next);
    const signature = presenceSignature(next);
    if (signature === presenceSignatureRef.current) return;
    presenceSignatureRef.current = signature;
    setPresenceMarkers(next);
  };

  // verse number -> full ChapterVerse, so a gutter marker can select its verse
  // the same way tapping the verse itself does.
  const verseByNumber = new Map<number, ChapterVerse>();
  for (const entry of currentChapter?.chapter.content ?? []) {
    if (
      entry &&
      typeof entry === "object" &&
      entry.type === "verse" &&
      typeof entry.number === "number"
    ) {
      verseByNumber.set(entry.number, entry as ChapterVerse);
    }
  }

  // The first verse of each note that's on screen, deduplicated: two notes on
  // the same verse get one marker, and a note spanning 3-6 marks verse 3 only.
  // A compare step's passage can start partway through a note, which then marks
  // the passage's first verse of it.
  const noteVerseNumbers = Array.from(
    new Set(
      chapterAnnotations
        .map((annotation) => {
          const verses = annotationVerseNumbers(annotation).filter(
            (verseNumber) => verseByNumber.has(verseNumber)
          );
          return verses.length > 0 ? Math.min(...verses) : null;
        })
        .filter((verseNumber): verseNumber is number => verseNumber !== null)
    )
  ).sort((a, b) => a - b);

  const [noteMarkers, setNoteMarkers] = useState<NoteMarker[]>([]);
  // Signature of the last markers written to state, so the measure -> setState
  // -> re-render -> measure cycle settles instead of looping.
  const noteMarkerSignatureRef = useRef("");

  // Where each note marker sits vertically. Markers live in a gutter beside
  // the text rather than in the flow, so their position has to be measured:
  // it comes from the verse's *first* visual line box, which is the line
  // carrying the verse number.
  const measureNoteMarkers = () => {
    const content = contentRef.current;
    if (!content) return;

    const lines: Parameters<typeof placeNoteMarkers>[0] = [];
    const box = content.getBoundingClientRect();
    for (const verseNumber of noteVerseNumbers) {
      const verseEl = content.querySelector<HTMLElement>(
        `.sb-verse[data-verse-number="${verseNumber}"]`
      );
      if (!verseEl) continue;
      // A verse containing poetry is block-level (so is each of its lines),
      // which makes its own client rect the whole multi-line column —
      // centring on that drops the marker halfway down the verse.
      // `collectLineRects` walks past the block lines and reports one rect
      // per *visual* line, so [0] is the line carrying the verse number
      // whether the verse is prose or poetry.
      const line = collectLineRects(verseEl, box.left, box.top)[0];
      if (!line) continue;
      lines.push({ verseNumber, top: line.top, bottom: line.bottom });
    }
    const rem =
      parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const next = placeNoteMarkers(lines, NOTE_ICON_REM * rem);

    const signature = next
      .map(
        (m) => `${m.verseNumber}:${Math.round(m.top)}:${Math.round(m.height)}`
      )
      .join("|");
    if (signature === noteMarkerSignatureRef.current) return;
    noteMarkerSignatureRef.current = signature;
    setNoteMarkers(next);
  };

  // The measurements re-run after every render, and the ResizeObserver below
  // reaches them through this ref instead of closing over them. Registered
  // once at mount, that callback kept the very first render's `presence` —
  // the empty list a reader has before any peer position arrives — so every
  // reflow measured "nobody here", wiped the markers, and closed the gutter,
  // which moved the text out from under the highlight ribbons that had just
  // been measured against it.
  const remeasureRef = useRef<() => void>(() => {});

  useLayoutEffect(() => {
    remeasureRef.current = () => {
      measureRibbons();
      measurePresence();
      measureNoteMarkers();
    };
    measureRibbons();
    measurePresence();
    measureNoteMarkers();
    syncVersesRef.current();
  });

  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!content || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => remeasureRef.current());
    observer.observe(content);
    return () => observer.disconnect();
  }, []);

  // Clear pending fade-out timers on unmount.
  useLayoutEffect(() => {
    const timers = exitTimers.current;
    return () => {
      timers.forEach((id) => clearTimeout(id));
      timers.clear();
    };
  }, []);

  if (chapterData.value === null) {
    if (!initialChapterLoadSettled.value) {
      throw chapterDataPromise;
    }
    // The load finished and produced nothing. Rendering the error branch above
    // is the caller's job; throwing the (now-resolved) promise again would just
    // suspend and resume forever.
    return null;
  }

  const containerClasses = decorations.value
    .filter(
      (d) =>
        d.containerClassName &&
        d.bookId === chapterData.value?.book.id &&
        d.chapterNumber === chapterData.value?.chapter.number
    )
    .map((d) => d.containerClassName)
    .join(" ");

  return (
    <div
      ref={contentRef}
      className={`sb-chapter-content${
        props.isStale ? " sb-chapter-content-stale" : ""
      }${presence !== undefined ? " sb-chapter-content-presence" : ""}${
        // On every mobile chapter, notes or not: the gutter's indent narrows
        // the text, so opening it only where there are notes would reflow the
        // page on flipping between an annotated chapter and a bare one.
        isMobile
          ? " sb-chapter-content-note-gutter"
          : " sb-chapter-content-note-margin"
      } ${containerClasses}`}
      onPointerDown={() => {
        justConvertedSelectionRef.current = false;
      }}
      onPointerUp={selectVersesFromTextSelection}
      onClick={handleChapterClick}
      onKeyDown={handleChapterKeyDown}
      onFocusIn={handleChapterFocusIn}
      onFocusOut={handleChapterFocusOut}
    >
      <svg className="sb-highlight-layer" aria-hidden="true">
        {ribbons.map((ribbon) => (
          <path
            key={ribbon.key}
            className={[
              "sb-highlight-ribbon",
              ribbon.enter ? "sb-highlight-ribbon-enter" : "",
              ribbon.broadcast ? "sb-highlight-ribbon-broadcast" : "",
            ]
              .filter(Boolean)
              .join(" ")}
            d={ribbon.d}
            style={{
              fill: ribbon.fill,
              // Same colour on the stroke; the class decides how much of the
              // fill shows through.
              stroke: ribbon.broadcast ? ribbon.fill : undefined,
              opacity: ribbon.exiting ? 0 : undefined,
            }}
          />
        ))}
      </svg>
      {presence !== undefined && (
        <PresenceGutter
          markers={presenceMarkers}
          chapterKey={chapterKey}
          contentRef={contentRef}
        />
      )}
      {!hideHighlights && (
        <OffscreenHighlightCueLayer
          contentRef={contentRef}
          marks={collectHighlightCueMarks({
            decorations: decorations.value,
            translationId: chapterData.value.translation.id,
            bookId: chapterData.value.book.id,
            chapterNumber: chapterData.value.chapter.number,
            isOwnDecoration: highlightAuthors?.isOwn,
            decorationAuthor: highlightAuthors?.of,
          })}
        />
      )}
      {renderChapterContent(
        chapterData.value,
        (verse, event) => {
          // Swallow the click that trails a drag-to-select gesture so it
          // doesn't toggle the just-selected verse back off.
          if (justConvertedSelectionRef.current) {
            justConvertedSelectionRef.current = false;
            return;
          }
          const wasSelected = selectedVerses.value.some(
            (selectedVerse) =>
              selectedVerse.bookId === verse.bookId &&
              selectedVerse.chapterNumber === verse.chapterNumber &&
              selectedVerse.verse === verse.verse
          );
          selectVerse(verse, event.clientX, event.clientY);
          // only trigger the flare when the verse is newly selected,
          // not when clicking an already selected verse to unselect it.
          if (!wasSelected) {
            onHostVerseClick(verse);
          }
        },
        selectedVerses.value,
        (noteId) => selectFootnote(noteId),
        hideSavedHighlights ? [] : highlights.value.highlights,
        decorations.value,
        chapterAnnotations,
        scriptureElements,
        onAnnotationVerseClick,
        sharedSession,
        verseSelectionEffects,
        prefersReducedMotionValue,
        hideHighlights,
        rovingVerseNumber,
        stagedVerseNums
      )}
      {/* After the text, so a screen reader gets to the scripture first and Tab
          goes on from a marker to whatever follows the chapter. */}
      <div className="sb-note-gutter" aria-hidden={noteMarkers.length === 0}>
        {noteMarkers.map((marker) => (
          <button
            key={marker.verseNumber}
            type="button"
            className="sb-note-gutter-marker"
            data-note-verse={marker.verseNumber}
            style={{ top: `${marker.top}px`, height: `${marker.height}px` }}
            // Part of the verses' single Tab stop; the arrow keys reach the
            // note, here or on its verse number.
            tabIndex={-1}
            aria-label={t("notes-for-verse", {
              verse: marker.verseNumber,
              defaultValue: "Notes for verse {{verse}}",
            })}
            onClick={(event: MouseEvent) => {
              const value = verseByNumber.get(marker.verseNumber);
              if (!value || !chapterData.value) return;
              onAnnotationVerseClick(
                {
                  bookId: chapterData.value.book.id,
                  chapterNumber: chapterData.value.chapter.number,
                  verse: value,
                  translationId: chapterData.value.translation.id,
                },
                marker.verseNumber,
                event
              );
            }}
          >
            <span className="material-symbols-outlined">sticky_note_2</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * A translation's metadata, from the reader's own book list when that's the
 * one asked for, otherwise from the first catalog that has it. The book list
 * alone isn't enough: it's missing when a translation never opened fails
 * offline, and it belongs to the translation on screen, not one a failed
 * switch was headed for.
 */
function resolveTranslation(
  translationId: string,
  fromBookList: Translation | null,
  ...catalogs: Array<readonly Translation[] | null | undefined>
): Translation | null {
  if (fromBookList?.id === translationId) {
    return fromBookList;
  }
  for (const catalog of catalogs) {
    const entry = catalog?.find((candidate) => candidate.id === translationId);
    if (entry) {
      return entry;
    }
  }
  return null;
}

// Respect the user's explicit preference; otherwise, follow the OS setting.
function shouldShowVerseSelectionEffects(
  preference: VerseSelectionEffects,
  prefersReducedMotionValue: boolean | undefined
): boolean {
  if (preference === "enabled") return true;
  if (preference === "disabled") return false;

  return !prefersReducedMotionValue;
}
// Cache the OS reduced-motion preference instead of querying matchMedia
// repeatedly for every verse and decoration.
const reducedMotionQuery =
  typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-reduced-motion: reduce)")
    : null;
// Keep the preference reactive so changes to the OS setting can update the UI.
const prefersReducedMotion = signal(reducedMotionQuery?.matches ?? false);
reducedMotionQuery?.addEventListener("change", (event) => {
  prefersReducedMotion.value = event.matches;
});

export function BibleReader(props: BibleReaderProps) {
  const {
    currentSlot,
    readingState,
    selectorState,
    state,
    mobileChrome,
    sharedSession,
  } = props;
  const {
    translationId,
    translation,
    bookId,
    chapterNumber,
    availableTranslations,
    translationBooks,
    chapterData,
    selectedVerses,
    highlights,
    decorations,
    loading,
    isChapterContentStale,
    error,
    failedTranslationId,
    selectVerse,
    selectedFootnote,
    selectFootnote,
  } = readingState;
  const readerRootRef = useRef<HTMLDivElement>(null);
  /**
   * Set while the phone footnote sheet slides out, noting the passage whose
   * footnote marker was last tapped meanwhile. The selected note alone can't
   * say: tapping the same marker again selects the same note and changes
   * nothing.
   */
  const footnoteSheetSlide = useRef<{
    tappedIn: BibleReadingState | null;
  } | null>(null);
  // Forgets the slide if the sheet goes away mid-slide (the chapter changes,
  // footnotes are turned off), since its `onClose` then never runs. Stable,
  // so the sheet doesn't detach and reattach it on every render.
  const setFootnoteSheetEl = useCallback((el: HTMLDivElement | null) => {
    if (!el) footnoteSheetSlide.current = null;
  }, []);
  const selectFootnoteFromMarker = (
    reading: BibleReadingState,
    noteId: number | null
  ) => {
    if (footnoteSheetSlide.current)
      footnoteSheetSlide.current.tappedIn = reading;
    reading.selectFootnote(noteId);
  };
  // Needed above for presence / highlight author labels; hooks must run before
  // any early return, so this stays with the other hooks at the top.
  const { t, language, isRtl } = useI18n();

  if (import.meta.env.SSR && !readingState.initialChapterLoadSettled.value) {
    throw readingState.chapterDataPromise;
  }

  const currentBook = computed(
    () =>
      translationBooks.value?.books.find((book) => book.id === bookId.value) ??
      null
  );
  // The requested book wasn't found in this translation's book list — a
  // genuinely unrecognized book/name, or one absent from this specific
  // translation. `loadInitialData` deliberately stops rather than silently
  // substituting a different book's content once loading settles.
  const bookNotFound = computed(
    () =>
      !loading.value &&
      !error.value &&
      translationBooks.value !== null &&
      bookId.value !== null &&
      currentBook.value === null
  );
  // Display name for the header/title: the catalog entry's name, falling
  // back to the loaded chapter's own book record while the catalog is still
  // in flight. The book catalog and the chapter content load independently
  // (see `loadInitialData`'s comment on the raw position signals firing the
  // content effect before the catalog-backed check completes), so — same as
  // `SeedBibleStateManager`'s `resolveCurrentBook` for the document title —
  // `currentBook` can still be null here even after SSR has suspended on
  // (and resolved) `chapterDataPromise`. Without this, the header would show
  // the raw book id ("GEN") instead of its name whenever that race lands the
  // chapter first.
  const currentBookName = computed(
    () => currentBook.value?.name ?? chapterData.value?.book.name ?? null
  );
  const translationLicenseNotice = computed(
    () => translation.value?.licenseNotice?.trim() ?? ""
  );
  const translationWebsite = computed(
    () => translation.value?.website.trim() ?? ""
  );
  const prefersReducedMotionValue = prefersReducedMotion.value || undefined;

  const isMinimalEmbed = state?.app.isMinimalEmbed?.value ?? false;
  // A showcase page's frame is an embed too, but it's there to show the
  // ministry their library: its featured content, and the videos it plays.
  const showsLibrary =
    !isMinimalEmbed || (state?.app.isShowcaseEmbed?.value ?? false);
  const mobileHeaderHidden = !isMinimalEmbed && !!mobileChrome?.isScrolled;
  const embedCustomization = state?.customizations?.activeCustomization.value;
  const embedLogoUrl = state?.customizations?.activeLogoUrl.value;
  const embedBrand =
    embedCustomization && embedLogoUrl
      ? { customization: embedCustomization, logoUrl: embedLogoUrl }
      : null;
  const isCompactReader =
    state?.app.isCompactReader?.value ?? state?.app.isMobile.value ?? false;
  // Without app state there's no server render to hydrate onto.
  const hideSavedHighlights = !(state?.app.hydrated?.value ?? true);

  // Where the other people in this session are (#1692). Only participants
  // reading the same chapter can be placed against verses on this page, and
  // this reader is never its own marker. Outside a session no gutter is drawn
  // at all (the list is withheld from ChapterContent below).
  //
  // Built in the render body rather than in a `useComputed`: the session
  // arrives as a prop, and a memoised computed that returns early on a null one
  // subscribes to no signal at all, which leaves it permanently un-dirtied. A
  // reader that first rendered outside a session and was then handed one (a
  // session tab replacing a plain tab in the same slot reuses the component)
  // would keep answering "nobody" for the rest of its life. Reading the signals
  // here subscribes this component to them directly, which survives that prop
  // change.
  /** The other participants `rangeOf` places, each with that range. */
  const participantsWhere = (
    rangeOf: (
      position: ParticipantReadingPosition
    ) => { first: number; last: number } | null
  ): ParticipantPresence[] => {
    const found: ParticipantPresence[] = [];
    if (!sharedSession) return found;
    const positions = sharedSession.participantPositions.value;
    const sessionOptions = sharedSession.options.value;
    const connectedUsers = sharedSession.connectedUsers.value;
    const viewingAreas = resolveViewingAreaVisibility(
      sessionOptions.viewingAreaVisibility,
      countSessionPeople(connectedUsers),
      state?.settings?.settings.value.viewingAreaIndicators,
      connectedUsers.some((user) => isConnectedUserHost(sessionOptions, user))
    );
    for (const user of connectedUsers) {
      if (user.isSelf) continue;
      if (
        viewingAreas === "hosts-only" &&
        !isConnectedUserHost(sessionOptions, user)
      ) {
        continue;
      }
      const position = positions.get(user.connectionId);
      const range = position ? rangeOf(position) : null;
      if (!range) continue;
      found.push({
        connectionId: user.connectionId,
        displayName: getUserDisplayName(user, t),
        imageUrl: user.profile?.pictureUrl ?? null,
        visual: user.visual,
        firstVerse: range.first,
        lastVerse: range.last,
      });
    }
    return found;
  };
  const presenceBookId = bookId.value;
  const presenceChapterNumber = chapterNumber.value;
  const presence: ParticipantPresence[] =
    presenceBookId && presenceChapterNumber > 0
      ? participantsWhere((position) =>
          position.bookId === presenceBookId &&
          position.chapterNumber === presenceChapterNumber &&
          position.firstVerse !== undefined &&
          position.lastVerse !== undefined
            ? { first: position.firstVerse, last: position.lastVerse }
            : null
        )
      : [];
  /**
   * The other participants looking at `area` (see `visibleAreas`), or
   * undefined outside a session, where no gutter is drawn.
   */
  const areaPresence = (area: string): ParticipantPresence[] | undefined =>
    sharedSession
      ? participantsWhere((position) => position.areas?.[area] ?? null)
      : undefined;

  // Stable identity so the observer in ChapterContent isn't torn down and
  // rebuilt on every render of the reader.
  const reportVisibleVerses = useCallback(
    (range: VisibleVerseRange | null) => {
      const current = readingState.visibleVerseRange.peek();
      if (current?.first === range?.first && current?.last === range?.last) {
        return;
      }
      readingState.visibleVerseRange.value = range;
    },
    [readingState]
  );

  // One reporter per area, kept for the reading state's life, so the
  // observers that call them aren't torn down on every render.
  const areaReportersRef = useRef<{
    readingState: BibleReadingState;
    byArea: Map<string, (range: VisibleVerseRange | null) => void>;
  } | null>(null);
  const reportVisibleArea = (area: string) => {
    if (areaReportersRef.current?.readingState !== readingState) {
      areaReportersRef.current = { readingState, byArea: new Map() };
    }
    const { byArea } = areaReportersRef.current;
    let reporter = byArea.get(area);
    if (!reporter) {
      reporter = (range) => {
        const current = readingState.visibleAreas.peek();
        const existing = current.get(area);
        if (
          existing?.first === range?.first &&
          existing?.last === range?.last
        ) {
          return;
        }
        const next = new Map(current);
        if (range) {
          next.set(area, range);
        } else {
          next.delete(area);
        }
        readingState.visibleAreas.value = next;
      };
      byArea.set(area, reporter);
    }
    return reporter;
  };
  /** Wraps a playing step's content in the presence gutter for `area`. */
  const withAreaPresence = (area: string) => (content: ComponentChild) => (
    <PresenceArea
      areaKey={area}
      presence={areaPresence(area)}
      onVisibleChange={reportVisibleArea(area)}
    >
      {content}
    </PresenceArea>
  );

  // Clicking an annotated verse number jumps straight to its note: on
  // mobile, it also selects the verse (like clicking its text does) and
  // expands/scrolls to the note in the mobile verse toolbar. On desktop,
  // where that toolbar isn't used, it leaves the verse selection alone and
  // just forces the compact discover panel beside the scripture text and
  // scrolls/highlights the note there.
  /**
   * A tap on a verse's note marker in `target`: the tab's own passage, or in
   * a compare step the one shown beside it.
   */
  const annotationVerseClickIn =
    (target: BibleReadingState) =>
    (verse: BibleSelectedVerse, verseNumber: number, event: MouseEvent) => {
      // The <sup> sits inside the verse's own clickable <span>; stop the tap
      // here so selectVerse (a toggle) doesn't run twice and immediately undo
      // itself.
      event.stopPropagation();
      if (!state) {
        return;
      }
      if (currentSlot.tab) {
        state.tabs.focusReadingState(currentSlot.tab, target);
      }

      if (isCompactReader) {
        target.selectVerse(verse, event.clientX, event.clientY);
        if (target === readingState) {
          handleHostVerseClick(verse);
        }
        target.pendingAnnotationScrollVerse.value = verseNumber;
        return;
      }

      showVerseNotes(verse, verseNumber);
    };

  /** Opens Discover's notes at `verse`, which is in the passage in focus. */
  const showVerseNotes = (verse: BibleSelectedVerse, verseNumber: number) => {
    if (!state) {
      return;
    }

    if (state.settings.settings.value.discoveredContent.showContent) {
      // Inline panel: no view change, so no note is at risk.
      readingState.discoverContentPanelInline.value = true;
      state.discover.scrollToAnnotation.value = {
        bookId: verse.bookId,
        chapterNumber: verse.chapterNumber,
        verseNumber,
      };
      return;
    }

    // Switching Discover to the notes list unmounts the annotation editor.
    // Ask before discarding typed text; once clear, open/scroll as usual.
    state.annotations.runAfterLeavingAnnotationEditor(() => {
      state.discover.view.value = "discover";
      // AnnotationsSection's shared effect reacts to this target —
      // scrolling to and highlighting the note's group.
      state.discover.scrollToAnnotation.value = {
        bookId: verse.bookId,
        chapterNumber: verse.chapterNumber,
        verseNumber,
      };
    });
  };
  const handleAnnotationVerseClick = annotationVerseClickIn(readingState);

  // Reader glyph size is its own knob, independent of the UI-scale (`rem`)
  // system. Anchoring `.sb-reader-font-size-*` here (rather than on the chrome
  // root) keeps `.sb-chapter-content { font-size: 1em }` and reader-`em` spacing
  // tied to the reader setting, while chrome inherits the UI scale from `html`.
  const readerFontSizeClass = `sb-reader-font-size-${(
    state?.settings?.settings.value.fontSize ?? "M"
  ).toLowerCase()}`;

  // Hard-gated off under SSR, which is what keeps both the dimming and the
  // placeholder out of the served HTML. Rendering the placeholder server-side
  // would strip the scripture out of the document — for a Bible reader that is
  // an SEO regression, not a cosmetic one. The reader suspends on
  // `chapterDataPromise` there instead, so by render time there is either
  // content or a settled failure.
  const isContentStale = !import.meta.env.SSR && isChapterContentStale.value;
  // Held back by `CHAPTER_SKELETON_DELAY_MS` so a fast navigation shows only
  // dimmed text, never a flash of placeholder. Skipped when there is no chapter
  // on screen to dim — a cold start would otherwise sit blank for the delay.
  const [isWaitLong, setIsWaitLong] = useState(false);
  useEffect(() => {
    if (!isContentStale) {
      setIsWaitLong(false);
      return;
    }
    const timer = window.setTimeout(
      () => setIsWaitLong(true),
      CHAPTER_SKELETON_DELAY_MS
    );
    return () => window.clearTimeout(timer);
  }, [isContentStale]);

  const showChapterSkeleton =
    isContentStale && (chapterData.value === null || isWaitLong);
  const dimStaleChapter = isContentStale && !showChapterSkeleton;

  // Outside a session a decoration comes from an extension or a link, which
  // nobody in particular made. In a session every decoration has an owner,
  // and one not yet recorded was just added on this device.
  const decorationAuthorUser = (decorationId: string) => {
    const owner = sharedSession?.decorationOwner(decorationId) ?? null;
    if (!owner) return null;
    return (
      sharedSession?.allUsers.value.find(
        (user) => user.connectionId === owner
      ) ?? null
    );
  };
  const highlightAuthors = {
    isOwn: (decorationId: string): boolean => {
      if (!sharedSession) return false;
      const owner = sharedSession.decorationOwner(decorationId);
      return (
        owner === null ||
        owner === state?.os.connectionId ||
        decorationAuthorUser(decorationId)?.isSelf === true
      );
    },
    of: (decorationId: string): HighlightCueAuthor | null => {
      const user = decorationAuthorUser(decorationId);
      if (!user) return null;
      return {
        key: getConnectedUserVisualKey(user),
        displayName: getUserDisplayName(user, t),
        imageUrl: user.profile?.pictureUrl ?? null,
        visual: user.visual,
      };
    },
  };

  const scriptureElements: ScriptureElementsBehavior =
    props.scriptureElements ??
      state?.settings?.settings.value.scriptureElements ?? {
        showHeadings: true,
        showVerseNumbers: true,
        showFootnotes: true,
        showHighlights: true,
        showRedLettering: true,
      };

  const openBookSelector = () => {
    selectorState.selectingTranslation.value = false;
    void selectorState.setOpen(true, currentSlot);
  };
  const openTranslationSelector = async () => {
    // Set after `setOpen` starts but before its load finishes, so the list is
    // on screen straight away instead of after the books arrive.
    const opening = selectorState.setOpen(true, currentSlot);
    selectorState.selectingTranslation.value = true;
    await opening;
  };

  // The translation chip, in both the desktop and the mobile header: the short
  // name to read, the full name to announce.
  const translationLabel =
    translation.value?.shortName ?? translationId.value ?? "";
  const changeTranslationLabel = t("change-translation", {
    defaultValue: "Change translation ({{name}})",
    name: translation.value?.name ?? translationLabel,
  });

  // True for the click that trails a drag-to-select gesture, so the verse's
  // own onClick doesn't toggle the verse back off after we've just selected
  // it from the text selection. Reset at the start of every new gesture.
  const justConvertedSelectionRef = useRef(false);

  // Turn a native text selection (mouse drag on desktop, touch text-selection
  // on mobile) into an app verse selection: select every verse the selection
  // touches — exactly as if the user had clicked each of them — which opens
  // the verse toolbar. No-op for a collapsed/empty selection, so plain taps
  // keep their single-verse toggle behaviour.
  /**
   * Turns a text selection in `target`'s passage into a verse selection: the
   * tab's own, or in a compare step the one shown beside it.
   */
  const selectVersesFromTextSelectionIn = (target: BibleReadingState) => {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
      return;
    }
    const data = target.chapterData.value;
    if (!data) return;

    const range = selection.getRangeAt(0);
    const ancestor =
      range.commonAncestorContainer instanceof Element
        ? range.commonAncestorContainer
        : range.commonAncestorContainer.parentElement;
    const root = ancestor?.closest(".sb-chapter-content");
    if (!root) return;

    const verseEls = Array.from(
      root.querySelectorAll<HTMLElement>(".sb-verse[data-verse-number]")
    ).filter((el) => range.intersectsNode(el));
    if (verseEls.length === 0) return;

    // verse number -> full ChapterVerse, so we can rebuild selection entries.
    const verseByNumber = new Map<number, ChapterVerse>();
    for (const entry of data.chapter.content) {
      if (
        entry &&
        typeof entry === "object" &&
        entry.type === "verse" &&
        typeof entry.number === "number"
      ) {
        verseByNumber.set(entry.number, entry as ChapterVerse);
      }
    }

    // Anchor the floating verse toolbar near the selected text.
    const rect = range.getBoundingClientRect();
    const anchorX = rect.left + rect.width / 2;
    const anchorY = rect.top;

    // Drop the native selection so only the app's verse highlight shows and
    // the trailing click can't toggle a verse back off.
    selection.removeAllRanges();
    justConvertedSelectionRef.current = true;

    // Mirror clicking each covered verse: deselect everything, then reselect.
    target.clearSelectedVerses();

    let firstSelectedVerse: BibleSelectedVerse | null = null;
    for (const el of verseEls) {
      const verseValue = verseByNumber.get(Number(el.dataset.verseNumber));
      if (!verseValue) continue;
      const verse: BibleSelectedVerse = {
        bookId: data.book.id,
        chapterNumber: data.chapter.number,
        verse: verseValue,
        translationId: data.translation.id,
      };
      firstSelectedVerse ??= verse;
      target.selectVerse(verse, anchorX, anchorY);
    }
    // Broadcast only the first verse in the drag selection.
    if (firstSelectedVerse) {
      handleHostVerseClick(firstSelectedVerse);
    }
  };
  const selectVersesFromTextSelection = () =>
    selectVersesFromTextSelectionIn(readingState);
  // Flares this reader started, so they can fade out early once their verse
  // is deselected rather than lingering for the full duration.
  const activeVerseFlaresRef = useRef(new Map<string, BroadcastVerseFlare>());
  const handleHostVerseClick = useCallback(
    (verse: BibleSelectedVerse) => {
      if (!sharedSession) return;

      const flare = broadcastSelectedVerse(
        sharedSession,
        verse.bookId,
        verse.chapterNumber,
        verse.verse.number
      );
      if (flare) {
        activeVerseFlaresRef.current.set(flare.decorationId, flare);
      }
    },
    [sharedSession]
  );

  useEffect(() => {
    if (!sharedSession) return;
    const activeFlares = activeVerseFlaresRef.current;

    return effect(() => {
      // Any passage of a compare step, which a flare can come from.
      const selected = [
        ...selectedVerses.value,
        ...(
          state?.playlists.playing.value?.compareReadingStates.value ?? []
        ).flatMap((beside) => beside.selectedVerses.value),
      ];
      if (activeFlares.size === 0) return;

      const liveDecorationIds = new Set(
        sharedSession.readingState.decorations.peek().map(({ id }) => id)
      );

      for (const [id, flare] of activeFlares) {
        if (!liveDecorationIds.has(id)) {
          activeFlares.delete(id);
          continue;
        }

        const stillSelected = selected.some(
          (verse) =>
            verse.bookId === flare.bookId &&
            verse.chapterNumber === flare.chapterNumber &&
            verse.verse.number === flare.verseNumber
        );
        if (!stillSelected) {
          activeFlares.delete(id);
          endVerseFlare(sharedSession, flare);
        }
      }
    });
  }, [sharedSession, selectedVerses, state]);

  // Only the current panel's title opens the selector; the side panels are
  // non-interactive previews for the swipe transition.
  const renderMobileChapterTitle = (
    bookName: string,
    chapter: number | string,
    interactive = false
  ) => (
    <h2
      className={`sb-bible-reader-mobile-content-title${
        interactive ? " sb-bible-reader-mobile-content-title-tappable" : ""
      }`}
      {...(interactive ? flingSafeTapHandlers(openBookSelector) : {})}
    >
      <span className="sb-bible-reader-book">{bookName}</span>
      <span className="sb-bible-reader-chapter">{chapter}</span>
    </h2>
  );

  /**
   * Placeholder shown in place of the verses while the chapter the reader has
   * navigated to is still downloading. Without it, a fast skim shows the *old*
   * chapter's text under the new chapter's title, which reads as though the
   * navigation silently failed.
   */
  const renderChapterSkeleton = () => (
    <SkeletonContainer
      label={t("loading-chapter", { defaultValue: "Loading chapter…" })}
      className={`sb-chapter-content sb-chapter-skeleton${
        isCompactReader ? " sb-chapter-content-note-gutter" : ""
      }`}
    >
      <Skeleton shape="block" width="42%" />
      {CHAPTER_SKELETON_PARAGRAPHS.map((widths, paragraph) => (
        <div className="sb-chapter-skeleton-paragraph" key={paragraph}>
          {widths.map((width, line) => (
            <Skeleton shape="line" key={line} width={width} />
          ))}
        </div>
      ))}
    </SkeletonContainer>
  );

  // Keep the failure state on screen while a retry is in flight — `retryLoad()`
  // clears `error` as it starts, so without this the panel would flash back to
  // the (still empty) chapter body before the new request settles.
  //
  // Holds the translation being retried rather than a flag: `error` (and with
  // it `failedTranslationId`) is cleared for the length of the retry, and the
  // panel still has to say which translation failed.
  const [retryingTranslationId, setRetryingTranslationId] = useState<
    string | null
  >(null);
  const retrying = retryingTranslationId !== null;
  const offline = state?.bibleData?.offline;
  const retryChapterLoad = async () => {
    if (retrying) return;
    const attemptedTranslationId =
      failedTranslationId.peek() ?? translationId.peek();
    setRetryingTranslationId(attemptedTranslationId);
    try {
      await readingState.retryLoad();
    } finally {
      setRetryingTranslationId(null);
    }
    // A recovery only if the reader ended up on the translation that failed:
    // retrying a failed switch lands there, but a reader who moved somewhere
    // else mid-retry is looking at a chapter that never failed to load.
    if (
      !offline ||
      error.peek() ||
      translationId.peek() !== attemptedTranslationId
    ) {
      return;
    }
    const recoveredTranslation = resolveTranslation(
      attemptedTranslationId,
      translation.peek(),
      availableTranslations.peek()?.translations,
      state?.bibleData?.availableTranslations?.peek()
    );
    if (recoveredTranslation) {
      offline.offerRecoveryPrompt(recoveredTranslation);
    }
  };
  const showLoadError = (!!error.value && !loading.value) || retrying;

  const failedId =
    retryingTranslationId ?? failedTranslationId.value ?? translationId.value;
  // The app-wide catalog too: the reader's own copy is only filled in by some
  // load paths, and a switch picked from the selector's list may be the first
  // this reader has heard of that translation.
  const failedTranslation = resolveTranslation(
    failedId,
    translation.value,
    availableTranslations.value?.translations,
    state?.bibleData?.availableTranslations?.value
  );
  const failedTranslationNotSaved =
    !!offline?.supported &&
    !!failedTranslation &&
    !offline.isDownloaded(failedTranslation.id);
  const hasOtherSavedTranslation =
    !!offline?.supported &&
    [...offline.downloaded.value.keys()].some(
      (savedId) => savedId !== failedId
    );

  const offlineRecords = state?.bibleData?.offline?.records.value;
  // The signal, not `getCachedTranslationBooks`: that helper reads untracked,
  // so a catalog that arrives after this panel is on screen would never
  // update the offer. Downloaded copies carry their own book list too; the
  // cache wins when both exist, because that is the catalog a switch would use.
  const cachedTranslationBooks = state?.bibleData?.translationBooks?.value;
  const requestedTranslationLanguage =
    translation.value?.language ||
    availableTranslations.value?.translations.find(
      (item) => item.id === translationId.value
    )?.language ||
    (translationId.value
      ? offlineRecords?.get(translationId.value)?.translation.language
      : undefined);
  const offlineFallbackTranslations =
    showLoadError && offlineRecords
      ? findOfflineTranslationFallbacks({
          currentTranslationId: translationId.value,
          currentTranslationLanguage: requestedTranslationLanguage,
          uiLanguage: language,
          downloaded: Array.from(offlineRecords.values()),
          bookId: bookId.value,
          chapterNumber: chapterNumber.value ?? 1,
          booksFor: (id) =>
            cachedTranslationBooks?.get(id)?.books ??
            offlineRecords.get(id)?.books ??
            null,
        })
      : [];

  const switchToOfflineTranslation = (nextTranslation: Translation) => {
    const book = bookId.value;
    const chapter = chapterNumber.value ?? 1;
    if (!book) {
      void readingState.selectTranslation(nextTranslation.id);
      return;
    }
    void readingState.selectTranslationAndChapter(
      nextTranslation.id,
      book,
      chapter
    );
  };

  // A playing playlist's note, question or video step fills the reader in
  // place of the chapter, unless a link in it has taken the reader to a
  // passage for now.
  const playbackHere =
    state &&
    currentSlot.tab != null &&
    state.playlists.playing.value?.tab?.id === currentSlot.tab.id
      ? state.playlists.playing.value
      : null;
  const playingStep = playbackHere?.currentItem.value ?? null;
  const pageStep =
    playingStep && playingStep.type !== "bible-verse" ? playingStep : null;
  const stepPage =
    pageStep && !playbackHere?.awayFromStep.value ? pageStep : null;
  // A compare step shows its passages side by side instead, once each after
  // the first has somewhere to load.
  const compareStep =
    playingStep?.type === "bible-verse" && playingStep.compare
      ? playingStep
      : null;
  const compareReadingStates = playbackHere?.compareReadingStates.value ?? [];
  // Passages side by side leave no room for Discover beside them, so it goes
  // below. Decided by the step rather than `comparePage` so the panel doesn't
  // jump while the other passages are still loading.
  const compareStepShown = !!compareStep && !playbackHere?.awayFromStep.value;
  const comparePage =
    compareStep &&
    compareReadingStates.length === comparePassages(compareStep).length - 1 &&
    !playbackHere?.awayFromStep.value
      ? compareStep
      : null;
  // Everyone in a session plays the same queue, so a step's position in it
  // names the same page for all of them.
  const stepArea = `step-${playbackHere?.currentIndex.value ?? -1}`;
  const resolveBookName = (id: string): string => {
    const book = translationBooks.value?.books.find((b) => b.id === id);
    return book?.name ?? book?.commonName ?? id;
  };
  const comparePageTitle = comparePage
    ? playlistItemLabel(comparePage, t, resolveBookName)
    : null;

  const renderComparePage = (
    item: Extract<PlaylistItemData, { type: "bible-verse" }>,
    others: readonly BibleReadingState[]
  ) => {
    const [first, ...rest] = comparePassages(item);
    // Using any passage points the verse toolbar, the note editor and
    // Discover at it (see `TabsManager.activeReadingState`).
    const focus = (target: BibleReadingState) => {
      if (currentSlot.tab && state) {
        state.tabs.focusReadingState(currentSlot.tab, target);
      }
    };
    const shared = {
      annotations: state?.annotations,
      friends: state?.friends,
      scriptureElements,
      isMobile: isCompactReader,
      hideHighlights: isMinimalEmbed,
      hideSavedHighlights,
      verseSelectionEffects:
        state?.settings.settings.value.verseSelectionEffects ?? "default",
      prefersReducedMotionValue,
      highlightAuthors,
    };
    return (
      <PlaylistCompareStep
        key={playbackHere?.currentIndex.value}
        title={isCompactReader ? comparePageTitle : null}
        passages={[
          {
            label: passageLabel(first!, resolveBookName),
            content: (
              <Suspense fallback={null}>
                <PassageContent
                  {...shared}
                  passage={first!}
                  chapterData={chapterData}
                  chapterDataPromise={readingState.chapterDataPromise}
                  initialChapterLoadSettled={
                    readingState.initialChapterLoadSettled
                  }
                  selectedVerses={selectedVerses}
                  highlights={highlights}
                  decorations={decorations}
                  selectVerse={(verse, x, y) => {
                    focus(readingState);
                    selectVerse(verse, x, y);
                  }}
                  selectFootnote={(noteId) => {
                    focus(readingState);
                    selectFootnoteFromMarker(readingState, noteId);
                  }}
                  selectVersesFromTextSelection={selectVersesFromTextSelection}
                  justConvertedSelectionRef={justConvertedSelectionRef}
                  onAnnotationVerseClick={handleAnnotationVerseClick}
                  sharedSession={sharedSession}
                  onHostVerseClick={handleHostVerseClick}
                  // The tab's own chapter, so its presence is the chapter's.
                  presence={sharedSession ? presence : undefined}
                  onVisibleVersesChange={reportVisibleVerses}
                  selectedVerseEl={readingState.selectedVerseEl}
                />
              </Suspense>
            ),
          },
          ...rest.map((ref, index) => {
            const beside = others[index]!;
            // The second keeps the name it had when there could only be two,
            // so people in a session on an older version still see each
            // other there.
            const area =
              index === 0 ? `${stepArea}-second` : `${stepArea}-${index + 2}`;
            return {
              label: passageLabel(ref, resolveBookName),
              // Works as the first does: selecting verses here points the
              // verse toolbar, the note editor and Discover at this passage
              // (see `TabsManager.activeReadingState`).
              content: (
                <Suspense fallback={null}>
                  <PassageContent
                    {...shared}
                    passage={ref}
                    chapterData={beside.chapterData}
                    chapterDataPromise={beside.chapterDataPromise}
                    initialChapterLoadSettled={beside.initialChapterLoadSettled}
                    selectedVerses={beside.selectedVerses}
                    highlights={beside.highlights}
                    decorations={beside.decorations}
                    selectVerse={(verse, x, y) => {
                      focus(beside);
                      beside.selectVerse(verse, x, y);
                    }}
                    selectFootnote={(noteId) => {
                      focus(beside);
                      selectFootnoteFromMarker(beside, noteId);
                    }}
                    selectVersesFromTextSelection={() =>
                      selectVersesFromTextSelectionIn(beside)
                    }
                    justConvertedSelectionRef={justConvertedSelectionRef}
                    onAnnotationVerseClick={annotationVerseClickIn(beside)}
                    // The session's verse flares show and go out from here as
                    // from the first: they reach this passage the way its
                    // highlights do (see `shareDecorationsWithTab`).
                    sharedSession={sharedSession}
                    onHostVerseClick={handleHostVerseClick}
                    presence={areaPresence(area)}
                    onVisibleVersesChange={reportVisibleArea(area)}
                    selectedVerseEl={beside.selectedVerseEl}
                  />
                </Suspense>
              ),
            };
          }),
        ]}
        // Its note title is the step's title, shown as the page's heading.
        note={item.note?.trim() ? item.note : null}
        onReferenceClick={(ref) => void playbackHere?.visitReference(ref)}
        onStepClick={(index) => void playbackHere?.jumpTo(index)}
        wrapNote={withAreaPresence(`${stepArea}-note`)}
      />
    );
  };

  // The footnote open in the tab's own passage, or in another of a compare
  // step's.
  const openFootnote =
    selectedFootnote.value ??
    compareReadingStates
      .map((beside) => beside.selectedFootnote.value)
      .find((footnote) => footnote != null) ??
    null;
  const closeFootnote = () => {
    selectFootnote(null);
    for (const beside of compareReadingStates) {
      beside.selectFootnote(null);
    }
  };
  // The sheet reports it closed only once its slide-out ends, and the page
  // takes taps meanwhile. A footnote tapped during the slide, even the one
  // closing, is the user changing their mind, so it stays open; any other
  // passage's is cleared, since only one shows.
  const finishClosingFootnoteSheet = () => {
    const tappedIn = footnoteSheetSlide.current?.tappedIn;
    footnoteSheetSlide.current = null;
    for (const reading of [readingState, ...compareReadingStates]) {
      if (reading !== tappedIn) reading.selectFootnote(null);
    }
  };
  // A sheet on a phone, a centered dialog otherwise.
  const renderOpenFootnote = () => {
    if (!scriptureElements.showFootnotes || !openFootnote) return null;
    const { chapter, verse, note } = openFootnote;
    const title = `${chapter.book.name} ${chapter.chapter.number}${
      verse ? ":" + verse.number : ""
    }`;
    // Rendered outside the reader, so it brings the reader's text size.
    const className = `sb-footnote-dialog ${readerFontSizeClass}`;
    const closeLabel = t("close-footnote", { defaultValue: "Close footnote" });
    // From the passage it belongs to, which in a compare step can be the
    // second one, in another translation.
    const body = (
      <div dir={chapter.translation.textDirection ?? "auto"}>
        <VerseReferenceText
          text={note.text}
          books={translationBooks.value?.books}
          onReferenceClick={(ref) => {
            closeFootnote();
            void state?.app.openVerseReference(ref);
          }}
        />
      </div>
    );
    if (!isCompactReader) {
      return (
        <Dialog
          className={className}
          title={title}
          closeLabel={closeLabel}
          onClose={closeFootnote}
        >
          {body}
        </Dialog>
      );
    }
    return (
      <BottomSheet
        className={className}
        label={title}
        title={title}
        closeLabel={closeLabel}
        sheetRef={setFootnoteSheetEl}
        onCloseStart={() => {
          footnoteSheetSlide.current = { tappedIn: null };
        }}
        onClose={finishClosingFootnoteSheet}
      >
        {body}
      </BottomSheet>
    );
  };

  const renderMainContent = () =>
    comparePage ? (
      <>
        {renderComparePage(comparePage, compareReadingStates)}
        {mobileChrome?.belowContent}
      </>
    ) : stepPage ? (
      <>
        <PlaylistStepPage
          key={playbackHere?.currentIndex.value}
          item={stepPage}
          showTitle={isCompactReader}
          onReferenceClick={(ref) => void playbackHere?.visitReference(ref)}
          onStepClick={(index) => void playbackHere?.jumpTo(index)}
          wrapBody={withAreaPresence(stepArea)}
        />
        {mobileChrome?.belowContent}
      </>
    ) : (
      <>
        {(pageStep || (compareStep && playbackHere?.awayFromStep.value)) &&
        playbackHere ? (
          <ReturnToStepButton playing={playbackHere} />
        ) : null}
        {isCompactReader && renderFeatured("compact")}
        {isCompactReader &&
          renderMobileChapterTitle(
            currentBookName.value ?? bookId.value ?? "",
            chapterNumber.value ?? "",
            true
          )}

        {bookNotFound.value && (
          <div className="sb-reader-not-found">
            <span
              className="material-symbols-outlined sb-reader-not-found-icon"
              aria-hidden="true"
            >
              search_off
            </span>
            <p className="sb-reader-not-found-title">
              {t("book-not-found-title", { defaultValue: "Book not found" })}
            </p>
            <p className="sb-reader-not-found-body">
              {t("book-not-found-message", {
                defaultValue:
                  "We couldn't find that book in {{translationName}}.",
                translationName:
                  translation.value?.name ?? translationId.value ?? "",
              })}
            </p>
            {translationBooks.value?.books[0] && (
              <Button
                variant="primary"
                size="lg"
                className="sb-reader-not-found-action"
                onClick={() => {
                  const firstBook = translationBooks.value!.books[0]!;
                  void readingState.selectChapter(
                    firstBook.id,
                    firstBook.firstChapterNumber ?? 1
                  );
                }}
              >
                {t("book-not-found-action", {
                  defaultValue: "Go to {{bookName}} {{chapterNumber}}",
                  bookName: translationBooks.value.books[0].name,
                  chapterNumber:
                    translationBooks.value.books[0].firstChapterNumber ?? 1,
                })}
              </Button>
            )}
          </div>
        )}

        {showLoadError && (
          <div className="sb-reader-error" role="alert">
            <span
              className="material-symbols-outlined sb-reader-error-icon"
              aria-hidden="true"
            >
              cloud_off
            </span>
            <h2 className="sb-reader-error-title">
              {t("chapter-unavailable", {
                defaultValue: "Chapter unavailable",
              })}
            </h2>
            <p className="sb-reader-error-message">
              {t("chapter-unavailable-description", {
                defaultValue:
                  "We were unable to load the data for this chapter. Please check your internet connection and try again.",
              })}
            </p>
            {offlineFallbackTranslations.length > 0 && (
              <p className="sb-reader-error-offline">
                {t("chapter-unavailable-offline-switch", {
                  count: offlineFallbackTranslations.length,
                  bookName: currentBookName.value ?? bookId.value ?? "",
                  chapterNumber: chapterNumber.value ?? 1,
                  defaultValue_one:
                    "You have a translation saved on your device that contains {{bookName}} {{chapterNumber}}.",
                  defaultValue_other:
                    "You have {{count}} translations saved on your device that contain {{bookName}} {{chapterNumber}}.",
                })}
              </p>
            )}
            <div className="sb-reader-error-actions">
              <Button
                variant="primary"
                className="sb-reader-error-retry"
                onClick={() => void retryChapterLoad()}
                loading={retrying}
              >
                {t("reload", { defaultValue: "Reload" })}
              </Button>
              {offlineFallbackTranslations.length > 0 && (
                <OfflineFallbackSwitch
                  translations={offlineFallbackTranslations}
                  onSwitch={switchToOfflineTranslation}
                />
              )}
            </div>

            {failedTranslationNotSaved && !offline.isOnline.value && (
              <p className="sb-reader-error-hint">
                {t("chapter-unavailable-download-offline-hint", {
                  abbreviation: failedTranslation.shortName,
                  defaultValue:
                    "Once you're back online, download {{abbreviation}} so this doesn't happen again.",
                })}
              </p>
            )}

            {hasOtherSavedTranslation &&
              offlineFallbackTranslations.length === 0 && (
                <div className="sb-reader-error-alternatives">
                  <p className="sb-reader-error-hint">
                    {t("chapter-unavailable-switch-heading", {
                      defaultValue:
                        "Or keep reading in a translation saved on this device:",
                    })}
                  </p>
                  <Button
                    variant="secondary"
                    icon="translate"
                    className="sb-reader-error-action"
                    onClick={() =>
                      void selectorState.openDownloadedTranslations(currentSlot)
                    }
                  >
                    {t("chapter-unavailable-choose-saved", {
                      defaultValue: "Choose a saved translation",
                    })}
                  </Button>
                </div>
              )}
          </div>
        )}

        {!showLoadError &&
          !bookNotFound.value &&
          (showChapterSkeleton ? (
            renderChapterSkeleton()
          ) : (
            <Suspense
              fallback={
                <p>
                  {t("no-chapter-content-found", {
                    defaultValue: "No chapter content found.",
                  })}
                </p>
              }
            >
              <ChapterContent
                isStale={dimStaleChapter}
                chapterData={chapterData}
                chapterDataPromise={readingState.chapterDataPromise}
                initialChapterLoadSettled={
                  readingState.initialChapterLoadSettled
                }
                selectedVerses={selectedVerses}
                selectVersesFromTextSelection={selectVersesFromTextSelection}
                justConvertedSelectionRef={justConvertedSelectionRef}
                highlights={highlights}
                decorations={decorations}
                annotations={state?.annotations}
                hideHighlights={isMinimalEmbed}
                hideSavedHighlights={hideSavedHighlights}
                friends={state?.friends}
                selectVerse={selectVerse}
                selectFootnote={(noteId) =>
                  selectFootnoteFromMarker(readingState, noteId)
                }
                scriptureElements={scriptureElements}
                onAnnotationVerseClick={handleAnnotationVerseClick}
                isMobile={isCompactReader}
                presence={sharedSession ? presence : undefined}
                onVisibleVersesChange={reportVisibleVerses}
                sharedSession={sharedSession}
                onHostVerseClick={handleHostVerseClick}
                verseSelectionEffects={
                  state?.settings.settings.value.verseSelectionEffects ??
                  "default"
                }
                prefersReducedMotionValue={prefersReducedMotionValue}
                highlightAuthors={highlightAuthors}
                selectedVerseEl={readingState.selectedVerseEl}
              />
            </Suspense>
          ))}

        {!availableTranslations.value && !showLoadError && (
          <p>
            {t("no-translations-available", {
              defaultValue: "No translations available.",
            })}
          </p>
        )}

        {!showLoadError && translationLicenseNotice.value.length > 0 && (
          <>
            <p className="sb-translation-license-notice">
              {translationLicenseNotice.value}
            </p>
            {translationWebsite.value.length > 0 && (
              <p className="sb-translation-website">
                <a
                  href={translationWebsite.value}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {translationWebsite.value}
                </a>
              </p>
            )}
          </>
        )}

        {/* Undefined on desktop, where the caller renders this itself below the
          reader — the desktop pane is its own scroll container. */}
        {mobileChrome?.belowContent}
      </>
    );

  // const extraContent = discoverPanel ? (
  //   <div className="sb-bible-reader-discover-panel">{discoverPanel}</div>
  // ) : null;
  // Discover follows the passage being read, so a playlist step that fills
  // the reader with something else (a note, question, video or link) leaves
  // it out. A phone has no room beside the text, and below it the panel is
  // out of sight, so there Discover is only the full-screen pane.
  const extraContent =
    state &&
    !isCompactReader &&
    !stepPage &&
    !state.app.isDiscoverOpen.value &&
    state.settings.settings.value.discoveredContent.showContent ? (
      <DiscoverContentPanel
        variant="compact"
        tab={currentSlot.tab}
        state={state}
      />
    ) : null;

  // A video playing inline shows in one reader only, so a split view never
  // plays it twice: the one for the tab it was started from. It stays with
  // that tab rather than following the selection, so it never ends up beside
  // a chapter it has nothing to do with (while that tab is off screen it's
  // paused; see inlineVideoAutoPause). The selected tab's reader has it only
  // when nothing recorded where it started.
  const playingInlineVideo =
    state && showsLibrary ? state.discover.inlineVideo.value : null;
  const inlineVideoHere = (() => {
    if (!state || !playingInlineVideo || currentSlot.tab == null) return false;
    const ownerTabId = state.discover.inlineVideoTabId.value;
    return ownerTabId != null
      ? currentSlot.tab.id === ownerTabId
      : state.tabs.selectedTabId.value === currentSlot.tab.id;
  })();
  const inlineVideo = inlineVideoHere ? playingInlineVideo : null;
  // A playing step's own page isn't a chapter, so nothing is featured on it.
  // While a video plays in this reader the featured content steps aside, so
  // the player and the text have the reader's attention.
  //
  // On desktop it's drawn twice and CSS shows one (BibleReader.inline.css):
  // beside the scripture above the compact Discover panel when that sits
  // beside it, and otherwise above the chapter heading. Whether it sits
  // beside depends on the window's width as well as the reader's, which only
  // CSS knows in time for the first paint.
  const featuredResults = readingState.featuredContent.value;
  const showFeatured =
    !!state &&
    showsLibrary &&
    !stepPage &&
    !comparePage &&
    !inlineVideo &&
    featuredResults.length > 0;
  const renderFeatured = (placement: "compact" | "top" | "side") =>
    state && showFeatured ? (
      <FeaturedContent
        results={featuredResults}
        from={state.customizations.activeCustomization.value?.name}
        className={`sb-featured-content--${placement}`}
      />
    ) : null;

  const inlineVideoPanel =
    state && inlineVideo ? (
      <InlineVideoPanel
        key={`${inlineVideo.id}:${state.discover.inlineVideoStarts.value}`}
        video={inlineVideo}
        onClose={state.discover.closeInlineVideo}
        paused={state.discover.inlineVideoPaused.value}
        pauses={state.discover.inlineVideoPauses.value}
        onPlay={state.discover.markInlineVideoPlaying}
        onPause={state.discover.markInlineVideoPaused}
      />
    ) : null;
  const inlineVideoSlotRef = usePublishSlotHeight();
  const paneHeightRef = usePublishPaneHeight();
  const setSideVideoSlot = useCallback(
    (element: HTMLDivElement | null) => {
      inlineVideoSlotRef(element);
      paneHeightRef(element);
    },
    [inlineVideoSlotRef, paneHeightRef]
  );
  // The scripture's minimum width, the side column's, and the gap between
  // them (BibleReader.inline.css): with less room than this a video beside
  // the text would wrap under the whole chapter, so it goes above the text.
  const [readerRoomRef, hasRoomBeside] = useWidthAtLeast(40);
  const setReaderRoot = useCallback(
    (element: HTMLDivElement | null) => {
      readerRootRef.current = element;
      readerRoomRef(element);
    },
    [readerRoomRef]
  );
  const discoverBelow =
    readingState.discoverContentPanelInline.value === false || compareStepShown;

  // Playback opens on the selected tab only. Other slots in a split view
  // must not show this loader.
  const playlistOpeningHere =
    !!state &&
    state.playlists.openingPlayback.value &&
    state.playlists.view.value !== "play_playlist" &&
    currentSlot.tab != null &&
    state.tabs.selectedTabId.value === currentSlot.tab.id;

  const editingPlaylistHere =
    !!state && isPlaylistEditorTab(state, currentSlot.tab);
  // Desktop shows a playing passage's note beside it, in the reader playback is
  // bound to; mobile shows it in a sheet above the floating nav instead.
  const playingHere =
    state && !isCompactReader ? state.playlists.playing.value : null;
  const scriptureNotePlaying =
    playingHere &&
    currentSlot.tab != null &&
    playingHere.tab?.id === currentSlot.tab.id
      ? playingHere
      : null;

  return (
    <div
      ref={setReaderRoot}
      className={`sb-bible-reader ${readerFontSizeClass}${
        isCompactReader ? " sb-bible-reader-mobile" : ""
      }`}
      dir={translation.value?.textDirection ?? "auto"}
    >
      {scriptureNotePlaying ? (
        <ScriptureNotePopover
          playing={scriptureNotePlaying}
          readerRef={readerRootRef}
          resolveBookName={(id) => {
            const book = translationBooks.value?.books.find((b) => b.id === id);
            return book?.name ?? book?.commonName ?? id;
          }}
        />
      ) : null}
      {playlistOpeningHere && !isCompactReader ? (
        <Spinner
          className="sb-playlist-opening-spinner"
          size="1rem"
          label={t("opening-playlist", { defaultValue: "Opening playlist" })}
        />
      ) : null}
      {isCompactReader && state ? (
        <Fragment key="mobile">
          <div
            className={`sb-bible-reader-mobile-header${
              mobileHeaderHidden ? " sb-bible-reader-mobile-header-hidden" : ""
            }`}
          >
            {!isMinimalEmbed && state.playlists.playing.value ? (
              <IconButton
                className="sb-bible-reader-mobile-header-back"
                icon={isRtl ? "arrow_forward" : "arrow_back"}
                label={t("playlist-show-steps", {
                  defaultValue: "Back to the playlist",
                })}
                onClick={() => (state.playlists.view.value = "play_playlist")}
              />
            ) : null}
            {isMinimalEmbed && embedBrand ? (
              <BrandLogo
                customization={embedBrand.customization}
                logoUrl={embedBrand.logoUrl}
                isMobile={state.app.isMobile.value}
                className="sb-bible-reader-mobile-header-brand"
              />
            ) : null}
            {!isMinimalEmbed && (
              <QuickToolbar
                toolsManager={state.tools}
                readingState={readingState}
                playlists={state.playlists}
                annotations={state.annotations}
                features={state.features}
                settings={state.settings}
                sharedSession={sharedSession ?? null}
                toast={state.app.toast}
                modals={state.modals}
                app={state.app}
                readingPlans={state.readingPlans}
                className="sb-quick-toolbar-mobile-header-leading"
                toolFilter={(id) => id === CURRENT_PLAYLIST_TOOL_ID}
              />
            )}
            <div className="sb-bible-reader-mobile-header-text">
              <h1 className="sb-bible-reader-mobile-header-title">
                {!isMinimalEmbed && (
                  <span
                    className="sb-bible-reader-mobile-header-book"
                    onClick={openBookSelector}
                  >
                    {currentBookName.value ?? bookId.value ?? ""}{" "}
                    {chapterNumber.value}
                  </span>
                )}
              </h1>
            </div>
            {playlistOpeningHere ? (
              <Spinner
                size="1rem"
                label={t("opening-playlist", {
                  defaultValue: "Opening playlist",
                })}
              />
            ) : null}
            {!isMinimalEmbed && (
              <ChapterNotesButton
                state={state}
                bookId={bookId.value}
                chapterNumber={chapterNumber.value}
              />
            )}
            <div className="sb-bible-reader-mobile-header-actions">
              {isMinimalEmbed ? (
                <>
                  <IconButton
                    look="tinted"
                    className="sb-bible-reader-mobile-header-open-tab"
                    icon="open_in_new"
                    label={t("open-in-new-tab", {
                      defaultValue: "Open in New Tab",
                    })}
                    onClick={() => {
                      window.open(
                        urlWithoutEmbedParam(state.navigation.currentUrl.value)
                          .href,
                        "_blank",
                        "noopener,noreferrer"
                      );
                    }}
                  />
                  <IconButton
                    className="sb-bible-reader-mobile-header-settings"
                    icon="settings"
                    label={t("settings", { defaultValue: "Settings" })}
                    onClick={() => mobileChrome?.onOpenMobileSettings()}
                  />
                </>
              ) : (
                <>
                  {!state.playlists.playing.value && (
                    <>
                      <ReaderSaveButton
                        state={state}
                        translationId={translationId.value}
                        bookId={bookId.value}
                        chapterNumber={chapterNumber.value}
                      />
                      <ReaderBookmarkButton
                        state={state}
                        translationId={translationId.value}
                        bookId={bookId.value}
                        chapterNumber={chapterNumber.value}
                      />
                    </>
                  )}
                  <QuickToolbar
                    toolsManager={state.tools}
                    readingState={readingState}
                    playlists={state.playlists}
                    annotations={state.annotations}
                    features={state.features}
                    settings={state.settings}
                    sharedSession={sharedSession ?? null}
                    toast={state.app.toast}
                    modals={state.modals}
                    app={state.app}
                    embedThemes={state.theme?.themes}
                    customizationLocator={
                      state.customizations?.activeCustomizationLocator
                    }
                    readingPlans={state.readingPlans}
                    className="sb-quick-toolbar-mobile-header"
                    toolFilter={(id) => id !== CURRENT_PLAYLIST_TOOL_ID}
                  />
                  {/*
                   * No account avatar here: "You" is a bottom-bar tab again
                   * (#1554), and two avatars on one screen made it unclear which
                   * one was the way to your profile.
                   */}
                  {sharedSession ? (
                    <MobileSessionParticipants
                      state={state}
                      session={sharedSession}
                    />
                  ) : null}
                  <IconButton
                    className="sb-bible-reader-mobile-header-settings"
                    icon="settings"
                    label={t("settings", { defaultValue: "Settings" })}
                    onClick={() => mobileChrome?.onOpenMobileSettings()}
                  />
                </>
              )}
              {/* At the end of the row: the right on LTR, the left on RTL. */}
              <button
                type="button"
                className="sb-bible-reader-mobile-header-translation"
                aria-label={changeTranslationLabel}
                onClick={(e: MouseEvent) => {
                  e.stopPropagation();
                  void openTranslationSelector();
                }}
              >
                {translationLabel}
              </button>
            </div>
          </div>

          {/* Always rendered, so opening a video doesn't remount the swipe
            viewport and lose the reader's scroll position. */}
          <div
            className={`sb-reader-mobile-body${
              inlineVideoPanel ? " sb-reader-mobile-body--inline-video" : ""
            }`}
          >
            {inlineVideoPanel ? (
              <div
                ref={inlineVideoSlotRef}
                className={`sb-inline-video-slot${
                  mobileHeaderHidden
                    ? " sb-inline-video-slot--header-hidden"
                    : ""
                }`}
              >
                {inlineVideoPanel}
              </div>
            ) : null}
            <div
              ref={mobileChrome?.swipeViewportRef}
              className="sb-reader-swipe-viewport"
            >
              <div
                ref={mobileChrome?.swipeTrackRef}
                className="sb-reader-swipe-track"
              >
                <div
                  className="sb-reader-swipe-panel sb-reader-swipe-panel-side"
                  aria-hidden="true"
                >
                  {mobileChrome?.prevChapterPreview &&
                    renderMobileChapterTitle(
                      mobileChrome.prevChapterPreview.book.name,
                      mobileChrome.prevChapterPreview.chapter.number
                    )}
                  <div className="sb-chapter-content sb-chapter-content-note-gutter">
                    {renderStaticChapterContent(
                      mobileChrome?.prevChapterPreview ?? null,
                      scriptureElements
                    )}
                  </div>
                </div>
                <div
                  ref={mobileChrome?.currentScrollerRefCallback}
                  className="sb-reader-swipe-panel sb-reader-swipe-panel-current"
                >
                  {renderMainContent()}
                  {extraContent}
                </div>
                <div
                  className="sb-reader-swipe-panel sb-reader-swipe-panel-side"
                  aria-hidden="true"
                >
                  {mobileChrome?.nextChapterPreview &&
                    renderMobileChapterTitle(
                      mobileChrome.nextChapterPreview.book.name,
                      mobileChrome.nextChapterPreview.chapter.number
                    )}
                  <div className="sb-chapter-content sb-chapter-content-note-gutter">
                    {renderStaticChapterContent(
                      mobileChrome?.nextChapterPreview ?? null,
                      scriptureElements
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {mobileChrome?.showMobileSettings && (
            <MobileSettingsSheet
              state={state}
              onClose={() => mobileChrome.onCloseMobileSettings()}
              onOpenAllSettings={() => mobileChrome.onOpenAllSettings()}
            />
          )}
        </Fragment>
      ) : (
        <Fragment key="desktop">
          {renderFeatured("top")}
          <div className="sb-bible-reader-header">
            <div className="sb-bible-reader-heading">
              {stepPage || comparePageTitle ? (
                <h2
                  className="sb-bible-reader-title sb-playlist-step-page-heading"
                  dir="auto"
                >
                  {stepPage
                    ? playlistStepPageTitle(stepPage, t)
                    : comparePageTitle}
                </h2>
              ) : (
                <>
                  <h2
                    {...flingSafeTapHandlers(openBookSelector)}
                    className="sb-bible-reader-title"
                  >
                    <span className="sb-bible-reader-book">
                      {currentBookName.value ?? bookId.value ?? "Select a book"}
                    </span>
                    <span
                      className="sb-bible-reader-title-sep"
                      aria-hidden="true"
                    >
                      {" "}
                    </span>
                    <span className="sb-bible-reader-chapter">
                      {chapterNumber.value}
                    </span>
                  </h2>
                  <button
                    type="button"
                    className="sb-bible-reader-translation"
                    aria-label={changeTranslationLabel}
                    onClick={() => {
                      void openTranslationSelector();
                    }}
                  >
                    {translationLabel}
                  </button>
                </>
              )}
            </div>
            {editingPlaylistHere ? (
              <PlaylistReaderHint />
            ) : (
              state && (
                <div className="sb-bible-reader-actions">
                  {/* Chapter actions lead, extension quick tools follow — the
                    same order as the mobile header cluster below, so Save
                    doesn't swap sides with Share between breakpoints. */}
                  {!state.playlists.playing.value && (
                    <>
                      <ReaderSaveButton
                        state={state}
                        translationId={translationId.value}
                        bookId={bookId.value}
                        chapterNumber={chapterNumber.value}
                      />
                      <ReaderBookmarkButton
                        state={state}
                        translationId={translationId.value}
                        bookId={bookId.value}
                        chapterNumber={chapterNumber.value}
                      />
                    </>
                  )}
                  <QuickToolbar
                    toolsManager={state.tools}
                    readingState={readingState}
                    playlists={state.playlists}
                    annotations={state.annotations}
                    features={state.features}
                    settings={state.settings}
                    sharedSession={sharedSession ?? null}
                    readingPlans={state.readingPlans}
                    toast={state.app.toast}
                    modals={state.modals}
                    app={state.app}
                    embedThemes={state.theme?.themes}
                    customizationLocator={
                      state.customizations?.activeCustomizationLocator
                    }
                    className="sb-quick-toolbar-reader"
                  />
                </div>
              )
            )}
          </div>
          <div
            className={`sb-bible-reader-content${
              discoverBelow ? " sb-bible-reader-content--discover-below" : ""
            }${inlineVideoPanel ? " sb-bible-reader-content--inline-video" : ""}${
              hasRoomBeside ? " sb-bible-reader-content--room-beside" : ""
            }`}
          >
            <div className="sb-bible-reader-main-content">
              {renderMainContent()}
            </div>
            {/* Without a video this column is `display: contents`, so the
              Discover panel lays out exactly as a direct child. It's always
              rendered so opening a video doesn't remount (and reset) it. */}
            <div className="sb-bible-reader-side-column">
              {renderFeatured("side")}
              {inlineVideoPanel ? (
                <div ref={setSideVideoSlot} className="sb-inline-video-slot">
                  {inlineVideoPanel}
                </div>
              ) : null}
              {extraContent}
            </div>
          </div>
        </Fragment>
      )}

      {renderOpenFootnote()}
    </div>
  );
}
