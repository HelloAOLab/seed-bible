import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

const TIMEOUT_MS = 300;

type Responder = (res: ServerResponse) => void;

/** A stand-in S3 endpoint whose behaviour each test sets. */
async function startFakeS3(respond: Responder) {
  const openResponses = new Set<ServerResponse>();
  const server: Server = createServer((_req, res) => {
    openResponses.add(res);
    res.on("close", () => openResponses.delete(res));
    respond(res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    endpoint: `http://127.0.0.1:${port}`,
    close: async () => {
      for (const res of openResponses) res.destroy();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

async function makeStore(endpoint: string) {
  // The timeout is read when the module loads.
  vi.stubEnv("S3_TIMEOUT_MS", String(TIMEOUT_MS));
  vi.resetModules();
  const { S3Store } = await import("../../../server/store");
  return new S3Store("bucket", {
    endpoint,
    region: "us-east-1",
    forcePathStyle: true,
    credentials: { accessKeyId: "test", secretAccessKey: "test" },
    // One attempt, so the test measures a single timeout rather than retries.
    maxAttempts: 1,
  });
}

describe("S3Store", () => {
  let fake: Awaited<ReturnType<typeof startFakeS3>> | undefined;

  afterEach(async () => {
    vi.unstubAllEnvs();
    await fake?.close();
    fake = undefined;
  });

  it("reads a branch pointer", async () => {
    fake = await startFakeS3((res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ buildId: "build-1" }));
    });
    const store = await makeStore(fake.endpoint);

    await expect(store.readPointer("main")).resolves.toEqual({
      buildId: "build-1",
    });
  });

  it("fails a read whose response never starts, instead of hanging", async () => {
    fake = await startFakeS3(() => {
      // Accept the request and never answer.
    });
    const store = await makeStore(fake.endpoint);

    const started = performance.now();
    await expect(store.readPointer("main")).rejects.toMatchObject({
      name: "TimeoutError",
    });
    expect(performance.now() - started).toBeLessThan(TIMEOUT_MS * 10);
  }, 5_000);

  it("fails a read whose body stops arriving partway, instead of hanging", async () => {
    fake = await startFakeS3((res) => {
      res.writeHead(200, {
        "content-type": "application/json",
        "content-length": "100",
      });
      res.write('{"buildId":');
      // ...and the rest never comes.
    });
    const store = await makeStore(fake.endpoint);

    // The idle timer destroys the socket, so this surfaces from the body
    // stream as an abort rather than as a TimeoutError.
    const started = performance.now();
    await expect(store.readPointer("main")).rejects.toThrow();
    expect(performance.now() - started).toBeLessThan(TIMEOUT_MS * 10);
  }, 5_000);
});
