import {
  computed,
  effect,
  signal,
  type ReadonlySignal,
  type Signal,
} from "@preact/signals";
import {
  getProfileConfigValue,
  isNotFoundError,
  saveProfileConfigValue,
  type BibleReadingState,
  type BibleSelectedVerse,
  type ChapterVerse,
  type Commentary,
  type CommentaryBookChapter,
  type SeedBibleState,
} from "seed-bible/managers";

/** Stable id for the Commentary side pane. */
export const COMMENTARY_PANE_ID = "commentary-pane";

/** Key under which the chosen commentary is stored in the user's profile config. */
export const COMMENTARY_ID_KEY = "commentaryId";

/**
 * The first pick for a language, where the most complete commentary isn't the
 * best one to start with. In English the most complete are Adam Clarke and
 * John Gill (18th- and 19th-century prose) and the Treasury of Scripture
 * Knowledge (bare cross-reference lists); Tyndale's notes are modern and
 * cover all but a handful of chapters.
 */
const PREFERRED_COMMENTARY_BY_LANGUAGE: Record<string, string> = {
  eng: "tyndale",
};

export interface CommentaryLocation {
  bookId: string;
  chapterNumber: number;
}

/** The verse the pane was opened on, whose note it scrolls to. */
export interface CommentaryTarget extends CommentaryLocation {
  verse: number;
}

export type CommentaryListState =
  | { status: "loading" }
  | { status: "loaded"; commentaries: Commentary[] }
  | { status: "error" };

export type CommentaryChapterState =
  | { status: "loading" }
  | { status: "loaded"; chapter: CommentaryBookChapter }
  /** The commentary has no notes on this chapter (the API answered 404). */
  | { status: "missing" }
  | { status: "error" };

/** One verse's note, split into the paragraphs it was written in. */
export interface CommentaryNote {
  verse: number;
  /** The last verse it covers, when its text names a range ("3:16-21 …"). */
  endVerse: number | null;
  paragraphs: string[];
}

/** Which of the pane's two screens is showing. */
export type CommentaryView = "notes" | "picker";

/** Splits text on its line breaks, dropping blank lines. */
export function splitParagraphs(text: string | undefined | null): string[] {
  if (!text) {
    return [];
  }
  return text
    .split(/\n+/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/**
 * Flattens a note's content into paragraphs. Commentary notes are plain
 * strings in practice, but the API types them like translation verses, so
 * formatted text, headings and line breaks are handled rather than dropped.
 */
export function noteParagraphs(content: ChapterVerse["content"]): string[] {
  let text = "";
  for (const part of content) {
    if (typeof part === "string") {
      text += part;
    } else if ("text" in part) {
      text += part.text;
    } else if ("heading" in part) {
      text += `\n${part.heading}\n`;
    } else if ("lineBreak" in part) {
      text += "\n";
    }
  }
  return splitParagraphs(text);
}

/**
 * Tidies a note written the way Tyndale's are, without changing a word of it:
 *
 * - A note that opens with its own reference ("3:16-21 Because there are…")
 *   loses it, since the pane already heads every note with one. A range there
 *   is returned as `endVerse`, so the heading can say "3:16–21".
 * - Several notes run together ("…John's commentary.3:16 The truth…") are
 *   split where a reference to this chapter follows a sentence's end with no
 *   space between them.
 * - Points set apart with "•" become paragraphs of their own.
 *
 * Text with none of these comes back as it was.
 */
export function tidyNote(
  paragraphs: readonly string[],
  chapterNumber: number,
  verse: number
): { endVerse: number | null; paragraphs: string[] } {
  const gluedReference = new RegExp(
    `([.!?;”"’)\\]])(${chapterNumber}:\\d+(?:[-–]\\d+)?\\s)`,
    "g"
  );
  const split = paragraphs
    .flatMap((paragraph) =>
      paragraph.replace(gluedReference, "$1\n$2").split(/\n|\s*•\s+/)
    )
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph.length > 0);

  let endVerse: number | null = null;
  const leading = /^(\d+):(\d+)(?:[-–](\d+))?\s+/.exec(split[0] ?? "");
  if (
    leading &&
    Number(leading[1]) === chapterNumber &&
    Number(leading[2]) === verse
  ) {
    const end = leading[3] ? Number(leading[3]) : null;
    endVerse = end !== null && end > verse ? end : null;
    split[0] = split[0]!.slice(leading[0].length);
  }

  return {
    endVerse,
    paragraphs: split.filter((paragraph) => paragraph.length > 0),
  };
}

/** The chapter's notes in verse order, skipping any with no text. */
export function chapterNotes(chapter: CommentaryBookChapter): CommentaryNote[] {
  const chapterNumber = chapter.chapter.number;
  return chapter.chapter.content
    .filter((entry) => entry.type === "verse")
    .map((entry) => ({
      verse: entry.number,
      ...tidyNote(noteParagraphs(entry.content), chapterNumber, entry.number),
    }))
    .filter((note) => note.paragraphs.length > 0)
    .sort((a, b) => a.verse - b.verse);
}

/** A note's reference, e.g. "3:16" or "3:16–21". */
export function formatNoteReference(
  chapterNumber: number,
  note: Pick<CommentaryNote, "verse" | "endVerse">
): string {
  return note.endVerse
    ? `${chapterNumber}:${note.verse}–${note.endVerse}`
    : `${chapterNumber}:${note.verse}`;
}

/** How much of the Bible a commentary covers, for the picker's second line. */
export type CommentaryCoverage =
  | { kind: "bible" }
  | { kind: "new-testament" }
  | { kind: "old-testament" }
  | { kind: "books"; count: number };

export function commentaryCoverage(
  commentary: Pick<Commentary, "numberOfBooks">
): CommentaryCoverage {
  switch (commentary.numberOfBooks) {
    case 66:
      return { kind: "bible" };
    case 27:
      return { kind: "new-testament" };
    case 39:
      return { kind: "old-testament" };
    default:
      return { kind: "books", count: commentary.numberOfBooks };
  }
}

export function languageLabel(commentary: Commentary): string {
  return (
    commentary.languageName ??
    commentary.languageEnglishName ??
    commentary.language
  );
}

export interface CommentaryGroup {
  language: string;
  label: string;
  commentaries: Commentary[];
}

/**
 * Commentaries matching a search, grouped by language with the reader's
 * language first and the rest alphabetical, each group sorted by name. The
 * search matches the name, its English name and the language's names.
 */
export function groupCommentaries(
  commentaries: readonly Commentary[],
  readerLanguage: string | null,
  query = ""
): CommentaryGroup[] {
  const needle = query.trim().toLocaleLowerCase();
  const matches = needle
    ? commentaries.filter((commentary) =>
        [
          commentary.name,
          commentary.englishName,
          commentary.languageName,
          commentary.languageEnglishName,
        ].some((field) => field?.toLocaleLowerCase().includes(needle))
      )
    : commentaries;

  const byLanguage = new Map<string, Commentary[]>();
  for (const commentary of matches) {
    const group = byLanguage.get(commentary.language) ?? [];
    group.push(commentary);
    byLanguage.set(commentary.language, group);
  }

  return [...byLanguage.entries()]
    .map(([language, entries]) => ({
      language,
      label: languageLabel(entries[0]!),
      commentaries: [...entries].sort((a, b) => a.name.localeCompare(b.name)),
    }))
    .sort((a, b) => {
      if (a.language === readerLanguage) return -1;
      if (b.language === readerLanguage) return 1;
      return a.label.localeCompare(b.label);
    });
}

/**
 * The note that covers a verse: the last one at or before it. Some
 * commentaries write a note per verse and others one per passage (Matthew
 * Henry's John 3 has notes only at verses 1 and 22), so an exact match would
 * miss most verses in the second kind. Null when the verse comes before the
 * first note.
 */
export function noteForVerse(
  notes: readonly CommentaryNote[],
  verse: number
): number | null {
  let match: number | null = null;
  for (const note of notes) {
    if (note.verse > verse) {
      break;
    }
    match = note.verse;
  }
  return match;
}

/**
 * The commentary to show someone who hasn't chosen one: one in the language
 * they're reading, else English (most of the catalog), else anything. Within
 * that, the language's preferred pick if it has one, otherwise the commentary
 * covering the most chapters.
 */
export function defaultCommentaryId(
  commentaries: readonly Commentary[],
  language: string | null
): string | null {
  const pool =
    [language, "eng"]
      .map((code) => commentaries.filter((entry) => entry.language === code))
      .find((matches) => matches.length > 0) ?? commentaries;

  const first = pool[0];
  if (!first) {
    return null;
  }

  const preferredId = PREFERRED_COMMENTARY_BY_LANGUAGE[first.language];
  if (preferredId && pool.some((entry) => entry.id === preferredId)) {
    return preferredId;
  }

  return pool.reduce((best, entry) =>
    entry.totalNumberOfChapters > best.totalNumberOfChapters ? entry : best
  ).id;
}

/** A stored commentary id, or null for anything unusable. */
export function parseCommentaryId(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/**
 * The verse to scroll to when opened from a selection: the earliest one
 * selected, so a multi-verse selection lands at its start.
 */
export function targetFromSelection(
  selected: readonly BibleSelectedVerse[]
): CommentaryTarget | null {
  let target: CommentaryTarget | null = null;
  for (const entry of selected) {
    const candidate = {
      bookId: entry.bookId,
      chapterNumber: entry.chapterNumber,
      verse: entry.verse.number,
    };
    if (
      !target ||
      candidate.chapterNumber < target.chapterNumber ||
      (candidate.chapterNumber === target.chapterNumber &&
        candidate.verse < target.verse)
    ) {
      target = candidate;
    }
  }
  return target;
}

/** The chapter a reader is on, or null before it has one. */
export function readingStateLocation(
  readingState: BibleReadingState | null
): CommentaryLocation | null {
  const bookId = readingState?.bookId.value;
  const chapterNumber = readingState?.chapterNumber.value;
  if (!bookId || !chapterNumber) {
    return null;
  }
  return { bookId, chapterNumber };
}

export function chapterCacheKey(
  commentaryId: string,
  location: CommentaryLocation
): string {
  return `${commentaryId}|${location.bookId}|${location.chapterNumber}`;
}

function sameLocation(
  a: CommentaryLocation | null,
  b: CommentaryLocation | null
): boolean {
  return (
    !!a && !!b && a.bookId === b.bookId && a.chapterNumber === b.chapterNumber
  );
}

export interface CommentaryState {
  /** The notes, or the list of commentaries to switch to. */
  view: Signal<CommentaryView>;
  /** The reader the pane was opened from, which it follows. */
  sourceReadingState: Signal<BibleReadingState | null>;
  /** The chapter the pane shows. */
  location: Signal<CommentaryLocation | null>;
  /** The verse the pane was opened on, cleared once the pane moves to another chapter. */
  target: Signal<CommentaryTarget | null>;
  /** Every commentary the API offers; null until the pane first opens. */
  commentaries: ReadonlySignal<CommentaryListState | null>;
  /** The commentary being shown: the user's choice, or a default for their language. */
  commentaryId: ReadonlySignal<string | null>;
  /** The current commentary's notes on the current chapter. */
  chapter: ReadonlySignal<CommentaryChapterState | null>;
  /** The verse number of the note covering `target`, when it's in view. */
  targetNoteVerse: ReadonlySignal<number | null>;
  /**
   * Points the pane at a reader: the selected verse's chapter, scrolled to
   * its note, when verses are selected, otherwise the reader's chapter. From
   * then on it follows the reader from chapter to chapter.
   */
  open: (readingState: BibleReadingState) => void;
  /** Switches commentary and remembers the choice (profile, or device when signed out). */
  selectCommentary: (commentaryId: string) => void;
  /** Re-requests whatever failed: the list of commentaries, the chapter, or both. */
  retry: () => void;
  /** Stops following the reader. Call from the pane's `onClose`. */
  reset: () => void;
  /** Tears down the effects. */
  dispose: () => void;
}

export function createCommentaryState(
  context: SeedBibleState
): CommentaryState {
  const login = context.login;

  const sourceReadingState = signal<BibleReadingState | null>(null);
  const location = signal<CommentaryLocation | null>(null);
  const target = signal<CommentaryTarget | null>(null);
  const view = signal<CommentaryView>("notes");
  const listState = signal<CommentaryListState | null>(null);
  const chapters = signal<Map<string, CommentaryChapterState>>(new Map());

  // A choice made this session wins over the stored one straight away,
  // rather than waiting for the profile write to come back round.
  const chosenId = signal<string | null>(null);
  const savedId = computed(() =>
    parseCommentaryId(
      getProfileConfigValue(login.profile.value, COMMENTARY_ID_KEY) ??
        login.localConfig.value[COMMENTARY_ID_KEY]
    )
  );

  const language = computed(
    () => sourceReadingState.value?.translation.value?.language ?? null
  );

  const commentaryId = computed(() => {
    const preferred = chosenId.value ?? savedId.value;
    const list = listState.value;
    if (list?.status !== "loaded") {
      // Start on the saved commentary while the list is still loading (or
      // failed) rather than holding the chapter back for it.
      return preferred;
    }
    // A saved id the API no longer offers falls back to the default.
    if (
      preferred &&
      list.commentaries.some((commentary) => commentary.id === preferred)
    ) {
      return preferred;
    }
    return defaultCommentaryId(list.commentaries, language.value);
  });

  const readerLocation = computed(() =>
    readingStateLocation(sourceReadingState.value)
  );

  const chapter = computed(() => {
    const id = commentaryId.value;
    const current = location.value;
    if (!id || !current) {
      return null;
    }
    return chapters.value.get(chapterCacheKey(id, current)) ?? null;
  });

  const targetNoteVerse = computed(() => {
    const current = chapter.value;
    const verse = target.value;
    if (current?.status !== "loaded" || !verse) {
      return null;
    }
    if (!sameLocation(verse, location.value)) {
      return null;
    }
    return noteForVerse(chapterNotes(current.chapter), verse.verse);
  });

  const setChapterState = (key: string, state: CommentaryChapterState) => {
    const next = new Map(chapters.peek());
    next.set(key, state);
    chapters.value = next;
  };

  const fetchList = () => {
    listState.value = { status: "loading" };
    void context.bibleData
      .getCommentaries()
      .then((commentaries) => {
        listState.value = { status: "loaded", commentaries };
      })
      .catch((error: unknown) => {
        console.error("Commentaries: failed to load the list.", error);
        listState.value = { status: "error" };
      });
  };

  const fetchChapter = (id: string, current: CommentaryLocation) => {
    const key = chapterCacheKey(id, current);
    setChapterState(key, { status: "loading" });
    void context.bibleData
      .getCommentaryBookChapter(id, current.bookId, current.chapterNumber)
      .then((loaded) => {
        setChapterState(key, { status: "loaded", chapter: loaded });
      })
      .catch((error: unknown) => {
        if (isNotFoundError(error)) {
          setChapterState(key, { status: "missing" });
          return;
        }
        console.error(
          `Commentaries: failed to load ${current.bookId} ${current.chapterNumber} from '${id}'.`,
          error
        );
        setChapterState(key, { status: "error" });
      });
  };

  const disposers = [
    // Follow the reader to each chapter it moves to. Opening from a verse
    // sets `location` straight after this has run, so it can point at the
    // selected verse's chapter.
    effect(() => {
      const current = readerLocation.value;
      if (current) {
        location.value = current;
      }
    }),

    effect(() => {
      const current = location.value;
      if (target.peek() && !sameLocation(target.peek(), current)) {
        target.value = null;
      }
    }),

    // The list is fetched once, the first time the pane opens. A failure is
    // retried from the pane, not on every open.
    effect(() => {
      if (sourceReadingState.value && listState.peek() === null) {
        fetchList();
      }
    }),

    // Reads the cache through `peek()`, so writing it can't re-run this.
    effect(() => {
      const id = commentaryId.value;
      const current = location.value;
      if (!id || !current || !sourceReadingState.value) {
        return;
      }
      if (!chapters.peek().has(chapterCacheKey(id, current))) {
        fetchChapter(id, current);
      }
    }),
  ];

  const open = (readingState: BibleReadingState) => {
    const selected = targetFromSelection(readingState.selectedVerses.peek());
    // In this order: setting the reader runs the follow effect, which moves
    // `location` to the reader's chapter, and the selection's chapter (which
    // can differ in continuous scrolling) has to land after that.
    sourceReadingState.value = readingState;
    target.value = selected;
    view.value = "notes";
    location.value = selected
      ? { bookId: selected.bookId, chapterNumber: selected.chapterNumber }
      : readingStateLocation(readingState);
  };

  const selectCommentary = (id: string) => {
    view.value = "notes";
    if (id === commentaryId.peek()) {
      return;
    }
    chosenId.value = id;
    void saveProfileConfigValue(login, COMMENTARY_ID_KEY, id).catch(
      (error: unknown) => {
        console.error("Commentaries: failed to save the choice.", error);
      }
    );
  };

  const retry = () => {
    if (listState.peek()?.status === "error") {
      fetchList();
    }
    const id = commentaryId.peek();
    const current = location.peek();
    if (id && current && chapter.peek()?.status === "error") {
      fetchChapter(id, current);
    }
  };

  const reset = () => {
    sourceReadingState.value = null;
    target.value = null;
    view.value = "notes";
  };

  const dispose = () => {
    for (const disposeEffect of disposers) {
      disposeEffect();
    }
  };

  return {
    view,
    sourceReadingState,
    location,
    target,
    commentaries: listState,
    commentaryId,
    chapter,
    targetNoteVerse,
    open,
    selectCommentary,
    retry,
    reset,
    dispose,
  };
}
