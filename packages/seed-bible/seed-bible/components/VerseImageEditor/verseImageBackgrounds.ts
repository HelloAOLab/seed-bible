import type { TranslatableTitle } from "../../managers/BibleToolsManager";
import type { VerseImageTone } from "./verseImageLayout";

/**
 * The gallery photos, in `backgrounds/` (see its README for where they come
 * from and how to add one). `no-inline` keeps them out of the JavaScript, so
 * each photo is only downloaded when it's picked. The `verse-bg-` file name
 * prefix keeps the service worker from downloading all of them on install
 * (`globIgnores` in `vite.config.ts`).
 */
const photoUrls = import.meta.glob("./backgrounds/*.webp", {
  eager: true,
  query: "?url&no-inline",
  import: "default",
}) as Record<string, string>;

export interface GalleryPhoto {
  id: string;
  title: TranslatableTitle;
  url: string;
  thumbnailUrl: string;
}

export const GALLERY_PHOTOS: readonly GalleryPhoto[] = [
  {
    id: "rocky-shore",
    title: {
      key: "verse-image-photo-rocky-shore",
      defaultValue: "Rocky shore",
    },
  },
  {
    id: "cross-sunset",
    title: {
      key: "verse-image-photo-cross-sunset",
      defaultValue: "Cross at sunset",
    },
  },
  {
    id: "mountain-sunset",
    title: {
      key: "verse-image-photo-mountain-sunset",
      defaultValue: "Mountain at sunset",
    },
  },
  {
    id: "open-bible",
    title: {
      key: "verse-image-photo-open-bible",
      defaultValue: "Open Bible",
    },
  },
  {
    id: "forest-light",
    title: {
      key: "verse-image-photo-forest-light",
      defaultValue: "Light through a forest",
    },
  },
  {
    id: "starry-sky",
    title: {
      key: "verse-image-photo-starry-sky",
      defaultValue: "Starry sky",
    },
  },
  {
    id: "sheep",
    title: {
      key: "verse-image-photo-sheep",
      defaultValue: "Sheep in a field",
    },
  },
  {
    id: "ocean-wave",
    title: {
      key: "verse-image-photo-ocean-wave",
      defaultValue: "Ocean wave",
    },
  },
  {
    id: "wheat-field",
    title: {
      key: "verse-image-photo-wheat-field",
      defaultValue: "Wheat field",
    },
  },
  {
    id: "above-clouds",
    title: {
      key: "verse-image-photo-above-clouds",
      defaultValue: "Above the clouds",
    },
  },
  {
    id: "cross-clouds",
    title: {
      key: "verse-image-photo-cross-clouds",
      defaultValue: "Cross and clouds",
    },
  },
  {
    id: "turquoise-lake",
    title: {
      key: "verse-image-photo-turquoise-lake",
      defaultValue: "Mountain lake",
    },
  },
  {
    id: "lone-tree",
    title: {
      key: "verse-image-photo-lone-tree",
      defaultValue: "Tree in a green field",
    },
  },
  {
    id: "bible-leaves",
    title: {
      key: "verse-image-photo-bible-leaves",
      defaultValue: "Bible and autumn leaves",
    },
  },
  {
    id: "sunlit-sea",
    title: {
      key: "verse-image-photo-sunlit-sea",
      defaultValue: "Sunlit sea",
    },
  },
  {
    id: "country-church",
    title: {
      key: "verse-image-photo-country-church",
      defaultValue: "Country church",
    },
  },
  {
    id: "autumn-path",
    title: {
      key: "verse-image-photo-autumn-path",
      defaultValue: "Autumn path",
    },
  },
  {
    id: "snowy-mountains",
    title: {
      key: "verse-image-photo-snowy-mountains",
      defaultValue: "Snowy mountains",
    },
  },
  {
    id: "pink-flowers",
    title: {
      key: "verse-image-photo-pink-flowers",
      defaultValue: "Pink flowers",
    },
  },
  {
    id: "desert-dunes",
    title: {
      key: "verse-image-photo-desert-dunes",
      defaultValue: "Desert at sunrise",
    },
  },
].map((photo) => ({
  ...photo,
  url: photoUrls[`./backgrounds/verse-bg-${photo.id}.webp`]!,
  thumbnailUrl: photoUrls[`./backgrounds/verse-bg-${photo.id}-thumb.webp`]!,
}));

export interface ColorBackground {
  id: string;
  title: TranslatableTitle;
  /** Top and bottom colors; the same one twice for a plain color. */
  colors: readonly [string, string];
  /** The text color that reads best on it. */
  tone: VerseImageTone;
}

export const COLOR_BACKGROUNDS: readonly ColorBackground[] = [
  {
    id: "dusk",
    title: { key: "verse-image-color-dusk", defaultValue: "Dusk" },
    colors: ["#2b2a5c", "#a34a6b"],
    tone: "light",
  },
  {
    id: "ocean",
    title: { key: "verse-image-color-ocean", defaultValue: "Ocean" },
    colors: ["#0b3c5d", "#1f7a8c"],
    tone: "light",
  },
  {
    id: "forest",
    title: { key: "verse-image-color-forest", defaultValue: "Forest" },
    colors: ["#16382b", "#4a7c59"],
    tone: "light",
  },
  {
    id: "sunrise",
    title: { key: "verse-image-color-sunrise", defaultValue: "Sunrise" },
    colors: ["#ffd9a0", "#f7a072"],
    tone: "dark",
  },
  {
    id: "sky",
    title: { key: "verse-image-color-sky", defaultValue: "Sky" },
    colors: ["#cfe8f7", "#f4f9fc"],
    tone: "dark",
  },
  {
    id: "black",
    title: { key: "verse-image-color-black", defaultValue: "Black" },
    colors: ["#161616", "#161616"],
    tone: "light",
  },
  {
    id: "clay",
    title: { key: "verse-image-color-clay", defaultValue: "Clay" },
    colors: ["#9c4318", "#9c4318"],
    tone: "light",
  },
  {
    id: "cream",
    title: { key: "verse-image-color-cream", defaultValue: "Cream" },
    colors: ["#f7f0e3", "#f7f0e3"],
    tone: "dark",
  },
  {
    id: "white",
    title: { key: "verse-image-color-white", defaultValue: "White" },
    colors: ["#ffffff", "#ffffff"],
    tone: "dark",
  },
];
