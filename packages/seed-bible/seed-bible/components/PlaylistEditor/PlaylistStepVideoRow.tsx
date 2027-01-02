import { useRef } from "preact/hooks";
import { useI18n } from "../../i18n/I18nManager";
import type { PlaylistItemData } from "../../managers/PlaylistManager";
import { isPlayableVideo } from "../../managers/resolveLinkMedia";
import { MaterialIcon } from "../icons";
import { Button } from "../Button/Button";
import { LinkUrlInput } from "./LinkUrlInput";

/**
 * For the rows' headings: pressing one leaves focus in the link box until the
 * click lands. Leaving the box saves its link, which adds Remove video and
 * pushes the headings up the bottom-anchored sheet mid-press, so the click
 * would miss the heading it began on.
 */
export const keepLinkBoxFocus = (event: MouseEvent) => event.preventDefault();

type StepVideo = NonNullable<
  Extract<PlaylistItemData, { type: "bible-verse" }>["video"]
>;

/**
 * The video row under a scripture step's note, built as the note's row is:
 * collapsed, it reads "Add video" or the video's title, and says so when the
 * link can't play; opened, it edits the link, with Remove video at the bottom
 * once there's one.
 */
export function PlaylistStepVideoRow(props: {
  video: StepVideo | undefined;
  /** The step's passages, for the row's name. */
  passage: string;
  open: boolean;
  onToggle: () => void;
  /** Handed each link typed, trimmed ("" once cleared). */
  onLink: (url: string) => void;
  onRemove: () => void;
  /** See `LinkUrlInput`'s `holdPending`. */
  holdPendingLink?: (flush: () => void) => () => void;
}) {
  const { video, passage, open, onToggle, onLink, onRemove, holdPendingLink } =
    props;
  const { t } = useI18n();
  const discardPendingLink = useRef<(() => void) | null>(null);
  const unplayable = !!video && !isPlayableVideo(video.url);

  return (
    <section
      className={`sb-pe-step-row sb-pe-step-video-row${
        open ? " sb-pe-step-row--open" : ""
      }`}
      aria-label={t("playlist-scripture-video-aria", {
        defaultValue: "Video on {{passage}}",
        passage,
      })}
    >
      <div className="sb-scripture-note-sheet-bar">
        <button
          type="button"
          className="sb-scripture-note-sheet-header"
          aria-expanded={open}
          onMouseDown={keepLinkBoxFocus}
          onClick={onToggle}
        >
          <MaterialIcon className="sb-scripture-note-sheet-icon">
            smart_display
          </MaterialIcon>
          {video && unplayable && !open ? (
            <span className="sb-pe-step-row-heading">
              <span className="sb-scripture-note-title" dir="auto">
                {video.url}
              </span>
              <span className="sb-pe-step-row-error">
                {t("playlist-editor-video-link-invalid", {
                  defaultValue: "That isn't a YouTube or Vimeo link.",
                })}
              </span>
            </span>
          ) : (
            <span className="sb-scripture-note-title" dir="auto">
              {video
                ? video.preview?.title || video.url
                : t("playlist-editor-video-add", { defaultValue: "Add video" })}
            </span>
          )}
          <MaterialIcon className="sb-scripture-note-sheet-chevron">
            {open ? "expand_more" : "expand_less"}
          </MaterialIcon>
        </button>
      </div>
      {open ? (
        <div className="sb-scripture-note-body sb-pe sb-pe-note-sheet-body">
          <div className="sb-pe-field">
            <div className="sb-pe-field-head">
              <label
                className="sb-pe-field-label"
                htmlFor="sb-pe-note-sheet-video"
              >
                {t("playlist-editor-video-link", {
                  defaultValue: "Video link",
                })}
              </label>
              <span
                id="sb-pe-note-sheet-video-hint"
                className="sb-pe-field-hint"
              >
                {t("playlist-editor-video-link-hint", {
                  defaultValue: "YouTube or Vimeo",
                })}
              </span>
            </div>
            <LinkUrlInput
              id="sb-pe-note-sheet-video"
              url={video?.url ?? ""}
              preview={video?.preview}
              video
              autoFocus={!video}
              describedBy="sb-pe-note-sheet-video-hint"
              onCommit={onLink}
              discardPendingRef={discardPendingLink}
              holdPending={holdPendingLink}
            />
          </div>
          {video ? (
            <Button
              variant="ghost"
              size="sm"
              tone="danger"
              className="sb-pe-note-remove sb-pe-video-remove"
              onClick={() => {
                discardPendingLink.current?.();
                onRemove();
              }}
            >
              {t("playlist-editor-video-remove", {
                defaultValue: "Remove video",
              })}
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
