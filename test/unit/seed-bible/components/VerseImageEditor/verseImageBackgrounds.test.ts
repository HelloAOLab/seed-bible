import { existsSync } from "node:fs";
import path from "node:path";
import {
  COLOR_BACKGROUNDS,
  GALLERY_PHOTOS,
} from "@packages/seed-bible/seed-bible/components/VerseImageEditor/verseImageBackgrounds";
import { hexToRgb } from "@packages/seed-bible/seed-bible/components/ColorPicker/color";
import { dimStrength } from "@packages/seed-bible/seed-bible/components/VerseImageEditor/verseImageLayout";

describe("verse image backgrounds", () => {
  it.each(GALLERY_PHOTOS.map((photo) => [photo.id, photo] as const))(
    "has a photo and a thumbnail for %s",
    (_id, photo) => {
      for (const url of [photo.url, photo.thumbnailUrl]) {
        const file = path.join(process.cwd(), url.split("?")[0]!);
        expect(existsSync(file)).toBe(true);
      }
      expect(photo.thumbnailUrl).not.toBe(photo.url);
    }
  );

  it.each(COLOR_BACKGROUNDS.map((color) => [color.id, color] as const))(
    "gives %s a text color that is readable without dimming it",
    (_id, { colors, tone }) => {
      for (const hex of colors) {
        expect(dimStrength([[hexToRgb(hex)!]], tone)).toBe(0);
      }
    }
  );
});
