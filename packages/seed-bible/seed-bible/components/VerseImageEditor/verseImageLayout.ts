/**
 * Where everything goes on a verse image: wrapping and shrinking the text so
 * it never runs off, and how much to dim a background so the text stays
 * readable. Kept free of the canvas (text widths come from a callback) so it
 * can be tested without one.
 */
import {
  getGraphemeSegmenter,
  getWordSegmenter,
} from "../../managers/ChapterText";
import type { Rgb } from "../ColorPicker/color";

/** What goes on the image, read from the selection when Share is pressed. */
export interface VerseImagePassage {
  text: string;
  /** For example "Psalms 23:1 BSB". */
  reference: string;
  textDirection: "ltr" | "rtl";
  /** Who to credit for the translation, or null when none is needed. */
  credit: string | null;
  /** Without an extension, for example "PSA-23-1". */
  fileName: string;
}

export type VerseImageShape = "square" | "portrait" | "tall";
export type VerseImageTextSize = "small" | "medium" | "large";
export type VerseImageAlign = "left" | "center" | "right";
/** The color of the text; the background is dimmed the opposite way. */
export type VerseImageTone = "light" | "dark";

/** Width of `text` in pixels when drawn at `fontSize`. */
export type MeasureText = (text: string, fontSize: number) => number;

export const VERSE_IMAGE_SIZES: Record<
  VerseImageShape,
  { width: number; height: number; marginY: number }
> = {
  square: { width: 1080, height: 1080, marginY: 80 },
  portrait: { width: 1080, height: 1350, marginY: 96 },
  // Stories and status draw their own buttons over the top and bottom.
  tall: { width: 1080, height: 1920, marginY: 240 },
};

const MARGIN_X = 96;
const LINE_HEIGHT = 1.4;
const PREFERRED_TEXT_SIZE: Record<VerseImageTextSize, number> = {
  small: 48,
  medium: 64,
  large: 88,
};
/** Any smaller and it can't be read on a phone, where the image is a third of its size. */
export const MIN_TEXT_SIZE = 30;
const REFERENCE_SIZE = 38;
const MIN_REFERENCE_SIZE = 24;
const REFERENCE_GAP = 36;
const FOOTER_SIZE = 22;
const MIN_FOOTER_SIZE = 18;
const FOOTER_MAX_LINES = 5;
const FOOTER_GAP = 40;
const ELLIPSIS = "…";

/** Scripts written without spaces, where a line can break inside a "word". */
const SPACELESS_SCRIPT =
  /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}\p{sc=Tibetan}]/u;
const OPENING_PUNCTUATION = /^[\p{Ps}\p{Pi}]+$/u;
const CLOSING_PUNCTUATION = /^[\p{Pe}\p{Pf}\p{Po}]+$/u;
const PUNCTUATION = /^\p{P}+$/u;
/** A long dash that joins two words, as in "steadfastness—righteousness". */
const JOINING_DASH = /(.\u2014)(?=[\p{L}\p{N}\p{Pi}\p{Ps}])/gu;
/** Unicode's invisible mark for "a line can break here". */
const ZERO_WIDTH_SPACE = "\u200b";
/** Any space except the ones that forbid a line break. */
const BREAKING_SPACES = /[^\S\u00a0\u2007\u202f\ufeff]+/;

interface Piece {
  text: string;
  spaceBefore: boolean;
}

/** The smallest parts a line may break between. */
function splitPieces(text: string): Piece[] {
  const pieces: Piece[] = [];
  // French sets punctuation apart with spaces ("« Suis-moi »"), so a mark can
  // be a word of its own that still has to stay with its neighbor.
  let openingWord = "";
  for (const word of text.trim().split(BREAKING_SPACES)) {
    if (!word) continue;
    if (!SPACELESS_SCRIPT.test(word)) {
      const previous = pieces[pieces.length - 1];
      if (OPENING_PUNCTUATION.test(word)) {
        openingWord += `${word} `;
      } else if (CLOSING_PUNCTUATION.test(word) && !openingWord && previous) {
        previous.text += ` ${word}`;
      } else {
        // Marked first because older Safari can't split after a match.
        const parts = word
          .replace(JOINING_DASH, `$1${ZERO_WIDTH_SPACE}`)
          .split(ZERO_WIDTH_SPACE)
          .filter(Boolean);
        parts.forEach((part, index) => {
          pieces.push(
            index === 0
              ? { text: openingWord + part, spaceBefore: true }
              : { text: part, spaceBefore: false }
          );
        });
        openingWord = "";
      }
      continue;
    }
    let spaceBefore = true;
    let opening = openingWord;
    openingWord = "";
    for (const { segment } of getWordSegmenter().segment(word)) {
      const previous = pieces[pieces.length - 1];
      if (OPENING_PUNCTUATION.test(segment)) {
        // Must not be left behind at the end of a line.
        opening += segment;
      } else if (
        PUNCTUATION.test(segment) &&
        !opening &&
        !spaceBefore &&
        previous
      ) {
        // Must not start a line.
        previous.text += segment;
      } else {
        pieces.push({ text: opening + segment, spaceBefore });
        opening = "";
        spaceBefore = false;
      }
    }
    if (opening) pieces.push({ text: opening, spaceBefore });
  }
  if (openingWord) {
    pieces.push({ text: openingWord.trimEnd(), spaceBefore: true });
  }
  return pieces;
}

/** Breaks `text` into lines no wider than `maxWidth`. */
export function wrapText(
  text: string,
  maxWidth: number,
  measure: (text: string) => number
): string[] {
  const lines: string[] = [];
  let line = "";
  const add = (piece: string, separator: string) => {
    const candidate = line ? `${line}${separator}${piece}` : piece;
    if (measure(candidate) <= maxWidth) {
      line = candidate;
      return true;
    }
    return false;
  };

  for (const piece of splitPieces(text)) {
    if (add(piece.text, piece.spaceBefore ? " " : "")) continue;
    if (line) lines.push(line);
    line = "";
    if (add(piece.text, "")) continue;
    // One word wider than the whole line: break it wherever it has to.
    for (const { segment } of getGraphemeSegmenter().segment(piece.text)) {
      if (add(segment, "")) continue;
      if (line) lines.push(line);
      line = segment;
    }
  }
  if (line) lines.push(line);
  return lines;
}

export interface FittedText {
  fontSize: number;
  lines: string[];
  /** False when it's too long even at the smallest size, and was cut short. */
  fits: boolean;
}

/** The largest size, from `maxSize` down to `minSize`, that fits the box. */
export function fitText(
  text: string,
  box: {
    maxWidth: number;
    maxHeight: number;
    maxSize: number;
    minSize: number;
    measure: MeasureText;
  }
): FittedText {
  const { maxWidth, maxHeight, maxSize, minSize, measure } = box;
  const wrapAt = (size: number) =>
    wrapText(text, maxWidth, (part) => measure(part, size));
  const pieces = splitPieces(text);
  const hasWholeWords = (size: number) =>
    pieces.every((piece) => measure(piece.text, size) <= maxWidth);
  // Smaller text beats a word cut in two, unless a word is too wide at any size.
  const keepsWords = hasWholeWords(minSize);
  const fitsAt = (size: number, lines: string[]) =>
    lines.length * size * LINE_HEIGHT <= maxHeight &&
    (!keepsWords || hasWholeWords(size));

  let best: FittedText | null = null;
  let low = minSize;
  let high = maxSize;
  // Tried first because most verses fit at the size that was asked for.
  let size = maxSize;
  while (low <= high) {
    const lines = wrapAt(size);
    if (fitsAt(size, lines)) {
      best = { fontSize: size, lines, fits: true };
      low = size + 1;
    } else {
      high = size - 1;
    }
    size = Math.floor((low + high) / 2);
  }
  if (best) return best;

  const lines = wrapAt(minSize).slice(
    0,
    Math.max(1, Math.floor(maxHeight / (minSize * LINE_HEIGHT)))
  );
  const last = [
    ...getGraphemeSegmenter().segment(lines[lines.length - 1] ?? ""),
  ].map(({ segment }) => segment);
  while (
    last.length > 0 &&
    measure(last.join("").trimEnd() + ELLIPSIS, minSize) > maxWidth
  ) {
    last.pop();
  }
  lines[Math.max(0, lines.length - 1)] = last.join("").trimEnd() + ELLIPSIS;
  return { fontSize: minSize, lines, fits: false };
}

/**
 * The credit in up to `FOOTER_MAX_LINES` lines, or as many as it takes. It's
 * never cut short, since a license can ask for all of it: the verse makes room.
 */
function fitCredit(
  credit: string,
  maxWidth: number,
  measure: MeasureText
): Pick<FittedText, "fontSize" | "lines"> {
  const fitted = fitText(credit, {
    maxWidth,
    maxHeight: FOOTER_SIZE * LINE_HEIGHT * FOOTER_MAX_LINES,
    maxSize: FOOTER_SIZE,
    minSize: MIN_FOOTER_SIZE,
    measure,
  });
  if (fitted.fits) return fitted;
  return {
    fontSize: MIN_FOOTER_SIZE,
    lines: wrapText(credit, maxWidth, (part) => measure(part, MIN_FOOTER_SIZE)),
  };
}

export interface VerseImageBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface VerseImageTextBlock {
  fontSize: number;
  align: VerseImageAlign;
  direction: "ltr" | "rtl";
  /** `y` is each line's baseline, and `box` is the area it covers. */
  lines: { text: string; x: number; y: number; box: VerseImageBox }[];
}

export interface VerseImageLayout {
  width: number;
  height: number;
  /** False when the passage is too long for one image. */
  fits: boolean;
  text: VerseImageTextBlock;
  reference: VerseImageTextBlock;
  credit: VerseImageTextBlock | null;
  siteMark: VerseImageTextBlock | null;
}

const RTL_LETTER =
  /[\p{sc=Hebrew}\p{sc=Arabic}\p{sc=Syriac}\p{sc=Thaana}\p{sc=Nko}\p{sc=Adlam}]/u;

/** The direction of a line that may not be in the translation's language. */
function directionOf(text: string): "ltr" | "rtl" {
  const firstLetter = /\p{L}/u.exec(text)?.[0];
  return firstLetter && RTL_LETTER.test(firstLetter) ? "rtl" : "ltr";
}

export function layoutVerseImage(options: {
  passage: VerseImagePassage;
  shape: VerseImageShape;
  textSize: VerseImageTextSize;
  align: VerseImageAlign;
  /** A site name for the corner, or null for none. */
  siteMark: string | null;
  measure: MeasureText;
  /** Measures the credit and the site name, which have their own font. */
  measureFooter: MeasureText;
}): VerseImageLayout {
  const { passage, align, measure, measureFooter } = options;
  const { width, height, marginY } = VERSE_IMAGE_SIZES[options.shape];
  const innerWidth = width - MARGIN_X * 2;
  const isRtl = passage.textDirection === "rtl";

  const block = (
    fitted: Pick<FittedText, "fontSize" | "lines">,
    top: number,
    side: VerseImageAlign,
    direction: "ltr" | "rtl",
    measureLine: MeasureText
  ): VerseImageTextBlock => ({
    fontSize: fitted.fontSize,
    align: side,
    direction,
    lines: fitted.lines.map((text, index) => {
      const lineWidth = measureLine(text, fitted.fontSize);
      const lineHeight = fitted.fontSize * LINE_HEIGHT;
      const lineTop = top + index * lineHeight;
      const [x, left] =
        side === "left"
          ? [MARGIN_X, MARGIN_X]
          : side === "right"
            ? [width - MARGIN_X, width - MARGIN_X - lineWidth]
            : [width / 2, (width - lineWidth) / 2];
      return {
        text,
        x,
        // Letters sit in the middle of the line's height, with the baseline a
        // third of the letter size below the middle.
        y: Math.round(lineTop + lineHeight / 2 + fitted.fontSize / 3),
        box: { left, top: lineTop, width: lineWidth, height: lineHeight },
      };
    }),
  });
  const heightOf = (fitted: Pick<FittedText, "fontSize" | "lines">) =>
    fitted.lines.length * fitted.fontSize * LINE_HEIGHT;

  // Footer: the credit where the text starts, the site name opposite.
  const mark = options.siteMark
    ? fitText(options.siteMark, {
        maxWidth: innerWidth / 2,
        maxHeight: FOOTER_SIZE * LINE_HEIGHT,
        maxSize: FOOTER_SIZE,
        minSize: MIN_FOOTER_SIZE,
        measure: measureFooter,
      })
    : null;
  const markWidth = mark ? measureFooter(mark.lines[0]!, mark.fontSize) : 0;
  const credit = passage.credit
    ? fitCredit(
        passage.credit,
        innerWidth - (mark ? markWidth + FOOTER_GAP : 0),
        measureFooter
      )
    : null;
  const footerHeight = Math.max(
    mark ? heightOf(mark) : 0,
    credit ? heightOf(credit) : 0
  );
  const footerBottom = height - marginY;

  const areaHeight =
    height - marginY * 2 - (footerHeight ? footerHeight + FOOTER_GAP : 0);
  const reference = fitText(passage.reference, {
    maxWidth: innerWidth,
    maxHeight: REFERENCE_SIZE * LINE_HEIGHT * 2,
    maxSize: REFERENCE_SIZE,
    minSize: MIN_REFERENCE_SIZE,
    measure,
  });
  const referenceHeight = heightOf(reference);
  const text = fitText(passage.text, {
    maxWidth: innerWidth,
    maxHeight: areaHeight - referenceHeight - REFERENCE_GAP,
    maxSize: PREFERRED_TEXT_SIZE[options.textSize],
    minSize: MIN_TEXT_SIZE,
    measure,
  });
  const textHeight = heightOf(text);
  const top =
    marginY + (areaHeight - textHeight - REFERENCE_GAP - referenceHeight) / 2;

  return {
    width,
    height,
    fits: text.fits,
    text: block(text, top, align, passage.textDirection, measure),
    reference: block(
      reference,
      top + textHeight + REFERENCE_GAP,
      align,
      passage.textDirection,
      measure
    ),
    credit: credit
      ? block(
          credit,
          footerBottom - heightOf(credit),
          isRtl ? "right" : "left",
          directionOf(passage.credit!),
          measureFooter
        )
      : null,
    siteMark: mark
      ? block(
          mark,
          footerBottom - heightOf(mark),
          isRtl ? "left" : "right",
          "ltr",
          measureFooter
        )
      : null,
  };
}

export const TEXT_RGB: Record<VerseImageTone, Rgb> = {
  light: { r: 255, g: 255, b: 255 },
  dark: { r: 28, g: 28, b: 28 },
};
/** WCAG's 4.5:1, and a little over it because drawing rounds the colors. */
const MIN_CONTRAST = 4.6;
/** The share of the spots behind a line that must reach that contrast. */
const READABLE_SHARE = 0.9;
/** More steps than this make no difference to an 8-bit color. */
const DIM_STEPS = 256;

/** How much light a color channel gives off; WCAG's contrast is a ratio of it. */
const LINEAR_LIGHT = Float64Array.from({ length: 256 }, (_, value) => {
  const share = value / 255;
  return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
});

function luminance(r: number, g: number, b: number): number {
  return (
    0.2126 * LINEAR_LIGHT[Math.round(r)]! +
    0.7152 * LINEAR_LIGHT[Math.round(g)]! +
    0.0722 * LINEAR_LIGHT[Math.round(b)]!
  );
}

/**
 * How strong a black (behind light text) or white (behind dark text) layer
 * the background needs, 0 to 1. `areas` has the colors behind each line of
 * text. Every line has to be readable by itself: judging the picture as a
 * whole would let a bright cloud swallow one line of a dark sky.
 */
export function dimStrength(
  areas: readonly (readonly Rgb[])[],
  tone: VerseImageTone
): number {
  const { r, g, b } = TEXT_RGB[tone];
  const text = luminance(r, g, b) + 0.05;
  const layer = tone === "light" ? 0 : 255;
  const isReadable = (dim: number) => {
    const blend = (channel: number) => channel + (layer - channel) * dim;
    return areas.every((spots) => {
      let unreadable = 0;
      for (const spot of spots) {
        const behind =
          luminance(blend(spot.r), blend(spot.g), blend(spot.b)) + 0.05;
        const contrast = Math.max(text, behind) / Math.min(text, behind);
        if (contrast < MIN_CONTRAST) unreadable++;
      }
      return unreadable <= spots.length * (1 - READABLE_SHARE);
    });
  };

  if (isReadable(0)) return 0;
  let tooWeak = 0;
  let enough = DIM_STEPS;
  while (enough - tooWeak > 1) {
    const middle = Math.floor((tooWeak + enough) / 2);
    if (isReadable(middle / DIM_STEPS)) enough = middle;
    else tooWeak = middle;
  }
  return enough / DIM_STEPS;
}
