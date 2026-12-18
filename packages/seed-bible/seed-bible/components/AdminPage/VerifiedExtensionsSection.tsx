import { useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import { parseRegistryReviewAddress } from "../../managers/ExtensionReviewsManager";
import { readRegistryRelease } from "../../managers/extensionRegistry";
import { splitSourcedExtensionId } from "../../managers/ExtensionPermissions";
import type { HostedRegistryListing } from "../../managers/extensionRegistrySchema";
import { useI18n } from "../../i18n/I18nManager";
import { Button } from "../Button/Button";
import { EmptyState } from "../EmptyState/EmptyState";
import { LoadingStatus } from "../LoadingStatus/LoadingStatus";
import { openVerifyExtensionModal } from "../ExtensionReview/ExtensionReview";

type ReviewedRelease = Pick<
  HostedRegistryListing,
  "id" | "translations" | "version"
>;

// Resolve only the releases in the verified list. Prefer the local catalog,
// then read missing historical snapshots one at a time while the list is open.
function useReviewedReleases(
  state: SeedBibleState,
  addresses: string[] | null | false
) {
  const releases = useSignal(new Map<string, ReviewedRelease>());
  const registry = state.extensions?.registry;
  useEffect(() => {
    if (!addresses || !registry?.baseUrl) return;
    let active = true;
    const baseUrl = registry.baseUrl;
    const resolve = async () => {
      const known = new Map<string, ReviewedRelease>();
      for (const item of registry.listings.peek())
        if (item.kind === "hosted") known.set(item.releaseId, item);
      releases.value = known;
      for (const address of addresses) {
        const key = parseRegistryReviewAddress(address);
        if (!key || releases.peek().has(key.releaseId)) continue;
        const release = await readRegistryRelease(baseUrl, key.releaseId);
        if (!active) return;
        if (release)
          releases.value = new Map(releases.peek()).set(
            key.releaseId,
            release.extension.meta
          );
      }
    };
    void resolve();
    return () => {
      active = false;
    };
  }, [addresses, registry]);
  return releases.value;
}

/**
 * Every extension the reviews record marks verified, with what it says about
 * each. Admins of that record can edit the details or take the mark away.
 */
export function VerifiedExtensionsSection(props: { state: SeedBibleState }) {
  const { state } = props;
  const reviews = state.extensionReviews;
  const { t, language } = useI18n();
  // The ids the record listed, in its order; null while listing, false when it failed.
  const listed = useSignal<string[] | null | false>(null);
  const releases = useReviewedReleases(state, listed.value);
  const removing = useSignal<string | null>(null);
  const removeFailed = useSignal<string | null>(null);
  const canManage = reviews.canManage.value;

  const list = async () => {
    listed.value = null;
    listed.value = (await reviews.listVerified()) ?? false;
  };

  useEffect(() => {
    reviews.checkCanManage();
    if (reviews.recordName) {
      void list();
    }
  }, [reviews]);

  if (!reviews.recordName) {
    return (
      <EmptyState size="panel" icon="verified">
        {t("admin-verified-no-record", {
          defaultValue:
            "This build has no extension reviews record, so no extension can be verified.",
        })}
      </EmptyState>
    );
  }

  const nameOf = (id: string, defaultValue = id) =>
    // Extensions name themselves in their own namespace, once loaded.
    // eslint-disable-next-line seed-bible-i18n/translation-missing-keys
    t("title", { ns: id, defaultValue });

  const labelFor = (address: string) => {
    const key = parseRegistryReviewAddress(address);
    if (!key) {
      const name = nameOf(address);
      return { name, detail: name === address ? null : address };
    }
    const digest = key.releaseId.slice(0, 12);
    const release = releases.get(key.releaseId);
    const id = key.id ?? release?.id;
    if (!id)
      return {
        name: t("extension-info-version", { defaultValue: "Version" }),
        detail: digest,
      };
    const source = splitSourcedExtensionId(id);
    const declaredId = source?.declaredId ?? id;
    const translations = release?.id === id ? release.translations : undefined;
    const name = translations
      ? (translations[language] ?? translations.en).title
      : nameOf(id, declaredId);
    // The sourced ID may be hundreds of characters long. Keep the full
    // address for operations, and show the publisher host and release here.
    const detail = [
      source && new URL(source.source).host,
      declaredId !== name && declaredId,
      release?.version,
      digest,
    ]
      .filter(Boolean)
      .join(" · ");
    return { name, detail };
  };

  const unverify = async (extensionId: string) => {
    removing.value = extensionId;
    removeFailed.value = null;
    if (!(await reviews.unverify(extensionId))) {
      removeFailed.value = extensionId;
    }
    removing.value = null;
  };

  const ids = listed.value;

  return (
    <>
      <p className="sb-admin-page-intro">
        {t("admin-verified-intro", {
          defaultValue:
            "Extensions marked verified show a Verified mark, with the date and public notes below, to everyone.",
        })}
      </p>
      {!canManage && (
        <p className="sb-admin-page-intro">
          {t("admin-verified-read-only", {
            defaultValue:
              "Only admins of the extension reviews record can change these.",
          })}
        </p>
      )}

      {ids === false ? (
        <EmptyState
          role="alert"
          action={
            <Button onClick={() => void list()}>
              {t("try-again", { defaultValue: "Try again" })}
            </Button>
          }
        >
          {t("admin-verified-load-failed", {
            defaultValue: "Couldn't load the verified extensions.",
          })}
        </EmptyState>
      ) : ids === null ? (
        <LoadingStatus>
          {t("admin-verified-loading", {
            defaultValue: "Loading verified extensions…",
          })}
        </LoadingStatus>
      ) : ids.length === 0 ? (
        <EmptyState icon="verified">
          {t("admin-verified-empty", {
            defaultValue: "No extensions are marked verified yet.",
          })}
        </EmptyState>
      ) : (
        <ul
          className="sb-admin-verified-list"
          aria-label={t("admin-section-verified", {
            defaultValue: "Verified extensions",
          })}
        >
          {ids.map((extensionId) => {
            const review = reviews.reviews.value[extensionId] ?? null;
            const verified = review?.verified === true;
            const { name, detail } = labelFor(extensionId);
            return (
              <li key={extensionId} className="sb-admin-verified-item">
                <div className="sb-admin-verified-text">
                  <span className="sb-admin-verified-name" dir="auto">
                    {name}
                  </span>
                  {detail && (
                    <span className="sb-admin-verified-id">{detail}</span>
                  )}
                  <span className="sb-admin-verified-status">
                    {!verified
                      ? t("admin-verified-removed", {
                          defaultValue: "Verification removed",
                        })
                      : review?.verifiedAtMs !== undefined
                        ? t("admin-verified-on", {
                            date: new Date(
                              review.verifiedAtMs
                            ).toLocaleDateString(language, {
                              dateStyle: "medium",
                            }),
                            defaultValue: "Verified on {{date}}",
                          })
                        : t("admin-verified-undated", {
                            defaultValue: "Verified, no date given",
                          })}
                  </span>
                  {verified && review?.publicNotes && (
                    <p className="sb-admin-verified-notes" dir="auto">
                      {review.publicNotes}
                    </p>
                  )}
                  {removeFailed.value === extensionId && (
                    <p className="sb-admin-verified-error" role="alert">
                      {t("admin-verified-remove-failed", {
                        defaultValue: "Couldn't remove the verification.",
                      })}
                    </p>
                  )}
                </div>
                {canManage && (
                  <div className="sb-admin-verified-actions">
                    <Button
                      size="sm"
                      icon={verified ? "edit" : "verified"}
                      disabled={removing.value === extensionId}
                      onClick={() =>
                        openVerifyExtensionModal(state.modals, {
                          reviews,
                          extensionId,
                          name,
                          review,
                        })
                      }
                    >
                      {verified
                        ? t("admin-verified-edit", { defaultValue: "Edit" })
                        : t("admin-verified-reverify", {
                            defaultValue: "Mark as verified",
                          })}
                    </Button>
                    {verified && (
                      <Button
                        size="sm"
                        tone="danger"
                        loading={removing.value === extensionId}
                        onClick={() => void unverify(extensionId)}
                      >
                        {t("admin-verified-remove", {
                          defaultValue: "Remove verification",
                        })}
                      </Button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
