import { withSlot } from "../../i18n/withSlot";
import {
  ExtensionTile,
  SourceLabel,
} from "../ExtensionConsentModal/ExtensionConsentModal";
import { useExtensionUploader } from "../SettingsPage/ExtensionInfoPage";
import type { useExtensionCatalog } from "../SettingsPage/useExtensionCatalog";
import {
  ExtensionReviewBadges,
  useExtensionReview,
} from "../ExtensionReview/ExtensionReview";
import { extensionReviewAddress } from "../../managers/ExtensionReviewsManager";

import { useSignal } from "@preact/signals";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import type { RegistryCatalogEntry } from "../../managers/registryCatalog";
import { isBuiltIn, type FeaturedListing } from "./discovery";
import { baseLanguageTag, useI18n } from "../../i18n/I18nManager";
import { MaterialIcon } from "../icons";

type Catalog = ReturnType<typeof useExtensionCatalog>;

export function ExtensionCard({
  state,
  catalog,
  item,
  open,
  compact,
}: {
  state: SeedBibleState;
  catalog: Catalog;
  item: RegistryCatalogEntry;
  open: (id: string) => void;
  compact: boolean;
}) {
  const { t } = useI18n();
  const { entry, id, pin, listing } = item;
  const hosted = listing?.kind === "hosted" ? listing : null;
  const extension = item.unsupportedPin ? null : entry?.extension;
  const url = extension && "url" in extension ? extension.url : null;
  const uploader = useExtensionUploader(
    state.extensions,
    id,
    hosted || pin || item.installed ? null : url
  );
  const builtIn = isBuiltIn(item);
  const direct = !!(item.installed && url && !entry?.registryReleaseId && !pin);
  const releaseId =
    entry?.registryReleaseId ??
    pin?.releaseId ??
    (direct ? undefined : hosted?.releaseId);
  const review = useExtensionReview(
    item.unsupportedPin ? undefined : state.extensionReviews,
    extensionReviewAddress(id, releaseId),
    builtIn
  );
  const name = catalog.nameOf(id);
  const description = catalog.descriptionOf(id);
  const installState = entry
    ? catalog.installStateOf(entry)
    : item.installed
      ? "downloaded"
      : "none";
  const tile = (
    <ExtensionTile
      request={{
        extensionId: id,
        title: name,
        icon: item.installed
          ? extension?.meta.icon
          : (hosted?.icon ?? extension?.meta.icon),
      }}
    />
  );
  let sourceHost = "";
  try {
    if (url) sourceHost = new URL(url).host;
  } catch {
    /* Invalid links have no display host. */
  }
  const source = builtIn
    ? t(compact ? "extension-info-built-in-tag" : "extension-info-built-in")
    : direct
      ? t("extensions-store-direct")
      : hosted || pin || item.unsupportedPin
        ? t("extensions-store-source")
        : sourceHost
          ? withSlot(
              (host) => t("extension-consent-from", { host }),
              <SourceLabel
                source={{ sourceHost, uploader }}
                people={catalog.people}
              />
            )
          : null;
  const badge = <ExtensionReviewBadges review={review} builtIn={builtIn} />;
  return (
    <li>
      <button
        type="button"
        data-store-id={id}
        className={compact ? "sb-extensions-item" : "sb-extensions-card"}
        onClick={() => open(id)}
      >
        {compact ? (
          <>
            {tile}
            <span className="sb-extensions-item-content">
              <span className="sb-extensions-item-title">
                <span dir="auto" className="sb-extensions-item-name">
                  {name}
                </span>
                {!builtIn && badge}
                {source && (
                  <span className="sb-extensions-item-tag">{source}</span>
                )}
                {installState === "pending" && (
                  <span className="sb-extensions-item-tag">
                    {t("extension-state-pending", {
                      defaultValue: "Installing…",
                    })}
                  </span>
                )}
              </span>
              {description && (
                <span className="sb-extensions-item-description">
                  {description}
                </span>
              )}
            </span>
            <MaterialIcon
              aria-hidden="true"
              className="sb-extensions-item-chevron rtl-mirror"
            >
              chevron_right
            </MaterialIcon>
          </>
        ) : (
          <>
            <span className="sb-extensions-card-identity">
              {tile}
              <span className="sb-extensions-card-titles">
                <span dir="auto" className="sb-extensions-card-name">
                  {name}
                  {badge}
                </span>
                <span className="sb-extensions-card-source">{source}</span>
              </span>
            </span>
            {description && (
              <span className="sb-extensions-card-description">
                {description}
              </span>
            )}
            {(installState === "installed" || installState === "pending") && (
              <span
                className={`sb-extension-info-status sb-extension-info-status-${installState}`}
              >
                {installState === "installed" && (
                  <MaterialIcon aria-hidden="true">check</MaterialIcon>
                )}
                {installState === "installed"
                  ? t("extension-state-installed", {
                      defaultValue: "Installed",
                    })
                  : t("extension-state-pending", {
                      defaultValue: "Installing…",
                    })}
              </span>
            )}
          </>
        )}
      </button>
    </li>
  );
}

export function FeaturedPick({
  pick,
  title,
  open,
}: {
  pick: FeaturedListing;
  title: string;
  open: (id: string, featured: boolean) => void;
}) {
  const { language } = useI18n();
  const { item, feature } = pick;
  const failed = useSignal(false);
  const copy = feature.copy;
  return (
    <button
      type="button"
      data-store-id={item.id}
      data-pick={item.id}
      onClick={() => open(item.id, true)}
    >
      {feature.artwork && !failed.value ? (
        <img
          src={feature.artwork}
          alt=""
          referrerPolicy="no-referrer"
          className="sb-feature-art"
          onError={() => (failed.value = true)}
        />
      ) : (
        <span className="sb-feature-art">
          <ExtensionTile request={{ extensionId: item.id, title }} />
        </span>
      )}
      <strong dir="auto">{title}</strong>
      <span className="sb-feature-copy" dir="auto">
        {copy[language] ?? copy[baseLanguageTag(language || "en")] ?? copy.en}
      </span>
      <MaterialIcon aria-hidden="true" className="rtl-mirror">
        arrow_forward
      </MaterialIcon>
    </button>
  );
}
