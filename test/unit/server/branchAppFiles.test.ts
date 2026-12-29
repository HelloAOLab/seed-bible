import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/** Drives the real production host over HTTP, set up the way alpha is. */
describe("production host: the root branch's own app files", () => {
  let dir: string;
  let host: Server;
  let assets: Server;
  let baseUrl: string;
  const files = new Map<string, string>();
  const savedEnv = { ...process.env };

  async function listen(server: Server): Promise<string> {
    if (!server.listening) {
      await new Promise<void>((resolve) => server.once("listening", resolve));
    }
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  async function deploy(buildId: string) {
    files.set(`/branches/develop/${buildId}/sw.js`, `worker of ${buildId}`);
    files.set(
      `/branches/develop/${buildId}/branch-manifest.webmanifest`,
      `manifest of ${buildId}`
    );
    const branchDir = path.join(dir, "branches", "develop");
    await mkdir(branchDir, { recursive: true });
    await writeFile(
      path.join(branchDir, "current.json"),
      JSON.stringify({ buildId })
    );
    await fetch(`${baseUrl}/__invalidate?branch=develop`, { method: "POST" });
  }

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "branch-sw-"));
    files.clear();
    files.set("/sw.js", "worker of production");
    files.set("/manifest.webmanifest", "manifest of production");
    assets = createServer((req, res) => {
      const body = files.get(req.url ?? "");
      res.writeHead(body === undefined ? 404 : 200, {
        "content-type": "text/javascript",
        "cache-control": "no-cache",
      });
      res.end(body);
    }).listen(0);

    Object.assign(process.env, {
      STORE_BACKEND: "local",
      STORE_DIR: dir,
      ROOT_BRANCH: "develop",
      ALLOWED_SSR_BRANCHES: "develop",
      ASSET_HOST: await listen(assets),
      INVALIDATION_SECRET: "",
    });
    vi.resetModules();
    const { startProdServer } = await import("../../../server/index");
    host = startProdServer(0);
    baseUrl = await listen(host);
  });

  afterEach(async () => {
    await new Promise((resolve) => host.close(resolve));
    await new Promise((resolve) => assets.close(resolve));
    process.env = savedEnv;
    await rm(dir, { recursive: true, force: true });
  });

  it("serves the live build's worker, and the next build's right after a deploy", async () => {
    await deploy("b1");
    const first = await fetch(`${baseUrl}/branch-sw.js`);
    expect(await first.text()).toBe("worker of b1");
    expect(first.headers.get("content-type")).toContain("javascript");
    expect(first.headers.get("cache-control")).toBe("no-cache");

    await deploy("b2");
    const second = await fetch(`${baseUrl}/branch-sw.js`);
    expect(await second.text()).toBe("worker of b2");
  });

  it("serves the live build's manifest", async () => {
    await deploy("b1");

    const res = await fetch(`${baseUrl}/branch-manifest.webmanifest`);

    expect(await res.text()).toBe("manifest of b1");
  });

  it("answers 404 rather than production's worker when the build has none", async () => {
    await deploy("b1");
    files.delete("/branches/develop/b1/sw.js");

    const res = await fetch(`${baseUrl}/branch-sw.js`);

    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain("production");
  });

  it("answers 404 when the root branch has never been deployed", async () => {
    const res = await fetch(`${baseUrl}/branch-sw.js`);

    expect(res.status).toBe(404);
  });
});
