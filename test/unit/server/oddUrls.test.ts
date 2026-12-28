import { request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/**
 * Drives the real production host with addresses the URL parser rejects or
 * reads as naming another host. The server handles requests for everyone, so
 * none of them may go unanswered or take it down.
 */
const BUNDLE = `
export async function render(opts) {
  return { html: "rendered " + opts.path };
}
`;

describe("production host: malformed and double-slash addresses", () => {
  let dir: string;
  let server: Server;
  const savedEnv = { ...process.env };

  /** Sends `target` exactly as given, where `fetch` would tidy it first. */
  function get(
    target: string
  ): Promise<{ status: number; location: string | undefined; body: string }> {
    return new Promise((resolve, reject) => {
      const req = httpRequest(
        {
          host: "127.0.0.1",
          port: (server.address() as AddressInfo).port,
          path: target,
          timeout: 2_000,
        },
        (res) => {
          let body = "";
          res.setEncoding("utf8");
          res.on("data", (chunk: string) => (body += chunk));
          res.on("end", () =>
            resolve({
              status: res.statusCode ?? 0,
              location: res.headers.location,
              body,
            })
          );
        }
      );
      req.on("timeout", () => req.destroy(new Error(`${target}: no answer`)));
      req.on("error", reject);
      req.end();
    });
  }

  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "odd-urls-"));
    const branchDir = path.join(dir, "branches", "main");
    await mkdir(path.join(branchDir, "b1"), { recursive: true });
    await writeFile(path.join(branchDir, "b1", "server.mjs"), BUNDLE);
    await writeFile(path.join(branchDir, "b1", "index.html"), "html");
    await writeFile(
      path.join(branchDir, "current.json"),
      JSON.stringify({ buildId: "b1" })
    );
    Object.assign(process.env, {
      STORE_BACKEND: "local",
      STORE_DIR: dir,
      ROOT_BRANCH: "main",
      ALLOWED_SSR_BRANCHES: "main",
      DEFAULT_SSR_BRANCH: "",
      ASSET_HOST: "",
      PRIMARY_HOSTS: "",
      INVALIDATION_SECRET: "",
    });
    vi.resetModules();
    const { startProdServer } = await import("../../../server/index");
    server = startProdServer(0);
    await new Promise<void>((resolve) => server.once("listening", resolve));
  });

  afterAll(async () => {
    // Stops the build's worker.
    await get("/__invalidate?branch=main");
    await new Promise((resolve) => server.close(resolve));
    process.env = savedEnv;
    await rm(dir, { recursive: true, force: true });
  });

  it.each([
    ["//", "/"],
    ["///", "/"],
    ["//?lang=es", "/?lang=es"],
    ["//en/AAB/john/3?verse=16", "/en/AAB/john/3?verse=16"],
    // Browsers read a backslash as a slash.
    ["/\\evil.test/page", "/evil.test/page"],
    // The parser drops the "." and leaves a path starting with "//".
    ["/.//evil.test/page", "/evil.test/page"],
  ])("redirects %s to %s on the same site", async (target, location) => {
    expect(await get(target)).toMatchObject({ status: 308, location });
  });

  it("answers 400 to an address that can't be parsed at all", async () => {
    expect((await get("http://[")).status).toBe(400);
  });

  it("answers 404 to a branch or build with a broken percent-escape", async () => {
    expect((await get("/b/%zz")).status).toBe(404);
    expect((await get("/b/main/%zz")).status).toBe(404);
  });

  it("leaves double slashes later in the address alone", async () => {
    const page = await get("/en//john?next=//x");
    expect(page).toMatchObject({
      status: 200,
      body: "rendered /en//john?next=//x",
    });
  });
});
