// @vitest-environment jsdom
import {
  createChapterWordCounts,
  type VerseWordCounts,
} from "@packages/seed-bible/seed-bible/managers/chapterWordCounts";
import type { TranslationBookChapter } from "@packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";
import { aabBooks, makeChapter } from "./testUtils/mockBibleApiData";

const settle = async () => {
  for (let i = 0; i < 20; i++) {
    await Promise.resolve();
  }
};

describe("chapter word counts", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const chapter = (number: number) =>
    makeChapter(aabBooks, "GEN", number, [
      { type: "verse", number: 1, content: ["In the beginning"] },
      { type: "verse", number: 2, content: ["起初神创造天地"] },
    ]);

  it("counts each verse's words, loading a chapter only once", async () => {
    const load = vi.fn(async () => chapter(1));
    const counts = createChapterWordCounts(load);

    expect(counts.get("AAB", "GEN", 1)).toBeNull();
    expect(counts.get("AAB", "GEN", 1)).toBeNull();
    await settle();

    const verses = counts.get("AAB", "GEN", 1) as VerseWordCounts;
    expect(verses.get(1)).toBe(3);
    // Written without spaces, but more than one word.
    expect(verses.get(2)).toBeGreaterThan(1);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("asks again for a chapter that failed, but not straight away", async () => {
    const load = vi
      .fn<() => Promise<TranslationBookChapter>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(chapter(1));
    const counts = createChapterWordCounts(load);

    counts.get("AAB", "GEN", 1);
    await settle();
    expect(counts.get("AAB", "GEN", 1)).toBe("failed");
    await settle();
    expect(load).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(30_000);
    counts.get("AAB", "GEN", 1);
    await settle();
    const verses = counts.get("AAB", "GEN", 1) as VerseWordCounts;
    expect(verses.get(1)).toBe(3);
  });

  it("loads a few chapters at a time", async () => {
    const finish: (() => void)[] = [];
    const counts = createChapterWordCounts(
      (_translationId, _bookId, number) =>
        new Promise((resolve) => finish.push(() => resolve(chapter(number))))
    );

    for (let number = 1; number <= 6; number++) {
      counts.get("AAB", "GEN", number);
    }
    await settle();
    expect(finish).toHaveLength(4);

    finish[0]!();
    await settle();
    expect(finish).toHaveLength(5);
  });
});
