import {
  CasualOSError,
  createCasualOSClient,
  isFatalSessionError,
  isTransientError,
  parseProcedureResponse,
  type ProcedureResult,
  type StudioMember,
} from "./casualos";
import type { WorkerDeps } from "./deps";
import { checkLibraryAccess, type Caller } from "./http";
import { countQueued, setJobStatus } from "./jobs";
import { startLinks } from "./queue";
import type { Env } from "./platform";
import { decryptSessionKey, encryptSessionKey } from "./sessionKeys";

/** How a studio's account is listed among its members. */
export const SERVICE_ACCOUNT_NAME = "Seed Bible importer";

/** A session is replaced once less than this is left of it, so no call is made with one about to end. */
const SESSION_RENEW_MARGIN_MS = 5 * 60 * 1000;

/**
 * A session CasualOS ends sooner than this after giving it isn't replaced
 * again: the work pauses instead, so it can't loop asking for sessions.
 */
const MIN_SESSION_USE_MS = 60 * 1000;

/** Fixed first line of every signed message (CasualOS `ServiceAccountUtils.ts`). */
const SIGNATURE_LABEL = "casualos-service-request-v1";

/** DER header that makes a 32-byte Ed25519 seed a PKCS #8 private key, the form Web Crypto imports. */
const ED25519_PKCS8_PREFIX = [
  0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04,
  0x22, 0x04, 0x20,
];

interface ServiceAccountRow {
  studio_id: string;
  user_id: string;
  session_key_enc: string | null;
  session_expires_at: number | null;
  session_issued_at: number | null;
  joined_at: number | null;
  removed_at: number | null;
  created_at: number;
}

/** Who an import or feed runs as: a session key of its own, or its studio's account. */
export type ImportCredential =
  | { sessionKeyEnc: string; studioId: null }
  | { sessionKeyEnc: null; studioId: string };

interface ServiceKey {
  keyId: string;
  audience: string;
  privateKey: CryptoKey;
}

const importedKeys = new Map<string, Promise<CryptoKey>>();

function importPrivateKey(base64: string): Promise<CryptoKey> {
  let imported = importedKeys.get(base64);
  if (!imported) {
    const raw = Uint8Array.from(atob(base64.trim()), (c) => c.charCodeAt(0));
    if (raw.length !== 32 && raw.length !== 64) {
      throw new Error(
        "SERVICE_PRIVATE_KEY must be base64 of a 32-byte Ed25519 seed or a 64-byte secret key."
      );
    }
    // A 64-byte (NaCl) secret key is the seed followed by the public key.
    const pkcs8 = new Uint8Array([
      ...ED25519_PKCS8_PREFIX,
      ...raw.slice(0, 32),
    ]);
    imported = crypto.subtle.importKey("pkcs8", pkcs8, "Ed25519", false, [
      "sign",
    ]);
    importedKeys.set(base64, imported);
    // A key that won't import isn't kept, so fixing the secret is enough.
    imported.catch(() => importedKeys.delete(base64));
  }
  return imported;
}

/** The worker's service key, or null when service accounts aren't set up. */
async function serviceKey(env: Env): Promise<ServiceKey | null> {
  if (!env.SERVICE_KEY_ID || !env.SERVICE_PRIVATE_KEY) {
    return null;
  }
  return {
    keyId: env.SERVICE_KEY_ID,
    audience:
      env.CASUALOS_SERVICE_AUDIENCE ?? new URL(env.CASUALOS_ENDPOINT).origin,
    privateKey: await importPrivateKey(env.SERVICE_PRIVATE_KEY),
  };
}

/**
 * Calls a CasualOS service-account procedure. CasualOS takes these on the
 * strength of an Ed25519 signature over the request, checked against the
 * public key it holds for `SERVICE_KEY_ID` (casual-simulation/casualos#940),
 * not a session key.
 */
async function signedCall(
  env: Env,
  deps: WorkerDeps,
  key: ServiceKey,
  procedure: string,
  input: Record<string, unknown>
): Promise<ProcedureResult> {
  const body = JSON.stringify({
    procedure,
    input: { ...input, requestId: crypto.randomUUID() },
  });
  const timestamp = String(deps.now());
  const message = [
    SIGNATURE_LABEL,
    key.audience,
    key.keyId,
    procedure,
    timestamp,
    body,
  ].join("\n");
  const signature = new Uint8Array(
    await crypto.subtle.sign(
      "Ed25519",
      key.privateKey,
      new TextEncoder().encode(message)
    )
  );
  try {
    return await parseProcedureResponse(
      await deps.fetch(
        `${env.CASUALOS_ENDPOINT.replace(/\/+$/, "")}/api/v3/callProcedure`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json;charset=UTF-8",
            Accept: "application/json",
            Origin: env.CASUALOS_ORIGIN,
            "X-CasualOS-Key-Id": key.keyId,
            "X-CasualOS-Timestamp": timestamp,
            "X-CasualOS-Signature": `vS1.${btoa(String.fromCharCode(...signature))}`,
          },
          body,
        }
      )
    );
  } catch (error) {
    return {
      success: false,
      errorCode: "network_error",
      errorMessage: String(error),
    };
  }
}

async function getAccountRow(
  env: Env,
  studioId: string
): Promise<ServiceAccountRow | null> {
  return env.DB.prepare(`SELECT * FROM service_accounts WHERE studio_id = ?`)
    .bind(studioId)
    .first<ServiceAccountRow>();
}

/**
 * A session for the studio's account: the stored one while it has a while
 * left, otherwise a new one from CasualOS. Throws a `CasualOSError` when
 * there's none: with CasualOS's code when trying again soon may work, or
 * `service_account_unavailable` when it won't (the key was removed, the
 * account is gone), which pauses the work like an ended sign-in.
 */
export async function serviceAccountSession(
  env: Env,
  deps: WorkerDeps,
  studioId: string
): Promise<string> {
  const unavailable = (why: string) => {
    console.warn(`No service account session for studio ${studioId}:`, why);
    return new CasualOSError(
      "service_account_unavailable",
      "The studio's service account can't be used."
    );
  };
  const row = await getAccountRow(env, studioId);
  if (!row) {
    throw unavailable("no_account");
  }
  const now = deps.now();
  if (
    row.session_key_enc &&
    row.session_expires_at !== null &&
    row.session_expires_at - now > SESSION_RENEW_MARGIN_MS
  ) {
    return decryptSessionKey(row.session_key_enc, env.SESSION_KEY_SECRET);
  }
  const key = await serviceKey(env).catch((error: unknown) => {
    console.error("The worker's service key can't be used:", error);
    return null;
  });
  if (!key) {
    throw unavailable("not_configured");
  }
  const issued = await signedCall(
    env,
    deps,
    key,
    "issueServiceAccountSession",
    {
      userId: row.user_id,
    }
  );
  if (!issued.success) {
    if (isTransientError(issued.errorCode)) {
      throw new CasualOSError(issued.errorCode, "Couldn't get a session.");
    }
    throw unavailable(issued.errorCode);
  }
  const sessionKey = issued.sessionKey;
  const expiresAt = issued.expireTimeMs;
  if (typeof sessionKey !== "string" || typeof expiresAt !== "number") {
    throw new CasualOSError("invalid_response", "Couldn't get a session.");
  }
  // Several links can renew at once; each uses its own session, and the
  // last one stored is kept for the next.
  await env.DB.prepare(
    `UPDATE service_accounts
     SET session_key_enc = ?, session_expires_at = ?, session_issued_at = ?
     WHERE studio_id = ?`
  )
    .bind(
      await encryptSessionKey(sessionKey, env.SESSION_KEY_SECRET),
      expiresAt,
      now,
      studioId
    )
    .run();
  return sessionKey;
}

/**
 * The session key a job or feed acts with: its own, or a current session
 * of its studio's account. Null when it holds neither (it ended, or paused
 * and lost its key). See {@link serviceAccountSession} for what it throws.
 */
export async function credentialSessionKey(
  env: Env,
  deps: WorkerDeps,
  row: { session_key_enc: string | null; studio_id: string | null }
): Promise<string | null> {
  if (row.session_key_enc) {
    return decryptSessionKey(row.session_key_enc, env.SESSION_KEY_SECRET);
  }
  return row.studio_id ? serviceAccountSession(env, deps, row.studio_id) : null;
}

/**
 * What a CasualOS error met while acting with a job's or feed's credential
 * means for it: `pause` until its owner signs in, `retry` straight away
 * with a new session, or null when it's about the link, not the credential.
 *
 * Work running as a studio's account pauses when CasualOS refuses it
 * access (`not_authorized`): the studio took the account out, and its
 * links would otherwise each fail the same way. The account is then
 * marked removed, so the worker doesn't put it back.
 */
export async function credentialFailure(
  env: Env,
  deps: WorkerDeps,
  row: { session_key_enc: string | null; studio_id: string | null },
  code: string,
  /** The session key that met the error, if it got as far as having one. */
  usedSessionKey: string | null
): Promise<"pause" | "retry" | null> {
  const studioId = row.session_key_enc ? null : row.studio_id;
  if (!studioId) {
    return isFatalSessionError(code) ? "pause" : null;
  }
  const now = deps.now();
  if (code === "not_authorized") {
    console.warn(`Studio ${studioId}'s service account was refused access.`);
    await markRemoved(env, studioId, now);
    return "pause";
  }
  if (code === "service_account_unavailable") {
    return "pause";
  }
  if (!isFatalSessionError(code)) {
    return null;
  }
  // The session ended early (CasualOS revoked it). Another link may have
  // replaced it already; otherwise it's forgotten, so the next try asks for
  // another, unless it was only just given.
  const account = await getAccountRow(env, studioId);
  if (!account || !usedSessionKey) {
    return "pause";
  }
  const stored =
    account.session_key_enc &&
    (await decryptSessionKey(account.session_key_enc, env.SESSION_KEY_SECRET));
  if (stored && stored !== usedSessionKey) {
    return "retry";
  }
  if (
    account.session_issued_at === null ||
    now - account.session_issued_at < MIN_SESSION_USE_MS
  ) {
    return "pause";
  }
  await env.DB.prepare(
    `UPDATE service_accounts SET session_key_enc = NULL, session_expires_at = NULL
     WHERE studio_id = ?`
  )
    .bind(studioId)
    .run();
  return "retry";
}

/**
 * The key to write a finished import's summary with, found before the
 * import is marked finished: null when it has none to use, `later` when
 * CasualOS can't give one right now, so the import is left running for
 * cleanup to finish once it can.
 */
export async function keyForFinishing(
  env: Env,
  deps: WorkerDeps,
  row: { session_key_enc: string | null; studio_id: string | null }
): Promise<string | null | "later"> {
  try {
    return await credentialSessionKey(env, deps, row);
  } catch (error) {
    return error instanceof CasualOSError && isTransientError(error.code)
      ? "later"
      : null;
  }
}

export function hasCredential(row: {
  session_key_enc: string | null;
  studio_id: string | null;
}): boolean {
  return !!row.session_key_enc || !!row.studio_id;
}

async function markJoined(env: Env, studioId: string, now: number) {
  await env.DB.prepare(
    `UPDATE service_accounts SET joined_at = COALESCE(joined_at, ?), removed_at = NULL
     WHERE studio_id = ?`
  )
    .bind(now, studioId)
    .run();
}

async function markRemoved(env: Env, studioId: string, now: number) {
  await env.DB.prepare(
    `UPDATE service_accounts
     SET removed_at = COALESCE(removed_at, ?), session_key_enc = NULL, session_expires_at = NULL
     WHERE studio_id = ?`
  )
    .bind(now, studioId)
    .run();
}

/** The studio's account, made first if it has none. Null when CasualOS won't make one. */
async function ensureAccountRow(
  env: Env,
  deps: WorkerDeps,
  studioId: string,
  key: ServiceKey
): Promise<ServiceAccountRow | null> {
  const row = await getAccountRow(env, studioId);
  if (row) {
    return row;
  }
  const created = await signedCall(env, deps, key, "createServiceAccount", {
    name: SERVICE_ACCOUNT_NAME,
  });
  if (!created.success || typeof created.userId !== "string") {
    console.warn(
      "CasualOS didn't make a service account:",
      created.success ? "invalid_response" : created.errorCode
    );
    return null;
  }
  // Two imports starting at once can both make one; the first stored is
  // kept, and the other account is left unused, in no studio.
  await env.DB.prepare(
    `INSERT OR IGNORE INTO service_accounts (studio_id, user_id, created_at)
     VALUES (?, ?, ?)`
  )
    .bind(studioId, created.userId, deps.now())
    .run();
  return getAccountRow(env, studioId);
}

/**
 * Makes the studio's account an admin of the studio, as the caller, who
 * must be one: a sample's studio needs it to be one, so it can add whoever
 * claims the sample and take its maker off. Makes the account first if the
 * studio has none.
 */
export async function makeServiceAccountAdmin(
  env: Env,
  deps: WorkerDeps,
  caller: Caller,
  studioId: string
): Promise<
  { userId: string } | { error: "not_admin" | "not_configured" | "failed" }
> {
  const members = await caller.client.listStudioMembers(studioId);
  if (members?.find((m) => m.userId === caller.userId)?.role !== "admin") {
    return { error: "not_admin" };
  }
  const key = await serviceKey(env).catch((error: unknown) => {
    console.error("The worker's service key can't be used:", error);
    return null;
  });
  if (!key) {
    return { error: "not_configured" };
  }
  const row = await ensureAccountRow(env, deps, studioId, key);
  if (!row) {
    return { error: "failed" };
  }
  const current = members.find((m) => m.userId === row.user_id)?.role;
  if (current !== "admin") {
    // CasualOS has no way to change a member's role, so a member is taken
    // out and added back as an admin.
    if (current) {
      await caller.client.removeStudioMember(studioId, row.user_id);
    }
    const added = await caller.client.addStudioMember(
      studioId,
      row.user_id,
      "admin"
    );
    if (!added.success) {
      console.warn("Couldn't make the service account an admin:", added);
      return { error: "failed" };
    }
  }
  await markJoined(env, studioId, deps.now());
  return { userId: row.user_id };
}

/**
 * Whether the account has been taken out of the studio, as the caller's
 * view of its members shows: once in it, it's removed when missing. It's
 * also removed when CasualOS refused it access ({@link credentialFailure}).
 */
async function accountState(
  env: Env,
  deps: WorkerDeps,
  caller: Caller,
  row: ServiceAccountRow,
  members: StudioMember[]
): Promise<"active" | "removed" | "not_added" | "unknown"> {
  const isMember = (list: StudioMember[]) =>
    list.some((m) => m.userId === row.user_id);
  let inStudio = isMember(members);
  // A list read before another import added it misses it: read it again
  // before calling it removed. A read that fails decides nothing.
  if (!inStudio && row.joined_at !== null && row.removed_at === null) {
    const again = await caller.client.listStudioMembers(row.studio_id);
    if (!again) {
      return "unknown";
    }
    inStudio = isMember(again);
  }
  if (inStudio) {
    if (row.joined_at === null || row.removed_at !== null) {
      await markJoined(env, row.studio_id, deps.now());
    }
    return "active";
  }
  if (row.joined_at === null && row.removed_at === null) {
    return "not_added";
  }
  if (row.removed_at === null) {
    await markRemoved(env, row.studio_id, deps.now());
  }
  return "removed";
}

/**
 * The studio's account, made the first time anyone in the studio imports,
 * and added to the studio by the caller when it isn't a member yet. Null
 * when it can't be used: the caller isn't in the studio, CasualOS won't
 * make accounts, or it isn't a member and either the caller isn't an admin
 * who could add it or the studio took it out. With `restore`, an admin
 * adds it back even then; it stays marked removed unless that works.
 */
async function studioServiceAccount(
  env: Env,
  deps: WorkerDeps,
  caller: Caller,
  studioId: string,
  key: ServiceKey,
  options: { restore?: boolean } = {}
): Promise<string | null> {
  const members = await caller.client.listStudioMembers(studioId);
  const callerRole = members?.find((m) => m.userId === caller.userId)?.role;
  if (!members || !callerRole) {
    return null;
  }
  const row = await ensureAccountRow(env, deps, studioId, key);
  if (!row) {
    return null;
  }
  const state = await accountState(env, deps, caller, row, members);
  if (state === "active") {
    return row.user_id;
  }
  if (
    state === "unknown" ||
    (state === "removed" && !options.restore) ||
    callerRole !== "admin"
  ) {
    return null;
  }
  const added = await caller.client.addStudioMember(
    studioId,
    row.user_id,
    "member"
  );
  if (!added.success) {
    console.warn("Couldn't add the service account to its studio:", added);
    return null;
  }
  await markJoined(env, studioId, deps.now());
  return row.user_id;
}

/**
 * Whether the studio's account is in the studio, for the app's banner:
 * `removed` when the studio took it out. Null when the caller isn't in the
 * studio. `none` when there's no account to speak of: service accounts
 * aren't set up, or no one in the studio has imported yet.
 */
export async function studioImporterStatus(
  env: Env,
  deps: WorkerDeps,
  caller: Caller,
  studioId: string
): Promise<{
  status: "active" | "removed" | "none";
  userId: string | null;
} | null> {
  const members = await caller.client.listStudioMembers(studioId);
  if (!members?.some((m) => m.userId === caller.userId)) {
    return null;
  }
  try {
    const row = (await serviceKey(env))
      ? await getAccountRow(env, studioId)
      : null;
    if (!row) {
      return { status: "none", userId: null };
    }
    const state = await accountState(env, deps, caller, row, members);
    // Not knowing isn't a reason to warn.
    if (state === "removed" || state === "not_added") {
      return {
        status: state === "removed" ? "removed" : "none",
        userId: null,
      };
    }
    return { status: "active", userId: row.user_id };
  } catch (error) {
    console.error("Couldn't read the studio's service account:", error);
    return { status: "none", userId: null };
  }
}

/**
 * Puts the studio's account back in the studio, as the caller, who must
 * be one of its admins: the way a studio undoes taking it out. Makes it
 * first if the studio never had one, and carries on the studio's work that
 * paused without it.
 */
export async function restoreStudioImporter(
  env: Env,
  deps: WorkerDeps,
  caller: Caller,
  studioId: string
): Promise<"restored" | "not_admin" | "not_configured" | "failed"> {
  const members = await caller.client.listStudioMembers(studioId);
  if (members?.find((m) => m.userId === caller.userId)?.role !== "admin") {
    return "not_admin";
  }
  try {
    const key = await serviceKey(env);
    if (!key) {
      return "not_configured";
    }
    const userId = await studioServiceAccount(
      env,
      deps,
      caller,
      studioId,
      key,
      {
        restore: true,
      }
    );
    if (!userId) {
      return "failed";
    }
    await resumeStudioWork(env, studioId, deps.now());
    return "restored";
  } catch (error) {
    console.error("Couldn't put the studio's service account back:", error);
    return "failed";
  }
}

/** Carries on the studio's imports and feeds that paused without its account. */
async function resumeStudioWork(env: Env, studioId: string, now: number) {
  const { results: paused } = await env.DB.prepare(
    `SELECT id FROM import_jobs
     WHERE studio_id = ? AND session_key_enc IS NULL AND status = 'paused_signin'`
  )
    .bind(studioId)
    .all<{ id: string }>();
  for (const { id } of paused) {
    if (
      await setJobStatus(env.DB, id, ["paused_signin"], "running", now, {
        credential: { sessionKeyEnc: null, studioId },
      })
    ) {
      try {
        await startLinks(env, id, await countQueued(env.DB, id));
      } catch (error) {
        // Cleanup restarts an import no message carries on.
        console.error("Couldn't restart a studio's import:", error);
      }
    }
  }
  await env.DB.prepare(
    `UPDATE feeds SET status = 'active', next_check_at = ?, updated_at = ?
     WHERE studio_id = ? AND session_key_enc IS NULL AND status = 'paused_signin'`
  )
    .bind(now, now, studioId)
    .run();
}

/**
 * Picks who an import or feed in `contentRecordName` runs as. In a library
 * the studio owns that's the studio's service account, so the work doesn't
 * stop when the caller's session ends; otherwise, or when the account
 * can't be used or can't change this library, it's the caller's own key.
 * The caller's own access to the library is checked separately, before
 * this.
 */
export async function importCredential(
  env: Env,
  deps: WorkerDeps,
  caller: Caller,
  contentRecordName: string,
  studioId: string | null | undefined
): Promise<ImportCredential> {
  if (
    studioId &&
    (await studioCanRun(env, deps, caller, contentRecordName, studioId))
  ) {
    return { sessionKeyEnc: null, studioId };
  }
  return {
    sessionKeyEnc: await encryptSessionKey(
      caller.sessionKey,
      env.SESSION_KEY_SECRET
    ),
    studioId: null,
  };
}

/** Whether the studio's account can do this work, making and adding it if need be. */
async function studioCanRun(
  env: Env,
  deps: WorkerDeps,
  caller: Caller,
  contentRecordName: string,
  studioId: string
): Promise<boolean> {
  try {
    const key = await serviceKey(env);
    // A library kept in someone's own account, as sharing a branding
    // leaves it, is no use to the account: it isn't made or added for one.
    if (
      !key ||
      !(await caller.client.listStudioRecords(studioId))?.includes(
        contentRecordName
      )
    ) {
      return false;
    }
    const userId = await studioServiceAccount(env, deps, caller, studioId, key);
    return (
      !!userId &&
      (await canChangeLibrary(env, deps, userId, studioId, contentRecordName))
    );
  } catch (error) {
    console.error("The studio's service account can't be used:", error);
    return false;
  }
}

async function canChangeLibrary(
  env: Env,
  deps: WorkerDeps,
  userId: string,
  studioId: string,
  contentRecordName: string
): Promise<boolean> {
  try {
    const sessionKey = await serviceAccountSession(env, deps, studioId);
    await checkLibraryAccess(
      {
        userId,
        sessionKey,
        client: createCasualOSClient(env, sessionKey, deps.fetch),
      },
      contentRecordName,
      deps.now()
    );
    return true;
  } catch {
    return false;
  }
}
