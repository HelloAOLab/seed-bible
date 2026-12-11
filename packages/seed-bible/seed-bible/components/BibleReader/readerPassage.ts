import { fromFreeUseBible } from "@bible-atlas/bible-core/adapters/free-use-bible";
import {
  inlineText,
  SourceError,
  type Inline,
  type Passage,
} from "@bible-atlas/bible-core/passage";
import type {
  ChapterVerse,
  InlineLineBreak,
  TranslationBookChapter,
} from "../../managers/FreeUseBibleAPI";

export interface ReaderVerseLine {
  indentLevel: number;
  parts: ChapterVerse["content"];
}

export type ReaderVerseSegment =
  | { type: "inline"; parts: ChapterVerse["content"] }
  | { type: "poetry"; lines: ReaderVerseLine[] };

type ReaderPassage = {
  passage: Passage;
  segments: ReadonlyMap<number, ReaderVerseSegment[]>;
};

export type ReaderPassageResult =
  | { kind: "passage"; value: ReaderPassage }
  | { kind: "fallback" | "error"; reason: string };

const chapters = new WeakMap<TranslationBookChapter, ReaderPassageResult>();

function canRenderLegacyChapter(chapter: TranslationBookChapter): boolean {
  if (
    ![chapter.translation, chapter.book].every(
      (item) => typeof item?.id === "string" && item.id.length > 0
    ) ||
    !Number.isSafeInteger(chapter.chapter?.number)
  )
    return false;
  const footnotes = chapter.chapter.footnotes;
  const isPart = (part: unknown): boolean => {
    if (typeof part === "string") return true;
    if (!part || typeof part !== "object") return false;
    const contentFields = ["text", "heading", "lineBreak", "noteId"];
    if (contentFields.filter((field) => field in part).length !== 1)
      return false;
    if ("text" in part) return typeof part.text === "string";
    if ("heading" in part) return typeof part.heading === "string";
    if ("lineBreak" in part) return part.lineBreak === true;
    return (
      "noteId" in part && footnotes.some((note) => note.noteId === part.noteId)
    );
  };
  return (
    Array.isArray(footnotes) &&
    Array.from(footnotes).every(
      (note) =>
        note &&
        Number.isSafeInteger(note.noteId) &&
        note.noteId >= 0 &&
        typeof note.text === "string" &&
        (note.caller === null || typeof note.caller === "string")
    ) &&
    Array.isArray(chapter.chapter?.content) &&
    Array.from(chapter.chapter.content).every((entry) => {
      if (!entry || typeof entry !== "object") return false;
      if (entry.type === "line_break") return true;
      if (!Array.isArray(entry.content)) return false;
      const parts = Array.from<unknown>(entry.content);
      if (entry.type === "heading")
        return parts.every((part) => typeof part === "string");
      if (entry.type === "verse")
        return Number.isSafeInteger(entry.number) && parts.every(isPart);
      return entry.type === "hebrew_subtitle" && parts.every(isPart);
    })
  );
}

export function isLineBreakPart(
  part: ChapterVerse["content"][0] | undefined
): part is InlineLineBreak {
  return (
    !!part &&
    typeof part === "object" &&
    "lineBreak" in part &&
    part.lineBreak === true
  );
}

export function isFootnotePart(part: ChapterVerse["content"][0] | undefined) {
  return (
    !!part &&
    typeof part === "object" &&
    "noteId" in part &&
    typeof part.noteId === "number"
  );
}

export function getPoemIndentLevel(part?: ChapterVerse["content"][0]) {
  if (
    part &&
    typeof part === "object" &&
    "text" in part &&
    typeof part.poem === "number" &&
    part.poem > 0
  ) {
    return part.poem;
  }

  return null;
}

/** Preserve the reader's note-before-break convention without altering API data. */
export function readerVerseParts(content: ChapterVerse["content"]) {
  const parts = [...content];
  for (let i = 0; i < parts.length - 1; i++) {
    const part = parts[i];
    if (isLineBreakPart(part) && isFootnotePart(parts[i + 1])) {
      [parts[i], parts[i + 1]] = [parts[i + 1]!, part];
      i++;
    }
  }
  return parts;
}

/**
 * Passage text uses the same UTF-16 offsets as persisted decorations. Keep the
 * source string/formatted distinction: the host adds a DOM space to formatted
 * fragments, but that space has never belonged to stored character ranges.
 */
function hostPart(
  node: Inline,
  source: ChapterVerse["content"][number]
): ChapterVerse["content"][number] {
  if (node.kind === "note" || node.kind === "break") return source;
  const text = inlineText([node]);
  if (typeof source === "string") return text;
  const wordsOfJesus =
    node.kind === "wj" ||
    (node.kind === "char" &&
      node.children.some((child) => child.kind === "wj"));
  return { text, ...(wordsOfJesus ? { wordsOfJesus: true } : {}) };
}

/** Cache by loaded response, shared by live, parallel, playlist and swipe views. */
export function readerPassage(
  chapter: TranslationBookChapter
): ReaderPassageResult {
  const cached = chapters.get(chapter);
  if (cached) return cached;
  let result: ReaderPassageResult;
  try {
    if (!canRenderLegacyChapter(chapter))
      throw new SourceError(
        "Chapter content cannot be rendered safely",
        "$.chapter.content"
      );
    const verses = new Map<number, ChapterVerse["content"]>();
    const content = chapter.chapter.content.map((entry) => {
      if (entry.type !== "verse") return entry;
      const parts = readerVerseParts(entry.content);
      // These source layouts have a different block boundary in core. Keep the
      // established renderer rather than silently moving headings or text.
      let poetryIndent: number | undefined;
      let poetryBoundary = true;
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        if (typeof part !== "object" || part === null) {
          poetryIndent = undefined;
          continue;
        }
        if ("heading" in part || "paragraph" in part)
          throw new SourceError("Host inline structure", "$.chapter.content");
        if ("poem" in part && poetryIndent === part.poem && !poetryBoundary) {
          throw new SourceError("Joined poetry fragments", "$.chapter.content");
        }
        if ("poem" in part) {
          poetryIndent = part.poem;
          poetryBoundary = false;
        } else if ("lineBreak" in part) poetryBoundary = true;
        else if ("text" in part) poetryIndent = undefined;
      }
      verses.set(entry.number, parts);
      return { ...entry, content: parts };
    });
    const passage = fromFreeUseBible(
      { ...chapter, chapter: { ...chapter.chapter, content } },
      undefined,
      { noteSpacing: "literal", separatorProjection: "none" }
    );
    const segments = new Map<number, ReaderVerseSegment[]>();
    const positions = new Map<number, number>();
    for (const block of passage.blocks) {
      if (block.kind !== "para" && block.kind !== "poetry") continue;
      for (const segment of block.verses) {
        const source = verses.get(segment.verse)!;
        if (
          block.kind === "poetry" &&
          segment.start &&
          getPoemIndentLevel(source[0]) === null
        )
          throw new SourceError(
            "Inherited poetry boundary",
            "$.chapter.content"
          );
        let position = positions.get(segment.verse) ?? 0;
        const parts = segment.content.map((node) =>
          hostPart(node, source[position++]!)
        );
        positions.set(segment.verse, position);
        const rendered = segments.get(segment.verse) ?? [];
        if (block.kind === "para") {
          rendered.push({ type: "inline", parts });
        } else {
          const lines: ReaderVerseLine[] = [];
          let line: ReaderVerseLine = { indentLevel: block.indent, parts: [] };
          for (const part of parts) {
            if (isLineBreakPart(part)) {
              if (line.parts.length) lines.push(line);
              line = { indentLevel: block.indent, parts: [] };
            } else line.parts.push(part);
          }
          if (line.parts.length) lines.push(line);
          rendered.push({ type: "poetry", lines });
        }
        segments.set(segment.verse, rendered);
      }
    }
    result = { kind: "passage", value: { passage, segments } };
  } catch (error) {
    if (!(error instanceof SourceError)) throw error;
    result = {
      kind: canRenderLegacyChapter(chapter) ? "fallback" : "error",
      reason: `${error.path}: ${error.message}`,
    };
  }
  chapters.set(chapter, result);
  return result;
}
