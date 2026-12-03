/**
 * `POST /api/customization-analytics`: visitor numbers for one Custom
 * Branding, for the people who can edit it.
 *
 * Every event a visitor sends while browsing through a Custom Branding's link
 * carries its `customization_id` (`recordName.id`, see
 * `POSTHOG_CUSTOMIZATION_PROPERTY` in `CustomizationsManager`). Reading those
 * back needs a PostHog personal API key, so PostHog is asked here rather than
 * in the browser, and only after the caller's CasualOS session shows they own
 * the customization or belong to its studio.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { parseSessionKey } from "@casual-simulation/aux-common/records/AuthUtils";

export const CUSTOMIZATION_ANALYTICS_PATH = "/api/customization-analytics";

/** The time ranges a caller can ask for, in days. */
export const CUSTOMIZATION_ANALYTICS_RANGES = [7, 30, 90] as const;
export type CustomizationAnalyticsRange =
  (typeof CUSTOMIZATION_ANALYTICS_RANGES)[number];

const CACHE_TTL_MS = 5 * 60_000;
const CACHE_MAX_ENTRIES = 500;
const MAX_BODY_BYTES = 4096;

/** The native apps load the page from these origins, so they call the public site cross-origin. */
const NATIVE_APP_ORIGINS = new Set([
  "capacitor://localhost",
  "https://localhost",
  "http://localhost",
]);

export interface CustomizationAnalyticsConfig {
  /** PostHog's API host, e.g. `https://us.posthog.com`. */
  posthogHost: string;
  posthogProjectId: string;
  /** A personal API key with the `endpoint:read` scope on the project. */
  posthogApiKey: string;
  /** The CasualOS records server that issued the caller's session key. */
  recordsEndpoint: string;
  /**
   * The site the server says its CasualOS requests come from. CasualOS turns
   * away signed-in requests that name no site it trusts, and a server, unlike
   * a browser, names none unless told to.
   */
  recordsOrigin: string;
}

/** `null` until both PostHog settings are given; the endpoint then answers 503. */
export function customizationAnalyticsConfigFromEnv(
  env: Record<string, string | undefined>
): CustomizationAnalyticsConfig | null {
  const posthogApiKey = env.POSTHOG_PERSONAL_API_KEY?.trim() ?? "";
  const posthogProjectId = env.POSTHOG_PROJECT_ID?.trim() ?? "";
  if (!posthogApiKey || !posthogProjectId) {
    return null;
  }
  return {
    posthogApiKey,
    posthogProjectId,
    posthogHost: trimSlash(
      env.POSTHOG_API_HOST?.trim() || "https://us.posthog.com"
    ),
    recordsEndpoint: trimSlash(
      env.RECORDS_ENDPOINT?.trim() || "https://auth.seedbible.org"
    ),
    recordsOrigin: trimSlash(
      env.RECORDS_ORIGIN?.trim() || "https://seedbible.org"
    ),
  };
}

function trimSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

export interface CustomizationAnalyticsRequest {
  /** The caller's CasualOS session key. */
  sessionKey: string | null;
  /** Where the customization lives now: the owner's user ID, or its studio's ID. */
  recordName: string;
  id: string;
  /** Where it lived before it moved into a studio, so visits from before the move still count. */
  movedFromRecordName?: string;
  days: CustomizationAnalyticsRange;
}

export interface CustomizationAnalytics {
  days: CustomizationAnalyticsRange;
  pageViews: number;
  uniqueUsers: number;
  sessions: number;
  /** Seconds from the first to the last event of a visit, averaged over visits. 0 with no visits. */
  averageSessionSeconds: number;
}

export type CustomizationAnalyticsErrorCode =
  | "not_configured"
  | "invalid_request"
  | "not_logged_in"
  | "not_authorized"
  | "upstream_error";

export type CustomizationAnalyticsResult =
  | { success: true; analytics: CustomizationAnalytics }
  | { success: false; errorCode: CustomizationAnalyticsErrorCode };

type Fetch = typeof fetch;

// Record names are user IDs or studio IDs (UUIDs); ids are `customization_<uuid>`.
// Anything else is refused before it reaches CasualOS or PostHog.
const LOCATOR_PART_RE = /^[A-Za-z0-9_-]{1,128}$/;

/** Parses a request body; `null` when it isn't a well-formed request. */
export function parseCustomizationAnalyticsBody(
  body: unknown
): Omit<CustomizationAnalyticsRequest, "sessionKey"> | null {
  if (!body || typeof body !== "object") {
    return null;
  }
  const { recordName, id, movedFromRecordName, days } = body as Record<
    string,
    unknown
  >;
  if (
    typeof recordName !== "string" ||
    !LOCATOR_PART_RE.test(recordName) ||
    typeof id !== "string" ||
    !LOCATOR_PART_RE.test(id)
  ) {
    return null;
  }
  if (
    movedFromRecordName !== undefined &&
    (typeof movedFromRecordName !== "string" ||
      !LOCATOR_PART_RE.test(movedFromRecordName))
  ) {
    return null;
  }
  const range = days ?? 30;
  if (!CUSTOMIZATION_ANALYTICS_RANGES.includes(range as never)) {
    return null;
  }
  return {
    recordName,
    id,
    movedFromRecordName,
    days: range as CustomizationAnalyticsRange,
  };
}

async function callProcedure(
  fetchImpl: Fetch,
  config: CustomizationAnalyticsConfig,
  procedure: string,
  input: unknown,
  sessionKey?: string
): Promise<Record<string, unknown> | null> {
  try {
    const response = await fetchImpl(
      `${config.recordsEndpoint}/api/v3/callProcedure`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json;charset=UTF-8",
          Accept: "application/json",
          Origin: config.recordsOrigin,
          ...(sessionKey ? { Authorization: `Bearer ${sessionKey}` } : {}),
        },
        body: JSON.stringify({ procedure, input }),
      }
    );
    const json = (await response.json()) as unknown;
    return json && typeof json === "object"
      ? (json as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * CasualOS's answers that mean the key itself is no good. Any other refusal
 * (`invalid_origin`, `server_error`, …) is this server's problem or CasualOS's,
 * not the caller's, so it isn't reported as "sign in again".
 */
const SESSION_ERROR_CODES = new Set([
  "not_logged_in",
  "unacceptable_session_key",
  "invalid_key",
  "session_expired",
  "user_is_banned",
  // The key's real owner isn't the user it names.
  "not_authorized",
]);

/**
 * Whether the session key's user can edit the customization stored under
 * `recordName`: it's their own record, or a studio they belong to. Asking
 * CasualOS for their studios also proves the key is genuine and unexpired.
 */
async function authorize(
  fetchImpl: Fetch,
  config: CustomizationAnalyticsConfig,
  sessionKey: string | null,
  recordName: string
): Promise<"ok" | "not_logged_in" | "not_authorized" | "upstream_error"> {
  const parsed = sessionKey ? parseSessionKey(sessionKey) : null;
  if (!sessionKey || !parsed) {
    return "not_logged_in";
  }
  const userId = parsed[0];
  const result = await callProcedure(
    fetchImpl,
    config,
    "listStudios",
    { userId },
    sessionKey
  );
  if (!result) {
    return "upstream_error";
  }
  if (result.success !== true) {
    if (SESSION_ERROR_CODES.has(String(result.errorCode))) {
      return "not_logged_in";
    }
    console.warn(
      `[customization-analytics] CasualOS refused listStudios: ${String(result.errorCode)}`
    );
    return "upstream_error";
  }
  if (recordName === userId) {
    return "ok";
  }
  const studios = Array.isArray(result.studios) ? result.studios : [];
  return studios.some(
    (studio: { studioId?: unknown }) => studio?.studioId === recordName
  )
    ? "ok"
    : "not_authorized";
}

/**
 * Whether the customization's old address holds the note its move left there,
 * pointing at where it is now. The note is publicly readable, and checking it
 * stops a caller from naming someone else's record as "where it moved from".
 */
async function movedFromIsGenuine(
  fetchImpl: Fetch,
  config: CustomizationAnalyticsConfig,
  movedFromRecordName: string,
  recordName: string,
  id: string
): Promise<boolean> {
  const result = await callProcedure(fetchImpl, config, "getData", {
    recordName: movedFromRecordName,
    address: id,
  });
  const movedTo = (result?.data as { movedTo?: unknown } | undefined)
    ?.movedTo as { recordName?: unknown; id?: unknown } | undefined;
  return (
    result?.success === true &&
    movedTo?.recordName === recordName &&
    movedTo?.id === id
  );
}

/**
 * The PostHog endpoint that holds the analytics query. Its SQL lives in
 * PostHog (Endpoints → `customization_analytics`), not here: it counts a
 * customization's page views, unique users and visits, and averages each
 * visit's first-to-last-event length, for events whose `customization_id` is
 * either of its two variables.
 */
export const POSTHOG_ENDPOINT_NAME = "customization_analytics";

/**
 * Editing the endpoint's query in PostHog makes a new version, so callers pin
 * one: a change there can't alter these numbers until this is bumped, after
 * checking the new version still returns the columns read below.
 */
export const POSTHOG_ENDPOINT_VERSION = 1;

async function queryPostHog(
  fetchImpl: Fetch,
  config: CustomizationAnalyticsConfig,
  locators: string[],
  days: CustomizationAnalyticsRange
): Promise<CustomizationAnalytics | null> {
  try {
    const response = await fetchImpl(
      `${config.posthogHost}/api/environments/${encodeURIComponent(config.posthogProjectId)}/endpoints/${POSTHOG_ENDPOINT_NAME}/run`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${config.posthogApiKey}`,
        },
        body: JSON.stringify({
          version: POSTHOG_ENDPOINT_VERSION,
          // The endpoint requires every variable. An empty previous address
          // matches nothing, since the query ignores untagged events.
          variables: {
            customization_id: locators[0],
            previous_customization_id: locators[1] ?? "",
            lookback_days: days,
          },
        }),
      }
    );
    if (!response.ok) {
      console.warn(
        `[customization-analytics] PostHog endpoint failed: ${response.status}`
      );
      return null;
    }
    const json = (await response.json()) as {
      columns?: unknown[];
      results?: unknown[][];
    };
    const columns = json.columns ?? [];
    const row = json.results?.[0] ?? [];
    const column = (name: string) => {
      const index = columns.indexOf(name);
      return index >= 0 ? toNumber(row[index]) : null;
    };
    const pageViews = column("page_views");
    const uniqueUsers = column("unique_users");
    const sessions = column("sessions");
    const averageSessionSeconds = column("average_session_seconds");
    if (
      pageViews === null ||
      uniqueUsers === null ||
      sessions === null ||
      averageSessionSeconds === null
    ) {
      console.warn(
        `[customization-analytics] PostHog endpoint returned unexpected columns: ${JSON.stringify(columns)}`
      );
      return null;
    }
    return {
      days,
      pageViews,
      uniqueUsers,
      sessions,
      // `avg` over no visits is null.
      averageSessionSeconds:
        sessions > 0 ? Math.round(averageSessionSeconds) : 0,
    };
  } catch (error) {
    console.warn("[customization-analytics] PostHog endpoint failed:", error);
    return null;
  }
}

function toNumber(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

export interface CustomizationAnalyticsService {
  get(
    request: CustomizationAnalyticsRequest
  ): Promise<CustomizationAnalyticsResult>;
}

/**
 * Checks the caller may see the customization's numbers, then reads them
 * from PostHog. Numbers are cached for a few minutes per customization and
 * range, since PostHog rate-limits calls; the permission check isn't.
 */
export function createCustomizationAnalyticsService(
  config: CustomizationAnalyticsConfig | null,
  options: { fetch?: Fetch; now?: () => number } = {}
): CustomizationAnalyticsService {
  const fetchImpl = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const cache = new Map<
    string,
    { expiresAt: number; analytics: CustomizationAnalytics }
  >();

  return {
    async get(request) {
      if (!config) {
        return { success: false, errorCode: "not_configured" };
      }
      const access = await authorize(
        fetchImpl,
        config,
        request.sessionKey,
        request.recordName
      );
      if (access !== "ok") {
        return { success: false, errorCode: access };
      }

      const locators = [`${request.recordName}.${request.id}`];
      if (
        request.movedFromRecordName &&
        request.movedFromRecordName !== request.recordName &&
        (await movedFromIsGenuine(
          fetchImpl,
          config,
          request.movedFromRecordName,
          request.recordName,
          request.id
        ))
      ) {
        locators.push(`${request.movedFromRecordName}.${request.id}`);
      }

      const cacheKey = `${request.days}:${locators.join(",")}`;
      const cached = cache.get(cacheKey);
      if (cached && cached.expiresAt > now()) {
        return { success: true, analytics: cached.analytics };
      }
      const analytics = await queryPostHog(
        fetchImpl,
        config,
        locators,
        request.days
      );
      if (!analytics) {
        return { success: false, errorCode: "upstream_error" };
      }
      cache.delete(cacheKey);
      cache.set(cacheKey, { expiresAt: now() + CACHE_TTL_MS, analytics });
      if (cache.size > CACHE_MAX_ENTRIES) {
        cache.delete(cache.keys().next().value!);
      }
      return { success: true, analytics };
    },
  };
}

const ERROR_STATUS: Record<CustomizationAnalyticsErrorCode, number> = {
  not_configured: 503,
  invalid_request: 400,
  not_logged_in: 401,
  not_authorized: 403,
  upstream_error: 502,
};

function corsHeaders(origin: string | undefined): Record<string, string> {
  if (!origin || !NATIVE_APP_ORIGINS.has(origin)) {
    return {};
  }
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "authorization, content-type",
    "access-control-max-age": "600",
    vary: "Origin",
  };
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) {
      return null;
    }
    chunks.push(chunk as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return null;
  }
}

/** Answers a request to {@link CUSTOMIZATION_ANALYTICS_PATH}. */
export async function handleCustomizationAnalytics(
  req: IncomingMessage,
  res: ServerResponse,
  service: CustomizationAnalyticsService
): Promise<void> {
  const origin =
    typeof req.headers.origin === "string" ? req.headers.origin : undefined;
  const cors = corsHeaders(origin);

  if (req.method === "OPTIONS") {
    res.writeHead(204, cors);
    res.end();
    return;
  }
  const send = (status: number, body: unknown) => {
    res.writeHead(status, {
      ...cors,
      "content-type": "application/json",
      "cache-control": "no-store",
    });
    res.end(JSON.stringify(body));
  };
  if (req.method !== "POST") {
    res.setHeader("allow", "POST, OPTIONS");
    send(405, { success: false, errorCode: "invalid_request" });
    return;
  }

  const parsed = parseCustomizationAnalyticsBody(await readJsonBody(req));
  if (!parsed) {
    send(400, { success: false, errorCode: "invalid_request" });
    return;
  }
  const authorization = req.headers.authorization;
  const sessionKey =
    typeof authorization === "string" && authorization.startsWith("Bearer ")
      ? authorization.slice("Bearer ".length).trim()
      : null;

  const result = await service.get({ ...parsed, sessionKey });
  send(result.success ? 200 : ERROR_STATUS[result.errorCode], result);
}
