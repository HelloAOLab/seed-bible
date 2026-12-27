import { rgbToHex, type Rgb } from "../ColorPicker/color";
import {
  dimStrength,
  layoutVerseImage,
  TEXT_RGB,
  type MeasureText,
  type VerseImageAlign,
  type VerseImageLayout,
  type VerseImagePassage,
  type VerseImageShape,
  type VerseImageTextBlock,
  type VerseImageTextSize,
  type VerseImageTone,
} from "./verseImageLayout";

export interface VerseImageFont {
  id: string;
  /** The font's own name, which isn't translated. */
  name: string;
  family: string;
  weight: number;
}

/** All of them are already in the page's font stylesheets (`fontStylesheets.ts`). */
export const VERSE_IMAGE_FONTS: readonly VerseImageFont[] = [
  {
    id: "newsreader",
    name: "Newsreader",
    family: '"Newsreader", serif',
    weight: 500,
  },
  {
    id: "jakarta",
    name: "Plus Jakarta Sans",
    family: '"Plus Jakarta Sans", sans-serif',
    weight: 600,
  },
  {
    id: "playfair",
    name: "Playfair Display",
    family: '"Playfair Display", serif',
    weight: 400,
  },
  {
    id: "cormorant",
    name: "Cormorant Garamond",
    family: '"Cormorant Garamond", serif',
    weight: 400,
  },
];

export type VerseImageBackground =
  | { kind: "color"; colors: readonly [string, string] }
  | {
      kind: "photo";
      image: CanvasImageSource;
      width: number;
      height: number;
    };

export interface VerseImageDesign {
  passage: VerseImagePassage;
  shape: VerseImageShape;
  textSize: VerseImageTextSize;
  align: VerseImageAlign;
  tone: VerseImageTone;
  font: VerseImageFont;
  background: VerseImageBackground;
  siteMark: string | null;
}

const FOOTER_FONT: VerseImageFont = {
  id: "footer",
  name: "Plus Jakarta Sans",
  family: '"Plus Jakarta Sans", sans-serif',
  weight: 500,
};
/** Photos are always dimmed a little, which calms busy detail behind words. */
const MIN_PHOTO_DIM = 0.2;
/** The picture is shrunk by this before its colors are read, to keep it quick. */
const SAMPLE_SCALE = 1 / 10;

function cssFont(font: VerseImageFont, size: number): string {
  return `${font.weight} ${size}px ${font.family}`;
}

/** Downloads the fonts a design needs, for the letters it uses. */
export async function loadVerseImageFonts(
  font: VerseImageFont,
  passage: VerseImagePassage
): Promise<void> {
  // Canvas text doesn't make the browser fetch a font the way text on the
  // page does: until something loads it, it's drawn in the fallback font.
  await Promise.all([
    document.fonts?.load(
      cssFont(font, 64),
      `${passage.text}${passage.reference}`
    ),
    document.fonts?.load(cssFont(FOOTER_FONT, 24), passage.credit ?? "a"),
  ]);
}

function drawBackground(
  context: CanvasRenderingContext2D,
  background: VerseImageBackground,
  width: number,
  height: number
) {
  if (background.kind === "color") {
    const gradient = context.createLinearGradient(0, 0, 0, height);
    gradient.addColorStop(0, background.colors[0]);
    gradient.addColorStop(1, background.colors[1]);
    context.fillStyle = gradient;
    context.fillRect(0, 0, width, height);
    return;
  }
  // Fill the shape and crop what sticks out evenly.
  const scale = Math.max(width / background.width, height / background.height);
  const drawnWidth = background.width * scale;
  const drawnHeight = background.height * scale;
  // An uploaded PNG can be see-through.
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  context.drawImage(
    background.image,
    (width - drawnWidth) / 2,
    (height - drawnHeight) / 2,
    drawnWidth,
    drawnHeight
  );
}

/** The colors drawn so far behind each line of text. */
function sampleBehindText(
  canvas: HTMLCanvasElement,
  blocks: readonly VerseImageTextBlock[]
): Rgb[][] {
  const sample = document.createElement("canvas");
  const width = Math.round(canvas.width * SAMPLE_SCALE);
  const height = Math.round(canvas.height * SAMPLE_SCALE);
  sample.width = width;
  sample.height = height;
  const context = sample.getContext("2d", { willReadFrequently: true });
  if (!context) return [];
  context.drawImage(canvas, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height);

  return blocks.flatMap((block) =>
    block.lines.map(({ box }) => {
      const left = Math.max(0, Math.floor(box.left * SAMPLE_SCALE));
      const top = Math.max(0, Math.floor(box.top * SAMPLE_SCALE));
      const right = Math.min(
        width,
        Math.ceil((box.left + box.width) * SAMPLE_SCALE)
      );
      const bottom = Math.min(
        height,
        Math.ceil((box.top + box.height) * SAMPLE_SCALE)
      );
      const spots: Rgb[] = [];
      for (let y = top; y < bottom; y++) {
        for (let x = left; x < right; x++) {
          const at = (y * width + x) * 4;
          spots.push({ r: data[at]!, g: data[at + 1]!, b: data[at + 2]! });
        }
      }
      return spots;
    })
  );
}

function drawBlock(
  context: CanvasRenderingContext2D,
  block: VerseImageTextBlock,
  font: VerseImageFont
) {
  context.font = cssFont(font, block.fontSize);
  context.textAlign = block.align;
  context.direction = block.direction;
  context.shadowBlur = block.fontSize / 4;
  for (const line of block.lines) {
    context.fillText(line.text, line.x, line.y);
  }
}

/** Draws the design at full size and returns how it was laid out. */
export function drawVerseImage(
  canvas: HTMLCanvasElement,
  design: VerseImageDesign
): VerseImageLayout {
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser can't draw images.");

  const measureWith =
    (font: VerseImageFont): MeasureText =>
    (text, size) => {
      context.font = cssFont(font, size);
      return context.measureText(text).width;
    };
  const layout = layoutVerseImage({
    passage: design.passage,
    shape: design.shape,
    textSize: design.textSize,
    align: design.align,
    siteMark: design.siteMark,
    measure: measureWith(design.font),
    measureFooter: measureWith(FOOTER_FONT),
  });
  const { width, height } = layout;

  // Also clears the canvas and resets every drawing setting.
  canvas.width = width;
  canvas.height = height;
  drawBackground(context, design.background, width, height);

  const footer = [layout.credit, layout.siteMark].filter(
    (block) => block !== null
  );
  const isPhoto = design.background.kind === "photo";
  const dim = Math.max(
    dimStrength(
      sampleBehindText(canvas, [layout.text, layout.reference, ...footer]),
      design.tone
    ),
    isPhoto ? MIN_PHOTO_DIM : 0
  );
  const behind = design.tone === "light" ? "0, 0, 0" : "255, 255, 255";
  context.fillStyle = `rgba(${behind}, ${dim})`;
  context.fillRect(0, 0, width, height);

  const { r, g, b } = TEXT_RGB[design.tone];
  context.fillStyle = rgbToHex(r, g, b);
  context.textBaseline = "alphabetic";
  if (isPhoto) context.shadowColor = `rgba(${behind}, 0.5)`;
  drawBlock(context, layout.text, design.font);
  drawBlock(context, layout.reference, design.font);
  for (const block of footer) drawBlock(context, block, FOOTER_FONT);
  return layout;
}
