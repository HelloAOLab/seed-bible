// @vitest-environment node
import { nativeRuntime, downloadAsset } from "../../../script/registry/native";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { describe, it, expect, vi } from "vitest";
import sharp from "sharp";
import stringify from "@casual-simulation/fast-json-stable-stringify";
import {
  IngestionError,
  parseSubmission,
  validateImage,
  verifySource,
  verifyAssets,
} from "../../../workers/seed-bible-mcp/registry/ingest";
import { verifyRegistryRelease } from "../../../packages/seed-bible/seed-bible/managers/extensionRegistrySchema";

const { lookup, get } = vi.hoisted(() => ({ lookup: vi.fn(), get: vi.fn() }));
vi.mock("node:dns/promises", () => ({ lookup }));
vi.mock("node:https", () => ({ get }));

const source = "https://example.com/guides/extension-set.json";
const base = "https://static.example.org/registry/v1/";
const directory = "https://example.com/guides/";
const code = Buffer.from("throw new Error('submitted code must never run')");
const sha256 = (bytes: Uint8Array | string) =>
  createHash("sha256").update(bytes).digest("hex");
const sri = (bytes: Uint8Array) =>
  "sha384-" + createHash("sha384").update(bytes).digest("base64");

function fixture(bytes = code) {
  const meta = {
    id: "guide",
    version: "1",
    integrity: sri(bytes),
    translations: { en: { title: "Guide", description: "Maps" } },
    permissions: ["reading:position"],
  };
  const extension = { url: "./guide.js", meta };
  return {
    schemaVersion: 1,
    source,
    extension,
    media: {},
    editorial: { category: "visual" },
    listed: true,
  };
}

function hosted(input: ReturnType<typeof fixture>, bytes = code) {
  const { source, extension, media } = input;
  const proof = sha256(stringify({ source, extension, media }));
  const files = new Map([
    ["seed-bible-verification.txt", Buffer.from(proof + "\n")],
    [
      "extension-set.json",
      Buffer.from(
        JSON.stringify({ id: extension.meta.id, extensions: [extension] })
      ),
    ],
    ["guide.js", bytes],
  ]);
  const read = vi.fn(async (url: string) => {
    expect(url.startsWith(directory)).toBe(true);
    return files.get(url.slice(directory.length))!;
  });
  const parsed = parseSubmission(input, base);
  const verify = () => verifySource(parsed, nativeRuntime, read);
  return { files, parsed, read, verify };
}

describe("static registry ingestion", () => {
  it("binds public proof to one exact package and archives the bytes without execution", async () => {
    const original = fixture();
    const { verify, parsed } = hosted(original);
    const assets = await verify();
    const bundlePath =
      "bundles/" + createHash("sha384").update(code).digest("hex") + ".js";
    expect(assets).toEqual(new Map([[bundlePath, code]]));
    expect(parsed.release).toMatchObject({
      id: directory + "#guide",
      publisherId: directory,
      extension: {
        url: directory + "guide.js",
        meta: { id: directory + "#guide" },
      },
    });
    expect(await verifyRegistryRelease(parsed.release)).toBe(true);
    expect(parsed.listing.releaseId).toBe(parsed.release.releaseId);
    expect(original).toEqual(fixture());
  });

  it("keeps declared sites in the exact frozen manifest without rewriting the publisher's values", async () => {
    const input = fixture();
    const embedOrigins = [
      "https://MAPS.example.org:443/",
      "https://maps.example.org:8443",
    ];
    Object.assign(input.extension.meta, {
      permissions: ["embed:external"],
      embedOrigins,
    });
    const { parsed, verify } = hosted(input);
    await verify();
    expect(parsed.release.extension.meta.embedOrigins).toEqual(embedOrigins);
    expect(await verifyRegistryRelease(parsed.release)).toBe(true);
    expect(parsed.listing).not.toHaveProperty("embedOrigins");
  });

  it("keeps unlisting and localized editorial changes separate from the release", () => {
    const input = fixture();
    const first = parseSubmission(input, base);
    const second = parseSubmission(
      {
        ...input,
        listed: false,
        editorial: {
          category: "study",
          feature: {
            rank: 1,
            copy: { en: "Study", fr: "Étudier" },
            artwork: "cover.png",
          },
        },
      },
      base
    );
    expect(second.listed).toBe(false);
    expect(second.release).toEqual(first.release);
    expect(second.proof).toBe(first.proof);
    expect(second.listing.editorial.feature?.artwork).toBe(
      base + "artwork/cover.png"
    );
    expect(second.listing).not.toHaveProperty("verified");
  });

  it.each([
    "http://example.com/extension-set.json",
    "https://example.com:8443/extension-set.json",
    "https://name@example.org/extension-set.json",
    "https://example.com/../extension-set.json",
    "https://example.com/%2e%2e/extension-set.json",
    "https://example.com/a%2fb/extension-set.json",
    "https://example.com//extension-set.json",
    "https://example.com/extension-set.json?token=private",
    "https://example.com/extension-set.json#fragment",
    "https://localhost/extension-set.json",
  ])("refuses noncanonical or unsafe source %s", (source) => {
    expect(() => parseSubmission({ ...fixture(), source }, base)).toThrow();
  });

  it.each([
    "../guide.js",
    "./nested/a.js",
    "https://other.host/guide.js",
    "./data.js.map",
    "./%2e%2e.js",
    "./../a.js",
  ])("rejects bundle %s", (url) => {
    const input = fixture();
    input.extension.url = url;
    expect(() => parseSubmission(input, base)).toThrow();
  });

  it.each([
    { id: "a#id" },
    { integrity: "" },
    { version: "" },
    { permissions: ["unknown"] },
    {
      permissions: ["embed:external"],
      embedOrigins: ["http://maps.example.org"],
    },
    {
      permissions: ["embed:external"],
      embedOrigins: Array(21).fill("https://maps.example.org"),
    },
    { network: ["https://api.example.com"] },
    { autoinstall: true },
    { verified: true },
    { icon: "./missing.png" },
    { screenshots: [{ src: "https://other.host/image.png" }] },
  ])("rejects unsafe metadata %j", (patch) => {
    const input = fixture();
    Object.assign(input.extension.meta, patch);
    expect(() => parseSubmission(input, base)).toThrow();
  });

  it("rejects unknown descriptor fields, extra assets and paths in artwork", () => {
    expect(() =>
      parseSubmission({ ...fixture(), verified: true }, base)
    ).toThrow();
    expect(() =>
      parseSubmission(
        { ...fixture(), media: { "./hidden.png": sha256("") } },
        base
      )
    ).toThrow(/unreferenced/i);
    expect(() =>
      parseSubmission(
        {
          ...fixture(),
          editorial: {
            category: "tools",
            feature: { rank: 0, copy: { en: "Text" }, artwork: "../a.png" },
          },
        },
        base
      )
    ).toThrow();
  });

  it("stops before retrieving any other file on a mismatched proof", async () => {
    const { files, read, verify } = hosted(fixture());
    files.set("seed-bible-verification.txt", Buffer.from("stale"));
    await expect(verify()).rejects.toThrow(/proof/);
    expect(read).toHaveBeenCalledOnce();
  });

  it("rejects a changed publisher manifest before downloading code", async () => {
    const { files, read, verify } = hosted(fixture());
    const changed = fixture();
    changed.extension.meta.permissions = [];
    files.set(
      "extension-set.json",
      Buffer.from(
        JSON.stringify({ id: "guide", extensions: [changed.extension] })
      )
    );
    await expect(verify()).rejects.toThrow(/manifest differs/);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("rejects substituted bytes, oversized code and private source maps", async () => {
    const { files, verify } = hosted(fixture());
    files.set("guide.js", Buffer.from("different"));
    await expect(verify()).rejects.toThrow(/integrity/);
    files.set("guide.js", Buffer.alloc(10 * 1024 * 1024 + 1));
    await expect(verify()).rejects.toThrow(/oversized/);
    const map = Buffer.from(
      "//# sourceMappingURL=data:application/json;base64,e30="
    );
    await expect(hosted(fixture(map), map).verify()).rejects.toThrow(
      /source maps/
    );
    const invalid = Buffer.from([255]);
    await expect(hosted(fixture(invalid), invalid).verify()).rejects.toThrow(
      IngestionError
    );
    const block = Buffer.from("/*# sourceMappingURL=private.map */");
    await expect(hosted(fixture(block), block).verify()).rejects.toThrow(
      /source maps/
    );
    const literal = Buffer.from('const message = "sourceMappingURL=hello";');
    await hosted(fixture(literal), literal).verify();
  });

  it("rejects malformed hosted JSON as invalid input before loading code", async () => {
    const { files, read, verify } = hosted(fixture());
    files.set("extension-set.json", Buffer.from("{"));
    await expect(verify()).rejects.toThrow(IngestionError);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("verifies and archives each referenced raster once with its content address", async () => {
    const png = await sharp({
      create: { width: 3, height: 3, channels: 3, background: "#353535" },
    })
      .png()
      .toBuffer();
    const input = fixture();
    Object.assign(input.extension.meta, {
      icon: "./cover.png",
      screenshots: [{ src: "./cover.png" }],
    });
    const digest = sha256(png);
    input.media = { "./cover.png": digest };
    const { files, verify, parsed, read } = hosted(input);
    files.set("cover.png", png);
    const assets = await verify();
    expect(assets.get("media/" + digest + ".png")).toEqual(png);
    expect(read).toHaveBeenCalledTimes(4);
    expect(parsed.listing.icon).toBe(base + "media/" + digest + ".png");
    expect(parsed.release.extension.meta.screenshots?.[0]?.src).toBe(
      parsed.listing.icon
    );
    const archive = vi.fn(async (url: string) => {
      expect(url.startsWith(base)).toBe(true);
      return assets.get(url.slice(base.length))!;
    });
    expect(await verifyAssets(parsed, nativeRuntime, archive, base)).toEqual(
      assets
    );
    expect(archive).toHaveBeenCalledTimes(2);
    archive.mockResolvedValueOnce(Buffer.from("replaced"));
    await expect(
      verifyAssets(parsed, nativeRuntime, archive, base)
    ).rejects.toThrow(/integrity/);
    files.set("cover.png", code);
    await expect(verify()).rejects.toThrow(/Media integrity/);
    await expect(
      validateImage(nativeRuntime, "cover.jpg", png)
    ).rejects.toThrow();
    await expect(
      validateImage(nativeRuntime, "cover.png", png.subarray(0, 16))
    ).rejects.toThrow();
    await expect(
      validateImage(
        nativeRuntime,
        "cover.png",
        Buffer.from("<svg><script/></svg>")
      )
    ).rejects.toThrow();
  });
});

describe("registry download", () => {
  it.each([
    "https://127.0.0.1/site",
    "https://[::1]/",
    "https://user:password@example.com/site",
    "http://example.com",
    "https://example.com:8888",
  ])("rejects %s before DNS", async (url) => {
    await expect(downloadAsset(url, 12)).rejects.toThrow(/HTTPS/);
    expect(lookup).not.toHaveBeenCalled();
  });

  it("rejects mixed answers and pins a validated address for TLS", async () => {
    const publicAddress = { address: "93.184.216.34", family: 4 };
    lookup.mockResolvedValueOnce([
      publicAddress,
      { address: "169.254.169.254", family: 4 },
    ]);
    await expect(downloadAsset(source, 12)).rejects.toThrow(/public addresses/);
    expect(get).not.toHaveBeenCalled();
    lookup.mockResolvedValue([publicAddress]);
    function respond(statusCode: number) {
      get.mockImplementationOnce((_options, callback) => {
        const response = Object.assign(
          Readable.from([Buffer.from("1234"), Buffer.from("5678")]),
          { statusCode, headers: {} }
        );
        callback(response);
        return new EventEmitter();
      });
    }
    respond(302);
    await expect(downloadAsset(source, 12)).rejects.toThrow(/redirect/);
    expect(get).toHaveBeenCalledTimes(1);
    respond(200);
    await expect(downloadAsset(source, 6)).rejects.toThrow(/size limit/);
    respond(200);
    expect(await downloadAsset(source, 8)).toEqual(Buffer.from("12345678"));
    expect(get.mock.calls.at(-1)?.[0]).toMatchObject({
      hostname: publicAddress.address,
      servername: "example.com",
      headers: { Host: "example.com" },
      agent: false,
    });
  });
});
