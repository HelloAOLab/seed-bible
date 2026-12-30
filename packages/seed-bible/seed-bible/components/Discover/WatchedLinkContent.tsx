import type { DiscoverMedia } from "../../managers/DiscoverManager";
import { PlaylistLinkContent } from "../PlaylistLinkContent/PlaylistLinkContent";
import { useWatchTime } from "./useWatchTime";

/** Discovered media in a pop-up, reporting how long its video is watched. */
export function WatchedLinkContent(props: {
  url: string;
  title: string;
  onWatched: NonNullable<DiscoverMedia["onWatched"]>;
}) {
  const onTimeUpdate = useWatchTime(props.onWatched);
  return (
    <PlaylistLinkContent
      url={props.url}
      title={props.title}
      onTimeUpdate={onTimeUpdate}
    />
  );
}
