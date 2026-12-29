// MCP tools for a Custom Branding's own domain (e.g. bible.church.org): see
// how its setup stands, the DNS records to add, set or remove it, and ask
// for it to be checked again. The rules are the app's own
// (managers/customDomainSetup.ts), over this server's records client.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod/v4";
import {
  CustomDomainError,
  createCustomDomainOperations,
  looksLikeRootDomain,
  parseDomainName,
  type CustomDomainBackend,
  type CustomDomainOperations,
  type CustomDomainSetup,
} from "../../../packages/seed-bible/seed-bible/managers/customDomainSetup";
import {
  guessRegisteredDomain,
  relativeRecordName,
} from "../../../packages/seed-bible/seed-bible/components/CustomizationEditPane/dnsProviders";
import { BrandingEditError, type LocatedCustomization } from "./branding";
import { SeedBibleError, fail, type BrandingService } from "./branding-service";
import {
  DEAD_SESSION_ERROR_CODES,
  type RecordsClient,
} from "./seed-bible-records";

/** CasualOS stops serving a domain after this many failed daily checks in a row. */
const MAX_FAILED_CHECKS = 3;

function recordsBackend(client: RecordsClient): CustomDomainBackend {
  return {
    listCustomDomains: (studioId) => client.listCustomDomains(studioId),
    addCustomDomain: (studioId, domain) =>
      client.addCustomDomain(studioId, domain),
    verifyCustomDomain: (id) => client.verifyCustomDomain(id),
    deleteCustomDomain: (id) => client.deleteCustomDomain(id),
    updateCustomDomainAppConfig: (id, appConfig) =>
      client.updateCustomDomainAppConfig(id, appConfig),
    getStudioComId: (studioId) => client.getStudioComId(studioId),
    requestStudioComId: (studioId, comId) =>
      client.requestStudioComId(studioId, comId),
    getData: (recordName, address) => client.getData(recordName, address),
    recordData: (recordName, address, data, marker) =>
      client.recordData(recordName, address, data, [marker]),
    eraseData: (recordName, address) => client.eraseData(recordName, address),
  };
}

/** A refused domain change, as a message for the person. */
function domainFailure(err: CustomDomainError, domainName?: string): never {
  if (DEAD_SESSION_ERROR_CODES.has(err.code)) {
    fail({ errorCode: err.code, errorMessage: err.message }, "do that");
  }
  const name = domainName ? `"${domainName}"` : "This domain";
  switch (err.code) {
    case "not_authorized":
      throw new SeedBibleError(
        err.code,
        "Seed Bible didn't allow this. Only a Custom Branding's Managers can manage its domain, and the branding's team needs a plan that includes custom domains."
      );
    case "domain_already_verified":
      throw new SeedBibleError(
        err.code,
        `${name} is already in use by another team on Seed Bible.`
      );
    case "subscription_limit_reached":
      throw new SeedBibleError(
        err.code,
        "This branding's team has used all the custom domains its plan allows."
      );
    case "unacceptable_request":
      throw new SeedBibleError(
        err.code,
        `${name} can't be used. Give a domain name such as bible.church.org, without https:// or a path.`
      );
    case "not_shared":
      throw new SeedBibleError(err.code, err.message);
    default:
      throw new SeedBibleError(
        err.code,
        `Couldn't change the domain: ${err.message} (${err.code})`
      );
  }
}

/** Runs a domain operation, turning CasualOS's refusals into messages. */
async function guarded<T>(
  body: () => Promise<T>,
  domainName?: string
): Promise<T> {
  try {
    return await body();
  } catch (err) {
    if (err instanceof CustomDomainError) domainFailure(err, domainName);
    throw err;
  }
}

/** The domain setup as tools report it, with what to do next. */
export function describeDomain(
  located: LocatedCustomization,
  setup: CustomDomainSetup | null,
  target: string | null
) {
  const brandingId = located.customization.id;
  if (!setup) {
    return {
      brandingId,
      domain: null,
      nextStep: target
        ? "This branding has no domain of its own. Use setCustomBrandingDomain() to add one, such as bible.church.org."
        : "This branding has no domain of its own, and this Seed Bible server isn't set up to add one.",
    };
  }

  const zone = guessRegisteredDomain(setup.domainName);
  const hasVerificationRecord = setup.records.some(
    (record) => record.purpose === "verification"
  );
  const failing = setup.verified && setup.consecutiveFailedChecks > 0;
  const status = !setup.verified
    ? "waiting_for_dns"
    : failing
      ? "failing_checks"
      : "live";

  let nextStep: string;
  if (status === "live") {
    nextStep = `The domain is live: https://${setup.domainName}/ shows this branding. Keep both DNS records in place; CasualOS checks the TXT record daily.`;
  } else if (status === "failing_checks") {
    nextStep = `CasualOS's daily check couldn't find the TXT record ${setup.consecutiveFailedChecks} time(s) in a row; after ${MAX_FAILED_CHECKS} it stops serving the domain. Make sure the records below are still in place at the DNS provider, then call checkCustomBrandingDomain().`;
  } else if (!hasVerificationRecord) {
    nextStep =
      "The domain's verification (TXT) record was lost, and CasualOS only gives it out when a domain is added. Remove the domain and add it again with setCustomBrandingDomain() to get a new one.";
  } else {
    nextStep =
      "Add these DNS records at the domain's DNS provider (where its DNS is managed, often where it was bought), then call checkCustomBrandingDomain(). DNS changes can take from a few minutes to a few hours to be seen.";
  }

  const notes: string[] = [];
  if (looksLikeRootDomain(setup.domainName)) {
    notes.push(
      `${setup.domainName} looks like a root domain. Most DNS providers can't put a CNAME record there; a name under it, such as bible.${setup.domainName}, works everywhere. Some providers (Cloudflare, for one) allow it through "CNAME flattening".`
    );
  }
  if (setup.records.some((record) => record.recordType === "CNAME")) {
    notes.push(
      'With Cloudflare, set the CNAME record to "DNS only" (grey cloud), not proxied.'
    );
  }

  return {
    brandingId,
    domain: {
      domainName: setup.domainName,
      status,
      verified: setup.verified,
      lastCheckedAt: setup.lastCheckedAtMs
        ? new Date(setup.lastCheckedAtMs).toISOString()
        : null,
      consecutiveFailedChecks: setup.consecutiveFailedChecks,
      link: setup.verified ? `https://${setup.domainName}/` : null,
    },
    dnsRecords: setup.records.map((record) => ({
      type: record.recordType,
      name: record.name,
      // Most providers take the name without the domain itself, and "@"
      // for the domain; the zone is only a guess for names like .org.uk.
      nameAtProvider: relativeRecordName(record.name, zone),
      value: record.value,
      ttlSeconds: record.ttlSeconds,
      purpose:
        record.purpose === "verification"
          ? "Proves the branding's team owns the domain. CasualOS checks it daily, so leave it in place."
          : "Sends the domain's visitors to Seed Bible.",
    })),
    nextStep,
    ...(notes.length ? { notes } : {}),
  };
}

export interface DomainToolsOptions {
  /** The signed-in user's branding service. */
  service: BrandingService;
  /**
   * The host name branding domains point their CNAME record at to reach
   * Seed Bible's host server. Without it, domains can't be added here.
   */
  target: string | null;
}

export function registerDomainTools(
  server: McpServer,
  options: DomainToolsOptions
): void {
  const { service, target } = options;
  const operations: CustomDomainOperations = createCustomDomainOperations(
    recordsBackend(service.client),
    target
  );

  const brandingId = z
    .string()
    .min(1)
    .describe(
      'The Custom Branding’s id (from listCustomBrandings), e.g. "customization_…". Its exact name also works.'
    );

  /** A branding the signed-in user may manage the domain of. */
  const manageable = async (id: string): Promise<LocatedCustomization> => {
    const located = await service.get(id);
    if (!located.customization.studioId) {
      throw new BrandingEditError(
        "Only a shared Custom Branding can have its own domain. Share it with someone in Seed Bible first, which gives it a team."
      );
    }
    if (located.role !== "admin") {
      throw new BrandingEditError(
        "Only this Custom Branding's Managers can manage its domain. Ask one of them to make you a Manager."
      );
    }
    return located;
  };

  /**
   * Keeps the branding's saved domain, which its link uses, in step with
   * CasualOS: the domain once it's verified, nothing otherwise.
   */
  const syncBrandingDomain = async (
    located: LocatedCustomization,
    setup: CustomDomainSetup | null
  ): Promise<LocatedCustomization> => {
    const wanted = setup?.verified ? setup.domainName : undefined;
    if (located.customization.customDomain === wanted) return located;
    return service.update(located.customization.id, (c) => {
      const next = { ...c };
      if (wanted) {
        next.customDomain = wanted;
      } else {
        delete next.customDomain;
      }
      return next;
    });
  };

  server.registerTool(
    "getCustomBrandingDomain",
    {
      description:
        "See a Custom Branding’s own domain (such as bible.church.org): whether it has one, whether it’s live, when CasualOS last checked it, and the DNS records its owner has to add at their DNS provider (a TXT record that proves ownership and a CNAME record that sends visitors to Seed Bible). Also says what to do next. Managers of a shared branding only.",
      inputSchema: { brandingId },
      annotations: { readOnlyHint: true },
    },
    ({ brandingId }) =>
      runDomainTool(async () => {
        const located = await manageable(brandingId);
        const setup = await guarded(() =>
          operations.getDomain(located.customization)
        );
        return describeDomain(located, setup, target);
      })
  );

  server.registerTool(
    "setCustomBrandingDomain",
    {
      description:
        "Give a Custom Branding its own domain, such as bible.church.org, or remove it. Adding one answers with the DNS records to add at the domain’s DNS provider; once they’re in place, call checkCustomBrandingDomain(). A name under a domain (bible.church.org) works with every DNS provider; a root domain (church.org) only with some. A branding has one domain: to change it, pass replace: true, which takes the current one down right away. Managers of a shared branding only, and the branding’s team needs a plan that includes custom domains. Confirm with the user before removing or replacing a domain that’s live.",
      inputSchema: {
        brandingId,
        domain: z
          .string()
          .min(1)
          .max(253)
          .nullable()
          .describe(
            'The domain name, e.g. "bible.church.org" (a pasted address like https://bible.church.org/ works too), or null to remove the branding’s domain.'
          ),
        replace: z
          .boolean()
          .optional()
          .describe(
            "true removes the branding’s current domain, if it has a different one, before adding this one. Its site stops showing the branding right away."
          ),
      },
      annotations: { destructiveHint: true },
    },
    ({ brandingId, domain, replace }) =>
      runDomainTool(async () => {
        const located = await manageable(brandingId);
        const branding = located.customization;
        const current = await guarded(() => operations.getDomain(branding));

        if (domain === null) {
          if (!current) {
            return {
              ...describeDomain(located, null, target),
              changed: false,
            };
          }
          await guarded(
            () => operations.removeDomain(branding, current),
            current.domainName
          );
          const synced = await syncBrandingDomain(located, null);
          return {
            removed: current.domainName,
            ...describeDomain(synced, null, target),
            note: `Seed Bible no longer serves this branding at ${current.domainName}. Its DNS records can be deleted at the DNS provider.`,
          };
        }

        const parsed = parseDomainName(domain);
        if (!parsed) {
          throw new BrandingEditError(
            `"${domain}" isn't a domain name. Give one such as bible.church.org, without a path or port.`
          );
        }
        if (current?.domainName === parsed) {
          return {
            ...describeDomain(located, current, target),
            changed: false,
            note: `This branding already uses ${parsed}.`,
          };
        }
        if (!target) {
          throw new SeedBibleError(
            "not_configured",
            "This Seed Bible server isn't set up to add custom domains."
          );
        }
        if (current && !replace) {
          throw new BrandingEditError(
            `This branding already uses ${current.domainName}${current.verified ? ", which is live" : ""}. To use ${parsed} instead, call again with replace: true; ${current.domainName} stops showing the branding right away.`
          );
        }
        let afterRemove = located;
        if (current) {
          await guarded(
            () => operations.removeDomain(branding, current),
            current.domainName
          );
          // If adding the new domain fails, the branding mustn't keep linking
          // to the one just removed.
          afterRemove = await syncBrandingDomain(located, null);
        }
        const added = await guarded(
          () => operations.addDomain(branding, parsed),
          parsed
        );
        const synced = await syncBrandingDomain(afterRemove, added);
        return {
          ...(current ? { removed: current.domainName } : {}),
          ...describeDomain(synced, added, target),
        };
      })
  );

  server.registerTool(
    "checkCustomBrandingDomain",
    {
      description:
        "Ask CasualOS to check a Custom Branding’s domain for its DNS records now, instead of waiting for its daily check. Use it after the records from getCustomBrandingDomain() were added, or when a live domain’s checks are failing. Answers with whether the domain is now verified and what to do next. Managers of a shared branding only.",
      inputSchema: { brandingId },
    },
    ({ brandingId }) =>
      runDomainTool(async () => {
        const located = await manageable(brandingId);
        const branding = located.customization;
        const current = await guarded(() => operations.getDomain(branding));
        if (!current) {
          throw new BrandingEditError(
            "This branding has no domain to check. Use setCustomBrandingDomain() to add one."
          );
        }

        let checked: CustomDomainSetup;
        let found = true;
        try {
          checked = await operations.checkDomain(branding, current);
        } catch (err) {
          if (!(err instanceof CustomDomainError) || err.code !== "not_found") {
            if (err instanceof CustomDomainError) {
              domainFailure(err, current.domainName);
            }
            throw err;
          }
          found = false;
          checked =
            (await guarded(() => operations.getDomain(branding))) ?? current;
        }

        const synced = await syncBrandingDomain(located, checked);
        const described = describeDomain(synced, checked, target);
        return {
          result: checked.verified ? "verified" : "records_not_found",
          ...described,
          nextStep: found
            ? described.nextStep
            : `CasualOS couldn't find the TXT record for ${current.domainName} yet. Check that it was added exactly as given (some providers add the domain to the name themselves, so use nameAtProvider), wait a few minutes for DNS to update, and check again.`,
        };
      })
  );
}

function json(value: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(value) }],
  };
}

async function runDomainTool(body: () => Promise<unknown>) {
  try {
    return json(await body());
  } catch (err) {
    if (err instanceof SeedBibleError || err instanceof BrandingEditError) {
      return {
        content: [{ type: "text" as const, text: err.message }],
        isError: true,
      };
    }
    console.error("Domain tool failed:", err);
    return {
      content: [
        {
          type: "text" as const,
          text: `Something went wrong: ${err instanceof Error ? err.message : String(err)}`,
        },
      ],
      isError: true,
    };
  }
}
