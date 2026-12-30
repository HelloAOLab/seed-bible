import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatV1SessionKey } from "@casual-simulation/aux-common/records/AuthUtils";
import {
  createCustomizationAnalyticsService,
  customizationAnalyticsConfigFromEnv,
  fillDays,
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
/** Midday UTC on 3 December 2026: still the 3rd in Chicago, already the 4th in Tokyo. */
const NOW = Date.UTC(2026, 11, 3, 18);
const KEY_EXPIRY = Date.now() + 60 * 60_000;

function emptyDay(date: string) {
  return {
    date,
    pageViews: 0,
    uniqueUsers: 0,
    sessions: 0,
    averageSessionSeconds: null,
  };
}

function sessionKeyFor(userId: string): string {
  return formatV1SessionKey(userId, "session", "secret", KEY_EXPIRY);
}

interface FakeWorld {
  /** Session keys CasualOS accepts, by the user they belong to. */
  validKeys: Map<string, string>;
  studios: Record<string, string[]>;
  /** Public records, by `recordName/address`. */
  data: Record<string, unknown>;
  /**
   * The rows PostHog's endpoint returns (`[day, page_views, unique_users,
   * sessions, average_session_seconds]`, the totals row with a null day), or
   * a status to fail with.
   */
  posthog: { rows: unknown[][]; hasMore?: boolean } | number;
  /** The endpoint's columns, as `customization_analytics` defines them. */
  posthogColumns: string[];
  /** The reading endpoint's rows (`[kind, id, amount]`), or a status to fail with. */
  reading: unknown[][] | number;
  /** The content endpoint's rows, or a status to fail with. */
  content: unknown[][] | number;
  /** The customizations the content endpoint was asked about, per request. */
  contentRequests: string[][];
  /** The customizations the reading endpoint was asked about, per request. */
  readingRequests: string[][];
  posthogRequests: {
    locators: string[];
    days: number;
    timeZone: string;
    version: number;
    auth: string;
  }[];
}

function fakeWorld(overrides: Partial<FakeWorld> = {}): FakeWorld {
  return {
    validKeys: new Map([[sessionKeyFor(OWNER), OWNER]]),
    studios: {},
    data: {},
    posthog: {
      rows: [
        ["2026-12-01", 30, 5, 6, 100],
        ["2026-12-03", 12, 4, 3, 175.2],
        [null, 42, 7, 9, 125.4],
      ],
    },
    posthogColumns: [
      "day",
      "page_views",
      "unique_users",
      "sessions",
      "average_session_seconds",
    ],
    reading: [
      ["translation", "BSB", 5],
      ["book", "JHN", 5400.4],
    ],
    posthogRequests: [],
    readingRequests: [],
    content: [["item_1", "The Good Shepherd", "video", 12, 20, 5, 5400.4]],
    contentRequests: [],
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
    const endpoint = url.match(
      /^https:\/\/posthog\.test\/api\/environments\/123\/endpoints\/(\w+)\/run$/
    )?.[1];
    if (
      endpoint === "customization_analytics" ||
      endpoint === "customization_reading" ||
      endpoint === "customization_content"
    ) {
      const variables = body.variables ?? {};
      // Like the real endpoint, every variable must be given.
      if (
        typeof variables.customization_id !== "string" ||
        typeof variables.previous_customization_id !== "string" ||
        typeof variables.lookback_days !== "number" ||
        typeof variables.time_zone !== "string"
      ) {
        return json(400, { detail: "Missing variables" });
      }
      if (endpoint === "customization_content") {
        world.contentRequests.push(
          [
            variables.customization_id,
            variables.previous_customization_id,
          ].filter(Boolean)
        );
        return typeof world.content === "number"
          ? json(world.content, { detail: "nope" })
          : json(200, {
              columns: [
                "id",
                "title",
                "kind",
                "opened_by",
                "opens",
                "watched_by",
                "watched_seconds",
              ],
              results: world.content,
              hasMore: false,
            });
      }
      if (endpoint === "customization_reading") {
        world.readingRequests.push(
          [
            variables.customization_id,
            variables.previous_customization_id,
          ].filter(Boolean)
        );
        return typeof world.reading === "number"
          ? json(world.reading, { detail: "nope" })
          : json(200, {
              columns: ["kind", "id", "amount"],
              results: world.reading,
              hasMore: false,
            });
      }
      world.posthogRequests.push({
        locators: [
          variables.customization_id,
          variables.previous_customization_id,
        ].filter(Boolean),
        days: variables.lookback_days,
        timeZone: variables.time_zone,
        version: body.version,
        auth: headers.Authorization ?? "",
      });
      return typeof world.posthog === "number"
        ? json(world.posthog, { detail: "nope" })
        : json(200, {
            columns: world.posthogColumns,
            results: world.posthog.rows,
            hasMore: world.posthog.hasMore ?? false,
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
      now: () => NOW,
    });

    const result = await service.get({
      sessionKey: sessionKeyFor(OWNER),
      recordName: OWNER,
      id: ID,
      days: 30,
      timeZone: "UTC",
    });

    expect(result.success && result.analytics).toMatchObject({
      days: 30,
      timeZone: "UTC",
      pageViews: 42,
      uniqueUsers: 7,
      sessions: 9,
      averageSessionSeconds: 125,
    });
    expect(world.posthogRequests).toEqual([
      {
        locators: [`${OWNER}.${ID}`],
        days: 30,
        timeZone: "UTC",
        version: 2,
        auth: "Bearer phx_secret",
      },
    ]);
  });

  it("says which book took the most time and which translation is the favorite", async () => {
    const world = fakeWorld();
    const service = createCustomizationAnalyticsService(CONFIG, {
      fetch: fakeFetch(world),
      now: () => NOW,
    });

    const result = await service.get({
      sessionKey: sessionKeyFor(OWNER),
      recordName: OWNER,
      id: ID,
      days: 30,
      timeZone: "UTC",
    });

    expect(result.success && result.analytics.reading).toEqual({
      topBook: { bookId: "JHN", seconds: 5400 },
      favoriteTranslation: { translationId: "BSB", readers: 5 },
    });
    expect(world.readingRequests).toEqual([[`${OWNER}.${ID}`]]);
  });

  it("gives the favorite translation while no reading time is recorded yet", async () => {
    const service = createCustomizationAnalyticsService(CONFIG, {
      fetch: fakeFetch(fakeWorld({ reading: [["translation", "BSB", 5]] })),
      now: () => NOW,
    });

    const result = await service.get({
      sessionKey: sessionKeyFor(OWNER),
      recordName: OWNER,
      id: ID,
      days: 30,
      timeZone: "UTC",
    });

    expect(result.success && result.analytics.reading).toEqual({
      topBook: null,
      favoriteTranslation: { translationId: "BSB", readers: 5 },
    });
  });

  it("lists the library items visitors opened and watched", async () => {
    const world = fakeWorld();
    const service = createCustomizationAnalyticsService(CONFIG, {
      fetch: fakeFetch(world),
      now: () => NOW,
    });

    const result = await service.get({
      sessionKey: sessionKeyFor(OWNER),
      recordName: OWNER,
      id: ID,
      days: 30,
      timeZone: "UTC",
    });

    expect(result.success && result.analytics.topContent).toEqual([
      {
        itemId: "item_1",
        title: "The Good Shepherd",
        kind: "video",
        openedBy: 12,
        opens: 20,
        watchedBy: 5,
        watchedSeconds: 5400,
      },
    ]);
    expect(world.contentRequests).toEqual([[`${OWNER}.${ID}`]]);
  });

  it("still gives the visitor numbers when the content endpoint is missing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const service = createCustomizationAnalyticsService(CONFIG, {
      fetch: fakeFetch(fakeWorld({ content: 404 })),
      now: () => NOW,
    });

    const result = await service.get({
      sessionKey: sessionKeyFor(OWNER),
      recordName: OWNER,
      id: ID,
      days: 30,
      timeZone: "UTC",
    });

    expect(result.success && result.analytics).toMatchObject({
      pageViews: 42,
      topContent: null,
    });
    warn.mockRestore();
  });

  it("still gives the visitor numbers when the reading endpoint is missing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const service = createCustomizationAnalyticsService(CONFIG, {
      fetch: fakeFetch(fakeWorld({ reading: 404 })),
      now: () => NOW,
    });

    const result = await service.get({
      sessionKey: sessionKeyFor(OWNER),
      recordName: OWNER,
      id: ID,
      days: 30,
      timeZone: "UTC",
    });

    expect(result.success && result.analytics).toMatchObject({
      pageViews: 42,
      reading: null,
    });
    warn.mockRestore();
  });

  it("lets a studio member see the studio's customization", async () => {
    const memberKey = sessionKeyFor("user-2");
    const world = fakeWorld({
      validKeys: new Map([[memberKey, "user-2"]]),
      studios: { "user-2": [STUDIO] },
    });
    const service = createCustomizationAnalyticsService(CONFIG, {
      fetch: fakeFetch(world),
      now: () => NOW,
    });

    const result = await service.get({
      sessionKey: memberKey,
      recordName: STUDIO,
      id: ID,
      days: 7,
      timeZone: "UTC",
    });

    expect(result.success).toBe(true);
  });

  it("refuses someone else's customization without asking PostHog", async () => {
    const world = fakeWorld();
    const service = createCustomizationAnalyticsService(CONFIG, {
      fetch: fakeFetch(world),
      now: () => NOW,
    });

    const result = await service.get({
      sessionKey: sessionKeyFor(OWNER),
      recordName: "someone-else",
      id: ID,
      days: 30,
      timeZone: "UTC",
    });

    expect(result).toEqual({ success: false, errorCode: "not_authorized" });
    expect(world.posthogRequests).toEqual([]);
    expect(world.readingRequests).toEqual([]);
    expect(world.contentRequests).toEqual([]);
  });

  it("refuses a missing, malformed or rejected session key", async () => {
    const world = fakeWorld();
    const service = createCustomizationAnalyticsService(CONFIG, {
      fetch: fakeFetch(world),
      now: () => NOW,
    });
    const ask = (sessionKey: string | null) =>
      service.get({
        sessionKey,
        recordName: OWNER,
        id: ID,
        days: 30,
        timeZone: "UTC",
      });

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
        timeZone: "UTC",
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
      now: () => NOW,
    });

    await service.get({
      sessionKey: sessionKeyFor(OWNER),
      recordName: STUDIO,
      id: ID,
      movedFromRecordName: OWNER,
      days: 30,
      timeZone: "UTC",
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
      now: () => NOW,
    });

    await service.get({
      sessionKey: sessionKeyFor(OWNER),
      recordName: STUDIO,
      id: ID,
      movedFromRecordName: "victim",
      days: 30,
      timeZone: "UTC",
    });

    expect(world.posthogRequests[0]?.locators).toEqual([`${STUDIO}.${ID}`]);
    expect(world.readingRequests).toEqual([[`${STUDIO}.${ID}`]]);
  });

  it("reports no average when nobody visited", async () => {
    const world = fakeWorld({ posthog: { rows: [[null, 0, 0, 0, null]] } });
    const service = createCustomizationAnalyticsService(CONFIG, {
      fetch: fakeFetch(world),
      now: () => NOW,
    });

    const result = await service.get({
      sessionKey: sessionKeyFor(OWNER),
      recordName: OWNER,
      id: ID,
      days: 90,
      timeZone: "UTC",
    });

    expect(result.success && result.analytics).toMatchObject({
      days: 90,
      pageViews: 0,
      uniqueUsers: 0,
      sessions: 0,
      averageSessionSeconds: 0,
    });
    const daily = result.success ? result.analytics.daily : [];
    expect(daily).toHaveLength(90);
    expect(
      daily.every(
        (day) =>
          day.pageViews === 0 &&
          day.uniqueUsers === 0 &&
          day.averageSessionSeconds === null
      )
    ).toBe(true);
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
      timeZone: "UTC",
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
      now: () => NOW,
    });
    const request = {
      sessionKey: sessionKeyFor(OWNER),
      recordName: OWNER,
      id: ID,
      days: 30 as const,
      timeZone: "UTC",
    };

    expect(await service.get(request)).toEqual({
      success: false,
      errorCode: "upstream_error",
    });
    world.posthog = { rows: [[null, 1, 1, 1, 10]] };
    expect((await service.get(request)).success).toBe(true);
  });

  it("refuses to guess when the endpoint's columns have changed", async () => {
    const world = fakeWorld({
      posthogColumns: ["views", "users", "visits", "avg_seconds"],
    });
    const service = createCustomizationAnalyticsService(CONFIG, {
      fetch: fakeFetch(world),
      now: () => NOW,
    });

    expect(
      await service.get({
        sessionKey: sessionKeyFor(OWNER),
        recordName: OWNER,
        id: ID,
        days: 30,
        timeZone: "UTC",
      })
    ).toEqual({ success: false, errorCode: "upstream_error" });
  });

  it("gives every day of the period, today last, with quiet days as zeros", async () => {
    const world = fakeWorld();
    const service = createCustomizationAnalyticsService(CONFIG, {
      fetch: fakeFetch(world),
      now: () => NOW,
    });

    const result = await service.get({
      sessionKey: sessionKeyFor(OWNER),
      recordName: OWNER,
      id: ID,
      days: 7,
      timeZone: "America/Chicago",
    });

    expect(result.success && result.analytics.daily).toEqual([
      emptyDay("2026-11-27"),
      emptyDay("2026-11-28"),
      emptyDay("2026-11-29"),
      emptyDay("2026-11-30"),
      {
        date: "2026-12-01",
        pageViews: 30,
        uniqueUsers: 5,
        sessions: 6,
        averageSessionSeconds: 100,
      },
      emptyDay("2026-12-02"),
      {
        date: "2026-12-03",
        pageViews: 12,
        uniqueUsers: 4,
        sessions: 3,
        averageSessionSeconds: 175,
      },
    ]);
    // People who came on both days count once in the total: 7, not 5 + 4.
    expect(result.success && result.analytics.uniqueUsers).toBe(7);
    expect(world.posthogRequests[0]?.timeZone).toBe("America/Chicago");
  });

  it("counts today in the viewer's time zone", async () => {
    const world = fakeWorld({ posthog: { rows: [[null, 0, 0, 0, null]] } });
    const service = createCustomizationAnalyticsService(CONFIG, {
      fetch: fakeFetch(world),
      now: () => NOW,
    });

    const result = await service.get({
      sessionKey: sessionKeyFor(OWNER),
      recordName: OWNER,
      id: ID,
      days: 7,
      timeZone: "Asia/Tokyo",
    });

    const daily = result.success ? result.analytics.daily : [];
    expect(daily[0]?.date).toBe("2026-11-28");
    expect(daily.at(-1)?.date).toBe("2026-12-04");
  });

  it("keeps each time zone's numbers apart in the cache", async () => {
    const world = fakeWorld();
    const service = createCustomizationAnalyticsService(CONFIG, {
      fetch: fakeFetch(world),
      now: () => NOW,
    });
    const request = {
      sessionKey: sessionKeyFor(OWNER),
      recordName: OWNER,
      id: ID,
      days: 30 as const,
    };

    await service.get({ ...request, timeZone: "UTC" });
    await service.get({ ...request, timeZone: "Asia/Tokyo" });

    expect(world.posthogRequests.map((r) => r.timeZone)).toEqual([
      "UTC",
      "Asia/Tokyo",
    ]);
  });

  it("refuses an answer without a totals row, or with rows cut off", async () => {
    const request = {
      sessionKey: sessionKeyFor(OWNER),
      recordName: OWNER,
      id: ID,
      days: 30 as const,
      timeZone: "UTC",
    };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const noTotals = fakeWorld({
      posthog: { rows: [["2026-12-01", 3, 1, 1, 10]] },
    });
    expect(
      await createCustomizationAnalyticsService(CONFIG, {
        fetch: fakeFetch(noTotals),
        now: () => NOW,
      }).get(request)
    ).toEqual({ success: false, errorCode: "upstream_error" });

    const cutOff = fakeWorld({
      posthog: { rows: [[null, 3, 1, 1, 10]], hasMore: true },
    });
    expect(
      await createCustomizationAnalyticsService(CONFIG, {
        fetch: fakeFetch(cutOff),
        now: () => NOW,
      }).get(request)
    ).toEqual({ success: false, errorCode: "upstream_error" });
    warn.mockRestore();
  });

  it("answers not_configured without PostHog settings", async () => {
    const service = createCustomizationAnalyticsService(null);
    expect(
      await service.get({
        sessionKey: sessionKeyFor(OWNER),
        recordName: OWNER,
        id: ID,
        days: 30,
        timeZone: "UTC",
      })
    ).toEqual({ success: false, errorCode: "not_configured" });
  });
});

describe("fillDays", () => {
  it("moves the period on a day when PostHog has already reached tomorrow", () => {
    // Just before midnight here, just after it where PostHog's clock is.
    const daily = fillDays(
      [
        {
          date: "2026-12-04",
          pageViews: 2,
          uniqueUsers: 1,
          sessions: 1,
          averageSessionSeconds: 30,
        },
      ],
      3,
      "UTC",
      NOW
    );

    expect(daily.map((day) => day.date)).toEqual([
      "2026-12-02",
      "2026-12-03",
      "2026-12-04",
    ]);
    expect(daily.at(-1)?.pageViews).toBe(2);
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
    expect(
      (
        await post(
          { recordName: OWNER, id: ID, timeZone: "Mars/Olympus_Mons" },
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
