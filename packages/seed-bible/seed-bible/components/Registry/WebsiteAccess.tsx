import "./WebsiteAccess.css";
import { normalizeEmbedOrigin } from "../../extensions/embedOrigins";
import { SANDBOX_METHOD_PERMISSIONS } from "../../extensions/protocol";
import { useI18n } from "../../i18n/I18nManager";
import type { RegistryRelease } from "../../managers/extensionRegistrySchema";

// Compare effective grants. Keep the submitted spellings in the immutable
// snapshot and in the full manifest shown below this summary.
function sites(release?: RegistryRelease) {
  return new Set(
    release?.extension.meta.embedOrigins?.map(
      (site) => normalizeEmbedOrigin(site) ?? site
    )
  );
}

export function WebsiteAccess({
  release,
  published,
}: {
  release: RegistryRelease;
  published?: RegistryRelease;
}) {
  const { t } = useI18n();
  const before = sites(published);
  const after = sites(release);
  if (!before.size && !after.size) return null;
  const groups = [
    [t("registry-sites-added"), [...after].filter((site) => !before.has(site))],
    [
      t("registry-sites-retained"),
      [...after].filter((site) => before.has(site)),
    ],
    [
      t("registry-sites-removed"),
      [...before].filter((site) => !after.has(site)),
    ],
  ] as const;
  return (
    <section className="sb-registry-sites">
      <h4>
        {t("registry-website-access")}{" "}
        <code>{SANDBOX_METHOD_PERMISSIONS["embeds.open"]}</code>
      </h4>
      <dl>
        {groups.map(
          ([label, origins]) =>
            origins.length > 0 && (
              <div key={label}>
                <dt>{label}</dt>
                {origins.map((origin) => (
                  <dd key={origin}>
                    <bdi dir="ltr">{origin}</bdi>
                  </dd>
                ))}
              </div>
            )
        )}
      </dl>
    </section>
  );
}
