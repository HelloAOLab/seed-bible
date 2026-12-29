import type { CasualOSManager } from "./OsManager";
import type {
  CustomizationsManager,
  SeedBibleCustomization,
} from "./CustomizationsManager";
import {
  createCustomDomainOperations,
  type CustomDomainBackend,
  type CustomDomainSetup,
} from "./customDomainSetup";

export {
  CustomDomainError,
  looksLikeRootDomain,
  parseDomainName,
  type CustomDomainSetup,
} from "./customDomainSetup";

export interface CustomDomainManager {
  /**
   * The host name a branding's domain points its CNAME record at, so its
   * visitors reach Seed Bible's host server. Null when this deployment
   * doesn't serve custom domains, and the Domain screen isn't offered.
   */
  target: string | null;
  /** The branding's domain, or null when it has none. Studio admins only. */
  getDomain: (
    customization: SeedBibleCustomization
  ) => Promise<CustomDomainSetup | null>;
  /**
   * Starts setting up a domain for the branding. Throws a `CustomDomainError`
   * when CasualOS refuses: `unacceptable_request` for a name it won't take,
   * `domain_already_verified` when another studio has it,
   * `subscription_limit_reached`, or `not_authorized` when the studio's plan
   * doesn't include custom domains.
   */
  addDomain: (
    customization: SeedBibleCustomization,
    domainName: string
  ) => Promise<CustomDomainSetup>;
  /**
   * Asks CasualOS to look for the domain's TXT record now, and answers with
   * the domain as it stands afterwards. Throws a `CustomDomainError` with
   * `not_found` while the record isn't there (or hasn't spread through DNS).
   */
  checkDomain: (
    customization: SeedBibleCustomization,
    setup: CustomDomainSetup
  ) => Promise<CustomDomainSetup>;
  /** Stops using the domain for the branding. */
  removeDomain: (
    customization: SeedBibleCustomization,
    setup: CustomDomainSetup
  ) => Promise<void>;
  /**
   * Keeps the branding's own record of its domain, which share links use,
   * in step with CasualOS: the domain once it's verified, nothing otherwise.
   * Only changes the branding open in the editor.
   */
  syncBrandingDomain: (
    customization: SeedBibleCustomization,
    setup: CustomDomainSetup | null
  ) => Promise<void>;
}

/** The CasualOS calls domain setup makes, through the app's SDK client. */
function osBackend(os: CasualOSManager): CustomDomainBackend {
  return {
    listCustomDomains: (studioId) => os.listCustomDomains(studioId),
    addCustomDomain: (studioId, domain) => os.addCustomDomain(studioId, domain),
    verifyCustomDomain: (id) => os.verifyCustomDomain(id),
    deleteCustomDomain: (id) => os.deleteCustomDomain(id),
    updateCustomDomainAppConfig: (id, appConfig) =>
      os.updateCustomDomainAppConfig(id, appConfig),
    getStudioComId: (studioId) => os.getStudioComId(studioId),
    requestStudioComId: (studioId, comId) =>
      os.requestStudioComId(studioId, comId),
    getData: (recordName, address) => os.getData(recordName, address),
    recordData: (recordName, address, data, marker) =>
      os.recordData(recordName, address, data, { marker }),
    eraseData: (recordName, address) => os.eraseData(recordName, address),
  };
}

export function createCustomDomainManager(
  os: CasualOSManager,
  customizations: CustomizationsManager,
  target: string | null
): CustomDomainManager {
  const operations = createCustomDomainOperations(osBackend(os), target);

  const syncBrandingDomain = async (
    customization: SeedBibleCustomization,
    setup: CustomDomainSetup | null
  ): Promise<void> => {
    if (customizations.editingCustomization.peek()?.id !== customization.id) {
      return;
    }
    await customizations.updateEditingCustomDomain(
      setup?.verified ? setup.domainName : null
    );
  };

  return { target, ...operations, syncBrandingDomain };
}
