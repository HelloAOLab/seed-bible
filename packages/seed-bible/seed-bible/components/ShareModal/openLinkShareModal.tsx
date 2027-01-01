import type { ModalManager } from "../../managers/ModalManager";
import type { AppState } from "../../managers/SeedBibleStateManager";
import type { BibleReadingSession } from "../../managers/SessionsManager";
import type { QRCodeKind } from "../SessionQRCode/SessionQRCode";
import { copyText } from "../../app/copyText";
import { CopyByHand } from "./CopyByHand";
import { ShareModal } from "./shareModal";

/**
 * Opens the reader's share sheet for something that has its own page, such as
 * a playlist or a reading plan: copy its link, the device share sheet, a QR
 * code of the link, and starting a new live session.
 */
export function openLinkShareModal(options: {
  id: string;
  modals: ModalManager;
  app: AppState;
  url: string;
  /** Title handed to the device share sheet. */
  title: string;
  /**
   * A message that goes with the link, both when copied and when shared. The
   * two are always handed over as one text: apps given them separately may
   * keep only the link.
   */
  text?: string;
  kind: QRCodeKind;
  /** Names what Copy puts on the clipboard, such as "Copy playlist link". */
  copyTitle: string;
  copiedMessage: string;
  /** Shown over the ways to share, such as what the link gives away. */
  note?: string;
  copyFailedMessage: string;
  /** Runs once a session started from the sheet exists and is selected. */
  onSessionStarted?: (session: BibleReadingSession) => void;
  /** Leaves out starting a reading session, for a link that isn't reading. */
  hideSession?: boolean;
}) {
  const { id, modals, app, url } = options;
  const close = () => modals.closeModal(id);
  const message = options.text ? `${options.text}\n\n${url}` : null;

  const copyLink = async () => {
    const text = message ?? url;
    if (await copyText(text)) {
      app.toast(options.copiedMessage);
      return;
    }
    app.toast(options.copyFailedMessage);
    modals.openModal({
      id: `${id}-by-hand`,
      title: {
        key: "share-copy-by-hand-title",
        defaultValue: "Copy it from here",
      },
      mobileSheet: true,
      content: () => <CopyByHand text={text} />,
    });
  };

  modals.openModal({
    id,
    title: { key: "share-sheet-title", defaultValue: "Share" },
    mobileSheet: true,
    content: () => (
      <ShareModal
        app={app}
        modals={modals}
        // A new session is always started rather than offering the current
        // one, so sharing never switches what an existing session is reading.
        session={null}
        linkQRCode={{ url, kind: options.kind }}
        onSessionStarted={options.onSessionStarted}
        hideSession={options.hideSession}
        copyTitle={options.copyTitle}
        note={options.note}
        onClose={close}
        onShareLink={() => {
          close();
          void copyLink();
        }}
        onShareVia={() => {
          close();
          void navigator
            .share?.({
              title: options.title,
              ...(message ? { text: message } : { url }),
            })
            .catch((error: unknown) => {
              if ((error as Error)?.name === "AbortError") return;
              console.error("Failed to open the share sheet.", error);
            });
        }}
      />
    ),
  });
}
