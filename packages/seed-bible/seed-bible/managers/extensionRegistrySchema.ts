import stringify from "@casual-simulation/fast-json-stable-stringify";
import hash from "hash.js";
import * as z from "zod/v4";
import { MAX_SCREENSHOTS } from "../extensions/mediaLimits";
import {
  parseSandboxManifest,
  sourcedExtensionId,
  splitSourcedExtensionId,
} from "./ExtensionPermissions";
import {
  isSupportedSensitiveRequestProperty,
  isValidSensitiveHost,
  numberRangeAdmitsAValue,
  settingValueSatisfiesDefinition,
} from "./extensionSettingConstraints";

const text = z.string().refine((value) => value.trim().length > 0);
const https = z.string().refine((value) => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
});
const translation = z
  .object({ title: text, description: z.string() })
  .catchall(z.string());
const translations = z.object({ en: translation }).catchall(translation);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const hostedId = text.refine((id) => {
  const parts = splitSourcedExtensionId(id);
  return !!parts?.declaredId.trim() && https.safeParse(parts.source).success;
});

// The surrounding listing versions the editorial metadata. It can change
// independently of a release without changing what a reader installs.
const editorial = z.strictObject({
  category: z.enum(["study", "visual", "games", "media", "tools", "other"]),
  feature: z
    .strictObject({
      rank: z.int().nonnegative(),
      copy: z.object({ en: text }).catchall(text),
      artwork: https,
    })
    .optional(),
});
export type RegistryEditorial = z.infer<typeof editorial>;

const listing = z.discriminatedUnion("kind", [
  z.strictObject({
    schemaVersion: z.literal(1),
    kind: z.literal("builtin"),
    id: text.refine((id) => !id.includes("#")),
    editorial,
  }),
  z.strictObject({
    schemaVersion: z.literal(1),
    kind: z.literal("hosted"),
    id: hostedId,
    publisherId: text,
    releaseId: digest,
    version: text,
    translations,
    icon: https.optional(),
    editorial,
  }),
]);
export type RegistryListing = z.infer<typeof listing>;
export type HostedRegistryListing = Extract<
  RegistryListing,
  { kind: "hosted" }
>;

export function parseRegistryListing(input: unknown): RegistryListing | null {
  return listing.safeParse(input).data ?? null;
}

const catalog = z
  .strictObject({
    schemaVersion: z.literal(1),
    listings: z.array(listing),
  })
  .refine(
    ({ listings }) =>
      new Set(listings.map((item) => item.id)).size === listings.length
  );

export function parseRegistryCatalog(input: unknown) {
  return catalog.safeParse(input).data ?? null;
}

// Registry snapshots only admit known settings. Validate before the settings
// form sees them, including the relationship between proxies and secret fields.
const setting = z
  .discriminatedUnion("type", [
    z.strictObject({
      type: z.literal("string"),
      default: z.string().optional(),
      enum: z.array(z.string()).nonempty().optional(),
      sensitive: text.optional(),
    }),
    z.strictObject({
      type: z.literal("number"),
      default: z.number().optional(),
      minimum: z.number().optional(),
      maximum: z.number().optional(),
      multipleOf: z.number().positive().optional(),
    }),
    z.strictObject({
      type: z.literal("boolean"),
      default: z.boolean().optional(),
    }),
  ])
  .refine((field) => {
    if (field.type === "string" && field.sensitive) {
      return field.default === undefined && field.enum === undefined;
    }
    if (field.type === "number" && !numberRangeAdmitsAValue(field))
      return false;
    return (
      field.default === undefined ||
      settingValueSatisfiesDefinition(field.default, field)
    );
  });
const proxy = z.strictObject({
  host: text.refine(isValidSensitiveHost),
  requestMapping: z
    .record(text.refine(isSupportedSensitiveRequestProperty), text)
    .refine((mapping) => Object.keys(mapping).length > 0),
});

// Match the sandbox's supported digest algorithms and their padded base64 lengths.
const integrity = z
  .string()
  .regex(
    /^(?:sha256-[A-Za-z0-9+/]{43}=|sha384-[A-Za-z0-9+/]{64}|sha512-[A-Za-z0-9+/]{86}==)$/
  );

/** The digest in SRI is base64. Static object names use lowercase hex. */
export function registryBundlePath(value: string): string {
  const encoded = integrity.parse(value).split("-")[1]!;
  const hex = Array.from(atob(encoded), (byte) =>
    byte.charCodeAt(0).toString(16).padStart(2, "0")
  ).join("");
  return `bundles/${hex}.js`;
}

const manifest = z
  .strictObject({
    id: hostedId,
    version: text,
    integrity,
    translations,
    icon: https.optional(),
    screenshots: z
      .array(z.strictObject({ src: https, caption: text.optional() }))
      .max(MAX_SCREENSHOTS)
      .optional(),
    permissions: z.array(text).optional(),
    optionalPermissions: z.array(text).optional(),
    network: z.array(text).optional(),
    embedOrigins: z.array(text).optional(),
    dependencies: z.array(text).optional(),
    autoinstall: z.literal(false).optional(),
    settings: z.record(text, setting).optional(),
    sensitive: z.record(text, proxy).optional(),
  })
  .refine((meta) => {
    if (!parseSandboxManifest(meta).ok) return false;
    for (const { caption } of meta.screenshots ?? []) {
      if (caption && !Object.hasOwn(meta.translations.en, caption))
        return false;
    }
    const mapped = new Set<string>();
    for (const [id, destination] of Object.entries(meta.sensitive ?? {})) {
      for (const key of Object.values(destination.requestMapping)) {
        const field = meta.settings?.[key];
        if (field?.type !== "string" || field.sensitive !== id) return false;
        mapped.add(key);
      }
    }
    return Object.entries(meta.settings ?? {}).every(
      ([key, field]) =>
        field.type !== "string" || !field.sensitive || mapped.has(key)
    );
  });

const release = z
  .strictObject({
    schemaVersion: z.literal(1),
    id: hostedId,
    publisherId: text,
    releaseId: digest,
    extension: z.strictObject({ url: https, meta: manifest }),
  })
  .refine(
    ({ id, extension }) =>
      id === extension.meta.id &&
      https.safeParse(extension.url).success &&
      sourcedExtensionId(extension.url, id) === id
  );
export type RegistryRelease = z.infer<typeof release>;

/** Structural checks only. Verify the digest against the approved listing before use. */
export function parseRegistryRelease(input: unknown): RegistryRelease | null {
  return release.safeParse(input).data ?? null;
}

/** Commit to the canonical snapshot, including identity, permissions and bundle integrity. */
export function registryReleaseId({
  schemaVersion,
  id,
  publisherId,
  extension,
}: Omit<RegistryRelease, "releaseId">): string {
  return hash
    .sha256()
    .update(stringify({ schemaVersion, id, publisherId, extension }))
    .digest("hex");
}

export async function verifyRegistryRelease(
  value: RegistryRelease
): Promise<boolean> {
  return value.releaseId === registryReleaseId(value);
}
