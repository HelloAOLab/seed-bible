import { Buffer } from "node:buffer";
import { createPrivateKey, sign, randomUUID } from "node:crypto";
import { sessionKeyUserId } from "../../content-import/src/sessionKeys";
import { ADMIN_STUDIO_ID } from "../../../packages/seed-bible/seed-bible/managers/AdminManager";
import { recordsStorage } from "./recordsStorage";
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
      redirect: "manual",
      signal: AbortSignal.timeout(15000),
      headers: { origin, "content-type": "application/json", ...headers },
      body,
    });
    if (response.status >= 300 && response.status < 400)
      throw Error("Records redirect refused");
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
  async function call(procedure: string, input: Record<string, unknown>) {
    const key = await writer();
    const result = await request(JSON.stringify({ procedure, input }), {
      authorization: "Bearer " + key,
    });
    if (
      result.success !== true &&
      sessionErrors.has(result.errorCode) &&
      session?.key === key
    )
      session = undefined;
    return result;
  }
  const recordName = env.REGISTRY_SERVICE_USER;
  async function save(address: string, data: unknown) {
    const result = await call("recordData", {
      recordKey: recordName,
      address,
      data,
      markers: ["private"],
    });
    if (result.success !== true) throw Error("Private record write failed");
  }
  async function journal(data: Record<string, unknown>) {
    const address = "registry/" + randomUUID();
    await save(address, data);
    return address;
  }
  return { identify, journal, storage: recordsStorage(recordName, call, save) };
}
