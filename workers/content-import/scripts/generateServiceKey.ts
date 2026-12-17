/**
 * Makes the Ed25519 key the content import worker signs CasualOS
 * service-account requests with (casual-simulation/casualos#940), and
 * prints where each half goes. See the worker's README.
 *
 *   pnpm tsx workers/content-import/scripts/generateServiceKey.ts <keyId> <serviceId>
 */
import { generateKeyPairSync } from "node:crypto";

const [keyId, serviceId] = process.argv.slice(2);
if (!keyId || !serviceId) {
  console.error(
    "Usage: generateServiceKey.ts <keyId> <serviceId>\n" +
      "keyId names this key in CasualOS's config, e.g. seed-bible-alpha-2026-12.\n" +
      "serviceId owns the studio accounts this key reaches, e.g. seed-bible-alpha.\n" +
      "Give each environment its own serviceId, and never change one once it's in use."
  );
  process.exit(1);
}

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const base64 = (base64Url: string) =>
  Buffer.from(base64Url, "base64url").toString("base64");
const seed = base64(privateKey.export({ format: "jwk" }).d!);
const publicKeyV1 = `vPK1.${base64(publicKey.export({ format: "jwk" }).x!)}`;

console.log(`For one worker environment (make a separate key for each):

  wrangler secret put SERVICE_KEY_ID --env <alpha|production>
    and enter: ${keyId}
  wrangler secret put SERVICE_PRIVATE_KEY --env <alpha|production>
    and enter: ${seed}

Keep the private key only there. Add this to serviceAccounts.keys in that
environment's CasualOS server config:

${JSON.stringify({ keyId, serviceId, publicKey: publicKeyV1 }, null, 2)}
`);
