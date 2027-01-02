import "./PlaylistLinkContent.css";
import { useI18n } from "../../i18n/I18nContext";
import { resolveLinkMedia } from "../../managers/resolveLinkMedia";
import type { LinkPreview } from "../../managers/linkPreview";
import { safeImageUrl } from "../../managers/safeImageUrl";
import { Button } from "../Button/Button";
import { useEffect, useRef } from "preact/hooks";
import {
  embedProvider,
  pauseEmbed,
  useEmbedMessages,
  withEmbedPlayback,
  withVideoStart,
} from "./embedPlayback";

/**
 * Renders a playlist link item based on what its URL points at (see
 * {@link resolveLinkMedia}): a direct video file plays in a `<video>` element,
 * a known video site (YouTube, Vimeo) embeds in an `<iframe>`, and anything
 * else shows the URL with a prominent "Open" button that opens a new tab.
 *
 * When the author checked "embed", any URL that isn't already a video or a
 * known video site is shown in an `<iframe>` instead of an "Open" link. Video
 * detection still takes precedence, so ticking embed never changes how a
 * recognized video renders.
 *
 * A plain link with a stored `preview` shows the page's image, title, and
 * description above the "Open" button, so the reader can see where it goes.
 *
 * For a video, `autoplay` and `startAt` (seconds) control how it starts, and
 * `onTimeUpdate` reports its position while it plays: always for a video
 * file, for YouTube when YouTube answers, and not for Vimeo. Setting `paused`
 * pauses it where it is (YouTube and Vimeo when they answer), and changing
 * `pauseRequest` while paused sends the pause again, for a player started
 * since without the page hearing of it. `onPlay` runs whenever it starts or
 * resumes playing, and `onPause` whenever it's paused before the end, by the
 * page or by the player's own controls.
 */
export function PlaylistLinkContent(props: {
  url: string;
  title?: string;
  embed?: boolean;
  preview?: LinkPreview;
  autoplay?: boolean;
  startAt?: number;
  onTimeUpdate?: (seconds: number) => void;
  paused?: boolean;
  pauseRequest?: number;
  onPlay?: () => void;
  onPause?: () => void;
}) {
  const { t } = useI18n();
  const media = resolveLinkMedia(props.url);
  const provider = media.kind === "embed" ? embedProvider(media.url) : null;
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  useEmbedMessages(iframeRef, provider, {
    onTime: props.onTimeUpdate,
    onPlay: props.onPlay,
    onPause: props.onPause,
  });

  const { paused, pauseRequest } = props;
  useEffect(() => {
    if (!paused) return;
    const video = videoRef.current;
    if (video && !video.paused) video.pause();
    const iframe = iframeRef.current;
    if (iframe && provider) pauseEmbed(iframe, provider);
  }, [paused, pauseRequest, provider]);

  if (media.kind === "video") {
    const { onTimeUpdate, onPlay, onPause } = props;
    return (
      <div className="sb-play-playlist-content-embed">
        <video
          ref={videoRef}
          className="sb-play-playlist-content-video"
          src={withVideoStart(media.url, props.startAt)}
          controls
          autoPlay={props.autoplay}
          playsInline
          onTimeUpdate={
            onTimeUpdate
              ? (event) => onTimeUpdate(event.currentTarget.currentTime)
              : undefined
          }
          onPlay={onPlay}
          onPause={
            onPause
              ? (event) => {
                  // A video that plays to its end pauses too; that isn't one.
                  if (!event.currentTarget.ended) onPause();
                }
              : undefined
          }
        />
      </div>
    );
  }

  if (media.kind === "embed" || (media.kind === "link" && props.embed)) {
    return (
      <div className="sb-play-playlist-content-embed">
        <iframe
          ref={iframeRef}
          className="sb-play-playlist-content-iframe"
          src={
            media.kind === "embed"
              ? withEmbedPlayback(media.url, {
                  autoplay: props.autoplay,
                  startAt: props.startAt,
                  enableMessages:
                    !!props.onTimeUpdate ||
                    !!props.onPlay ||
                    !!props.onPause ||
                    props.paused !== undefined,
                })
              : media.url
          }
          allow="autoplay; encrypted-media; web-share; fullscreen"
          referrerPolicy="strict-origin-when-cross-origin"
          allowFullScreen
          title={props.title?.trim() || props.url}
        />
      </div>
    );
  }

  // An audio file's preview can be only its length, with nothing to show.
  const preview =
    props.preview?.title ||
    props.preview?.description ||
    props.preview?.imageUrl
      ? props.preview
      : undefined;
  const imageUrl = safeImageUrl(preview?.imageUrl);

  return (
    <div className="sb-play-playlist-content-link-wrapper">
      {preview ? (
        <div className="sb-play-playlist-link-preview">
          {imageUrl ? (
            <img
              className="sb-play-playlist-link-preview-image"
              src={imageUrl}
              alt={preview.imageAlt ?? ""}
              loading="lazy"
              referrerPolicy="no-referrer"
            />
          ) : null}
          {preview.siteName ? (
            <div className="sb-play-playlist-link-preview-site" dir="auto">
              {preview.siteName}
            </div>
          ) : null}
          {preview.title ? (
            <div className="sb-play-playlist-link-preview-title" dir="auto">
              {preview.title}
            </div>
          ) : null}
          {preview.description ? (
            <p className="sb-play-playlist-link-preview-description" dir="auto">
              {preview.description}
            </p>
          ) : null}
        </div>
      ) : null}
      <a
        className="sb-play-playlist-content-link"
        href={props.url}
        target="_blank"
        rel="noopener noreferrer"
        dir="auto"
      >
        {props.url}
      </a>
      <Button
        variant="primary"
        className="sb-play-playlist-open-button"
        href={props.url}
        target="_blank"
      >
        {t("open-link", { defaultValue: "Open" })}
      </Button>
    </div>
  );
}
