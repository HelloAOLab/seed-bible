/**
 * Makes the CasualOS service account that sends push notifications, and
 * prints its user id, for `NOTIFIER_USER_ID`. Run it once per environment,
 * after the key's public half is in CasualOS's config: every run makes
 * another account, and people who turned push on allowed one by its id. See
 * docs/notifications.md §7.4.
 *
 * Reads `NOTIFIER_SERVICE_KEY_ID` and `NOTIFIER_SERVICE_PRIVATE_KEY`, and the
 * relay's optional settings, from the environment.
 *
 *   pnpm tsx script/create-notifier-account.ts
 */
import { readServiceKey } from "../server/notifications";
import { signServiceRequest } from "../server/serviceAccount";

const PROCEDURE = "createServiceAccount";

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const env = process.env;
if (env.NOTIFIER_USER_ID?.trim()) {
  fail(
    "NOTIFIER_USER_ID is already set, so there's an account to use. Unset it to make another."
  );
}
const keyId = env.NOTIFIER_SERVICE_KEY_ID?.trim();
const privateKey = env.NOTIFIER_SERVICE_PRIVATE_KEY?.trim();
if (!keyId || !privateKey) {
  fail("Set NOTIFIER_SERVICE_KEY_ID and NOTIFIER_SERVICE_PRIVATE_KEY.");
}
const endpoint = (
  env.CASUALOS_AUTH_ENDPOINT?.trim() || "https://auth.seedbible.org"
).replace(/\/+$/, "");
const key = readServiceKey(
  keyId,
  privateKey,
  env.CASUALOS_SERVICE_AUDIENCE,
  endpoint
);
if ("problem" in key) {
  fail(`${key.problem}.`);
}

const { body, headers } = signServiceRequest(
  key,
  PROCEDURE,
  { name: "Seed Bible notifications" },
  Date.now()
);
const response = await fetch(`${endpoint}/api/v3/callProcedure`, {
  method: "POST",
  headers: {
    "Content-Type": "application/json;charset=UTF-8",
    Accept: "application/json",
    Origin: env.NOTIFICATIONS_SITE_ORIGIN?.trim() || "https://seedbible.org",
    ...headers,
  },
  body,
});
const result = (await response.json().catch(() => null)) as {
  success?: boolean;
  userId?: string;
  errorCode?: string;
} | null;
if (!result?.success || !result.userId) {
  fail(
    `CasualOS didn't make the account: ${result?.errorCode ?? `HTTP ${response.status}`}`
  );
}
console.log(result.userId);
