import type { TranslationBookChapter } from "@packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";

// Unmodified API responses; readerPassage exercises their runtime validation.
const chapterModules = import.meta.glob("./bible-reader/*.json", {
  eager: true,
}) as Record<string, { default: TranslationBookChapter }>;

export const realReaderChapters = Object.fromEntries(
  Object.entries(chapterModules).map(([name, module]) => [name, module.default])
);
