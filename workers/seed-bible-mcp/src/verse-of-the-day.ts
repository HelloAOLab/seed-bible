// The verse of the day, picked from the Free Use Bible API's verse-of-the-day
// dataset by the same convention the app's Today pane uses.
import * as z from "zod/v4";
import {
  getDayNumber,
  pickVerseOfTheDay,
  type VerseOfTheDayHoliday,
} from "../../../packages/seed-bible/seed-bible/managers/verseOfTheDay";
import {
  chapterUrl,
  fetchSimpleChapterJson,
  makeResultId,
  passageTitle,
  simpleChapterVerses,
  translationLanguage,
} from "./bible";
import type { Passage } from "./passages";
import { seedBibleLink } from "./seed-bible-link";

/**
 * A verse (or short passage) in the verse-of-the-day dataset.
 */
export interface VerseOfTheDayEntry {
  book: string;
  chapter: number;
  verse: number;
  endVerse?: number;
  categories: string[];
  /** The first year that the verse can be the verse of the day. */
  addedIn?: number;
  /** The first year that the verse can no longer be the verse of the day. */
  removedIn?: number;
}

/**
 * The ID of the dataset that the verse of the day is picked from.
 */
export const VERSE_OF_THE_DAY_DATASET = "verse-of-the-day";

/**
 * Gets today's date in UTC, as a `YYYY-MM-DD` string.
 */
export function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * The verses and holidays of the verse-of-the-day dataset.
 */
export interface VerseOfTheDayList {
  verses: VerseOfTheDayEntry[];
  holidays: (VerseOfTheDayHoliday & { name?: string })[];
}

const verseOfTheDayListSchema = z.object({
  verses: z
    .array(
      z.object({
        book: z.string(),
        chapter: z.number(),
        verse: z.number(),
        endVerse: z.number().optional(),
        categories: z.array(z.string()).default([]),
        addedIn: z.number().optional(),
        removedIn: z.number().optional(),
      })
    )
    .default([]),
  holidays: z
    .array(
      z.object({
        id: z.string(),
        name: z.string().optional(),
        month: z.number().nullish(),
        day: z.number().nullish(),
        dates: z.array(z.string()).nullish(),
      })
    )
    .default([]),
});

// Module-level cache. On Workers this lives for the lifetime of the isolate.
const versesCache = new Map<string, Promise<VerseOfTheDayList>>();

/**
 * Fetches the verses and holidays of the verse-of-the-day dataset.
 */
export function fetchVerseOfTheDayList(
  apiBase: string
): Promise<VerseOfTheDayList> {
  let cached = versesCache.get(apiBase);
  if (!cached) {
    cached = (async () => {
      const res = await fetch(
        `${apiBase}/d/${VERSE_OF_THE_DAY_DATASET}/verses.json`
      );
      if (!res.ok) {
        throw new Error(
          `The verse of the day list is not available (verses.json request failed: ${res.status}).`
        );
      }
      return verseOfTheDayListSchema.parse(await res.json());
    })();
    // Don't keep failed requests, so a later call can try again.
    cached.catch(() => versesCache.delete(apiBase));
    versesCache.set(apiBase, cached);
  }
  return cached;
}

/**
 * The options for {@link getVerseOfTheDay}.
 */
export interface GetVerseOfTheDayOptions {
  /** The date, as a `YYYY-MM-DD` string. Defaults to today in UTC. */
  date?: string;
  /** The API translation id to get the text from. Defaults to BSB. */
  translation?: string;
  /** The seed that the order is derived from. Defaults to "" (the standard order). */
  seed?: string;
  /** Only pick from the verses in this category. */
  category?: string;
}

/**
 * Gets the verse of the day for the given date, with its text in the given translation.
 * Throws an error with a message for the user if the date or category is invalid.
 */
export async function getVerseOfTheDay(
  apiBase: string,
  options: GetVerseOfTheDayOptions = {}
) {
  const date = options.date ?? todayUtc();
  const translation = options.translation ?? "BSB";
  getDayNumber(date); // Validates the date before anything is downloaded.

  const { verses, holidays } = await fetchVerseOfTheDayList(apiBase);
  const entry = pickVerseOfTheDay(verses, date, {
    seed: options.seed,
    category: options.category,
    holidays,
  });
  if (!entry) {
    const categories = [...new Set(verses.flatMap((v) => v.categories))].sort();
    throw new Error(
      `Unknown category "${options.category}". Use one of: ${categories.join(", ")}.`
    );
  }

  // Holiday verses are only picked on their holiday (or when their category is asked for).
  const holiday = holidays.find((h) => entry.categories.includes(h.id));
  const { book, chapter, verse, endVerse } = entry;
  const verseRange = endVerse ? `${verse}-${endVerse}` : `${verse}`;
  const passage: Passage = {
    book,
    chapter,
    verses: [[verse, endVerse ?? verse]],
  };
  const chapterJson = await fetchSimpleChapterJson(
    apiBase,
    translation,
    book,
    chapter
  );

  // Join the text of each verse, keeping the order of the chapter.
  // A verse can be split into several items (e.g. around a heading).
  const texts = new Map<number, string[]>();
  for (const item of simpleChapterVerses(chapterJson)) {
    if (item.number >= verse && item.number <= (endVerse ?? verse)) {
      const parts = texts.get(item.number) ?? [];
      parts.push(item.text.trim());
      texts.set(item.number, parts);
    }
  }
  const numbers = Array.from(
    { length: (endVerse ?? verse) - verse + 1 },
    (_, i) => verse + i
  );
  const missing = numbers.filter((n) => !texts.has(n));
  const text =
    missing.length > 0
      ? null
      : numbers
          .map((n) => {
            const t = texts.get(n)!.join(" ").replace(/\s+/g, " ");
            return endVerse ? `${n}. ${t}` : t;
          })
          .join("\n");

  return {
    date,
    id: makeResultId(translation, passage),
    title: passageTitle(translation, passage),
    text,
    ...(text === null
      ? {
          note: `${book} ${chapter}:${missing.join(", ")} is missing from the ${translation} translation, so the text isn't available. Try another translation.`,
        }
      : {}),
    categories: entry.categories,
    ...(holiday ? { holiday: holiday.name ?? holiday.id } : {}),
    url: chapterUrl(apiBase, translation, book, chapter),
    // Without a translation asked for, the link uses Seed Bible's default.
    seedBibleUrl: seedBibleLink(passage, {
      translation: options.translation,
      translationLanguage: await translationLanguage(
        apiBase,
        options.translation
      ),
    }).url,
    metadata: {
      translation,
      book,
      chapter,
      verses: verseRange,
      ...(options.seed ? { seed: options.seed } : {}),
      ...(options.category ? { category: options.category } : {}),
    },
  };
}
