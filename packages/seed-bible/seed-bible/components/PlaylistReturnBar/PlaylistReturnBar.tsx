import "../SessionGroupBar/SessionGroupBar.css";
import "./PlaylistReturnBar.css";
import type { PlayingState } from "../../managers/PlaylistManager";
import { useI18n } from "../../i18n/I18nManager";
import { MaterialIcon } from "../icons";
import { playlistItemLabel } from "../playlistItemLabel";

/**
 * Row along the top of the reader toolbar while a link (a footnote, a
 * cross-reference, a note's link) has taken a playing playlist's reader away
 * from its step. The whole row takes the reader back to the step. It sits
 * where the shared session's "Group is on …" row does, and looks like it.
 * Where there's no toolbar to ride on (a minimal embed on a wide screen) it
 * sits atop the chapter instead (`inline`). Renders nothing while the reader
 * is on the step.
 */
export function PlaylistReturnBar({
  playing,
  resolveBookName,
  layout,
}: {
  playing: PlayingState;
  resolveBookName: (bookId: string) => string;
  layout: "mobile" | "desktop" | "inline";
}) {
  const { t, isRtl } = useI18n();
  if (!playing.awayFromStep.value) {
    return null;
  }
  const step = playing.currentItem.value;
  return (
    <button
      type="button"
      className={`sb-session-group-bar sb-session-group-bar-${layout} sb-playlist-return-bar`}
      dir={isRtl ? "rtl" : "ltr"}
      onClick={() => void playing.returnToStep()}
    >
      <MaterialIcon
        className="rtl-mirror sb-playlist-return-bar-icon"
        aria-hidden="true"
      >
        undo
      </MaterialIcon>
      <span className="sb-playlist-return-bar-text">
        <span className="sb-session-group-bar-label">
          {t("playlist-return-to-step", {
            defaultValue: "Go back to where you were",
          })}
        </span>
        {step && (
          <span className="sb-session-group-bar-request-subtitle sb-playlist-return-bar-step">
            {playlistItemLabel(step, t, resolveBookName)}
          </span>
        )}
      </span>
      <MaterialIcon
        className="rtl-mirror sb-playlist-return-bar-chevron"
        aria-hidden="true"
      >
        chevron_right
      </MaterialIcon>
    </button>
  );
}
