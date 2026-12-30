import type { ModalManager } from "../../managers/ModalManager";
import type { AppState } from "../../managers/SeedBibleStateManager";
import type { BibleReadingSession } from "../../managers/SessionsManager";
import {
  EMBED_CUSTOMIZATION_QUERY_PARAM,
  type EmbedThemeChoice,
} from "../../managers/EmbedMode";
import type { QRCodeKind } from "../SessionQRCode/SessionQRCode";
import { ShareModal } from "./shareModal";

/**
 * Opens the reader's share sheet for something that has its own page, such as
 * a playlist or a reading plan: copy its link, the device share sheet, a QR
 * code of the link, starting a new live session, and embedding it.
 */
export function openLinkShareModal(options: {
  id: string;
  modals: ModalManager;
  app: AppState;
  url: string;
  /** Title handed to the device share sheet. */
  title: string;
  kind: QRCodeKind;
  /** Names what Copy puts on the clipboard, such as "Copy playlist link". */
  copyTitle: string;
  copiedMessage: string;
  copyFailedMessage: string;
  /** Runs once a session started from the sheet exists and is selected. */
  onSessionStarted?: (session: BibleReadingSession) => void;
  /** Leaves out starting a reading session, for a link that isn't reading. */
  hideSession?: boolean;
  /** Offers Embed, for a link the compact embed can show. */
  embed?: {
    /** Says what Embed adds to a website. */
    subtitle: string;
    /** Themes offered besides System. */
    themes: readonly EmbedThemeChoice[];
  };
}) {
  const { id, modals, app, url, embed } = options;
  const embedUrl = embed ? new URL(url) : undefined;
  const close = () => modals.closeModal(id);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(url);
    } catch (error) {
      // Also covers no clipboard at all (an insecure origin, some webviews).
      console.error("Failed to copy the share link.", error);
      app.toast(options.copyFailedMessage);
      return;
    }
    app.toast(options.copiedMessage);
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
        shareUrl={embedUrl}
        embedTitle={options.title}
        embedSubtitle={embed?.subtitle}
        themes={embed && { value: embed.themes }}
        // The link's own Custom Branding, not the one on screen.
        customizationLocator={
          embedUrl && {
            value: embedUrl.searchParams.get(EMBED_CUSTOMIZATION_QUERY_PARAM),
          }
        }
        onClose={close}
        onShareLink={() => {
          close();
          void copyLink();
        }}
        onShareVia={() => {
          close();
          void navigator
            .share?.({ title: options.title, url })
            .catch((error: unknown) => {
              if ((error as Error)?.name === "AbortError") return;
              console.error("Failed to open the share sheet.", error);
            });
        }}
      />
    ),
  });
}
