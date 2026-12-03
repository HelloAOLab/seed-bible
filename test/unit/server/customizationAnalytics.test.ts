// @vitest-environment node
//
// Runs a real HTTP server, so it needs Node's environment rather than jsdom.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatV1SessionKey } from "@casual-simulation/aux-common/records/AuthUtils";
import {
  createCustomizationAnalyticsService,
  customizationAnalyticsConfigFromEnv,
  handleCustomizationAnalytics,
  type CustomizationAnalyticsConfig,
  type CustomizationAnalyticsService,
} from "../../../server/customizationAnalytics";

const CONFIG: CustomizationAnalyticsConfig = {
  posthogHost: "https://posthog.test",
  posthogProjectId: "123",
  posthogApiKey: "phx_secret",
  recordsEndpoint: "https://records.test",
  recordsOrigin: "https://seedbible.test",
};

const OWNER = "user-1";
const STUDIO = "studio-1";
const ID = "customization_abc";
const KEY_EXPIRY = Date.now() + 60 * 60_000;

function sessionKeyFor(userId: string): string {
  return formatV1SessionKey(userId, "session", "secret", KEY_EXPIRY);
}

interface FakeWorld {
  /** Session keys CasualOS accepts, by the user they belong to. */
  validKeys: Map<string, string>;
  studios: Record<string, string[]>;
  /** Public records, by `recordName/address`. */
  data: Record<string, unknown>;
  /** The row PostHog's endpoint returns, or a status to fail with. */
  posthog: unknown[] | number;
  /** The endpoint's columns, as `customization_analytics` defines them. */
  posthogColumns: string[];
  posthogRequests: {
    locators: string[];
    days: number;
    version: number;
    auth: string;
  }[];
}

function fakeWorld(overrides: Partial<FakeWorld> = {}): FakeWorld {
  return {
    validKeys: new Map([[sessionKeyFor(OWNER), OWNER]]),
    studios: {},
    data: {},
    posthog: [42, 7, 9, 125.4],
    posthogColumns: [
      "page_views",
      "unique_users",
      "sessions",
      "average_session_seconds",
    ],
    posthogRequests: [],
    ...overrides,
  };
}

/** Stands in for the two real services the endpoint talks to: CasualOS and PostHog. */
function fakeFetch(world: FakeWorld): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const body = JSON.parse(String(init?.body ?? "{}"));
    const json = (status: number, value: unknown) =>
      new Response(JSON.stringify(value), { status });

    if (url === `${CONFIG.recordsEndpoint}/api/v3/callProcedure`) {
      if (body.procedure === "listStudios") {
        // Like the real records server, signed-in calls must name a site it trusts.
        if (headers.Origin !== CONFIG.recordsOrigin) {
          return json(403, { success: false, errorCode: "invalid_origin" });
        }
        const key = headers.Authorization?.replace("Bearer ", "") ?? "";
        const keyUser = world.validKeys.get(key);
        if (!keyUser) {
          return json(401, { success: false, errorCode: "invalid_key" });
        }
        if (body.input.userId !== keyUser) {
          return json(403, { success: false, errorCode: "not_authorized" });
        }
        return json(200, {
          success: true,
          studios: (world.studios[keyUser] ?? []).map((studioId) => ({
            studioId,
            role: "member",
          })),
        });
      }
      if (body.procedure === "getData") {
        const data =
          world.data[`${body.input.recordName}/${body.input.address}`];
        return data === undefined
          ? json(404, { success: false, errorCode: "data_not_found" })
          : json(200, { success: true, data });
      }
    }
    if (
      url ===
      `${CONFIG.posthogHost}/api/environments/123/endpoints/customization_analytics/run`
    ) {
      const variables = body.variables ?? {};
      // Like the real endpoint, every variable must be given.
      if (
        typeof variables.customization_id !== "string" ||
        typeof variables.previous_customization_id !== "string" ||
        typeof variables.lookback_days !== "number"
      ) {
        return json(400, { detail: "Missing variables" });
      }
      world.posthogRequests.push({
        locators: [
          variables.customization_id,
          variables.previous_customization_id,
        ].filter(Boolean),
        days: variables.lookback_days,
        version: body.version,
        auth: headers.Authorization ?? "",
      });
      return typeof world.posthog === "number"
        ? json(world.posthog, { detail: "nope" })
        : json(200, {
            columns: world.posthogColumns,
            results: [world.posthog],
          });
    }
    throw new Error(`Unexpected request to ${url}`);
  }) as typeof fetch;
}

describe("customizationAnalyticsConfigFromEnv", () => {
  it("stays off until PostHog's key and project are both set", () => {
    expect(customizationAnalyticsConfigFromEnv({})).toBeNull();
    expect(
      customizationAnalyticsConfigFromEnv({ POSTHOG_PERSONAL_API_KEY: "k" })
    ).toBeNull();
    expect(
      customizationAnalyticsConfigFromEnv({
        POSTHOG_PERSONAL_API_KEY: "k",
        POSTHOG_PROJECT_ID: "1",
      })
    ).toEqual({
      posthogApiKey: "k",
      posthogProjectId: "1",
      posthogHost: "https://us.posthog.com",
      recordsEndpoint: "https://auth.seedbible.org",
      recordsOrigin: "https://seedbible.org",
    });
  });
});

describe("customization analytics service", () => {
  it("gives the owner their customization's numbers", async () => {
    const world = fakeWorld();
    const service = createCustomizationAnalyticsService(CONFIG, {
      fetch: fakeFetch(world),
    });

    const result = await service.get({
      sessionKey: sessionKeyFor(OWNER),
      recordName: OWNER,
      id: ID,
      days: 30,
    });

    expect(result).toEqual({
      success: true,
      analytics: {
        days: 30,
        pageViews: 42,
        uniqueUsers: 7,
        sessions: 9,
        averageSessionSeconds: 125,
      },
    });
    expect(world.posthogRequests).toEqual([
      {
        locators: [`${OWNER}.${ID}`],
        days: 30,
        version: 1,
        auth: "Bearer phx_secret",
      },
    ]);
  });

  it("lets a studio member see the studio's customization", async () => {
    const memberKey = sessionKeyFor("user-2");
    const world = fakeWorld({
      validKeys: new Map([[memberKey, "user-2"]]),
      studios: { "user-2": [STUDIO] },
    });
    const service = createCustomizationAnalyticsService(CONFIG, {
      fetch: fakeFetch(world),
    });

    const result = await service.get({
      sessionKey: memberKey,
      recordName: STUDIO,
      id: ID,
      days: 7,
    });

    expect(result.success).toBe(true);
  });

  it("refuses someone else's customization without asking PostHog", async () => {
    const world = fakeWorld();
    const service = createCustomizationAnalyticsService(CONFIG, {
      fetch: fakeFetch(world),
    });

    const result = await service.get({
      sessionKey: sessionKeyFor(OWNER),
      recordName: "someone-else",
      id: ID,
      days: 30,
    });

    expect(result).toEqual({ success: false, errorCode: "not_authorized" });
    expect(world.posthogRequests).toEqual([]);
  });

  it("refuses a missing, malformed or rejected session key", async () => {
    const world = fakeWorld();
    const service = createCustomizationAnalyticsService(CONFIG, {
      fetch: fakeFetch(world),
    });
    const ask = (sessionKey: string | null) =>
      service.get({ sessionKey, recordName: OWNER, id: ID, days: 30 });

    expect(await ask(null)).toEqual({
      success: false,
      errorCode: "not_logged_in",
    });
    expect(await ask("not-a-key")).toEqual({
      success: false,
      errorCode: "not_logged_in",
    });
    // Well-formed and naming the owner, but CasualOS never issued it.
    expect(
      await ask(formatV1SessionKey(OWNER, "forged", "guess", Date.now()))
    ).toEqual({ success: false, errorCode: "not_logged_in" });
    expect(world.posthogRequests).toEqual([]);
  });

  it("doesn't blame the caller's sign-in when CasualOS refuses the server", async () => {
    const world = fakeWorld();
    const service = createCustomizationAnalyticsService(
      { ...CONFIG, recordsOrigin: "https://untrusted.test" },
      { fetch: fakeFetch(world) }
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    expect(
      await service.get({
        sessionKey: sessionKeyFor(OWNER),
        recordName: OWNER,
        id: ID,
        days: 30,
      })
    ).toEqual({ success: false, errorCode: "upstream_error" });
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("invalid_origin")
    );
    expect(world.posthogRequests).toEqual([]);
    warn.mockRestore();
  });

  it("counts visits from before a move into a studio, when the old address really points here", async () => {
    const world = fakeWorld({
      studios: { [OWNER]: [STUDIO] },
      data: {
        [`${OWNER}/${ID}`]: { movedTo: { recordName: STUDIO, id: ID } },
      },
    });
    const service = createCustomizationAnalyticsService(CONFIG, {
      fetch: fakeFetch(world),
    });

    await service.get({
      sessionKey: sessionKeyFor(OWNER),
      recordName: STUDIO,
      id: ID,
      movedFromRecordName: OWNER,
      days: 30,
    });

    expect(world.posthogRequests[0]?.locators).toEqual([
      `${STUDIO}.${ID}`,
      `${OWNER}.${ID}`,
    ]);
  });

  it("ignores a claimed old address that holds no note pointing here", async () => {
    const world = fakeWorld({
      studios: { [OWNER]: [STUDIO] },
      data: { [`victim/${ID}`]: { name: "Their own customization" } },
    });
    const service = createCustomizationAnalyticsService(CONFIG, {
      fetch: fakeFetch(world),
    });

    await service.get({
      sessionKey: sessionKeyFor(OWNER),
      recordName: STUDIO,
      id: ID,
      movedFromRecordName: "victim",
      days: 30,
    });

    expect(world.posthogRequests[0]?.locators).toEqual([`${STUDIO}.${ID}`]);
  });

  it("reports no average when nobody visited", async () => {
    const world = fakeWorld({ posthog: [0, 0, 0, null] });
    const service = createCustomizationAnalyticsService(CONFIG, {
      fetch: fakeFetch(world),
    });

    const result = await service.get({
      sessionKey: sessionKeyFor(OWNER),
      recordName: OWNER,
      id: ID,
      days: 90,
    });

    expect(result).toEqual({
      success: true,
      analytics: {
        days: 90,
        pageViews: 0,
        uniqueUsers: 0,
        sessions: 0,
        averageSessionSeconds: 0,
      },
    });
  });

  it("reuses recent numbers but still checks permission each time", async () => {
    let time = 0;
    const world = fakeWorld();
    const service = createCustomizationAnalyticsService(CONFIG, {
      fetch: fakeFetch(world),
      now: () => time,
    });
    const request = {
      sessionKey: sessionKeyFor(OWNER),
      recordName: OWNER,
      id: ID,
      days: 30 as const,
    };

    await service.get(request);
    await service.get(request);
    expect(world.posthogRequests).toHaveLength(1);

    expect(
      await service.get({ ...request, sessionKey: sessionKeyFor("intruder") })
    ).toEqual({ success: false, errorCode: "not_logged_in" });

    time += 10 * 60_000;
    await service.get(request);
    expect(world.posthogRequests).toHaveLength(2);
  });

  it("reports a PostHog failure, and doesn't cache it", async () => {
    const world = fakeWorld({ posthog: 500 });
    const service = createCustomizationAnalyticsService(CONFIG, {
      fetch: fakeFetch(world),
    });
    const request = {
      sessionKey: sessionKeyFor(OWNER),
      recordName: OWNER,
      id: ID,
      days: 30 as const,
    };

    expect(await service.get(request)).toEqual({
      success: false,
      errorCode: "upstream_error",
    });
    world.posthog = [1, 1, 1, 10];
    expect((await service.get(request)).success).toBe(true);
  });

  it("refuses to guess when the endpoint's columns have changed", async () => {
    const world = fakeWorld({
      posthogColumns: ["views", "users", "visits", "avg_seconds"],
    });
    const service = createCustomizationAnalyticsService(CONFIG, {
      fetch: fakeFetch(world),
    });

    expect(
      await service.get({
        sessionKey: sessionKeyFor(OWNER),
        recordName: OWNER,
        id: ID,
        days: 30,
      })
    ).toEqual({ success: false, errorCode: "upstream_error" });
  });

  it("answers not_configured without PostHog settings", async () => {
    const service = createCustomizationAnalyticsService(null);
    expect(
      await service.get({
        sessionKey: sessionKeyFor(OWNER),
        recordName: OWNER,
        id: ID,
        days: 30,
      })
    ).toEqual({ success: false, errorCode: "not_configured" });
  });
});

describe("customization analytics endpoint", () => {
  let server: Server | null = null;

  afterEach(async () => {
    await new Promise<void>((resolve) =>
      server ? server.close(() => resolve()) : resolve()
    );
    server = null;
  });

  async function serve(service: CustomizationAnalyticsService) {
    server = createServer((req, res) => {
      void handleCustomizationAnalytics(req, res, service);
    });
    await new Promise<void>((resolve) => server!.listen(0, resolve));
    const { port } = server.address() as AddressInfo;
    return `http://127.0.0.1:${port}/api/customization-analytics`;
  }

  it("passes the bearer key and body through, and maps errors to statuses", async () => {
    const world = fakeWorld();
    const url = await serve(
      createCustomizationAnalyticsService(CONFIG, { fetch: fakeFetch(world) })
    );
    const post = (body: unknown, key?: string) =>
      fetch(url, {
        method: "POST",
        headers: key ? { Authorization: `Bearer ${key}` } : {},
        body: JSON.stringify(body),
      });

    const ok = await post(
      { recordName: OWNER, id: ID, days: 7 },
      sessionKeyFor(OWNER)
    );
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("no-store");
    expect((await ok.json()).analytics.pageViews).toBe(42);

    expect((await post({ recordName: OWNER, id: ID })).status).toBe(401);
    expect(
      (await post({ recordName: "x", id: ID }, sessionKeyFor(OWNER))).status
    ).toBe(403);
    // A range the page never offers, and a locator part PostHog would never see.
    expect(
      (
        await post(
          { recordName: OWNER, id: ID, days: 365 },
          sessionKeyFor(OWNER)
        )
      ).status
    ).toBe(400);
    expect(
      (
        await post(
          { recordName: "a') OR 1=1 --", id: ID },
          sessionKeyFor(OWNER)
        )
      ).status
    ).toBe(400);
    expect((await fetch(url)).status).toBe(405);
  });

  it("lets the native apps call it cross-origin, and nobody else", async () => {
    const url = await serve(createCustomizationAnalyticsService(null));

    const preflight = await fetch(url, {
      method: "OPTIONS",
      headers: { Origin: "capacitor://localhost" },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe(
      "capacitor://localhost"
    );
    expect(preflight.headers.get("access-control-allow-headers")).toContain(
      "authorization"
    );

    const other = await fetch(url, {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example" },
    });
    expect(other.headers.get("access-control-allow-origin")).toBeNull();
  });
});
