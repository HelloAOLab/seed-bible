import "./InlineVideoPanel.css";
import { useState } from "preact/hooks";
import { useI18n } from "../../i18n/I18nManager";
import type { DiscoverInlineVideo } from "../../managers/DiscoverManager";
import { resolveLinkMedia } from "../../managers/resolveLinkMedia";
import { CloseButton } from "../CloseButton/CloseButton";
import { PlaylistLinkContent } from "../PlaylistLinkContent/PlaylistLinkContent";

/**
 * How far into each playing video the reader got. The player is rebuilt when
 * it moves to another part of the page (a phone turned sideways switches the
 * reader's layout), and this lets the new one carry on from the same moment.
 * Keyed by the video object, so playing it again after closing starts over.
 */
const resumePositions = new WeakMap<DiscoverInlineVideo, number>();

/**
 * The reader's inline video player: a discovered video playing beside the
 * scripture (or above it on an upright phone) instead of in a modal, so the
 * reader can follow along in the text while it plays. BibleReader decides
 * where it sits; this only draws the title row and the player.
 */
export function InlineVideoPanel(props: {
  video: DiscoverInlineVideo;
  onClose: () => void;
  /** Paused for the reader (see `DiscoverManager.inlineVideoPaused`). */
  paused?: boolean;
  /** Runs whenever the video starts or resumes playing. */
  onPlay?: () => void;
}) {
  const { video, onClose, paused, onPlay } = props;
  const { t } = useI18n();
  // Read once: the position keeps updating while this player plays, and
  // feeding it back into the player's URL would reload it. A player drawn
  // again while paused (its tab came back on screen) waits for a press.
  const [startAt] = useState(() => resumePositions.get(video));
  const [autoplay] = useState(() => !paused);
  const isVideo = resolveLinkMedia(video.url).kind !== "link";

  return (
    <section className="sb-inline-video" aria-label={video.title}>
      <div className="sb-inline-video-header">
        <div className="sb-inline-video-heading">
          <span className="sb-inline-video-title" dir="auto">
            {video.title}
          </span>
          {video.author ? (
            <span className="sb-inline-video-author" dir="auto">
              {video.author}
            </span>
          ) : null}
        </div>
        <CloseButton
          className="sb-inline-video-close"
          label={t("close-video", { defaultValue: "Close video" })}
          onClose={onClose}
        />
      </div>
      <div className={isVideo ? "sb-inline-video-frame" : undefined}>
        <PlaylistLinkContent
          url={video.url}
          title={video.title}
          autoplay={autoplay}
          startAt={startAt}
          onTimeUpdate={(seconds) => resumePositions.set(video, seconds)}
          paused={paused}
          onPlay={onPlay}
        />
      </div>
    </section>
  );
}
