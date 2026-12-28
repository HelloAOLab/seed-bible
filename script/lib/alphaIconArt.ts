/**
 * The "ALPHA" band that marks alpha's app icons, shared by the web icons
 * (`script/generate-alpha-icons.ts`) and the native apps'
 * (`mobile/scripts/`), so an alpha install looks the same everywhere.
 *
 * Everything is placed on a 512 × 512 square. Phones may crop an icon to a
 * circle, so the mark and the letters stay inside the middle 80%, which is
 * never cropped. The letters are drawn as lines rather than text so the result
 * doesn't depend on the fonts installed.
 */
import {
  SEED_BIBLE_ICON_HEIGHT,
  SEED_BIBLE_ICON_PATH,
  SEED_BIBLE_ICON_WIDTH,
} from "../../packages/seed-bible/seed-bible/components/seedBibleIconShape";

export const ALPHA_ICON_SIZE = 512;
export const ALPHA_BAND_TOP = 336;
/** LIGHT_THEME's primaryColor in ThemeManager.tsx. */
export const ALPHA_BAND_COLOR = "#e07b4c";
export const ALPHA_LETTER_STROKE = 10;

const MARK_WIDTH = 290;
const MARK_CENTER_Y = 214;
const MARK_SCALE = MARK_WIDTH / SEED_BIBLE_ICON_WIDTH;

/** Where the Seed Bible mark goes: scale first, then translate. */
export const ALPHA_MARK = {
  scale: MARK_SCALE,
  translateX: (ALPHA_ICON_SIZE - MARK_WIDTH) / 2,
  translateY: MARK_CENTER_Y - (SEED_BIBLE_ICON_HEIGHT * MARK_SCALE) / 2,
};

const WORD = [..."ALPHA"];
const LETTER_WIDTH = 38;
const LETTER_HEIGHT = 48;
const LETTER_GAP = 18;
const LETTERS_TOP = 366;

type LineCommand =
  | ["M" | "L", x: number, y: number]
  /** A clockwise arc of the given radius, ending at x, y. */
  | ["A", radius: number, x: number, y: number];

/** Each letter as lines in a 1 × 1 box. */
const LETTER_LINES: Record<string, LineCommand[]> = {
  A: [
    ["M", 0, 1],
    ["L", 0.5, 0],
    ["L", 1, 1],
    ["M", 0.2, 0.66],
    ["L", 0.8, 0.66],
  ],
  L: [
    ["M", 0.1, 0],
    ["L", 0.1, 1],
    ["L", 0.95, 1],
  ],
  P: [
    ["M", 0.1, 1],
    ["L", 0.1, 0],
    ["L", 0.6, 0],
    ["A", 0.29, 0.6, 0.58],
    ["L", 0.1, 0.58],
  ],
  H: [
    ["M", 0.08, 0],
    ["L", 0.08, 1],
    ["M", 0.92, 0],
    ["L", 0.92, 1],
    ["M", 0.08, 0.5],
    ["L", 0.92, 0.5],
  ],
};

const round = (value: number) => Math.round(value * 1000) / 1000;

/** The word as one path, to be stroked `ALPHA_LETTER_STROKE` wide. */
export const ALPHA_LETTERS_PATH = WORD.flatMap((letter, i) => {
  const wordWidth = WORD.length * (LETTER_WIDTH + LETTER_GAP) - LETTER_GAP;
  const left =
    (ALPHA_ICON_SIZE - wordWidth) / 2 + i * (LETTER_WIDTH + LETTER_GAP);
  const point = (x: number, y: number) =>
    `${round(left + x * LETTER_WIDTH)},${round(LETTERS_TOP + y * LETTER_HEIGHT)}`;
  return LETTER_LINES[letter]!.map((command) => {
    if (command[0] === "A") {
      const [, radius, x, y] = command;
      return `A${round(radius * LETTER_WIDTH)},${round(radius * LETTER_HEIGHT)} 0 0 1 ${point(x, y)}`;
    }
    const [name, x, y] = command;
    return `${name}${point(x, y)}`;
  });
}).join(" ");

/**
 * An SVG of the alpha icon at `size` pixels square, on white with an orange
 * band unless told otherwise.
 */
export function alphaIconSvg(options: {
  size: number;
  /** Null leaves the background transparent. */
  background?: string | null;
  markColor: string;
  bandColor?: string;
  /** "cutout" leaves the letters as holes in the band. */
  letters?: "white" | "cutout";
  shape?: "square" | "rounded" | "circle";
}): string {
  const {
    size,
    background = "#ffffff",
    markColor,
    bandColor = ALPHA_BAND_COLOR,
    letters = "white",
    shape = "square",
  } = options;
  const S = ALPHA_ICON_SIZE;
  const radius = { square: 0, rounded: S * 0.18, circle: S / 2 }[shape];
  const word = (stroke: string) =>
    `<path fill="none" stroke="${stroke}" stroke-width="${ALPHA_LETTER_STROKE}" stroke-linecap="round" stroke-linejoin="round" d="${ALPHA_LETTERS_PATH}" />`;
  const cutout = letters === "cutout";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${S} ${S}">
    <defs>
      <clipPath id="shape"><rect width="${S}" height="${S}" rx="${radius}" /></clipPath>
      <mask id="letters" maskUnits="userSpaceOnUse" x="0" y="0" width="${S}" height="${S}"><rect width="${S}" height="${S}" fill="#ffffff" />${word("#000000")}</mask>
    </defs>
    <g${radius ? ' clip-path="url(#shape)"' : ""}>
      ${background ? `<rect width="${S}" height="${S}" fill="${background}" />` : ""}
      <path transform="translate(${ALPHA_MARK.translateX} ${ALPHA_MARK.translateY}) scale(${ALPHA_MARK.scale})" fill="${markColor}" d="${SEED_BIBLE_ICON_PATH}" />
      <rect y="${ALPHA_BAND_TOP}" width="${S}" height="${S - ALPHA_BAND_TOP}" fill="${bandColor}"${cutout ? ' mask="url(#letters)"' : ""} />
      ${cutout ? "" : word("#ffffff")}
    </g>
  </svg>`;
}
