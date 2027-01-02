import { useRef } from "preact/hooks";
import { useI18n } from "../../i18n/I18nManager";
import type {
  PlaylistItemData,
  PlaylistManager,
} from "../../managers/PlaylistManager";
import {
  MAX_STEP_MINUTES,
  playlistStepMinutes,
  stepMinutesLabel,
} from "./playlistSteps";

export type PeIconName =
  | "arrow-right"
  | "audio"
  | "book-open"
  | "chevron-down"
  | "close"
  | "copy"
  | "drag-handle"
  | "eye"
  | "info"
  | "items-list"
  | "link"
  | "note"
  | "pencil"
  | "play"
  | "scripture"
  | "trash"
  | "video";

/** One of the design's icons, drawn in the surrounding text color. */
export function PeIcon(props: { name: PeIconName; className?: string }) {
  return (
    <span
      className={`sb-pe-icon sb-pe-icon--${props.name}${
        props.className ? ` ${props.className}` : ""
      }`}
      aria-hidden="true"
    />
  );
}

/**
 * The open step's time to show, in minutes: for the passage on screen, so it
 * follows the reader to another one without waiting for Apply. While text it's
 * counted from loads, it stays what it was, so it changes once, to the right
 * number.
 *
 * `canChange` is false when setting a time from that number would give the step
 * another passage's: one not applied to it yet, or the one before it while its
 * own text loads. A time the author has already set can always be changed.
 */
function useShownMinutes(
  playlists: PlaylistManager,
  index: number,
  item: PlaylistItemData
): { minutes: number; canChange: boolean } {
  const shown = useRef<{
    index: number;
    passage: string | null;
    minutes: number;
    counted: boolean;
  } | null>(null);
  const pendingRef =
    item.type === "bible-verse" && !item.compare
      ? playlists.editorPendingRef.value
      : null;
  const onScreen = (
    pendingRef ? { ...item, ref: pendingRef } : item
  ) as PlaylistItemData;
  const passage =
    onScreen.type === "bible-verse"
      ? JSON.stringify([onScreen.ref, onScreen.compare])
      : null;
  const loading =
    onScreen.type === "bible-verse" &&
    onScreen.minutes == null &&
    playlists.isScriptureEstimateLoading(onScreen);
  if (!loading || shown.current?.index !== index) {
    shown.current = {
      index,
      passage,
      minutes: playlistStepMinutes(
        onScreen,
        playlists.estimateScriptureMinutes
      ),
      counted: !loading,
    };
  }
  const { minutes, counted } = shown.current;
  const isOwnGuess = !counted && shown.current.passage === passage;
  return {
    minutes,
    canChange:
      item.minutes != null || (!pendingRef && (!loading || isOwnGuess)),
  };
}

/**
 * The settings every step has (for now, just its reading time) for the open
 * step: in the desktop toolbar, and the phone's "Item settings" sheet.
 */
export function StepSettings(props: {
  playlists: PlaylistManager;
  index: number;
  item: PlaylistItemData;
}) {
  const { playlists, index, item } = props;
  const { t } = useI18n();
  const { minutes, canChange } = useShownMinutes(playlists, index, item);
  const update = (changes: Partial<PlaylistItemData>) =>
    playlists.updateEditingPlaylistItem(index, {
      ...item,
      ...changes,
    } as PlaylistItemData);

  return (
    <>
      <div className="sb-pe-reading-time">
        <span id={`sb-pe-reading-time-${index}`}>
          {t("playlist-editor-reading-time", { defaultValue: "Reading time" })}
        </span>
        <div
          className="sb-pe-stepper"
          role="group"
          aria-labelledby={`sb-pe-reading-time-${index}`}
        >
          <button
            type="button"
            className="sb-pe-stepper-button"
            aria-label={t("playlist-editor-less-time", {
              defaultValue: "Less time",
            })}
            disabled={!canChange || minutes <= 1}
            onClick={() => update({ minutes: Math.max(1, minutes - 1) })}
          >
            −
          </button>
          <span aria-live="polite">
            {stepMinutesLabel(minutes, item.minutes == null, t)}
          </span>
          <button
            type="button"
            className="sb-pe-stepper-button"
            aria-label={t("playlist-editor-more-time", {
              defaultValue: "More time",
            })}
            disabled={!canChange || minutes >= MAX_STEP_MINUTES}
            onClick={() => update({ minutes: minutes + 1 })}
          >
            +
          </button>
        </div>
      </div>
    </>
  );
}
