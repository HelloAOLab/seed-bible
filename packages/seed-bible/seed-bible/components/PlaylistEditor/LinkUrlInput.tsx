import { useEffect, useRef, useState } from "preact/hooks";
import { useI18n } from "../../i18n/I18nManager";
import type { LinkPreview } from "../../managers/linkPreview";
import { resolveLinkMedia } from "../../managers/resolveLinkMedia";
import { safeImageUrl } from "../../managers/safeImageUrl";
import { TextInput } from "../TextField/TextField";
import { PeIcon } from "./editorControls";

/** How long typing in the link field waits before the step takes the link. */
const LINK_COMMIT_DELAY_MS = 400;

/**
 * The address box of a step's link or video, with what the link turned out
 * to be under it (its thumbnail and title once the preview is in) or why it
 * won't do. Typing is handed to `onCommit` once it pauses, trimmed.
 */
export function LinkUrlInput(props: {
  id: string;
  /** The link the step holds now. */
  url: string;
  /** The stored preview of `url`. */
  preview?: LinkPreview;
  /** A video must be a YouTube or Vimeo link, or a video file. */
  video: boolean;
  /** Ids of hints for the box, beside its own error message. */
  describedBy?: string;
  autoFocus?: boolean;
  onCommit: (url: string) => void;
}) {
  const { id, preview, video, describedBy, autoFocus, onCommit } = props;
  const { t } = useI18n();
  const [url, setUrl] = useState(props.url);
  const commitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (commitTimer.current) clearTimeout(commitTimer.current);
    },
    []
  );

  const trimmed = url.trim();
  const parses = URL.canParse(trimmed);
  const media = parses ? resolveLinkMedia(trimmed) : null;
  const looksRight =
    parses && (!video || media?.kind === "embed" || media?.kind === "video");
  // The preview describes the link the step holds, not one still being typed.
  const previewed = video && parses && trimmed === props.url;
  const thumb = safeImageUrl(preview?.imageUrl);
  const errorId = `${id}-error`;

  return (
    <>
      <TextInput
        id={id}
        type="url"
        value={url}
        autoFocus={autoFocus}
        invalid={!!trimmed && !looksRight}
        aria-describedby={
          [describedBy, trimmed && !looksRight ? errorId : undefined]
            .filter(Boolean)
            .join(" ") || undefined
        }
        placeholder={t("playlist-editor-video-link-placeholder", {
          defaultValue: "https://youtube.com/watch?v=…",
        })}
        onValueInput={(value) => {
          setUrl(value);
          if (commitTimer.current) clearTimeout(commitTimer.current);
          commitTimer.current = setTimeout(() => {
            onCommit(value.trim());
          }, LINK_COMMIT_DELAY_MS);
        }}
      />
      {trimmed && looksRight ? (
        <div className="sb-pe-link-check">
          <span
            className="sb-pe-link-thumb"
            style={thumb ? { backgroundImage: `url("${thumb}")` } : undefined}
          >
            <PeIcon name="play" />
          </span>
          {/* What the link is: its title and who made it, once the preview
              is in; until then, the link itself. */}
          <span className="sb-pe-link-check-text">
            <span className="sb-pe-link-check-title" dir="auto">
              {(previewed && preview?.title) || trimmed}
            </span>
            {previewed && preview?.author ? (
              <span className="sb-pe-link-check-url" dir="auto">
                {preview.author}
              </span>
            ) : null}
          </span>
        </div>
      ) : trimmed ? (
        <p id={errorId} className="sb-pe-error" role="alert">
          {video
            ? t("playlist-editor-video-link-invalid", {
                defaultValue: "That isn't a YouTube or Vimeo link.",
              })
            : t("playlist-editor-link-invalid", {
                defaultValue: "That isn't a web address.",
              })}
        </p>
      ) : null}
    </>
  );
}
