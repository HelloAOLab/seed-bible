// What a note (annotation) is and the markers it's filed under. Kept apart
// from AnnotationsManager, which needs a browser, so the Seed Bible MCP worker
// can read and write notes in the same format.
import * as z from "zod/v4";

export const commentAnnotationSchema = z.object({
  type: z.literal("comment"),
  html: z.string(),
  replyTo: z.string().nullable().optional(),
  /**
   * Who wrote the note `replyTo` points at. Kept on the reply so it can say
   * whom it answers without loading that note, which sits in someone else's
   * record.
   */
  replyToUserId: z.string().nullable().optional(),
  /**
   * The reply this one answers, when it answers a reply rather than the note
   * that started the thread. `replyTo` still points at that note, so replies
   * stay one level deep; this only says which reply in the thread prompted it.
   */
  replyToReply: z.string().nullable().optional(),
  /** Who wrote the reply `replyToReply` points at. */
  replyToReplyUserId: z.string().nullable().optional(),
  createdAtMs: z.number().nullable().optional(),
  updatedAtMs: z.number().nullable().optional(),
  userProfilePicture: z.string().nullable().optional(),
  userName: z.string().nullable().optional(),
  userId: z.string().nullable().optional(),
  tags: z.array(z.string()).nullable().optional(),
});

const annotationDataSchema = z.discriminatedUnion("type", [
  commentAnnotationSchema,
]);

export type AnnotationData = z.infer<typeof annotationDataSchema>;
export type CommentAnnotationData = z.infer<typeof commentAnnotationSchema>;
export type Annotation = z.infer<typeof annotationSchema>;

export const annotationSchema = z.object({
  id: z.string().min(1),
  bookId: z.string().min(1),
  chapterNumber: z.number().int().positive(),
  /**
   * The translation the note's author was reading when they wrote it, for a
   * reply too. Absent on notes written before it was recorded.
   */
  translationId: z.string().min(1).nullable().optional(),
  verseNumber: z.number().int().positive().nullable().optional(),
  endVerseNumber: z.number().int().positive().nullable().optional(),
  verseNumbers: z.array(z.number().int().positive()).nullable().optional(),
  order: z.number().nullable().optional(),
  data: annotationDataSchema,
});

export function getAnnotationMarker(
  bookId: string,
  chapterNumber: number,
  group: string = "annotations"
): string {
  return `publicRead:${group}/${bookId}/${chapterNumber}`;
}

export function getAnnotationTranslationMarker(
  translationId: string,
  bookId: string,
  chapterNumber: number,
  group: string = "annotations"
): string {
  return `publicRead:${group}/${translationId}/${bookId}/${chapterNumber}`;
}

/**
 * Every marker a note is filed under: its chapter's, which the reader lists
 * so notes show in every translation, plus its translation's when it has one,
 * so the notes written in one translation can be listed on their own.
 */
export function getAnnotationMarkers(
  annotation: Pick<Annotation, "bookId" | "chapterNumber" | "translationId">,
  group: string = "annotations"
): string[] {
  const { bookId, chapterNumber, translationId } = annotation;
  const markers = [getAnnotationMarker(bookId, chapterNumber, group)];
  if (translationId) {
    markers.push(
      getAnnotationTranslationMarker(
        translationId,
        bookId,
        chapterNumber,
        group
      )
    );
  }
  return markers;
}

/**
 * Filed on every note a Custom Branding keeps in its content library record,
 * besides the public chapter markers readers list. Private, so only the
 * branding's team can list them all at once; readers only ever list a chapter.
 */
export const BRANDING_ANNOTATION_MARKER = "seedBibleContentAnnotation";
