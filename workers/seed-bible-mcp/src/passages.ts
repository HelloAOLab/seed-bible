// Reads Bible references with the app's own parser, so the MCP server and
// Seed Bible agree on what "Jude 3", "Ps 23" or "Romans 8:38-9:2" means.
import * as z from "zod/v4";
import { parseVerseReferenceCandidates } from "../../../packages/seed-bible/seed-bible/managers/parseVerseReference";
import { splitTypedVerseReference } from "../../../packages/seed-bible/seed-bible/managers/verseReferenceSyntax";
import { isVerseReferenceInBounds } from "../../../packages/seed-bible/seed-bible/managers/verseReferenceBounds";
import {
  findClosestBookId,
  scanVerseReferencesInText,
} from "../../../packages/seed-bible/seed-bible/managers/BibleDataManager";
import {
  getBookChapterCount,
  getChapterVerseCount,
} from "../../../packages/seed-bible/seed-bible/managers/bookChapterVerseCounts";
import type { TranslationBook } from "../../../packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";

/** A run of verses in one chapter, inclusive. */
export type VerseRange = [start: number, end: number];

/**
 * A passage. Either it stays in one chapter (`verses` lists the ranges, empty
 * for the whole chapter), or it runs from `chapter` (at `verse`, or its start)
 * to `endChapter` (at `endVerse`, or its end).
 */
export type Passage =
  | { book: string; chapter: number; verses: VerseRange[] }
  | {
      book: string;
      chapter: number;
      verse?: number;
      endChapter: number;
      endVerse?: number;
    };

export function spansChapters(
  passage: Passage
): passage is Extract<Passage, { endChapter: number }> {
  return "endChapter" in passage;
}

function formatRange([start, end]: VerseRange): string {
  return start === end ? `${start}` : `${start}-${end}`;
}

/** Verse ranges as Seed Bible's `verse` parameter writes them: "16", "3-8,20". */
export function formatVerses(verses: VerseRange[]): string {
  return verses.map(formatRange).join(",");
}

/**
 * The passage's chapter and verses as people write them: "3", "3:16",
 * "15:3-8,20", "1-3" or "8:38-9:2".
 */
export function formatLocation(passage: Passage): string {
  if (spansChapters(passage)) {
    const start = passage.verse
      ? `${passage.chapter}:${passage.verse}`
      : `${passage.chapter}`;
    const end = passage.endVerse
      ? `${passage.endChapter}:${passage.endVerse}`
      : `${passage.endChapter}`;
    return `${start}-${end}`;
  }
  return passage.verses.length > 0
    ? `${passage.chapter}:${formatVerses(passage.verses)}`
    : `${passage.chapter}`;
}

const RANGE_LIST_RE = /^\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*$/;

function parseRangeList(text: string): VerseRange[] | null {
  if (!RANGE_LIST_RE.test(text)) return null;
  const ranges: VerseRange[] = [];
  for (const part of text.split(",")) {
    const [a = "", b = a] = part.split("-");
    const start = parseInt(a, 10);
    const end = parseInt(b, 10);
    if (start < 1 || end < start) return null;
    ranges.push([start, end]);
  }
  return ranges;
}

/**
 * Reads a location in a result id: "3", "3:16-18,20", "1-3", or
 * "8:38-9:2". A passage that crosses chapters with a verse at either end is
 * always written with both verses (see `makeResultId`), because "8:38-9"
 * would read the same as verses 38 to 9 of chapter 8.
 */
export function parseLocation(book: string, location: string): Passage | null {
  const across = /^(\d+):(\d+)-(\d+):(\d+)$/.exec(location);
  if (across) {
    return {
      book,
      chapter: parseInt(across[1]!, 10),
      verse: parseInt(across[2]!, 10),
      endChapter: parseInt(across[3]!, 10),
      endVerse: parseInt(across[4]!, 10),
    };
  }
  const chapters = /^(\d+)-(\d+)$/.exec(location);
  if (chapters) {
    return {
      book,
      chapter: parseInt(chapters[1]!, 10),
      endChapter: parseInt(chapters[2]!, 10),
    };
  }
  const single = /^(\d+)(?::(.+))?$/.exec(location);
  if (single) {
    const verses = single[2] ? parseRangeList(single[2]) : [];
    return verses ? { book, chapter: parseInt(single[1]!, 10), verses } : null;
  }
  return null;
}

const optionalString = z.string().optional().catch(undefined);

const booksSchema = z.object({
  books: z.array(z.unknown()).catch([]),
});

// Each book is checked on its own, so one malformed entry drops that book
// rather than the whole translation.
const bookSchema = z.object({
  id: z.string(),
  name: optionalString,
  commonName: optionalString,
  title: optionalString,
  order: z.number().catch(0),
  numberOfChapters: z.number().optional().catch(undefined),
  firstChapterNumber: z.number().catch(1),
});

// Module-level cache. On Workers this lives for the lifetime of the isolate.
const booksCache = new Map<string, TranslationBook[]>();

/** A translation's books, from the Free Use Bible API's books.json. */
export async function getTranslationBooks(
  apiBase: string,
  translation: string
): Promise<TranslationBook[]> {
  const cacheKey = `${apiBase}|${translation}`;
  const cached = booksCache.get(cacheKey);
  if (cached) return cached;

  const res = await fetch(`${apiBase}/${translation}/books.json`);
  if (!res.ok) throw new Error(`books.json request failed: ${res.status}`);
  // The parser reads only the names, ids and chapter numbers. A book whose
  // chapter count is unknown is left out, since bounds checks would trust it.
  const books = booksSchema.parse(await res.json()).books.flatMap((entry) => {
    const parsed = bookSchema.safeParse(entry);
    if (!parsed.success) return [];
    const b = parsed.data;
    const numberOfChapters = b.numberOfChapters ?? getBookChapterCount(b.id);
    if (!numberOfChapters) return [];
    return [
      {
        id: b.id,
        name: b.name ?? b.commonName ?? b.id,
        commonName: b.commonName ?? b.name ?? b.id,
        title: b.title ?? null,
        order: b.order,
        numberOfChapters,
        firstChapterNumber: b.firstChapterNumber,
        firstChapterApiLink: "",
        lastChapterNumber: b.firstChapterNumber + numberOfChapters - 1,
        lastChapterApiLink: "",
        totalNumberOfVerses: 0,
      },
    ];
  });

  // An empty list is a bad response, not a translation without books; it
  // isn't kept, so the next call asks again.
  if (books.length > 0) booksCache.set(cacheKey, books);
  return books;
}

export interface ReadPassage {
  passage: Passage;
  /** What was left out of the passage and why, for the reader. */
  notes?: string[];
}

function notLeftOut(text: string): string {
  return `"${text}" was not understood and was left out.`;
}

export type ReadPassageResult =
  | ({ ok: true } & ReadPassage)
  | { ok: false; error: string };

type Candidate = ReturnType<typeof parseVerseReferenceCandidates>[number];

function bookName(bookId: string, books: TranslationBook[]): string {
  return books.find((b) => b.id === bookId)?.commonName ?? bookId;
}

function toPassage(ref: Candidate, extra: VerseRange[]): Passage {
  if (ref.endChapter !== undefined && ref.endChapter !== ref.chapter) {
    return {
      book: ref.bookId,
      chapter: ref.chapter,
      ...(ref.verse !== undefined ? { verse: ref.verse } : {}),
      endChapter: ref.endChapter,
      ...(ref.endVerse !== undefined ? { endVerse: ref.endVerse } : {}),
    };
  }
  const verses: VerseRange[] =
    ref.verse !== undefined ? [[ref.verse, ref.endVerse ?? ref.verse]] : [];
  return {
    book: ref.bookId,
    chapter: ref.chapter,
    verses: [...verses, ...extra],
  };
}

/**
 * Reads one passage ("John 3:16", "Ps 23", "1 Cor 15:3-8, 20", "Jude").
 *
 * `bookLists` are tried in order until one names the book: the Free Use Bible
 * API's English book list first, then the open translation's, for localized
 * names such as "Juan".
 */
export function readPassage(
  text: string,
  bookLists: TranslationBook[][]
): ReadPassageResult {
  const typed = text.trim().replace(/[–—]/g, "-");

  // A verse list ("15:3-8, 20") continues after the first comma. The app's
  // parser reads one range, so the rest is read here.
  const comma = typed.indexOf(",");
  const head = comma >= 0 ? typed.slice(0, comma).trim() : typed;
  const tail = comma >= 0 ? typed.slice(comma + 1).replace(/\s+/g, "") : "";

  let candidates: Candidate[] = [];
  let books: TranslationBook[] = bookLists[0] ?? [];
  let wholeBook = false;
  for (const list of bookLists) {
    candidates = parseVerseReferenceCandidates(head, list);
    if (candidates.length > 0) {
      books = list;
      break;
    }
  }
  if (candidates.length === 0 && !/\d\s*$/.test(head)) {
    // A book on its own ("Jude", "Genesis").
    for (const list of bookLists) {
      candidates = parseVerseReferenceCandidates(`${head} 1`, list);
      if (candidates.length > 0) {
        books = list;
        wholeBook = true;
        break;
      }
    }
  }

  if (candidates.length > 1) {
    const names = candidates.map(
      (c) => `${bookName(c.bookId, books)} (${c.bookId})`
    );
    return {
      ok: false,
      error: `"${head}" could mean ${names.join(" or ")}. Write more of the book's name.`,
    };
  }

  let ref = candidates[0];
  // "Romans 8:38-9" ends before it starts, so the end is a chapter: 8:38
  // through the end of chapter 9.
  if (
    ref?.verse !== undefined &&
    ref.endVerse !== undefined &&
    ref.endChapter === undefined &&
    ref.endVerse < ref.verse &&
    ref.endVerse > ref.chapter
  ) {
    ref = { ...ref, endChapter: ref.endVerse, endVerse: undefined };
  }
  if (!ref) {
    const bookQuery = splitTypedVerseReference(head)?.bookQuery ?? head;
    const closest = findClosestBookId(bookQuery);
    return {
      ok: false,
      error: closest
        ? `Could not find a book named "${bookQuery}". Did you mean ${bookName(closest, books)} (${closest})?`
        : `Could not interpret "${text.trim()}" as a Bible reference.`,
    };
  }

  if (wholeBook) {
    const book = books.find((b) => b.id === ref.bookId);
    const first = book?.firstChapterNumber ?? 1;
    const last = first + (book?.numberOfChapters ?? 1) - 1;
    return {
      ok: true,
      passage:
        last > first
          ? { book: ref.bookId, chapter: first, endChapter: last }
          : { book: ref.bookId, chapter: first, verses: [] },
      ...(tail ? { notes: [notLeftOut(typed.slice(comma))] } : {}),
    };
  }

  if (
    !isVerseReferenceInBounds(
      ref.bookId,
      ref.chapter,
      ref.verse,
      ref.endChapter,
      ref.endVerse,
      books
    )
  ) {
    const book = books.find((b) => b.id === ref.bookId);
    const chapters = book?.numberOfChapters;
    return {
      ok: false,
      error:
        chapters !== undefined &&
        (ref.chapter > chapters || (ref.endChapter ?? 0) > chapters)
          ? `${bookName(ref.bookId, books)} has ${chapters} chapter${chapters === 1 ? "" : "s"}.`
          : `"${head}" is not in the Bible.`,
    };
  }

  // The list only continues verses of the same chapter ("3:16, 18").
  const listed =
    tail &&
    ref.verse !== undefined &&
    (ref.endChapter ?? ref.chapter) === ref.chapter
      ? parseRangeList(tail)
      : null;
  // Listed verses past the end of the chapter are dropped with a note, as
  // the app's parser does for the first verse.
  const lastVerse = getChapterVerseCount(ref.bookId, ref.chapter);
  const inChapter = (listed ?? []).filter(
    ([start]) => lastVerse === undefined || start <= lastVerse
  );
  const outside = (listed ?? []).filter((range) => !inChapter.includes(range));
  const notes = [
    ...(tail && !listed ? [notLeftOut(typed.slice(comma))] : []),
    ...(outside.length > 0
      ? [
          `${bookName(ref.bookId, books)} ${ref.chapter} has ${lastVerse} verses, so ${formatVerses(outside)} ${outside.length === 1 && outside[0]![0] === outside[0]![1] ? "was" : "were"} left out.`,
        ]
      : []),
  ];
  return {
    ok: true,
    passage: toPassage(ref, inChapter),
    ...(notes.length > 0 ? { notes } : {}),
  };
}

/**
 * The first passage named inside a sentence ("What does John 3:16 mean?"),
 * for text that isn't a reference on its own. Null when it names none.
 */
export function findPassageInText(
  text: string,
  books: TranslationBook[]
): ReadPassage | null {
  if (splitTypedVerseReference(text)) return null;
  const [match] = scanVerseReferencesInText(text, books);
  if (!match) return null;
  const { ref } = match;
  return {
    passage: toPassage(
      {
        bookId: ref.book,
        chapter: ref.chapter,
        ...(ref.verse !== undefined ? { verse: ref.verse } : {}),
        ...(ref.endChapter !== undefined ? { endChapter: ref.endChapter } : {}),
        ...(ref.endVerse !== undefined ? { endVerse: ref.endVerse } : {}),
      },
      []
    ),
  };
}
