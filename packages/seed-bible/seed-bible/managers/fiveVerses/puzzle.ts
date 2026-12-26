import { civilToDayNumber, type CivilDate } from "../civilDate";

/** One verse to find. */
export interface PuzzleVerse {
  bookId: string;
  chapter: number;
  verse: number;
}

export const VERSES_PER_DAY = 5;

/**
 * The verses a day is made from, one list per place in the day, easiest first.
 * References only, so the same day works in every translation. Verses with a
 * near-identical twin elsewhere (synoptic parallels, Psalm 14 and 53, Judges
 * 17:6 and 21:25) and one-chapter books are left out: neither has a single
 * fair answer at every step.
 *
 * Adding or removing one changes which verses past and future days get.
 */
export const VERSE_POOLS: readonly (readonly string[])[] = [
  [
    "GEN 1:1",
    "GEN 1:27",
    "EXO 3:14",
    "GEN 2:18",
    "DEU 6:4",
    "JOS 1:9",
    "PSA 23:1",
    "PSA 46:10",
    "PSA 119:105",
    "PRO 3:5",
    "ECC 3:1",
    "ISA 40:31",
    "ISA 53:5",
    "JER 29:11",
    "MIC 6:8",
    "MAT 5:3",
    "MAT 5:16",
    "MAT 11:28",
    "MAT 28:19",
    "LUK 2:11",
    "JHN 1:1",
    "JHN 3:16",
    "JHN 11:35",
    "JHN 14:6",
    "ACT 1:8",
    "ROM 3:23",
    "ROM 6:23",
    "ROM 8:28",
    "ROM 12:2",
    "1CO 13:4",
    "2CO 5:17",
    "GAL 5:22",
    "EPH 2:8",
    "EPH 6:11",
    "PHP 4:6",
    "PHP 4:13",
    "2TI 3:16",
    "HEB 11:1",
    "1PE 5:7",
    "1JN 4:8",
    "REV 3:20",
  ],
  [
    "EXO 14:14",
    "RUT 1:16",
    "1SA 17:45",
    "PSA 19:1",
    "PSA 51:10",
    "PSA 139:14",
    "PRO 22:6",
    "PRO 27:17",
    "ISA 6:8",
    "ISA 9:6",
    "ISA 55:8",
    "LAM 3:22",
    "EZK 34:16",
    "DAN 3:17",
    "JOL 2:13",
    "JON 1:17",
    "MAT 5:14",
    "LUK 15:20",
    "LUK 19:10",
    "LUK 23:34",
    "JHN 8:12",
    "JHN 10:10",
    "JHN 13:34",
    "JHN 15:5",
    "ACT 2:38",
    "ACT 4:12",
    "ACT 16:31",
    "ROM 1:16",
    "ROM 5:8",
    "ROM 10:9",
    "1CO 10:13",
    "2CO 12:9",
    "GAL 2:20",
    "EPH 4:32",
    "COL 3:23",
    "1TH 5:17",
    "HEB 4:12",
    "HEB 12:1",
    "HEB 13:8",
    "JAS 1:2",
    "JAS 4:7",
    "1JN 1:9",
    "REV 21:4",
    "REV 22:13",
  ],
  [
    "GEN 9:13",
    "GEN 12:2",
    "GEN 28:12",
    "GEN 50:20",
    "NUM 6:24",
    "DEU 30:19",
    "DEU 31:6",
    "JOS 24:15",
    "JDG 6:12",
    "1SA 3:10",
    "1SA 16:7",
    "2SA 12:7",
    "1KI 3:9",
    "1KI 19:12",
    "2KI 2:11",
    "2CH 7:14",
    "NEH 8:10",
    "EST 4:14",
    "JOB 1:21",
    "JOB 19:25",
    "PSA 27:1",
    "PSA 37:4",
    "PSA 91:1",
    "PSA 121:1",
    "PRO 16:18",
    "PRO 31:10",
    "ECC 12:13",
    "SNG 8:7",
    "ISA 26:3",
    "ISA 43:2",
    "JER 1:5",
    "EZK 37:4",
    "DAN 6:22",
    "HOS 6:6",
    "AMO 5:24",
    "HAB 3:18",
    "ZEC 4:6",
    "MAL 3:10",
    "MAT 16:18",
    "MRK 9:24",
    "LUK 1:37",
    "ACT 17:28",
    "1TI 6:10",
    "2TI 1:7",
    "2PE 3:9",
  ],
  [
    "GEN 4:9",
    "GEN 16:13",
    "GEN 32:28",
    "EXO 4:10",
    "EXO 17:12",
    "NUM 13:33",
    "NUM 22:28",
    "DEU 29:29",
    "DEU 34:10",
    "JOS 10:13",
    "JDG 7:20",
    "1SA 7:12",
    "1SA 15:22",
    "2SA 18:33",
    "1KI 18:21",
    "2KI 6:17",
    "1CH 4:10",
    "1CH 29:14",
    "2CH 20:12",
    "EZR 7:10",
    "NEH 6:3",
    "JOB 38:4",
    "JOB 42:5",
    "PSA 84:10",
    "PSA 90:12",
    "PSA 126:5",
    "PSA 133:1",
    "PRO 18:10",
    "PRO 25:11",
    "ECC 4:12",
    "ECC 11:1",
    "ISA 30:21",
    "ISA 64:8",
    "JER 17:9",
    "JER 18:6",
    "EZK 22:30",
    "DAN 12:3",
    "HOS 8:7",
    "JON 4:11",
    "NAM 1:7",
    "ZEP 3:17",
    "ACT 20:35",
    "2CO 4:7",
    "COL 1:17",
    "TIT 3:5",
    "JAS 5:16",
    "1PE 2:9",
  ],
  [
    "GEN 5:24",
    "GEN 49:10",
    "LEV 17:11",
    "LEV 25:10",
    "NUM 23:19",
    "NUM 32:23",
    "DEU 33:27",
    "RUT 2:12",
    "1SA 14:6",
    "2SA 14:14",
    "1KI 17:6",
    "1KI 20:11",
    "2KI 7:9",
    "1CH 12:32",
    "2CH 16:9",
    "JOB 5:7",
    "JOB 13:15",
    "JOB 28:28",
    "PSA 11:3",
    "PSA 68:6",
    "PRO 14:4",
    "PRO 30:8",
    "ECC 10:1",
    "ISA 50:4",
    "JER 6:16",
    "JER 15:16",
    "JER 23:29",
    "LAM 5:21",
    "HOS 10:12",
    "AMO 8:11",
    "MIC 7:8",
    "HAB 3:2",
    "HAG 2:9",
    "ZEC 4:10",
    "ZEC 8:5",
    "MAL 3:16",
    "TIT 1:15",
    "HEB 6:19",
    "2PE 1:19",
  ],
];

function parsePuzzleVerse(reference: string): PuzzleVerse {
  const [bookId, position] = reference.split(" ") as [string, string];
  const [chapter, verse] = position.split(":").map(Number) as [number, number];
  return { bookId, chapter, verse };
}

/** A small seeded random number generator (mulberry32). */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled<T>(items: readonly T[], seed: number): T[] {
  const random = seededRandom(seed);
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j]!, result[i]!];
  }
  return result;
}

/**
 * The five verses for a day, the same for everyone. Each list is dealt out in
 * a shuffled order and reshuffled once it runs out, so a verse doesn't come
 * back until its whole list has been used.
 */
export function puzzleForDate(date: CivilDate): PuzzleVerse[] {
  const day = civilToDayNumber(date);
  return VERSE_POOLS.map((pool, place) => {
    const cycle = Math.floor(day / pool.length);
    const order = shuffled(pool, cycle * VERSES_PER_DAY + place);
    return parsePuzzleVerse(order[day - cycle * pool.length]!);
  });
}

/** Five verses picked at random for one round of practice. */
export function puzzleForPractice(seed: number): PuzzleVerse[] {
  const random = seededRandom(seed);
  return VERSE_POOLS.map((pool) =>
    parsePuzzleVerse(pool[Math.floor(random() * pool.length)]!)
  );
}
