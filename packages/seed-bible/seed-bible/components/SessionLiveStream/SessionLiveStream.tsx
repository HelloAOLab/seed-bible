import "./SessionLiveStream.css";
import { useI18n } from "../../i18n/I18nManager";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import type { BibleReadingSession } from "../../managers/SessionsManager";
import { liveSessionThumbnail } from "../../managers/BrandingLiveSessionsManager";
import { isPlayableVideo } from "../../managers/resolveLinkMedia";
import { Button } from "../Button/Button";
import { MaterialIcon } from "../icons";

/**
 * Plays the session's livestream in the reader's video player, as a video
 * found in Discover plays. Only for a link that player can show (YouTube,
 * Vimeo, a video file); anything else opens in a new tab instead.
 */
function playStream(
  state: SeedBibleState,
  streamUrl: string,
  title: string
): void {
  state.discover.openMedia({ title, media: { url: streamUrl } });
}

/** Whether the session's stream is the video in the reader's player, and if it's playing. */
function streamPlayback(
  state: SeedBibleState,
  streamUrl: string
): "playing" | "paused" | null {
  const video = state.discover.inlineVideo.value;
  if (video?.url !== streamUrl) {
    return null;
  }
  return state.discover.inlineVideoPaused.value ? "paused" : "playing";
}

/**
 * "Watch the stream" for a stream link: `onWatch` plays it in the reader's
 * video player, when that player can show it. A link it can't show (or with
 * no `onWatch`) opens in a new tab instead. Nothing without a link.
 */
export function WatchStreamButton(props: {
  session: { title: string | null; streamUrl: string | null };
  onWatch?: (session: { title: string; streamUrl: string }) => void;
  variant?: "ghost" | "secondary";
  className?: string;
}) {
  const { session, onWatch, variant = "ghost", className } = props;
  const { t } = useI18n();
  const { streamUrl } = session;
  if (!streamUrl) {
    return null;
  }
  const label = t("session-watch-stream", { defaultValue: "Watch the stream" });
  if (!onWatch || !isPlayableVideo(streamUrl)) {
    return (
      <Button
        variant={variant}
        size="sm"
        icon="live_tv"
        className={className}
        href={streamUrl}
        target="_blank"
        rel="noopener noreferrer"
      >
        {label}
      </Button>
    );
  }
  return (
    <Button
      variant={variant}
      size="sm"
      icon="live_tv"
      className={className}
      onClick={() =>
        onWatch({
          title:
            session.title ||
            t("session-live-stream", { defaultValue: "Live stream" }),
          streamUrl,
        })
      }
    >
      {label}
    </Button>
  );
}

/**
 * The button that watches the livestream the host linked to the session,
 * when there is one: in the reader's video player when it can play there,
 * otherwise in a new tab.
 */
export function SessionStreamButton(props: {
  state: SeedBibleState;
  session: BibleReadingSession;
  className?: string;
  /** Runs when the stream starts playing in the reader. */
  onPlay?: () => void;
}) {
  const { state, session, className, onPlay } = props;
  return (
    <WatchStreamButton
      session={session.options.value}
      className={className}
      onWatch={({ title, streamUrl }) => {
        playStream(state, streamUrl, title);
        onPlay?.();
      }}
    />
  );
}

/**
 * The session's livestream, featured at the top of the Discover panel for
 * everyone in the session: a video-like picture with a play button that
 * starts it in the reader's video player, or opens it in a new tab when it
 * can't play there. Nothing when the session has no stream.
 */
export function SessionLiveStreamFeature(props: {
  state: SeedBibleState;
  session: BibleReadingSession;
  className?: string;
}) {
  const { state, session, className } = props;
  const { t } = useI18n();
  const { streamUrl, title } = session.options.value;
  if (!streamUrl) {
    return null;
  }
  const thumbnailUrl = liveSessionThumbnail(session.options.value);
  const heading = t("session-live-stream", { defaultValue: "Live stream" });
  const name = title ?? heading;
  const playsHere = isPlayableVideo(streamUrl);
  const playback = playsHere ? streamPlayback(state, streamUrl) : null;

  const poster = (
    <>
      {thumbnailUrl && (
        <img
          className="sb-session-live-stream-image"
          src={thumbnailUrl}
          alt=""
        />
      )}
      <span className="sb-session-live-stream-badge" aria-hidden="true">
        {t("session-live-stream-badge", { defaultValue: "Live" })}
      </span>
      {playback === "playing" ? (
        <span className="sb-session-live-stream-playing">
          <MaterialIcon aria-hidden="true">graphic_eq</MaterialIcon>
          {t("session-live-stream-playing", { defaultValue: "Playing" })}
        </span>
      ) : (
        <span className="sb-session-live-stream-play" aria-hidden="true">
          <MaterialIcon>
            {playsHere ? "play_arrow" : "open_in_new"}
          </MaterialIcon>
        </span>
      )}
    </>
  );

  return (
    <section
      className={["sb-session-live-stream", className]
        .filter(Boolean)
        .join(" ")}
      aria-label={heading}
    >
      {playsHere ? (
        <button
          type="button"
          className="sb-session-live-stream-poster"
          aria-label={t("session-live-stream-play", {
            defaultValue: "Play {{title}}",
            title: name,
          })}
          aria-pressed={playback === "playing"}
          onClick={() => playStream(state, streamUrl, name)}
        >
          {poster}
        </button>
      ) : (
        <a
          className="sb-session-live-stream-poster"
          href={streamUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={t("session-live-stream-open", {
            defaultValue: "Open {{title}} in a new tab",
            title: name,
          })}
        >
          {poster}
        </a>
      )}
      <div className="sb-session-live-stream-text">
        <span className="sb-session-live-stream-eyebrow">{heading}</span>
        <span className="sb-session-live-stream-title" dir="auto">
          {name}
        </span>
      </div>
    </section>
  );
}
