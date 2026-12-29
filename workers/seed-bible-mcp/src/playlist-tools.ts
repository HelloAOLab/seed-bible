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
import { fail } from "./branding-service";
import type { ContentService } from "./content-service";
import { linkOnlyTranslation, resolveTranslationId } from "./bible";
import {
  IMAGE_ID_PATTERN,
  MAX_IMAGE_BYTES,
  PHOTO_MIME_TYPES,
  type ImageLibrary,
  type UploadedCover,
} from "./image-library";
import { loadImage } from "./images";
import { playlistLocatorFrom } from "./showcase-tools";
import { runStructured } from "./branding-tools";
import escapeHtml from "escape-html";

const MAX_TITLE_LENGTH = 200;
const MAX_DESCRIPTION_LENGTH = 2000;
const MAX_NOTE_LENGTH = 10_000;
/** Steps one call can add; a playlist can grow past it over several calls. */
const MAX_STEPS_PER_CALL = 50;
const MAX_STEPS = 200;
/** Changes one updatePlaylist call can make to the steps. */
const MAX_CHANGES = 100;

class PlaylistNotFoundError extends BrandingEditError {}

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
  return (
    html
      .replace(/<br\s*\/?>/gi, "\n")
      // A list item's own paragraph (as TipTap writes them) is part of the item.
      .replace(/<\/p>\s*<\/li>/gi, "</li>")
      .replace(/<li[^>]*>\s*(?:<p[^>]*>)?/gi, "- ")
      .replace(/<\/li>/gi, "\n")
      .replace(/<\/(?:p|h[1-6]|blockquote|div|ul|ol)>/gi, "\n\n")
      .replace(/<[^>]+>/g, "")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
  );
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
  .union([
    z.url({ protocol: /^https?$/ }).max(2048),
    z.string().regex(IMAGE_ID_PATTERN),
  ])
  .describe(
    "The cover image (PNG, JPEG, WebP or GIF, up to 5 MB; 4:3 looks best): a public link, such as to the series’ artwork, or the id of one of the user’s saved images from listMyImages. A link’s image is copied into Seed Bible, so the cover stays if the original moves. A private image is copied too, without the camera’s hidden details, and the copy is public: only use one when the user chose it as the cover. A new cover is listed in listMyImages."
  );

type StepKind = "passage" | "compare" | "link" | "note" | "question";

function stepKind(item: PlaylistItemData): StepKind {
  switch (item.type) {
    case "bible-verse":
      return item.compare ? "compare" : "passage";
    case "link":
      return "link";
    case "html":
      return item.question ? "question" : "note";
  }
}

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

/** What an update can change; which fields fit depends on the step’s kind. */
const stepFields = {
  passage: z
    .string()
    .min(1)
    .max(100)
    .optional()
    .describe('Passage steps: the passage, e.g. "John 3:16-21".'),
  note: z
    .string()
    .max(MAX_NOTE_LENGTH)
    .nullable()
    .optional()
    .describe(
      "Passage and compare steps: the note, in plain text; blank lines start new paragraphs. A new note replaces any formatting the old one had (lists, headings, bold) with plain paragraphs."
    ),
  noteTitle: z
    .string()
    .max(MAX_TITLE_LENGTH)
    .nullable()
    .optional()
    .describe("Passage and compare steps: the note’s heading."),
  translation: z
    .string()
    .nullable()
    .optional()
    .describe(
      "Passage and compare steps: a translation id; null shows it in each reader’s own."
    ),
  url: z
    .url({ protocol: /^https?$/ })
    .max(2048)
    .optional()
    .describe("Link steps: the page or video."),
  title: z
    .string()
    .max(MAX_TITLE_LENGTH)
    .nullable()
    .optional()
    .describe("Link, note and question steps: the title."),
  transcript: z
    .boolean()
    .optional()
    .describe("Link steps: whether the video’s transcript shows."),
  text: z
    .string()
    .min(1)
    .max(MAX_NOTE_LENGTH)
    .optional()
    .describe(
      "Note and question steps: the text, in plain text; blank lines start new paragraphs. New text replaces any formatting the old text had (lists, headings, bold) with plain paragraphs."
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
type StepFields = {
  [K in keyof typeof stepFields]?: z.infer<(typeof stepFields)[K]>;
};
type Placement = { before?: number; after?: number };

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
        type: stepKind(item),
        passage,
        ...(item.noteTitle ? { noteTitle: item.noteTitle } : {}),
        ...(item.note ? { note: plainText(item.note) } : {}),
        ...(item.translationId ? { translation: item.translationId } : {}),
      };
    }
    case "link":
      return {
        number,
        type: stepKind(item),
        url: item.url,
        ...(item.title || item.preview?.title
          ? { title: item.title || item.preview?.title }
          : {}),
      };
    case "html":
      return {
        number,
        type: stepKind(item),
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
    images: ImageLibrary;
    /** Whether the user agreed to share their saved images. */
    canUseImages: boolean;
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
    const { references, unrecognized } = parsePassages(text);
    const reference = references[0];
    // A part it couldn't read counts too, so "Romans 8:28; Romans 8:99"
    // isn't saved as Romans 8:28 alone.
    if (!reference || references.length + unrecognized.length > 1) {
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
    label: string
  ): Promise<PlaylistItemData> => {
    switch (step.type) {
      case "passage": {
        const note = step.note?.trim() ? noteHtml(step.note) : undefined;
        return {
          type: "bible-verse",
          ref: passageRef(step.passage, label),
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
    Promise.all(steps.map((step, i) => toItem(step, `Step ${i + 1}`)));

  /**
   * Copies a cover image into the user's own files, as the editor uploads
   * one, so anyone who opens the playlist can see it.
   */
  const uploadCover = async (cover: string): Promise<UploadedCover> => {
    if (IMAGE_ID_PATTERN.test(cover)) {
      if (!options.canUseImages) {
        throw new BrandingEditError(
          "This app was connected before Seed Bible asked permission to share the user’s saved images, so it can’t use one as a cover. They can disconnect Seed Bible in this app and connect it again, or give a public link to the image."
        );
      }
      const saved = await options.images.get(cover);
      return saved.visibility === "private"
        ? options.images.publicCopy(saved)
        : { url: saved.url };
    }
    return options.images.addCover(
      await loadImage(
        { url: cover },
        {
          maxBytes: MAX_IMAGE_BYTES,
          allowedTypes: PHOTO_MIME_TYPES,
          fetchImpl: options.fetchImpl,
        }
      )
    );
  };

  /**
   * Uploads `cover` and hands its link to `save`. Call it only once everything
   * else about the change is known to be right: the upload is public. If the
   * playlist then isn't saved, the upload is taken back.
   */
  const savingCover = async (
    cover: string,
    locator: string,
    save: (url: string) => Promise<Playlist>
  ): Promise<Playlist> => {
    const uploaded = await uploadCover(cover);
    try {
      return await save(uploaded.url);
    } catch (error) {
      // A save can go through although its answer was lost, and then the
      // playlist needs the cover.
      const isUnused = await read(locator).then(
        (playlist) => playlist.heroImageUrl !== uploaded.url,
        (readError) => readError instanceof PlaylistNotFoundError
      );
      if (isUnused) await options.images.discardCover(uploaded);
      throw error;
    }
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
        throw new PlaylistNotFoundError(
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
          ? await savingCover(input.coverImage, locatorOf(address), saveWith)
          : await saveWith(null);
        return describePlaylist(playlist, true);
      })
  );

  /** Fields an update can change, by the kind of step. */
  const UPDATABLE: Record<StepKind, readonly (keyof StepFields)[]> = {
    passage: ["passage", "note", "noteTitle", "translation"],
    compare: ["note", "noteTitle", "translation"],
    link: ["url", "title", "transcript"],
    note: ["title", "text"],
    question: ["title", "text"],
  };

  /** `item` with `fields` changed; what isn't passed stays, null removes. */
  const updatedItem = async (
    item: PlaylistItemData,
    fields: StepFields,
    label: string
  ): Promise<PlaylistItemData> => {
    const given = (Object.keys(stepFields) as (keyof StepFields)[]).filter(
      (key) => fields[key] !== undefined
    );
    if (given.length === 0) {
      throw new BrandingEditError(
        `${label}: pass at least one field to change.`
      );
    }
    const kind = stepKind(item);
    const wrong = given.filter((key) => !UPDATABLE[kind].includes(key));
    if (wrong.length > 0) {
      throw new BrandingEditError(
        `${label} is a ${kind} step, which has no ${wrong.join(", ")}. It takes ${UPDATABLE[kind].join(", ")}.` +
          (kind === "compare" && wrong.includes("passage")
            ? " A compare step’s passages are changed in Seed Bible."
            : "") +
          " To make it a different kind of step, delete it and add the new one in its place."
      );
    }
    const text = (value: string | null | undefined) =>
      value?.trim() || undefined;
    switch (item.type) {
      case "bible-verse": {
        const note =
          fields.note === undefined
            ? item.note
            : fields.note?.trim()
              ? noteHtml(fields.note)
              : undefined;
        const noteTitle =
          fields.noteTitle === undefined
            ? item.noteTitle
            : text(fields.noteTitle);
        return {
          ...item,
          ref:
            fields.passage === undefined
              ? item.ref
              : passageRef(fields.passage, label),
          note,
          // A heading without a note shows nothing, as in the editor.
          noteTitle: note ? noteTitle : undefined,
          translationId:
            fields.translation === undefined
              ? item.translationId
              : fields.translation
                ? await translationFor(fields.translation)
                : undefined,
        };
      }
      case "link": {
        const url = fields.url ?? item.url;
        return {
          ...item,
          url,
          preview:
            url === item.url
              ? item.preview
              : ((await linkPreviewFor(url)) ?? undefined),
          title: fields.title === undefined ? item.title : text(fields.title),
          transcript:
            fields.transcript === undefined
              ? item.transcript
              : fields.transcript || undefined,
        };
      }
      case "html":
        return {
          ...item,
          html: fields.text === undefined ? item.html : noteHtml(fields.text),
          title: fields.title === undefined ? item.title : text(fields.title),
        };
    }
  };

  /**
   * The steps after `changes`, applied in order. Every step number means the
   * step that had it before any change, so one change never shifts the
   * numbers another uses. Throws, naming the change, if any can't be made.
   */
  const applyStepChanges = async (
    items: readonly PlaylistItemData[],
    changes: readonly StepChange[]
  ): Promise<PlaylistItemData[]> => {
    interface Slot {
      item: PlaylistItemData;
      /** The step's number before the changes; null for one they add. */
      number: number | null;
    }
    /** Steps this call has put somewhere: added or moved. */
    const placed = new Set<Slot>();
    const slots: Slot[] = items.map((item, i) => ({ item, number: i + 1 }));
    const byNumber = new Map(slots.map((slot) => [slot.number!, slot]));
    const deleted = new Set<number>();

    for (const [i, change] of changes.entries()) {
      const label = `Change ${i + 1} (${change.action})`;
      const find = (number: number, what: string): Slot => {
        const slot = byNumber.get(number);
        if (!slot) {
          throw new BrandingEditError(
            `${label}: the playlist had ${items.length} step${items.length === 1 ? "" : "s"}, so it has no ${what} ${number}. Step numbers are the ones getPlaylist listed, before any of these changes.`
          );
        }
        if (deleted.has(number)) {
          throw new BrandingEditError(
            `${label}: step ${number} is deleted by an earlier change.`
          );
        }
        return slot;
      };
      /**
       * Where new or moved steps go: just before `before`, or just after
       * `after` and any steps already added or moved right after it, so
       * several changes placed after one step keep their order. The end by
       * default.
       */
      const placeFor = (where: Placement): number => {
        if (where.before !== undefined && where.after !== undefined) {
          throw new BrandingEditError(
            `${label}: give before or after, not both.`
          );
        }
        if (where.before !== undefined) {
          return slots.indexOf(find(where.before, "step"));
        }
        if (where.after !== undefined) {
          let at = slots.indexOf(find(where.after, "step")) + 1;
          while (at < slots.length && placed.has(slots[at]!)) at++;
          return at;
        }
        return slots.length;
      };

      switch (change.action) {
        case "add": {
          const added = await Promise.all(
            change.steps.map((step, j) =>
              toItem(step, `${label}, step ${j + 1}`)
            )
          );
          const newSlots = added.map((item) => ({ item, number: null }));
          slots.splice(placeFor(change), 0, ...newSlots);
          for (const slot of newSlots) placed.add(slot);
          break;
        }
        case "update": {
          const slot = find(change.step, "step");
          slot.item = await updatedItem(
            slot.item,
            change,
            `Step ${change.step}`
          );
          break;
        }
        case "move": {
          if (change.before === undefined && change.after === undefined) {
            throw new BrandingEditError(
              `${label}: say where step ${change.step} goes, with before or after.`
            );
          }
          if (change.before === change.step || change.after === change.step) {
            throw new BrandingEditError(
              `${label}: a step can’t be moved next to itself.`
            );
          }
          const slot = find(change.step, "step");
          slots.splice(slots.indexOf(slot), 1);
          slots.splice(placeFor(change), 0, slot);
          placed.add(slot);
          break;
        }
        case "delete": {
          for (const step of change.steps) {
            const slot = find(step, "step");
            slots.splice(slots.indexOf(slot), 1);
            deleted.add(step);
          }
          break;
        }
      }
    }
    return slots.map((slot) => slot.item);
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
          ? await savingCover(input.coverImage, input.playlist, saveWith)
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
