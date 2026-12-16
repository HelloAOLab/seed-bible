import { useSignal } from "@preact/signals";
import type { CustomDomainDnsRecord } from "../../managers/OsManager";
import { useI18n } from "../../i18n/I18nManager";
import { Select } from "../Select/Select";
import {
  DNS_PROVIDERS,
  DNS_PROVIDER_DASHBOARDS,
  DNS_PROVIDER_NAMES,
  guessRegisteredDomain,
  relativeRecordName,
  type DnsProvider,
} from "./dnsProviders";

type Translate = ReturnType<typeof useI18n>["t"];

interface StepValues {
  /** The domain the records go under, e.g. `church.org`. */
  zone: string;
  txtHost: string;
  cnameHost: string;
  target: string;
}

/** Each provider's steps, in order, from opening its DNS settings to saving both records. */
function providerSteps(
  t: Translate,
  provider: DnsProvider,
  values: StepValues
): string[] {
  switch (provider) {
    case "cloudflare":
      return [
        t("dns-guide-cloudflare-1", {
          ...values,
          defaultValue:
            "Sign in to Cloudflare and open {{zone}}. Go to DNS, then Records, and select Add record.",
        }),
        t("dns-guide-cloudflare-2", {
          ...values,
          defaultValue:
            'Choose type TXT. For Name enter "{{txtHost}}", and for Content paste the TXT value above. Save.',
        }),
        t("dns-guide-cloudflare-3", {
          ...values,
          defaultValue:
            'Add another record of type CNAME. For Name enter "{{cnameHost}}", and for Target enter "{{target}}".',
        }),
        t("dns-guide-cloudflare-4", {
          defaultValue:
            'Turn Proxy status off, so it shows "DNS only" with a grey cloud, then Save. With the orange cloud on, your domain can\'t get its security certificate.',
        }),
      ];
    case "route53":
      return [
        t("dns-guide-route53-1", {
          ...values,
          defaultValue:
            "Sign in to the AWS console, open Route 53, then Hosted zones, and select {{zone}}. Select Create record.",
        }),
        t("dns-guide-route53-2", {
          ...values,
          defaultValue:
            'For Record name enter "{{txtHost}}" and choose record type TXT. For Value paste the TXT value above inside double quotes ("like this"). Route 53 refuses a TXT value without them. Select Create records.',
        }),
        t("dns-guide-route53-3", {
          ...values,
          defaultValue:
            'Select Create record again. For Record name enter "{{cnameHost}}", choose record type CNAME, and for Value enter "{{target}}". Select Create records.',
        }),
      ];
    case "namecheap":
      return [
        t("dns-guide-namecheap-1", {
          ...values,
          defaultValue:
            "Sign in to Namecheap and open Domain List. Select Manage next to {{zone}}, then the Advanced DNS tab. This only works while the domain uses Namecheap's own DNS.",
        }),
        t("dns-guide-namecheap-2", {
          ...values,
          defaultValue:
            'Select Add New Record and choose TXT Record. For Host enter "{{txtHost}}", and for Value paste the TXT value above. Save it with the check mark.',
        }),
        t("dns-guide-namecheap-3", {
          ...values,
          defaultValue:
            'Select Add New Record again and choose CNAME Record. For Host enter "{{cnameHost}}", and for Target enter "{{target}}". Save it with the check mark.',
        }),
      ];
    case "godaddy":
      return [
        t("dns-guide-godaddy-1", {
          ...values,
          defaultValue:
            "Sign in to GoDaddy and open your Domain Portfolio. Select {{zone}}, then DNS.",
        }),
        t("dns-guide-godaddy-2", {
          ...values,
          defaultValue:
            'Select Add New Record and choose type TXT. For Name enter "{{txtHost}}", and for Value paste the TXT value above. Save.',
        }),
        t("dns-guide-godaddy-3", {
          ...values,
          defaultValue:
            'Add another record of type CNAME. For Name enter "{{cnameHost}}", and for Value enter "{{target}}". Save.',
        }),
      ];
    case "wix":
      return [
        t("dns-guide-wix-1", {
          ...values,
          defaultValue:
            "Sign in to Wix and open Domains. Select the menu (…) next to {{zone}}, then Manage DNS Records. This only works while Wix runs the domain's DNS.",
        }),
        t("dns-guide-wix-2", {
          ...values,
          defaultValue:
            'Under TXT, select Add Record. For Host Name enter "{{txtHost}}", and for Value paste the TXT value above.',
        }),
        t("dns-guide-wix-3", {
          ...values,
          defaultValue:
            'Under CNAME, select Add Record. For Host Name enter "{{cnameHost}}", and for Value enter "{{target}}". Save.',
        }),
      ];
    case "squarespace":
      return [
        t("dns-guide-squarespace-1", {
          ...values,
          defaultValue:
            "Sign in to Squarespace and open Domains. Select {{zone}}, then DNS settings. This only works while Squarespace runs the domain's DNS.",
        }),
        t("dns-guide-squarespace-2", {
          ...values,
          defaultValue:
            'Under Custom records, select Add record. Choose type TXT, enter "{{txtHost}}" for Host, and paste the TXT value above as the Data. Save.',
        }),
        t("dns-guide-squarespace-3", {
          ...values,
          defaultValue:
            'Add another record of type CNAME. Enter "{{cnameHost}}" for Host and "{{target}}" as the Data. Save.',
        }),
      ];
  }
}

/**
 * Step-by-step help for adding a domain's DNS records at a few well-known
 * DNS providers, picked from a list.
 */
export function DnsProviderGuide(props: {
  domainName: string;
  records: CustomDomainDnsRecord[];
}) {
  const { t } = useI18n();
  const provider = useSignal<DnsProvider | "">("");
  const txt = props.records.find((r) => r.purpose === "verification");
  const cname = props.records.find((r) => r.purpose === "routing");
  if (!txt || !cname) {
    return null;
  }
  const zone = guessRegisteredDomain(props.domainName);
  const values: StepValues = {
    zone,
    txtHost: relativeRecordName(txt.name, zone),
    cnameHost: relativeRecordName(cname.name, zone),
    target: cname.value,
  };
  const chosen = provider.value;

  return (
    <div className="sb-cz-domain-guide">
      <label
        className="sb-settings-field-label"
        htmlFor="sb-customization-dns-provider"
      >
        {t("dns-guide-provider", {
          defaultValue: "Step-by-step help for your DNS provider",
        })}
      </label>
      <Select
        id="sb-customization-dns-provider"
        value={chosen}
        onValueChange={(value) => {
          provider.value = value as DnsProvider | "";
        }}
      >
        <option value="">
          {t("dns-guide-choose", { defaultValue: "Choose a provider" })}
        </option>
        {DNS_PROVIDERS.map((id) => (
          <option key={id} value={id}>
            {DNS_PROVIDER_NAMES[id]}
          </option>
        ))}
      </Select>
      {chosen && (
        <div className="sb-cz-domain-guide-steps" aria-live="polite">
          <ol>
            {providerSteps(t, chosen, values).map((step, index) => (
              <li key={index}>{step}</li>
            ))}
            <li>
              {t("dns-guide-finish", {
                defaultValue:
                  "Come back here and select Check now. New records can take a few minutes, sometimes a few hours, to show up.",
              })}
            </li>
          </ol>
          <p className="sb-cz-domain-hint">
            {t("dns-guide-zone-note", {
              zone,
              defaultValue:
                "These steps assume your domain is {{zone}}. If it's longer, like church.org.uk, leave that whole ending off the names instead.",
            })}
          </p>
          <a
            className="sb-cz-domain-guide-link"
            href={DNS_PROVIDER_DASHBOARDS[chosen]}
            target="_blank"
            rel="noopener noreferrer"
          >
            {t("dns-guide-open", {
              provider: DNS_PROVIDER_NAMES[chosen],
              defaultValue: "Open {{provider}}",
            })}
          </a>
        </div>
      )}
    </div>
  );
}
