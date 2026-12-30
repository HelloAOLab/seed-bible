import "./CustomizationCard.css";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import {
  getCustomizationLogoUrl,
  type SeedBibleCustomization,
} from "../../managers/CustomizationsManager";
import {
  ContextMenuItem,
  ContextMenuWithButton,
} from "../ContextMenu/ContextMenu";
import { MaterialIcon } from "../icons";
import { useI18n, type I18nHook } from "../../i18n/I18nManager";
import type { Translation } from "../../managers/FreeUseBibleAPI";
import type { BibleTheme } from "../../managers/ThemeManager";
import { openConfirmDeleteModal } from "../ConfirmDeleteModal/ConfirmDeleteModal";

export const CUSTOMIZATION_EDIT_PANE_ID = "customization-edit-pane";

/**
 * Asks before deleting a customization for good, then deletes it. If it was
 * open in the editor, the editor closes too, whichever button deleted it,
 * going back to the screen it was opened from when there is one. A failed
 * delete is reported and leaves it in place.
 */
export function confirmDeleteCustomization(
  state: SeedBibleState,
  customization: SeedBibleCustomization
) {
  openConfirmDeleteModal(state.modals, {
    id: `delete-customization-confirm-${customization.id}`,
    title: {
      key: "delete-customization-confirm-title",
      defaultValue: "Delete Custom Branding?",
    },
    message: (t) =>
      t("delete-customization-confirm-message", {
        name: customization.name,
        defaultValue:
          'Delete Custom Branding "{{name}}"? This can\'t be undone.',
      }),
    onConfirm: async () => {
      // Read first: deleting the one being edited clears the draft.
      const wasEditing =
        state.customizations.editingCustomization.peek()?.id ===
        customization.id;
      await state.customizations.remove(customization.id);
      if (wasEditing) {
        // Read first: closing the editor forgets where it was opened from.
        const back = state.customizationEditorBack.peek();
        state.panes.closePane(CUSTOMIZATION_EDIT_PANE_ID);
        back?.();
      }
    },
    failedMessage: (t) =>
      t("delete-customization-failed", {
        defaultValue: "Couldn't delete the Custom Branding.",
      }),
    toast: state.app.toast,
  });
}

/**
 * How a customization's default translation reads in the editor and on its
 * card. The saved id can be absent from the catalog — a translation later
 * removed, or simply the brief window before `availableTranslations` has
 * loaded — in which case there's nothing to name it by except the raw id.
 */
export function getDefaultTranslationLabel(
  t: I18nHook["t"],
  record: SeedBibleCustomization,
  translations: Translation[]
): string {
  if (!record.defaultTranslationId) {
    return t("customization-default-translation-none", {
      defaultValue: "Seed Bible's default",
    });
  }
  const translation = translations.find(
    (tr) => tr.id === record.defaultTranslationId
  );
  if (translation) {
    return `${translation.name} (${translation.shortName})`;
  }
  return t("customization-default-translation-unavailable", {
    id: record.defaultTranslationId,
    defaultValue: "{{id}} (unavailable)",
  });
}

/**
 * The banner on a customization's card in the list: a sketch of its default
 * theme's reader (a chapter heading over a few lines of text) beside a strip
 * showing its primary and secondary colors.
 */
function CustomizationCardPreview(props: {
  theme: BibleTheme;
  logoUrl?: string | null;
  heading: string;
}) {
  const v = props.theme.variables;
  return (
    <div
      className="sb-cz-card-preview"
      aria-hidden="true"
      style={{ background: v.background }}
    >
      <div
        className="sb-cz-card-preview-reader"
        style={{ background: v.readerBackground }}
      >
        <span
          className="sb-cz-card-preview-heading"
          style={{
            color: v.chapterHeadingFontColor,
            fontFamily: v.bookTitleFontFamily,
          }}
        >
          {props.heading}
        </span>
        <span
          className="sb-cz-card-preview-line"
          style={{ background: v.verseFontColor }}
        />
        <span
          className="sb-cz-card-preview-line sb-cz-card-preview-line-short"
          style={{ background: v.verseFontColor }}
        />
      </div>
      <div className="sb-cz-card-preview-strip">
        {props.logoUrl ? (
          <img className="sb-cz-card-preview-logo" src={props.logoUrl} alt="" />
        ) : null}
        <span style={{ background: v.primaryColor }} />
        <span style={{ background: v.secondaryColor }} />
      </div>
    </div>
  );
}

/**
 * One customization in a list: a miniature of its default theme with its
 * logo, its name and a short summary, plus a menu to copy its share link or
 * delete it.
 */
export function CustomizationCard(props: {
  state: SeedBibleState;
  customization: SeedBibleCustomization;
  onOpen: () => void;
}) {
  const { state, customization } = props;
  const { customizations } = state;
  const { t } = useI18n();
  const previewVariant = customizations.getPreviewVariant(customization);
  const previewTheme =
    previewVariant && customizations.resolveEditingVariantTheme(previewVariant);

  return (
    <li className="sb-cz-card">
      <button type="button" className="sb-cz-card-open" onClick={props.onOpen}>
        {previewTheme && (
          <CustomizationCardPreview
            theme={previewTheme}
            logoUrl={getCustomizationLogoUrl(customization, previewVariant)}
            heading={t("customization-preview-chapter", {
              defaultValue: "John 1",
            })}
          />
        )}
        <span className="sb-cz-card-text">
          <span className="sb-cz-card-title" dir="auto">
            {customization.name}
          </span>
          <span className="sb-cz-card-subtitle">
            {t("customization-card-summary", {
              themes: t("customization-theme-count", {
                count: customization.variants.length,
                defaultValue: "{{count}} themes",
              }),
              translation: getDefaultTranslationLabel(
                t,
                customization,
                state.bibleData.availableTranslations.value
              ),
              defaultValue: "{{themes}} · {{translation}}",
            })}
          </span>
        </span>
      </button>
      <ContextMenuWithButton
        anchorClassName="sb-cz-card-menu"
        buttonClassName="sb-cz-icon-button"
        size="md"
        label={t("customization-options", {
          defaultValue: "Custom Branding options",
        })}
      >
        <ContextMenuItem
          onClick={() => {
            navigator.clipboard.writeText(
              customizations.getShareLink(customization)
            );
            state.app.toast(
              t("customization-link-copied", {
                defaultValue: "Custom Branding link copied to clipboard",
              })
            );
          }}
        >
          <MaterialIcon className="sb-context-menu-item-icon">
            share
          </MaterialIcon>
          <span>{t("share", { defaultValue: "Share" })}</span>
        </ContextMenuItem>
        <ContextMenuItem
          onClick={() => confirmDeleteCustomization(state, customization)}
        >
          <MaterialIcon className="sb-context-menu-item-icon">
            delete
          </MaterialIcon>
          <span>{t("delete", { defaultValue: "Delete" })}</span>
        </ContextMenuItem>
      </ContextMenuWithButton>
    </li>
  );
}
