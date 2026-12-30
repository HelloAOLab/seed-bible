import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { loadExtensionProjectInfo } from "../lib/project.js";
import {
  readIcon,
  readScreenshots,
  withScreenshotSrcs,
  type ImageFile,
} from "../lib/images.js";
import { runBuild } from "./build.js";
import {
  bootstrapRecordKey,
  createClient,
  uploadFile,
  writePublicData,
  type RecordsClient,
} from "../lib/recordsClient.js";

export interface PublishOptions {
  dryRun: boolean;
}

/**
 * The `ExtensionSet` shape `discoverExtensionSet(url)` (see
 * `packages/seed-bible/seed-bible/managers/ExtensionManager.tsx`) expects.
 * Kept local rather than imported from `seed-bible` — this is plain,
 * JSON-serializable data, not a type this package needs a real dependency on
 * `seed-bible` just to describe.
 */
export interface ExtensionSetManifest {
  id: string;
  extensions: Array<{
    url: string;
    meta: {
      [field: string]: unknown;
      id: string;
      translations: Record<string, { title: string; description: string }>;
      dependencies?: string[];
      autoinstall?: boolean;
      version?: string;
      permissions?: string[];
      optionalPermissions?: string[];
      network?: string[];
      embedOrigins?: string[];
      /** The bundle's hash, so Seed Bible runs exactly the uploaded code. */
      integrity?: string;
      /** A link to the extension's icon. */
      icon?: string;
      /** Screenshot links in display order, with optional translation keys. */
      screenshots?: { src: string; caption?: string }[];
    };
  }>;
}

export async function runPublish(
  options: PublishOptions,
  root: string = process.cwd()
): Promise<number> {
  const buildCode = await runBuild({ standalone: true }, root);
  if (buildCode !== 0) {
    console.error("[publish] Aborting: build failed.");
    return buildCode;
  }

  const info = await loadExtensionProjectInfo(root);

  const bundlePath = path.join(root, "dist", "standalone", "index.js");
  const bundle = await readFile(bundlePath);
  const integrity = `sha384-${createHash("sha384").update(bundle).digest("base64")}`;

  const manifest: ExtensionSetManifest = {
    id: info.extensionId,
    extensions: [
      {
        // Filled in with the real, uploaded bundle URL below once it's known
        // — placeholder here so the manifest shape is visible in --dry-run.
        url: "",
        meta: { ...info.meta, integrity },
      },
    ],
  };

  const icon = await readIcon(root, info.meta);

  const screenshots = await readScreenshots(root, info.meta);

  if (options.dryRun) {
    const pendingLinks = ["the bundle URL"];
    if (icon) pendingLinks.push("the uploaded icon's link");
    if (screenshots.some(Boolean))
      pendingLinks.push("uploaded screenshots' links");
    console.log(
      `[publish] --dry-run: not uploading. Would publish this ExtensionSet (once ${pendingLinks.join(", ")} below are filled in):`
    );
    console.log(JSON.stringify(manifest, null, 2));
    return 0;
  }

  const client = createClient();
  const recordKey = await resolveRecordKey(client);
  const { setUrl } = await uploadExtensionSet(
    client,
    recordKey,
    manifest,
    new Uint8Array(bundle),
    icon,
    screenshots
  );

  console.log(`
[publish] Published '${info.extensionId}'${info.meta.version ? ` ${info.meta.version}` : ""}.

Share this direct install link. Seed Bible asks for permission before running
the extension. Direct installs follow updates from this publisher.

  https://seedbible.org/?extensionSet=${encodeURIComponent(setUrl)}&autoinstall-${encodeURIComponent(info.extensionId)}=true

For store review, run npm run package and upload the compiled files through
Extensions → My submissions in Seed Bible. Direct publication stays separate.

Published extension set

  ${setUrl}

Signed in to Seed Bible with the same account, you'll also find it under
Your content > Extensions, where you can share it or unpublish it.
`);

  return 0;
}

/**
 * Uploads the bundle and images, each to its own link, fills those links into
 * `manifest`, and writes it where the extension's set lives.
 */
export async function uploadExtensionSet(
  client: RecordsClient,
  recordKey: string,
  manifest: ExtensionSetManifest,
  bundle: Uint8Array<ArrayBuffer>,
  icon: ImageFile | null,
  screenshots: (ImageFile | null)[] = []
): Promise<{ setUrl: string; manifest: ExtensionSetManifest }> {
  const extension = manifest.extensions[0]!;

  console.log("[publish] Uploading standalone bundle...");
  const { fileUrl: bundleUrl } = await uploadFile(
    client,
    recordKey,
    bundle,
    ["publicRead"],
    "text/javascript"
  );
  extension.url = bundleUrl;

  if (icon) {
    console.log("[publish] Uploading icon...");
    extension.meta.icon = await uploadPublicImage(client, recordKey, icon);
  }

  const screenshotSrcs: (string | null)[] = [];
  for (const [index, image] of screenshots.entries()) {
    if (!image) {
      screenshotSrcs.push(null);
      continue;
    }
    console.log(`[publish] Uploading screenshot ${index + 1}...`);
    screenshotSrcs.push(await uploadPublicImage(client, recordKey, image));
  }
  if (extension.meta.screenshots) {
    extension.meta.screenshots = withScreenshotSrcs(
      extension.meta.screenshots,
      screenshotSrcs
    );
  }

  // A file's URL changes with its contents, so the manifest goes in a data
  // record instead: republishing overwrites it, and everyone who installed
  // from its link gets the new version.
  console.log("[publish] Updating extension set manifest...");
  const { dataUrl: setUrl } = await writePublicData(
    client,
    recordKey,
    extensionSetAddress(extension.meta.id),
    manifest
  );
  return { setUrl, manifest };
}

async function uploadPublicImage(
  client: RecordsClient,
  recordKey: string,
  image: ImageFile
): Promise<string> {
  const { fileUrl } = await uploadFile(
    client,
    recordKey,
    image.bytes,
    ["publicRead"],
    image.mimeType
  );
  return fileUrl;
}

export const extensionSetAddress = (extensionId: string) =>
  `extension-sets/${extensionId}`;

async function resolveRecordKey(
  client: ReturnType<typeof createClient>
): Promise<string> {
  const fromEnv = process.env.SEED_BIBLE_RECORD_KEY;
  if (fromEnv) {
    return fromEnv;
  }

  const recordKey = await bootstrapRecordKey(client);
  console.log(`
[publish] Created a new record key. Save it as SEED_BIBLE_RECORD_KEY so
future publishes don't need to log in again — for example:

  export SEED_BIBLE_RECORD_KEY="${recordKey}"

Treat this like a password: anyone with it can publish files under your
account.
`);
  return recordKey;
}
