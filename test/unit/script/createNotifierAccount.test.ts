import { execFile } from "node:child_process";
import { generateKeyPairSync, verify } from "node:crypto";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const PRIVATE_KEY = Buffer.from(
  privateKey.export({ format: "jwk" }).d!,
  "base64url"
).toString("base64");

describe("create-notifier-account", () => {
  let casualos: Server;
  let endpoint: string;
  let received: { headers: IncomingHttpHeaders; body: string }[];
  let answer: unknown;

  beforeEach(async () => {
    received = [];
    answer = { success: true, userId: "new-account" };
    casualos = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        received.push({ headers: req.headers, body });
        res.end(JSON.stringify(answer));
      });
    });
    await new Promise<void>((done) => casualos.listen(0, "127.0.0.1", done));
    endpoint = `http://127.0.0.1:${(casualos.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    casualos.closeAllConnections();
    await new Promise((done) => casualos.close(done));
  });

  const run = (env: Record<string, string> = {}) =>
    new Promise<{ code: number; stdout: string; stderr: string }>((done) => {
      execFile(
        process.execPath,
        ["--import", "tsx", resolve("script/create-notifier-account.ts")],
        {
          env: {
            PATH: process.env.PATH,
            NOTIFIER_SERVICE_KEY_ID: "push-test",
            NOTIFIER_SERVICE_PRIVATE_KEY: PRIVATE_KEY,
            CASUALOS_AUTH_ENDPOINT: endpoint,
            ...env,
          },
        },
        (error, stdout, stderr) =>
          done({ code: error ? Number(error.code) : 0, stdout, stderr })
      );
    });

  it("makes an account with a signed request and prints only its id", async () => {
    expect(await run()).toMatchObject({ code: 0, stdout: "new-account\n" });

    expect(received).toHaveLength(1);
    const { headers, body } = received[0]!;
    expect(JSON.parse(body)).toMatchObject({
      procedure: "createServiceAccount",
      input: { name: expect.any(String), requestId: expect.any(String) },
    });
    const signed = [
      "casualos-service-request-v1",
      endpoint,
      "push-test",
      "createServiceAccount",
      headers["x-casualos-timestamp"],
      body,
    ].join("\n");
    const signature = String(headers["x-casualos-signature"]);
    expect(signature).toMatch(/^vS1\./);
    expect(
      verify(
        null,
        Buffer.from(signed),
        publicKey,
        Buffer.from(signature.slice("vS1.".length), "base64")
      )
    ).toBe(true);
  });

  it("won't make a second account when one is set already", async () => {
    expect(await run({ NOTIFIER_USER_ID: "existing" })).toMatchObject({
      code: 1,
      stdout: "",
    });
    expect(received).toEqual([]);
  });

  it("says why CasualOS refused, without showing the key", async () => {
    answer = { success: false, errorCode: "invalid_signature" };
    const result = await run();
    expect(result).toMatchObject({ code: 1, stdout: "" });
    expect(result.stderr).toContain("invalid_signature");
    expect(result.stderr).not.toContain(PRIVATE_KEY);
  });
});
