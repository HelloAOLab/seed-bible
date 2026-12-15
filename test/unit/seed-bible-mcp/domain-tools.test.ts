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
    { userId: USER, sessionKey: records.createSession(USER) }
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
});
