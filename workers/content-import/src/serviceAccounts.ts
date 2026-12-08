import {
  createCasualOSClient,
  parseProcedureResponse,
  type CasualOSClient,
} from "./casualos";
import type { WorkerDeps } from "./deps";
import { checkLibraryAccess, type Caller } from "./http";
import type { Env } from "./platform";
import { decryptSessionKey, encryptSessionKey } from "./sessionKeys";

/** How a studio's account is listed among its members. */
export const SERVICE_ACCOUNT_NAME = "Seed Bible importer";

interface ServiceAccount {
  userId: string;
  sessionKey: string;
}

interface ServiceAccountRow {
  studio_id: string;
  user_id: string;
  session_key_enc: string;
  created_at: number;
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(message)
  );
  return [...new Uint8Array(signature)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Asks CasualOS for a new account whose session never expires. CasualOS
 * takes the request on the strength of an HMAC of it made with the secret
 * the two share (casual-simulation/casualos#940), not a session key. Null
 * when CasualOS doesn't make one, including when it doesn't support this.
 */
async function requestServiceAccount(
  env: Env,
  deps: WorkerDeps,
  secret: string
): Promise<ServiceAccount | null> {
  const body = JSON.stringify({
    procedure: "createServiceAccount",
    input: { name: SERVICE_ACCOUNT_NAME, requestId: crypto.randomUUID() },
  });
  const timestamp = String(deps.now());
  let response: Response;
  try {
    response = await deps.fetch(
      `${env.CASUALOS_ENDPOINT.replace(/\/+$/, "")}/api/v3/callProcedure`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json;charset=UTF-8",
          Accept: "application/json",
          Origin: env.CASUALOS_ORIGIN,
          "X-CasualOS-Timestamp": timestamp,
          "X-CasualOS-Signature": `v1=${await hmacHex(secret, `${timestamp}.${body}`)}`,
        },
        body,
      }
    );
  } catch (error) {
    console.warn("Couldn't reach CasualOS for a service account:", error);
    return null;
  }
  const result = await parseProcedureResponse(response);
  if (
    !result.success ||
    typeof result.userId !== "string" ||
    typeof result.sessionKey !== "string"
  ) {
    console.warn(
      "CasualOS didn't make a service account:",
      result.success ? "invalid_response" : result.errorCode
    );
    return null;
  }
  return { userId: result.userId, sessionKey: result.sessionKey };
}

async function getStoredAccount(
  env: Env,
  studioId: string
): Promise<ServiceAccount | null> {
  const row = await env.DB.prepare(
    `SELECT * FROM service_accounts WHERE studio_id = ?`
  )
    .bind(studioId)
    .first<ServiceAccountRow>();
  return row
    ? {
        userId: row.user_id,
        sessionKey: await decryptSessionKey(
          row.session_key_enc,
          env.SESSION_KEY_SECRET
        ),
      }
    : null;
}

/**
 * The studio's account, made the first time anyone in the studio imports,
 * and added to the studio by the caller when it isn't a member yet. Null
 * when it can't be used: the caller isn't in the studio, CasualOS won't
 * make accounts, or it isn't a member and the caller isn't an admin who
 * could add it.
 */
async function studioServiceAccount(
  env: Env,
  deps: WorkerDeps,
  caller: Caller,
  studioId: string,
  secret: string
): Promise<ServiceAccount | null> {
  const members = await caller.client.listStudioMembers(studioId);
  const callerRole = members?.find((m) => m.userId === caller.userId)?.role;
  if (!members || !callerRole) {
    return null;
  }
  let account = await getStoredAccount(env, studioId);
  if (!account) {
    const created = await requestServiceAccount(env, deps, secret);
    if (!created) {
      return null;
    }
    // Two imports starting at once can both make one; the first stored is
    // kept, and the other account is left unused, in no studio.
    await env.DB.prepare(
      `INSERT OR IGNORE INTO service_accounts
         (studio_id, user_id, session_key_enc, created_at)
       VALUES (?, ?, ?, ?)`
    )
      .bind(
        studioId,
        created.userId,
        await encryptSessionKey(created.sessionKey, env.SESSION_KEY_SECRET),
        deps.now()
      )
      .run();
    account = await getStoredAccount(env, studioId);
  }
  if (!account) {
    return null;
  }
  if (members.some((m) => m.userId === account.userId)) {
    return account;
  }
  if (callerRole !== "admin") {
    return null;
  }
  const added = await caller.client.addStudioMember(
    studioId,
    account.userId,
    "member"
  );
  if (!added.success) {
    console.warn("Couldn't add the service account to its studio:", added);
    return null;
  }
  return account;
}

/** Who an import or feed runs as: the encrypted key it holds, and the studio when that's the studio's account. */
export interface ImportCredential {
  sessionKeyEnc: string;
  studioId: string | null;
}

/**
 * Picks the key an import or feed in `contentRecordName` runs with. In a
 * studio's library that's the studio's service account, so the work
 * doesn't stop when the caller's session ends; otherwise, or when the
 * account can't be used or can't change this library, it's the caller's
 * own key, as before there were service accounts. The caller's own access
 * to the library is checked separately, before this.
 */
export async function importCredential(
  env: Env,
  deps: WorkerDeps,
  caller: Caller,
  contentRecordName: string,
  studioId: string | null | undefined
): Promise<ImportCredential> {
  const secret = env.SERVICE_ACCOUNT_SECRET;
  if (studioId && secret) {
    const account = await studioServiceAccount(
      env,
      deps,
      caller,
      studioId,
      secret
    );
    if (
      account &&
      (await canChangeLibrary(env, deps, account, contentRecordName))
    ) {
      return {
        sessionKeyEnc: await encryptSessionKey(
          account.sessionKey,
          env.SESSION_KEY_SECRET
        ),
        studioId,
      };
    }
  }
  return {
    sessionKeyEnc: await encryptSessionKey(
      caller.sessionKey,
      env.SESSION_KEY_SECRET
    ),
    studioId: null,
  };
}

async function canChangeLibrary(
  env: Env,
  deps: WorkerDeps,
  account: ServiceAccount,
  contentRecordName: string
): Promise<boolean> {
  const client: CasualOSClient = createCasualOSClient(
    env,
    account.sessionKey,
    deps.fetch
  );
  try {
    await checkLibraryAccess(
      { userId: account.userId, sessionKey: account.sessionKey, client },
      contentRecordName,
      deps.now()
    );
    return true;
  } catch {
    return false;
  }
}
