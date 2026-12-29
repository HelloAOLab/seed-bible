import { useI18n } from "../../i18n/I18nManager";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import type { BibleReadingSession } from "../../managers/SessionsManager";
import { isPlayableVideo } from "../../managers/resolveLinkMedia";
import { Button } from "../Button/Button";

/** Plays a livestream in the reader's video player, as a video found in Discover plays. */
function playStream(
  state: SeedBibleState,
  streamUrl: string,
  title: string
): void {
  state.discover.openMedia({ title, media: { url: streamUrl } });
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
