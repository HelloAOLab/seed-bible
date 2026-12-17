// @vitest-environment node
import { createServer } from "node:http";
import { expect, it, vi } from "vitest";
import { S3Client } from "@aws-sdk/client-s3";
import { registryHandler } from "../../../server/registry/http";
import { bucketStorage } from "../../../server/registry/storage";

const origin = "https://staging.example.org";
const path = "/extension-registry/v1/";
const config = {
  EXTENSION_REGISTRY_URL: origin + path,
  REGISTRY_PRIVATE_BUCKET: "private",
  RECORDS_ORIGIN: "https://seedbible.org",
};

it("requires a private bucket distinct from the public host and an HTTPS directory", () => {
  expect(registryHandler({})).toBeNull();
  expect(() => registryHandler({ ...config, S3_BUCKET: "private" })).toThrow(
    "hosting configuration"
  );
  for (const url of ["http://example.org" + path, origin + "/other/"])
    expect(() =>
      registryHandler({ ...config, EXTENSION_REGISTRY_URL: url })
    ).toThrow("hosting configuration");
});

it("accepts only the storefront origin for management, independently of CasualOS", async () => {
  const handler = registryHandler(config)!;
  const server = createServer((req, res) => void handler(req, res, req.url!));
  try {
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve)
    );
    const addr = server.address();
    if (!addr || typeof addr === "string") throw Error("No port");
    const url = "http://127.0.0.1:" + addr.port + path + "manage";
    const preflight = await fetch(url, {
      method: "OPTIONS",
      headers: { origin },
    });
    expect(preflight.status).toBe(200);
    expect(preflight.headers.get("Access-Control-Allow-Origin")).toBe(origin);
    const post = (site: string, content = "application/json") =>
      fetch(url, {
        method: "POST",
        headers: { origin: site, "content-type": content },
        body: "{}",
      });
    expect((await post(config.RECORDS_ORIGIN)).status).toBe(403);
    expect((await post(origin)).status).toBe(401);
    expect((await post(origin, "text/plain")).status).toBe(400);
  } finally {
    server.close();
  }
});

it("uses conditional S3 writes and maps missing objects and precondition errors", async () => {
  const send = vi.spyOn(S3Client.prototype, "send");
  try {
    const storage = bucketStorage("private");
    send.mockRejectedValueOnce(Object.assign(Error(), { name: "NoSuchKey" }));
    expect(await storage.read("index.json")).toBeNull();
    send.mockResolvedValueOnce({} as never);
    await storage.write("index.json", Buffer.from("one"));
    expect(send.mock.calls[1]![0].input).toMatchObject({ IfNoneMatch: "*" });
    send.mockRejectedValueOnce(
      Object.assign(Error(), { name: "PreconditionFailed" })
    );
    await expect(
      storage.write("index.json", Buffer.from("two"), "old")
    ).rejects.toMatchObject({ status: 409 });
    expect(send.mock.calls[2]![0].input).toMatchObject({ IfMatch: "old" });
  } finally {
    send.mockRestore();
  }
});
