import "./ExtensionInfoPage.css";
import type { ComponentChildren } from "preact";
import { useSignal } from "@preact/signals";
import { useEffect, useMemo, useRef } from "preact/hooks";
import { baseLanguageTag, useI18n } from "../../i18n/I18nManager";
import { DEFAULT_UI_LANGUAGE } from "../../managers/ReadingUrlPath";
import type {
  Extension,
  ExtensionListEntry,
  ExtensionManager,
} from "../../managers/ExtensionManager";
import {
  parseSandboxManifest,
  splitSourcedExtensionId,
  type SandboxUploader,
} from "../../managers/ExtensionPermissions";
import {
  ExtensionTile,
  PermissionCards,
  SourceLabel,
  type ConsentPeople,
} from "../ExtensionConsentModal/ExtensionConsentModal";
import { withSlot } from "../../i18n/withSlot";
import {
  ExtensionPermissionsPanel,
  type PermissionsApi,
} from "../ExtensionConsentModal/ExtensionPermissionsPanel";
import { Button } from "../Button/Button";
import { ScreenshotViewer } from "../ScreenshotViewer/ScreenshotViewer";
import {
  ExtensionReviewBadges,
  ExtensionReviewControls,
  ExtensionReviewDetailRows,
  ExtensionReviewNotice,
  useExtensionReview,
} from "../ExtensionReview/ExtensionReview";
import {
  extensionReviewAddress,
  type ExtensionReviewsManager,
} from "../../managers/ExtensionReviewsManager";
import type { ModalManager } from "../../managers/ModalManager";

export type ExtensionInstallState =
  | "none"
  | "pending"
  | "downloaded"
  | "installed";

type InfoTab = "about" | "permissions" | "settings";

export interface ExtensionInfoPageProps {
  entry: ExtensionListEntry;
  /** Already translated (and branded) for display. */
  name: string;
  description: string;
  installState: ExtensionInstallState;
  extensions: PermissionsApi &
    Pick<ExtensionManager, "describeUploader" | "loadExtensionTranslations">;
  people?: ConsentPeople;
  /** Which extensions are verified. */
  reviews?: ExtensionReviewsManager;
  /** Whether the extension is compiled into the app, which makes it verified. */
  builtIn: boolean;
  /** Opens the dialog an admin marks an extension verified in. */
  modals?: ModalManager;
  /**
   * "narrow" stacks everything for the sidebar; "wide" lays it out across a
   * full-screen page, with the tabs down the side.
   */
  layout?: "narrow" | "wide";
  /** The page's breadcrumbs, which lead back to the list. */
  breadcrumbs?: ComponentChildren;
  originLabel?: string;
  installLabel?: string;
  onInstall?: () => void;
  onUninstall: () => void;
  /** The extension's settings form, or null when it has nothing to set. */
  settings: ComponentChildren | null;
}

/** Who uploaded the extension at `url`, once that's known. */
export function useExtensionUploader(
  extensions: Pick<ExtensionManager, "describeUploader" | "sandboxPermissions">,
  extensionId: string,
  url: string | null,
  useRunningVersion = true
): SandboxUploader | undefined {
  const fetched = useSignal<SandboxUploader | undefined>(undefined);
  const summary = useRunningVersion
    ? extensions.sandboxPermissions.value[extensionId]
    : undefined;
  // A running extension's summary already names its uploader; one that
  // isn't running is looked up here.
  useEffect(() => {
    fetched.value = undefined;
    if (!url || summary) {
      return;
    }
    let current = true;
    void extensions.describeUploader(url).then((found) => {
      if (current) {
        fetched.value = found;
      }
    });
    return () => {
      current = false;
    };
  }, [url, Boolean(summary)]);
  return summary?.uploader ?? fetched.value;
}

const TAB_ICONS: Record<InfoTab, string> = {
  about: "info",
  permissions: "shield",
  settings: "settings",
};

function ExtensionScreenshots(props: {
  snapshot?: boolean;
  extension: Extension;
  extensions: Pick<ExtensionManager, "loadExtensionTranslations">;
}) {
  const { extension, extensions } = props;
  const { t, language } = useI18n();
  const failed = useSignal<Set<string>>(new Set());
  const opened = useSignal<number | null>(null);
  const translationsReady = useSignal(false);
  const declared = extension.meta.screenshots ?? [];
  const hasCaptions = declared.some((shot) => shot.caption);

  useEffect(() => {
    if (
      props.snapshot ||
      baseLanguageTag(language) === DEFAULT_UI_LANGUAGE ||
      !hasCaptions
    )
      return;
    let current = true;
    translationsReady.value = false;
    void extensions.loadExtensionTranslations(extension).then(
      () => {
        if (current) translationsReady.value = true;
      },
      () => {
        // The inline English captions remain usable when the import fails.
      }
    );
    return () => {
      current = false;
    };
  }, [extension, extensions, language, hasCaptions, props.snapshot]);

  // Resource bundle updates do not change the language signal, so recompute
  // captions when the deferred translations have arrived.
  const screenshots = useMemo(
    () =>
      declared.flatMap((shot, index) => {
        if (failed.value.has(shot.src)) return [];
        const english = extension.meta.translations.en;
        const fallback =
          shot.caption && Object.hasOwn(english, shot.caption)
            ? english[shot.caption]
            : undefined;
        // A preview must not register translations over the live release.
        const inline =
          extension.meta.translations[language] ??
          extension.meta.translations[baseLanguageTag(language)];
        const translated = shot.caption
          ? props.snapshot
            ? inline && Object.hasOwn(inline, shot.caption)
              ? inline[shot.caption]
              : fallback
            : t(shot.caption, {
                ns: extension.meta.id,
                defaultValue: fallback ?? "",
              })
          : undefined;
        const caption = translated || undefined;
        return [
          {
            src: shot.src,
            caption,
            accessibleName: caption ?? t("screenshot-name", { n: index + 1 }),
          },
        ];
      }),
    [
      declared,
      failed.value,
      language,
      translationsReady.value,
      extension,
      t,
      props.snapshot,
    ]
  );
  const remove = (src: string) => {
    failed.value = new Set([...failed.value, src]);
  };

  if (screenshots.length === 0) return null;
  return (
    <section className="sb-extension-info-section sb-extension-screenshots">
      <h2 className="sb-extension-info-heading">
        {t("extension-screenshots")}
      </h2>
      <div className="sb-extension-screenshot-strip">
        {screenshots.map((shot, index) => (
          <button
            key={index}
            type="button"
            className="sb-extension-screenshot"
            aria-label={shot.accessibleName}
            onClick={() => (opened.value = index)}
          >
            <img
              referrerPolicy="no-referrer"
              src={shot.src}
              alt=""
              loading="lazy"
              onError={() => remove(shot.src)}
            />
          </button>
        ))}
      </div>
      {opened.value !== null && (
        <ScreenshotViewer
          screenshots={screenshots}
          initialIndex={opened.value}
          onClose={() => (opened.value = null)}
          onImageError={remove}
        />
      )}
    </section>
  );
}

/**
 * Everything about one extension in one place: what it is and can do, and,
 * once it's installed, its permissions, its settings and uninstalling it.
 */
export function ExtensionInfoPage(props: ExtensionInfoPageProps) {
  const { entry, name, installState, extensions } = props;
  const wide = props.layout === "wide";
  const { t } = useI18n();
  const tab = useSignal<InfoTab>("about");
  const pageRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  // Opened from partway down the list, the page would start scrolled.
  useEffect(() => {
    pageRef.current?.scrollIntoView?.({ block: "start" });
    titleRef.current?.focus({ preventScroll: true });
  }, [entry.id]);

  const extension = entry.extension;
  const url = extension && "url" in extension ? extension.url : null;
  const summary = entry.installed
    ? extensions.sandboxPermissions.value[entry.id]
    : undefined;
  const uploader = useExtensionUploader(
    extensions,
    entry.id,
    url,
    entry.installed
  );
  const { builtIn } = props;
  const reviewAddress = extensionReviewAddress(
    entry.id,
    entry.registryReleaseId
  );
  const review = useExtensionReview(props.reviews, reviewAddress, builtIn);
  const installed =
    installState === "installed" || installState === "downloaded";

  const sourced = splitSourcedExtensionId(entry.id);
  let sourceHost: string | null = null;
  try {
    const source = url ?? sourced?.source;
    sourceHost = source ? new URL(source).host : null;
  } catch {
    sourceHost = null;
  }
  const version = summary?.version ?? extension?.meta.version ?? null;
  const manifest =
    url && extension ? parseSandboxManifest(extension.meta) : null;

  const tabs: InfoTab[] = installed
    ? [
        "about",
        ...(summary ? (["permissions"] as const) : []),
        ...(props.settings ? (["settings"] as const) : []),
      ]
    : ["about"];
  const shownTab = tabs.includes(tab.value) ? tab.value : "about";

  const tabLabel = (key: InfoTab) =>
    key === "about"
      ? t("extension-info-tab-about")
      : key === "permissions"
        ? t("extension-info-tab-permissions")
        : t("extension-info-tab-settings");

  const statusLabel =
    installState === "installed"
      ? t("extension-state-installed", { defaultValue: "Installed" })
      : installState === "downloaded"
        ? t("extension-state-downloaded", { defaultValue: "Downloaded" })
        : installState === "pending"
          ? t("extension-state-pending", { defaultValue: "Installing…" })
          : null;

  const details = (
    <section
      className={`sb-extension-info-section${wide ? " sb-extension-info-card" : ""}`}
    >
      <h2 className="sb-extension-info-heading">
        {t("extension-info-details")}
      </h2>
      <dl className="sb-extension-info-details">
        {props.originLabel && (
          <>
            <dt>{t("store-origin")}</dt>
            <dd>{props.originLabel}</dd>
          </>
        )}
        {version && (
          <>
            <dt>{t("extension-info-version")}</dt>
            <dd>{version}</dd>
          </>
        )}
        {(sourced || sourceHost) && (
          <>
            <dt>
              {entry.registryReleaseId
                ? t("store-publisher-source")
                : t("extension-info-hosted-at")}
            </dt>
            <dd>{sourced?.source ?? sourceHost}</dd>
          </>
        )}
        <dt>{t("extension-info-id")}</dt>
        <dd className="sb-extension-info-id">
          {sourced?.declaredId ?? entry.id}
        </dd>
        <ExtensionReviewDetailRows review={review} builtIn={builtIn} />
      </dl>
    </section>
  );

  const description = props.description && (
    <p className="sb-extension-info-description">{props.description}</p>
  );

  const unreviewed = url && <ExtensionReviewNotice review={review} />;

  const reviewControls = !builtIn && props.reviews && props.modals && (
    <ExtensionReviewControls
      reviews={props.reviews}
      modals={props.modals}
      name={name}
      extensionId={reviewAddress}
    />
  );

  const installButton = !installed && props.onInstall && (
    <Button
      variant="primary"
      size="lg"
      shape="pill"
      className="sb-extension-info-install"
      loading={installState === "pending"}
      onClick={props.onInstall}
    >
      {installState === "pending"
        ? t("extension-state-pending", { defaultValue: "Installing…" })
        : (props.installLabel ?? t("install", { defaultValue: "Install" }))}
    </Button>
  );

  const uninstallButton = installed && (
    <Button
      tone="danger"
      size="lg"
      shape="pill"
      className="sb-extension-info-uninstall"
      onClick={props.onUninstall}
    >
      {wide
        ? t("uninstall", { defaultValue: "Uninstall" })
        : t("extension-info-uninstall", { name })}
    </Button>
  );

  const whatItCanDo = !summary && manifest?.ok && (
    <section className="sb-extension-info-section">
      <h2 className="sb-extension-info-heading">
        {t("extension-info-what-it-can-do")}
      </h2>
      <div className="sb-extension-info-abilities">
        {manifest.manifest.permissions.length +
          manifest.manifest.network.length >
          0 && (
          <div className="sb-extension-info-ability-group">
            <h3 className="sb-extension-consent-section-title">
              {t("extension-consent-now")}
            </h3>
            <PermissionCards
              permissions={manifest.manifest.permissions}
              network={manifest.manifest.network}
              embedOrigins={manifest.manifest.embedOrigins}
            />
          </div>
        )}
        {manifest.manifest.optionalPermissions.length > 0 && (
          <div className="sb-extension-info-ability-group">
            <h3 className="sb-extension-consent-section-title">
              {t("extension-consent-later")}
            </h3>
            <PermissionCards
              permissions={manifest.manifest.optionalPermissions}
              network={[]}
            />
          </div>
        )}
      </div>
      {manifest.manifest.permissions.length +
        manifest.manifest.network.length +
        manifest.manifest.optionalPermissions.length ===
        0 && (
        <p className="sb-extension-consent-text">
          {t("extension-consent-nothing")}
        </p>
      )}
    </section>
  );

  const screenshots = extension && (
    <ExtensionScreenshots
      key={entry.registryReleaseId ?? entry.id}
      snapshot={!!entry.registryReleaseId}
      extension={extension}
      extensions={extensions}
    />
  );

  const about = wide ? (
    <div className="sb-extension-info-about">
      <div className="sb-extension-info-about-main">
        {description}
        {screenshots}
        {whatItCanDo}
        {unreviewed}
      </div>
      {details}
      {reviewControls}
    </div>
  ) : (
    <div className="sb-extension-info-panel">
      {description}
      {screenshots}
      {installButton}
      {unreviewed}
      {whatItCanDo}
      {details}
      {reviewControls}
      {uninstallButton}
    </div>
  );

  const identity = (
    <>
      <span className="sb-extension-info-tile">
        <ExtensionTile
          request={{
            extensionId: entry.id,
            title: name,
            icon: extension?.meta.icon,
          }}
        />
      </span>
      <div className="sb-extension-info-identity">
        <div className="sb-extension-info-title-row">
          <h1 className="sb-extension-info-title" tabIndex={-1} ref={titleRef}>
            {name}
          </h1>
          {statusLabel && (
            <span
              className={`sb-extension-info-status sb-extension-info-status-${installState}`}
            >
              {installState === "installed" && (
                <span className="material-symbols-outlined" aria-hidden="true">
                  check
                </span>
              )}
              {statusLabel}
            </span>
          )}
          <ExtensionReviewBadges review={review} builtIn={builtIn} focusable />
        </div>
        <p className="sb-extension-consent-source">
          {sourceHost
            ? withSlot(
                (host) =>
                  version
                    ? t("extension-consent-source-version", {
                        version,
                        host,
                      })
                    : t("extension-consent-from", { host }),
                <SourceLabel
                  source={{ sourceHost, uploader }}
                  people={props.people}
                />
              )
            : (props.originLabel ?? t("extension-info-built-in"))}
        </p>
        {wide && !installed && description}
      </div>
    </>
  );

  const tabList = tabs.length > 1 && (
    <div
      className="sb-extension-info-tabs"
      role="tablist"
      aria-label={name}
      aria-orientation={wide ? "vertical" : undefined}
      onKeyDown={(event) => {
        const row = event.currentTarget;
        const rtl = !wide && getComputedStyle(row).direction === "rtl";
        const next = wide ? "ArrowDown" : rtl ? "ArrowLeft" : "ArrowRight";
        const previous = wide ? "ArrowUp" : rtl ? "ArrowRight" : "ArrowLeft";
        let index = tabs.indexOf(shownTab);
        if (event.key === next) index = (index + 1) % tabs.length;
        else if (event.key === previous)
          index = (index + tabs.length - 1) % tabs.length;
        else if (event.key === "Home") index = 0;
        else if (event.key === "End") index = tabs.length - 1;
        else return;
        event.preventDefault();
        tab.value = tabs[index]!;
        row.querySelectorAll<HTMLButtonElement>('[role="tab"]')[index]?.focus();
      }}
      style={{ "--sb-extension-info-tab-count": tabs.length }}
    >
      {tabs.map((key) => (
        <button
          key={key}
          type="button"
          role="tab"
          tabIndex={shownTab === key ? 0 : -1}
          id={`sb-extension-info-tab-${key}`}
          aria-selected={shownTab === key}
          aria-controls="sb-extension-info-tabpanel"
          className="sb-extension-info-tab"
          onClick={() => (tab.value = key)}
        >
          {wide && (
            <span className="material-symbols-outlined" aria-hidden="true">
              {TAB_ICONS[key]}
            </span>
          )}
          {tabLabel(key)}
        </button>
      ))}
    </div>
  );

  const tabPanel = (
    <div
      id="sb-extension-info-tabpanel"
      className="sb-extension-info-tabpanel"
      role={tabs.length > 1 ? "tabpanel" : undefined}
      aria-labelledby={
        tabs.length > 1 ? `sb-extension-info-tab-${shownTab}` : undefined
      }
    >
      {shownTab === "about" && about}
      {shownTab === "permissions" && (
        <ExtensionPermissionsPanel
          extensions={extensions}
          extensionId={entry.id}
          name={name}
        />
      )}
      {shownTab === "settings" && (
        <div className="sb-extension-info-panel sb-extension-info-settings">
          {props.settings}
        </div>
      )}
    </div>
  );

  if (wide) {
    return (
      <div className="sb-extension-info sb-extension-info-wide" ref={pageRef}>
        {props.breadcrumbs}
        <section
          className={`sb-extension-info-hero${installed ? "" : " sb-extension-info-hero-card"}`}
        >
          {identity}
          {installed ? (
            uninstallButton
          ) : (
            <div className="sb-extension-info-hero-actions">
              {unreviewed}
              {installButton}
              {installButton && !props.installLabel && (
                <span className="sb-extension-info-install-note">
                  {t("extension-info-install-note")}
                </span>
              )}
            </div>
          )}
        </section>
        {installed ? (
          <div className="sb-extension-info-body">
            {tabList}
            {tabPanel}
          </div>
        ) : (
          <div className="sb-extension-info-body">
            <div className="sb-extension-info-body-main">
              {screenshots}
              {whatItCanDo}
            </div>
            <aside className="sb-extension-info-aside">
              {details}
              {reviewControls}
            </aside>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="sb-settings-page sb-extension-info" ref={pageRef}>
      {props.breadcrumbs}
      <header className="sb-extension-info-header">{identity}</header>
      {tabList}
      {tabPanel}
    </div>
  );
}
