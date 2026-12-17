import { EmptyState } from "../EmptyState/EmptyState";
import "../visuallyHidden.inline.css";
import "../SectionPage/SectionPage.css";
import "./ExtensionsPage.css";

import { useSignal } from "@preact/signals";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import type { RegistryCatalogEntry } from "../../managers/registryCatalog";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useId } from "preact/hooks";
import { discover, categories, type Category, type Filter } from "./discovery";

import { RegistryPanel, canSubmit } from "../Registry/RegistryPanel";
import { StoreDetails } from "./StoreDetails";
import { useI18n } from "../../i18n/I18nManager";
import { MaterialIcon } from "../icons";
import { SearchBar } from "../SearchBar/SearchBar";
import { useExtensionCatalog } from "../SettingsPage/useExtensionCatalog";
import { ExtensionCard, FeaturedPick } from "./StoreCards";
import { UnusedSensitiveSettingsList } from "../ExtensionSettingsForm/SensitiveSettingsForm";
import { Button } from "../Button/Button";
import { IconButton } from "../IconButton/IconButton";
import { SEED_BIBLE_EXTENSION_DOCS_URL } from "../../app/publicLinks";
export const EXTENSIONS_PANE_ID = "extensions-pane";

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

function RegistryStatus({ state }: { state: SeedBibleState }) {
  const { t } = useI18n();
  const registry = state.extensions.registry;
  const status = registry?.status.value;
  if (!registry || !status || !["loading", "error", "stale"].includes(status))
    return null;
  return (
    <div className="sb-store-status">
      <span role="status">
        {status === "loading"
          ? t("extensions-store-loading")
          : status === "stale"
            ? t("extensions-store-stale")
            : t("extensions-store-offline")}
      </span>
      {status !== "loading" && (
        <button type="button" onClick={() => void registry.refresh()}>
          {t("try-again")}
        </button>
      )}
    </div>
  );
}

export function ExtensionsPage({
  state,
  breadcrumbs,
}: {
  state: SeedBibleState;
  breadcrumbs?: (name?: string, back?: () => void) => ComponentChildren;
}) {
  const { extensionSettings } = state;
  const { t, language } = useI18n();
  const compact = !!breadcrumbs;
  const sectionId = useId();
  const catalog = useExtensionCatalog(state);
  const publishing = useSignal(false);
  const publisherTrigger = useRef<HTMLButtonElement>(null);
  const publisherHeading = useRef<HTMLHeadingElement>(null);
  const searchQuery = useSignal("");
  const category = useSignal<Category | "all">("all");
  const filter = useSignal<Filter>("all");
  const selectedId = useSignal<string | null>(null);
  const openId = compact ? selectedId.value : state.extensionsPageEntryId.value;
  const detail = openId ? catalog.itemById(openId) : null;
  const registry = state.extensions.registry;
  const status = registry?.status.value;
  const loading = status === "idle" || status === "loading";
  // Wait for a deep link's first catalog, but close a removed item even
  // when the reader uninstalls it during a background refresh.
  const lastDetail = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (openId && !detail && (!loading || lastDetail.current === openId)) {
      if (compact) selectedId.value = null;
      else state.openExtensions();
    }
    lastDetail.current = detail?.id;
  }, [openId, detail?.id, loading, compact, state]);

  const root = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const previous = useRef<{ id: string; featured: boolean } | null>(null);
  useEffect(() => {
    if (compact) void state.extensions.registry?.refresh();
  }, [compact, state.extensions.registry]);
  const open = (id: string, featured = false) => {
    previous.current = { id, featured };
    if (compact) selectedId.value = id;
    else state.openExtensions(id);
  };
  useLayoutEffect(() => {
    if (!detail && previous.current) {
      const old = previous.current;
      const trigger = Array.from(
        root.current?.querySelectorAll<HTMLElement>("[data-store-id]") ?? []
      ).find(
        (node) =>
          node.dataset.storeId === old.id &&
          node.hasAttribute("data-pick") === old.featured
      );
      (trigger ?? searchInput.current)?.focus();
      previous.current = null;
    }
  }, [detail?.id]);
  const showPublisher = publishing.value && canSubmit(state) && !detail;
  const wasPublishing = useRef(false);
  useLayoutEffect(() => {
    if (showPublisher) publisherHeading.current?.focus();
    else if (wasPublishing.current) {
      publishing.value = false;
      publisherTrigger.current?.focus();
    }
    wasPublishing.current = showPublisher;
  }, [showPublisher]);

  const pageClass = compact
    ? "sb-settings-page sb-store-compact"
    : "sb-section-page sb-extensions-page";
  if (showPublisher) {
    const title = t("registry-my-submissions");
    const back = () => (publishing.value = false);
    return (
      <div className={pageClass}>
        {breadcrumbs?.(title, back)}
        <div className="sb-store-publisher">
          {!compact && (
            <Button
              variant="ghost"
              icon={
                <MaterialIcon className="rtl-mirror">arrow_back</MaterialIcon>
              }
              onClick={back}
            >
              {t("registry-back")}
            </Button>
          )}
          <h1 ref={publisherHeading} tabIndex={-1}>
            {title}
          </h1>
          <p>{t("registry-publisher-intro")}</p>
          <RegistryPanel state={state} />
        </div>
      </div>
    );
  }
  if (detail) {
    const page = (
      <StoreDetails
        key={detail.id}
        state={state}
        catalog={catalog}
        item={detail}
        layout={compact ? "narrow" : "wide"}
        breadcrumbs={breadcrumbs?.(
          catalog.nameOf(detail.id),
          () => (selectedId.value = null)
        )}
      />
    );
    return compact ? (
      page
    ) : (
      <div className="sb-section-page sb-extensions-page">{page}</div>
    );
  }
  const items = catalog.items;
  const query = searchQuery.value.trim();
  const {
    options,
    selected,
    browsing,
    counts,
    picks,
    installed,
    available,
    showSources,
  } = discover(items, {
    filter: filter.value,
    category: category.value,
    query,
    language,
    hasCatalog:
      registry?.hasCatalog?.value ?? items.some((item) => item.listing),
    loading,
    nameOf: catalog.nameOf,
    descriptionOf: catalog.descriptionOf,
  });
  const resultCount = installed.length + available.length;
  const emptyClass = compact
    ? "sb-settings-empty-state"
    : "sb-extensions-page-empty";
  const filters: Record<Filter, string> = {
    all: t("extensions-page-filter-all"),
    installed: t("installed-extensions", { defaultValue: "Installed" }),
    available: t("available-extensions", { defaultValue: "Available" }),
    "built-in": t("extensions-page-filter-built-in"),
    linked: t("extensions-page-filter-linked"),
  };

  const emptyMessage =
    !query && !counts.all && !counts.installed
      ? loading
        ? ""
        : t("no-extensions-available", {
            defaultValue: "No extensions available.",
          })
      : query
        ? t("extensions-search-no-matches", {
            query,
          })
        : t("extensions-page-filter-empty");
  const label =
    selected === "all" ? filters[filter.value] : t(categories[selected].label);
  const summary = `${label} (${resultCount})`;
  const filterButton = (key: Filter, label: string) => (
    <button
      key={key}
      type="button"
      className="sb-extensions-page-filter"
      aria-pressed={filter.value === key}
      onClick={() => (filter.value = key)}
    >
      <span>{label}</span>
      <span className="sb-extensions-page-filter-count">{counts[key]}</span>
    </button>
  );

  const renderSection = (
    key: "installed" | "available",
    title: string,
    entries: RegistryCatalogEntry[],
    emptyMessage: string
  ) => {
    if (!browsing && !entries.length) return null;
    return (
      <section
        className={
          compact ? "sb-extensions-section" : "sb-extensions-page-section"
        }
        aria-labelledby={`${sectionId}-${key}`}
      >
        <h2
          id={`${sectionId}-${key}`}
          className={
            compact
              ? "sb-extensions-section-title"
              : "sb-extensions-page-section-title"
          }
        >
          {title}
        </h2>
        {entries.length === 0 ? (
          <EmptyState className={emptyClass}>{emptyMessage}</EmptyState>
        ) : (
          <ul
            className={
              compact ? "sb-extensions-group" : "sb-extensions-page-grid"
            }
          >
            {entries.map((entry) => (
              <ExtensionCard
                key={entry.id}
                state={state}
                catalog={catalog}
                item={entry}
                open={open}
                compact={compact}
              />
            ))}
          </ul>
        )}
      </section>
    );
  };

  return (
    <div ref={root} className={pageClass}>
      {breadcrumbs?.()}
      <div className="sb-extensions-page-toolbar">
        <h2>
          {picks.length ? t("extensions-featured") : t("extensions-page-back")}
        </h2>
        <SearchBar
          inputRef={searchInput}
          dir="auto"
          className="sb-extensions-page-search"
          value={searchQuery.value}
          onInput={(value) => {
            searchQuery.value = value;
          }}
          placeholder={t("extensions-search")}
        />
        <div className="sb-extensions-page-toolbar-actions">
          {canSubmit(state) && (
            <Button
              variant="ghost"
              size="sm"
              icon="publish"
              buttonRef={publisherTrigger}
              className="sb-store-publisher-trigger"
              onClick={() => (publishing.value = true)}
            >
              {t("registry-my-submissions")}
            </Button>
          )}
          <Button
            size="sm"
            icon="menu_book"
            aria-label={t("docs-link-label", { defaultValue: "Docs" })}
            href={SEED_BIBLE_EXTENSION_DOCS_URL}
            target="_blank"
          >
            <span className="sb-store-docs-label">
              {t("docs-link-label", { defaultValue: "Docs" })}
            </span>
          </Button>
        </div>
      </div>
      <RegistryStatus state={state} />
      {picks.length > 0 && (
        <div
          className="sb-featured"
          role="group"
          aria-label={t("extensions-featured")}
        >
          {picks.map((pick) => (
            <FeaturedPick
              key={pick.item.id + pick.feature.artwork}
              pick={pick}
              title={catalog.listingName(pick.item.id)}
              open={open}
            />
          ))}
        </div>
      )}
      <div className="sb-extensions-page-columns">
        <nav
          className="sb-extensions-page-filters"
          aria-label={t("extensions-page-filters")}
        >
          <div className="sb-store-sidebar">
            {filterButton("all", filters.all)}
            {filterButton("installed", filters.installed)}
            {filterButton("available", filters.available)}
            <hr className="sb-extensions-page-filters-divider" />
            <span className="sb-extensions-page-filters-title">
              {t("extensions-categories")}
            </span>
            {options.map((key) => (
              <button
                key={key}
                type="button"
                className="sb-store-category"
                aria-pressed={selected === key}
                onClick={() =>
                  (category.value = selected === key ? "all" : key)
                }
              >
                <MaterialIcon aria-hidden="true">
                  {categories[key].icon}
                </MaterialIcon>
                {t(categories[key].label)}
              </button>
            ))}
            {showSources && (
              <>
                <hr className="sb-extensions-page-filters-divider" />
                <span className="sb-extensions-page-filters-title">
                  {t("extensions-page-made-by")}
                </span>
                {filterButton("built-in", filters["built-in"])}
                {filterButton("linked", filters.linked)}
              </>
            )}
          </div>
          <select
            aria-label={t("extensions-page-filters")}
            value={filter.value}
            onChange={(event) =>
              (filter.value = event.currentTarget.value as Filter)
            }
          >
            {(Object.keys(filters) as Filter[])
              .filter(
                (key) => showSources || (key !== "built-in" && key !== "linked")
              )
              .map((key) => (
                <option key={key} value={key}>
                  {filters[key]} ({counts[key]})
                </option>
              ))}
          </select>
          <select
            aria-label={t("extensions-categories")}
            value={selected}
            onChange={(event) =>
              (category.value = event.currentTarget.value as Category | "all")
            }
          >
            <option value="all">{t("extensions-all-categories")}</option>
            {options.map((key) => (
              <option key={key} value={key}>
                {t(categories[key].label)}
              </option>
            ))}
          </select>
        </nav>

        <div className="sb-extensions-page-main">
          {catalog.activeCustomization && (
            <p className="sb-extensions-page-note">
              {t("extensions-for-active-customization-scoped", {
                defaultValue:
                  "Showing extensions for {{name}}. Changes you make here only apply while you're using it.",
                name: catalog.activeCustomization.name,
              })}
            </p>
          )}
          <span className="sb-visually-hidden" role="status">
            {resultCount ? summary : emptyMessage}
          </span>
          {!browsing && (
            <div className="sb-store-results">
              <span>{summary}</span>
              <button
                type="button"
                onClick={() => {
                  searchQuery.value = "";
                  filter.value = "all";
                  category.value = "all";
                  searchInput.current?.focus();
                }}
              >
                {t("extensions-clear-filters")}
              </button>
            </div>
          )}
          {!resultCount ? (
            emptyMessage && (
              <EmptyState className={emptyClass}>{emptyMessage}</EmptyState>
            )
          ) : (
            <>
              {renderSection(
                "installed",
                t("installed-extensions", { defaultValue: "Installed" }),
                installed,
                t("no-installed-extensions", {
                  defaultValue: "You haven't installed any extensions yet.",
                })
              )}
              {renderSection(
                "available",
                t("available-extensions", { defaultValue: "Available" }),
                available,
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
        </div>
      </div>
    </div>
  );
}
