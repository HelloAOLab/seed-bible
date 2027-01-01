// @vitest-environment node
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CUSTOMIZATION_MARKER } from "../../../packages/seed-bible/seed-bible/managers/customizationModel";
import { createBibleMcpServer } from "../../../workers/seed-bible-mcp/src/mcp";
import { FakeRecordsServer } from "./harness";

const USER = "user_me";
const TARGET = "domains.seedbible.test";

let records: FakeRecordsServer;
let client: Client;

function stored(recordName: string, id: string, overrides = {}) {
  return {
    id,
    name: `Branding ${id}`,
    variants: [
      {
        id: `${id}_light`,
        name: "Light",
        baseTheme: "light",
        themes: {},
        highlightColors: {},
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    defaultVariantId: `${id}_light`,
    logoUrl: null,
    createdAt: 1,
    updatedAt: 1,
    extensionSettings: {},
    ...(recordName === USER ? {} : { studioId: recordName }),
    ...overrides,
  };
}

async function connect(target: string | undefined = TARGET) {
  await client?.close();
  const server = createBibleMcpServer(
    {
      recordsEndpoint: records.endpoint,
      fetch: records.fetch,
      customDomainTarget: target,
    },
    {
      userId: USER,
      sessionKey: records.createSession(USER),
      canUseImages: true,
    }
  );
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(clientTransport);
}

beforeEach(async () => {
  records = new FakeRecordsServer();
  records.addStudio("studio_a", { [USER]: "admin" }, "Grace");
  records.addStudio("studio_b", { [USER]: "member", user_x: "admin" });
  records.domainStudios.add("studio_a");
  records.domainStudios.add("studio_b");
  records.put(USER, "c_own", stored(USER, "c_own"), [CUSTOMIZATION_MARKER]);
  records.put("studio_a", "c_a", stored("studio_a", "c_a"), [
    CUSTOMIZATION_MARKER,
  ]);
  records.put("studio_b", "c_b", stored("studio_b", "c_b"), [
    CUSTOMIZATION_MARKER,
  ]);
  await connect();
});

afterEach(async () => {
  await client?.close();
});

async function callTool(name: string, args: Record<string, unknown> = {}) {
  const result = (await client.callTool({ name, arguments: args })) as {
    content: { type: string; text: string }[];
    isError?: boolean;
  };
  const text = result.content[0]!.text;
  if (result.isError) return { error: text };
  return JSON.parse(text);
}

/** Puts the TXT record CasualOS asked for into the fake's public DNS. */
function publishTxt(result: {
  dnsRecords: { type: string; name: string; value: string }[];
}) {
  const txt = result.dnsRecords.find((record) => record.type === "TXT")!;
  records.dnsTxt.add(`${txt.name} ${txt.value}`);
}

const savedBranding = (id = "c_a") => records.get("studio_a", id) as any;

describe("custom branding domain tools", () => {
  it("reports a branding with no domain", async () => {
    const result = await callTool("getCustomBrandingDomain", {
      brandingId: "c_a",
    });
    expect(result.domain).toBeNull();
    expect(result.nextStep).toContain("setCustomBrandingDomain");
  });

  it("adds a domain and gives the DNS records, with the CNAME pointing at Seed Bible", async () => {
    const result = await callTool("setCustomBrandingDomain", {
      brandingId: "c_a",
      domain: "https://Bible.Grace.org/",
    });

    expect(result.domain).toMatchObject({
      domainName: "bible.grace.org",
      status: "waiting_for_dns",
      verified: false,
      link: null,
    });
    expect(
      result.dnsRecords.map((r: any) => [
        r.type,
        r.name,
        r.nameAtProvider,
        r.value,
      ])
    ).toEqual([
      [
        "TXT",
        "_casualos-verification.bible.grace.org",
        "_casualos-verification.bible",
        expect.stringMatching(/^casualos-verification=/),
      ],
      ["CNAME", "bible.grace.org", "bible", TARGET],
    ]);
    expect(result.nextStep).toContain("checkCustomBrandingDomain");

    // The domain names the branding for the host server.
    const [domain] = [...records.customDomains.values()];
    expect(domain!.appConfig).toEqual({ customization: "studio_a.c_a" });
    // And the studio got its comID, its own ID.
    expect(records.comIds.get("studio_a")).toBe("studio_a");
  });

  it("shows the same records later, as the editor does", async () => {
    const added = await callTool("setCustomBrandingDomain", {
      brandingId: "c_a",
      domain: "bible.grace.org",
    });
    const later = await callTool("getCustomBrandingDomain", {
      brandingId: "c_a",
    });
    expect(later.dnsRecords).toEqual(added.dnsRecords);
  });

  it("checks the domain: not found until the TXT record is in DNS, then live", async () => {
    const added = await callTool("setCustomBrandingDomain", {
      brandingId: "c_a",
      domain: "bible.grace.org",
    });

    const early = await callTool("checkCustomBrandingDomain", {
      brandingId: "c_a",
    });
    expect(early.result).toBe("records_not_found");
    expect(early.domain.status).toBe("waiting_for_dns");
    expect(early.nextStep).toContain("couldn't find the TXT record");
    expect(savedBranding().customDomain).toBeUndefined();

    publishTxt(added);
    const checked = await callTool("checkCustomBrandingDomain", {
      brandingId: "c_a",
    });
    expect(checked.result).toBe("verified");
    expect(checked.domain).toMatchObject({
      status: "live",
      link: "https://bible.grace.org/",
    });
    // The branding's own record now names it, so its link uses it.
    expect(savedBranding().customDomain).toBe("bible.grace.org");
    const listed = await callTool("listCustomBrandings");
    expect(listed.brandings.find((b: any) => b.id === "c_a").link).toBe(
      "https://bible.grace.org/"
    );
  });

  it("warns when a live domain's daily checks are failing", async () => {
    const added = await callTool("setCustomBrandingDomain", {
      brandingId: "c_a",
      domain: "bible.grace.org",
    });
    publishTxt(added);
    await callTool("checkCustomBrandingDomain", { brandingId: "c_a" });
    [...records.customDomains.values()][0]!.consecutiveFailedChecks = 2;

    const result = await callTool("getCustomBrandingDomain", {
      brandingId: "c_a",
    });
    expect(result.domain.status).toBe("failing_checks");
    expect(result.nextStep).toContain("2 time(s)");
  });

  it("won't swap a domain without replace, and replaces it when asked", async () => {
    const first = await callTool("setCustomBrandingDomain", {
      brandingId: "c_a",
      domain: "bible.grace.org",
    });
    publishTxt(first);
    await callTool("checkCustomBrandingDomain", { brandingId: "c_a" });

    const refused = await callTool("setCustomBrandingDomain", {
      brandingId: "c_a",
      domain: "read.grace.org",
    });
    expect(refused.error).toContain("replace: true");
    expect(records.customDomains.size).toBe(1);

    const replaced = await callTool("setCustomBrandingDomain", {
      brandingId: "c_a",
      domain: "read.grace.org",
      replace: true,
    });
    expect(replaced.removed).toBe("bible.grace.org");
    expect(replaced.domain.domainName).toBe("read.grace.org");
    expect(
      [...records.customDomains.values()].map((d) => d.domainName)
    ).toEqual(["read.grace.org"]);
    // The old domain no longer shows the branding, so its link doesn't use it.
    expect(savedBranding().customDomain).toBeUndefined();
  });

  it("forgets the old domain when a replace removes it but can't add the new one", async () => {
    const first = await callTool("setCustomBrandingDomain", {
      brandingId: "c_a",
      domain: "bible.grace.org",
    });
    publishTxt(first);
    await callTool("checkCustomBrandingDomain", { brandingId: "c_a" });
    expect(savedBranding().customDomain).toBe("bible.grace.org");
    records.addStudio("studio_x", { user_x: "admin" });
    records.customDomains.set("cd_other_team", {
      studioId: "studio_x",
      domainName: "read.grace.org",
      verificationKey: "k",
      verified: true,
      lastCheckedAtMs: null,
      consecutiveFailedChecks: 0,
      appConfig: null,
    });

    const result = await callTool("setCustomBrandingDomain", {
      brandingId: "c_a",
      domain: "read.grace.org",
      replace: true,
    });

    expect(result.error).toContain("already in use by another team");
    expect(
      [...records.customDomains.values()].map((d) => d.domainName)
    ).toEqual(["read.grace.org"]);
    // bible.grace.org was removed from CasualOS, so the branding's link must
    // stop pointing at it.
    expect(savedBranding().customDomain).toBeUndefined();
  });

  it("removes a domain and its saved records", async () => {
    const added = await callTool("setCustomBrandingDomain", {
      brandingId: "c_a",
      domain: "bible.grace.org",
    });
    publishTxt(added);
    await callTool("checkCustomBrandingDomain", { brandingId: "c_a" });

    const result = await callTool("setCustomBrandingDomain", {
      brandingId: "c_a",
      domain: null,
    });
    expect(result.removed).toBe("bible.grace.org");
    expect(result.domain).toBeNull();
    expect(records.customDomains.size).toBe(0);
    expect(records.get("studio_a", "customDomainSetup_c_a")).toBeUndefined();
    expect(savedBranding().customDomain).toBeUndefined();
  });

  it("leaves a domain that's already set alone", async () => {
    await callTool("setCustomBrandingDomain", {
      brandingId: "c_a",
      domain: "bible.grace.org",
    });
    const again = await callTool("setCustomBrandingDomain", {
      brandingId: "c_a",
      domain: "bible.grace.org",
    });
    expect(again.changed).toBe(false);
    expect(records.customDomains.size).toBe(1);
  });

  it("refuses a branding that isn't shared", async () => {
    const result = await callTool("getCustomBrandingDomain", {
      brandingId: "c_own",
    });
    expect(result.error).toContain("Only a shared Custom Branding");
  });

  it("refuses someone who isn't one of the branding's Managers", async () => {
    const result = await callTool("setCustomBrandingDomain", {
      brandingId: "c_b",
      domain: "bible.other.org",
    });
    expect(result.error).toContain("Managers");
    expect(records.customDomains.size).toBe(0);
  });

  it("says when the team's plan doesn't include custom domains", async () => {
    records.domainStudios.delete("studio_a");
    const result = await callTool("setCustomBrandingDomain", {
      brandingId: "c_a",
      domain: "bible.grace.org",
    });
    expect(result.error).toContain("plan that includes custom domains");
  });

  it("says when another team already uses the domain", async () => {
    records.addStudio("studio_x", { user_x: "admin" });
    records.customDomains.set("cd_000000", {
      studioId: "studio_x",
      domainName: "bible.grace.org",
      verificationKey: "k",
      verified: true,
      lastCheckedAtMs: null,
      consecutiveFailedChecks: 0,
      appConfig: null,
    });
    const result = await callTool("setCustomBrandingDomain", {
      brandingId: "c_a",
      domain: "bible.grace.org",
    });
    expect(result.error).toContain("already in use by another team");
  });

  it("rejects something that isn't a domain name", async () => {
    const result = await callTool("setCustomBrandingDomain", {
      brandingId: "c_a",
      domain: "192.168.0.1",
    });
    expect(result.error).toContain("isn't a domain name");
    expect(records.calls.some((c) => c.procedure === "addCustomDomain")).toBe(
      false
    );
  });

  it("notes that a root domain may not take a CNAME record", async () => {
    const result = await callTool("setCustomBrandingDomain", {
      brandingId: "c_a",
      domain: "grace.org",
    });
    expect(
      result.dnsRecords.find((r: any) => r.type === "CNAME").nameAtProvider
    ).toBe("@");
    expect(result.notes.join(" ")).toContain("root domain");
  });

  it("can't add a domain when the server has no CNAME target, but can still check one", async () => {
    const added = await callTool("setCustomBrandingDomain", {
      brandingId: "c_a",
      domain: "bible.grace.org",
    });
    await connect("");

    const refused = await callTool("setCustomBrandingDomain", {
      brandingId: "c_a",
      domain: "read.grace.org",
      replace: true,
    });
    expect(refused.error).toContain("isn't set up to add custom domains");
    expect(
      [...records.customDomains.values()].map((d) => d.domainName)
    ).toEqual(["bible.grace.org"]);

    publishTxt(added);
    const checked = await callTool("checkCustomBrandingDomain", {
      brandingId: "c_a",
    });
    expect(checked.result).toBe("verified");
  });

  it("refuses to check a branding that has no domain", async () => {
    const result = await callTool("checkCustomBrandingDomain", {
      brandingId: "c_a",
    });
    expect(result.error).toContain("no domain to check");
  });

  describe("more situations", () => {
    const addDomain = (domain = "bible.grace.org") =>
      callTool("setCustomBrandingDomain", { brandingId: "c_a", domain });

    it("finds a branding by its exact name", async () => {
      await addDomain();
      const result = await callTool("getCustomBrandingDomain", {
        brandingId: "Branding c_a",
      });
      expect(result.brandingId).toBe("c_a");
      expect(result.domain.domainName).toBe("bible.grace.org");
    });

    it("says a branding the user can't see doesn't exist", async () => {
      const result = await callTool("getCustomBrandingDomain", {
        brandingId: "c_nobody",
      });
      expect(result.error).toContain("no Custom Branding");
    });

    it("asks the user to reconnect when their sign-in has ended", async () => {
      await addDomain();
      records.sessions.clear();

      const result = await callTool("checkCustomBrandingDomain", {
        brandingId: "c_a",
      });

      expect(result.error).toContain("Reconnect");
    });

    it.each([
      ["  BIBLE.Grace.org  ", "bible.grace.org"],
      ["bible.grace.org.", "bible.grace.org"],
      ["http://bible.grace.org/", "bible.grace.org"],
    ])("accepts %j as %j", async (input, expected) => {
      const result = await addDomain(input);
      expect(result.domain.domainName).toBe(expected);
    });

    it.each(["bible.grace.org:8443", "bible.grace.org/read", "*.grace.org"])(
      "refuses %j without asking CasualOS",
      async (input) => {
        const result = await addDomain(input);
        expect(result.error).toContain("isn't a domain name");
        expect(
          records.calls.some((c) => c.procedure === "addCustomDomain")
        ).toBe(false);
      }
    );

    it("says to add the domain again when its TXT record was lost", async () => {
      await addDomain();
      records.records.get("studio_a")!.delete("customDomainSetup_c_a");

      const result = await callTool("getCustomBrandingDomain", {
        brandingId: "c_a",
      });

      expect(result.dnsRecords.map((r: any) => r.type)).toEqual(["CNAME"]);
      expect(result.nextStep).toContain("was lost");
    });

    it("brings a domain with failing checks back once the TXT record is in place again", async () => {
      const added = await addDomain();
      publishTxt(added);
      await callTool("checkCustomBrandingDomain", { brandingId: "c_a" });
      [...records.customDomains.values()][0]!.consecutiveFailedChecks = 2;

      const checked = await callTool("checkCustomBrandingDomain", {
        brandingId: "c_a",
      });

      expect(checked.result).toBe("verified");
      expect(checked.domain).toMatchObject({
        status: "live",
        consecutiveFailedChecks: 0,
      });
    });

    it("takes a live domain off the branding once CasualOS stops vouching for it", async () => {
      const added = await addDomain();
      publishTxt(added);
      await callTool("checkCustomBrandingDomain", { brandingId: "c_a" });
      expect(savedBranding().customDomain).toBe("bible.grace.org");
      // CasualOS gave up on it after its daily checks kept failing.
      [...records.customDomains.values()][0]!.verified = false;
      records.dnsTxt.clear();

      const checked = await callTool("checkCustomBrandingDomain", {
        brandingId: "c_a",
      });

      expect(checked.result).toBe("records_not_found");
      expect(savedBranding().customDomain).toBeUndefined();
    });

    it("puts a domain another Manager finished in the app on the branding when checked", async () => {
      await addDomain();
      [...records.customDomains.values()][0]!.verified = true;
      records.dnsTxt.add(
        `_casualos-verification.bible.grace.org casualos-verification=${[...records.customDomains.values()][0]!.verificationKey}`
      );

      const checked = await callTool("checkCustomBrandingDomain", {
        brandingId: "c_a",
      });

      expect(checked.result).toBe("verified");
      expect(savedBranding().customDomain).toBe("bible.grace.org");
    });

    it("only looks when asked for the domain's state, writing nothing", async () => {
      const added = await addDomain();
      publishTxt(added);
      // Verified behind the branding's back, so the branding is out of step.
      [...records.customDomains.values()][0]!.verified = true;
      const before = records.calls.length;

      const result = await callTool("getCustomBrandingDomain", {
        brandingId: "c_a",
      });

      expect(result.domain.status).toBe("live");
      const writes = records.calls
        .slice(before)
        .map((c) => c.procedure)
        .filter(
          (p) =>
            ![
              "listData",
              "listStudios",
              "getData",
              "listCustomDomains",
            ].includes(p)
        );
      expect(writes).toEqual([]);
      expect(savedBranding().customDomain).toBeUndefined();
    });

    it("removing when there's no domain changes nothing", async () => {
      const result = await callTool("setCustomBrandingDomain", {
        brandingId: "c_a",
        domain: null,
      });
      expect(result.changed).toBe(false);
      expect(
        records.calls.some((c) => c.procedure === "deleteCustomDomain")
      ).toBe(false);
    });

    it("keeps the new domain's records after a replace, not the old one's", async () => {
      await addDomain("bible.grace.org");
      const replaced = await callTool("setCustomBrandingDomain", {
        brandingId: "c_a",
        domain: "read.grace.org",
        replace: true,
      });

      const later = await callTool("getCustomBrandingDomain", {
        brandingId: "c_a",
      });

      expect(later.dnsRecords).toEqual(replaced.dnsRecords);
      expect(later.dnsRecords[0].name).toBe(
        "_casualos-verification.read.grace.org"
      );
    });

    it("tells Cloudflare users to leave the CNAME unproxied, and gives no CNAME without a target", async () => {
      const added = await addDomain();
      expect(added.notes.join(" ")).toContain("DNS only");

      await connect("");
      const withoutTarget = await callTool("getCustomBrandingDomain", {
        brandingId: "c_a",
      });
      expect(withoutTarget.dnsRecords.map((r: any) => r.type)).toEqual(["TXT"]);
      expect(withoutTarget.notes).toBeUndefined();
    });

    it("lists the tools only when signed in, marked as reading or removing", async () => {
      const { tools } = await client.listTools();
      const byName = new Map(tools.map((tool) => [tool.name, tool]));
      expect(byName.get("getCustomBrandingDomain")?.annotations).toMatchObject({
        readOnlyHint: true,
      });
      expect(byName.get("setCustomBrandingDomain")?.annotations).toMatchObject({
        destructiveHint: true,
      });
      expect(byName.has("checkCustomBrandingDomain")).toBe(true);

      await client.close();
      const server = createBibleMcpServer({
        recordsEndpoint: records.endpoint,
        fetch: records.fetch,
        customDomainTarget: TARGET,
      });
      const [clientTransport, serverTransport] =
        InMemoryTransport.createLinkedPair();
      await server.connect(serverTransport);
      client = new Client({ name: "test", version: "1.0.0" });
      await client.connect(clientTransport);
      const signedOut = (await client.listTools()).tools.map((t) => t.name);
      expect(signedOut).not.toContain("getCustomBrandingDomain");
    });
  });
});
