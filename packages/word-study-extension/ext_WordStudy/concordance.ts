import type {
  DatasetStrongsOccurrences,
  StrongsOccurrence,
} from "seed-bible/managers";

/** How many verses the concordance shows at first, and adds with each "Show more". */
export const CONCORDANCE_PAGE_SIZE = 25;

/** One verse that uses the word, with how it's translated there. */
export interface ConcordanceVerse {
  book: string;
  chapter: number;
  verse: number;
  /**
   * The BSB's gloss for each use in the verse, in the original word order.
   * Usually one; a verse that uses the word twice has two.
   */
  glosses: string[];
}

/** One way the word is translated, and how often. */
export interface GlossCount {
  gloss: string;
  count: number;
}

/** Every use of a Strong's number, ready to show. */
export interface Concordance {
  /** The plain Strong's number, such as "G3056". */
  strongsId: string;
  /** How many times the word is used, counting a verse that uses it twice as two. */
  count: number;
  /** Each verse that uses it, once, in Bible order. */
  verses: ConcordanceVerse[];
  /** How the word is translated, most frequent first. */
  glosses: GlossCount[];
}

export function buildConcordance(data: DatasetStrongsOccurrences): Concordance {
  const groups: { verse: ConcordanceVerse; uses: StrongsOccurrence[] }[] = [];

  // The API lists uses in Bible order, so a verse's uses sit together.
  for (const occurrence of data.occurrences) {
    const { book, chapter, verse } = occurrence;
    const last = groups[groups.length - 1];
    if (
      last &&
      last.verse.book === book &&
      last.verse.chapter === chapter &&
      last.verse.verse === verse
    ) {
      last.uses.push(occurrence);
    } else {
      groups.push({
        verse: { book, chapter, verse, glosses: [] },
        uses: [occurrence],
      });
    }
  }

  const verses = groups.map(({ verse, uses }) => ({
    ...verse,
    glosses: uses
      .sort((a, b) => a.pos - b.pos)
      .flatMap((use) => cleanGloss(use.gloss) ?? []),
  }));

  return {
    strongsId: data.strongs,
    count: data.count,
    verses,
    glosses: countGlosses(data.occurrences.map((entry) => entry.gloss)),
  };
}

/**
 * The gloss without surrounding space, or null when it isn't a translation.
 * The BSB marks a word it leaves untranslated with ". . .", which has no
 * letters in it.
 */
function cleanGloss(gloss: string | null): string | null {
  const trimmed = gloss?.trim();
  return trimmed && /[\p{L}\p{N}]/u.test(trimmed) ? trimmed : null;
}

/**
 * Tallies the glosses, counting "Word" and "word" as one. Each is shown the
 * way the BSB most often writes it, so "God" stays capitalised.
 */
export function countGlosses(glosses: (string | null)[]): GlossCount[] {
  const groups = new Map<
    string,
    { count: number; spellings: Map<string, number> }
  >();
  for (const gloss of glosses) {
    const cleaned = cleanGloss(gloss);
    if (!cleaned) {
      continue;
    }
    const key = cleaned.toLowerCase();
    let group = groups.get(key);
    if (!group) {
      group = { count: 0, spellings: new Map() };
      groups.set(key, group);
    }
    group.count += 1;
    group.spellings.set(cleaned, (group.spellings.get(cleaned) ?? 0) + 1);
  }

  // Sorting is stable, so glosses used equally often keep the order they
  // first appear in.
  return [...groups.values()]
    .map(({ count, spellings }) => ({
      gloss: mostCommon(spellings),
      count,
    }))
    .sort((a, b) => b.count - a.count);
}

function mostCommon(counts: Map<string, number>): string {
  let best = "";
  let bestCount = 0;
  for (const [value, count] of counts) {
    if (count > bestCount) {
      best = value;
      bestCount = count;
    }
  }
  return best;
}

/** A run of verses from one book. */
export interface ConcordanceBookGroup {
  book: string;
  verses: ConcordanceVerse[];
}

/** Splits verses (already in Bible order) into one group per book. */
export function groupByBook(
  verses: ConcordanceVerse[]
): ConcordanceBookGroup[] {
  const groups: ConcordanceBookGroup[] = [];
  for (const verse of verses) {
    const current = groups[groups.length - 1];
    if (current?.book === verse.book) {
      current.verses.push(verse);
    } else {
      groups.push({ book: verse.book, verses: [verse] });
    }
  }
  return groups;
}

/** How many verses each book has in the whole list, for the group headings. */
export function versesPerBook(verses: ConcordanceVerse[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const verse of verses) {
    counts.set(verse.book, (counts.get(verse.book) ?? 0) + 1);
  }
  return counts;
}
