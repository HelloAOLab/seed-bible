// @vitest-environment node
import { createServer } from "node:http";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { localHandler, localStorage } from "../../../script/registry/local";
import { samples } from "../../../script/registry/samples";

it("persists local objects and rejects stale writers", async () => {
  const root = await mkdtemp(join(tmpdir(), "registry-"));
  try {
    const store = localStorage(root);
    await store.write("index.json", Buffer.from("first"));
    const initial = await localStorage(root).read("index.json");
    expect(initial?.bytes.toString()).toBe("first");
    await store.write("index.json", Buffer.from("second"), initial!.etag);
    await expect(
      store.write("index.json", Buffer.from("third"), initial!.etag)
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      store.write("index.json", Buffer.from("third"))
    ).rejects.toMatchObject({ status: 409 });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it("reviews both demo packages with isolated identities and a private journal", async () => {
  const root = await mkdtemp(join(tmpdir(), "registry-"));
  const origin = "https://127.0.0.1:8443";
  const handler = localHandler(root, origin);
  const server = createServer((req, res) => void handler(req, res, req.url!));
  try {
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve)
    );
    const addr = server.address();
    if (!addr || typeof addr === "string") throw Error("No port");
    const base = "http://127.0.0.1:" + addr.port + "/extension-registry/v1/";
    const call = (token: string, body: object, site = origin) =>
      fetch(base + "manage", {
        method: "POST",
        headers: {
          origin: site,
          authorization: "Bearer " + token,
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      });
    const review = { action: "review" };
    expect((await call("local-publisher", review)).status).toBe(403);
    expect(
      (await call("local-admin", review, "https://example.org")).status
    ).toBe(403);
    expect((await call("unknown", review)).status).toBe(401);
    await samples(root);
    for (const version of ["1.0.0", "2.0.0"]) {
      const dir = join(root, version);
      const files: Record<string, string> = {};
      for (const file of await readdir(dir))
        files[file] = (await readFile(join(dir, file))).toString("base64");
      const result = await call("local-publisher", {
        action: "submit",
        input: { category: "study", files },
      });
      expect(result.status).toBe(200);
      const queue = await (await call("local-admin", review)).json();
      const item = queue.submissions[0];
      const releaseId = item.release.releaseId;
      const url = base + "releases/" + releaseId + ".json";
      expect((await fetch(url)).status).toBe(404);
      expect(
        (
          await call("local-admin", {
            action: "approve",
            key: item.key,
            revision: queue.revision,
            releaseId,
          })
        ).status
      ).toBe(200);
      expect((await (await fetch(url)).json()).extension.meta.version).toBe(
        version
      );
      expect(
        (await (await fetch(base + "catalog.json")).json()).listings.at(-1)
          .releaseId
      ).toBe(releaseId);
    }
    expect(
      (await readdir(root)).filter((file) => file.endsWith(".json"))
    ).toHaveLength(4);
  } finally {
    server.close();
    await rm(root, { recursive: true, force: true });
  }
});
