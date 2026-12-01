import { findExplicitReferences } from "@packages/seed-bible/seed-bible/managers/customContent/explicitReferences";
import { findChapterPhraseReferences } from "@packages/seed-bible/seed-bible/managers/customContent/chapterPhrases";
import {
  mapPlaylistVideos,
  parsePlaylistId,
} from "@packages/seed-bible/seed-bible/managers/customContent/youtubePlaylist";
import type { PlaylistVideo } from "@packages/seed-bible/seed-bible/managers/customContent/importApi";

const explicit = { source: "explicit", confidence: 1 } as const;

describe("parsePlaylistId", () => {
  it("reads the playlist from the links people share", () => {
    const id = "PLdoGaYOTa08Z-yYe8dXh1aQsjG8bMRrZp";
    for (const link of [
      `https://youtube.com/playlist?list=${id}&si=mdZ7gl8f4cJba25y`,
      `https://www.youtube.com/playlist?list=${id}`,
      `youtube.com/playlist?list=${id}`,
      `https://www.youtube.com/watch?v=abc123&list=${id}&index=2`,
      `https://m.youtube.com/playlist?list=${id}`,
      `https://youtu.be/abc123?list=${id}`,
      `  ${id}  `,
    ]) {
      expect(parsePlaylistId(link)).toBe(id);
    }
  });

  it("turns away a video without a playlist, other sites and junk", () => {
    for (const link of [
      "https://www.youtube.com/watch?v=abc123",
      "https://example.org/playlist?list=PLdoGaYOTa08Z-yYe8dXh1aQsjG8bMRrZp",
      "https://www.youtube.com/playlist?list=<script>",
      "not a link",
      "",
    ]) {
      expect(parsePlaylistId(link)).toBeNull();
    }
  });
});

describe("findChapterPhraseReferences", () => {
  it("reads a chapter spelled out after the book's name", () => {
    expect(
      findChapterPhraseReferences(
        "Gospel of Mark - Chapter 1 | LUMO Gospel Films"
      )
    ).toEqual([{ book: "MRK", chapter: 1, ...explicit }]);
    expect(findChapterPhraseReferences("1 John, Ch. 3")).toEqual([
      { book: "1JN", chapter: 3, ...explicit },
    ]);
    expect(findChapterPhraseReferences("Song of Solomon chapter 2")).toEqual([
      { book: "SNG", chapter: 2, ...explicit },
    ]);
  });

  it("reads chapter ranges and verses", () => {
    expect(findChapterPhraseReferences("Acts: Chapters 3 & 4")).toEqual([
      { book: "ACT", chapter: 3, endChapter: 4, ...explicit },
    ]);
    expect(findChapterPhraseReferences("Romans chapters 5-6")).toEqual([
      { book: "ROM", chapter: 5, endChapter: 6, ...explicit },
    ]);
    expect(findChapterPhraseReferences("Mark Chapter 5:1-20")).toEqual([
      { book: "MRK", chapter: 5, verse: 1, endVerse: 20, ...explicit },
    ]);
  });

  it("doesn't read a spaced dash as a range", () => {
    expect(
      findChapterPhraseReferences("Gospel of Mark - Chapter 1 - 2 minutes")
    ).toEqual([{ book: "MRK", chapter: 1, ...explicit }]);
  });

  it("uses the fallback book only when the text names none", () => {
    expect(
      findChapterPhraseReferences("Chapter 3", { fallbackBook: "MRK" })
    ).toEqual([{ book: "MRK", chapter: 3, ...explicit }]);
    expect(
      findChapterPhraseReferences("Luke Chapter 3", { fallbackBook: "MRK" })
    ).toEqual([{ book: "LUK", chapter: 3, ...explicit }]);
    expect(findChapterPhraseReferences("Chapter 3")).toEqual([]);
  });

  it("ignores abbreviations and chapters the book doesn't have", () => {
    // "is" would be Isaiah as an abbreviation.
    expect(findChapterPhraseReferences("This is chapter 3")).toEqual([]);
    expect(findChapterPhraseReferences("Mark chapter 17")).toEqual([]);
    expect(findChapterPhraseReferences("Jude chapter 2")).toEqual([]);
  });
});

describe("findExplicitReferences", () => {
  it("puts a title's spelled-out chapter first, without repeating it", () => {
    expect(
      findExplicitReferences({
        title: "Gospel of Mark - Chapter 1",
        description: "It opens with Isaiah 40:3, then Mark 1 goes on.",
      })
    ).toEqual([
      { book: "MRK", chapter: 1, ...explicit },
      { book: "ISA", chapter: 40, verse: 3, ...explicit },
    ]);
  });
});

describe("mapPlaylistVideos", () => {
  const video = (title: string, position: number): PlaylistVideo => ({
    videoId: `v${position}`,
    url: `https://www.youtube.com/watch?v=v${position}`,
    title,
    description: "Watch more at example.org. Psalm 23",
    position,
  });

  it("maps a chapter-by-chapter playlist, one chapter per video", () => {
    const titles = Array.from(
      { length: 16 },
      (_, i) => `Gospel of Mark - Chapter ${i + 1} | LUMO Gospel Films`
    );
    const mapped = mapPlaylistVideos({
      title: "LUMO - Gospel of Mark",
      videos: titles.map(video),
    });
    expect(mapped.map((v) => v.references)).toEqual(
      titles.map((_, i) => [{ book: "MRK", chapter: i + 1, ...explicit }])
    );
  });

  it("takes the book from the playlist's title when a video's title gives only the chapter", () => {
    const mapped = mapPlaylistVideos({
      title: "The Book of Ruth",
      videos: [video("Chapter 2: Gleaning", 0), video("Bonus: the story", 1)],
    });
    expect(mapped[0]!.references).toEqual([
      { book: "RUT", chapter: 2, ...explicit },
    ]);
    // The description isn't read here; that's left to the usual suggestions.
    expect(mapped[1]!.references).toEqual([]);
  });

  it("doesn't guess a book when the playlist's title names several", () => {
    const mapped = mapPlaylistVideos({
      title: "Matthew, Mark, Luke and John",
      videos: [video("Chapter 2", 0)],
    });
    expect(mapped[0]!.references).toEqual([]);
  });
});
