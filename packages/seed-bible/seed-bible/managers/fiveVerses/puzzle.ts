import { civilToDayNumber, type CivilDate } from "../civilDate";

/** One verse to find. */
export interface PuzzleVerse {
  bookId: string;
  chapter: number;
  verse: number;
}

export const VERSES_PER_DAY = 5;

/** The day the queue starts on: December 1, 2026. */
const QUEUE_START: CivilDate = { year: 2026, month: 12, day: 1 };

/**
 * The verses of each day in turn, easiest first; the last day is followed by
 * the first again. References only, so a day works in every translation.
 *
 * They come from the Free Use Bible API's verse of the day list
 * (`/api/d/verse-of-the-day/verses.json`), arranged ahead of time because the
 * list says nothing of how hard a verse is to place. Every day has five
 * different books, two or three of them from each testament, and no book has
 * the same place in the order more than once in four days, so that nothing can
 * be guessed from the days before. Verses with a near-identical twin elsewhere
 * (synoptic parallels, Psalm 18 and 2 Samuel 22, quotations) are left out,
 * since they have no single fair answer.
 *
 * Add new days at the end: a change further up changes days already played,
 * and so needs a new `SCORING_VERSION`.
 */
export const VERSE_QUEUE: readonly string[] = [
  "ISA.1:18 1CO.13:4 JHN.20:20 PSA.61:2 2PE.1:3",
  "LUK.15:7 GEN.28:15 ROM.12:21 HAB.2:3 TIT.2:11",
  "ACT.4:12 2PE.3:9 PSA.96:1 ISA.26:4 2CO.4:6",
  "JHN.14:1 ECC.4:9 1JN.4:9 PRO.11:25 PSA.103:14",
  "PSA.23:6 LUK.2:7 1CO.15:20 MAT.28:9 DAN.7:18",
  "MAL.3:10 ROM.8:37 1CH.28:20 JHN.6:37 JDG.6:12",
  "ISA.40:28 PRO.3:5 1PE.5:10 REV.7:9 COL.4:2",
  "NEH.8:10 1CO.13:7 PSA.90:2 HOS.6:6 2CO.4:15",
  "PSA.19:1 JER.32:17 ROM.15:13 1TI.1:15 HEB.12:11",
  "PHP.4:19 PSA.23:1 JOS.21:45 PRO.2:6 MRK.16:19",
  "JHN.16:33 1JN.1:9 PRO.15:13 2CO.6:2 PSA.138:3",
  "RUT.1:16 PRO.3:3 LUK.6:37 PSA.37:5 ROM.6:9",
  "PSA.139:14 MAT.5:8 HEB.13:5 EPH.4:3 ISA.51:12",
  "ISA.55:6 JOB.19:25 PSA.5:3 LUK.17:5 1CO.1:4",
  "ZEC.9:9 JAS.1:2 2TH.3:3 HOS.10:12 HEB.12:28",
  "JHN.11:25 PSA.103:1 PRO.10:9 COL.3:12 EPH.2:19",
  "MAT.28:19 PRO.17:22 LUK.6:36 PSA.4:8 ROM.13:12",
  "PSA.147:3 JER.29:11 HEB.6:19 DEU.8:3 2CO.9:15",
  "ISA.26:3 MAT.5:9 PSA.63:3 JHN.5:24 JUD.1:20",
  "GAL.6:9 PHP.1:6 ISA.58:11 1JN.1:7 PSA.47:1",
  "JHN.20:27 ROM.6:23 JOB.23:10 PRO.28:13 REV.2:10",
  "PSA.34:8 PRO.17:17 MAT.6:17 2CO.1:3 JHN.19:41",
  "HEB.11:1 GEN.3:19 JOL.2:26 ROM.5:3 JAS.5:13",
  "ISA.54:17 MAT.2:10 PSA.86:11 EXO.15:11 LUK.19:38",
  "NUM.6:24 JAS.1:22 TIT.3:5 2TI.4:18 PSA.37:3",
  "JHN.8:32 EPH.4:29 DAN.2:20 PSA.145:9 REV.14:13",
  "PSA.34:18 LUK.22:42 COL.3:14 JAS.4:10 ISA.12:3",
  "ROM.1:16 PRO.9:10 JHN.19:26 EPH.5:1 JON.2:9",
  "ISA.60:1 MAT.5:44 PSA.20:7 LAM.3:25 HEB.13:15",
  "LUK.1:31 ECC.3:11 PRO.15:22 JOB.42:2 ROM.8:11",
  "PSA.118:24 1PE.5:7 2CO.4:16 JHN.20:16 JOL.2:32",
  "JHN.10:11 JAS.4:8 MAL.3:1 ROM.6:4 PSA.143:10",
  "MRK.9:23 PSA.51:1 HEB.10:23 1JN.5:4 2SA.22:33",
  "MAT.28:20 SNG.8:7 PSA.25:4 1TH.4:14 ACT.1:3",
  "PSA.27:1 EZK.36:27 COL.1:13 EPH.6:18 PHM.1:7",
  "LUK.2:14 PRO.28:1 MAT.5:7 JER.10:23 HEB.4:14",
  "JHN.15:13 EPH.4:32 ROM.13:8 PSA.130:5 ISA.32:17",
  "1CO.6:20 JER.29:12 PHP.3:10 ISA.30:21 PSA.116:1",
  "PSA.127:1 2CH.7:14 LUK.24:31 2CO.5:20 1PE.1:8",
  "MIC.6:8 GEN.1:1 DAN.9:9 JHN.16:22 ROM.12:9",
  "ISA.43:2 MAT.28:6 2CO.10:5 LUK.1:45 HOS.14:4",
  "JHN.3:17 ROM.8:31 PSA.98:4 1CO.11:26 ISA.48:17",
  "PSA.37:4 PHP.2:3 JHN.19:17 PRO.29:25 HEB.10:22",
  "JER.17:14 GAL.5:22 LUK.2:32 PSA.126:5 COL.3:1",
  "HEB.13:8 GEN.18:14 2CH.20:15 JHN.14:16 JAS.3:17",
  "LUK.24:5 PRO.22:1 1CO.12:13 1CH.29:11 PSA.5:11",
  "ISA.53:5 1JN.4:18 PSA.34:4 REV.4:11 DEU.20:4",
  "PSA.103:12 ROM.8:28 JHN.15:16 MIC.7:18 1TH.5:5",
  "JHN.1:29 EPH.2:10 LUK.23:33 ISA.40:11 PRO.23:18",
  "1PE.4:8 ECC.3:1 1JN.3:18 PSA.40:1 HEB.13:2",
  "ACT.16:31 PRO.16:9 DAN.12:3 JHN.8:36 2CO.9:10",
  "ISA.43:1 MAT.5:4 PSA.119:89 EPH.1:7 3JN.1:4",
  "PSA.121:1 HEB.11:6 JHN.14:26 1SA.12:24 ROM.15:4",
  "JHN.1:12 REV.22:20 ISA.61:10 JAS.1:17 PSA.86:5",
  "2CO.12:9 ROM.12:1 PRO.10:12 ISA.60:3 JHN.12:13",
  "LUK.19:10 1TH.5:11 COL.1:17 JOL.2:12 PRO.20:24",
  "2TI.1:7 PRO.4:23 PSA.116:15 ACT.1:11 2JN.1:6",
  "PSA.30:5 1CO.10:31 LUK.24:34 EZK.34:26 ISA.40:5",
  "JHN.1:14 GAL.3:28 ACT.2:24 PRO.14:30 PSA.32:5",
  "COL.3:23 1JN.4:19 DEU.4:29 2KI.6:16 HEB.6:10",
  "JAS.5:16 JER.33:3 JHN.14:13 PSA.51:12 2CO.1:20",
  "EZR.7:10 GEN.22:14 PSA.3:3 HEB.4:15 ROM.14:19",
  "PSA.119:11 PRO.18:24 1PE.5:6 LUK.19:40 COL.2:15",
  "ISA.40:29 JOS.24:15 JAS.1:12 1CO.16:13 PSA.81:10",
  "JHN.13:14 COL.3:2 ROM.5:1 DEU.30:19 ISA.44:22",
  "2TI.4:7 LUK.23:43 1SA.2:2 HOS.6:3 EPH.1:3",
  "MAT.18:20 EXO.14:14 PSA.130:3 2CO.4:8 1TH.3:12",
  "PSA.119:105 PRO.22:6 ISA.30:18 PHP.2:14 HEB.13:7",
  "ISA.40:31 EPH.6:10 PRO.24:16 GAL.5:1 PSA.31:19",
  "JHN.14:27 PHP.1:21 1CO.1:18 PSA.95:6 ISA.46:4",
  "ROM.3:23 PSA.23:3 MIC.7:19 ISA.55:7 JHN.16:13",
  "REV.21:4 JHN.19:30 PSA.63:1 EPH.5:15 1KI.8:56",
  "PSA.121:3 PRO.11:2 ROM.12:18 COL.3:13 2CO.13:11",
  "ISA.43:18 EPH.3:20 LUK.2:20 JHN.1:9 PSA.116:7",
  "JHN.14:6 AMO.5:24 1PE.1:3 PSA.37:23 ROM.15:7",
  "JER.31:3 ISA.55:11 PHP.3:20 MRK.15:39 ZEC.2:10",
  "1CO.13:13 ROM.10:9 PSA.34:1 EPH.4:2 ISA.35:4",
  "PSA.46:1 PRO.31:25 ISA.25:8 2CO.4:18 JHN.20:1",
  "EST.4:14 DAN.3:17 JHN.4:14 PRO.19:21 EPH.1:18",
  "ROM.5:8 ZEC.4:6 MRK.16:6 REV.21:3 PSA.145:14",
  "ISA.55:8 PHP.4:6 1CO.15:57 PSA.143:8 2PE.3:18",
  "HEB.4:12 2CO.5:7 PSA.62:8 MAL.4:2 ISA.42:16",
  "PSA.139:23 REV.3:20 1JN.5:14 NAM.1:7 ROM.8:6",
  "JHN.1:5 PRO.27:17 HEB.13:16 ISA.54:10 JUD.1:24",
  "ECC.12:13 JOL.2:13 GAL.5:25 PHP.2:6 2TI.1:9",
  "ISA.52:7 JHN.10:27 PRO.12:25 1PE.2:24 PSA.73:24",
  "PRO.18:10 LUK.6:38 PSA.32:8 JHN.14:3 2TH.3:16",
  "MAT.2:2 ISA.64:8 1TH.5:24 PSA.9:9 1JN.5:11",
  "PSA.46:10 2TI.3:16 EXO.33:14 ROM.8:15 1PE.1:6",
  "JHN.6:35 MAT.1:21 ISA.65:24 JER.15:16 2CO.9:8",
  "ISA.41:10 ZEP.3:17 HEB.4:16 GAL.5:13 PSA.31:3",
  "GEN.50:20 LAM.3:22 PSA.37:7 1TI.6:6 COL.2:6",
  "PSA.91:1 LUK.2:10 PHP.3:13 JHN.13:1 2CH.15:7",
  "EXO.3:14 PRO.31:30 JHN.15:7 PSA.73:26 1TH.4:13",
  "1JN.4:7 ISA.6:8 ROM.5:5 1CO.15:3 HAG.2:9",
  "JHN.10:10 MAT.17:20 ACT.2:4 PRO.16:24 PSA.118:26",
  "ISA.9:6 2CO.9:7 PSA.107:9 COL.3:15 JHN.16:24",
  "PSA.56:3 ROM.10:17 MAT.27:59 ACT.17:28 PRO.3:27",
  "JOB.1:21 PRO.25:11 REV.5:12 MRK.11:25 ISA.41:13",
  "PRO.15:1 LUK.1:46 ROM.8:26 ISA.55:12 COL.4:6",
  "JHN.11:35 MRK.16:15 ACT.1:9 PRO.19:17 PSA.72:11",
  "ISA.49:15 MIC.5:2 PSA.28:7 JHN.6:68 ROM.13:11",
  "PSA.51:10 MAT.5:14 LAM.3:24 2CO.12:10 JHN.12:46",
  "ACT.2:38 1TI.6:12 ISA.43:25 RUT.2:12 LUK.24:50",
  "1SA.16:7 PSA.23:4 LEV.19:18 ROM.8:18 HEB.10:35",
  "JHN.15:5 JOS.1:8 ACT.3:19 REV.22:17 PSA.147:5",
  "JAS.1:5 PRO.13:20 PSA.27:4 1CO.15:58 ISA.60:2",
  "PSA.55:22 LUK.1:37 PHP.4:11 MIC.7:7 COL.1:12",
];

export function parseQueueDay(day: string): PuzzleVerse[] {
  return day.split(" ").map((reference) => {
    const [bookId, position] = reference.split(".") as [string, string];
    const [chapter, verse] = position.split(":").map(Number) as [
      number,
      number,
    ];
    return { bookId, chapter, verse };
  });
}

/** The five verses for a day, the same for everyone. */
export function puzzleForDate(date: CivilDate): PuzzleVerse[] {
  const day = civilToDayNumber(date) - civilToDayNumber(QUEUE_START);
  const length = VERSE_QUEUE.length;
  return parseQueueDay(VERSE_QUEUE[((day % length) + length) % length]!);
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

/**
 * Five verses for a round of practice, each from a day of its own so that
 * practising doesn't play a coming day through. Never the same book twice.
 */
export function puzzleForPractice(seed: number): PuzzleVerse[] {
  const random = seededRandom(seed);
  const puzzle: PuzzleVerse[] = [];
  while (puzzle.length < VERSES_PER_DAY) {
    const day = VERSE_QUEUE[Math.floor(random() * VERSE_QUEUE.length)]!;
    const verse = parseQueueDay(day)[puzzle.length]!;
    if (!puzzle.some(({ bookId }) => bookId === verse.bookId)) {
      puzzle.push(verse);
    }
  }
  return puzzle;
}
