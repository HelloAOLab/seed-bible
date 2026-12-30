// @vitest-environment node
import { it, expect, vi, afterEach } from "vitest";
import { formatV1SessionKey } from "@casual-simulation/aux-common/records/AuthUtils";
import { ADMIN_STUDIO_ID } from "../../../packages/seed-bible/seed-bible/managers/AdminManager";
import worker, {
  RegistryWriter,
  type Env,
} from "../../../workers/seed-bible-mcp/src/worker";
import { registryClient } from "../../../workers/seed-bible-mcp/registry/writer";
import { recordsStorage } from "../../../workers/seed-bible-mcp/registry/recordsStorage";

afterEach(() => vi.unstubAllGlobals());
const origin = "https://seedbible.org";
const base = origin + "/extension-registry/v1/";
function fixture() {
  const data = new Map<string, unknown>();
  const files = new Map<string, ArrayBuffer>();
  const transfers: string[] = [];
  const writes: string[] = [];
  const env: Env = {
    REGISTRY_SERVICE_USER: "registry",
    REGISTRY_KEY_ID: "writer",
    REGISTRY_SIGNING_KEY: Buffer.alloc(32, 1).toString("base64"),
    REGISTRY_IMAGES: { info: vi.fn(), input: vi.fn() },
  };
  const writer = new RegistryWriter({}, env);
  env.REGISTRY_WRITER = { idFromName: (name) => name, get: () => writer };
  vi.stubGlobal("REGISTRY_ARTWORK", {
    "bible-stack.svg": "AQ==",
    "find-the-verse-extension.svg": "Ag==",
  });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const request = new Request(url, init);
    if (url.startsWith("https://files.example.org/")) {
      expect(request.headers.has("authorization")).toBe(false);
      transfers.push(request.method);
      if (request.method === "PUT") {
        files.set(url, await request.arrayBuffer());
        return new Response(null);
      }
      return new Response(files.get(url));
    }
    const { procedure, input } = await request.json();
    const ok = (value: object = {}) =>
      Response.json({ success: true, ...value });
    if (procedure === "issueServiceAccountSession")
      return ok({ sessionKey: "service", expireTimeMs: Date.now() + 360000 });
    if (procedure === "listStudios")
      return ok({ studios: [{ studioId: ADMIN_STUDIO_ID, role: "admin" }] });
    expect(request.headers.get("authorization")).toBe("Bearer service");
    expect(input.recordName ?? input.recordKey).toBe("registry");
    if (procedure === "getData")
      return data.has(input.address)
        ? ok({ data: data.get(input.address) })
        : Response.json({ success: false, errorCode: "data_not_found" });
    if (procedure === "recordData") {
      expect(input.markers).toEqual(["private"]);
      writes.push(input.address);
      data.set(input.address, input.data);
      return ok();
    }
    if (procedure === "recordFile") {
      expect(input.markers).toEqual(["private"]);
      return ok({
        fileName: input.fileSha256Hex,
        uploadUrl: "https://files.example.org/" + input.fileSha256Hex,
        uploadMethod: "PUT",
        uploadHeaders: {},
      });
    }
    if (procedure === "getFile")
      return ok({
        requestUrl: "https://files.example.org/" + input.fileName,
        requestMethod: "GET",
        requestHeaders: {},
      });
    throw Error("Unexpected procedure");
  });
  return { env, files, transfers, writes, data };
}

it("serializes first use, serves only published files and checks their contents", async () => {
  const { env, files, transfers, writes } = fixture();
  const get = (path: string) => worker.fetch(new Request(base + path), env);
  const responses = await Promise.all([
    get("catalog.json"),
    get("catalog.json"),
  ]);
  expect(responses.map((r) => r.status)).toEqual([200, 200]);
  expect(writes.filter((key) => key === "registry/v1/index.json")).toHaveLength(
    1
  );
  const catalog = await responses[0]!.json();
  const path = catalog.listings[0].editorial.feature.artwork.slice(base.length);
  expect((await get("index.json")).status).toBe(404);
  expect((await get(path)).status).toBe(200);
  expect(transfers).toEqual(["PUT", "PUT", "GET"]);
  for (const name of files.keys()) files.set(name, new Uint8Array([8]).buffer);
  expect((await get(path)).status).toBe(503);
});

it("queues MCP and browser decisions against the same revision", async () => {
  const { env, writes } = fixture();
  const client = registryClient(env)!;
  const key = formatV1SessionKey("reviewer", "session", "secret", null);
  const change = {
    action: "curate",
    revision: 0,
    id: "bible-stack",
    category: "study",
    listed: false,
  };
  const browser = new Request(base + "manage", {
    method: "POST",
    headers: {
      origin,
      authorization: "Bearer " + key,
      "content-type": "application/json",
    },
    body: JSON.stringify(change),
  });
  const [a, b] = await Promise.all([
    client.execute(key, change).then(
      () => 200,
      (e) => e.status
    ),
    worker.fetch(browser, env).then((r) => r.status),
  ]);
  expect([a, b].sort()).toEqual([200, 409]);
  expect(writes.filter((key) => key === "registry/v1/index.json")).toHaveLength(
    2
  );
});

it("never treats unavailable private records as an empty registry", async () => {
  const save = vi.fn();
  const store = recordsStorage(
    "registry",
    async () => ({ success: false, errorCode: "not_authorized" }),
    save
  );
  await expect(store.read("index.json")).rejects.toThrow();
  await expect(store.write("index.json", new Uint8Array())).rejects.toThrow();
  expect(save).not.toHaveBeenCalled();
});

it("recovers an uploaded file after an interrupted reference write without storing signed URLs", async () => {
  const save = vi.fn();
  const store = recordsStorage(
    "private",
    async (procedure) =>
      procedure === "getData"
        ? { success: false, errorCode: "data_not_found" }
        : {
            success: false,
            errorCode: "file_already_exists",
            existingFileName: "snapshot.bin",
            existingFileUrl: "https://files.example.org/private?signature=test",
          },
    save
  );
  await store.write("bundles/test.js", new Uint8Array([1]));
  expect(save).toHaveBeenCalledWith("registry/v1/bundles/test.js", {
    fileName: "snapshot.bin",
    sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
    size: 1,
  });
});
