import "./CustomizationDomainView.css";
import { useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import type { SeedBibleCustomization } from "../../managers/CustomizationsManager";
import {
  CustomDomainError,
  looksLikeRootDomain,
  parseDomainName,
  type CustomDomainSetup,
} from "../../managers/CustomDomainManager";
import type { CustomDomainDnsRecord } from "../../managers/OsManager";
import { useI18n } from "../../i18n/I18nManager";
import { Button } from "../Button/Button";
import { TextInput } from "../TextField/TextField";
import { CopyButton } from "../FriendsPane/friendActions";
import { openConfirmDeleteModal } from "../ConfirmDeleteModal/ConfirmDeleteModal";
import { DnsProviderGuide } from "./DnsProviderGuide";

type Translate = ReturnType<typeof useI18n>["t"];

/** CasualOS stops serving a domain after this many failed daily checks. */
const MAX_FAILED_CHECKS = 3;

/**
 * Whether the editor offers the Domain screen for this branding: the
 * deployment serves custom domains, and the viewer can set one up (a
 * Manager of a shared branding) or share it first (its creator).
 */
export function canSetUpCustomDomain(
  state: SeedBibleState,
  record: SeedBibleCustomization
): boolean {
  if (!state.customDomains.target) {
    return false;
  }
  return record.studioId
    ? state.customizations.getStudioRole(record) === "admin"
    : true;
}

function domainErrorMessage(t: Translate, error: unknown): string {
  const code = error instanceof CustomDomainError ? error.code : null;
  switch (code) {
    case "not_authorized":
      return t("customization-domain-not-included", {
        defaultValue:
          "This Custom Branding's plan doesn't include its own domain yet. Contact us to add it.",
      });
    case "subscription_limit_reached":
      return t("customization-domain-limit-reached", {
        defaultValue:
          "This Custom Branding's plan doesn't allow any more domains. Remove one you don't use, or contact us.",
      });
    case "domain_already_verified":
      return t("customization-domain-taken", {
        defaultValue: "That domain is already in use somewhere else.",
      });
    case "unacceptable_request":
      return t("customization-domain-invalid", {
        defaultValue:
          'That doesn\'t look like a domain. It should look like "bible.yourchurch.org".',
      });
    case "not_found":
      return t("customization-domain-record-missing", {
        defaultValue:
          "We couldn't find the TXT record yet. Check it matches exactly. New DNS records can take a few hours to show up everywhere.",
      });
    default:
      return t("customization-domain-failed", {
        defaultValue: "Something went wrong. Please try again.",
      });
  }
}

/**
 * The editor's "Domain" screen: gives a Custom Branding its own web address,
 * like `bible.yourchurch.org`, which always opens Seed Bible with the
 * branding applied.
 */
export function CustomizationDomainView(props: { state: SeedBibleState }) {
  const { state } = props;
  const { t } = useI18n();
  const record = state.customizations.editingCustomization.value;
  if (!record) {
    return null;
  }

  let body;
  if (!state.customDomains.target) {
    body = (
      <p className="sb-cz-domain-text">
        {t("customization-domain-unavailable", {
          defaultValue: "Custom domains aren't available here.",
        })}
      </p>
    );
  } else if (!record.studioId) {
    body = <ShareFirst state={state} />;
  } else if (state.customizations.getStudioRole(record) !== "admin") {
    body = (
      <p className="sb-cz-domain-text">
        {t("customization-domain-managers-only", {
          defaultValue:
            "Only a Manager can set up this Custom Branding's domain.",
        })}
      </p>
    );
  } else {
    // A different branding gets a fresh screen, so nothing from the last
    // one's (a lookup still running, a half-typed domain) carries over.
    body = (
      <DomainSetup
        key={`${record.studioId} ${record.id}`}
        state={state}
        record={record}
      />
    );
  }

  return (
    <div className="sb-settings-page sb-cz-page">
      <section className="sb-settings-section sb-cz-body sb-cz-domain">
        {body}
      </section>
    </div>
  );
}

function ShareFirst(props: { state: SeedBibleState }) {
  const { t } = useI18n();
  return (
    <>
      <p className="sb-cz-domain-text">
        {t("customization-domain-share-first", {
          defaultValue:
            "To give this Custom Branding its own domain, share it first. A domain belongs to the group that manages the branding, not to one person's account.",
        })}
      </p>
      <div>
        <Button
          icon="group"
          onClick={() => props.state.showCustomizationEditorSection("people")}
        >
          {t("customization-domain-go-to-people", {
            defaultValue: "Go to People",
          })}
        </Button>
      </div>
    </>
  );
}

function DomainSetup(props: {
  state: SeedBibleState;
  record: SeedBibleCustomization;
}) {
  const { state, record } = props;
  const { customDomains } = state;
  const { t } = useI18n();
  const setup = useSignal<CustomDomainSetup | null | undefined>(undefined);
  const loadFailed = useSignal(false);

  const latestLoad = useRef(0);

  const show = (next: CustomDomainSetup | null) => {
    setup.value = next;
    void customDomains.syncBrandingDomain(record, next).catch((error) => {
      console.error("Failed to save the Custom Branding's domain:", error);
    });
  };

  // Only the newest lookup's answer is shown, and none once the screen is
  // gone: an older one can answer late.
  const reload = async () => {
    const load = ++latestLoad.current;
    loadFailed.value = false;
    try {
      const next = await customDomains.getDomain(record);
      if (load === latestLoad.current) show(next);
    } catch (error) {
      if (load !== latestLoad.current) return;
      console.error("Failed to load the Custom Branding's domain:", error);
      loadFailed.value = true;
    }
  };

  useEffect(() => {
    void reload();
    return () => {
      latestLoad.current++;
    };
  }, []);

  if (loadFailed.value) {
    return (
      <>
        <p className="sb-cz-domain-note" role="alert">
          {t("customization-domain-load-failed", {
            defaultValue: "Couldn't load this Custom Branding's domain.",
          })}
        </p>
        <div>
          <Button icon="refresh" onClick={() => void reload()}>
            {t("try-again", { defaultValue: "Try again" })}
          </Button>
        </div>
      </>
    );
  }
  if (setup.value === undefined) {
    return (
      <p className="sb-cz-row-hint">
        {t("customization-domain-loading", { defaultValue: "Loading…" })}
      </p>
    );
  }
  if (setup.value === null) {
    return <AddDomainForm state={state} record={record} onAdded={show} />;
  }
  return (
    <DomainStatus
      state={state}
      record={record}
      setup={setup.value}
      onChanged={show}
    />
  );
}

function AddDomainForm(props: {
  state: SeedBibleState;
  record: SeedBibleCustomization;
  onAdded: (setup: CustomDomainSetup) => void;
}) {
  const { state, record } = props;
  const { t } = useI18n();
  const input = useSignal("");
  const adding = useSignal(false);
  const error = useSignal<string | null>(null);
  const parsed = parseDomainName(input.value);
  const looksWrong = input.value.trim() !== "" && !parsed;

  const add = async (event: Event) => {
    event.preventDefault();
    if (!parsed) {
      return;
    }
    adding.value = true;
    error.value = null;
    try {
      props.onAdded(await state.customDomains.addDomain(record, parsed));
    } catch (failure) {
      console.error("Failed to add a custom domain:", failure);
      error.value = domainErrorMessage(t, failure);
    } finally {
      adding.value = false;
    }
  };

  let hint = t("customization-domain-hint", {
    defaultValue:
      "Use a name under a domain you already own, like bible.yourchurch.org. You'll add two records where that domain's DNS is managed.",
  });
  if (looksWrong) {
    hint = t("customization-domain-invalid", {
      defaultValue:
        'That doesn\'t look like a domain. It should look like "bible.yourchurch.org".',
    });
  } else if (parsed && looksLikeRootDomain(parsed)) {
    hint = t("customization-domain-root-warning", {
      defaultValue:
        "Most DNS providers can't point a whole domain like {{domain}} somewhere else. A name under it, like bible.{{domain}}, works everywhere.",
      domain: parsed,
    });
  }

  return (
    <>
      <p className="sb-cz-domain-text">
        {t("customization-domain-intro", {
          defaultValue:
            "Give this Custom Branding its own web address. Everyone who visits it sees Seed Bible with your branding, without needing a special link.",
        })}
      </p>
      <form className="sb-cz-domain-form" onSubmit={(e) => void add(e)}>
        <label
          className="sb-settings-field-label"
          htmlFor="sb-customization-domain-name"
        >
          {t("customization-domain-name", { defaultValue: "Domain" })}
        </label>
        <TextInput
          id="sb-customization-domain-name"
          autoComplete="off"
          spellcheck={false}
          inputMode="url"
          placeholder={t("customization-domain-placeholder", {
            defaultValue: "bible.yourchurch.org",
          })}
          invalid={looksWrong}
          aria-describedby="sb-customization-domain-hint"
          value={input.value}
          onValueInput={(value) => {
            input.value = value;
            error.value = null;
          }}
        />
        <p
          id="sb-customization-domain-hint"
          className="sb-cz-domain-hint"
          data-invalid={looksWrong || undefined}
        >
          {hint}
        </p>
        {error.value && (
          <p className="sb-cz-domain-note" role="alert">
            {error.value}
          </p>
        )}
        <div className="sb-cz-domain-actions">
          <Button
            type="submit"
            variant="primary"
            icon="add_link"
            loading={adding.value}
            disabled={!parsed}
          >
            {t("customization-domain-add", { defaultValue: "Add domain" })}
          </Button>
        </div>
      </form>
    </>
  );
}

function DomainStatus(props: {
  state: SeedBibleState;
  record: SeedBibleCustomization;
  setup: CustomDomainSetup;
  onChanged: (setup: CustomDomainSetup | null) => void;
}) {
  const { state, record, setup } = props;
  const { t, language } = useI18n();
  const checking = useSignal(false);
  const checkError = useSignal<string | null>(null);
  const hasVerificationRecord = setup.records.some(
    (dnsRecord) => dnsRecord.purpose === "verification"
  );

  const check = async () => {
    checking.value = true;
    checkError.value = null;
    try {
      props.onChanged(await state.customDomains.checkDomain(record, setup));
    } catch (error) {
      console.error("Failed to check a custom domain:", error);
      checkError.value = domainErrorMessage(t, error);
    } finally {
      checking.value = false;
    }
  };

  const confirmRemove = () =>
    openConfirmDeleteModal(state.modals, {
      id: `remove-custom-domain-${setup.id}`,
      title: {
        key: "customization-domain-remove-title",
        defaultValue: "Remove domain?",
      },
      message: (translate) =>
        setup.verified
          ? translate("customization-domain-remove-live-message", {
              domain: setup.domainName,
              defaultValue:
                "{{domain}} will stop showing this Custom Branding right away. Links to it stop working. Links people saved from Seed Bible's own site keep working.",
            })
          : translate("customization-domain-remove-message", {
              domain: setup.domainName,
              defaultValue: "Stop setting up {{domain}}?",
            }),
      onConfirm: async () => {
        await state.customDomains.removeDomain(record, setup);
        props.onChanged(null);
      },
      failedMessage: (translate) =>
        translate("customization-domain-remove-failed", {
          defaultValue: "Couldn't remove the domain.",
        }),
      toast: state.app.toast,
    });

  const address = `https://${setup.domainName}`;
  const failedChecks = setup.consecutiveFailedChecks;

  return (
    <>
      <div className="sb-cz-domain-status">
        <span className="sb-cz-domain-name" dir="ltr">
          {setup.verified ? (
            <a href={address} target="_blank" rel="noopener noreferrer">
              {setup.domainName}
            </a>
          ) : (
            setup.domainName
          )}
        </span>
        <span
          className="sb-cz-domain-badge"
          data-state={setup.verified ? "live" : "pending"}
        >
          {setup.verified
            ? t("customization-domain-live", { defaultValue: "Live" })
            : t("customization-domain-pending", {
                defaultValue: "Waiting for DNS",
              })}
        </span>
      </div>

      {setup.verified && failedChecks > 0 && (
        <p className="sb-cz-domain-note" role="alert">
          {t("customization-domain-failing-checks", {
            count: failedChecks,
            max: MAX_FAILED_CHECKS,
            defaultValue:
              "The last {{count}} daily checks couldn't find the TXT record. Put it back: after {{max}} failed checks in a row the domain stops working.",
          })}
        </p>
      )}

      {setup.verified ? (
        <p className="sb-cz-domain-text">
          {t("customization-domain-live-explainer", {
            defaultValue:
              "Visitors to this address see Seed Bible with this Custom Branding. Sharing the Custom Branding now shares this address. Keep both DNS records in place: the TXT record is checked every day.",
          })}
          {setup.lastCheckedAtMs !== null && (
            <>
              {" "}
              {t("customization-domain-last-checked", {
                date: new Date(setup.lastCheckedAtMs).toLocaleString(language, {
                  dateStyle: "medium",
                  timeStyle: "short",
                }),
                defaultValue: "Last checked {{date}}.",
              })}
            </>
          )}
        </p>
      ) : (
        <p className="sb-cz-domain-text">
          {t("customization-domain-pending-explainer", {
            defaultValue:
              "Add these records where your domain's DNS is managed (often the company you bought it from). Then check them here. They can take a few hours to show up.",
          })}
        </p>
      )}

      {!hasVerificationRecord && !setup.verified && (
        <p className="sb-cz-domain-note">
          {t("customization-domain-records-lost", {
            defaultValue:
              "The TXT record for this domain wasn't saved. Remove the domain and add it again to get a new one.",
          })}
        </p>
      )}

      {setup.verified ? (
        <details className="sb-cz-domain-details">
          <summary>
            {t("customization-domain-show-records", {
              defaultValue: "DNS records",
            })}
          </summary>
          <DnsRecordList state={state} records={setup.records} />
        </details>
      ) : (
        <>
          <DnsRecordList state={state} records={setup.records} />
          <DnsProviderGuide
            domainName={setup.domainName}
            records={setup.records}
          />
        </>
      )}

      {checkError.value && (
        <p className="sb-cz-domain-note" role="alert">
          {checkError.value}
        </p>
      )}

      <div className="sb-cz-domain-actions">
        <Button
          variant="ghost"
          tone="danger"
          icon="link_off"
          onClick={confirmRemove}
        >
          {t("customization-domain-remove", { defaultValue: "Remove domain" })}
        </Button>
        {!setup.verified && (
          <Button
            variant="primary"
            icon="refresh"
            loading={checking.value}
            disabled={!hasVerificationRecord}
            onClick={() => void check()}
          >
            {t("customization-domain-check", { defaultValue: "Check now" })}
          </Button>
        )}
      </div>
    </>
  );
}

function DnsRecordList(props: {
  state: SeedBibleState;
  records: CustomDomainDnsRecord[];
}) {
  const { t } = useI18n();
  return (
    <ul
      className="sb-cz-domain-records"
      aria-label={t("customization-domain-show-records", {
        defaultValue: "DNS records",
      })}
    >
      {props.records.map((dnsRecord) => (
        <li key={dnsRecord.purpose} className="sb-cz-domain-record">
          <span className="sb-cz-domain-record-type">
            {dnsRecord.recordType}
            <span className="sb-cz-row-hint">
              {dnsRecord.purpose === "verification"
                ? t("customization-domain-record-verification", {
                    defaultValue: "Proves the domain is yours",
                  })
                : t("customization-domain-record-routing", {
                    defaultValue: "Sends visitors to Seed Bible",
                  })}
            </span>
          </span>
          <DnsField
            state={props.state}
            recordType={dnsRecord.recordType}
            label={t("customization-domain-record-name", {
              defaultValue: "Name",
            })}
            value={dnsRecord.name}
          />
          <DnsField
            state={props.state}
            recordType={dnsRecord.recordType}
            label={t("customization-domain-record-value", {
              defaultValue: "Value",
            })}
            value={dnsRecord.value}
          />
        </li>
      ))}
      <li className="sb-cz-domain-hint">
        {t("customization-domain-record-name-tip", {
          defaultValue:
            "Some DNS providers add your domain to the name for you. If yours does, enter only the part before it.",
        })}
      </li>
    </ul>
  );
}

function DnsField(props: {
  state: SeedBibleState;
  recordType: string;
  label: string;
  value: string;
}) {
  const { t } = useI18n();
  return (
    <span className="sb-cz-domain-field">
      <span className="sb-cz-domain-field-label">{props.label}</span>
      <code className="sb-cz-domain-field-value" dir="ltr">
        {props.value}
      </code>
      <CopyButton
        toast={props.state.app.toast}
        text={props.value}
        label={t("copy", { defaultValue: "Copy" })}
        ariaLabel={t("customization-domain-copy-field", {
          type: props.recordType,
          field: props.label,
          defaultValue: "Copy {{type}} record {{field}}",
        })}
      />
    </span>
  );
}
