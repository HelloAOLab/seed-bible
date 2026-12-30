import * as z from "zod/v4";
import { buildCustomizationLocator } from "./customizationModel";

/**
 * How a Custom Branding's own domain is set up, read and checked, with no
 * signals, SDK or app configuration, so the app's editor and the Seed Bible
 * MCP worker follow exactly the same rules. Each supplies the CasualOS calls
 * as a `CustomDomainBackend`.
 */

/** A DNS record CasualOS asks a domain's owner to add. */
export interface CustomDomainDnsRecord {
  recordType: "TXT" | "CNAME";
  name: string;
  value: string;
  ttlSeconds: number;
  /** `verification` proves who owns the domain; `routing` sends its visitors to the app. */
  purpose: "verification" | "routing";
}

/** One of a studio's custom domains, as CasualOS lists them. */
export interface StudioCustomDomain {
  id: string;
  domainName: string;
  verified: boolean;
  lastCheckedAtMs: number | null;
  /** Daily re-checks failed in a row; CasualOS stops serving the domain after three. */
  consecutiveFailedChecks: number;
  appConfig: Record<string, unknown> | null;
}

/** A Custom Branding's own domain, and how far along its setup is. */
export interface CustomDomainSetup {
  /** CasualOS's ID for the domain. */
  id: string;
  domainName: string;
  /** True once CasualOS found the TXT record; the domain then shows the branding. */
  verified: boolean;
  lastCheckedAtMs: number | null;
  /** Daily re-checks failed in a row; CasualOS stops serving the domain after three. */
  consecutiveFailedChecks: number;
  /**
   * The DNS records to add, with the CNAME pointing at Seed Bible. Without a
   * TXT record when the saved copy was lost, in which case the domain has to
   * be removed and added again to get a new one.
   */
  records: CustomDomainDnsRecord[];
}

/** A domain change CasualOS refused, with its error code. */
export class CustomDomainError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
    this.name = "CustomDomainError";
  }
}

export type CustomDomainResult<T extends object = object> =
  | ({ success: true } & T)
  | { success: false; errorCode: string; errorMessage: string };

/** The CasualOS calls a custom domain's setup needs. */
export interface CustomDomainBackend {
  listCustomDomains(
    studioId: string
  ): Promise<CustomDomainResult<{ domains: StudioCustomDomain[] }>>;
  addCustomDomain(
    studioId: string,
    domain: string
  ): Promise<CustomDomainResult<{ records: CustomDomainDnsRecord[] }>>;
  verifyCustomDomain(customDomainId: string): Promise<CustomDomainResult>;
  deleteCustomDomain(customDomainId: string): Promise<CustomDomainResult>;
  updateCustomDomainAppConfig(
    customDomainId: string,
    appConfig: Record<string, unknown> | null
  ): Promise<CustomDomainResult>;
  getStudioComId(
    studioId: string
  ): Promise<CustomDomainResult<{ comId: string | null }>>;
  requestStudioComId(
    studioId: string,
    comId: string
  ): Promise<CustomDomainResult<{ status: "approved" | "pending" }>>;
  getData(
    recordName: string,
    address: string
  ): Promise<CustomDomainResult<{ data: unknown }>>;
  recordData(
    recordName: string,
    address: string,
    data: unknown,
    marker: string
  ): Promise<CustomDomainResult>;
  eraseData(recordName: string, address: string): Promise<CustomDomainResult>;
}

/** The parts of a Custom Branding its domain setup reads. */
export interface DomainBranding {
  id: string;
  studioId?: string | null;
}

/**
 * Turns what someone typed into a bare host name (`bible.church.org`), or
 * null when it isn't one. Accepts a pasted address (`https://bible.church.org/`)
 * and turns a name in another script into its ASCII form, as DNS stores it.
 */
export function parseDomainName(input: string): string | null {
  const trimmed = input.trim().replace(/^https?:\/\//i, "");
  const host = trimmed.replace(/\/$/, "").replace(/\.$/, "");
  if (!host || /[/?#@:*\s\\[\]]/.test(host)) {
    return null;
  }
  let hostname: string;
  try {
    hostname = new URL(`https://${host}`).hostname;
  } catch {
    return null;
  }
  const labels = hostname.split(".");
  if (
    hostname.length > 253 ||
    labels.length < 2 ||
    labels.some(
      (label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)
    )
  ) {
    return null;
  }
  // An IP address isn't a domain, and no top-level domain is all digits.
  if (/^\d+$/.test(labels.at(-1) ?? "")) {
    return null;
  }
  return hostname;
}

/**
 * Whether a domain looks like a registered domain itself (`church.org`)
 * rather than a name under one (`bible.church.org`). Most DNS providers
 * can't put a CNAME record there. Only a hint: `church.org.uk` looks like a
 * name under one.
 */
export function looksLikeRootDomain(domainName: string): boolean {
  return domainName.split(".").length === 2;
}

/**
 * Where a branding's domain setup is kept in its studio's record. CasualOS
 * only hands out a domain's DNS records once, when it's added, and doesn't
 * list them again, so they're saved here for the admins who come back later.
 * Private to the studio's members; the TXT value isn't a secret anyway, as
 * anyone can look it up once it's in DNS.
 */
const SETUP_MARKER = "seedBibleCustomDomainSetup";

function setupAddress(customizationId: string): string {
  return `customDomainSetup_${customizationId}`;
}

const dnsRecordSchema = z.object({
  recordType: z.enum(["TXT", "CNAME"]),
  name: z.string(),
  value: z.string(),
  ttlSeconds: z.number(),
  purpose: z.enum(["verification", "routing"]),
});

const savedSetupSchema = z.object({
  customDomainId: z.string().min(1),
  domainName: z.string().min(1),
  records: z.array(dnsRecordSchema),
});

type SavedSetup = z.infer<typeof savedSetupSchema>;

export interface CustomDomainOperations {
  /** The branding's domain, or null when it has none. Studio admins only. */
  getDomain: (branding: DomainBranding) => Promise<CustomDomainSetup | null>;
  /**
   * Starts setting up a domain for the branding. Throws a `CustomDomainError`
   * when CasualOS refuses: `unacceptable_request` for a name it won't take,
   * `domain_already_verified` when another studio has it,
   * `subscription_limit_reached`, or `not_authorized` when the studio's plan
   * doesn't include custom domains.
   */
  addDomain: (
    branding: DomainBranding,
    domainName: string
  ) => Promise<CustomDomainSetup>;
  /**
   * Asks CasualOS to look for the domain's TXT record now, and answers with
   * the domain as it stands afterwards. Throws a `CustomDomainError` with
   * `not_found` while the record isn't there (or hasn't spread through DNS).
   */
  checkDomain: (
    branding: DomainBranding,
    setup: CustomDomainSetup
  ) => Promise<CustomDomainSetup>;
  /** Stops using the domain for the branding. */
  removeDomain: (
    branding: DomainBranding,
    setup: CustomDomainSetup
  ) => Promise<void>;
}

/**
 * The domain operations over `backend`. `target` is the host name a
 * branding's CNAME record points at to reach Seed Bible's host server; with
 * none, only the TXT record is given out.
 */
export function createCustomDomainOperations(
  backend: CustomDomainBackend,
  target: string | null
): CustomDomainOperations {
  const requireStudioId = (branding: DomainBranding): string => {
    if (!branding.studioId) {
      throw new CustomDomainError(
        "not_shared",
        "Only a shared Custom Branding can have its own domain."
      );
    }
    return branding.studioId;
  };

  /** The domain's own `appConfig` names this branding. */
  const namesBranding = (
    domain: StudioCustomDomain,
    locator: string
  ): boolean => domain.appConfig?.customization === locator;

  /** The CasualOS records, with the CNAME pointing at Seed Bible instead of CasualOS. */
  const withOwnRouting = (
    domainName: string,
    records: CustomDomainDnsRecord[]
  ): CustomDomainDnsRecord[] => {
    const verification = records.filter(
      (record) => record.purpose === "verification"
    );
    if (!target) {
      return verification;
    }
    const casualRouting = records.find(
      (record) => record.purpose === "routing"
    );
    return [
      ...verification,
      {
        recordType: "CNAME",
        name: casualRouting?.name ?? domainName,
        value: target,
        ttlSeconds: casualRouting?.ttlSeconds ?? 3600,
        purpose: "routing",
      },
    ];
  };

  const toSetup = (
    domain: StudioCustomDomain,
    saved: SavedSetup | null
  ): CustomDomainSetup => ({
    id: domain.id,
    domainName: domain.domainName,
    verified: domain.verified,
    lastCheckedAtMs: domain.lastCheckedAtMs,
    consecutiveFailedChecks: domain.consecutiveFailedChecks,
    records: withOwnRouting(
      domain.domainName,
      saved?.customDomainId === domain.id ? saved.records : []
    ),
  });

  const readSavedSetup = async (
    studioId: string,
    customizationId: string
  ): Promise<SavedSetup | null> => {
    const result = await backend.getData(
      studioId,
      setupAddress(customizationId)
    );
    if (!result.success) {
      if (result.errorCode !== "data_not_found") {
        console.warn("Couldn't read a custom domain's DNS records:", result);
      }
      return null;
    }
    const parsed = savedSetupSchema.safeParse(result.data);
    return parsed.success ? parsed.data : null;
  };

  const listDomains = async (
    studioId: string
  ): Promise<StudioCustomDomain[]> => {
    const result = await backend.listCustomDomains(studioId);
    if (!result.success) {
      throw new CustomDomainError(result.errorCode, result.errorMessage);
    }
    return result.domains;
  };

  /**
   * The branding's domain among the studio's. A verified one wins, then the
   * newest (CasualOS's IDs sort by when they were made), so a half-finished
   * attempt left behind doesn't hide the domain that works.
   */
  const findDomain = (
    domains: StudioCustomDomain[],
    locator: string,
    saved: SavedSetup | null
  ): StudioCustomDomain | null => {
    const matches = domains.filter(
      (domain) =>
        namesBranding(domain, locator) || domain.id === saved?.customDomainId
    );
    matches.sort(
      (a, b) =>
        Number(b.verified) - Number(a.verified) || b.id.localeCompare(a.id)
    );
    return matches[0] ?? null;
  };

  /**
   * Gives the branding's studio its comID, which is always its own studio
   * ID: an internal name nobody chooses or sees. Asked for only once
   * CasualOS has accepted a domain for the studio, which shows its plan
   * includes comIDs; asking without one would leave a request waiting for
   * someone at CasualOS. A failure doesn't stop the domain, which works
   * without a comID, and the next check tries again.
   */
  const ensureComId = async (studioId: string): Promise<void> => {
    try {
      const current = await backend.getStudioComId(studioId);
      if (!current.success) {
        console.warn("Couldn't read a branding studio's comID:", current);
        return;
      }
      if (current.comId !== null) {
        return;
      }
      const requested = await backend.requestStudioComId(studioId, studioId);
      if (!requested.success) {
        console.warn("Couldn't give a branding studio its comID:", requested);
      } else if (requested.status === "pending") {
        console.warn("A branding studio's comID is waiting for approval.");
      }
    } catch (error) {
      console.warn("Couldn't give a branding studio its comID:", error);
    }
  };

  const getDomain = async (
    branding: DomainBranding
  ): Promise<CustomDomainSetup | null> => {
    const studioId = requireStudioId(branding);
    const locator = buildCustomizationLocator(studioId, branding.id);
    const [domains, saved] = await Promise.all([
      listDomains(studioId),
      readSavedSetup(studioId, branding.id),
    ]);
    const domain = findDomain(domains, locator, saved);
    return domain ? toSetup(domain, saved) : null;
  };

  const addDomain = async (
    branding: DomainBranding,
    domainName: string
  ): Promise<CustomDomainSetup> => {
    const studioId = requireStudioId(branding);
    const parsed = parseDomainName(domainName);
    if (!parsed) {
      throw new CustomDomainError(
        "unacceptable_request",
        `"${domainName}" isn't a domain name.`
      );
    }
    const added = await backend.addCustomDomain(studioId, parsed);
    if (!added.success) {
      throw new CustomDomainError(added.errorCode, added.errorMessage);
    }
    await ensureComId(studioId);

    // CasualOS doesn't say which ID it gave the domain, so it's looked up:
    // the newest unverified entry with this name that no branding claims yet.
    const domains = await listDomains(studioId);
    const domain = domains
      .filter(
        (entry) =>
          entry.domainName === parsed &&
          !entry.verified &&
          typeof entry.appConfig?.customization !== "string"
      )
      .sort((a, b) => b.id.localeCompare(a.id))[0];
    if (!domain) {
      throw new CustomDomainError(
        "not_found",
        "CasualOS added the domain but didn't list it."
      );
    }

    const locator = buildCustomizationLocator(studioId, branding.id);
    const configured = await backend.updateCustomDomainAppConfig(domain.id, {
      customization: locator,
    });
    if (!configured.success) {
      // Without the app config the domain can't show the branding, so it's
      // taken back out rather than left half set up.
      await backend.deleteCustomDomain(domain.id);
      throw new CustomDomainError(
        configured.errorCode,
        configured.errorMessage
      );
    }

    const saved: SavedSetup = {
      customDomainId: domain.id,
      domainName: parsed,
      records: added.records,
    };
    const stored = await backend.recordData(
      studioId,
      setupAddress(branding.id),
      saved,
      SETUP_MARKER
    );
    if (!stored.success) {
      // The records still show now; only a later visit loses them.
      console.warn("Couldn't save a custom domain's DNS records:", stored);
    }
    return toSetup({ ...domain, appConfig: { customization: locator } }, saved);
  };

  const checkDomain = async (
    branding: DomainBranding,
    setup: CustomDomainSetup
  ): Promise<CustomDomainSetup> => {
    await ensureComId(requireStudioId(branding));
    const verified = await backend.verifyCustomDomain(setup.id);
    // Another admin may have finished it already; either way it's verified.
    if (!verified.success && verified.errorCode !== "domain_already_verified") {
      throw new CustomDomainError(verified.errorCode, verified.errorMessage);
    }
    const current = await getDomain(branding);
    if (!current) {
      throw new CustomDomainError("not_found", "The domain was removed.");
    }
    return current;
  };

  const removeDomain = async (
    branding: DomainBranding,
    setup: CustomDomainSetup
  ): Promise<void> => {
    const studioId = requireStudioId(branding);
    const deleted = await backend.deleteCustomDomain(setup.id);
    if (!deleted.success && deleted.errorCode !== "not_found") {
      throw new CustomDomainError(deleted.errorCode, deleted.errorMessage);
    }
    const erased = await backend.eraseData(studioId, setupAddress(branding.id));
    if (!erased.success && erased.errorCode !== "data_not_found") {
      console.warn("Couldn't erase a custom domain's DNS records:", erased);
    }
  };

  return { getDomain, addDomain, checkDomain, removeDomain };
}
