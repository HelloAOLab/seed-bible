import { Buffer } from "node:buffer";
import { createPrivateKey, sign, randomUUID } from "node:crypto";
import { sessionKeyUserId } from "../../content-import/src/sessionKeys";
import { ADMIN_STUDIO_ID } from "../../../packages/seed-bible/seed-bible/managers/AdminManager";
import { RegistryError } from "./storage";

const sessionErrors = new Set([
  "not_logged_in",
  "unacceptable_session_key",
  "invalid_key",
  "session_expired",
  "user_is_banned",
  "not_authorized",
]);

export function records(env: Record<string, string | undefined>) {
  const endpoint = new URL(env.RECORDS_ENDPOINT || "https://auth.seedbible.org")
    .origin;
  const origin = env.RECORDS_ORIGIN || "https://seedbible.org";
  async function request(body: string, headers: Record<string, string>) {
    const response = await fetch(endpoint + "/api/v3/callProcedure", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
      headers: { origin, "content-type": "application/json", ...headers },
      body,
    });
    const result = await response.json().catch(() => null);
    if (
      !result ||
      response.status >= 500 ||
      (!response.ok && result.success !== false)
    )
      throw new RegistryError(503, "CasualOS is unavailable. Try again later.");
    return result;
  }
  async function identify(token: string) {
    const user = sessionKeyUserId(token);
    if (!user) throw new RegistryError(401, "Sign in to Seed Bible.");
    const result = await request(
      JSON.stringify({ procedure: "listStudios", input: { userId: user } }),
      { authorization: "Bearer " + token }
    );
    if (result.success !== true || !Array.isArray(result.studios)) {
      if (sessionErrors.has(result.errorCode))
        throw new RegistryError(401, "Sign in to Seed Bible again.");
      throw new RegistryError(
        503,
        "Could not check studio access. Try again later."
      );
    }
    return {
      user,
      admin: result.studios.some(
        (s: { studioId: string; role: string }) =>
          s.studioId === ADMIN_STUDIO_ID && s.role === "admin"
      ),
    };
  }
  let session: { key: string; expires: number } | undefined;
  async function writer() {
    if (session && session.expires > Date.now() + 60000) return session.key;
    const keyId = env.REGISTRY_KEY_ID;
    const seed = Buffer.from(env.REGISTRY_SIGNING_KEY || "", "base64");
    if (!keyId || !env.REGISTRY_SERVICE_USER || seed.length !== 32)
      throw Error("Missing registry service identity");
    const privateKey = createPrivateKey({
      key: Buffer.concat([
        Buffer.from("302e020100300506032b657004220420", "hex"),
        seed,
      ]),
      type: "pkcs8",
      format: "der",
    });
    const procedure = "issueServiceAccountSession";
    const body = JSON.stringify({
      procedure,
      input: { userId: env.REGISTRY_SERVICE_USER, requestId: randomUUID() },
    });
    const timestamp = String(Date.now());
    const message = [
      "casualos-service-request-v1",
      env.REGISTRY_AUDIENCE || endpoint,
      keyId,
      procedure,
      timestamp,
      body,
    ].join("\n");
    const issued = await request(body, {
      "X-CasualOS-Key-Id": keyId,
      "X-CasualOS-Timestamp": timestamp,
      "X-CasualOS-Signature":
        "vS1." +
        sign(null, Buffer.from(message), privateKey).toString("base64"),
    });
    if (
      issued.success !== true ||
      typeof issued.sessionKey !== "string" ||
      !issued.sessionKey ||
      !Number.isFinite(issued.expireTimeMs) ||
      issued.expireTimeMs <= Date.now()
    )
      throw Error("Registry writer unavailable");
    session = { key: issued.sessionKey, expires: issued.expireTimeMs };
    return session.key;
  }
  async function journal(data: Record<string, unknown>) {
    const address = "registry/" + randomUUID();
    const key = await writer();
    try {
      const result = await request(
        JSON.stringify({
          procedure: "recordData",
          input: {
            recordKey: env.REGISTRY_SERVICE_USER,
            address,
            data,
            markers: ["private"],
          },
        }),
        { authorization: "Bearer " + key }
      );
      if (result.success !== true) throw Error("Private event write failed");
      return address;
    } catch (error) {
      // A concurrent request may already have acquired a new session.
      if (session?.key === key) session = undefined;
      throw error;
    }
  }
  return { identify, journal };
}
