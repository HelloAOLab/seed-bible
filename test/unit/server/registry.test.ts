// @vitest-environment node
import { nativeRuntime } from "../../../script/registry/native";
import { createHash } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { formatV1SessionKey } from "@casual-simulation/aux-common/records/AuthUtils";
import { createRegistry } from "../../../workers/seed-bible-mcp/registry/registry";
import { records } from "../../../workers/seed-bible-mcp/registry/records";
import {
  conflict,
  type Storage,
} from "../../../workers/seed-bible-mcp/registry/storage";
import { ADMIN_STUDIO_ID } from "../../../packages/seed-bible/seed-bible/managers/AdminManager";
import {
  parseRegistryCatalog,
  registryBundlePath,
  verifyRegistryRelease,
} from "../../../packages/seed-bible/seed-bible/managers/extensionRegistrySchema";
import type { ReviewQueue } from "../../../packages/seed-bible/seed-bible/registry/contracts";
const base = "https://seedbible.org/extension-registry/v1/";
const author = { user: "author", admin: false },
  other = { user: "other", admin: false },
  admin = { user: "admin", admin: true };
function upload(version = "1", access: Record<string, unknown> = {}) {
  const js = Buffer.from("throw Error('must never execute') // " + version);
  const meta = {
    id: "guide",
    version,
    translations: { en: { title: "Guide", description: "Maps" } },
    integrity: "sha384-" + createHash("sha384").update(js).digest("base64"),
    permissions: ["reading:position"],
    ...access,
  };
  const manifest = { id: meta.id, extensions: [{ url: "./guide.js", meta }] };
  return {
    action: "submit",
    input: {
      category: "visual",
      files: {
        "extension-set.json": Buffer.from(JSON.stringify(manifest)).toString(
          "base64"
        ),
        "guide.js": js.toString("base64"),
      },
    },
  };
}
function setup() {
  let etag = 0;
  const objects = new Map<string, { bytes: Uint8Array; etag: string }>();
  const store: Storage = {
    async read(key) {
      return objects.get(key) ?? null;
    },
    async write(key, bytes, expected) {
      if (objects.get(key)?.etag !== expected) conflict();
      objects.set(key, { bytes, etag: String(++etag) });
    },
  };
  const journal = vi.fn(async () => "event-" + etag);
  const registry = createRegistry(base, store, journal, nativeRuntime);
  const catalog = async () =>
    parseRegistryCatalog(
      JSON.parse(Buffer.from(await registry.read("catalog.json")).toString())
    )!.listings;
  const submit = async (version = "1", access?: Record<string, unknown>) => {
    const queue = (await registry.run(
      author,
      upload(version, access)
    )) as ReviewQueue;
    const item = queue.submissions[0]!;
    const path = registryBundlePath(item.release.extension.meta.integrity);
    return {
      item,
      path,
      cmd: {
        revision: queue.revision,
        releaseId: item.release.releaseId,
        key: item.key,
        action: "approve",
      },
    };
  };
  return { ...registry, objects, store, journal, catalog, submit };
}
afterEach(() => vi.unstubAllGlobals());
const maps = "https://maps.example.org";
const tours = "https://tours.example.org";
const websites = (...embedOrigins: string[]) => ({
  permissions: ["embed:external"],
  embedOrigins,
});

it.each([
  websites(),
  websites("https://*.example.org"),
  websites("https://example.org/path"),
  { embedOrigins: [maps] },
  {
    permissions: [],
    optionalPermissions: ["embed:external"],
    embedOrigins: [maps],
  },
])(
  "refuses invalid website declarations before storing a submission %j",
  async (access) => {
    const r = setup();
    await expect(r.run(author, upload("1", access))).rejects.toThrow(
      /website origins/
    );
    expect(await r.run(admin, { action: "review" })).toMatchObject({
      submissions: [],
    });
    expect(r.journal).not.toHaveBeenCalled();
  }
);

it("keeps an origin-only change private until approval and preserves both releases", async () => {
  const r = setup();
  const first = await r.submit("1", websites(maps));
  await r.run(admin, first.cmd);
  const next = await r.submit("1", websites(maps, tours));
  expect(next.path).toBe(first.path);
  expect(next.cmd.releaseId).not.toBe(first.cmd.releaseId);
  const path = "releases/" + next.cmd.releaseId + ".json";
  await expect(r.read(path)).rejects.toMatchObject({ status: 404 });
  expect(await r.run(other, { action: "mine" })).toMatchObject({
    submissions: [],
  });
  expect((await r.catalog()).at(-1)).toEqual(first.item.listing);
  const queue = (await r.run(admin, { action: "review" })) as ReviewQueue;
  expect(queue.submissions[0]?.release.extension.meta).toMatchObject(
    websites(maps, tours)
  );
  const preview = await r.read(path, { caller: admin, key: next.item.key });
  await expect(
    r.run(admin, { ...next.cmd, releaseId: first.cmd.releaseId })
  ).rejects.toMatchObject({ status: 409 });
  await r.run(admin, next.cmd);
  expect(await r.read(path)).toEqual(preview);
  for (const { item, cmd } of [first, next]) {
    const archived = JSON.parse(
      Buffer.from(
        await r.read("releases/" + cmd.releaseId + ".json")
      ).toString()
    );
    expect(archived).toEqual(item.release);
    expect(await verifyRegistryRelease(archived)).toBe(true);
  }
});

it("requires new hosted proof when only the website changes", async () => {
  const r = setup();
  const input = (site: string) => ({
    ...upload("1", websites(site)).input,
    source: "https://example.org/guide/extension-set.json",
  });
  await r.run(author, { action: "proof", input: input(maps) });
  await expect(
    r.run(author, { action: "submit", input: input(tours) })
  ).rejects.toThrow("proof");
});

it("keeps submissions private and serves the reviewed snapshot through unlisting and rollback", async () => {
  const r = setup();
  const { path, cmd, item } = await r.submit();
  const initial = await r.catalog();
  expect(initial.filter((x) => x.editorial.feature).map((x) => x.id)).toEqual([
    "bible-stack",
    "find-the-verse-extension",
  ]);
  expect(await r.run(other, { action: "mine" })).toMatchObject({
    submissions: [],
  });
  await expect(r.run(author, { action: "review" })).rejects.toMatchObject({
    status: 403,
  });
  await expect(r.run({ ...author, admin: true }, cmd)).rejects.toMatchObject({
    status: 403,
  });
  await expect(r.read(path)).rejects.toMatchObject({ status: 404 });
  await expect(
    r.read(path, { caller: other, key: item.key })
  ).rejects.toMatchObject({ status: 403 });
  const bytes = await r.read(path, { caller: admin, key: item.key });
  await expect(
    r.run(admin, { ...cmd, releaseId: "forged" })
  ).rejects.toMatchObject({ status: 409 });
  await r.run(admin, cmd);
  expect(await r.read(path)).toEqual(bytes);
  expect((await r.catalog()).at(-1)).toEqual(item.listing);
  const manifest = JSON.parse(
    Buffer.from(await r.read("releases/" + cmd.releaseId + ".json")).toString()
  );
  expect(await verifyRegistryRelease(manifest)).toBe(true);
  const update = await r.submit("2");
  expect((await r.catalog()).at(-1)).toEqual(item.listing);
  const approved = (await r.run(admin, update.cmd)) as ReviewQueue;
  await expect(
    r.run(
      { ...author, admin: true },
      { ...cmd, action: "restore", revision: approved.revision }
    )
  ).rejects.toMatchObject({ status: 403 });
  const rollback = (await r.run(admin, {
    ...cmd,
    action: "restore",
    revision: approved.revision,
  })) as ReviewQueue;
  expect((await r.catalog()).at(-1)).toEqual(item.listing);
  await r.run(admin, {
    action: "curate",
    id: item.listing.id,
    listed: false,
    category: "study",
    revision: rollback.revision,
  });
  expect(await r.catalog()).toEqual(initial);
  expect(await r.read(path)).toEqual(bytes);
  expect(await r.read(update.path)).toBeDefined();
});
it("allows resubmission and restricts feedback to the authenticated publisher", async () => {
  const r = setup();
  const { cmd } = await r.submit();
  await r.run(admin, {
    ...cmd,
    action: "reject",
    feedback: "Use a local icon",
  });
  expect(JSON.stringify(await r.run(author, { action: "mine" }))).toContain(
    "Use a local icon"
  );
  expect(JSON.stringify(await r.run(other, { action: "mine" }))).not.toContain(
    "Use a local icon"
  );
  expect(JSON.stringify(await r.catalog())).not.toContain("Use a local icon");
  const { cmd: next } = await r.submit();
  await expect(
    r.run(other, { ...next, action: "withdraw" })
  ).rejects.toMatchObject({ status: 403 });
  await r.run(author, { ...next, action: "withdraw" });
  await expect(r.run(admin, next)).rejects.toMatchObject({ status: 409 });
});
it("serializes concurrent decisions and keeps the prior catalog on a failed private write", async () => {
  const r = setup();
  const { cmd, path } = await r.submit();
  r.journal.mockRejectedValueOnce(Error("offline"));
  await expect(r.run(admin, cmd)).rejects.toThrow("offline");
  await expect(r.read(path)).rejects.toMatchObject({ status: 404 });
  const results = await Promise.allSettled([
    r.run(admin, cmd),
    r.run(admin, { ...cmd, action: "reject", feedback: "Please revise" }),
  ]);
  expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  expect(results.find((x) => x.status === "rejected")).toMatchObject({
    reason: { status: 409 },
  });
});
it("detects archive substitution before approval", async () => {
  const r = setup();
  const { cmd, path } = await r.submit();
  r.objects.get(path)!.bytes = Buffer.from("different");
  await expect(r.run(admin, cmd)).rejects.toThrow("snapshot");
  await expect(r.read(path)).rejects.toMatchObject({ status: 404 });
});
it("binds hosted proof to the account and candidate and isolates upload namespaces", async () => {
  const r = setup();
  const input = {
    ...upload().input,
    source: "https://example.org/guide/extension-set.json",
  };
  await r.run(author, { action: "proof", input });
  await expect(r.run(other, { action: "submit", input })).rejects.toThrow(
    "proof"
  );
  await expect(
    r.run(author, {
      action: "submit",
      input: { ...input, files: upload("2").input.files },
    })
  ).rejects.toThrow("proof");
  const { item } = await r.submit();
  const next = (await r.run(other, upload())) as ReviewQueue;
  expect(next.submissions[0]!.listing.id).not.toEqual(item.listing.id);
});
it("requires a live session and the admin role, never mere studio membership", async () => {
  const fn = vi.fn();
  vi.stubGlobal("fetch", fn);
  const token = formatV1SessionKey(
    "reader",
    "session",
    "secret",
    Date.now() + 60000
  );
  const auth = records({});
  fn.mockResolvedValueOnce(
    Response.json(
      { success: false, errorCode: "session_expired" },
      { status: 401 }
    )
  );
  await expect(auth.identify(token)).rejects.toMatchObject({ status: 401 });
  for (const response of [
    Response.json({ success: false, errorCode: "server_error" }),
    new Response("<html>", { status: 502 }),
    Response.json({ success: true, studios: [] }, { status: 500 }),
  ]) {
    fn.mockResolvedValueOnce(response);
    await expect(auth.identify(token)).rejects.toMatchObject({ status: 503 });
  }
  for (const role of ["member", "admin"]) {
    fn.mockResolvedValueOnce(
      Response.json({
        success: true,
        studios: [{ studioId: ADMIN_STUDIO_ID, role }],
      })
    );
    expect(await auth.identify(token)).toEqual({
      user: "reader",
      admin: role === "admin",
    });
  }
});
it("writes private decision events using a short-lived service session", async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        success: true,
        sessionKey: "writer",
        expireTimeMs: Date.now() + 3600000,
      })
    )
    .mockResolvedValueOnce(Response.json({ success: true }))
    .mockResolvedValueOnce(Response.json({ success: true }));
  vi.stubGlobal("fetch", request);
  const auth = records({
    REGISTRY_KEY_ID: "id",
    REGISTRY_SERVICE_USER: "audit",
    REGISTRY_SIGNING_KEY: Buffer.alloc(32, 1).toString("base64"),
  });
  const address = await auth.journal({ action: "reject", feedback: "private" });
  await auth.journal({ action: "submit" });
  expect(request).toHaveBeenCalledTimes(3);
  const signed = request.mock.calls[0]![1];
  expect(signed.headers["X-CasualOS-Signature"]).toMatch(/^vS1\./);
  expect(JSON.parse(signed.body)).toMatchObject({
    procedure: "issueServiceAccountSession",
    input: { userId: "audit" },
  });
  const write = request.mock.calls[1]![1];
  expect(write.headers.authorization).toBe("Bearer writer");
  expect(JSON.parse(write.body)).toMatchObject({
    procedure: "recordData",
    input: {
      address,
      recordKey: "audit",
      markers: ["private"],
      data: { feedback: "private" },
    },
  });
});
it("edits localized built-in placement and refuses rank collisions", async () => {
  const r = setup();
  const cmd = {
    action: "curate",
    id: "bible-stack",
    listed: true,
    revision: 0,
    category: "study",
    feature: { rank: 2, copy: { en: "Books", es: "Libros" } },
  };
  await expect(r.run(admin, cmd)).rejects.toThrow("rank");
  await expect(r.run(admin, { ...cmd, listed: false })).rejects.toThrow("rank");
  await r.run(admin, { ...cmd, feature: { ...cmd.feature, rank: 3 } });
  expect((await r.catalog())[0]?.editorial).toMatchObject({
    category: "study",
    feature: { rank: 3, copy: cmd.feature.copy },
  });
});

it("keeps pending decisions valid across proof replacement and expires stale proofs", async () => {
  const r = setup();
  const { cmd } = await r.submit();
  const input = {
    ...upload().input,
    source: "https://example.org/guide/extension-set.json",
  };
  const proof = { action: "proof", input };
  const first = await r.run(other, proof);
  const next = await r.run(other, proof);
  expect(first).not.toEqual(next);
  await r.run(admin, cmd);
  expect(r.journal).toHaveBeenCalledTimes(2);
  const clock = vi
    .spyOn(Date, "now")
    .mockReturnValue(Date.now() + 15 * 60 * 1000 + 1);
  try {
    await expect(r.run(other, { action: "submit", input })).rejects.toThrow(
      "proof"
    );
  } finally {
    clock.mockRestore();
  }
});

it("limits pending submissions per publisher", async () => {
  const r = setup();
  for (let i = 0; i < 6; i++) {
    const cmd = upload();
    const files = cmd.input.files;
    files["extension-set.json"] = Buffer.from(
      Buffer.from(files["extension-set.json"], "base64")
        .toString()
        .replaceAll('"guide"', '"guide-' + i + '"')
    ).toString("base64");
    if (i < 5) await r.run(author, cmd);
    else {
      await expect(r.run(author, cmd)).rejects.toThrow(/withdraw/);
      await r.run(other, cmd);
    }
  }
});

it("discards a failed journal session and refuses a missing expiry", async () => {
  const issue = {
    success: true,
    sessionKey: "first",
    expireTimeMs: Date.now() + 3600000,
  };
  const request = vi.fn();
  for (const result of [
    { success: true, sessionKey: "missing" },
    issue,
    { success: false, errorCode: "invalid_key" },
    { ...issue, sessionKey: "fresh" },
    { success: true },
  ])
    request.mockResolvedValueOnce(Response.json(result));
  vi.stubGlobal("fetch", request);
  const auth = records({
    REGISTRY_KEY_ID: "id",
    REGISTRY_SERVICE_USER: "audit",
    REGISTRY_SIGNING_KEY: Buffer.alloc(32, 1).toString("base64"),
  });
  await expect(auth.journal({})).rejects.toThrow("writer unavailable");
  await expect(auth.journal({})).rejects.toThrow("record write failed");
  await auth.journal({});
  expect(request.mock.calls[4]![1].headers.authorization).toBe("Bearer fresh");
});

it("adds and removes curated PNG artwork while retaining the archived image", async () => {
  const r = setup();
  const initial = await r.catalog();
  const artwork = initial[0]!.editorial.feature!.artwork.slice(base.length);
  const png = Buffer.from(await r.read(artwork)).toString("base64");
  const change = {
    action: "curate",
    id: "scripture-map",
    category: "visual",
    listed: true,
  };
  const queue = (await r.run(admin, {
    ...change,
    revision: 0,
    feature: { rank: 3, copy: { en: "Map" }, png },
  })) as ReviewQueue;
  expect(
    queue.listings.find((x) => x.id === change.id)?.editorial.feature?.artwork
  ).toBe(base + artwork);
  await r.run(admin, { ...change, revision: queue.revision });
  expect(
    (await r.catalog()).find((x) => x.id === change.id)?.editorial.feature
  ).toBeUndefined();
  expect(await r.read(artwork)).toBeDefined();
});
