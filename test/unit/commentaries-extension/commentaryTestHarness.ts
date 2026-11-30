import { signal } from "@preact/signals";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import type {
  BibleReadingState,
  BibleSelectedVerse,
} from "@packages/seed-bible/seed-bible/managers/BibleReadingManager";
import {
  ApiResponseError,
  type Commentary,
  type CommentaryBookChapter,
} from "@packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";
import type { LoginManager } from "@packages/seed-bible/seed-bible/managers/LoginManager";
import {
  COMMENTARY_ID_KEY,
  createCommentaryState,
} from "@packages/commentaries-extension/ext_Commentaries/commentaryState";

export function commentary(
  id: string,
  name: string,
  overrides: Partial<Commentary> = {}
): Commentary {
  return {
    id,
    name,
    englishName: name,
    website: `https://example.com/${id}`,
    licenseUrl: `https://example.com/${id}/license`,
    language: "eng",
    languageName: "English",
    languageEnglishName: "English",
    textDirection: "ltr",
    listOfBooksApiLink: `/api/c/${id}/books.json`,
    availableFormats: ["json"],
    numberOfBooks: 66,
    totalNumberOfChapters: 1189,
    totalNumberOfVerses: 31102,
    ...overrides,
  };
}

/** The catalog's shape in miniature: two English commentaries and a Dutch one. */
export function catalog(): Commentary[] {
  return [
    commentary("adam-clarke", "Adam Clarke's Commentary"),
    commentary("tyndale", "Tyndale Open Study Notes", {
      totalNumberOfChapters: 1187,
    }),
    commentary("dutkant", "Kanttekeningen Statenvertaling", {
      language: "nld",
      languageName: "Nederlands",
      languageEnglishName: "Dutch",
      totalNumberOfChapters: 1187,
    }),
  ];
}

export function chapterResponse(
  source: Commentary,
  options: {
    bookId?: string;
    chapterNumber?: number;
    notes: [verse: number, text: string][];
    introduction?: string;
    bookIntroduction?: string;
  }
): CommentaryBookChapter {
  const bookId = options.bookId ?? "JHN";
  return {
    commentary: source,
    book: {
      id: bookId,
      name: bookId,
      commonName: bookId,
      order: 43,
      introduction: options.bookIntroduction,
      firstChapterNumber: 1,
      firstChapterApiLink: null,
      lastChapterNumber: 21,
      lastChapterApiLink: null,
      numberOfChapters: 21,
      totalNumberOfVerses: 879,
    },
    thisChapterLink: "",
    nextChapterApiLink: null,
    previousChapterApiLink: null,
    numberOfVerses: 36,
    chapter: {
      number: options.chapterNumber ?? 3,
      introduction: options.introduction,
      content: options.notes.map(([number, text]) => ({
        type: "verse",
        number,
        content: [text],
      })),
    },
  };
}

export function notFound(): ApiResponseError {
  return new ApiResponseError("https://example.com/missing.json", 404, "");
}

export function selectedVerse(
  bookId: string,
  chapterNumber: number,
  verse: number
): BibleSelectedVerse {
  return {
    bookId,
    chapterNumber,
    verse: { type: "verse", number: verse, content: ["text"] },
    translationId: "eng_kjv",
  } as BibleSelectedVerse;
}

type ChapterLoader = (
  commentaryId: string,
  bookId: string,
  chapterNumber: number
) => Promise<CommentaryBookChapter>;

/**
 * A commentary state wired to stand-ins for its two boundaries: the Bible API
 * (`bibleData`) and the user's stored config (`login`, signed out). The reader
 * starts on John 3 in an English translation.
 */
export function createHarness(
  options: {
    commentaries?: () => Promise<Commentary[]>;
    chapter?: ChapterLoader;
    savedId?: string;
    language?: string;
  } = {}
) {
  const list = catalog();
  const login = {
    userId: signal<string | null>(null),
    profile: signal(null),
    localConfig: signal<Record<string, unknown>>(
      options.savedId ? { [COMMENTARY_ID_KEY]: options.savedId } : {}
    ),
    profilePromise: null,
    updateProfile: vi.fn(),
  } as unknown as LoginManager;

  const getCommentaries = vi.fn(
    options.commentaries ?? (() => Promise.resolve(list))
  );
  const getCommentaryBookChapter = vi.fn<ChapterLoader>(
    options.chapter ??
      ((id, bookId, chapterNumber) =>
        Promise.resolve(
          chapterResponse(list.find((entry) => entry.id === id) ?? list[0]!, {
            bookId,
            chapterNumber,
            notes: [[1, `${id} on ${bookId} ${chapterNumber}:1`]],
          })
        ))
  );

  const context = {
    login,
    bibleData: { getCommentaries, getCommentaryBookChapter },
  } as unknown as SeedBibleState;

  const reader = {
    bookId: signal<string | null>("JHN"),
    chapterNumber: signal(3),
    translation: signal({ language: options.language ?? "eng" }),
    translationBooks: signal({
      books: [
        { id: "JHN", name: "John", commonName: "John" },
        { id: "GEN", name: "Genesis", commonName: "Genesis" },
      ],
    }),
    selectedVerses: signal<BibleSelectedVerse[]>([]),
  };
  const readingState = reader as unknown as BibleReadingState;

  const state = createCommentaryState(context);

  return {
    state,
    login,
    reader,
    readingState,
    getCommentaries,
    getCommentaryBookChapter,
  };
}

/** Lets settled promises' callbacks run. */
export async function flush() {
  for (let i = 0; i < 5; i++) {
    await Promise.resolve();
  }
}
