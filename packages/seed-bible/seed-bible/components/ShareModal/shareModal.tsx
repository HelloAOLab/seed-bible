import "./shareModal.css";
import { useState } from "preact/hooks";
import { useI18n } from "../../i18n/I18nManager";
import type { AppState } from "../../managers/SeedBibleStateManager";
import type { ModalManager } from "../../managers/ModalManager";
import {
  SessionQRCode,
  openSessionQRCodeModal,
  type QRCodeKind,
} from "../SessionQRCode/SessionQRCode";
import {
  buildEmbedIframeHtml,
  buildEmbedUrl,
  type EmbedThemeChoice,
} from "../../managers/EmbedMode";
import { SYSTEM_THEME_ID } from "../../managers/ThemeManager";
import { localizedThemeName } from "../SettingsPage/localizedThemeName";
import {
  getSessionUrl,
  type BibleReadingSession,
} from "../../managers/SessionsManager";
import { Button } from "../Button/Button";
import { Spinner } from "../Spinner/Spinner";
import { TextInput } from "../TextField/TextField";
import { SelectField } from "../Select/Select";

export interface ShareModalProps {
  /** Called when the sheet should close (Cancel). */
  onClose?: () => void;
  /** Copy a shareable link to the clipboard. */
  onShareLink?: () => void;
  /**
   * Names what Copy puts on the clipboard ("Copy verse", "Copy plan link"),
   * with "Copy to clipboard" beneath it. Without one, Copy reads "Copy to
   * clipboard" on its own.
   */
  copyTitle?: string;
  /** Open the device's native share sheet. */
  onShareVia?: () => void;
  /**
   * Set the verses over a picture. Absent when there's no verse text. The
   * action shows a spinner until the returned promise settles.
   */
  onShareAsImage?: () => Promise<void>;
  app: AppState;
  /** Used to open the large QR code view for a shared session. */
  modals: ModalManager;
  hideShareLink?: boolean;
  /** The session to share, or null. */
  session: BibleReadingSession | null;
  /**
   * Passage link the Embed view turns into an iframe. Absent on the
   * session-only sheet, which has nothing to embed.
   */
  shareUrl?: URL;
  /** Leaves out Embed though there's a link, for one that isn't a passage. */
  hideEmbed?: boolean;
  /** Leaves out the reading session action, for a link that isn't reading. */
  hideSession?: boolean;
  /** Theme presets offered besides System. */
  themes?: { readonly value: readonly EmbedThemeChoice[] };
  /** Active customization locator (`recordName.id`), if the viewer is in one. */
  customizationLocator?: { readonly value: string | null };
  /**
   * A link to show as a QR code when there's no session to show one for.
   */
  linkQRCode?: { url: string; kind: QRCodeKind };
  /**
   * Runs after "Start and share session" creates the session (and selects
   * its tab), before the invite link is copied.
   */
  onSessionStarted?: (session: BibleReadingSession) => void;
}

export const ShareModal = (props: ShareModalProps) => {
  const { t } = useI18n();
  const [view, setView] = useState<"actions" | "embed">("actions");
  const [themeId, setThemeId] = useState(SYSTEM_THEME_ID);
  const [showMore, setShowMore] = useState(false);
  const [openingImage, setOpeningImage] = useState(false);
  const isMobile = props.app.isMobile.value;

  const sessionActive = props.session !== null;
  // A partner-site embed shares a link to the passage, not a live session.
  const hideSharedSession =
    props.app.isMinimalEmbed.value || props.hideSession === true;

  const canShareVia =
    typeof navigator !== "undefined" && typeof navigator.share === "function";

  const copySessionLink = async (session: BibleReadingSession) => {
    try {
      const url = getSessionUrl(session);
      await navigator.clipboard.writeText(url.href);
      props.app.toast(
        t("link-to-join-shared-session-copied", {
          defaultValue:
            "A link to join the shared session was copied to your clipboard",
        }),
        {
          hint: t("session-qr-toast-hint", {
            defaultValue: "Tap to show a QR code",
          }),
          onClick: () => openSessionQRCodeModal(props.modals, url.href),
        }
      );
    } catch (error) {
      console.error("Failed to copy the shared session link.", error);
    } finally {
      props.onClose?.();
    }
  };

  const themeChoices = (props.themes?.value ?? []).filter(
    (theme) => theme.id !== SYSTEM_THEME_ID
  );
  const customizationLocator = props.customizationLocator?.value ?? null;
  const embedUrl = props.shareUrl
    ? buildEmbedUrl(props.shareUrl, {
        themeId,
        customizationLocator,
      })
    : null;
  const embedTitle =
    props.app.siteName.value.trim() ||
    t("seed-bible", { defaultValue: "Seed Bible" });
  const embedHtml = embedUrl ? buildEmbedIframeHtml(embedUrl, embedTitle) : "";

  const copyEmbedHtml = async () => {
    if (!embedHtml) return;
    try {
      await navigator.clipboard.writeText(embedHtml);
      props.app.toast(t("copied", { defaultValue: "Copied" }));
    } catch (error) {
      console.error("Failed to copy the embed code.", error);
      props.app.toast(
        t("share-embed-copy-failed", {
          defaultValue: "Couldn't copy the embed code",
        })
      );
    }
  };

  const copyToClipboard = t("share-link-subtitle", {
    defaultValue: "Copy to clipboard",
  });
  const actions = [
    {
      key: "link",
      icon: "content_copy",
      title: props.copyTitle ?? copyToClipboard,
      subtitle: props.copyTitle ? copyToClipboard : undefined,
      onClick: () => props.onShareLink?.(),
    },
    canShareVia
      ? {
          key: "via",
          icon: "ios_share",
          title: t("share-via", { defaultValue: "Share via…" }),
          subtitle: t("share-via-subtitle", {
            defaultValue: "Text, email, WhatsApp, and more",
          }),
          onClick: () => props.onShareVia?.(),
        }
      : null,
    props.onShareAsImage
      ? {
          key: "image",
          icon: "image",
          title: t("share-as-image", { defaultValue: "Share as image" }),
          subtitle: t("share-as-image-subtitle", {
            defaultValue: "Put these words on a picture",
          }),
          busy: openingImage,
          onClick: async () => {
            if (openingImage) return;
            setOpeningImage(true);
            try {
              await props.onShareAsImage?.();
            } finally {
              setOpeningImage(false);
            }
          },
        }
      : null,
    sessionActive
      ? {
          key: "session",
          icon: "group",
          title: t("share-current-session", {
            defaultValue: "Share current session",
          }),
          subtitle: t("share-current-session-subtitle", {
            defaultValue: "Copy a link to invite others to read along live",
          }),
          onClick: () => {
            const session = props.session;
            if (!session) return;
            void copySessionLink(session);
          },
        }
      : {
          key: "session",
          icon: "group",
          title: t("start-share-session", {
            defaultValue: "Start and share session",
          }),
          subtitle: t("start-share-session-subtitle", {
            defaultValue: "Invite others to read along live",
          }),
          onClick: async () => {
            try {
              const session = await props.app.createSharedSession();
              props.onSessionStarted?.(session);
              await copySessionLink(session);
            } catch (error) {
              console.error("Failed to start and share a session.", error);
              props.onClose?.();
            }
          },
        },
    props.shareUrl && !props.hideEmbed
      ? {
          key: "embed",
          icon: "code",
          title: t("share-embed", { defaultValue: "Embed" }),
          subtitle: t("share-embed-subtitle", {
            defaultValue: "Add this passage to a website",
          }),
          onClick: () => setView("embed"),
        }
      : null,
  ].filter(
    (action): action is NonNullable<typeof action> =>
      action !== null &&
      !(props.hideShareLink && action.key === "link") &&
      !(hideSharedSession && action.key === "session")
  );

  const primaryActions = actions.filter((action) => action.key !== "embed");
  const embedAction = actions.find((action) => action.key === "embed");

  const renderAction = (action: (typeof actions)[number]) => (
    <button
      key={action.key}
      type="button"
      className="sb-share-action"
      aria-busy={"busy" in action && action.busy ? true : undefined}
      onClick={action.onClick}
    >
      <span className="sb-share-action-icon material-symbols-outlined">
        {action.icon}
      </span>
      <span className="sb-share-action-text">
        <span className="sb-share-action-title">{action.title}</span>
        {action.subtitle ? (
          <span className="sb-share-action-subtitle">{action.subtitle}</span>
        ) : null}
      </span>
      {"busy" in action && action.busy ? (
        <Spinner className="sb-share-action-chevron" size="1.375rem" />
      ) : (
        <span className="sb-share-action-chevron material-symbols-outlined rtl-mirror">
          chevron_right
        </span>
      )}
    </button>
  );

  if (view === "embed" && embedUrl) {
    return (
      <div className="sb-share sb-share-embed">
        <div className="sb-share-embed-scroll">
          <button
            type="button"
            className="sb-share-embed-back"
            onClick={() => setView("actions")}
          >
            <span className="material-symbols-outlined rtl-mirror">
              arrow_back
            </span>
            {t("back", { defaultValue: "Back" })}
          </button>
          <iframe
            key={embedUrl.href}
            className="sb-share-embed-preview"
            src={embedUrl.href}
            title={t("share-embed-preview", { defaultValue: "Preview" })}
          />
          <SelectField
            label={t("share-embed-theme", { defaultValue: "Theme" })}
            value={themeId}
            onValueChange={setThemeId}
          >
            <option value={SYSTEM_THEME_ID}>
              {localizedThemeName(t, { id: SYSTEM_THEME_ID, name: "System" })}
            </option>
            {themeChoices.map((theme) => (
              <option key={theme.id} value={theme.id}>
                {localizedThemeName(t, theme)}
              </option>
            ))}
          </SelectField>
          <TextInput
            multiline
            className="sb-share-embed-code"
            readOnly
            rows={4}
            spellcheck={false}
            aria-label={t("share-embed-code", { defaultValue: "Embed code" })}
            value={embedHtml}
          />
        </div>
        <footer className="sb-share-embed-footer">
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              void copyEmbedHtml();
            }}
          >
            {t("copy", { defaultValue: "Copy" })}
          </Button>
        </footer>
      </div>
    );
  }

  return (
    <div className="sb-share">
      <div className="sb-share-actions">
        {primaryActions.map(renderAction)}
        {embedAction && !isMobile && renderAction(embedAction)}
      </div>
      {props.session ? (
        <SessionQRCode
          url={getSessionUrl(props.session).href}
          modals={props.modals}
        />
      ) : props.linkQRCode ? (
        <SessionQRCode
          url={props.linkQRCode.url}
          kind={props.linkQRCode.kind}
          modals={props.modals}
        />
      ) : null}
      {embedAction && isMobile && (
        <div className="sb-share-more">
          <button
            type="button"
            className="sb-share-more-toggle"
            aria-expanded={showMore}
            onClick={() => setShowMore((curr) => !curr)}
          >
            {t("more-options", { defaultValue: "More options" })}
            <span className="material-symbols-outlined">
              {showMore ? "expand_less" : "expand_more"}
            </span>
          </button>
          {showMore && renderAction(embedAction)}
        </div>
      )}
    </div>
  );
};
