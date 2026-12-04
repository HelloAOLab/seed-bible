import { generateKeyPairSync, verify } from "node:crypto";
import {
  createToken,
  readBuildState,
  testflightUrl,
} from "../../../mobile/scripts/waitForTestFlightBuild.mjs";

describe("createToken", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", {
    namedCurve: "P-256",
  });
  // App Store Connect hands out the key as a PKCS#8 .p8 file.
  const p8 = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const now = Date.UTC(2026, 11, 4);

  const token = createToken({
    keyId: "ABC123",
    issuerId: "issuer-uuid",
    privateKey: p8,
    now,
  });
  const [header, payload, signature] = token.split(".");
  const decode = (part: string) =>
    JSON.parse(Buffer.from(part, "base64url").toString());

  it("names the key and the App Store Connect audience", () => {
    expect(decode(header!)).toEqual({
      alg: "ES256",
      kid: "ABC123",
      typ: "JWT",
    });
    expect(decode(payload!)).toEqual({
      iss: "issuer-uuid",
      iat: now / 1000,
      // Apple refuses tokens that live longer than 20 minutes.
      exp: now / 1000 + 600,
      aud: "appstoreconnect-v1",
    });
  });

  it("is signed by the key, in JWT's raw signature format", () => {
    expect(
      verify(
        "sha256",
        Buffer.from(`${header}.${payload}`),
        { key: publicKey, dsaEncoding: "ieee-p1363" },
        Buffer.from(signature!, "base64url")
      )
    ).toBe(true);
  });
});

function buildsResponse(
  processingState: string,
  beta?: { internalBuildState?: string; externalBuildState?: string }
) {
  return {
    data: [
      {
        type: "builds",
        id: "build-1",
        attributes: { version: "42", processingState },
        relationships: {
          buildBetaDetail: { data: { type: "buildBetaDetails", id: "beta-1" } },
        },
      },
    ],
    included: beta
      ? [{ type: "buildBetaDetails", id: "beta-1", attributes: beta }]
      : [],
  };
}

describe("readBuildState", () => {
  it("waits while the upload isn't listed yet", () => {
    expect(readBuildState({ data: [] }).state).toBe("waiting");
  });

  it("waits while Apple is processing the build", () => {
    expect(
      readBuildState(
        buildsResponse("PROCESSING", { internalBuildState: "PROCESSING" })
      )
    ).toEqual({
      state: "waiting",
      detail: "processing PROCESSING, TestFlight PROCESSING",
    });
  });

  it("waits while the build is processed but not yet given to testers", () => {
    expect(
      readBuildState(
        buildsResponse("VALID", {
          internalBuildState: "READY_FOR_BETA_TESTING",
        })
      ).state
    ).toBe("waiting");
  });

  it("is ready once internal testers can install it", () => {
    expect(
      readBuildState(
        buildsResponse("VALID", { internalBuildState: "IN_BETA_TESTING" })
      ).state
    ).toBe("ready");
  });

  it("is ready once external testers can install it", () => {
    expect(
      readBuildState(
        buildsResponse("VALID", {
          internalBuildState: "READY_FOR_BETA_TESTING",
          externalBuildState: "IN_BETA_TESTING",
        })
      ).state
    ).toBe("ready");
  });

  it.each(["FAILED", "INVALID"])("fails when processing ends %s", (state) => {
    expect(readBuildState(buildsResponse(state)).state).toBe("failed");
  });

  it("fails, explaining why, when export compliance is missing", () => {
    const status = readBuildState(
      buildsResponse("VALID", {
        internalBuildState: "MISSING_EXPORT_COMPLIANCE",
      })
    );
    expect(status.state).toBe("failed");
    expect(status.detail).toContain("ITSAppUsesNonExemptEncryption");
  });
});

describe("testflightUrl", () => {
  it("opens the app's page in TestFlight", () => {
    expect(testflightUrl("123456789")).toBe(
      "itms-beta://beta.itunes.apple.com/v1/app/123456789"
    );
  });
});
