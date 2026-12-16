import type {
  CasualOSManager,
  CustomDomainDnsRecord,
  StudioCustomDomain,
} from "@packages/seed-bible/seed-bible/managers/OsManager";

/**
 * CasualOS's custom-domain procedures and the data records beside them, in
 * memory, behaving as the real server does: adding a domain hands out its
 * DNS records once and never lists them again, and only an admin of the
 * studio may touch its domains.
 */
export interface FakeCustomDomains {
  /** Every studio's domains, as `listCustomDomains` would list them. */
  domains: (StudioCustomDomain & { studioId: string })[];
  /** Data records by `recordName/address`. */
  data: Map<string, unknown>;
  /** The studios the signed-in user is an admin of. */
  adminOf: Set<string>;
  /** Studios whose plan includes custom domains. */
  withPlan: Set<string>;
  /** Domains whose TXT record is in DNS, so checking them verifies them. */
  txtInPlace: Set<string>;
  /** Set to make `updateCustomDomainAppConfig` fail with this code. */
  failAppConfig: string | null;
  /** Set to make `listCustomDomains` fail with this code. */
  failList: string | null;
  /** Each studio's comID, once it has one. */
  comIds: Map<string, string>;
  /** comID requests, as `studioId=comId`, in the order they were made. */
  comIdRequests: string[];
  /** Set to make `requestStudioComId` fail with this code. */
  failComId: string | null;
  /** Set to make `addCustomDomain` fail with this code. */
  failAdd: string | null;
  /** Set to make `verifyCustomDomain` fail with this code. */
  failVerify: string | null;
  /** Set to make `deleteCustomDomain` fail with this code. */
  failDelete: string | null;
  /** Set to make saving a data record fail with this code. */
  failSave: string | null;
  /** Set to make reading a data record fail with this code. */
  failRead: string | null;
}

const failure = (errorCode: string) => ({
  success: false as const,
  errorCode,
  errorMessage: errorCode,
});

export function fakeCustomDomains(os: CasualOSManager): FakeCustomDomains {
  const fake: FakeCustomDomains = {
    domains: [],
    data: new Map(),
    adminOf: new Set(),
    withPlan: new Set(),
    txtInPlace: new Set(),
    failAppConfig: null,
    failList: null,
    comIds: new Map(),
    comIdRequests: [],
    failComId: null,
    failAdd: null,
    failVerify: null,
    failDelete: null,
    failSave: null,
    failRead: null,
  };
  let nextId = 1;
  const byId = (id: string) => fake.domains.find((d) => d.id === id);
  const strip = ({
    studioId: _studioId,
    ...domain
  }: (typeof fake.domains)[0]) => domain;

  vi.spyOn(os, "listCustomDomains").mockImplementation(async (studioId) => {
    if (fake.failList) return failure(fake.failList);
    if (!fake.adminOf.has(studioId)) return failure("not_authorized");
    return {
      success: true,
      domains: fake.domains
        .filter((d) => d.studioId === studioId)
        .map((d) => structuredClone(strip(d))),
    };
  });
  vi.spyOn(os, "addCustomDomain").mockImplementation(
    async (studioId, domainName) => {
      if (fake.failAdd) return failure(fake.failAdd);
      if (!fake.adminOf.has(studioId) || !fake.withPlan.has(studioId)) {
        return failure("not_authorized");
      }
      if (
        fake.domains.some(
          (d) =>
            d.domainName === domainName && d.verified && d.studioId !== studioId
        )
      ) {
        return failure("domain_already_verified");
      }
      // Zero-padded so the IDs sort by when they were made, like CasualOS's.
      const id = `domain-${String(nextId++).padStart(4, "0")}`;
      fake.domains.push({
        id,
        studioId,
        domainName,
        verified: false,
        lastCheckedAtMs: null,
        consecutiveFailedChecks: 0,
        appConfig: null,
      });
      const records: CustomDomainDnsRecord[] = [
        {
          recordType: "TXT",
          name: `_casualos-verification.${domainName}`,
          value: `key-for-${id}`,
          ttlSeconds: 300,
          purpose: "verification",
        },
        {
          recordType: "CNAME",
          name: domainName,
          value: "auth.casualos.test",
          ttlSeconds: 300,
          purpose: "routing",
        },
      ];
      return { success: true, records };
    }
  );
  vi.spyOn(os, "verifyCustomDomain").mockImplementation(async (id) => {
    if (fake.failVerify) return failure(fake.failVerify);
    const domain = byId(id);
    if (!domain) return failure("not_found");
    if (!fake.adminOf.has(domain.studioId)) return failure("not_authorized");
    if (domain.verified) return failure("domain_already_verified");
    domain.lastCheckedAtMs = 1_700_000_000_000;
    if (!fake.txtInPlace.has(domain.domainName)) return failure("not_found");
    domain.verified = true;
    return { success: true };
  });
  vi.spyOn(os, "deleteCustomDomain").mockImplementation(async (id) => {
    if (fake.failDelete) return failure(fake.failDelete);
    const domain = byId(id);
    if (!domain) return failure("not_found");
    if (!fake.adminOf.has(domain.studioId)) return failure("not_authorized");
    fake.domains = fake.domains.filter((d) => d.id !== id);
    return { success: true };
  });
  vi.spyOn(os, "updateCustomDomainAppConfig").mockImplementation(
    async (id, appConfig) => {
      if (fake.failAppConfig) return failure(fake.failAppConfig);
      const domain = byId(id);
      if (!domain) return failure("not_found");
      if (!fake.adminOf.has(domain.studioId)) return failure("not_authorized");
      domain.appConfig = appConfig;
      return { success: true };
    }
  );
  vi.spyOn(os, "getStudioComId").mockImplementation(async (studioId) => ({
    success: true,
    comId: fake.comIds.get(studioId) ?? null,
  }));
  vi.spyOn(os, "requestStudioComId").mockImplementation(
    async (studioId, comId) => {
      fake.comIdRequests.push(`${studioId}=${comId}`);
      if (fake.failComId) return failure(fake.failComId);
      if (!fake.adminOf.has(studioId)) return failure("not_authorized");
      if (!fake.withPlan.has(studioId))
        return { success: true, status: "pending" };
      fake.comIds.set(studioId, comId);
      return { success: true, status: "approved" };
    }
  );
  vi.spyOn(os, "getData").mockImplementation(async (recordName, address) => {
    if (fake.failRead) return failure(fake.failRead) as never;
    const key = `${recordName}/${address}`;
    return fake.data.has(key)
      ? ({ success: true, data: structuredClone(fake.data.get(key)) } as never)
      : ({
          success: false,
          errorCode: "data_not_found",
          errorMessage: "",
        } as never);
  });
  vi.spyOn(os, "recordData").mockImplementation(
    async (recordName, address, data) => {
      if (fake.failSave) return failure(fake.failSave) as never;
      fake.data.set(`${recordName}/${address}`, structuredClone(data));
      return { success: true } as never;
    }
  );
  vi.spyOn(os, "eraseData").mockImplementation(async (recordName, address) => {
    fake.data.delete(`${recordName}/${address}`);
    return { success: true } as never;
  });
  return fake;
}
