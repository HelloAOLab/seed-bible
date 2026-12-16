// Sample brandings: brandings made for a ministry before they've asked for
// one. The studio's service account is an admin of the sample's studio, so
// when someone signing in with an address at the sample's domain claims it,
// the worker can make them a manager and take the sample's maker off.

import {
  CUSTOMIZATION_MARKER,
  isEmailAtDomain,
  parseEmailDomain,
} from "../../../packages/seed-bible/seed-bible/managers/customizationModel";
import {
  completeSampleClaimRequestSchema,
  registerSampleRequestSchema,
  startSampleClaimRequestSchema,
  type RegisteredSample,
  type SampleClaimed,
  type SampleClaimStarted,
} from "../../../packages/seed-bible/seed-bible/managers/customContent/importApi";
import { createCasualOSClient, type CasualOSClient } from "./casualos";
import type { WorkerDeps } from "./deps";
import { escapeDiscordMarkdown, postToDiscord } from "./discord";
import { HttpError, readBody, type Caller } from "./http";
import type { Env } from "./platform";
import {
  makeServiceAccountAdmin,
  serviceAccountSession,
} from "./serviceAccounts";

/** Unclaimed samples one person may have at once. */
export const MAX_ACTIVE_SAMPLES = 25;

/** Claims a sample may start in an hour, so its domain's inboxes can't be flooded with codes. */
const MAX_CLAIMS_PER_HOUR = 10;

/** Wrong codes a claim takes before it ends. */
const MAX_CODE_ATTEMPTS = 5;

/** The longest a claim waits for its code, even if CasualOS's request lasts longer. */
const CLAIM_LIFETIME_MS = 30 * 60 * 1000;

const HOUR_MS = 60 * 60 * 1000;

export interface SampleRow {
  studio_id: string;
  branding_id: string;
  domain: string;
  created_by: string;
  created_at: number;
  claimed_by: string | null;
  claimed_at: number | null;
}

interface ClaimRow {
  id: string;
  studio_id: string;
  email: string;
  user_id: string;
  request_id: string;
  attempts: number;
  created_at: number;
  expires_at: number;
}

export function getSample(
  env: Env,
  studioId: string
): Promise<SampleRow | null> {
  return env.DB.prepare(`SELECT * FROM samples WHERE studio_id = ?`)
    .bind(studioId)
    .first<SampleRow>();
}

/**
 * `POST /samples`: makes a branding's studio a sample's. The caller must be
 * an admin of the studio, and the branding must already be saved there as a
 * sample for the same domain. The studio's service account is made an admin.
 */
export async function registerSample(
  request: Request,
  env: Env,
  deps: WorkerDeps,
  caller: Caller
): Promise<RegisteredSample> {
  const parsed = registerSampleRequestSchema.safeParse(await readBody(request));
  if (!parsed.success) {
    throw new HttpError(400, "invalid_request", parsed.error.message);
  }
  const { studioId, brandingId } = parsed.data;
  const domain = parseEmailDomain(parsed.data.domain);
  if (!domain) {
    throw new HttpError(
      400,
      "invalid_domain",
      `"${parsed.data.domain}" isn't an email domain, such as "gracefellowship.org".`
    );
  }
  const existing = await getSample(env, studioId);
  if (existing?.claimed_at) {
    throw new HttpError(409, "sample_claimed", "This sample was claimed.");
  }
  if (!existing) {
    const active = await env.DB.prepare(
      `SELECT COUNT(*) AS count FROM samples
       WHERE created_by = ? AND claimed_at IS NULL`
    )
      .bind(caller.userId)
      .first<{ count: number }>();
    if ((active?.count ?? 0) >= MAX_ACTIVE_SAMPLES) {
      throw new HttpError(
        429,
        "too_many_samples",
        `You already have ${MAX_ACTIVE_SAMPLES} samples that haven't been claimed. Delete one before making another.`
      );
    }
  }
  const saved = await caller.client.store.getData(studioId, brandingId);
  const sample =
    saved.success && isRecord(saved.data) ? saved.data.sample : undefined;
  if (!isRecord(sample) || sample.domain !== domain) {
    throw new HttpError(
      404,
      "sample_not_found",
      "That branding isn't saved in this studio as a sample for this domain."
    );
  }

  const admin = await makeServiceAccountAdmin(env, deps, caller, studioId);
  if ("error" in admin) {
    if (admin.error === "not_admin") {
      throw new HttpError(
        403,
        "not_authorized",
        "Only a Manager of this team can make it a sample."
      );
    }
    if (admin.error === "not_configured") {
      throw new HttpError(
        409,
        "importer_not_configured",
        "This service isn't set up with a service key, which samples need."
      );
    }
    throw new HttpError(
      502,
      "sample_not_registered",
      "The sample's service account couldn't be added to its team. Please try again."
    );
  }

  await env.DB.prepare(
    `INSERT INTO samples (studio_id, branding_id, domain, created_by, created_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (studio_id) DO UPDATE SET branding_id = excluded.branding_id,
       domain = excluded.domain`
  )
    .bind(studioId, brandingId, domain, caller.userId, deps.now())
    .run();
  return {
    studioId,
    brandingId,
    domain,
    serviceAccountUserId: admin.userId,
  };
}

/**
 * `DELETE /samples/:studioId`: forgets a sample whose branding was deleted,
 * so it no longer counts against its maker's limit. A studio admin only.
 */
export async function forgetSample(
  env: Env,
  caller: Caller,
  studioId: string
): Promise<{ deleted: boolean }> {
  await requireStudioAdmin(caller, studioId);
  const result = await env.DB.batch(forgetSampleStatements(env, studioId));
  return { deleted: (result[0]?.meta.changes ?? 0) > 0 };
}

/** Throws unless the caller is an admin (a Manager) of `studioId`. */
export async function requireStudioAdmin(
  caller: Caller,
  studioId: string
): Promise<void> {
  const members = await caller.client.listStudioMembers(studioId);
  if (members?.find((m) => m.userId === caller.userId)?.role !== "admin") {
    throw new HttpError(
      403,
      "not_authorized",
      "Only a Manager of this sample's team can do that."
    );
  }
}

/**
 * Forgets an unclaimed sample: its row, its waiting claims and its
 * showcase. The sample's row comes first, so its result says whether there
 * was one.
 */
export function forgetSampleStatements(env: Env, studioId: string) {
  return [
    env.DB.prepare(
      `DELETE FROM samples WHERE studio_id = ? AND claimed_at IS NULL`
    ).bind(studioId),
    env.DB.prepare(`DELETE FROM sample_claims WHERE studio_id = ?`).bind(
      studioId
    ),
    env.DB.prepare(`DELETE FROM showcases WHERE studio_id = ?`).bind(studioId),
  ];
}

/**
 * `POST /samples/claims`, signed out: emails a sign-in code to an address at
 * the sample's domain. Sending the code from here, rather than letting the
 * app sign in by itself, is what proves the claimer owns that address.
 */
export async function startSampleClaim(
  request: Request,
  env: Env,
  deps: WorkerDeps
): Promise<SampleClaimStarted> {
  const parsed = startSampleClaimRequestSchema.safeParse(
    await readBody(request)
  );
  if (!parsed.success) {
    throw new HttpError(400, "invalid_request", parsed.error.message);
  }
  const { studioId, brandingId } = parsed.data;
  const email = parsed.data.email.trim().toLowerCase();
  const sample = await openSample(env, studioId, brandingId);
  if (!isEmailAtDomain(email, sample.domain)) {
    throw new HttpError(
      403,
      "wrong_domain",
      `Use an email address at ${sample.domain} to claim this Bible.`,
      { domain: sample.domain }
    );
  }
  const now = deps.now();
  const recent = await env.DB.prepare(
    `SELECT COUNT(*) AS count FROM sample_claims
     WHERE studio_id = ? AND created_at > ?`
  )
    .bind(studioId, now - HOUR_MS)
    .first<{ count: number }>();
  if ((recent?.count ?? 0) >= MAX_CLAIMS_PER_HOUR) {
    throw new HttpError(
      429,
      "too_many_claims",
      "Too many codes have been sent for this Bible. Please try again in an hour."
    );
  }

  const login = await anonymousClient(env, deps).requestLogin(email);
  if (
    !login.success ||
    typeof login.userId !== "string" ||
    typeof login.requestId !== "string"
  ) {
    throw new HttpError(
      502,
      login.success ? "invalid_response" : login.errorCode,
      login.success
        ? "The sign-in code couldn't be sent. Please try again."
        : `The sign-in code couldn't be sent: ${login.errorMessage}`
    );
  }
  const expiresAt = Math.min(
    typeof login.expireTimeMs === "number"
      ? login.expireTimeMs
      : now + CLAIM_LIFETIME_MS,
    now + CLAIM_LIFETIME_MS
  );
  const claimId = `claim_${crypto.randomUUID()}`;
  await env.DB.prepare(
    `INSERT INTO sample_claims
       (id, studio_id, email, user_id, request_id, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      claimId,
      studioId,
      email,
      login.userId,
      login.requestId,
      now,
      expiresAt
    )
    .run();
  return { claimId, email, expiresAt };
}

/**
 * `POST /samples/claims/:claimId/complete`, signed out: signs the claimer in
 * with the code, then hands the sample over as its service account. The
 * claimer becomes an admin, the branding stops being a sample, and its maker
 * is taken off the team. Answers with the claimer's new session, so the app
 * can sign them in with it.
 */
export async function completeSampleClaim(
  request: Request,
  env: Env,
  deps: WorkerDeps,
  claimId: string
): Promise<SampleClaimed> {
  const parsed = completeSampleClaimRequestSchema.safeParse(
    await readBody(request)
  );
  if (!parsed.success) {
    throw new HttpError(400, "invalid_request", parsed.error.message);
  }
  const claim = await env.DB.prepare(`SELECT * FROM sample_claims WHERE id = ?`)
    .bind(claimId)
    .first<ClaimRow>();
  if (!claim) {
    throw new HttpError(404, "claim_not_found", "Start the claim again.");
  }
  const now = deps.now();
  if (claim.expires_at <= now) {
    throw new HttpError(
      410,
      "claim_expired",
      "That code has expired. Send a new one."
    );
  }
  if (claim.attempts >= MAX_CODE_ATTEMPTS) {
    throw new HttpError(
      429,
      "too_many_attempts",
      "Too many wrong codes. Send a new one."
    );
  }
  const sample = await getSample(env, claim.studio_id);
  if (!sample) {
    throw new HttpError(
      404,
      "sample_not_found",
      "This sample has been removed."
    );
  }
  if (sample.claimed_at) {
    throw new HttpError(
      409,
      "sample_claimed",
      "This Bible was already claimed."
    );
  }

  const login = await anonymousClient(env, deps).completeLogin(
    claim.user_id,
    claim.request_id,
    parsed.data.code.trim()
  );
  if (!login.success) {
    if (login.errorCode === "invalid_code") {
      await env.DB.prepare(
        `UPDATE sample_claims SET attempts = attempts + 1 WHERE id = ?`
      )
        .bind(claimId)
        .run();
      throw new HttpError(400, "invalid_code", "That code isn't right.");
    }
    throw new HttpError(
      400,
      login.errorCode,
      "That code can't be used anymore. Send a new one."
    );
  }
  const sessionKey = login.sessionKey;
  const userId = login.userId;
  if (typeof sessionKey !== "string" || typeof userId !== "string") {
    throw new HttpError(502, "invalid_response", "Signing in didn't work.");
  }

  // Taken before handing over, so two claims at once can't both win.
  const reserved = await env.DB.prepare(
    `UPDATE samples SET claimed_by = ?, claimed_at = ?
     WHERE studio_id = ? AND claimed_at IS NULL`
  )
    .bind(userId, now, sample.studio_id)
    .run();
  if (reserved.meta.changes === 0) {
    throw new HttpError(
      409,
      "sample_claimed",
      "This Bible was already claimed."
    );
  }
  let branding: Record<string, unknown>;
  try {
    branding = await handOver(env, deps, sample, userId);
  } catch (error) {
    await env.DB.prepare(
      `UPDATE samples SET claimed_by = NULL, claimed_at = NULL WHERE studio_id = ?`
    )
      .bind(sample.studio_id)
      .run();
    console.error("Couldn't hand a sample over:", error);
    throw new HttpError(
      502,
      "claim_failed",
      "This Bible couldn't be handed over just now. Please try again."
    );
  }
  await env.DB.prepare(`DELETE FROM sample_claims WHERE studio_id = ?`)
    .bind(sample.studio_id)
    .run();
  await postToDiscord(
    deps,
    env.SAMPLE_CLAIMED_WEBHOOK_URL,
    claimedMessage(env, sample, branding, claim.email)
  );
  return {
    userId,
    sessionKey,
    connectionKey:
      typeof login.connectionKey === "string" ? login.connectionKey : "",
    expireTimeMs:
      typeof login.expireTimeMs === "number" ? login.expireTimeMs : null,
    studioId: sample.studio_id,
    brandingId: sample.branding_id,
  };
}

/** The sample `studioId` holds, if it's `brandingId` and nobody has claimed it. */
async function openSample(
  env: Env,
  studioId: string,
  brandingId: string
): Promise<SampleRow> {
  const sample = await getSample(env, studioId);
  if (!sample || sample.branding_id !== brandingId) {
    throw new HttpError(
      404,
      "sample_not_found",
      "This sample has been removed, or the link is wrong."
    );
  }
  if (sample.claimed_at) {
    throw new HttpError(
      409,
      "sample_claimed",
      "This Bible was already claimed."
    );
  }
  return sample;
}

/**
 * As the studio's service account: makes `userId` an admin, takes the
 * `sample` marking off the branding, and takes the sample's maker off the
 * team. Each step checks first, so a claim that failed halfway can be tried
 * again. Answers the branding as it was before its marking came off.
 */
async function handOver(
  env: Env,
  deps: WorkerDeps,
  sample: SampleRow,
  userId: string
): Promise<Record<string, unknown>> {
  const studioId = sample.studio_id;
  const service = createCasualOSClient(
    env,
    await serviceAccountSession(env, deps, studioId),
    deps.fetch
  );
  const members = await service.listStudioMembers(studioId);
  if (!members) {
    throw new Error("The service account can't see the studio's members.");
  }
  const role = members.find((m) => m.userId === userId)?.role;
  if (role !== "admin") {
    if (role) {
      expectSuccess(
        await service.removeStudioMember(studioId, userId),
        "take the claimer's old role away"
      );
    }
    expectSuccess(
      await service.addStudioMember(studioId, userId, "admin"),
      "add the claimer"
    );
  }

  const branding = await clearSampleMarking(
    service,
    studioId,
    sample.branding_id,
    deps.now()
  );

  if (
    sample.created_by !== userId &&
    members.some((m) => m.userId === sample.created_by)
  ) {
    expectSuccess(
      await service.removeStudioMember(studioId, sample.created_by),
      "take the sample's maker off the team"
    );
  }
  return branding;
}

/** The Discord message for a claimed sample. */
function claimedMessage(
  env: Env,
  sample: SampleRow,
  branding: Record<string, unknown>,
  email: string
): string {
  const name = typeof branding.name === "string" ? branding.name : "A sample";
  const preparedFor = isRecord(branding.sample)
    ? branding.sample.preparedFor
    : undefined;
  const link = new URL("/", env.CASUALOS_ORIGIN);
  link.searchParams.set(
    "customization",
    `${sample.studio_id}.${sample.branding_id}`
  );
  const lines = [
    `**${escapeDiscordMarkdown(name)}** was claimed by ${escapeDiscordMarkdown(email)}.`,
  ];
  if (typeof preparedFor === "string" && preparedFor !== name) {
    lines.push(`Prepared for ${escapeDiscordMarkdown(preparedFor)}.`);
  }
  lines.push(`<${link.toString()}>`);
  return lines.join("\n");
}

async function clearSampleMarking(
  service: CasualOSClient,
  studioId: string,
  brandingId: string,
  now: number
): Promise<Record<string, unknown>> {
  const saved = await service.store.getData(studioId, brandingId);
  if (!saved.success || !isRecord(saved.data)) {
    throw new Error(
      `The branding couldn't be read: ${saved.success ? "not a record" : saved.errorCode}`
    );
  }
  if (!("sample" in saved.data)) {
    return saved.data;
  }
  const rest: Record<string, unknown> = { ...saved.data, updatedAt: now };
  delete rest.sample;
  const written = await service.store.recordData(
    studioId,
    brandingId,
    rest,
    CUSTOMIZATION_MARKER
  );
  if (!written.success) {
    throw new Error(`The branding couldn't be saved: ${written.errorCode}`);
  }
  return saved.data;
}

function expectSuccess(
  result: { success: boolean; errorCode?: string },
  doing: string
) {
  if (!result.success) {
    throw new Error(`Couldn't ${doing}: ${result.errorCode}`);
  }
}

function anonymousClient(env: Env, deps: WorkerDeps) {
  return createCasualOSClient(env, null, deps.fetch);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
