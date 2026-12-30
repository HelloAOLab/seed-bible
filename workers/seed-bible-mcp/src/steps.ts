// The steps playlists and reading plans are made of (passages with notes,
// links and videos, and notes of their own): how a tool takes them, checks
// them, stores them, shows them back, and changes a numbered list of them.
import * as z from "zod/v4";
import type {
  PlaylistItemData,
  VerseRef,
} from "../../../packages/seed-bible/seed-bible/managers/playlistSchema";
import {
  formatContentReference,
  parsePassages,
} from "../../../packages/seed-bible/seed-bible/managers/customContent/passages";
import { toLinkPreview } from "../../../packages/seed-bible/seed-bible/managers/linkPreview";
import { BrandingEditError } from "./branding";
import type { BrandingService } from "./branding-service";
import { linkOnlyTranslation, resolveTranslationId } from "./bible";
import {
  IMAGE_ID_PATTERN,
  MAX_IMAGE_BYTES,
  PHOTO_MIME_TYPES,
  type ImageLibrary,
  type UploadedCover,
} from "./image-library";
import { loadImage } from "./images";
import escapeHtml from "escape-html";

export const MAX_TITLE_LENGTH = 200;
export const MAX_DESCRIPTION_LENGTH = 2000;
export const MAX_NOTE_LENGTH = 10_000;

/** The playlist or reading plan asked for isn't there. */
export class CollectionNotFoundError extends BrandingEditError {}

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

export const stepInput = z.discriminatedUnion("type", [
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
      .trim()
      .min(1)
      .max(MAX_NOTE_LENGTH)
      .describe(
        "The note, in plain text, such as an introduction or a discussion question. Blank lines start new paragraphs."
      ),
  }),
]);

export type StepInput = z.infer<typeof stepInput>;

export const coverParam = z
  .union([
    z.url({ protocol: /^https?$/ }).max(2048),
    z.string().regex(IMAGE_ID_PATTERN),
  ])
  .describe(
    "The cover image (PNG, JPEG, WebP or GIF, up to 5 MB; 4:3 looks best): a public link, such as to the series’ artwork, or the id of one of the user’s saved images from listMyImages. A link’s image is copied into Seed Bible, so the cover stays if the original moves. A private image is copied too, without the camera’s hidden details, and the copy is public: only use one when the user chose it as the cover. A new cover is listed in listMyImages."
  );

export type StepKind = "passage" | "compare" | "link" | "note" | "question";

export function stepKind(item: PlaylistItemData): StepKind {
  switch (item.type) {
    case "bible-verse":
      return item.compare ? "compare" : "passage";
    case "link":
      return "link";
    case "html":
      return item.question ? "question" : "note";
  }
}

/** What an update can change; which fields fit depends on the step’s kind. */
export const stepFields = {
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
    .trim()
    .min(1)
    .max(MAX_NOTE_LENGTH)
    .optional()
    .describe(
      "Note and question steps: the text, in plain text; blank lines start new paragraphs. New text replaces any formatting the old text had (lists, headings, bold) with plain paragraphs."
    ),
};

export type StepFields = {
  [K in keyof typeof stepFields]?: z.infer<(typeof stepFields)[K]>;
};
export function stepSummary(item: PlaylistItemData, index: number) {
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

export const stepOutput = z.object({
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

/** Fields an update can change, by the kind of step. */
const UPDATABLE: Record<StepKind, readonly (keyof StepFields)[]> = {
  passage: ["passage", "note", "noteTitle", "translation"],
  compare: ["note", "noteTitle", "translation"],
  link: ["url", "title", "transcript"],
  note: ["title", "text"],
  question: ["title", "text"],
};

/** Builds and changes steps, and saves covers, with the signed-in user's account. */
export function createStepBuilder(options: {
  apiBase: string;
  brandings: BrandingService;
  images: ImageLibrary;
  /** Whether the user agreed to share their saved images. */
  canUseImages: boolean;
  fetchImpl?: typeof fetch;
}) {
  const { client } = options.brandings;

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

  /**
   * Copies a cover image into the user's own files, as the editor uploads
   * one, so anyone who opens what it's on can see it.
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
   * playlist or plan then isn't saved, the upload is taken back. `read` gets
   * it as it's saved now, throwing CollectionNotFoundError if it isn't there.
   */
  const savingCover = async <T extends { heroImageUrl?: string | null }>(
    cover: string,
    read: () => Promise<T>,
    save: (url: string) => Promise<T>
  ): Promise<T> => {
    const uploaded = await uploadCover(cover);
    try {
      return await save(uploaded.url);
    } catch (error) {
      // A save can go through although its answer was lost, and then what was
      // saved needs the cover.
      const isUnused = await read().then(
        (saved) => saved.heroImageUrl !== uploaded.url,
        (readError) => readError instanceof CollectionNotFoundError
      );
      if (isUnused) await options.images.discardCover(uploaded);
      throw error;
    }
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

  return { toItem, updatedItem, savingCover };
}

/** Where something added or moved goes; the end when neither is given. */
export type Placement = { before?: number; after?: number };

interface Slot<T> {
  value: T;
}

/**
 * A numbered list being changed in one call. Every number means what had it
 * before any change, so one change never shifts the numbers another uses.
 * `label` names the change in errors.
 */
export class NumberedChanges<T> {
  private readonly slots: Slot<T>[];
  private readonly byNumber: Map<number, Slot<T>>;
  /** What this call has put somewhere: added or moved. */
  private readonly placed = new Set<Slot<T>>();
  /** Numbers no longer in the list, and what became of them. */
  private readonly gone = new Map<number, string>();

  constructor(
    values: readonly T[],
    /** What the list holds, e.g. "step". */
    private readonly noun: string,
    /** What it held before the changes, e.g. "the playlist had 3 steps". */
    private readonly had: string,
    /** The tool that lists the numbers. */
    private readonly listedBy: string
  ) {
    this.slots = values.map((value) => ({ value }));
    this.byNumber = new Map(this.slots.map((slot, i) => [i + 1, slot]));
  }

  values(): T[] {
    return this.slots.map((slot) => slot.value);
  }

  find(number: number, label: string): Slot<T> {
    const slot = this.byNumber.get(number);
    if (!slot) {
      const noun = this.noun;
      throw new BrandingEditError(
        `${label}: ${this.had}, so it has no ${noun} ${number}. ${noun[0]!.toUpperCase()}${noun.slice(1)} numbers are the ones ${this.listedBy} listed, before any of these changes.`
      );
    }
    const gone = this.gone.get(number);
    if (gone) {
      throw new BrandingEditError(
        `${label}: ${this.noun} ${number} is ${gone} by an earlier change.`
      );
    }
    return slot;
  }

  /**
   * Adds go just before `before`, or just after `after` and anything
   * already added or moved right after it, so several changes placed after
   * the same thing keep their order.
   */
  add(values: readonly T[], where: Placement, label: string): void {
    this.place(
      values.map((value) => ({ value })),
      where,
      label
    );
  }

  move(number: number, where: Placement, label: string): void {
    if (where.before === undefined && where.after === undefined) {
      throw new BrandingEditError(
        `${label}: say where ${this.noun} ${number} goes, with before or after.`
      );
    }
    if (where.before === number || where.after === number) {
      throw new BrandingEditError(
        `${label}: a ${this.noun} can’t be moved next to itself.`
      );
    }
    const slot = this.find(number, label);
    this.slots.splice(this.slots.indexOf(slot), 1);
    this.place([slot], where, label);
  }

  delete(number: number, label: string): void {
    this.take(number, label, "deleted");
  }

  /** Removes and returns one; `became` says what happened to it, for errors. */
  take(number: number, label: string, became: string): T {
    const slot = this.find(number, label);
    this.slots.splice(this.slots.indexOf(slot), 1);
    this.gone.set(number, became);
    return slot.value;
  }

  private place(slots: Slot<T>[], where: Placement, label: string): void {
    this.slots.splice(this.indexFor(where, label), 0, ...slots);
    for (const slot of slots) this.placed.add(slot);
  }

  private indexFor(where: Placement, label: string): number {
    if (where.before !== undefined && where.after !== undefined) {
      throw new BrandingEditError(`${label}: give before or after, not both.`);
    }
    if (where.before !== undefined) {
      return this.slots.indexOf(this.find(where.before, label));
    }
    if (where.after !== undefined) {
      let at = this.slots.indexOf(this.find(where.after, label)) + 1;
      while (at < this.slots.length && this.placed.has(this.slots[at]!)) at++;
      return at;
    }
    return this.slots.length;
  }
}
