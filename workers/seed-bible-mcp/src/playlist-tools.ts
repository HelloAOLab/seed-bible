// Playlists: a series of steps (passages with notes, links and videos, and
// notes of their own) that readers go through in order. A playlist is kept
// in the user's own account, where it's public as soon as it's saved, or in
// a branding's content library, where it's a draft until it's published.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod/v4";
import {
  PlaylistSchema,
  type Playlist,
  type PlaylistItemData,
} from "../../../packages/seed-bible/seed-bible/managers/playlistSchema";
import {
  isContentLibraryRecord,
  playlistMarker,
  PUBLIC_PLAYLIST_MARKER,
  CONTENT_PLAYLIST_DRAFT_MARKER,
} from "../../../packages/seed-bible/seed-bible/managers/customContent/schema";
import { saveCollection } from "../../../packages/seed-bible/seed-bible/managers/customContent/publish";
import {
  buildSharedPagePath,
  parseRecordLocator,
} from "../../../packages/seed-bible/seed-bible/managers/SharedPagePath";
import { withCustomizationParam } from "../../../packages/seed-bible/seed-bible/managers/EmbedMode";
import { BrandingEditError, SEED_BIBLE_ORIGIN } from "./branding";
import { fail } from "./branding-service";
import type { ContentService } from "./content-service";
import type { ImageLibrary } from "./image-library";
import { sharedLocatorFrom } from "./showcase-tools";
import { runStructured } from "./branding-tools";
import {
  CollectionNotFoundError,
  coverParam,
  createStepBuilder,
  MAX_DESCRIPTION_LENGTH,
  MAX_TITLE_LENGTH,
  NumberedChanges,
  stepFields,
  stepInput,
  stepOutput,
  stepSummary,
  type StepInput,
} from "./steps";

/** Steps one call can add; a playlist can grow past it over several calls. */
const MAX_STEPS_PER_CALL = 50;
const MAX_STEPS = 200;
/** Changes one updatePlaylist call can make to the steps. */
const MAX_CHANGES = 100;

/** The locator form a playlist is named by: `{recordName}.{id}`. */
function locatorOf(playlist: Pick<Playlist, "recordName" | "id">): string {
  return `${playlist.recordName}.${playlist.id}`;
}

/**
 * The link the app's Share button gives: the playlist's own page, opening in
 * the branding whose library holds it, when it's in one.
 */
export function playlistShareLink(
  playlist: Pick<
    Playlist,
    "recordName" | "id" | "title" | "customizationLocator"
  >
): string {
  const page = new URL(
    buildSharedPagePath({
      kind: "playlist",
      language: "en",
      locator: locatorOf(playlist),
      title: playlist.title,
    }),
    SEED_BIBLE_ORIGIN
  ).toString();
  return withCustomizationParam(page, playlist.customizationLocator);
}

const stepsParam = z
  .array(stepInput)
  .min(1)
  .max(MAX_STEPS_PER_CALL)
  .describe(
    `Steps, in order (at most ${MAX_STEPS_PER_CALL} per call): a passage (with an optional note), a link or video, or a note on its own.`
  );

const playlistParam = z
  .string()
  .min(1)
  .max(2048)
  .describe(
    "The playlist: its id from createPlaylist or listPlaylists, or its share link."
  );

const stepNumber = z
  .number()
  .int()
  .min(1)
  .describe(
    "A step’s number from before this call’s changes, as getPlaylist lists them (from 1)."
  );

const placement = {
  before: stepNumber
    .optional()
    .describe(
      "Put it just before this step (its number before this call’s changes)."
    ),
  after: stepNumber
    .optional()
    .describe(
      "Put it just after this step (its number before this call’s changes), and after any steps already added there in this call."
    ),
};

const stepChange = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("add"),
      steps: stepsParam,
      ...placement,
    })
    .describe(
      "Add steps, in order; at the end unless before or after is given."
    ),
  z
    .object({
      action: z.literal("update"),
      step: stepNumber,
      ...stepFields,
    })
    .describe(
      "Change one step in place. Only the fields passed change; null removes an optional one."
    ),
  z
    .object({
      action: z.literal("move"),
      step: stepNumber,
      ...placement,
    })
    .describe(
      "Move one step to just before or just after another. Like adds, several moves placed after the same step keep their order."
    ),
  z
    .object({
      action: z.literal("delete"),
      steps: z.array(stepNumber).min(1),
    })
    .describe("Delete steps."),
]);

type StepChange = z.infer<typeof stepChange>;
function describePlaylist(playlist: Playlist, withSteps: boolean) {
  const published = !playlist.draft;
  return {
    playlist: locatorOf(playlist),
    title: playlist.title,
    description: playlist.description,
    coverImage: playlist.heroImageUrl ?? null,
    published,
    inLibraryOf: playlist.customizationLocator ?? null,
    stepCount: playlist.items.length,
    ...(withSteps
      ? { steps: playlist.items.map((item, i) => stepSummary(item, i)) }
      : {}),
    shareLink: playlistShareLink(playlist),
    ...(published
      ? {}
      : {
          note: "A draft: only the library’s team can open it. Publish it with publishPlaylist before sharing it or featuring it on a showcase.",
        }),
    updatedAt: new Date(playlist.updatedAtMs).toISOString(),
  };
}

const playlistOutputSchema = {
  playlist: z.string().describe("Its id, for the other playlist tools."),
  title: z.string().nullable(),
  description: z.string().nullable(),
  coverImage: z.string().nullable(),
  published: z
    .boolean()
    .describe(
      "Whether anyone with the link can open it. A playlist in the user’s own account always is."
    ),
  inLibraryOf: z
    .string()
    .nullable()
    .describe(
      "The branding whose content library holds it; its link opens in that branding."
    ),
  stepCount: z.number(),
  steps: z.array(stepOutput).optional(),
  shareLink: z
    .string()
    .describe(
      "The link the app’s Share button gives. Pass it to createBrandingShowcase or updateBrandingShowcase as playlist to feature it."
    ),
  note: z.string().optional(),
  updatedAt: z.string(),
};

export function registerPlaylistTools(
  server: McpServer,
  options: {
    apiBase: string;
    service: ContentService;
    images: ImageLibrary;
    /** Whether the user agreed to share their saved images. */
    canUseImages: boolean;
    fetchImpl?: typeof fetch;
  }
) {
  const { service } = options;
  const brandings = service.brandings;
  const client = brandings.client;
  const { toItem, updatedItem, savingCover } = createStepBuilder({
    ...options,
    brandings,
  });

  const toItems = (steps: StepInput[]) =>
    Promise.all(steps.map((step, i) => toItem(step, `Step ${i + 1}`)));

  /** The playlist `text` names, as it's saved now. */
  const read = async (text: string): Promise<Playlist> => {
    const locator = sharedLocatorFrom("playlist", text);
    const parts = locator ? parseRecordLocator(locator) : null;
    if (!parts) {
      throw new BrandingEditError(
        `"${text}" isn’t a Seed Bible playlist. Use its id from listPlaylists, or its share link.`
      );
    }
    const result = await client.getData(parts.recordName, parts.address);
    if (!result.success) {
      if (
        result.errorCode === "data_not_found" ||
        result.errorCode === "record_not_found"
      ) {
        throw new CollectionNotFoundError(
          "That playlist couldn’t be found. It may have been deleted; listPlaylists shows the ones there are."
        );
      }
      fail(result, "read the playlist");
    }
    const parsed = PlaylistSchema.safeParse(result.data);
    if (!parsed.success) {
      throw new BrandingEditError(
        "That isn’t a playlist, or it’s saved in a form this server doesn’t understand. Open it in Seed Bible instead."
      );
    }
    return parsed.data;
  };

  /** The playlist `text` names, once it's known the user can change it. */
  const readOwn = async (text: string): Promise<Playlist> => {
    const playlist = await read(text);
    if (
      playlist.recordName !== brandings.userId &&
      !isContentLibraryRecord(playlist.recordName)
    ) {
      throw new BrandingEditError(
        `"${playlist.title ?? "That playlist"}" belongs to someone else, so it can’t be changed here.`
      );
    }
    return playlist;
  };

  /**
   * Saves `playlist` the way the app does: in a library, its chapters in
   * Discover follow it; in the user's account, it's public.
   */
  const save = async (playlist: Playlist): Promise<Playlist> => {
    const checked = PlaylistSchema.safeParse(playlist);
    if (!checked.success) {
      throw new BrandingEditError(
        `The playlist couldn’t be saved: ${checked.error.issues
          .map((i) => `${i.path.join(".")}: ${i.message}`)
          .join("; ")}`
      );
    }
    const write = async () => {
      const result = await client.recordData(
        playlist.recordName,
        playlist.id,
        checked.data,
        [playlistMarker(checked.data)]
      );
      if (!result.success) fail(result, "save the playlist");
    };
    if (isContentLibraryRecord(playlist.recordName)) {
      await saveCollection(
        service.store,
        playlist.recordName,
        playlist.id,
        checked.data,
        write
      );
    } else {
      await write();
    }
    return checked.data;
  };

  const withinLimit = (count: number) => {
    if (count > MAX_STEPS) {
      throw new BrandingEditError(
        `A playlist can have at most ${MAX_STEPS} steps; this would make ${count}.`
      );
    }
  };

  server.registerTool(
    "createPlaylist",
    {
      description:
        "Make a Seed Bible playlist: a series readers go through step by step, such as a sermon series with each sermon’s passage, video and notes. " +
        "Without brandingId it’s saved in the user’s own account and anyone with its link can open it right away. " +
        "With brandingId it’s saved in that branding’s content library (create one with createContentLibrary first), opens in the branding’s look, and stays a draft only its team can open until publishPlaylist. " +
        "Give its steps here, or change them later with updatePlaylist. The result has its share link.",
      inputSchema: {
        title: z.string().trim().min(1).max(MAX_TITLE_LENGTH),
        description: z
          .string()
          .max(MAX_DESCRIPTION_LENGTH)
          .optional()
          .describe("A sentence or two shown on the playlist’s page."),
        coverImage: coverParam.optional(),
        brandingId: z
          .string()
          .min(1)
          .optional()
          .describe(
            "Save it in this branding’s content library (its id from listCustomBrandings), for a ministry’s own series, such as a sample’s. Leave it out to save it in the user’s own account."
          ),
        steps: stepsParam.optional(),
      },
      outputSchema: playlistOutputSchema,
    },
    (input) =>
      runStructured(async () => {
        const library = input.brandingId
          ? await service.open(input.brandingId)
          : null;
        const steps = input.steps ?? [];
        withinLimit(steps.length);
        const items = await toItems(steps);
        const address = {
          id: brandings.generateId("playlist"),
          recordName: library?.recordName ?? brandings.userId,
        };
        const saveWith = (heroImageUrl: string | null) => {
          const now = brandings.timestamp();
          return save({
            ...address,
            authorUserId: brandings.userId,
            title: input.title,
            description: input.description?.trim() || null,
            heroImageUrl,
            items,
            ...(library
              ? {
                  draft: true,
                  customizationLocator: `${library.located.recordName}.${library.located.customization.id}`,
                }
              : {}),
            createdAtMs: now,
            updatedAtMs: now,
          });
        };
        const playlist = input.coverImage
          ? await savingCover(
              input.coverImage,
              () => read(locatorOf(address)),
              saveWith
            )
          : await saveWith(null);
        return describePlaylist(playlist, true);
      })
  );

  /**
   * The steps after `changes`, applied in order. Every step number means the
   * step that had it before any change, so one change never shifts the
   * numbers another uses. Throws, naming the change, if any can't be made.
   */
  const applyStepChanges = async (
    items: readonly PlaylistItemData[],
    changes: readonly StepChange[]
  ): Promise<PlaylistItemData[]> => {
    const steps = new NumberedChanges(
      items,
      "step",
      `the playlist had ${items.length} step${items.length === 1 ? "" : "s"}`,
      "getPlaylist"
    );
    for (const [i, change] of changes.entries()) {
      const label = `Change ${i + 1} (${change.action})`;
      switch (change.action) {
        case "add": {
          const added = await Promise.all(
            change.steps.map((step, j) =>
              toItem(step, `${label}, step ${j + 1}`)
            )
          );
          steps.add(added, change, label);
          break;
        }
        case "update": {
          const slot = steps.find(change.step, label);
          slot.value = await updatedItem(
            slot.value,
            change,
            `Step ${change.step}`
          );
          break;
        }
        case "move":
          steps.move(change.step, change, label);
          break;
        case "delete":
          for (const step of change.steps) steps.delete(step, label);
          break;
      }
    }
    return steps.values();
  };

  server.registerTool(
    "updatePlaylist",
    {
      description:
        "Change a playlist in one go: its title, description and cover, and a list of changes to its steps (add, update, move, delete), all applied together and saved once. " +
        "Every step number in the changes means the step that had it before this call, as getPlaylist listed them, so the changes don’t renumber each other. " +
        "If any change can’t be made, nothing is saved. Pass ifUnchangedSince (the updatedAt you last saw) so the call is refused if the playlist was saved since you read it; it’s also refused if a save lands while the call is working. One call can add at most 50 steps.",
      inputSchema: {
        playlist: playlistParam,
        title: z.string().trim().min(1).max(MAX_TITLE_LENGTH).optional(),
        description: z
          .string()
          .max(MAX_DESCRIPTION_LENGTH)
          .nullable()
          .optional()
          .describe("null removes it."),
        coverImage: coverParam
          .nullable()
          .optional()
          .describe(`${coverParam.description} null removes it.`),
        changes: z
          .array(stepChange)
          .min(1)
          .max(MAX_CHANGES)
          .optional()
          .describe(
            `Changes to the steps, applied in order (at most ${MAX_CHANGES}).`
          ),
        ifUnchangedSince: z
          .string()
          .optional()
          .describe(
            "The playlist’s updatedAt from your last getPlaylist, createPlaylist or updatePlaylist. If it was saved since (in Seed Bible, or by another call), the call is refused, nothing is changed, and you’re told to read it again."
          ),
      },
      outputSchema: playlistOutputSchema,
    },
    (input) =>
      runStructured(async () => {
        if (
          input.title === undefined &&
          input.description === undefined &&
          input.coverImage === undefined &&
          !input.changes
        ) {
          throw new BrandingEditError(
            "Pass something to change: title, description, coverImage or changes."
          );
        }
        let since: number | undefined;
        if (input.ifUnchangedSince !== undefined) {
          since = Date.parse(input.ifUnchangedSince);
          if (Number.isNaN(since)) {
            throw new BrandingEditError(
              `"${input.ifUnchangedSince}" isn’t a time. Pass the updatedAt a playlist tool answered with.`
            );
          }
        }
        // Before anything is fetched, so an oversized batch costs nothing.
        const adding = (input.changes ?? []).reduce(
          (sum, change) =>
            change.action === "add" ? sum + change.steps.length : sum,
          0
        );
        if (adding > MAX_STEPS_PER_CALL) {
          throw new BrandingEditError(
            `One call can add at most ${MAX_STEPS_PER_CALL} steps; these changes add ${adding}. Split them over several calls.`
          );
        }
        const current = await readOwn(input.playlist);
        const deleting = new Set(
          (input.changes ?? []).flatMap((change) =>
            change.action === "delete"
              ? change.steps.filter((n) => n <= current.items.length)
              : []
          )
        );
        withinLimit(current.items.length + adding - deleting.size);
        if (since !== undefined && current.updatedAtMs !== since) {
          throw new BrandingEditError(
            `The playlist has been changed since ${input.ifUnchangedSince} (it was last saved at ${new Date(current.updatedAtMs).toISOString()}), so nothing was changed. Read it again with getPlaylist, then send the changes against its current steps.`
          );
        }
        const items = input.changes
          ? await applyStepChanges(current.items, input.changes)
          : current.items;
        withinLimit(items.length);
        const saveWith = async (heroImageUrl: string | null) => {
          // Fetching previews and the cover can take seconds; a save made
          // meanwhile (in the app, or by another call) would be overwritten.
          // The records server can't write only-if-unchanged, so this narrows
          // the gap to the moment between this read and the write.
          const latest = await read(input.playlist);
          if (latest.updatedAtMs !== current.updatedAtMs) {
            throw new BrandingEditError(
              `The playlist was saved by someone else while these changes were being made (at ${new Date(latest.updatedAtMs).toISOString()}), so nothing was changed. Read it again with getPlaylist, then send the changes against its current steps.`
            );
          }
          return save({
            ...current,
            ...(input.title !== undefined ? { title: input.title } : {}),
            ...(input.description !== undefined
              ? { description: input.description?.trim() || null }
              : {}),
            heroImageUrl,
            items,
            updatedAtMs: brandings.timestamp(),
          });
        };
        const playlist = input.coverImage
          ? await savingCover(
              input.coverImage,
              () => read(input.playlist),
              saveWith
            )
          : await saveWith(
              input.coverImage === null ? null : (current.heroImageUrl ?? null)
            );
        return describePlaylist(playlist, true);
      })
  );

  server.registerTool(
    "publishPlaylist",
    {
      description:
        "Publish a playlist in a branding’s content library, so anyone with its link can open it and it can be featured on a showcase; unpublish: true takes it back to a draft. A playlist in the user’s own account is always public, so this only confirms it. Publishing needs a title and at least one step.",
      inputSchema: {
        playlist: playlistParam,
        unpublish: z
          .boolean()
          .optional()
          .describe(
            "Take it back to a draft only the library’s team can open."
          ),
      },
      outputSchema: playlistOutputSchema,
      annotations: { idempotentHint: true },
    },
    (input) =>
      runStructured(async () => {
        const current = await readOwn(input.playlist);
        if (!isContentLibraryRecord(current.recordName)) {
          if (input.unpublish) {
            throw new BrandingEditError(
              "A playlist in the user’s own account is always public; it can’t be made a draft. Delete it in Seed Bible to take it down."
            );
          }
          return describePlaylist(current, false);
        }
        if (!input.unpublish) {
          if (!current.title?.trim() || current.items.length === 0) {
            throw new BrandingEditError(
              "Give the playlist a title and at least one step before publishing it."
            );
          }
          if (!current.draft) return describePlaylist(current, false);
        } else if (current.draft) {
          return describePlaylist(current, false);
        }
        const playlist = await save({
          ...current,
          draft: input.unpublish ? true : undefined,
          updatedAtMs: brandings.timestamp(),
        });
        return describePlaylist(playlist, false);
      })
  );

  server.registerTool(
    "getPlaylist",
    {
      description:
        "Show a playlist: its title, description, cover, whether it’s published, every step, and its share link.",
      inputSchema: { playlist: playlistParam },
      outputSchema: playlistOutputSchema,
      annotations: { readOnlyHint: true },
    },
    (input) =>
      runStructured(async () =>
        describePlaylist(await read(input.playlist), true)
      )
  );

  server.registerTool(
    "listPlaylists",
    {
      description:
        "List the user’s own playlists, or with brandingId the playlists in that branding’s content library (drafts and published), newest first, each with its share link.",
      inputSchema: {
        brandingId: z
          .string()
          .min(1)
          .optional()
          .describe("List this branding’s library’s playlists instead."),
      },
      outputSchema: {
        playlists: z.array(z.object(playlistOutputSchema)),
      },
      annotations: { readOnlyHint: true },
    },
    (input) =>
      runStructured(async () => {
        const recordName = input.brandingId
          ? (await service.open(input.brandingId)).recordName
          : brandings.userId;
        const markers = isContentLibraryRecord(recordName)
          ? [PUBLIC_PLAYLIST_MARKER, CONTENT_PLAYLIST_DRAFT_MARKER]
          : [PUBLIC_PLAYLIST_MARKER];
        const playlists: Playlist[] = [];
        for (const marker of markers) {
          const result = await client.listAllDataByMarker(recordName, marker);
          if (!result.success) fail(result, "list the playlists");
          for (const entry of result.items) {
            const parsed = PlaylistSchema.safeParse(entry.data);
            if (!parsed.success) continue;
            // Whether it's published is what its marker says, as the app reads it.
            playlists.push({
              ...parsed.data,
              draft: marker === CONTENT_PLAYLIST_DRAFT_MARKER || undefined,
            });
          }
        }
        playlists.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
        return {
          playlists: playlists.map((p) => describePlaylist(p, false)),
        };
      })
  );
}
