import "./ExtensionConsentModal.css";
import { useSignal } from "@preact/signals";
import { useI18n } from "../../i18n/I18nManager";
import type { ExtensionManager } from "../../managers/ExtensionManager";
import { PermissionCards, type ConsentLine } from "./ExtensionConsentModal";
import { Switch } from "../Switch/Switch";

export type PermissionsApi = Pick<
  ExtensionManager,
  "sandboxPermissions" | "setOptionalPermission" | "setEmbedAutoLoad"
>;

/**
 * What a running sandboxed extension may do: what it needs, locked, and a
 * switch for each optional permission, saved (and the extension restarted)
 * as soon as it's flipped.
 */
export function ExtensionPermissionsPanel({
  extensions,
  extensionId,
  name,
}: {
  extensions: PermissionsApi;
  extensionId: string;
  name: string;
}) {
  const { t } = useI18n();
  const saving = useSignal(false);
  const outcome = useSignal<"saved" | "failed" | "site" | null>(null);
  const summary = extensions.sandboxPermissions.value[extensionId];
  if (!summary) {
    return (
      <p className="sb-extension-consent-text">
        {t("extension-permissions-not-running")}
      </p>
    );
  }

  const toggle = async (
    change: () => Promise<boolean>,
    saved: "site" | "saved"
  ) => {
    saving.value = true;
    try {
      outcome.value = (await change()) ? saved : "failed";
    } catch (err) {
      console.error(`Could not change ${extensionId}'s permissions:`, err);
      outcome.value = "failed";
    } finally {
      saving.value = false;
    }
  };

  const control = (line: ConsentLine) => {
    if (!line.permission || summary.required.includes(line.permission)) {
      return (
        <span className="sb-extension-permissions-needed">
          <span className="material-symbols-outlined" aria-hidden="true">
            lock
          </span>
          {t("extension-permissions-needed")}
        </span>
      );
    }
    const permission = line.permission;
    const on = summary.granted.includes(permission);
    return (
      <Switch
        aria-label={line.label}
        checked={on}
        disabled={saving.value}
        onToggled={(checked) =>
          void toggle(
            () =>
              extensions.setOptionalPermission(
                extensionId,
                permission,
                checked
              ),
            "saved"
          )
        }
      />
    );
  };

  const hasNeeded =
    summary.required.some(
      (permission) =>
        permission !== "embed:external" || !summary.embedOrigins?.length
    ) || summary.network.length > 0;
  const hasSites = !!summary.embedOrigins?.length;
  const hasAny = hasSites || hasNeeded || summary.optional.length > 0;

  return (
    <div className="sb-extension-consent sb-extension-permissions">
      <p
        className={`sb-extension-consent-notice sb-extension-permissions-status-${outcome.value ?? "idle"}`}
        role="status"
      >
        <span
          className="material-symbols-outlined sb-extension-consent-notice-icon"
          aria-hidden="true"
        >
          {outcome.value === "saved" || outcome.value === "site"
            ? "check_circle"
            : outcome.value === "failed"
              ? "error"
              : hasSites
                ? "info"
                : "restart_alt"}
        </span>
        {outcome.value === "site"
          ? t("extension-embed-saved")
          : outcome.value === "saved"
            ? t("extension-permissions-saved", { name })
            : outcome.value === "failed"
              ? t("extension-permissions-failed")
              : hasSites
                ? t("extension-embed-settings")
                : t("extension-permissions-restart-note", { name })}
      </p>
      {hasSites && summary.optional.length > 0 && (
        <p className="sb-extension-consent-text">
          {t("extension-embed-optional-restart", { name })}
        </p>
      )}
      {hasAny ? (
        <PermissionCards
          permissions={[...summary.required, ...summary.optional]}
          network={summary.network}
          embedOrigins={summary.embedOrigins}
          embedChoice={(origin) => (
            <label className="sb-extension-embed-switch">
              {t("extension-embed-remember")}
              <Switch
                aria-label={t("extension-embed-remember-site", { origin })}
                checked={summary.autoLoadOrigins?.includes(origin) ?? false}
                disabled={saving.value}
                onToggled={(enabled) =>
                  void toggle(
                    () =>
                      extensions.setEmbedAutoLoad(extensionId, origin, enabled),
                    "site"
                  )
                }
              />
            </label>
          )}
          control={control}
        />
      ) : (
        <p className="sb-extension-consent-text">
          {t("extension-consent-nothing")}
        </p>
      )}
      {(hasNeeded || hasSites) && (
        <p className="sb-extension-consent-note">
          {hasNeeded && t("extension-permissions-needed-note", { name })}
          {hasNeeded && hasSites && " "}
          {hasSites && t("extension-embed-uninstall", { name })}
        </p>
      )}
    </div>
  );
}
