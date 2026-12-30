import { createHash } from "node:crypto";
import {
  parseRegistryListing,
  parseRegistryRelease,
  registryReleaseId,
  verifyRegistryRelease,
  type HostedRegistryListing,
  type RegistryRelease,
} from "@packages/seed-bible/seed-bible/managers/extensionRegistrySchema";
import type { UploadedExtension } from "@packages/seed-bible/seed-bible/managers/ExtensionManager";

const id = "https://example.com/publisher/#atlas";
const translations = {
  en: { title: "Atlas", description: "Explore places", map: "A map" },
};
const snapshot: Omit<RegistryRelease, "releaseId"> = {
  schemaVersion: 1,
  id,
  publisherId: "publisher",
  extension: {
    url: "https://example.com/publisher/atlas.bundle.js",
    meta: {
      id,
      version: "1.0.0",
      translations,
      integrity:
        "sha384-" + createHash("sha384").update("bundle").digest("base64"),
      permissions: ["reading:position"],
      optionalPermissions: ["embed:casualos"],
      network: ["example.com"],
      screenshots: [{ src: "https://example.com/map.png", caption: "map" }],
      settings: { key: { type: "string", sensitive: "places" } },
      sensitive: {
        places: {
          host: "example.com",
          requestMapping: { "headers.authorization": "key" },
        },
      },
    },
  },
};
const release: RegistryRelease = {
  ...snapshot,
  releaseId: registryReleaseId(snapshot),
};
const listing: HostedRegistryListing = {
  schemaVersion: 1,
  kind: "hosted",
  id,
  translations,
  publisherId: release.publisherId,
  releaseId: release.releaseId,
  version: release.extension.meta.version,
  editorial: {
    category: "visual",
    feature: {
      rank: 1,
      copy: { en: "Explore", es: "Explorar" },
      artwork: "https://example.com/atlas.png",
    },
  },
};
const builtin = {
  schemaVersion: 1,
  kind: "builtin",
  id: "atlas",
  editorial: { category: "visual" },
};

describe("public registry listings", () => {
  it("distinguishes bundled and separately published extensions with the same declared ID", () => {
    const other = {
      ...listing,
      id: "https://example.com/another/#atlas",
      publisherId: "another",
      releaseId: "a".repeat(64),
    };
    const parsed = [builtin, listing, other].map(parseRegistryListing);
    expect(parsed).toEqual([builtin, listing, other]);
    expect(new Set(parsed.map((item) => item?.id)).size).toBe(3);
  });
  it.each([
    null,
    [],
    { ...listing, schemaVersion: 2 },
    { ...listing, kind: "unknown" },
    { ...listing, id: "atlas" },
    { ...listing, id: "https://example.com/#" },
    { ...listing, id: "http://example.com/#atlas" },
    { ...builtin, id },
    { ...listing, releaseId: "invalid" },
    { ...listing, publisherId: " " },
    { ...listing, version: "" },
    { ...listing, translations: { fr: translations.en } },
    { ...listing, reviewerNotes: "private" },
    { ...builtin, extension: snapshot.extension },
    { ...listing, icon: "data:text/html,abc" },
    { ...listing, editorial: { category: "unknown" } },
    ...[
      { rank: -1 },
      { rank: 1.5 },
      { copy: { es: "Explorar" } },
      { artwork: "http://example.com/image.jpg" },
    ].map((patch) => ({
      ...listing,
      editorial: {
        category: "visual",
        feature: { ...listing.editorial.feature, ...patch },
      },
    })),
  ])("rejects invalid listing %#", (input) => {
    expect(parseRegistryListing(input)).toBeNull();
  });
});

describe("approved registry snapshots", () => {
  it("round-trips the full reviewed sandbox manifest", async () => {
    const result = parseRegistryRelease(JSON.parse(JSON.stringify(release)));
    expect(result).toEqual(release);
    const extension: UploadedExtension = result!.extension;
    expect(extension.meta.id).toBe(id);
    expect(await verifyRegistryRelease(result!)).toBe(true);
  });
  it.each(["sha256", "sha384", "sha512"])(
    "accepts the sandbox's %s bundle integrity",
    (algorithm) => {
      const integrity =
        algorithm +
        "-" +
        createHash(algorithm).update("bundle").digest("base64");
      const { extension } = snapshot;
      const changed = {
        ...snapshot,
        extension: { ...extension, meta: { ...extension.meta, integrity } },
      };
      const input = { ...changed, releaseId: registryReleaseId(changed) };
      expect(parseRegistryRelease(input)).toEqual(input);
    }
  );
  it("uses a deterministic SHA-256 digest, independent of JSON key order", () => {
    const { publisherId, id, extension, schemaVersion } = snapshot;
    expect(
      registryReleaseId({
        publisherId,
        id,
        schemaVersion,
        extension: { meta: extension.meta, url: extension.url },
      })
    ).toBe(release.releaseId);
    const simple = {
      ...snapshot,
      extension: {
        url: extension.url,
        meta: {
          id,
          integrity: extension.meta.integrity,
          translations: { en: { title: "T", description: "D" } },
          version: "1",
        },
      },
    };
    const canonical = JSON.stringify({
      extension: {
        meta: {
          id,
          integrity: extension.meta.integrity,
          translations: { en: { description: "D", title: "T" } },
          version: "1",
        },
        url: extension.url,
      },
      id,
      publisherId,
      schemaVersion,
    });
    expect(registryReleaseId(simple)).toBe(
      createHash("sha256").update(canonical).digest("hex")
    );
  });
  it("binds approved website origins to the release even when the bundle is unchanged", async () => {
    const withSite = (site: string) => ({
      ...snapshot,
      extension: {
        ...snapshot.extension,
        meta: {
          ...snapshot.extension.meta,
          permissions: ["embed:external"],
          embedOrigins: [site],
        },
      },
    });
    const approved = withSite("https://maps.example.org");
    const releaseId = registryReleaseId(approved);
    const parsed = parseRegistryRelease({ ...approved, releaseId });
    expect(parsed?.extension.meta.embedOrigins).toEqual([
      "https://maps.example.org",
    ]);
    expect(await verifyRegistryRelease(parsed!)).toBe(true);
    const changed = withSite("https://other.example.org");
    expect(await verifyRegistryRelease({ ...changed, releaseId })).toBe(false);
    expect(
      parseRegistryRelease({ ...withSite("https://*.example.org"), releaseId })
    ).toBeNull();
  });
  it("detects changes even when they are individually valid", async () => {
    const { extension } = release;
    for (const candidate of [
      { ...release, publisherId: "other" },
      {
        ...release,
        extension: {
          ...extension,
          url: "https://example.com/publisher/other.js",
        },
      },
      {
        ...release,
        extension: {
          ...extension,
          meta: { ...extension.meta, permissions: [] },
        },
      },
      {
        ...release,
        extension: {
          ...extension,
          meta: { ...extension.meta, integrity: "sha384-" + "A".repeat(64) },
        },
      },
    ]) {
      expect(parseRegistryRelease(candidate)).not.toBeNull();
      expect(await verifyRegistryRelease(candidate)).toBe(false);
    }
  });
  it.each([
    { schemaVersion: 2 },
    { releaseId: "not-a-digest" },
    { id: "https://other.example/#atlas" },
    ...[
      "http://example.com/publisher/x",
      "https://fake:secret@example.com/publisher/x",
      "https://other.example/x",
      "broken",
    ].map((url) => ({ extension: { ...snapshot.extension, url } })),
  ])("rejects invalid release %#", (patch) => {
    expect(parseRegistryRelease({ ...release, ...patch })).toBeNull();
  });
  it.each([
    { id: "atlas" },
    { version: "" },
    { integrity: "sha384-x" },
    { permissions: ["unknown"] },
    { permissions: ["embed:external"] },
    { embedOrigins: ["https://maps.example.org"] },
    { dependencies: ["other"] },
    { autoinstall: true },
    { network: ["https://example.org"] },
    { sensitive: {} },
    {
      settings: {
        key: { type: "string", default: "secret", sensitive: "places" },
      },
    },
    {
      screenshots: [{ src: "https://example.org/map.png", caption: "unknown" }],
    },
    { screenshots: Array(9).fill({ src: "https://example.org/map.png" }) },
  ])("rejects invalid manifest %#", (patch) => {
    const { extension } = snapshot;
    expect(
      parseRegistryRelease({
        ...release,
        extension: { ...extension, meta: { ...extension.meta, ...patch } },
      })
    ).toBeNull();
  });
});
