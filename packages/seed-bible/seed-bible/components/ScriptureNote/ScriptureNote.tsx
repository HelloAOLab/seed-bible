import "./ScriptureNote.css";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { createPortal } from "preact/compat";
import type { RefObject } from "preact";
import { useI18n } from "../../i18n/I18nManager";
import {
  hasScriptureNote,
  type PlayingState,
  type PlaylistItemData,
} from "../../managers/PlaylistManager";
import { PlaylistHtmlContent } from "../PlaylistHtmlContent/PlaylistHtmlContent";
import { playlistItemLabel } from "../playlistItemLabel";
import { MaterialIcon } from "../icons";
import { safeImageUrl } from "../../managers/safeImageUrl";
import { computePopover, type Rect } from "../Tutorial/Tutorial";
import {
  findScrollContainer,
  readBottomChromeInset,
} from "../BibleReader/readerViewport";
import { CloseButton } from "../CloseButton/CloseButton";

type ScriptureItem = Extract<PlaylistItemData, { type: "bible-verse" }>;

/**
 * The playing step's scripture item when it carries a note — a body, a title,
 * or both — else null. A compare step's note is shown below its passages
 * instead, so it never counts.
 */
export function currentScriptureNoteItem(
  playing: PlayingState | null
): ScriptureItem | null {
  const item = playing?.currentItem.value ?? null;
  return hasScriptureNote(item) && !item.compare ? item : null;
}

interface StepPopup {
  item: ScriptureItem;
  /** False for a video alone; a compare step's note is below its passages. */
  hasNote: boolean;
  /** The step's video, unless it's in the reader's player. */
  video: ScriptureItem["video"];
}

/** What the playing step's popup holds, or null when it has nothing to show. */
function currentStepPopup(playing: PlayingState): StepPopup | null {
  const item = playing.currentItem.value;
  if (item?.type !== "bible-verse") return null;
  const hasNote = !!currentScriptureNoteItem(playing);
  const video = playing.stepVideoInPlayer.value ? undefined : item.video;
  return hasNote || video ? { item, hasNote, video } : null;
}

/**
 * A step's video before it plays: its picture under a play button, and its
 * title. Pressing it closes the popup and plays the video in the reader's
 * player.
 */
function StepVideoPoster(props: {
  video: NonNullable<ScriptureItem["video"]>;
  playing: PlayingState;
}) {
  const { video, playing } = props;
  const { t } = useI18n();
  const title = video.preview?.title || video.url;
  const image = safeImageUrl(video.preview?.imageUrl);
  return (
    <button
      type="button"
      className="sb-step-video-poster"
      aria-label={t("playlist-scripture-video-play", {
        defaultValue: "Play video: {{title}}",
        title,
      })}
      onClick={playing.playStepVideo}
    >
      <span className="sb-step-video-poster-frame">
        {image ? <img src={image} alt="" /> : null}
        <MaterialIcon className="sb-step-video-poster-play">
          play_arrow
        </MaterialIcon>
      </span>
      <span className="sb-step-video-poster-title" dir="auto">
        {title}
      </span>
    </button>
  );
}

/** The scrolling part of a step's popup: its note, then its video. */
function StepPopupBody(props: { popup: StepPopup; playing: PlayingState }) {
  const { popup, playing } = props;
  const { item, hasNote, video } = popup;
  return (
    <div className="sb-scripture-note-body">
      {hasNote && item.note?.trim() ? (
        <PlaylistHtmlContent
          html={item.note}
          onReferenceClick={(ref) => void playing.visitReference(ref)}
          onStepClick={(index) => void playing.jumpTo(index)}
        />
      ) : null}
      {video ? <StepVideoPoster video={video} playing={playing} /> : null}
    </div>
  );
}

/**
 * A note's heading: its title, with the passage it's about as a small line
 * above, or just the passage when the note has no title.
 */
export function NoteHeading(props: {
  title: string | undefined;
  passage: string;
  as: "h3" | "span";
}) {
  const { passage, as: Tag } = props;
  const title = props.title?.trim();
  if (!title) {
    return (
      <Tag className="sb-scripture-note-title" dir="auto">
        {passage}
      </Tag>
    );
  }
  return (
    <span className="sb-scripture-note-heading">
      <span className="sb-scripture-note-passage" dir="auto">
        {passage}
      </span>
      <Tag className="sb-scripture-note-title" dir="auto">
        {title}
      </Tag>
    </span>
  );
}

/** Space between the popover and the passage it points at. */
const POPOVER_GAP = 16;
/** Inset from the reader's edges for a popover docked in its corner. */
const DOCK_INSET = 16;
/**
 * The least room under a passage worth placing the popover in. A long note
 * scrolls inside it; with less room than this it docks in the corner instead.
 */
const MIN_UNDERNEATH_HEIGHT = 160;
/** The same with a video in the popover, whose picture needs to be in view. */
const MIN_UNDERNEATH_HEIGHT_WITH_VIDEO = 260;
/**
 * The least height, in rem, a note can be squeezed to by a player above the
 * text: its heading, its buttons and about two lines between them.
 */
const MIN_NOTE_HEIGHT_REM = 10;
/** The 1rem the popover's `max-height` keeps from each edge of its layer. */
const NOTE_EDGES_REM = 2;

interface Box {
  top: number;
  left: number;
  right: number;
  bottom: number;
}

function toBox(r: DOMRect | Box): Box {
  return { top: r.top, left: r.left, right: r.right, bottom: r.bottom };
}

function intersect(a: Box, b: Box): Box | null {
  const box = {
    top: Math.max(a.top, b.top),
    left: Math.max(a.left, b.left),
    right: Math.min(a.right, b.right),
    bottom: Math.min(a.bottom, b.bottom),
  };
  return box.right > box.left && box.bottom > box.top ? box : null;
}

function union(a: Box | null, b: Box): Box {
  if (!a) return b;
  return {
    top: Math.min(a.top, b.top),
    left: Math.min(a.left, b.left),
    right: Math.max(a.right, b.right),
    bottom: Math.max(a.bottom, b.bottom),
  };
}

/**
 * The part of the screen this reader's pane shows: its scroll container (or the
 * reader itself when the page scrolls) clipped to the window, above the fixed
 * bottom toolbar so the popover never lands under it. The scroll container,
 * not the reader, because the reader is only as wide as its text column and is
 * centred in the pane — the gutters beside the text belong to the pane.
 */
function visibleReaderBox(root: HTMLElement): Box | null {
  const pane = findScrollContainer(root) ?? root;
  return intersect(toBox(pane.getBoundingClientRect()), {
    top: 0,
    left: 0,
    right: window.innerWidth,
    bottom: window.innerHeight - readBottomChromeInset(),
  });
}

/** The least room a note needs, edges included. In rem so it follows UI Size. */
function minNoteRoom(): number {
  const rem =
    parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  return (MIN_NOTE_HEIGHT_REM + NOTE_EDGES_REM) * rem;
}

/** The on-screen box of the reader's inline video player, if one is showing. */
function videoPlayerBox(root: HTMLElement, frame: Box): Box | null {
  for (const slot of root.querySelectorAll(".sb-inline-video-slot")) {
    const box = intersect(toBox(slot.getBoundingClientRect()), frame);
    if (box) return box;
  }
  return null;
}

/**
 * Screen boxes of the verses an item covers, in reading order. A whole-chapter
 * item has no verses, so it points at the chapter's heading instead.
 */
function passageBoxes(root: HTMLElement, item: ScriptureItem): Box[] {
  const { verse, endVerse, toEndOfChapter } = item.ref;
  if (verse == null) {
    const heading = root.querySelector(".sb-bible-reader-title");
    return heading ? [toBox(heading.getBoundingClientRect())] : [];
  }
  const last = toEndOfChapter ? Infinity : (endVerse ?? verse);
  const boxes: Box[] = [];
  for (const el of root.querySelectorAll<HTMLElement>(
    ".sb-verse[data-verse-number]"
  )) {
    const n = Number(el.dataset.verseNumber);
    if (n >= verse && n <= last) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 || r.height > 0) boxes.push(toBox(r));
    }
  }
  return boxes;
}

interface Placement {
  frame: Box;
  style: Record<string, string>;
  side: ReturnType<typeof computePopover>["side"];
  arrowStyle: Record<string, string>;
}

function fitsFrame(
  style: Record<string, string>,
  size: { w: number; h: number },
  frame: { w: number; h: number }
): boolean {
  const top = parseFloat(style.top ?? "");
  const left = parseFloat(style.left ?? "");
  return (
    top >= 0 && left >= 0 && top + size.h <= frame.h && left + size.w <= frame.w
  );
}

/**
 * Where the popover goes. It sits in the gutter beside the text column, level
 * with the passage — on the right for left-to-right text, the left for
 * right-to-left — when the gutter is wide enough, and underneath the passage
 * when it isn't. Each is tried against the visible part of the whole passage,
 * then against just its first visible verse (a long passage can fill the
 * reader, leaving no room under it). Failing both it docks in the reader's
 * corner with no pointer, which is also where it waits while the passage is
 * scrolled out of view, or — with `pointAtPassage` false — while the reader
 * is showing some other passage.
 *
 * It keeps clear of the inline video player. A player stuck above the text
 * column takes its strip out of the reader, along with the verses scrolled
 * under it; a player beside the column rules out any spot overlapping it. The
 * exception is a window too short for both: when the player above leaves less
 * than `minNoteRoom`, the note docks at the bottom and covers as much of the
 * player as it needs to stay readable.
 */
function placePopover(
  root: HTMLElement,
  item: ScriptureItem,
  measured: { w: number; h: number } | null,
  pointAtPassage: boolean,
  minUnderneath: number
): Placement | null {
  const visibleFrame = visibleReaderBox(root);
  if (!visibleFrame) return null;

  const rtl = getComputedStyle(root).direction === "rtl";
  // Targets span the text column's full width, not just the passage's own
  // words, so "beside" means the gutter past the column rather than the gap
  // after a verse that ends mid-line, and "underneath" centres on the column.
  const column = root
    .querySelector(".sb-chapter-content")
    ?.getBoundingClientRect();

  const player = videoPlayerBox(root, visibleFrame);
  // The player's box is clipped to the pane, so the column's sides are too: in
  // a narrow pane the column can run past the edge. Not its top and bottom,
  // which move as the chapter scrolls.
  const shownColumn =
    column &&
    intersect(toBox(column), {
      ...visibleFrame,
      top: -Infinity,
      bottom: Infinity,
    });
  const playerAbove =
    !!player &&
    !!shownColumn &&
    player.left <= shownColumn.left &&
    player.right >= shownColumn.right &&
    player.bottom < visibleFrame.bottom;
  const crampedByPlayer =
    playerAbove && visibleFrame.bottom - player.bottom < minNoteRoom();
  const frame: Box = playerAbove
    ? {
        ...visibleFrame,
        top: crampedByPlayer
          ? Math.max(visibleFrame.top, visibleFrame.bottom - minNoteRoom())
          : player.bottom,
      }
    : visibleFrame;
  const obstacle = playerAbove ? null : player;
  const size = { w: frame.right - frame.left, h: frame.bottom - frame.top };
  const relative = (box: Box): Rect => ({
    top: box.top - frame.top,
    left: box.left - frame.left,
    width: box.right - box.left,
    height: box.bottom - box.top,
  });
  const clearOfPlayer = (style: Record<string, string>, height: number) => {
    if (!obstacle) return true;
    const top = frame.top + parseFloat(style.top ?? "0");
    const left = frame.left + parseFloat(style.left ?? "0");
    return !intersect(
      {
        top,
        left,
        right: left + parseFloat(style.width ?? "0"),
        bottom: top + height,
      },
      obstacle
    );
  };
  const guessedHeight = measured?.h || 180;

  const acrossColumn = (box: Box): Box | null =>
    column && column.width > 0
      ? intersect({ ...box, left: column.left, right: column.right }, frame)
      : box;

  const visible = (
    pointAtPassage && !crampedByPlayer ? passageBoxes(root, item) : []
  )
    .map((box) => intersect(box, frame))
    .filter((box): box is Box => !!box);
  const candidates: Box[] = [];
  if (visible.length > 0) {
    candidates.push(visible.reduce<Box | null>(union, null)!);
    candidates.push(visible[0]!);
  }
  for (const passage of candidates) {
    const target = acrossColumn(passage);
    if (!target) continue;
    const rect = relative(target);
    const fits = (layout: ReturnType<typeof computePopover>) =>
      !!layout.side &&
      fitsFrame(
        layout.style,
        { w: parseFloat(layout.style.width ?? "0"), h: measured?.h ?? 0 },
        size
      ) &&
      clearOfPlayer(layout.style, guessedHeight);

    const side = rtl ? "left" : "right";
    const beside = computePopover(rect, side, size, measured, POPOVER_GAP);
    if (beside.side === side && fits(beside)) {
      return { frame, ...beside };
    }

    // Underneath, capped to the room left below the passage so a long note
    // scrolls there rather than giving up the spot.
    const room = size.h - (rect.top + rect.height) - POPOVER_GAP - DOCK_INSET;
    if (room >= minUnderneath) {
      const height = Math.min(measured?.h || room, room);
      const under = computePopover(
        rect,
        "bottom",
        size,
        { w: measured?.w ?? 0, h: height },
        POPOVER_GAP
      );
      if (under.side === "bottom" && clearOfPlayer(under.style, height)) {
        return {
          frame,
          ...under,
          style: { ...under.style, maxHeight: `${room}px` },
        };
      }
    }

    // `computePopover` fell back to whichever side had room (above, say).
    if (fits(beside)) {
      return { frame, ...beside };
    }
  }

  const width = Math.min(300, Math.max(0, size.w - DOCK_INSET * 2));
  const top = `${Math.max(DOCK_INSET, size.h - (measured?.h ?? 0) - DOCK_INSET)}px`;
  const startCorner = `${DOCK_INSET}px`;
  const endCorner = `${Math.max(DOCK_INSET, size.w - width - DOCK_INSET)}px`;
  const corners = [
    rtl ? startCorner : endCorner,
    rtl ? endCorner : startCorner,
  ].map((left) => ({ top, left, width: `${width}px` }));
  const docked =
    corners.find((style) => clearOfPlayer(style, guessedHeight)) ?? corners[0]!;
  return { frame, side: null, arrowStyle: {}, style: docked };
}

/**
 * Shown on a note while the reader is at a passage the note links to, to
 * bring it back to the step's own passage.
 */
export function ReturnToStepButton(props: { playing: PlayingState }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      className="sb-scripture-note-return"
      onClick={() => void props.playing.returnToStep()}
    >
      <MaterialIcon>playlist_play</MaterialIcon>
      {t("playlist-scripture-note-return", {
        defaultValue: "Back to playlist",
      })}
    </button>
  );
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Desktop: the playing scripture item's note and video in a coachmark-style popover that
 * points at the passage in this reader, with previous/next to step through the
 * playlist. Unlike the tutorial it has no backdrop — the reader stays usable —
 * and it can be hidden for the current step, which lets the passage's
 * highlight fade (see `PlayingState.setNoteExpanded`).
 */
export function ScriptureNotePopover(props: {
  playing: PlayingState;
  readerRef: RefObject<HTMLElement>;
  resolveBookName: (bookId: string) => string;
}) {
  const { playing, readerRef, resolveBookName } = props;
  const popup = currentStepPopup(playing);
  const step = playing.currentIndex.value;
  // Keyed on the step so each note is placed afresh.
  return popup ? (
    <ScriptureNotePopoverBody
      key={step}
      popup={popup}
      playing={playing}
      readerRef={readerRef}
      resolveBookName={resolveBookName}
    />
  ) : null;
}

function ScriptureNotePopoverBody(props: {
  popup: StepPopup;
  playing: PlayingState;
  readerRef: RefObject<HTMLElement>;
  resolveBookName: (bookId: string) => string;
}) {
  const { popup, playing, readerRef, resolveBookName } = props;
  const { item, hasNote, video } = popup;
  const minUnderneath = video
    ? MIN_UNDERNEATH_HEIGHT_WITH_VIDEO
    : MIN_UNDERNEATH_HEIGHT;
  const { t, isRtl } = useI18n();
  const hidden = !playing.noteExpanded.value;
  const away = playing.awayFromStep.value;
  /**
   * Whether the reader shows the step's passage, so there's something to
   * point at. Not while it's away at a passage the note links to, nor once
   * its chapter has been left some other way (the step's verse numbers would
   * match the wrong verses there), nor beside a compare step's passages.
   */
  const pointAtPassage = (): boolean => {
    if (item.compare || playing.awayFromStep.peek()) return false;
    const loaded = playing.tab?.readingState.chapterData.peek();
    return (
      !loaded ||
      (loaded.book.id === item.ref.bookId &&
        loaded.chapter.number === item.ref.chapter)
    );
  };
  const [placement, setPlacement] = useState<Placement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const measuredRef = useRef<{ w: number; h: number } | null>(null);

  // Rendered into <body> so the reader's stacking contexts and transforms
  // can't clip the popover or offset its fixed positioning.
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => setHost(document.body), []);

  useEffect(() => {
    if (hidden) {
      // Placed afresh when shown again; the reader may have moved meanwhile.
      setPlacement(null);
      return;
    }
    let frameRequest = 0;
    const measure = () => {
      frameRequest = 0;
      const root = readerRef.current;
      const pop = popoverRef.current;
      if (pop) {
        const r = pop.getBoundingClientRect();
        if (r.height > 0) {
          measuredRef.current = { w: r.width, h: r.height };
        }
      }
      const next = root
        ? placePopover(
            root,
            item,
            measuredRef.current,
            pointAtPassage(),
            minUnderneath
          )
        : null;
      setPlacement((prev) => (sameJson(prev, next) ? prev : next));
    };
    const schedule = () => {
      if (!frameRequest) frameRequest = requestAnimationFrame(measure);
    };
    measure();
    // The passage moves when the reader scrolls or is resized (a pane divider
    // too), when the chapter loads after the step changes, and when fonts or
    // images reflow the text: a resize of the reader or its content covers
    // the last ones, and a mutation catches a chapter swapped for another of
    // the same size. The video player, which the popover keeps clear of, is
    // watched too: a mutation catches it opening or closing, and a resize of
    // it alone moves nothing else in the reader.
    const root = readerRef.current;
    const resizes =
      root && typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(schedule)
        : null;
    if (root && resizes) {
      resizes.observe(root);
      for (const child of Array.from(root.children)) {
        resizes.observe(child);
      }
    }
    let watchedPlayer: Element | null = null;
    const watchPlayer = () => {
      const slot = root?.querySelector(".sb-inline-video-slot") ?? null;
      if (!resizes || slot === watchedPlayer) return;
      if (watchedPlayer) resizes.unobserve(watchedPlayer);
      if (slot) resizes.observe(slot);
      watchedPlayer = slot;
    };
    watchPlayer();
    const mutations =
      root && typeof MutationObserver !== "undefined"
        ? new MutationObserver(() => {
            watchPlayer();
            schedule();
          })
        : null;
    mutations?.observe(root!, { childList: true, subtree: true });
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    return () => {
      resizes?.disconnect();
      mutations?.disconnect();
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, true);
      if (frameRequest) cancelAnimationFrame(frameRequest);
    };
  }, [hidden, away, item, readerRef, minUnderneath]);

  // The first placement uses a guessed height; re-place once the real one is
  // known so a tall note doesn't run past the reader.
  useLayoutEffect(() => {
    const pop = popoverRef.current;
    const root = readerRef.current;
    if (!pop || !root) return;
    const r = pop.getBoundingClientRect();
    const prev = measuredRef.current;
    if (r.height > 0 && (!prev || Math.abs(prev.h - r.height) > 1)) {
      measuredRef.current = { w: r.width, h: r.height };
      const next = placePopover(
        root,
        item,
        measuredRef.current,
        pointAtPassage(),
        minUnderneath
      );
      setPlacement((current) => (sameJson(current, next) ? current : next));
    }
  });

  if (!host || !placement || hidden) return null;

  const { frame } = placement;
  const layerStyle = {
    top: `${frame.top}px`,
    left: `${frame.left}px`,
    width: `${frame.right - frame.left}px`,
    height: `${frame.bottom - frame.top}px`,
  };
  const label = playlistItemLabel(item, t, resolveBookName);
  const total = playing.queue.value.length;

  return createPortal(
    // Rendered outside the app root, so it doesn't inherit the UI language's
    // direction from it.
    <div
      className="sb-scripture-note-layer"
      style={layerStyle}
      dir={isRtl ? "rtl" : "ltr"}
    >
      <div
        ref={popoverRef}
        className={`sb-scripture-note-popover${
          placement.side ? "" : " sb-scripture-note-popover--docked"
        }`}
        style={placement.style}
        role="dialog"
        aria-label={
          hasNote
            ? t("playlist-scripture-note-aria", {
                defaultValue: "Note on {{passage}}",
                passage: label,
              })
            : t("playlist-scripture-video-aria", {
                defaultValue: "Video on {{passage}}",
                passage: label,
              })
        }
      >
        {placement.side ? (
          <span
            className={`sb-tour-arrow sb-tour-arrow-${placement.side}`}
            style={placement.arrowStyle}
            aria-hidden="true"
          />
        ) : null}
        <div className="sb-scripture-note-header">
          <NoteHeading
            title={hasNote ? item.noteTitle : undefined}
            passage={label}
            as="h3"
          />
          <CloseButton
            size="sm"
            label={
              hasNote
                ? t("playlist-scripture-note-hide", {
                    defaultValue: "Hide note",
                  })
                : t("playlist-scripture-video-hide", {
                    defaultValue: "Hide video",
                  })
            }
            onClose={() => playing.setNoteExpanded(false)}
          />
        </div>
        {video || item.note?.trim() ? (
          <StepPopupBody popup={popup} playing={playing} />
        ) : null}
        {away ? <ReturnToStepButton playing={playing} /> : null}
        <div className="sb-scripture-note-actions">
          {playing.hasPrevious.value ? (
            <button
              type="button"
              className="sb-tour-btn sb-tour-btn-back"
              onClick={() => void playing.previous()}
            >
              {t("previous", { defaultValue: "Previous" })}
            </button>
          ) : null}
          {total > 1 ? (
            <span className="sb-scripture-note-progress" dir="auto">
              {t("playlist-scripture-note-progress", {
                defaultValue: "{{current}} of {{total}}",
                current: playing.currentIndex.value + 1,
                total,
              })}
            </span>
          ) : null}
          <button
            type="button"
            className="sb-tour-btn sb-tour-btn-next"
            disabled={!playing.canPressNext.value}
            onClick={() => void playing.next()}
          >
            {t("next", { defaultValue: "Next" })}
            <span className="sb-tour-next-arrow" dir="ltr" aria-hidden="true">
              {isRtl ? "←" : "→"}
            </span>
          </button>
        </div>
      </div>
    </div>,
    host
  );
}

/**
 * Desktop: brings back a note or video hidden with `ScriptureNotePopover`'s
 * close button, or a video closed in the reader's player. A tab on the reader toolbar's top edge (a child of it, at
 * `bottom: 100%`), so it stays with the toolbar rather than wherever the note
 * was, and never drifts over another pane.
 */
export function ScriptureNoteShowTab(props: { playing: PlayingState }) {
  const { playing } = props;
  const { t, isRtl } = useI18n();
  const popup = currentStepPopup(playing);
  if (!popup || playing.noteExpanded.value) {
    return null;
  }
  return (
    <button
      type="button"
      className="sb-scripture-note-show-tab"
      // The toolbar it sits on follows the Bible translation's direction;
      // this is part of the UI.
      dir={isRtl ? "rtl" : "ltr"}
      onClick={() => playing.setNoteExpanded(true)}
    >
      {!popup.video
        ? t("playlist-scripture-note-show", { defaultValue: "Show note" })
        : popup.hasNote
          ? t("playlist-scripture-note-and-video-show", {
              defaultValue: "Show note and video",
            })
          : t("playlist-scripture-video-show", { defaultValue: "Show video" })}
      <MaterialIcon>keyboard_arrow_up</MaterialIcon>
    </button>
  );
}

/**
 * Mobile: the playing scripture item's note and video in a sheet that sits directly on
 * top of the floating chapter navigation, so the playlist's previous/next stay
 * reachable underneath. It can be collapsed to its title bar for the current
 * step, which lets the passage's highlight fade (see
 * `PlayingState.setNoteExpanded`).
 */
export function ScriptureNoteSheet(props: {
  playing: PlayingState;
  resolveBookName: (bookId: string) => string;
}) {
  const { playing, resolveBookName } = props;
  const popup = currentStepPopup(playing);
  const step = playing.currentIndex.value;
  return popup ? (
    <ScriptureNoteSheetBody
      key={step}
      popup={popup}
      playing={playing}
      resolveBookName={resolveBookName}
    />
  ) : null;
}

function ScriptureNoteSheetBody(props: {
  popup: StepPopup;
  playing: PlayingState;
  resolveBookName: (bookId: string) => string;
}) {
  const { popup, playing, resolveBookName } = props;
  const { item, hasNote, video } = popup;
  const { t, isRtl } = useI18n();
  const collapsed = !playing.noteExpanded.value;
  const label = playlistItemLabel(item, t, resolveBookName);
  const hasBody = !!video || !!item.note?.trim();
  const heading = (
    <NoteHeading
      title={hasNote ? item.noteTitle : undefined}
      passage={label}
      as="span"
    />
  );
  const icon = (
    <MaterialIcon className="sb-scripture-note-sheet-icon">
      {hasNote ? "sticky_note_2" : "smart_display"}
    </MaterialIcon>
  );

  return (
    <section
      // The nav it rides on follows the Bible translation's direction; the
      // note's frame is part of the UI.
      dir={isRtl ? "rtl" : "ltr"}
      className={`sb-scripture-note-sheet${
        collapsed ? " sb-scripture-note-sheet--collapsed" : ""
      }`}
      aria-label={
        hasNote
          ? t("playlist-scripture-note-aria", {
              defaultValue: "Note on {{passage}}",
              passage: label,
            })
          : t("playlist-scripture-video-aria", {
              defaultValue: "Video on {{passage}}",
              passage: label,
            })
      }
    >
      <div className="sb-scripture-note-sheet-bar">
        {hasBody ? (
          <button
            type="button"
            className="sb-scripture-note-sheet-header"
            aria-expanded={!collapsed}
            onClick={() => playing.setNoteExpanded(collapsed)}
          >
            {icon}
            {heading}
            <MaterialIcon className="sb-scripture-note-sheet-chevron">
              {collapsed ? "expand_less" : "expand_more"}
            </MaterialIcon>
          </button>
        ) : (
          // A title-only note is all header, with nothing to collapse.
          <div className="sb-scripture-note-sheet-header">
            {icon}
            {heading}
          </div>
        )}
        {/* Beside the header rather than in the body, so it's there even with
            the sheet collapsed. */}
        {playing.awayFromStep.value ? (
          <ReturnToStepButton playing={playing} />
        ) : null}
      </div>
      {hasBody && !collapsed ? (
        <StepPopupBody popup={popup} playing={playing} />
      ) : null}
    </section>
  );
}
