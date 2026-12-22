import type { SandboxNewPlaylistItem } from "seed-bible/extensions";

/** One week of the series as it's being typed: every field is the raw text. */
// Types rather than interfaces, so a draft counts as JSON for `sb.storage`.
export type WeekDraft = {
  /** Stable while editing, for list keys. Never saved into the playlist. */
  key: string;
  title: string;
  /** A three-letter USFM book code, like `"JHN"`; empty until chosen. */
  bookId: string;
  chapter: string;
  fromVerse: string;
  toVerse: string;
  /** The week's main point, shown with the passage. */
  bigIdea: string;
  /** One question per line. */
  questions: string;
  /** A sermon video or notes page. */
  link: string;
};

export type SeriesDraft = {
  /** `NEW_SERIES`, or the id of one of the user's playlists to add to. */
  target: string;
  title: string;
  description: string;
  weeks: WeekDraft[];
};

export const NEW_SERIES = "new";

/** Three steps a week stays within `sb.playlists`' 200 steps per call. */
export const MAX_WEEKS = 50;

export type WeekProblem = "book" | "chapter" | "verses" | "link";

export interface SeriesProblems {
  title: boolean;
  /** By `WeekDraft.key`; weeks with nothing wrong are left out. */
  weeks: Record<string, WeekProblem[]>;
}

/**
 * The extension's `t`. Named apart so the lint doesn't check these keys
 * against the app's strings; the extension's tests render them instead.
 */
type Translate = (key: string, options?: Record<string, unknown>) => string;

let nextKey = 0;

export function newWeek(): WeekDraft {
  nextKey += 1;
  return {
    key: `week-${Date.now()}-${nextKey}`,
    title: "",
    bookId: "",
    chapter: "",
    fromVerse: "",
    toVerse: "",
    bigIdea: "",
    questions: "",
    link: "",
  };
}

export function emptyDraft(): SeriesDraft {
  return { target: NEW_SERIES, title: "", description: "", weeks: [newWeek()] };
}

/** A whole number from 1 to 200, as chapters and verses are; else null. */
function wholeNumber(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const value = Number(trimmed);
  return value >= 1 && value <= 200 ? value : null;
}

/** Whether `sb.playlists` takes the link: `https:`, with no name or password. */
function isAllowedLink(text: string): boolean {
  try {
    const { protocol, username, password } = new URL(text.trim());
    return protocol === "https:" && !username && !password;
  } catch {
    return false;
  }
}

export function weekProblems(week: WeekDraft): WeekProblem[] {
  const problems: WeekProblem[] = [];
  if (!week.bookId) {
    problems.push("book");
  }
  if (wholeNumber(week.chapter) === null) {
    problems.push("chapter");
  }
  const from = week.fromVerse.trim() ? wholeNumber(week.fromVerse) : undefined;
  const to = week.toVerse.trim() ? wholeNumber(week.toVerse) : undefined;
  if (
    from === null ||
    to === null ||
    (to !== undefined && (from === undefined || to < from))
  ) {
    problems.push("verses");
  }
  if (week.link.trim() && !isAllowedLink(week.link)) {
    problems.push("link");
  }
  return problems;
}

export function seriesProblems(draft: SeriesDraft): SeriesProblems {
  const weeks: Record<string, WeekProblem[]> = {};
  for (const week of draft.weeks) {
    const problems = weekProblems(week);
    if (problems.length > 0) {
      weeks[week.key] = problems;
    }
  }
  return {
    title: draft.target === NEW_SERIES && !draft.title.trim(),
    weeks,
  };
}

export function hasProblems(problems: SeriesProblems): boolean {
  return problems.title || Object.keys(problems.weeks).length > 0;
}

/** The questions, numbered, one per line; empty lines dropped. */
function numberedQuestions(questions: string): string {
  return questions
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line, index) => `${index + 1}. ${line}`)
    .join("\n");
}

/**
 * A week as playlist steps: its passage (headed with the week, carrying the
 * big idea), its discussion questions, and its link. Call only for a week
 * with no `weekProblems`.
 */
export function weekItems(
  week: WeekDraft,
  weekNumber: number,
  translate: Translate
): SandboxNewPlaylistItem[] {
  const title = week.title.trim();
  const heading = title
    ? translate("week-heading-titled", { number: weekNumber, title })
    : translate("week-heading", { number: weekNumber });
  const from = wholeNumber(week.fromVerse) ?? undefined;
  const to = wholeNumber(week.toVerse) ?? undefined;
  const items: SandboxNewPlaylistItem[] = [
    {
      type: "passage",
      passage: {
        bookId: week.bookId,
        chapter: wholeNumber(week.chapter)!,
        ...(from !== undefined ? { verse: from } : {}),
        ...(to !== undefined && to !== from ? { endVerse: to } : {}),
      },
      noteTitle: heading,
      ...(week.bigIdea.trim() ? { note: week.bigIdea.trim() } : {}),
    },
  ];
  const questions = numberedQuestions(week.questions);
  if (questions) {
    items.push({
      type: "note",
      title: translate("discussion-step-title"),
      text: questions,
    });
  }
  if (week.link.trim()) {
    items.push({
      type: "link",
      url: week.link.trim(),
      title: translate("link-step-title", { heading }),
    });
  }
  return items;
}

export function seriesItems(
  draft: SeriesDraft,
  translate: Translate
): SandboxNewPlaylistItem[] {
  return draft.weeks.flatMap((week, index) =>
    weekItems(week, index + 1, translate)
  );
}

/** A draft read back from `sb.storage`, or null if it isn't one. */
export function parseDraft(value: unknown): SeriesDraft | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const draft = value as Record<string, unknown>;
  if (
    typeof draft.target !== "string" ||
    typeof draft.title !== "string" ||
    typeof draft.description !== "string" ||
    !Array.isArray(draft.weeks) ||
    draft.weeks.length === 0
  ) {
    return null;
  }
  const fields = [
    "key",
    "title",
    "bookId",
    "chapter",
    "fromVerse",
    "toVerse",
    "bigIdea",
    "questions",
    "link",
  ] as const;
  const weeks = draft.weeks.filter(
    (week: unknown): week is WeekDraft =>
      !!week &&
      typeof week === "object" &&
      fields.every(
        (field) => typeof (week as Record<string, unknown>)[field] === "string"
      )
  );
  return weeks.length > 0
    ? {
        target: draft.target,
        title: draft.title,
        description: draft.description,
        weeks,
      }
    : null;
}
