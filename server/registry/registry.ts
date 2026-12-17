import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import sharp from "sharp";
import * as z from "zod/v4";
import {
  parseRegistryCatalog,
  parseRegistryListing,
} from "../../packages/seed-bible/seed-bible/managers/extensionRegistrySchema";
import type {
  ReviewQueue,
  Submission,
} from "../../packages/seed-bible/seed-bible/registry/contracts";
import {
  archive,
  conflict,
  digest,
  RegistryError,
  type Storage,
} from "./storage";
import { candidate, freeze, upload, type Challenge } from "./submission";
import { validateImage } from "./ingest";
import builtins from "../../packages/seed-bible/seed-bible/registry/builtins.json";

export interface Caller {
  user: string;
  admin: boolean;
}
interface Index extends ReviewQueue {
  base: string;
  challenges: Challenge[];
  // Only files reachable from a committed approval are public, even by digest.
  published: Record<string, string>;
  assets: Record<string, Record<string, string>>;
  journal?: string;
}
export type Journal = (event: Record<string, unknown>) => Promise<string>;
const decision = z.object({
  key: z.uuid(),
  revision: z.int(),
  releaseId: z.string(),
});
const commands = z.discriminatedUnion("action", [
  z.object({ action: z.literal("mine") }),
  z.object({ action: z.literal("review") }),
  z.object({ action: z.literal("proof"), input: upload }),
  z.object({ action: z.literal("submit"), input: upload }),
  decision.extend({ action: z.literal("withdraw") }),
  decision.extend({ action: z.literal("approve") }),
  decision.extend({ action: z.literal("restore") }),
  decision.extend({
    action: z.literal("reject"),
    feedback: z.string().trim().min(1).max(2000),
  }),
  z.object({
    action: z.literal("curate"),
    id: z.string(),
    revision: z.int(),
    listed: z.boolean(),
    category: z.string(),
    feature: z
      .object({
        rank: z.int(),
        copy: z.record(z.string(), z.string()),
        png: z.string().optional(),
      })
      .optional(),
  }),
]);
function invalid(message: string): never {
  throw new RegistryError(400, message);
}
function denied(): never {
  throw new RegistryError(403, "Access denied.");
}
function catalog(state: Index) {
  const result = parseRegistryCatalog({
    schemaVersion: 1,
    listings: state.listings.filter((x) => !state.hidden.includes(x.id)),
  });
  if (!result) invalid("Invalid catalog.");
  const ranks = result.listings.flatMap((x) => x.editorial.feature?.rank ?? []);
  if (new Set(ranks).size !== ranks.length)
    invalid("Choose an unused featured rank.");
  const data = Buffer.from(JSON.stringify(result));
  if (data.length > 4 * 1024 * 1024) invalid("Catalog exceeds 4 MiB.");
  return data;
}
async function initial(base: string, store: Storage): Promise<Index> {
  const state: Index = {
    base,
    revision: 0,
    submissions: [],
    challenges: [],
    listings: [],
    hidden: [],
    published: {},
    assets: {},
  };
  for (const { id, editorial } of structuredClone(builtins)) {
    const feature = editorial.feature;
    if (feature) {
      const svg = await readFile(
        new URL(
          "../../packages/seed-bible/seed-bible/registry/artwork/" +
            feature.artwork,
          import.meta.url
        )
      );
      const bytes = await sharp(svg).resize(720).png().toBuffer();
      const path = "artwork/" + digest(bytes) + ".png";
      await archive(store, path, bytes);
      state.published[path] = digest(bytes);
      feature.artwork = base + path;
    }
    const listing = parseRegistryListing({
      schemaVersion: 1,
      kind: "builtin",
      id,
      editorial,
    });
    if (!listing) throw Error("Invalid bundled listing");
    state.listings.push(listing);
  }
  return state;
}

export function createRegistry(
  base: string,
  store: Storage,
  journal: Journal,
  publisherBase = base
) {
  const key = "index.json";
  async function load() {
    let object = await store.read(key);
    if (!object) {
      const state = await initial(base, store);
      try {
        await store.write(key, Buffer.from(JSON.stringify(state)));
      } catch (e) {
        if (!(e instanceof RegistryError && e.status === 409)) throw e;
      }
      object = await store.read(key);
    }
    if (!object) throw Error("Missing registry");
    const state: Index = JSON.parse(Buffer.from(object.bytes).toString());
    if (state.base !== base) throw Error("Registry origin changed");
    return { state, etag: object.etag };
  }
  async function read(path: string, preview?: { caller: Caller; key: string }) {
    const { state } = await load();
    if (path === "catalog.json" && !preview) return catalog(state);
    if (preview && !preview.caller.admin) denied();
    const paths = preview
      ? Object.hasOwn(state.assets, preview.key)
        ? state.assets[preview.key]
        : undefined
      : state.published;
    if (!paths || !Object.hasOwn(paths, path))
      throw new RegistryError(404, "File unavailable.");
    const object = await store.read(path);
    if (!object || digest(object.bytes) !== paths[path])
      throw Error("Archive unavailable");
    return object.bytes;
  }
  async function run(caller: Caller, body: unknown) {
    const parsed = commands.safeParse(body);
    if (!parsed.success) invalid("Check the request fields and feedback.");
    const cmd = parsed.data;
    const { user, admin } = caller;
    if (!admin && !["mine", "proof", "submit", "withdraw"].includes(cmd.action))
      denied();
    const { state, etag } = await load();
    const view = (review: boolean): ReviewQueue => ({
      revision: state.revision,
      submissions: state.submissions.filter((x) => review || x.owner === user),
      listings: review ? state.listings : [],
      hidden: review ? state.hidden : [],
    });
    if (cmd.action === "mine" || cmd.action === "review")
      return view(cmd.action === "review");
    if ("revision" in cmd && cmd.revision !== state.revision) conflict();
    state.challenges = state.challenges.filter((x) => x.expires > Date.now());
    let token: string | undefined;
    let target: Submission | undefined;
    if (cmd.action === "proof" || cmd.action === "submit") {
      if (
        state.submissions.filter(
          (x) => x.owner === user && x.status === "pending"
        ).length >= 5
      )
        invalid("Review or withdraw your pending submissions first.");
      const { item } = candidate(base, user, cmd.input, publisherBase);
      const id = item.listing.id;
      const history = state.submissions.filter((x) => x.listing.id === id);
      if (history.some((x) => x.owner !== user && x.status === "approved"))
        denied();
      if (history.some((x) => x.status === "pending")) conflict();
      if (cmd.action === "proof") {
        if (!cmd.input.source) invalid("Enter the hosted manifest URL.");
        token = randomUUID();
        state.challenges = state.challenges.filter((x) => x.owner !== user);
        state.challenges.push({
          owner: user,
          token,
          proof: item.proof,
          expires: Date.now() + 900000,
        });
      } else {
        const result = await freeze(
          base,
          user,
          cmd.input,
          state.challenges.find((x) => x.owner === user),
          publisherBase
        );
        state.challenges = state.challenges.filter((x) => x.owner !== user);
        target = result.submission;
        const hashes: Record<string, string> = {};
        for (const [path, data] of result.assets) {
          await archive(store, path, data);
          hashes[path] = digest(data);
        }
        state.assets[target.key] = hashes;
        state.submissions.unshift(target);
      }
    } else if (cmd.action === "curate") {
      const listing = state.listings.find((x) => x.id === cmd.id);
      if (!listing) conflict();
      // Hidden listings keep their rank for restoration.
      const rank = cmd.feature?.rank;
      if (
        rank !== undefined &&
        state.listings.some(
          (x) => x.id !== cmd.id && x.editorial.feature?.rank === rank
        )
      )
        invalid("Choose an unused featured rank.");
      let artwork = listing.editorial.feature?.artwork;
      if (cmd.feature?.png) {
        const data = Buffer.from(cmd.feature.png, "base64");
        if (data.length > 1024 * 1024)
          invalid("Artwork must be at most 1 MiB.");
        await validateImage("cover.png", data);
        const path = "artwork/" + digest(data) + ".png";
        await archive(store, path, data);
        artwork = base + path;
        state.published[path] = digest(data);
      }
      const feature = cmd.feature && {
        artwork,
        rank: cmd.feature.rank,
        copy: cmd.feature.copy,
      };
      const updated = parseRegistryListing({
        ...listing,
        editorial: { category: cmd.category, feature },
      });
      if (!updated)
        invalid(
          "Choose a category, unique rank, English copy and PNG artwork."
        );
      listing.editorial = updated.editorial;
      state.hidden = state.hidden.filter((id) => id !== cmd.id);
      if (!cmd.listed) state.hidden.push(cmd.id);
    } else {
      target = state.submissions.find((x) => x.key === cmd.key);
      if (!target || target.release.releaseId !== cmd.releaseId) conflict();
      if (cmd.action === "withdraw" && target.owner !== user) denied();
      if (target.status !== (cmd.action === "restore" ? "approved" : "pending"))
        conflict();
      if (cmd.action === "reject") {
        target.status = "rejected";
        target.feedback = cmd.feedback;
      } else if (cmd.action === "withdraw") target.status = "withdrawn";
      else {
        if (target.owner === user) denied();
        const files = state.assets[target.key]!;
        for (const [path, hash] of Object.entries(files)) {
          const file = await store.read(path);
          if (!file || digest(file.bytes) !== hash)
            throw Error("Unavailable snapshot");
        }
        Object.assign(state.published, files);
        target.status = "approved";
        const listing = target.listing;
        const previous = state.listings.find((x) => x.id === listing.id);
        state.listings = state.listings.filter((x) => x.id !== listing.id);
        state.listings.push({
          ...listing,
          editorial: previous?.editorial ?? listing.editorial,
        });
      }
    }
    // Proof challenges change only the private index. The ETag still guards
    // concurrent writes, while reviewers keep their current queue revision.
    if (!token) {
      catalog(state);
      state.revision++;
      // Only journal entries reachable from the committed index are effective.
      state.journal = await journal({
        previous: state.journal,
        revision: state.revision,
        actor: user,
        time: Date.now(),
        action: cmd.action,
        id: target?.listing.id ?? ("id" in cmd ? cmd.id : undefined),
        submission: target?.key,
        releaseId: target?.release.releaseId,
        feedback: target?.feedback,
      });
    }
    await store.write(key, Buffer.from(JSON.stringify(state)), etag);
    return token
      ? { token }
      : view(cmd.action !== "submit" && cmd.action !== "withdraw");
  }
  return { run, read };
}
