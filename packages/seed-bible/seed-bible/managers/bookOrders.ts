import type { BookOrientation } from "./SettingsManager";

const NEW_TESTAMENT =
  "MAT MRK LUK JHN ACT ROM 1CO 2CO GAL EPH PHP COL 1TH 2TH 1TI 2TI TIT PHM HEB JAS 1PE 2PE 1JN 2JN 3JN JUD REV";

const groups = <Id extends string>(list: Record<Id, string>) =>
  (Object.entries(list) as [Id, string][]).map(([id, books]) => ({
    id,
    books: books.split(" "),
  }));

/**
 * The Bible's books in each order a reader can choose, on shelves of about the
 * same length, so sections run on from one to the next. Both hold the same 66 books: ones the Tanakh counts
 * together (such as 1 and 2 Kings) stay apart, since translations keep them so.
 */
export const BOOK_ORDERS = {
  traditional: groups({
    "law-history":
      "GEN EXO LEV NUM DEU JOS JDG RUT 1SA 2SA 1KI 2KI 1CH 2CH EZR NEH EST",
    "wisdom-prophets":
      "JOB PSA PRO ECC SNG ISA JER LAM EZK DAN HOS JOL AMO OBA JON MIC NAM HAB ZEP HAG ZEC MAL",
    "new-testament": NEW_TESTAMENT,
  }),
  tanakh: groups({
    "torah-prophets": "GEN EXO LEV NUM DEU JOS JDG 1SA 2SA 1KI 2KI ISA JER EZK",
    "twelve-writings":
      "HOS JOL AMO OBA JON MIC NAM HAB ZEP HAG ZEC MAL PSA PRO JOB SNG RUT LAM ECC EST DAN EZR NEH 1CH 2CH",
    "new-testament": NEW_TESTAMENT,
  }),
} satisfies Record<BookOrientation, unknown>;
