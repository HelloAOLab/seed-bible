import { NO_LEADING_SPACE } from "@packages/seed-bible/seed-bible/managers/ChapterText";
import type { ChapterVerse } from "@packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";

/** A stretch of text that is all Jesus' words, or all not. */
export interface TextRun {
  text: string;
  wordsOfJesus: boolean;
}

/**
 * Punctuation that belongs to the word before it. Curly and straight quotes
 * count only when no word follows directly: Swedish opens a quote with the
 * same mark English closes one with.
 */
const STARTS_WITH_CLOSER = /^(?:[,.;:!?…)\]،؛؟۔।॥]|[”’"']+(?![\p{L}\p{N}]))/u;

/**
 * Punctuation that belongs to the word after it. A quote mark counts only at
 * the start of a word, because German closes a quote with the mark English
 * opens one with. Guillemets are left out: French puts a space inside them.
 */
const ENDS_WITH_OPENER = /(?:[([¿¡]|(?:^|[\s([¿¡“‘])[“”„‘’‚"'])$/u;

/** Dashes set tight against their words; some Bibles space them instead. */
const STARTS_WITH_TIGHT_DASH = /^—[^\s—]/u;
const ENDS_WITH_TIGHT_DASH = /[^\s—]—$/u;

/**
 * Whether two neighbouring parts of a verse need a space put between them. The
 * Bible API trims each part, so the space that was there has to be worked out.
 */
function needsSpaceBetween(text: string, next: string): boolean {
  return !(
    text === "" ||
    /\s$/u.test(text) ||
    /^\s/u.test(next) ||
    NO_LEADING_SPACE.test(next) ||
    STARTS_WITH_CLOSER.test(next) ||
    ENDS_WITH_OPENER.test(text) ||
    STARTS_WITH_TIGHT_DASH.test(next) ||
    ENDS_WITH_TIGHT_DASH.test(text)
  );
}

/**
 * The words in a verse's parts, split only where red lettering starts or
 * stops. Spacing inside a part is the translation's own (French sets a space
 * before "!" and ":"), so it's left as it is, unlike `extractContentText`,
 * which tidies it for search snippets.
 */
export function textRuns(parts: ChapterVerse["content"]): TextRun[] {
  const runs: TextRun[] = [];
  let textSoFar = "";
  for (const part of parts) {
    const isText = typeof part === "object" && "text" in part;
    const partText = isText ? part.text : typeof part === "string" ? part : "";
    const text = textSoFar === "" ? partText.trimStart() : partText;
    if (!text) {
      continue;
    }

    const added = needsSpaceBetween(textSoFar, text) ? ` ${text}` : text;
    textSoFar += added;

    const wordsOfJesus = isText && part.wordsOfJesus === true;
    const lastRun = runs[runs.length - 1];
    if (lastRun && lastRun.wordsOfJesus === wordsOfJesus) {
      lastRun.text += added;
    } else {
      runs.push({ text: added, wordsOfJesus });
    }
  }
  return runs;
}

/** A verse's words as one run of plain text. */
export function versePlainText(content: ChapterVerse["content"]): string {
  return textRuns(content)
    .map((run) => run.text)
    .join("")
    .trim();
}
