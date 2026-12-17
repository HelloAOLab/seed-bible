import { RegistryPanel, canSubmit } from "../Registry/RegistryPanel";
import { EmptyState } from "../EmptyState/EmptyState";
import "./ExtensionsPage.css";
import { extensionReviewAddress } from "../../managers/ExtensionReviewsManager";
import { useSignal } from "@preact/signals";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import {
  linkedExtensionsSupported,
  type ExtensionListEntry,
} from "../../managers/ExtensionManager";
import { useI18n } from "../../i18n/I18nManager";
import { MaterialIcon } from "../icons";
import { SearchBar } from "../SearchBar/SearchBar";
import { withSlot } from "../../i18n/withSlot";
import {
  ExtensionTile,
  SourceLabel,
} from "../ExtensionConsentModal/ExtensionConsentModal";
import {
  ExtensionInfoPage,
  useExtensionUploader,
} from "../SettingsPage/ExtensionInfoPage";
import { useExtensionCatalog } from "../SettingsPage/useExtensionCatalog";
import {
  ExtensionReviewBadges,
  useExtensionReview,
} from "../ExtensionReview/ExtensionReview";
import { UnusedSensitiveSettingsList } from "../ExtensionSettingsForm/SensitiveSettingsForm";
import { Button } from "../Button/Button";
import { IconButton } from "../IconButton/IconButton";
import { SEED_BIBLE_EXTENSION_DOCS_URL } from "../../app/publicLinks";
import {
  SectionNavDivider,
  SectionNavHeading,
  SectionNavItem,
  SectionPage,
} from "../SectionPage/SectionPage";

export const EXTENSIONS_PANE_ID = "extensions-pane";

type Filter = "all" | "installed" | "available" | "built-in" | "linked";
type Catalog = ReturnType<typeof useExtensionCatalog>;

/** Pane header title. A component so it can call `useI18n`. */
export function ExtensionsPaneTitle() {
  const { t } = useI18n();
  return <>{t("extensions", { defaultValue: "Extensions" })}</>;
}

/** Leads from one extension's page back to all of them. */
export function ExtensionsPaneBackButton(props: { state: SeedBibleState }) {
  const { t } = useI18n();
  if (props.state.extensionsPageEntryId.value === null) {
    return null;
  }
  return (
    <IconButton
      className="sb-extensions-page-back"
      icon={<MaterialIcon className="rtl-mirror">arrow_back</MaterialIcon>}
      label={t("extensions-page-back")}
      onClick={() => props.state.openExtensions()}
    />
  );
}

function ExtensionCard(props: {
  state: SeedBibleState;
  catalog: Catalog;
  entry: ExtensionListEntry;
}) {
  const { state, catalog, entry } = props;
  const { t } = useI18n();
  const extension = entry.extension;
  const url = extension && "url" in extension ? extension.url : null;
  const uploader = useExtensionUploader(state.extensions, entry.id, url);
  const builtIn = catalog.isBuiltIn(entry);
  const review = useExtensionReview(
    state.extensionReviews,
    extensionReviewAddress(entry.id, entry.registryReleaseId),
    builtIn
  );
  let sourceHost: string | null = null;
  try {
    sourceHost = url ? new URL(url).host : null;
  } catch {
    sourceHost = null;
  }
  const name = catalog.nameOf(entry.id);
  const description = catalog.descriptionOf(entry.id);
  const installState = catalog.installStateOf(entry);

  return (
    <li>
      <button
        type="button"
        className="sb-extensions-card"
        onClick={() => state.openExtensions(entry.id)}
      >
        <span className="sb-extensions-card-identity">
          <ExtensionTile
            request={{
              extensionId: entry.id,
              title: name,
              icon: extension?.meta.icon,
            }}
          />
          <span className="sb-extensions-card-titles">
            <span className="sb-extensions-card-name">
              {name}
              <ExtensionReviewBadges review={review} builtIn={builtIn} />
            </span>
            <span className="sb-extensions-card-source">
              {sourceHost
                ? withSlot(
                    (host) => t("extension-consent-from", { host }),
                    <SourceLabel
                      source={{ sourceHost, uploader }}
                      people={catalog.people}
                    />
                  )
                : catalog.isBuiltIn(entry)
                  ? t("extension-info-built-in")
                  : null}
            </span>
          </span>
        </span>
        {description && (
          <span className="sb-extensions-card-description">{description}</span>
        )}
        {(installState === "installed" || installState === "pending") && (
          <span
            className={`sb-extension-info-status sb-extension-info-status-${installState}`}
          >
            {installState === "installed" && (
              <span className="material-symbols-outlined" aria-hidden="true">
                check
              </span>
            )}
            {installState === "installed"
              ? t("extension-state-installed", { defaultValue: "Installed" })
              : t("extension-state-pending", { defaultValue: "Installing…" })}
          </span>
        )}
      </button>
    </li>
  );
}

/**
 * Every extension on one full-screen page, as cards that open each one's own
 * page: the desktop counterpart of Settings → Extensions.
 */
export function ExtensionsPage(props: { state: SeedBibleState }) {
  const { state } = props;
  const { extensionSettings } = state;
  const { t } = useI18n();
  const catalog = useExtensionCatalog(state);
  const searchQuery = useSignal("");
  const publishing = useSignal(false);
  const filter = useSignal<Filter>("all");

  const openEntry = catalog.entries.find(
    (entry) => entry.id === state.extensionsPageEntryId.value
  );
  if (openEntry) {
    return (
      <div className="sb-section-page sb-extensions-page">
        <ExtensionInfoPage
          layout="wide"
          entry={openEntry}
          name={catalog.nameOf(openEntry.id)}
          description={catalog.descriptionOf(openEntry.id)}
          installState={catalog.installStateOf(openEntry)}
          extensions={state.extensions}
          people={catalog.people}
          reviews={state.extensionReviews}
          modals={state.modals}
          builtIn={catalog.isBuiltIn(openEntry)}
          onInstall={() => void catalog.install(openEntry.id)}
          onUninstall={() => catalog.uninstall(openEntry.id)}
          settings={catalog.renderSettings(openEntry)}
        />
      </div>
    );
  }

  if (publishing.value && canSubmit(state))
    return (
      <div
        className="sb-section-page sb-extensions-page"
        style={{ overflow: "auto", padding: "1rem" }}
      >
        <Button icon="arrow_back" onClick={() => (publishing.value = false)}>
          {t("registry-back")}
        </Button>
        <RegistryPanel state={state} />
      </div>
    );
  const inFilter = (entry: ExtensionListEntry, key: Filter) => {
    switch (key) {
      case "all":
        return true;
      case "installed":
        return entry.installed;
      case "available":
        return !entry.installed;
      case "built-in":
        return catalog.isBuiltIn(entry);
      case "linked":
        return entry.extension !== null && "url" in entry.extension;
    }
  };
  const countOf = (key: Filter) =>
    catalog.entries.filter((entry) => inFilter(entry, key)).length;

  const query = searchQuery.value.trim();
  const shown = catalog.entries.filter(
    (entry) => inFilter(entry, filter.value) && catalog.matches(entry, query)
  );

  const filterButton = (key: Filter, label: string) => (
    <SectionNavItem
      key={key}
      kind="pressed"
      className="sb-extensions-page-filter"
      label={label}
      trailing={countOf(key)}
      selected={filter.value === key}
      onClick={() => (filter.value = key)}
    />
  );

  const renderSection = (
    key: "installed" | "available",
    title: string,
    entries: ExtensionListEntry[],
    emptyMessage: string
  ) => {
    // Left out when it can't have anything in it, or nothing matches.
    if (
      (key === "installed" && filter.value === "available") ||
      (key === "available" && filter.value === "installed") ||
      ((query || filter.value !== "all") && entries.length === 0)
    ) {
      return null;
    }
    return (
      <section
        className="sb-extensions-page-section"
        aria-labelledby={`sb-extensions-page-${key}-title`}
      >
        <h2
          id={`sb-extensions-page-${key}-title`}
          className="sb-extensions-page-section-title"
        >
          {title}
        </h2>
        {entries.length === 0 ? (
          <EmptyState className="sb-extensions-page-empty">
            {emptyMessage}
          </EmptyState>
        ) : (
          <ul className="sb-extensions-page-grid">
            {entries.map((entry) => (
              <ExtensionCard
                key={entry.id}
                state={state}
                catalog={catalog}
                entry={entry}
              />
            ))}
          </ul>
        )}
      </section>
    );
  };

  return (
    <SectionPage
      className="sb-extensions-page"
      navClassName="sb-extensions-page-filters"
      navLabel={t("extensions-page-filters")}
      mainClassName="sb-extensions-page-main"
      mainElement="div"
      toolbar={
        <div className="sb-extensions-page-toolbar">
          <SearchBar
            className="sb-extensions-page-search"
            value={searchQuery.value}
            onInput={(value) => {
              searchQuery.value = value;
            }}
            placeholder={t("extensions-search")}
          />
          <div className="sb-extensions-page-toolbar-actions">
            {linkedExtensionsSupported() && (
              <Button
                size="lg"
                shape="pill"
                icon="link"
                onClick={() =>
                  catalog.openAddFromLink((extensionId) =>
                    state.openExtensions(extensionId)
                  )
                }
              >
                {t("extensions-page-add-link")}
              </Button>
            )}
            <Button
              size="lg"
              shape="pill"
              icon="menu_book"
              href={SEED_BIBLE_EXTENSION_DOCS_URL}
              target="_blank"
            >
              {t("docs-link-label", { defaultValue: "Docs" })}
            </Button>
          </div>
        </div>
      }
      nav={
        <>
          {filterButton("all", t("extensions-page-filter-all"))}
          {filterButton(
            "installed",
            t("installed-extensions", { defaultValue: "Installed" })
          )}
          {filterButton(
            "available",
            t("available-extensions", { defaultValue: "Available" })
          )}
          {/* The apps only have built-in extensions, so "Built-in" would list
            the same as "All". */}
          {linkedExtensionsSupported() && (
            <>
              <SectionNavDivider />
              <SectionNavHeading>
                {t("extensions-page-made-by")}
              </SectionNavHeading>
              {filterButton("built-in", t("extensions-page-filter-built-in"))}
              {filterButton("linked", t("extensions-page-filter-linked"))}
            </>
          )}
          {canSubmit(state) && (
            <SectionNavItem
              icon="publish"
              label={t("extensions-submit", { defaultValue: "My submissions" })}
              selected={false}
              onClick={() => (publishing.value = true)}
            />
          )}
        </>
      }
    >
      {catalog.activeCustomization && (
        <p className="sb-extensions-page-note">
          {t("extensions-for-active-customization-scoped", {
            defaultValue:
              "Showing extensions for {{name}}. Changes you make here only apply while you're using it.",
            name: catalog.activeCustomization.name,
          })}
        </p>
      )}
      {catalog.entries.length === 0 ? (
        <EmptyState className="sb-extensions-page-empty">
          {t("no-extensions-available", {
            defaultValue: "No extensions available.",
          })}
        </EmptyState>
      ) : shown.length === 0 && (query || filter.value !== "all") ? (
        <EmptyState className="sb-extensions-page-empty" role="status">
          {query
            ? t("extensions-search-no-matches", { query })
            : t("extensions-page-filter-empty")}
        </EmptyState>
      ) : (
        <>
          {renderSection(
            "installed",
            t("installed-extensions", { defaultValue: "Installed" }),
            shown.filter((entry) => entry.installed),
            t("no-installed-extensions", {
              defaultValue: "You haven't installed any extensions yet.",
            })
          )}
          {renderSection(
            "available",
            t("available-extensions", { defaultValue: "Available" }),
            shown.filter((entry) => !entry.installed),
            t("no-available-extensions", {
              defaultValue:
                "There are no more extensions available to install.",
            })
          )}
        </>
      )}
      <UnusedSensitiveSettingsList
        unused={extensionSettings.getUnusedSensitiveProxies()}
        getExtensionTitle={catalog.nameOf}
        onClear={(extensionId, proxyId) =>
          extensionSettings.clearSensitiveValues(extensionId, proxyId)
        }
        t={t}
      />
    </SectionPage>
  );
}
