import { signal } from "@preact/signals";
import { useId, useMemo } from "preact/hooks";
import { useI18n } from "../../i18n";
import { Button } from "../Button/Button";
import { MaterialIcon } from "../icons";
import "./ExternalEmbedPane.css";

/**
 * The extension never receives this frame or a channel to it. A sandboxed
 * intermediate document gives the browser a per-pane frame-src policy, so a
 * redirect cannot silently load a site other than the one the reader chose.
 * Serialize with the DOM so query parameters and titles stay attribute data.
 */
function embedDocument(url: URL, title: string) {
  const policy = document.createElement("meta");
  policy.httpEquiv = "Content-Security-Policy";
  policy.content = `default-src 'none'; frame-src ${url.origin}; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'`;
  const frame = document.createElement("iframe");
  frame.title = title;
  frame.setAttribute("sandbox", "allow-scripts");
  frame.setAttribute("credentialless", "");
  frame.setAttribute("referrerpolicy", "no-referrer");
  frame.src = url.href;
  return `<!doctype html>${policy.outerHTML}<style>body{margin:0}iframe{display:block;border:0;width:100%;height:100vh}</style>${frame.outerHTML}`;
}

export function ExternalEmbedPane({
  url,
  title,
  takeAutoLoad,
}: {
  url: URL;
  title: string;
  takeAutoLoad: () => boolean;
}) {
  const { t } = useI18n();
  const originId = useId();
  const page = useMemo(
    () => signal(takeAutoLoad() ? embedDocument(url, title) : null),
    []
  );
  return (
    <div className="sb-external-embed">
      <div className="sb-external-embed-origin">
        <MaterialIcon aria-hidden="true">public</MaterialIcon>
        <bdi id={originId} dir="ltr">
          {url.origin}
        </bdi>
      </div>
      {page.value ? (
        <iframe
          aria-describedby={originId}
          title={title}
          sandbox="allow-scripts"
          allow="camera 'none'; microphone 'none'; geolocation 'none'; fullscreen 'none'; payment 'none'; display-capture 'none'; clipboard-read 'none'; clipboard-write 'none'"
          referrerPolicy="no-referrer"
          srcDoc={page.value}
        />
      ) : (
        <div className="sb-external-embed-prompt">
          <p>{t("extension-embed-notice")}</p>
          <Button
            aria-describedby={originId}
            size="lg"
            variant="primary"
            onClick={() => {
              page.value = embedDocument(url, title);
            }}
          >
            {t("extension-embed-open")}
          </Button>
        </div>
      )}
    </div>
  );
}
