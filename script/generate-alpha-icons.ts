/**
 * Draws the app icons alpha.seedbible.org installs with: the Seed Bible icon
 * over an "ALPHA" band (`script/lib/alphaIconArt.ts`), so it can be told apart
 * from production's on a home screen. Run after changing the icon's shape:
 *
 *   pnpm tsx script/generate-alpha-icons.ts
 *
 * The iOS and Android apps' alpha icons are drawn by `pnpm assets` in mobile/.
 */
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { alphaIconSvg } from "./lib/alphaIconArt";

const OUT_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../standalone/img/alpha"
);

mkdirSync(OUT_DIR, { recursive: true });
const svg = Buffer.from(alphaIconSvg({ size: 512, markColor: "#191919" }));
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
