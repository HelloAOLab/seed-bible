// @vitest-environment node
import type { ServerResponse } from "node:http";
import { describe, expect, it } from "vitest";
import {
  CustomDomains,
  customDomainsConfigFromEnv,
  handleTlsAllowed,
  normalizeHostname,
  siteNotSetUpPage,
  type CustomDomainsConfig,
} from "../../../server/customDomains";

const RECORDS = "https://records.test";
const PUBLIC = "https://seedbible.test";
const STUDIO = "studio-1";
const OTHER_STUDIO = "studio-2";
const OWN_ID = "customization_own";
const OTHER_ID = "customization_other";
const OWN = `${STUDIO}.${OWN_ID}`;
const OTHER = `${OTHER_STUDIO}.${OTHER_ID}`;

const CONFIG: CustomDomainsConfig = {
  primaryHosts: new Set(["seedbible.test", "www.seedbible.test"]),
  recordsEndpoint: RECORDS,
  publicOrigin: PUBLIC,
  cacheTtlMs: 60_000,
  overrides: new Map(),
  routingTarget: "domains.seedbible.test",
};

interface FakeCasualOS {
  /** Verified domains, as `GET /api/v2/domains` would describe them. */
  domains: Record<string, { studioId: string; appConfig: unknown }>;
  /** Data records by `recordName.address`. */
  records: Record<string, unknown>;
  /** When set, every request fails with this status. */
  failWith?: number;
}

/**
 * Stands in for the CasualOS records server: the boundary this module talks
 * to. Every request it gets is recorded.
 */
function fakeCasualOS(state: FakeCasualOS) {
  const requests: string[] = [];
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : input);
    requests.push(`${url.pathname}?${url.searchParams}`);
    const json = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      });
    if (state.failWith) return json(state.failWith, { success: false });

    if (url.pathname === "/api/v2/domains") {
      const hostname = url.searchParams.get("hostname") ?? "";
      const domain = state.domains[hostname];
      return domain
        ? json(200, {
            success: true,
            domainName: hostname,
            studioId: domain.studioId,
            comId: "church",
            displayName: "Church",
            logoUrl: null,
            appConfig: domain.appConfig,
          })
        : json(404, { success: false, errorCode: "not_found" });
    }
    if (url.pathname === "/api/v2/records/data") {
      const key = `${url.searchParams.get("recordName")}.${url.searchParams.get("address")}`;
      const data = state.records[key];
      return data
        ? json(200, { success: true, data })
        : json(404, { success: false, errorCode: "data_not_found" });
    }
    return json(404, { success: false });
  }) as typeof fetch;
  return { fetchImpl, requests };
}

function customization(
  id: string,
  extra: Record<string, unknown> = {}
): Record<string, unknown> {
  return { id, name: "Grace Church", ...extra };
}

/** A church domain set up the way the branding panel leaves it. */
function setup(state: Partial<FakeCasualOS> = {}, config = CONFIG) {
  let now = 0;
  const casualos: FakeCasualOS = {
    domains: {
      "bible.grace.test": {
        studioId: STUDIO,
        appConfig: { customization: OWN },
      },
      ...state.domains,
    },
    records: {
      [OWN]: customization(OWN_ID, { customDomain: "bible.grace.test" }),
      ...state.records,
    },
    failWith: state.failWith,
  };
  const { fetchImpl, requests } = fakeCasualOS(casualos);
  const domains = new CustomDomains(config, fetchImpl, () => now);
  return {
    domains,
    casualos,
    requests,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

async function ownDomain(domains: CustomDomains) {
  const site = await domains.resolveSite("bible.grace.test");
  if (site.kind !== "branded")
    throw new Error(`expected branded, got ${site.kind}`);
  return site.domain;
}

describe("customDomainsConfigFromEnv", () => {
  it("is off until PRIMARY_HOSTS is set", () => {
    expect(
      customDomainsConfigFromEnv({}, { allowOverrides: false })
    ).toBeNull();
    expect(
      customDomainsConfigFromEnv(
        { PRIMARY_HOSTS: " , " },
        { allowOverrides: false }
      )
    ).toBeNull();
  });

  it("normalizes the primary hosts and applies defaults", () => {
    const config = customDomainsConfigFromEnv(
      { PRIMARY_HOSTS: "SeedBible.org, www.seedbible.org:443, localhost" },
      { allowOverrides: false }
    );
    expect([...config!.primaryHosts]).toEqual([
      "seedbible.org",
      "www.seedbible.org",
      "localhost",
    ]);
    expect(config!.recordsEndpoint).toBe("https://auth.seedbible.org");
    expect(config!.publicOrigin).toBe("https://seedbible.org");
    expect(config!.routingTarget).toBeNull();
  });

  it("reads where branding domains should point", () => {
    const config = customDomainsConfigFromEnv(
      {
        PRIMARY_HOSTS: "seedbible.org",
        CUSTOM_DOMAIN_TARGET: " Domains.SeedBible.org. ",
      },
      { allowOverrides: false }
    );
    expect(config!.routingTarget).toBe("domains.seedbible.org");
  });

  it("reads CUSTOM_DOMAIN_OVERRIDES only when allowed", () => {
    const env = {
      PRIMARY_HOSTS: "localhost",
      CUSTOM_DOMAIN_OVERRIDES: `bible.localhost=${OWN}, broken`,
    };
    expect(
      customDomainsConfigFromEnv(env, { allowOverrides: false })!.overrides.size
    ).toBe(0);
    const overrides = customDomainsConfigFromEnv(env, {
      allowOverrides: true,
    })!.overrides;
    expect([...overrides.keys()]).toEqual(["bible.localhost"]);
    expect(overrides.get("bible.localhost")!.customization).toEqual({
      recordName: STUDIO,
      id: OWN_ID,
    });
  });
});

describe("normalizeHostname", () => {
  it.each([
    ["Bible.Grace.Test", "bible.grace.test"],
    ["bible.grace.test:8443", "bible.grace.test"],
    ["bible.grace.test.", "bible.grace.test"],
    ["localhost", "localhost"],
  ])("normalizes %s", (input, expected) => {
    expect(normalizeHostname(input)).toBe(expected);
  });

  it.each([
    "",
    "[::1]:3000",
    "bible.grace.test/path",
    "bible.grace.test:abc",
    "-bad.test",
    "*.grace.test",
    `${"a".repeat(64)}.test`,
  ])("refuses %j", (input) => {
    expect(normalizeHostname(input)).toBeNull();
  });
});

describe("CustomDomains.resolveSite", () => {
  it("treats Seed Bible's own hosts as primary without asking CasualOS", async () => {
    const { domains, requests } = setup();
    await expect(
      domains.resolveSite("www.seedbible.test:443")
    ).resolves.toEqual({ kind: "primary" });
    expect(requests).toEqual([]);
  });

  it("resolves a verified domain to the branding its appConfig names", async () => {
    const { domains } = setup();
    await expect(domains.resolveSite("Bible.Grace.Test")).resolves.toEqual({
      kind: "branded",
      domain: {
        hostname: "bible.grace.test",
        studioId: STUDIO,
        customization: { recordName: STUDIO, id: OWN_ID },
      },
    });
  });

  it("answers repeat requests from its cache", async () => {
    const { domains, requests } = setup();
    await domains.resolveSite("bible.grace.test");
    await domains.resolveSite("bible.grace.test");
    expect(requests).toHaveLength(1);
  });

  it("remembers made-up host names without pushing real domains out of its cache", async () => {
    const { domains, requests } = setup();
    await domains.resolveSite("bible.grace.test");

    // Anyone can send any Host header.
    for (let i = 0; i < 1500; i++) {
      await domains.resolveSite(`random-${i}.example.test`);
    }
    await domains.resolveSite("random-1499.example.test");
    expect(requests).toHaveLength(1 + 1500);

    expect((await domains.resolveSite("bible.grace.test")).kind).toBe(
      "branded"
    );
    expect(requests).toHaveLength(1 + 1500);
  });

  it("treats a domain CasualOS doesn't know (or hasn't verified) as unknown", async () => {
    const { domains } = setup();
    await expect(domains.resolveSite("pending.grace.test")).resolves.toEqual({
      kind: "unknown",
      hostname: "pending.grace.test",
    });
  });

  it("treats a verified domain with no Seed Bible branding in its appConfig as unknown", async () => {
    const { domains } = setup({
      domains: {
        "app.other.test": { studioId: STUDIO, appConfig: { theme: "dark" } },
        "nothing.other.test": { studioId: STUDIO, appConfig: null },
      },
    });
    expect((await domains.resolveSite("app.other.test")).kind).toBe("unknown");
    expect((await domains.resolveSite("nothing.other.test")).kind).toBe(
      "unknown"
    );
  });

  it("refuses a domain whose appConfig names another studio's branding", async () => {
    const { domains } = setup({
      domains: {
        "fake.evil.test": {
          studioId: "evil-studio",
          appConfig: { customization: OWN },
        },
      },
    });
    expect((await domains.resolveSite("fake.evil.test")).kind).toBe("unknown");
  });

  it("refuses host headers that aren't plain host names without asking CasualOS", async () => {
    const { domains, requests } = setup();
    await expect(domains.resolveSite("[::1]:3002")).resolves.toEqual({
      kind: "unknown",
      hostname: null,
    });
    await expect(domains.resolveSite(undefined)).resolves.toEqual({
      kind: "unknown",
      hostname: null,
    });
    expect(requests).toEqual([]);
  });

  it("reports CasualOS being down as unavailable when nothing is cached", async () => {
    const { domains } = setup({ failWith: 500 });
    await expect(domains.resolveSite("bible.grace.test")).resolves.toEqual({
      kind: "unavailable",
      hostname: "bible.grace.test",
    });
  });

  it("keeps serving a known domain while CasualOS is down", async () => {
    const { domains, casualos, advance } = setup();
    await ownDomain(domains);
    casualos.failWith = 500;
    advance(CONFIG.cacheTtlMs + 1);
    expect((await domains.resolveSite("bible.grace.test")).kind).toBe(
      "branded"
    );
  });

  it("stops serving a domain once CasualOS no longer has it verified", async () => {
    const { domains, casualos, advance } = setup();
    await ownDomain(domains);
    delete casualos.domains["bible.grace.test"];
    advance(CONFIG.cacheTtlMs + 1);
    // The expired entry is served once while it refreshes in the background.
    await domains.resolveSite("bible.grace.test");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect((await domains.resolveSite("bible.grace.test")).kind).toBe(
      "unknown"
    );
  });

  it("maps an override host straight to its branding", async () => {
    const config = customDomainsConfigFromEnv(
      {
        PRIMARY_HOSTS: "localhost",
        RECORDS_ENDPOINT: RECORDS,
        CUSTOM_DOMAIN_OVERRIDES: `bible.localhost=${OWN}`,
      },
      { allowOverrides: true }
    )!;
    const { domains, requests } = setup({}, config);
    expect((await domains.resolveSite("bible.localhost:3002")).kind).toBe(
      "branded"
    );
    expect(requests).toEqual([]);
  });
});

describe("CustomDomains: domains changing over time", () => {
  it("starts serving a domain verified after it was first asked about, within one cache period", async () => {
    const { domains, casualos, advance } = setup();
    expect((await domains.resolveSite("new.grace.test")).kind).toBe("unknown");
    casualos.domains["new.grace.test"] = {
      studioId: STUDIO,
      appConfig: { customization: OWN },
    };

    // Still the cached answer until the period is up.
    advance(CONFIG.cacheTtlMs - 1);
    expect((await domains.resolveSite("new.grace.test")).kind).toBe("unknown");

    advance(2);
    await domains.resolveSite("new.grace.test");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect((await domains.resolveSite("new.grace.test")).kind).toBe("branded");
  });

  it("follows a domain moved to another of its studio's brandings", async () => {
    const { domains, casualos, advance } = setup();
    expect((await ownDomain(domains)).customization.id).toBe(OWN_ID);
    casualos.domains["bible.grace.test"]!.appConfig = {
      customization: `${STUDIO}.customization_second`,
    };

    advance(CONFIG.cacheTtlMs + 1);
    await domains.resolveSite("bible.grace.test");
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect((await ownDomain(domains)).customization.id).toBe(
      "customization_second"
    );
  });

  it("asks CasualOS once when several visitors arrive at the same time", async () => {
    const { domains, requests } = setup();

    const sites = await Promise.all(
      Array.from({ length: 5 }, () => domains.resolveSite("bible.grace.test"))
    );

    expect(sites.every((site) => site.kind === "branded")).toBe(true);
    expect(requests).toHaveLength(1);
  });

  it.each([
    ["a number", { customization: 42 }],
    ["a name with no record", { customization: "customization_own" }],
    ["an empty name", { customization: "" }],
    ["a list", ["customization", OWN]],
  ])(
    "treats an appConfig naming %s as no branding",
    async (_case, appConfig) => {
      const { domains } = setup({
        domains: { "odd.grace.test": { studioId: STUDIO, appConfig } },
      });
      expect((await domains.resolveSite("odd.grace.test")).kind).toBe(
        "unknown"
      );
    }
  );
});

describe("customDomainsConfigFromEnv: cache period", () => {
  it.each([
    ["30000", 30_000],
    ["", 60_000],
    ["soon", 60_000],
    ["-5", 60_000],
    ["0", 60_000],
  ])("reads CUSTOM_DOMAIN_CACHE_TTL_MS=%j as %d", (value, expected) => {
    const config = customDomainsConfigFromEnv(
      { PRIMARY_HOSTS: "seedbible.org", CUSTOM_DOMAIN_CACHE_TTL_MS: value },
      { allowOverrides: false }
    );
    expect(config!.cacheTtlMs).toBe(expected);
  });
});

describe("CustomDomains.isTlsAllowed", () => {
  it("allows Seed Bible's own hosts and verified branding domains only", async () => {
    const { domains } = setup();
    await expect(domains.isTlsAllowed("seedbible.test")).resolves.toBe(true);
    await expect(domains.isTlsAllowed("bible.grace.test")).resolves.toBe(true);
    await expect(domains.isTlsAllowed("random.test")).resolves.toBe(false);
    await expect(domains.isTlsAllowed("not a host")).resolves.toBe(false);
  });
});

describe("handleTlsAllowed", () => {
  function makeRes() {
    const sent: { status?: number; body?: unknown } = {};
    const res = {
      writeHead: (status: number) => {
        sent.status = status;
        return res;
      },
      end: (body?: unknown) => {
        sent.body = body;
        return res;
      },
    };
    return { res: res as unknown as ServerResponse, sent };
  }
  const ask = (domain: string) =>
    new URL(`http://internal/api/tls-allowed?domain=${domain}`);

  it("answers 200 for an allowed domain and 404 otherwise", async () => {
    const { domains } = setup();
    const allowed = makeRes();
    await handleTlsAllowed(allowed.res, ask("bible.grace.test"), domains);
    expect(allowed.sent.status).toBe(200);

    const refused = makeRes();
    await handleTlsAllowed(refused.res, ask("random.test"), domains);
    expect(refused.sent.status).toBe(404);
  });

  it("refuses every domain while custom domains are off", async () => {
    const { res, sent } = makeRes();
    await handleTlsAllowed(res, ask("seedbible.test"), null);
    expect(sent.status).toBe(404);
  });

  it("answers 503 when CasualOS can't be asked, so the proxy tries again later", async () => {
    const { domains } = setup({ failWith: 502 });
    const { res, sent } = makeRes();
    await handleTlsAllowed(res, ask("bible.grace.test"), domains);
    expect(sent.status).toBe(503);
  });
});

describe("CustomDomains.customizationRedirect", () => {
  const page = (query: string) =>
    new URL(`https://bible.grace.test/en/AAB/john/3?${query}`);

  it("leaves a page with no customization link alone", async () => {
    const { domains } = setup();
    await expect(
      domains.customizationRedirect(await ownDomain(domains), page("lang=en"))
    ).resolves.toBeNull();
  });

  it("drops a link to the domain's own branding, keeping the rest of the address", async () => {
    const { domains } = setup();
    await expect(
      domains.customizationRedirect(
        await ownDomain(domains),
        page(`customization=${OWN}&sessionId=abc`)
      )
    ).resolves.toBe("/en/AAB/john/3?sessionId=abc");
  });

  it("drops a link from before the domain's branding moved into its studio", async () => {
    const { domains } = setup({
      records: {
        "user-1.customization_old": {
          movedTo: { recordName: STUDIO, id: OWN_ID },
        },
      },
    });
    await expect(
      domains.customizationRedirect(
        await ownDomain(domains),
        page("customization=user-1.customization_old")
      )
    ).resolves.toBe("/en/AAB/john/3");
  });

  it("sends a link to another branding with a verified domain to that domain", async () => {
    const { domains } = setup({
      domains: {
        "bible.hope.test": {
          studioId: OTHER_STUDIO,
          appConfig: { customization: OTHER },
        },
      },
      records: {
        [OTHER]: customization(OTHER_ID, { customDomain: "Bible.Hope.Test" }),
      },
    });
    await expect(
      domains.customizationRedirect(
        await ownDomain(domains),
        page(`customization=${OTHER}&sessionId=abc`)
      )
    ).resolves.toBe("https://bible.hope.test/en/AAB/john/3?sessionId=abc");
  });

  it("sends a link to another branding without a domain to the public site", async () => {
    const { domains } = setup({
      records: { [OTHER]: customization(OTHER_ID) },
    });
    await expect(
      domains.customizationRedirect(
        await ownDomain(domains),
        page(`customization=${OTHER}&sessionId=abc`)
      )
    ).resolves.toBe(
      `${PUBLIC}/en/AAB/john/3?customization=${OTHER}&sessionId=abc`
    );
  });

  it.each([
    ["isn't verified", {}],
    [
      "belongs to a different studio",
      {
        "bible.hope.test": {
          studioId: "evil-studio",
          appConfig: { customization: `evil-studio.${OTHER_ID}` },
        },
      },
    ],
    [
      "shows a different branding",
      {
        "bible.hope.test": {
          studioId: OTHER_STUDIO,
          appConfig: { customization: `${OTHER_STUDIO}.customization_else` },
        },
      },
    ],
  ])(
    "doesn't trust a domain saved on the branding that %s",
    async (_case, extraDomains) => {
      const { domains } = setup({
        domains: extraDomains,
        records: {
          [OTHER]: customization(OTHER_ID, { customDomain: "bible.hope.test" }),
        },
      });
      await expect(
        domains.customizationRedirect(
          await ownDomain(domains),
          page(`customization=${OTHER}`)
        )
      ).resolves.toBe(`${PUBLIC}/en/AAB/john/3?customization=${OTHER}`);
    }
  );

  it("sends links it can't read to the public site", async () => {
    const { domains, casualos } = setup();
    const domain = await ownDomain(domains);
    await expect(
      domains.customizationRedirect(domain, page("customization=nope"))
    ).resolves.toBe(`${PUBLIC}/en/AAB/john/3?customization=nope`);
    await expect(
      domains.customizationRedirect(domain, page(`customization=${OTHER}`))
    ).resolves.toBe(`${PUBLIC}/en/AAB/john/3?customization=${OTHER}`);

    casualos.failWith = 500;
    await expect(
      domains.customizationRedirect(
        domain,
        page("customization=studio-3.customization_x")
      )
    ).resolves.toBe(
      `${PUBLIC}/en/AAB/john/3?customization=studio-3.customization_x`
    );
  });
});

describe("CustomDomains.brandedManifest", () => {
  const BASE = {
    name: "Seed Bible",
    short_name: "Seed Bible",
    start_url: "/",
    icons: [{ src: "https://favicon.test/pwa-192.png", sizes: "192x192" }],
  };

  const LOGO = "https://files.test/logo.png";
  const ICONS = {
    "icon-192.png": "https://files.test/i192.png",
    "icon-512.png": "https://files.test/i512.png",
    "maskable-192.png": "https://files.test/m192.png",
    "maskable-512.png": "https://files.test/m512.png",
    "apple-touch-icon.png": "https://files.test/apple.png",
  };

  async function manifestFor(extra: Record<string, unknown>) {
    const { domains } = setup({
      records: { [OWN]: customization(OWN_ID, extra) },
    });
    return domains.brandedManifest(await ownDomain(domains), BASE);
  }

  it("renames the manifest after the branding and lists the icons saved for its logo", async () => {
    await expect(
      manifestFor({
        logoUrl: LOGO,
        appIcons: { logoUrl: LOGO, files: ICONS },
      })
    ).resolves.toEqual({
      name: "Grace Church",
      short_name: "Grace Church",
      start_url: "/",
      icons: [
        {
          src: ICONS["icon-192.png"],
          type: "image/png",
          sizes: "192x192",
          purpose: "any",
        },
        {
          src: ICONS["icon-512.png"],
          type: "image/png",
          sizes: "512x512",
          purpose: "any",
        },
        {
          src: ICONS["maskable-192.png"],
          type: "image/png",
          sizes: "192x192",
          purpose: "maskable",
        },
        {
          src: ICONS["maskable-512.png"],
          type: "image/png",
          sizes: "512x512",
          purpose: "maskable",
        },
      ],
    });
  });

  it("keeps Seed Bible's icons when the branding's icons are for an earlier logo", async () => {
    const manifest = await manifestFor({
      logoUrl: "https://files.test/new-logo.png",
      appIcons: { logoUrl: LOGO, files: ICONS },
    });
    expect(manifest!.name).toBe("Grace Church");
    expect(manifest!.icons).toEqual(BASE.icons);
  });

  it("keeps Seed Bible's icons when the branding has a logo but no icons yet", async () => {
    const manifest = await manifestFor({ logoUrl: LOGO });
    expect(manifest!.icons).toEqual(BASE.icons);
  });

  it("keeps Seed Bible's icons when one of the saved icons is missing or not https", async () => {
    const { "maskable-512.png": _missing, ...incomplete } = ICONS;
    const missing = await manifestFor({
      logoUrl: LOGO,
      appIcons: { logoUrl: LOGO, files: incomplete },
    });
    const insecure = await manifestFor({
      logoUrl: LOGO,
      appIcons: {
        logoUrl: LOGO,
        files: { ...ICONS, "icon-512.png": "http://files.test/i512.png" },
      },
    });
    expect(missing!.icons).toEqual(BASE.icons);
    expect(insecure!.icons).toEqual(BASE.icons);
  });

  it("keeps Seed Bible's icons when the branding has no usable logo", async () => {
    const manifest = await manifestFor({
      logoUrl: "javascript:alert(1)",
      appIcons: { logoUrl: "javascript:alert(1)", files: ICONS },
    });
    expect(manifest!.icons).toEqual(BASE.icons);
  });

  it("gives up when the branding can't be read", async () => {
    const { domains, casualos } = setup();
    const domain = await ownDomain(domains);
    delete casualos.records[OWN];
    await expect(domains.brandedManifest(domain, BASE)).resolves.toBeNull();
  });
});

describe("siteNotSetUpPage", () => {
  it("answers 404 for a host that isn't set up and 503 while CasualOS is down", () => {
    const unknown = siteNotSetUpPage(
      { kind: "unknown", hostname: "x.test" },
      PUBLIC
    );
    expect(unknown.status).toBe(404);
    expect(unknown.html).toContain(`href="${PUBLIC}/"`);

    const unavailable = siteNotSetUpPage(
      { kind: "unavailable", hostname: "x.test" },
      PUBLIC
    );
    expect(unavailable.status).toBe(503);
    expect(unavailable.headers["retry-after"]).toBe("30");
  });
});
