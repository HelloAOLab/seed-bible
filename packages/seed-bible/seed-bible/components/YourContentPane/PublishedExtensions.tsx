import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import type {
  PublishedExtension,
  PublishedExtensionsManager,
} from "../../managers/PublishedExtensionsManager";
import type { ExtensionMeta } from "../../managers/ExtensionManager";
import { useI18n } from "../../i18n";
import { ExtensionTile } from "../ExtensionConsentModal/ExtensionConsentModal";
import {
  ContextMenuItem,
  ContextMenuWithButton,
} from "../ContextMenu/ContextMenu";
import { MaterialIcon } from "../icons";
import { openConfirmDeleteModal } from "../ConfirmDeleteModal/ConfirmDeleteModal";
import { openLinkShareModal } from "../ShareModal/openLinkShareModal";
import "./YourContentPane.css";

/** An extension's title and description in the reader's language, or English. */
export function publishedExtensionText(
  meta: ExtensionMeta,
  language: string
): { title: string; description: string } {
  const translation = meta.translations[language] ?? meta.translations.en;
  return {
    title: translation.title || meta.id,
    description: translation.description ?? "",
  };
}

type Translate = ReturnType<typeof useI18n>["t"];

function openShare(
  state: SeedBibleState,
  extension: PublishedExtension,
  title: string,
  t: Translate
) {
  openLinkShareModal({
    id: `share-extension-${extension.address}`,
    modals: state.modals,
    app: state.app,
    url: state.publishedExtensions.shareUrl(extension),
    title,
    kind: "extension",
    hideSession: true,
    copyTitle: t("share-copy-extension-link", {
      defaultValue: "Copy extension link",
    }),
    copiedMessage: t("extension-link-copied", {
      defaultValue: "Extension link copied to clipboard",
    }),
    copyFailedMessage: t("extension-link-copy-failed", {
      defaultValue: "Couldn't copy the extension link",
    }),
  });
}

function openDeleteConfirm(
  state: SeedBibleState,
  manager: PublishedExtensionsManager,
  extension: PublishedExtension,
  title: string
) {
  openConfirmDeleteModal(state.modals, {
    id: `delete-extension-confirm-${extension.address}`,
    title: {
      key: "delete-published-extension-confirm-title",
      defaultValue: "Unpublish extension?",
    },
    message: (t) =>
      t("delete-published-extension-confirm-message", {
        title,
        defaultValue:
          'Unpublish "{{title}}"? Its link will stop working, and anyone who installed it will lose it the next time they open Seed Bible. This can\'t be undone.',
      }),
    onConfirm: () => manager.remove(extension),
    failedMessage: (t) =>
      t("delete-published-extension-failed", {
        defaultValue: "Couldn't unpublish the extension.",
      }),
    toast: state.app.toast,
  });
}

function PublishedExtensionRow(props: {
  state: SeedBibleState;
  extension: PublishedExtension;
}) {
  const { state, extension } = props;
  const { t, language } = useI18n();
  const { title, description } = publishedExtensionText(
    extension.meta,
    language
  );

  return (
    <li
      className="sb-discover-item sb-discover-item--row sb-content-extension"
      dir="auto"
    >
      <ExtensionTile
        request={{
          extensionId: extension.meta.id,
          title,
          icon: extension.meta.icon,
        }}
      />
      <div className="sb-discover-item-main">
        <span className="sb-discover-item-title">{title}</span>
        {description ? (
          <span className="sb-content-extension-description">
            {description}
          </span>
        ) : null}
        {extension.meta.version ? (
          <span className="sb-content-extension-version">
            {t("published-extension-version", {
              defaultValue: "Version {{version}}",
              version: extension.meta.version,
            })}
          </span>
        ) : null}
      </div>
      <ContextMenuWithButton
        buttonClassName="sb-discover-item-menu"
        label={t("published-extension-options", {
          defaultValue: "Options for {{title}}",
          title,
        })}
      >
        <ContextMenuItem onClick={() => openShare(state, extension, title, t)}>
          <MaterialIcon className="sb-context-menu-item-icon">
            share
          </MaterialIcon>
          {t("share", { defaultValue: "Share" })}
        </ContextMenuItem>
        <ContextMenuItem
          className="sb-context-menu-item--danger"
          onClick={() =>
            openDeleteConfirm(
              state,
              state.publishedExtensions,
              extension,
              title
            )
          }
        >
          <MaterialIcon className="sb-context-menu-item-icon">
            delete
          </MaterialIcon>
          {t("unpublish", { defaultValue: "Unpublish" })}
        </ContextMenuItem>
      </ContextMenuWithButton>
    </li>
  );
}

/**
 * The extensions the user has published with `seed-bible-extension-scripts
 * publish`, each of which can be shared or unpublished. "Your content" decides
 * which to pass: its first few, or all of them under the Extensions chip.
 */
export function PublishedExtensionsList(props: {
  state: SeedBibleState;
  extensions: PublishedExtension[];
}) {
  return (
    <ul className="sb-discover-list">
      {props.extensions.map((extension) => (
        <PublishedExtensionRow
          key={extension.address}
          state={props.state}
          extension={extension}
        />
      ))}
    </ul>
  );
}
