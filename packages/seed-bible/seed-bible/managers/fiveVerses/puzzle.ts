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
 * different books, two or three of them from each testament. Verses with a
 * near-identical twin elsewhere (synoptic parallels, Psalm 18 and 2 Samuel 22)
 * are left out, since they have no single fair answer.
 *
 * Add new days at the end: a change further up changes days already played.
 */
export const VERSE_QUEUE: readonly string[] = [
  "JHN.10:11 PSA.23:4 ROM.5:1 PRO.28:13 HEB.13:15",
  "ISA.52:7 MAT.17:20 LUK.23:33 PSA.61:2 JOL.2:32",
  "JHN.8:32 PRO.18:24 PSA.116:15 ROM.6:4 2CO.9:15",
  "ISA.55:6 MAT.1:21 PSA.5:3 1CO.15:3 DEU.20:4",
  "JHN.1:14 PRO.22:1 2CO.4:16 PSA.4:8 ROM.8:11",
  "ISA.26:3 LUK.22:42 PHP.4:11 PSA.73:26 2SA.22:33",
  "JHN.15:13 PRO.3:3 PSA.130:3 ROM.8:18 COL.4:2",
  "ISA.43:18 LUK.1:46 DAN.9:9 EPH.1:7 HAG.2:9",
  "JHN.14:6 PSA.103:1 1CO.12:13 PRO.2:6 ROM.12:9",
  "ISA.9:6 MAT.5:44 LUK.6:37 HOS.6:3 JDG.6:12",
  "JHN.11:25 PSA.51:1 PRO.24:16 2CO.4:18 HEB.10:35",
  "ISA.41:10 ROM.6:23 DEU.4:29 LUK.1:45 PSA.143:10",
  "JHN.15:5 PRO.22:6 HEB.4:16 PSA.37:5 2CO.4:6",
  "ISA.49:15 MAT.5:4 ACT.1:9 MIC.7:18 EZR.7:10",
  "JHN.20:27 PSA.23:3 PRO.12:25 COL.3:15 ROM.14:19",
  "ISA.55:8 LUK.1:37 PSA.86:11 1JN.1:7 1KI.8:56",
  "JHN.16:33 PRO.4:23 ROM.12:18 JOB.42:2 HEB.12:28",
  "PSA.19:1 MAT.5:9 1PE.5:6 ISA.55:7 ZEC.2:10",
  "JHN.3:17 PRO.3:5 1SA.2:2 REV.4:11 EPH.2:19",
  "PSA.127:1 ROM.12:1 ISA.43:25 LUK.17:5 DAN.7:18",
  "JHN.14:1 PRO.16:9 MAT.5:7 JOL.2:12 1TH.4:13",
  "PSA.51:10 ROM.10:9 1CO.15:20 ISA.40:11 2CH.15:7",
  "JHN.1:29 PRO.28:1 PSA.119:89 EPH.4:2 JUD.1:24",
  "GEN.50:20 LUK.2:10 ISA.25:8 MRK.11:25 HOS.14:4",
  "MAT.28:20 PSA.23:1 JHN.15:7 PRO.19:17 COL.2:6",
  "ISA.1:18 LUK.2:7 ROM.15:13 JER.15:16 PSA.81:10",
  "JAS.5:16 PRO.27:17 EXO.33:14 JHN.14:16 2TH.3:16",
  "PSA.121:1 PHP.1:21 ISA.65:24 2CO.4:8 PRO.20:24",
  "JHN.14:27 JER.29:11 GAL.5:25 HAB.2:3 2PE.3:18",
  "PSA.34:18 MAT.28:6 PHP.3:13 PRO.11:25 ISA.32:17",
  "ROM.3:23 ECC.3:1 PSA.63:3 JHN.8:36 JAS.3:17",
  "ISA.43:1 EPH.4:32 PRO.10:9 COL.3:13 PSA.147:5",
  "1CO.13:13 JER.32:17 JHN.15:16 MAL.4:2 REV.2:10",
  "PSA.55:22 ROM.8:37 ACT.2:4 ISA.54:10 PRO.23:18",
  "JHN.13:14 GEN.1:1 JOS.21:45 JAS.4:10 LUK.19:38",
  "PSA.119:105 HEB.11:6 1CH.28:20 REV.21:3 ISA.51:12",
  "JAS.1:5 PRO.31:25 JHN.19:26 RUT.2:12 ROM.15:7",
  "PSA.118:24 1JN.4:19 HEB.6:19 LAM.3:25 ISA.12:3",
  "LUK.1:31 PRO.31:30 PSA.37:7 JHN.20:16 PHM.1:7",
  "ISA.40:28 MAT.5:8 2CH.20:15 EPH.5:15 PSA.116:1",
  "ACT.16:31 JOB.19:25 JHN.19:17 2KI.6:16 MRK.16:19",
  "PSA.23:6 REV.3:20 LUK.2:20 EZK.34:26 ISA.60:2",
  "JHN.11:35 ZEC.4:6 LEV.19:18 1CO.16:13 1JN.5:11",
  "PSA.139:14 MRK.16:15 ISA.30:18 1TI.6:6 PRO.3:27",
  "PHP.4:19 JOS.1:8 JHN.14:13 NAM.1:7 TIT.2:11",
  "PSA.147:3 2CO.5:7 ROM.12:21 PRO.16:24 ISA.35:4",
  "GAL.6:9 AMO.5:24 PSA.20:7 JHN.1:9 1PE.1:8",
  "ISA.53:5 1CO.13:7 PSA.90:2 1TH.4:14 ACT.1:3",
  "2TI.4:7 2CH.7:14 JHN.20:20 PSA.95:6 2CO.9:8",
  "EXO.3:14 1PE.5:7 ACT.3:19 PSA.40:1 ISA.40:5",
  "LUK.24:5 JOL.2:13 PSA.107:9 JHN.13:1 2TI.1:9",
  "MIC.6:8 ROM.8:31 ISA.58:11 1JN.5:4 PSA.138:3",
  "MAT.18:20 DAN.3:17 JHN.4:14 DEU.8:3 1CO.1:4",
  "PSA.46:10 EPH.3:20 2TH.3:3 PRO.29:25 ISA.42:16",
  "JHN.1:12 ZEP.3:17 DAN.12:3 2CO.6:2 HEB.4:14",
  "PSA.34:8 JAS.1:2 PRO.10:12 MAT.28:9 ISA.44:22",
  "COL.3:23 LAM.3:22 1PE.1:3 HOS.10:12 JHN.19:41",
  "PSA.56:3 LUK.6:38 PHP.3:20 MIC.7:7 ISA.41:13",
  "HEB.11:1 1SA.16:7 PSA.96:1 COL.3:12 JHN.16:24",
  "NUM.6:24 PHP.1:6 PSA.34:1 LUK.19:40 ISA.48:17",
  "1TI.6:12 JER.33:3 HEB.10:23 PSA.37:23 COL.2:15",
  "MAL.3:10 JHN.10:27 ROM.13:8 ISA.55:12 PSA.5:11",
  "1JN.4:7 EZK.36:27 PSA.3:3 MRK.15:39 3JN.1:4",
  "PRO.15:1 ROM.10:17 PSA.27:4 2TI.4:18 ISA.46:4",
  "MAT.28:19 NEH.8:10 TIT.3:5 JER.10:23 JHN.20:1",
  "PSA.139:23 2CO.9:7 1CO.15:57 PRO.19:21 ROM.13:11",
  "ACT.2:38 RUT.1:16 LAM.3:24 JHN.6:37 HEB.12:11",
  "PSA.30:5 1TH.5:11 JOL.2:26 EPH.6:18 2JN.1:6",
  "REV.21:4 SNG.8:7 1JN.4:9 1SA.12:24 2CO.13:11",
  "PSA.103:12 GAL.5:22 LUK.24:34 EXO.15:11 1TH.5:5",
  "1CO.6:20 ISA.64:8 PSA.63:1 REV.22:17 EPH.1:18",
  "JON.2:9 JAS.1:22 JOB.23:10 GAL.5:13 PSA.31:3",
  "LUK.15:7 PRO.25:11 JHN.14:26 ISA.26:4 ROM.15:4",
  "EST.4:14 EPH.6:10 1CO.1:18 PSA.9:9 COL.4:6",
  "JHN.10:10 GEN.3:19 MAL.3:1 2CO.12:10 HEB.10:22",
  "PSA.27:1 PHP.4:6 MIC.7:19 ROM.5:3 REV.14:13",
  "2PE.3:9 ECC.4:9 COL.3:14 1CH.29:11 JHN.16:13",
  "PSA.46:1 MAT.2:10 PHP.3:10 ISA.60:3 2CO.9:10",
  "ROM.5:8 PRO.11:2 PSA.98:4 HEB.4:15 JAS.5:13",
  "ISA.43:2 2TI.3:16 PSA.62:8 ACT.1:11 JUD.1:20",
  "1PE.4:8 PRO.17:17 MAT.27:59 HOS.6:6 ROM.6:9",
  "PSA.37:4 JHN.19:30 JAS.1:12 DEU.30:19 HEB.13:7",
  "MRK.9:23 ISA.55:11 PRO.15:13 EPH.4:3 2PE.1:3",
  "PSA.121:3 1JN.1:9 DAN.2:20 JHN.16:22 1PE.1:6",
  "LUK.2:14 GEN.18:14 ROM.8:26 PSA.130:5 2CO.4:15",
  "JER.31:3 EPH.2:10 1JN.3:18 PSA.145:9 JHN.12:13",
  "HEB.13:8 ISA.6:8 PSA.32:8 1PE.2:24 LUK.24:50",
  "ECC.12:13 MAT.5:14 PSA.34:4 2CO.1:3 COL.3:1",
  "ROM.1:16 PRO.13:20 LUK.6:36 PSA.51:12 1TH.3:12",
  "ISA.54:17 1CO.10:31 REV.5:12 PSA.126:5 EPH.1:3",
  "ACT.4:12 EXO.14:14 PRO.15:22 JHN.5:24 HEB.8:12",
  "PSA.91:1 REV.22:20 ISA.61:10 PHP.2:6 ROM.8:6",
  "JHN.1:5 MIC.5:2 COL.1:13 PRO.14:30 2CO.1:20",
  "PSA.119:11 GAL.3:28 ACT.2:24 ISA.30:21 ROM.13:12",
  "2CO.12:9 JOS.24:15 PSA.25:4 1CO.11:26 COL.1:12",
  "JOB.1:21 LUK.23:43 PSA.28:7 GAL.5:1 JHN.12:46",
  "COL.3:2 JER.29:12 ROM.5:5 PSA.143:8 HEB.6:10",
  "ZEC.9:9 JAS.4:8 MRK.16:6 1TI.1:15 PSA.32:5",
  "MAT.2:2 PRO.17:22 HEB.13:16 EPH.5:1 PSA.37:3",
  "ISA.40:31 PHP.2:3 LUK.24:31 JHN.6:68 PSA.103:14",
  "HEB.4:12 GEN.22:14 1PE.5:10 2CO.5:20 PSA.116:7",
  "ISA.60:1 1JN.4:18 1TH.5:24 1CO.15:58 PSA.31:19",
  "JHN.6:35 PRO.9:10 MAT.6:17 PHP.2:14 PSA.72:11",
  "JER.17:14 1CO.13:4 COL.1:17 REV.7:9 PSA.118:26",
  "LUK.6:31 ECC.3:11 1JN.5:14 JHN.14:3 PSA.86:5",
  "ISA.40:29 ROM.8:28 HEB.13:5 JAS.1:17 PSA.73:24",
  "2TI.1:7 GEN.28:15 LUK.2:32 ACT.17:28 PSA.145:14",
  "PRO.18:10 EPH.4:29 2CO.10:5 ROM.8:15 PSA.47:1",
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
