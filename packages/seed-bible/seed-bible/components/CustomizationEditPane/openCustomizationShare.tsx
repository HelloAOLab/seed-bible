import {
  resolveEmbedVariant,
  type SeedBibleCustomization,
} from "../../managers/CustomizationsManager";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import type { I18nHook } from "../../i18n/I18nManager";
import { openLinkShareModal } from "../ShareModal/openLinkShareModal";

/** Opens the share sheet for a Custom Branding's link, with Embed. */
export function openCustomizationShare(
  state: SeedBibleState,
  customization: SeedBibleCustomization,
  t: I18nHook["t"]
) {
  openLinkShareModal({
    id: `share-customization-${customization.id}`,
    modals: state.modals,
    app: state.app,
    url: state.customizations.getShareLink(customization),
    title: customization.name,
    kind: "customization",
    hideSession: true,
    copyTitle: t("share-copy-customization-link", {
      defaultValue: "Copy Custom Branding link",
    }),
    copiedMessage: t("customization-link-copied", {
      defaultValue: "Custom Branding link copied to clipboard",
    }),
    copyFailedMessage: t("customization-link-copy-failed", {
      defaultValue: "Couldn't copy the Custom Branding link",
    }),
    embed: {
      subtitle: t("share-embed-customization-subtitle", {
        defaultValue: "Add this Custom Branding to a website",
      }),
      // A theme none of its own go with would only show its default.
      themes: state.theme.themes.value.filter((theme) =>
        resolveEmbedVariant(customization, theme.id)
      ),
    },
  });
}
