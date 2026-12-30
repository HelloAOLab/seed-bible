// @vitest-environment node
import { expect, it, vi, afterEach } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createBibleMcpServer } from "../../../workers/seed-bible-mcp/src/mcp";
import {
  download,
  r2Storage,
} from "../../../workers/seed-bible-mcp/registry/cloudflare";
import { registryService } from "../../../workers/seed-bible-mcp/registry/service";
import worker from "../../../workers/seed-bible-mcp/src/worker";

afterEach(() => vi.unstubAllGlobals());

it("requires R2 preconditions for initial and competing writes", async () => {
  const put = vi.fn().mockResolvedValueOnce({}).mockResolvedValueOnce(null);
  const store = r2Storage({ get: vi.fn(), put });
  const bytes = new Uint8Array();
  await store.write("index", bytes);
  expect(put).toHaveBeenCalledWith("index", bytes, {
    onlyIf: { etagDoesNotMatch: "*" },
  });
  await expect(store.write("index", bytes, "old")).rejects.toMatchObject({
    status: 409,
  });
  expect(put).toHaveBeenCalledWith("index", bytes, {
    onlyIf: { etagMatches: "old" },
  });
});

it("keeps disabled registries inaccessible", async () => {
  expect(
    (
      await worker.fetch(
        new Request("https://seedbible.org/extension-registry/v1/catalog.json"),
        {}
      )
    ).status
  ).toBe(404);
});

it("bounds hosted downloads and rejects redirects", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 302 }))
    .mockResolvedValueOnce(new Response("12345"));
  vi.stubGlobal("fetch", fetch);
  const url = "https://example.com/bundle.js";
  await expect(download(url, 4)).rejects.toThrow(/redirect/);
  await expect(download(url, 4)).rejects.toThrow(/size limit/);
  expect(fetch).toHaveBeenCalledWith(
    new URL(url),
    expect.objectContaining({ redirect: "manual" })
  );
});

it("registers registry operations only for signed-in clients and checks each session again", async () => {
  const identify = vi
    .fn()
    .mockResolvedValue({ user: "publisher", admin: false });
  const run = vi.fn().mockResolvedValue({ submissions: [] });
  const registry = registryService(
    "https://seedbible.org",
    { read: vi.fn(), run },
    identify
  );
  for (const account of [
    undefined,
    { userId: "publisher", sessionKey: "session" },
  ]) {
    const server = createBibleMcpServer({ registry }, account);
    const client = new Client({ name: "registry-test", version: "1" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    await client.connect(b);
    try {
      const name = "extensionRegistry";
      expect(
        (await client.listTools()).tools.some((t) => t.name === name)
      ).toBe(!!account);
      if (!account) continue;
      const call = () =>
        client.callTool({ name, arguments: { command: { action: "mine" } } });
      expect((await call()).isError).toBeFalsy();
      expect(identify).toHaveBeenCalledWith("session");
      expect(run).toHaveBeenCalledWith(
        { user: "publisher", admin: false },
        { action: "mine" }
      );
      identify.mockRejectedValueOnce(Error("revoked"));
      expect((await call()).isError).toBe(true);
      expect(run).toHaveBeenCalledTimes(1);
    } finally {
      await client.close();
      await server.close();
    }
  }
});
