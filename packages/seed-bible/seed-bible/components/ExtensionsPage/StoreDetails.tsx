import { useSignal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { useI18n } from "../../i18n/I18nManager";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import { splitSourcedExtensionId } from "../../managers/ExtensionPermissions";
import type { RegistryCatalogEntry } from "../../managers/registryCatalog";
import type { RegistryRelease } from "../../managers/extensionRegistrySchema";
import type { useExtensionCatalog } from "../SettingsPage/useExtensionCatalog";
import { ExtensionInfoPage } from "../SettingsPage/ExtensionInfoPage";
import { Button } from "../Button/Button";
import { isBuiltIn } from "./discovery";
import "./StoreDetails.css";

interface StoreDetailsProps {
  state: SeedBibleState;
  catalog: ReturnType<typeof useExtensionCatalog>;
  item: RegistryCatalogEntry;
  layout?: "wide" | "narrow";
  breadcrumbs?: ComponentChildren;
}

/** Management always belongs to the installed release. Inspecting a different
 * release switches to a separate, read-only preview until the reader opts in. */
export function StoreDetails(props: StoreDetailsProps) {
  const { state, item, catalog, layout = "wide", breadcrumbs } = props;
  const { entry, pin, id } = item;
  const { t } = useI18n();
  const preview = useSignal<string | null>(null);
  const listing = item.listing?.kind === "hosted" ? item.listing : null;
  const installedId = entry?.registryReleaseId ?? pin?.releaseId;
  const direct = !installedId && entry?.extension && "url" in entry.extension;
  const alternative =
    item.installed &&
    !item.unsupportedPin &&
    listing &&
    listing.releaseId !== installedId &&
    (!pin ||
      (pin.baseUrl === state.extensions.registry?.baseUrl &&
        pin.publisherId === listing.publisherId));
  const viewingStore =
    listing &&
    (!item.installed || (alternative && preview.value === listing.releaseId));
  const choice = alternative && (
    <div className="sb-store-release-choice">
      <span>
        {direct
          ? t("store-installed-direct")
          : t("store-update-available", { version: listing.version })}
      </span>
      <Button
        size="lg"
        shape="pill"
        onClick={() =>
          (preview.value = viewingStore ? null : listing.releaseId)
        }
      >
        {viewingStore
          ? t("store-manage-installed")
          : direct
            ? t("store-view-release")
            : t("store-view-update")}
      </Button>
    </div>
  );
  const navigation = (
    <>
      {breadcrumbs}
      {choice}
    </>
  );
  if (item.unsupportedPin) return <SnapshotDetails {...props} saved />;
  if (viewingStore || (pin && !entry?.registryReleaseId)) {
    const target = viewingStore ? listing : pin;
    if (!target) return null;
    return (
      <SnapshotDetails
        {...props}
        key={id + target.releaseId}
        breadcrumbs={navigation}
        releaseId={target.releaseId}
        publisherId={target.publisherId}
        saved={!viewingStore}
        action={
          item.installed
            ? direct
              ? t("store-switch-release")
              : t("store-install-update")
            : undefined
        }
      />
    );
  }
  if (!entry) return null;
  return (
    <ExtensionInfoPage
      entry={entry}
      layout={layout}
      breadcrumbs={navigation}
      name={catalog.nameOf(id)}
      description={catalog.descriptionOf(id)}
      installState={catalog.installStateOf(entry)}
      extensions={state.extensions}
      people={catalog.people}
      reviews={state.extensionReviews}
      modals={state.modals}
      builtIn={isBuiltIn(item)}
      originLabel={
        entry.registryReleaseId
          ? t("store-origin-registry")
          : direct
            ? t("store-origin-direct")
            : undefined
      }
      onInstall={() => void catalog.install(id)}
      onUninstall={() => catalog.uninstall(id)}
      settings={catalog.renderSettings(entry)}
    />
  );
}

interface SnapshotProps extends StoreDetailsProps {
  releaseId?: string;
  publisherId?: string;
  saved: boolean;
  action?: string;
}

/** Fetch only the immutable manifest. The installer confirms current approval
 * against this exact digest before downloading or starting any code. */
function SnapshotDetails(props: SnapshotProps) {
  const {
    item,
    state,
    catalog,
    releaseId,
    publisherId,
    saved,
    action,
    layout = "wide",
  } = props;
  const { id, pin } = item;
  const { t } = useI18n();
  const { registry } = state.extensions;
  const snapshot = useSignal<RegistryRelease | null | undefined>(undefined);
  const attempt = useSignal(0);
  const installing = useSignal(false);
  const failed = useSignal(false);
  const version =
    !saved && item.listing?.kind === "hosted"
      ? item.listing.version
      : undefined;
  const compatible =
    releaseId &&
    registry?.baseUrl &&
    (!pin || pin.baseUrl === registry.baseUrl);
  useEffect(() => {
    let active = true;
    snapshot.value = undefined;
    if (!registry || !releaseId || !compatible) {
      snapshot.value = null;
      return;
    }
    void registry.getRelease(id, releaseId).then(
      (release) => {
        if (active)
          snapshot.value =
            release &&
            release.publisherId === publisherId &&
            (!version || release.extension.meta.version === version)
              ? release
              : null;
      },
      () => {
        if (active) snapshot.value = null;
      }
    );
    return () => {
      active = false;
    };
  }, [
    registry,
    compatible,
    id,
    releaseId,
    publisherId,
    version,
    attempt.value,
  ]);

  const install = async () => {
    if (!releaseId || !snapshot.value || saved || installing.value) return;
    installing.value = true;
    failed.value = false;
    try {
      failed.value = !(await catalog.installRegistry(id, releaseId));
    } catch {
      failed.value = true;
    } finally {
      installing.value = false;
    }
  };
  const release = snapshot.value;
  const unavailable = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const status = unavailable.current;
    if (!status) return;
    // A slow response shouldn't take focus from a reader who moved on.
    const heading = status.closest(".sb-extension-info")?.querySelector("h1");
    if (
      document.activeElement === heading ||
      document.activeElement === document.body
    )
      status.focus({ preventScroll: true });
  }, [release]);

  // Never substitute a different release's listing for an offline installation.
  const copy = release
    ? catalog.localizedText(release.extension.meta.translations)
    : !saved ||
        (compatible &&
          item.listing?.kind === "hosted" &&
          item.listing.releaseId === releaseId)
      ? {
          title: catalog.listingName(id),
          description: catalog.listingDescription(id),
        }
      : {
          title: splitSourcedExtensionId(id)?.declaredId ?? id,
          description: "",
        };
  return (
    <ExtensionInfoPage
      entry={{
        id,
        extension: release?.extension ?? null,
        extensionSet: null,
        registration: null,
        installed: saved,
        pendingInstallation: installing.value,
        registryReleaseId: releaseId,
      }}
      name={copy.title}
      description={copy.description}
      layout={layout}
      breadcrumbs={
        <>
          {props.breadcrumbs}
          {release === undefined && <p role="status">{t("loading")}</p>}
          {release === null && (
            <div className="sb-store-release-choice">
              <span role="status" ref={unavailable} tabIndex={-1}>
                {t("store-release-unavailable")}
              </span>
              {compatible && (
                <Button onClick={() => attempt.value++}>
                  {t("try-again")}
                </Button>
              )}
            </div>
          )}
          {failed.value && (
            <p role="status">{t("store-release-not-installed")}</p>
          )}
        </>
      }
      extensions={state.extensions}
      people={catalog.people}
      builtIn={false}
      reviews={releaseId ? state.extensionReviews : undefined}
      modals={release ? state.modals : undefined}
      originLabel={t("store-origin-registry")}
      installState={
        saved
          ? "downloaded"
          : installing.value || item.entry?.pendingInstallation
            ? "pending"
            : "none"
      }
      installLabel={action}
      onInstall={release ? install : undefined}
      onUninstall={() => catalog.uninstall(id)}
      settings={null}
    />
  );
}
