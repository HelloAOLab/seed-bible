import "./SessionQRCode.css";
import { useSignal, type Signal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import QRCode from "qrcode";
import { useI18n } from "../../i18n/I18nManager";
import { download } from "../../app/utils";
import type { ModalManager } from "../../managers/ModalManager";

const QR_RENDER_SIZE = 512;
const QR_FILE_NAME = "seed-bible-session-qr.png";

/**
 * What the code links to, which only changes the wording: a session invites
 * people to join it, a playlist or reading plan just opens.
 */
export type QRCodeKind =
  | "session"
  | "playlist"
  | "readingPlan"
  | "extension"
  | "profile"
  | "customization";

/**
 * Generates a PNG data URL for the given link. `dataUrl` stays null until
 * generation finishes; `failed` flips on if the link can't be encoded.
 */
function useQRCodeDataUrl(url: string): {
  dataUrl: Signal<string | null>;
  failed: Signal<boolean>;
} {
  const dataUrl = useSignal<string | null>(null);
  const failed = useSignal(false);

  useEffect(() => {
    let cancelled = false;
    // Always dark-on-white regardless of theme: many scanners can't read an
    // inverted (light-on-dark) code.
    QRCode.toDataURL(url, {
      width: QR_RENDER_SIZE,
      margin: 1,
      errorCorrectionLevel: "M",
      color: { dark: "#000000", light: "#ffffff" },
    })
      .then((result) => {
        if (cancelled) return;
        dataUrl.value = result;
        failed.value = false;
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        console.error("Failed to generate session QR code.", error);
        failed.value = true;
      });
    return () => {
      cancelled = true;
    };
  }, [url]);

  return { dataUrl, failed };
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [header = "", base64 = ""] = dataUrl.split(",");
  const type = /^data:([^;]+)/.exec(header)?.[1] ?? "image/png";
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type });
}

async function saveQRCodeImage(dataUrl: string) {
  const blob = dataUrlToBlob(dataUrl);
  try {
    const file = new File([blob], QR_FILE_NAME, { type: blob.type });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file] });
      return;
    }
  } catch (error) {
    // The user dismissing the share sheet isn't a failure worth a download.
    if (error instanceof DOMException && error.name === "AbortError") return;
    console.error("Failed to share session QR code.", error);
  }
  download(blob, QR_FILE_NAME);
}

function SaveQRCodeButton(props: { dataUrl: string | null }) {
  const { t } = useI18n();
  const { dataUrl } = props;
  return (
    <button
      type="button"
      className="sb-session-qr-save"
      onClick={() => {
        if (dataUrl) void saveQRCodeImage(dataUrl);
      }}
      disabled={!dataUrl}
    >
      <span className="material-symbols-outlined" aria-hidden="true">
        ios_share
      </span>
      {t("session-qr-save-image", { defaultValue: "Save image" })}
    </button>
  );
}

function QRCodeErrorMessage(props: { kind: QRCodeKind }) {
  const { t } = useI18n();
  return (
    <span className="sb-session-qr-error" role="status">
      {props.kind === "playlist"
        ? t("playlist-qr-error", {
            defaultValue:
              "Couldn't generate a QR code. Copy the playlist link to share it instead.",
          })
        : props.kind === "readingPlan"
          ? t("reading-plan-qr-error", {
              defaultValue:
                "Couldn't generate a QR code. Copy the reading plan link to share it instead.",
            })
          : props.kind === "extension"
            ? t("extension-qr-error", {
                defaultValue:
                  "Couldn't generate a QR code. Copy the extension link to share it instead.",
              })
            : props.kind === "profile"
              ? t("profile-qr-error", {
                  defaultValue:
                    "Couldn't generate a QR code. Copy the profile link to share it instead.",
                })
              : props.kind === "customization"
                ? t("customization-qr-error", {
                    defaultValue:
                      "Couldn't generate a QR code. Copy the Custom Branding link to share it instead.",
                  })
                : t("session-qr-error", {
                    defaultValue:
                      "Couldn't generate a QR code. Copy the session link to share it instead.",
                  })}
    </span>
  );
}

function useQRCodeLabels(kind: QRCodeKind) {
  const { t } = useI18n();
  if (kind === "playlist") {
    return {
      subtitle: t("playlist-qr-subtitle", {
        defaultValue: "Let others scan to open this playlist.",
      }),
      alt: t("playlist-qr-alt", {
        defaultValue: "QR code to open this playlist",
      }),
      scan: t("link-qr-scan-to-open", { defaultValue: "Scan to open" }),
      description: t("playlist-qr-scan-description", {
        defaultValue: "Opens this playlist on their phone.",
      }),
    };
  }
  if (kind === "readingPlan") {
    return {
      subtitle: t("reading-plan-qr-subtitle", {
        defaultValue: "Let others scan to open this reading plan.",
      }),
      alt: t("reading-plan-qr-alt", {
        defaultValue: "QR code to open this reading plan",
      }),
      scan: t("link-qr-scan-to-open", { defaultValue: "Scan to open" }),
      description: t("reading-plan-qr-scan-description", {
        defaultValue: "Opens this reading plan on their phone.",
      }),
    };
  }
  if (kind === "extension") {
    return {
      subtitle: t("extension-qr-subtitle", {
        defaultValue: "Let others scan to install this extension.",
      }),
      alt: t("extension-qr-alt", {
        defaultValue: "QR code to install this extension",
      }),
      scan: t("link-qr-scan-to-open", { defaultValue: "Scan to open" }),
      description: t("extension-qr-scan-description", {
        defaultValue: "Offers to install this extension on their phone.",
      }),
    };
  }
  if (kind === "profile") {
    return {
      subtitle: t("profile-qr-subtitle", {
        defaultValue: "Let others scan to open this profile.",
      }),
      alt: t("profile-qr-alt", {
        defaultValue: "QR code to open this profile",
      }),
      scan: t("link-qr-scan-to-open", { defaultValue: "Scan to open" }),
      description: t("profile-qr-scan-description", {
        defaultValue: "Opens this profile on their phone.",
      }),
    };
  }
  if (kind === "customization") {
    return {
      subtitle: t("customization-qr-subtitle", {
        defaultValue: "Let others scan to open this Custom Branding.",
      }),
      alt: t("customization-qr-alt", {
        defaultValue: "QR code to open this Custom Branding",
      }),
      scan: t("link-qr-scan-to-open", { defaultValue: "Scan to open" }),
      description: t("customization-qr-scan-description", {
        defaultValue: "Opens this Custom Branding on their phone.",
      }),
    };
  }
  return {
    subtitle: t("session-qr-subtitle", {
      defaultValue: "Let others scan to join this session.",
    }),
    alt: t("session-qr-alt", {
      defaultValue: "QR code to join this session",
    }),
    scan: t("session-qr-scan-to-join", { defaultValue: "Scan to join" }),
    description: t("session-qr-scan-description", {
      defaultValue: "Opens this passage, in this session, on their phone.",
    }),
  };
}

/**
 * Opens a modal with a large version of the QR code, for when the small one
 * is hard to scan from across a room.
 */
export function openSessionQRCodeModal(
  modals: ModalManager,
  url: string,
  kind: QRCodeKind = "session"
) {
  modals.openModal({
    id: `session-qr-${url}`,
    title:
      kind === "session"
        ? { key: "session-qr-modal-title", defaultValue: "Scan to join" }
        : { key: "link-qr-scan-to-open", defaultValue: "Scan to open" },
    content: () => <SessionQRCodeLarge url={url} kind={kind} />,
  });
}

function SessionQRCodeLarge(props: { url: string; kind: QRCodeKind }) {
  const labels = useQRCodeLabels(props.kind);
  const { dataUrl, failed } = useQRCodeDataUrl(props.url);

  if (failed.value) {
    return <QRCodeErrorMessage kind={props.kind} />;
  }

  return (
    <div className="sb-session-qr-large">
      <div className="sb-session-qr-large-code">
        {dataUrl.value && <img src={dataUrl.value} alt={labels.alt} />}
      </div>
      <span className="sb-session-qr-card-description">
        {labels.description}
      </span>
      <SaveQRCodeButton dataUrl={dataUrl.value} />
    </div>
  );
}

/**
 * Card that shows a scannable QR code for a session or playlist link, so
 * people together in person can open it without typing or sending the URL.
 * Tapping the code opens a large version of it.
 */
export function SessionQRCode(props: {
  url: string;
  modals: ModalManager;
  kind?: QRCodeKind;
}) {
  const { url, modals } = props;
  const kind = props.kind ?? "session";
  const { t } = useI18n();
  const labels = useQRCodeLabels(kind);
  const { dataUrl, failed } = useQRCodeDataUrl(url);

  return (
    <div className="sb-session-qr">
      <div className="sb-session-qr-heading">
        <span className="sb-session-qr-title">
          {t("session-qr-title", { defaultValue: "Share via QR" })}
        </span>
        <span className="sb-session-qr-subtitle">{labels.subtitle}</span>
      </div>
      {failed.value ? (
        <QRCodeErrorMessage kind={kind} />
      ) : (
        <div className="sb-session-qr-card">
          <button
            type="button"
            className="sb-session-qr-code"
            onClick={() => openSessionQRCodeModal(modals, url, kind)}
            disabled={!dataUrl.value}
            aria-label={t("session-qr-enlarge", {
              defaultValue: "Show a larger QR code",
            })}
          >
            {dataUrl.value && <img src={dataUrl.value} alt={labels.alt} />}
            <span
              className="sb-session-qr-enlarge-icon material-symbols-outlined"
              aria-hidden="true"
            >
              open_in_full
            </span>
          </button>
          <div className="sb-session-qr-info">
            <span className="sb-session-qr-card-title">{labels.scan}</span>
            <span className="sb-session-qr-card-description">
              {labels.description}
            </span>
            <SaveQRCodeButton dataUrl={dataUrl.value} />
          </div>
        </div>
      )}
    </div>
  );
}
