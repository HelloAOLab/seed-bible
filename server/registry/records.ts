import { createPrivateKey, sign, randomUUID } from "node:crypto";
import { parseSessionKey } from "@casual-simulation/aux-common/records/AuthUtils";
import { ADMIN_STUDIO_ID } from "../../packages/seed-bible/seed-bible/managers/AdminManager";
import { RegistryError } from "./storage";

export function records(env: NodeJS.ProcessEnv) {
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
    return response.json();
  }
  async function identify(token: string) {
    const user = parseSessionKey(token)?.[0];
    if (!user) throw new RegistryError(401, "Sign in to Seed Bible.");
    const result = await request(
      JSON.stringify({ procedure: "listStudios", input: { userId: user } }),
      { authorization: "Bearer " + token }
    );
    if (!result.success || !Array.isArray(result.studios))
      throw new RegistryError(401, "Sign in to Seed Bible again.");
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
    if (!issued.success || !issued.sessionKey)
      throw Error("Registry writer unavailable");
    session = { key: issued.sessionKey, expires: issued.expireTimeMs };
    return session.key;
  }
  async function journal(data: Record<string, unknown>) {
    const address = "registry/" + randomUUID();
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
      { authorization: "Bearer " + (await writer()) }
    );
    if (!result.success) throw Error("Private event write failed");
    return address;
  }
  return { identify, journal };
}
