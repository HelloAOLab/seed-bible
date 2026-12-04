// Waits until a build uploaded to App Store Connect can be installed from
// TestFlight, then writes the file the iOS test builds read to find out about
// newer builds (`standalone/nativeTestBuildUpdates.ts`).
//
// An upload only reaches testers after Apple has processed it, which usually
// takes 5–30 minutes. Announcing the build any earlier would send testers to
// TestFlight before there's anything new there.
//
// Usage:
//   node waitForTestFlightBuild.mjs --bundle-id org.seedbible.app \
//     --build 42 --version 1.21.0 --out feed.json [--timeout-minutes 45]
//
// Reads the App Store Connect API key from APP_STORE_CONNECT_API_KEY_ID,
// APP_STORE_CONNECT_API_ISSUER_ID and APP_STORE_CONNECT_API_KEY (the .p8
// file's contents). Writes the file only once the build is installable. Exits
// with an error if Apple rejects the build, and with a warning (but
// successfully, without writing the file) if it's still not ready in time.

import { createPrivateKey, sign } from "node:crypto";
import { writeFileSync } from "node:fs";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const API = "https://api.appstoreconnect.apple.com";
const POLL_INTERVAL_MS = 60_000;

const base64url = (value) => Buffer.from(value).toString("base64url");

/**
 * A short-lived App Store Connect API token. Apple refuses tokens that live
 * longer than 20 minutes, so a new one is made for every request.
 */
export function createToken({ keyId, issuerId, privateKey, now = Date.now() }) {
  const issuedAt = Math.floor(now / 1000);
  const header = base64url(
    JSON.stringify({ alg: "ES256", kid: keyId, typ: "JWT" })
  );
  const payload = base64url(
    JSON.stringify({
      iss: issuerId,
      iat: issuedAt,
      exp: issuedAt + 10 * 60,
      aud: "appstoreconnect-v1",
    })
  );
  const signature = sign("sha256", Buffer.from(`${header}.${payload}`), {
    key: createPrivateKey(privateKey),
    // JWTs carry the raw r‖s pair, not Node's default DER encoding.
    dsaEncoding: "ieee-p1363",
  });
  return `${header}.${payload}.${signature.toString("base64url")}`;
}

/**
 * Reads where a build is from a `GET /v1/builds?include=buildBetaDetail`
 * response: "ready" once testers can install it, "failed" when it never will
 * be without someone stepping in, and "waiting" otherwise.
 */
export function readBuildState(response) {
  const build = response?.data?.[0];
  if (!build) {
    return { state: "waiting", detail: "not listed in App Store Connect yet" };
  }
  const processing = build.attributes?.processingState;
  if (processing === "FAILED" || processing === "INVALID") {
    return {
      state: "failed",
      detail: `Apple's processing of the build ended as ${processing}.`,
    };
  }
  const betaId = build.relationships?.buildBetaDetail?.data?.id;
  const beta = (response.included ?? []).find(
    (item) => item.type === "buildBetaDetails" && item.id === betaId
  )?.attributes;
  const internal = beta?.internalBuildState;
  const external = beta?.externalBuildState;
  if (internal === "IN_BETA_TESTING" || external === "IN_BETA_TESTING") {
    return { state: "ready" };
  }
  if (internal === "MISSING_EXPORT_COMPLIANCE") {
    return {
      state: "failed",
      detail:
        "The build is waiting for its export compliance answers in App Store Connect. Info.plist's ITSAppUsesNonExemptEncryption should answer them; check it's still there.",
    };
  }
  if (internal === "PROCESSING_EXCEPTION" || internal === "EXPIRED") {
    return {
      state: "failed",
      detail: `TestFlight reports the build as ${internal}.`,
    };
  }
  return {
    state: "waiting",
    detail: `processing ${processing ?? "unknown"}, TestFlight ${internal ?? "unknown"}`,
  };
}

/** Opens the app's own page in the TestFlight app. */
export function testflightUrl(appId) {
  return `itms-beta://beta.itunes.apple.com/v1/app/${appId}`;
}

class ApiError extends Error {
  constructor(status, body) {
    super(`App Store Connect answered ${status}: ${body.slice(0, 500)}`);
    this.status = status;
  }
}

async function api(path, credentials) {
  const response = await fetch(`${API}${path}`, {
    headers: { authorization: `Bearer ${createToken(credentials)}` },
  });
  if (!response.ok) {
    throw new ApiError(response.status, await response.text());
  }
  return response.json();
}

async function findAppId(bundleId, credentials) {
  const params = new URLSearchParams({
    "filter[bundleId]": bundleId,
    "fields[apps]": "bundleId",
  });
  const { data } = await api(`/v1/apps?${params}`, credentials);
  const app = data.find((item) => item.attributes?.bundleId === bundleId);
  if (!app) {
    throw new Error(`No app with bundle id ${bundleId} in App Store Connect.`);
  }
  return app.id;
}

/** Temporary trouble (Apple's servers, the network) is retried; anything else stops the wait. */
const isTransient = (error) =>
  !(error instanceof ApiError) || error.status === 429 || error.status >= 500;

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 2) {
    const name = argv[i]?.replace(/^--/, "");
    if (!name || argv[i + 1] === undefined) {
      throw new Error(`Expected "--name value" pairs, got: ${argv.join(" ")}`);
    }
    args[name] = argv[i + 1];
  }
  for (const required of ["bundle-id", "build", "version", "out"]) {
    if (!args[required]) throw new Error(`Missing --${required}.`);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const credentials = {
    keyId: process.env.APP_STORE_CONNECT_API_KEY_ID,
    issuerId: process.env.APP_STORE_CONNECT_API_ISSUER_ID,
    privateKey: process.env.APP_STORE_CONNECT_API_KEY,
  };
  if (!credentials.keyId || !credentials.issuerId || !credentials.privateKey) {
    throw new Error(
      "The App Store Connect API key environment variables aren't set."
    );
  }
  const build = Number(args.build);
  const deadline = Date.now() + Number(args["timeout-minutes"] ?? 45) * 60_000;

  const appId = await findAppId(args["bundle-id"], credentials);
  const params = new URLSearchParams({
    "filter[app]": appId,
    "filter[version]": String(build),
    include: "buildBetaDetail",
    "fields[builds]": "version,processingState,buildBetaDetail",
    "fields[buildBetaDetails]": "internalBuildState,externalBuildState",
  });

  let last = "";
  for (;;) {
    let status;
    try {
      status = readBuildState(await api(`/v1/builds?${params}`, credentials));
    } catch (error) {
      if (!isTransient(error)) throw error;
      status = {
        state: "waiting",
        detail: `request failed (${error.message})`,
      };
    }

    if (status.state === "ready") {
      const feed = {
        build,
        version: args.version,
        testflightUrl: testflightUrl(appId),
        publishedAt: new Date().toISOString(),
      };
      writeFileSync(args.out, `${JSON.stringify(feed, null, 2)}\n`);
      console.log(`Build ${build} is installable from TestFlight.`);
      return;
    }
    if (status.state === "failed") {
      console.log(`::error title=TestFlight build ${build}::${status.detail}`);
      process.exitCode = 1;
      return;
    }
    if (status.detail !== last) {
      console.log(`Build ${build}: ${status.detail}`);
      last = status.detail;
    }
    if (Date.now() + POLL_INTERVAL_MS > deadline) {
      console.log(
        `::warning title=TestFlight build ${build} not announced::It still wasn't installable after ${args["timeout-minutes"] ?? 45} minutes (${status.detail}), so the app won't offer it. If it stays at READY_FOR_BETA_TESTING, add it to a tester group, or turn on automatic distribution for the internal group.`
      );
      return;
    }
    await sleep(POLL_INTERVAL_MS);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
