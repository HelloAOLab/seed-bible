// MCP tools for a Custom Branding's notes: notes on Bible passages written as
// the branding, which everyone who uses it sees in Discover beside those
// passages. They're kept in the branding's content library record, in the
// same format and under the same markers the Seed Bible app uses.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod/v4";
import { SeedBibleError, fail } from "./branding-service";
import type { ContentService, OpenLibrary } from "./content-service";
import {
  annotationSchema,
  BRANDING_ANNOTATION_MARKER,
  getAnnotationMarker,
  getAnnotationMarkers,
  type Annotation,
} from "../../../packages/seed-bible/seed-bible/managers/annotationSchema";
import {
  formatContentReference,
  parsePassages,
} from "../../../packages/seed-bible/seed-bible/managers/customContent/passages";
import { BOOK_CHAPTER_VERSE_COUNTS } from "../../../packages/seed-bible/seed-bible/managers/bookChapterVerseCounts";

/** Longest note text accepted, in characters. */
export const MAX_NOTE_TEXT_LENGTH = 10_000;

/** Most chapters `listBrandingNotes` reads for one passage. */
const MAX_LISTED_CHAPTERS = 20;

/** Thrown for a request that can't be done as asked. */
class NoteInputError extends Error {}

function json(value: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(value) }],
  };
}

async function run(body: () => Promise<unknown>) {
  try {
    return json(await body());
  } catch (err) {
    if (err instanceof SeedBibleError || err instanceof NoteInputError) {
      return {
        content: [{ type: "text" as const, text: err.message }],
        isError: true,
      };
    }
    console.error("Note tool failed:", err);
    return {
      content: [
        {
          type: "text" as const,
          text: `Something went wrong: ${err instanceof Error ? err.message : String(err)}`,
        },
      ],
      isError: true,
    };
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Plain text as the HTML the app's note editor writes: a paragraph for each
 * block separated by a blank line, with single line breaks kept.
 */
export function noteTextToHtml(text: string): string {
  return text
    .trim()
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => `<p>${escapeHtml(block).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

/** A note's HTML as plain text, for reading it back. */
export function noteHtmlToText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|h[1-6]|li|blockquote)>/gi, "\n\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Where in a chapter a note is: whole chapter, or a run of verses. */
interface NotePassage {
  bookId: string;
  chapterNumber: number;
  verseNumber: number | null;
  endVerseNumber: number | null;
  verseNumbers: number[] | null;
}

/** One passage, within one chapter, as a note's targeting. */
function parseNotePassage(passage: string): NotePassage {
  const { references, unrecognized } = parsePassages(passage);
  if (unrecognized.length > 0 || references.length !== 1) {
    throw new NoteInputError(
      `"${passage}" isn't one Bible passage Seed Bible recognizes. Give one, like "John 3:16-21" or "Romans 8".`
    );
  }
  const reference = references[0]!;
  if (
    reference.endChapter !== undefined &&
    reference.endChapter !== reference.chapter
  ) {
    throw new NoteInputError(
      `A note is on one chapter, or verses within it, but "${passage}" spans more than one. Add a note to each chapter instead.`
    );
  }
  if (reference.verse === undefined) {
    return {
      bookId: reference.book,
      chapterNumber: reference.chapter,
      verseNumber: null,
      endVerseNumber: null,
      verseNumbers: null,
    };
  }
  const end = reference.endVerse ?? reference.verse;
  const verseNumbers: number[] = [];
  for (let verse = reference.verse; verse <= end; verse++) {
    verseNumbers.push(verse);
  }
  return {
    bookId: reference.book,
    chapterNumber: reference.chapter,
    verseNumber: reference.verse,
    endVerseNumber: end !== reference.verse ? end : null,
    verseNumbers,
  };
}

function notePassageLabel(note: Annotation): string {
  const verses = note.verseNumbers?.length
    ? note.verseNumbers
    : note.verseNumber != null
      ? [note.verseNumber, note.endVerseNumber ?? note.verseNumber]
      : [];
  const first = verses.length > 0 ? Math.min(...verses) : undefined;
  const last = verses.length > 0 ? Math.max(...verses) : undefined;
  return formatContentReference({
    book: note.bookId,
    chapter: note.chapterNumber,
    ...(first !== undefined ? { verse: first } : {}),
    ...(last !== undefined && last !== first ? { endVerse: last } : {}),
  });
}

function describeNote(note: Annotation) {
  return {
    id: note.id,
    passage: notePassageLabel(note),
    text: noteHtmlToText(note.data.html),
    ...(note.translationId ? { translation: note.translationId } : {}),
    ...(note.data.updatedAtMs
      ? { updatedAt: new Date(note.data.updatedAtMs).toISOString() }
      : {}),
  };
}

const BOOK_ORDER = Object.keys(BOOK_CHAPTER_VERSE_COUNTS);

function bookIndex(bookId: string): number {
  const index = BOOK_ORDER.indexOf(bookId);
  return index === -1 ? BOOK_ORDER.length : index;
}

/** Bible order, then oldest first. */
function compareNotes(a: Annotation, b: Annotation): number {
  return (
    bookIndex(a.bookId) - bookIndex(b.bookId) ||
    a.chapterNumber - b.chapterNumber ||
    (a.verseNumber ?? 0) - (b.verseNumber ?? 0) ||
    (a.data.createdAtMs ?? 0) - (b.data.createdAtMs ?? 0)
  );
}

function notesOf(items: readonly { data: unknown }[]): Annotation[] {
  const notes: Annotation[] = [];
  for (const item of items) {
    const parsed = annotationSchema.safeParse(item.data);
    if (parsed.success) {
      notes.push(parsed.data);
    }
  }
  return notes;
}

const brandingParam = z
  .string()
  .min(1)
  .describe(
    'The Custom Branding’s id (from listCustomBrandings), e.g. "customization_…". Its exact name also works.'
  );

const textParam = z
  .string()
  .min(1)
  .max(MAX_NOTE_TEXT_LENGTH)
  .describe("The note, as plain text. Separate paragraphs with a blank line.");

const notePassageParam = z
  .string()
  .min(1)
  .describe(
    'The passage the note is on, within one chapter: verses like "John 3:16-21", or a whole chapter like "Romans 8".'
  );

export interface NoteToolsOptions {
  service: ContentService;
}

export function registerNoteTools(
  server: McpServer,
  options: NoteToolsOptions
) {
  const { service } = options;
  const client = service.brandings.client;

  const readNote = async (
    library: OpenLibrary,
    noteId: string
  ): Promise<Annotation> => {
    const result = await client.getData(library.recordName, noteId);
    const parsed = result.success
      ? annotationSchema.safeParse(result.data)
      : null;
    if (!parsed?.success) {
      if (!result.success && result.errorCode !== "data_not_found") {
        fail(result, "read the note");
      }
      throw new NoteInputError(
        `This Custom Branding has no note "${noteId}". listBrandingNotes() shows its notes.`
      );
    }
    return parsed.data;
  };

  const writeNote = async (library: OpenLibrary, note: Annotation) => {
    const result = await client.recordData(library.recordName, note.id, note, [
      ...getAnnotationMarkers(note),
      BRANDING_ANNOTATION_MARKER,
    ]);
    if (!result.success) fail(result, "save the note");
  };

  server.registerTool(
    "listBrandingNotes",
    {
      description:
        "List a Custom Branding’s notes: notes on Bible passages written as the branding, which everyone using it sees in Seed Bible’s Discover panel beside those passages. " +
        "Give a passage to list only the notes on its chapters.",
      inputSchema: {
        branding: brandingParam,
        passage: z
          .string()
          .optional()
          .describe(
            'Only notes on this passage’s chapters, e.g. "John 3" or "Genesis 1-3".'
          ),
      },
      annotations: { readOnlyHint: true },
    },
    ({ branding, passage }) =>
      run(async () => {
        const library = await service.open(branding);
        let notes: Annotation[];
        if (passage) {
          const { references, unrecognized } = parsePassages(passage);
          if (unrecognized.length > 0 || references.length === 0) {
            throw new NoteInputError(
              `"${passage}" isn't a Bible passage Seed Bible recognizes.`
            );
          }
          // "John 3:16; John 3:18" names John 3 twice; it's read once.
          const chapters = [
            ...new Map(
              references.flatMap((reference) => {
                const last = reference.endChapter ?? reference.chapter;
                return Array.from(
                  { length: last - reference.chapter + 1 },
                  (_, i) => {
                    const chapter = reference.chapter + i;
                    return [
                      `${reference.book} ${chapter}`,
                      { book: reference.book, chapter },
                    ] as const;
                  }
                );
              })
            ).values(),
          ];
          if (chapters.length > MAX_LISTED_CHAPTERS) {
            throw new NoteInputError(
              `That's ${chapters.length} chapters. Give at most ${MAX_LISTED_CHAPTERS} at once, or no passage to list every note.`
            );
          }
          const pages = await Promise.all(
            chapters.map(async ({ book, chapter }) => {
              const result = await client.listAllDataByMarker(
                library.recordName,
                getAnnotationMarker(book, chapter)
              );
              if (!result.success) fail(result, "list the notes");
              return notesOf(result.items);
            })
          );
          notes = pages.flat();
        } else {
          const result = await client.listAllDataByMarker(
            library.recordName,
            BRANDING_ANNOTATION_MARKER
          );
          if (!result.success) fail(result, "list the notes");
          notes = notesOf(result.items);
        }
        return {
          branding: {
            id: library.located.customization.id,
            name: library.located.customization.name,
          },
          total: notes.length,
          notes: notes.sort(compareNotes).map(describeNote),
        };
      })
  );

  server.registerTool(
    "addBrandingNote",
    {
      description:
        "Add a note on a Bible passage, written as a Custom Branding. Everyone using the branding sees it in Seed Bible’s Discover panel beside that passage, right away; readers can’t reply to it. " +
        "The branding needs a content library (createContentLibrary()), where its notes are kept.",
      inputSchema: {
        branding: brandingParam,
        passage: notePassageParam,
        text: textParam,
        translation: z
          .string()
          .optional()
          .describe(
            'The translation the note was written about, from listTranslations(), e.g. "BSB". The note shows in every translation either way.'
          ),
      },
    },
    ({ branding, passage, text, translation }) =>
      run(async () => {
        const library = await service.open(branding);
        const html = noteTextToHtml(text);
        if (!html) throw new NoteInputError("The note has no text.");
        const now = service.now();
        const note = annotationSchema.parse({
          id: service.newId("annotation"),
          ...parseNotePassage(passage),
          translationId: translation?.trim() || null,
          data: {
            type: "comment",
            html,
            userId: service.brandings.userId,
            createdAtMs: now,
            updatedAtMs: now,
          },
        });
        await writeNote(library, note);
        return { added: describeNote(note) };
      })
  );

  server.registerTool(
    "updateBrandingNote",
    {
      description:
        "Change a Custom Branding’s note: its text, the passage it’s on, or both.",
      inputSchema: {
        branding: brandingParam,
        noteId: z
          .string()
          .min(1)
          .describe("The note’s id, from listBrandingNotes()."),
        text: textParam.optional(),
        passage: notePassageParam.optional(),
      },
    },
    ({ branding, noteId, text, passage }) =>
      run(async () => {
        if (text === undefined && passage === undefined) {
          throw new NoteInputError("Give the note's new text or passage.");
        }
        const library = await service.open(branding);
        const before = await readNote(library, noteId);
        const html = text !== undefined ? noteTextToHtml(text) : undefined;
        if (html === "") throw new NoteInputError("The note has no text.");
        const after = annotationSchema.parse({
          ...before,
          ...(passage !== undefined ? parseNotePassage(passage) : {}),
          data: {
            ...before.data,
            ...(html !== undefined ? { html } : {}),
            updatedAtMs: service.now(),
          },
        });
        await writeNote(library, after);
        return { updated: describeNote(after) };
      })
  );

  server.registerTool(
    "deleteBrandingNotes",
    {
      description:
        "Delete Custom Branding notes for good; they disappear from Seed Bible right away. Confirm with the user first.",
      inputSchema: {
        branding: brandingParam,
        noteIds: z
          .array(z.string().min(1))
          .min(1)
          .max(200)
          .describe("Note ids, from listBrandingNotes()."),
      },
      annotations: { destructiveHint: true },
    },
    ({ branding, noteIds }) =>
      run(async () => {
        const library = await service.open(branding);
        const deleted: string[] = [];
        const notFound: string[] = [];
        for (const noteId of noteIds) {
          const existing = await client.getData(library.recordName, noteId);
          if (
            !existing.success ||
            !annotationSchema.safeParse(existing.data).success
          ) {
            if (!existing.success && existing.errorCode !== "data_not_found") {
              fail(existing, "read the note");
            }
            // Only notes are erased: an id that names something else in the
            // library (an item, a playlist) is left alone.
            notFound.push(noteId);
            continue;
          }
          const result = await client.eraseData(library.recordName, noteId);
          if (!result.success) fail(result, "delete the note");
          deleted.push(noteId);
        }
        return {
          deleted,
          ...(notFound.length > 0 ? { notFound } : {}),
        };
      })
  );
}
