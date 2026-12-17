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
  type VerseRef,
} from "../../../packages/seed-bible/seed-bible/managers/playlistSchema";
import {
  isContentLibraryRecord,
  playlistMarker,
  PUBLIC_PLAYLIST_MARKER,
  CONTENT_PLAYLIST_DRAFT_MARKER,
} from "../../../packages/seed-bible/seed-bible/managers/customContent/schema";
import {
  formatContentReference,
  parsePassages,
} from "../../../packages/seed-bible/seed-bible/managers/customContent/passages";
import { saveCollection } from "../../../packages/seed-bible/seed-bible/managers/customContent/publish";
import {
  buildSharedPagePath,
  parseRecordLocator,
} from "../../../packages/seed-bible/seed-bible/managers/SharedPagePath";
import { withCustomizationParam } from "../../../packages/seed-bible/seed-bible/managers/EmbedMode";
import { toLinkPreview } from "../../../packages/seed-bible/seed-bible/managers/linkPreview";
import { BrandingEditError, SEED_BIBLE_ORIGIN } from "./branding";
import { fail, unwrap } from "./branding-service";
import type { ContentService } from "./content-service";
import { linkOnlyTranslation, resolveTranslationId } from "./bible";
import { loadImage } from "./images";
import { playlistLocatorFrom } from "./showcase-tools";
import { runStructured } from "./branding-tools";

const MAX_TITLE_LENGTH = 200;
const MAX_DESCRIPTION_LENGTH = 2000;
const MAX_NOTE_LENGTH = 10_000;
/** Steps one call can add; a playlist can grow past it over several calls. */
const MAX_STEPS_PER_CALL = 50;
const MAX_STEPS = 200;
const MAX_COVER_BYTES = 5 * 1024 * 1024;
const COVER_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
] as const;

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

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * A note's plain text as the HTML the app stores: a paragraph for each
 * blank-line-separated block, with its single line breaks kept.
 */
export function noteHtml(text: string): string {
  return text
    .trim()
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => `<p>${escapeHtml(block).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

/** A stored note's HTML as plain text, for showing a step back. */
function plainText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>\s*<p[^>]*>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .trim();
}

const stepInput = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("passage"),
    passage: z
      .string()
      .min(1)
      .max(100)
      .describe(
        'One passage, e.g. "John 3:16-21", "Psalm 23" or "Romans 8:38-9:2".'
      ),
    note: z
      .string()
      .max(MAX_NOTE_LENGTH)
      .optional()
      .describe(
        "Plain text shown beside the passage while it plays, such as the sermon’s main point. Blank lines start new paragraphs."
      ),
    noteTitle: z
      .string()
      .max(MAX_TITLE_LENGTH)
      .optional()
      .describe("A heading for the note."),
    translation: z
      .string()
      .optional()
      .describe(
        "A translation id from listTranslations() to show this passage in. Without one, readers see it in their own translation."
      ),
  }),
  z.object({
    type: z.literal("link"),
    url: z
      .url({ protocol: /^https?$/ })
      .max(2048)
      .describe(
        "The page or video. A YouTube or Vimeo video (or a video file) plays inside the step; any other page is shown in a frame with a button to open it."
      ),
    title: z
      .string()
      .max(MAX_TITLE_LENGTH)
      .optional()
      .describe(
        "The step’s title. Without one, the page’s own title is shown."
      ),
    transcript: z
      .boolean()
      .optional()
      .describe(
        "Show the video’s transcript below it, where one is available."
      ),
  }),
  z.object({
    type: z.literal("note"),
    title: z.string().max(MAX_TITLE_LENGTH).optional(),
    text: z
      .string()
      .min(1)
      .max(MAX_NOTE_LENGTH)
      .describe(
        "The note, in plain text, such as an introduction or a discussion question. Blank lines start new paragraphs."
      ),
  }),
]);

type StepInput = z.infer<typeof stepInput>;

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

const coverParam = z
  .url({ protocol: /^https?$/ })
  .max(2048)
  .describe(
    "A public link to the cover image (PNG, JPEG, WebP or GIF, up to 5 MB; 4:3 looks best), such as the series’ artwork. It’s copied into Seed Bible, so the cover stays if the original moves."
  );

function stepSummary(item: PlaylistItemData, index: number) {
  const number = index + 1;
  switch (item.type) {
    case "bible-verse": {
      const passage = formatContentReference({
        book: item.ref.bookId,
        chapter: item.ref.chapter,
        endChapter: item.ref.endChapter,
        verse: item.ref.verse,
        endVerse: item.ref.endVerse,
      });
      return {
        number,
        type: item.compare ? ("compare" as const) : ("passage" as const),
        passage,
        ...(item.noteTitle ? { noteTitle: item.noteTitle } : {}),
        ...(item.note ? { note: plainText(item.note) } : {}),
        ...(item.translationId ? { translation: item.translationId } : {}),
      };
    }
    case "link":
      return {
        number,
        type: "link" as const,
        url: item.url,
        ...(item.title || item.preview?.title
          ? { title: item.title || item.preview?.title }
          : {}),
      };
    case "html":
      return {
        number,
        type: item.question ? ("question" as const) : ("note" as const),
        ...(item.title ? { title: item.title } : {}),
        text: plainText(item.html),
      };
  }
}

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

const stepOutput = z.object({
  number: z.number(),
  type: z.enum(["passage", "compare", "link", "note", "question"]),
  passage: z.string().optional(),
  noteTitle: z.string().optional(),
  note: z.string().optional(),
  translation: z.string().optional(),
  url: z.string().optional(),
  title: z.string().optional(),
  text: z.string().optional(),
});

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
    fetchImpl?: typeof fetch;
  }
) {
  const { service } = options;
  const brandings = service.brandings;
  const client = brandings.client;

  const translationFor = async (requested: string): Promise<string> => {
    const id =
      linkOnlyTranslation(requested) ??
      (await resolveTranslationId(options.apiBase, requested));
    if (!id) {
      throw new BrandingEditError(
        `Unknown translation "${requested}". Use an id from listTranslations(), e.g. "BSB" or "eng_kjv".`
      );
    }
    return id;
  };

  /** The verses `text` names, for a passage step; `label` names the step in errors. */
  const passageRef = (text: string, label: string): VerseRef => {
    const { references } = parsePassages(text);
    const reference = references[0];
    if (!reference || references.length > 1) {
      throw new BrandingEditError(
        `${label}: "${text}" isn’t one passage. Give one per step, such as "John 3:16-21" or "Psalm 23".`
      );
    }
    return {
      bookId: reference.book,
      chapter: reference.chapter,
      ...(reference.endChapter !== undefined
        ? { endChapter: reference.endChapter }
        : {}),
      ...(reference.verse !== undefined ? { verse: reference.verse } : {}),
      ...(reference.endVerse !== undefined
        ? { endVerse: reference.endVerse }
        : {}),
    };
  };

  /**
   * The page's title and image, which the play view shows, as the editor
   * saves them when a link is added there.
   */
  const linkPreviewFor = async (url: string) => {
    const result = await client.getLinkPreview(url);
    return result.success ? toLinkPreview(result) : null;
  };

  const toItem = async (
    step: StepInput,
    index: number
  ): Promise<PlaylistItemData> => {
    switch (step.type) {
      case "passage": {
        const note = step.note?.trim() ? noteHtml(step.note) : undefined;
        return {
          type: "bible-verse",
          ref: passageRef(step.passage, `Step ${index + 1}`),
          ...(step.translation
            ? { translationId: await translationFor(step.translation) }
            : {}),
          ...(note ? { note } : {}),
          ...(note && step.noteTitle?.trim()
            ? { noteTitle: step.noteTitle.trim() }
            : {}),
        };
      }
      case "link": {
        const preview = await linkPreviewFor(step.url);
        return {
          type: "link",
          url: step.url,
          embed: true,
          ...(step.title?.trim() ? { title: step.title.trim() } : {}),
          ...(preview ? { preview } : {}),
          ...(step.transcript ? { transcript: true } : {}),
        };
      }
      case "note":
        return {
          type: "html",
          html: noteHtml(step.text),
          ...(step.title?.trim() ? { title: step.title.trim() } : {}),
        };
    }
  };

  const toItems = (steps: StepInput[]) =>
    Promise.all(steps.map((step, i) => toItem(step, i)));

  /** Copies a cover image into the user's own files, as the editor uploads one. */
  const uploadCover = async (url: string): Promise<string> => {
    const image = await loadImage(
      { url },
      {
        maxBytes: MAX_COVER_BYTES,
        allowedTypes: COVER_MIME_TYPES,
        fetchImpl: options.fetchImpl,
      }
    );
    return unwrap(
      await client.uploadFile(brandings.userId, image.bytes, image.mimeType, [
        "publicRead",
      ]),
      "upload the cover image"
    ).url;
  };

  /** The playlist `text` names, as it's saved now. */
  const read = async (text: string): Promise<Playlist> => {
    const locator = playlistLocatorFrom(text);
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
        throw new BrandingEditError(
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
        "Give its steps here or add them with addPlaylistSteps. The result has its share link.",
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
        const [items, heroImageUrl] = await Promise.all([
          toItems(steps),
          input.coverImage ? uploadCover(input.coverImage) : null,
        ]);
        const now = brandings.timestamp();
        const playlist = await save({
          id: brandings.generateId("playlist"),
          recordName: library?.recordName ?? brandings.userId,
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
        return describePlaylist(playlist, true);
      })
  );

  server.registerTool(
    "addPlaylistSteps",
    {
      description:
        "Add steps to a playlist: a passage (with an optional note beside it), a link or video, or a note on its own. They go at the end unless position is given.",
      inputSchema: {
        playlist: playlistParam,
        steps: stepsParam,
        position: z
          .number()
          .int()
          .min(1)
          .optional()
          .describe(
            "Where the first new step goes: 1 puts them at the start. Defaults to the end."
          ),
      },
      outputSchema: playlistOutputSchema,
    },
    (input) =>
      runStructured(async () => {
        const current = await readOwn(input.playlist);
        withinLimit(current.items.length + input.steps.length);
        const added = await toItems(input.steps);
        const at = Math.min(
          (input.position ?? current.items.length + 1) - 1,
          current.items.length
        );
        const items = [...current.items];
        items.splice(at, 0, ...added);
        const playlist = await save({
          ...current,
          items,
          updatedAtMs: brandings.timestamp(),
        });
        return describePlaylist(playlist, true);
      })
  );

  server.registerTool(
    "updatePlaylist",
    {
      description:
        "Change a playlist’s title, description or cover. Only what you pass changes. To change its steps, use addPlaylistSteps, updatePlaylistStep, movePlaylistStep and deletePlaylistSteps.",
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
      },
      outputSchema: playlistOutputSchema,
      annotations: { idempotentHint: true },
    },
    (input) =>
      runStructured(async () => {
        const current = await readOwn(input.playlist);
        const heroImageUrl =
          input.coverImage === undefined
            ? current.heroImageUrl
            : input.coverImage === null
              ? null
              : await uploadCover(input.coverImage);
        const playlist = await save({
          ...current,
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.description !== undefined
            ? { description: input.description?.trim() || null }
            : {}),
          heroImageUrl,
          updatedAtMs: brandings.timestamp(),
        });
        return describePlaylist(playlist, true);
      })
  );

  /** Throws unless `playlist` has every step in `numbers`. */
  const checkSteps = (playlist: Playlist, numbers: readonly number[]) => {
    const missing = numbers.filter((n) => n > playlist.items.length);
    if (missing.length > 0) {
      throw new BrandingEditError(
        `The playlist has ${playlist.items.length} step${playlist.items.length === 1 ? "" : "s"}, so it has no step ${missing.join(", ")}. getPlaylist lists them.`
      );
    }
  };

  const stepNumber = z
    .number()
    .int()
    .min(1)
    .describe("The step’s number, from 1, as getPlaylist lists them.");

  server.registerTool(
    "updatePlaylistStep",
    {
      description:
        "Change one step of a playlist, keeping its place and anything you don’t pass. " +
        "A passage step takes passage, note, noteTitle and translation; a link step takes url, title and transcript; a note step takes title and text. null removes an optional field. " +
        "To make a step a different kind, delete it and add the new one where it was.",
      inputSchema: {
        playlist: playlistParam,
        step: stepNumber,
        passage: z
          .string()
          .min(1)
          .max(100)
          .optional()
          .describe('A passage step’s passage, e.g. "John 3:16-21".'),
        note: z
          .string()
          .max(MAX_NOTE_LENGTH)
          .nullable()
          .optional()
          .describe(
            "A passage step’s note, in plain text; blank lines start new paragraphs."
          ),
        noteTitle: z.string().max(MAX_TITLE_LENGTH).nullable().optional(),
        translation: z
          .string()
          .nullable()
          .optional()
          .describe(
            "A passage step’s translation id; null shows it in each reader’s own."
          ),
        url: z
          .url({ protocol: /^https?$/ })
          .max(2048)
          .optional()
          .describe("A link step’s page or video."),
        title: z
          .string()
          .max(MAX_TITLE_LENGTH)
          .nullable()
          .optional()
          .describe("A link or note step’s title."),
        transcript: z
          .boolean()
          .optional()
          .describe("Whether a link step shows its video’s transcript."),
        text: z
          .string()
          .min(1)
          .max(MAX_NOTE_LENGTH)
          .optional()
          .describe(
            "A note step’s text, in plain text; blank lines start new paragraphs."
          ),
      },
      outputSchema: playlistOutputSchema,
      annotations: { idempotentHint: true },
    },
    (input) =>
      runStructured(async () => {
        const { playlist: locator, step, ...changes } = input;
        const given = Object.keys(changes).filter(
          (key) => changes[key as keyof typeof changes] !== undefined
        );
        if (given.length === 0) {
          throw new BrandingEditError(
            "Pass at least one field of the step to change."
          );
        }
        const current = await readOwn(locator);
        checkSteps(current, [step]);
        const item = current.items[step - 1]!;
        const kind = stepSummary(item, step - 1).type;
        const fits: Record<typeof kind, readonly string[]> = {
          passage: ["passage", "note", "noteTitle", "translation"],
          compare: ["note", "noteTitle", "translation"],
          link: ["url", "title", "transcript"],
          note: ["title", "text"],
          question: ["title", "text"],
        };
        const wrong = given.filter((key) => !fits[kind].includes(key));
        if (wrong.length > 0) {
          throw new BrandingEditError(
            `Step ${step} is a ${kind} step, which has no ${wrong.join(", ")}. It takes ${fits[kind].join(", ")}.` +
              (kind === "compare" && wrong.includes("passage")
                ? " A compare step’s passages are changed in Seed Bible."
                : "")
          );
        }
        const text = (value: string | null | undefined) =>
          value?.trim() || undefined;
        let updated: PlaylistItemData;
        switch (item.type) {
          case "bible-verse": {
            const note =
              changes.note === undefined
                ? item.note
                : changes.note?.trim()
                  ? noteHtml(changes.note)
                  : undefined;
            const noteTitle =
              changes.noteTitle === undefined
                ? item.noteTitle
                : text(changes.noteTitle);
            const translationId =
              changes.translation === undefined
                ? item.translationId
                : changes.translation
                  ? await translationFor(changes.translation)
                  : undefined;
            updated = {
              ...item,
              ref:
                changes.passage === undefined
                  ? item.ref
                  : passageRef(changes.passage, `Step ${step}`),
              note,
              // A heading without a note shows nothing, as in the editor.
              noteTitle: note ? noteTitle : undefined,
              translationId,
            };
            break;
          }
          case "link": {
            const url = changes.url ?? item.url;
            const preview =
              url === item.url
                ? item.preview
                : ((await linkPreviewFor(url)) ?? undefined);
            updated = {
              ...item,
              url,
              preview,
              title:
                changes.title === undefined ? item.title : text(changes.title),
              transcript:
                changes.transcript === undefined
                  ? item.transcript
                  : changes.transcript || undefined,
            };
            break;
          }
          case "html":
            updated = {
              ...item,
              html:
                changes.text === undefined ? item.html : noteHtml(changes.text),
              title:
                changes.title === undefined ? item.title : text(changes.title),
            };
            break;
        }
        const items = [...current.items];
        items[step - 1] = updated;
        const playlist = await save({
          ...current,
          items,
          updatedAtMs: brandings.timestamp(),
        });
        return describePlaylist(playlist, true);
      })
  );

  server.registerTool(
    "movePlaylistStep",
    {
      description:
        "Move one step of a playlist to another place; the steps between shift to make room. Numbers are from 1, as getPlaylist lists them.",
      inputSchema: {
        playlist: playlistParam,
        step: stepNumber,
        to: z
          .number()
          .int()
          .min(1)
          .describe(
            "The number the step has afterwards: 1 makes it the first step."
          ),
      },
      outputSchema: playlistOutputSchema,
      annotations: { idempotentHint: true },
    },
    (input) =>
      runStructured(async () => {
        const current = await readOwn(input.playlist);
        checkSteps(current, [input.step, input.to]);
        if (input.step === input.to) return describePlaylist(current, true);
        const items = [...current.items];
        const [moved] = items.splice(input.step - 1, 1);
        items.splice(input.to - 1, 0, moved!);
        const playlist = await save({
          ...current,
          items,
          updatedAtMs: brandings.timestamp(),
        });
        return describePlaylist(playlist, true);
      })
  );

  server.registerTool(
    "deletePlaylistSteps",
    {
      description:
        "Delete steps from a playlist by their numbers, from 1, as getPlaylist lists them. The steps after them move up.",
      inputSchema: {
        playlist: playlistParam,
        steps: z
          .array(z.number().int().min(1))
          .min(1)
          .describe("The numbers of the steps to delete."),
      },
      outputSchema: playlistOutputSchema,
      annotations: { destructiveHint: true },
    },
    (input) =>
      runStructured(async () => {
        const current = await readOwn(input.playlist);
        checkSteps(current, input.steps);
        const remove = new Set(input.steps);
        const playlist = await save({
          ...current,
          items: current.items.filter((_, i) => !remove.has(i + 1)),
          updatedAtMs: brandings.timestamp(),
        });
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
