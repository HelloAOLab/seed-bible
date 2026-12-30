/**
 * Signs requests as one of the services listed in CasualOS's config
 * (`serviceAccounts.keys`). CasualOS takes `createServiceAccount` and
 * `issueServiceAccountSession` on the strength of an Ed25519 signature over
 * the request instead of a session key (casual-simulation/casualos#941).
 *
 * The content import worker does the same with Web Crypto, in
 * `workers/content-import/src/serviceAccounts.ts`.
 */
import {
  createPrivateKey,
  randomUUID,
  sign,
  type KeyObject,
} from "node:crypto";

/** Fixed first line of every signed message (CasualOS `ServiceAccountUtils.ts`). */
const SIGNATURE_LABEL = "casualos-service-request-v1";

/** DER header that makes a 32-byte Ed25519 seed a PKCS #8 private key. */
const ED25519_PKCS8_PREFIX = Buffer.from(
  "302e020100300506032b657004220420",
  "hex"
);

export interface ServiceKey {
  /** The key's id in CasualOS's config. */
  keyId: string;
  /** CasualOS's `serviceAccounts.audience`: which deployment it's signed for. */
  audience: string;
  privateKey: KeyObject;
}

/**
 * Reads a private key as `generateServiceKey.ts` prints it (base64 of the
 * 32-byte seed), or a 64-byte secret key, which is the seed followed by the
 * public key. Null when it's neither.
 */
export function parseServicePrivateKey(base64: string): KeyObject | null {
  const raw = Buffer.from(base64.trim(), "base64");
  if (raw.length !== 32 && raw.length !== 64) {
    return null;
  }
  return createPrivateKey({
    key: Buffer.concat([ED25519_PKCS8_PREFIX, raw.subarray(0, 32)]),
    format: "der",
    type: "pkcs8",
  });
}

/**
 * The body and headers of a signed call to `/api/v3/callProcedure`. The body
 * must be sent exactly as returned, and only once: CasualOS refuses a
 * `requestId` it has seen, and a timestamp over 5 minutes off its clock.
 */
export function signServiceRequest(
  key: ServiceKey,
  procedure: string,
  input: Record<string, unknown>,
  nowMs: number
): { body: string; headers: Record<string, string> } {
  const body = JSON.stringify({
    procedure,
    input: { ...input, requestId: randomUUID() },
  });
  const timestamp = String(nowMs);
  const message = [
    SIGNATURE_LABEL,
    key.audience,
    key.keyId,
    procedure,
    timestamp,
    body,
  ].join("\n");
  const signature = sign(null, Buffer.from(message), key.privateKey);
  return {
    body,
    headers: {
      "X-CasualOS-Key-Id": key.keyId,
      "X-CasualOS-Timestamp": timestamp,
      "X-CasualOS-Signature": `vS1.${signature.toString("base64")}`,
    },
  };
}
