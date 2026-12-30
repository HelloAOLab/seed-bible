import "./ExtensionPlaylistLinksDialog.css";
import { useI18n } from "../../i18n";
import { Button } from "../Button/Button";

export interface PlaylistLinkToConfirm {
  title?: string;
  url: URL;
}

/**
 * Asks the user before an extension saves links into one of their playlists,
 * which everyone they share it with would then see. Each link is shown in
 * full, with its host picked out: the part an extension can't disguise.
 */
export function ExtensionPlaylistLinksDialog({
  extensionTitle,
  playlistTitle,
  links,
  onAnswer,
}: {
  extensionTitle: string;
  playlistTitle: string | null;
  links: PlaylistLinkToConfirm[];
  onAnswer: (allowed: boolean) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="sb-confirm-delete">
      <p className="sb-confirm-delete-message">
        {t("extension-playlist-links-intro", {
          name: extensionTitle,
          playlist: playlistTitle ?? t("untitled-playlist"),
          count: links.length,
        })}
      </p>
      <ul className="sb-extension-playlist-links">
        {links.map(({ title, url }, index) => (
          <li key={index} className="sb-extension-playlist-link">
            {title && (
              <span className="sb-extension-playlist-link-title">{title}</span>
            )}
            <span className="sb-extension-playlist-link-url">
              {`${url.protocol}//`}
              <span className="sb-extension-playlist-link-host">
                {url.host}
              </span>
              {`${url.pathname}${url.search}${url.hash}`}
            </span>
          </li>
        ))}
      </ul>
      <div className="sb-confirm-delete-actions">
        <Button
          variant="ghost"
          size="lg"
          shape="pill"
          className="sb-extension-consent-cancel"
          onClick={() => onAnswer(false)}
        >
          {t("cancel")}
        </Button>
        <Button
          variant="primary"
          size="lg"
          shape="pill"
          className="sb-extension-consent-allow"
          onClick={() => onAnswer(true)}
        >
          {t("extension-playlist-links-save")}
        </Button>
      </div>
    </div>
  );
}
