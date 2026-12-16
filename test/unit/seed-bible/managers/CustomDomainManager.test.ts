import { signal } from "@preact/signals";
import {
  createCustomizationsManager,
  type SeedBibleCustomization,
} from "@packages/seed-bible/seed-bible/managers/CustomizationsManager";
import {
  createCustomDomainManager,
  CustomDomainError,
  looksLikeRootDomain,
  parseDomainName,
} from "@packages/seed-bible/seed-bible/managers/CustomDomainManager";
import { createCustomizationVariantSelectionsManager } from "@packages/seed-bible/seed-bible/managers/CustomizationVariantSelectionsManager";
import { createCustomizationExtensionPreferencesManager } from "@packages/seed-bible/seed-bible/managers/CustomizationExtensionPreferencesManager";
import {
  CasualOSManager,
  type CustomDomainDnsRecord,
} from "@packages/seed-bible/seed-bible/managers/OsManager";
import { createNavigationManager } from "@packages/seed-bible/seed-bible/managers/NavigationManager";
import type { LoginManager } from "@packages/seed-bible/seed-bible/managers/LoginManager";
import type { SettingsManager } from "@packages/seed-bible/seed-bible/managers/SettingsManager";
import { createTheme } from "@packages/seed-bible/seed-bible/managers/ThemeManager";
import { fakeCustomDomains } from "../testUtils/fakeCustomDomains";

const STUDIO = "studio-1";
const TARGET = "domains.seedbible.test";

function makeCustomization(
  overrides: Partial<SeedBibleCustomization> = {}
): SeedBibleCustomization {
  return {
    id: "customization_1",
    name: "Grace Church",
    variants: [
      {
        id: "variant-1",
        name: "Light",
        baseTheme: "light",
        themes: {},
        highlightColors: {},
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    defaultVariantId: "variant-1",
    logoUrl: null,
    icons: {},
    createdAt: 1,
    updatedAt: 1,
    extensionSettings: {},
    extensionSettingDefaults: {},
    extensionSensitiveProxies: {},
    studioId: STUDIO,
    ...overrides,
  };
}

/**
 * The real customizations and domain managers, signed in as an admin of
 * `studio-1`, with CasualOS in memory.
 */
async function setUp(customization = makeCustomization()) {
  const os = CasualOSManager();
  const fake = fakeCustomDomains(os);
  fake.adminOf.add(STUDIO);
  fake.withPlan.add(STUDIO);
  fake.data.set(`${STUDIO}/${customization.id}`, customization);
  vi.spyOn(os, "listStudios").mockResolvedValue({
    success: true,
    studios: [{ studioId: STUDIO, displayName: "", role: "admin" }],
  });
  vi.spyOn(os, "listAllDataByMarker").mockImplementation(async (record) => ({
    success: true,
    items:
      record === STUDIO
        ? [{ address: customization.id, data: customization }]
        : [],
  }));

  const login = {
    userId: signal("user-1"),
    authBot: signal(null),
    profile: signal(null),
    cachedProfile: signal(null),
    localConfig: signal({}),
  } as unknown as LoginManager;
  const settings = {
    settings: signal({ themeId: "light" }),
  } as unknown as SettingsManager;
  const customizations = createCustomizationsManager(
    os,
    login,
    createTheme(settings),
    createNavigationManager({ initialHref: "https://seedbible.test/" }),
    createCustomizationVariantSelectionsManager(os, login),
    createCustomizationExtensionPreferencesManager(os, login)
  );
  await customizations.load();
  customizations.startEditing(customization.id);
  const domains = createCustomDomainManager(os, customizations, TARGET);
  const saved = () =>
    fake.data.get(`${STUDIO}/${customization.id}`) as SeedBibleCustomization;
  return { os, fake, customizations, domains, customization, saved };
}

describe("parseDomainName", () => {
  it.each([
    ["bible.church.org", "bible.church.org"],
    ["  Bible.Church.ORG  ", "bible.church.org"],
    ["https://bible.church.org/", "bible.church.org"],
    ["bible.church.org.", "bible.church.org"],
    ["bíblia.igreja.br", "xn--bblia-zsa.igreja.br"],
  ])("accepts %j as %j", (input, expected) => {
    expect(parseDomainName(input)).toBe(expected);
  });

  it.each([
    "",
    "church",
    "bible.church.org/path",
    "bible.church.org:8080",
    "*.church.org",
    "user@bible.church.org",
    "-bible.church.org",
    "bible..church.org",
    "192.168.1.1",
    "bible church.org",
  ])("refuses %j", (input) => {
    expect(parseDomainName(input)).toBeNull();
  });
});

describe("looksLikeRootDomain", () => {
  it("tells a registered domain from a name under one", () => {
    expect(looksLikeRootDomain("church.org")).toBe(true);
    expect(looksLikeRootDomain("bible.church.org")).toBe(false);
  });
});

describe("CustomDomainManager", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("has no domain until one is added", async () => {
    const { domains, customization } = await setUp();
    expect(await domains.getDomain(customization)).toBeNull();
  });

  it("adds a domain pointed at the branding, with a CNAME to Seed Bible instead of CasualOS", async () => {
    const { fake, domains, customization } = await setUp();

    const setup = await domains.addDomain(customization, "Bible.Grace.test");

    expect(setup).toMatchObject({
      domainName: "bible.grace.test",
      verified: false,
    });
    expect(setup.records).toEqual([
      expect.objectContaining({
        recordType: "TXT",
        name: "_casualos-verification.bible.grace.test",
        value: `key-for-${setup.id}`,
      }),
      expect.objectContaining({
        recordType: "CNAME",
        name: "bible.grace.test",
        value: TARGET,
        purpose: "routing",
      }),
    ]);
    // The host server reads this to know which branding the domain shows.
    expect(fake.domains[0]?.appConfig).toEqual({
      customization: `${STUDIO}.${customization.id}`,
    });
  });

  it("still shows the DNS records on a later visit, which CasualOS doesn't list again", async () => {
    const { os, fake, customizations, domains, customization } = await setUp();
    const added = await domains.addDomain(customization, "bible.grace.test");

    const later = createCustomDomainManager(os, customizations, TARGET);
    const setup = await later.getDomain(customization);

    expect(setup?.records).toEqual(added.records);
    expect(fake.domains).toHaveLength(1);
  });

  it("says the TXT record is lost when its saved copy is gone", async () => {
    const { fake, domains, customization } = await setUp();
    await domains.addDomain(customization, "bible.grace.test");
    fake.data.delete(`${STUDIO}/customDomainSetup_${customization.id}`);

    const setup = await domains.getDomain(customization);

    expect(setup?.records.map((record) => record.recordType)).toEqual([
      "CNAME",
    ]);
  });

  it("only finds the branding's own domain among its studio's", async () => {
    const { fake, domains, customization } = await setUp();
    fake.domains.push({
      id: "domain-0000",
      studioId: STUDIO,
      domainName: "other.grace.test",
      verified: true,
      lastCheckedAtMs: 1,
      consecutiveFailedChecks: 0,
      appConfig: { customization: `${STUDIO}.customization_other` },
    });

    expect(await domains.getDomain(customization)).toBeNull();
  });

  it.each([
    ["the studio's plan doesn't include domains", "not_authorized"],
    ["another studio has the domain", "domain_already_verified"],
  ])("refuses when %s", async (_case, code) => {
    const { fake, domains, customization } = await setUp();
    if (code === "not_authorized") {
      fake.withPlan.clear();
    } else {
      fake.domains.push({
        id: "domain-0000",
        studioId: "studio-2",
        domainName: "bible.grace.test",
        verified: true,
        lastCheckedAtMs: 1,
        consecutiveFailedChecks: 0,
        appConfig: null,
      });
    }

    const error = await domains
      .addDomain(customization, "bible.grace.test")
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(CustomDomainError);
    expect((error as CustomDomainError).code).toBe(code);
    expect(await domains.getDomain(customization)).toBeNull();
  });

  it("gives the studio its own ID as its comID when a domain is added", async () => {
    const { fake, domains, customization } = await setUp();

    await domains.addDomain(customization, "bible.grace.test");

    expect(fake.comIds.get(STUDIO)).toBe(STUDIO);
  });

  it("leaves a comID the studio already has alone", async () => {
    const { fake, domains, customization } = await setUp();
    fake.comIds.set(STUDIO, "grace-church");

    await domains.addDomain(customization, "bible.grace.test");

    expect(fake.comIdRequests).toEqual([]);
    expect(fake.comIds.get(STUDIO)).toBe("grace-church");
  });

  it("asks for no comID when the studio's plan doesn't include domains", async () => {
    const { fake, domains, customization } = await setUp();
    fake.withPlan.clear();

    await expect(
      domains.addDomain(customization, "bible.grace.test")
    ).rejects.toMatchObject({ code: "not_authorized" });

    // Asking anyway would leave a request waiting for someone at CasualOS.
    expect(fake.comIdRequests).toEqual([]);
  });

  it("sets the domain up even when the comID can't be had, and tries again on the next check", async () => {
    const { fake, domains, customization } = await setUp();
    fake.failComId = "server_error";

    const setup = await domains.addDomain(customization, "bible.grace.test");
    expect(setup.domainName).toBe("bible.grace.test");
    expect(fake.comIds.has(STUDIO)).toBe(false);

    fake.failComId = null;
    fake.txtInPlace.add("bible.grace.test");
    await domains.checkDomain(customization, setup);
    expect(fake.comIds.get(STUDIO)).toBe(STUDIO);
  });

  it("refuses something that isn't a domain without asking CasualOS", async () => {
    const { os, domains, customization } = await setUp();

    await expect(
      domains.addDomain(customization, "not a domain")
    ).rejects.toMatchObject({ code: "unacceptable_request" });
    expect(os.addCustomDomain).not.toHaveBeenCalled();
  });

  it("takes the domain back out when it can't be pointed at the branding", async () => {
    const { fake, domains, customization } = await setUp();
    fake.failAppConfig = "server_error";

    await expect(
      domains.addDomain(customization, "bible.grace.test")
    ).rejects.toMatchObject({ code: "server_error" });
    expect(fake.domains).toEqual([]);
  });

  it("keeps waiting while the TXT record isn't in DNS, then goes live", async () => {
    const { fake, domains, customization } = await setUp();
    const setup = await domains.addDomain(customization, "bible.grace.test");

    await expect(
      domains.checkDomain(customization, setup)
    ).rejects.toMatchObject({ code: "not_found" });

    fake.txtInPlace.add("bible.grace.test");
    const live = await domains.checkDomain(customization, setup);
    expect(live.verified).toBe(true);
    expect(live.lastCheckedAtMs).toBe(1_700_000_000_000);
  });

  it("treats a domain another admin already finished as live", async () => {
    const { fake, domains, customization } = await setUp();
    const setup = await domains.addDomain(customization, "bible.grace.test");
    fake.domains[0]!.verified = true;

    expect((await domains.checkDomain(customization, setup)).verified).toBe(
      true
    );
  });

  it("removes the domain and its saved records", async () => {
    const { fake, domains, customization } = await setUp();
    const setup = await domains.addDomain(customization, "bible.grace.test");

    await domains.removeDomain(customization, setup);

    expect(fake.domains).toEqual([]);
    expect(
      fake.data.has(`${STUDIO}/customDomainSetup_${customization.id}`)
    ).toBe(false);
    expect(await domains.getDomain(customization)).toBeNull();
  });

  it("puts a live domain on the branding, where share links use it, and takes it off again", async () => {
    const { fake, customizations, domains, customization, saved } =
      await setUp();
    fake.txtInPlace.add("bible.grace.test");
    const pending = await domains.addDomain(customization, "bible.grace.test");

    await domains.syncBrandingDomain(customization, pending);
    expect(saved().customDomain).toBeUndefined();
    expect(customizations.getShareLink(saved())).toBe(
      `https://seedbible.test/?customization=${STUDIO}.${customization.id}`
    );

    const live = await domains.checkDomain(customization, pending);
    await domains.syncBrandingDomain(customization, live);
    expect(saved().customDomain).toBe("bible.grace.test");
    expect(customizations.getShareLink(saved())).toBe(
      "https://bible.grace.test/"
    );

    await domains.removeDomain(customization, live);
    await domains.syncBrandingDomain(customization, null);
    expect(saved().customDomain).toBeUndefined();
  });

  it("deleting a branding takes its domain out of CasualOS, leaving its studio's others", async () => {
    const { fake, customizations, domains, customization } = await setUp();
    await domains.addDomain(customization, "bible.grace.test");
    fake.domains.push({
      id: "domain-0000",
      studioId: STUDIO,
      domainName: "other.grace.test",
      verified: true,
      lastCheckedAtMs: 1,
      consecutiveFailedChecks: 0,
      appConfig: { customization: `${STUDIO}.customization_other` },
    });

    await customizations.remove(customization.id);

    expect(fake.domains.map((d) => d.domainName)).toEqual(["other.grace.test"]);
  });

  it("lets someone who can't see the studio's domains still delete the branding", async () => {
    const { fake, customizations, customization } = await setUp();
    fake.adminOf.clear();

    await customizations.remove(customization.id);

    expect(customizations.customizations.value).toEqual([]);
  });
});

describe("CustomDomainManager edge cases", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** CasualOS adds the domain as usual, but hands out these records for it. */
  const withRecords = (
    os: ReturnType<typeof CasualOSManager>,
    records: (domainName: string) => CustomDomainDnsRecord[]
  ) => {
    const realAdd = vi.mocked(os.addCustomDomain).getMockImplementation()!;
    vi.mocked(os.addCustomDomain).mockImplementation(
      async (studioId, domainName) => {
        const added = await realAdd(studioId, domainName);
        return added.success
          ? { success: true, records: records(domainName) }
          : added;
      }
    );
  };

  const domainEntry = (
    id: string,
    overrides: Partial<{
      domainName: string;
      verified: boolean;
      appConfig: Record<string, unknown> | null;
      studioId: string;
    }> = {}
  ) => ({
    id,
    studioId: STUDIO,
    domainName: "bible.grace.test",
    verified: false,
    lastCheckedAtMs: null,
    consecutiveFailedChecks: 0,
    appConfig: { customization: `${STUDIO}.customization_1` },
    ...overrides,
  });

  describe("which domain is the branding's", () => {
    it("prefers the live domain over a newer attempt that never finished", async () => {
      const { fake, domains, customization } = await setUp();
      fake.domains.push(
        domainEntry("domain-0001", {
          domainName: "bible.grace.test",
          verified: true,
        }),
        domainEntry("domain-0009", { domainName: "read.grace.test" })
      );

      const setup = await domains.getDomain(customization);

      expect(setup?.domainName).toBe("bible.grace.test");
    });

    it("takes the newest when none is live", async () => {
      const { fake, domains, customization } = await setUp();
      fake.domains.push(
        domainEntry("domain-0001", { domainName: "old.grace.test" }),
        domainEntry("domain-0005", { domainName: "new.grace.test" })
      );

      expect((await domains.getDomain(customization))?.domainName).toBe(
        "new.grace.test"
      );
    });

    it("still finds a domain through its saved records when its app config is gone", async () => {
      const { fake, domains, customization } = await setUp();
      const added = await domains.addDomain(customization, "bible.grace.test");
      fake.domains[0]!.appConfig = null;

      const setup = await domains.getDomain(customization);

      expect(setup?.id).toBe(added.id);
      expect(setup?.records).toEqual(added.records);
    });

    it("doesn't show another domain's saved records", async () => {
      const { fake, domains, customization } = await setUp();
      await domains.addDomain(customization, "bible.grace.test");
      // A newer domain for the branding, added without its records saved.
      fake.domains.push(
        domainEntry("domain-9999", { domainName: "read.grace.test" })
      );

      const setup = await domains.getDomain(customization);

      expect(setup?.domainName).toBe("read.grace.test");
      expect(setup?.records.map((record) => record.recordType)).toEqual([
        "CNAME",
      ]);
      expect(setup?.records[0]?.name).toBe("read.grace.test");
    });

    it("ignores saved records it can't read", async () => {
      const { fake, domains, customization } = await setUp();
      const added = await domains.addDomain(customization, "bible.grace.test");
      fake.data.set(`${STUDIO}/customDomainSetup_${customization.id}`, {
        customDomainId: added.id,
        records: "not a list",
      });

      const setup = await domains.getDomain(customization);

      expect(setup?.id).toBe(added.id);
      expect(setup?.records.map((record) => record.recordType)).toEqual([
        "CNAME",
      ]);
    });

    it("still answers when the saved records can't be fetched", async () => {
      const { fake, domains, customization } = await setUp();
      await domains.addDomain(customization, "bible.grace.test");
      fake.failRead = "server_error";

      const setup = await domains.getDomain(customization);

      expect(setup?.domainName).toBe("bible.grace.test");
      expect(setup?.records.map((record) => record.recordType)).toEqual([
        "CNAME",
      ]);
    });
  });

  describe("the DNS records", () => {
    it("gives only the TXT record where this site has no CNAME target", async () => {
      const { os, customizations, customization } = await setUp();
      const domains = createCustomDomainManager(os, customizations, null);

      const setup = await domains.addDomain(customization, "bible.grace.test");

      expect(setup.records.map((record) => record.recordType)).toEqual(["TXT"]);
      expect(domains.target).toBeNull();
    });

    it("keeps CasualOS's CNAME name and TTL, changing only where it points", async () => {
      const { os, domains, customization } = await setUp();
      withRecords(os, (domainName) => [
        {
          recordType: "TXT",
          name: `_casualos-verification.${domainName}`,
          value: "key",
          ttlSeconds: 120,
          purpose: "verification",
        },
        {
          recordType: "CNAME",
          name: `${domainName}.`,
          value: "auth.casualos.test",
          ttlSeconds: 900,
          purpose: "routing",
        },
      ]);

      const setup = await domains.addDomain(customization, "bible.grace.test");

      expect(setup.records[1]).toEqual({
        recordType: "CNAME",
        name: "bible.grace.test.",
        value: TARGET,
        ttlSeconds: 900,
        purpose: "routing",
      });
    });

    it("makes up a CNAME record when CasualOS gives none", async () => {
      const { os, domains, customization } = await setUp();
      withRecords(os, (domainName) => [
        {
          recordType: "TXT",
          name: `_casualos-verification.${domainName}`,
          value: "key",
          ttlSeconds: 300,
          purpose: "verification",
        },
      ]);

      const setup = await domains.addDomain(customization, "bible.grace.test");

      expect(setup.records[1]).toEqual({
        recordType: "CNAME",
        name: "bible.grace.test",
        value: TARGET,
        ttlSeconds: 3600,
        purpose: "routing",
      });
    });

    it("sets up a domain in another script under its ASCII name", async () => {
      const { fake, domains, customization } = await setUp();

      const setup = await domains.addDomain(customization, "bíblia.graça.test");

      expect(setup.domainName).toBe("xn--bblia-zsa.xn--graa-2oa.test");
      expect(fake.domains[0]?.domainName).toBe(
        "xn--bblia-zsa.xn--graa-2oa.test"
      );
    });
  });

  describe("adding", () => {
    it("points the domain it just added at the branding, not a leftover attempt", async () => {
      const { fake, domains, customization } = await setUp();
      fake.domains.push(domainEntry("domain-0000", { appConfig: null }));

      const setup = await domains.addDomain(customization, "bible.grace.test");

      expect(setup.id).not.toBe("domain-0000");
      expect(fake.domains.find((d) => d.id === setup.id)?.appConfig).toEqual({
        customization: `${STUDIO}.${customization.id}`,
      });
      expect(
        fake.domains.find((d) => d.id === "domain-0000")?.appConfig
      ).toBeNull();
    });

    it("never takes over another branding's attempt at the same name, even a newer one", async () => {
      const { os, fake, domains, customization } = await setUp();
      const other = { customization: `${STUDIO}.customization_other` };
      // Another branding in the studio starts on the same name just after.
      const realAdd = vi.mocked(os.addCustomDomain).getMockImplementation()!;
      vi.mocked(os.addCustomDomain).mockImplementationOnce(
        async (studioId, domainName) => {
          const added = await realAdd(studioId, domainName);
          fake.domains.push(domainEntry("domain-9999", { appConfig: other }));
          return added;
        }
      );

      const setup = await domains.addDomain(customization, "bible.grace.test");

      expect(setup.id).not.toBe("domain-9999");
      expect(
        fake.domains.find((d) => d.id === "domain-9999")?.appConfig
      ).toEqual(other);
      expect(fake.domains.find((d) => d.id === setup.id)?.appConfig).toEqual({
        customization: `${STUDIO}.${customization.id}`,
      });
    });

    it("says so when CasualOS added the domain but doesn't list it", async () => {
      const { os, fake, domains, customization } = await setUp();
      const realList = vi.mocked(os.listCustomDomains).getMockImplementation()!;
      vi.mocked(os.listCustomDomains).mockImplementation(async (studioId) => {
        const listed = await realList(studioId);
        return listed.success ? { ...listed, domains: [] } : listed;
      });

      await expect(
        domains.addDomain(customization, "bible.grace.test")
      ).rejects.toMatchObject({ code: "not_found" });
      // Nothing was saved for a domain it couldn't find.
      expect(
        fake.data.has(`${STUDIO}/customDomainSetup_${customization.id}`)
      ).toBe(false);
    });

    it("still gives the records when they can't be saved, though a later visit won't have them", async () => {
      const { fake, domains, customization } = await setUp();
      fake.failSave = "server_error";

      const setup = await domains.addDomain(customization, "bible.grace.test");
      expect(setup.records.map((record) => record.recordType)).toEqual([
        "TXT",
        "CNAME",
      ]);

      fake.failSave = null;
      const later = await domains.getDomain(customization);
      expect(later?.records.map((record) => record.recordType)).toEqual([
        "CNAME",
      ]);
    });

    it("refuses when the studio's plan has no domains left", async () => {
      const { os, domains, customization } = await setUp();
      vi.mocked(os.addCustomDomain).mockResolvedValueOnce({
        success: false,
        errorCode: "subscription_limit_reached",
        errorMessage: "limit",
      });

      await expect(
        domains.addDomain(customization, "bible.grace.test")
      ).rejects.toMatchObject({ code: "subscription_limit_reached" });
    });
  });

  describe("refusals before asking CasualOS", () => {
    it.each(["getDomain", "addDomain"] as const)(
      "%s refuses a branding that isn't shared",
      async (method) => {
        const { os, domains } = await setUp();
        const unshared = makeCustomization({ studioId: undefined });

        const error = await (
          method === "getDomain"
            ? domains.getDomain(unshared)
            : domains.addDomain(unshared, "bible.grace.test")
        ).catch((e: unknown) => e);

        expect(error).toMatchObject({ code: "not_shared" });
        expect(os.listCustomDomains).not.toHaveBeenCalled();
        expect(os.addCustomDomain).not.toHaveBeenCalled();
      }
    );
  });

  describe("reading", () => {
    it("passes on why CasualOS wouldn't list the studio's domains", async () => {
      const { fake, domains, customization } = await setUp();
      fake.adminOf.clear();

      const error = await domains.getDomain(customization).catch((e) => e);

      expect(error).toBeInstanceOf(CustomDomainError);
      expect(error.code).toBe("not_authorized");
    });
  });

  describe("checking", () => {
    it("passes on a failed check that isn't about the records", async () => {
      const { fake, domains, customization } = await setUp();
      const setup = await domains.addDomain(customization, "bible.grace.test");
      fake.failVerify = "server_error";

      await expect(
        domains.checkDomain(customization, setup)
      ).rejects.toMatchObject({ code: "server_error" });
    });

    it("says the domain was removed when another admin took it out meanwhile", async () => {
      const { os, fake, domains, customization } = await setUp();
      const setup = await domains.addDomain(customization, "bible.grace.test");
      fake.domains = [];
      // Even if CasualOS answers the check, the domain isn't listed any more.
      vi.mocked(os.verifyCustomDomain).mockResolvedValue({ success: true });

      const error = await domains
        .checkDomain(customization, setup)
        .catch((e: unknown) => e);

      expect(error).toMatchObject({ code: "not_found" });
    });

    it("answers with the domain as it now stands, failed checks cleared", async () => {
      const { fake, domains, customization } = await setUp();
      const setup = await domains.addDomain(customization, "bible.grace.test");
      fake.txtInPlace.add("bible.grace.test");

      const live = await domains.checkDomain(customization, setup);

      expect(live).toMatchObject({
        id: setup.id,
        verified: true,
        records: setup.records,
      });
    });
  });

  describe("removing", () => {
    it("tidies up when CasualOS already dropped the domain", async () => {
      const { fake, domains, customization } = await setUp();
      const setup = await domains.addDomain(customization, "bible.grace.test");
      fake.domains = [];

      await domains.removeDomain(customization, setup);

      expect(
        fake.data.has(`${STUDIO}/customDomainSetup_${customization.id}`)
      ).toBe(false);
    });

    it("keeps everything when CasualOS refuses to remove it", async () => {
      const { fake, domains, customization } = await setUp();
      const setup = await domains.addDomain(customization, "bible.grace.test");
      fake.failDelete = "not_authorized";

      await expect(
        domains.removeDomain(customization, setup)
      ).rejects.toMatchObject({ code: "not_authorized" });

      expect(fake.domains).toHaveLength(1);
      expect((await domains.getDomain(customization))?.records).toEqual(
        setup.records
      );
    });

    it("leaves the studio's other domains alone", async () => {
      const { fake, domains, customization } = await setUp();
      fake.domains.push(
        domainEntry("domain-0000", {
          domainName: "other.grace.test",
          verified: true,
          appConfig: { customization: `${STUDIO}.customization_other` },
        })
      );
      const setup = await domains.addDomain(customization, "bible.grace.test");

      await domains.removeDomain(customization, setup);

      expect(fake.domains.map((d) => d.domainName)).toEqual([
        "other.grace.test",
      ]);
    });
  });

  describe("keeping the branding in step", () => {
    it("only changes the branding open in the editor", async () => {
      const { domains, customization, saved } = await setUp();
      const other = makeCustomization({ id: "customization_other" });

      await domains.syncBrandingDomain(other, {
        id: "domain-0001",
        domainName: "bible.grace.test",
        verified: true,
        lastCheckedAtMs: 1,
        consecutiveFailedChecks: 0,
        records: [],
      });

      expect(saved().customDomain).toBeUndefined();
      expect(customization.customDomain).toBeUndefined();
    });
  });
});
