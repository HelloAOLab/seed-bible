/**
 * Draws the app icons alpha.seedbible.org installs with: the Seed Bible icon
 * over an "ALPHA" band, so it can be told apart from production's on a home
 * screen. Run after changing the icon's shape:
 *
 *   pnpm tsx script/generate-alpha-icons.ts
 *
 * Phones may crop an icon to a circle, so the mark and the letters stay inside
 * the middle 80%, which is never cropped. The letters are drawn as lines
 * rather than text so the result doesn't depend on the fonts installed.
 */
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import {
  SEED_BIBLE_ICON_HEIGHT,
  SEED_BIBLE_ICON_PATH,
  SEED_BIBLE_ICON_WIDTH,
} from "../packages/seed-bible/seed-bible/components/seedBibleIconShape";

const OUT_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../standalone/img/alpha"
);

const SIZE = 512;
const MARK_WIDTH = 290;
const MARK_CENTER_Y = 214;
const BAND_TOP = 336;
/** LIGHT_THEME's primaryColor in ThemeManager.tsx. */
const BAND_COLOR = "#e07b4c";

const LETTER_WIDTH = 38;
const LETTER_HEIGHT = 48;
const LETTER_GAP = 18;
const LETTERS_TOP = 366;

/** Each letter as line paths in a 1 × 1 box. */
const LETTER_LINES: Record<string, string> = {
  A: "M0 1 L.5 0 L1 1 M.2 .66 L.8 .66",
  L: "M.1 0 L.1 1 L.95 1",
  P: "M.1 1 L.1 0 L.6 0 A.29 .29 0 0 1 .6 .58 L.1 .58",
  H: "M.08 0 L.08 1 M.92 0 L.92 1 M.08 .5 L.92 .5",
};

function iconSvg(): string {
  const scale = MARK_WIDTH / SEED_BIBLE_ICON_WIDTH;
  const markX = (SIZE - MARK_WIDTH) / 2;
  const markY = MARK_CENTER_Y - (SEED_BIBLE_ICON_HEIGHT * scale) / 2;
  const word = [..."ALPHA"];
  const wordWidth = word.length * LETTER_WIDTH + (word.length - 1) * LETTER_GAP;
  const letters = word
    .map((letter, i) => {
      const x = (SIZE - wordWidth) / 2 + i * (LETTER_WIDTH + LETTER_GAP);
      return `<path transform="translate(${x} ${LETTERS_TOP}) scale(${LETTER_WIDTH} ${LETTER_HEIGHT})" d="${LETTER_LINES[letter]}" vector-effect="non-scaling-stroke" />`;
    })
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">
    <rect width="${SIZE}" height="${SIZE}" fill="#ffffff" />
    <path transform="translate(${markX} ${markY}) scale(${scale})" fill="#191919" d="${SEED_BIBLE_ICON_PATH}" />
    <rect y="${BAND_TOP}" width="${SIZE}" height="${SIZE - BAND_TOP}" fill="${BAND_COLOR}" />
    <g fill="none" stroke="#ffffff" stroke-width="10" stroke-linecap="round" stroke-linejoin="round">${letters}</g>
  </svg>`;
}

mkdirSync(OUT_DIR, { recursive: true });
const svg = Buffer.from(iconSvg());
for (const [file, size] of [
  ["icon-512.png", 512],
  ["icon-192.png", 192],
  ["apple-touch-icon.png", 180],
] as const) {
  await sharp(svg)
    .resize(size, size)
    .flatten({ background: "#ffffff" })
    .png()
    .toFile(path.join(OUT_DIR, file));
}
